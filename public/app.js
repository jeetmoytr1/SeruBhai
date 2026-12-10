const tg = window.Telegram?.WebApp;

const statusBox = document.getElementById("status");
const content = document.getElementById("content");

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

async function loadHome() {
  const [me, dashboard] = await Promise.all([
    api("me"),
    api("dashboard")
  ]);

  const user = me.user;

  content.innerHTML = `
    <div class="card">
      <h3>Welcome, ${safe(user.first_name || "User")}!</h3>
      <h2>Balance: ${Number(user.balance).toFixed(2)}</h2>
      <p>Successful Referrals: ${user.successful_refs}</p>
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
      <p>Referral Reward: ${me.minWithdraw ? "See bot settings" : "Available"}</p>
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
      </div>
    ` : ""}
  `;

  const username = await getBotUsername();
  const link = username
    ? `https://t.me/${username}?start=ref_${user.id}`
    : `Bot username is not configured`;

  document.getElementById("refLink").textContent = link;
  window.referralLink = link;
}

async function getBotUsername() {
  try {
    const config = await api("config");
    return config.botUsername || "";
  } catch {
    return "";
  }
}

async function copyReferral() {
  if (!window.referralLink) return;
  try {
    await navigator.clipboard.writeText(window.referralLink);
    alert("Referral link copied.");
  } catch {
    alert(window.referralLink);
  }
}

async function loadTasks() {
  const result = await api("tasks");

  content.innerHTML = `
    <div class="card">
      <h3>Available Tasks</h3>
      ${result.tasks.length ? result.tasks.map(task => `
        <div class="card">
          <h4>${safe(task.title)}</h4>
          <p>Reward: ${task.reward}</p>
          ${
            task.done
              ? "<p>Completed</p>"
              : `
                <button onclick="openTask('${encodeURIComponent(task.url)}')">
                  Open Task
                </button>
                <button onclick="completeTask(${task.id})">
                  Claim Task
                </button>
              `
          }
        </div>
      `).join("") : "<p>No tasks available.</p>"}
      ${button("Back", "loadHome()")}
    </div>
  `;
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

    alert(`Task completed. Reward: ${result.reward}`);
    await loadTasks();
  } catch (error) {
    alert(error.message);
  }
}

async function loadVideos() {
  const result = await api("videos");

  content.innerHTML = `
    <div class="card">
      <h3>Videos</h3>
      ${
        result.videos.length
          ? result.videos.map(video => `
            <div class="card">
              <h4>${safe(video.title)}</h4>
              <button onclick="openTask('${encodeURIComponent(video.url)}')">
                Watch Video
              </button>
            </div>
          `).join("")
          : "<p>No videos available.</p>"
      }
      ${button("Back", "loadHome()")}
    </div>
  `;
}

async function loadLeaderboard() {
  const result = await api("leaderboard");

  content.innerHTML = `
    <div class="card">
      <h3>Leaderboard</h3>
      ${
        result.users.map((user, index) => `
          <p>${index + 1}. ${safe(user.first_name || user.username || "User")}
          — ${user.successful_refs} referrals</p>
        `).join("") || "No users yet."
      }
      ${button("Back", "loadHome()")}
    </div>
  `;
}

function showWithdraw() {
  content.innerHTML = `
    <div class="card">
      <h3>Withdraw Request</h3>
      <input id="amount" type="number" placeholder="Amount">
      <select id="method">
        <option value="bKash">bKash</option>
        <option value="Nagad">Nagad</option>
      </select>
      <input id="account" type="text" placeholder="Account number">
      ${button("Submit Request", "submitWithdraw()")}
      ${button("Back", "loadHome()")}
    </div>
  `;
}

async function submitWithdraw() {
  const amount = Number(document.getElementById("amount").value);
  const method = document.getElementById("method").value;
  const account = document.getElementById("account").value.trim();

  if (!amount || !account) {
    alert("Enter amount and account details.");
    return;
  }

  try {
    const result = await api("withdraw", {
      method: "POST",
      body: JSON.stringify({ amount, method, account })
    });

    alert(result.message);
    await loadHome();
  } catch (error) {
    alert(error.message);
  }
}

async function loadHistory() {
  const result = await api("history");

  content.innerHTML = `
    <div class="card">
      <h3>Withdrawal History</h3>
      ${
        result.history.map(item => `
          <p>${item.amount} — ${safe(item.method)} — ${safe(item.status)}</p>
        `).join("") || "<p>No withdrawal history.</p>"
      }
      ${button("Back", "loadHome()")}
    </div>
  `;
}

async function loadAdmin() {
  const result = await api("admin/stats");

  content.innerHTML = `
    <div class="card">
      <h3>Admin Statistics</h3>
      <p>Total Users: ${result.users}</p>
      <p>Pending Withdrawals: ${result.pending}</p>
      ${button("Back", "loadHome()")}
    </div>
  `;
}

async function loadAdminWithdrawals() {
  const result = await api("admin/withdrawals");

  content.innerHTML = `
    <div class="card">
      <h3>Withdrawal Requests</h3>
      ${
        result.withdrawals.map(item => `
          <div class="card">
            <p>User: ${safe(item.user_id)}</p>
            <p>Amount: ${item.amount}</p>
            <p>Method: ${safe(item.method)}</p>
            <p>Status: ${safe(item.status)}</p>
            ${
              item.status === "pending" ? `
                <button onclick="updateWithdrawal(${item.id}, 'paid')">
                  Mark Paid
                </button>
                <button onclick="updateWithdrawal(${item.id}, 'rejected')">
                  Reject
                </button>
              ` : ""
            }
          </div>
        `).join("") || "No withdrawal requests."
      }
      ${button("Back", "loadHome()")}
    </div>
  `;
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
        <h3>⚠️ Unable to Load</h3>
        <p>${safe(error.message)}</p>
        ${button("Try Again", "init()")}
      </div>
    `;
  }
}

init();
