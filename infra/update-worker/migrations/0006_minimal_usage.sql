-- Only what the project decides with, one row per install per UTC day (the pre-release rows were test runs and are
-- dropped with the old table):
--   version, lang          how fast an update spreads, which interface languages matter
--   gpu, vram_gb           nvidia | amd | intel | none, and for NVIDIA the graphics memory size step (2, 4, 6, 8, 10,
--                          12, 16, 20, 24, 32, 48 GB): who can run which model locally
--   speech_model, translation, local_model
--                          which speech model, which translation engine (local | deepl | openai | gemini | claude |
--                          custom | mymemory | none) and which local translation model are in use
--   jobs_ok, failures      jobs that succeeded since the previous ping, and failed ones as "CODE:count,CODE:count"
-- Never stored: IP address, OS, CPU, file names, paths, text, API keys, cloud model names or prompts.
DROP TABLE IF EXISTS daily_installs;
CREATE TABLE daily_installs (
  install_id TEXT NOT NULL,
  day TEXT NOT NULL,
  version TEXT NOT NULL,
  lang TEXT NOT NULL,
  gpu TEXT,
  vram_gb INTEGER,
  speech_model TEXT,
  translation TEXT,
  local_model TEXT,
  jobs_ok INTEGER,
  failures TEXT,
  UNIQUE (install_id, day)
);
CREATE INDEX daily_installs_day ON daily_installs (day);
