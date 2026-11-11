BEGIN;

LOCK TABLE "collection"."items" IN ACCESS EXCLUSIVE MODE;

-- Une ancienne migration locale a pu creer cette colonne en texte. Ne jamais
-- supprimer ses valeurs sans une conversion explicite.
DO $$
DECLARE
    has_legacy_values BOOLEAN;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'collection'
          AND table_name = 'items'
          AND column_name = 'imageScanned'
    ) THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "collection"."items" WHERE "imageScanned" IS NOT NULL)'
            INTO has_legacy_values;
        IF has_legacy_values THEN
            RAISE EXCEPTION 'Cannot replace imageScanned: legacy values require manual migration';
        END IF;
        ALTER TABLE "collection"."items" DROP COLUMN "imageScanned";
    END IF;
END $$;

ALTER TABLE "collection"."items" RENAME COLUMN "user_image" TO "imageScanned";

COMMIT;
