"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, ListChecks, MoreVertical, Pencil, Star } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { isEmployee } from "@/lib/account";
import { foldText, formatARS } from "@/lib/utils";
import { useAmountsHidden } from "@/contexts/PrivacyContext";
import { fetchPrices, type PriceList, type ProductPrice } from "@/lib/price-lists";
import type { Product } from "@/lib/sales";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import { BLOCK, GLASS } from "@/components/ui/glass";
import { CollapsibleSearch, FilterBar, FilterRow } from "@/components/ui/filters";
import { EmptyState, GLASS_MENU, GLASS_MENU_ITEM, LoadError } from "@/components/business/ui";
import { ProductThumb } from "@/components/business/ProductPhoto";
import { PriceListForm } from "@/components/business/PriceListForm";
import { PriceItemSheet } from "@/components/business/PriceItemSheet";
import { PriceListProductsSheet } from "@/components/business/PriceListProductsSheet";
import { CatalogCard } from "@/components/business/CatalogCard";

/** "+40%", "Al costo" o "−10%": la regla de la lista, que es su cifra. */
function ruleFigure(l: PriceList): string {
  const m = Number(l.markup_pct);
  if (m === 0) return "Al costo";
  return `${m > 0 ? "+" : "−"}${Math.abs(m).toLocaleString("es-AR")}%`;
}

function ruleDetail(l: PriceList): string {
  const base = Number(l.markup_pct) === 0 ? "El precio es el costo" : "Sobre el costo";
  return l.rounding ? `${base}, redondeado a $${l.rounding.toLocaleString("es-AR")}` : base;
}

