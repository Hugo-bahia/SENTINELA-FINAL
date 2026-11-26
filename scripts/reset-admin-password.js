const readline = require("readline");
const path = require("path");
const fs = require("fs");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");

const dbPath = process.env.AETHER_DB_PATH
  ? path.resolve(process.env.AETHER_DB_PATH)
  : path.join(__dirname, "..", "aether.db");

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, answer => { rl.close(); resolve(answer.trim()); }));
}
function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
      return reject(new Error("Execute este comando em um terminal interativo para digitar a senha com segurança."));
    }
    process.stdout.write(question);
    let value = "";
    const onData = chunk => {
      const char = chunk.toString("utf8");
      if (char === "\u0003") { cleanup(); process.stdout.write("\nOperação cancelada.\n"); process.exitCode = 1; resolve(null); return; }
      if (char === "\r" || char === "\n") { cleanup(); process.stdout.write("\n"); resolve(value); return; }
      if (char === "\u007f" || char === "\b") { value = value.slice(0, -1); return; }
      if (char >= " " && char.length === 1) value += char;
    };
    const cleanup = () => { process.stdin.off("data", onData); process.stdin.setRawMode(false); process.stdin.pause(); };
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", onData);
  });
}

(async () => {
  if (!fs.existsSync(dbPath)) throw new Error(`Banco não encontrado: ${dbPath}. Nada foi alterado.`);
  const db = new Database(dbPath);
  try {
    const email = (await ask(`E-mail da conta administradora (banco: ${dbPath}): `)).toLowerCase();
    const admin = db.prepare("SELECT id,name,email,active FROM users WHERE email=? AND role='admin'").get(email);
    if (!admin) throw new Error("Não encontrei uma conta administradora com esse e-mail. Nenhuma alteração foi feita.");
    if (!admin.active) throw new Error("Essa conta administradora está desativada. Reative-a por um administrador ativo antes de redefinir a senha.");
    const password = await askHidden("Nova senha (mínimo 14 caracteres): ");
    if (password === null) return;
    if (password.length < 14) throw new Error("A senha precisa ter pelo menos 14 caracteres. Nenhuma alteração foi feita.");
    const confirmation = await askHidden("Digite a nova senha novamente: ");
    if (confirmation === null) return;
    if (password !== confirmation) throw new Error("As senhas não coincidem. Nenhuma alteração foi feita.");
    db.exec("CREATE TABLE IF NOT EXISTS app_sessions (sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expires_at INTEGER NOT NULL)");
    db.exec("CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0, window_started_at INTEGER NOT NULL, blocked_until INTEGER NOT NULL DEFAULT 0)");
    const tx = db.transaction(() => {
      db.prepare("UPDATE users SET password_hash=? WHERE id=? AND role='admin' AND active=1").run(bcrypt.hashSync(password, 12), admin.id);
      db.prepare("INSERT INTO audit_log (user_id,action) VALUES (?,?)").run(admin.id, "admin_password_reset_via_local_cli");
      db.prepare("DELETE FROM app_sessions").run();
      db.prepare("DELETE FROM login_attempts").run();
    });
    tx();
    console.log(`Senha redefinida para ${admin.email}. As sessões existentes foram encerradas.`);
    console.log("Entre novamente no Aether usando a nova senha.");
  } finally {
    db.close();
  }
})().catch(error => { console.error(`\nNão foi possível redefinir a senha: ${error.message}`); process.exitCode = 1; });
