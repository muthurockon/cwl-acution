# CNL

Live player auction: spin wheel, 15-second bid reset, auto next player, host login, captain PINs.

## Deploy on Render (free)
1. Put this folder in a new GitHub repo (upload files: server.js, package.json, package-lock.json, public/, README.md). Do NOT upload node_modules or data.json.
2. render.com -> New + -> Web Service -> connect the repo.
3. Runtime: Node. Build command: `npm install`. Start command: `node server.js`. Instance type: Free.
4. Environment variables (important): HOST_ID = your id, HOST_PASS = a strong password.
5. Deploy. Share the https://<name>.onrender.com link with team leaders; they use the Leader Login tab + the PIN you give them (Host Login tab shows PINs).

## Auction day
- Open the link ~10 minutes early so the free server is awake, log in under Host, click Create auction.
- Free servers restart/sleep and lose memory: the host browser keeps a backup; if the server restarts, Host Login tab -> "Restore last backup from this browser".

## Run locally
`HOST_ID=boss HOST_PASS=secret npm start` then open http://localhost:3000

## Leagues

This build runs **JPL (Jallikattu Premier League)** by default – one Render service, no extra variables needed except `HOST_ID` and `HOST_PASS`.

1. Render → Web Service from this repo (Build: `npm install`, Start: `node server.js`).
2. Env vars: `HOST_ID`, `HOST_PASS`.
3. Open the URL → Host Login → **Create auction**. The 8 leader PINs are generated then and shown in the Host tab.

JPL defaults: 8 teams (crests in `public/logos/jpl/`), 16 players, base Rs 70, purse Rs 500, squad of 3 (leader + 2 bought). Everything is editable in Host.

CNL is still in the code. To run it, set `LEAGUE=cnl` on a service; nothing else changes.
