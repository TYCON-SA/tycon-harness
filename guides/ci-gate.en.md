# The CI gate — what is still checked when the commit already reached the server

In Spanish: [ci-gate.md](ci-gate.md).

**What its green light means: there are files with the right name and what the server checked by itself; the server
re-runs nothing.** Each check says its level in the output and in `--json` (`verificacion`): «verificado por el
servidor» (checked by the server), «archivo presente» (file present), «ejecución registrada» (run recorded) or «no
medido» (not measured). A ✅ does not mean «it was tested».

> **Adoption, measured on 2026-08-31** (the pilot on one of the team's products is from 2026-08-30): 13 repos of four
> products, code and specifications, and the gate watched 470 of 470 stories (33 before fixing **where** it was
> installed: trap (c), below). It is a measurement of that date, not today's state: today's is told every night by the
> adoption inventory (§«Where it is missing: the nightly inventory»).
>
> With "a single dev, always on the same machine, with the harness on", a control whose case does not exist is
> ceremony. The gate is adopted because **the team is several people, sometimes on the same project**.
>
> **Blocking from day one**, not in warning mode: in warning mode, if the gate cannot even start (a permission), the
> merge goes through anyway, looking like an installed control. "I could not even start" and "I ran and warned" are
> different results, and the warning does not tell them apart. It blocks only where the main branch requires its build
> (the branch policy in Azure, the required check in GitHub).

## What the gate does NOT solve

- **It re-runs nothing**: it does not compile, does not run tests, does not bring the app up. What ran, ran on the dev's
  machine.
- **Of what the closing evidence says, it only reads whether it declares FAIL**: evidence that says «hello» passes
  (level «ejecución registrada: no declara FAIL»), even if the run tested nothing.
- **What is written on the dev's machine has no provenance**: the authorship record and the approvals record are
  «ejecución registrada»: they have a valid shape, they do not prove who wrote them.
- **The exemption is not signed on the server**: it is required and its reason is shown (`<field>_reason`). An
  exemption without a reason warns until 2026-12-03 and blocks from that day (`exencion-sin-razon`). The owner's
  signature travels in the repo: an exemption the diff adds to a story, in any state, blocks without its line in
  `.tycon/exemptions.jsonl` (`exencion-sin-constancia`). The harness writes that line when the owner signs the
  exemption on the story; an exemption written by hand, from the console or with a patch does not carry it. The line
  does not prove who wrote it: the machine's write guards do not let it be written by hand. Each new line also carries
  the record of the owner's dialog (`constancia-sin-cuadro`, §«New records and the owner's dialog»), which is not a key
  either.
- **Evidence tied to the change does not prove the evidence is true**: it detects a later edit or evidence older than
  the code (§«Evidence tied to the change»).
- **It is opt-in per repo**: a repo without the pipeline, or without the policy that requires it, has no server safety
  net and gives no error. The nightly inventory counts it.
- **It only looks at stories that move to `review`/`done`**: a code change that does not touch a story passes (§«What
  this control does NOT cover»).

## Where it is missing: the nightly inventory

