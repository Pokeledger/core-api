# Validation backend P2A26E1-56 — 14 novembre 2026

Références : critères Jira fournis dans la conversation ; plan
`backend-a-completer.md` du 13 novembre, sections C0/C1, N2.1/N2.2, A2.4 et A4.3.
Le plan est une cible proposée ; les routes livrées sur cette branche sont décrites
dans [api-inventaire.md](api-inventaire.md).

## Résultats locaux exécutés

- Build NestJS et Docker : réussis ; analyse statique et `git diff --check` : réussis.
- Tests unitaires : 26 suites, 373 tests réussis.
- Tests HTTP avec Prisma simulé : 5 suites, 87 tests réussis ; les 15 tests de
  l’ancienne suite DB conditionnelle ne sont pas activés dans cette commande.
- Tests API sur la vraie stack et PostgreSQL : 33 scénarios réussis,
  code de sortie 0, rapport [JSON conservé](evidence/import56-api.json).
- `catalog-migrate` et `core-migrate` : terminés avec code 0.
- Core : running/healthy ; Auth et catalog-sync : running.
- `GET http://localhost:3000/health/live` : HTTP 200, `{"status":"ok"}`.
- Branche : `feature/P2A26E1-56-importer-inventaire-avec-apercu` ; changements
  locaux préexistants conservés, aucun commit ni push automatique.

## Reproduction

Stack locale `pokeledger-import56` active, Core 3000, Auth 3001, Postgres et Redis,
profils `auth` et `workers`. Les contextes Docker sont les dépôts locaux.
La nouvelle migration est additive : résultat du lot et `history.import_events`,
clé unique par lot, aucune suppression de données ni modification d’Auth.

```sh
npm run lint
npm run build
npm test -- --runInBand
npm run test:e2e -- --runInBand
npm run test:import:api
```

Pour les suites HTTP avec Prisma simulé, laisser `REDIS_URL` vide et
`CATALOG_SYNC_SCHEDULE_ENABLED=false`, comme dans la CI : elles ne doivent pas
se connecter au Redis réel de l’environnement local. La suite DB existante reste
conditionnelle à `TEST_DATABASE_URL` ; le script `test:import:api` vérifie l’import
sur le vrai PostgreSQL de la stack par des requêtes HTTP authentifiées via Auth.

Le script crée deux comptes de test uniques, des cartes explicitement synthétiques
`qa-import56-*`, et les possessions de départ via Core. Il utilise Docker/psql
pour préparer les fixtures, faire expirer un aperçu et injecter une contrainte
d’échec limitée à un lot de test (retirée dans un `finally`), jamais pour remplacer
la confirmation API. Aucun secret n’est enregistré dans le rapport.
Le mot de passe est généré en mémoire ou fourni par `QA_PASSWORD` ; cette variable
permet une connexion manuelle au compte dont le nom est affiché.
Les données de test sont conservées ; chaque exécution utilise de nouveaux comptes.

Sortie par défaut : dossier voisin `test-import56` contenant `rapport.json`,
`exemple-apercu.json` et les CSV. Surcharge possible : `IMPORT_TEST_OUTPUT`.

## Scénarios et preuves

| Critère | Vérification exécutable |
|---|---|
| Aperçu sans modification de possession | Comparaison GET inventaire avant/après aperçus et erreurs |
| Fusion par carte/finition | A normale 3 + (2+1) = 6 ; A holo 0+1 = 1 ; B normale 0+4 = 4 ; C reste 7 |
| Motifs de rejet | Carte inconnue, ambiguïté, finition invalide/indisponible, quantité invalide/débordement, représentation externe incompatible |
| Limites | 32 Mio et 100 000 lignes acceptés (P2A26E1-215, avant : 1 Mio et 10 000). Le test HTTP vérifie 10 001, 100 000 et 100 001 lignes et un fichier de 32 Mio + 1 octet. Les dépassements renvoient 413 `IMPORT_TOO_LARGE`. CSV malformé, colonnes absentes et UTF-8 invalide refusés. |
| Volume (P2A26E1-215) | `test/imports-100k-db.e2e-spec.ts` (PostgreSQL réel) : export de 100 000 possessions du compte A, aperçu et confirmation dans le compte B, inventaires identiques, un seul événement, rejeu sans ajout, 100 001 lignes refusées. Durées d’export, d’aperçu et de confirmation écrites dans `IMPORT_100K_REPORT`. |
| Confirmation sélective | Lot mixte : seule la ligne valide est ajoutée ; bilan inclut toutes les lignes ignorées |
| Idempotence | Trois confirmations simultanées puis rejeu séquentiel : même résultat, un événement |
| Concurrence entre lots | Deux aperçus sur le même stock : un succès, un 409, aucun ajout silencieux |
| Atomicité | Conflit sur la dernière possession après traitement d’une première : aucune modification, aucun résultat ni événement partiel |
| Échec de l’historique | Contrainte de test empêchant l’événement : stock et résultat annulés ; après retrait de la contrainte, confirmation possible |
| Péremption | Révision incorrecte/stock modifié : 409 ; aperçu expiré : 410 ; résultat déjà confirmé rejouable après expiration |
| Autorisations | Sans session 401, lot d’autrui 404, inventaire/historique isolés, carte privée invisible pour l’autre compte |
| Historique | Bilan unique dans la transaction ; curseurs paginés liés au compte et à l’ordre |
| Format partagé | Export réel réimporté en aperçu, quantités/identités exactes et zéro rejet |

Les tests unitaires du parseur et les tests HTTP `test/imports.e2e-spec.ts` sont
intégrés aux commandes du dépôt. La CI est configurée pour exécuter les tests HTTP
en plus du lint, du build et des tests unitaires ; son résultat distant n’a pas été
exécuté dans cette session.

## Fichier externe de référence

Le [guide officiel CollectHolo](https://www.collectholo.com/help-center/guides/bulk-import)
fournit un [CSV portfolio téléchargeable](https://www.collectholo.com/samples/portfolio-import-template.csv).
Le fichier original est conservé sans modification dans
`test/fixtures-collectholo-portfolio.csv` ; SHA-256 :
`eb643cf5a9151849a5c6a51becc25ee5d1cff8c95183cdab46f556ea6c876f47`.

Il est testé par le parseur et envoyé à la vraie API : les colonnes et alias sont
lus ; les cartes non présentes dans notre catalogue restent inconnues ; les langues,
gradations et finitions incompatibles sont signalées. Aucun catalogue artificiel de
cartes réelles n’est créé pour forcer une correspondance. Les correspondances
réussies sont couvertes séparément par les fixtures synthétiques.

Cette preuve concerne le modèle officiel téléchargeable et les alias. Elle ne
constitue pas un aller-retour dans un compte CollectHolo réel ni un test d’un export
personnel : la compatibilité produit complète reste à démontrer avec un tel fichier.

## Revue et livraison

Backend : vérifié par requêtes API. Frontend Android : non applicable à cette
sous-tâche backend, à vérifier dans sa tâche dédiée. Les autres sections du plan
(statistiques, objectifs, photos, amis, etc.) ne sont pas incluses dans P2A26E1-56.

La revue de pair, l’exécution de la CI distante, le rattachement de ces preuves au
récit parent P2A26E1-55 et l’intégration ne sont pas attestés ici. Aucun commit/push
n’est effectué automatiquement. Ce document fournit la preuve locale à joindre au
récit ; ne pas confondre implémentation locale validée et clôture du workflow Jira.
