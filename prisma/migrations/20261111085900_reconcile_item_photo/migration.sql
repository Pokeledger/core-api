-- A database that ran the feature branch already has the photo in imageScanned.
-- Move it back before develop's text column migration is applied.
DO $$
DECLARE
    image_type text;
    develop_migration_applied boolean := false;
BEGIN
    SELECT data_type INTO image_type
    FROM information_schema.columns
    WHERE table_schema = 'collection'
      AND table_name = 'items'
      AND column_name = 'imageScanned';

    IF image_type = 'bytea' THEN
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'collection'
              AND table_name = 'items'
              AND column_name = 'user_image'
        ) THEN
            RAISE EXCEPTION 'Both binary imageScanned and user_image exist; reconcile photos manually';
        END IF;
        ALTER TABLE "collection"."items" RENAME COLUMN "imageScanned" TO "user_image";

        IF to_regclass('collection._prisma_migrations') IS NOT NULL THEN
            SELECT EXISTS (
                SELECT 1 FROM "collection"."_prisma_migrations"
                WHERE migration_name = '20261111090000_add_item_image_scanned'
                  AND finished_at IS NOT NULL AND rolled_back_at IS NULL
            ) INTO develop_migration_applied;
        END IF;
        IF develop_migration_applied THEN
            ALTER TABLE "collection"."items" ADD COLUMN "imageScanned" TEXT;
        END IF;
    END IF;
END $$;
