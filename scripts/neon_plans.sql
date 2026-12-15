-- Apply to the private site database after accounts. No token is stored in plaintext.
CREATE TABLE IF NOT EXISTS plan_signins (
 state_hash text PRIMARY KEY, browser_hash text NOT NULL, pending bytea NOT NULL, expires bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS signin_expiry ON plan_signins(expires);
CREATE TABLE IF NOT EXISTS plan_connections (
 member bigint PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
 identity_hash text UNIQUE NOT NULL, credentials bytea NOT NULL
);
GRANT SELECT, INSERT, DELETE ON plan_signins TO essay_site;
GRANT SELECT, INSERT, UPDATE, DELETE ON plan_connections TO essay_site;
GRANT INSERT (name,password) ON members TO essay_site;
