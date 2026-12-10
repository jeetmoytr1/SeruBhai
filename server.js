async function auth(req, res, next) {
  const user = verifyInitData(
    req.headers["x-telegram-init-data"]
  );

  if (!user) {
    return res.status(401).json({
      error: "Telegram authentication failed. Reopen the Mini App."
    });
  }

  // ইউজার Database-এ না থাকলে নতুন করে তৈরি করবে
  let dbUser = getUser(user.id);

  if (!dbUser) {
    upsertUser(user, null);
    dbUser = getUser(user.id);
  }

  // আগে থেকে Banned থাকলে প্রবেশ করতে দেবে না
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
