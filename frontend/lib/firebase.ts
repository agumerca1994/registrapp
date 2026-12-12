import { initializeApp, getApps, getApp } from "firebase/app";
import {
  type Auth,
  browserLocalPersistence,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  signInWithEmailAndPassword,
} from "firebase/auth";

const useEmulator = process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === "true";

// Playwright/E2E only — the Auth Emulator never validates these against a
// real Google project, so no real Firebase credentials are needed to run
// tests. "demo-" is the emulator suite's convention for a project id that's
// guaranteed to never resolve to a real, billable Firebase project.
export const firebaseConfig = useEmulator
  ? {
      apiKey: "demo-api-key",
      authDomain: "demo-registrapp.firebaseapp.com",
      projectId: "demo-registrapp",
      storageBucket: "demo-registrapp.appspot.com",
      messagingSenderId: "000000000000",
      appId: "1:000000000000:web:0000000000000000000000",
    }
  : {
      apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY!,
      authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN!,
      projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID!,
      storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET!,
      messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID!,
      appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID!,
    };

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

/**
 * La sesión de cada cuenta guardada en el dispositivo (ver lib/accounts.ts).
 * "default" es la de siempre: quien ya tenía sesión no tiene que volver a
 * entrar. Las otras son apps de Firebase con nombre, y cada una guarda su
 * propia sesión.
 */
// Con el emulador, cuándo cada sesión con nombre ya pasó a localStorage (ver abajo).
const namedReady: Record<string, Promise<void>> = {};

/** Lista cuando la sesión de ese lugar ya se puede leer. */
export function slotReady(slot: string): Promise<void> {
  authFor(slot);
  return slot === "default" ? persistenceReady : (namedReady[slot] ?? Promise.resolve());
}

export function authFor(slot: string): Auth {
  if (slot === "default") return auth;
  const named = getApps().find(a => a.name === slot) ? getApp(slot) : initializeApp(firebaseConfig, slot);
  const a = getAuth(named);
  if (useEmulator && !(a as unknown as { _tood?: boolean })._tood) {
    (a as unknown as { _tood?: boolean })._tood = true;
    connectAuthEmulator(a, "http://127.0.0.1:9099", { disableWarnings: true });
    namedReady[slot] = setPersistence(a, browserLocalPersistence);
  }
  return a;
}

/**
 * Lista cuando la sesión guardada ya se puede leer. En producción, ya; con el
 * emulador, después de pasar la sesión a localStorage (abajo): leerla antes
 * daba "sin sesión" y la app saltaba un instante al login.
 */
export let persistenceReady: Promise<void> = Promise.resolve();

// Never set NEXT_PUBLIC_USE_FIREBASE_EMULATOR in a real deploy environment.
if (useEmulator) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });

  // Playwright's auth.setup.ts drives sign-in through this hook. Firebase's
  // default persistence is IndexedDB, which storageState() can't capture —
  // switching to localStorage here is what lets the saved session survive
  // into the fresh browser contexts each smoke test opens.
  if (typeof window !== "undefined") {
    (window as unknown as { __e2e: unknown }).__e2e = {
      auth,
      authFor,
      ready: (persistenceReady = setPersistence(auth, browserLocalPersistence)),
      createUserWithEmailAndPassword,
      signInWithEmailAndPassword,
    };
  }
}
