"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { User, onAuthStateChanged, signInWithPopup } from "firebase/auth";
import { disablePush } from "@/lib/push";
import { googleProvider } from "@/lib/firebase";
import {
  activeAuth, activeSlot, activeSpace, rememberActive, rememberSpaces, restoreAccounts, setSpace, signOutActive,
  signOutAll, toSpaces,
} from "@/lib/accounts";
import { features } from "@/lib/features";
import api from "@/lib/api";

interface AuthContextType {
  firebaseUser: User | null;
  appUser: AppUser | null;
  loading: boolean;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  /** Sale de todas las cuentas del dispositivo (ver lib/accounts.ts). */
  logoutAll: () => Promise<void>;
  refreshUser: () => Promise<AppUser | null>;
  clearUser: () => void;
}

export interface AppUser {
  id: number;
  firebase_uid: string;
  tenant_id: number;
  tenant_code: string | null;
  tenant_name: string | null;
  // "household" | "business". Ver lib/account.ts: ahí se decide qué ve cada uno.
  tenant_kind?: "household" | "business" | null;
  email: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  alias: string | null;
  discoverable: boolean;
  whatsapp_notifications: boolean;
  whatsapp_phone: string | null;
  whatsapp_gate_pending: boolean;
  // En pausa (ver components/account/PausedScreen.tsx): el layout muestra esa pantalla en vez de la app.
  paused_at?: string | null;
  // "employee" sólo en un negocio: ve Ventas, Productos y su perfil (lib/account.ts).
  role: "admin" | "member" | "employee" | string;
}

const AuthContext = createContext<AuthContextType | null>(null);

/**
 * /auth/me en el espacio elegido. Si ese espacio ya no es de esta persona (lo
 * eliminó, la sacaron), vuelve al de siempre en vez de mandarla al alta.
 */
async function fetchMe(slot: string) {
  try {
    return (await api.get("/auth/me")).data;
  } catch (err) {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (features.spaces && activeSpace(slot) != null && (status === 401 || status === 404)) {
      setSpace(slot, null);
      return (await api.get("/auth/me")).data;
    }
    throw err;
  }
}

/** Anota los espacios del correo activo, para la lista de "Tu cuenta" y "Más". */
async function loadSpaces(slot: string) {
  if (!features.spaces) return;
  try {
    const { data } = await api.get("/spaces");
    rememberSpaces(slot, toSpaces(data));
  } catch { /* la lista queda con lo que ya sabía */ }
}

async function claimPendingInvite() {
  const token = localStorage.getItem("pendingInviteToken");
  if (!token) return;
  try {
    await api.post(`/shared-expenses/invite/${token}/claim`);
  } catch {
    // Already claimed or expired — ignore
  }
  localStorage.removeItem("pendingInviteToken");
}

// El link que el bot de WhatsApp le manda a quien todavía no tiene cuenta
// (`/login?wa=…`, ver backend services/wa_signup.py). Se guarda al llegar,
// porque entre el link y la cuenta hay un login y quizás el alta, y se canjea
// apenas existe la cuenta: vincula el número y el bot carga lo que se mandó.
// No se saca de la URL a propósito: desde el navegador interno de WhatsApp el
// login no funciona, y "Abrir en el navegador" tiene que llevarse el token.
const WA_SIGNUP_KEY = "pendingWaSignup";

function stashWaSignup() {
  try {
    const token = new URLSearchParams(window.location.search).get("wa");
    if (token) localStorage.setItem(WA_SIGNUP_KEY, token);
  } catch {
    // Sin storage no hay cómo recordarlo: el número se vincula a mano.
  }
}

/** true si vinculó el número (hay que volver a pedir el usuario). */
async function claimPendingWaSignup(): Promise<boolean> {
  let token: string | null = null;
  try { token = localStorage.getItem(WA_SIGNUP_KEY); } catch { return false; }
  if (!token) return false;
  try {
    await api.post("/auth/wa-signup/claim", { token });
    localStorage.removeItem(WA_SIGNUP_KEY);
    return true;
  } catch (err: unknown) {
    // Un link usado, vencido o de un número ajeno no se reintenta; un corte
    // de red sí, en el próximo arranque.
    if ((err as { response?: unknown })?.response) localStorage.removeItem(WA_SIGNUP_KEY);
    return false;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    stashWaSignup();
    let unsub = () => {};
    let cancelled = false;
    // Primero se sabe en qué cuenta se está: si la activa cerró su sesión,
    // restoreAccounts pasa a otra que siga abierta.
    void restoreAccounts().catch(() => {}).then(() => {
      if (cancelled) return;
      // El lugar se fija acá: si mientras tanto se agrega otra cuenta, lo que
      // llegue tarde de ésta no se anota en el lugar de la nueva.
      const slot = activeSlot();
      unsub = onAuthStateChanged(activeAuth(), async (user) => {
      setFirebaseUser(user);
      if (user) {
        try {
          let data = await fetchMe(slot);
          // Una cuenta que ya existía y entró por el link del bot.
          if (await claimPendingWaSignup()) ({ data } = await api.get("/auth/me"));
          setAppUser(data);
          rememberActive(user, { tenantName: data?.tenant_name, kind: data?.tenant_kind }, slot);
          void loadSpaces(slot);
        } catch {
          setAppUser(null);
          rememberActive(user, undefined, slot);
        }
      } else {
        setAppUser(null);
      }
      setLoading(false);
      });
    });
    return () => { cancelled = true; unsub(); };
  }, []);

  const loginWithGoogle = async () => {
    await signInWithPopup(activeAuth(), googleProvider);
  };

  const refreshUser = async (): Promise<AppUser | null> => {
    try {
      let { data } = await api.get("/auth/me");
      // After registration/join, claim any pending invite link stored in localStorage
      await claimPendingInvite();
      // Recién creada desde el link del bot: el número queda vinculado y el
      // paso obligatorio de WhatsApp del alta ya no hace falta.
      if (await claimPendingWaSignup()) ({ data } = await api.get("/auth/me"));
      setAppUser(data);
      const u = activeAuth().currentUser;
      if (u) {
        rememberActive(u, { tenantName: data?.tenant_name, kind: data?.tenant_kind });
        void loadSpaces(activeSlot());
      }
      return data;
    } catch {
      setAppUser(null);
      return null;
    }
  };

  const clearUser = () => { setAppUser(null); };

  const logout = async () => {
    // Antes del signOut, que necesita el token para llamar al backend: el que
    // use este navegador después no tiene por qué recibir los avisos del
    // anterior. Si falla, el backend igual lo va a limpiar cuando FCM le diga
    // que ese token ya no existe.
    await disablePush().catch(() => {});
    // Con otra cuenta abierta en el dispositivo, pasa a esa (y recarga).
    if (await signOutActive()) return;
    setAppUser(null);
  };

  const logoutAll = async () => {
    await disablePush({ allAccounts: true }).catch(() => {});
    await signOutAll();
    setAppUser(null);
  };

  return (
    <AuthContext.Provider value={{ firebaseUser, appUser, loading, loginWithGoogle, logout, logoutAll, refreshUser, clearUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth debe usarse dentro de AuthProvider");
  return ctx;
}