/** Una lista de precios: cuánto vale cada producto en ella y de dónde sale. */
export default function PriceListPage() {
  useAmountsHidden();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { appUser } = useAuth();
  const canEdit = !isEmployee(appUser);
  const reaccionar = useReaccion();
  const [list, setList] = useState<PriceList | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [prices, setPrices] = useState<Map<number, ProductPrice>>(new Map());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [editing, setEditing] = useState(false);
  const [item, setItem] = useState<Product | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");

  const load = async () => {
    const [ls, ps, pr] = await Promise.all([
      api.get<PriceList[]>("/price-lists", { params: { include_inactive: true } }),
      api.get<Product[]>("/products"),
      fetchPrices(Number(id)),
    ]);
    const found = ls.data.find(l => l.id === Number(id));
    if (!found) { router.replace("/precios"); return; }
    setList(found);
    setProducts(ps.data);
    setPrices(pr);
  };
  const retry = () => {
    setLoading(true);
    setLoadError(false);
    load().catch(() => setLoadError(true)).finally(() => setLoading(false));
  };
  useEffect(() => { retry(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const term = foldText(search.trim());
  const shown = useMemo(() => products.filter(p => !term || foldText(p.name).includes(term)), [products, term]);
  const money = (v: number | string | null | undefined) =>
    v === null || v === undefined || v === "" ? null : formatARS(v).replace(/,00$/, "");

  const counts = useMemo(() => {
    let fixed = 0, out = 0;
    for (const p of products) {
      const src = prices.get(p.id)?.source;
      if (src === "afuera") out++;
      else if (src === "fijo" || src === "producto") fixed++;
    }
    return { selling: products.length - out, fixed, out };
  }, [products, prices]);

  const makeDefault = async () => {
    if (!list) return;
    try {
      await api.patch(`/price-lists/${list.id}`, { is_default: true });
      reaccionar("guardado", `${list.name} es la predeterminada`);
      await load();
    } catch {
      reaccionar("error", "No se pudo cambiar la predeterminada");
    }
  };

  return (
    <div className="space-y-3 md:space-y-5 md:pb-16">
      <div className="flex items-center justify-between gap-2">
        <button onClick={() => router.push("/precios")}
          className="inline-flex items-center gap-1.5 min-h-[44px] -ml-1 px-1 text-[15px] font-medium text-muted-foreground">
          <ArrowLeft className="w-4 h-4" /> Precios
        </button>
        {canEdit && list && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button aria-label="Más acciones" title="Más acciones"
                className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors outline-none">
                <MoreVertical className="w-5 h-5" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={4} className={GLASS_MENU}>
                <DropdownMenu.Item className={GLASS_MENU_ITEM} onSelect={() => setEditing(true)}>
                  <Pencil className="w-4 h-4 mr-2.5 text-muted-foreground" /> Editar la lista
                </DropdownMenu.Item>
                {products.length > 0 && (
                  <DropdownMenu.Item className={GLASS_MENU_ITEM} onSelect={() => setChoosing(true)}>
                    <ListChecks className="w-4 h-4 mr-2.5 text-muted-foreground" /> Elegir qué productos van
                  </DropdownMenu.Item>
                )}
                {!list.is_default && list.is_active && (
                  <DropdownMenu.Item className={GLASS_MENU_ITEM} onSelect={makeDefault}>
                    <Star className="w-4 h-4 mr-2.5 text-muted-foreground" /> Hacerla predeterminada
                  </DropdownMenu.Item>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
      </div>

      {loading ? (
        <div className="space-y-px" aria-busy="true">
          <div className="h-[200px] rounded-[34px] bg-ink/[0.05] animate-pulse mb-3" />
          {[0, 1, 2].map(i => <div key={i} className="h-[64px] rounded-2xl bg-ink/[0.04] animate-pulse mb-1" />)}
          <span className="sr-only">Cargando la lista</span>
        </div>
      ) : loadError || !list ? (
        <LoadError message="No se pudo cargar la lista." onRetry={retry} />
      ) : (
        <>
          {/* La regla de la lista es su cifra; abajo, cuántos productos se salen de ella. */}
          <section className={`${BLOCK} text-white`} data-testid="price-list-block">
            <div className="px-2 flex items-start justify-between gap-3">
              <h1 className="min-w-0 text-[22px] font-medium leading-tight tracking-[-0.02em] break-words">{list.name}</h1>
              {(list.is_default || !list.is_active) && (
                <span className="shrink-0 mt-0.5 px-2.5 py-1 rounded-full bg-white/[0.16] border border-white/25 text-xs font-semibold">
                  {list.is_active ? "Predeterminada" : "Archivada"}
                </span>
              )}
            </div>
            <p className="px-2 mt-3 text-[44px] font-medium leading-none tracking-[-0.04em] tabular-nums">{ruleFigure(list)}</p>
            <p className="px-2 mt-1.5 text-[15px] text-white/80">{ruleDetail(list)}</p>
            {products.length > 0 && (
              <div className={`${GLASS} mt-4 grid grid-cols-3 divide-x divide-white/15 py-2.5`}>
                {([
                  ["en la lista", counts.selling],
                  ["con precio fijo", counts.fixed],
                  ["afuera", counts.out],
                ] as const).map(([label, n]) => (
                  <div key={label} className="px-2 text-center">
                    <p className="text-xl font-medium tabular-nums">{n}</p>
                    <p className="text-[12px] leading-tight text-white/75">{label}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {canEdit && <CatalogCard list={list} products={products} prices={prices} onChanged={load} />}

          {/* Lo que va y lo que queda afuera se elige de una vez, tildando. */}
          {canEdit && products.length > 0 && (
            <button type="button" onClick={() => setChoosing(true)} data-testid="price-list-choose"
              className="w-full min-h-[52px] px-4 rounded-[20px] bg-card border border-border flex items-center gap-3 text-left">
              <ListChecks className="w-5 h-5 shrink-0 text-[#3B2FB3]" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-[15px] text-foreground">Elegir qué productos van</span>
                <span className="block text-sm text-muted-foreground truncate">
                  {counts.out === 0 ? "Hoy van todos" : `${counts.out} ${counts.out === 1 ? "queda" : "quedan"} afuera`}
                </span>
              </span>
            </button>
          )}

          {products.length > 8 && (
            <FilterBar>
              <FilterRow>
                <CollapsibleSearch open={searchOpen} onOpen={() => setSearchOpen(true)}
                  onClose={() => { setSearch(""); setSearchOpen(false); }}
                  value={search} onChange={setSearch} placeholder="Buscar un producto" />
              </FilterRow>
            </FilterBar>
          )}

          {products.length === 0 ? (
            <EmptyState text="Todavía no hay productos. Cuando los cargues con su costo, acá vas a ver lo que vale cada uno en esta lista." />
          ) : (
            <MotionList className="px-2">
              {shown.map(p => {
                const pp = prices.get(p.id);
                const out = pp?.source === "afuera";
                const value = money(pp?.price);
                const cost = money(p.cost);
                return (
                  <button type="button" key={p.id} disabled={!canEdit} onClick={() => setItem(p)} data-testid="price-row" data-no-press
                    className="w-full min-h-[64px] py-2 flex items-center gap-3 text-left border-b border-border last:border-b-0 active:bg-ink/[0.03] disabled:active:bg-transparent">
                    <ProductThumb product={p} />
                    <div className="min-w-0 flex-1">
                      <p className={`font-semibold text-[15.5px] truncate ${out ? "text-muted-foreground" : "text-foreground"}`}>{p.name}</p>
                      <p className="text-sm text-muted-foreground truncate">
                        {out ? "No se vende en esta lista"
                          : pp?.source === "fijo" ? "Precio fijo en esta lista"
                          : pp?.source === "producto" ? "Precio fijo del producto"
                          : cost ? <>Costo <span className="tabular-nums">{cost}</span></> : "Sin costo"}
                      </p>
                    </div>
                    {!out && (
                      <span className={`shrink-0 tabular-nums ${value ? "font-medium text-base text-foreground" : "text-sm text-muted-foreground"}`}>
                        {value ?? "Sin precio"}
                      </span>
                    )}
                  </button>
                );
              })}
            </MotionList>
          )}
        </>
      )}

      {editing && list && (
        <PriceListForm list={list} onClose={() => setEditing(false)}
          onSaved={async l => {
            setEditing(false);
            reaccionar("guardado", l.is_active === list.is_active ? "Lista guardada" : l.is_active ? "Lista restaurada" : "Lista archivada");
            if (!l.is_active) { router.push("/precios"); return; }
            await load();
          }} />
      )}
      {choosing && list && (
        <PriceListProductsSheet list={list} products={products} prices={prices} onClose={() => setChoosing(false)}
          onSaved={saved => {
            setChoosing(false);
            setPrices(new Map(saved.map(p => [p.product_id, p])));
            reaccionar("guardado", "Lista guardada");
          }} />
      )}
      {item && list && (
        <PriceItemSheet list={list} product={item} current={prices.get(item.id)} onClose={() => setItem(null)}
          onSaved={async saved => {
            setItem(null);
            setPrices(m => new Map(m).set(saved.product_id, saved));
            reaccionar("guardado", "Precio guardado");
          }} />
      )}
    </div>
  );
}
