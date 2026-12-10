const tg = window.Telegram?.WebApp;
const statusBox = document.getElementById("status");
const content = document.getElementById("content");

const MIN_WITHDRAW = 400;
const REQUIRED_REFS = 5;

let referralLink = "";

const api = async (path, options = {}) => {
  if (!tg?.initData) {
    throw new Error("Open Mini App through Telegram.");
  }

  const response = await fetch(`/api/${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "x-telegram-init-data": tg.initData,
      ...(options.headers || {})
    }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Request failed.");
  }

  return data;
};

function safe(value) {
  const div = document.createElement("div");
  div.textContent = String(value ?? "");
  return div.innerHTML;
}

function money(value) {
  return Number(value || 0).toFixed(2);
}

function button(text, action) {
  return `<button onclick="${action}">${safe(text)}</button>`;
}

// ================= HOME =================

async function loadHome() {
  try {
    const [me, dashboard] = await Promise.all([
      api("me"),
      api("dashboard")
    ]);

    const user = me.user;
    const refs = Number(user.successful_refs || 0);

    content.innerHTML = `
      <div class="card">
        <h3>Welcome, ${safe(user.first_name || "User")}!</h3>
        <h2>Balance: ৳${money(user.balance)}</h2>
        <p>Successful Referrals: ${refs}/${REQUIRED_REFS}</p>
        <p>Total Tasks: ${dashboard.totalTasks}</p>
        <p>Completed Tasks: ${dashboard.completedTasks}</p>
      </div>

      <div class="card">
        <h3>Menu</h3>
        ${button("Tasks", "loadTasks()")}
        ${button("Videos", "loadVideos()")}
        ${button("Leaderboard", "loadLeaderboard()")}
        ${button("Withdraw", "showWithdraw()")}
        ${button("Withdrawal History", "loadHistory()")}
        ${button("Refresh", "loadHome()")}
      </div>

      <div class="card">
        <h3>Referral</h3>
        <p>Your ID: ${safe(user.id)}</p>
        <p>Referral Link:</p>
        <p id="refLink">Loading...</p>
        ${button("Copy Referral Link", "copyReferral()")}
        <p>একজন নতুন সদস্যকে দুইটি চ্যানেলে Join করে ৫টি Mini App Task সম্পন্ন করতে হবে।</p>
      </div>

      ${me.isAdmin ? `
        <div class="card">
          <h3>Admin Panel</h3>
          ${button("Admin Statistics", "loadAdmin()")}
          ${button("Pending Withdrawals", "loadAdminWithdrawals()")}
          ${button("Manage User Balance", "showBalanceAdmin()")}
          ${button("Balance History", "loadBalanceHistoryPage()")}
        </div>
      ` : ""}
    `;

    const config = await api("config").catch(() => ({}));
    const username = config.botUsername || "";

    referralLink = username
      ? `https://t.me/${username}?start=ref_${user.id}`
      : "Bot username not configured";

    const link = document.getElementById("refLink");

    if (link) {
      link.textContent = referralLink;
    }
  } catch (error) {
    alert(error.message);
  }
}

async function copyReferral() {
  try {
    await navigator.clipboard.writeText(referralLink);
    alert("Referral link copied.");
  } catch {
    alert(referralLink);
  }
}

// ================= TASKS =================

async function loadTasks() {
  try {
    const result = await api("tasks");

    content.innerHTML = `
      <div class="card">
        <h3>Available Tasks</h3>
        ${
          result.tasks?.length
            ? result.tasks.map(task => `
              <div class="card">
                <h4>${safe(task.title)}</h4>
                <p>Reward: ৳${money(task.reward)}</p>
                ${
                  task.done
                    ? "<p>Completed</p>"
                    : `
                      <button onclick="openTask('${encodeURIComponent(task.url)}')">Open Task</button>
                      <button onclick="completeTask(${Number(task.id)})">Claim Task</button>
                    `
                }
              </div>
            `).join("")
            : "<p>No tasks available.</p>"
        }
        ${button("Back", "loadHome()")}
      </div>
    `;
  } catch (error) {
    alert(error.message);
  }
}

function openTask(url) {
  const link = decodeURIComponent(url);

  if (tg?.openLink) {
    tg.openLink(link);
  } else {
    window.open(link, "_blank");
  }
}

async function completeTask(id) {
  if (!confirm("Have you completed this task?")) return;

  try {
    const result = await api(`tasks/${id}/complete`, {
      method: "POST",
      body: JSON.stringify({})
    });

    alert(result.message || "Task completed.");
    await loadHome();
  } catch (error) {
    alert(error.message);
  }
}

