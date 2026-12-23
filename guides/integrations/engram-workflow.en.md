# Engram — TYCON workflow

In Spanish: [engram-workflow.md](engram-workflow.md).

Team-wide guide to using **engram** (the harness's persistent memory — the same one under Claude Code
and Codex) in all of the team's projects. This convention is shared by Pacara, Totora, FRESNO, the platform repos,
Yatay and any other repo that has a versioned `.engram/`.

Official documentation: https://github.com/Gentleman-Programming/engram

---

## 1. Initial setup (once per machine)

These steps run **only once per work machine**, not per project.

```bash
# 1. Instalar engram (macOS, via tap oficial)
brew install Gentleman-Programming/tap/engram

# 2. Verificar instalación
engram --version

# 3. Configurar engram como MCP server en Claude Code
engram setup claude-code
```

After `engram setup claude-code`, **restart the session** so the `mcp__engram__*` tools become available
(with the old engram plugin, which carries its own server, they are called `mcp__plugin_engram_engram__*`; under Codex, the deployer re-translates them by itself on the next start; watch out for the hyphen sanitizing — the
Codex-side name table is the reference).

If in any session `which engram` returns empty → **blocking**: ask the user to install engram before going on. Without
engram all the operational context (architecture, solved bugs, decisions, constraints) that was migrated from each
repo's `CLAUDE.md` is lost.

---

## 2. Critical rule: the `project name` is explicit

**This is the team's most important convention.** Breaking it silently invalidates all the memory.

### Why

Engram **auto-detects the project name from the working directory**. But in TYCON the directories almost never match
the project's canonical name:

The table of each team repo with its canonical name lives in the team's internal data
(«Proyectos de memoria (engram) por repo»). The harness one is `tycon` (memory of the **harness**, not of a product),
pinned in `.engram/config.json` + `.engram-project`.

> **`tycon` is the harness project** (2026-07-25): decisions about the pipeline, the
> advisors, the story conventions, the hooks, the `CLAUDE.md` blocks. It lives here
> because this repo is the only one the whole team clones on all their machines. If you are
> touching the harness — even if the `cwd` is a product's repo — save with
> `project: "tycon"`, not with the product's. Rule of thumb: if the change helps the
> team in any project, it is `tycon`.

If you let engram auto-detect, the memories get saved under a wrong name (e.g. `BackEnd`, `FrontEnd`) and **are never
found afterwards** from another machine, from another sibling repo, or when the directory is renamed.

> **Notes on engram v1.20 (2026-08-22)**: project names are saved **lowercased** and the
> project filter is **case-insensitive** (`totora` and `TotoraBackend` are no longer told apart
> by case — a different name still fragments just the same). And 🔴 **do NOT use
> `engram projects consolidate --all`**: its automatic grouping puts different projects in the
> same group (Totora+Ceibo+Nimbo together, measured in the Totora consolidation) — consolidations
> are done per explicit project.

> 🤖 **Since 2026-08-25 this is checked automatically.** The `engram-drift-notice.js` hook (SessionStart,
> daily throttle) warns if any repo has `.engram/` **without a pinned `project_name`**, if a
> directory ended up with its memory **split across several names**, or if there are observations that
> **were never exported** to `.engram/chunks` (that is: they live on a single machine and are lost with the
> disk). Total silence when green; turn it off with `TYCON_ENGRAM_DRIFT=0`. Also, when engram updated itself
> as a session closed, it says once, in one line, what is still missing for the Claude Code plugin to catch up
> (`engram setup claude-code`, jq), only in a session a person reads; `TYCON_ENGRAM_DRIFT=0` does not turn that off. It reuses the checks of
> `harness-audit.js` (Memory Persistence category) instead of duplicating them.
>
> It exists as a hook and not only as a scorecard check because that script **only runs if someone
> remembers to run it** — and engram's failure mode is SILENT: searching with the wrong
> name returns *"no memories found"*, identical to what a repo with no history returns. It is the
> same rule as the rest of the harness: *a check you have to remember to invoke is a check that
> does not run.* Cases that motivated it (2026-08-24/25): 4 repos with split memory —
> the framework repo (74 obs in 6 names, from a folder rename), the harness (135 in 7,
> because this guide prescribed one name and `.engram-project` declared another), Ceibo (1151 in 4) and
> a team repo (507 in 4) — plus ~1000 observations that had never left a machine.
>
> 🔴 **When unifying: EXPLICIT selection by number, NEVER `engram projects consolidate --all`.** In
> the three real runs the dry-run offered to mix in other projects: the harness's 108 obs inside
> a product, and 488 BPMN obs inside another. And after consolidating, run
> `engram sync --project <nombre>` + commit `.engram/`: **the rename does NOT re-export by itself**, so
> the moved observations stay without traveling until someone touches them.

