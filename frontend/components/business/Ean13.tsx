import { ean13Modules } from "@/lib/barcode";

/**
 * Un EAN-13 dibujado, con los números abajo. Fondo blanco y margen a los
 * costados (el "silencio" que el lector necesita para encontrar el comienzo).
 */
export function Ean13({ code, className = "" }: { code: string; className?: string }) {
  const modules = ean13Modules(code);
  const quiet = 11;
  const width = modules.length + quiet * 2;
  return (
    <svg viewBox={`0 0 ${width} 66`} className={className} role="img" aria-label={`Código ${code}`}
      shapeRendering="crispEdges">
      <rect width={width} height="66" fill="#fff" />
      {[...modules].map((m, i) => m === "1" && <rect key={i} x={quiet + i} y="4" width="1" height="48" fill="#000" />)}
      <text x={width / 2} y="62" textAnchor="middle" fontSize="9" fontFamily="ui-monospace, monospace" letterSpacing="1.2" fill="#000">
        {code}
      </text>
    </svg>
  );
}
