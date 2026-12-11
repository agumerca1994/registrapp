"use client";

import { useState } from "react";
import { getErrorMessage, parseAmount } from "@/lib/utils";
import { qtyQuestion, type Product } from "@/lib/sales";
import { FIELD, FieldLabel, SelectField } from "@/components/ui/form";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";
import {
  itemName, removePurchaseItem, updatePurchaseItem, usePurchaseLists, type PurchaseItem,
} from "@/lib/purchases";

const fmt = (v: number | string | null) => v == null ? "" : Number(v).toLocaleString("es-AR", { maximumFractionDigits: 3 });

/** Un renglón de una lista: cambiar cuánto, pasarlo a otra lista o sacarlo. */
export function PurchaseItemSheet({ item, products, onDone, onClose }: {
  item: PurchaseItem;
  products: Product[];
  onDone: (message: string) => void;
  onClose: () => void;
}) {
  const { lists } = usePurchaseLists();
  const product = products.find(p => p.id === item.product_id);
  const [description, setDescription] = useState(item.description ?? "");
  const [qtyText, setQtyText] = useState(fmt(item.qty));
  const [listId, setListId] = useState(String(item.list_id));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const moved = Number(listId) !== item.list_id;
      await updatePurchaseItem(item.id, {
        qty: qtyText.trim() ? parseAmount(qtyText) : null,
        ...(product ? {} : { description: description.trim() }),
        ...(moved ? { list_id: Number(listId) } : {}),
      });
      onDone(moved ? `Pasado a ${lists.find(l => l.id === Number(listId))?.name ?? "la otra lista"}` : "Cambios guardados");
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await removePurchaseItem(item.id);
      onDone("Sacado de la lista");
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo sacar"));
      setSaving(false);
    }
  };

  return (
    <FormSheet title={itemName(item, products)} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); save(); }} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          {!product && (
            <div>
              <FieldLabel>Qué hay que comprar</FieldLabel>
              <input className={FIELD} required maxLength={120} aria-label="Qué hay que comprar"
                value={description} onChange={e => setDescription(e.target.value)} />
            </div>
          )}
          <div>
            <FieldLabel hint="(opcional)">{product ? qtyQuestion(product.unit, "pedís") : "Cuánto"}</FieldLabel>
            <input className={FIELD} type="text" inputMode="decimal" pattern="[0-9.,]*" aria-label={product ? qtyQuestion(product.unit, "pedís") : "Cuánto"}
              value={qtyText} onChange={e => setQtyText(e.target.value)} />
          </div>
          {lists.length > 1 && (
            <div>
              <FieldLabel>Lista</FieldLabel>
              <SelectField value={listId} onChange={setListId}
                options={lists.map(l => ({ value: String(l.id), label: l.name }))} />
            </div>
          )}
          <div className="px-1.5">
            <button type="button" disabled={saving} onClick={remove}
              className="min-h-[44px] font-semibold text-[15px] text-destructive disabled:opacity-50">
              Sacar de la lista
            </button>
          </div>
        </div>
        {error && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error}</p>}
        <FormSheetActions onCancel={onClose} saving={saving} disabled={!product && !description.trim()} label="Guardar" />
      </form>
    </FormSheet>
  );
}
