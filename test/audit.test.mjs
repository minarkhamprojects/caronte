// test/audit.test.mjs — Bitácora (Fase D). Sin dependencias.
// Correr:  node test/audit.test.mjs
// Usa SIEMPRE una bitácora temporal: nunca toca la real (~/.caronte/audit.jsonl).

import { readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const REAL_LOG = join(homedir(), ".caronte", "audit.jsonl");
if (!process.env.CARONTE_AUDIT_LOG || process.env.CARONTE_AUDIT_LOG === REAL_LOG) {
  process.env.CARONTE_AUDIT_LOG = join(tmpdir(), `caronte_audit_test_${process.pid}.jsonl`);
}
// Import dinámico: audit.mjs lee CARONTE_AUDIT_LOG al cargarse.
const { auditAttempt, auditResult, auditId, AUDIT_LOG_PATH } = await import("../audit.mjs");
const { classify } = await import("../security.mjs");
if (AUDIT_LOG_PATH === REAL_LOG) { console.error("❌ el test apunta a la bitácora real; aborto"); process.exit(1); }

let pass = 0, fail = 0;
function ok(name, cond) { console.log(`${cond ? "✅" : "❌"} ${name}`); cond ? pass++ : fail++; }

try { rmSync(AUDIT_LOG_PATH); } catch { /* no existía */ }

console.log("── Escritura append-only intento → resultado ──");
const id = auditId();
auditAttempt({ id, tool: "run_command", host: "server", cmd: "echo hola", paths: [], nivel: "ambar", defs: ["NO_RECONOCIDO"], veredicto: "aprobado" });
auditResult({ id, resultado: "ok", exit: 0, dur_ms: 5 });

const lines = readFileSync(AUDIT_LOG_PATH, "utf8").trim().split("\n").map((l) => JSON.parse(l));
ok("dos líneas (intento + resultado)", lines.length === 2);
ok("intento: fase/nivel/veredicto correctos", lines[0].fase === "intento" && lines[0].nivel === "ambar" && lines[0].veredicto === "aprobado");
ok("intento: comando completo guardado", lines[0].cmd === "echo hola");
ok("intento: defs disparadas guardadas", JSON.stringify(lines[0].defs) === JSON.stringify(["NO_RECONOCIDO"]));
ok("resultado: enlazado por el MISMO id", lines[1].fase === "resultado" && lines[1].id === id);
ok("cada línea tiene timestamp ISO", /^\d{4}-\d{2}-\d{2}T/.test(lines[0].ts) && /^\d{4}-\d{2}-\d{2}T/.test(lines[1].ts));

// Segundo intento que "crashea": solo intento, sin resultado → deja rastro igual.
const id2 = auditId();
auditAttempt({ id: id2, tool: "run_command", host: "server", cmd: "boom", paths: [], nivel: "ambar", defs: [], veredicto: "aprobado" });
const lines2 = readFileSync(AUDIT_LOG_PATH, "utf8").trim().split("\n").map((l) => JSON.parse(l));
ok("un crash deja el INTENTO en disco aunque no haya resultado", lines2.length === 3 && lines2[2].id === id2 && lines2[2].fase === "intento");

console.log("\n── La bitácora es ROJA: las tools no pueden tocarla ──");
ok("read_text del log → rojo", classify({ tool: "read_text", paths: [AUDIT_LOG_PATH] }).level === "rojo");
ok("run_command cat del log → rojo", classify({ tool: "run_command", command: `cat ${AUDIT_LOG_PATH}` }).level === "rojo");
ok("write_file sobre el log → rojo", classify({ tool: "write_file", paths: [AUDIT_LOG_PATH] }).level === "rojo");

try { rmSync(AUDIT_LOG_PATH); } catch { /* limpieza */ }
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
