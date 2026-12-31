CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  sid TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred_at
  ON shipsite_events (occurred_at);
