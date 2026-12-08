"use client";

import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { Plus, Trash2 } from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useAmountsHidden } from "@/contexts/PrivacyContext";
import { getErrorMessage, pickCategoryColor } from "@/lib/utils";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions, SheetSwitch } from "@/components/movimientos/FormSheet";
import { FIELD, FieldLabel, SegmentedToggle, SelectField } from "@/components/ui/form";
import { isBusiness } from "@/lib/account";
import { features } from "@/lib/features";
import type { Payee } from "@/components/business/types";
import ProductTour from "@/components/ProductTour";
import { EXPENSE_BUSINESS_STEPS } from "@/components/business/tours";
import type { Product } from "@/lib/sales";
import NewCategoryModal from "@/components/NewCategoryModal";
import { ParticipantPicker, type PickedParticipant } from "@/components/ParticipantPicker";
import BaseFields, { type CategoryOption } from "./BaseFields";
import CardPaymentSection, { type CardsState } from "./CardPaymentSection";
import SplitSection from "./SplitSection";
import { useReaccion } from "@/components/brand/ToodReaccion";
import { MotionList } from "@/components/ui/motion-list";
import {
  buildRequest, isCard, isInstallment, newDraft, periodLabel, validateDraft,
  type CreditCardLite, type ExpenseDraft, type SplitRow,
} from "./submit";

let stockSeq = 0;

export type ExpenseSaved =
  | { kind: "simple" }
  | { kind: "card"; card_id: number; statement_id: number; cardName: string; periodName: string; shared: boolean }
  | { kind: "shared"; people: number };

/**
 * Un solo formulario para cualquier egreso: simple, con tarjeta, compartido, o
 * con tarjeta y compartido.
 *
 * Es un solo formulario y no un menú que pregunte el tipo primero porque "con
 * tarjeta" y "compartido" no son excluyentes: un menú de tres opciones no puede
 * representar el gasto de tarjeta compartido sin inventar una cuarta, y además
 * le suma un toque al caso más común, que es el simple. Las dos preguntas van
 * abajo y arrancan en "Efectivo" / "No": un egreso simple se carga igual que
 * antes.
 *
 * Lo usan el `+` del dashboard (vía `/expenses?nuevo=1`) y el `+` de Egresos.
 * Los formularios de `/shared` y del resumen de tarjeta siguen siendo los suyos
 * por decisión del usuario.
 *
 * En edición sólo se muestran los campos base: convertir un egreso ya guardado
 * en uno de tarjeta o compartido no está soportado.
 */
