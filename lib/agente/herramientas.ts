/**
 * HERRAMIENTAS DEL AGENTE — la ÚNICA interfaz entre el modelo y el backend.
 *
 * Reutiliza las herramientas de la Fase 7 (lib/catalogo/pedidos/herramientas.ts:
 * esquemas estrictos, alcance de tenant/canal/conversación, salidas validadas,
 * errores deterministas) y agrega las que dependen de la conversación
 * (carrito, contexto del cliente, fotos), con GUARDAS deterministas:
 *
 *   - Procedencia: al carrito o a las fotos solo entran referencias que el
 *     cliente escribió o que una herramienta devolvió en esta conversación.
 *   - Elección obligatoria: si una consulta de ESTE turno devolvió varias
 *     opciones, ninguna se puede agregar en el mismo turno (el cliente aún no
 *     eligió): "Encontré varias opciones… ¿cuál?".
 *   - Confirmación ligada: confirm_order exige la propuesta vigente, ya
 *     mostrada al cliente en un turno ANTERIOR, con su confirmation_id.
 *   - Selección del cliente: con varias opciones ya mostradas, solo entra al
 *     carrito la que el cliente SEÑALÓ (foto citada, posición, referencia o
 *     nombre inequívoco; ver lib/agente/seleccion.ts). "Quiero este" sin más
 *     => CHOICE_REQUIRED y el agente pregunta.
 *   - Productos inactivos o agotados no entran al carrito.
 *   - El carrito guarda referencias y cantidades; precios, subtotales, total
 *     y stock los calcula SIEMPRE el motor (engine.evaluate) al consultarlo.
 *   - Enlaces (catálogo) y fotos los arma el backend con la publicación del
 *     negocio: el modelo nunca escribe ni recibe una URL de Storage.
 *
 * Nunca lanza: cada llamada termina en { ok, data } o { ok:false, error }.
 */
import { z } from "zod";
import type { AIToolDeclaration } from "@/lib/ia-proveedores/contrato";
import { formatCop } from "@/lib/business-agent-quote";
import { ORDER_MAX_QUANTITY } from "@/lib/catalogo/pedido";
import { CATALOG_LIMITS, GENEROS, REFERENCE_PATTERN, type Genero } from "@/lib/catalogo/domain";
import { generoDe, hrefDeGenero } from "@/lib/catalogo/genero";
import { formatoDeReferencia } from "@/lib/catalogo/referencias-sueltas";
import { productPathIn, retailPath, wholesalePath, whatsappImagePath } from "@/lib/catalogo/publicacion";
import { createResolucionCatalogo } from "@/lib/catalogo/resolucion";
import { siteUrl } from "@/lib/site-url";
import type { OrderChannel } from "@/lib/catalogo/pedidos/contrato";
import { productView, runAgentTool, type AgentToolDeps as CatalogToolDeps } from "@/lib/catalogo/pedidos/herramientas";
import { OrderError, conversationKey, requestFingerprint, type OrderErrorCode } from "@/lib/catalogo/pedidos/motor";
import type { DocumentCipher } from "@/lib/catalogo/pedidos/documento";
import { MAX_CART_LINES, MAX_SHOWN, isKnownReference, rememberReferences, type ConversationState } from "@/lib/agente/estado";
import { AGENT_TOOL_NAMES, type AgentToolName } from "@/lib/agente/nombres-herramientas";
import { isExplicitConfirmation } from "@/lib/agente/etapa";
import { resolverEnvio, type EnviosConfig } from "@/lib/agente/envios";
import { HANDOFF_MOTIVES, type HandoffMotive } from "@/lib/agente/intencion";
import { plano } from "@/lib/agente/lenguaje/normalizar";
import { TEMAS_CONTENIDO } from "@/lib/cms-comercial/contrato";
import { campanasVigentes, combosVigentes, contenidoComercial, ofertaDeProducto, ofertasVigentes, productoParaCombo, referenciasDeCombosVigentes, type ContextoConsulta } from "@/lib/cms-comercial/consulta";
import type { InstantaneaCms } from "@/lib/cms-comercial/publicado";
import type { ValoresVariables } from "@/lib/cms-comercial/variables";

export type AgentToolErrorCode =
  | OrderErrorCode
  | "TOOL_NOT_ALLOWED"
  | "REFERENCE_NOT_ALLOWED"
  | "CHOICE_REQUIRED"
  | "QUANTITY_NOT_STATED"
  | "SELECTION_INCOMPLETE"
  | "CONFIRMATION_NOT_PRESENTED"
  | "CONFIRMATION_NOT_EXPLICIT"
  | "CART_EMPTY"
  | "TOOL_LIMIT"
  /** Bloque 23: una escritura (pedido, confirmación, asesora) no respondió a tiempo; su resultado NO se conoce. */
  | "OUTCOME_UNKNOWN";

export type AgentToolOutcome = { ok: true; data: Record<string, unknown> } | { ok: false; error: { code: AgentToolErrorCode; message: string; details?: Record<string, unknown> } };

/** Foto que el BACKEND decidió enviar (el modelo nunca ve ni escribe URLs). */
export interface QueuedImage {
  reference: string;
  /** Id interno del producto (registro de fotos enviadas); nunca se envía ni se muestra. */
  productId: string | null;
  /** URL pública JPEG (/catalogo/{slug}/productos/{ref}/whatsapp.jpg): sin ids internos. */
  url: string;
  caption: string;
}

/** Contexto de UN turno: lo arma el runtime a partir del webhook. Nada de esto viene del modelo. */
export interface AgentTurnToolContext {
  tenantId: string;
  phoneNumberId: string;
  waId: string;
  channel: OrderChannel;
  requestId: string;
  wamid: string;
  /** Turno actual (el mismo número que state.turn). */
  turn: number;
  /** Estado de la conversación; las herramientas de estado lo reemplazan en `state`. */
  state: ConversationState;
  /** Referencias con varias opciones surgidas EN ESTE TURNO (el cliente aún no las vio). */
  pendingChoice: Set<string>;
  /** Bloque 28: el mensaje pide cambiar una cantidad o quitar SIN decir de cuál producto y hay 2+ en la selección. */
  cartTargetAmbiguous?: boolean;
  /**
   * Bloque 28 (auditoría final; solo con el checkout conversacional): lo que el cliente ESCRIBIÓ respalda
   * el carrito. Una cantidad nueva debe estar en sus mensajes recientes (o ser "uno más" / "quita uno"), y
   * "todos" / "los dos" exige agregar todas las opciones señaladas. El modelo nunca supone una cantidad.
   */
  cartBacking?: {
    numbers: ReadonlySet<number>;
    cambio: { tipo: "fijar" | "sumar" | "restar"; n: number } | null;
    todos: readonly string[] | null;
    /** Cantidades al EMPEZAR el turno: "uno más" suma UNA vez sobre esto (no en cada llamada). */
    inicio: ReadonlyMap<string, number>;
  };
  /** Lo que el cliente señaló de forma determinista en este mensaje (o en el anterior). Ver seleccion.ts. */
  designated: Set<string>;
  /** Texto del cliente en este turno (solo para guardas deterministas, p. ej. la confirmación explícita). */
  customerText: string;
  images: QueuedImage[];
  /** true si esta llamada ejecutó un traspaso a una asesora. */
  handedOff: boolean;
  /** Motivo CERRADO del traspaso que pidió el modelo (va a la traza; el texto libre no). */
  handoffMotive: HandoffMotive | null;
  /** Pedido creado/validado en este turno cuya propuesta aún no se le mostró al cliente. */
  newProposal: { orderId: string; confirmationId: string; total: number } | null;
  /** Pedido confirmado en este turno (la etapa de salida lo refleja). */
  confirmedOrderId?: string | null;
  /**
   * Fase 3B.6 — lo único que `consultar_envio` usa, y NADA de esto viene del modelo: las reglas de envío del negocio de
   * ESTE número (su propia configuración) y el reloj del backend (instante del turno, en ms). Sin reglas: null.
   */
  shipping?: { rules: EnviosConfig | null; nowMs: number };
  /**
   * Bloque 29 · PR 5 — lo único que las herramientas comerciales (consultar_ofertas, consultar_combos, consultar_campanas, consultar_contenido_comercial) usan del
   * turno, y NADA de esto viene del modelo: los valores de las variables de los textos (salen de la configuración del negocio de ESTE número) y el reloj del
   * backend (instante del turno, en ms). El negocio y el canal son los del contexto de arriba.
   */
  comercial?: { valores: ValoresVariables; nowMs: number };
  /**
   * Solo en negocios cuya tienda separa Hombre y Mujer (y la base ya lo permite): las referencias de las piezas de hombre, que el runtime lee UNA vez por turno (lib/catalogo/genero-negocio.ts).
   * Es lo que activa el «para quién» del agente: el filtro `genero` de la búsqueda, los parecidos del MISMO lado, el campo `para` de cada pieza y el enlace de la colección de hombre.
   * Ausente o null = sin separación: todo es como siempre (y el modelo ni siquiera ve el parámetro `genero`).
   */
  hombres?: ReadonlySet<string> | null;
}

