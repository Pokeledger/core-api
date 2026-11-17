-- Historique de collection (RM-HIS-01 a 07, docs/api/history.md du frontend), schema `history`.
--   movement_events = une acquisition, un retrait ou une correction valide, ecrit dans la meme
--                     transaction que la mutation de l'inventaire (RM-HIS-01, RM-HIS-03).
--   import_events   = (migration 20261115010000) un evenement par import confirme (RM-HIS-02).
-- `GET /history/events` lit les DEUX tables comme un seul flux, du plus recent au plus ancien
-- (date, puis id). Pour que cet ordre reste total, un `id` ne doit jamais etre partage par deux
-- evenements : les deux tables prennent leur `id` dans la meme sequence `history.event_id_seq`.
-- La sequence repart apres le plus grand `id` deja utilise par import_events.
--
-- PREREQUIS : le schema `history` (cree par l'infra) et la migration 20261115010000.

CREATE SEQUENCE "history"."event_id_seq";

SELECT setval(
    'history.event_id_seq',
    COALESCE((SELECT MAX("id") FROM "history"."import_events"), 0) + 1,
    false
);

ALTER TABLE "history"."import_events"
    ALTER COLUMN "id" SET DEFAULT nextval('history.event_id_seq'::regclass);

-- CreateEnum
CREATE TYPE "history"."MovementType" AS ENUM ('acquisition', 'removal', 'correction');

-- CreateTable
CREATE TABLE "history"."movement_events" (
    "id" INTEGER NOT NULL DEFAULT nextval('history.event_id_seq'::regclass),
    "userId" UUID NOT NULL,
    "type" "history"."MovementType" NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cardId" TEXT,
    "finish" "collection"."Finish",
    "previousFinish" "collection"."Finish",
    "quantityDelta" INTEGER,

    CONSTRAINT "movement_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "movement_events_userId_occurredAt_id_idx" ON "history"."movement_events"("userId", "occurredAt", "id");

-- CreateIndex
CREATE INDEX "movement_events_userId_type_occurredAt_id_idx" ON "history"."movement_events"("userId", "type", "occurredAt", "id");

-- AddForeignKey
ALTER TABLE "history"."movement_events" ADD CONSTRAINT "movement_events_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "catalog"."cards"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Alignement du schema Prisma sur la migration 20261115010000 : la cle etrangere de import_events
-- n'avait pas `ON UPDATE CASCADE` (le defaut de Prisma), ce qui rendait `prisma migrate diff`
-- non vide. Aucun effet sur les donnees.
ALTER TABLE "history"."import_events" DROP CONSTRAINT "import_events_importId_fkey";
ALTER TABLE "history"."import_events" ADD CONSTRAINT "import_events_importId_fkey" FOREIGN KEY ("importId") REFERENCES "collection"."inventory_imports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
