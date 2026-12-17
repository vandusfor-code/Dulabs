import { useRef, useState } from "react";
import { quote } from "./engine";
import { type Company, type Config, db, fail, go } from "./client";
export const steps = [
	"Cuenta",
	"Empresa",
	"Operación",
	"Tarifas",
	"Servicios",
	"Agente",
	"Pagos",
	"WhatsApp",
	"Prueba",
	"Activación",
];
const groups: Record<string, string>[] = [
	{},
	{
		legal: "Razón social",
		nit: "NIT",
		city: "Ciudad",
		country: "País",
		address: "Dirección",
		phone: "Teléfono",
		zone: "Zona horaria",
		currency: "Moneda",
	},
	{
		hours: "Horario",
		days: "Días de servicio",
		coverage: "Cobertura",
		excluded: "Zonas restringidas",
		restrictions: "Restricciones de transporte",
	},
	{
		minimum: "Tarifa mínima · COP",
		km: "Kilómetros incluidos",
		perKm: "Kilómetro adicional · COP",
		max: "Distancia máxima · km",
		night: "Recargo nocturno",
		holiday: "Recargo festivo",
		stop: "Parada adicional",
		waiting: "Minuto de espera",
		round: "Redondeo · COP",
	},
	{ services: "Servicios, separados por coma" },
	{
		agent: "Nombre del agente",
		personality: "Personalidad",
		tone: "Tono",
		welcome: "Saludo",
		policies: "Políticas",
		afterHours: "Fuera de horario",
		handoff: "Cuándo transferir a una persona",
		knowledge: "Conocimiento del negocio",
	},
	{ transfer: "Instrucciones de transferencia manual" },
];
export function sim(c: Config, km: string) {
	if (!km || !c.minimum || !c.max || !c.perKm || !c.km) return null;
	try {
		return quote(
			{
				version: c.version,
				minimum: +c.minimum,
				includedMeters: Math.round(+c.km * 1000),
				perKm: +c.perKm,
				maxMeters: Math.round(+c.max * 1000),
				night: Number(c.night || 0),
				holiday: Number(c.holiday || 0),
				stop: Number(c.stop || 0),
				waitingMinute: Number(c.waiting || 0),
				roundTo: Number(c.round || 1),
			},
			{
				meters: Math.round(+km * 1000),
				manual: false,
				night: false,
				holiday: false,
				extraStops: 0,
				waitingMinutes: 0,
				surcharge: 0,
			},
		);
	} catch {
		return null;
	}
}
export type Settings = { step: number; settings: Config; revision: number };
export function Setup({
	company,
	row,
	initial,
}: {
	company: Company;
	row: Settings;
	initial?: number;
}) {
	const [step, stage] = useState(initial || row.step),
		[config, edit] = useState<Config>({
			country: "Colombia",
			zone: "America/Bogota",
			currency: "COP",
			...row.settings,
		});
	const [msg, say] = useState(""),
		[km, meters] = useState("");
	const revision = useRef(row.revision),
		timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
		queue = useRef(Promise.resolve()),
		blocked = useRef(false);
	function save(c: Config, n: number) {
		clearTimeout(timer.current);
		queue.current = queue.current
			.then(async () => {
				if (!db || blocked.current) return;
				const { data, error } = await db.rpc("dugo_save", {
					company: company.tenant_id,
					expected: revision.current,
					stage: n,
					config: c,
				});
				if (error) {
					blocked.current = true;
					say(
						"No se guardó. Recarga para comprobar si hubo cambios en otra ventana.",
					);
					return;
				}
				revision.current = data;
				say("Guardado");
			})
			.catch(() => {
				blocked.current = true;
				say("No se guardó. Comprueba la conexión y recarga.");
			});
		return queue.current;
	}
	function change(k: string, v: string) {
		const c = { ...config, [k]: v };
		if (step === 4) c.version = crypto.randomUUID();
		edit(c);
		say("Guardando…");
		clearTimeout(timer.current);
		timer.current = setTimeout(() => void save(c, step), 500);
	}
	function addService(e: React.MouseEvent<HTMLButtonElement>) {
		change(
			"services",
			Array.from(
				new Set([
					...(config.services || "")
						.split(",")
						.map((s) => s.trim())
						.filter(Boolean),
					String(e.currentTarget.dataset.value),
				]),
			).join(", "),
		);
	}
	async function next(n: number) {
		await save(config, n);
		if (!blocked.current) {
			stage(n);
			window.scrollTo(0, 0);
		}
	}
	async function logo(file: File) {
		if (!db) return;
		if (file.size > 2097152 || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
			say("Usa una imagen PNG, JPEG o WebP de hasta 2 MB.");
			return;
		}
		try {
			const bitmap = await createImageBitmap(file);
			bitmap.close();
			const { data, error } = await db.storage
				.from("dugo-private")
				.upload(`${company.tenant_id}/logos/${crypto.randomUUID()}`, file);
			if (error) throw error;
			change("logo", data.path);
		} catch (e) {
			say(fail(e));
		}
	}
	const price = sim(config, km);
	return (
		<section className="slim setup" key={step}>
			<small>
				{company.tenants.name} · Paso {step} de 10
			</small>
			<h1>{steps[step - 1]}</h1>
			<progress
				style={{ width: "100%", accentColor: "var(--lime)" }}
				value={step}
				max={10}
			/>
			<form
				className="box setupForm"
				onSubmit={(e) => {
					e.preventDefault();
					if (step < 10) void next(step + 1);
					else
						void save(config, step).then(() => {
							if (!blocked.current) go("/app");
						});
				}}
			>
				{step === 2 && (
					<label>
						Logo {config.logo ? "· cargado" : ""}
						<input
							type="file"
							accept="image/png,image/jpeg,image/webp"
							onChange={(e) => {
								const f = e.target.files?.[0];
								if (f) void logo(f);
							}}
						/>
					</label>
				)}
				{step === 4 ? (
					<>
						{[
							["Tarifa base", ["minimum", "km", "perKm", "max"]],
							[
								"Recargos y redondeo",
								["night", "holiday", "stop", "waiting", "round"],
							],
						].map(([label, keys], i) => (
							<details key={String(label)} className="rateGroup" open={i === 0}>
								<summary>{label}</summary>
								{Object.entries(groups[3])
									.filter(([k]) => keys.includes(k))
									.map(([k, label]) => (
										<label key={k}>
											{label}
											<input
												type={"number"}
												min={0}
												step={["km", "max"].includes(k) ? 0.001 : 1}
												value={config[k] || ""}
												disabled={k === "currency"}
												maxLength={500}
												onChange={(e) => change(k, e.target.value)}
											/>
										</label>
									))}
							</details>
						))}
					</>
				) : (
					<>
						{Object.entries(groups[step - 1] || {}).map(([k, label]) => (
							<label key={k}>
								{label}
								<input
									type={step === 4 ? "number" : "text"}
									min={0}
									step={["km", "max"].includes(k) ? 0.001 : 1}
									value={config[k] || ""}
									disabled={k === "currency"}
									maxLength={500}
									onChange={(e) => change(k, e.target.value)}
								/>
							</label>
						))}
					</>
				)}
				{step === 4 && (
					<>
						<h3>Simular una tarifa</h3>
						<small>
							Usa una distancia verificada. El cálculo no modifica el pedido.
						</small>
						<label>
							Distancia comprobada · km
							<input
								type="number"
								min={0}
								step={0.001}
								value={km}
								onChange={(e) => meters(e.target.value)}
							/>
						</label>
						<output aria-live="polite">
							{price && !price.manual
								? "Base " +
									price.amounts.base +
									" + distancia " +
									price.amounts.distance +
									" + redondeo " +
									price.rounding +
									" = " +
									price.total +
									" COP"
								: "Completa las tarifas y la distancia o cotiza manualmente."}
						</output>
					</>
				)}
				{step === 5 &&
					["Documentos", "Paquetes", "Diligencias"].map((service) => (
						<button
							type="button"
							key={service}
							className="alt"
							data-value={service}
							onClick={addService}
						>
							Añadir {service}
						</button>
					))}
				{step === 6 && (
					<p>
						La configuración se guarda. El agente sigue apagado hasta completar
						la integración y autorizar su uso.
					</p>
				)}
				{step === 7 && (
					<>
						<label className="row">
							Efectivo
							<input
								type="checkbox"
								checked={config.cash === "yes"}
								onChange={(e) =>
									change("cash", e.target.checked ? "yes" : "no")
								}
							/>
						</label>
						<p>El recaudo en efectivo se registra al entregar.</p>
					</>
				)}
				{step === 8 && (
					<>
						<p>Vincula una cuenta de prueba independiente para esta empresa.</p>
						<a
							className="btn alt"
							href="/dugo/portal/app/integrations/whatsapp"
							target="_blank"
							rel="noreferrer"
						>
							Vincular WhatsApp
						</a>
					</>
				)}
				{step === 9 && (
					<p>
						La conversación de prueba requiere conectar el agente y el número de
						la empresa.
					</p>
				)}
				{step === 10 && (
					<>
						{[
							"city",
							"phone",
							"hours",
							"coverage",
							"minimum",
							"services",
							"agent",
							"cash",
						].map((k) => (
							<div key={k}>
								{groups.find((g) => g[k])?.[k] || "Efectivo"} ·{" "}
								{config[k] && config[k] !== "no" ? "Registrado" : "Pendiente"}
							</div>
						))}
						<p>Activación pendiente de WhatsApp e IA</p>
					</>
				)}
				<div role="status">{msg}</div>
				<div className="row">
					{step > 2 && (
						<button
							type="button"
							className="alt"
							onClick={() => void next(step - 1)}
						>
							Atrás
						</button>
					)}
					<button type="submit">
						{step === 10 ? "Ver panel" : "Guardar y seguir"}
					</button>
				</div>
				<button
					type="button"
					className="alt"
					onClick={() =>
						void save(config, step).then(() => {
							if (!blocked.current) go("/app");
						})
					}
				>
					Guardar y salir
				</button>
			</form>
		</section>
	);
}
