# Authentication MVP

Routes:
- POST /api/auth/signup — create an account
- POST /api/auth/login — start a session
- GET /api/auth/me — return the current user
- POST /api/auth/logout — end a session (requires X-CSRF-Token header matching the readable CSRF cookie)

Requirements:
1. Apply db/schema.sql, then db/migrations/002_auth_sessions.sql.
2. Configure DATABASE_URL in Railway service variables. Never commit it.
3. Set NODE_ENV=production so the session cookie uses Secure and the __Host- prefix.
4. Serve over HTTPS only.
5. Add email verification, password reset, account lockout backed by a shared store, audit logging, and security review before public launch.

Passwords are hashed using Node's scrypt. Session tokens are random, stored only as SHA-256 hashes, and issued as HttpOnly SameSite=Strict cookies. CSRF uses a separate SameSite=Strict cookie and request header for logout. The in-process rate limiter is best-effort only and is not sufficient across multiple instances.

This MVP does not yet provide project APIs or authorize customer deployments. Keep those features disabled until tenant-scoped authorization and isolated workers are implemented and tested.
