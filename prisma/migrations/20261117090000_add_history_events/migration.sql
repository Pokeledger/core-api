-- Historique de collection (RM-HIS-01 a 07, docs/api/history.md du frontend).
--   history_events = un evenement date par acquisition, retrait ou correction valide
--                    (ecrit dans la meme transaction que la mutation, RM-HIS-03), et
--                    un seul evenement `import` par import confirme avec son bilan
--                    dans `summary` (RM-HIS-02).
-- Lecture seule pour l'application : aucune route n'ecrit, restaure ou supprime.
-- Si la carte disparait, l'evenement reste (cardId passe a NULL).
-- Schema `collection` (le schema `history` de la doc d'architecture n'existe pas
-- encore dans la base partagee : decision a prendre avec le depot d'infra).

-- CreateEnum
CREATE TYPE "collection"."HistoryEventType" AS ENUM ('acquisition', 'removal', 'correction', 'import');

-- CreateTable
CREATE TABLE "collection"."history_events" (
    "id" SERIAL NOT NULL,
    "userId" UUID NOT NULL,
    "type" "collection"."HistoryEventType" NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cardId" TEXT,
    "finish" "collection"."Finish",
    "previousFinish" "collection"."Finish",
    "quantityDelta" INTEGER,
    "summary" JSONB,

    CONSTRAINT "history_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "history_events_userId_occurredAt_id_idx" ON "collection"."history_events"("userId", "occurredAt", "id");

-- CreateIndex
CREATE INDEX "history_events_userId_type_occurredAt_id_idx" ON "collection"."history_events"("userId", "type", "occurredAt", "id");

-- AddForeignKey
ALTER TABLE "collection"."history_events" ADD CONSTRAINT "history_events_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "catalog"."cards"("id") ON DELETE SET NULL ON UPDATE CASCADE;

