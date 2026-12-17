import type { Delivery } from "./Operations";
import type { Cue } from "./SoundManager";
export const pending = (j: Delivery, now: number) =>
	j.state === "ASSIGNED" && Date.parse(j.offer_until) > now;
export function remaining(until: string, now: number) {
	const n = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000)) || 0;
	return [Math.floor(n / 60), n % 60]
		.map((x) => String(x).padStart(2, "0"))
		.join(":");
}
export const titles: Record<string, string> = {
	ASSIGNED: "Nueva solicitud",
	ACCEPTED: "Servicio aceptado",
	GOING_TO_PICKUP: "En camino a recoger",
	PICKED_UP: "Recogido",
	IN_TRANSIT: "En camino a entregar",
	DELIVERED: "Entregado",
	CANCELLED: "Cancelado",
	FAILED: "Entrega fallida",
};
export const keyOf = (j: Delivery) => [j.id, j.state, j.updated_at].join(":");
export type Alert = {
	id: string;
	job: string;
	title: string;
	body: string;
	path: string;
	cue: Cue;
	priority: number;
	at: number;
	until: number;
};
export function activity(j: Delivery, now: number): Alert {
	const expired = j.state === "ASSIGNED" && !pending(j, now);
	const cue: Cue =
		expired || j.state === "CANCELLED"
			? "cancel"
			: j.state === "ASSIGNED"
				? "offer"
				: j.state === "FAILED"
					? "incident"
					: j.state === "ACCEPTED"
						? "assign"
						: "ok";
	return {
		id: expired ? `${keyOf(j)}:expired` : keyOf(j),
		job: j.id,
		title: expired ? "Oferta vencida" : (titles[j.state] ?? "Cambio de estado"),
		body: `DG-${j.code} · ${j.service}${j.state === "IN_TRANSIT" && !j.payments?.collected_at ? " · Recaudo pendiente" : ""}`,
		path: `/courier/deliveries/${j.id}`,
		cue,
		priority: cue === "offer" ? 5 : cue === "incident" ? 4 : 2,
		at: expired ? Date.parse(j.offer_until) : Date.parse(j.updated_at),
		until:
			cue === "offer"
				? Date.parse(j.offer_until)
				: Date.parse(j.updated_at) + 86400000,
	};
}
export function changes(old: Delivery[], jobs: Delivery[], now: number) {
	const previous = new Map(old.map((j) => [j.id, j]));
	const next = new Set(jobs.map((j) => j.id));
	const events = jobs
		.filter((j) => {
			const prev = previous.get(j.id);
			return (
				!prev || prev.state !== j.state || prev.offer_until !== j.offer_until
			);
		})
		.map((j) => activity(j, now));
	for (const j of old)
		if (!next.has(j.id) && j.state === "ASSIGNED")
			events.push({
				...activity(j, now),
				id: `${keyOf(j)}:removed`,
				title: "Oferta retirada",
				path: "/courier/deliveries",
				body: `DG-${j.code} · Ya no está disponible`,
				at: now,
				until: now + 86400000,
				cue: "cancel",
				priority: 3,
			});
	return events.sort((a, b) => b.priority - a.priority);
}
