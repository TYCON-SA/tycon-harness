# Contract between TYCON Advisors and BMAD skills

In Spanish: [bmad-contract.md](bmad-contract.md).

This guide documents **which inputs/outputs the TYCON advisors assume** from each BMAD skill they invoke. It serves to detect **breaking changes** when BMAD moves up a version.

**Current pinned BMAD version**: `6.3.0` — it is the one of the **team's fork** (`~/SourceCode/BMAD`, its `package.json`).

**The pipeline no longer plans or implements with BMAD**: the orchestrator does those two steps. What remains of BMAD
is `bmad-code-review`, on demand, and `bmad-agent-analyst`, which a notice suggests. The other skills stay installed for whoever
uses them by hand.

**What agent-skills distributes is something else**: each `bmad-*` folder is pinned,
one by one, by commit of the BMAD repo and by git tree hash in the harness's third-party manifest,
`scripts/publishing/third-party-skills.json` (`third_party` entries with `from: bmad-code-org-bmad-method@…`), and
`tycon-create-story` and `tycon-create-epics` appear as derived (they have the team's changes). The manifest is the only source: this guide does not
repeat which BMAD snapshot it is; it is read there, and `node scripts/publishing/third-party-coverage.js` checks that the tree of
each folder is the declared one.

---

## Why this document exists

The TYCON advisors are wrappers that run **before/after** BMAD skills. They do not modify BMAD, but **they depend on its output**. If BMAD v6.4 changes:

- The format of the Dev Agent Record
- The structure of files it generates
- The names/signatures of skills
- The behavior of `approach: [EXTRACT]` vs `[ADAPT]` vs `[CREATE]`

The advisors break silently. This document is the map of **what we are assuming** so it can be checked quickly on an upgrade.

---

## BMAD upgrade workflow

When BMAD v6.4 comes out (or any new version):

1. **DO NOT run `npm install` directly** in `~/SourceCode/BMAD`. Create an upgrade branch.
2. Read the upstream changelog (`bmad-code-org/BMAD-METHOD`).
3. Review this document section by section. For each item: does the BMAD change break this assumption?
4. If there are breaking changes → fix the affected advisors BEFORE pushing the upgrade to the BMAD fork repo.
5. Run a test story end-to-end with the pipeline to detect problems not documented here.
6. If everything is OK → merge the upgrade + update this document with the new pinned version + notes on the changes.
7. Moving what agent-skills distributes is a separate, reviewed change: for each folder, the new `commit`, `path` and
   `tree` of its entry in `scripts/publishing/third-party-skills.json` (the tree is measured with
   `git rev-parse <commit>:<path>` in a clone of the origin). The installer's step replaces only what it wrote itself and
   nobody touched; nothing updates by itself.

---

## Contracts per BMAD skill

### `tycon-create-story`

**Used by**: not directly by the pipeline (the pipeline assumes the story already exists).

**Output `tycon-story-validator` assumes**:
- A `.md` file with YAML frontmatter that includes:
  - `epic`, `story`, `title`, `status`, `sprint`, `priority`, `approach`, `depends_on`
- A body with the sections: `## Story`, `## Acceptance Criteria` (with H3 for subgroups), `### Tests` (table), `## Tasks / Subtasks`, `## Dev Notes`, `## Dev Agent Record`.
- **Mary+GOLD** format according to `story-format.md`.

**Fragility**: if `tycon-create-story` changes the format (e.g. renames `approach` to `mode`), the validator gets out of line.

---

### `bmad-dev-story`, `bmad-agent-dev` and `bmad-agent-quick-flow-solo-dev`

**Used by**: nobody in the pipeline. «Armar el plan» and «Implementar» (build the plan, implement) bring their rules in `step-03-plan.md` and
`step-05-implement.md`, and a change in these skills does not affect them. They stay installed to be used by hand.

---

### `bmad-code-review`

**Used by**: optional, it can be run in Step 5 in parallel with the TYCON advisors.

**Expected inputs**: the repo's diff (detected automatically).

**Outputs**: a review report with findings classified by severity.

**Fragility**: the pipeline consolidates outputs in Step 6. If `bmad-code-review` changes its output format (e.g. goes from markdown to JSON), the Step 6 consolidator needs updates.

---

### `bmad-party-mode`

**Used by**: not in the main pipeline. Used for architectural design discussions.

**Expected outputs**: transcripts of multi-persona subagents.

**Fragility**: low — it is not a dependency of the implementation workflow.

---

### `bmad-advanced-elicitation`

**Used by**: not in the pipeline. Used for refining specs.

**Expected outputs**: structured prompts with elicitation techniques (pre-mortem, red team, etc.).

**Fragility**: low.

---

## Directory structure the pipeline assumes

The pipeline assumes the BMAD installer generates:

```
~/_bmad/
├── core/
│   └── config.yaml          # user_name, communication_language, document_output_language
└── _config/
    ├── manifest.yaml        # version: 6.3.0
    └── skill-manifest.csv   # list of available skills

~/.claude/agent-skills/
└── skills/
    ├── bmad-*/              # BMAD skills: the ones the team distributes are pinned by the third-party manifest;
    │                        # the ones a newer BMAD installer adds stay unversioned and the step does not touch them
    ├── gds-*/               # Game Dev Studio skills (v6.3.0+)
    ├── wds-*/               # Web Dev Studio skills (v6.3.0+)
    └── tycon-pipeline/      # the team's custom skill, not touched by the installer
```

**Fragility**: if BMAD v6.4 reorganizes these paths (e.g. moves skills to another directory), the pipeline does not find the skills and fails when invoking them.

---

## Naming conventions we assume

### Agent skills

| Pattern | Example | Role |
|---|---|---|
| `bmad-agent-*` | `bmad-agent-dev` (Amelia) | A persona with identity and communication style |
| `bmad-agent-quick-flow-*` | `bmad-agent-quick-flow-solo-dev` (Barry) | Quick flow |
| `bmad-*` (without `agent`) | `bmad-dev-story` | Workflow skill |

If BMAD v6.4 unifies or renames these families, Step 2 of the pipeline (which picks a skill according to `approach`) needs updating.

### Persona names

- **Amelia** → `bmad-agent-dev`
- **Barry** → `bmad-agent-quick-flow-solo-dev`
- **Winston** → `bmad-agent-architect`
- **Mary** → `bmad-agent-analyst`
- **Bob** → `bmad-agent-sm`
- **John** → `bmad-agent-pm`
- **Sally** → `bmad-agent-ux-designer`
- **Paige** → `bmad-agent-tech-writer`
- **Quinn** → `bmad-agent-qa`

The pipeline mentions Amelia and Barry by name in the steps. If BMAD renames personas, update the steps.

---

## Dev Agent Record format

The orchestrator writes it in «Implementar» (implement), and several advisors read it to correlate warnings with changes. Current format:

```markdown
## Dev Agent Record

### Agent Model Used
Claude Opus 4.7 (1M context)

### Debug Log References
- Build: `dotnet build` — 0 errores
- Tests: `dotnet test --filter "XYZ"` — N/N PASS
- Full suite: `dotnet test` — M/M PASS

### Completion Notes List
- Implementación usó pattern X por razón Y
- Edge case Z manejado con approach W

### File List
- `src/path/file1.cs` (NEW)
- `src/path/file2.cs` (MODIFIED — added method)
- `tests/path/file1Tests.cs` (NEW — 9 tests)

### Change Log
- 2026-04-18: Story implementada. Tests 9/9 PASS.
```

(The example is written in Spanish as the team writes it: 0 errors; the implementation used pattern X for reason Y; edge case Z
handled with approach W; story implemented.)

**The advisors parse this format**. If it changes in v6.4, the parsers have to be updated.

---

## Early signs of a breaking change

After a BMAD upgrade, if you see any of this while using the pipeline, it is a sign of drift:

- **An advisor reports "referenced file does not exist"** on files BMAD says it created → inconsistent File List.
- **Step 4's build-gate does not find a build command** → the framework detector may have got out of line if BMAD changed how it initializes projects.
- **Step 7 does not pause even though there are visible warnings** → the consolidated report's parser fails because of a format change in an advisor.

Any of these signs = open this document, review the contract, update whatever breaks.

---

## BMAD 7: the pilot

The harness carries one BMAD 7 version for planning only (the one the `bmad7` block pins): 13 folders, in that block of
`scripts/publishing/third-party-skills.json`. They are Mary, John, Winston, Sally, `bmad`, `bmad-facilitate`,
`bmad-party-mode`, `bmad-advanced-elicitation`, `bmad-brainstorming`, `bmad-review`, `bmad-deep-recon` and the two module
registries. It does not carry `bmad-build`, Sofia or the 7's `bmad-agent-dev`. While the pilot lasts, every other machine
stays on 6.

**Who uses it.** The machines named in `bmad-pilot.json`, in the team profile repo, next to `team-profile.json`:

```json
{ "version": "7.1.0", "machines": [{ "id": "<16-hex fingerprint>", "label": "Example Mac" }] }
```

A machine's fingerprint comes from `node scripts/lib/machine-id.js`. The file reaches each machine with the team layer.
The repo that adds it raises `requires.harness` in `team-layer.json` to this harness version in the same commit; otherwise
a machine on an older version rejects the whole layer.

**To release it to the whole team**, the machine list becomes `"all"`: `{ "version": "7.1.0", "machines": "all" }`.
Each machine turns 7 on at its next update, without listing its fingerprint. An older harness does not know `"all"`: the
same commit raises `requires.harness` to the first version that understands it. Going back is going back to the list.

**The machine cannot override it.** Only the team layer's file counts: not the machine's configuration, not a variable,
not a file in the person's home. If the machine could say it, the agent would enrol itself. **Without the file, the switch
is off** and every machine stays on 6. A broken file also leaves 6: the layer is not stacked and the installer says why.

**What the machine needs.** `uv` and a Python 3.11 or newer that `uv` can find. The installer installs them if they are
missing, without admin rights (`scripts/setup/ensure-uv-python.js`). If something is still missing, the machine stays
on 6 and says so once a day, with its package manager's command (Homebrew, winget, dnf, pacman or pipx). **Before putting 7 in
place**, the harness downloads it to its cache and runs each script once with `--help` to fill the `uv` cache, within a
time cap. If it cannot (no network, or a script that does not start), the machine stays on 6, says so and retries the
next day: a 7 without its dependencies is never left in place.

**When it changes.** On install, on update and on every "up to date" update: joining or leaving the list takes effect
without waiting for a new version. A clone (not a downloaded install) stays on 6, and says so if the list names the
machine.

**Rolling back.** For one machine, take it off the list; for all, delete the file. The harness puts 6 back from the
cache, with no network, and removes the folders only 7 has. **What a person changed by hand is never overwritten or
removed**: a folder is replaced or removed only if it holds files of the 6 or the 7 the harness put there, with no others
and none changed (some may be missing: that is how a copy cut halfway is repaired). Otherwise it stays as it is and the
installer says so. Without the pilot, the folders 6 and 7 share are repaired as always.

**What the old 6 installer left.** Before the harness shipped BMAD, the 6 installer run in the home folder left
`~/_bmad` and real `bmad-*` folders in `~/.claude/skills`, where the harness puts links. With 7 in place in the tree in
use, the up-to-date update sets them aside on its own (`scripts/setup/harness/bmad6-set-aside.js`), on Mac, Linux and
Windows, and the startup says so. It sets aside only what it can prove is the 6 unchanged: each real folder whose files
are, one by one, those of a folder with that name in the installer's hash manifest (`~/_bmad/_config/files-manifest.csv`),
and last `~/_bmad`, if its `_config/manifest.yaml` says a 6, every file matches and no 6 folder is left: it is the only
proof that a folder is the 6. First it makes a full copy in `~/.tycon/backups/bmad6-<date-time>/respaldo/` and compares
it with the original; then it writes `VOLVER.md` there, with the list and the commands to put it back (bash and
PowerShell, relative to that folder); only then it moves the original to `apartado/`, next to it. It never deletes.
What it recognizes with a changed or extra file is not set aside and is named, once, until it changes. What it does not
recognize (no `~/_bmad`, another version, a folder the manifest does not know) it neither touches nor names. If the move
fails (on Windows, a file in use), the next update retries with the same backup. With the backups folder on another disk
it copies nothing and says so. If `~/.claude/skills` is a link, it touches nothing. To go back: take the machine out of
the pilot, then run the commands in `VOLVER.md`, which remove the harness link with that name and overwrite nothing (if
the machine is still on 7, it sets them aside again). It does not look at `~/.codex/skills`.

**By hand, read-only:** `node scripts/lib/bmad-switch.js` (which version this machine gets and why) and
`node scripts/lib/uv-check.js` (whether it can run 7).


### A repo on 7: the setup

Version 7 keeps its configuration in the repo, in `_bmad/`, and builds it with its own script, which asks questions. If
each person answers differently, each copy ends up different. So a repo is set up once, with
`node scripts/tools/bmad-repo-setup.js --repo <repo root>`, and what it leaves in `_bmad/` is committed in a pull request
of that repo: that way it reaches every copy the same. It does not commit or push.

**Who runs it.** A person in the pilot, by hand, once per repo. It is run from the installed harness
(`~/.tycon/harness/scripts/tools/bmad-repo-setup.js`): from a clone of the harness it always says «this machine uses 6»,
because the pilot is decided with the installed harness. At the end it gives the command to commit `_bmad/` without
the `.user.toml` files, which belong to each person.

**If someone in the pilot uses 7 in a repo that was not set up**, 7 sets itself up, with its own questions, and offers
the cleanup of 6 and the migration. They are not accepted: stop and run this setup.

**What it answers.** Only the questions it knows: the design system, empty, and the repo topology. The topology is
«several repos» if the repo declares siblings in `repo_group` of `.tycon/advisors.yaml` (what is committed), or «one
repo» if not; `--topology monorepo|polyrepo` sets it by hand. A topology already saved in `_bmad/config.toml` wins over
`repo_group`, because 7 does not ask it again, and the script says which one stayed. A `--topology` different from
the saved one stops and says so: it is changed by hand in `_bmad/config.toml`. A question it does not know stops
everything: it is answered in a pull request to the harness, never guessed.

**What it never does.** The cleanup of 6 or the migration that moves the stories: 7's flow offers them, and the harness
does not run them.

**What it leaves in `_bmad/custom/`:**

- the output folder (`core.output_folder` in `config.toml`), the harness's planning folder. It is written before the
  setup: 7 reads it while setting up, and without it creates `_bmad-output/` in the repo. If the team already set
  another one, it stops and says so: it does not overwrite it. If the repo plans with 6 in another folder
  (`planning_artifacts` of `_bmad/bmm/config.yaml`, almost always `specs/`), it also stops without writing: with 7 set
  up, `tycon-create-epics` takes 7's folder and would stop finding the PRD and the epic map. The notice gives both ways
  out: set 6's folder by hand in `_bmad/custom/config.toml`, or move the documents to the harness's folder. With 6's
  folder, the planning control watches that whole folder (for example, all of `specs/` except the stories), not only
  `planning-artifacts/`;
- a rule for 7's agents and facilitation (`rules.toml`, between its markers: what is outside belongs to the team and is
  not touched), and a topic for the orchestrator (`knowledge/tycon-next-steps.md`). Both say that epics are cut by
  `tycon-create-epics`, stories are written by `tycon-create-story` and implemented by `tycon-pipeline`, and that what
  BMAD lacks is not installed with `npx`. A topic changed by hand is not overwritten.

