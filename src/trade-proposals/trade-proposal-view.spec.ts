import { toProposalView, type ProposalRecord } from './trade-proposal-view';

const profile = (id: string, name: string) => ({
  id,
  username: name,
  displayName: name,
  visibility: 'public' as const,
  avatarId: null,
});
const CARD = {
  id: 'swsh3-136',
  providerId: 'swsh3-136',
  ownerId: null,
  setId: 'swsh3',
  set: { name: 'Darkness Ablaze', total: 201 },
  name: 'Eevee',
  collectionNumber: '136',
  pokedexNumbers: [133],
  rarity: 'Rare',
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
};

describe('toProposalView', () => {
  it('shows profiles and card snapshots, never a possession id', () => {
    const record = {
      id: 'p1',
      offerId: 'o1',
      quantity: 2,
      status: 'pending',
      revision: 1,
      requester: profile('a', 'ash'),
      owner: profile('b', 'misty'),
      cards: [
        {
          itemId: 99,
          cardId: 'swsh3-136',
          finish: 'holo',
          quantity: 1,
          card: CARD,
        },
      ],
    } as unknown as ProposalRecord;

    const view = toProposalView(record);

    expect(Object.keys(view).sort()).toEqual([
      'id',
      'offerId',
      'offeredCards',
      'owner',
      'quantity',
      'requester',
      'revision',
      'status',
    ]);
    expect(view.requester).toMatchObject({ id: 'a', username: 'ash' });
    expect(view.offeredCards).toHaveLength(1);
    expect(Object.keys(view.offeredCards[0]).sort()).toEqual([
      'card',
      'finish',
      'quantity',
    ]);
    expect(JSON.stringify(view)).not.toContain('itemId');
    expect(JSON.stringify(view)).not.toContain('contactMessage');
  });
});
