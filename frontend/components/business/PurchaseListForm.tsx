"use client";

import { useEffect, useState } from "react";
import api from "@/lib/api";
import { foldText, getErrorMessage } from "@/lib/utils";
import { FIELD, FieldLabel } from "@/components/ui/form";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";
import { ConfirmDelete } from "./ui";
import { createPurchaseList, setPurchaseLists, usePurchaseLists, type PurchaseList } from "@/lib/purchases";
import type { Payee } from "./types";

/**
 * Crear o renombrar una lista de compras. El nombre es el proveedor o el lugar
 * donde se compra, así que se proponen los proveedores que todavía no tienen lista.
 */
export function PurchaseListForm({ list, stacked, onSaved, onDeleted, onClose }: {
  list?: PurchaseList;
  stacked?: boolean;
  onSaved: (list: PurchaseList) => void;
  onDeleted?: () => void;
  onClose: () => void;
}) {
  const editing = !!list;
  const { lists } = usePurchaseLists();
  const [name, setName] = useState(list?.name ?? "");
  const [payees, setPayees] = useState<Payee[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (editing) return;
    api.get<Payee[]>("/payees").then(r => setPayees(r.data)).catch(() => {});
  }, [editing]);

  const taken = new Set(lists.map(l => foldText(l.name)));
  const suggestions = payees
    .filter(p => p.kind !== "empleado" && !taken.has(foldText(p.name)))
    .slice(0, 6);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      if (editing) {
        const { data } = await api.patch<PurchaseList[]>(`/purchase-lists/${list!.id}`, { name: name.trim() });
        setPurchaseLists(data);
        onSaved(data.find(l => l.id === list!.id) ?? list!);
      } else {
        onSaved(await createPurchaseList(name.trim()));
      }
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await api.delete(`/purchase-lists/${list!.id}`);
      setPurchaseLists(lists.filter(l => l.id !== list!.id));
      onDeleted?.();
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo borrar"));
      setSaving(false);
    }
  };

  return (
    <FormSheet title={editing ? "Cambiar el nombre" : "Nueva lista de compras"} onClose={onClose} stacked={stacked}>
      <form onSubmit={e => { e.preventDefault(); save(); }} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          <div>
            <FieldLabel>¿Dónde comprás?</FieldLabel>
            <input className={FIELD} autoFocus required maxLength={60} aria-label="Nombre de la lista"
              placeholder="Mayorista, Distribuidora Norte…"
              value={name} onChange={e => setName(e.target.value)} />
            <p className="mt-1.5 px-1.5 text-sm text-muted-foreground">
              Una lista por proveedor o por lugar. Queda guardada y le vas sumando lo que haga falta.
            </p>
          </div>
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-2 px-0.5">
              {suggestions.map(p => (
                <button key={p.id} type="button" onClick={() => setName(p.name)}
                  className={`h-10 px-4 rounded-full border text-[15px] font-medium transition-colors ${name === p.name ? "bg-ink text-background border-ink" : "bg-card border-border text-foreground"}`}>
                  {p.name}
                </button>
              ))}
            </div>
          )}
          {editing && (
            <div className="px-1.5">
              <ConfirmDelete label="Borrar la lista" disabled={saving} onConfirm={remove}
                question={list!.items.length ? `¿Borrar ${list!.name} con lo que tiene anotado?` : `¿Borrar ${list!.name}?`} />
            </div>
          )}
        </div>
        {error && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error}</p>}
        <FormSheetActions onCancel={onClose} saving={saving} disabled={!name.trim()} label={editing ? "Guardar" : "Crear lista"} />
      </form>
    </FormSheet>
  );
}
