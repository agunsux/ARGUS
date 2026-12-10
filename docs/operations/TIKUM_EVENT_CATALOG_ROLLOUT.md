# TIKUM event-catalog rollout

For December 11, 2026 WIB, the inclusive H+7–H+120 catalog window is December 18, 2026 through April 10, 2027. Do not use this window to block access to existing orders.

## Archive ownership

- GitHub Actions `TIKUM Durable Event Archive` is the only dedicated scheduled archive, at 17:05 UTC (00:05 WIB the next day). The production endpoint is `https://tikum.app/api/cron/archive-past-events`; the only repository secret used by this workflow is `CRON_SECRET`. The URL is not a secret or variable in this workflow.
- Remove the old Vercel archive and lifecycle schedules from the deployed legacy project before enabling the GitHub schedule. Repository edits do not verify or change legacy deployment state. Keep `ENABLE_INTERNAL_SCHEDULER=false` on the VPS and do not schedule `scripts/run_automation.js --job all`.
- Confirm that the running `web` container has `CRON_SECRET` without printing it. Run an authenticated `?dryRun=true` first. Stop if the request fails or the returned candidate set differs from expectations.

## Snapshot Kurs BI SEA — December 10, 2026

Source: [Bank Indonesia — Kurs Transaksi BI](https://www.bi.go.id/id/statistik/informasi-kurs/transaksi-bi/Default.aspx), page update December 10, 2026. All four currencies are quoted per unit. Midpoint = `(sell + buy) / 2`. This is a dated audit snapshot, not a live FX configuration.

| Currency | Sell IDR | Buy IDR | Midpoint IDR |
| --- | ---: | ---: | ---: |
| SGD | 14286.90 | 14143.64 | 14215.27 |
| MYR | 4459.64 | 4408.88 | 4434.26 |
| THB | 545.06 | 539.32 | 542.19 |
| PHP | 288.22 | 285.09 | 286.655 |

## Catalog write gates

- Keep the operator payload outside Git. The importer requires event-specific official source pages and reviewed evidence; discovery hostnames alone do not establish provenance.
- Before any apply, confirm a read-only plan by event, city, date and slug. Preserve existing terminal statuses and verified posters. Protect the pre-import snapshot with file mode `0600`.
- Keep Hero candidates unapproved, prohibit resale on non-transferable tickets, and keep below-market deals empty until a qualifying verified listing exists. For below-face-value transfers, the asking price must be strictly below the applicable face value; pricing alone does not establish permitted transfer.
- Pass only the committed import's `INSERT` IDs to `node scripts/backfill-event-posters.js --dry-run --ids=<id1,id2>` and then to the same command with `--apply`. The backfill requires explicit IDs and verified-import markers, skips verified posters, and uses direct official HTTPS images only. Use the shipped SVG fallback otherwise. Do not store media on the VPS.