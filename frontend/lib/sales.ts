/**
 * Ventas de un negocio: el borrador de una venta, sus reglas y el request.
 *
 * Funciones puras, sin React, como `components/expense/submit.ts`: la UI junta
 * los datos y muestra el primer error que devuelve `validateSale`.
 *
 * La regla que manda: **lo cobrado es la verdad de la plata, no las líneas.**
 * Sin nada con precio, el total se escribe a mano. Apenas lo vendido tiene
 * precio, el total es la suma y no se edita (pedido del usuario, 2026-12-11);
 * una venta guardada con otro total lo conserva hasta que se cambien sus
 * líneas. Los pagos se arman desde ese total.
 */
import { parseAmount } from "@/lib/utils";
import { fromCents, toCents } from "@/lib/split";

/** La clave de un medio de cobro: uno de los 6 de siempre o uno propio del
 *  negocio ("c1a2b3c4"). Los nombres salen de `lib/payment-methods.ts`. */
export type PaymentMethod = string;

/** Los de siempre, en el orden en que se ofrecen: el respaldo mientras no
 *  llegaron los del negocio. */
export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  efectivo: "Efectivo",
  mercadopago: "Mercado Pago",
  debito: "Débito",
  credito: "Crédito",
  transferencia: "Transferencia",
  otro: "Otro",
};
export const PAYMENT_METHODS: PaymentMethod[] = Object.keys(PAYMENT_METHOD_LABELS);

export interface Product {
  id: number;
  name: string;
  kind: "reventa" | "elaborado";
  unit: "unidad" | "porcion" | "kg";
  /** Lo que le cuesta al negocio: la base de las listas de precios. */
  cost: number | string | null;
  /** "costo": las listas le suman su margen. "precio": su precio de venta
   *  propio (`price`), igual en todas las listas salvo un precio fijo. Lo de
   *  reventa va siempre por costo. */
  pricing?: "costo" | "precio";
  price?: number | string | null;
  /** El precio en la lista predeterminada (lo calcula el backend; no se escribe). */
  sale_price: number | string | null;
  track_stock: boolean;
  min_stock: number | string | null;
  /** El código de barras o QR que lee el escáner (único en el negocio). */
  barcode: string | null;
  /** El color de sus barras en Inicio, distinto de los otros productos del negocio. */
  color?: string | null;
  /** Sube con cada foto nueva; null = sin foto. Ver `lib/product-photo.ts`. */
  photo_rev?: number | null;
  /** La lista de compras donde se repone (la última elegida). Ver `lib/purchases.ts`. */
  purchase_list_id?: number | null;
  is_active: boolean;
}

type Unit = Product["unit"];

const fmtQty = (n: number | string) => Number(n).toLocaleString("es-AR", { maximumFractionDigits: 3 });

/** Una cantidad con su unidad: "2,5 kg", "8 porciones", "24" (las unidades no la llevan). */
export function qtyWithUnit(n: number | string, unit: Unit): string {
  const v = Number(n);
  if (unit === "kg") return `${fmtQty(v)} kg`;
  if (unit === "porcion") return `${fmtQty(v)} ${Math.abs(v) === 1 ? "porción" : "porciones"}`;
  return fmtQty(v);
}

/**
 * La pregunta de cantidad según cómo se vende: "Cuántos kilos hiciste",
 * "Cuántas porciones quedan", "Cuántas entraron". `verb` va conjugado.
 */
export function qtyQuestion(unit: Unit, verb: string): string {
  if (unit === "kg") return `Cuántos kilos ${verb}`;
  if (unit === "porcion") return `Cuántas porciones ${verb}`;
  return `Cuántas ${verb}`;
}

/** El producto con ese código, archivado o no. */
export function productByCode(products: Product[], code: string): Product | undefined {
  return products.find(p => p.barcode === code);
}

export interface SaleLine {
  id: number;
  product_id: number | null;
  description: string | null;
  qty: number | string;
  unit_price: number | string | null;
}

export interface Sale {
  id: number;
  sale_date: string;
  kind: "ticket" | "cierre";
  total: number | string;
  source: string;
  notes: string | null;
  /** La lista de precios con que se vendió. */
  price_list_id?: number | null;
  /** A quién se le vendió; con un pago "a_cuenta", quién lo debe. */
  customer_id?: number | null;
  due_date?: string | null;
  created_at: string;
  updated_at: string;
  lines: SaleLine[];
  payments: { method: PaymentMethod; amount: number | string }[];
}

export interface MethodLine {
  method: PaymentMethod;
  ticketed: number | string;
  counted: number | string | null;
  diff: number | string | null;
}

export interface DaySummary {
  sale_date: string;
  tickets: Sale[];
  close: Sale | null;
  by_method: MethodLine[];
  ticketed_total: number | string;
  counted_total: number | string | null;
  total: number | string;
  warnings: string[];
  /** Lo que quedó a cuenta hoy: no suma hasta que se cobre. */
  on_account?: number | string;
  /** Lo cobrado hoy de cuentas de clientes (ya está en el total). */
  collected?: number | string;
  collections?: { id: number; customer_id: number; amount: number | string; method: string }[];
}

export interface SaleLineDraft {
  key: string;
  product_id: number | null;
  /** Sólo en una línea libre. */
  description: string;
  qty: number;
  /** Lo que se tipea en una línea por kilo ("0,5"); en las demás no está y la cantidad va con + y −. */
  qtyText?: string;
  /** Como se escribe ("1.500"); vacío = sin precio. */
  unit_price: string;
}

