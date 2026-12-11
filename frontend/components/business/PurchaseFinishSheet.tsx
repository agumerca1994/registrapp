"use client";

import { useEffect, useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import api from "@/lib/api";
import { foldText, formatARS, getErrorMessage } from "@/lib/utils";
import { qtyWithUnit, type Product } from "@/lib/sales";
import { draftNum, lineTotal, type DraftLine } from "@/lib/purchases";
import { FieldLabel, SelectField } from "@/components/ui/form";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions, SheetSwitch } from "@/components/movimientos/FormSheet";
import type { Payee } from "./types";

const money = (v: number) => formatARS(v).replace(/,00$/, "");

const METHODS = [
  { value: "efectivo", label: "Efectivo" },
  { value: "debito", label: "Débito" },
  { value: "transferencia", label: "Transferencia" },
];

const LIST_ACTIONS = [
  { value: "keep", label: "Dejarla igual" },
  { value: "clear", label: "Vaciarla" },
  { value: "delete", label: "Borrarla" },
];

/**
 * Cerrar una compra: el resumen de lo que se compró, a quién (y si se lo
 * registra como proveedor), cómo se pagó, si los costos nuevos pasan a los
 * productos y qué queda de la lista. Al confirmar, sube el stock y se carga el egreso.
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
  const [payees, setPayees] = useState<Payee[]>([]);
  const [who, setWho] = useState("");
  const [otherId, setOtherId] = useState("");
  const [method, setMethod] = useState("");
  const [updateCosts, setUpdateCosts] = useState(true);
  const [listAction, setListAction] = useState("keep");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.get<Payee[]>("/payees").then(r => setPayees(r.data.filter(p => p.kind !== "empleado"))).catch(() => {});
  }, []);
  const matched = payees.find(p => foldText(p.name) === foldText(listName));
  // Sin elegir todavía: el proveedor que se llama como la lista, o registrarlo.
  useEffect(() => { if (!who) setWho(matched ? `p${matched.id}` : "nuevo"); }, [matched, who]);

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

  const whoOptions = [
    ...(matched ? [{ value: `p${matched.id}`, label: matched.name }] : [{ value: "nuevo", label: `Registrar a ${listName}` }]),
    ...(payees.some(p => p.id !== matched?.id) ? [{ value: "otro", label: "Otro proveedor" }] : []),
    { value: "ninguno", label: "Sin proveedor" },
  ];

  const finish = async () => {
    setSaving(true);
    setError("");
    try {
      await api.post(`/purchases/${purchaseId}/finish`, {
        payment_method: method,
        payee_id: who.startsWith("p") ? Number(who.slice(1)) : who === "otro" && otherId ? Number(otherId) : null,
        new_payee_name: who === "nuevo" ? listName : null,
        update_costs: updateCosts,
        list_action: listId ? listAction : "keep",
      });
      onDone({ listKept: listAction !== "delete" });
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo finalizar la compra"));
      setSaving(false);
    }
  };

  const problem = bought.length === 0 && extras.length === 0 ? "Cargá la cantidad y el costo de lo que compraste."
    : missingCost.length ? `Falta el costo de ${missingCost.map(l => productOf(l.product_id)?.name ?? (l.description || "un renglón")).join(", ")}.`
    : missingName.length ? "Hay un renglón sin decir qué es."
    : total <= 0 ? "El total tiene que ser mayor a cero."
    : null;

  return (
    <FormSheet title="Finalizar compra" onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); void finish(); }} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          <section className="rounded-[22px] bg-white/70 border border-white/80 px-4 py-3" data-testid="purchase-summary">
            <p className="text-sm text-muted-foreground">
              {listName}, {date ? format(parseISO(date), "d 'de' MMMM", { locale: es }) : ""}
            </p>
            <ul className="mt-2 space-y-1.5">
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
            </ul>
            <div className="mt-2.5 pt-2.5 border-t border-ink/[0.08] flex items-baseline justify-between">
              <span className="font-semibold">Total</span>
              <span className="text-[19px] font-semibold tabular-nums" data-testid="purchase-finish-total">{money(total)}</span>
            </div>
            {skipped > 0 && (
              <p className="mt-1.5 text-sm text-muted-foreground">
                {skipped === 1 ? "Un renglón sin cantidad no se cuenta" : `${skipped} renglones sin cantidad no se cuentan`}: no se compró.
              </p>
            )}
          </section>

          <div>
            <FieldLabel>¿A quién le compraste?</FieldLabel>
            <ChoiceChips ariaLabel="A quién le compraste" wrap value={who} onChange={setWho} options={whoOptions} />
            {who === "otro" && (
              <div className="mt-2">
                <SelectField value={otherId} onChange={setOtherId} placeholder="Elegí el proveedor"
                  options={payees.filter(p => p.id !== matched?.id).map(p => ({ value: String(p.id), label: p.name }))} />
              </div>
            )}
            {who === "nuevo" && (
              <p className="mt-1 px-1.5 text-sm text-muted-foreground">Queda en Proveedores, y la próxima compra ya lo sabe.</p>
            )}
          </div>

          <div>
            <FieldLabel>¿Cómo pagaste?</FieldLabel>
            <ChoiceChips ariaLabel="Cómo pagaste" wrap value={method} onChange={setMethod} options={METHODS} />
          </div>

          {costChanges.length > 0 && (
            <div>
              <SheetSwitch checked={updateCosts} onChange={() => setUpdateCosts(v => !v)}
                title={costChanges.length === 1 ? "Actualizar el costo" : `Actualizar el costo de ${costChanges.length} productos`}>
                <span className="block text-sm text-muted-foreground">Tus listas de precios calculan el precio de venta con el costo nuevo.</span>
              </SheetSwitch>
              <ul className="mt-2 px-1.5 space-y-1 text-sm text-muted-foreground">
                {costChanges.map(({ p, cost }) => (
                  <li key={p.id} className="flex gap-2">
                    <span className="flex-1 min-w-0 truncate">{p.name}</span>
                    <span className="tabular-nums">{p.cost === null ? "sin costo" : money(Number(p.cost))} → <span className="text-foreground font-medium">{money(cost)}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {listId && (
            <div>
              <FieldLabel>¿Y la lista para la próxima?</FieldLabel>
              <ChoiceChips ariaLabel="Qué hacer con la lista" wrap value={listAction} onChange={setListAction} options={LIST_ACTIONS} />
              <p className="mt-1 px-1.5 text-sm text-muted-foreground">
                {listAction === "keep" ? "Queda como está, para volver a pedir lo mismo."
                  : listAction === "clear" ? "Queda la lista, sin nada anotado."
                  : "La compra queda cargada igual."}
              </p>
            </div>
          )}
        </div>
        {(error || problem) && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error || problem}</p>}
        <FormSheetActions onCancel={onClose} saving={saving}
          disabled={!!problem || !method || (who === "otro" && !otherId)} label="Finalizar compra" />
      </form>
    </FormSheet>
  );
}