// ================= VIDEOS =================

async function loadVideos() {
  try {
    const result = await api("videos");

    content.innerHTML = `
      <div class="card">
        <h3>Videos</h3>
        ${
          result.videos?.length
            ? result.videos.map(video => `
              <div class="card">
                <h4>${safe(video.title)}</h4>
                <button onclick="openTask('${encodeURIComponent(video.url)}')">Watch Video</button>
              </div>
            `).join("")
            : "<p>No videos available.</p>"
        }
        ${button("Back", "loadHome()")}
      </div>
    `;
  } catch (error) {
    alert(error.message);
  }
}

// ================= LEADERBOARD =================

async function loadLeaderboard() {
  try {
    const result = await api("leaderboard");

    content.innerHTML = `
      <div class="card">
        <h3>Leaderboard</h3>
        ${
          result.users?.length
            ? result.users.map((user, index) => `
              <p>
                ${index + 1}.
                ${safe(user.first_name || user.username || "User")}
                — ${Number(user.successful_refs || 0)} referrals
              </p>
            `).join("")
            : "<p>No users yet.</p>"
        }
        ${button("Back", "loadHome()")}
      </div>
    `;
  } catch (error) {
    alert(error.message);
  }
}

// ================= WITHDRAW =================

async function showWithdraw() {
  try {
    const [me, referral] = await Promise.all([
      api("me"),
      api("referral")
    ]);

    const refs = Number(
      referral.successfulRefs ?? me.user.successful_refs ?? 0
    );

    const allowed = refs >= REQUIRED_REFS;

    content.innerHTML = `
      <div class="card">
        <h3>Withdraw Request</h3>
        <p>Minimum: ৳${MIN_WITHDRAW}</p>
        <p>Successful Referrals: ${refs}/${REQUIRED_REFS}</p>

        ${
          allowed ? `
            <input id="amount" type="number" min="400" placeholder="Amount">

            <select id="method">
              <option value="bKash">bKash</option>
              <option value="Nagad">Nagad</option>
            </select>

            <input id="account" placeholder="Account number">

            ${button("Submit Request", "submitWithdraw()")}
          ` : `
            <p>
              Withdrawal locked.
              আরও ${REQUIRED_REFS - refs}টি successful referral প্রয়োজন।
            </p>
          `
        }

        ${button("Back", "loadHome()")}
      </div>
    `;
  } catch (error) {
    alert(error.message);
  }
}

async function submitWithdraw() {
  const amount = Number(document.getElementById("amount")?.value);
  const method = document.getElementById("method")?.value;
  const account = document.getElementById("account")?.value.trim();

  if (!amount || amount < MIN_WITHDRAW || !account) {
    alert("Minimum withdrawal ৳400. Enter valid details.");
    return;
  }

  try {
    const result = await api("withdraw", {
      method: "POST",
      body: JSON.stringify({ amount, method, account })
    });

    alert(result.message || "Request submitted.");
    await loadHome();
  } catch (error) {
    alert(error.message);
  }
}

// ================= WITHDRAWAL HISTORY =================

async function loadHistory() {
  try {
    const result = await api("history");

    content.innerHTML = `
      <div class="card">
        <h3>Withdrawal History</h3>
        ${
          result.history?.length
            ? result.history.map(item => `
              <p>
                ৳${money(item.amount)}
                — ${safe(item.method)}
                — ${safe(item.status)}
              </p>
            `).join("")
            : "<p>No history.</p>"
        }
        ${button("Back", "loadHome()")}
      </div>
    `;
  } catch (error) {
    alert(error.message);
  }
}

// ================= ADMIN STATISTICS =================

async function loadAdmin() {
  try {
    const result = await api("admin/stats");

    content.innerHTML = `
      <div class="card">
        <h3>Admin Statistics</h3>
        <p>Total Users: ${safe(result.users)}</p>
        <p>Pending Withdrawals: ${safe(result.pending)}</p>

        ${button("Manage User Balance", "showBalanceAdmin()")}
        ${button("Balance History", "loadBalanceHistoryPage()")}
        ${button("Pending Withdrawals", "loadAdminWithdrawals()")}
        ${button("Back", "loadHome()")}
      </div>
    `;
  } catch (error) {
    alert(error.message);
  }
}

// ================= MANAGE USER BALANCE =================

