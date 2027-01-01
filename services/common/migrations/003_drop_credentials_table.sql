-- Remove retired legacy credential table without affecting users, PINs, or workspaces.
DO $$
DECLARE
    idx_name TEXT;
    tbl_name TEXT;
BEGIN
    FOR idx_name IN
        SELECT indexname FROM pg_indexes
        WHERE schemaname = current_schema() AND indexname LIKE 'idx_web%_user'
    LOOP
        EXECUTE format('DROP INDEX IF EXISTS %I', idx_name);
    END LOOP;

    FOR tbl_name IN
        SELECT tablename FROM pg_tables
        WHERE schemaname = current_schema() AND tablename LIKE 'web%_credentials'
    LOOP
        EXECUTE format('DROP TABLE IF EXISTS %I', tbl_name);
    END LOOP;
END $$;
