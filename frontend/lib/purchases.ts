/**
 * Listas de compras de un negocio (`/purchase-lists`). Una lista es un lugar o
 * un proveedor ("Mayorista", "Distribuidora Norte") y no se termina: se le
 * suman y sacan cosas. Cada producto recuerda la última lista donde se repuso,
 * y un producto que está en una lista deja de avisar en Inicio que se acaba.
 */
"use client";

import { useEffect, useSyncExternalStore } from "react";
import api from "@/lib/api";
import { qtyWithUnit, type Product } from "@/lib/sales";
import { parseAmount } from "@/lib/utils";

export interface PurchaseItem {
  id: number;
  list_id: number;
  /** Un producto del catálogo, o null si es algo anotado a mano (un insumo). */
  product_id: number | null;
  description: string | null;
  qty: number | string | null;
}

export interface PurchaseList {
  id: number;
  name: string;
  items: PurchaseItem[];
  /** La compra que se está haciendo con esta lista, para retomarla. */
  open_purchase_id: number | null;
}

/** Un renglón de una compra: lo que se compró (`item`) o un monto suelto como el IVA (`extra`). */
export interface PurchaseLine {
  id?: number;
  kind: "item" | "extra";
  product_id: number | null;
  description: string | null;
  qty: number | string | null;
  unit_cost: number | string | null;
  amount: number | string | null;
  add_to_stock?: boolean;
  /** El nombre (del producto o lo anotado) y su unidad, para mostrarla sin pedir los productos. */
  name?: string | null;
  unit?: string | null;
}

/** Una compra hecha con una lista: en curso (`open`) mientras se edita, `done` al finalizarla. */
export interface Purchase {
  id: number;
  list_id: number | null;
  list_name: string;
  status: "open" | "done";
  purchase_date: string;
  expense_entry_id: number | null;
  lines: PurchaseLine[];
  total: number | string;
  invoice_type?: string | null;
  invoice_number?: string | null;
  /** "Factura A 0001-00001234", listo para mostrar. */
  invoice_label?: string | null;
}

/** Empieza a comprar con una lista, o retoma la compra en curso. */
export async function startPurchase(listId: number): Promise<Purchase> {
  const { data } = await api.post<Purchase>(`/purchase-lists/${listId}/purchase`);
  void reloadPurchaseLists();
  return data;
}

// En memoria por carga, como los clientes: Inicio, el producto y Compras leen lo mismo.
let cache: PurchaseList[] | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

/** Reemplaza las listas con lo que devolvió una escritura (todas devuelven todas). */
export function setPurchaseLists(lists: PurchaseList[]) {
  cache = lists;
  emit();
}

export function reloadPurchaseLists(): Promise<void> {
  inflight = api.get<PurchaseList[]>("/purchase-lists")
    .then(r => setPurchaseLists(r.data))
    .catch(() => {})
    .finally(() => { inflight = null; });
  return inflight;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function usePurchaseLists(enabled = true) {
  const lists = useSyncExternalStore(subscribe, () => cache, () => null);
  useEffect(() => { if (enabled && !cache && !inflight) void reloadPurchaseLists(); }, [enabled]);
  return { lists: lists ?? [], loaded: lists !== null };
}

export async function createPurchaseList(name: string): Promise<PurchaseList> {
  const { data } = await api.post<PurchaseList>("/purchase-lists", { name });
  setPurchaseLists([...(cache ?? []), data].sort((a, b) => a.name.localeCompare(b.name, "es")));
  return data;
}

export async function addPurchaseItem(listId: number, body: { product_id?: number; description?: string; qty?: number | null; move?: boolean }) {
  const { data } = await api.post<PurchaseList[]>(`/purchase-lists/${listId}/items`, body);
  setPurchaseLists(data);
}

export async function updatePurchaseItem(itemId: number, body: { qty?: number | null; description?: string; list_id?: number }) {
  const { data } = await api.patch<PurchaseList[]>(`/purchase-lists/items/${itemId}`, body);
  setPurchaseLists(data);
}

export async function removePurchaseItem(itemId: number) {
  const { data } = await api.delete<PurchaseList[]>(`/purchase-lists/items/${itemId}`);
  setPurchaseLists(data);
}

/** Las otras listas donde ya está un producto: para preguntar si moverlo o dejarlo en las dos. */
export function otherListsWith(lists: PurchaseList[], productId: number, listId: number): PurchaseList[] {
  return lists.filter(l => l.id !== listId && l.items.some(i => i.product_id === productId));
}

/** El nombre de un renglón: el del producto o lo anotado. */
export function itemName(item: PurchaseItem, products: Product[]): string {
  if (item.product_id == null) return item.description ?? "";
  return products.find(p => p.id === item.product_id)?.name ?? "Producto";
}

/** "24", "2,5 kg" o nada si no se dijo cuánto. */
export function itemQty(item: PurchaseItem, products: Product[]): string {
  if (item.qty == null) return "";
  const unit = products.find(p => p.id === item.product_id)?.unit ?? "unidad";
  return qtyWithUnit(item.qty, unit);
}

/** El texto para mandar por WhatsApp: el nombre de la lista y un renglón por cosa. */
export function purchaseMessage(list: PurchaseList, products: Product[], business?: string | null): string {
  const lines = list.items.map(i => {
    const q = itemQty(i, products);
    return `• ${q ? `${q} ` : ""}${itemName(i, products)}`;
  });
  const head = business ? `Pedido de ${business}` : `Lista de compras: ${list.name}`;
  return [head, "", ...lines].join("\n");
}

/** Un renglón de la compra mientras se edita: los números como se tipean, para no pelear con el teclado. */
export interface DraftLine {
  key: string;
  kind: "item" | "extra";
  product_id: number | null;
  description: string;
  qtyText: string;
  costText: string;
  amountText: string;
  /** Algo anotado a mano que al finalizar se crea como producto y entra al stock. */
  addToStock: boolean;
}

export const draftNum = (t: string): number | null => (t.trim() ? parseAmount(t) : null);

/** Cantidad × costo, o el monto de un impuesto; null mientras falte algo. */
export function lineTotal(l: DraftLine): number | null {
  if (l.kind === "extra") return draftNum(l.amountText);
  const q = draftNum(l.qtyText), c = draftNum(l.costText);
  return q === null || c === null ? null : Math.round(q * c * 100) / 100;
}

/**
 * El número de un comprobante mientras se tipea: punto de venta, guion y número
 * ("0001-00001234"). El guion se pone solo después de 4 dígitos, o de 5 si son
 * 13 (el punto de venta de 5). Si se escribe el guion a mano, se respeta.
 */
export function formatInvoiceNumber(raw: string): string {
  const dash = raw.indexOf("-");
  if (dash >= 0) {
    const pv = raw.slice(0, dash).replace(/\D/g, "").slice(0, 5);
    const n = raw.slice(dash + 1).replace(/\D/g, "").slice(0, 8);
    return `${pv}-${n}`;
  }
  const d = raw.replace(/\D/g, "").slice(0, 13);
  if (d.length === 13) return `${d.slice(0, 5)}-${d.slice(5)}`;
  return d.length > 4 ? `${d.slice(0, 4)}-${d.slice(4)}` : d;
}

/** Al salir del campo: completa con ceros ("1-1234" → "0001-00001234"). */
export function padInvoiceNumber(value: string): string {
  const [pv, n] = value.split("-");
  if (!pv || !n) return value;
  return `${pv.padStart(4, "0")}-${n.padStart(8, "0")}`;
}
