const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";
if (isProduction) app.set("trust proxy", 1);
const sessionSecret = process.env.SESSION_SECRET || (isProduction ? "" : "dev-only-change-before-production");
if (!sessionSecret) throw new Error("Defina SESSION_SECRET antes de executar em produção.");

const dbPath = process.env.AETHER_DB_PATH ? path.resolve(process.env.AETHER_DB_PATH) : path.join(__dirname, "aether.db");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS module_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  module TEXT NOT NULL,
  data_json TEXT NOT NULL,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(created_by) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  medical_record TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  birth_date TEXT,
  sex TEXT,
  cpf TEXT,
  phone TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(created_by) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS encounters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL,
  queue_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'registered',
  triage_priority TEXT,
  symptoms TEXT,
  blood_pressure TEXT,
  temperature TEXT,
  heart_rate TEXT,
  oxygen_saturation TEXT,
  weight TEXT,
  triage_notes TEXT,
  physician_notes TEXT,
  decision TEXT,
  bed_label TEXT,
  unit TEXT,
  floor TEXT,
  room TEXT,
  room_number TEXT,
  stretcher_number TEXT,
  created_by INTEGER,
  triage_by INTEGER,
  doctor_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(patient_id) REFERENCES patients(id),
  FOREIGN KEY(created_by) REFERENCES users(id),
  FOREIGN KEY(triage_by) REFERENCES users(id),
  FOREIGN KEY(doctor_by) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS prescriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  encounter_id INTEGER NOT NULL,
  medication TEXT NOT NULL,
  dose TEXT NOT NULL,
  route TEXT,
  frequency TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'Prescrita',
  prescribed_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(encounter_id) REFERENCES encounters(id),
  FOREIGN KEY(prescribed_by) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS medication_inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  presentation TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 0,
  minimum_quantity INTEGER NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'unidades',
  expiry_date TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS stock_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  medication_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit TEXT NOT NULL DEFAULT 'unidades',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pendente',
  requested_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(requested_by) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  target_role TEXT,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  link_module TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  read_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(notification_id,user_id),
  FOREIGN KEY(notification_id) REFERENCES notifications(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS certificates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  encounter_id INTEGER NOT NULL,
  patient_name TEXT NOT NULL,
  certificate_type TEXT NOT NULL,
  days INTEGER DEFAULT 0,
  content TEXT NOT NULL,
  doctor_name TEXT NOT NULL,
  registration TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(encounter_id) REFERENCES encounters(id),
  FOREIGN KEY(created_by) REFERENCES users(id)
);
`);
db.exec(`CREATE TABLE IF NOT EXISTS app_sessions (
  sid TEXT PRIMARY KEY,
  sess TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_sessions_expiry ON app_sessions(expires_at);
CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS hospital_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS hospital_beds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  unit_id INTEGER NOT NULL,
  floor TEXT NOT NULL,
  ward TEXT NOT NULL DEFAULT '',
  room_number TEXT NOT NULL,
  bed_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'available',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(unit_id, bed_code),
  FOREIGN KEY(unit_id) REFERENCES hospital_units(id)
);
CREATE INDEX IF NOT EXISTS idx_hospital_beds_unit_status ON hospital_beds(unit_id,status);`);
for (const column of ["bed_label TEXT", "unit TEXT", "floor TEXT", "room TEXT", "room_number TEXT", "stretcher_number TEXT"]) { try { db.exec(`ALTER TABLE encounters ADD COLUMN ${column}`); } catch (_) {} }
for (const column of ["emergency_contact_name TEXT", "emergency_contact_relationship TEXT", "emergency_contact_phone TEXT"]) { try { db.exec(`ALTER TABLE patients ADD COLUMN ${column}`); } catch (_) {} }
const userCount = db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
// Contas padrão são exclusivas do ambiente de demonstração. Em produção, a primeira
// conta precisa ser criada explicitamente por variáveis de ambiente seguras.
if (!userCount && isProduction) {
  const adminEmail = String(process.env.BOOTSTRAP_ADMIN_EMAIL || "").trim().toLowerCase();
  const adminPassword = String(process.env.BOOTSTRAP_ADMIN_PASSWORD || "");
  const adminName = String(process.env.BOOTSTRAP_ADMIN_NAME || "Administrador Aether").trim();
  if (!adminEmail || adminPassword.length < 14) {
    throw new Error("Banco sem usuários. Defina BOOTSTRAP_ADMIN_EMAIL e BOOTSTRAP_ADMIN_PASSWORD (mínimo 14 caracteres) para criar o primeiro administrador em produção.");
  }
  db.prepare("INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,'admin')")
    .run(adminName, adminEmail, bcrypt.hashSync(adminPassword, 12));
} else if (!userCount) {
  const insert = db.prepare("INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,?)");
  insert.run("Administrador Aether", "admin@aether.local", bcrypt.hashSync("AetherDemo2026!", 12), "admin");
  insert.run("Dra. Marina Costa", "medico@aether.local", bcrypt.hashSync("MedicoDemo2026!", 12), "doctor");
  insert.run("Enfermagem Demo", "enfermagem@aether.local", bcrypt.hashSync("EnfermagemDemo2026!", 12), "nurse");
  insert.run("Recepção Demo", "recepcao@aether.local", bcrypt.hashSync("RecepcaoDemo2026!", 12), "reception");
  insert.run("Pesquisa Clínica Demo", "pesquisa@aether.local", bcrypt.hashSync("PesquisaDemo2026!", 12), "research");
}
// Perfis de demonstração adicionais nunca são criados automaticamente em produção.
if (!isProduction) {
  const demoUsers = [
    ["Farmácia Demo", "farmacia@aether.local", "FarmaciaDemo2026!", "pharmacy"],
    ["Financeiro Demo", "financeiro@aether.local", "FinanceiroDemo2026!", "finance"],
    ["Laboratório Demo", "laboratorio@aether.local", "LaboratorioDemo2026!", "lab"]
  ];
  const addDemoUser = db.prepare("INSERT OR IGNORE INTO users (name,email,password_hash,role) VALUES (?,?,?,?)");
  for (const [name,email,password,role] of demoUsers) addDemoUser.run(name,email,bcrypt.hashSync(password,12),role);
}

// Cabeçalhos defensivos básicos; não alteram o fluxo visual da aplicação.
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cache-Control", "no-store");
  if (isProduction) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});
app.use(express.json({ limit: "50kb" }));
app.use(express.urlencoded({ extended: false, limit: "50kb" }));

// Armazena sessões no próprio SQLite. O cookie continua sendo de sessão (sem maxAge),
// então o navegador não recebe um cookie persistente ao reabrir o sistema.
class SQLiteSessionStore extends session.Store {
  constructor(database) { super(); this.database = database; }
  get(sid, callback) {
    try {
      const row = this.database.prepare("SELECT sess,expires_at FROM app_sessions WHERE sid=?").get(sid);
      if (!row) return callback(null, null);
      if (row.expires_at <= Date.now()) { this.destroy(sid, () => callback(null, null)); return; }
      callback(null, JSON.parse(row.sess));
    } catch (error) { callback(error); }
  }
  set(sid, sess, callback = () => {}) {
    try {
      const expiresAt = Date.now() + 12 * 60 * 60 * 1000;
      this.database.prepare("INSERT INTO app_sessions (sid,sess,expires_at) VALUES (?,?,?) ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess,expires_at=excluded.expires_at")
        .run(sid, JSON.stringify(sess), expiresAt);
      this.database.prepare("DELETE FROM app_sessions WHERE expires_at<=?").run(Date.now());
      callback(null);
    } catch (error) { callback(error); }
  }
  destroy(sid, callback = () => {}) {
    try { this.database.prepare("DELETE FROM app_sessions WHERE sid=?").run(sid); callback(null); }
    catch (error) { callback(error); }
  }
  touch(sid, sess, callback = () => {}) {
    try { this.database.prepare("UPDATE app_sessions SET expires_at=? WHERE sid=?").run(Date.now() + 12 * 60 * 60 * 1000, sid); callback(null); }
    catch (error) { callback(error); }
  }
}
app.use(session({
  name: "aether.sid",
  secret: sessionSecret,
  store: new SQLiteSessionStore(db),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: isProduction, path: "/" }
}));

// Requisições que alteram dados precisam do cabeçalho próprio da interface.
// Um site externo não consegue enviá-lo via formulário HTML comum.
app.use((req, res, next) => {
  if (!req.path.startsWith("/api/") || !["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
  if (req.get("X-Aether-Request") !== "1") return res.status(403).json({ error: "Requisição bloqueada pela proteção de segurança. Atualize a página e tente novamente." });
  const origin = req.get("origin");
  if (req.get("sec-fetch-site") === "cross-site") return res.status(403).json({ error: "Requisição de outro site bloqueada." });
  if (origin) {
    try { const parsed = new URL(origin); if (parsed.host !== req.get("host") || !["http:","https:"].includes(parsed.protocol)) return res.status(403).json({ error: "Origem da requisição não autorizada." }); }
    catch (_) { return res.status(403).json({ error: "Origem da requisição inválida." }); }
  }
  next();
});
app.use(express.static(path.join(__dirname, "public")));

// Health check usado pelo Render para confirmar que a aplicação iniciou.
app.get("/healthz", (_req, res) => res.status(200).json({ ok: true, service: "aether-hospital-pesquisa" }));

const roleLabels = {
  admin: "Administrador",
  doctor: "Médico(a)",
  nurse: "Enfermagem",
  reception: "Recepção",
  research: "Pesquisa Clínica",
  pharmacy: "Farmácia",
  finance: "Financeiro",
  lab: "Laboratório"
};
const roleModules = {
  admin: ["dashboard","patients","appointments","beds","records","exams","pharmacy","finance","research","reports","team","audit","settings","triage","consultation","medication","certificates","notifications"],
  doctor: ["appointments","beds","records","exams","consultation","certificates","medication","notifications"],
  nurse: ["appointments","records","beds","triage","medication","pharmacy","notifications"],
  reception: ["patients","appointments","notifications"],
  research: ["research","reports","notifications"],
  pharmacy: ["pharmacy","medication","notifications"],
  finance: ["finance","reports","notifications"],
  lab: ["exams","notifications"]
};

function audit(userId, action) {
  db.prepare("INSERT INTO audit_log (user_id, action) VALUES (?,?)").run(userId || null, action);
}
function notifyRole(role, title, message, linkModule = "notifications") {
  db.prepare("INSERT INTO notifications (target_role,title,message,link_module) VALUES (?,?,?,?)").run(role,title,message,linkModule);
}
function notifyUser(userId, title, message, linkModule = "notifications") {
  db.prepare("INSERT INTO notifications (user_id,title,message,link_module) VALUES (?,?,?,?)").run(userId,title,message,linkModule);
}
function activeEncounterStatusSql() { return "'waiting_triage','called_triage','in_triage','waiting_doctor','called_doctor','in_consultation','medication','admitted'"; }
function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Faça login para continuar." });
  const active = db.prepare("SELECT active FROM users WHERE id=?").get(req.session.user.id);
  if (!active || !active.active) { req.session.destroy(()=>{}); return res.status(401).json({error:"Esta conta foi desativada. Entre em contato com o administrador."}); }
  next();
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session.user) return res.status(401).json({ error: "Faça login para continuar." });
    const active = db.prepare("SELECT active FROM users WHERE id=?").get(req.session.user.id);
    if (!active || !active.active) { req.session.destroy(()=>{}); return res.status(401).json({error:"Esta conta foi desativada. Entre em contato com o administrador."}); }
    if (!roles.includes(req.session.user.role)) return res.status(403).json({ error: "Seu perfil não tem permissão para esta ação." });
    next();
  };
}
app.get("/api/session", (req, res) => {
  if (!req.session.user) return res.json({user:null});
  const active=db.prepare("SELECT active FROM users WHERE id=?").get(req.session.user.id);
  if (!active || !active.active) return req.session.destroy(()=>res.json({user:null}));
  res.json({user:req.session.user});
});
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 8;
app.post("/api/login", (req, res) => {
  const ip = String(req.ip || req.socket.remoteAddress || "unknown").slice(0,120);
  const now = Date.now();
  let attempt = db.prepare("SELECT attempts,window_started_at,blocked_until FROM login_attempts WHERE ip=?").get(ip);
  if (attempt && attempt.blocked_until > now) {
    res.setHeader("Retry-After", String(Math.ceil((attempt.blocked_until-now)/1000)));
    return res.status(429).json({ error: "Muitas tentativas de acesso. Aguarde antes de tentar novamente." });
  }
  if (!attempt || now-attempt.window_started_at >= LOGIN_WINDOW_MS) attempt = {attempts:0,window_started_at:now,blocked_until:0};
  const email = String(req.body.email || "").trim().toLowerCase().slice(0,254);
  const password = String(req.body.password || "");
  const user = db.prepare("SELECT id,name,email,password_hash,role,active FROM users WHERE email=?").get(email);
  if (!user || !user.active || !bcrypt.compareSync(password, user.password_hash)) {
    const attempts=attempt.attempts+1;
    const blockedUntil=attempts>=LOGIN_MAX_ATTEMPTS?now+LOGIN_WINDOW_MS:0;
    db.prepare("INSERT INTO login_attempts (ip,attempts,window_started_at,blocked_until) VALUES (?,?,?,?) ON CONFLICT(ip) DO UPDATE SET attempts=excluded.attempts,window_started_at=excluded.window_started_at,blocked_until=excluded.blocked_until")
      .run(ip,attempts,attempt.window_started_at,blockedUntil);
    audit(user?.id, "login_failed");
    if(blockedUntil){res.setHeader("Retry-After",String(Math.ceil(LOGIN_WINDOW_MS/1000)));return res.status(429).json({error:"Muitas tentativas de acesso. Aguarde 15 minutos antes de tentar novamente."});}
    return res.status(401).json({ error: "E-mail ou senha inválidos." });
  }
  db.prepare("DELETE FROM login_attempts WHERE ip=?").run(ip);
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Não foi possível iniciar a sessão." });
    req.session.user = { id: user.id, name: user.name, email: user.email, role: user.role, roleLabel: roleLabels[user.role] || user.role, modules: roleModules[user.role] || [] };
    audit(user.id, "login_success");
    res.json({ user: req.session.user });
  });
});
app.post("/api/logout", (req, res) => {
  const id = req.session.user?.id;
  if (id) audit(id, "logout");
  req.session.destroy(() => res.json({ ok: true }));
});
app.get("/api/dashboard", requireAuth, (req, res) => {
  if (req.session.user.role !== "admin") return res.status(403).json({error:"A visão geral é exclusiva do administrador."});
  const today = db.prepare("SELECT COUNT(*) AS n FROM encounters WHERE date(created_at,'localtime')=date('now','localtime')").get().n;
  const patients = db.prepare("SELECT COUNT(*) AS n FROM patients").get().n;
  const admitted = db.prepare("SELECT COUNT(*) AS n FROM encounters WHERE status='admitted'").get().n;
  const activeStaff = db.prepare("SELECT COUNT(*) AS n FROM users WHERE active=1").get().n;
  const pendingTriage = db.prepare("SELECT COUNT(*) AS n FROM encounters WHERE status IN ('waiting_triage','called_triage','in_triage')").get().n;
  const pendingDoctor = db.prepare("SELECT COUNT(*) AS n FROM encounters WHERE status IN ('waiting_doctor','called_doctor','in_consultation')").get().n;
  const lowStock = db.prepare("SELECT COUNT(*) AS n FROM medication_inventory WHERE active=1 AND quantity<=minimum_quantity").get().n;
  const recent = db.prepare(`SELECT action,created_at FROM audit_log ORDER BY id DESC LIMIT 6`).all();
  res.json({ user:req.session.user, metrics:[
    {label:"Pacientes cadastrados",value:String(patients),change:"Total no cadastro",icon:"♙"},
    {label:"Atendimentos hoje",value:String(today),change:"Registros de hoje",icon:"✚"},
    {label:"Internações ativas",value:String(admitted),change:"Pacientes internados",icon:"▦"},
    {label:"Equipe ativa",value:String(activeStaff),change:"Contas habilitadas",icon:"♧"}
  ], schedule:[
    {time:"Fila de triagem",name:String(pendingTriage),detail:"Atendimentos em triagem",status:"Atual"},
    {time:"Fila médica",name:String(pendingDoctor),detail:"Atendimentos aguardando/na consulta",status:"Atual"},
    {time:"Estoque",name:String(lowStock),detail:"Medicamentos no nível mínimo ou abaixo",status:lowStock?"Atenção":"Normal"}
  ], activity:recent.map(r=>({title:r.action,detail:"Ação registrada no sistema",time:r.created_at,color:"blue"})) });
});
app.get("/api/team", requireAuth, requireRole("admin"), (req, res) => {
  const users = db.prepare("SELECT id,name,email,role,active,created_at FROM users ORDER BY id DESC").all()
    .map(u => ({ ...u, roleLabel: roleLabels[u.role] || u.role }));
  res.json(users);
});
app.post("/api/team", requireAuth, requireRole("admin"), (req, res) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const role = String(req.body.role || "");
  if (!name || !email || password.length < 12 || !roleLabels[role]) {
    return res.status(400).json({ error: "Informe nome, e-mail, perfil válido e senha com pelo menos 12 caracteres." });
  }
  try {
    const result = db.prepare("INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,?)")
      .run(name, email, bcrypt.hashSync(password, 12), role);
    audit(req.session.user.id, "team_user_created:" + result.lastInsertRowid);
    res.status(201).json({ ok: true });
  } catch (e) {
    res.status(409).json({ error: "Este e-mail já está cadastrado." });
  }
});
app.delete("/api/team/:id", requireAuth, requireRole("admin"), (req,res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({error:"Funcionário inválido."});
  if (id === req.session.user.id) return res.status(400).json({error:"Não é possível desativar a própria conta enquanto estiver conectado."});
  const target = db.prepare("SELECT id,name,role FROM users WHERE id=?").get(id);
  if (!target) return res.status(404).json({error:"Funcionário não encontrado."});
  const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1").get().n;
  if (target.role === "admin" && admins <= 1) return res.status(409).json({error:"Cadastre outro administrador antes de desativar o único administrador ativo."});
  db.prepare("UPDATE users SET active=0 WHERE id=?").run(id);
  audit(req.session.user.id, `team_user_deactivated:${id}`);
  res.json({ok:true});
});
app.get("/api/audit", requireAuth, requireRole("admin"), (req, res) => {
  res.json(db.prepare(`SELECT audit_log.id, audit_log.action, audit_log.created_at, users.name
    FROM audit_log LEFT JOIN users ON users.id=audit_log.user_id
    ORDER BY audit_log.id DESC LIMIT 100`).all());
});
const validModules = new Set(["patients","appointments","beds","records","exams","pharmacy","finance","research"]);
function canAccessModule(user, module) {
  return user.role === "admin" || (user.modules || []).includes(module);
}
app.get("/api/records/:module", requireAuth, (req, res) => {
  const module = String(req.params.module);
  if (!validModules.has(module)) return res.status(404).json({ error: "Módulo não encontrado." });
  if (!canAccessModule(req.session.user, module)) return res.status(403).json({ error: "Seu perfil não tem acesso a este módulo." });
  const rows = db.prepare(`SELECT r.id,r.data_json,r.created_at,u.name AS created_by_name
    FROM module_records r LEFT JOIN users u ON u.id=r.created_by
    WHERE r.module=? ORDER BY r.id DESC LIMIT 250`).all(module);
  res.json(rows.map(r => ({ id:r.id, data:JSON.parse(r.data_json), createdAt:r.created_at, createdBy:r.created_by_name || "Sistema" })));
});
app.post("/api/records/:module", requireAuth, (req, res) => {
  const module = String(req.params.module);
  if (!validModules.has(module)) return res.status(404).json({ error: "Módulo não encontrado." });
  if (!canAccessModule(req.session.user, module)) return res.status(403).json({ error: "Seu perfil não tem acesso a este módulo." });
  const data = req.body && req.body.data;
  if (!data || typeof data !== "object" || Array.isArray(data) || JSON.stringify(data).length > 10000) return res.status(400).json({ error: "Dados inválidos ou muito extensos." });
  const cleaned = Object.fromEntries(Object.entries(data).map(([k,v]) => [String(k).slice(0,60), String(v ?? "").trim().slice(0,500)]));
  if (!Object.values(cleaned).some(Boolean)) return res.status(400).json({ error: "Preencha pelo menos um campo." });
  if (module === "appointments") {
    if (!cleaned.paciente || !cleaned.especialidade || !/^\d{4}-\d{2}-\d{2}$/.test(cleaned.data||"") || !/^([01]\d|2[0-3]):[0-5]\d$/.test(cleaned.hora||"")) return res.status(400).json({error:"Informe paciente, especialidade, data e horário válidos."});
    if (!["Agendado","Confirmado","Em atendimento","Concluído","Cancelado"].includes(cleaned.status)) return res.status(400).json({error:"Situação do agendamento inválida."});
    const existing=db.prepare("SELECT data_json FROM module_records WHERE module='appointments'").all();
    const collision=existing.some(row=>{try{const d=JSON.parse(row.data_json);return d.data===cleaned.data&&d.hora===cleaned.hora&&(d.profissional||"") === (cleaned.profissional||"")&&d.status!=="Cancelado";}catch(_){return false;}});
    if(collision)return res.status(409).json({error:"Já existe um agendamento nesse horário para o mesmo profissional."});
  }
  if (module === "exams" && (!cleaned.paciente || !cleaned.exame || !["Solicitado","Coleta realizada","Em análise","Resultado disponível"].includes(cleaned.status))) return res.status(400).json({error:"Informe paciente, exame e uma situação válida."});
  const result = db.prepare("INSERT INTO module_records (module,data_json,created_by) VALUES (?,?,?)")
    .run(module, JSON.stringify(cleaned), req.session.user.id);
  audit(req.session.user.id, `record_created:${module}:${result.lastInsertRowid}`);
  if(module === "exams") notifyRole("lab","Novo exame solicitado",`${cleaned.exame} · ${cleaned.paciente}`,"exams");
  res.status(201).json({ ok:true, id:result.lastInsertRowid });
});
app.delete("/api/records/:module/:id", requireAuth, requireRole("admin"), (req, res) => {
  const result = db.prepare("DELETE FROM module_records WHERE module=? AND id=?").run(String(req.params.module), Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: "Registro não encontrado." });
  audit(req.session.user.id, `record_deleted:${req.params.module}:${req.params.id}`);
  res.json({ ok:true });
});
app.get("/api/reports/summary", requireAuth, (req, res) => {
  if (!canAccessModule(req.session.user, "reports")) return res.status(403).json({ error: "Seu perfil não tem acesso a relatórios." });
  const counts = db.prepare("SELECT module,COUNT(*) AS total FROM module_records GROUP BY module").all();
  const users = req.session.user.role === "admin" ? db.prepare("SELECT COUNT(*) AS total FROM users WHERE active=1").get().total : null;
  res.json({ counts, activeUsers:users });
});
const workflowRoles = {
  patients: ["reception", "doctor", "nurse"],
  triage: ["nurse"],
  consultation: ["doctor"],
  medication: ["doctor", "nurse", "pharmacy"],
  certificates: ["doctor"]
};
function requireWorkflow(...roles) {
  return (req, res, next) => {
    if (!req.session.user) return res.status(401).json({ error: "Faça login para continuar." });
    const active = db.prepare("SELECT active FROM users WHERE id=?").get(req.session.user.id);
    if (!active || !active.active) { req.session.destroy(()=>{}); return res.status(401).json({error:"Esta conta foi desativada. Entre em contato com o administrador."}); }
    if (req.session.user.role !== "admin" && !roles.includes(req.session.user.role)) {
      return res.status(403).json({ error: "Seu perfil não tem permissão para esta etapa do atendimento." });
    }
    next();
  };
}
function encounterQuery(whereSql = "1=1") {
  return `SELECT e.*, p.full_name, p.medical_record, p.birth_date, p.sex, p.phone
    FROM encounters e JOIN patients p ON p.id=e.patient_id WHERE ${whereSql} ORDER BY e.id DESC`;
}
app.get("/api/workflow/patients", requireWorkflow("reception"), (req,res) => {
  const q = String(req.query.q || "").trim();
  const cpfQuery = q.replace(/[^0-9]/g, "");
  const rows = q
    ? db.prepare(`SELECT p.*, (SELECT e.id FROM encounters e WHERE e.patient_id=p.id AND e.status IN (${activeEncounterStatusSql()}) ORDER BY e.id DESC LIMIT 1) AS active_encounter_id, (SELECT e.status FROM encounters e WHERE e.patient_id=p.id AND e.status IN (${activeEncounterStatusSql()}) ORDER BY e.id DESC LIMIT 1) AS active_encounter_status FROM patients p WHERE p.full_name LIKE ? OR p.medical_record LIKE ? OR p.cpf LIKE ? OR (? <> '' AND p.cpf LIKE ?) ORDER BY p.id DESC LIMIT 100`).all(`%${q}%`,`%${q}%`,`%${q}%`,cpfQuery,`%${cpfQuery}%`)
    : db.prepare(`SELECT p.*, (SELECT e.id FROM encounters e WHERE e.patient_id=p.id AND e.status IN (${activeEncounterStatusSql()}) ORDER BY e.id DESC LIMIT 1) AS active_encounter_id, (SELECT e.status FROM encounters e WHERE e.patient_id=p.id AND e.status IN (${activeEncounterStatusSql()}) ORDER BY e.id DESC LIMIT 1) AS active_encounter_status FROM patients p ORDER BY p.id DESC LIMIT 100`).all();
  res.json(rows);
});
app.post("/api/workflow/patients", requireWorkflow("reception"), (req,res) => {
  const fullName = String(req.body.fullName || "").trim();
  const birthDate = String(req.body.birthDate || "").trim();
  const sex = String(req.body.sex || "").trim();
  const cpf = String(req.body.cpf || "").replace(/[^0-9]/g, "").slice(0,11);
  const phone = String(req.body.phone || "").trim().slice(0,40);
  const emergencyName = String(req.body.emergencyContactName || "").trim().slice(0,120);
  const emergencyRelationship = String(req.body.emergencyContactRelationship || "").trim().slice(0,40);
  const emergencyPhone = String(req.body.emergencyContactPhone || "").trim().slice(0,40);
  if (fullName.length < 3) return res.status(400).json({error:"Informe o nome completo do paciente."});
  if (cpf && cpf.length !== 11) return res.status(400).json({error:"Informe um CPF com 11 dígitos ou deixe o campo vazio."});
  if (cpf) { const existing = db.prepare("SELECT id,medical_record,full_name FROM patients WHERE cpf=? ORDER BY id DESC LIMIT 1").get(cpf); if (existing) return res.status(409).json({error:`CPF já cadastrado para ${existing.full_name} (prontuário ${existing.medical_record}). Pesquise o CPF e abra um novo atendimento.`}); }
  const medicalRecord = "AET-" + crypto.randomBytes(4).toString("hex").toUpperCase();
  const result = db.prepare("INSERT INTO patients (medical_record,full_name,birth_date,sex,cpf,phone,emergency_contact_name,emergency_contact_relationship,emergency_contact_phone,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run(medicalRecord,fullName,birthDate,sex,cpf,phone,emergencyName,emergencyRelationship,emergencyPhone,req.session.user.id);
  audit(req.session.user.id, `patient_created:${result.lastInsertRowid}`);
  res.status(201).json({id:Number(result.lastInsertRowid),medicalRecord,fullName});
});
app.post("/api/workflow/patients/:id/send-triage", requireWorkflow("reception"), (req,res) => {
  const patient = db.prepare("SELECT id FROM patients WHERE id=?").get(Number(req.params.id));
  if (!patient) return res.status(404).json({error:"Paciente não encontrado."});
  const active = db.prepare(`SELECT id,status FROM encounters WHERE patient_id=? AND status IN (${activeEncounterStatusSql()}) ORDER BY id DESC LIMIT 1`).get(patient.id);
  if (active) return res.status(409).json({error:`Este paciente já tem atendimento ativo (${active.status}). Conclua o atendimento antes de abrir outro.`});
  const queueNumber = db.prepare("SELECT COALESCE(MAX(queue_number),0)+1 AS next FROM encounters WHERE date(created_at,'localtime')=date('now','localtime')").get().next;
  const result = db.prepare("INSERT INTO encounters (patient_id,queue_number,status,created_by) VALUES (?,?,'waiting_triage',?)").run(patient.id,queueNumber,req.session.user.id);
  audit(req.session.user.id, `sent_to_triage:${result.lastInsertRowid}`);
  notifyRole("nurse", "Paciente aguardando triagem", `Senha ${queueNumber} encaminhada pela recepção.`, "triage");
  res.status(201).json({ok:true,encounterId:Number(result.lastInsertRowid),queueNumber});
});
app.get("/api/workflow/triage-queue", requireWorkflow("nurse"), (req,res) => {
  res.json(db.prepare(encounterQuery("e.status IN ('waiting_triage','called_triage','in_triage')")).all());
});
app.post("/api/workflow/encounters/:id/call-triage", requireWorkflow("nurse"), (req,res) => {
  const result=db.prepare("UPDATE encounters SET status='called_triage', updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('waiting_triage','called_triage')").run(Number(req.params.id));
  if(!result.changes)return res.status(409).json({error:"Este atendimento não está aguardando chamada para triagem."});
  audit(req.session.user.id,`triage_called:${req.params.id}`);res.json({ok:true});
});
app.post("/api/workflow/encounters/:id/start-triage", requireWorkflow("nurse"), (req,res) => {
  const result=db.prepare("UPDATE encounters SET status='in_triage', updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('waiting_triage','called_triage','in_triage')").run(Number(req.params.id));
  if(!result.changes)return res.status(404).json({error:"Atendimento não encontrado na fila de triagem."});
  res.json({ok:true});
});
app.post("/api/workflow/encounters/:id/finish-triage", requireWorkflow("nurse"), (req,res) => {
  const d=req.body||{};
  const priority=String(d.priority||"Verde");
  if(!["Vermelho","Laranja","Amarelo","Verde","Azul"].includes(priority))return res.status(400).json({error:"Classificação de risco inválida."});
  const result=db.prepare(`UPDATE encounters SET status='waiting_doctor', triage_priority=?, symptoms=?, blood_pressure=?, temperature=?, heart_rate=?, oxygen_saturation=?, weight=?, triage_notes=?, triage_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('waiting_triage','called_triage','in_triage')`)
    .run(priority,String(d.symptoms||"").slice(0,1000),String(d.bloodPressure||"").slice(0,30),String(d.temperature||"").slice(0,20),String(d.heartRate||"").slice(0,20),String(d.oxygenSaturation||"").slice(0,20),String(d.weight||"").slice(0,20),String(d.notes||"").slice(0,2000),req.session.user.id,Number(req.params.id));
  if(!result.changes)return res.status(409).json({error:"Não foi possível concluir a triagem deste atendimento."});
  audit(req.session.user.id,`triage_completed:${req.params.id}:${priority}`);notifyRole("doctor","Paciente aguardando consulta",`Atendimento ${req.params.id} triado com classificação ${priority}.`,"consultation");res.json({ok:true});
});
app.get("/api/workflow/doctor-queue", requireWorkflow("doctor"), (req,res) => {
  res.json(db.prepare(encounterQuery("e.status IN ('waiting_doctor','called_doctor','in_consultation','medication')")).all());
});
app.post("/api/workflow/encounters/:id/start-consultation", requireWorkflow("doctor"), (req,res) => {
  const result=db.prepare("UPDATE encounters SET status='in_consultation', doctor_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('waiting_doctor','called_doctor','in_consultation')").run(req.session.user.id,Number(req.params.id));
  if(!result.changes)return res.status(409).json({error:"Este atendimento não está aguardando consulta."});
  res.json({ok:true});
});
app.post("/api/workflow/encounters/:id/decision", requireWorkflow("doctor"), (req,res) => {
  const id=Number(req.params.id); const decision=String(req.body.decision||""); const notes=String(req.body.notes||"").trim();
  if(!["Alta","Internação","Medicação no hospital"].includes(decision))return res.status(400).json({error:"Selecione alta, internação ou medicação no hospital."});
  if(!notes)return res.status(400).json({error:"Registre a avaliação e a conduta médica."});
  const currentEncounter=db.prepare("SELECT status FROM encounters WHERE id=?").get(id);
  if(!currentEncounter)return res.status(404).json({error:"Atendimento não encontrado."});
  if(decision==="Alta" && currentEncounter.status==="medication") {
    const pending=db.prepare("SELECT COUNT(*) AS n FROM prescriptions WHERE encounter_id=? AND status='Prescrita'").get(id).n;
    if(pending)return res.status(409).json({error:"Existem medicações pendentes. Confirme a administração antes de registrar a alta."});
  }
  if(decision==="Medicação no hospital") {
    const medication=String(req.body.medication||"").trim(), dose=String(req.body.dose||"").trim();
    if(!medication||!dose)return res.status(400).json({error:"Para medicação, informe medicamento e dose conforme prescrição médica."});
    const tx=db.transaction(()=>{
      const stockItem=db.prepare(`SELECT mi.id,mi.quantity,mi.expiry_date,(mi.quantity-(SELECT COUNT(*) FROM prescriptions pr WHERE pr.medication=mi.name AND pr.status='Prescrita')) AS available_quantity FROM medication_inventory mi WHERE mi.name=? AND mi.active=1`).get(medication);
      if(!stockItem || stockItem.available_quantity < 1)throw new Error("O medicamento não está cadastrado ou a quantidade disponível já está reservada por outras prescrições.");
      if(stockItem.expiry_date && stockItem.expiry_date < new Date().toISOString().slice(0,10))throw new Error("O medicamento está vencido e não pode ser prescrito.");
      const changed=db.prepare("UPDATE encounters SET status='medication', physician_notes=?, decision=?, doctor_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('waiting_doctor','called_doctor','in_consultation','medication')").run(notes,decision,req.session.user.id,id);
      if(!changed.changes)throw new Error("Este atendimento não está disponível para decisão médica.");
      db.prepare("INSERT INTO prescriptions (encounter_id,medication,dose,route,frequency,notes,prescribed_by) VALUES (?,?,?,?,?,?,?)").run(id,medication,dose,String(req.body.route||""),String(req.body.frequency||""),String(req.body.medicationNotes||""),req.session.user.id);
    });
    try{tx();}catch(e){return res.status(409).json({error:e.message||"Não foi possível salvar a prescrição."});}
    notifyRole("nurse","Nova prescrição médica",`Foi registrada uma prescrição para o atendimento ${id}.`,"medication");
  } else {
    const status=decision==="Alta"?"discharged":"admitted";
    const changed=db.prepare("UPDATE encounters SET status=?, physician_notes=?, decision=?, doctor_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('waiting_doctor','called_doctor','in_consultation','medication')").run(status,notes,decision,req.session.user.id,id);
    if(!changed.changes)return res.status(409).json({error:"Este atendimento não está disponível para decisão médica."});
    if(status==='discharged'){
      const prior=db.prepare("SELECT unit,bed_label FROM encounters WHERE id=?").get(id);
      if(prior?.unit&&prior?.bed_label)db.prepare("UPDATE hospital_beds SET status='hygiene',updated_at=CURRENT_TIMESTAMP WHERE bed_code=? AND unit_id=(SELECT id FROM hospital_units WHERE name=?)").run(prior.bed_label,prior.unit);
    }
  }
  audit(req.session.user.id,`medical_decision:${id}:${decision}`);res.json({ok:true});
});
app.get("/api/beds/map", requireWorkflow("nurse","doctor"), (req,res) => {
  const units=db.prepare("SELECT id,name,address FROM hospital_units WHERE active=1 ORDER BY name").all();
  const beds=db.prepare(`SELECT b.*,u.name AS unit_name,e.id AS encounter_id,p.full_name AS patient_name FROM hospital_beds b JOIN hospital_units u ON u.id=b.unit_id LEFT JOIN encounters e ON e.status='admitted' AND e.unit=u.name AND e.bed_label=b.bed_code LEFT JOIN patients p ON p.id=e.patient_id WHERE u.active=1 ORDER BY u.name,b.floor,b.room_number,b.bed_code`).all();
  res.json({units,beds});
});
app.post("/api/beds/units", requireAuth, requireRole("admin"), (req,res) => {
  const name=String(req.body.name||"").trim().slice(0,100),address=String(req.body.address||"").trim().slice(0,200);
  if(name.length<2)return res.status(400).json({error:"Informe o nome da unidade."});
  try{const r=db.prepare("INSERT INTO hospital_units (name,address) VALUES (?,?)").run(name,address);audit(req.session.user.id,`hospital_unit_created:${r.lastInsertRowid}`);res.status(201).json({ok:true,id:Number(r.lastInsertRowid)});}catch(e){res.status(409).json({error:"Já existe uma unidade com esse nome."});}
});
app.post("/api/beds/generate-standard-map", requireAuth, requireRole("admin"), (req,res) => {
  const unitId=Number(req.body.unitId);
  const unit=db.prepare("SELECT id,name FROM hospital_units WHERE id=? AND active=1").get(unitId);
  if(!unit)return res.status(404).json({error:"Selecione uma unidade hospitalar válida."});
  const floors=[{name:"1º andar",count:24},{name:"2º andar",count:22},{name:"3º andar",count:26},{name:"4º andar",count:20},{name:"5º andar",count:28}];
  const insert=db.prepare("INSERT OR IGNORE INTO hospital_beds (unit_id,floor,ward,room_number,bed_code,status) VALUES (?,?,?,?,?,'available')");
  const run=db.transaction(()=>{let created=0;for(const f of floors){const prefix=Number(f.name.match(/^\d+/)[0])*100;for(let i=1;i<=f.count;i++){const room=String(prefix+i).padStart(3,'0');const code=`A${Number(f.name.match(/^\d+/)[0])}-Q${room}-M01`;created+=insert.run(unitId,f.name,"Acomodação hospitalar",room,code).changes;}}return created;});
  const created=run();audit(req.session.user.id,`standard_floor_maps_generated:${unitId}:${created}`);res.json({ok:true,created,floors});
});
app.post("/api/beds/rooms", requireAuth, requireRole("admin"), (req,res) => {
  const unitId=Number(req.body.unitId),floor=String(req.body.floor||"").trim(),ward=String(req.body.ward||"").trim().slice(0,80),room=String(req.body.roomNumber||"").trim().slice(0,10);
  const allowedFloors=["1º andar","2º andar","3º andar","4º andar","5º andar"];
  if(!Number.isInteger(unitId)||!allowedFloors.includes(floor)||!/^\d{1,4}[A-Za-z]?$/.test(room))return res.status(400).json({error:"Informe uma unidade válida, um dos cinco andares e um número de quarto válido."});
  const unit=db.prepare("SELECT id FROM hospital_units WHERE id=? AND active=1").get(unitId);if(!unit)return res.status(404).json({error:"Unidade hospitalar não encontrada."});
  const floorNumber=Number(floor.match(/^\d+/)[0]);
  const code=`A${floorNumber}-Q${room}-M01`;
  try{const result=db.prepare("INSERT INTO hospital_beds (unit_id,floor,ward,room_number,bed_code,status) VALUES (?,?,?,?,?,'available')").run(unitId,floor,ward,room,code);const id=Number(result.lastInsertRowid);audit(req.session.user.id,`room_created:${unitId}:${floor}:${room}:1`);res.status(201).json({ok:true,created:1,ids:[id]});}catch(e){res.status(409).json({error:"Este quarto já existe neste andar ou não foi possível cadastrá-lo. Confira o número informado."});}
});
app.post("/api/beds/catalog", requireAuth, requireRole("admin"), (req,res) => {
  return res.status(400).json({error:"O cadastro avulso de macas foi desativado para manter o padrão de uma maca por quarto. Cadastre o quarto pelo mapa dos cinco andares."});
});
app.post("/api/beds/:id/status", requireAuth, requireRole("admin","nurse"), (req,res) => {
  const id=Number(req.params.id), status=String(req.body.status||"");
  if(!["available","maintenance","hygiene"].includes(status))return res.status(400).json({error:"Situação inválida. Leitos ocupados são controlados pela internação."});
  const bed=db.prepare("SELECT id,status FROM hospital_beds WHERE id=?").get(id);
  if(!bed)return res.status(404).json({error:"Quarto não encontrado."});
  const occupied=db.prepare("SELECT e.id FROM encounters e JOIN hospital_beds b ON b.bed_code=e.bed_label JOIN hospital_units u ON u.id=b.unit_id WHERE b.id=? AND e.status='admitted' AND e.unit=u.name").get(id);
  if(occupied)return res.status(409).json({error:"Este quarto está ocupado e não pode ser alterado manualmente."});
  db.prepare("UPDATE hospital_beds SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(status,id);
  audit(req.session.user.id,`bed_status:${id}:${status}`);res.json({ok:true});
});
app.get("/api/workflow/admissions", requireWorkflow("nurse","reception","doctor"), (req,res) => {
  res.json(db.prepare(encounterQuery("e.status='admitted'")).all());
});
app.post("/api/workflow/encounters/:id/bed", requireWorkflow("nurse"), (req,res) => {
  const bed=String(req.body.bed||"").trim().slice(0,40),unit=String(req.body.unit||"").trim().slice(0,80);
  const floor=String(req.body.floor||"").trim().slice(0,40),room=String(req.body.room||"").trim().slice(0,40),roomNumber=String(req.body.roomNumber||"").trim().slice(0,40),stretcherNumber=String(req.body.stretcherNumber||"").trim().slice(0,40);
  if(!bed||!unit||!floor||!room||!roomNumber||!stretcherNumber)return res.status(400).json({error:"Preencha unidade, andar, quarto, número do quarto, maca e identificação do leito."});
  const encounterId=Number(req.params.id);
  const target=db.prepare("SELECT id FROM encounters WHERE id=? AND status='admitted'").get(encounterId);
  if(!target)return res.status(409).json({error:"Internação não encontrada ou não está ativa."});
  const duplicate=db.prepare("SELECT id FROM encounters WHERE status='admitted' AND unit=? AND bed_label=? AND id<>?").get(unit,bed,encounterId);
  if(duplicate)return res.status(409).json({error:"Este leito já está vinculado a outra internação ativa."});
  const unitRow=db.prepare("SELECT id FROM hospital_units WHERE name=? AND active=1").get(unit);
  if(!unitRow)return res.status(400).json({error:"Unidade hospitalar não encontrada no mapa."});
  const catalogBed=db.prepare("SELECT id,status,floor,ward,room_number FROM hospital_beds WHERE unit_id=? AND bed_code=?").get(unitRow.id,bed);
  if(!catalogBed)return res.status(400).json({error:"O leito informado não está cadastrado no mapa desta unidade."});
  if(catalogBed.floor!==floor||catalogBed.room_number!==roomNumber)return res.status(400).json({error:"O andar ou quarto não corresponde ao leito selecionado no mapa."});
  if(catalogBed.status!=='available')return res.status(409).json({error:"Este leito não está disponível no mapa."});
  const tx=db.transaction(()=>{
    const occupied=db.prepare("SELECT id FROM encounters WHERE status='admitted' AND unit=? AND bed_label=? AND id<>?").get(unit,bed,encounterId);
    if(occupied)throw new Error("Este leito já está vinculado a outra internação ativa.");
    const result=db.prepare("UPDATE encounters SET bed_label=?,unit=?,floor=?,room=?,room_number=?,stretcher_number=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='admitted'").run(bed,unit,floor,room,roomNumber,stretcherNumber,encounterId);
    if(!result.changes)throw new Error("Não foi possível atualizar a localização da internação.");
    const bedUpdate=db.prepare("UPDATE hospital_beds SET status='occupied',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='available'").run(catalogBed.id);
    if(!bedUpdate.changes)throw new Error("A vaga foi alterada por outra operação. Atualize o mapa.");
  });
  try{tx();}catch(e){return res.status(409).json({error:e.message});}
  audit(req.session.user.id,`bed_assigned:${req.params.id}:${bed}`);res.json({ok:true});
});
app.get("/api/inventory", requireAuth, requireRole("admin","doctor","nurse","pharmacy"), (req,res) => {
  res.json(db.prepare(`SELECT mi.*,(mi.quantity-(SELECT COUNT(*) FROM prescriptions pr WHERE pr.medication=mi.name AND pr.status='Prescrita')) AS available_quantity FROM medication_inventory mi WHERE mi.active=1 ORDER BY mi.name COLLATE NOCASE`).all());
});
app.post("/api/inventory", requireAuth, requireRole("admin","pharmacy"), (req,res) => {
  const name=String(req.body.name||"").trim().slice(0,120), presentation=String(req.body.presentation||"").trim().slice(0,120), quantity=Math.max(0,Math.floor(Number(req.body.quantity)||0)), minimum=Math.max(0,Math.floor(Number(req.body.minimumQuantity)||0)), unit=String(req.body.unit||"unidades").trim().slice(0,40), expiry=String(req.body.expiryDate||"").slice(0,10);
  if(!name)return res.status(400).json({error:"Informe o nome do medicamento."});
  if(!Number.isFinite(Number(req.body.quantity)) || !Number.isInteger(Number(req.body.quantity)) || Number(req.body.quantity)<0) return res.status(400).json({error:"A quantidade em estoque deve ser um número inteiro igual ou maior que zero."});
  if(req.body.minimumQuantity !== undefined && (!Number.isFinite(Number(req.body.minimumQuantity)) || !Number.isInteger(Number(req.body.minimumQuantity)) || Number(req.body.minimumQuantity)<0)) return res.status(400).json({error:"O estoque mínimo deve ser um número inteiro igual ou maior que zero."});
  if(expiry && (!/^\\d{4}-\\d{2}-\\d{2}$/.test(expiry) || Number.isNaN(Date.parse(expiry)))) return res.status(400).json({error:"Informe uma data de validade válida no formato AAAA-MM-DD."});
  try { const result=db.prepare(`INSERT INTO medication_inventory (name,presentation,quantity,minimum_quantity,unit,expiry_date) VALUES (?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET presentation=excluded.presentation,quantity=excluded.quantity,minimum_quantity=excluded.minimum_quantity,unit=excluded.unit,expiry_date=excluded.expiry_date,active=1,updated_at=CURRENT_TIMESTAMP`).run(name,presentation,quantity,minimum,unit,expiry||null); audit(req.session.user.id,`inventory_updated:${name}:${quantity}`); if(quantity<=minimum)notifyRole("admin","Estoque de medicamento baixo",`${name}: ${quantity} ${unit} em estoque. Mínimo definido: ${minimum}.`,"pharmacy"); res.status(201).json({ok:true,id:Number(result.lastInsertRowid)}); } catch(e) { res.status(500).json({error:"Não foi possível atualizar o estoque."}); }
});
app.post("/api/stock-requests", requireAuth, (req,res) => {
  if (req.session.user.role !== "admin" && !["pharmacy","nurse"].includes(req.session.user.role)) return res.status(403).json({error:"Seu perfil não pode solicitar reposição de estoque."});
  const medicationName=String(req.body.medicationName||"").trim().slice(0,120), quantity=Math.max(1,Math.floor(Number(req.body.quantity)||0)), unit=String(req.body.unit||"unidades").trim().slice(0,40), reason=String(req.body.reason||"").trim().slice(0,500);
  if(!medicationName)return res.status(400).json({error:"Informe o medicamento solicitado."});
  const result=db.prepare("INSERT INTO stock_requests (medication_name,quantity,unit,reason,requested_by) VALUES (?,?,?,?,?)").run(medicationName,quantity,unit,reason,req.session.user.id);
  notifyRole("admin","Solicitação de reposição de medicamento",`${req.session.user.name} solicitou ${quantity} ${unit} de ${medicationName}. ${reason}`,"pharmacy");
  audit(req.session.user.id,`stock_request_created:${result.lastInsertRowid}`);res.status(201).json({ok:true,id:Number(result.lastInsertRowid)});
});
app.get("/api/stock-requests", requireAuth, requireRole("admin","pharmacy"), (req,res) => {
  res.json(db.prepare(`SELECT sr.*,u.name AS requested_by_name FROM stock_requests sr LEFT JOIN users u ON u.id=sr.requested_by ORDER BY CASE sr.status WHEN 'Pendente' THEN 0 ELSE 1 END,sr.id DESC LIMIT 200`).all());
});
app.post("/api/stock-requests/:id/status", requireAuth, requireRole("admin"), (req,res) => {
  const status=String(req.body.status||""); if(!["Pendente","Aprovada","Atendida","Recusada"].includes(status))return res.status(400).json({error:"Status inválido."});
  const item=db.prepare("SELECT * FROM stock_requests WHERE id=?").get(Number(req.params.id)); if(!item)return res.status(404).json({error:"Solicitação não encontrada."});
  db.prepare("UPDATE stock_requests SET status=? WHERE id=?").run(status,item.id); if(item.requested_by)notifyUser(item.requested_by,"Atualização da solicitação de estoque",`${item.medication_name}: solicitação ${status.toLowerCase()}.`,"pharmacy"); audit(req.session.user.id,`stock_request_status:${item.id}:${status}`);res.json({ok:true});
});
app.get("/api/notifications", requireAuth, (req,res) => {
  const u=req.session.user;
  const rows=db.prepare(`SELECT n.id,n.title,n.message,n.link_module,CASE WHEN nr.notification_id IS NULL THEN 0 ELSE 1 END AS is_read,n.created_at FROM notifications n LEFT JOIN notification_reads nr ON nr.notification_id=n.id AND nr.user_id=? WHERE (n.user_id=? OR n.target_role=? OR n.target_role='all') ORDER BY n.id DESC LIMIT 100`).all(u.id,u.id,u.role);
  res.json(rows);
});
app.post("/api/notifications", requireAuth, requireRole("admin"), (req,res) => {
  const title=String(req.body.title||"").trim().slice(0,120);
  const message=String(req.body.message||"").trim().slice(0,1000);
  const targetRole=String(req.body.targetRole||"all");
  const allowedTargets=["all",...Object.keys(roleLabels)];
  const linkModule=String(req.body.linkModule||"notifications");
  if(!title||!message||!allowedTargets.includes(targetRole))return res.status(400).json({error:"Informe título, mensagem e um perfil de destino válido."});
  const result=db.prepare("INSERT INTO notifications (target_role,title,message,link_module) VALUES (?,?,?,?)").run(targetRole,title,message,linkModule);
  audit(req.session.user.id,`notification_broadcast:${targetRole}:${result.lastInsertRowid}`);
  res.status(201).json({ok:true,id:Number(result.lastInsertRowid)});
});
app.post("/api/notifications/:id/read", requireAuth, (req,res) => {
  const u=req.session.user; const n=db.prepare(`SELECT id FROM notifications WHERE id=? AND (user_id=? OR target_role=? OR target_role='all')`).get(Number(req.params.id),u.id,u.role);
  if(!n)return res.status(404).json({error:"Notificação não encontrada."});
  db.prepare("INSERT OR IGNORE INTO notification_reads (notification_id,user_id) VALUES (?,?)").run(n.id,u.id);res.json({ok:true});
});
app.get("/api/workflow/medications", requireWorkflow("doctor","nurse","pharmacy"), (req,res) => {
  res.json(db.prepare(`SELECT pr.*, e.queue_number, p.full_name, p.medical_record FROM prescriptions pr JOIN encounters e ON e.id=pr.encounter_id JOIN patients p ON p.id=e.patient_id WHERE pr.status='Prescrita' ORDER BY pr.id DESC`).all());
});
app.post("/api/workflow/medications/:id/administer", requireWorkflow("nurse","pharmacy"), (req,res) => {
  const prescription=db.prepare("SELECT * FROM prescriptions WHERE id=? AND status='Prescrita'").get(Number(req.params.id));
  if(!prescription)return res.status(409).json({error:"Esta medicação já foi administrada ou não existe."});
  const stock=db.prepare("SELECT * FROM medication_inventory WHERE name=? AND active=1").get(prescription.medication);
  if(!stock || stock.quantity<1)return res.status(409).json({error:"Sem estoque disponível. Solicite reposição antes de registrar a administração."});
  if(stock.expiry_date && stock.expiry_date < new Date().toISOString().slice(0,10))return res.status(409).json({error:"O lote cadastrado está vencido. Não registre a administração; peça à farmácia para regularizar o estoque."});
  const tx=db.transaction(()=>{
    const changed=db.prepare("UPDATE prescriptions SET status='Administrada' WHERE id=? AND status='Prescrita'").run(prescription.id);
    if(!changed.changes)throw new Error("A prescrição já foi processada.");
    const stockChanged=db.prepare("UPDATE medication_inventory SET quantity=quantity-1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND quantity>0").run(stock.id);
    if(!stockChanged.changes)throw new Error("O estoque foi alterado por outra operação. Atualize a lista antes de tentar novamente.");
  });
  try{tx();}catch(e){return res.status(409).json({error:e.message||"Não foi possível registrar a administração."});}
  const after=db.prepare("SELECT quantity,minimum_quantity,unit FROM medication_inventory WHERE id=?").get(stock.id);
  if(after.quantity<=after.minimum_quantity)notifyRole("admin","Estoque de medicamento baixo",`${prescription.medication}: restam ${after.quantity} ${after.unit}.`,"pharmacy");
  audit(req.session.user.id,`medication_administered:${req.params.id}`);res.json({ok:true});
});
app.post("/api/workflow/encounters/:id/discharge-after-medication", requireWorkflow("doctor"), (req,res) => {
  const id=Number(req.params.id);const note=String(req.body.notes||"").trim();if(!note)return res.status(400).json({error:"Registre a evolução e o motivo da alta."});
  const pending=db.prepare("SELECT COUNT(*) AS n FROM prescriptions WHERE encounter_id=? AND status='Prescrita'").get(id).n;
  if(pending)return res.status(409).json({error:"Ainda existem medicações prescritas não marcadas como administradas."});
  const result=db.prepare("UPDATE encounters SET status='discharged', decision='Alta após medicação', physician_notes=COALESCE(physician_notes,'') || ?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='medication'").run("\nAlta: "+note,id);
  if(!result.changes)return res.status(409).json({error:"Atendimento não está na etapa de medicação."});
  const prior=db.prepare("SELECT unit,bed_label FROM encounters WHERE id=?").get(id);
  if(prior?.unit&&prior?.bed_label)db.prepare("UPDATE hospital_beds SET status='hygiene',updated_at=CURRENT_TIMESTAMP WHERE bed_code=? AND unit_id=(SELECT id FROM hospital_units WHERE name=?)").run(prior.bed_label,prior.unit);
  audit(req.session.user.id,`discharged_after_medication:${id}`);res.json({ok:true});
});
app.get("/api/workflow/encounters", requireWorkflow("doctor"), (req,res) => {
  res.json(db.prepare(encounterQuery("1=1")).all().slice(0,250));
});
app.get("/api/workflow/certificates", requireWorkflow("doctor"), (req,res) => {
  res.json(db.prepare("SELECT * FROM certificates ORDER BY id DESC LIMIT 100").all());
});
app.post("/api/workflow/certificates", requireWorkflow("doctor"), (req,res) => {
  const d=req.body||{};const encounterId=Number(d.encounterId);const type=String(d.type||"Atestado médico");const days=Math.max(0,Math.min(365,Number(d.days)||0));const content=String(d.content||"").trim();const doctorName=String(d.doctorName||req.session.user.name).trim();const registration=String(d.registration||"").trim();
  if(!encounterId||!content||!doctorName)return res.status(400).json({error:"Selecione o atendimento e preencha o texto do atestado."});
  const enc=db.prepare("SELECT p.full_name FROM encounters e JOIN patients p ON p.id=e.patient_id WHERE e.id=?").get(encounterId);if(!enc)return res.status(404).json({error:"Atendimento não encontrado."});
  const result=db.prepare("INSERT INTO certificates (encounter_id,patient_name,certificate_type,days,content,doctor_name,registration,created_by) VALUES (?,?,?,?,?,?,?,?)").run(encounterId,enc.full_name,type,days,content,doctorName,registration,req.session.user.id);
  audit(req.session.user.id,`certificate_created:${result.lastInsertRowid}`);res.status(201).json({ok:true,id:Number(result.lastInsertRowid)});
});
app.get("/api/workflow/display-queue", (req,res) => {
  const rows=db.prepare(`SELECT e.id,e.queue_number,e.status,e.triage_priority,p.full_name FROM encounters e JOIN patients p ON p.id=e.patient_id WHERE e.status IN ('called_triage','waiting_triage') AND date(e.created_at,'localtime')=date('now','localtime') ORDER BY CASE e.status WHEN 'called_triage' THEN 0 ELSE 1 END,e.id ASC LIMIT 8`).all();
  res.json(rows.map(r=>({id:r.id,queueNumber:r.queue_number,status:r.status,priority:r.triage_priority}))); 
});

app.get("/api/module/:module", requireAuth, (req, res) => {
  const module = String(req.params.module);
  if (req.session.user.role !== "admin" && !(req.session.user.modules || []).includes(module)) return res.status(403).json({ error: "Este módulo não está disponível para o seu perfil." });
  const labels = {
    patients: "Pacientes", appointments: "Agenda e consultas", beds: "Leitos e internações",
    records: "Prontuários", exams: "Exames e laboratório", pharmacy: "Farmácia e estoque", finance: "Financeiro",
    research: "Pesquisa clínica", reports: "Relatórios", team: "Equipe e acessos",
    audit: "Auditoria", settings: "Configurações", triage: "Triagem", consultation: "Consulta médica", medication: "Medicação no hospital", certificates: "Atestados médicos"
  };
  res.json({ module, title: labels[module] || "Módulo", message: "Módulo operacional do Aether V8." });
});
app.get("/telao", (req, res) => res.sendFile(path.join(__dirname, "public", "telao.html")));
app.get("/{*path}", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, "0.0.0.0", () => console.log(`Aether Hospital & Pesquisa disponível na porta ${PORT}`));
