import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Genere `src/pokemon/species-names.ts` (les noms anglais des especes Pokemon, par
// numero national) depuis `pokemon_species_names.csv` de PokeAPI.
//
//   node scripts/generate-pokemon-species.mjs <pokemon_species_names.csv> [sortie.ts]
//
// Source : https://github.com/PokeAPI/pokeapi/blob/master/data/v2/csv/pokemon_species_names.csv
// (`local_language_id` 9 = anglais, comme les cartes de Cardex). Le script refuse un
// fichier qui a un trou, un doublon ou un nom vide : aucun nom n'est jamais invente.

const ENGLISH_LANGUAGE_ID = '9';
const DEFAULT_OUTPUT = 'src/pokemon/species-names.ts';

// Lecture CSV (RFC 4180) : champs entre guillemets, guillemets doubles, sauts de ligne.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
    } else field += char;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function englishNames(csv) {
  const [header, ...rows] = parseCsv(csv);
  const column = (name) => {
    const index = header.indexOf(name);
    if (index < 0) throw new Error(`Colonne absente du CSV : ${name}`);
    return index;
  };
  const [idColumn, languageColumn, nameColumn] = [
    'pokemon_species_id',
    'local_language_id',
    'name',
  ].map(column);
  const names = new Map();
  for (const row of rows) {
    if (row[languageColumn] !== ENGLISH_LANGUAGE_ID) continue;
    const id = Number(row[idColumn]);
    const name = row[nameColumn].trim();
    if (!Number.isInteger(id) || id < 1)
      throw new Error(`Numero invalide : ${row[idColumn]}`);
    if (name === '') throw new Error(`Nom vide pour l'espece ${id}`);
    if (names.has(id)) throw new Error(`Espece en double : ${id}`);
    names.set(id, name);
  }
  const last = Math.max(...names.keys());
  const missing = Array.from({ length: last }, (_, index) => index + 1).filter(
    (id) => !names.has(id),
  );
  if (missing.length > 0)
    throw new Error(`Especes manquantes : ${missing.join(', ')}`);
  return Array.from({ length: last }, (_, index) => names.get(index + 1));
}

const quote = (name) =>
  `'${name.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

export function renderModule(names, sha256, date) {
  return [
    '// Fichier genere par scripts/generate-pokemon-species.mjs : ne pas modifier a la main.',
    '//',
    '// Noms anglais des especes Pokemon, par numero national (RM-SCN-03 : le numero identifie',
    '// une espece, pas une carte). Source : PokeAPI, data/v2/csv/pokemon_species_names.csv,',
    `// langue 9 (anglais), telecharge le ${date}, SHA-256 ${sha256}.`,
    '// Les donnees viennent des jeux ; les noms appartiennent a leurs ayants droit.',
    "// L'index du tableau est le numero national moins 1.",
    'export const POKEMON_SPECIES_NAMES: readonly string[] = [',
    ...names.map((name) => `  ${quote(name)},`),
    '];',
    '',
  ].join('\n');
}

export function main(argv) {
  const [csvPath, output = DEFAULT_OUTPUT] = argv;
  if (!csvPath)
    throw new Error(
      'Usage : node scripts/generate-pokemon-species.mjs <csv> [sortie.ts]',
    );
  const bytes = readFileSync(resolve(csvPath));
  const names = englishNames(bytes.toString('utf8'));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(resolve(output), renderModule(names, sha256, date));
  return { count: names.length, sha256, output: resolve(output) };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  console.log(main(process.argv.slice(2)));
}
