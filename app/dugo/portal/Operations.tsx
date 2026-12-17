import { TrialRoute } from "./TrialRoute";
import "./trial.css";
import { DesktopHome, useOffice } from "./Desktop";
import { GoogleRoute } from "./GoogleRoute";
import { Avatar, ask, Loading, Wizard } from "./Kit";
import "./rider-tokens.css";
import { ArrowRight, Package } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { transitions } from "./engine";
import { CashReport } from "./CashReport";
import { base, type Company, db, go } from "./client";
import { Incidents } from "./Incidents";
import { type Settings, sim } from "./Setup";
import { Customer, Dashboard } from "./Views";

const Courier = dynamic(() => import("./Courier"), {
	loading: () => <p role="status">Preparando servicios…</p>,
});
export type Driver = {
	id: string;
	name: string;
	available: boolean;
	vehicle: string;
	phone: string;
};
export type Delivery = {
	id: string;
	code: number;
	origin: string;
	destination: string;
	price: number;
	earning: number;
	notes: string;
	service: string;
	state: keyof typeof transitions;
	created_at: string;
	updated_at: string;
	courier_id: string;
	offer_until: string;
	distance: number;
	customers?: { name: string; phone: string };
	payments: { collected_at: string | null };
	delivery_links?: { token: string };
	delivery_events?: { at: string; state: string }[];
};
const labels: Record<string, string> = {
	PENDING_ASSIGNMENT: "Por asignar",
	ASSIGNED: "Asignado",
	ACCEPTED: "Aceptado",
	GOING_TO_PICKUP: "En camino a recoger",
	PICKED_UP: "Recogido",
	IN_TRANSIT: "En camino a entregar",
	DELIVERED: "Entregado",
	FAILED: "Entrega fallida",
	CANCELLED: "Cancelado",
};
const action: Record<string, string> = {
	ACCEPTED: "Aceptar",
	PENDING_ASSIGNMENT: "Liberar asignación",
	GOING_TO_PICKUP: "Iniciar desplazamiento",
	PICKED_UP: "Confirmar recogida",
	IN_TRANSIT: "Iniciar entrega",
	DELIVERED: "Confirmar entrega y efectivo",
	FAILED: "Marcar entrega fallida y terminar el servicio",
	CANCELLED: "Cancelar domicilio",
};
const money = (v: number) =>
	new Intl.NumberFormat("es-CO", {
		style: "currency",
		currency: "COP",
		maximumFractionDigits: 0,
	}).format(v);
