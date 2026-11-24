import type { CardRow } from '../cards/card-view';
import {
  missingCards,
  ownedByCard,
  progressOf,
  sortGoals,
  toGoalDetail,
  toGoalSummary,
  type GoalRecord,
  type GoalTargetRecord,
} from './goal-view';

function card(
  id: string,
  overrides: Partial<CardRow> & { setName?: string | null } = {},
): CardRow {
  const { setName = 'Base', ...rest } = overrides;
  return {
    id,
    providerId: id,
    ownerId: null,
    setId: setName === null ? null : 'base',
    set: setName === null ? null : { name: setName, total: 100 },
    name: id,
    collectionNumber: '1',
    pokedexNumbers: [],
    rarity: 'Common',
    supertype: 'Pokémon',
    types: [],
    subtypes: [],
    evolvesFrom: null,
    imageSmall: null,
    imageLarge: null,
    isSecret: false,
    hasNormal: null,
    hasHolo: null,
    hasReverse: null,
    status: 'active',
    updatedAt: new Date('2026-11-01T00:00:00.000Z'),
    ...rest,
  } as CardRow;
}

const target = (
  cardRow: CardRow,
  targetQuantity = 1,
  priority: GoalTargetRecord['priority'] = 'medium',
): GoalTargetRecord => ({ card: cardRow, targetQuantity, priority });

const goal = (id: number, overrides: Partial<GoalRecord> = {}): GoalRecord => ({
  id,
  name: `Objectif ${id}`,
  kind: 'custom',
  setId: null,
  set: null,
  cards: [],
  ...overrides,
});

describe('ownedByCard', () => {
  it('adds every finish of a card together (RM-GOL-11)', () => {
    const owned = ownedByCard([
      { cardId: 'a', quantity: 2 },
      { cardId: 'a', quantity: 3 },
      { cardId: 'b', quantity: 1 },
    ]);

    expect(owned.get('a')).toBe(5);
    expect(owned.get('b')).toBe(1);
  });
});

describe('progressOf (RM-GOL-06)', () => {
  it('counts cards reached and copies acquired, targeted and missing', () => {
    const progress = progressOf([
      { targetQuantity: 2, owned: 1 },
      { targetQuantity: 1, owned: 4 },
      { targetQuantity: 3, owned: 0 },
    ]);

    expect(progress).toEqual({
      completed: 1,
      total: 3,
      acquired: 2,
      target: 6,
      missing: 4,
    });
  });

  it('never counts copies above the target as acquired', () => {
    expect(progressOf([{ targetQuantity: 2, owned: 9 }])).toMatchObject({
      acquired: 2,
      missing: 0,
    });
  });

  it('answers zeros for an empty goal (RM-GOL-07)', () => {
    expect(progressOf([])).toEqual({
      completed: 0,
      total: 0,
      acquired: 0,
      target: 0,
      missing: 0,
    });
  });
});

describe('toGoalSummary', () => {
  it('keeps secret cards of a set goal out of the progress (RM-GOL-09)', () => {
    const view = toGoalSummary(
      goal(1, {
        kind: 'set',
        setId: 'base',
        set: { name: 'Base' },
        cards: [target(card('a')), target(card('s', { isSecret: true }), 2)],
      }),
      new Map([['a', 1]]),
    );

    expect(view.targetCount).toBe(2);
    expect(view.progress).toMatchObject({ completed: 1, total: 1 });
    expect(view.secretProgress).toEqual({
      completed: 0,
      total: 1,
      acquired: 0,
      target: 2,
      missing: 2,
    });
  });

  it('counts secret cards of a wishlist like any other card', () => {
    const view = toGoalSummary(
      goal(1, {
        kind: 'wishlist',
        cards: [target(card('a')), target(card('s', { isSecret: true }))],
      }),
      new Map(),
    );

    expect(view.progress.total).toBe(2);
    expect(view).not.toHaveProperty('secretProgress');
  });

  it('counts a card whose secrecy is unknown as not secret', () => {
    const view = toGoalSummary(
      goal(1, {
        kind: 'set',
        cards: [target(card('a', { isSecret: null }))],
      }),
      new Map(),
    );

    expect(view.progress.total).toBe(1);
    expect(view).not.toHaveProperty('secretProgress');
  });

  it('does not count a local card in a set goal: it stays listed (RM-GOL-10)', () => {
    const local = card('mine', { ownerId: 'u', setName: null });
    const view = toGoalSummary(
      goal(1, {
        kind: 'set',
        cards: [target(card('a')), target(local)],
      }),
      new Map([['mine', 1]]),
    );
    const wishlist = toGoalSummary(
      goal(2, { kind: 'wishlist', cards: [target(card('a')), target(local)] }),
      new Map([['mine', 1]]),
    );

    expect(view.targetCount).toBe(2);
    expect(view.progress).toMatchObject({ completed: 0, total: 1 });
    expect(wishlist.progress).toMatchObject({ completed: 1, total: 2 });
  });

  it('answers ids as strings and the set name', () => {
    const view = toGoalSummary(
      goal(7, { kind: 'set', setId: 'base', set: { name: 'Base' } }),
      new Map(),
    );

    expect(view).toMatchObject({ id: '7', setId: 'base', setName: 'Base' });
  });
});

