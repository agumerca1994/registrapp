"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Plus, ScanBarcode } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { isEmployee } from "@/lib/account";
import { useNuevo } from "@/lib/nuevo";
import { foldText } from "@/lib/utils";
import { useAmountsHidden } from "@/contexts/PrivacyContext";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import { Fab } from "@/components/ui/fab";
import { CollapsibleSearch, FilterBar, FilterChip, FilterRow } from "@/components/ui/filters";
import { ledgerAmount } from "@/components/movimientos/Ledger";
import ProductTour from "@/components/ProductTour";
import { productsIntroSteps } from "@/components/business/tours";
import { EmptyState, LoadError, SCREEN_TITLE } from "@/components/business/ui";
import { ProductFormModal, PRODUCT_KIND_LABELS, UNIT_LABELS } from "@/components/business/ProductFormModal";
import { StockInForm } from "@/components/business/StockInForm";
import { ProductThumb } from "@/components/business/ProductPhoto";
import { StockMovementModal } from "@/components/business/StockMovementModal";
import { StockHistoryModal } from "@/components/business/StockHistoryModal";
import { ProductSheet, type ProductAction } from "@/components/business/ProductSheet";
import { BarcodeScanner, type ScanResult } from "@/components/business/BarcodeScanner";
import { UnknownCodeSheet } from "@/components/business/UnknownCodeSheet";
import type { StockLevel } from "@/components/business/types";
import { productByCode, qtyWithUnit, type Product } from "@/lib/sales";


/** Lo que entra: un producto ya elegido, un código nuevo para crearlo, o nada (se busca en el form). */
type StockIn = { productId?: number; code?: string; fromScan?: boolean };

/**
 * El catálogo de un negocio y su stock. Tocar un producto abre su ficha (contar,
 * merma, movimientos, editar); lo que entra o se produce se carga con el + de
 * la barra ("Entró mercadería o produje"), que también crea el producto si no
 * existe. Los archivados quedan abajo, plegados: no se borran porque las
 * ventas viejas los siguen nombrando.
 *
 * "Escanear" carga stock con el código del envase: un código conocido abre el
 * ingreso de ese producto, y al guardarlo la cámara vuelve, así se recibe un
 * pedido entero de corrido. Uno desconocido se crea o se le pone a un producto.
 */
