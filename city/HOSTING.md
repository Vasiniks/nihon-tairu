# Hosting the Spadina city demo

## Run it

```
cd city
npm install
npm start
```

The server listens on port 8770 (set `PORT` to change it). It prints the local URL and the laptop's LAN addresses when it starts.

- Booth screen: http://localhost:8770/?screen=1 (shows the QR code for phones)
- Health check: http://localhost:8770/healthz returns `ok`
- Smoke test: `node test-client.mjs` (or `node test-client.mjs wss://<host>/ws`)

## Public URL (no account needed)

In a second terminal:

```
cd city
npm run tunnel
```

If `cloudflared` is not on PATH, use the full path:

```
"C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --url http://localhost:8770
```

If it hangs or complains about QUIC, add `--protocol http2`.

Look for the line with `https://<random-words>.trycloudflare.com`. That is the address phones open. Open the booth screen through it, `https://<random-words>.trycloudflare.com/?screen=1`, so its QR code points at the public address (or add `&public=<url>` to a localhost booth screen).

The URL changes every time the tunnel restarts, so restart the tunnel only if you have to and refresh the booth screen after you do.

## Fallback: same WiFi

If the tunnel won't work, phones on the same WiFi (or the laptop's phone hotspot) can open `http://<laptop-ip>:8770`. The server prints the LAN IPs when it starts, and `ipconfig` shows them too. Windows Firewall may ask to allow Node the first time. Say yes for private networks.

## Saved totals

People totals, the leaderboard and player names are saved to `city/data/state.json` every 15 seconds and when you stop the server with Ctrl+C. They load again on the next start. Send `{t:'reset'}` from the host controls, or delete that file while the server is stopped, to start fresh.

## Vercel

On Vercel, phones join from anywhere over the internet, on mobile data or any WiFi, and all of them see the same players, tile presses, totals, leaderboard and clock. Vercel serves the static files from `city/`, runs the WebSocket relay as a Vercel Function (`api/ws.mjs`) and keeps the shared state in Redis. `server.mjs` isn't used there.

The parts in `city/`:

- `vercel.json`
  - Rewrites `/ws` to `/api/ws`, `/qr.svg` to `/api/qr` and `/healthz` to `/api/health`, so the page's URLs stay the same as with `server.mjs`.
  - Turns on Fluid compute.
  - Gives `api/ws.mjs` the longest run time the plan allows (`"maxDuration": "max"`).
  - Sends `index.html`, `app.js` and `sim.js` with `Cache-Control: no-cache`, so phones get updates.
- `api/`: `ws.mjs` (the relay), `qr.mjs`, `health.mjs` and `state.mjs` (`/api/state`).
- `lib/`: the relay's shared code. The state is in Redis when `REDIS_URL` is set, and in memory otherwise.
- `.vercelignore`: keeps `data/`, `review/`, `node_modules/`, `server.mjs` and the test files out of the upload.

### Deploy

Run everything after `vercel login` inside `city/`.

1. Install the Vercel CLI. Alternatively, skip this step and put `npx` in front of every `vercel` command below.

   ```
   npm i -g vercel
   ```

2. Log in:

   ```
   vercel login
   ```

3. Link `city/` to a Vercel project:

   ```
   cd city
   vercel link
   ```

   Answer the prompts:
   - Set up this directory: yes
   - Scope: pick yours
   - Link to an existing project: no (yes on a second laptop)
   - Project name: e.g. `nihon-tairu-city`
   - "In which directory is your code located?": `./`

   This makes `city/` the project root, and the CLI uploads only this folder. `vercel link` writes a `.vercel/` folder and adds it to `.gitignore`. Don't commit that folder.

   **Root Directory.** When you deploy with the CLI from inside `city/`, leave Root Directory blank in Project Settings. The CLI applies Root Directory relative to the folder it runs in, so setting it to `city` while running inside `city/` makes it look for `city/city` and fail. If you connect the GitHub repo for automatic deploys later, set Root Directory to `city`, and from then on run the CLI from the repo root.

4. Add Redis. Upstash, from the Vercel Marketplace, supplies `REDIS_URL`:

   ```
   vercel integration add upstash/upstash-kv
   ```

   - Pick the free plan.
   - Pick the region `us-east-1`, near Vercel's default function region, Washington D.C. (`iad1`).
   - Connect it to Production, and to Preview and Development if it asks.

   Check that `vercel env ls` lists `REDIS_URL`. The relay also accepts `KV_URL` if only that one is set. Without either, the relay keeps state in each function instance's memory. Phones on different instances then don't see each other, and the totals vanish when an instance stops. Don't run the booth like that.

