
import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';

export interface CreateWishlistInput {
  cardId: string;
  priority: 'Haute' | 'Moyenne' | 'Basse';
}

@Injectable()
export class CreateWishlistPipe
  implements PipeTransform<unknown, CreateWishlistInput>
{
  transform(value: unknown): CreateWishlistInput {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('Body must be a JSON object');
    }

    const body = value as Record<string, unknown>;

    if (
      typeof body.cardId !== 'string' ||
      !body.cardId.trim()
    ) {
      throw new BadRequestException('cardId must be a non-empty string');
    }

    if (!['Haute', 'Moyenne', 'Basse'].includes(body.priority as string)) {
      throw new BadRequestException(
        'priority must be Haute, Moyenne or Basse',
      );
    }

    const unknown = Object.keys(body).filter(
      (key) => !['cardId', 'priority'].includes(key),
    );

    if (unknown.length) {
      throw new BadRequestException(
        `Unknown fields: ${unknown.join(', ')}`,
      );
    }

    return {
      cardId: body.cardId.trim(),
      priority: body.priority as CreateWishlistInput['priority'],
    };
  }
}
