import { z } from "zod";
const integer = z.int().nonnegative().max(90000000);
const rule = z.object({
	version: z.uuid(),
	minimum: integer,
	includedMeters: integer,
	perKm: integer,
	maxMeters: integer,
	roundTo: integer.min(1),
	night: integer,
	holiday: integer,
	stop: integer,
	waitingMinute: integer,
});
const request = z.object({
	meters: integer.nullable(),
	night: z.boolean(),
	holiday: z.boolean(),
	extraStops: integer,
	waitingMinutes: integer,
	surcharge: integer,
	fixed: integer.optional(),
	manual: z.boolean(),
});
export function quote(
	config: z.input<typeof rule>,
	input: z.input<typeof request>,
) {
	const r = rule.parse(config),
		q = request.parse(input);
	if (q.manual || q.meters === null || q.meters > r.maxMeters)
		return { manual: true as const };
	const amounts = {
		base: q.fixed ?? r.minimum,
		distance:
			q.fixed === undefined
				? Math.ceil((Math.max(0, q.meters - r.includedMeters) * r.perKm) / 1000)
				: 0,
		night: q.night ? r.night : 0,
		holiday: q.holiday ? r.holiday : 0,
		stops: q.extraStops * r.stop,
		waiting: q.waitingMinutes * r.waitingMinute,
		service: q.surcharge,
	};
	const subtotal = Object.values(amounts).reduce((a, b) => a + b, 0);
	const total = Math.ceil(subtotal / r.roundTo) * r.roundTo;
	if (!Number.isSafeInteger(total)) throw Error("Monto fuera de rango");
	return {
		manual: false as const,
		amounts,
		total,
		rounding: total - subtotal,
		rule: r,
		request: q,
		currency: "COP",
	};
}
export const transitions = {
	DRAFT: ["QUOTED", "CANCELLED"],
	QUOTED: ["CONFIRMED", "CANCELLED"],
	CONFIRMED: ["AWAITING_PAYMENT", "PENDING_ASSIGNMENT", "CANCELLED"],
	AWAITING_PAYMENT: ["PENDING_ASSIGNMENT", "CANCELLED"],
	PENDING_ASSIGNMENT: ["ASSIGNED", "CANCELLED"],
	ASSIGNED: ["ACCEPTED", "PENDING_ASSIGNMENT", "CANCELLED"],
	ACCEPTED: ["GOING_TO_PICKUP", "PENDING_ASSIGNMENT", "CANCELLED"],
	GOING_TO_PICKUP: ["PICKED_UP", "FAILED", "CANCELLED"],
	PICKED_UP: ["IN_TRANSIT", "FAILED"],
	IN_TRANSIT: ["DELIVERED", "FAILED"],
	DELIVERED: [],
	FAILED: [],
	CANCELLED: [],
};
type Status = keyof typeof transitions;
export function transition(
	from: Status,
	to: Status,
	context: { actor: string; source: string; reason: string },
) {
	const allowed: string[] = transitions[from];
	if (!allowed.includes(to)) throw Error("Transición inválida");
	return {
		from,
		to,
		...z
			.object({
				actor: z.uuid(),
				source: z.string().trim().min(1),
				reason: z.string().trim().min(1),
			})
			.parse(context),
		at: new Date().toISOString(),
	};
}

