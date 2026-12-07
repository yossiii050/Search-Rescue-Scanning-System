#!/usr/bin/env bash
# Development only. Serves the field web app (apps/field-web, ADR-0026) for the iPhone through Tailscale Serve
# (tailnet only; never Funnel) and prints the `tailscale serve` command and the URL. Runbook: docs/runbooks/field-web-demo.md.
# Usage (from the repository root, Git Bash on Windows):
#   scripts/field-serve.sh [--live] [--preview] [--replay]
#     --live     the backend through the edge gateway (VITE_FIELD_GATEWAY=http, milestone M2); default the loopback (M1)
#     --preview  build and serve the production bundle (service worker, offline start; no developer panel); default the
#                dev server with the developer panel at /__dev
#     --replay   the fixture track instead of the phone's GNSS (desk demos)
# Both servers listen on 127.0.0.1 only (Tailscale Serve proxies to it; `localhost` may resolve to ::1).
# Environment: FIELD_TS_PORT (default 8446) and EDGE_TS_PORT (default 8443) are the Tailscale Serve HTTPS ports of
# the field app and the edge gateway; TS_HOST overrides the tailnet name of this PC.
set -euo pipefail

live=false preview=false location=gnss
for arg in "$@"; do
  case "$arg" in
    --live) live=true ;;
    --preview) preview=true ;;
    --replay) location=replay ;;
    *) echo "unknown option $arg (use --live, --preview, --replay)" >&2; exit 2 ;;
  esac
done

field_port=5174
ts_port="${FIELD_TS_PORT:-8446}"
edge_ts_port="${EDGE_TS_PORT:-8443}"
host="${TS_HOST:-$(tailscale status --json | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => console.log(JSON.parse(s).Self.DNSName.replace(/\.$/, "")));
')}"
field_origin="https://${host}:${ts_port}"
edge_origin="https://${host}:${edge_ts_port}"

export FIELD_ALLOWED_HOSTS="$host"
export VITE_FIELD_AUTH=keycloak
export VITE_FIELD_LOCATION="$location"
export VITE_FIELD_OIDC_AUTHORITY="${edge_origin}/auth/realms/sar"
export VITE_FIELD_API_BASE_URL="$edge_origin"
if $live; then export VITE_FIELD_GATEWAY=http; else export VITE_FIELD_GATEWAY=loopback; fi

cat <<EOF
Field app: gateway ${VITE_FIELD_GATEWAY}, location ${location}, Keycloak at ${VITE_FIELD_OIDC_AUTHORITY}

Once (tailnet only; never 'tailscale funnel'):
  tailscale serve --bg --https=${ts_port} http://127.0.0.1:${field_port}
  tailscale serve --bg --https=${edge_ts_port} http://127.0.0.1:5000
deploy/compose/.env (then restart the stack and run deploy/keycloak/scripts/add-field-web-client.sh):
  FIELD_PUBLIC_ORIGIN=${field_origin}
  EDGE_PUBLIC_ORIGIN=${edge_origin}
  EDGE_TRUST_FORWARDED_HEADERS=true

Open on the iPhone (Safari, signed in to the same tailnet): ${field_origin}/
EOF

if $preview; then
  npm run build -w @sar/field-web
  exec npm run preview -w @sar/field-web -- --host 127.0.0.1 --port "$field_port" --strictPort
fi
exec npm run dev -w @sar/field-web -- --host 127.0.0.1
