# BOT-CLOUD

BOT-CLOUD is an early-stage bot hosting platform.

## Current foundation

- Node.js HTTP server (Node 20+)
- Responsive dashboard
- `GET /api/health` health check
- `GET /api/status` platform capability status
- `GET /api/db-status` safe PostgreSQL connectivity check
- PostgreSQL connection-pool adapter (`db.js`)

## Run locally

```bash
npm start
```

The app listens on `0.0.0.0:$PORT` (defaults to port 3000).

## Deployment safety

The dashboard is a control plane only. It does **not** execute customer-supplied code.
Before enabling deployments, add a separate worker system with strong isolation, CPU/RAM/disk limits, restricted networking, secret management, and authenticated control-plane-to-worker communication.

## Roadmap

1. Authentication and user accounts
2. Projects and GitHub repository connection
3. Secure isolated workers
4. Deployment lifecycle, logs, environment variables and usage limits
5. Billing and plans


## Database foundation

A PostgreSQL schema starter is available at `db/schema.sql`. It defines users, projects, deployment records and encrypted project-variable storage. The current server does not yet connect to PostgreSQL or expose signup/login APIs.

For local configuration, copy `.env.example` to `.env` and set `DATABASE_URL` only in your local environment. Never commit real credentials.

See [docs/architecture.md](docs/architecture.md) for the security requirements and implementation sequence. Customer deployments remain disabled until authenticated tenant isolation and separate secure workers are implemented.
