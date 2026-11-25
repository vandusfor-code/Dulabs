/**
 * Referencias escritas "a medias" por una persona en WhatsApp: «DL000769», «dl 769», «DL-769», «DL – 000185», «ref 769», «código: 000769».
 *
 * Los clientes copian la referencia que ven en la foto, pero rara vez con el formato exacto (`DL-000769`). La referencia exacta ya se reconoce en
 * `extractReferences`; esto reconoce las demás formas, SIEMPRE como CANDIDATAS: solo valen si existe un producto con esa referencia en el catálogo del
 * negocio (así «calle 10», «talla 7» o una cantidad nunca se vuelven una referencia). Para no confundir «referencia 2» (la segunda opción de una lista)
 * o «dl 2» (abreviatura de «del») con una referencia, sin guion se piden 3 dígitos o más.
 */
import { REFERENCE_PATTERN, formatReference } from "@/lib/catalogo/domain";
import { extractReferences } from "@/lib/catalogo/resolucion";
import type { CatalogRepository } from "@/lib/catalogo/repository";

/** Prefijo de las referencias del catálogo cuando la conversación aún no ha mostrado ninguna (el de la base: `dulabs_catalogo_secuencias.prefijo`). */
export const PREFIJO_POR_DEFECTO = "DL";
export const MAX_REFERENCIAS_SUELTAS = 5;

/** Guiones que escriben los teléfonos (guion, guion medio, raya, signo menos…). */
const GUIONES = "\\-\\u2010-\\u2015\\u2212";

/** Los prefijos de las referencias que ya se vieron en la conversación (son de este negocio), además del de por defecto. */
export function prefijosDe(referencias: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const r of referencias) if (REFERENCE_PATTERN.test(r)) out.add(r.slice(0, r.indexOf("-")));
  out.add(PREFIJO_POR_DEFECTO);
  return [...out];
}

/** Candidatas (con el formato de la base, `DL-000769`) escritas de forma suelta. Sin verificar que existan. */
export function referenciasCandidatas(texto: string, prefijos: readonly string[] = [PREFIJO_POR_DEFECTO]): string[] {
  const t = texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase().slice(0, 2_000);
  const out: string[] = [];
  const agregar = (prefijo: string, digitos: string) => {
    const n = Number(digitos);
    if (!Number.isSafeInteger(n) || n < 1) return;
    const ref = formatReference(prefijo, n);
    if (!out.includes(ref)) out.push(ref);
  };
  for (const prefijo of prefijos) {
    if (!/^[A-Z]{1,6}$/.test(prefijo)) continue;
    // Con guion (o _ . # :) basta un dígito; pegado o con espacios («DL769», «dl 769»), tres o más.
    const con = new RegExp(`(?<![A-Z0-9])${prefijo}\\s*[${GUIONES}_.#:]\\s*(\\d{1,9})(?![A-Z0-9])`, "g");
    const sin = new RegExp(`(?<![A-Z0-9])${prefijo}\\s*(\\d{3,9})(?![A-Z0-9])`, "g");
    for (const m of t.matchAll(con)) agregar(prefijo, m[1]);
    for (const m of t.matchAll(sin)) agregar(prefijo, m[1]);
  }
  // «ref 769», «referencia: 000769», «cód. #769»: con el prefijo del negocio (tres dígitos o más: «referencia 2» es la segunda opción).
  for (const m of t.matchAll(/(?<![A-Z])(?:REF(?:ERENCIA)?|COD(?:IGO)?)\s*(?:NUMERO|NRO|NO)?\s*[.:#]?\s*#?\s*(\d{3,9})(?![A-Z0-9])/g)) agregar(prefijos[0] ?? PREFIJO_POR_DEFECTO, m[1]);
  return out.slice(0, MAX_REFERENCIAS_SUELTAS);
}

/** Una referencia que llega como argumento de una herramienta («DL769», «dl 000769») en el formato de la base. Lo que no parece una referencia queda igual. */
export function formatoDeReferencia(texto: string): string {
  const t = texto.trim().toUpperCase();
  const m = new RegExp(`^([A-Z]{1,6})\\s*[${GUIONES}_.#: ]?\\s*(\\d{1,9})$`).exec(t);
  return m && Number(m[2]) >= 1 ? formatReference(m[1], Number(m[2])) : t;
}

/**
 * Las referencias que escribió el cliente: las exactas (como siempre) y las sueltas que EXISTEN en el catálogo de este negocio. Solo consulta la base si hay
 * alguna candidata suelta. Nunca lanza: si la consulta falla, quedan las exactas.
 */
export async function referenciasEscritas(repo: Pick<CatalogRepository, "getProductsByReferences">, tenantId: string, texto: string, conocidas: Iterable<string> = []): Promise<string[]> {
  const exactas = extractReferences(texto);
  const sueltas = referenciasCandidatas(texto, prefijosDe(conocidas)).filter((r) => !exactas.includes(r));
  if (sueltas.length === 0) return exactas;
  try {
    const existentes = new Set((await repo.getProductsByReferences(tenantId, sueltas)).map((p) => p.reference));
    return [...exactas, ...sueltas.filter((r) => existentes.has(r))];
  } catch (error) {
    console.error("[catalogo/referencias] no se pudieron verificar las referencias escritas:", error instanceof Error ? error.message : error);
    return exactas;
  }
}
