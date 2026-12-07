"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Sparkles, X } from "lucide-react";
import { OverlayLayer, useOverlay } from "@/lib/overlay";
import { cleanCode, createDetector, useScannerKeys, type Detector } from "@/lib/barcode";
import { Ean13 } from "@/components/business/Ean13";

export interface ScanResult {
  tone: "ok" | "warn";
  text: string;
}

type Status = "starting" | "running" | "denied" | "nocamera" | "insecure" | "error";

const STATUS_TEXT: Record<Exclude<Status, "starting" | "running">, string> = {
  denied: "La app no tiene permiso para usar la cámara. Habilitalo en los ajustes del navegador para este sitio, o escribí el código abajo.",
  nocamera: "No encontramos una cámara en este dispositivo. Escribí el código abajo, o usá un lector de códigos.",
  insecure: "La cámara sólo funciona con la app abierta en su dirección segura (https). Escribí el código abajo.",
  error: "No pudimos abrir la cámara. Cerrá y probá de nuevo, o escribí el código abajo.",
};

// El mismo código leído dos veces seguidas es la cámara que lo sigue viendo,
// no una segunda unidad: para sumar otra se aleja y se vuelve a acercar.
const SAME_CODE_MS = 2000;
// Después de una lectura, un respiro: da tiempo a ver lo que pasó.
const PAUSE_MS = 700;

function beep(ctx: AudioContext | null) {
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 1760;
    gain.gain.value = 0.05;
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.07);
  } catch {
    // Sin sonido no pasa nada: el aviso de abajo dice lo mismo.
  }
}

/**
 * La cámara a pantalla completa para leer códigos de barras o QR.
 *
 * Sigue leyendo hasta que se cierra: quien lo abre decide qué hacer con cada
 * código (`onCode`) y si lo cierra. Lo que devuelve se muestra abajo, en verde
 * si salió bien y en ámbar si no, así se puede escanear de corrido sin mirar
 * otra cosa. Sin cámara (permiso negado, compu sin cámara) queda el campo para
 * escribirlo, que también es donde escribe una pistola lectora.
 *
 * Con `onGenerate` (al ponerle código a un producto) aparece "Generar": arma un
 * código propio, lo muestra en el recuadro en vez de la cámara y "Listo" lo usa.
 *
 * Va como hermano de la hoja que lo abre, nunca adentro (`stacked`): el
 * `backdrop-filter` de la hoja ubicaría este `fixed` contra ella.
 */