export function Tracking({ token }: { token: string }) {
	const [info, set] = useState<
			| (Delivery & {
					company: string;
					driver: string;
					paid: boolean;
					updated: string;
			  })
			| null
		>(),
		[err, say] = useState("");
	useEffect(() => {
		const client = db;
		if (!client) return;
		const read = async () => {
			const r = await client.rpc("dugo_track", { secret: token });
			if (r.error || !r.data) {
				set(null);
				say("El enlace no es válido o ya venció.");
			} else {
				set(r.data);
				say("");
			}
		};
		void read();
		const id = setInterval(read, 20000);
		return () => clearInterval(id);
	}, [token]);
	if (!info)
		return (
			<section className="slim">
				<h1>Seguimiento</h1>
				{err || "Consultando…"}
			</section>
		);
	return <Customer info={info} />;
}
export function Operations({
	company,
	row,
	path,
	name,
}: {
	name: string;
	company: Company;
	row: Settings | null;
	path: string;
}) {
	const office = useOffice();
	const [live, connected] = useState(false),
		[jobs, set] = useState<Delivery[]>([]),
		[team, drivers] = useState<Driver[]>([]),
		[ready, done] = useState(false),
		[notice, say] = useState(""),
		[busy, lock] = useState(false),
		[query, search] = useState(() =>
			office ? new URLSearchParams(location.search).get("q") || "" : "",
		),
		[filter, select] = useState(() =>
			office && new URLSearchParams(location.search).has("moving")
				? "moving"
				: office && new URLSearchParams(location.search).has("pending")
					? "PENDING_ASSIGNMENT"
					: "",
		),
		[km, meters] = useState(""),
		[confirmed, confirmPrice] = useState(false),
		[price, amount] = useState("");
	const [now, tick] = useState(() => Date.now());
	const request = useRef(""),
		tid = company.tenant_id,
		courier = company.role === "COURIER";
	const refreshNow = useRef<() => Promise<void>>(async () => {});
	const root = courier ? "/courier" : "/app";
	useEffect(() => {
		const client = db;
		if (!client) return;
		let live = true,
			version = 0;
		async function refresh() {
			if (!client) return;
			const v = ++version;
			const [a, b] = await Promise.all([
				client
					.from("deliveries")
					.select(
						courier
							? "*,payments(collected_at)"
							: "*,payments(collected_at),customers(name,phone),delivery_links(token),delivery_events(at,state)",
					)
					.eq("tenant_id", tid)
					.order("created_at", { ascending: false }),
				client.from("couriers").select("*").eq("tenant_id", tid),
			]);
			if (!live || v !== version) return;
			if (a.error || b.error) {
				say("No se pudo consultar la operación. Recarga el panel.");
				return;
			}
			if (courier)
				say((old) => (old.startsWith("No se pudo consultar") ? "" : old));
			tick(Date.now());
			set(a.data as unknown as Delivery[]);
			drivers(b.data);
			done(true);
		}
		refreshNow.current = refresh;
		void refresh();
		const channel = client
			.channel(`panel-${tid}`)
			.on(
				"postgres_changes",
				{
					event: "*",
					schema: "public",
					table: "deliveries",
					filter: `tenant_id=eq.${tid}`,
				},
				refresh,
			)
			.on(
				"postgres_changes",
				{
					event: "*",
					schema: "public",
					table: "couriers",
					filter: `tenant_id=eq.${tid}`,
				},
				refresh,
			)
			.subscribe((state) => connected(state === "SUBSCRIBED"));
		const visible = () => {
			if (!document.hidden) void refresh();
		};
		document.addEventListener("visibilitychange", visible);
		const id = setInterval(visible, courier ? 10000 : 30000);
		return () => {
			live = false;
			document.removeEventListener("visibilitychange", visible);
			clearInterval(id);
			void client.removeChannel(channel);
		};
	}, [tid, courier]);
	async function run(name: string, fields: object, next = "") {
		if (!db || busy) return false;
		lock(true);
		say("");
		try {
			const r = await db.rpc(name, { company: tid, ...fields });
			if (r.error) {
				if (
					name === "dugo_offer_available" ||
					("target" in fields && fields.target === "ASSIGNED")
				)
					window.dispatchEvent(new Event("dugo-assignment-error"));
				say(
					courier
						? "No se pudo guardar el cambio. Actualiza el servicio."
						: r.error.code === "23505"
							? "Ya existe ese registro o membresía."
							: r.error.message,
				);
				return false;
			}
			if (name === "dugo_offer_available" && !r.data) {
				say("No hay un domiciliario disponible con actividad reciente.");
				await refreshNow.current();
				return false;
			}
			if (courier) {
				await refreshNow.current();
				return true;
			}
			go(next === "detail" ? `/app/deliveries/${r.data}` : next);
			return true;
		} catch {
			say(
				"No se pudo verificar el resultado. Recarga antes de volver a intentar.",
			);
			return false;
		} finally {
			lock(false);
		}
	}
	if (!ready && courier)
		return (
			<main className="duRide">
				{notice ? (
					<button type="button" onClick={() => void refreshNow.current()}>
						{notice} Reintentar
					</button>
				) : (
					<div role="status" aria-label="Cargando servicios">
						<div className="rLoad" />
						<div className="rLoad" />
					</div>
				)}
			</main>
		);
	if (!ready)
		return (
			<section aria-busy="true">
				{notice ? (
					<div role="alert">
						{notice}
						<button type="button" onClick={() => void refreshNow.current()}>
							Reintentar
						</button>
					</div>
				) : (
					<Loading />
				)}
			</section>
		);
	const settings = row?.settings || {},
		quote = sim(settings, km),
		my = team[0];
	const services = (settings.services || "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	const date = (d: string) =>
		new Date(d).toLocaleDateString("es-CO", { timeZone: "America/Bogota" });
	const day = date(new Date().toISOString()),
		today = jobs.filter((j) => date(j.created_at) === day),
		complete = jobs.filter(
			(j) => j.state === "DELIVERED" && date(j.updated_at) === day,
		);
	const active = jobs.filter(
			(j) => !["DELIVERED", "CANCELLED", "FAILED"].includes(j.state),
		),
		value = complete.reduce((s, j) => s + (courier ? j.earning : j.price), 0);
	const match = jobs.find((j) => path.endsWith(`/${j.id}`));
	const newLink = (
		<a className="btn" href={`${base}/app/deliveries/new`}>
			+ Nuevo domicilio
		</a>
	);
	function cards(list: Delivery[]) {
		return list.length ? (
			list.map((j) => (
				<a
					key={j.id}
					className="box row job"
					href={`${base + root}/deliveries/${j.id}`}
				>
					<div>
						<strong>
							DG-{j.code} · {j.service}
						</strong>
						<p>
							{j.origin} → {j.destination}
						</p>
						<small>
							{labels[j.state]} · {money(courier ? j.earning : j.price)}
						</small>
					</div>
					<span className="badge">{labels[j.state]}</span>
					<ArrowRight size={18} />
				</a>
			))
		) : (
			<article className="box">
				<Package />
				<h2>Sin domicilios</h2>
				<p>
					{courier
						? "Aquí aparecerán las solicitudes asignadas."
						: "No hay entregas con estos criterios."}
				</p>
			</article>
		);
	}
	if (courier)
		return my ? (
			<Courier
				key={my.id}
				company={company}
				me={my}
				jobs={jobs}
				path={path}
				live={live}
				error={notice}
				retry={() => {
					say("");
					void refreshNow.current();
				}}
				run={run}
			/>
		) : (
			<a href={`${base}/companies`}>
				Sin perfil de domiciliario. Cambiar empresa
			</a>
		);
	const stats = { jobs, team, complete, active, today, value, now };
	function content() {
		if (path === "/app/customers")
			return (
				<>
					<h1>Clientes</h1>
					<input
						aria-label="Buscar cliente"
						placeholder="Nombre o teléfono"
						value={query}
						onChange={(e) => search(e.target.value)}
					/>
					{!jobs.some(
						(j) =>
							j.customers &&
							[j.customers.name, j.customers.phone]
								.join(" ")
								.toLowerCase()
								.includes(query.toLowerCase()),
					) && <p className="empty">Sin clientes para esta búsqueda.</p>}
					{Array.from(new Set(jobs.map((j) => j.customers?.phone)))
						.filter(
							(phone) =>
								phone &&
								jobs.some(
									(j) =>
										j.customers?.phone === phone &&
										[j.customers?.name, phone]
											.join(" ")
											.toLowerCase()
											.includes(query.toLowerCase()),
								),
						)
						.map((phone) => {
							const group = jobs.filter((j) => j.customers?.phone === phone);
							const person = group[0].customers;
							return (
								<details key={phone} className="box directory">
									<summary>
										<Avatar name={person?.name || "?"} />
										<span>
											{person?.name}
											<small>
												{phone} · {group.length} envíos
											</small>
										</span>
									</summary>
									<h3>Direcciones usadas</h3>
									{Array.from(
										new Set(group.flatMap((j) => [j.origin, j.destination])),
									).join(" · ")}
									<h3>Historial</h3>
									{cards(group)}
								</details>
							);
						})}
				</>
			);
		if (path === "/app/reports")
			return <CashReport company={company} jobs={jobs} cards={cards} />;
		if (path === "/app/couriers" && !courier)
			return (
				<>
					<h1>Domiciliarios</h1>
					<input
						aria-label="Buscar domiciliario"
						placeholder="Nombre o vehículo"
						value={query}
						onChange={(e) => search(e.target.value)}
					/>
					{team
						.filter((d) =>
							[d.name, d.vehicle]
								.join(" ")
								.toLowerCase()
								.includes(query.toLowerCase()),
						)
						.map((d) => (
							<details className="box directory" key={d.id}>
								<summary>
									<Avatar name={d.name} />
									<span>
										{d.name}
										<small>
											{d.vehicle} ·{" "}
											{d.available ? "Disponible" : "Fuera de servicio"}
										</small>
									</span>
								</summary>
								<p>{d.phone}</p>
								<h3>
									Ganancias de hoy ·{" "}
									{money(
										complete
											.filter((j) => j.courier_id === d.id)
											.reduce((v, j) => v + j.earning, 0),
									)}
								</h3>
								<h3>Servicios e incidencias</h3>
								{cards(jobs.filter((j) => j.courier_id === d.id))}
							</details>
						))}
					{row && (
						<form
							className="box"
							onSubmit={(e) => {
								e.preventDefault();
								void run(
									"dugo_driver",
									Object.fromEntries(new FormData(e.currentTarget)),
									path,
								);
							}}
						>
							<h2>Vincular cuenta individual</h2>
							<p>
								Pide al domiciliario que se registre y confirme su correo antes
								de vincularlo.
							</p>
							{Object.entries({
								account_email: "Correo confirmado",
								driver_name: "Nombre completo",
								phone_number: "Teléfono",
								vehicle_type: "Vehículo",
							}).map(([k, v]) => (
								<label key={k}>
									{v}
									<input
										type={k === "account_email" ? "email" : "text"}
										name={k}
										required
									/>
								</label>
							))}
							<button disabled={busy} type="submit">
								Vincular domiciliario
							</button>
						</form>
					)}
				</>
			);
		if (path === "/app/deliveries/new" && !courier)
			return (
				<>
					<h1>Nuevo domicilio</h1>
					{!services.length || settings.cash !== "yes" ? (
						<div className="box">
							Se requiere configurar servicios y efectivo con una cuenta
							administradora.
							<a className="btn" href={`${base}/app/services`}>
								Configurar
							</a>
						</div>
					) : (
						<form
							className="box"
							onChange={(e) => {
								const field = e.target;
								if (
									!(
										field instanceof HTMLInputElement ||
										field instanceof HTMLSelectElement
									) ||
									field.type === "checkbox"
								)
									return;
								confirmPrice(false);
								if (["origin", "destination", "service"].includes(field.name)) {
									meters("");
									amount("");
								}
							}}
							onSubmit={(e) => {
								e.preventDefault();
								if (!confirmed || busy) return;
								request.current ||= crypto.randomUUID();
								void run(
									"dugo_order",
									{
										expected: row?.revision,
										request_id: request.current,
										info: {
											...Object.fromEntries(new FormData(e.currentTarget)),
											distance: km ? Math.round(+km * 1000) : null,
										},
									},
									"detail",
								);
							}}
						>
							<Wizard
								review={
									<>
										<label className="row">
											<input
												type="checkbox"
												required
												checked={confirmed}
												onChange={(e) => confirmPrice(e.target.checked)}
											/>
											Cliente confirmó el valor y el pago en efectivo
										</label>
										<button disabled={busy} type="submit">
											Crear domicilio
										</button>
									</>
								}
							>
								<label>
									Servicio
									<select name="service">
										{services.map((s) => (
											<option key={s}>{s}</option>
										))}
									</select>
								</label>
								<div>
									<label>
										Cliente
										<input
											name="customer"
											list="previousClients"
											required
											maxLength={240}
											autoComplete="name"
										/>
										<datalist id="previousClients">
											{Array.from(
												new Set(
													jobs.map((j) => j.customers?.name).filter(Boolean),
												),
											).map((n) => (
												<option key={n} value={n} />
											))}
										</datalist>
									</label>
									<label>
										Teléfono
										<input name="phone" type="tel" required maxLength={240} />
									</label>
								</div>
								<label>
									Origen
									<input required name="origin" maxLength={240} />
								</label>
								<label>
									Destino
									<input required name="destination" maxLength={240} />
								</label>
								<label>
									Instrucciones
									<input name="notes" maxLength={240} placeholder="Opcional" />
								</label>
								<div>
									<label>
										Distancia verificada · km (opcional)
										<input
											type="number"
											min={0}
											step={0.001}
											value={km}
											onChange={(e) => {
												meters(e.target.value);
												amount("");
											}}
										/>
									</label>
									{quote && !quote.manual ? (
										<button
											className="alt"
											type="button"
											onClick={() => {
												confirmPrice(false);
												amount(String(quote.total));
											}}
										>
											Usar cálculo de {money(quote.total)}
										</button>
									) : (
										<small>Cotización manual · sin ruta automática</small>
									)}
									<label>
										Precio confirmado · COP
										<input
											type="number"
											min={1}
											max={90000000}
											required
											value={price}
											name="price"
											onChange={(e) => amount(e.target.value)}
										/>
									</label>
									<label>
										Ganancia del domiciliario · COP
										<input
											type="number"
											min={0}
											max={price || 90000000}
											required
											name="earning"
										/>
									</label>
								</div>
								<article className="balance">
									<small>Pago al entregar</small>
									<h2>Efectivo · {money(Number(price))}</h2>
									<p>
										Confirma el importe con el cliente antes de crear el envío.
									</p>
								</article>
							</Wizard>
						</form>
					)}
				</>
			);
		if (match) {
			const j = match;
			const expired = j.offer_until && Date.parse(j.offer_until) < now;
			return (
				<>
					<small>
						DG-{j.code} · {j.service}
					</small>
					<h1>{labels[j.state]}</h1>
					<article className="box">
						<h3>{j.origin}</h3>
						<p>↓</p>
						<h3>{j.destination}</h3>
						<p>{j.notes}</p>
						{j.customers && (
							<p>
								{j.customers.name} · {j.customers.phone}
							</p>
						)}
						{j.distance !== null && <p>{j.distance / 1000} km</p>}
						<GoogleRoute origin={j.origin} destination={j.destination} />
						<a
							className="btn alt"
							href={
								"https://www.google.com/maps/dir/?api=1&destination=" +
								encodeURIComponent(
									["PICKED_UP", "IN_TRANSIT"].includes(j.state)
										? j.destination
										: j.origin,
								)
							}
							target="_blank"
							rel="noreferrer"
						>
							Abrir navegación
						</a>
					</article>
					<article className="box">
						<b>Efectivo · {money(j.price)}</b>
						<p>
							{j.payments?.collected_at ? "Recaudado" : "Sin recaudo"} ·
							Ganancia del domiciliario {money(j.earning)}
						</p>
						{j.courier_id && team.find((d) => d.id === j.courier_id)?.name}
						{j.offer_until && (
							<p>
								{expired
									? "Oferta vencida"
									: "Oferta hasta " +
										new Date(j.offer_until).toLocaleTimeString()}
							</p>
						)}
					</article>
					<div className="grid">
						{(j.state === "PENDING_ASSIGNMENT" ||
							(j.state === "ASSIGNED" && expired)) && (
							<button
								className="autoOffer"
								type="button"
								disabled={busy}
								onClick={async () => {
									if (
										await ask(
											"¿Ofrecer a un domiciliario disponible con actividad en los últimos 90 segundos?",
										)
									)
										void run("dugo_offer_available", { job: j.id }, path);
								}}
							>
								Buscar domiciliario disponible
							</button>
						)}
						{j.state === "PENDING_ASSIGNMENT" && !courier && (
							<form
								onSubmit={(e) => {
									e.preventDefault();
									void run(
										"dugo_move",
										{
											job: j.id,
											previous: j.state,
											target: "ASSIGNED",
											driver: new FormData(e.currentTarget).get("driver"),
										},
										path,
									);
								}}
							>
								<label>
									Domiciliario disponible
									<select required name="driver">
										<option value="">Seleccionar</option>
										{team
											.filter(
												(d) =>
													d.available &&
													!active.some((a) => a.courier_id === d.id),
											)
											.map((d) => (
												<option key={d.id} value={d.id}>
													{d.name}
												</option>
											))}
									</select>
								</label>
								<button type="submit" disabled={busy}>
									Asignar
								</button>
							</form>
						)}
						{transitions[j.state]
							.filter((t) =>
								courier
									? [
											"PENDING_ASSIGNMENT",
											"ACCEPTED",
											"GOING_TO_PICKUP",
											"PICKED_UP",
											"IN_TRANSIT",
											"DELIVERED",
											"FAILED",
										].includes(t)
									: ["CANCELLED", "PENDING_ASSIGNMENT"].includes(t),
							)
							.map((t) => (
								<button
									className={
										["FAILED", "CANCELLED", "PENDING_ASSIGNMENT"].includes(t)
											? "alt"
											: ""
									}
									key={t}
									type="button"
									disabled={busy || !!(expired && t === "ACCEPTED")}
									onClick={async () => {
										if (
											await ask(
												t === "DELIVERED"
													? "¿Entregaste el pedido y recibiste " +
															money(j.price) +
															" en efectivo?"
													: `¿${action[t]}?`,
											)
										)
											void run(
												"dugo_move",
												{
													job: j.id,
													previous: j.state,
													target: t,
													paid: t === "DELIVERED",
												},
												t === "PENDING_ASSIGNMENT" ? root : path,
											);
									}}
								>
									{action[t]}
								</button>
							))}
					</div>
					{j.delivery_links && (
						<a
							className="btn alt"
							href={`${base}/tracking/${j.delivery_links.token}`}
						>
							Ver enlace privado de seguimiento
						</a>
					)}
					<Incidents company={tid} job={j} key={j.id} />
					<h2>Historial</h2>
					{j.delivery_events
						?.sort((a, b) => a.at.localeCompare(b.at))
						.map((e) => (
							<p key={e.at}>
								{new Date(e.at).toLocaleString("es-CO")} · {labels[e.state]}
							</p>
						))}
				</>
			);
		}
		if (path.endsWith("/deliveries"))
			return (
				<>
					<div className="row">
						<h1>Domicilios</h1>
						{!courier && newLink}
					</div>
					<div className="grid">
						<input
							aria-label="Buscar"
							placeholder="Buscar código, ruta o cliente"
							value={query}
							onChange={(e) => search(e.target.value)}
						/>
						<select
							aria-label="Estado"
							value={filter}
							onChange={(e) => select(e.target.value)}
						>
							<option value="">Todos los estados</option>
							{office && <option value="moving">En curso</option>}
							{Object.entries(labels).map(([k, v]) => (
								<option key={k} value={k}>
									{v}
								</option>
							))}
						</select>
					</div>
					<div className="chips">
						{[
							"",
							"PENDING_ASSIGNMENT",
							"ASSIGNED",
							"IN_TRANSIT",
							"DELIVERED",
						].map((v) => (
							<button
								key={v}
								type="button"
								aria-pressed={filter === v}
								onClick={() => select(v)}
							>
								{labels[v] || "Todos"}
							</button>
						))}
					</div>
					{cards(
						jobs.filter(
							(j) =>
								(!filter ||
									j.state === filter ||
									(filter === "moving" &&
										[
											"ACCEPTED",
											"GOING_TO_PICKUP",
											"PICKED_UP",
											"IN_TRANSIT",
										].includes(j.state))) &&
								[
									j.code,
									j.origin,
									j.destination,
									j.customers?.name,
									j.customers?.phone,
								]
									.join(" ")
									.toLowerCase()
									.includes(query.toLowerCase()),
						),
					)}
				</>
			);
		return (
			<>
				<TrialRoute key={company.tenant_id} company={company} />
				{office ? (
					<DesktopHome
						stats={stats}
						name={name}
						company={company}
						city={
							settings.city
								? [settings.city, settings.country].filter(Boolean).join(", ")
								: ""
						}
					/>
				) : (
					<Dashboard stats={stats} name={name} company={company} live={live} />
				)}
			</>
		);
	}
	return (
		<section>
			{notice && <div role="alert">{notice}</div>}
			{content()}
		</section>
	);
}
