// oauth.mjs — OAuth 2.1 (PKCE S256, DCR, audiencia RFC 8707) para Caronte.
//
// Caronte es su PROPIO Authorization Server e IdP. Emite su propio JWT (HS256).
// Login = UN email permitido + el token del servidor (CARONTE_TOKEN), sin
// Google/GitHub. El correo solo no basta: cualquiera que lo sepa podría
// autorizarse si la URL es pública.
//
// Es una SEGUNDA vía de auth: el token fijo por cabecera sigue funcionando
// aparte (lo maneja server.mjs). Aquí solo va lo de OAuth.
//
// Sin dependencias nuevas: JWT/PKCE con node:crypto.

import { createHmac, createHash, randomUUID, randomBytes, timingSafeEqual } from "node:crypto";

const b64urlJson = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const htmlEscape = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function signJWT(payload, secret) {
  const head = b64urlJson({ alg: "HS256", typ: "JWT" });
  const body = b64urlJson(payload);
  const data = `${head}.${body}`;
  const sig = createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyJWT(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const [h, b, s] = parts;
  const expected = createHmac("sha256", secret).update(`${h}.${b}`).digest("base64url");
  const a = Buffer.from(s), e = Buffer.from(expected);
  if (a.length !== e.length || !timingSafeEqual(a, e)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(b, "base64url").toString("utf8")); } catch { return null; }
  if (payload.exp && Math.floor(Date.now() / 1000) > payload.exp) return null;
  return payload;
}

// PKCE S256: BASE64URL(SHA256(verifier)) === challenge
function verifyPkce(verifier, challenge) {
  if (!verifier || !challenge) return false;
  const h = createHash("sha256").update(String(verifier)).digest("base64url");
  const a = Buffer.from(h), e = Buffer.from(String(challenge));
  return a.length === e.length && timingSafeEqual(a, e);
}

