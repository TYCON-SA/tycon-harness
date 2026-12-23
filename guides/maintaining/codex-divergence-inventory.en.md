# Inventory of Claude Code ↔ Codex divergences

In Spanish: [codex-divergence-inventory.md](codex-divergence-inventory.md).

**Date:** 2026-08-15 · Deliverable of the first stage of the migration to Codex.
One row per harness piece, with its divergence category and which test case covers it.

**The three categories:**
- **① Wrapper** — same concept, different format. The translator solves it. Mechanical.
- **② Name** — same concept, different identifier. `build/equivalences.json` solves it.
- **③ Does not exist** — a decision is needed: level down, take it outside, or declare the asymmetry.

---

## Summary — the 4 findings that change the plan

1. **The names of the MCP tools change, and they break silently.**
   > ✅ **DISSOLVED for the advisors (Stage D)**: the name is fixed by THE server's LABEL
   > (`[mcp_servers.<label>]` in the profile) — replicating Claude's label the name comes out
   > byte for byte the same and the prose is not translated. Two conditions discovered when applying it: the
   > label uses only `[a-z0-9_]` (Codex sanitizes `-` → `_`) and the server carries
   > `default_tools_approval_mode = "approve"` (the default `auto` decides by annotations and without
   > them it DENIES in headless). It still holds for what does NOT go through an advisor profile
   > (CLAUDE.md, time tracking, skills).
   >
   > 🔴 **SKILLS gap closed (2026-08-24)**: for the advisors the label fixes the name and
   > the prose is not translated — but the **skills** are deployed to Codex by *symlink* (an exact copy,
   > without translation), so an MCP tool with **dashes in the NAME** (not in the label) broke
   > anyway. Example: the time-tracking MCP's tools (with dashes in the name) are from a third-party package with
   > dashes; under Codex they come out with `_` and the guard "if the tool is not there → skip" turned off
   > the tracking SILENTLY. It is not fixed with the equivalences table (it only touches advisors): it
   > was fixed with an **agnostic note in the skill's prose** (the time-tracking skill + pipeline steps)
   > that says "use the variant your session exposes, never conclude 'it does not exist' because of the separator".
   Today engram and codegraph
   arrive as a Claude Code *plugin*, and that is why their tools are called
   `mcp__plugin_engram_engram__mem_search` and the like. In Codex they run standalone → the name changes.
   **Every text that names the exact tool stops working**: 5 advisors declare it in `tools:`,
   `~/.claude/CLAUDE.md` names it in the memory protocol and in the CodeGraph block, and the time-tracking
   skill names the time-tracking MCP's tools 10 times. The agent does not find it and carries on.
2. **14 of the 20 hooks work by writing to stdout** so the tool injects it as
   context (style, blocking, tracking notices, the rebuild reminder). **It has to be verified
   that Codex injects stdout the same way** — the Stage A probe tests it on day 1 (go/no-go). If it does not
   do it, those 14 are left inert without raising an error — the harness's worst failure mode.
3. **The 5 events we use all exist in Codex** and blocking by exit 2 works the same. **The
   most critical part —the 6 hooks that block— is the most portable.** It was not obvious.
4. **The "criterion in prose" debt is concentrated in 5 advisors, not spread across 28.** The 28
   cite 286 unique rule IDs (the catalog documents 306), but the density goes from 17.7 rules per 100
   lines to **zero**. The five with the lowest density concentrate ~1,760 lines with 23 rules: there migrating
   is rewriting, in the rest it is translating.

**Global count:** ① 51 pieces · ② 9 pieces · ③ 6 pieces.

---

## A. The 20 hooks

### A.1 — Events: the 5 we use exist in Codex ①

| Event in Claude | Hooks | In Codex | Cat. |
|---|---|---|---|
| SessionStart | 4 | Exists | ① |
| PreToolUse | 6 | Exists | ① |
| UserPromptSubmit | 5 | Exists | ① |
| PostToolUse | 5 | Exists | ① |
| Stop | 3 | Exists | ① |

Codex also exposes 6 events Claude does not have in the same way (session end, before/after
compaction, permission request, subagent start/end) — an opportunity, not a problem.

### A.2 — Matchers by tool name ②

