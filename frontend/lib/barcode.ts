"use client";

import { useEffect, useRef } from "react";

/**
 * Leer códigos de barras: con la cámara (`createDetector`) o con una pistola
 * lectora USB/Bluetooth (`useScannerKeys`), que para el navegador es un teclado
 * que escribe muy rápido y termina en Enter.
 */

export interface Detector {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<{ rawValue: string }[]>;
}

// Los de un envase (EAN/UPC), los que imprime un sistema de mostrador
// (Code 128/39, ITF) y el QR, para códigos propios.
const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"] as const;

type NativeDetectorClass = {
  new (opts: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
};

/**
 * El lector nativo cuando el navegador lo trae y entiende EAN-13 (Chrome de
 * Android, Chrome de Mac), y si no el de ZXing en WebAssembly (Safari de iPhone,
 * Firefox). Se importa recién al abrir la cámara: son ~1 MB que el resto de la
 * app no necesita.
 */
export async function createDetector(): Promise<Detector> {
  const Native = (globalThis as unknown as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (Native) {
    try {
      const supported = await Native.getSupportedFormats();
      const formats = FORMATS.filter(f => supported.includes(f));
      if (formats.includes("ean_13")) return new Native({ formats });
    } catch {
      // Algunos Chrome de escritorio lo declaran y fallan al usarlo: al de ZXing.
    }
  }
  const { BarcodeDetector, prepareZXingModule, ZXING_WASM_VERSION } = await import("barcode-detector/ponyfill");
  // Servido por la app (scripts/copy-zxing-wasm.mjs), no por jsDelivr.
  prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) =>
        path.endsWith(".wasm") ? `/vendor/zxing_reader-${ZXING_WASM_VERSION}.wasm` : prefix + path,
    },
  });
  return new BarcodeDetector({ formats: [...FORMATS] }) as unknown as Detector;
}

let sharedDetector: Promise<Detector> | null = null;

/**
 * Un solo lector por carga de la app. En el iPhone es el de WebAssembly: crearlo
 * en cada apertura del escáner (y el escáner se reabre después de cada ingreso)
 * acumulaba módulos en memoria hasta trabar la app.
 */
export function getDetector(): Promise<Detector> {
  sharedDetector ??= createDetector().catch(err => { sharedDetector = null; throw err; });
  return sharedDetector;
}

// ── La cámara ───────────────────────────────────────────────────────────────

const CAMERA_KEY = "tood:camera";
const BACK = /back|rear|trasera|environment|facing back/i;
// Los lentes que no son el principal. La cámara "doble" o "triple" del iPhone
// salta sola al ultra gran angular cuando el código está cerca: ése es el zoom
// que va y viene. Con el lente principal la imagen queda quieta.
const OTHER_LENS = /ultra|wide|gran angular|dual|doble|triple|tele/i;
const KEEP_MS = 3000;

let kept: { stream: MediaStream; timer: number } | null = null;

const live = (s: MediaStream) => s.getVideoTracks().some(t => t.readyState === "live");

async function mainBackCamera(): Promise<string | null> {
  try {
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "videoinput" && d.label);
    const back = cams.filter(d => BACK.test(d.label));
    return (back.find(d => !OTHER_LENS.test(d.label)) ?? null)?.deviceId ?? null;
  } catch {
    return null;
  }
}

/**
 * La cámara de atrás, con el lente principal. La que se cerró hace menos de
 * 3 s se reusa: al guardar un ingreso el escáner se vuelve a abrir, y apagar y
 * prender la cámara cada vez es lento y en el iPhone a veces la deja negra.
 */
export async function openCamera(): Promise<MediaStream> {
  if (kept && live(kept.stream)) {
    window.clearTimeout(kept.timer);
    const { stream } = kept;
    kept = null;
    return stream;
  }
  kept = null;
  const size = { width: { ideal: 1280 }, height: { ideal: 720 } };
  let saved: string | null = null;
  try { saved = localStorage.getItem(CAMERA_KEY); } catch { /* sin storage */ }
  if (saved) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: saved }, ...size }, audio: false });
    } catch (err) {
      // Otro dispositivo o la cámara ya no está: se elige de nuevo. Un permiso negado sí corta.
      if ((err as DOMException)?.name === "NotAllowedError") throw err;
    }
  }
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, ...size }, audio: false });
  // Recién con el permiso dado se ven los nombres de las cámaras.
  const main = await mainBackCamera();
  const current = stream.getVideoTracks()[0]?.getSettings().deviceId;
  if (main) {
    try { localStorage.setItem(CAMERA_KEY, main); } catch { /* sin storage */ }
  }
  if (!main || main === current) return stream;
  try {
    const better = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: main }, ...size }, audio: false });
    stream.getTracks().forEach(t => t.stop());
    return better;
  } catch {
    return stream;
  }
}

