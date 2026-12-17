import { useEffect, useState } from "react";
import { db, base, type Company } from "./client";
type Trial = {
	ref: string;
	phone: string;
	step: number;
	can: boolean;
	expires: string;
	chat: string;
	client: string;
	events: {
		at: string;
		text: string;
		status: string | null;
		body: string | null;
	}[];
};
const states = [
	"Por aprobar",
	"Asignado",
	"Aceptado",
	"Recogido",
	"En camino",
	"Entregado",
];
const actions = [
	"",
	"Aceptar como Nico",
	"Marcar recogida",
	"Iniciar recorrido",
	"Confirmar entrega simulada",
];
const status: Record<string, string> = {
	sent: "Enviado",
	queued: "En cola",
	sending: "Enviando",
	blocked: "Bloqueado",
	uncertain: "Sin confirmar",
};
export function TrialRoute({ company }: { company: Company }) {
	const [r, set] = useState<Trial | null>(null),
		[busy, lock] = useState(false),
		[err, say] = useState("");
	const id = company.tenant_id;
	useEffect(() => {
		const client = db;
		if (!client || !["ADMIN", "OWNER"].includes(company.role)) return;
		let live = true,
			timer: ReturnType<typeof setTimeout>;
		async function read() {
			const result = await client!.rpc("dugo_route_test", { company: id });
			if (!live) return;
			if (result.error) {
				say("No se pudo actualizar el recorrido");
				timer = setTimeout(read, 15000);
				return;
			}
			const row = result.data as Trial | null;
			set((old) =>
				old && row && old.events.length > row.events.length ? old : row,
			);
			if (row) timer = setTimeout(read, 7000);
		}
		void read();
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [id, company.role]);
	if (!r) return null;
	const expired = r.step === 0 && Date.parse(r.expires) < Date.now();
	const advance = async (repeat = false) => {
		if (!db || busy) return;
		lock(true);
		say("");
		try {
			const res = repeat
				? await db.rpc("dugo_repeat_trial", {
						company: id,
						previous_ref: r.ref,
					})
				: await db.rpc("dugo_route_test", {
						company: id,
						expected: r.step,
					});
			if (res.error)
				say(
					"El paso no se registró. Comprueba la conexión de WhatsApp y el estado actual.",
				);
			else set(res.data);
		} finally {
			lock(false);
		}
	};
	return (
		<details className="trialRoute" open>
			<summary>
				<strong>Prueba · {r.ref}</strong>　Llaves · La Castellana → Centro　
				<span>{expired ? "Vencido" : states[r.step] || "Rechazado"}</span>
			</summary>
			<div className="trialGrid">
				<div>
					<b>Nico · Moto de prueba</b>
					<p>$8.000 COP simulados · Sin movimiento en caja</p>
					<p>
						Aprobador +{r.phone} ·{" "}
						{r.step < 0
							? "Rechazado"
							: r.step > 0
								? "Pago simulado aprobado"
								: expired
									? "Plazo vencido"
									: "Pendiente por WhatsApp"}
					</p>
					{r.step === 0 && !expired && (
						<p>
							En WhatsApp, toca <strong>Aprobar</strong> o{" "}
							<strong>Rechazar</strong> en el teléfono del aprobador.
						</p>
					)}
					{r.can && (expired || r.step === 5 || r.step === -1) && (
						<button
							type="button"
							disabled={busy}
							onClick={() => void advance(true)}
						>
							Enviar nueva prueba por WhatsApp
						</button>
					)}
					{r.can && actions[r.step] && (
						<button
							type="button"
							disabled={busy}
							onClick={() => void advance()}
						>
							{busy ? "Guardando…" : actions[r.step]}
						</button>
					)}
					{err && <p role="alert">{err}</p>}
					<div className="trialLinks">
						<a href={base + "/app/conversations/" + r.client}>
							Chat del cliente ↗
						</a>
						<a href={base + "/app/conversations/" + r.chat}>
							Chat de aprobación ↗
						</a>
					</div>
				</div>
				<div aria-live="polite">
					{r.events.map((e) => (
						<div className="trialEvent" key={e.at}>
							<b>
								{new Date(e.at).toLocaleTimeString("es-CO", {
									hour: "2-digit",
									minute: "2-digit",
									timeZone: "America/Bogota",
								})}{" "}
								· {e.text}
							</b>
							{e.body && (
								<p>
									{status[e.status || ""] || e.status} · {e.body}
								</p>
							)}
						</div>
					))}
				</div>
			</div>
		</details>
	);
}
