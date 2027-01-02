# The automatic reviews

Before coding, an agent reviews the story's **plan**; after coding, the **deep review** runs the code to hunt for
defects. This guide puts together when each review runs, who launches it, with what reviewer, who approves, when the
owner counts as away and how it is configured. In Spanish: [automatic-reviews.md](automatic-reviews.md).

Everything is configured on the organization site, Configuration tab, «How the agent works» (sections **Plan review**,
**What runs the review**, **Adversarial pass**, which is the deep review, and **Reviewer rounds**), and it lives in `team-repos.json` of the
profile repo. A bad value falls back to the built-in only in its key, and it is said.

**The work mode rules first** ([Work modes](work-modes.en.md)): it says whether the change has the plan review and the deep
review, and who approves the plan; there your organization can ask for more: that a person always approves it
(`plan_review.routine_approval: person`). If the mode brings them, the matrices below say when they run. If it does not, they do
not run, unless the change touches something delicate or cannot be measured: then the deep review is added anyway and a
person approves the plan.

## What runs in each mode

This is how the four built-in modes come, with a routine story. Your organization can change them.

| Mode | Plan review | Who approves the plan | Reviewers | Deep review |
|---|---|---|---|---|
| Funcionalidad nueva (new feature) | As matrix 1 says | The review, if it said «approved». If not, a person | Yes | As matrix 2 says |
| Mejora (improvement) | No | A person | Yes | No |
| Cambio chico (small change) | No | Nobody: it has no plan | No | No |
| Urgencia (urgent) | No | Nobody: it has no plan | No | No |

**If the change touches something delicate,** what the mode lacks is added:

- The reviewers and the deep review run in all four.
- The plan, if the mode has one, is approved by a person. The only exception is Claude's cloud, if your organization
  leaves it to the review (below, «Leaving delicate plans to the review»).
- In «Mejora», with a story, the plan review is added too. There it only informs: the person approves.

**Without a story,** a person always approves the plan, in «Funcionalidad nueva» too. The plan review informs and does
not approve. The reviewers, the deep review and the live check the mode brings are required before saving.

An example of each mode:

- **Funcionalidad nueva:** a screen to enter invoices. The review looks at the plan and says «approved»: coding starts
  without a click from you. If the screen adds a table to the database, you approve the plan.
- **Mejora:** a date filter on a list. The plan reaches you. Then the reviewers run. There is no deep review.
- **Cambio chico:** a misspelled text on a button. No review runs. If the same fix touches who can see what, the
  reviewers and the deep review run.
- **Urgencia:** an error that is blocking users today. The mode comes without reviews, to get out fast. If the fix
  touches the database, which is something delicate, they run anyway.

The pull request text says what was added and why, in Spanish. For example: «Se sumó: Revisión a fondo — lo pide la regla
Base de datos, por `010_facturas.sql`» (added: deep review, asked for by the Database rule, because of that file).

## Delicate or routine

A story is **delicate** if `pipeline.js risk-class` marks it so: it touches security, data, brakes, signatures, the
installer, production, a migration, code with threads, queues, locks or background services (or a path in
`concurrency_paths:` of `.tycon/advisors.yaml`), or declares `sensible:`. In doubt, delicate. The rest is **routine**.

With a work mode it is measured the same way, and each reason carries the name of a rule, in Spanish: Base de datos
(database), Pagos (payments), Permisos (permissions), Secretos y cifrado (secrets and encryption), Producción
(production), Controles del arnés (harness controls), Dependencias (dependencies), Concurrencia (concurrency) or
Declarada por la historia (declared by the story). That name is the one shown in the pull request.

## When the owner counts as away

- **The away mark** is set. Whoever gets the owner's message saying they are leaving («go on autonomously», «I'm off»,
  «see you tomorrow» or similar) sets it: the coordinator, or the session itself if there is no coordinator, with
  `marker.js owner-away set --phrase "<what they said>"`. The phrase must be in a message the owner typed in that tab in
  the last 30 minutes; otherwise it exits 2 and does not set the mark. It clears itself when the owner comes back: a
  message typed by them, a verified office message, a signature of theirs, or after 24 hours. The office shows it while
  it is set.
  With the mark set, `owner-next` does not build a signature's question box: it says to tell the owner through the
  notification channels and to wait until they write, and the signature stays on the list unchanged.
