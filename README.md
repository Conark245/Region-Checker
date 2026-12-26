# Multi-Game Region & Double Diamond Telegram Bot Backend

Headless public Telegram Bot API backend built with Next.js App Router (Node.js runtime) for checking player accounts across **Mobile Legends: Bang Bang**, **Magic Chess: Go Go**, **PUBG Mobile**, **Free Fire**, and **Genshin Impact** — with full **Double Diamond** tier checking (`50+50`, `150+150`, `250+250`, `500+500`) for MLBB and MCGG.

No web UI is exposed; the bot responds publicly in all private chats and Telegram groups.

## Supported Telegram Commands

| Game | Command Formats | Returned Details |
| --- | --- | --- |
| **Mobile Legends: Bang Bang** | `.ml <id> <zone>`, `.ml <id>(<zone>)`, `.mlbb <id> <zone>`, `/ml <id> <zone>`, `/check <id> <zone>` | Player Name, User ID, Region, Double Diamond (`Available` / `Unavailable` across all 4 tiers) |
| **Magic Chess: Go Go** | `.mcgg <id> <zone>`, `.mcgg <id>(<zone>)`, `/mcgg <id> <zone>` | Player Name, User ID, Region, Double Diamond (`Available` / `Unavailable` across all 4 tiers) |
| **PUBG Mobile** | `.pubg <id>`, `/pubg <id>` | Player Name, User ID, Region |
| **Free Fire** | `.ff <id>`, `.freefire <id>`, `/ff <id>`, `/freefire <id>` | Player Name, User ID, Region |
| **Genshin Impact** | `.gi <uid>`, `.gi <uid> [asia\|na\|eu\|cht]`, `.genshin <uid> [server]` | Player Name, UID, Server/Region, Adventure Rank |
| **Bot Help** | `/start`, `/help`, `.help` | Command examples and usage guide |

### Example Telegram Double Diamond Reply (`.ml` / `.mcgg`)

```text
MLBB Account Info

Player Name: PlayerOne
User ID: 1234567 (2002)
Region: Philippines (PH)
Double Diamond: Available (3/4)

Double Diamond Tiers
• 50+50 Diamonds: Available
• 150+150 Diamonds: Available
• 250+250 Diamonds: Available
• 500+500 Diamonds: Unavailable
```

## BotFather Setup

1. Create a bot via `@BotFather` (`/newbot`) and copy the `TELEGRAM_BOT_TOKEN`.
2. Disable Group Privacy (`/setprivacy` -> select bot -> `Disable`) so everyone in Telegram groups can use dot commands (`.ml`, `.mcgg`, `.pubg`, `.ff`, `.gi`).
3. Optional `/setcommands` list:

```text
ml - Check MLBB region & Double Diamond
mcgg - Check Magic Chess: Go Go region & Double Diamond
pubg - Check PUBG Mobile player region (.pubg ID)
ff - Check Free Fire player region (.ff ID)
genshin - Check Genshin Impact UID & server (.gi UID)
check - Alias for MLBB region & Double Diamond check
help - Show command examples and usage
start - Start the region checker bot
```

## HTTP Backend Endpoints

- `GET /` — Lightweight health check (`200 OK`)
- `GET /api/telegram/status` — Readiness check, active mode (`webhook` or `polling`), and detected webhook URL
- `POST /api/telegram/webhook` — Telegram Bot webhook receiver (validates `X-Telegram-Bot-Api-Secret-Token` if configured)
- `POST /api/telegram/webhook-admin` — Manage Telegram webhook (`{"action":"info"}`, `{"action":"register"}`, `{"action":"delete"}`)
- `POST /api/check-game` — Direct lookup endpoint:
  ```json
  { "game": "mlbb", "userId": "1234567", "zoneId": "2002" }
  ```

## Environment Variables (`.env`)

Create a `.env` file on your VPS (or add these variables in Railway / Render Dashboard):

