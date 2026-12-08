"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, ScanBarcode, Search, Trash2, X } from "lucide-react";
import api from "@/lib/api";
import { useScannerKeys } from "@/lib/barcode";
import { foldText, formatARS, getErrorMessage, parseAmount } from "@/lib/utils";
import { useAmountsHidden } from "@/contexts/PrivacyContext";
import { ScrollRow } from "@/components/ui/scroll-row";
import { usePaymentMethods } from "@/lib/payment-methods";
import { fetchPrices, usePriceLists, type ProductPrice } from "@/lib/price-lists";
import { PillSelect } from "@/components/ui/filters";
import { ChargeSheet } from "@/components/sales/ChargeSheet";
import { CustomerPicker } from "@/components/business/CustomerPicker";
import { reloadCustomers, useCustomers, type Customer } from "@/lib/customers";
import ProductTour from "@/components/ProductTour";
import { saleFormSteps } from "@/components/business/tours";
import { FIELD } from "@/components/ui/form";
import { BarcodeScanner, type ScanResult } from "@/components/business/BarcodeScanner";
import { AmountField, FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";
import {
  buildSaleBody, chargedTotal, linesTotal, newLineKey,
  newSaleDraft, productByCode, validateSale, type Product, type Sale, type SaleDraft,
} from "@/lib/sales";

function priceText(price: number | string | null | undefined): string {
  return price === null || price === undefined || price === "" ? "" :
    Number(price).toLocaleString("es-AR", { maximumFractionDigits: 2 });
}

/** Cuántos productos se sugieren en la fila de una venta. */
const SUGGESTED = 6;

/**
 * Cargar una venta en el mostrador: tocar productos, ajustar cantidades y
 * cobrar. Pensado para hacerse rápido con una mano.
 *
 * - Sin productos cargados igual se puede vender: "venta rápida" con el total.
 * - El total sigue a las líneas hasta que se toca (un descuento, un redondeo):
 *   lo cobrado es la verdad de la plata.
 * - Cobrar pregunta cómo se pagó con los medios activos del negocio
 *   (`ChargeSheet`); con uno solo activo cobra directo con ése.
 * - Las sugerencias son los 6 productos que más se vendieron en los últimos
 *   60 días (`GET /sales/ranking`), completados por nombre si no llegan a 6.
 *   El resto se encuentra con la lupa del principio de la fila.
 * - El botón queda deshabilitado mientras guarda y la venta lleva un
 *   `client_ref`: un doble toque o un reintento no la cargan dos veces.
 * - Un error deja el formulario abierto con todo lo cargado.
 * - Con productos que tienen código, "Escanear" suma uno con la cámara y se
 *   cierra: el producto queda a la vista, y para otro se vuelve a tocar. Un
 *   código que no está deja el escáner abierto con el aviso. Una pistola
 *   lectora los suma sin abrir nada (`useScannerKeys`).
 *
 * Eliminar una venta está en su ficha (`SaleSheet`).
 */
export default function SaleFormModal({ sale, initial, saleDate, products, onSaved, onClose }: {
  /** Editando: la venta guardada. */
  sale?: Sale;
  initial?: SaleDraft;
  saleDate: string;
  products: Product[];
  onSaved: () => void | Promise<void>;
  onClose: () => void;
}) {
  useAmountsHidden();
  const editing = !!sale;
  const [draft, setDraft] = useState<SaleDraft>(() => initial ?? newSaleDraft(saleDate));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [charging, setCharging] = useState(false);
  const [picking, setPicking] = useState(false);
  const { customers } = useCustomers();
  const customer = customers.find(c => c.id === draft.customer_id) ?? null;
  const { methods: allMethods, active: activeMethods, loaded: methodsLoaded } = usePaymentMethods();
  const [ranking, setRanking] = useState<number[]>([]);
  // null = la fila de sugerencias; un texto = buscando en todo el catálogo.
  const [query, setQuery] = useState<string | null>(null);
  useEffect(() => {
    api.get<number[]>("/sales/ranking").then(r => setRanking(r.data)).catch(() => {});
  }, []);
  // La lista de precios: la predeterminada salvo que se elija otra. Los precios
  // de la predeterminada ya vienen en cada producto (`sale_price`); los de otra
  // se piden al elegirla.
  const { lists } = usePriceLists();
  const defaultList = lists.find(l => l.is_default) ?? null;
  const listId = draft.price_list_id ?? defaultList?.id ?? null;
  const [listPrices, setListPrices] = useState<Map<number, ProductPrice> | null>(null);
  const usingOther = listId !== null && defaultList !== null && listId !== defaultList.id;
  useEffect(() => {
    if (!usingOther || listId === null) { setListPrices(null); return; }
    let alive = true;
    fetchPrices(listId).then(m => { if (alive) setListPrices(m); }).catch(() => {});
    return () => { alive = false; };
  }, [listId, usingOther]);
  /** El precio del producto en la lista elegida; `undefined` si la lista lo deja afuera. */
  const priceOf = (p: Product, map = listPrices, other = usingOther): number | string | null | undefined => {
    if (!other) return p.sale_price;
    const entry = map?.get(p.id);
    if (!map) return p.sale_price;
    return !entry || entry.source === "afuera" ? undefined : entry.price;
  };
  // Cambiar la lista vuelve a poner el precio de cada producto de la venta
  // (el total, si se tocó a mano, queda como está).
  const chooseList = async (id: number) => {
    const other = defaultList !== null && id !== defaultList.id;
    let map: Map<number, ProductPrice> | null = null;
    if (other) {
      try { map = await fetchPrices(id); } catch { setError("No se pudieron traer los precios de esa lista."); return; }
    }
    setListPrices(map);
    setDraft(d => ({
      ...d,
      price_list_id: id,
      lines: d.lines.map(l => {
        const p = l.product_id ? products.find(x => x.id === l.product_id) : undefined;
        const price = p ? priceOf(p, map, other) : undefined;
        return p && price !== undefined ? { ...l, unit_price: priceText(price) } : l;
      }),
    }));
  };

  // Elegir el cliente pone su lista, si tiene una (y no es la que ya está).
  const pickCustomer = (c: Customer) => {
    setPicking(false);
    setError(null);
    setDraft(d => ({ ...d, customer_id: c.id }));
    if (c.price_list_id && c.price_list_id !== listId && lists.some(l => l.id === c.price_list_id)) {
      void chooseList(c.price_list_id);
    }
  };

  // Lo último que se dibujó: el escáner suma de corrido y tiene que contar
  // sobre lo que ya sumó, no sobre lo que había al abrirlo.
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const set = (patch: Partial<SaleDraft>) => { setError(null); setDraft(d => ({ ...d, ...patch })); };

  // Lo que se vende por kilo no suma de a uno: se agrega vacío y se tipean los kilos.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const addProduct = (p: Product) => {
    setError(null);
    const byKg = p.unit === "kg";
    const existing = draftRef.current.lines.find(l => l.product_id === p.id);
    if (byKg && existing) { setFocusKey(existing.key); return; }
    const key = newLineKey();
    if (byKg) setFocusKey(key);
    setDraft(d => {
      const current = d.lines.find(l => l.product_id === p.id);
      return {
        ...d,
        lines: current && !byKg
          ? d.lines.map(l => (l === current ? { ...l, qty: l.qty + 1 } : l))
          : current ? d.lines
          : [...d.lines, byKg
              ? { key, product_id: p.id, description: "", qty: 0, qtyText: "", unit_price: priceText(priceOf(p)) }
              : { key, product_id: p.id, description: "", qty: 1, unit_price: priceText(priceOf(p)) }],
      };
    });
  };
  const setKilos = (key: string, text: string) =>
    set({ lines: draft.lines.map(l => (l.key === key ? { ...l, qtyText: text, qty: parseAmount(text || "0") } : l)) });
  const removeLine = (key: string) => set({ lines: draft.lines.filter(l => l.key !== key) });

  const addByCode = (code: string): ScanResult => {
    const p = productByCode(products, code);
    if (!p) return { tone: "warn", text: `El código ${code} no está en tus productos` };
    if (!p.is_active) return { tone: "warn", text: `${p.name} está archivado` };
    const qty = (draftRef.current.lines.find(l => l.product_id === p.id)?.qty ?? 0) + 1;
    addProduct(p);
    if (p.unit === "kg") return { tone: "ok", text: `${p.name}: poné cuántos kilos` };
    return { tone: "ok", text: qty > 1 ? `${p.name}: van ${qty}` : `${p.name} agregado` };
  };
  const changeQty = (key: string, delta: number) =>
    set({
      lines: draft.lines
        .map(l => (l.key === key ? { ...l, qty: Math.max(0, l.qty + delta) } : l))
        .filter(l => l.qty > 0),
    });
  const updateLine = (key: string, patch: Partial<SaleDraft["lines"][number]>) =>
    set({ lines: draft.lines.map(l => (l.key === key ? { ...l, ...patch } : l)) });

  const total = chargedTotal(draft);
  const fromLines = linesTotal(draft);
  // Lo que la lista elegida deja afuera no se ofrece.
  const active = useMemo(
    () => products.filter(p => p.is_active && (!usingOther || !listPrices || priceOf(p) !== undefined)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [products, usingOther, listPrices]);
  // Lo que más sale primero; lo que no se vendió en 60 días, por nombre.
  const ordered = useMemo(() => {
    const pos = new Map(ranking.map((id, i) => [id, i]));
    return [...active].sort((a, b) =>
      (pos.get(a.id) ?? Infinity) - (pos.get(b.id) ?? Infinity) || a.name.localeCompare(b.name, "es"));
  }, [active, ranking]);
  const searchable = active.length > SUGGESTED;
  const suggestions = useMemo(() => {
    if (query === null) return ordered.slice(0, SUGGESTED);
    const term = foldText(query.trim());
    return term ? ordered.filter(p => foldText(p.name).includes(term)) : ordered;
  }, [ordered, query]);
  // Sin ningún producto con código, escanear no encontraría nada.
  const scannable = active.some(p => p.barcode);
  useScannerKeys(scannable && !scanning, code => {
    const result = addByCode(code);
    if (result.tone === "warn") setError(result.text);
  });
  const stepper = "w-10 h-10 rounded-full bg-ink/[0.07] text-foreground flex items-center justify-center active:scale-[0.95] transition-transform duration-100";

  // Editando, el medio que tenía la venta se ofrece aunque esté apagado.
  const chargeMethods = allMethods.filter(m =>
    m.is_active || (editing && (m.key === draft.method || m.key === draft.split?.method)));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const problem = validateSale({ ...draft, split: null });
    if (problem) { setError(problem); return; }
    setError(null);
    if (!editing && methodsLoaded && activeMethods.length === 1 && !draft.customer_id) {
      void save({ ...draft, method: activeMethods[0].key, split: null });
      return;
    }
    setCharging(true);
  };

  const save = async (d: SaleDraft) => {
    if (saving) return;
    const problem = validateSale(d);
    if (problem) { setError(problem); return; }
    setDraft(d);
    setSaving(true);
    setError(null);
    try {
      const body = buildSaleBody(d);
      if (editing) await api.patch(`/sales/${sale!.id}`, body);
      else await api.post("/sales", body);
      // Lo que debe cada cliente se calcula en el backend: si la venta toca una
      // cuenta, la lista en memoria queda vieja hasta que se vuelve a pedir.
      if (d.customer_id || sale?.customer_id) void reloadCustomers();
      await onSaved();
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar la venta."));
      setSaving(false);
    }
  };

  return (
    <>
      <FormSheet title={editing ? "Editar venta" : "Nueva venta"} onClose={onClose}>
        {/* Adentro de la hoja: corre en su capa, no en la de la página. */}
        <ProductTour tourId="sale-form" steps={saleFormSteps({ hasProducts: active.length > 0 })} />
        <form noValidate onSubmit={submit} className={FORM_SHEET_FORM}>
          <div className={FORM_SHEET_BODY}>
            {/* Escanear va al lado del monto, del mismo alto: es lo primero que
                se hace en el mostrador cuando los productos tienen código. */}
            <div className="flex items-stretch gap-2">
              <div data-tour="sale-total" className="min-w-0 flex-1">
                <AmountField label="Total cobrado" currency="ARS"
                  value={draft.totalTouched ? draft.total : (fromLines ? fromLines.toLocaleString("es-AR", { maximumFractionDigits: 2 }) : "")}
                  onChange={e => set({ total: e.target.value, totalTouched: e.target.value.trim() !== "" })}
                  footer={draft.totalTouched && fromLines > 0 && Math.round(fromLines * 100) !== Math.round(total * 100)
                    ? <p className="mt-1 text-sm text-[#4A4658]">Los productos suman {formatARS(fromLines)}.</p>
                    : undefined} />
              </div>
              {scannable && (
                <button type="button" onClick={() => setScanning(true)} data-tour="sale-scan"
                  className="w-[92px] shrink-0 rounded-[22px] bg-[linear-gradient(165deg,#4A3FC4_0%,#352A9E_100%)] text-white flex flex-col items-center justify-center gap-1.5 active:scale-[0.97] transition-transform duration-100">
                  <ScanBarcode className="w-8 h-8" strokeWidth={1.75} />
                  <span className="text-sm font-semibold">Escanear</span>
                </button>
              )}
            </div>

            {/* El cliente aparece cuando hay alguno (o ya se eligió): lo opcional no carga la pantalla. */}
            {(customers.length > 0 || customer) && (
              <div className="flex items-center gap-2 px-1" data-testid="sale-customer">
                <span className="shrink-0 text-sm text-muted-foreground">Cliente</span>
                <button type="button" onClick={() => setPicking(true)}
                  className={`min-w-0 max-w-[260px] min-h-[40px] px-3.5 rounded-full border text-sm font-medium truncate ${customer ? "bg-ink text-background border-ink" : "bg-card text-muted-foreground border-border"}`}>
                  {customer?.name ?? "Elegir (opcional)"}
                </button>
                {customer && (
                  <button type="button" onClick={() => set({ customer_id: null })} aria-label="Sacar el cliente"
                    className="w-10 h-10 shrink-0 inline-flex items-center justify-center text-muted-foreground">
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}

            {/* Con una sola lista no hay nada que elegir. */}
            {lists.length > 1 && listId !== null && (
              <div className="flex items-center gap-2 px-1" data-testid="sale-list">
                <span className="shrink-0 text-sm text-muted-foreground">Lista</span>
                <div className="min-w-0 flex-1 max-w-[260px]">
                  <PillSelect value={String(listId)} onChange={v => chooseList(Number(v))}
                    options={lists.map(l => ({ value: String(l.id), label: l.is_default ? `${l.name} (predeterminada)` : l.name }))} />
                </div>
              </div>
            )}

            {active.length > 0 ? (
              // Alto fijo: un catálogo largo no puede empujar cómo se cobró fuera de la hoja.
              // Una sola fila que se desliza: un catálogo largo no empuja nada.
              <div data-tour="sale-products" className="-mx-3.5">
                {query !== null && (
                  <div className="px-3.5 pb-2">
                    <div className="relative">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <input autoFocus className={`${FIELD} !mt-0 pl-10 pr-11`} placeholder="Buscar un producto"
                        aria-label="Buscar un producto en la venta" value={query} onChange={e => setQuery(e.target.value)}
                        onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); if (e.key === "Escape") setQuery(null); }} />
                      <button type="button" onClick={() => setQuery(null)} aria-label="Cerrar la búsqueda"
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 inline-flex items-center justify-center text-muted-foreground">
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
                <ScrollRow gap="gap-2" className="px-3.5 py-0.5">
                {/* Primero: al final de la fila sólo se veía deslizando. */}
                {searchable && query === null && (
                  <button type="button" onClick={() => setQuery("")} aria-label="Buscar otro producto"
                    className="shrink-0 inline-flex items-center justify-center w-11 min-h-[44px] rounded-full border border-border bg-card text-[#3B2FB3] active:scale-[0.97] transition-transform duration-100">
                    <Search className="w-4 h-4" />
                  </button>
                )}
                {query !== null && suggestions.length === 0 && (
                  <p className="min-h-[44px] flex items-center text-sm text-muted-foreground">No hay un producto con ese nombre.</p>
                )}
                {suggestions.map(p => {
                  const inSale = draft.lines.some(l => l.product_id === p.id);
                  return (
                    <button key={p.id} type="button" onClick={() => addProduct(p)}
                      className={`shrink-0 inline-flex items-center gap-1.5 min-h-[44px] rounded-full border px-3.5 py-1.5 text-sm font-medium whitespace-nowrap active:scale-[0.97] transition-transform duration-100 ${inSale ? "bg-accent border-[#CFC9E4]" : "bg-card border-border"}`}>
                      {p.name}
                      {(() => {
                        const price = priceOf(p);
                        return price !== null && price !== undefined && price !== "" && (
                          <span className="font-normal text-muted-foreground tabular-nums whitespace-nowrap">{formatARS(price).replace(/,00$/, "")}</span>
                        );
                      })()}
                    </button>
                  );
                })}
                </ScrollRow>
              </div>
            ) : (
              <p className="px-1.5 text-sm leading-snug text-[#4A4658]">
                Cargá tus productos en Productos para venderlos con un toque. Mientras tanto, poné el total cobrado.
              </p>
            )}

            {draft.lines.length > 0 && (
              <div className="rounded-[22px] bg-white/70 border border-white/80 px-3.5 divide-y divide-ink/[0.08]">
                {draft.lines.map(l => {
                  const product = l.product_id ? products.find(p => p.id === l.product_id) : null;
                  const byKg = product?.unit === "kg";
                  const qtyControls = byKg ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <label className="relative">
                        <input type="text" inputMode="decimal" pattern="[0-9.,]*" placeholder="0,5"
                          className={`${FIELD} !mt-0 !w-[92px] !pr-9 text-right tabular-nums`} aria-label={`Kilos de ${product!.name}`}
                          autoFocus={focusKey === l.key} onFocus={() => focusKey === l.key && setFocusKey(null)}
                          value={l.qtyText ?? Number(l.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })}
                          onChange={e => setKilos(l.key, e.target.value)} />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground pointer-events-none">kg</span>
                      </label>
                      <button type="button" onClick={() => removeLine(l.key)} aria-label="Quitar" className={stepper}>
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 shrink-0">
                      <button type="button" onClick={() => changeQty(l.key, -1)} aria-label={l.qty <= 1 ? "Quitar" : "Uno menos"} className={stepper}>
                        {l.qty <= 1 ? <Trash2 className="w-4 h-4" /> : <Minus className="w-4 h-4" />}
                      </button>
                      <span className="w-7 text-center text-[17px] font-medium tabular-nums" aria-label="Cantidad">{l.qty}</span>
                      <button type="button" onClick={() => changeQty(l.key, 1)} aria-label="Uno más" className={stepper}>
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  );
                  if (!product) {
                    // Otra cosa: qué y cuánto, los dos como campos de verdad. El
                    // precio subrayado de un producto acá no se encontraba.
                    return (
                      <div key={l.key} className="py-2.5 space-y-2" data-testid="sale-line">
                        <input className={`${FIELD} !mt-0`} placeholder="Qué se vendió" aria-label="Descripción"
                          value={l.description} onChange={e => updateLine(l.key, { description: e.target.value })} />
                        <div className="flex items-center gap-2">
                          <label className="relative min-w-0 flex-1">
                            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
                            <input type="text" inputMode="decimal" pattern="[0-9.,]*" className={`${FIELD} !mt-0 !pl-7 tabular-nums`}
                              placeholder="Precio" aria-label="Precio unitario"
                              value={l.unit_price} onChange={e => updateLine(l.key, { unit_price: e.target.value })} />
                          </label>
                          {qtyControls}
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div key={l.key} className="flex items-center gap-2 py-2" data-testid="sale-line">
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-semibold text-foreground truncate">{product.name}</p>
                        <label className="mt-0.5 flex items-baseline gap-1 text-sm text-muted-foreground">
                          $
                          <input type="text" inputMode="decimal" pattern="[0-9.,]*"
                            className="w-24 tabular-nums bg-transparent text-muted-foreground border-b border-ink/15 outline-none focus:border-primary"
                            placeholder="Precio" aria-label="Precio unitario"
                            value={l.unit_price} onChange={e => updateLine(l.key, { unit_price: e.target.value })} />
                          {byKg && <span>el kilo</span>}
                        </label>
                      </div>
                      {qtyControls}
                    </div>
                  );
                })}
              </div>
            )}

            <button type="button"
              onClick={() => set({ lines: [...draft.lines, { key: newLineKey(), product_id: null, description: "", qty: 1, unit_price: "" }] })}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-1.5 text-[15px] font-semibold text-[#3B2FB3]">
              <Plus className="w-4 h-4" /> Otra cosa
            </button>
          </div>

          {error && !charging && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error}</p>}
          <FormSheetActions onCancel={onClose} saving={saving} data-tour="sale-save"
            label={total > 0 ? `Cobrar ${formatARS(total).replace(/,00$/, "")}` : "Guardar"} />
        </form>
      </FormSheet>
      {charging && (
        <ChargeSheet total={total} methods={chargeMethods} saving={saving} error={error}
          saleDate={draft.sale_date} customer={customer} onPickCustomer={() => setPicking(true)}
          current={editing ? { method: draft.method, split: draft.split } : undefined}
          onCharge={patch => void save({ ...draft, ...patch })}
          onClose={() => { setCharging(false); setError(null); }} />
      )}
      {picking && <CustomerPicker onPick={pickCustomer} onClose={() => setPicking(false)} />}
      {/* Hermano de la hoja, no adentro: ver BarcodeScanner. */}
      {scanning && (
        <BarcodeScanner stacked title="Escaneá el producto"
          onClose={() => setScanning(false)}
          onCode={code => {
            const result = addByCode(code);
            if (result.tone === "ok") { setScanning(false); return; }
            return result;
          }} />
      )}
    </>
  );
}
