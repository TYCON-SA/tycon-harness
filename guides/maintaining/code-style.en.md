# Code style — comments say what the code does and why, in the present tense

In Spanish: [code-style.md](code-style.md).

A comment is read by someone who opens the file to understand it or to change it. Knowing what that part does and
why it is the way it is helps them. How it got there does not: that is in the git history and in the team's stories, which
someone from outside does not see.

## The rule

- **What it does and why**, in the present tense and short. One idea per comment.
- **No internal references**: no story numbers, no work codes, no dates, no cases from the incident
  log, no names of branches, commits or runs. From outside they lead nowhere.
- **No history**: nothing like «it used to be…», «until today…», «now…», «it was found when…». If the why is an error that
  happened, say the error in the present tense («without this, X happens silently»), not the story.
- **What the reader does not see in the code**: the reason for a decision that looks odd, the case a branch covers, the
  known limit. What the code already says is not repeated.
- The test that covers a part can be named (`Casos: scripts/tests/<archivo>`, cases): it is a path in the tree, and it leads somewhere.

It applies to the harness's code and scripts. The commit controls (`.githooks/pre-commit` and
`.githooks/pre-commit-checks`) follow it and a test measures it (`scripts/tests/hook-comments.test.js`).

A brake looks after it in what is new: the internal-history control looks at what each commit **adds** to the comments of the
tree that is published (`node scripts/publishing/internal-history.js --zone comment`), when committing and in the review of
each pull request. An old comment with history that the commit does not touch does not stop it. A piece of data that has to stay as is (an
expiry date, for example) is declared in `scripts/tests/fixtures/internal-history-allowed.json` with its file,
its shape, the exact value and the reason. The count of everything: `--zone comment --all --json`. Cases:
`scripts/tests/code-comments.test.js`.

## Examples

The harness's comments are written in Spanish; the examples keep them so, with their translation below.

✅ Good — it says what it does and why, in the present tense:

```bash
# Lo que trae el commit, leído una vez y mirando el código de salida de git: `git diff | grep -q` con pipefail sale 141
# cuando grep se va antes de que git termine, y el control se saltea sin decirlo.
```

(What the commit brings, read once and looking at git's exit code: `git diff | grep -q` with pipefail exits 141
when grep leaves before git finishes, and the control is skipped without saying so.)

✅ Good — it names the known limit and the test:

```bash
# Limitación: check.js valida el árbol de trabajo, no el índice (con `git add -p` y seguir editando puede pasar una
# versión no mirada). Casos: scripts/tests/githook-livefire.test.sh
```

(Limitation: check.js validates the working tree, not the index (with `git add -p` and further editing an unreviewed
version can get through). Cases: scripts/tests/githook-livefire.test.sh)

❌ Bad — it tells the story and names internal things:

```bash
# 🔴 La lista se AMPLIÓ el <fecha> (<código del arreglo>). Antes era `^(adapters/|build/)`, y eso dejaba dos agujeros
# reproducidos en <el trabajo> de la story <N.M>.
```

(The list was EXTENDED on <date> (<fix code>). It used to be `^(adapters/|build/)`, and that left two holes
reproduced in <the work> of story <N.M>.)

Better: «Dispara también con los hooks, el instalador y este mismo archivo: una pieza nueva entra con sus casos, y
recortar esta lista corre el control.» (It also fires with the hooks, the installer and this very file: a new piece comes in with its cases, and
trimming this list runs the control.)

❌ Bad — it repeats the code and adds a reference that leads nowhere from outside:

```js
// story <N.M>: suma 1 al contador (ver <el caso del registro de incidentes>)
count += 1;
```

(story <N.M>: adds 1 to the counter (see <the incident log's case>).)

Better: no comment, or the why if it is not visible («cuenta también los salteados: un salteo no es un verde», it also counts the skipped ones: a skip is not a green).

## Related

- The names of what the machine runs: `guides/maintaining/english-names.md`.
- The prose that is published (guides, front pages, skills, reviewers) has its own internal-history brake, when committing:
  `scripts/publishing/internal-history.js`.