- Or a review's question has been waiting `plan_review.owner_away_minutes` minutes without an answer (built-in 20). The
  minutes count from when the question was recorded (`marker.js review-ask`).

## Matrix 1: the plan review

It applies in a mode that brings «Revisar el plan» (review the plan; of the built-in ones, «Funcionalidad nueva») and in
a change with no mode.

| Delicate? | Does it run? (built-in) | Who approves on «approved» |
|---|---|---|
| Yes | Always, without asking (`plan_review.delicate: always`) | The owner, with a click or an «approved» and the result in the box; the mockup too. Never the coordinator or the harness on their own, even if the profile names `plan-approval:delicada` |
| No | The owner is asked (`plan_review.routine: ask`). Owner away: it reviews (`plan_review.routine_owner_away: review`) | The review, with or without a coordinator (`plan_review.routine_approval: review`): with a coordinator, she signs on the owner's behalf; without one, it is approved without a click. With `person`, the owner |

It is launched with «Armar el plan» closed and no open question to the person about this review (unless they count
as away): before that, `plan-review` refuses without launching anything and says why. The fourth round on the same
story, for any reason, is decided by a person: their «review» to the question, or the signed extra round; being away is
not enough. The coordinator launches it (`marker.js plan-review --for-session <session>`); without a coordinator, the session
itself (`marker.js plan-review`). The session's own review approves a routine plan just like the coordinator's; it only
informs on a delicate story or with `plan_review.routine_approval: person`. Built-in, it runs two lenses:
«suposicion-falsa», what the plan believes about the code and is not true, and «demasiado-complicado», a plan bigger than
the problem it solves. If it is, the finding says what the simple version is; a code improvement is not too much for being
large. The results:

| Result | What happens |
|---|---|
| «approved» | Routine: it is approved, with or without a coordinator (with one, she signs; without one, `complete-step approve-plan` closes without a click). Delicate, or with `plan_review.routine_approval: person`: it reaches the owner with «reviewed, no findings» (a delicate one is approved only by the owner, even if the profile names `plan-approval:delicada`) |
| «approved with notes» | Confirmed findings below the severity cut: it counts as approved, the session fixes them while coding and the box shows them |
| «rejected» | Only for a confirmed finding at the cut (built-in, a bug). The session fixes the plan and the review runs again. It reaches the owner at the cap of rejections in a row (`review.max_rounds`, built-in 3), or right away with `plan_review.rejected_reaches_owner: true`. Each finding carries a story number that stays the same across rounds (H1, H2…), and from the second round on the review says which were resolved, which remain and which are new. If new findings show up in the 3rd round, the plan is not converging: it reaches a person with the proposal to split the story instead of another round |
| «no verdict» | It reaches the owner with «could not review: <reason>». If the plan or the story changed while it ran, it is retried only once, with all the changes together. From the story, what defines the build counts: its later record, «Ajustes después de la firma» and the `status` do not change it; when in doubt, the whole story counts |
| Chose not to review | The owner approves, and the box says «no review» |

### Leaving delicate plans to the review

In some teams a person looks at every change before it is published, somewhere the harness does not see. For them the
click on the plan comes before there is anything to look at. With `plan_review.delicate_approval: review` in
`team-repos.json`, the plan of a delicate story is approved by its review, if it said «approved», and the closing check
does not send it back to a person. Nor does it if the harness could not tell whether the story is delicate.

- **Turn it on only where Claude cannot reach a database other people use.** It covers everything delicate, tables too.
  Where Claude works in the cloud, it is for projects with no database connected, or with a disposable one for that
  request. A project with a database connected, or a person's own machine, has to wait until running a migration against a
  shared database asks for a click. The harness does not check that: whoever writes this configuration does, and in the
  cloud that is the program that sends each request.
