/**
 * FRASES REALES de clientes que el sistema entendía mal (y que nunca más debe entender mal).
 *
 * Salieron de pasar mensajes escritos como los escribe un cliente colombiano por WhatsApp por la capa determinista (la que decide SIN modelo: los datos del pedido, las salidas, pedir una persona, las referencias).
 * Antes: «luego te escribo», «ya transferí» o «me encanta» quedaban como EL NOMBRE o la CIUDAD del pedido; «Valentina 😊» o «para cali» no se entendían; «me puede atender una persona» no pasaba a nadie;
 * «DL 000769» no era una referencia. Primero los lectores puros; después, el pedido de punta a punta en memoria con Gemini SIMULADO. Negocios, clientes y productos ficticios.
 */
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { createCatalogService, type CatalogActor } from "@/lib/catalogo/service";
import { createInMemoryCatalogRepository } from "@/lib/catalogo/testing/in-memory-repository";
import { createOrderEngine } from "@/lib/catalogo/pedidos/motor";
import { createMemoryOrdersRepository } from "@/lib/catalogo/pedidos/repositorio";
import { memoryOrderEventSink } from "@/lib/catalogo/pedidos/eventos";
import { formatoDeReferencia, prefijosDe, referenciasCandidatas, referenciasEscritas } from "@/lib/catalogo/referencias-sueltas";
import { createSimulatedProvider, type SimulatedStep } from "@/lib/ia-proveedores/simulado";
import { parseAgentConfig, type AgentConfigRow, type AgentRuntimeConfig } from "@/lib/agente/config";
import type { HistoryRow } from "@/lib/agente/contexto";
import { conversationStateSchema, createMemoryConversationStateStore, emptyConversationState, type ConversationState, type ConversationStateStore } from "@/lib/agente/estado";
import { PRIMERA_PREGUNTA_VIGENCIA_MS, anotarPregunta, olvidarPregunta, preguntaVigente } from "@/lib/agente/primera-pregunta";
import { AGENT_TOOL_NAMES } from "@/lib/agente/nombres-herramientas";
import { runAgentTurn, FALLBACK_MESSAGES } from "@/lib/agente/runtime";
import { createMemoryCustomerChannelStore } from "@/lib/agente/clasificacion";
import { CHECKOUT_MESSAGES, checkoutButtons, leerTelefono, parseDelivery, parsePayment, wantsCheckout } from "@/lib/agente/checkout";
import { asksForHuman } from "@/lib/agente/intencion";
import { esEspera, esPregunta, esSoloSaludo, leerCiudad, leerNombre, leerSalida, modalidadInicial, pideQuitar, traeConsulta } from "@/lib/agente/lenguaje/interpretar";
import { CHECKOUT_OPCIONES_LEGADO, PERFIL_LEGADO, VOCABULARIO_LEGADO } from "@/lib/agente/perfil-negocio";

const O = CHECKOUT_OPCIONES_LEGADO;
const nombre = (t: string) => leerNombre(t, VOCABULARIO_LEGADO);
const ciudad = (t: string) => leerCiudad(t, PERFIL_LEGADO);

// ---------------------------------------------------------------------------
// 1. Lectores puros
// ---------------------------------------------------------------------------