describe('toGoalDetail', () => {
  const cards = [
    target(card('c-190', { name: 'Zed', collectionNumber: '190' })),
    target(card('c-2', { name: 'Yan', collectionNumber: '2' })),
    target(card('c-170', { name: 'Abe', collectionNumber: '170/198' })),
    target(card('c-none', { name: 'Bob', collectionNumber: null })),
    target(
      card('c-local', {
        name: 'Aaa',
        collectionNumber: '1',
        ownerId: 'u',
        setName: null,
      }),
    ),
  ];
  const record = goal(1, { cards });
  const ids = (sort?: 'number') =>
    toGoalDetail(record, new Map(), sort).targets.map((t) => t.card.id);

  it('sorts by card name by default', () => {
    expect(ids()).toEqual(['c-local', 'c-170', 'c-none', 'c-2', 'c-190']);
  });

  it('sorts by set, number then id with unknown numbers and sets last (A1.2)', () => {
    expect(ids('number')).toEqual([
      'c-2',
      'c-170',
      'c-190',
      'c-none',
      'c-local',
    ]);
  });

  it('answers a null secretProgress when no secret card is counted apart', () => {
    expect(
      toGoalDetail(record, new Map(), undefined).secretProgress,
    ).toBeNull();
  });

  it('reads owned from the inventory and keeps isSecret nullable', () => {
    const view = toGoalDetail(
      goal(1, { cards: [target(card('a', { isSecret: null }), 2)] }),
      new Map([['a', 1]]),
      undefined,
    );

    expect(view.targets[0]).toMatchObject({
      owned: 1,
      targetQuantity: 2,
      isSecret: null,
    });
  });
});

describe('sortGoals', () => {
  it('sorts by name without case, then by id', () => {
    const sorted = sortGoals([
      { id: 3, name: 'beta' },
      { id: 2, name: 'Alpha' },
      { id: 1, name: 'alpha' },
    ]);

    expect(sorted.map((g) => g.id)).toEqual([1, 2, 3]);
  });
});

describe('missingCards (RM-GOL-05)', () => {
  it('lists a card once with its largest shortfall and highest priority', () => {
    const shared = card('a', { name: 'Alpha' });
    const items = missingCards(
      [
        goal(1, { cards: [target(shared, 2, 'low')] }),
        goal(2, { cards: [target(shared, 5, 'high')] }),
      ],
      new Map([['a', 1]]),
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      missing: 4,
      priority: 'high',
      goalCount: 2,
    });
  });

  it('skips reached cards and sorts high priority first, then by name', () => {
    const items = missingCards(
      [
        goal(1, {
          cards: [
            target(card('done', { name: 'Done' }), 1, 'high'),
            target(card('l', { name: 'Zed' }), 1, 'low'),
            target(card('h2', { name: 'Yan' }), 1, 'high'),
            target(card('h1', { name: 'Abe' }), 1, 'high'),
          ],
        }),
      ],
      new Map([['done', 1]]),
    );

    expect(items.map((i) => i.card.id)).toEqual(['h1', 'h2', 'l']);
  });
});

// Scenario S6 de docs/02-regles-metier.md (repo d'infra) : Eevee est cherche par G1
// (cible 2) et G2 (cible 4), et possede en 3 exemplaires.
describe('scenario S6', () => {
  it('computes each goal independently, without reserving copies (RM-GOL-05)', () => {
    const eevee = card('eevee', { name: 'Eevee' });
    const owned = ownedByCard([{ cardId: 'eevee', quantity: 3 }]);

    const g1 = toGoalSummary(goal(1, { cards: [target(eevee, 2)] }), owned);
    const g2 = toGoalSummary(goal(2, { cards: [target(eevee, 4)] }), owned);

    expect(g1.progress).toMatchObject({ acquired: 2, missing: 0 });
    expect(g2.progress).toMatchObject({ acquired: 3, missing: 1 });
  });
});
