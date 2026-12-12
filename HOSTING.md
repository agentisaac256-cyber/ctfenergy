# Deploy CTF ENERGY on Render

## Required settings

| Field | Value |
|-------|--------|
| **Runtime** | Node |
| **Build Command** | `npm install`  or  `npm run build` |
| **Start Command** | `node server.js` |
| **Node version** | 18 or 20 |

Do **not** use `tsc`, `yarn build` with TypeScript compile, or `node dist/server.js`.

## Environment (optional)

- `PORT` — set automatically by Render
- `PESAJET_API_KEY`
- `PESAJET_API_SECRET`
- `PESAJET_WEBHOOK_SECRET`
- (optional) `PESAJET_BASE_URL` — default `https://payments.pesajet.com/api/v1`

## Root directory

If the repo root is the project folder, leave Root Directory empty.  
If the app is in a subfolder (e.g. `ctf-energy`), set **Root Directory** to that folder.

## Verify after deploy

Open the Render URL. You should see the CTF ENERGY login page.
Logs should show: `CTF ENERGY Server Started`.


## Data persistence (important)

Withdraw and deposit history are stored in `data/database.json` on the server and mirrored in the browser (`localStorage`).

- On **Render free / ephemeral disk**, a redeploy can reset `database.json`. The app now **merges** local + server history so refresh and re-login on the same device keep user history.
- For production, attach a **persistent disk** to the `data` folder (or set `DATA_DIR` to a mounted path), or enable the Supabase mirror so history survives redeploys.


## Fresh start / factory reset

The packaged `data/database.json` ships clean: **admin only**, no member accounts, no withdraw/deposit history.

On first visit after this release, browsers clear old `localStorage` automatically (`ctf_storage_schema` bump) so stale member data cannot reappear.

Admin API (POST `/api/admin/factory-reset`):

```json
{
  "adminPhone": "779019391",
  "adminPassword": "<admin password>",
  "confirm": "RESET_ALL_DATA"
}
```

This keeps the admin account and default products, and wipes users, investments, withdrawals, deposits, and transactions.