describe("nombre y ciudad del pedido: la conversación nunca es un dato", () => {
  const CONVERSACION = [
    "luego te escribo", "despues compro", "dejemos así", "dejémoslo así", "mañana te confirmo", "mas tarde", "ahora no puedo", "estoy ocupada", "lo voy a pensar", "dejame pensarlo", "voy a ver", "ya te digo",
    "muy caro", "esta caro", "es muy costoso", "que caro", "no me alcanza", "no tengo plata", "no entiendo", "ayudame", "me puedes ayudar", "como asi",
    "que lindo", "me encanta", "esta hermoso", "super lindo", "gracias", "muchas gracias", "bendiciones", "dios te bendiga", "amiga", "ya pague", "ya transferi", "te mando el comprobante", "ahi va la foto",
    "quien eres", "eres un bot", "de acero", "es de acero", "es de plata", "se demora", "me regala el precio", "voy en camino", "estoy en el trabajo", "ya vuelvo", "ok", "jajaja", "hola",
    "contraentrega", "contra entrega", "gratis", "mañana", "en la tarde", "el sábado", "centro comercial unicentro",
  ];

  it("ninguna de esas frases se toma como nombre", () => {
    for (const t of CONVERSACION) assert.equal(nombre(t), null, t);
  });

  it("ni como ciudad", () => {
    for (const t of CONVERSACION) assert.equal(ciudad(t), null, t);
  });

  it("los nombres reales sí se entienden, con emojis, muletillas, cortesía o largos", () => {
    const casos: Array<[string, string]> = [
      ["Valentina 😊", "Valentina"], ["Yuliana ☺️", "Yuliana"], ["Sandra Milena 🌸", "Sandra Milena"], ["mi nombre es Karen ✨", "Karen"],
      ["si Laura Gómez", "Laura Gómez"], ["claro, Laura Gómez", "Laura Gómez"], ["sí, Ana Ruiz", "Ana Ruiz"], ["sara lopez porfa", "sara lopez"], ["Ana Lucía, gracias", "Ana Lucía"],
      ["Pedro Pablo Dueñas Nuñez de la Cruz", "Pedro Pablo Dueñas Nuñez de la Cruz"], ["Soy Deisy", "Deisy"], ["doña Rosa", "doña Rosa"], ["la señora Marta", "la señora Marta"],
    ];
    for (const [entrada, esperado] of casos) assert.equal(nombre(entrada), esperado, entrada);
  });

  it("los nombres y apellidos que se parecen a palabras comunes se conservan", () => {
    for (const t of ["Linda Martínez", "Reina", "Miguel Caro", "Juan Acero", "Juan de Dios Pérez", "Esperanza", "Bendición Martínez", "Luz Dary", "Jenni Hermoso", "Rosa Mora", "Yeimy", "Nury"]) assert.equal(nombre(t), t, t);
  });

  it("las ciudades se entienden como la gente las escribe y quedan bien escritas las conocidas", () => {
    const casos: Array<[string, string]> = [
      ["Pasto", "Pasto"], ["pasto nariño", "Pasto"], ["Pasto, Nariño", "Pasto"], ["Pasto - Nariño", "Pasto"], ["Cali Colombia", "Cali"], ["Medellin Antioquia", "Medellín"], ["Bogotá D.C.", "Bogotá"],
      ["Tumaco porfa", "Tumaco"], ["para cali", "Cali"], ["cali 🙌", "Cali"], ["la ciudad de popayan", "Popayán"], ["santa marta", "Santa Marta"], ["en Ipiales", "Ipiales"],
      // Las que no están en la lista se guardan tal como se escribieron (nunca se corrige adivinando).
      ["Villa de Leyva", "Villa de Leyva"], ["San Juan de Pasto", "San Juan de Pasto"], ["Puerto Tejada", "Puerto Tejada"], ["Santander de Quilichao", "Santander de Quilichao"], ["El Charco", "El Charco"], ["La Unión", "La Unión"],
    ];
    for (const [entrada, esperado] of casos) assert.equal(ciudad(entrada), esperado, entrada);
  });
});

describe("dejarlo para después o salir del pedido", () => {
  it("«luego te escribo» y compañía piden esperar (no son datos ni cancelan)", () => {
    for (const t of ["luego te escribo", "más tarde te escribo", "despues compro", "mañana te confirmo", "ahora no puedo", "lo voy a pensar", "dejame pensarlo", "un momentico porfa", "más tarde"]) {
      assert.equal(esEspera(t), true, t);
      assert.equal(leerSalida(t), null, t);
    }
  });

  it("«ya no» cancela el registro; «no» solo (la respuesta a «¿alguna referencia?») no", () => {
    for (const t of ["ya no", "ya no gracias", "ya no quiero comprar", "no voy a comprar", "cancela todo"]) assert.equal(leerSalida(t), "cancel", t);
    for (const t of ["no", "no gracias", "ninguna"]) assert.notEqual(leerSalida(t), "cancel", t);
  });

  it("«déjalo así» es ambiguo (también «como está»): no cancela nada, solo se le espera", () => {
    for (const t of ["dejemos así", "dejémoslo así", "déjalo así", "así dejemos"]) {
      assert.equal(leerSalida(t), null, t);
      assert.equal(esEspera(t), true, t);
      assert.equal(nombre(t), null, t);
    }
  });
});

