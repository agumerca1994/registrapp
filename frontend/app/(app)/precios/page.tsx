"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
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

/**
 * Precios: las listas del negocio. Cada una es una regla sobre el costo
 * (margen + redondeo); tocar una muestra lo que vale cada producto en ella y
 * deja fijar un precio o sacar un producto. La predeterminada es la que usa
 * una venta si no se elige otra.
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
  const [showArchived, setShowArchived] = useState(false);

  const load = async () => {
    const { data } = await api.get<PriceList[]>("/price-lists", { params: { include_inactive: true } });
    setLists(data);
  };
  const retry = () => {
    setLoading(true);
    setLoadError(false);
    load().catch(() => setLoadError(true)).finally(() => setLoading(false));
  };
  useEffect(() => { retry(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useNuevo(() => { if (canEdit) setCreating(true); }, "nueva");

  const active = lists.filter(l => l.is_active);
  const archived = lists.filter(l => !l.is_active);

  const row = (l: PriceList) => (
    <button type="button" key={l.id} onClick={() => router.push(`/precios/${l.id}`)} data-testid="price-list-row" data-no-press
      className="w-full min-h-[64px] py-2 flex items-center gap-3 text-left border-b border-border last:border-b-0 active:bg-ink/[0.03]">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-[15.5px] text-foreground truncate">{l.name}</p>
        <p className="text-sm text-muted-foreground truncate">{markupLabel(l)}</p>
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
      <p className="px-1 text-[15px] leading-snug text-[#4A4658]">
        Cada lista es el costo de los productos más un margen. Lo que cambia el costo cambia todas las listas.
      </p>

      {loading ? (
        <div className="space-y-px" aria-busy="true">
          {[0, 1].map(i => <div key={i} className="h-[64px] rounded-2xl bg-ink/[0.04] animate-pulse mb-1" />)}
          <span className="sr-only">Cargando las listas</span>
        </div>
      ) : loadError ? (
        <LoadError message="No se pudieron cargar las listas de precios." onRetry={retry} />
      ) : (
        <MotionList className="px-2" data-tour="price-lists">{active.map(row)}</MotionList>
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

      {creating && (
        <PriceListForm onClose={() => setCreating(false)}
          onSaved={async l => {
            setCreating(false);
            reaccionar("guardado", `Lista ${l.name} creada`);
            await load();
          }} />
      )}
    </div>
  );
}
