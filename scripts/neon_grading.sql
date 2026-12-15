CREATE TABLE IF NOT EXISTS grading_tickets (
 token_hash text PRIMARY KEY, session_hash text NOT NULL REFERENCES member_sessions(digest) ON DELETE CASCADE,
 purpose text NOT NULL, digest bytea NOT NULL, expires bigint NOT NULL);
CREATE INDEX IF NOT EXISTS grading_expiry ON grading_tickets(expires);
CREATE TABLE IF NOT EXISTS grading_attempts (
 member bigint NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 created bigint NOT NULL, purpose text NOT NULL, source text NOT NULL);
CREATE INDEX IF NOT EXISTS grading_window ON grading_attempts(created,member);
GRANT SELECT,INSERT,DELETE ON grading_tickets,grading_attempts TO essay_preview;
