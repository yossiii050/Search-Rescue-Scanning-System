---
name: new-adr
description: Create the next Architecture Decision Record from the template and update the ADR index. Use when a decision needs recording, when a deferred decision (DD-n) is being resolved, or when the user invokes /new-adr <title>.
---

# new-adr

Argument: the decision title (`$ARGUMENTS`). If missing, ask for it and for the context.

ADR rules (see `docs/adr/README.md`): one file per decision, `NNNN-title.md`; numbers are never reused; a changed decision gets a **new** ADR that supersedes the old one.

## Steps

1. **Next number.** List `docs/adr/[0-9]*.md`; take the highest number plus one, zero-padded to four digits.
2. **File name.** `docs/adr/NNNN-<kebab-case-title>.md` (ASCII, no spaces).
3. **Create from the template** `docs/adr/template.md`. Fill: title, Status `**Proposed**`, today's date, Decider (Yossi, Product Owner), Related (SRS IDs, ADRs, DD-n, vision items), Context (facts and constraints with references), Options (at least two, with pros and cons), Decision (leave for the Product Owner unless they decided), Consequences.
   - Read neighboring ADRs and `docs/architecture.md` §14 first so the content is consistent and the related IDs are real.
4. **Update the index** in `docs/adr/README.md`: add a row to the table (`| [NNNN](file) | Title | Proposed | date |`). If the ADR resolves a deferred decision, update `docs/architecture.md` §14 (and the summary in the README). Move the status to Accepted only after the Product Owner approves.
5. **Superseding.** If this ADR replaces another: set `Supersedes: ADR-XXXX` in the new file, change the old ADR's status line to `Superseded by ADR-NNNN` (no other edits to it), and mark both in the index.
6. **Report** the file path and the open questions for the Product Owner. Do not mark an ADR Accepted on your own.
7. Contract-affecting or boundary-affecting decisions also need follow-up issues; list them.
