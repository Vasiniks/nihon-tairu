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
