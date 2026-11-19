CREATE TABLE "collection"."inventory_imports" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "snapshot" JSONB NOT NULL,
    CONSTRAINT "inventory_imports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "inventory_imports_expiresAt_idx"
    ON "collection"."inventory_imports"("expiresAt");
