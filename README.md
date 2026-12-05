# Caronte ⛵

Servidor MCP que le da a Claude (claude.ai en web, escritorio y celular, o Claude Code) manos
sobre tus propias computadoras: leer y escribir archivos, copiar entre máquinas, ver imágenes y
correr comandos. Corre en una máquina siempre encendida (p. ej. un Mac mini) y llega a las demás
(p. ej. tu laptop) por SSH.

```
 claude.ai (web / app / celular)            Claude Code (laptop)
            │  HTTPS                                │  HTTPS + token
            ▼                                       ▼
   URL pública (Cloudflare Tunnel o Tailscale Funnel)   ·   Tailscale Serve (solo tu red)
            └──────────────────┬────────────────────┘
                               ▼
                 Mac mini · Caronte en 127.0.0.1:8788
                     │                    │
                 host "mini"          SSH por Tailscale
                 (local)                  ▼
                                      host "laptop"
```

Guía de instalación paso a paso (Mac mini + laptop + celular): **[docs/INSTALACION.md](docs/INSTALACION.md)**.

## Qué puede hacer

Cada herramienta recibe `host`: el nombre de la máquina (`CARONTE_LOCAL_NAME` para la que corre
Caronte, o un `name` de `CARONTE_REMOTE_HOSTS`). Las rutas pueden ser absolutas o empezar con `~/`.

| Herramienta | Qué hace | Argumentos |
|---|---|---|
| `caronte_write_file` | Escribe un archivo de texto; crea las carpetas que falten. | `host`, `path`, `content` |
| `caronte_read_text` | Lee un archivo de texto (tope de bytes). | `host`, `path`, `max_bytes` (100 000) |
| `caronte_read_image` | Devuelve una imagen png/jpg/webp/gif para que Claude la vea. La reduce si es grande; el original no se toca. | `host`, `path`, `max_size` (1568 px) |
| `caronte_list_dir` | Lista una carpeta (`ls -lah`). | `host`, `path` |
| `caronte_make_dir` | Crea una carpeta (`mkdir -p`). | `host`, `path` |
| `caronte_git_clone` | Clona un repositorio. | `host`, `repo_url`, `dest` |
| `caronte_transfer` | Copia cualquier archivo entre dos máquinas (scp) y verifica el sha256. | `from_host`, `from_path`, `to_host`, `to_path` |
| `caronte_run_command` | Corre un comando de shell (tope de 2 min por defecto). | `host`, `command` |

Ejemplos de lo que le puedes pedir a Claude:
- "Guarda este texto en `~/Documentos/notas/idea.md` en el mini."
- "Copia `~/Desktop/foto.jpg` de la laptop al mini y dime qué ves en ella."
- "En la laptop, entra a `~/proyectos/web` y corre `git pull && npm install`."

## Seguridad: rojo y verde

El servidor revisa **cada** acción antes de ejecutarla. No depende de lo que diga el modelo.

- **🔴 Rojo — se bloquea siempre, sin excepción ni forma de aprobarlo:**
  - Rutas sensibles (leer o escribir): `.ssh`, `.aws`, `.claude`, `.codex`, `.cursor`,
    `.cloudflared`, `.caronte` (incluye la bitácora), `.config/gh`, `LaunchAgents`,
    `LaunchDaemons`, cualquier `.env` / `.env.*`, `claude_desktop_config.json`.
  - Programas de persistencia o llaves: `crontab`, `launchctl`, `security` (llavero).
  - Comandos destructivos: `rm -r` / `rm -f`, `find -delete`, `dd of=`, `mkfs`, `diskutil erase`,
    `shred`, `truncate`, `sudo`, `git reset --hard`, `git clean -f`, `git push --force`,
    `git branch -D`, `git checkout -- .`.
- **🟢 Verde — todo lo demás se ejecuta directo.**

No hay nivel intermedio ni aprobación por Telegram: se quitó porque la espera bloqueaba la
respuesta y el conector de claude.ai se rendía antes. Consecuencia: lo que no esté en la lista roja
(p. ej. editar `~/.zshrc` o borrar un archivo suelto con `rm archivo`) **se ejecuta**. La lista roja
detecta patrones; un comando ofuscado a propósito puede esquivarla. Es una red contra accidentes y
contra instrucciones inyectadas obvias, no una jaula.

