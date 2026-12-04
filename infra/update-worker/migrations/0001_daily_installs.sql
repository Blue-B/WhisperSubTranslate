-- One row per install per UTC day. No IP address, path, file name or hardware id is stored.
CREATE TABLE IF NOT EXISTS daily_installs (
  install_id TEXT NOT NULL,
  day TEXT NOT NULL,
  version TEXT NOT NULL,
  os TEXT NOT NULL,
  arch TEXT NOT NULL,
  lang TEXT NOT NULL,
  UNIQUE (install_id, day)
);
CREATE INDEX IF NOT EXISTS daily_installs_day ON daily_installs (day);
