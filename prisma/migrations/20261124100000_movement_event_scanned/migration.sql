BEGIN;

-- P2A26E1-201 : le mode d'ajout est porté par l'acquisition. `true` = acquisition confirmée depuis un
-- scan (déclarée par le client), `false` = ajout manuel, ancien client qui omet le champ, ou événement
-- antérieur à cette migration (inconnu : rien n'est reconstitué depuis `collection.items.scanned`).
-- Retraits et corrections restent à `false` ; la route ne l'expose que pour une acquisition.
ALTER TABLE history.movement_events
    ADD COLUMN scanned BOOLEAN NOT NULL DEFAULT false;

COMMIT;
