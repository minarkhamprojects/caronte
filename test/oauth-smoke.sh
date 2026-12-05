#!/usr/bin/env bash
# oauth-smoke.sh — flujo OAuth 2.1 completo contra un Caronte efímero, con curl.
# Simula lo que hará claude.ai: 401 → metadata → DCR → authorize → callback →
# token → initialize → tools/list. Más retrocompat del token fijo y bordes.
#
#   bash test/oauth-smoke.sh
#
# Arranca el server en :8799 (OAuth on, READ-ONLY, sin tocar la instancia viva),
# corre todo, y lo apaga al salir.

set -uo pipefail
cd "$(dirname "$0")/.."
NODE=/opt/homebrew/bin/node
BASE="http://localhost:8799"
T="testtoken"
AUD="/tmp/oauth_smoke_audit.jsonl"
CT='content-type:application/json'
ACC='accept:application/json, text/event-stream'
PV='2025-06-18'

pass=0; fail=0
chk(){  if [ "$2" = "$3" ]; then echo "✅ $1"; pass=$((pass+1)); else echo "❌ $1 (got '$2' want '$3')"; fail=$((fail+1)); fi; }
chkc(){ if printf '%s' "$2" | grep -q -- "$3"; then echo "✅ $1"; pass=$((pass+1)); else echo "❌ $1 (falta '$3')"; fail=$((fail+1)); fi; }

# ── arrancar server efímero ──
chflags nouappnd "$AUD" 2>/dev/null; rm -f "$AUD" 2>/dev/null
CARONTE_TOKEN="$T" CARONTE_PORT=8799 \
  CARONTE_PUBLIC_URL="$BASE" \
  CARONTE_OAUTH_ALLOWED_EMAIL="test@example.com" \
  CARONTE_OAUTH_JWT_SECRET="smoke-secret-fijo" \
  CARONTE_AUDIT_LOG="$AUD" \
  nohup "$NODE" server.mjs > /tmp/oauth_smoke.log 2>&1 &
SRV=$!
cleanup(){ kill "$SRV" 2>/dev/null; chflags nouappnd "$AUD" 2>/dev/null; rm -f "$AUD" /tmp/oauth_smoke.log 2>/dev/null; }
trap cleanup EXIT
for i in $(seq 1 20); do curl -s "$BASE/health" >/dev/null 2>&1 && break; sleep 0.3; done

echo "── 1. 401 + WWW-Authenticate (dispara descubrimiento OAuth) ──"
H=$(curl -s -D - -o /dev/null "$BASE/mcp" -X POST -H "$CT" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')
chk  "sin token → 401" "$(printf '%s' "$H" | head -1 | awk '{print $2}')" "401"
chkc "WWW-Authenticate → PRM" "$H" 'resource_metadata'

echo "── 2. Protected Resource Metadata ──"
PRM=$(curl -s "$BASE/.well-known/oauth-protected-resource")
chkc "PRM.resource = $BASE/mcp" "$PRM" "$BASE/mcp"
chkc "PRM.authorization_servers" "$PRM" 'authorization_servers'
chk  "variante con path /mcp responde 200" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/.well-known/oauth-protected-resource/mcp")" "200"

echo "── 3. Authorization Server Metadata ──"
AS=$(curl -s "$BASE/.well-known/oauth-authorization-server")
chkc "AS.registration_endpoint" "$AS" '/register'
chkc "AS.code_challenge_methods S256" "$AS" 'S256'
chkc "AS.token_endpoint_auth none" "$AS" '"none"'

echo "── 4. DCR (registro dinámico, cliente público) ──"
REG=$(curl -s "$BASE/register" -H "$CT" -d '{"redirect_uris":["http://localhost/cb"],"token_endpoint_auth_method":"none"}')
CID=$(printf '%s' "$REG" | "$NODE" -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{process.stdout.write(JSON.parse(d).client_id||"")}catch{}})')
chkc "DCR → client_id" "$CID" 'caronte-'
chkc "DCR → auth_method none" "$REG" '"none"'

echo "── 5. PKCE S256 ──"
VERIFIER=$(openssl rand -hex 40)
CHALLENGE=$(printf '%s' "$VERIFIER" | openssl dgst -sha256 -binary | openssl base64 | tr '+/' '-_' | tr -d '=')

echo "── 6. /authorize → pantalla de consentimiento (HTML) ──"
AC=$(curl -s -o /dev/null -w '%{http_code}' -G "$BASE/authorize" \
  --data-urlencode "response_type=code" --data-urlencode "client_id=$CID" \
  --data-urlencode "redirect_uri=http://localhost/cb" \
  --data-urlencode "code_challenge=$CHALLENGE" --data-urlencode "code_challenge_method=S256" \
  --data-urlencode "state=xyz" --data-urlencode "resource=$BASE/mcp")
chk "authorize → 200 (form)" "$AC" "200"

echo "── 7. /callback: consentimiento → emite código (302) ──"
LOC=$(curl -s -D - -o /dev/null "$BASE/callback" -X POST \
  --data-urlencode "email=test@example.com" --data-urlencode "client_id=$CID" \
  --data-urlencode "redirect_uri=http://localhost/cb" \
  --data-urlencode "code_challenge=$CHALLENGE" --data-urlencode "code_challenge_method=S256" \
  --data-urlencode "state=xyz" --data-urlencode "resource=$BASE/mcp" | grep -i '^location:')
