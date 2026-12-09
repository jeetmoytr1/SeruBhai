require("dotenv").config();

const express = require("express");
const crypto = require("crypto");
const Database = require("better-sqlite3");
const { Bot, InlineKeyboard } = require("grammy");

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static("public"));

const TOKEN = process.env.BOT_TOKEN;
const BOT_USERNAME = (process.env.BOT_USERNAME || "").replace(/^@/, "");
const WEBAPP_URL = process.env.WEBAPP_URL || "";
const PORT = Number(process.env.PORT || 3000);

const ADMIN_IDS = (process.env.ADMIN_IDS || "")
  .split(",").map(x => x.trim()).filter(Boolean);

const MAIN_ADMIN_ID = String(
  process.env.MAIN_ADMIN_ID || ADMIN_IDS[0] || ""
);

const REQUIRED_CHANNELS = (process.env.REQUIRED_CHANNELS || "")
  .split(",").map(x => x.trim()).filter(Boolean);

const TASK_REWARD = Number(process.env.TASK_REWARD || 5);
const REFERRAL_REWARD = Number(process.env.REFERRAL_REWARD || 10);
const MIN_WITHDRAW = Number(process.env.MIN_WITHDRAW || 110);
const MIN_SUCCESSFUL_REFERRALS =
  Number(process.env.MIN_SUCCESSFUL_REFERRALS || 5);

if (!TOKEN) throw new Error("BOT_TOKEN is missing.");

