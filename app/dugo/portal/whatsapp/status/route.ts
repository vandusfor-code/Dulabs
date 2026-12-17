export const dynamic = "force-dynamic";
export async function GET() {
	let ok = false;
	try {
		const r = await fetch("https://dugo-whatsapp.onrender.com/salud", {
			cache: "no-store",
			redirect: "error",
			signal: AbortSignal.timeout(12000),
		});
		ok = r.ok && (await r.json()).ok === true;
	} catch {}
	return Response.json(
		{ ok },
		{ status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
	);
}
