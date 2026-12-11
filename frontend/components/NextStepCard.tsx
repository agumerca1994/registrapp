"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { MotionList } from "@/components/ui/motion-list";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { useTourRunning } from "@/components/ProductTour";
import { enablePush, pushState } from "@/lib/push";
import { dismissStep, fetchNextStep, snoozeStep, startRestock, type ChallengeStep } from "@/lib/challenges";

/** Lo que este navegador no puede hacer: se saltea sin postergarlo. */
function skipHere(): string[] {
  const state = pushState();
  return state === "unsupported" || state === "insecure" || state === "denied" ? ["avisos"] : [];
}

/**
 * Primeros pasos: una sola tarjeta con el próximo desafío o rutina. "Después"
 * la posterga y "No" la saca para siempre. Lo hecho lo dicen los datos, así que
 * se vuelve a preguntar al volver a la pantalla o a la app.
 */
export function NextStepCard({ className = "" }: { className?: string }) {
  const router = useRouter();
  const reaccionar = useReaccion();
  const touring = useTourRunning();
  const [step, setStep] = useState<ChallengeStep | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const next = await fetchNextStep(skipHere());
      setStep(next.step);
      setNote("");
      if (next.celebrate.length) reaccionar("guardado", "¡Bien! Un paso menos");
    } catch {
      // Es una ayuda: si falla, no se muestra.
    }
  }, [reaccionar]);

  useEffect(() => {
    load();
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  const later = async (s: ChallengeStep, forever: boolean) => {
    setStep(null);
    try { await (forever ? dismissStep(s.key) : snoozeStep(s.key)); } catch { /* vuelve a aparecer */ }
    load();
  };

  const go = async (s: ChallengeStep) => {
    setBusy(true);
    try {
      if (s.action === "push") {
        const state = await enablePush();
        if (state === "ios-needs-install") { window.location.href = "/instalar"; return; }
        if (state === "denied") { setNote("El navegador tiene los avisos bloqueados. Habilitalos en los ajustes del teléfono para esta app."); return; }
        if (state !== "granted") { setNote("No pudimos activarlos. Probá de nuevo en un rato."); return; }
        await load();
      } else if (s.action === "copy" && s.copy_text) {
        await navigator.clipboard.writeText(s.copy_text);
        setNote("Copiado. Pegalo en el chat de tood y mandalo.");
      } else if (s.action === "compras") {
        const { list_id } = await startRestock();
        router.push(`/compras/${list_id}`);
      } else if (s.href?.startsWith("http")) {
        window.open(s.href, "_blank", "noopener");
      } else if (s.href) {
        router.push(s.href);
      }
    } catch {
      setNote("No se pudo. Probá de nuevo.");
    } finally {
      setBusy(false);
    }
  };

  const shown = step && !touring ? step : null;
  return (
    <MotionList className={className}>
      {shown && (
        <section key={shown.key} aria-label="Tu próximo paso" data-testid="next-step"
          className="rounded-[26px] border border-[#DCD6F7] bg-[#F4F2FD] p-4">
          <p className="font-marca text-xs text-[#4A3FC4]">Tu próximo paso</p>
          <h2 className="mt-1 text-[18px] font-semibold leading-snug">{shown.title}</h2>
          <p className="mt-1 text-[15px] leading-snug text-muted-foreground">{shown.body}</p>
          {note && <p role="status" className="mt-2 text-[14px] leading-snug text-[#4A3FC4]">{note}</p>}
          <div className="mt-3 flex items-center gap-2">
            <button onClick={() => go(shown)} disabled={busy}
              className="h-11 min-w-0 flex-1 truncate rounded-full bg-ink px-4 text-[15.5px] font-semibold text-background disabled:opacity-60">
              {shown.cta}
            </button>
            <button onClick={() => later(shown, false)}
              className="h-11 shrink-0 rounded-full border border-border bg-card px-4 text-[15.5px] font-semibold">
              Después
            </button>
            <button onClick={() => later(shown, true)}
              className="h-11 shrink-0 rounded-full px-3 text-[15.5px] font-semibold text-muted-foreground">
              No
            </button>
          </div>
        </section>
      )}
    </MotionList>
  );
}
