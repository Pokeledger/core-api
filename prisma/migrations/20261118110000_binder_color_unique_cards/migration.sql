BEGIN;

ALTER TABLE "collection"."binders"
  ADD COLUMN "color" TEXT,
  ADD CONSTRAINT "binders_color_check" CHECK ("color" ~ '^#[0-9A-F]{6}$');

ALTER TABLE "collection"."binder_cards" ADD COLUMN "cardId" TEXT;

UPDATE "collection"."binder_cards" AS entry
SET "cardId" = item."cardId"
FROM "collection"."items" AS item
WHERE entry."itemId" = item."id";

-- Keep the first entry's ID and position. Use the selected cover among the
-- linked finishes (`items.cover`, added by 20261118100000_possession_cover which
-- runs first), otherwise keep the first finish.
CREATE TEMP TABLE binder_card_representatives ON COMMIT DROP AS
SELECT entry."id",
  first_value(entry."id") OVER (
    PARTITION BY entry."binderId", entry."cardId"
    ORDER BY entry."position", entry."id"
  ) AS first_id,
  first_value(entry."itemId") OVER (
    PARTITION BY entry."binderId", entry."cardId"
    ORDER BY item."cover" DESC,
      entry."position", entry."id"
  ) AS representative_item_id
FROM "collection"."binder_cards" AS entry
JOIN "collection"."items" AS item ON item."id" = entry."itemId";

DELETE FROM "collection"."binder_cards" AS entry
USING binder_card_representatives AS representative
WHERE entry."id" = representative."id" AND representative."id" <> representative.first_id;

UPDATE "collection"."binder_cards" AS entry
SET "itemId" = representative.representative_item_id
FROM binder_card_representatives AS representative
WHERE entry."id" = representative.id AND representative.id = representative.first_id
  AND entry."itemId" <> representative.representative_item_id;

ALTER TABLE "collection"."binder_cards"
  ALTER COLUMN "cardId" SET NOT NULL,
  DROP CONSTRAINT "binder_cards_itemId_fkey";
DROP INDEX "collection"."binder_cards_binderId_itemId_key";

CREATE UNIQUE INDEX "items_id_cardId_key"
  ON "collection"."items" ("id", "cardId");
CREATE UNIQUE INDEX "binder_cards_binderId_cardId_key"
  ON "collection"."binder_cards" ("binderId", "cardId");
CREATE INDEX "binder_cards_itemId_cardId_idx"
  ON "collection"."binder_cards" ("itemId", "cardId");

ALTER TABLE "collection"."binder_cards"
  ADD CONSTRAINT "binder_cards_itemId_cardId_fkey"
  FOREIGN KEY ("itemId", "cardId")
  REFERENCES "collection"."items" ("id", "cardId")
  ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
