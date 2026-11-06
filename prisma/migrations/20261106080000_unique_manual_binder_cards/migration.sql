CREATE TEMP TABLE "_ManualBinderCardMergeMap" AS
SELECT
  "id" AS "sourceId",
  MIN("id") OVER (
    PARTITION BY
      "binderId",
      "manualName",
      COALESCE("manualSetName", ''),
      COALESCE("manualNumber", '')
  ) AS "targetId"
FROM "collection"."BinderCard"
WHERE "cardId" IS NULL;

CREATE TEMP TABLE "_ManualBinderCardStateMerge" AS
SELECT
  mapping."targetId" AS "binderCardId",
  state."state",
  SUM(state."quantity")::integer AS "quantity"
FROM "collection"."CardState" AS state
JOIN "_ManualBinderCardMergeMap" AS mapping
  ON mapping."sourceId" = state."binderCardId"
GROUP BY mapping."targetId", state."state";

WITH totals AS (
  SELECT
    mapping."targetId" AS "id",
    SUM(card."quantity")::integer AS "quantity",
    -- The greatest generated id is the latest inserted association.
    (ARRAY_AGG(card."scanned" ORDER BY card."id" DESC))[1] AS "scanned"
  FROM "collection"."BinderCard" AS card
  JOIN "_ManualBinderCardMergeMap" AS mapping
    ON mapping."sourceId" = card."id"
  GROUP BY mapping."targetId"
)
UPDATE "collection"."BinderCard" AS card
SET "quantity" = totals."quantity", "scanned" = totals."scanned"
FROM totals
WHERE card."id" = totals."id";

UPDATE "collection"."CardState" AS state
SET "quantity" = merged."quantity"
FROM "_ManualBinderCardStateMerge" AS merged
WHERE state."binderCardId" = merged."binderCardId"
  AND state."state" = merged."state";

INSERT INTO "collection"."CardState" ("binderCardId", "state", "quantity")
SELECT merged."binderCardId", merged."state", merged."quantity"
FROM "_ManualBinderCardStateMerge" AS merged
WHERE NOT EXISTS (
  SELECT 1
  FROM "collection"."CardState" AS state
  WHERE state."binderCardId" = merged."binderCardId"
    AND state."state" = merged."state"
);

DELETE FROM "collection"."CardState" AS state
USING "_ManualBinderCardMergeMap" AS mapping
WHERE state."binderCardId" = mapping."sourceId"
  AND mapping."sourceId" <> mapping."targetId";

DELETE FROM "collection"."BinderCard" AS card
USING "_ManualBinderCardMergeMap" AS mapping
WHERE card."id" = mapping."sourceId"
  AND mapping."sourceId" <> mapping."targetId";

CREATE UNIQUE INDEX "BinderCard_manual_identity_key"
ON "collection"."BinderCard" (
  "binderId",
  "manualName",
  COALESCE("manualSetName", ''),
  COALESCE("manualNumber", '')
)
WHERE "cardId" IS NULL;

DROP TABLE "_ManualBinderCardStateMerge";
DROP TABLE "_ManualBinderCardMergeMap";
