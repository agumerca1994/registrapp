"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ScanBarcode } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import api from "@/lib/api";
import { cleanCode, generateEan13 } from "@/lib/barcode";
import { formatARS, getErrorMessage, parseAmount } from "@/lib/utils";
import ProductTour from "@/components/ProductTour";
import { PRODUCT_FORM_STEPS } from "@/components/business/tours";
import { FIELD, FieldLabel, SegmentedToggle, SelectField } from "@/components/ui/form";
import { usePurchaseLists } from "@/lib/purchases";
import { AmountField, FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";
import { BarcodeScanner } from "@/components/business/BarcodeScanner";
import { applyPhoto, PhotoPicker, type PhotoDraft } from "@/components/business/ProductPhoto";
import { GLASS_MENU } from "@/components/business/ui";
import { usePhotoUrl } from "@/lib/product-photo";
import { fetchPrices, FIRST_LIST_HREF, listPrice, needsFirstList, usePriceLists } from "@/lib/price-lists";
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
export function ProductFormModal({ product, stayHere, initialName, initialBarcode, takenCodes = [], onSaved, onClose }: {
  product?: Product;
  /** Quien lo abre sigue con otro paso, y él lleva a la primera lista. */
  stayHere?: boolean;
  /** Lo que ya se sabe de un producto nuevo: lo vendido anotado a mano. */
  initialName?: string;
  /** Los códigos que ya tienen otros productos: uno generado no los repite. */
  takenCodes?: string[];
  /** Un código recién escaneado que no era de ningún producto. */
  initialBarcode?: string;
  onSaved: (p: Product) => void | Promise<void>;
  onClose: () => void;
}) {
  const editing = !!product;
  const router = useRouter();
  const [name, setName] = useState(product?.name ?? initialName ?? "");
  // Lo que trae código de barras casi siempre se compra hecho.
  const [kind, setKind] = useState<Kind>(product?.kind ?? (initialBarcode ? "reventa" : "elaborado"));
  const [barcode, setBarcode] = useState(product?.barcode ?? initialBarcode ?? "");
  // Sólo al editar: al crear se pregunta con el primer ajuste.
  const [min, setMin] = useState(
    product && product.min_stock !== null && product.min_stock !== ""
      ? Number(product.min_stock).toLocaleString("es-AR", { maximumFractionDigits: 3 }) : "",
  );
  const [scanning, setScanning] = useState(false);
  // Dónde se repone (sólo al editar, y sólo si ya hay listas de compras).
  const { lists: purchaseLists } = usePurchaseLists(editing && product?.kind === "reventa");
  const [listId, setListId] = useState(product?.purchase_list_id ? String(product.purchase_list_id) : "");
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
      // Vacío saca el aviso.
      ...(editing ? { min_stock: min.trim() ? parseAmount(min) : null } : {}),
      // Cambiarla muda lo que estaba anotado para comprar a la lista nueva.
      ...(editing && listId !== (product!.purchase_list_id ? String(product!.purchase_list_id) : "")
        ? { purchase_list_id: listId ? Number(listId) : null } : {}),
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
    // Escaneando para cargar stock no se corta el camino.
    if (!editing && !patch && !initialBarcode && !stayHere && await needsFirstList(data)) router.push(FIRST_LIST_HREF);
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
                <input className={FIELD} autoFocus={!editing && !initialName} required maxLength={120} aria-label="Nombre"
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
                footer={<ListPreview value={price.trim() ? parseAmount(price) : null} byPrice={byPrice} productId={savedId} />} />
            </div>
            <div>
              <FieldLabel hint="(opcional)">Código</FieldLabel>
              <div className="relative">
                <input className={`${FIELD} pr-12`} maxLength={64} aria-label="Código"
                  autoCapitalize="off" autoCorrect="off" spellCheck={false}
                  placeholder="El del envase, o generá uno" inputMode="numeric"
                  value={barcode} onChange={e => setBarcode(e.target.value)} />
                <button type="button" onClick={() => setScanning(true)} aria-label="Escanear el código"
                  className="absolute right-1 top-1/2 -translate-y-1/2 mt-0.5 w-11 h-11 rounded-full text-[#3B2FB3] flex items-center justify-center active:bg-ink/[0.06]">
                  <ScanBarcode className="w-5 h-5" />
                </button>
              </div>
            </div>
            {editing && (
              <div>
                <FieldLabel hint="(opcional)">{unit === "kg" ? "Avisame cuando queden (kg)" : "Avisame cuando queden"}</FieldLabel>
                <input type="text" inputMode="decimal" pattern="[0-9.,]*" className={FIELD} aria-label="Avisame cuando queden"
                  placeholder="Sin aviso" value={min} onChange={e => setMin(e.target.value)} />
                {!product!.track_stock && min.trim() !== "" && (
                  <p className="mt-1 px-1.5 text-sm text-muted-foreground">El aviso empieza cuando cargues cuánto hay.</p>
                )}
              </div>
            )}
            {editing && kind === "reventa" && purchaseLists.length > 0 && (
              <div>
                <FieldLabel hint="(opcional)">Se repone en</FieldLabel>
                <SelectField value={listId} onChange={setListId} placeholder="Ninguna lista de compras"
                  options={[{ value: "", label: "Ninguna" }, ...purchaseLists.map(l => ({ value: String(l.id), label: l.name }))]} />
                <p className="mt-1 px-1.5 text-sm text-muted-foreground">La lista de compras que se propone cuando hay que reponerlo.</p>
              </div>
            )}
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
 *  lista. Escrito en línea no se leía con muchas listas. Un precio fijo de una
 *  lista le gana a todo, y se muestra: sin él, acá se veía un precio que no era
 *  el que se cobra. Los precios fijos se cambian en Precios. */
function ListPreview({ value, byPrice, productId }: { value: number | null; byPrice: boolean; productId: number | null }) {
  const { lists } = usePriceLists();
  const [fixed, setFixed] = useState<Map<number, number>>(new Map());
  const listKey = lists.map(l => l.id).join(",");
  useEffect(() => {
    if (productId === null || !lists.length) return;
    let alive = true;
    Promise.all(lists.map(async l => [l.id, (await fetchPrices(l.id)).get(productId)] as const))
      .then(rows => {
        if (!alive) return;
        const m = new Map<number, number>();
        for (const [id, pp] of rows) if (pp?.source === "fijo" && pp.price !== null) m.set(id, Number(pp.price));
        setFixed(m);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [productId, listKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (lists.length === 0) return undefined;  // sin listas no hay nada que ver
  if (byPrice && fixed.size === 0) return <p className="mt-1 text-sm text-muted-foreground">El mismo en todas tus listas de precios.</p>;
  if (!fixed.size && (value === null || !(value > 0))) return undefined;
  const money = (n: number) => formatARS(n).replace(/,00$/, "");
  const ok = value !== null && value > 0;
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
          {ok && !byPrice && (
            <DropdownMenu.Label className="px-3 pt-1.5 pb-1 text-xs text-muted-foreground">
              Con costo {money(value)}
            </DropdownMenu.Label>
          )}
          {lists.map(l => {
            const f = fixed.get(l.id);
            const v = f ?? (!ok ? null : byPrice ? value : listPrice(value, l.markup_pct, l.rounding));
            return (
              <div key={l.id} className="flex items-center justify-between gap-3 min-h-[40px] px-3 text-[15px]">
                <span className="min-w-0 truncate text-foreground">
                  {l.name}
                  {l.is_default && <span className="ml-1.5 text-xs text-muted-foreground">predeterminada</span>}
                </span>
                <span className="shrink-0 tabular-nums font-semibold text-foreground">
                  {v === null ? "—" : money(v)}
                  {f !== undefined && <span className="ml-1.5 text-xs font-normal text-[#B45309]">fijo</span>}
                </span>
              </div>
            );
          })}
          {fixed.size > 0 && (
            <p className="px-3 pt-1 pb-1.5 text-xs text-muted-foreground">Un precio fijo de la lista le gana a este. Se cambia en Precios.</p>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
