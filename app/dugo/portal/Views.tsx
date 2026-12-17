import { digits, label } from "./Contact";
import {
	Bell,
	Bike,
	Check,
	ChevronDown,
	Copy as CopyIcon,
	Headset,
	House,
	LayoutGrid,
	MapPin,
	MessageCircleMore,
	Package,
	PlusCircle,
	Truck,
	UserRound,
	Users,
	Wallet,
} from "lucide-react";
import { useEffect, useState } from "react";
import { base, type Company, db } from "./client";
import { DesktopRail, useOffice } from "./Desktop";
import { Avatar, Brand, Empty, Metric, RouteHint } from "./Kit";
import type { Delivery, Driver } from "./Operations";
import { OfficeSignals } from "./Signals";

const app = `${base}/app`;
const cash = (n: number) => `$${n.toLocaleString("es-CO")}`;
const initials = (s: string) =>
	s
		.trim()
		.split(/\s+/)
		.map((x) => x[0])
		.slice(0, 2)
		.join("")
		.toUpperCase();
export function Logo() {
	return (
		<a href={base} className="mark">
			<Brand />
		</a>
	);
}
export function Shell({
	company,
	path,
	name,
	place,
}: {
	company: Company;
	path: string;
	name: string;
	place: string;
}) {
	const desk = useOffice();
	const links = [
		["", "Inicio", House],
		["/deliveries", "Envíos", Package],
		["/conversations", "Chats", MessageCircleMore],
		["/couriers", "Equipo", Bike],
		["/more", "Más", LayoutGrid],
		["/customers", "Clientes", Users],
		["/reports", "Caja diaria", Wallet],
		["/alerts", "Alertas", Bell],
	] as const;
	const nav = (mobile: boolean) =>
		links
			.filter(([url]) => company.role !== "OPERATOR" || url !== "/reports")
			.slice(0, mobile ? 5 : 8)
			.map(([url, label, Icon]) => (
				<a
					key={label}
					href={app + url}
					aria-current={
						path === `/app${url}` || (url && path.startsWith(`/app${url}/`))
							? "page"
							: undefined
					}
				>
					<Icon size={21} />
					{label}
				</a>
			));
	return (
		<>
			{desk ? (
				<DesktopRail name={name} company={company} path={path} place={place} />
			) : (
				<aside className="rail">
					<Logo />
					<small>Operación</small>
					{nav(false)}
					<a className="foot" href={`${app}/profile`}>
						<Avatar name={name} />
						Mi cuenta
					</a>
				</aside>
			)}
			<div className="mobtop">
				<Logo />
				<a className="picker" href={`${base}/companies`}>
					<div>
						<strong>{company.tenants.name}</strong>
						<small>{place || "Cambiar empresa"}</small>
					</div>
					<ChevronDown size={17} />
				</a>
				<a className="push" aria-label="Notificaciones" href={`${app}/alerts`}>
					<Bell />
				</a>
				<a href={`${app}/profile`}>
					<Avatar name={name} />
				</a>
			</div>
			<nav className="dock">{nav(true)}</nav>
			<OfficeSignals company={company} panel={path === "/app/alerts"} />
		</>
	);
}
function MapEmpty() {
	return <RouteHint />;
}
function short(s: string) {
	return (
		(
			{
				DELIVERED: "Completado",
				ASSIGNED: "Asignado",
				PENDING_ASSIGNMENT: "Por asignar",
				CANCELLED: "Cancelado",
				FAILED: "Entrega fallida",
			} as Record<string, string>
		)[s] || "En curso"
	);
}
function Badge({ s }: { s: string }) {
	return <span className={`badge ${s}`}>{short(s)}</span>;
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
export function Dashboard({
	stats,
	name,
	company,
	live,
}: {
	stats: Stats;
	name: string;
	company: Company;
	live: boolean;
}) {
	const { jobs, team, complete, active, today, value, now } = stats;
	const [tab, filter] = useState(0),
		[chats, set] = useState<
			{
				id: string;
				jid: string;
				phone?: string | null;
				updated_at: string;
				messages: { body: string; source: string }[];
			}[]
		>([]),
		[wa, status] = useState("Sin vincular");
	const id = company.tenant_id;
	useEffect(() => {
		if (!db) return;
		const client = db;
		const read = async () => {
			const r = await client
				.from("conversations")
				.select("id,jid,phone,updated_at,messages(body,source)")
				.eq("tenant_id", id)
				.order("updated_at", { ascending: false })
				.order("created_at", { referencedTable: "messages", ascending: false })
				.limit(1, { referencedTable: "messages" })
				.limit(5);
			if (r.data) set(r.data);
			const w = await client
				.from("whatsapp_sessions")
				.select("state,lease_until")
				.eq("tenant_id", id)
				.maybeSingle();
			if (!w.error)
				status(
					w.data?.state === "CONNECTED" &&
						Date.parse(w.data.lease_until) > Date.now()
						? "Conectado"
						: "Sin conexión",
				);
		};
		void read();
		const timer = setInterval(read, 30000);
		return () => clearInterval(timer);
	}, [id]);
	const assigned = new Set(active.map((j) => j.courier_id).filter(Boolean));
	const available = team.filter(
		(d) => d.available && !assigned.has(d.id),
	).length;
	const filters = [
		jobs,
		active,
		jobs.filter((j) => j.state === "ASSIGNED"),
		jobs.filter((j) => j.state === "DELIVERED"),
	];
	const pending = jobs.filter((j) => j.state === "PENDING_ASSIGNMENT").length;
	return (
		<div className="dashboard">
			<div className="summaryHero">
				<div className="row">
					<h1>Hola, {name.split(" ")[0]}</h1>
					<span className="badge">
						{live ? "En vivo" : "Consulta periódica"}
					</span>
				</div>
				<small>
					{new Date(now).toLocaleDateString("es-CO", {
						weekday: "long",
						day: "numeric",
						month: "long",
						timeZone: "America/Bogota",
					})}
				</small>
				<div className="balance">
					<span>Entregas de hoy · Valor bruto</span>
					<strong key={value}>{cash(value)}</strong>
					<small>
						{complete.length} completadas · {today.length} creadas hoy
					</small>
				</div>
				<a className="btn" href={`${app}/deliveries/new`}>
					<PlusCircle />
					Crear envío
				</a>
			</div>
			<div className="pulseRow">
				<Metric label="En curso" value={active.length} to="/app/deliveries" />
				<Metric label="Por asignar" value={pending} to="/app/deliveries" />
				<Metric label="Disponibles" value={available} to="/app/couriers" />
			</div>
			<div className="work">
				<article className="panel">
					<div className="row">
						<h2>Actividad reciente</h2>
						<a href={`${app}/deliveries`}>Ver todo ↗</a>
					</div>
					<div className="chips">
						{["Todos", "En curso", "Asignados", "Entregados"].map((s, i) => (
							<button
								type="button"
								key={s}
								aria-pressed={tab === i}
								onClick={() => filter(i)}
							>
								{s}
							</button>
						))}
					</div>
					{filters[tab].slice(0, 8).map((j) => (
						<a className="entry" href={`${app}/deliveries/${j.id}`} key={j.id}>
							<Package />
							<span>
								<b>
									{j.origin} → {j.destination}
								</b>
								<small>
									DG-{j.code} · {j.service}
								</small>
							</span>
							<Badge s={j.state} />
							<strong>{cash(j.price)}</strong>
						</a>
					))}
					{!filters[tab].length && <Empty title="Sin envíos en esta vista" />}
				</article>
				<div>
					<article className="panel">
						<h2>Conversaciones</h2>
						{chats.length > 0 && (
							<small>
								{
									chats.filter((c) => c.messages[0]?.source === "customer")
										.length
								}{" "}
								sin respuesta entre las {chats.length} más recientes
							</small>
						)}
						<small>WhatsApp · {wa}</small>
						{chats.map((c) => (
							<a
								className="flexline"
								key={c.id}
								href={`${app}/conversations/${c.id}`}
							>
								<Avatar name={digits(c).slice(-2) || "?"} />
								<span>
									{label(c)}
									<small>{c.messages[0]?.body.slice(0, 48)}</small>
								</span>
							</a>
						))}
						{!chats.length && <Empty title="Sin mensajes recientes" />}
						<a className="btn alt" href={`${app}/conversations`}>
							Abrir bandeja
						</a>
					</article>
					<MapEmpty />
				</div>
			</div>
		</div>
	);
}
function Steps({
	index,
	customer = false,
}: {
	index: number;
	customer?: boolean;
}) {
	return (
		<div className="steps">
			{(customer
				? ["Confirmado", "Asignado", "En camino", "Entregado"]
				: ["Asignado", "En recogida", "En entrega", "Finalizado"]
			).map((s, i) => (
				<div className={i <= index ? "reached" : ""} key={s}>
					<i>
						{i < index || index === 3 ? (
							<Check size={13} />
						) : i === index ? (
							<Bike size={17} />
						) : null}
					</i>
					{s}
				</div>
			))}
		</div>
	);
}
export function Customer({
	info,
}: {
	info: {
		state: string;
		origin: string;
		destination: string;
		code: number;
		updated: string;
		service: string;
		company: string;
		driver?: string;
		price: number;
		paid: boolean;
	};
}) {
	const index =
		info.state === "DELIVERED"
			? 3
			: ["GOING_TO_PICKUP", "PICKED_UP", "IN_TRANSIT"].includes(info.state)
				? 2
				: ["ASSIGNED", "ACCEPTED"].includes(info.state)
					? 1
					: 0;
	const stopped = ["CANCELLED", "FAILED"].includes(info.state);
	const [copied, set] = useState(false);
	return (
		<section className="customer">
			<div className="darkBar flexline">
				<Logo />
				<button
					type="button"
					className="push"
					onClick={() =>
						navigator.clipboard
							.writeText(`DG-${info.code}`)
							.then(() => set(true))
							.catch(() => prompt("Código", `DG-${info.code}`))
					}
				>
					{copied ? <Check size={17} /> : <CopyIcon size={17} />}DG-{info.code}
				</button>
			</div>
			<article className="sheet">
				<div className="flexline">
					<h1 aria-live="polite" key={info.state}>
						{stopped
							? short(info.state)
							: [
									"Solicitud confirmada",
									"Domiciliario asignado",
									"Tu domicilio está en camino",
									"Domicilio entregado",
								][index]}
					</h1>
					<span className={`badge push ${stopped ? "" : "DELIVERED"}`}>
						<Truck size={16} />
						{index === 2 ? "En curso" : short(info.state)}
					</span>
				</div>
				<small>
					{info.company} · Actualizado{" "}
					{new Date(info.updated).toLocaleTimeString("es-CO", {
						hour: "2-digit",
						minute: "2-digit",
					})}
				</small>
				{!stopped && <Steps index={index} customer />}
				<MapEmpty />
				<div className="person flexline">
					<span className="avatar">
						{info.driver ? initials(info.driver) : <UserRound size={21} />}
					</span>
					<div>
						<b>
							{info.driver ||
								(index === 3 ? "Entrega finalizada" : "Por asignar")}
						</b>
						<small>Domiciliario</small>
					</div>
				</div>
				<div className="panel">
					<h2>Detalles del servicio</h2>
					<div className="flexline">
						<Package size={19} />
						<strong>{info.service}</strong>
						<b className="push">{cash(info.price)}</b>
					</div>
					<div className="address">
						<i />
						Origen<span>{info.origin}</span>
					</div>
					<div className="address">
						<MapPin size={15} />
						Destino<span>{info.destination}</span>
					</div>
					<small>
						Efectivo ·{" "}
						{info.paid ? "Recaudado" : stopped ? "Sin recaudo" : "Pendiente"}
					</small>
				</div>
				<div className="panel flexline">
					<Headset size={24} />
					<div>
						<strong>¿Necesitas ayuda?</strong>
						<small>
							Responde al chat de la empresa que compartió el enlace.
						</small>
					</div>
				</div>
				{info.paid && (
					<button type="button" onClick={() => window.print()}>
						Imprimir comprobante
					</button>
				)}
			</article>
		</section>
	);
}
