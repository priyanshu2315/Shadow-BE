-- Supabase offers every table of the "public" schema through its web API.
-- Row level security without any policy blocks that access completely.
-- The app is not affected, because it connects as the owner of the tables.
-- Every new table needs the same line in its own migration.
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', item.tablename);
  END LOOP;
END $$;
