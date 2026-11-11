CREATE TABLE "goals"."objectives" (
    "id" SERIAL NOT NULL,
    "userId" UUID NOT NULL,
    "binderId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "percentCompletion" INTEGER NOT NULL,

    CONSTRAINT "objectives_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "objectives_percent_completion_check"
        CHECK ("percentCompletion" BETWEEN 0 AND 100)
);

CREATE INDEX "objectives_userId_idx" ON "goals"."objectives"("userId");
CREATE INDEX "objectives_binderId_idx" ON "goals"."objectives"("binderId");

ALTER TABLE "goals"."objectives"
    ADD CONSTRAINT "objectives_binderId_fkey" FOREIGN KEY ("binderId")
    REFERENCES "collection"."binders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "goals"."objective_cards" (
    "id" SERIAL NOT NULL,
    "objectiveId" INTEGER NOT NULL,
    "cardId" TEXT NOT NULL,
    "obtained" BOOLEAN NOT NULL,

    CONSTRAINT "objective_cards_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "objective_cards_objectiveId_idx" ON "goals"."objective_cards"("objectiveId");
CREATE INDEX "objective_cards_cardId_idx" ON "goals"."objective_cards"("cardId");

ALTER TABLE "goals"."objective_cards"
    ADD CONSTRAINT "objective_cards_objectiveId_fkey" FOREIGN KEY ("objectiveId")
    REFERENCES "goals"."objectives"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "goals"."objective_cards"
    ADD CONSTRAINT "objective_cards_cardId_fkey" FOREIGN KEY ("cardId")
    REFERENCES "catalog"."cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
