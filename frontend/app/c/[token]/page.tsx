import type { Metadata } from "next";
import { CatalogView } from "./CatalogView";

// Un catálogo se comparte con un link: no tiene que aparecer en buscadores.
export const metadata: Metadata = {
  title: "Catálogo",
  robots: { index: false, follow: false },
};

/**
 * El catálogo público de una lista de precios de un negocio. Fuera de `(app)`:
 * lo abre un cliente del negocio, que no tiene cuenta. El token del link es la
 * única llave (ver backend/app/services/business/catalog.py).
 */
export default async function CatalogPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <CatalogView token={token} />;
}
