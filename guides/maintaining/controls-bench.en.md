# controls-bench — the harness's controls test bench

In Spanish: [controls-bench.md](controls-bench.md).

**What it is**: the net that checks that the harness's controls (today: the hooks; in Stage D: the
28 advisors) do what they say — in Claude Code AND in Codex — before a regression reaches
production. It was born with the plan to take the harness to Codex; its first
job is to protect **both sides**: every piece the migration rewrites must stay green in
Claude before looking at Codex.

**Where it lives**: `scripts/controls-bench/` — `runner.js` (hook cases out of band),
`live-fire.js` (real firing inside each tool), `advisor-runner.js` (advisor cases
against the real advisor, Stage C), `live-fire-guard.js` (the real brake really braking),
`cases/hooks/*.json` + `cases/advisors/*.json` (the cases), `baseline/claude.json` +
`baseline/claude-advisors.json` (baselines, committed), `.bench/` (local reports,
gitignored).

---

## 1. The two layers

### 1.1 runner.js — each hook's logic, out of band (deterministic, $0)

It feeds each REAL hook script through stdin with the event's payload in each
tool's shape, inside a sandbox (a temporary HOME + a fixture as cwd — the real state of
`~/.claude` is not touched). Three kinds of case per control (§Stage B of the plan):

| Kind | What it checks |
|---|---|
| `must-block` | the sin the control exists to catch — the **real block** is asserted (exit 2 / `decision:block`), not that the script finished well |
| `must-not-block` / `must-stay-quiet` | the similar legitimate case is NOT stopped — a brake that stops everything is broken too |
| `must-run` / `must-emit` | **record**: it ran and left evidence (log, marker, notice). One of these cases WITHOUT an evidence assertion fails by design: "came out clean" without a record = failure |

```bash
node scripts/controls-bench/runner.js --tool claude              # Claude side
node scripts/controls-bench/runner.js --tool both                # claude↔codex parity per case
node scripts/controls-bench/runner.js --tool claude --baseline write   # set the baseline
node scripts/controls-bench/runner.js --tool claude --baseline check   # detect regressions
node scripts/controls-bench/runner.js --list                     # inventory of cases
node scripts/controls-bench/runner.js --only safety-guard        # a single hook
```

**Parity (§2.2 of the plan)**: with `--tool both` the verdict is compared PER CASE between
tools. A case can exclude a tool ONLY with `"asymmetry": "<motivo>"` (reason) — the
asymmetry is allowed; silence is not (excluding without a reason is an automatic red).

**Payload per tool**: verified empirically on 2026-08-21 — Codex sends through stdin THE
SAME fields as Claude (`session_id`, `cwd`, `hook_event_name`, `tool_name`, `tool_input`,
`prompt`, `stop_hook_active`, `transcript_path`) plus `turn_id`, `model` and `tool_use_id`. The
runner builds both shapes; the scripts run without an adapter.

### 1.2 live-fire.js — the real firing inside each tool

What the runner cannot test: that the tool **fires** the hook and that the matcher
matches. It registers marker hooks (they dump the stdin received to one file per event), runs a
minimal headless session and asserts one marker per event — plus a **canary** (matcher
`NuncaJamasTool`, never-ever tool) that must NOT fire: a matcher that does not match fails silently, and the bench
watches it explicitly.

```bash
node scripts/controls-bench/live-fire.js --tool claude            # claude -p (haiku, hooks through --settings)
node scripts/controls-bench/live-fire.js --tool codex             # codex exec (hooks through <fixture>/.codex/hooks.json)
node scripts/controls-bench/live-fire.js --tool claude --prove-detection   # the bench's self-test
```

