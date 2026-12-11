"use client";

import { useEffect, useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { ChevronDown, ChevronRight, ReceiptText } from "lucide-react";
import api from "@/lib/api";
import { foldText, formatARS, getErrorMessage } from "@/lib/utils";
import { qtyWithUnit, type Product } from "@/lib/sales";
import { draftNum, formatInvoiceNumber, lineTotal, padInvoiceNumber, type DraftLine } from "@/lib/purchases";
import { useListMotion } from "@/lib/motion";
import { FIELD, FieldLabel } from "@/components/ui/form";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { Chip } from "@/components/ui/chip";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions, SheetSwitch } from "@/components/movimientos/FormSheet";
import { PayeePicker, payeeChoiceName, type PayeeChoice } from "./PayeePicker";
import type { Payee } from "./types";

const money = (v: number) => formatARS(v).replace(/,00$/, "");

const METHODS = [
  { value: "efectivo", label: "Efectivo" },
  { value: "debito", label: "Débito" },
  { value: "transferencia", label: "Transferencia" },
];

const INVOICE_TYPES = [
  { value: "A", label: "Factura A" },
  { value: "B", label: "Factura B" },
  { value: "C", label: "Factura C" },
  { value: "Ticket", label: "Ticket" },
  { value: "Remito", label: "Remito" },
  { value: "Otro", label: "Otro" },
];

const LIST_ACTIONS = [
  { value: "keep", label: "Dejarla como está", hint: "Para volver a pedir lo mismo." },
  { value: "clear", label: "Vaciarla", hint: "Queda la lista, sin nada anotado." },
  { value: "delete", label: "Borrarla", hint: "La compra queda cargada igual." },
] as const;

type Step = "review" | "pay" | "list";

/**
 * Cerrar una compra, en tres pasos:
 * 1. el total (el detalle se abre si se quiere), a quién se le compró, el
 *    comprobante (opcional) y si los costos nuevos pasan a los productos;
 * 2. cómo se pagó, con botones grandes como al cobrar una venta;
 * 3. qué pasa con la lista, que es la confirmación: cada opción finaliza.
 * Si no se actualizan los costos, Productos y Precios los proponen después.
 */
