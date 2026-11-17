import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  MOCK_TOKEN_USER_A,
  MOCK_TOKEN_USER_B,
  MOCK_USER_A_ID,
  MOCK_USER_B_ID,
} from '../src/auth-guard/mock-session.lookup';
import {
  CATALOG_QUEUE_EVENTS_TOKEN,
  CATALOG_QUEUE_TOKEN,
} from '../src/catalog/catalog-queue.service';
import {
  CatalogVerifier,
  StubCatalogVerifier,
} from '../src/collection/catalog-verifier';
import { PrismaService } from '../src/prisma/prisma.service';

const asA = { Authorization: `Bearer ${MOCK_TOKEN_USER_A}` };
const asB = { Authorization: `Bearer ${MOCK_TOKEN_USER_B}` };

// Les formes que lit l'application Android : `InventoryDtos.kt` du frontend (branche develop).
// SetShelfPageDto(items, page, pageSize, total), SetShelfDto(setId?, setName?, cardCount, items),
// PossessionDto(id, card, finish, quantity, duplicates, photoUrl?, cover),
// CollectionSummaryDto(copies, distinctCards, duplicates). Un champ obligatoire absent rend la
// réponse illisible pour l'application.
const PAGE_KEYS = ['items', 'page', 'pageSize', 'total'];
const SHELF_REQUIRED = ['cardCount', 'items'];
const SHELF_ALLOWED = ['setId', 'setName', 'cardCount', 'items'];
const POSSESSION_REQUIRED = ['id', 'card', 'finish', 'quantity', 'duplicates'];
const SUMMARY_KEYS = ['copies', 'distinctCards', 'duplicates'];

const lightRow = (
  id: number,
  card: { id: string; name: string; number: string; setId: string | null },
  finish: 'normal' | 'holo' | 'reverse',
  quantity: number,
) => ({
  id,
  cardId: card.id,
  finish,
  quantity,
  card: {
    id: card.id,
    name: card.name,
    collectionNumber: card.number,
    rarity: 'Rare',
    setId: card.setId,
    set: card.setId ? { name: 'Darkness Ablaze' } : null,
  },
});

const fullRow = (row: ReturnType<typeof lightRow>) => ({
  id: row.id,
  userId: MOCK_USER_A_ID,
  cardId: row.cardId,
  finish: row.finish,
  quantity: row.quantity,
  scanned: false,
  card: {
    id: row.card.id,
    providerId: row.card.id,
    ownerId: row.card.setId ? null : MOCK_USER_A_ID,
    setId: row.card.setId,
    set: row.card.set ? { name: row.card.set.name, total: 201 } : null,
    name: row.card.name,
    collectionNumber: row.card.collectionNumber,
    pokedexNumbers: [133],
    rarity: row.card.rarity,
    supertype: 'Pokémon',
    types: ['Colorless'],
    subtypes: [],
    evolvesFrom: null,
    imageSmall: null,
    imageLarge: null,
    isSecret: false,
    hasNormal: null,
    hasHolo: null,
    hasReverse: null,
    status: 'active',
  },
});

const EEVEE = { id: 'swsh3-136', name: 'Eevee', number: '136', setId: 'swsh3' };
const HOMEMADE = { id: 'local-1', name: 'Ma carte', number: 'A', setId: null };

