/**
 * Varias cuentas en el mismo dispositivo, cada una con su sesión de Google, y
 * se pasa de una a otra sin volver a entrar (como los perfiles de Chrome).
 *
 * Cada cuenta ocupa un "lugar" (`slot`): "default" es la sesión de siempre y
 * "acc1" / "acc2" son apps de Firebase con nombre (`authFor`), que guardan su
 * sesión por separado. Lo que la app sabe de cada una (mail, nombre, la cuenta
 * de tood) se guarda acá para mostrar la lista sin pedirle nada al backend.
 *
 * Cambiar de cuenta recarga la app entera: así no queda en memoria nada de la
 * otra (clientes, medios de pago, listas de compras, resúmenes).
 */
import type { Auth, User } from "firebase/auth";
import { GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";
import { authFor } from "./firebase";

export const MAX_ACCOUNTS = 3;
const SLOTS = ["default", "acc1", "acc2"] as const;
const LIST_KEY = "tood:accounts";
const ACTIVE_KEY = "tood:active-account";

export interface SavedAccount {
  slot: string;
  uid: string;
  email: string | null;
  photo: string | null;
  /** El nombre de la cuenta de tood ("Casa Gómez", "Rotisería"), cuando ya existe. */
  tenantName?: string | null;
  kind?: "household" | "business" | null;
}

function read(): SavedAccount[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LIST_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter(a => a && SLOTS.includes(a.slot)) : [];
  } catch {
    return [];
  }
}

function write(list: SavedAccount[]) {
  try { localStorage.setItem(LIST_KEY, JSON.stringify(list)); } catch { /* storage bloqueado */ }
}

export function savedAccounts(): SavedAccount[] {
  return read();
}

export function activeSlot(): string {
  try {
    const s = localStorage.getItem(ACTIVE_KEY);
    if (s && SLOTS.includes(s as (typeof SLOTS)[number])) return s;
  } catch { /* storage bloqueado */ }
  return "default";
}

function setActive(slot: string) {
  try { localStorage.setItem(ACTIVE_KEY, slot); } catch { /* storage bloqueado */ }
}

/** Los usuarios con sesión abierta en este dispositivo (la activa primero). */
export function openAccounts(): User[] {
  const users: User[] = [];
  const active = authFor(activeSlot()).currentUser;
  if (active) users.push(active);
  for (const acc of read()) {
    const u = authFor(acc.slot).currentUser;
    if (u && !users.some(x => x.uid === u.uid)) users.push(u);
  }
  return users;
}

/** La sesión de la cuenta en la que se está. La usa api.ts para el token. */
export function activeAuth(): Auth {
  return authFor(activeSlot());
}

/**
 * Al arrancar: espera la sesión de cada lugar guardado, saca los que se
 * cerraron y, si el activo quedó sin sesión, pasa al primero que tenga.
 */
