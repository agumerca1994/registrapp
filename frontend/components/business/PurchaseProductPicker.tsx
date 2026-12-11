"use client";

import { useMemo, useState } from "react";
import { Check, Search } from "lucide-react";
import { foldText } from "@/lib/utils";
import { qtyWithUnit, type Product } from "@/lib/sales";
import { FIELD } from "@/components/ui/form";
import { ProductThumb } from "@/components/business/ProductPhoto";
import { FormSheet } from "@/components/movimientos/FormSheet";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { itemQty, usePurchaseLists, type PurchaseList } from "@/lib/purchases";
import { PurchaseAddSheet } from "./PurchaseAddSheet";
import type { StockLevel } from "./types";

/**
 * Recorrer los productos para armar una lista: primero lo que se está
 * acabando, después el resto. Lo elaborado no va: se hace, no se compra.
 */
export function PurchaseProductPicker({ list, products, levels, onClose }: {
  list: PurchaseList;
  products: Product[];
  levels: StockLevel[];
  onClose: () => void;
}) {
  const reaccionar = useReaccion();
  const { lists } = usePurchaseLists();
  const current = lists.find(l => l.id === list.id) ?? list;
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState<Product | null>(null);

  const level = useMemo(() => new Map(levels.map(l => [l.product_id, l])), [levels]);
  const term = foldText(search.trim());
  const shown = useMemo(() => products
    .filter(p => p.is_active && p.kind === "reventa" && (!term || foldText(p.name).includes(term)))
    .sort((a, b) => (level.get(a.id)?.alert ? 0 : 1) - (level.get(b.id)?.alert ? 0 : 1) || a.name.localeCompare(b.name, "es")),
  [products, term, level]);

  const sub = (p: Product) => {
    const here = current.items.find(i => i.product_id === p.id);
    if (here) return { text: here.qty != null ? `En la lista: ${itemQty(here, products)}` : "Ya está en la lista", on: true };
    const elsewhere = lists.filter(l => l.id !== current.id && l.items.some(i => i.product_id === p.id));
    const lv = level.get(p.id);
    const stock = lv ? (lv.alert ? `Quedan ${qtyWithUnit(lv.on_hand, p.unit)}` : `Hay ${qtyWithUnit(lv.on_hand, p.unit)}`) : "";
    const parts = [stock, elsewhere.length ? `Está en ${elsewhere.map(l => l.name).join(" y ")}` : ""].filter(Boolean);
    return { text: parts.join(" · "), on: false, alert: !!lv?.alert };
  };

  return (
    <>
      <FormSheet title={`Agregar a ${current.name}`} onClose={onClose}>
        <div className="flex flex-col min-h-0 flex-1" data-testid="purchase-picker">
          <div className="px-3.5 pb-2">
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input className={`${FIELD} pl-10`} aria-label="Buscar un producto" placeholder="Buscar un producto"
                value={search} onChange={e => setSearch(e.target.value)} />
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 pb-3">
            {shown.length === 0 ? (
              <p className="px-1.5 py-2 text-[15px] text-muted-foreground">
                {term ? `Ningún producto se llama «${search.trim()}». Cerrá y anotalo a mano.` : "Todavía no tenés productos de reventa. Lo que compres para hacer cosas, anotalo a mano."}
              </p>
            ) : shown.map(p => {
              const s = sub(p);
              return (
                <button key={p.id} type="button" data-no-press onClick={() => setAdding(p)} data-testid="purchase-pick"
                  className="w-full min-h-[60px] flex items-center gap-3 border-b border-border last:border-b-0 py-1.5 text-left active:opacity-60 transition-opacity">
                  <ProductThumb product={p} />
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-[15.5px] truncate">{p.name}</span>
                    {s.text && <span className={`block text-sm truncate ${s.alert ? "text-destructive font-medium" : "text-muted-foreground"}`}>{s.text}</span>}
                  </span>
                  {s.on && <Check className="w-5 h-5 text-[#3B2FB3] shrink-0" strokeWidth={2.4} />}
                </button>
              );
            })}
          </div>
          <div className="shrink-0 px-3.5 pt-2.5 pb-3.5 border-t border-ink/[0.08]">
            <button type="button" onClick={onClose}
              className="w-full h-[52px] rounded-full bg-ink text-background font-semibold text-[15.5px] active:scale-[0.98] transition-transform duration-100">
              Listo
            </button>
          </div>
        </div>
      </FormSheet>
      {adding && (
        <PurchaseAddSheet product={adding} listId={current.id} stacked
          onDone={() => { reaccionar("guardado", `${adding.name} en la lista`); setAdding(null); }}
          onClose={() => setAdding(null)} />
      )}
    </>
  );
}
