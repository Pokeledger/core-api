ALTER TABLE "collection"."BinderCard"
  ALTER COLUMN "cardId" DROP NOT NULL,
  ADD COLUMN "manualName" TEXT,
  ADD COLUMN "manualSetName" TEXT,
  ADD COLUMN "manualNumber" TEXT,
  ADD CONSTRAINT "BinderCard_catalog_or_manual_check"
  CHECK (
    (
      "cardId" IS NOT NULL
      AND "manualName" IS NULL
      AND "manualSetName" IS NULL
      AND "manualNumber" IS NULL
    )
    OR (
      "cardId" IS NULL
      AND "manualName" IS NOT NULL
      AND length(btrim("manualName")) > 0
    )
  );
