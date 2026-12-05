-- Abuse limits for POST /v1/report and a light per-IP counter for the daily ping.
-- ip_hash is HMAC-SHA256(REPORT_SALT, client IP): the raw IP is never stored. payload_hash dedupes the same report.
ALTER TABLE reports ADD COLUMN ip_hash TEXT;
ALTER TABLE reports ADD COLUMN payload_hash TEXT;
CREATE INDEX IF NOT EXISTS reports_created ON reports (created_at);
CREATE INDEX IF NOT EXISTS reports_ip ON reports (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS reports_payload ON reports (payload_hash, created_at);

CREATE TABLE IF NOT EXISTS ping_ip_days (
  ip_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (ip_hash, day)
);
