"use client";

import { useState } from "react";
import api from "@/lib/api";
import { formatARS, getErrorMessage, parseAmount } from "@/lib/utils";
import { listPrice, ROUNDINGS, type PriceList } from "@/lib/price-lists";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { FIELD, FieldLabel } from "@/components/ui/form";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions, SheetSwitch } from "@/components/movimientos/FormSheet";

const EXAMPLE_COST = 1000;

/**
 * Alta y edición de una lista de precios: el nombre, el margen sobre el costo
 * y a cuánto se redondea hacia arriba. Un ejemplo con costo $1.000 muestra la
 * regla en pesos, que es como se piensa en el mostrador.
 */
export function PriceListForm({ list, first, onSaved, onClose }: {
  list?: PriceList;
  /** La primera del negocio: nace predeterminada, y se explica para qué es. */
  first?: boolean;
  onSaved: (l: PriceList) => void | Promise<void>;
  onClose: () => void;
}) {
  const editing = !!list;
  const [name, setName] = useState(list?.name ?? (first ? "Mostrador" : ""));
  const [markup, setMarkup] = useState(list ? Number(list.markup_pct).toLocaleString("es-AR") : "");
  const [rounding, setRounding] = useState(String(list?.rounding ?? 0));
  const [isDefault, setIsDefault] = useState(list?.is_default ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const pct = markup.trim() ? parseAmount(markup) : 0;
  const example = listPrice(EXAMPLE_COST, pct, Number(rounding));

  const save = async (patch?: Partial<PriceList>) => {
    setSaving(true);
    setError("");
    const body = patch ?? { name: name.trim(), markup_pct: pct, rounding: Number(rounding), is_default: isDefault };
    try {
      const { data } = editing
        ? await api.patch<PriceList>(`/price-lists/${list!.id}`, body)
        : await api.post<PriceList>("/price-lists", body);
      await onSaved(data);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar la lista"));
      setSaving(false);
    }
  };

  return (
    <FormSheet title={editing ? "Editar lista" : first ? "Tu primera lista de precios" : "Nueva lista de precios"} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); save(); }} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          {first && (
            <p className="px-1.5 text-[15px] leading-snug text-[#4A4658]">
              Elegí el margen de ganancia que se aplica sobre el costo de tus productos.
            </p>
          )}
          <div>
            <FieldLabel>Nombre</FieldLabel>
            <input className={FIELD} autoFocus={!editing && !first} required maxLength={60} aria-label="Nombre de la lista"
              placeholder="Mayorista" value={name} onChange={e => setName(e.target.value)} />
          </div>
          <div>
            <FieldLabel>Margen sobre el costo</FieldLabel>
            <div className="relative">
              <input type="text" inputMode="decimal" pattern="[0-9.,-]*" className={`${FIELD} pr-10`} aria-label="Margen sobre el costo"
                placeholder="60" value={markup} onChange={e => setMarkup(e.target.value)} />
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 mt-0.5 text-muted-foreground pointer-events-none">%</span>
            </div>
          </div>
          <div>
            <FieldLabel>Redondear hacia arriba a</FieldLabel>
            <ChoiceChips ariaLabel="Redondeo" wrap value={rounding} onChange={setRounding}
              options={ROUNDINGS.map(r => ({ value: String(r), label: r === 0 ? "Sin redondeo" : `$${r.toLocaleString("es-AR")}` }))} />
          </div>
          <p className="px-1.5 text-sm text-[#4A4658]" data-testid="list-example">
            Un producto de costo {formatARS(EXAMPLE_COST).replace(/,00$/, "")} queda en{" "}
            <span className="font-semibold text-foreground tabular-nums">{example === null ? "—" : formatARS(example).replace(/,00$/, "")}</span>.
          </p>
          {!first && !list?.is_default && (
            <SheetSwitch checked={isDefault} onChange={() => setIsDefault(v => !v)} title="Predeterminada">
              <span className="block text-sm text-[#4A4658]">La que usa una venta si no elegís otra.</span>
            </SheetSwitch>
          )}
          {editing && (!list!.is_default || list!.is_active) && (
            <button type="button" disabled={saving} onClick={() => save({ is_active: !list!.is_active })}
              className="min-h-[44px] px-1.5 font-semibold text-[15px] text-muted-foreground disabled:opacity-50">
              {list!.is_active ? "Archivar esta lista" : "Restaurar esta lista"}
            </button>
          )}
          {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
        </div>
        <FormSheetActions onCancel={onClose} saving={saving} label={editing ? "Guardar" : "Crear lista"} />
      </form>
    </FormSheet>
  );
}
