# context-budget — token audit of the TYCON harness

In Spanish: [context-budget.md](context-budget.md).

A script that measures how many tokens **what is loaded in each new Claude Code session** consumes, BEFORE starting to work: skill descriptions, agent descriptions, MCP schemas, the CLAUDE.md chain. It identifies heavy hitters + proposes cuts.

Inspired by [ECC context-budget](https://github.com/affaan-m/ECC/blob/main/skills/context-budget/SKILL.md), adapted to the TYCON stack (hard-coded knowledge of which MCPs are core, which skills are off-stack).

## When to run it

- When you notice sessions starting "heavy" (slow output, early context warnings).
- After installing new skills, agents or MCPs (to detect creep).
- When you are going to add more components and want to know whether there is room.
- In a new dev's first week (to calibrate their footprint against the team's).
- Monthly audit of the harness — it fits the rhythm of `tycon-retrospective-capturer`.

## How to run it

```bash
# Standard report
node ~/.claude/tycon-harness/scripts/tools/context-budget.js

# Report with per-file breakdown (all the skills + agents sorted by tokens)
node ~/.claude/tycon-harness/scripts/tools/context-budget.js --verbose

# Raw JSON output (for post-processing / CI scripts)
node ~/.claude/tycon-harness/scripts/tools/context-budget.js --json
```

It needs no installation — the script lives in the repo and is pure Node (no external dependencies).

## What it measures

| Category | What it counts | Why it matters |
|---|---|---|
| **Skills** | the `description:` frontmatter of each `~/.claude/agent-skills/skills/<name>/SKILL.md` | The descriptions are ALWAYS loaded so the agent knows when to invoke the skill. The body is only loaded when invoking it. |
| **Agents** | the `description:` frontmatter of each `~/.claude/agents/*.md` | They are loaded on EACH invocation of the `Task`/`Agent` tool (not only when you use them). |
| **MCP servers** | The tool schemas of each server (`~/.claude/settings.json` + `<cwd>/.mcp.json` + detected Anthropic Connectors) | Each tool schema costs ~500 tokens. A server with 25 tools costs more than ALL your skills. |
| **CLAUDE.md chain** | `~/.claude/CLAUDE.md` + `CLAUDE.md` from cwd up to home | It is loaded whole. Verbosity costs. |

## What it does NOT measure (yet)

- **Engram observations at SessionStart**: they rotate according to recent content, hard to estimate.
- **Body of skills/agents**: it is only loaded if the agent actively invokes them, it is not fixed overhead.
- **Claude Code's own system prompt**: out of scope (not editable by us).
- **The user's message + the conversation history**: that is the "real use" of the window, not the harness's overhead.

## How to interpret the report

### Typical TYCON v1 case (measured 2026-05-23 in a real session)

```
harness overhead: ~69,402 tokens (35% del presupuesto de 200K)

Breakdown:
  Skills (158):       7,596 tok   11%
  Agents (26):        2,503 tok    4%
  MCP servers (10):  57,500 tok   83%  ← biggest lever
  CLAUDE.md (1):      1,803 tok    3%
```

(«35% del presupuesto de 200K» is 35% of the 200K budget.)

**Reading**: MCPs are 83% of the overhead. Any optimization on skills/agents is marginal — the real lever is in the MCPs.

### Typical MCP heavy hitters

The following are **Anthropic Connectors on by default** that you probably do NOT use for TYCON:

| Server | Tools | Tokens | TYCON verdict |
|---|---|---|---|
| `claude_ai_Wix` | 19 | ~9,500 | ✗ irrelevant (Espinillo2 separately uses Wix, not Bizuit plugins) |
| `claude_ai_Gmail` | 13 | ~6,500 | ✗ irrelevant (you do not handle email from the agent) |
| `claude_ai_Gamma` | 8 | ~4,000 | ✗ irrelevant (occasional slides, not daily) |
| `claude_ai_Google_Calendar` | 8 | ~4,000 | ✗ irrelevant (calendar outside the dev workflow) |
| `claude_ai_Google_Drive` | 8 | ~4,000 | ✗ irrelevant (specs live in the repo) |
| `chrome-devtools` | 25 | ~12,500 | — neutral (useful for frontend debugging; evaluate whether you use it every session) |
| `engram` | 13 | ~6,500 | ✓ core (persistent memory) |
| `codegraph-{backend,frontend}` | 9 each | ~4,500 each | ✓ core (TYCON code index) |

**Recommended cut**: disconnecting the 5 Anthropic Connectors marked `✗` frees ~28,000 tokens (40% of the overhead). You go down from 35% → 20% of the 200K budget used by the harness.

## How to disconnect an Anthropic Connector

These do NOT live in `settings.json` — they are connectors managed from **claude.ai**:

