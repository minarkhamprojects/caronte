// server.mjs — Caronte: MCP para transferencia de archivos y operación remota.
// Versión template lista para publicar.
//
// Tools: caronte_write_file, caronte_read_text, caronte_read_image, caronte_list_dir,
//        caronte_make_dir, caronte_git_clone, caronte_transfer, caronte_run_command
//
// AUTH (tres vías, coexisten):
//   - Token fijo por cabecera `Authorization: Bearer` (Claude Code, curl).
//   - OAuth 2.1 (PKCE + DCR), opcional, para el conector de claude.ai.
//   - JWT de Cloudflare Access, opcional, si el servidor está detrás de Access.
//
// CONTROL DE SEGURIDAD — DOS niveles (superficie de SALIDA, no confía en el modelo):
//   VERDE → ejecuta directo. Default: todo lo que no sea rojo, fluye.
//   ROJO  → rechazo del servidor. Secretos, config de IA, persistencia, y
//           comandos destructivos (rm -rf, dd, mkfs, git reset --hard, sudo…).
// No hay aprobación fuera de banda: el nivel ámbar (tap por Telegram) se eliminó
// porque bloqueaba la respuesta HTTP y el connector de claude.ai se rendía antes.
// Toda acción queda en la bitácora append-only (audit.mjs), ruta protegida.