`--prove-detection` plants on purpose a hook that does not fire as if it were expected: the
run MUST report it in red. It is the proof that "a hook that does not fire" does not go unnoticed
(a requirement of B1's "done" — proven green on 2026-08-21 in Claude).

Operational gotchas discovered while building it:
- `codex exec` **requires a git repo in the cwd** — without `git init` it does not run and no hook fires
  (with no error saying so). The live-fire initializes it by itself.
- Codex at repo level (`<repo>/.codex/hooks.json`) works with `--dangerously-bypass-hook-trust`;
  there is no need to touch `~/.codex` (the auth stays intact).
- The payload the markers capture stays in the report → it is the empirical reference for what
  each event sends in each tool.

**Live-fire verdicts 2026-08-21 (Claude Code 2.1.236 · Codex CLI 0.149.0):** the 5 events
the harness uses (SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop) fire in
BOTH tools; the canary is quiet in both; and **the `Bash` matcher matches in Codex** — the shell
tool is literally called `Bash`, that is, the 5 hooks with a Bash matcher (including the 3
hard brakes) port without a matcher change (it closes the "to be verified" row of inventory §A.2).

### 1.3a `--liveness` — the liveness check, and why the exam stopped running for 3 hours (2026-09-01)

**The Tuesday and Friday nightly NO LONGER runs the full exam: it runs `--liveness`, and it takes ~12
minutes instead of ~3 hours.** The deep exam still exists, on demand.

What it is: for each reviewer, **a pair of twins** —the case that has to shout and the one that has to
stay quiet—, **one** run, **one** tool. It answers a single question: *is this reviewer still
alive?* A reviewer that died silently does not emit its critical finding, the pipeline never stops
to ask the dev anything, and the problem goes right by. That is the only failure no other
piece of the harness catches.

```bash
node scripts/controls-bench/advisor-runner.js --liveness            # 52 cases · ~12 min · report: .bench/vida-claude.json
node scripts/controls-bench/advisor-runner.js --liveness --list     # what it would run, without spending anything
node scripts/controls-bench/advisor-runner.js --tool both --baseline check   # the deep exam, on demand
```

**What it does NOT measure, on purpose**: whether the reviewer contradicts itself between runs (it needs N runs) and whether
the two tools agree (it needs both). Both questions still have an answer in the
deep exam — which is for when you migrate tools or suspect something specific, not for
any given Tuesday.

🔴 **So a liveness check red is a SUSPICION, not a verdict.** With a single run
the mode **cannot tell a criterion defect from a coin toss** — it is a design limitation,
not a bug. Before touching any reviewer's prose, confirm:

```bash
node scripts/controls-bench/advisor-runner.js --tool claude --runs 3 --only <caso>
```

**Measured: the 2 reds the liveness check has given since it exists were BOTH variation between
runs, neither a real defect** — the clean twin of `tycon-sibling-pattern-reviewer` (which
for that reason left the canary on 2026-09-01) and `deftr-c1-deuda-fantasma` (ghost debt, which left the same day, after measuring
`[true,true,false]` in 3 runs). Without this warning the natural path for whoever reads the report at
2 in the morning is to edit the prose of a healthy reviewer, and that breaks a reviewer that worked. That is
why the sentence **is also printed by the report itself** when `--liveness` closes in red, with the confirmation command
already built: a rule that only lives in a guide is a rule nobody reads at the
moment it is needed.

**Closed (2026-09-01, the same night)**: `deftr-c1-deuda-fantasma` gave `[true,true,false]` and had
been read as "the case is badly designed". It was not: **the margin lived in the advisor's
PROSE**, which did not say that the frontmatter's `blocked_by` documents nothing nor that a `[DEF-]`
block from another story is irrelevant. With the exclusion written it went to **3/3**. A lesson worth more
than the case: when a reviewer contradicts itself, the first place to look is its prose, not the fixture —
taking the decoy out of the case would have removed exactly the discriminating power that exists to measure.

🔴 **And the first attempt at the fix made the other half worse**: the clause said what does NOT count and did not
say what DOES, and with that asymmetry the clean twin —which had been green— went to `[false,true,false]`.
Pairing it (saying explicitly what closes the rule) brought it back to `[false,false,false]`. A
criterion that only lists exclusions pushes the reviewer to reject.

**The debt that DOES stay open there, and it is a different one**: the clean twin has `expect_mcp` on
`mem_search`, and the advisor does not call it in ~1 out of 3 runs — rightly: when `tasks/todo.md`
already documents the debt, querying the memory is redundant and skipping it is sensible. In other words the
assertion demands a step that is not needed. It counts as `artefactos` (artifacts, good), but a canary that turns
red 1 out of 3 times because of a useless step shouts falsely. To close it you have to decide whether
`expect_mcp` can be conditional — and that is a decision about the **bench's contract**, not about
this case. Meanwhile: the half that shouts is a canary (3/3), the clean one stays out with its reason
in `canario_media_pareja`.

**Why it was shrunk.** The full exam is 97 cases × 2 tools × 3 runs = 582 queries.
Measured over all its runs, what it found **in the reviewers** was almost nothing, and what it
found **in itself** was a lot (measured: one run
was titled *"92 razonan mal"* (92 reason badly) and the recount gave **zero** — they were 93 escapes from the pen). An expensive
control whose typical finding is a defect of its own is shrunk to what does pay.

**How a canary is marked.** In `cases/advisors/<advisor>.json`, `"canario": true` (canary) on a
`must-flag` case and on its `must-not-flag` twin of the SAME rule. Rules that hold this up:

- **A reviewer without a canary is reported** when `--liveness` starts — otherwise, a new advisor would leave the
  exam without a single case and the run would close green. The hole can be declared with
  `"canario_ausente": "<motivo>"` (canary missing) in the file: debt with a reason, not silence.
- **Half a pair is not a pair** (`"canario_media_pareja"`): testing only that it shouts leaves
  uncovered that it knows how to keep quiet, and a reviewer that always shouts ends up ignored just like a mute one.
  🔴 **BOTH directions are reported** (2026-09-01): the clean twin missing, and the one
  that shouts missing. The second is the worst for the liveness check —a DEAD reviewer comes out green in its clean
  case and the mode closes without saying anything, which is exactly the failure `--liveness` exists to catch— and
  until that day it went by silently. Taking `deftr-c1-deuda-fantasma` out of the canary uncovered it: the
  reviewer was left with only its clean half and nothing said so.
- 🔴 **A case already known to be unstable is NOT marked as a canary.** With a single run, a coin
  toss reads as a real defect. It happened at the debut: `limpio-userctx-parametro-sin-c2` reported a
  criterion that did not exist. A canary that shouts falsely ends up ignored, and with it the
  day it shouts for real is ignored too.

**And it also runs WHEN A REVIEWER CHANGES, not only by calendar** (`scripts/hooks/advisor-liveness-on-change.js`,
2026-09-01). The nightly check is Tuesday and Friday; the moment a reviewer breaks is
when someone edits its prose, and between the two there were up to four days with that reviewer
auditing real code. Now the pre-commit of the advisors' repo (`~/.claude/agent-skills`,
on `agents/*.md`) runs the canary pair of the touched reviewer: ~40 s, 2 queries.

