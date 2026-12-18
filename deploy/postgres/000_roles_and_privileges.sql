-- DataStraw Smart Roster Management System
-- PostgreSQL Least-Privilege Roles & Permissions Bootstrap
--
-- Execute ONCE as the RDS master / database owner before running migrations and seeding.
-- Replace placeholder passwords before running against any staging or production database.

-- 1. Create database (run separately from the default 'postgres' database if not already created):
-- CREATE DATABASE datastraw_roster;

-- 2. Create separated migration-owner role and runtime application role:
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'datastraw_migrator') THEN
    CREATE ROLE datastraw_migrator WITH LOGIN PASSWORD 'CHANGE_ME_MIGRATOR_STRONG_PASSWORD'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'datastraw_app') THEN
    CREATE ROLE datastraw_app WITH LOGIN PASSWORD 'CHANGE_ME_RUNTIME_STRONG_PASSWORD'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
  END IF;
END $$;

-- 3. Lock down public schema creation so runtime roles cannot create or alter DDL objects:
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE datastraw_roster FROM PUBLIC;

-- 4. Grant database & schema ownership/DDL rights ONLY to the migration role:
GRANT CONNECT, TEMP ON DATABASE datastraw_roster TO datastraw_migrator;
GRANT USAGE, CREATE ON SCHEMA public TO datastraw_migrator;
ALTER SCHEMA public OWNER TO datastraw_migrator;

-- 5. Grant connect and read/lookup schema usage (NO CREATE) to the runtime application role:
GRANT CONNECT ON DATABASE datastraw_roster TO datastraw_app;
GRANT USAGE ON SCHEMA public TO datastraw_app;

-- 6. Configure default privileges for ALL future tables & sequences created by datastraw_migrator:
ALTER DEFAULT PRIVILEGES FOR ROLE datastraw_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO datastraw_app;

ALTER DEFAULT PRIVILEGES FOR ROLE datastraw_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO datastraw_app;

-- 7. (Re-apply safely after initial migration if tables already existed before role setup):
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO datastraw_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO datastraw_app;

-- 8. Prevent runtime role from inspecting or modifying schema migration history.
--    Safe to run both pre-migration (no-op) and post-migration; also execute directly after first db:migrate:
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.schema_migrations FROM datastraw_app';
  END IF;
END $$;
