# TIKUM VPS migration — Phase 2

## Scheduler inventory (UTC)

The branch is based on local `main` at `1096bb7`. Its Vercel manifest has five cron jobs. The last two rows marked “later baseline” were seen on the audited branch and `origin/main`, not on this branch. Do not edit Vercel configuration as part of this phase.

| Trigger | Schedule | Execution owner during overlap |
|---|---|---|
| Vercel chunked discovery sync | `0 4 * * *` | Existing Vercel deployment |
| Vercel targeted discovery sync | `0 12 * * *` | Existing Vercel deployment |
| Vercel lifecycle sweep | `0 17 * * *` | Existing Vercel deployment; VPS loop off |
| Vercel content scheduler | `0 2 * * *` | Existing Vercel deployment; VPS publishing loop off |
| Vercel catalog refresh | `0 18 * * *` | Existing Vercel deployment |
| Vercel archive (later baseline) | `5 17 * * *` | Vercel if configured; review overlap with GitHub |
| Vercel blog publish (later baseline) | `0 2 * * *` | Vercel if configured; review overlap with content scheduler and GitHub |
| GitHub Actions automation | `5 17 * * 0`, `0 2 * * 2,5`, `0 20 14,31 * *`, `0 20 1,15 * *` | Existing GitHub workflow calls `--job all` on every scheduled invocation against `TIKUM_BASE_URL`; script cadence determines which archive/scan/publish tasks are due |
| Standalone offer expiry | Every 5 minutes | Off on VPS during overlap; assign one runner before enabling |
| Standalone article publishing | Every minute | Off on VPS during overlap |
| Standalone lifecycle reconciliation | On startup, then every 10 minutes | Off on VPS during overlap |

Before cutover, verify actual active scheduled invocations, overlap, job ownership and the GitHub workflow target; URLs pointing at the apex will follow DNS. Do not simply enable the bundled scheduler: it starts all three internal jobs together. After a job ownership change, check its last successful execution before changing DNS.

## Verification from this worktree

1. `npm ci && npm run build && node --test deploy/phase2.test.cjs` (Node 24; mock endpoints bind only to loopback).
2. With Docker installed, prepare a dedicated env file with an **isolated PostgreSQL** connection and no live credentials. Set `TIKUM_ENV_FILE` to that file, then run `docker compose config --quiet`, `docker compose build`, `docker compose up -d`, and `docker compose exec nginx nginx -t`.
3. `curl -fsS http://127.0.0.1:8080/api/health` should return `200`, `status: ok`, and `mode: PRELAUNCH_LISTING_ONLY`; an unreachable DB returns `503 degraded`. `curl -i http://127.0.0.1:8080/uploads/not-public.pdf` must return `404`. Use synthetic documents only. The checked-in test suite exercises the Storage API contract with a loopback mock, not actual Supabase.

## Before any production rollout

- Verify the deployed release SHA before integrating this branch. Review the 19 commits between the local base and the cached `origin/main` ref. No branch integration or Vercel deployment is done in Phase 2.
- Use a private bucket, server-only credentials, identical encryption keys and signed URL secrets on both revised deployments. Bucket upload limit must include the 28-byte encryption overhead; objects use `application/octet-stream`. Configure access and test denied unauthenticated reads. Inventory prior evidence and recover surviving files before rollout. Legacy paths are supported only where the same files and metadata still exist; an old unchanged Vercel build cannot read the new format. Do not start writing new production objects until the Vercel rollback target is compatible, or use a planned write freeze.
- The old in-process evidence cache is not a durable authorization index. Encrypted bundle manifests are read by ID after a restart. Validate listing reference persistence, dispute lookup across instances, retention/anonymization, and legacy-file completeness before cutover. Do not enable automatic object deletion from a bucket lifecycle rule until retention and legal holds have been verified.
- Compose publishes only `127.0.0.1:8080`. In this topology Nginx replaces incoming forwarding headers. A separate TLS edge needs an explicit trusted-proxy design before it can preserve real client IP and HTTPS scheme through the inner proxy; do not pass public forwarding headers through unchanged. TLS and production routing are out of scope for Phase 2.