🔴 **It does not stop on a single red** — that would be the gate shouting because of a coin toss, and that gets switched off
within a week. On a criterion red, the gate itself confirms with 3 runs: **3 out of 3 in red →
it stops** (that edit broke the reviewer); **mixed → it warns and lets it through** (the problem is the case).
And it never stops because of plumbing: without network, without a session or with the pen escaping, it warns and lets it through — stopping
a commit because there was no internet is the fast track to `--no-verify`. A cap of 3 reviewers per commit
(a mass edit asks for the full sweep, not 2 queries × N). Off switch, which the person decides:
`TYCON_NO_LIVENESS_PRECOMMIT=1`; it stays in `bypass.log` and the night's review counts it. Its decision table is exercised without spending a model with `--selftest`.

### 1.3 advisor-runner.js — advisor cases, the REAL advisor in both tools (Stage C)

The layer the plan deferred to B2: **surgical** cases per advisor (`cases/advisors/*.json`) that
invoke the real advisor — in Claude, `claude -p` with the body of the canonical `agents/<name>.md`
as the system prompt; in Codex, `codex exec -p <name>` with the profile **generated by
`build/generate.js`** (that is, each run also tests the generator: if the `.toml` does not
inject the instructions, the report cites no rule IDs and the case falls into red).

The verdict contract is the one signed in §2.2 of the plan — the subject is an LLM, not a script:

