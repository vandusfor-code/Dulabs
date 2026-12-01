/**
 * RUNTIME DEL AGENTE — un turno de conversación.
 *
 *   mensaje -> ¿ya atendido (reintento de Meta)? -> ¿una asesora tiene el chat?
 *     -> estado (memoria estructurada) -> foto citada (registro de fotos) + selección determinista
 *     -> contexto por capas
 *     -> [modelo -> ¿herramientas? -> backend valida y ejecuta -> resultado -> modelo]* (acotado)
 *     -> anclaje de la respuesta -> ¿una asesora tomó el chat? -> envío (texto y fotos, cada foto
 *        registrada con su wamid) -> estado (CAS) -> traza
 *
 * El runtime NO conoce a Gemini: usa el contrato AIProvider. El proveedor y
 * el modelo vienen de la configuración explícita (sin default ni fallback).
 *
 * La IA interpreta y conversa; todo dato comercial sale de las herramientas;
 * toda escritura la hace el motor de pedidos; tenant, canal y conversación
 * los fija este runtime a partir del webhook.
 */
import { randomUUID } from "node:crypto";
import { formatCop } from "@/lib/business-agent-quote";
import { createResolucionCatalogo, extractReferences } from "@/lib/catalogo/resolucion";
import { referenciasEscritas } from "@/lib/catalogo/referencias-sueltas";
import { publicView, type OrderChannel, type OrderPublicView } from "@/lib/catalogo/pedidos/contrato";
import { OrderError, conversationKey, nextStepOf, requestFingerprint } from "@/lib/catalogo/pedidos/motor";
import { contactRef } from "@/lib/catalogo/pedidos/log";
import { AIProviderError, type AIGenerateResult, type AIProvider, type AITurn } from "@/lib/ia-proveedores/contrato";
import { generateWithRetry } from "@/lib/ia-proveedores/reintentos";
import { addCustomerEvidence, addEvidence, checkGrounding, emptyEvidence, type Evidence, type GroundingViolation } from "@/lib/agente/anclaje";
import type { AgentRuntimeConfig } from "@/lib/agente/config";
import { HISTORY_MAX_TURNS, HISTORY_WINDOW_MS, buildSystemInstruction, historyTurns, type HistoryStore, type ReplyContext, type TurnFacts } from "@/lib/agente/contexto";
import { MAX_CART_LINES, MAX_IMAGES_REMEMBERED, MAX_RECENT_WAMIDS, rememberReferences, type ConversationState, type ConversationStateStore } from "@/lib/agente/estado";
import type { ProductMediaLedger } from "@/lib/agente/medios";
import { resolveSelection } from "@/lib/agente/seleccion";
import { conversationStage, stageGuidance, type ConversationStage } from "@/lib/agente/etapa";
import { decideLimits, type UsageReader } from "@/lib/agente/limites";
import { asksForHuman, detectIntent, type HandoffMotive, type SystemHandoffMotive, type TurnIntent } from "@/lib/agente/intencion";
import { hombresDelNegocio } from "@/lib/catalogo/genero-negocio";
import { agentToolDeclarations, catalogPublication, executeAgentTool, toolKind, type AgentToolsDeps, type AgentTurnToolContext, type QueuedImage } from "@/lib/agente/herramientas";
import { esHerramientaComercial, type AgentToolName } from "@/lib/agente/nombres-herramientas";
import { coberturaDeCiudad, type EnviosConfig, type ShippingDecision } from "@/lib/agente/envios";
import { emptyShippingEvidence } from "@/lib/agente/envios-anclaje";
import { emptyComercialEvidence, registrarHechoComercial } from "@/lib/agente/comercial-anclaje";
import { aplicarPilotoComercial } from "@/lib/agente/piloto-comercial";
import { variablesDeNegocio } from "@/lib/cms-comercial/variables-negocio";
import { textoDeEnvio } from "@/lib/agente/textos-cliente";
import { FOTO_SIN_REFERENCIA, MEDIA_DEL_CLIENTE, MEDIA_MESSAGES, hablaDePago, NON_TEXT_MESSAGES, NON_TEXT_NOTICE_COOLDOWN_MS, nonTextPolicy, type NonTextAction, type NonTextKind } from "@/lib/agente/entrada";
import {
  CHANNEL_LABEL,
  CHANNEL_QUESTION,
  CLASSIFICATION_MESSAGES,
  DEFAULT_WELCOME,
  RETAIL_GIFT_BUTTON,
  WHOLESALE_MENU,
  channelQuestionBody,
  intentMenu,
  startMessages,
  resolveStartAction,
  parseChannelChoice,
  type CustomerChannel,
  type CustomerChannelOrigin,
  type CustomerChannelStore,
} from "@/lib/agente/clasificacion";
import { isExplicitConfirmation } from "@/lib/agente/etapa";
import {
  CHECKOUT_MESSAGES,
  checkoutStepHint,
  continueCheckout,
  isCheckoutButton,
  parseSummaryAction,
  respuestaPagoNoOfrecido,
  staleCheckoutButton,
  startCheckout,
  wantsCheckout,
  type CheckoutAction,
  type CheckoutIO,
  type CheckoutResult,
  type CheckoutTexts,
} from "@/lib/agente/checkout";
import type { CheckoutStep } from "@/lib/agente/estado";
import { cierreConAceptacion, esVocabularioNeutral, politicaDeAceptacion } from "@/lib/agente/perfil-negocio";
import { formatoWhatsApp } from "@/lib/agente/formato-whatsapp";
import { esAfirmacion, esSoloSaludo, leerCantidad, modalidadInicial, numerosDelCliente, pideQuitar } from "@/lib/agente/lenguaje/interpretar";
import { addOrderStateEvidence, type OrderTracking } from "@/lib/agente/anclaje";
import { anotarPregunta, olvidarPregunta, preguntaVigente } from "@/lib/agente/primera-pregunta";

/**
 * Resultado de un envío: true/false o, con detalle, el wamid que asignó Meta (necesario para
 * registrar fotos) y, si falló, el motivo sin datos sensibles (p. ej. "meta_rejected 400/131053").
 */
export type SendOutcome = boolean | { sent: boolean; wamid: string | null; error?: string | null };

function sendResult(r: SendOutcome): { sent: boolean; wamid: string | null; error: string | null } {
  return typeof r === "boolean" ? { sent: r, wamid: null, error: null } : { sent: r.sent, wamid: r.sent ? r.wamid : null, error: r.sent ? null : (r.error ?? null) };
}

export interface AgentSender {
  sendText(text: string): Promise<SendOutcome>;
  sendImage(image: QueuedImage): Promise<SendOutcome>;
  /** Mensaje con botones de respuesta (Bloque 25: pregunta detal / por mayor). Sin él, la pregunta sale en texto. */
  sendButtons?(body: string, buttons: ReadonlyArray<{ id: string; title: string }>): Promise<SendOutcome>;
  /** Lista de WhatsApp (más de 3 opciones: p. ej. 4 formas de pago). Sin ella, las opciones salen en texto. */
  sendList?(body: string, buttonLabel: string, rows: ReadonlyArray<{ id: string; title: string }>): Promise<SendOutcome>;
  /** ¿Una asesora tomó el chat mientras el agente pensaba? (última barrera antes de enviar) */
  humanTookOver(): Promise<boolean>;
}

/** Texto del botón que abre una lista de WhatsApp (más de 3 opciones). */
export const LIST_BUTTON_LABEL = "Ver opciones";

/**
 * Bloque 30: aviso de espera. Si el MODELO tarda (el turno llama a Gemini y aún no se envió nada),
 * pasados `ms` se envía UNA vez un aviso fijo para que el cliente no sienta silencio. Nunca sale
 * después de la respuesta: cualquier envío del turno lo cancela y, si el aviso ya iba en camino,
 * espera a que llegue primero (el orden en WhatsApp se conserva).
 */
export const HOLD_NOTICE_TEXT = "Un momento, por favor 🙏 Estoy revisando la información.";
export const HOLD_NOTICE_MS = 6_000;

