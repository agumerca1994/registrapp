"use client";

import { useMemo, useState } from "react";
import { Plus, ScanBarcode, Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { FIRST_LIST_HREF, needsFirstList } from "@/lib/price-lists";
import api from "@/lib/api";
import { cleanCode, generateEan13 } from "@/lib/barcode";
import { applyPhoto, PhotoPicker, type PhotoDraft } from "@/components/business/ProductPhoto";
import { foldText, getErrorMessage, parseAmount } from "@/lib/utils";
import { DateField, FIELD, FieldLabel, FormGrid, SegmentedToggle } from "@/components/ui/form";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";
import { BarcodeScanner, type ScanResult } from "@/components/business/BarcodeScanner";
import type { StockLevel } from "@/components/business/types";
import { businessToday, productByCode, qtyQuestion, qtyWithUnit, type Product } from "@/lib/sales";
import { UNIT_LABELS } from "@/components/business/ProductFormModal";

type Kind = Product["kind"];


/**
 * "Entró mercadería o produje": sumar stock, y si el producto no existe,
 * crearlo en el mismo paso. Antes eran dos viajes (crear el producto con el
 * +, y después cargarle la producción desde otro botón).
 *
 * Lo elaborado se "produce" y lo de reventa "entra": el tipo del producto
 * decide qué movimiento se guarda y cómo se llaman los campos. Un producto
 * nuevo sin cantidad se crea sin stock, que es como se carga lo que se hace
 * por pedido.
 */
export function StockInForm({ products, levels, productId, initialCode, canCreate, onSaved, onClose }: {
  products: Product[];
  levels: Record<number, StockLevel>;
  productId?: number;
  /** Un código escaneado que no es de ningún producto: se crea con él. */
  initialCode?: string;
  /** Un empleado mueve stock pero no crea productos. */
  canCreate: boolean;
  onSaved: (result: { product: Product; text: string; created: boolean }) => void | Promise<void>;
  onClose: () => void;
}) {
  const active = useMemo(() => products.filter(p => p.is_active), [products]);
  const [selected, setSelected] = useState<Product | null>(() => active.find(p => p.id === productId) ?? null);
  const [query, setQuery] = useState("");
  const router = useRouter();
  const [creating, setCreating] = useState(!!initialCode && canCreate);
  const [newKind, setNewKind] = useState<Kind>(initialCode ? "reventa" : "elaborado");
  const [newUnit, setNewUnit] = useState<Product["unit"]>("unidad");
  const [newPrice, setNewPrice] = useState("");
  const [newCode, setNewCode] = useState(initialCode ?? "");
  const [newPhoto, setNewPhoto] = useState<PhotoDraft | null>(null);
  const [scanning, setScanning] = useState(false);
  const [qty, setQty] = useState("");
  const [day, setDay] = useState(businessToday());
  const [showExpiry, setShowExpiry] = useState(false);
  const [expires, setExpires] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const kind: Kind | null = creating ? newKind : selected?.kind ?? null;
  const produced = kind === "elaborado";
  const unit: Product["unit"] = creating ? newUnit : selected?.unit ?? "unidad";
  const qtyText = (n: number | string) => qtyWithUnit(n, unit);
  // Un elaborado nuevo va con su precio de venta; lo de reventa, con su costo
  // (las listas le suman su margen). Ver ProductFormModal.
  const priceLabel = `${newKind === "elaborado" ? "Precio de venta" : "Costo"}${
    newUnit === "kg" ? " del kilo" : newUnit === "porcion" ? " de la porción" : ""}`;
  const question = qtyQuestion(unit, produced ? "hiciste" : "entraron");
  const term = foldText(query.trim());
  const matches = term ? active.filter(p => foldText(p.name).includes(term) || p.barcode === query.trim()) : active;
  const exact = active.some(p => foldText(p.name) === term);
  const amount = parseAmount(qty || "0");
  const takenCodes = products.flatMap(p => (p.barcode ? [p.barcode] : []));

  const pick = (p: Product) => { setSelected(p); setCreating(false); setQuery(""); setError(""); };
  const startCreate = () => { setCreating(true); setSelected(null); setError(""); };
  const reset = () => { setSelected(null); setCreating(false); setNewCode(""); setNewPrice(""); setNewUnit("unidad"); setNewPhoto(null); setError(""); };

  const onScan = (code: string): ScanResult | void => {
    if (creating) { setNewCode(code); setScanning(false); return; }
    const p = productByCode(products, code);
    if (p && p.is_active) { pick(p); setScanning(false); return; }
    if (p) return { tone: "warn", text: `${p.name} está archivado. Restauralo para cargarle stock.` };
    if (!canCreate) return { tone: "warn", text: "Ese código no está en tus productos. Lo carga el dueño o un socio." };
    setNewCode(code);
    setNewKind("reventa");
    startCreate();
    setScanning(false);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected && !(creating && query.trim())) {
      setError(creating ? "Poné el nombre del producto." : "Elegí el producto.");
      return;
    }
    if (!creating && !(amount > 0)) { setError("Poné una cantidad mayor a cero."); return; }
    if (creating && qty.trim() && !(amount > 0)) { setError("La cantidad tiene que ser mayor a cero, o dejala vacía."); return; }
    if (showExpiry && expires && expires < day) { setError("El vencimiento no puede ser antes de la fecha."); return; }
    setSaving(true);
    setError("");
    let product = selected;
    let created = false;
    let photoFailed = false;
    try {
      if (creating) {
        const { data } = await api.post<Product>("/products", {
          name: query.trim(), kind: newKind, unit: newUnit,
          ...(newKind === "elaborado"
            ? { pricing: "precio", price: newPrice.trim() ? parseAmount(newPrice) : null }
            : { cost: newPrice.trim() ? parseAmount(newPrice) : null }),
          barcode: cleanCode(newCode) || null,
        });
        product = data;
        created = true;
        // La foto no frena la carga: si falla, se avisa y se pone desde Editar.
        if (newPhoto?.blob) {
          try { product = await applyPhoto(data, newPhoto); } catch { photoFailed = true; }
        }
      }
      if (amount > 0) {
        await api.post("/stock/movements", {
          product_id: product!.id, kind: product!.kind === "elaborado" ? "produccion" : "compra",
          qty: amount, movement_date: day, notes: notes.trim() || null,
          expires_on: showExpiry && expires ? expires : null,
        });
      }
      const text = (created
        ? (amount > 0 ? `${product!.name} creado, con ${qtyText(amount)}` : `${product!.name} creado`)
        : product!.kind === "elaborado" ? "Producción cargada" : "Ingreso cargado")
        + (photoFailed ? ". La foto no se pudo subir: ponela desde Editar" : "");
      await onSaved({ product: product!, text, created });
      if (created && !initialCode && await needsFirstList(product!)) router.push(FIRST_LIST_HREF);
    } catch (err) {
      // Si el producto se creó y lo que falló fue el stock, queda elegido:
      // reintentar no lo crea dos veces.
      if (created && product) { setSelected(product); setCreating(false); setQuery(""); }
      setError(created
        ? `Se creó ${product!.name}, pero no se pudo sumar el stock. ${getErrorMessage(err, "")}`.trim()
        : getErrorMessage(err, "No se pudo guardar"));
      setSaving(false);
    }
  };

  const title = kind === "elaborado" ? "Produje" : "Entró mercadería";
  const label = creating
    ? (amount > 0 ? `Crear y sumar ${qtyText(amount)}` : "Crear producto")
    : "Guardar";
  const stockOf = (p: Product) => {
    const l = levels[p.id];
    return p.track_stock && l ? `Hay ${qtyWithUnit(l.on_hand, p.unit)}` : null;
  };

  return (
    <>
      <FormSheet title={title} onClose={onClose}>
        <form noValidate onSubmit={save} className={FORM_SHEET_FORM}>
          <div className={FORM_SHEET_BODY}>
            <div>
              <FieldLabel>{creating ? "Producto nuevo" : "Producto"}</FieldLabel>
              {selected ? (
                <div className="flex items-center gap-2 min-h-[52px] rounded-[18px] bg-white/70 border border-white/80 pl-4 pr-1.5" data-testid="stock-in-product">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-[15.5px] text-foreground truncate">{selected.name}</span>
                    {stockOf(selected) && <span className="block text-sm text-muted-foreground">{stockOf(selected)}</span>}
                  </span>
                  {!productId && (
                    <button type="button" onClick={reset} aria-label="Elegir otro producto"
                      className="w-10 h-10 shrink-0 rounded-full text-muted-foreground flex items-center justify-center active:bg-ink/[0.06]">
                      <X className="w-[18px] h-[18px]" />
                    </button>
                  )}
                </div>
              ) : (
                <div className="relative">
                  {!creating && <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 mt-0.5 w-4 h-4 text-muted-foreground pointer-events-none" />}
                  <input className={`${FIELD} ${creating ? "" : "pl-10"} pr-12`} maxLength={120}
                    aria-label={creating ? "Nombre" : "Buscar un producto"} autoFocus
                    placeholder={creating ? (newKind === "elaborado" ? "Empanada de carne" : "Coca-Cola 1,5 L") : "Buscá o escribí uno nuevo"}
                    value={query} onChange={e => { setQuery(e.target.value); setError(""); }} />
                  {!creating && (
                    <button type="button" onClick={() => setScanning(true)} aria-label="Escanear el código"
                      className="absolute right-1 top-1/2 -translate-y-1/2 mt-0.5 w-11 h-11 rounded-full text-[#3B2FB3] flex items-center justify-center active:bg-ink/[0.06]">
                      <ScanBarcode className="w-5 h-5" />
                    </button>
                  )}
                </div>
              )}

              {!selected && !creating && (matches.length > 0 || (canCreate && term && !exact)) && (
                <div role="listbox" aria-label="Productos" className="mt-1.5 max-h-[232px] overflow-y-auto overscroll-contain rounded-[18px] bg-white/70 border border-white/80 divide-y divide-ink/[0.07]">
                  {matches.slice(0, 30).map(p => (
                    <button type="button" role="option" aria-selected={false} key={p.id} onClick={() => pick(p)}
                      className="w-full min-h-[48px] px-4 flex items-center justify-between gap-3 text-left active:bg-ink/[0.04]">
                      <span className="font-medium text-[15px] text-foreground truncate">{p.name}</span>
                      {stockOf(p) && <span className="text-sm text-muted-foreground shrink-0">{stockOf(p)}</span>}
                    </button>
                  ))}
                  {canCreate && term && !exact && (
                    <button type="button" role="option" aria-selected={false} onClick={startCreate}
                      className="w-full min-h-[48px] px-4 flex items-center gap-2 text-left font-semibold text-[15px] text-[#3B2FB3] active:bg-ink/[0.04]">
                      <Plus className="w-4 h-4 shrink-0" />
                      <span className="truncate">Crear «{query.trim()}»</span>
                    </button>
                  )}
                </div>
              )}
              {!selected && !creating && term && matches.length === 0 && !canCreate && (
                <p className="mt-1.5 px-1.5 text-sm text-muted-foreground">No hay un producto con ese nombre. Los crea el dueño o un socio.</p>
              )}
            </div>

            {creating && (
              <div className="rounded-[22px] bg-accent/60 border border-[#CFC9E4] p-3 space-y-3" data-testid="new-product">
                {/* La foto al lado del tipo: el nombre ya es lo que se buscó arriba. */}
                <div className="flex items-start gap-3">
                  <PhotoPicker url={newPhoto?.url ?? null} onChange={setNewPhoto} size={80} />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex justify-end -mt-1">
                      <button type="button" onClick={reset} className="shrink-0 min-h-[40px] px-1.5 text-sm font-semibold text-muted-foreground">
                        No crear
                      </button>
                    </div>
                    <SegmentedToggle<Kind>
                      ariaLabel="Tipo de producto"
                      value={newKind}
                      onChange={setNewKind}
                      options={[{ value: "elaborado", label: "Elaborado" }, { value: "reventa", label: "Reventa" }]}
                    />
                  </div>
                </div>
                <div>
                  <FieldLabel>Se vende por</FieldLabel>
                  <SegmentedToggle<Product["unit"]>
                    ariaLabel="Se vende por"
                    value={newUnit}
                    onChange={setNewUnit}
                    options={(Object.keys(UNIT_LABELS) as Product["unit"][]).map(u => ({ value: u, label: UNIT_LABELS[u] }))}
                  />
                </div>
                <FormGrid>
                  <div>
                    <FieldLabel hint="(opcional)">{priceLabel}</FieldLabel>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 mt-0.5 text-muted-foreground pointer-events-none">$</span>
                      <input type="text" inputMode="decimal" pattern="[0-9.,]*" className={`${FIELD} !pl-7`} aria-label={priceLabel}
                        placeholder="1.000" value={newPrice} onChange={e => setNewPrice(e.target.value)} />
                    </div>
                  </div>
                  <div>
                    <FieldLabel hint="(opcional)">Código</FieldLabel>
                    <div className="relative">
                      <input className={`${FIELD} pr-12`} maxLength={64} aria-label="Código del producto" inputMode="numeric"
                        autoCapitalize="off" autoCorrect="off" spellCheck={false}
                        value={newCode} onChange={e => setNewCode(e.target.value)} />
                      <button type="button" onClick={() => setScanning(true)} aria-label="Escanear o generar el código"
                        className="absolute right-1 top-1/2 -translate-y-1/2 mt-0.5 w-11 h-11 rounded-full text-[#3B2FB3] flex items-center justify-center active:bg-ink/[0.06]">
                        <ScanBarcode className="w-5 h-5" />
                      </button>
                    </div>
                  </div>
                </FormGrid>
              </div>
            )}

            <FormGrid>
              <div>
                <FieldLabel hint={creating ? "(opcional)" : undefined}>{question}</FieldLabel>
                <input type="text" inputMode="decimal" pattern="[0-9.,]*" className={FIELD}
                  aria-label={question} autoFocus={!!productId}
                  value={qty} onChange={e => setQty(e.target.value)} />
              </div>
              <div>
                <FieldLabel>{produced ? "Fecha de producción" : "Fecha"}</FieldLabel>
                <DateField value={day} onChange={setDay} />
              </div>
            </FormGrid>
            {showExpiry && (
              <div>
                <OptionalLabel label="Fecha de vencimiento" onRemove={() => { setShowExpiry(false); setExpires(""); }} />
                <DateField value={expires} onChange={setExpires} />
              </div>
            )}
            {showNotes && (
              <div>
                <OptionalLabel label="Nota" onRemove={() => { setShowNotes(false); setNotes(""); }} />
                <input className={FIELD} maxLength={255} aria-label="Nota" autoFocus value={notes} onChange={e => setNotes(e.target.value)} />
              </div>
            )}
            {(!showExpiry || !showNotes) && (
              <div className="flex flex-wrap gap-x-4">
                {!showExpiry && (
                  <button type="button" onClick={() => setShowExpiry(true)}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-1.5 text-[15px] font-semibold text-[#3B2FB3]">
                    <Plus className="w-4 h-4" /> Vencimiento
                  </button>
                )}
                {!showNotes && (
                  <button type="button" onClick={() => setShowNotes(true)}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-1.5 text-[15px] font-semibold text-[#3B2FB3]">
                    <Plus className="w-4 h-4" /> Nota
                  </button>
                )}
              </div>
            )}
          </div>
          {error && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error}</p>}
          <FormSheetActions onCancel={onClose} saving={saving} label={label} />
        </form>
      </FormSheet>
      {/* Hermano de la hoja, no adentro: ver BarcodeScanner. */}
      {scanning && (
        <BarcodeScanner stacked title="Escaneá el código"
          hint={creating ? "El del envase, o generá uno si no tiene." : "Elegís el producto por su código."}
          onGenerate={creating ? () => generateEan13(takenCodes) : undefined}
          onClose={() => setScanning(false)} onCode={onScan} />
      )}
    </>
  );
}

/** El rótulo de un campo que se agregó con "+": con su X para sacarlo sin cancelar todo. */
export function OptionalLabel({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <FieldLabel>{label}</FieldLabel>
      <button type="button" onClick={onRemove} aria-label={`Quitar ${label.toLowerCase()}`}
        className="-my-2 inline-flex items-center gap-1 min-h-[36px] px-1.5 text-sm font-semibold text-muted-foreground">
        <X className="w-3.5 h-3.5" /> Quitar
      </button>
    </div>
  );
}
