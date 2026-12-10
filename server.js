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
const MIN_WITHDRAW = Number(process.env.MIN_WITHDRAW || 400);

const REQUIRED_REFERRALS = 5;
const REQUIRED_TASKS = 5;

if (!TOKEN) throw new Error("BOT_TOKEN is missing.");

if (!Number.isFinite(MIN_WITHDRAW) || MIN_WITHDRAW <= 0) {
  throw new Error("Invalid MIN_WITHDRAW.");
}

const bot = new Bot(TOKEN);
const db = new Database(process.env.DB_PATH || "serubhai.sqlite");

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// ================= DATABASE =================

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

CREATE TABLE IF NOT EXISTS balance_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  amount REAL NOT NULL,
  action TEXT NOT NULL,
  reason TEXT DEFAULT '',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

// ================= DATABASE MIGRATION =================

const userColumns = db.prepare("PRAGMA table_info(users)").all();

if (!userColumns.some(c => c.name === "referral_rewarded")) {
  db.exec(`
    ALTER TABLE users
    ADD COLUMN referral_rewarded INTEGER DEFAULT 0
  `);

  db.exec(`
    UPDATE users
    SET referral_rewarded=1
    WHERE joined_required=1 AND referrer_id IS NOT NULL
  `);
}

const getUser = id =>
  db.prepare("SELECT * FROM users WHERE id=?").get(String(id));

// ================= USER =================

function upsertUser(user, referrerId = null) {
  const id = String(user.id);
  const existing = getUser(id);

  if (existing) {
    db.prepare(`
      UPDATE users SET username=?, first_name=? WHERE id=?
    `).run(user.username || "", user.first_name || "", id);

    return getUser(id);
  }

  const validRef =
    referrerId &&
    String(referrerId) !== id &&
    getUser(referrerId)
      ? String(referrerId)
      : null;

  db.prepare(`
    INSERT INTO users (id, username, first_name, referrer_id)
    VALUES (?, ?, ?, ?)
  `).run(user.id, user.username || "", user.first_name || "", validRef);

  return getUser(id);
}

// ================= CHANNEL MEMBERSHIP =================

function normalizeChannel(channel) {
  let value = String(channel || "").trim();

  value = value.replace(
    /^https?:\/\/(www\.)?(t\.me|telegram\.me)\//i,
    ""
  );

  value = value.replace(/\/+$/, "");

  if (!value) return "";

  if (/^-?\d+$/.test(value)) {
    return value;
  }

  if (!value.startsWith("@")) {
    value = "@" + value;
  }

  return value;
}

async function checkChannelMembership(channel, userId) {
  const chatId = normalizeChannel(channel);

  if (!chatId) {
    return {
      ok: false,
      error: "Channel username is empty."
    };
  }

  try {
    const member = await bot.api.getChatMember(
      chatId,
      Number(userId)
    );

    const isMember =
      ["member", "administrator", "creator"].includes(member.status) ||
      (
        member.status === "restricted" &&
        member.is_member === true
      );

    return {
      ok: isMember,
      status: member.status
    };

  } catch (err) {
    console.error("TELEGRAM MEMBERSHIP ERROR:", {
      channel: chatId,
      userId: String(userId),
      code: err.error_code,
      description: err.description || err.message
    });

    return {
      ok: false,
      error: err.description || err.message || "Telegram API error"
    };
  }
}

async function checkRequired(userId) {
  for (const channel of REQUIRED_CHANNELS) {
    const result = await checkChannelMembership(channel, userId);

    if (!result.ok) {
      console.error("REQUIRED CHANNEL FAILED:", {
        channel: normalizeChannel(channel),
        userId: String(userId),
        reason: result.error || result.status
      });

      return false;
    }
  }

  return true;
}

function markJoined(userId) {
  db.prepare(`
    UPDATE users SET joined_required=1 WHERE id=?
  `).run(String(userId));
}

// ================= TELEGRAM AUTH =================

function verifyInitData(initData) {
  if (!initData) return null;

  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");

    if (!hash) return null;

    params.delete("hash");

    const authDate = Number(params.get("auth_date"));
    const now = Math.floor(Date.now() / 1000);

    if (
      !authDate ||
      authDate > now + 60 ||
      now - authDate > 3600
    ) {
      return null;
    }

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

    if (
      a.length !== b.length ||
      !crypto.timingSafeEqual(a, b)
    ) {
      return null;
    }

    const userData = JSON.parse(params.get("user") || "null");

    return userData && userData.id ? userData : null;

  } catch (err) {
    console.error("AUTH VERIFICATION ERROR:", err.message);
    return null;
  }
}

