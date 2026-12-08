"use client";

import { useEffect, useMemo, useState } from "react";
import api from "@/lib/api";
import { foldText, formatARS, getErrorMessage, parseAmount } from "@/lib/utils";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { FIELD, FieldLabel, SegmentedToggle } from "@/components/ui/form";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions, SheetSwitch } from "@/components/movimientos/FormSheet";

type Scope = "todos" | "reventa" | "elaborado" | "seleccion";

interface Row {
  product_id: number;
  name: string;
  field: "costo" | "precio";
  old: string | null;
  new: string | null;
  sale_old: string | null;
  sale_new: string | null;
  sale_fixed?: boolean;
  skip: string | null;
  fixed?: { list_id: number; list_name: string; old: string; new: string | null }[];
}

export interface PriceUpdateDone {
  id: number;
  count: number;
}

const money = (v: string | number | null) => (v === null ? null : formatARS(v).replace(/,00$/, ""));

/**
 * "Actualizar precios": sube o baja de una vez el costo de lo que va por costo
 * y el precio de venta de lo que tiene precio propio. Tres preguntas en una
 * sola hoja (a qué productos, cuánto, y la lista de cómo queda cada uno) y
 * nada que configurar antes. La lista es también la selección: se destilda lo
 * que no va, o con "Elegir" se tilda lo que sí.
 */
