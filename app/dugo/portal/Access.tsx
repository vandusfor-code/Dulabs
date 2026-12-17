import {
	ArrowRight,
	Eye,
	EyeOff,
	Mail,
	LockKeyhole,
	Calculator,
	MapPinned,
	MessageCircle,
	Truck,
} from "lucide-react";
import { useState } from "react";
import { base, db, fail, go } from "./client";
import { Brand } from "./Kit";
import { InstallApp } from "./InstallApp";
export function Landing() {
	return (
		<section>
			<small>GESTIÓN DE MENSAJERÍA URBANA · PILOTO</small>
			<h1 className="hero">Cada entrega, desde el primer mensaje.</h1>
			<p>
				Configura tus tarifas y organiza la operación de tu empresa de
				domicilios en un solo lugar.
			</p>
			<div className="row" style={{ justifyContent: "start" }}>
				<a className="btn" href={`${base}/register`}>
					Crear cuenta <ArrowRight size={17} />
				</a>
				<a className="btn alt" href={`${base}/login`}>
					Iniciar sesión
				</a>
				<InstallApp />
			</div>
			<div className="grid">
				{[
					[
						Calculator,
						"Define las tarifas",
						"Configura valores en COP y simula el precio antes de confirmar.",
					],
					[
						Truck,
						"Coordina entregas",
						"Crea un domicilio y elige quién lo llevará.",
					],
					[
						MapPinned,
						"Comparte el estado",
						"Consulta el avance de una entrega con un enlace privado.",
					],
					[
						MessageCircle,
						"WhatsApp",
						"Prueba la vinculación. El agente personalizado y los pagos digitales siguen en desarrollo.",
					],
				].map(([Icon, title, body]) => {
					const I = Icon as typeof Truck;
					return (
						<article className="duForm" key={String(title)}>
							<I />
							<h2>{String(title)}</h2>
							<p>{String(body)}</p>
						</article>
					);
				})}
			</div>
			<h2>Preguntas frecuentes</h2>
			<details>
				<summary>¿Cómo empiezo?</summary>
				<p>
					Registra tu correo, confirma el acceso y crea tu empresa. Puedes
					retomar los ajustes después.
				</p>
			</details>
			<details>
				<summary>¿Qué incluye el piloto?</summary>
				<p>
					Estamos validando la operación manual. No hay cobros automáticos ni
					contratación de planes. Prueba el flujo con datos de ensayo.
				</p>
			</details>
		</section>
	);
}
export function Access({ path }: { path: string }) {
	const [notice, set] = useState(""),
		[busy, toggle] = useState(false);
	const [visible, reveal] = useState(false);
	const register = path === "/register",
		forgot = path === "/forgot-password",
		reset = path === "/reset-password";
	const title = register
		? "Crear cuenta"
		: forgot
			? "Recuperar contraseña"
			: reset
				? "Nueva contraseña"
				: "Iniciar sesión";
	async function send(f: FormData) {
		if (!db || busy) return;
		toggle(true);
		set("");
		const text = (k: string) => String(f.get(k) ?? "").trim();
		const email = text("email"),
			password = String(f.get("password") ?? "");
		try {
			const redirectTo = location.origin + base;
			if (register) {
				const { error, data } = await db.auth.signUp({
					email,
					password,
					options: {
						emailRedirectTo: `${redirectTo}/onboarding`,
						data: {
							given_name: text("name"),
							family_name: text("last"),
							phone: text("phone"),
							accepted: true,
						},
					},
				});
				if (error) throw error;
				if (data.session) go("/onboarding");
				else
					set(
						"Revisa el correo para confirmar tu cuenta. Si ya existe, inicia sesión.",
					);
			} else if (forgot) {
				const { error } = await db.auth.resetPasswordForEmail(email, {
					redirectTo: `${redirectTo}/reset-password`,
				});
				if (error) throw error;
				set("Si existe una cuenta, recibirás un enlace por correo.");
			} else if (reset) {
				const { error } = await db.auth.updateUser({ password });
				if (error) throw error;
				go("/app");
			} else {
				const { error } = await db.auth.signInWithPassword({ email, password });
				if (error) throw error;
				go("/app");
			}
		} catch (e) {
			set(fail(e));
		} finally {
			toggle(false);
		}
	}
	return (
		<section className="duAccess">
			<div className="duBanner">
				<a href={base} aria-label="Inicio de DuGo">
					<Brand />
				</a>
				<span>
					Envíos <i /> Mensajería <i /> Diligencias
				</span>
				<svg
					viewBox="0 0 600 140"
					preserveAspectRatio="none"
					aria-hidden="true"
				>
					<defs>
						<linearGradient id="acid" x2="0" y2="1">
							<stop stopColor="#bbfc00" stopOpacity=".85" />
							<stop offset="1" stopColor="#82ae00" stopOpacity="0" />
						</linearGradient>
						<linearGradient id="edge">
							<stop stopColor="#d6ff00" />
							<stop offset=".52" stopColor="#608100" />
							<stop offset="1" stopColor="#daff0c" />
						</linearGradient>
					</defs>
					<path
						d="M-5 40 C 165 -42 260 178 605 37 L605 142 L-5 142Z"
						fill="url(#acid)"
						opacity=".36"
					/>
					<path
						d="M-5 40 C 165 -42 260 178 605 37"
						stroke="url(#edge)"
						strokeWidth="2"
						fill="none"
					/>
					<path
						d="M-5 55 C 148 -58 335 170 605 21"
						stroke="url(#edge)"
						strokeWidth="1"
						opacity=".48"
						fill="none"
					/>
				</svg>
			</div>
			<div className="duEntry">
				<h1>{register || forgot || reset ? title : "Bienvenido"}</h1>
				<p>
					{register
						? "Crea tu perfil para empezar a operar."
						: forgot
							? "Te enviaremos un enlace a tu correo."
							: reset
								? "Usa al menos ocho caracteres."
								: "Inicia sesión en tu cuenta de DuGo."}
				</p>
				{new URLSearchParams(location.search).has("expired") && (
					<p role="alert">Tu sesión terminó. Vuelve a iniciar sesión.</p>
				)}
				<form
					className="box"
					onSubmit={(e) => {
						e.preventDefault();
						void send(new FormData(e.currentTarget));
					}}
				>
					{register &&
						Object.entries({
							name: "Nombre",
							last: "Apellidos",
							phone: "Teléfono",
						}).map(([name, label]) => (
							<label key={name}>
								{label}
								<input
									required
									name={name}
									maxLength={90}
									type={name === "phone" ? "tel" : "text"}
								/>
							</label>
						))}
					{!reset && (
						<label>
							Correo electrónico
							<span className="duField">
								<Mail size={19} />
								<input
									name="email"
									type="email"
									placeholder="nombre@correo.com"
									autoComplete="email"
									required
								/>
							</span>
						</label>
					)}
					{!forgot && (
						<label>
							Contraseña
							<span className="duField">
								<LockKeyhole size={19} />
								<input
									placeholder={
										register || reset ? "Mínimo 8 caracteres" : "Tu contraseña"
									}
									type={visible ? "text" : "password"}
									name="password"
									autoComplete={
										register || reset ? "new-password" : "current-password"
									}
									minLength={8}
									required
								/>
								<button
									type="button"
									aria-label={
										visible ? "Ocultar contraseña" : "Mostrar contraseña"
									}
									onClick={() => reveal((v) => !v)}
								>
									{visible ? <EyeOff size={20} /> : <Eye size={20} />}
								</button>
							</span>
						</label>
					)}
					{register && (
						<>
							<details>
								<summary>Condiciones del piloto</summary>
								<p>
									Usa datos de prueba. La información de cuenta y configuración
									se almacena en Supabase para prestar el servicio. No subas
									datos sensibles ni información de terceros sin su
									autorización. Las funciones en prueba pueden cambiar.
								</p>
							</details>
							<label className="row">
								<input type="checkbox" required />
								Acepto las condiciones del piloto
							</label>
						</>
					)}
					{!db && <p>El acceso a Supabase todavía no está configurado.</p>}
					{notice && <div role="alert">{notice}</div>}
					{!register && !forgot && !reset && (
						<a className="duForgot" href={base + "/forgot-password"}>
							¿Olvidaste tu contraseña?
						</a>
					)}
					<button disabled={busy || !db} type="submit">
						{busy
							? "Procesando…"
							: forgot
								? "Enviar enlace"
								: reset
									? "Guardar contraseña"
									: title}
						{!busy && <ArrowRight size={20} />}
					</button>
					<div className="duJoin">
						{!register && !forgot && !reset ? "¿No tienes cuenta? " : ""}
						<a
							href={
								base + (register || forgot || reset ? "/login" : "/register")
							}
						>
							{register || forgot || reset
								? "Volver al inicio de sesión"
								: "Crear cuenta"}
						</a>
					</div>
				</form>
				<InstallApp />
			</div>
		</section>
	);
}
