import { BadRequestException } from '@nestjs/common';
import { decodeCursor, encodeCursor } from './history-cursor';

describe('history cursor', () => {
  it('encodes the position as the contract example: base64url of "<ISO date>|<id>"', () => {
    const cursor = encodeCursor({
      occurredAt: new Date('2026-11-08T20:01:30.000Z'),
      id: 407,
    });

    expect(cursor).toBe('MjAyNi0xMS0wOFQyMDowMTozMC4wMDBafDQwNw');
  });

  it('decodes what it encoded', () => {
    const position = {
      occurredAt: new Date('2026-11-10T14:22:05.123Z'),
      id: 411,
    };

    expect(decodeCursor(encodeCursor(position))).toEqual(position);
  });

  it.each([
    ['not base64 at all', '***'],
    [
      'no separator',
      Buffer.from('2026-11-08T20:01:30.000Z').toString('base64url'),
    ],
    ['a date that is not a date', Buffer.from('hier|4').toString('base64url')],
    [
      'an id that is not a number',
      Buffer.from('2026-11-08T20:01:30.000Z|x').toString('base64url'),
    ],
    [
      'a negative id',
      Buffer.from('2026-11-08T20:01:30.000Z|-4').toString('base64url'),
    ],
    [
      'an id beyond 32 bits',
      Buffer.from('2026-11-08T20:01:30.000Z|2147483648').toString('base64url'),
    ],
    [
      'an id of zero (no event has it)',
      Buffer.from('2026-11-08T20:01:30.000Z|0').toString('base64url'),
    ],
    ['an empty text', ''],
  ])('answers 400 INVALID_CURSOR for %s', (_label, text) => {
    const failure = (() => {
      try {
        decodeCursor(text);
      } catch (error) {
        return error as BadRequestException;
      }
      return undefined;
    })();

    expect(failure).toBeInstanceOf(BadRequestException);
    expect(failure?.getResponse()).toMatchObject({ code: 'INVALID_CURSOR' });
  });
});
