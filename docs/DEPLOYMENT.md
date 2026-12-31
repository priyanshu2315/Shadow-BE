# Deploy Shadow

This repository is the backend. The React frontend is a separate project. The supplied Docker Compose stack runs PostgreSQL, persistent Redis, migrations, the API and the worker on one Linux host. The API binds to localhost; put an HTTPS reverse proxy in front of it. No cloud account has been provisioned by this repository.

## Prepare the host

For a free cloud option, use an Oracle Cloud Always Free Ampere A1 VM with Ubuntu ARM64, within the free allowance shown in your account. As checked on 28 December 2026, Oracle documents 2 OCPUs and 12 GB total memory, plus 200 GB of block storage. Capacity can be unavailable and idle instances can be reclaimed; this is not guaranteed unattended uptime. See [Oracle's current limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm). The CI images include ARM64 and AMD64 builds. Start with one simultaneous meeting and measure resource usage.

Render's free web services sleep after inactivity and free background workers are not offered, so they do not fit the scheduled meeting worker. See [Render free services](https://render.com/docs/free).

Install Docker Engine with Compose, copy the repository to the host and run `npm run deploy:init` with Node.js installed. This creates `.env.server` with unique secrets and refuses to overwrite an existing file. Back up that file privately: losing the encryption key loses access to stored Bridge credentials and meeting links.

Set these values in `.env.server`:

- `SHADOW_FRONTEND_URL`: the deployed frontend's HTTPS origin, without a trailing slash.
- `SHADOW_EMAIL_FROM`, `SHADOW_SMTP_HOST`, `SHADOW_SMTP_PORT`, `SHADOW_SMTP_USER`, `SHADOW_SMTP_PASSWORD`: the production mail service. Signup requires email verification.
- `SHADOW_UI_FILE=/app/controls/bridge.json`: copy the existing reviewed `.tmp/bridge-ui.json` to `deploy/controls/bridge.json`. These are selectors, not credentials.
- `SHADOW_REQUIRE_AGENT_NAME`: defaults to `true`. Set to `false` only when using the externally verified label with controls that cannot read that name, as in the current local configuration.
- `SHADOW_REQUIRE_AGENT_CLAIM`: use `true` once Bridge issues the agent claim. The current rollout accepts a missing claim with `false`; explicit non-agent claims are rejected.
- Keep `SHADOW_EXECUTION_ENABLED=false` until the services and test account are ready.

The stack uses its own database and does not copy development data. Keep production configuration and `deploy/controls/bridge.json` off source control. Quote Compose environment values containing dollar signs with single quotes.

## Build and start

### Publish images from GitHub

In the repository, open **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | Value |
| --- | --- |
| `DOCKER_USERNAME` | Your Docker Hub username |
| `DOCKER_PASSWORD` | A Docker Hub access token with Read & Write permissions; use this in place of your account password |

Create one Docker Hub repository named `shadow-be` in that namespace. Every push runs the tests, then publishes the application image for Linux AMD64 and ARM64 with `sha-<full commit SHA>`. Pushes to the default branch also publish the release tag, a number such as `12`. **Raise it before every push** in [ci.yml](../.github/workflows/ci.yml) (`tags="$tags ..."`), or the new image replaces the old one. The frontend has its own workflow with `IMAGE_TAG`; keep both numbers the same. Pull requests test and build without publishing. This image runs both the API and worker. The same repository also receives the migration image, tagged `migrate-sha-<full commit SHA>` and, on the default branch, `migrate-<release tag>`.

Application environment values belong in `.env.server` on the host and are injected into both running containers by Compose. The image does not contain `.env`, database passwords, JWT/encryption keys, SMTP credentials or Bridge tokens. Docker Hub credentials are used only for the registry login. Do not add application secrets as Docker build arguments or `ENV` lines: they remain recoverable from the image. The full server configuration template is [deploy/server.env.example](../deploy/server.env.example).

GitHub Actions builds and Docker Hub publishing use their account quotas; keep within your plan's included limits. This workflow publishes images only, and does not provision a VM or automatically update a running server.

### Start using published images

Prepare `.env.server` and the controls file as above, then set these two values in `.env.server`:

```dotenv
SHADOW_IMAGE=your-docker-id/shadow-be
SHADOW_VERSION=RELEASE_TAG
```

Use the release tag or the `sha-…` tag of a successful workflow run. The host needs no source checkout, only these files in the same layout as the repository: `compose.yaml`, `deploy/init-db.sql`, `deploy/controls/bridge.json` and `.env.server`. Sign in with `docker login` if the repository is private, then run:

```sh
docker compose --env-file .env.server config --quiet
docker compose --env-file .env.server pull
docker compose --env-file .env.server run --rm --no-deps api npm run deploy:check -- --browser
docker compose --env-file .env.server up -d --no-build
docker compose --env-file .env.server ps
curl --fail http://127.0.0.1:4000/api/health/ready
```

For subsequent releases, back up the database, copy any changed `compose.yaml` or `deploy/init-db.sql`, change `SHADOW_VERSION` to the new tag, then repeat pull and up. Preserve the other `.env.server` values so database passwords and encryption keys continue to match.

### AI summaries

1. Create a key at <https://console.groq.com/keys>.
2. Add it to `.env.server` as `SHADOW_GROQ_API_KEY=...`. `compose.yaml` passes it to the API and the worker as `GROQ_API_KEY`. If the copy of `compose.yaml` on the server is older, add `GROQ_API_KEY: ${SHADOW_GROQ_API_KEY:-}` under its `environment:`.
3. Run `docker compose --env-file .env.server up -d`. It recreates both containers; `restart` does not load new values.
4. Check both. This prints only `yes` or `no`:

```sh
docker compose --env-file .env.server exec api node -e "console.log(process.env.GROQ_API_KEY ? 'yes' : 'no')"
docker compose --env-file .env.server exec worker node -e "console.log(process.env.GROQ_API_KEY ? 'yes' : 'no')"
```

Without the key, "Generate AI summary" is disabled and says why. Calls that ended without a summary can get one later with **Create summary** on their page, if their text was saved.

### Build directly on the host

Run from the repository directory:

```sh
docker compose --env-file .env.server config --quiet
docker compose --env-file .env.server build
docker compose --env-file .env.server run --rm --no-deps api npm run deploy:check -- --browser
docker compose --env-file .env.server up -d
docker compose --env-file .env.server ps
curl --fail http://127.0.0.1:4000/api/health/ready
```

The preflight validates configuration, the controls schema and a local Chromium launch. It does not contact Bridge, join a room, check SMTP or alter a database. Readiness checks database-backed worker heartbeat and the API's Redis connection; a 503 means scheduling is degraded. Allow about a minute for startup.

Use an HTTPS reverse proxy that supports WebSockets. For example, with Caddy on the host, replace the example domain in this configuration with the actual API domain:

```caddyfile
api.example.com {
    reverse_proxy 127.0.0.1:4000
}
```

Point DNS to the host and allow inbound HTTP/HTTPS for the proxy. PostgreSQL and Redis are not published to host ports. `SHADOW_PROXY_HOPS=1` assumes exactly one trusted proxy before the API; adjust it to the actual network path. Configure the separate frontend to use the API's HTTPS address and verify Socket.IO updates through that address.

### One server without a domain (frontend included)

The `web` profile of `compose.yaml` adds the frontend image on `127.0.0.1:8080`. Install nginx on the host with [deploy/nginx.conf](../deploy/nginx.conf): it serves port 80 and sends `/api/` and `/socket.io/` to the API and everything else to the frontend, so the browser uses one address and CORS needs no extra origin. Set these in `.env.server`:

```dotenv
SHADOW_FRONTEND_URL=http://YOUR_SERVER_IP
SHADOW_FE_IMAGE=your-docker-id/shadow-fe
SHADOW_FE_VERSION=YOUR_FRONTEND_TAG
```

Build the frontend image with `VITE_API_URL=http://YOUR_SERVER_IP/api`: Vite writes it into the JavaScript, so a new address needs a new image. Build it for the host's architecture (AMD64 for t3 instances). Add `--profile web` to the pull and up commands above. Plain HTTP sends passwords and session tokens unencrypted: use it only for testing, and move to a domain with HTTPS before real users sign in.

## Verify scheduled execution

Register a test Shadow account, receive its verification email, sign in and connect the dedicated Bridge agent token. Set `SHADOW_EXECUTION_ENABLED=true`, then run `docker compose --env-file .env.server up -d` to recreate the API and worker with the new value.

Schedule a short permitted room. Close the scheduling computer and observe from another device: one agent participant, muted microphone and camera, departure at the scheduled end, and an accurate persisted call result. Repeat with worker restart and an explicit Leave now. The user's agent-name observation on 28 December 2026 is recorded in [release status](RELEASE_STATUS.md); it does not substitute for the cloud scheduling check.

## Operate and recover

Inspect `docker compose --env-file .env.server logs --tail=100 api worker` and monitor `/api/health/ready`. Setting execution to false prevents new joins; use Leave now to end an active call. `docker compose --env-file .env.server stop worker` closes the worker's browsers and allows recovery when restarted.

Back up PostgreSQL with the host's normal scheduled backup service using `pg_dump -Fc` inside the postgres container. Back up `.env.server` separately and restrict access to both. Test restoring to a separate instance before relying on backups. Preserve the `pgdata` and `redisdata` volumes; `down -v` destroys them.

For an update, take a database backup, build the new image and run `up -d`. Review migrations before applying them; rolling back an image does not undo a database migration. `SHADOW_VERSION` can label releases for repeatable image selection. A single host remains a single point of failure.
