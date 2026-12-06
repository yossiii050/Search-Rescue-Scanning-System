#!/usr/bin/env bash
# Development only. Adds the public C2 and edge origins to the redirect URIs and web origins of the `c2-web` client in a Keycloak
# whose realm was imported earlier (an existing keycloak-db volume; --import-realm does not change an existing realm).
# Usage (from the repository root; reads C2_PUBLIC_ORIGIN, EDGE_PUBLIC_ORIGIN, KEYCLOAK_ADMIN, KEYCLOAK_ADMIN_PASSWORD from deploy/compose/.env):
#   deploy/keycloak/scripts/add-c2-origin.sh
set -euo pipefail

env_file="deploy/compose/.env"
[ -f "$env_file" ] && set -a && . "$env_file" && set +a
c2="${C2_PUBLIC_ORIGIN:?set C2_PUBLIC_ORIGIN}"
edge="${EDGE_PUBLIC_ORIGIN:?set EDGE_PUBLIC_ORIGIN}"
compose=(docker compose -f deploy/compose/compose.yaml --profile full)
kcadm=/opt/keycloak/bin/kcadm.sh

"${compose[@]}" exec -T keycloak "$kcadm" config credentials --server http://localhost:8080/auth --realm master \
  --user "${KEYCLOAK_ADMIN:-admin}" --password "${KEYCLOAK_ADMIN_PASSWORD:-admin_dev_password}"
id=$("${compose[@]}" exec -T keycloak "$kcadm" get clients -r sar -q clientId=c2-web --fields id --format csv --noquotes | tr -d '\r')
"${compose[@]}" exec -T keycloak "$kcadm" update "clients/$id" -r sar \
  -s "redirectUris=[\"http://localhost:5173/*\",\"http://localhost:5000/*\",\"http://127.0.0.1:5173/*\",\"$c2/*\",\"$edge/*\"]" \
  -s "webOrigins=[\"http://localhost:5173\",\"http://localhost:5000\",\"http://127.0.0.1:5173\",\"$c2\",\"$edge\"]"
echo "c2-web now allows $c2 and $edge"