const bot = new Bot(TOKEN);
const db = new Database("serubhai.sqlite");

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY,
 username TEXT DEFAULT '',
 first_name TEXT DEFAULT '',
 balance REAL NOT NULL DEFAULT 0,
 referrer_id TEXT,
 successful_refs INTEGER NOT NULL DEFAULT 0,
 joined_required INTEGER NOT NULL DEFAULT 0,
 banned INTEGER NOT NULL DEFAULT 0,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tasks (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 title TEXT NOT NULL,
 channel TEXT NOT NULL,
 url TEXT NOT NULL,
 reward REAL NOT NULL,
 max_users INTEGER NOT NULL DEFAULT 0,
 completed INTEGER NOT NULL DEFAULT 0,
 active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS task_completions (
 user_id TEXT NOT NULL,
 task_id INTEGER NOT NULL,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(user_id, task_id)
);

CREATE TABLE IF NOT EXISTS videos (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 title TEXT NOT NULL,
 url TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS withdrawals (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id TEXT NOT NULL,
 amount REAL NOT NULL,
 method TEXT NOT NULL,
 account TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending',
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS admins (
 user_id TEXT PRIMARY KEY,
 added_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settings (
 key TEXT PRIMARY KEY,
 value TEXT NOT NULL
);
`);

const addAdmin = db.prepare(
  "INSERT OR IGNORE INTO admins(user_id) VALUES(?)"
);

for (const id of ADMIN_IDS) addAdmin.run(id);
if (MAIN_ADMIN_ID) addAdmin.run(MAIN_ADMIN_ID);

const getUser = id =>
  db.prepare("SELECT * FROM users WHERE id=?").get(String(id));

const isAdmin = id =>
  !!db.prepare("SELECT 1 FROM admins WHERE user_id=?").get(String(id));

const isMainAdmin = id => String(id) === MAIN_ADMIN_ID;

function upsertUser(user, referrerId) {
  const id = String(user.id);
  const existing = getUser(id);

  if (!existing) {
    const validRef =
      referrerId &&
      String(referrerId) !== id &&
      getUser(referrerId)
        ? String(referrerId)
        : null;

    db.prepare(`
      INSERT INTO users(id,username,first_name,referrer_id)
      VALUES(?,?,?,?)
    `).run(
      id,
      user.username || "",
      user.first_name || "",
      validRef
    );
  } else {
    db.prepare(`
      UPDATE users SET username=?, first_name=? WHERE id=?
    `).run(user.username || "", user.first_name || "", id);
  }
}

async function checkRequired(userId) {
  for (const channel of REQUIRED_CHANNELS) {
    try {
      const member = await bot.api.getChatMember(
        channel,
        Number(userId)
      );

      if (!["member", "administrator", "creator"].includes(member.status)) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

const markJoined = db.transaction(userId => {
  const user = getUser(userId);

  if (!user || user.joined_required) return;

  db.prepare(
    "UPDATE users SET joined_required=1 WHERE id=?"
  ).run(String(userId));

  if (user.referrer_id) {
    db.prepare(`
      UPDATE users
      SET successful_refs=successful_refs+1,
          balance=balance+?
      WHERE id=?
    `).run(REFERRAL_REWARD, user.referrer_id);
  }
});

function verifyInitData(initData) {
  if (!initData || typeof initData !== "string") return null;

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");

    if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return null;

    params.delete("hash");

    const dataCheck = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");

    const secret = crypto
      .createHmac("sha256", "WebAppData")
      .update(TOKEN)
      .digest();

    const calculated = crypto
      .createHmac("sha256", secret)
      .update(dataCheck)
      .digest();

    const supplied = Buffer.from(hash, "hex");

    if (
      supplied.length !== calculated.length ||
      !crypto.timingSafeEqual(supplied, calculated)
    ) return null;

    const authDate = Number(params.get("auth_date") || 0);
    const age = Date.now() / 1000 - authDate;

    if (!authDate || age < -60 || age > 3600) return null;

    const user = JSON.parse(params.get("user") || "null");

    if (!user || !user.id) return null;

    return user;
  } catch {
    return null;
  }
}

async function auth(req, res, next) {
  const user = verifyInitData(
    req.headers["x-telegram-init-data"]
  );

  if (!user) {
    return res.status(401).json({
      error: "Open this Mini App from Telegram again."
    });
  }

  const dbUser = getUser(user.id);

  if (!dbUser || dbUser.banned) {
    return res.status(403).json({
      error: "Account unavailable."
    });
  }

  const joined = await checkRequired(user.id);

  if (!joined) {
    return res.status(403).json({
      error: "Join all required channels first."
    });
  }

  markJoined(user.id);

  req.tgUser = user;
  req.user = getUser(user.id);

  next();
}

function admin(req, res, next) {
  if (!isAdmin(req.tgUser.id)) {
    return res.status(403).json({ error: "Admin only." });
  }
  next();
}

function mainAdmin(req, res, next) {
  if (!isMainAdmin(req.tgUser.id)) {
    return res.status(403).json({
      error: "Main admin only."
    });
  }
  next();
}

bot.command("start", async ctx => {
  const payload = (ctx.match || "").trim();
  const ref = payload.startsWith("ref_")
    ? payload.slice(4)
    : null;

  upsertUser(ctx.from, ref);

  const joined = await checkRequired(ctx.from.id);
  if (joined) markJoined(ctx.from.id);

  const keyboard = new InlineKeyboard();

  for (const channel of REQUIRED_CHANNELS) {
    if (channel.startsWith("@")) {
      keyboard.url(
        "Join " + channel,
        "https://t.me/" + channel.slice(1)
      ).row();
    }
  }

  if (joined && WEBAPP_URL) {
    keyboard.webApp("Open SeruBhai", WEBAPP_URL);
  } else if (!joined) {
    keyboard.text("Verify Membership", "verify_required");
  }

  await ctx.reply(
    joined
      ? "Welcome to SeruBhai! Open the Mini App below."
      : "Join all required channels, then verify your membership.",
    { reply_markup: keyboard }
  );
});

bot.callbackQuery("verify_required", async ctx => {
  const joined = await checkRequired(ctx.from.id);

  if (!joined) {
    return ctx.answerCallbackQuery({
      text: "Join every required channel first.",
      show_alert: true
    });
  }

  markJoined(ctx.from.id);

  const keyboard = new InlineKeyboard();
  if (WEBAPP_URL) keyboard.webApp("Open SeruBhai", WEBAPP_URL);

  await ctx.answerCallbackQuery({ text: "Membership verified!" });
  await ctx.editMessageText(
    "Membership verified. Welcome to SeruBhai!",
    { reply_markup: keyboard }
  );
});

bot.catch(err => console.error("Bot error:", err));

app.get("/api/config", (req, res) => {
  res.json({
    appName: "SeruBhai",
    taskReward: TASK_REWARD,
    referralReward: REFERRAL_REWARD,
    minWithdraw: MIN_WITHDRAW,
    minSuccessfulReferrals: MIN_SUCCESSFUL_REFERRALS,
    requiredChannels: REQUIRED_CHANNELS.map(c =>
      c.startsWith("@") ? c : "Channel"
    )
  });
});

app.use("/api", auth);

app.get("/api/me", (req, res) => {
  const u = getUser(req.tgUser.id);

  res.json({
    id: u.id,
    username: u.username,
    firstName: u.first_name,
    balance: u.balance,
    successfulRefs: u.successful_refs,
    referralLink: `https://t.me/${BOT_USERNAME}?start=ref_${u.id}`,
    isAdmin: isAdmin(u.id),
    isMainAdmin: isMainAdmin(u.id)
  });
});

