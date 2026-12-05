# harness-cost-tiering — the "executor + on-demand advisor" pattern in the harness

In Spanish: [harness-cost-tiering.md](harness-cost-tiering.md).

**How each level is translated.** The harness has four model levels: economy, balanced, strong and max (the same names
in the configuration: `economy`, `balanced`, `strong` and `max`). In Claude Code they are the aliases `haiku`,
`sonnet`, `opus` and `fable`, the ones in each reviewer's `model:` header; in Codex, the model in the organization's
OpenAI table or, without a table, the one in the harness equivalences; with Ollama, the one in the Ollama table, which
arrives through the variables `scripts/lib/models-env.js` prints; in Cursor, the dev's «Auto», because the harness does
not ask it for a model yet.

**Goal**: lower the cost of the harness pipeline without losing finding quality, applying Anthropic's *Advisor
Strategy* pattern — the cheap executor (economy or balanced level) runs the mechanical inspection, the expensive advisor (strong level) comes
in only for synthetic judgment.

Triggered by the slide *Advisor Strategy — Give agents a cost-effective intelligence boost* (2026-05-27). Adapted to
the harness stack: instead of a single server-side API request with a tool entry, we spread the pattern over
independent layers of the harness (4 moves to date).

---

## 4 moves implemented

### Move 1 — Cost tier per advisor (frontmatter) — **conservative path: balanced level**

Each `tycon-*.md` agent declares its level in the frontmatter's `model:` field (with the Claude Code alias; see «How each level is translated»):
- **economy** — grep + parse + binary checks (no synthetic judgment).
- **balanced** — intermediate reasoning (the current default of the 3 deterministic ones after the 2026-05-27 decision).
- **strong** — synthetic judgment, cross-file synthesis, security trade-offs.

**2026-05-27 decision** (conservative — balanced instead of economy):

- `tycon-ac-coverage-checker` — lowered from strong → balanced (a moderate downgrade, it keeps judgment in edge cases
  "the AC says X but the code does a similar Y").
- `tycon-feature-wiring-checker` — **no change** (it stays on balanced, where it already was).
- `tycon-deferral-tracker` — **no change** (it stays on balanced, where it already was).

