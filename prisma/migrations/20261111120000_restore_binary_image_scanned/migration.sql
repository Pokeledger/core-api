DO $$
DECLARE
    image_type text;
    old_type text;
BEGIN
    SELECT data_type INTO image_type
    FROM information_schema.columns
    WHERE table_schema = 'collection' AND table_name = 'items'
      AND column_name = 'imageScanned';

    SELECT data_type INTO old_type
    FROM information_schema.columns
    WHERE table_schema = 'collection' AND table_name = 'items'
      AND column_name = 'user_image';

    IF image_type IS NOT NULL AND image_type NOT IN ('text', 'bytea') THEN
        RAISE EXCEPTION 'Unexpected type for collection.items.imageScanned: %', image_type;
    END IF;
    IF old_type IS NOT NULL AND old_type <> 'bytea' THEN
        RAISE EXCEPTION 'Unexpected type for collection.items.user_image: %', old_type;
    END IF;

    IF image_type = 'text' THEN
        IF EXISTS (SELECT 1 FROM "collection"."items" WHERE "imageScanned" IS NOT NULL) THEN
            RAISE EXCEPTION 'Non-null text in imageScanned; reconcile manually before migration';
        END IF;
        ALTER TABLE "collection"."items" DROP COLUMN "imageScanned";
        image_type := NULL;
    END IF;

    IF image_type IS NULL AND old_type = 'bytea' THEN
        ALTER TABLE "collection"."items" RENAME COLUMN "user_image" TO "imageScanned";
    ELSIF image_type IS NULL THEN
        ALTER TABLE "collection"."items" ADD COLUMN "imageScanned" BYTEA;
    ELSIF old_type = 'bytea' THEN
        IF EXISTS (
            SELECT 1 FROM "collection"."items"
            WHERE "imageScanned" IS NOT NULL AND "user_image" IS NOT NULL
              AND "imageScanned" <> "user_image"
        ) THEN
            RAISE EXCEPTION 'Conflicting binary photos; reconcile manually before migration';
        END IF;
        UPDATE "collection"."items"
        SET "imageScanned" = "user_image"
        WHERE "imageScanned" IS NULL AND "user_image" IS NOT NULL;
        ALTER TABLE "collection"."items" DROP COLUMN "user_image";
    END IF;
END $$;
