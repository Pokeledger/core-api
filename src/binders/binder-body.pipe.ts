import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';

@Injectable()
export class BinderBodyPipe implements PipeTransform {
  constructor(
    private readonly allowedFields: readonly string[],
    private readonly nestedFields: Readonly<
      Record<string, readonly string[]>
    > = {},
  ) {}

  transform(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return value;
    }

    this.rejectUnknownFields(value, this.allowedFields);
    for (const [field, allowedFields] of Object.entries(this.nestedFields)) {
      const nestedValues = (value as Record<string, unknown>)[field];
      if (!Array.isArray(nestedValues)) continue;
      for (const nestedValue of nestedValues) {
        if (
          nestedValue &&
          typeof nestedValue === 'object' &&
          !Array.isArray(nestedValue)
        ) {
          this.rejectUnknownFields(nestedValue, allowedFields);
        }
      }
    }
    return value;
  }

  private rejectUnknownFields(value: object, allowedFields: readonly string[]) {
    const unknownFields = Object.keys(value).filter(
      (field) => !allowedFields.includes(field),
    );
    if (unknownFields.length > 0) {
      throw new BadRequestException(
        `Unknown field${unknownFields.length > 1 ? 's' : ''}: ${unknownFields.join(', ')}`,
      );
    }
  }
}
