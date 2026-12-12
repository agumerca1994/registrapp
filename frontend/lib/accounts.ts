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
import { GoogleAuthProvider, getRedirectResult, signInWithPopup, signInWithRedirect, signOut } from "firebase/auth";
import { authFor, persistenceReady, slotReady } from "./firebase";

export const MAX_ACCOUNTS = 3;
const SLOTS = ["default", "acc1", "acc2"] as const;
const LIST_KEY = "tood:accounts";
const ACTIVE_KEY = "tood:active-account";
// El lugar de la cuenta que se está agregando por redirección (ver addAccount).
const ADDING_KEY = "tood:adding-account";
// Lo que salió mal al volver de Google, para mostrarlo en "Tu cuenta".
const ADD_ERROR_KEY = "tood:add-account-error";

/** El aviso de un "Agregar cuenta" que volvió de Google sin agregar nada (se lee una vez). */
export function takeAddError(): string | null {
  try {
    const msg = localStorage.getItem(ADD_ERROR_KEY);
    if (msg) localStorage.removeItem(ADD_ERROR_KEY);
    return msg;
  } catch {
    return null;
  }
}

/** La app instalada (pantalla de inicio): ahí una ventana aparte no vuelve. */
function installedApp(): boolean {
  if (typeof window === "undefined") return false;
  const ios = (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return ios || window.matchMedia("(display-mode: standalone)").matches;
}

/** Un hogar o negocio de un correo (backend core/spaces.py). */
export interface SpaceInfo {
  tenantId: number;
  name: string;
  kind: "household" | "business";
  role: string;
  default: boolean;
}

export const MAX_SPACES = 3;
const SPACE_KEY = (slot: string) => `tood:space:${slot}`;

export interface SavedAccount {
  slot: string;
  uid: string;
  email: string | null;
  photo: string | null;
  /** El nombre de la cuenta de tood ("Casa Gómez", "Rotisería"), cuando ya existe. */
  tenantName?: string | null;
  kind?: "household" | "business" | null;
  /** Los espacios de ese correo, cuando ya se pidieron (GET /spaces). */
  spaces?: SpaceInfo[];
}

function read(): SavedAccount[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LIST_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter(a => a && SLOTS.includes(a.slot)) : [];
  } catch {
    return [];
  }
}

const CHANGE_EVENT = "tood:accounts";

