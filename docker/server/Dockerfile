# Remixt on a server shared with other apps: just the app — Postgres is its own
# container (compose.yml) and the server's Caddy does HTTPS. Built on the server
# by install.sh from the files scripts/server-deploy.sh copied into ./app; there
# is nothing to compile, so it takes seconds and no memory to speak of.
ARG NODE_IMAGE=public.ecr.aws/docker/library/node:22-bookworm-slim
FROM ${NODE_IMAGE}

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    STORAGE_DIR=/data/storage

WORKDIR /app
COPY --chown=node:node app/ ./
RUN mkdir -p /data/storage && chown -R node:node /data
USER node
EXPOSE 3000

# The database's tables are brought up to date by install.sh, before this starts.
CMD ["node", "server.js"]
