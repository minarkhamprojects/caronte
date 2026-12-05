// audit.mjs — Bitácora append-only, un JSON por línea.
//
// Vive en una ruta FUERA del alcance de las tools del servidor: la ruta se marca
// como ROJA en security.mjs, así que read_text/write_file/run_command NO pueden
// leerla, pisarla ni borrarla. El log lo escribe el servidor por debajo (fs
// directo), nunca a través de las tools.
//
// Se loguea el INTENTO antes de ejecutar (síncrono → si el proceso crashea a
// mitad, el intento ya quedó en disco) y el RESULTADO después.
//
// tamper-EVIDENT contra las tools; NO a prueba de un shell ya comprometido
// (ver enforceAppendOnly + el runbook).

import { appendFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join, dirname } from "node:path";

export const AUDIT_LOG_PATH =
  process.env.CARONTE_AUDIT_LOG || join(homedir(), ".caronte", "audit.jsonl");

try { mkdirSync(dirname(AUDIT_LOG_PATH), { recursive: true }); } catch { /* se reporta al escribir */ }

let counter = 0;
export function auditId() {
  return `${Date.now().toString(36)}-${(counter++).toString(36)}`;
}

function write(obj) {
  try {
    appendFileSync(AUDIT_LOG_PATH, JSON.stringify(obj) + "\n");
  } catch (e) {
    // La bitácora nunca debe tumbar una operación; solo avisa por stderr.
    console.error("audit: no pude escribir la bitácora:", e.message);
  }
}

// E4 — fija el flag append-only a nivel filesystem (macOS: chflags uappnd;
// Linux: chattr +a). Con esto, ni el propio usuario puede truncar/pisar el log
// sin quitar el flag primero. Best-effort: si falla (permisos, SO no soportado)
// no rompe nada. NO lo llaman los tests — solo el servidor al arrancar.
// LÍMITE HONESTO: esto es tamper-EVIDENT, no a prueba de un shell ya
// comprometido (un shell con tus permisos puede `chflags nouappnd` y truncar).
export function enforceAppendOnly() {
  try {
    appendFileSync(AUDIT_LOG_PATH, ""); // asegura que el archivo exista
    if (process.platform === "darwin") execFileSync("chflags", ["uappnd", AUDIT_LOG_PATH]);
    else if (process.platform === "linux") execFileSync("chattr", ["+a", AUDIT_LOG_PATH]);
    return true;
  } catch (e) {
    console.error("audit: no pude fijar append-only (chflags/chattr):", e.message);
    return false;
  }
}

// INTENTO — antes de ejecutar. Deja constancia aunque después crashee.
export function auditAttempt({ id, tool, host, cmd, paths, nivel, defs, veredicto }) {
  write({
    ts: new Date().toISOString(),
    fase: "intento",
    id, tool, host,
    cmd: cmd ?? null,
    paths: paths ?? null,
    nivel,
    defs: defs ?? [],
    veredicto,
  });
}

// RESULTADO — después de ejecutar (o de no ejecutar).
export function auditResult({ id, resultado, exit, dur_ms, error }) {
  write({
    ts: new Date().toISOString(),
    fase: "resultado",
    id,
    resultado,
    exit: exit ?? null,
    dur_ms: dur_ms ?? null,
    error: error ?? null,
  });
}