### Rule

**In EVERY call to engram (MCP or CLI) pass the explicit `project`.**

MCP calls (from the agent session):

```
mem_save(project: "NimboBackEnd", key: "...", content: "...")
mem_search(project: "NimboBackEnd", query: "...")
mem_context(project: "NimboBackEnd")
mem_session_start(project: "NimboBackEnd")
mem_session_summary(project: "NimboBackEnd")
mem_session_end(project: "NimboBackEnd")
```

CLI:

```bash
engram sync --project NimboBackEnd
engram search --project NimboBackEnd "query"
```

### How to find the canonical `project name`

When entering a new repo, determine the correct name **before** calling any `mem_*`:

1. **First: read the project's `CLAUDE.md`.** All TYCON repos declare their project name at the top, typically in an
   `## Engram` section or similar. Look for phrases like:
   - `Nombre de proyecto en engram: \`XXX\``
   - `proyecto = "XXX"`
   - `project: "XXX"`

2. **Second (fallback): inspect the repo's `.engram/`.** Look at the existing chunks in `.engram/chunks/` — each one
   carries metadata with the `project_name` that whoever exported it used. This confirms under which name the
   historical memories are.

3. **Never assume from the directory name.** If the `CLAUDE.md` does not say it and `.engram/` is empty, ask the user
   what the project name is before saving the first memory.

---

## 3. Session cycle

### Session start — import memories

**ALWAYS** when starting to work, before anything else:

```bash
git pull                    # primero traer chunks nuevos del equipo
engram sync --import        # carga los chunks de .engram/ a la DB local
```

`engram sync --import` is **idempotent** — chunks already imported are ignored. It auto-detects the chunks in
`.engram/` of the current directory.

Then, from the agent session, bring up the relevant context:

```
mem_context(project: "ProjectName")
mem_search(project: "ProjectName", query: "tema sobre el que voy a trabajar")
```

### During the session — save proactively

**Do not wait for the user to ask you to save.** The engram protocol is *always-active*: save with `mem_save` as soon
as something worth remembering across sessions shows up.

**What to save:**
- Architecture decisions and their reason
- Bugs found and how they were solved (especially the non-obvious ones)
- Project conventions discovered during the work
- Environment configurations (test connection strings, URLs, ports)
- Recurring problems and their solutions (lessons for the next person)
- State of tasks in progress at the end of the session
- Spec anchors discovered while implementing stories (the story said X, reality is Y)

**What NOT to save:**
- Source code (it is already in git)
- Information that already lives in `CLAUDE.md` or in a skill
- Production credentials or secrets
- Personal notes, in the repo's project (see below)

### The save reminder

The engram plugin for Claude Code reminds the agent to save memory when 15 minutes have passed since the last save
("MEMORY REMINDER: It's been over 15 minutes since your last save…"). After each reminder it stays quiet for
`ENGRAM_NUDGE_COOLDOWN_SECS` seconds. engram ships 900 (15 minutes): measured on one machine, it fired 1,024 times in 70
sessions in one week, one every 21 minutes at the median.

The harness sets that pause to **one hour** (`3600`) in the `env` of `~/.claude/settings.json`, on install and once a
day at startup (`scripts/setup/ensure-engram-claude.js`). That leaves about 400 a week. The reminder is not turned off:
saving stays proactive.

- A value you set yourself in that variable is left alone. For another number, change it there.
- `TYCON_ENGRAM_NUDGE_SPACING=0` keeps the harness from writing it.
- Uninstalling the harness removes it, if the harness set it and it is still `3600`. Yours, or one you changed, stays.
- New sessions pick it up: a session already open keeps the pause it had.
- Codex reads the same variable, but from its own environment: the harness does not write it there.

### Personal notes are not uploaded

**What is personal.** What talks about the person and not about the project: their preferences ("prefers the
summary first"), their machine (paths, installed programs, how their terminal starts) and their accounts (users,
timers, their own services). If the note helps someone else working in the same repo, it belongs to the project. If
it only helps whoever wrote it, it is personal.

