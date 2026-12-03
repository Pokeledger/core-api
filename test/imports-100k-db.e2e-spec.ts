// P2A26E1-215 : un export de 100 000 lignes se réimporte dans un autre compte (aperçu puis
// confirmation), contre un VRAI PostgreSQL. Ignoré tant que TEST_DATABASE_URL n'est pas défini.
// Préparer la base comme pour inventory-db.e2e-spec.ts, puis :
//   TEST_DATABASE_URL=postgresql://... npm run test:db -- imports-100k
// Les durées d'export, d'aperçu et de confirmation sont affichées (console) et, si
// IMPORT_100K_REPORT est défini, écrites dans ce fichier JSON (preuve à joindre au ticket).
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import type { Response } from 'express';
import type { AuthenticatedSession } from '../src/auth-guard';
import {
  ImportsService,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
} from '../src/collection/imports.service';
import { InventoryExportController } from '../src/collection/inventory-export.controller';
import { PrismaService } from '../src/prisma/prisma.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;
// 33 334 cartes x 3 finitions = 100 002 possessions possibles ; on en garde 100 000.
const CARDS = 33_334;
const ROWS = 100_000;
const SET_ID = 'qa-p2a26e1-215';

describeDb('100 000-row export and re-import against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let imports: ImportsService;
  let exporter: InventoryExportController;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    imports = new ImportsService(prisma);
    exporter = new InventoryExportController(prisma);
    // Catalogue synthétique réutilisable d'une exécution à l'autre (ON CONFLICT).
    await prisma.$executeRaw`INSERT INTO catalog.sets (id, name, total)
      VALUES (${SET_ID}, 'QA, P2A26E1-215 "100k"', ${CARDS}) ON CONFLICT DO NOTHING`;
    await prisma.$executeRaw`INSERT INTO catalog.cards
        (id, provider_id, "setId", name, collection_number, has_normal, has_holo, has_reverse, status)
      SELECT ${SET_ID} || '-' || n, ${SET_ID} || '-' || n, ${SET_ID},
             'QA Card ' || n, n::text, true, true, true, 'active'
      FROM generate_series(1, ${CARDS}) AS n
      ON CONFLICT DO NOTHING`;
  }, 120_000);

  afterAll(async () => {
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  async function exportCsv(userId: string) {
    let body = '';
    const response = {
      setHeader: () => response,
      send: (text: string) => {
        body = text;
        return response;
      },
    };
    await exporter.export(
      { userId } as AuthenticatedSession,
      {},
      response as unknown as Response,
    );
    return body;
  }

  it('re-imports a 100 000-row export into another account, then refuses one more row', async () => {
    const source = randomUUID();
    const target = randomUUID();
    // Compte A : 100 000 possessions distinctes (carte x finition), quantités variées.
    await prisma.$executeRaw`INSERT INTO collection.items ("userId", "cardId", finish, quantity)
      SELECT ${source}::uuid, c.id, f.finish::collection."Finish", 1 + (row_number() OVER () % 7)
      FROM catalog.cards c CROSS JOIN (VALUES ('normal'), ('holo'), ('reverse')) AS f(finish)
      WHERE c."setId" = ${SET_ID}
      ORDER BY c.id, f.finish
      LIMIT ${ROWS}`;

    const timings: Record<string, number> = {};
    let start = performance.now();
    const csv = await exportCsv(source);
    timings.exportMs = Math.round(performance.now() - start);
    const file = Buffer.from(csv, 'utf-8');
    const dataRows = csv.trimEnd().split('\r\n').length - 1;
    expect(dataRows).toBe(ROWS);
    expect(file.length).toBeLessThanOrEqual(MAX_IMPORT_BYTES);

    start = performance.now();
    const preview = await imports.preview(target, 'pokeledger_csv_v1', file);
    timings.previewMs = Math.round(performance.now() - start);
    expect(preview.summary).toMatchObject({
      validRows: ROWS,
      unrecognized: 0,
      invalidRows: 0,
    });

    start = performance.now();
    const result = await imports.confirm(target, preview.id, {
      previewRevision: preview.revision,
    });
    timings.confirmMs = Math.round(performance.now() - start);
    expect(result).toMatchObject({
      status: 'completed',
      summary: { cardsCreated: ROWS, cardsUpdated: 0, unrecognized: 0 },
    });

    // Même inventaire, carte par carte et finition par finition.
    const [diff] = await prisma.$queryRaw<{ missing: bigint }[]>`
      SELECT count(*) AS missing FROM collection.items a
      LEFT JOIN collection.items b
        ON b."userId" = ${target}::uuid AND b."cardId" = a."cardId"
       AND b.finish = a.finish AND b.quantity = a.quantity
      WHERE a."userId" = ${source}::uuid AND b.id IS NULL`;
    expect(Number(diff.missing)).toBe(0);
    expect(await prisma.item.count({ where: { userId: target } })).toBe(ROWS);
    expect(
      await prisma.importEvent.count({ where: { importId: preview.id } }),
    ).toBe(1);

    // Rejouer la confirmation n'ajoute rien.
    await imports.confirm(target, preview.id, {
      previewRevision: preview.revision,
    });
    expect(
      await prisma.importEvent.count({ where: { importId: preview.id } }),
    ).toBe(1);

    // Une ligne de plus : refus clair, rien n'est enregistré.
    const tooMany = Buffer.concat([
      file,
      Buffer.from(`${SET_ID}-1,normal,1\r\n`),
    ]);
    await expect(
      imports.preview(target, 'pokeledger_csv_v1', tooMany),
    ).rejects.toMatchObject({
      response: {
        code: 'IMPORT_TOO_LARGE',
        message: `CSV must contain at most ${MAX_IMPORT_ROWS} data rows`,
      },
    });

    const report = {
      ticket: 'P2A26E1-215',
      rows: ROWS,
      bytes: file.length,
      ...timings,
      measuredAt: new Date().toISOString(),
    };
    console.log(JSON.stringify(report));
    if (process.env.IMPORT_100K_REPORT)
      writeFileSync(
        process.env.IMPORT_100K_REPORT,
        JSON.stringify(report, null, 2),
      );
  }, 600_000);
});
