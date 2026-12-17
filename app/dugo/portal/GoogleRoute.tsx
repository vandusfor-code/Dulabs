import { useState } from "react";
export function GoogleRoute({
	origin,
	destination,
}: {
	origin: string;
	destination: string;
}) {
	const [show, set] = useState(false);
	const key = process.env.NEXT_PUBLIC_DUGO_MAPS_EMBED?.trim();
	if (!origin || !destination) return null;
	const params = new URLSearchParams({
		origin,
		destination,
		mode: "driving",
		region: "co",
		language: "es",
	});
	const external =
		"https://www.google.com/maps/dir/?api=1&" +
		new URLSearchParams({ origin, destination, travelmode: "driving" });
	return (
		<div style={{ width: "100%", textAlign: "center" }}>
			{key && show && (
				<iframe
					title="Ruta sugerida de Google Maps"
					style={{
						border: 0,
						borderRadius: 18,
						width: "100%",
						height: 260,
						display: "block",
					}}
					referrerPolicy="strict-origin-when-cross-origin"
					allowFullScreen
					src={
						"https://www.google.com/maps/embed/v1/directions?" +
						params +
						"&key=" +
						encodeURIComponent(key)
					}
				/>
			)}
			{key && (
				<button
					type="button"
					className="btn alt"
					onClick={() => set(!show)}
					aria-expanded={show}
				>
					{show ? "Cerrar mapa" : "Ver ruta en Google Maps"}
				</button>
			)}
			{(!key || show) && (
				<a
					style={{ display: "block", padding: 10, textDecoration: "underline" }}
					href={external}
					target="_blank"
					rel="noreferrer"
				>
					Abrir recorrido en Google Maps
				</a>
			)}
		</div>
	);
}
