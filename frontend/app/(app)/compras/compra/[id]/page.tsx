"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Check, MoreVertical, Package, Plus, Trash2, X } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import api from "@/lib/api";
import { useAmountsHidden } from "@/contexts/PrivacyContext";
import { formatARS, getErrorMessage } from "@/lib/utils";
import type { Product } from "@/lib/sales";
import { draftNum as num, lineTotal, reloadPurchaseLists, type DraftLine, type Purchase, type PurchaseLine } from "@/lib/purchases";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import { DateField, SelectField } from "@/components/ui/form";
import { Chip } from "@/components/ui/chip";
import { GLASS_BAR } from "@/components/ui/glass";
import { GLASS_MENU, GLASS_MENU_ITEM, LoadError, SCREEN_TITLE } from "@/components/business/ui";
import { PurchaseFinishSheet } from "@/components/business/PurchaseFinishSheet";

let seq = 0;
const newKey = () => `d${++seq}`;
const toText = (v: number | string | null, digits: number) =>
  v === null || v === "" ? "" : Number(v).toLocaleString("es-AR", { maximumFractionDigits: digits });

function fromLine(l: PurchaseLine): DraftLine {
  return {
    key: newKey(), kind: l.kind, product_id: l.product_id, description: l.description ?? "",
    qtyText: toText(l.qty, 3), costText: toText(l.unit_cost, 2), amountText: toText(l.amount, 2),
    addToStock: !!l.add_to_stock,
  };
}

function toBody(lines: DraftLine[]) {
  return lines.map(l => ({
    kind: l.kind, product_id: l.product_id, description: l.description.trim() || null,
    qty: l.kind === "item" ? num(l.qtyText) : null,
    unit_cost: l.kind === "item" ? num(l.costText) : null,
    amount: l.kind === "extra" ? num(l.amountText) : null,
    add_to_stock: l.kind === "item" && l.product_id == null && l.addToStock,
  }));
}

const money = (v: number) => formatARS(v).replace(/,00$/, "");
const SMALL = "h-11 min-w-0 rounded-lg border border-border bg-card px-3 text-[15px] tabular-nums outline-none focus:border-ink/40";

/**
 * La compra en curso: lo que se va comprando, con cantidad y costo, y abajo el
 * total y "Finalizar compra" siempre a la vista. Cada cambio se guarda solo, así
 * se puede salir y retomarla desde la lista.
 */