describe("pedir una persona", () => {
  it("las formas comunes pasan a una asesora sin depender del modelo", () => {
    for (const t of [
      "me puede atender una persona", "hay alguien que me atienda?", "necesito alguien que me ayude", "me comunicas con la dueña?", "me puede ayudar alguien", "necesito ayuda de una persona",
      "me pueden llamar?", "llámame por favor", "atención al cliente", "quiero que me atiendan", "quiero hablar con una asesora", "pasame con alguien real",
    ]) assert.equal(asksForHuman(t), true, t);
  });

  it("y lo que solo se parece, no", () => {
    for (const t of [
      "la asesora me envia fotos?", "no quiero un asesor", "busco un regalo para alguien que me ayuda mucho", "es para una persona que me colabora en casa", "me llaman Pipe", "quiero verlo puesto en una persona",
      "me ayudas a escoger unos aretes", "quien me atiende?", "ayuda", "eres un robot?", "me pueden marcar el nombre en el dije?", "se puede marcar con las iniciales",
    ]) assert.equal(asksForHuman(t), false, t);
  });
});

describe("otras formas de decir lo mismo", () => {
  it("saludos con trato siguen siendo solo un saludo; con una pregunta, no", () => {
    for (const t of ["hola linda", "hola amiga", "buenas noches, como están?", "muy buenos dias", "holis", "quiubo", "saludos cordiales"]) assert.equal(esSoloSaludo(t), true, t);
    for (const t of ["hola quiero info", "linda", "hola, tienen anillos?", "amiga que precio"]) assert.equal(esSoloSaludo(t), false, t);
  });

  it("la primera respuesta «para mi novio» / «es un regalo para mi mamá» es detal; las de negocio no clasifican", () => {
    for (const t of ["para mi novio", "es un regalo para mi mamá", "es para mi esposa", "para regalo", "por unidad", "una sola"]) assert.equal(modalidadInicial(t), "retail", t);
    for (const t of ["para mi negocio", "para revender", "quiero vender", "es para mi tienda", "soy emprendedora", "para mi local"]) assert.equal(modalidadInicial(t), null, t);
  });

  it("«¿es este mismo número?» se entiende de varias formas", () => {
    for (const t of ["este mismo", "el mismo", "a este numero", "este", "si ese", "es el mismo de whatsapp", "al mismo", "el de aqui"]) {
      assert.deepEqual(leerTelefono(t, { aceptaMismo: true, waId: "573009998877" }), { telefono: "573009998877" }, t);
    }
  });

  it("transportadoras y mensajero = domicilio; «cuando lo recoja» = pago en tienda; la llave de Bre-B = transferencia", () => {
    for (const t of ["por servientrega", "interrapidisimo", "por envia", "con domiciliario", "mensajero"]) assert.equal(parseDelivery(t, O), "domicilio", t);
    for (const t of ["pago cuando lo recoja", "al recogerlo"]) assert.equal(parsePayment(t, O, null, "tienda"), "pago_en_tienda", t);
    for (const t of ["por la llave", "a la llave", "bre-b", "te consigno a la cuenta"]) assert.equal(parsePayment(t, O, null, "domicilio"), "transferencia", t);
    assert.equal(parsePayment("quiero el dije de llave", O, null, "domicilio"), null, "un dije en forma de llave no es un pago");
  });

  it("«quítalo», «¿cómo lo compro?» y preguntas sin signo", () => {
    for (const t of ["quítalo", "sácalo", "bórrala"]) assert.equal(pideQuitar(t), true, t);
    for (const t of ["como lo compro", "como hago para comprarlo", "quiero ordenar", "como se hace el pedido"]) assert.equal(wantsCheckout(t), true, t);
    for (const t of ["sepáramelo", "quiero esos dos", "envíamelo"]) assert.equal(wantsCheckout(t), false, t);
    for (const t of ["me regala el precio", "esta disponible", "viene en plata", "se demora mucho el envio"]) assert.equal(esPregunta(t), true, t);
  });
});

