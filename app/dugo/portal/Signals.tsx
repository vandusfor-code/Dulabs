import { Bell, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { base, type Company, db } from "./client";
import { useOffice } from "./Desktop";
import { Empty, Loading } from "./Kit";
import { remote, saveReceipts, useReceipts } from "./Receipts";
import { type Cue, preferences, SoundManager } from "./SoundManager";

type Item = {
	id: string;
	title: string;
	path: string;
	cue: Cue;
	time: number;
	read?: boolean;
};
export function OfficeSignals({
	company,
	panel,
}: {
	company: Company;
	panel: boolean;
}) {
	const [items, set] = useState<Item[]>([]),
		[toast, show] = useState<Item>(),
		[key, scope] = useState(""),
		[audio] = useState(() => new SoundManager()),
		[blocked, block] = useState(false),
		[enabled, toggle] = useState(false),
		[failed, fail] = useState(false);
	const notify = useOffice()?.notify;
	useEffect(() => {
		notify?.(items.filter((i) => !i.read).length);
	}, [items, notify]);
	const current = useRef<Item[]>([]),
		tid = company.tenant_id;
	useEffect(() => {
		const client = db;
		if (!client) return;
		let live = true;
		void client.auth.getSession().then(({ data }) => {
			if (!live || !data.session) return;
			const k = `dugo:office:${tid}:${data.session.user.id}:${company.role}`;
			scope(k);
			toggle(preferences(k).enabled);
			try {
				const records = JSON.parse(localStorage.getItem(`${k}:events`) || "[]");
				if (Array.isArray(records)) {
					current.current = records;
					set(records);
				}
			} catch {}
		});
		return () => {
			live = false;
			audio.dispose();
		};
	}, [audio, company.role, tid]);
	useEffect(() => {
		if (!toast) return;
		const id = setTimeout(() => show(undefined), 4000);
		return () => clearTimeout(id);
	}, [toast]);
	useEffect(() => {
		const client = db;
		if (!client || !key) return;
		let live = true,
			loading = false,
			again = false,
			prev = new Map<string, string>(),
			initialized = false;
		async function load() {
			if (!client || !live || document.hidden) return;
			if (loading) {
				again = true;
				return;
			}
			loading = true;
			try {
				const queries = [
					client
						.from("deliveries")
						.select("id,state,updated_at")
						.eq("tenant_id", tid)
						.order("updated_at", { ascending: false })
						.limit(50),
					client
						.from("conversations")
						.select("id,human,updated_at")
						.eq("tenant_id", tid)
						.order("updated_at", { ascending: false })
						.limit(50),
					client
						.from("messages")
						.select("id,source,created_at,conversation_id")
						.eq("tenant_id", tid)
						.eq("source", "customer")
						.order("created_at", { ascending: false })
						.limit(50),
					client
						.from("delivery_incidents")
						.select("id,delivery_id,reported_at")
						.eq("tenant_id", tid)
						.order("reported_at", { ascending: false })
						.limit(50),
				] as const;
				const [jobs, chats, msgs, inc] = await Promise.all(queries);
				const wa =
					company.role === "OPERATOR"
						? null
						: await client
								.from("whatsapp_sessions")
								.select("state,lease_until")
								.eq("tenant_id", tid)
								.maybeSingle();
				if (!live) return;
				fail([jobs, chats, msgs, inc].some((r) => !!r.error));
				const next = new Map(prev),
					added: Item[] = [];
				function observe(
					id: string,
					value: string,
					title: string,
					path: string,
					cue: Cue,
					time: string,
				) {
					const old = prev.get(id);
					next.set(id, value);
					if (initialized && old !== value && title)
						added.push({
							id: `${id}:${value}:${time}`,
							title,
							path,
							cue,
							time: Date.now(),
						});
				}
				for (const j of jobs.data || [])
					observe(
						`d${j.id}`,
						j.state,
						!prev.has(`d${j.id}`)
							? "Nuevo envío"
							: j.state === "IN_TRANSIT"
								? "En tránsito · recaudo pendiente"
								: j.state === "PENDING_ASSIGNMENT"
									? "Envío por reasignar"
									: "Estado del envío actualizado",
						`/app/deliveries/${j.id}`,
						"admin",
						j.updated_at,
					);
				for (const c of chats.data || [])
					observe(
						`c${c.id}`,
						String(c.human),
						!prev.has(`c${c.id}`)
							? "Nueva conversación"
							: c.human
								? "Se requiere atención humana"
								: "",
						`/app/conversations/${c.id}`,
						"message",
						c.updated_at,
					);
				for (const m of msgs.data || [])
					observe(
						`m${m.id}`,
						"in",
						"Mensaje de cliente",
						`/app/conversations/${m.conversation_id}`,
						"message",
						m.created_at,
					);
				for (const i of inc.data || [])
					observe(
						`i${i.id}`,
						"new",
						"Incidencia reportada",
						`/app/deliveries/${i.delivery_id}`,
						"incident",
						i.reported_at,
					);
				if (wa && !wa.error) {
					const connected =
						wa.data?.state === "CONNECTED" &&
						Date.parse(wa.data.lease_until) > Date.now();
					observe(
						"wa",
						String(connected),
						!connected ? "WhatsApp desconectado" : "",
						"/app/integrations/whatsapp",
						"cancel",
						String(wa.data?.lease_until),
					);
				}
				prev = next;
				initialized = true;
				const fresh = added.filter(
					(a) => !current.current.some((b) => a.id === b.id),
				);
				if (!fresh.length) return;
				current.current = [...fresh, ...current.current].slice(0, 100);
				set(current.current);
				try {
					localStorage.setItem(
						`${key}:events`,
						JSON.stringify(current.current),
					);
				} catch {}
				const event = fresh.find((e) => e.cue === "incident") || fresh[0];
				show(event);
				if (
					(await audio.play(key, event.id, event.cue, preferences(key))) ===
					"blocked"
				)
					block(true);
			} finally {
				loading = false;
				if (again) {
					again = false;
					void load();
				}
			}
		}
		const channel = client.channel(`office-${tid}`);
		for (const table of [
			"deliveries",
			"messages",
			"conversations",
			"delivery_incidents",
			"whatsapp_sessions",
		])
			channel.on(
				"postgres_changes",
				{ schema: "public", table, event: "*", filter: `tenant_id=eq.${tid}` },
				() => void load(),
			);
		channel.subscribe();
		function assignmentError() {
			const event: Item = {
				id: crypto.randomUUID(),
				title: "No se pudo asignar el envío",
				time: Date.now(),
				cue: "incident",
				path: "/app/deliveries",
			};
			current.current = [event, ...current.current].slice(0, 100);
			set(current.current);
			show(event);
			void audio.play(key, event.id, event.cue, preferences(key));
			try {
				localStorage.setItem(key + ":events", JSON.stringify(current.current));
			} catch {}
		}
		window.addEventListener("dugo-assignment-error", assignmentError);
		const timer = setInterval(load, 30000);
		document.addEventListener("visibilitychange", load);
		void load();
		return () => {
			live = false;
			window.removeEventListener("dugo-assignment-error", assignmentError);
			clearInterval(timer);
			document.removeEventListener("visibilitychange", load);
			void client.removeChannel(channel);
		};
	}, [tid, key, audio, company.role]);
	const receipts = useReceipts(tid);
	function mark(id?: string) {
		void saveReceipts(
			tid,
			current.current.filter((i) => !id || i.id === id).map((i) => i.id),
		);
		current.current = current.current.map((i) =>
			!id || i.id === id ? { ...i, read: true } : i,
		);
		set(current.current);
		try {
			localStorage.setItem(`${key}:events`, JSON.stringify(current.current));
		} catch {}
	}
	async function sound(value: boolean) {
		if (!key) return;
		const pref = { ...preferences(key), enabled: value };
		localStorage.setItem(key, JSON.stringify(pref));
		toggle(value);
		if (value) {
			const ok = await audio.unlock();
			block(!ok);
			if (ok)
				await audio.play(
					key,
					crypto.randomUUID(),
					"admin",
					pref,
					Infinity,
					true,
				);
		} else {
			audio.stop();
			block(false);
		}
	}
	return (
		<>
			{toast && (
				<a
					className="signal"
					href={base + toast.path}
					onClick={() => mark(toast.id)}
				>
					<Bell />
					{toast.title}
				</a>
			)}
			{blocked && (
				<button
					className="signal"
					type="button"
					onClick={() => void sound(true)}
				>
					Habilitar audio
				</button>
			)}
			{panel && (
				<section className="slim">
					<h1>Notificaciones</h1>
					<div className="box">
						<button
							type="button"
							role="switch"
							aria-checked={enabled}
							onClick={() => void sound(!enabled)}
						>
							<Volume2 />
							{enabled ? "Silenciar sonidos" : "Activar y probar sonidos"}
						</button>
						<small>
							Historial de este navegador · Últimos 100 eventos con DuGo
							abierto.
						</small>
					</div>
					{failed && (
						<p role="alert">No se pudieron consultar todas las novedades.</p>
					)}
					{items.length ? (
						<>
							<button type="button" className="alt" onClick={() => mark()}>
								Marcar todo como leído
							</button>
							{items.map((i) => (
								<a
									key={i.id}
									className="entry"
									href={base + i.path}
									onClick={() => mark(i.id)}
								>
									<Bell />
									<span>
										{i.title}
										<small>
											{new Date(i.time).toLocaleString("es-CO")} ·{" "}
											{i.read || receipts.includes(i.id) ? "Leído" : "Nuevo"}
										</small>
									</span>
								</a>
							))}
						</>
					) : (
						<Empty title="Sin novedades en este dispositivo" />
					)}
				</section>
			)}
		</>
	);
}
export function Staff({ company }: { company?: Company | null }) {
	const [id, change] = useState(company?.tenant_id || ""),
		[rows, set] =
			useState<
				{
					metric: string;
					units: number;
					currency: string;
					estimated_cost: number | null;
				}[]
			>(),
		[error, warn] = useState("");
	const [directory, list] = useState<
		{
			company_id: string;
			company_name: string;
			members: number;
			orders: number;
			incidents: number;
			whatsapp: string;
			last_activity: string | null;
		}[]
	>([]);
	useEffect(() => {
		if (remote)
			void db?.rpc("dugo_control").then((r) => {
				if (!r.error && Array.isArray(r.data)) list(r.data);
			});
	}, []);
	const query = useCallback(async (value: string) => {
		if (!db || !value) return;
		warn("");
		set(undefined);
		const r = await db.rpc("dugo_usage", { company: value });
		if (r.error)
			warn(
				"Acceso denegado o consulta no disponible. Se requiere autorización interna de DuLabs.",
			);
		else set(r.data);
	}, []);
	useEffect(() => {
		if (company) void query(company.tenant_id);
	}, [company, query]);
	return (
		<section className="slim">
			<small>DuLabs · Personal autorizado</small>
			<h1>Consumo por empresa</h1>
			{directory.map((t) => (
				<article className="box" key={t.company_id}>
					<h2>{t.company_name}</h2>
					<p>
						{t.members} usuarios · {t.orders} envíos · {t.incidents} incidencias
					</p>
					<small>WhatsApp · {t.whatsapp}</small>
					{t.last_activity && (
						<small>
							Último envío actualizado el{" "}
							{new Date(t.last_activity).toLocaleDateString("es-CO")}
						</small>
					)}
					<button
						type="button"
						onClick={() => {
							change(t.company_id);
							void query(t.company_id);
						}}
					>
						Consultar esta empresa
					</button>
				</article>
			))}
			<form
				className="box"
				onSubmit={(e) => {
					e.preventDefault();
					void query(id);
				}}
			>
				<label>
					Identificador de empresa
					<input
						required
						value={id}
						onChange={(e) => {
							change(e.target.value);
							set(undefined);
						}}
					/>
				</label>
				<button type="submit">Consultar consumo</button>
			</form>
			{error ? (
				<p role="alert">{error}</p>
			) : rows ? (
				rows.length ? (
					rows.map((r) => (
						<article className="box" key={r.metric + r.currency}>
							<small>{r.metric === "delivery" ? "Domicilios" : r.metric}</small>
							<h2>{r.units} unidades</h2>
							{r.estimated_cost == null
								? "Costo sin determinar"
								: `${r.estimated_cost} ${r.currency}`}
						</article>
					))
				) : (
					<Empty title="Sin consumo registrado" />
				)
			) : company && id ? (
				<Loading />
			) : null}
		</section>
	);
}
