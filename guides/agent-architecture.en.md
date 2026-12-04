# Agent architecture — Advisors + BMAD

In Spanish: [agent-architecture.md](agent-architecture.md).

> Reference guide to combine BMAD skills with the harness's custom subagents in a HITL pipeline.
> The result of a round table with 5 BMAD agents + pre-mortem + adversarial red team.

---

## TL;DR

The team uses BMAD v6.3.0 to produce the specs; the pipeline plans and implements without its skills. The **advisors**
(the harness's custom subagents) are interleaved in the pipeline to apply the team's rules that BMAD does not know.

- **A single concept: `ADVISOR`** with two tags: `phase` and `severity`
- **CRITICAL blocks the merge** (not the local commit). WARNING/INFO are purely advisory.
- **5 starting Core advisors**
- **Declarative YAML pipeline per story**: core advisors cannot be excluded, optional advisors are added

---

## The problem it solves

BMAD is the canonical framework. Its 119 skills are generic. But the team has rules BMAD does not know:

- Bizuit .NET conventions (SafeQueryBuilder, IBackendPlugin, orchestrator pattern)
- The Mary+GOLD format for stories
- The engram workflow (canonical project names, sync cycle)
- Commit conventions (HEREDOC + Co-Authored-By)
- The team's React/TypeScript stack

Options to apply those rules:

1. Modify BMAD skills → **NO** (it blocks auto-update, diverges from upstream)
2. Put everything in each project's `CLAUDE.md` → **NO** (duplicates, drifts)
3. Custom subagents that run alongside BMAD → **YES** (wrappers, team-wide, versioned)

The advisors are option 3.

---

## A single concept: ADVISOR

A single type of subagent with two tags:

### `phase`

Where in the workflow it runs:

| Phase | When it runs | Example |
|---|---|---|
| `pre` | Before implementing | Validate a story before «Implementar» (implement) |
| `during` / `post` | After implementing, before commit/merge | Review implemented code against .NET conventions |
| `post-commit` | After the commit (async, blocks nothing) | Capture learnings, track ignored warnings |

### `severity`

What authority its output has:

| Severity | Semantics | Behavior |
|---|---|---|
| `CRITICAL` | Hard violation of security / correctness / invariants | **Blocks the merge**. Overriding requires a justifying comment in the PR + approval from another dev |
| `WARNING` | An important rule that can have legitimate exceptions | Advisory. Reported in the consolidated report, a human decides |
| `INFO` | Useful information, telemetry, suggestions | Does not interrupt. Consumed on request or in retros |

**The block is at the merge, not at the local commit.** Devs can commit freely. The CRITICAL applies when the PR tries
to merge to main.

---

## The 5 starting Core advisors

### 1. `tycon-story-validator` (pre, WARNING/CRITICAL)

**What it does:** before implementing (in the pipeline, or with a BMAD skill used by hand), it validates the story
against Mary+GOLD:

- Complete frontmatter (epic, story, title, status, sprint, priority, approach, depends_on)
- ACs numbered sequentially and grouped with H3
- Tests table present with PascalCase names
- Files referenced in "Que existe hoy" (what exists today) **exist in the codebase** (grep-verifiable)
- The first task is a DB/state safeguard

**Severity:**
- `WARNING`: any incomplete item of the GOLD checklist
- `CRITICAL`: a file referenced in "Que existe hoy" does not exist (the dev agent is going to hallucinate over a broken
  base)

**Core advisor**: cannot be excluded from the YAML pipeline.

**Reads at runtime:** `~/.claude/tycon-harness/story-format.md`. It does not hardcode it.

### 2. `tycon-plugin-dotnet-conventions` (during/post, WARNING/CRITICAL)

> Since 2026-09-26 this reviewer —and the React and Next.js ones— **lives in the `bizuit` pack**, not in the pipeline's
> code: it enters the set through its manifest. See «Reviewer packs».

**What it does:** audits .NET code of Bizuit plugins against the bizuit pack's `bizuit-plugin-dotnet.md` guide.

- SafeQueryBuilder used (no raw SQL concat)
- Feature-based folder structure
- Orchestrator pattern: Services call Services, not Repos directly
- BizuitUserContext + UserIdResolver (no ClaimsPrincipal)
- xUnit tests named `MethodName_Scenario_ExpectedResult`

**Severity:**
- `CRITICAL`: SQL injection (raw concat of user input), ClaimsPrincipal used
- `WARNING`: structure mixing feature/layer, badly named tests, orchestrator breaking the pattern

**Core advisor** (only for .NET projects — the YAML skips it automatically in frontend repos).

**Reads at runtime:** its pack's `bizuit-plugin-dotnet.md` guide, in `~/.claude/tycon-harness/packs/<pack>/guides/` (the
pack arrives with the team layer).

