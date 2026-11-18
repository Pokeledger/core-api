-- P2A26E1-163 : cartes declarees disponibles a l'echange (offres). Une offre pointe vers une
-- possession du compte ; elle disparait avec elle (ON DELETE CASCADE). Le proprietaire est
-- celui de la possession : aucune cle vers auth.users.
CREATE TYPE "collection"."trade_offer_status" AS ENUM ('active', 'withdrawn');

CREATE TABLE "collection"."trade_offers" (
    "id" UUID NOT NULL,
    "item_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "status" "collection"."trade_offer_status" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "trade_offers_pkey" PRIMARY KEY ("id"),
    -- Une quantite offerte est un entier positif.
    CONSTRAINT "trade_offers_quantity_positive" CHECK ("quantity" > 0)
);

CREATE INDEX "trade_offers_item_id_idx" ON "collection"."trade_offers"("item_id");

CREATE INDEX "trade_offers_status_created_at_id_idx" ON "collection"."trade_offers"("status", "created_at", "id");

-- Une possession n'a qu'une offre active : les quantites offertes ne peuvent donc pas, ensemble,
-- depasser le stock. Prisma ne sait pas decrire un index partiel : il n'est que dans la migration.
CREATE UNIQUE INDEX "trade_offers_one_active_per_item" ON "collection"."trade_offers"("item_id") WHERE "status" = 'active';

ALTER TABLE "collection"."trade_offers" ADD CONSTRAINT "trade_offers_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "collection"."items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
