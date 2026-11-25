/**
 * INTÉRPRETE DETERMINISTA del lenguaje del cliente (Bloque 28).
 *
 *   mensaje -> normalizar() -> [¿pregunta? ¿salida? ¿duda? ¿espera? ¿corrección? ¿cantidad? ¿dato del paso?]
 *
 * Funciones PURAS sobre el léxico declarativo (lexico.ts). Solo reconocen las respuestas a las preguntas
 * del BACKEND (entrega, pago, nombre, dirección, ciudad, cantidades, salidas) y separan lo que NO es una
 * respuesta (una pregunta, una intención, una risa). El lenguaje libre (buscar, describir, opinar) lo
 * interpreta el modelo; las reglas comerciales (precio, stock, modalidad, estado) las decide el backend.
 *
 * Regla de oro: ante la duda, null (el backend pregunta). Nunca se adivina un dato.
 *
 * Multi-negocio: lo que depende del negocio llega EXPLÍCITO (lib/agente/perfil-negocio.ts): su
 * vocabulario (sin él, el NEUTRAL: "producto") y los pagos que ofrece (obligatorios: un pago que el
 * negocio no ofrece nunca se reconoce como elegido).
 */
import {
  AFIRMACIONES,
  ANTES_DE_BARRIO,
  ANTES_DE_CANTIDAD,
  ANUNCIA_DIRECCION,
  CAMBIO_PRODUCTO,
  CIERRE_DIRECCION,
  CIUDADES,
  COMPRA_PEDIDO,
  CONECTORES_OPCION,
  CORTESIA,
  DESPUES_DE_CANTIDAD,
  DETAL_INICIAL,
  DUDA,
  ENTREGA,
  ESPERA,
  FRASES_NO_DATO,
  INICIO_DE_PREGUNTA,
  LUGARES_QUE_NO_SON_CIUDAD,
  MARCADORES_CORRECCION,
  MARCAS_DIRECCION,
  MAYOR_INICIAL,
  NOMBRE_COMERCIAL,
  NEGACIONES,
  NO_ES_NOMBRE,
  NUMEROS_EN_LETRAS,
  PAGO,
  PALABRAS_PRODUCTO,
  PARA_ALGUIEN,
  PIDE_CATALOGO,
  PREFIJOS_DIRECCION,
  PREFIJOS_NOMBRE,
  QUITAR,
  QUITAR_SOLO,
  RESTAR_UNO,
  SALIDA_CANCELAR,
  SALIDA_MODIFICAR,
  SALUDOS,
  SUMAR_UNO,
  TEMAS_DE_CONSULTA,
  UBICACION_VAGA,
  UNIDADES,
  VERBOS_PRODUCTO,
  VOCATIVOS_NO_DATO,
  VOCATIVOS_SALUDO,
} from "@/lib/agente/lenguaje/lexico";
import { leerDepartamento } from "@/lib/agente/lenguaje/departamentos";
import { contieneFrase, normalizar, plano } from "@/lib/agente/lenguaje/normalizar";
import { VOCABULARIO_NEUTRAL, pagosPara, type CheckoutOpciones, type PerfilNegocio, type Vocabulario } from "@/lib/agente/perfil-negocio";
import type { DeliveryType, PaymentMethod } from "@/lib/catalogo/pedidos/contrato";

type Entrega = DeliveryType;
type Pago = PaymentMethod;
type OpcionesPago = Pick<CheckoutOpciones, "entregas" | "pagos">;

const alguna = (t: string, frases: readonly string[]) => frases.some((f) => contieneFrase(t, f));
const una = (t: string, frases: readonly string[]) => (frases as readonly string[]).includes(t);
/** Texto normalizado sin "por favor" ni cortesía al final. */
const sinCortesia = (t: string) => t.replace(/\b(por favor|gracias)\b/g, " ").replace(/\s+/g, " ").trim();
/** Quita saludos o muletillas iniciales ("hola, …", "ok …", "bueno …"). */
const sinMuletilla = (t: string) => t.replace(/^(hola|buenas|buenos dias|buenas tardes|buenas noches|ok|listo|perfecto|dale|bueno|oye|ey|hey)( |$)/, "").trim();

// ---------------------------------------------------------------------------
// Tipo de mensaje
// ---------------------------------------------------------------------------

/** ¿Es una PREGUNTA? ("?", "¿", o empieza por "cuánto", "dónde", "puedo", "hay"…). Una pregunta nunca es un dato. */
export function esPregunta(text: string): boolean {
  if (/[?¿]/.test(text)) return true;
  const t = sinMuletilla(normalizar(text));
  return INICIO_DE_PREGUNTA.some((p) => t === p || t.startsWith(`${p} `));
}