/** Lo PUBLICADO de un negocio (lector del CMS). null = el negocio no usa el CMS (módulo apagado o sin migración). Lanza si no se pudo leer. */
export interface PuertoComercial {
  cargar(tenantId: string): Promise<InstantaneaCms | null>;
}

export interface AgentToolsDeps extends CatalogToolDeps {
  /** Bloque 29 · PR 5: lo publicado en el CMS del negocio (solo lectura). Sin él, las herramientas comerciales responden «no disponible». */
  comercial?: PuertoComercial;
  /** Nombre conocido del cliente (dulabs_clientes_conocidos); null si no hay. */
  customerName?: (input: { tenantId: string; phoneNumberId: string; waId: string }) => Promise<string | null>;
  /** Bloque 34: ¿el equipo lo marcó como cliente antiguo (ya compró fuera del bot)? Sin compra inicial mayorista. */
  customerIsExisting?: (input: { tenantId: string; phoneNumberId: string; waId: string }) => Promise<boolean>;
  /** Bloque 27: guarda el nombre que el cliente dio en el checkout (mejor esfuerzo; nunca rompe el turno). */
  rememberCustomerName?: (input: { tenantId: string; phoneNumberId: string; waId: string }, name: string) => Promise<void>;
  /** Timeout por herramienta de lectura (ms). */
  toolTimeoutMs?: number;
  /**
   * Timeout de una ESCRITURA (ms). Más largo: la operación sigue en la BD aunque se deje de esperar,
   * así que cortar antes solo crea incertidumbre. Vencido => OUTCOME_UNKNOWN (nunca "falló").
   */
  writeToolTimeoutMs?: number;
  /** Origen público del sitio (pruebas); por defecto NEXT_PUBLIC_SITE_URL. */
  siteUrl?: () => string;
  /** Fase 3B.4: cifra el documento de identidad al recibirlo en el checkout (producción: lib/crypto.ts). */
  documentCipher?: DocumentCipher;
}

const MAX_IMAGES_PER_TURN = 5;
/** Candidatos por página: pocos y claros; para ver muchos, el catálogo (get_catalog_link). */
const SEARCH_PAGE = 5;

const reference = z
  .string()
  .trim()
  .max(24)
  // "DL769" o "dl 000769" son la misma referencia que "DL-000769" (si el modelo la copia como la escribió el cliente).
  .transform((s) => formatoDeReferencia(s))
  .refine((s) => REFERENCE_PATTERN.test(s), { message: "Referencia inválida (ej. DL-000184)." });
const orderId = z.string().regex(/^DL-ORD-[0-9A-HJKMNP-TV-Z]{6}$/);

/**
 * `genero` de la búsqueda y del enlace del catálogo. SOLO se le declara al modelo en los negocios cuya tienda separa Hombre y Mujer (ver `agentToolDeclarations`): a los demás ni lo ve.
 * Aquí se acepta siempre para que una llamada con ese campo nunca rompa la validación estricta; si el negocio no separa, el backend lo ignora.
 */
const GENERO_BUSQUEDA = z.enum(GENEROS).optional().describe("Para quién es la pieza, SOLO si el cliente lo dijo (hombre = línea masculina). Si no lo dijo, no envíes este campo.");
const GENERO_ENLACE = z.enum(GENEROS).optional().describe("hombre = enlace de la colección de hombre, SOLO si el cliente la pide. Sin este campo, el catálogo general.");

interface ToolSpec<I extends z.ZodType> {
  description: string;
  input: I;
  /** read: solo consulta | state: cambia la memoria de la conversación | write: cambia pedidos o la conversación (máx. 1 por turno). */
  kind: "read" | "state" | "write";
  run(ctx: AgentTurnToolContext, input: z.output<I>, deps: AgentToolsDeps): Promise<AgentToolOutcome>;
}
const spec = <I extends z.ZodType>(s: ToolSpec<I>) => s;

const fail = (code: AgentToolErrorCode, message: string, details?: Record<string, unknown>): AgentToolOutcome => ({ ok: false, error: { code, message, ...(details ? { details } : {}) } });

function catalogCtx(ctx: AgentTurnToolContext) {
  return { tenantId: ctx.tenantId, channel: ctx.channel, conversation: { phoneNumberId: ctx.phoneNumberId, waId: ctx.waId }, requestId: ctx.requestId };
}

/** Llama una herramienta de la Fase 7 y traduce su resultado. */
async function catalog(name: Parameters<typeof runAgentTool>[0], input: unknown, ctx: AgentTurnToolContext, deps: AgentToolsDeps): Promise<AgentToolOutcome> {
  const r = await runAgentTool(name, input, catalogCtx(ctx), deps);
  return r.ok ? { ok: true, data: r.data as Record<string, unknown> } : { ok: false, error: r.error };
}

/**
 * Bloque 25: con canal POR CONTACTO, un pedido de la OTRA modalidad (p. ej. una solicitud de la
 * tienda mayorista de un cliente al detal) no se valida ni se confirma desde el chat: lo revisa una
 * asesora. null = se puede seguir.
 */
async function otherChannelOrder(ctx: AgentTurnToolContext, deps: AgentToolsDeps, orderId: string): Promise<AgentToolOutcome | null> {
  if (ctx.state.channel?.source !== "customer_classification") return null;
  const o = await catalog("get_order", { order_id: orderId }, ctx, deps);
  if (!o.ok) return o;
  if (o.data.channel === ctx.channel) return null;
  return fail("FORBIDDEN", "Ese pedido es de otra modalidad de compra (detal / por mayor) y el cliente está registrado en la suya. No lo valides ni lo confirmes: ofrece una asesora.", { reason: "channel_mismatch" });
}

type ProductView = {
  reference: string;
  name: string;
  description: string | null;
  category: string | null;
  material: string | null;
  color: string | null;
  unit_price: number | null;
  /** Solo cuando `unit_price` es el de una oferta vigente del canal: el precio de lista y la oferta, redactados por el backend. */
  list_price?: number;
  offer?: { name: string; benefit: string; valid_until: string | null; conditions: string | null };
  currency: string;
  availability: string;
  max_quantity: number | null;
  /** Solo en negocios que separan Hombre y Mujer: para quién es la pieza (lo agrega el backend; el modelo no lo inventa). */
  para?: Genero;
};