// ================= AUTH MIDDLEWARE =================

async function auth(req, res, next) {
  try {
    const user = verifyInitData(
      req.headers["x-telegram-init-data"]
    );

    if (!user) {
      return res.status(401).json({
        error: "Telegram authentication failed."
      });
    }

    let dbUser = getUser(user.id);

    if (!dbUser) {
      upsertUser(user);
      dbUser = getUser(user.id);
    }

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

  } catch (err) {
    console.error("AUTH ERROR:", err);

    return res.status(500).json({
      error: "Authentication server error."
    });
  }
}

// ================= PUBLIC =================

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    app: "SeruBhai"
  });
});

app.get("/api/config", (req, res) => {
  res.json({
    app: "SeruBhai",
    botUsername: BOT_USERNAME,
    minWithdraw: MIN_WITHDRAW,
    taskReward: TASK_REWARD,
    referralReward: REFERRAL_REWARD,
    requiredChannels: REQUIRED_CHANNELS,
    requiredTasks: REQUIRED_TASKS,
    requiredReferrals: REQUIRED_REFERRALS
  });
});

app.use("/api", auth);

// ================= PROFILE =================

app.get("/api/me", (req, res) => {
  const user = getUser(req.user.id);

  res.json({
    user,
    isAdmin: ADMIN_IDS.includes(String(user.id)),
    minWithdraw: MIN_WITHDRAW
  });
});

// ================= DASHBOARD =================

app.get("/api/dashboard", (req, res) => {
  const user = getUser(req.user.id);

  const totalTasks = db.prepare(`
    SELECT COUNT(*) AS total FROM tasks WHERE active=1
  `).get().total;

  const completedTasks = db.prepare(`
    SELECT COUNT(*) AS total
    FROM task_completions WHERE user_id=?
  `).get(req.user.id).total;

  res.json({
    balance: user.balance,
    successfulRefs: user.successful_refs,
    totalTasks,
    completedTasks,
    requiredRefs: REQUIRED_REFERRALS,
    canWithdraw: user.successful_refs >= REQUIRED_REFERRALS
  });
});

// ================= REFERRAL =================

app.get("/api/referral", (req, res) => {
  if (!BOT_USERNAME) {
    return res.status(500).json({
      error: "BOT_USERNAME missing."
    });
  }

  const user = getUser(req.user.id);

  res.json({
    referralLink: `https://t.me/${BOT_USERNAME}?start=ref_${req.user.id}`,
    successfulRefs: user.successful_refs,
    referralReward: REFERRAL_REWARD,
    requiredRefs: REQUIRED_REFERRALS,
    requiredTasks: REQUIRED_TASKS
  });
});

// ================= TASK LIST =================

app.get("/api/tasks", (req, res) => {
  const tasks = db.prepare(`
    SELECT t.*,
      EXISTS(
        SELECT 1 FROM task_completions c
        WHERE c.task_id=t.id AND c.user_id=?
      ) AS done
    FROM tasks t
    WHERE t.active=1
    ORDER BY t.id DESC
  `).all(req.user.id);

  res.json({ tasks });
});

// ================= COMPLETE TASK =================

