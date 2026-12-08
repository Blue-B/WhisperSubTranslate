# Update worker

A Cloudflare Worker with a D1 database. The app calls it at most once per day at startup, instead of the GitHub API:

- `GET /v1/update?v=<version>&lang=<ui-lang>&id=<install-id>` stores one row per install per UTC day (`install_id, day, version, lang`) and returns the latest release's `tag_name`, `name`, `html_url` and the Windows zip and `.sha256` assets. The GitHub answer is cached for 10 minutes. The request IP is never stored raw (see the per-IP ping limit below). Requests with an invalid or missing id are answered without a row.
  The optional usage fields (`gpu`, `vram`, `sm`, `te`, `lm`, `ok`, `cat`) are validated against fixed patterns and stored as NULL when absent or not matching; `vram` is kept for NVIDIA only. See `migrations/0006_minimal_usage.sql` for what each means and what is never stored. Older 2.6.0 test builds also send `os` and `arch`; they are ignored.
- `GET /v1/stats?from=YYYY-MM-DD&to=YYYY-MM-DD` with `Authorization: Bearer <STATS_TOKEN>` returns active installs per day and in the range, versions, and per install (its latest day in the range) the interface language, graphics card (`nvidia-6` = NVIDIA with a 6 GB step), translation engine, speech model and local translation model, plus succeeded jobs and failures per code (default: the last 30 days).

- `POST /v1/report` with `{ "id": <install-id>, "version", "os", "payload": {...} }` stores an error report the user chose to send (table `reports`). Needs the `REPORT_SALT` secret: without it the endpoint answers 503 instead of limiting on the client-chosen id alone.
  - `Content-Type: application/json` only (anything else: 415). A web page cannot send that without a CORS preflight, which the worker never answers, so browsers on other sites cannot use up the quota.
  - Body at most 32 KB (checked by `Content-Length` first, then by the bytes actually read; larger: 413). The JSON must match the schema exactly: `payload` may hold only `appVersion, os, cpu, ram, gpu, errorCode, error, reason` (bounded strings), `engine {speechModel, translation, device}` and `log` (at most 200 lines of at most 500 characters). Unknown fields anywhere: 400.
  - Limits (all answer 429), checked cheapest first: 5 per UTC hour and 20 per UTC day per client IP (IPv6: per /64 prefix), 10 per day per install id, then 300 reports and 8 MB of stored payload per UTC day in total. Each limit is a counter row in `report_counters` (no counting of report rows); the counters and the report row are written in one `DB.batch()` transaction, so parallel requests cannot get past a cap. A counter stops being written once it is over its limit.
  - The client IP (`CF-Connecting-IP`, IPv6 reduced to its /64) is kept only as `HMAC-SHA256(REPORT_SALT, ip)` in the counter tables, never raw, and those rows are deleted two days after the start of the hour or day they count (the hourly cleanup removes them within the following hour). The report row itself holds no IP value. Each report carries the random install id, the same one as the daily ping, so a report can be matched to that install's usage rows.
  - The same normalized report again within 24 hours is answered `200 {"ok": true, "duplicate": true}` and not stored.
  - Reports older than 30 days are deleted by the hourly cron (`[triggers] crons` in `wrangler.toml`) and while a new report is written; a failing cleanup is logged.
  - Read reports with `npx wrangler d1 execute wst-usage --remote --command "SELECT created_at, app_version, os, payload FROM reports ORDER BY id DESC LIMIT 20"`.
- The daily ping (`GET /v1/update`) also works for clients that send only `v, lang, id`. With `REPORT_SALT` set it also reads the client IP to count pings per IP (hashed the same way, IPv6 by /64, table `ping_ip_days`, one upsert per ping) and stops counting after 50 a day per IP; the release answer is still returned. Installs behind a shared NAT, a corporate network or carrier-grade NAT are therefore undercounted beyond 50 per IP per day. Without `REPORT_SALT` there is no per-IP ping limit at all: anyone can add rows to `daily_installs` with random install ids, so set the secret on every deployment.

If the worker fails, the app asks the GitHub API directly and sends no id.

## Deploy

Requires a Cloudflare account. From this folder:

```sh
npx wrangler login
npx wrangler d1 create wst-usage            # paste the printed database_id into wrangler.toml
npx wrangler d1 migrations apply wst-usage --remote   # 0001 daily installs, 0002 reports, 0003 usage fields, 0004 report limits, 0005 report counters
npx wrangler d1 migrations list wst-usage --remote    # check that none is left before deploying
npx wrangler secret put STATS_TOKEN         # a long random string
npx wrangler secret put REPORT_SALT         # another long random string; never change it casually (it keys the IP hashes)
npx wrangler deploy                         # prints https://wst-update.<subdomain>.workers.dev and registers the daily cron (03:23 UTC)
```

Apply the migrations before `wrangler deploy`: the new code writes columns and tables they add, and a failed ping insert is not visible.

`UPDATE_ENDPOINT` in `src/main/ipc/settings.js` must match the deployed URL (no trailing slash).

Local test without an account: `npx wrangler d1 migrations apply wst-usage --local`, then `npx wrangler dev` with `STATS_TOKEN=test` in a `.dev.vars` file.

Read the numbers:

```sh
curl -H "Authorization: Bearer $STATS_TOKEN" "https://wst-update.<subdomain>.workers.dev/v1/stats?from=2026-12-01&to=2026-12-31"
```
