-- P2A26E1-171 : date de la photo de possession, pour versionner `photoUrl` sans lire les octets.
ALTER TABLE "collection"."items"
  ADD COLUMN "photoUpdatedAt" TIMESTAMPTZ(3);

UPDATE "collection"."items"
  SET "photoUpdatedAt" = now()
  WHERE "imageScanned" IS NOT NULL;
