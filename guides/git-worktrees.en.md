# Git worktrees in the harness

In Spanish: [git-worktrees.md](git-worktrees.md).

**What it is**: `git worktree add` creates a second working directory of the **same** repo (they share the `.git`),
with its own branch checked out. It is not a clone: zero extra fetch, zero history divergence, and the commits made in
the worktree are visible instantly from the main checkout.

**Verdict of the analysis (2026-08-03)**: it is adopted for **3 concrete cases** (table §1). It is **NOT** adopted as
the default of every pipeline run — the cost per worktree (`npm install`/`dotnet restore` from scratch, no codegraph
index, disk) is not justified when one story runs at a time, which is the case 95% of the time.

---

> 🔴 **Two sessions on the same checkout**: what the harness does on its own, without depending on the agent
> remembering a rule:
>
> - **Starting a story creates its copy** when there is another live session in the checkout (its transcript, one of
>   its subagents or its open run), with no live coordinator and outside the harness and `agent-skills`:
>   `pipeline.js start` takes it to `<main>--wt-<key>` (PIPE-C10, `steps/step-01-start.md`).
> - **The arrival notice always comes out** (`scripts/hooks/session-collision-guard.js`, when the session opens): it
>   names the other one and asks the agent to tell the person.
> - **A stash that would take another session's files is blocked**, as is the `drop`, `pop` or `clear` of what another
>   one saved (the stash stack is shared by all the repo's copies). The way out belongs to the person:
>   `TYCON_STASH_GUARD_OK=1` stuck to the command, with a record.
>
> Why it matters: with two sessions on the same checkout, a commit can drag someone else's deletion from the index and
> another can land on the other session's branch. No guard stops it: only one session touches git at a time, and the
> other one works in its own copy. In the two repos where worktrees are forbidden (this one and `agent-skills`) the
> advice is to coordinate, not to open a worktree.
>
> **How to work, then, with another live session:** in a throwaway CLONE in the session's scratchpad, with `origin`
> pointing to the real remote, and push from there; the shared checkout is not touched. The cost is that the checkout
> falls behind and the dev sees nothing in their editor until the next start (measured: 21 commits behind). That is
> why, **when the batch ends**, if no other session touched git in the last 3 minutes (the notice's same criterion), the
> agent moves the checkout forward with `git merge --ff-only --autostash origin/main` and says so; if there is
> activity, it says so and the checkout updates itself at start. Worktrees are not allowed here: first the `git add -A`
> guard would have to be fixed so it recognizes the repo by identity and not by path, and the shared `.git` is exactly
> what two sessions step on.

## 1. When YES and when NO

| Case | Verdict | Why |
|---|---|---|
| **2 pipelines of different stories, same repo, in parallel** | ✅ one copy per story, which `start` creates on its own when another session is live (PIPE-C10; §3 to make it by hand) | Sharing the working tree there is a single HEAD, the repo-wide `git diff HEAD` cross-contaminates the advisor set and the coverage, and `.advisors/tests-result.json` is a single file the 2nd run overwrites. PIPE-C0 does not detect it (it matches by storyId): PIPE-C10 sees it, through the checkout's live sessions. |
| **`/tycon-merge-to-main` without freezing the dev's working tree** | ✅ persistent `--merge` worktree (§4) | Today the merge checks out `<target>` IN YOUR working tree, runs build+tests there, and only at the end gives your branch back. With a dirty working tree it directly aborts or stashes. |
| **Fan-outs (`Workflow` / `Agent` tool) with agents that WRITE in parallel** | ✅ `isolation: 'worktree'` (§5) | It isolates each agent's writes; the worktree cleans itself up if the agent changed nothing. |
| The pipeline's Step 5 advisors | ❌ | They are read-only by frontmatter (`Read, Grep, Glob`; none has `Write`/`Edit` except `tycon-retrospective-capturer`). There is nothing to isolate. |
| Default of every pipeline run | ❌ | A fixed cost per worktree with no benefit if there is no real parallelism. |
| Worktrees of `~/.claude/agent-skills` or the harness | ❌ | The safety-guard (GIT-C4, `git add -A` blocked in agent-skills) matches by a **literal substring of the path** — a worktree at another path dodges it. And both repos auto-pull through `SessionStart` at their fixed path: a worktree does not get that sync. |

### The shared copy

**It is not for working.** In a repo with work worktrees (on a branch of their own), its main folder (the one that is
not a worktree) belongs to every session on the machine: it is only brought up to date (`git fetch`,
`git merge origin/main`, `git pull`) and returned to main. The commit brake stops the `git commit` and `git push` of a
work branch from that folder (rule `copia-compartida`, `skills/tycon-pipeline/scripts/lib/shared-clone-rule.js`): one
session's branch there changes the ground under the others. Commits and pushes of a shared branch (`main`, `dev`…) are
not judged by this rule: the save brake covers them, and that is how `dev` is brought up to date. The worktrees the
harness adds on its own (detached, for subagents, for merges) do not make a dev's copy shared; a repo with no work
worktrees is committed in its only copy as usual. This also applies to a dev who was working alone in their copy when
the pipeline opens a worktree for another story (PIPE-C10): from then on their copy is shared, and their work moves to a
worktree. Nor does a story start there: the pipeline starts it in its own copy (PIPE-C11) or, where it does not create one on
its own (the harness, a live coordinator), pauses with `PIPE-C11-shared-copy` and gives the exact step to open the
worktree and start.

If a pipeline run is open in the copy, do not go on: tell the coordinator or the person. The run's marker keeps the
copy's paths (the repo, the story, the run folder) and does not move with these steps. Otherwise, this is how to move
the work to a worktree of your own without losing the branch or what is uncommitted (the brake's message brings them
with the paths and names already filled in):

1. `git -C <copy> stash push -u -m <name> -- <your files>`, only if something of yours is uncommitted. Name the files
   one by one, files that exist (GIT-C6 stops a folder or a deleted one):
   the shared copy may hold another session's changes, and the hidden-changes brake (GIT-C6) stops a stash of the whole
   copy.
2. `git -C <copy> switch <main branch>`: the copy goes back to the main branch (skip it if it is already there).
3. `git -C <copy> worktree add ../<repo>--wt-<name> <branch>`; if the branch does not exist yet,
   `git -C <copy> worktree add -b <branch> ../<repo>--wt-<name> origin/<main branch>`.
4. In the worktree, `git stash list --format='%H %gs'` gives the id of yours (the line with `<name>`), and
   `git stash apply <id>` applies it. By id: the stash stack is shared by every copy, and the number changes if another
   session stashes something in between.
5. Commit and push from the worktree.

---

## 2. Naming and location convention

```
<parent>/<RepoName>--wt-<slug>      # working worktree (ephemeral, per story/task)
<parent>/<RepoName>--merge          # merge worktree (persistent, §4)
```

- **Sibling of the main checkout**, never inside the repo.
- **The repo's name goes first, always**. It is not aesthetics: time tracking associates the project by the **cwd's
  basename** (exact match → partial), so `<repo>--wt-story-3-2` keeps recording in the right project. A worktree named
  just `story-3-2` breaks the recording silently.
- **Branch**: the story's (`feat/...`) or `wt/<slug>`. Git forbids the same branch checked out in two worktrees — that
  is a guardrail, not a problem.
- **Helper** (mac/linux): `scripts/tools/tycon-worktree.sh` in this repo. On Windows, the raw commands — they are plain
  git, identical on every platform:

```bash
git worktree add -b wt/<slug> ../<RepoName>--wt-<slug>   # new branch from HEAD
git worktree add ../<RepoName>--wt-<slug> <branch>       # existing branch
git worktree list
git worktree remove ../<RepoName>--wt-<slug> && git worktree prune
```

---

## 3. Pipelines in parallel (the resource rule does NOT go away)

A worktree per story solves the **state contamination** (HEAD, diff, `.advisors/`), not the **shared machine**. The
rules of `test-execution-discipline.md` apply **added up across worktrees**, because the cores and the RAM are the
same:

1. **Full suite in ONE worktree at a time** — the `maxWorkers: '50%'` cap is per process; two concurrent vitest
   processes = 100% of the cores = the documented swap thrash.
2. **The 2nd pipeline starts with `TYCON_5B_EARLY=0`** (an existing rule of `step-06-run-tests.md` §Riesgo multi-sesión
   — the subagent cap is per machine, not per pipeline).
3. **Runtime gates NOT simultaneous**: the local dev server and the E2E use fixed ports; two worktrees cannot bring the
   app up at the same time without a port override.

What already works **without touching anything** (verified 2026-08-03): the pipeline markers are per-sessionId with
their own `repoPath`; `on-write-collision.js` compares absolute paths (two worktrees = different paths = zero false
collisions); `.advisors/` and `.tycon/` live per worktree (isolating `tests-result.json` becomes correct out of the
box); and `pipeline.js`'s story-discovery already supports `.git` as a file (which is what a worktree has) — with a
unit test that covers it.

---

## 4. The persistent merge worktree

```bash
scripts/tools/tycon-worktree.sh merge-tree            # creates/reuses <parent>/<RepoName>--merge on main
```

Persistent **on purpose**: it keeps `node_modules/`, `bin/`, `obj/` between merges, so the `/tycon-merge-to-main`
build+tests gate does not pay a full install each time. The skill offers it as an option when the dev's working tree is
dirty (option (c) of its first step) and in that mode it **rebinds `repo_path` to the worktree**: your checkout stays on
`dev`, intact, while the merge and its gate run next to it.

Git restriction: if your main working tree **already is** on `<target>`, the worktree cannot check out that branch →
use the normal mode.

---

## 5. Write isolation in fan-outs

- `Agent` tool: `isolation: "worktree"` — the agent runs in its own worktree, removed automatically if it changed
  nothing.
- `Workflow` tool: `agent(prompt, { isolation: 'worktree' })` — **expensive** (~200-500 ms of setup + disk per agent):
  use it ONLY when ≥2 agents **mutate files** in parallel (mass migrations, batch codemods). It does not apply to the
  pipeline's reviewers nor to its adversarial pass: the hunters compile and run probes but do not edit the repo.

---

## 6. Per-worktree setup — checklist and gotchas

| What | State in a freshly created worktree | Action |
|---|---|---|
| `node_modules/`, `bin/`, `obj/`, `dist/` | **They do not exist** (they are not part of the checkout) | `npm install` / `dotnet restore` BEFORE any gate or suite |
| `.codegraph/` | Does not exist (gitignored; 61 MB in one of the team's repos) | **Do NOT initialize it** in ephemeral worktrees. Without `.codegraph/` the CodeGraph rule does not apply → grep/Grep allowed (the exception is already foreseen in the README) |
| Time tracking | Project cache keyed by **absolute path** → the first use in the worktree re-matches by basename | Nothing, if you followed the §2 naming. It may ask for ONE confirmation the first time |
| `.tycon/` (`advisors.yaml`, `runtime-waivers.jsonl`), `.engram-project`, `.engram/` | **Tracked** → they travel with the checkout on their own | Nothing. Waivers signed in the worktree are committed there and arrive through the branch's merge |
| `.advisors/`, `.dashboard/` | Born empty per worktree | Nothing — that isolation is exactly the benefit |
| `tasks/todo.md` | Per worktree (ephemeral) | Nothing |
| `.env` / untracked secrets | **They do not travel** | Copy them by hand if the runtime gate needs them |
| `SessionStart` hooks (git pull of guides/agent-skills, installer) | Global, with absolute paths to the main checkout | Indifferent to the worktree — they work the same |

---

## 7. Cleanup

```bash
scripts/tools/tycon-worktree.sh rm <slug>    # refuses if the worktree has uncommitted changes
```

`git worktree remove` + `git worktree prune`. The **branch stays** (it is deleted separately with `git branch -d` once
it merged). A forgotten worktree breaks nothing, but it takes disk and clutters `git worktree list` — clean up when
closing the story.

**They clean up on their own** (2026-10-16, the owner's request: that day there were 30 worktrees and 28 were already
merged). `scripts/hooks/worktree-sweep.js` does two things with the same criterion —it deletes only what is **clean**
and with its HEAD **already in origin/main**, with `git worktree remove` without `--force` and `git branch -d`—:

- **When closing the story** (`/tycon-pipeline close`, step 9): `node <harness>/scripts/hooks/worktree-sweep.js --story
  <N.M>` fetches origin and deletes the worktrees whose branch names the story. It names the ones with changes or
  unmerged commits and does not touch them.
- **When a session starts**, at every start and in the background, in every known repo: the same, plus the safeguards
  so as not to step on another live session. It does not touch:
  - a worktree used in the last hours: the profile's `maintenance.worktree_idle_hours`, 4 by default, which
    `TYCON_WORKTREE_SWEEP_IDLE_HOURS` overrides on the machine;
  - one just created with no work of its own;
  - one that is a live session's folder;
  - one with an unfinished run, a parked run or a pending signature.

  If there is a finished run inside, it closes its marker before deleting. The start says what the previous pass left.
  What it leaves with work it names once a day. Once a week it counts the already-merged remote branches and gives the
  command to delete them.

It never touches the main checkout, a locked one (`git worktree lock`) nor the session's own. Off:
`TYCON_WORKTREE_SWEEP=0`. See what it would do: `--force --dry-run`.

**What git ignores goes to the Trash, it is not lost** (2026-12-21, T-1905). A merged worktree that keeps something git
ignores and that does not rebuild itself —the `.advisors/` evidence every run and every short path leaves, a note, a
`.env`— is not deleted: it goes to the machine's Trash (`scripts/lib/trash-folder.js`: `~/.Trash` on macOS, the
freedesktop one on Linux, `papelera/` in the state folder on Windows), with its repo entry inside
(`.git-worktree-entry`), and the repo forgets it. A folder with submodules stays. Before, it stayed on disk forever: on 21/12 the MacBook had 82 and 61 had already merged, and the office walked
them with git on every read. To use one again: put the folder back and its `.git-worktree-entry` back as
`.git/worktrees/<name>` in the repo.

**When a session closes and when its pull request merges.** `coordination.js close` sends the closing session's folder
to the Trash if its work is already in main and nothing is unsaved, with the sweep's same safeguards (it does not touch
a folder reused across sessions, the main checkout or a folder with another live session). If the pull-request keeper follows its branch,
the keeper sends it when it sees the pull request merge (`pr-keeper.js`). What cannot be moved stays, and the close
message says why.

**The sessions' temporary files too.** Claude Code keeps each session's temporary files in
`/tmp/claude-<uid>/<project>/<session>/` and does not delete them when it closes. The copies a session builds in its
`scratchpad/` live there. `scripts/hooks/temp-sweep.js`, once a day at start, deletes the folder of a session that is no
longer alive and that nobody touched in `maintenance.temp_days` days (2 if the profile does not say otherwise). If there
is a clone inside with uncommitted changes, unpushed commits or a branch with no remote, it leaves it and names it. If
it cannot read the sessions, it deletes none. See what it would do: `node <harness>/scripts/hooks/temp-sweep.js --force
--dry-run`.

**The copies a background session left behind.** A background session also has its own `tmp` folder in
`~/.claude/jobs/<id>/`, on Mac, Linux and Windows, and Claude Code does not empty it until the session is removed. The
copies of the repository it builds there weigh more than 100 MB each. Two days after the session ended, the same sweep
removes from them the files that are already stored on a server: it compares them one by one with the history of the main
branch that the clones on the machine have downloaded. What is not on any server stays in place, and so do notes, patches
and a `.git` with unpushed commits, and the startup notice names it. A `.tar` is deleted only if everything inside it is
on a server.

- See what it would remove, without deleting anything: `node <harness>/scripts/hooks/temp-sweep.js --copies`.
- Rebuild a trimmed copy: the commands are in its note, `COPIA-RECORTADA.md`.
- A fix left in a copy is not lost, but nobody sees it there: commit it on your branch before you finish.

---

## 8. Fixed slots: the `--slot` option

The coordinator opens each background session in a sibling copy of the repo (`<repo>--wt-<name>`, from `origin/main`)
(`guides/coordination.md`, «Abrir y nombrar las sesiones»). Claude Code 2.1.330 asks to approve each copy separately,
even if the main one is approved. The **slots** remain as an option, with `coordination.js open --repo <repo> --slot`,
so as not to approve a new folder per job: they are worktrees that are not deleted, always the same folders, approved
once, and each job switches branch inside. Without `--slot`, `open` uses a free slot where it already opened a
background session before rather than creating a copy. Nothing creates slots unless they are asked for.

```
<parent>/<RepoName>--slot-<n>      # n from 1 to the session cap (coordination.max_working; 3 with no value)
```

- They are **locked** (`git worktree lock`): the §7 sweep does not touch them.
- One is **free** if it has no branch, is on main, has no uncommitted changes and no recorded take that was not
  released. One with a branch, with changes, or taken in the slot log is being used by a job: `coordination.js
  relaunch` takes again the slot of the session it relaunches, even if it had released it, because it keeps working
  in that folder.
- If the requested branch is already in a slot, `take` (and `open --slot`) takes that one, unless another live
  session is inside. A session without a process (stopped with `claude stop`) does not count as alive inside, even if
  its transcript moved recently. For the slot that already has the branch, a session with its process alive there counts
  even if it is quietly waiting.
- If the cap goes up, the missing ones are created. If it goes down, none is deleted.
- The `agent-skills` clone has no slots: its staging guard looks at the literal path.

The script is `scripts/tools/work-slots.js` (node: it works the same on Windows); `tycon-worktree.sh slot …` is a
shortcut.

```bash
node scripts/tools/work-slots.js take --branch <branch>  # takes the first free one and switches there to the branch; prints its cd
node scripts/tools/work-slots.js release                 # from the slot: leaves it on main, free; the branch stays
                                                         # (it also releases a slot left taken on main)
node scripts/tools/work-slots.js list                    # free and busy, each with its cd
node scripts/tools/work-slots.js pending-trust           # the ones with no approval in sight, with their cd
```

`take` creates the branch from origin/main if it does not exist; `release` refuses if uncommitted changes remain. Both
record who took or released the slot. The session that released the slot it started in and is still alive in another
one no longer counts as «inside» for the git brake: it does not block the commits of whoever got the slot. The
coordinator opens a background session in a slot with `coordination.js open --repo <repo> --slot`
(`guides/coordination.md`).

To approve them in one batch, the owner runs each line `pending-trust` prints (`cd "<slot>" && claude`) and accepts
Claude Code's question. It is once per slot; a person gives the approval, the script does not write it. A slot shows up
in the list while it has neither its own recorded approval nor a background session already opened there (recorded by
`coordination.js open`, and removed if Claude Code then answers no): the main folder's approval does not count, and
since Claude Code 2.1.330 does not record the slots' approval, the list says it does not know instead of taking them as
approved.

---

**Why**: the pipeline is already partly worktree-safe (story-discovery tolerates a `.git` file, per-session markers
with `repoPath`, collisions by absolute path). The real block to parallelizing stories is not the pipeline: it is
**sharing the working tree** (a single HEAD, a contaminated repo-wide diff, an overwritten `tests-result.json`). The
merge-to-main is the other silent cost: each merge freezes the dev's working tree during the whole gate.
