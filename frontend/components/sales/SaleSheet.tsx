"use client";

import { useState } from "react";
import api from "@/lib/api";
import { formatARS, formatARSRound, getErrorMessage } from "@/lib/utils";
import { Chip } from "@/components/ui/chip";
import { useAmountsHidden } from "@/contexts/PrivacyContext";
import { EntrySheet, SheetActions, SheetRow } from "@/components/movimientos/EntrySheet";
import { saleTime } from "@/components/sales/SaleRow";
import { usePaymentMethods } from "@/lib/payment-methods";
import { type Product, type Sale } from "@/lib/sales";
import { reloadCustomers, useCustomers } from "@/lib/customers";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";

const lineName = (line: Sale["lines"][number], products: Product[]) =>
  line.product_id ? products.find(p => p.id === line.product_id)?.name ?? "Producto" : line.description ?? "";

/** La ficha de una venta: cuánto y qué se vendió, y lo que agrega algo a eso. */
export function SaleSheet({ sale, products, dayClosed, onEdit, onDeleted, onClose }: {
  sale: Sale;
  products: Product[];
  dayClosed: boolean;
  onEdit: () => void;
  onDeleted: () => void | Promise<void>;
  onClose: () => void;
}) {
  useAmountsHidden();
  const { labelOf } = usePaymentMethods();
  const { customers } = useCustomers();
  const customer = sale.customer_id ? customers.find(c => c.id === sale.customer_id) : undefined;
  const [error, setError] = useState("");

  const remove = async () => {
    try {
      await api.delete(`/sales/${sale.id}`);
      if (sale.customer_id) void reloadCustomers();
      await onDeleted();
    } catch (err) {
      setError(getErrorMessage(err, "No se pudo eliminar. Probá de nuevo."));
    }
  };

  const split = sale.payments.length > 1;
  return (
    <EntrySheet date={sale.sale_date} time={saleTime(sale)}
      chips={sale.payments.map(p => (
        <Chip key={p.method} tone="violet">
          {labelOf(p.method)}{split && <span className="tabular-nums font-medium">{formatARSRound(p.amount)}</span>}
        </Chip>
      ))}
      title={sale.lines.length ? "Venta" : "Venta rápida"} amount={formatARS(sale.total)} positive onClose={onClose}
      footer={
        <>
          {dayClosed && (
            <p className="px-1.5 pb-2.5 text-sm leading-snug text-[#4A4658]">
              Este día ya está cerrado y suma lo contado: si cambiás esta venta, revisá el cierre.
            </p>
          )}
          {error && <p role="alert" className="px-1.5 pb-2.5 text-sm text-destructive">{error}</p>}
          <SheetActions question="¿Eliminar esta venta? No se puede deshacer." keepLabel="No, dejarla" onEdit={onEdit} onDelete={remove} />
        </>
      }>
      {sale.lines.map(l => (
        <SheetRow key={l.id} label={products.find(p => p.id === l.product_id)?.unit === "kg"
          ? `${Number(l.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg de ${lineName(l, products)}`
          : `${Number(l.qty).toLocaleString("es-AR", { maximumFractionDigits: 3 })} × ${lineName(l, products)}`}>
          {l.unit_price !== null && <span className="tabular-nums">{formatARS(Number(l.unit_price) * Number(l.qty))}</span>}
        </SheetRow>
      ))}
      {customer && <SheetRow label="Cliente">{customer.name}</SheetRow>}
      {sale.due_date && (
        <SheetRow label="Vence">{format(parseISO(sale.due_date), "d 'de' MMMM", { locale: es })}</SheetRow>
      )}
      {sale.notes && <SheetRow label="Nota">{sale.notes}</SheetRow>}
    </EntrySheet>
  );
}
