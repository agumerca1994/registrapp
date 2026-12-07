"use client";

import { useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { removePhoto, shrinkPhoto, uploadPhoto, usePhotoUrl } from "@/lib/product-photo";
import type { Product } from "@/lib/sales";

/** Lo que eligió la persona en un formulario y todavía no se subió. */
export interface PhotoDraft {
  /** La foto nueva, ya achicada. */
  blob?: Blob;
  /** Lo que se muestra: la nueva o la que ya tenía. */
  url: string | null;
  /** Sacó la que tenía. */
  removed?: boolean;
}

/**
 * El recuadro de la foto, al lado del nombre. Tocarlo abre el selector del
 * teléfono, que ofrece sacar una foto o elegirla de la galería (sin `capture`,
 * que lo forzaría a la cámara). Con foto, la X la saca.
 */
export function PhotoPicker({ url, onChange, size = 92 }: {
  url: string | null;
  onChange: (d: PhotoDraft) => void;
  size?: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setFailed(false);
    try {
      const blob = await shrinkPhoto(file);
      onChange({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <button type="button" onClick={() => input.current?.click()} disabled={busy}
        aria-label={url ? "Cambiar la foto" : "Agregar una foto"}
        className={`w-full h-full rounded-[18px] overflow-hidden flex flex-col items-center justify-center gap-1 text-[#3B2FB3] text-xs font-semibold active:scale-[0.97] transition-transform duration-100 ${url ? "bg-card border border-border" : "bg-accent border-[1.5px] border-dashed border-[#C9C3D6]"}`}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="w-full h-full object-cover" />
        ) : (
          <>
            <Camera className="w-6 h-6" strokeWidth={1.75} />
            {busy ? "Cargando…" : failed ? "Probá otra" : "Foto"}
          </>
        )}
      </button>
      {url && (
        // 44 px de toque, con el círculo chico en la esquina.
        <button type="button" onClick={() => onChange({ url: null, removed: true })} aria-label="Sacar la foto"
          className="absolute -top-3 -right-3 w-11 h-11 flex items-center justify-center">
          <span className="w-6 h-6 rounded-full bg-ink text-white flex items-center justify-center shadow-sm">
            <X className="w-3.5 h-3.5" strokeWidth={2.5} />
          </span>
        </button>
      )}
      <input ref={input} type="file" accept="image/*" className="hidden" aria-hidden="true" tabIndex={-1}
        data-testid="product-photo-input" onChange={e => pick(e.target.files?.[0])} />
    </div>
  );
}

/**
 * La foto chica de un producto en una lista. Sin foto, la inicial sobre su
 * color, así la columna queda pareja y se reconoce igual.
 */
export function ProductThumb({ product, size = 44, rounded = "rounded-xl" }: {
  product: Pick<Product, "id" | "photo_rev" | "name" | "color">;
  size?: number;
  rounded?: string;
}) {
  const url = usePhotoUrl(product);
  const color = product.color ?? "#94a3b8";
  return (
    <span className={`shrink-0 overflow-hidden ${rounded} flex items-center justify-center font-semibold`}
      style={{ width: size, height: size, background: url ? undefined : `${color}22`, color, fontSize: size * 0.4 }}
      aria-hidden="true">
      {url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={url} alt="" className="w-full h-full object-cover" />
        : product.name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

/** Sube, cambia o saca la foto después de guardar el producto. Devuelve el producto al día. */
export async function applyPhoto(product: Product, draft: PhotoDraft): Promise<Product> {
  if (draft.blob) return uploadPhoto(product.id, draft.blob);
  if (draft.removed && product.photo_rev) return removePhoto(product.id);
  return product;
}
