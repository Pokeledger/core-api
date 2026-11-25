import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  itemPhotoContentType,
  MAX_ITEM_PHOTO_BYTES,
  photoUrlOf,
  validateItemPhoto,
} from './item-photo';

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
const JPEG = Buffer.from([255, 216, 255, 224, 0]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([4, 0, 0, 0]),
  Buffer.from('WEBPVP8 '),
]);

describe('itemPhotoContentType', () => {
  it('reads the real type from the bytes', () => {
    expect(itemPhotoContentType(PNG)).toBe('image/png');
    expect(itemPhotoContentType(JPEG)).toBe('image/jpeg');
    expect(itemPhotoContentType(WEBP)).toBe('image/webp');
  });

  it('refuses other RIFF files, GIF and text', () => {
    expect(
      itemPhotoContentType(Buffer.from('RIFF\0\0\0\0WAVEfmt ')),
    ).toBeUndefined();
    expect(itemPhotoContentType(Buffer.from('GIF89a'))).toBeUndefined();
    expect(itemPhotoContentType(Buffer.from('hello'))).toBeUndefined();
    expect(itemPhotoContentType(Buffer.alloc(0))).toBeUndefined();
  });
});

describe('validateItemPhoto', () => {
  it('returns the bytes of a photo whose content matches its type', () => {
    expect(validateItemPhoto({ buffer: WEBP, mimetype: 'image/webp' })).toBe(
      WEBP,
    );
  });

  it('answers 400 when the part is missing', () => {
    expect(() => validateItemPhoto(undefined)).toThrow(BadRequestException);
  });

  it('answers 413 above the limit and accepts exactly the limit', () => {
    const exact = Buffer.alloc(MAX_ITEM_PHOTO_BYTES);
    PNG.copy(exact);
    expect(validateItemPhoto({ buffer: exact, mimetype: 'image/png' })).toBe(
      exact,
    );
    expect(() =>
      validateItemPhoto({
        buffer: Buffer.alloc(MAX_ITEM_PHOTO_BYTES + 1),
        mimetype: 'image/png',
      }),
    ).toThrow(PayloadTooLargeException);
  });

  it.each([
    ['image/gif', Buffer.from('GIF89a')],
    ['image/png', JPEG],
    ['image/webp', PNG],
    ['image/jpeg', Buffer.from('not an image')],
  ])(
    'answers 415 for %s with a content that does not match',
    (mimetype, buffer) => {
      expect(() => validateItemPhoto({ buffer, mimetype })).toThrow(
        UnsupportedMediaTypeException,
      );
    },
  );
});

describe('photoUrlOf', () => {
  const date = new Date('2026-11-19T12:00:00.000Z');

  it('builds a relative path without leading slash, versioned by the photo date', () => {
    expect(photoUrlOf(7, date)).toBe(
      `collection/items/7/photo?v=${date.getTime()}`,
    );
  });

  it('gives a relative path even when CORE_PUBLIC_URL is missing or invalid', () => {
    const saved = process.env.CORE_PUBLIC_URL;
    try {
      for (const value of [undefined, '', 'not a url', 'ftp://c.test']) {
        if (value === undefined) delete process.env.CORE_PUBLIC_URL;
        else process.env.CORE_PUBLIC_URL = value;
        expect(photoUrlOf(7, date)).toBe(
          `collection/items/7/photo?v=${date.getTime()}`,
        );
      }
    } finally {
      if (saved === undefined) delete process.env.CORE_PUBLIC_URL;
      else process.env.CORE_PUBLIC_URL = saved;
    }
  });

  it('does not start with a slash or a scheme', () => {
    expect(photoUrlOf(7, date)).not.toMatch(/^(\/|[a-z]+:)/);
  });

  it('changes the version when the photo is replaced', () => {
    const later = new Date(date.getTime() + 1);
    expect(photoUrlOf(7, later)).toBe(
      `collection/items/7/photo?v=${date.getTime() + 1}`,
    );
    expect(photoUrlOf(7, later)).not.toBe(photoUrlOf(7, date));
  });

  it('is null without a photo', () => {
    expect(photoUrlOf(7, null)).toBeNull();
    expect(photoUrlOf(7, undefined)).toBeNull();
  });
});
