/**
 * Clientes y cuenta corriente (`/customers`). Lo que debe cada uno lo calcula
 * el backend: lo que quedó a cuenta en sus ventas menos lo que pagó. Una venta
 * a cuenta suma al ingreso del día en que se cobra, no el de la venta.
 */
"use client";

import { useEffect, useSyncExternalStore } from "react";
import api from "@/lib/api";

/** El "medio" de lo que queda a cuenta. No es plata que entró: nunca va al cierre. */
export const ACCOUNT_METHOD = "a_cuenta";

export interface Customer {
  id: number;
  name: string;
  phone: string | null;
  price_list_id: number | null;
  notes: string | null;
  is_active: boolean;
  /** Lo que debe (negativo = tiene a favor). */
  balance: number | string;
  overdue: number | string;
  next_due: string | null;
}

export interface CustomerPayment {
  id: number;
  customer_id: number;
  pay_date: string;
  amount: number | string;
  method: string;
  notes: string | null;
  created_at: string;
}

export interface AccountEntry {
  kind: "venta" | "pago";
  id: number;
  entry_date: string;
  amount: number | string;
  due_date: string | null;
  method: string | null;
  sale_id: number | null;
  balance: number | string;
}

// En memoria por carga, como los medios de pago: la venta, el cobro y la
// pantalla de Cuentas corrientes leen la misma lista y `reloadCustomers` los repinta.
let cache: Customer[] | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

export function reloadCustomers(): Promise<void> {
  inflight = api.get<Customer[]>("/customers")
    .then(r => { cache = r.data; emit(); })
    .catch(() => {})
    .finally(() => { inflight = null; });
  return inflight;
}

/** Suma (o reemplaza) un cliente en la lista sin volver a pedirla. */
export function upsertCustomer(c: Customer) {
  cache = [...(cache ?? []).filter(x => x.id !== c.id), c].sort((a, b) => a.name.localeCompare(b.name, "es"));
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function useCustomers() {
  const list = useSyncExternalStore(subscribe, () => cache, () => null);
  useEffect(() => { if (!cache && !inflight) void reloadCustomers(); }, []);
  return { customers: list ?? [], loaded: list !== null };
}

/** "+5493511234567" → "wa.me/5493511234567": para mandarle el saldo desde el WhatsApp del negocio. */
export function waLink(phone: string, text: string): string {
  return `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}