export function PurchaseFinishSheet({ purchaseId, listId, listName, date, lines, products, onDone, onClose }: {
  purchaseId: number;
  listId: number | null;
  listName: string;
  date: string;
  lines: DraftLine[];
  products: Product[];
  onDone: (r: { listKept: boolean }) => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>("review");
  const [payees, setPayees] = useState<Payee[] | null>(null);
  const [payee, setPayee] = useState<PayeeChoice | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const [showDetail, setShowDetail] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [invoiceType, setInvoiceType] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [method, setMethod] = useState("");
  const [updateCosts, setUpdateCosts] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const detailRef = useListMotion<HTMLDivElement>();
  const [showCosts, setShowCosts] = useState(false);
  const costsRef = useListMotion<HTMLDivElement>();

  useEffect(() => {
    api.get<Payee[]>("/payees").then(r => setPayees(r.data.filter(p => p.kind !== "empleado"))).catch(() => setPayees([]));
  }, []);
  // Sin elegir todavía: el proveedor que se llama como la lista, o registrarlo con ese nombre.
  useEffect(() => {
    if (payees === null || payee !== undefined) return;
    const matched = payees.find(p => foldText(p.name) === foldText(listName));
    setPayee(matched ? { id: matched.id, name: matched.name } : { newName: listName });
  }, [payees, payee, listName]);

  const productOf = (pid: number | null) => products.find(p => p.id === pid);
  const bought = lines.filter(l => l.kind === "item" && (draftNum(l.qtyText) ?? 0) > 0);
  const extras = lines.filter(l => l.kind === "extra" && draftNum(l.amountText));
  const skipped = lines.filter(l => l.kind === "item" && !((draftNum(l.qtyText) ?? 0) > 0)).length;
  const total = [...bought, ...extras].reduce((s, l) => s + (lineTotal(l) ?? 0), 0);
  const missingCost = bought.filter(l => draftNum(l.costText) === null);
  const missingName = bought.filter(l => !l.product_id && !l.description.trim());

  const costChanges = useMemo(() => {
    const latest = new Map<number, number>();
    for (const l of bought) if (l.product_id && draftNum(l.costText) !== null) latest.set(l.product_id, draftNum(l.costText)!);
    return [...latest].flatMap(([pid, cost]) => {
      const p = productOf(pid);
      return p && Number(p.cost ?? NaN) !== cost ? [{ p, cost }] : [];
    });
  }, [bought]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = async (payMethod: string, listAction: string) => {
    setSaving(true);
    setError("");
    try {
      await api.post(`/purchases/${purchaseId}/finish`, {
        payment_method: payMethod,
        payee_id: payee && "id" in payee ? payee.id : null,
        new_payee_name: payee && "newName" in payee ? payee.newName : null,
        update_costs: updateCosts,
        list_action: listId ? listAction : "keep",
        invoice_type: invoiceType || null,
        invoice_number: invoiceNumber.trim() || null,
      });
      onDone({ listKept: listAction !== "delete" });
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo finalizar la compra"));
      setSaving(false);
    }
  };

  const pay = (m: string) => {
    setMethod(m);
    if (listId) setStep("list");
    else void finish(m, "keep");
  };

  const problem = bought.length === 0 && extras.length === 0 ? "Cargá la cantidad y el costo de lo que compraste."
    : missingCost.length ? `Falta el costo de ${missingCost.map(l => productOf(l.product_id)?.name ?? (l.description || "un renglón")).join(", ")}.`
    : missingName.length ? "Hay un renglón sin decir qué es."
    : total <= 0 ? "El total tiene que ser mayor a cero."
    : null;

  const counts = [
    bought.length === 1 ? "1 producto" : `${bought.length} productos`,
    ...(extras.length ? [extras.length === 1 ? (extras[0].description || "1 recargo") : `${extras.length} recargos`] : []),
  ].join(" · ");
  const payeeName = payee === undefined ? "…" : payeeChoiceName(payee);
  const invoiceText = invoiceType || invoiceNumber.trim()
    ? [INVOICE_TYPES.find(t => t.value === invoiceType)?.label, invoiceNumber.trim()].filter(Boolean).join(" ")
    : null;
  const methodLabel = METHODS.find(m => m.value === method)?.label ?? "";
  const bigButton = "min-h-[64px] rounded-[20px] border border-border bg-card px-3 py-2 text-[16px] font-semibold text-center leading-tight active:scale-[0.97] transition-transform duration-100 disabled:opacity-50";

  return (
    <>
      <FormSheet title="Finalizar compra" onClose={onClose}>
        <form onSubmit={e => { e.preventDefault(); setError(""); setStep("pay"); }} className={FORM_SHEET_FORM}>
          <div className={FORM_SHEET_BODY}>
            <section className="rounded-[22px] bg-white/70 border border-white/80 px-4 py-3" data-testid="purchase-summary">
              <p className="text-sm text-muted-foreground truncate">
                {listName}, {date ? format(parseISO(date), "d 'de' MMMM", { locale: es }) : ""}
              </p>
              <p className="mt-0.5 tabular-nums text-[34px] font-medium leading-tight tracking-[-0.03em] text-foreground"
                data-testid="purchase-finish-total">{money(total)}</p>
              <button type="button" onClick={() => setShowDetail(v => !v)} aria-expanded={showDetail}
                className="mt-1 -mx-1 px-1 min-h-[40px] w-[calc(100%+0.5rem)] flex items-center justify-between gap-2 text-left text-[15px]">
                <span className="text-muted-foreground">{counts}</span>
                <span className="flex items-center gap-1 font-semibold text-[#3B2FB3]">
                  {showDetail ? "Ocultar" : "Ver detalle"}
                  <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${showDetail ? "rotate-180" : ""}`} />
                </span>
              </button>
              <div ref={detailRef}>
                {showDetail && (
                  <ul className="mt-1 pt-2 border-t border-ink/[0.08] space-y-1.5">
                    {bought.map(l => {
                      const p = productOf(l.product_id);
                      const q = draftNum(l.qtyText)!;
                      const c = draftNum(l.costText);
                      return (
                        <li key={l.key} className="flex items-baseline gap-3 text-[15px]">
                          <span className="flex-1 min-w-0">
                            <span className="block truncate font-medium">{p?.name ?? l.description}</span>
                            <span className="block text-sm text-muted-foreground tabular-nums">
                              {qtyWithUnit(q, p?.unit ?? "unidad")} × {c === null ? "sin costo" : money(c)}
                              {!p && l.addToStock && " · producto nuevo"}
                            </span>
                          </span>
                          <span className="tabular-nums">{lineTotal(l) === null ? "—" : money(lineTotal(l)!)}</span>
                        </li>
                      );
                    })}
                    {extras.map(l => (
                      <li key={l.key} className="flex items-baseline gap-3 text-[15px]">
                        <span className="flex-1 min-w-0 truncate">{l.description || "Otro"}</span>
                        <span className="tabular-nums">{money(lineTotal(l) ?? 0)}</span>
                      </li>
                    ))}
                    {skipped > 0 && (
                      <li className="pt-1 text-sm text-muted-foreground">
                        {skipped === 1 ? "Un renglón sin cantidad no se cuenta" : `${skipped} renglones sin cantidad no se cuentan`}: no se compró.
                      </li>
                    )}
                  </ul>
                )}
              </div>
            </section>

            <div className="rounded-[22px] bg-white/70 border border-white/80 px-4 divide-y divide-ink/[0.08]">
              <button type="button" onClick={() => setPicking(true)} data-testid="purchase-payee"
                className="w-full min-h-[60px] py-2 flex items-center gap-3 text-left">
                <span className="flex-1 min-w-0">
                  <span className="block text-xs text-muted-foreground">Proveedor</span>
                  <span className="flex items-center gap-2 min-w-0">
                    <span className={`min-w-0 text-[15.5px] font-semibold truncate ${payeeName ? "text-foreground" : "text-muted-foreground"}`}>
                      {payeeName ?? "Sin proveedor"}
                    </span>
                    {payee && "newName" in payee && <Chip tone="violet" className="shrink-0">Nuevo proveedor</Chip>}
                  </span>
                  {listId && payee && "id" in payee && foldText(payee.name) !== foldText(listName) && (
                    <span className="block text-sm text-muted-foreground">La lista pasa a llamarse así.</span>
                  )}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground" />
              </button>

              <div>
                <button type="button" onClick={() => setInvoiceOpen(v => !v)} aria-expanded={invoiceOpen}
                  className="w-full min-h-[60px] py-2 flex items-center gap-3 text-left">
                  <ReceiptText className="w-[18px] h-[18px] shrink-0 text-muted-foreground" aria-hidden />
                  <span className="flex-1 min-w-0">
                    <span className="block text-[15.5px] font-semibold text-foreground">Datos del comprobante</span>
                    <span className="block text-sm text-muted-foreground truncate">{invoiceText ?? "Opcional"}</span>
                  </span>
                  <ChevronDown className={`w-4 h-4 shrink-0 text-muted-foreground transition-transform duration-200 ${invoiceOpen ? "rotate-180" : ""}`} />
                </button>
                {invoiceOpen && (
                  <div className="pb-3 space-y-2.5">
                    <ChoiceChips ariaLabel="Tipo de comprobante" wrap noCheck value={invoiceType}
                      onChange={v => setInvoiceType(v === invoiceType ? "" : v)} options={INVOICE_TYPES} />
                    <label className="block">
                      <FieldLabel>Punto de venta y número</FieldLabel>
                      <input className={FIELD} placeholder="0001-00001234" maxLength={30} autoCapitalize="none"
                        inputMode="numeric" aria-label="Punto de venta y número"
                        value={invoiceNumber} onChange={e => setInvoiceNumber(formatInvoiceNumber(e.target.value))}
                        onBlur={() => setInvoiceNumber(v => padInvoiceNumber(v))} />
                    </label>
                  </div>
                )}
              </div>
            </div>

            {costChanges.length > 0 && (
              <div>
                <SheetSwitch checked={updateCosts} onChange={() => setUpdateCosts(v => !v)}
                  title={costChanges.length === 1 ? "Actualizar el costo" : `Actualizar el costo de ${costChanges.length} productos`}>
                  <span className="block text-sm text-muted-foreground">
                    {updateCosts ? "Tus listas de precios calculan el precio de venta con el costo nuevo."
                      : "Queda como está. Te lo vamos a proponer en Productos para que lo revises."}
                  </span>
                </SheetSwitch>
                <button type="button" onClick={() => setShowCosts(v => !v)} aria-expanded={showCosts}
                  className="mt-1 px-1.5 min-h-[40px] w-full flex items-center justify-between gap-2 text-left text-[15px]">
                  <span className="text-muted-foreground">
                    {costChanges.length === 1 ? "1 costo cambia" : `${costChanges.length} costos cambian`}
                  </span>
                  <span className="flex items-center gap-1 font-semibold text-[#3B2FB3]">
                    {showCosts ? "Ocultar" : "Ver detalle"}
                    <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${showCosts ? "rotate-180" : ""}`} />
                  </span>
                </button>
                <div ref={costsRef}>
                  {showCosts && (
                    <ul className="px-1.5 pb-1 space-y-1 text-sm text-muted-foreground" data-testid="purchase-cost-changes">
                      {costChanges.map(({ p, cost }) => (
                        <li key={p.id} className="flex gap-2">
                          <span className="flex-1 min-w-0 truncate">{p.name}</span>
                          <span className="tabular-nums">{p.cost === null ? "sin costo" : money(Number(p.cost))} → <span className="text-foreground font-medium">{money(cost)}</span></span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
          {problem && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{problem}</p>}
          <FormSheetActions onCancel={onClose} saving={false} disabled={!!problem || payee === undefined} label="Elegir cómo pagaste" />
        </form>
      </FormSheet>

      {picking && payees && (
        <PayeePicker payees={payees} current={payee ?? null}
          onPick={c => { setPayee(c); setPicking(false); }} onClose={() => setPicking(false)} />
      )}

      {step === "pay" && (
        <FormSheet stacked title="¿Cómo pagaste?" onClose={() => setStep("review")}>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 pb-3.5 space-y-3">
            <p className="px-1.5 tabular-nums text-[34px] font-medium leading-tight tracking-[-0.03em] text-foreground">{money(total)}</p>
            <div className="grid grid-cols-2 gap-2" data-testid="purchase-methods">
              {METHODS.map((m, i) => (
                <button key={m.value} type="button" disabled={saving} onClick={() => pay(m.value)}
                  className={`${bigButton} ${i === METHODS.length - 1 && METHODS.length % 2 ? "col-span-2" : ""}`}>
                  {m.label}
                </button>
              ))}
            </div>
            <p className="px-1.5 text-sm text-muted-foreground">Con tarjeta de crédito, cargá el gasto en Egresos y el stock a mano.</p>
            {error && !listId && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
          </div>
        </FormSheet>
      )}

      {step === "list" && (
        <FormSheet stacked title="¿Y la lista para la próxima?" onClose={() => setStep("pay")}>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 pb-3.5 space-y-3">
            <p className="px-1.5 text-[15px] text-muted-foreground">
              {listName}. Pagaste <b className="font-semibold text-foreground tabular-nums">{money(total)}</b> con {methodLabel.toLowerCase()}.
            </p>
            <div className="space-y-2" data-testid="purchase-list-actions">
              {LIST_ACTIONS.map(a => (
                <button key={a.value} type="button" disabled={saving} onClick={() => void finish(method, a.value)}
                  className="w-full min-h-[64px] rounded-[20px] border border-border bg-card px-4 py-2.5 text-left active:scale-[0.98] transition-transform duration-100 disabled:opacity-50">
                  <span className="block text-[16px] font-semibold text-foreground">{a.label}</span>
                  <span className="block text-sm text-muted-foreground">{a.hint}</span>
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setStep("pay")} disabled={saving}
              className="min-h-[44px] px-1.5 text-[15px] font-semibold text-[#3B2FB3]">
              {saving ? "Guardando…" : "Volver"}
            </button>
            {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
          </div>
        </FormSheet>
      )}
    </>
  );
}
