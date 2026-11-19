-- Marketplace d'echange (P2A26E1-59, 164 a 169) : amis, demandes d'ami et propositions.
-- Aucune cle vers auth.users : les comptes sont les profils (`collection.profiles`, id = id du
-- compte Auth), crees au premier passage d'un compte (ProfilesService.ensureProfile).

CREATE TYPE "collection"."friend_request_status" AS ENUM ('pending', 'accepted', 'rejected');
CREATE TYPE "collection"."trade_proposal_status" AS ENUM ('pending', 'accepted', 'rejected', 'cancelled');

-- Le proprietaire de l'offre, copie de items."userId", pour filtrer la visibilite (profil
-- public, ami) en SQL. Nul pour une offre creee avant cette migration par un compte sans
-- profil : elle reste lisible par son proprietaire et invisible des autres. Rien n'est supprime.
ALTER TABLE "collection"."trade_offers" ADD COLUMN "owner_id" UUID;
UPDATE "collection"."trade_offers" AS offer
SET "owner_id" = item."userId"
FROM "collection"."items" AS item
WHERE item."id" = offer."item_id"
  AND EXISTS (SELECT 1 FROM "collection"."profiles" AS profile WHERE profile."id" = item."userId");
CREATE INDEX "trade_offers_owner_id_idx" ON "collection"."trade_offers"("owner_id");
ALTER TABLE "collection"."trade_offers" ADD CONSTRAINT "trade_offers_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "collection"."profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "collection"."friend_requests" (
    "id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "recipient_id" UUID NOT NULL,
    "status" "collection"."friend_request_status" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "friend_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "friend_requests_not_self" CHECK ("sender_id" <> "recipient_id")
);
CREATE INDEX "friend_requests_recipient_status_idx" ON "collection"."friend_requests"("recipient_id", "status", "created_at", "id");
CREATE INDEX "friend_requests_sender_status_idx" ON "collection"."friend_requests"("sender_id", "status", "created_at", "id");
-- Une seule demande en attente par paire, quel que soit le sens (index partiel : migration seule).
CREATE UNIQUE INDEX "friend_requests_one_pending_per_pair" ON "collection"."friend_requests"(LEAST("sender_id", "recipient_id"), GREATEST("sender_id", "recipient_id")) WHERE "status" = 'pending';
ALTER TABLE "collection"."friend_requests" ADD CONSTRAINT "friend_requests_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "collection"."profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection"."friend_requests" ADD CONSTRAINT "friend_requests_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "collection"."profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Une amitie = une ligne, la plus petite identite d'abord (pas de doublon dans l'autre sens).
CREATE TABLE "collection"."friendships" (
    "user_low_id" UUID NOT NULL,
    "user_high_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "friendships_pkey" PRIMARY KEY ("user_low_id", "user_high_id"),
    CONSTRAINT "friendships_ordered" CHECK ("user_low_id" < "user_high_id")
);
CREATE INDEX "friendships_user_high_id_idx" ON "collection"."friendships"("user_high_id");
ALTER TABLE "collection"."friendships" ADD CONSTRAINT "friendships_user_low_id_fkey" FOREIGN KEY ("user_low_id") REFERENCES "collection"."profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection"."friendships" ADD CONSTRAINT "friendships_user_high_id_fkey" FOREIGN KEY ("user_high_id") REFERENCES "collection"."profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "collection"."trade_proposals" (
    "id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" "collection"."trade_proposal_status" NOT NULL DEFAULT 'pending',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),

    CONSTRAINT "trade_proposals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "trade_proposals_quantity_positive" CHECK ("quantity" > 0),
    CONSTRAINT "trade_proposals_not_self" CHECK ("requester_id" <> "owner_id")
);
CREATE INDEX "trade_proposals_owner_status_idx" ON "collection"."trade_proposals"("owner_id", "status", "created_at", "id");
CREATE INDEX "trade_proposals_requester_status_idx" ON "collection"."trade_proposals"("requester_id", "status", "created_at", "id");
CREATE INDEX "trade_proposals_offer_id_idx" ON "collection"."trade_proposals"("offer_id");
ALTER TABLE "collection"."trade_proposals" ADD CONSTRAINT "trade_proposals_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "collection"."trade_offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection"."trade_proposals" ADD CONSTRAINT "trade_proposals_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "collection"."profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection"."trade_proposals" ADD CONSTRAINT "trade_proposals_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "collection"."profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Les cartes proposees en retour (`offeredItems`) : une reference privee a la possession du
-- demandeur (revalidee a l'acceptation, jamais montree) et l'instantane carte + finition +
-- quantite que voient les deux participants. Pas de cle vers items : le retrait d'une
-- possession doit rendre l'acceptation impossible (409), pas effacer la ligne.
CREATE TABLE "collection"."trade_proposal_cards" (
    "id" UUID NOT NULL,
    "proposal_id" UUID NOT NULL,
    "item_id" INTEGER NOT NULL,
    "card_id" TEXT NOT NULL,
    "finish" "collection"."Finish" NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "trade_proposal_cards_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "trade_proposal_cards_quantity_positive" CHECK ("quantity" > 0)
);
CREATE UNIQUE INDEX "trade_proposal_cards_proposal_item_key" ON "collection"."trade_proposal_cards"("proposal_id", "item_id");
ALTER TABLE "collection"."trade_proposal_cards" ADD CONSTRAINT "trade_proposal_cards_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "collection"."trade_proposals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection"."trade_proposal_cards" ADD CONSTRAINT "trade_proposal_cards_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "catalog"."cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
