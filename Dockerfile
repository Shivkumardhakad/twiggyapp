FROM node:24-bookworm-slim
WORKDIR /srv
RUN npm install -g pnpm@11.12.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY evals/package.json evals/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
RUN pnpm install --frozen-lockfile
COPY apps/web apps/web
RUN pnpm --filter @twiggy/web build
COPY apps/server/src apps/server/src
COPY packages/core packages/core
COPY packages/db packages/db
COPY data data
ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["sh","-ec","node packages/db/src/migrate.ts && node packages/db/src/seed.ts && exec node apps/server/src/index.ts"]
