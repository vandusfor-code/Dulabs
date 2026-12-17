import "../rider-tokens.css";
import Portal from "../Portal";
import "../dugo.css";
export const metadata = {
	title: "DuGo · Operación",
	openGraph: {
		title: "DuGo by DuLabs",
		description: "Envíos, mensajería y diligencias",
		images: ["https://www.dulabs.co/dugo/portal/branding/share.png"],
	},
	manifest: "/dugo/portal/app.webmanifest",
	appleWebApp: { capable: true, title: "DuGo" },
	icons: {
		apple: "/dugo/portal/branding/icon-180.png",
		icon: "/dugo/portal/branding/icon-32.png",
	},
	robots: { index: false, follow: false },
};
export default function Page() {
	return <Portal />;
}
