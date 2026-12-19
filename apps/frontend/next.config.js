const path = require("path");
/** @type {import('next').NextConfig} */

// Hosts externos desde los que se permite optimizar imagenes.
//
// Se usa para `remotePatterns` y se expone al cliente (ver lib/image.ts). Las
// imagenes subidas se sirven en /media, del mismo origen.
//
// Va sin comodines a proposito. Un `*.amazonaws.com` deja que cualquiera sirva
// cualquier cosa desde su propio bucket, y el optimizador la descarga, la
// procesa y la cachea en disco: es la superficie que describen los avisos de DoS
// y de crecimiento ilimitado de la cache de next/image. Cada despliegue declara
// los suyos en NEXT_PUBLIC_IMAGE_HOSTS, donde el comodin sigue siendo posible si
// alguien lo necesita y asume el riesgo.
const IMAGE_HOSTS = [
  "images.unsplash.com",
  "res.cloudinary.com",
  ...(process.env.NEXT_PUBLIC_IMAGE_HOSTS || "")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean),
];

// Origen del gateway al que el servidor de Next reenvia /api/*. No lleva
// prefijo NEXT_PUBLIC porque el navegador no lo resuelve: dentro de Docker
// puede ser el nombre del contenedor, que fuera de la red no existe.
const GATEWAY_ORIGIN = process.env.GATEWAY_URL || "http://localhost:3000";

// Host al que conecta el navegador. Con el rewrite es el propio origen; solo
// hay otro si el despliegue fija NEXT_PUBLIC_API_URL para saltarselo.
const apiOrigin = (() => {
  if (!process.env.NEXT_PUBLIC_API_URL) return "";
  try {
    return ` ${new URL(process.env.NEXT_PUBLIC_API_URL).origin}`;
  } catch {
    return "";
  }
})();

// La politica se aplica en modo bloqueo, salvo `script-src`, que conserva
// 'unsafe-inline' porque Next inserta sus scripts de arranque en linea. La
// alternativa es firmarlos con un nonce por peticion, pero el nonce solo se
// emite en paginas que se renderizan en cada visita: adoptarlo convierte en
// dinamicas las 27 rutas que hoy se prerenderizan y le quita al escaparate su
// revalidacion cada cinco minutos.
//
// Aun sin cubrir la inyeccion en linea, bloquea lo demas: scripts de otros
// origenes, incrustar la aplicacion en un iframe ajeno, plugins, reescribir la
// base de las URLs relativas y enviar formularios fuera del sitio.
// React usa eval() en desarrollo para reconstruir las pilas de llamadas y demas
// ayudas de depuracion; en produccion no lo usa nunca. Sin esto, el navegador
// bloquea esas herramientas mientras se trabaja.
const evalEnDesarrollo =
  process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : "";

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${evalEnDesarrollo}`,
  "style-src 'self' 'unsafe-inline'",
  // Los negocios alojan sus fotos donde quieren; la lista blanca real la aplica
  // el optimizador de imagenes con remotePatterns.
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${apiOrigin}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
  // Solo tiene efecto sobre https, asi que en desarrollo el navegador la ignora.
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

const nextConfig = {
  reactStrictMode: true,
  // Next 16 escribe un AGENTS.md y un CLAUDE.md en la carpeta al arrancar. Este
  // repositorio ya tiene su propio CLAUDE.md en la raiz, que es el mapa del
  // proyecto: dos ficheros con el mismo nombre y distinto contenido solo pueden
  // confundir.
  agentRules: false,
  // La imagen de producción lleva solo el servidor que Next traza y los
  // módulos que de verdad usa, no el node_modules entero del monorepo. La raíz
  // de la traza es la del repo porque las dependencias están izadas allí.
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../.."),
  // La traza copia el binario de sharp pero no las bibliotecas de libvips que
  // carga (un paquete @img/sharp-libvips-* aparte en Linux): sin ellas el
  // optimizador de imágenes sirve el original sin convertir.
  outputFileTracingIncludes: {
    "/**": ["../../node_modules/@img/**/*"],
  },
  compiler: {
    removeConsole:
      process.env.NODE_ENV === "production" ? { exclude: ["error"] } : false,
  },
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: IMAGE_HOSTS.map((hostname) => ({
      protocol: "https",
      hostname,
    })),
  },
  env: {
    NEXT_PUBLIC_IMAGE_HOSTS: IMAGE_HOSTS.join(","),
  },
  async rewrites() {
    return [
      // El gateway sirve bajo /api/v1, asi que el prefijo se conserva.
      { source: "/api/:path*", destination: `${GATEWAY_ORIGIN}/api/:path*` },
      // Las imagenes subidas: rutas del mismo origen, que next/image optimiza
      // sin declarar ningun host.
      {
        source: "/media/:path*",
        destination: `${GATEWAY_ORIGIN}/api/v1/core/public/images/:path*`,
      },
    ];
  },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

module.exports = nextConfig;