`scripts/nightly/gate-adoption/gate-adoption.js` reads through the Azure DevOps API (the organization's projects) or
GitHub's (the organization), without cloning, and gives a state per repo:

| State | What it means |
|---|---|
| `requerido` | the main branch requires a build whose YAML names `tycon-ci-gate.js` |
| `requerido-con-escape` | the same, and that YAML has `continueOnError: true`, `continue-on-error: true` or `\|\| true` on a line that is not a comment (in any step: the script does not separate steps) |
| `pipeline-sin-política` | there is a build whose YAML names it and the branch does not require it |
| `sin-portón` | no YAML names it |
| `no-aplica` | empty repo, archived or without a main branch |
| `no-medido` | the API did not answer, answered an error or a 403, or the YAML could not be read. Never `sin-portón` |

`requerido` does not prove the gate really runs: it says the branch requires a build whose YAML names it. It does not
check whether the build definition is enabled nor whether the step that names it runs.

Also, the count is of the repos the credential sees. Without a credential nothing is measured and the line comes out
`?` (GitHub would list only the public repos); a credential with no scope over the private repos leaves them out
without an error, and that cannot be detected from the API.

The per-repo detail stays in the pipeline's log; a single line reaches the daily summary, with numbers only:
`Portón de CI (repos): requerido N · con escape N · pipeline sin política N · sin portón N · no aplica N · no medido N`
(`?` if the repo list could not be read whole). It measures each repo's main branch. With Azure and GitHub at once, the
line is the sum of both; if one is missing its own, it comes out `?`. The nightly review (`production-watch.yml`) runs
it when the organization loads its parameters: `gateAdoptionAzureProjects` (projects separated by commas) or
`gateAdoptionGithubOrg`. With GitHub, the nightly build also needs the secret variable `GH_TOKEN`, with read access to
the organization's private repos.

## The version of the gate each organization downloads

The two templates of the stories repo (`stories-gate.yml`, Azure and GitHub) download the harness from `main` by
default and print the commit they used, so an old verdict can be reproduced. To pin it, one variable: `harnessRef` in
Azure, the repo variable `TYCON_HARNESS_REF` in GitHub (branch, tag or commit). Whoever pins it stays behind on the
fixes until they raise it.

## What it checks — and why only this

`scripts/ci/tycon-ci-gate.js`, 0 dependencies, no network, no model. Only what can be decided **with the repo and
nothing else**: a control that needs the session state (`~/.claude/…`), the engram database or a local server **cannot
run here**, and pretending it can would be worse than not having it.

| Check | What it catches |
|---|---|
| **Readable frontmatter** | A story whose frontmatter does not close. The harness tools do not error on that: they **skip it silently** (measured in one of the team's products: 4 stories invisible for 2 months, one hiding an evidence debt). |
| **Closing evidence** | A story that moves to `review`/`done` without its `.advisors/dod-runtime/<id>-*.md` **in the repo** (a real `.md`: the per-AC matrix, the self-audit and the manual plan do not count — 2026-09-05). It is the half of the local gate that does not depend on the session. If the code lives in another repo, the evidence is still born here: see §"Stories in one repo, code in another". Declared escape: `dod_runtime_exempt: true` + reason, which the person decides (the harness asks them for the signature `marker.js sign-file dod_runtime_exempt <story>` in any state, also when creating the story). The evidence is looked for in git (in the index with `--staged`), and of what it says only whether it declares FAIL is read (§«Known limit»). |
| **Evidence tied to the change** | In the pull request, closing evidence older than the declared code the pull request changes (`evidencia-vieja`), or a smoke ledger whose outputs or captures are not the ones it recorded (`registro-de-humo-inconsistente`). It uses the local guard's rule (`evidence-vs-commit.js`); without it, or without an answer from git, `evidencia-no-comparada`. It warns until 2026-12-09 and blocks from that day (§«Evidence tied to the change»). |
| **Reviewers record** | A story that moves to `done` without a pipeline run in the repo (`.advisors/pipeline-runs/<id>-…`). It is the pre-commit's ADVISORS-GATE in its half verifiable from the server (the other half lives in the local `gates.log`). Declared escape: `advisors_exempt: true` + reason, which the person decides (the harness asks them for the signature `marker.js sign-file advisors_exempt <story>` and leaves its line in `.tycon/exemptions.jsonl`). |

| **Memory index** (2026-09-17) | A change that leaves the engram memory half declared: entries the base branch declares and this change no longer does, or new memory files without an entry. `engram sync --import` reads the INDEX, not the folder, so a file without an entry **does not exist for the other machines and gives no error**; and a lost entry does not come back on its own. Same criterion as the commit guard (`scripts/lib/manifest-engram.js`) and the same asymmetry: what this change BREAKS blocks, what is inherited and what cannot be compared warns. It only reads something if the diff touches `.engram/`. **Here it matters especially**: it is the only thing that sees the commits made outside the assistant — the Azure web, another machine, a skipped hook. |
| **Authorship record** (2026-08-30) | A story that moves to `done` without saying **who implemented it and who reviewed it** — or saying it wrong. It is the harness's answer to the playbook's *play* "have an AI reviewer look at each PR in CI": here the review already happens before the PR and with more context, so instead of re-reviewing on the server it **verifies** that someone else did it. It blocks if: the run's `review-roster.json` is missing (from the cutoff on), if whoever implemented shows up as a reviewer, or if the file cannot be read. **An advisor with findings the record does not list WARNS and does not block since 2026-09-22**: in its two appearances it was the rule that failed and not what it watches —once with the sources the pipeline itself writes; another, with the round or the model stuck to the reviewer's name, blocking 5 healthy stories of a pull request—, and zero real catches. It is lowered and not deleted because a control whose only failures are its own ends up turned off whole with the `advisors_exempt` exemption, and then the three that do work are lost. It blocks again with `TYCON_ROSTER_NAMES=block`; the cause is tackled by choosing the reviewers' signer from the reviewers that ran, instead of typing it, and with that it is checked whether it blocks again or is superfluous. Escape: the same `advisors_exempt: true` + reason. |
| **Approvals record** (2026-10-19) | A story that moves to `review`/`done` with an **agent's approval recorded as a person's**. Each run leaves `approvals.jsonl`: what was approved (the plan, the mockup, each AC impossible to verify, the exemption of a CRITICAL), when, the commit, the type and who. Two types: **manual** (a named person, `--approved-by <email or user>`) and **automatic** (an agent with which one and its model, or a rule). What an agent approves on behalf of a person is automatic and names the delegation (`--delegated-by <person> --agent "<name> (<model>)"`); without a type or without a who, automatic «sin nombrar» (unnamed). It always blocks if a manual line names an agent, a rule, a delegation or nobody, or if the record cannot be read. It also blocks if a run that reached the reviewers **and declares recording approvals** (its `review-roster.json` carries `registro_aprobaciones`, which the harness sets since it records approvals) does not bring the record, or brings it without the plan's line. Without that mark —a dev with the older harness, whose CI gate is already the new one— the absence warns and does not block: the date does not say which harness ran on the machine. It lists how many were manual and how many automatic. When in doubt, automatic: whoever is a person is named with their email. **Limit**: the record tells types apart, it does not prove identity — an agent that writes a person's email in `--approved-by` stays manual; the only thing truly signed is what goes through the terminal (the matrix, `runtime-waiver`). The `advisors_exempt` exemption with its reason, which the person signs on the story, forgives a missing record, not a bad line. |
| **Records with their dialog** | A new record a person signs (a control change, an exemption, a runtime exemption, a manual approval) without the record of the dialog the owner approved it with, or with one that is not that line's (`constancia-sin-cuadro`). In `aviso` it lists it and passes; in `freno` it blocks (§«New records and the owner's dialog»). |
| **Work mode** | A pull request whose mode records cannot be read (`modo-sin-registro`), with a record that does not count (`modo-registro-rechazado`), that changes or deletes one from the base (`modo-registro-cambiado`) or whose «Modo de trabajo» line is not the record's (`modo-linea-distinta`). It shows the mode and what it lacked. A pull request with no chosen mode is not blocked for that. It goes by phases according to the date of the repo's group: off, it reads nothing (§«The pull request's work mode»). |
| **Tests without machine paths** (2026-12-02) | A test the pull request adds that loads something from a machine path (`/home/…`, `/Users/…`, `C:\Users\…`) or from the installed harness folder (`prueba-con-ruta-de-maquina`, with `scripts/ci/check-test-machine-paths.js`). It passes on the dev's machine and fails in this CI with «Cannot find module». The layer helper is copied into the repo with `qa-guide.js vendor-layer-probe --to <path>`. Server only: on commit, the global commit brake runs it. Verified by the server; «not measured», with the reason, without the control, in the harness repo, or when git does not answer. |

🔴 **The date cutoff is mechanical and has no configuration**: the run dir's name carries its timestamp
(`<id>-YYYYMMDD…`). A run from before the piece's debut cannot have a record, so its absence only warns; from then on it
blocks. A record **present and bad** always blocks, cutoff or not: bad data is worse than missing data. (Override only
for tests: `TYCON_ROSTER_CUTOFF`.)

🔴 **What the gate CANNOT verify, said here so nobody reads too much into it**: the record is a **self-declared** record
of the dev's machine — CI does not see `~/.claude/`. Server-side only internal consistency is checked (that the record
exists, is valid, and agrees with the findings of the same run). The cross-check that really makes it hard to forge —the
committed record against the ledger of REAL spawns the hook writes— lives in the pre-commit, on the machine, and has
its own written exit (`"sin_testigo": "<reason>"` inside the file, which travels in the diff and can be counted). See
`lib/review-roster.js` in the `tycon-pipeline` skill.

**What it does NOT check, on purpose**: the reviewers' judgment (that is another problem), the config lint (it lives in
the pipeline, which is not in CI), and nothing that needs to run the app. A gate that promises more than it can deliver
is the same defect it came to close.

