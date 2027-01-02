# Work modes

In Spanish: [work-modes.md](work-modes.md).

> **Since when.** In the harness repos they are already on. In the products, from January 5, 2027 at
> 00:00 UTC; until that time work goes on as always. In the Claude cloud, your team can turn them on earlier. If the
> harness did not ask you for a mode, they are not on yet where you work.

## What you choose and what it changes for you

A work mode is the recipe of steps for a piece of work: whether it has a story (the file that says what to do and how
it is tested), a plan, reviewers, a deep review and a
live check before the pull request. You choose it when you ask for the work, with one click. More steps bring more
checks and more waiting; fewer steps, faster work with fewer eyes on it.

Four come out of the box. Their names are in Spanish, as the harness shows them:

| Mode | Story | Steps | What it leaves out | Priority |
|---|---|---|---|---|
| Funcionalidad nueva (new feature) | full | 11 | — | no |
| Mejora (improvement) | short | 9 | Revisar el plan (plan review), Revisión a fondo (deep review), Probar en vivo (live check) | no |
| Cambio chico (small change) | none | 4 | Validar la historia (story validation), Revisar el plan (plan review), Revisores (reviewers), Revisión a fondo (deep review), Probar en vivo (live check) | no |
| Urgencia (urgent) | none | 4 | Validar la historia (story validation), Revisar el plan (plan review), Revisores (reviewers), Revisión a fondo (deep review), Probar en vivo (live check) | yes |

The steps are the ones the choice box counts. «Funcionalidad nueva» is the default: the one that runs when nobody is there
to choose. The box does not mark it, because there a person is choosing: it puts the suggested mode first.

One example of each:

- **Funcionalidad nueva:** something that did not exist. A new screen to enter invoices, with its logic and its tests.
- **Mejora:** changing something that already works. Adding a date filter to an existing list.
- **Cambio chico:** a bounded fix. Correcting a misspelled text or a wrong default value.
- **Urgencia:** a small change that cannot wait. An error that blocks users today. With a coordinator on the machine
  (the session that hands out work to the others), its work goes first in the queue.

**In every mode:** «Arranque» (start), «Implementar» (implementing), «Correr las pruebas» (running the tests) and
«Preparar el pull request» (preparing the pull request).

Besides the steps, a mode turns small checks on or off inside each step. Two belong to «Preparar el pull request»:

- «Resumen con lo difícil de deshacer» (summary of what is hard to undo): when work with a story closes, the assistant
  adds two lines: what is hardest to undo and what it decided without asking you. It comes on in «Funcionalidad
  nueva», «Mejora» and «Cambio chico». In work without a story it adds nothing yet.
- «Arreglar la verificación sola» (fix the verification on its own): it comes on in «Funcionalidad nueva», «Mejora»,
  «Cambio chico» and «Urgencia», but it does not work yet. A red in the pull request's verification (the CI) is fixed
  as today, with any mode.

And four turn your organization's tools on or off. They check nothing: if one fails, the work goes on and closes anyway.
In work with a story the four run, with any mode that turns them on. In a change without a story, only time tracking and
the closing notice; if time tracking was not started, the pull request says so:

- «Abrir el registro de horas» (start time tracking), in «Arranque». It comes on in the four modes. In «Cambio chico» and
  «Urgencia» it is the only one of the four that comes on.
- «Pasar la tarjeta a activa» (move the card to active), in «Arranque». It comes on in «Funcionalidad nueva» and
  «Mejora».
- «Avisar el cierre» (send a notice when it closes): the message that the work is done, through each machine's channel.
  It comes on in «Funcionalidad nueva» and «Mejora».
- «Comentario con el estado en el pull request» (status comment on the pull request): the one updated on every step. It
  comes on in «Funcionalidad nueva» and «Mejora».

A mode of your organization's own, one that does not replace a factory mode, may leave some of the four unnamed. If the
mode has a story, it comes on; if it has none, only time tracking comes on. The one the mode turns off stays off.

No mode turns this off:

