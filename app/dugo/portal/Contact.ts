type ChatRef = { jid: string; phone?: string | null };
export function digits(c?: ChatRef) {
	const n =
		c?.phone || c?.jid.match(/^(\d+)(?::\d+)?@s\.whatsapp\.net$/)?.[1] || "";
	return /^[1-9]\d{6,14}$/.test(n) ? n : "";
}
export function label(c: ChatRef) {
	const p = digits(c);
	return p ? "+" + p : "Teléfono no disponible";
}