**Where it goes.** Each person has their own engram project, for example `personal-<your user>`. No repo names it in
`.engram-project`, so it is never synced and never travels with a commit. Save with that project and with personal
scope: `mem_save` with `project: "personal-<your user>"` and `scope: "personal"`.

**The guard.** Before `.engram/` is uploaded, the commit hook looks at the memory about to travel. If a file holds a
note with `"scope": "personal"`, the commit is not created, the memory is not staged and the message names the note.
It blocks from the first commit, with no shadow mode: the field is exact, so there are no false positives to measure.
Also, a note that gets in stays in the repo's history. engram 3.7 no longer exports personal notes; the guard covers
older versions and anything someone stages by hand.

**How to remove it.** The guard prints the command with its path. It removes the personal notes from the pending
files and keeps the rest:

```bash
node <harness>/scripts/lib/engram-chunk-secrets.js --repo . --strip-personal          # says what it would remove
node <harness>/scripts/lib/engram-chunk-secrets.js --repo . --strip-personal --apply  # removes them
git add .engram/    # and commit again
```

To keep the note, save it first in your personal project (`engram save "<title>" "<text>" --project
personal-<your user> --scope personal`).

**The ones already uploaded.** `--personal-committed` lists the personal notes in the memory already committed.
`--strip-personal --committed --apply` removes them from those files and lowers the count in the index. That changes
memory already uploaded: it goes in its own pull request for the repo, and the git history keeps the old version.

### Session end — the memories travel with the next authorized commit

When closing the session you do not export by hand: what is exported is committed in the same act, or it is not
exported (a `.engram/` staged without a commit clashes with the `pull --autostash` of the next start). With
`.engram-project` at the root, the pre-commit hook exports and stages `.engram/` inside the next commit the dev
authorizes. Without that file, right before that commit and in the same act:

```bash
engram sync --project ProjectName   # escribe chunks nuevos a .engram/
git add .engram/                    # y el commit autorizado, a continuación
```

The commit and the push follow Rule #0 of `git-commit-conventions.md`: they go when the dev authorizes them, together
with the rest of the work — not a commit of their own when closing the session.

The **`.engram/` directory is versioned in git** — that is how memories are synced between machines and between devs.
Without the commit + push, the memory stays only on your laptop.

> **Automated since 2026-07-13**: the hook [`scripts/hooks/engram-pre-commit.sh`](../../scripts/hooks/engram-pre-commit.sh)
> (installed by default by `install-tycon-hooks.sh`) runs the `engram sync` + `git add .engram/` by itself, before each
> `git commit` from the agent session (on `git push` it does nothing since 2026-09-16: syncing there leaves the index
> modified without a commit and the next start clashes) (the hook is registered in both tools). **It requires a
> `.engram-project` file at the repo root** with the canonical project name (e.g.
> `echo "NimboBackEnd" > .engram-project`) — without that file the hook does nothing and the step stays manual.
> Global opt-out: `TYCON_ENGRAM_HOOK=0`.

**When the repo you commit in does not keep memory and the project keeps it in another one** (the public repo of a
project whose memory lives in a private repo, for example): a commit there exports nothing, anywhere. The hook does not
write in a repo without `.engram-project`, and it does not export to the other clone from there either: what is left
unstaged in a repo where nobody is committing never travels. `engram sync --project X` exports everything pending for
the project, saved from whatever session: the next commit made **in** the clone that keeps the memory exports and stages
it. Delay is lost, not memory. Two things to watch: the session working in the repo without memory has to save with the
project's `project` (there is no `.engram/config.json` there to say it: it is the rule from section 2, and here there is
no safety net), and `harness.js doctor` reminds you where that memory travels when the machine declares its private
clone (`paths.maintainers`).

Optional before the commit, close the session formally so a session summary is left:

```
mem_session_summary(project: "ProjectName")
mem_session_end(project: "ProjectName")
```

---

## 4. MCP tools quick reference

All the tools live under the `mcp__engram__` prefix (with the old engram plugin, which carries its own server,
`mcp__plugin_engram_engram__`; under Codex, always `plugin_engram_engram`). All of them accept (and require) the `project`
field.

