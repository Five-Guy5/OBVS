# Production deployment

## Topology

```
Observer PC                         Server host
Valorant + Overwolf                 OBVS Server
  ow-electron Client  ── wss ──>    /ingest  (gateway :3002 -> :3000)
                                    /admin
                                    /live, /leaderboard, ...
                                    /groups, /status, /logs
  OBS browser sources ── https ──>  /broadcast (gateway :3002 -> :3001)
```

Publish one HTTPS origin to the admin port. The admin server serves the admin panel and overlays and proxies `/broadcast` and `/ingest` internally, so the reverse proxy needs one upstream and WebSocket upgrade support.

## Overwolf

1. Create an Overwolf developer app and copy its dev key into `OW_DEV_KEY`.
2. Install Overwolf on the Observer PC.
3. Run the Client on the same PC as Valorant.
4. Set the Client Server URL to `wss://<host>/ingest`, the admin URL to `https://<host>`, and enter the auth/admin keys from the Server `.env`.
5. Start Valorant; GEP detection triggers automatic logon, or use **Connect**.

## Server

```powershell
npm run build
npm start -w @obvs/server
```

Use `OBVS_HOST=127.0.0.1` when a reverse proxy runs on the same host. Set `OBVS_AUTH_KEY` and `OBVS_ADMIN_KEY` to long random values. Keep `OBVS_DATA_DIR` on persistent storage and back it up; it contains production config, Series, uploaded logos, and logs.

## Caddy

Caddy handles WebSocket upgrades automatically:

```caddy
obvs.example.com {
    reverse_proxy 127.0.0.1:3002
}
```

## nginx

```nginx
server {
    listen 443 ssl;
    server_name obvs.example.com;

    location / {
        proxy_pass http://127.0.0.1:3002;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

The Server's same-origin check accepts the Host or `X-Forwarded-Host`, so preserve one of them. `X-Forwarded-Proto` is not required for the bearer-key admin flow but is useful for proxies and logs.

## OBS

1. Open `https://<host>/admin` and sign in.
2. Select a group and open **Overlays**.
3. Copy each URL into an OBS Browser Source at 1920×1080.
4. Leave the background transparent; do not add custom CSS.
5. The overlay URL needs only `groupCode`; Broadcast uses the same origin's `/broadcast`.

## Security

- Use TLS for every remote admin/Client connection.
- Keep `OBVS_ADMIN_KEY` secret; it is the admin password and Client admin bearer key.
- Rotate keys by editing `.env` and restarting the Server.
- Restrict admin access to trusted networks where possible.
- Do not use `OBVS_ALLOW_INSECURE_URL` outside local development.
- Match Secrets and auth keys are redacted from logs and never appear in Broadcast snapshots.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Admin/overlay routes return `503` | Build the Frontend and set `OBVS_FRONTEND_DIR` if it is not at `Frontend/dist` |
| `/broadcast` or `/ingest` returns `502` | The internal Server processes are not listening on the configured ports |
| Overlay shows `SIGNAL LOST` | Broadcast socket/proxy upgrade is failing; check the reverse proxy WebSocket headers |
| Login returns `401` | Wrong admin key; the key is configured in the Server `.env` |
| Login returns `429` | Too many wrong keys from the same address; wait a minute |
| Client rejects the Server URL | Use `wss://` for remote Servers; `OBVS_ALLOW_INSECURE_URL` is local-only |
| GEP is unavailable | Overwolf is not running, `OW_DEV_KEY` is missing, or Valorant is not running |
| Series delete returns `409` | A Match is still held for the group; reset the Series or delete after Match removal |
| Client log export disabled | No Client log has been uploaded for an active group |

## Data and recovery

- Config and Series are JSON files under `OBVS_DATA_DIR/groups`; corrupt files are renamed, never deleted.
- Uploaded logos are under `OBVS_DATA_DIR/assets`.
- Series corrections and deletions are durable; a failed write is retried.
- Match state is memory-only; after a Server restart the Observer can resume with the stored Match Secret or start a fresh Match.
