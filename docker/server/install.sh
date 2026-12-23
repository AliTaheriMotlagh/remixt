#!/usr/bin/env bash
# Runs on the server in ~/remixt (scripts/server-deploy.sh copies it next to compose.yml, Dockerfile, .env.deploy
# and the built app in app/). Keeps Remixt's settings in .env (made on the first run; the database password lives
# there), builds the image from app/, restores import.dump into an empty database, starts the stack, waits until
# it answers, then gives the server's Caddy the site file for SITE_DOMAIN. A version that doesn't start is swapped
# back for the last one, and a site file Caddy refuses is taken back, so the other sites here never go down for it.
set -euo pipefail
cd "$(dirname "$0")"
command -v docker >/dev/null 2>&1 || { echo "✘ Docker is not installed on this server."; exit 1; }

# The folder of the Caddy already serving this server's other sites: found by its container, or CADDY_STACK=<folder>.
CADDY_STACK=${CADDY_STACK:-$(docker ps --filter label=com.docker.compose.service=caddy --format '{{.Label "com.docker.compose.project.working_dir"}}' | head -1)}
[ -d "$CADDY_STACK/sites" ] || { echo "✘ No running Caddy with a sites/ folder here. Set CADDY_STACK to its folder."; exit 1; }
val() { grep -E "^$1=" "$2" 2>/dev/null | tail -1 | cut -d= -f2- | sed -e "s/^'\(.*\)'\$/\1/" -e 's/^"\(.*\)"$/\1/' || true; }
rand() { head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }
free_mb() { awk '/^MemAvailable:/{a=$2} /^SwapFree:/{s=$2} END{print int((a+s)/1024)}' /proc/meminfo; }

# ── Settings ──────────────────────────────────────────────────────────────────────────────────────────────────
umask 077
[ -f .env ] || printf '# Remixt on this server (docker/server/install.sh). Kept between deploys.\nPOSTGRES_PASSWORD=%s\n' "$(rand 24)" > .env
put() { # name value: sets one line of .env (quoted, so Compose takes a $ in a secret literally)
  { grep -vE "^$1=" .env || true; printf "%s='%s'\n" "$1" "$2"; } > .env.tmp && mv .env.tmp .env
}
if [ -f .env.deploy ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    [[ $line =~ ^([A-Z][A-Z0-9_]*)=(.*)$ ]] || continue
    case ${BASH_REMATCH[1]} in POSTGRES_PASSWORD|DATABASE_URL) continue ;; esac
    case ${BASH_REMATCH[2]} in *\'*) echo "✘ ${BASH_REMATCH[1]} has a ' in it, which this can't store."; exit 1 ;; esac
    put "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
  done < .env.deploy
  rm -f .env.deploy
fi
DOMAIN=$(val SITE_DOMAIN .env); : "${DOMAIN:?No SITE_DOMAIN in .env}"
for need in SESSION_SECRET ADMIN_EMAILS; do [ -n "$(val $need .env)" ] || { echo "✘ $need is not set (see DEPLOY.md)."; exit 1; }; done

# ── Room for it ───────────────────────────────────────────────────────────────────────────────────────────────
# Checked only when it isn't running yet: an update takes the place of what's there.
if [ -z "$(docker compose ps -q app 2>/dev/null)" ] && [ "$(free_mb)" -lt "${NEED_MB:-350}" ] && [ -z "${FORCE:-}" ]; then
  echo "✘ Not started: only $(free_mb) MB of memory and swap are free, and Remixt needs about ${NEED_MB:-350} MB."
  echo "  Starting it now could push the other apps here out of memory. Biggest users (memory + swap):"
  for p in /proc/[0-9]*; do awk '/^Name:/{n=$2} /^VmRSS:/{r=$2} /^VmSwap:/{s=$2} END{if (r+s>40000) printf "  %5d MB  %s\n",(r+s)/1024,n}' "$p/status" 2>/dev/null; done | sort -rn | head -5
  exit 4
fi

# ── Image ─────────────────────────────────────────────────────────────────────────────────────────────────────
mirror=public.ecr.aws/docker/library
for want in node:22-bookworm-slim postgres:18-alpine; do
  docker image inspect "$mirror/$want" >/dev/null 2>&1 && continue
  echo "▸ Downloading $want"
  docker pull -q "$mirror/$want" >/dev/null || { docker pull -q "docker.arvancloud.ir/$want" >/dev/null && docker tag "docker.arvancloud.ir/$want" "$mirror/$want"; }
done
printf '*\n!app\n!Dockerfile\n' > .dockerignore
TAG=$(date -u +%Y%m%d-%H%M%S)
LAST=$(val REMIXT_TAG .env)
echo "▸ Building remixt-app:$TAG"
docker build -q -t "remixt-app:$TAG" . >/dev/null