export function withHoldNotice(base: AgentSender, ms: number, onSent: () => void): { sender: AgentSender; start: () => void; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  let inFlight: Promise<unknown> | null = null;
  const stop = () => {
    closed = true;
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const beforeSend = async () => {
    stop();
    if (inFlight) await inFlight.catch(() => undefined);
  };
  const sender: AgentSender = {
    sendText: async (t) => (await beforeSend(), base.sendText(t)),
    sendImage: async (i) => (await beforeSend(), base.sendImage(i)),
    ...(base.sendButtons ? { sendButtons: async (b: string, bs: ReadonlyArray<{ id: string; title: string }>) => (await beforeSend(), base.sendButtons!(b, bs)) } : {}),
    ...(base.sendList ? { sendList: async (b: string, l: string, rs: ReadonlyArray<{ id: string; title: string }>) => (await beforeSend(), base.sendList!(b, l, rs)) } : {}),
    humanTookOver: () => base.humanTookOver(),
  };
  const start = () => {
    if (closed || timer || inFlight || ms <= 0) return;
    timer = setTimeout(() => {
      timer = null;
      if (closed) return;
      inFlight = base.sendText(HOLD_NOTICE_TEXT).then((r) => {
        if (r === true || (typeof r === "object" && r !== null && (r as { sent?: boolean }).sent)) onSent();
        return r;
      });
    }, ms);
    (timer as { unref?: () => void }).unref?.();
  };
  return { sender, start, stop };
}

export interface AgentLimits {
  maxRounds: number;
  maxToolCalls: number;
  maxWrites: number;
  turnDeadlineMs: number;
  modelTimeoutMs: number;
  maxOutputTokens: number;
}

export const DEFAULT_LIMITS: AgentLimits = {
  maxRounds: 4,
  maxToolCalls: 8,
  maxWrites: 1,
  turnDeadlineMs: 45_000,
  modelTimeoutMs: 15_000,
  maxOutputTokens: 1_024,
};

export interface AgentRuntimeDeps {
  config: AgentRuntimeConfig;
  provider: AIProvider;
  model: string;
  tools: AgentToolsDeps;
  state: ConversationStateStore;
  history: HistoryStore;
  sender: AgentSender;
  /** Registro de fotos enviadas (wamid -> producto). Sin él, una respuesta a una foto no se puede resolver: se pide aclaración. */
  media?: ProductMediaLedger;
  /** Consumo para los topes de costo/abuso (Bloque 14). Sin él, no se aplican topes. */
  usage?: UsageReader;
  /** Bloque 29: lee las referencias escritas en una foto del cliente (lectura-referencias.ts). Sin él, se piden escritas. */
  readImageReferences?: (mediaId: string) => Promise<string[]>;
  /** Bloque 30: ms antes del aviso de espera (solo con el checkout conversacional). 0 = sin aviso. Por defecto HOLD_NOTICE_MS. */
  holdNoticeMs?: number;
  /** Bloque 25: canal por contacto. Obligatorio si config.classifyCustomers (sin él, el turno no sigue: fail-closed). */
  classification?: CustomerChannelStore;
  limits?: Partial<AgentLimits>;
  log?: (trace: AgentTurnTrace) => void;
  now?: () => number;
  retry?: { sleep?: (ms: number) => Promise<void>; random?: () => number };
}

export interface AgentTurnInput {
  tenantId: string;
  phoneNumberId: string;
  waId: string;
  wamid: string;
  text: string;
  requestId?: string;
  /** context de Meta: el mensaje citado (wamid) o si fue reenviado. */
  replyTo?: { wamid?: string | null; forwarded?: boolean } | null;
  /**
   * Todos los mensajes que atiende este turno (ráfaga del buzón), en orden; `wamid` es el
   * más nuevo y `text` los reúne. Sin él, el turno atiende solo `wamid`.
   */
  wamids?: readonly string[];
  /**
   * Mensaje SIN texto (nota de voz, imagen, documento…; Bloque 23): lo resuelve la política
   * determinista de entrada.ts, sin modelo. `text` llega vacío.
   */
  nonText?: {
    kind: NonTextKind;
    caption?: string | null;
    mediaId?: string | null;
    /** FASE 2: el número transcribe notas de voz y ESTA no se pudo entender: se pide escrita (sin decir que no escucha audios). */
    audioNoEntendido?: boolean;
  } | null;
  /**
   * Bloque 26: id del botón de WhatsApp que tocó el cliente (solo si llegó; el buzón guarda solo el
   * texto, y entonces la acción se decide por el título exacto del botón). Nunca lo interpreta el modelo.
   */
  buttonId?: string | null;
}

export type AgentTurnOutcome = "replied" | "handoff" | "fallback" | "preempted" | "safety" | "duplicate" | "rate_limited";

/**
 * Bloque 34: saludo de un cliente conocido. `{nombre}` = su primer nombre; sin nombre confiable (o si
 * es un teléfono), se quita con la coma o el espacio que lo acompaña ("¡Hola, {nombre}!" => "¡Hola!").
 */
export function saludoConocido(plantilla: string, nombre: string | null): string {
  const primero = nombre?.trim().split(/\s+/)[0] ?? "";
  const valido = primero.length >= 2 && primero.length <= 30 && /^\p{L}[\p{L}'’-]*$/u.test(primero);
  return valido ? plantilla.replace(/\{nombre\}/g, primero) : plantilla.replace(/,?\s*\{nombre\}/g, "").replace(/\s+([!?.,])/g, "$1");
}

/** Bloque 32: textos del checkout configurados por el negocio (`negocio.pedido`). */
function checkoutTexts(b: AgentRuntimeConfig["business"], envios?: EnviosConfig | null): CheckoutTexts | undefined {
  const p = b.pedido;
  // Fase 3B.6: la línea del resumen sobre el envío del bloque `envios` (texto del negocio) manda sobre la nota general.
  const resumenEnvio = envios?.texto_resumen;
  if (!p && !resumenEnvio) return undefined;
  return { paymentQuestion: p?.pregunta_pago, shippingNote: resumenEnvio ?? p?.nota_envio_domicilio, wholesaleMinimum: p?.minimo_mayorista, confirmedNote: p?.nota_confirmado, storeAddress: p?.direccion_tienda };
}

export interface AgentTurnTrace {
  log: "agent_turn";
  request_id: string;
  business_id: string;
  contact_ref: string;
  /** wamid del mensaje del cliente (correlación con Meta y con dulabs_mensajes_log; no es dato personal). */
  wamid: string;
  turn: number;
  provider: string;
  model: string;
  outcome: AgentTurnOutcome;
  rounds: number;
  tool_calls: Array<{ name: string; result: string; ms: number; args: Record<string, unknown> }>;
  usage: { input: number; output: number; thinking: number; cached: number };
  latency_ms: number;
  retries: number;
  /**
   * `values`: solo los MONTOS bloqueados (con "$", "COP" o "mil"; nunca referencias, enlaces ni otros
   * números, que podrían ser datos del cliente) para diagnosticar qué cifra inventó el modelo.
   */
  grounding: { violations: GroundingViolation["kind"][]; corrected: boolean; values?: string[]; /** Bloque 29 · PR 5: tipos de afirmación comercial sin respaldo (percent_unbacked, offer_unbacked…), sin ningún valor ni nombre. */ codes?: string[] };
  order_id: string | null;
  images: number;
  error_kind: string | null;
  state_saved: boolean;
  /** true solo si WhatsApp aceptó el mensaje de texto (outcome dice qué se decidió; esto, si salió). */
  sent: boolean;
  /** A qué respondió el cliente (sin contenido): foto de producto, otro mensaje, reenviado o nada. */
  reply_to: ReplyContext["kind"] | null;
  /** Cómo señaló el cliente el producto en este mensaje (sin texto). */
  selection: Array<{ reference: string; via: string }>;
  clarification_needed: boolean;
  /** Etapa derivada por el backend al empezar el turno y al terminarlo. */
  stage: { start: ConversationStage | null; end: ConversationStage | null };
  /** Entrega: wamid del texto y de cada foto (y si la foto quedó registrada para poder citarla); motivo si falló. */
  delivery: { text_wamid: string | null; text_error: string | null; images: Array<{ reference: string; wamid: string | null; recorded: boolean; error?: string | null }> };
  /** Qué entró (sin contenido): mensajes atendidos en este turno y largo del texto. */
  input: { wamids: string[]; messages: number; chars: number };
  /** Contexto confiable con el que se decidió (sin datos personales). */
  context: { channel: string | null; cart_lines: number; open_options: number; proposal_presented: boolean; active_order: string | null } | null;
  /** Consumo medido y decisión de topes (null = no se midió). */
  limits: { contact_minute: number; contact_day: number; tenant_tokens_day: number; decision: string } | null;
  /** Qué intentó resolver el turno (derivado de las herramientas pedidas y del resultado; ver intencion.ts). */
  intent: TurnIntent | null;
  /** Traspaso a una asesora: quién lo decidió y el motivo CERRADO (nunca el texto libre). */
  handoff: { source: "customer" | "model" | "system"; motive: HandoffMotive | SystemHandoffMotive } | null;
  /** Mensaje sin texto y la política que aplicó el backend (Bloque 23); null = mensaje de texto. */
  non_text: { kind: NonTextKind; action: NonTextAction } | null;
  /** Bloque 29: referencias leídas en la foto del cliente y cuántas existen en el catálogo (sin los códigos). */
  image_references?: { read: number; valid: number };
  /** Bloque 30: se envió el aviso de espera ("un momento, por favor"). */
  hold_notice?: boolean;
  /**
   * Bloque 25 — clasificación detal / por mayor del contacto (null = el número no clasifica):
   * asked (se le preguntó), classified (quedó clasificado en este turno), known (ya lo estaba),
   * change_requested (pidió el otro canal: asesora), order_mismatch (pedido abierto de otro canal: asesora).
   */
  classification: { action: "asked" | "classified" | "known" | "change_requested" | "order_mismatch"; channel: OrderChannel | null; origin: CustomerChannelOrigin | null } | null;
  /** Bloque 26 — acción de inicio que resolvió el backend sin modelo (menú, búsqueda guiada o catálogo). `first_question`: al elegir detal se contesta lo que ya había preguntado (con el modelo). */
  start: "intent_menu" | "wholesale_welcome" | "known_greeting" | "search_prompt" | "catalog_link" | "first_question" | null;
  /** Bloque 27 — checkout conversacional: paso en que quedó y qué decidió el backend (sin datos del cliente). */
  checkout?: { step: CheckoutStep | null; action: CheckoutAction } | null;
  /** Fase 3B.6 — lo que decidió el motor de envíos en el turno (sin la ciudad ni datos del cliente): estado, tipo de tiempo, código y si pasó a una persona. */
  shipping?: { status: ShippingDecision["status"]; eta_type: ShippingDecision["eta_type"]; reason: string; handoff: boolean } | null;
}

// Mensajes FIJOS (sin IA): nunca afirman datos comerciales.
export const FALLBACK_MESSAGES = {
  technical: "Disculpa, tuve un inconveniente para responderte. ¿Me lo escribes de nuevo en un momento?",
  handoff: "Te comunico con una asesora para ayudarte mejor. En breve te escribe.",
  safety: "Disculpa, con eso no puedo ayudarte por aquí. ¿Te ayudo con algo de nuestro catálogo?",
  unverified: "Disculpa, no pude verificar esa información en el catálogo. ¿Me confirmas la referencia o el producto que buscas?",
  /** Bloque 29 · PR 5: una afirmación sobre ofertas, descuentos, combos, campañas, vigencias o políticas que el sistema no respalda (aun después de corregirla): una persona la confirma. */
  commercial: "Disculpa, no pude verificar esa información (promoción, descuento o política del negocio). Una asesora te la confirma en breve.",
  /** Bloque 23: una escritura quedó sin respuesta (no se sabe si se hizo): ni "listo" ni "falló". */
  pending: "Estoy verificando el estado de tu pedido. Escríbeme de nuevo en un momento y te confirmo cómo quedó.",
} as const;

/**
 * Bloque 28 (auditoría final): la selección no cambió porque el backend rechazó el cambio y el modelo no
 * supo decirlo: en vez de un "no pude verificar" genérico, la pregunta CONCRETA que falta (nunca "no entendí").
 */
export const CART_CLARIFY: Readonly<Partial<Record<string, string>>> = {
  CHOICE_REQUIRED: "¿Cuál de las opciones quieres? 😊 Escríbeme el número o responde a la foto del producto.",
  QUANTITY_NOT_STATED: "¿Cuántas unidades quieres? 😊",
  SELECTION_INCOMPLETE: "¿Quieres todos los productos que te mostré o solo algunos? 😊",
  REFERENCE_NOT_ALLOWED: "¿Me confirmas cuál producto quieres? 😊 Puedes escribirme su nombre o su referencia.",
};

/** Bloque 28 (auditoría final): el modelo afirmó un estado que la BD no respalda => se cuenta el estado REAL (fijo). */
export function realOrderStatus(order: { order_id: string; tracking?: OrderTracking }): string | null {
  const t = order.tracking;
  if (!t) return null;
  const etapa = { confirmado: "confirmado (aún no se prepara)", en_preparacion: "en preparación", enviado: "enviado", entregado: "entregado" }[t.etapa];
  const pago = t.pago === "recibido" ? "el pago está recibido" : "el pago está pendiente de verificación";
  return `Según nuestro sistema, tu pedido ${order.order_id} está ${etapa} y ${pago}. Una asesora te confirma cualquier novedad 😊`;
}

/** Bloque 28: herramientas de SOLO LECTURA para responder una pregunta durante el checkout (nunca escriben). */
const SIDE_QUESTION_TOOLS: readonly AgentToolName[] = [
  "search_products",
  "more_products",
  "similar_products",
  "resolve_product_by_reference",
  "resolve_product_by_attributes",
  "get_product_details",
  "get_catalog_link",
  "get_customer_context",
  // Fase 3B.6: una pregunta de envío durante el checkout se responde SOLO con el motor de envíos (lectura pura).
  "consultar_envio",
  // Bloque 29 · PR 5: una pregunta de promoción, combo, campaña o política durante el checkout se responde SOLO con lo publicado (lectura pura).
  "consultar_ofertas",
  "consultar_combos",
  "consultar_campanas",
  "consultar_contenido_comercial",
];
const STEP_LABEL: Readonly<Record<CheckoutStep, string>> = {
  name: "nombre",
  delivery: "forma de entrega",
  address: "dirección",
  city: "ciudad",
  reference: "referencia de la entrega",
  payment: "forma de pago",
  summary: "resumen del pedido",
  // Fase 3B.4
  phone: "teléfono de contacto",
  department: "departamento",
  neighborhood: "barrio",
  office: "oficina de la transportadora",
  document: "documento de identidad",
  fix: "corrección de un dato",
};
const SIDE_QUESTION_RULES = (step: CheckoutStep) =>
  `El cliente está REGISTRANDO su pedido con el sistema (paso actual: ${STEP_LABEL[step]}) y te hizo una pregunta. Responde SOLO esa pregunta, en 1 a 3 frases, con datos de las herramientas o de la configuración del negocio (políticas). Si el dato no está (por ejemplo, el costo o el tiempo del envío no están configurados), dilo con honestidad y di que una asesora lo confirma al registrar el pedido. No pidas nombre, dirección, entrega ni pago; no confirmes ni registres pedidos; no agregues ni quites productos; no repitas la pregunta del paso: el sistema la repite después de tu respuesta.`;

const CORRECTION = (v: GroundingViolation[]) =>
  v.some((x) => x.kind === "commercial") && !v.some((x) => x.kind === "shipping")
    ? "[VERIFICACIÓN DEL SISTEMA] Dijiste algo sobre ofertas, descuentos, porcentajes, combos, campañas, vigencias o políticas del negocio que el sistema NO respalda. Llama a la herramienta que corresponde (consultar_ofertas, consultar_combos, consultar_campanas o consultar_contenido_comercial) y responde SOLO con lo que devuelva: cita beneficio, vigencia, condiciones y cifras tal cual y no calcules nada. Si devuelve empty=true, di con naturalidad que por ahora no hay; si no puedes verificarlo, ofrece una asesora. No menciones esta verificación."
    : v.some((x) => x.kind === "shipping")
    ? "[VERIFICACIÓN DEL SISTEMA] Dijiste algo sobre el envío (tiempo, cobertura, costo o transportadora) que el sistema NO respalda. Llama a consultar_envio con la ciudad del cliente y responde SOLO con lo que devuelva: repite customer_text tal cual, el mismo día solo como una posibilidad (nunca una garantía) y ningún costo, transportadora o cobertura que no venga en su respuesta. Si no puedes verificarlo, ofrece una asesora. No menciones esta verificación."
    : v.some((x) => x.kind === "cart")
    ? "[VERIFICACIÓN DEL SISTEMA] La selección NO cambió: la herramienta rechazó el cambio (lee su motivo). No digas que agregaste o dejaste listo nada: hazle al cliente la pregunta concreta que indica la herramienta (cuál producto o cuántas unidades). No menciones esta verificación."
    : `[VERIFICACIÓN DEL SISTEMA] Tu respuesta incluye datos que no vienen de las herramientas (${v
    .map((x) => x.value)
    .slice(0, 5)
    .join(", ")}). Reescríbela usando SOLO referencias, precios y cantidades devueltos por las herramientas, o consulta la herramienta que corresponda. No menciones esta verificación.`;

/** Los TIPOS de afirmación comercial sin respaldo (sin el valor ni el nombre que escribió el modelo): para diagnosticar sin guardar contenido. */
function registrarCodigosComerciales(trace: AgentTurnTrace, violations: GroundingViolation[]): void {
  const tipos = [...new Set(violations.filter((v) => v.kind === "commercial").map((v) => v.value.split(":")[0]))];
  if (tipos.length > 0) trace.grounding.codes = [...new Set([...(trace.grounding.codes ?? []), ...tipos])];
}

/** Resumen SEGURO de argumentos: referencias, cantidades y números; de los textos libres solo el largo. */
export function summarizeArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args ?? {}).slice(0, 10)) {
    if (typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = /^[A-Z]{1,6}-\d{6,}$|^DL-ORD-[0-9A-Z]{6}$/.test(v.toUpperCase()) || /^cf_[0-9a-z]{16}$/.test(v) ? v.slice(0, 24) : `<text:${v.length}>`;
    else if (Array.isArray(v)) out[k] = v.slice(0, 10).map((x) => (typeof x === "object" && x ? summarizeArgs(x as Record<string, unknown>) : typeof x === "string" ? (/^[A-Z]{1,6}-\d{6,}$/i.test(x) ? x : `<text:${x.length}>`) : x));
    else out[k] = typeof v;
  }
  return out;
}

