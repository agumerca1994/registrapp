"use client";

import { addDays, format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { Chip } from "@/components/ui/chip";
import { usePaymentMethods } from "@/lib/payment-methods";
import { formatARSRound } from "@/lib/utils";
import { businessToday, type Product, type Sale } from "@/lib/sales";

export const saleTime = (sale: Sale) => format(new Date(sale.created_at + "Z"), "HH:mm");

const LINES_SHOWN = 4;

function dayLabel(saleDate: string): string {
  const today = businessToday();
  if (saleDate === today) return "Hoy";
  if (saleDate === format(addDays(parseISO(today), -1), "yyyy-MM-dd")) return "Ayer";
  return format(parseISO(saleDate), "d MMM", { locale: es });
}

function lineText(line: Sale["lines"][number], products: Product[]): string {
  const product = line.product_id ? products.find(p => p.id === line.product_id) : undefined;
  const name = line.product_id ? product?.name ?? "Producto" : line.description ?? "";
  const qty = Number(line.qty);
  if (product?.unit === "kg") return `${qty.toLocaleString("es-AR", { maximumFractionDigits: 3 })} kg de ${name}`;
  return `${qty.toLocaleString("es-AR", { maximumFractionDigits: 3 })} × ${name}`;
}

/**
 * Una venta como tarjeta: arriba el día, la hora y cómo se cobró; abajo cuánto
 * y qué se vendió, renglón por renglón.
 */
export function SaleRow({ sale, products, onOpen }: { sale: Sale; products: Product[]; onOpen: () => void }) {
  const { labelOf } = usePaymentMethods();
  const shown = sale.lines.slice(0, LINES_SHOWN);
  const rest = sale.lines.length - shown.length;
  return (
    <button type="button" onClick={onOpen} data-testid="sale-row" data-no-press
      className="w-full mb-2.5 last:mb-0 rounded-[22px] border border-border bg-card px-4 pt-3 pb-3.5 text-left active:scale-[0.99] transition-transform duration-100">
      <span className="flex items-center gap-2">
        <span className="flex-1 min-w-0 truncate text-sm text-muted-foreground">
          <span className="first-letter:uppercase">{dayLabel(sale.sale_date)}</span>
          <span aria-hidden="true"> · </span>
          <span className="tabular-nums">{saleTime(sale)}</span>
        </span>
        <span className="shrink-0 flex gap-1">
          {sale.payments.map(p => <Chip key={p.method} tone="violet">{labelOf(p.method)}</Chip>)}
        </span>
      </span>
      <span className="mt-1 block font-medium text-[26px] leading-tight tracking-[-0.02em] tabular-nums text-foreground">
        {formatARSRound(Number(sale.total))}
      </span>
      {sale.lines.length === 0 ? (
        <span className="mt-1 block text-sm text-muted-foreground">Venta rápida, sin detalle</span>
      ) : (
        <span className="mt-1.5 block space-y-0.5">
          {shown.map(l => (
            <span key={l.id} className="flex items-baseline gap-3 text-[15px]">
              <span className="flex-1 min-w-0 truncate text-foreground">{lineText(l, products)}</span>
              {l.unit_price !== null && (
                <span className="shrink-0 tabular-nums text-muted-foreground">{formatARSRound(Number(l.unit_price) * Number(l.qty))}</span>
              )}
            </span>
          ))}
          {rest > 0 && <span className="block text-sm text-muted-foreground">y {rest === 1 ? "1 producto más" : `${rest} productos más`}</span>}
        </span>
      )}
    </button>
  );
}
