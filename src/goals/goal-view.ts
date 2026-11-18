import { leadingNumber } from '../collection/item-sort';
import { toCardView, type CardRow, type CardView } from '../cards/card-view';

// Forme des objectifs dans les reponses et calcul de la progression
// (docs/api/goals-contract.md du frontend, RM-GOL-01 a 12). Tout est calcule a la lecture,
// depuis l'inventaire : rien n'est stocke (RM-GOL-12).

export const GOAL_KINDS = ['wishlist', 'set', 'custom'] as const;
export type GoalKindName = (typeof GOAL_KINDS)[number];

export const GOAL_PRIORITIES = ['high', 'medium', 'low'] as const;
export type GoalPriorityName = (typeof GOAL_PRIORITIES)[number];

export const GOAL_SORTS = ['number'] as const;
export type GoalSort = (typeof GOAL_SORTS)[number];

export interface GoalTargetRecord {
  targetQuantity: number;
  priority: GoalPriorityName;
  card: CardRow;
}

export interface GoalRecord {
  id: number;
  name: string;
  kind: GoalKindName;
  setId: string | null;
  set: { name: string } | null;
  cards: GoalTargetRecord[];
}

// Cartes atteintes sur cartes comptees, et exemplaires (RM-GOL-06).
export interface GoalProgress {
  completed: number;
  total: number;
  acquired: number;
  target: number;
  missing: number;
}

export interface GoalTargetView {
  card: CardView;
  targetQuantity: number;
  priority: GoalPriorityName;
  owned: number;
  // `null` : Core ne sait pas (jamais compte comme secrete, RM-CAT-05).
  isSecret: boolean | null;
}

export interface GoalSummaryView {
  id: string;
  name: string;
  kind: GoalKindName;
  setId: string | null;
  setName: string | null;
  targetCount: number;
  progress: GoalProgress;
  secretProgress?: GoalProgress;
}

export interface GoalDetailView {
  id: string;
  name: string;
  kind: GoalKindName;
  setId: string | null;
  setName: string | null;
  progress: GoalProgress;
  secretProgress: GoalProgress | null;
  targets: GoalTargetView[];
}

export interface MissingCardView {
  card: CardView;
  missing: number;
  priority: GoalPriorityName;
  goalCount: number;
}

const PRIORITY_RANK: Record<GoalPriorityName, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const lower = (value: string) => value.toLowerCase();

// Exemplaires possedes par carte, toutes finitions additionnees (RM-GOL-05, RM-GOL-11).
export function ownedByCard(
  items: ReadonlyArray<{ cardId: string; quantity: number }>,
): Map<string, number> {
  const owned = new Map<string, number>();
  for (const item of items) {
    owned.set(item.cardId, (owned.get(item.cardId) ?? 0) + item.quantity);
  }
  return owned;
}

// Une carte est atteinte quand ses exemplaires possedes couvrent la cible.
export function progressOf(
  targets: ReadonlyArray<{ targetQuantity: number; owned: number }>,
): GoalProgress {
  let completed = 0;
  let acquired = 0;
  let target = 0;
  let missing = 0;
  for (const entry of targets) {
    if (entry.owned >= entry.targetQuantity) completed += 1;
    acquired += Math.min(entry.owned, entry.targetQuantity);
    target += entry.targetQuantity;
    missing += Math.max(entry.targetQuantity - entry.owned, 0);
  }
  return { completed, total: targets.length, acquired, target, missing };
}

export function toTargetView(
  target: GoalTargetRecord,
  owned: ReadonlyMap<string, number>,
): GoalTargetView {
  return {
    card: toCardView(target.card),
    targetQuantity: target.targetQuantity,
    priority: target.priority,
    owned: owned.get(target.card.id) ?? 0,
    isSecret: target.card.isSecret,
  };
}

// RM-GOL-09 : les secretes d'un objectif d'extension se comptent a part et ne
// touchent jamais la progression ni son pourcentage. RM-GOL-10 : une carte locale
// n'augmente pas la completion d'une extension officielle ; elle reste listee mais
// n'est pas comptee. Une wishlist ou une selection compte toutes ses cartes.
function splitSecrets(kind: GoalKindName, targets: GoalTargetView[]) {
  if (kind !== 'set') return { counted: targets, secret: [] };
  return {
    counted: targets.filter(
      (target) => target.isSecret !== true && !target.card.isLocal,
    ),
    secret: targets.filter((target) => target.isSecret === true),
  };
}