app.post("/api/tasks/:id/complete", async (req, res) => {
  try {
    const taskId = Number(req.params.id);

    if (!Number.isInteger(taskId) || taskId <= 0) {
      return res.status(400).json({
        error: "Invalid task ID."
      });
    }

    const task = db.prepare(`
      SELECT * FROM tasks WHERE id=? AND active=1
    `).get(taskId);

    if (!task) {
      return res.status(404).json({
        error: "Task not found."
      });
    }

    if (!task.channel || !task.channel.trim()) {
      return res.status(400).json({
        error: "Task channel is missing."
      });
    }

    const already = db.prepare(`
      SELECT id FROM task_completions
      WHERE user_id=? AND task_id=?
    `).get(req.user.id, task.id);

    if (already) {
      return res.status(400).json({
        error: "Task already completed."
      });
    }

    // Corrected Task Channel Membership Check
    const membership = await checkChannelMembership(
      task.channel,
      req.user.id
    );

    if (!membership.ok) {
      if (membership.error) {
        console.error("TASK CHANNEL CHECK FAILED:", {
          taskId: task.id,
          channel: normalizeChannel(task.channel),
          userId: String(req.user.id),
          error: membership.error
        });

        return res.status(503).json({
          error: "Channel membership যাচাই করা যাচ্ছে না। Admin-কে জানান।"
        });
      }

      return res.status(403).json({
        error: "আগে Channel-এ Join করুন।"
      });
    }

    const tx = db.transaction(() => {
      const currentTask = db.prepare(`
        SELECT * FROM tasks WHERE id=? AND active=1
      `).get(task.id);

      if (!currentTask) {
        throw new Error("Task is no longer available.");
      }

      if (
        currentTask.max_users > 0 &&
        currentTask.completed >= currentTask.max_users
      ) {
        throw new Error("Task limit reached.");
      }

      db.prepare(`
        INSERT INTO task_completions (user_id, task_id)
        VALUES (?, ?)
      `).run(req.user.id, task.id);

      db.prepare(`
        UPDATE users SET balance=balance+? WHERE id=?
      `).run(currentTask.reward, req.user.id);

      db.prepare(`
        UPDATE tasks SET completed=completed+1 WHERE id=?
      `).run(task.id);

      const completedCount = db.prepare(`
        SELECT COUNT(*) AS total
        FROM task_completions WHERE user_id=?
      `).get(req.user.id).total;

      let referralCredited = false;
      const referredUser = getUser(req.user.id);

      if (
        completedCount >= REQUIRED_TASKS &&
        referredUser.joined_required === 1 &&
        referredUser.referrer_id &&
        referredUser.referral_rewarded === 0
      ) {
        const referrer = getUser(referredUser.referrer_id);

        if (referrer) {
          db.prepare(`
            UPDATE users
            SET balance=balance+?,
                successful_refs=successful_refs+1
            WHERE id=?
          `).run(REFERRAL_REWARD, referredUser.referrer_id);

          db.prepare(`
            UPDATE users SET referral_rewarded=1 WHERE id=?
          `).run(req.user.id);

          referralCredited = true;
        }
      }

      return {
        reward: currentTask.reward,
        completedCount,
        referralCredited
      };
    });

    const result = tx();

    return res.json({
      ok: true,
      reward: result.reward,
      completedTasks: result.completedCount,
      referralCredited: result.referralCredited,
      message: result.referralCredited
        ? "Task completed! Referral reward credited."
        : "Task verified successfully!"
    });

  } catch (err) {
    console.error("TASK ERROR:", err);

    if (err.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(400).json({
        error: "Task already completed."
      });
    }

    if (err.message === "Task limit reached.") {
      return res.status(400).json({
        error: err.message
      });
    }

    return res.status(500).json({
      error: "Task verification failed."
    });
  }
});

// ================= VIDEOS =================

app.get("/api/videos", (req, res) => {
  const videos = db.prepare(`
    SELECT * FROM videos WHERE active=1 ORDER BY id DESC
  `).all();

  res.json({ videos });
});

// ================= LEADERBOARD =================

app.get("/api/leaderboard", (req, res) => {
  const users = db.prepare(`
    SELECT first_name, username, successful_refs
    FROM users
    WHERE banned=0
    ORDER BY successful_refs DESC
    LIMIT 20
  `).all();

  res.json({ users });
});

// ================= WITHDRAW =================

app.post("/api/withdraw", (req, res) => {
  const amount = Number(req.body.amount);
  const method = String(req.body.method || "").trim();
  const account = String(req.body.account || "").trim();

  const user = getUser(req.user.id);

  if (user.successful_refs < REQUIRED_REFERRALS) {
    return res.status(403).json({
      error: `Withdraw করতে অন্তত ${REQUIRED_REFERRALS}টি Successful Referral লাগবে।`
    });
  }

  if (!Number.isFinite(amount) || amount < MIN_WITHDRAW) {
    return res.status(400).json({
      error: `Minimum withdrawal is ${MIN_WITHDRAW}.`
    });
  }

  if (
    !["bKash", "Nagad"].includes(method) ||
    !account ||
    account.length > 50
  ) {
    return res.status(400).json({
      error: "Invalid withdrawal details."
    });
  }

  try {
    const tx = db.transaction(() => {
      const freshUser = getUser(req.user.id);

      if (freshUser.successful_refs < REQUIRED_REFERRALS) {
        throw new Error("Five successful referrals required.");
      }

      const result = db.prepare(`
        UPDATE users
        SET balance=balance-?
        WHERE id=? AND balance>=?
      `).run(amount, req.user.id, amount);

      if (!result.changes) {
        throw new Error("Insufficient balance.");
      }

      db.prepare(`
        INSERT INTO withdrawals (user_id, amount, method, account)
        VALUES (?, ?, ?, ?)
      `).run(req.user.id, amount, method, account);
    });

    tx();

    return res.json({
      ok: true,
      message: "Withdrawal request submitted."
    });

  } catch (err) {
    return res.status(400).json({
      error: err.message
    });
  }
});

