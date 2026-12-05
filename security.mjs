// security.mjs — Clasificación de cada acción de Caronte en DOS niveles.
//
//   VERDE → ejecuta directo. Es el default: todo lo que no sea rojo, fluye.
//   ROJO  → rechazo del servidor. Hardcoded, sin aprobación posible.
//
// REGLA DE ORO: el control vive en la superficie de SALIDA (lo que el servidor
// accede a ejecutar/escribir/leer). No confiamos en que el modelo esté sano.
// Nada aquí depende de un parámetro que el modelo controle.
//
// Diseño deliberado: solo se bloquea lo CRÍTICO —secretos,
// config de IA, persistencia— y lo DRAMÁTICO —borrado recursivo o masivo,
// destrucción de disco o de historia, elevación de permisos—. Todo lo demás se
// ejecuta sin fricción. No hay nivel intermedio ni aprobación fuera de banda.

import { homedir } from "node:os";
import { isAbsolute, resolve, join, dirname, basename, sep } from "node:path";
import { realpathSync, existsSync } from "node:fs";
import { AUDIT_LOG_PATH } from "./audit.mjs";

// La ruta de la bitácora se protege como roja: las tools no la leen ni la pisan.
const AUDIT_ABS = safeResolve(AUDIT_LOG_PATH, process.cwd());

// ── ROJO 1: rutas que jamás se tocan (ni lectura ni escritura) ────────────
function isRedPath(abs) {
  if (abs === AUDIT_ABS) return true; // la bitácora, aunque sea ruta custom
  const parts = abs.split(sep).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    const low = seg.toLowerCase();
    if (seg === ".ssh" || seg === ".aws" || seg === ".claude" || seg === ".codex" || seg === ".cursor" || seg === ".caronte" || seg === ".cloudflared") return true;
    if (seg === ".config" && parts[i + 1] === "gh") return true;
    if (low === "launchagents" || low === "launchdaemons") return true;
  }
  const base = parts[parts.length - 1] || "";
  if (base === ".env" || /^\.env(\.|$)/.test(base)) return true;
  if (base === "claude_desktop_config.json") return true;
  return false;
}

// ── ROJO 2: programas de persistencia / llaves ────────────────────────────
const RED_PROGRAMS = new Set(["crontab", "launchctl", "security"]); // `security` = keychain de macOS

// ── ROJO 3: comandos destructivos ("lo dramático") ────────────────────────
// Programas que solo existen para destruir o elevar: se bloquean completos.
const DESTRUCTIVE_PROGRAMS = new Set(["shred", "sudo", "doas", "truncate"]);
//
// IMPORTANTE — los patrones de `git` usan [^|;&]* entre el programa y el
// subcomando a propósito: `git -C /ruta reset --hard` y `git --git-dir=x clean -fd`
// meten banderas globales en medio. Exigir `git\s+reset` dejaba pasar esas
// variantes (hueco real detectado en pruebas: el comando se ejecutó).
//
// OJO: `rm archivo` suelto NO matchea — borrar un archivo es trabajo normal;
// lo que se bloquea es el borrado recursivo/forzado/masivo (árboles enteros).
const DESTRUCTIVE_PATTERNS = [
  /\brm\s+(-\w*\s+)*-\w*[rf]/i,                                          // rm -rf, rm -r, rm -f
  /\brm\s+--(recursive|force)\b/i,                                       // rm --recursive / --force
  /\bfind\b[^|;&]*\s-delete\b/i,                                         // find ... -delete
  /\bfind\b[^|;&]*-exec(dir)?\s+rm\b/i,                                  // find ... -exec rm
  /\bdd\b[^|;&]*\bof=/i,                                                 // dd of=...
  /\bmkfs(\.\w+)?\b/i,                                                   // mkfs, mkfs.ext4
  /\bdiskutil\s+(erase|reformat|partition|repartition)/i,                 // borrar/reparticionar disco
  /\bgit\b[^|;&]*\breset\s+--hard\b/i,                                   // descarta trabajo no commiteado
  /\bgit\b[^|;&]*\bclean\b[^|;&]*\s-\w*[fd]/i,                           // borra untracked
  /\bgit\b[^|;&]*\bpush\b[^|;&]*(--force\b|--force-with-lease\b|\s-f\b)/i,// reescribe historia remota
  /\bgit\b[^|;&]*\bbranch\s+-D\b/i,                                      // borra rama sin merge
  /\bgit\b[^|;&]*\bcheckout\s+--\s+\./i,                                 // descarta cambios del árbol
];

