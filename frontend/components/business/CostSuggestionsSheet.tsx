"use client";

import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import api from "@/lib/api";
import { formatARS, getErrorMessage } from "@/lib/utils";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";

export interface CostSuggestion {
  product_id: number;
  name: string;
  cost: string | null;
  purchase_cost: string;
  purchase_date: string;
}

const money = (v: string | null) => (v === null ? "sin costo" : formatARS(v).replace(/,00$/, ""));

/**
 * Las compras que trajeron otro costo que el cargado, juntas. Nada se cambia
 * solo: una compra en oferta o un error de tipeo movería todas las listas. Se
 * tilda lo que se actualiza; "Dejar así" deja de proponer esas compras.
 */
export function CostSuggestionsSheet({ items, onDone, onClose }: {
  items: CostSuggestion[];
  onDone: (updated: number) => void | Promise<void>;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<Set<number>>(new Set(items.map(i => i.product_id)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const send = async (accept: boolean) => {
    setSaving(true);
    setError("");
    try {
      const ids = accept ? [...picked] : items.map(i => i.product_id);
      if (accept) {
        await api.post("/price-updates/suggestions/apply", { product_ids: ids });
        const rest = items.filter(i => !picked.has(i.product_id)).map(i => i.product_id);
        if (rest.length) await api.post("/price-updates/suggestions/dismiss", { product_ids: rest });
      } else {
        await api.post("/price-updates/suggestions/dismiss", { product_ids: ids });
      }
      await onDone(accept ? ids.length : 0);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
    }
  };

  return (
    <FormSheet title="Costos de las últimas compras" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); send(true); }} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          <p className="px-1.5 text-sm text-[#4A4658]">Te costaron distinto que el costo que tienen cargado. Tildá los que querés actualizar.</p>
          <div className="rounded-[22px] bg-white/70 border border-white/80 px-3 divide-y divide-ink/[0.08]">
            {items.map(i => (
              <label key={i.product_id} className="flex items-center gap-3 min-h-[56px] py-2 cursor-pointer" data-testid="suggestion-row">
                <input type="checkbox" checked={picked.has(i.product_id)} aria-label={`Actualizar ${i.name}`}
                  onChange={() => setPicked(s => { const n = new Set(s); if (n.has(i.product_id)) n.delete(i.product_id); else n.add(i.product_id); return n; })}
                  className="w-[18px] h-[18px] rounded-md accent-[#1C1B25] shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-[15px] text-foreground truncate">{i.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    Compra del {format(parseISO(i.purchase_date), "d MMM", { locale: es }).replace(".", "")}
                  </span>
                </span>
                <span className="shrink-0 text-right text-sm tabular-nums">
                  <span className="text-muted-foreground">{money(i.cost)} → </span>
                  <span className="font-semibold text-foreground">{money(i.purchase_cost)}</span>
                </span>
              </label>
            ))}
          </div>
          <button type="button" disabled={saving} onClick={() => send(false)}
            className="self-start min-h-[44px] px-1.5 font-semibold text-[15px] text-muted-foreground disabled:opacity-50">
            Dejar todos así
          </button>
          {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
        </div>
        <FormSheetActions onCancel={onClose} saving={saving} disabled={!picked.size}
          label={picked.size === 1 ? "Actualizar 1 costo" : `Actualizar ${picked.size} costos`} />
      </form>
    </FormSheet>
  );
}

/**
 * El aviso de que una compra trajo otro costo, con la hoja para revisarlo. Va
 * en Productos: ahí llega quien finalizó una compra sin actualizar los costos.
 */
export function CostSuggestionsNotice({ onChanged }: { onChanged?: () => void }) {
  const [items, setItems] = useState<CostSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const reaccionar = useReaccion();
  const load = () => { api.get<CostSuggestion[]>("/price-updates/suggestions").then(r => setItems(r.data)).catch(() => {}); };
  useEffect(load, []);
  if (items.length === 0) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} data-testid="cost-suggestions"
        className="w-full flex items-center gap-3 rounded-[22px] bg-[#EEEBFF] px-4 py-3 text-left active:scale-[0.99] transition-transform">
        <span className="min-w-0 flex-1 text-[15px] leading-snug text-foreground">
          {items.length === 1
            ? <><b className="font-semibold">{items[0].name}</b> te costó distinto en la última compra</>
            : <><b className="font-semibold">{items.length} productos</b> te costaron distinto en las últimas compras</>}
        </span>
        <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <CostSuggestionsSheet items={items} onClose={() => setOpen(false)}
          onDone={n => {
            setOpen(false);
            if (n) reaccionar("guardado", n === 1 ? "Costo actualizado" : `${n} costos actualizados`);
            load();
            onChanged?.();
          }} />
      )}
    </>
  );
}
