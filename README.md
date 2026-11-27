# BOT-CLOUD

BOT-CLOUD is a private, single-owner bot-hosting control-panel foundation.

## Implemented

- Node.js 20+ HTTP server and responsive owner dashboard.
- Single-owner login configured with Railway environment variables; public signup is disabled.
- Signed, expiring HttpOnly session cookies, SameSite protection, origin checks, CSRF checks for state-changing requests, and in-memory login throttling.
- Project creation, listing, and deletion for Python and Node.js project metadata.
- Project environment variables encrypted at rest with AES-256-GCM. Secret values are never returned by the API after saving.
- Health and capability status endpoints.
- Automated tests for the local project store and disabled public signup.

## Configure the owner login

Set these variables on the BOT-CLOUD Railway service. Do not put real values in GitHub:

- `ADMIN_EMAIL`: the one email address allowed to sign in.
- `ADMIN_PASSWORD`: a strong password of at least 14 characters.
- `SESSION_SECRET`: at least 32 random bytes encoded as text.
- `APP_ENCRYPTION_KEY`: exactly 32 random bytes encoded as base64 or 64 hexadecimal characters.
- `BOT_CLOUD_DATA_DIR`: optional data directory. Use `/data` when a persistent Railway volume is attached at `/data`.

Example key generation on a trusted computer:

```bash
openssl rand -base64 32
```

Generate separate random values for `SESSION_SECRET` and `APP_ENCRYPTION_KEY`. Keep a secure backup of the encryption key: losing it makes saved project secrets unreadable.

## Run locally

```bash
cp .env.example .env
npm install
npm test
npm start
``

The server listens on `0.0.0.0:$PORT` (defaults to port 8080).

## Important storage limitation

The current project store writes JSON to the service filesystem. Railway's container filesystem is not a substitute for a persistent volume; project records and encrypted variables may be lost on redeploy unless a persistent volume is attached and `BOT_CLOUD_DATA_DIR=/data` is configured. No database or volume has been created.

## Deployment and worker limitations

Actual Python/Node customer code execution is intentionally disabled. The current Railway service is the control plane, not a secure multi-tenant worker. It does not yet have:
- A separate isolated worker pool with CPU, memory, disk and network restrictions.
- A Railway deployment API credential or worker-control credential.
- Real deploy/restart/stop operations or customer runtime logs.
- Persistent storage provisioned for project records.
- Billing, plan enforcement, usage metering, or payment integration.

Do not enable customer code execution inside this web service, expose the Docker socket, or execute shell commands supplied by users. A production deployment engine must use a separate hardened worker architecture and authenticated control-plane-to-worker communication.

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

Public signup is deliberately disabled.
