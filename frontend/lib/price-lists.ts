"use client";

import { useEffect, useState } from "react";
import api from "@/lib/api";

/**
 * Listas de precios de un negocio. El precio de un producto en una lista es su
 * costo más el margen de la lista, hacia arriba al múltiplo del redondeo; un
 * producto puede tener en una lista un precio fijo o quedar afuera. El cálculo
 * de verdad es el del backend (`services/business/price_lists.py`); `listPrice`
 * es su gemelo, sólo para la vista previa mientras se tipea un costo.
 */
export interface PriceList {
  id: number;
  name: string;
  markup_pct: number | string;
  rounding: number;
  is_default: boolean;
  is_active: boolean;
  /** El link público del catálogo (null = no se comparte). Ver CatalogCard. */
  catalog_token?: string | null;
  /** A qué WhatsApp llegan los pedidos del catálogo (+dígitos). */
  catalog_phone?: string | null;
}

export interface ProductPrice {
  product_id: number;
  price: number | string | null;
  /** "regla" (costo + margen), "producto" (el precio de venta propio de un
   *  elaborado), "fijo" (el de esta lista) o "afuera". */
  source: "regla" | "producto" | "fijo" | "afuera";
}

export const ROUNDINGS = [0, 10, 50, 100, 500, 1000] as const;

export function listPrice(cost: number | null, markupPct: number | string, rounding: number): number | null {
  if (cost === null || Number.isNaN(cost)) return null;
  const raw = cost * (1 + Number(markupPct) / 100);
  // El redondeo a centavos antes del techo evita que 1600,0000001 suba a 1650.
  const cents = Math.round(raw * 100) / 100;
  return rounding ? Math.ceil(cents / rounding - 1e-9) * rounding : cents;
}

export function markupLabel(pl: Pick<PriceList, "markup_pct" | "rounding">): string {
  const m = Number(pl.markup_pct);
  const base = m === 0 ? "Al costo" : `Costo ${m > 0 ? "+" : "−"} ${Math.abs(m).toLocaleString("es-AR")}%`;
  return pl.rounding ? `${base}, redondeado a $${pl.rounding.toLocaleString("es-AR")}` : base;
}

/** Las listas activas, la predeterminada primero. Vacío mientras llegan o si falla. */
export function usePriceLists(): { lists: PriceList[]; loaded: boolean; reload: () => void } {
  const [lists, setLists] = useState<PriceList[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    api.get<PriceList[]>("/price-lists").then(r => setLists(r.data)).catch(() => {}).finally(() => setLoaded(true));
  }, [tick]);
  return { lists, loaded, reload: () => setTick(t => t + 1) };
}

/** ¿Es el primer producto con costo de un negocio sin listas? Entonces el paso
 *  que sigue es crear la primera: sin ella ese costo no da un precio de venta. */
export async function needsFirstList(saved: { id: number; cost?: number | string | null }): Promise<boolean> {
  if (saved.cost === null || saved.cost === undefined || saved.cost === "") return false;
  try {
    const [lists, products] = await Promise.all([
      api.get<PriceList[]>("/price-lists"),
      api.get<{ id: number; cost: number | string | null }[]>("/products"),
    ]);
    return lists.data.length === 0 && !products.data.some(p => p.id !== saved.id && p.cost !== null);
  } catch {
    return false;
  }
}

export const FIRST_LIST_HREF = "/precios?primera=1";

export async function fetchPrices(listId: number): Promise<Map<number, ProductPrice>> {
  const { data } = await api.get<ProductPrice[]>(`/price-lists/${listId}/prices`);
  return new Map(data.map(p => [p.product_id, p]));
}
