// Test contre un VRAI PostgreSQL : les objectifs et la wishlist (docs/api/goals-contract.md
// du frontend). Ignore tant que TEST_DATABASE_URL n'est pas defini.
//
// Meme preparation que inventory-db.e2e-spec.ts : migration `0_init_catalog` de
// catalog-sync, puis `test/db/catalog-seed.sql`, puis les migrations de ce depot ; puis :
//   TEST_DATABASE_URL=postgresql://... npm run test:db
// Chaque test utilise ses propres utilisateurs : aucune remise a zero necessaire.
import { createCatalogVerifyRateLimiter } from '../src/collection/catalog-verify-rate-limiter';
import { randomUUID } from 'node:crypto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { StubCatalogVerifier } from '../src/collection/catalog-verifier';
import { ItemsService } from '../src/collection/items.service';
import { GoalsService } from '../src/goals/goals.service';
import { PrismaService } from '../src/prisma/prisma.service';

const describeDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

describeDb('Goals against a real PostgreSQL', () => {
  let prisma: PrismaService;
  let goals: GoalsService;
  let items: ItemsService;

  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    prisma = new PrismaService();
    goals = new GoalsService(prisma);
    items = new ItemsService(
      prisma,
      new StubCatalogVerifier(),
      createCatalogVerifyRateLimiter({}, {}),
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  const own = (
    user: string,
    cardId: string,
    finish: 'normal' | 'holo',
    n = 1,
  ) => items.add(user, { cardId, finish, quantity: n, scanned: false });

  const clean = async (...users: string[]) => {
    await prisma.objective.deleteMany({ where: { userId: { in: users } } });
    await prisma.item.deleteMany({ where: { userId: { in: users } } });
  };

  const card = (id: string, quantity = 1) => ({
    cardId: id,
    targetQuantity: quantity,
    priority: 'medium' as const,
  });

  it('gives a set goal its base cards: secrets and retired cards stay out, unknown secrecy comes in (RM-GOL-02, RM-GOL-09)', async () => {
    const user = randomUUID();
    try {
      const goal = await goals.create(user, {
        name: 'Scarlet & Violet',
        kind: 'set',
        setId: 'sv1',
        defaultPriority: 'low',
        targets: [],
      });

      const ids = goal.targets.map((t) => t.card.id).sort();
      expect(ids).toEqual(['sv1-1', 'sv1-170', 'sv1-190']);
      expect(
        goal.targets.find((t) => t.card.id === 'sv1-1')?.isSecret,
      ).toBeNull();
      expect(goal.targets.every((t) => t.priority === 'low')).toBe(true);
      expect(goal.targets.every((t) => t.targetQuantity === 1)).toBe(true);
    } finally {
      await clean(user);
    }
  });

  it('counts a secret card apart and never in the progress of a set goal (RM-GOL-09)', async () => {
    const user = randomUUID();
    try {
      await own(user, 'swsh3-136', 'normal');
      const goal = await goals.create(user, {
        name: 'Darkness Ablaze',
        kind: 'set',
        setId: 'swsh3',
        defaultPriority: 'medium',
        targets: [card('swsh3-201', 2)],
      });

      expect(goal.progress).toMatchObject({ completed: 1, total: 1 });
      expect(goal.secretProgress).toEqual({
        completed: 0,
        total: 1,
        acquired: 0,
        target: 2,
        missing: 2,
      });
    } finally {
      await clean(user);
    }
  });

  it('recomputes the progress at every read from the inventory, all finishes added (RM-GOL-11, RM-GOL-12)', async () => {
    const user = randomUUID();
    try {
      const created = await goals.create(user, {
        name: 'Ma wishlist',
        kind: 'wishlist',
        defaultPriority: 'medium',
        targets: [card('swsh3-136', 3)],
      });
      const id = Number(created.id);
      expect(created.progress).toMatchObject({
        completed: 0,
        acquired: 0,
        missing: 3,
      });

      await own(user, 'swsh3-136', 'normal', 2);
      expect((await goals.findById(user, id)).progress).toMatchObject({
        completed: 0,
        acquired: 2,
        missing: 1,
      });

      await own(user, 'swsh3-136', 'holo', 1);
      const detail = await goals.findById(user, id);
      expect(detail.progress).toMatchObject({
        completed: 1,
        acquired: 3,
        missing: 0,
      });
      expect(detail.targets[0].owned).toBe(3);
    } finally {
      await clean(user);
    }
  });

  it('lists a card missing from two goals once (RM-GOL-05)', async () => {
    const user = randomUUID();
    try {
      await goals.create(user, {
        name: 'A',
        kind: 'custom',
        defaultPriority: 'medium',
        targets: [{ ...card('sv1-1', 2), priority: 'low' }],
      });
      await goals.create(user, {
        name: 'B',
        kind: 'wishlist',
        defaultPriority: 'medium',
        targets: [{ ...card('sv1-1', 5), priority: 'high' }],
      });

      const { items: missing } = await goals.missing(user);

      expect(missing).toHaveLength(1);
      expect(missing[0]).toMatchObject({
        missing: 5,
        priority: 'high',
        goalCount: 2,
      });
    } finally {
      await clean(user);
    }
  });

  it('hides the goals of other accounts as unknown goals', async () => {
    const owner = randomUUID();
    const other = randomUUID();
    try {
      const goal = await goals.create(owner, {
        name: 'Prive',
        kind: 'custom',
        defaultPriority: 'medium',
        targets: [],
      });
      const id = Number(goal.id);

      await expect(goals.findById(other, id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(
        goals.update(other, id, { name: 'Pirate', targets: [] }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(goals.remove(other, id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect((await goals.list(other)).items).toEqual([]);
      expect((await goals.findById(owner, id)).name).toBe('Prive');
    } finally {
      await clean(owner, other);
    }
  });

  it('refuses the local card of another account (RM-CAT-12)', async () => {
    const owner = randomUUID();
    const other = randomUUID();
    try {
      const local = await items.addLocal(owner, {
        name: `Carte ${owner}`,
        number: '7',
        setId: 'swsh3',
        finish: 'normal',
        quantity: 1,
        scanned: false,
      });
      const ownGoal = await goals.create(owner, {
        name: 'Avec ma carte',
        kind: 'custom',
        defaultPriority: 'medium',
        targets: [card(local.card.id)],
      });
      expect(ownGoal.targets[0].card.isLocal).toBe(true);

      await expect(
        goals.create(other, {
          name: 'Vol',
          kind: 'custom',
          defaultPriority: 'medium',
          targets: [card(local.card.id)],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    } finally {
      await clean(owner, other);
    }
  });

  it('keeps one row per card in a goal and a positive target in the database (RM-GOL-08)', async () => {
    const user = randomUUID();
    try {
      const goal = await goals.create(user, {
        name: 'Unique',
        kind: 'custom',
        defaultPriority: 'medium',
        targets: [card('sv1-1')],
      });

      await expect(
        prisma.objectiveCard.create({
          data: {
            objectiveId: Number(goal.id),
            cardId: 'sv1-1',
            targetQuantity: 1,
          },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.objectiveCard.create({
          data: {
            objectiveId: Number(goal.id),
            cardId: 'sv1-170',
            targetQuantity: 0,
          },
        }),
      ).rejects.toThrow();
    } finally {
      await clean(user);
    }
  });

  it('replaces the targets on update and removes a goal without touching the inventory (RM-GOL-04)', async () => {
    const user = randomUUID();
    try {
      await own(user, 'sv1-1', 'normal', 2);
      const goal = await goals.create(user, {
        name: 'Avant',
        kind: 'custom',
        defaultPriority: 'medium',
        targets: [card('sv1-1'), card('sv1-170')],
      });
      const id = Number(goal.id);

      const updated = await goals.update(user, id, {
        name: 'Apres',
        targets: [card('sv1-190', 4)],
      });
      expect(updated.name).toBe('Apres');
      expect(updated.targets.map((t) => t.card.id)).toEqual(['sv1-190']);

      expect(await goals.remove(user, id)).toEqual({ id: String(id) });
      await expect(goals.findById(user, id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(
        await prisma.objectiveCard.count({ where: { objectiveId: id } }),
      ).toBe(0);
      expect(await prisma.item.count({ where: { userId: user } })).toBe(1);
    } finally {
      await clean(user);
    }
  });
});
