// test/hygiene.test.mjs — E1 (write atómico) + E2 (checksum). Sin dependencias.
// Correr:  node test/hygiene.test.mjs

import { atomicWrite, sha256Local } from "../fsutil.mjs";
import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

let pass = 0, fail = 0;
function ok(name, cond) { console.log(`${cond ? "✅" : "❌"} ${name}`); cond ? pass++ : fail++; }

console.log("── E1: escritura atómica (tmp + rename) ──");
const p = "/tmp/caronte_e1_test.txt";
try { rmSync(p); } catch { /* no existía */ }
await atomicWrite(p, "contenido-atomico");
ok("escribe el contenido", readFileSync(p, "utf8") === "contenido-atomico");
ok("no deja tmp huérfano en el dir", !readdirSync("/tmp").some((f) => f.startsWith("caronte_e1_test.txt.caronte-tmp")));
await atomicWrite(p, "v2");
ok("sobrescribe (mismo destino)", readFileSync(p, "utf8") === "v2");
try { rmSync(p); } catch { /* */ }

console.log("\n── E2: sha256 coincide con la herramienta del sistema ──");
const f = "/tmp/caronte_e2_test.bin";
writeFileSync(f, "unos datos cualquiera");
const h = await sha256Local(f);
const ref = execFileSync("shasum", ["-a", "256", "--", f]).toString().split(/\s+/)[0];
ok("sha256Local == shasum del sistema", h === ref);
ok("hash tiene 64 hex", /^[0-9a-f]{64}$/.test(h));
try { rmSync(f); } catch { /* */ }

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
