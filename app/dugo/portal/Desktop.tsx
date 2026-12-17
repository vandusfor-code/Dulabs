import { digits, label } from "./Contact";
import {
	ArrowDownRight,
	ArrowRight,
	ArrowRightLeft,
	ArrowUpRight,
	Bell,
	Bike,
	Building2,
	ChartColumn,
	ChevronDown,
	ChevronRight,
	Clock3,
	House,
	LayoutGrid,
	LocateFixed,
	type LucideIcon,
	Maximize2,
	MessageCircleMore,
	Minus,
	Package,
	Play,
	Plus,
	Search,
	Settings,
	SquareCheck,
	Users,
	Wallet,
	X,
} from "lucide-react";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";
import { base, type Company, db } from "./client";
import { Brand } from "./Kit";
import type { Delivery, Driver } from "./Operations";
import { useReceipts } from "./Receipts";
import "./desktop.css";

const app = base + "/app";
const zone = "America/Bogota";
const day = (n: number) =>
	new Date(n).toLocaleDateString("sv-SE", { timeZone: zone });
const cash = (n: number) => "$" + n.toLocaleString("es-CO");
const code = (j: Delivery) => "DG-" + String(j.code).padStart(4, "0");
const detail = (j: Delivery) => app + "/deliveries/" + j.id;
const initials = (s: string) =>
	s
		.trim()
		.split(/\s+/)
		.slice(0, 2)
		.map((w) => w[0])
		.join("")
		.toUpperCase();
