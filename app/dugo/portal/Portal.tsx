"use client";
import { useEffect, useState } from "react";
import {
	Route,
	House,
	MessagesSquare,
	Package,
	Users,
	Menu,
	LogOut,
} from "lucide-react";
import { db, go, base, type Company, fail } from "./client";
import { Operations, Tracking } from "./Operations";
import { Access, Landing } from "./Access";
import { Setup, type Settings } from "./Setup";
const sections = ["", "/conversations", "/deliveries", "/couriers", "/more"];
export default function Portal() {
	const [path, route] = useState<string | null>(null),
		[email, identify] = useState(""),
		[notice, say] = useState(""),
		[companies, list] = useState<Company[]>([]),
		[row, load] = useState<Settings | null>(null),
		[company, choose] = useState<Company | null>(null),
		[ready, done] = useState(false);
	useEffect(() => {
		const p = location.pathname.slice(base.length).replace(/\/$/, "");
		queueMicrotask(() => route(p));
		if (
			!db ||
			!p ||
			["/login", "/register", "/reset-password", "/forgot-password"].includes(
				p,
			) ||
			p.startsWith("/tracking/")
		) {
			queueMicrotask(() => done(true));
			return;
		}
		const client = db;
		async function init() {
			const {
				data: { user },
				error,
			} = await client.auth.getUser();
			if (!user || error) {
				go("/login");
				return;
			}
			identify(user.email || "");
			const m = user.user_metadata;
			if (m.accepted && m.given_name) {
				const { error } = await client.from("profiles").upsert(
					{
						id: user.id,
						given_name: m.given_name,
						family_name: m.family_name,
						phone: m.phone,
					},
					{ ignoreDuplicates: true },
				);
				if (error && error.code !== "42501") throw error;
			}
			const result = await client
				.from("tenant_memberships")
				.select("tenant_id,role,tenants(name)");
			if (result.error) throw result.error;
			const cs = result.data as unknown as Company[];
			list(cs);
			const selected =
				cs.find((c) => c.tenant_id === localStorage.getItem("dugo-company")) ||
				cs[0];
			if (selected) {
				choose(selected);
				if (["OWNER", "ADMIN"].includes(selected.role)) {
					const { data, error } = await client
						.from("business_settings")
						.select()
						.eq("tenant_id", selected.tenant_id)
						.single();
					if (error) throw error;
					load(data);
				}
			}
			done(true);
		}
		void init().catch((e) => say(fail(e)));
		const { data } = client.auth.onAuthStateChange((event) => {
			if (event === "SIGNED_OUT") go("/login");
		});
		return () => data.subscription.unsubscribe();
	}, []);
	async function create(f: FormData) {
		if (!db) return;
		const result = await db.rpc("create_business", {
			business_name: String(f.get("company")).trim(),
		});
		if (result.error) {
			say(result.error.message);
			return;
		}
		localStorage.setItem("dugo-company", result.data);
		go("/onboarding");
	}
	const owner = !!row && !!company;
	const mode =
		path === "/onboarding" ||
		[
			"/app/pricing",
			"/app/services",
			"/app/agent",
			"/app/settings",
			"/app/payments",
		].includes(path || "");
	const menu = (
		<div className="grid">
			{Object.entries({
				"/onboarding": "Continuar configuración",
				"/app/settings": "Empresa",
				"/app/pricing": "Tarifas y simulador",
				"/app/services": "Servicios",
				"/app/agent": "Agente",
				"/app/payments": "Métodos de pago",
				"/companies": "Cambiar empresa",
			}).map(([p, label]) => (
				<a key={p} className="btn alt" href={base + p}>
					{label}
				</a>
			))}
		</div>
	);
	return (
		<main className="dg">
			<header>
				<a className="brand" href={base}>
					<Route />
					DuGo <small>by DuLabs</small>
				</a>
				{email ? (
					<button
						type="button"
						className="alt"
						onClick={() => void db?.auth.signOut({ scope: "local" })}
					>
						<LogOut size={16} />
						Salir
					</button>
				) : (
					<a href={base + "/login"}>Acceder</a>
				)}
			</header>
			{notice && <section role="alert">{notice}</section>}
			{!ready || path === null ? (
				<section aria-busy="true">Cargando…</section>
			) : !path ? (
				<Landing />
			) : [
					"/login",
					"/register",
					"/reset-password",
					"/forgot-password",
				].includes(path) ? (
				<Access path={path} />
			) : !db ? (
				<section>Falta configurar Supabase.</section>
			) : path.startsWith("/tracking/") ? (
				<Tracking token={path.split("/")[2]} />
			) : !company || path === "/companies" ? (
				<section className="slim">
					<h1>Tus empresas</h1>
					<p>{email}</p>
					{companies.map((c) => (
						<button
							key={c.tenant_id}
							type="button"
							onClick={() => {
								localStorage.setItem("dugo-company", c.tenant_id);
								go("/app");
							}}
						>
							{c.tenants.name} · {c.role}
						</button>
					))}
					<form
						className="box"
						onSubmit={(e) => {
							e.preventDefault();
							void create(new FormData(e.currentTarget));
						}}
					>
						<label>
							Nombre comercial
							<input name="company" required minLength={2} maxLength={100} />
						</label>
						<button type="submit">Crear empresa</button>
					</form>
				</section>
			) : (
				<>
					{mode && row ? (
						<Setup
							company={company}
							row={row}
							initial={
								(
									{
										"/app/pricing": 4,
										"/app/services": 5,
										"/app/agent": 6,
										"/app/settings": 2,
										"/app/payments": 7,
									} as Record<string, number>
								)[path]
							}
						/>
					) : path === "/app/more" ? (
						<section>
							<small>
								{company.role} · {email}
							</small>
							<h1>{company.tenants.name}</h1>
							{owner ? (
								menu
							) : (
								<p>Esta cuenta no tiene permisos de configuración.</p>
							)}
						</section>
					) : path === "/app/conversations" ? (
						<section>
							<h1>Conversaciones</h1>
							<p>
								La bandeja requiere conectar el WhatsApp empresarial. El piloto
								privado no comparte mensajes.
							</p>
						</section>
					) : (
						<Operations path={path} row={row} company={company} />
					)}
					{company.role === "COURIER" ? (
						<nav>
							<a href={base + "/courier"}>Inicio</a>
							<a href={base + "/courier/deliveries"}>Servicios</a>
							<a href={base + "/companies"}>Cuenta</a>
						</nav>
					) : (
						!mode && (
							<nav>
								{[House, MessagesSquare, Package, Users, Menu].map(
									(Icon, i) => (
										<a
											key={sections[i]}
											href={base + "/app" + sections[i]}
											aria-current={
												path === "/app" + sections[i] ? "page" : undefined
											}
										>
											<Icon size={20} />
											{["Inicio", "Chats", "Domicilios", "Equipo", "Más"][i]}
										</a>
									),
								)}
							</nav>
						)
					)}
				</>
			)}
		</main>
	);
}
