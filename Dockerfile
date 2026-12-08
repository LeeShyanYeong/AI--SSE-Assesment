# The app image: service `app` of compose.yaml (blueprint §9.1).
# Build context: the repository root (docs/agents/run-modes.md "Install"). The root
# package-lock.json covers the app and the acceptance workspace, so the
# workspace's package.json is copied for `npm ci`, but only the root package's
# dependencies are installed (--workspaces=false).

FROM node:22-bookworm-slim AS build
WORKDIR /work
COPY package.json package-lock.json ./
COPY acceptance/package.json acceptance/package.json
RUN npm ci --workspaces=false --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run compile

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY acceptance/package.json acceptance/package.json
RUN npm ci --omit=dev --workspaces=false --ignore-scripts && npm cache clean --force
COPY --from=build /work/dist ./dist
# Migrations and seed data, applied on start (dist/platform/db resolves ../../../db/migrations).
COPY db ./db
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