- **Turn it on only if someone looks at the change before it is published.** The harness does not check that either:
  without that person, a delicate change reaches the end with nobody having seen it. For them, on saving it measures the
  whole change, in every repository of the story, and records what it touches, in words: the last `delicate-to-look-at`
  line of `gates.log`, field `toca` (empty, nothing delicate). If that line is missing, what it touches is not known:
  whoever shows it says so, and does not take it for an ordinary change.
- **Built-in, it is off** (`person`): the owner approves, as the table above says.
- **Two things still stop it, and the message says which:** a story or a plan that cannot be read, because there is
  nothing to approve; and something misspelled in `plan_review`, because then the setting is not on.
- **It changes nothing else.** A rejected plan still does not pass, `plan_review.routine_approval: person` overrides it,
  the reviewers and the deep review run just the same, and the brakes on production and on deleting stay as they are.
- **With a work mode it applies only in the Claude cloud.** There the review also approves the plan of a mode that asks
  for a person («Mejora», improvement) and one that a rule sends to a person; if the mode has no «Revisar el plan», the
  review is added. On a Mac or on Windows, with a mode, the option does nothing. Without a mode it applies on any machine.
- **In the cloud it covers everyone:** the requests a program sends and whoever works there by hand. If someone works by hand, the
  organization that turns it on has to make sure a person looks at the change before it is published.
- **A story with a screen still asks for a person:** they approve the mockup and the plan together, in the cloud too.
- **In the cloud, the harness's database brake is not there:** it exists only on Macs. What keeps Claude away from a
  database there is the environment's network, when it is set to limited. With full network access, do not turn this on.
- **In the cloud, also set `plan_review.routine: always`.** The built-in value asks whether to review a routine plan, and
  there nobody answers.

### With a work mode

With a work mode, the mode says who approves the plan, and the organization overrides it to ask for more: with
`plan_review.routine_approval: person`, a person always approves the plan, even if the mode leaves it to the review. Not
the other way round: `review` does not remove the click from a mode that asks for it. With or without a mode, it is enough
that the running harness or the one installed on the machine asks for it, and if either cannot be read a person approves
too. The plan goes to a person, in this order, if: a rule asks for a person to approve it, or could not be measured; the
mode has no «Revisar el plan»; the mode has «lo aprueba una persona» on; the organization asks for it, or what it asks for
could not be read; or the machine asks for it (`TYCON_PLAN_ROUTINE_APPROVAL=person`). Otherwise the review's «approved» approves it. A change that touches
production, the database or who sees what always goes to a person: no mode checkbox and no edited rule changes that. The
only exception is the Claude cloud with `plan_review.delicate_approval: review` ("Leaving delicate plans to the review"). The
lenses are the mode's «Revisar el plan» checkboxes, not `plan_review.lenses`; those run only if a rule adds the review to a
mode that does not bring it. The rejection cap follows the same order as the reviewer rounds: the
repo, the mode, the organization and the built-in value. A change with no mode chosen follows everything as above.

### What the review the session launches itself guarantees

Without a coordinator, the «approved» of the review the session launches itself approves a routine plan. What it
guarantees:

- **It runs as another process and with its lenses**: `marker.js plan-review` returns the runner's command
  (`workflow-lite.js` with the deep review script), with the organization's reviewer, model and lenses. It is not the session
  that wrote the plan that judges it.
- **The verdict is tied to the exact version of the plan and the story**: the preparation keeps their fingerprints; if
  the plan changes while it runs, it ends with «no verdict», and both are computed again on approval. A plan, a story or
  a part that changed after the review is not approved by itself: the review has to run again.