function channelFor(config: AgentRuntimeConfig, activeOrder: OrderPublicView | null): { channel: OrderChannel; source: "number_config" | "catalog_request" } {
  if (config.channel === "wholesale") return { channel: "wholesale", source: "number_config" };
  // Mayorista solo si la conversación trae una solicitud FIRMADA del link mayorista (verificada por el backend).
  if (activeOrder?.channel === "wholesale" && !["completed", "cancelled", "expired", "rejected"].includes(activeOrder.status)) return { channel: "wholesale", source: "catalog_request" };
  return { channel: "retail", source: "number_config" };
}

/**
 * Foto citada: SOLO si el registro dice que es de ESTA conversación; el producto se vuelve a
 * consultar AHORA (la referencia debe seguir siendo el MISMO producto que se fotografió).
 */
async function repliedPhoto(
  deps: AgentRuntimeDeps,
  input: AgentTurnInput,
  key: { tenantId: string; phoneNumberId: string; waId: string },
  wamid: string,
): Promise<Extract<ReplyContext, { kind: "product_image" }> | null> {
  const sentImage = deps.media ? await deps.media.findByWamid(key, wamid).catch(() => null) : null;
  if (!sentImage) return null;
  const [p, product] = await Promise.all([
    createResolucionCatalogo({ repo: deps.tools.catalog })
      .resolverReferencia(input.tenantId, sentImage.reference)
      .catch(() => null),
    deps.tools.catalog.getProductByReference(input.tenantId, sentImage.reference).catch(() => null),
  ]);
  const same = !!p && !!product && (sentImage.productId === null || product.id === sentImage.productId);
  return {
    kind: "product_image",
    reference: sentImage.reference,
    name: (p?.name ?? sentImage.reference).slice(0, 160),
    status: !same || p.status !== "ACTIVE" ? "unavailable" : p.availability === "sold_out" ? "sold_out" : "available",
  };
}

/** Bloque 29/30: qué hacer con una foto, video o archivo del cliente (tabla en entrada.ts). */
export type CustomerMediaDecision = (
  | { tipo: "comprobante" | "posventa"; orderId: string; etapa: string }
  | { tipo: "leyenda"; texto: string }
  | { tipo: "pedir" }
) & { read?: { read: number; valid: number } };

/**
 * Decide por el pedido abierto, el texto de la foto y la referencia escrita EN la foto (validada
 * contra el catálogo). null = el pedido no se pudo consultar (se conserva lo de antes: asesora).
 * La usan el turno (runAgentTurn) y el webhook, que agrupa varias fotos seguidas en el buzón.
 */
export async function classifyCustomerMedia(
  deps: Pick<AgentRuntimeDeps, "tools" | "readImageReferences">,
  who: { tenantId: string; contact: { phoneNumberId: string; waId: string }; requestId?: string },
  media: { kind: NonTextKind; caption?: string | null; mediaId?: string | null; ckStep: string | null },
): Promise<CustomerMediaDecision | null> {
  let order: Awaited<ReturnType<AgentToolsDeps["engine"]["getOrder"]>> | null = null;
  try {
    order = await deps.tools.engine.getOrder({ tenantId: who.tenantId, contact: who.contact, requestId: who.requestId });
  } catch (err) {
    // Sin pedido abierto es lo normal; si NO se pudo consultar, se conserva lo de antes (asesora).
    if (!(err instanceof OrderError)) return null;
  }
  const ck = order?.checkout ?? null;
  const texto = typeof media.caption === "string" ? media.caption.trim().slice(0, 1_000) : "";
  // Un texto que NO habla de pago ("me gustó esta", "¿lo tienen en plateado?") manda sobre el pedido abierto.
  const deProducto = texto !== "" && !hablaDePago(texto);
  if (order && ck && !deProducto) {
    if (ck.stage === "enviado" || ck.stage === "entregado") return { tipo: "posventa", orderId: order.orderId, etapa: ck.stage };
    if (media.kind !== "video" && ck.paymentMethod === "transferencia" && ck.paymentStatus === "pendiente") return { tipo: "comprobante", orderId: order.orderId, etapa: ck.stage };
  }
  if (media.ckStep) return { tipo: "pedir" };
  // La referencia escrita EN la foto (la marca del catálogo): solo si existe en ESTE catálogo y está activa.
  let refs: string[] = [];
  let read: { read: number; valid: number } | undefined;
  if (media.kind === "image" && media.mediaId && deps.readImageReferences) {
    const leidas = (await deps.readImageReferences(media.mediaId).catch(() => [] as string[])).slice(0, 5);
    const productos = leidas.length > 0 ? await deps.tools.catalog.getProductsByReferences(who.tenantId, leidas).catch(() => []) : [];
    refs = leidas.filter((r) => productos.some((p) => p.reference === r && p.status === "ACTIVE"));
    read = { read: leidas.length, valid: refs.length };
  }
  if (texto || refs.length > 0) return { tipo: "leyenda", texto: [texto, refs.length > 0 ? `(referencia en la foto: ${refs.join(", ")})` : ""].filter(Boolean).join("\n"), ...(read ? { read } : {}) };
  return { tipo: "pedir", ...(read ? { read } : {}) };
}

