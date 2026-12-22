# The harness's installation and update mechanism (`harness.js`)

In Spanish: [installation-mechanism.md](installation-mechanism.md).

## What it is

A program —`scripts/setup/harness.js`, Node ≥ 20, no dependencies, a single one for Mac, Linux and Windows— that takes the place of
the startup line each dev used to write by hand. It installs with one command, follows a channel, updates by itself or warns according to the
policy, leaves state, and starts from a fixed copy that does not live in the tree it updates. **The usual installer
(`scripts/install-tycon-hooks.sh` and its `.ps1` twin) is still the one that applies** the hooks, blocks and links on the machine:
`harness.js` calls it.

| Command | What it does | Touches the machine |
|---|---|---|
| `install [--channel <c>] [--local <clon>] [--from-existing] [--source <url>]` | first installation from a clone: link, state, fixed startup copy, startup line, `@import`, applier. `--from-existing`: only the state and the line over a clone and a link that are already there (the applier calls it) | yes |
| `startup [--force]` | what each session's startup line runs: engram if it is on, `update` according to the policy, **the applier always**, health check and, once a day, the comparison of what is installed with what is declared (if a difference remains in the registry of hooks and settings after applying, the startup notice says so); it always exits 0 | yes (according to policy) |
| `update [--check] [--dry-run] [--yes]` | brings the channel's tip of **each source**; with a new version: moves the trees, applier, health. `--check`: 0 up to date · 3 there is a new one · 2 I could not look | yes / no |
| `apply` | runs the applier | yes |
| `version [--json]` | installed version, channel, mode, sources, shas | no |
| `doctor [--json] [--fetch]` | read-only diagnosis (`--fetch` is the only exception: it writes `FETCH_HEAD`) | no |
| `channel [latest\|stable]` | shows or sets the channel in the machine's configuration (`~/.tycon/config.json`; on a machine not yet moved, `~/.claude/tycon.json`) | only that file |
| `rollback …` · `uninstall …` | the rollback that stays and the uninstall of only what was registered | yes |
| `link --local <clon> [--allow-temporary]` / `link --managed` | developer mode: the link points to an own clone and `update` does not touch its git | link and state |

(`<clon>` is a clone.)

## Where each thing lives

Everything in this section lives in **the state folder in use**: `~/.tycon/state`. On a machine not yet moved it is
`~/.claude/.tycon-pipeline`, with the same files inside. The rule is read from the disk (`tycon-home.js`): if
`~/.tycon/state` exists, that is the one; if not, the usual one. On a moved machine the usual name stays as a link to
the state in use while something names it; once nothing names it, startup retires it (`doctor` says whether it was
retired or why it stays).

