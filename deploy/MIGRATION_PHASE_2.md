# TIKUM VPS migration — Phase 2

## Scheduler inventory (UTC)

Rebased onto `origin/main` at `abdd169`. All seven cron declarations below are in the unchanged `vercel.json`. The deployed schedules still need confirmation against the active Vercel release.

| Trigger | Schedule | Execution owner during overlap |
|---|---|---|
| Vercel `/api/discovery/jobs/chunked-sync` | `0 4 * * *` | Existing Vercel deployment |
| Vercel `/api/discovery/jobs/targeted-sync` | `0 12 * * *` | Existing Vercel deployment |
| Vercel `/api/discovery/lifecycle/cron` | `0 17 * * *` | Existing Vercel deployment; VPS loop off |
| Vercel `/api/content/scheduler/cron` | `0 2 * * *` | Existing Vercel deployment; VPS publishing loop off |
| Vercel `/api/cron/catalog-refresh` | `0 18 * * *` | Existing Vercel deployment |
| Vercel `/api/cron/archive-past-events` | `5 17 * * *` | Existing Vercel deployment; review overlap with GitHub |
| Vercel `/api/cron/publish-scheduled-blogs` | `0 2 * * *` | Existing Vercel deployment; review overlap with content scheduler and GitHub |
| GitHub Actions automation | `5 17 * * 0`, `0 2 * * 2,5`, `0 20 14,31 * *`, `0 20 1,15 * *` | Existing GitHub workflow calls `--job all` on every scheduled invocation against `TIKUM_BASE_URL`; script cadence determines which archive/scan/publish tasks are due |
| Standalone offer expiry | Every 5 minutes | Off on VPS during overlap; assign one runner before enabling |
| Standalone article publishing | Every minute | Off on VPS during overlap |
| Standalone lifecycle reconciliation | On startup, then every 10 minutes | Off on VPS during overlap |

Before cutover, verify actual active scheduled invocations, overlap, job ownership and the GitHub workflow target; URLs pointing at the apex will follow DNS. Do not simply enable the bundled scheduler: it starts all three internal jobs together. After a job ownership change, check its last successful execution before changing DNS.

## Verification from this worktree

1. `npm ci && npm run build && node --test deploy/phase2.test.cjs` (Node 24; mock endpoints bind only to loopback).
2. On the authorized smoke-test host (Compose v2.24.4+), run from the checked-out repository root. The override removes the production `env_file`, uses a synthetic DB on a private network, and publishes only Nginx at `127.0.0.1:18080`. No PostgreSQL port is published.

   ```bash
   smoke() { docker compose --env-file /dev/null -p tikum-phase3-smoke -f "$PWD/docker-compose.yml" -f "$PWD/deploy/docker-compose.isolated-test.yml" "$@"; }
   smoke config --quiet
   smoke up -d --build --wait
   smoke exec -T nginx nginx -t
   curl -i http://127.0.0.1:18080/api/health
   curl -i http://127.0.0.1:18080/uploads/not-public.pdf
   smoke stop isolated-db
   curl -i http://127.0.0.1:18080/api/health
   smoke down
   ```

   Expect `200 ok` with `PRELAUNCH_LISTING_ONLY`, `404` for `/uploads`, then `503 degraded` after PostgreSQL stops. The smoke database is disposable: stopping it discards its tmpfs. The local evidence tests use synthetic documents, the real Express/Vercel entry point, a synthetic session repository, and a loopback mock of the bucket API; they do not validate hosted Vercel or Supabase.

## Before any production rollout

- Verify the deployed release SHA before integrating this branch. The rebase preserves the 19 upstream commits and does not deploy to Vercel.
- Use a private bucket, server-only credentials, identical encryption keys and signed URL secrets on both revised deployments. Bucket upload limit must include the 28-byte encryption overhead; objects use `application/octet-stream`. Configure access and test denied unauthenticated reads. Inventory prior evidence and recover surviving files before rollout. Legacy paths are supported only where the same files and metadata still exist; an old unchanged Vercel build cannot read the new format. Do not start writing new production objects until the Vercel rollback target is compatible, or use a planned write freeze.
- The old in-process evidence cache is not a durable authorization index. Encrypted bundle manifests are read by ID after a restart; dispute/order and PIC assignments are checked via repositories. Missing or out-of-root legacy files return `404 EVIDENCE_FILE_NOT_FOUND` if metadata and authorization are present. If the old record was never persisted or the blob has disappeared, there is nothing to recover from source code alone. Validate listing reference persistence, retention/anonymization, and legacy-file completeness before cutover. Do not enable automatic object deletion from a bucket lifecycle rule until retention and legal holds have been verified.
- The same adapter and format do not imply identical platform throughput. Verify hosted Vercel request and response limits for the rollout project. Until hosted upload/download limits are proven, restrict overlap to tested sizes or freeze writes; the VPS application limit is up to five files of 5 MiB and can exceed Vercel Function limits.
- Compose publishes only `127.0.0.1:8080`. In this topology Nginx replaces incoming forwarding headers. A separate TLS edge needs an explicit trusted-proxy design before it can preserve real client IP and HTTPS scheme through the inner proxy; do not pass public forwarding headers through unchanged. TLS and production routing are out of scope for Phase 2.