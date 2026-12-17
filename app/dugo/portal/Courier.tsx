"use client";
import {
	ArrowLeft,
	ArrowRight,
	ArrowUpRight,
	Bell,
	ChartNoAxesColumn,
	Check,
	ChevronDown,
	ChevronRight,
	ChevronUp,
	Clock3,
	Copy,
	Hand,
	Headset,
	History,
	House,
	Map as MapIcon,
	MapPin,
	Motorbike,
	Navigation,
	Package,
	Route,
	UserRound,
	Volume2,
	VolumeX,
	Wallet,
	X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { base, type Company, db } from "./client";
import { GoogleRoute } from "./GoogleRoute";
import { Incidents } from "./Incidents";
import { InstallApp } from "./InstallApp";
import { Avatar, ask, Brand } from "./Kit";
import {
	type Alert,
	activity,
	changes,
	keyOf,
	pending,
	remaining,
	titles,
} from "./NotificationManager";
import type { Delivery, Driver } from "./Operations";
import { saveReceipts, useReceipts } from "./Receipts";
import { type Cue, type Pref, preferences, SoundManager } from "./SoundManager";
import "./rider-tokens.css";
import "./rider.css";

const home = "/courier",
	list = `${home}/deliveries`,
	profile = `${home}/profile`,
	alerts = `${home}/alerts`,
	map = `${home}/map`,
	earning = `${home}/earnings`;
const money = (n: number) => `$${n.toLocaleString("es-CO")}`;
const date = (t: number | string) =>
	new Date(t).toLocaleDateString("es-CO", { timeZone: "America/Bogota" });
const at = (j: Delivery) => `${list}/${j.id}`;
const nav = [
	{ to: home, icon: House, label: "Inicio" },
	{ to: list, icon: Motorbike, label: "Servicios" },
	{ to: map, icon: MapIcon, label: "Mapa" },
	{ to: profile, icon: UserRound, label: "Perfil" },
];
type Go = (path: string) => void;
type Move = (state: string) => void;
const actions: Record<string, [string, string, string]> = {
	ACCEPTED: ["GOING_TO_PICKUP", "Ir a recoger", "Iniciar desplazamiento"],
	GOING_TO_PICKUP: ["PICKED_UP", "Confirmar recogida", "Confirmar recogida"],
	PICKED_UP: ["IN_TRANSIT", "Iniciar entrega", "Iniciar entrega"],
	IN_TRANSIT: [
		"DELIVERED",
		"Confirmar entrega y recaudo",
		"Confirmar entrega y efectivo",
	],
};
function Top({
	title,
	back,
	side,
}: {
	title: string;
	back: () => void;
	side?: React.ReactNode;
}) {
	return (
		<div className="rTop">
			<button
				type="button"
				className="rIcon"
				aria-label="Volver"
				onClick={back}
			>
				<ArrowLeft />
			</button>
			<h1>{title}</h1>
			{side}
		</div>
	);
}
function distance(j: Delivery) {
	return j.distance == null
		? "Distancia pendiente"
		: `${(j.distance / 1000).toLocaleString("es-CO")} km`;
}
function countdown(j: Delivery, now: number) {
	return remaining(j.offer_until, now);
}
function JobRow({ j, go, now }: { j: Delivery; go: Go; now: number }) {
	return (
		<article className="offer">
			<a
				className="rFlex"
				href={base + at(j)}
				onClick={(e) => {
					e.preventDefault();
					go(at(j));
				}}
			>
				<span className="rIcon">
					<Package size={25} />
				</span>
				<div>
					<strong>
						{j.origin} → {j.destination}
					</strong>
					<small>
						{j.distance != null ? `${distance(j)} · ` : ""}
						{j.state === "ASSIGNED"
							? `Vence en ${countdown(j, now)}`
							: titles[j.state]}
					</small>
				</div>
				<b className="digits rPush">{money(j.earning)}</b>
			</a>
		</article>
	);
}
function MapPanel({ job }: { job: Delivery }) {
	const dest = ["PICKED_UP", "IN_TRANSIT", "DELIVERED"].includes(job.state)
		? job.destination
		: job.origin;
	return (
		<div className="rMap">
			<GoogleRoute origin={job.origin} destination={job.destination} />
			<div className="rCompass">
				<span>N</span>
				<Navigation size={31} fill="#101010" />
			</div>
			<div className="rMapLabel">
				<b>Ruta del servicio</b>
				<small>{distance(job)} · Sin hora estimada</small>
			</div>
			<a
				className="rDirections"
				target="_blank"
				rel="noreferrer"
				href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`}
			>
				<Navigation size={16} /> Abrir navegación <ArrowUpRight size={15} />
			</a>
		</div>
	);
}
function Offer({
	j,
	now,
	move,
	back,
	busy,
}: {
	j: Delivery;
	now: number;
	move: Move;
	back: () => void;
	busy: boolean;
}) {
	const enabled = pending(j, now);
	const fraction =
		Math.max(
			0,
			Math.min(
				1,
				(Date.parse(j.offer_until) - now) /
					Math.max(1, Date.parse(j.offer_until) - Date.parse(j.updated_at)),
			),
		) || 0;
	return (
		<div className="rOffer activeJob">
			<div className="rOfferHero">
				<div className="rFlex">
					<button
						type="button"
						className="rIcon"
						onClick={back}
						aria-label="Cerrar oferta"
					>
						<X />
					</button>
					<div className="rClock digits rPush" role="timer">
						<svg viewBox="0 0 36 36" width="34" height="34" aria-hidden="true">
							<circle
								cx="18"
								cy="18"
								r="15"
								stroke="#4b512f"
								strokeWidth="4"
								fill="none"
							/>
							<circle
								cx="18"
								cy="18"
								r="15"
								pathLength="100"
								stroke="currentColor"
								strokeWidth="4"
								fill="none"
								strokeDasharray={`${100 * fraction} 100`}
								transform="rotate(-90 18 18)"
							/>
						</svg>
						{countdown(j, now)}
					</div>
				</div>
				<h1>
					<Package size={20} />
					{enabled ? "Nuevo servicio" : "Oferta vencida"}
				</h1>
				<div className="rAmount digits">{money(j.earning)}</div>
				<p>Ganancia estimada</p>
			</div>
			<div className="rOfferBody">
				<div className="rJourney">
					<div>
						<i />
						<b>{j.origin}</b>
						<small>Punto de recogida</small>
					</div>
					<div>
						<MapPin size={21} fill="#101010" stroke="white" />
						<b>{j.destination}</b>
						<small>Destino</small>
					</div>
					<ArrowRight size={28} />
				</div>
				<MapPanel job={j} />
			</div>
			<div className="rOfferFoot">
				<div className="rKind rFlex">
					<Package />
					<b>Tipo de envío</b>
					<span className="rPush">{j.service}</span>
				</div>
				{j.notes && (
					<details>
						<summary>Instrucciones del servicio</summary>
						<p>{j.notes}</p>
					</details>
				)}
				{enabled ? (
					<>
						<button
							type="button"
							className="rButton"
							aria-label="Aceptar"
							disabled={busy}
							onClick={() => move("ACCEPTED")}
						>
							{busy ? "Procesando…" : "Aceptar servicio"}
						</button>
						<button
							type="button"
							className="rSoft"
							disabled={busy}
							onClick={() => move("PENDING_ASSIGNMENT")}
						>
							Rechazar
						</button>
					</>
				) : (
					<button type="button" className="rSoft" onClick={back}>
						Volver a servicios
					</button>
				)}
			</div>
		</div>
	);
}

function Active({
	j,
	company,
	move,
	back,
	busy,
}: {
	j: Delivery;
	company: string;
	move: Move;
	back: () => void;
	busy: boolean;
}) {
	const [snap, place] = useState(1),
		[shift, drag] = useState(0),
		[copied, copy] = useState("");
	const start = useRef(0),
		body = useRef<HTMLDivElement>(null);
	const action = actions[j.state],
		delivered = j.state === "DELIVERED",
		index = delivered
			? 3
			: j.state === "IN_TRANSIT"
				? 2
				: j.state === "PICKED_UP"
					? 1
					: 0;
	function open() {
		place(2);
		body.current?.scrollTo({ top: 0 });
	}
	function help() {
		place(2);
		requestAnimationFrame(() => {
			const log = body.current?.querySelector("details");
			if (log) {
				log.open = true;
				log.scrollIntoView({ block: "nearest" });
			}
		});
	}
	return (
		<div className="activeJob rActive">
			<Top
				title={action ? "Envío en curso" : titles[j.state]}
				back={back}
				side={
					<button
						className="rIcon"
						type="button"
						aria-label="Ayuda e incidencias"
						onClick={help}
					>
						<Headset />
					</button>
				}
			/>
			<MapPanel job={j} />
			<section
				className="rSheet"
				style={{
					height: ["25%", "61%", "88%"][snap],
					transform: `translateY(${shift}px)`,
					transition: shift ? "none" : undefined,
				}}
			>
				<button
					type="button"
					className="rGrip"
					aria-label={snap === 2 ? "Contraer panel" : "Expandir panel"}
					aria-expanded={snap === 2}
					onPointerDown={(e) => {
						start.current = e.clientY;
						e.currentTarget.setPointerCapture(e.pointerId);
					}}
					onPointerMove={(e) => {
						if (e.currentTarget.hasPointerCapture(e.pointerId))
							drag(Math.max(-120, Math.min(120, e.clientY - start.current)));
					}}
					onPointerCancel={() => drag(0)}
					onPointerUp={(e) => {
						const d = e.clientY - start.current;
						drag(0);
						if (Math.abs(d) > 25)
							place(Math.min(2, Math.max(0, snap - Math.sign(d))));
					}}
					onClick={(e) => {
						if (!e.detail || Math.abs(e.clientY - start.current) <= 5)
							place(snap === 2 ? 1 : 2);
					}}
				>
					<span />
				</button>
				<div className="rSheetScroll" ref={body}>
					<div className="rFlex">
						<div>
							<small>Servicio DG-{j.code}</small>
							<h1>{titles[j.state]}</h1>
						</div>
						<button
							type="button"
							aria-label="Mostrar detalles"
							className="rIcon rPush"
							onClick={() => (snap === 2 ? place(1) : open())}
						>
							{snap === 2 ? <ChevronDown /> : <ChevronUp />}
						</button>
					</div>
					{action || delivered ? (
						<div
							className="rSteps"
							role="status"
							aria-label="Progreso del envío"
						>
							{["Recogido", "En camino", "Entregado"].map((s, i) => (
								<div key={s} className={index > i ? "reached" : ""}>
									<span>
										{index > i ? (
											index === 2 && i === 1 ? (
												<i />
											) : (
												<Check size={19} />
											)
										) : null}
									</span>
									{s}
								</div>
							))}
						</div>
					) : null}
					<div className="rStops">
						{[j.origin, j.destination].map((s, i) => (
							<button
								type="button"
								key={i ? "to" : "from"}
								className="rFlex"
								aria-label={`Copiar ${i ? "destino" : "origen"}`}
								onClick={async () => {
									try {
										await navigator.clipboard.writeText(s);
										copy(s);
									} catch {
										copy("error");
									}
								}}
							>
								<span className="rIcon">{i ? <MapPin /> : <Package />}</span>
								<span>
									<b>
										{s}
										{(i ? delivered : index > 0) && <Check size={16} />}
									</b>
									<small>
										{copied === s
											? "Dirección copiada"
											: i
												? delivered
													? "Entrega realizada"
													: "Entrega pendiente"
												: index > 0
													? "Recogida realizada"
													: "Por recoger"}
									</small>
								</span>
								<Copy size={17} className="rPush" />
							</button>
						))}
					</div>
					{copied === "error" && (
						<p role="alert">No se pudo copiar la dirección.</p>
					)}
					<div className="rOptions">
						<a
							className="rSoft"
							href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(index > 0 ? j.destination : j.origin)}`}
							target="_blank"
							rel="noreferrer"
						>
							<Navigation size={20} />
							Navegar
						</a>
						<button type="button" className="rSoft" onClick={help}>
							<Headset size={20} />
							Soporte
						</button>
					</div>
					<div className="rInfo">
						<b>{j.service}</b>
						<small>
							{distance(j)} · Ganancia {money(j.earning)}
						</small>
						<p>
							{j.payments?.collected_at
								? "Efectivo registrado"
								: "Valor del servicio"}{" "}
							· {money(j.price)}
						</p>
						{j.notes && <p>{j.notes}</p>}
					</div>
					<Incidents company={company} job={j} rider key={j.id} />
					{j.state === "ACCEPTED" && (
						<button
							type="button"
							className="rSoft"
							onClick={() => move("PENDING_ASSIGNMENT")}
							disabled={busy}
						>
							Liberar asignación
						</button>
					)}
					{action && j.state !== "ACCEPTED" && (
						<button
							type="button"
							className="rFail"
							onClick={() => move("FAILED")}
							disabled={busy}
						>
							Marcar entrega fallida
						</button>
					)}
				</div>
				{action && (
					<div className="rPrimary">
						<button
							type="button"
							className="rButton"
							aria-label={action[2]}
							disabled={busy}
							onClick={() => move(action[0])}
						>
							{busy ? "Procesando…" : action[1]}
							<ArrowRight size={21} />
						</button>
					</div>
				)}
			</section>
		</div>
	);
}
function Hero({
	me,
	requests,
	ongoing,
	complete,
	value,
	go,
	toggle,
	busy,
	now,
	count,
	connected,
}: {
	me: Driver;
	requests: Delivery[];
	ongoing: Delivery[];
	complete: Delivery[];
	value: number;
	go: Go;
	toggle: () => void;
	busy: boolean;
	now: number;
	count: number;
	connected: boolean;
}) {
	return (
		<div className="riderHome">
			<div className="rHero">
				<div className="rFlex rBrand">
					<Brand />
					<button
						type="button"
						className="rBell rPush"
						aria-label={`Notificaciones, ${count} sin leer`}
						onClick={() => go(alerts)}
					>
						<Bell size={26} />
						{count > 0 && <i>{count > 9 ? "9+" : count}</i>}
					</button>
					<button
						type="button"
						aria-label="Mi perfil"
						onClick={() => go(profile)}
					>
						<Avatar name={me.name} />
					</button>
				</div>
				<h1>
					Hola, {me.name.trim().split(/\s+/)[0]}{" "}
					<Hand color="#ae7006" fill="#ffd044" size={26} />
				</h1>
				<p>
					{!connected
						? "Actualizando conexión…"
						: ongoing.length
							? "Tienes un envío en curso"
							: me.available
								? "Listo para hacer envíos"
								: "Actívate para recibir servicios"}
				</p>
				<button
					className="rDuty rFlex"
					type="button"
					role="switch"
					aria-checked={me.available}
					aria-label="Disponibilidad"
					disabled={busy || !connected}
					onClick={toggle}
				>
					<Motorbike size={32} />
					<span>
						<b>{me.available ? "Disponible" : "Fuera de servicio"}</b>
						<small>
							{busy
								? "Guardando…"
								: me.available
									? "Recibe nuevos servicios"
									: "Toca para conectarte"}
						</small>
					</span>
					<i className="rPush" />
				</button>
				<button
					className="rPay rFlex"
					type="button"
					onClick={() => go(earning)}
				>
					<span>
						Ganancias de hoy
						<strong className="digits" key={value}>
							{money(value)}
						</strong>
						<small>
							<ArrowUpRight size={18} /> Ver desglose de hoy
						</small>
					</span>
					<span className="rPush">
						<ChartNoAxesColumn size={29} />
					</span>
				</button>
			</div>
			<div className="rBelow">
				<div className="rFigures">
					{(
						[
							[Package, complete.length, "Entregados"],
							[Route, ongoing.length, "En curso"],
							[Clock3, requests.length, "Solicitudes"],
						] as const
					).map(([Icon, n, title]) => (
						<div key={String(title)}>
							<b>
								<Icon size={19} />
								{n}
							</b>
							{title}
						</div>
					))}
				</div>
				{ongoing.length > 0 ? (
					<button
						className="rBanner rFlex"
						type="button"
						onClick={() => go(at(ongoing[0]))}
					>
						<span className="rIcon">
							<Motorbike />
						</span>
						<span>
							<b>Continuar envío</b>
							<small>
								{titles[ongoing[0].state]} · DG-{ongoing[0].code}
							</small>
						</span>
						<ChevronRight className="rPush" />
					</button>
				) : (
					<button
						className="rBanner rFlex"
						type="button"
						onClick={() => go(profile)}
					>
						<span className="rIcon">
							<Volume2 />
						</span>
						<span>
							<b>Alertas de servicio</b>
							<small>Configura los sonidos y la vibración</small>
						</span>
						<ChevronRight className="rPush" />
					</button>
				)}
				<div className="rRowTitle rFlex">
					<h2>Nuevos servicios</h2>
					<b>{requests.length}</b>
				</div>
				{requests.map((j) => (
					<JobRow key={j.id} j={j} go={go} now={now} />
				))}
				{!requests.length && (
					<p className="rEmpty">
						{me.available
							? "Aquí aparecerán tus próximas solicitudes."
							: "Activa tu disponibilidad para recibir solicitudes."}
					</p>
				)}
			</div>
		</div>
	);
}
type Props = {
	company: Company;
	me: Driver;
	jobs: Delivery[];
	path: string;
	live: boolean;
	error: string;
	retry: () => void;
	run: (name: string, fields: object) => Promise<boolean>;
};
const normalize = (p: string) => (p.startsWith(home) ? p : home);
export default function Courier({
	company,
	me,
	jobs,
	path,
	live,
	error,
	retry,
	run,
}: Props) {
	useEffect(() => {
		if (!me.available) return;
		const pulse = () => {
			if (document.visibilityState === "visible" && navigator.onLine)
				void db
					?.rpc("dugo_presence", { company: company.tenant_id })
					.then(() => {});
		};
		pulse();
		const timer = setInterval(pulse, 40000);
		document.addEventListener("visibilitychange", pulse);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", pulse);
		};
	}, [company.tenant_id, me.available]);
	const receipts = useReceipts(company.tenant_id);
	const scope = `dugo:rider:${company.tenant_id}:${me.id}`;
	const [screen, screenTo] = useState(() => normalize(path)),
		[tab, choose] = useState(0),
		[busy, lock] = useState(false),
		[toast, tell] = useState(""),
		[online, network] = useState(true),
		[now, tick] = useState(Date.now),
		[pref, change] = useState<Pref>(() => preferences(scope)),
		[blocked, block] = useState(false),
		[read, mark] = useState<string[]>(() => {
			try {
				return JSON.parse(localStorage.getItem(`${scope}:read`) || "[]");
			} catch {
				return [];
			}
		}),
		[retired, withdraw] = useState<Alert[]>([]);
	const [sounds] = useState(() => new SoundManager()),
		previous = useRef<Delivery[] | null>(null),
		pane = useRef<HTMLDivElement>(null),
		positions = useRef(new Map<string, number>()),
		offset = useRef(0),
		guard = useRef(false);
	const go = useCallback(
		(path: string, replace = false) => {
			const dest = normalize(path);
			positions.current.set(screen, pane.current?.scrollTop ?? 0);
			if (replace) history.replaceState(null, "", base + dest);
			else if (screen !== dest) history.pushState(null, "", base + dest);
			screenTo(dest);
		},
		[screen],
	);
	useEffect(() => {
		const pop = () => screenTo(normalize(location.pathname.slice(base.length)));
		window.addEventListener("popstate", pop);
		return () => window.removeEventListener("popstate", pop);
	}, []);
	useEffect(() => {
		const id = requestAnimationFrame(() =>
			pane.current?.scrollTo(0, positions.current.get(screen) ?? 0),
		);
		return () => cancelAnimationFrame(id);
	}, [screen]);
	useEffect(() => {
		const ctrl = new AbortController();
		const t = Date.now();
		fetch(`${base}/time`, { cache: "no-store", signal: ctrl.signal })
			.then((r) => r.json())
			.then(({ utc }) => {
				if (Number.isFinite(utc))
					offset.current = utc - Math.round((t + Date.now()) / 2);
			})
			.catch(() => {});
		const pulse = () => {
			if (!document.hidden) tick(Date.now() + offset.current);
		};
		const status = () => {
			network(navigator.onLine);
			pulse();
		};
		const timer = setInterval(pulse, 1000);
		document.addEventListener("visibilitychange", pulse);
		window.addEventListener("online", status);
		window.addEventListener("offline", status);
		return () => {
			ctrl.abort();
			clearInterval(timer);
			document.removeEventListener("visibilitychange", pulse);
			window.removeEventListener("online", status);
			window.removeEventListener("offline", status);
			sounds.dispose();
		};
	}, [sounds]);
	useEffect(() => {
		if (!toast) return;
		const t = setTimeout(() => tell(""), 2700);
		return () => clearTimeout(t);
	}, [toast]);
	const play = useCallback(
		async (id: string, cue: Cue, expiry = Infinity) => {
			const result = await sounds.play(scope, id, cue, pref, expiry);
			if (result === "blocked") block(true);
		},
		[sounds, pref, scope],
	);
	useEffect(() => {
		const old = previous.current;
		previous.current = jobs;
		if (!old) return;
		for (const j of old)
			if (
				!jobs.some(
					(k) => k.id === j.id && pending(k, Date.now() + offset.current),
				)
			)
				sounds.stop(keyOf(j));
		const events = changes(old, jobs, Date.now() + offset.current);
		if (!events.length) return;
		const event = events[0];
		if (
			event.cue === "offer" ||
			event.cue === "cancel" ||
			event.cue === "incident"
		)
			queueMicrotask(() => tell(event.title));
		const gone = events.filter((e) => e.id.endsWith(":removed"));
		if (gone.length)
			queueMicrotask(() => withdraw((v) => [...gone, ...v].slice(0, 20)));
		void play(event.id, event.cue, event.until - offset.current);
	}, [jobs, sounds, play]);
	const offers = jobs.filter((j) => pending(j, now)),
		ongoing = jobs.filter((j) =>
			["ACCEPTED", "GOING_TO_PICKUP", "PICKED_UP", "IN_TRANSIT"].includes(
				j.state,
			),
		),
		delivered = jobs.filter((j) => j.state === "DELIVERED"),
		complete = delivered.filter((j) => date(j.updated_at) === date(now)),
		value = complete.reduce((a, j) => a + j.earning, 0);
	const feed = [...jobs.map((j) => activity(j, now)), ...retired]
		.filter((e) => e.at > now - 30 * 86400000)
		.sort((a, b) => b.at - a.at);
	const count = feed.filter(
		(e) => !(read.includes(e.id) || receipts.includes(e.id)),
	).length;
	const selected = jobs.find((j) => screen === at(j));
	const detail = screen.startsWith(`${list}/`);
	useEffect(() => {
		const timers = jobs
			.filter((j) => j.state === "ASSIGNED")
			.map((j) =>
				setTimeout(
					() => sounds.stop(keyOf(j)),
					Math.max(0, Date.parse(j.offer_until) - Date.now() - offset.current),
				),
			);
		return () => {
			for (const t of timers) clearTimeout(t);
		};
	}, [jobs, sounds]);
	function saveRead(ids: string[]) {
		void saveReceipts(company.tenant_id, ids);
		const saved = Array.from(new Set([...ids, ...read])).slice(0, 400);
		mark(saved);
		try {
			localStorage.setItem(`${scope}:read`, JSON.stringify(saved));
		} catch {}
	}
	async function settings(p: Pref, test = false, cue: Cue = "offer") {
		if (test || p.enabled) {
			const ready = await sounds.unlock();
			block(!ready);
			if (ready && test)
				await sounds.play(scope, crypto.randomUUID(), cue, p, Infinity, true);
		} else sounds.stop();
		change(p);
		try {
			localStorage.setItem(scope, JSON.stringify(p));
		} catch {}
	}
	async function perform(next?: string) {
		if (guard.current || !online) return;
		const j = selected;
		if (next && !j) return;
		if (next === "ACCEPTED" && j && !pending(j, Date.now() + offset.current))
			return;
		if (
			next === "DELIVERED" &&
			j &&
			!(await ask(
				`¿Entregaste el envío y recibiste ${money(j.price)} en efectivo? Se registrará el recaudo.`,
			))
		)
			return;
		if (
			next === "FAILED" &&
			!(await ask(
				"¿Finalizar como entrega fallida? Si necesitas reportar una incidencia sin terminar, pulsa Volver.",
			))
		)
			return;
		if (
			next === "PENDING_ASSIGNMENT" &&
			!(await ask("¿Liberar esta asignación?"))
		)
			return;
		guard.current = true;
		lock(true);
		try {
			const ok =
				next && j
					? await run("dugo_move", {
							job: j.id,
							previous: j.state,
							target: next,
							paid: next === "DELIVERED",
						})
					: await run("dugo_available", { on_duty: !me.available });
			if (ok) {
				if (!next) {
					void play(crypto.randomUUID(), "ok");
					tell(me.available ? "Fuera de servicio" : "Disponibilidad activada");
				} else if (next === "PENDING_ASSIGNMENT") go(home, true);
				else tell(titles[next]);
			}
		} finally {
			guard.current = false;
			lock(false);
		}
	}
	const back = () => go(home);
	const enabled = online && !error;
	const disabled = busy || !online || Boolean(error);
	const onProfile = screen === profile;
	const rows = (arr: Delivery[]) =>
		arr.length ? (
			arr.map((j) => <JobRow key={j.id} j={j} go={go} now={now} />)
		) : (
			<p className="rEmpty">No hay servicios en esta vista.</p>
		);
	function page() {
		if (detail) {
			if (!selected)
				return (
					<div className="rMain">
						<Top title="Servicio" back={back} />
						<p className="rEmpty">
							El servicio ya no está disponible para esta cuenta.
						</p>
					</div>
				);
			return selected.state === "ASSIGNED" ? (
				<Offer
					j={selected}
					now={now}
					move={perform}
					back={back}
					busy={disabled}
				/>
			) : (
				<Active
					j={selected}
					company={company.tenant_id}
					move={perform}
					back={back}
					busy={disabled}
				/>
			);
		}
		if (screen === list)
			return (
				<div className="rMain">
					<Top title="Servicios" back={back} />
					<div className="rOptions">
						{["Disponibles", "En curso"].map((s, i) => (
							<button
								type="button"
								className={tab === i ? "rButton" : "rSoft"}
								key={s}
								aria-pressed={tab === i}
								onClick={() => choose(i)}
							>
								{s} · {i ? ongoing.length : offers.length}
							</button>
						))}
					</div>
					{rows(tab ? ongoing : offers)}
				</div>
			);
		if (screen === map)
			return (
				<div className="rMain">
					<Top title="Mapa" back={back} />
					{ongoing.length ? (
						<>
							<MapPanel job={ongoing[0]} />
							{rows(ongoing)}
						</>
					) : (
						<p className="rEmpty">
							Sin trayectos activos. Puedes abrir la navegación desde cada
							envío.
						</p>
					)}
				</div>
			);
		if (screen === earning || screen.endsWith("/history"))
			return (
				<div className="rMain">
					<Top
						title={screen === earning ? "Ganancias" : "Historial"}
						back={back}
					/>
					<div className="rPanel">
						Ganancias de hoy<h1 className="digits">{money(value)}</h1>
						<small>
							Recaudado en efectivo ·{" "}
							{money(
								complete
									.filter((j) => j.payments?.collected_at)
									.reduce((v, j) => v + j.price, 0),
							)}
						</small>
					</div>
					{rows(delivered)}
				</div>
			);
		if (screen === alerts)
			return (
				<div className="rMain">
					<Top title="Notificaciones" back={back} />
					<button
						className="rSoft"
						disabled={!count}
						type="button"
						onClick={() => saveRead(feed.map((x) => x.id))}
					>
						Marcar todas como leídas
					</button>
					{["Nuevas", "Anteriores"].map((label, i) => {
						const subset = feed.filter(
							(e) =>
								(read.includes(e.id) || receipts.includes(e.id)) === Boolean(i),
						);
						return subset.length ? (
							<div key={label}>
								<h2>{label}</h2>
								{subset.map((e) => (
									<button
										type="button"
										className="rNotice rFlex"
										key={e.id}
										onClick={() => {
											saveRead([e.id]);
											go(e.path);
										}}
									>
										<span className={i ? "rIcon" : "rIcon fresh"}>
											<Bell size={19} />
										</span>
										<span>
											<b>{e.title}</b>
											<small>{e.body}</small>
											<small>
												{date(e.at) === date(now) ? "Hoy" : date(e.at)} ·{" "}
												{new Date(e.at).toLocaleTimeString("es-CO", {
													hour: "2-digit",
													minute: "2-digit",
												})}
											</small>
										</span>
										<ChevronRight className="rPush" />
									</button>
								))}
							</div>
						) : null;
					})}
					{!feed.length && (
						<p className="rEmpty">Sin novedades en los últimos 30 días.</p>
					)}
				</div>
			);
		if (onProfile)
			return (
				<div className="rMain">
					<Top title="Mi perfil" back={back} />
					<div className="rFlex">
						<Avatar name={me.name} />
						<span>
							<b>{me.name}</b>
							<small>
								{company.tenants.name} · {me.vehicle}
							</small>
						</span>
					</div>
					<div className="rPanel rMenu">
						<button type="button" onClick={() => go(earning)}>
							<Wallet />
							Ganancias y recaudos
						</button>
						<button type="button" onClick={() => go(`${home}/history`)}>
							<History />
							Historial de servicios
						</button>
						<button type="button" onClick={() => go(alerts)}>
							<Bell />
							Notificaciones · {count}
						</button>
					</div>
					<div className="rPanel rMenu">
						<h2>Sonidos y vibración</h2>
						<small>{live ? "En tiempo real" : "Actualización periódica"}</small>
						{(
							[
								["enabled", "Sonidos activados"],
								["offers", "Nuevas solicitudes"],
								["messages", "Mensajes"],
								["vibrate", "Vibración"],
							] as const
						).map(([k, text]) =>
							k !== "vibrate" || "vibrate" in navigator ? (
								<label key={k}>
									{text}
									<input
										type="checkbox"
										checked={pref[k]}
										onChange={(e) =>
											void settings({ ...pref, [k]: e.target.checked })
										}
									/>
								</label>
							) : null,
						)}
						<label>
							Volumen · {pref.volume}%
							<input
								type="range"
								min={0}
								max={100}
								value={pref.volume}
								onChange={(e) =>
									void settings({ ...pref, volume: Number(e.target.value) })
								}
							/>
						</label>
						<button
							className="rButton"
							type="button"
							onClick={() => void settings({ ...pref, enabled: true }, true)}
						>
							<Volume2 />
							Probar sonido
						</button>
						<small>
							Los sonidos funcionan dentro de DuGo. Las alertas con la
							aplicación cerrada no están activas.
						</small>
					</div>
					<InstallApp />
					<a className="rSoft" href={`${base}/companies`}>
						Cambiar empresa
					</a>
					<button
						className="rSoft"
						type="button"
						onClick={() => void db?.auth.signOut({ scope: "local" })}
					>
						Salir
					</button>
				</div>
			);
		return (
			<Hero
				me={me}
				requests={offers}
				ongoing={ongoing}
				complete={complete}
				value={value}
				go={go}
				toggle={() => void perform()}
				busy={disabled}
				now={now}
				count={count}
				connected={enabled}
			/>
		);
	}
	return (
		<main className="duRide">
			{error || !online ? (
				<div className="rToast" role="alert">
					{!online
						? "Sin conexión. La información puede haber cambiado."
						: error}
					<button type="button" onClick={retry}>
						Reintentar
					</button>
				</div>
			) : blocked ? (
				<div className="rToast">
					<VolumeX />
					El navegador pausó el audio.
					<button type="button" onClick={() => void settings(pref, true)}>
						Habilitar
					</button>
				</div>
			) : toast ? (
				<div role="status" className="rToast" key={toast}>
					<Check />
					{toast}
				</div>
			) : null}
			<div className="rPage" ref={pane} key={screen} data-detail={detail}>
				{page()}
			</div>
			{!detail && (
				<nav className="rDock" aria-label="Principal">
					{nav.map(({ to, icon: Icon, label }) => (
						<button
							type="button"
							key={to}
							onClick={() => go(to)}
							aria-current={screen === to ? "page" : undefined}
						>
							<span>
								<Icon size={23} />
							</span>
							{label}
						</button>
					))}
				</nav>
			)}
		</main>
	);
}
