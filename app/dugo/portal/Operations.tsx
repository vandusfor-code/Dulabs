import { useEffect, useState, useRef } from "react";
import { db, base, go, type Company } from "./client";
import { sim, type Settings } from "./Setup";
import { Package, Wallet, Truck, Clock, ArrowRight } from "lucide-react";
import { transitions } from "./engine";
type Driver = {
	id: string;
	name: string;
	available: boolean;
	vehicle: string;
	phone: string;
};
type Delivery = {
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
	FAILED: "Incidencia",
	CANCELLED: "Cancelado",
};
const action: Record<string, string> = {
	ACCEPTED: "Aceptar",
	PENDING_ASSIGNMENT: "Liberar asignación",
	GOING_TO_PICKUP: "Iniciar desplazamiento",
	PICKED_UP: "Confirmar recogida",
	IN_TRANSIT: "Iniciar entrega",
	DELIVERED: "Confirmar entrega y efectivo",
	FAILED: "Reportar incidencia",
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
	const steps = Object.keys(labels).slice(0, 7);
	return (
		<section className="slim">
			<small>
				{info.company} · DG-{info.code}
			</small>
			<h1>{labels[info.state]}</h1>
			<p>Actualizado {new Date(info.updated).toLocaleString("es-CO")}</p>
			{steps.includes(info.state) && (
				<progress
					max={7}
					value={steps.indexOf(info.state) + 1}
					style={{ width: "100%", accentColor: "var(--ok)" }}
				/>
			)}
			<div className="box">
				<h2>{info.service}</h2>
				{info.driver && <p>Domiciliario · {info.driver}</p>}
				<small>Recogida</small>
				<h3>{info.origin}</h3>
				<p>↓</p>
				<small>Entrega</small>
				<h3>{info.destination}</h3>
			</div>
			<div className="box row">
				<b>{money(info.price)}</b> Efectivo ·{" "}
				{info.paid
					? "Recaudado"
					: info.state === "CANCELLED"
						? "Cancelado"
						: "Pendiente"}
			</div>
			{info.paid && (
				<button type="button" onClick={() => window.print()}>
					Imprimir comprobante
				</button>
			)}
		</section>
	);
}
export function Operations({
	company,
	row,
	path,
}: {
	company: Company;
	row: Settings | null;
	path: string;
}) {
	const [jobs, set] = useState<Delivery[]>([]),
		[team, drivers] = useState<Driver[]>([]),
		[ready, done] = useState(false),
		[notice, say] = useState(""),
		[busy, lock] = useState(false),
		[query, search] = useState(""),
		[filter, select] = useState(""),
		[km, meters] = useState(""),
		[price, amount] = useState("");
	const [now, tick] = useState(() => Date.now());
	const request = useRef(""),
		tid = company.tenant_id,
		courier = company.role === "COURIER";
	const root = courier ? "/courier" : "/app";
	useEffect(() => {
		const client = db;
		if (!client) return;
		let live = true;
		async function refresh() {
			if (!client) return;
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
			if (!live) return;
			if (a.error || b.error) {
				say("No se pudo consultar la operación. Recarga el panel.");
				return;
			}
			tick(Date.now());
			set(a.data as unknown as Delivery[]);
			drivers(b.data);
			done(true);
		}
		void refresh();
		const channel = client
			.channel("panel-" + tid)
			.on(
				"postgres_changes",
				{
					event: "*",
					schema: "public",
					table: "deliveries",
					filter: "tenant_id=eq." + tid,
				},
				refresh,
			)
			.on(
				"postgres_changes",
				{
					event: "*",
					schema: "public",
					table: "couriers",
					filter: "tenant_id=eq." + tid,
				},
				refresh,
			)
			.subscribe();
		const id = setInterval(refresh, 30000);
		return () => {
			live = false;
			clearInterval(id);
			void client.removeChannel(channel);
		};
	}, [tid, courier]);
	async function run(name: string, fields: object, next: string) {
		if (!db || busy) return;
		lock(true);
		say("");
		try {
			const r = await db.rpc(name, { company: tid, ...fields });
			if (r.error) {
				say(
					r.error.code === "23505"
						? "Ya existe ese registro o membresía."
						: r.error.message,
				);
				return;
			}
			go(next === "detail" ? "/app/deliveries/" + r.data : next);
		} catch {
			say(
				"No se pudo verificar el resultado. Recarga antes de volver a intentar.",
			);
		} finally {
			lock(false);
		}
	}
	if (!ready)
		return (
			<section aria-busy="true">{notice || "Consultando domicilios…"}</section>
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
	const match = jobs.find((j) => path.endsWith("/" + j.id));
	const newLink = (
		<a className="btn" href={base + "/app/deliveries/new"}>
			+ Nuevo domicilio
		</a>
	);
	function cards(list: Delivery[]) {
		return list.length ? (
			list.map((j) => (
				<a
					key={j.id}
					className="box row"
					href={base + root + "/deliveries/" + j.id}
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
	function content() {
		if (path === "/app/couriers" && !courier)
			return (
				<>
					<h1>Domiciliarios</h1>
					{team.map((d) => (
						<article className="box" key={d.id}>
							<h3>{d.name}</h3>
							{d.vehicle} · {d.phone}
							<p>{d.available ? "Disponible" : "Fuera de servicio"}</p>
						</article>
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
							<a className="btn" href={base + "/app/services"}>
								Configurar
							</a>
						</div>
					) : (
						<form
							className="box"
							onSubmit={(e) => {
								e.preventDefault();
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
							<label>
								Servicio
								<select name="service">
									{services.map((s) => (
										<option key={s}>{s}</option>
									))}
								</select>
							</label>
							{Object.entries({
								customer: "Cliente",
								phone: "Teléfono",
								origin: "Origen",
								destination: "Destino",
								notes: "Instrucciones",
							}).map(([k, v]) => (
								<label key={k}>
									{v}
									<input name={k} required={k !== "notes"} maxLength={240} />
								</label>
							))}
							<label>
								Distancia verificada · km (opcional)
								<input
									type="number"
									min={0}
									step={0.001}
									value={km}
									onChange={(e) => meters(e.target.value)}
								/>
							</label>
							{quote && !quote.manual ? (
								<button
									className="alt"
									type="button"
									onClick={() => amount(String(quote.total))}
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
							<label className="row">
								<input type="checkbox" required />
								Cliente confirmó el valor y el pago en efectivo
							</label>
							<button disabled={busy} type="submit">
								Crear domicilio
							</button>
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
											.filter((d) => d.available)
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
									onClick={() => {
										if (
											confirm(
												t === "DELIVERED"
													? "¿Entregaste el pedido y recibiste " +
															money(j.price) +
															" en efectivo?"
													: "¿" + action[t] + "?",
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
							href={base + "/tracking/" + j.delivery_links.token}
						>
							Ver enlace privado de seguimiento
						</a>
					)}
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
							{Object.entries(labels).map(([k, v]) => (
								<option key={k} value={k}>
									{v}
								</option>
							))}
						</select>
					</div>
					{cards(
						jobs.filter(
							(j) =>
								(!filter || j.state === filter) &&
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
				<small>{company.tenants.name} · Hoy, Bogotá</small>
				<div className="row">
					<h1>{courier ? my?.name : "Operación"}</h1>
					{courier && my ? (
						<button
							disabled={busy}
							type="button"
							onClick={() =>
								void run("dugo_available", { on_duty: !my.available }, root)
							}
						>
							{my.available ? "Marcar no disponible" : "Marcar disponible"}
						</button>
					) : (
						!courier && newLink
					)}
				</div>
				<div className="metrics">
					{[today.length, complete.length, active.length, money(value)].map(
						(n, i) => {
							const Icon = [Package, Truck, Clock, Wallet][i];
							return (
								<article key={String(Icon.displayName)} className="box">
									<Icon size={18} />
									<small>
										{
											[
												"Recibidos hoy",
												"Entregados hoy",
												"En curso",
												courier ? "Ganado hoy" : "Valor bruto entregado",
											][i]
										}
									</small>
									<h2>{n}</h2>
								</article>
							);
						},
					)}
				</div>
				{!courier && (
					<p>
						{team.filter((d) => d.available).length} disponibles ·{" "}
						{jobs.filter((j) => j.state === "PENDING_ASSIGNMENT").length} por
						asignar · WhatsApp empresarial e IA sin activar
					</p>
				)}
				<div className="row">
					<h2>{courier ? "Mis servicios" : "Domicilios recientes"}</h2>
					<a href={base + root + "/deliveries"}>Ver todos</a>
				</div>
				{cards(jobs.slice(0, 8))}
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

