-- Anonymous usage fields of the daily ping (all optional, all opt-out with the "send anonymous usage statistics" switch).
-- gpu: nvidia | amd | intel | none          speech_model / local_model: model ids          translation: local | deepl | openai |
-- gemini | claude | custom | mymemory | none          jobs_ok / jobs_failed: counts since the previous ping
-- failures: "CODE:count,CODE:count" (friendly error codes)          t_*: jobs by processing time (<1 min, 1-5, 5-20, >20)
-- Never stored: file names, paths, text, API keys, cloud model names or prompts.
ALTER TABLE daily_installs ADD COLUMN gpu TEXT;
ALTER TABLE daily_installs ADD COLUMN speech_model TEXT;
ALTER TABLE daily_installs ADD COLUMN translation TEXT;
ALTER TABLE daily_installs ADD COLUMN local_model TEXT;
ALTER TABLE daily_installs ADD COLUMN jobs_ok INTEGER;
ALTER TABLE daily_installs ADD COLUMN jobs_failed INTEGER;
ALTER TABLE daily_installs ADD COLUMN failures TEXT;
ALTER TABLE daily_installs ADD COLUMN t_lt1 INTEGER;
ALTER TABLE daily_installs ADD COLUMN t_1_5 INTEGER;
ALTER TABLE daily_installs ADD COLUMN t_5_20 INTEGER;
ALTER TABLE daily_installs ADD COLUMN t_gt20 INTEGER;