export default function ExpenseFormModal({
  mode, initial, editId, categories, onCategoriesChanged, onSaved, onClose,
}: {
  mode: "create" | "edit";
  initial?: ExpenseDraft;
  editId?: number;
  categories: CategoryOption[];
  onCategoriesChanged: () => Promise<void>;
  onSaved: (result: ExpenseSaved) => void;
  onClose: () => void;
}) {
  const reaccionar = useReaccion();
  useAmountsHidden();
  const { appUser } = useAuth();
  // Un negocio no comparte gastos (eso es del hogar) y en cambio dice a quién
  // le pagó: el proveedor o empleado, que además propone su categoría.
  const business = isBusiness(appUser);
  const [payees, setPayees] = useState<Payee[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const selfRow = useCallback((): SplitRow | null => appUser
    ? { type: "self", user_id: appUser.id, member_name: appUser.display_name || appUser.email, contact: "", amount: "" }
    : null, [appUser]);

  const [draft, setDraft] = useState<ExpenseDraft>(() => {
    const d = initial ?? newDraft(format(new Date(), "yyyy-MM-dd"), selfRow());
    // Un link del bot con "pago=tarjeta" no puede dejar elegida una opción escondida.
    return business && !features.businessCards && d.pay === "card" ? { ...d, pay: "cash" } : d;
  });
  const [cardsState, setCardsState] = useState<CardsState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showCatForm, setShowCatForm] = useState(false);
  const [picker, setPicker] = useState<{ open: boolean; idx: number | null }>({ open: false, idx: null });

  // Todo cambio pasa por acá, para que las reglas que dependen de más de un
  // campo se apliquen siempre y no según qué control se tocó primero.
  const set = useCallback((patch: Partial<ExpenseDraft>) => {
    setError(null);
    setDraft(prev => {
      const next = { ...prev, ...patch };
      // El mes del resumen sigue a la fecha del gasto hasta que la persona lo
      // toca: después manda lo que eligió.
      if (!next.periodTouched && /^\d{4}-\d{2}-\d{2}$/.test(next.expense_date)) {
        next.period = next.expense_date.slice(0, 7);
      }
      // En dólares no hay cuotas: vuelve solo a un pago.
      if (next.currency === "USD" && next.plan === "installment") next.plan = "single";
      // Cuotas o compartido y recurrente no van juntos: el interruptor se apaga.
      if (next.recurring && ((next.pay === "card" && next.plan === "installment") || next.shared)) next.recurring = false;
      // Con tarjeta no hay stock (ver submit.ts): no puede quedar colgado.
      if (next.pay === "card" && next.stock_lines.length) next.stock_lines = [];
      return next;
    });
  }, []);

  // La fila "Vos" necesita al usuario, que puede llegar después del primer render.
  useEffect(() => {
    const self = selfRow();
    if (self && draft.rows.length === 0 && mode === "create") set({ rows: [self] });
  }, [selfRow, draft.rows.length, mode, set]);

  const loadCards = useCallback(async () => {
    setCardsState({ status: "loading" });
    try {
      const { data } = await api.get<CreditCardLite[]>("/credit-cards");
      setCardsState({ status: "ready", cards: data });
      // Con una sola tarjeta no hay nada que elegir.
      if (data.length === 1) setDraft(prev => (prev.card_id ? prev : { ...prev, card_id: String(data[0].id) }));
    } catch {
      setCardsState({ status: "error" });
    }
  }, []);

  // Las tarjetas se piden recién la primera vez que alguien elige "Tarjeta":
  // un egreso simple no hace ningún request de más.
  useEffect(() => {
    if (draft.pay === "card" && cardsState === null) loadCards();
  }, [draft.pay, cardsState, loadCards]);

  const cards = cardsState?.status === "ready" ? cardsState.cards : null;

  useEffect(() => {
    if (!business) return;
    api.get<Payee[]>("/payees").then(({ data }) => setPayees(data)).catch(() => setPayees([]));
    if (mode === "create") {
      api.get<Product[]>("/products").then(({ data }) => setProducts(data)).catch(() => setProducts([]));
    }
  }, [business, mode]);

  const newStockLine = () => ({ key: `s${++stockSeq}`, product_id: "", qty: "" });
  const setStockLine = (key: string, patch: Partial<ExpenseDraft["stock_lines"][number]>) =>
    set({ stock_lines: draft.stock_lines.map(l => (l.key === key ? { ...l, ...patch } : l)) });

  const pickPayee = (payee_id: string) => {
    const payee = payees.find(p => String(p.id) === payee_id);
    // La categoría habitual sólo llena un campo vacío: nunca pisa lo que la
    // persona ya eligió.
    const category = payee?.default_category_id && !draft.category_id
      ? { category_id: String(payee.default_category_id) } : {};
    set({ payee_id, ...category });
  };

  const applyPick = (idx: number | null, picked: PickedParticipant) => {
    const row: SplitRow =
      picked.kind === "member" || picked.kind === "user"
        ? { type: "member", user_id: picked.user_id, member_name: picked.member_name, contact: "", amount: "" }
        : picked.kind === "invite"
          ? { type: "external", user_id: null, member_name: picked.member_name, contact: picked.contact, amount: "" }
          : { type: "external", user_id: null, member_name: picked.member_name, contact: "", amount: "" };
    set({
      rows: idx === null
        ? [...draft.rows, row]
        : draft.rows.map((r, i) => (i === idx ? { ...row, amount: r.amount } : r)),
    });
    setPicker({ open: false, idx: null });
  };

  const handleAddCat = async (cat: { name: string; color: string; is_fixed: boolean }) => {
    const { data } = await api.post("/expenses/categories", cat);
    setShowCatForm(false);
    await onCategoriesChanged();
    set({ category_id: String(data.id) });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const problem = validateDraft(draft, { mode, cards });
    if (problem) { setError(problem); return; }

    const req = buildRequest(draft, mode, editId, { withPayee: business });
    setSaving(true);
    setError(null);
    try {
      const { data } = await api[req.method](req.url, req.body);
      if (req.kind === "card") {
        const card = cards?.find(c => String(c.id) === draft.card_id);
        onSaved({
          kind: "card",
          card_id: Number(draft.card_id),
          statement_id: data.statement_id,
          cardName: card ? card.alias : "tu tarjeta",
          periodName: periodLabel(draft.period),
          shared: draft.shared,
        });
      } else if (req.kind === "shared") {
        onSaved({ kind: "shared", people: draft.rows.length - 1 });
      } else {
        onSaved({ kind: "simple" });
      }
    } catch (err) {
      // No se cierra ni se pierde lo cargado: el backend guarda todo o nada,
      // así que un error acá significa que no quedó nada guardado.
      setError(getErrorMessage(err, "No se pudo guardar el egreso."));
      reaccionar("error", "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  };

  const create = mode === "create";
  const blockedByCards = create && isCard(draft) && (!cards || cards.length === 0);

  return (
    <>
      <FormSheet title={create ? "Nuevo egreso" : "Editar egreso"} onClose={onClose}>
          <form noValidate onSubmit={handleSubmit} className={FORM_SHEET_FORM}>
            <div className={FORM_SHEET_BODY}>
            {business && create && <ProductTour tourId="expense-business" steps={EXPENSE_BUSINESS_STEPS} />}
            <BaseFields
              draft={draft}
              set={set}
              categories={categories}
              onNewCategory={() => setShowCatForm(true)}
              hideCategory={create && isCard(draft) && draft.currency === "USD"}
              amountLabel={create && isInstallment(draft) ? "Monto por cuota" : "Monto"}
              descriptionRequired={create && (isCard(draft) || draft.shared || draft.recurring)}
              leading={business ? (
                <div data-tour="expense-payee">
                  <label className="text-xs font-medium text-muted-foreground">
                    Proveedor o empleado <span className="font-normal">(opcional)</span>
                  </label>
                  <SelectField
                    value={draft.payee_id}
                    onChange={pickPayee}
                    placeholder={payees.length ? "Ninguno" : "Todavía no cargaste ninguno"}
                    options={payees.map(p => ({ value: String(p.id), label: p.name }))} />
                </div>
              ) : undefined}
            />

            {create && (
              <>
                {/* Un negocio sin tarjetas (lib/features.ts) no elige cómo pagó: es efectivo o débito. */}
                {(!business || features.businessCards) && (
                <MotionList className="space-y-2 pt-1">
                  <FieldLabel>Pago</FieldLabel>
                  <SegmentedToggle
                    ariaLabel="Pago"
                    value={draft.pay}
                    onChange={pay => set({ pay })}
                    options={[
                      { value: "cash", label: "Efectivo o débito" },
                      { value: "card", label: "Tarjeta" },
                    ]}
                  />
                  {isCard(draft) && cardsState && (
                    <CardPaymentSection draft={draft} set={set} cardsState={cardsState} onRetry={loadCards} />
                  )}
                </MotionList>
                )}

                {/* Recurrente: nace confirmado y el mes siguiente queda a confirmar
                    con este monto. Con cuotas o compartido no se puede (todavía). */}
                <SheetSwitch
                  checked={draft.recurring}
                  disabled={isInstallment(draft) || draft.shared}
                  onChange={() => set({ recurring: !draft.recurring })}
                  title="Se repite todos los meses"
                >
                  <span className="block text-[13px] leading-snug text-muted-foreground">
                    {isInstallment(draft)
                      ? "En cuotas no se puede: las cuotas ya se repiten solas."
                      : draft.shared
                        ? "Compartido todavía no se puede hacer recurrente."
                        : draft.recurring
                          ? "El mes que viene aparece con este monto para que lo confirmes o lo cambies."
                          : "Una suscripción, el alquiler, el gimnasio."}
                  </span>
                </SheetSwitch>

                {/* Una compra de mercadería que entra al stock ("12 Coca-Cola"):
                    sólo un negocio y sólo con pago simple (ver submit.ts). */}
                {business && !isCard(draft) && (
                  <MotionList className="space-y-2" data-tour="expense-stock">
                    <FieldLabel>¿Entra al stock?</FieldLabel>
                    <SegmentedToggle
                      ariaLabel="¿Entra al stock?"
                      value={draft.stock_lines.length ? "yes" : "no"}
                      onChange={v => set({ stock_lines: v === "yes" ? [newStockLine()] : [] })}
                      options={[
                        { value: "no", label: "No" },
                        { value: "yes", label: "Sí" },
                      ]}
                    />
                    {draft.stock_lines.length > 0 && (
                      <MotionList className="space-y-2">
                        {products.length === 0 && (
                          <p className="text-xs text-muted-foreground">
                            Todavía no hay productos: cargalos en Productos.
                          </p>
                        )}
                        {draft.stock_lines.map(l => (
                          <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_5.5rem_auto] items-start gap-2" data-testid="stock-line">
                            <SelectField
                              value={l.product_id} onChange={product_id => setStockLine(l.key, { product_id })}
                              placeholder="Producto"
                              options={products.map(p => ({ value: String(p.id), label: p.name }))} />
                            <input type="text" inputMode="decimal" pattern="[0-9.,]*"
                              className={FIELD} placeholder="Cant." aria-label="Cantidad que entra"
                              value={l.qty} onChange={e => setStockLine(l.key, { qty: e.target.value })} />
                            <button type="button" title="Quitar" aria-label="Quitar producto"
                              onClick={() => set({ stock_lines: draft.stock_lines.filter(x => x.key !== l.key) })}
                              className="mt-1 p-2.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-accent">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                        <button type="button" onClick={() => set({ stock_lines: [...draft.stock_lines, newStockLine()] })}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                          <Plus className="w-3.5 h-3.5" /> Otro producto
                        </button>
                      </MotionList>
                    )}
                  </MotionList>
                )}

                {!business && (
                <MotionList className="space-y-2">
                  <FieldLabel>¿Lo compartís?</FieldLabel>
                  <SegmentedToggle
                    ariaLabel="¿Lo compartís?"
                    value={draft.shared ? "yes" : "no"}
                    onChange={v => set({ shared: v === "yes" })}
                    options={[
                      { value: "no", label: "No" },
                      { value: "yes", label: "Sí" },
                    ]}
                  />
                  {draft.shared && (
                    <SplitSection draft={draft} set={set} onPick={idx => setPicker({ open: true, idx })} />
                  )}
                </MotionList>
                )}
              </>
            )}

            {error && (
              <p role="alert" className="text-xs text-rose-700 bg-rose-50 rounded-lg px-3 py-2">{error}</p>
            )}

            </div>
            <FormSheetActions onCancel={onClose} saving={saving} disabled={blockedByCards}
              label="Guardar egreso" data-tour="expense-save" />
          </form>
      </FormSheet>

      {/* Fuera del <form>: el buscador del picker no frena el Enter, y adentro
          del form guardaría el egreso a mitad de elegir. Y fuera de la hoja, para
          ubicarse contra la pantalla (ver FormSheet). */}
      <ParticipantPicker
        open={picker.open}
        onClose={() => setPicker({ open: false, idx: null })}
        onPick={p => applyPick(picker.idx, p)}
        excludeUserIds={draft.rows.map(r => r.user_id).filter((id): id is number => id !== null)}
      />

      {/* Fuera del fondo del modal: si quedara adentro, tocar el fondo de este
          sub-modal subiría hasta el fondo del formulario y lo cerraría entero. */}
      {showCatForm && (
        <NewCategoryModal
          initialColor={pickCategoryColor(categories.map(c => c.color))}
          onSave={handleAddCat}
          onClose={() => setShowCatForm(false)}
        />
      )}
    </>
  );
}

