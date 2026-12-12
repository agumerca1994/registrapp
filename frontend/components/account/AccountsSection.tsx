"use client";

import { useEffect, useState } from "react";
import { Check, Plus } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import {
  AccountError, MAX_ACCOUNTS, activeSlot, addAccount, savedAccounts, switchTo, type SavedAccount,
} from "@/lib/accounts";
import { GoogleAvatar } from "./GoogleAvatar";

function accountLine(a: SavedAccount): string {
  if (!a.tenantName) return "Sin cuenta de tood todavía";
  return `${a.kind === "business" ? "Negocio" : "Hogar"} · ${a.tenantName}`;
}

/**
 * "Tu cuenta" con varias cuentas en el dispositivo (lib/accounts.ts): la
 * actual arriba, las otras para tocar y pasar, "Agregar cuenta" y cerrar la
 * sesión de esta o de todas.
 */
export function AccountsSection() {
  const { logout, logoutAll } = useAuth();
  const [list, setList] = useState<SavedAccount[]>([]);
  const [current, setCurrent] = useState("default");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setList(savedAccounts());
    setCurrent(activeSlot());
  }, []);

  const me = list.find(a => a.slot === current);
  const others = list.filter(a => a.slot !== current);

  const add = async () => {
    setError(null);
    setBusy(true);
    try {
      await addAccount();
    } catch (err) {
      setBusy(false);
      const code = (err as { code?: string }).code;
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return;
      setError(err instanceof AccountError ? err.message : "No pudimos agregar la cuenta. Probá de nuevo.");
    }
  };

  return (
    <div data-testid="accounts">
      {me && (
        <div className="flex items-center gap-3 min-h-[64px] py-2.5 border-b border-border">
          <GoogleAvatar photoURL={me.photo} className="w-10 h-10" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-[15.5px] leading-snug text-foreground truncate">{me.email}</span>
            <span className="block text-sm leading-snug text-muted-foreground truncate">{accountLine(me)}</span>
          </span>
          <Check className="w-5 h-5 shrink-0 text-primary" aria-label="Estás en esta cuenta" />
        </div>
      )}
      {others.map(a => (
        <button key={a.slot} type="button" onClick={() => switchTo(a.slot)}
          className="w-full text-left flex items-center gap-3 min-h-[64px] py-2.5 border-b border-border">
          <GoogleAvatar photoURL={a.photo} className="w-10 h-10" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-[15.5px] leading-snug text-foreground truncate">{a.email}</span>
            <span className="block text-sm leading-snug text-muted-foreground truncate">{accountLine(a)}</span>
          </span>
          <span className="shrink-0 text-sm font-semibold text-primary">Pasar</span>
        </button>
      ))}
      {list.length < MAX_ACCOUNTS && (
        <button type="button" onClick={add} disabled={busy}
          className="w-full text-left flex items-center gap-3 min-h-[60px] py-2.5 border-b border-border disabled:opacity-50">
          <span className="w-10 h-10 rounded-full bg-ink/[0.06] flex items-center justify-center shrink-0">
            <Plus className="w-5 h-5 text-foreground" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-[15.5px] leading-snug text-foreground">
              {busy ? "Un momento…" : "Agregar cuenta"}
            </span>
            <span className="block text-sm leading-snug text-muted-foreground">Iniciá sesión con otro correo y creá una cuenta</span>
          </span>
        </button>
      )}
      {error && <p role="alert" className="py-2 text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2 py-3">
        <button type="button" onClick={logout}
          className="min-h-[44px] px-4 rounded-full bg-ink/[0.06] font-semibold text-sm text-foreground active:scale-[0.97] transition-transform duration-100">
          {others.length ? "Cerrar sesión de esta cuenta" : "Cerrar sesión"}
        </button>
        {others.length > 0 && (
          <button type="button" onClick={logoutAll}
            className="min-h-[44px] px-4 rounded-full bg-ink/[0.06] font-semibold text-sm text-foreground active:scale-[0.97] transition-transform duration-100">
            Cerrar todas
          </button>
        )}
      </div>
    </div>
  );
}