app.get("/api/tasks", (req, res) => {
  const tasks = db.prepare(`
    SELECT t.*,
    (SELECT COUNT(*) FROM task_completions c
     WHERE c.task_id=t.id) AS completed_count,
    EXISTS(
      SELECT 1 FROM task_completions c
      WHERE c.task_id=t.id AND c.user_id=?
    ) AS done
    FROM tasks t
    WHERE active=1
    ORDER BY id DESC
  `).all(String(req.tgUser.id));

  res.json(tasks);
});

app.post("/api/tasks/:id/verify", async (req, res) => {
  const taskId = Number(req.params.id);

  if (!Number.isSafeInteger(taskId) || taskId < 1) {
    return res.status(400).json({ error: "Invalid task." });
  }

  const task = db.prepare(
    "SELECT * FROM tasks WHERE id=? AND active=1"
  ).get(taskId);

  if (!task) return res.status(404).json({ error: "Task not found." });

  try {
    const member = await bot.api.getChatMember(
      task.channel,
      Number(req.tgUser.id)
    );

    if (!["member", "administrator", "creator"].includes(member.status)) {
      return res.status(400).json({
        error: "Join the task channel first."
      });
    }
  } catch {
    return res.status(400).json({
      error: "Membership could not be verified. Ask the channel admin to add the bot."
    });
  }

  try {
    const completeTask = db.transaction(() => {
      const current = db.prepare(
        "SELECT * FROM tasks WHERE id=? AND active=1"
      ).get(taskId);

      if (!current) throw new Error("Task unavailable.");

      const existing = db.prepare(
        "SELECT 1 FROM task_completions WHERE user_id=? AND task_id=?"
      ).get(String(req.tgUser.id), taskId);

      if (existing) throw new Error("Already completed.");

      if (
        current.max_users > 0 &&
        current.completed >= current.max_users
      ) throw new Error("Task limit reached.");

      db.prepare(`
        INSERT INTO task_completions(user_id,task_id)
        VALUES(?,?)
      `).run(String(req.tgUser.id), taskId);

      db.prepare(
        "UPDATE tasks SET completed=completed+1 WHERE id=?"
      ).run(taskId);

      db.prepare(
        "UPDATE users SET balance=balance+? WHERE id=?"
      ).run(current.reward, String(req.tgUser.id));

      return current.reward;
    });

    const reward = completeTask();
    res.json({ ok: true, reward });
  } catch (error) {
    res.status(409).json({ error: error.message });
  }
});

app.get("/api/videos", (req, res) => {
  res.json(db.prepare(
    "SELECT id,title,url FROM videos WHERE active=1 ORDER BY id DESC"
  ).all());
});

