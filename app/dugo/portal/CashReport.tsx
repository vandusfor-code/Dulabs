import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { type Company, db } from "./client";
import { useOffice } from "./Desktop";
import type { Delivery } from "./Operations";

const total = z.number().int().nonnegative().safe();
const schema = z.object({
	date: z.string(),
	currency: z.literal("COP"),
	count: total,
	gross: total,
	cash: total,
	courier_earnings: total,
	differences: total,
});
const cop = (v: number) =>
	new Intl.NumberFormat("es-CO", {
		style: "currency",
		currency: "COP",
		maximumFractionDigits: 0,
	}).format(v);
const bogota = (value: string) =>
	new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Bogota" }).format(
		new Date(value),
	);
export function CashReport({
	company,
	jobs,
	cards,
}: {
	company: Company;
	jobs: Delivery[];
	cards: (list: Delivery[]) => React.ReactNode;
}) {
	const summary = useOffice() && location.search === "?view=resumen";
	const [day, pick] = useState(() => bogota(new Date().toISOString()));
	const [report, set] = useState<z.infer<typeof schema> | null>(null),
		[error, warn] = useState("");
	const latest = useRef(0);
	const permitted = ["OWNER", "ADMIN"].includes(company.role);
	const load = useCallback(
		async (signal?: AbortSignal) => {
			const turn = ++latest.current;
			set(null);
			warn("");
			if (!db || !permitted || !day) return;
			try {
				const r = await db.rpc("dugo_cash_summary", {
					company: company.tenant_id,
					day_date: day,
				});
				if (signal?.aborted || turn !== latest.current) return;
				const valid = schema.safeParse(r.data);
				if (r.error || !valid.success || valid.data.date !== day) throw Error();
				set(valid.data);
			} catch {
				if (!signal?.aborted && turn === latest.current)
					warn(
						"No se pudo consultar la caja. Comprueba la conexión e inténtalo de nuevo.",
					);
			}
		},
		[company.tenant_id, permitted, day],
	);
	const entries = jobs.filter(
		(j) => j.payments?.collected_at && bogota(j.payments.collected_at) === day,
	);
	const stamp = entries.map((j) => j.id).join(",");
	useEffect(() => {
		const ctrl = new AbortController();
		const timer = setTimeout(() => void load(ctrl.signal), stamp ? 60 : 0);
		return () => {
			clearTimeout(timer);
			ctrl.abort();
		};
	}, [stamp, load]);
	if (!permitted)
		return (
			<p role="alert">
				Solo los propietarios y administradores pueden consultar la caja.
			</p>
		);
	function download() {
		if (!report || report.date !== day) return;
		const row = [
			day,
			report.currency,
			report.count,
			report.gross,
			report.cash,
			report.courier_earnings,
			report.differences,
		];
		const url = URL.createObjectURL(
			new Blob(
				[
					"\uFEFFFecha;Moneda;Recaudos;Bruto;Efectivo;Ganancias reparto;Registros con diferencia\r\n",
					row.join(";"),
					"\r\n",
				],
				{ type: "text/csv;charset=utf-8" },
			),
		);
		const link = document.createElement("a");
		link.href = url;
		link.download = `DuGo-caja-${day}.csv`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	return (
		<section className="slim finance">
			<h1>{summary ? "Reportes" : "Caja diaria"}</h1>
			<label>
				Fecha de recaudo · Bogotá
				<input
					type="date"
					value={day}
					onChange={(e) => {
						set(null);
						pick(e.target.value);
					}}
				/>
			</label>
			{error && <p role="alert">{error}</p>}
			{!day ? (
				<p>Selecciona una fecha.</p>
			) : !error && !report ? (
				<p role="status">Consultando recaudos…</p>
			) : null}
			{report && day === report.date && (
				<>
					<article className="box balance" key={day}>
						<small>Efectivo registrado · COP</small>
						<h2>{cop(report.cash)}</h2>
						<p>Recaudos · {report.count}</p>
						<p>Valor bruto · {cop(report.gross)}</p>
						<p>Ganancias de reparto · {cop(report.courier_earnings)}</p>
						<p>Registros con diferencias · {report.differences}</p>
						{report.count !== entries.length && (
							<p role="alert">
								El detalle visible está incompleto. El resumen proviene de todos
								los recaudos del día.
							</p>
						)}
						<button className="alt" type="button" onClick={download}>
							Descargar resumen CSV
						</button>
					</article>
					<h2>{summary ? "Detalle del reporte" : "Movimientos"}</h2>
					{report.count === 0 ? (
						<p>Sin recaudos en esta fecha.</p>
					) : (
						cards(entries)
					)}
				</>
			)}
			<button
				type="button"
				className="alt"
				disabled={!day}
				onClick={() => void load()}
			>
				Actualizar caja
			</button>
		</section>
	);
}
