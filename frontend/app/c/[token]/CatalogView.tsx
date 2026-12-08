"use client";

import { useEffect, useMemo, useState } from "react";
import { MessageCircle, Minus, Plus, Search } from "lucide-react";
import { foldText, formatARS } from "@/lib/utils";
import { siteHref } from "@/lib/site";

const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/$/, "");

interface CatalogProduct {
  id: number;
  name: string;
  unit: "unidad" | "porcion" | "kg";
  price: string;
  color: string | null;
  photo_rev: number | null;
}
interface Catalog {
  business: string;
  phone: string | null;
  products: CatalogProduct[];
}

const money = (n: number | string) => formatARS(n).replace(/,00$/, "");
const step = (p: CatalogProduct) => (p.unit === "kg" ? 0.5 : 1);
const qtyLabel = (p: CatalogProduct, q: number) => {
  const n = q.toLocaleString("es-AR", { maximumFractionDigits: 3 });
  return p.unit === "kg" ? `${n} kg` : p.unit === "porcion" ? `${n} ${q === 1 ? "porción" : "porciones"}` : n;
};
const unitNote = (p: CatalogProduct) => (p.unit === "kg" ? "el kilo" : p.unit === "porcion" ? "la porción" : "");

/** El pedido como lo lee el negocio en su WhatsApp. */
export function orderMessage(c: Catalog, cart: Map<number, number>): string {
  const lines = c.products.filter(p => cart.get(p.id)).map(p => {
    const q = cart.get(p.id)!;
    const amount = q * Number(p.price);
    return p.unit === "unidad" ? `• ${q} × ${p.name}: ${money(amount)}` : `• ${qtyLabel(p, q)} de ${p.name}: ${money(amount)}`;
  });
  const total = c.products.reduce((s, p) => s + (cart.get(p.id) ?? 0) * Number(p.price), 0);
  return `¡Hola! Quiero hacer este pedido:\n\n${lines.join("\n")}\n\nTotal: ${money(total)}`;
}

/**
 * Lo que ve el cliente: los productos con foto y precio, un buscador, y el
 * pedido que arma tocando "+". "Pedir por WhatsApp" abre el chat del negocio
 * con el pedido escrito; el pedido no entra solo a tood. Sin WhatsApp cargado
 * en el catálogo, se ve sin el pedido.
 */