export const esRisa = (text: string) => /^(?:(?:ja|je|ji|jo|ha|he|xd|lol|jaj|jej)+\s*)+$/.test(plano(text).replace(/\s+/g, ""));
export const esSaludo = (text: string) => una(sinCortesia(normalizar(text)), SALUDOS);
/**
 * Bloque 34 — SOLO saludos, aunque vengan encadenados ("Hola, buenas tardes", "buenas buenas, ¿cómo
 * estás?"). Cualquier otra palabra ("hola, ¿tienen dijes?") => false.
 */
const SALUDOS_LARGO_PRIMERO = [...SALUDOS, "como estas", "como esta", "como vas", "que mas", "hola hola"].sort((a, b) => b.length - a.length);
/** Tratos que solo cuentan DESPUÉS de un saludo ("hola linda", "buenas amiga ¿cómo están?"): solos no son un saludo. */
const VOCATIVOS_LARGO_PRIMERO = [...VOCATIVOS_SALUDO].sort((a, b) => b.length - a.length);
export const esSoloSaludo = (text: string) => {
  let t = sinCortesia(normalizar(text));
  let saludos = 0;
  for (let paso = 0; paso < 6 && t !== ""; paso++) {
    const s = SALUDOS_LARGO_PRIMERO.find((x) => t === x || t.startsWith(`${x} `)) ?? (saludos > 0 ? VOCATIVOS_LARGO_PRIMERO.find((x) => t === x || t.startsWith(`${x} `)) : undefined);
    if (!s) break;
    t = t.slice(s.length).trim();
    saludos++;
  }
  return saludos > 0 && t === "";
};
export const esCortesia = (text: string) => una(normalizar(text), CORTESIA);
export const esAfirmacion = (text: string) => una(sinCortesia(normalizar(text)), AFIRMACIONES);
export const esNegacion = (text: string) => una(sinCortesia(normalizar(text)), NEGACIONES);
export const esEspera = (text: string) => una(sinCortesia(normalizar(text)), ESPERA);
export const anunciaDireccion = (text: string) => {
  const t = sinCortesia(normalizar(text));
  return !/\d/.test(t) && (una(t, ANUNCIA_DIRECCION) || alguna(t, ANUNCIA_DIRECCION));
};
/** Mensaje sin contenido útil para un dato (risa, saludo, "ok", "gracias", "espera"). */
export const esRelleno = (text: string) => esRisa(text) || esSaludo(text) || esCortesia(text) || esAfirmacion(text) || esNegacion(text) || esEspera(text);

/** Salida del checkout con el mensaje COMPLETO: cancelar, volver a la selección, o dudar (sin decir qué). */
export function leerSalida(text: string): "cancel" | "modify" | "doubt" | null {
  const t = sinCortesia(normalizar(text));
  if (!t) return null;
  if (una(t, SALIDA_CANCELAR)) return "cancel";
  if (una(t, SALIDA_MODIFICAR)) return "modify";
  if (una(t, DUDA)) return "doubt";
  return null;
}

// ---------------------------------------------------------------------------
// Entrega y pago
// ---------------------------------------------------------------------------

/**
 * ¿El texto (normalizado) nombra el PAGO? ("pago", "pagar", "efectivo", "transferencia", "nequi"…). Las
 * palabras de contra entrega y de link de pago cuentan SOLO si el negocio ofrece ese pago.
 */
const nombraPago = (t: string, o: OpcionesPago) => {
  if (/\b(pago|pagar|pagaria|pagarlo|efectivo|presencial|transferencia|transferir|transfiero|nequi|daviplata|bancolombia|pse|consignacion|consignar|consigno)\b/.test(t)) return true;
  const ofrecidos = pagosPara(o, null);
  if (ofrecidos.includes("contra_entrega") && /\b(contra entrega|contraentrega)\b/.test(t)) return true;
  return ofrecidos.includes("link_pago") && /\b(link|enlace|tarjeta)\b/.test(t);
};

/** Frases con las que se nombra cada pago (catálogo de la plataforma; contra entrega se lee por la entrega). */
const FRASES_PAGO: Readonly<Record<Pago, readonly string[]>> = {
  pago_en_tienda: PAGO.pago_en_tienda,
  transferencia: PAGO.transferencia,
  contra_entrega: [],
  link_pago: PAGO.link_pago,
};