const clean = (s: string) =>
	s
		.toLowerCase()
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "");
const admin = (c: Company) => ["ADMIN", "OWNER"].includes(c.role);
type Thread = {
	id: string;
	jid: string;
	phone?: string | null;
	updated_at: string;
	messages: { body: string; source: string; created_at: string }[];
};
type DeskState = {
	threads: Thread[];
	ready: boolean;
	error: boolean;
	connected: boolean;
	unread: Record<string, number>;
	alerts: number;
	notify: (count: number) => void;
};
const Office = createContext<DeskState | null>(null);
export function useOffice() {
	return useContext(Office);
}
export function DesktopProvider({
	company,
	children,
}: {
	company: Company | null;
	children: ReactNode;
}) {
	const [wide, set] = useState(
		() =>
			typeof window !== "undefined" &&
			window.matchMedia("(min-width: 1000px)").matches,
	);
	useEffect(() => {
		const mq = window.matchMedia("(min-width: 1000px)");
		const change = () => set(mq.matches);
		change();
		mq.addEventListener("change", change);
		return () => mq.removeEventListener("change", change);
	}, []);
	return company ? (
		<Feed key={company.tenant_id} company={company} wide={wide}>
			{children}
		</Feed>
	) : (
		children
	);
}
function Feed({
	company,
	children,
	wide,
}: {
	company: Company;
	children: ReactNode;
	wide: boolean;
}) {
	const tid = company.tenant_id,
		seen = useReceipts(wide ? tid : "");
	const [alerts, notify] = useState(0),
		[threads, list] = useState<Thread[]>([]),
		[ready, done] = useState(false),
		[error, fail] = useState(false),
		[connected, status] = useState(false);
	useEffect(() => {
		const api = db;
		if (!api || !wide) return;
		let live = true,
			version = 0;
		const read = async () => {
			const v = ++version;
			const [chats, wa] = await Promise.all([
				api
					.from("conversations")
					.select("id,jid,phone,updated_at,messages(body,source,created_at)")
					.eq("tenant_id", tid)
					.order("updated_at", { ascending: false })
					.order("created_at", {
						referencedTable: "messages",
						ascending: false,
					})
					.limit(25, { referencedTable: "messages" }),
				api
					.from("whatsapp_sessions")
					.select("state,lease_until")
					.eq("tenant_id", tid)
					.maybeSingle(),
			]);
			if (!live || version !== v) return;
			list(chats.data ?? []);
			fail(!!chats.error);
			done(true);
			status(
				wa.data?.state === "CONNECTED" &&
					Date.parse(wa.data.lease_until) > Date.now(),
			);
		};
		void read();
		const sub = api
			.channel("desktop-" + tid)
			.on(
				"postgres_changes",
				{
					event: "*",
					schema: "public",
					table: "messages",
					filter: "tenant_id=eq." + tid,
				},
				read,
			)
			.subscribe();
		const id = setInterval(() => {
			if (!document.hidden) void read();
		}, 15000);
		return () => {
			live = false;
			clearInterval(id);
			void api.removeChannel(sub);
		};
	}, [tid, wide]);
	const unread: Record<string, number> = {};
	for (const c of threads) {
		for (const m of c.messages) {
			if (
				m.source !== "customer" ||
				seen.includes("chat:" + c.id + ":" + m.created_at)
			)
				break;
			unread[c.id] = (unread[c.id] || 0) + 1;
		}
	}
	return (
		<Office.Provider
			value={
				wide
					? { threads, ready, error, connected, unread, alerts, notify }
					: null
			}
		>
			{children}
		</Office.Provider>
	);
}
const navigation: [string, string, LucideIcon][] = [
	["", "Inicio", House],
	["/deliveries", "Envíos", Package],
	["/conversations", "Conversaciones", MessageCircleMore],
	["/couriers", "Domiciliarios", Bike],
	["/customers", "Clientes", Users],
	["/reports", "Caja y finanzas", Wallet],
	["/reports?view=resumen", "Reportes", ChartColumn],
	["/integrations/whatsapp", "Integraciones", LayoutGrid],
	["/more", "Configuración", Settings],
];
export function DesktopRail({
	company,
	name,
	place,
	path,
}: {
	company: Company;
	name: string;
	place: string;
	path: string;
}) {
	const feed = useOffice();
	const total = Object.values(feed?.unread ?? {}).reduce(
		(sum, n) => sum + n,
		0,
	);
	const current = path === "/app/reports" ? path + location.search : path;
	return (
		<aside className="deskRail">
			<a className="deskLogo" href={app}>
				<Brand />
			</a>
			<a
				title={company.tenants.name + " · " + place}
				className="deskCompany"
				href={base + "/companies"}
			>
				<Building2 />
				<span>
					{company.tenants.name}
					<small>{place || "Cambiar empresa"}</small>
				</span>
				<ChevronDown />
			</a>
			<nav>
				{navigation
					.filter(
						([url]) => admin(company) || !/^\/(reports|integrations)/.test(url),
					)
					.map(([url, label, Icon]) => (
						<a
							key={url}
							href={app + url}
							aria-current={
								current === "/app" + url ||
								(url && current.startsWith("/app" + url + "/"))
									? "page"
									: undefined
							}
						>
							<Icon />
							{label}
							{url === "/conversations" && total > 0 && (
								<em title={total + " mensajes sin leer"}>{total}</em>
							)}
						</a>
					))}
			</nav>
			<a className="deskUser" href={app + "/profile"}>
				<em>{initials(name)}</em>
				<span>
					{name}
					<small>
						{{
							OWNER: "Propietario",
							ADMIN: "Administrador",
							OPERATOR: "Operador",
						}[company.role] || company.role}
					</small>
				</span>
				<ChevronRight />
			</a>
		</aside>
	);
}
function Finder({ jobs, team }: { jobs: Delivery[]; team: Driver[] }) {
	const ref = useRef<HTMLInputElement>(null),
		[q, change] = useState(""),
		[term, search] = useState(""),
		[index, pick] = useState(0),
		[open, toggle] = useState(false);
	useEffect(() => {
		const key = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				ref.current?.focus();
				ref.current?.select();
			}
		};
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, []);
	useEffect(() => {
		const timer = setTimeout(() => {
			search(q);
			pick(0);
		}, 220);
		return () => clearTimeout(timer);
	}, [q]);
	const text = clean(term.trim());
	const matches = text
		? [
				...team
					.filter((d) => clean(d.name + " " + d.phone).includes(text))
					.map((d) => ({
						url: app + "/couriers?q=" + encodeURIComponent(d.name),
						label: d.name + " · Domiciliario",
					})),
				...jobs
					.filter((j) =>
						clean(
							[
								code(j),
								"DG-" + j.code,
								j.customers?.name,
								j.customers?.phone,
								j.origin,
								j.destination,
								team.find((d) => d.id === j.courier_id)?.name,
							].join(" "),
						).includes(text),
					)
					.map((j) => ({
						url: detail(j),
						label:
							code(j) +
							" · " +
							(j.customers?.name || j.origin) +
							" → " +
							j.destination,
					})),
			].slice(0, 9)
		: [];
	return (
		<form
			onSubmit={(e) => e.preventDefault()}
			className="deskFind"
			onBlur={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget)) toggle(false);
			}}
		>
			<Search />
			<input
				type="search"
				ref={ref}
				aria-label="Buscar envío, cliente o dirección"
				placeholder="Buscar envío, cliente o dirección..."
				value={q}
				onFocus={() => toggle(true)}
				onChange={(e) => {
					change(e.target.value);
					toggle(true);
				}}
				onKeyDown={(e) => {
					if (e.key === "Escape") {
						toggle(false);
						change("");
						return;
					}
					if (!matches.length || term !== q) return;
					if (e.key === "Enter" && open && matches[index])
						location.assign(matches[index].url);
					if (["ArrowDown", "ArrowUp"].includes(e.key)) {
						e.preventDefault();
						toggle(true);
						pick(
							(index + (e.key === "ArrowUp" ? -1 : 1) + matches.length) %
								matches.length,
						);
					}
				}}
			/>
			{!q && (
				<>
					<kbd>Ctrl</kbd>
					<kbd>K</kbd>
				</>
			)}
			{open && q.trim() && (
				<div className="deskResults">
					{term !== q
						? "Buscando…"
						: matches.length
							? matches.map((m, i) => (
									<a href={m.url} key={m.url + i} aria-current={index === i}>
										{m.label}
									</a>
								))
							: "Sin coincidencias"}
				</div>
			)}
		</form>
	);
}
function MapPanel({ location, jobs }: { location: string; jobs: Delivery[] }) {
	const [zoom, setZoom] = useState(13),
		[id, select] = useState(""),
		[revision, reset] = useState(0),
		[big, expand] = useState(false);
	const modal = useRef<HTMLDialogElement>(null);
	const key = process.env.NEXT_PUBLIC_DUGO_MAPS_EMBED?.trim(),
		job = jobs.find((j) => j.id === id);
	const query = new URLSearchParams({
		language: "es",
		region: "co",
		key: key || "",
		...(job
			? { origin: job.origin, destination: job.destination, mode: "driving" }
			: { q: location, zoom: String(zoom) }),
	});
	const map = (
		<div className="deskMap">
			{key && (job || location) ? (
				<iframe
					key={revision}
					title="Mapa de operación"
					referrerPolicy="strict-origin-when-cross-origin"
					src={
						"https://www.google.com/maps/embed/v1/" +
						(job ? "directions" : "place") +
						"?" +
						query
					}
				/>
			) : (
				<p>
					{!key
						? "Google Maps no está configurado"
						: "Configura la ciudad de operación"}
				</p>
			)}
			{key && location && (
				<div className="deskControls">
					{!job && (
						<>
							<button
								type="button"
								aria-label="Acercar"
								disabled={zoom >= 20}
								onClick={() => setZoom(zoom + 1)}
							>
								<Plus />
							</button>
							<button
								type="button"
								aria-label="Alejar"
								disabled={zoom <= 2}
								onClick={() => setZoom(zoom - 1)}
							>
								<Minus />
							</button>
						</>
					)}
					<button
						type="button"
						aria-label="Centrar en la ciudad"
						onClick={() => {
							select("");
							setZoom(13);
							reset(revision + 1);
						}}
					>
						<LocateFixed />
					</button>
				</div>
			)}
		</div>
	);
	const options = jobs.length > 0 && (
		<select
			aria-label="Ruta del envío"
			value={job?.id ?? ""}
			onChange={(e) => select(e.target.value)}
		>
			<option value="">Ciudad</option>
			{jobs.map((j) => (
				<option key={j.id} value={j.id}>
					{code(j)}
				</option>
			))}
		</select>
	);
	return (
		<article className="deskPanel deskGeo">
			<div className="deskHead">
				<div>
					<h2>Operación en tiempo real</h2>
					<small>Seguimiento de envíos y domiciliarios</small>
				</div>
				{options}
				<button
					type="button"
					className="deskExpand"
					aria-label="Ampliar mapa"
					onClick={() => {
						expand(true);
						modal.current?.showModal();
					}}
				>
					<Maximize2 />
				</button>
			</div>
			{!big && map}
			<dialog ref={modal} onClose={() => expand(false)}>
				<div className="deskHead">
					<h2>Operación · {location}</h2>
					{options}
					<button
						type="button"
						aria-label="Cerrar mapa"
						onClick={() => modal.current?.close()}
					>
						<X />
					</button>
				</div>
				{big && map}
			</dialog>
		</article>
	);
}

