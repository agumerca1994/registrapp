"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { format, isToday, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { ChevronDown, ChevronRight, Plus, TrendingUp } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { isEmployee } from "@/lib/account";
import { useNuevo } from "@/lib/nuevo";
import { markupLabel, type PriceList } from "@/lib/price-lists";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import { Chip } from "@/components/ui/chip";
import { LoadError, SCREEN_TITLE } from "@/components/business/ui";
import { PriceListForm } from "@/components/business/PriceListForm";
import { PriceUpdateSheet } from "@/components/business/PriceUpdateSheet";
import { CostSuggestionsSheet, type CostSuggestion } from "@/components/business/CostSuggestionsSheet";

interface LastUpdate {
  id: number;
  mode: "pct" | "monto";
  value: string;
  count: number;
  created_at: string;
}

function describeUpdate(u: LastUpdate): string {
  const v = Number(u.value);
  const amount = u.mode === "pct" ? `${Math.abs(v).toLocaleString("es-AR")}%` : `$${Math.abs(v).toLocaleString("es-AR")}`;
  // created_at llega en UTC sin zona: con la Z se lee en la hora de acá.
  const at = parseISO(`${u.created_at}Z`);
  const when = isToday(at) ? "hoy" : `el ${format(at, "d MMM", { locale: es }).replace(".", "")}`;
  return `${v > 0 ? "Subiste" : "Bajaste"} ${amount} a ${u.count} ${u.count === 1 ? "producto" : "productos"}, ${when}`;
}

/**
 * Precios: las listas del negocio. Cada una es una regla sobre el costo
 * (margen + redondeo); tocar una muestra lo que vale cada producto en ella y
 * deja fijar un precio o sacar un producto. La predeterminada es la que usa
 * una venta si no se elige otra.
 *
 * Arriba, lo que mueve los precios: "Actualizar precios" (muchos a la vez,
 * con deshacer) y el aviso de las compras que trajeron otro costo. Las dos
 * cosas son del dueño; un empleado ve sólo las listas.
 */