// ================= HISTORY =================

app.get("/api/history", (req, res) => {
  const history = db.prepare(`
    SELECT * FROM withdrawals
    WHERE user_id=?
    ORDER BY id DESC
    LIMIT 50
  `).all(req.user.id);

  res.json({ history });
});

// ================= ADMIN AUTH =================

function adminOnly(req, res, next) {
  if (!ADMIN_IDS.includes(String(req.user.id))) {
    return res.status(403).json({
      error: "Admin access denied."
    });
  }

  next();
}

// ================= ADMIN BALANCE =================

app.post("/api/admin/balance", adminOnly, (req, res) => {
  const userId = String(req.body.userId || "").trim();
  const amount = Number(req.body.amount);
  const action = String(req.body.action || "").trim();
  const reason = String(req.body.reason || "").trim();

  if (!userId || !Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({
      error: "User ID and positive amount required."
    });
  }

  if (!["add", "remove"].includes(action)) {
    return res.status(400).json({
      error: "Invalid balance action."
    });
  }

  if (reason.length > 150) {
    return res.status(400).json({
      error: "Reason is too long."
    });
  }

  try {
    const tx = db.transaction(() => {
      const target = getUser(userId);

      if (!target) {
        throw new Error("User not found.");
      }

      if (action === "add") {
        db.prepare(`
          UPDATE users SET balance=balance+? WHERE id=?
        `).run(amount, userId);

      } else {
        const result = db.prepare(`
          UPDATE users
          SET balance=balance-?
          WHERE id=? AND balance>=?
        `).run(amount, userId, amount);

        if (!result.changes) {
          throw new Error("User has insufficient balance.");
        }
      }

      db.prepare(`
        INSERT INTO balance_logs
        (admin_id, user_id, amount, action, reason)
        VALUES (?, ?, ?, ?, ?)
      `).run(req.user.id, userId, amount, action, reason);
    });

    tx();

    res.json({
      ok: true,
      balance: getUser(userId).balance,
      message: "Balance updated successfully."
    });

  } catch (err) {
    res.status(400).json({
      error: err.message
    });
  }
});

// ================= ADMIN BALANCE HISTORY =================

app.get("/api/admin/balance-history", adminOnly, (req, res) => {
  const logs = db.prepare(`
    SELECT * FROM balance_logs
    ORDER BY id DESC
    LIMIT 100
  `).all();

  res.json({ logs });
});

// ================= ADMIN STATS =================

app.get("/api/admin/stats", adminOnly, (req, res) => {
  const users = db.prepare(`
    SELECT COUNT(*) AS n FROM users
  `).get().n;

  const pending = db.prepare(`
    SELECT COUNT(*) AS n
    FROM withdrawals WHERE status='pending'
  `).get().n;

  res.json({ users, pending });
});

// ================= ADMIN ADD TASK =================

app.post("/api/admin/tasks", adminOnly, (req, res) => {
  const title = String(req.body.title || "").trim();
  const url = String(req.body.url || "").trim();
  const channel = normalizeChannel(req.body.channel);
  const reward = Number(req.body.reward || TASK_REWARD);
  const maxUsers = Number(req.body.maxUsers || 0);

  if (!title || !url || !channel) {
    return res.status(400).json({
      error: "Title, URL and channel are required."
    });
  }

  if (
    !Number.isFinite(reward) ||
    reward <= 0 ||
    !Number.isInteger(maxUsers) ||
    maxUsers < 0
  ) {
    return res.status(400).json({
      error: "Invalid reward or user limit."
    });
  }

  try {
    const parsedUrl = new URL(url);

    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
      return res.status(400).json({
        error: "Only HTTP and HTTPS URLs are allowed."
      });
    }
  } catch {
    return res.status(400).json({
      error: "Invalid task URL."
    });
  }

  const result = db.prepare(`
    INSERT INTO tasks (title, url, channel, reward, max_users)
    VALUES (?, ?, ?, ?, ?)
  `).run(title, url, channel, reward, maxUsers);

  res.json({
    ok: true,
    id: result.lastInsertRowid
  });
});