export function CatalogView({ token }: { token: string }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const storeKey = `tood:pedido:${token}`;
  const [cart, setCart] = useState<Map<number, number>>(new Map());

  useEffect(() => {
    fetch(`${API_URL}/catalog/${encodeURIComponent(token)}`)
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then((data: Catalog) => {
        setCatalog(data);
        try {
          const saved: [number, number][] = JSON.parse(localStorage.getItem(storeKey) ?? "[]");
          const ids = new Set(data.products.map(p => p.id));
          setCart(new Map(saved.filter(([id, q]) => ids.has(id) && q > 0)));
        } catch { /* un pedido guardado roto no frena el catálogo */ }
      })
      .catch(() => setFailed(true));
  }, [token, storeKey]);

  const change = (p: CatalogProduct, delta: number) => {
    setCart(prev => {
      const next = new Map(prev);
      const q = Math.max(0, Math.round(((next.get(p.id) ?? 0) + delta) * 1000) / 1000);
      if (q) next.set(p.id, q); else next.delete(p.id);
      try { localStorage.setItem(storeKey, JSON.stringify([...next])); } catch { /* modo privado */ }
      return next;
    });
  };

  const term = foldText(query.trim());
  const shown = useMemo(
    () => (catalog?.products ?? []).filter(p => !term || foldText(p.name).includes(term)),
    [catalog, term],
  );
  const count = cart.size;
  const total = (catalog?.products ?? []).reduce((s, p) => s + (cart.get(p.id) ?? 0) * Number(p.price), 0);
  const canOrder = !!catalog?.phone;

  if (failed) {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center px-6 text-center bg-background">
        <p className="text-xl font-medium text-foreground">Este catálogo ya no está disponible</p>
        <p className="mt-2 text-[15px] text-muted-foreground">Pedile el link nuevo a quien te lo mandó.</p>
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-background">
      <div className="mx-auto max-w-xl px-4 pt-8" style={{ paddingBottom: count ? "calc(7rem + env(safe-area-inset-bottom))" : "3rem" }}>
        {catalog === null ? (
          <div aria-busy="true">
            <div className="h-9 w-2/3 rounded-xl bg-ink/[0.06] animate-pulse" />
            {[0, 1, 2, 3].map(i => <div key={i} className="mt-3 h-[76px] rounded-2xl bg-ink/[0.04] animate-pulse" />)}
            <span className="sr-only">Cargando el catálogo</span>
          </div>
        ) : (
          <>
            <h1 className="font-display text-[30px] font-medium leading-tight tracking-[-0.02em] text-foreground">{catalog.business}</h1>
            <p className="mt-1 text-[15px] text-[#4A4658]">
              {canOrder ? "Tocá + en lo que quieras y mandanos el pedido por WhatsApp." : "Nuestros productos y precios."}
            </p>

            {catalog.products.length > 6 && (
              <label className="mt-4 flex items-center gap-2 h-11 px-4 rounded-full bg-card border border-border">
                <Search className="w-4 h-4 text-muted-foreground shrink-0" />
                <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Buscar"
                  aria-label="Buscar un producto" className="min-w-0 flex-1 bg-transparent outline-none text-[15px]" />
              </label>
            )}

            <ul className="mt-4 divide-y divide-border">
              {shown.map(p => {
                const q = cart.get(p.id) ?? 0;
                const color = p.color ?? "#94a3b8";
                return (
                  <li key={p.id} className="flex items-center gap-3 py-3" data-testid="catalog-item">
                    <span className="w-16 h-16 shrink-0 rounded-2xl overflow-hidden flex items-center justify-center text-2xl font-semibold"
                      style={{ background: p.photo_rev ? "rgba(28,27,37,0.05)" : `${color}22`, color }} aria-hidden="true">
                      {p.photo_rev
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={`${API_URL}/catalog/${encodeURIComponent(token)}/photos/${p.id}?v=${p.photo_rev}`} alt="" loading="lazy"
                            className="w-full h-full object-cover" />
                        : p.name.trim().charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[16px] leading-snug text-foreground">{p.name}</p>
                      <p className="text-[15px] tabular-nums text-foreground">
                        {money(p.price)}
                        {unitNote(p) && <span className="text-sm text-muted-foreground"> {unitNote(p)}</span>}
                      </p>
                    </div>
                    {canOrder && (q ? (
                      <div className="shrink-0 flex items-center gap-1 rounded-full bg-ink text-background p-1">
                        <button type="button" onClick={() => change(p, -step(p))} aria-label={`Sacar ${p.name}`}
                          className="w-9 h-9 rounded-full flex items-center justify-center active:bg-white/10"><Minus className="w-4 h-4" /></button>
                        <span className="min-w-[2.5rem] text-center text-sm font-semibold tabular-nums" aria-live="polite">{qtyLabel(p, q)}</span>
                        <button type="button" onClick={() => change(p, step(p))} aria-label={`Sumar ${p.name}`}
                          className="w-9 h-9 rounded-full flex items-center justify-center active:bg-white/10"><Plus className="w-4 h-4" /></button>
                      </div>
                    ) : (
                      <button type="button" onClick={() => change(p, step(p))} aria-label={`Agregar ${p.name}`}
                        className="shrink-0 w-11 h-11 rounded-full bg-card border border-border flex items-center justify-center active:scale-95 transition-transform">
                        <Plus className="w-5 h-5" />
                      </button>
                    ))}
                  </li>
                );
              })}
            </ul>
            {shown.length === 0 && (
              <p className="py-8 text-center text-[15px] text-muted-foreground">
                {catalog.products.length ? "No hay nada con ese nombre." : "Todavía no hay productos."}
              </p>
            )}

            <a href={siteHref("/negocio")} className="mt-10 block text-center text-xs text-muted-foreground">
              Catálogo hecho con <span className="font-semibold text-[#3B2FB3]">tood</span>
            </a>
          </>
        )}
      </div>

      {catalog && canOrder && count > 0 && (
        <div className="fixed inset-x-0 bottom-0 px-4 pt-3 bg-gradient-to-t from-background via-background/95 to-transparent"
          style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}>
          <a href={`https://wa.me/${catalog.phone!.replace(/\D/g, "")}?text=${encodeURIComponent(orderMessage(catalog, cart))}`}
            target="_blank" rel="noopener noreferrer" data-testid="catalog-order"
            className="mx-auto max-w-xl h-14 flex items-center justify-between gap-3 rounded-full bg-[#1F9D55] text-white px-5 font-semibold text-[16px] shadow-flota active:scale-[0.98] transition-transform">
            <span className="flex items-center gap-2"><MessageCircle className="w-5 h-5" /> Pedir por WhatsApp</span>
            <span className="tabular-nums">{money(total)}</span>
          </a>
        </div>
      )}
    </main>
  );
}