```env
# Server port (automatically injected on Railway/Render; defaults to 3000 on VPS)
PORT=3000

# Public HTTPS base URL of your server (e.g. https://bot.yourdomain.com)
# Render automatically sets RENDER_EXTERNAL_URL and Railway sets RAILWAY_PUBLIC_DOMAIN.
APP_URL=

# Telegram Bot API token obtained from @BotFather (required)
TELEGRAM_BOT_TOKEN=

# Delivery mode:
# - webhook : Recommended for Render, Railway, or VPS behind HTTPS reverse proxy
# - polling : Long-polling via getUpdates (best for VPS without domain/HTTPS)
TELEGRAM_MODE=webhook

# Auto-register Telegram webhook on server boot when an HTTPS URL is detected ("0" to disable)
AUTO_REGISTER_WEBHOOK=1

# Optional secret token sent by Telegram in X-Telegram-Bot-Api-Secret-Token (webhook mode)
# Allowed characters only: A-Z, a-z, 0-9, _ and -
TELEGRAM_WEBHOOK_SECRET=
```

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Yes | — | Bot token from `@BotFather` |
| `TELEGRAM_MODE` | No | `webhook` | `webhook` (Render, Railway, HTTPS VPS) or `polling` (VPS without domain/HTTPS) |
| `AUTO_REGISTER_WEBHOOK` | No | `1` | Automatically calls Telegram `setWebhook` on server boot when an HTTPS URL is detected (`0` to disable) |
| `TELEGRAM_WEBHOOK_SECRET` | No | — | Secret token sent by Telegram in `X-Telegram-Bot-Api-Secret-Token` (`A-Za-z0-9_-` only) |
| `APP_URL` | No | — | Public HTTPS base URL (auto-detected on Render/Railway via `RENDER_EXTERNAL_URL` / `RAILWAY_PUBLIC_DOMAIN`) |
| `PORT` | No | `3000` | HTTP server port |

> Tip: After deploying, open `https://<your-domain>/api/telegram/status` in a browser to verify `botTokenValid`, `botUsername`, `activeWebhookUrl`, and `lastTelegramWebhookError`. If Render free tier sleeps or `polling` is preferred without a public URL, set `TELEGRAM_MODE=polling`.

## Deployment Guides

### 1. VPS (Docker Compose — Fastest)

Ideal whether you have a domain (`webhook`) or only an IP address (`TELEGRAM_MODE=polling`):

```bash
# Create .env using the template above (set TELEGRAM_BOT_TOKEN and TELEGRAM_MODE=polling if no HTTPS domain)
nano .env
docker compose up -d --build
```

Check health:

```bash
curl http://localhost:3000/api/telegram/status
```

### 2. VPS (Node.js / PM2)

```bash
# Create .env using the template above
nano .env
npm install
npm run build
npm run start
```

With PM2:

```bash
pm2 start npm --name "telegram-region-bot" -- start
pm2 save
```

### 3. Railway

`railway.json` is preconfigured with `NIXPACKS` build/start commands and `/api/telegram/status` health checks.

1. Connect your GitHub repository in Railway.
2. Add environment variables from the `.env` template above:
   - `TELEGRAM_BOT_TOKEN=<your-token>`
   - `TELEGRAM_MODE=webhook`
   - `TELEGRAM_WEBHOOK_SECRET=<random-secret>`
3. Generate a Public Domain under **Settings -> Networking**. Railway injects `RAILWAY_PUBLIC_DOMAIN` automatically and registers your webhook on startup.

### 4. Render

`render.yaml` and `Dockerfile` are both ready for Render (`singapore` region, `/api/telegram/status` health check).

1. Connect your GitHub repository in Render (Blueprint or Web Service).
2. Set `TELEGRAM_BOT_TOKEN` in Render Environment Variables (`RENDER_EXTERNAL_URL` is provided automatically by Render).
3. Deploy — the server automatically registers `https://<your-service>.onrender.com/api/telegram/webhook` on startup.

## Local Development & Tests

```bash
npm install
npx tsx --test lib/*.test.ts
npm run lint
npm run build
npm run dev
```
