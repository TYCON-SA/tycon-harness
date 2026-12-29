# Work modes

In Spanish: [work-modes.md](work-modes.md).

> **They are off today.** The harness does not ask for a mode yet, and work goes on as always. They are turned on on a
> date announced beforehand. If the harness did not ask you for a mode, they are not on yet where you work.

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
| Cambio chico (small change) | none | 4 | Revisar la historia (story review), Revisar el plan (plan review), Revisores automáticos (automatic reviewers), Revisión a fondo (deep review), Probar en vivo (live check) | no |
| Urgencia (urgent) | none | 4 | Revisar la historia (story review), Revisar el plan (plan review), Revisores automáticos (automatic reviewers), Revisión a fondo (deep review), Probar en vivo (live check) | yes |

The steps are the ones the choice box counts. «Funcionalidad nueva» is the default: it comes first in the box, and it
is the one that runs when nobody is there to choose.

One example of each:

- **Funcionalidad nueva:** something that did not exist. A new screen to enter invoices, with its logic and its tests.
- **Mejora:** changing something that already works. Adding a date filter to an existing list.
- **Cambio chico:** a bounded fix. Correcting a misspelled text or a wrong default value.
- **Urgencia:** a small change that cannot wait. An error that blocks users today. With a coordinator on the machine
  (the session that hands out work to the others), its work goes first in the queue.

**In every mode:** «Arranque» (start), «Programar» (coding), «Correr las pruebas de lo tocado» (running the tests of
what changed) and «Guardar el cambio» (saving the change).

Besides the steps, a mode turns small checks on or off inside each step. Two belong to «Guardar el cambio»:

- «Resumen con lo difícil de deshacer» (summary of what is hard to undo): when work with a story closes, the assistant
  adds two lines: what is hardest to undo and what it decided without asking you. It comes on in «Funcionalidad
  nueva», «Mejora» and «Cambio chico». In work without a story it adds nothing yet.
- «Arreglar la verificación sola» (fix the verification on its own): it comes on in «Funcionalidad nueva», «Mejora»,
  «Cambio chico» and «Urgencia», but it does not work yet. A red in the pull request's verification (the CI) is fixed
  as today, with any mode.

No mode turns this off:

- If the change touches something sensitive (database, permissions, secrets, payments, production, dependencies,
  processes running in parallel or the harness's own checks) or cannot be measured, the reviewers and the deep review
  come back even if the mode does not have them. With a story, a person also approves the plan, and the notice says
  which rule asked for them.
- The usual brakes, such as the production one or the one for dangerous commands, do not depend on the mode.

## How it is chosen

You ask for the work as always, and how you ask depends on whether the mode has a story:

- **With a story** («Funcionalidad nueva» and «Mejora»): the work starts from a story. If you do not have one yet, ask
  the assistant to write it («create a story for …»), and then: «implementemos la story specs/story-3-2.md» (let's
  implement the story; the harness recognizes the phrase as written).
- **Without a story** («Cambio chico» and «Urgencia»): you ask for it directly, for example «fix the text of the Save
  button».

When it starts, the harness shows a box: «¿Con qué modo de trabajo va…?» (which work mode does this go with?), with
each mode and what it costs. You click one. The assistant cannot choose for you, and the choice is saved with the
change. For work without a story, the box offers only the modes without a story; if you
choose one without a story for a story, the harness stops and tells you how to go on.

- **With more than four modes,** the box shows three and, in the fourth place, «Ver los demás (17)» (see the others),
  with how many are left. The three are the ones that best fit your request: the ones that share a word with it, and the
  box tells you which. The default is always among the three. If you click «Ver los demás», the whole list comes out in
  the chat, numbered, with no limit. You type the number or the name, and a box shows you that mode so you can confirm it
  with a click. What you type chooses nothing: the click does. If the number does not exist, it tells you how far the
  list goes. If the name is incomplete, it shows you the ones that look like it.
- **In Codex** there is no box. The session shows you its seal (a code that ties your choice to that session), and in
  your terminal you run
  `harness.js sign work-mode --session <session> --seal "<seal>"`. The whole list comes out and you type the mode's
  number or name: that already chooses it. If you make a mistake, it asks you again.
- **With a coordinator,** it proposes a mode for each task, with its reason:
  `coordination.js propose-modes --task "<task>" --mode <id> --why "<reason>"`. You see the box with the proposed one
  first and choose; the coordinator opens the session with `coordination.js open … --mode-choice <task>`. If you said
  you are away, `open … --proposal <id> --why "<reason>"` leaves its proposal noted, and the default runs.
- **With nobody there to choose,** such as a nightly job, the default runs. A fix without a story that the
  coordinator opens on your delegation goes in «Cambio chico», and the pull request says so.
- **With a single mode,** there is nothing to choose: no box shows up.

**Changing the mode.** Ask the assistant to change it: it runs
`node <harness>/scripts/lib/work-mode-choice.js choose --repo <repo>` and the box comes back. Moving to a mode that has
everything the current one has, and more, is always allowed. Moving to any other is allowed only before there is
code.

**The pull request says it.** Its text starts with a line such as «Modo de trabajo: Mejora · eligió <dev> (click) ·
<date>».

## Where it is configured

Modes live in the team profile, in the `work_modes` section of `team-repos.json`. Without that section the four out of
the box apply. The organization can:

- change one of the four, writing it with its same id: `new-feature`, `improvement`, `small-change` or `urgent`;
- add its own, with another id;
- choose which one is the default;
- archive one: it is no longer offered and keeps what already happened with it.

In each mode, each step says whether it runs, which checks run inside it, how many review rounds it has and at which
model level. If a repo sets its own rounds in `review.max_rounds`, the repo's rounds rule. A mode without a story
that also turns on reviewers, the plan, the deep review or the live check does not work yet: that fix opens without a
mode, as today, and those steps do not run. To check what you wrote before proposing it:
`node <harness>/scripts/lib/work-modes.js check --tree <profile clone>`.

To go further: the organization's own actions a mode runs before or after a step, in
[extra-actions.en.md](extra-actions.en.md); the level and effort of each step, in
[harness-cost-tiering.en.md](harness-cost-tiering.en.md); what the CI checks about a pull request's mode, in
[ci-gate.en.md](ci-gate.en.md).
