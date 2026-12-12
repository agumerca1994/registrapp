"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { features } from "@/lib/features";
import { activeSlot, savedAccounts, switchTo, type SavedAccount } from "@/lib/accounts";
import { GoogleAvatar } from "./GoogleAvatar";

/** "Negocio · Rotisería": qué es la cuenta y cómo se llama. */
export function accountLine(a: SavedAccount): string {
  if (!a.tenantName) return "Sin cuenta de tood todavía";
  return `${a.kind === "business" ? "Negocio" : "Hogar"} · ${a.tenantName}`;
}

/**
 * Las otras cuentas abiertas en el dispositivo, arriba de "Más", para pasar de
 * un toque (lib/accounts.ts). Con una sola cuenta no se muestra nada.
 */
export function AccountSwitchCards({ onSwitch }: { onSwitch?: () => void }) {
  const [others, setOthers] = useState<SavedAccount[]>([]);

  useEffect(() => {
    const list = savedAccounts();
    const current = activeSlot();
    setOthers(list.length > 1 ? list.filter(a => a.slot !== current) : []);
  }, []);

  if (!features.multiAccount || others.length === 0) return null;
  return (
    <div className="space-y-2 mb-2" data-testid="account-switch">
      {others.map(a => (
        <button key={a.slot} type="button"
          onClick={() => { onSwitch?.(); switchTo(a.slot); }}
          className="w-full text-left flex items-center gap-3 rounded-[22px] p-3 border bg-white/70 border-white/80 active:scale-[0.98] transition-transform duration-100">
          <GoogleAvatar photoURL={a.photo} className="w-10 h-10" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-[15px] leading-snug text-foreground truncate">{a.email}</span>
            <span className="block text-sm leading-snug text-muted-foreground truncate">{accountLine(a)}</span>
          </span>
          <ArrowLeftRight className="w-5 h-5 shrink-0 text-muted-foreground" aria-label="Pasar a esta cuenta" />
        </button>
      ))}
    </div>
  );
}
