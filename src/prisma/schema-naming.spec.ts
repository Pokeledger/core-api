import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const schema = readFileSync(
  join(process.cwd(), 'prisma/schema.prisma'),
  'utf8',
);

const modelBlocks = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(
  ([, name, body]) => ({ name, body }),
);

describe('prisma schema naming', () => {
  it('finds the models of the schema', () => {
    expect(modelBlocks.length).toBeGreaterThan(0);
  });

  it.each(modelBlocks)(
    'maps model $name to a lowercase snake_case table',
    ({ body }) => {
      const mapped = /@@map\("([a-z][a-z0-9_]*)"\)/.exec(body);

      expect(mapped).not.toBeNull();
    },
  );
});
