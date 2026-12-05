// test/transport.test.mjs — ~/.cloudflared es ruta roja (item 2). Sin dependencias.
// Correr:  node test/transport.test.mjs

import { classify } from "../security.mjs";
import { homedir } from "node:os";
import { join } from "node:path";

let pass = 0, fail = 0;
function eq(name, got, want) {
  const okk = got === want;
  console.log(`${okk ? "✅" : "❌"} ${name}${okk ? "" : `  → '${got}' ≠ '${want}'`}`);
  okk ? pass++ : fail++;
}
const cf = (f) => join(homedir(), ".cloudflared", f);

console.log("── ~/.cloudflared roja: el token del log no se lee por las tools ──");
eq("read_text tunnel.log → rojo", classify({ tool: "read_text", paths: [cf("tunnel.log")] }).level, "rojo");
eq("cat del tunnel log → rojo", classify({ tool: "run_command", command: `cat ${cf("tunnel.log")}` }).level, "rojo");
eq("read_text config.yml → rojo", classify({ tool: "read_text", paths: [cf("config.yml")] }).level, "rojo");
eq("write en .cloudflared → rojo (ni con carpeta verde)", classify({ tool: "write_file", writePath: cf("x"), paths: [cf("x")] }, ["/Users"]).level, "rojo");

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
