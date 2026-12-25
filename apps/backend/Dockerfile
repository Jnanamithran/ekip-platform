FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS dependencies

WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
COPY src/prisma/schema.prisma src/prisma/schema.prisma
RUN npm ci --no-audit && ./node_modules/.bin/prisma generate

FROM dependencies AS migrate
COPY src/prisma/migrations src/prisma/migrations
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]

FROM dependencies AS runtime
RUN npm prune --omit=dev --offline --no-audit
COPY src ./src

EXPOSE 5000
CMD ["node", "src/index.js"]
