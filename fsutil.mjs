// fsutil.mjs — helpers de E/S con garantías (extraídos para poder testearlos).

import { writeFile, rename, rm } from "node:fs/promises";
import { execFile as _execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";

const execFile = promisify(_execFile);

// E1 — escritura atómica local: escribe a un tmp en el MISMO directorio y
// renombra. rename(2) es atómico dentro del mismo filesystem: un corte a mitad
// deja el tmp a medias, nunca el archivo destino truncado.
export async function atomicWrite(path, content) {
  const tmp = `${path}.caronte-tmp-${randomUUID()}`;
  try {
    await writeFile(tmp, content, "utf8");
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

// E2 — sha256 vía `shasum` (no carga el archivo a memoria; sirve para binarios
// grandes de video). Devuelve solo el hash hex.
export async function sha256Local(path) {
  const { stdout } = await execFile("shasum", ["-a", "256", "--", path], { maxBuffer: 1 << 20 });
  return (stdout.split(/\s+/)[0] || "").trim();
}