/**
 * Lo que el modelo ve de un producto. La descripción llega COMPLETA (el catálogo la acota a CATALOG_LIMITS.description): antes se recortaba a 200
 * caracteres y el agente no veía la garantía ni parte de lo que incluye un producto con descripción larga (se descubrió con el catálogo de ASLC:
 * en 7 de 8 productos la garantía quedaba fuera). Con descripciones cortas (Delacour: máximo 100 caracteres) la salida es idéntica a la de siempre.
 */
const compact = (p: ProductView) => ({ ...p, description: p.description ? p.description.slice(0, CATALOG_LIMITS.description) : null });

/** `compact` + para quién es la pieza, SOLO con la separación Hombre/Mujer activa en el turno (sin ella la salida no cambia ni un campo). */
const vista = (ctx: AgentTurnToolContext, p: ProductView): ProductView => ({ ...compact(p), ...(ctx.hombres ? { para: generoDe(p.reference, ctx.hombres) } : {}) });

/**
 * Registra lo que el cliente va a ver. Solo una LISTA de opciones reemplaza
 * "últimos mostrados" (la base de "el segundo"): consultar el detalle de un
 * producto no debe renumerar la lista que el cliente tiene en pantalla.
 */
function show(ctx: AgentTurnToolContext, products: Array<{ reference: string; name: string; color?: string | null; material?: string | null }>, list: boolean) {
  const refs = products.map((p) => p.reference);
  ctx.state = rememberReferences(ctx.state, refs, "tool");
  if (!list || products.length === 0) return;
  // Nombre + color/material: lo que distingue una opción de otra ("el dorado").
  const label = (p: (typeof products)[number]) => {
    const extra = [p.color, p.material].filter((x): x is string => !!x && x.trim() !== "").join(", ");
    return (extra ? `${p.name} (${extra})` : p.name).slice(0, 160);
  };
  ctx.state = { ...ctx.state, lastShown: products.slice(0, MAX_SHOWN).map((p) => ({ reference: p.reference, name: label(p) })) };
  if (refs.length > 1) {
    for (const r of refs) ctx.pendingChoice.add(r);
    ctx.state = { ...ctx.state, ambiguity: { references: refs.slice(0, MAX_SHOWN), createdTurn: ctx.turn, presentedTurn: null } };
  }
}

/** ¿Puede esta referencia entrar al carrito / pedir fotos en este turno? */
function checkProvenance(ctx: AgentTurnToolContext, ref: string, forCart: boolean): AgentToolOutcome | null {
  if (!isKnownReference(ctx.state, ref)) {
    return fail("REFERENCE_NOT_ALLOWED", `La referencia ${ref} no ha salido en esta conversación. Búscala primero con las herramientas o pídesela al cliente.`);
  }
  if (forCart && ctx.pendingChoice.has(ref)) {
    return fail("CHOICE_REQUIRED", "Hay varias opciones y el cliente todavía no eligió. Muéstrale las opciones y pregúntale cuál quiere.");
  }
  // Opciones ya mostradas y abiertas (hasta que se muestre otra lista): solo la que el cliente señaló
  // (foto citada, posición, referencia o nombre). Cambiar la cantidad de algo ya elegido no exige señalarlo otra vez.
  const open = ctx.state.ambiguity;
  if (forCart && open && open.presentedTurn !== null && open.references.includes(ref) && !ctx.designated.has(ref) && !ctx.state.cart.some((c) => c.reference === ref)) {
    return fail("CHOICE_REQUIRED", "El cliente no indicó cuál de las opciones quiere. Pregúntale cuál (por número, referencia, o que responda a la foto).");
  }
  return null;
}

/** Enlaces públicos del catálogo del negocio (null si no está publicado o el módulo está apagado). */
/**
 * Publicación del catálogo para un CANAL que decide el backend (el de la conversación): el enlace
 * mayorista (con su token) solo para wholesale. null = sin catálogo publicado o módulo apagado.
 */
export async function catalogPublication(deps: Pick<AgentToolsDeps, "catalog" | "siteUrl">, tenantId: string, channel: OrderChannel) {
  const [pub, enabled] = await Promise.all([deps.catalog.getPublication(tenantId), deps.catalog.isModuleEnabled(tenantId)]);
  if (!pub || !pub.published || !enabled) return null;
  const origin = (deps.siteUrl ?? siteUrl)().replace(/\/+$/, "");
  const base = channel === "wholesale" ? wholesalePath(pub.slug, pub.wholesaleToken) : retailPath(pub.slug);
  return { slug: pub.slug, origin, base };
}

const publication = (ctx: AgentTurnToolContext, deps: AgentToolsDeps) => catalogPublication(deps, ctx.tenantId, ctx.channel);

async function evaluateCart(ctx: AgentTurnToolContext, deps: AgentToolsDeps) {
  const ev = await deps.engine.evaluate(ctx.tenantId, ctx.channel, ctx.state.cart);
  return {
    lines: ev.lines.map((l) => ({ reference: l.reference, product_name: l.productName, quantity: l.quantity, unit_price: l.unitPrice, subtotal: l.subtotal })),
    total_units: ev.totalUnits,
    total: ev.total,
    unpriced_units: ev.unpricedUnits,
    currency: "COP",
    issues: ev.issues.map((i) => ({ code: i.code, message: i.message })),
  };
}

type SearchCursor = Omit<NonNullable<ConversationState["lastSearch"]>, "offset" | "total" | "relaxed">;

/** Palabras que describen un producto para buscar "parecidos" (nombre + color + material). */
function similarQuery(p: { name: string; color: string | null; material: string | null }): string {
  return [p.name, p.color, p.material].filter(Boolean).join(" ").slice(0, 120);
}

/**
 * Una página de resultados (búsqueda o parecidos) con el precio del canal. El cursor queda
 * en el estado (lo usa more_products). Los "parecidos" comparten categoría con el producto
 * base (si la tiene) y lo excluyen; si en su categoría no hay nada, se busca en todo el catálogo.
 */
async function searchPage(ctx: AgentTurnToolContext, deps: AgentToolsDeps, cursor: SearchCursor, offset: number): Promise<AgentToolOutcome> {
  // Defensa en profundidad (igual que las herramientas de la Fase 7): el número debe ser de este negocio.
  if (!(await deps.catalog.isModuleEnabled(ctx.tenantId))) return fail("FORBIDDEN", "El catálogo no está habilitado para este negocio.");
  if (!(await deps.ownsPhoneNumber(ctx.tenantId, ctx.phoneNumberId))) return fail("FORBIDDEN", "Esta conversación no pertenece a este negocio.");
  const resolucion = createResolucionCatalogo({ repo: deps.catalog });
  // Para quién (solo con la separación Hombre/Mujer activa en el turno): el cursor lo recuerda para que «muéstrame más» siga en el MISMO lado.
  const gender = ctx.hombres ? (cursor.gender ?? null) : null;
  const input = {
    query: cursor.query,
    channel: ctx.channel,
    offset,
    limit: SEARCH_PAGE,
    category: cursor.category,
    color: cursor.color,
    material: cursor.material,
    maxPrice: cursor.maxPrice,
    ...(gender ? { gender, hombres: ctx.hombres } : {}),
  };
  let r;
  if (cursor.similarTo) {
    const base = await deps.catalog.getProductByReference(ctx.tenantId, cursor.similarTo);
    const similar = { ...input, mode: "any" as const, exclude: [cursor.similarTo] };
    r = await resolucion.buscarCatalogo(ctx.tenantId, { ...similar, categoryId: base?.categoryId ?? null });
    if (r.total === 0 && base?.categoryId) r = await resolucion.buscarCatalogo(ctx.tenantId, similar);
  } else {
    r = await resolucion.buscarCatalogo(ctx.tenantId, input);
  }
  const candidates = r.candidates.map((p) => vista(ctx, productView(p, ctx.channel) as ProductView));
  show(ctx, candidates, true);
  ctx.state = { ...ctx.state, lastSearch: { ...cursor, offset, total: r.total, relaxed: r.relaxed } };
  const hasMore = offset + candidates.length < r.total;
  const note =
    candidates.length === 0
      ? "Sin coincidencias en el catálogo. Dilo con claridad y pide más detalles u ofrece el catálogo (get_catalog_link)."
      : r.relaxed
        ? "No hubo coincidencia con TODAS las palabras: estos son los más cercanos. Dilo así; el cliente debe elegir."
        : "Candidatos: el cliente debe elegir.";
  return {
    ok: true,
    data: { status: "candidates", count: candidates.length, total: r.total, page_start: offset + 1, has_more: hasMore, relaxed: r.relaxed, candidates, note },
  };
}

