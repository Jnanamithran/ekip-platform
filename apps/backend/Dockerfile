FROM node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498 AS dependencies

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
