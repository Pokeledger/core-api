import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Response } from 'express';

export const MAX_ITEM_PHOTO_BYTES = 5 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_SIGNATURE = Buffer.from([255, 216, 255]);
const RIFF = Buffer.from('RIFF');
const WEBP = Buffer.from('WEBP');

// Le type vient des octets, jamais de l'en-tete declare par le client.
export function itemPhotoContentType(bytes: Uint8Array): string | undefined {
  const buffer = Buffer.from(bytes);
  if (buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (buffer.subarray(0, 3).equals(JPEG_SIGNATURE)) return 'image/jpeg';
  if (
    buffer.subarray(0, 4).equals(RIFF) &&
    buffer.subarray(8, 12).equals(WEBP)
  ) {
    return 'image/webp';
  }
  return undefined;
}

const photoTooLarge = () =>
  new PayloadTooLargeException({
    code: 'PHOTO_TOO_LARGE',
    message: 'photo must be at most 5 MiB',
  });

// Contrat Android : 413 `PHOTO_TOO_LARGE`, 415 `UNSUPPORTED_MEDIA_TYPE`. Une partie
// absente est un 400 `VALIDATION_FAILED` sur le champ `field`.
export function validateItemPhoto(
  file: { buffer: Buffer; mimetype: string } | undefined,
  field = 'image',
): Buffer {
  if (!file) {
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: `${field} is required`,
      errors: [{ field, code: 'REQUIRED' }],
    });
  }
  if (file.buffer.length > MAX_ITEM_PHOTO_BYTES) throw photoTooLarge();
  if (itemPhotoContentType(file.buffer) !== file.mimetype) {
    throw new UnsupportedMediaTypeException({
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'photo must be a real JPEG, PNG or WebP',
    });
  }
  return file.buffer;
}

// Multer coupe un fichier de plus de 5 Mio + 1 octet avec un 413 generique : on le
// ramene au code du contrat.
@Catch(PayloadTooLargeException)
export class PhotoTooLargeFilter implements ExceptionFilter {
  catch(_exception: PayloadTooLargeException, host: ArgumentsHost): void {
    const body = photoTooLarge();
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(body.getStatus())
      .json({ statusCode: 413, ...(body.getResponse() as object) });
  }
}

// Chemin RELATIF de `GET /collection/items/:id/photo`, sans `/` initial, a joindre a
// l'adresse de Core que le client connait deja (comme les photos des classeurs partages).
// `v` = date d'envoi : le chemin change a chaque remplacement, donc aucun cache obsolete.
export function photoUrlOf(
  id: number,
  photoUpdatedAt: Date | null | undefined,
): string | null {
  if (!photoUpdatedAt) return null;
  return `collection/items/${id}/photo?v=${photoUpdatedAt.getTime()}`;
}
