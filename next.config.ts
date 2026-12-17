import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    root: __dirname,
  },
  // Migración de namespace AMORE (autorizado): /admin/amore/* -> /amoreweb/*.
  // Redirect de COMPATIBILIDAD transicional (307, no permanente -- puede
  // retirarse más adelante sin dejar un 308 cacheado agresivamente por
  // navegadores/buscadores). Verificado antes de agregar esto: /admin/*
  // no hospeda ninguna otra funcionalidad de DuLabs Business (esa vive en
  // /dashboard/admin/*, un árbol de rutas completamente distinto) -- así
  // que este redirect no puede chocar con el Admin real de DuLabs.
  async redirects() {
    return [
      {
        source: "/admin/amore/:path*",
        destination: "/amoreweb/:path*",
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      // Catálogos públicos (/catalogo/{slug} y /catalogo/{slug}/mayor/{token}):
      // noindex también como header HTTP, además del <meta name="robots"> de
      // app/catalogo/layout.tsx. Cubre fotos y respuestas 404. robots.txt NO
      // los bloquea a propósito: un Disallow impediría que el buscador lea el
      // noindex y podría listar la URL igual si alguien la enlaza.
      {
        source: "/catalogo/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      // Videos ambientales de la tienda de Delacour (tema "joyeria", Bloque 30) y sus imágenes fijas: archivos estáticos que casi nunca cambian. Se guardan un día en el navegador
      // (y se siguen sirviendo mientras se revalidan otra semana) en vez de volver a preguntar al servidor en cada visita; si se reemplazan, se ven nuevos en un día como máximo.
      {
        source: "/catalogo/delacour/video/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              // 'unsafe-inline' es una concesión deliberada en vez de un CSP
              // basado en nonces (que exigiría enrutar un nonce por request a
              // través de proxy.ts hacia cada script que renderiza Next — más
              // superficie nueva sin probar). El riesgo real de este sitio es
              // carga de scripts desde un dominio atacante, no XSS inline, y
              // eso sigue completamente bloqueado.
              "script-src 'self' 'unsafe-inline' https://connect.facebook.net",
              "style-src 'self' 'unsafe-inline'",
              // https://*.supabase.co (autorizado) -- fotos de productos de
              // AMORE (bucket público inventario-productos, ver
              // lib/amore-inventario.ts::subirFotoProducto): sin este origen
              // el navegador bloquea la imagen aunque su URL pública
              // funcione perfecto por fuera del sitio (hallazgo real:
              // "subí una imagen y no carga"). Mismo dominio ya confiado
              // para connect-src, nunca un origen nuevo/no auditado.
              //
              // blob: -- vista previa LOCAL de las fotos que la persona
              // elige antes de subirlas (carga masiva del catálogo, foto del
              // producto). Una URL blob: solo la puede crear un script de
              // esta misma página (script-src no cambia): no abre ningún
              // origen externo. Sin esto, las miniaturas del preview de la
              // carga masiva no se veían (hallazgo de la QA de la fase 5).
              "img-src 'self' data: blob: https://*.supabase.co",
              // Videos: el panel de la tienda previsualiza el video que la administradora acaba de elegir (blob: local, antes de subirlo) y el que ya subió y aún no
              // publicó (Storage de Supabase, el mismo dominio ya confiado para imágenes y conexiones). La tienda pública sirve sus videos desde su propio origen
              // (/catalogo/{tienda}/vitrina/{id}.mp4), así que no abre nada más: sin esta línea los videos caerían en default-src 'self' y la vista previa no se vería.
              "media-src 'self' blob: https://*.supabase.co",
              "font-src 'self'",
              // connect.facebook.net (Embedded Signup), Supabase (auth), y
              // Wompi (tokenización de tarjeta directo desde el navegador en
              // /checkout — el número de tarjeta nunca toca nuestro servidor).
              "connect-src 'self' https://*.supabase.co https://sandbox.wompi.co https://production.wompi.co",
              "frame-ancestors 'self'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
      {
        source: "/dugo",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' wss://eobppllxqzlrymagtumi.supabase.co https://eobppllxqzlrymagtumi.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" },
        ],
      },
      {
        source: "/dugo/portal/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://vyphhcekfzdfbvktdkko.supabase.co; font-src 'self'; connect-src 'self' wss://vyphhcekfzdfbvktdkko.supabase.co https://vyphhcekfzdfbvktdkko.supabase.co; frame-src 'self' https://www.google.com/maps/embed/; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
