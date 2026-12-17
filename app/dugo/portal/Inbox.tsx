import { digits, label } from "./Contact";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { base, type Company, db } from "./client";
import { Avatar, ask, Empty } from "./Kit";
import { remote, saveReceipts, useReceipts } from "./Receipts";

async function checkServer() {
	try {
		return (await fetch(base + "/whatsapp/status", { cache: "no-store" })).ok;
	} catch {
		return false;
	}
}
const decode = (s: string) => Uint8Array.from(atob(s), (v) => v.charCodeAt(0));
export function LinkPhone({ company }: { company: Company }) {
	const [state, status] = useState("Consultando…"),
		[image, show] = useState(""),
		[message, say] = useState(""),
		[busy, lock] = useState(false);
	const key = useRef<CryptoKey | null>(null),
		tid = company.tenant_id;
	useEffect(() => {
		const client = db;
		if (!client) return;
		let live = true;
		void checkServer();
		let seq = 0;
		let expiry: ReturnType<typeof setTimeout> | undefined;
		const refresh = async () => {
			const turn = ++seq;
			const { data, error } = await client
				.from("whatsapp_sessions")
				.select("state,number,qr,command,updated_at,lease_until")
				.eq("tenant_id", tid)
				.maybeSingle();
			if (!live || turn !== seq) return;
			if (error) {
				show("");
				status("No se pudo consultar la sesión");
				return;
			}
			if (!data) {
				show("");
				status("Sin vincular");
				return;
			}
			clearTimeout(expiry);
			const deadline = Math.min(
				Date.parse(data.updated_at) + 60000,
				Date.parse(data.lease_until),
			);
			const expired =
				!data.lease_until || !(Date.parse(data.lease_until) > Date.now());
			if (!data.command && data.state === "QR_REQUIRED") say("");
			status(
				data.command
					? "Solicitud en espera"
					: expired &&
							["QR_REQUIRED", "CONNECTED", "CONNECTING"].includes(data.state)
						? "Servicio sin conexión"
						: (
								{
									CONNECTED: `Conectado · ${data.number}`,
									DISCONNECTED:
										"Conexión interrumpida. Comprueba internet y solicita otro QR.",
									LOGGED_OUT: "Sesión cerrada. Vuelve a vincular el teléfono.",
									CONNECTING: "Conectando",
									QR_REQUIRED: "Escanea el QR",
									RECONNECTING: "Reconectando",
									ERROR:
										"No se pudo iniciar WhatsApp. Revisa la conexión del servidor y solicita otro QR.",
								} as Record<string, string>
							)[data.state] || "Revisar conexión",
			);
			if (data.state === "QR_REQUIRED" && !expired && !(deadline > Date.now()))
				status("QR vencido. Solicita otro código.");
			if (
				expired ||
				data.command ||
				data.state !== "QR_REQUIRED" ||
				!(deadline > Date.now()) ||
				!data.qr ||
				!key.current ||
				Date.now() - Date.parse(data.updated_at) > 60000
			) {
				show("");
				return;
			}
			try {
				const [wrapped, body] = data.qr.split(".");
				const raw = await crypto.subtle.decrypt(
					{ name: "RSA-OAEP" },
					key.current,
					decode(wrapped),
				);
				const aes = await crypto.subtle.importKey(
					"raw",
					raw,
					"AES-GCM",
					false,
					["decrypt"],
				);
				const b = decode(body),
					ct = b.slice(12);
				const result = new TextDecoder().decode(
					await crypto.subtle.decrypt(
						{ name: "AES-GCM", iv: b.slice(0, 12) },
						aes,
						ct,
					),
				);
				if (
					live &&
					turn === seq &&
					deadline > Date.now() &&
					result.startsWith("data:image/png;base64,")
				) {
					show(result);
					expiry = setTimeout(() => {
						show("");
						status("QR vencido. Solicita otro código.");
					}, deadline - Date.now());
				}
			} catch {
				show("");
				status("Solicita otro QR en este dispositivo");
			}
		};
		void refresh();
		const timer = setInterval(refresh, 4500);
		return () => {
			live = false;
			clearTimeout(expiry);
			clearInterval(timer);
		};
	}, [tid]);
	async function command(op: string) {
		if (!db || busy) return;
		if (
			op === "disconnect" &&
			!(await ask("¿Desvincular el número de esta empresa?"))
		)
			return;
		lock(true);
		void checkServer().then((ok) => {
			if (!ok)
				say("El servidor está iniciando. La solicitud puede tardar un minuto.");
		});
		show("");
		say("");
		try {
			let pub = null;
			if (op === "connect") {
				const pair = await crypto.subtle.generateKey(
					{
						name: "RSA-OAEP",
						modulusLength: 3072,
						publicExponent: new Uint8Array([1, 0, 1]),
						hash: "SHA-256",
					},
					false,
					["encrypt", "decrypt"],
				);
				key.current = pair.privateKey;
				pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
			}
			const r = await db.rpc("dugo_connect", { company: tid, op, pub });
			if (r.error) throw r.error;
			status("Solicitud en espera");
		} catch {
			say(
				"No se pudo solicitar el cambio. Verifica tus permisos y vuelve a intentarlo.",
			);
		} finally {
			lock(false);
		}
	}
	return (
		<section className="slim">
			<small>{company.tenants.name}</small>
			<h1>WhatsApp</h1>
			<article className="box">
				<h2 role="status">{state}</h2>
				{image && (
					<Image
						unoptimized
						width={370}
						height={370}
						style={{ width: "100%", maxWidth: 370, margin: "auto" }}
						alt="QR privado de WhatsApp"
						src={image}
					/>
				)}
				<p>
					En WhatsApp abre Dispositivos vinculados y pulsa Vincular un
					dispositivo. Si cambias de navegador solicita un código nuevo.
				</p>
				{message && <div role="alert">{message}</div>}
				<div className="grid">
					<button
						type="button"
						disabled={busy || state.startsWith("Conectado")}
						onClick={() => void command("connect")}
					>
						Solicitar QR
					</button>
					<button
						className="alt"
						type="button"
						disabled={busy || state === "Sin vincular"}
						onClick={() => void command("disconnect")}
					>
						Desvincular
					</button>
				</div>
				<small>
					La sesión se guarda cifrada en la nube. Puedes apagar tu PC. El
					servidor gratuito puede entrar en reposo y demorar la recepción de
					mensajes. Baileys es una integración no oficial. Usa un número de
					prueba por el riesgo de restricciones.
				</small>
			</article>
		</section>
	);
}
const attachmentSchema = z.object({
	kind: z.enum(["audio", "image", "location"]),
	latitude: z.number().nullable(),
	longitude: z.number().nullable(),
	object_key: z.string().nullable(),
});
type Attachment = z.infer<typeof attachmentSchema>;
function AttachmentView({ file }: { file: Attachment }) {
	const [link, setLink] = useState("");
	const [failed, setFailed] = useState(false);
	async function open() {
		if (!db || !file.object_key) return;
		const result = await db.storage
			.from("dugo-chat")
			.createSignedUrl(file.object_key, 120);
		setFailed(Boolean(result.error));
		setLink(result.data?.signedUrl || "");
	}
	if (file.kind === "location")
		return (
			<p>
				Latitud {file.latitude} · Longitud {file.longitude}
			</p>
		);
	return (
		<div>
			{link &&
				(file.kind === "audio" ? (
					<a className="btn alt" rel="noreferrer" target="_blank" href={link}>
						Abrir reproductor de audio
					</a>
				) : (
					<Image
						unoptimized
						alt="Imagen recibida en la conversación"
						width={320}
						height={240}
						style={{ maxWidth: "100%", height: "auto" }}
						src={link}
						onError={() => {
							setFailed(true);
							setLink("");
						}}
					/>
				))}
			{failed && (
				<p role="alert">
					No se pudo abrir el archivo. Solicita un enlace nuevo.
				</p>
			)}
			<button type="button" className="alt" onClick={() => void open()}>
				{link
					? "Renovar enlace"
					: file.kind === "audio"
						? "Escuchar nota de voz"
						: "Ver imagen"}
			</button>
		</div>
	);
}
type Chat = {
	id: string;
	jid: string;
	phone?: string | null;
	updated_at: string;
	human: boolean;
	messages: { body: string; source: string; created_at: string }[];
};
const messageSchema = z.object({
	id: z.string().uuid(),
	status: z.string(),
	source: z.string(),
	body: z.string(),
	message_attachments: z
		.union([
			attachmentSchema,
			z
				.array(attachmentSchema)
				.max(1)
				.transform((items) => items[0] ?? null),
		])
		.nullable(),
});
type Message = z.infer<typeof messageSchema>;
export function Inbox({ company, path }: { company: Company; path: string }) {
	const [auto, enable] = useState(false);
	const refresh = useRef<() => void>(() => {});
	const [kind, filter] = useState("all");
	const [chats, list] = useState<Chat[]>([]),
		[messages, set] = useState<Message[]>([]),
		[query, search] = useState(""),
		[notice, say] = useState(""),
		[text, edit] = useState(""),
		[busy, lock] = useState(false),
		[ready, done] = useState(false);
	const [seen, mark] = useState<string[]>([]);
	const id = path.split("/")[3],
		tid = company.tenant_id,
		nonce = useRef("");
	useEffect(() => {
		const client = db;
		if (!client) return;
		let live = true;
		const read = async () => {
			const res = await client
				.from("conversations")
				.select(
					"id,jid,phone,updated_at,human,messages(body,source,created_at)",
				)
				.order("created_at", { referencedTable: "messages", ascending: false })
				.limit(1, { referencedTable: "messages" })
				.eq("tenant_id", tid)
				.order("updated_at", { ascending: false });
			if (!live) return;
			if (res.error) {
				say("No se pudo consultar la bandeja");
				return;
			}
			list(res.data);
			const recent = res.data.find((c) => c.id === id)?.messages[0];
			if (recent && recent.source === "customer") {
				const receipt = `chat:${id}:${recent.created_at}`;
				mark([receipt]);
				void saveReceipts(tid, [receipt]);
			}
			done(true);
			if (id) {
				const r = await client
					.from("messages")
					.select(
						"id,source,body,status,message_attachments(kind,object_key,latitude,longitude)",
					)
					.eq("tenant_id", tid)
					.eq("conversation_id", id)
					.order("created_at", { ascending: false })
					.limit(100);
				if (r.error) {
					say("No se pudo cargar el historial");
					return;
				}
				if (!live) return;
				const parsed = z.array(messageSchema).safeParse(r.data);
				if (!parsed.success) {
					say(
						"No se pudieron validar los mensajes. Vuelve a cargar la conversación.",
					);
					return;
				}
				set(parsed.data.reverse());
			}
		};
		refresh.current = read;
		set([]);
		say("");
		edit("");
		nonce.current = "";
		void checkServer();
		const mode = async () => {
			const r = await client.rpc("dugo_auto_ready", { company: tid });
			if (live) enable(r.data === true);
		};
		void mode();
		void read();
		const room = client
			.channel(`inbox-${tid}`)
			.on(
				"postgres_changes",
				{
					event: "*",
					schema: "public",
					table: "messages",
					filter: `tenant_id=eq.${tid}`,
				},
				read,
			)
			.subscribe();
		const timer = setInterval(() => {
			void mode();
			void read();
		}, 12000);
		return () => {
			live = false;
			clearInterval(timer);
			void client.removeChannel(room);
		};
	}, [tid, id]);
	async function reply(content = text) {
		if (!db || !id || busy || !content.trim()) return;
		lock(true);
		if (content !== text) nonce.current = crypto.randomUUID();
		else nonce.current ||= crypto.randomUUID();
		try {
			say("");
			void checkServer();
			if (!current?.human) {
				const take = await db.rpc("dugo_take_chat", { company: tid, chat: id });
				if (take.error) {
					say("No se pudo tomar el chat");
					return;
				}
			}
			const r = await db.rpc("dugo_reply", {
				company: tid,
				chat: id,
				content,
				nonce: nonce.current,
			});
			if (r.error) {
				say(r.error.message);
				return;
			}
			refresh.current();
			setTimeout(() => refresh.current(), 1200);
			edit("");
			nonce.current = "";
		} finally {
			lock(false);
		}
	}
	const receipts = useReceipts(tid);
	const current = chats.find((c) => c.id === id);
	const [context, setContext] = useState<
		{ id: string; code: number; state: string }[]
	>([]);
	const phone = digits(current);
	useEffect(() => {
		let valid = true;
		if (db && phone)
			void db
				.from("deliveries")
				.select("id,code,state,customers!inner(phone)")
				.eq("tenant_id", tid)
				.eq("customers.phone", phone)
				.order("created_at", { ascending: false })
				.limit(6)
				.then((res) => {
					if (valid) setContext(res.data || []);
				});
		return () => {
			valid = false;
		};
	}, [tid, phone]);
	return (
		<section className="inbox" data-open={!!current}>
			<h1>Conversaciones</h1>
			{notice && <p role="alert">{notice}</p>}
			<div className="grid">
				<div>
					<input
						aria-label="Buscar contacto"
						placeholder="Buscar contacto"
						value={query}
						onChange={(e) => search(e.target.value)}
					/>
					<select
						aria-label="Tipo de contacto"
						value={kind}
						onChange={(e) => filter(e.target.value)}
					>
						<option value="all">Todos los contactos</option>
						<option value="s.whatsapp.net">Teléfono</option>
						<option value="lid">Sin teléfono confirmado</option>
					</select>
					{chats
						.filter(
							(c) =>
								label(c).includes(query.trim().replace(/\s/g, "")) &&
								(kind === "all" || Boolean(digits(c)) === (kind !== "lid")),
						)
						.map((c) => (
							<a
								key={c.id}
								className="contact flexline"
								aria-current={c.id === id ? "page" : undefined}
								href={`${base}/app/conversations/${c.id}`}
							>
								<Avatar name={digits(c).slice(-2) || "?"} />
								<span>
									<b>{label(c)}</b>
									{remote &&
										c.messages[0]?.source === "customer" &&
										![...receipts, ...seen].includes(
											`chat:${c.id}:${c.messages[0].created_at}`,
										) && <span className="badge DELIVERED">Nuevo</span>}
									<small>
										{c.messages[0]?.body.slice(0, 45) || "Sin mensajes"}
									</small>
								</span>
								<small className="push">
									{new Date(c.updated_at).toLocaleTimeString("es-CO", {
										hour: "2-digit",
										minute: "2-digit",
									})}
								</small>
							</a>
						))}
					{!chats.length && (
						<p>
							{ready
								? "Aún no hay conversaciones. Vincula un número y recibe un mensaje de prueba."
								: "Consultando…"}
						</p>
					)}
					{["OWNER", "ADMIN"].includes(company.role) && (
						<a className="btn" href={`${base}/app/integrations/whatsapp`}>
							Conectar WhatsApp
						</a>
					)}
				</div>
				{!current && (
					<div className="placeholder">
						<Empty title="Selecciona una conversación para ver el historial" />
					</div>
				)}
				{current && (
					<article className="box">
						<a href={`${base}/app/conversations`}>← Conversaciones</a>
						<h2>{label(current)}</h2>
						{phone && context.length > 0 && (
							<details className="conversationInfo">
								<summary>
									Envíos del contacto · {context.length} recientes
								</summary>
								{context.map((job) => (
									<a key={job.id} href={base + "/app/deliveries/" + job.id}>
										Ver envío DG-{job.code}
									</a>
								))}
							</details>
						)}
						<small>
							{current.human
								? "Atención humana"
								: auto
									? "IA activa · Mensajes nuevos"
									: "IA no disponible"}
						</small>
						{current.human && auto && (
							<button
								type="button"
								disabled={busy}
								onClick={async () => {
									if (!db) return;
									lock(true);
									try {
										const r = await db.rpc("dugo_resume", {
											company: tid,
											chat: id,
										});
										say(
											r.error
												? "No se pudo reactivar la IA. Comprueba la conexión y los envíos pendientes."
												: "",
										);
										refresh.current();
									} finally {
										lock(false);
									}
								}}
							>
								Devolver a IA
							</button>
						)}
						{!current.human && remote && (
							<button
								type="button"
								disabled={busy}
								onClick={async () => {
									if (
										!db ||
										!(await ask("¿Pasar esta conversación a atención humana?"))
									)
										return;
									lock(true);
									try {
										const r = await db.rpc("dugo_take_chat", {
											company: tid,
											chat: id,
										});
										if (r.error)
											say("No se pudo transferir. Actualiza la conversación.");
										else
											list((old) =>
												old.map((c) =>
													c.id === id ? { ...c, human: true } : c,
												),
											);
									} finally {
										lock(false);
									}
								}}
							>
								Atender conversación
							</button>
						)}
						{!messages.length && <Empty title="Sin mensajes" />}
						{messages.map((m) => (
							<div className="bubble" data-from={m.source} key={m.id}>
								<small>
									{m.source === "customer"
										? "Cliente"
										: m.source === "operator"
											? "Operador"
											: "Agente"}{" "}
									·{" "}
									{(
										{
											queued: "Enviando…",
											sending: "Enviando…",
											sent: "Enviado",
											failed: "Falló",
											trial: "Respuesta de prueba",
											received: "Recibido",
											downloading: "Descargando archivo",
											unavailable:
												"Adjunto no disponible. Pide al cliente reenviarlo.",
											blocked: "Bloqueado por seguridad",
											uncertain:
												"Envío sin confirmar. Revisa WhatsApp antes de repetir.",
										} as Record<string, string>
									)[m.status] || m.status}
								</small>
								<div>
									{m.status === "trial"
										? m.body.startsWith("APROBAR")
											? "Pago de prueba aprobado"
											: "Pago de prueba rechazado"
										: m.body}
								</div>
								{m.message_attachments && (
									<AttachmentView file={m.message_attachments} />
								)}
							</div>
						))}
						{current.human && (
							<div className="dugoQuick">
								<small>Enviar opciones por WhatsApp</small>
								{[
									["Menú de servicios", "¿Qué necesitas hacer?"],
									["Confirmar datos", "¿Confirmas estos datos?"],
									["Corregir datos", "¿Qué quieres corregir?"],
								].map(([label, msg]) => (
									<button
										type="button"
										key={label}
										disabled={busy || Boolean(text)}
										onClick={() => void reply(msg)}
									>
										{label}
									</button>
								))}
							</div>
						)}
						<form
							onSubmit={(e) => {
								e.preventDefault();
								void reply();
							}}
						>
							<label>
								Responder
								<textarea
									disabled={busy}
									maxLength={2000}
									required
									value={text}
									onChange={(e) => {
										nonce.current = "";
										edit(e.target.value);
									}}
								/>
							</label>
							<button type="submit" disabled={busy}>
								{current.human ? "Enviar mensaje" : "Tomar el chat y enviar"}
							</button>
						</form>
					</article>
				)}
			</div>
		</section>
	);
}
