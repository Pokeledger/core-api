import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';

export const MAX_ITEM_PHOTO_BYTES = 5 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_SIGNATURE = Buffer.from([255, 216, 255]);

export function itemPhotoContentType(bytes: Uint8Array): string | undefined {
  const buffer = Buffer.from(bytes);
  if (buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (buffer.subarray(0, 3).equals(JPEG_SIGNATURE)) return 'image/jpeg';
  return undefined;
}

export function validateItemPhoto(
  file: { buffer: Buffer; mimetype: string } | undefined,
): Buffer {
  if (file && file.buffer.length > MAX_ITEM_PHOTO_BYTES) {
    throw new PayloadTooLargeException('photo must be at most 5 MiB');
  }
  if (!file || itemPhotoContentType(file.buffer) !== file.mimetype) {
    throw new BadRequestException(
      'photo must be a JPEG or PNG of at most 5 MiB',
    );
  }
  return file.buffer;
}
