"use client";

import { useState } from "react";
import { Pencil, Wallet } from "lucide-react";
import api from "@/lib/api";
import { getErrorMessage } from "@/lib/utils";
import { setPaymentMethods, usePaymentMethods, type PaymentMethodOption } from "@/lib/payment-methods";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { FIELD } from "@/components/ui/form";
import { FORM_SHEET_BODY, FormSheet, SheetSwitch } from "@/components/movimientos/FormSheet";
import { SHEET_TEXT, SettingsRow, SheetButton } from "@/components/settings/SettingsParts";

/**
 * Los medios con los que cobra el negocio. Prendido = se ofrece al cobrar una
 * venta y en el cierre del día; apagado = no aparece, pero las ventas que ya
 * lo usaron lo conservan. Los 6 de siempre no se renombran ni se borran; los
 * propios se renombran. Siempre queda al menos uno prendido (el backend da 409).
 */
export function PaymentMethodsSection() {
  const { methods, active, loaded } = usePaymentMethods();
  const reaccionar = useReaccion();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newLabel, setNewLabel] = useState("");
  const [renaming, setRenaming] = useState<{ id: number; label: string } | null>(null);

  const replace = (m: PaymentMethodOption) => setPaymentMethods(methods.map(x => (x.id === m.id ? m : x)));

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(getErrorMessage(e, "No se pudo guardar. Probá de nuevo."));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (m: PaymentMethodOption) => run(async () => {
    const r = await api.patch<PaymentMethodOption>(`/payment-methods/${m.id}`, { is_active: !m.is_active });
    replace(r.data);
  });

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    void run(async () => {
      const r = await api.post<PaymentMethodOption>("/payment-methods", { label: newLabel.trim() });
      setPaymentMethods([...methods, r.data]);
      setNewLabel("");
      reaccionar("guardado", `${r.data.label} agregado`);
    });
  };

  const rename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renaming?.label.trim()) return;
    void run(async () => {
      const r = await api.patch<PaymentMethodOption>(`/payment-methods/${renaming.id}`, { label: renaming.label.trim() });
      replace(r.data);
      setRenaming(null);
    });
  };

  const hint = active.length === methods.length
    ? `${methods.length} medios, todos activos`
    : `${active.length} activos de ${methods.length}`;

  return (
    <>
      <SettingsRow icon={Wallet} title="Medios de pago" hint={hint} onClick={() => setOpen(true)} />
      {open && (
        <FormSheet title="Medios de pago" onClose={() => { setOpen(false); setRenaming(null); setError(null); }}>
          <div className={`${FORM_SHEET_BODY} !pb-4`}>
            <p className={`${SHEET_TEXT} px-1.5`}>
              Los que están prendidos aparecen al cobrar una venta y en el cierre del día. Apagar uno no cambia las ventas que ya lo usaron.
            </p>
            <div className="space-y-2" data-testid="payment-methods">
              {methods.map(m => (
                renaming?.id === m.id ? (
                  <form key={m.id} onSubmit={rename} className="flex items-center gap-2">
                    <input className={`${FIELD} !mt-0 flex-1`} autoFocus aria-label="Nuevo nombre" maxLength={40}
                      value={renaming.label} onChange={e => setRenaming({ id: m.id, label: e.target.value })} />
                    <SheetButton type="submit" disabled={busy} className="!w-auto shrink-0 px-5">Guardar</SheetButton>
                  </form>
                ) : (
                  <div key={m.id} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <SheetSwitch checked={m.is_active} disabled={busy || !loaded} title={m.label} onChange={() => void toggle(m)}>
                        {!m.is_default && <span className="block text-sm text-muted-foreground">Agregado por vos</span>}
                      </SheetSwitch>
                    </div>
                    {!m.is_default && (
                      <button type="button" aria-label={`Renombrar ${m.label}`} onClick={() => setRenaming({ id: m.id, label: m.label })}
                        className="w-11 h-11 shrink-0 rounded-full bg-ink/[0.07] text-foreground flex items-center justify-center">
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )
              ))}
            </div>
            <form onSubmit={add} className="flex items-center gap-2 pt-1">
              <input className={`${FIELD} !mt-0 flex-1`} placeholder="Otro medio (ej.: Cuenta DNI)" aria-label="Nuevo medio de pago"
                maxLength={40} value={newLabel} onChange={e => { setError(null); setNewLabel(e.target.value); }} />
              <SheetButton type="submit" disabled={busy || !newLabel.trim()} className="!w-auto shrink-0 px-5">Agregar</SheetButton>
            </form>
            {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
          </div>
        </FormSheet>
      )}
    </>
  );
}
