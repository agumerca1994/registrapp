"use client";

import { useState } from "react";
import api from "@/lib/api";
import { activeSlot, addSpace, switchTo, toSpaces } from "@/lib/accounts";
import { FIELD, FieldLabel, SegmentedToggle } from "@/components/ui/form";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";

type Mode = "create" | "join";
type Kind = "household" | "business";

/**
 * Otro hogar o negocio con el mismo correo (backend services/spaces.py): se
 * crea, o se suma a uno con su código. Al terminar, la app abre en ese espacio.
 */
export function NewSpaceSheet({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<Mode>("create");
  const [kind, setKind] = useState<Kind>("business");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = mode === "create" ? name.trim().length > 0 : code.trim().length >= 4;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setSaving(true);
    setError(null);
    try {
      const { data } = mode === "create"
        ? await api.post("/spaces", { kind, name: name.trim() })
        : await api.post("/spaces/join", { code: code.trim().toUpperCase() });
      addSpace(activeSlot(), toSpaces([data])[0]);
      switchTo(activeSlot(), data.tenant_id);
    } catch (err) {
      setSaving(false);
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setError(typeof detail === "string" ? detail : "No se pudo. Probá de nuevo.");
    }
  };

  return (
    <FormSheet title="Otro espacio" onClose={onClose}>
      <form onSubmit={submit} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          <SegmentedToggle<Mode> ariaLabel="Crear o sumarme" value={mode} onChange={m => { setMode(m); setError(null); }}
            options={[{ value: "create", label: "Crear uno" }, { value: "join", label: "Tengo un código" }]} />
          {mode === "create" ? (
            <>
              <div>
                <FieldLabel>Para qué es</FieldLabel>
                <SegmentedToggle<Kind> ariaLabel="Para qué es" value={kind} onChange={setKind}
                  options={[{ value: "business", label: "Mi negocio" }, { value: "household", label: "Mi hogar" }]} />
              </div>
              <div>
                <FieldLabel>Nombre</FieldLabel>
                <input className={FIELD} value={name} onChange={e => setName(e.target.value)} maxLength={100}
                  placeholder={kind === "business" ? "Rotisería La Esquina" : "Casa Gómez"} aria-label="Nombre" />
              </div>
              <p className="text-sm text-muted-foreground">
                Entrás con este mismo correo y pasás de uno a otro desde Más.
              </p>
            </>
          ) : (
            <>
              <div>
                <FieldLabel>Código</FieldLabel>
                <input className={`${FIELD} uppercase tracking-[0.12em]`} value={code} onChange={e => setCode(e.target.value)}
                  maxLength={20} autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                  placeholder="AB12CD34" aria-label="Código" />
              </div>
              <p className="text-sm text-muted-foreground">
                Pedíselo a quien te invita: está en su Configuración.
              </p>
            </>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <FormSheetActions onCancel={onClose} saving={saving} disabled={!ready}
          label={mode === "create" ? "Crear" : "Sumarme"} />
      </form>
    </FormSheet>
  );
}
