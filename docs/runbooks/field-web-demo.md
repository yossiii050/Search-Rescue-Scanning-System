# Field web app demo runbook (Sprint 8, iPhone over Tailscale)

The interim web field client (`apps/field-web`, ADR-0026) on the Product Owner's iPhone, served from the development PC through **Tailscale Serve (tailnet only; never `tailscale funnel`)**. The demo steps are [sprint-08 §5](../backlog/sprint-08.md#5-demo-script): steps 1 to 13 on the loopback (milestone M1), 14 to 18 live (M2).

## Once per PC

1. Tailscale runs on the PC and the iPhone, signed in to the same tailnet. `tailscale status` lists both.
2. `deploy/compose/.env`, from `.env.example` (`<host>` = this PC's tailnet name, for example `yossi.tail037128.ts.net`):
   `FIELD_PUBLIC_ORIGIN=https://<host>:8446`, `EDGE_PUBLIC_ORIGIN=https://<host>:8443`, `C2_PUBLIC_ORIGIN=https://<host>`, `EDGE_TRUST_FORWARDED_HEADERS=true`. Set your own `KEYCLOAK_ADMIN_PASSWORD`.
3. Serve the ports (they stay until `tailscale serve reset`): `tailscale serve --bg --https=8446 http://127.0.0.1:5174`, `tailscale serve --bg --https=8443 http://127.0.0.1:5000`, `tailscale serve --bg --https=443 http://127.0.0.1:5173` (C2). `tailscale serve status` must say "(tailnet only)" for each.

## Each demo

1. Stack: `docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait` (Keycloak, `identity`, and for M2 `operations`, the edge and realtime gateways). The first time after changing the origins (an existing `keycloak-db` volume does not re-import the realm), with the stack running: `deploy/keycloak/scripts/add-field-web-client.sh` and `deploy/keycloak/scripts/add-c2-origin.sh`. Check the issuer: `curl -s https://<host>:8443/auth/realms/sar/.well-known/openid-configuration` prints `"issuer":"https://<host>:8443/auth/realms/sar"`.
2. Field app (Git Bash, repository root): `scripts/field-serve.sh` for M1, `scripts/field-serve.sh --live` for M2. The script prints the `tailscale serve` commands and the iPhone URL `https://<host>:8446/`. It runs the dev server with the developer panel at `/__dev`: the loopback runs inside the phone's page, so open `/__dev` on the iPhone itself (Safari, same tab) to fire the manual fixture events of ?5 steps 11 and 13 and to see the incident store of step 12. `--preview` serves the production bundle instead (service worker, offline start after the first load; no developer panel). `--replay` uses the fixture track instead of GNSS for a desk demo.
3. iPhone: open the URL in Safari, Share, **Add to Home Screen**, open the app from the icon (the lifebuoy, "קו חיים"). Register or sign in on the Keycloak page; the app greets you by name from `/v1/me`.
4. Run the steps of §5. Differences from the §5 text: there is no EXERCISE strip (OQ-095); for M2 the user needs the Trained qualification (C2 administration) and the C2 at `https://<host>/` in a desktop browser.

## When something fails

- Keycloak "Invalid parameter: redirect_uri": `FIELD_PUBLIC_ORIGIN` is not in the `field-web` client; run `add-field-web-client.sh`.
- Signed in, then `401` or "session expired" at once: the token issuer does not match; check step 1 of "Each demo" and `EDGE_TRUST_FORWARDED_HEADERS=true`.
- Blank page or "Blocked request" from Vite: the host is not `*.ts.net`; set `FIELD_ALLOWED_HOSTS`.
- A container `unhealthy` with "database unreachable": `postgres`, `nats` or `keycloak` stopped; `docker compose ... up -d --wait` again.
- A new build is not shown on the iPhone: close the app from the app switcher and open it again (the service worker updates on the next start).
