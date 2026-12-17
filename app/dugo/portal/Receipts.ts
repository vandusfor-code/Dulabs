import { useEffect, useState } from "react";
import { db } from "./client";
export const remote = process.env.NEXT_PUBLIC_DUGO_SIGNALS !== "disabled";
export async function saveReceipts(company: string, ids: string[]) {
	if (!remote || !db || !ids.length) return;
	const { error } = await db.from("dugo_receipts").upsert(
		Array.from(new Set(ids)).map((event_key) => ({
			tenant_id: company,
			event_key,
		})),
		{ ignoreDuplicates: true, onConflict: "tenant_id,user_id,event_key" },
	);
	return !error;
}
export function useReceipts(company: string) {
	const [seen, set] = useState<string[]>([]);
	useEffect(() => {
		const client = db;
		if (!company || !client || !remote) return;
		let open = true;
		async function get() {
			if (!client || document.hidden) return;
			const r = await client
				.from("dugo_receipts")
				.select("event_key")
				.eq("tenant_id", company)
				.order("seen_at", { ascending: false })
				.limit(1000);
			if (open && !r.error) set(r.data.map((i) => i.event_key));
		}
		void get();
		const timer = setInterval(get, 30000);
		document.addEventListener("visibilitychange", get);
		return () => {
			open = false;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", get);
		};
	}, [company]);
	return seen;
}
