#!/usr/bin/env bash
# setup.sh — instalación interactiva de Caronte en la máquina servidor.
# Crea .env (si no existe), instala dependencias y prueba SSH a la laptop.
# No arranca nada: al final imprime los comandos para hacerlo.
set -euo pipefail
cd "$(dirname "$0")"

echo "========================================"
echo "   Caronte — instalación"
echo "========================================"

# 1. Dependencias
if ! command -v node >/dev/null 2>&1; then
  echo "Falta Node.js (22 o más nuevo). En macOS: brew install node"
  exit 1
fi
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Node.js $(node -v) es muy viejo; se necesita 22 o más nuevo."
  exit 1
fi
echo "Node.js $(node -v) ✔"

echo "Instalando dependencias..."
npm ci --no-audit --no-fund

# 2. .env
if [ -f .env ]; then
  echo ".env ya existe — no lo toco."
else
  printf "Nombre de ESTA máquina para Caronte [mini]: "
  read -r LOCAL_NAME
  LOCAL_NAME=${LOCAL_NAME:-mini}

  REMOTE_JSON="[]"
  printf "¿Agregar una laptop por SSH (Tailscale)? (s/N): "
  read -r ADD
  if [[ "$ADD" =~ ^[sSyY] ]]; then
    printf "  Nombre de la laptop [laptop]: "
    read -r R_NAME
    R_NAME=${R_NAME:-laptop}
    printf "  Destino SSH (usuario@nombre-tailscale, p. ej. ana@mi-laptop): "
    read -r R_SSH
    echo "  Probando: ssh $R_SSH ..."
    if ssh -o BatchMode=yes -o ConnectTimeout=5 "$R_SSH" true 2>/dev/null; then
      echo "  SSH OK ✔"
    else
      echo "  ⚠️  No conectó sin contraseña. Revisa docs/INSTALACION.md (paso 3)."
      echo "     Se guarda igual; puedes corregirlo en .env."
    fi
    REMOTE_JSON=$(R_NAME="$R_NAME" R_SSH="$R_SSH" node -e 'console.log(JSON.stringify([{name:process.env.R_NAME, ssh:process.env.R_SSH}]))')
  fi

  TOKEN=$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
  umask 077
  cat > .env <<EOF
# Caronte — configuración local. NO subir a git. Ver .env.example.
CARONTE_TOKEN=${TOKEN}
CARONTE_PORT=8788
CARONTE_LOCAL_NAME=${LOCAL_NAME}
CARONTE_REMOTE_HOSTS=${REMOTE_JSON}
EOF
  echo ".env creado (permisos 600). Token: ${TOKEN:0:8}… (completo en .env)"
fi

# 3. Siguientes pasos
cat <<'EOF'

========================================
   Listo. Siguientes pasos
========================================
  Probar a mano:      npm start
  Dejarlo corriendo:  npm i -g pm2
                      pm2 start ecosystem.config.cjs && pm2 save
                      pm2 startup   (y corre el comando que imprime)
  Comprobar:          curl http://127.0.0.1:8788/health
  Conectar Claude:    ver docs/INSTALACION.md
EOF