describe('Collection shelves and summary over HTTP (e2e, mocked Prisma)', () => {
  let app: INestApplication<App>;
  const rows = [
    lightRow(1, EEVEE, 'holo', 3),
    lightRow(2, EEVEE, 'reverse', 2),
    lightRow(3, HOMEMADE, 'normal', 1),
  ];
  const prisma = { item: { findMany: jest.fn() } };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(CatalogVerifier)
      .useClass(StubCatalogVerifier)
      .overrideProvider(CATALOG_QUEUE_TOKEN)
      .useValue(null)
      .overrideProvider(CATALOG_QUEUE_EVENTS_TOKEN)
      .useValue(null)
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    prisma.item.findMany.mockReset();
    prisma.item.findMany.mockImplementation(
      (args: { where: { id?: { in: number[] } } }) => {
        const ids = args.where.id?.in;
        return Promise.resolve(
          ids ? rows.filter((row) => ids.includes(row.id)).map(fullRow) : rows,
        );
      },
    );
  });

  it.each(['/collection/sets', '/collection/summary'])(
    'answers 401 UNAUTHORIZED to %s without a token',
    async (path) => {
      const response = await request(app.getHttpServer()).get(path).expect(401);

      expect(response.body).toMatchObject({ code: 'UNAUTHORIZED' });
    },
  );

  describe('GET /collection/sets', () => {
    it('answers the page the Android app reads, as the call it sends', async () => {
      const response = await request(app.getHttpServer())
        .get('/collection/sets?page=1&pageSize=10&sort=name')
        .set(asA)
        .expect(200);

      expect(Object.keys(response.body).sort()).toEqual([...PAGE_KEYS].sort());
      expect(response.body).toMatchObject({ page: 1, pageSize: 10, total: 2 });
      expect(response.body.items).toHaveLength(2);
      for (const shelf of response.body.items) {
        for (const key of SHELF_REQUIRED) expect(shelf).toHaveProperty(key);
        for (const key of Object.keys(shelf)) {
          expect(SHELF_ALLOWED).toContain(key);
        }
        for (const possession of shelf.items) {
          for (const key of POSSESSION_REQUIRED) {
            expect(possession).toHaveProperty(key);
          }
          expect(typeof possession.id).toBe('string');
          expect(Number.isInteger(possession.duplicates)).toBe(true);
        }
      }
    });

    it('answers the extension row, then the personal cards without setId or setName', async () => {
      const response = await request(app.getHttpServer())
        .get('/collection/sets?page=1&pageSize=10')
        .set(asA)
        .expect(200);

      const [shelf, personal] = response.body.items;
      expect(shelf).toMatchObject({
        setId: 'swsh3',
        setName: 'Darkness Ablaze',
        cardCount: 1,
      });
      expect(shelf.items.map((p: { finish: string }) => p.finish)).toEqual([
        'holo',
        'reverse',
      ]);
      expect(personal).not.toHaveProperty('setId');
      expect(personal).not.toHaveProperty('setName');
      expect(personal.cardCount).toBe(1);
    });

    it('only reads the possessions of the account behind the token, with the filters sent', async () => {
      await request(app.getHttpServer())
        .get('/collection/sets?page=1&pageSize=10&minQuantity=2&finish=holo')
        .set(asB)
        .expect(200);

      expect(prisma.item.findMany.mock.calls[0][0].where).toEqual({
        userId: MOCK_USER_B_ID,
        finish: 'holo',
        quantity: { gte: 2 },
      });
    });

    it.each([
      'sort=rarity',
      'page=0',
      'pageSize=101',
      'finish=promo',
      'minQuantity=0',
      'setId=swsh3',
    ])('answers 400 VALIDATION_FAILED for ?%s', async (query) => {
      const response = await request(app.getHttpServer())
        .get(`/collection/sets?${query}`)
        .set(asA)
        .expect(400);

      expect(response.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
      });
      expect(prisma.item.findMany).not.toHaveBeenCalled();
    });

    it('answers an empty collection with 200, not an error', async () => {
      prisma.item.findMany.mockResolvedValue([]);

      const response = await request(app.getHttpServer())
        .get('/collection/sets?page=1&pageSize=10')
        .set(asA)
        .expect(200);

      expect(response.body).toEqual({
        items: [],
        page: 1,
        pageSize: 10,
        total: 0,
      });
    });
  });

  describe('GET /collection/summary', () => {
    it('answers exactly the three counters the Android app reads', async () => {
      const response = await request(app.getHttpServer())
        .get('/collection/summary?minQuantity=2')
        .set(asA)
        .expect(200);

      expect(Object.keys(response.body).sort()).toEqual(
        [...SUMMARY_KEYS].sort(),
      );
      // 3 holo + 2 reverse + 1 personnelle : 6 exemplaires, 2 cartes, 2 + 1 = 3 doubles.
      expect(response.body).toEqual({
        copies: 6,
        distinctCards: 2,
        duplicates: 3,
      });
    });

    it('applies the filters sent and the account of the token', async () => {
      await request(app.getHttpServer())
        .get('/collection/summary?minQuantity=2&setId=swsh3&rarity=Rare')
        .set(asB)
        .expect(200);

      expect(prisma.item.findMany.mock.calls[0][0].where).toMatchObject({
        userId: MOCK_USER_B_ID,
        quantity: { gte: 2 },
      });
    });

    it.each(['page=1', 'pageSize=10', 'sort=name', 'cardId=x', 'finish=promo'])(
      'answers 400 VALIDATION_FAILED for ?%s',
      async (query) => {
        const response = await request(app.getHttpServer())
          .get(`/collection/summary?${query}`)
          .set(asA)
          .expect(400);

        expect(response.body).toMatchObject({ code: 'VALIDATION_FAILED' });
      },
    );

    it('answers zeros for an empty collection', async () => {
      prisma.item.findMany.mockResolvedValue([]);

      const response = await request(app.getHttpServer())
        .get('/collection/summary')
        .set(asA)
        .expect(200);

      expect(response.body).toEqual({
        copies: 0,
        distinctCards: 0,
        duplicates: 0,
      });
    });
  });
});
