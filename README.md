# WORLD CONQUEROR - Friends + AI

A runnable, single-server upgrade of the supplied browser prototype. It keeps the original 40 territory names, coordinates, stylized map, construction theme, and army-as-resource concept. The original files are preserved unchanged in `original/`.

**Deployment status:** This archive is prepared for deployment, not already published. No Render service or public game URL was created in the preparation session.

## What is included

- Solo campaigns against 1-7 active, rule-based AI opponents: easy, normal, or hard.
- Invite-code multiplayer rooms for up to 8 total human and AI commanders.
- Shared, server-authoritative combat, training, construction, reserves, garrisons, and victory detection.
- Host controls, AI addition/removal, starting-country choices, invite-link copying, and rematches.
- Same-tab refresh/reconnect using a private player token in sessionStorage.
- Mobile-responsive controls and a territory dropdown for small screens or keyboard use.
- No third-party JavaScript, npm runtime packages, paid AI model, database, or external game API.
- A Render Blueprint that requests exactly one **Free** Node.js Web Service.

The original Flask file only served a client-side demonstration. The new server is dependency-free Node.js, so installation of Python/Flask and a separate multiplayer backend is unnecessary. `original/app.py` is retained for reference, not used to run the upgraded game.

## Deploy on one free hosting service

See **DEPLOY_ON_RENDER.md**. Upload the extracted project to a Git repository, then use Render's **New > Blueprint** flow with the included `render.yaml`.

GitHub is only used to store the source. The playable website, multiplayer API, and AI all run together on one Render web service. No additional hosted database or paid AI account is required by this code.

## Run locally

Use Node.js 22. No package installation is needed.

```sh
node server.mjs
```

Open `http://localhost:5000` in a browser. Run another browser tab/session as a second commander, or share the machine's LAN address with devices on the same network. Do not expose an unprotected local server directly to the public internet; use the Render deployment for internet play.

The server binds to `0.0.0.0` and reads the `PORT` environment variable. The default local port is 5000. Its health endpoint is `/health`.

Run the automated checks:

```sh
node --check server.mjs
node --check engine.mjs
node --check static/game.js
node --test tests/*.test.mjs
```

Equivalent `npm start`, `npm run check`, and `npm test` convenience scripts are included for environments with npm. No `npm install` is necessary.

## Play

For a solo match, enter a commander name, choose a starting country or automatic placement, choose 1-7 AI opponents and difficulty, and select **Play solo**.

For friends, select **Create friend room**, copy the invite link, and wait for friends to join with distinct commander names. Add/remove AI as desired. The host selects **Start match** after everyone is present. Games are free-for-all, not cooperative teams. New human players cannot join after the match starts.

Select a map dot or use the territory dropdown. Enemy/neutral territory offers **Attack**; your own offers **Reinforce**, **Withdraw**, and construction. After any commander captures a country, all commanders wait 2 seconds before the next territory attack. Choose **Bomb** or **Nuclear**, then select an occupied enemy country to make it neutral and available for anyone to claim. The briefing in the game lists all costs and mechanics.

## Current rules

Neighbor-only attacks (plus port sea routes), marching armies, continent bonuses, two buildings per country, forts, air defense, random events, AI personalities and domination victory (25 countries for 60 s). These override any older rules below.

## Rules and deliberate changes from the prototype

The old demonstration did not have opposing AI moves, a shared server, consistent reserve/garrison accounting, or a working end condition. This version adds those and makes the following balancing changes explicit:

