# Signed Scope Guardrails — no regression on what the client signed

In Spanish: [signed-scope-guardrails.md](signed-scope-guardrails.md).

> A harness mechanism to guarantee that **what the client signed is the delivery floor**. Stories that cover signed ACs
> cannot move to other sprints without written approval.

## The problem we solve

**Why:** an **internal** technical Change Request can move a story that covers a signed AC to a later sprint, or create
it directly in another sprint, without telling the client or getting their written approval. That breaks the scope
change process of the signed proposal. And nothing detects it: the error lives in the filesystem until someone compares
the plan against the proposal by hand.

**Cost if it is not detected**: the client finds out at the sprint demo that signed commitments are missing → a
possible contractual claim + loss of trust.

## The guardrail system (4 mechanisms)

### (1) Frontmatter `signed_for_sprint` + `signed_ac_ref` (declarative single source of truth)

Each story that covers a signed AC **MUST** declare in its frontmatter:

```yaml
---
epic: 2
story: "2.8"
title: "Recepción Solicitud urgente desde ERP (pedido category=VELOZ)"
status: ready-for-dev
sprint: 2                          # current assigned sprint
signed_for_sprint: 2               # sprint signed by the client (verbatim quote below)
signed_ac_ref: "Sprint 2 entregable + AC §18 #15"  # exact quote from the signed PDF
priority: "P0"
approach: "[CREATE]"
depends_on: ["2.5", "1.1"]
---
```

**Rules**:
- `signed_for_sprint` **must match** `sprint` unless there is a `change_request_ref` pointing to an approved CR.
- `signed_ac_ref` must quote the signed AC verbatim (with the PDF's section/AC number) — this makes the cross-check with
  the proposal easier.
- Stories that do NOT cover signed ACs (e.g. test coverage fill-in stories, internal story splits like 2.5.1) **do NOT
  need** these fields. If they have them, they must be empty or `signed_for_sprint: null`.

### (2) Mandatory CR registry (`specs/planning-artifacts/change-requests/`)

Any sprint shift that affects a story with `signed_for_sprint != null` **requires** a documented CR:

```
specs/planning-artifacts/change-requests/
├── README.md                              # explains the format
├── cr-template.md                         # template for new CRs
├── cr-001-postponed-1-10.md               # retroactive examples
├── cr-002-eliminated-5-2.md
└── cr-003-ejemplo.md                      # a rejected CR (the format below)
```

**CR format** (`cr-NNN-slug.md`):

```yaml
---
cr_id: CR-003
date_proposed: 2026-05-07
date_decided: 2026-05-13
status: rejected  # one of: proposed | approved | rejected | superseded
affected_stories: ["2.8", "2.9"]
proposed_by: internal-team
decision_evidence: null  # email/signature/screenshot. null if rejected/superseded.
supersedes: null
superseded_by: null
---

## CR-003 — Postpone 2.8 + 2.9 from Sprint 2 to Sprint 3

### Original proposal
Move the two affected stories (urgent intake + Updates 200/409) from Sprint 2 to Sprint 3
claiming "Sprint 2 overloaded with 2.5 + 2.8, both integration".

### Technical justification
[detail of the overload estimated by Mary]

### Client decision
**REJECTED** (2026-05-13) — the proposal was NEVER presented to the client at the
time. Detected by a manual comparison against the signed proposal (post-hoc).

### Action taken
2.8 + 2.9 returned to the signed Sprint 2. Frontmatter updated with
`signed_for_sprint: 2`. Adversarial finding BL-S2-21 / BASE-R1 resolved.
```

**Without this file**: the validator blocks the pipeline.

### (3) Validator `tycon-story-validator` — rule VAL-C7

It extends the `tycon-story-validator` advisor with the following rule:

> **VAL-C7** (CRITICAL): Signed scope mismatch — the current `sprint` differs from `signed_for_sprint` without a
> `change_request_ref` pointing to an approved CR.

Three valid ways to resolve VAL-C7:
1. Revert `sprint` to `signed_for_sprint` (the story goes back to the signed sprint).
2. Create `change-requests/cr-NNN-*.md` with `status: approved` + `decision_evidence` (email/signature) AND add
   `change_request_ref: CR-NNN` to the frontmatter.
3. If the divergence is legitimate and does not need a CR (e.g. a story-internal split), add
   `signed_scope_notes: "reason"` to the frontmatter — the validator accepts it but **emits a WARNING** for
   auditability.

**VAL-W8** (WARNING): The story covers a signed AC but does not declare `signed_for_sprint` — backfill recommended.

### (4) Periodic audit `tycon-signed-scope-audit`

An invocable skill that cross-checks the current plan against the signed proposal:

```bash
/tycon-signed-scope-audit [--proposal PATH] [--plan PATH]
```

- Default proposal: the signed PDF in `specs/planning-artifacts/comercial/` (for example `propuesta-firmada.pdf`)
- Default plan: the sprint plan published in `specs/demos/` (for example `plan-de-sprints.pdf`) +
  `specs/planning-artifacts/sprint-plan.md`
- It reports divergences as a table: story | planned sprint | signed sprint | type (added | moved | removed) | has a
  CR? | severity

Recommended runs:
- Before each commercial demo (pre-demo sanity check)
- After each change to sprint-plan.md (optional CI hook)
- At the monthly sprint kick-off

## Anti-patterns (what the system does NOT allow)

- ❌ Moving signed stories to later sprints WITHOUT a written approved CR.
- ❌ Creating NEW stories that cover signed ACs and assigning them to sprints other than the signed one.
- ❌ Documenting a CR in sprint-plan.md as a markdown note without a formal entry in `change-requests/`.
- ❌ "Adversarial finding XYZ" detected and then ignored — every scope drift finding is CRITICAL and blocks the
  pipeline.
- ❌ Leaving `signed_for_sprint` empty in stories of signed ACs "to fix it later".

## Valid cases without a CR

- **Internal** story splits that do not change the client's scope (e.g. 2.5 → 2.5 + 2.5.1 followup tests). The followup
  inherits the parent's `signed_for_sprint`.
- Test coverage / refactor stories that were not in the signed V1 — they do not need `signed_for_sprint` (an absent
  field is OK).
- Bug fixes to functionality already delivered (§16 of the proposal: "Correcciones de bugs en funcionalidad ya
  entregada" —bug fixes to functionality already delivered— is not a scope change).
- Minor configuration adjustments (§16 of the proposal: texts, colors, field order).

## How to apply it to an existing project

1. **Backfill the frontmatter**: find every story that covers signed ACs and add `signed_for_sprint` +
   `signed_ac_ref`. Prioritize the ones in the current sprint + the next 2 sprints.
2. **Create the `change-requests/` folder** with README + template + retroactive entries for every documentable
   historical shift.
3. **Turn on VAL-C7 in the pipeline** — it runs automatically in `tycon-pipeline` step 1.
4. **Run an initial audit** — `/tycon-signed-scope-audit` to detect retroactive divergences.
5. **Create retroactive CRs** for legitimate divergences or revert the non-legitimate ones.

## References

- Advisor rules catalog: `~/.claude/tycon-harness/guides/advisor-rules-catalog.md` (VAL-C7, VAL-W8).
- Story format: `~/.claude/tycon-harness/story-format.md` (frontmatter section).
