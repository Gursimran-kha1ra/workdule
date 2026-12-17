'use strict';
// Start-up check that the third wall between companies (row-level security) is really on.
// On a hosted database the app may connect as the table owner (one database user only), which is
// safe ONLY because every tenant table uses FORCE ROW LEVEL SECURITY and the user has no BYPASSRLS.
// If either is not true, a bug in a query could show one company another company's data, so the
// app refuses to start in production.

async function rlsProblems(db) {
  const problems = [];
  const { rows: [me] } = await db.raw(
    'SELECT current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
  if (me?.rolsuper) problems.push(`database user "${me.name}" is a superuser (row-level security is skipped)`);
  else if (me?.rolbypassrls) problems.push(`database user "${me.name}" has BYPASSRLS (row-level security is skipped)`);

  const { rows } = await db.raw(`
    SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'org_id' AND NOT a.attisdropped)
    ORDER BY c.relname`);
  if (!rows.length) problems.push('no company tables found: run the migrations first (npm run db:migrate)');
  for (const r of rows) {
    if (!r.relrowsecurity) problems.push(`table ${r.relname} has row-level security turned off`);
    else if (!r.relforcerowsecurity) problems.push(`table ${r.relname} does not FORCE row-level security`);
  }
  return { user: me?.name, problems };
}

module.exports = { rlsProblems };
