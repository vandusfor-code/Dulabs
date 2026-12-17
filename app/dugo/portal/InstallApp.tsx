"use client";
import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface InstallEvent extends Event {
	prompt(): Promise<void>;
}

export function InstallApp() {
	const pending = useRef<InstallEvent | null>(null);
	const help = useRef<HTMLDialogElement>(null);
	const [hidden, setHidden] = useState(true);
	const [guide, setGuide] = useState("");

	useEffect(() => {
		const standalone = window.matchMedia("(display-mode: standalone)");
		const installed = () => {
			pending.current = null;
			help.current?.close();
			setHidden(true);
		};
		const ready = (event: Event) => {
			event.preventDefault();
			pending.current = event as InstallEvent;
		};
		if (
			standalone.matches ||
			(navigator as Navigator & { standalone?: boolean }).standalone
		)
			return;
		const frame = requestAnimationFrame(() => setHidden(false));
		window.addEventListener("beforeinstallprompt", ready);
		window.addEventListener("appinstalled", installed);
		return () => {
			cancelAnimationFrame(frame);
			window.removeEventListener("beforeinstallprompt", ready);
			window.removeEventListener("appinstalled", installed);
		};
	}, []);

	async function install() {
		const event = pending.current;
		pending.current = null;
		if (event) {
			try {
				await event.prompt();
				return;
			} catch {
				// El navegador puede invalidar la solicitud al cambiar de pestaña.
			}
		}
		const ios =
			/iPhone|iPad|iPod/.test(navigator.userAgent) ||
			(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
		setGuide(
			ios
				? "Abre DuGo en Safari, toca Compartir y elige Agregar a inicio. Activa Abrir como app si aparece y toca Agregar."
				: /Android/i.test(navigator.userAgent)
					? "Abre DuGo en Chrome. Toca el menú ⋮ y elige Agregar a la pantalla principal. Selecciona Instalar o Crear acceso directo."
					: "En Chrome o Edge, busca el ícono de instalación en la barra de direcciones o la opción Instalar en el menú del navegador. En Safari para Mac, usa Archivo → Añadir al Dock.",
		);
		help.current?.showModal();
	}

	if (hidden) return null;
	return (
		<>
			<button className="alt installApp" type="button" onClick={install}>
				<Download size={17} aria-hidden="true" /> Instalar app
			</button>
			<dialog className="installHelp" ref={help} aria-label="Instalar DuGo">
				<h2>Instalar DuGo</h2>
				<p>{guide}</p>
				<button type="button" onClick={() => help.current?.close()}>
					Entendido
				</button>
			</dialog>
		</>
	);
}
