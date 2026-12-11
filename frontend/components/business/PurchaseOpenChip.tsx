import { Chip } from "@/components/ui/chip";

/** "Compra en curso": violeta, con un punto que late (se queda quieto con movimiento reducido). */
export function PurchaseOpenChip({ className = "" }: { className?: string }) {
  return (
    <Chip tone="violet" className={`shrink-0 ${className}`}>
      <span className="relative flex w-1.5 h-1.5" aria-hidden>
        <span className="absolute inset-0 rounded-full bg-[#5B4FE9] opacity-60 motion-safe:animate-ping" />
        <span className="relative w-1.5 h-1.5 rounded-full bg-[#5B4FE9]" />
      </span>
      Compra en curso
    </Chip>
  );
}
