-- Vue `collection.owned_cards` : la liste des cartes du CATALOGUE possedees par au moins un compte
-- (P2A26E1-211). catalog-sync la lit pour rafraichir les prix de ces cartes seulement.
--
-- Contrat : une seule colonne `card_id` (texte, valeurs distinctes). Les cartes locales
-- (`catalog.cards.owner_id` non nul) sont exclues. Aucun identifiant de compte, aucune
-- quantite, aucune finition, aucune date n'est exposee.
--
-- Droits : catalog_sync_svc recoit USAGE sur le schema `collection` et SELECT sur cette vue,
-- rien d'autre (ni `collection.items`, ni aucune autre table). La vue s'execute avec les droits
-- de son proprietaire (core_svc, qui migre) : le droit sur la vue suffit. Pas de
-- `security_invoker`. Aucune securite par ligne (RLS) n'existe sur `collection.items`, et celle de
-- `catalog.cards` n'est pas FORCEE (elle ne vise que catalog_sync_svc) : le proprietaire core_svc la
-- contourne, la vue n'est donc pas videe. Si un jour FORCE ROW LEVEL SECURITY est ajoute sur
-- `collection.items` ou `catalog.cards`, il faudra une policy pour core_svc, sinon la vue sera vide.
--
-- PREREQUIS : les tables `collection.items` et `catalog.cards` existent. Le role
-- catalog_sync_svc est cree par l'infra ; s'il n'existe pas (base de developpement), la vue est
-- creee et les droits sont simplement sautes.

CREATE OR REPLACE VIEW "collection"."owned_cards" AS
SELECT DISTINCT i."cardId" AS card_id
FROM "collection"."items" i
JOIN "catalog"."cards" c ON c."id" = i."cardId"
WHERE c."owner_id" IS NULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'catalog_sync_svc') THEN
        GRANT USAGE ON SCHEMA "collection" TO catalog_sync_svc;
        GRANT SELECT ON "collection"."owned_cards" TO catalog_sync_svc;
    END IF;
END $$;
