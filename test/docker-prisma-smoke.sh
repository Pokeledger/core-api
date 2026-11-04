#!/bin/sh
set -eu

name="pokeledger-prisma-smoke-$(date +%s)-$$"
image="$name:latest"
network_id=
database_id=
image_built=

cleanup() {
  if [ -n "$database_id" ]; then
    docker rm -f "$database_id" >/dev/null
  fi
  if [ -n "$network_id" ]; then
    docker network rm "$network_id" >/dev/null
  fi
  if [ -n "$image_built" ]; then
    docker image rm "$image" >/dev/null
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

password=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')
docker build --target production --tag "$image" .
image_built=1
network_id=$(docker network create "$name")
database_id=$(docker run -d --network "$network_id" --network-alias postgres \
  -e POSTGRES_USER=smoke -e POSTGRES_PASSWORD="$password" -e POSTGRES_DB=smoke \
  postgres:17)

ready=
for attempt in $(seq 1 30); do
  if docker exec "$database_id" pg_isready -h 127.0.0.1 -U smoke -d smoke >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [ -z "$ready" ]; then
  echo "PostgreSQL did not become ready" >&2
  docker logs "$database_id" >&2
  exit 1
fi

docker run --rm --network "$network_id" \
  -e "DATABASE_URL=postgresql://smoke:$password@postgres:5432/smoke" \
  "$image" node -e '
    const { PrismaService } = require("./dist/prisma/prisma.service");
    const prisma = new PrismaService();
    (async () => {
      try {
        const result = await prisma.$queryRaw`SELECT 1::integer AS value`;
        if (result.length !== 1 || result[0].value !== 1) {
          throw new Error("Unexpected PostgreSQL query result");
        }
        console.log("Production Prisma query succeeded");
      } finally {
        await prisma.$disconnect();
      }
    })().catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
  '
