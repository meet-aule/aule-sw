# Build from the repository root: docker build -f apps/playground/Dockerfile .
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS pnpm
RUN npm install --global pnpm@12.21.0
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY contracts/package.json contracts/
COPY apps/playground/package.json apps/playground/

FROM pnpm AS deps
RUN pnpm install --frozen-lockfile --prod --filter @aule/playground

# The page: Vite builds web/ into public/ with the build's own packages, Preact among them, which the image leaves behind.
FROM pnpm AS web
RUN pnpm install --frozen-lockfile --filter @aule/playground
COPY apps/playground/vite.config.ts apps/playground/
COPY apps/playground/web apps/playground/web
RUN pnpm --filter @aule/playground build

FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5
ENV NODE_ENV=production
COPY --from=deps /repo /repo
COPY LICENSE /repo/LICENSE
WORKDIR /repo/apps/playground
COPY apps/playground/src ./src
# The server checks a practice link with the page's own module (src/server.ts).
COPY apps/playground/web/src ./web/src
COPY --from=web /repo/apps/playground/public ./public
USER node
# The commit it is built from (RELEASING.md). Last, so a new one rebuilds no layer.
ARG AULE_COMMIT=unknown
ENV AULE_COMMIT=$AULE_COMMIT
CMD ["node", "src/server.ts"]