| Tool | When to use it |
|------|---------------|
| `mem_session_start` | When starting a work session in a project (optional if you are going to use `mem_context` directly). |
| `mem_context` | First call of the session: brings the project's recent context. Use it as a "warm up". |
| `mem_search` | Search memories by text/topic. Use it BEFORE starting a task to see if there is prior context. |
| `mem_save` | Save a decision, bug, convention or discovery. Use it PROACTIVELY during the session. |
| `mem_update` | Update an existing memory when reality changes (e.g. URL, version, revoked decision). |
| `mem_get_observation` | Read a specific observation by ID when `mem_search` returned a hit and you want the full content. |
| `mem_suggest_topic_key` | Suggest a canonical `key` for a topic (useful before `mem_save` to keep naming consistent). |
| `mem_save_prompt` | Save a reusable prompt (less common day to day). |
| `mem_capture_passive` | Passive context capture; leave it to the harness. |
| `mem_session_summary` | When closing the session: summary of the work done. |
| `mem_session_end` | Formal session close (after `mem_session_summary`). |

Minimal typical flow of a session:

```
1. engram sync --import                                    (shell, una vez)
2. mem_context(project: "X")                               (el agente, inicio)
3. mem_search(project: "X", query: "tema")                 (el agente, al empezar cada tarea)
4. mem_save(project: "X", key: "...", content: "...")      (el agente, durante el trabajo)
5. mem_session_summary(project: "X")                       (el agente, al terminar)
6. (el export viaja con el próximo commit autorizado: el hook, o sync + add justo antes de ese commit)
```

---

## 5. Anti-patterns

Things NOT to do, with the reason:

### Do NOT assume the project name from the directory

If the directory is called `BackEnd` and you save with `project: "BackEnd"` (or worse, without passing `project`), the
memories end up orphaned. Always read the repo's `CLAUDE.md` or the chunks in `.engram/` to find the canonical name.
See section 2.

### Do NOT leave `.engram/` out of the commit

If `engram sync --project X` runs but `.engram/` does not go into the commit the dev authorizes, the new memories stay
only on your machine: the rest of the team (and you yourself from another machine) do not see them. With
`.engram-project` at the root, the hook adds it by itself; without it, `git add .engram/` before that commit.

### Do NOT skip `engram sync --import` at session start

If someone on the team pushed new memories and you do not import, you work with old context. Worse: if you save
memories about a topic someone else already solved, you are going to duplicate or contradict what exists. **First
`git pull`, then `engram sync --import`, then work.**

### Do NOT save code, production credentials or already versioned content

Engram is for **metadata about the code** (decisions, bugs, conventions), not for the code itself. The code is already
in git. Production credentials never go to engram (they stay in secret managers). Do not duplicate either what is
already in `CLAUDE.md` or in a skill — that is already loaded automatically.

### Do NOT call `mem_*` without `project`

Even if engram has a per-directory default, **never rely on it** in TYCON. The default is almost always wrong for our
repos. Pass an explicit `project: "X"` always, in every call, without exceptions.

### Do NOT wait for the user to ask for `mem_save`

The team's engram protocol is proactive. If you solved a non-obvious bug, discovered a convention, or made an
architecture decision, **save it now** — not at the end, not "when it is needed". In 3 months nobody will remember it
(not even you).

### Do NOT change the historical `project name` (without really consolidating)

A rename "in name only" leaves the historical memories under the old name, unreachable. If a
name has to change, the change is a **full consolidation**: migrate the observations
to the new name + pin `.engram/config.json` in each repo + update the `CLAUDE.md` files. The
canonical name is the one in the repo's `CLAUDE.md`, period.

**Totora was already consolidated (2026-08-20/22)**: the 4 repos use the single project `totora`
(pin `.engram/config.json` at the root, `Backend/`, `FrontEnd/` and `Project/`), and the ~250
historical observations spread across 11 names (`TotoraBackend`, `TotoraCustomForms`,
`TotoraProject`, etc.) were migrated to `totora` on 2026-08-22. **The old names are NOT used
anymore**: an explicit `project: "TotoraBackend"` today re-fragments the memory that was just
brought together — with the pin in place, the correct thing is to pass no override or to pass `totora`.


## Local index: the memory index does not travel through git