describe("la primera pregunta: qué vale la pena recordar y contestar después de elegir detal", () => {
  const vale = (t: string, refs = false) => traeConsulta(t, VOCABULARIO_LEGADO, refs);

  it("productos, referencias y temas sí", () => {
    for (const t of ["¿tienen aretes?", "hola, quiero ver dijes", "hacen envíos a Cali?", "dónde están ubicados", "tienen en plata?", "catálogo", "me regalas info de los anillos", "a qué hora atienden", "aceptan nequi"]) {
      assert.equal(vale(t), true, t);
    }
    assert.equal(vale("me interesa esta", true), true, "con una referencia");
  });

  it("saludos, cortesía y preguntas vacías no (ahí sirve el menú)", () => {
    for (const t of ["hola", "buenas tardes", "hola linda cómo estás", "info", "precio", "quiero información", "me regalas información", "?", "ok", "gracias", "jajaja", "quiero comprar"]) assert.equal(vale(t), false, t);
  });

  it("se guarda acotada, se suma sin pasarse de los topes y el estado sigue siendo válido", () => {
    let s = emptyConversationState();
    const ahora = Date.parse("2026-09-24T15:00:00Z");
    for (let i = 0; i < 14; i++) s = anotarPregunta(s, { text: `aretes ${"x".repeat(80)} ${i}`, wamids: [`wamid.${i}`.padEnd(250, "z")], hayReferencias: false, vocabulario: VOCABULARIO_LEGADO, ahoraMs: ahora + i });
    assert.ok(s.preguntaPendiente!.text.length <= 500);
    assert.equal(s.preguntaPendiente!.wamids.length, 10);
    assert.ok(s.preguntaPendiente!.wamids.every((w) => w.length <= 200));
    assert.ok(s.preguntaPendiente!.text.endsWith(" 13"), "lo último que dijo se conserva");
    assert.equal(conversationStateSchema.safeParse(s).success, true);
    assert.equal(preguntaVigente(s, ahora + PRIMERA_PREGUNTA_VIGENCIA_MS + 60_000), null, "vencida");
    assert.equal("preguntaPendiente" in olvidarPregunta(s), false);
  });
});

// ---------------------------------------------------------------------------
// 2. Referencias escritas a medias
// ---------------------------------------------------------------------------

describe("referencias escritas a medias", () => {
  it("las formas que la gente usa dan el formato de la base", () => {
    for (const t of ["DL000769", "dl 000769", "DL-769", "ref 769", "referencia 000769", "quiero la DL 769", "código 769", "Ref: DL000769", "DL – 000769", "DL—000769", "dl_000769", "me interesa la dl769."]) {
      assert.deepEqual(referenciasCandidatas(t), ["DL-000769"], t);
    }
  });

  it("no inventa referencias de direcciones, tallas, cantidades ni «la segunda opción»", () => {
    for (const t of ["calle 10 #5-20", "kr 45 # 12", "talla 7", "son 2 dl", "dl 2", "ref 2", "referencia 2", "#769", "la 769", "DL-ORD-ABC123", "tengo 3 hijos", "cuesta 25000"]) {
      assert.deepEqual(referenciasCandidatas(t), [], t);
    }
  });

  it("usa los prefijos que ya se vieron en la conversación y limita cuántas lee", () => {
    assert.deepEqual(prefijosDe(["AS-000012", "DL-000001", "mal"]), ["AS", "DL"]);
    assert.deepEqual(referenciasCandidatas("la AS 000012", prefijosDe(["AS-000001"])), ["AS-000012"]);
    assert.ok(referenciasCandidatas("dl 101 dl 102 dl 103 dl 104 dl 105 dl 106 dl 107").length <= 5);
  });

  it("como argumento de una herramienta se normaliza; lo que no es una referencia queda igual", () => {
    assert.equal(formatoDeReferencia("dl769"), "DL-000769");
    assert.equal(formatoDeReferencia(" DL 000769 "), "DL-000769");
    assert.equal(formatoDeReferencia("DL-000185"), "DL-000185");
    assert.equal(formatoDeReferencia("anillo"), "ANILLO");
    assert.equal(formatoDeReferencia("DL-0"), "DL-0");
  });

  it("solo valen las que EXISTEN en el catálogo del negocio, y solo consulta la base si hay alguna candidata", async () => {
    const mem = createInMemoryCatalogRepository();
    const admin = createCatalogService({ repo: mem.repo });
    const p = await admin.createProduct({ tenantId: "t1", userId: "u" }, { name: "Anillo", retailPrice: 10_000, wholesalePrice: null, stock: 1 });
    let consultas = 0;
    const repo = { getProductsByReferences: (t: string, rs: string[]) => (consultas++, mem.repo.getProductsByReferences(t, rs)) };
    assert.deepEqual(await referenciasEscritas(repo, "t1", "hola, tienen anillos?"), []);
    assert.deepEqual(await referenciasEscritas(repo, "t1", p.reference), [p.reference], "la exacta no necesita consultar");
    assert.equal(consultas, 0);
    assert.deepEqual(await referenciasEscritas(repo, "t1", `quiero la dl ${p.reference.slice(3)} y la dl 999999`), [p.reference]);
    assert.equal(consultas, 1);
    assert.deepEqual(await referenciasEscritas(repo, "otro", `quiero la dl ${p.reference.slice(3)}`), [], "de otro negocio no existe");
    const caido = { getProductsByReferences: async () => Promise.reject(new Error("base caída")) };
    assert.deepEqual(await referenciasEscritas(caido, "t1", "DL-000001 y dl 000002"), ["DL-000001"], "nunca lanza");
  });
});

