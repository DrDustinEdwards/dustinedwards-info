-- contract: Carrel holds scheduled posts and updates (Dustin, 2026-12-05), so the site's two schedule tables go, both
-- empty, with the cron row of the removed carrel-schedules job.
-- Hand-written. Hand-run on production before the merge, since a deploy refuses a drop:
--   wrangler d1 migrations apply dustinedwards --remote
DROP INDEX IF EXISTS scheduled_updates_due;
DROP TABLE IF EXISTS scheduled_updates;
DROP INDEX IF EXISTS scheduled_publishes_due;
DROP TABLE IF EXISTS scheduled_publishes;
DELETE FROM cron_runs WHERE name = 'carrel-schedules';