- **A plan change that only answers the review does not repeat it.** If the review approved (with or without notes) and
  the plan changed afterwards, `marker.js plan-review` first asks a model whether the change only answers what the review
  asked for, without changing what the plan does. The model comes from the organization's reviewer list
  (`review_runner.order`) and its provider's table: it works with any provider of the harness. If it says yes, the review
  holds for the current plan, there is no pass to run, and the signature box shows what changed and the model's reason.
  If it says the change alters what the plan does, if no model answers, or if the story, the part or the delicate class
  changed too, the whole review runs again. Each change is judged against the plan the pass reviewed, with no line cap.
  It does not count as another round. It does not apply after a rejection: the fix is reviewed in full. A «changes» from
  the model is recorded in gates.log: from then on it is not asked again, not even with a retouched plan, until another full review.
- **With no verdict or rejected, the plan waits for a person**, as with the coordinator.
- **It is recorded**: the review in gates.log (`plan-review`), the approval in the common signature log
  (`signatures.jsonl`), and both in the marker (`planApproval.revision`) and in the run's `approvals.jsonl`, under
  «automatic review (<model>)». It travels in the request's commit and the CI gate reads it.
- **The session cannot write itself the verdict**: the state's `plan-review/` folder is protected against what the
  agent writes, moves or deletes, and the result only counts from the path the preparation named (the runner's
  `--out`). The harness runner passes only as `marker.js plan-review` prints it: with the request the harness
  prepared, given once and by its exact path (`--args-file '<…>/<destination>.args.json'`, absolute, next to the
  `--out` and in the state's review folder; the args go in a file because on Windows they do not fit on the command
  line). With a hand-made request or one read from another path (a `..`, another folder with the same name, `~` or a
  relative path), words the shell reads differently (a backslash, double quotes, `$`), another `--out`, a destination
  in a variable or relative after a `cd`, the old `--args "$(cat …)"` form, or reviewers of its own (`--agents-dir`,
  another `--runners` list), the brake stops it. With Claude Code's
  Workflow tool the result goes through the session, does not reach that path, and the plan waits for a person.
- **The session cannot remove the click**: the `TYCON_PLAN_ROUTINE_APPROVAL` variable only tightens (`person`); set to
  `review` it does not remove the one the organization asks for. A misspelled approver key, or an organization
  configuration that cannot be read, or a harness place with no harness in it, does not approve on its own: the plan
  waits for a person, with the problem in the reason.

