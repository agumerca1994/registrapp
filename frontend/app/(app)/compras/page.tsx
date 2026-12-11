"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import api from "@/lib/api";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import { Fab } from "@/components/ui/fab";
import { useNuevo } from "@/lib/nuevo";
import { qtyWithUnit, type Product } from "@/lib/sales";
import { itemName, reloadPurchaseLists, usePurchaseLists } from "@/lib/purchases";
import { EmptyState, SCREEN_TITLE, SECTION_TITLE } from "@/components/business/ui";
import { Chip } from "@/components/ui/chip";
import { PurchaseListForm } from "@/components/business/PurchaseListForm";
import { PurchaseAddSheet } from "@/components/business/PurchaseAddSheet";
import type { StockLevel } from "@/components/business/types";

/**
 * Compras: una lista por proveedor o por lugar, que queda guardada y se le
 * suma lo que hace falta. Abajo, lo que se está acabando y todavía no está en
 * ninguna lista. Lo elaborado no aparece: se hace, no se compra.
 */
export default function ComprasPage() {
  const router = useRouter();
  const reaccionar = useReaccion();
  const { lists, loaded } = usePurchaseLists();
  const [products, setProducts] = useState<Product[]>([]);
  const [levels, setLevels] = useState<StockLevel[]>([]);
  const [creating, setCreating] = useState(false);
  const [reorder, setReorder] = useState<Product | null>(null);
  useNuevo(() => setCreating(true), "nueva");

  const loadStock = () => {
    api.get<StockLevel[]>("/stock").then(r => setLevels(r.data)).catch(() => {});
  };
  useEffect(() => {
    void reloadPurchaseLists();
    api.get<Product[]>("/products").then(r => setProducts(r.data)).catch(() => {});
    loadStock();
  }, []);

  const listed = new Set(lists.flatMap(l => l.items.map(i => i.product_id)));
  const running = levels.filter(l => l.alert && l.kind !== "elaborado" && !listed.has(l.product_id));

  return (
    <div className="space-y-3 md:space-y-5 md:pb-16">
      <div>
        <h1 className={SCREEN_TITLE}>Compras</h1>
        <p className="mt-0.5 text-[15px] leading-snug text-muted-foreground">
          Armá una lista por proveedor o por lugar, sumale lo que haga falta y mandala por WhatsApp.
        </p>
      </div>

      {!loaded ? (
        <div aria-busy="true">
          {[0, 1].map(i => <div key={i} className="h-[64px] rounded-2xl bg-ink/[0.04] animate-pulse mb-1" />)}
          <span className="sr-only">Cargando las listas</span>
        </div>
      ) : lists.length === 0 ? (
        <EmptyState
          text="Todavía no tenés listas de compras. Creá una por cada proveedor o lugar donde comprás, y anotá ahí lo que se va acabando."
          action="Crear mi primera lista" onAction={() => setCreating(true)} />
      ) : (
        <MotionList className="px-2">
          {lists.map(l => {
            const names = l.items.slice(0, 3).map(i => itemName(i, products)).filter(Boolean);
            const detail = l.items.length === 0 ? "Vacía"
              : names.join(", ") + (l.items.length > names.length ? ` y ${l.items.length - names.length} más` : "");
            return (
              <Link key={l.id} href={`/compras/${l.id}`} data-testid="purchase-list-row"
                className="min-h-[64px] flex items-center gap-3 border-b border-border last:border-b-0 py-2 active:opacity-60 transition-opacity">
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 font-semibold text-[15.5px] text-foreground truncate">{l.name}</span>
                    {l.open_purchase_id && <Chip tone="amber" className="shrink-0">Compra en curso</Chip>}
                  </span>
                  <span className="block text-sm text-muted-foreground truncate">{detail}</span>
                </span>
                {l.items.length > 0 && (
                  <span className="shrink-0 text-sm font-medium text-muted-foreground tabular-nums">
                    {l.items.length === 1 ? "1 cosa" : `${l.items.length} cosas`}
                  </span>
                )}
                <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </Link>
            );
          })}
        </MotionList>
      )}

      {running.length > 0 && (
        <MotionList as="section" className="px-2">
          <h2 className={`${SECTION_TITLE} mb-1`}>Se está acabando</h2>
          {running.map(r => {
            const p = products.find(x => x.id === r.product_id);
            return (
              <div key={r.product_id} className="min-h-[60px] flex items-center gap-3 border-b border-border last:border-b-0 py-1.5">
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold text-[15.5px] truncate">{r.name}</span>
                  <span className={`block text-sm truncate ${r.alert === "negativo" ? "text-destructive font-medium" : "text-muted-foreground"}`}>
                    Quedan {qtyWithUnit(r.on_hand, r.unit)}
                  </span>
                </span>
                <button type="button" disabled={!p} onClick={() => p && setReorder(p)}
                  className="h-10 px-4 rounded-full bg-ink text-background text-[15px] font-semibold shrink-0 active:scale-[0.97] transition-transform duration-100">
                  Reponer
                </button>
              </div>
            );
          })}
        </MotionList>
      )}

      <Fab label="Nueva lista" onClick={() => setCreating(true)} />

      {creating && (
        <PurchaseListForm
          onSaved={l => { setCreating(false); reaccionar("guardado", "Lista creada"); router.push(`/compras/${l.id}`); }}
          onClose={() => setCreating(false)} />
      )}
      {reorder && (
        <PurchaseAddSheet product={reorder}
          onDone={l => { reaccionar("guardado", `${reorder.name} en ${l.name}`); setReorder(null); }}
          onClose={() => setReorder(null)} />
      )}
    </div>
  );
}
