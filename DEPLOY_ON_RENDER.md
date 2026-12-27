# Publish WORLD CONQUEROR on Render Free

Prepared December 27, 2026.

## Status and accounts

This package has not been published to a hosting account. It has no live game URL yet. The preparation environment did not have an enabled Render connection, so the account-authorized deployment must be completed in your own Render dashboard.

You need a Render account and a Git repository that Render can read. GitHub is the simplest source-storage option; it is not a second game server. The complete playable app runs on **one Render Web Service**. The game itself does not require player accounts or API keys.

## Recommended: use the included Blueprint

1. Extract `world_conqueror_online.zip`.
2. Create a GitHub repository and upload the contents of the extracted folder, preserving its subfolders. **Upload the files, not the ZIP.** `render.yaml`, `server.mjs`, `engine.mjs`, and `package.json` must be at the repository root; `static/` and `templates/` must remain subfolders. A private repository is fine when you authorize Render to access it.
3. In your Render dashboard, select **New > Blueprint**, connect that repository, and select its branch. Leave the Blueprint path as `render.yaml`.
4. Review the proposed resources. There should be exactly **one Node Web Service** on the **Free** compute plan, with no database, disk, paid worker, or other paid resource. Select **Deploy Blueprint** only after confirming this.
5. When the service reports a successful live deployment, open its assigned `onrender.com` URL. That is your game website. `/health` on the same URL should return `"status":"ok"`.

The included YAML sets the runtime, start/build commands, health path, and Free plan. It does not contain a real account ID, API key, deployment token, or reserved public subdomain.

## Alternative: create the same web service manually

Use **New > Web Service**, connect the same repository, and set:

| Setting | Value |
| --- | --- |
| Runtime | Node |
| Region | Oregon, or your preferred region |
| Root Directory | Leave blank when the project is at the repository root |
| Build Command | `node --check server.mjs && node --check engine.mjs && node --check static/game.js` |
| Start Command | `node server.mjs` |
| Instance Type / Compute Plan | **Free** |
| Health Check Path | `/health` |
| Environment variable | `NODE_VERSION` = `22` |
| Environment variable | `NODE_ENV` = `production` |

Do not use the Flask/Python instructions inside `original/README.md`; they describe the old demonstration, not the upgraded game. Do not create a Static Site: multiplayer needs the Node server.

## Play with friends

Open the game URL, enter a name, and select **Create friend room**. Copy the invite link and send it to friends. They enter their own names and join before you start. The host can add or remove AI, up to eight total commanders. Then select **Start match**.

For solo play, use **Play solo** and choose 1-7 AI opponents. You still need an internet connection to the hosted server, but no other human players are required.

Use a distinct browser tab/session for each human player. Refreshing the same tab restores its current player token. Do not copy browser storage or session tokens to friends; copy only the room invite.

## Free-tier expectations

Render's official Free documentation, checked on the preparation date, states that free web services sleep after 15 minutes without inbound traffic and wake on the next request, with a startup delay. Each workspace shares 750 free instance hours per month. Bandwidth and build allowances also apply; usage overages may be billed when a payment method is present, or service/builds may be suspended when it is absent.

The code requests Free compute and does not use any paid AI service. This is not a promise of unlimited free hosting: check Render's current dashboard limits, stay on Free, and avoid paid add-ons.

All matches are in memory. Sleep, restart, or redeployment can erase rooms. Friends can create a new room after such an interruption. There are no durable campaign saves. For this reason, ordinary source auto-deploy is disabled in `render.yaml`; deploy source updates manually between matches. Blueprint Auto Sync is a separate setting: turn it off in the Blueprint settings as well to prevent a later YAML edit from triggering an unexpected configuration deployment.

## Troubleshooting

**Module or file not found:** The project was probably uploaded inside an extra folder. Put `server.mjs` and `render.yaml` at the repository root, or set the Web Service root directory to that folder when using the manual route.

**Page wakes slowly:** This can be the Free instance waking from idle. The Render loading page may appear before the game loads. Do not buy a paid plan unless you intentionally want to change hosting terms.

**Room not found after refresh:** The server may have restarted or the room may have expired. Start a new room. There is no database from which to restore it.

**Friend cannot join:** Join before the host starts, use a distinct name, check all eight characters of the code, and make sure there is a free player slot. The host can remove an AI to free a slot.

**Wrong runtime or Python build error:** This version runs on Node.js 22, not Flask. Verify the runtime and commands in the table above.

**Different players see different rooms:** Run exactly one Node process and one web-service instance. Do not add Node cluster, PM2 cluster mode, a second instance, or multiple replicas without first replacing the in-memory state design.

## Official provider references

- Render Blueprint setup: https://render.com/docs/infrastructure-as-code
- Blueprint configuration reference: https://render.com/docs/blueprint-spec
- Node application deployment: https://render.com/docs/deploy-node-express-app
- Node version selection: https://render.com/docs/node-version
- Free service limits and billing behavior: https://render.com/docs/free

These sources describe the hosting platform. The game rules, implementation, and validation results are specific to this package.
