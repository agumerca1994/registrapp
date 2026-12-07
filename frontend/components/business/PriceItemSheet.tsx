"use client";

import { useState } from "react";
import api from "@/lib/api";
import { formatARS, getErrorMessage, parseAmount } from "@/lib/utils";
import { listPrice, type PriceList, type ProductPrice } from "@/lib/price-lists";
import type { Product } from "@/lib/sales";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { AmountField, FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";

type Mode = "regla" | "fijo" | "afuera";

/** Qué precio tiene un producto en una lista: el del margen, uno fijo, o no se vende ahí. */
export function PriceItemSheet({ list, product, current, onSaved, onClose }: {
  list: PriceList;
  product: Product;
  current: ProductPrice | undefined;
  onSaved: (p: ProductPrice) => void | Promise<void>;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<Mode>(current?.source ?? "regla");
  const [price, setPrice] = useState(
    current?.source === "fijo" && current.price !== null ? Number(current.price).toLocaleString("es-AR", { maximumFractionDigits: 2 }) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const cost = product.cost === null || product.cost === "" ? null : Number(product.cost);
  const byRule = listPrice(cost, list.markup_pct, list.rounding);
  const money = (n: number) => formatARS(n).replace(/,00$/, "");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "fijo" && !(parseAmount(price || "0") >= 0 && price.trim())) { setError("Poné el precio."); return; }
    setSaving(true);
    setError("");
    try {
      const { data } = await api.put<ProductPrice>(`/price-lists/${list.id}/items/${product.id}`, {
        price: mode === "fijo" ? parseAmount(price) : null,
        excluded: mode === "afuera",
      });
      await onSaved(data);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
    }
  };

  return (
    <FormSheet title={product.name} onClose={onClose}>
      <form onSubmit={save} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          <p className="px-1.5 text-sm text-[#4A4658]">
            En {list.name}. {cost === null ? "No tiene costo cargado." : <>Costo <span className="tabular-nums">{money(cost)}</span>.</>}
          </p>
          <ChoiceChips ariaLabel="De dónde sale el precio" wrap value={mode} onChange={v => setMode(v as Mode)}
            options={[
              { value: "regla", label: byRule === null ? "Con el margen" : `Con el margen: ${money(byRule)}` },
              { value: "fijo", label: "Precio fijo" },
              { value: "afuera", label: "No se vende en esta lista" },
            ]} />
          {mode === "fijo" && (
            <AmountField label="Precio fijo" currency="ARS" autoFocus placeholder={byRule ? money(byRule).replace("$ ", "") : "1.500"}
              value={price} onChange={e => setPrice(e.target.value)} />
          )}
          {mode === "regla" && cost === null && (
            <p className="px-1.5 text-sm text-[#4A4658]">Sin costo no hay precio: cargalo en el producto o poné un precio fijo.</p>
          )}
          {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
        </div>
        <FormSheetActions onCancel={onClose} saving={saving} label="Guardar" />
      </form>
    </FormSheet>
  );
}
