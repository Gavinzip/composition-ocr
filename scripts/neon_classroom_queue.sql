-- Run once before enabling CLASSROOM_QUEUE. Never persist student material.
CREATE TABLE IF NOT EXISTS classroom_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_hash text NOT NULL REFERENCES member_sessions(digest) ON DELETE CASCADE,
    batch uuid NOT NULL,
    ordinal smallint NOT NULL CHECK (ordinal BETWEEN 0 AND 49),
    pages smallint NOT NULL CHECK (pages BETWEEN 1 AND 50),
    state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','running','done','failed')),
    steps text[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    lease_until timestamptz,
    UNIQUE(session_hash,batch,ordinal)
);
CREATE INDEX IF NOT EXISTS classroom_expiry ON classroom_jobs(created_at);
GRANT SELECT,INSERT,UPDATE,DELETE ON classroom_jobs TO essay_site;
