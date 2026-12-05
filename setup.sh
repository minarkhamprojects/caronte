#!/usr/bin/env bash
set -e

echo "========================================"
echo "   Caronte -- Setup interactivo"
echo "========================================"
echo ""


# 1. Verificar dependencias
echo ""
echo "Verificando dependencias..."
if ! command -v node &>/dev/null; then
  echo "Node.js no encontrado. Instalalo: https://nodejs.org"
  exit 1
fi
echo "  Node.js $(node -v)"

if ! command -v npm &>/dev/null; then
  echo "npm no encontrado."
  exit 1
fi
echo "  npm $(npm -v)"

# 2. npm install
echo ""
echo "Instalando dependencias..."
npm install

# 3. Generar .env
echo ""
if [ -f .env ]; then
  echo "Ya existe .env -- se conserva."
else
  echo "Generando .env..."
  TOKEN=$(node -e "console.log(require('crypto').randomUUID().replace(/-/g,''))")
  cat > .env << ENVEOF
# Caronte - Configuracion
CARONTE_TOKEN=${TOKEN}
CARONTE_PORT=8788
CARONTE_LOCAL_NAME=server
CARONTE_REMOTE_HOSTS=[]
ENVEOF
  echo "  Token generado: ${TOKEN:0:16}... (guardado en .env)"
fi

# 4. Configurar hosts remotos
echo ""
echo "Configuracion de hosts remotos"
echo "  El servidor local ya esta configurado como 'server'."
echo "  Quieres anadir un host remoto via SSH? (s/N): "
read -r ADD_REMOTE
if [[ "$ADD_REMOTE" =~ ^[sSyY] ]]; then
  echo "  Nombre del host (ej: laptop): "
  read -r REMOTE_NAME
  echo "  SSH target (ej: usuario@ip): "
  read -r REMOTE_SSH
  echo "  Probando conexion SSH..."
  if ssh -o StrictHostKeyChecking=accept-new -o ConnectTimeout=5 "$REMOTE_SSH" "echo OK" 2>/dev/null; then
    echo "  Conexion SSH exitosa"
    EXISTING=$(grep CARONTE_REMOTE_HOSTS .env | cut -d= -f2-)
    if [ "$EXISTING" = "[]" ] || [ -z "$EXISTING" ]; then
      NEW_JSON="[{\"name\":\"${REMOTE_NAME}\",\"ssh\":\"${REMOTE_SSH}\"}]"
    else
      NEW_JSON=$(echo "$EXISTING" | node -e "
        let hosts = [];
        try { hosts = JSON.parse(require('fs').readFileSync('/dev/stdin','utf8')); } catch {}
        hosts.push({name: '${REMOTE_NAME}', ssh: '${REMOTE_SSH}'});
        console.log(JSON.stringify(hosts));
      ")
    fi
    if [[ "$OSTYPE" == "darwin"* ]]; then
      sed -i '' "s|CARONTE_REMOTE_HOSTS=.*|CARONTE_REMOTE_HOSTS=${NEW_JSON}|" .env
    else
      sed -i "s|CARONTE_REMOTE_HOSTS=.*|CARONTE_REMOTE_HOSTS=${NEW_JSON}|" .env
    fi
    echo "  Host '${REMOTE_NAME}' agregado a .env"
  else
    echo "  No se pudo conectar. Revisa el target SSH. Edita .env manualmente."
  fi
fi

# 5. Resumen
echo ""
echo "========================================"
echo "   Caronte listo"
echo "========================================"
echo ""
echo "  Iniciar:         node server.mjs"
echo "  Con pm2:         pm2 start ecosystem.config.cjs"
echo "  Health check:    curl http://127.0.0.1:8788/health"
echo "  Logs (pm2):      pm2 logs caronte"
echo "  Editar .env:     $PWD/.env"
echo ""
