BEGIN;

-- P2A26E1-200 : préférences d'affichage du compte (thème, mode sombre, langue).
-- Une ligne par compte, créée au premier PATCH ; sans ligne, l'API renvoie les défauts.
-- Pas de clé étrangère vers auth.users (règle d'architecture) : id = user_id de la session.
CREATE TYPE collection.theme_key AS ENUM (
    'eevee', 'vaporeon', 'jolteon', 'flareon', 'espeon', 'umbreon', 'leafeon', 'glaceon', 'sylveon'
);
CREATE TYPE collection.dark_mode AS ENUM ('system', 'light', 'dark');
CREATE TYPE collection.app_language AS ENUM ('system', 'fr', 'en');

CREATE TABLE collection.account_preferences (
    user_id UUID PRIMARY KEY,
    theme collection.theme_key NOT NULL DEFAULT 'eevee',
    dark_mode collection.dark_mode NOT NULL DEFAULT 'system',
    language collection.app_language NOT NULL DEFAULT 'system',
    updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

COMMIT;
