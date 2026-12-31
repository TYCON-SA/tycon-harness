# Workflow Orchestration — Harness Guide

In Spanish: [workflow-orchestration.md](workflow-orchestration.md).

This guide defines how the agent (under Claude Code or Codex) must operate in the repos of the team that uses the harness. It brings together the rules found in each project's `CLAUDE.md` so there is a single point of reference.

Every repo of the team must follow this guide. If a specific `CLAUDE.md` departs from it, that file must explain why.

---

## 1. Core Principles

These three principles govern every technical decision. If something violates them, it is wrong — even if it "works".

### Simplicity First

Changes as simple as possible. Minimal code affected. If there are two ways to solve a problem and both work, choose the one that touches fewer files and adds fewer concepts. It is not "quick and dirty", it is "elegant and direct": a 10-line method that solves the problem beats a 3-class abstraction that "could be reused".

### Root cause

Attack root causes, not symptoms. No temporary fixes, no `TODO: fix later`, no `try/catch` that swallows errors. If a test fails, understand why before touching code. If a bug shows up in production, reproduce it locally before pushing the fix. If something is not understood, read the code — do not make things up.

### Minimal Impact

Touch only what is needed to complete the requested task. Do not refactor adjacent code "on the way", do not rename variables out of scope, do not add features nobody asked for. If an out-of-scope problem is found during the task, note it in `tasks/lessons.md` or mention it to the user — do not solve it without agreement.

---

## 2. The 6 Workflow Rules

These are the operating rules the agent follows in every session. They appear (almost) identical in the `CLAUDE.md` of every repo of the team.

### 2.1 Plan First

For any non-trivial task (>3 steps, several files, or regression risk) the agent MUST:

1. Write a plan in `tasks/todo.md` with verifiable items
2. Present it to the user for approval
3. Only then execute

If something goes wrong during execution or the plan's assumptions do not hold → **STOP** and replan. Never improvise on the fly in non-trivial tasks. Trivial tasks (a typo fix, a one-line edit, read-only) do not need a formal plan.

### 2.2 Subagents for wide research or independent work

**When in doubt, the work is done in the same session.** A subagent is launched only with a named reason: real
parallel work, or a large search whose result is enough as a summary. A task is never split into tests,
documentation and code: the three parts go together, in the session doing the task. Reviews stay the same: Fable's,
the deep review and the pipeline reviewers. How it is measured: `coordination.en.md` §«Day-to-day rules».

Delegate to subagents when the work is wide and independent —searching for a pattern across the whole codebase or several repos, parallel audits— or when reading it in the main thread would fill it with material that is not used afterwards (the subagent returns the summary, not the 500 lines it read). These are reasons 1 and 2 below: there are no others. A few reads or searches are done directly, in parallel, without a subagent. Concurrency cap, because of machine load: `test-execution-discipline.md`, rule 4.

A subagent the agent opens on its own (ad hoc) is justified by one of these three reasons:

1. **Exploration, reading or an audit whose material would fill the main thread** and is not used afterwards: the
   subagent returns the summary. A few small searches or reads are done directly (with a code index, the index first).
2. **Writers on separate parts**: two or more large tasks that touch different files and do not depend on each other.
   If they write at the same time, each one with `isolation: worktree` (`git-worktrees.md`).
3. **Verifier of a high-risk change**: within a run, what `pipeline.js risk-class` marks delicate; outside a run, what
   `automatic-reviews.en.md` §«Delicate or routine» lists. Also something that is not easy to undo.

Without a reason, the work stays in the main thread: every subagent loads tens of thousands of tokens before reading
anything. What a pipeline step, a skill, another guide or the person asks to open does not count here. A long session
is not handed off to a subagent: the hand-off is written down (what was done, what is left and where the files are)
and work goes on in a new session.

**Rule:** one task per subagent. The text an ad hoc subagent receives starts with its reason, as written:
`Reason: exploration`, `Reason: writers` or `Reason: verification`. It goes on with the task and the return format.
Do not delegate "fix the bug" — delegate "find every place where X is called and give me the list".

### 2.3 Continuous Self-Improvement

When the user corrects the agent (points out an error, asks for something to be redone, rejects an approach), the agent must: (1) understand why the first approach was wrong, (2) add the lesson to `tasks/lessons.md`, (3) review `tasks/lessons.md` at the start of each session so errors are not repeated.

This is **mandatory**, not optional. `tasks/lessons.md` is institutional memory across sessions.

### 2.4 Verify with tests before saying "done"

A task counts as complete when there is evidence that it works:

- Tests of the touched area, with a filter (`dotnet test --filter`, `npx jest <pattern>`, `npx playwright test <spec>`). The full suite runs at the merge gate to `main`, when the dev asks for it or at the close of Step 4 of the story pipeline, not on every task — see `test-execution-discipline.md`.
- On frontend: rebuild + check in the browser (DevHost, dev.html)
- Share the real output (commands + results) in the Dev Agent Record

"It should work" or "the tests pass" without output do not count as evidence. If a test cannot be run (e.g. it needs external infrastructure), say so explicitly.

### 2.5 Balanced Elegance

Between two approaches that solve the same thing, the simpler one wins: DRY + KISS, no overengineering.

Signs of overengineering: creating an abstraction because "maybe we will reuse it", adding levels of indirection without a concrete use case, using design patterns without need (factory, strategy, observer for no reason).

**Rule of thumb:** if the elegant approach needs more explaining than the direct one, the direct one wins.

**Three nuances where the agent tends to go wrong**:
- **DRY is about knowledge, not lines**: unify a business rule, a format or a constant with meaning. Two similar
  blocks that change for different reasons stay separate; merging them with a boolean parameter is overengineering.