import express from "express";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { execFile as _execFile, exec as _exec } from "node:child_process";
import { mkdir, mkdtemp, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { classify } from "./security.mjs";
import { reglas } from "./reglas.mjs";
import { auditId, auditAttempt, auditResult, enforceAppendOnly, AUDIT_LOG_PATH } from "./audit.mjs";
import { atomicWrite, sha256Local } from "./fsutil.mjs";
import { createOAuth } from "./oauth.mjs";
import accessJwt from "./access-jwt.cjs";

// ── Cloudflare Access (tercera vía de auth; opcional) ──
// Si Caronte está detrás de una app de Cloudflare Access (p. ej. con Managed
// OAuth para el conector de claude.ai), Cloudflare manda la cabecera
// Cf-Access-Jwt-Assertion. Se valida firma, equipo, audiencia y correo.
// Apagado si falta cualquiera de las tres variables.
const ACCESS_TEAM = (process.env.CARONTE_ACCESS_TEAM_DOMAIN || "").trim();
const ACCESS_AUD = (process.env.CARONTE_ACCESS_AUD || "").trim();
const ACCESS_EMAIL = (process.env.CARONTE_ACCESS_EMAIL || "").trim();
const access = (ACCESS_TEAM && ACCESS_AUD && ACCESS_EMAIL)
  ? accessJwt.createAccessVerifier({ team: ACCESS_TEAM, aud: ACCESS_AUD, email: ACCESS_EMAIL })
  : null;

const execFile = promisify(_execFile);
const exec = promisify(_exec);

// ─────────────────────────── CONFIG (todo desde env) ───────────────────────────
const PORT = parseInt(process.env.CARONTE_PORT || "8788", 10);
const TOKEN = process.env.CARONTE_TOKEN;
if (!TOKEN) {
  console.error("Falta CARONTE_TOKEN en el entorno (.env). Aborto.");
  process.exit(1);
}

const LOCAL_NAME = process.env.CARONTE_LOCAL_NAME || "server";
const HOSTS = {};
HOSTS[LOCAL_NAME] = { ssh: null, local: true };

const rawRemote = process.env.CARONTE_REMOTE_HOSTS || "[]";
let remoteHosts = [];
try { remoteHosts = JSON.parse(rawRemote); } catch { /* empty */ }
for (const r of remoteHosts) {
  if (r.name && r.ssh) {
    HOSTS[r.name] = { ssh: r.ssh, local: false };
  }
}

function ssh(host) {
  const h = HOSTS[host];
  if (!h) throw new Error(`host desconocido: ${host}. Válidos: ${Object.keys(HOSTS).join(", ")}`);
  return h.ssh;
}

const CMD_TIMEOUT = parseInt(process.env.CARONTE_TIMEOUT_MS || "120000", 10);
const IO_TIMEOUT = parseInt(process.env.CARONTE_IO_TIMEOUT_MS || "600000", 10);
const MAXBUF = 16 * 1024 * 1024;

// ── OAuth 2.1 (segunda vía de auth; opcional) ──
const PUBLIC_URL = (process.env.CARONTE_PUBLIC_URL || "").trim();
const OAUTH_EMAIL = (process.env.CARONTE_OAUTH_ALLOWED_EMAIL || "").trim();
let JWT_SECRET = process.env.CARONTE_OAUTH_JWT_SECRET || "";
const oauthEnabled = !!(PUBLIC_URL && OAUTH_EMAIL);
if (oauthEnabled && !JWT_SECRET) {
  JWT_SECRET = randomUUID() + randomUUID();
  console.warn("⚠️  CARONTE_OAUTH_JWT_SECRET no seteado → secreto efímero (los tokens OAuth mueren al reiniciar). Setéalo en .env.");
}
const oauth = oauthEnabled
  ? createOAuth({
      publicUrl: PUBLIC_URL,
      allowedEmail: OAUTH_EMAIL,
      loginSecret: TOKEN,
      jwtSecret: JWT_SECRET,
      tokenTtlSec: parseInt(process.env.CARONTE_OAUTH_TOKEN_TTL_SEC || "2592000", 10),
    })
  : null;

// ─────────────────────────── control de seguridad ───────────────────────────
const ok = (text) => ({ content: [{ type: "text", text }] });

function cwdOf(host) {
  return HOSTS[host]?.local ? process.cwd() : `~ (ssh:${host})`;
}

// Gate + bitácora alrededor de CADA acción.
//   rojo  → bloquea (no ejecuta nunca)
//   verde → ejecuta
// Siempre loguea el intento antes y el resultado después.
async function guarded(action, run, { redIsError = false } = {}) {
  const id = auditId();
  const start = Date.now();
  const c = classify(action);
  const defs = reglas(action).defs;

  if (c.level === "rojo") {
    auditAttempt({ id, tool: action.tool, host: action.host, cmd: action.command, paths: action.paths, nivel: "rojo", defs, veredicto: "rechazado-rojo" });
    auditResult({ id, resultado: "no-ejecutado", exit: null, dur_ms: Date.now() - start });
    const r = ok(`⛔ ROJO — ${c.reason}.\nEsta acción no se ejecuta y no puede aprobarse.`);
    if (redIsError) r.isError = true;
    return r;
  }

  auditAttempt({ id, tool: action.tool, host: action.host, cmd: action.command, paths: action.paths, nivel: "verde", defs, veredicto: "auto-verde" });
  try {
    const res = await run();
    auditResult({ id, resultado: "ok", exit: 0, dur_ms: Date.now() - start });
    return res;
  } catch (e) {
    auditResult({ id, resultado: "error", exit: e?.code ?? null, error: String(e?.message || e), dur_ms: Date.now() - start });
    throw e;
  }
}

// ─────────────────────────── helpers ───────────────────────────
// En el host local no hay shell que expanda "~": se expande aquí, igual que lo
// hace security.mjs al clasificar, para que se ejecute sobre la MISMA ruta que
// se revisó. En hosts remotos la ruta pasa por ssh y la expande el shell remoto.
function expandHome(p) {
  if (p === "~") return homedir();
  if (typeof p === "string" && (p.startsWith("~/") || p.startsWith("~\\"))) return join(homedir(), p.slice(2));
  return p;
}
const L = (host, p) => (HOSTS[host]?.local ? expandHome(p) : p);

async function runFixed(file, args, timeout = IO_TIMEOUT) {
  const { stdout, stderr } = await execFile(file, args, { timeout, maxBuffer: MAXBUF });
  return (stdout || stderr || "").trim();
}
async function onHost(host, argv) {
  return HOSTS[host]?.local ? runFixed(argv[0], argv.slice(1)) : runFixed("ssh", [ssh(host), ...argv]);
}
async function sha256Host(host, path) {
  if (HOSTS[host]?.local) return sha256Local(path);
  const out = await runFixed("ssh", [ssh(host), "shasum", "-a", "256", "--", path]);
  return (out.split(/\s+/)[0] || "").trim();
}
// ── read_image: formato por magic bytes (no por extensión) ──
const IMG_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const MAX_SEND_BYTES = 1024 * 1024; // >1 MB tras redimensionar → JPEG q80
function sniffImage(head) {
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", sipsOut: "png" };
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { mime: "image/jpeg", sipsOut: "jpeg" };
  if (head.length >= 6 && /^GIF8[79]a$/.test(head.subarray(0, 6).toString("latin1"))) return { mime: "image/gif", sipsOut: "gif" };
  if (head.length >= 12 && head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return { mime: "image/webp", sipsOut: "png" }; // sips no escribe webp
  return null;
}
async function imageDims(file) {
  const out = await runFixed("sips", ["-g", "pixelWidth", "-g", "pixelHeight", file]);
  const w = parseInt((out.match(/pixelWidth:\s*(\d+)/) || [])[1], 10);
  const h = parseInt((out.match(/pixelHeight:\s*(\d+)/) || [])[1], 10);
  if (!w || !h) throw new Error(`sips no pudo leer dimensiones de ${file}`);
  return { w, h };
}
async function readHead(file, n = 16) {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, 0);
    return buf.subarray(0, bytesRead);
  } finally { await fh.close(); }
}

