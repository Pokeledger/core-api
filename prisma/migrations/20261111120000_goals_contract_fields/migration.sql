CREATE TYPE "goals"."GoalKind" AS ENUM ('wishlist', 'set', 'custom');
CREATE TYPE "goals"."GoalPriority" AS ENUM ('high', 'medium', 'low');

ALTER TABLE "goals"."objectives"
    ALTER COLUMN "binderId" DROP NOT NULL,
    ADD COLUMN "kind" "goals"."GoalKind" NOT NULL DEFAULT 'custom',
    ADD COLUMN "setId" TEXT,
    ADD COLUMN "defaultPriority" "goals"."GoalPriority" NOT NULL DEFAULT 'medium';

CREATE INDEX "objectives_setId_idx" ON "goals"."objectives"("setId");

ALTER TABLE "goals"."objectives"
    ADD CONSTRAINT "objectives_setId_fkey" FOREIGN KEY ("setId")
    REFERENCES "catalog"."sets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "goals"."objective_cards"
    ALTER COLUMN "obtained" SET DEFAULT false,
    ADD COLUMN "targetQuantity" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "priority" "goals"."GoalPriority" NOT NULL DEFAULT 'medium',
    ADD CONSTRAINT "objective_cards_target_quantity_check"
        CHECK ("targetQuantity" >= 1);
