-- Apply after neon_accounts.sql and neon_grading.sql. Provision the login separately.
GRANT USAGE ON SCHEMA public TO essay_site;
GRANT SELECT ON members TO essay_site;
GRANT SELECT,INSERT,DELETE ON member_sessions,member_requests,grading_tickets,grading_attempts TO essay_site;
