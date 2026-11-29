// End-to-end test of Sprint 6 (S6-11) on the stack of `docker compose --profile full up`: demo steps 2 to 11 (participation, teams, tasking, accountability,
// end search) through the edge gateway origin, with the log entries of every step checked (FR-902). The steps and their assertions are in tools/demo/src/sprint6-lib.mjs.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runSprint6 } from '../../../tools/demo/src/sprint6-lib.mjs';

describe('Sprint 6 demo flow', () => {
  it('runs demo steps 2 to 11 and logs every change', async () => {
    const { entries, tasks, teams } = await runSprint6((step, message) =>
      console.log(`  step ${step}: ${message}`),
    );
    const types = new Set(entries.map((e) => e.type));
    for (const type of [
      'participation-created',
      'participation-approved',
      'participation-rejected',
      'participation-removed',
      'participation-released',
      'participation-accounted-for',
      'participation-team-changed',
      'team-created',
      'team-leader-appointed',
      'team-leader-missing',
      'team-changed',
      'team-invitation-sent',
      'team-invitation-answered',
      'task-created',
      'task-assigned',
      'assignment-answered',
      'assignment-outcome-reported',
      'assignment-assignee-left',
      'task-closed',
      'task-suspended',
      'search-ended',
    ]) {
      assert.ok(types.has(type), `the log has an entry of type ${type}`);
    }

    assert.ok(tasks.every((t) => ['closed', 'suspended'].includes(t.state)));
    assert.ok(teams.some((t) => t.supervisionMode === 'c2'));
  });
});