/** Entrega nombrada en el texto (botón o palabras). Las dos o ninguna => null. No mira si es pregunta: eso lo decide quien llama. */
export function leerEntrega(text: string): Entrega | null {
  const t = normalizar(text);
  if (!t || t.length > 120) return null;
  const tienda = alguna(t, ENTREGA.tienda);
  const casa = alguna(t, ENTREGA.domicilio);
  return tienda === casa ? null : tienda ? "tienda" : "domicilio";
}

/**
 * Pago nombrado en el texto, SOLO entre los que el negocio ofrece con esa entrega (`opciones`). "Cuando
 * llegue" / "contra entrega" dependen de la entrega: con recoger en tienda es pago en tienda; con
 * domicilio, contra entrega. Si ese pago no se ofrece (y no nombró otro) => "no_disponible": el backend
 * explica las opciones, nunca elige por el cliente. Dos pagos o ninguno => null.
 */
export function leerPago(text: string, entrega: Entrega | null, opciones: OpcionesPago): Pago | "no_disponible" | null {
  const t = normalizar(text);
  if (!t || t.length > 120) return null;
  const ofrecidos = pagosPara(opciones, entrega);
  const nombrados = new Set(ofrecidos.filter((p) => alguna(t, FRASES_PAGO[p])));
  if (entrega && alguna(t, PAGO.segun_entrega)) {
    const segun: Pago = entrega === "tienda" ? "pago_en_tienda" : "contra_entrega";
    if (ofrecidos.includes(segun)) nombrados.add(segun);
    else if (nombrados.size === 0) return "no_disponible";
  }
  return nombrados.size === 1 ? [...nombrados][0] : null;
}

/**
 * CORRECCIÓN de entrega y/o pago en cualquier paso ("no, mejor recojo en tienda", "mejor transferencia",
 * "perdón, era domicilio"). Estricta para no confundir una dirección con una corrección: sin números,
 * sin pregunta, corta (≤ 8 palabras) y con marcador de corrección o formada SOLO por la opción.
 */
/** Palabras que forman las opciones de entrega y de los pagos que ofrece el negocio, más sus conectores. */
function palabrasDeOpcion(o: OpcionesPago): Set<string> {
  const ofrecidos = pagosPara(o, null);
  const frases = [
    ...ENTREGA.tienda,
    ...ENTREGA.domicilio,
    ...ofrecidos.flatMap((p) => FRASES_PAGO[p]),
    ...(ofrecidos.includes("contra_entrega") ? PAGO.segun_entrega : []),
  ];
  return new Set([...CONECTORES_OPCION, ...frases.flatMap((f) => f.split(" "))]);
}

export function leerCorreccion(text: string, entregaActual: Entrega | null, opciones: OpcionesPago): { entrega?: Entrega; pago?: Pago } | null {
  if (esPregunta(text) || /\d/.test(text)) return null;
  const t = sinCortesia(normalizar(text));
  const ws = t.split(" ").filter(Boolean);
  if (ws.length === 0 || ws.length > 8) return null;
  const marcador = MARCADORES_CORRECCION.some((m) => t === m || t.startsWith(`${m} `) || contieneFrase(t, m));
  // Sin marcador, solo si el mensaje ES la opción ("domicilio", "transferencia", "recoger en tienda").
  // y sin palabras propias: "Tienda Mayorista Luna" es un nombre, no "recoger en tienda".
  const opcion = palabrasDeOpcion(opciones);
  const soloOpcion = ws.length <= 4 && ws.every((w) => opcion.has(w));
  if (!marcador && !soloOpcion) return null;
  // "pago en tienda" nombra el PAGO, no la entrega: se lee primero el pago y la entrega sin esas frases.
  // El pago solo se corrige si se NOMBRA ("mejor transferencia", "pago allá"); "recojo en tienda" es la entrega.
  const pago = nombraPago(t, opciones) ? leerPago(text, entregaActual, opciones) : null;
  const sinFrasesDePago = ` ${t} `.replace(/ pago en tienda | pago en el local | efectivo en tienda | pago al recoger | al recoger /g, " ").trim();
  const entrega = /\bpago\b|\bpagar\b|\befectivo\b/.test(t) && !alguna(t, ["recoger", "recojo", "domicilio", "envio", "lo recojo", "voy a recoger"]) ? null : leerEntrega(sinFrasesDePago);
  const out: { entrega?: Entrega; pago?: Pago } = {};
  if (entrega) out.entrega = entrega;
  if (pago && pago !== "no_disponible") out.pago = pago;
  return out.entrega || out.pago ? out : null;
}

