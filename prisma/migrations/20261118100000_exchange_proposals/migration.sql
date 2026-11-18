-- Donnees minimales necessaires pour associer une proposition a ses deux participants.
-- Les comptes et leurs courriels restent la responsabilite du service Auth.
CREATE TYPE collection.exchange_proposal_status AS ENUM (
  'pending', 'accepted', 'rejected', 'cancelled', 'completed'
);

CREATE TABLE collection.exchange_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposer_id UUID NOT NULL,
  recipient_id UUID NOT NULL,
  status collection.exchange_proposal_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT exchange_proposals_distinct_users CHECK (proposer_id <> recipient_id)
);

CREATE INDEX exchange_proposals_proposer_status_idx
  ON collection.exchange_proposals (proposer_id, status);
CREATE INDEX exchange_proposals_recipient_status_idx
  ON collection.exchange_proposals (recipient_id, status);
