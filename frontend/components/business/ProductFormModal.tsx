"use client";

import { useState } from "react";
import { ChevronDown, ScanBarcode } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import api from "@/lib/api";
import { cleanCode, generateEan13 } from "@/lib/barcode";
import { formatARS, getErrorMessage, parseAmount } from "@/lib/utils";
import ProductTour from "@/components/ProductTour";
import { PRODUCT_FORM_STEPS } from "@/components/business/tours";
import { FIELD, FieldLabel, SegmentedToggle } from "@/components/ui/form";
import { AmountField, FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";
import { BarcodeScanner } from "@/components/business/BarcodeScanner";
import { applyPhoto, PhotoPicker, type PhotoDraft } from "@/components/business/ProductPhoto";
import { GLASS_MENU } from "@/components/business/ui";
import { usePhotoUrl } from "@/lib/product-photo";
import { listPrice, usePriceLists } from "@/lib/price-lists";
import type { Product } from "@/lib/sales";

type Kind = Product["kind"];
type Unit = Product["unit"];
type Pricing = "costo" | "precio";

export const PRODUCT_KIND_LABELS: Record<Kind, string> = { elaborado: "Elaborado", reventa: "Reventa" };
export const UNIT_LABELS: Record<Unit, string> = { unidad: "Unidad", porcion: "Porción", kg: "Kilo" };

/**
 * Alta y edición de un producto.
 *
 * Lo de reventa lleva su costo, y el precio de venta sale de las listas de
 * precios (costo más el margen de cada una): abajo del costo se ve cuánto queda
 * en cada lista. Un elaborado elige: su precio de venta (lo de siempre: la
 * materia prima no se reparte por porción), igual en todas las listas salvo un
 * precio fijo, o su costo, si lo calcula y quiere que las listas lo sigan.
 *
 * "Elaborado" es lo que el negocio produce (porciones): su materia prima es
 * gasto directo, porque no se puede saber cuánta termina en cada porción.
 * "Reventa" es lo que se compra hecho (12 Coca-Cola) y se vende igual. El
 * precio es el de lista: lo que propone una venta, que después se puede cobrar
 * distinto. Archivar no borra nada: las ventas viejas lo siguen nombrando.
 * La foto va al lado del nombre y se sube después de guardar el producto: si
 * falla, el producto ya existe y reintentar lo edita, no lo crea de nuevo.
 */
export function ProductFormModal({ product, initialBarcode, takenCodes = [], onSaved, onClose }: {
  product?: Product;
  /** Los códigos que ya tienen otros productos: uno generado no los repite. */
  takenCodes?: string[];
  /** Un código recién escaneado que no era de ningún producto. */
  initialBarcode?: string;
  onSaved: (p: Product) => void | Promise<void>;
  onClose: () => void;
}) {
  const editing = !!product;
  const [name, setName] = useState(product?.name ?? "");
  // Lo que trae código de barras casi siempre se compra hecho.
  const [kind, setKind] = useState<Kind>(product?.kind ?? (initialBarcode ? "reventa" : "elaborado"));
  const [barcode, setBarcode] = useState(product?.barcode ?? initialBarcode ?? "");
  const [scanning, setScanning] = useState(false);
  const [unit, setUnit] = useState<Unit>(product?.unit ?? "unidad");
  // Un elaborado nuevo arranca con precio de venta: es lo que casi siempre se sabe.
  const [pricing, setPricing] = useState<Pricing>(
    product?.pricing ?? (product ? "costo" : "precio"),
  );
  const byPrice = kind === "elaborado" && pricing === "precio";
  const initial = product ? (product.pricing === "precio" ? product.price : product.cost) : null;
  const [price, setPrice] = useState(
    initial !== null && initial !== undefined && initial !== ""
      ? Number(initial).toLocaleString("es-AR", { maximumFractionDigits: 2 }) : "",
  );
  // Cambiar entre precio y costo trae lo que ya tenía guardado ese número, si tenía.
  const choosePricing = (next: Pricing) => {
    setPricing(next);
    const stored = product ? (next === "precio" ? product.price : product.cost) : null;
    if (stored !== null && stored !== undefined && stored !== "") {
      setPrice(Number(stored).toLocaleString("es-AR", { maximumFractionDigits: 2 }));
    }
  };
  const of = unit === "kg" ? " del kilo" : unit === "porcion" ? " de la porción" : "";
  const amountLabel = byPrice ? `Precio de venta${of}` : `Costo${of}`;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const current = usePhotoUrl(product);
  const [photo, setPhoto] = useState<PhotoDraft | null>(null);
  const photoUrl = photo ? photo.url : current;
  // El producto ya guardado: si la foto falló al crearlo, reintentar lo edita.
  const [savedId, setSavedId] = useState<number | null>(product?.id ?? null);

  const save = async (patch?: Partial<Product>) => {
    setSaving(true);
    setError("");
    const amount = price.trim() ? parseAmount(price) : null;
    const body = patch ?? {
      name: name.trim(), kind, unit,
      pricing: byPrice ? "precio" : "costo",
      ...(byPrice ? { price: amount } : { cost: amount }),
      barcode: cleanCode(barcode) || null,
    };
    let data: Product;
    try {
      data = savedId !== null
        ? (await api.patch<Product>(`/products/${savedId}`, body)).data
        : (await api.post<Product>("/products", body)).data;
      setSavedId(data.id);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
      return;
    }
    if (!patch && photo) {
      try {
        data = await applyPhoto({ ...data, photo_rev: product?.photo_rev ?? data.photo_rev }, photo);
      } catch (err) {
        setError(`Se guardó ${data.name}, pero no se pudo subir la foto. ${getErrorMessage(err, "")}`.trim());
        setSaving(false);
        return;
      }
    }
    await onSaved(data);
  };

  return (
    <>
      <FormSheet title={editing ? "Editar producto" : "Nuevo producto"} onClose={onClose}>
        {/* Adentro de la hoja: corre en su capa, no en la de la página. */}
        {!editing && <ProductTour tourId="product-form" steps={PRODUCT_FORM_STEPS} />}
        <form onSubmit={e => { e.preventDefault(); save(); }} className={FORM_SHEET_FORM}>
          <div className={FORM_SHEET_BODY}>
            {/* Qué es, después cuánto: la foto con el nombre (así se reconoce un
                producto), el tipo y cómo se vende (que cambia el rótulo del
                costo), y al final el costo y el código. */}
            <div className="flex items-end gap-3">
              <PhotoPicker url={photoUrl} onChange={setPhoto} />
              <div data-tour="product-name" className="min-w-0 flex-1">
                <FieldLabel>Nombre</FieldLabel>
                <input className={FIELD} autoFocus={!editing} required maxLength={120} aria-label="Nombre"
                  placeholder={kind === "elaborado" ? "Empanada de carne" : "Coca-Cola 1,5 L"}
                  value={name} onChange={e => setName(e.target.value)} />
              </div>
            </div>
            <div data-tour="product-kind">
              <SegmentedToggle<Kind>
                ariaLabel="Tipo de producto"
                value={kind}
                onChange={setKind}
                options={[
                  { value: "elaborado", label: "Elaborado" },
                  { value: "reventa", label: "Reventa" },
                ]}
              />
            </div>
            <div>
              <FieldLabel>Se vende por</FieldLabel>
              <SegmentedToggle<Unit>
                className="mt-1"
                ariaLabel="Unidad"
                value={unit}
                onChange={setUnit}
                options={(Object.keys(UNIT_LABELS) as Unit[]).map(u => ({ value: u, label: UNIT_LABELS[u] }))}
              />
            </div>
            <div data-tour="product-price" className="space-y-2">
              {kind === "elaborado" && (
                <FieldLabel>Le ponés</FieldLabel>
              )}
              {kind === "elaborado" && (
                <SegmentedToggle<Pricing>
                  className="!mt-1"
                  ariaLabel="Cómo le ponés precio"
                  value={pricing}
                  onChange={choosePricing}
                  options={[
                    { value: "precio", label: "Precio de venta" },
                    { value: "costo", label: "Costo" },
                  ]}
                />
              )}
              <AmountField label={amountLabel} hint="(opcional)" currency="ARS" placeholder="1.000"
                value={price} onChange={e => setPrice(e.target.value)}
                footer={byPrice
                  ? <p className="mt-1 text-sm text-muted-foreground">El mismo en todas tus listas de precios.</p>
                  : <ListPreview cost={price.trim() ? parseAmount(price) : null} />} />
            </div>
            <div>
              <FieldLabel hint="(opcional)">Código</FieldLabel>
              <div className="relative">
                <input className={`${FIELD} pr-12`} maxLength={64} aria-label="Código"
                  autoCapitalize="off" autoCorrect="off" spellCheck={false}
                  placeholder="El del envase, o generá uno"
                  value={barcode} onChange={e => setBarcode(e.target.value)} />
                <button type="button" onClick={() => setScanning(true)} aria-label="Escanear el código"
                  className="absolute right-1 top-1/2 -translate-y-1/2 mt-0.5 w-11 h-11 rounded-full text-[#3B2FB3] flex items-center justify-center active:bg-ink/[0.06]">
                  <ScanBarcode className="w-5 h-5" />
                </button>
              </div>
            </div>
            {editing && (
              <button type="button" disabled={saving} onClick={() => save({ is_active: !product!.is_active })}
                className="min-h-[44px] px-1.5 font-semibold text-[15px] text-muted-foreground disabled:opacity-50">
                {product!.is_active ? "Archivar" : "Restaurar"}
              </button>
            )}
          </div>
          {error && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error}</p>}
          <FormSheetActions onCancel={onClose} saving={saving} disabled={!name.trim()} data-tour="product-save"
            label={editing ? "Guardar" : "Crear"} />
        </form>
      </FormSheet>
      {/* Hermano de la hoja, no adentro: ver BarcodeScanner. */}
      {scanning && (
        <BarcodeScanner stacked title="Escaneá el código" hint="El del envase, o generá uno si no tiene."
          onGenerate={() => generateEan13(takenCodes)}
          onClose={() => setScanning(false)}
          onCode={code => { setBarcode(code); setScanning(false); }} />
      )}
    </>
  );
}


