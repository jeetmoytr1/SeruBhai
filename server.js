require("dotenv").config();
const express = require("express");
const crypto = require("crypto");
const Database = require("better-sqlite3");
const { Bot, InlineKeyboard, Keyboard } = require("grammy");

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static("public"));

const TOKEN = process.env.BOT_TOKEN;
const BOT_USERNAME = (process.env.BOT_USERNAME || "").replace(/^@/, "");
const WEBAPP_URL = process.env.WEBAPP_URL || "";
const PORT = Number(process.env.PORT || 3000);
const ADMIN_IDS = new Set((process.env.ADMIN_IDS || "").split(",").map(x => x.trim()).filter(Boolean));
const REQUIRED_CHANNELS = (process.env.REQUIRED_CHANNELS || "").split(",").map(x => x.trim()).filter(Boolean);
const TASK_REWARD = Number(process.env.TASK_REWARD || 5);
const REFERRAL_REWARD = Number(process.env.REFERRAL_REWARD || 10);
const MIN_WITHDRAW = Number(process.env.MIN_WITHDRAW || 110);
const MIN_SUCCESSFUL_REFERRALS = Number(process.env.MIN_SUCCESSFUL_REFERRALS || 5);

if (!TOKEN) throw new Error("BOT_TOKEN is missing. Copy .env.example to .env and configure it.");
const bot = new Bot(TOKEN);
const db = new Database("serubhai.sqlite");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT, first_name TEXT, balance REAL NOT NULL DEFAULT 0,
  referrer_id TEXT, successful_refs INTEGER NOT NULL DEFAULT 0, joined_required INTEGER NOT NULL DEFAULT 0,
  banned INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, channel TEXT NOT NULL,
  url TEXT NOT NULL, reward REAL NOT NULL, max_users INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS task_completions (
  user_id TEXT NOT NULL, task_id INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(user_id, task_id)
);
CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, url TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, amount REAL NOT NULL,
  method TEXT NOT NULL, account TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