- Each commander starts with 1,000 total soldiers: 900 in reserves and 100 in the initial garrison. Each neutral territory has 40 defenders.
- Every 3 seconds, each owned territory supplies 20 reserves. A training building adds 100, a city 25, a factory 50, and a port 15. Passive territorial income prevents a no-training soft lock.
- Buildings must be placed on the selected owned territory. A territory supports one of each building type. Captured buildings transfer to the new owner.
- Training costs 150; base 300; city 250; factory 350; port 200; warship 400; launcher 500. All costs are reserve soldiers, as in the prototype's abstract resource system.
- Base upgrade levels 1-5 cost 250, 500, 750, 1,000, and 1,250 and give attack multipliers 2, 4, 6, 8, and 10 while you own a base. A local port is required for a warship. Each warship adds 0.1 to the multiplier, capped at five warships.
- Attack strength must exceed the garrison to capture a territory. Survivors become its garrison; they are not also retained in reserves. Reinforcements and withdrawals explicitly move soldiers between these pools.
- Bombs cost 300 and nuclear strikes cost 800. Both require a launcher and share a 15-second cooldown. Selecting a missile and then an occupied enemy country makes only that country neutral with no defenders; nearby territories are unaffected. Any commander can then claim the country with troops.
- Successful captures start a shared 2-second delay before any commander can make the next territory attack. Reinforcements, construction, and missiles are not blocked by this delay.
- Attacks can target any territory; this remains an abstract strategy map, not a geographic movement simulation.
- The last surviving commander wins; neutral territories need not all be occupied. A defeated player can watch the remaining match.
- AI pays the same prices and receives the same income. Easy AI acts every second tick. Normal and hard AI act every tick; hard AI favors rival attacks and higher base upgrades. No language model or paid inference is involved.

## Sessions, disconnects, and free hosting limits

Players use temporary pseudonyms; there are no user accounts, passwords, email addresses, payments, or durable saves.

A private bearer token is returned only to the creating/joining player and kept in that tab's sessionStorage. It is never put in the invite link or shared state. Refresh the same tab to reconnect. A different browser/device does not automatically recover your commander. Closing a tab can lose its session; do not rely on browser session restoration.

Leaving a running room explicitly surrenders all territories. Merely disconnecting does not surrender, but the army remains vulnerable while other humans keep the game active. The host role moves to another human when the host leaves, or after 60 seconds offline if another human is present.

Simulation advances on authenticated game requests, not through a permanently running AI worker. A return after more than 30 seconds without human requests skips offline catch-up attacks. Unused rooms expire after 6 hours; entirely human-empty rooms are deleted immediately. There is a cap of 100 rooms, and public room creation is capped at 30 per minute for the service.

**All room state is held in the single Node process. Server restarts, redeployments, or Render's idle shutdown erase matches and invalidate their session tokens.** This is intentional for a no-database hobby deployment. Do not enable clustering, multiple workers, multiple instances, or aggressive restart settings: independent processes would have independent rooms.

As checked on December 27, 2026, Render Free web services sleep after 15 minutes without inbound traffic, share 750 free instance hours per workspace per month, and have bandwidth/build limits. Render may restart a free service at any time. Stay within the provider's allowances; with a payment method, some usage overages can be billed. See the official sources in the deployment guide.

## Safety and scope

The server validates all commands, funds, ownership, game phases, host permissions, and troop counts. It hashes session tokens in memory, limits command rates and request-body size, caps retained logs/request IDs, and serializes mutations in one event loop. Client rendering uses text nodes for player-provided text. No CORS access or cookie authentication is enabled, and public responses use restrictive security headers.

This is a hobby game, not a hardened tournament platform. There is no account recovery, persistent campaign storage, chat, matchmaking, advanced anti-cheat, load-test guarantee, or service-level availability promise. Users with an invite code can join an open lobby. Keep codes within your intended group.

## Files

- `server.mjs`: HTTP server, static files, JSON endpoints, security headers, request validation.
- `engine.mjs`: authoritative rooms, combat, economy, AI, and lifecycle.
- `templates/index.html`, `static/style.css`, `static/game.js`: complete browser client.
- `render.yaml`: one-service Free Render deployment configuration.
- `tests/`: engine, real HTTP, and DOM-harness client tests.
- `TEST_REPORT.md`: what was checked and what was not.
- `original/`: unmodified source from the uploaded ZIP.
