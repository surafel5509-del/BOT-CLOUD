# BOT-CLOUD architecture notes

## Current state
The Railway service is a control-plane starter. It serves a dashboard and exposes health/status endpoints. It does not execute customer code.

## Initial data model
The PostgreSQL schema in `db/schema.sql` defines users, projects, deployment records and encrypted project-variable storage. It is a schema foundation only; the app does not yet connect to a database or provide public account APIs.

## Security requirements before public signup
- Hash passwords with a modern password-hashing algorithm (Argon2id preferred); never store raw passwords.
- Authenticate every project/deployment request and enforce ownership on every database query.
- Encrypt environment-variable values before persistence; never return values from list/read APIs.
- Keep encryption keys outside the database and source repository.
- Add CSRF protection for cookie sessions, secure cookies, rate limits and email verification.
- Add tenant isolation tests before onboarding external users.

## Worker boundary
A separate worker service must receive authenticated, narrowly scoped jobs from the control plane. Customer containers must not receive the Docker socket, control-plane credentials, database credentials or other tenants' secrets. Apply CPU, memory, disk, process and network limits. Deployment actions must remain disabled until this boundary is implemented and tested.

## Next implementation sequence
1. Add PostgreSQL connection/migrations and tenant-scoped repository layer.
2. Implement signup/login/session handling and authorization tests.
3. Add GitHub OAuth with least-privilege repository access.
4. Build an isolated worker prototype and lifecycle API.
5. Add logs, restart/stop, quotas and billing.
