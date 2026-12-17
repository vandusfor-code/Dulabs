"use client";
import { LogOut } from "lucide-react";
import { useEffect, useState } from "react";
import { Access, Landing } from "./Access";
import { base, type Company, db, fail, go } from "./client";
import { DesktopProvider } from "./Desktop";
import { Inbox, LinkPhone } from "./Inbox";
import { InstallApp } from "./InstallApp";
import { Launch, Loading } from "./Kit";
import { Operations, Tracking } from "./Operations";
import { type Settings, Setup } from "./Setup";
import { Staff } from "./Signals";
import { Logo, Shell } from "./Views";
export default function Portal() {
	return (
		<>
			<Launch />
			<PortalBody />
		</>
	);
}
function PortalBody() {
	const [name, setName] = useState(""),
		[path, route] = useState<string | null>(null),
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
				go("/login?expired=1");
				return;
			}
			identify(user.email || "");
			const m = user.user_metadata;
			setName(m.given_name || user.email?.split("@")[0] || "Equipo");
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
		void init().catch((e) => say(fail(e) || "No se pudo iniciar el portal."));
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
			"/app/coverage",
			"/app/pricing",
			"/app/services",
			"/app/agent",
			"/app/settings",
			"/app/payments",
		].includes(path || "");
	const menu = (
		<div className="menuList">
			{Object.entries({
				"/app/coverage": "Horario y cobertura",
				"/onboarding": "Continuar configuración",
				"/app/settings": "Empresa",
				"/app/pricing": "Tarifas y simulador",
				"/app/services": "Servicios",
				"/app/agent": "Agente",
				"/app/integrations/whatsapp": "WhatsApp",
				"/app/payments": "Métodos de pago",
				"/app/reports": "Caja diaria",
			}).map(([p, label]) => (
				<a key={p} className="btn alt" href={base + p}>
					{label}
				</a>
			))}
		</div>
	);
	const shell =
		company && path && path !== "/companies" && path !== "/superadmin";
	const tracking = path?.startsWith("/tracking/");
	if (shell && company?.role === "COURIER" && path && ready && !tracking)
		return <Operations company={company} name={name} path={path} row={row} />;
	return (
		<DesktopProvider company={shell && !tracking ? company : null}>
			<main
				className={
					"dg " +
					(tracking
						? "tracking"
						: shell
							? company.role === "COURIER"
								? "rider"
								: "admin"
							: "publicPage")
				}
			>
				{shell ? (
					<Shell
						company={company}
						path={path}
						name={name}
						place={[row?.settings.city, row?.settings.country]
							.filter(Boolean)
							.join(", ")}
					/>
				) : (
					!tracking && (
						<header>
							<Logo />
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
								<a href={`${base}/login`}>Acceder</a>
							)}
						</header>
					)
				)}
				{notice && <section role="alert">{notice}</section>}
				{!ready && notice ? (
					<section>
						<button type="button" onClick={() => location.reload()}>
							Reintentar
						</button>
					</section>
				) : !ready || path === null ? (
					<section aria-busy="true">
						<Loading />
					</section>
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
				) : path === "/superadmin" ? (
					<Staff company={company} />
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
				) : path === "/app/alerts" ? null : path === "/app/profile" ? (
					<section className="slim">
						<h1>Mi cuenta</h1>
						<article className="box">
							<h2>{name}</h2>
							{email}
							<small>
								{company.tenants.name} · {company.role}
							</small>
							<a className="btn alt" href={`${base}/companies`}>
								Cambiar empresa
							</a>
							<a className="btn alt" href={`${base}/forgot-password`}>
								Recuperar contraseña
							</a>
							<InstallApp />
							<button
								type="button"
								onClick={() => void db?.auth.signOut({ scope: "local" })}
							>
								Cerrar sesión
							</button>
						</article>
					</section>
				) : (mode || path === "/app/integrations/whatsapp") && !owner ? (
					<section>
						<h1>Acceso denegado</h1>
						<p>Requiere permisos de administración.</p>
						<a className="btn" href={`${base}/app`}>
							Ir a inicio
						</a>
					</section>
				) : mode && row ? (
					<Setup
						company={company}
						row={row}
						initial={
							(
								{
									"/app/coverage": 3,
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
						<h1>Ajustes</h1>
						<div className="menuList">
							{Object.entries({
								"/app/profile": "Cuenta y seguridad",
								"/app/customers": "Clientes",
								"/app/alerts": "Notificaciones y sonidos",
								"/companies": "Cambiar empresa",
							}).map(([p, l]) => (
								<a key={p} href={base + p}>
									{l}
								</a>
							))}
						</div>
						<InstallApp />
						{owner ? (
							<>
								{menu}
								<button
									type="button"
									onClick={() => void db?.auth.signOut({ scope: "local" })}
								>
									Salir
								</button>
							</>
						) : (
							<p>Esta cuenta no tiene permisos de configuración.</p>
						)}
					</section>
				) : path === "/app/integrations/whatsapp" && owner ? (
					<LinkPhone company={company} />
				) : path.startsWith("/app/conversations") &&
					company.role !== "COURIER" ? (
					<Inbox company={company} path={path} />
				) : (
					<Operations name={name} path={path} row={row} company={company} />
				)}
			</main>
		</DesktopProvider>
	);
}