// ---------------------------------------------------------------------------
// 3. El pedido de punta a punta (en memoria, Gemini simulado)
// ---------------------------------------------------------------------------

const A: CatalogActor = { tenantId: "aaaaaaaa-0000-4000-8000-00000000000a", userId: "admin-a" };
const PN_A = "100000000000001";
const CLIENTE = "573001112233";

let mem: ReturnType<typeof createInMemoryCatalogRepository>;
let admin: ReturnType<typeof createCatalogService>;
let engine: ReturnType<typeof createOrderEngine>;
let stateStore: ConversationStateStore;
let canales: ReturnType<typeof createMemoryCustomerChannelStore>;
let pausas: string[];
let sent: string[];
let history: HistoryRow[];
let seq: number;

const configRow = (over: Partial<AgentConfigRow> = {}): AgentConfigRow => ({
  id_tenant: A.tenantId,
  phone_number_id: PN_A,
  tipo: "catalog_sales",
  habilitado: true,
  proveedor: "gemini",
  modelo: "gemini-3.6-flash",
  credencial_ref: "env:GEMINI_KEY_PRUEBA",
  nivel_razonamiento: "low",
  herramientas: [...AGENT_TOOL_NAMES],
  canal: "retail",
  negocio: { nombre_agente: "Sofía", nombre_negocio: "Joyería Ficticia" },
  clasificacion_cliente: true,
  checkout_conversacional: true,
  ...over,
});
const cfg = () => (parseAgentConfig(configRow(), { tenantId: A.tenantId, phoneNumberId: PN_A }) as { config: AgentRuntimeConfig }).config;
const BOTONES = checkoutButtons(O);

async function turno(script: SimulatedStep[], text: string, opts: { buttonId?: string } = {}) {
  const provider = createSimulatedProvider(script);
  const wamid = `wamid.real.${++seq}`;
  history.push({ direccion: "entrante", contenido: text, origen: "entrante", wamid });
  const r = await runAgentTurn(
    {
      config: cfg(),
      provider,
      model: "gemini-3.6-flash",
      tools: { engine, catalog: mem.repo, log: () => {}, ownsPhoneNumber: async () => true, customerName: async () => null, rememberCustomerName: async () => {}, siteUrl: () => "https://dulabs.test" },
      state: stateStore,
      history: { recent: async () => history.map((x) => ({ ...x })) },
      classification: canales,
      sender: {
        sendText: async (t) => (sent.push(t), history.push({ direccion: "saliente", contenido: t, origen: "ia", wamid: `out.${++seq}` }), { sent: true, wamid: `out.${seq}` }),
        sendImage: async () => ({ sent: true, wamid: `img.${++seq}` }),
        sendButtons: async (body) => (sent.push(body), { sent: true, wamid: `btn.${++seq}` }),
        humanTookOver: async () => false,
      },
      log: () => {},
      now: () => Date.parse("2026-09-24T15:00:00Z"),
      retry: { sleep: async () => {}, random: () => 0 },
    },
    { tenantId: A.tenantId, phoneNumberId: PN_A, waId: CLIENTE, wamid, text, buttonId: opts.buttonId ?? null },
  );
  return { ...r, provider };
}
const call = (name: string, args: Record<string, unknown> = {}): SimulatedStep => ({ toolCalls: [{ name, args }] });
const estado = async (): Promise<ConversationState> => (await stateStore.load({ tenantId: A.tenantId, phoneNumberId: PN_A, waId: CLIENTE })).state;