// ================= ADMIN WITHDRAWALS =================

app.get("/api/admin/withdrawals", adminOnly, (req, res) => {
  const withdrawals = db.prepare(`
    SELECT * FROM withdrawals
    ORDER BY id DESC
    LIMIT 100
  `).all();

  res.json({ withdrawals });
});

app.post("/api/admin/withdrawals/:id/status", adminOnly, (req, res) => {
  const status = String(req.body.status || "");

  if (!["paid", "rejected"].includes(status)) {
    return res.status(400).json({
      error: "Invalid status."
    });
  }

  const withdrawal = db.prepare(`
    SELECT * FROM withdrawals WHERE id=?
  `).get(req.params.id);

  if (!withdrawal || withdrawal.status !== "pending") {
    return res.status(404).json({
      error: "Pending request not found."
    });
  }

  try {
    const tx = db.transaction(() => {
      const result = db.prepare(`
        UPDATE withdrawals
        SET status=?
        WHERE id=? AND status='pending'
      `).run(status, withdrawal.id);

      if (!result.changes) {
        throw new Error("Pending request not found.");
      }

      if (status === "rejected") {
        db.prepare(`
          UPDATE users SET balance=balance+? WHERE id=?
        `).run(withdrawal.amount, withdrawal.user_id);
      }
    });

    tx();

    res.json({ ok: true });

  } catch (err) {
    res.status(400).json({
      error: err.message
    });
  }
});

// ================= ADMIN BAN / UNBAN =================

app.post("/api/admin/users/:id/ban", adminOnly, (req, res) => {
  db.prepare(`
    UPDATE users SET banned=1 WHERE id=?
  `).run(String(req.params.id));

  res.json({ ok: true });
});

app.post("/api/admin/users/:id/unban", adminOnly, (req, res) => {
  db.prepare(`
    UPDATE users SET banned=0 WHERE id=?
  `).run(String(req.params.id));

  res.json({ ok: true });
});

// ================= BOT START =================

bot.command("start", async ctx => {
  try {
    const payload = String(ctx.match || "").trim();

    const referrerId = payload.startsWith("ref_")
      ? payload.slice(4)
      : null;

    upsertUser(ctx.from, referrerId);

    const joined = await checkRequired(ctx.from.id);
    const keyboard = new InlineKeyboard();

    if (!joined) {
      for (const channel of REQUIRED_CHANNELS) {
        const normalized = normalizeChannel(channel);

        if (normalized.startsWith("@")) {
          keyboard.url(
            "Join channel",
            `https://t.me/${normalized.slice(1)}`
          ).row();
        }
      }

      keyboard.text("Check membership", "check_join");

      await ctx.reply(
        "Please join the required channels first.",
        { reply_markup: keyboard }
      );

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

    await ctx.reply(
      "Something went wrong. Please try again later."
    );
  }
});

// ================= CHECK JOIN =================

bot.callbackQuery("check_join", async ctx => {
  try {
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

    if (WEBAPP_URL) {
      keyboard.webApp("Open SeruBhai", WEBAPP_URL);
    }

    await ctx.editMessageText(
      "Membership verified. Open the Mini App.",
      { reply_markup: keyboard }
    );

    await ctx.answerCallbackQuery();

  } catch (err) {
    console.error("CHECK JOIN ERROR:", err);

    await ctx.answerCallbackQuery({
      text: "Membership check failed.",
      show_alert: true
    });
  }
});

// ================= BOT ERROR =================

bot.catch(err => {
  console.error("BOT ERROR:", err);
});

// ================= SERVER START =================

app.listen(PORT, "0.0.0.0", () => {
  console.log(`SeruBhai server running on port ${PORT}`);
});

bot.start().catch(err => {
  console.error("BOT START ERROR:", err);
});
