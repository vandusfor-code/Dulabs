import { useCallback, useEffect, useRef, useState } from "react";
import { db } from "./client";
import type { Delivery } from "./Operations";

type Note = { id: string; detail: string; reported_at: string };
export function Incidents({
	company,
	job,
	rider = false,
}: {
	company: string;
	job: Delivery;
	rider?: boolean;
}) {
	const [rows, show] = useState<Note[] | null>(null),
		[error, warn] = useState(""),
		[text, edit] = useState(""),
		[busy, lock] = useState(false),
		[saved, ack] = useState(false);
	const ref = useRef("");
	const active =
		rider &&
		["ACCEPTED", "GOING_TO_PICKUP", "PICKED_UP", "IN_TRANSIT"].includes(
			job.state,
		);
	const counter = useRef(0);
	const read = useCallback(
		async (signal?: AbortSignal) => {
			const turn = ++counter.current;
			if (!db) return;
			const r = await db
				.from("delivery_incidents")
				.select("id,detail,reported_at")
				.eq("tenant_id", company)
				.eq("delivery_id", job.id)
				.order("reported_at", { ascending: false });
			if (signal?.aborted || turn !== counter.current) return;
			if (r.error) warn("No se pudo consultar el historial de incidencias.");
			else show(r.data);
		},
		[company, job.id],
	);
	useEffect(() => {
		const ctrl = new AbortController();
		const timer = setTimeout(() => void read(ctrl.signal), 0);
		return () => {
			clearTimeout(timer);
			ctrl.abort();
		};
	}, [read]);
	async function send() {
		if (!db || !active || busy || text.trim().length < 8) return;
		lock(true);
		warn("");
		ack(false);
		ref.current ||= crypto.randomUUID();
		try {
			const r = await db.rpc("dugo_incident", {
				company,
				job: job.id,
				nonce: ref.current,
				description: text.trim(),
			});
			if (r.error || r.data !== ref.current) throw Error();
			edit("");
			ref.current = "";
			ack(true);
			void read();
		} catch {
			warn(
				"No se pudo confirmar el registro. Actualiza el historial antes de volver a intentar.",
			);
		} finally {
			lock(false);
		}
	}
	return (
		<details className="incidentLog">
			<summary>
				{active ? "Reportar incidencia" : "Incidencias internas"}{" "}
				{rows?.length ? `(${rows.length})` : ""}
			</summary>
			<p>
				La oficina y el autor pueden leer el reporte. El cliente no ve estas
				notas. El servicio conserva su estado.
			</p>
			{error && <p role="alert">{error}</p>}
			{saved && (
				<p role="status">Incidencia registrada. El servicio sigue activo.</p>
			)}
			{active && (
				<form
					onSubmit={(e) => {
						e.preventDefault();
						void send();
					}}
				>
					<label>
						Detalle de la incidencia
						<textarea
							required
							minLength={8}
							maxLength={1000}
							value={text}
							disabled={busy}
							onChange={(e) => {
								ref.current = "";
								ack(false);
								edit(e.target.value);
							}}
						/>
					</label>
					<button type="submit" disabled={busy || text.trim().length < 8}>
						{busy ? "Registrando…" : "Registrar incidencia"}
					</button>
				</form>
			)}
			{!rows && !error && <p>Consultando historial…</p>}
			{rows?.length === 0 && <p>Aún no hay incidencias.</p>}
			{rows?.map((item) => (
				<div key={item.id}>
					<small>
						{new Date(item.reported_at).toLocaleString("es-CO", {
							timeZone: "America/Bogota",
						})}
					</small>
					<p>{item.detail}</p>
				</div>
			))}
			<button
				type="button"
				className="alt"
				disabled={busy}
				onClick={() => {
					warn("");
					void read();
				}}
			>
				Actualizar historial
			</button>
		</details>
	);
}
