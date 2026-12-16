import { createClient } from "@supabase/supabase-js";
export const base = "/dugo/portal";
export const url = process.env.NEXT_PUBLIC_DUGO_URL;
const key = process.env.NEXT_PUBLIC_DUGO_KEY;
export const db =
	url && key
		? createClient(url, key, { auth: { storageKey: "dugo-session-v1" } })
		: null;
export function go(path = "") {
	location.assign(base + path);
}
export type Config = Record<string, string>;
export type Company = {
	tenant_id: string;
	role: string;
	tenants: { name: string };
};
export function fail(err: unknown) {
	return err instanceof Error
		? err.message
		: "No se pudo completar la operación. Revisa tus permisos o vuelve a intentarlo.";
}