export default function PurchasePage() {
  useAmountsHidden();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const reaccionar = useReaccion();
  const [purchase, setPurchase] = useState<Purchase | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [date, setDate] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [finishing, setFinishing] = useState(false);
  const dirty = useRef(false);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ lines, date });
  latest.current = { lines, date };

  const load = useCallback(() => {
    setLoadError(false);
    Promise.all([api.get<Purchase>(`/purchases/${id}`), api.get<Product[]>("/products")])
      .then(([p, ps]) => {
        if (p.data.status !== "open") { router.replace(p.data.list_id ? `/compras/${p.data.list_id}` : "/compras"); return; }
        setPurchase(p.data);
        setProducts(ps.data);
        setLines(p.data.lines.map(fromLine));
        setDate(p.data.purchase_date);
      })
      .catch(() => setLoadError(true));
  }, [id, router]);
  useEffect(load, [load]);

  const save = useCallback(async function save(): Promise<void> {
    if (pending.current) { clearTimeout(pending.current); pending.current = null; }
    if (!dirty.current) return;
    dirty.current = false;
    setSaveState("saving");
    try {
      await api.put(`/purchases/${id}`, { purchase_date: latest.current.date || null, lines: toBody(latest.current.lines) });
      setSaveState("saved");
    } catch {
      dirty.current = true;
      setSaveState("failed");
      // Sin señal en el súper: se reintenta solo, sin esperar otro cambio.
      pending.current = setTimeout(() => { void save(); }, 4000);
    }
  }, [id]);

  // Cada cambio se guarda solo, un momento después de dejar de tipear.
  const touch = () => {
    dirty.current = true;
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(() => { void save(); }, 700);
  };
  // Salir de la pantalla no pierde lo último que se tipeó.
  useEffect(() => () => { void save(); }, [save]);
  // Y si la app pasa a segundo plano (otra app, bloquear el teléfono), también.
  useEffect(() => {
    const flush = () => { if (document.visibilityState === "hidden") void save(); };
    document.addEventListener("visibilitychange", flush);
    return () => document.removeEventListener("visibilitychange", flush);
  }, [save]);

  const update = (key: string, patch: Partial<DraftLine>) => {
    setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)));
    touch();
  };
  const remove = (key: string) => { setLines(ls => ls.filter(l => l.key !== key)); touch(); };
  const add = (line: Partial<DraftLine>) => {
    setLines(ls => [...ls, { key: newKey(), kind: "item", product_id: null, description: "", qtyText: "", costText: "", amountText: "", addToStock: false, ...line }]);
    touch();
  };

  const productOf = (pid: number | null) => products.find(p => p.id === pid);
  const items = lines.filter(l => l.kind === "item");
  const extras = lines.filter(l => l.kind === "extra");
  const total = useMemo(() => lines.reduce((s, l) => s + (lineTotal(l) ?? 0), 0), [lines]);
  const inPurchase = new Set(items.map(l => l.product_id).filter(Boolean));
  const addable = products.filter(p => p.is_active && p.kind === "reventa" && !inPurchase.has(p.id));

  const discard = async () => {
    if (pending.current) clearTimeout(pending.current);
    dirty.current = false;
    try {
      await api.delete(`/purchases/${id}`);
      void reloadPurchaseLists();
      reaccionar("borrado", "Compra descartada");
      router.replace(purchase?.list_id ? `/compras/${purchase.list_id}` : "/compras");
    } catch (err) {
      reaccionar("error", getErrorMessage(err, "No se pudo descartar"));
    }
  };

  if (loadError) return <LoadError message="No pudimos abrir la compra." onRetry={load} />;
  if (!purchase) return <div className="h-40" aria-busy="true" />;

  return (
    <div className="space-y-3 md:space-y-5">
      <div className="flex items-center justify-between gap-2">
        <button onClick={() => router.push(purchase.list_id ? `/compras/${purchase.list_id}` : "/compras")}
          className="inline-flex items-center gap-1.5 min-h-[44px] -ml-1 px-1 text-[15px] font-medium text-muted-foreground truncate">
          <ArrowLeft className="w-4 h-4 shrink-0" /> {purchase.list_name}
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
              <DropdownMenu.Item className={`${GLASS_MENU_ITEM} text-destructive`} onSelect={discard}>
                <Trash2 className="w-4 h-4 mr-2.5" /> Descartar la compra
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      <div>
        <div className="flex items-center justify-between gap-3">
          <h1 className={`${SCREEN_TITLE} truncate`}>Compra en curso</h1>
          <DateField chip ariaLabel="Fecha de la compra" value={date} onChange={v => { setDate(v); touch(); }} required />
        </div>
        <p className="mt-0.5 text-[15px] leading-snug text-muted-foreground" aria-live="polite">
          {saveState === "saving" ? "Guardando…"
            : saveState === "failed" ? <span className="text-destructive">No se pudo guardar. Fijate la conexión: lo volvemos a intentar.</span>
            : saveState === "saved" ? "Guardado. Podés salir y seguir después."
            : null}
        </p>
      </div>


      <MotionList className="space-y-2" data-testid="purchase-lines">
        {items.map(l => {
          const p = productOf(l.product_id);
          const t = lineTotal(l);
          const kg = p?.unit === "kg";
          return (
            <div key={l.key} data-testid="purchase-line" className="rounded-2xl bg-card border border-border p-3">
              <div className="flex items-center gap-2">
                {p ? (
                  <div className="flex-1 min-w-0 flex items-center gap-2">
                    <p className="min-w-0 font-semibold text-[15.5px] truncate">{p.name}</p>
                    <Chip tone="emerald" className="shrink-0"><Package className="w-3 h-3" /> Suma al stock</Chip>
                  </div>
                ) : (
                  <input className={`${SMALL} flex-1 font-semibold`} aria-label="Qué es" placeholder="Qué compraste"
                    maxLength={120} value={l.description} onChange={e => update(l.key, { description: e.target.value })} />
                )}
                <button type="button" onClick={() => remove(l.key)} aria-label={`Sacar ${p?.name ?? l.description}`}
                  className="w-9 h-9 -mr-1 rounded-full flex items-center justify-center text-muted-foreground active:bg-ink/[0.06] shrink-0">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="mt-2 grid grid-cols-[1fr_1.3fr_auto] items-end gap-2">
                <label className="min-w-0">
                  <span className="block mb-1 text-xs text-muted-foreground">{kg ? "Kilos" : "Cantidad"}</span>
                  <input className={`${SMALL} w-full`} inputMode="decimal" pattern="[0-9.,]*" placeholder="0"
                    aria-label={`Cantidad de ${p?.name ?? (l.description || "este renglón")}`}
                    value={l.qtyText} onChange={e => update(l.key, { qtyText: e.target.value })} />
                </label>
                <label className="min-w-0">
                  <span className="block mb-1 text-xs text-muted-foreground">{kg ? "Costo del kilo" : "Costo c/u"}</span>
                  <input className={`${SMALL} w-full`} inputMode="decimal" pattern="[0-9.,]*" placeholder="$ 0"
                    aria-label={`Costo de ${p?.name ?? (l.description || "este renglón")}`}
                    value={l.costText} onChange={e => update(l.key, { costText: e.target.value })} />
                </label>
                <p className={`pb-2.5 min-w-[84px] text-right text-[15px] font-medium tabular-nums ${t === null ? "text-muted-foreground" : ""}`}>
                  {t === null ? "—" : money(t)}
                </p>
              </div>
              {!p && (
                <button type="button" role="checkbox" aria-checked={l.addToStock} data-no-press
                  onClick={() => update(l.key, { addToStock: !l.addToStock })}
                  className="mt-2 -mx-1 px-1 min-h-[40px] w-[calc(100%+0.5rem)] flex items-start gap-2.5 text-left rounded-lg">
                  <span className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${l.addToStock ? "bg-ink border-ink text-background" : "border-border bg-card"}`}>
                    {l.addToStock && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14.5px] font-medium">Agregar al stock de ventas</span>
                    {l.addToStock && (
                      <span className="block text-[13px] text-muted-foreground">Al finalizar se crea como producto de reventa, por unidad, con este costo.</span>
                    )}
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </MotionList>

      {extras.length > 0 && (
        <MotionList as="section" className="space-y-2">
          <h2 className="px-1 pt-1 text-sm font-medium text-muted-foreground">Impuestos y otros</h2>
          {extras.map(l => (
            <div key={l.key} data-testid="purchase-extra" className="flex items-center gap-2">
              <input className={`${SMALL} flex-1`} aria-label="Concepto" placeholder="IVA, percepción, flete…" maxLength={120}
                value={l.description} onChange={e => update(l.key, { description: e.target.value })} />
              <input className={`${SMALL} w-28 flex-none`} inputMode="decimal" pattern="-?[0-9.,]*" placeholder="$ 0"
                aria-label={`Monto de ${l.description || "este concepto"}`}
                value={l.amountText} onChange={e => update(l.key, { amountText: e.target.value })} />
              <button type="button" onClick={() => remove(l.key)} aria-label={`Sacar ${l.description || "este concepto"}`}
                className="w-9 h-9 rounded-full flex items-center justify-center text-muted-foreground active:bg-ink/[0.06] shrink-0">
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </MotionList>
      )}

      <div className="space-y-2">
        {addable.length > 0 && (
          <div className="max-w-sm">
            <SelectField value="" placeholder="Agregar un producto"
              onChange={v => {
                const p = productOf(Number(v));
                if (p) add({ product_id: p.id, costText: toText(p.cost, 2) });
              }}
              options={addable.map(p => ({ value: String(p.id), label: p.name }))} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => add({})}
            className="h-11 px-4 rounded-full border border-border bg-card text-[15px] font-semibold inline-flex items-center gap-1.5 active:scale-[0.97] transition-transform duration-100">
            <Plus className="w-4 h-4" /> Otra cosa
          </button>
          <button type="button" onClick={() => add({ kind: "extra" })}
            className="h-11 px-4 rounded-full border border-border bg-card text-[15px] font-semibold inline-flex items-center gap-1.5 active:scale-[0.97] transition-transform duration-100">
            <Plus className="w-4 h-4" /> Impuesto o recargo
          </button>
        </div>
        <p className="px-1 text-sm text-muted-foreground">Sumá el IVA, una percepción o el flete para que el total te dé igual que la factura.</p>
      </div>

      {/* Lugar para que la barra de abajo no tape el último renglón en el celular. */}
      <div className="h-24 md:h-0" />

      <div className={`fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 md:sticky md:inset-x-auto md:bottom-6 rounded-[26px] ${GLASS_BAR} shadow-flota p-2 pl-4 flex items-center gap-3`}>
        <div className="flex-1 min-w-0">
          <p className="text-xs text-muted-foreground">Total</p>
          <p className="text-[19px] font-semibold tabular-nums truncate" data-testid="purchase-total">{money(total)}</p>
        </div>
        <button type="button" onClick={async () => { await save(); setFinishing(true); }}
          className="h-12 px-5 rounded-full bg-ink text-background font-semibold text-[15.5px] shrink-0 active:scale-[0.98] transition-transform duration-100">
          Finalizar compra
        </button>
      </div>

      {finishing && (
        <PurchaseFinishSheet purchaseId={purchase.id} listId={purchase.list_id} listName={purchase.list_name}
          date={date} lines={lines} products={products}
          onDone={done => {
            setFinishing(false);
            void reloadPurchaseLists();
            reaccionar("guardado", "Compra cargada");
            router.replace(done.listKept && purchase.list_id ? `/compras/${purchase.list_id}` : "/compras");
          }}
          onClose={() => setFinishing(false)} />
      )}
    </div>
  );
}