function showBalanceAdmin() {
  content.innerHTML = `
    <div class="card">
      <h3>Manage User Balance</h3>

      <label>User Telegram ID</label>
      <input
        id="balanceUserId"
        type="number"
        placeholder="Enter Telegram User ID"
      >

      <label>Amount</label>
      <input
        id="balanceAmount"
        type="number"
        min="0.01"
        step="0.01"
        placeholder="Enter Amount"
      >

      <label>Action</label>
      <select id="balanceAction">
        <option value="add">Add Balance (+)</option>
        <option value="remove">Remove Balance (-)</option>
      </select>

      <label>Reason</label>
      <input
        id="balanceReason"
        type="text"
        placeholder="Reason"
      >

      ${button("Confirm Balance Change", "changeUserBalance()")}
      ${button("View Balance History", "loadBalanceHistoryPage()")}
      ${button("Back to Admin", "loadAdmin()")}
    </div>
  `;
}

async function changeUserBalance() {
  const userId = document.getElementById("balanceUserId")?.value.trim();
  const amount = Number(document.getElementById("balanceAmount")?.value);
  const action = document.getElementById("balanceAction")?.value;
  const reason = document.getElementById("balanceReason")?.value.trim();

  if (!userId || !Number.isFinite(amount) || amount <= 0 || !reason) {
    alert("Enter User ID, valid amount and reason.");
    return;
  }

  if (!["add", "remove"].includes(action)) {
    alert("Invalid balance action.");
    return;
  }

  if (!confirm(`${action} ৳${amount} for user ${userId}?`)) {
    return;
  }

  try {
    const result = await api("admin/balance", {
      method: "POST",
      body: JSON.stringify({
        userId,
        amount,
        action,
        reason
      })
    });

    alert(result.message || "Balance updated.");
    showBalanceAdmin();
  } catch (error) {
    alert(error.message);
  }
}

// ================= BALANCE HISTORY =================

async function loadBalanceHistoryPage() {
  content.innerHTML = `
    <div class="card">
      <h3>Balance History</h3>
      <div id="balanceHistory">Loading...</div>

      ${button("Refresh", "loadBalanceHistoryPage()")}
      ${button("Back to Admin", "loadAdmin()")}
    </div>
  `;

  const box = document.getElementById("balanceHistory");

  try {
    const result = await api("admin/balance-history");

    box.innerHTML = result.logs?.length
      ? result.logs.map(log => `
          <div class="card">
            <p>Admin: ${safe(log.admin_id)}</p>
            <p>User: ${safe(log.user_id)}</p>
            <p>Action: ${safe(log.action)}</p>
            <p>Amount: ৳${money(log.amount)}</p>
            <p>Reason: ${safe(log.reason)}</p>
            <p>Date: ${safe(log.created_at)}</p>
          </div>
        `).join("")
      : "<p>No balance history.</p>";
  } catch (error) {
    box.textContent = error.message;
  }
}

// ================= ADMIN WITHDRAWALS =================

async function loadAdminWithdrawals() {
  try {
    const result = await api("admin/withdrawals");

    content.innerHTML = `
      <div class="card">
        <h3>Withdrawal Requests</h3>

        ${
          result.withdrawals?.length
            ? result.withdrawals.map(item => `
              <div class="card">
                <p>User: ${safe(item.user_id)}</p>
                <p>Amount: ৳${money(item.amount)}</p>
                <p>Method: ${safe(item.method)}</p>
                <p>Account: ${safe(item.account)}</p>
                <p>Status: ${safe(item.status)}</p>

                ${
                  item.status === "pending" ? `
                    <button onclick="updateWithdrawal(${Number(item.id)}, 'paid')">
                      Mark Paid
                    </button>

                    <button onclick="updateWithdrawal(${Number(item.id)}, 'rejected')">
                      Reject
                    </button>
                  ` : ""
                }
              </div>
            `).join("")
            : "<p>No withdrawals.</p>"
        }

        ${button("Back", "loadAdmin()")}
      </div>
    `;
  } catch (error) {
    alert(error.message);
  }
}

async function updateWithdrawal(id, status) {
  try {
    await api(`admin/withdrawals/${id}/status`, {
      method: "POST",
      body: JSON.stringify({ status })
    });

    alert("Withdrawal status updated.");
    await loadAdminWithdrawals();
  } catch (error) {
    alert(error.message);
  }
}

// ================= START =================

async function init() {
  if (tg) {
    tg.ready();
    tg.expand();
  }

  try {
    statusBox.textContent = "Loading SeruBhai...";
    await loadHome();
    statusBox.textContent = "Connected successfully.";
  } catch (error) {
    statusBox.textContent = "Unable to Load";

    content.innerHTML = `
      <div class="card">
        <h3>Unable to Load</h3>
        <p>${safe(error.message)}</p>
        ${button("Try Again", "init()")}
      </div>
    `;
  }
}

init();
