ALTER TABLE collection.inventory_imports ADD COLUMN result JSONB;
CREATE TABLE history.import_events (
  id SERIAL PRIMARY KEY,
  "userId" UUID NOT NULL,
  "importId" UUID NOT NULL UNIQUE REFERENCES collection.inventory_imports(id) ON DELETE RESTRICT,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  summary JSONB NOT NULL
);
CREATE INDEX import_events_userId_occurredAt_id_idx ON history.import_events("userId", "occurredAt", id);