### 3. `tycon-plugin-tests-coverage` (during/post, WARNING)

**What it does:** checks that the tests cover the story's ACs.

- Each AC must have at least one test that verifies it
- `dotnet test` runs green
- Coverage over new files > 75% (the team's `RULES.md` rule)
- Test names map to AC IDs (`AC1_*`, `AC2_*`, etc.)

**Severity:**
- `WARNING`: coverage < 75%, ACs without a test, a failing test

It is not promoted to CRITICAL because there are legitimate cases where an AC has no unit test (e.g. a UX AC that is
tested manually). The human evaluates.

**Core advisor** for stories with implementation tasks.

### 4. `tycon-plugin-security-basics` (during/post, CRITICAL)

**What it does:** a basic security scan over the diff.

- Secrets in code (API keys, passwords, hardcoded connection strings)
- Inputs without validation in POST/PUT endpoints
- Responses with sensitive data (emails, tokens) without sanitizing
- Use of `System.Random` in a cryptographic context

**Severity:** all findings are `CRITICAL` by default. They are things that should never be merged without an explicit
review.

**Core advisor** for every commit that touches executable code (backend or frontend).

### 5. `tycon-retrospective-capturer` (post-commit async, INFO)

**What it does:** post-merge, async, without blocking anything:

- Reads the merge's diff
- Captures decisions/learnings not documented in engram
- Correlates with warnings that were ignored in previous stories
- Tracks the `warnings_actioned_ratio` metric per advisor
- Health check: if it did not run successfully in 48 h, the post-merge hook reports it on the next PR

**Severity:** always `INFO`. It never emits to the dev directly.

**Core advisor**: cannot be excluded. It is the system's **only observer**.

#### Framing rule — "future risk" advisories

Before tying an advisory's trigger condition to a hypothetical event (e.g. *"when a third messaging provider is added,
audit..."*), **check explicitly whether the described gap is ALREADY exploitable with the system's CURRENT
topology/config**. If it is exploitable now, the advisory must be framed as a **PRESENT** risk (with a matching
severity), not a future one — even if the fix that originated it was ad hoc and of limited scope.

> **Why:** an advisory framed as *"when a THIRD messaging provider is added..."* can describe a gap that is already
> exploitable with the 2 current providers. The "future" framing delays prioritizing a risk that is present, and the
> gap can cause an incident before anyone looks at it.

---

## Reviewer packs (2026-09-26)

A **product's** or a **client's** reviewers do not live in the pipeline's code: they live in **packs**, a folder with a
`pack.json` the pipeline loads and announces. The core brings only one, turned off, the Go pack (`packs/go/`); an
organization's live in its profile repo and
arrive with the team layer. How to build your own, turn it on and examine its reviewers:
[reviewer-packs.en.md](reviewer-packs.en.md), with an example in `examples/packs/svelte-fastapi/`. The team's:

| Pack | What it brings |
|---|---|
| `bizuit` | the team's stack pack: .NET + React/Next.js on Bizuit — the conventions the team develops Bizuit plugins with (`tycon-plugin-dotnet-conventions`, `-react-`, `-nextjs-`) and the conditional reviewers of the .NET stack (SignalR hubs and clients, migrations, HTTP clients, workers, wiring), with its skills, its guides and the templates to set up a product |
| `nextjs-postgres` | the reviewers of the Next.js + Postgres stack: isolation between clients, Drizzle migrations, App Router security and sessions |
| `clients` | the sibling plugins reviewer and the one for a client's e-commerce platform adapter |

A machine that updates in the minutes between a version taking a pack out of the core and the team layer bringing it
stays without its pieces until its next start, which refreshes the layer: the layer cannot bring a pack with the name of
one the version still has.

**Why**: to publish the core those reviewers have to come out of `pipeline.js`, and taking them out by hand has the
harness's most silent failure mode: a reviewer that stops running gives no error, it gives FEWER findings. The pack
makes explicit who decides they run, and the pipeline says so on every run (`packs` in `advisors`'s output; `packs: []`
is announced as «sin paquetes instalados» (no packs installed)).

### The manifest (`pack.json`)

```json
{
  "name": "bizuit",
  "description": "El paquete del stack de TYCON: .NET + React/Next.js sobre Bizuit. …",
  "guides": ["packs/<paquete>/guides/<guía>.md"],
  "reviewers": [
    {
      "agent": "tycon-plugin-dotnet-conventions",
      "group": "base",
      "when": { "any": [
        { "detection": "csModified" },
        { "all": [ { "detection": "pluginCfgModified" }, { "no": { "detection": "tsxModified" } } ] }
      ] },
      "surface": { "paths": ["**/*.cs", "**/*.csproj", "**/plugin.json"] },
      "depth": "standard",
      "prefixes": ["DOTNET"]
    }
  ]
}
```

- **`group`**: `base` and `condicional` enter the step 5 set; `validacion` enters step 1 (with `prompt` —placeholders
  `{story_path}`, `{repo_path}`—, `model` and `note`).
- **`when`** — a **closed** vocabulary: `all` (and), `any` (or), `no`, `detection` (a `detectStack` flag:
  `csModified`, `tsxModified`, `hasNext`, `hasReact`, `pluginCfgModified`, `secretCfgModified`, `depChanged`,
  `shModified`, `codeModified`, `onlyDocs`), `files` (a regex over the diff's paths) and `added` (`{ pattern,
  extensions }`: a regex over the ADDED lines of the files with those extensions — the same criterion as the core's
  triggers). A key outside the vocabulary or a flag that does not exist make the manifest **invalid**: they are never
  evaluated as false.
- **`surface`** (`{ paths, excludePaths }` or `{ always: true }`): what re-runs the reviewer on each round. **`depth`**
  (`lean` | `standard` | `deep`): the model hint. **`prefixes`**: those of its rules in the catalog. **`needsStory`**:
  it receives the full story besides the context.
- **`siblings`** (optional, `[{ path, name }]`): the sibling plugins the reviewer bench builds in its pen for the
  siblings reviewer. What goes inside each one comes from the pack in `templates/bench-siblings.json`: a `files`
  list of `{ base, path, lines }`, with `base` `plugin` (the sibling's folder) or `product` (the first segment of its
  path), and `{{name}}` and `{{name_lower}}` in the path and the text. A pack with siblings and without that file is
  broken: the bench does not build the pen halfway.
- **`skills`** and **`agents`** (optional): folders OF THE PACK (relative to its folder, without leaving it) with its
  skills and its agents. A declared folder that does not exist is a broken pack. A reviewer is looked for first in the
  pack's `agents` and then in the root's `agents/`; the same name in both places is a broken pack. A pack's skills and
  agents are linked on the machine (`~/.claude/skills`, `~/.claude/agents`, `~/.codex/skills`) only if the organization
  turns it on, one per entry, with the usual rules (your own wins and is named); if it stops turning it on, the applier
  removes its links and says so in one line. Reader: `scripts/lib/pack-pieces.js`.
- **`claude-md-blocks/`** (optional, without declaring it in the manifest): the pack's rules that have to be **always
  loaded**, not read on demand, like the one about how to build a URL against the backend in each environment. Each
  `.md` of that folder (a single level) is written into the person's `CLAUDE.md` —and into Codex's `AGENTS.md`— as the
  block `packs/<pack>/<name>`, with the same integration and profile markers as a core block
  (`<!-- requires-integration: … -->`, `<!-- requires-profile: … -->`), while the organization turns the pack on. When
  it stops turning it on, or the pack no longer brings that file, the next sync removes the block; if it cannot be known
  which packs the organization turns on, the written block stays and a line says so. They are written by the same
  synchronizers as the core blocks (`scripts/setup/sync-claude-md-blocks.sh` and `.ps1`,
  `scripts/setup/agents-md-blocks.js`), which ask `scripts/lib/pack-pieces.js blocks --json` which packs are active. A
  pack block has no variants per tool or per style.
- **`guides/advisor-rules-catalog.md`** (optional): the catalog of the pack's reviewers' rules, with the core catalog's
  format (`guides/advisor-rules-catalog.md`: sections «## Name (paquete <p>) — `reviewer`» and one row per rule). The
  catalog readers (`scripts/lib/rules-catalog.js`) add to the core's the one of each pack the harness brings: a
  critical's banner names the rule in plain words and the pruning sees it defined. A pack's rules do not go in the core
  catalog.
- **`reviewer-notes/`** (optional, without declaring it in the manifest): the pack's notes for the **core** reviewers,
  one per reviewer: `reviewer-notes/<reviewer>.md`, with the exact name of the reviewer in `agents/`. The core reviewer
  stays neutral, and what belongs to a stack (the logger of a framework that has no `BeginScope`, the shape of a host's
  routes, the library that builds SQL with parameters) arrives with the pack. When the pack is active in the repo, each
  note enters the round's context (the shared one and the ones trimmed per reviewer), after the repo's own rules, with
  the heading «Para `<reviewer>` — paquete `<pack>`». The ones launched outside the round get it in their request: the
  story validator in «Validar la historia» (validate the story; `notas_paquete` of `pipeline.js validators`), the
  story's adversarial reviewer inside its launch `prompt`, and the «Probar en vivo» (live check) one
  (`pipeline.js reviewer-notes --agent <reviewer> --repo <repo>`, which blocks with a name that does not receive notes).
  A note says how that reviewer's rules apply in the stack: equivalents, framework exceptions, examples. It brings no
  rules with an ID of its own nor removes the reviewer's; a new rule goes in a reviewer of the pack. A broken pack is a
  note for a reviewer that is not from the core, that is from the same pack or that receives no notes (the retrospective
  one and the signed-scope one), an empty one, one larger than 16 KB, a link or a file that is not `<reviewer>.md`; what
  the operating system leaves alone in a folder (`.DS_Store`, `Thumbs.db`) is ignored. They travel with the team layer
  (`packs/<p>/reviewer-notes/*.md`, a single level). Reader: `skills/tycon-pipeline/scripts/lib/reviewer-notes.js`.
- The `name` has to match the folder. The same agent can be in two groups of the same pack (siblings: `condicional` and
  `validacion`), never in two packs nor repeated with the core.
- **The keys used to be in Spanish.** An outside pack (`TYCON_PACKS_DIR`) written with the old ones keeps working: the
  harness's loader and reader translate it when reading it (the use is recorded like any old name). An old key and its
  new one with different values in the same object is a broken pack: it blocks like any other. The pipeline's JSON
  outputs (`packs` of `advisors`, `lanzamientos` of `validators`) keep their usual keys.

### Where they are looked for and how they are restricted

- Packs: `TYCON_PACKS_DIR`, or agent-skills' `packs/`. Agents: `TYCON_AGENTS_DIR`, or `agents/` (`~/.claude/agents` is a
  link there).
- **Without packs** (the default folder absent, or empty) only the core runs: a `.cs` diff keeps tests and security,
  plus completeness and generic conditionals. It is a legitimate state (a machine without agent-skills) and it shows in
  the output. On the other hand, a **defined** `TYCON_PACKS_DIR` that points to a folder that does not exist BLOCKS: it
  is broken configuration, not «no packs». The harness's reader (`installed-packs.js`) follows the same criterion.
- **Which packs are active is decided by the organization**: `packs.default` of `scripts/lib/tycon-config.js` (`all`,
  every installed one; `none`, none; or a list, `["bizuit", "clients"]`, exactly those — variable `TYCON_PACKS_DEFAULT`
  (the list, comma-separated) › the team profile › the machine's file › `none`). It is edited in the site's
  Configuration tab, section «Paquetes» (packs), or in the team profile. For this key the team profile wins over what
  the machine chose at install: whoever wants something else on a team machine uses the variable. The team profile says
  `all`: in the team nothing changes; outside, with no profile, no pack comes active. One on the list that is not
  installed blocks, naming the folder where it was looked for. A broken configuration or a harness that cannot be found
  BLOCK like a broken pack; a harness that does not bring `packs.default` yet gives «all», as before.
- A repo can **narrow** that list with `packs: [bizuit]` in `.tycon/advisors.yaml` (`packs: []`: none, on purpose),
  never add to it. **Behavior change**: with `packs.default none`, a repo that declares an installed pack no longer
  turns it on; it blocks with «activalo en Configuración del sitio, sección Paquetes, o en el perfil del equipo» (turn it
  on in the site's Configuration, Packs section, or in the team profile). Which packs an organization uses is decided by
  its configuration, not by each repo. `pipeline.js lint-config` warns if it names one that is not installed.

### What BLOCKS (exit 2, naming file · reviewer · reason)

Unreadable manifest · key outside the vocabulary · a flag `detectStack` does not produce · agent without a `.md` in the
agents folder · reviewer already declared by the core or by another pack · a pack the repo names and is not installed
(it says where it looked for it) · a pack the repo names and the organization did not turn on (it says where it is
turned on) · a declared `skills`/`agents` folder that does not exist · an agent repeated in the pack and in the root · a
`TYCON_PACKS_DIR` defined towards a folder that does not exist. `advisors`, `smart-reloop`, `check-count` and
`validadores` block. **It never degrades to «without that pack»**: that is exactly the failure packs exist to prevent.
Loader: `skills/tycon-pipeline/scripts/lib/packs.js`.

### Who else reads the manifests

On the harness side, `scripts/lib/installed-packs.js` (discovers and parses, with the old keys translated; it does not
evaluate conditions): `harness-audit.js` requires the agent of each reviewer of each installed pack (and a broken
manifest is a failure), and `instinct-draft.js` resolves the owner of a new rule prefix. Without packs, none names them.

### Equivalence: the team does not notice the change

It is measured, not assumed: `package-equivalence.js report --base <sha>` runs the `pipeline.js` of `main` before packs
(taken out with `git archive`) and the new one with packs, over 21 built cases (each branch of the old matrix) and the
last 30 commits of each repo on the machine — the same set per group, the same round surface, the same model hints.
The test `tests/package-equivalence.test.js` compares against `main`'s **golden snapshot**
(`tests/fixtures/equivalence-main.json`, with the sha inside) to stay valid after the merge. Net:
`tests/packs.test.js`, `scripts/tests/installed-packs.test.js`.

**Inherited gap, on purpose**: a `.tsx` + `plugin.json` diff does not add the .NET reviewer (the old matrix's
«frontend only» branch did not look at the config). The manifest reproduces it because the equivalence rules; fixing it
is another story.

## HITL pipeline with advisors

### Full flow for a typical story

```
1. /tycon-create-story → story draft
         ↓
2. [tycon-story-validator]  ← pre advisor
         ↓
3. [a human approves the story]  ← HITL checkpoint #1
         ↓
4. «Armar el plan» (the orchestrator writes it)
         ↓
5. [a human approves the plan]  ← HITL checkpoint #2
         ↓
6. [implementation]
         ↓
7. dotnet build / npm run build  ← if it fails, it ends here
         ↓
8. [tycon-plugin-dotnet-conventions]  ┐
   [tycon-plugin-tests-coverage]      ├── during/post advisors in parallel
   [tycon-plugin-security-basics]     ┘
         ↓
9. ONE consolidated report adding the outputs of the 3
         ↓
10. /bmad-code-review (optional, it can cross with the 3 reports)
         ↓
11. [a human approves or asks for changes]  ← HITL checkpoint #3
         ↓
12. local commit (free)
         ↓
13. push + PR to main
         ↓
14. Merge check: is there a CRITICAL without override? → blocks the merge
         ↓
15. merge
         ↓
16. [tycon-retrospective-capturer]  ← async, does not block
         ↓
17. engram-verify post-merge hook
```

### Declarative YAML pipeline per story

Each story `.md` can include in its frontmatter an `advisors:` block that declares which optional advisors run. **The
Core ones are not listed — they always run.**

```yaml
---
epic: 2
story: "2.3"
# ... rest of the frontmatter ...
advisors:
  optional:
    - tycon-react-conventions  # added for stories that touch the frontend
    - tycon-ac-tracer          # added for stories with >5 ACs
---
```

If there is no `advisors:` block, only the Core ones run.

**The Core ones are hardcoded in the orchestrator, not in the YAML.** The story-validator fails if the YAML tries to
exclude a core one (meta-check).

---

## Consolidated report

A single output per story, not N loose reports:

```markdown
# Story <N.M> — Advisor Report

**Status**: 🟡 2 WARNING, 0 CRITICAL
**Phase**: during/post
**Advisors that ran**: 4/4 Core + 0 Optional

---

## 🚨 CRITICAL (0)
_none_

## ⚠️ WARNING (2)

### tycon-plugin-tests-coverage
- AC3 (rate-limiting) has no associated test
- Coverage of `OrderSyncHandler.cs` = 68% (threshold 75%)

### tycon-plugin-dotnet-conventions
- `LineManager.ReleaseLineIfHeldAsync` breaks the orchestrator pattern (calls the repo directly)

## ℹ️ INFO (3)
_open the full detail in `.advisors/story-<N.M>-report.md`_

---

**Severity CRITICAL blocks the merge.** WARNING/INFO are advisory — a human decides.
**Total pipeline time**: 42s
```

---

## Proliferation (anti-creep rule)

**A Core advisor is not added without evidence from the retrospective-capturer that justifies it.**

Process to propose a new advisor:

1. A mini-story in the sprint: "Advisor X because the capturer showed pattern Y in Z stories"
2. Data review: does the pattern repeat and would the advisor have found it? Yes → turn it on. No → discard it.

The **Optional advisors** (the ones each story adds in its YAML) do not follow this process — they are experimental by
nature.

---

## Overriding a CRITICAL

A CRITICAL blocks the merge. To override it:

1. A justifying comment in the PR (it cannot be empty)
2. Approval from another dev on the team
3. The overridden CRITICAL stays recorded in engram with the justification
4. The retrospective-capturer tracks the frequency of overrides — if a CRITICAL is overridden >30% of the time, the
   advisor is badly calibrated (promote to WARNING or retire)

**Expected pattern**: CRITICAL should be rare (e.g. < 1 per month). If many CRITICALs show up, the advisor is emitting
with the wrong severity.

---

## Integration with BMAD skills

### Hard rule: do not fork BMAD skills

The advisors run **before and after** implementing. They never modify a BMAD skill. That keeps compatibility with
upstream.

### Contracts with BMAD

The pipeline plans and implements without BMAD skills, so a new version does not change that path. What still depends
on BMAD is in [`bmad-contract.md`](maintaining/bmad-contract.md):

- If `bmad-code-review` changes its output, how it is consolidated has to be reviewed
- The pipeline's E2E tests in CI detect this before it reaches the devs

### When to propose an upstream PR vs a custom subagent

| Logic | Action |
|---|---|
| Applies to any project using BMAD | Upstream PR to BMAD-METHOD |
| Specific to the team (Bizuit, Mary+GOLD, engram) | Custom subagent in `agents/` |
| Duplicates > 60% of an existing BMAD skill | You probably want a config/override, not a subagent |

---

## Onboarding for new devs

Every dev new to the team must:

1. Read this guide (`agent-architecture.md`)
2. Read the 5 referenced guides (Mary+GOLD, engram, git, workflow, bizuit-plugin-dotnet)
3. First week: watch 3 full pipelines before trying one alone
4. First PR: it must go with a pair from the team

---

## Anti-patterns to avoid

1. **An advisor that "does everything"** — a single advisor with 12 rules is a glorified linter. Better 3 small advisors
   with a clear responsibility.
2. **Hardcoding the guide in the advisor** — always read it at runtime from the harness (`~/.claude/tycon-harness/`).
   If the guide changes, the advisor changes automatically.
3. **Proposing an advisor for each production bug** — security theater. If the bug is avoided with a line of code in the
   system, do it there.
4. **A "soft" advisory without any CRITICAL** — if literally nothing blocks, the system is decorative and dies by
   default.
5. **Forked BMAD skills** — it locks you on v6.3.0. If you need different behavior, a wrapper.
6. **Delegating understanding to the advisor** — the advisor detects and reports. The human decides. Never "the advisor
   decided it is fine".
7. **Adding a "tycon-azdo-pr-creator" or similar** — the `az`/`gh` CLI + a prompt do 90%. Wait until you have real pain
   before building wrappers.

---

## Cross references

- [story-format.md](../story-format.md) — Mary+GOLD, read at runtime by story-validator
- [guides/integrations/engram-workflow.md](integrations/engram-workflow.md) — used by retrospective-capturer
- [guides/git-commit-conventions.md](git-commit-conventions.md) — CRITICAL for commits without authorization
- [guides/workflow-orchestration.md](workflow-orchestration.md) — pipeline, principles, tasks/
- the bizuit pack's `bizuit-plugin-dotnet.md` guide (it travels with the stack pack) — read at runtime by
  plugin-dotnet-conventions

---


---

## The adversarial pass — observed evidence of which layer finds what (2026-08-27)

Four runs in three repos where the reproduce-or-refute adversarial pass (the `tycon-pipeline`'s «Pase adversarial»
step: hunters that EXECUTE the code + skeptics that refute) found behavior bugs that the full set of single-pass
advisors, in one or more iterations, did not see:

| Where | What the adversarial pass found | What the single-pass advisors found |
|---|---|---|
| a .NET backend | 4 correctness bugs | 0 CRITICAL |
| one of the team's repos | a real bug | shape/traceability |
| another product | a trim bug | shape/traceability |
| the same backend, another run | a 3 h shift from `ToUniversalTime()` over `Kind=Unspecified`, reproduced against the real DB | 21 invocations in 3 iterations: only shape/traceability |

**How to read this (and how NOT to).** It is observed evidence with a known selection bias — runs are recorded when the
adversarial pass finds something; the ones that find nothing leave no equivalent trace. It does NOT say "the single-pass
advisors are superfluous": they find the shape, traceability and spec debt the adversarial pass does not look for. Nor
does it make it universally mandatory: when it runs is decided by the `deep-review-gate` gate (risk-class +
`deep_review_always_paths`), which was already recalibrated with these same cases. What it DOES say: if a run is going to
cut layers for cost, the adversarial pass is the last one worth cutting — the practical difference between both layers
is that one READS the diff and the other EXECUTES the code, and the four bugs of the table were only visible by
executing.

The adversarial pass is not declared the "primary layer" with a "100% vs 0% ratio": that formulation does not hold
because of the selection bias, and because that metric requires human judgment (classifying a "behavior bug") in a
deterministic dashboard.