- **The state**: `~/.tycon/state/harness-state.json` (`schema: 1`): `mode` (`managed` | `developer`), `tree`,
  `sources` (in the internal repos there are two: `harness` and `agent_skills`, each one with `url`, `ref`, `rewrites`, `commit`,
  `previous`), `channel`, `version`, `managed` (the registered pieces), `hold` (the hold a
  `rollback` leaves), `notice` (the pending notice the synchronous hook prints), `last_fetch`, `last_apply`,
  `last_health`, `failed`, `bootstrap` (the sha256 of the fixed copy), `repoint` (the move of the skills clone: see «The skills
  key»), `first_install` (`{ at, version, fresh }`: it is written only when creating the state from scratch, with `fresh`
  false if the folder already had traces of the pipeline; `first-story.js` reads it to know whether a story is the machine's first). An unreadable state is **not** «not installed»: the commands
  exit 2 naming the problem; `startup` warns and touches nothing.
- **The lock**: `~/.tycon/state/harness/harness.lock` (`mkdir`, pid inside, orphaned after 10 minutes). Every
  command that writes takes it and rereads the state inside. The second session that arrives while the first one works leaves
  silently with 0 (`startup`) or exits 3 «otra sesión está actualizando» (another session is updating). The applier launched by `harness.js` receives
  `TYCON_HARNESS_LOCK_HELD=1` and does not take its own.
- **The log**: `~/.tycon/state/harness/startup.log` (rotated at 1 MB). `startup` sends every error there and
  **one** line to stdout.
- **The fixed startup copy**: `~/.tycon/state/harness/{bootstrap.js, bootstrap-fallback.sh, bootstrap-fallback.ps1}`.
  The startup line calls **that copy**, not the tree:
  - Mac/Linux: `node "$HOME/.tycon/state/harness/bootstrap.js" || bash "$HOME/.tycon/state/harness/bootstrap-fallback.sh"`
  - Windows: `pwsh -NoProfile -ExecutionPolicy Bypass -Command "node '<HOME>/.tycon/state/harness/bootstrap.js' || & '<HOME>/.tycon/state/harness/bootstrap-fallback.ps1'"` — without any `$`: on Windows, Claude Code launches the hooks through Git Bash, which eats what starts with `$`; the previous form (`if ($LASTEXITCODE -ne 0)`) exited 1 in every session, and `startup` moves it to this one by itself
  - On a machine not yet moved, both forms name `.claude/.tycon-pipeline` where this says `.tycon/state`.

  `bootstrap.js` checks the Node floor, that the link resolves and that the tree has `harness.js`, and launches `harness.js
  startup`; if any of that fails, the shell fallback does the usual `git pull --ff-only --autostash` on both
  repos and runs the applier. That way a broken `harness.js`, a dangling link or a version that does not start do not leave a machine
  stuck. The copy **is only refreshed** from the tree when an `update` passed the health check, or in `install`. It is the
  doctrine «what is durable does not travel along the broken path».

## The policy: channel and application

Two keys of the configuration (`scripts/lib/tycon-config.js`; variable › `~/.tycon/config.json` › team profile › by
default): `update.channel` (`latest` | `stable`, by default `stable`) and `update.apply` (`auto` | `ask`, by default `ask`).
Variables: `TYCON_UPDATE_CHANNEL`, `TYCON_UPDATE_APPLY`, `TYCON_UPDATE=0` (fully off). The team profile brings
`latest` + `auto`; without a profile (the public copy does not bring it) a machine stays on `stable` + `ask`. While the team installs
from the internal repos, `stable` and `latest` are the same (`main`), and `doctor` warns if a machine with an internal remote was left
on `ask` («una máquina del equipo sin el perfil», a team machine without the profile).

**The update set by the team.** If the profile of the harness's tree says `update.apply: auto`, the application is
`auto` and the update is on even if the machine says `ask`, even if `TYCON_UPDATE_APPLY` says something else and even if
`TYCON_UPDATE=0` is set (`channel.read` returns `locked` and, in `overridden`, what was not used; `doctor` says it in one
line). Neither `TYCON_PROFILE=<ruta>` nor `TYCON_PROFILE=0` changes it: the profile that rules is the tree's, and anyone can set a
variable. Two ways out remain: developer mode (the maintainer's clone does not update by itself) and the emergency
rollback, whose hold lasts until a version later than the undone one comes out (`holdStands`); when it expires, the
update says so in its first line.

«Asking» from a startup hook —which has no terminal— is a **notice** that `startup` leaves in the state (`notice`) and that
the synchronous hook `branch-guard-notice.js` prints, addressed to the person: «decile a la persona; no lo apliques sin que te lo
pida» (tell the person; do not apply it unless they ask you to). The decision is the person's, never the agent's. That hook's «arnés atrasado» (harness behind) shout only sounds in `managed` with
`apply: auto`: in `developer`, in `ask` or with `TYCON_UPDATE=0` being behind is that person's decision and `doctor` says it
(with the update set by the team, `ask` and `TYCON_UPDATE=0` are not used and the machine stays on `auto`).

With `ask`:

- **The notice** brings the number of the new version with its short sha, the installed one, the channel, the command to apply it and
  where to see the changes: on `stable`, the comparison between what is installed and the new one; on `latest`, between the tip of `main` and the
  new one (never between two commits of `mirror/sync`: the old one may have been rewritten); with an internal remote there is no link, and the
  `git log a..b` goes ready to paste. The link's base comes from the fixed origin, never from a constant.
- **How often it looks**: once every 6 hours at most. With `auto` it stays at 10 minutes. An attempt that could not look (without
  network) does not count: it is retried after 10 minutes. `update` by hand always looks.
- **`update` without `--yes`** does not apply: it says there is a new version and adds the same «cambios: …» (changes) line as the notice.
- **`update --yes` asks for a terminal.** Without a terminal —an agent's Bash tool— it exits 2: «`--yes` necesita una
  terminal, o `apply: auto` en la configuración» (needs a terminal, or `apply: auto` in the configuration). With `auto` it does not ask for one: there the person already decided.

**`latest` + `auto` on a public copy** is receiving what the harness team pushes, within minutes and without your own review. That is
why the program does not let you reach that combination without the person saying so: writing `auto` in their own hand (the variable, or
`update.apply` in the machine's own configuration) is already confirming it; and `channel latest` or `install --channel latest`, when the
application is already `auto` by file, ask in the terminal (without a terminal, 2). `doctor` reminds it on every run.

## How it updates

`update` works on **all the sources** of the state, `agent_skills` first and `harness` afterwards, and only runs the applier
when both advanced; if one cannot, it moves none and names the reason. Per source: on a ref that **is not
rewritten** (internal `main`) it does `git fetch origin <ref>` and advances with `merge --ff-only` (local changes are set aside in its own
stash; only the untracked files of `.dashboard/` are set aside by themselves; if it diverged it touches nothing); on a ref that **is rewritten**
(the two of the public repo: see «The channels and the versions») it works on a local branch `tycon/installed` and takes it to what was
fetched with `reset --hard`, only without changes in the tracked files; what the person created separately does not block it. Before moving it saves `previous` in the state and in
`refs/tycon/previous/<fuente>` (source). Never `git pull`. Without network it ends in ≤ 15 s (`TYCON_UPDATE_NETWORK_BUDGET_S`) and says «sin
red» (no network). It refuses if a source's `origin` is not the one `install` fixed (`sources[].url`); if the change is on purpose,
`install --source <url>` re-fixes the source whose current `origin` is that URL.

## The channels and the versions

- **Which ref each channel follows** in a clone of the public repo: `latest` is `refs/heads/mirror/sync` and `stable` is
  `refs/heads/main`. Both are consumed the same way —local branch `tycon/installed` and `reset --hard` to what was fetched—, because the commit of
  `mirror/sync` someone installed stops being an ancestor of everything when the branch is rewritten. The ref comes from the policy in force
  in each `update`, `startup` and `doctor --fetch`: changing the channel through the variable, through the machine's configuration or through the profile counts the same
  as `channel`. If `mirror/sync` is not there, or its number is lower than `main`'s, `latest` reads `main`.
- **How a clone of the public repo is recognized**: by its remote, compared against the list the exporter leaves in the copy
  (`scripts/setup/public-remotes.json`; in the internal repos that file does not exist). With any other remote, both channels
  are `main` without rewriting: it is an internal clone, and `doctor` says so.
- **The number**: `YYYY.MM.DD.N`, and **one version comes out per day**: when the Windows night, scheduled or launched by hand, runs whole and ends green, a workflow
  (`.github/workflows/version-tag.yml`, with `scripts/ci/version-tag.js`) puts the `v<number>` tag on the `main` commit
  that night tested. A red night, or a partial run, gives no version. A person approves the second one of the same day (in UTC).
  The **urgent** one is launched by hand: it goes through a short Windows test and a person approves it too. Two versions never take the same number, and the number never goes down. `version.json` brings `"numbering": "merge-tag"` and
  its `version` stays fixed: it is the **floor**, the number a machine with the earlier code sees (it only looks at that file). The
  number of a commit is that of its tag; a commit without a tag and without the mark, that of its file (the earlier ones). A
  tip with the mark and still without a tag **is not downloaded**: the machine follows the last numbered version `main` contains.
  The machine without a clone checks it with the API before downloading (one query, only if there is something newer): a tag on
  a commit that is not in `main` is not installed. With no numbered version it waits, and says so after hours; with one, it says so after 7 days of merges without a number. The clone brings the tags in the same
  `fetch`; the machine without a clone, in the same `info/refs` (with a saved permission, one more API query, only if the tip
  brings the mark).
- **Do not go down**: it is decided by number (numeric parts: `2026.09.30.10` is greater than `2026.09.30.9`), not by ancestry. Moving to
  `stable` with a newer installed version does not go down: «instalada X, estable Y: no se baja; para volver, `rollback`» (installed X, stable Y: it does not go down; to go back, `rollback`), and it applies
  the next stable one greater than or equal. An equal number with a different sha is applied in a clone (with the number by tag it does not happen:
  each version has its own).
- **What the person created inside the clone** (an own skill in `skills/`, for example) does not block the move. It is blocked
  only by an untracked file whose path collides with one the new version brings: there nothing is touched and the path is named.
  What on disk is the same file also collides even if it differs in upper/lower case or in the form of an accent (Mac and
  Windows do not tell them apart), and an own folder that is a whole git repo, if the new version brings any path
  under it. If the untracked files cannot be listed, it does not move either. What is **ignored** by git does not count: it is assumed
  to be regenerable.
- **With a rewritten ref it only moves from `tycon/installed`**, or the first time: with `HEAD` on the registered commit, or on a
  simple advance of the default branch (a `git pull` by hand, or the startup's shell fallback), which is re-registered and
  goes on. On an own branch or with own commits it touches nothing and warns; the remedy it prints never names a branch
  that does not exist (before the first update: `git -C <clon> checkout -b tycon/installed <commit registrado>`, the registered commit).
  Careful: `tycon/installed` belongs to the mechanism; an own commit made on it leaves the branch at the next update
  (it stays in `refs/tycon/previous/<fuente>`), and `doctor` says so.
- **If a version's number cannot be read** (a broken `version.json`, a damaged object, the time cap), it is not «without a
  number»: `update` moves nothing, exits 2 and names the ref and the file, on both channels.
- **A ref that cannot be read is not a ref that does not exist.** If the mechanism's branch, `HEAD` or a fetched ref are
  damaged or git does not answer in time, `update`, `rollback` and `doctor` move nothing and name what they could not read. The
  startup notice says it in one line —what it could not read from which clone— and does not judge the branch or advise anything.
- **Where each thing is said**: «no se baja» (it does not go down) is said by `update`, `update --check` (it exits 0), `doctor --fetch` and `channel
  stable` at the moment; `startup` leaves it only in its log, not in the notice (it would repeat it in every session for a state
  that is normal). That the remote is not the public one is said by `doctor` and `channel`, never by `startup`. And «a team machine
  without the profile» comes out only in a real internal clone: a tree without the list of the public repo's remotes.
- **A clone from before the copy brought the list** is recognized as public by itself, the first time its tree brings it
  and its fixed origin is in it. Never the other way round.
- **Changing channel frees the next look** —through `channel`, through the file by hand or through the variable—, including that
  of an attempt that could not look: otherwise, on `ask` the change would not be seen until 6 hours later. The previous channel's notice
  does not survive the change, and an `update` that finds the harness up to date also removes the old «available».
- **The re-registration** of a simple advance holds up to the tip and up to a published commit that is not the tip; it stays in the
  log (`startup.log`), not in the output.

## The skills key: two clones, re-pointing and going back

The two internal repos —the harness and agent-skills— were joined into one, with both whole histories: from that cut the
harness's clone brings `skills/`, `agents/` and `packs/` at its root. The machines do not move that day. Three machine shapes
remain, and every command of the mechanism (`version`, `doctor`, health, `rollback`, `uninstall`) works in all three:

| Shape | What there is on the machine | Sources in the state |
|---|---|---|
| Two clones (the transition) | the harness's clone, which already brings the skills, and `~/.claude/agent-skills`, the old clone, from which the machine keeps reading them | `harness` and `agent_skills`, each one with its repo |
| Two clones, the old one re-pointed | the same, but the old clone follows the unified repo and is on the same commit as the harness | `harness` and `agent_skills`, both with the unified repo |
| A single tree (the new machine) | one clone; `~/.claude/agent-skills`, `skills` and `agents` are links to it | `harness` |

**In the transition nothing is noticed.** The installer prints and moves nothing because of that state (it is decided by
`separateSkillsClone()` of `scripts/lib/canonical-path.js`, the same for the `.sh` and for the `.ps1`), `settings.json` stays
as it was, and `doctor` says it once, as data: «dos clones: en transición» (two clones: in transition). A real folder in
`~/.claude/agent-skills` that is not a clone of agent-skills still warns, as always.

**The key** is `update.skills_source` (`scripts/lib/tycon-config.js`; variable `TYCON_UPDATE_SKILLS_SOURCE` ›
`~/.tycon/config.json` › team profile › by default). It is `separate` (by default: each clone follows its repo) or
`unified`. Another value is a policy error: `update` moves nothing and says so. The variable only counts for that
command —a move made with it is undone in the next session—: to leave a machine re-pointed, the key goes in
the machine's configuration or in the profile. And the machine's line beats the profile: a machine with `separate` in its own does not
re-point even if the profile says `unified`.

**The move** (`scripts/setup/harness/repoint.js`) runs by itself with the key on `unified`, the machine on `managed` and the
policy on `auto`, from `startup` or `update`, before looking whether there is a new version. Since the history is joined, the old
clone advances **in a straight line** to the unified repo and nothing moves on disk:

- First it only looks, and if something does not fit it **touches nothing** and names the cause with its command: the harness's clone already brings the
  skills, both clones are on `main` and without own commits, and the unified repo answers (the only call out to the network).
- The commits come from **the harness's clone on the same machine**, through its folder: it is the same repo and it is already downloaded.
- It takes the backup, notes the move «en curso» (in progress) in the state and only then moves: the reduced view, the advance
  (`merge --ff-only`) and the `origin`. If a step fails it undoes what was done; if the session dies in the middle, the next
  startup finds it «in progress» and undoes it before deciding anything.
- The old clone is left on the same commit as the harness, showing only `agents/`, `skills/`, `packs/` and the files at the
  root (so nobody runs the installer from there), with what is unversioned, ignored and the stashes where they were. Where it
  came from —repo, commit and git configuration— stays in the state (`repoint.applied.from`) and in `.git/tycon-repoint.json`
  of the clone itself: the state is lost on uninstalling and the clone is not.
- With the policy on `ask` it does not move by itself: it leaves the notice and it is applied with `update --yes`. In developer mode or with
  `TYCON_UPDATE=0`, neither (unless the team profile sets `auto`: there neither `ask` nor `TYCON_UPDATE=0` are used).

**When it cannot go through**, **no** source is updated, `doctor` stays red («la llave pide el repo unificado y
este clon sigue en el viejo», the key asks for the unified repo and this clone is still on the old one) and the notice comes out in every session, with the cause and its command. That machine stays frozen
—harness and skills— until the person fixes it. The permanent causes are not retried by themselves while what was
looked at does not change (`harness.js update` by hand always retries): the old clone on another branch or with own commits; a file
of the person —unversioned, ignored or modified without committing— in the path of what arrives (it stops, it is not set aside
by itself); a history that is not joined. The transient ones are retried at every startup: without network, or a file of the clone held by
another program (the usual thing on Windows).

**The guard: nobody is left without skills.** A version whose tree does not bring `skills/tycon-pipeline` is not applied to the source
from which that machine takes the skills —the re-pointed clone, or the single tree—: it warns and the machine keeps what it
has. It holds in the two updaters: `harness.js update` and the startup's shell fallback. On the two-clone machine without re-pointing the harness does follow `main` even if `main` goes back
to a tree from before the union: there the skills come from the other clone.

### How to go back

Set `update.skills_source` to `separate` (in the profile, by pull request; or in a machine's `~/.tycon/config.json`).
In its next session each machine goes back by itself: the old clone to its repo and to its earlier commit, showing everything; going and
coming back leave the machine byte for byte as it was. If the old repo does not answer, it touches nothing and says so: that is why
agent-skills is not disabled while a re-pointed machine remains. By hand:
`node ~/.claude/tycon-harness/scripts/setup/harness.js update`. And `main` can go back to a tree without skills without
leaving anyone without them: the re-pointed machines and the single-tree ones do not apply that version, and they warn.

`rollback` does **not** undo the move (it takes both sources back to their previous commit; the clone stays re-pointed), and
`uninstall` neither: it is undone with the key. If the state is lost (uninstalling and installing again), the startup
recognizes the re-pointed clone by its record.

### Where the installer takes the skills from

`install-tycon-hooks.sh` and its `.ps1` twin do not have the skills' path written in: they ask
`scripts/lib/skills-dir.js`, in two ways. To **write** on the machine (the hooks of `settings.json`, the
third-party step, the pieces report) they use what is installed (`~/.claude/agent-skills`) while it exists, and they do not read
`TYCON_SKILLS_DIR`: a variable that points to a working clone does not re-point a machine's hooks. To **run**
the quick suites of each startup, the `.sh` follows the reader's rule —the variable › the clone itself if it brings the
skills › what is installed—, and if they come out red the line says which root they came from. In the transition that means: the hooks
keep running from the old clone, and the quick suites test the skills the harness's clone brings.

### The hooks that were already repeated

The installer recognizes a hook of its own by the real file it names, so it does not register the same one twice even if it is
called through the clone's folder or through the link. The repeated ones a machine already had from before **are not removed by themselves**:
`doctor` says once how many there are and how to remove them by hand, as data,
without putting the diagnosis in red and without touching `settings.json`.

### On Windows

Re-pointing and undoing live in Node: it is the same code on the three systems. On a real Windows machine, the move and the
return **are not measured yet**. That is why the key enters Windows like this: first on
**one** real Windows machine, with a person watching; if it goes and comes back well, it goes into the team profile and they all move.

## Integrity: what it guarantees and what it does not (there is no signature)

git over https guarantees that what arrived is what the server served, and `doctor` that nobody touched it afterwards on the machine.
**It does not guarantee who pushed it.** The origin fixed at install time closes a remote change without notice; nothing closes an account
with write permission that is compromised. The startup line runs freshly fetched code —the new version's applier—
without a checksum or a pinned commit: it is an **accepted** risk (the decision is from 2026-06-09, written
for a small team with two private repos), and it rests on three things: outside, the default value is `stable` + `ask`
(the person decides, on what the team already approved), before every change there is a copy and a rollback, and the combination without
review (`latest` + `auto`) asks for confirmation. The terminal `update --yes` asks for is a step against an agent's
carelessness, not a barrier: a process can fabricate one.

The signature is reopened —the risk stops being accepted just like that— if any of these six things happens:

1. There is a second publisher.
2. An external contributor has merge permission.
3. A server serves the copy outside GitHub.
4. Internal `main` is left without a branch policy, or with robots that push directly. **That is how it is today**: 209 nightly commits in 30
   days and the control of each change with `pr: none`.
5. Someone outside the team uses `latest` or `auto`.
6. Who can edit the publishing pipeline changes: whoever can change its YAML on `main` can use the credential.

What the mechanism does not cover, and stays written: the startup's shell fallback does `git pull` on the current branch, and on
`tycon/installed` it does not update (it only runs the applier); a shallow clone (`--depth 1`) is not contemplated.

## How it reaches a machine that already has the harness

Nobody does anything. The old startup line does the `git pull` and calls the applier; the applier, when it finishes writing
`settings.json` and sees there is no state, runs `harness.js install --from-existing`: it writes the state over the clone, the link
and the agent-skills that are already there, copies the fixed startup and **replaces the old line with the new one only once** (with a
backup of `settings.json`) — only if the session's `node` reaches the floor; if not, the old one stays and it warns. The known forms
of the line live in `scripts/tests/fixtures/startup-lines.json`; a form it does not recognize is not touched (it warns with
the whole line and the text of the new one). From the next session `bootstrap.js` starts. The earlier repairers were
already deleted (T-666): with every machine on this mechanism, they did nothing.

## What the installation changes, declared

`scripts/setup/install-effects.json` is **the** list of what the installation changes on the machine and in how the
assistant works: one entry per installer hook (with the same name as the pieces report), per block of
`claude-md-blocks/`, per `settings.json` setting, per piece of the applier and of the mechanism itself, and per thing that
runs by itself (`kind: task`). Each entry says in one sentence what changes for the person (`does`), where it stops (`blocks`:
nowhere, in any repo, only in a repo under the harness, or only in autonomous mode), when it exists (`when`), its
switch, whether it goes out to the network, where it keeps something, whether the Windows installer does it today, and whether the front page names it.

Three read it: the two public front pages (through their test: each entry marked for the front page
has to be named in both languages), the close of `harness.js install` (how many hooks can stop) and
the plan shown before writing. `scripts/tests/install-effects.test.js` crosses it with the
installer in both directions: a hook, a block, a setting or a background launch without an entry gives red, and an
entry that names something that no longer exists, too. Its shape is validated by `effectProblems` (`scripts/setup/harness/managed.js`).
**A list that is missing or broken is not read as «nothing changes»**: whoever uses it says so.

**When adding a hook, a block or a background launch to the installer**, add its entry to the list in the same commit:
the test demands it. If what you add changes how the assistant answers, stops in any repo, runs by itself or keeps something
on disk, mark `front_page: true` and name it on both front pages.

### The close of `install`

`harness.js install` ends by saying, in this order: the version, the channel and the policy; **what was left**, counted by kind
from the applier's report (hooks —and how many can stop, according to the list—, blocks, settings, git hooks, commands,
links, third-party skills in place and pending —with the third-party step off it says so, and counts none—);
**each of the applier's notices as is** (the line that starts with `⚠`, `🔴` or `🛑` and the indented lines that
follow it; on Windows, also the ones the `.ps1` writes with `! ` and `!! `: before, only the last three
lines of its output reached the log); where the backup copy was left and how to go back (or that it could not be taken: it does not promise one that does not
exist); the log's path; and three lines of «what is next». A second run says «sin cambios» (no changes) and
repeats where the copy from before installing is. An `update` that applies a version adds where the earlier copy was left.
`startup` prints none of this: it stays at one line at most.

If the applier exits other than 0, or the health check does not pass, `install` exits 1 and says what failed, that the
installation **was left halfway** (the state is written and `doctor` details it), where the log and the copy are, and the
two ways out: `install` again, or `uninstall`. `install` again really resumes it: the «no changes» shortcut only holds
for an installation that already passed its health check.

## The plan before writing

`install` no longer writes anything without consent. The order: the requirements (as before) → **the plan** → consent → the
lock → the backup copy → the writes.

- **The plan** gathers three things: what the applier would do (`install-tycon-hooks.sh --check --plan-json <archivo>`: each
  piece with `add`, `update`, `remove` or `keep`, with the same `kind` and `id` as `--report-json`; the python of
  `settings.json`, `sync-claude-md-blocks.sh` and `canonical-path.js` note through `TYCON_PLAN_PIECES`), the pieces of the
  program itself (the link, the state, the fixed copy, the startup line, the import) and the list of effects. `plan.js` says it
  in eight sections: writes · changes in how your assistant works · runs by itself · network · keeps on disk · does not touch · backup
  copy · removes. It is built without the lock, without creating folders and without writing in the HOME (only a temporary one under
  `os.tmpdir()`, which is deleted).
- **Consent**: `--dry-run` only shows the plan and exits 0 (it wins over `--yes`); `--yes` gives it in writing; with a
  terminal, a question «¿Instalo? [s/N]» (shall I install?; `prompt.js`: yes is `s`, `si`, `sí`, `y` or `yes`; anything else is no);
  without a terminal and without `--yes`, the plan and one line, and it exits 2. Nothing to write over a healthy installation: «no changes»,
  without asking or taking a copy. `--from-existing` does not ask: the applier calls it over an installation that already exists.
- **It never installs without a plan**: a broken or missing list of effects exits 2 naming the file; a `--check` that exits
  other than 0, an unreadable plan or one where some step could not note a piece («no pude anotar … en el plan», I could not note … in the plan), 2
  («no pude armar el plan», I could not build the plan). An old applier, which does not know `--plan-json`, is not «nothing to write»: the plan says so
  and consent is asked for anyway.
- **«No changes» is decided by the plan**, not by the program's pieces: with everything on `keep` (also what `install` itself
  would write: the fixed copy and its old modules, the startup line and its repeated ones, the channel) nothing is asked and no piece is
  touched; with something to put back, it is put back. A link to another clone or a startup line it does not recognize
  come out as «ojo:» (careful) above the plan and ask for consent. Building the plan writes nothing, not even the configuration's log of old
  names (`tycon-config.sinAnotar`).
- **The lock and the copy**, after consent: if the state changed while the person was confirming (another session
  installed or updated), it exits 3 without writing; the `reason: install` copy is taken there, before the first write.
- **`apply --dry-run`** shows what the applier would change now, without writing. `apply` alone does not ask.
- **`update`** with the `ask` policy, without `--yes` and with a terminal: it says which sources move and **what changes in the
  behavior** (the installed list of effects against the new version's, through `git show`), and asks «¿Aplico
  ahora? [s/N]» (shall I apply now?). With yes it applies without lifting the hold or retrying a failed attempt (that belongs to `--yes`); with no,
  it exits 3. Without a terminal, as before.
- **Windows**: the `.ps1` gives its plan with `-Check -PlanJson` (hooks, links, blocks and third-party skills; harness.js notes the shared pieces; not the Codex mirror yet). An old `.ps1`, which does not know the option,
  is not «nothing to write»: the plan says «este aplicador no sabe mostrar su plan» (this applier cannot show its plan) and consent is asked for anyway.

Whoever installs without a terminal (a pipeline, a test, the assistant in the team's onboarding) passes `--yes` written: the
lab's helper does not add it by itself. In onboarding, the assistant runs `--dry-run`, shows the plan to the dev and
only with their yes runs `--yes`. Without a terminal the profile is also needed, which `--yes` does not choose: in a
team clone the team profile sets it (`full`); outside, `--profile minimal` or `--profile full`. The suites'
lab (`harness-lab.sh`) brings its own team profile with `full` and nothing else.

## The profiles

Two profiles: `minimal` and `full`. What each one brings is said by `scripts/setup/install-effects.json` (`profiles` in each
entry); the rule: only in `full` goes what can stop, what changes how the assistant answers, what touches git
outside the clone and what runs by itself in the background without belonging to an integration. What belongs to an integration that is on goes in both.

- **The key**: `install.profile` in the harness's configuration (`TYCON_INSTALL_PROFILE` › `~/.tycon/config.json` ›
  team profile). **No default value**: without choosing it behaves like `full`, which is the usual;
  `install` asks it in a first installation (§«The questions»). The team profile sets `full`. A value outside the list is BROKEN configuration, never `full`.
  `tycon-config.js` exports `setKey`, the writer of `~/.tycon/config.json`: it validates, writes atomically keeping the rest
  and warns if a variable beats it or if the installed production brake does not know the section.
- **The applier** (`.sh` and `.ps1`) reads the profile once: in `minimal` it registers only the `minimal` hooks (seven: six that note and the destructive
  commands brake, plus those of each integration that is on) and removes the others with the reason «fuera del perfil minimal» (outside the minimal profile); the destructive
  commands brake (`safety-guard-pre.sh`) is in both profiles and is only turned off with its variable at `0`;
  the two that are born on and belong to `full` (`test-scope-guard-pre.sh`,
  `telegram-zombie-sweep.sh`) only go in with their variable at `1`; it does not
  write the two settings (nor `shared.js`, except on Windows the safety variable
  `env.NoDefaultCurrentDirectoryInExePath`, which goes in both profiles), does not install the git hooks and does not launch the `full` background tasks. With
  the configuration broken, what belongs to the profile stays as it is, and it is said; the exception is the two command brakes, which are
  registered anyway (a new machine is not left without brakes because of a badly written file). Its plan and its
  report speak according to the profile.
- **The blocks**: `<!-- requires-profile: full -->` in the first lines (alone or with `requires-integration`). It is carried by
  `response-style`, `tool-names` and `background-execution`. With `full` or without a value, `CLAUDE.md` stays byte for byte the same.
- **`install --profile minimal|full`**: the plan shows what belongs to that profile, with «perfil: minimal (--profile)» at the top; the
  key is written after consent and before the applier; the state keeps `profile: { value, origin }`. If the
  variable says another value, it exits 2. **The profile change** (`full` → `minimal`): «quita:» (removes) in the plan; a new copy
  `reason: profile`; the applier in the new profile; and `removePieces` removes what was registered that its report no longer
  brings (the settings that keep the harness's value, the git hooks —its own comes back from its `.local`—, the
  exam's trigger). What belongs to others is not touched. If the profile changes through the file, the same routine runs at the next
  `startup` or `apply`, without asking.
- **`doctor`** says «perfil: <valor> (<origen>)» (profile: value, origin) and does not count as missing what the profile does not bring. Health already tolerates events
  without hooks.
- **Windows**: the `.ps1` and its sync filter **their** lists; what on Windows it does not register in `full` does not
  appear in `minimal` either.

## The questions

In a **first installation**, `install` asks what it cannot decide by itself, **before** the plan, and writes the
answers only **after** consent (with `setKey`, before the applier). If the person says no, not even
`~/.tycon/config.json` is left. The text and the reading of each answer live in `scripts/setup/harness/questions.js`; when
it is asked, in `installQuestions` of `harness.js`. The same code on any system. (The questions are asked in Spanish.)

- **The profile**, when nobody said it (neither `--profile`, nor `TYCON_INSTALL_PROFILE`, nor the file, nor the team
  profile): two options with two lines of what each one brings, counted from the list of effects, and **no default
  value** (Enter asks again; it accepts `1`, `2`, `minimal` or `full`). At the third empty or invalid answer, or with
  end of input, it exits 2 «sin perfil elegido no escribo nada» (without a chosen profile I write nothing). **Without a terminal** it exits 2 asking for `--profile minimal` or
  `--profile full`, also with `--yes`: `--yes` accepts the plan, it does not choose. `--dry-run` follows the same rule.
- **The integrations**: only the ones the list of effects offers (`integrations[].offered`: today a time-tracking tool, `engram`,
  `codegraph` and `codex`), each one with what it does and what it asks for; none ticked, Enter is «ninguna» (none), names separated by
  commas; a name that is not offered asks again. `ado` and `telegram` are not asked because they ask for a piece of data: the close
  says how they are turned on (`tycon-config.js set ado.org <url>`). `mailbox` and `nightly` are not offered: they belong to the team.
- **The stack pack**: «¿Usás el paquete del stack en todos tus repos? [s/N]» (do you use the stack pack in all your repos?) → `packs.default` at `all` (with no,
  the factory one stays, `none`, without writing anything).
- **With `--defaults`** (what `npx` passes): it asks none of the three. What nobody set stays at its default
  value —`minimal` («por defecto», by default, in the plan), no integration, no pack— and what was set by option, variable,
  file or team profile wins. With `--yes` it no longer exits 2 because of the profile. With the downloaded version, the plan
  shown before «¿Instalo?» is the short one (`shortPlan` of `questions.js`, five lines counted from the list of
  effects); `--dry-run` keeps showing the detailed one.
- **When it does not ask**: over an installation that already exists (without a chosen profile it follows the rule of «The profiles»: it
  behaves like `full`, and `doctor` warns); and not the integrations and the pack either when the configuration sets the
  profile — a configured machine (the team profile, the file, a variable) is asked nothing; and with
  `--yes` it asks nothing even if there is a terminal (without a profile it exits 2, as without a terminal). Never in `startup`, `apply` or
  `--from-existing`. When it did not ask the integrations, the close leaves ONE line with how to change the profile and the
  integrations (`install --profile … --integrations … --packs …`, or `tycon-config.js set`).
  `--profile` in a first installation with a terminal does ask the integrations: it does not come from the configuration.
- **The options that answer them**: `--profile minimal|full`, `--integrations <lista|none>` (list) and `--packs all|none`. With
  the four (and `--yes`) there is no question and no terminal is needed; without a terminal, what did not come by option is not
  written. An invalid value exits 2 with the valid ones; an option that contradicts its environment variable, 2 naming it.
- **The plan's header** (and the close) say the profile, the integrations and the pack, each one with its origin
  (`respuesta` (answer), the option, `~/.tycon/config.json`, `perfil` (profile), the variable, `de fábrica` (factory)).
- **`node scripts/lib/tycon-config.js set <clave> <valor>`** (key, value): what used to be edited by hand, with `setKey` (a switch
  accepts `true`, `false`, `1` or `0`, and `integrations.codex` also `detect`); it says «before → after» and that it applies at the
  next startup or with `harness.js apply`. `channel` also writes through `setKey`: a single writer of the file.
- **`doctor`** adds the integrations with their origin, the default pack, how many controls that stop are
  registered (naming the ones that stop in any repo) and, without a chosen profile, the notice that it behaves like `full`.
  `--json` gains `profile`, `integrations`, `packs` and `brakes`.
- **Windows**: the same Node code; answering them in a real Windows terminal is still pending.

## The entry scripts: the front page without git

The public front page goes in through ONE path: the `install:core` block is three lines per system —download the script from
`raw.githubusercontent.com`, without a credential (the repo is public), read it, run it—: `get-harness.sh` for bash and
`get-harness.ps1` for PowerShell 7. **Never** a pipe into a shell: the command brake blocks it (`SUP-C1`,
`guides/safety-guard.md`), and with a pipe the standard input is the script and nobody could answer the installation's
questions. The script **does not use git or ask for it**: using the harness is not maintaining it.
The clone stayed as developer mode (`install:clone` on the front page, for whoever changes the harness).

What the script does, in order:

1. It checks the requirements: `node` with the same floor as `NODE_FLOOR` of `harness.js`, `bash`, `python3` and `tar` (the
   PowerShell one: PowerShell 7, `node` and `tar`; outside Windows also `bash` and `python3`). If any is missing, it exits 1 with
   one line for each and a **suggested** command according to the system (Homebrew on Mac, `apt` on Debian and Ubuntu,
   `winget` on Windows, the official page for the rest), which is printed and never run. It downloads nothing. On a Mac without
   the command line tools, `/usr/bin/python3` exists but only asks to install them: if `xcode-select -p`
   fails it is named as missing, with `xcode-select --install`.
2. The credential, **before downloading**: the repo is public and none is needed. If there is a read permission —that of
   `TYCON_GITHUB_TOKEN`, or the one saved in `~/.tycon/config.json`— it uses it; if there is none and the repo cannot be read without it
   (401 or 404), in a terminal it asks for it without echo; without a terminal it exits 1 with the only action (create the permission —the link—
   and pass it). A permission that is not valid exits 1 saying so.
3. It downloads the archive of `main`. **Without a permission** it does not use the API: it reads `main`'s commit from `info/refs` and
   downloads from codeload (`tar.gz/<commit>`); if `github.com` does not answer, it falls back to the API. **With a permission**, through the API
   (`/repos/<org>/<nombre>/tarball/<commit>`): the credential only travels to the API host and the redirect to codeload is
   followed **without** it (the script does both GETs by hand). A 403 from the API cap says until what time, in local time.
   It unpacks it with `tar` in a temporary folder, which is deleted at the end. `TYCON_RELEASE_API`, `TYCON_RELEASE_GIT`
   and `TYCON_RELEASE_ARCHIVE` (tests only) point to the toy server, as in release.js.
4. From that temporary tree: it saves the permission if it asked for it (`harness.js config set github.token`, through stdin, 0600) and
   runs `harness.js install --version latest --repo <org/nombre> <opciones>` (the options that come after `--`) in the
   same terminal, without touching the standard input: the VERIFIED download (tar-reader + the git tree against the commit) and
   the installation in `~/.tycon` are those of «The downloaded version, without git». It is downloaded twice (the script's, to have the installer, and the
   verified one): accepted for simplicity, and said.
   The PowerShell one also accepts the `install` options without the `--`: called from a PowerShell session
   (`./get-harness.ps1 --yes`), PowerShell eats the `--` before it reaches the script.

It installs no packages, does not use `sudo` and does not write outside the temporary folder and `~/.tycon`. The permission's value does not travel
on the command line nor stays in anything written except `config.json`. The bash one has 120 lines at most, so that it can
be read whole, and runs with a Mac's bash 3.2. The PowerShell one carries a UTF-8 BOM and uses nothing that Windows PowerShell 5.1
cannot read before the version check: run with `powershell`, it says it asks for PowerShell 7 instead of cutting off with a syntax
error.

They live in `scripts/setup/` of the public repo, with the repo's address already set (the same one
`scripts/setup/public-remotes.json` declares), and the allowlist takes them like any file of `scripts/`. The script is downloaded without a credential (the repo is
public) from `raw.githubusercontent.com/<org>/<repo>/main/scripts/setup/`, not from the API: it is the first line of the
front page, it never carries the permission header and it does not spend from the API's cap of 60 queries per hour without a credential, which
before left a new machine unable to start. The address by branch stays cached up to 5 minutes: right after
a merge it may download the previous script, which installs the `main` of the moment anyway (it reads it from `info/refs`).
Tests: `scripts/tests/get-harness.test.sh` (T54-T57, against the toy «GitHub» and a witness `git`).
**What is missing**: running the three lines as is on Windows end to end (the 182 runs the clone block today) and on
a Mac and a Linux after the first publication.

## The only thing the team does not test as outside does: the transformed files

The team is going to install the same thing a person from outside installs —the public copy— and on top a **private layer**:
the files the copy leaves out (plans, the team's memory, each product's skills…), copied from the internal
repo. That way, almost everything the team uses is exactly what is published: if something breaks outside, it breaks first
inside.

There is one exception, and only one: **the transformed files**. They are the files the exporter changes when publishing them (it
removes a private part, it changes a name). In those the layer puts the internal version over the public one, so the
team uses the internal one and **nobody on the team tests the version that goes outside**. They are few and they come named: the
`version.json` of each public version brings the list (`transformed`, each path with the name of its adjustment), and `doctor`
counts them in its layer line («M pisados (transformados)», M overwritten, transformed). If a change breaks only the public version of one of those
files, the team's machine does not find out: that has to be caught by the public copy's test, not by daily use.

What `doctor` checks of the layer, without writing anything:

- that the copy plus the layer give the internal repo, file by file (what is missing, what was edited by hand and what does not come
  from any source, each thing with its path; what git ignores and what the machine writes are not counted);
- that the layer is of **the same version** as the installed copy: a public file with other content that is not in
  the list of transformed files is «capa de otra versión» (layer from another version), in red; a `version.json` without the list is also red, because
  without it an exporter adjustment cannot be told apart from a change from another version;
- and, if the layer was left on the minimum commit, how many hours it is behind the internal repo (a notice past 24).

`harness.js layer --check` does the same check and exits 0 if the layer is whole, 1 if something is missing or extra and 3 if the
machine has no layer. With `--public <copia> --harness-clone <clon interno>` (copy, internal clone) it computes the layer against that copy and that clone,
without looking at or touching the state. Nobody installs from the copy with this layer yet: this exists so it can be tested.

## Developer mode

`link --local <clon>` points the link to an own clone, saves `tree_before`, writes `mode: developer`, and from there `update`
and `startup` **do not touch that clone's git** (no fetch, no merge, no stash): «modo desarrollador: <ruta>; actualizar es tuyo» (developer mode: path; updating is yours).
The applier keeps running from that clone at every startup (that way whoever maintains the harness tests their hooks right away). It rejects
a path under `/tmp`, `/private/tmp`, `$TMPDIR` or `%TEMP%` unless `--allow-temporary` (a disposable clone is deleted on
restart and leaves the link and the hooks dangling). `link --managed` goes back to `tree_before`. If the `developer` tree
disappeared, `bootstrap.js` goes back by itself to `managed` over `tree_before` and leaves the notice.

## The downloaded version, without git

Next to the clone (`kind: tree`, everything above) there is another form of installation: **a published version downloaded
as files** (`kind: release`). It is used by the new machines that install with `harness.js install --version
<número|latest>` (number) (and the ones that move); a machine with a clone changes nothing.

- **Where**: `~/.tycon/harness` (the active one, always at the same real path), `~/.tycon/previous` (the previous one, to go back
  without network), `~/.tycon/incoming/<v>` (where a new one is assembled), `~/.tycon/trash` (what is deleted at the next
  startup), `~/.tycon/third-party` (the third-party skills cache) and `~/.tycon/config.json` (the GitHub permission
  and `paths.maintained`). The state and the fixed startup copy live in `stateDir()`. `TYCON_HOME` changes the
  folder.
- **From where**: from GitHub, without git. The channel's ref (`stable` → `main`; `latest` → `mirror/sync` if it brings a greater
  number), its `version.json` and the archive **of that commit**. **Without a saved permission**, through the public
  routes, which do not count against the API cap: the two branches of ONE request to `github.com/<org>/<repo>.git/info/refs`
  (what `git ls-remote` reads, read by its own client: git is not needed), the number from raw **by commit**
  (`raw.githubusercontent.com/<org>/<repo>/<sha>/version.json`; never by branch, which stays 5 min in cache), and only if the
  tip changed since the last look; the archive, from `codeload.github.com/<org>/<repo>/tar.gz/<sha>`. The API is
  left with **one query per download**: `git/commits/<sha>`, the tree it is verified against: one query in exchange for GitHub saying the tree, without an own git object reader. If
  `github.com` does not answer or `info/refs` cannot be read, it looks through the API as before and it stays in the log; a 401
  or 404 from `info/refs` is «the repo is not there or cannot be seen», without falling back to the API. **With a permission**, everything through the API, just as
  before (the baseline of `release-api-count.test.sh` tests it). The archive is read with an own reader (`scripts/lib/tar-reader.js`) that rejects links, devices and paths that go outside BEFORE
  writing, and verified: the computed git tree has to be the commit's, otherwise it installs nothing. The mode of each
  file comes from the archive's header, never from the disk (Windows does not keep the executable bit).
- **The credential**: none is needed, the repo is public. If the person pasted a read-only permission (`harness.js config
  set github.token`, through stdin; it stays 0600 and is never printed), it is sent in each request to the API. It is useful for a private
  repo (the team layer); for the public one it is optional. Git's or `gh`'s is not read. A 404 names its three
  causes; a 401 says the permission expired.
- **The API cap**: without a permission, GitHub limits the API to 60 queries per hour **per connection** (a whole
  office shares one), and a 304 without a permission also spends. A 403 with `X-RateLimit-Remaining: 0` leaves in the state
  `api_limited_until` (the renewal time GitHub says): until that time the startup asks the API for nothing
  —looking keeps working, because it does not use it—, it warns **once** («hay versión nueva (X); GitHub limita las consultas sin
  permiso de esta conexión hasta las HH:MM; se baja sola en el primer arranque después de esa hora. No hace falta hacer
  nada», there is a new version (X); this connection's queries without a permission are limited until HH:MM; it downloads by itself at the first startup after that time; nothing needs to be done), it does not count it as «could not update», and `doctor` shows it. Past the time, the first startup downloads without
  waiting for the 10-minute window. `update` by hand tries once and, if the cap still holds, exits 2 with the same text.
  `install --version <n>` (a manual and rare command) still goes through the API and says the cap and the time if it gets there.
- **The swap with a journal**: `~/.tycon/swap.json` is written before moving; `harness/` → `previous/`, `incoming/<v>/` →
  `harness/`. A cut is repaired by the next startup (also `bootstrap.js` and the shell fallbacks, without git or Node).
  A `previous/` that is still there is set aside to `trash/`; if it cannot be (Windows, a held file) the update
  waits. Red health → it goes back to `previous/` and the version stays `failed`.
- **Commands**: `update --check` (0 up to date · 3 new · 2 could not look, with the reason: no network, proxy not answering, no
  permission, 404, the cap with its time), `rollback` (the swap the other way round, downloading nothing; without `previous/` it sends you to `install --version`),
  `doctor` (each file against its manifest `.tycon-release.json`; without git; network only with `--fetch`), `uninstall` (it also removes
  the version folders and the links; it leaves the permission and the third-party cache, and says so).
- **The notices** that look at the repo (`dependencias` (dependencies), `tablero` (dashboard), `producción` (production), `branch-guard`) do not run git
  on `~/.tycon`: they read the clone the machine declares it maintains (`config set paths.maintained`) or keep quiet.
- **The internal repo** cannot bring what would break the verification: `scripts/ci/check-publishable-tree.js` (pre-commit and
  validation of each branch) stops `export-ignore`/`export-subst`, links and submodules in published paths.

Tests: `scripts/tests/harness-release.test.sh` (a toy machine with the toy «GitHub»,
`scripts/tests/fixtures/toy-release-server.js`, which also serves the public routes and charges the 304 without a credential),
`release-api-count.test.sh` (how many API queries each operation spends, and with a permission the same requests as the
baseline), `tar-reader.test.js`, `http-get.test.js`, `check-publishable-tree.test.js`; on Windows, the
`no-clone` scenario of pipeline 182, which also measures against the real GitHub with the requests log (`TYCON_HTTP_TRACE`).

## Each tool, its plugs — and Codex alone

The harness plugs into **the tools the machine has**: Claude Code, Codex, or both. Until now it always wrote in
Claude Code's folder, and the Codex side was built by reading Claude's files: a dev who only uses Codex could not
install it.

- **Which ones**: `install` detects them (`scripts/setup/harness/tools.js`): a tool is there if its executable is on the
  `PATH` or its own configuration exists —the one IT creates, never the harness: `~/.claude.json`, and `auth.json` in
  Codex's folder—. What the harness deploys does not count. The plan names them and the usual consent is asked for;
  `--tool claude|codex` (repeatable) sets them without looking; with none, it exits 1 without writing or going out to the network.
  The switches `integrations.claude` and `integrations.codex` (`true` · `false` · `detect`) decide it per machine or per
  team: on, it plugs in even if it is not detected; deliberately off, it does not plug in even if it is there; and `detect` —or nobody
  saying anything— follows the **installed** tool, not «already deployed».
- **It stays written**: `tools` in the state. The startup does not detect again (its `PATH` is not the person's); a
  tool installed and not plugged in is **warned about** at startup and in `doctor`, and it is plugged in with `install --tool`. A
  state without `tools` —a machine from before— is the usual: Claude Code, and Codex if it was already deployed.
- **Each one's plug**:

  | Tool | What is written | Who does it |
  |---|---|---|
  | Claude Code | the hooks of `settings.json`, the startup line, the `@import`, blocks in `CLAUDE.md`, the links of its folder | the applier (`install-tycon-hooks.sh` / `.ps1`) and `harness.js` |
  | Codex | `hooks.json` (with its startup hook), the blocks in `AGENTS.md`, the links of `~/.codex/skills`, profiles and subagents, the MCP servers and `writable_roots` | `tools.js` in Node — the same path on Mac, Linux and Windows |

  Under the mechanism, the applier is told what to do with Codex (`TYCON_HARNESS_CODEX=done|off`) and skips its block;
  run alone, it goes on as always.
- **Codex's rules**: `AGENTS.md` carries the blocks of `claude-md-blocks/` **between its marks**
  (`scripts/setup/agents-md-blocks.js`), with the `names/<bloque>.codex.md` variant where it exists. It is no longer a copy of the
  `CLAUDE.md`: what the person writes outside the marks is not touched (what came copied stays, and stops
  updating by itself), no `@import` travels, and Windows receives it the same.
- **Codex's startup updates**: its hook `scripts/hooks/harness-startup.js` runs the fixed startup copy
  (`harness.js startup`, with its caps), like Claude Code's startup line. It takes in `hooks.json` the place
  `harness-maintain.sh` had: on a machine that already had Codex, it is **one** entry to re-approve with `/hooks`.
- **A machine without Claude Code lives entirely in `~/.tycon`**: its state is `~/.tycon/state`, the backups
  `~/.tycon/backups` and its configuration `~/.tycon/config.json` (the same one as the GitHub permission, which `tycon-config.js`
  knows and never shows). The rule is a single one and the disk reads it (`tycon-home.js`): **if `~/.tycon/state` exists, everything
  is from there; if not, the usual**. There the applier runs only in its mode without Claude Code, on Mac and on Windows: the
  global git hooks, the mailbox, the engram and sqlite3 checks, the pointer `AGENTS.md` and the refresh of the list
  of Azure projects (on Mac, also the skills' quick tests), and nothing in `~/.claude`. The skills, also
  the third-party ones, come in the downloaded version and harness.js links them in `~/.codex/skills`. `uninstall` removes that
  folder and the machine is left clean. It is the rule by which the move passes to the others.
- **Codex's MCP**: which servers it expects comes from the integrations that are on and from `build/equivalences.json`;
  `~/.claude.json` only contributes the definition of those that belong to each machine, if it exists. An expected server that cannot
  be registered **is said** with its reason. `writable_roots` carries the state in force and `~/.tycon/state`, by its real path: a harness root that goes through a link (the old state folder after the move) is removed, because with a single one Codex rejects every shell command; someone else's is not touched and a warning is given.
- **Adding and removing**: `install --tool <la nueva>` (the new one) on an installed machine plugs in only that one (without network, without another version,
  without touching the other); `uninstall --tool <una>` (one) removes only its registered pieces. Removing the only one is a whole `uninstall`.
- **Parity** (`harness-audit.js --parity`) measures per plugged-in tool: a machine with only Codex does not give red
  because of a `CLAUDE.md`, a `~/.claude.json` or a key in the rc it does not have.

What waits for the move: the logs the shell hooks write when they are used keep falling where
they always did; Claude Code is not added to a machine born without Claude Code (`install --tool claude` exits 2 and says so); and on
an installation from a clone Claude Code is not removed.

Tests: `scripts/tests/harness-tools.test.sh` (T21, T22, T23, T26, T54, T55), `installer-ps1-codex-only.test.sh` (the
Windows applier without Claude Code, with `pwsh`), `agents-md-blocks.test.js`, `tycon-config.test.js` (T24),
`harness-parity.test.sh` (T25); on Windows, the `codex-only` scenario of pipeline 182.

## The team layer over the downloaded version

The published version is the public copy: it does not bring what is **the team's** —the profile or the
runs mailbox key—, because the exporter leaves them out on purpose.
A machine that installs or moves to the downloaded version was left at factory settings: integrations off, reviewers pack
`none`, policy `stable` + `ask`. The team layer solves it without git and without merging anything into the machine's
configuration: those files live in **a second private GitHub repo, a small one**, and the program downloads them with the same
permission as the harness and stacks them over the public version.

**How it is declared.** By URL, with one of two sources: `--team <la dirección del repo>` (the repo's address; Azure DevOps; its form, in
[`guides/integrations/ado-projects.md`](../integrations/ado-projects.md#la-url-de-un-repo)) or
`--team https://github.com/<org>/<repo>` (GitHub; also the short form `org/nombre`), in `install --version` and
in `migrate --to-home`. Without the option, the state (`team`, if the machine already registered it) and, only in the move, the
`team` key of the `public-repos.json` of the clone the machine leaves (that file does not travel in the copy). Each company declares
its own; what the layer is and how it is stacked is the same code for both. The team repo's name **is not written
in the program or in this guide**: the help and the messages say `<org>/<repo>` or the value read; the team has the real name
in its onboarding.

**The Azure DevOps source, without a zip.** The `main` ref → the commit and its `treeId` → the recursive tree (each path with mode,
type and `objectId`): the tree's hash is **recomputed** from that list and has to give the commit's `treeId` (a list
cut or altered is not used); the closed list is judged there; each file of the layer is downloaded through `items` at that commit and
its blob has to be the list's `objectId`. The credential comes, in order, from a PAT saved in `~/.tycon/config.json`
(`harness.js config set azure.token`, without echo) or from git's credential manager **without interaction**; if there is none,
**it is said** (the repo and the two ways of setting it): `install` and `migrate` exit 1 without writing, `update` goes on with the installed
layer and the startup warns. Azure answers the login page (302) both to an anonymous request and to an invalid PAT: both
are «no credential or it is not valid», never «no network»; 403 is «no read permission (Code: Read)»; 404 names the repo or the
project. The PAT's value appears in no output or log.

**What the layer brings (closed list).** Three exact paths —the profile, `team-profile.json` _(del repo del equipo; no está en esta copia)_ (or `perfil-equipo.json`, its old name, which still counts: with both, the new one wins and the old one is not stacked), `scripts/metrics/corridas-buzon.json` _(del repo del equipo; no está en esta copia)_ and
the renames map `scripts/lib/renames.json` _(del repo del equipo; no está en esta copia)_ (until its retirement, 2026-11-17)— and
the team's reviewers and skills by pattern: `packs/<paquete>/pack.json`, `agents/<nombre>.md` and the `.md` files
of a skill under `skills/` (its folder, with `SKILL.md`, one, two or three folders below `skills/`: `skills/<s>`,
`skills/<grupo>/<s>`, `skills/projects/<cliente>/<s>`). And the text of the team's onboarding, `onboarding/<nombre>.md`: only
the `.md` files at the root of that folder (what a new person pastes into the assistant); a subfolder or another type of
file there rejects the layer, and so does a name an assistant loads by itself as instructions (`CLAUDE.md`,
`AGENTS.md` and the like, in any case). Nobody runs them or loads them by themselves: they stay in the tree to be read. Plus `team-layer.json` at the root of the team repo, which is its
declaration —`schema: 1`, `name` and `requires.harness` (`>= YYYY.MM.DD.N`: the minimum harness version that understands it)— and
is not stacked. Any other path or extension, a mode other than `100644`, a link, a submodule, a path the public
version already brings (case-insensitively: on Mac and Windows they are the same file), a skill inside a folder of the
version or of a third-party skill, an agent or a skill named like one of the version, a `name:` that is not that of its
file or folder, a `hooks:` in a frontmatter, more than 1 MB or more than 300 files **rejects the whole layer**, naming
each case. Nothing executable comes in this way: no hooks, no scripts, no commands, no Codex translations. A pack is validated
with the loader of the version that is going to stay (`packs.js validateTree`, over its packs and agents plus the layer's):
if it is not valid, the same thing happens as with a profile that is not valid, and in `update` the version stays noted `team-invalid` so as not to
download it again at every startup. The list people read: `scripts/tests/fixtures/team-layer-paths.json`.

(The notes in italics, «from the team repo; not in this copy», are written in Spanish as the guide carries them.)

**The renames map.** Without it, an installed machine does not understand the old names of variables,
options, subcommands and state files. It is validated against the version that is going to stay with THAT version's reader
(`scripts/lib/legacy-names.js`): the map's shape (`entries`, `retire_after` as a date or `null`), each entry's
(a `kind` the reader knows, distinct `old` and `new`, paths that pass their rule, without a `.git` segment and, if they are
from the HOME, under `~/.claude/`; names with the shape of their type; sound `where` and `repo`) and the new name present in what
the version lists —a file or a folder whose new one is not there only goes in if the old one is not either (maintainer
tools that do not travel); an option, subcommand, value or key of a version's script, with its new name in the
text of that script—. Variables and state files, only by their shape. A bad entry rejects the whole layer
naming it (`entries[i]`). Consequence: if a version removes a name the map still names, that version does not
accept the installed layer until the new map is published (`team-repo.js` validates it against the published version:
publish the version and right after it the layer). The production brake in `/opt` does not receive the layer's map (only what was
verified against the version goes in): it goes on with the new names.

**Two moments.** First it **resolves and validates** without writing or registering anything: the tip of `main` of the team
repo, its commit, the tree's list according to GitHub (the modes are seen there: links and submodules), the declaration against the
version that is going to stay, and the profile with that version's reader (over a temporary folder, without the
`TYCON_PROFILE` variable diverting the reading). Without access to the team repo —404 or 403, both are «no access»—, `install` and
`migrate` exit 1 with the machine identical and a single action: the permission has to see **both** repos, and the message
names which one cannot be seen. After the «¿Instalo?» and the third-party skills it **downloads and stacks**: the archive is verified
by the commit's tree (cut or altered, it is rejected without leaving anything), it stays in `~/.tycon/team/<commit>/` with its
manifest (the second time with the same commit it is not requested again), and the files are copied to `incoming/<versión>/`
before the swap, with `.tycon-team.json` next to them. The policy is reread from the tree that stayed, so the state says the channel
of the team profile. The state keeps `team` (repo, commit, tree, how many files).

**Updating.** `update` takes the layer to each new version: the tip of the team repo if it can be read and validates; if
not (no network, no permission, or a new profile the reader rejects), **the one that is already** in `harness/`, checked against its
manifest, and it says so («capa del equipo: sin acceso…, sigue en `<sha7>`», team layer: no access…, stays at). A public version that brings a path of the
layer is not installed: the machine stays where it was, it says which path it collides with and the version stays noted as failed
(`team-collision`) so as not to download it again at every startup.

**The move with a team repo** does not merge the clone's profile into `~/.tycon/config.json` (which it does without a team
repo): the profile arrives through the layer with origin «perfil», so a future change of the team
repo reaches every machine. The plan says so: «perfil del equipo: viaja en la capa del equipo (…), no se funde» (team profile: travels in the team layer, it is not merged).

**The profile decides the packs.** In every other key the machine's file beats the team profile (turning off
an integration on one's own machine is legitimate). In `packs.default` the team profile wins: the order is the variable
`TYCON_PACKS_DEFAULT`, the team profile and only then the machine's file. The public page installs with
`--packs all`, and that stays written on the machine before the layer arrives: if it won, the day the team changes
its profile those machines would not find out. The machine's file is not touched; `tycon-config.js explain` says what
was written there and is not used, when it differs. With a profile that declares the packs, `install --packs` with another
value is not written and the plan says so in one line. For other packs on a single machine: the variable, or `packs:`
in the repo. Without a team layer there is no profile that wins: what the machine chose when installing holds.

**A team-only change.** Without a new public version, the layer is refreshed **inside `harness/`**: at
startup outside the network window (10 minutes with `auto`, 6 hours with `ask`) and in `update` (with any policy, except
`--check` and `--dry-run`); also when the public copy could not be looked at, because the layer does not depend on GitHub. First
only the ref is requested: if it gives the commit of `harness/.tycon-team.json` (or one already rejected), nothing else is requested. A new commit
is validated just as in `update`, against the installed version and its reader, and it is applied as **a small transaction**: each
file is assembled in a temporary one next to its target (`.tycon-team.tmp-…`, which `doctor` does not count and the next refresh
deletes), renamed with a short retry, and if one cannot be replaced (on Windows, a held file) what was already
changed is put back and it says «no pude reemplazar…» (I could not replace). The manifest is written last. A file edited by hand is not overwritten; what
the commit no longer brings is deleted only if it keeps its blob (if not, it is kept and stays in the manifest's `kept`); and only
a path of the closed list the public version does not bring is touched. A layer file that is missing is put back from the cache
of the same commit, without requests. What cannot be done (no access, a tip that does not validate, a collision) changes nothing: the
reason stays in `state.team.last_error` and in the session's notice, which adds to another notice; a rejected tip stays in
`state.team.rejected` and is not revalidated until it changes. If the new profile changes the policy, it is reread at that same
startup. The applier runs afterwards, so an integration the profile turns on registers its hooks in that session.

**`doctor`, `rollback` and `uninstall`.** `doctor` says the layer in one line (name, repo, commit, how many
files, whether it is whole) and warns —never in red: `doctor` runs inside the health check— about a file edited or
missing, the layer declared and absent, the last refresh that could not be done and that the team's reviewers
pack is not there yet; on a machine without a layer or in developer mode it says nothing new. `rollback` leaves in the state the
layer of the tree that stayed (or the repo without a commit, if that tree did not bring it: the next startup brings it). `uninstall` leaves
and names `~/.tycon/team` (if it exists) and, before removing anything, copies what was edited by hand in the layer to
`~/.tycon/team/kept-YYYYMMDD-HHMMSS/{harness,previous}/`; a tree with something it could not copy is not removed. It also runs
from the fixed startup copy.

**The layer's reviewers in Codex.** The layer brings no Codex translations —a `.toml` can declare commands
Codex launches—: the machine generates them. With Codex plugged in, the deployment (`build/generate.js --deploy-only`, which runs
`deploy-codex-all.js`) writes the two translations of each agent `.tycon-team.json` names —`$CODEX_HOME/<r>.config.toml`
and `$CODEX_HOME/agents/<r>.toml`— with the generator and `build/equivalences.json` **of the installed version**, straight to Codex's
folder: never to the tree, so `doctor` does not see them «edited». What Codex launches (the model, the MCP servers) comes from the
version's equivalences, never from the layer. A layer reviewer that cannot be generated —a model or an MCP server without an
equivalence, a frontmatter that cannot be read— **stops nothing**: it is said (`⚠ tycon/codex: revisor de la capa <r> no
desplegado: <motivo>`, layer reviewer not deployed: reason), the others are deployed, the deployment exits 0 and the update does not go back. A file that is already
in that folder with the name of a layer reviewer and was not written by the harness belongs to the person: it is not overwritten and it is said.
What was written stays in a log (`codex-team-deploy.json`, in the state folder, next to the seal): the name and hash of each
file. When the layer removes a reviewer, its two files are deleted **at that same startup** —the deployment's fingerprint includes
the layer's commit, so a layer-only change redeploys— and only if they are still the ones that were written; one edited
by hand stays and it is said. Without a readable `.tycon-team.json` or with a refresh left halfway nothing is deleted. Parity
(`harness-audit.js --parity`) compares each layer reviewer against what the generator would write now, and `uninstall` and
`doctor` count those files as Codex pieces. `uninstall` deletes a reviewer's two files —from the layer or from the
version— only if they are byte for byte the ones the harness wrote: the log proves it, or the hash the piece kept when it was
registered, or what the tree deploys. One edited by hand, or with none of the three proofs, stays and it is said. A machine with a clone (`generate.js --deploy`) does the usual.

**Publishing the layer.** The team repo is filled from the internal one with `node scripts/publishing/team-repo.js plan`
(it does not write: it says what goes in, changes or goes out and on which tip of the team repo it was computed) and `push --expect <esa punta>` (that tip)
(without forcing: if the tip changed, it exits 2). What goes is a single list —what `split.js` sends to `team` in a commit
reachable from `origin/main`— and it is validated with the validators **of the published version** on the profile's channel, downloaded
as the machines download it: if a path, a name, a pack or a reviewer that Codex would not translate would not pass on the
machines, it is not published. `requires.harness` cannot be greater than that version nor lower than what the team repo already
declares; the profile goes out without `update.source`, `update.skills_source` or `install.home`; the papers at the root of the team
repo (`README*`, `LICENSE*`, `.gitignore`) are not touched. The owner runs it, with their git and their credential: the script keeps
none, and it does not travel in the copy.

The internal onboarding (`onboarding/**`) belongs to the maintenance repo, not to the layer.

**Skills with something more than text: the version's fixed list.** A layer skill brings only `.md` files, except
the ones `scripts/setup/harness/team-skill-extras.json` names —a piece of data **of the version**, next to `team.js`, which the team
repo cannot change or extend: `team-layer.json` gains no keys—. At most 3 entries; today one, the `bizuit-sdd` skill.
Each entry brings its reason, its **allowlist** (the `.md` files of its root and of its folders, except the excluded ones, and its data
files by exact path, all with mode `100644` and verified by their blob), its **own budget** (`maxBytes`: those files do not
count in the 1 MB cap of the rest of the layer; the 300 files still apply to everything), the **home of its data** and what
the skill used to write in its folder. For a skill on the list, any other path —its scripts, its tests, its `.gitignore`, a
spec in `processes/`, a connection— rejects the whole layer, naming it. Nothing on the list is hooked as a hook. Adding an
entry, a folder or a path is a change of the version, with its test.

**Review and retirement.** Each entry carries a review every three months (`review.next`), informative: past the date,
`doctor` warns (`warn`) and whoever reviews moves the date or decides the retirement. The retirement goes in this order: (1) a commit of the team
repo removes the skill; (2) each machine's `doctor --json` shows that tip; (3) a harness version removes the entry. The other way
round, every `update` would stay `team-invalid` on every machine until the team repo removes it.

**The data's home.** What belongs to the person —for `bizuit-sdd`, their connection to BIZUIT— lives **outside the skill and outside
the harness**: `~/.bizuit-sdd/config.yaml` (on Windows, `%USERPROFILE%\.bizuit-sdd\config.yaml`); `BIZUIT_SDD_HOME` changes it only
if it is an absolute path. Nothing in the harness deletes it (neither `update`, nor `rollback`, nor `uninstall`, nor the move), and the `deja:` (leaves) line
of `uninstall` names it. A machine that already used the skill had the connection in the skill's folder (`.bizuit-config.yaml`):
in `install --team` and `update` after a healthy change, and in the move after its links stage, the harness copies it by itself
**once per skill** (`state.team.data_moved`) from the first one it finds in this order —the dev's own folder in
`~/.claude/skills/<s>`, the folder the move set aside (`state.migrate_home.aside` and the `.before-migrate-*`, the newest
first), the clone the machine left, `previous/`— and names the others. Only if the home does not have one (if they differ, the home wins);
only a regular file of up to 64 KB; folder 700 and file 600; the original stays. **The content never goes to an output, a
log or the state**; a sensitive key is warned about without its value. What could not be copied is said and does not stop. The
`--dry-run` plan anticipates it. The in-place refresh copies nothing.

**`doctor` and what belongs to others.** With the layer, `doctor` warns (never in red): about what is inside the folder of a skill on
the list and is neither the version's nor the layer's (the connection, with «su lugar es…», its place is…; the rest, «se pierde con la próxima versión», it is lost with the next version),
instead of the «de más» (extra) line; an own folder that covers the layer's in `~/.claude/skills/<s>` (and in `~/.codex/skills/<s>`
with Codex), with both versions and what it brings that is not the skill's —removing it is the dev's—; the original already copied; and the
resolved home. The home always comes out, but without a notice (as `ok`, «todavía no la usaste», you have not used it yet) when there is nothing to differ: without
the data file, without the home variable and without an old connection to move. Before sending `previous/` to `trash/` and before removing a tree in `uninstall`, what belongs to others in those folders is
saved in `~/.tycon/team/kept-<fecha>/<árbol>/<ruta>` (date, tree, path) and the output names it.

**Azure does not request twice what it already has.** A file whose blob is already in `harness/` or in another cache
`~/.tycon/team/*` (verified by its blob when reading it) is copied from there and not requested: a commit that only changes the profile costs the
list (ref, commit, tree) plus one request. The declaration also stays in each commit's cache.

**Looking is short, downloading is long.** Looking whether the team repo's tip changed uses the looking clock. The layer's download
starts its own clock when it begins: 120 s, or 3 s per missing file if that gives more (Azure downloads one file at a time), or what
`TYCON_RELEASE_DOWNLOAD_BUDGET_S` says. Each request of the download waits, at most, as long as a looking request
(`TYCON_UPDATE_NETWORK_BUDGET_S`): a mute server is still «no network», and fast. If the download's clock is not enough, the
output says «se acabó el tiempo: bajé N de M archivo(s)» (time ran out: I downloaded N of M files), never «no network». What was already downloaded from Azure stays in
`~/.tycon/team/<commit>.partial/`, verified by its blob, and the next attempt goes on from there; the whole cache replaces it.

**Publishing a skill on the list.** `team-repo.js` judges each path twice: with the internal repo's membership (if it does not pass, it exits 2)
and with that of the published version it downloaded. A skill with some path the internal repo admits and the published version does not yet
(between the merge that admits it and its publication) stays **whole** out of the `push`, said («espera la versión que la admite», it waits for the version that admits it),
without stopping the rest; what the team repo already has of it is not touched. A version earlier than the fixed list would reject the layer
that brings those paths and would keep its own.

**What the layer does not do yet:**
`uninstall --dry-run` does not anticipate the layer; a bad team commit is fixed with another commit (meanwhile,
`harness.js rollback`: with the update set by the team, `TYCON_UPDATE=0` no longer stops it); the mailbox key
goes in without validating its shape.

## What is not there yet

- Two tests by a person: the day with one of the team's Windows machines, and the two runs of the
  publishing pipeline with the repo already public.
- This guide as the single source, the nine contradictions of `INSTALL.md`/onboarding, the map, the retirement of the repairers.

## What stays out on Windows (record)

The global git hooks and the LaunchAgents are the applier's parity, not the mechanism's. The Windows
installer registers the same controls as the bash one, and what stays out is declared with its reason in
`scripts/setup/windows-support.json` (`excluded`). Both appliers read a single list (`scripts/setup/hooks-list.json`);
`scripts/tests/hooks-lists-parity.test.js` stops if the list and what is excluded get out of step. What that added to the mechanism:

- **`doctor` counts what is missing.** Besides the pieces the applier reported, it says how many EXPECTED controls for
  this platform and this configuration are not in `settings.json`, and which ones (what is off and what belongs to an integration that is off
  is not expected); on Windows it shows what is excluded as «fuera en Windows: <motivo>» (out on Windows: reason). It is a notice, never a red: a
  `doctor` red rolls back an update.
- **Line endings, before applying.** On Windows and in installed mode, right before launching the applier, it looks at
  `git ls-files --eol` of the harness's clone: a clone from before the `.gitattributes` keeps `\r\n` in what the `pull` does not
  touch, and a `.sh` brake with `\r\n` exits 255 and does not stop. With the tree clean it normalizes it (`git rm --cached -r -q .` and
  `git reset --hard -q`) and says so; with uncommitted changes it touches nothing and warns what to run; if it fails, it says so and goes on.
  In `developer` mode, on Mac and on Linux it does not run. `TYCON_HARNESS_EOL_PLATFORM` exists only to test it without Windows.
  After normalizing, `doctor` does not count the change from `\r\n` to `\n` as a change: neither does the fixed copy come out «old» nor do the
  `CLAUDE.md` blocks come out «unregistered» because of that; other content does still give the notice.
- **Health and bash.** On Windows it checks the syntax of a `.sh` hook with Git's bash (the first one on the PATH can be
  the WSL launcher); if it does not find it, it warns «sin comprobar» (unchecked) and does not fail. A `.sh` with `\r\n` is a health NOTICE,
  not a red: the `\r\n` is on the clone's disk and rolling back the update does not fix it.
- **The first update that brings this.** The health of the previous version judges it, and that one did not know how to use Git's bash.
  That is why `harness.js` passes the applier `TYCON_HARNESS_GIT_BASH_HEALTH=1`; without it (an earlier `harness.js` launched it),
  the `.ps1` leaves the `.sh` hooks for the next run and says so. Until the next startup, on Windows
  the two brakes are missing; `doctor` shows it.
- **What the line-endings step does not touch.** If there are files marked `--assume-unchanged` or `--skip-worktree`
  (changes `git status` does not show), it touches nothing and says which ones. It rewrites only the files with `\r\n`, without emptying the
  index; an empty index with files in `HEAD` is said as a broken state, also in `doctor`. In `startup` its notice goes to
  `notice`, which is what the person sees when opening a session.

What is the same on both systems: three pieces that only the bash installer used to write
—`cleanupPeriodDays`, the `env` variable and the copy of `commands/` to `~/.claude/commands/`— are done and noted in the
log by `harness.js` when it launches the applier (`scripts/setup/harness/shared.js`; the installer run alone still does them
itself). `harness.js` tells the applier with `TYCON_HARNESS_SHARED_DONE=1`, which it only sets when it already did them:
an earlier program does not set it, and the installer does them as always. Three clarifications: if `settings.json`
does not exist yet, the applier runs first (its skeleton brings the `"$schema"`) and the module afterwards; `TYCON_NO_AUTOINSTALL=1`
also turns these pieces off; and if the person already set another value, theirs wins and it is not noted. And on Windows `harness.js` does not
ask for `python3`: nothing of what runs there under the mechanism uses it. If `settings.json` is held by another program
(`EPERM`, `EACCES`, `EBUSY`: the usual thing on Windows), the write waits 50 ms and then 100 ms before giving up; if
it gives up it leaves nothing halfway, it says so, and the applier does the three pieces. If it could not delete its temporary file or
its `.bak` either, the reason names the path of what was left.