**What it is.** Memory travels in two pieces: the chunks (`.engram/chunks/<id>.jsonl.gz`, the data) and the index
(`.engram/manifest.json`, the list of which ones exist). Each pull request that adds memory appends a line at the end
of the index, and two such pull requests clash on those same lines. In a repo on **local index** the index is not
committed: the chunks stay in git and each clone builds its index from them. Two pull requests that add different
chunks merge by themselves.

**Who rebuilds it.** The harness, without anyone asking: when the session opens (before `engram sync --import`) and in
the pre-commit check (before exporting). It adds one entry for each missing chunk and deletes none. Each entry is
placed by the newest date its chunk carries inside: the importer applies the chunks in index order and the last write
wins. A chunk without a date goes at the end and a warning is shown; an unreadable one is left out with its reason. By
hand:

```bash
node <arnés>/scripts/lib/manifest-engram.js rebuild --repo <repo>      # 0 sano · 1 algo quedó afuera · 3 no aplica
```

**How a repo is switched.** One command, on a new branch from `main`. It adds the line to `.gitignore`, removes the
index from git without deleting the local file and leaves it declaring all the chunks. It leaves both changes staged;
the commit and the pull request are yours:

```bash
node <arnés>/scripts/lib/manifest-engram.js adopt --repo <repo>           # en seco: dice qué haría (sale 1)
node <arnés>/scripts/lib/manifest-engram.js adopt --repo <repo> --apply   # 0 hecho o ya estaba · 3 no pudo, y dice por qué
git commit -m "chore(engram): el índice de memoria no viaja por git"
```

It is the two-line change (`.engram/manifest.json` into `.gitignore` and `git rm --cached .engram/manifest.json`),
with two precautions: it does not repeat the rule if it was already there, and it does not remove the index from git
if another rule still includes it. Out of git and not ignored, the next `git add -A` would bring it back.

**Why this way out and not another.** Merging the JSON at merge time does not work in a pull request: `merge=union`
joins lines and can leave the JSON invalid, and Azure DevOps and GitHub do not run custom merge drivers on the server
side. With the index in git, every pull request that adds memory clashes with the one that got in before it. Resolving
it forces a new push, and that wipes the approval.

A repo is on local index when `git check-ignore -q .engram/manifest.json` exits 0 and the index is not in
`git ls-files`. The pre-commit check, the CI gate and the audit detect it by themselves: they do not cross-check lost
entries and they say «índice local: no viaja por git» (local index: does not travel through git). The maneuver below
(conflict in the index) still applies to repos with a versioned index.

**The transition.** The pull requests open when the change gets in clash ONE last time: their branch modifies the index
and `main` deleted it. It is resolved on the branch:

```bash
git merge origin/main
git rm --cached .engram/manifest.json      # el choque «modificado contra borrado» se resuelve borrándolo de git
git commit
```

To know which ones are going to clash before merging the change, for each open pull request:

```bash
git merge-tree --write-tree origin/main origin/<rama-del-pedido>   # sale ≠ 0 si choca, y nombra el archivo
```


## Conflict in `.engram/manifest.json` — the right maneuver (ENGRAM-MANIFEST-1, 2026-08-22)

The manifest is a list where each branch/session that syncs appends its entry at the end — two
branches that touched memory will conflict there ALMOST ALWAYS when merging (measured: it happened in both
merges of 2026-08-22). **When you bring `main` into your branch, one command resolves it** and keeps the chunks of both
sides:

```bash
git merge --abort                                             # sólo si ya tenés el merge chocado a medias
node <arnés>/scripts/tools/catch-up-main.js --repo <repo>     # 0 hecho o al día · 1 no lo une y deja la rama como estaba
```

The chunks in `main` keep their order and the branch's go in by date. If both changed `version`, the highest one stays.
It does not join them if one side cannot be read, if only one of them is missing a chunk that was already there (a short
index loses memory without an error), if both changed the same chunk in different ways, if a new chunk has no date, or if
one side deleted the index (the transition above). In those cases it is by hand, and **it is NOT merging the
JSON line by line**:

