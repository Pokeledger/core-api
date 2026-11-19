import type { CardRow } from '../cards/card-view';
import { statusOf, toOfferView, type OfferRecord } from './trade-offer-view';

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
} as unknown as CardRow;

const offer = (overrides: Partial<OfferRecord> = {}): OfferRecord => ({
  id: '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b',
  quantity: 2,
  revision: 3,
  status: 'active',
  owner: {
    id: '11111111-1111-4111-8111-111111111111',
    username: 'ash',
    displayName: 'Ash K.',
    visibility: 'public',
    avatarId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  },
  item: {
    userId: '11111111-1111-4111-8111-111111111111',
    finish: 'holo',
    quantity: 5,
    card: CARD,
  },
  ...overrides,
});

describe('statusOf', () => {
  it('is active while the stock covers the offered quantity', () => {
    expect(statusOf(offer())).toBe('active');
    expect(statusOf(offer({ quantity: 5 }))).toBe('active');
  });

  it('turns unavailable when the stock fell under the offered quantity', () => {
    expect(statusOf(offer({ item: { ...offer().item, quantity: 1 } }))).toBe(
      'unavailable',
    );
  });

  it('stays withdrawn once withdrawn, whatever the stock', () => {
    expect(statusOf(offer({ status: 'withdrawn' }))).toBe('withdrawn');
  });
});

const SESSION = {
  userId: '11111111-1111-4111-8111-111111111111',
  username: 'ash',
  role: 'user' as const,
};

describe('toOfferView', () => {
  it('shows the offered card and finish, never the possession or the total stock', () => {
    const view = toOfferView(offer(), SESSION);

    expect(view).toEqual({
      id: '0f1e2d3c-4b5a-4697-8a9b-0c1d2e3f4a5b',
      owner: {
        id: '11111111-1111-4111-8111-111111111111',
        username: 'ash',
        visibility: 'public',
        displayName: 'Ash K.',
        avatarUrl: 'profiles/avatars/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      },
      offeredCard: {
        card: expect.objectContaining({
          id: 'swsh3-136',
          name: 'Eevee',
          number: '136',
          isLocal: false,
        }),
        finish: 'holo',
      },
      quantity: 2,
      status: 'active',
      revision: 3,
    });
    expect(JSON.stringify(view)).not.toContain('"itemId"');
  });

  it('builds a minimal private owner from the session for an offer without profile', () => {
    const view = toOfferView(offer({ owner: null }), SESSION);

    expect(view.owner).toEqual({
      id: SESSION.userId,
      username: 'ash',
      visibility: 'private',
      displayName: 'ash',
      avatarUrl: null,
    });
  });
});
