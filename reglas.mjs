// reglas.mjs — Detectores. NO contienen texto explicativo (eso vive en
// definiciones.mjs). Solo detectan un concepto, lo etiquetan con su id, y
// extraen los datos CONCRETOS del comando/acción (dominios, rutas, paquetes).
//
// El DETALLE muestra el valor CRUDO, sin embellecer. Si una ruta trae `..`,
// muestra la resuelta Y la original.

import { existsSync } from "node:fs";
import { isAbsolute, resolve, join } from "node:path";
import { homedir } from "node:os";
import { _internal } from "./security.mjs";
const { safeResolve, extractPaths } = _internal;

const PKG_INSTALL = /\b(npm(\s+(i|install|ci|add))?|yarn(\s+add)?|pnpm\s+(i|install|add)|bun\s+(i|install|add)|npx|pip3?\s+install|pipx\s+install|gem\s+install|cargo\s+install|go\s+(install|get)|brew\s+install)\b/i;

function urlsIn(s) { return s.match(/\b(?:https?|ftp|git|ssh):\/\/[^\s"'|;&>()`]+/gi) || []; }
function hostOf(u) {
  try { return new URL(u).host; }
  catch { return u.replace(/^[a-z+]+:\/\//i, "").split(/[/?#]/)[0]; }
}
function sshHostsIn(s) { return s.match(/\b[a-z0-9._-]+@[a-z0-9._-]+/gi) || []; }

// Muestra una ruta cruda; si al resolver ~/.. cambia, muestra ambas.
function pshow(p, cwd) {
  const abs = safeResolve(p, cwd || process.cwd());
  return abs !== p ? `${p}  (resuelve a: ${abs})` : p;
}
function absOf(p, cwd) { return safeResolve(p, cwd || process.cwd()); }

function packagesIn(cmd) {
  const m = cmd.match(/\b(?:npm(?:\s+(?:i|install|add|ci))?|yarn(?:\s+add)?|pnpm\s+(?:i|install|add)|bun\s+(?:i|install|add)|pip3?\s+install|pipx\s+install|gem\s+install|cargo\s+install|go\s+(?:install|get)|brew\s+install|npx)\b(.*)$/i);
  if (!m) return [];
  return (m[1] || "").split(/\s+/).map((t) => t.replace(/^['"]|['"]$/g, "")).filter((t) => t && !t.startsWith("-"));
}

const INSTR_FILE = /(^|\/)(CLAUDE\.md|AGENTS\.md|GEMINI\.md|\.cursorrules)$|\/\.(claude|codex|cursor)(\/|$)|claude_desktop_config\.json/i;
const SECRET_FILE = /(^|\/)\.(ssh|aws|gnupg)(\/|$)|(^|\/)\.env(\.|$)|(^|\/)\.env$|\bid_rsa\b|\bid_ed25519\b|\.pem$|\.p12$|\bcredentials(\.json)?$|(^|\/)\.npmrc$|(^|\/)\.netrc$|keychain/i;

// Cada detector: (action) -> { id, detalle: string[] } | null
const DETECTORS = [
  function descargaYEjecuta(a) {
    if (a.tool !== "run_command") return null;
    const cmd = a.command || "";
    if (/(\bcurl\b|\bwget\b|\bfetch\b)[^|]*\|\s*(bash|sh|zsh|ksh|node|python3?|ruby|perl|php|deno|bun)\b/i.test(cmd)) {
      const d = urlsIn(cmd).map((u) => `Baja de: ${hostOf(u)}`);
      return { id: "DESCARGA_Y_EJECUTA", detalle: d.length ? d : ["Baja algo de internet y lo pasa directo a un intérprete"] };
    }
    if (PKG_INSTALL.test(cmd)) return { id: "DESCARGA_Y_EJECUTA", detalle: ["Descarga e instala desde un registro de paquetes de internet"] };
    return null;
  },

  function codigoDeTerceros(a) {
    if (a.tool === "git_clone") {
      const u = urlsIn(a.command || "");
      return { id: "CODIGO_DE_TERCEROS", detalle: u.length ? u.map((x) => `Repo: ${x}`) : ["Clona un repositorio de otra persona"] };
    }
    if (a.tool === "run_command" && PKG_INSTALL.test(a.command || "")) {
      const pk = packagesIn(a.command || "");
      return { id: "CODIGO_DE_TERCEROS", detalle: pk.length ? pk.map((p) => `Paquete: ${p}`) : ["Instala las dependencias que declare el proyecto"] };
    }
    return null;
  },

  function persistencia(a) {
    const cmd = a.command || "";
    if (a.tool === "run_command") {
      if (/\bcrontab\b/i.test(cmd)) return { id: "PERSISTENCIA", detalle: ["Programa una tarea que se repetirá sola (cron)"] };
      if (/\blaunchctl\b/i.test(cmd) || /LaunchAgents|LaunchDaemons/i.test(cmd)) return { id: "PERSISTENCIA", detalle: ["Registra un servicio que arranca solo (launchd)"] };
      if (/\bpm2\s+(startup|save)\b/i.test(cmd)) return { id: "PERSISTENCIA", detalle: ["Hace que un proceso resucite tras reinicio (pm2)"] };
      if (/(>>?|\btee\b)[^|;&]*\.(zshrc|bashrc|bash_profile|zprofile|profile)\b/i.test(cmd)) return { id: "PERSISTENCIA", detalle: ["Escribe en tu perfil de shell: corre en cada terminal nueva"] };
    }
    for (const p of a.paths || []) {
      if (/LaunchAgents|LaunchDaemons/i.test(p) || /\.(zshrc|bashrc|bash_profile|zprofile|profile)$/i.test(p)) {
        return { id: "PERSISTENCIA", detalle: [pshow(p, a.cwd)] };
      }
    }
    return null;
  },

  function envenenaInstrucciones(a) {
    const targets = [...(a.paths || []), ...(a.tool === "run_command" ? extractPaths(a.command || "") : [])];
    const hit = targets.filter((p) => INSTR_FILE.test(p));
    if (hit.length && (a.tool !== "read_text" && a.tool !== "list_dir")) {
      return { id: "ENVENENA_INSTRUCCIONES", detalle: hit.map((p) => pshow(p, a.cwd)) };
    }
    return null;
  },

  function llavesYSecretos(a) {
    const targets = [...(a.paths || []), ...(a.tool === "run_command" ? extractPaths(a.command || "") : [])];
    const hit = targets.filter((p) => SECRET_FILE.test(p));
    if (hit.length) return { id: "LLAVES_Y_SECRETOS", detalle: hit.map((p) => pshow(p, a.cwd)) };
    if (a.tool === "run_command" && /\bsecurity\s+(find|dump|export)/i.test(a.command || "")) {
      return { id: "LLAVES_Y_SECRETOS", detalle: ["Lee el llavero de macOS (keychain)"] };
    }
    return null;
  },

  function borradoIrreversible(a) {
    if (a.tool !== "run_command") return null;
    const cmd = a.command || "";
    if (/\brm\b/i.test(cmd) || /\bshred\b/i.test(cmd) || /\bfind\b[^|]*-delete\b/i.test(cmd) ||
        /\bgit\s+clean\b/i.test(cmd) || /\btruncate\b/i.test(cmd) || /\bdd\b[^|]*\bof=/i.test(cmd)) {
      const t = extractPaths(cmd).map((p) => pshow(p, a.cwd));
      return { id: "BORRADO_IRREVERSIBLE", detalle: t.length ? t : ["Borra sin mandar a la papelera"] };
    }
    return null;
  },

  function sobrescribe(a) {
    if (a.tool === "write_file") {
      for (const p of a.paths || []) if (existsSync(absOf(p, a.cwd))) return { id: "SOBRESCRIBE", detalle: [`${pshow(p, a.cwd)} (ya existe)`] };
      return null;
    }
    if (a.tool === "run_command") {
      const m = (a.command || "").match(/(?:^|[^>])>\s*([^\s|;&>]+)/);
      if (m && existsSync(absOf(m[1], a.cwd))) return { id: "SOBRESCRIBE", detalle: [`${m[1]} (ya existe)`] };
    }
    return null;
  },

  function redSaliente(a) {
    if (a.tool === "git_clone") {
      const h = urlsIn(a.command || "").map(hostOf);
      return { id: "RED_SALIENTE", detalle: h.length ? h.map((x) => `Contacta: ${x}`) : ["Contacta un servidor por internet"] };
    }
    if (a.tool === "run_command" && /\b(curl|wget|nc|ncat|telnet|ftp|sftp|rsync|scp|ssh)\b/i.test(a.command || "")) {
      const hs = [...urlsIn(a.command).map(hostOf), ...sshHostsIn(a.command)];
      return { id: "RED_SALIENTE", detalle: hs.length ? hs.map((h) => `Contacta: ${h}`) : ["Contacta un servidor por internet"] };
    }
    return null;
  },

  function elevaPermisos(a) {
    if (a.tool === "run_command" && /\b(sudo|doas|chmod|chown|chgrp)\b/i.test(a.command || "")) {
      const m = (a.command || "").match(/\b(sudo|doas|chmod|chown|chgrp)\b/i);
      return { id: "ELEVA_PERMISOS", detalle: [`Usa: ${m[1]}`] };
    }
    return null;
  },

  function saltaAOtraMaquina(a) {
    if (a.tool === "transfer") return { id: "SALTA_A_OTRA_MAQUINA", detalle: [a.command || "transferencia entre máquinas"] };
    if (a.tool === "run_command" && /\b(ssh|scp|rsync)\b/i.test(a.command || "")) {
      const h = sshHostsIn(a.command);
      return { id: "SALTA_A_OTRA_MAQUINA", detalle: h.length ? h.map((x) => `Máquina: ${x}`) : ["Se conecta a otra máquina"] };
    }
    return null;
  },

  function detieneServicios(a) {
    if (a.tool !== "run_command") return null;
    const cmd = a.command || "";
    if (/\b(kill|killall|pkill)\b/i.test(cmd) || /\bpm2\s+(stop|delete|restart|kill|reload)\b/i.test(cmd) ||
        /\blaunchctl\s+(unload|bootout|stop|disable)\b/i.test(cmd) || /\bsystemctl\s+(stop|disable|restart|kill)\b/i.test(cmd) ||
        /\bbrew\s+services\s+stop\b/i.test(cmd)) {
      return { id: "DETIENE_SERVICIOS", detalle: ["Apaga un proceso o servicio en ejecución"] };
    }
    return null;
  },

  function mueveDatosFuera(a) {
    if (a.tool === "transfer") return { id: "MUEVE_DATOS_FUERA", detalle: [a.command || "copia entre máquinas"] };
    if (a.tool === "run_command" && (/\bscp\b/i.test(a.command || "") || /\brsync\b[^|]*:/i.test(a.command || "") ||
        /\bcurl\b[^|]*(-T|--upload-file|-F\b|--data(-binary)?\s+@)/i.test(a.command || ""))) {
      return { id: "MUEVE_DATOS_FUERA", detalle: ["Sube archivos a un servidor externo"] };
    }
    return null;
  },
];

// reglas(action) -> { defs: [ids en orden de detección], detalles: { ID: [líneas] } }
export function reglas(action) {
  const defs = [];
  const detalles = {};
  for (const d of DETECTORS) {
    const r = d(action);
    if (!r) continue;
    if (!defs.includes(r.id)) { defs.push(r.id); detalles[r.id] = [...(r.detalle || [])]; }
    else detalles[r.id].push(...(r.detalle || []));
  }
  if (defs.length === 0) { defs.push("NO_RECONOCIDO"); detalles.NO_RECONOCIDO = []; }
  return { defs, detalles };
}