What it does **not** guarantee: that the plan is what the owner wanted. The review looks for bugs about the code, not
for intentions. That is why it only counts for routine: the owner sees it in the request (the run's approvals) and can
ask for the click on every plan again (`plan_review.routine_approval: person`). And its limit, that of all delegation:
every session runs as the same system user, so the harness closes the easy path (the protected folder and the result
only from the runner), not a coordinated forgery of the record and of the logs.

## Matrix 2: the code review (the deep review)

It applies in a mode that brings «Revisión a fondo» (deep review; of the built-in ones, «Funcionalidad nueva») and in a
change with no mode. In the other modes it runs only if the change touches something delicate: the first row.

| | Small change (up to `deep_review.small_max_files` code files, built-in 6) | Large change |
|---|---|---|
| Delicate | Always runs (`deep_review.delicate: always`) | Always runs |
| Not delicate | By day, it asks (`deep_review.small_routine_day: ask`). Owner away: it runs (`deep_review.small_routine_owner_away: run`) | It runs (`deep_review.large_routine: run`) |

The session itself launches it; the coordinator only gives the turn. A small but dense change, or one of NORMAL risk
for a reason other than size, counts as large. What always won still wins: the signed skip record, the repo's or the
organization's `always`, the flags that force it and the shared surface. A documentation-only run has no deep review.

The first round of reviewers does not wait for it. The second one does wait for its result, when it is already known to
run: what it finds is fixed together with the first round's findings. A run that already did its second round goes on as it
was, and a round that launches no reviewers does not wait.

## Matrix 3: what runs the review (both)

| Option (`review_runner.order`) | What runs | Where it is declared |
|---|---|---|
| `claude` (built-in) | Claude Code from the terminal | `integrations/review-runner/integration.json` |
| `codex` | Codex from the terminal | same |
| `cursor` | Cursor's agent from the terminal | same |
| `claude-ollama` | Claude Code with Ollama's models | same |
| `custom` | the command the organization writes (`review_runner.custom_command`) | the profile (`team-repos.json`) |

The first on the list is «the reviewer» and the rest is the fallback order: if one hits its usage limit or fails, the
same agent is relaunched with the next one. In code mode only a confined reviewer runs. With
`review_runner.verifiers: per_lens` (built-in) the review launches one verifier per kind of finding, instead of one per
finding.

## The severity that blocks and the rounds cap

Only a confirmed finding with severity at the cut `review.blocking_severity` (built-in `bug`) rejects the plan or is
CRITICAL in the code; the rest confirmed are notes or warnings. The rounds cap `review.max_rounds` (built-in 3) applies
to both reviews; a repo adjusts it in its `.tycon/advisors.yaml`, by commit. There is no per-machine adjustment.

## The harness records the reviewers' criticals

The agent writes `findings.json` from what the reviewers said, but it is not the only one listening. Every reviewer of
the «Reviewers» step ends its answer with a fixed line: `Veredicto: limpio`, or `Veredicto: hallazgos (SEC-C1, SEC-C1,
SEC-W2) · bloquea: sí`, with the rule once per finding. When the reviewer finishes, the harness reads that line from the
reviewer's own answer and records how many criticals it gave for each rule. It records them in the machine's state, in a
zone the agent cannot write. In Claude Code the hook that runs when a subagent ends reads it; in Codex, the reviewers'
launcher.

When the findings are written and when the «Findings» step closes, the harness compares `findings.json` with what it
recorded, and stops if:

- a critical is missing, or shows up with a lower severity;
- a critical is marked as fixed without a later round of the same reviewer that no longer reports it;
- a critical is marked as refuted without the verifier's record;
- a reviewer of the set left no line that can be read.

An unreadable reviewer never counts as «no criticals». If it closed without the verdict line, the harness asks it for that
line once, the same reviewer, without changing its review: in Claude Code, the hook that runs when a subagent ends keeps it
going with that request; in Codex, the launcher runs it once more over the same context, with its own report. What it
answers then counts in the same round, and the request adds no round and no launch. If it still doesn't give it, the close
says so («it was already asked for the line once») and what is left is a person's waiver: `marker.js waive-critical
--rule SIN-REPORTE --file <reviewer> --reason '<why>'`. If it was never asked (for example, the hook didn't run), the close
first says how to ask the same agent. A delegated waiver is not enough to call something fixed: a new round of the
reviewer or the owner closes it. A run with nothing recorded (for example, from before this check) says so in one line and
goes on.

The reviewer that reported a critical comes back in the next round while that critical is still open: even if the
mechanical discount or the delta calculation leave it out of the set, and even if the agent hasn't written the findings
yet. It leaves when a later report of its own no longer has it, or when the critical has a destination that holds:
refuted with the verifier's record, deferred, or waived by the owner.

What was already there before the change is marked by the reviewer, not by whoever fixes. If the diff did not introduce
a finding, the reviewer adds its rule to the line under `preexistentes (…)`: `Veredicto: hallazgos (SEC-C1, SEC-W2) ·
bloquea: no · preexistentes (SEC-C1, SEC-W2)`. That finding goes to follow-up (`deferred`, with `deuda: preexistente`)
and opens no new round. When the findings are written, the harness accepts the label only on that reviewer's findings,
up to as many as it marked for that rule, and only if the finding falls outside what the story changed since the run's
base. The rest stays open, and it says so; also when the base or the diff cannot be read. A pre-existing critical stays
recorded as a critical and a person decides it at the close.

## The options

On a change with a work mode, O4 on `person` overrides the mode; on `review`, the mode decides. The mode sets O18. O15
applies only if neither the repo nor the mode sets the rounds.

| Option | What it does | Key | Values | Built-in | When to change it |
|---|---|---|---|---|---|
| O1 | Plan review on delicate stories | `plan_review.delicate` | `always` · `ask` | `always` | `ask` if you prefer to decide each time, even on delicate ones |
| O2 | Plan review on routine stories | `plan_review.routine` | `always` · `ask` · `never` | `ask` | `always` to never ask; `never` if your team does not want it |
| O3 | Routine plan review with the owner away | `plan_review.routine_owner_away` | `review` · `wait` · `skip` | `review` | `wait` if you prefer it to wait; `skip` to go on without review |
| O4 | Who approves a routine plan reviewed with no bugs: the review (with or without a coordinator) or a person | `plan_review.routine_approval` | `review` · `person` | `review` | `person` if you want to sign every plan yourself (the old name, `plan_review.coordinator_approves: false`, means the same) |
| O5 | A rejected plan reaches the owner right away | `plan_review.rejected_reaches_owner` | `true` · `false` | `false` | `true` if you want to see every rejection, not only at the cap |
| O6 | Code review on delicate stories | `deep_review.delicate` | `always` · `ask` | `always` | `ask` if you prefer to decide each time |
| O7 | Up to how many code files a change is small | `deep_review.small_max_files` | integer from 1 to 50 | `6` | higher if your stories touch many small files |
| O8 | Code review, routine and small, with the owner around | `deep_review.small_routine_day` | `ask` · `run` · `skip` | `ask` | `run` to always run it; `skip` for the old behavior |
| O9 | Code review, routine and small, with the owner away | `deep_review.small_routine_owner_away` | `run` · `skip` · `wait` | `run` | `wait` if you prefer it to wait for the owner |
| O10 | Code review, routine and large | `deep_review.large_routine` | `run` · `ask` | `run` | `ask` if you prefer to decide each time |
| O11 | The reviewer | `review_runner.order[0]` | `claude` · `codex` · `cursor` · `claude-ollama` · `custom` | `claude` | if your team works with another tool |
| O12 | The reviewers' fallback order | `review_runner.order` | list of those values, no repeats | `["claude"]` | to have a fallback when one hits its usage limit |
| O13 | Minutes without an answer to count the owner as away | `plan_review.owner_away_minutes` | integer from 5 to 240 | `20` | more if the owner usually answers late |
| O14 | Your own reviewer's command (only with `custom`) | `review_runner.custom_command` | text | — | with a reviewer that is not a built-in one |
| O15 | The rounds cap, the same for plan and code | `review.max_rounds` | integer from 1 to 6 | `3` | lower to stop sooner; higher if your stories are long |
| O16 | How many verifiers | `review_runner.verifiers` | `per_lens` · `per_finding` | `per_lens` | `per_finding` to measure one per finding |
| O17 | From what severity a confirmed finding blocks | `review.blocking_severity` | `bug` · `robustness` · `all` | `bug` | `robustness` or `all` to also block on the rest |
| O18 | Which lenses the plan review runs | `plan_review.lenses` | list of `suposicion-falsa` · `ac-sin-cubrir` · `prueba-que-falta` · `riesgo-sin-defensa` · `demasiado-complicado` | `["suposicion-falsa","demasiado-complicado"]` | add lenses for a wider review, at the cost of more agents |

## If the coordinator does not attend

A session does not sit still waiting for a coordinator that does not attend. The harness decides, never the session:

- **The plan review.** If the designated coordinator is not alive (Claude Code deleted its session file, or its process
  is gone), the session launches the review itself. If it is alive, the harness records the request when the plan
  closes; if the coordinator does not launch the review within `plan_review.coordinator_wait_minutes` minutes (built-in
  10, from 1 to 120), the session launches it. Without knowing whether it is alive, the session waits those minutes.
- **The question to the person.** The question-box guard sends the question to the coordinator and records it. If the
  coordinator does not answer within those same minutes, the session asks again and the question reaches the person.
- **The coordinator finds out on its own:** its every-turn notice names each plan waiting for its review and each
  question the guard sent it, with the minutes it has left.

This key is not on the site screen yet: it is changed with a pull request to the team profile.