/**
 * Contexto común de las herramientas comerciales: el negocio y el canal son los del turno (backend), el reloj y los valores de las variables salen del contexto del
 * turno, y lo publicado lo entrega el lector del CMS (siempre fresco: nadie memoiza lo que se le cuenta a un cliente). Cualquier falla => «no disponible» (nunca
 * un `empty: true` falso: «no hay promociones» solo se puede decir con una lectura REAL que lo diga).
 */
async function contextoComercial(ctx: AgentTurnToolContext, deps: AgentToolsDeps): Promise<{ ok: true; c: ContextoConsulta } | { ok: false; out: AgentToolOutcome }> {
  const noDisponible = (): { ok: false; out: AgentToolOutcome } => ({ ok: false, out: fail("UNAVAILABLE", "La información comercial no está disponible en este momento. No inventes ofertas, combos, campañas ni políticas: ofrece que una asesora lo confirme.") });
  if (!deps.comercial || !ctx.comercial) return noDisponible();
  // Defensa en profundidad (igual que las herramientas de catálogo): el número debe ser de este negocio.
  if (!(await deps.ownsPhoneNumber(ctx.tenantId, ctx.phoneNumberId))) return { ok: false, out: fail("FORBIDDEN", "Esta conversación no pertenece a este negocio.") };
  let snap: InstantaneaCms | null;
  try {
    snap = await deps.comercial.cargar(ctx.tenantId);
  } catch (err) {
    console.error("[agente/herramientas] lectura comercial falló:", err instanceof Error ? err.message : err);
    return noDisponible();
  }
  if (snap === null || snap.tenantId !== ctx.tenantId) return noDisponible();
  return { ok: true, c: { snap, canal: ctx.channel, ahora: ctx.comercial.nowMs, valores: ctx.comercial.valores } };
}

// ---------------------------------------------------------------------------