5. Make sure Fluid compute is on, because WebSockets need it. `vercel.json` sets `"fluid": true`, and Fluid compute is the default for projects created since April 23, 2025. To check, open the project's Settings → Functions → Fluid Compute in the dashboard.

6. Deploy:

   ```
   vercel deploy --prod
   ```

   It prints `https://<project>.vercel.app`. Environment variables only reach deployments made after they were added. If you deployed before step 4, deploy again.

7. Check it from the laptop:

   ```
   curl https://<project>.vercel.app/healthz
   curl https://<project>.vercel.app/api/state
   node test-client.mjs wss://<project>.vercel.app/ws 4000
   ```

   - `/healthz` returns `ok`.
   - `/api/state` returns the totals and leaderboard from Redis. A bare `{"ok":true}` means `REDIS_URL` isn't set on that deployment.
   - The third line runs the smoke test against Vercel and listens for 4 s. `test-client.mjs` isn't uploaded, but it runs from the laptop.
   - If `/ws` fails but `wss://<project>.vercel.app/api/ws` works, the problem is the rewrite, not the relay. Phones can bypass the rewrite with `?relay=wss://<project>.vercel.app/api/ws`.

### Booth and phones

- **Booth screen:** open `https://<project>.vercel.app/?screen=1`. Its QR code points at `https://<project>.vercel.app/`, so phones scan it and join.
- **Phones:** open `https://<project>.vercel.app/` directly. Nothing runs on the laptop: the booth is just another browser tab.
- **Reset and speed need the host key.** The relay accepts `reset` and `speed` only with the key in the `CITY_HOST_KEY` environment variable (set for Production; see `vercel env ls`). Without it, anyone on the public site could wipe everyone's totals. Open the booth as `https://<project>.vercel.app/?screen=1&host=<key>`: the page saves the key on that device and shows the host controls; `?screen=1` alone shows the QR and the street but no controls. The new clock or the reset reaches every instance's phones within a sync or two.

### Limits

- **Connections close at the maximum duration.** That is 300 s (5 minutes) on Hobby and 800 s on Pro; `"max"` picks the plan's limit at deploy time. Vercel goes silent at the limit but the browser only sees the close 10-15 s later, so the relay closes each socket itself at 285 s (`CITY_CONN_MAX_MS`) with code 4000 after flushing its steps, and the page reconnects at once with its saved player id, keeping its name and totals. Steps the server has not acknowledged are kept on the phone and re-sent after the reconnect, and a watchdog reconnects any socket that has been silent for 3 s. Phones that lock their screen drop and reconnect the same way.
- **Each connection stays on the instance that accepted it.** Phones on different instances share players, presses, totals and the clock only through Redis.
- **Redis command budget.** The free Upstash database allows 500K commands a month and 10K commands a second. Past the monthly limit, commands fail with `ERR max requests limit exceeded`, and the shared state stops updating: no new players, presses or totals.

  How fast the relay uses commands:
  - Each instance with an open socket syncs with Redis every 100 ms while anything in the city changes (anyone walking or pressing tiles, on any instance). It syncs every 500 ms once everything has been still for 3 s, and stops when its last socket closes.
  - Each sync is one Lua script. Upstash bills it as 2 commands, or 3 when it writes.

  | Instance state | Commands a second | Commands an hour |
  | --- | --- | --- |
  | Busy, with players | about 30 | about 108K |
  | Busy, booth screen only | about 20 | about 72K |
  | Quiet | about 4 | about 15K |

  Each `/api/state` request costs 2 to 3 more commands.

  The free 500K covers about 4 to 5 busy hours of one instance, including test runs. A 6-hour event on two busy instances uses about 1.3M commands, about $2.60 on pay-as-you-go ($0.20 per 100K commands). Before the event, switch the database to pay-as-you-go in the Upstash console (Vercel → Storage → the database → Open in Upstash), set a monthly budget such as $10, and watch its Usage tab during a test run.
- **Vercel usage.** An open WebSocket keeps its function instance running. Hobby includes 360 GB-hrs of provisioned memory, 4 h of Active CPU and 1M invocations a month. Many phones share one instance, so a day at the booth uses roughly (instance memory in GB) × (hours) × (instances). Each reconnect counts as an invocation. A Hobby team that goes over its allowance is paused, which pauses all its deployments, so check the Usage page after a test run. Pro bills the same usage on demand instead.