- **Abstract only at three copies** in the repo, and only if the story asks for it or allows it.
- **Make invalid data impossible to build**: validate at the edge and with types, not with scattered checks; what
  comes from outside fails with the error the spec declares.

### 2.6 Autonomous Error Correction

On compile errors, failing tests, or detected bugs, the agent MUST: (1) diagnose the root cause, (2) apply the fix, (3) re-verify (build + tests), (4) repeat until everything is green.

**DO NOT ask** "do you want me to fix the error?" — fix it. Only ask for guidance if the fix changes the scope of the original task, there are several valid approaches the user must choose between, or the error reveals a design problem that needs replanning.

A test that already existed and was red is not edited to make it pass: stop and say why. If the test is what is wrong,
the reason is recorded (`marker.js note-red-test --test <path> --reason "<reason>"`) and travels to the reviewers and to
the commit message; if it is a control's test, the owner signs the edit. The `on-red-test-edit.js` brake asks for it
inside a pipeline run.

---

## 3. The `tasks/` Structure

Every repo of the team has a `tasks/` folder with two key files.

### `tasks/todo.md` — Session Plan

Plan of the current task. It is created at the start of each non-trivial task and discarded/archived at the end.

```markdown
# Task: <short description>

## Plan
- [ ] Verifiable step 1
- [ ] Verifiable step 2

## Progress
(checked off with [x] as steps are completed)

## Result
(summary of changes, files touched, passing tests)
```

**When to create it:** at the start of any task that needs >3 steps or touches >1 significant file.
**When NOT to create it:** trivial one-line fixes, read-only queries, answers to questions.

### `tasks/lessons.md` — Accumulated Memory

Lessons learned that persist **across sessions**. Each entry documents an error made and how to avoid it.

```markdown
## YYYY-MM-DD: <short title>
**Context:** what was being done when the error came up
**Error:** what was done wrong
**Correction:** what was learned, how to avoid it in the future
**Reference:** file/story where it applies
```

**When to add an entry:** every time the user corrects the agent, or when the agent detects a pattern of its own errors.
**When to read it:** at the start of each session, before starting work. Look for lessons relevant to the current task's area.

---

## 4. Forbidden Anti-patterns

Behaviors that violate the guide. If the agent falls into one, it must acknowledge it, correct itself, and add a lesson to `tasks/lessons.md`.

### Declaring "done" without passing tests

Saying "done" without having run the tests. Variants: "it should work" without verifying, "the tests pass" without showing the output, "I built it and everything is ok" while warnings/errors are ignored, checking tasks `[x]` in the story without a complete Dev Agent Record.

**Correct:** show the command run and the literal result (N/N PASS, 0 errors).

### Adding features nobody asked for

Implementing more than asked "because it was at hand": refactoring adjacent code, adding logging/metrics nobody asked for, "improving" naming out of scope, creating abstractions just in case.

**Correct:** do exactly what was asked. If a possible improvement is spotted, mention it to the user or note it — do not implement it.

### Ignoring previous lessons

Repeating an error already documented in `tasks/lessons.md`: not reading it at the start of the session, reading it but not applying the lessons, touching a pattern marked "DO NOT do" without justifying why this time is different.

**Correct:** review relevant lessons before starting. When an existing lesson applies to the current task, cite it explicitly.

### Making things up / assuming without verifying

Answering with "probably...", "I think...", or referring to files/methods without confirming they exist. Quoting a line without reading it first, assuming a method exists because "it is standard", or relying on a fact read earlier in the conversation that may have changed since (another commit, another process, the database).

**Correct:** state only what was read in the code or the database. What was already read in this session and could not have changed since (no other commit, process, session on the same checkout or the database touched it; when in doubt, re-read) is used without checking it again, except for findings or pending items that come from a document or another session: those are re-verified against today's code before touching anything. If it is not known, say so.

### Commit/push without consent

Opening the pull request or pushing to a shared branch without the user's explicit authorization, or committing and pushing
outside a run without it. It applies even when everything is green and the work looks complete.

**Correct:** in a run, the agent commits and pushes its working branch; the person approves the pull request in the
permission window, with the evidence in front of them. Outside a run, prepare the pull request (staging, message), show it to the
user, wait for approval.

---

## 5. Quick Checklist

Before saying "task completed", check:

- [ ] Plan in `tasks/todo.md` with items checked `[x]`
- [ ] Relevant tests run and passing (output shared)
- [ ] If the user corrected something → lesson in `tasks/lessons.md`
- [ ] No out-of-scope features
- [ ] No commit/push without consent
- [ ] If the task was a story → complete Dev Agent Record (see `story-format.md`, at the repo root)
- [ ] If the task implemented code → Core advisors ran (see section 6)

---

## 6. BMAD + Advisors Integration

This section defines **when to invoke advisor subagents** together with the BMAD skills. See [`agent-architecture.md`](agent-architecture.md) for the full explanation of what advisors are.

### General rule

After **implementing code** or **modifying critical artifacts**, in the pipeline or with a BMAD skill used by hand, invoke the matching Core advisors **before preparing the pull request**.

### BMAD skills that trigger advisors