export async function runAgentTurn(depsEntrada: AgentRuntimeDeps, input: AgentTurnInput): Promise<{ outcome: AgentTurnOutcome; reply: string | null; trace: AgentTurnTrace }> {
  // Bloque 29 · piloto: con `negocio.comercial_piloto`, un contacto que no está en la lista conversa como si el número no tuviera las herramientas comerciales.
  let deps = aplicarPilotoComercial(depsEntrada, input.waId);
  const limits = { ...DEFAULT_LIMITS, ...deps.limits };
  const now = deps.now ?? Date.now;
  const started = now();
  const deadlineAt = started + limits.turnDeadlineMs;
  const requestId = input.requestId ?? randomUUID();
  const key = { tenantId: input.tenantId, phoneNumberId: input.phoneNumberId, waId: input.waId };
  const contact = { phoneNumberId: input.phoneNumberId, waId: input.waId };
  // Bloque 27: con el checkout del sistema, el modelo NO confirma pedidos (confirm_order no existe para él).
  const allowed = deps.config.checkoutEnabled ? deps.config.tools.filter((t) => t !== "confirm_order") : deps.config.tools;

  const trace: AgentTurnTrace = {
    log: "agent_turn",
    request_id: requestId,
    business_id: input.tenantId,
    contact_ref: contactRef(input.waId),
    wamid: input.wamid.slice(0, 200),
    turn: 0,
    provider: deps.provider.id,
    model: deps.model,
    outcome: "fallback",
    rounds: 0,
    tool_calls: [],
    usage: { input: 0, output: 0, thinking: 0, cached: 0 },
    latency_ms: 0,
    retries: 0,
    grounding: { violations: [], corrected: false },
    order_id: null,
    images: 0,
    error_kind: null,
    state_saved: false,
    sent: false,
    reply_to: null,
    selection: [],
    clarification_needed: false,
    stage: { start: null, end: null },
    delivery: { text_wamid: null, text_error: null, images: [] },
    limits: null,
    intent: null,
    handoff: null,
    non_text: null,
    classification: null,
    start: null,
    checkout: null,
    input: { wamids: (input.wamids && input.wamids.length > 0 ? [...input.wamids] : [input.wamid]).map((w) => w.slice(0, 200)).slice(0, 10), messages: input.wamids?.length || 1, chars: input.text.length },
    context: null,
  };
  let hold: ReturnType<typeof withHoldNotice> | null = null;
  const finish = (outcome: AgentTurnOutcome, reply: string | null) => {
    hold?.stop();
    trace.outcome = outcome;
    trace.intent = detectIntent(trace.tool_calls.map((c) => c.name), outcome);
    trace.latency_ms = now() - started;
    deps.log?.(trace);
    return { outcome, reply, trace };
  };

  // Seguridad de configuración (defensa en profundidad: el webhook ya resolvió el negocio).
  if (deps.config.tenantId !== input.tenantId || deps.config.phoneNumberId !== input.phoneNumberId || deps.provider.id !== deps.config.provider) {
    trace.error_kind = "config_mismatch";
    return finish("fallback", null);
  }
  // Formato de WhatsApp: el texto sale sin asteriscos de Markdown a la vista (**x** -> *x*).
  {
    const base = deps.sender;
    deps = { ...deps, sender: { ...base, sendText: (t) => base.sendText(formatoWhatsApp(t)) } };
  }
  // Bloque 30 (solo con el checkout conversacional): aviso de espera si el modelo tarda.
  const holdMs = deps.holdNoticeMs ?? HOLD_NOTICE_MS;
  if (deps.config.checkoutEnabled && holdMs > 0) {
    hold = withHoldNotice(deps.sender, holdMs, () => (trace.hold_notice = true));
    const baseProvider = deps.provider;
    const h = hold;
    deps = { ...deps, sender: h.sender, provider: { id: baseProvider.id, generate: (req, signal) => (h.start(), baseProvider.generate(req, signal)) } };
  }

  // 1) Memoria estructurada.
  let loaded: Awaited<ReturnType<ConversationStateStore["load"]>>;
  try {
    loaded = await deps.state.load(key);
  } catch {
    trace.error_kind = "state_unavailable";
    const r = sendResult(await deps.sender.sendText(FALLBACK_MESSAGES.technical).catch(() => false));
    trace.sent = r.sent;
    trace.delivery.text_wamid = r.wamid;
    trace.delivery.text_error = r.error;
    return finish("fallback", r.sent ? FALLBACK_MESSAGES.technical : null);
  }
  const wamids = input.wamids && input.wamids.length > 0 ? [...input.wamids] : [input.wamid];
  // Reintento de Meta / mensaje doble ya atendido: ni modelo ni respuesta (el webhook también deduplica; esto es la segunda barrera).
  if (wamids.every((w) => loaded.state.recentWamids.includes(w))) {
    trace.turn = loaded.state.turn;
    return finish("duplicate", null);
  }
  // Una asesora ya tiene el chat: no se gasta una llamada al modelo ni se responde.
  if (await deps.sender.humanTookOver().catch(() => false)) {
    trace.turn = loaded.state.turn;
    return finish("preempted", null);
  }
  // Topes de costo/abuso (Bloque 14): se deciden ANTES de gastar una llamada al modelo.
  const usage = deps.usage ? await deps.usage.read({ tenantId: input.tenantId, phoneNumberId: input.phoneNumberId, contactRef: trace.contact_ref }).catch(() => null) : null;
  const limit = decideLimits(usage, deps.config.limits);
  if (usage) trace.limits = { contact_minute: usage.contactMinute, contact_day: usage.contactDay, tenant_tokens_day: usage.tenantTokensDay, decision: limit.action === "allow" ? "allow" : `${limit.action}:${limit.reason}` };
  const seen = { ...loaded.state, recentWamids: [...loaded.state.recentWamids.filter((w) => !wamids.includes(w)), ...wamids].slice(-MAX_RECENT_WAMIDS) };
  /** Traspaso decidido por el backend (sin modelo): pausa + mensaje fijo. false = no se pudo pausar. */
  const handOffNow = async (motive: SystemHandoffMotive | HandoffMotive, source: "customer" | "system", reason: string, message: string = FALLBACK_MESSAGES.handoff, orderId?: string) => {
    try {
      await deps.tools.engine.requestHandoff({ tenantId: input.tenantId, contact, reason, actor: "system", requestId, ...(orderId ? { orderId } : {}) });
    } catch {
      return false;
    }
    trace.handoff = { source, motive };
    const r = sendResult(await deps.sender.sendText(message).catch(() => false));
    trace.sent = r.sent;
    trace.delivery.text_wamid = r.wamid;
    trace.delivery.text_error = r.error;
    trace.state_saved = await deps.state.save(key, { ...seen, handoffTurn: seen.turn }, loaded.version).catch(() => false);
    return true;
  };
  /** Bloque 29: qué hacer con una foto, video o archivo del cliente según su pedido (tabla en entrada.ts). */
  const mediaDelCliente = async (
    kind: NonTextKind,
    caption: string | null | undefined,
    ckStep: string | null,
    mediaId: string | null | undefined,
  ): Promise<CustomerMediaDecision | null> => {
    const d = await classifyCustomerMedia(deps, { tenantId: input.tenantId, contact, requestId }, { kind, caption, mediaId, ckStep });
    if (d?.read) trace.image_references = d.read;
    return d;
  };
  if (limit.action !== "allow") {
    trace.turn = loaded.state.turn;
    if (limit.action === "throttle") {
      // Spam o bucle: ni modelo ni respuesta; el mensaje queda como atendido.
      trace.state_saved = await deps.state.save(key, seen, loaded.version).catch(() => false);
      return finish("rate_limited", null);
    }
    // Tope del día: una asesora sigue la conversación (mensaje fijo, sin modelo).
    trace.error_kind = `limit_${limit.reason}`;
    if (await handOffNow(`limit_${limit.reason}`, "system", `Límite de uso del asistente (${limit.reason})`)) return finish("handoff", trace.sent ? FALLBACK_MESSAGES.handoff : null);
    trace.state_saved = await deps.state.save(key, seen, loaded.version).catch(() => false);
    return finish("rate_limited", null);
  }
  // Mensaje sin texto (Bloque 23): política determinista, sin modelo (entrada.ts).
  if (input.nonText) {
    const policy = nonTextPolicy(input.nonText.kind) ?? { kind: "other" as const, action: "ignore" as const };
    trace.non_text = { kind: policy.kind, action: policy.action };
    trace.turn = loaded.state.turn;
    const sendFixed = async (text: string) => {
      const r = sendResult(await deps.sender.sendText(text).catch(() => false));
      trace.sent = r.sent;
      trace.delivery.text_wamid = r.wamid;
      trace.delivery.text_error = r.error;
      return r.sent;
    };
    // Bloque 28: con un pedido en registro, una ubicación en el paso de la dirección no pasa a una asesora:
    // se pide la dirección escrita (el checkout sigue).
    // (Con el checkout encendido, la config ya garantiza las opciones del negocio: sin ellas es inválida.)
    const ckOpciones = deps.config.checkoutEnabled ? deps.config.checkoutOptions : null;
    const ckStep = ckOpciones ? (loaded.state.checkout?.step ?? null) : null;
    const pasoHint = (step: CheckoutStep) => checkoutStepHint(ckOpciones!, step, loaded.state.checkout?.delivery ?? null);
    // Igual una foto o un documento en la dirección o la ciudad (una captura de la dirección): se pide escrito.
    const pideEscrito =
      ckStep === "address" && policy.kind === "location"
        ? CHECKOUT_MESSAGES.locationNeedsText
        : (ckStep === "address" || ckStep === "city") && (policy.kind === "image" || policy.kind === "document")
          ? CHECKOUT_MESSAGES.mediaNeedsText(ckStep)
          : null;
    if (ckStep && pideEscrito) {
      const sent = await sendFixed(pideEscrito);
      trace.checkout = { step: ckStep, action: "invalid" };
      trace.state_saved = await deps.state.save(key, seen, loaded.version).catch(() => false);
      return finish("replied", sent ? pideEscrito : null);
    }
    // Bloque 29 (solo con el checkout conversacional): foto, video o archivo del cliente (tabla en entrada.ts).
    const media = deps.config.checkoutEnabled && MEDIA_DEL_CLIENTE.has(policy.kind) ? await mediaDelCliente(policy.kind, input.nonText.caption, ckStep, input.nonText.mediaId) : null;
    if (media?.tipo === "leyenda") {
      // La leyenda se atiende como un mensaje de texto (turno normal, más abajo).
      input = { ...input, text: media.texto, nonText: null };
    } else {
      if (media?.tipo === "comprobante") {
        const message = MEDIA_MESSAGES.comprobante(policy.kind);
        if (await handOffNow("payment_or_delivery", "system", `Posible comprobante de pago del pedido ${media.orderId} (transferencia pendiente)`, message, media.orderId)) return finish("handoff", trace.sent ? message : null);
      } else if (media?.tipo === "posventa") {
        const message = NON_TEXT_MESSAGES.handoff(policy.kind);
        if (await handOffNow("order_issue", "system", `El cliente envió una imagen o archivo sobre el pedido ${media.orderId} (${media.etapa})`, message, media.orderId)) return finish("handoff", trace.sent ? message : null);
      } else if (media?.tipo === "pedir") {
        let next: ConversationState = { ...seen, turn: seen.turn + 1, lastInteractionAt: new Date(now()).toISOString() };
        trace.turn = next.turn;
        const last = next.nonTextNoticeAt ? Date.parse(next.nonTextNoticeAt) : NaN;
        if (Number.isFinite(last) && now() - last < NON_TEXT_NOTICE_COOLDOWN_MS) {
          // Varias fotos seguidas: un solo aviso (anti-spam).
          trace.state_saved = await deps.state.save(key, next, loaded.version).catch(() => false);
          return finish("rate_limited", null);
        }
        const text = ckStep ? MEDIA_MESSAGES.enCheckout(pasoHint(ckStep)) : MEDIA_MESSAGES.pideReferencia(policy.kind);
        const sent = await sendFixed(text);
        if (sent) next = { ...next, nonTextNoticeAt: new Date(now()).toISOString(), ...(ckStep ? {} : { fotoPedidaTurn: next.turn }) };
        trace.state_saved = await deps.state.save(key, next, loaded.version).catch(() => false);
        return finish("replied", sent ? text : null);
      }
      if (policy.action === "handoff") {
        const message = NON_TEXT_MESSAGES.handoff(policy.kind);
        // Motivo de la lista cerrada existente ("algo que el asistente no puede resolver"); el tipo exacto queda en trace.non_text.
        if (await handOffNow("out_of_scope", "system", "El cliente envió una imagen, archivo o ubicación que el asistente no puede revisar", message)) return finish("handoff", trace.sent ? message : null);
        // La pausa no se pudo registrar: no se promete una asesora; se dice la verdad.
        trace.error_kind = "handoff_failed";
        const failed = NON_TEXT_MESSAGES.handoffFailed(policy.kind);
        const sent = await sendFixed(failed);
        trace.state_saved = await deps.state.save(key, seen, loaded.version).catch(() => false);
        return finish("fallback", sent ? failed : null);
      }
      if (policy.action === "ignore") {
        trace.state_saved = await deps.state.save(key, seen, loaded.version).catch(() => false);
        return finish("rate_limited", null);
      }
      // ask_text: nota de voz / mensaje que Meta no pudo entregar. Si responde a una foto de ESTA
      // conversación, el producto queda señalado para el siguiente mensaje ("quiero ese").
      let next: ConversationState = { ...seen, turn: seen.turn + 1, lastInteractionAt: new Date(now()).toISOString() };
      trace.turn = next.turn;
      const photo = input.replyTo?.forwarded ? null : input.replyTo?.wamid ? await repliedPhoto(deps, input, key, input.replyTo.wamid) : null;
      trace.reply_to = input.replyTo?.forwarded ? "forwarded" : input.replyTo?.wamid ? (photo ? "product_image" : "unknown_message") : null;
      if (photo) {
        next = rememberReferences(next, [photo.reference], "image");
        next = { ...next, selection: [{ reference: photo.reference, via: "image_reply", turn: next.turn }] };
        trace.selection = [{ reference: photo.reference, via: "image_reply" }];
      }
      const last = next.nonTextNoticeAt ? Date.parse(next.nonTextNoticeAt) : NaN;
      if (Number.isFinite(last) && now() - last < NON_TEXT_NOTICE_COOLDOWN_MS) {
        // Ya se le pidió escribir hace poco: no se repite el aviso (anti-spam), pero la foto citada queda señalada.
        trace.state_saved = await deps.state.save(key, next, loaded.version).catch(() => false);
        return finish("rate_limited", null);
      }
      // FASE 2: el número transcribe notas de voz, pero esta no se entendió: se pide escrita sin decir "no escucho audios".
      const noEntendido = policy.kind === "audio" && input.nonText?.audioNoEntendido === true;
      const text =
        policy.kind === "unsupported"
          ? NON_TEXT_MESSAGES.unsupported
          : photo
            ? NON_TEXT_MESSAGES.audioAboutProduct({ reference: photo.reference, name: photo.name, available: photo.status === "available" })
            : ckStep
              ? // Bloque 28: con un pedido en registro, se dice exactamente qué dato falta.
                noEntendido
                ? NON_TEXT_MESSAGES.audioNoEntendidoEnCheckout(pasoHint(ckStep))
                : `Por ahora no puedo escuchar notas de voz 🙏 ${pasoHint(ckStep)}`
              : noEntendido
                ? NON_TEXT_MESSAGES.audioNoEntendido
                : NON_TEXT_MESSAGES.audio;
      const sent = await sendFixed(text);
      if (sent) next = { ...next, nonTextNoticeAt: new Date(now()).toISOString() };
      trace.state_saved = await deps.state.save(key, next, loaded.version).catch(() => false);
      return finish("replied", sent ? text : null);
    }
  }

  // Bloque 29: "sí" justo después de "¿me escribes la referencia? … o te comunico con una asesora" => asesora.
  if (deps.config.checkoutEnabled && loaded.state.fotoPedidaTurn === loaded.state.turn && esAfirmacion(input.text) && extractReferences(input.text).length === 0) {
    trace.turn = loaded.state.turn;
    if (await handOffNow("customer_request", "customer", "El cliente envió una foto y pidió una asesora")) return finish("handoff", trace.sent ? FALLBACK_MESSAGES.handoff : null);
  }

  // Bloque 30: ráfaga SOLO de fotos sin texto ni referencia legible (agrupadas en el buzón): UN aviso que pide las referencias.
  if (deps.config.checkoutEnabled) {
    const lineas = input.text.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lineas.length > 0 && lineas.every((l) => l === FOTO_SIN_REFERENCIA)) {
      let next: ConversationState = { ...seen, turn: seen.turn + 1, lastInteractionAt: new Date(now()).toISOString() };
      trace.turn = next.turn;
      // La ráfaga siguió en otro turno (más fotos de las que caben en uno): el aviso ya salió, no se repite.
      const avisoAt = loaded.state.nonTextNoticeAt ? Date.parse(loaded.state.nonTextNoticeAt) : NaN;
      if (loaded.state.fotoPedidaTurn === loaded.state.turn && Number.isFinite(avisoAt) && now() - avisoAt < NON_TEXT_NOTICE_COOLDOWN_MS) {
        trace.state_saved = await deps.state.save(key, { ...next, fotoPedidaTurn: next.turn }, loaded.version).catch(() => false);
        return finish("rate_limited", null);
      }
      const text = MEDIA_MESSAGES.pideReferencia("image", lineas.length);
      const r = sendResult(await deps.sender.sendText(text).catch(() => false));
      trace.sent = r.sent;
      trace.delivery.text_wamid = r.wamid;
      trace.delivery.text_error = r.error;
      if (r.sent) next = { ...next, nonTextNoticeAt: new Date(now()).toISOString(), fotoPedidaTurn: next.turn };
      trace.state_saved = await deps.state.save(key, next, loaded.version).catch(() => false);
      return finish("replied", r.sent ? text : null);
    }
  }

  // El cliente pide una persona: el backend lo pasa a una asesora sin depender del modelo.
  // Si la pausa falla, sigue el turno normal (el modelo puede reintentar con handoff_to_human).
  if (asksForHuman(input.text)) {
    trace.turn = loaded.state.turn;
    if (await handOffNow("customer_request", "customer", "El cliente pidió hablar con una asesora")) return finish("handoff", trace.sent ? FALLBACK_MESSAGES.handoff : null);
  }

  // Fase 3B.9A: un medio de pago que el negocio NO ofrece (Nequi, Daviplata, transferencia, anticipo…), FUERA del checkout: respuesta FIJA
  // armada con SU configuración, sin modelo (solo negocios con cierre por aceptación humana). Dentro del checkout lo atiende el checkout.
  const opcionesPago = deps.config.checkoutOptions;
  if (!loaded.state.checkout && deps.config.checkoutEnabled && opcionesPago && cierreConAceptacion(opcionesPago)) {
    const respuestaPago = respuestaPagoNoOfrecido(input.text, opcionesPago);
    if (respuestaPago) {
      trace.turn = loaded.state.turn;
      const r = sendResult(await deps.sender.sendText(respuestaPago).catch(() => false));
      trace.sent = r.sent;
      trace.delivery.text_wamid = r.wamid;
      trace.delivery.text_error = r.error;
      trace.state_saved = await deps.state.save(key, seen, loaded.version).catch(() => false);
      return finish("replied", r.sent ? respuestaPago : null);
    }
  }

  let state: ConversationState = {
    ...loaded.state,
    turn: loaded.state.turn + 1,
    lastInteractionAt: new Date(now()).toISOString(),
    recentWamids: [...loaded.state.recentWamids.filter((w) => !wamids.includes(w)), ...wamids.map((w) => w.slice(0, 200))].slice(-MAX_RECENT_WAMIDS),
  };
  trace.turn = state.turn;
  // Exactas ("DL-000769") y las escritas a medias ("dl 769", "ref 000769") que existen en el catálogo de este negocio.
  let typedRefs = await referenciasEscritas(deps.tools.catalog, input.tenantId, input.text, [...state.lastShown, ...state.known].map((k) => k.reference));
  state = rememberReferences(state, typedRefs, "customer");

  // Foto citada: SOLO si el registro dice que es de ESTA conversación; el producto se vuelve a consultar ahora.
  let replyTo: ReplyContext | null = null;
  if (input.replyTo?.forwarded) replyTo = { kind: "forwarded" };
  else if (input.replyTo?.wamid) {
    const photo = await repliedPhoto(deps, input, key, input.replyTo.wamid);
    if (!photo) replyTo = { kind: "unknown_message" };
    else {
      replyTo = photo;
      state = rememberReferences(state, [photo.reference], "image");
    }
  }
  trace.reply_to = replyTo?.kind ?? null;

  // Selección determinista del mensaje (foto citada, referencia, posición o nombre inequívoco).
  const seleccionar = (texto: string, referencias: readonly string[]) =>
    resolveSelection(texto, state.lastShown, {
      replyReference: replyTo?.kind === "product_image" ? replyTo.reference : null,
      typedReferences: referencias,
      previous: [...state.selection.map((x) => x.reference), ...state.cart.map((c) => c.reference)],
      // Bloque 28 (solo con el checkout conversacional): capa de lenguaje y "el de la foto" con UNA sola foto enviada.
      ...(deps.config.checkoutEnabled ? { lenguaje: true, photoReferences: state.imagesSent.filter((x) => x.turn >= state.turn - 6).map((x) => x.reference) } : {}),
    });
  let selection = seleccionar(input.text, typedRefs);
  const designated = new Set([...selection.selected.map((x) => x.reference), ...state.selection.filter((x) => x.turn === state.turn - 1).map((x) => x.reference)]);
  const registrarSeleccion = () => {
    state = { ...state, selection: selection.selected.slice(0, 10).map((x) => ({ ...x, turn: state.turn })) };
    trace.selection = selection.selected.map((x) => ({ reference: x.reference, via: x.via }));
    trace.clarification_needed = selection.needsClarification || replyTo?.kind === "forwarded" || replyTo?.kind === "unknown_message";
  };
  registrarSeleccion();

  // 2) Hechos confiables del turno (pedido activo desde el motor).
  let activeOrder: (OrderPublicView & { next_step: string; tracking?: OrderTracking }) | null = null;
  let activeOrderSource: string | null = null;
  try {
    const o = await deps.tools.engine.getOrder({ tenantId: input.tenantId, contact, requestId });
    // Bloque 28: seguimiento REAL del pedido del checkout (etapa, pago, entrega): el modelo nunca lo supone.
    const tracking: OrderTracking | undefined = o.checkout ? { etapa: o.checkout.stage, pago: o.checkout.paymentStatus, entrega: o.checkout.delivery, metodo_pago: o.checkout.paymentMethod } : undefined;
    activeOrder = { ...publicView(o), next_step: nextStepOf(o), ...(tracking ? { tracking } : {}) };
    activeOrderSource = o.source;
  } catch (err) {
    if (!(err instanceof OrderError)) trace.error_kind = "order_lookup_failed";
  }
  // Propuesta creada fuera del agente (p. ej. la solicitud del catálogo reclamada por el webhook).
  if (activeOrder?.status === "pending_confirmation" && activeOrder.confirmation && state.proposal?.confirmationId !== activeOrder.confirmation.id) {
    state = { ...state, activeOrderId: activeOrder.order_id, proposal: { orderId: activeOrder.order_id, confirmationId: activeOrder.confirmation.id, presentedTurn: null } };
  }
  if (activeOrder && activeOrder.status !== "pending_confirmation" && state.proposal?.orderId === activeOrder.order_id) state = { ...state, proposal: null };
  // Bloque 24: lo que ya está en el pedido ABIERTO de esta conversación lo eligió el cliente: cambiar
  // su cantidad ("mejor que sean 2") no exige volver a señalarlo aunque la lista siga abierta.
  // Solo esas referencias (del backend); nunca habilita un producto nuevo.
  if (activeOrder && ["draft", "validated", "pending_confirmation"].includes(activeOrder.status)) {
    for (const l of activeOrder.lines) designated.add(l.reference);
  }
  // Bloque 25: canal POR CONTACTO (detal / por mayor), decidido y guardado por el backend, nunca por el modelo.
  let classified: { channel: OrderChannel; source: "customer_classification" } | null = null;
  /** Los mensajes de la primera pregunta cuando se contesta en este turno: no van otra vez en el historial. */
  let wamidsPreguntados: readonly string[] = [];
  if (deps.config.classifyCustomers) {
    const sendFixed = async (text: string) => {
      const r = sendResult(await deps.sender.sendText(text).catch(() => false));
      trace.sent = r.sent;
      trace.delivery.text_wamid = r.wamid;
      trace.delivery.text_error = r.error;
      return r.sent;
    };
    /** Mensaje con botones; si los botones no salen, el mismo contenido en texto. Devuelve lo enviado (o null). */
    const sendMenu = async (body: string, buttons: ReadonlyArray<{ id: string; title: string }>, fallback: string) => {
      const b = deps.sender.sendButtons ? sendResult(await deps.sender.sendButtons(body, buttons).catch(() => false)) : null;
      if (b?.sent) {
        trace.sent = true;
        trace.delivery.text_wamid = b.wamid;
        return body;
      }
      return (await sendFixed(fallback)) ? fallback : null;
    };
    // Qué botón tocó (por id o por su texto exacto): lo decide el backend, nunca el modelo.
    const vocabulario = deps.config.vocabulary;
    let startAction = resolveStartAction(input.text, input.buttonId, vocabulario);
    const buttonChoice: OrderChannel | null = startAction === "classify_retail" ? "retail" : startAction === "classify_wholesale" ? "wholesale" : null;
    let current: CustomerChannel | null = null;
    try {
      if (!deps.classification) throw new Error("classification_store_missing");
      current = await deps.classification.get(key);
      if (current) trace.classification = { action: "known", channel: current.channel, origin: current.origin };
      else {
        // Primera vez: la solicitud del catálogo abierta de ESTA conversación (tienda detal o enlace
        // mayorista firmado) ya dice cómo compra; si no, lo que el cliente eligió en este mensaje.
        const fromCatalog = activeOrder && activeOrderSource === "catalog" && !["completed", "cancelled", "expired", "rejected"].includes(activeOrder.status) ? activeOrder.channel : null;
        // Bloque 28: "soy particular" / "es para mí" => detal (seguro); mayorista SOLO con la palabra ("mayor", "por mallor").
        const choice = fromCatalog ?? buttonChoice ?? parseChannelChoice(input.text) ?? modalidadInicial(input.text);
        if (choice) {
          const origin = fromCatalog ? (fromCatalog === "wholesale" ? "catalogo_mayorista" : "catalogo_detal") : "cliente";
          const w = await deps.classification.setInitial(key, choice, origin);
          // conflicto = otra escritura lo clasificó antes: manda la que quedó guardada.
          if (w.channel && w.origin) {
            current = { channel: w.channel, origin: w.origin, updatedAt: new Date(now()).toISOString(), updatedBy: null };
            trace.classification = { action: w.result === "fijado" ? "classified" : "known", channel: w.channel, origin: w.origin };
          }
        }
      }
    } catch {
      // Sin clasificación legible no se sabe qué precios mostrar: mensaje fijo, sin modelo (fail-closed).
      trace.error_kind = "classification_unavailable";
      const sent = await sendFixed(FALLBACK_MESSAGES.technical);
      trace.state_saved = await deps.state.save(key, state, loaded.version).catch(() => false);
      return finish("fallback", sent ? FALLBACK_MESSAGES.technical : null);
    }
    if (!current) {
      // Sin clasificar: la pregunta FIJA con botones (sin modelo). Ningún precio ni catálogo antes de elegir.
      trace.classification = { action: "asked", channel: null, origin: null };
      // Primer mensaje de la conversación: el saludo del negocio va ARRIBA de la pregunta, en el mismo
      // mensaje (Bloque 26). Al volver a preguntar, solo la pregunta.
      // Fase 3B.9A: el saludo por defecto (con 💍) es el de un negocio con vocabulario propio; un negocio NEUTRAL sin saludo configurado
      // no recibe palabras de otro rubro: va solo la pregunta.
      const welcome = loaded.state.turn === 0 ? (deps.config.business.saludo ?? (esVocabularioNeutral(deps.config.vocabulary) ? null : DEFAULT_WELCOME)) : null;
      const text = await sendMenu(channelQuestionBody(welcome), CHANNEL_QUESTION.buttons, welcome ? `${welcome}\n\n${CHANNEL_QUESTION.textFallback}` : CHANNEL_QUESTION.textFallback);
      // Lo concreto que ya preguntó se recuerda: al elegir detal se le contesta (no tiene que repetirlo).
      state = anotarPregunta(state, { text: input.text, wamids, hayReferencias: typedRefs.length > 0, vocabulario, ahoraMs: now() });
      trace.state_saved = await deps.state.save(key, state, loaded.version).catch(() => false);
      return finish("replied", text);
    }
    // Ya clasificado: la pregunta guardada se contesta en este turno (si acaba de elegir detal) o ya no sirve.
    const pendiente = preguntaVigente(state, now());
    state = olvidarPregunta(state);
    // Pedido abierto de OTRO canal (p. ej. solicitud de la tienda mayorista de un cliente al detal): asesora.
    // Va primero: el mensaje de esa solicitud nombra su canal y no es un pedido de cambio.
    if (activeOrder && ["draft", "validated", "pending_confirmation"].includes(activeOrder.status) && activeOrder.channel !== current.channel) {
      trace.classification = { action: "order_mismatch", channel: current.channel, origin: current.origin };
      const message = CLASSIFICATION_MESSAGES.orderMismatch(activeOrder.order_id, activeOrder.channel, current.channel);
      const reason = `Pedido ${activeOrder.order_id} ${CHANNEL_LABEL[activeOrder.channel]} de un cliente registrado ${CHANNEL_LABEL[current.channel]}`;
      if (await handOffNow("order_issue", "system", reason, message, activeOrder.order_id)) return finish("handoff", trace.sent ? message : null);
      // Sin pausa: ese pedido no se muestra ni se propone en este turno (confirmarlo lo bloquean las herramientas).
      if (state.proposal?.orderId === activeOrder.order_id) state = { ...state, proposal: null };
      activeOrder = null;
    }
    // Pide el OTRO canal ("soy mayorista", "precio al por mayor"): el modelo no lo cambia; solo una asesora.
    const asked = parseChannelChoice(input.text);
    if (asked && asked !== current.channel && trace.classification?.action !== "classified") {
      trace.classification = { action: "change_requested", channel: current.channel, origin: current.origin };
      const message = CLASSIFICATION_MESSAGES.changeRequested(current.channel);
      if (await handOffNow("customer_request", "customer", `El cliente pidió cambiar su modalidad de compra (${CHANNEL_LABEL[current.channel]} → ${CHANNEL_LABEL[asked]})`, message)) {
        return finish("handoff", trace.sent ? message : null);
      }
      // Sin pausa: el turno sigue con SU canal (las herramientas nunca devuelven el otro precio).
    }
    // Bloque 26 — acciones de inicio, fijas y sin modelo. El canal es SIEMPRE el guardado del contacto.
    const startDone = async (kind: NonNullable<AgentTurnTrace["start"]>, text: string | null) => {
      trace.start = kind;
      state = { ...state, channel: { value: current.channel, source: "customer_classification" } };
      trace.state_saved = await deps.state.save(key, state, loaded.version).catch(() => false);
      return finish("replied", text);
    };
    //   a) Acaba de elegir DETAL con el botón (o solo escribió "detal"): menú de intención. El mayorista
    //      sigue como antes (el agente conversa); un mensaje con más contenido ("detal, busco aretes") también.
    const inicio = deps.config.business.inicio;
    const menu = intentMenu(vocabulario);
    if (trace.classification?.action === "classified" && current.channel === "retail" && buttonChoice === "retail") {
      if (pendiente) {
        // Antes de elegir ya había preguntado algo concreto: se contesta ESO (sin menú y sin hacérselo repetir).
        trace.start = "first_question";
        input = { ...input, text: pendiente.text, buttonId: null };
        wamidsPreguntados = pendiente.wamids;
        typedRefs = await referenciasEscritas(deps.tools.catalog, input.tenantId, input.text, [...state.lastShown, ...state.known].map((k) => k.reference));
        state = rememberReferences(state, typedRefs, "customer");
        selection = seleccionar(input.text, typedRefs);
        for (const x of selection.selected) designated.add(x.reference);
        registrarSeleccion();
        // Si lo que preguntó fue «catálogo», sigue por la acción fija del catálogo (abajo).
        startAction = resolveStartAction(input.text, null, vocabulario);
      } else if (inicio?.detal) {
        // Bloque 32: el negocio puede poner su propio mensaje (y suma "Es para regalo").
        const buttons = [menu.buttons[0], RETAIL_GIFT_BUTTON, menu.buttons[1]];
        return startDone("intent_menu", await sendMenu(inicio.detal, buttons, `${inicio.detal}\n\n${menu.writeOrCatalog}`));
      } else {
        return startDone("intent_menu", await sendMenu(menu.body, menu.buttons, menu.textFallback));
      }
    }
    //   a2) Bloque 32 — acaba de elegir POR MAYOR y el negocio configuró su bienvenida: mensaje FIJO con
    //      botones (sin modelo). Sin esa config, el mayorista sigue como antes (el agente conversa).
    if (inicio?.mayor && trace.classification?.action === "classified" && current.channel === "wholesale" && buttonChoice === "wholesale") {
      return startDone("wholesale_welcome", await sendMenu(inicio.mayor, WHOLESALE_MENU.buttons, WHOLESALE_MENU.textFallback(inicio.mayor)));
    }
    //   a3) Bloque 34 — cliente YA CONOCIDO (registrado por el equipo o que ya eligió su modalidad) que
    //      empieza una conversación nueva con un saludo: saludo fijo con su nombre y el menú (sin modelo).
    //      Si su primer mensaje trae algo más ("hola, ¿tienen dijes?") o tiene un pedido abierto, lo
    //      atiende el agente como siempre (con su nombre en el contexto).
    if (inicio?.saludo_conocido && trace.classification?.action === "known" && loaded.state.turn === 0 && !state.checkout && !(activeOrder && !["completed", "cancelled", "expired", "rejected"].includes(activeOrder.status)) && !startAction && esSoloSaludo(input.text)) {
      const nombre = deps.tools.customerName ? await deps.tools.customerName(key).catch(() => null) : null;
      const texto = saludoConocido(inicio.saludo_conocido, nombre);
      return startDone("known_greeting", await sendMenu(texto, menu.buttons, `${texto}\n\n${menu.writeOrCatalog}`));
    }
    //   b) "Buscar …" (botón del vocabulario del negocio): se le pide que escriba; lo que escriba entra a la búsqueda normal del agente.
    // Con un pedido en registro, "catálogo" / "buscar" los atiende el checkout (responde y repite su pregunta).
    const inicioTextos = startMessages(vocabulario);
    if (startAction === "search_product" && !state.checkout) {
      const prompt = inicio?.buscar ?? inicioTextos.searchPrompt;
      return startDone("search_prompt", (await sendFixed(prompt)) ? prompt : null);
    }
    //   c) "Ver catálogo": el enlace REAL de la publicación para el canal GUARDADO (detal => tienda detal;
    //      mayorista => enlace mayorista firmado). El modelo no elige ni arma el enlace.
    if (startAction === "open_catalog" && !state.checkout) {
      const pub = await catalogPublication(deps.tools, input.tenantId, current.channel).catch(() => null);
      const text = pub ? inicioTextos.catalog(`${pub.origin}${pub.base}`) : inicioTextos.catalogUnavailable;
      return startDone("catalog_link", (await sendFixed(text)) ? text : null);
    }
    classified = { channel: current.channel, source: "customer_classification" };
  }
  const { channel, source } = classified ?? channelFor(deps.config, activeOrder);
  state = { ...state, channel: { value: channel, source } };

  // Bloque 27 — CHECKOUT CONVERSACIONAL (solo si el número lo tiene encendido): lo conduce el BACKEND,
  // sin modelo. El modelo solo detecta la intención (create_order_request, más abajo).
  // (Encendido sin opciones de entrega/pago del negocio no llega aquí: la config es inválida.)
  const checkoutOptions = deps.config.checkoutEnabled ? deps.config.checkoutOptions : null;
  // Fase 3B.6: reglas de envío del negocio de ESTE número (su propia configuración; null = el negocio no usa el motor de envíos).
  const enviosRules: EnviosConfig | null = deps.config.checkoutOptions?.envios ?? null;
  // Fase 3B.9A: el guardián de afirmaciones sobre envíos actúa con reglas de envío O con la herramienta en la lista del número: un negocio
  // que usa el motor de envíos pero aún NO tiene reglas configuradas no puede afirmar tiempos, cobertura, costo ni transportadora (sin
  // hechos del motor no hay respaldo: una persona). Delacour no tiene la herramienta ni reglas: sin cambios.
  const shippingGuard = enviosRules !== null || deps.config.tools.includes("consultar_envio");
  // Bloque 29 · PR 5: con alguna herramienta comercial en la lista del número, lo que el texto diga de ofertas, descuentos, combos, campañas, vigencias y cifras de
  // políticas debe estar respaldado por esas herramientas en el mismo turno (comercial-anclaje.ts). Sin ellas (Delacour hoy, ASLC, otros): sin cambios.
  const commercialGuard = deps.config.tools.some(esHerramientaComercial);
  const commercialToolContext = { valores: variablesDeNegocio(deps.config.business).variables, nowMs: now() };
  // Negocios cuya tienda separa Hombre y Mujer: las referencias de hombre (null = sin separación: el agente es el de siempre). Se lee a lo sumo UNA vez por turno y solo si el número tiene
  // alguna herramienta que lo use; nunca lanza (ver lib/catalogo/genero-negocio.ts).
  const usaGenero = allowed.some((t) => t === "search_products" || t === "similar_products" || t === "get_catalog_link");
  let hombresLeidos: Promise<ReadonlySet<string> | null> | undefined;
  const hombresDelTurno = (): Promise<ReadonlySet<string> | null> => (usaGenero ? (hombresLeidos ??= hombresDelNegocio(deps.tools.catalog, input.tenantId)) : Promise.resolve(null));
  const checkoutIO: CheckoutIO | null = checkoutOptions
    ? {
        engine: deps.tools.engine,
        tenantId: input.tenantId,
        contact,
        channel,
        requestId,
        turn: state.turn,
        businessName: deps.config.business.nombre_negocio ?? null,
        perfil: { vocabulario: deps.config.vocabulary, opciones: checkoutOptions },
        texts: checkoutTexts(deps.config.business, enviosRules),
        // Fase 3B.6: ciudad dentro del checkout — con `ciudad_desconocida_en_checkout = handoff`, solo una ciudad CONFIRMADA
        // como cubierta sigue; cualquier otra cosa la confirma una persona (nunca se estima).
        ...(enviosRules ? { cityCoverage: async (city: string) => coberturaDeCiudad(enviosRules, city, now()) } : {}),
        sendText: async (text) => {
          const r = sendResult(await deps.sender.sendText(text).catch(() => false));
          trace.sent = r.sent;
          trace.delivery.text_wamid = r.wamid;
          trace.delivery.text_error = r.error;
          return r.sent ? text : null;
        },
        sendMenu: async (body, buttons, fallback) => {
          // WhatsApp admite hasta 3 botones; con más opciones (p. ej. 4 formas de pago) va una LISTA.
          // Si no sale (o el canal no la tiene), las mismas opciones en texto.
          const b =
            buttons.length <= 3
              ? deps.sender.sendButtons
                ? sendResult(await deps.sender.sendButtons(body, buttons).catch(() => false))
                : null
              : deps.sender.sendList
                ? sendResult(await deps.sender.sendList(body, LIST_BUTTON_LABEL, buttons).catch(() => false))
                : null;
          if (b?.sent) {
            trace.sent = true;
            trace.delivery.text_wamid = b.wamid;
            trace.delivery.text_error = null;
            return body;
          }
          const r = sendResult(await deps.sender.sendText(fallback).catch(() => false));
          trace.sent = r.sent;
          trace.delivery.text_wamid = r.wamid;
          trace.delivery.text_error = r.error;
          return r.sent ? fallback : null;
        },
        knownName: async () => (deps.tools.customerName ? deps.tools.customerName(key) : null),
        alreadyCustomer: deps.tools.customerIsExisting ? () => deps.tools.customerIsExisting!(key) : undefined,
        rememberName: deps.tools.rememberCustomerName ? (name) => deps.tools.rememberCustomerName!(key, name) : undefined,
        handOff: async (reason) => {
          try {
            // Pedido confirmado: la IA calla hasta que una persona la libere (nunca vuelve sola).
            const r = await deps.tools.engine.requestHandoff({ tenantId: input.tenantId, contact, reason, actor: "system", requestId, pauseUntil: "released" });
            return r.paused;
          } catch {
            return false;
          }
        },
        wamid: input.wamid,
        // Bloque 28: una PREGUNTA durante el checkout la responde el modelo SOLO con herramientas de lectura
        // (y el anclaje); el checkout no cambia y el backend repite la pregunta del paso.
        answerQuestion: (text, step) => answerSideQuestion(text, step),
        // Fase 3B.4 — checkout con aceptación: políticas explícitas del negocio, cifrado del documento y los
        // wamid del turno (el que trae el documento se oculta del historial del modelo).
        acceptancePolicy: politicaDeAceptacion(checkoutOptions),
        documentCipher: deps.tools.documentCipher,
        wamids,
      }
    : null;
  async function answerSideQuestion(text: string, step: CheckoutStep): Promise<string | null> {
    const readOnly = allowed.filter((t) => SIDE_QUESTION_TOOLS.includes(t));
    const rows = await deps.history.recent({ phoneNumberId: input.phoneNumberId, waId: input.waId, sinceIso: new Date(now() - HISTORY_WINDOW_MS).toISOString(), limit: HISTORY_MAX_TURNS * 2 + 4 }).catch(() => []);
    const qTurns: AITurn[] = [...historyTurns(rows, { excludeWamids: wamids, redactWamids: state.documentoWamids }), { role: "user", text }];
    const qHombres = await hombresDelTurno();
    const qFacts: TurnFacts = {
      channel,
      channelSource: source,
      customerName: null,
      activeOrder,
      handoffActive: false,
      replyTo: null,
      selection: { selected: [], needsClarification: false },
      stage: { name: "registrando_pedido", guidance: SIDE_QUESTION_RULES(step) },
    };
    const qCtx: AgentTurnToolContext = {
      tenantId: input.tenantId,
      phoneNumberId: input.phoneNumberId,
      waId: input.waId,
      channel,
      requestId,
      wamid: input.wamid,
      turn: state.turn,
      state,
      pendingChoice: new Set(),
      designated: new Set(),
      customerText: text,
      images: [],
      handedOff: false,
      handoffMotive: null,
      newProposal: null,
      shipping: { rules: enviosRules, nowMs: now() },
      comercial: commercialToolContext,
      ...(qHombres ? { hombres: qHombres } : {}),
    };
    const ev = emptyEvidence();
    if (shippingGuard) ev.shipping = emptyShippingEvidence();
    if (commercialGuard) ev.comercial = emptyComercialEvidence(channel);
    addCustomerEvidence(text, ev);
    addEvidence(activeOrder, ev);
    addOrderStateEvidence(activeOrder, ev);
    for (const k of state.known) ev.refs.add(k.reference);
    const system = `${buildSystemInstruction(deps.config, state, qFacts)}\n\n=== PREGUNTA DURANTE EL REGISTRO DEL PEDIDO ===\n${SIDE_QUESTION_RULES(step)}`;
    try {
      for (let round = 0; round < 3; round++) {
        trace.rounds++;
        const r = await generateWithRetry(
          deps.provider,
          { model: deps.model, system, turns: qTurns, tools: agentToolDeclarations(readOnly, { genero: qHombres !== null }), toolMode: round === 2 ? "none" : "auto", maxOutputTokens: limits.maxOutputTokens, ...(deps.config.thinking ? { thinking: deps.config.thinking } : {}), timeoutMs: limits.modelTimeoutMs },
          { deadlineAt, now, sleep: deps.retry?.sleep, random: deps.retry?.random, onRetry: () => trace.retries++ },
        );
        trace.model = r.model;
        trace.usage.input += r.usage.inputTokens ?? 0;
        trace.usage.output += r.usage.outputTokens ?? 0;
        trace.usage.thinking += r.usage.thinkingTokens ?? 0;
        trace.usage.cached += r.usage.cachedTokens ?? 0;
        if (r.finish === "safety") return null;
        if (r.toolCalls.length > 0 && round < 2) {
          qTurns.push({ role: "model", text: r.text, toolCalls: r.toolCalls, continuation: r.continuation });
          const results = [];
          for (const tc of r.toolCalls.slice(0, 3)) {
            const t0 = now();
            // Solo lectura: cualquier otra herramienta (update_cart, create_order_request…) => TOOL_NOT_ALLOWED.
            const outcome = await executeAgentTool(tc.name, tc.args, readOnly, qCtx, deps.tools);
            trace.tool_calls.push({ name: tc.name.slice(0, 40), result: outcome.ok ? "ok" : outcome.error.code, ms: now() - t0, args: summarizeArgs(tc.args) });
            const output = outcome.ok ? outcome.data : { error: outcome.error };
            addEvidence(output, ev);
            if (outcome.ok) registrarHechoComercial(ev.comercial, tc.name, outcome.data);
            // Fase 3B.6: un envío que el sistema no puede verificar NO se responde con el modelo: sin respuesta verificable
            // (el checkout decide según `pregunta_sin_respuesta`: pasar a una persona o seguir con el paso).
            if (tc.name === "consultar_envio" && outcome.ok) {
              const d = outcome.data as unknown as ShippingDecision;
              ev.shipping?.facts.push(d);
              trace.shipping = { status: d.status, eta_type: d.eta_type, reason: d.reason, handoff: d.human_handoff_required };
              if (d.human_handoff_required) return null;
              // Fase 3B.8: ciudad excluida explícitamente y texto del negocio configurado => ese texto, tal cual.
              const fijo = d.status === "not_covered" ? textoDeEnvio(enviosRules, "sin_cobertura") : null;
              if (fijo) return fijo;
            }
            results.push({ callId: tc.id, name: tc.name, output });
          }
          for (const k of qCtx.state.known) ev.refs.add(k.reference);
          qTurns.push({ role: "tool", results });
          continue;
        }
        if (!r.text) return null;
        const check = checkGrounding(r.text, ev);
        if (!check.ok) {
          trace.grounding.violations.push(...check.violations.map((v) => v.kind));
          registrarCodigosComerciales(trace, check.violations);
          return null;
        }
        return r.text.trim().slice(0, 1_200);
      }
    } catch (err) {
      trace.error_kind = err instanceof AIProviderError ? `side_${err.kind}` : "side_error";
    }
    return null;
  }
  const checkoutDone = async (r: CheckoutResult) => {
    trace.checkout = { step: r.step, action: r.action };
    if (r.handedOff) trace.handoff = { source: "system", motive: "payment_or_delivery" };
    state = r.state;
    trace.state_saved = await deps.state.save(key, state, loaded.version).catch(() => false);
    return finish(r.handedOff ? "handoff" : r.action === "pending" || r.action === "failed" ? "fallback" : "replied", r.reply);
  };
  if (checkoutIO) {
    try {
      let r: CheckoutResult | null = null;
      if (state.checkout) {
        r = await continueCheckout(checkoutIO, state, { text: input.text, buttonId: input.buttonId }, activeOrder);
        if (!r) {
          // El pedido cambió por otro camino (vencido por abandono, cancelado, una asesora lo tomó): el
          // checkout se cierra y, si esa propuesta ya no existe, sus productos vuelven a la selección.
          const previo = state.checkout;
          state = { ...state, checkout: null };
          if (previo && state.cart.length === 0) {
            const viejo = await deps.tools.engine.getOrder({ tenantId: input.tenantId, contact, orderId: previo.orderId, requestId }).catch(() => null);
            if (viejo && (viejo.status === "expired" || viejo.status === "cancelled")) {
              state = { ...state, cart: viejo.lines.filter((l) => l.quantity > 0).map((l) => ({ reference: l.reference, quantity: Math.min(l.quantity, 99) })).slice(0, MAX_CART_LINES) };
            }
          }
        }
      } else if (isCheckoutButton(input.text, input.buttonId, checkoutIO.perfil.opciones) && !(activeOrder?.status === "pending_confirmation" && parseSummaryAction(input.text, input.buttonId) === "confirm")) {
        // Un botón de un resumen viejo: nunca confirma ni cancela nada.
        r = await staleCheckoutButton(checkoutIO, state, activeOrder);
      } else if (
        activeOrder?.status === "pending_confirmation" &&
        activeOrder.channel === channel &&
        // "Confirmar" de un resumen viejo con otra propuesta abierta: se muestra el resumen NUEVO (nunca se confirma).
        (isCheckoutButton(input.text, input.buttonId, checkoutIO.perfil.opciones) ||
          wantsCheckout(input.text) ||
          input.text.toUpperCase().includes(`SOLICITUD: ${activeOrder.order_id}`) ||
          (state.proposal?.orderId === activeOrder.order_id && state.proposal.presentedTurn !== null && isExplicitConfirmation(input.text)))
      ) {
        r = await startCheckout(checkoutIO, state, activeOrder, input.text);
      } else if (
        state.cart.length > 0 &&
        !(activeOrder && ["draft", "validated", "pending_confirmation"].includes(activeOrder.status)) &&
        wantsCheckout(input.text) &&
        typedRefs.length === 0 &&
        selection.selected.every((x) => state.cart.some((c) => c.reference === x.reference))
      ) {
        // "Quiero comprar" con productos ya elegidos: el backend crea la propuesta (misma regla que create_order_request).
        const created = await deps.tools.engine
          .createOrder({
            tenantId: input.tenantId,
            channel,
            source: "agent",
            contact,
            items: state.cart,
            idempotencyKey: conversationKey("agent", contact, `${input.wamid}|${requestFingerprint(channel, state.cart)}`),
            requestId,
          })
          .catch((err: unknown) => {
            if (err instanceof OrderError) return null;
            throw err;
          });
        if (created?.order.status === "pending_confirmation" && created.order.confirmation) {
          r = await startCheckout(checkoutIO, { ...state, activeOrderId: created.order.orderId }, publicView(created.order), input.text);
        } else if (created) {
          // Con problemas (agotado, retirado…): el agente se los explica con el pedido real a la vista.
          activeOrder = { ...publicView(created.order), next_step: nextStepOf(created.order) };
          state = { ...state, activeOrderId: created.order.orderId };
        }
      }
      if (r) return await checkoutDone(r);
    } catch {
      trace.error_kind = "checkout_failed";
      const sent = await checkoutIO.sendText(FALLBACK_MESSAGES.pending);
      trace.checkout = { step: state.checkout?.step ?? null, action: "pending" };
      trace.state_saved = await deps.state.save(key, state, loaded.version).catch(() => false);
      return finish("fallback", sent);
    }
  }

  const customerName = deps.tools.customerName ? await deps.tools.customerName(key).catch(() => null) : null;
  const facts: TurnFacts = {
    channel,
    channelSource: source,
    customerName,
    activeOrder,
    handoffActive: false,
    replyTo,
    selection: { selected: selection.selected, needsClarification: trace.clarification_needed && selection.selected.length === 0 },
  };
  const stage = conversationStage(state, facts);
  facts.stage = { name: stage, guidance: stageGuidance(stage, deps.config.vocabulary) };
  trace.stage.start = stage;
  trace.context = {
    channel,
    cart_lines: state.cart.length,
    open_options: state.ambiguity?.references.length ?? 0,
    proposal_presented: !!state.proposal && state.proposal.presentedTurn !== null,
    active_order: activeOrder ? `${activeOrder.order_id}:${activeOrder.status}` : null,
  };

  const evidence: Evidence = emptyEvidence();
  // Fase 3B.6: con reglas de envío, lo que el texto diga de envíos debe estar respaldado por consultar_envio (ver envios-anclaje.ts).
  if (shippingGuard) evidence.shipping = emptyShippingEvidence();
  // Bloque 29 · PR 5: lo comercial solo se afirma con lo que las herramientas comerciales devolvieron en este turno.
  if (commercialGuard) evidence.comercial = emptyComercialEvidence(channel);
  addCustomerEvidence(input.text, evidence);
  addEvidence(activeOrder, evidence);
  addOrderStateEvidence(activeOrder, evidence);
  for (const k of state.known) evidence.refs.add(k.reference);
  for (const c of state.cart) evidence.numbers.add(c.quantity);

  // 3) Contexto por capas. La lectura de las piezas de hombre (solo tiendas que separan Hombre y Mujer) corre EN PARALELO con la del historial: no suma espera al turno.
  const hombresListos = hombresDelTurno();
  const rows = await deps.history.recent({ phoneNumberId: input.phoneNumberId, waId: input.waId, sinceIso: new Date(now() - HISTORY_WINDOW_MS).toISOString(), limit: HISTORY_MAX_TURNS * 2 + 4 });
  const turns: AITurn[] = [...historyTurns(rows, { excludeWamids: [...wamids, ...wamidsPreguntados], redactWamids: state.documentoWamids }), { role: "user", text: input.text }];
  const hombres = await hombresListos;
  const declarations = agentToolDeclarations(allowed, { genero: hombres !== null });

  const ctx: AgentTurnToolContext = {
    tenantId: input.tenantId,
    phoneNumberId: input.phoneNumberId,
    waId: input.waId,
    channel,
    requestId,
    wamid: input.wamid,
    turn: state.turn,
    state,
    pendingChoice: new Set(),
    designated,
    // Bloque 28: "eran 3" / "quita ese" sin decir cuál, con 2+ productos en la selección => se pregunta (nunca se elige).
    cartTargetAmbiguous: deps.config.checkoutEnabled && selection.selected.length === 0 && state.cart.length >= 2 && (leerCantidad(input.text) !== null || pideQuitar(input.text)),
    // Bloque 28 (auditoría final): cantidades y "todos" respaldados por lo que ESCRIBIÓ el cliente (sus mensajes recientes).
    ...(deps.config.checkoutEnabled
      ? {
          cartBacking: {
            numbers: numerosDelCliente([...rows.filter((r) => r.direccion === "entrante").slice(-4).map((r) => r.contenido ?? ""), input.text].join("\n")),
            cambio: leerCantidad(input.text),
            todos: selection.all ? selection.selected.map((x) => x.reference) : null,
            inicio: new Map(state.cart.map((c) => [c.reference, c.quantity])),
          },
        }
      : {}),
    customerText: input.text,
    images: [],
    handedOff: false,
    handoffMotive: null,
    newProposal: null,
    shipping: { rules: enviosRules, nowMs: now() },
    comercial: commercialToolContext,
    ...(hombres ? { hombres } : {}),
  };

  let writes = 0;
  let toolCalls = 0;
  let reply: string | null = null;
  let failure: "technical" | "safety" | "unverified" | "pending" | null = null;
  /** La falla fue del PROVEEDOR de IA y es sistémica (crédito/cupo agotado, credencial o configuración): no depende del mensaje; ver AIProviderError.systemic. */
  let systemicFailure = false;
  /** Bloque 28: último rechazo de update_cart en el turno (solo con el checkout conversacional). */
  let cartError: string | null = null;
  let corrected = false;
  let forceText = false;
  let nudged = false;
  /** Fase 3B.6: código del primer envío que el motor no pudo verificar en este turno (=> una persona, sin texto del modelo). */
  let shippingHandoff: string | null = null;
  /** Fase 3B.8: texto del NEGOCIO para una ciudad excluida explícitamente (null = no lo configuró: rige lo de siempre). */
  let shippingFixed: string | null = null;
  let checkoutOrderId: string | null = null;

  const call = async (toolMode: "auto" | "none"): Promise<AIGenerateResult> => {
    trace.rounds++;
    const r = await generateWithRetry(
      deps.provider,
      {
        model: deps.model,
        system: buildSystemInstruction(deps.config, ctx.state, facts),
        turns,
        tools: declarations,
        toolMode,
        maxOutputTokens: limits.maxOutputTokens,
        ...(deps.config.thinking ? { thinking: deps.config.thinking } : {}),
        timeoutMs: limits.modelTimeoutMs,
      },
      { deadlineAt, now, sleep: deps.retry?.sleep, random: deps.retry?.random, onRetry: () => trace.retries++ },
    );
    trace.model = r.model;
    trace.usage.input += r.usage.inputTokens ?? 0;
    trace.usage.output += r.usage.outputTokens ?? 0;
    trace.usage.thinking += r.usage.thinkingTokens ?? 0;
    trace.usage.cached += r.usage.cachedTokens ?? 0;
    return r;
  };

  // 4) Bucle de herramientas (acotado).
  try {
    for (let round = 0; round < limits.maxRounds + 2 && reply === null && failure === null; round++) {
      const lastChance = round >= limits.maxRounds || forceText;
      const r = await call(lastChance ? "none" : "auto");
      if (r.finish === "safety") {
        failure = "safety";
        break;
      }
      if (r.toolCalls.length > 0 && !lastChance) {
        turns.push({ role: "model", text: r.text, toolCalls: r.toolCalls, continuation: r.continuation });
        const results = [];
        for (const tc of r.toolCalls) {
          const t0 = now();
          let outcome;
          if (toolCalls >= limits.maxToolCalls) {
            outcome = { ok: false as const, error: { code: "TOOL_LIMIT" as const, message: "Se alcanzó el límite de consultas de este mensaje. Responde con lo que ya tienes." } };
          } else if ((allowed as readonly string[]).includes(tc.name) && toolKind(tc.name as AgentToolName) === "write" && writes >= limits.maxWrites) {
            outcome = { ok: false as const, error: { code: "TOOL_LIMIT" as const, message: "Solo se permite una acción sobre pedidos por mensaje." } };
          } else {
            toolCalls++;
            if ((allowed as readonly string[]).includes(tc.name) && toolKind(tc.name as AgentToolName) === "write") writes++;
            outcome = await executeAgentTool(tc.name, tc.args, allowed, ctx, deps.tools);
          }
          trace.tool_calls.push({ name: tc.name.slice(0, 40), result: outcome.ok ? "ok" : outcome.error.code, ms: now() - t0, args: summarizeArgs(tc.args) });
          const output = outcome.ok ? outcome.data : { error: outcome.error };
          addEvidence(output, evidence);
          // Bloque 29 · PR 5: la respuesta ESTRUCTURADA de las herramientas comerciales es el único respaldo de lo que se diga de ofertas, combos, campañas y políticas.
          if (outcome.ok) registrarHechoComercial(evidence.comercial, tc.name, outcome.data);
          // Fase 3B.6: la respuesta ESTRUCTURADA del motor de envíos es el único respaldo de lo que se diga del envío.
          if (tc.name === "consultar_envio" && outcome.ok) {
            const d = outcome.data as unknown as ShippingDecision;
            evidence.shipping?.facts.push(d);
            trace.shipping = { status: d.status, eta_type: d.eta_type, reason: d.reason, handoff: d.human_handoff_required };
            if (d.human_handoff_required && shippingHandoff === null) shippingHandoff = d.reason;
            if (d.status === "not_covered" && shippingFixed === null) shippingFixed = textoDeEnvio(enviosRules, "sin_cobertura");
          }
          // Bloque 28: "actualicé tu pedido" solo con una escritura real sobre el pedido en este turno.
          if (outcome.ok && ["create_order_request", "validate_order", "confirm_order"].includes(tc.name)) evidence.orderWritten = true;
          // Bloque 28 (auditoría final; solo con el checkout conversacional): "listo" sin cambio real en la selección.
          if (tc.name === "update_cart" && deps.config.checkoutEnabled) {
            if (outcome.ok) evidence.cartWritten = true;
            else {
              evidence.cartBlocked = true;
              cartError = outcome.error.code;
            }
          }
          results.push({ callId: tc.id, name: tc.name, output });
        }
        for (const k of ctx.state.known) evidence.refs.add(k.reference);
        turns.push({ role: "tool", results });
        // Una escritura sin respuesta: el backend responde con un mensaje FIJO (el modelo no puede
        // saber si el pedido quedó hecho, y adivinarlo sería inventar). El próximo mensaje del
        // cliente ve el estado real del pedido (pedido activo desde el motor).
        if (trace.tool_calls.some((c) => c.result === "OUTCOME_UNKNOWN")) {
          failure = "pending";
          trace.error_kind = "write_outcome_unknown";
          break;
        }
        // Fase 3B.6: el motor de envíos NO pudo verificar (ciudad, cobertura o tiempo): una persona sigue la conversación y el
        // mensaje es FIJO. El modelo no redacta nada sobre ese envío (nunca una estimación). Queda en la traza y en el motivo.
        if (shippingHandoff !== null && !ctx.handedOff) {
          try {
            await deps.tools.engine.requestHandoff({ tenantId: input.tenantId, contact, reason: `Envío sin información verificable (${shippingHandoff})`, actor: "system", requestId });
            trace.handoff = { source: "system", motive: "payment_or_delivery" };
            ctx.handedOff = true;
            // Fase 3B.8: el texto de "no se puede verificar" es del negocio (sin él, el mensaje neutro de siempre).
            reply = textoDeEnvio(enviosRules, "cobertura_no_verificable") ?? FALLBACK_MESSAGES.handoff;
          } catch {
            // No se pudo avisar a una persona: mensaje técnico fijo (tampoco aquí habla el modelo de envíos).
            failure = "technical";
            trace.error_kind = "shipping_handoff_failed";
          }
          break;
        }
        // Fase 3B.8: ciudad excluida EXPLÍCITAMENTE por el negocio y texto configurado => responde el backend con ese texto, tal cual
        // (el modelo no redacta nada sobre la cobertura). Sin texto configurado, nada cambia respecto a la 3B.6.
        if (shippingFixed !== null && !ctx.handedOff) {
          reply = shippingFixed;
          break;
        }
        // Bloque 27: hay propuesta del backend => el checkout del sistema sigue (el modelo no la presenta).
        if (checkoutIO && ctx.newProposal && !ctx.handedOff) {
          checkoutOrderId = ctx.newProposal.orderId;
          break;
        }
        if (ctx.handedOff) forceText = true;
        continue;
      }
      // Última ronda (sin herramientas) y el modelo AÚN pide herramientas, sin texto: en vez de fallar,
      // una sola vez se le responde que no hay más consultas y se le pide contestar con lo que ya tiene.
      if (r.toolCalls.length > 0 && lastChance && !r.text && !nudged) {
        nudged = true;
        forceText = true;
        turns.push({ role: "model", text: r.text, toolCalls: r.toolCalls, continuation: r.continuation });
        const stop = { error: { code: "TOOL_LIMIT", message: "No hay más consultas en este mensaje. Responde AHORA en texto solo con los datos que ya devolvieron las herramientas." } };
        turns.push({ role: "tool", results: r.toolCalls.map((tc) => ({ callId: tc.id, name: tc.name, output: stop })) });
        for (const tc of r.toolCalls) trace.tool_calls.push({ name: tc.name.slice(0, 40), result: "TOOL_LIMIT", ms: 0, args: summarizeArgs(tc.args) });
        continue;
      }
      if (r.finish === "invalid_output" || !r.text) {
        failure = "technical";
        trace.error_kind = `model_${r.finish}`;
        break;
      }
      const check = checkGrounding(r.text, evidence);
      if (check.ok) {
        reply = r.text;
        break;
      }
      trace.grounding.violations.push(...check.violations.map((v) => v.kind));
      registrarCodigosComerciales(trace, check.violations);
      const montos = check.violations.filter((v) => v.kind === "amount" && /\$|cop|\bmil\b/i.test(v.value) && v.value.length <= 24).map((v) => v.value);
      if (montos.length > 0) trace.grounding.values = [...(trace.grounding.values ?? []), ...montos].slice(0, 10);
      if (corrected) {
        failure = "unverified";
        break;
      }
      corrected = true;
      trace.grounding.corrected = true;
      turns.push({ role: "model", text: r.text, toolCalls: [], continuation: r.continuation });
      turns.push({ role: "user", text: CORRECTION(check.violations) });
    }
    if (reply === null && failure === null && checkoutOrderId === null) failure = "technical";
  } catch (err) {
    failure = "technical";
    trace.error_kind = err instanceof AIProviderError ? err.kind : "runtime_error";
    systemicFailure = err instanceof AIProviderError && err.systemic;
  }

  // Bloque 27: el modelo detectó la compra y el backend creó la propuesta => empieza el checkout.
  if (checkoutIO && checkoutOrderId !== null && failure === null) {
    state = { ...ctx.state, failures: 0 };
    try {
      const o = await deps.tools.engine.getOrder({ tenantId: input.tenantId, contact, orderId: checkoutOrderId, requestId });
      if (o.status === "pending_confirmation") return await checkoutDone(await startCheckout(checkoutIO, state, publicView(o), input.text));
    } catch {
      // Sin el pedido a la vista: nunca se inventa un resumen.
    }
    trace.error_kind = "checkout_failed";
    const sent = await checkoutIO.sendText(FALLBACK_MESSAGES.pending);
    trace.checkout = { step: null, action: "pending" };
    trace.state_saved = await deps.state.save(key, state, loaded.version).catch(() => false);
    return finish("fallback", sent);
  }

  // 5) Fallos: mensaje fijo; dos fallos técnicos seguidos => asesora.
  let outcome: AgentTurnOutcome = ctx.handedOff ? "handoff" : "replied";
  if (failure) {
    const aclarar =
      failure === "unverified" && !evidence.cartWritten && cartError
        ? (CART_CLARIFY[cartError] ?? null)
        : failure === "unverified" && deps.config.checkoutEnabled && trace.grounding.violations.includes("order_status") && activeOrder
          ? realOrderStatus(activeOrder)
          : null;
    // Si la conversación YA pasó a una persona (handoff_to_human salió bien), el texto que falló no es una falla del asistente que deba contarse.
    ctx.state = { ...ctx.state, failures: Math.min(10, ctx.state.failures + (failure === "safety" || failure === "pending" || aclarar || ctx.handedOff ? 0 : 1)) };
    if (aclarar) {
      // Una pregunta concreta no es una falla: no suma para pasar a una asesora.
      reply = aclarar;
      outcome = "fallback";
    } else if (failure === "safety") {
      reply = FALLBACK_MESSAGES.safety;
      outcome = "safety";
    } else if (failure === "pending") {
      reply = FALLBACK_MESSAGES.pending;
      outcome = "fallback";
    } else if (ctx.handedOff) {
      // handoff_to_human salió bien (el chat YA está con una persona) pero el texto final del modelo falló o no se pudo respaldar:
      // el cliente recibe el mensaje FIJO de traspaso, nunca el técnico ("¿me lo escribes de nuevo?"), que contradice lo ya hecho.
      reply = FALLBACK_MESSAGES.handoff;
      outcome = "handoff";
    } else if (failure === "unverified" && trace.grounding.violations.includes("shipping") && !ctx.handedOff) {
      // Fase 3B.6: el modelo insistió en una afirmación de envío que el sistema no respalda (aun después de corregirla):
      // salida segura a una persona, con mensaje fijo. Nunca se envía lo que dijo.
      try {
        await deps.tools.engine.requestHandoff({ tenantId: input.tenantId, contact, reason: "Afirmación sobre el envío sin respaldo del sistema", actor: "system", requestId });
        trace.handoff = { source: "system", motive: "payment_or_delivery" };
        reply = textoDeEnvio(enviosRules, "cobertura_no_verificable") ?? FALLBACK_MESSAGES.handoff;
        outcome = "handoff";
      } catch {
        reply = textoDeEnvio(enviosRules, "error_consulta") ?? FALLBACK_MESSAGES.technical;
        outcome = "fallback";
      }
    } else if (failure === "unverified" && trace.grounding.violations.includes("commercial") && !ctx.handedOff) {
      // Bloque 29 · PR 5: el modelo insistió en una afirmación sobre ofertas, descuentos, combos, campañas, vigencias o políticas que el sistema no respalda (aun
      // después de corregirla): salida segura a una persona, con mensaje fijo. Nunca se envía lo que dijo.
      try {
        await deps.tools.engine.requestHandoff({ tenantId: input.tenantId, contact, reason: "Afirmación comercial sin respaldo del sistema", actor: "system", requestId });
        trace.handoff = { source: "system", motive: "other" };
        reply = FALLBACK_MESSAGES.commercial;
        outcome = "handoff";
      } catch {
        reply = FALLBACK_MESSAGES.technical;
        outcome = "fallback";
      }
    } else if (systemicFailure && !ctx.handedOff) {
      // Falla SISTÉMICA del proveedor de IA (crédito/cupo agotado, credencial o configuración): afecta a todos los chats y escribir de nuevo no la arregla.
      // En vez de pedirle al cliente que reintente (y perder su mensaje), pasa YA a una asesora con el mensaje fijo; la causa exacta queda en trace.error_kind.
      try {
        await deps.tools.engine.requestHandoff({ tenantId: input.tenantId, contact, reason: "El asistente no está disponible por un problema del servicio de IA", actor: "system", requestId });
        trace.handoff = { source: "system", motive: "repeated_failures" };
        reply = FALLBACK_MESSAGES.handoff;
        outcome = "handoff";
      } catch {
        reply = FALLBACK_MESSAGES.technical;
        outcome = "fallback";
      }
    } else if (ctx.state.failures >= 2 && !ctx.handedOff) {
      try {
        await deps.tools.engine.requestHandoff({ tenantId: input.tenantId, contact, reason: "El asistente no pudo responder (fallas repetidas)", actor: "system", requestId });
        trace.handoff = { source: "system", motive: "repeated_failures" };
        reply = FALLBACK_MESSAGES.handoff;
        outcome = "handoff";
      } catch {
        reply = FALLBACK_MESSAGES.technical;
        outcome = "fallback";
      }
    } else {
      reply = failure === "unverified" ? FALLBACK_MESSAGES.unverified : trace.error_kind === "shipping_handoff_failed" ? (textoDeEnvio(enviosRules, "error_consulta") ?? FALLBACK_MESSAGES.technical) : FALLBACK_MESSAGES.technical;
      outcome = "fallback";
    }
    ctx.images = [];
  } else {
    ctx.state = { ...ctx.state, failures: 0 };
  }
  // Tras pasar a una asesora el agente solo se despide: ni fotos ni nada más.
  if (ctx.handedOff || outcome === "handoff") {
    if (ctx.handedOff && !trace.handoff) trace.handoff = { source: "model", motive: ctx.handoffMotive ?? "other" };
    ctx.images = [];
    ctx.state = { ...ctx.state, handoffTurn: ctx.turn };
  }

  // 6) Última barrera: si una asesora tomó el chat mientras tanto, el agente NO envía nada.
  if (!ctx.handedOff && outcome !== "handoff" && (await deps.sender.humanTookOver().catch(() => false))) {
    trace.state_saved = await deps.state.save(key, ctx.state, loaded.version).catch(() => false);
    return finish("preempted", null);
  }

  const textResult = reply ? sendResult(await deps.sender.sendText(reply).catch(() => false)) : { sent: false, wamid: null, error: null };
  const sent = textResult.sent;
  trace.sent = sent;
  trace.delivery.text_wamid = textResult.wamid;
  trace.delivery.text_error = textResult.error;
  if (sent && !failure) {
    // La propuesta cuenta como MOSTRADA solo si el mensaje enviado lleva su total exacto.
    const p = ctx.state.proposal;
    const total = ctx.newProposal?.orderId === p?.orderId ? ctx.newProposal?.total : activeOrder?.confirmation?.id === p?.confirmationId ? activeOrder?.confirmation?.total : undefined;
    if (p && p.presentedTurn === null && total !== undefined && reply?.includes(formatCop(total))) {
      ctx.state = { ...ctx.state, proposal: { ...p, presentedTurn: ctx.turn } };
    }
    if (ctx.state.ambiguity && ctx.state.ambiguity.createdTurn === ctx.turn) ctx.state = { ...ctx.state, ambiguity: { ...ctx.state.ambiguity, presentedTurn: ctx.turn } };
    for (const img of ctx.images) {
      const r = sendResult(await deps.sender.sendImage(img).catch(() => false));
      if (!r.sent) {
        trace.delivery.images.push({ reference: img.reference, wamid: null, recorded: false, error: r.error });
        continue;
      }
      trace.images++;
      // wamid de la foto -> producto: permite resolver "quiero este" cuando el cliente responde a ESTA foto.
      const recorded =
        r.wamid !== null && deps.media
          ? await deps.media
              .record({ tenantId: input.tenantId, phoneNumberId: input.phoneNumberId, waId: input.waId, wamid: r.wamid, reference: img.reference, productId: img.productId, channel, turn: ctx.turn })
              .catch(() => false)
          : false;
      trace.delivery.images.push({ reference: img.reference, wamid: r.wamid, recorded });
      ctx.state = { ...ctx.state, imagesSent: [...ctx.state.imagesSent, { reference: img.reference, turn: ctx.turn }].slice(-MAX_IMAGES_REMEMBERED) };
    }
  }
  trace.order_id = ctx.state.activeOrderId;
  trace.stage.end = conversationStage(
    ctx.state,
    ctx.confirmedOrderId && facts.activeOrder ? { activeOrder: { ...facts.activeOrder, status: "confirmed", next_step: "none" } } : ctx.confirmedOrderId ? { activeOrder: { status: "confirmed", next_step: "none" } as TurnFacts["activeOrder"] } : facts,
  );
  trace.state_saved = await deps.state.save(key, ctx.state, loaded.version).catch(() => false);
  return finish(outcome, sent ? reply : null);
}
