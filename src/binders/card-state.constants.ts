import { CardStateValue } from '../generated/prisma/enums';

export const cardStateValues: Readonly<Record<string, CardStateValue>> = {
  normal: CardStateValue.normal,
  holographique: CardStateValue.holographique,
  'reverse-holo': CardStateValue.reverse_holo,
  'full-holo': CardStateValue.full_holo,
};
