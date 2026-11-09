-- Schema `collection` de Core : inventaire et classeurs.
--   items        = une ligne par (utilisateur, carte, finition), avec la quantite
--                  (RM-INV-01, RM-BND-10). Seul endroit ou vit la quantite.
--   Binder       = un classeur cree par l'utilisateur. L'inventaire, lui, est le
--                  classeur par defaut VIRTUEL : il n'a aucune ligne ici (RM-BND-09).
--   binder_cards = simple lien classeur -> possession, avec sa position.
-- Trois finitions seulement (RM-INV-03).
--
-- PREREQUIS : le schema `collection` (cree par l'infra) et la table
-- `catalog.cards` doivent exister. Les migrations du catalogue vivent dans le
-- depot catalog-sync (docs/migrations-catalogue.md) et passent AVANT celle-ci.
--
-- Cette migration remplace l'ancienne suite (renommages Cartable -> Binder,
-- cartes manuelles, etats de carte a quatre valeurs). Cette suite partait de
-- tables que aucune migration ne creait et n'a jamais ete appliquee a une base
-- partagee : une base locale de developpement qui l'aurait jouee doit etre
-- recreee (`prisma migrate reset`).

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

CREATE TABLE "collection"."binders" (
    "id" SERIAL NOT NULL,
    "userId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "complete" BOOLEAN NOT NULL,

    CONSTRAINT "binders_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "binders_userId_idx" ON "collection"."binders"("userId");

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
    REFERENCES "collection"."binders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection"."binder_cards"
    ADD CONSTRAINT "binder_cards_itemId_fkey" FOREIGN KEY ("itemId")
    REFERENCES "collection"."items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
