BEGIN;

-- P2A26E1-199 : purges faites par Core après une suppression de compte. Auth inscrit la demande dans
-- auth.account_deletions (Core n'y a que SELECT) ; Core note ici chaque purge terminée, dans la même
-- transaction que les suppressions. Pas de clé étrangère vers auth (règle d'architecture).
CREATE TABLE collection.account_purges (
    user_id UUID PRIMARY KEY,
    purged_at TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

COMMIT;
