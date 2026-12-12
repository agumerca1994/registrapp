"use client";

import { useState, useSyncExternalStore } from "react";
import { Check, ChevronDown, Home, Plus, Store } from "lucide-react";
import { features } from "@/lib/features";
import { MAX_SPACES, switchTo, type Place } from "@/lib/accounts";
import { FORM_SHEET_BODY, FormSheet } from "@/components/movimientos/FormSheet";
import { NewSpaceSheet } from "./NewSpaceSheet";
import { useMySpaces, usePlaces } from "./usePlaces";

// Abierto o no, fuera del componente: Inicio de un negocio cambia de pantalla
// apenas sabe si hubo ventas (la bienvenida), y con el estado adentro la lista
// que se abrió en ese momento se cerraba sola.
let sheetOpen = false;
const listeners = new Set<() => void>();
function setSheetOpen(v: boolean) {
  sheetOpen = v;
  listeners.forEach(l => l());
}
function useSheetOpen(): boolean {
  return useSyncExternalStore(
    cb => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => sheetOpen,
    () => false,
  );
}

/** "Negocio" u "Hogar", para la línea de la fecha en Inicio. */
export function kindLabel(kind: string | null | undefined): string {
  return kind === "business" ? "Negocio" : "Hogar";
}

/**
 * El nombre del espacio en Inicio, como un chip que abre la lista para pasar a
 * otro (lib/accounts.ts `places()`). Con un solo lugar y sin espacios para
 * crear, es el nombre a secas (o nada, si `hideAlone`).
 */
export function SpaceSwitcher({ name, hideAlone = false, className = "" }: {
  name: string;
  /** Sin nada para elegir, no se muestra (Inicio del hogar no tenía el nombre). */
  hideAlone?: boolean;
  className?: string;
}) {
  const list = usePlaces();
  const open = useSheetOpen();
  const switchable = features.multiAccount && (list.length > 1 || features.spaces);

  if (!switchable) {
    return hideAlone ? null : <span className={`block truncate ${className}`}>{name}</span>;
  }
  return (
    <>
      <button type="button" onClick={() => setSheetOpen(true)} aria-haspopup="dialog" aria-label={`${name}. Cambiar de espacio`}
        className={`inline-flex max-w-full items-center gap-1.5 h-10 pl-3.5 pr-2.5 rounded-full bg-white/15 border border-white/25 active:scale-[0.97] transition-transform duration-100 ${className}`}>
        <span className="truncate text-[19px] font-medium tracking-[-0.02em]">{name}</span>
        <ChevronDown className="w-[18px] h-[18px] shrink-0 opacity-90" aria-hidden="true" />
      </button>
      {open && <SwitchSheet list={list} onClose={() => setSheetOpen(false)} />}
    </>
  );
}

function SwitchSheet({ list, onClose }: { list: Place[]; onClose: () => void }) {
  const mine = useMySpaces();
  const [creating, setCreating] = useState(false);
  // Con más de un correo, cada fila dice de cuál es.
  const emails = new Set(list.map(p => p.email)).size > 1;
  const canCreate = features.spaces && (mine?.length ?? 1) < MAX_SPACES;

  if (creating) return <NewSpaceSheet onClose={onClose} />;
  return (
    <FormSheet title="Pasar a" onClose={onClose}>
      <div className={`${FORM_SHEET_BODY} !pb-4 space-y-2`}>
        {list.map(p => {
          const Icon = p.kind === "business" ? Store : Home;
          return (
            <button key={p.key} type="button" disabled={p.current}
              onClick={() => { onClose(); switchTo(p.slot, p.tenantId); }}
              className={`w-full text-left flex items-center gap-3 rounded-[22px] p-3 border transition-colors ${
                p.current ? "bg-white border-ink/15" : "bg-white/70 border-white/80 active:scale-[0.98] transition-transform duration-100"}`}>
              <span className="w-10 h-10 shrink-0 rounded-full bg-primary/10 text-primary flex items-center justify-center">
                <Icon className="w-5 h-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-[15.5px] leading-snug text-foreground truncate">
                  {p.name ?? "Sin cuenta de tood todavía"}
                </span>
                <span className="block text-sm leading-snug text-muted-foreground truncate">
                  {emails ? `${kindLabel(p.kind)} · ${p.email}` : kindLabel(p.kind)}
                </span>
              </span>
              {p.current && <Check className="w-5 h-5 shrink-0 text-primary" aria-label="Estás acá" />}
            </button>
          );
        })}
        {canCreate && (
          <button type="button" onClick={() => setCreating(true)}
            className="w-full text-left flex items-center gap-3 rounded-[22px] p-3 border border-dashed border-ink/20 active:scale-[0.98] transition-transform duration-100">
            <span className="w-10 h-10 shrink-0 rounded-full bg-ink/[0.06] flex items-center justify-center">
              <Plus className="w-5 h-5 text-foreground" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-[15.5px] leading-snug text-foreground">Crear otro espacio</span>
              <span className="block text-sm leading-snug text-muted-foreground">Un hogar o un negocio con este correo</span>
            </span>
          </button>
        )}
      </div>
    </FormSheet>
  );
}
