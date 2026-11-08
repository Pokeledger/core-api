-- Catalogue de test pour inventory-db.e2e-spec.ts (vraies colonnes de catalog-sync).
-- A charger apres la migration 0_init_catalog de catalog-sync.
INSERT INTO catalog.sets (id, name, series, total) VALUES
 ('swsh3', 'Darkness Ablaze', 'Sword & Shield', 201),
 ('sv1', 'Scarlet & Violet', 'Scarlet & Violet', 198);

INSERT INTO catalog.cards (id, provider_id, "setId", name, collection_number, pokedex_numbers, rarity, supertype, types, is_secret, has_normal, has_holo, has_reverse, status) VALUES
 ('swsh3-136', 'swsh3-136', 'swsh3', 'Eevee', '136', ARRAY[133], 'Rare', 'Pokémon', ARRAY['Colorless'], false, true, true, null, 'active'),
 ('swsh3-201', 'swsh3-201', 'swsh3', 'Eevee VMAX', '201', ARRAY[133], 'Rare Secret', 'Pokémon', ARRAY['Colorless'], true, null, true, false, 'active'),
 ('sv1-1', 'sv1-1', 'sv1', 'Bulbasaur', '1', ARRAY[1], 'Common', 'Pokémon', ARRAY['Grass'], null, null, null, null, 'active'),
 ('sv1-190', 'sv1-190', 'sv1', 'Grass Energy', '190', ARRAY[]::int[], 'Common', 'Energy', ARRAY[]::text[], false, null, null, null, 'active'),
 ('sv1-170', 'sv1-170', 'sv1', 'Professor Oak', '170', ARRAY[]::int[], 'Uncommon', 'Trainer', ARRAY[]::text[], false, null, null, null, 'active'),
 ('old-1', 'old-1', 'sv1', 'Old Card', '2', ARRAY[]::int[], 'Common', 'Pokémon', ARRAY[]::text[], false, true, true, true, 'retired');
