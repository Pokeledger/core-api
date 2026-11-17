import { InvalidInventoryCsv, parseInventoryCsv } from './import-csv';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Inventory CSV', () => {
  const header = 'pokeledger_card_id,finish,quantity';
  it('accepts UTF-8 BOM, CRLF, quoted commas, escaped quotes and newlines', () => {
    const rows = parseInventoryCsv(
      '\uFEFF' + header + '\r\n"a,""b\nc",normal,2\r\n',
    );
    expect(rows[0]).toMatchObject({
      cardId: 'a,"b\nc',
      quantity: 2,
      reasonCode: null,
      line: 2,
    });
  });
  it.each(['"open', 'a"b,normal,1', '"a"x,normal,1'])(
    'rejects malformed quoting %s',
    (row) => {
      expect(() => parseInventoryCsv(header + '\n' + row)).toThrow(
        InvalidInventoryCsv,
      );
    },
  );
  it.each(['quantity,quantity,finish', 'name,quantity', ',finish,quantity'])(
    'rejects header %s',
    (value) => {
      expect(() => parseInventoryCsv(value)).toThrow(InvalidInventoryCsv);
    },
  );
  it.each(['0', '-1', '1.5', '2147483648', '1e2', 'NaN'])(
    'rejects quantity %s per row',
    (quantity) => {
      expect(
        parseInventoryCsv(header + `\na,normal,${quantity}`)[0].reasonCode,
      ).toBe('INVALID_QUANTITY');
    },
  );
  it('signals an external language instead of silently mapping it', () => {
    expect(
      parseInventoryCsv(header + ',language\na,normal,1,Japanese')[0]
        .reasonCode,
    ).toBe('UNSUPPORTED_CARD_REPRESENTATION');
  });
  it('accepts an empty exported inventory', () => {
    expect(parseInventoryCsv(header + '\r\n')).toEqual([]);
  });
  it('parses the original official CollectHolo sample and flags unrepresentable rows', () => {
    const rows = parseInventoryCsv(
      readFileSync(
        join(process.cwd(), 'test/fixtures-collectholo-portfolio.csv'),
        'utf8',
      ),
    );
    expect(rows).toHaveLength(15);
    expect(rows[0]).toMatchObject({
      name: 'Charizard ex',
      finish: 'holo',
      quantity: 1,
      reasonCode: null,
    });
    expect(rows[1].reasonCode).toBe('UNSUPPORTED_CARD_REPRESENTATION');
    expect(rows[3].reasonCode).toBe('UNSUPPORTED_CARD_REPRESENTATION');
  });
});