// Expande ~, colapsa .. y resuelve symlinks del prefijo existente ANTES de checar.
function safeResolve(p, cwd) {
  let abs = p.startsWith("~")
    ? join(homedir(), p.slice(1).replace(/^[/\\]/, ""))
    : (isAbsolute(p) ? p : resolve(cwd, p));
  abs = resolve(abs);
  let existing = abs;
  const rest = [];
  while (existing !== dirname(existing)) {
    if (existsSync(existing)) break;
    rest.unshift(basename(existing));
    existing = dirname(existing);
  }
  try {
    const real = existsSync(existing) ? realpathSync(existing) : existing;
    return rest.length ? join(real, ...rest) : real;
  } catch {
    return abs;
  }
}

// Extrae tokens que parecen rutas de un comando arbitrario (para chequeo ROJO).
function extractPaths(cmd) {
  return cmd
    .split(/[\s|&;<>()`]+/)
    .map((t) => t.replace(/^['"]+|['"]+$/g, ""))
    .filter((t) => t && (t.includes("/") || t.startsWith("~") || t.startsWith(".")));
}

// Programas invocados (best-effort: primer token y los que siguen a operadores).
function programsOf(cmd) {
  return cmd
    .split(/[\s|&;<>()`]+/)
    .map((t) => t.replace(/^['"]+|['"]+$/g, "").split("/").pop())
    .filter(Boolean);
}

function isDestructive(cmd) {
  if (DESTRUCTIVE_PATTERNS.some((re) => re.test(cmd))) return true;
  return programsOf(cmd).some((p) => DESTRUCTIVE_PROGRAMS.has(p));
}

// ───────────────────────────── API principal ─────────────────────────────
// classify(action) -> { level: 'rojo'|'verde', reason, paths }
// El segundo parámetro se ignora (compatibilidad con llamadas viejas).
export function classify(action, _ignored) {
  const cwd = action.cwd || process.cwd();
  const command = action.command || "";

  const candidatePaths = [];
  if (action.tool === "run_command" && command) candidatePaths.push(...extractPaths(command));
  if (Array.isArray(action.paths)) candidatePaths.push(...action.paths);

  // 1) ROJO por ruta — aplica a lectura Y escritura, gana sobre todo.
  for (const p of candidatePaths) {
    if (isRedPath(safeResolve(p, cwd))) {
      return { level: "rojo", reason: `ruta protegida: ${p}`, paths: candidatePaths };
    }
  }

  if (action.tool === "run_command") {
    // 2) ROJO por programa de persistencia/llaves.
    for (const prog of programsOf(command)) {
      if (RED_PROGRAMS.has(prog)) {
        return { level: "rojo", reason: `programa prohibido: ${prog}`, paths: candidatePaths };
      }
    }
    // 3) ROJO por comando destructivo.
    if (isDestructive(command)) {
      return { level: "rojo", reason: "comando destructivo (borrado recursivo, disco, historia o sudo)", paths: candidatePaths };
    }
  }

  // 4) VERDE — todo lo demás fluye, sin aprobación.
  return { level: "verde", reason: "permitido", paths: candidatePaths };
}

// Exportado para tests.
export const _internal = { isRedPath, safeResolve, isDestructive, extractPaths, programsOf, AUDIT_ABS };
