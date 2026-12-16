import Portal from "../Portal";
import "../dugo.css";
export const metadata = {
	title: "DuGo · Operación",
	manifest: "/dugo/portal/app.webmanifest",
	appleWebApp: { capable: true, title: "DuGo" },
	icons: { apple: "/dugo/portal/icon-180.png", icon: "/dugo/portal/icon-192.png" },
	robots: { index: false, follow: false },
};
export default function Page() {
	return <Portal />;
}
