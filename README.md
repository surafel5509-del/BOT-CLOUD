# BOT-CLOUD

BOT-CLOUD is a private, single-owner control plane for managing Python and Node.js bot projects.

## Implemented in the control plane

- Responsive mobile-first owner dashboard with Overview, Projects, Activity and Settings views.
- Single-owner login; public registration is disabled.
- Signed expiring HttpOnly session cookies, SameSite protection, origin checks, CSRF checks and in-memory login throttling.
- Create, list and delete project metadata for Python and Node.js projects.
- Connect a public GitHub repository and branch to a project.
- Store and delete project environment variables encrypted at rest with AES-256-GCM. Secret values are not returned by project APIs.
- Deployment history records and owner-only Deploy, Restart, Stop, status-refresh and Logs API routes.
- Authenticated HTTPS worker adapter with request timeouts and response validation.
- Health and capability status endpoints.
- Node test suite and GitHub Actions workflow.

## Important: what is not deployed yet

The isolated worker service is **not** provisioned. Therefore real customer code execution and real Deploy/Restart/Stop/Logs are unavailable until a separate security-reviewed worker implements the contract in [docs/worker-api.md](docs/worker-api.md).

Do not run submitted customer code in the control-plane process. Do not expose the Docker socket, run privileged containers, or execute user-supplied shell commands on the control plane. The worker needs a dedicated host/pool, strong isolation (gVisor/Firecracker-class), resource quotas, egress controls and independent security review.

## Railway environment variables

Set these on the BOT-CLOUD control-plane service. Never put real values in GitHub.

- `ADMIN_EMAIL`: the one email address allowed to sign in.
- `ADMIN_PASSWORD`: strong password of at least 14 characters.
- `SESSION_SECRET`: at least 32 random bytes encoded as text.
- `APP_ENCRYPTION_KEY`: exactly 32 random bytes encoded as base64 or 64 hexadecimal characters.
- `BOT_CLOUD_DATA_DIR`: set to `/data` only after attaching a persistent Railway volume at `/data`.
- `WORKER_API_URL`: HTTPS URL of a separately deployed compatible worker. Leave unset until one exists.
- `WORKER_API_TOKEN`: strong worker bearer token of at least 32 bytes. Leave unset until the worker is secured.

Generate independent secrets on a trusted computer:

```bash
openssl rand -base64 32
```

Keep a secure backup of `APP_ENCRYPTION_KEY`. Losing it makes saved secrets unreadable.

## Storage

The current project store is a serialized JSON file on the service filesystem. It is safe for the current single-instance alpha only. Railway's container filesystem is not persistent; project records, deployment history and encrypted variables may be lost on redeploy unless a persistent volume is attached and `BOT_CLOUD_DATA_DIR=/data` is configured. Multiple replicas are not supported with this file store.

No database or persistent volume has been provisioned. Attach durable storage or migrate to a dedicated database before using this for important projects.

## Run locally

```bash
cp .env.example .env
npm test
npm start
```

Node.js 20+ is required. The server listens on `0.0.0.0:$PORT` (defaults to port 8080).

## API

- `GET /api/health`
- `GET /api/status`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/auth/logout`
- `GET /api/projects`
- `POST /api/projects`
- `DELETE /api/projects/:id`
- `POST /api/projects/:id/variables`
- `DELETE /api/projects/:id/variables/:name`
- `POST /api/projects/:id/deploy`
- `GET /api/projects/:id/deployments`
- `GET /api/deployments`
- `GET /api/deployments/:id`
- `POST /api/deployments/:id/restart`
- `POST /api/deployments/:id/stop`
- `GET /api/deployments/:id/logs`

Public signup is deliberately disabled. Billing is not implemented.