chkc "callback preserva state" "$LOC" 'state=xyz'
CODE=$(printf '%s' "$LOC" | grep -o 'code=[^&[:space:]]*' | head -1 | cut -d= -f2)
chkc "callback emitió code" "$CODE" '.'
BAD=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/callback" -X POST \
  --data-urlencode "email=intruso@x.com" --data-urlencode "client_id=$CID" \
  --data-urlencode "redirect_uri=http://localhost/cb" \
  --data-urlencode "code_challenge=$CHALLENGE" --data-urlencode "code_challenge_method=S256")
chk "email fuera de allowlist → 403" "$BAD" "403"

echo "── 8. /token: código + PKCE → JWT ──"
TOK=$(curl -s "$BASE/token" -X POST \
  --data-urlencode "grant_type=authorization_code" --data-urlencode "code=$CODE" \
  --data-urlencode "redirect_uri=http://localhost/cb" --data-urlencode "client_id=$CID" \
  --data-urlencode "code_verifier=$VERIFIER")
JWT=$(printf '%s' "$TOK" | "$NODE" -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{process.stdout.write(JSON.parse(d).access_token||"")}catch{}})')
chkc "token → access_token (JWT)" "$JWT" '.'
AUDCLAIM=$(printf '%s' "$JWT" | cut -d. -f2 | tr '_-' '/+' | { read x; printf '%s==' "$x"; } | base64 -d 2>/dev/null)
chkc "aud del JWT = resource (RFC 8707)" "$AUDCLAIM" "$BASE/mcp"

echo "── 9. initialize con el JWT → sesión ──"
INIT=$(curl -s -D - "$BASE/mcp" -X POST -H "authorization: Bearer $JWT" -H "$CT" -H "$ACC" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"$PV\",\"capabilities\":{},\"clientInfo\":{\"name\":\"smoke\",\"version\":\"1\"}}}")
SID=$(printf '%s' "$INIT" | grep -i '^mcp-session-id:' | awk '{print $2}' | tr -d '\r')
chkc "initialize (OAuth) → Mcp-Session-Id" "$SID" '.'
curl -s "$BASE/mcp" -X POST -H "authorization: Bearer $JWT" -H "mcp-session-id: $SID" -H "$CT" -H "$ACC" \
  -d '{"jsonrpc":"2.0","method":"notifications/initialized"}' >/dev/null

echo "── 10. tools/list con JWT + sesión ──"
TL=$(curl -s "$BASE/mcp" -X POST -H "authorization: Bearer $JWT" -H "mcp-session-id: $SID" -H "$CT" -H "$ACC" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}')
chkc "tools/list (OAuth) lista run_command" "$TL" 'run_command'

echo "── 10b. Los controles de seguridad aplican IGUAL a peticiones OAuth ──"
RC=$(curl -s "$BASE/mcp" -X POST -H "authorization: Bearer $JWT" -H "mcp-session-id: $SID" -H "$CT" -H "$ACC" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"read_text","arguments":{"host":"server","path":"/tmp/zz/.env"}}}')
chkc "read_text .env vía OAuth → ROJO (ruta roja aplica)" "$RC" 'ROJO'
RA=$(curl -s "$BASE/mcp" -X POST -H "authorization: Bearer $JWT" -H "mcp-session-id: $SID" -H "$CT" -H "$ACC" \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"run_command","arguments":{"host":"server","command":"npm install x"}}}')
chkc "ámbar vía OAuth en READ-ONLY → rechazado (gate aplica)" "$RA" 'READ-ONLY'

echo "── 11. Retrocompat: token fijo por ?key= (Claude Code / curl) ──"
I2=$(curl -s -D - "$BASE/mcp?key=$T" -X POST -H "$CT" -H "$ACC" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"$PV\",\"capabilities\":{},\"clientInfo\":{\"name\":\"smoke2\",\"version\":\"1\"}}}")
SID2=$(printf '%s' "$I2" | grep -i '^mcp-session-id:' | awk '{print $2}' | tr -d '\r')
chkc "static ?key= initialize → sesión" "$SID2" '.'
curl -s "$BASE/mcp?key=$T" -X POST -H "mcp-session-id: $SID2" -H "$CT" -H "$ACC" \
  -d '{"jsonrpc":"2.0","method":"notifications/initialized"}' >/dev/null
TL2=$(curl -s "$BASE/mcp?key=$T" -X POST -H "mcp-session-id: $SID2" -H "$CT" -H "$ACC" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}')
chkc "static token tools/list" "$TL2" 'run_command'
# Header Bearer con el token fijo también:
I3=$(curl -s -D - "$BASE/mcp" -X POST -H "authorization: Bearer $T" -H "$CT" -H "$ACC" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"$PV\",\"capabilities\":{},\"clientInfo\":{\"name\":\"smoke3\",\"version\":\"1\"}}}")
chkc "static Bearer header initialize → sesión" "$(printf '%s' "$I3" | grep -i '^mcp-session-id:')" 'mcp-session-id'

echo "── 12. Bordes ──"
S404=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/mcp?key=$T" -X POST -H "mcp-session-id: no-existe" -H "$CT" -H "$ACC" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/list"}')
chk "sesión inexistente → 404" "$S404" "404"
BJ=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/mcp" -X POST -H "authorization: Bearer ${JWT}TAMPER" -H "$CT" -H "$ACC" \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"$PV\",\"capabilities\":{},\"clientInfo\":{\"name\":\"x\",\"version\":\"1\"}}}")
chk "JWT manipulado (firma inválida) → 401" "$BJ" "401"

echo
echo "$pass pass, $fail fail"
[ "$fail" = 0 ]