1. Open [claude.ai/settings/connectors](https://claude.ai/settings/connectors) (or from the app: Settings → Connectors).
2. Look for Wix / Gmail / Gamma / Google Calendar / Google Drive.
3. Disconnect the one you do not use.
4. If you need it later (e.g. to write an occasional email), you reconnect it when you need it.

**Trade-off**: reconnecting takes 30s. Having 5 connectors on that you do not use costs you 28k tokens in EVERY session. The math works out.

## Trimming long descriptions (secondary low-hanging fruit)

For your own skills/agents (not built-in), the healthy target is **<200 chars** in `description:`. More than that indicates you are putting long examples or explanations of how it works — that goes in the body, not in the frontmatter.

Typical top offenders (see `--verbose` for the full list):

- `tycon-pipeline` (783 chars) — a banner with 3 paragraphs of when to invoke.
- the time-tracking skill (575 chars) — a description with inline examples.
- Anthropic built-in: `xlsx`/`docx`/`pptx`/`pdf` (>700 chars each) — do NOT touch those, they come like that from Anthropic.

**How to trim**: keep 1 sentence of what it does + 1 sentence of when to invoke it. Move the rest to the body of the SKILL.md. Savings per skill: ~50-150 tokens. Total: ~1-2k tokens if you trim 10-15 skills.

## Integration with the harness (roadmap v2)

- **CI gate**: add a check in `tycon-pipeline` that fails if the total overhead goes over a threshold (e.g.: 40% of the 200K budget).
- **Dashboard**: feed `tycon-retrospective-capturer` with the weekly overhead delta — detect creep automatically.
- **Pre-add advisor**: when you are going to install an MCP or a new skill, the script estimates the incremental impact.

## The MEASURED floor, and why the estimate is not enough (2026-09-17)

Everything above is an **estimate**: `chars/4`. Measured with `claude -p` on the harness's
content, it tokenizes at **3.02–3.08 bytes/token**, so the estimate stays **~30% below**.
The bias goes downwards —a red is a real red— but the number cannot be quoted as measured.

```bash
node scripts/tools/context-budget.js --measured            # + the REAL floor of the last 7 days
node scripts/tools/context-budget.js --measured --days 30  # another window
```

`--measured` reads the tokens of the **first request** of each subagent transcript
(`~/.claude/projects/<slug>/<sesión>/subagents/agent-*.jsonl`): what a reviewer loads **before
reading a file**. It returns median, minimum, maximum and the breakdown by agent type. It never prints
a transcript path or a prompt: only numbers and the type.

**Without transcripts it says «no medido» (not measured) with the reason, never 0**, and an unreadable transcript is
counted separately (`ilegibles`, unreadable) without cutting the report.

### The `CLAUDE.md` chain is followed to the end

Why: reading only the `CLAUDE.md` files and **not their `@imports`**, the tool reported
**4,724** tokens for a chain of ~276 KB, with the harness's README —235,771 bytes, 61% of a
reviewer's floor— **invisible**. In other words, the tool with which one decides what to trim from the startup
did not see the biggest item. Now it resolves them (relative, `~/`, absolute), counts **only once**
the file imported twice, and a declared import that does not exist is **listed** with 0 tokens instead of
disappearing. `harness-audit.js` gained the check «Cadena del CLAUDE.md con sus @imports < 30.000» (the CLAUDE.md chain with its @imports < 30,000)
by **importing** this count, not copying it.

## Limitations v1

- **MCP tool counts hard-coded**: the known servers (engram, codegraph, etc.) have hard-coded tool counts. New servers assume a default of 8 tools. If you introduce a new MCP, update `MCP_KNOWN_TOOL_COUNTS` in the script.
- **It does not talk to the LLM**: the estimates are heuristic (chars/4). A real tokenizer could give ±15%.
- **It does not tell user vs project MCPs apart per session**: if your `<cwd>/.mcp.json` adds 2 project-local MCPs, it adds them to the total (correct, but the report does not separate them explicitly).
- **It does not cover Claude Code plugins through `enabledPlugins`**: if an Anthropic Connector plugin contributes MCPs not seen in settings.json, we infer them with a hard-coded list.

## References

- Script: [`scripts/tools/context-budget.js`](../../scripts/tools/context-budget.js)
- Inspiration: [ECC skills/context-budget/SKILL.md](https://github.com/affaan-m/ECC/blob/main/skills/context-budget/SKILL.md)
- ECC → TYCON analysis (session 2026-05-23): what we ported and why (engram observation `Portado context-budget ECC → TYCON v1`)

> **Declared asymmetry (2026-08-23)**: this audit measures the context on the CLAUDE side (skills+agents+MCPs+CLAUDE.md of Claude Code). It has no equivalent under Codex and is not ported: Codex's context budget is managed with its own mechanisms (the 'skills context budget' warning codex itself emits).
