"use client";

import { useState } from "react";
import api from "@/lib/api";
import { getErrorMessage } from "@/lib/utils";
import { FieldLabel, SelectField } from "@/components/ui/form";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";
import type { Product } from "@/lib/sales";

/**
 * Se escaneó un código que no es de ningún producto: o es uno nuevo (se crea
 * con el código ya puesto) o es uno que ya está cargado sin código, como lo
 * que se cargó antes de que existiera el escáner (se le asigna). Sin productos
 * activos no hay a quién asignarlo: la pantalla va directo a crear uno.
 */
export function UnknownCodeSheet({ code, products, onCreate, onAssigned, onClose }: {
  code: string;
  products: Product[];
  onCreate: () => void;
  onAssigned: (p: Product) => void | Promise<void>;
  onClose: () => void;
}) {
  const [productId, setProductId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const options = products.filter(p => p.is_active).map(p => ({
    value: String(p.id),
    label: p.barcode ? `${p.name} (cambia su código)` : p.name,
  }));

  const assign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productId) return;
    setSaving(true);
    setError("");
    try {
      const { data } = await api.patch<Product>(`/products/${productId}`, { barcode: code });
      await onAssigned(data);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar el código"));
      setSaving(false);
    }
  };

  return (
    <FormSheet title="Código nuevo" onClose={onClose}>
      <form noValidate onSubmit={assign} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          <p className="px-1.5 text-[15px] leading-snug text-[#4A4658]">
            El código <span className="font-marca text-sm text-foreground break-all">{code}</span> no está en tus productos.
          </p>
          <button type="button" onClick={onCreate}
            className="w-full min-h-[48px] rounded-full bg-card border border-border text-foreground font-semibold text-[15px] active:scale-[0.98] transition-transform duration-100">
            Crear un producto con este código
          </button>
          <div>
            <FieldLabel>O ponéselo a uno que ya tenés</FieldLabel>
            <SelectField value={productId} onChange={setProductId} placeholder="Elegí un producto" options={options} />
          </div>
        </div>
        {error && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error}</p>}
        <FormSheetActions onCancel={onClose} saving={saving} disabled={!productId} label="Asignar" />
      </form>
    </FormSheet>
  );
}
