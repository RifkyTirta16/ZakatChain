-- DB-09 test fixture, never an application migration. Render both parts separately.
-- Replace the two schema markers with postgresSchema.sql using only the fixed
-- schema/role names below. Supply a unique marker for this approved run.
DO $guard$
BEGIN
  IF current_database() <> 'postgres' OR current_user <> 'postgres'
    OR to_regnamespace('zakatchain') IS NULL
    OR to_regnamespace('zc_db09_source') IS NOT NULL OR to_regnamespace('zc_db09_restore') IS NOT NULL
    OR to_regrole('zc_db09_writer') IS NOT NULL OR to_regrole('zc_db09_recovery') IS NOT NULL
    OR EXISTS (SELECT FROM auth.users) OR EXISTS (SELECT FROM storage.buckets)
  THEN RAISE EXCEPTION 'DB-09 staging guard failed'; END IF;
END $guard$;

CREATE ROLE zc_db09_writer NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE CONNECTION LIMIT 6;
CREATE ROLE zc_db09_recovery NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE CONNECTION LIMIT 2;
ALTER ROLE zc_db09_writer SET search_path = zc_db09_source;
ALTER ROLE zc_db09_recovery SET search_path = zc_db09_restore;

-- @source-schema
-- @restore-schema

REVOKE ALL ON SCHEMA zc_db09_source, zc_db09_restore FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA zc_db09_source, zc_db09_restore FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA zc_db09_source, zc_db09_restore FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA zc_db09_source, zc_db09_restore FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA zc_db09_source TO zc_db09_writer;
GRANT SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA zc_db09_restore TO zc_db09_recovery;
COMMENT ON SCHEMA zc_db09_source IS 'DB09-@run';
COMMENT ON SCHEMA zc_db09_restore IS 'DB09-@run';
COMMENT ON ROLE zc_db09_writer IS 'DB09-@run';
COMMENT ON ROLE zc_db09_recovery IS 'DB09-@run';

-- @cleanup
DO $guard$
BEGIN
  IF current_user <> 'postgres' OR current_database() <> 'postgres'
    OR (SELECT count(*) FROM pg_namespace WHERE nspname IN ('zc_db09_source','zc_db09_restore')
        AND nspowner = current_user::regrole AND obj_description(oid,'pg_namespace')='DB09-@run') <> 2
    OR (SELECT count(*) FROM pg_roles WHERE rolname IN ('zc_db09_writer','zc_db09_recovery')
        AND shobj_description(oid,'pg_authid')='DB09-@run' AND NOT rolsuper AND NOT rolcreaterole) <> 2
    OR EXISTS (SELECT FROM pg_stat_activity WHERE usename IN ('zc_db09_writer','zc_db09_recovery'))
  THEN RAISE EXCEPTION 'Unexpected owner, marker or active session'; END IF;
END $guard$;
ALTER ROLE zc_db09_writer NOLOGIN PASSWORD NULL;
ALTER ROLE zc_db09_recovery NOLOGIN PASSWORD NULL;
DROP SCHEMA zc_db09_source, zc_db09_restore CASCADE;
DROP ROLE zc_db09_writer, zc_db09_recovery;