// ---------------------------------------------------------------------------
// Cantidades
// ---------------------------------------------------------------------------

export type Cantidad = { tipo: "fijar"; n: number } | { tipo: "sumar"; n: 1 } | { tipo: "restar"; n: 1 };

const NUM = (w: string): number | null => (/^\d{1,2}$/.test(w) ? Number(w) : (NUMEROS_EN_LETRAS[w] ?? null));

/**
 * Mensaje que SOLO dice una cantidad (sin nombrar un producto nuevo): "2", "x2", "2x", "dos unidades",
 * "2 und", "2uds", "me llevo dos", "quiero dos de esos", "eran 3", "no, mejor 3", "eran 3 no 2",
 * "cambia a 4", "uno más", "quita uno". null si trae algo más (un producto, una pregunta).
 */
export function leerCantidad(text: string): Cantidad | null {
  if (esPregunta(text)) return null;
  let t = sinCortesia(normalizar(text));
  if (!t || t.length > 60) return null;
  if (una(t, SUMAR_UNO)) return { tipo: "sumar", n: 1 };
  if (una(t, RESTAR_UNO)) return { tipo: "restar", n: 1 };
  // Prefijos ("quiero", "no mejor", "eran", "cambia a"…), del más largo al más corto, las veces que haga falta.
  const antes = [...ANTES_DE_CANTIDAD].sort((a, b) => b.length - a.length);
  for (let guard = 0; guard < 6; guard++) {
    const p = antes.find((x) => t.startsWith(`${x} `));
    if (!p) break;
    t = t.slice(p.length + 1).trim();
  }
  // Número: "2", "x2", "2x", "2u", "2und", "2uds", "x 2", "dos".
  const ws = t.split(" ").filter(Boolean);
  let n: number | null = null;
  let i = 0;
  if (ws[0] === "x" && ws[1] && NUM(ws[1]) !== null) {
    n = NUM(ws[1]);
    i = 2;
  } else if (ws[0]) {
    const m = /^(?:x)?(\d{1,2})(?:x|u|und|unds|ud|uds|pz|pzs)?$/.exec(ws[0]);
    n = m ? Number(m[1]) : NUM(ws[0]);
    i = 1;
  }
  if (n === null || n < 1 || n > 99) return null;
  if (ws[i] && (UNIDADES as readonly string[]).includes(ws[i])) i++;
  if (ws[i] === "x") i++;
  const resto = ws.slice(i).join(" ");
  // Lo que queda solo puede ser "de esos", "no 2" (corrección: "eran 3 no 2") o nada.
  if (resto && !una(resto, DESPUES_DE_CANTIDAD) && !/^no (\d{1,2}|[a-z]+)$/.test(resto)) return null;
  return { tipo: "fijar", n };
}

/**
 * Números que ESCRIBIÓ el cliente ("x2", "2 und", "dos", "una"): respaldan una cantidad del carrito.
 * Solo respaldan: nunca eligen producto ni cantidad por sí mismos.
 */
export function numerosDelCliente(text: string): Set<number> {
  const out = new Set<number>();
  const t = normalizar(text);
  for (const m of t.matchAll(/(?:^|\s)x?(\d{1,2})(?:x|u|und|unds|ud|uds)?(?=\s|$)/g)) out.add(Number(m[1]));
  for (const w of t.split(" ")) if (w in NUMEROS_EN_LETRAS) out.add(NUMEROS_EN_LETRAS[w]);
  return out;
}

/** "quita ese", "borra el primero", "no quiero ese", "elimina el dorado", "quítalo": quitar un producto (cuál: lo resuelve la selección). */
export function pideQuitar(text: string): boolean {
  if (esPregunta(text)) return false;
  const t = sinCortesia(normalizar(text));
  if (!t || t.split(" ").length > 8 || leerCantidad(text)) return false;
  // Siempre con un objetivo ("quita ese", "borra el primero", "quítalo"): "no quiero" solo no dice qué.
  return una(t, QUITAR_SOLO) || QUITAR.some((q) => t.startsWith(`${q} `));
}

/**
 * Pide ELEGIR o AGREGAR un producto ("quiero dos aretes", "también quiero ese", "agrégame el collar"):
 * verbo de elegir + producto del negocio (su vocabulario) o deíctico, sin números de dirección. Dentro
 * del checkout no es un dato del paso.
 */
