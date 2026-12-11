"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { isEmployee } from "@/lib/account";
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
 * cargar merma. Lo que entra va por StockInForm. Con `firstCount` es el paso
 * que sigue a crear un producto: sólo cuánto hay, y se puede saltear.
 *
 * La primera vez que se ajusta un producto sin mínimo, después de guardar se
 * ofrece el aviso de que se está acabando. Se pregunta una sola vez, y sólo a
 * quien puede editar el producto.
 */
export function StockMovementModal({ product, firstCount, onSaved, onClose }: {
  product: Product;
  firstCount?: boolean;
  onSaved: (action: StockAction) => void | Promise<void>;
  onClose: () => void;
}) {
  const [action, setAction] = useState<StockAction>("conteo");
  const copy = { title: firstCount ? "¿Cuánto hay?" : "Ajustar stock", help: firstCount ? "Poné lo que te queda ahora, y cada venta lo va restando." : HELP[action], qty: qtyQuestion(product.unit, action === "conteo" ? "quedan" : "se perdieron") };
  const [qty, setQty] = useState("");
  const [day, setDay] = useState(businessToday());
  const [notes, setNotes] = useState("");
  // La nota queda detrás de un "+": la mayoría de las veces no hace falta.
  const [showNotes, setShowNotes] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { appUser } = useAuth();
  /** El ajuste ya está guardado; falta contestar lo del aviso. */
  const [asking, setAsking] = useState(false);
  const [min, setMin] = useState("");

  const shouldAsk = () => {
    if (isEmployee(appUser) || (product.min_stock !== null && product.min_stock !== undefined)) return false;
    const key = `tood:aviso-stock:${product.id}`;
    try {
      if (localStorage.getItem(key)) return false;
      localStorage.setItem(key, "1");
    } catch { /* sin storage, vuelve a preguntar */ }
    return true;
  };

  const saveAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseAmount(min || "0");
    if (min.trim() === "" || amount < 0) {
      setError("Poné con cuántas querés que te avise.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api.patch(`/products/${product.id}`, { min_stock: amount });
      await onSaved(action);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
    }
  };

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
      if (shouldAsk()) {
        setSaving(false);
        setAsking(true);
        return;
      }
      await onSaved(action);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
    }
  };

  // Un `return` propio: con otra `key`, la hoja del aviso entra como hoja nueva.
  if (asking) {
    const label = product.unit === "kg" ? "Avisame cuando queden (kg)" : "Avisame cuando queden";
    return (
      <FormSheet key="aviso" title="¿Te aviso cuando se acabe?" onClose={() => onSaved(action)}>
        <form noValidate onSubmit={saveAlert} className={FORM_SHEET_FORM}>
          <div className={FORM_SHEET_BODY}>
            <p className="px-1.5 text-[15px] leading-snug text-[#4A4658]">
              ¿Querés que tood te avise cuando se esté acabando <span className="font-semibold text-foreground">{product.name}</span>?
            </p>
            <div>
              <FieldLabel>{label}</FieldLabel>
              <input type="text" inputMode="decimal" pattern="[0-9.,]*" className={FIELD} aria-label={label}
                autoFocus placeholder="5" value={min} onChange={e => setMin(e.target.value)} />
            </div>
          </div>
          {error && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error}</p>}
          <FormSheetActions onCancel={() => onSaved(action)} saving={saving} label="Avisame" cancelLabel="Ahora no" />
        </form>
      </FormSheet>
    );
  }

  return (
    <FormSheet title={copy.title} onClose={onClose}>
      <form noValidate onSubmit={save} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          {!firstCount && (
            <SegmentedToggle<StockAction>
              ariaLabel="Qué ajustás"
              value={action}
              onChange={a => { setAction(a); setError(""); }}
              options={[{ value: "conteo", label: "Contar lo que hay" }, { value: "merma", label: "Merma" }]}
            />
          )}
          <p className="px-1.5 text-sm leading-snug text-[#4A4658]">
            <span className="font-semibold text-foreground">{product.name}</span>. {copy.help}
          </p>
          <FormGrid>
            <div className={firstCount ? "col-span-full" : undefined}>
              <FieldLabel>{copy.qty}</FieldLabel>
              <input type="text" inputMode="decimal" pattern="[0-9.,]*" className={FIELD} aria-label={copy.qty}
                autoFocus value={qty} onChange={e => setQty(e.target.value)} />
            </div>
            {!firstCount && (
              <div>
                <FieldLabel>Fecha</FieldLabel>
                <DateField value={day} onChange={setDay} />
              </div>
            )}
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
        <FormSheetActions onCancel={onClose} saving={saving} label="Guardar" cancelLabel={firstCount ? "Ahora no" : undefined} />
      </form>
    </FormSheet>
  );
}
