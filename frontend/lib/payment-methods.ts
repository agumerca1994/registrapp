/**
 * Los medios de cobro del negocio (`GET /payment-methods`): los 6 de siempre y
 * los que agregó el dueño, cada uno prendido o apagado en Configuración.
 *
 * Se piden una vez por carga y quedan en memoria: la venta, el cierre, la lista
 * y el Inicio los leen sin volver a pedirlos. Configuración llama a
 * `setPaymentMethods` después de cada cambio y todos se repintan.
 *
 * Mientras no llegaron (o si fallan), un medio se nombra con
 * `PAYMENT_METHOD_LABELS` y uno propio con su clave: nunca se muestra vacío.
 */
"use client";

import { useEffect, useSyncExternalStore } from "react";
import api from "@/lib/api";
import { PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type PaymentMethod } from "@/lib/sales";

export interface PaymentMethodOption {
  id: number;
  key: PaymentMethod;
  label: string;
  is_active: boolean;
  is_default: boolean;
}

const FALLBACK: PaymentMethodOption[] = PAYMENT_METHODS.map((key, i) => ({
  id: -1 - i, key, label: PAYMENT_METHOD_LABELS[key], is_active: true, is_default: true,
}));

let cache: PaymentMethodOption[] | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach(l => l());
}

export function setPaymentMethods(methods: PaymentMethodOption[]) {
  cache = methods;
  emit();
}

function load(): Promise<void> {
  if (!inflight) {
    inflight = api.get<PaymentMethodOption[]>("/payment-methods")
      .then(r => setPaymentMethods(r.data))
      .catch(() => { inflight = null; });
  }
  return inflight;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** El nombre de un medio, con lo que haya: lo del negocio o el de siempre. */
export function methodLabel(key: string, methods: PaymentMethodOption[] | null = cache): string {
  if (key === "a_cuenta") return "A cuenta";
  return methods?.find(m => m.key === key)?.label ?? PAYMENT_METHOD_LABELS[key] ?? key;
}

/**
 * `methods`: todos, en orden. `active`: los que se ofrecen al cobrar.
 * `loaded` dice si ya son los del negocio (para no decidir "cobra directo"
 * con la lista de respaldo).
 */
export function usePaymentMethods() {
  const methods = useSyncExternalStore(subscribe, () => cache, () => null);
  useEffect(() => { if (!cache) void load(); }, []);
  const list = methods ?? FALLBACK;
  return {
    methods: list,
    active: list.filter(m => m.is_active),
    loaded: methods !== null,
    labelOf: (key: string) => methodLabel(key, list),
  };
}
