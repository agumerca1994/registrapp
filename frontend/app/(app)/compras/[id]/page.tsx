"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, MoreVertical, Pencil, Plus, Send, ShoppingCart } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import type { Product } from "@/lib/sales";
import { itemName, itemQty, purchaseMessage, reloadPurchaseLists, startPurchase, usePurchaseLists, type PurchaseItem } from "@/lib/purchases";
import { getErrorMessage } from "@/lib/utils";
import { EmptyState, GLASS_MENU, GLASS_MENU_ITEM, SCREEN_TITLE } from "@/components/business/ui";
import { Chip } from "@/components/ui/chip";
import { PurchaseListForm } from "@/components/business/PurchaseListForm";
import { PurchaseAddSheet } from "@/components/business/PurchaseAddSheet";
import { PurchaseItemSheet } from "@/components/business/PurchaseItemSheet";
import { PurchaseProductPicker } from "@/components/business/PurchaseProductPicker";
import type { StockLevel } from "@/components/business/types";

/** Una lista de compras: lo anotado, con cuánto, y mandarla por WhatsApp. */
export default function PurchaseListPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { appUser } = useAuth();
  const reaccionar = useReaccion();
  const { lists, loaded } = usePurchaseLists();
  const list = lists.find(l => l.id === Number(id)) ?? null;
  const [products, setProducts] = useState<Product[]>([]);
  const [levels, setLevels] = useState<StockLevel[]>([]);
  const [renaming, setRenaming] = useState(false);
  const [picking, setPicking] = useState(false);
  const [noting, setNoting] = useState(false);
  const [editing, setEditing] = useState<PurchaseItem | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    void reloadPurchaseLists();
    api.get<Product[]>("/products").then(r => setProducts(r.data)).catch(() => {});
    api.get<StockLevel[]>("/stock").then(r => setLevels(r.data)).catch(() => {});
  }, []);
  useEffect(() => { if (loaded && !list) router.replace("/compras"); }, [loaded, list, router]);

  if (!list) return <div className="h-40" aria-busy="true" />;

  // Empieza a comprar (o retoma la compra que quedó en curso) en su propia pantalla.
  const buy = async () => {
    setStarting(true);
    try {
      const p = await startPurchase(list.id);
      router.push(`/compras/compra/${p.id}`);
    } catch (err) {
      reaccionar("error", getErrorMessage(err, "No se pudo empezar la compra"));
      setStarting(false);
    }
  };

  const send = () => {
    const text = purchaseMessage(list, products, appUser?.tenant_name);
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };

  return (
    <div className="space-y-3 md:space-y-5 md:pb-16">
      <div className="flex items-center justify-between gap-2">
        <button onClick={() => router.push("/compras")}
          className="inline-flex items-center gap-1.5 min-h-[44px] -ml-1 px-1 text-[15px] font-medium text-muted-foreground">
          <ArrowLeft className="w-4 h-4" /> Compras
        </button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button aria-label="Más acciones" title="Más acciones"
              className="w-11 h-11 -mr-2 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent transition-colors outline-none">
              <MoreVertical className="w-5 h-5" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className={GLASS_MENU}>
              <DropdownMenu.Item className={GLASS_MENU_ITEM} onSelect={() => setRenaming(true)}>
                <Pencil className="w-4 h-4 mr-2.5 text-muted-foreground" /> Cambiar el nombre o borrar
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      <div className="flex items-center gap-3">
        <h1 className={`${SCREEN_TITLE} min-w-0 truncate`}>{list.name}</h1>
        {list.open_purchase_id && <Chip tone="amber" className="ml-auto shrink-0">Compra en curso</Chip>}
      </div>

      {list.items.length === 0 ? (
        <EmptyState text="Esta lista está vacía. Sumale productos o anotá a mano lo que no vendés, como bolsas o insumos." />
      ) : (
        <MotionList className="px-2" data-testid="purchase-items">
          {list.items.map(i => {
            const q = itemQty(i, products);
            return (
              <button key={i.id} type="button" data-no-press onClick={() => setEditing(i)} data-testid="purchase-item"
                className="w-full min-h-[56px] flex items-center gap-3 border-b border-border last:border-b-0 py-2 text-left active:opacity-60 transition-opacity">
                <span className="flex-1 min-w-0 font-semibold text-[15.5px] text-foreground truncate">{itemName(i, products)}</span>
                <span className={`shrink-0 text-[15px] tabular-nums ${q ? "font-medium text-foreground" : "text-muted-foreground"}`}>
                  {q || "Sin cantidad"}
                </span>
              </button>
            );
          })}
        </MotionList>
      )}

      <div className="flex flex-wrap gap-2 px-1">
        <button type="button" onClick={() => setPicking(true)}
          className="h-11 px-4 rounded-full border border-border bg-card text-[15px] font-semibold inline-flex items-center gap-1.5 active:scale-[0.97] transition-transform duration-100">
          <Plus className="w-4 h-4" /> Agregar productos
        </button>
        <button type="button" onClick={() => setNoting(true)}
          className="h-11 px-4 rounded-full border border-border bg-card text-[15px] font-semibold active:scale-[0.97] transition-transform duration-100">
          Anotar otra cosa
        </button>
      </div>

      <div className="space-y-2">
        <button type="button" onClick={buy} disabled={starting}
          className="w-full h-[52px] rounded-full bg-ink text-background font-semibold text-[15.5px] inline-flex items-center justify-center gap-2 disabled:opacity-60 active:scale-[0.98] transition-transform duration-100">
          <ShoppingCart className="w-4 h-4" /> {list.open_purchase_id ? "Seguir la compra" : "Iniciar compra"}
        </button>
        {list.items.length > 0 && (
          <button type="button" onClick={send}
            className="w-full h-[52px] rounded-full border border-border bg-card font-semibold text-[15.5px] inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform duration-100">
            <Send className="w-4 h-4" /> Mandar por WhatsApp
          </button>
        )}
      </div>

      {renaming && (
        <PurchaseListForm list={list}
          onSaved={() => { setRenaming(false); reaccionar("guardado", "Nombre cambiado"); }}
          onDeleted={() => { setRenaming(false); reaccionar("borrado", "Lista borrada"); router.replace("/compras"); }}
          onClose={() => setRenaming(false)} />
      )}
      {picking && <PurchaseProductPicker list={list} products={products} levels={levels} onClose={() => setPicking(false)} />}
      {noting && (
        <PurchaseAddSheet listId={list.id}
          onDone={() => { setNoting(false); reaccionar("guardado", "Anotado"); }}
          onClose={() => setNoting(false)} />
      )}
      {editing && (
        <PurchaseItemSheet item={editing} products={products}
          onDone={m => { setEditing(null); reaccionar("guardado", m); }}
          onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
