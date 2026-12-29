CREATE TABLE IF NOT EXISTS comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post       TEXT    NOT NULL,               -- path, e.g. /2016/05/11/slug/
  parent_id  INTEGER,
  name       TEXT    NOT NULL,
  body       TEXT    NOT NULL,               -- plain text, never HTML
  created_at TEXT    NOT NULL,               -- ISO 8601, UTC
  status     TEXT    NOT NULL DEFAULT 'approved', -- approved | pending | spam | deleted
  is_author  INTEGER NOT NULL DEFAULT 0,
  ip_hash    TEXT,
  disqus_id  TEXT    UNIQUE                  -- set by the importer, so re-runs add nothing
);

CREATE INDEX IF NOT EXISTS comments_by_post ON comments (post, status, created_at);
CREATE INDEX IF NOT EXISTS comments_by_ip ON comments (ip_hash, created_at);
