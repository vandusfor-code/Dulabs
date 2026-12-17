import { ArrowRight, ChevronRight, Navigation, Package } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { base } from "./client";
export function Brand() {
	return (
		<Image
			className="duBrand"
			unoptimized
			priority
			src={base + "/branding/dugo-dark.svg"}
			width={140}
			height={30}
			alt="DuGo"
		/>
	);
}
export function Launch() {
	const [show, set] = useState(false);
	useEffect(() => {
		try {
			if (
				sessionStorage.getItem("dugo:launch") ||
				matchMedia("(prefers-reduced-motion: reduce)").matches
			)
				return;
			sessionStorage.setItem("dugo:launch", "1");
			set(true);
			const id = setTimeout(() => set(false), 980);
			return () => clearTimeout(id);
		} catch {}
	}, []);
	return show ? (
		<div className="duLaunch" aria-hidden="true">
			<Brand />
		</div>
	) : null;
}
export function Avatar({ name }: { name: string }) {
	return (
		<span className="avatar rAvatar">
			{name
				.trim()
				.split(/\s+/)
				.slice(0, 2)
				.map((w) => w[0])
				.join("")
				.toUpperCase()}
		</span>
	);
}
export function RouteHint({ dest }: { dest?: string }) {
	return (
		<div className="routeHint">
			<Navigation />
			<div>
				<b>{dest || "Seguimiento por etapas"}</b>
				<small>Sin ubicación GPS ni hora estimada</small>
			</div>
			{dest && (
				<a
					className="btn alt"
					href={
						"https://www.google.com/maps/dir/?api=1&destination=" +
						encodeURIComponent(dest)
					}
					target="_blank"
					rel="noreferrer"
				>
					Navegar
				</a>
			)}
		</div>
	);
}
export function Empty({ title }: { title: string }) {
	return (
		<div className="empty">
			<Package />
			{title}
		</div>
	);
}
export function Metric({
	label,
	value,
	to,
}: {
	label: string;
	value: number | string;
	to: string;
}) {
	return (
		<a className="metric" href={base + to}>
			<small>{label}</small>
			<b key={value}>{value}</b>
			<ChevronRight size={17} />
		</a>
	);
}
export function Loading() {
	return (
		<div className="shimmer" role="status" aria-label="Cargando">
			<i />
			<i />
			<i />
		</div>
	);
}
export function ask(message: string) {
	return new Promise<boolean>((resolve) => {
		const modal = document.createElement("dialog");
		modal.className = "duConfirm";
		const title = document.createElement("h2");
		title.textContent = message;
		const cancel = document.createElement("button"),
			ok = document.createElement("button");
		cancel.textContent = "Volver";
		ok.textContent = "Confirmar";
		cancel.onclick = () => modal.close();
		ok.onclick = () => modal.close("ok");
		modal.append(title, cancel, ok);
		modal.onclose = () => {
			modal.remove();
			resolve(modal.returnValue === "ok");
		};
		document.body.append(modal);
		modal.showModal();
	});
}
const steps = [
	"Tipo de envío",
	"Cliente",
	"Recogida",
	"Entrega",
	"Información del paquete",
	"Cotización",
	"Método de pago",
	"Confirmación",
];
export function Wizard({
	children,
	review,
}: {
	children: React.ReactNode;
	review: React.ReactNode;
}) {
	const [step, go] = useState(0),
		[summary, set] = useState<string[]>([]),
		ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (step > 0) ref.current?.querySelector("h2")?.focus();
		window.scrollTo(0, 0);
	}, [step]);
	function advance() {
		const form = ref.current?.closest("form");
		if (!form) return;
		for (const field of form.querySelectorAll<HTMLInputElement>(
			"fieldset:not([hidden]) input,fieldset:not([hidden]) select",
		))
			if (!field.reportValidity()) return;
		const data = new FormData(form);
		set(
			[
				"service",
				"customer",
				"origin",
				"destination",
				"notes",
				"price",
				"earning",
				"phone",
			].map((k) => String(data.get(k) || "")),
		);
		go(step + 1);
	}
	return (
		<div ref={ref} className="wizard" data-step={step}>
			<small>Paso {step + 1} de 8</small>
			<progress value={step + 1} max={8} />
			<h2 tabIndex={-1} key={step}>
				{steps[step]}
			</h2>
			{Array.isArray(children) &&
				children.map((child, i) => (
					<fieldset hidden={step !== i} key={steps[i]}>
						{child}
					</fieldset>
				))}
			{step === 7 && (
				<>
					<div className="summary">
						{steps.slice(0, 7).map((s, i) => (
							<button type="button" key={s} onClick={() => go(i)}>
								<span>
									<small>{s}</small>
									{i === 6
										? "Efectivo"
										: i === 5
											? "$" +
												Number(summary[5]).toLocaleString("es-CO") +
												" · Reparto $" +
												Number(summary[6]).toLocaleString("es-CO")
											: i === 1
												? `${summary[1]} · ${summary[7]}`
												: summary[i] || "Sin instrucciones"}
								</span>
								<ChevronRight />
							</button>
						))}
					</div>
					{review}
				</>
			)}
			<div className="row">
				{step > 0 && (
					<button type="button" className="alt" onClick={() => go(step - 1)}>
						Atrás
					</button>
				)}
				{step < 7 && (
					<button type="button" className="advance" onClick={advance}>
						Continuar <ArrowRight />
					</button>
				)}
			</div>
		</div>
	);
}
