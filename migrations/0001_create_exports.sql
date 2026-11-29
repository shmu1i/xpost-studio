-- Export fingerprint log: one row per image exported by XPost Studio (POST /api/exports).
CREATE TABLE IF NOT EXISTS exports (
  id           TEXT PRIMARY KEY,          -- export id, 12 URL-safe random chars
  stamp        TEXT NOT NULL,             -- "XS1-<id>-<hmac6>", embedded in the image
  created_at   INTEGER NOT NULL,          -- unix epoch ms
  ip           TEXT,                      -- CF-Connecting-IP
  country      TEXT,                      -- request.cf.country
  region       TEXT,
  city         TEXT,
  asn          INTEGER,
  as_org       TEXT,
  user_agent   TEXT,
  referer      TEXT,
  origin       TEXT,
  post_id      TEXT,                      -- null for manually written posts
  format       TEXT NOT NULL,
  scale        REAL NOT NULL,
  width        INTEGER NOT NULL,
  height       INTEGER NOT NULL,
  theme        TEXT,
  client_lang  TEXT,
  client_tz    TEXT,
  viewport_w   INTEGER,
  viewport_h   INTEGER
);

CREATE INDEX IF NOT EXISTS exports_created_at ON exports (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS exports_ip_created_at ON exports (ip, created_at);
CREATE INDEX IF NOT EXISTS exports_post_id ON exports (post_id, created_at);
