// Chargé avant chaque spec e2e (setupFiles de jest-e2e.json).
// Le cron de purge des comptes (AccountPurgeScheduler, chaque minute) tournerait sinon dans l'AppModule
// des e2e : il appellerait prisma.$queryRaw sur le Prisma simulé et fausserait les comptes d'appels.
// Les specs de purge appellent AccountPurgeService directement et n'en dépendent pas.
process.env.ACCOUNT_PURGE_ENABLED = 'false';