export default function PreciosPage() {
  const router = useRouter();
  const { appUser } = useAuth();
  const canEdit = !isEmployee(appUser);
  const reaccionar = useReaccion();
  const [lists, setLists] = useState<PriceList[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [creating, setCreating] = useState(false);
  // Se llegó recién creado el primer producto con costo.
  const [fromProduct, setFromProduct] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [last, setLast] = useState<LastUpdate | null>(null);
  const [suggestions, setSuggestions] = useState<CostSuggestion[]>([]);
  const [undoing, setUndoing] = useState(false);

  const loadUpdates = () => {
    if (!canEdit) return;
    api.get<LastUpdate | null>("/price-updates/last").then(r => setLast(r.data)).catch(() => {});
    api.get<CostSuggestion[]>("/price-updates/suggestions").then(r => setSuggestions(r.data)).catch(() => {});
  };
  const load = async () => {
    const { data } = await api.get<PriceList[]>("/price-lists", { params: { include_inactive: true } });
    setLists(data);
    loadUpdates();
  };
  const undo = async () => {
    if (!last) return;
    setUndoing(true);
    try {
      const { data } = await api.post<{ reverted: number; kept: number }>(`/price-updates/${last.id}/undo`);
      reaccionar("guardado", data.kept
        ? `Volvieron ${data.reverted}; ${data.kept} ya los habías cambiado después y quedaron así`
        : "Los precios volvieron a como estaban");
      loadUpdates();
    } catch {
      reaccionar("error", "No se pudo deshacer");
    } finally {
      setUndoing(false);
    }
  };
  const retry = () => {
    setLoading(true);
    setLoadError(false);
    load().catch(() => setLoadError(true)).finally(() => setLoading(false));
  };
  useEffect(() => { retry(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useNuevo(() => { if (canEdit) setCreating(true); }, "nueva");
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("primera") || !canEdit) return;
    setFromProduct(true);
    setCreating(true);
    router.replace("/precios");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const active = lists.filter(l => l.is_active);
  const archived = lists.filter(l => !l.is_active);

  const row = (l: PriceList) => (
    <button type="button" key={l.id} onClick={() => router.push(`/precios/${l.id}`)} data-testid="price-list-row" data-no-press
      className="w-full min-h-[64px] py-2 flex items-center gap-3 text-left border-b border-border last:border-b-0 active:bg-ink/[0.03]">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-[15.5px] text-foreground truncate">{l.name}</p>
        <p className="text-sm text-muted-foreground truncate">
          {markupLabel(l)}{l.catalog_token ? " · con catálogo" : ""}
        </p>
      </div>
      {l.is_default && <Chip tone="violet" className="shrink-0">Predeterminada</Chip>}
      <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground" />
    </button>
  );

  return (
    <div className="space-y-3 md:space-y-5 md:pb-16">
      <div className="flex items-center justify-between gap-3">
        <h1 className={SCREEN_TITLE}>Precios</h1>
        {/* En el celular está en el + de la barra; en la compu, acá. */}
        {canEdit && !loading && !loadError && (
          <button onClick={() => setCreating(true)}
            className="hidden md:inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-full bg-card border border-border text-[15px] font-semibold text-foreground active:scale-[0.97] transition-transform duration-100">
            <Plus className="w-4 h-4" /> Nueva lista
          </button>
        )}
      </div>
      {active.length > 0 && (
        <p className="px-1 text-[15px] leading-snug text-[#4A4658]">
          Creá tus listas de precios con márgenes de ganancia que se aplican sobre el costo del producto. Además, compartí fácilmente el catálogo de productos de cada lista de precios.
        </p>
      )}

      {canEdit && !loading && !loadError && (
        <div className="space-y-2">
          {suggestions.length > 0 && (
            <button type="button" onClick={() => setReviewing(true)} data-testid="cost-suggestions"
              className="w-full flex items-center gap-3 rounded-[22px] bg-[#EEEBFF] px-4 py-3 text-left active:scale-[0.99] transition-transform">
              <span className="min-w-0 flex-1 text-[15px] leading-snug text-foreground">
                {suggestions.length === 1
                  ? <><b className="font-semibold">{suggestions[0].name}</b> te costó distinto en la última compra</>
                  : <><b className="font-semibold">{suggestions.length} productos</b> te costaron distinto en las últimas compras</>}
              </span>
              <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground" />
            </button>
          )}
          <button type="button" onClick={() => setUpdating(true)}
            className={`w-full h-12 inline-flex items-center justify-center gap-2 rounded-full font-semibold text-[15px] active:scale-[0.98] transition-transform duration-100 ${
              // Sin listas, la acción principal es crear la primera.
              active.length === 0 && !loading ? "bg-card border border-border text-foreground" : "bg-ink text-background"}`}>
            <TrendingUp className="w-4 h-4" /> Actualizar precios
          </button>
          {last && (
            <div className="flex items-center justify-between gap-3 px-1.5 text-sm" data-testid="last-update">
              <span className="min-w-0 text-muted-foreground">{describeUpdate(last)}</span>
              <button type="button" onClick={undo} disabled={undoing}
                className="shrink-0 min-h-[40px] px-1 font-semibold text-[#3B2FB3] disabled:opacity-50">
                Deshacer
              </button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="space-y-px" aria-busy="true">
          {[0, 1].map(i => <div key={i} className="h-[64px] rounded-2xl bg-ink/[0.04] animate-pulse mb-1" />)}
          <span className="sr-only">Cargando las listas</span>
        </div>
      ) : loadError ? (
        <LoadError message="No se pudieron cargar las listas de precios." onRetry={retry} />
      ) : (
        <MotionList className="px-2" data-tour="price-lists">
          {active.map(row)}
          {active.length === 0 && (
            <div key="vacio" className="rounded-[26px] border border-border bg-card p-4">
              <h2 className="text-[17px] font-semibold">Todavía no tenés listas de precios</h2>
              <p className="mt-1 text-[15px] leading-snug text-muted-foreground">
                Una lista es el costo más un margen: de ahí sale el precio de venta.
              </p>
              {canEdit && (
                <button onClick={() => setCreating(true)}
                  className="mt-3 h-11 w-full rounded-full bg-ink text-background text-[15.5px] font-semibold">
                  Crear mi primera lista
                </button>
              )}
            </div>
          )}
        </MotionList>
      )}

      {canEdit && archived.length > 0 && (
        <MotionList className="px-2">
          <button onClick={() => setShowArchived(v => !v)} aria-expanded={showArchived}
            className="inline-flex items-center gap-1 min-h-[44px] text-[15px] font-medium text-muted-foreground">
            Archivadas ({archived.length})
            <ChevronDown className={`w-4 h-4 transition-transform ${showArchived ? "rotate-180" : ""}`} />
          </button>
          {showArchived && archived.map(row)}
        </MotionList>
      )}

      {updating && (
        <PriceUpdateSheet onClose={() => setUpdating(false)}
          onDone={u => {
            setUpdating(false);
            reaccionar("guardado", u.count === 1 ? "Actualizaste 1 producto" : `Actualizaste ${u.count} productos`);
            loadUpdates();
          }} />
      )}
      {reviewing && (
        <CostSuggestionsSheet items={suggestions} onClose={() => setReviewing(false)}
          onDone={n => {
            setReviewing(false);
            if (n) reaccionar("guardado", n === 1 ? "Costo actualizado" : `${n} costos actualizados`);
            loadUpdates();
          }} />
      )}
      {creating && (
        <PriceListForm first={!loading && !loadError && lists.length === 0 || fromProduct && active.length === 0}
          onClose={() => { setCreating(false); setFromProduct(false); }}
          onSaved={async l => {
            setCreating(false);
            setFromProduct(false);
            reaccionar("guardado", `Lista ${l.name} creada`);
            await load();
          }} />
      )}
    </div>
  );
}
