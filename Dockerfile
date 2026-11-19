FROM node:24-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && apt-get clean && find /var/lib/apt/lists -type f -delete

FROM base AS dependencies
WORKDIR /app
RUN chown node:node /app
COPY --chown=node:node package.json package-lock.json ./
USER node
RUN npm ci

FROM dependencies AS development
COPY --chown=node:node . .
USER root
RUN install -d -o node -g node -m 0755 /app/src/generated/prisma
USER node
RUN npm run prisma:generate
EXPOSE 3000
CMD ["sh", "-c", "npm run prisma:generate && npm run start:dev"]

FROM development AS build
RUN npm run build

# Image de migration, à exécuter avant core-api avec la connexion core_svc
# (propriétaire des schémas : les droits par défaut des workers en dépendent).
FROM build AS migrate
CMD ["npm", "run", "migrate:deploy"]

FROM dependencies AS production-dependencies
RUN npm prune --omit=dev

FROM base AS production
WORKDIR /app
ENV NODE_ENV=production
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