export const AGENT_TOOLS = {
  search_products: spec({
    description:
      "Busca productos ACTIVOS del catálogo (nombre, color, material, categoría o descripción; sin importar tildes ni plurales) y, opcionalmente, filtra por categoría, color, material y precio máximo. Devuelve una PÁGINA de candidatos (máx. 5) y el total; nunca una elección: si hay varios, preséntalos numerados y pregunta cuál quiere el cliente.",
    input: z
      .object({
        query: z.string().trim().min(1).max(80),
        category: z.string().trim().max(60).optional(),
        color: z.string().trim().max(60).optional(),
        material: z.string().trim().max(60).optional(),
        max_price: z.number().int().min(1).max(100_000_000).optional(),
        genero: GENERO_BUSQUEDA,
      })
      .strict(),
    kind: "read",
    async run(ctx, input, deps) {
      // `genero` solo cuenta con la separación Hombre/Mujer activa (el modelo solo lo ve en esos negocios); en los demás se ignora.
      const cursor = { query: input.query, category: input.category ?? null, color: input.color ?? null, material: input.material ?? null, maxPrice: input.max_price ?? null, similarTo: null, ...(ctx.hombres && input.genero ? { gender: input.genero } : {}) };
      return searchPage(ctx, deps, cursor, 0);
    },
  }),

  more_products: spec({
    description:
      "Muestra la SIGUIENTE página de la última búsqueda o de los parecidos (\"muéstrame más\", \"quiero ver otros\", \"¿qué más tienes?\"). No recibe parámetros: el sistema recuerda qué se buscó y qué ya se mostró.",
    input: z.object({}).strict(),
    kind: "read",
    async run(ctx, _input, deps) {
      const last = ctx.state.lastSearch;
      if (!last) return fail("NOT_FOUND", "No hay una búsqueda anterior en esta conversación. No muestres opciones al azar: pregúntale qué busca (tipo de producto, color o material, para quién y presupuesto aproximado).");
      const next = last.offset + SEARCH_PAGE;
      if (next >= last.total) {
        return { ok: true, data: { status: "candidates", count: 0, total: last.total, has_more: false, candidates: [], note: "Ya se mostraron todos los resultados de esta búsqueda. Ofrece el catálogo completo (get_catalog_link) o pregunta por otra cosa." } };
      }
      return searchPage(ctx, deps, last, next);
    },
  }),

  similar_products: spec({
    description:
      "Productos PARECIDOS a uno ya mostrado en la conversación (misma categoría y nombre/color/material cercanos), excluyendo ese producto. Úsalo para \"¿tienes algo parecido?\" o \"otro como este\".",
    input: z.object({ reference }).strict(),
    kind: "read",
    async run(ctx, input, deps) {
      const blocked = checkProvenance(ctx, input.reference, false);
      if (blocked) return blocked;
      const base = await deps.catalog.getProductByReference(ctx.tenantId, input.reference);
      if (!base) return fail("REFERENCE_NOT_FOUND", `No encontramos la referencia ${input.reference}.`);
      // Con la separación Hombre/Mujer, lo parecido es del MISMO lado que la pieza base (un anillo de mujer nunca sugiere uno de hombre, ni al revés).
      const gender = ctx.hombres ? generoDe(base.reference, ctx.hombres) : null;
      return searchPage(ctx, deps, { query: similarQuery(base), category: null, color: null, material: null, maxPrice: null, similarTo: input.reference, ...(gender ? { gender } : {}) }, 0);
    },
  }),

  resolve_product_by_reference: spec({
    description: "Consulta UN producto por su referencia exacta (ej. DL-000184): nombre, precio del canal y disponibilidad.",
    input: z.object({ reference }).strict(),
    kind: "read",
    async run(ctx, input, deps) {
      const r = await catalog("get_product_by_reference", { reference: input.reference }, ctx, deps);
      if (!r.ok) return r;
      const product = vista(ctx, r.data.product as ProductView);
      show(ctx, [product], false);
      return { ok: true, data: { status: "found", product } };
    },
  }),

  resolve_product_by_attributes: spec({
    description:
      "Identifica UN producto por nombre exacto (y opcionalmente color, material, categoría). Si hay varios devuelve CHOICE_REQUIRED/AMBIGUOUS con las opciones: pregúntale al cliente, nunca elijas.",
    input: z
      .object({
        name: z.string().trim().min(1).max(120),
        color: z.string().trim().max(60).optional(),
        material: z.string().trim().max(60).optional(),
        category: z.string().trim().max(60).optional(),
      })
      .strict(),
    kind: "read",
    async run(ctx, input, deps) {
      const r = await catalog("resolve_product", input, ctx, deps);
      if (!r.ok) {
        const candidates = (r.error.details?.candidates as Array<{ reference: string; name: string; color?: string | null; material?: string | null }> | undefined) ?? [];
        if (r.error.code === "AMBIGUOUS" && candidates.length > 0) show(ctx, candidates, true);
        return r;
      }
      const product = vista(ctx, r.data.product as ProductView);
      show(ctx, [product], false);
      return { ok: true, data: { status: "found", product } };
    },
  }),

  get_product_details: spec({
    description: "Detalle de un producto por referencia y su disponibilidad actual. Si envías la cantidad deseada, dice si alcanza (can_fulfill). La cantidad exacta solo se muestra cuando es pequeña.",
    input: z.object({ reference, quantity: z.number().int().min(1).max(ORDER_MAX_QUANTITY).optional() }).strict(),
    kind: "read",
    async run(ctx, input, deps) {
      const p = await catalog("get_product_by_reference", { reference: input.reference }, ctx, deps);
      if (!p.ok) return p;
      const a = await catalog("get_product_availability", { reference: input.reference, ...(input.quantity ? { quantity: input.quantity } : {}) }, ctx, deps);
      if (!a.ok) return a;
      const product = vista(ctx, p.data.product as ProductView);
      show(ctx, [product], false);
      return { ok: true, data: { status: "found", product, availability: a.data } };
    },
  }),

  get_cart: spec({
    description: "Muestra la selección actual de la conversación con precios, subtotales, total y problemas calculados por el sistema.",
    input: z.object({}).strict(),
    kind: "read",
    async run(ctx, _input, deps) {
      if (ctx.state.cart.length === 0) return { ok: true, data: { lines: [], total: 0, total_units: 0, unpriced_units: 0, currency: "COP", issues: [], empty: true } };
      return { ok: true, data: { ...(await evaluateCart(ctx, deps)), empty: false } };
    },
  }),

  update_cart: spec({
    description:
      "Agrega, cambia o quita productos de la selección: cantidad 0 = quitar. Solo referencias que el cliente eligió (escritas por él o mostradas antes por las herramientas). Devuelve la selección con los totales del sistema.",
    input: z
      .object({ items: z.array(z.object({ reference, quantity: z.number().int().min(0).max(ORDER_MAX_QUANTITY) }).strict()).min(1).max(10) })
      .strict(),
    kind: "state",
    async run(ctx, input, deps) {
      // Bloque 28: "eran 3" / "quita ese" con varios productos en la selección y ninguno señalado: nunca se elige por el cliente.
      if (ctx.cartTargetAmbiguous && input.items.some((i) => ctx.state.cart.some((c) => c.reference === i.reference))) {
        return fail("CHOICE_REQUIRED", "El cliente pidió cambiar una cantidad (o quitar) sin decir de cuál producto y hay varios en su selección. Pregúntale de cuál, con la lista numerada de su selección.");
      }
      const backing = ctx.cartBacking;
      if (backing) {
        for (const it of input.items) {
          const prev = ctx.state.cart.find((c) => c.reference === it.reference)?.quantity ?? 0;
          if (it.quantity === 0 || it.quantity === prev) continue;
          const base = backing.inicio.get(it.reference) ?? 0;
          const stated =
            (prev === 0 && it.quantity === 1) ||
            backing.numbers.has(it.quantity) ||
            (backing.cambio?.tipo === "sumar" && it.quantity === base + 1) ||
            (backing.cambio?.tipo === "restar" && it.quantity === base - 1);
          if (!stated) return fail("QUANTITY_NOT_STATED", `El cliente no pidió ${it.quantity} unidades. Nunca supongas la cantidad: pregúntale cuántas quiere.`);
        }
        const todos = backing.todos;
        if (todos && todos.length > 1) {
          const adds = input.items.filter((i) => i.quantity > 0).map((i) => i.reference);
          const incompleto = adds.some((r) => todos.includes(r)) && !todos.every((r) => adds.includes(r) || ctx.state.cart.some((c) => c.reference === r));
          if (incompleto) return fail("SELECTION_INCOMPLETE", `El cliente pidió todas las opciones señaladas (${todos.join(", ")}): agrégalas todas o pregúntale cuáles.`);
        }
      }
      const additions = input.items.filter((i) => i.quantity > 0).map((i) => i.reference);
      for (const ref of additions) {
        const blocked = checkProvenance(ctx, ref, true);
        if (blocked) return blocked;
      }
      // La referencia debe existir en ESTE negocio (una de otro negocio simplemente no existe), activa y con stock.
      if (additions.length > 0) {
        const lote = await createResolucionCatalogo({ repo: deps.catalog }).resolverReferencias(ctx.tenantId, additions);
        if (lote.unknown.length > 0 || lote.invalid.length > 0) {
          const ref = lote.unknown[0] ?? String(lote.invalid[0]);
          return fail("REFERENCE_NOT_FOUND", `No encontramos la referencia ${ref}.`);
        }
        for (const p of lote.items) {
          if (p.status !== "ACTIVE") return fail("PRODUCT_UNAVAILABLE", `${p.name} (${p.reference}) ya no está disponible.`, { reference: p.reference });
          if (p.availability === "sold_out") return fail("OUT_OF_STOCK", `${p.name} (${p.reference}) está agotado.`, { reference: p.reference });
        }
      }
      const cart = [...ctx.state.cart];
      for (const item of input.items) {
        const i = cart.findIndex((c) => c.reference === item.reference);
        if (item.quantity === 0) {
          if (i >= 0) cart.splice(i, 1);
        } else if (i >= 0) cart[i] = { reference: item.reference, quantity: item.quantity };
        else cart.push({ reference: item.reference, quantity: item.quantity });
      }
      if (cart.length > MAX_CART_LINES) return fail("INVALID_INPUT", `La selección admite máximo ${MAX_CART_LINES} productos distintos.`);
      // La lista sigue abierta: "quiero este" más adelante también debe señalar cuál.
      ctx.state = { ...ctx.state, cart };
      return { ok: true, data: { ...(await evaluateCart(ctx, deps)), empty: cart.length === 0 } };
    },
  }),

  resolve_order: spec({
    description: "Revisa la selección contra el catálogo actual SIN crear pedido: precios vigentes, stock, productos activos, total y si está lista para solicitar.",
    input: z.object({}).strict(),
    kind: "read",
    async run(ctx, _input, deps) {
      if (ctx.state.cart.length === 0) return fail("CART_EMPTY", "La selección está vacía.");
      const view = await evaluateCart(ctx, deps);
      return { ok: true, data: { ...view, ready: view.issues.length === 0 && view.lines.length > 0 } };
    },
  }),

  create_order_request: spec({
    description:
      "Crea la solicitud de pedido con la selección actual. El sistema valida todo y, si está bien, devuelve una PROPUESTA (confirmation.id + total) que debes mostrarle al cliente para que la acepte en su próximo mensaje.",
    input: z.object({}).strict(),
    kind: "write",
    async run(ctx, _input, deps) {
      if (ctx.state.cart.length === 0) return fail("CART_EMPTY", "La selección está vacía.");
      const contact = { phoneNumberId: ctx.phoneNumberId, waId: ctx.waId };
      try {
        const r = await deps.engine.createOrder({
          tenantId: ctx.tenantId,
          channel: ctx.channel,
          source: "agent",
          contact,
          items: ctx.state.cart,
          // Idempotente por mensaje + contenido: un reintento del mismo mensaje no crea otro pedido.
          idempotencyKey: conversationKey("agent", contact, `${ctx.wamid}|${requestFingerprint(ctx.channel, ctx.state.cart)}`),
          requestId: ctx.requestId,
        });
        const o = r.order;
        ctx.state = { ...ctx.state, activeOrderId: o.orderId };
        if (o.status === "pending_confirmation" && o.confirmation) {
          ctx.newProposal = { orderId: o.orderId, confirmationId: o.confirmation.id, total: o.confirmation.total };
          ctx.state = { ...ctx.state, cart: [], proposal: { orderId: o.orderId, confirmationId: o.confirmation.id, presentedTurn: null } };
        }
        return {
          ok: true,
          data: {
            order_id: o.orderId,
            status: o.status,
            lines: o.lines.map((l) => ({ reference: l.reference, product_name: l.productName, quantity: l.quantity, unit_price: l.unitPrice, subtotal: l.subtotal })),
            total: o.total,
            unpriced_units: o.unpricedUnits,
            currency: "COP",
            issues: o.issues.map((i) => ({ code: i.code, message: i.message })),
            confirmation: o.confirmation ? { id: o.confirmation.id, total: o.confirmation.total, expires_at: o.confirmation.expiresAt } : null,
          },
        };
      } catch (err) {
        // Bloque 23: ningún producto de la selección existe (se borraron): el pedido NO se crea y esas
        // referencias salen de la selección (el backend las limpia; no quedan para un próximo intento).
        if (err instanceof OrderError && err.code === "REFERENCE_NOT_FOUND" && Array.isArray(err.details?.references)) {
          const gone = new Set((err.details.references as unknown[]).filter((r): r is string => typeof r === "string"));
          ctx.state = { ...ctx.state, cart: ctx.state.cart.filter((c) => !gone.has(c.reference)) };
        }
        if (err instanceof OrderError) return fail(err.code, err.message, err.details);
        throw err;
      }
    },
  }),

  validate_order: spec({
    description: "Vuelve a validar el pedido activo (o el indicado) con el catálogo actual; si está bien, el sistema renueva la propuesta (nuevo confirmation.id).",
    input: z.object({ order_id: orderId.optional() }).strict(),
    kind: "write",
    async run(ctx, input, deps) {
      const id = input.order_id ?? ctx.state.activeOrderId;
      if (!id) return fail("NOT_FOUND", "No hay un pedido activo en esta conversación.");
      const locked = await otherChannelOrder(ctx, deps, id);
      if (locked) return locked;
      const r = await catalog("validate_order", { order_id: id }, ctx, deps);
      if (!r.ok) return r;
      const confirmation = r.data.confirmation as { id: string; total: number } | null;
      if (r.data.status === "pending_confirmation" && confirmation) {
        const same = ctx.state.proposal?.confirmationId === confirmation.id;
        ctx.state = { ...ctx.state, activeOrderId: id, proposal: { orderId: id, confirmationId: confirmation.id, presentedTurn: same ? (ctx.state.proposal?.presentedTurn ?? null) : null } };
        if (!same) ctx.newProposal = { orderId: id, confirmationId: confirmation.id, total: confirmation.total };
      } else {
        ctx.state = { ...ctx.state, activeOrderId: id, proposal: null };
      }
      return r;
    },
  }),

  confirm_order: spec({
    description:
      "Confirma la propuesta vigente. SOLO cuando el cliente, en su mensaje actual, aceptó explícitamente la propuesta que ya le mostraste (mismo pedido y total). Exige order_id y confirmation_id de esa propuesta.",
    input: z.object({ order_id: orderId, confirmation_id: z.string().regex(/^cf_[0-9a-z]{16}$/) }).strict(),
    kind: "write",
    async run(ctx, input, deps) {
      const locked = await otherChannelOrder(ctx, deps, input.order_id);
      if (locked) return locked;
      const p = ctx.state.proposal;
      if (!p || p.orderId !== input.order_id || p.confirmationId !== input.confirmation_id || p.presentedTurn === null || p.presentedTurn >= ctx.turn) {
        return fail("CONFIRMATION_NOT_PRESENTED", "Primero muéstrale al cliente la propuesta vigente (productos y total) y espera su aceptación.");
      }
      // El BACKEND decide qué significa el mensaje: solo un sí explícito, sin condiciones ni cambios, confirma.
      if (!isExplicitConfirmation(ctx.customerText)) {
        return fail("CONFIRMATION_NOT_EXPLICIT", "El cliente no aceptó la propuesta de forma explícita en este mensaje. Pregúntale si confirma el pedido tal como está (productos y total) o qué quiere cambiar.");
      }
      const r = await catalog("confirm_order", input, ctx, deps);
      if (r.ok) {
        // Pedido confirmado: se cierran la propuesta, la selección y las opciones abiertas.
        ctx.state = { ...ctx.state, proposal: null, cart: [], ambiguity: null };
        ctx.confirmedOrderId = input.order_id;
      }
      else if (["PRICE_CHANGED", "OUT_OF_STOCK", "PRODUCT_UNAVAILABLE", "CONFIRMATION_EXPIRED", "ORDER_HAS_ISSUES"].includes(r.error.code)) ctx.state = { ...ctx.state, proposal: null };
      return r;
    },
  }),

  get_customer_context: spec({
    description: "Contexto del cliente: nombre conocido, canal de precios de la conversación, selección y pedido activo (según el sistema).",
    input: z.object({}).strict(),
    kind: "read",
    async run(ctx, _input, deps) {
      const name = deps.customerName ? await deps.customerName({ tenantId: ctx.tenantId, phoneNumberId: ctx.phoneNumberId, waId: ctx.waId }).catch(() => null) : null;
      const order = await catalog("get_order", {}, ctx, deps);
      return {
        ok: true,
        data: {
          customer_name: name,
          channel: ctx.channel,
          cart_items: ctx.state.cart.length,
          active_order: order.ok ? order.data : null,
        },
      };
    },
  }),

  request_product_images: spec({
    description:
      "Pide al sistema enviar las fotos reales de productos ya mostrados en la conversación (máx. 5), en el orden en que las quieres mostrar. El sistema decide qué fotos son válidas y las envía después de tu mensaje, cada una con su nombre, referencia y precio; no escribas enlaces.",
    input: z.object({ references: z.array(reference).min(1).max(MAX_IMAGES_PER_TURN) }).strict(),
    kind: "state",
    async run(ctx, input, deps) {
      const queued: string[] = [];
      const skipped: Array<{ reference: string; reason: string }> = [];
      const refs = [...new Set(input.references)];
      const allowed = refs.filter((r) => {
        const blocked = checkProvenance(ctx, r, false);
        if (blocked) skipped.push({ reference: r, reason: "not_in_conversation" });
        return !blocked;
      });
      // Las fotos salen por la URL PÚBLICA del catálogo (JPEG, sin ids internos): sin catálogo publicado no hay fotos.
      const pub = allowed.length > 0 ? await publication(ctx, deps) : null;
      if (allowed.length > 0 && !pub) for (const r of allowed) skipped.push({ reference: r, reason: "catalog_not_published" });
      if (allowed.length > 0 && pub) {
        const lote = await createResolucionCatalogo({ repo: deps.catalog }).resolverReferencias(ctx.tenantId, allowed);
        const shown: Array<{ reference: string; name: string; color: string | null; material: string | null }> = [];
        // Id interno para el registro de fotos enviadas: UNA consulta por lote (nunca llega a Gemini).
        let ids: Map<string, string> | null = null;
        for (const r of allowed) {
          const p = lote.items.find((x) => x.reference === r);
          if (!p) skipped.push({ reference: r, reason: "not_found" });
          else if (p.status !== "ACTIVE") skipped.push({ reference: r, reason: "unavailable" });
          else if (!p.image) skipped.push({ reference: r, reason: "no_photo" });
          else if (ctx.images.length >= MAX_IMAGES_PER_TURN) skipped.push({ reference: r, reason: "limit" });
          else if (!ctx.images.some((i) => i.reference === r)) {
            ids ??= new Map((await deps.catalog.getProductsByReferences(ctx.tenantId, allowed)).map((x) => [x.reference, x.id]));
            const price = ctx.channel === "wholesale" ? p.prices.wholesale : p.prices.retail;
            const stock = p.availability === "sold_out" ? " · agotado" : "";
            ctx.images.push({
              reference: r,
              productId: ids.get(r) ?? null,
              url: `${pub.origin}${whatsappImagePath(pub.slug, r, p.image.storagePath)}`,
              caption: `${p.name} · ${r} · ${price === null ? "precio a consultar" : formatCop(price)}${stock}`,
            });
            queued.push(r);
            shown.push({ reference: r, name: p.name, color: p.color, material: p.material });
          }
        }
        // Las fotos son lo último que ve el cliente: "la segunda" = la segunda foto enviada.
        if (shown.length > 1) show(ctx, shown, true);
      }
      return { ok: true, data: { queued, skipped, note: queued.length > 0 ? "El sistema enviará estas fotos después de tu mensaje." : "No hay fotos para enviar." } };
    },
  }),

  get_catalog_link: spec({
    description:
      "Devuelve el enlace OFICIAL del catálogo del negocio para el canal de esta conversación (y, si indicas una referencia ya mostrada, el de la ficha de ese producto). Úsalo cuando el cliente quiera ver todo el catálogo o elegir varios productos. Copia el enlace exacto; nunca armes uno.",
    input: z.object({ reference: reference.optional(), genero: GENERO_ENLACE }).strict(),
    kind: "read",
    async run(ctx, input, deps) {
      const pub = await publication(ctx, deps);
      if (!pub) return fail("UNAVAILABLE", "El catálogo en línea no está disponible en este momento.");
      if (input.reference) {
        const blocked = checkProvenance(ctx, input.reference, false);
        if (blocked) return blocked;
        const product = await deps.catalog.getProductByReference(ctx.tenantId, input.reference);
        if (!product || product.status !== "ACTIVE") return fail("PRODUCT_UNAVAILABLE", `El producto ${input.reference} no está disponible.`);
        return { ok: true, data: { url: `${pub.origin}${productPathIn(pub.base, input.reference)}`, kind: "product", reference: input.reference } };
      }
      // La colección de hombre existe solo en la tienda al DETAL de un negocio que separa Hombre y Mujer (la tienda mayorista no separa): en cualquier otro caso, el catálogo general.
      const lado = ctx.hombres && ctx.channel === "retail" && input.genero === "hombre" ? "hombre" : null;
      return { ok: true, data: { url: `${pub.origin}${lado ? hrefDeGenero(pub.base, lado) : pub.base}`, kind: "catalog", channel: ctx.channel === "wholesale" ? "mayorista" : "detal", ...(lado ? { genero: lado } : {}) } };
    },
  }),

  consultar_envio: spec({
    description:
      "Consulta al SISTEMA la cobertura, la transportadora y el tiempo de entrega del envío a una ciudad. Úsala para CUALQUIER pregunta sobre envíos (¿llegan a…?, ¿cuánto demora?, ¿el envío tiene costo?, ¿por cuál transportadora?). La respuesta del sistema es la ÚNICA fuente: no calcules, estimes ni cambies tiempos; no inventes cobertura, costo ni transportadora. Para el tiempo de entrega repite customer_text tal cual (si same_day_possible es true, el mismo día es una POSIBILIDAD, nunca una garantía). free_shipping solo es true si el negocio lo dice; si es null, no menciones ningún costo. Si ask es \"city\", pregúntale al cliente su ciudad. Si human_handoff_required es true, el sistema pasa la conversación a una asesora por sí mismo: no respondas con datos de envío. Solo recibe la ciudad (y el departamento, si el cliente lo dijo).",
    input: z
      .object({
        city: z.string().trim().min(1).max(80).optional(),
        department: z.string().trim().min(1).max(60).optional(),
      })
      .strict(),
    kind: "read",
    async run(ctx, input) {
      // Reglas y reloj salen del CONTEXTO del turno (el backend), nunca de los argumentos del modelo.
      const decision = resolverEnvio(ctx.shipping?.rules ?? null, { city: input.city, department: input.department }, ctx.shipping?.nowMs ?? 0);
      return { ok: true, data: decision as unknown as Record<string, unknown> };
    },
  }),

  consultar_ofertas: spec({
    description:
      "Consulta al SISTEMA las ofertas, descuentos y promociones VIGENTES para el canal de esta conversación (solo lo que el negocio publicó y hoy vale). Úsala para CUALQUIER pregunta sobre promociones, descuentos u ofertas (\"¿qué promociones tienen?\", \"¿hay descuento?\", \"¿eso tiene descuento?\"). Con una referencia ya mostrada devuelve la ÚNICA oferta que le aplica a ese producto con su precio de lista y el que paga hoy; con una categoría, las ofertas que cubren toda esa categoría; sin nada, todas las vigentes. La respuesta es la ÚNICA fuente: cita beneficio, vigencia y condiciones tal cual; no calcules, redondees ni cambies porcentajes, precios ni fechas, y no menciones ninguna oferta que no esté ahí. Si empty es true, dilo con naturalidad (\"por ahora no tenemos promociones\") sin inventar alternativas. No recibe negocio, canal ni fechas: los pone el sistema.",
    input: z
      .object({
        referencia: reference.optional(),
        categoria: z.string().trim().min(1).max(60).optional(),
      })
      .strict(),
    kind: "read",
    async run(ctx, input, deps) {
      const base = await contextoComercial(ctx, deps);
      if (!base.ok) return base.out;
      if (input.referencia) {
        const blocked = checkProvenance(ctx, input.referencia, false);
        if (blocked) return blocked;
        const r = await createResolucionCatalogo({ repo: deps.catalog }).resolveByReference(ctx.tenantId, input.referencia);
        if (r.status !== "found") return fail("REFERENCE_NOT_FOUND", `No encontramos la referencia ${input.referencia}.`);
        if (r.product.status !== "ACTIVE") return fail("PRODUCT_UNAVAILABLE", `El producto ${r.product.reference} no está disponible.`);
        // El precio de LISTA del canal (antes de cualquier oferta): la oferta se evalúa aquí, con lo mismo publicado que se le entrega al modelo.
        const lista = r.product.listPrices?.[ctx.channel] ?? r.product.prices[ctx.channel];
        return { ok: true, data: ofertaDeProducto(base.c, { referencia: r.product.reference, nombre: r.product.name, categoriaId: r.product.categoryId, precioLista: lista }) };
      }
      if (input.categoria) {
        const categorias = await deps.catalog.listCategories(ctx.tenantId);
        const buscada = plano(input.categoria);
        const exacta = categorias.find((c) => plano(c.name) === buscada);
        const parecidas = categorias.filter((c) => plano(c.name).includes(buscada) || buscada.includes(plano(c.name)));
        const elegida = exacta ?? (parecidas.length === 1 ? parecidas[0] : null);
        return { ok: true, data: ofertasVigentes(base.c, { categoria: { id: elegida?.id ?? null, nombre: (elegida?.name ?? input.categoria).slice(0, 60) } }) };
      }
      return { ok: true, data: ofertasVigentes(base.c) };
    },
  }),

  consultar_combos: spec({
    description:
      "Consulta al SISTEMA los combos VIGENTES para el canal de esta conversación (solo lo publicado, con sus productos, cantidades, precio, ahorro, disponibilidad y vigencia, calculados con el inventario real). Úsala para CUALQUIER pregunta sobre combos o paquetes (\"¿tienen combos?\", \"¿qué incluye?\", \"¿cuánto cuesta el combo?\"). La respuesta es la ÚNICA fuente: no calcules precios ni ahorros, no cambies productos ni cantidades, no ofrezcas un combo con available=false y no menciones ningún combo que no esté ahí. Un combo NO se compra desde el carrito: si el cliente lo quiere, ofrécele pasar con una asesora. Si empty es true, dilo con naturalidad sin inventar combos. Con code consultas un solo combo (el code que devolvió antes esta herramienta). No recibe negocio, canal ni fechas.",
    input: z
      .object({
        code: z
          .string()
          .trim()
          .regex(/^[a-z0-9][a-z0-9-]{0,79}$/, { message: "Código de combo inválido." })
          .optional(),
      })
      .strict(),
    kind: "read",
    async run(ctx, input, deps) {
      const base = await contextoComercial(ctx, deps);
      if (!base.ok) return base.out;
      const filtro = input.code ? { code: input.code } : {};
      const referencias = referenciasDeCombosVigentes(base.c, filtro);
      // Los datos REALES de los componentes (precio efectivo del canal, disponibilidad): el backend decide si el combo está disponible, nunca el modelo.
      const lote = referencias.length > 0 ? await createResolucionCatalogo({ repo: deps.catalog }).resolverReferencias(ctx.tenantId, referencias) : { items: [] };
      const productos = new Map(lote.items.map((p) => [p.reference, productoParaCombo(p, ctx.channel)]));
      return { ok: true, data: combosVigentes(base.c, productos, filtro) };
    },
  }),

  consultar_campanas: spec({
    description:
      "Consulta al SISTEMA las campañas comerciales VIGENTES para el canal de esta conversación (Amor y Amistad, Navidad, etc.), con su vigencia y las ofertas y combos que incluyen. Úsala cuando el cliente pregunte por una temporada o campaña (\"¿qué tienen de Navidad?\", \"¿hay algo por Amor y Amistad?\"). La respuesta es la ÚNICA fuente: no inventes campañas, fechas ni lo que incluyen. Si empty es true, dilo con naturalidad. No recibe parámetros: el negocio, el canal y la fecha los pone el sistema.",
    input: z.object({}).strict(),
    kind: "read",
    async run(ctx, _input, deps) {
      const base = await contextoComercial(ctx, deps);
      if (!base.ok) return base.out;
      return { ok: true, data: campanasVigentes(base.c) };
    },
  }),

  consultar_contenido_comercial: spec({
    description:
      "Consulta al SISTEMA la información OFICIAL publicada por el negocio sobre un tema: general, horarios, ubicacion, pagos, envios, garantias, cambios, devoluciones, mayoristas, materiales, promociones o faq (preguntas frecuentes). Úsala para CUALQUIER pregunta sobre horarios, dirección, medios de pago, envíos, garantías, cambios, devoluciones, compra mayorista o materiales. Cambios y devoluciones suelen ir en el mismo texto: si preguntan por devoluciones y ese tema está vacío, consulta también cambios. La respuesta es la ÚNICA fuente: cita el texto tal cual, con sus cifras, plazos y condiciones; no agregues ni cambies ningún dato. Si empty es true, di con naturalidad que no tienes ese dato confirmado y ofrece una asesora. No recibe negocio ni canal: los pone el sistema (un texto solo para mayoristas jamás se entrega a un cliente detal).",
    input: z.object({ tema: z.enum(TEMAS_CONTENIDO) }).strict(),
    kind: "read",
    async run(ctx, input, deps) {
      const base = await contextoComercial(ctx, deps);
      if (!base.ok) return base.out;
      return { ok: true, data: contenidoComercial(base.c, input.tema) };
    },
  }),

  handoff_to_human: spec({
    description:
      "Pasa la conversación (y el pedido activo, si lo indicas) a una asesora. motive: customer_request (el cliente lo pidió), order_issue (problema con el pedido), payment_or_delivery (pago, envío o entrega), complaint (reclamo), out_of_scope (algo que no puedes resolver con el catálogo), other. Después de esto no respondas más que una despedida breve.",
    input: z
      .object({
        reason: z.string().trim().min(3).max(300),
        motive: z.enum(HANDOFF_MOTIVES).optional(),
        context: z.string().trim().max(500).optional(),
        order_id: orderId.optional(),
      })
      .strict(),
    kind: "write",
    async run(ctx, input, deps) {
      const { motive, ...handoff } = input;
      const r = await catalog("handoff_to_human", handoff, ctx, deps);
      if (r.ok) {
        ctx.handedOff = true;
        ctx.handoffMotive = motive ?? "other";
      }
      return r;
    },
  }),
} as const satisfies Record<AgentToolName, ToolSpec<z.ZodType>>;

