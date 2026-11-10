import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma crée sa table _prisma_migrations dans le schéma de la connexion. Le rôle core_svc n'a
// aucun droit sur `public` (révoqué par l'init de l'infra) : sans `schema=` dans l'URL, la
// migration échoue. On l'ajoute ici pour que la DATABASE_URL fournie par l'infra fonctionne telle
// quelle. Le journal de Core vit dans `collection` ; celui du catalogue (repo catalog-sync) reste
// dans `catalog` : les deux historiques ne se mélangent pas.
function withCollectionSchema(url: string | undefined) {
  if (!url) return url;
  const parsed = new URL(url);
  if (!parsed.searchParams.has("schema")) {
    parsed.searchParams.set("schema", "collection");
  }
  return parsed.toString();
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: withCollectionSchema(process.env["DATABASE_URL"]),
  },
});
