import { Incidents } from "./Incidents";
import { InstallApp } from "./InstallApp";
import { useEffect, useState } from "react";
import {
	Bike,
	CircleCheck,
	Clock3,
	DollarSign,
	Star,
	House,
	Users,
	UserRound,
	Layers3,
	MessageCircleMore,
	Package,
	Settings,
	LayoutGrid,
	Menu,
	Bell,
	ChevronDown,
	ChevronRight,
	Wallet,
	Crown,
	Bot,
	Plug,
	SlidersHorizontal,
	ClipboardList,
	Map as MapIcon,
	Send,
	UserPlus,
	PlusCircle,
	ArrowUpRight,
	History,
	Headset,
	ArrowLeft,
	Copy as CopyIcon,
	Check,
	Phone,
	MapPin,
	Navigation,
	BriefcaseBusiness,
	LogOut,
	Truck,
	Hand,
} from "lucide-react";
import { db, base, type Company } from "./client";
import type { Delivery, Driver } from "./Operations";
const app = `${base}/app`,
	ride = `${base}/courier`;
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
			<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
				<path d="M7 1h10l15 15-15 15H7l15-15Z" fill="#08b341" />
				<path d="M1 16l6-6 6 6-6 6Z" fill="#169144" />
				<path d="M0 16l4-4 4 4-4 4Z" fill="#63c681" />
			</svg>
			<span>
				DuGo<small>by DuLabs</small>
			</span>
		</a>
	);
}
function CompanyLink({ company, place }: { company: Company; place: string }) {
	return (
		<a className="picker" href={`${base}/companies`}>
			<i>
				<Bike size={20} />
			</i>
			<div>
				<strong>{company.tenants.name}</strong>
				<small>{place || "Cambiar empresa"}</small>
			</div>
			<ChevronDown size={19} />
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
	const rider = company.role === "COURIER";
	const items = rider
		? ["Inicio", "Servicios", "Mapa", "Perfil"]
		: ["Inicio", "Conversaciones", "Domicilios", "Domiciliarios", "Más"];
	const icons = rider
		? [House, BriefcaseBusiness, MapIcon, UserRound]
		: [House, MessageCircleMore, Bike, Users, Layers3];
	const links = rider
		? [ride, `${ride}/deliveries`, `${ride}/map`, `${ride}/profile`]
		: [
				app,
				`${app}/conversations`,
				`${app}/deliveries`,
				`${app}/couriers`,
				`${app}/more`,
			];
	const side = [
		["Inicio", ""],
		["Domicilios", "/deliveries"],
		["Conversaciones", "/conversations"],
		["Domiciliarios", "/couriers"],
		["Clientes", "/customers"],
		["Servicios", "/services"],
		["Tarifas", "/pricing"],
		["Pagos", "/payments"],
		["Reportes", "/reports"],
		["Agente IA", "/agent"],
		["Integraciones", "/integrations/whatsapp"],
		["Configuración", "/settings"],
	];
	return (
		<>
			{!rider && (
				<>
					<div className="mobtop">
						<div className="flexline">
							<a aria-label="Más opciones" href={`${app}/more`}>
								<Menu />
							</a>
							<Logo />
							<a
								className="push"
								aria-label="Domicilios"
								href={`${app}/deliveries`}
							>
								<Bell size={22} />
							</a>
							<a
								className="avatar"
								aria-label="Mi cuenta"
								href={`${base}/companies`}
							>
								{initials(name)}
							</a>
						</div>
						<CompanyLink company={company} place={place} />
					</div>
					<aside className="rail">
						<Logo />
						<CompanyLink company={company} place={place} />
						{side.map(([label, target], i) => {
							const Icon = [
								House,
								Truck,
								MessageCircleMore,
								UserRound,
								Users,
								LayoutGrid,
								SlidersHorizontal,
								Wallet,
								ClipboardList,
								Bot,
								Plug,
								Settings,
							][i];
							return (
								<a
									key={label}
									href={app + target}
									aria-current={path === app + target ? "page" : undefined}
								>
									<Icon size={18} />
									{label}
								</a>
							);
						})}
						<div className="foot">
							<Crown size={17} /> Piloto privado
							<button
								type="button"
								aria-label="Salir"
								onClick={() => void db?.auth.signOut({ scope: "local" })}
							>
								<LogOut size={17} />
							</button>
						</div>
					</aside>
				</>
			)}
			<nav className="dock">
				{items.map((label, i) => {
					const Icon = icons[i];
					return (
						<a
							href={links[i]}
							key={label}
							aria-current={
								path === links[i] || (i === 0 && rider && path === app)
									? "page"
									: undefined
							}
						>
							<Icon size={22} />
							{label}
						</a>
					);
				})}
			</nav>
		</>
	);
}
function MapEmpty({ dark = false }: { dark?: boolean }) {
	return (
		<div className={`mapEmpty${dark ? " night" : ""}`}>
			<MapIcon size={28} />
			<span>Mapa pendiente de configuración</span>
			<small>Sin ubicación en tiempo real</small>
		</div>
	);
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
				updated_at: string;
				messages: { body: string }[];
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
				.select("id,jid,updated_at,messages(body)")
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
	const metrics = [
		today.length,
		complete.length,
		active.length,
		cash(value),
		"—",
	];
	return (
		<div className="dashboard">
			<div className="hello flexline">
				<div>
					<h1>
						Hola, {name.split(" ")[0]}{" "}
						<Hand size={21} color="#bd861e" fill="#ffce55" />
					</h1>
					<small>
						Así va tu operación hoy,{" "}
						{new Date(now).toLocaleDateString("es-CO", {
							day: "numeric",
							month: "long",
							year: "numeric",
							timeZone: "America/Bogota",
						})}
						.
					</small>
				</div>
				<div className="desk flexline push">
					<a href={`${app}/integrations/whatsapp`}>
						<MessageCircleMore size={18} />
						WhatsApp · {wa}
					</a>
					<a href={`${app}/agent`}>
						<Bot size={18} />
						Agente IA · Inactivo
					</a>
					<a aria-label="Pendientes" href={`${app}/deliveries`}>
						<Bell size={21} />
					</a>
					<a className="avatar" href={`${base}/companies`}>
						{initials(name)}
					</a>
				</div>
			</div>
			<div className="kpis">
				{[
					"Domicilios hoy",
					"Completados",
					"En curso",
					"Valor bruto del día",
					"Calificación",
				].map((label, i) => {
					const Icon = [Truck, CircleCheck, Clock3, DollarSign, Star][i];
					return (
						<div key={label} className="panel stat">
							<i>
								<Icon size={21} />
							</i>
							<div>
								{label}
								<b>{metrics[i]}</b>
								<small>
									{
										[
											"Solicitudes",
											"Entregados hoy",
											"Sin finalizar",
											"Entregas · COP",
											"Sin reseñas",
										][i]
									}
								</small>
							</div>
						</div>
					);
				})}
			</div>
			<div className="columns">
				<div>
					<article className="panel">
						<div className="panelTitle">
							Operación en tiempo real
							{live && <span className="badge DELIVERED">● En vivo</span>}
							<a
								aria-label="Ver equipo"
								className="push"
								href={`${app}/couriers`}
							>
								<ChevronRight size={18} />
							</a>
						</div>
						<div className="maprow">
							<MapEmpty />
							<div className="desk counts">
								<strong>Domiciliarios ({team.length})</strong>
								{["Disponibles", "En servicio", "No disponible"].map((l, i) => (
									<div className="flexline" key={l}>
										<i />
										{l}
										<b className="push">
											{
												[
													available,
													assigned.size,
													team.length - available - assigned.size,
												][i]
											}
										</b>
									</div>
								))}
								<a className="btn" href={`${app}/deliveries`}>
									<Send size={16} />
									Asignación rápida
								</a>
							</div>
						</div>
					</article>
					<article className="panel recent">
						<div className="panelTitle">
							Domicilios recientes
							<div className="tabs desk">
								{["Todos", "En curso", "Asignados", "Completados"].map(
									(s, i) => (
										<button
											type="button"
											key={s}
											aria-pressed={tab === i}
											onClick={() => filter(i)}
										>
											{s}
											{i ? ` (${filters[i].length})` : ""}
										</button>
									),
								)}
							</div>
							<a className="push" href={`${app}/deliveries`}>
								Ver todos
							</a>
						</div>
						<div className="line desk">
							<span># Servicio</span>
							<span>Cliente</span>
							<span>Servicio</span>
							<span>Origen → Destino</span>
							<span>Estado</span>
							<span>Valor</span>
							<span>Abrir</span>
						</div>
						{filters[tab].slice(0, 5).map((j) => (
							<a
								key={j.id}
								className="line entry"
								href={`${app}/deliveries/${j.id}`}
							>
								<i className="mobile">
									<Package size={18} />
								</i>
								<div>
									<strong>DG-{j.code}</strong>
									<small className="mobile">{j.service}</small>
								</div>
								<span className="desk">
									<i>{initials(j.customers?.name || "")}</i>
									{j.customers?.name}
								</span>
								<span className="desk">
									<Package size={15} />
									{j.service}
								</span>
								<span className="desk">
									{j.origin} → {j.destination}
								</span>
								<Badge s={j.state} />
								<strong>{cash(j.price)}</strong>
								<ChevronRight size={15} />
							</a>
						))}
						{!filters[tab].length && <p>No hay domicilios en esta vista.</p>}
					</article>
					<a className="mobile btn green" href={`${app}/deliveries/new`}>
						<PlusCircle size={20} />
						Crear domicilio
					</a>
				</div>
				<div className="desk">
					<article className="panel">
						<div className="panelTitle">
							<MessageCircleMore size={21} color="var(--green)" />
							Conversaciones recientes
						</div>
						{chats.length ? (
							chats.map((c) => (
								<a
									key={c.id}
									className="chatRow"
									href={`${app}/conversations/${c.id}`}
								>
									<strong>{c.jid.split("@")[0]}</strong>
									<small>{c.messages[0]?.body}</small>
								</a>
							))
						) : (
							<div className="empty">
								<MessageCircleMore size={27} />
								Aún no hay mensajes
							</div>
						)}
						<a className="btn alt" href={`${app}/conversations`}>
							Abrir bandeja de conversaciones <ArrowUpRight size={16} />
						</a>
					</article>
					<article className="panel">
						<div className="panelTitle">Accesos rápidos</div>
						<div className="quick">
							{[
								"Crear domicilio",
								"Registrar domiciliario",
								"Configurar tarifas",
								"Servicios",
							].map((label, i) => {
								const Icon = [PlusCircle, UserPlus, SlidersHorizontal, Package][
									i
								];
								return (
									<a
										href={
											app +
											["/deliveries/new", "/couriers", "/pricing", "/services"][
												i
											]
										}
										key={label}
									>
										<Icon size={20} />
										{label}
									</a>
								);
							})}
						</div>
					</article>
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
function Copy({ value }: { value: string }) {
	const [done, set] = useState(false);
	return (
		<button
			type="button"
			aria-label="Copiar dirección"
			onClick={() =>
				navigator.clipboard
					.writeText(value)
					.then(() => set(true))
					.catch(() => prompt("Copia la dirección", value))
			}
		>
			{done ? <Check size={16} /> : <CopyIcon size={16} />}
		</button>
	);
}
function Stops({
	job,
	copy = false,
}: {
	job: { origin: string; destination: string };
	copy?: boolean;
}) {
	return (
		<div className="stops">
			{[job.origin, job.destination].map((v, i) => (
				<div className="flexline" key={i ? "end" : "start"}>
					<MapPin
						fill={i ? "currentColor" : "var(--green)"}
						color={i ? "currentColor" : "var(--green)"}
						size={16}
					/>
					<div>
						{copy && <small>{i ? "Entregar en" : "Recoger en"}</small>}
						{v}
					</div>
					{copy && <Copy value={v} />}
				</div>
			))}
		</div>
	);
}
type Action = (target: string, j: Delivery) => void;
export function Rider({
	stats,
	path,
	move,
	toggle,
	busy,
}: {
	stats: Stats;
	path: string;
	move: Action;
	toggle: () => void;
	busy: boolean;
}) {
	const { jobs, active, team, complete, value, now } = stats,
		me = team[0];
	const [tab, choose] = useState(0),
		[sort, reverse] = useState(false);
	const requests = active.filter(
		(j) => j.state === "ASSIGNED" && Date.parse(j.offer_until) > now,
	);
	const ongoing = active.filter((j) => j.state !== "ASSIGNED");
	const list = tab ? ongoing : requests;
	if (!me) return <p>No hay perfil disponible.</p>;
	if (path.endsWith("/deliveries"))
		return (
			<div className="riderList">
				<div className="flexline">
					<h1>Servicios</h1>
					<button
						type="button"
						className="push flat"
						aria-label="Cambiar orden de solicitudes"
						onClick={() => reverse(!sort)}
					>
						<SlidersHorizontal size={22} />
					</button>
				</div>
				<div className="segments">
					{["Disponibles", "En curso"].map((s, i) => (
						<button
							key={s}
							aria-pressed={tab === i}
							type="button"
							onClick={() => choose(i)}
						>
							{s}
							<b>{i ? ongoing.length : requests.length}</b>
						</button>
					))}
				</div>
				{(sort ? [...list].reverse() : list).map((j) => (
					<article key={j.id} className="panel offer">
						<a href={`${ride}/deliveries/${j.id}`}>
							<div className="flexline">
								<BriefcaseBusiness size={21} />
								<strong>{j.service}</strong>
								<span className="badge push">
									{tab ? short(j.state) : "Nuevo"}
								</span>
							</div>
							<div className="pay">
								<b>{cash(j.earning)}</b>
								{j.distance !== null ? ` · ${j.distance / 1000} km` : ""}
								<small>Tu ganancia · Total {cash(j.price)}</small>
							</div>
							<Stops job={j} />
						</a>
						<div className="flexline">
							{tab ? (
								<a className="btn" href={`${ride}/deliveries/${j.id}`}>
									Ver servicio
								</a>
							) : (
								<>
									<button
										type="button"
										disabled={busy}
										onClick={() => move("ACCEPTED", j)}
									>
										Aceptar
									</button>
									<small>
										<Clock3 size={14} />{" "}
										{Math.max(
											0,
											Math.ceil((Date.parse(j.offer_until) - now) / 60000),
										)}{" "}
										min
									</small>
								</>
							)}
						</div>
					</article>
				))}
				{!list.length && (
					<div className="panel empty">No tienes servicios en esta vista.</div>
				)}
			</div>
		);
	if (path === `${ride}/map`)
		return (
			<>
				<h1>Mapa</h1>
				<MapEmpty />
				{ongoing.map((j) => (
					<a className="btn" key={j.id} href={`${ride}/deliveries/${j.id}`}>
						Abrir DG-{j.code}
					</a>
				))}
			</>
		);
	if (path === `${ride}/profile`)
		return (
			<>
				<h1>{me.name}</h1>
				<p>
					{me.vehicle} · {me.phone}
				</p>
				<a className="btn alt" href={`${base}/companies`}>
					Cambiar empresa
				</a>
				<InstallApp />
				<button
					type="button"
					onClick={() => void db?.auth.signOut({ scope: "local" })}
				>
					Salir
				</button>
			</>
		);
	if (path.endsWith("/history") || path.endsWith("/earnings"))
		return (
			<>
				<h1>
					{path.endsWith("/history") ? "Historial de servicios" : "Ganancias"}
				</h1>
				<p>Ganancia de hoy · {cash(value)}</p>
				{jobs
					.filter((j) => j.state === "DELIVERED")
					.map((j) => (
						<a
							key={j.id}
							href={`${ride}/deliveries/${j.id}`}
							className="box row"
						>
							DG-{j.code} · {cash(j.earning)}
							<small>Recaudo {cash(j.price)}</small>
						</a>
					))}
			</>
		);
	return (
		<div className="riderHome">
			<div className="riderHead">
				<div className="flexline">
					<em>DuGo</em>
					<a
						className="push"
						aria-label="Solicitudes"
						href={`${ride}/deliveries`}
					>
						<Bell size={21} />
					</a>
				</div>
				<span className="tag">Domiciliario</span>
				<a className="person flexline" href={`${ride}/profile`}>
					<span className="avatar">{initials(me.name)}</span>
					<div>
						<b>{me.name}</b>
						<small>{me.vehicle}</small>
					</div>
					<ChevronRight className="push" size={18} />
				</a>
			</div>
			<div className="panel duty flexline">
				<i className={me.available ? "on" : ""} />
				<div>
					<strong>{me.available ? "Disponible" : "No disponible"}</strong>
					<small>
						{me.available
							? "Recibe nuevas solicitudes"
							: "Activa para recibir solicitudes"}
					</small>
				</div>
				<button
					type="button"
					className="switch push"
					role="switch"
					aria-label="Disponibilidad"
					aria-checked={me.available}
					disabled={busy}
					onClick={toggle}
				>
					<span />
				</button>
			</div>
			<div className="panel today">
				<h2>Hoy</h2>
				<div className="triples">
					<div>
						<b>{complete.length}</b>Servicios
					</div>
					<div>
						<b>{cash(value)}</b>Ganancias
					</div>
					<div>
						<b>
							— <Star size={14} color="#e9a21e" />
						</b>
						Calificación
					</div>
				</div>
				{["Historial de servicios", "Ganancias", "Calificación", "Soporte"].map(
					(l, i) => {
						const Icon = [History, Wallet, Star, Headset][i];
						return i < 2 ? (
							<a
								className="flexline"
								key={l}
								href={ride + (i ? "/earnings" : "/history")}
							>
								<Icon size={19} />
								{l}
								<ChevronRight className="push" size={16} />
							</a>
						) : (
							<div className="flexline" key={l}>
								<Icon size={19} />
								{l}
								<small className="push">
									{i === 2 ? "Sin reseñas" : "Sin configurar"}
								</small>
							</div>
						);
					},
				)}
			</div>
			{active.length > 0 && (
				<a className="btn" href={`${ride}/deliveries`}>
					Mis servicios · {active.length}
				</a>
			)}
		</div>
	);
}
export function Active({
	company,
	j,
	move,
	busy,
	allowed,
}: {
	company: string;
	j: Delivery;
	move: Action;
	busy: boolean;
	allowed: string[];
}) {
	const main = allowed.find((t) =>
		[
			"ACCEPTED",
			"GOING_TO_PICKUP",
			"PICKED_UP",
			"IN_TRANSIT",
			"DELIVERED",
		].includes(t),
	);
	const titles: Record<string, string> = {
		ASSIGNED: "Solicitud de servicio",
		ACCEPTED: "Servicio aceptado",
		GOING_TO_PICKUP: "En camino a recoger",
		PICKED_UP: "Recogido",
		IN_TRANSIT: "En camino a entregar",
		DELIVERED: "Entregado",
		CANCELLED: "Cancelado",
		FAILED: "Entrega fallida",
	};
	const actions: Record<string, string> = {
		ACCEPTED: "Aceptar",
		GOING_TO_PICKUP: "Iniciar desplazamiento",
		PICKED_UP: "Confirmar recogida",
		IN_TRANSIT: "Iniciar entrega",
		DELIVERED: "Confirmar entrega y efectivo",
	};
	const index =
		j.state === "DELIVERED"
			? 3
			: ["PICKED_UP", "IN_TRANSIT"].includes(j.state)
				? 2
				: j.state === "GOING_TO_PICKUP"
					? 1
					: 0;
	return (
		<div className="activeJob">
			<div className="darkBar flexline">
				<a aria-label="Servicios" href={`${ride}/deliveries`}>
					<ArrowLeft size={19} />
				</a>
				<div>
					Servicio {index === 3 ? "finalizado" : "en curso"}
					<small>#DG-{j.code}</small>
				</div>
				<button type="button" disabled title="Sin configurar">
					<Headset size={15} />
					Soporte
				</button>
			</div>
			<MapEmpty dark />
			<article className="sheet">
				<h1>{titles[j.state]}</h1>
				<small>
					{index === 3
						? "Servicio completado"
						: index === 2
							? "Dirígete al punto de entrega"
							: "Revisa el punto de recogida"}
				</small>
				<Steps index={index} />
				<div className="panel">
					<Stops job={j} copy />
				</div>
				<details>
					<summary>
						Ver detalles <ChevronDown size={17} />
					</summary>
					<p>
						{j.service} · {j.notes}
					</p>
					<p>
						Tu ganancia {cash(j.earning)} · Efectivo {cash(j.price)}
					</p>
				</details>
				{index < 3 && (
					<a
						className="flexline directions"
						href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(index === 2 ? j.destination : j.origin)}`}
						target="_blank"
						rel="noreferrer"
					>
						<Navigation size={17} />
						Abrir navegación
					</a>
				)}
				{main && (
					<button
						className="commit"
						type="button"
						disabled={busy}
						onClick={() => move(main, j)}
					>
						<ChevronRight />
						{actions[main]}
					</button>
				)}
				{allowed.includes("PENDING_ASSIGNMENT") && (
					<button
						className="flat"
						type="button"
						onClick={() => move("PENDING_ASSIGNMENT", j)}
					>
						Rechazar solicitud
					</button>
				)}
				<Incidents company={company} job={j} rider key={j.id} />
				{allowed.includes("FAILED") && (
					<button
						className="flat"
						type="button"
						disabled={busy}
						onClick={() => move("FAILED", j)}
					>
						Marcar entrega fallida
					</button>
				)}
			</article>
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
					<h1>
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
								(index === 3 ? "Entrega finalizada" : "Sin contacto")}
						</b>
						<small>Domiciliario</small>
					</div>
					<button className="alt push" type="button" disabled>
						<Phone size={14} />
						Llamar
					</button>
					<button className="alt" type="button" disabled>
						<MessageCircleMore size={14} />
						WhatsApp
					</button>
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
