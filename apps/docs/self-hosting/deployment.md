# Deployment

LLM Lens ships as one Docker image, `ghcr.io/wgorzawski/llm-lens`, that runs either the API or the web app depending on its command. SQLite is the only storage, so there is no database server to run.

## Docker Compose

The [Quick start](/guide/quick-start) downloads just the compose file. With a clone of the repository:

```bash
git clone https://github.com/wgorzawski/llm-lens.git && cd llm-lens
cp .env.docker.example .env     # set JWT_SECRET (openssl rand -hex 32) and your URLs
docker compose up -d            # pin a version with LLM_LENS_VERSION=0.1.0 in .env

# or build the image from source
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

The compose file defines two services from the same image:

| Service | Command | Port | Notes |
|---|---|---|---|
| `api` | `api` | `API_PORT` (default 3001) | Reads `.env`, mounts the `llmlens-data` volume at `/data`, health check on `/health` |
| `web` | `web` | `WEB_PORT` (default 3000) | Starts after the API is healthy |

The image sets `DATABASE_URL=file:/data/llm-lens.db`, `UPLOADS_DIR=/data/uploads` and `BACKUP_DIR=/data/backups`, so the database, uploads and daily backups all live in the `llmlens-data` volume. The container runs as the `node` user.

The web service gets its settings from the same `.env`:

- `PUBLIC_API_URL` becomes `NUXT_PUBLIC_API_BASE` (`<PUBLIC_API_URL>/api`), the API address the browser uses.
- `NUXT_API_BASE_SERVER` is `http://api:3001/api`, how the web server reaches the API during server-side rendering.
- `REGISTRATION_ENABLED` is passed as `NUXT_PUBLIC_REGISTRATION_ENABLED` to hide the sign-up links.

You can run a single part with `docker run`:

```bash
docker run -p 3001:3001 -v llmlens:/data -e JWT_SECRET=... ghcr.io/wgorzawski/llm-lens api
docker run -p 3000:3000 -e NUXT_PUBLIC_API_BASE=http://localhost:3001/api ghcr.io/wgorzawski/llm-lens web
```

## Production checklist

