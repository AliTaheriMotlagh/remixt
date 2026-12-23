#!/usr/bin/env bash
# Puts Remixt on a server you share with other apps (DEPLOY.md → "On a server you share with other apps"): builds the
# app here for linux/amd64, copies over only the files that changed, and runs docker/server/install.sh there, which
# starts it in ~/remixt behind the server's own Caddy. Run from anywhere:
#
#   ./scripts/server-deploy.sh
#
# From the environment or .env.server at the repo root (never committed):
#   SERVER_SSH            root@<server-ip>
#   SERVER_SSH_KEY_FILE   the private key for it
#   SITE_DOMAIN           the address it's served at (default remixt.app)
# and the app's own settings (SESSION_SECRET, ADMIN_EMAILS, R2_*, …), read from .env.server, else web/.env.cloudflare.
# The server keeps them, so later deploys only need to send what changed.
#   IMPORT_DUMP=<file>    a pg_dump (custom format) restored on the first deploy, into an empty database only
#   APP_DIR=<folder>      an app already built (docker buildx build --target app-files …), to skip building
#   FORCE=1               start it even when the server is short of memory
set -euo pipefail
cd "$(dirname "$0")/.."
env_of() { [ -f "$2" ] && grep -E "^$1=" "$2" | tail -1 | cut -d= -f2- | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/" || true; }
SERVER_SSH=${SERVER_SSH:-$(env_of SERVER_SSH .env.server)}
KEY=${SERVER_SSH_KEY_FILE:-$(env_of SERVER_SSH_KEY_FILE .env.server)}; KEY=${KEY/#\~/$HOME}
DOMAIN=${SITE_DOMAIN:-$(env_of SITE_DOMAIN .env.server)}; DOMAIN=${DOMAIN:-remixt.app}
: "${SERVER_SSH:?Set SERVER_SSH=root@<server-ip> in .env.server}"
DIR=remixt
OPTS=(-o ConnectTimeout=20 -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=20)
if [ -n "$KEY" ]; then OPTS+=(-i "$KEY" -o IdentitiesOnly=yes); fi

out=$(mktemp -d); trap 'rm -rf "$out"' EXIT

# ── The app's settings ────────────────────────────────────────────────────────────────────────────────────────
# Everything the app reads (the same list as cloudflare/src/index.ts), minus the database: the server has its own.
from=.env.server; [ -n "$(env_of SESSION_SECRET .env.server)" ] || from=web/.env.cloudflare
(umask 077
  { echo "SITE_DOMAIN=$DOMAIN"; echo "PUBLIC_BASE_URL=https://$DOMAIN"
    # Set in .env.server even when the rest comes from web/.env.cloudflare: it is about this server.
    v=$(env_of STORAGE_THROUGH_APP .env.server); [ -z "$v" ] || echo "STORAGE_THROUGH_APP=$v"
    for k in SESSION_SECRET ADMIN_EMAILS CAPTCHA_SECRET AI_KEY_SECRET \
      R2_ACCOUNT_ID R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_BUCKET R2_PUBLIC_URL STORAGE_LIMIT_GB STORAGE_THROUGH_APP \
      AI_SHARED_ANTHROPIC_KEY AI_SHARED_MODEL AI_SHARED_DAILY_QUESTIONS OPENROUTER_API_KEY AI_BASE_URL AI_API_KEY AI_MODEL \
      GENIUS_ACCESS_TOKEN YTDLP_PROXY YTDLP_COOKIES MUSIC_SITES \
      GOOGLE_SITE_VERIFICATION BING_SITE_VERIFICATION YANDEX_VERIFICATION \
      STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET PAYPAL_CLIENT_ID PAYPAL_CLIENT_SECRET PAYPAL_WEBHOOK_ID PAYPAL_MODE \
      RESEND_API_KEY MAIL_FROM APP_MEMORY_MB APP_MEMORY_LIMIT APP_SWAP_LIMIT; do
      v=$(env_of "$k" "$from"); [ -z "$v" ] || printf '%s=%s\n' "$k" "$v"
    done
  } > "$out/.env.deploy")

# ── Build ─────────────────────────────────────────────────────────────────────────────────────────────────────
app=${APP_DIR:-}
if [ -z "$app" ]; then
  app=$out/app
  echo "▸ Building for linux/amd64 (a few minutes)"
  docker buildx build --platform linux/amd64 --target app-files --build-arg PUBLIC_BASE_URL="https://$DOMAIN" \
    --output "type=local,dest=$app" --progress=plain . > "$out/build.log" 2>&1 || { tail -40 "$out/build.log"; exit 1; }
fi
[ -f "$app/server.js" ] && [ -f "$app/scripts/schema.sql" ] || { echo "✘ $app isn't a built app"; exit 1; }

# ── Copy ──────────────────────────────────────────────────────────────────────────────────────────────────────
echo "▸ Copying what changed to ${SERVER_SSH#*@}"
ssh "${OPTS[@]}" "$SERVER_SSH" "mkdir -p $DIR/app && chmod 700 $DIR"
# By content, not date: every build writes every file afresh, but few of them differ.
rsync -rlpcz --delete --stats -e "ssh ${OPTS[*]}" "$app/" "$SERVER_SSH:$DIR/app/" | grep -iE "transferred|total bytes sent" || true
files=(docker/server/compose.yml docker/server/Dockerfile docker/server/install.sh "$out/.env.deploy")
scp "${OPTS[@]}" -q "${files[@]}" "$SERVER_SSH:$DIR/"
if [ -n "${IMPORT_DUMP:-}" ]; then scp "${OPTS[@]}" -q "$IMPORT_DUMP" "$SERVER_SSH:$DIR/import.dump"; fi

# ── Start ─────────────────────────────────────────────────────────────────────────────────────────────────────
ssh "${OPTS[@]}" "$SERVER_SSH" "cd $DIR && FORCE='${FORCE:-}' bash install.sh"
