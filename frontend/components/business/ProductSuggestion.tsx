"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FIRST_LIST_HREF, needsFirstList } from "@/lib/price-lists";
import { StockMovementModal } from "@/components/business/StockMovementModal";
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { isEmployee } from "@/lib/account";
import type { Product } from "@/lib/sales";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import { ProductFormModal } from "@/components/business/ProductFormModal";

const key = (tenant: number) => `tood:no-sugerir:${tenant}`;

interface Suggestion { name: string; sale_id: number }

/**
 * Lo vendido anotado a mano que todavía no es un producto: se ofrece agregarlo,
 * abriendo el alta con el nombre puesto, y después se pregunta cuánto hay (y,
 * si es el primer producto con costo, recién ahí la primera lista). Va en Inicio y en Ventas, de a uno.
 * "Ahora no" vale hasta que se vuelva a vender. Un empleado no crea productos,
 * así que no la ve.
 */
export function ProductSuggestion({ products, refresh, onSaved }: {
  products: Product[];
  /** Cambia cuando se cargó, corrigió o borró una venta: hay que volver a preguntar. */
  refresh: unknown;
  onSaved: () => void;
}) {
  const reaccionar = useReaccion();
  const router = useRouter();
  /** Recién creado, falta decir cuánto hay. */
  const [counting, setCounting] = useState<Product | null>(null);
  const { appUser } = useAuth();
  const tenant = appUser && !isEmployee(appUser) ? appUser.tenant_id : null;
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  /** Nombre → la venta hasta la que se dijo "Ahora no". */
  const [dismissed, setDismissed] = useState<Record<string, number>>({});
  const [adding, setAdding] = useState<Suggestion | null>(null);

  useEffect(() => {
    if (tenant === null) return;
    try { setDismissed(JSON.parse(localStorage.getItem(key(tenant)) || "{}")); }
    catch { setDismissed({}); }
  }, [tenant]);

  useEffect(() => {
    if (tenant === null) return;
    let alive = true;
    api.get<Suggestion[]>("/products/suggestions")
      .then(({ data }) => { if (alive) setSuggestions(data); })
      .catch(() => {});  // es una ayuda: si falla, no hay nada que avisar
    return () => { alive = false; };
  }, [tenant, refresh]);

  const next = suggestions.find(s => s.sale_id > (dismissed[s.name.toLowerCase()] ?? 0));

  const dismiss = ({ name, sale_id }: Suggestion) => {
    if (tenant === null) return;
    const all = { ...dismissed, [name.toLowerCase()]: sale_id };
    setDismissed(all);
    try { localStorage.setItem(key(tenant), JSON.stringify(all)); } catch { /* sin storage, vuelve a preguntar */ }
  };

  const finish = async (product: Product, counted: boolean) => {
    setCounting(null);
    reaccionar("guardado", counted ? "Producto y stock guardados" : "Producto agregado");
    onSaved();
    if (await needsFirstList(product)) router.push(FIRST_LIST_HREF);
  };

  return (
    <>
      <MotionList>
        {next && (
          <section key={next.name} aria-label="Producto sugerido" className="rounded-[26px] border border-[#E2DBCD] bg-[#FAF7F0] p-4">
            <h2 className="text-[18px] font-semibold leading-snug">Vendiste {next.name}</h2>
            <p className="mt-1 text-[15px] leading-snug text-muted-foreground">
              Agregalo como producto para agilizar las próximas ventas.
            </p>
            <div className="mt-3 flex gap-2">
              <button onClick={() => setAdding(next)}
                className="h-11 flex-1 rounded-full bg-ink text-background text-[15.5px] font-semibold">
                Agregar
              </button>
              <button onClick={() => dismiss(next)}
                className="h-11 flex-1 rounded-full border border-border bg-card text-[15.5px] font-semibold">
                Ahora no
              </button>
            </div>
          </section>
        )}
      </MotionList>
      {adding && (
        <ProductFormModal initialName={adding.name} stayHere
          takenCodes={products.flatMap(p => (p.barcode ? [p.barcode] : []))} onClose={() => setAdding(null)}
          onSaved={product => {
            // Aunque le haya cambiado el nombre en el alta, ya está respondido.
            dismiss(adding);
            setAdding(null);
            setCounting(product);
          }} />
      )}
      {counting && (
        <StockMovementModal product={counting} firstCount
          onSaved={() => finish(counting, true)} onClose={() => finish(counting, false)} />
      )}
    </>
  );
}