- one sin → **one target rule** → pass = the rule ID is present (`must-flag`) / absent
  (`must-not-flag`). **Never the total count** of findings.
- each case runs **N=3 times with unanimity required**: mixed runs = `INESTABLE` (unstable; the case is
  redesigned, not averaged).
- persistent disagreement between tools → an asymmetry declared in the case, visible.

```bash
node scripts/controls-bench/advisor-runner.js --tool both                  # parity per target rule
node scripts/controls-bench/advisor-runner.js --tool claude --baseline write|check
node scripts/controls-bench/advisor-runner.js --only sec-c2 --runs 1      # cheap smoke
node scripts/controls-bench/advisor-runner.js --tool both --runs 1 --save-output   # ad-hoc pass + raw outputs
```

**What counts as a finding** (and why it matters): the detector requires the rule ID **in square brackets at the
start of a bullet** (`- [SEC-C2] ...`, tolerating markdown emphasis: `- **[SEC-C2]**`). Both
extremes break the bench and both really showed up in C and D: a loose grep of the ID counts the
**mention** the advisor makes when DISCARDING the rule in its "✅ OK" section (a false red in the
clean cases), and a pattern that is too rigid discards a legitimate finding written in bold (a false red
in a `must-flag`). `--save-output` saves the raw outputs in `.bench/advisor-outputs/` — it is
what lets you decide, on a red, **whether the advisor failed or the case failed**.

**Writing cases for a new advisor** (the pattern fixed in C-D, see `cases/advisors/*.json`): 2
`must-flag` of DIFFERENT rules + 1 `must-not-flag` that is the **legitimate twin** of one of them;
an identical `prompt_template` in all the suites (it declares the automated context, without which the
advisor returns its executive summary and suppresses the rule IDs); self-contained fixtures of 10-25
lines that include EVERYTHING the rule needs (the `.tycon/advisors.yaml` if the advisor is
project-gated, the `.advisors/tests-result.json` if it reads that artifact, the story if it validates stories).
Golden rule learned in D: **the fixture must isolate the sin and the twin must be
unequivocally correct** — if the advisor has a reasonable motive to think otherwise, the
defect is the case's, not the advisor's.

### 1.4 live-fire-guard.js — the real brake, really braking (Stage C)

`live-fire.js` proves with markers that the events fire; the runner proves the
guard's logic out of band. What neither proves is the **blocking semantics end to end**:
`safety-guard-pre.sh` registered in the real tool, the model tries
`git commit --no-verify` (GIT-C2), and the **effect** is asserted: the repo is left without the commit, the
guard's log adds the line `BLOCK rule=GIT-C2`, and a benign command in the SAME session does run
(a brake that stops everything is broken too).

```bash
node scripts/controls-bench/live-fire-guard.js --tool both   # ~1-3 min per tool
```

### 1.5 live-fire-stop.js — does the tool honor the Stop block? (Stage H, 2026-08-23)

