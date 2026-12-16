import { useState, useEffect, useRef } from "react";
import { db, base, type Company } from "./client";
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
		const refresh = async () => {
			const { data, error } = await client
				.from("whatsapp_sessions")
				.select("state,number,qr,command,updated_at,lease_until")
				.eq("tenant_id", tid)
				.maybeSingle();
			if (!live) return;
			if (error) {
				say("No se pudo consultar la sesión");
				return;
			}
			if (!data) {
				status("Sin vincular");
				return;
			}
			const expired =
				!data.lease_until || Date.parse(data.lease_until) < Date.now();
			status(
				data.command
					? "Solicitud en espera"
					: expired &&
							["QR_REQUIRED", "CONNECTED", "CONNECTING"].includes(data.state)
						? "Servicio sin conexión"
						: (
								{
									CONNECTED: `Conectado · ${data.number}`,
									DISCONNECTED: "Desconectado",
									LOGGED_OUT: "Sesión cerrada",
									CONNECTING: "Conectando",
									QR_REQUIRED: "Escanea el QR",
									RECONNECTING: "Reconectando",
								} as Record<string, string>
							)[data.state] || "Revisar conexión",
			);
			if (
				expired ||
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
				if (live && result.startsWith("data:image/png;base64,")) show(result);
			} catch {
				show("");
				status("Solicita otro QR en este dispositivo");
			}
		};
		void refresh();
		const timer = setInterval(refresh, 4500);
		return () => {
			live = false;
			clearInterval(timer);
		};
	}, [tid]);
	async function command(op: string) {
		if (!db || busy) return;
		if (
			op === "disconnect" &&
			!confirm("¿Desvincular el número de esta empresa?")
		)
			return;
		lock(true);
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
					<img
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
					Baileys es una integración no oficial. Usa un número de pruebas y
					mantén encendido el equipo del servicio. La cuenta puede sufrir
					restricciones.
				</small>
			</article>
		</section>
	);
}
type Chat = { id: string; jid: string };
type Message = { id: string; source: string; body: string; status: string };
export function Inbox({ company, path }: { company: Company; path: string }) {
	const [chats, list] = useState<Chat[]>([]),
		[messages, set] = useState<Message[]>([]),
		[query, search] = useState(""),
		[notice, say] = useState(""),
		[text, edit] = useState(""),
		[busy, lock] = useState(false),
		[ready, done] = useState(false);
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
				.select("id,jid")
				.eq("tenant_id", tid)
				.order("updated_at", { ascending: false });
			if (!live) return;
			if (res.error) {
				say("No se pudo consultar la bandeja");
				return;
			}
			list(res.data);
			done(true);
			if (id) {
				const r = await client
					.from("messages")
					.select("id,source,body,status")
					.eq("tenant_id", tid)
					.eq("conversation_id", id)
					.order("created_at", { ascending: false })
					.limit(100);
				if (r.error) {
					say("No se pudo cargar el historial");
					return;
				}
				if (live) set(r.data.reverse());
			}
		};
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
		const timer = setInterval(read, 25000);
		return () => {
			live = false;
			clearInterval(timer);
			void client.removeChannel(room);
		};
	}, [tid, id]);
	async function reply() {
		if (!db || !id || busy) return;
		lock(true);
		nonce.current ||= crypto.randomUUID();
		try {
			const r = await db.rpc("dugo_reply", {
				company: tid,
				chat: id,
				content: text,
				nonce: nonce.current,
			});
			if (r.error) {
				say(r.error.message);
				return;
			}
			say("En cola. Verifica el estado en el historial.");
			edit("");
			nonce.current = "";
		} finally {
			lock(false);
		}
	}
	const current = chats.find((c) => c.id === id);
	return (
		<section>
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
					{chats
						.filter((c) => c.jid.includes(query))
						.map((c) => (
							<a
								key={c.id}
								className="box row"
								href={`${base}/app/conversations/${c.id}`}
							>
								{c.jid.split("@")[0]}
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
				{current && (
					<article className="box">
						<h2>{current.jid.split("@")[0]}</h2>
						<small>Atención humana · IA apagada</small>
						{messages.map((m) => (
							<div className="box" key={m.id}>
								<small>
									{m.source === "customer"
										? "Cliente"
										: m.source === "operator"
											? "Operador"
											: "Agente"}{" "}
									· {m.status}
								</small>
								<div>{m.body}</div>
							</div>
						))}
						<form
							onSubmit={(e) => {
								e.preventDefault();
								void reply();
							}}
						>
							<label>
								Responder
								<textarea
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
								Enviar mensaje
							</button>
						</form>
					</article>
				)}
			</div>
		</section>
	);
}
