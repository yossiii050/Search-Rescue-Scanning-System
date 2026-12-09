#!/usr/bin/env bash
# Development only. Creates the `field-web` client (S8-06, the interim field web app, ADR-0026) in a Keycloak whose realm was
# imported before the client existed (an existing keycloak-db volume; --import-realm does not change an existing realm), or
# updates its redirect URIs and web origins when FIELD_PUBLIC_ORIGIN changed. Same settings as in realm-sar.json.
# Usage (from the repository root; reads FIELD_PUBLIC_ORIGIN, KEYCLOAK_ADMIN, KEYCLOAK_ADMIN_PASSWORD from deploy/compose/.env):
#   deploy/keycloak/scripts/add-field-web-client.sh
set -euo pipefail

env_file="deploy/compose/.env"
[ -f "$env_file" ] && set -a && . "$env_file" && set +a
field="${FIELD_PUBLIC_ORIGIN:-http://localhost:5174}"
compose=(docker compose -f deploy/compose/compose.yaml --profile full)
kcadm=/opt/keycloak/bin/kcadm.sh

redirects="[\"http://localhost:5174/*\",\"http://127.0.0.1:5174/*\",\"$field/*\"]"
origins="[\"http://localhost:5174\",\"http://127.0.0.1:5174\",\"$field\"]"
logout="http://localhost:5174/*##http://127.0.0.1:5174/*##$field/*"

"${compose[@]}" exec -T keycloak "$kcadm" config credentials --server http://localhost:8080/auth --realm master \
  --user "${KEYCLOAK_ADMIN:-admin}" --password "${KEYCLOAK_ADMIN_PASSWORD:-admin_dev_password}"
id=$("${compose[@]}" exec -T keycloak "$kcadm" get clients -r sar -q clientId=field-web --fields id --format csv --noquotes | tr -d '\r')
if [ -z "$id" ]; then
  "${compose[@]}" exec -T keycloak "$kcadm" create clients -r sar -f - <<JSON
{
  "clientId": "field-web",
  "name": "Field web app (interim field client, ADR-0026)",
  "enabled": true,
  "publicClient": true,
  "protocol": "openid-connect",
  "standardFlowEnabled": true,
  "implicitFlowEnabled": false,
  "directAccessGrantsEnabled": false,
  "serviceAccountsEnabled": false,
  "redirectUris": $redirects,
  "webOrigins": $origins,
  "attributes": {
    "pkce.code.challenge.method": "S256",
    "post.logout.redirect.uris": "$logout",
    "client.session.idle.timeout": "86400"
  },
  "protocolMappers": [
    {
      "name": "sar-api-audience",
      "protocol": "openid-connect",
      "protocolMapper": "oidc-audience-mapper",
      "consentRequired": false,
      "config": {
        "included.custom.audience": "sar-api",
        "access.token.claim": "true",
        "id.token.claim": "false",
        "introspection.token.claim": "true"
      }
    }
  ]
}
JSON
  echo "field-web created for $field"
else
  "${compose[@]}" exec -T keycloak "$kcadm" update "clients/$id" -r sar \
    -s "redirectUris=$redirects" -s "webOrigins=$origins" -s "attributes.\"post.logout.redirect.uris\"=$logout"
  echo "field-web now allows $field"
fi
