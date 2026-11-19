import { isFinish, type FinishName } from './finish';
import { MAX_INT4 } from '../common/api-errors';

type CsvRow = { line: number; fields: string[] };

export type InventoryImportRow = {
  line: number;
  cardId: string | null;
  setName: string | null;
  number: string | null;
  name: string | null;
  finish: FinishName | null;
  quantity: number | null;
  reasonCode:
    | 'INVALID_COLUMN_COUNT'
    | 'MISSING_CARD_IDENTITY'
    | 'INVALID_FINISH'
    | 'INVALID_QUANTITY'
    | 'UNSUPPORTED_CARD_REPRESENTATION'
    | null;
};

export class InvalidInventoryCsv extends Error {}

export function parseInventoryCsv(source: string): InventoryImportRow[] {
  const [header, ...rows] = readCsv(source.replace(/^\uFEFF/, ''));
  if (!header) {
    throw new InvalidInventoryCsv('Missing CSV header');
  }

  const columns = header.fields.map((field) => field.trim().toLowerCase());
  if (new Set(columns).size !== columns.length || columns.includes('')) {
    throw new InvalidInventoryCsv('Invalid CSV header');
  }

  const idIndex = columns.findIndex((column) =>
    ['pokeledger_card_id', 'cardex_id'].includes(column),
  );
  const setIndex = columns.indexOf('set_name');
  const numberIndex = columns.findIndex((column) =>
    ['number', 'collector_number'].includes(column),
  );
  const nameIndex = columns.findIndex((column) =>
    ['name', 'product_name'].includes(column),
  );
  const finishIndex = columns.findIndex((column) =>
    ['finish', 'printing_variance'].includes(column),
  );
  const quantityIndex = columns.indexOf('quantity');

  if (
    finishIndex < 0 ||
    quantityIndex < 0 ||
    (idIndex < 0 && (setIndex < 0 || numberIndex < 0 || nameIndex < 0))
  ) {
    throw new InvalidInventoryCsv('Missing required CSV columns');
  }

  return rows.map(({ line, fields }) => {
    const read = (index: number) => fields[index]?.trim() || null;
    const cardId = read(idIndex);
    const setName = read(setIndex);
    const number = read(numberIndex);
    const name = read(nameIndex);
    const rawFinish = read(finishIndex)?.toLowerCase();
    const normalizedFinish =
      rawFinish === 'holofoil'
        ? 'holo'
        : rawFinish === 'reverseholofoil'
          ? 'reverse'
          : rawFinish;
    const finish = isFinish(normalizedFinish) ? normalizedFinish : null;
    const rawQuantity = read(quantityIndex);
    const value =
      rawQuantity && /^[0-9]+$/.test(rawQuantity) ? Number(rawQuantity) : 0;
    const quantity = value > 0 && value <= MAX_INT4 ? value : null;

    let reasonCode: InventoryImportRow['reasonCode'] = null;
    if (fields.length !== columns.length) {
      reasonCode = 'INVALID_COLUMN_COUNT';
    } else if (!cardId && !(setName && number && name)) {
      reasonCode = 'MISSING_CARD_IDENTITY';
    } else if (!finish) {
      reasonCode = 'INVALID_FINISH';
    } else if (quantity === null) {
      reasonCode = 'INVALID_QUANTITY';
    } else if (
      read(columns.indexOf('variant')) ||
      read(columns.indexOf('grade')) ||
      (read(columns.indexOf('language')) &&
        read(columns.indexOf('language'))?.toLowerCase() !== 'en') ||
      (read(columns.indexOf('game')) &&
        !['pokemon', 'pokémon'].includes(
          read(columns.indexOf('game'))!.toLowerCase(),
        )) ||
      (read(columns.indexOf('product_kind')) &&
        read(columns.indexOf('product_kind'))?.toLowerCase() !== 'card')
    ) {
      // These external attributes are not modeled by Core. Do not silently
      // assign a different variant/language/game to an official card.
      reasonCode = 'UNSUPPORTED_CARD_REPRESENTATION';
    }

    return {
      line,
      cardId,
      setName,
      number,
      name,
      finish,
      quantity,
      reasonCode,
    };
  });
}

function readCsv(source: string): CsvRow[] {
  const rows: CsvRow[] = [];
  let fields: string[] = [];
  let field = '';
  let line = 1;
  let rowLine = 1;
  let state: 'start' | 'bare' | 'quoted' | 'closed' = 'start';

  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (state === 'quoted') {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        state = 'closed';
      } else {
        field += char;
        if (char === '\n' || (char === '\r' && source[index + 1] !== '\n'))
          line++;
      }
      continue;
    }

    if (char === ',') {
      fields.push(field);
      field = '';
      state = 'start';
    } else if (char === '\n' || char === '\r') {
      if (state !== 'start' || fields.length) {
        rows.push({ line: rowLine, fields: [...fields, field] });
      }
      if (char === '\r' && source[index + 1] === '\n') index++;
      rowLine = ++line;
      fields = [];
      field = '';
      state = 'start';
    } else if (char === '"' && state === 'start') {
      state = 'quoted';
    } else if (char === '"' || state === 'closed') {
      throw new InvalidInventoryCsv(`Malformed CSV at line ${line}`);
    } else {
      field += char;
      state = 'bare';
    }
  }

  if (state === 'quoted') {
    throw new InvalidInventoryCsv(`Unclosed CSV field at line ${rowLine}`);
  }
  if (state !== 'start' || fields.length) {
    rows.push({ line: rowLine, fields: [...fields, field] });
  }
  return rows;
}