export function pideProducto(text: string, vocabulario: Vocabulario = VOCABULARIO_NEUTRAL): boolean {
  if (/\d/.test(text)) return false;
  const t = sinCortesia(normalizar(text));
  if (!t || t.split(" ").length > 12) return false;
  if (una(t, CAMBIO_PRODUCTO)) return true;
  return VERBOS_PRODUCTO.some((v) => t === v || t.startsWith(`${v} `) || contieneFrase(t, v)) && (alguna(t, PALABRAS_PRODUCTO) || alguna(t, vocabulario.palabras_producto));
}

/**
 * ¿Este mensaje trae algo CONCRETO que contestar? Una referencia, un producto del negocio (su vocabulario) o un tema (envíos, pagos, ubicación, horarios,
 * materiales, regalo, catálogo). Un saludo, la cortesía, «info» o «precio» solos no. Lo usa la memoria de la primera pregunta (antes de elegir detal o mayor).
 */
export function traeConsulta(text: string, vocabulario: Vocabulario, hayReferencias: boolean): boolean {
  if (hayReferencias) return true;
  if (esSoloSaludo(text) || esRelleno(text)) return false;
  const t = normalizar(text);
  return alguna(t, vocabulario.palabras_producto) || alguna(t, TEMAS_DE_CONSULTA);
}

/** Pide el catálogo o un enlace ("pásame el catálogo", "mándame el link", "catologo"). */
export function pideCatalogo(text: string): boolean {
  const t = normalizar(text);
  return t.length > 0 && t.split(" ").length <= 10 && alguna(t, PIDE_CATALOGO);
}

// ---------------------------------------------------------------------------
// Nombre, dirección y ciudad (se guardan TAL COMO los escribió el cliente)
// ---------------------------------------------------------------------------

/** Emojis y sus modificadores: un nombre o una ciudad con «😊» siguen siendo el dato. */
const EMOJIS = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}\u{20E3}]/gu;
/** Cortesía al final del dato ("Ana Ruiz porfa", "Tumaco, gracias"). */
const CORTESIA_FINAL = /(?:[\s,;.!]+(?:por favor|porfavor|porfa|porfis|plis|pls|please|muchas gracias|mil gracias|gracias))+[\s,;.!]*$/iu;
/** Muletilla delante del dato ("claro, Laura", "sí Laura Gómez"): solo si después queda algo. «bueno» y «pues» solo con coma (son apellidos o parte de una frase). */
const MULETILLA_INICIAL = /^(?:(?:s[ií]|claro(?:\s+que\s+s[ií])?|ok|vale|listo|dale)(?:[\s,.:;!-]+)|(?:bueno|pues)\s*,\s*)+(?=\p{L})/iu;