const wrap = (fn) => async (a) => {
  try { return await fn(a); }
  catch (e) { return { content: [{ type: "text", text: "ERROR: " + (e.stderr || e.message || String(e)).toString().trim() }], isError: true }; }
};

// ─────────────────────────── server ───────────────────────────
function buildServer() {
  const s = new McpServer({ name: "caronte", version: "2.1.0" });

  s.tool("caronte_write_file",
    "Escribe contenido de texto en un archivo del equipo remoto. Crea carpetas padre si faltan.",
    { host: z.string(), path: z.string(), content: z.string() },
    wrap(({ host, path, content }) => guarded(
      { tool: "write_file", host, cwd: cwdOf(host), paths: [path], command: `write_file → ${host}:${path} (${Buffer.byteLength(content, "utf8")} bytes)` },
      async () => {
        if (HOSTS[host]?.local) {
          const lp = expandHome(path);
          await mkdir(dirname(lp), { recursive: true });
          await atomicWrite(lp, content);
        } else {
          const tmp = join(tmpdir(), `ft-${randomUUID()}`);
          await writeFile(tmp, content, "utf8");
          try {
            await runFixed("ssh", [ssh(host), "mkdir", "-p", dirname(path)]);
            await runFixed("scp", ["-p", tmp, `${ssh(host)}:${path}`]);
          } finally { await rm(tmp, { force: true }); }
        }
        return ok(`OK escrito: ${host}:${path} (${Buffer.byteLength(content, "utf8")} bytes)`);
      })));

  s.tool("caronte_read_text",
    "Devuelve el contenido de un archivo de texto (con tope de bytes).",
    { host: z.string(), path: z.string(), max_bytes: z.number().int().positive().default(100_000) },
    wrap(({ host, path, max_bytes }) => guarded(
      { tool: "read_text", host, cwd: cwdOf(host), paths: [path], command: `read_text → ${host}:${path}` },
      async () => {
        if (HOSTS[host]?.local) {
          const buf = await readFile(expandHome(path));
          return ok(buf.subarray(0, max_bytes).toString("utf8"));
        }
        return ok(await runFixed("ssh", [ssh(host), "head", "-c", String(max_bytes), "--", path]));
      })));

  s.tool("caronte_read_image",
    "Devuelve una imagen (png, jpg/jpeg, webp, gif) como contenido de imagen MCP. Redimensiona con sips si el lado largo pasa de max_size; si aún pesa >1 MB la manda como JPEG q80. El original no se toca.",
    { host: z.string(), path: z.string(), max_size: z.number().int().positive().default(1568) },
    wrap(({ host, path, max_size }) => guarded(
      { tool: "read_image", host, cwd: cwdOf(host), paths: [path], command: `read_image → ${host}:${path} (max_size ${max_size})` },
      async () => {
        if (!HOSTS[host]) throw new Error(`host desconocido: ${host}. Válidos: ${Object.keys(HOSTS).join(", ")}`);
        const ipath = L(host, path);
        if (!ipath.startsWith("/")) throw new Error(`path debe ser absoluto: ${path}`);
        const ext = (path.split("/").pop().match(/\.([^.]+)$/) || [])[1]?.toLowerCase() || "";
        if (!IMG_EXTS.has(ext)) throw new Error(`formato no soportado: "${ext ? "." + ext : "(sin extensión)"}". Soportados: png, jpg, jpeg, webp, gif`);

        const work = await mkdtemp(join(tmpdir(), "caronte-img-"));
        try {
          // Fuente local: el original tal cual. Laptop: scp a temporal (mismo mecanismo que transfer).
          let src = ipath;
          if (!HOSTS[host].local) {
            src = join(work, `src.${ext}`);
            await runFixed("scp", ["-p", `${ssh(host)}:${path}`, src]);
          }
          const fmt = sniffImage(await readHead(src));
          if (!fmt) throw new Error(`el contenido de ${path} no es png/jpeg/webp/gif (magic bytes no coinciden)`);

          const orig = await imageDims(src);
          const origBytes = (await stat(src)).size;
          let out = src, mime = fmt.mime, notes = [];

          if (Math.max(orig.w, orig.h) > max_size) {
            const resized = join(work, `resized.${fmt.sipsOut}`);
            await runFixed("sips", ["-s", "format", fmt.sipsOut, "-Z", String(max_size), src, "--out", resized]);
            out = resized;
            mime = fmt.sipsOut === "png" ? "image/png" : fmt.mime;
            notes.push(`redimensionada a lado largo ${max_size}px`);
          }
          if ((await stat(out)).size > MAX_SEND_BYTES) {
            const jpg = join(work, "final.jpg");
            await runFixed("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "80", out, "--out", jpg]);
            out = jpg;
            mime = "image/jpeg";
            notes.push("convertida a JPEG q80 (>1 MB)");
          }

          const data = await readFile(out);
          const sent = out === src ? orig : await imageDims(out);
          const info = `${host}:${path} — ${orig.w}×${orig.h} (${origBytes} bytes) → ${sent.w}×${sent.h} ${mime} (${data.length} bytes)` + (notes.length ? ` · ${notes.join("; ")}` : "");
          return {
            content: [
              { type: "image", data: data.toString("base64"), mimeType: mime },
              { type: "text", text: info },
            ],
          };
        } finally {
          await rm(work, { recursive: true, force: true });
        }
      }, { redIsError: true })));

  s.tool("caronte_list_dir",
    "Lista archivos en una ruta del equipo.",
    { host: z.string(), path: z.string() },
    wrap(({ host, path }) => guarded(
      { tool: "list_dir", host, cwd: cwdOf(host), paths: [path], command: `list_dir → ${host}:${path}` },
      async () => ok(await onHost(host, ["ls", "-lah", L(host, path)])))));

  s.tool("caronte_make_dir",
    "Crea una carpeta (recursivo, mkdir -p) en el equipo remoto.",
    { host: z.string(), path: z.string() },
    wrap(({ host, path }) => guarded(
      { tool: "make_dir", host, cwd: cwdOf(host), paths: [path], command: `make_dir → ${host}:${path}` },
      async () => {
        await onHost(host, ["mkdir", "-p", L(host, path)]);
        return ok(`OK carpeta: ${host}:${path}`);
      })));

  s.tool("caronte_git_clone",
    "Clona un repositorio de GitHub en el equipo remoto. dest = ruta absoluta.",
    { host: z.string(), repo_url: z.string(), dest: z.string().optional() },
    wrap(({ host, repo_url, dest }) => guarded(
      { tool: "git_clone", host, cwd: cwdOf(host), paths: dest ? [dest] : [], command: `git_clone ${repo_url} → ${host}:${dest || "(cwd)"}` },
      async () => {
        const args = ["git", "clone", repo_url, ...(dest ? [L(host, dest)] : [])];
        const out = await onHost(host, args);
        return ok(`OK clonado en ${host}.\n${out}`);
      })));

  s.tool("caronte_transfer",
    "Copia un archivo entre dos equipos vía scp (orquestado desde el servidor). Cualquier tipo de archivo.",
    { from_host: z.string(), from_path: z.string(), to_host: z.string(), to_path: z.string() },
    wrap(({ from_host, from_path, to_host, to_path }) => guarded(
      { tool: "transfer", host: to_host, cwd: cwdOf(to_host), paths: [to_path, from_path], command: `transfer ${from_host}:${from_path} → ${to_host}:${to_path}` },
      async () => {
        const fp = L(from_host, from_path), tp = L(to_host, to_path);
        const src = HOSTS[from_host]?.local ? fp : `${ssh(from_host)}:${fp}`;
        const dst = HOSTS[to_host]?.local ? tp : `${ssh(to_host)}:${tp}`;
        await runFixed("scp", ["-3", "-p", src, dst]);
        const [hs, hd] = await Promise.all([sha256Host(from_host, fp), sha256Host(to_host, tp)]);
        if (!hs || hs !== hd) {
          throw new Error(`checksum NO coincide tras copiar (origen ${hs || "?"} ≠ destino ${hd || "?"})`);
        }
        return ok(`OK: ${from_host}:${from_path} → ${to_host}:${to_path} (sha256 ${hs.slice(0, 12)}… verificado)`);
      })));

  s.tool("caronte_run_command",
    "Ejecuta un comando de shell completo en el equipo remoto (npm install, git pull, etc.).",
    { host: z.string(), command: z.string() },
    wrap(({ host, command }) => guarded(
      { tool: "run_command", host, cwd: cwdOf(host), command },
      async () => {
        if (HOSTS[host]?.local) {
          const { stdout, stderr } = await exec(command, { timeout: CMD_TIMEOUT, maxBuffer: MAXBUF });
          return ok((stdout || stderr || "").trim() || "(sin salida)");
        }
        return ok(await runFixed("ssh", [ssh(host), command], CMD_TIMEOUT) || "(sin salida)");
      })));

  return s;
}

// ─────────────────────────── HTTP ───────────────────────────
const app = express();
app.use(express.json({ limit: "25mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" })); // /token y /callback (form)

app.get("/health", (_req, res) => res.json({ ok: true, name: "caronte" }));

// Monta metadata + /register + /authorize + /token + /callback (públicos).
if (oauth) oauth.mount(app);

// ── AUTH del endpoint MCP: JWT de Cloudflare Access, token fijo o JWT de OAuth ──
// El token fijo solo entra por cabecera (nunca en la URL: las URLs quedan en
// logs e historiales). Para claude.ai, que no permite cabeceras propias en un
// conector, se usa OAuth o Cloudflare Access.
async function authRequest(req) {
  const cfJwt = req.headers["cf-access-jwt-assertion"];
  if (access && cfJwt) {
    const p = await access.verify(cfJwt);
    if (p) return { kind: "access", sub: p.sub, client: access.client(p) };
  }
  const authz = req.headers.authorization || "";
  const bearer = authz.startsWith("Bearer ") ? authz.slice(7).trim() : null;
  const staticTok = bearer || null;
  if (staticTok && staticTok === TOKEN) return { kind: "static" };
  if (oauth && bearer) {
    const v = oauth.verifyAccessToken(bearer);
    if (v) return { kind: "oauth", sub: v.sub };
  }
  return null;
}
function unauth(res, body = true) {
  if (oauth) res.set("WWW-Authenticate", oauth.wwwAuthenticate); // dispara descubrimiento OAuth
  res.status(401);
  return body ? res.json({ error: "unauthorized" }) : res.end();
}

// ── Transporte STATELESS (26 oct 2026): servidor+transporte nuevos por request.
// Antes era stateful con barrido de sesiones idle >30 min y borrado en onclose:
// un hilo de claude.ai que descansaba 30 min (o un parpadeo del túnel) recibía
// 404 "session not found" y el conector quedaba muerto hasta abrir hilo nuevo.
// Caronte solo expone tools (sin notificaciones servidor→cliente), así que no
// pierde nada en modo stateless. Un Mcp-Session-Id recibido se ignora.
app.post("/mcp", async (req, res) => {
  if (!(await authRequest(req))) return unauth(res);
  try {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { try { transport.close(); } catch { /* */ } });
    const server = buildServer();
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    if (!res.headersSent) res.status(500).json({ error: String(e) });
  }
});