```bash
# 1. Quedarse con el manifest de la rama que MÁS entradas tenga (casi siempre main)
git checkout --theirs .engram/manifest.json    # o --ours según de qué lado venga el histórico
python3 -c "import json;print(len(json.load(open('.engram/manifest.json'))['chunks']),'entradas')"
ls .engram/chunks/*.jsonl.gz | wc -l           # ¿cuántos chunks hay en disco?

# 2. Si faltan entradas, agregarlas a mano (el formato no tiene checksums):
#    {"id":"<nombre del .jsonl.gz sin extensión>", "created_by":"<vos>",
#     "created_at":"<ISO Z>", "sessions":0, "memories":<líneas del chunk>, "prompts":0}

# 3. Verificar ANTES de commitear que un importador ve TODOS los chunks:
T=$(mktemp -d); cp -R .engram "$T/.engram"; (cd "$T" && engram sync --import --project <nombre>)
#   → tiene que decir el número de chunks que hay en disco. Si dice menos, el manifest está corto.

git add .engram/ && git commit
```

🔴 **Do NOT delete the manifest hoping it regenerates.** It looks like
`git rm .engram/manifest.json && engram sync` "regenerates the index from
the .jsonl.gz files". **Measured on 2026-08-22 and it is false**: `engram sync` **exports what is pending**, it does
not rebuild — and if it had already exported, it leaves a manifest of **1 entry with 19 chunks on disk**.
The damage is of the worst kind: a short manifest **gives no error**. The other machines import too little
and the symptom is a reassuring `no new chunks`, that is, team memory lost in silence.

The real data lives in the chunks (`.engram/chunks/*.jsonl.gz`); the manifest is the index that
says which ones exist, and **if a chunk is not listed, for the other machines it does not exist**. The net that comes
with it: `engram-pre-commit.sh` validates the manifest
BEFORE staging it (conflict markers or invalid JSON → it is NOT staged, the commit stops
visibly and the warning carries this maneuver). Why: an unconditional `git add` "resolves" the conflict
without looking, and the merge reaches main with markers inside the JSON.

## The commit stopped you: «el índice de memoria PERDIÓ entradas» (the memory index LOST entries) (2026-09-17)

Before each commit, the harness cross-checks the index (`.engram/manifest.json`) against the files in
`.engram/chunks/`. If **this** commit is about to leave out an entry that `HEAD` declares —or to
add a memory file without declaring it—, the commit is **stopped**. The message carries the exact
command. It does not repair by itself, on purpose: changing the index without it being seen is the same silence the
guard fights.

```bash
# El comando que el bloqueo nombra (ruta absoluta, funciona desde cualquier carpeta):
node <clon del arnés>/scripts/lib/manifest-engram.js repair --apply --repo <el repo>
git commit …          # de nuevo: la reparación deja el índice stageado
```

**What `repair` does**: for each file without an entry it looks for the **exact** entry engram wrote
at some point, going through the whole git history of the index —including the other side of a merge and the
unmerged branches—, and only if nobody ever had it does it rebuild it by counting the chunk itself. **It never
invents** (what is unreadable it says and does not touch), **it never deletes** (an entry whose file is not there, or
a repeated one, is listed for you to decide) and **it does not reorder** the ones already there. Without `--apply` it
tells you what it would do and where each one would come from, without writing anything.

**What it does NOT stop** (on purpose — a guard that bites for something someone else broke gets turned off within a
week): the drift that was already there before, and what could not be measured. Both warn with the same command.

| Situation | What happens |
|---|---|
| This commit loses an entry, or leaves a file undeclared | 🛑 **stops** |
| The index was already incomplete and this commit does not make it worse | ⚠️ warns, passes |
| It could not be measured (broken index, no `jq`, no `node`) | ⚠️ says «no pude medir» (I could not measure) — never «sano» (healthy) |
| Everything adds up | silence |

**Escapes** (both get recorded): `TYCON_ENGRAM_MANIFEST_GUARD=0` in the environment turns off the
block but not the warning; `TYCON_ENGRAM_MANIFEST_OK=1 git commit …`, attached to the command, applies only
to that commit.

**The same criterion runs at two other moments**: the morning notice publishes it for all your
repos (and gives you the command per repo), and the server check applies it to each pull request — which
is the only thing that sees the commits made outside the assistant: the Azure web UI, another machine, a skipped
hook. All three ask the same file (`scripts/lib/manifest-engram.js`): if the criterion
changes, it changes in all three at once.

**To look at it without committing anything:**

```bash
node <clon del arnés>/scripts/lib/manifest-engram.js cross --repo <el repo>    # 0 sano · 1 deriva · 3 no medido
```

> **Multi-model**: engram is configured ONCE (Claude side); the Codex deployer translates the server by itself. The
> memory is THE SAME for both tools.