export interface SaleDraft {
  sale_date: string;
  lines: SaleLineDraft[];
  /** Lo cobrado, como se escribe. Sigue a las líneas mientras no se toque. */
  total: string;
  totalTouched: boolean;
  method: PaymentMethod;
  /** Un segundo medio de pago y cuánto se cobró por ahí. */
  split: { method: PaymentMethod; amount: string } | null;
  notes: string;
  /** Lo genera el celular al abrir el formulario: un reintento no duplica. */
  client_ref: string;
  /** La lista de precios elegida; null = la predeterminada. */
  price_list_id: number | null;
  /** A quién; obligatorio si algo queda a cuenta. */
  customer_id: number | null;
  /** Cuándo vence lo que queda a cuenta (yyyy-MM-dd), opcional. */
  due_date: string | null;
}

/** El día de un negocio en la Argentina: hasta las 5 de la mañana sigue siendo
 *  el anterior (lo mismo que `services/clock.business_today` del backend). */
export function businessToday(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() - 5 * 3600 * 1000);
  // en-CA formatea como yyyy-MM-dd.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(shifted);
}

let lineSeq = 0;
export const newLineKey = () => `l${++lineSeq}`;

function newRef(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function newSaleDraft(sale_date: string): SaleDraft {
  return {
    sale_date, lines: [], total: "", totalTouched: false,
    method: "efectivo", split: null, notes: "", client_ref: newRef(), price_list_id: null,
    customer_id: null, due_date: null,
  };
}

/** Un borrador desde una venta guardada, para editarla. */
export function draftFromSale(sale: Sale): SaleDraft {
  const fmt = (n: number | string | null) =>
    n === null || n === "" ? "" : Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 });
  const [first, second] = sale.payments;
  return {
    sale_date: sale.sale_date,
    lines: sale.lines.map(l => ({
      key: newLineKey(), product_id: l.product_id, description: l.description ?? "",
      qty: Number(l.qty), unit_price: fmt(l.unit_price),
    })),
    total: fmt(sale.total),
    totalTouched: true,
    method: first?.method ?? "efectivo",
    split: second ? { method: second.method, amount: fmt(second.amount) } : null,
    notes: sale.notes ?? "",
    client_ref: newRef(),
    price_list_id: sale.price_list_id ?? null,
    customer_id: sale.customer_id ?? null,
    due_date: sale.due_date ?? null,
  };
}

export function linesTotal(d: SaleDraft): number {
  const cents = d.lines.reduce(
    (s, l) => s + Math.round(toCents(parseAmount(l.unit_price || "0")) * l.qty), 0,
  );
  return fromCents(cents);
}

export function chargedTotal(d: SaleDraft): number {
  return d.totalTouched ? parseAmount(d.total || "0") : linesTotal(d);
}

/** El primer problema del borrador, o null si se puede guardar. */
export function validateSale(d: SaleDraft): string | null {
  const total = chargedTotal(d);
  if (!(total > 0)) return d.lines.length ? "Poné cuánto se cobró." : "Elegí productos o poné el total cobrado.";
  for (const l of d.lines) {
    if (!l.product_id && !l.description.trim()) return "Cada línea necesita un producto o una descripción.";
    if (!(l.qty > 0)) return l.qtyText !== undefined ? "Poné cuántos kilos." : "La cantidad tiene que ser mayor a cero.";
  }
  if (d.split) {
    const second = parseAmount(d.split.amount || "0");
    if (d.split.method === d.method) return "El segundo medio de pago tiene que ser otro.";
    if (!(second > 0)) return "Poné cuánto se cobró por el segundo medio.";
    if (toCents(second) >= toCents(total)) return "Lo del segundo medio tiene que ser menos que el total.";
  }
  if ((d.method === "a_cuenta" || d.split?.method === "a_cuenta") && !d.customer_id) {
    return "Para dejarlo a cuenta, elegí el cliente.";
  }
  return null;
}

/** El body de `POST/PATCH /sales`. Asume que `validateSale` devolvió null. */
export function buildSaleBody(d: SaleDraft) {
  const total = toCents(chargedTotal(d));
  const second = d.split ? toCents(parseAmount(d.split.amount || "0")) : 0;
  const payments = [{ method: d.method, amount: fromCents(total - second) }];
  if (d.split) payments.push({ method: d.split.method, amount: fromCents(second) });
  const onAccount = d.method === "a_cuenta" || d.split?.method === "a_cuenta";
  return {
    sale_date: d.sale_date,
    lines: d.lines.map(l => ({
      product_id: l.product_id,
      description: l.product_id ? null : l.description.trim(),
      qty: l.qty,
      unit_price: l.unit_price.trim() ? parseAmount(l.unit_price) : null,
    })),
    payments,
    notes: d.notes.trim() || null,
    client_ref: d.client_ref,
    price_list_id: d.price_list_id,
    // El cliente sólo viaja con una venta a cuenta: cobrada en el momento, no es de nadie.
    customer_id: onAccount ? d.customer_id : null,
    due_date: onAccount ? d.due_date : null,
  };
}

/** Lo vendido, corto: "Empanada ×3, Coca". Una unidad es el nombre solo; con más
 *  de tres cosas, las dos primeras y cuántas más. Vacío si la venta no tiene detalle. */
export function saleSummary(sale: Sale, products: Product[]): string {
  const items = sale.lines.map(l => {
    const product = l.product_id ? products.find(p => p.id === l.product_id) : undefined;
    const name = l.product_id ? product?.name ?? "Producto" : l.description;
    const qty = Number(l.qty);
    if (product?.unit === "kg") return `${name} ${fmtQty(qty)} kg`;
    return qty === 1 ? `${name}` : `${name} ×${qty.toLocaleString("es-AR")}`;
  });
  if (items.length <= 3) return items.join(", ");
  return `${items.slice(0, 2).join(", ")} y ${items.length - 2} más`;
}
