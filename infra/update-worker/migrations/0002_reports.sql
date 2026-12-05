-- Error reports the user chose to send (POST /v1/report). The app redacts file names, paths and subtitle text first.
-- No IP address is stored; install_id is the random id the app already uses for the daily count (rate limit only).
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  install_id TEXT NOT NULL,
  app_version TEXT NOT NULL,
  os TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (length(payload) <= 32768)
);
CREATE INDEX IF NOT EXISTS reports_install_day ON reports (install_id, created_at);
