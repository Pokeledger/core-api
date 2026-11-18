-- Objectifs et wishlist (RM-GOL-01 a 12). Une wishlist est un objectif de type `wishlist`.
-- Aucune progression n'est stockee : elle est recalculee a chaque lecture (RM-GOL-12).
--
-- PREREQUIS : le schema `goals` (cree par l'infra, postgres/init/01-init.sh, au nom de core_svc)
-- et les tables `catalog.cards` et `catalog.sets`. Cette migration ne cree PAS le schema : le role
-- core_svc, qui migre, n'a pas le droit CREATE sur la base, et `CREATE SCHEMA IF NOT EXISTS` echoue
-- alors avec « permission denied for database » meme quand le schema existe deja.

-- CreateEnum
CREATE TYPE "goals"."GoalKind" AS ENUM ('wishlist', 'set', 'custom');

-- CreateEnum
CREATE TYPE "goals"."GoalPriority" AS ENUM ('high', 'medium', 'low');

-- CreateTable
CREATE TABLE "goals"."objectives" (
    "id" SERIAL NOT NULL,
    "userId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "goals"."GoalKind" NOT NULL,
    "setId" TEXT,

    CONSTRAINT "objectives_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goals"."objective_cards" (
    "id" SERIAL NOT NULL,
    "objectiveId" INTEGER NOT NULL,
    "cardId" TEXT NOT NULL,
    "targetQuantity" INTEGER NOT NULL DEFAULT 1,
    "priority" "goals"."GoalPriority" NOT NULL DEFAULT 'medium',

    CONSTRAINT "objective_cards_pkey" PRIMARY KEY ("id"),
    -- RM-GOL-03 : une quantite cible est un entier positif.
    CONSTRAINT "objective_cards_targetQuantity_positive" CHECK ("targetQuantity" > 0)
);

-- CreateIndex
CREATE INDEX "objectives_userId_idx" ON "goals"."objectives"("userId");

-- CreateIndex
CREATE INDEX "objectives_setId_idx" ON "goals"."objectives"("setId");

-- CreateIndex
CREATE INDEX "objective_cards_cardId_idx" ON "goals"."objective_cards"("cardId");

-- RM-GOL-08 : une meme carte ne figure qu'une fois par objectif.
-- CreateIndex
CREATE UNIQUE INDEX "objective_cards_objectiveId_cardId_key" ON "goals"."objective_cards"("objectiveId", "cardId");

-- AddForeignKey
ALTER TABLE "goals"."objectives" ADD CONSTRAINT "objectives_setId_fkey" FOREIGN KEY ("setId") REFERENCES "catalog"."sets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goals"."objective_cards" ADD CONSTRAINT "objective_cards_objectiveId_fkey" FOREIGN KEY ("objectiveId") REFERENCES "goals"."objectives"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goals"."objective_cards" ADD CONSTRAINT "objective_cards_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "catalog"."cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
