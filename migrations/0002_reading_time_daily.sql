-- One row per reader per UTC day. Store milliseconds so short visits add up.
-- The latest status expires even when a tab closes without a final report.
CREATE TABLE reading_time_daily (
	user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
	reading_date TEXT NOT NULL,
	active_ms INTEGER NOT NULL CHECK (active_ms BETWEEN 0 AND 86400000),
	last_counted_at INTEGER NOT NULL,
	status_at INTEGER NOT NULL,
	active_until INTEGER NOT NULL,
	PRIMARY KEY (user_id, reading_date)
) WITHOUT ROWID;
