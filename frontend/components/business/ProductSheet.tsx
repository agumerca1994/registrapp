"use client";

import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { format, isToday, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { ChevronDown, X } from "lucide-react";
import api from "@/lib/api";
import { formatARS, getErrorMessage } from "@/lib/utils";
import { useExitGhost } from "@/lib/motion";
import { OverlayLayer, useOverlay } from "@/lib/overlay";
import { GLASS_SHEET, VIOLET } from "@/components/ui/glass";
import { PRODUCT_KIND_LABELS, UNIT_LABELS } from "@/components/business/ProductFormModal";
import { STOCK_KIND_LABELS, type StockLevel, type StockMovement } from "@/components/business/types";
import { qtyWithUnit, type Product } from "@/lib/sales";
import { usePhotoUrl } from "@/lib/product-photo";

const qty = (n: number | string) => Number(n).toLocaleString("es-AR", { maximumFractionDigits: 3 });
const signed = (n: number) => `${n > 0 ? "+" : "−"}${qty(Math.abs(n))}`;

export type ProductAction = "entro" | "ajustar" | "historial" | "editar";

interface PriceChange {
  id: number;
  field: "costo" | "precio" | "lista";
  list_name?: string | null;
  old_value: string | null;
  new_value: string | null;
  source: "manual" | "masivo" | "compra";
  created_at: string;
}
interface PriceHistory {
  changes: PriceChange[];
  suggestion: { purchase_cost: string; purchase_date: string; cost: string | null } | null;
}

const SOURCE_LABELS: Record<PriceChange["source"], string> = {
  manual: "a mano", masivo: "actualización de precios", compra: "por una compra",
};

/**
 * La ficha de un producto, al tocarlo en la lista: cuánto hay, lo que se le
 * puede hacer al stock y lo último que pasó. Reemplaza al menú ⋮ de cada fila,
 * que escondía todo eso detrás de un ícono chico.
 */
export function ProductSheet({ product, level, canEdit, onAction, onArchived, onPriceChanged, onClose }: {
  product: Product;
  level?: StockLevel;
  canEdit: boolean;
  onAction: (action: ProductAction) => void;
  onArchived: () => void | Promise<void>;
  /** Se actualizó el costo desde el aviso de una compra. */
  onPriceChanged?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const ghost = useExitGhost<HTMLDivElement>();
  const layer = useOverlay();
  const [moves, setMoves] = useState<StockMovement[] | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [error, setError] = useState("");
  const tracked = product.track_stock && !!level;

  useEffect(() => {
    if (!product.track_stock) return;
    api.get<StockMovement[]>(`/stock/movements?product_id=${product.id}&limit=3`)
      .then(({ data }) => setMoves(data)).catch(() => setMoves([]));
  }, [product.id, product.track_stock]);

  // El historial y el aviso de la compra son del dueño: un empleado no ve costos.
  const [history, setHistory] = useState<PriceHistory | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const loadHistory = () => api.get<PriceHistory>(`/products/${product.id}/price-history`)
    .then(({ data }) => setHistory(data)).catch(() => {});
  useEffect(() => {
    if (canEdit) loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id, canEdit]);

  const answerSuggestion = async (accept: boolean) => {
    setBusy(true);
    setError("");
    try {
      await api.post(`/price-updates/suggestions/${accept ? "apply" : "dismiss"}`, { product_ids: [product.id] });
      await loadHistory();
      if (accept) await onPriceChanged?.();
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
    } finally {
      setBusy(false);
    }
  };

  const archive = async () => {
    setArchiving(true);
    setError("");
    try {
      await api.patch(`/products/${product.id}`, { is_active: false });
      await onArchived();
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo archivar"));
      setArchiving(false);
    }
  };

  const money = (v: number | string | null) => (v !== null && v !== "" ? formatARS(v).replace(/,00$/, "") : null);
  // El precio es el de la lista predeterminada; el costo, lo que se cargó.
  const price = money(product.sale_price) ?? "Sin precio";
  const cost = product.pricing === "precio" ? null : money(product.cost);
  const suggestion = history?.suggestion ?? null;
  // Sólo el alta no es historia: se muestra cuando algo cambió.
  const changes = history?.changes ?? [];
  const hasHistory = changes.some(c => c.old_value !== null);
  const onHand = level ? Number(level.on_hand) : 0;
  const elaborado = product.kind === "elaborado";
  const photo = usePhotoUrl(product);

  return (
    <OverlayLayer.Provider value={layer}>
    <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay
          ref={ghost}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-ink/30 p-2.5 animate-fade-in"
          style={{ paddingBottom: "calc(0.625rem + env(safe-area-inset-bottom))" }}
        >
          <Dialog.Content
            aria-describedby={undefined}
            className={`relative w-full sm:max-w-[400px] max-h-[88vh] overflow-y-auto overscroll-contain rounded-[34px] ${GLASS_SHEET} shadow-flota px-3.5 pt-2.5 pb-3.5 animate-sheet-in outline-none`}
          >
            <div className="sm:hidden w-10 h-1 rounded-full bg-ink/20 mx-auto mb-3" />
            <Dialog.Close aria-label="Cerrar"
              className={`absolute z-10 w-10 h-10 rounded-full text-foreground flex items-center justify-center active:scale-[0.95] transition-transform duration-100 ${product.photo_rev
                // Sobre la foto: blanca, para que se lea encima de cualquier imagen.
                ? "top-[34px] sm:top-[18px] right-[22px] bg-white/85 backdrop-blur" : "top-3 right-3 bg-ink/[0.07]"}`}>
              <X className="w-[18px] h-[18px]" />
            </Dialog.Close>

            {/* Sin foto no hay recuadro vacío; con foto, el lugar se guarda mientras llega. */}
            {product.photo_rev ? (
              <div className="mb-3 h-[200px] rounded-[26px] overflow-hidden bg-ink/[0.05]" data-testid="product-photo">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {photo && <img src={photo} alt={product.name} className="w-full h-full object-cover animate-fade-in" />}
              </div>
            ) : null}
            <div className="px-1.5 pb-3 sm:pt-2 pr-12">
              <Dialog.Title className="text-[22px] font-semibold leading-snug tracking-[-0.02em] text-foreground">{product.name}</Dialog.Title>
              <p className="mt-0.5 text-sm text-[#4A4658]">
                {PRODUCT_KIND_LABELS[product.kind]}, por {UNIT_LABELS[product.unit].toLowerCase()} · <span className="tabular-nums">{price}</span>
                {cost && <span className="text-muted-foreground"> · costo <span className="tabular-nums">{cost}</span></span>}
              </p>
              {product.barcode && <p className="mt-0.5 font-marca text-xs text-muted-foreground break-all">Código {product.barcode}</p>}
            </div>

            {suggestion && (
              <div className="mb-2.5 rounded-[22px] bg-[#EEEBFF] px-3.5 pt-3 pb-2.5" data-testid="cost-suggestion">
                <p className="text-[15px] leading-snug text-foreground">
                  En la última compra te costó <span className="font-semibold tabular-nums">{money(suggestion.purchase_cost)}</span>
                  {suggestion.cost !== null && <> y tenés cargado <span className="tabular-nums">{money(suggestion.cost)}</span></>}.
                </p>
                <div className="mt-2 flex items-center gap-1">
                  <button type="button" disabled={busy} onClick={() => answerSuggestion(true)}
                    className="h-10 px-4 rounded-full bg-ink text-background font-semibold text-sm disabled:opacity-50">
                    Actualizar el costo
                  </button>
                  <button type="button" disabled={busy} onClick={() => answerSuggestion(false)}
                    className="min-h-[40px] px-3 font-semibold text-sm text-muted-foreground disabled:opacity-50">
                    Dejar así
                  </button>
                </div>
              </div>
            )}

            {tracked ? (
              <div className={`${VIOLET} rounded-[26px] px-4 pt-3.5 pb-4`} data-testid="product-stock">
                <p className="text-sm text-white/75">{onHand < 0 ? "Quedó en negativo" : "Hay"}</p>
                <p className="text-[40px] font-medium leading-[1.1] tracking-[-0.04em] tabular-nums">
                  {qty(onHand)}
                  {product.unit !== "unidad" && (
                    <span className="ml-1.5 text-xl text-white/80">{product.unit === "kg" ? "kg" : Math.abs(onHand) === 1 ? "porción" : "porciones"}</span>
                  )}
                </p>
                <p className="mt-1 text-sm text-white/80">
                  {level!.alert === "negativo" ? `Se vendió más de lo cargado: cargá ${elaborado ? "la producción" : "lo que entró"}.`
                    : level!.alert === "bajo" ? `Llegó al mínimo (${qtyWithUnit(level!.min_stock ?? 0, product.unit)}).`
                    : level!.min_stock !== null ? `Mínimo ${qtyWithUnit(level!.min_stock, product.unit)}` : " "}
                </p>
              </div>
            ) : (
              <p className="px-1.5 pb-1 text-sm leading-snug text-[#4A4658]">
                No lleva stock. Si cargás {elaborado ? "lo que hiciste" : "lo que entró"}, empieza a contarlo.
              </p>
            )}

            <div className={`mt-2.5 grid gap-2 ${tracked ? "grid-cols-2" : "grid-cols-1"}`}>
              <button type="button" onClick={() => onAction("entro")}
                className="h-12 rounded-full bg-ink text-background font-semibold text-[15px] active:scale-[0.97] transition-transform duration-100">
                {elaborado ? "Produje" : "Ingreso"}
              </button>
              {tracked && (
                <button type="button" onClick={() => onAction("ajustar")}
                  className="h-12 rounded-full bg-white/70 border border-white/80 text-foreground font-semibold text-[15px] active:scale-[0.97] transition-transform duration-100">
                  Ajustar
                </button>
              )}
            </div>

            {product.track_stock && (
              <div className="mt-2.5 rounded-[22px] bg-white/70 border border-white/80 px-3.5">
                <p className="pt-2.5 pb-1 text-[13px] font-semibold text-[#4A4658]">Últimos movimientos</p>
                {moves === null ? (
                  <div className="h-[88px] mb-2.5 rounded-2xl bg-ink/[0.04] animate-pulse" />
                ) : moves.length === 0 ? (
                  <p className="pb-2.5 text-sm text-muted-foreground">Todavía no tiene movimientos.</p>
                ) : (
                  <div className="divide-y divide-ink/[0.08]">
                    {moves.map(m => (
                      <div key={m.id} className="flex items-baseline justify-between gap-3 py-2 text-[15px]">
                        <span className="min-w-0 truncate text-foreground">
                          {STOCK_KIND_LABELS[m.kind]}
                          <span className="text-muted-foreground"> · {isToday(parseISO(m.movement_date)) ? "hoy" : format(parseISO(m.movement_date), "d MMM", { locale: es }).replace(".", "")}</span>
                        </span>
                        <span className="shrink-0 font-medium tabular-nums">{signed(Number(m.qty))}{product.unit === "kg" ? " kg" : ""}</span>
                      </div>
                    ))}
                  </div>
                )}
                <button type="button" onClick={() => onAction("historial")}
                  className="w-full min-h-[44px] -mt-px border-t border-ink/[0.08] text-left text-[15px] font-semibold text-[#3B2FB3]">
                  Ver todos
                </button>
              </div>
            )}

            {hasHistory && (
              <div className="mt-2.5 rounded-[22px] bg-white/70 border border-white/80 px-3.5">
                <button type="button" onClick={() => setHistoryOpen(o => !o)} aria-expanded={historyOpen}
                  className="w-full min-h-[44px] flex items-center justify-between text-[13px] font-semibold text-[#4A4658]">
                  Cómo cambió el precio
                  <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${historyOpen ? "rotate-180" : ""}`} />
                </button>
                {historyOpen && (
                  <div className="divide-y divide-ink/[0.08] pb-1" data-testid="price-history">
                    {changes.map(c => (
                      <div key={c.id} className="py-2">
                        <div className="flex items-baseline justify-between gap-3 text-[15px]">
                          <span className="text-foreground">
                            {c.field === "lista" ? `Fijo en ${c.list_name ?? "una lista"}` : c.field === "precio" ? "Precio" : "Costo"}
                            <span className="text-muted-foreground"> · {format(parseISO(`${c.created_at}Z`), "d MMM yyyy", { locale: es }).replace(".", "")}</span>
                          </span>
                          <span className="shrink-0 tabular-nums font-medium">
                            {c.old_value !== null && <span className="text-muted-foreground font-normal">{money(c.old_value)} → </span>}
                            {money(c.new_value) ?? "sin cargar"}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">{c.old_value === null ? "Lo cargaste" : SOURCE_LABELS[c.source]}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {canEdit && (
              <div className="mt-2.5 flex items-center gap-2">
                <button type="button" onClick={() => onAction("editar")}
                  className="flex-1 h-12 rounded-full bg-white/70 border border-white/80 text-foreground font-semibold text-[15px] active:scale-[0.97] transition-transform duration-100">
                  Editar
                </button>
                <button type="button" onClick={archive} disabled={archiving}
                  className="min-h-[44px] px-4 font-semibold text-[15px] text-muted-foreground disabled:opacity-50">
                  Archivar
                </button>
              </div>
            )}
            {error && <p role="alert" className="mt-1 px-1.5 text-sm text-destructive">{error}</p>}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
    </OverlayLayer.Provider>
  );
}
