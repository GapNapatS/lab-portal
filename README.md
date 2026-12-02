# Lab Portal

The lab's website: tasks, submissions, announcements, shared files and group channels.
Static site (GitHub Pages) + Supabase (database, Google sign-in, storage, realtime).
Access rules live in the database (row-level security); no secrets are kept in this repo.

## Working on it
- Access rules: `supabase/migrations/*.sql`. Tests: `tests/access.test.js` (run inside rolled-back transactions on the real database; load the DB password into the environment first, then `node --test tests/`). Write the test first.
- Apply a migration: `npx supabase db push --remote --yes`.
- Who submitted, from the command line: `node scripts/who_submitted.js [--missing]`.
- Keep-alive: `.github/workflows/keep-alive.yml` every 3 days, plus a cron job on the home server.
