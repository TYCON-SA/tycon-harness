# Extra actions before and after a step

A work mode can run the organization's own actions before or after a step of the run: notify another system, log the
step in a spreadsheet, leave a note. This guide is for whoever writes an action and whoever turns it on in a mode. In
Spanish: [extra-actions.md](extra-actions.md).

## What an extra action is

A command that runs at a fixed moment of the run: before or after a step, at the root of the repo, with no shell in
between. It is for sending a notice or talking to another system, not for touching the code. It decides nothing about
the run either: it does not approve or skip steps. If it fails, the failure is logged; if the mode says «stop on fail»,
the run waits until it succeeds.

## Where it lives

In a reviewed pack, never on the screen or in the repo. The action is written in `extraActions` of a team-profile
pack's `pack.json`, goes through the same pull request and review as a reviewer pack, and runs only in the repos where
that pack is active (`packs.default` and the `packs:` list in `.tycon/advisors.yaml`). A repo does not add its own
actions. The mode, in `work_modes` of `team-repos.json`, only names it.

A run always uses what is installed: the pack in the `packs` folder of that machine's harness. Neither `TYCON_PACKS_DIR`
nor `TYCON_PACKS_DEFAULT` changes which action runs, and the repo's `packs:` list is read from what is committed.

A pack that brings actions does not need reviewers. The team profile carries no loose programs: the command goes in the
same `pack.json` (`node -e "…"`), or calls a script already in the harness or in the repo.

## How to declare it

In the pack:

```json
"extraActions": [
  { "id": "write-note", "name": "Anotar el paso", "run": ["node", "-e", "…"], "timeoutSeconds": 30 }
]
```

- `id`: lowercase letters, digits and dashes, up to 40 characters. The mode names it `<pack>/<id>`.
- `name`: what the person reads, up to 40 characters.
- `run`: the command, word by word. `node` runs with the harness's node. Any other command without a folder (`git`,
  `python`) is looked up only in the PATH, never in the repo: if it is not there, the action fails and says so.
- `timeoutSeconds`: 1 to 600; without the key, 120.

A badly written action does not break the pack: it is «not available», with its reason, and fails when its moment comes.

In the mode, each step carries its two lists:

```json
"implement": { "on": true, "…": "…", "actions": { "before": [], "after": [{ "action": "my-pack/write-note", "stop_on_fail": false }] } }
```

Up to 5 per moment, no repeats. The name is checked for its shape; whether the pack is installed is measured at run time.

To see the actions available in a repo, with their pack, name and timeout, and the unavailable ones with their reason:

```bash
node skills/tycon-pipeline/scripts/lib/extra-actions.js list --repo <repo> [--json]
```

## Which steps take one

Any of the eleven steps, in any mode. That includes the control steps: Validate the story, Review the plan, Run the
tests, Reviewers, Deep review and Live check.

On a step the mode has turned off, the action stays in place and does not run: it runs once the mode turns that step on.
The start of the run says which ones they are, and they are logged (`extra-action-ignored`). They do not run either when
the step comes back only for that work, because the change touches something sensitive.

When each one runs:

- **Before Start**: before the marker is written, on every `pipeline.js start`.
- **After a step**: when it is closed, once its own checks pass, before it is marked done.
- **Before a step**: when the previous one is closed, once per run. If it did not succeed, it runs again when that step
  is closed.

Three steps do not close like the others:

- **Review the plan** is part of «Approve the plan»: the actions before it run once the plan is written, and the ones
  after it, when the plan is approved.
- **Deep review**: the actions before it run right before preparing what it will look at, and the ones after it, with its
  result. If the review is skipped because the change does not need it, they do not run.
- **Live check**: the actions before it run when everything earlier is closed, and the ones after it, when the check
  passed. In a story with a screen, if nobody recorded the step, they run when «Prepare the pull request» is closed.

If the run changes mode halfway, the actions of the current copy run; the ones that already succeeded are not repeated.

## What it receives

- It runs at the root of the repo.
- In the words of `run`, `TYCON_HARNESS_DIR`, `TYCON_REPO_DIR` and `TYCON_PACK_DIR` are replaced by the harness, repo and
  pack folders when they are the whole word or the start of a path (`TYCON_PACK_DIR/actions/x.js`). Inside code
  (`process.env.TYCON_REPO_DIR`) they stay as they are: the three also go in the environment.
- `TYCON_ACTION_OUT`: its own folder inside the run folder, for whatever the action wants to leave.
- `TYCON_ACTION_CONTEXT`: the path of a JSON with `version`, `paso`, `momento`, `modo` (`id` and `nombre`), `repo`,
  `rama`, `tanda`, `historia` and `sesion`.

What it prints stays in `<run folder>/extra-actions/<step>-<moment>-<pack>.<id>.log`.

## What counts as a failure

- It exits with a code other than 0: «salió N».
- It does not finish within its timeout: «no terminó en N s».
- It is not available in the repo: its pack is not active, or the action is badly written.
- It changed repo files: the whole `git status` before and after is compared, without its output folder. The changes
  stay as they are, for the person to see. A change by someone else (the person, another session) while the action runs
  also counts, because the two cannot be told apart. The limit: a file that was already modified before the action ran
  and that the action touches again keeps the same `git status` line, and is not seen. A commit made by the action also
  counts: it moves the branch.