| Setting | Why |
|---|---|
| `JWT_SECRET` | Random, at least 32 characters (`openssl rand -hex 32`). The API refuses to start without it. Changing it signs everyone out. |
| `REGISTRATION_ENABLED=false` (API) and `NUXT_PUBLIC_REGISTRATION_ENABLED=false` (web) | Invite-only after the owner account. The compose file sets the web side from `REGISTRATION_ENABLED`. |
| `DEFAULT_RETENTION_DAYS=0` | Keep traces forever. Each organization can change its own in Settings. |
| `BACKUP_DIR`, `BACKUP_KEEP_DAYS` | Daily SQLite snapshot and how many to keep. Copy them off the server too. |
| `CORS_ORIGINS` | The web app's URL. Empty allows any origin. |
| `PUBLIC_API_URL`, `API_URL`, `FRONTEND_URL` | Public URLs. `API_URL` builds OAuth callback URLs, `FRONTEND_URL` builds invite and dashboard links. |
| `TRUST_PROXY` | Needed behind a reverse proxy, see below. |
| `SMTP_*` | E-mail for alerts, digests and sign-in notifications. |
| `PRICING_FILE` | Prices for fine-tunes and self-hosted models, see [Providers and pricing](/guide/providers#custom-prices-pricing-file). |
| One API key per app and environment, `write` scope only | A leaked key can then only add traces. |

All variables are listed in [Configuration](/self-hosting/configuration).

## Reverse proxy

Behind Caddy, nginx, Traefik or Cloudflare, serve the web app and the API on two hostnames and set these in `.env`:

```bash
PUBLIC_API_URL=https://api.llmlens.example.com
API_URL=https://api.llmlens.example.com
FRONTEND_URL=https://llmlens.example.com
CORS_ORIGINS=https://llmlens.example.com
TRUST_PROXY=1
```

`TRUST_PROXY` makes the API read the client address from `X-Forwarded-For`, so rate limits and session IPs are the real ones. It accepts:

- `true`, to trust the proxy chain,
- a number of proxy hops (`1` for a single proxy),
- or comma-separated IPs or CIDRs of the proxies.

Leave it unset (the default is off) when the API is exposed directly, otherwise clients can spoof their IP.

The API only needs to be reachable by the browser and by the SDKs that send traces. Request bodies are limited to `BODY_LIMIT_MB` (default 10), so make sure your proxy allows at least that much.

If you use Google or GitHub sign-in, register `<API_URL>/api/auth/google/callback` and `<API_URL>/api/auth/github/callback` as the redirect URLs.

## Without Docker

You need Node.js 24 or newer and pnpm 11 or newer.

```bash
git clone https://github.com/wgorzawski/llm-lens.git && cd llm-lens
pnpm install
pnpm -r build
cp apps/api/.env.example apps/api/.env   # set JWT_SECRET at minimum

node apps/api/dist/index.js              # API on :3001 (run it from apps/api)
node apps/web/.output/server/index.mjs   # web on :3000
```

Run both under a process manager. The repository's `ecosystem.config.cjs` and `deploy.sh` show a PM2 setup that runs several instances side by side on one small VPS. The web server listens on `PORT` (or `NITRO_PORT`), so set `PORT=3000` for it if the API's `PORT` is in the same environment. The SQLite database is created at `./llm-lens.db` (override with `DATABASE_URL`) on first run.

For a development setup, see the README: `pnpm --filter @llm-lens/api dev` and `pnpm --filter @llm-lens/web dev`.

## Backups

Set `BACKUP_DIR` and the API writes a consistent snapshot of the SQLite database once a day, using `VACUUM INTO`. It keeps serving while this happens, and no cron job is needed.

- The check runs when the API starts and then every hour. A snapshot is written if today's does not exist yet.
- Files are named `llm-lens-YYYY-MM-DD.db` (UTC date), written under a temporary name and renamed when complete.
- `BACKUP_KEEP_DAYS` (default `14`) controls how many days are kept. Older `llm-lens-*.db` files in the folder are deleted.
- In the Docker image `BACKUP_DIR` is `/data/backups`, so backups are on by default and sit in the same volume as the database. Copy them off the server too, a volume on the same disk is not a backup.
- Outside Docker backups are off until you set `BACKUP_DIR`.

To restore, stop the API, copy a snapshot over the database file (`/data/llm-lens.db` in Docker) and start it again.

Uploads (avatars and organization logos, in `UPLOADS_DIR`) are not part of the SQLite snapshot.

## Retention

Each organization has a retention period in days. The API deletes older traces once a day (and once at startup).

- The default for new organizations comes from `DEFAULT_RETENTION_DAYS`. Without the variable it is `7`. The example `.env` for Docker sets it to `0`.
- `0` means keep forever.
- Admins and owners change their organization's value in **Settings -> Data retention** (up to 3650 days).

Changing `DEFAULT_RETENTION_DAYS` does not change organizations that already exist.

## Upgrading

Images are published to GHCR by the `Docker image` workflow when a `v*` tag is pushed, as `ghcr.io/wgorzawski/llm-lens` with these tags:

- `<version>` and `<major>.<minor>`, for example `0.1.0` and `0.1`
- `latest`, which points at the newest release

Builds from `master` run in CI to catch a broken Dockerfile but are not pushed. The `@llm-lens/instrument` SDK is published to npm separately when a GitHub release is published.

To upgrade:

```bash
# in .env, optionally: LLM_LENS_VERSION=0.2.0
docker compose pull
docker compose up -d
```

Take a backup first, or check that a recent one exists in `BACKUP_DIR`. The API creates and updates its tables on startup, so there is no separate migration step.

## Health check

`GET /health` on the API (not under `/api`) returns `{"status":"ok"}` when the database answers and `503` otherwise. The compose file uses it for the container health check.
