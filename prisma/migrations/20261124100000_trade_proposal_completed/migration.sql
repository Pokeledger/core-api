-- P2A26E1-198 : confirmation d'un échange physique terminé (statut `completed`).
-- Aucune donnée existante n'est touchée ; aucune table ni colonne n'est ajoutée.
ALTER TYPE "collection"."trade_proposal_status" ADD VALUE 'completed';
