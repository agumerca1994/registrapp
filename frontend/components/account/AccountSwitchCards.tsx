"use client";

import { useEffect, useState } from "react";
import { features } from "@/lib/features";
import { places, switchTo, type Place } from "@/lib/accounts";
import { GoogleAvatar } from "./GoogleAvatar";

/** "Negocio · Rotisería": qué es la cuenta y cómo se llama. */
export function accountLine(a: Pick<Place, "name" | "kind">): string {
  if (!a.name) return "Sin cuenta de tood todavía";
  return `${a.kind === "business" ? "Negocio" : "Hogar"} · ${a.name}`;
}

/**
 * Las otras cuentas abiertas en el dispositivo, y los otros espacios de cada
 * correo, arriba de "Más", para pasar de un toque (lib/accounts.ts). Con una
 * sola no se muestra nada.
 */
export function AccountSwitchCards({ onSwitch }: { onSwitch?: () => void }) {
  const [others, setOthers] = useState<Place[]>([]);

  useEffect(() => {
    setOthers(places().filter(p => !p.current));
  }, []);

  if (!features.multiAccount || others.length === 0) return null;
  return (
    <div className="space-y-2 mb-2" data-testid="account-switch">
      {others.map(a => (
        <button key={a.key} type="button" aria-label={`Pasar a ${a.name ?? a.email ?? "esta cuenta"}`}
          onClick={() => { onSwitch?.(); switchTo(a.slot, a.tenantId); }}
          className="w-full text-left flex items-center gap-3 rounded-[22px] p-3 border bg-white/70 border-white/80 active:scale-[0.98] transition-transform duration-100">
          <GoogleAvatar photoURL={a.photo} className="w-10 h-10" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-[15px] leading-snug text-foreground truncate">{a.email}</span>
            <span className="block text-sm leading-snug text-muted-foreground truncate">{accountLine(a)}</span>
          </span>
          <span className="shrink-0 text-sm font-semibold text-primary">Ir a</span>
        </button>
      ))}
    </div>
  );
}
