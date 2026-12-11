"use client";

import { format } from "date-fns";
import { ledgerAmount } from "@/components/movimientos/Ledger";
import { usePaymentMethods } from "@/lib/payment-methods";
import { useCustomers } from "@/lib/customers";
import { saleSummary, type Product, type Sale } from "@/lib/sales";

export const saleTime = (sale: Sale) => format(new Date(sale.created_at + "Z"), "HH:mm");

/**
 * Una venta del día, con la forma de `LedgerRow`: en una lista de un solo día lo
 * que ordena no es la fecha sino la hora, que va en el mismo lugar y con el mismo gesto.
 * Arriba cómo se cobró (y a quién, si quedó a cuenta); abajo qué se vendió, si se anotó.
 */
export function SaleRow({ sale, products, onOpen }: { sale: Sale; products: Product[]; onOpen: () => void }) {
  const { labelOf } = usePaymentMethods();
  const { customers } = useCustomers();
  const who = sale.customer_id ? customers.find(c => c.id === sale.customer_id)?.name : undefined;
  const [hour, minutes] = saleTime(sale).split(":");
  const paid = [sale.payments.map(p => labelOf(p.method)).join(" + "), who].filter(Boolean).join(" · ");
  const detail = saleSummary(sale, products);
  return (
    <button type="button" onClick={onOpen} data-testid="sale-row"
      data-no-press className="w-full min-h-[64px] py-2 flex items-center gap-3 md:gap-4 text-left border-b border-border last:border-b-0 active:opacity-60 transition-opacity">
      <span className="w-[46px] shrink-0 flex items-baseline" aria-label={`${hour}:${minutes}`}>
        <span aria-hidden="true" className="font-fecha italic text-[30px] leading-none text-[#3B2FB3]">{hour}</span>
        <span aria-hidden="true" className="font-marca text-xs text-muted-foreground">:{minutes}</span>
      </span>
      <span className="flex-1 min-w-0">
        <span className="block font-semibold text-[15.5px] text-foreground truncate">{paid}</span>
        {detail && <span className="block text-sm text-muted-foreground truncate">{detail}</span>}
      </span>
      <span className="shrink-0 font-medium text-base text-right tabular-nums text-emerald-800">{ledgerAmount(sale.total)}</span>
    </button>
  );
}
