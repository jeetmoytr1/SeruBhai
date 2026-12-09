const app = document.getElementById("app");

app.innerHTML = `
  <div class="welcome">
    <h1>🦁 SERUBHAI</h1>
    <p>Welcome to SeruBhai Rewards</p>
    <p>Complete tasks. Invite friends. Earn rewards.</p>
    <button onclick="startApp()">GET STARTED</button>
  </div>
`;

function startApp() {
  app.innerHTML = `
    <h1>SERUBHAI</h1>
    <p>Your rewards dashboard</p>

    <div class="menu">
      <button onclick="showPage('Tasks')">Tasks</button>
      <button onclick="showPage('Wallet')">Wallet</button>
      <button onclick="showPage('Referral')">Referral</button>
      <button onclick="showPage('Leaderboard')">Leaderboard</button>
      <button onclick="showPage('Videos')">Videos</button>
    </div>

    <div id="content">
      <h2>Welcome!</h2>
      <p>Choose a section above.</p>
    </div>
  `;
}

function showPage(page) {
  document.getElementById("content").innerHTML = `
    <h2>${page}</h2>
    <p>${page} section will appear here.</p>
    <button onclick="startApp()">Back to Home</button>
  `;
  }
