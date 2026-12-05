# Update worker

A Cloudflare Worker with a D1 database. The app calls it at most once per day at startup, instead of the GitHub API:

- `GET /v1/update?v=<version>&os=<platform>&arch=<arch>&lang=<ui-lang>&id=<install-id>` stores one row per install per UTC day (`install_id, day, version, os, arch, lang`) and returns the latest release's `tag_name`, `name`, `html_url` and the Windows zip and `.sha256` assets. The GitHub answer is cached for 10 minutes. The request IP is not read or stored. Requests with an invalid or missing id are answered without a row.
  The optional usage fields (`gpu`, `sm`, `te`, `lm`, `ok`, `fail`, `cat`, `t`) are validated against fixed patterns and stored as NULL when absent or not matching; see `migrations/0003_usage_fields.sql` for what each means.
- `GET /v1/stats?from=YYYY-MM-DD&to=YYYY-MM-DD` with `Authorization: Bearer <STATS_TOKEN>` returns daily and monthly active installs and version, OS and language breakdowns (default: the last 30 days).

- `POST /v1/report` with `{ "id": <install-id>, "version", "os", "payload": {...} }` stores an error report the user chose to send (table `reports`). Needs the `REPORT_SALT` secret: without it the endpoint answers 503 instead of limiting on the client-chosen id alone.
  - Body at most 32 KB (checked by `Content-Length` first, then by the bytes actually read; larger: 413). The JSON must match the schema exactly: `payload` may hold only `appVersion, os, cpu, ram, gpu, errorCode, error, reason` (bounded strings), `engine {speechModel, translation, device}` and `log` (at most 200 lines of at most 500 characters). Unknown fields anywhere: 400.
  - Limits (all answer 429): 5 per hour and 20 per day per client IP, 10 per day per install id, 2,000 per UTC day in total. The client IP (`CF-Connecting-IP`) is stored only as `HMAC-SHA256(REPORT_SALT, ip)`, never raw.
  - The same normalized report again within 24 hours is answered `200 {"ok": true, "duplicate": true}` and not stored.
  - Reports older than 90 days are deleted by the daily cron (`[triggers] crons` in `wrangler.toml`) and while a new report is written.
  - Read reports with `npx wrangler d1 execute wst-usage --remote --command "SELECT created_at, app_version, os, payload FROM reports ORDER BY id DESC LIMIT 20"`.
- The daily ping (`GET /v1/update`) is unchanged for clients that send only `v, os, arch, lang, id`. With `REPORT_SALT` set it also counts pings per client IP (hashed the same way, table `ping_ip_days`) and stops counting after 50 a day per IP; the release answer is still returned.

If the worker fails, the app asks the GitHub API directly and sends no id.

## Deploy

Requires a Cloudflare account. From this folder:

```sh
npx wrangler login
npx wrangler d1 create wst-usage            # paste the printed database_id into wrangler.toml
npx wrangler d1 migrations apply wst-usage --remote   # 0001 daily installs, 0002 reports, 0003 usage fields, 0004 report limits
npx wrangler secret put STATS_TOKEN         # a long random string
npx wrangler secret put REPORT_SALT         # another long random string; never change it casually (it keys the IP hashes)
npx wrangler deploy                         # also registers the daily cron (03:23 UTC) from wrangler.toml                         # prints https://wst-update.<subdomain>.workers.dev
```

`UPDATE_ENDPOINT` in `src/main/ipc/settings.js` must match the deployed URL (no trailing slash).

Local test without an account: `npx wrangler d1 migrations apply wst-usage --local`, then `npx wrangler dev` with `STATS_TOKEN=test` in a `.dev.vars` file.

Read the numbers:

```sh
curl -H "Authorization: Bearer $STATS_TOKEN" "https://wst-update.<subdomain>.workers.dev/v1/stats?from=2026-12-01&to=2026-12-31"
```
