// El lector de códigos de barras (barcode-detector → zxing-wasm) baja su .wasm
// de jsDelivr si nadie le dice otra cosa. Lo servimos desde la app: no depende
// de un CDN ajeno ni pide abrir la CSP. El nombre lleva la versión, así un
// update no queda pisado por el caché del navegador (lib/barcode.ts lo arma igual).
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// zxing-wasm no exporta su package.json: se lee desde node_modules.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(root, "node_modules", "zxing-wasm");
const { version } = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
const src = join(pkgDir, "dist", "reader", "zxing_reader.wasm");
const destDir = join(root, "public", "vendor");
mkdirSync(destDir, { recursive: true });
copyFileSync(src, join(destDir, `zxing_reader-${version}.wasm`));
