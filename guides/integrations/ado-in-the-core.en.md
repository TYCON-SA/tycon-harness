# Azure DevOps in the core texts

In Spanish: [ado-in-the-core.md](ado-in-the-core.md).

The core texts (guides, steps, skills and commands) talk about the team platform: the work item, the
change request, the CI. What belongs only to Azure DevOps —its commands, its addresses, its fields— lives here, each
thing with the text that names it; the GitHub one, in `github-platform.en.md`. Each section brings the lines as
they were in that text: whoever follows it with Azure DevOps comes here and uses them the same way.

## Opening the change request: Azure DevOps

From `skills/tycon-merge-to-main/steps/step-09b-create-change-request.md`:

- **Azure DevOps**: the same `az repos pr` sequence as always (it reuses the open pull request for that pair of
  branches or creates it, sets the merge message «Merged PR N: asunto» (Merged PR N: subject), turns on auto-complete
  without squashing and checks it by reading the pull request again). The mode is always `auto`: the server completes
  it when its policies turn green.

## Opening the change request: the guards

From `skills/tycon-merge-to-main/steps/step-09b-create-change-request.md`, what the guards look at before publishing:

`--auto-complete` always goes on the line: without it the layer does not open, and the guards read it there. The
pre-publish guards look at this line the same as an `az repos pr create` or a `gh pr create`: one per repo with another
pull request's check running, the pending retrospective when pointing at `main`. On GitHub, the connector also passes
the title and the

## ⚠️ Approving the pull request from the console leaves the reviewer as optional

`az repos pr set-vote` rewrites the reviewer who votes and removes the required mark, even if they had it. In the
pull request history you see the vote and, right after it, «is changed to be an optional reviewer». It is Azure
DevOps behavior, not the harness's: it happens on every pull request approved this way.

- **To know whether a reviewer was required, read the pull request history, not its final state.** The final state
  says `isRequired: false` even if the reviewer was required until the vote; a check that reads it at closing gives a
  false red. The harness closing check already reads the history.
- **In a repo with a required reviewer policy**, voting from the console can loosen it for that pull request. If the
  mark matters, approve from the web, or mark the reviewer as required again after the vote.

## Closing the story: the CI run after the merge

From «Recolección de CI run» (CI run collection) in `skills/tycon-pipeline/steps/close-work-item.md`:

# Azure DevOps Pipelines:
az pipelines runs list --organization https://dev.azure.com/<org> --project <project> \
  --branch main --top 5 --query "[?contains(sourceVersion, '<merge-sha>')].{id:id, status:status, result:result, web:_links.web.href}"

## The Start: finding the work item by title

From step 1 of «el pedido de trabajo» (the work item) in `skills/tycon-pipeline/steps/step-01-start.md`, after `platform.js choose work-item update` with `azure-devops`:

   ```bash
   az boards query --organization <ado_org> --project <ado_project> --output json \
     --wiql "SELECT [System.Id], [System.Title], [System.State] FROM workitems WHERE [System.TeamProject] = '<ado_project>' AND [System.Title] CONTAINS '<story_id>'"
   ```

## The rules catalog: BANCO-C1

The row from `guides/advisor-rules-catalog.md`, with its Azure DevOps example:

| **BANCO-C1** | The double of an external service **ignores a filter** that the real code does use, so the case cannot reproduce the defect | Honor in the double the parameters the decision depends on (example: `--status` of `az repos pr list`) |

## The rules catalog: DODRT-C2

The row from `guides/advisor-rules-catalog.md`, with its Azure DevOps heuristic:

| **DODRT-C2** | Post-push CI run not verified — commit pushed but there is no evidence that CI passed green. Heuristic: `az pipelines runs list --branch <branch> --query "[?triggerInfo.\"ci.sourceSha\"=='<sha>']"` or `gh run list --commit <sha> --json conclusion`. If empty → CRITICAL (may be FRESNO-pattern: trigger not fired); if `failed` → CRITICAL | (a) verify that the `azure-pipelines.yml` triggers match the diff paths; (b) if FRESNO-pattern, add a trivial commit on a `.cs` to force the trigger; (c) re-run the advisor when CI finishes |

