"use client";

import { useEffect, useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";
import api from "@/lib/api";
import { getErrorMessage } from "@/lib/utils";
import { features } from "@/lib/features";
import { activeSlot, switchTo } from "@/lib/accounts";
import { isBusiness, roleLabel, terms } from "@/lib/account";
import type { AppUser } from "@/contexts/AuthContext";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import { Chip } from "@/components/ui/chip";
import { Button } from "@/components/ui/button";
import { FORM_SHEET_BODY, FormSheet } from "@/components/movimientos/FormSheet";
import { ConfirmInline, SHEET_BLOCK, SHEET_TEXT } from "@/components/settings/SettingsParts";

export interface Member {
  id: number;
  display_name: string | null;
  email: string;
  role: string;
  created_at: string;
}

export const memberCount = (n: number) => (n === 1 ? "sólo vos" : `${n} personas`);

export function buildHouseholdInviteMessage(name: string, code: string, appUrl: string, business = false): string {
  // El paso 3 nombra el botón tal como se ve en /onboarding, que cambia con
  // el alta de negocios abierta.
  const joinLabel = features.businessSignup ? "Unirme con un código" : "Unirme a un hogar";
  return [
    "¡Hola! " + name + " te invita a sumarte a su " + (business ? "negocio" : "hogar") + " en tood.",
    "",
    "Para unirte:",
    "1. Entrá a " + appUrl,
    "2. Iniciá sesión con Google",
    "3. Elegí la opción " + joinLabel,
    "4. Escribí el código: " + code,
  ].join(String.fromCharCode(10));
}

/**
 * Un espacio por dentro: su código para sumar gente y sus miembros. Sirve para
 * cualquiera de los espacios del correo (backend core/spaces.py): con
 * `tenantId`, los pedidos van con `X-Tood-Space` y se leen los de ése.
 */
export function SpaceSheet({ tenantId, current, canLeave, onLeave, onClose, onChanged }: {
  /** null = el espacio en el que se está, sin elegir. */
  tenantId: number | null;
  current: boolean;
  /** Salir sólo se ofrece con un único espacio: con varios, se elimina el espacio. */
  canLeave: boolean;
  onLeave: () => Promise<void>;
  onClose: () => void;
  /** Cambió quién está (para el contador de la fila). */
  onChanged?: (members: Member[]) => void;
}) {
  const reaccionar = useReaccion();
  const headers = tenantId != null ? { "X-Tood-Space": String(tenantId) } : undefined;
  const [me, setMe] = useState<AppUser | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [copied, setCopied] = useState(false);
  const [confirmKickId, setConfirmKickId] = useState<number | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const business = isBusiness(me);
  const employee = business && me?.role === "employee";
  const t = terms(me);

  const load = async () => {
    setState("loading");
    try {
      const { data } = await api.get<AppUser>("/auth/me", { headers });
      setMe(data);
      // Un empleado no ve el organigrama (el backend se lo niega con 403).
      if (!(isBusiness(data) && data.role === "employee")) {
        const r = await api.get<Member[]>("/auth/members", { headers });
        setMembers(r.data);
        onChanged?.(r.data);
      }
      setState("ok");
    } catch {
      setState("error");
    }
  };
  useEffect(() => { void load(); }, [tenantId]);  // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const setRole = (memberId: number, role: "member" | "employee") => run(async () => {
    await api.patch(`/auth/members/${memberId}/role`, { role }, { headers });
    reaccionar("guardado", role === "member" ? "Ahora es socio" : "Ahora es empleado");
    await load();
  });

  const kick = (memberId: number) => run(async () => {
    await api.delete("/auth/members/" + memberId, { headers });
    setConfirmKickId(null);
    reaccionar("borrado", `Salió del ${t.space}`);
    await load();
  });

  const code = me?.tenant_code ?? String(me?.tenant_id ?? "");
  const copy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const shareByWhatsApp = () => {
    const name = me?.display_name || me?.email || "Alguien";
    const appUrl = typeof window !== "undefined" ? window.location.origin : "";
    window.open("https://wa.me/?text=" + encodeURIComponent(buildHouseholdInviteMessage(name, code, appUrl, business)), "_blank");
  };

  return (
    <FormSheet title={me?.tenant_name || t.YourSpace} onClose={onClose}>
      <div className={`${FORM_SHEET_BODY} !pb-4`}>
        {state === "loading" && !me && <p className={`${SHEET_TEXT} px-1.5 py-2`}>Cargando…</p>}
        {state === "error" && (
          <div className="px-1.5 py-2">
            <p className={SHEET_TEXT}>No se pudo cargar.</p>
            <button type="button" onClick={load} className="min-h-[44px] text-[15px] font-semibold text-foreground underline underline-offset-2">Reintentar</button>
          </div>
        )}
        {me && (
          <>
            <div className="flex items-center gap-2 px-1.5">
              <Chip tone="neutral">{business ? "Negocio" : "Hogar"}</Chip>
              <Chip tone="neutral">{roleLabel(me, me.role)}</Chip>
              {current && <span className="ml-auto text-sm font-semibold text-primary">Estás acá</span>}
            </div>

            {employee ? (
              <p className={`${SHEET_TEXT} px-1.5`}>
                Estás como empleado: cargás ventas y stock. El código y la gente los maneja el dueño.
              </p>
            ) : (
              <>
                <p className={`${SHEET_TEXT} px-1.5`}>
                  {business
                    ? "Quien se suma con este código entra como empleado: carga ventas y stock, sin ver los números del negocio. Desde acá lo podés hacer socio."
                    : "Sumá miembros a tu hogar compartiendo este código."}
                </p>
                <div className={SHEET_BLOCK}>
                  <p className="text-xs text-[#4A4658]">{t.spaceCode}</p>
                  <p className="mt-0.5 font-marca text-[26px] text-[#3B2FB3] tracking-[0.12em]">{code}</p>
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <Button variant="outline" onClick={copy} className="h-11">
                      {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {copied ? "Copiado" : "Copiar"}
                    </Button>
                    <Button variant="outline" onClick={shareByWhatsApp} className="h-11">
                      <MessageCircle className="w-4 h-4" />
                      WhatsApp
                    </Button>
                  </div>
                </div>

                <div>
                  <h4 className="px-1.5 text-[15px] font-medium text-[#4A4658]">Miembros</h4>
                  <MotionList className="divide-y divide-ink/[0.08]">
                    {members.map(m => {
                      const canChangeRole = business && me.role === "admin" && m.role !== "admin";
                      const canKick = me.role === "admin" && m.id !== me.id;
                      const leave = canLeave && current && m.id === me.id && members.length > 1;
                      return (
                        <div key={m.id} className="px-1.5 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="min-w-0 flex-1">
                              {/* `truncate`: un mail largo como nombre no corta en espacios y se
                                  metía debajo de lo de la derecha. */}
                              <p className="text-[15px] font-semibold text-foreground truncate">
                                {m.display_name || m.email}
                                {m.id === me.id && <span className="ml-1.5 font-normal text-[#4A4658]">(vos)</span>}
                              </p>
                              {m.display_name && <p className="text-sm text-[#4A4658] truncate">{m.email}</p>}
                            </div>
                            <Chip tone="neutral" className="shrink-0">{roleLabel(me, m.role)}</Chip>
                          </div>
                          {(canChangeRole || canKick || leave) && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-4 -mb-1.5">
                              {canChangeRole && (
                                <button type="button" onClick={() => setRole(m.id, m.role === "employee" ? "member" : "employee")} disabled={busy}
                                  className="min-h-[44px] text-sm font-semibold text-[#3B2FB3] disabled:opacity-50">
                                  {m.role === "employee" ? "Hacer socio" : "Pasar a empleado"}
                                </button>
                              )}
                              {canKick && confirmKickId !== m.id && (
                                <button type="button" onClick={() => setConfirmKickId(m.id)}
                                  className="min-h-[44px] text-sm font-semibold text-destructive">
                                  {`Eliminar del ${t.space}`}
                                </button>
                              )}
                              {leave && !confirmLeave && (
                                <button type="button" onClick={() => setConfirmLeave(true)}
                                  className="min-h-[44px] text-sm font-semibold text-destructive">
                                  Salir
                                </button>
                              )}
                            </div>
                          )}
                          {canKick && confirmKickId === m.id && (
                            <div className="mt-2 mb-1">
                              <ConfirmInline question={`¿Sacar a ${m.display_name || m.email} del ${t.space}?`} confirmLabel="Sí, sacar"
                                busy={busy} onConfirm={() => kick(m.id)} onCancel={() => setConfirmKickId(null)} />
                            </div>
                          )}
                          {leave && confirmLeave && (
                            <div className="mt-2 mb-1">
                              <ConfirmInline question={`¿Salir de ${t.yourSpace}?`} confirmLabel="Sí, salir"
                                busy={busy} onConfirm={() => run(onLeave)} onCancel={() => setConfirmLeave(false)} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </MotionList>
                </div>
              </>
            )}

            {!current && tenantId != null && (
              <button type="button" onClick={() => switchTo(activeSlot(), tenantId)}
                className="w-full h-[52px] rounded-full bg-ink text-background font-semibold text-[15.5px] active:scale-[0.98] transition-transform duration-100">
                Pasar a {me.tenant_name || "este espacio"}
              </button>
            )}
          </>
        )}
        {error && <p role="alert" className="text-sm text-rose-800 bg-rose-50 rounded-xl px-3 py-2">{error}</p>}
      </div>
    </FormSheet>
  );
}