🔴 **The "this is a story" detector is IMPORTED from `lint-story-frontmatter.js`, not rewritten.** A detector of its own
gives false positives: it takes as a broken story a measurement report that declares `story:` in the body, without
frontmatter. Measured on the local lint: its previous criterion would have rejected 331 of the 1608 `.md` of one of the
team's repos. A selftest case pins it.

## What this control does NOT cover — it watches the CLOSE, not the SUBMISSION

The gate fires when a change **declares** a story `review`/`done`. If someone implements, pushes the code and **does
not touch the story**, there is no declaration: the gate asks for nothing and the change passes. Verified in a lab on
2026-08-31 with the real gate (`0 .md mirados`, exit 0).

🔴 **And the gap falls right on the case the gate came to cover.** It exists for whoever does NOT have the harness on
—another machine, the ADO web, skipped hooks—, and that is the same one who will not remember to close the story
either. It covers whoever follows the process halfway, not whoever does not follow it.

Another rule would close it —**a code change has to name a story**—, which attacks the submission instead of the close.
Before writing it, it has to be **measured** how many of the team's real changes name none today: if they are many, it
blocks everyone on day one and ends up turned off.

**It is measured every night, without blocking or warning anyone.** The nightly metrics job runs
`scripts/metrics/story-reference.js` over the code repos of `repos.json`: it counts the entries to `main` of the last 28
days that name no story, per repo, per person and per type. The number shows on the «Cambios de código sin historia»
(code changes without a story) card of the dashboard (Projects tab; opening it, the tables) and on the same card of the
site. With that number it is decided whether the blocking rule is needed.

## Stories in one repo, code in another — the evidence is born in the STORY's repo (2026-09-05)

**Why.** A product can have its stories in one repo and its code in others. If the pipeline runs standing in the code
repo, it leaves the closing evidence there; the local guard accepts it because the stories repo's
`.tycon/advisors.yaml` declares those repos as companions. But **this gate only looks at the PR's checkout**, on
purpose (above: "only what is decided with the repo and nothing else"), so when the story moves to `review` in its
repo the server finds nothing and the pull request comes out red. Copying the files by hand is no way out: if the
stories repo's `.gitignore` excludes `.advisors/` entirely, they cannot even be pushed without forcing. Measured: **the
five specs repos** of the organization had the same wall.

**The rule.** The closing evidence **is born in the git repo that CONTAINS the story**, even if the code is in another.
It is not copied: the smoke ledger grows with each run and two copies diverge. The pipeline solves it on its own
(`pipeline.js evidence-dir --story <spec> --repo <repo> --plain`, and the marker keeps it in `evidenceDir`); the
«Probar en vivo» (live check) step uses that directory in every runner (macro, E2E gate, smoke-run). For the local guard
nothing changes: the evidence of the story's repo is "its own" by definition. For `done`, the harness **projects** to
the story's repo only the run's `review-roster.json` and `findings.json` (`write-findings` and the
`on-advisor-run.js` hook), and `approvals.jsonl` (marker.js), which is what this gate requires; each advisor's heavy
reports stay where the pipeline ran. The approved plan travels too, for whoever reviews the pull request, picks the story
up on another machine or audits it once closed; the gate does not require it. What travels is the copy left on approval
(`step-02-plan-aprobado.md`); the draft (`step-02-bmad-plan.md`) does not, not even with `git add -A`. To a repo with the
older block, the preflight adds only that line.

**What the specs repo's `.gitignore` has to let travel** (it is the canonical block the preflight adds to a repo with no
previous decision; to one that already has a bare `.advisors/` it only WARNS, it does not overwrite it):

```gitignore
**/.advisors/*
!**/.advisors/dod-runtime/
!**/.advisors/pipeline-runs/
**/.advisors/pipeline-runs/*
!**/.advisors/pipeline-runs/*/
**/.advisors/pipeline-runs/*/*
!**/.advisors/pipeline-runs/*/review-roster.json
!**/.advisors/pipeline-runs/*/findings.json
!**/.advisors/pipeline-runs/*/approvals.jsonl
!**/.advisors/pipeline-runs/*/step-02-plan-aprobado.md
.dashboard/
```

(The two middle lines —covering the direct children of `pipeline-runs/` and re-including only the run directories— are
needed: without them loose files like `timing-dump-*.json` travel, and the preflight's probe falls right into that gap
and adds the block again on every `start`.)

