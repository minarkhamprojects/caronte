// explain.mjs — Une reglas + definiciones y arma el mensaje de aprobación.
//
// explain(action)               -> definiciones que aplican, ordenadas por nivel.
// renderApprovalMessage(action) -> texto completo para Telegram.
//
// Nada de esto lo genera el modelo del hilo: definiciones fijas + reglas fijas.

import { DEFINICIONES, NIVEL_ORDEN } from "./definiciones.mjs";
import { reglas } from "./reglas.mjs";

const EMOJI = { rojo: "🔴", amarillo: "🟡", blanco: "⚪" };

// Límite de Telegram para sendMessage. Margen bajo 4096 por emojis/entities.
const TG_LIMIT = 4000;

// -> [{ def, detalle: [] }], rojo primero, luego amarillo, luego blanco.
export function explain(action) {
  const { defs, detalles } = reglas(action);
  return defs
    .map((id) => ({ def: DEFINICIONES[id] || DEFINICIONES.NO_RECONOCIDO, detalle: detalles[id] || [] }))
    .sort((a, b) => NIVEL_ORDEN[a.def.nivel] - NIVEL_ORDEN[b.def.nivel]);
}

// Arma el mensaje. `withExpl=false` omite la EXPLICACIÓN estática (nunca el
// comando ni los detalles → esos son la fuente de verdad).
function compose(action, withExpl) {
  const items = explain(action);
  const cmd = action.command || `${action.tool} → ${(action.paths || []).join(", ")}`;

  // 1) COMANDO EXACTO — arriba, en bloque, sin truncar ni reformatear.
  const box =
    "┌──────────────────────────────\n" +
    cmd.split("\n").map((l) => "│ " + l).join("\n") +
    "\n└──────────────────────────────";

  // 2+3) Cada definición: TÍTULO + explicación (estática) y DETALLE (crudo).
  const blocks = items.map(({ def, detalle }) => {
    const title = `${EMOJI[def.nivel]} ${def.titulo}`;
    const expl = withExpl ? `\n   ${def.explicacion}` : "";
    const det = detalle.length ? "\n" + detalle.map((l) => `   → ${l}`).join("\n") : "";
    return title + expl + det;
  }).join("\n\n");

  return (
    `🟠 Caronte quiere ejecutar en: ${action.host}\n` +
    `📂 ${action.cwd || "(cwd del servidor)"}\n\n` +
    `${box}\n\n` +
    `${blocks}\n\n` +
    `Aprueba solo si TÚ lo pediste.`
  );
}

export function renderApprovalMessage(action, limit = TG_LIMIT) {
  const full = compose(action, true);
  if (full.length <= limit) return full;
  // Excede: se cae la EXPLICACIÓN, jamás el comando ni los detalles.
  // Si aun sin explicaciones excede (comando/detalles enormes), se devuelve así:
  // el approver fail-closes si Telegram lo rechaza — nunca mutilamos el comando.
  return compose(action, false);
}
