# English names — what the machine runs is named in English; what a person reads, in Spanish

In Spanish: [english-names.md](english-names.md). Like the Spanish guide, this one names old paths on purpose, to
explain the convention: the exporter and the old-names check leave both guides out by their exact path.

A harness convention since 2026-09-29. Someone from outside has to be able to **use** the core without reading
Spanish: what they write in a terminal or in a configuration file goes in English, and so does the file name
of each guide, which is what they look for to find it. What they **read** —the prose, the messages, the content of the guides—
stays in Spanish, which is how the team works.

A brake looks after it when committing (`scripts/publishing/spanish-names.js`, in the repo's pre-commit, once per source, and
in the harness's pull request): it does not let a **new** Spanish name into what is published. A Spanish name that already
exists passes until it is renamed. And a nightly thermometer counts what is left
(`spanishNames` in the exporter's `--json`, against `scripts/publishing/spanish-names-ceiling.json`, which only goes down).

## What goes in English

Everything the machine runs or reads as a name, in what goes out in the public copy:

- files and folders that are run or read as configuration, tests included;
- command line options and subcommands, and their fixed values;
- environment variables;
- the keys of the configuration files (those of `schemaFiles` in `scripts/lib/spanish-words.json`);
- the names of the state files;
- the file name of the guides in `guides/`. Their content stays in Spanish (and in English where there is already a version),
  and the language suffix (`.es`, `.en`) says which language it is in, it is not part of the name. The packs' guides
  (`packs/*/guides/`) travel in the team layer and do not fall under this rule.

Example: `--sin-sudo` becomes `--without-sudo`; `instalar-freno.sh` becomes `install-guard.sh`; `TYCON_NO_SUBIR_CORRIDAS` becomes
`TYCON_NO_UPLOAD_RUNS`; the `motivo` key of a schema file, `reason`; the guide `sitio-de-la-organizacion.md`,
`organization-site.md` (and its pair `organization-site.en.md`).

## What stays in Spanish

- The prose, the comments and the messages the scripts print.
- The content of the guides. The ones that still have a Spanish file name (the Spanish version of this one, among others) are
  renamed in batches with the map below; meanwhile, they keep working with the name they have.
- The descriptions of the tests and the ids and files of the controls bench cases.
- The fields and values of the logs (`frenos.jsonl` and company) and of the `--json` outputs: they have history in the
  mailbox and on the dashboard.
- The vocabularies that are data with history: the causes of `followup_reason`, the ids of the metrics of
  `sources.json`, the states of the stories.

Example: the message `⛔ nombres en castellano: no pude mirar` (Spanish names: I could not look) stays as it is; the field `"veredicto":"bloqueo"` (verdict: block) of a
brake's record too.

## Path or value

Before renaming a word, **each appearance** is classified as a path, a value or prose, and only the role the
renames map declares changes. The same word can be all three things: `dependencias` (dependencies) is a folder (path), a value of
`--fuente` (source) and a word in a guide. Renaming the folder does not change the value or the prose.

Example: when moving the `publicacion/` folder of `scripts/` to `scripts/publishing/`, the allowlist's globs and the
commands of the guides that name it changed; `--paquete nucleo` (package core; a value) and the phrase «la publicación del núcleo» (the core's publishing; prose) did not.

## Between repos

The harness and agent-skills are updated with separate pulls: on each machine one may be ahead and the other not. A
reference from one repo to a file of the other uses the **old** name, or tries the new one and the old one, until the
retirement date. It is never changed to the new name without trying both.

Example: agent-skills' pre-commit called `${TCG}/scripts/publicacion/new-names.js`; since that folder moved to
`scripts/publishing/` it tries the new path and, if it is not there (a harness one pull behind), the old one, until the retirement.

### A file that lives in the team repo

The team profile moved from `perfil-equipo.json` to `team-profile.json` without an entry in the map. That file lives in the
repo of each organization's profile, which the harness does not control, and a machine with an earlier version only knows the
earlier name. That is why the harness reads both without a retirement date: first the new one; if it is not there, the earlier one, with a
one-line notice that says how to rename it; with both, the new one wins and the earlier one is not stacked. The pair of names
is written in `scripts/setup/harness/team.js` and in `scripts/lib/tycon-config.js`. A team repo that renames its
own raises in the same commit `requires.harness` of `team-layer.json` to the version that brings the new name: an
earlier machine would reject the whole profile.

## How it is renamed: the map and the old names

Each rename comes from an entry of the renames map (`renames.json`) —never from a `sed` over a loose word—, and the
old name keeps working, without saying anything, until the retirement date (`retire_after`):

| What is renamed | How the old one keeps working |
|---|---|
| A file called from outside (the machine, the other repo, the products, the guides) | A **replacement** at the old path that launches the new one, generated with `node scripts/lib/legacy-names.js --write-shims` (never by hand; its second line says `tycon-legacy-shim: <nuevo>`, new), also when it changes folder. A moved guide leaves a two-line `.md` («Movida a …», moved to, and the mark). Each machine's installer rewrites the old path in `settings.json`, permissions, Codex, `~/.git-hooks` and the exam's LaunchAgent. A file only its own repo calls changes with its `require`s and leaves no replacement; one that names an Azure DevOps pipeline (`callers: ado`) does not either: its change is a human task. |
| A variable | The script reads it with `readEnv('TYCON_NUEVA')` (JS), `legacy_env TYCON_NUEVA` (bash) or `Get-LegacyEnv` (PowerShell): only the old one, the old one counts; both different, the new one wins. |
| An option, a subcommand or a value | In JS, one line when entering the script: `aliasArgv(where, { exitCode })` rewrites `process.argv` with `aliasOptions` before the script reads it, so it works however it reads its options (with the old and the new together, it exits with the script's unknown-option code). In bash, `legacy_args "$@"` + `set -- …`; in PowerShell, `Get-LegacyArgs`. The help and the errors name only the new one; the old and the new together is «the same option twice». A value says which option it belongs to (`"option"` in its entry) and is translated only behind it: `--package nucleo` becomes `--package core`, a loose `nucleo` does not. A value that is also recorded in a log is accepted with the new name and keeps being recorded with the old one. |
| A configuration or state file, or a key | `resolveFile`, `readKeys` and `prepareStateWrite`: the new or the old one is read, the new one is written. |
| The value of a key or of a variable | A `value` entry whose `option` names the key or the variable it is the value of. Whoever reads it translates it, asking the map (`usableEntries(loadMap())`): the configuration reader (`"detect"` in `integrations.codex` and in `TYCON_CODEX`), the exam (the days of `scheduled_days`). In `scripts/ci`, with the pair declared in the script, like the options (`block` in the gate's two keys). Without a map only the new one counts, except the gate's: its earlier value does not come from the map (it goes in the script's pair and, in agent-skills, in a fixed list of the commit hook), so it keeps counting until the retirement also in the public copy. |

Example: if `scripts/metrics/corridas.js` became `runs.js`, the entry is
`{ "kind": "file", "old": "scripts/metrics/corridas.js", "new": "scripts/metrics/runs.js", "callers": ["machine"], "batch": "C1" }`;
the installer changes that path on each machine comparing the **complete** path (so another file whose name ends in `corridas.js` is not touched).

The `new` can be in another folder, nested and not existing yet (a folder of `scripts/` that becomes
`scripts/nightly/dashboard`): an entry whose file has not moved yet is valid and does
nothing until the move. That is how the entries of
everything that changes folder are born, with their measured `callers`.
«Moved» is: the new one exists **and** the old one is no longer the real one (it is not there, or only replacements remain) —
`legacy-names.js` → `isMoved`, the same criterion in the validator, the installer, `--write-shims`, `--stale-mentions` and
the exporter—; the new folder existing is not enough, because a renamed file can reach its destination before the
rest of its folder. The map's paths go relative to the repo's root, without `..`, `.` or extra slashes, and only
with letters, digits, `.`, `_`, `-` and `/` (the validator rejects any other).

A private guide protected by its file name (a fixed exclusion of `export.js` or an «afuera», out) moves **with its
glob**: otherwise, it goes out in the copy under its new path. The export exits 2 and `export.js --explain --json` lists it in
`exclusionesSinArchivo` (exclusions without a file); the `.md` replacement the move leaves at the old path does not count as a covered file.

Each use of an old name is noted, one line per name, script and day, in
`~/.claude/.tycon-pipeline/legacy-names.jsonl` (without values or machine paths); in Azure DevOps it also leaves a
warning in the run. After the retirement date, the startup notice names the uses of the last 7 days that the map
declares: what a test noted with made-up names does not get in. A test that reads an old name in its own process sets
its lab home first (`HOME`, and `USERPROFILE` for Windows). The map is validated by `node scripts/publishing/spanish-names.js --check-map`, also in the
pre-commit when it changes. **The public copy carries neither the map nor the replacements** and no file that goes out can
name an old path: outside they are born with the new names and `legacy-names.*` is a pass-through.

### The scripts/ci translator

The products' pipelines run the scripts of `scripts/ci` also from the `arnes-ci` artifact, which is **only
that folder**: in the production stage there is no `scripts/lib` or map, and `aliasOptions`/`legacy_args` are not enough.
That is why those scripts' options are translated by `scripts/ci/legacy-options.sh` (bash 3.2, without node) or
`scripts/ci/legacy-options.js`, which live in the same folder, with the pairs **declared in the script**:

    . "$(dirname "${BASH_SOURCE[0]}")/legacy-options.sh"
    legacy_options 'usuario:user clave:password' "$@" || exit 2     # el código de «opción desconocida» del guion
    set -- ${LEGACY_OPTIONS[@]+"${LEGACY_OPTIONS[@]}"}

    argv = aliasLegacyOptions(argv, 'tipo:type proyecto:project', 'scripts/ci/<guion>.js');

(The comment says «the script's unknown-option code»; `<guion>` is the script.)

An old **value** of an option is declared as `opcion=viejo:nuevo` (option=old:new, with the option's new name): the translator
turns it into the new one when it goes behind that option (`--environment produccion` or `--environment=produccion`), and only there:

    legacy_options 'entorno:environment environment=produccion:production' "$@" || exit 2

The map is still the official list: `--check-map` exits 2 if an `option` or `value` entry with `where` in
`scripts/ci/` does not have its pair declared in the script, or if a declared pair does not have its entry. In Azure DevOps each old name leaves a
warning in the run, **except** when the normal and the error output go to the same place: that is the caller keeping the
output as data (`NOTAS=$(release-notes.sh … 2>&1 | …)`), and the warning would end up inside the release note. It is
tested by `legacy-names-product-pipeline.test.sh` running the real lines of a product pipeline. At the retirement the pairs are
removed from the map and from the scripts; without pairs, the translator is deleted.

### The hooks' role suffix

A hook of `scripts/hooks/` says in its name what it does: **`-guard`** if it stops, **`-notice`** if it warns, **`-meter`** if it
measures; the rest (it repairs, syncs, triggers something else) goes without a suffix. Every `file` entry of the map whose `new` falls in
`scripts/hooks/` carries `role` (`guard`, `notice`, `meter` or `none`), and `--check-map` exits 2 if with a `role` other than
`none` the new name does not end in `-<role>`. The rule holds for what is renamed **from now on**: a hook that is already
in English is not renamed just to gain the suffix, because it costs its key in the bench, each
machine's `settings.json` and Codex. Those stay as they are, with a record in the table below. An entry that was already loaded before
the rule and does not comply carries `role_waiver: "<motivo>"` (reason), which `--check-map` accepts only for the `old` ones of a fixed list in
`spanish-names.js`: a new exception asks for changing the code, not the map.

| Hook (in `scripts/hooks/`) | Role | Why it carries no suffix |
|---|---|---|
| `advisor-liveness-on-change.js` | stops (`guard`) | it was renamed before this rule: no second rename (`role_waiver`) |
| `safety-guard-pre.sh` · `test-scope-guard-pre.sh` | they stop | they already say `guard`; the `-pre` says when they run (before the tool) |
| `git-pre-commit-global.sh` | stops | in English since before the rule |
| `git-post-commit-global.sh` | warns | in English since before the rule |
| `retro-pending.js` | warns | in English since before the rule |
| `instinct-observe.sh` · `instinct-observe.py` | they measure | in English since before the rule |
| `artifact-archive.js` · `engram-pre-commit.sh` · `harness-bootstrap-heal.sh` · `harness-maintain.sh` · `harness-startup.js` · `instinct-trigger.sh` · `rebuild-before-verify.js` · `telegram-zombie-sweep.sh` | none (`none`) | they do not stop, warn or measure: they copy, sync, repair or trigger something else |
| `codegraph-session-hook.sh` · `codegraph-session-hook.ps1` | none (`none`) | they came into `scripts/hooks/` with their name; they configure CodeGraph |

## The glossary

Spanish → English. It is **injective**: two Spanish words never go to the same English one (that is why `constancia` is
`record` and `registro` is `log`). It lives
in `scripts/lib/spanish-words.json` → `glossary`, and the brake uses it to propose the English name.

Example: the brake sees `--sin-copia` and proposes `--without-copy`, because the glossary has `sin` and `copia`.

| Spanish | English | Spanish | English | Spanish | English |
|---|---|---|---|---|---|
| `corrida` | `run` | `buzon` | `mailbox` | `tablero` | `dashboard` |
| `revisores` | `reviewers` | `hallazgos` | `findings` | `examen` | `exam` |
| `freno` | `guard` | `produccion` | `production` | `publicacion` | `publishing` |
| `aviso` | `notice` | `vida` | `liveness` | `latido` | `heartbeat` |
| `constancia` | `record` | `veredicto` | `verdict` | `nocturno` | `nightly` |
| `banco` | `bench` | `sonda` | `probe` | `foto` | `snapshot` |
| `deuda` | `debt` | `perfil` | `profile` | `paquete` | `package` |
| `nucleo` | `core` | `registro` | `log` | `consulta` | `query` |
| `fallida` | `failed` | `archivo` | `file` | `sesion` | `session` |
| `comando` | `command` | `reporte` | `report` | `clon` | `clone` |
| `dependencias` | `dependencies` | `proyecto` | `project` | `ruta` | `path` |
| `carpeta` | `folder` | `evidencia` | `evidence` | `lectura` | `read` |
| `carril` | `lane` | `codigo` | `code` | `hoy` | `today` |
| `salida` | `output` | `entrada` | `input` | `estado` | `state` |
| `rama` | `branch` | `maquina` | `machine` | `sello` | `seal` |
| `pasos` | `steps` | `cambio` | `change` | `reglas` | `rules` |
| `captura` | `capture` | `dias` | `days` | `casos` | `cases` |
| `sin` | `without` | `copia` | `copy` | `cargar` | `load` |
| `datos` | `data` | `bajar` | `download` | `subir` | `upload` |
| `motivo` | `reason` | `limpiar` | `clean` | `pendientes` | `pending` |

## What «Spanish» is for the brake

Each name is split into words (dashes, underscores, dots, digits and internal capitals; a sha is not a
word). A word counts if:

1. it is in `words` (the Spanish ones already measured), or
2. it is not in the system's English dictionary or in `allowed` —that way a new word like `guardar` (save) also counts—,
   unless it has fewer than 3 letters (an acronym like `js` or `id` does not stop);
3. or it is one of the `ambiguous` ones (Spanish words that also read as English: `para`, `con`, `valor`, `en`, `es`…)
   **and** the name has another Spanish one. `sin`, `solo`, `vista` and `de` are not ambiguous:
   stuck to an English word (`--sin-local`, `--alias-de`) they would pass without counting, and in a name of
   this repo they are never English.

The simple plural (`-s`, `-es`) is normalized, and to decide «it is English» the forms `-ed`, `-ing`,
`-ies`, `-ly` are also tried: macOS's dictionary is from 1934 and does not bring `navigated` or `email`. Without a dictionary on the machine
(Windows, a minimal container) the brake uses only `words` and says so.

What it looks at: what goes out in some public copy and, of that, executables, configuration and tests, and of the `.md` files only the
file name of the guides in `guides/`, without the language suffix (never their content, nor the packs' guides,
nor the bench's cases). It stops a Spanish name that **does not exist anywhere in what used to go out** before the commit (in both
repos; in a merge, in no parent): a new path or a `git mv`, an `--x` option, a dispatch subcommand, a
value the renames map declares, an environment variable read (in shell, only `TYCON_*` or exported ones) or a
`schemaFiles` key. Renaming from Spanish to English passes; from English to Spanish, or from Spanish to Spanish,
stops. A guide with a Spanish name that was already there does not stop when edited or when moved to another folder with its name; a
new or renamed guide does. The thermometer does not count the guides: the ones still to be renamed are followed by their own measurement.

## When it stops

The message says, per finding, where (`file:line` or the path), the category, the name, its Spanish words and
the English proposal if the glossary has all of them. The ways out, in order:

1. The name in English.
2. If the word is technical English, a proper name or someone else's slug: an `allowed` with its `reason` in
   `scripts/lib/spanish-words.json`, **in a separate commit** and decided by a person (an exception that arrives in the
   same commit as the name that needs it does not count).

`TYCON_SPANISH_NAMES=0` turns it off: it says so on every commit and leaves an escape record. «I could not look» (the list broken,
the exporter that does not classify, a `schemaFiles` file that does not parse) exits 2 and the commit is not created. Without the other
repo, it warns loudly and lets it through. In the public copy (without the team profile) everything in the repo counts as going out.

By hand:

```bash
node scripts/publishing/spanish-names.js                      # what is staged
node scripts/publishing/spanish-names.js --range main...HEAD  # a range
node scripts/publishing/spanish-names.js --count --json       # the thermometer's count
```

## The ceiling

`scripts/publishing/spanish-names-ceiling.json` keeps what was measured per package. It is measured with the thermometer
(`spanish-names.js --count --json`, above); in the public repo it gives a single package, `copy`. No suite compares the
count with the ceiling by itself: the brake keeps it, by not letting a new name in. Each rename lowers it in its pull request. It goes up only
in the commit that adds words to `words` (the brake stops the rest). It is a ceiling separate from that of real names
(`names-ceiling.json`): they look at different things and cannot collide.