export async function restoreAccounts(): Promise<void> {
  const list = read();
  const alive: SavedAccount[] = [];
  for (const acc of list) {
    const a = authFor(acc.slot);
    await a.authStateReady();
    if (a.currentUser && a.currentUser.uid === acc.uid) alive.push(acc);
  }
  write(alive);
  // Un aviso de otra cuenta abierta en este celular trae `?cuenta=<uid>`
  // (backend services/push.py): al tocarlo, la app abre en esa cuenta.
  try {
    const url = new URL(window.location.href);
    const uid = url.searchParams.get("cuenta");
    if (uid) {
      const target = alive.find(a => a.uid === uid);
      if (target) setActive(target.slot);
      url.searchParams.delete("cuenta");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  } catch { /* sin URL no hay nada que leer */ }
  const active = activeSlot();
  const activeUser = authFor(active).currentUser;
  if (!activeUser) {
    const next = alive.find(a => authFor(a.slot).currentUser);
    if (next) setActive(next.slot);
  }
}

/** Anota (o actualiza) la cuenta del lugar activo con lo que se sabe de ella. */
export function rememberActive(
  user: User, info?: { tenantName?: string | null; kind?: SavedAccount["kind"] }, slot: string = activeSlot(),
) {
  // Una respuesta que llega tarde, de una sesión que ya no es la de ese lugar, no se anota.
  if (authFor(slot).currentUser?.uid !== user.uid) return;
  const list = read().filter(a => a.slot !== slot && a.uid !== user.uid);
  const prev = read().find(a => a.slot === slot && a.uid === user.uid);
  list.push({
    slot, uid: user.uid, email: user.email, photo: user.photoURL,
    tenantName: info?.tenantName ?? prev?.tenantName ?? null,
    kind: info?.kind ?? prev?.kind ?? null,
  });
  list.sort((x, y) => SLOTS.indexOf(x.slot as (typeof SLOTS)[number]) - SLOTS.indexOf(y.slot as (typeof SLOTS)[number]));
  write(list);
}

function freeSlot(): string | null {
  const used = new Set(read().map(a => a.slot));
  return SLOTS.find(s => !used.has(s) && !authFor(s).currentUser) ?? null;
}

export class AccountError extends Error {}

/** Sale de una cuenta y entra a otra: recarga en Inicio. */
export function switchTo(slot: string) {
  setActive(slot);
  window.location.href = "/dashboard";
}

/**
 * "Agregar cuenta": abre el login de Google en un lugar libre, pidiendo elegir
 * la cuenta (si no, Google entra solo con la que ya tiene abierta). Una cuenta
 * que ya está en el dispositivo no se agrega dos veces.
 */
export async function addAccount(): Promise<void> {
  if (read().length >= MAX_ACCOUNTS) throw new AccountError(`Podés tener hasta ${MAX_ACCOUNTS} cuentas en este dispositivo.`);
  const slot = freeSlot();
  if (!slot) throw new AccountError(`Podés tener hasta ${MAX_ACCOUNTS} cuentas en este dispositivo.`);
  const a = authFor(slot);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const { user } = await signInWithPopup(a, provider);
  await finishAdd(slot, user);
}

/** Lo que sigue al login de una cuenta nueva (también lo usan los E2E). */
export async function finishAdd(slot: string, user: User): Promise<void> {
  const dup = read().find(acc => acc.uid === user.uid && acc.slot !== slot);
  if (dup) {
    await signOut(authFor(slot));
    throw new AccountError(`${user.email ?? "Esa cuenta"} ya está en este dispositivo.`);
  }
  // La cuenta en la que se estaba queda en la lista aunque la app todavía no
  // la haya anotado (se anota cuando responde /auth/me).
  const prevSlot = activeSlot();
  await authFor(prevSlot).authStateReady();
  const prev = authFor(prevSlot).currentUser;
  if (prev && prevSlot !== slot && !read().some(acc => acc.uid === prev.uid)) rememberActive(prev, undefined, prevSlot);
  setActive(slot);
  rememberActive(user, undefined, slot);
  window.location.href = "/dashboard";
}

/**
 * Cierra la sesión de la cuenta en la que se está y pasa a otra, si hay. true
 * si quedó otra cuenta (la app ya está recargando).
 */
export async function signOutActive(): Promise<boolean> {
  const slot = activeSlot();
  await signOut(authFor(slot)).catch(() => {});
  write(read().filter(a => a.slot !== slot));
  const next = read().find(a => authFor(a.slot).currentUser);
  if (next) {
    switchTo(next.slot);
    return true;
  }
  setActive("default");
  return false;
}

/** "Cerrar todas": sale de todas las cuentas del dispositivo. */
export async function signOutAll(): Promise<void> {
  for (const s of SLOTS) await signOut(authFor(s)).catch(() => {});
  write([]);
  setActive("default");
}

// Los E2E entran con mail y contraseña contra el emulador: no hay ventana de Google.
if (typeof window !== "undefined" && process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === "true") {
  const w = window as unknown as { __e2eAccounts?: unknown };
  w.__e2eAccounts = {
    async add(email: string, password: string) {
      const { signInWithEmailAndPassword } = await import("firebase/auth");
      const slot = freeSlot();
      if (!slot) throw new AccountError("sin lugar");
      const { user } = await signInWithEmailAndPassword(authFor(slot), email, password);
      await finishAdd(slot, user);
    },
  };
}
