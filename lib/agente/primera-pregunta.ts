/**
 * LA PRIMERA PREGUNTA no se pierde.
 *
 * Un contacto nuevo que escribe «hola, ¿tienen aretes?» recibe la pregunta fija de la modalidad (detal o por mayor). Antes, al tocar «Compra al detal» le salía el menú y tenía que
 * repetir lo que ya había dicho. Ahora lo CONCRETO que escribió (un producto, una referencia o un tema; ver traeConsulta) se recuerda en la memoria de la conversación y se contesta apenas elige
 * detal. Al elegir por mayor nada cambia: sigue la bienvenida del negocio y, si conversa el modelo, ya ve esa pregunta en el historial.
 */
import { MAX_RECENT_WAMIDS, type ConversationState } from "@/lib/agente/estado";
import { traeConsulta } from "@/lib/agente/lenguaje/interpretar";
import type { Vocabulario } from "@/lib/agente/perfil-negocio";

/** Pasado este tiempo, una pregunta guardada ya no se contesta sola: se muestra el menú. */
export const PRIMERA_PREGUNTA_VIGENCIA_MS = 12 * 60 * 60 * 1000;
const MAX_TEXTO = 500;

export type PrimeraPregunta = NonNullable<ConversationState["preguntaPendiente"]>;

export function preguntaVigente(state: ConversationState, ahoraMs: number): PrimeraPregunta | null {
  const p = state.preguntaPendiente;
  if (!p) return null;
  const edad = ahoraMs - Date.parse(p.at);
  return edad >= 0 && edad <= PRIMERA_PREGUNTA_VIGENCIA_MS ? p : null;
}

export function olvidarPregunta(state: ConversationState): ConversationState {
  if (!state.preguntaPendiente) return state;
  const resto = { ...state };
  delete resto.preguntaPendiente;
  return resto;
}

/** Al preguntar la modalidad: suma lo concreto que escribió. Un saludo o un «?» no borran lo que ya había preguntado. */
export function anotarPregunta(
  state: ConversationState,
  mensaje: { text: string; wamids: readonly string[]; hayReferencias: boolean; vocabulario: Vocabulario; ahoraMs: number },
): ConversationState {
  const previa = preguntaVigente(state, mensaje.ahoraMs);
  if (!traeConsulta(mensaje.text, mensaje.vocabulario, mensaje.hayReferencias)) return previa ? state : olvidarPregunta(state);
  const text = [previa?.text, mensaje.text.trim()].filter(Boolean).join("\n").slice(-MAX_TEXTO);
  const wamids = [...(previa?.wamids ?? []), ...mensaje.wamids.map((w) => w.slice(0, 200))].slice(-MAX_RECENT_WAMIDS);
  return { ...state, preguntaPendiente: { text, wamids, at: new Date(mensaje.ahoraMs).toISOString() } };
}
