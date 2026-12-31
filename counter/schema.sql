-- One row per day, version and way of installing. Messages are added to these totals, never kept.
CREATE TABLE IF NOT EXISTS usage (
  day TEXT NOT NULL, version TEXT NOT NULL, source TEXT NOT NULL,
  minutes INTEGER NOT NULL, installs INTEGER NOT NULL, people INTEGER NOT NULL,
  PRIMARY KEY (day, version, source)
) WITHOUT ROWID;
-- Running totals from npm and GitHub, as they stood each day.
CREATE TABLE IF NOT EXISTS downloads (day TEXT PRIMARY KEY, npm INTEGER, mcpb INTEGER) WITHOUT ROWID;
-- When each site last gave its number, and what went wrong if the latest check failed.
CREATE TABLE IF NOT EXISTS checks (site TEXT PRIMARY KEY, worked TEXT, problem TEXT) WITHOUT ROWID;
