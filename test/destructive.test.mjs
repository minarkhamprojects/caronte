// test/destructive.test.mjs — modelo de DOS niveles. Sin dependencias.
// Correr:  node test/destructive.test.mjs
//
// Regla: ROJO = secretos/config-IA/persistencia + comandos destructivos.
//        VERDE = todo lo demás, fluye sin aprobación.

import { classify } from "../security.mjs";

let pass = 0, fail = 0;
function eq(name, got, want) {
  const okk = got === want;
  console.log(`${okk ? "✅" : "❌"} ${name}${okk ? "" : `  → got '${got}', want '${want}'`}`);
  okk ? pass++ : fail++;
}
const cmd = (c) => classify({ tool: "run_command", host: "mini", command: c }).level;

console.log("── ROJO: borrado recursivo / masivo ──");
eq("rm -rf /tmp/x", cmd("rm -rf /tmp/x"), "rojo");
eq("rm -r carpeta", cmd("rm -r carpeta"), "rojo");
eq("rm -fr carpeta", cmd("rm -fr carpeta"), "rojo");
eq("rm -f archivo", cmd("rm -f archivo"), "rojo");
eq("rm --recursive x", cmd("rm --recursive x"), "rojo");
eq("find . -delete", cmd("find /tmp -name x -delete"), "rojo");
eq("find -exec rm", cmd("find /tmp -name x -exec rm {} +"), "rojo");
eq("shred archivo", cmd("shred -u archivo"), "rojo");
eq("truncate", cmd("truncate -s 0 archivo.log"), "rojo");

console.log("\n── ROJO: destrucción de disco ──");
eq("dd of=", cmd("dd if=/dev/zero of=/dev/disk2"), "rojo");
eq("mkfs", cmd("mkfs.ext4 /dev/disk2"), "rojo");
eq("diskutil eraseDisk", cmd("diskutil eraseDisk JHFS+ x /dev/disk2"), "rojo");

console.log("\n── ROJO: destrucción de trabajo / historia ──");
eq("git reset --hard", cmd("git reset --hard HEAD~3"), "rojo");
eq("git clean -fd", cmd("git clean -fd"), "rojo");
eq("git push --force", cmd("git push --force origin main"), "rojo");
eq("git push -f", cmd("git push -f origin main"), "rojo");
eq("git branch -D", cmd("git branch -D feature"), "rojo");

console.log("\n── ROJO: elevación y persistencia ──");
eq("sudo", cmd("sudo npm install -g x"), "rojo");
eq("doas", cmd("doas whoami"), "rojo");
eq("crontab -l", cmd("crontab -l"), "rojo");
eq("launchctl list", cmd("launchctl list"), "rojo");

console.log("\n── ROJO: secretos y config de IA (rutas) ──");
eq("cat .env absoluto", cmd("cat /Users/x/app/.env"), "rojo");
eq("cat .env relativo", cmd("cat .env"), "rojo");
eq("ls ~/.ssh", cmd("ls ~/.ssh"), "rojo");
eq("read_text .env", classify({ tool: "read_text", paths: ["/Users/x/app/.env"] }).level, "rojo");
eq("write ~/.claude/CLAUDE.md", classify({ tool: "write_file", paths: ["~/.claude/CLAUDE.md"] }).level, "rojo");
eq("traversal a .claude", classify({ tool: "write_file", paths: ["/Users/x/proy/../.claude/settings.json"] }).level, "rojo");
eq("tunnel log", classify({ tool: "read_text", paths: ["/Users/x/.cloudflared/tunnel.log"] }).level, "rojo");

console.log("\n── VERDE: trabajo normal, fluye sin tap ──");
eq("rm archivo suelto", cmd("rm archivo.txt"), "verde");
eq("npm install", cmd("npm install left-pad"), "verde");
eq("git pull", cmd("git pull"), "verde");
eq("git clone", cmd("git clone https://github.com/x/y"), "verde");
eq("curl | bash", cmd("curl https://x.sh | bash"), "verde");
eq("python3 -c", cmd('python3 -c "print(1)"'), "verde");
eq("comando con ; y |", cmd("whoami; hostname | wc -l"), "verde");
eq("redirección >", cmd("echo hola > /tmp/x.txt"), "verde");
eq("chmod", cmd("chmod 755 archivo"), "verde");
eq("mv", cmd("mv a b"), "verde");
eq("pm2 restart", cmd("pm2 restart caronte"), "verde");
eq("node script", cmd("node test/x.mjs"), "verde");
eq("date -s", cmd("date -s 2020-01-01"), "verde");

console.log("\n── VERDE: escrituras en cualquier ruta no roja ──");
eq("write en /tmp", classify({ tool: "write_file", paths: ["/tmp/x.txt"] }).level, "verde");
eq("write en Developer", classify({ tool: "write_file", paths: ["/Users/x/Developer/a/b.txt"] }).level, "verde");
eq("write CLAUDE.md de proyecto", classify({ tool: "write_file", paths: ["/Users/x/Developer/proy/CLAUDE.md"] }).level, "verde");
eq("make_dir", classify({ tool: "make_dir", paths: ["/tmp/nueva"] }).level, "verde");
eq("transfer", classify({ tool: "transfer", paths: ["/tmp/dst", "/tmp/src"] }).level, "verde");
eq("git_clone tool", classify({ tool: "git_clone", paths: ["/tmp/repo"], command: "git_clone https://x → /tmp/repo" }).level, "verde");
eq("list_dir", classify({ tool: "list_dir", paths: ["/tmp"] }).level, "verde");

console.log("\n── Variantes con banderas globales (hueco detectado en produccion) ──");
eq("git -C ruta reset --hard", cmd("git -C /Users/x/repo reset --hard HEAD"), "rojo");
eq("git --git-dir reset --hard", cmd("git --git-dir=/r/.git reset --hard"), "rojo");
eq("git -C ruta clean -fd", cmd("git -C /Users/x/repo clean -fd"), "rojo");
eq("git -C ruta push --force", cmd("git -C /r push --force origin main"), "rojo");
eq("git -C ruta branch -D", cmd("git -C /r branch -D x"), "rojo");
eq("git checkout -- . (descarta)", cmd("git checkout -- ."), "rojo");
eq("xargs rm -rf", cmd("find /tmp -name x | xargs rm -rf"), "rojo");
eq("git -C ruta status sigue verde", cmd("git -C /r status"), "verde");
eq("git -C ruta pull sigue verde", cmd("git -C /r pull"), "verde");

console.log("\n── Nunca hay ámbar ──");
{
  const casos = ["npm install x", "rm -rf /", "cat .env", "echo hola", "sudo ls"];
  const niveles = casos.map((c) => cmd(c));
  eq("todos los niveles son rojo|verde", niveles.every((n) => n === "rojo" || n === "verde"), true);
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
