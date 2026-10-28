# PokeLedger Core API

API métier NestJS de PokeLedger. L'architecture cible est décrite dans
`docs/PokeLedger-Architecture-Backend.pdf`.

## Responsabilités et état

- Cette API est distincte du service Auth et des workers. Elle ne gère pas
  l'inscription, la connexion ou les jetons de rafraîchissement.
- La base cible est PostgreSQL, partagée entre les services avec des schémas
  séparés. Le schéma `auth` appartient exclusivement au service Auth : Core
  ne doit ni le lire ni l'écrire.
- Les modèles et migrations métier sont gérés par des dépôts ou services
  distincts. Le schéma Prisma de ce dépôt est volontairement vide ; il ne crée
  aucune table. Le mécanisme de partage des modèles et les droits d'accès par
  service restent à définir avec ces dépôts.
- Les routes métier devront vérifier localement les JWT émis par Auth et utiliser
  leur `sub` comme identifiant utilisateur, sans clé étrangère SQL vers Auth.
  Le contrat de signature et le guard restent à définir et à implémenter.
- Redis, les files BullMQ, les workers et les modules métier ne sont pas encore
  implémentés. **Cette base n'est pas prête pour une exposition en production** :
  aucune route n'est actuellement protégée.

## Démarrage local

Prérequis : Node.js compatible avec les dépendances installées, npm et une base
PostgreSQL accessible, provisionnée séparément.

1. Installer les dépendances avec `npm ci`.
2. Copier `.env.example` vers `.env` et adapter `DATABASE_URL` aux identifiants
   de la base. Ne pas utiliser d'identifiants de production en développement.
3. Générer le client avec `npm run prisma:generate`.
4. Démarrer l'API avec `npm run start:dev`.

Le fichier `.env` existant doit être mis à jour s'il contient encore une URL
SQLite. La connexion à PostgreSQL est établie à la première requête, et non au
démarrage. `GET /health/live` vérifie uniquement que le processus répond ; il
ne vérifie pas la disponibilité de PostgreSQL. `GET /` conserve la réponse du
squelette initial.

Le client généré vit dans `src/generated/prisma/` et n'est pas versionné.
`npm run build`, `npm test` et `npm run test:e2e` le génèrent automatiquement.
Ne pas lancer de migrations ou de synchronisation Prisma depuis ce dépôt tant
que la responsabilité et le partage des schémas ne sont pas définis.

## Vérifications

```sh
npm run build
npm run lint
npm test -- --runInBand
npm run test:e2e -- --runInBand
```

Les tests actuels ne nécessitent pas de serveur PostgreSQL et ne vérifient donc
pas la connexion réelle à la base.
