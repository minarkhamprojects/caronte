// test/greendirs.test.mjs — regresión del cambio a DOS niveles.
//
// Antes existían "carpetas verdes": escribir dentro de ellas no pedía aprobación
// y escribir fuera sí (ámbar → tap por Telegram). Ese modelo se eliminó: ahora
// TODA escritura fuera de rutas rojas fluye. Este test verifica que la vieja
// restricción ya no aplica y que las rojas siguen protegidas.
//
// Correr:  node test/greendirs.test.mjs

import { classify } from "../security.mjs";

let pass = 0, fail = 0;
function eq(name, got, want) {
  const okk = got === want;
  console.log(`${okk ? "✅" : "❌"} ${name}${okk ? "" : `  → got '${got}', want '${want}'`}`);
  okk ? pass++ : fail++;
}

console.log("── La restricción por carpeta ya no existe ──");
eq("write dentro de Developer → verde", classify({ tool: "write_file", paths: ["/Users/x/Developer/repo/foo.txt"] }).level, "verde");
eq("write FUERA de cualquier carpeta de trabajo (/tmp) → verde", classify({ tool: "write_file", paths: ["/tmp/foo.txt"] }).level, "verde");
eq("write en una ruta arbitraria → verde", classify({ tool: "write_file", paths: ["/Users/x/Music/nota.txt"] }).level, "verde");
eq("transfer a ruta arbitraria → verde", classify({ tool: "transfer", paths: ["/Users/x/Music/a.bin", "/tmp/src"] }).level, "verde");

console.log("── El parámetro viejo se ignora sin romper nada ──");
eq("classify con lista de carpetas (arg viejo) → verde", classify({ tool: "write_file", paths: ["/tmp/x"] }, ["/Users/x/Developer"]).level, "verde");
eq("classify con lista vacía (arg viejo) → verde", classify({ tool: "write_file", paths: ["/Users/x/Developer/x"] }, []).level, "verde");

console.log("── Las rojas siguen rojas, sin importar la carpeta ──");
eq(".env dentro de Developer → rojo", classify({ tool: "write_file", paths: ["/Users/x/Developer/.env"] }).level, "rojo");
eq(".ssh dentro de Developer → rojo", classify({ tool: "write_file", paths: ["/Users/x/Developer/.ssh/key"] }).level, "rojo");
eq(".claude dentro de Developer → rojo", classify({ tool: "write_file", paths: ["/Users/x/Developer/.claude/settings.json"] }).level, "rojo");

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
