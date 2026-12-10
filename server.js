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

const REQUIRED_CHANNELS = (process.env.REQUIRED_CHANNELS || "")
  .split(",").map(x => x.trim()).filter(Boolean);

const TASK_REWARD = Number(process.env.TASK_REWARD || 5);
const REFERRAL_REWARD = Number(process.env.REFERRAL_REWARD || 10);
const MIN_WITHDRAW = Number(process.env.MIN_WITHDRAW || 110);

if (!TOKEN) throw new Error("BOT_TOKEN is missing in Environment.");

const bot = new Bot(TOKEN);
const db = new Database(process.env.DB_PATH || "serubhai.sqlite");

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// DATABASE
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT DEFAULT '',
  first_name TEXT DEFAULT '',
  balance REAL DEFAULT 0,
  referrer_id TEXT,
  successful_refs INTEGER DEFAULT 0,
  joined_required INTEGER DEFAULT 0,
  banned INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  channel TEXT DEFAULT '',
  url TEXT NOT NULL,
  reward REAL DEFAULT 5,
  max_users INTEGER DEFAULT 0,
  completed INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS task_completions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  task_id INTEGER NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, task_id)
);

CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  amount REAL NOT NULL,
  method TEXT NOT NULL,
  account TEXT NOT NULL,
  status TEXT DEFAULT 'pending',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

const getUser = id =>
  db.prepare("SELECT * FROM users WHERE id=?").get(String(id));

function upsertUser(user, referrerId = null) {
  const id = String(user.id);
  const existing = getUser(id);

  if (existing) {
    db.prepare(`
      UPDATE users SET username=?, first_name=? WHERE id=?
    `).run(user.username || "", user.first_name || "", id);
    return getUser(id);
  }

  const validRef = referrerId &&
    String(referrerId) !== id &&
    getUser(referrerId) ? String(referrerId) : null;

  db.prepare(`
    INSERT INTO users (id, username, first_name, referrer_id)
    VALUES (?, ?, ?, ?)
  `).run(id, user.username || "", user.first_name || "", validRef);

  return getUser(id);
}

async function checkRequired(userId) {
  for (const channel of REQUIRED_CHANNELS) {
    try {
      const member = await bot.api.getChatMember(channel, userId);
      if (!["member", "administrator", "creator"].includes(member.status)) {
        return false;
      }
    } catch (err) {
      console.error("Channel check failed:", channel, err.message);
      return false;
    }
  }
  return true;
}

function markJoined(userId) {
  const user = getUser(userId);
  if (!user || user.joined_required) return;

  const tx = db.transaction(() => {
    db.prepare("UPDATE users SET joined_required=1 WHERE id=?")
      .run(String(userId));

    if (user.referrer_id) {
      db.prepare(`
        UPDATE users
        SET balance=balance+?, successful_refs=successful_refs+1
        WHERE id=?
      `).run(REFERRAL_REWARD, user.referrer_id);
    }
  });
  tx();
}

// TELEGRAM WEB APP AUTHENTICATION
function verifyInitData(initData) {
  if (!initData) return null;

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash) return null;

    params.delete("hash");

    const authDate = Number(params.get("auth_date"));
    if (!authDate || Date.now() / 1000 - authDate > 3600) return null;

    const dataCheckString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join("\n");

    const secretKey = crypto
      .createHmac("sha256", "WebAppData")
      .update(TOKEN)
      .digest();

    const calculatedHash = crypto
      .createHmac("sha256", secretKey)
      .update(dataCheckString)
      .digest("hex");

    const a = Buffer.from(calculatedHash, "hex");
    const b = Buffer.from(hash, "hex");

    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const userData = JSON.parse(params.get("user") || "null");
    return userData && userData.id ? userData : null;
  } catch (err) {
    console.error("Init data verification failed:", err.message);
    return null;
  }
}