/** Herramientas con un parámetro `genero`: solo se le declara al modelo si el negocio separa Hombre y Mujer. */
const HERRAMIENTAS_CON_GENERO: readonly AgentToolName[] = ["search_products", "get_catalog_link"];

/**
 * Declaraciones para el modelo, SOLO de las herramientas permitidas (allowlist del agente). `genero` (el negocio separa Hombre y Mujer en su tienda y ya hay piezas de hombre):
 * sin él el parámetro `genero` no se declara y las declaraciones son EXACTAMENTE las de siempre (otros negocios no ven ningún cambio en su instrucción al modelo).
 */
export function agentToolDeclarations(allowed: readonly AgentToolName[], opciones: { genero?: boolean } = {}): AIToolDeclaration[] {
  return AGENT_TOOL_NAMES.filter((n) => allowed.includes(n)).map((name) => {
    const parameters = z.toJSONSchema(AGENT_TOOLS[name].input, { io: "input" }) as Record<string, unknown>;
    if (!opciones.genero && HERRAMIENTAS_CON_GENERO.includes(name)) {
      const { genero: _omitido, ...propiedades } = (parameters.properties ?? {}) as Record<string, unknown>;
      void _omitido;
      return { name, description: AGENT_TOOLS[name].description, parameters: { ...parameters, properties: propiedades } };
    }
    return { name, description: AGENT_TOOLS[name].description, parameters };
  });
}

