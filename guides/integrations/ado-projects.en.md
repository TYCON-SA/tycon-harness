# Azure DevOps integration — work items per story

In Spanish: [ado-projects.md](ado-projects.md).

This guide covers the bridge between Mary+GOLD stories and Azure DevOps work items (WI): **when a story is created,
its WI is created in ADO automatically**, and the work items move through states along the pipeline's lifecycle.

---

## ADO lifecycle of a story

```
crear story  ──►  tycon-story-work-item   ──►  WI creado en ADO  +  ado_work_item: <id> en frontmatter
implementar  ──►  tycon-pipeline Arranque            ──►  WI → Active
cerrar       ──►  tycon-pipeline Cerrar la historia  ──►  WI → Closed  +  comment de trazabilidad
```

| Moment | Component | ADO action |
|---|---|---|
| The story `.md` is created | hook `on-story-create.js` → skill `tycon-story-work-item` | **Creates** the WI, links it to the Epic, writes `ado_work_item:` |
| Implementation starts | `tycon-pipeline` `step-01-start` | Moves the WI to `Active` |
| The story is closed (post-merge) | `tycon-pipeline` `close-work-item` | Moves it to `Closed` + posts a comment with commits/CI/PR/time |

The `tycon-story-work-item` skill closes the only missing link: the **creation**. Before, it was manual (ADO web + copy
the id to the frontmatter).

---

## Automatic WI creation — how it works

1. The dev creates a story with `tycon-create-story` / `gds-create-story`, or by
   hand.
2. The `PostToolUse` hook (matcher `Write`) `on-story-create.js` detects —**by content, not by path**— a newly created
   Mary+GOLD story without `ado_work_item:` and emits a `system-reminder`.
3. The agent invokes the `tycon-story-work-item` skill, which:
   - resolves the repo's ADO config,
   - auto-detects the WI type by process template,
   - builds the fields from the story (title, description, ACs, priority),
   - **asks the dev for confirmation** (HITL — nothing is created without a "go"),
   - creates the WI with `az boards work-item create`,
   - links it as a child of the Epic (if there is a mapping),
   - writes `ado_work_item: <id>` back into the frontmatter.

If the repo does not track in ADO (no config), the skill does a **silent-skip** — it blocks nothing.

---

## `.tycon/ado-config.yaml` — config per repo

It is the **source of truth** for the repo→ADO mapping. It goes in the repo root (next to `.git/`). The three
components read it (`tycon-story-work-item`, the Start step and «Close the story»).

```yaml
# .tycon/ado-config.yaml
ado_org: https://dev.azure.com/org-del-equipo
ado_project: Acme

# --- creación del WI (tycon-story-work-item) ---
ado_wi_type: ""                    # override del tipo. Vacío = auto-detectar por process.
ado_area_path: "Acme"            # default = nombre del project.
ado_iteration_path: ""             # ej "Acme\\Sprint 3". Vacío = backlog del project.
ado_auto_assign: false             # true = asigna el WI a `git config user.email`.
ado_default_tags: "tycon-pipeline" # tags para todo WI creado; separados por ";".
epic_links:                        # mapeo epic (frontmatter) → WI id del Epic/Feature en ADO.
  1: 12001
  2: 12002
  3: 12003

# --- transiciones de estado (Arranque / Cerrar la historia) ---
ado_state_active: "Active"         # estado "en progreso" del process template.
ado_state_closed: "Closed"         # estado "cerrado".
```

| Field | Required | Notes |
|---|---|---|
| `ado_org` | yes | Full URL of the organization. |
| `ado_project` | yes | Name of the project in ADO. |
| `ado_wi_type` | no | If set, it skips auto-detection. |
| `ado_area_path` | no | Default = `ado_project`. |
| `ado_iteration_path` | no | Empty → the WI lands in the backlog. |
| `ado_auto_assign` | no | Default `false`. Decides whether a story's work item is assigned to whoever creates or starts it (`git config user.email`). It does not affect the work item the nightly processes create: that one is always assigned to the person in charge in `owners` in `operations.json`, because it has no author and with no assignee nobody would see it. |
| `ado_default_tags` | no | — |
| `epic_links` | no | No entry for an epic → the WI is created on its own + warning. |
| `ado_state_active` | no | Default `Active`. See the process templates table below. |
| `ado_state_closed` | no | Default `Closed`. |

**If there is no `.tycon/ado-config.yaml`**, the config is resolved from env vars (`TYCON_ADO_ORG` +
`TYCON_ADO_PROJECT`) and, as a last resort, by asking the dev. When it is resolved from env vars or by asking, the
skill offers to **create the file** so the next runs do not ask.

