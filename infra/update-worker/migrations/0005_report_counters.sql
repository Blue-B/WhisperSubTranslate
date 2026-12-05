-- Limit counters for POST /v1/report: one row per scope, key and period, raised in the same transaction as the report
-- row, instead of counting report rows on every request.
-- scope ip_hour: key = IP hash (IPv6: its /64), period = YYYY-MM-DDTHH (UTC)    ip_day: same key, period = YYYY-MM-DD
-- scope install_day: key = install id    all_day: key = '', bytes = stored payload bytes of the day
-- Rows older than two days are deleted by the daily cron. reports.ip_hash (0004) is no longer written: the IP hash
-- lives only here and in ping_ip_days.
CREATE TABLE IF NOT EXISTS report_counters (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  period TEXT NOT NULL,
  n INTEGER NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (scope, key, period)
);
CREATE INDEX IF NOT EXISTS report_counters_period ON report_counters (period);
