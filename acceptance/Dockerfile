# The acceptance runner image: service `acceptance` of compose.yaml
# (blueprint §9.1, ADR-009). cucumber-js on Node.js; it reaches the app over
# HTTP only, at APP_BASE_URL.
# Build context: the repository root (docs/agents/run-modes.md "Install"), so the root
# package-lock.json is used; only this workspace is installed.

FROM node:22-bookworm-slim
WORKDIR /work
COPY package.json package-lock.json ./
COPY acceptance/package.json acceptance/package.json
RUN npm ci --workspace acceptance --ignore-scripts && npm cache clean --force
COPY acceptance/ acceptance/
WORKDIR /work/acceptance
ENV APP_BASE_URL=http://app:8080
# `docker compose run --rm acceptance [fixture | performance | <feature paths>]`
ENTRYPOINT ["node", "run.mjs"]
