-- Crée le journal des migrations de Core dans le schéma `collection`, s'il manque.
--
-- Pourquoi : le datasource de Core déclare deux schémas (`catalog` et `collection`). Dans une
-- base où `catalog` contient déjà des tables d'un AUTRE historique (celui de catalog-sync),
-- Prisma refuse de créer son propre journal : erreur P3005 / « migration persistence is not
-- initialized ». Avec le journal déjà présent, `prisma migrate deploy` fonctionne.
--
-- Même structure que celle créée par Prisma. `IF NOT EXISTS` : sans effet si le journal existe.
CREATE TABLE IF NOT EXISTS "collection"."_prisma_migrations" (
    "id"                    VARCHAR(36) PRIMARY KEY NOT NULL,
    "checksum"              VARCHAR(64) NOT NULL,
    "finished_at"           TIMESTAMPTZ,
    "migration_name"        VARCHAR(255) NOT NULL,
    "logs"                  TEXT,
    "rolled_back_at"        TIMESTAMPTZ,
    "started_at"            TIMESTAMPTZ NOT NULL DEFAULT now(),
    "applied_steps_count"   INTEGER NOT NULL DEFAULT 0
);
