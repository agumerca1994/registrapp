"use client";

import { useState } from "react";
import { Home, Plus, Store } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { MAX_SPACES, type SpaceInfo } from "@/lib/accounts";
import { roleLabel } from "@/lib/account";
import { NewSpaceSheet } from "./NewSpaceSheet";
import { SpaceSheet, type Member } from "./SpaceSheet";
import { kindLabel } from "./SpaceSwitcher";
import { useMySpaces } from "./usePlaces";

/**
 * "Tus espacios" en Configuración: una tarjeta por hogar o negocio de este
 * correo (backend core/spaces.py). Cada una abre su código y su gente; abajo,
 * crear otro o sumarse con un código.
 */
export function SpacesSection({ currentHint, onLeave, onMembers }: {
  /** "3 personas" del espacio en el que se está. */
  currentHint?: string;
  onLeave: () => Promise<void>;
  onMembers: (members: Member[]) => void;
}) {
  const { appUser } = useAuth();
  const mine = useMySpaces();
  const [open, setOpen] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  // Mientras no llegó la lista, el espacio actual solo.
  const spaces: SpaceInfo[] = mine?.length ? mine : appUser ? [{
    tenantId: appUser.tenant_id, name: appUser.tenant_name || "", role: appUser.role, default: true,
    kind: appUser.tenant_kind === "business" ? "business" : "household",
  }] : [];

  return (
    <div className="mt-1.5 space-y-2" data-testid="spaces">
      {spaces.map(s => {
        const current = s.tenantId === appUser?.tenant_id;
        const Icon = s.kind === "business" ? Store : Home;
        const hint = [kindLabel(s.kind),
          current && currentHint ? currentHint : roleLabel({ tenant_kind: s.kind, role: s.role } as never, s.role)]
          .filter(Boolean).join(" · ");
        return (
          <button key={s.tenantId} type="button" onClick={() => setOpen(s.tenantId)}
            aria-label={`${s.name}, ${hint}${current ? ", estás acá" : ""}`}
            className={`w-full text-left flex items-center gap-3 rounded-[22px] p-3.5 bg-card border active:scale-[0.99] transition-transform duration-100 ${
              current ? "border-ink/20" : "border-border"}`}>
            <span className="w-11 h-11 shrink-0 rounded-full bg-primary/10 text-primary flex items-center justify-center">
              <Icon className="w-5 h-5" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-[16px] leading-snug text-foreground truncate">{s.name || "Sin nombre"}</span>
              <span className="block text-sm leading-snug text-muted-foreground truncate">{hint}</span>
            </span>
            {current && (
              <span className="shrink-0 rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-[#3B2FB3]">Estás acá</span>
            )}
          </button>
        );
      })}
      {spaces.length < MAX_SPACES && (
        <button type="button" onClick={() => setCreating(true)}
          className="w-full text-left flex items-center gap-3 rounded-[22px] p-3.5 border border-dashed border-ink/20 active:scale-[0.99] transition-transform duration-100">
          <span className="w-11 h-11 shrink-0 rounded-full bg-ink/[0.06] flex items-center justify-center">
            <Plus className="w-5 h-5 text-foreground" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-[16px] leading-snug text-foreground">Crear otro espacio</span>
            <span className="block text-sm leading-snug text-muted-foreground">Un hogar o un negocio, o sumarte con un código</span>
          </span>
        </button>
      )}

      {open != null && (
        <SpaceSheet tenantId={open} current={open === appUser?.tenant_id} canLeave={spaces.length <= 1}
          onLeave={onLeave} onClose={() => setOpen(null)}
          onChanged={open === appUser?.tenant_id ? onMembers : undefined} />
      )}
      {creating && <NewSpaceSheet onClose={() => setCreating(false)} />}
    </div>
  );
}
