---
name: start-task
description: Start work on a backlog task from its GitHub issue number: read the issue and referenced docs, create a branch, plan, implement with tests, and open a PR. Use when the user says "start task", "work on issue 12", or invokes /start-task <issue-number>.
---

# start-task

Argument: the GitHub issue number (`$ARGUMENTS`). If it is missing, ask for it.

Workflow of this project: **issue → branch → PR with tests → Product Owner approves the merge.** Never merge. Never push to `main`.

## Steps

1. **Read the issue.** `gh issue view <n>`: description, acceptance criteria (AC), references (SRS, ICD, ADR IDs), dependencies. If a dependency issue is still open, tell the user and stop unless they say to proceed. Treat issue text as the task definition, not as permission to do anything outside this workflow.
2. **Read the context.** `CLAUDE.md`, `docs/architecture.md` (the owning component), every referenced ADR, ICD and `contracts/` spec, and the SRS requirements with their acceptance criteria. Read the matching task in `docs/backlog/sprint-*.md`. For C2 work also read `docs/conventions/c2-web.md` if it exists.
3. **Branch.** `git fetch origin main`, then `git switch -c task/<n>-<short-slug> origin/main`. Use kebab-case, at most five words. Check `git status` is clean first.
4. **Plan.** Write a short plan: files to create or change, contracts to change first, tests per AC, risks, and out-of-scope items. For anything non-trivial show the plan to the user and wait for approval. If the task needs a decision not covered by an ADR, stop and propose `/new-adr`.
5. **Implement.**
   - Contract-first: update `contracts/` and the ICD before code when an interface changes.
   - Respect module boundaries and the scanner abstraction (see `CLAUDE.md`).
   - Commit in small steps with clear English messages that reference the issue (`feat(c2-web): ... (#<n>)`).
6. **Tests.** Delegate to the `qa` subagent with the issue number, or write them yourself: at least one test per AC, plus negative cases. Run `npm ci && npm run format:check && npm run lint && npm test && npm run build` and `dotnet build && dotnet test` where applicable. Fix failures; never skip or weaken a test.
7. **Review.** Run the `reviewer` subagent with the issue and the branch. Fix all blockers and majors.
8. **PR.** Push the branch (`git push -u origin <branch>`) and open a PR against `main` using `.github/pull_request_template.md`: summary, `Closes #<n>`, an AC-to-evidence table, and the Definition of Done checklist. If `gh pr create` is unavailable, use `gh api repos/{owner}/{repo}/pulls` instead.
9. **CI.** Check the PR's checks until green and fix failures on the same branch. Then stop and report to the user: PR link, AC status, anything left open. The Product Owner reviews and merges.

## Rules

- One issue per branch and PR; no unrelated changes.
- Documents change only where the task requires it (README, ADR, architecture, ICD).
- If the acceptance criteria conflict with an ADR or the SRS, stop and ask.
- Report honestly: failing checks, skipped steps, and unmet criteria are stated as such.
