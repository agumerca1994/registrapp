"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink, Store } from "lucide-react";
import api from "@/lib/api";
import { formatARS, getErrorMessage } from "@/lib/utils";
import { SITE_URL } from "@/lib/site";
import type { PriceList, ProductPrice } from "@/lib/price-lists";
import type { Product } from "@/lib/sales";
import { FIELD, FieldLabel } from "@/components/ui/form";
import { FORM_SHEET_BODY, FORM_SHEET_FORM, FormSheet, FormSheetActions } from "@/components/movimientos/FormSheet";

/** Hasta cuántos productos van escritos en el mensaje; el resto, en el link. */
const MESSAGE_LINES = 30;

export function catalogUrl(token: string): string {
  const base = SITE_URL || (typeof window !== "undefined" ? window.location.origin : "");
  return `${base}/c/${token}`;
}

/** El mensaje para pegar en WhatsApp (o en una lista de difusión): los
 *  productos con su precio en esta lista, y el link para pedir. */
export function catalogMessage(list: PriceList, products: Product[], prices: Map<number, ProductPrice>): string {
  const money = (v: number | string) => formatARS(v).replace(/,00$/, "");
  const priced = products.filter(p => {
    const pp = prices.get(p.id);
    return pp && pp.source !== "afuera" && pp.price !== null && pp.price !== "";
  });
  const unit = (p: Product) => (p.unit === "kg" ? " el kilo" : p.unit === "porcion" ? " la porción" : "");
  const lines = priced.slice(0, MESSAGE_LINES).map(p => `• ${p.name}: ${money(prices.get(p.id)!.price!)}${unit(p)}`);
  const more = priced.length > MESSAGE_LINES ? `\n…y ${priced.length - MESSAGE_LINES} más en el link.` : "";
  return `Te paso nuestros productos y precios:\n\n${lines.join("\n")}${more}\n\nMirá las fotos y armá tu pedido acá: ${catalogUrl(list.catalog_token!)}`;
}

// La característica no se sabe cuánto mide (2 a 4 cifras): no se parte.
const formatPhone = (p: string) => p.replace(/^\+549(\d+)$/, "+54 9 $1");

