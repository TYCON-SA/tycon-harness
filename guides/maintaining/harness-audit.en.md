# harness-audit — a reproducible check-up of the TYCON harness

In Spanish: [harness-audit.md](harness-audit.md).

A Node script that evaluates the harness's state against 7 categories with a 0-10 score each. Deterministic (no LLM), reproducible (same commit → same score), it runs in ~500ms.

It replaces the ad-hoc manual audit, which finds regressions by hand. Inspired by [ECC harness-audit](https://github.com/affaan-m/ECC/blob/main/commands/harness-audit.md), with categories adapted to the TYCON stack.

## When to run it

- **Monthly** — health check of the harness.
- Before important **demos** to a client — it confirms the harness is healthy.
- After **structural changes** (adding an advisor, moving hooks, a catalog refactor).
- When a **new dev** joins — it gives them an initial snapshot of the state.
- If you **notice something odd** — first diagnosis before digging in by hand.

## Usage

```bash
node ~/.claude/tycon-harness/scripts/lib/harness-audit.js          # text report
node ~/.claude/tycon-harness/scripts/lib/harness-audit.js --verbose # detail per check
node ~/.claude/tycon-harness/scripts/lib/harness-audit.js --json   # JSON output
```

It needs no installation — pure Node, no external dependencies. **Internally it invokes `rules-distill.js`** for the Catalog Integrity category, so that script has to be working.

## The 7 categories

### 1. Advisor Coverage

Do you have the expected advisors? Score by:
- Each of the **9 Core advisors** installed (`tycon-plugin-*`, `tycon-story-validator`, `tycon-ac-coverage-checker`, `tycon-deferral-tracker`, `tycon-spec-first-checker`).
- **≥12 conditional advisors** of the known set (signalr, http-resilience, worker-lifecycle, drizzle, multi-tenant, auth, llm-cost, e2e-realness, dod-runtime, retrospective, silent-failure, etc.).

### 2. Context Efficiency

How much of the context window does the harness consume in each new session?
- **Total overhead < 25%** of the context budget the harness sets itself (200K tokens: the smallest window among the levels in Claude Code, the economy one; the others bring 1M).
- **MCP overhead < 35,000 tokens** (the MCPs are the biggest lever).
- **Skills count < 100** (skill bloat — many off-stack ones indicate the catalog is not being maintained).

Heuristic: chars/4 over the descriptions of skills + agents + 500 tokens per MCP tool schema (hard-coded for known servers).

### 3. Quality Gates

Are the pipeline's blocking hooks installed?
- A **PreToolUse Edit|Write** hook for the DoD frontmatter gate (`hook-pre-edit.js` or `on-frontmatter-write.js`).
- A **PreToolUse Bash** hook for the DoD pre-commit gate (`on-pre-commit.js`).
- A **PreToolUse Task|Agent** hook for advisor logging (`on-advisor-run.js`).
- A **Stop** hook for the autonomous DoD gate (`on-stop-dod-gate.js`).
- The guide `definition-of-done.md` exists.

### 4. Memory Persistence

Is engram configured and used?
- Engram MCP configured in `~/.claude/settings.json`.
- The guide `engram-workflow.md` exists.
- Memory activity in the last 7 days (proxy: files modified in `~/.claude/projects/*/memory/`).

### 5. Catalog Integrity

It invokes `rules-distill.js` internally. Score by:
- **0 BROKEN-REFS** (the catalog does not cite nonexistent owners).
- **0 ORPHANS** (every enforced rule is documented).
- **≤5 ZOMBIES** (the catalog has few rules without an advisor that cites them).
- **0 OWNER-MISMATCH**.
- The catalog has **≥200 active rule IDs**.

### 6. Security Guardrails

Are the defensive mechanisms active?
- `safety-guard` hook in `settings.json` (destructive brake).
- The guide `safety-guard.md` exists.
- The bizuit pack's `dotnet-hooks.md` guide exists, if the pack is active (anti-mutation of migrations).
- The guide `signed-scope-guardrails.md` exists (protection of the scope signed with the client).
- The guide `git-commit-conventions.md` exists (anti `--no-verify`).

### 7. Pipeline Wiring

Is the pipeline orchestrator coherent across its 3 files?
- `tycon-pipeline/SKILL.md` exists.
- `tycon-pipeline/steps/step-07-reviewers.md` exists.
- `tycon-pipeline/scripts/pipeline.js` exists.
- For typical advisors (`tycon-e2e-realness-checker`, `tycon-silent-failure-hunter`, `http-resilience-reviewer`): the advisor is mentioned in the **3 files** at the same time. Why: an advisor that is only in SKILL.md and missing from pipeline.js is a regression.

## Reading the score

| Score | Interpretation |
|---|---|
| **9-10/10** ✓ | Healthy category. |
| **5-8/10** ⚠ | There are gaps. Look at the specific failed checks. |
| **0-4/10** ✗ | Immediate action. |

**Total score** = average of the 7 categories. It is a proxy of the general state:
- **>80%**: harness in good shape.
- **60-80%**: usable with gaps. Attack the top-5 actions.
- **<60%**: needs a deep review.

## Example of a run

```
Score total: 58/70 (83%)

Advisor Coverage    10/10  ✓
Context Efficiency   0/10  ✗ overhead 29.5%, MCP 48.5K
Quality Gates       10/10  ✓
Memory Persistence  10/10  ✓
Catalog Integrity   10/10  ✓ (0 orphans + 0 broken-refs post fix)
Security Guardrails  8/10  ⚠ falta activar safety-guard hook
Pipeline Wiring     10/10  ✓
```

(«falta activar safety-guard hook» is «the safety-guard hook still has to be turned on».)

Prioritized actions (failed checks by severity):

1. **🟡 Context Efficiency — Overhead 29.5%** — the script assumes Anthropic connectors on (it does not detect the ones turned off in the account). Real: probably ~21% if the account reflects Wix+Gamma off. Additional win: evaluate `chrome-devtools` (12.5K tokens).
2. **🟡 Context Efficiency — MCP 48.5K > target 35K** — the biggest lever of context efficiency.
3. **🟡 Security Guardrails — safety-guard hook not installed** — fix: `bash ~/.claude/tycon-harness/scripts/install-tycon-hooks.sh` with `TYCON_SAFETY_GUARD` not set (default ON).
4. **⚪ Context Efficiency — 159 skills (target <100)** — cleanup of off-stack skills. A future attack with `tycon-skill-stocktake` (pending item of the ECC roadmap).

## Limitations v1

- **It does not detect Anthropic connectors turned off in the account**. It assumes all of them on. The real overhead is usually lower than reported.
- **MCP tool counts hard-coded**. If Anthropic adds tools to the Wix connector, my count gets outdated.
- **Heuristic chars/4 ±15%** vs a real tokenizer.
- **Pipeline wiring only probes 3 advisors** (e2e-realness, silent-failure, http-resilience). For exhaustive coherence of the 26 advisors, use `rules-distill` + extend this script.
- **It does not measure the quality of the advisors' CONTENT** — only existence + coherence. A badly written but present advisor counts as 10/10 in its existence check.

## Roadmap v2

- An **Eval Coverage** category — when we have eval-harness ported (a golden set of TYCON stories).
- Automatic detection of active Anthropic connectors (query to the claude.ai API if there is a public endpoint).
- Exhaustive pipeline wiring coverage (all the advisors, not just a probe).
- Diff tracking — compare the current score against last month's to detect regression.
- CI gate — fail if the score drops > 5 points vs baseline (a signal of structural regression).

## References

- Script: [`scripts/lib/harness-audit.js`](../../scripts/lib/harness-audit.js)
- Catalog Integrity category: internally uses [`scripts/tools/rules-distill.js`](../../scripts/tools/rules-distill.js)
- Context Efficiency category: logic equivalent to [`scripts/tools/context-budget.js`](../../scripts/tools/context-budget.js)
- Security Guardrails category: it checks [`guides/safety-guard.en.md`](../safety-guard.en.md) + the bizuit pack's `dotnet-hooks.md` guide (if it is active) + [`guides/signed-scope-guardrails.en.md`](../signed-scope-guardrails.en.md)
- Inspiration: [ECC harness-audit command](https://github.com/affaan-m/ECC/blob/main/commands/harness-audit.md)


## `--parity` — the Claude↔Codex installation parity (2026-08-23)

The scorecard above measures the CLAUDE side. `node scripts/lib/harness-audit.js --parity` answers the
other question: **does this machine's Codex side reflect what the canonical one says?** Eleven
disk state surfaces (advisors deployed up to date · hooks registered · skills
linked · MCPs according to the deployer's intent · AGENTS.md mirrored · the names table
consistent with reality · codex binary+login · the key in the rc · writable_roots ·
hook approvals in force · every deployer with a surface that measures it). No LLM, ~0.3s.

Design rules (from the adversarial review that hardened the first version): the policy lives
in the DEPLOYERS and the audit imports it, it never re-derives it · predicates with scope, not
substrings · what the deployer respects on purpose is not red · a surface that crashes is
a red with a cause, and the report is always written.

Wiring: it runs by itself at every startup (installer, in the background, after the blocks sync), it writes
`scripts/controls-bench/.bench/harness-parity.json`, and `bench-notice` collects the red at the
next startup — including the case "the report got old", which means parity
stopped running. A machine without a deployed Codex side → "no desplegado" (not deployed), zero reds. With `--json` it
returns the raw report (a schema different from the scorecard's). The producer's net:
`scripts/tests/harness-parity.test.sh` (daily); the consumer's: cases in the bench (suite 08).
