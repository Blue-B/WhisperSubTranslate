# Update worker

A Cloudflare Worker with a D1 database. The app calls it at most once per day at startup, instead of the GitHub API:

- `GET /v1/update?v=<version>&os=<platform>&arch=<arch>&lang=<ui-lang>&id=<install-id>` stores one row per install per UTC day (`install_id, day, version, os, arch, lang`) and returns the latest release's `tag_name`, `name`, `html_url` and the Windows zip and `.sha256` assets. The GitHub answer is cached for 10 minutes. The request IP is not read or stored. Requests with an invalid or missing id are answered without a row.
- `GET /v1/stats?from=YYYY-MM-DD&to=YYYY-MM-DD` with `Authorization: Bearer <STATS_TOKEN>` returns daily and monthly active installs and version, OS and language breakdowns (default: the last 30 days).

If the worker fails, the app asks the GitHub API directly and sends no id.

## Deploy

Requires a Cloudflare account. From this folder:

```sh
npx wrangler login
npx wrangler d1 create wst-usage            # paste the printed database_id into wrangler.toml
npx wrangler d1 migrations apply wst-usage --remote
npx wrangler secret put STATS_TOKEN         # a long random string
npx wrangler deploy                         # prints https://wst-update.<subdomain>.workers.dev
```

`UPDATE_ENDPOINT` in `src/main/ipc/settings.js` must match the deployed URL (no trailing slash).

Local test without an account: `npx wrangler d1 migrations apply wst-usage --local`, then `npx wrangler dev` with `STATS_TOKEN=test` in a `.dev.vars` file.

Read the numbers:

```sh
curl -H "Authorization: Bearer $STATS_TOKEN" "https://wst-update.<subdomain>.workers.dev/v1/stats?from=2026-12-01&to=2026-12-31"
```