describe("el pedido de punta a punta con frases reales", () => {
  let ref: string;
  beforeEach(async () => {
    mem = createInMemoryCatalogRepository();
    admin = createCatalogService({ repo: mem.repo });
    const pedidos = createMemoryOrdersRepository({ inventory: mem.inventory });
    stateStore = createMemoryConversationStateStore();
    canales = createMemoryCustomerChannelStore({ [PN_A]: A.tenantId });
    pausas = [];
    sent = [];
    history = [];
    seq = 0;
    engine = createOrderEngine({
      orders: pedidos,
      catalog: mem.repo,
      key: Buffer.alloc(32, 7),
      sink: memoryOrderEventSink(),
      log: () => {},
      handoff: { pauseConversation: async ({ contact }) => (pausas.push(contact.waId), { ok: true }) },
    });
    mem.setProfile(A.tenantId, { name: "Joyería", whatsapp: "573001110000" });
    mem.enableModule(A.tenantId);
    await admin.ensurePublication(A);
    ref = (await admin.createProduct(A, { name: "Anillo Luna", retailPrice: 58_000, wholesalePrice: 32_000, stock: 5 })).reference;
    await canales.setInitial({ tenantId: A.tenantId, phoneNumberId: PN_A, waId: CLIENTE }, "retail", "cliente");
  });

  /** Deja el pedido en el paso del nombre. */
  async function hastaNombre() {
    await turno([call("update_cart", { items: [{ reference: ref, quantity: 1 }] }), { text: "Listo, lo agregué." }], `quiero el ${ref}`);
    await turno([call("create_order_request"), { text: "no sale" }], "lo quiero comprar");
    assert.equal((await estado()).checkout?.step, "name");
  }

  it("«luego te escribo» en el paso del nombre: se le espera y NO se registra como nombre", async () => {
    await hastaNombre();
    await turno([], "luego te escribo");
    assert.equal(sent.at(-1), CHECKOUT_MESSAGES.waiting);
    const e = await estado();
    assert.equal(e.checkout?.step, "name");
    assert.equal(e.checkout?.customerName ?? null, null);
  });

  it("«Valentina 😊» es el nombre y sigue con la entrega", async () => {
    await hastaNombre();
    await turno([], "Valentina 😊");
    const e = await estado();
    assert.equal(e.checkout?.customerName, "Valentina");
    assert.equal(e.checkout?.step, "delivery");
  });

  it("«ya no, gracias» cancela el registro (la selección se conserva)", async () => {
    await hastaNombre();
    await turno([], "ya no, gracias");
    assert.equal(sent.at(-1), CHECKOUT_MESSAGES.cancelled);
    const e = await estado();
    assert.equal(e.checkout, null);
    assert.deepEqual(e.cart, [{ reference: ref, quantity: 1 }]);
  });

  it("«para cali porfa» en el paso de la ciudad queda como Cali y sigue con la referencia", async () => {
    await hastaNombre();
    await turno([], "Laura Gómez");
    await turno([], BOTONES.delivery[1].title, { buttonId: BOTONES.delivery[1].id });
    await turno([], "Calle 10 # 20-30, barrio Centro");
    assert.equal((await estado()).checkout?.step, "city");
    await turno([], "para cali porfa");
    const e = await estado();
    assert.equal(e.checkout?.city, "Cali");
    assert.equal(e.checkout?.step, "reference");
  });

  it("pedir una persona en medio del pedido pasa a una asesora", async () => {
    await hastaNombre();
    const r = await turno([], "me puede atender una persona porfa");
    assert.equal(r.outcome, "handoff");
    assert.equal(sent.at(-1), FALLBACK_MESSAGES.handoff);
    assert.deepEqual(pausas, [CLIENTE]);
  });

  it("«me interesa la dl 000001» (escrita a medias): el sistema la reconoce como la referencia que escribió el cliente", async () => {
    const r = await turno([call("resolve_product_by_reference", { reference: ref.replace("-", " ") }), { text: "Es el Anillo Luna 😊" }], `me interesa la ${ref.replace("-", " ").toLowerCase()}`);
    assert.equal(r.trace.tool_calls[0].result, "ok", "la herramienta entiende la referencia con espacio");
    const e = await estado();
    assert.ok(e.known.some((k) => k.reference === ref && k.via === "customer"), "cuenta como escrita por el cliente");
    assert.deepEqual(r.trace.selection, [{ reference: ref, via: "reference" }]);
    assert.match(r.provider.requests[0].system, new RegExp(`"seleccion_del_cliente":\\[\\{"referencia":"${ref}"`));
  });
});