## Bitácora

Cada acción deja dos líneas en `~/.caronte/audit.jsonl` (o `CARONTE_AUDIT_LOG`): el **intento**
antes de ejecutar (herramienta, host, comando o rutas, nivel, veredicto) y el **resultado** después
(ok/error, código de salida, duración), unidas por el mismo `id`.

- Es *append-only*: al arrancar, Caronte le pone `chflags uappnd` (solo se puede agregar).
- Es ruta roja: las herramientas de Caronte no pueden leerla ni tocarla. Se lee desde tu terminal:
  ```bash
  tail -f ~/.caronte/audit.jsonl                       # en vivo
  grep '"nivel":"rojo"' ~/.caronte/audit.jsonl | tail  # lo que se bloqueó
  ```
- Sirve para saber después qué pasó; no protege contra alguien que ya tiene tu terminal.

## Cómo se entra (autenticación)

Caronte solo escucha en `127.0.0.1`; desde fuera se llega por un túnel o por Tailscale. Hay tres
formas de autenticarse, y pueden convivir:

| Vía | Para qué | Cómo se activa |
|---|---|---|
| **Token fijo** | Claude Code, curl, scripts | Siempre. Cabecera `Authorization: Bearer <CARONTE_TOKEN>`. No se acepta en la URL. |
| **OAuth 2.1** | Conector de claude.ai (web, escritorio, celular) | `CARONTE_PUBLIC_URL` + `CARONTE_OAUTH_ALLOWED_EMAIL`. El login pide ese correo **y** el token. |
| **Cloudflare Access** | Conector de claude.ai detrás de Cloudflare Access | `CARONTE_ACCESS_TEAM_DOMAIN` + `CARONTE_ACCESS_AUD` + `CARONTE_ACCESS_EMAIL`. |

Cuál elegir: si ya usas Cloudflare, Access (te identifica Cloudflare con tu correo). Si no, OAuth.
Todas las variables están explicadas en [`.env.example`](.env.example).

## Uso diario (en el Mac mini)

```bash
cd ~/caronte                         # o donde lo instalaste
pm2 status caronte                   # ¿está vivo?
pm2 logs caronte --lines 50          # qué dijo al arrancar / errores
curl -s http://127.0.0.1:8788/health # debe responder {"ok":true,...}

# Tras editar .env (reinicia releyendo la configuración y la deja guardada):
pm2 startOrReload ecosystem.config.cjs --only caronte --update-env && pm2 save

# Actualizar a la última versión del repo:
git pull && npm ci && pm2 startOrReload ecosystem.config.cjs --only caronte --update-env && pm2 save
```

Al arrancar, el log dice qué está activo: `OAuth activo/desactivado`, `Cloudflare Access
activo/desactivado`, ruta de la bitácora y timeouts.

**Cambiar el token** (si se filtró o al prestar la máquina): genera uno nuevo con
`node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))'`, ponlo en
`CARONTE_TOKEN` del `.env`, reinicia con el comando de arriba y actualízalo en tus clientes de
Claude Code. Las conexiones OAuth ya autorizadas siguen vivas hasta que caducan; para
cortarlas también, cambia `CARONTE_OAUTH_JWT_SECRET`.

**No reinicies Caronte pidiéndoselo a Claude a través de Caronte**: corta la conexión a la mitad
de la llamada. Hazlo desde una terminal.

## Requisitos

- Servidor: macOS con Node.js 22+ y pm2. (`caronte_read_image` usa `sips`, que trae macOS.)
- Otras máquinas: SSH con llave (sin contraseña) desde el servidor.
- Para el celular / claude.ai: una URL pública HTTPS (Cloudflare Tunnel o Tailscale Funnel).

## Desarrollo

```bash
npm test                  # pruebas de seguridad, bitácora y escritura (no tocan tu bitácora real)
bash test/oauth-smoke.sh  # flujo OAuth completo contra un servidor temporal en :8799
```

## Licencia

MIT — libre para usar, modificar y compartir. Ver [LICENSE](LICENSE).
