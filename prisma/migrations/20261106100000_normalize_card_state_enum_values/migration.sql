DO $$
DECLARE
  enum_schema TEXT := 'collection';
  enum_name TEXT := 'CardStateValue';
  old_label_exists BOOLEAN;
  new_label_exists BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_enum AS enum_value
    JOIN pg_type AS enum_type ON enum_type.oid = enum_value.enumtypid
    JOIN pg_namespace AS enum_namespace
      ON enum_namespace.oid = enum_type.typnamespace
    WHERE enum_namespace.nspname = enum_schema
      AND enum_type.typname = enum_name
      AND enum_value.enumlabel = 'holo'
  ) INTO old_label_exists;
  SELECT EXISTS (
    SELECT 1
    FROM pg_enum AS enum_value
    JOIN pg_type AS enum_type ON enum_type.oid = enum_value.enumtypid
    JOIN pg_namespace AS enum_namespace
      ON enum_namespace.oid = enum_type.typnamespace
    WHERE enum_namespace.nspname = enum_schema
      AND enum_type.typname = enum_name
      AND enum_value.enumlabel = 'holographique'
  ) INTO new_label_exists;
  IF old_label_exists AND NOT new_label_exists THEN
    ALTER TYPE "collection"."CardStateValue"
      RENAME VALUE 'holo' TO 'holographique';
  ELSIF old_label_exists AND new_label_exists THEN
    UPDATE "collection"."CardState" AS target
    SET "quantity" = target."quantity" + source."quantity"
    FROM "collection"."CardState" AS source
    WHERE target."binderCardId" = source."binderCardId"
      AND target."state"::text = 'holographique'
      AND source."state"::text = 'holo';
    DELETE FROM "collection"."CardState" AS source
    USING "collection"."CardState" AS target
    WHERE target."binderCardId" = source."binderCardId"
      AND target."state"::text = 'holographique'
      AND source."state"::text = 'holo';
    UPDATE "collection"."CardState"
    SET "state" = 'holographique'
    WHERE "state"::text = 'holo';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_enum AS enum_value
    JOIN pg_type AS enum_type ON enum_type.oid = enum_value.enumtypid
    JOIN pg_namespace AS enum_namespace
      ON enum_namespace.oid = enum_type.typnamespace
    WHERE enum_namespace.nspname = enum_schema
      AND enum_type.typname = enum_name
      AND enum_value.enumlabel = 'reverse'
  ) INTO old_label_exists;
  SELECT EXISTS (
    SELECT 1
    FROM pg_enum AS enum_value
    JOIN pg_type AS enum_type ON enum_type.oid = enum_value.enumtypid
    JOIN pg_namespace AS enum_namespace
      ON enum_namespace.oid = enum_type.typnamespace
    WHERE enum_namespace.nspname = enum_schema
      AND enum_type.typname = enum_name
      AND enum_value.enumlabel = 'reverse-holo'
  ) INTO new_label_exists;
  IF old_label_exists AND NOT new_label_exists THEN
    ALTER TYPE "collection"."CardStateValue"
      RENAME VALUE 'reverse' TO 'reverse-holo';
  ELSIF old_label_exists AND new_label_exists THEN
    UPDATE "collection"."CardState" AS target
    SET "quantity" = target."quantity" + source."quantity"
    FROM "collection"."CardState" AS source
    WHERE target."binderCardId" = source."binderCardId"
      AND target."state"::text = 'reverse-holo'
      AND source."state"::text = 'reverse';
    DELETE FROM "collection"."CardState" AS source
    USING "collection"."CardState" AS target
    WHERE target."binderCardId" = source."binderCardId"
      AND target."state"::text = 'reverse-holo'
      AND source."state"::text = 'reverse';
    UPDATE "collection"."CardState"
    SET "state" = 'reverse-holo'
    WHERE "state"::text = 'reverse';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum AS enum_value
    JOIN pg_type AS enum_type ON enum_type.oid = enum_value.enumtypid
    JOIN pg_namespace AS enum_namespace
      ON enum_namespace.oid = enum_type.typnamespace
    WHERE enum_namespace.nspname = enum_schema
      AND enum_type.typname = enum_name
      AND enum_value.enumlabel = 'full-holo'
  ) THEN
    ALTER TYPE "collection"."CardStateValue"
      ADD VALUE 'full-holo';
  END IF;
END
$$;
