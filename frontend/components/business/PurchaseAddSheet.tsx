"use client";

import { useEffect, useState } from "react";
import api from "@/lib/api";
import { foldText, getErrorMessage, parseAmount } from "@/lib/utils";
import { qtyQuestion, type Product } from "@/lib/sales";
import { FIELD, FieldLabel } from "@/components/ui/form";
import { ChoiceChips } from "@/components/ui/choice-chips";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";
import {
  addPurchaseItem, createPurchaseList, otherListsWith, usePurchaseLists, type PurchaseList,
} from "@/lib/purchases";
import type { Payee } from "./types";

const NEW = "nueva";

type ProductLike = Pick<Product, "id" | "name" | "unit"> & { purchase_list_id?: number | null };

/**
 * Sumar algo a una lista de compras: un producto (desde la lista o desde el
 * aviso de Inicio) o algo anotado a mano, como un insumo. Con `listId` la lista
 * ya está elegida; si no, se elige (la del producto primero) o se crea una.
 * Un producto que ya está en otra lista pregunta si pasarlo o dejarlo en las dos.
 */
export function PurchaseAddSheet({ product, listId, stacked, onDone, onClose }: {
  product?: ProductLike | null;
  listId?: number;
  stacked?: boolean;
  onDone: (list: PurchaseList) => void;
  onClose: () => void;
}) {
  const { lists, loaded } = usePurchaseLists();
  const [description, setDescription] = useState("");
  const [qtyText, setQtyText] = useState("");
  const [chosen, setChosen] = useState<string>("");
  const [newName, setNewName] = useState("");
  const [move, setMove] = useState<boolean | null>(null);
  const [payees, setPayees] = useState<Payee[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // La lista de siempre del producto, si sigue existiendo; si no, la única que haya.
  useEffect(() => {
    if (listId || !loaded || chosen) return;
    const own = lists.find(l => l.id === product?.purchase_list_id);
    setChosen(own ? String(own.id) : lists.length ? String(lists[0].id) : NEW);
  }, [listId, loaded, lists, product, chosen]);

  const creating = !listId && (chosen === NEW || (loaded && lists.length === 0));
  useEffect(() => {
    if (!creating || payees.length) return;
    api.get<Payee[]>("/payees").then(r => setPayees(r.data)).catch(() => {});
  }, [creating, payees.length]);

  const target = listId ?? (creating ? null : Number(chosen) || null);
  const others = product && target ? otherListsWith(lists, product.id, target) : [];
  const already = product && target ? lists.find(l => l.id === target)?.items.find(i => i.product_id === product.id) : undefined;
  const taken = new Set(lists.map(l => foldText(l.name)));
  const suggestions = payees.filter(p => p.kind !== "empleado" && !taken.has(foldText(p.name))).slice(0, 6);
  const targetName = creating ? newName.trim() : lists.find(l => l.id === target)?.name ?? "";

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const list = creating ? await createPurchaseList(newName.trim()) : lists.find(l => l.id === target)!;
      const qty = qtyText.trim() ? parseAmount(qtyText) : null;
      await addPurchaseItem(list.id, product
        ? { product_id: product.id, qty, move: move ?? false }
        : { description: description.trim(), qty });
      onDone(list);
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo agregar"));
      setSaving(false);
    }
  };

  const ready = (product || description.trim()) && (creating ? !!newName.trim() : !!target)
    && (others.length === 0 || move !== null);

  return (
    <FormSheet title={product ? `Reponer ${product.name}` : "Anotar otra cosa"} onClose={onClose} stacked={stacked}>
      <form onSubmit={e => { e.preventDefault(); save(); }} className={FORM_SHEET_FORM}>
        <div className={FORM_SHEET_BODY}>
          {!product && (
            <div>
              <FieldLabel>Qué hay que comprar</FieldLabel>
              <input className={FIELD} autoFocus required maxLength={120} aria-label="Qué hay que comprar"
                placeholder="Bolsas, servilletas, harina…"
                value={description} onChange={e => setDescription(e.target.value)} />
            </div>
          )}
          <div>
            <FieldLabel hint="(opcional)">{product ? qtyQuestion(product.unit, "pedís") : "Cuánto"}</FieldLabel>
            <input className={FIELD} type="text" inputMode="decimal" pattern="[0-9.,]*" aria-label={product ? qtyQuestion(product.unit, "pedís") : "Cuánto"}
              autoFocus={!!product} placeholder={product?.unit === "kg" ? "5" : "24"}
              value={qtyText} onChange={e => setQtyText(e.target.value)} />
          </div>

          {!listId && loaded && lists.length > 0 && (
            <div>
              <FieldLabel>En qué lista</FieldLabel>
              <ChoiceChips ariaLabel="En qué lista" wrap value={chosen} onChange={v => { setChosen(v); setMove(null); }}
                options={[...lists.map(l => ({ value: String(l.id), label: l.name })), { value: NEW, label: "Nueva lista" }]} />
            </div>
          )}
          {creating && (
            <div>
              <FieldLabel>{lists.length ? "Nombre de la lista nueva" : "Creá una lista: ¿dónde lo comprás?"}</FieldLabel>
              <input className={FIELD} required maxLength={60} aria-label="Nombre de la lista"
                placeholder="Mayorista, Distribuidora Norte…" value={newName} onChange={e => setNewName(e.target.value)} />
              {suggestions.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2 px-0.5">
                  {suggestions.map(p => (
                    <button key={p.id} type="button" onClick={() => setNewName(p.name)}
                      className={`h-10 px-4 rounded-full border text-[15px] font-medium transition-colors ${newName === p.name ? "bg-ink text-background border-ink" : "bg-card border-border text-foreground"}`}>
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {others.length > 0 && (
            <div className="rounded-[22px] bg-accent border border-[#CFC9E4] p-3">
              <p className="px-1 pb-2 text-[15px] text-foreground">
                Ya está en {others.map(o => o.name).join(" y ")}.
              </p>
              <ChoiceChips ariaLabel="Mover o dejar en las dos" wrap value={move === null ? "" : move ? "mover" : "dejar"}
                onChange={v => setMove(v === "mover")}
                options={[
                  { value: "mover", label: `Pasarlo a ${targetName || "esta"}` },
                  { value: "dejar", label: others.length > 1 ? "Dejarlo en todas" : "Dejarlo en las dos" },
                ]} />
            </div>
          )}
          {already && (
            <p className="px-1.5 text-sm text-muted-foreground">Ya está en esta lista: se cambia la cantidad.</p>
          )}
        </div>
        {error && <p role="alert" className="mx-3.5 mb-1 text-sm text-destructive">{error}</p>}
        <FormSheetActions onCancel={onClose} saving={saving} disabled={!ready}
          label={creating ? "Crear lista y agregar" : targetName ? `Agregar a ${targetName}` : "Agregar"} />
      </form>
    </FormSheet>
  );
}
