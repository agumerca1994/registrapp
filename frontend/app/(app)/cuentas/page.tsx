"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useAmountsHidden } from "@/contexts/PrivacyContext";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import { Fab } from "@/components/ui/fab";
import { CollapsibleSearch, FilterBar, FilterRow } from "@/components/ui/filters";
import { useNuevo } from "@/lib/nuevo";
import { isEmployee } from "@/lib/account";
import { foldText, formatARS } from "@/lib/utils";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import api from "@/lib/api";
import { EmptyState, SCREEN_TITLE } from "@/components/business/ui";
import { CustomerFormModal } from "@/components/business/CustomerFormModal";
import { CustomerSheet } from "@/components/business/CustomerSheet";
import { reloadCustomers, useCustomers, type Customer } from "@/lib/customers";

const money = (v: number | string) => formatARS(v).replace(/,00$/, "");

/**
 * Cuentas corrientes: lo que te deben los clientes (fiado o a pagar en una fecha).
 * Primero los que tienen algo vencido, después
 * los que deben, y al final los que están al día. Se cobra desde la ficha.
 */
export default function CuentasPage() {
  useAmountsHidden();
  const { appUser } = useAuth();
  const reaccionar = useReaccion();
  const { customers, loaded } = useCustomers();
  const [archived, setArchived] = useState<Customer[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [editing, setEditing] = useState<Customer | null>(null);
  useNuevo(() => setCreating(true), "nuevo");
  const canEdit = !isEmployee(appUser);
  // Siempre fresca al entrar: otro celular, el bot o el conector pueden haber
  // cargado una venta a cuenta o un cobro desde la última vez.
  useEffect(() => { void reloadCustomers(); }, []);
  // Desde el calendario: `?abrir=<id>` abre la ficha de ese cliente.
  useEffect(() => {
    const url = new URL(window.location.href);
    const id = Number(url.searchParams.get("abrir"));
    if (!id) return;
    setOpenId(id);
    url.searchParams.delete("abrir");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, []);

  const loadArchived = () => {
    api.get<Customer[]>("/customers?include_inactive=true")
      .then(r => setArchived(r.data.filter(c => !c.is_active)))
      .catch(() => {});
  };
  useEffect(loadArchived, [customers]);

  const term = foldText(search.trim());
  const rank = (c: Customer) => (Number(c.overdue) > 0 ? 0 : Number(c.balance) > 0 ? 1 : 2);
  const visible = customers
    .filter(c => !term || foldText(c.name).includes(term))
    .sort((a, b) => rank(a) - rank(b) || Number(b.balance) - Number(a.balance) || a.name.localeCompare(b.name, "es"));
  const owed = customers.reduce((s, c) => s + Math.max(0, Number(c.balance)), 0);
  const overdue = customers.reduce((s, c) => s + Number(c.overdue), 0);
  const open = [...customers, ...archived].find(c => c.id === openId) ?? null;

  return (
    <div className="space-y-3 md:space-y-5 md:pb-16">
      <div>
        <h1 className={SCREEN_TITLE}>Cuentas corrientes</h1>
        <p className="mt-0.5 text-[15px] leading-snug text-muted-foreground">
          {owed > 0
            ? <>Te deben <span className="font-semibold text-foreground tabular-nums" data-testid="customers-owed">{money(owed)}</span>{overdue > 0 && <>, <span className="text-destructive font-medium tabular-nums">{money(overdue)} vencido</span></>}.</>
            : "Lo que te llevan fiado o a cuenta, y lo que te van pagando."}
        </p>
      </div>

      {customers.length > 5 && (
        <FilterBar>
          <FilterRow>
            <CollapsibleSearch open={searchOpen} onOpen={() => setSearchOpen(true)}
              onClose={() => { setSearch(""); setSearchOpen(false); }}
              value={search} onChange={setSearch} placeholder="Buscar un cliente" />
          </FilterRow>
        </FilterBar>
      )}

      {!loaded ? (
        <div aria-busy="true">
          {[0, 1, 2].map(i => <div key={i} className="h-[64px] rounded-2xl bg-ink/[0.04] animate-pulse mb-1" />)}
          <span className="sr-only">Cargando la lista</span>
        </div>
      ) : customers.length === 0 ? (
        <EmptyState
          text="Todavía nadie te debe nada. Cuando alguien se lleve algo fiado, en Cobrar elegí «A cuenta» y escribí su nombre. También podés anotar un cliente acá."
          action="Anotar un cliente" onAction={() => setCreating(true)} />
      ) : visible.length === 0 ? (
        <EmptyState text={`Ningún cliente se llama «${search.trim()}».`} />
      ) : (
        <MotionList className="px-2">
          {visible.map(c => {
            const owes = Number(c.balance);
            const late = Number(c.overdue) > 0;
            const detail = late ? `${money(c.overdue)} vencido`
              : owes > 0 && c.next_due ? `Vence el ${format(parseISO(c.next_due), "d 'de' MMMM", { locale: es })}`
              : owes < 0 ? "Tiene a favor"
              : c.notes ?? (owes === 0 ? "Al día" : "");
            return (
              <button key={c.id} type="button" data-no-press onClick={() => setOpenId(c.id)} data-testid="customer-row"
                className="w-full min-h-[64px] flex items-center gap-3 border-b border-border last:border-b-0 py-2 text-left active:opacity-60 transition-opacity">
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold text-[15.5px] text-foreground truncate">{c.name}</span>
                  {detail && <span className={`block text-sm truncate ${late ? "text-destructive" : "text-muted-foreground"}`}>{detail}</span>}
                </span>
                {owes !== 0 && (
                  <span className={`shrink-0 font-medium text-base tabular-nums ${owes < 0 ? "text-emerald-700" : "text-foreground"}`}>
                    {money(Math.abs(owes))}
                  </span>
                )}
              </button>
            );
          })}
        </MotionList>
      )}

      {archived.length > 0 && (
        <MotionList className="px-2">
          <button onClick={() => setShowArchived(v => !v)} aria-expanded={showArchived}
            className="inline-flex items-center gap-1 min-h-[44px] text-[15px] font-medium text-muted-foreground">
            Archivados ({archived.length})
            <ChevronDown className={`w-4 h-4 transition-transform ${showArchived ? "rotate-180" : ""}`} />
          </button>
          {showArchived && archived.map(c => (
            <div key={c.id} className="min-h-[52px] flex items-center gap-3 border-b border-border last:border-b-0">
              <p className="text-[15px] text-muted-foreground truncate flex-1">{c.name}</p>
              <button onClick={() => setOpenId(c.id)} className="min-h-[44px] text-sm font-semibold text-[#3B2FB3] shrink-0">
                Ver o restaurar
              </button>
            </div>
          ))}
        </MotionList>
      )}

      <Fab label="Nuevo cliente" onClick={() => setCreating(true)} />

      {open && !editing && (
        <CustomerSheet customer={open} businessName={appUser?.tenant_name ?? null} canEdit={canEdit}
          onEdit={() => setEditing(open)} onClose={() => { setOpenId(null); loadArchived(); }} />
      )}
      {(creating || editing) && (
        <CustomerFormModal customer={editing ?? undefined}
          onSaved={c => { reaccionar("guardado", editing ? "Cambios guardados" : "Cliente agregado"); setCreating(false); setEditing(null); if (!editing) setOpenId(c.id); }}
          onClose={() => { setCreating(false); setEditing(null); }} />
      )}
    </div>
  );
}
