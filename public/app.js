const app = document.getElementById("app");

const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();

const headers = {
  "Content-Type": "application/json",
  "X-Telegram-Init-Data": tg?.initData || ""
};

async function api(path, options = {}) {
  const response = await fetch("/api" + path, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Something went wrong");
  }

  return data;
}

function button(text, action) {
  return `<button onclick="${action}">${text}</button>`;
}

function showError(error) {
  app.innerHTML = `
    <h2>SeruBhai</h2>
    <p>${error.message}</p>
    ${button("Try Again", "loadDashboard()")}
  `;
}

async function loadDashboard() {
  app.innerHTML = "<h2>Loading SeruBhai...</h2>";

  try {
    const user = await api("/me");

    app.innerHTML = `
      <h1>SERUBHAI</h1>
      <p>Welcome, ${escapeHTML(user.firstName || "User")}</p>

      <div class="welcome">
        <h2>৳${Number(user.balance).toFixed(2)}</h2>
        <p>Your Available Balance</p>
      </div>

      <div class="menu">
        ${button("Tasks", "showTasks()")}
        ${button("Wallet", "showWallet()")}
        ${button("Referral", "showReferral()")}
        ${button("Leaderboard", "showLeaderboard()")}
        ${button("Videos", "showVideos()")}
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

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

async function showTasks() {
  const content = document.getElementById("content");
  content.innerHTML = "<p>Loading tasks...</p>";

  try {
    const tasks = await api("/tasks");

    content.innerHTML = `
      <h2>Available Tasks</h2>
      ${tasks.map(task => `
        <div>
          <h3>${escapeHTML(task.title)}</h3>
          <p>Reward: ৳${Number(task.reward).toFixed(2)}</p>
          <p>${task.done ? "Completed" : "Not completed"}</p>
          ${task.done ? "" : `
            <a href="${escapeHTML(task.url)}" target="_blank">Join Channel</a>
            <button onclick="verifyTask(${Number(task.id)})">Verify Task</button>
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
    await api(`/tasks/${id}/verify`, { method: "POST" });
    alert("Task completed! Reward added.");
    await loadDashboard();
    await showTasks();
  } catch (error) {
    alert(error.message);
  }
}

async function showWallet() {
  const content = document.getElementById("content");

  try {
    const user = await api("/me");
    const history = await api("/history");

    content.innerHTML = `
      <h2>Wallet</h2>
      <h3>Balance: ৳${Number(user.balance).toFixed(2)}</h3>

      <input id="amount" type="number" placeholder="Amount">
      <select id="method">
        <option value="bKash">bKash</option>
        <option value="Nagad">Nagad</option>
      </select>
      <input id="account" placeholder="Payment account number">
      <button onclick="withdrawMoney()">Request Withdrawal</button>

      <h3>Withdrawal History</h3>
      ${history.map(item => `
        <p>৳${item.amount} - ${escapeHTML(item.status)}</p>
      `).join("") || "<p>No history.</p>"}
    `;
  } catch (error) {
    content.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

async function withdrawMoney() {
  try {
    const amount = document.getElementById("amount").value;
    const method = document.getElementById("method").value;
    const account = document.getElementById("account").value;

    await api("/withdraw", {
      method: "POST",
      body: JSON.stringify({ amount, method, account })
    });

    alert("Withdrawal request submitted.");
    await loadDashboard();
    await showWallet();
  } catch (error) {
    alert(error.message);
  }
}

async function showReferral() {
  const content = document.getElementById("content");

  try {
    const user = await api("/me");

    content.innerHTML = `
      <h2>Invite Friends</h2>
      <p>Successful Referrals: ${user.successfulRefs}</p>
      <p>Referral Reward: ৳10</p>
      <input id="refLink" value="${escapeHTML(user.referralLink)}" readonly>
      <button onclick="copyReferral()">Copy Referral Link</button>
    `;
  } catch (error) {
    content.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

function copyReferral() {
  const link = document.getElementById("refLink");
  link.select();
  document.execCommand("copy");
  alert("Referral link copied!");
}

async function showLeaderboard() {
  const content = document.getElementById("content");

  try {
    const users = await api("/leaderboard");

    content.innerHTML = `
      <h2>Top 10 Referrers</h2>
      ${users.map((user, index) => `
        <p>${index + 1}. ${escapeHTML(user.first_name || "User")}
        - ${user.successful_refs} referrals</p>
      `).join("") || "<p>No users yet.</p>"}
    `;
  } catch (error) {
    content.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

async function showVideos() {
  const content = document.getElementById("content");

  try {
    const videos = await api("/videos");

    content.innerHTML = `
      <h2>Videos</h2>
      ${videos.map(video => `
        <p>${escapeHTML(video.title)}</p>
        <a href="${escapeHTML(video.url)}" target="_blank">Watch Video</a>
      `).join("") || "<p>No videos available.</p>"}
    `;
  } catch (error) {
    content.innerHTML = `<p>${escapeHTML(error.message)}</p>`;
  }
}

loadDashboard();