- It prints more than 16 MB: the output is cut and it counts as a failure. If it is stopped from outside (a signal),
  «la cortaron».

The results stay in `extra-actions.json` in the run folder, and they are not written by hand: the edit gate treats the
file as a record. To run a failed one again, `marker.js extra-actions retry`.

## «Stop on fail»

With `"stop_on_fail": true`, a failure does not let the run go on:

- before Start, the run does not start and no marker is left;
- after Start, Start stays open with the marker in place, and no other step closes until it succeeds;
- after a step, the step is not closed;
- before Implement, code cannot be edited.

The following actions of the same moment do not run («no corrió: frenó <name>»). To unblock, fix the action and close
the step again (or run `pipeline.js start` again), or run `marker.js extra-actions retry`, which reruns the actions of
past moments that did not succeed, without closing or opening steps. Without «stop on fail», the failure is logged and
the run goes on.

**After Start**, `retry` lifts the stop and does not close Start: the other steps can be closed, and `pipeline.js start`
still has to run to close it. `retry` itself says so.

**The plan's approval is kept.** If a person already approved the written plan and an action after «Approve the plan»
fails, the approval stays saved for that run. Once the action is fixed, close the step again without `--approved`. It is
asked for again if the plan or the mockup changes, or if a later review of the plan rejects it.

An action before «Approve the plan» runs before the approval is saved: if it fails, the plan has to be approved again.
The exception is the click in the choice box, which saves the approval first and leaves the actions for when the session
closes the step.

Each result records the packs folder it ran with, and a success counts only with that same folder: if the run goes on
with a harness installed in another folder, the action counts as pending again.

## In a change without a story

A change without a story does not close steps: its actions run with one command, `marker.js adhoc actions`, at the start
and before saving. Opening the change says how many the mode brings.

- The ones up to before Implement run even if the change does not do that step. With a mode that asks for a plan, the ones
  after Write, Review and Approve the plan, and the ones before Implement, wait until a person approves it.
- The following ones run once something has changed. The ones after Run the tests, Reviewers, Deep review and Live check
  wait until that is done.
- The ones after Prepare the pull request run when the change is closed (`marker.js adhoc clear`), if something was
  saved.

Each one runs only once per change, even if the code changes later. One that failed is repeated until it succeeds. To
review the code there are the reviewers and the CI. With «stop on fail», the change is not saved, or not closed, until
it succeeds.

If the mode turns time tracking on, the same command starts it, and it stops when the change is closed. If nobody ran the
command, or the tool failed, the pull request says «Acciones extra sin correr: Abrir el registro de horas (después de
Arranque): no se abrió el registro de horas». With a tool the agent handles, it says «no consta que se abriera» until the
entry is recorded and the command runs again. It never stops the work. The pull request looks at the branch where the
change was opened: if you create the branch after opening it, it does not say what was left undone.

If the mode turns the closing notice on, it is sent when the change is closed, if something was saved.

In two cases none run: when fixing a red in the CI, and in a change that was opened without a mode.

## What the pull request says

The mode line of the pull request adds «Acciones extra que no se pudieron hacer: <name> (<antes|después> de <step>):
<reason>» for each action whose last result was a failure. One that failed and then succeeded adds no line. Without
this machine's log, it says «Acciones extra: no medido en esta máquina».

## What an action does not do

- It does not change repo files: that is a failure.
- It does not print secrets: its output stays in the run folder and others can read it.
- It does not approve, sign or skip steps.
- It does not run in a tool hook: it runs inside the run's commands, the same on Windows, Linux and Mac, in Claude Code
  and in Codex.

## Integrations are not extra actions

Four things the harness already does with your organization's tools are turned on or off in each mode, like its other
options ([work-modes.en.md](work-modes.en.md)):

| Option of the mode | Step |
|---|---|
| «Abrir el registro de horas» (start time tracking) | Start |
| «Pasar la tarjeta a activa» (move the card to active) | Start |
| «Avisar el cierre» (send a notice when it closes) | Prepare the pull request |
| «Comentario con el estado en el pull request» (status comment on the pull request) | Prepare the pull request |

- The mode says whether they run. Which tool, platform or channel they use is set by the organization, as always.
- What a machine turns off stays off on that machine, even if the mode turns it on.
- If one fails, the work goes on and closes anyway: they have no «stop on fail».
- In a change without a story, time tracking and the closing notice run. The card and the comment do not: there is no card
  and there are no steps to count.

The others do not depend on the mode, because they do not run before or after a step:

| Integration | When it runs |
|---|---|
| Creating the card | When the story is written, before starting |
| Closing the card and the time entry | When the story is closed, after the merge |
| Compiling the SQL | On every commit |
| The check on the forms' tests | In the product's CI |
| The project memory | The agent uses it when planning and when finishing |
| The notice that a session is waiting for a person | When the session waits, at any moment |
| The notices about signatures, CI and the coordinator | When what they report happens |

## How to try it

Once, outside a run, with a test context:

```bash
node skills/tycon-pipeline/scripts/lib/extra-actions.js try --pack-dir <pack folder> --action <id> \
  --step implement --moment after --repo <repo>
```

It prints the result, the reason if it failed and where its output was left. The example
`examples/packs/extra-action-example` has a minimal action to copy.
