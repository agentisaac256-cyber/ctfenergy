# CTF ENERGY

Solar investment platform (Node.js + static web client).

## Requirements

- Node.js 18+
- Writable data directory (see below)

## Quick start

```bash
npm install   # no external deps required
npm start     # serves on PORT (default 3000)
```

Open `http://localhost:3000`.

Admin panel: `http://localhost:3000/admin.html`

## Environment

| Variable | Purpose |
|----------|---------|
| `PORT` | HTTP port (default `3000`) |
| `DATA_DIR` | Absolute path for `database.json` (use a **persistent disk** in production) |
| `PESAJET_API_KEY` / `PESAJET_API_SECRET` / `PESAJET_WEBHOOK_SECRET` | PesaJet credentials for mobile-money deposits (auto-credit via webhook) |

## Data & accounts

- Server stores users, balances, packages, withdraw/deposit history in `DATA_DIR/database.json` (or `./data` by default).
- On first browser load after this release, old local caches are cleared (`ctf_v4_clean_2026_12_12`).
- **Register** creates accounts on the server. **Login** uses server auth.
- Withdrawals require an **active investment** and are stored for user history + admin monitoring.

## Production notes (important)

1. Set `DATA_DIR` to a **persistent volume**. Ephemeral disks lose data on redeploy.
2. Change the default admin password after first login.
3. Configure PesaJet keys via environment variables (do not commit secrets). Set webhook URL to `https://YOUR_DOMAIN/api/pesajet/webhook` in the PesaJet dashboard.
4. Use HTTPS in production.

## Default admin (change after deploy)

- Phone: set in server seed / existing admin account
- Use Admin Control only via `/admin.html` (not the main app login)

## API health

`GET /api/health` — status, DB path, collection counts.

## Scripts

- `npm start` — production server
- `npm run build` — no-op build check for hosts that require a build step
