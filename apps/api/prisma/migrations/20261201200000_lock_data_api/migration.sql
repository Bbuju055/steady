-- Only the API (owner connection) and the Edge Functions (service role, through security
-- definer functions) touch these tables. The app talks to Supabase for sign-in and photo
-- storage only, so the public Data API roles get no access to anything in this schema.

-- Two tables were created without row level security.
ALTER TABLE "PlanShare" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CheckIn" ENABLE ROW LEVEL SECURITY;

-- Belt and braces: anon and authenticated keep no table or sequence rights here, now or later.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated, PUBLIC;

-- Every table created in public from now on starts with row level security on.
CREATE OR REPLACE FUNCTION public.rls_on_new_tables()
RETURNS event_trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT * FROM pg_catalog.pg_event_trigger_ddl_commands()
    WHERE object_type = 'table' AND schema_name = 'public'
  LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', cmd.object_identity);
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rls_on_new_tables() FROM anon, authenticated, PUBLIC;

DROP EVENT TRIGGER IF EXISTS rls_on_new_tables;
CREATE EVENT TRIGGER rls_on_new_tables ON ddl_command_end
  WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  EXECUTE FUNCTION public.rls_on_new_tables();