type Stats = {
	jobs: Delivery[];
	team: Driver[];
	complete: Delivery[];
	active: Delivery[];
	today: Delivery[];
	value: number;
	now: number;
};
function state(j: Delivery) {
	return (
		(
			{
				PENDING_ASSIGNMENT: "Por asignar",
				ASSIGNED: "Asignado",
				CANCELLED: "Cancelado",
				DELIVERED: "Entregado",
				FAILED: "Fallido",
			} as Record<string, string>
		)[j.state] || "En curso"
	);
}
function elapsed(now: number, t: string) {
	const mins = Math.max(0, Math.floor((now - Date.parse(t)) / 60000));
	return mins < 1
		? "Ahora"
		: mins < 60
			? mins + " min"
			: mins < 1440
				? Math.floor(mins / 60) + " h"
				: Math.floor(mins / 1440) + " d";
}
function Recent({ jobs }: { jobs: Delivery[] }) {
	const [tab, select] = useState(0);
	const tabs = ["Todos", "En curso", "Asignados", "Entregados", "Cancelados"];
	const rows = jobs
		.filter(
			(j) =>
				!tab ||
				state(j) ===
					["", "En curso", "Asignado", "Entregado", "Cancelado"][tab],
		)
		.slice(0, 3);
	return (
		<article className="deskPanel deskRecent">
			<div className="deskHead">
				<h2>Envíos recientes</h2>
				<a href={app + "/deliveries"}>
					Ver todos <ArrowRight />
				</a>
			</div>
			<div className="deskTabs">
				{tabs.map((t, i) => (
					<button
						key={t}
						type="button"
						aria-pressed={i === tab}
						onClick={() => select(i)}
					>
						{t}
					</button>
				))}
			</div>
			<table className="deskTable" aria-label="Envíos recientes">
				<thead>
					<tr className="deskColumns">
						{[
							"Código",
							"Cliente",
							"Origen",
							"",
							"Destino",
							"Estado",
							"Valor",
							"",
						].map((t, i) => (
							<th key={t + i}>{t}</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map((j) => (
						<tr key={j.id} className="deskRow">
							<td>
								<a href={detail(j)} aria-label={"Ver envío " + code(j)}>
									{code(j)}
								</a>
							</td>
							<td title={j.customers?.name}>{j.customers?.name || "—"}</td>
							<td title={j.origin}>{j.origin}</td>
							<td>
								<ArrowRight />
							</td>
							<td title={j.destination}>{j.destination}</td>
							<td>
								<small data-state={j.state}>{state(j)}</small>
							</td>
							<td>{cash(j.price)}</td>
							<td>
								<ChevronRight />
							</td>
						</tr>
					))}
					{!rows.length && (
						<tr>
							<td colSpan={8} className="deskEmpty">
								Sin envíos para este filtro
							</td>
						</tr>
					)}
				</tbody>
			</table>
		</article>
	);
}
function Trend({ jobs, now }: { jobs: Delivery[]; now: number }) {
	const points = Array.from({ length: 7 }, (_, i) => {
		const target = day(now - (6 - i) * 86400000);
		const entries = jobs.filter(
			(j) =>
				j.state === "DELIVERED" && day(Date.parse(j.updated_at)) === target,
		);
		return entries.reduce((v, j) => v + j.price, 0);
	});
	if (points.filter(Boolean).length < 2) return null;
	const route = points
		.map((n, i) => i * 20 + "," + (48 - (n * 44) / Math.max(...points)))
		.join(" ");
	return (
		<svg
			className="deskTrend"
			viewBox="0 0 120 52"
			preserveAspectRatio="none"
			aria-label="Entregas en pesos por día, últimos siete días"
			role="img"
		>
			<title>{points.map(cash).join(" · ")}</title>
			<polygon fill="#effbd3" points={"0,52 " + route + " 120,52"} />
			<polyline
				fill="none"
				stroke="#91da00"
				strokeWidth="1.25"
				points={route}
			/>
		</svg>
	);
}
export function DesktopHome({
	stats,
	name,
	company,
	city,
}: {
	stats: Stats;
	name: string;
	company: Company;
	city: string;
}) {
	const ctx = useOffice();
	const { jobs, team, complete, active, today, value, now } = stats;
	const date = day(now),
		yday = day(now - 86400000),
		tid = company.tenant_id;
	const [ledger, set] = useState<{
		day: string;
		cash: number;
		gross: number;
		prev: number;
	} | null>(null);
	const allowed = admin(company);
	useEffect(() => {
		if (!allowed || !db || !jobs) return;
		const api = db;
		let live = true;
		const fetchDay = (d: string) =>
			api.rpc("dugo_cash_summary", { company: tid, day_date: d });
		void Promise.all([fetchDay(date), fetchDay(yday)]).then(([cur, prev]) => {
			if (live)
				set(
					cur.error || !cur.data
						? null
						: {
								day: date,
								cash: cur.data.cash,
								gross: cur.data.gross,
								prev: prev.data?.gross || 0,
							},
				);
		});
		return () => {
			live = false;
		};
	}, [allowed, tid, date, yday, jobs]);
	if (!ctx) return null;
	const ledgerDay = ledger?.day === date ? ledger : null;
	const prev = ledgerDay?.prev ?? 0,
		gross = ledgerDay?.gross ?? value;
	const delta = prev ? Math.round((gross / prev - 1) * 100) : null;
	const available = team.filter(
		(d: Driver & { active?: boolean; last_seen_at?: string }) =>
			d.active &&
			d.available &&
			now - Date.parse(d.last_seen_at || "") < 90000 &&
			!active.some((j) => j.courier_id === d.id),
	);
	const moving = active.filter((j) => state(j) === "En curso");
	const pending = active.filter((j) => j.state === "PENDING_ASSIGNMENT");
	const kpis: [LucideIcon, string, string | number, string, string][] = [
		[
			Package,
			"Valor bruto (hoy)",
			cash(gross),
			delta === null
				? "Sin comparativo"
				: (delta > 0 ? "+" : "") + delta + "% vs. ayer",
			allowed ? "/reports" : "/deliveries",
		],
		[
			Play,
			"En curso",
			moving.length,
			"En movimiento ahora",
			"/deliveries?moving=1",
		],
		[
			Clock3,
			"Por asignar",
			pending.length,
			"Esperando domiciliario",
			"/deliveries?pending=1",
		],
		[
			Bike,
			"Disponibles",
			available.length,
			"Domiciliarios activos",
			"/couriers",
		],
	];
	const rows: [LucideIcon, string, string | number][] = [
		[Package, "Envíos creados", today.length],
		[SquareCheck, "Entregas completadas", complete.length],
		...(allowed
			? ([
					[
						Wallet,
						"Recaudo (efectivo)",
						ledgerDay ? cash(ledgerDay.cash) : "—",
					],
					[ArrowRightLeft, "Transferencias confirmadas", "—"],
				] as [LucideIcon, string, string][])
			: []),
	];
	return (
		<div className="deskHome dashboard">
			<div className="deskTop">
				<div>
					<h1>Hola, {name.split(" ")[0]}</h1>
					<small>
						{new Date(now).toLocaleDateString("es-CO", {
							weekday: "long",
							day: "numeric",
							month: "long",
							year: "numeric",
							timeZone: zone,
						})}
					</small>
				</div>
				<Finder jobs={jobs} team={team} />
				<a
					className="deskBell"
					aria-label={"Notificaciones, " + ctx.alerts + " sin leer"}
					href={app + "/alerts"}
				>
					<Bell />
					{ctx.alerts > 0 && <em>{ctx.alerts}</em>}
				</a>
				<a className="deskCreate" href={app + "/deliveries/new"}>
					<Plus />
					Crear envío
				</a>
			</div>
			<div className="deskMetrics">
				{kpis.map(([Icon, label, val, hint, url], i) => (
					<a key={label} className="deskPanel deskMetric" href={app + url}>
						<span>
							<Icon />
						</span>
						<div>
							{label}
							<strong>{val}</strong>
							<small>
								{i ? (
									<i className={i === 2 ? "yellow" : ""} />
								) : delta !== null ? (
									delta >= 0 ? (
										<ArrowUpRight />
									) : (
										<ArrowDownRight />
									)
								) : null}
								{hint}
							</small>
						</div>
						{!i && <Trend jobs={jobs} now={now} />}
					</a>
				))}
			</div>
			<div className="deskGrid">
				<MapPanel location={city} jobs={active} />
				<article className="deskPanel deskChats" data-ready={ctx.ready}>
					<div className="deskHead">
						<h2>Conversaciones</h2>
						<a href={app + "/conversations"}>
							Ver todo <ArrowRight />
						</a>
					</div>
					<small>
						WhatsApp · <i className={ctx.connected ? "" : "offline"} />
						{ctx.connected ? "Conectado" : "Sin conexión"}
						{!ctx.connected && allowed && (
							<a href={app + "/integrations/whatsapp"}>Vincular</a>
						)}
					</small>
					{!ctx.ready ? (
						<div className="deskSkeleton" />
					) : ctx.error ? (
						<p className="deskEmpty">No se pudo cargar la bandeja</p>
					) : !ctx.threads.length ? (
						<p className="deskEmpty">Sin conversaciones recientes</p>
					) : (
						ctx.threads.slice(0, 4).map((c) => {
							const phone = digits(c),
								last = c.messages[0];
							const contact =
								(phone &&
									jobs.find(
										(j) => j.customers?.phone.replace(/\D/g, "") === phone,
									)?.customers?.name) ||
								label(c);
							return (
								<a
									key={c.id}
									className="deskThread"
									href={app + "/conversations/" + c.id}
								>
									<em>{initials(contact)}</em>
									<div>
										<b>{contact}</b>
										<small>{last?.body || "Sin mensajes"}</small>
									</div>
									<div>
										<small>
											{elapsed(now, last?.created_at || c.updated_at)}
										</small>
										{ctx.unread[c.id] && <em>{ctx.unread[c.id]}</em>}
									</div>
								</a>
							);
						})
					)}
				</article>
				<Recent jobs={jobs} />
				<article className="deskPanel deskSummary">
					<div className="deskHead">
						<ChartColumn />
						<h2>Resumen del día</h2>
					</div>
					{rows.map(([Icon, title, val]) => (
						<div
							key={title}
							title={
								title.startsWith("Transfer")
									? "No hay un registro de transferencias verificadas disponible"
									: undefined
							}
						>
							<Icon />
							{title}
							<span>{val}</span>
						</div>
					))}
				</article>
			</div>
		</div>
	);
}
