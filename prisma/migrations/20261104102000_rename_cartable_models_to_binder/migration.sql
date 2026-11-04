ALTER TYPE "collection"."EtatCarteValeur" RENAME TO "CardStateValue";

ALTER TABLE "collection"."Cartable" RENAME TO "Binder";
ALTER TABLE "collection"."Binder"
  RENAME COLUMN "idUtilisateur" TO "userId";
ALTER TABLE "collection"."Binder"
  RENAME COLUMN "nomCartable" TO "name";
ALTER TABLE "collection"."Binder"
  RENAME COLUMN "complet" TO "complete";

ALTER TABLE "collection"."CartableCarte" RENAME TO "BinderCard";
ALTER TABLE "collection"."BinderCard"
  RENAME COLUMN "idCartable" TO "binderId";
ALTER TABLE "collection"."BinderCard"
  RENAME COLUMN "idCarte" TO "cardId";
ALTER TABLE "collection"."BinderCard"
  RENAME COLUMN "quantite" TO "quantity";

ALTER TABLE "collection"."EtatCarte" RENAME TO "CardState";
ALTER TABLE "collection"."CardState"
  RENAME COLUMN "idCartableCarte" TO "binderCardId";
ALTER TABLE "collection"."CardState"
  RENAME COLUMN "etat" TO "state";
ALTER TABLE "collection"."CardState"
  RENAME COLUMN "quantite" TO "quantity";

ALTER TABLE "collection"."BinderCard"
  RENAME CONSTRAINT "CartableCarte_idCartable_fkey"
  TO "BinderCard_binderId_fkey";
ALTER TABLE "collection"."BinderCard"
  RENAME CONSTRAINT "CartableCarte_idCarte_fkey"
  TO "BinderCard_cardId_fkey";
ALTER TABLE "collection"."CardState"
  RENAME CONSTRAINT "EtatCarte_idCartableCarte_fkey"
  TO "CardState_binderCardId_fkey";
ALTER TABLE "collection"."CardState"
  RENAME CONSTRAINT "EtatCarte_idCartableCarte_etat_key"
  TO "CardState_binderCardId_state_key";
