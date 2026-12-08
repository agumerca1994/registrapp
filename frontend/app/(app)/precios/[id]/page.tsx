"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { isEmployee } from "@/lib/account";
import { foldText, formatARS } from "@/lib/utils";
import { useAmountsHidden } from "@/contexts/PrivacyContext";
import { fetchPrices, markupLabel, type PriceList, type ProductPrice } from "@/lib/price-lists";
import type { Product } from "@/lib/sales";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import { Chip } from "@/components/ui/chip";
import { CollapsibleSearch, FilterBar, FilterRow } from "@/components/ui/filters";
import { EmptyState, LoadError, SCREEN_TITLE } from "@/components/business/ui";
import { ProductThumb } from "@/components/business/ProductPhoto";
import { PriceListForm } from "@/components/business/PriceListForm";
import { PriceItemSheet } from "@/components/business/PriceItemSheet";
import { CatalogCard } from "@/components/business/CatalogCard";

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
      <button onClick={() => router.push("/precios")}
        className="inline-flex items-center gap-1.5 min-h-[44px] -ml-1 px-1 text-[15px] font-medium text-muted-foreground">
        <ArrowLeft className="w-4 h-4" /> Precios
      </button>

      {loading ? (
        <div className="space-y-px" aria-busy="true">
          {[0, 1, 2].map(i => <div key={i} className="h-[64px] rounded-2xl bg-ink/[0.04] animate-pulse mb-1" />)}
          <span className="sr-only">Cargando la lista</span>
        </div>
      ) : loadError || !list ? (
        <LoadError message="No se pudo cargar la lista." onRetry={retry} />
      ) : (
        <>
          <div className="px-1 space-y-2">
            <div className="flex items-center gap-2">
              <h1 className={`${SCREEN_TITLE} truncate`}>{list.name}</h1>
              {list.is_default && <Chip tone="violet" className="ml-auto shrink-0">Predeterminada</Chip>}
              {!list.is_active && <Chip locked className="ml-auto shrink-0">Archivada</Chip>}
            </div>
            <p className="text-[15px] text-[#4A4658]">{markupLabel(list)}</p>
            {canEdit && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button onClick={() => setEditing(true)}
                  className="min-h-[44px] px-4 rounded-full bg-card border border-border text-[15px] font-semibold text-foreground active:scale-[0.97] transition-transform duration-100">
                  Editar la lista
                </button>
                {!list.is_default && list.is_active && (
                  <button onClick={makeDefault}
                    className="min-h-[44px] px-4 rounded-full text-[15px] font-semibold text-[#3B2FB3] active:scale-[0.97] transition-transform duration-100">
                    Hacerla predeterminada
                  </button>
                )}
              </div>
            )}
          </div>

          {canEdit && <CatalogCard list={list} products={products} prices={prices} onChanged={load} />}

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
