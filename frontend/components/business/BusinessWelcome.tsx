"use client";

import { useEffect, useState } from "react";
import { SpaceSwitcher } from "@/components/account/SpaceSwitcher";
import { addDays, format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { ToodAvatar } from "@/components/brand/ToodAvatar";
import { BRAND_FIELD } from "@/lib/brand/tood-cara";
import { HOME_BLOCK, HOME_BLOCK_TOP } from "@/components/ui/glass";
import api from "@/lib/api";
import type { DaySummary, Product } from "@/lib/sales";
import SaleFormModal from "@/components/sales/SaleFormModal";
import DailyCloseModal from "@/components/sales/DailyCloseModal";
import { useReaccion } from "@/components/brand/ToodReaccion";

type Moment = "dia" | "noche" | "temprano";

/** La hora en la Argentina, que es la del negocio. En desarrollo, `?hora=22`
 *  la reemplaza para ver cada franja sin esperar. */
function argentinaHour(): number {
  if (process.env.NODE_ENV !== "production") {
    const forced = Number(new URLSearchParams(window.location.search).get("hora"));
    if (Number.isInteger(forced) && forced >= 0 && forced <= 23 && new URLSearchParams(window.location.search).has("hora")) return forced;
  }
  return Number(new Intl.DateTimeFormat("es-AR", {
    hour: "numeric", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date()));
}

// De 7 a 19 lo que sabe es lo que acaba de vender; de noche, el total del día (que
// hasta las 5 es el día que cierra); temprano, el de ayer. La otra opción queda
// siempre abajo: no sabemos a qué hora abre cada negocio.
function momentFor(hour: number): Moment {
  if (hour >= 7 && hour < 19) return "dia";
  if (hour >= 5 && hour < 7) return "temprano";
  return "noche";
}

/**
 * Inicio de un negocio que todavía no cargó ninguna venta: una sola pregunta, la
 * que se puede contestar a esa hora. Nada que configurar antes: los productos
 * salen de las ventas.
 */
export function BusinessWelcome({ tenantName, today, products, onChanged }: {
  tenantName: string;
  today: string;
  products: Product[];
  /** Después de guardar, con el día que se cargó: Inicio se vuelve a pedir y deja de ser la bienvenida. */
  onChanged: (day: string) => void;
}) {
  const reaccionar = useReaccion();
  const [moment, setMoment] = useState<Moment | null>(null);
  useEffect(() => { setMoment(momentFor(argentinaHour())); }, []);
  // La venta y el cierre se abren acá mismo, sobre Inicio: ir a Ventas sacaba a
  // la persona de la pantalla donde estaba aprendiendo qué es tood.
  const [selling, setSelling] = useState(false);
  const [closing, setClosing] = useState<{ summary: DaySummary; title: string } | null>(null);
  const [opening, setOpening] = useState(false);

  const yesterday = format(addDays(parseISO(today), -1), "yyyy-MM-dd");
  const openSale = () => setSelling(true);
  const openClose = (day: string) => {
    if (opening) return;
    setOpening(true);
    api.get<DaySummary>(`/sales/day/${day}`)
      .then(({ data }) => setClosing({
        summary: data,
        title: day === today ? "Cierre de hoy" : `Cierre del ${format(parseISO(day), "EEEE d 'de' MMMM", { locale: es })}`,
      }))
      .catch(() => reaccionar("error", "No pudimos abrir el cierre. Probá de nuevo."))
      .finally(() => setOpening(false));
  };
  const copy = moment === "dia"
    ? { question: "¿Vendiste algo?", primary: "Anotalo", onPrimary: openSale, secondary: "¿Preferís anotar el total del día?", onSecondary: () => openClose(today) }
    : moment === "temprano"
      ? { question: "¿Cuánto vendiste ayer?", primary: "Anotar el total de ayer", onPrimary: () => openClose(yesterday), secondary: "¿Ya vendiste algo hoy?", onSecondary: openSale }
      : { question: "¿Cuánto vendiste hoy?", primary: "Anotar el total del día", onPrimary: () => openClose(today), secondary: "¿Querés anotar venta por venta?", onSecondary: openSale };

  // La tarjeta de abajo queda justo arriba de la barra: en el celular el `main`
  // reserva 176 px abajo (pb-44); se toman 80 para no dejar un hueco ni scroll.
  return (
    <div className="flex min-h-[calc(100dvh-6rem)] -mb-20 flex-col gap-4 md:mb-0 md:min-h-[calc(100dvh-8rem)]">
      <section className={HOME_BLOCK} style={HOME_BLOCK_TOP}>
        <p className="px-1.5 font-marca text-xs text-white/90">
          {format(parseISO(today), "EEE d MMM", { locale: es }).replace(/\./g, "")} · Negocio
        </p>
        <div className="mt-2 px-1.5"><SpaceSwitcher name={tenantName} className="-ml-1" /></div>
        {/* La t ocupa el alto de las dos líneas; el saludo y la pregunta van uno
            arriba del otro, alineados a la izquierda después de ella. */}
        <div className="mt-4 flex items-center gap-3 px-1.5">
          <ToodAvatar size={80} ink="#ffffff" holeColor={BRAND_FIELD} awake track title="" className="-my-1 -ml-3 -mr-2 shrink-0" />
          <div className="min-w-0">
            <p className="text-[16px] leading-snug text-white/90">Bienvenido a tu negocio en tood</p>
            <h1 className="mt-1 min-h-[2.1rem] text-[30px] font-medium leading-[1.08] tracking-[-0.035em]">{moment && copy.question}</h1>
          </div>
        </div>
        <div className="px-1.5 pb-1">
          <button
            type="button"
            disabled={!moment}
            onClick={copy.onPrimary}
            className="mt-[18px] flex h-[54px] w-full items-center justify-center rounded-full border border-white/40 bg-white/[0.18] text-[16.5px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_6px_18px_rgba(20,14,80,0.18)] backdrop-blur-lg transition-colors hover:bg-white/[0.26] disabled:opacity-0 md:max-w-sm"
          >
            {copy.primary}
          </button>
        </div>
      </section>

      {moment && (
        <button type="button" onClick={copy.onSecondary}
          className="mx-auto text-[15.5px] font-semibold text-[#3B2FB3]">
          {copy.secondary}
        </button>
      )}

      {/* Sobre el papel liso el vidrio no se nota: dos manchas lilas detrás le dan
          algo que dejar ver. */}
      <div className="relative mt-auto">
        <div aria-hidden className="pointer-events-none absolute -left-4 -top-6 h-36 w-44 rounded-full bg-[#B9AEF5]/45 blur-2xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-4 right-0 h-28 w-40 rounded-full bg-[#F2C6A8]/40 blur-2xl" />
      <section aria-labelledby="welcome-help" className="relative rounded-[26px] border border-white/80 bg-white/45 px-[18px] py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_10px_30px_rgba(59,47,179,0.08)] backdrop-blur-xl backdrop-saturate-[1.6]">
        <h2 id="welcome-help" className="text-[17px] font-semibold tracking-[-0.02em]">Con tood vas a saber</h2>
        <ul className="mt-2.5 space-y-[9px] text-[15px] leading-snug text-[#3F3B4B]">
          <li>· Cuánto vendiste cada día, y cómo te pagaron</li>
          <li>· Si el mes te deja plata</li>
          <li>· Qué te deben y qué te falta</li>
        </ul>
        <p className="mt-3 text-sm text-muted-foreground">
          Todo también por WhatsApp: <span className="whitespace-nowrap font-marca text-[13px] text-ink">vendí 3 empanadas 4500</span>
        </p>
      </section>
      </div>

      {selling && (
        <SaleFormModal saleDate={today} products={products}
          onSaved={() => { setSelling(false); reaccionar("ingreso", "Venta cargada"); onChanged(today); }}
          onClose={() => setSelling(false)} />
      )}
      {closing && (
        <DailyCloseModal summary={closing.summary} title={closing.title} products={products}
          onSaved={() => { const day = closing.summary.sale_date; setClosing(null); onChanged(day); }}
          onClose={() => setClosing(null)} />
      )}
    </div>
  );
}