**Why balanced and not economy**: although the 3 advisors are technically deterministic (grep + parse + binary checks →
tier `lean` in `pipeline.js ADVISOR_COST_TIER`), balanced stays as the default because of:
- The risk of false negatives in edge cases (balanced catches nuances economy can miss).
- A wide safety margin while the pattern is validated.
- The near-zero cost of keeping balanced (the 3 advisors are a small part of the pipeline's total consumption).

**Economy stays available as an opt-in** through `pipeline.js advisors --cost-tier lean` (Move 2). Any dev who wants to
try economy's speed can turn it on without changing the frontmatter.

**NOT modified** (synthetic judgment, where balanced or strong are the right level):
- `tycon-story-validator` — judges whether the evidence is real or hand-wavy.
- `tycon-e2e-realness-checker` — judges whether a Playwright spec exercises the real flow or stubs it.
- ~~`tycon-sibling-pattern-reviewer`~~ → **lowered to balanced on 2026-06-11** (a cut from the pipeline cost audit:
  2× strong ≈ 200K tokens per backend story to confirm anchors VAL-C8 already resolves; strong stays as an explicit
  exception for stories with no sibling pattern — see the agent .md).
- `tycon-dod-runtime-checker` — runs bash + interprets runtime output.
- `tycon-plugin-security-basics` — security-critical, false negatives are expensive.
- `tycon-spec-first-checker` — scope creep detection requires spec ↔ code synthesis.

**Reversible**: revert the affected advisor's frontmatter `model:` field.

**Accepted trade-off**: it loses economy's speed savings (~10-15 s vs ~30-60 s per advisor). In a full pipeline, ~60-120 s
slower than the aggressive economy option.

---

### Move 2 — `pipeline.js advisors --cost-tier lean` (opt-in)

The mechanical script that decides the Step 5 advisor set (`~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js`)
now supports an opt-in flag:

```bash
node pipeline.js advisors --repo <r> --story <s> --files ... [--cost-tier lean|standard|deep]
```

Or through an env var: `TYCON_PIPELINE_COST_TIER=lean`.

**Default (`standard` or no flag)**: output **identical** to before. Zero regression.

**`--cost-tier lean`**: the output adds 2 fields:
- `model_hints: { advisor_name: "haiku" }` — only for `tier: lean` advisors (the Claude Code alias of the economy level).
- `cost_tier: "lean"` — an echo of the tier.

```jsonc
{
  "base": [...],
  "completitud": [...],
  "all": [...],
  "required_count": 6,
  "model_hints": { "tycon-ac-coverage-checker": "haiku" },
  "cost_tier": "lean"
}
```

**State of the wiring (updated 2026-06-11, with the pipeline cost audit)**: the `--cost-tier lean` mode (economy for the
lean ones) is still opt-in. BUT since 2026-06-11 there are TWO cost mechanisms **wired by default** — that audit
measured that having this "documented but not wired" since 2026-05-27 cost ~7 strong-level spawns + 7 avoidable lean spawns in
a single run:

1. **Mandatory `reloop_model_hints`**: EVERY call to `pipeline.js advisors`/`smart-reloop` with `--iter N>1` emits
   `deep → sonnet` hints (from strong to balanced), and the «Revisores» (reviewers) step (in all its rounds) tells the orchestrator to **pass them
   as `model:` to `Agent()`** (the only exception: the delta touches specs).
2. **MECH-2 — automatic discount**: `advisors`/`smart-reloop` run mech-check inline and discount `deferral-tracker` and
   `ac-coverage` from the set/`expected[]` — **only in re-loops (iter≥2)** and with a clean mech-check of their family;
   in the first iteration both always run (their per-item/engram LLM judgment cannot be mechanized). `feature-wiring` is
   never discounted (mech only covers WIRING-C1). An unreadable story (ambiguous MECH) → zero discounts.

**`--cost-tier deep`**: an escape hatch — every advisor is suggested at the strong level. Useful for paranoid audits before a
client demo.

**Reversible**: delete the `ADVISOR_COST_TIER` + `modelHintsForSet` block from `pipeline.js`. Since the field is
additive and the no-flag default does not emit it, there are no callers to break.

---

### Move 3 — executor + advisor demo script (retired)

The experiment was retired from the harness because nobody called it. It showed the pattern end to end:

1. **Executor** (economy level: `claude -p --model haiku --effort low`) — receives story + diff summary, returns
   `{ findings_lean, escalations }`.
2. **Advisor** (strong level: `claude -p --model opus --effort high`) — comes in only if there are `escalations`,
   returns short verdicts.
3. Both calls ask for structured output (`--output-format json --json-schema`) and run without the dev's environment
   (`--safe-mode --tools ""`).
4. A consolidated report on stdout with `elapsed` (executor_ms, advisor_ms, total_ms), `usage` and `cost_usd` per call;
   progress goes to stderr.

No separate API key — it uses the dev's subscription (the same pattern as `instinct-observer.js`).

**It is not an MCP because**: adding one more MCP server to the harness adds failure surface (engram, codegraph,
telegram and the time-tracking tool are already there). Before wrapping it as an MCP, we validate the pattern with a
script.

---

### Move 4 — Effort hint by story complexity (PIPE-C8 extension, 2026-07-11)

**Problem**: the dev picks the session's reasoning effort (low/medium/high/xhigh/max) by eye, once, and does not
recalibrate it per story. Typical result: either EVERYTHING runs on xhigh "just in case" (the same structural pattern
that audit called "the system degrades to the most expensive path" — there measured in unwired advisor model hints,
here applied to session effort), or a heavy story runs on `medium` and pays the full Step 5 re-loop.

**What was done**: **zero new code**. `pipeline.js model-hint` (PIPE-C8, 2026-07-06) already computes mechanically
`risk` (LOW/NORMAL through risk-class) + `heavy` (risk NORMAL + ≥2 of 6 heavy signals: surface >12 files, ≥10 ACs,
broad new code, multi-batch, migration+code, signed scope). The orchestrator maps that SAME output to a suggested
effort and announces it in the same advisory line as the model hint (the «Arranque» (start) step, preflight) — with an
anti-noise rule: in the common NORMAL band the suggested effort (`high`) is KEPT QUIET — it is Claude Code's de facto
default, and the mechanics (silence in NORMAL) are the same under Codex even if its effort default differs (a declared
asymmetry); in LOW/heavy it is always emitted, even effort-only if the model already matches (the canonical source of
the announcement's mechanics is `step-01-start.md` §PIPE-C8):

| Band (`model_hint`) | Suggested model | Suggested effort |
|---|---|---|
| LOW | balanced (strong ok) | `medium` (`low` ok if it is almost mechanical) |
| Common NORMAL | strong | `high` ← **the pipeline's de facto default** |
| NORMAL + heavy | strong (max only if the organization declares it in `session.heavy`) | `xhigh` (the announcement already warns about the cost) |
| — | — | `max`: **NEVER automatic** — an explicit decision of the dev (gnarly debugging, ambiguous architecture) |

**Why advisory and not automatic**: the story's metadata is a weak proxy for reasoning difficulty — renaming 20 files
is "big" but mechanical; the gnarly algorithm fits in 1 file. The hint informs, the dev decides, the override is not
argued again. If with use the hint misses often → recalibrate signals/thresholds in `computeModelHint` (`pipeline.js`),
do NOT add a parallel scorer.

**Scope**: it suggests the SESSION's effort (Steps 2–4 run inline). The Step 5 advisors keep their own tiering (Moves
1–2 + `reloop_model_hints`) — this move does not touch them.

**Reversible**: delete the "Effort hint" subsection from `step-01-start.md` §PIPE-C8 + the extension in SKILL.md
H.iii. No code to revert.

---

## Where each model comes from, and how an organization changes it

The table's values are levels; in `team-repos.json` they are written with their configuration name (`economy`,
`balanced`, `strong`, `max`) or with the Claude Code alias, and both work the same.

