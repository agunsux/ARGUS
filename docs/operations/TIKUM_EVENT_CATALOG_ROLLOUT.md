# TIKUM event-catalog rollout

For December 11, 2026 WIB, the inclusive H+7–H+120 catalog window is December 18, 2026 through April 10, 2027. Do not use this window to block access to existing orders.

## Archive ownership

- GitHub Actions `TIKUM Durable Event Archive` is the only dedicated scheduled archive, at 17:05 UTC (00:05 WIB the next day). The production endpoint is `https://tikum.app/api/cron/archive-past-events`; the only repository secret used by this workflow is `CRON_SECRET`. The URL is not a secret or variable in this workflow.
- Remove the old Vercel archive and lifecycle schedules from the deployed legacy project before enabling the GitHub schedule. Repository edits do not verify or change legacy deployment state. Keep `ENABLE_INTERNAL_SCHEDULER=false` on the VPS and do not schedule `scripts/run_automation.js --job all`.
- Confirm that the running `web` container has `CRON_SECRET` without printing it. Run an authenticated `?dryRun=true` first. Stop if the request fails or the returned candidate set differs from expectations.

## Snapshot Kurs BI SEA — December 8, 2026

Operator-supplied midpoint in IDR per unit, calculated as `(sell + buy) / (2 × quoted unit)`. These are rollout inputs pending independent reconciliation with the dated Bank Indonesia **Kurs Transaksi BI** buy/sell rows. Do not treat them as a live FX configuration or reconstruct buy/sell quotes from a midpoint.

| Currency | IDR per unit |
| --- | ---: |
| SGD | 14215.425 |
| MYR | 4415.035 |
| THB | 544.015 |
| PHP | 286.675 |

## Catalog write gates

- Keep the operator payload outside Git. The importer requires event-specific official source pages and reviewed evidence; discovery hostnames alone do not establish provenance.
- Before any apply, confirm a read-only plan by event, city, date and slug. Preserve existing terminal statuses and verified posters. Protect the pre-import snapshot with file mode `0600`.
- Keep Hero candidates unapproved, prohibit resale on non-transferable tickets, and keep below-market deals empty until a qualifying verified listing exists. For below-face-value transfers, the asking price must be strictly below the applicable face value; pricing alone does not establish permitted transfer.
- Scope poster backfill to rows inserted by the import, with direct verified official HTTPS images only. Use the shipped SVG fallback otherwise. Do not store media on the VPS.