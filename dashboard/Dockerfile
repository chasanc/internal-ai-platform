# Build from dashboard/: docker build dashboard   (compose does this)
# Not Next's "standalone" output: the CLI (scripts/cli.ts: init, reset-password) needs the full source and `pg`.
FROM node:22-alpine
RUN npm install -g pnpm@12.26.0
RUN mkdir /app && chown node:node /app
USER node
WORKDIR /app
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY --chown=node:node . .
RUN pnpm build
ENV NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "start"]
