'use strict';
// Hosted databases (Render, and most managed Postgres) give you one database user with no
// superuser and no BYPASSRLS. Workdule must work there with row-level security still enforced.
//
// The only database code that relied on the owner bypassing RLS was platform_org_stats():
// a SECURITY DEFINER function that counted rows across every company. Under FORCE RLS without
// BYPASSRLS it would count nothing. It now steps through the companies one by one, setting
// app.org_id for each, so the normal policies allow exactly that company's rows.
// It puts app.org_id back to the caller's value before returning, so nothing leaks.

exports.up = async (knex) => {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION platform_org_stats()
    RETURNS TABLE (org_id uuid, guards bigint, users bigint, shifts_30d bigint)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path = public
    AS $$
    DECLARE o record; prev text := coalesce(current_setting('app.org_id', true), '');
    BEGIN
      FOR o IN SELECT id FROM organizations ORDER BY name LOOP
        PERFORM set_config('app.org_id', o.id::text, true);
        org_id := o.id;
        SELECT count(*) INTO guards FROM guards g WHERE g.org_id = o.id AND g.status = 'active';
        SELECT count(*) INTO users FROM users u WHERE u.org_id = o.id AND u.active;
        SELECT count(*) INTO shifts_30d FROM shifts s WHERE s.org_id = o.id AND s.date >= current_date - 30;
        RETURN NEXT;
      END LOOP;
      PERFORM set_config('app.org_id', prev, true);
    END $$;
    REVOKE ALL ON FUNCTION platform_org_stats() FROM PUBLIC;`);
  const { APP_ROLE } = require('../rls');
  const { rows } = await knex.raw('SELECT 1 FROM pg_roles WHERE rolname = ?', [APP_ROLE]);
  if (rows.length) await knex.raw('GRANT EXECUTE ON FUNCTION platform_org_stats() TO ??', [APP_ROLE]);
};

exports.down = async (knex) => {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION platform_org_stats()
    RETURNS TABLE (org_id uuid, guards bigint, users bigint, shifts_30d bigint)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT o.id,
        (SELECT count(*) FROM guards g WHERE g.org_id = o.id AND g.status = 'active'),
        (SELECT count(*) FROM users u WHERE u.org_id = o.id AND u.active),
        (SELECT count(*) FROM shifts s WHERE s.org_id = o.id AND s.date >= current_date - 30)
      FROM organizations o
    $$;
    REVOKE ALL ON FUNCTION platform_org_stats() FROM PUBLIC;`);
};
