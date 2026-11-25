# hello (reference service)

Reference implementation of the .NET service template (S2-02 conventions, S2-03). It is **not** a product service: it exists to show the layout and the hosting defaults and to prove them in CI. Copy it to start a service.

| Item     | Value                                                                                                                                                                                                          |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Projects | `src/Sar.Hello.Api` (composition root, endpoints), `src/Sar.Hello.Application` (use case, options); tests per project in `tests/`. `Domain` and `Infrastructure` projects are added when a service needs them. |
| Endpoint | `GET /v1/hello` returns the configured greeting and the current UTC time. Reference only: it is in no contract.                                                                                                |
| Health   | `GET /health/live`, `GET /health/ready`                                                                                                                                                                        |
| Hosting  | `libs/hosting`: OpenTelemetry, health, Problem Details, validated options                                                                                                                                      |

## Configuration

| Key (environment variable)                    | Required | Description                                                                                                                                        |
| --------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sar:Hello:Greeting` (`Sar__Hello__Greeting`) | Yes      | Greeting text. Missing: startup fails with `Configuration 'Sar:Hello:Greeting' is invalid`. `appsettings.Development.json` sets it for local runs. |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                 | No       | OTLP endpoint (for example `http://localhost:4317`, the Aspire Dashboard of the Compose `infra` profile). Without it nothing is exported.          |
| `OTEL_EXPORTER_OTLP_PROTOCOL`                 | No       | `grpc` (default) or `http/protobuf`.                                                                                                               |

## Run

```bash
docker compose -f deploy/compose/compose.yaml --profile infra up -d
cd services/hello/src/Sar.Hello.Api
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317 ASPNETCORE_ENVIRONMENT=Development dotnet run
curl http://localhost:5000/v1/hello
```

Open the Aspire Dashboard at http://localhost:18888 to see the `hello` traces, logs, and metrics.

## Test and image

```bash
dotnet test services/hello/Sar.Hello.sln
docker build -f services/hello/Dockerfile -t sar-hello .   # context: repository root
docker run --rm -p 8080:8080 -e Sar__Hello__Greeting=hi sar-hello
```
