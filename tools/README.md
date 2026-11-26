# tools

Developer tooling, for example `fixture-gen` (S1-06). This folder is not in the ADR-0012 §1 list; it was added because Sprint 1 task S1-06 places the fixture generator here. Tools are npm workspaces (`tools/*`).

- [`fixture-gen`](./fixture-gen/README.md) (`@sar/fixture-gen`, CLI `sar-fixture-gen`): deterministic Sprint 1 `MockFixture` generator (ICD-002, S1-06).
- [`demo`](./demo/README.md) (`@sar/demo`, CLI `sar-demo`): demo script and end-to-end smoke test of the Sprint 2 stack (S2-20).
