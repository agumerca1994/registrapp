"use client";

import { useMemo, useState } from "react";
import { Check, Search } from "lucide-react";
import api from "@/lib/api";
import { foldText, getErrorMessage } from "@/lib/utils";
import type { PriceList, ProductPrice } from "@/lib/price-lists";
import type { Product } from "@/lib/sales";
import { FIELD } from "@/components/ui/form";
import { ProductThumb } from "@/components/business/ProductPhoto";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";

/** Tildar qué productos van en una lista; lo destildado queda afuera. Se guarda
 *  todo junto. Sacar uno con precio fijo no lo borra: si vuelve, vuelve con él. */
export function PriceListProductsSheet({ list, products, prices, onSaved, onClose }: {
  list: PriceList;
  products: Product[];
  prices: Map<number, ProductPrice>;
  onSaved: (prices: ProductPrice[]) => void | Promise<void>;
  onClose: () => void;
}) {
  const [inList, setInList] = useState<Set<number>>(
    () => new Set(products.filter(p => prices.get(p.id)?.source !== "afuera").map(p => p.id)));
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const term = foldText(search.trim());
  const shown = useMemo(() => products.filter(p => !term || foldText(p.name).includes(term)), [products, term]);
  const toggle = (id: number) => setInList(s => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  // "Todos" y "Ninguno" valen para lo que se ve: con una búsqueda, sólo para eso.
  const setShown = (on: boolean) => setInList(s => {
    const next = new Set(s);
    for (const p of shown) if (on) next.add(p.id); else next.delete(p.id);
    return next;
  });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const { data } = await api.put<ProductPrice[]>(`/price-lists/${list.id}/excluded`, {
        product_ids: products.filter(p => !inList.has(p.id)).map(p => p.id),
      });
      await onSaved(data);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
    }
  };

  const out = products.length - inList.size;
  return (
    <FormSheet title={`Qué va en ${list.name}`} onClose={onClose}>
      <form onSubmit={save} className={FORM_SHEET_FORM} data-testid="price-list-products">
        <div className={FORM_SHEET_BODY}>
          <p className="px-1.5 text-sm text-[#4A4658]">
            Lo que destildes no se vende en esta lista ni aparece en su catálogo.
          </p>
          {products.length > 8 && (
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
              <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar un producto"
                aria-label="Buscar un producto" className={`${FIELD} pl-10`} />
            </div>
          )}
          <div className="flex items-center justify-between gap-2 px-1.5">
            <p className="text-sm text-muted-foreground tabular-nums">
              {inList.size} en la lista{out > 0 && `, ${out} afuera`}
            </p>
            <div className="flex gap-1">
              <button type="button" onClick={() => setShown(true)} className="min-h-[40px] px-2 text-sm font-semibold text-[#3B2FB3]">Todos</button>
              <button type="button" onClick={() => setShown(false)} className="min-h-[40px] px-2 text-sm font-semibold text-[#3B2FB3]">Ninguno</button>
            </div>
          </div>
          <div className="rounded-[22px] bg-white/70 border border-white/80 px-3 divide-y divide-ink/[0.08]">
            {shown.map(p => {
              const on = inList.has(p.id);
              const fixed = prices.get(p.id)?.source === "fijo";
              return (
                <button type="button" key={p.id} role="checkbox" aria-checked={on} onClick={() => toggle(p.id)}
                  data-testid="price-list-product" data-no-press
                  className="w-full min-h-[60px] py-2 flex items-center gap-3 text-left">
                  <ProductThumb product={p} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className={`block font-semibold text-[15px] truncate ${on ? "text-foreground" : "text-muted-foreground"}`}>{p.name}</span>
                    {fixed && <span className="block text-sm text-muted-foreground">Con precio fijo</span>}
                  </span>
                  <span className={`shrink-0 w-6 h-6 rounded-md border flex items-center justify-center ${on ? "bg-ink border-ink text-background" : "bg-card border-border"}`}>
                    {on && <Check className="w-4 h-4" strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
            {shown.length === 0 && <p className="py-4 text-sm text-muted-foreground">No hay productos con ese nombre.</p>}
          </div>
          {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
        </div>
        <FormSheetActions onCancel={onClose} saving={saving} label="Guardar" />
      </form>
    </FormSheet>
  );
}
