import type { NextConfig } from "next";
import pkg from "./package.json";

// El token de Firebase vive en el browser (IndexedDB, por diseño del SDK: no hay
// opción HttpOnly), así que un XSS en cualquier parte de la app se lleva una
// credencial con acceso completo al hogar. La CSP es el control que compensa eso
// y no había ninguna: ni CSP, ni HSTS, ni X-Frame-Options.
//
// `connect-src` necesita el dominio de la API además de Firebase. Se resuelve en
// build time igual que el resto de los NEXT_PUBLIC_*.
const API_ORIGIN = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").origin;
  } catch {
    return "http://localhost:8000";
  }
})();

const CSP = [
  "default-src 'self'",
  // Next inyecta su bootstrap inline; sacar 'unsafe-inline' de script-src exige
  // pasar a nonces por middleware, que es un cambio aparte.
  // 'wasm-unsafe-eval': el lector de códigos de barras de iPhone es WebAssembly.
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://apis.google.com https://www.gstatic.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  [
    "connect-src 'self'",
    API_ORIGIN,
    "https://*.googleapis.com",
    "https://*.firebaseio.com",
    "https://securetoken.googleapis.com",
    "https://identitytoolkit.googleapis.com",
  ].join(" "),
  // Firebase Auth resuelve el estado de sesión en un iframe de firebaseapp.com.
  // y, con authDomain propio (app.tood.com.ar), desde ese dominio: la app vieja lo enmarca.
  ["frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
    process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ? `https://${process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN}` : ""].join(" ").trim(),
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  // La CSP arranca en Report-Only a propósito: en modo enforce, un origen que
  // falte rompe el login sin aviso. Mirá la consola del browser un par de días,
  // y cuando no reporte violaciones cambiá esta key por
  // "Content-Security-Policy" — el valor no se toca.
  { key: "Content-Security-Policy-Report-Only", value: CSP },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // La cámara, sólo para este sitio: el escáner de códigos de barras del negocio.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
];

// El login con Google corre en el dominio de la app (authDomain = app.tood.com.ar) y no en
// <proyecto>.firebaseapp.com: la ventana de Google muestra tood, y Safari no lo bloquea por ser de otro sitio.
// Para eso /__/auth/* y /__/firebase/* se reenvían a Firebase tal cual (la opción "proxy" de su guía).
const FIREBASE_HOSTING = `https://${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "demo-registrapp"}.firebaseapp.com`;

const nextConfig: NextConfig = {
  output: "standalone",
  // Baked in at build time so Settings can show the version and "last updated"
  // — for this app a new build IS a new deploy (pushing to main triggers a
  // full rebuild in Easypanel), so build time is an honest proxy for it.
  env: {
    NEXT_PUBLIC_BUILD_DATE: new Date().toISOString(),
    NEXT_PUBLIC_APP_VERSION: pkg.version,
  },
  // Next's dev-only route indicator defaults to bottom-left, which collides
  // with the sidebar's user-menu avatar (also bottom-left). Dev-only, no
  // effect on production builds.
  devIndicators: false,
  // La calculadora vivió un día en /calculadora antes de pasar a /negocio/calculadora:
  // la dirección vieja sigue andando por si alguien ya la compartió.
  async redirects() {
    return [{ source: "/calculadora", destination: "/negocio/calculadora", permanent: true }];
  },
  async rewrites() {
    return [
      { source: "/__/auth/:path*", destination: `${FIREBASE_HOSTING}/__/auth/:path*` },
      { source: "/__/firebase/:path*", destination: `${FIREBASE_HOSTING}/__/firebase/:path*` },
    ];
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      // El SDK de Firebase abre /__/auth/iframe dentro de la app: tiene que poder enmarcarse desde el mismo sitio.
      {
        source: "/__/auth/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy-Report-Only", value: CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'") },
        ],
      },
      // La presentación estática de RegistrApp Negocio se muestra en un iframe
      // de /negocio y /negocio/instructivo. Es un archivo autocontenido sin
      // código de la app ni sesión, así que se deja enmarcar sólo desde este
      // mismo sitio; el resto de la app sigue con DENY. (Next aplica las reglas
      // en orden: la última gana para la misma key.)
      {
        source: "/negocio/instructivo.html",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy-Report-Only", value: CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'") },
        ],
      },
      // Lo mismo para la de RegistrApp Hogar (/hogar y /hogar/instructivo).
      {
        source: "/hogar/instructivo.html",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy-Report-Only", value: CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'") },
        ],
      },
    ];
  },
};

export default nextConfig;
