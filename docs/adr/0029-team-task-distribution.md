# ADR-0029: The Team Leader distributes the team's task

- **Status:** Accepted by delegation (2026-12-26, docs/backlog/sprint-11.md section 2)
- **Date:** 2026-12-26
- **Related:** ADR-0024 (rule 12), FR-405, FR-406, FR-407, FR-411

## Context

ADR-0024 rule 12 puts every non-terminal member of a team on the team's accepted task "until Team Leader distribution exists". FR-405 asks for the Team Leader to assign members of the team to that task, and to change it at any time.

## Decision

1. The default does not change: when a team accepts a task, every non-terminal member works on it, including members who join later.
2. The Team Leader may leave a member off the accepted assignment and put them back, one member at a time, so that a member the leader has not seen yet is never affected. The leader always works on the task, including a leader appointed after being left off.
3. `operations` (Tasking) stores the members left off, per assignment. A member on the task carries its `taskId` (and so their coverage is attributed to it, ADR-0024 rule 17); a member left off carries none, is not told about the task, and does not see it in the field view. The stored choice stays with the assignment when a member leaves the team and returns.
4. When, after a change to the team, no current member is on the task (the last one ended or moved), the stored choice is cleared and the remaining members work on it again, and are told. FR-411 returns the task to the queue only when nobody of the team remains.
5. A change by the leader increments the task version, so it is rejected as stale when the task changed meanwhile.
6. When an individual assignment of a member ends, the member takes the team's accepted task again unless left off.

## Consequences

- Rule 12 of ADR-0024 is replaced for teams by rules 1 to 4 above.
- The C2 shows who works on the task through `taskId` of the participants; it has no command to distribute.
- Sub-tasks are not provided (FR-405 AC 3).
