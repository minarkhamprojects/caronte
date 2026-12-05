# Instalación: Mac mini + laptop + celular, por Tailscale

Guía para empezar de cero. Al terminar:

- El **Mac mini** corre Caronte todo el día.
- Claude puede trabajar en el **mini** y en tu **laptop** (por SSH a través de Tailscale).
- Puedes usarlo desde **claude.ai** (web, app de escritorio, app del celular) y desde **Claude Code**.

Tiempo aproximado: 45–60 minutos. Los nombres de menús de macOS, Tailscale, Cloudflare y claude.ai
pueden cambiar con el tiempo; si uno no coincide, busca el equivalente.

## 0. Qué necesitas

- Un Mac que pueda quedarse encendido (aquí, "el mini") y tu laptop Mac.
- Cuenta de [Tailscale](https://tailscale.com) (el plan personal gratuito alcanza).
- Cuenta de claude.ai con conectores personalizados disponibles en tu plan.
- Para el celular / claude.ai: una URL pública. Este documento usa **Tailscale Funnel** (no requiere
  dominio). Si ya tienes un dominio en Cloudflare, ve la alternativa del paso 5.

En los comandos, cambia lo que está entre `<...>` por tus datos.

## 1. Tailscale en el mini, la laptop y el celular

1. Instala Tailscale en las tres (App Store o tailscale.com/download) y entra con **la misma cuenta**.
2. En la consola de Tailscale (login.tailscale.com → *DNS*), deja activado **MagicDNS**: así cada
   máquina tiene un nombre fijo (p. ej. `mini`, `mi-laptop`).
3. En el mini, abre Terminal y anota los nombres:
   ```bash
   tailscale status
   ```

## 2. Instalar Caronte en el mini

1. Que el mini no se duerma: *Ajustes del Sistema → Energía* → activa "Evitar que el equipo entre en
   reposo automáticamente cuando la pantalla esté apagada" (el nombre varía según el modelo).
2. Instala Homebrew (brew.sh) si no lo tienes, y luego:
   ```bash
   brew install node git
   npm install -g pm2
   ```
3. Descarga Caronte y corre el instalador:
   ```bash
   git clone https://github.com/minarkhamprojects/caronte ~/caronte
   cd ~/caronte
   npm run setup
   ```
   Te pregunta el nombre de esta máquina (deja `mini`) y si quieres agregar una laptop (puedes decir
   que no y hacerlo en el paso 3). Crea `.env` con un token aleatorio.
4. Arráncalo y haz que reviva solo tras un reinicio del mini:
   ```bash
   pm2 start ecosystem.config.cjs
   pm2 save
   pm2 startup        # imprime un comando con sudo: cópialo y córrelo
   ```
5. Comprueba:
   ```bash
   curl -s http://127.0.0.1:8788/health     # → {"ok":true,"name":"caronte"}
   pm2 logs caronte --lines 20 --nostream
   ```

## 3. La laptop como máquina que Claude puede operar

Caronte entra a la laptop por SSH desde el mini.

1. En la **laptop**: *Ajustes del Sistema → General → Compartir → Inicio de sesión remoto* →
   actívalo para tu usuario. Anota tu usuario (`whoami` en Terminal).
2. En el **mini**, crea una llave (si ya tienes `~/.ssh/id_ed25519`, sáltate el primer comando) y
   cópiala a la laptop:
   ```bash
   ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519
   ssh-copy-id <usuario-laptop>@<nombre-tailscale-laptop>
   ssh <usuario-laptop>@<nombre-tailscale-laptop> true && echo "SSH OK"
   ```
   El último comando debe decir `SSH OK` **sin pedir contraseña**.
3. En el mini, edita `~/caronte/.env` y pon la laptop (todo en una línea):
   ```
   CARONTE_REMOTE_HOSTS=[{"name":"laptop","ssh":"<usuario-laptop>@<nombre-tailscale-laptop>"}]
   ```
4. Reinicia Caronte releyendo `.env`:
   ```bash
   cd ~/caronte && pm2 startOrReload ecosystem.config.cjs --only caronte --update-env && pm2 save
   ```

Si la laptop está dormida o sin Tailscale, las herramientas con `host: "laptop"` fallan con un
error de SSH; el resto sigue funcionando.

## 4. Claude Code en la laptop (solo tu red, sin URL pública)

1. En el mini, publica Caronte **solo dentro de tu red Tailscale**:
   ```bash
   tailscale serve --bg 8788
   tailscale serve status        # muestra la URL: https://<mini>.<tu-red>.ts.net
   ```
   (Si vas a usar Funnel en el paso 5, sáltate este paso: Funnel da la misma URL.)
2. En la laptop, registra el servidor en Claude Code con el token de `~/caronte/.env` del mini
   (`CARONTE_TOKEN`):
   ```bash
   claude mcp add --transport http caronte https://<mini>.<tu-red>.ts.net/mcp \
     --header "Authorization: Bearer <CARONTE_TOKEN>"
   ```
3. Abre `claude` y pide: *"Con caronte, lista `~` en el host mini"*.

## 5. claude.ai y el celular (URL pública)

claude.ai se conecta desde los servidores de Anthropic, no desde tu teléfono, así que necesita una
URL pública. Caronte la protege con OAuth (correo + token).

**Opción A — Tailscale Funnel (sin dominio propio):**

1. En el mini:
   ```bash
   tailscale funnel --bg 8788
   tailscale funnel status       # URL pública: https://<mini>.<tu-red>.ts.net
   ```
   (Si Tailscale lo pide, habilita Funnel para tu red en la consola web.)
2. Genera un secreto para OAuth:
   ```bash
   node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))'
   ```
3. Agrega a `~/caronte/.env`:
   ```
   CARONTE_PUBLIC_URL=https://<mini>.<tu-red>.ts.net
   CARONTE_OAUTH_ALLOWED_EMAIL=<tu-correo>
   CARONTE_OAUTH_JWT_SECRET=<el secreto del punto 2>
   ```
4. Reinicia (`pm2 startOrReload ecosystem.config.cjs --only caronte --update-env && pm2 save`) y
   revisa que el log diga `OAuth activo`.

**Opción B — Cloudflare Tunnel con tu dominio:** crea un túnel (`cloudflared`) que apunte
`https://caronte.<tu-dominio>` a `http://127.0.0.1:8788` (guía oficial: *Cloudflare Tunnel →
Get started*). Luego:
- o usas OAuth como en la opción A, con `CARONTE_PUBLIC_URL=https://caronte.<tu-dominio>`;
- o pones una app de **Cloudflare Access** delante y llenas `CARONTE_ACCESS_TEAM_DOMAIN`,
  `CARONTE_ACCESS_AUD` y `CARONTE_ACCESS_EMAIL` (dónde encontrarlos: `.env.example`).

**Conectar claude.ai:**

1. En claude.ai (navegador): *Configuración → Conectores → Agregar conector personalizado*.
2. Nombre `Caronte`, URL `https://<tu-url-pública>/mcp`.
3. Al conectar se abre la pantalla de Caronte: escribe tu correo y el `CARONTE_TOKEN`.
4. Listo: el conector aparece también en la app de escritorio y en la del celular con la misma
   cuenta. En un chat, actívalo y pide algo como *"lee `~/caronte/README.md` del mini"*.

## 6. Comprobar que todo funciona

Pide a Claude, uno por uno:
1. "Lista `~` en el host mini." → muestra tu carpeta.
2. "Lista `~` en el host laptop." → muestra la carpeta de la laptop.
3. "Lee `~/.ssh/config` en el mini." → debe responder **⛔ ROJO** (ruta protegida).

En el mini, la bitácora debe tener esas tres acciones:
```bash
tail -n 6 ~/.caronte/audit.jsonl
```

## Problemas comunes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `401` / "unauthorized" | Token mal copiado, token en la URL en vez de cabecera, u OAuth desactivado | Revisa el log de arranque (`pm2 logs caronte`) y la cabecera `Authorization: Bearer`. |
| claude.ai no termina de conectar | URL sin `/mcp`, Funnel apagado, o faltan las variables de OAuth | `tailscale funnel status`; el log debe decir `OAuth activo`. |
| "host desconocido: laptop" | `CARONTE_REMOTE_HOSTS` mal escrito o no se reinició releyendo `.env` | JSON en una sola línea; reinicia con `startOrReload … --update-env`. |
| Errores de SSH con la laptop | Laptop dormida, sin Tailscale, o pide contraseña | `ssh <usuario>@<laptop> true` desde el mini debe pasar sin contraseña. |
| Tras reiniciar el mini, Caronte no está | Faltó `pm2 startup` o `pm2 save` | Repite el paso 2.4. |
| Un cambio de `.env` "no se aplica" | Se usó `pm2 restart` a secas | Usa `pm2 startOrReload ecosystem.config.cjs --only caronte --update-env && pm2 save`. |