/** "Ver los precios de venta": un flotante con lo que queda el producto en cada
 *  lista con este costo. Escrito en línea no se leía con muchas listas. Los
 *  precios fijos de un producto se ven y se cambian en Precios. */
function ListPreview({ cost }: { cost: number | null }) {
  const { lists } = usePriceLists();
  if (cost === null || !(cost > 0) || lists.length === 0) return undefined;
  const money = (n: number) => formatARS(n).replace(/,00$/, "");
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="mt-1 -ml-1 inline-flex items-center gap-1 min-h-[36px] px-1 text-sm font-semibold text-[#3B2FB3]">
          Ver los precios de venta <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={6} collisionPadding={12} data-testid="list-preview"
          className={`${GLASS_MENU} !w-72 !z-[70] max-h-[min(50vh,360px)] overflow-y-auto`}>
          <DropdownMenu.Label className="px-3 pt-1.5 pb-1 text-xs text-muted-foreground">
            Con costo {money(cost)}
          </DropdownMenu.Label>
          {lists.map(l => {
            const v = listPrice(cost, l.markup_pct, l.rounding);
            return (
              <div key={l.id} className="flex items-center justify-between gap-3 min-h-[40px] px-3 text-[15px]">
                <span className="min-w-0 truncate text-foreground">
                  {l.name}
                  {l.is_default && <span className="ml-1.5 text-xs text-muted-foreground">predeterminada</span>}
                </span>
                <span className="shrink-0 tabular-nums font-semibold text-foreground">{v === null ? "—" : money(v)}</span>
              </div>
            );
          })}
          <p className="px-3 pt-1 pb-1.5 text-xs text-muted-foreground">Sin contar precios fijos: esos están en Precios.</p>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