export function toolKind(name: AgentToolName): "read" | "state" | "write" {
  return AGENT_TOOLS[name].kind;
}

/**
 * Ejecuta una herramienta pedida por el modelo. El nombre debe estar en la
 * allowlist; los argumentos se validan estrictos; timeout por herramienta.
 * Nunca lanza.
 */
export async function executeAgentTool(
  name: string,
  rawArgs: unknown,
  allowed: readonly AgentToolName[],
  ctx: AgentTurnToolContext,
  deps: AgentToolsDeps,
): Promise<AgentToolOutcome> {
  if (!(allowed as readonly string[]).includes(name) || !Object.hasOwn(AGENT_TOOLS, name)) {
    return fail("TOOL_NOT_ALLOWED", "Esa herramienta no está disponible.");
  }
  const tool = AGENT_TOOLS[name as AgentToolName] as unknown as ToolSpec<z.ZodType>;
  const parsed = tool.input.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    return fail("INVALID_INPUT", "Los datos de la herramienta no son válidos.", { fields: parsed.error.issues.map((i) => ({ path: i.path.join("."), code: i.code })) });
  }
  // Bloque 23: dejar de esperar NO cancela una escritura (el pedido puede quedar creado o confirmado
  // igual): se espera más y, si aun así no responde, el resultado es DESCONOCIDO, nunca "falló".
  const write = tool.kind === "write";
  const timeoutMs = write ? (deps.writeToolTimeoutMs ?? 20_000) : (deps.toolTimeoutMs ?? 5_000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      tool.run(ctx, parsed.data, deps),
      new Promise<AgentToolOutcome>((resolve) => {
        timer = setTimeout(
          () =>
            resolve(
              write
                ? fail("OUTCOME_UNKNOWN", "La operación no respondió a tiempo y no se sabe si quedó hecha. No digas que falló ni que se completó.")
                : fail("UNAVAILABLE", "La consulta tardó demasiado. Intenta de nuevo."),
            ),
          timeoutMs,
        );
      }),
    ]);
  } catch (err) {
    console.error(`[agente/herramientas] ${name} falló:`, err instanceof Error ? err.message : err);
    return fail("UNAVAILABLE", "No pudimos completar la operación. Intenta de nuevo.");
  } finally {
    if (timer) clearTimeout(timer);
  }
}