export function PriceUpdateSheet({ onDone, onClose }: {
  onDone: (u: PriceUpdateDone) => void | Promise<void>;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<Scope>("todos");
  const [direction, setDirection] = useState<"up" | "down">("up");
  const [mode, setMode] = useState<"pct" | "monto">("pct");
  const [amount, setAmount] = useState("");
  const [rounding, setRounding] = useState("0");
  // Los precios fijos de las listas suben con el producto, salvo que se apague.
  const [includeFixed, setIncludeFixed] = useState(true);
  const [rows, setRows] = useState<Row[] | null>(null);
  // Con un alcance, todo va salvo lo que se destilda; con "Elegir", nada va salvo lo que se tilda.
  const [off, setOff] = useState<Set<number>>(new Set());
  const [on, setOn] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const number = amount.trim() ? parseAmount(amount) : 0;
  const value = direction === "down" ? -number : number;

  // La vista previa se pide sola mientras se tipea (con una pausa corta). Sin
  // monto se pide igual, con 1, para mostrar qué productos entran.
  useEffect(() => {
    const t = setTimeout(() => {
      api.post<Row[]>("/price-updates/preview", {
        scope: scope === "seleccion" ? "todos" : scope, mode,
        value: value || 1, rounding: Number(rounding), include_fixed: includeFixed,
      }).then(({ data }) => { setRows(data); setError(""); })
        .catch(err => setError(getErrorMessage(err, "No se pudo calcular")));
    }, 250);
    return () => clearTimeout(t);
  }, [scope, mode, value, rounding, includeFixed]);

  const chooseScope = (s: Scope) => {
    setScope(s);
    setOff(new Set());
    setOn(new Set());
    setQuery("");
  };
  const isOn = (r: Row) => !r.skip && (scope === "seleccion" ? on.has(r.product_id) : !off.has(r.product_id));
  const toggle = (id: number) => {
    const flip = (set: Set<number>) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };
    if (scope === "seleccion") setOn(flip); else setOff(flip);
  };

  const picked = useMemo(() => (rows ?? []).filter(isOn), [rows, off, on, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const anyFixed = (rows ?? []).some(r => !r.skip && (r.fixed?.length ?? 0) > 0);
  const anyPrice = (rows ?? []).some(r => r.field === "precio" && !r.skip) || (includeFixed && anyFixed);
  const term = foldText(query.trim());
  const shown = (rows ?? []).filter(r => !term || foldText(r.name).includes(term));

  const apply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!number) { setError("Poné cuánto."); return; }
    if (!picked.length) { setError("No hay ningún producto tildado."); return; }
    setSaving(true);
    setError("");
    try {
      const { data } = await api.post<PriceUpdateDone>("/price-updates", {
        scope, mode, value, rounding: Number(rounding), product_ids: picked.map(r => r.product_id),
        include_fixed: includeFixed,
      });
      await onDone(data);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo actualizar"));
      setSaving(false);
    }
  };

  return (
    <FormSheet title="Actualizar precios" onClose={onClose}>
      <form onSubmit={apply} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          <div>
            <FieldLabel>A qué productos</FieldLabel>
            <SegmentedToggle<Scope> ariaLabel="A qué productos" value={scope} onChange={chooseScope} className="mt-1"
              options={[
                { value: "todos", label: "Todos" },
                { value: "reventa", label: "Reventa" },
                { value: "elaborado", label: "Elaborados" },
                { value: "seleccion", label: "Elegir" },
              ]} />
          </div>

          <div>
            <FieldLabel>Cuánto</FieldLabel>
            <div className="mt-1 grid grid-cols-[1fr_auto] gap-2 items-center">
              <SegmentedToggle<"up" | "down"> ariaLabel="Subir o bajar" value={direction} onChange={setDirection}
                options={[{ value: "up", label: "Subir" }, { value: "down", label: "Bajar" }]} />
              <SegmentedToggle<"pct" | "monto"> ariaLabel="Por porcentaje o por monto" value={mode} onChange={setMode}
                className="w-[112px]" options={[{ value: "pct", label: "%" }, { value: "monto", label: "$" }]} />
            </div>
            <div className="relative mt-2">
              {mode === "monto" && <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">$</span>}
              <input className={`${FIELD} text-lg tabular-nums ${mode === "monto" ? "!pl-7" : ""} pr-9`} autoFocus
                type="text" inputMode="decimal" pattern="[0-9.,]*" aria-label="Cuánto"
                placeholder={mode === "pct" ? "10" : "200"} value={amount} onChange={e => setAmount(e.target.value)} />
              {mode === "pct" && <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">%</span>}
            </div>
          </div>

          {anyFixed && (
            <SheetSwitch checked={includeFixed} onChange={() => setIncludeFixed(v => !v)}
              title="También sus precios fijos en las listas">
              <span className="block text-sm text-muted-foreground leading-snug">
                {includeFixed ? "Suben igual que el producto." : "Quedan como están: se siguen vendiendo a ese precio."}
              </span>
            </SheetSwitch>
          )}

          {anyPrice && (
            <div>
              <FieldLabel>Redondear los precios de venta</FieldLabel>
              <ChoiceChips ariaLabel="Redondear los precios de venta" value={rounding} onChange={setRounding} className="mt-1"
                options={[["0", "No"], ["10", "A $10"], ["50", "A $50"], ["100", "A $100"]].map(([v, l]) => ({ value: v, label: l }))} />
            </div>
          )}

          <div>
            <div className="flex items-baseline justify-between px-1.5">
              <FieldLabel>Cómo queda</FieldLabel>
              {rows && <span className="text-xs text-muted-foreground">{picked.length} de {rows.filter(r => !r.skip).length}</span>}
            </div>
            {rows && rows.length > 8 && (
              <input className={`${FIELD} mt-1`} type="search" aria-label="Buscar un producto para actualizar"
                placeholder="Buscar" value={query} onChange={e => setQuery(e.target.value)} />
            )}
            {rows === null ? (
              <div className="mt-1 h-[120px] rounded-2xl bg-ink/[0.04] animate-pulse" />
            ) : rows.length === 0 ? (
              <p className="mt-1 px-1.5 text-sm text-muted-foreground">No hay productos de ese tipo.</p>
            ) : (
              <div className="mt-1 rounded-[22px] bg-white/70 border border-white/80 px-3 divide-y divide-ink/[0.08]">
                {shown.map(r => {
                  const checked = isOn(r);
                  const label = r.field === "precio" ? "Precio" : "Costo";
                  return (
                    <label key={r.product_id} data-testid="update-row"
                      className={`flex items-center gap-3 min-h-[56px] py-2 ${r.skip ? "opacity-55" : "cursor-pointer"}`}>
                      <input type="checkbox" checked={checked} disabled={!!r.skip} onChange={() => toggle(r.product_id)}
                        aria-label={`Actualizar ${r.name}`} className="w-[18px] h-[18px] rounded-md accent-[#1C1B25] shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-[15px] text-foreground truncate">{r.name}</span>
                        <span className="block text-xs text-muted-foreground truncate">
                          {r.skip ? `No se actualiza: ${r.skip}`
                            : number && checked ? <>{label} <span className="tabular-nums">{money(r.old)} → {money(r.new)}</span></>
                            : <>{label} <span className="tabular-nums">{money(r.old)}</span></>}
                        </span>
                        {!r.skip && r.fixed?.map(f => (
                          <span key={f.list_id} className="block text-xs text-muted-foreground truncate">
                            Fijo en {f.list_name}{" "}
                            <span className="tabular-nums">
                              {money(f.old)}{number && checked && includeFixed && f.new !== null ? <> → {money(f.new)}</> : null}
                            </span>
                          </span>
                        ))}
                      </span>
                      {!r.skip && (
                        <span className="shrink-0 text-right tabular-nums">
                          <span className="block font-medium text-[15px] text-foreground">
                            {money(number && checked ? r.sale_new : r.sale_old) ?? "—"}
                          </span>
                          <span className={`block text-[11px] ${r.sale_fixed && !includeFixed ? "text-[#B45309]" : "text-muted-foreground"}`}>
                            {r.sale_fixed && !includeFixed ? "no cambia" : "de venta"}
                          </span>
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            )}
            <p className="mt-1.5 px-1.5 text-xs text-muted-foreground">
              El precio de venta es el de tu lista predeterminada.
            </p>
          </div>
          {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
        </div>
        <FormSheetActions onCancel={onClose} saving={saving} disabled={!number || !picked.length}
          label={picked.length === 1 ? "Actualizar 1 producto" : `Actualizar ${picked.length} productos`} />
      </form>
    </FormSheet>
  );
}
