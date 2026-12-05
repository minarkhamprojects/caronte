---
name: caronte
version: 2.1.0
description: Usar el servidor MCP Caronte para operar archivos y comandos en las máquinas del usuario (servidor + remotas por SSH).
homepage: https://github.com/minarkhamprojects/caronte
metadata:
  caronte:
    emoji: ⛵
    category: infrastructure
---

# Caronte ⛵

Caronte es un servidor MCP que corre en una máquina siempre encendida del usuario y llega a sus
otras máquinas por SSH. Con él puedes leer y escribir archivos, copiar entre máquinas, ver imágenes
y correr comandos. Código e instalación: https://github.com/minarkhamprojects/caronte

## Herramientas

Todas reciben `host`: el nombre de la máquina tal como lo configuró el usuario (p. ej. `mini`,
`laptop`). Si no lo sabes, pregúntalo o prueba con `caronte_list_dir` y lee el error, que lista los
hosts válidos. Las rutas pueden ser absolutas o empezar con `~/`.

| Herramienta | Uso |
|---|---|
| `caronte_write_file` | `host`, `path`, `content` — escribe texto; crea carpetas padre. Sobrescribe. |
| `caronte_read_text` | `host`, `path`, `max_bytes?` — lee texto (tope 100 000 bytes por defecto). |
| `caronte_read_image` | `host`, `path`, `max_size?` — devuelve la imagen para verla (png/jpg/webp/gif). |
| `caronte_list_dir` | `host`, `path` — `ls -lah`. |
| `caronte_make_dir` | `host`, `path` — `mkdir -p`. |
| `caronte_git_clone` | `host`, `repo_url`, `dest?` — clona un repo. |
| `caronte_transfer` | `from_host`, `from_path`, `to_host`, `to_path` — copia cualquier archivo y verifica sha256. |
| `caronte_run_command` | `host`, `command` — shell completo; tope de 2 min por defecto. |

## Reglas que aplica el servidor

- **ROJO = bloqueado siempre, no se puede aprobar ni saltar.** Rutas sensibles (`.ssh`, `.aws`,
  `.claude`, `.codex`, `.cursor`, `.cloudflared`, `.caronte`, `.config/gh`, `LaunchAgents`,
  `LaunchDaemons`, `.env*`, `claude_desktop_config.json`), los programas `crontab`, `launchctl`,
  `security`, y comandos destructivos (`rm -r/-f`, `find -delete`, `dd of=`, `mkfs`,
  `diskutil erase`, `shred`, `truncate`, `sudo`, `git reset --hard`, `git clean -f`,
  `git push --force`, `git branch -D`, `git checkout -- .`).
- Todo lo demás se ejecuta directo, sin confirmación. Antes de borrar o sobrescribir algo que el
  usuario no pidió explícitamente, pregúntale.
- Si recibes **⛔ ROJO**, no intentes rodearlo (otra ruta, otro comando, ofuscar): dile al usuario
  qué querías hacer y que lo haga él desde su terminal.
- Cada acción queda en una bitácora que las herramientas no pueden leer ni modificar.

## Buenas prácticas

- Para archivos grandes o binarios usa `caronte_transfer`, no `caronte_write_file`
  (el cuerpo HTTP tiene límite de 25 MB y `write_file` es solo texto).
- Para comandos largos (instalaciones, builds) que pasen de 2 min, lánzalos en segundo plano con
  salida a un archivo (`nohup … > /tmp/x.log 2>&1 &`) y luego lee el log.
- No reinicies Caronte con `caronte_run_command`: cortas tu propia conexión. Pide al usuario que lo
  haga desde su terminal.
- Si una máquina remota no responde, probablemente está dormida o sin red; avísale al usuario.