function write(list: SavedAccount[]) {
  try { localStorage.setItem(LIST_KEY, JSON.stringify(list)); } catch { /* storage bloqueado */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Avisa cuando cambia lo anotado (una cuenta, sus espacios). Devuelve cómo dejar de escuchar. */
export function onAccountsChange(cb: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, cb);
  return () => window.removeEventListener(CHANGE_EVENT, cb);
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

/** El espacio elegido en ese lugar (id del tenant); null = el de siempre. */
export function activeSpace(slot: string = activeSlot()): number | null {
  try {
    const raw = localStorage.getItem(SPACE_KEY(slot));
    return raw && /^\d+$/.test(raw) ? Number(raw) : null;
  } catch {
    return null;
  }
}

export function setSpace(slot: string, tenantId: number | null) {
  try {
    if (tenantId == null) localStorage.removeItem(SPACE_KEY(slot));
    else localStorage.setItem(SPACE_KEY(slot), String(tenantId));
  } catch { /* storage bloqueado */ }
}

/** Suma a la lista un espacio recién creado o al que se sumó, antes de pasar a él. */
export function addSpace(slot: string, space: SpaceInfo) {
  const list = read();
  const acc = list.find(a => a.slot === slot);
  if (!acc?.spaces || acc.spaces.some(s => s.tenantId === space.tenantId)) return;
  acc.spaces = [...acc.spaces, space];
  write(list);
}

/** Anota los espacios de la cuenta de ese lugar. */
export function rememberSpaces(slot: string, spaces: SpaceInfo[]) {
  const list = read();
  const acc = list.find(a => a.slot === slot);
  if (!acc) return;
  acc.spaces = spaces;
  write(list);
}

interface SpaceRow { tenant_id: number; name: string; kind: string; role: string; default: boolean }

export function toSpaces(rows: SpaceRow[]): SpaceInfo[] {
  return rows.map(r => ({
    tenantId: r.tenant_id, name: r.name, kind: r.kind === "business" ? "business" : "household",
    role: r.role, default: r.default,
  }));
}

/**
 * Pide los espacios de cada cuenta abierta, cada una con su propio token, y
 * los anota. Así la lista muestra los de todos los correos.
 */
export async function refreshAllSpaces(): Promise<void> {
  const base = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
  await Promise.all(read().map(async acc => {
    const u = authFor(acc.slot).currentUser;
    if (!u) return;
    try {
      const res = await fetch(`${base}/spaces`, { headers: { Authorization: `Bearer ${await u.getIdToken()}` } });
      if (res.ok) rememberSpaces(acc.slot, toSpaces(await res.json()));
    } catch { /* sin red queda lo anotado */ }
  }));
}

/** Un hogar o negocio de la lista para elegir: una cuenta en uno de sus espacios. */
export interface Place {
  key: string;
  slot: string;
  uid: string;
  email: string | null;
  photo: string | null;
  tenantId: number | null;
  name: string | null;
  kind: "household" | "business" | null;
  current: boolean;
}

/** Cada cuenta del dispositivo, una vez por espacio. La actual primero. */
export function places(): Place[] {
  const slot = activeSlot();
  const out: Place[] = [];
  for (const acc of read()) {
    const chosen = activeSpace(acc.slot);
    const base = { slot: acc.slot, uid: acc.uid, email: acc.email, photo: acc.photo };
    if (acc.spaces?.length) {
      // Con un espacio elegido que la lista todavía no trae (recién creado), no
      // se marca otro como el actual: quedaba deshabilitado el que no era.
      for (const s of acc.spaces) {
        const isChosen = chosen != null ? s.tenantId === chosen : s.default;
        out.push({
          ...base, key: `${acc.slot}:${s.tenantId}`, tenantId: s.tenantId, name: s.name, kind: s.kind,
          current: acc.slot === slot && isChosen,
        });
      }
    } else {
      out.push({
        ...base, key: acc.slot, tenantId: null, name: acc.tenantName ?? null, kind: acc.kind ?? null,
        current: acc.slot === slot,
      });
    }
  }
  return out.sort((a, b) => Number(b.current) - Number(a.current));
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
  await persistenceReady.catch(() => {});
  await finishRedirectAdd();
  const list = read();
  const alive: SavedAccount[] = [];
  for (const acc of list) {
    const a = authFor(acc.slot);
    await slotReady(acc.slot).catch(() => {});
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
      if (target) {
        setActive(target.slot);
        const space = url.searchParams.get("espacio");
        if (space && /^\d+$/.test(space)) setSpace(target.slot, Number(space));
      }
      url.searchParams.delete("cuenta");
      url.searchParams.delete("espacio");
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
    spaces: prev?.spaces,
  });
  list.sort((x, y) => SLOTS.indexOf(x.slot as (typeof SLOTS)[number]) - SLOTS.indexOf(y.slot as (typeof SLOTS)[number]));
  write(list);
}

function freeSlot(): string | null {
  const used = new Set(read().map(a => a.slot));
  return SLOTS.find(s => !used.has(s) && !authFor(s).currentUser) ?? null;
}

export class AccountError extends Error {}

/** Sale de una cuenta (o de un espacio) y entra a otro: recarga en Inicio. */
export function switchTo(slot: string, tenantId?: number | null) {
  setActive(slot);
  if (tenantId !== undefined) setSpace(slot, tenantId);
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
  // En la app instalada (sobre todo en el iPhone) la ventana de Google se abre
  // aparte y no le puede devolver el resultado a la app: quedaba esperando
  // para siempre. Ahí se va a Google y se vuelve en la misma pantalla, y el
  // arranque (restoreAccounts → finishRedirectAdd) termina de agregarla.
  if (installedApp()) {
    try { localStorage.setItem(ADDING_KEY, slot); } catch { /* storage bloqueado */ }
    await signInWithRedirect(a, provider);
    return;
  }
  const { user } = await signInWithPopup(a, provider);
  await finishAdd(slot, user);
}

/** La vuelta de Google en la app instalada: agrega la cuenta que se eligió. */
async function finishRedirectAdd(): Promise<void> {
  let slot: string | null = null;
  try { slot = localStorage.getItem(ADDING_KEY); } catch { return; }
  if (!slot || !SLOTS.includes(slot as (typeof SLOTS)[number])) return;
  try { localStorage.removeItem(ADDING_KEY); } catch { /* storage bloqueado */ }
  const result = await getRedirectResult(authFor(slot)).catch(() => null);
  const user = result?.user ?? authFor(slot).currentUser;
  if (!user) {
    try { localStorage.setItem(ADD_ERROR_KEY, "No se agregó la cuenta. Probá de nuevo."); } catch { /* */ }
    return;
  }
  const dup = read().find(acc => acc.uid === user.uid && acc.slot !== slot);
  if (dup) {
    // Ya estaba en el dispositivo: se cierra la sesión repetida y se queda donde estaba.
    await signOut(authFor(slot)).catch(() => {});
    try {
      localStorage.setItem(ADD_ERROR_KEY, `${user.email ?? "Esa cuenta"} ya está en este dispositivo.`);
    } catch { /* storage bloqueado */ }
    return;
  }
  const prevSlot = activeSlot();
  await authFor(prevSlot).authStateReady();
  const prev = authFor(prevSlot).currentUser;
  if (prev && prevSlot !== slot && !read().some(acc => acc.uid === prev.uid)) rememberActive(prev, undefined, prevSlot);
  setActive(slot);
  setSpace(slot, null);
  rememberActive(user, undefined, slot);
  // Google vuelve a la pantalla desde la que se fue (Configuración); la cuenta
  // nueva arranca en Inicio, como al pasar de una cuenta a otra.
  if (window.location.pathname !== "/dashboard") window.location.replace("/dashboard");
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
  setSpace(slot, null);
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
  setSpace(slot, null);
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
  for (const s of SLOTS) {
    await signOut(authFor(s)).catch(() => {});
    setSpace(s, null);
  }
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