**Today's values live in a single place**: `skills/tycon-pipeline/scripts/lib/models.js` (`DEFAULTS` and `TIERS`). The
`model:` of each `agents/*.md`, the `MODEL` of `adversarial-verify.workflow.js` and the default value of
`build/generate.js` are copies a test checks (`models.test.js`, T1). Without configuration, nobody notices anything.

| Work | Today's value | Key in `team-repos.json → models` |
|---|---|---|
| Reviewers (all / one by one) | balanced (and `tycon-spec-first-checker` on strong; a layer reviewer, the `model:` of its `.md`) | `reviewers` / `reviewer: { "<reviewer>": … }` |
| Following reviewer rounds (a cap) | balanced | `reviewers_reloop` |
| Adversarial pass (common / heavy story) | balanced / strong | `adversarial.model` / `adversarial.heavy` |
| The story reviewer, before programming (one pass, only in normal-risk stories) | balanced | `adversarial.story` — before declaring it, raise the profile's `requires.harness` to the version that brings it: the previous reader rejects the whole file |
| Loose search helpers (SPAWN-1) | economy | `helpers` |
| Session suggestion (light / common / heavy) | balanced / strong / strong (the harness does not suggest max on its own: the organization chooses it in `session.heavy`) | `session.low` / `session.normal` / `session.heavy` |

