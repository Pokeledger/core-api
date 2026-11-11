CREATE TYPE "collection"."WishlistPriority" AS ENUM ('Haute', 'Moyenne', 'Basse');

CREATE TABLE "collection"."wishlists" (
    "id" SERIAL NOT NULL,
    "userId" UUID NOT NULL,
    "cardId" TEXT NOT NULL,
    "priority" "collection"."WishlistPriority" NOT NULL,

    CONSTRAINT "wishlists_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "wishlists_userId_idx" ON "collection"."wishlists"("userId");

ALTER TABLE "collection"."wishlists"
    ADD CONSTRAINT "wishlists_cardId_fkey" FOREIGN KEY ("cardId")
    REFERENCES "catalog"."cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