const getSetting = (k, d) => db.prepare("SELECT value FROM settings WHERE key=?").get(k)?.value ?? d;
const setSetting = (k, v) => db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k, String(v));
const isAdmin = id => ADMIN_IDS.has(String(id));
const getUser = id => db.prepare("SELECT * FROM users WHERE id=?").get(String(id));
function markRequiredJoined(userId) {
  const u = getUser(userId);
  if (!u || u.joined_required) return;
  const tx = db.transaction(() => {
    db.prepare("UPDATE users SET joined_required=1 WHERE id=?").run(String(userId));
    if (u.referrer_id) {
      db.prepare("UPDATE users SET successful_refs=successful_refs+1, balance=balance+? WHERE id=?")
        .run(REFERRAL_REWARD, u.referrer_id);
    }
  });
  tx();
}
const upsertUser = (u, referrerId) => {
  const id = String(u.id);
  const existing = getUser(id);
  if (!existing) {
    let validRef = referrerId && String(referrerId) !== id && getUser(referrerId) ? String(referrerId) : null;
    db.prepare("INSERT INTO users(id,username,first_name,referrer_id) VALUES(?,?,?,?)")
      .run(id, u.username || "", u.first_name || "", validRef);
  } else {
    db.prepare("UPDATE users SET username=?,first_name=? WHERE id=?").run(u.username || "", u.first_name || "", id);
  }
};
async function checkRequired(userId) {
  for (const ch of REQUIRED_CHANNELS) {
    try {
      const m = await bot.api.getChatMember(ch, Number(userId));
      if (!["member", "administrator", "creator"].includes(m.status)) return false;
    } catch { return false; }
  }
  return true;
}
function verifyInitData(initData) {
  if (!initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const dataCheck = [...params.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${k}=${v}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(TOKEN).digest();
  const calculated = crypto.createHmac("sha256", secret).update(dataCheck).digest("hex");
  if (!crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(calculated, "hex"))) return null;
  const authDate = Number(params.get("auth_date") || 0);
  if (!authDate || Date.now()/1000 - authDate > 86400) return null;
  try { return JSON.parse(params.get("user") || "null"); } catch { return null; }
}
function auth(req, res, next) {
  const tgUser = verifyInitData(req.headers["x-telegram-init-data"]);
  if (!tgUser?.id) return res.status(401).json({ error: "Open this Mini App from Telegram." });
  const user = getUser(tgUser.id);
  if (!user || user.banned) return res.status(403).json({ error: "Account unavailable." });
  req.tgUser = tgUser; req.user = user; next();
}
function admin(req,res,next) {
  if (!isAdmin(req.tgUser.id)) return res.status(403).json({error:"Admin only"});
  next();
}

bot.command("start", async ctx => {
  const payload = (ctx.match || "").trim();
  const ref = payload.startsWith("ref_") ? payload.slice(4) : null;
  upsertUser(ctx.from, ref);
  const joined = await checkRequired(ctx.from.id);
  if (joined) markRequiredJoined(ctx.from.id);
  const kb = new InlineKeyboard();
  for (const ch of REQUIRED_CHANNELS) {
    const url = ch.startsWith("@") ? `https://t.me/${ch.slice(1)}` : null;
    if (url) kb.url(`Join ${ch}`, url).row();
  }
  if (WEBAPP_URL) kb.webApp("Open SeruBhai", WEBAPP_URL);
  const message = joined
    ? "Welcome to SeruBhai! Open the Mini App below."
    : "Please join all required channels, then tap Verify Membership.";
  if (!joined) kb.text("Verify Membership", "verify_required");
  await ctx.reply(message, { reply_markup: kb });
});
bot.callbackQuery("verify_required", async ctx => {
  const ok = await checkRequired(ctx.from.id);
  if (ok) {
    markRequiredJoined(ctx.from.id);
    await ctx.answerCallbackQuery({ text: "Membership verified!" });
    const kb = new InlineKeyboard();
    if (WEBAPP_URL) kb.webApp("Open SeruBhai", WEBAPP_URL);
    await ctx.editMessageText("Membership verified. Welcome to SeruBhai!", { reply_markup: kb });
  } else {
    await ctx.answerCallbackQuery({ text: "Please join every required channel first.", show_alert: true });
  }
});
bot.catch(err => console.error("Bot error:", err));

app.get("/api/config", (req,res) => res.json({
  appName:"SeruBhai", taskReward:TASK_REWARD, referralReward:REFERRAL_REWARD,
  minWithdraw:MIN_WITHDRAW, minSuccessfulReferrals:MIN_SUCCESSFUL_REFERRALS,
  requiredChannels: REQUIRED_CHANNELS.map(c => c.startsWith("@") ? c : "Channel")
}));
app.use("/api", auth);

app.get("/api/me", async (req,res) => {
  const ok = await checkRequired(req.tgUser.id);
  if (!ok) return res.status(403).json({error:"Join all required channels first."});
  markRequiredJoined(req.tgUser.id);
  const u = getUser(req.tgUser.id);
  res.json({id:u.id, username:u.username, firstName:u.first_name, balance:u.balance,
    successfulRefs:u.successful_refs, referralLink:`https://t.me/${BOT_USERNAME}?start=ref_${u.id}`,
    isAdmin:isAdmin(u.id)});
});
app.get("/api/tasks", (req,res) => res.json(db.prepare(`
 SELECT t.*, (SELECT COUNT(*) FROM task_completions c WHERE c.task_id=t.id) AS completed_count,
 EXISTS(SELECT 1 FROM task_completions c WHERE c.task_id=t.id AND c.user_id=?) AS done
 FROM tasks t WHERE active=1 ORDER BY id DESC`).all(String(req.tgUser.id))));
app.post("/api/tasks/:id/verify", async (req,res) => {
  const task = db.prepare("SELECT * FROM tasks WHERE id=? AND active=1").get(Number(req.params.id));
  if (!task) return res.status(404).json({error:"Task not found"});
  if (db.prepare("SELECT 1 FROM task_completions WHERE user_id=? AND task_id=?").get(String(req.tgUser.id),task.id))
    return res.status(409).json({error:"Already completed"});
  if (task.max_users > 0 && task.completed >= task.max_users) return res.status(409).json({error:"Task limit reached"});
  try {
    const m = await bot.api.getChatMember(task.channel, Number(req.tgUser.id));
    if (!["member","administrator","creator"].includes(m.status)) return res.status(400).json({error:"Join the channel first"});
  } catch { return res.status(400).json({error:"Could not verify membership. Ask the channel admin to add the bot."}); }
  const tx = db.transaction(() => {
    db.prepare("INSERT INTO task_completions(user_id,task_id) VALUES(?,?)").run(String(req.tgUser.id),task.id);
    db.prepare("UPDATE tasks SET completed=completed+1 WHERE id=?").run(task.id);
    db.prepare("UPDATE users SET balance=balance+? WHERE id=?").run(task.reward,String(req.tgUser.id));
  });
  tx(); res.json({ok:true, reward:task.reward});
});
app.get("/api/videos", (req,res) => res.json(db.prepare("SELECT id,title,url FROM videos WHERE active=1 ORDER BY id DESC").all()));
app.get("/api/leaderboard", (req,res) => res.json(db.prepare("SELECT first_name,username,successful_refs FROM users WHERE banned=0 ORDER BY successful_refs DESC, created_at ASC LIMIT 10").all()));
app.post("/api/withdraw", (req,res) => {
  const {amount,method,account} = req.body || {};
  const u = getUser(req.tgUser.id);
  const n = Number(amount);
  if (!Number.isFinite(n) || n < MIN_WITHDRAW) return res.status(400).json({error:`Minimum withdrawal is ${MIN_WITHDRAW}`});
  if (!["bKash","Nagad"].includes(method) || !/^[0-9]{10,14}$/.test(String(account||""))) return res.status(400).json({error:"Enter a valid payment method and account number"});
  if (u.successful_refs < MIN_SUCCESSFUL_REFERRALS) return res.status(400).json({error:`At least ${MIN_SUCCESSFUL_REFERRALS} successful referrals required`});
  if (n > u.balance) return res.status(400).json({error:"Insufficient balance"});
  const tx = db.transaction(() => {
    db.prepare("UPDATE users SET balance=balance-? WHERE id=?").run(n,String(req.tgUser.id));
    db.prepare("INSERT INTO withdrawals(user_id,amount,method,account) VALUES(?,?,?,?)").run(String(req.tgUser.id),n,method,String(account));
  });
  tx(); res.json({ok:true,message:"Withdrawal request submitted"});
});
app.get("/api/history", (req,res) => res.json(db.prepare("SELECT amount,method,status,created_at FROM withdrawals WHERE user_id=? ORDER BY id DESC").all(String(req.tgUser.id))));

app.get("/api/admin/summary", admin, (req,res) => res.json({
 users:db.prepare("SELECT COUNT(*) n FROM users").get().n,
 pending:db.prepare("SELECT COUNT(*) n FROM withdrawals WHERE status='pending'").get().n,
 tasks:db.prepare("SELECT COUNT(*) n FROM tasks").get().n,
 videos:db.prepare("SELECT COUNT(*) n FROM videos").get().n
}));
app.get("/api/admin/users", admin, (req,res) => res.json(db.prepare("SELECT id,username,first_name,balance,successful_refs,banned FROM users ORDER BY created_at DESC LIMIT 500").all()));
app.post("/api/admin/users/:id/balance", admin, (req,res) => {
  const amount=Number(req.body.amount); if(!Number.isFinite(amount)||Math.abs(amount)>1000000) return res.status(400).json({error:"Invalid amount"});
  const u=getUser(req.params.id); if(!u) return res.status(404).json({error:"User not found"});
  db.prepare("UPDATE users SET balance=MAX(0,balance+?) WHERE id=?").run(amount,req.params.id); res.json({ok:true});
});
app.post("/api/admin/users/:id/ban", admin, (req,res) => {
  db.prepare("UPDATE users SET banned=? WHERE id=?").run(req.body.banned?1:0,req.params.id); res.json({ok:true});
});
app.get("/api/admin/withdrawals", admin, (req,res) => res.json(db.prepare("SELECT * FROM withdrawals ORDER BY id DESC LIMIT 500").all()));
app.post("/api/admin/withdrawals/:id/status", admin, (req,res) => {
  const status=req.body.status; if(!["paid","rejected"].includes(status)) return res.status(400).json({error:"Invalid status"});
  const w=db.prepare("SELECT * FROM withdrawals WHERE id=? AND status='pending'").get(Number(req.params.id));
  if(!w) return res.status(404).json({error:"Request not found"});
  const tx=db.transaction(()=>{
    db.prepare("UPDATE withdrawals SET status=? WHERE id=?").run(status,w.id);
    if(status==="rejected") db.prepare("UPDATE users SET balance=balance+? WHERE id=?").run(w.amount,w.user_id);
  }); tx(); res.json({ok:true});
});
app.post("/api/admin/tasks", admin, (req,res) => {
  const {title,channel,url,reward,maxUsers}=req.body||{};
  if(!title||!channel||!url||!Number.isFinite(Number(reward))) return res.status(400).json({error:"Missing task fields"});
  const result=db.prepare("INSERT INTO tasks(title,channel,url,reward,max_users) VALUES(?,?,?,?,?)").run(title,channel,url,Number(reward),Math.max(0,Number(maxUsers)||0));
  res.json({ok:true,id:result.lastInsertRowid});
});
app.delete("/api/admin/tasks/:id", admin, (req,res) => { db.prepare("UPDATE tasks SET active=0 WHERE id=?").run(Number(req.params.id)); res.json({ok:true}); });
app.post("/api/admin/videos", admin, (req,res) => {
  const {title,url}=req.body||{}; if(!title||!/^https:\/\//.test(url||"")) return res.status(400).json({error:"Use a valid HTTPS video link"});
  const r=db.prepare("INSERT INTO videos(title,url) VALUES(?,?)").run(title,url); res.json({ok:true,id:r.lastInsertRowid});
});
app.delete("/api/admin/videos/:id", admin, (req,res) => { db.prepare("UPDATE videos SET active=0 WHERE id=?").run(Number(req.params.id)); res.json({ok:true}); });
app.post("/api/admin/admins", admin, (req,res) => {
  // Runtime admin changes are intentionally not supported in this starter; configure ADMIN_IDS and restart.
  res.status(501).json({error:"Add trusted numeric Telegram IDs to ADMIN_IDS in .env, then restart the app."});
});
app.get("/api/admin/referrers", admin, (req,res) => res.json(db.prepare("SELECT id,first_name,username,successful_refs FROM users ORDER BY successful_refs DESC LIMIT 100").all()));

bot.start();
app.listen(PORT, () => console.log(`SeruBhai server listening on ${PORT}`));
