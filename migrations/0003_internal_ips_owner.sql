-- IPs (or IPv6 /64 prefixes, stored like "2600:4040:a33a:a300::/64") whose exports are tests:
-- the owner's dev machines and networks. Managed with /api/admin/internal-ips.
CREATE TABLE IF NOT EXISTS internal_ips (
  ip         TEXT PRIMARY KEY,           -- canonical address, or "<network>/64"
  label      TEXT,
  created_at INTEGER                     -- unix epoch ms
);

-- Exports made from a browser the owner marked with the xps_owner cookie ("Don't count exports
-- from this browser" on the admin page). Left out of the admin stats and log unless includeOwner=1.
ALTER TABLE exports ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0;

-- The default admin queries filter on is_test = 0 AND is_owner = 0 and order or range by created_at.
CREATE INDEX IF NOT EXISTS exports_is_test_is_owner_created_at ON exports (is_test, is_owner, created_at DESC, id DESC);
