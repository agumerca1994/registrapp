import api from "@/lib/api";

/** Un desafío (se hace una vez) o una rutina (vuelve hasta que se aprende). Ver services/challenges.py. */
export interface ChallengeStep {
  key: string;
  kind: "challenge" | "routine";
  title: string;
  body: string;
  cta: string;
  href: string | null;
  /** "push": activa los avisos acá mismo; "copy": copia `copy_text`; "compras": arma la lista de compras. */
  action: "push" | "copy" | "compras" | null;
  copy_text: string | null;
}

export interface ChallengeNext {
  step: ChallengeStep | null;
  /** Lo que se acaba de completar después de haberse ofrecido: la t lo festeja. */
  celebrate: { key: string; title: string }[];
}

export async function fetchNextStep(skip: string[]): Promise<ChallengeNext> {
  const params = new URLSearchParams();
  skip.forEach(s => params.append("skip", s));
  const { data } = await api.get<ChallengeNext>(`/challenges/next${skip.length ? `?${params}` : ""}`);
  return data;
}

export const snoozeStep = (key: string) => api.post(`/challenges/${key}/snooze`);
export const dismissStep = (key: string) => api.post(`/challenges/${key}/dismiss`);
export const startRestock = () => api.post<{ list_id: number }>("/challenges/compras/start").then(r => r.data);
/** "Reiniciar guía": vuelve lo postergado y lo descartado (lo hecho sigue hecho: lo dicen los datos). */
export const resetSteps = () => api.post("/challenges/reset");