# ── Database ──────────────────────────────────────────────────────────────────────────────────────────────────
docker network inspect edge >/dev/null 2>&1 || docker network create edge >/dev/null
mkdir -p backups
put REMIXT_TAG "$TAG"
docker compose up -d --wait db
query() { docker compose exec -T db psql -U remixt -d remixt -tAc "$1"; }
if [ -f import.dump ]; then
  if [ "$(query "SELECT to_regclass('public.users') IS NULL")" = t ]; then
    echo "▸ Restoring the database"
    docker compose exec -T db pg_restore -U remixt -d remixt --no-owner --no-privileges --exit-on-error --single-transaction < import.dump
    query "ANALYZE" >/dev/null
    echo "  $(query "SELECT (SELECT count(*) FROM users) || ' users, ' || (SELECT count(*) FROM tracks) || ' songs, ' || (SELECT count(*) FROM stems) || ' stems, ' || (SELECT count(*) FROM remixes) || ' remixes'")"
  else
    echo "▸ The database already has data: import.dump was not used."
  fi
  rm -f import.dump   # it has people's accounts in it; the nightly backups cover it from here
fi

# schema.sql only ever adds what's missing, so applying it on every deploy is also how an update gets its new tables.
echo "▸ Bringing the database's tables up to date"
docker compose exec -T -e PGOPTIONS='-c client_min_messages=warning' db psql -q -v ON_ERROR_STOP=1 -U remixt -d remixt < app/scripts/schema.sql >/dev/null

# ── Start it ──────────────────────────────────────────────────────────────────────────────────────────────────
echo "▸ Starting"
if ! docker compose up -d --wait --wait-timeout 150 --remove-orphans; then
  echo "✘ It didn't start. Its last lines:"; docker compose logs --tail 25 app || true
  if [ -n "$LAST" ] && docker image inspect "remixt-app:$LAST" >/dev/null 2>&1; then
    echo "▸ Putting back the last version ($LAST)"; put REMIXT_TAG "$LAST"; docker compose up -d --wait --wait-timeout 150 app || true
  else
    docker compose stop app || true
  fi
  exit 1
fi
# This version and the one before it are kept, for going back.
docker images remixt-app --format '{{.Tag}}' | grep -vxF -e "$TAG" -e "${LAST:-none}" | sed 's/^/remixt-app:/' | xargs -r docker rmi >/dev/null 2>&1 || true

# ── HTTPS ─────────────────────────────────────────────────────────────────────────────────────────────────────
site=$CADDY_STACK/sites/remixt.caddy
caddy_reload() { # says why, and fails, when Caddy won't take its settings (it keeps running on the old ones then)
  local out
  out=$(cd "$CADDY_STACK" && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile 2>&1) && return 0
  printf '%s\n' "$out" | tail -5 | cut -c1-400
  return 1
}
new=$(mktemp)
cat > "$new" <<CADDY
# Remixt (written by ~/remixt/install.sh on every deploy; edits are overwritten).
www.$DOMAIN {
	import tls-{\$CADDY_TLS:auto}
	redir https://$DOMAIN{uri} permanent
}
$DOMAIN {
	import tls-{\$CADDY_TLS:auto}
	encode zstd gzip
	reverse_proxy remixt-app:3000 {
		# The rate limits (sign-up, log-in, ads) go by X-Real-IP: always Caddy's own, never what a visitor sent.
		header_up X-Real-IP {remote_host}
		# Nothing in front of this server sets these, so a visitor who sends them is making them up.
		header_up -Cf-Connecting-Ip
		header_up -Cf-Ipcountry
		header_up -X-Vercel-Ip-Country
	}
}
CADDY
if [ -f "$site" ] && cmp -s "$new" "$site"; then
  rm -f "$new"
else
  old=; [ -f "$site" ] && { old=$(mktemp); cp "$site" "$old"; }
  install -m 644 "$new" "$site"; rm -f "$new"
  echo "▸ Adding $DOMAIN to Caddy"
  if ! caddy_reload; then
    echo "✘ Caddy refused it: putting its settings back as they were."
    if [ -n "$old" ]; then cp "$old" "$site"; else rm -f "$site"; fi
    caddy_reload || true; exit 1
  fi
  [ -z "$old" ] || rm -f "$old"
fi

# Asked on the server itself, so it works before the domain points here. The certificate comes through DNS in a minute or two.
echo -n "▸ HTTPS for $DOMAIN "
for i in $(seq 1 40); do
  code=$(curl -s -m 10 -o /dev/null -w '%{http_code}' --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/version" || true)
  [ "$code" = 200 ] && { echo "OK"; break; }
  [ "$i" = 40 ] && { echo "✘ no answer yet ($code)"; (cd "$CADDY_STACK" && docker compose logs --since 5m caddy | grep -iE "remixt.app.*(error|fail)" | tail -5 | cut -c1-400) || true; exit 1; }
  echo -n "."; sleep 5
done
# The other sites on this server still answer.
for other in "$(val SITE_DOMAIN "$CADDY_STACK/.env")" $(cat "$CADDY_STACK"/sites/*.caddy | grep -oE "^[a-z0-9.-]+\.[a-z]+ \{" | tr -d " {" | grep -vxF -e "$DOMAIN" -e "www.$DOMAIN" || true); do
  [ -n "$other" ] && echo "  $other answers $(curl -s -m 15 -o /dev/null -w '%{http_code}' --resolve "$other:443:127.0.0.1" "https://$other/" || true)"
done
echo "  Remixt uses $(docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' $(docker compose ps -q app db) | sed 's# /.*##' | paste -sd, - | sed 's/,/, /g'); $(free_mb) MB of memory and swap still free"
echo "✔ Remixt $TAG is running on this server"
