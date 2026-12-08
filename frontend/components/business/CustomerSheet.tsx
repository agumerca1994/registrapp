"use client";

import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { Archive, MessageCircle, X } from "lucide-react";
import api from "@/lib/api";
import { formatARS, getErrorMessage, parseAmount } from "@/lib/utils";
import { useAmountsHidden } from "@/contexts/PrivacyContext";
import { FormSheet, AmountField } from "@/components/movimientos/FormSheet";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { MotionList } from "@/components/ui/motion-list";
import { usePaymentMethods } from "@/lib/payment-methods";
import { businessToday } from "@/lib/sales";
import { reloadCustomers, upsertCustomer, waLink, type AccountEntry, type Customer } from "@/lib/customers";

const money = (v: number | string) => formatARS(v).replace(/,00$/, "");
const day = (iso: string) => format(parseISO(iso), "d 'de' MMMM", { locale: es });

/** El texto que se le manda al cliente: lo que debe y desde cuándo, sin vueltas. */
export function balanceMessage(c: Customer, business: string | null): string {
  const owes = Number(c.balance);
  const from = business ? ` en ${business}` : "";
  const due = c.next_due ? ` Vence el ${day(c.next_due)}.` : "";
  return `Hola ${c.name.split(" ")[0]}! Te paso tu cuenta${from}: debés ${money(owes)}.${due} Gracias!`;
}

/**
 * La ficha de un cliente: cuánto debe, qué se llevó y qué pagó, y cobrarle.
 * Un pago entra en el ingreso del día en que se cobra, igual que una venta.
 */