**When it runs.** Only on a pilot machine, with `uv` and the version of 7 the harness pins. Otherwise it exits without
calling 7 or writing anything, and says what is missing. A second run duplicates nothing: with no pending questions it
sends no answers.

**If 7 fails halfway.** The output folder goes back to how it was, but what 7 already wrote in `_bmad/` is not undone:
the notice says what remained, that it is not committed, and that running the setup again, once the problem is fixed,
redoes it.

---

## What was measured: the plans without BMAD

No longer running the plans through BMAD could lower their quality. The first verdict of the automatic plan review was
measured in each run, before and after the change, in the log of one of the team's machines (the `plan-review` lines of
`gates.log`, grouped by run):

| | Before the change | After (up to 4/12) |
|---|---|---|
| Runs measured | 143 runs | 22 runs |
| First verdict «rejected» | 52% | 45% |

There is no decline, and the measurement closed on 4/12. The first rule compared the first verdict of three runs against
a baseline of 149 results (15% rejected) that kept the last verdict of each session, after the plan was fixed: they were
not comparable. To measure again, compare first verdict against first verdict.

---

## When to update this document

- When pinning a new BMAD version (mandatory).
- When discovering an undocumented contract an advisor assumes (add it).
- When retiring an advisor (remove its section if it was the only one depending on the contract).
