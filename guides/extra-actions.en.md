# Extra actions before and after a step

A work mode can run the organization's own actions before or after a step of the run: notify another system, log the
step in a spreadsheet, leave a note. This guide is for whoever writes an action and whoever turns it on in a mode. In
Spanish: [extra-actions.md](extra-actions.md).

## What an extra action is

A command that runs at a fixed moment of the run: before or after a step, at the root of the repo, with no shell in
between. It decides nothing about the run: it does not approve, skip steps or change the code. If it fails, the failure
is logged; if the mode says «stop on fail», the run waits until it succeeds.

## Where it lives

In a reviewed pack, never on the screen or in the repo. The action is written in `extraActions` of a team-profile
pack's `pack.json`, goes through the same pull request and review as a reviewer pack, and runs only in the repos where
that pack is active (`packs.default` and the `packs:` list in `.tycon/advisors.yaml`). A repo does not add its own
actions. The mode, in `work_modes` of `team-repos.json`, only names it.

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
- `run`: the command, word by word. `node` runs with the harness's node.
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

The steps that do the work: Start, Plan, Approve the plan, Implement and Save the change. Not the control steps
(Review the story, Review the plan, Run the tests, Automatic reviewers, In-depth review and Live check): an action there
could touch what the control measures. A mode with an action on a control step is a broken mode; an old copy that still
has one does not run it and logs it (`extra-action-ignored`).

When each one runs:

- **Before Start**: before the marker is written, on every `pipeline.js start`.
- **After a step**: when it is closed, once its own checks pass, before it is marked done.
- **Before a step**: when the previous one is closed, once per run. If it did not succeed, it runs again when that step
  is closed.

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
- after Start, Start stays open with the marker in place, and no other step closes until it succeeds (run
  `pipeline.js start` again to unblock it);
- after a step, the step is not closed;
- before Implement, code cannot be edited.

The following actions of the same moment do not run («no corrió: frenó <name>»). To unblock, fix the action and close
the step again (or run `pipeline.js start` again), or run `marker.js extra-actions retry`, which reruns the actions of
past moments that did not succeed, without closing or opening steps. Without «stop on fail», the failure is logged and
the run goes on. Each result records the packs folder it ran with, and a success counts only with that same folder: with
another one (`TYCON_PACKS_DIR`), the action counts as pending again.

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

## The harness actions

Three of today's integrations are extra actions of the harness, not of a pack. A mode names them `harness/<id>`, like
`<pack>/<id>`. They do not launch a program: they decide whether today's part runs, and that part runs where it runs
today, with the agent and the person when needed. Each one has a single moment.

| Action | What it does | Moment | Available when |
|---|---|---|---|
| `harness/time-tracking-start` | Open the time record | After Start | The organization chose a time tool (`integrations.timeTracking`) |
| `harness/work-item-activate` | Move the card to active | After Start | A platform is chosen for cards (`integrations.platform`). Without a card id in the story, it does not apply |
| `harness/notify-run-closed` | Announce that the run closed | After Save the change | The organization did not turn notice channels off: only `integrations.notify.channels: []` makes it unavailable |

`extra-actions.js list` shows them first, under «Del arnés». A pack named `harness` cannot hide them: its actions stay
unavailable.

New feature and Improvement carry all three, without «stop on fail»: that is today's path. Small change and Urgent carry
none, because the short path has no such parts. To turn one off, take it out of the mode.

**The live comment** is a mode checkbox, `status_comment: true|false`. Without the key it is `true` in a mode with a
story and `false` in one without; `true` with `story: "none"` is a broken mode. With a choice record, it replaces the
profile's `pipeline.status_comment`.

**Who wins, the machine or the mode.** Without «stop on fail», the machine wins: if it turns a part off, the part does
not run and the pull request says «Acciones extra apagadas en esta máquina: <name> (<what turned it off>)». With «stop
on fail», the mode wins: time tracking uses the team profile's tool, and what the machine turns off counts as a
failure. The comment checkbox has no «stop on fail»: `TYCON_STATUS_COMMENT=0` always turns it off.

**With «stop on fail».** A Start part keeps Start open until it works; `start-warning` does not mark it failed. Do the
part and run `pipeline.js start` again. The closing notice goes out before anything closes: if it does not go out,
`marker.js clear` exits with an error, writes nothing, and the run stays open.

**When the story closes.** If no batch opened the time record, no hours are closed, and it says so. If any batch lacks
its mode record, hours close as always. The card closes as today in every mode with a story.

Without a choice record on the branch, everything is as today. This stays off until the modes ship (9.24).

## What is not an action

These integrations stay where they are, and why:

| Integration | Why it is not an action |
|---|---|
| Creating the card | It happens when the story is written, before a run exists |
| Closing the card and the hours | It happens after the merge, in «Close the story», with no marker or current mode |
| Compiling SQL | It is a commit control: what it measures cannot depend on the mode |
| Forms without tests | It is a closing control, for the repo's test debt |
| The project memory | It runs in every session, with or without a run |
| Session hooks | They belong to the tool, not to a step of the run |
| Notices for signatures, CI and the coordinator | They wait for a person or another session: they have no fixed moment |

## How to try it

Once, outside a run, with a test context:

```bash
node skills/tycon-pipeline/scripts/lib/extra-actions.js try --pack-dir <pack folder> --action <id> \
  --step implement --moment after --repo <repo>
```

It prints the result, the reason if it failed and where its output was left. The example
`examples/packs/extra-action-example` has a minimal action to copy.
