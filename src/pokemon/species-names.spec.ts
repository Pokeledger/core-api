import { POKEMON_SPECIES_NAMES } from './species-names';

// Le fichier est genere depuis PokeAPI (scripts/generate-pokemon-species.mjs) : ces
// tests gardent ses garanties (un nom par numero, aucun trou) et quelques noms connus.
describe('POKEMON_SPECIES_NAMES', () => {
  it('has one name for every national number from 1 to 1025', () => {
    expect(POKEMON_SPECIES_NAMES).toHaveLength(1025);
  });

  it('has no blank, padded or repeated name', () => {
    for (const name of POKEMON_SPECIES_NAMES) {
      expect(name).toBe(name.trim());
      expect(name).not.toBe('');
    }
    expect(new Set(POKEMON_SPECIES_NAMES).size).toBe(1025);
  });

  it.each([
    [1, 'Bulbasaur'],
    [25, 'Pikachu'],
    [29, 'Nidoran♀'],
    [83, 'Farfetch’d'],
    [122, 'Mr. Mime'],
    [133, 'Eevee'],
    [677, 'Espurr'],
    [1025, 'Pecharunt'],
  ])('names species %i %s (index = number - 1)', (number, name) => {
    expect(POKEMON_SPECIES_NAMES[number - 1]).toBe(name);
  });
});
