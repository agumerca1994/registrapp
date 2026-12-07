"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import api from "@/lib/api";
import { getErrorMessage, parseAmount } from "@/lib/utils";
import { DateField, FIELD, FieldLabel, FormGrid, SegmentedToggle } from "@/components/ui/form";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";
import { OptionalLabel } from "@/components/business/StockInForm";
import { businessToday, qtyQuestion, type Product } from "@/lib/sales";

export type StockAction = "conteo" | "merma";

const HELP: Record<StockAction, string> = {
  conteo: "Poné lo que hay ahora. La diferencia con lo que figuraba queda como ajuste.",
  merma: "Resta del stock lo que se tiró, se rompió o venció.",
};

/**
 * "Ajustar" en la ficha de un producto: contar lo que queda ("quedan 5") o
 * cargar merma. Lo que entra va por StockInForm.
 */
export function StockMovementModal({ product, onSaved, onClose }: {
  product: Product;
  onSaved: (action: StockAction) => void | Promise<void>;
  onClose: () => void;
}) {
  const [action, setAction] = useState<StockAction>("conteo");
  const copy = { title: "Ajustar stock", help: HELP[action], qty: qtyQuestion(product.unit, action === "conteo" ? "quedan" : "se perdieron") };
  const [qty, setQty] = useState("");
  const [day, setDay] = useState(businessToday());
  const [notes, setNotes] = useState("");
  // La nota queda detrás de un "+": la mayoría de las veces no hace falta.
  const [showNotes, setShowNotes] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseAmount(qty || "0");
    if (action === "conteo" ? amount < 0 || qty.trim() === "" : !(amount > 0)) {
      setError(action === "conteo" ? "Poné cuántas quedan (puede ser 0)." : "Poné una cantidad mayor a cero.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (action === "conteo") {
        await api.post("/stock/counts", { movement_date: day, counts: [{ product_id: product.id, counted_qty: amount }] });
      } else {
        await api.post("/stock/movements", {
          product_id: product.id, kind: "merma", qty: amount, movement_date: day, notes: notes.trim() || null,
        });
      }
      await onSaved(action);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
    }
  };

  return (
    <FormSheet title={copy.title} onClose={onClose}>
      <form noValidate onSubmit={save} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          <SegmentedToggle<StockAction>
            ariaLabel="Qué ajustás"
            value={action}
            onChange={a => { setAction(a); setError(""); }}
            options={[{ value: "conteo", label: "Contar lo que hay" }, { value: "merma", label: "Merma" }]}
          />
          <p className="px-1.5 text-sm leading-snug text-[#4A4658]">
            <span className="font-semibold text-foreground">{product.name}</span>. {copy.help}
          </p>
          <FormGrid>
            <div>
              <FieldLabel>{copy.qty}</FieldLabel>
              <input type="text" inputMode="decimal" pattern="[0-9.,]*" className={FIELD} aria-label={copy.qty}
                autoFocus value={qty} onChange={e => setQty(e.target.value)} />
            </div>
            <div>
              <FieldLabel>Fecha</FieldLabel>
              <DateField value={day} onChange={setDay} />
            </div>
          </FormGrid>
          {action === "merma" && showNotes && (
            <div>
              <OptionalLabel label="Nota" onRemove={() => { setShowNotes(false); setNotes(""); }} />
              <input className={FIELD} maxLength={255} aria-label="Nota" autoFocus value={notes} onChange={e => setNotes(e.target.value)}
                placeholder="Se quemaron en el horno" />
            </div>
          )}
          {action === "merma" && !showNotes && (
            <button type="button" onClick={() => setShowNotes(true)}
              className="self-start inline-flex items-center gap-1.5 min-h-[44px] px-1.5 text-[15px] font-semibold text-[#3B2FB3]">
              <Plus className="w-4 h-4" /> Nota
            </button>
          )}
        </div>
        {error && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error}</p>}
        <FormSheetActions onCancel={onClose} saving={saving} label="Guardar" />
      </form>
    </FormSheet>
  );
}