// AUTH MIDDLEWARE
async function auth(req, res, next) {
  try {
    const user = verifyInitData(req.headers["x-telegram-init-data"]);

    if (!user) {
      return res.status(401).json({
        error: "Telegram authentication failed. Reopen the Mini App."
      });
    }

    let dbUser = getUser(user.id);

    if (!dbUser) {
      upsertUser(user, null);
      dbUser = getUser(user.id);
    }

    if (!dbUser || dbUser.banned) {
      return res.status(403).json({ error: "Account unavailable." });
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
  } catch (err) {
    console.error("AUTH ERROR:", err);
    res.status(500).json({ error: "Authentication server error." });
  }
}

// PUBLIC ROUTES
app.get("/health", (req, res) => {
  res.json({ ok: true, app: "SeruBhai" });
});

app.get("/api/config", (req, res) => {
  res.json({
    app: "SeruBhai",
    minWithdraw: MIN_WITHDRAW,
    taskReward: TASK_REWARD,
    referralReward: REFERRAL_REWARD,
    requiredChannels: REQUIRED_CHANNELS
  });
});

app.use("/api", auth);

// USER PROFILE
app.get("/api/me", (req, res) => {
  const user = getUser(req.user.id);
  res.json({
    user,
    isAdmin: ADMIN_IDS.includes(String(user.id)),
    minWithdraw: MIN_WITHDRAW
  });
});

// DASHBOARD
app.get("/api/dashboard", (req, res) => {
  const user = getUser(req.user.id);

  const tasks = db.prepare(`
    SELECT COUNT(*) AS total FROM tasks WHERE active=1
  `).get().total;

  const completed = db.prepare(`
    SELECT COUNT(*) AS total FROM task_completions WHERE user_id=?
  `).get(req.user.id).total;

  res.json({
    balance: user.balance,
    successfulRefs: user.successful_refs,
    totalTasks: tasks,
    completedTasks: completed
  });
});

// TASK LIST
app.get("/api/tasks", (req, res) => {
  const tasks = db.prepare(`
    SELECT t.*,
    EXISTS(
      SELECT 1 FROM task_completions c
      WHERE c.task_id=t.id AND c.user_id=?
    ) AS done
    FROM tasks t WHERE t.active=1
    ORDER BY t.id DESC
  `).all(req.user.id);

  res.json({ tasks });
});

// COMPLETE TASK
app.post("/api/tasks/:id/complete", (req, res) => {// COMPLETE TASK - VERIFY CHANNEL MEMBERSHIP
app.post("/api/tasks/:id/complete", async (req, res) => {
  try {
    const task = db.prepare(`
      SELECT * FROM tasks WHERE id=? AND active=1
    `).get(req.params.id);

    if (!task) {
      return res.status(404).json({
        error: "Task not found."
      });
    }

    // Check if already completed
    const already = db.prepare(`
      SELECT id FROM task_completions
      WHERE user_id=? AND task_id=?
    `).get(req.user.id, task.id);

    if (already) {
      return res.status(400).json({
        error: "Task already completed."
      });
    }

    // Check task channel
    if (task.channel && task.channel.trim()) {
      try {
        const member = await bot.api.getChatMember(
          task.channel.trim(),
          req.user.id
        );

        if (!["member", "administrator", "creator"].includes(member.status)) {
          return res.status(403).json({
            error: "আগে Channel-এ Join করুন।"
          });
        }
      } catch (err) {
        console.error("Task membership check failed:", err.message);

        return res.status(403).json({
          error: "Channel membership যাচাই করা যাচ্ছে না। Admin-এর সঙ্গে যোগাযোগ করুন।"
        });
      }
    } else {
      return res.status(400).json({
        error: "এই Task-এর Channel সেট করা নেই।"
      });
    }

    // Check task limit
    if (task.max_users > 0 && task.completed >= task.max_users) {
      return res.status(400).json({
        error: "Task limit reached."
      });
    }

    // Add reward only after successful membership check
    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO task_completions (user_id, task_id)
        VALUES (?, ?)
      `).run(req.user.id, task.id);

      db.prepare(`
        UPDATE users SET balance=balance+? WHERE id=?
      `).run(task.reward, req.user.id);

      db.prepare(`
        UPDATE tasks SET completed=completed+1 WHERE id=?
      `).run(task.id);
    });

    tx();

    res.json({
      ok: true,
      reward: task.reward,
      message: "Task verified successfully!"
    });

  } catch (err) {
    console.error("TASK VERIFY ERROR:", err);

    res.status(500).json({
      error: "Task verification failed."
    });
  }
});
  if (!task) return res.status(404).json({ error: "Task not found." });

  const already = db.prepare(`
    SELECT id FROM task_completions WHERE user_id=? AND task_id=?
  `).get(req.user.id, task.id);

  if (already) {
    return res.status(400).json({ error: "Task already completed." });
  }

  if (task.max_users > 0 && task.completed >= task.max_users) {
    return res.status(400).json({ error: "Task limit reached." });
  }

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO task_completions (user_id, task_id) VALUES (?, ?)
    `).run(req.user.id, task.id);

    db.prepare("UPDATE users SET balance=balance+? WHERE id=?")
      .run(task.reward, req.user.id);

    db.prepare("UPDATE tasks SET completed=completed+1 WHERE id=?")
      .run(task.id);
  });

  tx();
  res.json({ ok: true, reward: task.reward });
});

// VIDEOS
app.get("/api/videos", (req, res) => {
  const videos = db.prepare(`
    SELECT * FROM videos WHERE active=1 ORDER BY id DESC
  `).all();
  res.json({ videos });
});

// LEADERBOARD
app.get("/api/leaderboard", (req, res) => {
  const users = db.prepare(`
    SELECT first_name, username, successful_refs
    FROM users WHERE banned=0
    ORDER BY successful_refs DESC LIMIT 20
  `).all();
  res.json({ users });
});

// WITHDRAW REQUEST
app.post("/api/withdraw", (req, res) => {
  const amount = Number(req.body.amount);
  const method = String(req.body.method || "").trim();
  const account = String(req.body.account || "").trim();

  if (!Number.isFinite(amount) || amount < MIN_WITHDRAW) {
    return res.status(400).json({
      error: `Minimum withdrawal is ${MIN_WITHDRAW}.`
    });
  }

  if (!["bKash", "Nagad"].includes(method) || !account) {
    return res.status(400).json({ error: "Invalid withdrawal details." });
  }

  const user = getUser(req.user.id);
  if (user.balance < amount) {
    return res.status(400).json({ error: "Insufficient balance." });
  }

  const tx = db.transaction(() => {
    db.prepare("UPDATE users SET balance=balance-? WHERE id=?")
      .run(amount, req.user.id);

    db.prepare(`
      INSERT INTO withdrawals (user_id, amount, method, account)
      VALUES (?, ?, ?, ?)
    `).run(req.user.id, amount, method, account);
  });

  tx();
  res.json({ ok: true, message: "Withdrawal request submitted." });
});

// WITHDRAWAL HISTORY
app.get("/api/history", (req, res) => {
  const history = db.prepare(`
    SELECT * FROM withdrawals WHERE user_id=?
    ORDER BY id DESC LIMIT 50
  `).all(req.user.id);

  res.json({ history });
});

// ADMIN AUTHORIZATION
function adminOnly(req, res, next) {
  if (!ADMIN_IDS.includes(String(req.user.id))) {
    return res.status(403).json({ error: "Admin access denied." });
  }
  next();
}

// ADMIN DASHBOARD
app.get("/api/admin/stats", adminOnly, (req, res) => {
  const users = db.prepare("SELECT COUNT(*) AS n FROM users").get().n;
  const pending = db.prepare(`
    SELECT COUNT(*) AS n FROM withdrawals WHERE status='pending'
  `).get().n;
  res.json({ users, pending });
});

// ADMIN ADD TASK
app.post("/api/admin/tasks", adminOnly, (req, res) => {
  const { title, url, channel } = req.body;
  const reward = Number(req.body.reward || TASK_REWARD);
  const maxUsers = Number(req.body.maxUsers || 0);

  if (!title || !url || !Number.isFinite(reward) || reward <= 0) {
    return res.status(400).json({ error: "Invalid task information." });
  }

  const result = db.prepare(`
    INSERT INTO tasks (title, url, channel, reward, max_users)
    VALUES (?, ?, ?, ?, ?)
  `).run(title, url, channel || "", reward, maxUsers);

  res.json({ ok: true, id: result.lastInsertRowid });
});

// ADMIN LIST WITHDRAWALS
app.get("/api/admin/withdrawals", adminOnly, (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM withdrawals ORDER BY id DESC LIMIT 100
  `).all();
  res.json({ withdrawals: rows });
});

// ADMIN UPDATE WITHDRAWAL STATUS
app.post("/api/admin/withdrawals/:id/status", adminOnly, (req, res) => {
  const status = String(req.body.status || "");
  if (!["paid", "rejected"].includes(status)) {
    return res.status(400).json({ error: "Invalid status." });
  }

  const withdrawal = db.prepare(`
    SELECT * FROM withdrawals WHERE id=?
  `).get(req.params.id);

  if (!withdrawal || withdrawal.status !== "pending") {
    return res.status(404).json({ error: "Pending request not found." });
  }

  const tx = db.transaction(() => {
    db.prepare("UPDATE withdrawals SET status=? WHERE id=?")
      .run(status, withdrawal.id);

    if (status === "rejected") {
      db.prepare("UPDATE users SET balance=balance+? WHERE id=?")
        .run(withdrawal.amount, withdrawal.user_id);
    }
  });

  tx();
  res.json({ ok: true });
});

// ADMIN BAN / UNBAN
app.post("/api/admin/users/:id/ban", adminOnly, (req, res) => {
  db.prepare("UPDATE users SET banned=1 WHERE id=?")
    .run(String(req.params.id));
  res.json({ ok: true });
});

app.post("/api/admin/users/:id/unban", adminOnly, (req, res) => {
  db.prepare("UPDATE users SET banned=0 WHERE id=?")
    .run(String(req.params.id));
  res.json({ ok: true });
});

// BOT COMMANDS
bot.command("start", async ctx => {
  try {
    const payload = ctx.match.trim();
    const referrerId = payload.startsWith("ref_")
      ? payload.slice(4) : null;

    upsertUser(ctx.from, referrerId);

    const joined = await checkRequired(ctx.from.id);

    const keyboard = new InlineKeyboard();

    if (!joined) {
      for (const channel of REQUIRED_CHANNELS) {
        const url = channel.startsWith("@")
          ? `https://t.me/${channel.slice(1)}`
          : null;
        if (url) keyboard.url("Join channel", url).row();
      }
      keyboard.text("Check membership", "check_join");
      await ctx.reply("Please join the required channels first.", {
        reply_markup: keyboard
      });
      return;
    }

    markJoined(ctx.from.id);

    if (WEBAPP_URL) {
      keyboard.webApp("Open SeruBhai", WEBAPP_URL);
    }

    await ctx.reply(
      `Welcome to SeruBhai, ${ctx.from.first_name || "User"}!`,
      { reply_markup: keyboard }
    );
  } catch (err) {
    console.error("START ERROR:", err);
    await ctx.reply("Something went wrong. Please try again later.");
  }
});

bot.callbackQuery("check_join", async ctx => {
  const joined = await checkRequired(ctx.from.id);

  if (!joined) {
    await ctx.answerCallbackQuery({
      text: "Please join all required channels.",
      show_alert: true
    });
    return;
  }

  markJoined(ctx.from.id);

  const keyboard = new InlineKeyboard();
  if (WEBAPP_URL) keyboard.webApp("Open SeruBhai", WEBAPP_URL);

  await ctx.editMessageText("Membership verified. Open the Mini App.", {
    reply_markup: keyboard
  });
  await ctx.answerCallbackQuery();
});

bot.catch(err => {
  console.error("BOT ERROR:", err);
});

// START SERVER
app.listen(PORT, "0.0.0.0", () => {
  console.log(`SeruBhai server running on port ${PORT}`);
});

bot.start().catch(err => {
  console.error("BOT START ERROR:", err);
});
