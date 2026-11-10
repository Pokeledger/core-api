// RM-INV-03 : trois finitions seulement (decision client, pas de promo).
export const FINISHES = ['normal', 'holo', 'reverse'] as const;
export type FinishName = (typeof FINISHES)[number];

export function isFinish(value: unknown): value is FinishName {
  return (
    typeof value === 'string' && (FINISHES as readonly string[]).includes(value)
  );
}