export default function ProductosPage() {
  useAmountsHidden();  // repinta la pantalla al ocultar/mostrar montos
  const reaccionar = useReaccion();
  // Un empleado lleva el stock (producción, conteos, merma) pero no arma el
  // catálogo: crear y editar productos es del dueño y los socios.
  const router = useRouter();
  const { appUser } = useAuth();
  const canEdit = !isEmployee(appUser);
  const [products, setProducts] = useState<Product[]>([]);
  const [levels, setLevels] = useState<Record<number, StockLevel>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const [editing, setEditing] = useState<Product | null>(null);
  const [stockIn, setStockIn] = useState<StockIn | null>(null);
  const [moving, setMoving] = useState<Product | null>(null);
  // `feedback`: lo último que se cargó, para verlo al volver a la cámara.
  const [scan, setScan] = useState<{ feedback?: ScanResult; skipCode?: string } | null>(null);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [history, setHistory] = useState<Product | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [lowOnly, setLowOnly] = useState(false);

  const load = async () => {
    const [p, s] = await Promise.all([
      api.get<Product[]>("/products?include_inactive=true"),
      api.get<StockLevel[]>("/stock").catch(() => ({ data: [] as StockLevel[] })),
    ]);
    setProducts(p.data);
    setLevels(Object.fromEntries(s.data.map(l => [l.product_id, l])));
  };
  // Sin esto, un error de red se leía como "todavía no cargaste productos".
  const retry = () => {
    setLoading(true);
    setLoadError(false);
    load().catch(() => setLoadError(true)).finally(() => setLoading(false));
  };
  useEffect(() => {
    // `?produccion=1` es el acceso "Producción" de Inicio: lo mismo que el +.
    if (new URLSearchParams(window.location.search).get("produccion") === "1") {
      setStockIn({});
      router.replace("/productos");
    }
    retry();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // "Entró mercadería o produje" en el + de la barra (`?entro=1` si venía de otra pantalla).
  useNuevo(() => setStockIn({}), "entro");
  // "Nuevo producto" en el + (sólo en Productos) y en el botón de la compu.
  const [creating, setCreating] = useState(false);
  useNuevo(() => { if (canEdit) setCreating(true); }, "nuevo", "producto");
  // El formulario necesita la lista para buscar: se abre cuando terminó de cargar.
  const openStockIn = !loading && stockIn !== null;

  const active = products.filter(p => p.is_active);
  const archived = products.filter(p => !p.is_active);
  const isLow = (p: Product) => p.track_stock && !!levels[p.id]?.alert;
  const lowCount = active.filter(isLow).length;
  const term = foldText(search.trim());
  const shown = active.filter(p => (!lowOnly || isLow(p)) && (!term || foldText(p.name).includes(term) || p.barcode === search.trim()));
  const detailProduct = products.find(p => p.id === detail);
  const takenCodes = products.flatMap(p => (p.barcode ? [p.barcode] : []));

  const closeStockIn = () => setStockIn(null);

  const onAction = (p: Product, action: ProductAction) => {
    if (action === "entro") setStockIn({ productId: p.id });
    else if (action === "ajustar") setMoving(p);
    else if (action === "historial") setHistory(p);
    else setEditing(p);
  };

  const onScan = (code: string): ScanResult | void => {
    const p = productByCode(products, code);
    if (p && p.is_active) { setScan(null); setStockIn({ productId: p.id, fromScan: true }); return; }
    if (p) return { tone: "warn", text: `${p.name} está archivado. Restauralo para cargarle stock.` };
    if (!canEdit) return { tone: "warn", text: "Ese código no está en tus productos. Lo carga el dueño o un socio." };
    setScan(null);
    if (active.length === 0) setStockIn({ code, fromScan: true });
    else setUnknownCode(code);
  };
  const steps = useMemo(() => productsIntroSteps({ canEdit }), [canEdit]);

  const stockLine = (p: Product) => {
    const level = levels[p.id];
    if (!p.track_stock || !level) return null;
    const n = Number(level.on_hand);
    if (level.alert === "negativo") {
      return <span className="text-destructive font-medium">Stock {qtyWithUnit(n, p.unit)}: cargá {p.kind === "elaborado" ? "la producción" : "lo que entró"}</span>;
    }
    return (
      <span className="inline-flex items-center gap-1.5">
        {level.alert === "bajo" && <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />}
        Hay {qtyWithUnit(n, p.unit)}{level.alert === "bajo" ? " (poco)" : ""}
      </span>
    );
  };

  return (
    <div className="space-y-3 md:space-y-5 md:pb-16">
      {!loading && !loadError && active.length > 0 && <ProductTour tourId="products-intro" steps={steps} />}
      <div className="flex items-center justify-between gap-3">
        <h1 className={SCREEN_TITLE}>Productos</h1>
        {/* En el celular está en el + de la barra; en la compu, acá. */}
        {canEdit && !loading && !loadError && (
          <button onClick={() => setCreating(true)}
            className="hidden md:inline-flex ml-auto items-center gap-1.5 min-h-[44px] px-4 rounded-full bg-card border border-border text-[15px] font-semibold text-foreground active:scale-[0.97] transition-transform duration-100">
            <Plus className="w-4 h-4" /> Nuevo producto
          </button>
        )}
        {!loading && !loadError && (active.length > 0 || canEdit) && (
          <button data-tour="products-scan" onClick={() => setScan({})} aria-label="Escanear un código" title="Escanear un código"
            className="w-11 h-11 shrink-0 rounded-full bg-card border border-border text-foreground flex items-center justify-center active:scale-[0.95] transition-transform duration-100">
            <ScanBarcode className="w-5 h-5" />
          </button>
        )}
      </div>

      {!loading && !loadError && active.length > 0 && (
        <FilterBar>
          <FilterRow>
            <CollapsibleSearch open={searchOpen} onOpen={() => setSearchOpen(true)}
              onClose={() => { setSearch(""); setSearchOpen(false); }}
              value={search} onChange={setSearch} placeholder="Buscar un producto" />
            {!searchOpen && lowCount > 0 && (
              <FilterChip label={`Poco stock (${lowCount})`} active={lowOnly} onClick={() => setLowOnly(v => !v)} />
            )}
          </FilterRow>
        </FilterBar>
      )}

      {loading ? (
        <div className="space-y-px" aria-busy="true">
          {[0, 1, 2].map(i => <div key={i} className="h-[64px] rounded-2xl bg-ink/[0.04] animate-pulse mb-1" />)}
          <span className="sr-only">Cargando los productos</span>
        </div>
      ) : loadError ? (
        <LoadError message="No se pudo cargar la lista de productos." onRetry={retry} />
      ) : active.length === 0 ? (
        canEdit
          ? <EmptyState text="Todavía no cargaste productos. Sin productos igual podés vender: en Ventas se pone el total."
              action="Agregar producto" onAction={() => setCreating(true)} />
          : <EmptyState text="Todavía no hay productos cargados. Los carga el dueño o un socio." />
      ) : shown.length === 0 ? (
        <p className="px-2 py-3 text-[15.5px] text-muted-foreground">
          {term ? "Ningún producto se llama así." : "Nada con poco stock."}
        </p>
      ) : (
        <MotionList className="px-2" data-tour="products-list">
          {shown.map(p => (
            <button type="button" key={p.id} onClick={() => setDetail(p.id)} data-testid="product-row" data-no-press
              className="w-full min-h-[64px] py-2 flex items-center gap-3 text-left border-b border-border last:border-b-0 active:bg-ink/[0.03]">
              <ProductThumb product={p} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-[15.5px] text-foreground truncate">{p.name}</p>
                <p className="text-sm text-muted-foreground truncate">
                  {stockLine(p) ?? <>{PRODUCT_KIND_LABELS[p.kind]}, por {UNIT_LABELS[p.unit].toLowerCase()}</>}
                </p>
              </div>
              <span className={`shrink-0 tabular-nums ${p.sale_price !== null && p.sale_price !== "" ? "font-medium text-base text-foreground" : "text-sm text-muted-foreground"}`}>
                {p.sale_price !== null && p.sale_price !== "" ? ledgerAmount(p.sale_price) : "Sin precio"}
              </span>
            </button>
          ))}
        </MotionList>
      )}

      {canEdit && archived.length > 0 && (
        <MotionList className="px-2">
          <button onClick={() => setShowArchived(v => !v)} aria-expanded={showArchived}
            className="inline-flex items-center gap-1 min-h-[44px] text-[15px] font-medium text-muted-foreground">
            Archivados ({archived.length})
            <ChevronDown className={`w-4 h-4 transition-transform ${showArchived ? "rotate-180" : ""}`} />
          </button>
          {showArchived && archived.map(p => (
            <div key={p.id} className="min-h-[52px] flex items-center gap-3 border-b border-border last:border-b-0">
              <p className="text-[15px] text-muted-foreground truncate flex-1">{p.name}</p>
              <button onClick={() => setEditing(p)} className="min-h-[44px] text-sm font-semibold text-[#3B2FB3] shrink-0">
                Ver o restaurar
              </button>
            </div>
          ))}
        </MotionList>
      )}

      {/* En la compu, y en el celular de un empleado: el + de la barra no está. */}
      {!loading && !loadError && (active.length > 0 || canEdit) && (
        <Fab label="Entró mercadería o produje" data-tour="products-add" onClick={() => setStockIn({})} />
      )}

      {/* La ficha se esconde mientras está abierto lo que se abrió desde ella, y vuelve al terminar. */}
      {detailProduct && detailProduct.is_active && !stockIn && !moving && !editing && !history && (
        <ProductSheet product={detailProduct} level={levels[detailProduct.id]} canEdit={canEdit}
          onAction={a => onAction(detailProduct, a)} onClose={() => setDetail(null)}
          onPriceChanged={load}
          onArchived={async () => {
            setDetail(null);
            reaccionar("guardado", "Producto archivado");
            await load();
          }} />
      )}
      {creating && (
        <ProductFormModal takenCodes={takenCodes} onClose={() => setCreating(false)}
          onSaved={async saved => {
            setCreating(false);
            reaccionar("guardado", `${saved.name} creado`);
            await load();
          }} />
      )}
      {editing && (
        <ProductFormModal takenCodes={takenCodes} product={editing} onClose={() => setEditing(null)}
          onSaved={async saved => {
            reaccionar("guardado", saved.is_active === editing.is_active ? "Producto guardado"
              : saved.is_active ? "Producto restaurado" : "Producto archivado");
            if (!saved.is_active) setDetail(null);
            setEditing(null);
            await load();
          }} />
      )}
      {openStockIn && (
        <StockInForm products={products} levels={levels} canCreate={canEdit}
          productId={stockIn?.productId} initialCode={stockIn?.code}
          onClose={closeStockIn}
          onSaved={async ({ product, text }) => {
            const fromScan = stockIn?.fromScan;
            closeStockIn();
            // Volviendo a la cámara, la t quedaría tapada: lo dice el aviso del escáner.
            if (!fromScan) reaccionar("guardado", text);
            await load();
            if (fromScan) setScan({ feedback: { tone: "ok", text: `${text}: ${product.name}` }, skipCode: product.barcode ?? undefined });
          }} />
      )}
      {moving && (
        <StockMovementModal product={moving} onClose={() => setMoving(null)}
          onSaved={async action => {
            reaccionar("guardado", action === "merma" ? "Merma cargada" : "Conteo guardado");
            setMoving(null);
            await load();
          }} />
      )}
      {unknownCode && (
        <UnknownCodeSheet code={unknownCode} products={products} onClose={() => setUnknownCode(null)}
          onCreate={() => { setStockIn({ code: unknownCode, fromScan: true }); setUnknownCode(null); }}
          onAssigned={async saved => {
            setUnknownCode(null);
            await load();
            setStockIn({ productId: saved.id, fromScan: true });
          }} />
      )}
      {scan && (
        <BarcodeScanner title="Escaneá el código" hint="Cargás lo que entró de ese producto."
          initialFeedback={scan.feedback} skipCode={scan.skipCode} onCode={onScan} onClose={() => setScan(null)} />
      )}
      {history && (
        <StockHistoryModal productId={history.id} productName={history.name}
          onChanged={load} onClose={() => setHistory(null)} />
      )}
    </div>
  );
}