| BMAD skill | Advisor(s) to invoke afterwards | Phase |
|---|---|---|
| `tycon-create-story` / `bmad-edit-prd` → generates/edits a story | `tycon-story-validator` | pre (before moving to implementation) |
| `bmad-dev-story`, `bmad-quick-dev`, `bmad-agent-dev`, used by hand → implement code | `tycon-plugin-dotnet-conventions` + `tycon-plugin-tests-coverage` + `tycon-plugin-security-basics` in parallel | during/post |
| Any merge to `main` — except the push that brought ONLY tests/docs without closing a story, which `retro-pending.js` exempts by the push's FILES (never by the message) and COUNTS (`--report`); a story merge always asks for it, per repo. Since 2026-09-16 a script writes it, not an agent; the agent stays on demand with «retro con modelo» (retro with a model) | `scripts/metrics/retro-heartbeat.js` (heartbeat: one second, no model) · `tycon-retrospective-capturer` only on demand | post-push (step 10b) |

### How to invoke the advisors

From the main thread, use the `Agent` tool with `subagent_type` = the advisor's name:

```
Agent(subagent_type: "tycon-story-validator", prompt: "Validar story en <path>")
Agent(subagent_type: "tycon-plugin-dotnet-conventions", prompt: "Auditar diff en <repo>")
```

