-- Exports made by automated tests (headless browsers, or opted in with X-XPS-Test + the admin token).
-- They keep a real id and stamp, but the admin stats and log leave them out unless includeTests=1.
ALTER TABLE exports ADD COLUMN is_test INTEGER NOT NULL DEFAULT 0;

-- The default admin queries filter on is_test = 0 and order or range by created_at.
CREATE INDEX IF NOT EXISTS exports_is_test_created_at ON exports (is_test, created_at DESC, id DESC);