## The CI gate: the two permissions

From `guides/ci-gate.md`:

## 🔴 The TWO permissions you have to grant in Azure DevOps — and the second one gives NO clear error

Copying the YAML
is not enough: the pipeline needs **two** different permissions on the harness, and
if either of them is missing the run falls over in a way that does not say what it lacks.

**(1) Authorize the RESOURCE for that pipeline.** Without this the run stays with a `Checkpoint` in
`inProgress` and **no stage starts** — the board shows everything as `pending` without a single
error message. It is stored in the project that CONSUMES (not in the harness's):

```
PATCH /{proyecto-que-consume}/_apis/pipelines/pipelinePermissions/repository/{projIdArnes}.{repoIdArnes}?api-version=7.1-preview.1
{"pipelines":[{"id":<id del pipeline>,"authorized":true}]}
```

**(2) Give READ on the harness repo to the project's build identity.** This is the one that
surprises: with (1) in place, the checkpoint passes and the run starts… and dies at
`Checkout tycon-claude-guides@main to tcg` with `Git fetch failed with exit code 128`. That 128 does not
say "you are missing a permission": it looks like a network or branch problem.

The identity is one per project and its descriptor builds itself:
`Microsoft.TeamFoundation.ServiceIdentity;<collectionId>:Build:<projectId>`. It is given bit
`2` (GenericRead) on `repoV2/{projIdArnes}/{repoIdArnes}` in the namespace
`2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87` (Git Repositories), via
`POST /_apis/accesscontrolentries/{ns}`.

To verify ahead of time: list who has read on that token and count. As of 2026-09-01 there are
**seven** build identities, one per product that consumes the harness. If the new project
is not on that list, it is going to fail — before running anything.

### The BUMP permission, which is a different one and goes BEFORE the policy

The pipelines that bump the version number push to `main`. When the branch policy is set, that
push gets blocked and **all main builds turn red**. The way out is to give that same
build identity bit `128` (*bypass policies when pushing*) on the code repo.
Verification: on each repo there has to be **exactly one** identity with that bit.
Do it **before** creating the policy, not after.


## The CI gate: cross-project permissions

From `guides/ci-gate.md`:

## Cross-project permissions — with the job scope CLOSED (measured on a team product, 2026-08-31)

The gate clones the guides repo, which lives in **another** ADO project. There are two ways for the
job to be able to do it, and the team chose the closed one:

| | Open scope (`enforceJobAuthScope: false`) | **Closed scope (`true`) — the chosen one** |
|---|---|---|
| Job identity | `Project Collection Build Service` (the whole org) | `<Proyecto> Build Service (org-del-equipo)` (only the project) |
| Clone the guides repo | works on its own | Read (bit 2) on the repo **+ membership in `[tycon-claude-guides]\Readers`** — Read alone gives `TF401019 … does not exist or you do not have permissions` |
| Push of the bump to `main` (policy bypass) | `PolicyExempt` (128) on `refs/heads/main` is enough | `PolicyExempt` (128) **at repo level** (`repoV2/<proj>/<repo>`) — the branch one alone is NOT enough: it gives `TF402455`, and green minutes after the repo grant |
| Pacara feed | reader | reader for the project identity (it already was) |

How it is applied (namespace `Git Repositories` = `2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87`; the `Content-Length: 0`
is mandatory in the membership PUT — without it, 411):

```bash
SUBJ="Microsoft.TeamFoundation.ServiceIdentity;c0000000-0000-4000-8000-00000000000c:Build:<projectId>"
# 1) Readers del proyecto de guías (Graph API; descriptor svc.* del Build Service vía graph/subjectquery)
curl -u ":$PAT" -X PUT -H "Content-Length: 0" \
  "https://vssps.dev.azure.com/org-del-equipo/_apis/graph/memberships/<svc.descriptor>/<vssgp.Readers de tycon-claude-guides>?api-version=7.1-preview.1"
# 2) Read sobre el repo de guías + PolicyExempt a nivel repo en el propio proyecto
curl -u ":$PAT" -X POST -H "Content-Type: application/json" \
  "https://dev.azure.com/org-del-equipo/_apis/accesscontrolentries/2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87?api-version=7.1" \
  -d '{"token":"repoV2/<projId>/<repoId>","merge":true,"accessControlEntries":[{"descriptor":"'"$SUBJ"'","allow":128,"deny":0}]}'
# 3) Cerrar el scope
curl -u ":$PAT" -X PATCH -H "Content-Type: application/json" \
  "https://dev.azure.com/org-del-equipo/<Proyecto>/_apis/build/generalsettings?api-version=7.1" -d '{"enforceJobAuthScope": true}'
```

Verification: `GET _apis/accesscontrollists/<ns>?token=…&includeExtendedInfo=true` (the identity's `effectiveAllow`
has to include 128), and a `main` run that pushes the bump. 🔴 To re-test the bump, retrying the Build stage of a run
that already published an artifact does NOT work ("Artifact … already exists for build N"): queue a new run.


## The CI gate: validating a harness branch

From `guides/ci-gate.md`:

### Validating a harness branch in Azure (2026-10-05)

```bash
node scripts/ci/queue-validation.js              # la rama actual, con el pipeline declarado para el repo
node scripts/ci/queue-validation.js --dry-run    # qué cortaría y qué encolaría, sin tocar nada
```

The pipeline comes from the configuration: the repo's `full_tests_pipeline` in `team-repos.json`
(`merge_suites.repos[]`, the number of the Azure definition), or `--pipeline <número>`. Without either of the two it
queues nothing and exits 2 with the line that has to be declared.

Instead of `az pipelines run --id <número> --branch <rama>`: before queuing, it cuts the validations of **that same
branch** that have not finished yet (the new one tests the same and more) and deletes their requests waiting for a
lane. It does not touch those of other branches. If it cannot read the list, it neither cuts nor queues anything
(exits 2). Why: with 4 lanes for the whole organization, several sessions validating at once jam the Azure queue.

In that validation, the long suites (`scripts/ci/heavy-suites.json`: the real public copy, the clean machine and
the ~18 of the installer) run only if the change touches what they measure; the nightly bench always runs them.

---



## The retrospectives reviewer: a repo's CI

From `agents/tycon-retrospective-capturer.md`, when the repo lives in Azure DevOps:

   - if the repo exposes the state of its CI (`az pipelines runs list`, `gh run list`): a **failed** run
     on the integration branch within the window. 🔴 The absence of a run in the LISTING is not
     evidence that it did not exist (the listing lags minutes) — it is the platform rule (`integrations/azure-devops/rules.md`): a listing is not evidence of what it does not show.

## The dashboard (`/tycon-dashboard`): launching it and following it

From point 1 of `commands/tycon-dashboard.md`, with `operations.platform` set to `azure`:

**azure** (`ORG=https://dev.azure.com/<org>`, `PROJ=<project>`, `REPO=<repo>`):

```bash
# el proceso es el del repo de operaciones cuyo YAML es pipelines/team-dashboard.yml (no se adivina por el nombre)
for id in $(az pipelines list --org "$ORG" --project "$PROJ" --repository "$REPO" --repository-type tfsgit --query "[].id" -o tsv < /dev/null); do
  [ "$(az pipelines show --org "$ORG" --project "$PROJ" --id "$id" --query process.yamlFilename -o tsv < /dev/null)" = "pipelines/team-dashboard.yml" ] && echo "def=$id"
done
# ¿ya hay una corrida en marcha? Entonces se sigue ésa: no se encola otra
az pipelines runs list --org "$ORG" --project "$PROJ" --pipeline-ids "$DEF" --top 5 --query "[?status!='completed'].id" -o tsv < /dev/null; echo "rc=$?"
# si no hay ninguna:
az pipelines run --org "$ORG" --project "$PROJ" --id "$DEF" --branch main --query id -o tsv < /dev/null; echo "rc=$?"
```

If no `def=` shows up, say that the operations repo does not have the dashboard process registered
(`pipelines/team-dashboard.yml`) and go on with point 2. If queuing fails, say the error as it is: do not retry.

Follow the run **in the background** (in Claude Code, Bash with `run_in_background`), with a 40-minute cap:

```bash
for i in $(seq 1 120); do
  R="$(az pipelines runs show --org "$ORG" --project "$PROJ" --id "$RUN" --query "[status,result]" -o tsv < /dev/null)" || { echo "NO PUDE MIRAR la corrida $RUN"; exit 2; }
  case "$R" in completed*) echo "terminó: $R"; exit 0 ;; esac
  sleep 20
done
echo "SIGUE CORRIENDO después de 40 minutos: corrida $RUN"; exit 3
```

## The dashboard (`/tycon-dashboard`): fetching the page without a clone

From point 1 of `commands/tycon-dashboard.md`, inside the block that fetches the page from `main` of the operations repo:

# sin clon, Azure:
az devops invoke --org "$ORG" --area git --resource items --route-parameters project="$PROJ" repositoryId="$REPO" \
  --query-parameters path=/artifacts/tablero-del-arnes.html versionDescriptor.version=main versionDescriptor.versionType=branch download=true '$format=octetStream' \
  --api-version 7.1 --accept-media-type application/octet-stream --out-file "$DIR/tablero-del-arnes.html" -o none < /dev/null; echo "rc=$?"

## The watcher (`/tycon-vigilante`)

From `approve <id>` in `commands/tycon-vigilante.md`:

> **First check whether there is an open PR for that finding** (`az repos pr list --source-branch
> vigilante/<id>`). The nightly process opens one PR per finding and **that is where it is decided**: merging it

## The orchestration: the trigger that does not match

From `guides/workflow-orchestration.md`, how it is verified in Azure DevOps:

A new `azure-pipelines.yml` with a `paths.include` that covers `*/src/**` and little else, and a legitimate
commit that gets merged to `main` **without a single pipeline running** — no error, no warning, because
a trigger that does not match does not fail: it does not exist. A commit that fixes a real bug in
`shared/` goes in without CI; it is verified with `az pipelines runs show` (the commit does not appear in ANY
run). And each time it is rediscovered from scratch.

## The creation skill (`tycon-story-work-item`): what it needs

From the preconditions of `skills/tycon-story-work-item/SKILL.md`:

- `az` CLI installed with the `azure-devops` extension (`az extension add --name azure-devops`).
- `AZURE_DEVOPS_EXT_PAT` exported (token with scope **Work Items: Read & Write**). It is the
  same variable the pipeline's «Arranque» (Start) and «Cerrar la historia» (Close the story) steps use.

## The creation skill (`tycon-story-work-item`): steps 1 to 3

From `skills/tycon-story-work-item/SKILL.md`, the three steps before confirming with the dev:

## Step 1 — Resolve the repo's ADO config

Same priority order as `tycon-pipeline/steps/step-01-start.md` and
`step-09`. Walk up from the story `.md` until finding the repo root
(`.git/` or `.tycon/`):

1. **`.tycon/ado-config.yaml`** at the repo root — preferred source of truth (a client
   repo can live in another organization).
2. **The harness configuration** — `ado.org`:
   `node ~/.claude/tycon-harness/scripts/lib/tycon-config.js get ado.org` (it reads `TYCON_ADO_ORG`,
   `~/.tycon/config.json` and the team profile, in that order; exit 3 = no organization; exit 2 =
   broken configuration, and it says so with file, key and reason). The project: `TYCON_ADO_PROJECT`, or
   ask the dev.
3. **No organization = Azure DevOps turned off on this machine** — say it in ONE line («Azure DevOps
   apagado en esta máquina — el work item no se crea; prender: ado.org en ~/.tycon/config.json o
   TYCON_ADO_ORG» (Azure DevOps turned off on this machine — the work item is not created; to turn it on: ado.org in
   ~/.tycon/config.json or TYCON_ADO_ORG)), do not call `az` and finish cleanly. There is no longer a «table per
   project» level.

Full schema of `.tycon/ado-config.yaml` (see also `~/.claude/tycon-harness/guides/integrations/ado-projects.en.md`):

```yaml
ado_org: https://dev.azure.com/<organizacion>
ado_project: Ceibo
ado_wi_type: ""                 # opcional — override del tipo de WI. Vacío = auto-detectar.
ado_area_path: "Ceibo"         # opcional — default = nombre del project.
ado_iteration_path: ""          # opcional — override LITERAL del iteration. Si está seteado, pisa la auto-derivación desde `sprint:` del frontmatter.
ado_iteration_root: ""          # opcional — root del template Sprint N. Default = `ado_project` (ej "Ceibo"). Combinado con `sprint:` del frontmatter da `<root>\\Sprint <N>`.
ado_iteration_auto_from_frontmatter: true  # opcional — default true. Si la story tiene `sprint: N` en el frontmatter, setea automáticamente `IterationPath=<root>\\Sprint <N>`. Override con `ado_iteration_path` literal o flag en `false`.
ado_state_active: "Active"      # consumido por «Arranque» del pipeline
ado_state_closed: "Closed"      # consumido por «Cerrar la historia»
ado_auto_assign: false          # si true, asigna el WI a git config user.email
ado_default_tags: "tycon-pipeline"  # opcional — tags separados por ;
epic_links:                     # opcional — mapeo epic (frontmatter) → WI id del Epic/Feature en ADO
  1: 12001
  2: 12002
  3: 12003
```

**If the config does NOT resolve by any route** → log "tycon-story-work-item: repo sin config ADO,
WI no creado para story <id>" (tycon-story-work-item: repo without ADO config, WI not created for story <id>) and
finish. It is not an error: there are TYCON repos that do not track in ADO.

If the config resolves through env vars or through the dev's answer (not through a file), **offer to create
`.tycon/ado-config.yaml`** with what was resolved so the next runs do not ask.

---

## Step 2 — Auto-detect the work item type

If `ado_wi_type` is set in the config → use that value, skip the detection.

If not, detect by the project's process template:

```bash
process=$(az devops project show \
  --organization <ado_org> --project <ado_project> \
  --query "capabilities.processTemplate.templateName" --output tsv)
```

⚠️ TYCON projects usually use a **custom** process name derived from a base
process — e.g.: Ceibo reports `Ceibo Scrum`, not `Scrum`. That is why the mapping is by
**case-insensitive substring**, NOT by exact equality:

| If the template name contains… | WI type | `ado_state_active` | `ado_state_closed` |
|---|---|---|---|
| `Scrum` | `Product Backlog Item` | `Committed` | `Done` |
| `Agile` | `User Story` | `Active` | `Closed` |
| `CMMI`  | `Requirement` | `Active` | `Closed` |
| `Basic` | `Issue` | `Doing` | `Done` |
| (none matches) | ask the dev + suggest setting `ado_wi_type` in the config | — | — |

If the detection fails (token, network, name that cannot be mapped) → ask the dev for the type and suggest
setting it in the config's `ado_wi_type`. The CLI does not list the WI types directly; if they need
to be enumerated: `az devops invoke --area wit --resource workitemtypes --route-parameters
project=<project> --organization <ado_org>`.

---

## Step 3 — Build the WI fields from the story

Parse the frontmatter + body of the story `.md`:

| ADO field | Source in the story |
|---|---|
| `System.Title` | `Story {story}: {title}` from the frontmatter (e.g.: `Story <N.M>: POST /voice/calls ...`) |
| `System.Description` | the `## Story` block (the "As X, I want Y, so that Z") + a line `Spec: <ruta de la story .md>` |
| `Microsoft.VSTS.Common.AcceptanceCriteria` | the full `## Acceptance Criteria` section, converted to simple HTML (ADO rich-text fields are HTML) |
| `Microsoft.VSTS.Common.Priority` | map the frontmatter `priority`: `P0`→`1`, `P1`→`2`, `P2`→`3`, `P3`→`4` |
| `System.AreaPath` | `ado_area_path` from the config (or the project) |
| `System.IterationPath` | see "IterationPath resolution" below |
| `System.Tags` | `ado_default_tags` from the config + `sprint-{N}` if the story has `sprint:` |

Notes:
- The rich-text fields (`Description`, `AcceptanceCriteria`) are **HTML** in ADO. Convert
  the markdown to basic HTML: `<p>` paragraphs, `<ul><li>` lists, `<br>` for line breaks. Nothing
  sophisticated is needed — keep the text and the list structure.
- Escape quotes in the values before passing them to `--fields`.

### IterationPath resolution (priority order)

To keep WIs from landing in the general backlog when the story already declares its sprint in the frontmatter (`sprint: N`), apply this order:

1. **`ado_iteration_path` from the config** — if it is set (non-empty literal string), use that value **verbatim**. It is the strongest override (useful for sprints with a custom name or special cases).
2. **Auto-derive from the frontmatter `sprint:`** — if `ado_iteration_auto_from_frontmatter` is `true` (default) **and** the story has `sprint: N` in the frontmatter (integer), build the path:
   ```
   <ado_iteration_root o ado_project>\Sprint <N>
   ```
   E.g.: with `ado_iteration_root="Ceibo"` (or `ado_project="Ceibo"`) and `sprint: 5` → `Ceibo\Sprint 5`. It assumes the TYCON convention `Sprint <N>` as the iteration name (verifiable with `az boards iteration project list --project <p>`).
3. **If none of the above applies** → omit the field (it lands in the project's general backlog).

**Best-effort validation**: if the auto-derivation produces a path, once per session check that the iteration exists (`az boards iteration project list --project <p>`). If it does NOT exist, fall back to the backlog + a warning to the dev. Do NOT block the WI creation.

**The `sprint-<N>` tag keeps being added** regardless of the resolved IterationPath — the tag is spec-side traceability, the IterationPath is scheduling-side. They can diverge if the WI is moved in ADO without updating the spec.

**Why**: with `ado_iteration_path: ""` in the config, a WI lands in the backlog (`IterationPath=<proyecto>`) even if the story has `sprint: <N>` in the frontmatter, and it has to be moved by hand with `az boards work-item update --iteration "<proyecto>\Sprint <N>"`. Resolving the IterationPath from the story's sprint closes that gap.

---


## The creation skill (`tycon-story-work-item`): do not duplicate

From the anti-patterns of `skills/tycon-story-work-item/SKILL.md`:

- ❌ Do NOT duplicate: before creating, if the config resolves, consider an `az boards query` by
  the story id in the title (same as the «Arranque» (Start) fallback) — if a WI already exists for
  that story, propose linking that one instead of creating a new one.

## The git conventions: deleting the branch on merge

From `guides/git-commit-conventions.md`, for a pull request to `main` built by hand in Azure DevOps:

- **Azure DevOps**: a pull request to `main` built by hand with auto-complete says explicitly whether it deletes the
  branch: `--auto-complete true --squash false --delete-source-branch true`. `false` only from a long-lived branch
  (`dev`, `develop`, `main`, `master`, the list in §9b.4 of the merge step), and written in `--source-branch`; `true`
  from one of those branches would delete it. An `az repos pr update` does not say the source branch: to publish a
  draft it takes `--delete-source-branch false`, and with `true` the guard stops it. The pull request guard requires
  it; the merge skill already does it on its own.