**Whoever pays decides who rules**: with `mandatory_ceiling: true` and a `ceiling` (the organization pays), nothing
goes past the ceiling —a dev's request, an organization value or today's value is brought down to the ceiling and
announced once per run, without blocking—; the dev can go lower. Without a ceiling (each dev pays), the values are
suggestions: the dev changes them up or down in their run with `marker.js set-models <work>=<model>` (or the usual
flags: `--cost-tier`, `--deep-review-opus`, `--deep-review-fable`). The session's model is never set: `start
--session-model` only warns if it goes past the ceiling.

**Where it shows**: `advisors`/`smart-reloop` give `reviewer_models` (one model per reviewer, with its origin and, in
the following rounds, `first_round`) instead of `model_hints`/`reloop_model_hints`; `deep-review-gate` gives the `model`
with its `model_reason`; `start` gives `models.helpers` and `model_hint.session_check`. A `team-repos.json` that cannot
be read, or an error inside `models`, leaves today's values and says so (`models_problem`): it is never a silent «no
ceiling» and it never blocks.

**In Codex**: a reviewer's model lives in its `.toml`; the deployment writes there the organization's resolved model
(first round, with ceiling) and the parity compares it with the same resolution. The per-run request and the following
rounds do not apply to Codex reviewers (`codex_note`). A model with no equivalent in `build/equivalences.json` uses
Codex's default model (no `-m`, no `model =` line) and says so.

**Change `models` only through the validated section of the organization's configuration** (when it exists: it comes
with the site's Configuration tab, `org-config.js`). A hand-edited file skips the validation; even so, an error inside
`models` only turns `models` off (it does not leave the machines without the team layer). Before declaring it, the
organization raises the profile's `requires.harness` to the version that brings this reader: a machine with the
previous reader rejects the whole file.

---

## The size of the run: light or full

`pipeline.js start` classifies each story before launching anything (`lib/run-size.js`) and says it in one line: size,
reason and estimated time.

- **Light** (*liviana*): every file the story declares (`files_to_create`, `files_to_modify`) is documentation or text
  (`.md`, `.txt`, images and screenshots) or goes with it: the tests (`*.test.*`, fixtures), the suite list, `tasks/`
  and NOTICE/LICENSE. A folder counts by its files. None lives in a security, production, installer or CI path.
- Every other JSON is code; one that is a **control** (deny list, exceptions, renames, what decides what gets
  published) says so in the reason. A `.md` the agent executes (SKILL.md, CLAUDE.md, the steps, the reviewers) and a
  helper under `tests/` are code too.
- What counts is what is declared and what the change really touches: a story that declares a `.md` and touches code is
  full.
- **Full** (*completa*): everything else. Also a story with no declared files, and one that touches the repo's shared
  surface (`deep_review_always_paths`) or a repo with `deep_review: always`.

How many files or how many ACs no longer change the size. In a full run they still choose the model, as before.

What changes in a light run:

| Step | Light |
|---|---|
| Implement | the story's batches go together, in a single run |
| Tests | `test-gate.sh` runs only the suites that read some touched file; the rest stay «diferidas por corrida liviana» (deferred by light run), with the list |
| Reviewers | all on the cheap model; the completeness ones run anyway |
| Adversarial pass | does not run (the gate says «corrida liviana») |
| Close | the repo's heavy validation is not asked for, unless the dev names it (`marker.js set-flag heavyValidationRequested true`) |

These stay the same: validating the story, approving the plan, the completeness reviewers and the guide's test.

**The estimated time** is the median of the archived runs of the same size on this machine
(`~/.claude/.tycon-pipeline/timing-history/`). The runs from before this rule are classified by what they touched.
Without any, a fixed number (45 min the light one, 180 the full one), said as «estimado sin historia» (estimated with no
history).

**Forcing it by hand**: `marker.js set-size liviana|completa --reason "<why>"`. Without a reason nothing is written.
Forcing to light a story that declares code turns the adversarial pass off knowingly: it stays in `bypass.log`
(`SIZE_FORCED_LIGHT_WITH_CODE`).

---

## Adoption roadmap (no date commitment)

| Phase | What is done | When |
|---|---|---|
| 1 (done) | Moves 1 + 2 + 3 deployed — conservative balanced default, economy as opt-in | 2026-05-27 |
| 1b (done) | Move 4 deployed — effort hint by complexity (docs-only, PIPE-C8 extension) | 2026-07-11 |
| 2 | Informal monitoring of the 3 advisors on balanced for 1-2 sprints (check that moving `ac-coverage` from strong to balanced does not degrade quality) | following weeks |
| 3 | If Phase 2 is OK + a dev wants to try economy: set `TYCON_PIPELINE_COST_TIER=lean` in their `~/.zshrc` and wire the orchestrator to read `model_hints` (a small mechanical change, but it requires careful validation of the orchestrator) | after validation |
| 4 | If Move 3 shows savings: wrap it as an MCP `tycon-advisor` | future |
| 5 (rollback) | If regressions show up: revert the affected advisor's frontmatter to strong (in the case of `ac-coverage`) | reactive |

---

## Quick rollback per move

| Move | How to revert |
|---|---|
| 1 | Change the level in the affected advisor's frontmatter (in the Claude Code alias: `model: haiku` → `model: sonnet` or `model: opus`). Commit + push. It propagates to the team. |
| 2 | The default is already unchanged. It only affects callers that pass `--cost-tier lean` explicitly. To clean up: delete `ADVISOR_COST_TIER` + `modelHintsForSet` + the `advisors` handler's branch. |
| 3 | Already retired (see Move 3). |
| 4 | Delete the "Effort hint" subsection of `step-01-start.md` §PIPE-C8 + the extension in SKILL.md H.iii. Docs-only, no code. |

---

## Anti-patterns / what was NOT done

- The pipeline orchestrator (skill `tycon-pipeline`) was **NOT** modified **in Moves 1–3**. Move 2 is additive
  metadata; the decision to honor the hint stays with the orchestrator when it is decided. (Move 4 DOES extend the
  skill's docs — SKILL.md H.iii + step-00 §PIPE-C8 — but it is purely advisory, no code.)
- Advisors with synthetic judgment were **NOT** lowered to the economy level. False negatives in security/spec-first/realness are
  expensive — the savings are not worth it.
- An MCP server was **NOT** added. Move 3 is a standalone script to validate the pattern before paying the cost of a new
  MCP.
- Cost tracking was **NOT** shared to a dashboard.

---

## References

- Triggering slide: Anthropic *Advisor Strategy — Give agents a cost-effective intelligence boost* (2026-05-27).
- Related pattern: [instinct-mining.md](integrations/instinct-mining.md) — the same "silent economy level, strong when
  asking for approval" pattern for the harness's learnings.
- Pipeline orchestrator: `~/.claude/agent-skills/skills/tycon-pipeline/SKILL.md`.
- Advisor catalog: `~/.claude/agent-skills/agents/tycon-*.md`.
- Move 2 script: `~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js` (function `modelHintsForSet`, table
  `ADVISOR_COST_TIER`).
- Move 4 (canonical source of the announcement's mechanics): `~/.claude/agent-skills/skills/tycon-pipeline/steps/step-01-start.md`
  §PIPE-C8 + SKILL.md H.iii (`computeModelHint` in `pipeline.js` is the mechanical signal).