// config: { publicUrl, allowedEmail, loginSecret, jwtSecret, tokenTtlSec }
export function createOAuth(config) {
  const publicUrl = config.publicUrl.replace(/\/+$/, "");
  const RESOURCE = `${publicUrl}/mcp`;
  const allowedEmail = (config.allowedEmail || "").trim().toLowerCase();
  const jwtSecret = config.jwtSecret;
  if (!config.loginSecret) throw new Error("oauth: falta loginSecret (CARONTE_TOKEN)");
  const loginHash = createHash("sha256").update(String(config.loginSecret)).digest();
  const loginOk = (t) => timingSafeEqual(createHash("sha256").update(String(t || "")).digest(), loginHash);
  const tokenTtlSec = config.tokenTtlSec || 2592000; // 30 días por defecto (uso personal)

  const PRM_URL = `${publicUrl}/.well-known/oauth-protected-resource`;
  const wwwAuthenticate = `Bearer resource_metadata="${PRM_URL}"`;

  const clients = new Map(); // client_id -> { redirect_uris }
  const codes = new Map();   // code -> { client_id, redirect_uri, code_challenge, resource, exp }

  // Valida un access token para /mcp. Devuelve { sub } o null.
  function verifyAccessToken(token) {
    const p = verifyJWT(token, jwtSecret);
    if (!p) return null;
    if (p.aud !== RESOURCE) return null; // audiencia EXACTA (RFC 8707)
    return { sub: p.sub, scope: p.scope };
  }

  function consentHtml(p) {
    const hidden = ["client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "resource", "scope"]
      .map((k) => `<input type="hidden" name="${k}" value="${htmlEscape(p[k])}">`).join("\n");
    return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Autorizar Caronte</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;max-width:420px;margin:12vh auto;padding:0 20px;color:#111}
h1{font-size:20px}.muted{color:#666;font-size:14px}input[type=email],input[type=password]{width:100%;padding:10px;font-size:16px;margin:12px 0;box-sizing:border-box}
button{font-size:16px;padding:10px 18px;border:0;border-radius:8px;cursor:pointer}.ok{background:#111;color:#fff}.no{background:#eee;color:#111;margin-left:8px}</style>
</head><body>
<h1>🟠 Autorizar acceso a Caronte</h1>
<p class="muted">Una app de Claude está pidiendo conectar a tu servidor Caronte
(<code>${htmlEscape(RESOURCE)}</code>). Escribe tu email y el token del servidor
(<code>CARONTE_TOKEN</code> del archivo .env) para autorizar.</p>
<form method="post" action="${htmlEscape(publicUrl)}/callback">
${hidden}
<input type="email" name="email" placeholder="tu-email@ejemplo.com" required autofocus>
<input type="password" name="token" placeholder="CARONTE_TOKEN" required autocomplete="off">
<div><button class="ok" type="submit">Autorizar</button>
<button class="no" type="submit" name="deny" value="1" formnovalidate>Cancelar</button></div>
</form>
<p class="muted" style="margin-top:24px">Después de autorizar, las acciones en rojo
(secretos, config de IA, persistencia, comandos destructivos) siguen bloqueadas.</p>
</body></html>`;
  }

  function mount(app) {
    // ── Metadata (públicos, sin auth) ──
    const prm = {
      resource: RESOURCE,
      authorization_servers: [publicUrl],
      bearer_methods_supported: ["header"],
    };
    // RFC 9728: recurso con path → PRM en /.well-known/oauth-protected-resource/<path>.
    // Servimos ambas variantes para tolerar cómo lo sondee el cliente.
    app.get("/.well-known/oauth-protected-resource", (_req, res) => res.json(prm));
    app.get("/.well-known/oauth-protected-resource/mcp", (_req, res) => res.json(prm));

    app.get("/.well-known/oauth-authorization-server", (_req, res) => res.json({
      issuer: publicUrl,
      authorization_endpoint: `${publicUrl}/authorize`,
      token_endpoint: `${publicUrl}/token`,
      registration_endpoint: `${publicUrl}/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["mcp"],
    }));

    // ── DCR: registro dinámico de cliente (público, sin pre-registro) ──
    app.post("/register", (req, res) => {
      const meta = req.body || {};
      const redirect_uris = Array.isArray(meta.redirect_uris) ? meta.redirect_uris : [];
      if (redirect_uris.length === 0) {
        return res.status(400).json({ error: "invalid_client_metadata", error_description: "redirect_uris requerido" });
      }
      const client_id = `caronte-${randomUUID()}`;
      clients.set(client_id, { redirect_uris });
      res.status(201).json({
        client_id,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        redirect_uris,
        token_endpoint_auth_method: "none", // cliente público
        grant_types: ["authorization_code"],
        response_types: ["code"],
      });
    });

    // ── /authorize: pantalla de consentimiento ──
    app.get("/authorize", (req, res) => {
      const q = req.query;
      const client = clients.get(q.client_id);
      if (!client) return res.status(400).send("client_id desconocido (registra con DCR primero).");
      if (!client.redirect_uris.includes(q.redirect_uri)) return res.status(400).send("redirect_uri no registrada.");
      if (q.response_type !== "code") return res.status(400).send("response_type debe ser 'code'.");
      if (q.code_challenge_method !== "S256" || !q.code_challenge) return res.status(400).send("PKCE S256 requerido.");
      res.type("html").send(consentHtml(q));
    });

    // ── /callback: submit del consentimiento → emite el código ──
    app.post("/callback", (req, res) => {
      const b = req.body || {};
      const client = clients.get(b.client_id);
      if (!client || !client.redirect_uris.includes(b.redirect_uri)) return res.status(400).send("cliente/redirect inválido.");
      if (b.deny) {
        const u = new URL(b.redirect_uri);
        u.searchParams.set("error", "access_denied");
        if (b.state) u.searchParams.set("state", b.state);
        return res.redirect(302, u.toString());
      }
      const emailOk = (b.email || "").trim().toLowerCase() === allowedEmail;
      if (!loginOk(b.token) || !emailOk) {
        return res.status(403).type("html").send("<p>Email o token incorrecto.</p>");
      }
      const code = randomBytes(32).toString("base64url");
      codes.set(code, {
        client_id: b.client_id,
        redirect_uri: b.redirect_uri,
        code_challenge: b.code_challenge,
        resource: b.resource || RESOURCE,
        exp: Date.now() + 60_000, // 60s
      });
      const u = new URL(b.redirect_uri);
      u.searchParams.set("code", code);
      if (b.state) u.searchParams.set("state", b.state);
      res.redirect(302, u.toString());
    });

    // ── /token: intercambia código + PKCE por el JWT ──
    app.post("/token", (req, res) => {
      const b = req.body || {};
      if (b.grant_type !== "authorization_code") {
        return res.status(400).json({ error: "unsupported_grant_type" });
      }
      const rec = codes.get(b.code);
      if (!rec) return res.status(400).json({ error: "invalid_grant", error_description: "código inválido" });
      codes.delete(b.code); // single-use
      if (rec.exp < Date.now()) return res.status(400).json({ error: "invalid_grant", error_description: "código expirado" });
      if (rec.client_id !== b.client_id) return res.status(400).json({ error: "invalid_grant", error_description: "client_id no coincide" });
      if (rec.redirect_uri !== b.redirect_uri) return res.status(400).json({ error: "invalid_grant", error_description: "redirect_uri no coincide" });
      if (!verifyPkce(b.code_verifier, rec.code_challenge)) return res.status(400).json({ error: "invalid_grant", error_description: "PKCE falló" });

      const now = Math.floor(Date.now() / 1000);
      const access_token = signJWT({
        iss: publicUrl,
        sub: allowedEmail,
        aud: rec.resource,          // audiencia = resource pedido (RFC 8707)
        iat: now,
        exp: now + tokenTtlSec,
        scope: "mcp",
      }, jwtSecret);
      res.json({ access_token, token_type: "Bearer", expires_in: tokenTtlSec, scope: "mcp" });
    });
  }

  return { mount, verifyAccessToken, wwwAuthenticate, RESOURCE, PRM_URL, publicUrl };
}
