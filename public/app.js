const tg = window.Telegram?.WebApp;

const statusBox = document.getElementById("status");
const content = document.getElementById("content");

const REQUIRED_REFS = 5;
const REQUIRED_TASKS = 5;
const MIN_WITHDRAW = 400;

let referralLink = "";
let currentMe = null;

const api = async (path, options = {}) => {
  if (!tg?.initData) {
    throw new Error("Please open this Mini App through Telegram.");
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

function button(text, action) {
  return `<button onclick="${action}">${safe(text)}</button>`;
}

function money(value) {
  return Number(value || 0).toFixed(2);
}

async function loadHome() {
  const [me, dashboard, referral] = await Promise.all([
    api("me"),
    api("dashboard"),
    api("referral").catch(() => ({}))
  ]);

  currentMe = me;
  const user = me.user || {};

  const successfulRefs = Number(
    referral.successfulRefs ?? user.successful_refs ?? 0
  );

  const requiredRefs = Number(
    referral.requiredRefs ?? dashboard.requiredRefs ?? REQUIRED_REFS
  );

  const requiredTasks = Number(
    referral.requiredTasks ?? REQUIRED_TASKS
  );

  const canWithdraw = successfulRefs >= requiredRefs;

  content.innerHTML = `
    <div class="card">
      <h3>Welcome, ${safe(user.first_name || "User")}!</h3>
      <h2>Balance: ৳${money(user.balance)}</h2>
      <p>Successful Referrals: ${successfulRefs}/${requiredRefs}</p>
      <p>Total Tasks: ${Number(dashboard.totalTasks || 0)}</p>
      <p>Completed Tasks: ${Number(dashboard.completedTasks || 0)}</p>
    </div>

    <div class="card">
      <h3>Referral Progress</h3>
      <p>Successful referrals: ${successfulRefs} / ${requiredRefs}</p>
      <p>To qualify, each referred user must join both required channels and complete ${requiredTasks} separate Mini App tasks.</p>
      <p>${canWithdraw
        ? "You have reached the referral requirement."
        : `You need ${requiredRefs - successfulRefs} more successful referrals before withdrawing.`
      }</p>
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
    </div>

    ${me.isAdmin ? `
      <div class="card">
        <h3>Admin Panel</h3>
        ${button("Admin Statistics", "loadAdmin()")}
        ${button("Pending Withdrawals", "loadAdminWithdrawals()")}
        ${button("Manage User Balance", "showBalanceAdmin()")}
      </div>
    ` : ""}
  `;

  const config = await api("config").catch(() => ({}));
  const username = config.botUsername || "";

  referralLink = username
    ? `https://t.me/${username}?start=ref_${user.id}`
    : "Bot username is not configured";

  const linkElement = document.getElementById("refLink");
  if (linkElement) linkElement.textContent = referralLink;
}

async function copyReferral() {
  if (!referralLink) return;

  try {
    await navigator.clipboard.writeText(referralLink);
    alert("Referral link copied.");
  } catch {
    alert(referralLink);
  }
}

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
                      <button onclick="openTask('${encodeURIComponent(task.url || "")}')">
                        Open Task
                      </button>
                      <button onclick="completeTask(${Number(task.id)})">
                        Claim Task
                      </button>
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

    alert(result.message || `Task completed. Reward: ${result.reward}`);

    await loadHome();
    await loadTasks();
  } catch (error) {
    alert(error.message);
  }
}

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
                <button onclick="openTask('${encodeURIComponent(video.url || "")}')">
                  Watch Video
                </button>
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

async function loadLeaderboard() {
  try {
    const result = await api("leaderboard");

    content.innerHTML = `
      <div class="card">
        <h3>Leaderboard</h3>
        ${
          result.users?.map((user, index) => `
            <p>${index + 1}. ${safe(user.first_name || user.username || "User")}
            — ${Number(user.successful_refs || 0)} referrals</p>
          `).join("") || "No users yet."
        }
        ${button("Back", "loadHome()")}
      </div>
    `;
  } catch (error) {
    alert(error.message);
  }
}

async function showWithdraw() {
  try {
    const [me, referral] = await Promise.all([
      api("me"),
      api("referral").catch(() => ({}))
    ]);

    const successfulRefs = Number(
      referral.successfulRefs ?? me.user?.successful_refs ?? 0
    );

    const requiredRefs = Number(
      referral.requiredRefs ?? REQUIRED_REFS
    );

    const unlocked = successfulRefs >= requiredRefs;

    content.innerHTML = `
      <div class="card">
        <h3>Withdraw Request</h3>
        <p>Minimum Withdrawal: ৳${MIN_WITHDRAW}</p>
        <p>Successful Referrals: ${successfulRefs}/${requiredRefs}</p>

        ${
          unlocked
            ? `
              <p>Withdrawal requirement completed.</p>
              <input id="amount" type="number" min="${MIN_WITHDRAW}" placeholder="Amount">
              <select id="method">
                <option value="bKash">bKash</option>
                <option value="Nagad">Nagad</option>
              </select>
              <input id="account" type="text" placeholder="Account number">
              ${button("Submit Request", "submitWithdraw()")}
            `
            : `
              <p>Withdrawal is locked. You need ${requiredRefs - successfulRefs} more successful referrals.</p>
              <p>Each referred user must join both required channels and complete 5 separate Mini App tasks.</p>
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
    alert(`Minimum withdrawal is ৳${MIN_WITHDRAW}. Enter your amount and account details.`);
    return;
  }

  try {
    const result = await api("withdraw", {
      method: "POST",
      body: JSON.stringify({ amount, method, account })
    });

    alert(result.message || "Withdrawal request submitted.");
    await loadHome();
  } catch (error) {
    alert(error.message);
  }
}