---

## WI type by process template

`tycon-story-work-item` detects the project's process (`az devops project show ... --query
capabilities.processTemplate.templateName`) and picks the type. The match is a **case-insensitive substring** of the
template name — many projects use custom names (e.g. Acme reports `Acme Scrum`, not `Scrum`):

| The template name contains… | WI type created | `ado_state_active` | `ado_state_closed` |
|---|---|---|---|
| `Scrum` | `Product Backlog Item` | `Committed` | `Done` |
| `Agile` | `User Story` | `Active` | `Closed` |
| `CMMI` | `Requirement` | `Active` | `Closed` |
| `Basic` | `Issue` | `Doing` | `Done` |

If the name matches none of them, set `ado_wi_type` + `ado_state_active` + `ado_state_closed` by hand in the config.

---

## Project→ADO reference table

Reference to fill in each repo's `.tycon/ado-config.yaml`. **The authoritative row is always the one in the file in
the repo** — this table is only a guide and is filled in as each project is wired. **The pipeline does not read it**
(since 2026-09-26): without `.tycon/ado-config.yaml`, the organization comes from `ado.org` in the harness
configuration (`TYCON_ADO_ORG`, `~/.tycon/config.json` or the team profile), and without that Azure DevOps is off on
that machine — the step says so in one line and is skipped. The «default per known project» that the Start step and
the ADO close used to cite no longer exists.

The table of the team's projects (organization, `ado_project`, process and repos with `.tycon/ado-config.yaml`) lives
in the team's internal data («Proyectos de Azure DevOps» (Azure DevOps projects)). The `.tycon/ado-config.yaml` goes
in the root of **each git repo that contains stories** (the skill walks up to the first `.git/`); a repo that does not
track in ADO needs no config (silent-skip).

---

## Where the hook lives

The hook lives with its integration, in `integrations/azure-devops/scripts/on-story-create.js`, and it is not
registered by hand: the pipeline dispatcher (`dispatch.js`) launches it on every `Write` of a story, if the ADO
integration is on in the organization or in the repo. It used to live in `skills/tycon-story-work-item/scripts/`; a
machine that still has it registered with that path drops it from its configuration on the next harness update.

The hook is non-blocking (always `exit 0`) and cheap: it filters by the file's content and only emits when it detects
a new Mary+GOLD story without `work_item:` (or `ado_work_item:`).

---

## Requirements

- `az` CLI with the `azure-devops` extension: `az extension add --name azure-devops`.
- `AZURE_DEVOPS_EXT_PAT` exported — token with scope **Work Items: Read & Write**. It is the same variable the Start
  step and «Close the story» use.

Without the CLI or without the token, the skill says so in one line and ends — it does not block story creation or the
pipeline.

---

## Anti-patterns

- ❌ Hardcoding the id of an Epic for the parent link. Use `epic_links` in the config; no mapping → WI on its own +
  warning.
- ❌ Creating the WI without the dev's confirmation. Discarded stories leave orphan WIs.
- ❌ Blocking story creation or the pipeline because of an ADO error. Always log + go on.
- ❌ Assuming every project uses the Agile process. Auto-detect or set `ado_wi_type`.

## The team's pending items

If the team profile picks Azure DevOps for pending items, each one is a Task in the project the profile names (all four
process templates have it), with the tag `pendiente/<kind>` and the key at the start of the title ("DEF-12 · …"):

```json
"integrations": { "platform": { "pending": "azure-devops", "pending_place": { "project": "Producto", "org": "acme" } } }
```

Without `org`, the machine's organization (`ado.org`); `type` changes the work item type. They are created, listed and
closed only through the pending door (`scripts/lib/pending/pending.js`). Open or closed comes from the state's category
in the process, not its name. Closing as done moves it to the type's first "Completed" state, and as discarded to the
first "Removed" one (Basic has none: it goes to "Done"); the reason goes in the discussion.

## Why it exists

So that the story creation pipe, for every dev in every project, creates the work item in ADO each time a story is
created. The pipeline already had the **consumption** of `ado_work_item:` (the Start step and «Close the story»); the
**creation** was missing.

## A repo's URL

Where the core asks for «the repo's address» and the repo lives in Azure DevOps, the form is
`https://dev.azure.com/<org>/<proyecto>/_git/<repo>` (for example, the team profile repo in
`npx @tyconsa/harness@latest --team …`, in `harness.js team-init --profile-repo …` or in `install --version`). On
GitHub, `org/repo` is enough.