export function CustomerSheet({ customer, businessName, canEdit, onEdit, onClose }: {
  customer: Customer;
  businessName: string | null;
  canEdit: boolean;
  onEdit: () => void;
  onClose: () => void;
}) {
  useAmountsHidden();
  const { active, labelOf } = usePaymentMethods();
  const [c, setC] = useState(customer);
  const [entries, setEntries] = useState<AccountEntry[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [charging, setCharging] = useState(false);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Borrar un pago pregunta ahí mismo: el primer toque arma, el segundo borra.
  const [confirmId, setConfirmId] = useState<number | null>(null);

  useEffect(() => { setC(customer); }, [customer]);

  const load = async () => {
    setLoadError(false);
    try {
      const { data } = await api.get<{ customer: Customer; entries: AccountEntry[] }>(`/customers/${customer.id}/account`);
      setC(data.customer);
      upsertCustomer(data.customer);
      setEntries(data.entries);
    } catch {
      setLoadError(true);
    }
  };
  useEffect(() => { void load(); }, [customer.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const owes = Number(c.balance);
  const overdue = Number(c.overdue);

  const startCharge = () => {
    setAmount(owes > 0 ? owes.toLocaleString("es-AR", { maximumFractionDigits: 2 }) : "");
    setMethod(active[0]?.key ?? "efectivo");
    setRef(crypto.randomUUID());
    setError("");
    setCharging(true);
  };

  const charge = async () => {
    const value = parseAmount(amount);
    if (!value || value <= 0) { setError("Poné cuánto te pagó."); return; }
    setBusy(true);
    setError("");
    try {
      await api.post(`/customers/${c.id}/payments`, { amount: value, method, client_ref: ref, pay_date: businessToday() });
      setCharging(false);
      await load();
      void reloadCustomers();
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar el pago. Probá de nuevo."));
    } finally {
      setBusy(false);
    }
  };

  const removePayment = async (id: number) => {
    setError("");
    try {
      await api.delete(`/customers/payments/${id}`);
      await load();
      void reloadCustomers();
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo borrar el pago."));
    }
  };

  const archive = async () => {
    setError("");
    try {
      const { data } = await api.patch<Customer>(`/customers/${c.id}`, { is_active: !c.is_active });
      upsertCustomer(data);
      void reloadCustomers();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo archivar."));
    }
  };

  const message = balanceMessage(c, businessName);
  const copy = async () => {
    try { await navigator.clipboard.writeText(message); setError(""); } catch { /* sin portapapeles */ }
  };

  return (
    <FormSheet title={c.name} onClose={onClose}>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 pb-3.5 space-y-3" data-testid="customer-sheet">
        <div className="rounded-[22px] bg-white/70 border border-white/80 px-4 py-3">
          <p className="text-sm text-[#4A4658]">{owes > 0 ? "Te debe" : owes < 0 ? "Tiene a favor" : "Cuenta"}</p>
          <p className="tabular-nums text-[34px] font-medium leading-tight tracking-[-0.03em] text-foreground" data-testid="customer-balance">
            {owes === 0 ? "Al día" : money(Math.abs(owes))}
          </p>
          {overdue > 0 && <p className="text-sm font-medium text-destructive">{money(overdue)} ya vencido</p>}
          {owes > 0 && c.next_due && overdue <= 0 && (
            <p className="text-sm text-muted-foreground">Vence el <span className="font-marca italic text-[#3B2FB3]">{day(c.next_due)}</span></p>
          )}
        </div>

        {!charging ? (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={startCharge} disabled={!c.is_active}
              className="h-12 rounded-full bg-ink text-background font-semibold text-[15px] disabled:opacity-50 active:scale-[0.98] transition-transform duration-100">
              Cobrar
            </button>
            {/* Al día, lo que sigue es archivarlo: queda a mano, no al fondo de la hoja. */}
            {owes === 0 && canEdit && c.is_active && (
              <button type="button" onClick={archive} data-testid="customer-archive"
                className="h-12 rounded-full bg-white border border-border inline-flex items-center justify-center gap-1.5 font-semibold text-[15px] text-foreground">
                <Archive className="w-4 h-4" /> Archivar
              </button>
            )}
            {owes > 0 && (c.phone ? (
              <a href={waLink(c.phone, message)} target="_blank" rel="noopener noreferrer"
                className="h-12 rounded-full bg-white border border-border inline-flex items-center justify-center gap-1.5 font-semibold text-[15px] text-foreground">
                <MessageCircle className="w-4 h-4" /> Mandarle el saldo
              </a>
            ) : (
              <button type="button" onClick={copy} title="Copia el mensaje para pegarlo en un chat"
                className="h-12 rounded-full bg-white border border-border font-semibold text-[15px] text-foreground">
                Copiar el saldo
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-2.5" data-testid="customer-charge">
            <AmountField label="¿Cuánto te pagó?" currency="ARS" autoFocus value={amount} onChange={e => setAmount(e.target.value)} />
            {active.length > 1 && (
              <ChoiceChips wrap ariaLabel="Medio de pago" value={method} onChange={setMethod}
                options={active.map(m => ({ value: m.key, label: m.label }))} />
            )}
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setCharging(false)}
                className="h-12 rounded-full bg-white border border-border font-semibold text-[15px] text-foreground">
                Volver
              </button>
              <button type="button" onClick={charge} disabled={busy}
                className="h-12 rounded-full bg-ink text-background font-semibold text-[15px] disabled:opacity-50">
                {busy ? "Guardando…" : "Guardar el pago"}
              </button>
            </div>
          </div>
        )}

        {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}

        {loadError ? (
          <p className="px-1.5 text-sm text-muted-foreground">No se pudo cargar la cuenta. <button type="button" onClick={load} className="font-semibold text-[#3B2FB3]">Probar de nuevo</button></p>
        ) : entries === null ? (
          <div className="h-24 rounded-[22px] bg-ink/[0.04] animate-pulse" aria-busy="true" />
        ) : entries.length === 0 ? (
          <p className="px-1.5 text-sm text-muted-foreground">Todavía no se llevó nada a cuenta.</p>
        ) : (
          <div>
            <p className="px-1.5 pb-1 text-sm font-medium text-[#4A4658]">Movimientos</p>
            <MotionList className="rounded-[22px] bg-white/70 border border-white/80 px-3.5 divide-y divide-ink/[0.08]">
              {entries.map(e => (
                <div key={`${e.kind}-${e.id}`} className="min-h-[56px] py-2 flex items-center gap-3" data-testid="account-entry">
                  <div className="flex-1 min-w-0">
                    <p className="text-[15px] font-semibold text-foreground truncate">
                      {e.kind === "venta" ? "Se llevó a cuenta" : `Pagó${e.method ? `, ${labelOf(e.method).toLowerCase()}` : ""}`}
                    </p>
                    <p className="text-sm text-muted-foreground truncate">
                      <span className="font-marca italic">{day(e.entry_date)}</span>
                      {e.kind === "venta" && e.due_date && `, vence el ${day(e.due_date)}`}
                    </p>
                  </div>
                  <span className={`shrink-0 tabular-nums font-medium ${e.kind === "pago" ? "text-emerald-700" : "text-foreground"}`}>
                    {e.kind === "pago" ? "−" : ""}{money(e.amount)}
                  </span>
                  {e.kind === "pago" && (confirmId === e.id ? (
                    <button type="button" onClick={() => { setConfirmId(null); void removePayment(e.id); }}
                      className="shrink-0 min-h-[40px] px-2 font-semibold text-sm text-destructive">
                      Borrar
                    </button>
                  ) : (
                    <button type="button" onClick={() => setConfirmId(e.id)} aria-label="Borrar este pago" title="Borrar este pago"
                      className="shrink-0 -mr-2 w-10 h-10 inline-flex items-center justify-center rounded-full text-muted-foreground active:bg-ink/[0.06]">
                      <X className="w-4 h-4" />
                    </button>
                  ))}
                </div>
              ))}
            </MotionList>
          </div>
        )}

        {(c.notes || canEdit) && (
          <div className="flex items-center justify-between gap-3 px-1.5">
            {canEdit ? (
              <button type="button" onClick={onEdit} className="min-h-[44px] font-semibold text-[15px] text-[#3B2FB3]">Editar</button>
            ) : <span />}
            {canEdit && !c.is_active && (
              <button type="button" onClick={archive} className="min-h-[44px] font-semibold text-[15px] text-muted-foreground">
                Restaurar
              </button>
            )}
            {canEdit && c.is_active && owes !== 0 && (
              <span className="text-sm text-muted-foreground text-right">Se archiva cuando queda al día</span>
            )}
          </div>
        )}
        {c.notes && <p className="px-1.5 text-sm text-muted-foreground">{c.notes}</p>}
      </div>
    </FormSheet>
  );
}