async function loadHistory() {
  try {
    const result = await api("history");

    content.innerHTML = `
      <div class="card">
        <h3>Withdrawal History</h3>
        ${
          result.history?.map(item => `
            <p>৳${money(item.amount)} — ${safe(item.method)} — ${safe(item.status)}</p>
          `).join("") || "<p>No withdrawal history.</p>"
        }
        ${button("Back", "loadHome()")}
      </div>
    `;
  } catch (error) {
    alert(error.message);
  }
}

async function loadAdmin() {
  try {
    const result = await api("admin/stats");

    content.innerHTML = `
      <div class="card">
        <h3>Admin Statistics</h3>
        <p>Total Users: ${Number(result.users || 0)}</p>
        <p>Pending Withdrawals: ${Number(result.pending || 0)}</p>
        ${button("Pending Withdrawals", "loadAdminWithdrawals()")}
        ${button("Manage User Balance", "showBalanceAdmin()")}
        ${button("Back", "loadHome()")}
      </div>
    `;
  } catch (error) {
    alert(error.message);
  }
}

async function loadAdminWithdrawals() {
  try {
    const result = await api("admin/withdrawals");

    content.innerHTML = `
      <div class="card">
        <h3>Withdrawal Requests</h3>
        ${
          result.withdrawals?.map(item => `
            <div class="card">
              <p>User: ${safe(item.user_id)}</p>
              <p>Amount: ৳${money(item.amount)}</p>
              <p>Method: ${safe(item.method)}</p>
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
          `).join("") || "<p>No withdrawal requests.</p>"
        }
        ${button("Back", "loadHome()")}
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

async function showBalanceAdmin() {
  content.innerHTML = `
    <div class="card">
      <h3>Manage User Balance</h3>

      <label>User Telegram ID</label>
      <input id="balanceUserId" type="number" placeholder="Enter user ID">

      <label>Amount</label>
      <input id="balanceAmount" type="number" min="0.01" step="0.01" placeholder="Enter amount">

      <label>Action</label>
      <select id="balanceAction">
        <option value="add">Add Balance</option>
        <option value="remove">Remove Balance</option>
      </select>

      <label>Reason</label>
      <input id="balanceReason" type="text" placeholder="Reason for adjustment">

      ${button("Submit Balance Change", "changeUserBalance()")}
      ${button("Refresh Balance History", "loadBalanceHistory()")}

      <div id="balanceHistory"></div>

      ${button("Back", "loadHome()")}
    </div>
  `;

  await loadBalanceHistory();
}

async function changeUserBalance() {
  const userId = document.getElementById("balanceUserId")?.value.trim();
  const amount = Number(document.getElementById("balanceAmount")?.value);
  const action = document.getElementById("balanceAction")?.value;
  const reason = document.getElementById("balanceReason")?.value.trim();

  if (!userId || !amount || amount <= 0) {
    alert("Enter a valid user ID and amount.");
    return;
  }

  if (!reason) {
    alert("Please enter a reason.");
    return;
  }

  if (!confirm(`Confirm ${action} ৳${amount} for user ${userId}?`)) {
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
    document.getElementById("balanceAmount").value = "";
    document.getElementById("balanceReason").value = "";

    await loadBalanceHistory();
  } catch (error) {
    alert(error.message);
  }
}

async function loadBalanceHistory() {
  const historyBox = document.getElementById("balanceHistory");
  if (!historyBox) return;

  historyBox.innerHTML = "<p>Loading balance history...</p>";

  try {
    const result = await api("admin/balance-history");

    historyBox.innerHTML = `
      <h4>Balance Change History</h4>
      ${
        result.logs?.length
          ? result.logs.map(log => `
            <div class="card">
              <p>Admin ID: ${safe(log.admin_id)}</p>
              <p>User ID: ${safe(log.user_id)}</p>
              <p>Action: ${safe(log.action)}</p>
              <p>Amount: ৳${money(log.amount)}</p>
              <p>Reason: ${safe(log.reason)}</p>
              <p>Date: ${safe(log.created_at)}</p>
            </div>
          `).join("")
          : "<p>No balance changes yet.</p>"
      }
    `;
  } catch (error) {
    historyBox.textContent = error.message;
  }
}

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