// `name` : par nom de carte ; `number` : extension, numero, identifiant, les inconnus
// a la fin (A1.2 du contrat). Toute egalite est departagee par l'identifiant de carte.
export function sortTargets(
  targets: readonly GoalTargetView[],
  sort: GoalSort | undefined,
): GoalTargetView[] {
  const byName = (a: GoalTargetView, b: GoalTargetView) =>
    text(lower(a.card.name), lower(b.card.name)) || text(a.card.id, b.card.id);
  const byNumber = (a: GoalTargetView, b: GoalTargetView) => {
    const setA = a.card.setName;
    const setB = b.card.setName;
    if (setA === null && setB !== null) return 1;
    if (setA !== null && setB === null) return -1;
    const bySet = text(lower(setA ?? ''), lower(setB ?? ''));
    if (bySet !== 0) return bySet;
    const numberA = leadingNumber(a.card.number);
    const numberB = leadingNumber(b.card.number);
    if (numberA !== numberB) return numberA < numberB ? -1 : 1;
    return text(a.card.id, b.card.id);
  };
  return [...targets].sort(sort === 'number' ? byNumber : byName);
}

export function sortGoals<T extends { id: number; name: string }>(
  goals: readonly T[],
): T[] {
  return [...goals].sort(
    (a, b) => text(lower(a.name), lower(b.name)) || a.id - b.id,
  );
}

export function toGoalSummary(
  goal: GoalRecord,
  owned: ReadonlyMap<string, number>,
): GoalSummaryView {
  const targets = goal.cards.map((target) => toTargetView(target, owned));
  const { counted, secret } = splitSecrets(goal.kind, targets);
  return {
    id: String(goal.id),
    name: goal.name,
    kind: goal.kind,
    setId: goal.setId,
    setName: goal.set?.name ?? null,
    targetCount: targets.length,
    progress: progressOf(counted),
    ...(secret.length > 0 ? { secretProgress: progressOf(secret) } : {}),
  };
}

export function toGoalDetail(
  goal: GoalRecord,
  owned: ReadonlyMap<string, number>,
  sort: GoalSort | undefined,
): GoalDetailView {
  const targets = goal.cards.map((target) => toTargetView(target, owned));
  const { counted, secret } = splitSecrets(goal.kind, targets);
  return {
    id: String(goal.id),
    name: goal.name,
    kind: goal.kind,
    setId: goal.setId,
    setName: goal.set?.name ?? null,
    progress: progressOf(counted),
    secretProgress: secret.length > 0 ? progressOf(secret) : null,
    targets: sortTargets(targets, sort),
  };
}

// RM-GOL-05 : une carte recherchee par deux objectifs ne manque pas deux fois (les
// exemplaires possedes ne sont jamais reserves) : une seule ligne, avec son plus
// grand manque et sa priorite la plus haute. Haute d'abord, puis par nom.
export function missingCards(
  goals: readonly GoalRecord[],
  owned: ReadonlyMap<string, number>,
): MissingCardView[] {
  const byCard = new Map<
    string,
    { target: GoalTargetRecord; missing: number; goalIds: Set<number> }
  >();
  for (const goal of goals) {
    for (const target of goal.cards) {
      const missing = Math.max(
        target.targetQuantity - (owned.get(target.card.id) ?? 0),
        0,
      );
      if (missing === 0) continue;
      const known = byCard.get(target.card.id);
      if (!known) {
        byCard.set(target.card.id, {
          target,
          missing,
          goalIds: new Set([goal.id]),
        });
        continue;
      }
      known.goalIds.add(goal.id);
      known.missing = Math.max(known.missing, missing);
      if (
        PRIORITY_RANK[target.priority] < PRIORITY_RANK[known.target.priority]
      ) {
        known.target = target;
      }
    }
  }
  return [...byCard.values()]
    .map(({ target, missing, goalIds }) => ({
      card: toCardView(target.card),
      missing,
      priority: target.priority,
      goalCount: goalIds.size,
    }))
    .sort(
      (a, b) =>
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        text(lower(a.card.name), lower(b.card.name)) ||
        text(a.card.id, b.card.id),
    );
}