// Sin sesiones no hay stream de servidor ni terminación de sesión (405 por spec).
app.get("/mcp", async (req, res) => {
  if (!(await authRequest(req))) return unauth(res, false);
  res.set("Allow", "POST").status(405).end();
});
app.delete("/mcp", async (req, res) => {
  if (!(await authRequest(req))) return unauth(res, false);
  res.set("Allow", "POST").status(405).end();
});

app.listen(PORT, "127.0.0.1", () => {
  enforceAppendOnly();
  console.log(`caronte en http://127.0.0.1:${PORT}/mcp`);
  console.log(`bitácora: ${AUDIT_LOG_PATH} (append-only)`);
  console.log(`timeout run_command: ${CMD_TIMEOUT}ms | I/O: ${IO_TIMEOUT}ms`);
  console.log("🚦 Dos niveles: ROJO bloquea (secretos, config de IA, persistencia, destructivos) — todo lo demás FLUYE sin aprobación.");
  console.log(oauth
    ? `🔑 OAuth 2.1 activo — issuer ${PUBLIC_URL}, email permitido ${OAUTH_EMAIL}`
    : "🔑 OAuth desactivado (faltan CARONTE_PUBLIC_URL / CARONTE_OAUTH_ALLOWED_EMAIL).");
  console.log(access
    ? `🛡️  Cloudflare Access activo (${ACCESS_TEAM}).`
    : "🛡️  Cloudflare Access desactivado (faltan CARONTE_ACCESS_TEAM_DOMAIN / _AUD / _EMAIL).");
});
