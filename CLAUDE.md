# CLAUDE.md

@AGENTS.md

The imported `AGENTS.md` holds every agent-neutral rule of this repository: project summary, documentation-is-the-spec, architecture in brief, rules 1–7, Definition of Done, conventions, workflow, and commands. Everything below is specific to Claude Code and adds to those rules; it never replaces them.

## Slash commands (skills)

- `/start-task <issue-number>` runs the "Starting and finishing a task" steps of `AGENTS.md`. See `.claude/skills/start-task/SKILL.md`.
- `/new-adr <title>` creates the next ADR from the template and updates the index. See `.claude/skills/new-adr/SKILL.md`.

## Subagents

- Use the `qa` subagent (`.claude/agents/qa.md`) for tests and the `reviewer` subagent (`.claude/agents/reviewer.md`) before opening the PR. Pass the issue number and the branch or PR.
- The `reviewer` also reviews PRs opened by other agents (sprint-02 §7) before the Product Owner merges.

## Hooks and permissions

- Formatting runs automatically after edits (`.claude/settings.json` hook `.claude/hooks/format.sh`: `dotnet format` for C#, Prettier for TS/JS/JSON/MD/YAML). Other agents run the formatters by hand (`AGENTS.md`, workflow step 7).
- `.claude/settings.json` pre-approves read-only and build/test commands and asks before force-pushes, pushes to `main`, branch deletion, hard resets, and `gh pr merge`. Do not widen it without the Product Owner's approval.
