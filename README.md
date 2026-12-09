# SeruBhai Telegram Bot + Mini App (starter)

This is a starter project, not a hosted/live service. It uses Node.js, Express, SQLite and grammY.

## Important setup
1. Create a bot with Telegram `@BotFather`.
2. Make the bot an **administrator** in every required channel and every task channel, with permission to view members. Membership checks will fail if the bot cannot access the channel.
3. Copy `.env.example` to `.env`, then set your bot token, username, HTTPS Mini App URL, numeric Telegram admin IDs, and required channels.
4. Install Node.js 20+, run `npm install`, then `npm start`.
5. Host this project on a server with a public HTTPS URL. Set that URL as `WEBAPP_URL`.
6. In BotFather, configure the Mini App URL / menu button for your bot.

## Admin access
Add trusted numeric Telegram user IDs to `ADMIN_IDS`, comma-separated. Do not share the bot token. This starter treats every ID in that setting as an admin. For safer production use, implement role-based permissions and audit logs before inviting additional admins.

## Current starter scope
- `/start` bot entry, required-channel join check and referral start link
- Mini App dashboard, tasks, videos, referral link, leaderboard and wallet
- Task join verification, per-task participant limit, reward credit
- Manual bKash/Nagad withdrawal requests with minimum amount and referral requirement
- Admin views for users, withdrawals and referrers; balance adjustments and bans; add/delete tasks and add/delete videos (delete endpoints are available)
- SQLite database

## Important limitations to fix before real launch
- Referral bonus settlement is not yet implemented in this starter; implement it only after verifying the new user has joined all required channels, and add fraud/duplicate-account controls.
- Required-channel list and reward rules are configured in `.env`; dynamic channel settings are not yet exposed in the Admin UI.
- Admin task/video delete endpoints exist but the simple UI does not yet show delete controls.
- Multiple admins are configured by Telegram numeric IDs in `.env`; the in-app admin invitation workflow is not implemented.
- This is not payment automation. Admins must independently verify and send manual payouts, then mark requests paid.
- Add rate limits, CSRF/origin protections, backups, audit logs, privacy policy, terms, anti-abuse checks, and production monitoring before accepting users or money.
- Never ask users to send passwords, OTPs, or bank/mobile-wallet PINs.
- Follow Telegram rules and local laws. Clearly disclose reward conditions and avoid promising guaranteed income.