A bare `.advisors/` **cancels** any negation below it (git does not re-include anything inside an excluded directory).

**And the gate does not accept *any* `<id>-*` as evidence.** A copy of only `<id>-runtime-matrix.md` —which lists the
ACs **including the ones without evidence**— or a `<id>-self-audit.md`, which the agent writes freely, would turn it
green with no real run behind it. It applies the same criterion as the local guard: a `.md` with the story's prefix that
is not the matrix, the self-audit nor the manual test plan. Previous red verified in the selftest.

## Moving stories from another repo

**Why.** A product can move already closed stories from one repo to another (for example, from `backend/specs` to
`project/specs/stories`), with the same text and their evidence. In the new repo each one shows up new in `done`, and
the gate asks for everything a close needs: each exemption's record, the approvals record, the reviewers' folder, the
authorship record. It already had them, in the source repo. Without a way out, moving about 60 stories asked for about
40 signatures, and some were review exemptions for stories that were in fact reviewed.

**The way out: a manifest and the pull request's approval.** The move's pull request brings a manifest,
`.tycon/story-moves/<name>.json`, with the source repo and commit and the fingerprint (sha256) of each moved file. The
code owner approves that pull request on the team's platform, like any control change, and that is the
only signature. There is no record of its own. The destination server cannot read the source: the comparison with the
source is done by the tool that builds the manifest, on the machine that has both repos.

```bash
# in the destination repo, with the move already copied (committed on the branch or staged)
node scripts/tools/story-move-manifest.js --from ../backend --commit origin/main --to . \
  --name part-2 --source-name backend [--base origin/main]
```

The tool looks up each file the destination adds in the source commit's tree, by its exact content. Identical ones go
into the manifest; the others are listed apart and left out, and the gate checks them with the usual rules.

**What the gate accepts, and what still blocks.** A story counts as moved, and the gate does not check its evidence,
exemptions or reviewers, when all of these hold:

- **this** pull request adds the manifest. One already in the base accepts nothing new;
- each file in the manifest is new in the repo (neither there before nor a rename) and has that fingerprint. With a
  single different one, the manifest accepts no story and blocks (`mudanza-no-coincide`). If it cannot be read, it also
  blocks (`mudanza-ilegible`);
- its story number (ignoring quotes, spaces and case) was not in the repo before the pull request and is not at the tip
  of the base;
- all the evidence of its key that the pull request adds or changes (`.advisors/dod-runtime/<key>*`,
  `.advisors/pipeline-runs/<key>*/`) is in the manifest. If the pull request brings other evidence, the story goes back
  to its rules, with a warning saying why (`mudanza-no-aplica`).

The gate's output lists the moved stories with their source, and in `--json` they go in `mudanzas`. Their verification
level is "recorded run", never "verified by the server": the server checks that what arrives matches the manifest; the
pull request's approval vouches that the manifest tells the truth about the source.

