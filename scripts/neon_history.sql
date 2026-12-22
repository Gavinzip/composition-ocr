-- Run after neon_accounts.sql and neon_site.sql, before enabling personal history.
BEGIN;
CREATE TABLE IF NOT EXISTS essay_history (
    member bigint NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
    level text NOT NULL,
    page_count smallint NOT NULL CHECK (page_count BETWEEN 1 AND 50),
    pages jsonb NOT NULL,
    PRIMARY KEY (member, id)
);
CREATE INDEX IF NOT EXISTS essay_history_recent ON essay_history(member, created_at DESC, id DESC);
-- Original files require a separate explicit upload. Listing/reading a review never fetches them.
CREATE TABLE IF NOT EXISTS essay_originals (
    member bigint NOT NULL,
    id uuid NOT NULL,
    extension text NOT NULL,
    content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 4194304),
    PRIMARY KEY (member, id),
    FOREIGN KEY (member, id) REFERENCES essay_history(member, id) ON DELETE CASCADE
);
GRANT SELECT, INSERT, UPDATE (title), DELETE ON essay_history TO essay_site;
GRANT SELECT, INSERT, DELETE ON essay_originals TO essay_site;
COMMIT;
