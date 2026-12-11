"use client";

import { useState } from "react";
import { Ban, Check, Plus, Search } from "lucide-react";
import { foldText } from "@/lib/utils";
import { FIELD } from "@/components/ui/form";
import { FormSheet } from "@/components/movimientos/FormSheet";
import type { Payee } from "./types";

/** A quién se le compró: uno que ya es proveedor, uno nuevo (se registra al finalizar) o nadie. */
export type PayeeChoice = { id: number; name: string } | { newName: string } | null;

export const payeeChoiceName = (c: PayeeChoice) => (c === null ? null : "id" in c ? c.name : c.newName);

/**
 * Elegir el proveedor de una compra: buscar entre los que ya están o escribir
 * uno nuevo ("Registrar «x»"), que se crea recién al finalizar. "Sin proveedor"
 * deja la compra sin nadie.
 */
export function PayeePicker({ payees, current, onPick, onClose }: {
  payees: Payee[];
  current: PayeeChoice;
  onPick: (c: PayeeChoice) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const term = foldText(query.trim());
  const shown = payees.filter(p => !term || foldText(p.name).includes(term));
  const exact = payees.find(p => foldText(p.name) === term);
  const currentName = payeeChoiceName(current);
  const row = "w-full min-h-[52px] py-2 flex items-center justify-between gap-3 text-left";

  return (
    <FormSheet stacked title="¿A quién le compraste?" onClose={onClose}>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 pb-3.5 space-y-2.5" data-testid="payee-picker">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input autoFocus className={`${FIELD} !mt-0 pl-10`} placeholder="Nombre del proveedor" aria-label="Nombre del proveedor"
            value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (exact) onPick({ id: exact.id, name: exact.name });
              else if (shown.length === 1 && term) onPick({ id: shown[0].id, name: shown[0].name });
              else if (term) onPick({ newName: query.trim() });
            }} />
        </div>
        {query.trim() && !exact && (
          <button type="button" onClick={() => onPick({ newName: query.trim() })}
            className="w-full min-h-[52px] px-3.5 flex items-center gap-2.5 rounded-[18px] bg-ink text-background text-left text-[15px] font-semibold">
            <Plus className="w-4 h-4 shrink-0" />
            <span className="truncate">Registrar «{query.trim()}»</span>
          </button>
        )}
        <div className="rounded-[22px] bg-white/70 border border-white/80 px-3.5 divide-y divide-ink/[0.08]">
          {!query.trim() && current && "newName" in current && (
            <button type="button" onClick={() => onPick(current)} className={row}>
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-semibold text-foreground">{current.newName}</span>
                <span className="block text-sm text-muted-foreground">Se registra al finalizar</span>
              </span>
              <Check className="w-4 h-4 shrink-0" aria-hidden />
            </button>
          )}
          {shown.slice(0, 40).map(p => (
            <button key={p.id} type="button" onClick={() => onPick({ id: p.id, name: p.name })} className={row}>
              <span className="min-w-0 truncate text-[15px] font-semibold text-foreground">{p.name}</span>
              {currentName === p.name && current && "id" in current && <Check className="w-4 h-4 shrink-0" aria-hidden />}
            </button>
          ))}
          <button type="button" onClick={() => onPick(null)} className={row}>
            <span className="flex items-center gap-2 text-[15px] font-semibold text-muted-foreground">
              <Ban className="w-4 h-4" aria-hidden /> Sin proveedor
            </span>
            {current === null && <Check className="w-4 h-4 shrink-0" aria-hidden />}
          </button>
        </div>
        {payees.length === 0 && !query.trim() && (
          <p className="px-1.5 text-sm text-muted-foreground">Todavía no tenés proveedores. Escribí el nombre y queda registrado al finalizar.</p>
        )}
      </div>
    </FormSheet>
  );
}