app.get("/api/leaderboard", (req, res) => {
  res.json(db.prepare(`
    SELECT first_name,username,successful_refs
    FROM users WHERE banned=0
    ORDER BY successful_refs DESC,created_at ASC
    LIMIT 10
  `).all());
});

app.post("/api/withdraw", (req, res) => {
  const { amount, method, account } = req.body || {};
  const n = Number(amount);
  const paymentAccount = String(account || "").trim();

  if (!Number.isFinite(n) || n < MIN_WITHDRAW || n > 100000) {
    return res.status(400).json({
      error: `Minimum withdrawal is ${MIN_WITHDRAW}.`
    });
  }

  if (!["bKash", "Nagad"].includes(method)) {
    return res.status(400).json({ error: "Invalid payment method." });
  }

  if (!/^[0-9]{10,14}$/.test(paymentAccount)) {
    return res.status(400).json({ error: "Invalid account number." });
  }

  try {
    const createRequest = db.transaction(() => {
      const user = getUser(req.tgUser.id);

      if (user.successful_refs < MIN_SUCCESSFUL_REFERRALS) {
        throw new Error(
          `At least ${MIN_SUCCESSFUL_REFERRALS} successful referrals required.`
        );
      }

      if (n > user.balance) {
        throw new Error("Insufficient balance.");
      }

      db.prepare(
        "UPDATE users SET balance=balance-? WHERE id=?"
      ).run(n, String(req.tgUser.id));

      db.prepare(`
        INSERT INTO withdrawals(user_id,amount,method,account)
        VALUES(?,?,?,?)
      `).run(
        String(req.tgUser.id),
        n,
        method,
        paymentAccount
      );
    });

    createRequest();
    res.json({ ok: true, message: "Request submitted for manual review." });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.get("/api/history", (req, res) => {
  res.json(db.prepare(`
    SELECT amount,method,status,created_at
    FROM withdrawals
    WHERE user_id=?
    ORDER BY id DESC
  `).all(String(req.tgUser.id)));
});

/* ADMIN API */

app.get("/api/admin/summary", admin, (req, res) => {
  res.json({
    users: db.prepare("SELECT COUNT(*) n FROM users").get().n,
    pending: db.prepare(
      "SELECT COUNT(*) n FROM withdrawals WHERE status='pending'"
    ).get().n,
    tasks: db.prepare(
      "SELECT COUNT(*) n FROM tasks WHERE active=1"
    ).get().n,
    videos: db.prepare(
      "SELECT COUNT(*) n FROM videos WHERE active=1"
    ).get().n
  });
});

app.get("/api/admin/users", admin, (req, res) => {
  res.json(db.prepare(`
    SELECT id,username,first_name,balance,successful_refs,banned
    FROM users ORDER BY created_at DESC LIMIT 500
  `).all());
});

app.post("/api/admin/users/:id/balance", admin, (req, res) => {
  const amount = Number(req.body.amount);

  if (!Number.isFinite(amount) || Math.abs(amount) > 100000) {
    return res.status(400).json({ error: "Invalid amount." });
  }

  const user = getUser(req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });

  if (user.balance + amount < 0) {
    return res.status(400).json({ error: "Balance cannot be negative." });
  }

  db.prepare(
    "UPDATE users SET balance=balance+? WHERE id=?"
  ).run(amount, req.params.id);

  res.json({ ok: true });
});

app.post("/api/admin/users/:id/ban", admin, (req, res) => {
  db.prepare(
    "UPDATE users SET banned=? WHERE id=?"
  ).run(req.body.banned ? 1 : 0, req.params.id);

  res.json({ ok: true });
});

app.get("/api/admin/withdrawals", admin, (req, res) => {
  res.json(db.prepare(
    "SELECT * FROM withdrawals ORDER BY id DESC LIMIT 500"
  ).all());
});

app.post("/api/admin/withdrawals/:id/status", admin, (req, res) => {
  const status = req.body.status;

  if (!["paid", "rejected"].includes(status)) {
    return res.status(400).json({ error: "Invalid status." });
  }

  try {
    const update = db.transaction(() => {
      const withdrawal = db.prepare(`
        SELECT * FROM withdrawals
        WHERE id=? AND status='pending'
      `).get(Number(req.params.id));

      if (!withdrawal) throw new Error("Request not found or already processed.");

      db.prepare(
        "UPDATE withdrawals SET status=? WHERE id=?"
      ).run(status, withdrawal.id);

      if (status === "rejected") {
        db.prepare(
          "UPDATE users SET balance=balance+? WHERE id=?"
        ).run(withdrawal.amount, withdrawal.user_id);
      }
    });

    update();
    res.json({ ok: true });
  } catch (error) {
    res.status(404).json({ error: error.message });
  }
});

app.post("/api/admin/tasks", admin, (req, res) => {
  const { title, channel, url, reward, maxUsers } = req.body || {};
  const r = Number(reward);
  const limit = Number(maxUsers || 0);

  if (
    typeof title !== "string" || !title.trim() ||
    typeof channel !== "string" || !channel.trim() ||
    typeof url !== "string" || !/^https:\/\/t\.me\//.test(url) ||
    !Number.isFinite(r) || r <= 0 || r > 10000 ||
    !Number.isSafeInteger(limit) || limit < 0
  ) {
    return res.status(400).json({ error: "Invalid task details." });
  }

  const result = db.prepare(`
    INSERT INTO tasks(title,channel,url,reward,max_users)
    VALUES(?,?,?,?,?)
  `).run(title.trim(), channel.trim(), url.trim(), r, limit);

  res.json({ ok: true, id: result.lastInsertRowid });
});

app.delete("/api/admin/tasks/:id", admin, (req, res) => {
  db.prepare(
    "UPDATE tasks SET active=0 WHERE id=?"
  ).run(Number(req.params.id));

  res.json({ ok: true });
});

app.post("/api/admin/videos", admin, (req, res) => {
  const { title, url } = req.body || {};

  if (
    typeof title !== "string" || !title.trim() ||
    typeof url !== "string" ||
    !/^https:\/\//.test(url)
  ) {
    return res.status(400).json({ error: "Invalid video details." });
  }

  const result = db.prepare(
    "INSERT INTO videos(title,url) VALUES(?,?)"
  ).run(title.trim(), url.trim());

  res.json({ ok: true, id: result.lastInsertRowid });
});

app.delete("/api/admin/videos/:id", admin, (req, res) => {
  db.prepare(
    "UPDATE videos SET active=0 WHERE id=?"
  ).run(Number(req.params.id));

  res.json({ ok: true });
});

/* MULTIPLE ADMIN MANAGEMENT */

app.get("/api/admin/admins", admin, mainAdmin, (req, res) => {
  res.json(db.prepare(
    "SELECT user_id,added_at FROM admins ORDER BY added_at"
  ).all());
});

app.post("/api/admin/admins", admin, mainAdmin, (req, res) => {
  const id = String(req.body.userId || "").trim();

  if (!/^[0-9]{5,20}$/.test(id)) {
    return res.status(400).json({
      error: "Enter a valid numeric Telegram user ID."
    });
  }

  db.prepare(
    "INSERT OR IGNORE INTO admins(user_id) VALUES(?)"
  ).run(id);

  res.json({ ok: true });
});

app.delete("/api/admin/admins/:id", admin, mainAdmin, (req, res) => {
  const id = String(req.params.id);

  if (id === MAIN_ADMIN_ID) {
    return res.status(400).json({
      error: "Main admin cannot be removed."
    });
  }

  db.prepare(
    "DELETE FROM admins WHERE user_id=?"
  ).run(id);

  res.json({ ok: true });
});

app.get("/health", (req, res) => {
  res.json({ ok: true, app: "SeruBhai" });
});

bot.start();

app.listen(PORT, () => {
  console.log(`SeruBhai running on port ${PORT}`);
});
