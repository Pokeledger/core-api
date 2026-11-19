ALTER TABLE "collection"."items"
  ADD COLUMN "cover" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "items_one_cover_per_user_card"
  ON "collection"."items" ("userId", "cardId")
  WHERE "cover";