**The move's commit recognizes it too.** The commit's story lint (`scripts/lib/lint-story-frontmatter.js`, the one the
target repo's `pre-commit` runs) reads the same manifest with the same criterion (`scripts/lib/story-move.js`): a story
named by a manifest added in that commit, new in the repo and with its fingerprint, with a number the repo did not have
and no evidence of its own outside the manifest, is not "born" in that commit. The manifest that counts is the one in
that commit: with `git commit -- <file>`, one staged apart does not. The
rules of a new story (the cause of a follow-up, the files to modify, a batch closed in `done` with pending items) are
warned about as for an old one, instead of stopping the commit. Without the manifest in the commit, or with a file that
does not match, the story goes back to its rules.

**What does not move this way.** `approvals.jsonl` files with manual lines are signed records: in the new repo they ask
for their dialog (`constancia-sin-cuadro`), and no manifest covers that rule. A moved story does not need them, because
the gate does not ask it for the approvals record: they stay in the source.

## Adoption — the two traps

**(a) The `--base` has to be the PR's target, not an old point in history.** The gate judges ONE DIFF, not the repo.
Running it against `HEAD~40` in real repos shows dozens of findings — but they are history from before the local gates
existed, not the PR's debt. With the right base (the target branch, or the previous commit in a `main` build), only what
that change brings is judged.

**(b) The gate blocks from day one, and that is why `--base` matters.** The stage that gets installed (the snippet
below and `stories-gate.yml`) has no `continueOnError`: a red blocks the PR. It does not put what is already in `main` in
red, because it only judges the stories the change takes to `review`/`done` against the target branch (trap (a)). With
an old `--base`, though, it blocks everyone on day one, and that is the fast track to someone turning it off.

**(c) 🔴 THE GATE IS INSTALLED WHERE THE STORIES LIVE, NOT WHERE THE CODE LIVES.**

It is the most expensive of the three traps, because **it does not show**: the gate gets installed, runs, finds nothing
and comes out **green**. The stage says "Controles del arnés: OK" and that reads as *I checked and it is fine*, when it
really means *there was nothing to check*.

The gate judges **a diff**: it looks for stories that declare themselves `review`/`done` in THAT change. If the product's
stories live in the specifications repo —which is the usual case— and the gate is only in the code repo,
then **the change that has to be blocked happens in a repo where the gate is not**. Measured on 2026-08-31, with the
gate already installed a day before:

| Product | Stories in CODE repos | Stories in SPECIFICATIONS repos | Covered |
|---|---|---|---|
| Product A | 33 (Backend) | 23 | 33 of 56 |
| Product B | 0 | 345 | **0 of 345** |
| Product C | 0 | 49 | **0 of 49** |
| Product D | 0 | 20 | **0 of 20** |

**Before installing it, count.** One per repo of the product, on `origin/main` (not on the local copy — a stale branch
gives a plausible and wrong number):

```bash
git ls-tree -r origin/main --name-only | grep '\.md$' | while read f; do
  git show "origin/main:$f" | head -12 | grep -q '^story:' && echo x
done | wc -l
```

The specifications repo compiles nothing: its pipeline is **a single stage**, the gate, with `trigger: none` +
`pr: none` (the build validation policy queues it). And it needs its own branch policy, otherwise the change comes in
through a direct push and goes through nothing.

## 🔴 The TWO permissions to give in Azure DevOps — and the second one does NOT give a clear error

The two permissions (and the bump's, which is another one and goes before the policy), with the API calls, are in
`guides/integrations/ado-in-the-core.md`, §«El portón de la CI: los dos permisos».

## The snippet (Azure DevOps)

This is the one that really runs in the 13 repos (2026-08-31). 🔴 It goes **INSIDE** the `resources:` block the repo
already has: a second top-level `resources:` is a compilation error and the run dies without leaving a trace of stages.
(The YAML's display names and messages are in Spanish, as the gate runs them.)

```yaml
resources:
  repositories:
    - repository: tcg
      type: git
      name: <harness-project>/<harness-repo>   # where your organization keeps its copy of the harness
      ref: refs/heads/main

stages:
  - stage: HarnessGate
    displayName: 'Controles del arnés (solo PRs)'
    dependsOn: []
    condition: eq(variables['Build.Reason'], 'PullRequest')
    jobs:
      - job: TyconGate
        displayName: 'tycon-ci-gate (bloqueante)'
        steps:
          # Con DOS checkouts, cada repo cae en su propia subcarpeta de $(Build.SourcesDirectory)
          # — por eso las rutas de abajo NO usan $(Build.SourcesDirectory) a secas.
          - checkout: self
            fetchDepth: 0
            # 🔴 Sin esto el `git fetch` de abajo NO tiene credenciales y falla con
            # "could not read Username". Con `|| true` encima, ese fallo era invisible y el
            # portón funcionaba de casualidad (fetchDepth: 0 ya trae la rama destino).
            persistCredentials: true
          - checkout: tcg
          - task: NodeTool@0
            inputs:
              versionSpec: '24.x'
          - script: |
              set -u
              GATE="$(Build.SourcesDirectory)/<harness-repo>/scripts/ci/tycon-ci-gate.js"
              REPO="$(Build.SourcesDirectory)/$(Build.Repository.Name)"
              # La variable trae a veces `refs/heads/main` y a veces `main`: se normaliza, porque
              # un --base mal armado hace que el portón juzgue historia vieja y no este cambio.
              TARGET="$(System.PullRequest.TargetBranch)"
              TARGET="${TARGET#refs/heads/}"
              if [ ! -f "$GATE" ]; then
                echo "##vso[task.logissue type=error]No se encontró el portón en $GATE — un control ausente NO es un control aprobado"
                exit 1
              fi
              if ! git -C "$REPO" fetch --no-tags origin "$TARGET"; then
                echo "##vso[task.logissue type=warning]No se pudo actualizar origin/$TARGET — se usa lo que trajo el checkout"
              fi
              if ! git -C "$REPO" rev-parse --verify -q "origin/$TARGET" >/dev/null; then
                echo "##vso[task.logissue type=error]No existe origin/$TARGET en el clon — el portón no puede comparar contra la rama destino del PR"
                exit 1
              fi
              node "$GATE" --repo "$REPO" --base "origin/$TARGET"
            displayName: 'tycon-ci-gate (--base = rama destino del PR)'
```

(The comments say: with TWO checkouts each repo lands in its own subfolder, so the paths do not use a bare
`$(Build.SourcesDirectory)`; without `persistCredentials` the `git fetch` has no credentials and fails with "could not
read Username"; the variable sometimes carries `refs/heads/main` and sometimes `main`, so it is normalized, because a
badly built `--base` makes the gate judge old history instead of this change. The messages: the gate was not found — an
absent control is NOT an approved control; `origin/$TARGET` could not be updated — what the checkout brought is used;
`origin/$TARGET` does not exist in the clone — the gate cannot compare against the PR's target branch.)

🔴 **`condition` and not `succeeded()` in the stages that depend on this one.** On `main` the gate stays `Skipped`, and
`succeeded()` evaluates the WHOLE chain: a `Skipped` poisons it and the next stage NEVER runs on `main` — with no
visible error. The result of the DIRECT dependency is checked and `Skipped` is accepted explicitly:

```yaml
    dependsOn: [HarnessGate]
    condition: in(dependencies.HarnessGate.result, 'Succeeded', 'SucceededWithIssues', 'Skipped')
```

And **every stage that declared an implicit `dependsOn` has to be reviewed**: a stage without `dependsOn` depends on the
PREVIOUS one, so inserting the gate changes its parent. Measured three times, in three products: the `Build` stage hung
from `SecurityScan`, and when that one became "PRs only", `main` would have stopped building ANYTHING, without a single
error.

## Cross-project permissions — with the job scope CLOSED (measured in one of the team's products, 2026-08-31)

With Azure DevOps, the three permissions and their verification (with the API calls) are in
`guides/integrations/ado-in-the-core.md`, §«El portón de la CI: permisos entre proyectos».

## The same control, BEFORE the commit (`--staged`, 2026-09-04)

With `--staged` the gate looks at **what is about to be committed** (git's index) instead of the diff against a branch.
Same criterion, same message, same escapes — ten seconds earlier and on the machine. It goes in the repo's
`.githooks/pre-commit`, which the harness's global hook already delegates to:

```bash
GATE="$TYCON_GUIDES_DIR/scripts/ci/tycon-ci-gate.js"
if [ ! -f "$GATE" ]; then
  echo "⚠️  No encontré $GATE — se saltea el portón del arnés (el del pull request igual lo mira)." >&2
  exit 0
fi
if ! node "$GATE" --repo "$(git rev-parse --show-toplevel)" --staged; then
  echo "⛔ COMMIT RECHAZADO — el portón del arnés (el motivo está arriba)." >&2
  exit 1
fi
```

(The messages: «I did not find $GATE — the harness gate is skipped (the pull request's one still looks)» and «COMMIT
REJECTED — the harness gate (the reason is above)».)

🔴 **Why it is needed, if the local guard already existed.** The equivalent guard (`on-pre-commit.js` of the
`tycon-pipeline` skill) is a **Claude Code** hook: it only fires if the `git commit` goes through its tool. A commit
from the terminal, from the VS Code button, from Codex or from the Azure DevOps web skips it **without noticing** — no
error, no trace, the commit goes out and that is it. This one is run by **git**, which always runs.

Without the guard in git, a story can come in declaring itself `review` with its code not pushed to any repo, and the
red arrives only at the pull request, after the push. With the guard in git, that commit is not made.

**Differences with the server mode, all deliberate:**

| | server (`--base`) | machine (`--staged`) |
|---|---|---|
| the new | the commit (`HEAD`) | the index (`git show :path`) |
| the before | the pull request's target branch | the last commit (`HEAD`) |
| scope | everything the pull request adds | only what this commit adds |
| where it looks for the evidence | what the commit brings | the index: what the commit is going to carry |

What is already committed **is not claimed again**: if it bit on every commit for a story closed weeks ago, the guard
would be turned off within a week. And `--staged` **ignores `--base`** on purpose: in a pre-commit the before is always
the last commit, not a remote branch.

## Running it by hand

```bash
node scripts/ci/tycon-ci-gate.js --repo ~/SourceCode/MyRepo --base origin/main
node scripts/ci/tycon-ci-gate.js --repo ~/SourceCode/MyRepo --base origin/main --json
node scripts/ci/tycon-ci-gate.js --repo ~/SourceCode/MyRepo --staged   # what you are about to commit
node scripts/ci/tycon-ci-gate.js --selftest      # the selftest, touching nothing
```

Exit 0 = up to date · exit 1 = there are stories that should not have reached the server, **or it could not compare**
(not being able to look is never reported as clean).

### Validating a harness branch in Azure (2026-10-05)

With Azure DevOps, how to queue the validation of a branch without leaving old validations of the same branch in the
queue: `guides/integrations/ado-in-the-core.md`, §«El portón de la CI: validar una rama del arnés».

## Known limit: of what the evidence says, the gate only reads whether it declares FAIL

The gate reads the verdict with the same rule as the local guard (`evidenciaDeclaraFail`, in `lib/closing-evidence.js`;
the gate carries a copy compared by `closing-evidence-parity.test.js`): a FAIL in any of the three formats the pipeline
writes (`verdict=FAIL`, `- verdict: FAIL`, `## Verdict global` + FAIL). If all of the story's closing evidence declares
FAIL, `evidencia-de-cierre-falla` comes out. The smoke ledger (`-smoke-ledger.jsonl`) is not read as text: it counts as
«not FAIL» if it has at least one line with exit 0. A file that is not text, or that git does not return, does not let
it pass: `veredicto-no-leido`.

The evidence is looked for in git: in what the commit brings, or in the index with `--staged`. What is on disk and not in
git comes out `sin-evidencia-de-cierre`, and the message names the `.gitignore` as a possible cause. The run folder,
the same, and its authorship record is required by the date the folder entered git, not by the date in the name, which
whoever creates the folder chooses.

**It comes in warning.** All this warns until 2026-12-07 and blocks from that day. What already blocked before (no
evidence either in git or on disk) keeps blocking.

**What is still not looked at.** Evidence that says «hello» still passes: it does not declare FAIL. The gate does not
count which criteria the evidence mentions nor whether each mention is a ✅; the local guard does that
(`parseAcsFromEvidence`, and the per-criterion matrix). Whoever reads a ✅ from the gate has to know it is «there is
evidence and it does not declare FAIL», not «the evidence passed».

## Evidence tied to the change

In the pull request, the gate checks whether the closing evidence belongs to this code. It takes the code the story
declares (`files_to_modify` and `files_to_create`) and the pull request changes. Some closing evidence has to hold for
all those files, with the local guard's rule (`evidence-vs-commit.js` of the skill): the file has to be the same in the
commit that saved the evidence and in the pull request. If none holds, `evidencia-vieja` comes out, and a run committed
after the change is needed. Each smoke-ledger line with exit 0 counts as one piece of evidence, with the commit that
added it; a `.md` that does not declare FAIL counts by its last version, because it is rewritten with the same name.
Evidence that fails ties nothing. On the server the pull request arrives merged with the target branch: the pull
request's tip is judged, and what the target branch changed in those files does not expire its evidence.

**What it does not look at.** Only the code this pull request changes. If the code changed in a previous pull request
and the story is closed in another one, that other one does not see it.

**What expires the same as in the local guard.** If the pull request's branch brings in the target branch after its
evidence, and the target branch changed a declared file, the evidence expires, as in the local guard's matrix: it has
to be run again.

The smoke ledger is also checked by its fingerprints. Each `v:2` line records the sha256 of its output (`output_sha`)
and of its capture (`capture_sha`). The gate recomputes them over what git keeps: if they differ, or the file is
missing, `registro-de-humo-inconsistente` comes out. Lines without `v:2` are skipped, and the output says how many.

**What it does not prove.** It detects a later edit or evidence older than the code; it does not prove the evidence is
true.

**Not measured, and said.** It is not measured when the story declares no code, nor when the declared code lives in
another repo: there it warns «no verificable desde este repo» (not verifiable from this repo) and does not block. Nor
before the commit (`--staged`), because there the commit guard's matrix measures it. A ledger without any `v:2` line
leaves its fingerprints unmeasured. If git does not answer, or the skill's rule does not load, `evidencia-no-comparada`
comes out: «I could not compare» is not «it is fine». The fingerprints do not need that rule and run anyway.

**It comes in warning.** All this warns until 2026-12-09 and blocks from that day (`EVIDENCE_BOUND_FROM`). What already
blocked keeps blocking.

## New records and the owner's dialog

A record that travels in git and a person signs carries the record of the dialog the owner approved it with. The
signing command writes it, on the same line: `cuadro: { aprobacion, firma, via, aprobada_en, huella }`. What each field
means and what to do with a signature by delegation is in `guides/owner-signatures.md` §«El cuadro del dueño en cada
constancia».

The `constancia-sin-cuadro` rule looks at the pull request's new lines in the files of the catalog in
`scripts/lib/signed-record-approval.js`:

- the control changes, in their four places (`control-changes/*.json` and `control-changes.jsonl`, in `.github/` and in
  `.tycon/`);
- `.tycon/exemptions.jsonl` and `.tycon/runtime-waivers.jsonl`;
- the manual lines of each run's `approvals.jsonl`. The automatic ones carry no dialog.

A line is new if it is not in the common ancestor with the base, counting the copies. In a folder `.json` the added or
changed file is new, except one that only moved. The base's lines are neither looked at nor rewritten.

A new line matches a dialog if:

- it carries the five fields;
- its signature is valid in that file, and its channel is a person's: `click`, `mensaje`, `terminal` or `ventana`;
- its `huella` (fingerprint) is that line's: a dialog copied to another line, or a line changed afterwards, does not
  match;
- its approval does not appear in the base's history, neither in a present line nor in a removed one;
- inside the pull request, its approval repeats only with the same signature and the same `aprobada_en`.

A line that is not JSON does not match, and the gate says which one it is.

**The mode.** The library's `MODO` constant sets it. In `aviso` (warning), the gate lists each line that does not match
and lets it pass. In `freno` (block), it is a finding that blocks. An unknown value counts as `freno`. It is in
`freno`. Going back to `aviso` is a commit that changes the value and brings its control-change record. No variable or
option changes it.

**So it blocks neither too much nor too little.**

- When closing by hand a main merge that conflicted, the pre-commit compares against `HEAD` and against the merge's other
  parent (`MERGE_HEAD`): what main brought does not count as new. What is written by hand while resolving the conflict
  does count: a line that was in no parent, or a record from main that was changed.
- A control-change record that the pull request brings without a dialog is fixed by signing again:
  `run-base-controls.sh approve` rewrites it with the dialog in the same place (the folder's file, or the `.jsonl`
  line), instead of answering that it is already signed or adding another line. It rewrites only the pull request's
  ones: one that is already in the common ancestor with the base (`--base`, or `origin/main`) is left alone, because the
  rule does not look at it and changing it would ask for another signature. If it does not know the base, it adds the
  new one and says so. Exemptions, runtime exemptions and manual approvals do the same when signed again with the
  dialog: the new line replaces the pull request's line that signs the same thing without a dialog (same story, field
  and file; same story and criteria; same manual approval). Lines in the common ancestor with `origin/main` are not
  touched, and without `origin/main` the new line is added and it says so.
- The rule runs with the base's code, in a pass of its own in the pull request review: `signed-records` in
  `scripts/ci/controls-from-base.json`, which runs `tycon-ci-gate.js --staged --only-signed-records` and is marked
  `not_covered_by_approval`. Its red in the base pass is red even if the pull request brings the record of its change.
  Otherwise a hand-written record, together with a change to the dialog library, the gate or the pre-commit that lets it
  through, would approve itself.

**Signatures by delegation.** The classic delegation (`via: delegacion`) and old re-signatures after bringing main
(`refresh-after-main`) go without a dialog. The re-signature is no longer asked: the review accepts the owner's record
plus what main brought, with a clean merge. Two line conflicts count as a clean merge, because both sides only add to a
list that sits on a single line: the rules of a control in the inventory, and the names in a module's
`module.exports = { … }`, when the tip has main's names plus the ones the signed change added and the rest of the file
merges on its own. With the rule in `freno`, that pull request does not get in until the owner signs again with their
dialog.

**Without the base.** If the base cannot be read, every record of the tip counts as new, and the gate says «no se pudo
leer la base: las constancias no se miraron» (the base could not be read: the records were not checked). The same with
a shallow clone, if the pull request brings new records: without the whole history a repeated approval cannot be seen.
In `freno` it blocks, and in `aviso` it warns.

**Who runs it.** Always with code from outside the pull request:

- in the public repo, the review runs the `signed-records` pass from the base, and also the base's pre-commit, which
  calls the gate with `--staged` when the commit brings a record. The library enters the base's code through its
  `require`, and each change to it asks for the owner's signature (`scripts/ci/controls-from-base.json`);
- in the private repo and in the product repos, the pipeline runs the installed harness's `tycon-ci-gate.js --base`.

Before the commit, the same pre-commit says it on the machine.

### What it does not protect

- A `cuadro` built by hand and written through a path the write guard does not see: there is no key that prevents it.
- What was already in the base.
- Records by delegation.
- An invented automatic line in `approvals.jsonl`: it carries no dialog, and it does not replace a manual one.
- A pull request that gets in with the platform's administrator permission, without going through CI.

The full list is in `guides/owner-signatures.md`.

## The pull request's work mode

The gate compares each pull request's work mode with its record (`scripts/lib/work-mode-gate.js`). The
harness writes the record with the person's click when the task is assigned, one file per choice in
`.tycon/work-mode-choices/` of the change's repo. In a repo whose `.gitignore` ignores that folder, like the harness's
public one, the record stays on the machine: the harness reads it from there, and the pull request reaches CI with no
chosen mode.

### The three phases

The date is the one of the repo's group in `scripts/lib/modes-launch.js`: one for the harness repos and another for the
products. A repo that is not recognized goes with the products. The day starts at 00:00 universal time.

| The group's date | Phase | What it does |
|---|---|---|
| `null` (today, the products' one), or more than three days away | apagado (off) | It does not read the folder: the output and the exit code are the ones from before |
| three days away or less (products only) | aviso (warn) | It shows the mode and what it lacked, and warns about what is wrong in the record; it neither blocks over the mode nor forgives anything |
| today is that day or later | freno (block) | It blocks a record that is wrong and stops asking for what the mode does not have |

A pull request with no chosen mode is not blocked for that. The gate says «Sin modo elegido: se le piden los mismos
controles que siempre» (no chosen mode: the same checks as always), and forgives nothing. If the records cannot be read
it does block: that is not the same as having none.

The date is set by a commit with its control-change record. No variable or command-line option changes it.

**In the Claude cloud.** If the team profile turns modes on there (`modes_in_cloud`,
[work-modes.en.md](work-modes.en.md)), the check before the commit, which runs in that cloud, is already in «freno». CI
does not run there and still goes by the date. Until that day, it asks a story being closed for the evidence and the
authorship record even if its mode does not have them, and the pull request comes out red.

### What counts in CI

CI does not see the machine's approvals record: the level is «ejecución registrada» (recorded run). It looks only at
the records the pull request adds and checks each one:

- the record's keys, with `version: 1`;
- that the mode's copy is a valid mode and the one of its fingerprint (`huella_modo`);
- with a person: the dialog with its five fields, the `work-mode` signature, a person's channel, the file's
  fingerprint, and an approval not used in the base nor in another record of the pull request;
- without a person (a nightly process, or the owner away): no dialog, with the default mode and its cause.

A record the base already had is neither changed nor deleted: to change modes, choose again and another file is left.
In the harness repo the `signed-records` pass, which runs on every pull request, looks at it too: it blocks even if the
pull request brings only code, and no record of a control change covers it.

**When you revert a pull request**, the revert also takes out its record, and the gate blocks. To go on, put it back: in
your terminal, on the revert's branch, `git checkout origin/main -- <path of the record>`, then commit and push. The
gate's message brings the command with the path. In a Claude or Codex session the write guard does not let you touch
that folder: that is why it goes in your terminal.

### The pull request's line and the summary

«Prepare the pull request» puts first, in the pull request's text, the lines from `work-mode-choice.js pr-line` (the
time, with the UTC offset of the machine that chose: `2026-12-06 18:30 (+05:30)`). The record keeps only that offset, never
the name of the time zone, which carries a city; one without an offset shows UTC, and an older one that names the zone is
still valid and shows the offset. If the branch
changed modes, the text also names the previous one; only the one in force decides what is asked. Each platform's template passes that text to the gate (`--pr-body`) and publishes the summary
(`--summary`). Without the text, the gate says «el texto del pedido no llegó al portón: la línea no se comparó» (the
line was not compared), and does not block over it. When the run changed more than one repo, the same step copies the
record to each one with `work-mode-choice.js copy-to`: each pull request's gate looks only at its own repo.

In a pull request with a record, every line that starts with «Modo de trabajo» (work mode) has to be one of its own. In
one without a record, two kinds pass: the line that `pr-line` itself gives («Modo de trabajo: sin registro», no record)
and one that talks about the modes in prose («Modo de trabajo prendido en…», turned on in…). A line that states a mode,
or may be stating one, blocks: with a colon, with « · », with the name or the id of a factory mode, or with anything other than a
lowercase letter after «Modo de trabajo».

### What the mode forgives, and what it does not

Only in freno, and only if every mode in force in the pull request has the step turned off:

| Step turned off | Stops asking for |
|---|---|
| Live check | The closing evidence and the evidence tied to the change |
| Reviewers and Deep review, both | The authorship record |
| Make the plan | The approvals record and its plan line |
| The same two review steps, and the story brings the record of the mode it ran with | The reviewers' record |

A story is also judged by the mode it ran with, and by the steps added to it: the mode of a later fix on the same branch
lowers nothing for it.

It forgives that something is MISSING. What is there and is bad blocks in every mode: an authorship record where
whoever implemented reviews, an agent's approval recorded as manual, evidence that declares FAIL, a record without its
dialog. The readable frontmatter, the records with their dialog, the memory index and the tests without machine paths
never depend on the mode.

### A change made outside the harness

A pull request without a record (made from the web, from another machine or with the hooks skipped) goes through the
same checks as always. If you still want to choose a mode for it, do it from a
Claude Code session on the pull request's branch: `node <harness>/scripts/lib/work-mode-choice.js choose --repo <repo>
--base origin/<target>`. It first measures the data core over what the branch changes: if it touches where a piece of
data comes from, it offers only the modes with reviewers. From Codex, the person signs it in their own terminal with
the harness's `work-mode` signature. The file left behind is committed and pushed to the branch. The pull
requests the nightly jobs open carry their record without a person (`work-mode-choice.js record-process`, from
`open-pr-per-finding.sh`).

### What it does not protect (the mode)

- CI cannot compare the mode's copy with the organization's mode: it trusts it. What prevents writing it by hand is the
  machine's write guard.
- A record without a person says «nobody was there»: CI cannot check it. That is why it forgives nothing.
- The record is not tied to the pull request's branch or repo (it travels as is to the run's other repos): a real click
  from another pull request, pasted into this one, counts if its approval is not in this repo's base.
- CI does not measure the data core: the machine blocks it and, for a change from outside, `choose` does. A change
  saved while dodging the machine's guards gets in with the mode someone chose.
- The harness's own pipelines are not templates: they run the gate without the pull request's text, and say the line
  was not compared.
- A pull request that gets in with the platform's administrator permission, without going through CI.
