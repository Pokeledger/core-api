CREATE TEMP TABLE "_ManualBinderCardNormalizeMap" AS
SELECT
  "id" AS "sourceId",
  MIN("id") OVER (
    PARTITION BY
      "binderId",
      "manualName",
      CASE
        WHEN length(btrim("manualSetName")) = 0 THEN ''
        ELSE "manualSetName"
      END,
      CASE
        WHEN length(btrim("manualNumber")) = 0 THEN ''
        ELSE "manualNumber"
      END
  ) AS "targetId"
FROM "collection"."BinderCard"
WHERE "cardId" IS NULL;

CREATE TEMP TABLE "_ManualBinderCardNormalizeStates" AS
SELECT
  mapping."targetId" AS "binderCardId",
  state."state",
  SUM(state."quantity")::integer AS "quantity"
FROM "collection"."CardState" AS state
JOIN "_ManualBinderCardNormalizeMap" AS mapping
  ON mapping."sourceId" = state."binderCardId"
GROUP BY mapping."targetId", state."state";

WITH totals AS (
  SELECT
    mapping."targetId" AS "id",
    SUM(card."quantity")::integer AS "quantity",
    -- The greatest generated id is the latest inserted association.
    (ARRAY_AGG(card."scanned" ORDER BY card."id" DESC))[1] AS "scanned"
  FROM "collection"."BinderCard" AS card
  JOIN "_ManualBinderCardNormalizeMap" AS mapping
    ON mapping."sourceId" = card."id"
  GROUP BY mapping."targetId"
)
UPDATE "collection"."BinderCard" AS card
SET "quantity" = totals."quantity", "scanned" = totals."scanned"
FROM totals
WHERE card."id" = totals."id";

UPDATE "collection"."CardState" AS state
SET "quantity" = merged."quantity"
FROM "_ManualBinderCardNormalizeStates" AS merged
WHERE state."binderCardId" = merged."binderCardId"
  AND state."state" = merged."state";

INSERT INTO "collection"."CardState" ("binderCardId", "state", "quantity")
SELECT merged."binderCardId", merged."state", merged."quantity"
FROM "_ManualBinderCardNormalizeStates" AS merged
WHERE NOT EXISTS (
  SELECT 1
  FROM "collection"."CardState" AS state
  WHERE state."binderCardId" = merged."binderCardId"
    AND state."state" = merged."state"
);

DELETE FROM "collection"."CardState" AS state
USING "_ManualBinderCardNormalizeMap" AS mapping
WHERE state."binderCardId" = mapping."sourceId"
  AND mapping."sourceId" <> mapping."targetId";

DELETE FROM "collection"."BinderCard" AS card
USING "_ManualBinderCardNormalizeMap" AS mapping
WHERE card."id" = mapping."sourceId"
  AND mapping."sourceId" <> mapping."targetId";

UPDATE "collection"."BinderCard"
SET
  "manualSetName" = CASE
    WHEN length(btrim("manualSetName")) = 0 THEN NULL
    ELSE "manualSetName"
  END,
  "manualNumber" = CASE
    WHEN length(btrim("manualNumber")) = 0 THEN NULL
    ELSE "manualNumber"
  END
WHERE "cardId" IS NULL;

ALTER TABLE "collection"."BinderCard"
  DROP CONSTRAINT "BinderCard_catalog_or_manual_check",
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
      AND (
        "manualSetName" IS NULL
        OR length(btrim("manualSetName")) > 0
      )
      AND (
        "manualNumber" IS NULL
        OR length(btrim("manualNumber")) > 0
      )
    )
  );

DROP TABLE "_ManualBinderCardNormalizeStates";
DROP TABLE "_ManualBinderCardNormalizeMap";
