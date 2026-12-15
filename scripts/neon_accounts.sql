CREATE TABLE IF NOT EXISTS members (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 name text NOT NULL, password text NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS member_name_ci ON members (lower(name));
CREATE TABLE IF NOT EXISTS member_sessions (
 digest text PRIMARY KEY, member bigint NOT NULL REFERENCES members(id) ON DELETE CASCADE, expires bigint NOT NULL);
CREATE INDEX IF NOT EXISTS member_expiry ON member_sessions(expires);
CREATE TABLE IF NOT EXISTS member_requests (ip text NOT NULL, created bigint NOT NULL);
CREATE INDEX IF NOT EXISTS request_expiry ON member_requests(created);
CREATE INDEX IF NOT EXISTS request_ip ON member_requests(ip);
