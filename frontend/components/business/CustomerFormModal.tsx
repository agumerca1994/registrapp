"use client";

import { useState } from "react";
import api from "@/lib/api";
import { getErrorMessage, normalizePhoneNumber } from "@/lib/utils";
import { FIELD, FieldLabel, SelectField } from "@/components/ui/form";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";
import { usePriceLists } from "@/lib/price-lists";
import { upsertCustomer, type Customer } from "@/lib/customers";

/**
 * Alta y edición de un cliente. Sólo el nombre es obligatorio: el teléfono es
 * para mandarle el saldo por WhatsApp y la lista, para venderle a su precio.
 */
export function CustomerFormModal({ customer, stacked, onSaved, onClose }: {
  customer?: Customer;
  stacked?: boolean;
  onSaved: (c: Customer) => void | Promise<void>;
  onClose: () => void;
}) {
  const editing = !!customer;
  const { lists } = usePriceLists();
  const [name, setName] = useState(customer?.name ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [listId, setListId] = useState(customer?.price_list_id ? String(customer.price_list_id) : "");
  const [notes, setNotes] = useState(customer?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    setSaving(true);
    setError("");
    // Sin código de país se asume la Argentina, con el 9 que pide WhatsApp.
    const n = normalizePhoneNumber(phone);
    const local = n.local.replace(/^0/, "");
    const digits = local ? (n.prefix === "54" ? `549${local}` : `${n.prefix}${local}`) : "";
    const body = {
      name: name.trim(),
      phone: digits ? `+${digits}` : null,
      price_list_id: listId ? Number(listId) : null,
      notes: notes.trim() || null,
    };
    try {
      const { data } = editing
        ? await api.patch<Customer>(`/customers/${customer!.id}`, body)
        : await api.post<Customer>("/customers", body);
      upsertCustomer(data);
      await onSaved(data);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
    }
  };

  // Con una sola lista no hay nada que elegir.
  const showLists = lists.length > 1 || !!customer?.price_list_id;

  return (
    <FormSheet stacked={stacked} title={editing ? "Editar cliente" : "Nuevo cliente"} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); void save(); }} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          <div>
            <FieldLabel>Nombre</FieldLabel>
            <input className={FIELD} autoFocus={!editing} required maxLength={120} aria-label="Nombre"
              placeholder="Juan Pérez" value={name} onChange={e => setName(e.target.value)} />
          </div>
          <div>
            <FieldLabel hint="(opcional)">WhatsApp</FieldLabel>
            <input className={FIELD} type="tel" inputMode="tel" maxLength={20} aria-label="WhatsApp"
              placeholder="351 123 4567" value={phone} onChange={e => setPhone(e.target.value)} />
            <p className="mt-1 px-1.5 text-xs text-muted-foreground">Para mandarle lo que debe. Si no es de la Argentina, con el código de país.</p>
          </div>
          {showLists && (
            <div>
              <FieldLabel hint="(opcional)">Lista de precios</FieldLabel>
              <SelectField value={listId} onChange={setListId} placeholder="La de siempre"
                options={lists.map(l => ({ value: String(l.id), label: l.name }))} />
            </div>
          )}
          <div>
            <FieldLabel hint="(opcional)">Notas</FieldLabel>
            <input className={FIELD} maxLength={255} aria-label="Notas" placeholder="Paga los viernes"
              value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
        </div>
        {error && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error}</p>}
        <FormSheetActions onCancel={onClose} saving={saving} disabled={!name.trim()} label={editing ? "Guardar" : "Crear"} />
      </form>
    </FormSheet>
  );
}
