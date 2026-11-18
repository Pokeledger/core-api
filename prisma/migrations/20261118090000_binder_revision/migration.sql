ALTER TABLE collection.binders ADD COLUMN revision integer NOT NULL DEFAULT 0;

-- Les tables de transition incluent les suppressions en cascade depuis l'inventaire.
CREATE FUNCTION collection.bump_binder_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE collection.binders AS binder
  SET revision = binder.revision + 1
  WHERE binder.id IN (SELECT "binderId" FROM changed_entries);
  RETURN NULL;
END;
$$;

CREATE TRIGGER binder_cards_revision_insert
AFTER INSERT ON collection.binder_cards
REFERENCING NEW TABLE AS changed_entries
FOR EACH STATEMENT EXECUTE FUNCTION collection.bump_binder_revision();

CREATE TRIGGER binder_cards_revision_update
AFTER UPDATE ON collection.binder_cards
REFERENCING NEW TABLE AS changed_entries
FOR EACH STATEMENT EXECUTE FUNCTION collection.bump_binder_revision();

CREATE TRIGGER binder_cards_revision_delete
AFTER DELETE ON collection.binder_cards
REFERENCING OLD TABLE AS changed_entries
FOR EACH STATEMENT EXECUTE FUNCTION collection.bump_binder_revision();

CREATE FUNCTION collection.bump_binder_metadata_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name OR NEW.complete IS DISTINCT FROM OLD.complete THEN
    NEW.revision := OLD.revision + 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER binder_metadata_revision
BEFORE UPDATE OF name, complete ON collection.binders
FOR EACH ROW EXECUTE FUNCTION collection.bump_binder_metadata_revision();
