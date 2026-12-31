-- Falkirk Works Orders - D1 schema
-- You do NOT need to run this by hand: the Worker creates this table
-- automatically the first time the app saves or loads. It is included
-- here for reference / manual setup in the D1 console.
CREATE TABLE IF NOT EXISTS records (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  collection TEXT NOT NULL,
  idempotency_key TEXT,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_records_idem
  ON records(collection, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_records_collection
  ON records(collection, seq);