export function BarcodeScanner({ title, hint, onCode, onClose, onGenerate, stacked = false, initialFeedback, skipCode }: {
  title: string;
  hint?: string;
  onCode: (code: string) => ScanResult | void;
  onClose: () => void;
  stacked?: boolean;
  /** Lo que se muestra al abrir, como lo último que se cargó al volver a escanear. */
  initialFeedback?: ScanResult;
  /** El código que se acaba de cargar: si el envase sigue enfrente de la
   *  cámara no se vuelve a leer hasta que sale de cuadro. */
  skipCode?: string;
  /** Arma un código nuevo para el producto (ver `generateEan13`). */
  onGenerate?: () => string;
}) {
  const layer = useOverlay(true, stacked);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>("starting");
  // `at` cambia en cada lectura, así el aviso vuelve a entrar aunque diga lo mismo.
  const [feedback, setFeedback] = useState<(ScanResult & { at: number }) | null>(
    initialFeedback ? { ...initialFeedback, at: 0 } : null,
  );
  const [typed, setTyped] = useState("");
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const last = useRef<{ code: string; at: number }>({ code: skipCode ?? "", at: skipCode ? Date.now() : 0 });
  const paused = useRef(false);
  // Con un código generado en pantalla la cámara deja de leer: si no, leería
  // lo que tenga enfrente y pisaría al generado.
  const [generated, setGenerated] = useState<string | null>(null);
  const generatedRef = useRef<string | null>(null);
  generatedRef.current = generated;
  const audio = useRef<AudioContext | null>(null);

  const handle = (raw: string, fromCamera: boolean) => {
    const code = cleanCode(raw);
    if (!code) return;
    const now = Date.now();
    // Lo tipeado no cuenta: buscar otro código a mano con el envase todavía
    // enfrente no puede hacer que la cámara lo sume de nuevo.
    if (fromCamera) {
      if (code === last.current.code && now - last.current.at < SAME_CODE_MS) {
        last.current.at = now;
        return;
      }
      last.current = { code, at: now };
    }
    paused.current = true;
    window.setTimeout(() => { paused.current = false; }, PAUSE_MS);
    const result = onCodeRef.current(code);
    if (!result) return;
    setFeedback({ ...result, at: now });
    if (result.tone === "ok") {
      beep(audio.current);
      navigator.vibrate?.(40);
    } else {
      navigator.vibrate?.([30, 60, 30]);
    }
  };

  useScannerKeys(true, code => handle(code, false));

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    // Se abre con un toque, así que el navegador deja crear el sonido.
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        audio.current = new Ctx();
        audio.current.resume().catch(() => {});
      }
    } catch { /* sin sonido */ }

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus(window.isSecureContext ? "nocamera" : "insecure");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch (err) {
        const name = (err as DOMException)?.name;
        setStatus(name === "NotAllowedError" || name === "SecurityError" ? "denied"
          : name === "NotFoundError" || name === "OverconstrainedError" ? "nocamera" : "error");
        return;
      }
      if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => {});
      let detector: Detector;
      try {
        detector = await createDetector();
      } catch {
        if (!stopped) setStatus("error");
        return;
      }
      if (stopped) return;
      setStatus("running");
      const tick = async () => {
        if (stopped) return;
        if (!paused.current && !generatedRef.current && video.readyState >= 2) {
          try {
            const found = await detector.detect(video);
            if (!stopped && found[0]?.rawValue) handle(found[0].rawValue, true);
          } catch {
            // Un cuadro que no se pudo leer: el siguiente.
          }
        }
        timer = window.setTimeout(tick, 120);
      };
      tick();
    })();

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach(t => t.stop());
      audio.current?.close().catch(() => {});
      audio.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submitTyped = (e: React.FormEvent) => {
    e.preventDefault();
    const code = typed;
    setTyped("");
    handle(code, false);
  };

  const failed = status !== "starting" && status !== "running";

  if (typeof document === "undefined") return null;
  return createPortal(
    <OverlayLayer.Provider value={layer}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className="fixed inset-0 z-[80] bg-[#141220] text-white flex flex-col animate-fade-in">
        <video ref={videoRef} playsInline muted autoPlay aria-hidden="true"
          className={`absolute inset-0 w-full h-full object-cover ${status === "running" ? "opacity-100" : "opacity-0"} transition-opacity duration-300`} />

        <div className="relative z-10 flex items-start justify-between gap-3 px-4 pb-3 bg-gradient-to-b from-black/60 to-transparent"
          style={{ paddingTop: "calc(0.875rem + env(safe-area-inset-top))" }}>
          <div className="min-w-0">
            <h2 className="text-[22px] font-medium tracking-[-0.03em]">{title}</h2>
            {hint && <p className="mt-0.5 text-sm leading-snug text-white/80">{hint}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar"
            className="w-11 h-11 shrink-0 rounded-full bg-white/15 border border-white/25 backdrop-blur-lg flex items-center justify-center active:scale-[0.95] transition-transform duration-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* La sombra del recuadro oscurece todo alrededor: encabezado y pie van
            arriba (z-10) para que no queden lavados. */}
        <div className="relative flex-1 flex items-center justify-center px-6">
          {generated ? (
            <div className="w-[min(82vw,380px)] rounded-[28px] bg-white p-5 shadow-flota animate-fade-in" data-testid="generated-code">
              <Ean13 code={generated} className="w-full h-auto" />
            </div>
          ) : failed ? (
            <p role="alert" className="max-w-[340px] rounded-3xl bg-white/[0.09] border border-white/20 px-5 py-4 text-[15px] leading-snug text-white/90">
              {STATUS_TEXT[status]}
            </p>
          ) : (
            // El recuadro oscurece lo de afuera: dice dónde poner el código.
            <div aria-hidden="true"
              className="w-[min(82vw,380px)] aspect-[1.7] rounded-[28px] border-2 border-white/90 shadow-[0_0_0_100vmax_rgba(10,8,20,0.45)]">
              {status === "starting" && (
                <p className="h-full flex items-center justify-center text-sm text-white/80">Abriendo la cámara…</p>
              )}
            </div>
          )}
        </div>

        <div className="relative z-10 px-4 pt-6 bg-gradient-to-t from-black/70 to-transparent space-y-3"
          style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}>
          <div aria-live="polite" className="min-h-[48px] flex justify-center">
            {feedback && (
              <p key={feedback.at}
                className={`max-w-full rounded-full px-4 py-2.5 text-[15px] font-semibold leading-snug animate-fade-in ${
                  feedback.tone === "ok" ? "bg-emerald-800 text-white" : "bg-amber-300 text-[#2A2200]"}`}>
                {feedback.text}
              </p>
            )}
          </div>
          {onGenerate && (
            <div className="mx-auto max-w-[460px]">
              <button type="button"
                onClick={() => {
                  const code = onGenerate();
                  setGenerated(code);
                  setFeedback({ tone: "ok", text: "Código nuevo. Tocá Listo para usarlo.", at: Date.now() });
                }}
                className="w-full h-14 rounded-full bg-[#7C6CFF] text-white font-semibold text-[16px] flex items-center justify-center gap-2 shadow-[0_6px_24px_rgba(124,108,255,0.45)] active:scale-[0.98] transition-transform duration-100">
                <Sparkles className="w-5 h-5" />
                {generated ? "Generar otro" : "Generar"}
              </button>
            </div>
          )}
          <form onSubmit={submitTyped} className="mx-auto max-w-[460px] flex gap-2">
            <input value={typed} onChange={e => setTyped(e.target.value)}
              aria-label="Código" placeholder="O escribí el código"
              autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" inputMode="text"
              className="min-w-0 flex-1 h-12 rounded-full bg-white/15 border border-white/25 px-4 text-white placeholder:text-white/60 outline-none focus:border-white/70" />
            <button type="submit" disabled={!typed.trim()}
              className="h-12 px-5 rounded-full bg-white text-[#141220] font-semibold text-[15px] disabled:opacity-50">
              Buscar
            </button>
          </form>
          <div className="mx-auto max-w-[460px]">
            <button type="button" onClick={() => (generated ? onCodeRef.current(generated) : onClose())}
              className={`w-full h-12 rounded-full font-semibold text-[15px] ${generated ? "bg-white text-[#141220]" : "border border-white/30 text-white"}`}>
              Listo
            </button>
          </div>
        </div>
      </div>
    </OverlayLayer.Provider>,
    document.body,
  );
}
