# CNL Auction (Clash Nexus League)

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
