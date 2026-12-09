const app = document.getElementById("app");
const tg = window.Telegram?.WebApp;

tg?.ready();
tg?.expand();

const headers = {
  "Content-Type": "application/json",
  "X-Telegram-Init-Data": tg?.initData || ""
};

let currentUser = null;

async function api(path, options = {}) {
  const response = await fetch("/api" + path, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Something went wrong");
  }

  return data;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function money(value) {
  return Number(value || 0).toFixed(2);
}

function showMessage(message) {
  alert(message);
}

function showError(error) {
  app.innerHTML = `
    <h2>SeruBhai</h2>
    <p>${escapeHTML(error.message)}</p>
    <button onclick="loadDashboard()">Try Again</button>
  `;
}

async function loadDashboard() {
  app.innerHTML = "<h2>Loading SeruBhai...</h2>";

  try {
    currentUser = await api("/me");

    app.innerHTML = `
      <h1>SERUBHAI</h1>
      <p>Welcome, ${escapeHTML(currentUser.firstName || currentUser.first_name || "User")}</p>

      <div class="welcome">
        <h2>৳${money(currentUser.balance)}</h2>
        <p>Your Available Balance</p>
      </div>

      <div class="menu">
        <button onclick="showTasks()">Tasks</button>
        <button onclick="showWallet()">Wallet</button>
        <button onclick="showReferral()">Referral</button>
        <button onclick="showLeaderboard()">Leaderboard</button>
        <button onclick="showVideos()">Videos</button>
        ${currentUser.isAdmin ? `<button onclick="showAdmin()">Admin Panel</button>` : ""}
      </div>

      <div id="content">
        <h2>Welcome to SeruBhai!</h2>
        <p>Choose a section above.</p>
      </div>
    `;
  } catch (error) {
    showError(error);
  }
}

// ---------------- USER TASKS ----------------

async function showTasks() {
  const content = document.getElementById("content");
  content.innerHTML = "<p>Loading tasks...</p>";

  try {
    const tasks = await api("/tasks");

    content.innerHTML = `
      <h2>Available Tasks</h2>
      ${tasks.map(task => `
        <div class="task-card">
          <h3>${escapeHTML(task.title)}</h3>
          <p>Reward: ৳${money(task.reward)}</p>
          <p>${task.done ? "Completed" : "Not completed"}</p>

          ${task.done ? "" : `
            <a href="${escapeHTML(task.url)}" target="_blank" rel="noopener">
              <button>Join Channel</button>
            </a>
            <button onclick="verifyTask(${Number(task.id)})">
              Verify Task
            </button>
          `}
        </div>
      `).join("") || "<p>No tasks available.</p>"}
    `;
  } catch (error) {
    content.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

async function verifyTask(id) {
  try {
    await api(`/tasks/${Number(id)}/verify`, { method: "POST" });
    showMessage("Task verification completed.");
    await loadDashboard();
    await showTasks();
  } catch (error) {
    showMessage(error.message);
  }
}

// ---------------- WALLET ----------------

async function showWallet() {
  const content = document.getElementById("content");
  content.innerHTML = "<p>Loading wallet...</p>";

  try {
    const user = await api("/me");
    const history = await api("/history");

    content.innerHTML = `
      <h2>Wallet</h2>
      <h3>Balance: ৳${money(user.balance)}</h3>

      <p>Minimum withdrawal: ৳110</p>
      <p>Minimum successful referrals: 5</p>

      <input id="amount" type="number" min="110" placeholder="Amount">
      <select id="method">
        <option value="bKash">bKash</option>
        <option value="Nagad">Nagad</option>
      </select>
      <input id="account" type="text" placeholder="Payment account number">

      <button onclick="withdrawMoney()">Request Withdrawal</button>

      <h3>Withdrawal History</h3>
      ${history.map(item => `
        <p>৳${money(item.amount)} - ${escapeHTML(item.status)}</p>
      `).join("") || "<p>No withdrawal history.</p>"}
    `;
  } catch (error) {
    content.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

async function withdrawMoney() {
  try {
    const amount = document.getElementById("amount").value;
    const method = document.getElementById("method").value;
    const account = document.getElementById("account").value.trim();

    if (!amount || Number(amount) < 110) {
      return showMessage("Minimum withdrawal is ৳110.");
    }

    if (!account) {
      return showMessage("Please enter your payment account number.");
    }

    await api("/withdraw", {
      method: "POST",
      body: JSON.stringify({ amount, method, account })
    });

    showMessage("Request submitted for admin review.");
    await loadDashboard();
    await showWallet();
  } catch (error) {
    showMessage(error.message);
  }
}

// ---------------- REFERRAL ----------------

async function showReferral() {
  const content = document.getElementById("content");

  try {
    const user = await api("/me");

    content.innerHTML = `
      <h2>Invite Friends</h2>
      <p>Successful Referrals: ${Number(user.successfulRefs || 0)}</p>
      <p>Referral Reward: ৳10</p>

      <input id="refLink" value="${escapeHTML(user.referralLink || "")}" readonly>

      <button onclick="copyReferral()">Copy Referral Link</button>
    `;
  } catch (error) {
    content.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

async function copyReferral() {
  const link = document.getElementById("refLink").value;

  try {
    await navigator.clipboard.writeText(link);
    showMessage("Referral link copied!");
  } catch {
    showMessage("Could not copy the link. Please copy it manually.");
  }
}

// ---------------- LEADERBOARD ----------------

async function showLeaderboard() {
  const content = document.getElementById("content");
  content.innerHTML = "<p>Loading leaderboard...</p>";

  try {
    const users = await api("/leaderboard");

    content.innerHTML = `
      <h2>Top 10 Referrers</h2>
      ${users.map((user, index) => `
        <p>
          ${index + 1}. ${escapeHTML(user.first_name || "User")}
          - ${Number(user.successful_refs || 0)} referrals
        </p>
      `).join("") || "<p>No users yet.</p>"}
    `;
  } catch (error) {
    content.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

// ---------------- VIDEOS ----------------

async function showVideos() {
  const content = document.getElementById("content");
  content.innerHTML = "<p>Loading videos...</p>";

  try {
    const videos = await api("/videos");

    content.innerHTML = `
      <h2>Videos</h2>
      ${videos.map(video => `
        <div class="task-card">
          <h3>${escapeHTML(video.title)}</h3>
          <a href="${escapeHTML(video.url)}" target="_blank" rel="noopener">
            Watch Video
          </a>
        </div>
      `).join("") || "<p>No videos available.</p>"}
    `;
  } catch (error) {
    content.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

// ================= ADMIN PANEL =================

async function showAdmin() {
  const content = document.getElementById("content");
  content.innerHTML = "<h2>Loading Admin Panel...</h2>";

  try {
    const summary = await api("/admin/summary");

    content.innerHTML = `
      <h2>Admin Panel</h2>

      <div class="task-card">
        <h3>Dashboard Summary</h3>
        <p>Total Users: ${Number(summary.totalUsers || summary.users || 0)}</p>
        <p>Total Tasks: ${Number(summary.totalTasks || summary.tasks || 0)}</p>
        <p>Pending Withdrawals: ${Number(summary.pendingWithdrawals || 0)}</p>
      </div>

      <div class="menu">
        <button onclick="adminUsers()">Users</button>
        <button onclick="adminWithdrawals()">Withdrawals</button>
        <button onclick="adminTasks()">Manage Tasks</button>
        <button onclick="adminVideos()">Manage Videos</button>
        ${currentUser?.isMainAdmin ? `<button onclick="adminAdmins()">Manage Admins</button>` : ""}
      </div>

      <div id="adminContent">
        <p>Select an admin section.</p>
      </div>
    `;
  } catch (error) {
    content.innerHTML = `<h2>Admin Panel</h2><p>${escapeHTML(error.message)}</p>`;
  }
}

// ---------------- ADMIN: USERS ----------------

async function adminUsers() {
  const box = document.getElementById("adminContent");
  box.innerHTML = "<p>Loading users...</p>";

  try {
    const users = await api("/admin/users");

    box.innerHTML = `
      <h3>User Management</h3>

      ${users.map(user => {
        const id = Number(user.id || user.user_id);
        const banned = Boolean(user.is_banned || user.banned);

        return `
          <div class="task-card">
            <p><b>${escapeHTML(user.first_name || user.firstName || "User")}</b></p>
            <p>User ID: ${id}</p>
            <p>Balance: ৳${money(user.balance)}</p>
            <p>Status: ${banned ? "Banned" : "Active"}</p>

            <input id="balance-${id}" type="number" min="0" placeholder="Amount">

            <button onclick="adminChangeBalance(${id}, 'add')">
              Add Balance
            </button>

            <button onclick="adminChangeBalance(${id}, 'remove')">
              Remove Balance
            </button>

            <button onclick="adminBanUser(${id}, ${!banned})">
              ${banned ? "Unban User" : "Ban User"}
            </button>
          </div>
        `;
      }).join("") || "<p>No users found.</p>"}
    `;
  } catch (error) {
    box.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

async function adminChangeBalance(userId, action) {
  try {
    const amount = document.getElementById(`balance-${userId}`).value;

    if (!amount || Number(amount) <= 0) {
      return showMessage("Enter a valid amount.");
    }

    await api(`/admin/users/${encodeURIComponent(userId)}/balance`, {
      method: "POST",
      body: JSON.stringify({ amount: Number(amount), action })
    });

    showMessage("Balance updated.");
    await adminUsers();
  } catch (error) {
    showMessage(error.message);
  }
}

async function adminBanUser(userId, banned) {
  try {
    await api(`/admin/users/${encodeURIComponent(userId)}/ban`, {
      method: "POST",
      body: JSON.stringify({ banned })
    });

    showMessage(banned ? "User banned." : "User unbanned.");
    await adminUsers();
  } catch (error) {
    showMessage(error.message);
  }
}

// ---------------- ADMIN: WITHDRAWALS ----------------

async function adminWithdrawals() {
  const box = document.getElementById("adminContent");
  box.innerHTML = "<p>Loading withdrawal requests...</p>";

  try {
    const requests = await api("/admin/withdrawals");

    box.innerHTML = `
      <h3>Withdrawal Requests</h3>

      ${requests.map(item => `
        <div class="task-card">
          <p>User ID: ${Number(item.user_id)}</p>
          <p>Amount: ৳${money(item.amount)}</p>
          <p>Method: ${escapeHTML(item.method)}</p>
          <p>Account: ${escapeHTML(item.account)}</p>
          <p>Status: ${escapeHTML(item.status)}</p>

          ${item.status === "pending" ? `
            <button onclick="adminWithdrawalStatus(${Number(item.id)}, 'paid')">
              Mark Paid
            </button>

            <button onclick="adminWithdrawalStatus(${Number(item.id)}, 'rejected')">
              Reject Request
            </button>
          ` : ""}
        </div>
      `).join("") || "<p>No withdrawal requests.</p>"}
    `;
  } catch (error) {
    box.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

async function adminWithdrawalStatus(id, status) {
  const message = status === "paid"
    ? "Have you actually completed this payout?"
    : "Reject this withdrawal request?";

  if (!confirm(message)) return;

  try {
    await api(`/admin/withdrawals/${Number(id)}/status`, {
      method: "POST",
      body: JSON.stringify({ status })
    });

    showMessage("Withdrawal status updated.");
    await adminWithdrawals();
  } catch (error) {
    showMessage(error.message);
  }
}

// ---------------- ADMIN: TASKS ----------------

async function adminTasks() {
  const box = document.getElementById("adminContent");
  box.innerHTML = "<p>Loading tasks...</p>";

  try {
    const tasks = await api("/tasks");

    box.innerHTML = `
      <h3>Add New Task</h3>

      <input id="taskTitle" placeholder="Task title">
      <input id="taskChannel" placeholder="Channel username e.g. @mychannel">
      <input id="taskUrl" placeholder="Telegram channel link">
      <input id="taskReward" type="number" min="0" placeholder="Reward">
      <input id="taskLimit" type="number" min="1" placeholder="Participant limit">

      <button onclick="adminAddTask()">Add Task</button>

      <h3>Existing Tasks</h3>

      ${tasks.map(task => `
        <div class="task-card">
          <p><b>${escapeHTML(task.title)}</b></p>
          <p>Reward: ৳${money(task.reward)}</p>
          <p>Completed: ${Number(task.completed || 0)}</p>
          <button onclick="adminDeleteTask(${Number(task.id)})">
            Delete Task
          </button>
        </div>
      `).join("") || "<p>No tasks available.</p>"}
    `;
  } catch (error) {
    box.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

async function adminAddTask() {
  try {
    const title = document.getElementById("taskTitle").value.trim();
    const channel = document.getElementById("taskChannel").value.trim();
    const url = document.getElementById("taskUrl").value.trim();
    const reward = Number(document.getElementById("taskReward").value);
    const maxUsers = Number(document.getElementById("taskLimit").value);

    if (!title || !channel || !url || reward <= 0 || maxUsers <= 0) {
      return showMessage("Please fill in all task fields correctly.");
    }

    await api("/admin/tasks", {
      method: "POST",
      body: JSON.stringify({ title, channel, url, reward, maxUsers })
    });

    showMessage("Task added.");
    await adminTasks();
  } catch (error) {
    showMessage(error.message);
  }
}

async function adminDeleteTask(id) {
  if (!confirm("Delete this task?")) return;

  try {
    await api(`/admin/tasks/${Number(id)}`, { method: "DELETE" });
    showMessage("Task deleted.");
    await adminTasks();
  } catch (error) {
    showMessage(error.message);
  }
}

// ---------------- ADMIN: VIDEOS ----------------

async function adminVideos() {
  const box = document.getElementById("adminContent");
  box.innerHTML = "<p>Loading videos...</p>";

  try {
    const videos = await api("/videos");

    box.innerHTML = `
      <h3>Add Video Link</h3>

      <input id="videoTitle" placeholder="Video title">
      <input id="videoUrl" placeholder="Video URL">

      <button onclick="adminAddVideo()">Add Video</button>

      <h3>Existing Videos</h3>

      ${videos.map(video => `
        <div class="task-card">
          <p>${escapeHTML(video.title)}</p>
          <button onclick="adminDeleteVideo(${Number(video.id)})">
            Delete Video
          </button>
        </div>
      `).join("") || "<p>No videos available.</p>"}
    `;
  } catch (error) {
    box.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

async function adminAddVideo() {
  try {
    const title = document.getElementById("videoTitle").value.trim();
    const url = document.getElementById("videoUrl").value.trim();

    if (!title || !url) {
      return showMessage("Enter video title and URL.");
    }

    await api("/admin/videos", {
      method: "POST",
      body: JSON.stringify({ title, url })
    });

    showMessage("Video added.");
    await adminVideos();
  } catch (error) {
    showMessage(error.message);
  }
}

async function adminDeleteVideo(id) {
  if (!confirm("Delete this video?")) return;

  try {
    await api(`/admin/videos/${Number(id)}`, { method: "DELETE" });
    showMessage("Video deleted.");
    await adminVideos();
  } catch (error) {
    showMessage(error.message);
  }
}

// ---------------- MAIN ADMIN: ADMINS ----------------

async function adminAdmins() {
  const box = document.getElementById("adminContent");
  box.innerHTML = "<p>Loading admins...</p>";

  try {
    const admins = await api("/admin/admins");

    box.innerHTML = `
      <h3>Manage Admins</h3>

      <input id="newAdminId" type="number" placeholder="New admin Telegram ID">
      <button onclick="adminAddAdmin()">Add Admin</button>

      <h3>Current Admins</h3>

      ${admins.map(admin => `
        <div class="task-card">
          <p>Admin ID: ${Number(admin.user_id || admin.id)}</p>
          <button onclick="adminRemoveAdmin(${Number(admin.user_id || admin.id)})">
            Remove Admin
          </button>
        </div>
      `).join("") || "<p>No admins found.</p>"}
    `;
  } catch (error) {
    box.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

async function adminAddAdmin() {
  try {
    const userId = Number(document.getElementById("newAdminId").value);

    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return showMessage("Enter a valid Telegram user ID.");
    }

    await api("/admin/admins", {
      method: "POST",
      body: JSON.stringify({ userId })
    });

    showMessage("Admin added.");
    await adminAdmins();
  } catch (error) {
    showMessage(error.message);
  }
}

async function adminRemoveAdmin(userId) {
  if (!confirm("Remove this admin?")) return;

  try {
    await api(`/admin/admins/${encodeURIComponent(userId)}`, {
      method: "DELETE"
    });

    showMessage("Admin removed.");
    await adminAdmins();
  } catch (error) {
    showMessage(error.message);
  }
}

// Start app
loadDashboard();
