'use strict';
// access-jwt.cjs — validación del JWT de Cloudflare Access (cabecera
// Cf-Access-Jwt-Assertion) para servidores MCP detrás de Access + Managed OAuth.
// Sin estado: el verificador cachea las llaves públicas del equipo una hora.
// Sin dependencias: RS256 con node:crypto contra los certs del equipo.
//
// Uso:
//   const { createAccessVerifier } = require('./access-jwt.cjs');
//   const access = createAccessVerifier({ team, aud, email, log });
//   const payload = await access.verify(req.headers['cf-access-jwt-assertion']);
//   if (payload) access.client(payload)  // 'claude' | 'chatgpt' | 'oauth'

const crypto = require('node:crypto');

function createAccessVerifier({ team, aud, email, log = console.error }) {
  if (!team || !aud || !email) throw new Error('access-jwt: faltan team/aud/email');
  const iss = `https://${team}`;
  const certsUrl = `${iss}/cdn-cgi/access/certs`;
  const allowed = String(email).toLowerCase();
  let keys = new Map();
  let loadedAt = 0;

  async function loadKeys(force = false) {
    if (!force && keys.size && Date.now() - loadedAt < 3600000) return;
    const r = await fetch(certsUrl, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`certs HTTP ${r.status}`);
    const body = await r.json();
    const next = new Map();
    for (const k of body.keys || []) {
      if (k.kty === 'RSA' && k.kid) next.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' }));
    }
    if (!next.size) throw new Error('certs sin llaves RSA');
    keys = next;
    loadedAt = Date.now();
  }

  const json = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
  const fail = (why) => { log(`JWT de Access rechazado: ${why}`); return null; };

  async function verify(jwt) {
    if (!jwt) return null;
    try {
      const parts = String(jwt).split('.');
      if (parts.length !== 3) return fail('formato');
      const header = json(parts[0]);
      const payload = json(parts[1]);
      if (header.alg !== 'RS256') return fail(`alg ${header.alg}`);
      await loadKeys();
      let key = keys.get(header.kid);
      if (!key) { await loadKeys(true); key = keys.get(header.kid); }
      if (!key) return fail('kid desconocido');
      const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
      if (!ok) return fail('firma');
      const now = Math.floor(Date.now() / 1000);
      if (typeof payload.exp !== 'number' || payload.exp < now - 30) return fail('expirado');
      if (typeof payload.nbf === 'number' && payload.nbf > now + 30) return fail('nbf');
      if (payload.iss !== iss) return fail(`iss ${payload.iss}`);
      const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      if (!auds.includes(aud)) return fail('aud');
      const em = String(payload.email || '').toLowerCase();
      if (em !== allowed) return fail(`correo ${em || '(vacío)'}`);
      return payload;
    } catch (e) {
      return fail(`error ${e && e.message}`);
    }
  }

  // Cliente según la redirección OAuth registrada (claim oauth.client_redirect_uri).
  function client(payload) {
    const uri = String((payload && payload.oauth && payload.oauth.client_redirect_uri) || '');
    if (uri.startsWith('https://claude.ai/')) return 'claude';
    if (uri.startsWith('https://chatgpt.com/')) return 'chatgpt';
    return 'oauth';
  }

  return { verify, client };
}

module.exports = { createAccessVerifier };
