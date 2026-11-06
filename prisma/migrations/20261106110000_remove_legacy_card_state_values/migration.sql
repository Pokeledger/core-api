CREATE TYPE "collection"."CardStateValue_canonical" AS ENUM (
  'normal',
  'holographique',
  'reverse-holo',
  'full-holo'
);

ALTER TABLE "collection"."CardState"
  ALTER COLUMN "state" TYPE TEXT USING "state"::text;

DROP TYPE "collection"."CardStateValue";
ALTER TYPE "collection"."CardStateValue_canonical"
  RENAME TO "CardStateValue";

ALTER TABLE "collection"."CardState"
  ALTER COLUMN "state" TYPE "collection"."CardStateValue"
  USING (
    CASE "state"
      WHEN 'holo' THEN 'holographique'
      WHEN 'reverse' THEN 'reverse-holo'
      ELSE "state"
    END
  )::"collection"."CardStateValue";
