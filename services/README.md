# services

Backend .NET 10 services (ADR-0001, ADR-0002): `telemetry`, `operations`, `coverage`, `realtime-gateway`, `identity`, `subject-vault`. Each service gets its own folder with a solution, `Dockerfile`, tests, and `README.md`, and owns its database (ADR-0006). Services are added in the sprint that introduces them.
