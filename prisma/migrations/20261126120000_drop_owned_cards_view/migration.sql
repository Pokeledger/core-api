-- Retire la vue `collection.owned_cards` (P2A26E1-211) et le droit de catalog_sync_svc sur le
-- schema `collection` (P2A26E1-212). catalog-sync detecte desormais les changements de prix par
-- empreinte : la vue ne sert plus, et le moindre privilege veut que catalog_sync_svc n'ait plus
-- aucun droit sur `collection`. La migration 20261126090000 reste telle quelle (historique).
--
-- Rejouable : DROP VIEW IF EXISTS, REVOKE sans effet s'il n'y a rien a retirer. Le role est cree
-- par l'infra ; s'il n'existe pas (base de developpement), le REVOKE est simplement saute.
-- Retirer USAGE retire aussi, de fait, tout acces aux objets du schema : le SELECT sur la vue
-- disparait avec la vue.

DROP VIEW IF EXISTS "collection"."owned_cards";

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'catalog_sync_svc') THEN
        REVOKE USAGE ON SCHEMA "collection" FROM catalog_sync_svc;
    END IF;
END $$;
