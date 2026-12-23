#!/usr/bin/env bash
# Points remixt.app and www.remixt.app at the server through Cloudflare's API: one A record each, "DNS only" (grey
# cloud: free, and visitors talk to the server directly). A Worker that holds the name as its custom domain (the old
# Cloudflare hosting) is detached first; the Worker itself, the stems in R2 and every other record are left alone.
#
#   CLOUDFLARE_API_TOKEN=… ./scripts/server-dns.sh --check    says what it would change, changes nothing
#   CLOUDFLARE_API_TOKEN=… ./scripts/server-dns.sh            does it (safe to run again)
#
# The token needs, for the zone: DNS → Edit, Zone → Read; and for the account: Workers Scripts → Edit.
set -euo pipefail
cd "$(dirname "$0")/.."
env_of() { [ -f "$2" ] && grep -E "^$1=" "$2" | tail -1 | cut -d= -f2- | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/" || true; }
CHECK=; [ "${1:-}" = --check ] && CHECK=1
TOKEN=$(printf '%s' "${CLOUDFLARE_API_TOKEN:-}" | tr -d '[:space:]')
: "${TOKEN:?Set CLOUDFLARE_API_TOKEN}"
DOMAIN=${SITE_DOMAIN:-$(env_of SITE_DOMAIN .env.server)}; DOMAIN=${DOMAIN:-remixt.app}
SERVER_SSH=${SERVER_SSH:-$(env_of SERVER_SSH .env.server)}
IP=${SERVER_IP:-${SERVER_SSH#*@}}
[[ $IP =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Set SERVER_SSH=root@<ip> (or SERVER_IP)"; exit 1; }
command -v jq >/dev/null || { echo "This needs jq (brew install jq)"; exit 1; }

cf() { # method path [json] → body; stops on an API error
  local out code; out=$(curl -sS -m 30 -w '\n%{http_code}' -X "$1" "https://api.cloudflare.com/client/v4$2" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" ${3:+--data "$3"})
  code=${out##*$'\n'}; out=${out%$'\n'*}
  # A deletion can be answered with nothing at all: then its status says how it went.
  [ -n "$out" ] || case $code in 2*) return 0 ;; esac
  jq -e '.success' >/dev/null 2>&1 <<<"$out" || { echo "✘ Cloudflare said no to $1 $2 (HTTP $code): $(jq -c '.errors' <<<"$out" 2>/dev/null || echo "no answer")" >&2; return 1; }
  printf '%s' "$out"
}
z=$(cf GET "/zones?name=$DOMAIN")
zone=$(jq -r '.result[0].id // empty' <<<"$z"); acct=$(jq -r '.result[0].account.id // empty' <<<"$z")
[ -n "$zone" ] || { echo "✘ This token can't see the zone $DOMAIN."; exit 1; }

for name in "$DOMAIN" "www.$DOMAIN"; do
  recs=$(cf GET "/zones/$zone/dns_records?name=$name&per_page=100")
  addresses='[.result[] | select(.type == "A" or .type == "AAAA" or .type == "CNAME")]'
  if [ "$(jq --arg ip "$IP" "$addresses | length == 1 and .[0].type == \"A\" and .[0].content == \$ip and .[0].proxied == false" <<<"$recs")" = true ]; then
    echo "✔ $name → $IP already"; continue
  fi
  # A Worker's custom domain owns its DNS record: it has to let go of the name first.
  held=$(cf GET "/accounts/$acct/workers/domains?hostname=$name" | jq -c --arg n "$name" '[.result[] | select(.hostname == $n)]')
  echo "▸ $name: now $(jq -r "$addresses | map(\"\(.type) \(.content)\") | join(\", \") | if . == \"\" then \"no address\" else . end" <<<"$recs")$(jq -r 'map(" (Worker “\(.service)”)") | join("")' <<<"$held") → A $IP, DNS only"
  [ -z "$CHECK" ] || continue
  for id in $(jq -r '.[].id' <<<"$held"); do cf DELETE "/accounts/$acct/workers/domains/$id" >/dev/null; done
  # Letting go of a Worker's name takes its record with it, so what's left is read again.
  recs=$(cf GET "/zones/$zone/dns_records?name=$name&per_page=100")
  for id in $(jq -r "$addresses | .[].id" <<<"$recs"); do cf DELETE "/zones/$zone/dns_records/$id" >/dev/null; done
  cf POST "/zones/$zone/dns_records" "{\"type\":\"A\",\"name\":\"$name\",\"content\":\"$IP\",\"proxied\":false,\"ttl\":300,\"comment\":\"Remixt on its server (scripts/server-dns.sh)\"}" >/dev/null
  echo "✔ $name → $IP"
done