/** El dato sin lo que no hace parte de él: emojis, cortesía al final y la muletilla del principio. */
export function limpiarDato(text: string): string {
  return text
    .replace(EMOJIS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(CORTESIA_FINAL, "")
    .replace(MULETILLA_INICIAL, "")
    .replace(/[.!,;]+$/g, "")
    .trim();
}

/** Un trato solo ("amiga", "hermosa") o una frase que habla de la pieza ("es de acero"): nunca un nombre ni una ciudad. */
function esTratoOFrase(original: string, raw: string): boolean {
  const n = normalizar(raw);
  return VOCATIVOS_NO_DATO.has(n) || FRASES_NO_DATO.some((f) => contieneFrase(normalizar(original), f));
}

/** Quita un prefijo (comparando en forma plana) y devuelve el resto del texto ORIGINAL. */
function quitarPrefijo(raw: string, prefijos: readonly string[]): string {
  const p = plano(raw);
  const pref = [...prefijos].sort((a, b) => b.length - a.length).find((x) => p === x || p.startsWith(`${x} `));
  if (!pref) return raw;
  const n = pref.split(" ").length;
  return raw.trim().split(/\s+/).slice(n).join(" ").replace(/^[\s:,.-]+/, "");
}

/**
 * Nombre de la persona: "María", "María Fernanda", "Juan Pérez", "Soy Carlos", "Me llamo Andrés",
 * "es Duvan", "a nombre de Ana". NUNCA una intención ("quiero dos aretes"), una pregunta, una risa,
 * un número o una respuesta corta ("ok", "sí").
 */
export function leerNombre(text: string, vocabulario: Vocabulario = VOCABULARIO_NEUTRAL): string | null {
  const original = text.trim().replace(/\s+/g, " ").replace(/[.!,;]+$/g, "").trim();
  if (!original || original.length > 120 || /[?¿\d@#/]/.test(original)) return null;
  if (esRelleno(original)) return null;
  let raw = limpiarDato(original);
  if (!raw || raw.length > 80 || esRelleno(raw)) return null;
  raw = quitarPrefijo(raw, PREFIJOS_NOMBRE).trim();
  if (raw.length < 2 || raw.length > 60) return null;
  if (!/^\p{L}[\p{L} .'’-]*$/u.test(raw)) return null;
  const ws = raw.split(" ").filter(Boolean);
  // Hasta 7 palabras: los nombres completos colombianos son largos ("Pedro Pablo Dueñas Núñez de la Cruz").
  if (ws.length > 7 || !ws.some((w) => w.replace(/[.'’-]/g, "").length >= 2)) return null;
  if (!sinIntencionDeNombre(raw, vocabulario) || esTratoOFrase(original, raw)) return null;
  if (esRelleno(raw)) return null;
  return raw;
}

/** Palabra que nunca es (parte de) un nombre: léxico genérico + productos del negocio. */
const noEsNombre = (w: string, v: Vocabulario) => NO_ES_NOMBRE.has(w) || v.no_es_nombre.includes(w);
const nombreComercial = (w: string, v: Vocabulario) => NOMBRE_COMERCIAL.has(w) || v.nombre_comercial.includes(w);

/**
 * ¿Las palabras pueden ser un nombre? Ninguna intención/pregunta/producto (NO_ES_NOMBRE + vocabulario
 * del negocio). Las palabras de negocio ("tienda", "mayorista") valen solo junto a una palabra propia
 * ("Tienda Mayorista Luna").
 */
export function sinIntencionDeNombre(nombre: string, vocabulario: Vocabulario = VOCABULARIO_NEUTRAL): boolean {
  const ws = normalizar(nombre).split(" ").filter(Boolean);
  if (ws.some((w) => noEsNombre(w, vocabulario) && !nombreComercial(w, vocabulario))) return false;
  if (!ws.some((w) => nombreComercial(w, vocabulario))) return true;
  return ws.some((w) => !nombreComercial(w, vocabulario) && !CONECTORES_OPCION.has(w) && w.length >= 2);
}

export type LecturaDireccion = { tipo: "ok"; valor: string } | { tipo: "vaga" } | { tipo: "anuncio" } | null;

/**
 * Dirección: "calle 30 # 12-40", "Cra 7 # 20-15", "mi dirección es …", "en Montería, barrio La Castellana".
 * Sin calle/número/barrio ("vivo por el centro") => "vaga" (se pide la exacta). Una pregunta, una intención
 * ("quiero ese", "mejor tienda") o un relleno ("jajaja", "ok", "espera") => null. "Te mando la dirección" => "anuncio".
 */
/** Palabras que, sin número, dicen que el mensaje no es una dirección (las de producto las pone el negocio). */
const INTENCION_NO_DIRECCION = ["quiero", "comprar", "pedido", "precio", "cuanto", "catalogo", "ese", "esa", "este", "esta", "tienda", "recoger", "recojo", "transferencia", "efectivo"];

export function leerDireccion(text: string, perfil: PerfilNegocio): LecturaDireccion {
  const raw = text.trim().replace(/\s+/g, " ");
  if (raw.length < 3 || raw.length > 300) return null;
  if (anunciaDireccion(raw)) return { tipo: "anuncio" };
  if (esPregunta(raw) || esRelleno(raw)) return null;
  const valor = quitarPrefijo(raw, PREFIJOS_DIRECCION).trim();
  if (valor.length < 3) return null;
  const ws = plano(valor).split(" ").filter(Boolean);
  const numero = /\d/.test(valor);
  const marca = /#/.test(valor) || ws.some((w) => MARCAS_DIRECCION.has(w));
  const v = perfil.vocabulario;
  const deProducto = v.palabras_producto_direccion ?? v.palabras_producto.filter((p) => !p.includes(" "));
  const intencion = ws.some((w) => INTENCION_NO_DIRECCION.includes(w) || deProducto.includes(w));
  const nombraPagoOEntrega = () => leerEntrega(valor) || leerPago(valor, null, perfil.opciones);
  if (numero || marca) {
    if (!numero && (intencion || nombraPagoOEntrega())) return null;
    // Suficiente: calle y número de casa ("Calle 20 # 10-15", "Mz 3 casa 5"), un lugar con número
    // ("barrio X casa 12") o una dirección rural (finca, vereda, km). "calle 20" o "por la 30" no bastan.
    const grupos = (valor.match(/\d+/g) ?? []).length;
    const rural = ws.some((w) => ["finca", "vereda", "km", "kilometro", "corregimiento", "hacienda", "parcela"].includes(w));
    const lugar = ws.some((w) => ["barrio", "br", "conjunto", "urbanizacion", "urb", "edificio", "edif", "condominio", "torre", "bloque", "manzana", "mz", "mza", "casa", "apto", "apartamento", "apt", "ap", "lote", "local", "interior", "int", "piso", "oficina"].includes(w));
    if (grupos >= 2 || rural || (grupos >= 1 && lugar)) return { tipo: "ok", valor };
    return { tipo: "vaga" };
  }
  if (intencion || nombraPagoOEntrega()) return null;
  if (alguna(normalizar(valor), UBICACION_VAGA) || ws.length >= 2) return { tipo: "vaga" };
  return null;
}

/**
 * Bloque 32 — la ciudad que cierra una dirección ("Cra 24 n 16-54 pasto", "Calle 5 # 3-2, Ipiales,
 * Nariño"): se separa para no volver a preguntarla. Conservador: la ciudad debe ser la ÚLTIMA parte,
 * conocida (CIUDADES) y no venir tras "barrio", "sector", "urbanización"… ("barrio La Unión" no es
 * la ciudad). Si queda duda, null: el checkout pregunta la ciudad como siempre.
 */
export function ciudadEnDireccion(valor: string): { direccion: string; ciudad: string } | null {
  const toks = valor.trim().split(/[\s,]+/).filter(Boolean);
  const flat = toks.map((t) => plano(t).replace(/ /g, ""));
  const ciudadAlFinal = (hasta: number): { n: number; ciudad: string } | null => {
    for (const n of [4, 3, 2, 1]) {
      if (hasta - n < 1) continue;
      const clave = flat.slice(hasta - n, hasta).join(" ");
      if (CIUDADES[clave]) return { n, ciudad: CIUDADES[clave] };
    }
    return null;
  };
  // "… Pasto, Nariño" / "… Cali Colombia": se quita el cierre SOLO si antes queda una ciudad.
  let hasta = toks.length;
  for (let vuelta = 0; vuelta < 2; vuelta++) {
    const cierre = [...CIERRE_DIRECCION].sort((a, b) => b.split(" ").length - a.split(" ").length).find((c) => {
      const n = c.split(" ").length;
      return hasta - n >= 2 && flat.slice(hasta - n, hasta).join(" ") === c && ciudadAlFinal(hasta - n) !== null;
    });
    if (!cierre) break;
    hasta -= cierre.split(" ").length;
  }
  const m = ciudadAlFinal(hasta);
  if (!m) return null;
  const antes = flat[hasta - m.n - 1];
  if (!antes || ANTES_DE_BARRIO.has(antes)) return null;
  const direccion = toks.slice(0, hasta - m.n).join(" ").replace(/[\s,;.-]+$/g, "").trim();
  if (direccion.length < 3) return null;
  return { direccion, ciudad: m.ciudad };
}

/**
 * El nombre propio de una ciudad conocida, escrita como sea ("santa marta" → "Santa Marta", "pasto nariño" → "Pasto"). null = no es una de las conocidas (se guarda como
 * la escribió el cliente: nunca se corrige adivinando).
 */
export function ciudadCanonica(texto: string): string | null {
  const t = plano(texto).replace(/ d c$/, " dc");
  if (Object.hasOwn(CIUDADES, t)) return CIUDADES[t];
  for (const cierre of [...CIERRE_DIRECCION].sort((a, b) => b.length - a.length)) {
    if (!t.endsWith(` ${cierre}`)) continue;
    const base = t.slice(0, -(cierre.length + 1));
    if (Object.hasOwn(CIUDADES, base)) return CIUDADES[base];
  }
  return null;
}

/** Ciudad: "Montería", "Santa Marta", "Bogotá D.C.", "Pasto, Nariño". Nunca una pregunta, un número, una intención ni un relleno. */
export function leerCiudad(text: string, perfil: PerfilNegocio): string | null {
  const original = text.trim().replace(/\s+/g, " ").replace(/[!,;]+$/g, "").trim();
  if (!original || original.length > 80 || esPregunta(original) || /\d/.test(original) || esRelleno(original) || anunciaDireccion(original)) return null;
  let raw = limpiarDato(original);
  if (!raw || esRelleno(raw)) return null;
  // "Pasto, Nariño" / "Pasto - Nariño": la ciudad y su departamento (o el país) en el mismo mensaje.
  const partes = raw.split(/\s*(?:,|\s-\s|\/)\s*/).filter(Boolean);
  if (partes.length === 2 && (leerDepartamento(partes[1]) !== null || plano(partes[1]) === "colombia")) raw = partes[0];
  raw = quitarPrefijo(raw, ["vivo en", "estoy en", "soy de", "somos de", "queda en", "la ciudad es", "mi ciudad es", "ciudad", "en la ciudad de", "la ciudad de", "ciudad de", "en el municipio de", "el municipio de", "municipio de", "es para", "para", "seria", "en", "es en", "es", "de"]).trim();
  if (raw.length < 2 || !/^\p{L}[\p{L} .'’-]*$/u.test(raw) || raw.split(" ").length > 5) return null;
  if (esRelleno(raw) || esTratoOFrase(original, raw) || LUGARES_QUE_NO_SON_CIUDAD.has(normalizar(raw).replace(/^(el|la|mi) /, ""))) return null;
  const ws = normalizar(raw).split(" ");
  if (ws.some((w) => noEsNombre(w, perfil.vocabulario) && !["de", "la", "el", "los", "las"].includes(w))) return null;
  if (leerEntrega(raw) || leerPago(raw, null, perfil.opciones)) return null;
  return ciudadCanonica(raw) ?? raw;
}

// ---------------------------------------------------------------------------
// Varias intenciones en un mensaje ("soy Laura, quiero el segundo, domicilio y transferencia")
// ---------------------------------------------------------------------------

/**
 * Datos del checkout que el cliente YA dijo en el mismo mensaje con el que pidió comprar. Se separa
 * por comas / "y" / "pero"; los fragmentos con pregunta se ignoran (nunca mutan nada). Solo se usan
 * para llenar campos VACÍOS; el resumen y el botón siguen siendo obligatorios.
 */
export function pistasCheckout(text: string, perfil: PerfilNegocio): { nombre?: string; entrega?: Entrega; pago?: Pago } {
  const out: { nombre?: string; entrega?: Entrega; pago?: Pago } = {};
  const partes = text.split(/[,.;\n]+|\s+y\s+|\s+pero\s+|\s+ademas\s+/i).map((s) => s.trim()).filter(Boolean);
  for (const parte of partes) {
    if (esPregunta(parte) || /\d/.test(parte) || parte.split(/\s+/).length > 7) continue;
    const p = plano(parte);
    if (!out.nombre && /^(soy|me llamo|mi nombre es|a nombre de)\s/.test(p)) {
      const n = leerNombre(parte, perfil.vocabulario);
      if (n) out.nombre = n;
      continue;
    }
    const e = leerEntrega(parte);
    const pg = leerPago(parte, out.entrega ?? null, perfil.opciones);
    if (!out.pago && pg && pg !== "no_disponible" && nombraPago(normalizar(parte), perfil.opciones)) out.pago = pg;
    else if (!out.entrega && e) out.entrega = e;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Compra (a nivel de pedido) y modalidad inicial
// ---------------------------------------------------------------------------

/** Frases que piden pasar al pedido con lo que ya eligió ("quiero el pedido", "hagamos el pedido", "kiero el pedido"). */
export function pideElPedido(text: string): boolean {
  const t = sinCortesia(normalizar(text));
  return t.length > 0 && t.length <= 60 && (una(t, COMPRA_PEDIDO) || una(sinMuletilla(t), COMPRA_PEDIDO));
}

/**
 * Modalidad en la PRIMERA respuesta (antes de estar clasificado). Inferir detal es seguro (es el canal
 * restrictivo): "soy particular", "es para mí". Mayorista SOLO con la palabra ("mayor", "mayorista",
 * "por mallor"). "Tengo una tienda", "soy empresa", "vendo joyas" => null: se vuelve a preguntar.
 */
/** "es para mi mamá", "un regalo para mi novio", "para mi esposa": compra para una persona (detal). Con palabras de negocio no clasifica. */
const REGALO_PARA_ALGUIEN = new RegExp(`^(es |seria )?((un )?regalo |para regalar(le)? )?(para |a )(mi |un |una )?(${PARA_ALGUIEN.join("|")})( |$)`);
const DE_NEGOCIO = /\b(negocio|tienda|local|vender|vendo|revender|revendo|emprender|emprendimiento|mayor|mayorista)\b/;

export function modalidadInicial(text: string): "retail" | "wholesale" | null {
  const t = sinMuletilla(sinCortesia(normalizar(text)));
  if (una(t, MAYOR_INICIAL)) return "wholesale";
  if (una(t, DETAL_INICIAL)) return "retail";
  if (t.split(" ").length <= 10 && REGALO_PARA_ALGUIEN.test(t) && !DE_NEGOCIO.test(t)) return "retail";
  return null;
}
