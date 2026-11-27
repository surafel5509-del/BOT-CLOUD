# Isolated Worker API contract

The BOT-CLOUD control plane deliberately does not execute customer code. It calls a separate worker service over HTTPS.

## Control-plane variables

Set these on the BOT-CLOUD Railway service only after deploying and securing a compatible worker:

- `WORKER_API_URL`: HTTPS base URL of the worker API (no trailing slash).
- `WORKER_API_TOKEN`: at least 32 bytes of high-entropy secret material. It must match the worker's bearer token.

Do not commit either value to GitHub. Keep the worker API private behind an IP allowlist or private network where possible. Never expose a Docker socket to the public internet.

## Required worker routes

All routes except `GET /health` must require:

```
Authorization: Bearer <WORKER_API_TOKEN>
Content-Type: application/json
```

### POST /v1/deployments

Request:

```json
{
  "id": "BOT-CLOUD project UUID",
  "name": "My bot",
  "runtime": "python",
  "repositoryUrl": "https://github.com/owner/repository",
  "branch": "main",
  "variables": {
    "BOT_TOKEN": "secret"
  }
}
```

The `variables` object contains decrypted secrets. Accept it only over authenticated TLS, never log it, and never return it. Validate the repository URL and branch again on the worker. The worker must create a fresh isolated runtime with hard CPU, memory, process, disk and time limits. Require a sandbox such as gVisor or an equivalent stronger isolation boundary; do not run submitted code in the worker API process itself.

Response:

```json
{
  "deploymentId": "worker-generated-unique-id",
  "status": "queued",
  "url": null
}
```

### GET /v1/deployments/:id

Return `status`, optional `url`, and optional short `message`.

### POST /v1/deployments/:id/restart

Restart the selected bot and return its new `status`.

### POST /v1/deployments/:id/stop

Stop the selected bot and return its `status`.

### GET /v1/deployments/:id/logs

Return at most the latest 500 lines:

```json
{
  "lines": [
    { "timestamp": "2026-11-27T12:00:00.000Z", "stream": "stdout", "message": "Bot started" }
  ]
}
```

Never return environment variables, access tokens, internal host paths, Docker metadata or worker credentials in logs or errors. Redact known secrets before returning logs.

## Required production controls

- Worker API must use HTTPS, strong bearer-token authentication, request-size limits and rate limits.
- Worker must verify every project/repository field independently; do not trust the control plane's validation alone.
- Do not mount the Docker socket into customer containers, expose privileged mode, or run containers as root.
- Use a dedicated host or isolated worker pool with gVisor/Firecracker-class sandboxing, CPU/memory/PID/disk quotas, per-project storage, egress filtering, and no inbound ports by default.
- Never execute user-supplied shell commands on the worker host.
- Store worker state on persistent storage and protect it with backups.
- Keep worker and control-plane secrets separate. Rotate the worker token if it is exposed.

This contract is an integration boundary, not a deployed worker. Real Deploy/Restart/Stop/Logs become available only after a separately hosted, security-reviewed worker implements these routes.
