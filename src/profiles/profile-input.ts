import { PayloadTooLargeException } from '@nestjs/common';
import sharp from 'sharp';
import { MAX_INT4, validationFailed } from '../common/api-errors';

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const MAX_AVATAR_SIDE = 2048;

const invalid = (field: string, code: string) =>
  validationFailed('Invalid profile input', [{ field, code }]);

export function expectedRevision(value: unknown): number {
  const revision =
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (
    typeof revision !== 'number' ||
    !Number.isInteger(revision) ||
    revision < 0 ||
    revision >= MAX_INT4
  ) {
    throw invalid('expectedRevision', 'INVALID_VALUE');
  }
  return revision;
}

interface EditableProfile {
  visibility?: 'public' | 'private';
  displayName?: string;
  contactMessage?: string | null;
}

function profileText(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    value.includes('\0') ||
    /\p{Surrogate}/u.test(value)
  ) {
    throw invalid(field, 'INVALID_VALUE');
  }
  return value.trim();
}

export function profilePatch(body: unknown): {
  revision: number;
  changes: EditableProfile;
} {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw invalid('body', 'INVALID_VALUE');
  }
  const input = body as Record<string, unknown>;
  for (const field of Object.keys(input)) {
    if (
      ![
        'expectedRevision',
        'visibility',
        'displayName',
        'contactMessage',
      ].includes(field)
    ) {
      throw invalid(field, 'UNKNOWN_FIELD');
    }
  }
  if (typeof input.expectedRevision !== 'number') {
    throw invalid('expectedRevision', 'INVALID_VALUE');
  }
  const revision = expectedRevision(input.expectedRevision);
  const changes: EditableProfile = {};
  if ('visibility' in input) {
    if (input.visibility !== 'public' && input.visibility !== 'private') {
      throw invalid('visibility', 'INVALID_VALUE');
    }
    changes.visibility = input.visibility;
  }
  if ('displayName' in input) {
    const name = profileText(input.displayName, 'displayName');
    if (!name || Array.from(name).length > 20) {
      throw invalid('displayName', 'INVALID_LENGTH');
    }
    changes.displayName = name;
  }
  if ('contactMessage' in input) {
    const message =
      input.contactMessage === null
        ? ''
        : profileText(input.contactMessage, 'contactMessage');
    if (Array.from(message).length > 500) {
      throw invalid('contactMessage', 'TOO_LONG');
    }
    changes.contactMessage = message || null;
  }
  if (!Object.keys(changes).length) {
    throw invalid('body', 'MISSING_FIELDS');
  }
  return { revision, changes };
}

export async function avatarBytes(file?: { buffer: Buffer; mimetype: string }) {
  if (!file || file.mimetype !== 'image/jpeg') {
    throw invalid('photo', 'INVALID_IMAGE');
  }
  if (file.buffer.length > MAX_AVATAR_BYTES) {
    throw new PayloadTooLargeException('photo must be at most 5 MiB');
  }
  if (file.buffer[0] !== 0xff || file.buffer[1] !== 0xd8) {
    throw invalid('photo', 'INVALID_IMAGE');
  }
  try {
    const image = sharp(file.buffer, {
      failOn: 'warning',
      limitInputPixels: MAX_AVATAR_SIDE ** 2,
    });
    const { format, width, height } = await image.metadata();
    if (
      format === 'jpeg' &&
      width &&
      width === height &&
      width <= MAX_AVATAR_SIDE
    ) {
      // Re-encoding validates the pixels and removes EXIF and other metadata.
      return await image.autoOrient().jpeg().toBuffer();
    }
  } catch {
    throw invalid('photo', 'INVALID_IMAGE');
  }
  throw invalid('photo', 'INVALID_IMAGE');
}