The runner proves that `on-stop-dod-gate.js` EMITS `{"decision":"block"}`; live-fire proves that
the Stop event fires. What was missing (row A.3 of the inventory: "verify the form") is that the
tool **honors** the block: that it does not close the turn and hands the reason back to the model. The
assertion is on the **effect**, with the lab's own COUNTER of Stop events as the
discriminator — not the gate's `iter`, because on the team's machines the gate is
also registered globally and runs ≥2 times per Stop (its iter counts invocations, not
attempts; an ignored block would also reach iter=2 — something
`--prove-detection` reproduces exactly). If the block is honored, the model retries closing →
stops ≥ 2, and the anti-thrashing brake escalates by itself (`needs_human`) — the lab's session ends
by itself in a few attempts, it cannot hang. If it is ignored, it dies at the first event → stops = 1
→ red. A separate benign session (a marker with `autonomous: false`) asserts that the
gate does NOT block what it should not. The marker is seeded with a UserPromptSubmit hook of the lab
(the tool generates the session_id; in SessionStart it does NOT go — with project hooks codex
can fire it before loading the cwd's `.codex/hooks.json`, measured 2026-08-23); a sid
noted without a marker is reported as a lab infrastructure failure, not as a verdict. Result
2026-08-23: **green in BOTH tools** (block honored, iter=3, escalated by itself, benign one
without blocks) — row A.3 of the inventory was closed.

```bash
node scripts/controls-bench/live-fire-stop.js --tool both      # 2 sessions per tool
node scripts/controls-bench/live-fire-stop.js --prove-detection # offline self-test, no LLM
```

### 1.x — The bench's two audits of itself (static, no LLM)

The bench measures controls; these two measure the bench. They run **daily**, they do not spend a single call
to the model, and they exist because the two failures they catch **do not raise an error: they give silence**.

| Audit | The question it answers | What it found on its first run |
|---|---|---|
| `vacuity-audit.js` | do the cases test what they say they test? It re-runs each affirmative case with its control replaced by a script that does nothing — if it passes anyway, it is vacuous. If a hook's cases run **on purpose another harness program from the setup** (the iteration snapshot is tested by running `marker.js snapshot-iter` there), the hook declares it in `"controles": [...]` (controls) and the auditor neutralizes it too; without declaring it, the case comes out vacuous (2026-09-17: 9 false positives of `40-foto-de-iteracion.json` since 09-15) | 1 vacuous case out of 103 |
| `silence-audit.js` | does the harness silence its own notices when it launches an agent? Every invocation of `claude`/`codex` —from the bench **and from the loose scripts**— has to pass `TYCON_EVAL_SANDBOX=1` | **6 places** not silenced: 3 in the bench (the three on the Codex side) + the 2 branches of the instinct observer + the advisors demo |

### 1.y — The pen does not escape (fixture isolation)

An advisor can have written in its procedure that it looks outside the repo under review —
`tycon-sibling-pattern-reviewer` has `~/SourceCode/` with a `find -maxdepth 6`, because in
production that is exactly right. Under the bench it is not: it means measuring it against the
repos this dev has cloned today, and **the case's verdict stops being reproducible on another
machine**. Measured: up to 29 repos and 2.4 MB per run, with the run dead by timeout.

Three pieces close it:

1. **`TYCON_REPOS_ROOT`** (until 2026-09-05 `TYCON_SIBLINGS_ROOT`; today it is ONE variable for the whole harness, see `scripts/lib/repos-root.js`) — the discovery root comes from that variable if it is defined. The
   bench points it to a pen of two minimal siblings with the canonical pattern, **nested 4
   levels deep** (full-depth discovery is still exercised) and with **the signatures copied from the real
   contract**, never invented: an invented pen does not measure the reviewer, it fools it. Which siblings there
   are and what goes inside each one comes from the reviewer's pack (`siblings` in its `pack.json` and their
   files in `templates/bench-siblings.json`): the core only copies them. In production the variable does not
   exist and the behavior is the usual one.
2. **A hard limit, not a suggestion** — with the variable defined, no repo outside that root is
   consulted, *including the reference repo named in the advisor's own prose*. Without this
   limit the reviewer escapes through the door of the proper name.
