# Alerts scenario (S7-02)

`alerts.fixture.json` is the recorded feed of the Sprint 7 alerts demo (ICD-002 section 6, `MockFixture`). Regenerate it with:

```bash
node tools/fixture-gen/scripts/sar-fixture-gen.mjs --scenario alerts --out tools/fixture-gen/samples/alerts.fixture.json
```

It is deterministic and validated by `npm test -w @sar/fixture-gen` and by the C2 `MockFeed` test. The same random-walk positions as the Sprint 1 fixture run underneath (4 participants, 2 minutes).

## Snapshot

- Participants: `Sim-01` is the Incident Commander (`appointments = ["incident-commander"]`); `Sim-02` leads team Alpha with `Sim-03` and `Sim-04`.
- One acknowledged open SOS (`Sim-03`), two open Warnings (`battery-critical`, `low-battery-at-join`), one Info alert resolved within the last 10 minutes, one earlier broadcast, `incident.openedAt`.

## Live messages and demo steps

| Offset (ms) | Message                     | Demo step covered                    |
| ----------- | --------------------------- | ------------------------------------ |
| 2400        | `alert.upserted.v1`         | 1. Critical finding, second of three |
| 6100        | `alerts.summary-changed.v1` | 2. Hint after the acknowledgement    |
| 16000       | `alert.upserted.v1`         | 5. Critical finding marked handled   |
| 18000       | `alert.upserted.v1`         | 6. Warning: lost contact raised      |
| 32000       | `broadcast.upserted.v1`     | 9. Two recipients delivered          |
| 40000       | `broadcast.upserted.v1`     | 9. All recipients acknowledged       |

Operations messages carry contiguous `seq` after the snapshot's `asOfSeq`; `alerts.summary-changed.v1` is on the `control` stream and has no `seq`.
