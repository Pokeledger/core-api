BEGIN;

CREATE TYPE collection.profile_visibility AS ENUM ('public', 'private');

CREATE TABLE collection.profiles (
    id UUID PRIMARY KEY,
    username VARCHAR(20) NOT NULL,
    display_name VARCHAR(20) NOT NULL,
    visibility collection.profile_visibility NOT NULL DEFAULT 'private',
    contact_message VARCHAR(500),
    revision INTEGER NOT NULL DEFAULT 0,
    avatar_id UUID,
    avatar_bytes BYTEA,
    CHECK ((avatar_id IS NULL) = (avatar_bytes IS NULL))
);

CREATE UNIQUE INDEX profiles_avatar_id_key ON collection.profiles (avatar_id);

COMMIT;
