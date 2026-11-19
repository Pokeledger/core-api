BEGIN;

CREATE OR REPLACE FUNCTION collection.bump_binder_metadata_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name
     OR NEW.complete IS DISTINCT FROM OLD.complete
     OR NEW.color IS DISTINCT FROM OLD.color THEN
    NEW.revision := OLD.revision + 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER binder_metadata_revision
BEFORE UPDATE OF name, complete, color ON collection.binders
FOR EACH ROW EXECUTE FUNCTION collection.bump_binder_metadata_revision();

COMMIT;
