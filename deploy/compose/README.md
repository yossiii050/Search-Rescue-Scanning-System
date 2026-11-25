# Docker Compose

Local environment (ADR-0012 §5). Start the infrastructure profile:

```bash
docker compose -f deploy/compose/compose.yaml --profile infra up -d
```

| Service                  | Port                         | Purpose                               |
| ------------------------ | ---------------------------- | ------------------------------------- |
| postgres (PostGIS)       | 5432                         | Databases (one per service, ADR-0006) |
| nats (JetStream enabled) | 4222, 8222 (monitoring)      | Event bus (ADR-0003)                  |
| aspire-dashboard         | 18888 (UI), 4317 (OTLP gRPC) | Logs, traces, metrics (ADR-0012 §7)   |

Stop the environment with `docker compose -f deploy/compose/compose.yaml --profile infra down`. Add `--volumes` to also drop the stored data.

Profiles `services` and `full` are added as services, the simulator, and the C2 web app are created. Default credentials are for local development only; override them through `.env` (see `.env.example`).