- If the change touches something sensitive (database, permissions, secrets, payments, production, dependencies,
  processes running in parallel or the harness's own checks) or cannot be measured, the reviewers and the deep review
  come back even if the mode does not have them. With a story, a person also approves the plan, and the notice says
  which rule asked for them.
- The usual brakes, such as the production one or the one for dangerous commands, do not depend on the mode.

## How it is chosen

You ask for the work as always, and how you ask depends on whether it has a story:

- **With a story** (usual in «Funcionalidad nueva» and «Mejora»): the work starts from a story. If you do not have one yet, ask
  the assistant to write it («create a story for …»), and then: «implementemos la story specs/story-3-2.md» (let's
  implement the story; the harness recognizes the phrase as written).
- **Without a story** (usual in «Cambio chico» and «Urgencia»): you ask for it directly, for example «fix the text of the Save
  button».

When it starts, the harness shows a box: «¿Con qué modo de trabajo va…?» (which work mode does this go with?), with
each mode and what it costs. You click one. The assistant cannot choose for you, and the choice is saved with the
change. The box offers the same modes with or without a story. Without a story, whatever needs one does not run: each
option and the text of the pull request say so. If the work started without a story and gets one later, it keeps the mode
you chose. A story can also go in «Cambio chico» or «Urgencia», only if you choose it yourself: if the change touches
something sensitive, the reviewers are added anyway.

**The suggested mode.** The first option in the box is the one the harness suggests, with its reason, in Spanish: «Sugerido:
un solo archivo de prueba, sin programa» (suggested: a single test file, no program code). It comes from the files the
change will touch and from the story, with this rule. The first line that applies wins:

| If the change… | It suggests |
|---|---|
| touches access, keys, payments, production, deployment, data or a control, or could not be measured | the mode with the most steps |
| is a new story | the mode with the most steps |
| is a story that fixes or extends another one | the shortest one that has reviewers |
| is only tests or texts | the mode with the fewest steps |
| creates a screen | the mode with the most steps |
| changes a screen that already exists | the shortest one that has reviewers |
| touches one or two program files | the mode with the fewest steps |
| touches three or more program files | the shortest one that has reviewers |

The rule looks at each mode's steps, so it also works for the ones your organization builds. You can choose any other, with
fewer steps or more: one click is enough, and nothing asks you again. A mode with priority, such as «Urgencia», is never
suggested: you are the one who knows that something cannot wait. If the reason says something is broken, the suggested
option reminds you of it.

- **In Codex** there is no box. The session shows you its seal (a code that ties your choice to that session), and in
  your terminal you run
  `harness.js sign work-mode --session <session> --seal "<seal>"`. You type the mode's number. The session tells you the
  suggested one, next to the command: the list in the terminal marks the default.
- **With a coordinator,** it proposes a mode for each task, with its reason:
  `coordination.js propose-modes --task "<task>" --repo <folder> --mode <id> --why "<reason>"`. You see the box with the
  proposed one first and choose; the coordinator opens the session with `coordination.js open … --mode-choice <task>`. If
  you said you are away, `open … --proposal <id> --why "<reason>"` leaves its proposal noted, and the default runs. In a
  repo where modes are not on yet it proposes nothing, and the session is opened without a mode.
- **With nobody there to choose,** such as a nightly job, the default runs. A fix without a story that the
  coordinator opens on your delegation goes in «Cambio chico», and the pull request says so.
- **With a single mode to choose,** because it is the only active one or the only one offered there, no box shows up: that one is recorded, and the pull request says it was the only one.
  Nobody checks that it was, so it does not lower any of the gate's controls. A branch that already had another mode keeps
  it.
- **A pull request with no chosen mode** is not blocked for that. The gate says so and asks for the same checks as always.

**Changing the mode.** Ask the assistant to change it: it runs
`node <harness>/scripts/lib/work-mode-choice.js choose --repo <repo>` and the box comes back. Moving to a mode that has
everything the current one has, and more, is always allowed. Moving to any other is allowed only before there is
code. An open fix without a story changes with it, also one from another session in the same folder, and the next save asks
for what is new. If the fix was already closed, the pull request says which steps were left unmeasured. What you choose for
a fix does not lower the mode of the story on the same branch.

**A pull request from outside.** One that comes from a fork is not asked for a mode, and gets the same controls as always.
If it brings a mode, that mode lowers none of them.

**The pull request says it.** Its text starts with a line such as «Modo de trabajo: Mejora · eligió <dev> (click) ·
<date>». In a public repo, neither the file nor the pull request carries your name: they say «eligió la persona» (the person
chose).

## Where it is configured

Modes live in the team profile, in the `work_modes` section of `team-repos.json`. Without that section the four out of
the box apply. The organization can:

- change one of the four, writing it with its same id: `new-feature`, `improvement`, `small-change` or `urgent`;
- add its own, with another id;
- choose which one is the default;
- say where each one is offered: on a computer, in the Claude cloud or both;
- archive one: it is no longer offered and keeps what already happened with it.

With work modes on, maintainers do almost all of that from the organization site, without writing the file: under "How it
works", the "Work modes" page ([organization-site.en.md](organization-site.en.md)). Whether a mode has a story, its
extra actions and where it is offered are still written by hand.

**Where each mode is offered.** With `"offered_in": ["local"]` a mode shows up to be chosen only on a computer; with
`["cloud"]`, only in the cloud. Without that mark, or with both, it shows up in both places. It only decides whether the
mode shows up: what the mode does is the same everywhere.

- The default is always offered in both places, even with the mark. To take it out of one, choose another default first.
- Asking for a mode that is not offered there, by typing its name or through the coordinator, is refused, and the answer
  says which ones are valid.
- Work already started keeps its mode and its priority, even if the mode is unmarked later. If you had chosen it and the
  session had not started yet, it asks you again and says why. If a single mode is left there, that one runs and it says
  what was discarded.
- A task with priority that was waiting with a mode that is no longer offered there is not opened. The message brings the
  command to take it out of the queue, because while it waits no other task is opened.
- If no mode without a story and without priority, such as «Cambio chico», is offered on a computer, the coordinator cannot
  open a fix on your delegation, and says so. If only the default is left there, it opens the fix with that one.
- With an empty list the mode is not valid: to offer it nowhere, archive it. A badly written mark is not valid either; on
  one of the four that you changed, the original comes back. `check`, below, reports both.
- A machine with an older harness does not know the mark: it ignores it and offers the mode anyway.

**Only in the Claude cloud.** With `"modes_in_cloud": true` in `team-repos.json`, the products use work modes in the
sessions that run in the Claude cloud, without waiting for their date. On the team's machines nothing changes. With a
value other than `true` or `false` they stay off, and the session says so when it starts. Write it once every machine has
harness version 2026.12.30.4 or newer: an older one does not know it and discards the whole file. If the product has the
harness gate in its CI, that gate still goes by the date ([ci-gate.en.md](ci-gate.en.md), "The three phases").

In the cloud, the program that sends a request leaves a single mode active, the one the person chose, and the harness starts without
asking again. Who approves the plan there is in [automatic-reviews.en.md](automatic-reviews.en.md), "Leaving delicate plans to the review".

In each mode, each step says whether it runs, which checks run inside it, how many review rounds it has and at which
model level. If a repo sets its own rounds in `review.max_rounds`, the repo's rounds rule. A fix without a
story also asks for the reviewers, the deep review and the live check its mode has; and if it has «Aprobar el plan»
(approve the plan), it shows you a plan to approve before touching code. To check what you wrote before proposing it:
`node <harness>/scripts/lib/work-modes.js check --tree <profile clone>`.

## What changed with work modes

If you already used the harness, this is what changes where work modes are on:

| Before | With work modes |
|---|---|
| Full pipeline: every story went through every step | It is «Funcionalidad nueva» (new feature). A story can take fewer steps if you choose another mode |
| Short path or fast path | It opens the same way, with its list of files and its cap. The mode says which steps it takes; usually «Cambio chico» (small change) or «Urgencia» (urgent) |
| Delicate or high-risk story | It is measured the same way. It adds the reviewers and the deep review in any mode, and the pull request says which rule asked for them |
| Who approves a routine plan (`plan_review.routine_approval`) | With `person`, always a person. With `review`, the mode says |
| Leaving a delicate plan to the review (`plan_review.delicate_approval`) | With a mode it applies only in the Claude cloud, and there it also covers the plan of «Mejora» (improvement). On a Mac or on Windows a person approves it |
| The lenses of the plan review (`plan_review.lenses`) | They are checks of each mode's «Revisar el plan» (review the plan) step |
| When the deep review runs (`deep_review`) | First the mode says whether it has it. If it does, or something delicate adds it, those options work as before |
| The cap on rounds (`review.max_rounds`) | The repo's still rules. Without it, the mode's applies, not the organization's |
| Time tracking, card, closing notice and pull request comment: the same for everyone | Each mode turns them on or off |
| The mockup of a story with a screen | It is approved with the plan. A mode without «Aprobar el plan» (approve the plan) does not ask for it |

To go further: the organization's own actions a mode runs before or after a step, in
[extra-actions.en.md](extra-actions.en.md); the level and effort of each step, in
[harness-cost-tiering.en.md](harness-cost-tiering.en.md); what the CI checks about a pull request's mode, in
[ci-gate.en.md](ci-gate.en.md).
