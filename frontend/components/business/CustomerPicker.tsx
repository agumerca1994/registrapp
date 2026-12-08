"use client";

import { useState } from "react";
import { Plus, Search } from "lucide-react";
import api from "@/lib/api";
import { foldText, formatARS, getErrorMessage } from "@/lib/utils";
import { upsertCustomer, useCustomers, type Customer } from "@/lib/customers";
import { FIELD } from "@/components/ui/form";
import { FormSheet } from "@/components/movimientos/FormSheet";

const money = (v: number | string) => formatARS(v).replace(/,00$/, "");

/**
 * Elegir a quién: buscar por nombre o crearlo en el mismo paso, sólo con el
 * nombre ("Crear «Juan»"). Nada que cargar antes: el teléfono y la lista se
 * ponen después en Cuentas corrientes, si hacen falta.
 */
export function CustomerPicker({ title = "¿A quién?", onPick, onClose }: {
  title?: string;
  onPick: (c: Customer) => void;
  onClose: () => void;
}) {
  const { customers, loaded } = useCustomers();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const term = foldText(query.trim());
  const shown = customers.filter(c => !term || foldText(c.name).includes(term));
  const exact = customers.some(c => foldText(c.name) === term);

  const create = async () => {
    if (creating || !query.trim()) return;
    setCreating(true);
    setError("");
    try {
      const { data } = await api.post<Customer>("/customers", { name: query.trim() });
      upsertCustomer(data);
      onPick(data);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo crear el cliente."));
      setCreating(false);
    }
  };

  return (
    <FormSheet stacked title={title} onClose={onClose}>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 pb-3.5 space-y-2.5" data-testid="customer-picker">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input autoFocus className={`${FIELD} !mt-0 pl-10`} placeholder="Nombre del cliente" aria-label="Nombre del cliente"
            value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (shown.length === 1 && term) onPick(shown[0]);
              else if (term && !exact) void create();
            }} />
        </div>
        {query.trim() && !exact && (
          <button type="button" onClick={create} disabled={creating}
            className="w-full min-h-[52px] px-3.5 flex items-center gap-2.5 rounded-[18px] bg-ink text-background text-left text-[15px] font-semibold disabled:opacity-50">
            <Plus className="w-4 h-4 shrink-0" />
            <span className="truncate">{creating ? "Creando…" : `Crear «${query.trim()}»`}</span>
          </button>
        )}
        {loaded && customers.length === 0 && !query.trim() && (
          <p className="px-1.5 text-sm text-muted-foreground">Todavía no tenés clientes. Escribí el nombre y se crea.</p>
        )}
        {shown.length > 0 && (
          <div className="rounded-[22px] bg-white/70 border border-white/80 px-3.5 divide-y divide-ink/[0.08]">
            {shown.slice(0, 40).map(c => {
              const owes = Number(c.balance);
              return (
                <button key={c.id} type="button" onClick={() => onPick(c)} data-testid="customer-option"
                  className="w-full min-h-[52px] py-2 flex items-center justify-between gap-3 text-left">
                  <span className="min-w-0 truncate text-[15px] font-semibold text-foreground">{c.name}</span>
                  {owes !== 0 && (
                    <span className={`shrink-0 text-sm tabular-nums ${Number(c.overdue) > 0 ? "text-destructive" : "text-muted-foreground"}`}>
                      {owes > 0 ? `Debe ${money(owes)}` : `A favor ${money(-owes)}`}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
        {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
      </div>
    </FormSheet>
  );
}