/** Suelta la cámara; queda prendida unos segundos por si se vuelve a abrir. */
export function releaseCamera(stream: MediaStream) {
  if (kept && kept.stream !== stream) {
    window.clearTimeout(kept.timer);
    kept.stream.getTracks().forEach(t => t.stop());
  }
  const timer = window.setTimeout(() => {
    stream.getTracks().forEach(t => t.stop());
    if (kept?.stream === stream) kept = null;
  }, KEEP_MS);
  kept = { stream, timer };
}

/**
 * Lo que se le pasa al lector: el centro del cuadro (donde está el recuadro),
 * achicado a 640 px de ancho. Leer el cuadro entero a 1280×720 en cada vuelta
 * ocupaba al iPhone y la pantalla respondía tarde.
 */
export function frameFor(video: HTMLVideoElement, canvas: HTMLCanvasElement): HTMLCanvasElement | null {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  const cw = Math.round(vw * 0.85), ch = Math.min(vh, Math.round(cw / 1.4));
  const sx = Math.round((vw - cw) / 2), sy = Math.round((vh - ch) / 2);
  const scale = Math.min(1, 640 / cw);
  canvas.width = Math.round(cw * scale);
  canvas.height = Math.round(ch * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, sx, sy, cw, ch, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Lo que tipeó la persona o leyó el lector, como lo guarda el backend. */
export function cleanCode(raw: string): string {
  return raw.replace(/\s+/g, "");
}

function isEditable(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
}

// Una pistola lectora escribe cada carácter a pocos ms del anterior; una
// persona, a más de 80. Con 4 caracteres ya no es casualidad.
const MAX_GAP_MS = 50;
const MIN_LENGTH = 4;

/**
 * Escucha una pistola lectora mientras `enabled`. Sólo cuando no hay un campo
 * con el foco: ahí lo leído cae en el campo, que es lo que la persona quiere
 * (el campo "Código" del producto, el de "Escribí el código" del escáner).
 */
export function useScannerKeys(enabled: boolean, onCode: (code: string) => void) {
  const cb = useRef(onCode);
  cb.current = onCode;
  useEffect(() => {
    if (!enabled) return;
    let buffer = "";
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(document.activeElement) || e.ctrlKey || e.metaKey || e.altKey) return;
      const now = e.timeStamp;
      if (e.key === "Enter") {
        if (buffer.length >= MIN_LENGTH && now - last <= MAX_GAP_MS * 2) {
          e.preventDefault();
          cb.current(buffer);
        }
        buffer = "";
        return;
      }
      if (e.key.length !== 1) return;
      buffer = now - last <= MAX_GAP_MS ? buffer + e.key : e.key;
      last = now;
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled]);
}

// ── Generar un código propio ────────────────────────────────────────────────
// Un EAN-13 que empieza con 2: GS1 reserva 20–29 para uso interno de un
// comercio, así que nunca choca con el código de un envase. Lo lee cualquier
// escáner (el de la app y una pistola lectora).

const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const EAN_G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const EAN_R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

export function ean13CheckDigit(first12: string): number {
  const sum = [...first12].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10;
}

/** Un EAN-13 nuevo de uso interno, que no esté en `taken`. */
export function generateEan13(taken: Iterable<string> = []): string {
  const used = new Set(taken);
  for (;;) {
    const digits = new Uint8Array(11);
    crypto.getRandomValues(digits);
    const first12 = "2" + Array.from(digits, d => String(d % 10)).join("");
    const code = first12 + ean13CheckDigit(first12);
    if (!used.has(code)) return code;
  }
}

/** Los 95 módulos de un EAN-13 ("1" = barra), para dibujarlo. */
export function ean13Modules(code: string): string {
  const d = [...code].map(Number);
  const parity = EAN_PARITY[d[0]];
  let out = "101";
  for (let i = 1; i <= 6; i++) out += (parity[i - 1] === "L" ? EAN_L : EAN_G)[d[i]];
  out += "01010";
  for (let i = 7; i <= 12; i++) out += EAN_R[d[i]];
  return out + "101";
}
