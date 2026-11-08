-- Inventaire : la quantite n'existe qu'a un seul endroit (RM-BND-10).
--   items        = une ligne par (utilisateur, carte, finition), avec la quantite.
--   binder_cards = simple lien classeur -> possession, avec la position.
-- Trois finitions seulement (RM-INV-03).
--
-- ATTENTION, DESTRUCTIF : supprime les anciennes tables "BinderCard" et
-- "CardState" (quantite par classeur, etats a quatre valeurs) et leur enum.
-- Les migrations precedentes n'ont jamais ete appliquees a une base partagee
-- (voir README) : il n'y a donc pas de donnees a conserver.

CREATE TYPE "collection"."Finish" AS ENUM ('normal', 'holo', 'reverse');

CREATE TABLE "collection"."items" (
    "id" SERIAL NOT NULL,
    "userId" UUID NOT NULL,
    "cardId" TEXT NOT NULL,
    "finish" "collection"."Finish" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "scanned" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "items_pkey" PRIMARY KEY ("id"),
    -- RM-INV-02 : quantite entiere >= 1 (Prisma ne sait pas decrire ce CHECK).
    CONSTRAINT "items_quantity_check" CHECK ("quantity" >= 1)
);

-- RM-INV-01 : unique par (utilisateur, carte, finition).
CREATE UNIQUE INDEX "items_userId_cardId_finish_key"
    ON "collection"."items"("userId", "cardId", "finish");
CREATE INDEX "items_userId_idx" ON "collection"."items"("userId");

-- Pas de cle etrangere vers auth.users (regle d'architecture n.4).
ALTER TABLE "collection"."items"
    ADD CONSTRAINT "items_cardId_fkey" FOREIGN KEY ("cardId")
    REFERENCES "catalog"."cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP TABLE IF EXISTS "collection"."CardState";
DROP TABLE IF EXISTS "collection"."BinderCard";
DROP TYPE IF EXISTS "collection"."CardStateValue";

CREATE TABLE "collection"."binder_cards" (
    "id" SERIAL NOT NULL,
    "binderId" INTEGER NOT NULL,
    "itemId" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "binder_cards_pkey" PRIMARY KEY ("id")
);

-- RM-BND-04 : associer deux fois = pas de doublon.
CREATE UNIQUE INDEX "binder_cards_binderId_itemId_key"
    ON "collection"."binder_cards"("binderId", "itemId");

-- RM-BND-02 / RM-INV-09 : supprimer un classeur ou une possession retire
-- les associations, jamais l'inverse.
ALTER TABLE "collection"."binder_cards"
    ADD CONSTRAINT "binder_cards_binderId_fkey" FOREIGN KEY ("binderId")
    REFERENCES "collection"."Binder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection"."binder_cards"
    ADD CONSTRAINT "binder_cards_itemId_fkey" FOREIGN KEY ("itemId")
    REFERENCES "collection"."items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
