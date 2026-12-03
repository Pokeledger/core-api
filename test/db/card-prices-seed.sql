-- Prix de test pour valuation-db.e2e-spec.ts (vraies colonnes de catalog-sync).
-- A charger apres catalog-seed.sql, une fois TOUTES les migrations de catalog-sync appliquees
-- (dont `20261118130000_card_prices` et `20261203120000_card_price_read_date`).
INSERT INTO catalog.card_prices (card_id, finish, amount, currency, source, referenced_at) VALUES
 ('swsh3-136', 'normal',  0.24, 'USD', 'TCGplayer', '2026-11-08 10:20:36.190+00'),
 ('swsh3-136', 'holo',    5.50, 'USD', 'TCGplayer', '2026-11-08 10:20:36.190+00'),
 -- Prix d'une finition que l'utilisateur ne possede pas : ne doit jamais servir aux autres finitions.
 ('swsh3-201', 'normal', 99.00, 'USD', 'TCGplayer', '2026-11-08 10:20:36.190+00'),
 ('swsh3-201', 'holo',  120.35, 'USD', 'TCGplayer', '2026-11-08 10:20:36.190+00'),
 -- Carte retiree du catalogue : son dernier prix connu reste date, donc visible comme tel.
 ('old-1',     'normal',  0.10, 'USD', 'TCGplayer', '2026-10-01 00:00:00+00'),
 -- Prix de zero : connu, donc valide (jamais confondu avec « inconnu »).
 ('sv1-190',   'normal',  0.00, 'USD', 'TCGplayer', '2026-11-08 10:20:36.190+00');

-- Prix sans date chez Cardex : la date enregistree est celle de la lecture.
UPDATE catalog.card_prices SET referenced_at_is_read_date = true WHERE card_id = 'sv1-190';