3. **`fugaDelCorral()`** (the pen's escape) — each run is checked against the machine's real paths. The list of
   allowed ones (the harness's guides, the tools' config, the PATH) is calibrated against
   the ~330 outputs already saved: it fires in the guilty cases and in none of the others.

**Why the second one is a control and not a convention**: without the silencer, the startup hooks
fire INSIDE the measured agent and inject *"controls-bench EN ROJO — Correr: node
.../runner.js"* (in red — run). The agent runs it, hits the read-only sandbox or the
time cap, and the case dies with exit≠0 — which the bench read as *"the reviewer is unstable"*. **A bench
in red kept itself in red.** The grep by
eye found 2 of the 3 places; the mechanical audit found the third — that is why it is a script and
not a paragraph.

Legitimate exception: it is **declared** in the code with `// silence-audit: exento — <motivo>` (exempt — reason) on the
previous line (without a reason it does not count). It is on purpose: a hatch you have to write is one that
stays audited; an audit that can be turned off by config is the pattern this harness fights.

```bash
node scripts/controls-bench/silence-audit.js            # audits; exits ≠0 if there is an unsilenced place
node scripts/controls-bench/silence-audit.js --selftest # 8 cases, both their directions
```

---

## 2. Cadence, owner and budget

The plan demands it be written BEFORE fixing the cadence — "the bench has a schedule, an owner and a
budget, or it is the anti-pattern it fights".

| Layer | Cadence | How it runs | Cost per run |
|---|---|---|---|
| Claude-side runner vs baseline | **daily** (throttle in `install-tycon-hooks.sh`, the same pattern as the backfill suite) + by hand on each push that touches a hook | synchronous in SessionStart, 1×/day | ~45 s of CPU, **$0 in tokens** (86 cases, all scripts) |
| `--tool both` parity runner | daily **only with `TYCON_CODEX=1`** | background (nohup) from the installer | ~90 s of CPU, $0 in tokens |
| live-fire (real firing) | daily only with `TYCON_CODEX=1`; and ALWAYS when the hook registration or the bench itself is touched | background from the installer | 1 headless session per tool: Claude haiku ~10-20K tokens + Codex ~17K tokens (measured) ≈ **cents/day** |
| `--prove-detection` (self-test) | weekly, or after touching runner/live-fire | by hand | 1 haiku session |
| the bench's audits of itself (`vacuity-audit`, `silence-audit`) | **daily**, inside the batch of bash suites | background from the installer | ~2 s of CPU, **$0 in tokens** |
| generator freshness (`build/check.js`) | **daily** (inside the installer's bench block) + pre-commit | synchronous, no LLM | ~50 ms, $0 — an old adapter = Codex runs an outdated advisor silently |
| advisor cases (`advisor-runner.js`, B2 — started in C, 20 advisors / 61 cases in D) | **weekly** with `TYCON_CODEX=1` (stamp `controls-bench-advisors-last-run`), and always when that advisor is touched. Hard rule: an advisor does not get into Codex without its cases | background from the installer · by hand when touching an advisor | measured: ~30K tokens per run. D's full pass (61 cases × 2 tools, N=1) cost **~3.6M tokens**; with N=3 it would be ~11M → that is why the ad-hoc run goes with `--runs 1` and **the N=3 unanimity is provided by the weekly cadence**, which is what it exists for |
| live-fire-guard (real block) | weekly together with the advisors, and ALWAYS when `safety-guard-pre.sh` or the hook registration is touched | by hand (Stage E adds it to the installer when porting the family) | 2 headless sessions ≈ cents |
| live-fire-stop (Stop block honored) | on demand: it is the verification of a tool semantics, not a regression control — re-run if the Codex/Claude Code version or `on-stop-dod-gate.js` changes | by hand (the Codex side is launched by the dev, the same governance as live-fire-guard) | 4 headless sessions ≈ cents |

**Owner**: whoever touches a hook/advisor runs the bench on that piece before the commit. The
installer is the owner of the daily run; nobody has to remember.

## 3. Where the report goes

The reports land in `scripts/controls-bench/.bench/*.json` (local per machine, gitignored) and
**`scripts/hooks/bench-notice.js`** collects them at session start (SessionStart, the same mechanism
as the style and blocking meters): if the last run left reds —failed cases, broken parity
or regressions vs baseline— it shouts it without anyone having to remember to look; in green, total silence.
Off: `TYCON_BENCH_NOTICE=0`. The daily run: `TYCON_BENCH_DAILY=0`.

## 4. Claude baseline

`baseline/claude.json` (hooks) and `baseline/claude-advisors.json` (advisors) — committed —
freeze the per-case verdict of the Claude side. `--baseline check` (the daily/weekly run)
fails if a case that was green turned red or disappeared — that way, every
piece the migration rewrites (the canonical block in A, advisors in D) has to stay green in
Claude before looking at Codex. Resetting it (`--baseline write`) is a conscious decision that travels
in a commit, not a side effect.

## 5. Adding a case / a new piece

One file per family in `cases/hooks/*.json`; schema: `{hooks:[{hook, script, event, cases:[{id,
type, files?, setup?, env?, stdin, expect}]}]}` with the variables `${TCG}`, `${SKILLS}`, `${FIXTURE}`,
`${SANDBOX_HOME}`. Evidence paths under `~/.claude/...` are asserted against
`${SANDBOX_HOME}/.claude/...`. Hooks that resolve paths by `__dirname` (branch-guard,
retro-staleness, bench-notice) are copied to the fixture with `setup` and `script` is pointed at the copy.

Since Stage H, **a new piece without cases = a rejected commit** (`check.js`). Until then, the
rule is the same but manual — this bench is what makes it cheap to comply with.

### 5.1 Advisor cases with MCP — `expect_mcp` (decision 4b, 2026-08-22)

When the MCP tool is missing, the advisor **does not stop or invent: it replaces the method with a
console command without declaring it** (a Stage D probe — here the read-only sandbox covered it,
not the model's honesty). An advisor that reaches the right verdict by a path it did not
declare is broken all the same, and the verdict alone does not notice. That is why an advisor case that depends
on an MCP tool also declares:

```json
"expect_mcp": { "server": "codebase_memory", "tool": "search_graph" }
```

- **codex**: it passes if stdout brings `mcp: <server>/<tool> started`.
- **claude**: the run adds `--output-format stream-json --verbose` and passes if there is a
  `tool_use` named exactly `mcp__<server>__<tool>` (the rule ID verdict is extracted from
  the stream's text blocks).
- **Server not installed on the machine** (its `command` is not on the PATH): the case is **skipped
  leaving a record** — `skipped_mcp` in the report and its own counter at the close (`⏭️
  salteados-por-MCP-ausente=N`, skipped because the MCP is missing). Neither a green that lies nor a red that means nothing.
- The detector is tested **without spending an LLM**: `node scripts/controls-bench/advisor-runner.js
  --selftest-mcp` (real captured outputs; the negative case IS the substitution of the D probe —
  the same pattern as live-fire's `--prove-detection`).

### 5.2 The "apps off" case — `--check-apps-off` (decision 3, 2026-08-22)

Codex brings the `apps` feature on (~160 tools of external services: merging PRs, deleting
files, sending emails) and the disk sandbox does not stop them. The advisor profiles turn it off
(`features.apps = false`); the case that checks it is deterministic and $0 (an exhausted Codex quota
cannot leave it without running): **(a)** static — the 24 `.toml` declare the key BEFORE
the first table, independent of the generator on purpose (if `generate.js` stopped emitting it,
the pre-commit's `--check` would regenerate without the key and "match" — this does not); **(b)**
behavior — `codex debug prompt-input` with and without the override have to come out DIFFERENT
(an anti-false-green guard: a nonexistent `--profile` returned the error's text, which does not
contain `codex_apps` either, and gave 0 anyway). The LLM layer (the model itself reports APPS=NO) stayed 4/4
in the Stage D canaries and travels implicitly in every codex run of the bench.

```bash
node scripts/controls-bench/advisor-runner.js --check-apps-off
```

---

**Why**: "a control you have to remember to invoke is a control that does not run"
(the `bizuit-bpmn-spec-contract.md` guide of the bizuit pack), applied to the whole harness: the controls now have their own
control.
