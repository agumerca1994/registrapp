"use client";

import { useEffect, useRef } from "react";

/**
 * Leer códigos de barras: con la cámara (`createDetector`) o con una pistola
 * lectora USB/Bluetooth (`useScannerKeys`), que para el navegador es un teclado
 * que escribe muy rápido y termina en Enter.
 */

export interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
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
