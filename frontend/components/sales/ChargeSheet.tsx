"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { formatARS } from "@/lib/utils";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { FIELD, FieldLabel } from "@/components/ui/form";
import { FormSheet } from "@/components/movimientos/FormSheet";
import type { PaymentMethodOption } from "@/lib/payment-methods";
import type { PaymentMethod, SaleDraft } from "@/lib/sales";

/**
 * "¿Cómo te pagaron?": lo que abre Cobrar. Un toque en un medio guarda la venta;
 * "Dividir el pago" pide los dos medios y cuánto fue por el segundo.
 *
 * Se ofrecen los medios activos del negocio (Configuración → Medios de pago).
 * Editando, el que tenía la venta aparece marcado aunque esté apagado: si no,
 * guardar la obligaría a cambiarlo.
 */
export function ChargeSheet({ total, methods, current, saving, error, onCharge, onClose }: {
  total: number;
  methods: PaymentMethodOption[];
  /** Editando: el medio (y el segundo) que ya tenía la venta. */
  current?: Pick<SaleDraft, "method" | "split">;
  saving: boolean;
  error: string | null;
  onCharge: (patch: Pick<SaleDraft, "method" | "split">) => void;
  onClose: () => void;
}) {
  const [splitting, setSplitting] = useState(!!current?.split);
  const first0 = current?.method ?? methods[0]?.key ?? "efectivo";
  const [first, setFirst] = useState<PaymentMethod>(first0);
  const [second, setSecond] = useState<PaymentMethod>(
    current?.split?.method ?? methods.find(m => m.key !== first0)?.key ?? "",
  );
  const [amount, setAmount] = useState(current?.split?.amount ?? "");

  const options = methods.map(m => ({ value: m.key, label: m.label }));
  const big = (key: string) =>
    `relative min-h-[64px] rounded-[20px] border px-3 py-2 text-[16px] font-semibold text-center leading-tight active:scale-[0.97] transition-transform duration-100 disabled:opacity-50 ${
      current?.method === key && !current.split ? "bg-ink text-background border-ink" : "bg-card text-foreground border-border"
    }`;

  return (
    <FormSheet stacked title="¿Cómo te pagaron?" onClose={onClose}>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 pb-3.5 space-y-3">
        <p className="px-1.5 tabular-nums text-[34px] font-medium leading-tight tracking-[-0.03em] text-foreground">
          {formatARS(total).replace(/,00$/, "")}
        </p>

        {!splitting ? (
          <>
            <div className="grid grid-cols-2 gap-2" data-testid="charge-methods">
              {methods.map(m => (
                <button key={m.key} type="button" disabled={saving} className={big(m.key)}
                  onClick={() => onCharge({ method: m.key, split: null })}>
                  {current?.method === m.key && !current.split && <Check className="absolute top-2 right-2.5 w-4 h-4" aria-hidden />}
                  {m.label}
                </button>
              ))}
            </div>
            {methods.length > 1 && (
              <button type="button" onClick={() => setSplitting(true)}
                className="min-h-[44px] px-1.5 text-[15px] font-semibold text-[#3B2FB3]">
                Dividir el pago
              </button>
            )}
          </>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <FieldLabel>Primer medio</FieldLabel>
              <ChoiceChips ariaLabel="Primer medio de pago" value={first} wrap options={options}
                onChange={m => { setFirst(m); if (m === second) setSecond(methods.find(x => x.key !== m)?.key ?? ""); }} />
            </div>
            <div className="space-y-1.5">
              <FieldLabel>Segundo medio</FieldLabel>
              <ChoiceChips ariaLabel="Segundo medio de pago" value={second} wrap
                options={options.filter(o => o.value !== first)} onChange={setSecond} />
              <input type="text" inputMode="decimal" pattern="[0-9.,]*" className={FIELD}
                aria-label="Monto del segundo medio" placeholder="Cuánto por este medio"
                value={amount} onChange={e => setAmount(e.target.value)} />
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setSplitting(false)}
                className="h-[52px] px-4 rounded-full font-semibold text-[15px] text-foreground">
                Un solo medio
              </button>
              <button type="button" disabled={saving}
                onClick={() => onCharge({ method: first, split: { method: second, amount } })}
                className="flex-1 h-[52px] rounded-full bg-ink text-background font-semibold text-[15.5px] disabled:opacity-50 active:scale-[0.98] transition-transform duration-100">
                {saving ? "Guardando…" : "Cobrar"}
              </button>
            </div>
          </div>
        )}
        {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
      </div>
    </FormSheet>
  );
}