| Matcher today | Hooks | In Codex | Cat. |
|---|---|---|---|
| `*` | 12 | Same | ① |
| `Bash` | 5 (includes the 3 hard brakes) | **✅ VERIFIED 2026-08-21 (live-fire, Stage B1)**: the shell tool in Codex is literally called `Bash` and the `"Bash"` matcher matches (payload captured in `controls-bench/.bench/live-fire-codex.json`) — the 5 hooks port without a matcher change | ① (verified) |
| `Edit\|Write` | 3 | Probably `apply_patch` | ② |
| `Task\|Agent` | 1 (`on-advisor-run.js`) | `PreToolUse` with the `collaborationspawn_agent` matcher (the subagents tool; the reviewer's name travels in `tool_input.agent_type`). `SubagentStart` does not work: its payload does not bring the name. Since 2026-10-23 the pipeline's reviewers do not depend on this hook in Codex: `reviewers-run` launches them (see below) | ② |

> If a matcher does not match, the hook **never fires** and there is no error. A mandatory negative case
> for each of the 9 hooks with a matcher.
> **State 2026-08-21 (Stage B1)**: the bench (`guides/maintaining/controls-bench.md`) covers this in both
> layers — the live-fire canary watches the matcher-that-does-not-match inside each tool
> (verified in both: 5/5 events fire, the canary keeps quiet), and `--prove-detection` shows that
> a hook that does not fire comes out red.

### A.3 — Output mechanism

| Mechanism | Hooks | In Codex | Cat. |
|---|---|---|---|
| **Exit 2 (blocks)** | `safety-guard-pre.sh`, `test-scope-guard-pre.sh`, `on-pre-commit.js`, `on-atdd-preedit.js`, `on-dod-evidence-guard.js`, `on-frontmatter-write.js` | **Identical** — exit 2 with the reason on stderr | ① |
| **JSON `decision`** | `on-stop-dod-gate.js` | **✅ VERIFIED end-to-end 2026-08-23** (`live-fire-stop.js`): BOTH tools HONOR the block — the model does not close, it retries (measured with the lab's own counter of Stop events: 4 attempts in claude, ≥2 in codex) and the anti-thrashing brake escalates by itself; the benign session closes without blocks. Lab gotchas the run measured: with PROJECT hooks codex's SessionStart can fire before loading the cwd's `.codex/hooks.json` (the seed goes in UserPromptSubmit), and `--sandbox read-only` also reaches the hooks (it goes workspace-write) | ① (verified) |
| **`systemMessage`** | `on-advisor-run.js` | Exists | ① |
| **Only stdout → injected as context** | `response-style-notice.js`, `blocking-notice.js`, `response-style-meter.js`, `blocking-meter.js`, `on-prompt.js` (×2), `rebuild-before-verify.js`, `retro-staleness-notice.js`, `instinct-observe.sh`, `touch-activity.js`, `sweep.js`, `codegraph-session-hook.sh`, `engram-pre-commit.sh`, `hook-pre-edit.js`, `hook-post-edit.js`, `on-edit.js`, `on-write-collision.js`, `on-planning-artifact.js` | **✅ VERIFIED 2026-08-20 (probe 3, Stage A)**: a stdout marker of a `SessionStart` hook transcribed verbatim by the model in `codex exec` 0.149.0 — injection works. Empirical only for `SessionStart`; the official doc says the same for `UserPromptSubmit`/`SubagentStart`, and `PostToolUse` only through `additionalContext` — the bench (Stage B) verifies event by event. Operational gotcha: the hook needs trust by hash (`/hooks`) and is re-untrusted with every change to the script | ① (verified) |

### A.4 — Output limit
Codex truncates a hook's output at ~2,500 tokens. None exceeds it today; the advisors' consolidated report
can. **Cat. ②** — it is solved with the convention we already have (detail to the file, summary to the
channel), that is, Codex's limitation and the team's style rule push the same way.

---

## B. The 28 advisors

### B.1 — Declared permissions (`tools:`)

| Permissions today | How many | In Codex | Cat. |
|---|---|---|---|
| `Read, Grep, Glob` | 19 | `sandbox_mode = "read-only"` | ① |
| + `Bash` | 4 (`plugin-dotnet-conventions`, `signed-scope-audit`, `silent-failure-hunter`, `dod-runtime-checker`) | The read-only sandbox allows running; verify the scope | ② |
| + engram tools | 3 (`deferral-tracker`, `dod-runtime-checker`, `retrospective-capturer`) | `mcp_servers` per subagent — **the name changes** | ② |
| + codegraph tools | 2 (`feature-wiring-checker`, `sibling-pattern-reviewer`) | Same | ② |
| + `Write` | 1 (`retrospective-capturer`) | Requires a write sandbox | ① |

> **What is not translated:** the per-tool allowlist does not exist in Codex **for the built-in
> tools**. `sandbox_mode = "read-only"` **does not prevent** an advisor from writing: it prevents the
> write from persisting. Mandatory test case: a read-only advisor tries to write and **fails
> loudly**. Cat. ③ declared.
> ✅ **Half the asymmetry dissolved (Stage D)**: for the **MCP** tools the allowlist DOES exist —
> `enabled_tools = [...]` per server; the generator emits it with the exact tools of the frontmatter
> (verified by canary: `list_projects` was not in the model's list).

### B.2 — Model and effort ①
27 declare `sonnet`, 1 declares `opus` (`tycon-spec-first-checker`). In Codex they are declared per
subagent in its TOML — a direct mapping through `build/equivalences.json`. **✅ Table fixed in Stage C
(2026-08-21)**: `opus → gpt-5.6-terra` · `sonnet → gpt-5.6-luna` · `haiku → gpt-5.4-mini`
(slugs verified against Codex 0.149.0's `models_cache.json`).

### B.3 — Format ①
Markdown with YAML frontmatter → TOML. The system's single generator (`build/generate.js`, Stage C).
Detail: `tycon-silent-failure-hunter` declares `tools:` in square brackets and the rest without brackets —
the translator tolerates both (implemented and tested).
**✅ Mechanism verified empirically (Stage C, 2026-08-21)**: the generated `.toml` is a
Codex config-overlay deployed as `$CODEX_HOME/<name>.config.toml` and invoked with
`codex exec -p <name>` (the `-p/--profile` flag layers that file over the base config);
`--strict-config` accepts the keys (`model`, `sandbox_mode`, `developer_instructions`) and the
instructions REACH the model — the generated advisor cited `[SEC-C2]` in the canonical format
on a fixture with a hard-coded secret (~29K tokens the run).

---

## C. The 16 pipeline steps

| Step | What it uses | Cat. | How it is solved |
|---|---|---|---|
| `step-01-start` | `Workflow` | ③ | It goes outside: the Node orchestrator already exists |
| `step-02-validate-story` | `subagent_type` | ② | Codex has its own subagents; how they are named changes |
| `step-03-plan` | plan mode | ③ | **No equivalent.** Level down: a written plan + explicit confirmation |
| `step-04-approve-plan` | **`AskUserQuestion`** | ③ | Level down: a numbered question in text with a default option |
| `step-05-implement` | `Workflow` + `subagent_type` | ③/② | It goes outside |
| `step-07-reviewers` | `subagent_type` | ② | Codex parallelizes, but **only if it is asked to explicitly** → the step has to say so in so many words |
| `step-08-adversarial-pass` | `Workflow` | ③ | It goes outside — the most expensive case |
| `step-06-run-tests`, `step-09-findings`, `step-10-live-check`, `step-11-prepare-commit`, `close-work-item` | nothing specific | ① | They port directly |

**5 of 12 steps use nothing specific to Claude.** The risk is concentrated in 4.
Affected scripts: `pipeline.js`, `marker.js`, `adversarial-verify.workflow.js`, `on-advisor-run.js`.

---

## D. MCP servers and plugins

| Piece | How it arrives today | In Codex | Cat. |
|---|---|---|---|
| **engram** | Double: the `engram@engram` plugin **and** a standalone server (`/usr/local/bin/engram mcp`) | The standalone one is configured the same. **The tools' names change** when it stops coming through the plugin | ② |
| **codegraph** | Standalone server (`/opt/homebrew/bin/codegraph`), per project | It is configured the same; names to be verified | ② |
| **Time-tracking integration** | Standalone server (node) | It is configured the same. *The API key travels in clear text in `~/.claude.json` — when porting it, move it to an environment variable instead of duplicating the secret* | ① |
| **spokenly** | Local HTTP | It is configured the same | ① |
| **PROJECT CLAUDE.md** | `<repo>/CLAUDE.md`, auto-loaded by Claude Code | **✅ SOLVED 2026-08-23 without a second copy**: the installer drops in each repo with a `CLAUDE.md` a one-line POINTER `AGENTS.md` ("the rules live in CLAUDE.md — read it and apply it"); Codex loads it at startup and reads the real canonical one. It never overwrites an existing `AGENTS.md`; the dev commits it once. Before: no translation (the project rules did not reach Codex) | ③ solved |
| **PROJECT hooks (dotnet-hooks)** | `<repo>/.claude/settings.json` | **No translation**: the Codex deployer only covers the team-wide hooks of `~/.codex/hooks.json`. Under Codex the migrations brake and the automatic format do NOT exist, without an error. Mitigation: no repo has adopted it yet (2026-08-23) | ③ declared |
| **Hook trust by hash** | Interactive `/hooks` approves in Claude without friction | Codex approves BY HASH and requires it interactively; `--dangerously-bypass-hook-trust` is the only headless way and Claude's classifier stops it → that run is launched by the dev. The `trust` surface of `--parity` MEASURES it at every startup (it stops being a note: it is a number). Changing a hook's command changes its hash: the instinct recorder, which goes from `bash …/instinct-observe.sh` to `node …/instinct-observe.js`, asks for approval again once per machine | ③ declared |
| **Telegram** | **Claude Code plugin** | **The output SOLVED (2026-08-22)**: `scripts/lib/tycon-telegram-notify.sh` notifies the same from both tools — it is a command that is invoked and ends, not a server. **The input remains exclusive to Claude Code** with `--channels`, and not for lack of will: receiving requires long-polling, each update is taken by ONE single consumer, and a second one of the same bot gets a `409` from the other — that is, "fixing" it in Codex would break the channel that works today | ③ declared (only the input) |
| **chrome-devtools** | Standalone server | It is configured the same | ① |

---

## E. Session configuration

| Setting | In Codex | Cat. |
|---|---|---|
| `permissions.allow` + `additionalDirectories` | Sandbox + `approval_policy` + per-project trust. **Coarser**: there is no per-tool permission | ③ declared |
| `model` + `effortLevel` | Both exist, with other names | ② |
| `enableWorkflows` | Does not apply (it goes outside) | ③ |
| `statusLine` | Not part of the TYCON harness (it comes from orca) | — |

---

## F. Sweep of guides and skills (completed 2026-08-15)

**25 of the 33 guides mention something specific to Claude Code.** Almost all are paths (`~/.claude`,
`CLAUDE.md`, `.claude/settings.json`) — a mechanical fix. The real hot spots:

| File | What it mentions | Cat. |
|---|---|---|
| `workflow-orchestration.md` | 6 tools + 1 mcp + 11 paths — the most coupled | ②/③ |
| `advisor-rules-catalog.md` | 18 paths | ② |
| `integrations/…-tracking.md` (hours) | 16 paths | ② |
| `dotnet-hooks.md` | 12 paths (a copy-pasteable `settings.json` block) | ① needs a Codex variant |
| `codegraph-mcp.md`, `engram-workflow.md`, `README.md` | 2 MCP tools each | ② |
| `bmad-contract.md`, `agent-architecture.md`, `git-worktrees.md` | 2-3 tools | ② |

**Own skills** — the coupling is concentrated in two:

| Skill | Mentions | Cat. |
|---|---|---|
| `tycon-pipeline` | 124 `~/.claude` paths · 28 `Workflow` · 12 `subagent_type` · 12 `CLAUDE.md` · 5 codebase-memory tools | ③ — it is the harness's most coupled piece |
| the time-tracking skill | 21 paths · 10 of its MCP's tools by name | ② |
| `tycon-merge-to-main` | 6 `CLAUDE.md` · 3 paths | ② |
| `tycon-skill-scout`, `tycon-story-followup-link`, `tycon-new-migration`, `check-story-drift` | 1-6 paths each | ② |
| `tycon-story-work-item` | none | ① |

**BMAD skills the pipeline names** (the only ones that have to be checked explicitly, not the ~100; none is on the
path of a story): `bmad-code-review`, `bmad-agent-analyst`, `bmad-testarch-atdd`, `bmad-plan`.

---

## G. Criterion in prose vs rules with an ID (completed 2026-08-15)

Measurement: unique rule IDs cited per advisor / lines of the file. It is the proxy for how much criterion
is codified (portable) versus how much lives in the prose (it has to be rewritten).

**The 28 cite 286 unique rule IDs; the catalog documents 306.** But the distribution is what
matters:

| Advisor | Lines | Rule IDs | Density | Reading |
|---|---|---|---|---|
| `tycon-retrospective-capturer` | 143 | **0** | 0.0 | All the criterion in prose |
| `tycon-signed-scope-audit` | 141 | 2 | 1.4 | Same |
| `tycon-feature-wiring-checker` | **582** | 8 | 1.4 | The biggest file with the fewest rules |
| `tycon-spec-first-checker` | **445** | 8 | 1.8 | Same |
| `tycon-e2e-realness-checker` | 299 | 6 | 2.0 | Same |
| …the rest (23 advisors) | 79-357 | 7-24 | 3.5 - 17.7 | Translating is enough |
| `nextjs-app-router-security` | 79 | 14 | **17.7** | The best case: almost everything codified |

**Consequence for the plan:** principle 3 (taking criterion out into rules with an ID) is not work for the
28 — it is work for **5**, which add up to ~1,760 lines with 23 rules among them all. That is where migrating
means rewriting; in the other 23 it means changing the wrapper. That work has value of its
own even if the migration stops: today those 5 advisors cannot be audited against the catalog.

---

**Why this inventory exists:** a half-hour survey is not enough as the basis of the migration
plan. The failure mode of an incomplete inventory is exactly the one
the harness already fights: a control that does not fire looks the same as a control that came out clean.


---

## The shell's working directory between calls (2026-08-27) — ③ asymmetry DECLARED

**Claude Code**: the `cd` of one Bash call **persists** into the next. **Codex**: it does not — each
call starts at the project root (verified live: `cd /usr` and then `pwd` answered the
root). Why it matters: after a previous `cd`, a listing with a relative path looks at another folder and
returns empty without an error.

**Resolution**: it is leveled towards Codex's behavior, with the canonical variable
`CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1` that the installer writes in the `env` block of
`settings.json`. Codex needs nothing. **No debt remains**: after the variable, both tools
behave the same, and the control that depends on knowing the directory (`missing-path-notice.js`)
resolves relative paths correctly in both — without the variable, in Claude Code that control
would resolve against a directory that is not the shell's.


---

## The hooks' stdout as a channel to the model — PARTIALLY VERIFIED (2026-08-27)

The inventory said *"14 of 20 hooks depend on stdout being injected as context, unverified"*.
The verification came the expensive way: a new control (`missing-path-notice`,
PostToolUse·Bash) was born INERT — it ran, it printed, and the agent never saw it. Against Claude Code's official
doc:

- **stdout is injected into the context ONLY in** `UserPromptSubmit`, `UserPromptExpansion` and
  `SessionStart`. In the rest (PostToolUse included) it goes **to the debug log**.
- The PostToolUse channel that DOES reach the model: **stderr with `exit 2`** (the tool already
  ran — it does not block, it only makes the notice visible).

Fixed the same day (stderr + exit 2): `missing-path-notice.js` · `retro-pending.js` (the
push-to-main log) · `unpushed-work-notice.js` (the shout when promoting to main). The
`unpushed-work-notice` notice of **SessionStart stayed on stdout on purpose** (just like `dev-behind-main-notice`, which
only runs in SessionStart and in both tools) — there stdout is the right
channel, and the bench caught the error of "fixing" it too (exit 2 in SessionStart would break the
startup). **Also verified in Codex** (2026-08-27, the same afternoon): `live-fire.js` added a probe of the
stderr+exit2 channel (a second PostToolUse entry that emits its code on stderr and exits 2) and
BOTH tools repeated the token — the channel of the migrated notices works in both, and the
contract was measured, not bet on. On the way the run re-confirmed the rest of table E3
(SessionStart/UserPromptSubmit inject stdout · PreToolUse injects in neither · PostToolUse
injects through the `additionalContext` envelope). Evidence: `.bench/live-fire-claude.json` and
`.bench/live-fire-codex.json`. **What remains pending**: auditing the remaining advisory hooks of the
list of 14 against this table (the ones that emit in PreToolUse are still silence in both).

## The production brake — ③ asymmetry DECLARED (2026-09-15)

**Claude Code**: the brake lives in root's **managed configuration**
(`managed-settings.d/tycon-production.json`) with the `Bash|Monitor|PowerShell` matcher, and next to it go
the **ask rules** that open the approval box for each statement.

**Codex**: it does not read that configuration nor has equivalent `ask` rules. The same hook is registered with the
`Bash` matcher (Codex does not emit `Monitor` or `PowerShell`), and on the Codex side the brake **also stops
the canonical form of the door**: with no box to back the statement, the dev runs the query.
The hook recognizes Codex by the payload's `turn_id` (the same criterion as `on-skill-invoke.js`).

**What Codex does NOT cover, said and not promised**: the per-statement approval. There the control is «production
is not queried from Codex». Bench case: `codex-frena-tambien-la-puerta` (codex also stops the door)
(`40-prod-access-guard.json`), and the divergence is declared in `adapters/codex/hooks.json`.

**A brake that fails, in Codex, stops things only with the brake installed.** With the brake installed, Codex runs it
through the same launcher as Claude Code (`/opt/tycon/node-shim.sh`, written by `build/deploy-codex-hooks.js`): if the
brake does not answer within 7 s, it stops the command. Without the brake installed, Codex calls it directly
(`node …/prod-access-guard.js`), without that clock and without `onFailure`: if the brake crashes or hangs, the command
runs; in Claude Code the same failure stops it. Said in `guides/production-with-permission.md`, «Los límites, dichos antes» (the limits, said beforehand).

**The door's firewall** (`--open-firewall` / `--close-firewall`): in Codex no rule is opened either.
Besides the box, it lacks a session-end event (its hooks are PreToolUse, PostToolUse,
SessionStart, Stop and UserPromptSubmit, and `Stop` is end of turn, not of session), so nobody would close the
rule. The brake cuts the form as it does every invocation of the door. Bench case:
`codex-frena-abrir-firewall` (`40-prod-access-guard.json`). The query from a file (`--file`) does not pass in
either tool; in Codex it is cut like every invocation of the door. Case: `codex-frena-archivo`.

**Windows**: the brake is not installed there, by the owner's decision: production is touched only from a Mac with the
brake. The binary reads `%PROGRAMDATA%\ClaudeCode\managed-settings.json`, but with Claude Code the brake does not run,
because only its installer registers it, and that one is for macOS; with Codex it runs through the common Windows launcher
(`run-sh-hook.js --gate`), without a protected copy or a clock. What does run is the startup notice
(`production-notice.js`), which the `.ps1` registers and which says the brake is not installed and sends production work
only to a Mac with the brake, and the catalog's lint (`.tycon/production.json`), through the global git hooks the `.ps1`
installs in the full profile. Stated in `guides/production-with-permission.en.md`, «Only on a Mac».

## Reviewers without the CLAUDE.md — ③ asymmetry DECLARED (2026-09-19)

**Claude Code**: 26 of the 28 reviewers declare `omitClaudeMd: true` in their definition
(`agents/*.md`): when launched as a subagent they do not load the global `CLAUDE.md`, the harness's
imported README or the repo's `CLAUDE.md`. The repo's own rules reach them another way: the
`## Reglas para revisores` (rules for reviewers) section of that `CLAUDE.md`, which `pipeline.js` cuts out and pastes at the start
of the `context_file` as «reglas a verificar» (rules to verify) (`guides/reviewer-rules.md`).
`tycon-retrospective-capturer` and `tycon-dod-runtime-checker` are left without the field on purpose.

**Codex**: there is no equivalent of `omitClaudeMd`. The generator ignores the key (the flat parser of
`build/generate.js`) and the Codex reviewer **keeps loading its `AGENTS.md`** —which in the repos with
`CLAUDE.md` is the one-line pointer to the canonical one (§D)—. What **does reach both** is the
section in the context: `pipeline.js` builds it, and it is the same in both tools. The
«Límites de ejecución» (execution limits) added to the body of the 5 reviewers with `Bash` also travel to
Codex (they are in the body, not in the frontmatter).

**What Codex does NOT have, said and not promised**: the reviewer's token savings (−27% to −51%
measured in Claude Code). The detection of the repo's rules it does have, because it comes from the context.

## The wait notice — ③ asymmetry DECLARED (2026-10-17)

**Claude Code**: `wait-notice.js` is registered at six moments. The end of the turn (`Stop`) and the question to the person
(`PreToolUse` of `AskUserQuestion`, `ExitPlanMode` and the voice question) open the wait, and so does the
permission request (`Notification` with `permission_prompt`). The answer (`PostToolUse` of those three and `UserPromptSubmit`)
closes it, and `SessionEnd` closes it without notifying.

**Codex**: it is registered **only in `Stop`** (`adapters/codex/hooks.json`). Codex does not have the option box nor the
plan approval as tools, nor the `Notification` event. The end of the turn does open the wait, and the deadline
process decides the same as on the Claude side, counting the thread's real records.

**What Codex does NOT cover, said and not promised**: the notice for a permission request, and the immediate close of the wait
when the person answers. With no `UserPromptSubmit` registered, the deadline process detects the return through the thread:
it closes with `answered` or `kept-working` and does not notify. Case: T19 of `scripts/tests/wait-notice.test.js`.

In both tools it starts turned off: it is registered only with `TYCON_WAIT_NOTICE=1` (on the Codex side, the deployer
decides with the same hook list as Claude Code).

## The quote of the plan approval (ESC-C6) — ③ asymmetry DECLARED (2026-10-22)

**Claude Code**: the safety brake reads the saved conversation and stops `marker.js complete-step approve-plan
--approved "<cita>"` (quote) (and `--mockup-approved`, `approve-mockup --approved`) if the quote is not in a message from the
person, nor is the option they chose in the question with options, nor was relayed by the designated session.

**Codex**: it does not keep a conversation the brake can read. ESC-C6 **does not look** and leaves the
`sin-conversacion` (no conversation) record in `frenos.jsonl`, as before the rule. Stopping there would leave Codex unable to approve any plan,
because there is nowhere to take the quote from.

**What Codex does NOT cover, said and not promised**: that the approval's quote is the person's. Cases: T12 of
`scripts/tests/safety-escape.test.js` (without a conversation it passes with the record), and in the controls bench
`esc-c6-cita-inventada-frena` (an invented quote stops; skipped under Codex, with its reason) and `esc-c6-sin-conversacion-no-mira` (without a conversation it does not look).

## The guides index in the AGENTS.md — ① solved (2026-10-22)

**Claude Code**: the global `CLAUDE.md` loads the guides index (`INDEX.md`) with an `@` line, which Claude Code expands
at startup.

**Codex**: it does not expand the `@` lines of the AGENTS.md: it reads them as text. Measured over 319 Codex sessions in one
week, the index never reached its context. That is why the harness writes the **whole** index inside the
`harness-index` block of `~/.codex/AGENTS.md` (`scripts/setup/agents-md-blocks.js`), below where the harness is and where
the skills are, and never copies a line that starts with `@`. Codex's 32 KiB cap applies to the project's AGENTS.md files,
not to the one in its folder: a 41,717-byte global AGENTS.md was read in full (Codex 0.162.1, with a
keyword at the end). Cases: `IndiceEntero_VaAdentroDelBloque` and `IndiceConArroba_NoEscribeImport` of
`scripts/tests/agents-md-blocks.test.js`.

## The pipeline launches the reviewers — ① solved (2026-10-23)

**The case**: the Ollama lab of 2026-10-22. With Claude Code, three models run the 10 steps or nearly; with
Codex, only one. Under Codex the «Revisores» (reviewers) step asked the model to launch each reviewer as a separate agent, and a
model that does not use that tool launched none: `check-count` had nothing to count.

**Claude Code**: the reviewers go with `Agent(...)` and the `on-advisor-run.js` hook records them. No changes.

**Codex**: the step runs `pipeline.js reviewers-run` (`lib/codex-reviewers.js`): each reviewer of the set is a separate
`codex exec -p <revisor>` process, with input closed, the same window (4; 2 with the adversarial pass in flight) and the
model of the marker's session (`start --codex-session`). When each one finishes it leaves the same record as the hook
(`recordLaunch`, shared), plus `launcher`, `exit` and `report`; `check-count` only counts the ones that exited 0 with their
report. Cases: `skills/tycon-pipeline/scripts/tests/codex-reviewers.test.js`.

## The closes read the harness's evidence — ① solved (2026-10-23)

**Claude Code**: the check of «story claimed without a story» and the implementer's model read the conversation.

**Codex**: it does not let it be read, and both were left undecided. Now the claim comes from the last message the
close event brings (both tools send it), the written `.md` files of the edits log and of the marker, and the
implementer's model from the marker (`start --session-model`); the conversation only adds. Without any of that: «no
medido» (not measured), never an invented verdict. When the turn closes, if the message claims a close and the marker has open
steps, a line comes out that names them (a notice; the brake is still the one of «Preparar el pull request», prepare the pull request). Cases:
`skills/tycon-pipeline/scripts/tests/closing-evidence-codex.test.js`.

**What it does not cover, said**: a story written through the terminal does not go to the edits log; it only passes if the message
names it or it is the marker's.

## The `namespace` tools with Ollama — ③ asymmetry DECLARED (2026-10-23)

**The case**: `minimax-m3.1-flash:cloud` with Codex does not start: `400 invalid tool type: namespace`. Codex groups into
`namespace` tools its subagents (`multi_agent_v1`), its apps and each MCP server; some Ollama models
reject them. Measured on 2026-10-23 with codex-cli 0.162.1 and Ollama 0.16.3, with a fake Ollama that captured the request:
`-c features.multi_agent=false`, `-c features.apps=false` and a `CODEX_HOME` without MCP servers remove the `namespace`s;
`-c web_search="disabled"` is also needed (web search goes unnamed and it rejects it too). With the four, the
same model answers. `wire_api = "chat"` no longer exists in that version.

**Claude Code**: it does not send `namespace`; those models work.

**Codex**: with those models, only in that **reduced mode**: without subagents (they are not needed: `reviewers-run`
launches the reviewers), without apps, without web search and without MCP servers. The `scripts/lib/ollama-tools-probe.js` probe says
before the session whether the model accepts the full form, only the reduced one or neither. No translator is built between
Codex and Ollama.

**What Codex does NOT cover with those models, said and not promised**: the reviewers that use MCP servers (the code
index, the memory) work without them. Case: `scripts/tests/ollama-tools-probe.test.js`.

## The pull request window — ③ asymmetry DECLARED (2026-11-10), measured on 2026-11-21

**Claude Code**: the person approves the pull request, not the commit (`lib/save-brake.js`). The commit and the push of the
working branch do not ask. The pull request and the push to a shared branch stop without «Preparar el pull request» or
with the code changed since its snapshot, and otherwise they open the permission window (`permissionDecision: 'ask'`) with the
evidence.

**Codex**: it registers the same `on-pre-commit.js` (`adapters/codex/hooks.json`), and the brakes (exit 2) hold the same: a
pull request not prepared or with changed code does not go out. The question has no window: measured on 2026-11-21 with
codex-cli 0.162.1, Codex does not accept `ask`. In `codex exec` it marks it «PreToolUse Failed», and on the interactive screen
«PreToolUse hook returned unsupported permissionDecision:ask». In both cases it runs the command anyway. `deny` does stop
and shows its reason.

That is why every question from a hook goes out through `scripts/lib/hook-ask.js` (`salidaDePregunta`): in Claude Code it is `ask`, and
in Codex it is `deny` with the question's text and how to approve it by hand (the person runs the command in their
terminal). The save brake and the owner's window use it (`owner-window.js gate`, which also already denied signatures
in Codex).

**What Codex does NOT cover, said and not promised**: a person saying yes from the session before the prepared pull
request goes out. In Codex it does not go out: the person takes it out from their terminal. Cases: T18 of
`skills/tycon-pipeline/scripts/tests/save-brake.test.js` and `Pedido_EnCodex_NiegaConLaPreguntaYComoAprobarlo` of
`skills/tycon-pipeline/scripts/tests/hook-ask-codex.test.js`.

## A hook's default cap — taken from the documentation (2026-11-21)

How long each tool waits for a hook without a `timeout` in its registration, and what happens when it expires. Taken from the
documentation of each one on 2026-11-21, not measured with a run: the live measurement goes in this same inventory when
it is run. The test that a brake's own clock expires earlier uses it (`hook-failure-critical.test.js`).

| Tool | Default cap | On expiry, before a tool | Source |
|---|---|---|---|
| Claude Code | tope_s: 600 | the tool runs anyway, unless with `onFailure: block` | https://code.claude.com/docs/en/hooks («Defaults: 600 for `command`…») |
| Codex | tope_s: 600 | NO MEDIDO (not documented) | https://learn.chatgpt.com/docs/hooks («Codex uses `600` seconds for most hooks») |

(`tope_s` is the cap in seconds and «NO MEDIDO» means not measured: the test reads those cells in the Spanish inventory.)

Codex accepts a `timeout` per hook, in seconds.