function CopyPill({ value, label, primary = false, testId }: { value: string; label: string; primary?: boolean; testId?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" data-testid={testId}
      onClick={() => { navigator.clipboard?.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
      className={`min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-full text-[15px] font-semibold active:scale-[0.97] transition-transform duration-100 ${
        primary ? "bg-ink text-background" : "bg-card border border-border text-foreground"}`}>
      {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
      {copied ? "Copiado" : label}
    </button>
  );
}

/**
 * El catálogo de una lista: prenderlo, copiar el mensaje con el link para
 * mandarlo por WhatsApp (a un cliente o a una lista de difusión del teléfono
 * del dueño), y a qué WhatsApp llegan los pedidos. El número del bot nunca
 * manda difusiones: las bloquearía WhatsApp y se caería el bot para todos.
 */
export function CatalogCard({ list, products, prices, onChanged }: {
  list: PriceList;
  products: Product[];
  prices: Map<number, ProductPrice>;
  onChanged: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editingPhone, setEditingPhone] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const shared = !!list.catalog_token;

  const call = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await onChanged();
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo guardar"));
    } finally {
      setBusy(false);
      setConfirmOff(false);
    }
  };

  if (!list.is_active) return null;

  return (
    <div className="rounded-[26px] bg-card border border-border px-4 pt-3.5 pb-3" data-testid="catalog-card">
      <div className="flex items-center gap-2">
        <Store className="w-[18px] h-[18px] text-[#3B2FB3]" />
        <p className="font-semibold text-[15.5px] text-foreground">{shared ? "Catálogo compartido" : "Catálogo"}</p>
      </div>

      {!shared ? (
        <>
          <p className="mt-1 text-[15px] leading-snug text-[#4A4658]">
            Un link con tus productos, sus fotos y los precios de esta lista. Tus clientes arman el pedido y te llega por WhatsApp.
          </p>
          <button type="button" disabled={busy} onClick={() => call(() => api.put(`/price-lists/${list.id}/catalog`, {}))}
            className="mt-2.5 min-h-[44px] px-4 rounded-full bg-ink text-background text-[15px] font-semibold disabled:opacity-50 active:scale-[0.97] transition-transform duration-100">
            Compartir como catálogo
          </button>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground break-all">{catalogUrl(list.catalog_token!)}</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <CopyPill primary label="Copiar mensaje" value={catalogMessage(list, products, prices)} testId="catalog-copy-message" />
            <CopyPill label="Copiar link" value={catalogUrl(list.catalog_token!)} />
            <a href={catalogUrl(list.catalog_token!)} target="_blank" rel="noopener noreferrer"
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-full text-[15px] font-semibold text-[#3B2FB3]">
              Ver <ExternalLink className="w-4 h-4" />
            </a>
          </div>
          <p className="mt-2 text-xs leading-snug text-muted-foreground">
            El mensaje trae los productos con su precio y el link. Pegalo en un chat o en una lista de difusión de tu WhatsApp.
          </p>

          <div className="mt-2.5 pt-2 border-t border-border flex items-center justify-between gap-3 text-sm">
            <span className={list.catalog_phone ? "text-[#4A4658]" : "text-[#B45309]"}>
              {list.catalog_phone
                ? <>Los pedidos llegan a <span className="tabular-nums">{formatPhone(list.catalog_phone)}</span></>
                : "Sin WhatsApp para pedidos: se ve, pero no se puede pedir."}
            </span>
            <button type="button" onClick={() => setEditingPhone(true)} className="shrink-0 min-h-[40px] font-semibold text-[#3B2FB3]">
              {list.catalog_phone ? "Cambiar" : "Agregar"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-x-4">
            <button type="button" disabled={busy}
              onClick={() => call(() => api.put(`/price-lists/${list.id}/catalog`, { regenerate: true }))}
              className="min-h-[40px] text-sm font-semibold text-muted-foreground disabled:opacity-50">
              Cambiar el link
            </button>
            {confirmOff ? (
              <span className="inline-flex items-center gap-3 text-sm">
                <span className="text-muted-foreground">¿Dejar de compartirlo? El link deja de andar.</span>
                <button type="button" disabled={busy} onClick={() => call(() => api.delete(`/price-lists/${list.id}/catalog`))}
                  className="min-h-[40px] font-semibold text-destructive">Sí</button>
              </span>
            ) : (
              <button type="button" onClick={() => setConfirmOff(true)} className="min-h-[40px] text-sm font-semibold text-muted-foreground">
                Dejar de compartir
              </button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert" className="mt-1 text-sm text-destructive">{error}</p>}

      {editingPhone && (
        <PhoneSheet initial={list.catalog_phone ?? ""} onClose={() => setEditingPhone(false)}
          onSave={async phone => {
            await api.put(`/price-lists/${list.id}/catalog`, { phone });
            setEditingPhone(false);
            await onChanged();
          }} />
      )}
    </div>
  );
}

function PhoneSheet({ initial, onSave, onClose }: {
  initial: string;
  onSave: (phone: string) => Promise<void>;
  onClose: () => void;
}) {
  const [phone, setPhone] = useState(initial ? formatPhone(initial) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return (
    <FormSheet title="WhatsApp para pedidos" onClose={onClose}>
      <form className={FORM_SHEET_FORM} onSubmit={async e => {
        e.preventDefault();
        setSaving(true);
        setError("");
        try { await onSave(phone); } catch (err) { setError(getErrorMessage(err, "No se pudo guardar")); setSaving(false); }
      }}>
        <div className={FORM_SHEET_BODY}>
          <div>
            <FieldLabel>Número</FieldLabel>
            <input className={FIELD} type="tel" inputMode="tel" autoFocus required aria-label="Número de WhatsApp"
              placeholder="351 123 4567" value={phone} onChange={e => setPhone(e.target.value)} />
            <p className="mt-1 px-1.5 text-sm text-muted-foreground">El del negocio, o el tuyo. Con característica, sin 0 ni 15.</p>
          </div>
          {error && <p role="alert" className="px-1.5 text-sm text-destructive">{error}</p>}
        </div>
        <FormSheetActions onCancel={onClose} saving={saving} label="Guardar" />
      </form>
    </FormSheet>
  );
}