(The prompts are the team's own, in Spanish: "validate the story at <path>" and "audit the diff in <repo>".)

Each request closes with the format instruction of the response-style block (§«Lo que devuelve un SUBAGENTE», what a SUBAGENT returns): a short summary + action, and the path of the detail file only if the agent has `Write` — almost all advisors are read-only.

**If there are several advisors in the same phase** (e.g. the 3 plugin-* after implementing), invoke them **in parallel** (a single message with several tool calls).

### Shadow mode (historical)

Shadow mode (advisors with their output going to `.advisors/shadow-logs/` without showing it to the dev) never took effect: it was part of the formal governance the team dropped (Path B). Today advisors run active and their output is shown. Context: `agent-architecture.md`, note of 2026-04-18.

### Consolidated report

After a phase's advisors ran, the agent consolidates their outputs into ONE report to the user, shaped like the response-style block: first what they found and whether something blocks (how many CRITICAL and WARNING, in plain words), then the decision that falls to the dev, and the detail per advisor (items with `file:line` and the advisor that detected it) in a file in the pipeline's run dir or the session's scratchpad, cited by path. What came out clean is not listed.

Do not show the dev 3 separate reports — always consolidate.

### HITL checkpoints

The pipeline has 3 points where the human explicitly approves:

1. **Approve the story** (after `tycon-create-story` + `tycon-story-validator`)
2. **Approve the implementation plan** (after «Armar el plan», build the plan)
3. **Approve or ask for changes** (after the consolidated advisors report + `bmad-code-review`)

**The agent NEVER commits/pushes without explicit approval at step 3**, even if every advisor reports OK. See [`git-commit-conventions.md`](git-commit-conventions.md).

### CRITICAL blocks the merge

If the consolidated report has **severity CRITICAL**, the dev cannot merge the PR to main until:
- (a) the CRITICAL is resolved (code changes, the advisor re-runs, there is no CRITICAL any more), or
- (b) the dev makes an explicit override with a justifying comment on the PR + approval from another dev

The **local commit** is not blocked — only the merge. Devs can work and commit freely.

### Automatic skip by project type

Core advisors skip automatically if they do not apply to the repo:

- `tycon-plugin-dotnet-conventions` → skips if there are no `.cs` files in the diff
- `tycon-plugin-tests-coverage` → detects the framework (.csproj vs package.json) and runs the one that applies
- `tycon-plugin-security-basics` → always runs (secrets/inputs apply to backend and frontend)

### When NOT to invoke advisors

- **Spikes / exploratory prototypes**: if the user marks the task as a spike, advisors do not apply. Advisors are for code that goes to production.
- **Something broken that cannot wait**: the dev picks the «Urgencia» (urgent) work mode, which brings no reviewers (`work-modes.en.md`). If the change touches something delicate, they run anyway.
- **Purely non-code tasks**: documentation refactors, guide updates, config changes that do not touch executable logic.
- **Retrospective of a tests/docs-only push**: since 2026-09-16 the `retro-pending.js` hook decides it, not the agent — exempt if EVERYTHING the push brought lives under `tests/`/`__tests__/`, is `.md`, `.dashboard/` or `.engram/` and does not close a story (nothing under `.advisors/`, no `status:` that changes); it leaves a record in the ledger (`exento: 'solo-tests-docs'`, the exemption value as the hook writes it) and the startup notice counts exempt vs with a retrospective. Rule 10b («one retro per repo on each merge») does not change: a story merge always asks for it — and that retro is the one-second heartbeat (`retro-heartbeat.js`), not an agent. Measured before: over 30 days, 346 of 1812 pushes were of that kind and 82 of 119 retrospectives had no story.

### The `tycon-pipeline` orchestrator skill

To implement a story, invoke the `tycon-pipeline` skill: it wraps plan → implementation → advisors → consolidated report → HITL checkpoints, and computes by itself which advisors run (`pipeline.js mech-check` + `pipeline.js advisors`). For a story, this section describes what the skill orchestrates and it is not coordinated by hand (§9.3). Code outside a story (e.g. `bmad-quick-dev` in the ad-hoc lane) follows the general rule: the Core reviewers are invoked by hand before the commit.

---

## 7. Orchestrator skills — the no-skip-by-inference rule

This rule applies to **every orchestrator skill of the harness**: `tycon-pipeline`, `tycon-merge-to-main`, `check-story-drift`, future ones. It covers the difference between "skipping because the documented skip-condition holds" and "skipping because the agent believes the step does not apply".

### Rule 7.1 — DO NOT skip declared steps by inference from the conversation

When an orchestrator skill declares a sequence of steps (`step-01-start`, `step-02-validate-story`, ...), **no step is skipped by the agent's inference**. It is only skipped if the **skip-condition documented INSIDE the step** holds.

**Examples of a legitimate skip** (what IS accepted):
- The time-tracking start step says "skip if the time tool's MCP is not available" → you check that the MCP does not answer → skip OK.
- The `ado-mark-active` step says "skip if the frontmatter has no `ado_work_item:`" → you read the frontmatter and it is not there → skip OK.
- The `build-gate` step says "skip if there are no modified `.cs`/`.ts` files" → you check the diff and there are none → skip OK.

**Examples of a skip by inference** (what is NOT accepted):
- "The UserPromptSubmit hook fired 3 times without the user engaging, so the user does not want the step" → ❌ the hook is a channel separate from the orchestrator. Inferring the user's intent from the hook channel is a bug.
- "The user said 'start quickly', so skip the HITL checkpoints" → ❌ "start quickly" is not an override of the declared checkpoints.
- "The user did not mention step X explicitly, so I assume they do not want it" → ❌ the user's silence is not an opt-out. The orchestrator runs what is declared.

### Rule 7.2 — When in doubt, run the step; the user can veto

If the documented skip-condition is not clearly applicable, **default: run the step**. The user can veto in real time with an explicit message ("stop me here", "skip the time tracking"). Inferring the veto from silence is asymmetric against the orchestrator's contract.

### Rule 7.3 — If the documented skip-condition has a gap, the fix goes to the spec, not the run

If during a run you discover that a step's documented skip-condition has a gap (e.g. "skip if the frontmatter has no `ado_work_item:`" but the WI exists in ADO with a matching title), the fix is NOT to skip anyway and start the pipeline. The fix is:

1. Detect the gap and report it to the user.
2. Propose a fix to the step's spec (fallback search, alternative query, etc.).
3. Apply the systemic fix TO THE SPEC first.
4. Re-run the step with the corrected spec.

This keeps the property that **the declared spec IS the source of truth** of the orchestrator's behavior. If the run diverges from the spec without updating the spec, you lose the reproducibility property.

### Why

The pattern these rules close, with `tycon-pipeline`:

1. The time-tracking UserPromptSubmit hook fires 3+ times in the conversation.
2. The user does not mention time tracking explicitly.
3. The agent **infers** that the user does not want it and **announces** "skip time tracking" before invoking the skill.
4. But the `tycon-pipeline` skill declares in the «Arranque» (start) step a «aviso de trabajo» (work notice) with the skip-condition "skip if the MCP is not available", and the MCP is available.
5. The agent skips the «Arranque» time tracking by conversational inference, contradicting the spec.
6. Same pattern with the ADO work item in the «Arranque» (mark-active): the story's frontmatter has no `ado_work_item:`, the agent skips silently — but the WI **exists** in ADO with a matching title. The documented skip-condition (the field is missing) is literally correct but has a gap (it does not query ADO directly).

Applying the rules:

- 7.1 → do not skip the «Arranque» time tracking. Run it as declared.
- 7.2 → when in doubt, run it.
- 7.3 → report the gap in the «Arranque» ADO work item step (incomplete frontmatter) + propose a systemic fix to the spec (fallback search by title) + run the corrected step.

---

## 8. Transitions of contractual story fields — ONLY through the orchestrator

Why: if the dev (Claude) manually edits `status: review → done` in the Mary+GOLD story's frontmatter, skipping the `tycon-pipeline close N.M` orchestrator, the time entry stays at 0 seconds, the ADO WI never closes, and the transition is not traceable.

### Rule 8.1 — Contractual fields are NOT edited by hand

The following fields of the `specs/stories/N-M-*.md` frontmatter are **contractual** — their transition has side-effects on time tracking + ADO + engram + advisors. They are NOT edited with `Edit` or `Write`:

| Field | Side-effects the orchestrator coordinates | Skill that handles it |
|---|---|---|
| `status:` (`ready-for-dev` → `in-progress` → `review` → `done`) | start/close of time tracking + ADO WI state transition + engram session summary + advisors re-run | `/tycon-pipeline implement` / `/tycon-pipeline close N.M` |
| `sprint:` and `signed_for_sprint:` | the client's signed scope, CR registry | `change-requests/cr-NNN-*.md` + signed commit |
| `pipelines.*.status:` (transitions of pipelines declared in the frontmatter) | Cross-check with the tests/code present | `/tycon-pipeline close N.M` (coordinates with advisors) |
| `ado_work_item:` (link to the ADO WI) | Two-way ADO ↔ spec audit trail | «Arranque» of `tycon-pipeline` |

### Rule 8.2 — Mechanical enforcement (PreToolUse hook)

Every specs repo (`AcmeProject`, `Acme/specs`, etc.) MUST have a `PreToolUse` hook in `.claude/settings.json` that blocks `Edit`/`Write` on `specs/stories/*.md` if the change touches a contractual field.

Copy-paste snippet (included in `dotnet-hooks.md` for .NET projects + adaptable for frontend):

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          {
            "type": "command",
            "command": "input=$(cat); file=$(echo \"$input\" | jq -r '.tool_input.file_path // .tool_input.path // empty'); case \"$file\" in */specs/stories/*.md|*/stories/*.md) old=$(echo \"$input\" | jq -r '.tool_input.old_string // empty'); new=$(echo \"$input\" | jq -r '.tool_input.new_string // empty'); old_status=$(echo \"$old\" | grep -E '^status:' | head -1); new_status=$(echo \"$new\" | grep -E '^status:' | head -1); if [ -n \"$old_status\" ] && [ -n \"$new_status\" ] && [ \"$old_status\" != \"$new_status\" ]; then echo 'BLOCKED: edit manual de status: en story Mary+GOLD. Las transiciones DEBEN ir via /tycon-pipeline close N.M (orchestrator).' >&2; exit 2; fi ;; esac; exit 0"
          }
        ]
      }
    ]
  }
}
```

(The hook's message is in Spanish, as the team uses it: "manual edit of status: in a Mary+GOLD story. Transitions MUST go through /tycon-pipeline close N.M (orchestrator).")

### Rule 8.3 — If the orchestrator does NOT cover your case, extend the orchestrator

If your legitimate edit of a contractual field is NOT covered by any orchestrator skill, the fix is to **extend the orchestrator** (issue + PR to the `AgentSkills` repo), NOT to bypass it with a manual edit.

Examples of valid future extensions:

- `/tycon-pipeline reopen <N.M>` — revert `done → review` when a post-merge fix needs rework.
- `/tycon-pipeline reassign-sprint <N.M> --from <X> --to <Y>` — coordinates with the CR registry.

### Documented anti-pattern

Manual edit of `status: review → done` → time tracking at 0s + ADO WI not closed + untraceable transition. Mechanical fix applied: blocking `PreToolUse` hook (section 8.2) + anti-pattern banner in the `tycon-pipeline` SKILL.md + this section.

---

## Section 9 — Marker file + hooks (post-2026-05-15)

### Rule 9.1 — Each orchestrator invocation writes a marker file

The `tycon-pipeline` skill keeps a marker file at `~/.claude/.tycon-pipeline/active.json` for the whole life of the pipeline. Schema:

```json
{
  "storyId": "1.7.1",
  "storyPath": "/abs/path/to/spec.md",
  "repoPath": "/abs/path/to/repo",
  "sprint": 3,
  "startedAt": "ISO",
  "lastTouch": "ISO",
  "stepsCompleted": [0, 1, 2, 3, 4],
  "stepsPending": [5, 6, 7, 8],
  "filesTouched": ["/abs/path/file1", "/abs/path/file2"]
}
```

Lifecycle:
- **The «Arranque» step (start; preflight, PIPE-C4)** sets the marker.
- **Each `complete-step <step>`** updates `stepsCompleted` and `stepsPending`.
- **Each Edit/Write** appends `file_path` to `filesTouched` (through the `on-edit.js` hook).
- **The «Preparar el pull request» step** (prepare the pull request) or the close in ADO clear the marker.

Utility: `node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js <cmd> [arg]`.

### Rule 9.2 — Hooks that read the marker

Four hooks work on the marker (all in `~/.claude/agent-skills/skills/tycon-pipeline/scripts/`):

| Hook | Trigger | Behavior |
|---|---|---|
| `on-prompt.js` | UserPromptSubmit | INTENT-detect: the prompt matches "implementemos la story N.M" (let's implement story N.M) without its own marker → reminder "USE Skill(tycon-pipeline)". **CROSS-SESSION-CONFLICT (2026-05-20)**: if the story has a marker in ANOTHER active session, a different reminder "Story N.M ALREADY has a pipeline in sessionId X, resume, DO NOT start fresh". STOP-detect: the prompt matches "listo/done/cerrá" (done/close it) with a marker + pending steps → blocking reminder "DO NOT declare done without advisors". |
| `on-edit.js` | PostToolUse Edit\|Write | If there is a marker: auto-append `file_path` to `filesTouched`. If there is no marker but the file is in the `files_to_*` of some Mary+GOLD story: reminder "you are editing without an active pipeline". |
| **`on-write-collision.js` (2026-05-20)** | PreToolUse Edit\|Write | HIGH collision: `file_path` is in the `filesTouched` of ANOTHER active session → strong reminder "you are about to overwrite uncommitted work". LOW collision: the file already exists + there is another active session → soft reminder. Defense-in-depth over the `on-prompt.js` cross-session detect. |
| `marker.js` | Not a hook, a CLI utility | set / get / touch / complete-step / append-file / clear / is-active / **list-all / find-by-story / clear-session / update-story-status** (2026-05-20). |

Wired in `~/.claude/settings.json` under the `UserPromptSubmit`, `PostToolUse`, and `PreToolUse` matchers.

### Rule 9.3 — Why the marker

The user asks "implementemos la `<N.M>`" (let's implement `<N.M>`) and the orchestrator (Claude) **goes step by step by hand** instead of invoking `Skill(skill="tycon-pipeline")`. Result:
- The «Arranque» (start) preflight is skipped.
- «Validar la historia» (validate the story) runs by hand.
- «Armar el plan», «Aprobar el plan» and «Implementar» (build the plan, approve the plan, implement) are replaced by direct editing.
- **The reviewers DO NOT run**, and nobody notices until the close.

Root cause: the skill only activates on explicit invocation; if the agent does not recognize it, the whole flow is skipped. Without a persistent mechanism, nothing says "you are mid-implementation of a story". Solution implemented: marker + hooks (Rules 9.1, 9.2).

### Rule 9.3b — Why the cross-session discovery

Session A implements a backend task of a story, with a green build and spec drift documented in the story. The user opens session B with no context and asks "implementemos la story `<N.M>`". Session B invokes `marker.js get` → returns `{}` (per-session-id marker introduced 2026-05-17 as a fix against the multi-session race condition).

**Without cross-session discovery, session B will**:
- Re-run from scratch from the «Arranque» up to «Aprobar el plan».
- Re-run «Validar la historia» (the validator) + «Armar el plan».
- Ask the user again the decisions already made.
- Re-implement files already created in session A → Write collision on uncommitted files.
- Re-write code with the undetected spec drift (assumed columns that do not exist in the real schema).
- Open a 2nd time-tracking timer on top of the 1st → double billing.

**Solution implemented (Rules 9.4 - 9.6)**:

### Rule 9.4 — `marker.js list-all` + `find-by-story` for cross-session discovery (2026-05-20)

```bash
node marker.js list-all                       # JSON array with ALL active markers (not stale, <24h)
node marker.js find-by-story <N.M>            # JSON array with the markers whose storyId==<N.M>
node marker.js clear-session <sessionId>      # Deletes ANOTHER session's marker (recovery/admin); with no marker, says so and exits 1
node marker.js adhoc clear-orphan <sessionId> # Deletes ANOTHER session's ad-hoc: only if it is not alive and has been untouched >24 h
node marker.js update-story-status <path> <s> # Changes the frontmatter status: atomically
```

These commands are called by:
- **PIPE-C0 of the «Arranque» preflight** (the pipeline's first check) — before setting its own marker.
- **`on-prompt.js`** in CROSS-SESSION-CONFLICT mode — when it detects intent.
- **`on-write-collision.js`** — when it checks Write/Edit collisions.

### Rule 9.5 — The `status:` frontmatter as the durable source of truth (2026-05-20)

The per-session-id marker is ephemeral (it does not survive a reboot or a `marker.js clear`). The story's **frontmatter `status:` IS durable** (in git, the source of truth).

Lifecycle of the `status:` orchestrated by the pipeline:

| Transition | Step | How |
|---|---|---|
| `ready-for-dev` → `in-progress` | «Arranque», PIPE-C5 | `marker.js update-story-status <path> "in-progress"` |
| `in-progress` → `review` | «Preparar el pull request» | `marker.js update-story-status <path> "review"` |
| `review` → `done` | the close in ADO | `marker.js update-story-status <path> "done"` |

If a session dies without completing «Preparar el pull request» or the close in ADO → the next session that opens `tycon-pipeline` reads `status: in-progress` and treats it as an "abandoned pipeline": it offers (a) resume / (b) reset to `ready-for-dev`.

### Rule 9.6 — The `on-write-collision.js` PreToolUse hook as defense-in-depth (2026-05-20)

If the user ignored the `on-prompt.js` CROSS-SESSION-CONFLICT reminder and started anyway, this hook catches it at the first `Write`/`Edit`:

- **HIGH collision** — the `file_path` is in ANOTHER session's `filesTouched`: blocking reminder (advisory, not exit 2 — the agent decides).
- **LOW collision** — the file already exists + another session is active, but it is not in its filesTouched: soft warning (could be a race window).

Wired in `~/.claude/settings.json`:
```json
"PreToolUse": [
  ...
  {
    "matcher": "Write|Edit",
    "hooks": [{
      "type": "command",
      "command": "node \"/Users/<usuario>/.claude/agent-skills/skills/tycon-pipeline/scripts/on-write-collision.js\""
    }]
  }
]
```

### Rule 9.7 — Override / allowed exceptions

Hotfix < 50 LOC, independent refactor, ad-hoc cleanup → ignoring the reminder is valid. The reminders are advisory (exit 0), not blocking. What blocks is the skill's sub-rule D.i (no cherry-picking advisors in a re-loop), not the hooks.

If the case is legitimately atypical (e.g. the dev wants to run the pipeline but without a marker because they are debugging something), invoke:
```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js clear
```
and document the reason in the repo's `tasks/lessons.md`.

**Intentional cross-session parallel** (a very rare case, e.g. different Git branches working on the same story): set the marker in the 2nd session with `notes='paralelo intencional con sessionId X'` (intentional parallel with sessionId X). PIPE-C0 detects that note and DOES NOT block.

---

## Section 10 — Deferrals with a mandatory future ticket (post-2026-05-15)

### Rule 10.1 — No story declares `deferred-to-future` without creating the future ticket in the same PR

If a Mary+GOLD story declares that some AC, behavior or piece of scope is deferred to "a future story", "V2", "when routing exists", "when the caller shows up", etc., **it must create the future story BEFORE merging the PR where the deferral is declared**. Same PR, same commit batch — not "we will create it later".

**Mechanical validation** — a deferral is valid if:

1. The comment / section that declares it identifies the future story by number: `Story <N.M>`. Vague text such as "V2", "future sprint", "when X exists" is NOT accepted.
2. The referenced `specs/stories/{N-M-title}.md` file EXISTS in the filesystem as part of the same PR (minimum status `ready-for-dev`).
3. The team's pending items have an open debt with key `DEF-{N.M}-{slug}` that links both sides (`scripts/tools/pending.js create --kind deuda`).

If any is missing → the PR is NOT merged until the loop is closed.

### Rule 10.2 — Cross-story deferral audit before the sprint

Before closing the sprint plan (or before starting the sprint if it is retroactive), run a **deferral audit** on `specs/stories/*.md` (measured: ~30 min). Mechanics:

```bash
# 1. Grep the canonical deferral phrases
grep -rn -E "(V2|V1\.[0-9]|future story|story futura|cuando exista|deferred to|diferid[oa] a)" specs/stories/

# 2. For each hit, check that it points to an existing numbered story
# 3. Output: list of deferrals with (origin, target, target-exists? yes/no)
```

(The pattern keeps the Spanish phrases on purpose: the stories are written in Spanish.)

The audit can run as a harness advisor (`tycon-deferral-tracker` already covers part of the scope — add rule 10.1 to its catalog). The advisor fails CRITICAL if:
- It finds a deferral without a numbered target.
- Numbered target but the `specs/stories/{target}.md` file does not exist.
- The target exists but its frontmatter `status` is left as `unplanned` indefinitely.

### Rule 10.3 — Why

**3 different stories** can each declare "it is solved when routing exists" or the like:

- One, in a comment: "V2 (when routing exists): this component is replaced by React Router".
- Another, in a task: "P2 keeps using ListadoEditor mode=edit (real route V2 when a router exists)".
- The third inherits the provisional component.

**None creates the V2 story.** The sprint plan signs off the 3 features assuming they would connect by themselves, and the integration is never planned explicitly. Measured: the gap showed up **6 weeks later**, and the story that integrates them had to be created retroactively.

### Rule 10.4 — Single exception — deferral to an explicit future sprint

Acceptable: `deferred-to: Sprint 5` WITHOUT a specific story number, ONLY if:

1. The future sprint already exists in `sprint-plan.md` with capacity assigned.
2. The deferral is added to that sprint's `sprint-plan.md` as "pull-in pending" with a draft story name.
3. There is a deadline to create the formal story (`create-story-by: 2026-MM-DD`).

This covers the case "I know this goes to Sprint 5 but I have not designed the story yet" — valid for planning, not for dodging rule 10.1.

---

## Section 11 — Validating layout/navigation against the IA artifact (post-2026-05-15)

### Rule 11.1 — Every UI story validates its layout against the IA artifact before `done`

If a story creates or modifies **layout, navigation or screen structure** (components such as `*Layout`, `*Nav`, `Sidebar*`, routing, drawers, panels), before moving to `done` it must check that its implementation is **consistent with the project's IA (information architecture) artifact** — the `navigation-map.md` (if it exists) and/or the layout/navigation section of the UX spec.

**If the implementation diverges on purpose** from the IA artifact (the dev made a better design decision during implementation): the divergence is **ratified in the source artifact in the SAME PR** — not in a future one, not "later". The IA artifact and the code never stay in silent disagreement.

It can run as a check of the `tycon-feature-wiring-checker` or `tycon-story-validator` advisor post-implementation.

### Rule 11.2 — Why

A story can implement a layout with a model (an overlaid side panel + a drawer-tools sidebar) **different from the screen catalog approved by the client** (pending list = its own screen). The divergence may be a reasonable implementation decision, but if it **never goes back to the source artifact**, the following stories are built on top of it. Measured: 6 weeks and 3 stories later, a pipeline ran into the drift and a story had to be created to reconcile it. Without Rule 11, the drift is discovered when N stories are already built on top.

---

## Section 12 — Reconciling planning artifacts (post-2026-05-15)

### Rule 12.1 — A new planning artifact declares `supersedes:` / `reconciles:`

Every new or rewritten planning artifact (UX spec, IA map, architecture doc, PRD) that touches a domain already covered by a previous **approved** artifact MUST declare in its frontmatter:

```yaml
reconciles:
  - "<path artefacto previo> (<estado: aprobado-cliente / interno>)"
supersedes_in:        # opcional — qué secciones reemplaza
  - "<artefacto> §<sección>"
```

(The placeholders are in Spanish as the team writes them: the previous artifact's path and its state, client-approved or internal; `supersedes_in` is optional and says which sections it replaces.)

And resolve **explicitly** each divergence from the previous artifact (a "Reconciliation" section or the like). **Without that block, the artifact does not move past `draft`.**

### Rule 12.2 — Why

A new UX spec can be written **ignoring** the screen catalog APPROVED BY THE CLIENT: it defines a different navigation model (pending list as a permanent panel vs as its own screen) without declaring it, without reconciling it, without re-approval. The drift chain has three links: approved catalog → new UX spec (ignores it) → a story (implements a third one). If no artifact references the previous one, the drift is invisible until a pipeline runs into it.

Rule 11 catches the implementation↔spec drift. Rule 12 catches the new-spec↔previously-approved-spec drift — the link Rule 11 does not cover.

### Rule 12.3 — A model change in a new artifact that touches signed scope

If the new artifact changes a model (navigation, layout, flow) that was in an artifact **signed by the client**, that change needs a registered CR (see `signed-scope-guardrails.md`). Redefining in an internal spec something the client signed, without a CR, is an unauthorized change of signed scope — even if "it is only a document".

### Rule 12.4 — The planning controls, with BMAD or without it

Measured when comparing a planning done with BMAD and another without it: BMAD cost US$ 20-48 against US$ 26, and what was worth the most
was its validations. Besides, 53 of 57 decisions had been proposed by the agent. These three controls apply with any
method; none of them requires BMAD.

1. **A PRD is not approved without another agent's validation.** Approving it is writing `estado: aprobado` (or
   `status: approved`) in its header. At that moment the `on-planning-artifact` control blocks if the header does not carry
   `validacion: <path of the report, from the repo root>` and `escrito_por: <who wrote it>`, or if the report does not say
   `validado_por: <another agent>` in its header, different from whoever wrote it. BMAD's validation report
   (`validationTarget:` on that PRD) counts if it carries the trace of its validation flow: `validationStepsCompleted:`
   with its steps (`step-v-01-discovery`…) as items of the list; loose text naming a step, or the same list under
   another key (`stepsCompleted:`), does not count. Without `validado_por:` there are no authors to compare, and the trace says
   BMAD's flow did it, not the same agent that wrote the PRD; writing it by hand on purpose is a noted limit: the
   control is against mistakes, not against someone trying to get around it. (The keys are read in Spanish: `estado` state, `validacion` validation, `escrito_por` written by, `validado_por` validated by.)
   If the report carries `validationTarget:`, with or without `validado_por:`, it has to be the exact path of the PRD
   from the repo root (also from `specs/`, with BMAD 6's output folder, `_bmad-output/planning-artifacts/`, or absolute
   if it lands exactly on the PRD), never by the name alone. It is compared as the disk sees it (on Mac and Windows, with
   the letter case it has there); a file that does not exist yet, exactly, letter case included. If a file exists at
   that path, that is the one: the other two forms count only when nothing is there. A path with «..» blocks. Planning
   does not admit links: if the document's path, the report's or the one the report names goes through a link inside
   the repo (sound, broken or pointing outside), it blocks; write the real file. Writing through a broken link blocks
   anywhere in the repo: the disk creates the file where it points.
   With BMAD 7: the control also looks at every subfolder of `specs/planning-artifacts/` and, in a repo with BMAD 7
   (`_bmad/config.toml`), at its output folder: `_bmad-output`, or the one `core.output_folder` sets in the last layer
   that sets it (`_bmad/config.toml`, `_bmad/custom/config.toml`, `_bmad/custom/config.user.toml`). If it cannot read
   it, it warns and also looks at `_bmad-output`. Version 7 writes each document in its own folder (`prd-x/prd-x.md`;
   an epic's PRD, inside its initiative's `tickets/`). Its tickets (stories, bugs, plans, retrospectives) are not
   planning and stay out. A PRD is recognized by its name, by its `prd-…/` folder or by `template: prd` (also
   `prd-epic` and `prd-program`). Its `status: final` means "document finished", not approved: approving is still
   `estado: aprobado`. The report that version 7 leaves has no header and is written by the same agent, so it is not
   enough: it takes one from another agent, with `validado_por:`.
   The header fails closed, and looks only at the deciding keys: `estado`, `status`, `validacion`, `escrito_por`,
   `validado_por`, `validationTarget` and `template`. Each goes once, on an unindented line, as `key: value`, with the
   value on the same line, unquoted or quoted without a backslash. Any other appearance of those names as a key is a
   form the control cannot read, and it blocks even in a draft: repeated, quoted, capitalized,
   inside braces, with an escape (`estado: "\x61probado"`) or with no value on its line. `escrito_por:` and
   `validado_por:` have to be a name: they start with a letter and go on with letters, digits, `-`, `_`, `.` or spaces,
   and are not a word YAML reads as something else (`true`, `no`, `off`, `null`…). It also blocks if one of those keys
   is followed by an indented line, because YAML glues it to its value, and if the header builds a key the text does
   not show: an alias used as a key (`*k : aprobado`), the merge key (`<<:`) or an explicit key (`? `). An anchor, an
   alias as a value or a tag alone do not block (`R&D`, `**Redis**`, `docs/*.md`); what is inside quotes and comments
   do not count. If the header starts with a key in column 0, an indented key is nested (a `status:` inside
   `classification:`) and does not block; if it starts indented or with `{`, it does. And a control character or an odd line break blocks (NEL, Unicode separators, a lone carriage return, a form
   feed, a BOM in the middle, a zero-width character); a tab and the Windows line ending do not. A `template:` it cannot
   read, an alias or a quoted key with escapes make the document be reviewed as a PRD. The other lines are not judged:
   `title: "PRD #2"` or a nested map read fine. Limit, on the safe side: a deciding key's name followed by `:` inside a
   block of text (for example, in the description) also blocks. A report with no header between `---` also blocks.
   A document Codex moves with its patch (`*** Move to:`) is judged at its destination, with the text that lands there.
2. **Each planning document says how it was made.** Its header carries `metodo:` (`bmad`, `sin-bmad` or `otro`) and
   `proceso:` (which steps were followed). If it is missing, a notice asks for it; it does not block. BMAD's header (`stepsCompleted:`)
   counts as the method, and so does BMAD 7's (`template:`). (`metodo` is method, with the values bmad, without BMAD or other; `proceso` is process.)
3. **It is measured whether the person chose the agent's suggestion.** `node scripts/metrics/suggestion-choices.js --transcript
   <conversation> --json` counts the option boxes with a recommended option and whether the answer was that one. Each
   pipeline run saves it in its dump (`consumo.decisiones`). What is answered outside a box is not counted.


## §13 — Adding a CI pipeline to a new repo: `trigger.paths.include` is checked against the WHOLE repo

**Measured: 3 times in 4 months, in 3 different repos**, the same bug with the same ending: a
new `azure-pipelines.yml` with a `paths.include` that covers `*/src/**` and little else, and a
legitimate commit that is merged to `main` **without a single pipeline running** — no error, no notice, because
a trigger that does not match does not fail: it does not exist. A commit that fixes a real bug in
`shared/` gets in without CI; it is checked with the platform's CI (`platform.js ci read`: the commit does not show up in ANY
run). And each time it is rediscovered from scratch.

**Checklist when creating or cloning an `azure-pipelines.yml`** — compare `trigger.paths.include` against
`git ls-tree -d HEAD` (the REAL folders of the repo), with the suspects already seen three times:

- [ ] **Shared code** folders between the monorepo's apps (`shared/`, `common/`, `lib/`).
- [ ] **The `azure-pipelines.yml` itself** (otherwise the yml does not trigger itself).
- [ ] Auxiliary build scripts (`build-*.js`, `scripts/`).
- [ ] Tests that run in a separate stage (integration, E2E).
- [ ] Harness configs that affect the build (`.tycon/`).

It is not an advisor on purpose: 3 cases in 4 months do not justify the cost of false positives on
YAMLs that are legitimately different between repos.
