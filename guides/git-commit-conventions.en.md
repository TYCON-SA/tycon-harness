# Git Commit Conventions — harness guide

In Spanish: [git-commit-conventions.md](git-commit-conventions.md).

A single guide for commits, merges and pushes in every repo of the team. It brings together the rules scattered across each repo's `CLAUDE.md`.

---

## Rule #0 — Explicit authorization (NO COMMIT / NO PUSH without consent)

**In a pipeline run or in a signed fast path, the person approves the pull request, not the commit.** The
agent commits and pushes its working branch without asking, after closing «Preparar el pull request» (Prepare the pull
request); the hook records it in `gates.log`. Opening or merging a pull request, and pushing to a shared branch (`main`,
`master`, `dev`, `release/*`), asks in the permission window, with the run's evidence, and stops if the pull request is
not prepared or if the code changed since then.

**Outside a run, every `git push` asks in the permission window, and the commit is made when the person asks for it.**

- In a run, the agent commits and pushes its working branch on its own. Outside a run, the recommendation is not to
  commit on your own when the implementation is done. In a Claude Code tab that asks for permissions, the commit hook asks
  the person about every `git commit` outside a run (rule `commit-fuera`; not in Codex, where the question becomes a deny
  and would stop every commit, nor when the hook does not know the tab's mode), unless the team profile puts the rule in
  shadow mode (`scripts/lib/shadow-mode.js`): then it records it without asking, with its end date and who decides. The
  owner put it in shadow mode because, measured against the last month, in part of the commits the person had already
  asked for it.
- In a run, a push to a shared branch still goes through the permission window. Outside a run and a fast lane, every
  `git push` asks in the permission window: what leaves the machine leaves with the person's yes. The save brake does it
  (`skills/tycon-pipeline/scripts/lib/save-brake.js`, called by `on-pre-commit.js`); a test push (`--dry-run`) does not
  ask. In a tab that does not ask for permissions the window would approve itself: the brake says so on screen and pushes.
- Outside a run, "fix bug Y" / "add feature Z" does **NOT** mean commit: it means leaving the modified files and waiting for review. "Implement story X" starts a run, and there the rule above applies.
- The user asks explicitly with phrases like: "commit it", "make a commit", "take it to main", "push it", "merge to main". Without those words (or clear equivalents), the git history is not touched.
- If you are not sure whether a commit is expected, **ask first**. An unrequested commit costs more to revert than a "do you want me to commit?" costs to answer.

---

## Commit format — HEREDOC + separate trailer

Always use a **HEREDOC** with a multi-line message. The `Co-Authored-By` trailer goes **separated from the body by a blank line** — that way a pipeline that publishes release notes does not pick it up as part of the note.

### Literal example (copy-paste):

```bash
git commit -m "$(cat <<'EOF'
feat(pedidos): agregar endpoint POST /pedidos/{pedidoId}/despachar

- Nuevo método PedirRetiroAsync en TransporteApiService (HMAC-SHA1 auth)
- DespacharAsync en PedidosService: valida estado Armado, pide el retiro a la API del transporte
- Endpoint mapea 404/409/410/502 según estado de la sesión
- Tests: 4/4 PASS, suite completa 2725/2725 PASS (test-gate del pipeline)

Co-Authored-By: <modelo exacto de la sesión> <noreply@anthropic.com>
EOF
)"
```

### HEREDOC rules

1. Delimiter: `<<'EOF'` with single quotes — prevents expansion of variables/backticks in the message.
2. First line: a short conventional-commit title (`feat|fix|refactor|docs|test|chore|perf|style(scope): descripción`). At most ~72 characters.
3. A blank line, then a body with bullets describing **what + why**.
4. A blank line, then the `Co-Authored-By:` trailer with the exact model that did the implementation, as the
   session reports it (under Codex, the matching gpt model) — never the one from an example. In Claude's cloud the
   session may not name the model in anything it pushes: the line goes as the tool gives it, without the model.
5. Close with `EOF` and `)"`.

---

## Descriptive message — commits are documentation AND release notes

In repos whose pipeline publishes commit messages as release notes, the messages are **visible to customers**. They are not just internal history.

### Rules

- **NEVER** generic messages: `"fix"`, `"update"`, `"sync"`, `"trigger rebuild"`, `"wip"`, `"changes"`, `"merge"`. A
  commit whose whole message is one of those words is not created: the commit brake stops it
  (`skills/tycon-pipeline/scripts/on-pre-commit.js`), for a message written with `-m`. One of those words inside a
  message that says something more passes.
- Recommendation: start the message with **what** changed and **why**. The how is already in the diff.
- Even if the hook rejects, even if there is a merge conflict, even if you are in a hurry — **take 5 seconds** to write something descriptive. The message stays in the release note forever.
- If the commit only exists to re-trigger a pipeline, say so explicitly and describe what is expected: `chore(ci): re-trigger deploy pipeline tras fix de secret en Azure Vault`.
- If the pull request resolves a pending item, add a line of its own `Closes: T-12` or `Cierra: T-12` (or
  `Closes: T-12, T-13`), at the start of the line, to a commit of the pull request: when it enters main, the pull
  request keeper closes it as done (and so does the retro heartbeat, if the pull request's session is still open) and
  records the pull request number in `close-from-merge.jsonl` in the state folder. Naming an item without that line does
  not close it (a pull request that only measures or starts it leaves it open); the keeper reports the open items the
  pull request names without declaring them. A misspelled marker, or an item that could not be closed, the keeper
  reports to the coordinator and the heartbeat prints; both are recorded and the merge is not blocked. The key of an open item works in place of its number (`Closes: my-key`). Before opening the pull request,
  `node scripts/tools/pending.js related --id T-12` lists the open items that look like it: the ones the pull request
  also resolves go on the same line. When closing, the heartbeat names the similar ones that are still open.
- That is the only way a pull request closes an item. The office does not close it because the pull request of the
  session holding it was merged, nor because of a title `fix(T-12): …` or a branch `wt/…-T12`: without the line, it
  leaves the item «at risk» with the note «entró #N sin declararla: cerrala o seguila». Both read the line only in the
  commits, with the same reading: the pull request description does not count, not even when it reaches the message of a
  merge. A squash is the exception: its single commit is the whole pull request, and its message counts.

### Bad vs good examples

```text
MAL:  fix: arreglo bug
BIEN: fix(forms): corregir validación de CUIT en PersonaJuridica (aceptaba 10 dígitos)

MAL:  update readme
BIEN: docs(readme): agregar sección de setup local con connection strings de ejemplo

MAL:  trigger rebuild
BIEN: chore(ci): re-trigger pipeline tras rotación del permiso de la CI en Key Vault
```

---

## Rebuild before commit — do not commit code that does not compile

It is a recommendation: the product CI builds every push; entering with red is not asked for. Inside a run, the test
gate also builds what it tests before the commit. Outside a run, the recommended order is modify → build → test →
commit. It has no brake of its own.

### .NET backends

```bash
dotnet build                        # 0 errores obligatorio
dotnet test --filter "<TestScope>"  # tests de la feature (scoped)
# La suite completa no va en cada commit a dev: corre en el portón de /tycon-merge-to-main,
# cuando el dev la pide o al cierre del Step 4 del pipeline. Ver test-execution-discipline.md.
```

### Angular/TS frontends

```bash
npm run type-check                  # obligatorio antes de push a main
npm run build:dev                   # verificar que el bundle se genera
# Si pasa → commit. Si falla → arreglar antes de commitear.
```

### If it fails

- If `build` fails → **DO NOT commit** — fix it first.
- If tests fail → **DO NOT commit** — fix them or exclude them with an explicit justification.
- If you already committed something that does not compile (e.g. you merged without building first), the fix is a **new commit** that repairs it, not an amend.

---

## Merges to main — use the `/tycon-merge-to-main` skill

Merges to `main` are done with the `/tycon-merge-to-main` skill, not with `git merge dev` by hand: the skill generates the detailed changelog that the product pipeline can publish as a release note.

### Correct

```
Usuario: "llevalo a main"
Agente:  [invoca skill /tycon-merge-to-main]
```

### Incorrect

```
Usuario: "llevalo a main"
Agente:  git merge dev --no-edit                 ← mensaje genérico, no sirve como release note
Agente:  git merge dev -m "merge dev to main"    ← igual de inútil
```

### Why

- The skill runs `git log origin/main..dev --oneline` first and groups the changes by story/scope.
- A pipeline that publishes release notes takes the **merge commit message**. A `--no-edit` or a generic message leaves customers with no view of what changed.
- Always `--no-ff` (explicit merge commit) — no fast-forward. A `git merge` or `git pull <remote> <branch>` of another
  branch onto `main` or `master` without `--no-ff`, and a `git rebase` of another branch onto them (with or without
  `--no-ff`: a rebase never leaves a merge commit), are stopped by the commit hook
  (`skills/tycon-pipeline/scripts/lib/git-history-rules.js`, called by `on-pre-commit.js`; test:
  `git-history-rules.test.js`), also with `--ff-only` and with another branch's remote (`git merge origin/<branch>`).
  Bringing in the same branch's remote (`git merge origin/main`, `git pull` on main), what main already contains, and a
  merge onto another branch pass.

### The branch is deleted when it goes in

A branch that is not deleted when its pull request goes in stays alive forever: on 2026-11-01 there were 1,019 remote
branches already merged into `main` across the two harness repos.

- **Azure DevOps**: a pull request to `main` built by hand with auto-complete says explicitly whether it deletes the
  branch; the flags and the draft case are in `guides/integrations/ado-in-the-core.md`, §«Las convenciones de git». The
  pull request guard requires it; the merge skill already does it on its own.
- **GitHub** (a human task, once per repo, done by whoever administers the repo): turn on
  **«Automatically delete head branches»** in **Settings → General → Pull Requests**. There is no flag the harness can
  ask for there: the platform deletes it.

---

## Where a PIPELINE change goes, and the trap of measuring it wrong (2026-09-04)

**Nobody works directly on `main`.** A pipeline change is not the exception: it goes to `dev`
like everything else and reaches `main` through the promotion pull request each team already uses.

### Why not straight to `main`

A pipeline fix that **goes in through its own `ci/<qué-arregla>` branch straight to `main`** leaves
`dev` behind. The reason can be real —the fix has to be in the next build, and promoting `dev` drags
along other people's half-finished work—, but it is an exception for urgency, not
a rule.

**The bill** (measured: 24 direct fixes in three days left `dev` between 42 and 64 commits behind
`main`, and between 92% and 94% of that gap was those CI commits): the next
promotion of `dev` to `main` conflicts on `azure-pipelines.yml`, and a rushed resolution of that
conflict **reverts the fixes without anything turning red** — which is exactly the kind of silent
failure those fixes exist to close.

### 🔴 The trap: a branch that is behind is not a dead branch

Measuring `dev` against `main`, seeing dozens of commits of lag and concluding *"here the team works on
`main`"* is **false if the measurement is contaminated by whoever takes it**: the lag may have been
produced by that person's own recent work. The correct conclusion is the opposite —`dev` is the working
branch and it has to be brought up to date—; publishing the other one turns an exception of a few days into the
team's permanent rule.

It is the same kind of mistake as measuring the build queue from a listing that arrives late: **before
concluding anything from a number, check that you did not move it yourself**. If a branch looks abandoned, check
whose commits left it behind, and when they were made:

```bash
git log --format='%ad %an %s' --date=short origin/dev..origin/main | head -20
```

### What holds

- **A pipeline change goes to `dev`**, and to `main` through the team's promotion.
- **If it goes straight to `main` for urgency, `dev` is brought up to date in the same move.** Not doing it
  leaves a bomb in the next merge, and whoever defuses it badly does not notice.
- **One pull request per repo with ALL the pending changes**, not one per fix. Each pull request
  runs the whole pipeline again
  to test the same thing plus one line: with two lanes for the whole organization, six batches over
  five repos are the difference between twenty minutes and three hours.

## Bringing `dev` up to date

The startup notice `scripts/hooks/dev-behind-main-notice.js` says when `dev` is missing commits from `main`, and asks
the agent to offer the update. **Without a yes from the person, it is not done.** With the yes, in this order:

1. `git fetch origin` and count again: if it is already up to date, say so and stop.
2. The working tree clean, or stop and say so: nothing that belongs to someone else is saved in a stash.
3. `git switch dev && git pull --ff-only`.
4. `git merge --no-ff origin/main -m "chore: bajar main a dev (queda al día)"`. On a conflict, `git merge --abort` and
   tell the person: it is not resolved without them (the typical case is the version file).
5. `git push origin dev`. If a policy or a non-fast-forward rejects it, it is not forced: a `main → dev` pull request is
   offered instead.
6. Go back to the branch the person was on.

**Why it is not automated:** moving `origin/dev` while someone is working bounces their push and creates a conflict
with the version file for them. That merge no longer re-versions the forms: the change detector does not count merges
(`scripts/ci/forms-to-version.sh`). Bringing `dev` up to date does **not** take the work stuck in `dev` to `main`: that
is a merge to `main` with `/tycon-merge-to-main`, and the notice offers it separately.

## A pull request in conflict only because of the indexes or the signatures

Two stories in parallel each add their line to `specs/epics.md` and `specs/sprint-status.yaml`, and their signature to
`.tycon/runtime-waivers.jsonl`. And each branch that adds memory appends its chunk to the team memory index,
`.engram/manifest.json`. The one that goes in second conflicts on those four files, and the pull request server does not
apply the `.gitattributes` union. That is what `node scripts/tools/catch-up-main.js --repo <dir> [--push]` is
for:

- it brings in `origin/main` with a merge and joins both sides of those four files. In the indexes there is one line
  per story (the branch's, if the branch changed it); in the signatures, all of them, once each and in time order; in the
  memory index, the chunks of both sides, once each and the new ones by date;
- it commits the merge with a normal commit, with all the checks. With `--push` it pushes without forcing;
- if it conflicts on any other file, if the memory index cannot be read, is missing a chunk that was already there
  or has the same one changed in different ways on both sides, or if a check rejects the commit, it undoes the merge and
  leaves the branch as it was.

The closing guard does not charge that merge for the stories that `main` brings in: what the index has identical to
the branch being brought in already went through its own pull request. What was resolved by hand is judged.

## What NOT to do — never, under any circumstances

### Forbidden flags

- `--no-verify` → skips pre-commit hooks. If a hook fails, **fix the cause**, do not dodge it.
- `--no-gpg-sign` → skips signing. Only if the user asks for it explicitly because of a setup problem.
- `--no-edit` on merges → produces a generic message, invisible as a release note.
- `-i` (interactive) on rebase/add → there is no interactive stdin in this session.

### Destructive operations

- `git push --force` to `main` or `master` → **never**, no exceptions (`scripts/hooks/safety-guard-pre.sh` blocks it). To `dev` or a feature branch only with the user's explicit consent.
- `git reset --hard` over unpushed changes → ask first, it can destroy work.
- Bulk `git checkout .` / `git restore .` → same rule.
- `git branch -D` → ask first.

### Amending pushed commits

- `git commit --amend` on a commit that was already pushed → **never**. It rewrites remote history and breaks other people's checkouts. The commit hook stops it on any branch when the commit is already on a remote branch (`skills/tycon-pipeline/scripts/lib/git-history-rules.js`, called by `on-pre-commit.js`; test: `git-history-rules.test.js`); what it cannot know for sure (after a pull, a rebase or a new commit in the same command) it does not judge. On `main`, `master`, `dev` and `release/*`, the force push needed afterwards is also stopped by GIT-C1 (`scripts/hooks/safety-guard-pre.sh`).
- If a pre-commit hook fails, the commit **DID NOT happen** — make a new commit with the fix, not `--amend` over the previous one.
- The simple rule: **always a new commit**, unless the user explicitly asks for an amend AND the commit is not pushed.

### Git config

- **NEVER** `git config --global` without an explicit request. Do not touch the user's `user.email`, `user.name`, signing keys or aliases. Changing the global configuration is approved by the person in the permission window, never by delegation: GIT-C9 stops it (`scripts/hooks/safety-guard-pre.sh`). Reading it, or changing a repo's own configuration without `--global`, passes.

---

## Selective staging — repos with a "dirty" working tree by default

Some team repos have, **permanently and on purpose**, a working
tree with dozens of modified / untracked files that are **NOT committed**. They are
local artifacts (installer output, auto-generated skills, caches). The commit is
ALWAYS **selective**: `git add` of the specific files you touched, never
`git add -A` / `git add .`. In `~/.claude/agent-skills`, `scripts/hooks/safety-guard-pre.sh` blocks it (GIT-C4).

### The skills clone on a machine in transition (`~/.claude/agent-skills` as a real folder)

The harness is **a single repo** (the skills live in `skills/` of the same clone), and using the
harness does not need a clone: on a machine installed without cloning, `~/.claude/agent-skills` is a link to
`~/.tycon/harness` and this section does not apply. It applies only to whoever MAINTAINS the harness from a clone and
still has the old skills clone as a real folder (the transition to a single repo). It is the most notable case. When
you run `git status` there you will **always** see:

- ~50 **modified** `skills/bmad-*/SKILL.md` files + `bmad-skill-manifest.yaml`.
- ~70 **untracked** folders: `skills/gds-*`, `skills/wds-*`, `skills/bmad-tea/`,
  `skills/bmad-testarch-*/`, `skills/super`, etc.

That is **expected noise** — the BMAD installer and other tools generate it when they run.
**It is NOT pending work to commit.** Ignore it.

🔴 **Rule**: when you commit to `AgentSkills`, `git add` ONLY the files
of the specific skill you changed (e.g. `git add skills/tycon-pipeline/SKILL.md
skills/tycon-pipeline/scripts/marker.js`). NEVER `git add -A` or `git add .` — you would take
the ~50 BMAD modifications + ~70 untracked folders into a giant commit that is not
yours and clutters the team's history.

If you are not sure what to include: `git status --porcelain` and pick by hand only what
belongs to the change the user asked for.

---

## Checklist before every commit

- [ ] Did the user explicitly ask for a commit? (If not → **stop**)
- [ ] Does `build` pass with 0 errors?
- [ ] Do the feature tests pass?
- [ ] If it is the merge to `main`: did the full suite pass in the `/tycon-merge-to-main` gate?
- [ ] Does the message describe WHAT + WHY? (not generic)
- [ ] Is `Co-Authored-By` separated by a blank line?
- [ ] Am I using a HEREDOC (not `-m "single line"`)?
- [ ] Am I adding specific files (not `git add -A`, which can pull in `.env` / secrets)?
- [ ] If it is the `AgentSkills` repo → am I ignoring the expected noise (modified `bmad-*` + untracked `gds-*`/`wds-*`) and committing only my files? (see "Selective staging")

If any answer is NO → fix it before running `git commit`.

## MANDATORY adversarial review for harness code (2026-08-23)

**Every CODE change in the harness or in `agent-skills` goes through an adversarial round
(`/code-review high`) BEFORE the push.** The only exemption: pure documentation — and watch out for the trap
in that exemption: a document that WORKS as configuration (the tool names table, the
bench cases, an `advisors.yaml`) counts as code here. When in doubt, review it.

**Measured**: two consecutive rounds on the
same work, both with confirmed findings that really broke things:
- The first, on a commit that was "already verified" (selftests and bench green): 12 confirmed, one
  DESTRUCTIVE.
- The second, on the FIXES from the first: 14 confirmed, TWO destructive again (both
  proven by running them), and **three findings broke rules that the first round had just written
  into the headers of those same files**.

The lesson behind the rule: mechanical verification (selftests, bench, cases with a prior
red) proves that the code does what its author had in mind — it does not find what the author did not think of.
And design rules get broken again while they are being written: knowing about the mistake does not
make you immune to repeating it. Fresh adversarial eyes are the only layer that has shown it
catches that kind of problem so far.

**Why the story pipeline does NOT need this**: it already has it — the Step 5 advisors and the
pipeline's deep review are exactly this layer. The hole this rule closes is touching the
HARNESS outside the pipeline, which is how work is done in these two repos.

How it runs: the round runs in the background (6-8 min), the confirmed findings are applied before the
push, and non-trivial fixes deserve their own round (the evidence above: the fixes
from one round had their own destructive bugs).
