# Publishing with a mirror: the exporter

In Spanish: [mirror-publishing.md](mirror-publishing.md).

> Script: `scripts/publishing/export.js`. Tests: `scripts/tests/export.test.js` (fake repos and configurations)
> and, in the team repo, the test against the real repos (§«The real test»).

> **Since the cut to GitHub the exporter no longer builds the copy.** The public repo is the source: what is written there is
> what goes out. The exporter stayed as a **control**: `--explain` classifies the first level of each source, and the
> classification (`whatShips`) is still used as a library by the new-names brake, the internal-history
> control, the maintenance repo's split and the installer. Asking it for a copy (`--output`) exits 2 saying so. What
> this guide tells about the building —the replacements, the papers, the plumbing commit, the listing— describes how it was
> published until the cut.

## What it is and what it is not

The harness used to be published with a **mirror**: the internal repos —the harness
and `agent-skills`— are still the source, with their institutional memory and their named cases, and **what is public is a
copy that is built each time**. The exporter builds that copy for a package (`nucleo` or `bizuit`) and leaves it in a
local folder. **It publishes nothing**: it has no remote, it calls no service and it does not touch the internal repos. Publishing
is another step (§«Publishing»); the team keeps working with the internal ones and nothing in the harness reads the copy. The two
internal ones are **a single repo**, which the exporter reads as two sources split by path: where this guide says «the two
repos» or «each repo», it holds for the two sources (§«A single internal repo»).

## How it is run

```bash
# the first level of each repo classified, the fixed exclusions and the transformations (it writes nothing)
node scripts/publishing/export.js --explain [--json] [--harness <ref>] [--agent-skills <ref>]
# what used to build the copy no longer exists: it exits 2 saying so
node scripts/publishing/export.js --package core --output /tmp/copia-nucleo
```

- The repos are located as in the rest of the harness: `TYCON_GUIDES_DIR` (or the clone where the script lives) and
  `TYCON_SKILLS_DIR` (or `~/.claude/agent-skills`). If the harness's commit is from the single repo, there is one
  physical source and a single commit: the other clone is not looked for, and an `--agent-skills` different from `--harness` exits 2
  (§«A single internal repo»).
- The three configurations are, by default, those of `scripts/publishing/`: `allowlist.json` (public),
  `replacements.json` and `denylist.json` (**private**). The tests pass synthetic ones with `--allowlist`,
  `--replacements` and `--denied`.
- **Exit** (until the cut; today `--explain` exits 0 or 2, and asking for the copy exits 2): `0` copy ready in `--output` (one
  git repo per source, `arnes/` and `agent-skills/`, with ONE commit each) · `1` findings: the copy is discarded and
  `--output` is not created; the report goes to standard output · `2` it could not build it or look at it (a broken configuration, a reference that is not a commit, a repo that is not there, an unknown
  package or the private `clientes` (clients), a dead «in» glob, a first-level entry not classified, a
  fixed exclusion that no longer matches anything…). «I could not look» is never «clean».
- Next to the output stays the **replacements listing**, `<salida>.reemplazos.md` (output, replacements; or `--report`). It is PRIVATE: it names
  the real ones. It never stays inside the copy; it is written BEFORE renaming the copy to `--output` (if it cannot be
  written, there is no copy: the rename is the only point of no return); a `--report` that points to a file that is not an
  exporter listing, or to a folder, is a 2 and is not overwritten; and if a run exits 2 the old listing of that
  path is deleted (only if it is an exporter listing; if it stops before locating the source repos and the listing falls inside a git
  repo, it does not touch it and warns).
- An empty value (`--harness ""`) is an error, not «the default».

## What goes in: the allowlist

`allowlist.json` says, per package and per source, the globs that **go in** (`in`) and the ones that stay **out** (`out`, each one
with its reason in `reason`; `until` = the story that brings it). The globs are the detector's: `**` crosses folders, `*` and `?` do not. What no
«in» covers does not go out: it is an allowlist.

So that nothing stays out or in silently, **every first-level entry of each repo has to be
classified**: an «in» of some package takes it, or an «out» or a fixed exclusion covers it whole. A new file or
folder at the root makes it exit 2 until someone decides. `--explain` prints the live table; the
test `scripts/tests/publishing-guide-tables.test.js` compares this one (in the Spanish guide) with its output, so it does not get outdated silently.
In «Decision», the first word is the rule that governs the entry, and the globs inside are what goes in or
stays out within it:

| Repo | Entry | Decision |
|---|---|---|
| arnes | `.advisors/` `.dashboard/` `.engram/` `_bmad/` `inbox/` _(del repo del equipo; no está en esta copia)_ `qa/` `specs/` `tasks/` | fixed (see below) |
| arnes | `pipelines/` | goes in (core): `pipelines/operations/**` (the pipelines each organization's operations repo runs); the rest of the folder, fixed (see below): the validation of each pull request and its templates belong to the private repo |
| arnes | `perfil-equipo.json` _(del repo del equipo; no está en esta copia)_ | fixed (see below) |
| arnes | `README.md` `README.es.md` `INDEX.md` `INSTALL.md` `story-format.md` `story-format.en.md` `engram-version` `.gitignore` `.gitattributes` `.test-gate.yaml` _(del repo del equipo; no está en esta copia)_ `.githooks/` `adapters/` `build/` `claude-md-blocks/` `commands/` `integrations/` `mods/` `examples/` `docs/` | goes in (core) |
| arnes | `getting-started/` | goes in (core): `getting-started/reference.md` `getting-started/reference.es.md` (the installation reference, in both languages) and `getting-started/one-minute.md` `getting-started/one-minute.es.md` (the harness in one minute) and `getting-started/mac.md` `getting-started/windows.md` `getting-started/linux.md` (the guides for each system) |
| arnes | `scripts/` | goes in (core), except `scripts/tools/harness-map/*.json` _(del repo del equipo; no está en esta copia)_ (the map's exclusions and the configuration of its public version: data of the internal map, which stays out; the folder's code does go out) `scripts/tests/fixtures/legacy-names-d1/` _(del repo del equipo; no está en esta copia)_ (it names the old names on purpose), `scripts/tests/fixtures/legacy-names-f/` _(del repo del equipo; no está en esta copia)_ (the classification of the old names: its test is skipped without the team's map), `scripts/publishing/public-repos.json` _(del repo del equipo; no está en esta copia)_ (the exporter, the sync and the harness's repo recognizer read it, in the internal repo), `scripts/publishing/split.json` _(del repo del equipo; no está en esta copia)_ and `scripts/publishing/split.js` _(del repo del equipo; no está en esta copia)_ (the split of the cut to GitHub: it names the private folders and runs once, in the internal repo), `scripts/publishing/team-repo.js` _(del repo del equipo; no está en esta copia)_ and `scripts/publishing/team-layer.json` _(del repo del equipo; no está en esta copia)_ (they publish the team layer to the team's private repo: the owner runs them), `scripts/ci/overlay-harness.js` _(del repo del equipo; no está en esta copia)_ (it puts the GitHub copy on top of the Azure checkout in the team's nightlies, which stay out, and uses the split), `scripts/controls-bench/evidence/` _(del repo del equipo; no está en esta copia)_ (raw output of real runs; the conclusions are in the guides) `scripts/tests/fixtures/product-pipeline/` _(del repo del equipo; no está en esta copia)_ (the pipelines of a team product; only a test that does not travel uses them) and `scripts/nightly/dashboard/declared.json` (the team's operational data: the copy carries a synthetic one) |
| arnes | `guides/` | goes in (core), except `guides/decisions/vuelta-atras-2026-08-31.md` _(del repo del equipo; no está en esta copia)_ (a risk inventory of a client's production) and `guides/decisions/revision-adversarial-engram-2026-08-25-codex.md` _(del repo del equipo; no está en esta copia)_ (dated, and nothing that goes out names it) |
| arnes | `.engram-project` | out: it turns on the team's memory; without it, off is the documented default |
| arnes | `.tycon/` | out: the team's configuration for this repo (reviewers, gates, production servers) |
| arnes | `CLAUDE.md` _(del repo del equipo; no está en esta copia)_ | out: the team repo's internal front page; the public one does not bring it |
| arnes | `AGENTS.md` | out: the pointer to `CLAUDE.md` for the other tools; the public one does not bring it |
| arnes | `.github/` | goes in (core): `.github/control-changes.jsonl` `.github/control-changes/**` (the log of control changes) `.github/ISSUE_TEMPLATE/**` `.github/pull_request_template.md` (the GitHub forms), `.github/CODE_OF_CONDUCT.md` `.github/CONTRIBUTING.md` `.github/SECURITY.md` (the community) and `.github/workflows/**` (the GitHub flows) |
| arnes | `LICENSE` `NOTICE` | goes in (core): the license and the ownership and attribution notices |
| arnes | `artifacts/` _(del repo del equipo; no está en esta copia)_ `onboarding/` _(del repo del equipo; no está en esta copia)_ | out: the team's pages, talks and onboarding |
| agent-skills | `agents/` | goes in: in the core `agents/*.md` (a stack's reviewers live in its pack, which arrives with the team layer) |
| agent-skills | `skills/` | goes in: in the core `skills/tycon-*/` (tycon-create-epics among them), `skills/check-story-drift/` and `skills/tycon-create-story/` (a stack's ones live in its pack, which arrives with the team layer). Out: `skills/bizuit-sdd/` _(del repo del equipo; no está en esta copia)_ (deprecated, not published), `skills/core/signalr-realtime/` _(del repo del equipo; no está en esta copia)_ (it describes a client's product; it would only be useful rewritten) and `skills/tycon-pipeline/HISTORIA.md` _(del repo del equipo; no está en esta copia)_ (the skill's history, with the team's cases) |
| agent-skills | `packs/` | goes in: in the core `packs/README.md` (the folder without packs: a team's ones arrive with its layer). Out: `packs/*/**` (each pack) |
| agent-skills | `.tycon/` | out: the team's configuration for this repo |

(The italic note «_(del repo del equipo; no está en esta copia)_» means «from the team repo; not in this copy»: the `not-in-copy` transformation writes it in Spanish.)

«Repo» is the source: the two are parts of one same repo, split by path (§«A single internal
repo»). That is why agent-skills no longer brings a `.gitignore` or a `README.md` of its own —the repo's is the one in the
harness's row—, and of `.tycon/` it gets one file: `post-commit-ignore`. The commit controls (`.githooks/pre-commit` and
`.githooks/pre-commit-checks`) belong to the harness.

`skills/tycon-create-story` and `skills/tycon-create-epics` go out: they are BMAD's (MIT), modified by the team, and travel with their original `LICENSE`
and a `NOTICE.md` of what changed (the mirror's license is Apache-2.0). The copy publishes `tycon-create-story`
renamed (§«What is renamed or pruned in the copy»). Bizuit's SDD skill is deprecated and is not
published (its two suites go with it). The
third-party skills are not listed: agent-skills does not version them (§«The third-party skills»).

## Fixed exclusions

They live in the code (`EXCLUIDOS_SIEMPRE`, always excluded), per repo and with their reason, and **they never go out, whatever «in» covers**: a
`**` or a `scripts/**` is not an error, they are filtered and counted (`excluidosFijos`). Two rules protect them:

- An «in» entry that **names** a fixed exclusion (the team profile, `tasks/x/**`) is an error of the list.
- A fixed exclusion that falls under an «in» glob in use **has to match some file** of the commit. If not,
  it exits 2 with «exclusión fija sin archivo: … — ¿se renombró?» (fixed exclusion without a file: … — was it renamed?): that way a rename does not publish
  silently what used to stay out. The «class» ones (what is private to publishing in agent-skills, which today has
  none; the renames map, which the retirement deletes; and the old-name ones) do not ask for a file. The same holds for each «out» of the list and each «out» of the private list (still written afuera there) that falls under an «in» glob:
  without a file, «afuera sin archivo: … — ¿se renombró?».
- A glob with `**` stuck to a name (`scripts/**.json`) is a 2: the detector reads it as «anything, crossing
  folders» and the count of which exclusion falls under which «in» does not, so they would say different things. It is written
  `scripts/**/*.json`. Absolute paths and `..` segments are not accepted either.

| Repo | Never goes out | Why |
|---|---|---|
| arnes | `.engram/` `.dashboard/` `.advisors/` `inbox/` _(del repo del equipo; no está en esta copia)_ `tasks/` `specs/` `qa/` `_bmad/` | the team's memory, series, evidence, findings and plans |
| arnes | `guides/maintaining/incident-log.md` `guides/guide-update-proposals.md` _(del repo del equipo; no está en esta copia)_ `guides/decisions/telemetria-produccion-inventario-*.md` | named cases, internal proposals, production inventory |
| arnes | `scripts/metrics/censo-*.json` `scripts/ci/product-parity.json` `scripts/ci/pipeline-debt.json` `scripts/metrics/corridas-buzon.json` _(del repo del equipo; no está en esta copia)_ | censuses, products and debt per client repo, the mailbox key |
| arnes | `team-profile.json` _(del repo del equipo; no está en esta copia)_ `perfil-equipo.json` _(del repo del equipo; no está en esta copia)_ («class»: the clone has one of the two, or both in the transition) | the team profile, with today's name and the earlier one, which still counts |
| arnes | `pipelines/**` | the team's pipelines (the nightlies, the pull request one and their shared pieces) |
| arnes | `scripts/nightly/dependencies/repos.json` _(del repo del equipo; no está en esta copia)_ («class») | the list of the team's repos the dependencies nightly reviews |
| arnes | `commands/tycon-vigilante.md` _(del repo del equipo; no está en esta copia)_ `scripts/controls-bench/ultimo-*.json` | internal operation and the team's results |
| arnes | `**/denylist*.json` `**/replacements*.json` | what is private to publishing: the deny list and the replacements table |
| arnes | `scripts/lib/renames.json` _(del repo del equipo; no está en esta copia)_ («class»: the retirement deletes it) | the map of renames to English: the old names do not travel |
| agent-skills | `skills/projects/` _(del repo del equipo; no está en esta copia)_ `skills/infrastructure/` _(del repo del equipo; no está en esta copia)_ | skills of clients' projects and of the company's infrastructure |
| agent-skills | `**/denylist*.json` `**/replacements*.json` («class»: agent-skills has none today) | what is private to publishing, in case it ever shows up |
| both | the private publishing files with their old name («class») | the exporter builds them in each run from the renames map, so this table does not list them: naming them would be writing the old paths in a guide that travels |

## Named transformations

What describes something that does not travel is adapted by deterministic, named transformations, and each adjustment stays in the
run's listing (the names are the exporter's, as it prints them):

| Transformation | What it does |
|---|---|
| `revisores-de-paquete` | A pack reviewer goes out whole or does not go out. In the core no surface of a reviewer that a `packs/*/pack.json` of the commit declares goes (its `.md`, its Codex translations, its bench case). In the `core,bizuit` union it goes out whole; in `bizuit` only the `.md` goes and the rest stays in `pendientes` (pending) with `hasta: "core,bizuit"` (until). |
| `manifiesto-codex` · `linea-base-banco` · `catalogo-de-reglas` | The files that mix reviewers lose the entry, the `<revisor>::*` entries or the section of the ones that do not go out, with the order and format of the rest. |
| `suites-json` · `suites-y-casos-fuera` | The `scripts/tests/suites.json` entry of every suite whose file does not go out goes with it. The ones that go out as a file but would not work outside are declared in `suitesOutside` / `casesOutside` (with a reason) and go out together, suite and entry. |
| `suite-parts-json` | The `scripts/tests/suite-parts.json` entry (the log of split suites) of every suite that does not travel goes with it; the rest of the file stays the same. Without this, inside the copy the suite appeared «split» without being there and two suites gave red (measured). |
| `vaciar` | A key declared in `empty` is left empty and the rest of the file the same; a dotted path (`reducer.expected_machines`) reaches a nested key, and one that does not exist exits 2 (today: the designated machine of the reviewers' exam and the dashboard's expected machines). |
| `sinteticos` | The copy's file is the synthetic one declared in `synthetic` (among others: `scripts/ci/pipeline-debt.json`, which `pipeline-debt.test.js` needs; `scripts/nightly/dashboard/declared.json`, with an example declaration without a review date, which the dashboard shows as «no medido» (not measured); and `scripts/ci/product-parity.json`, which says `sin_productos` (without products) on purpose: the two parity controls exit 0 saying they compared nothing, and without that mark they keep exiting 2). |
| `public-texts` | In a code file, the **exact** text declared in `publicTexts` (it can take several lines) moves to its public version, the declared number of times; if it does not appear that many times, it exits 2. It is for the messages that in the team repo diagnose a team integration (the runs mailbox key, the dependencies nightly script, the list of product repos; not the pre-commit's map block: a suite that travels tests it and, without the generator, it only warns) and in the copy would send you to a piece that does not travel. The internal blocks are no use here: they only exist in the `.md` files. |
| `gitignore-publico` | The `!…` lines that re-include something from a fixed exclusion are removed: inside they make the evidence and the meter's series travel; outside they would only leave unignored what the machine of whoever installed writes. With `--single-repo`, also, the copy's `.gitignore` gains at the end a `/<carpeta>/` (folder) line for each first-level folder of the source repo in which the copy brings no file: in the repo born from the copy, what the maintainer's tools leave there does not get in with a `git add`. The already-built copy is looked at, not a separate list: a folder from which a part goes out, or that the copy only receives through a paper, does not go in. The name of those folders goes into a file that is published: the detector and the stuck-names control look at it, and one that cannot go out stops the copy. A folder that differs only in case from one the copy brings (on a disk that does not tell case apart, ignoring one ignores the other) and one with a line break in its name also stop it. |
| `nombres-viejos` | The replacement of each old path of a file or folder already moved in the renames map does not go out: the copy is born with the new names, and `legacy-names.*`, which does travel, is a pass-through without the map. An entry not yet moved (its new one is not in the tree) does not count: its file is the real one and goes out. |
| `traducciones-codex` | The `.toml` files of `adapters/codex/agents*/` are not replaced: they are **regenerated** with the copy's `build/generate.js` from the already-replaced `.md` files, and `--check` has to give 0. |
| `skill-rename` | A skill in `skillRenames` goes out with another name: its folder, its `name:` and the identifier in the text files that go out, with its closed list of exceptions. |
| `public-third-party` | The copy's third-party manifest keeps only the ones the harness uses or that bring `publish: true`, with an MIT or Apache-2.0 license. |
| `internal-blocks` | The text of the internal blocks of the `.md` files goes out and that of the public-only ones becomes visible. |
| `not-in-copy` | In a `.md` that goes out, a path between backticks that exists in the team repo and not in the copy stays as is and carries a short mark next to it: «_(del repo del equipo; no está en esta copia)_» (§«The paths that do not travel»). |
| `public-name` | `{{public-org}}` and `{{public-repo}}` of a paper, with the values of `public-repos.json`. |
| `merged-gitignore` | With `--single-repo`: the two `.gitignore` files in one. With a single physical source it does nothing: the repo already brings one. |
| `split-hooks` | Without `--single-repo`, from a commit of the single repo that brings the pre-commit split in two: each part goes back to its source's repo. With the single control (`.githooks/pre-commit-checks`) there is nothing to split. |
| `generated` | A file declared in `generated` does not come from any source: the exporter builds it. Today it is `version.json`, and only with `--stamp-version` (§«The single repo»). |

The JSON files are edited in place, without re-serializing them: the arrays on one line and the indentation stay as they were.

## The replacements

`replacements.json` (private) has one pair per real one: its category (the one in `denylist.json`), its **forms** —each spelling with
its own anonymous one and the same case, `AcmeCorp`→`ClienteA`, `ACME`→`CLIENTEA`, `acmecorp`→`clientea`, so that an identifier,
a key or a variable keep working— and, optionally, `anonimoProsa` («Cliente A», the anonymous name in prose), which is applied only in `.md` files to the form
whose text is the real one. An anonymous name with a space broke code (measured: 3 `.js` and two suites). The pairs are applied one
at a time and in order; `palabra` (word) uses the same boundary as the detector, and `mayusculas` (uppercase) means the same as there: without
`mayusculas: true` the real one does not distinguish case, so after the exact forms what remains with ANOTHER case
(`GLOBEX` when only `Globex` was declared) takes the anonymous name of its form with the case of what was found (`CLIENTEB`).
**Another case, inside an identifier**: a real one with `palabra` and `mayusculas`
—a short name that in lowercase is a common word— is also replaced in ANOTHER case when it is inside an
identifier: stuck to `-`, `_`, `/`, `\`, `@` or `.` on some side (the backslash, because of a Windows
path; the at sign, because of the local part of an email), after an `=`, or alone between two equal quotes
(`repos/backend-acme` → `repos/backend-beta`, `'acme'` → `'beta'`), with the anonymous name in the case of what was found; and
written entirely in uppercase as a word, too. In prose the common word stays as it is. A client of several
parts (`AcmeCorp`) is also replaced separated (`acme-corp`, «Acme Corp»). What is stuck to letters in another case is
reached by no general rule —in lowercase the loose word is common—: it is declared as a form. The detector looks at
exactly the same variants, with the same functions (`regexOtraCaja`, `regexMayusculas`, `regexPartes` of
`detector.js`): what it sees is what the table did not reach. Measured: without this, the real copy came out with the
detector at zero and some 590 mentions of clients inside identifiers.

The `--json` names each pair by its number in the table (`par-1`…), never by the real one: standard output is not a private
channel. If the table is invalid (two real ones with the same anonymous name —also counting what the table PRODUCES: the case of
what was found, the variants above and the chained replacement, when a later pair rewrites the anonymous name of an
earlier one—,
a brand —TYCON or Bizuit— as a loose word, an anonymous name that adds spaces or signs outside `.md`, an invented
category, a form without an anonymous name), it exits 2 before writing anything. An anonymous name can carry a space, a quote or a
parenthesis only if its form has them in the same order: `org: 'x'` → `org: 'y'` keeps the
form and breaks nothing; `AcmeCorp` → `Cliente A` adds a space where there was none and is still rejected. Text or binary is
decided with the detector's rule (a null byte in the first 8000), never by extension: a binary is copied as is
and the detector decides.

### The real table

It was built with the terms of `denylist.json` and of the internal audits,
the human authors of both repos' history (name, local part of the email, short form), the names the
suites already treat as personal (C-11 of `dashboard.test.sh`) and the users of each line where the detector flagged a
person. Everything that went into the table also went into `denylist.json`, so the detector keeps seeing it if a new
form escapes. The order matters, because the pairs are applied one at a time: first the organization and the servers;
then emails, full names, users and machines; only then the loose names; and in each family of a
client, the compound before the short (`AcmeBackend` before `Acme`, `ACME Portal` before `ACME`).

| What | How it ends up | Why so |
|---|---|---|
| Clients | an invented name, a single word, with the same case in each form (`Acme`, `ACME`, `acme`) | an identifier is still an identifier (`AcmeBackend`). The words the repo already uses (`delta`, `radio`…) were not chosen |
| People | `DevA`/`deva`, `Dev A`; in prose, «el dev» and «otro dev» (the dev, another dev); emails to `…@example.com`; users to `usuarioa`, `usuario-c` | the guides already say «el dev»; the example domains (RFC 2606) are nobody's emails |
| Machines | `Devas-Mac`, `equipo-deva` | they keep the shape of a host name |
| A form that derives from another | the same case in both (`ACME Portal` → `BETA Portal`, like `ACME` → `BETA`) | a test builds the link from the project's name and compares it with one written by hand: if the two forms are anonymized differently, the link does not match |
| The Azure DevOps organization | `org-del-equipo`, **by form**: `dev.azure.com/…` and its subdomains, `….visualstudio.com`, the SSH remotes, the `…@` user, `Build Service (…)` and the `org: '…'` key; the collection's GUID to a fake GUID | it is replaced where it appears as an organization (a URL, a remote, a user), never as a loose word |
| Internal servers | a host of a reserved domain (`.example`) | the servers are internal; the product's public website goes out as is. With a reserved domain the table of routes of the BZURL rule (bizuit pack) still reads the same |
| A client whose name, in lowercase, is inside a common word | it distinguishes case in the detector | in lowercase it fired inside that word; the table covers the lowercase form |
| `database.windows.net`, `azurewebsites.net` | they are no longer terms: they are patterns that find the **whole host** | the suffix is public infrastructure; what names someone is the host, and that way an exception can tell a fake host from a real one |
| The clients | each `cliente` (client) term of the deny list with its pair; if one is missing, the exporter exits 2 naming it by its position | the list of clients is a single one: the `cliente` terms of `denylist.json`, which are also the names that are struck out before sending to a model. A second list, in another guide, got out of step: measured, seven of its names were neither in the deny list nor in the table |
| A client's abbreviations and projects | with their own pair, like the client: the prefix of tables and forms, the name of a project | they appear as a prefix (`X_Tabla`) or alone, and no general rule derives them from the client's name |

The table is private: in what is published no correspondence between an invented one and its real one remains.


### The detector's exceptions (`permitidos`)

Each exception names the **exact value** it allows, with its reason — never a whole file: a secret or a new real
name in that same file still fires. They are of three kinds, the only ones admitted:

1. **Invented values**: the ones the tests use —seeded on purpose to test that something is detected or
   masked (the fake connection string of the dashboard suites, jwt.io's example JWT, the example key
   from AWS's documentation, the emails of the fake domain `cliente-secreto`…), fake file names or commit
   authors— and the example ones in the documentation (an example server or user).
2. **Code or documentation that names a key without having any**: the assignment that reads the key from the
   configuration or asks for it from the keyboard, two constants of the token count, the placeholder that indicates the length of a
   key in the SDK's documentation.
3. **What the table already anonymized and the generic pattern still recognizes by its shape**: a `/Users/usuarioa/` path, the
   user@host of a git URL of `org-del-equipo`. A client's server does not go here: in what is published goes a whole
   invented host (kind 1), never the real one with a part changed.

A value that encodes a name where the detector cannot see it is not allowed: it is fixed in the internal repo. For example,
a fake JWT that carries a name in base64 changes to carry `{"sub":"dev"}`.

Apart from the exceptions, two emails that are not a person's pass in any file (`emailsPermitidos`):
`arnes@tycon.com.ar`, the author of each copy's single commit, and `azure-pipelines@dev.azure.com`, the public
service identity with which Azure Pipelines signs the nightly commits.

## The controls

They all run and only then is it decided; any finding is a 1 and the copy is discarded:

- **Stuck names**: the word boundary lets `<Término>Project` (term) through, and since the detector uses the same boundary, a stuck
  name would pass both. The terms with `palabra: true` are searched as the prefix of an identifier (all of them) and in
  any position (the ones that do not distinguish case), in the content **and in the paths**. For the ones that distinguish case,
  a prefix is what follows with an uppercase letter or a digit (`<Término>Project`, `<TÉRMINO>2`): with a lowercase letter it is another word
  —a short name does not flag the word that starts the same—. A term with an accent is also searched without it, but only at
  the boundary of a CamelCase (`AlmacenService` from `Almacén`): in any position it would be every word that
  starts with it. It is solved with a form that names the whole identifier or with an «out». A stuck name that **has to
  stay** (the functional name of a site that carries a repo's name stuck to it) is declared in
  `permitidos` with its file and the whole identifier: the control —and the names brake, which uses the same one— respects it;
  with the exception of another file, or with another identifier in the same one, it keeps stopping. In a path there is no exception.
- **The harness's list of clients**: they are the `cliente` (client) terms of the deny list.
  Each term needs its pair in the table: if it is missing, 2 before writing
  anything, naming it by its position and its category.
- **It compiles**: `node --check` of each `.js`, `bash -O extglob -n` of each `.sh` (a script that turns extglob on is
  legitimate), `py_compile` of each `.py` (with the cache outside). A «module» `package.json` above `--output` changes
  nothing: the copy is built with a `package.json` without «type» at its root, outside both repos, which cuts the upward
  search and lets node decide by the content, as in the internal one; it goes away before the commit.
- **Dangling commands**: every `node <ruta>.js` or `bash <ruta>.sh` (path) of a `.md` of `commands/` or of `skills/` —also
  with options in the middle, `node --test <ruta>.js` or `bash -x <ruta>.sh`— has to resolve to a file of the copy. The placeholders with a single meaning are resolved (`<skill>` is the `.md`'s skill,
  `<arnés>` the harness, `<repo>` in a harness command is the harness); a variable or another placeholder are not judged.
- **Old names**: no file that goes out can name the **complete** old path of a file or a
  folder of the renames map (except `guides/maintaining/english-names.md`, which explains the convention): outside that file does not
  exist. It is solved by naming the new one.
- **The detector**, once per repo with `--base` at its root (the `permitidos` hold just as over the internal one):
  all at zero, no file excluded and the exact count; then, over the copy's **paths** (a name in a
  path does not hide) and over the commit's **metadata** — those two lists also have to have been looked at (an
  `excluir` (exclude) that covers them is a 2, not a «clean»).

Before writing anything to disk, besides: a tree path with a segment `..`, `.`, empty or `.git`, or that starts with
quotes, is a 2 (a tree built by hand could write outside the copy or overwrite its `.git`); and two paths —or two
folders— that differ only in case or in the form of their accents (NFC/NFD) too: on macOS's disk they overwrite each other.

## The commit: by plumbing, reproducible

Each repo of the copy is a `git init -b main` with **one** commit built by plumbing (`hash-object --no-filters`,
`update-index --index-info` with each file's mode, `write-tree`, `commit-tree`, `update-ref`), author and committer
`TYCON <arnes@tycon.com.ar>`, with the most recent date of the source commits (`+0000`), without a reflog (git would sign it with
the name and host of whoever runs it) and with the working tree verified against the commit with `git status` (the
`update-index -q --refresh` is no use as a control: with `-q` it exits 0 even if there are differences). Every `git` runs without the
machine's configuration or the inherited `GIT_*` variables. Same source commits → same tree, same commit, same
`--json` and same listing, regardless of the machine, the time zone, the language, the umask or the git configuration.

**Why not `git archive` or `git commit`**: measured, each shortcut depended on the machine. `git archive` applies the
local attributes of each clone (`export-ignore`, `export-subst`, `autocrlf`) and, in a pipe, swallows the error. `git
commit` runs hooks, signs, respects the global ignores and uses the identity and time zone of whoever runs it. `git init` without
`-b` gives `master` or `main` depending on the machine.

## How to read the replacements listing

`<salida>.reemplazos.md` starts with the PRIVADO (private) mark, the package and the source commits (without a date: two equal runs give
the same listing), and the number of each pair (`par-1: <real>`…), which is how the `--json` names them. Then come: per
file, in path order, which pairs were applied and how many times, in the order of
the table; the copy's adjustments (each transformation, with the file); and the pairs that were not used, which are only
informative. It serves to review by eye the files with the most replacements, which is where an anonymous name can break the meaning.

## What was left out and why

Besides the fixed exclusions and the first-level «out» entries (the two tables above), what would not
work outside goes out **without** the copy. The suite and its `suites.json` entry go together (`suitesOutside`), and a bench cases file
takes its baseline entries with it (`casesOutside`). They came out of measuring: they are the ones that give a different verdict
in the copy than in the internal one. That is fixed in the table, in an exclusion or in the derivation, never
in the test. Each one that could be made portable is left for a separate story.

| Why it does not travel | What |
|---|---|
| Its code or its data stay out | `open-pr-per-finding`, `nightly-publishes-report`, `suites-report`, `pr-verdict`, `nightly-dashboard` |
| It uses what is private to publishing | `export-real.test.sh`, deleted on 2026-10-13 (see «The real test») |
| It waits for another story (`pendientes` of the `--json`) | bizuit's, its Codex translations, its bench cases and its catalog sections |

Two tests declare the key of their integration instead of relying on the team profile turning it on:
`engram-rescue.test.js` (memory) and two hook cases of the controls bench (time-tracking tool). They were fixed
instead of being left out: the cases file could not be removed without taking with it the only cases
of two hooks, and the copy stopped passing its parity control.

No core document was left out for being an inventory or state of a client's production besides the ones already
excluded (a risk inventory of a client's production and the telemetry inventories). The 15 files with the most
replacements of the listing were reviewed:

| Replacements | File | Decision |
|---|---|---|
| 343 | `arnes/scripts/controls-bench/cases/hooks/40-prod-access-guard.json` | published: the production brake's cases; the servers stay anonymized |
| 134 | `arnes/scripts/tests/smoke.test.sh` | published: the smoke test uses the team's products as test data |
| 123 | `agent-skills/skills/tycon-pipeline/scripts/tests/unit.test.js` | published: the pipeline's unit suite; the clients were test data |
| 89 | `arnes/guides/harness-pieces.md` | published: each card says its rule and its why; the case lives in the team's incident log |
| 70 | `arnes/scripts/controls-bench/cases/hooks/39-consulta-fallida-notice.json` | published: failed queries against Azure DevOps, with the organization and the projects anonymized |
| 65 | `arnes/scripts/tests/dashboard-runs.test.sh` | published: fake runs from several machines |
| 63 | `arnes/scripts/tests/download-runs.test.sh` | published: the mailbox's machines, anonymized |
| 56 | `arnes/scripts/tests/engram-autoheal.test.js` | published: fake memory projects |
| 55 | `arnes/guides/advisor-rules-catalog.md` | published: the catalog; each rule keeps its why, without the case |
| 44 | `arnes/guides/ci-gate.md` | published: the CI gate, with the organization and the collection's GUID anonymized |
| 43 | `agent-skills/skills/tycon-pipeline/scripts/pipeline.js` | published: the names were in case comments |
| 40 | `arnes/guides/integrations/engram-workflow.md` | published: the per-client memory project names stay anonymized |
| 40 | `arnes/scripts/controls-bench/cases/advisors/tycon-feature-wiring-checker.json` | published: a case of the wiring reviewer with an example client's code |
| 39 | `arnes/story-format.md` | published: examples of the story format |
| 38 | `arnes/guides/decisions/controles-apagables-por-config-2026-08-25.md` | published: the design of the controls that can be turned off; it does not inventory production |

## The papers

The copy carries at its root what a public repo needs, and the internal repos do not carry it (their
tree brings what never goes out: a `LICENSE` at its root would say that everything is Apache-2.0):

- `LICENSE` (Apache License 2.0, the ASF's canonical text byte for byte) and `NOTICE` (owner, trademarks and a line
  `* <ruta>` (path) for each derived work that goes out, with its origin, its license, its copyright and the MIT notice).
- `README.md` (English) and `README.es.md` (Spanish): the front page, at the root since 2026-10-14. The guides index
  each session loads moved to `INDEX.md`.
- `.github/CONTRIBUTING.md`, `.github/CODE_OF_CONDUCT.md` and `.github/SECURITY.md`.
- `.github/workflows/ci.yml`: the public repo's CI (see «The public CI»).
- `scripts/setup/public-remotes.json`: the list of public remotes, `{ "remotes": ["https://github.com/<organización>/<repo>"] }` (organization),
  with the name already set. With it the installation program recognizes a clone of the public repo and knows
  from which repo it downloads the published version (`install --version`, the move, the front page without git).
- `scripts/setup/get-harness.sh` and `scripts/setup/get-harness.ps1`: the front page's entry
  scripts (the `install:script` block), with the public repo's address already set.

They live in their place in the public repo, with the name already set, and the allowlist takes each one with a core «in»
(the ones in `scripts/setup/`, with the `scripts/**` one). The two names brakes look at them like any file that
goes out. The synthetics mechanism remains for what the exporter adds only to the copy from another file
(`--explain --json` lists each one in `synthetic`, with target, origin, packages and reason).

## The single repo

`--single-repo` builds ONE repo with ONE commit: each file of the harness and of agent-skills goes to its same path from the root
(agent-skills contributes `agents/`, `skills/` and `packs/`). A path that arrives from both sources exits 2, except
`.gitignore` (`merged-gitignore`: the harness's lines and then the missing ones of agent-skills). No file changes without its adjustment: each one is the blob
of its source, a paper or it appears in `ajustes` (adjustments). The `--json` adds `renamed`. Without `--single-repo`, the copy goes out as before,
one repo per source. When the internal side is already a single repo, that path arrives from a single source and there is nothing to
join (§«A single internal repo»).

**The numbered version**. The repo that is published carries at its root `version.json`, which the installation
program reads:

```json
{
  "version": "2026.10.03.1",
  "source": {
    "harness": "<sha del arnés>",
    "agent_skills": "<sha de agent-skills>"
  }
}
```

`version` is `YYYY.MM.DD.N` and `source` is a map from source to commit. It does not carry the run's date or the channel: the
same inputs give the same bytes. **One** function builds them, `versionFileBytes()` of `export.js` (two spaces of
indentation, that key order, a final line break), which the two that write the file use:

- **The sync** (`mirror.js`), which is the one that numbers: the number depends on what the public repo has, and the
  exporter runs before reading it (§«Publishing», «The version»).
- **The exporter**, for a loose copy —the clean machine, a test—: `--stamp-version <YYYY.MM.DD.N>` stamps the
  number it is given. Only with `--single-repo` (the two-repo copy has no root: it exits 2), and with a number without the
  shape it exits 2. **Without the option the copy does not change**: not a byte, not the commit.

The file does not come from any source, so the allowlist declares it separately, in `generated` (`{ target, reason }`).
`--explain --json` lists that key. A generated one without a reason, repeated or that the exporter does not know how to build is a 2; and if a
source or a synthetic **already brings that target** —in any case— too, in every export: in the sync
the file is added on top of the copy, and it would overwrite the source's without warning. The export's `--json` says in
`generated` which ones the copy brings (without the option, none).

## The union of packages

`--package core,bizuit` is the core's copy plus the stack pack's, with its reviewers whole (their `.md`, their
Codex translations, their bench cases, their entries in the baseline and in the manifest, their catalog sections),
without pending items and without anything from `clients`. The order of the list does not change the commit; a list without `core`, with `clients` or
with an unknown package exits 2. Outside the pack comes off: a repo that does not declare `packs:` activates the ones
`packs.default` says (in this order: `TYCON_PACKS_DEFAULT`, the team profile —which says `all`— and the machine's
file; with nobody, none). In this key the team profile wins over the machine's file.

## Internal blocks and links

In the `.md` files, the text between the markers `tycon:internal-start` and `tycon:internal-end` (HTML comments, each one alone
on its line, outside a code block and a table) does not go out; that of a `tycon:public-only` comment goes out visible
(in the internal one it is a comment and is not seen). That way the `README.md` and the `INSTALL.md` are still the team's and in the
copy they say nothing false. A marker without a pair, nested, inside a fence or a table, or outside a `.md` exits 2.
A marker **almost** well written also exits 2: one space too many or too few, another case, an underscore,
inside a quote or a list item, or with text on the same line. If it were neither a marker nor an error, with the same
typo in the opening and the closing the whole block would go out in the copy with everything green.
The comment's content, only its letters, is compared against each marker's: it stops even with two letters of
difference (`intenral`, `interal`, the first word misspelled or missing), and also the comment split across
lines (the `<!--` alone and the rest below). An ordinary comment that names «internal» or «public» (`internal endpoints:
…`, `public only for beta`) does not stop: it brings extra text. A comment that brings the harness's word followed by something
resembling «internal» or «public», anywhere on its line (also with a label in front: `BEGIN`,
`marker:`), does stop: that pair is reserved for the markers. It is a false alarm accepted knowingly
(a comment that says «see tycon internal docs» stops; it is rewritten with other words): it fails on the safe side, it never lets anything out.
Two deformations stacked at the same time (a label and also the marker split across several lines) still escape:
it is a known limit. A comment that
is left open goes on until its close (up to five lines), and a line that is only the body of a marker with the
harness's word stops even if it is not in a comment: that way neither a split marker nor one whose comment was
closed earlier escapes. Naming it in a sentence does not stop. The building looks at every text file, not only the ones that bring the marker
well written.

Four controls look at the already-built copy: `links` (a relative Markdown link, outside code blocks, that points
to something that is not there), `readmePaths` (a path between backticks of the `README.md` or of the `INSTALL.md` that starts with
a first-level entry and is not there), `pathsNotInCopy` (a path of the team repo that was left without its mark: see below)
and `attributions` (the `NOTICE` against the derived works that go out). Each one is a finding (exit 1) with file and line.

### The paths that do not travel

The guides name files of the team repo the copy does not bring: a plan in `tasks/`, a measurement, the team
profile, the private list of names. Outside that path leads nowhere, and without a notice it looks like a missing file. The
`not-in-copy` transformation puts next to it, in the copy, a short mark that says where it is from; the path stays as is and
the repo's guide does not change. The mark lives in a single place (`NOT_IN_COPY_MARK` of `scripts/publishing/public-copy.js`).

- **What is marked**: in a `.md` that goes out, a path between backticks, in prose, that exists in the team repo
  (file or folder) and not in the copy. The first piece of the inline code is looked at, without `#…` or `:N`; the path can
  be written from the root, relative to the file's own folder, or with the installed harness's prefix
  (`~/.claude/tycon-harness/…`). The inline code is read as CommonMark: per paragraph, and a run of
  backticks without its pair of the same length is text.
- **What is not**: a path that is in the copy (from the root, or from the file's own folder); what does not exist in the
  repo (an example); what is inside a code fence (it would break a command that is copied); an anchor to the incident
  log; the `README.md` and the `INSTALL.md` (`readmePaths` governs them); and the **conventions of the reader's repo**.
- **The conventions of the reader's repo** are declared in `allowlist.json → readerConventions`, each one with its reason:
  they are paths the harness creates or reads in the repo of whoever uses it (`.tycon/`, `.advisors/`, `.engram/`, `.dashboard/`,
  `_bmad/`, `qa/`, `tasks/todo.md`, …). With `/` at the end, the whole folder; without it, only that path: `specs` and `tasks`
  are the loose folder, and a concrete team story under `specs/` is marked.
- **The order**: after `internal-blocks` and after translating the old paths to their new name, and before the replacements
  and regenerating the Codex translations (that way `generate.js --check` gives the same in the copy). Only with the core.
- **The control** `pathsNotInCopy` counts on its own —it does not call the mark's function— the paths that would have to
  carry it and do not: if one remains, exit 1 with file and line. It shares with the mark only the inline code reader, and
  a test compares them over the same corpus: what the mark marks is exactly what the control would see unmarked.
  A `.md` that is not valid UTF-8 is not rewritten: it exits 2.

### The internal history

What is published explains each rule and its why; it does not tell the team's history. A story's number, a
batch's code, who decided something and when, the case that motivated the rule with its link to the incident log, a working
branch, a commit, a run or a pull request number lead nowhere from outside, and they say with whom and on what
the team works. The concrete case —which product, which story, what happened— lives in the incident log, which is not
published; the guide keeps the rule, written so that it is understood without it.

Two controls look after it, and both travel:

- **In the prose**, `scripts/publishing/internal-history.js` looks at what each commit **adds**: it runs in the pre-commit
  and on the diff of each change request. «Prose» is the `.md` files of `guides/`, of the root, `getting-started/`,
  `.github/`, `claude-md-blocks/`, `skills/`, `commands/`, `agents/` and `packs/`, by the path with which they go out; the
  whole file is looked at, also the code fences.
- **In everything published**, also the code and the tests, `scripts/tests/internal-history.test.js` does not let a
  pull request number through.

The forms the prose control looks for (the name of each one is the one that appears in its message):

| Form | What it sees | What is written instead |
|---|---|---|
| `product-story` | a story with its number, attributed to a product, a repo or a client of the team | what happened, without the number or whose it was |
| `story-number`, `story-bare` | the number of a story or an epic of the harness itself, with the word or without it | nothing: the rule explains itself; a generic example goes as `story <N.M>` |
| `batch-code` | the code of a work batch | nothing |
| `owner-decision` | who decided something, in parentheses or with its date | the reason for the decision |
| `case-label` | the label with which a guide presented the case that triggered a rule | «Por qué:» (why) and the reason |
| `incident-log` | a link or an anchor to the incident log | the log named, without a link, or nothing |
| `team-path` | a path, between backticks, to a team file that is not published | what that file said, or a placeholder (`specs/<story>.md`) |
| `pr-number`, `azure-run`, `private-commit`, `work-branch`, `debt-id` | a pull request or run number, a commit, a working branch, a debt's identifier | what was measured or what changed, without the number |

How it counts: per file, per form and per what identifies it (the story's number, the case's anchor, the
batch's code), what comes after against what came before. It searches per paragraph: a form split by the line break is seen the same.
Touching up a paragraph that already brought a form, renaming a guide or moving it leaving a stub does not stop; what arrives from
a file that was not prose or was not published does; in a merge what any of the branches brought is not new; and a
file that starts being published is looked at whole. If the commit touches what decides what is published —the allowlist, the
table, a package's manifest, the exporter— all the prose files are looked at, not only the touched ones. In the team
repo «is published» is said by the exporter and the text is read as it goes out (without the internal blocks; a paper, with the
path of its target; and also what a package leaves pending for the copy that joins the packages); in the public
repo, everything versioned.

What already belongs to the public repo is not internal history: a pull request or a commit of that repo lead somewhere from
outside, and the subject with which GitHub merges («Merge pull request #N from …») has the shape of a pull request number from
number 100 on. Three forms tell them apart by asking the public repo, once and only if there is something to tell apart
(`git ls-remote`, without GitHub's API): `pr-number` and the loose `#N` of `azure-run` pass if N is a pull request of the
public repo; `private-commit`, if the commit is the public repo's (this clone has it and it is reached from a tip of the
public repo). What belongs to Azure is still internal: «PR N» without the number sign, «PR !N», «corrida N» (run N), «build N». The public repo is
`origin` when it is GitHub's, or the one passed with `--public-remote`. If it does not answer, nothing is its own: those forms stop
as always, and the message says why.

How it fails. It exits 0 if there is nothing, 1 with findings and 2 if it could not look; the message says the file, the line and the
form, never the text found. What it does with that is decided by the mode, written in `scripts/publishing/internal-history.json`
(one for the control and one per form: the lowest holds): `block` does not let the commit be created, with 1 and with 2; `warn` says the
same and exits 0. The variable `TYCON_INTERNAL_HISTORY` (`block`, `warn`, `0`) overrides the control's mode: a value that is not
understood stops, off it says so on every commit, and lowering it by variable is also said. **The control stops**: the prose
that is published measures zero, `node scripts/publishing/internal-history.js --all` gives the count and a test that travels
demands it. In the pre-commit, if the script is missing in a team clone the commit is not created: not being able to look is not green. An
error of the control itself is also «I could not look», never a 1 that looks like a finding. The last line of its normal
output is always the counts (`internal-history: findings=… cannot_look=… mode=…`); in the validation a finding or an
«I could not look» add to the failures, and a form left written as a warning is seen as a warning of the run with the
count; it also warns if that line is missing or if the control is off. The detail stays in the step's log.
Each commit that touched prose that is published leaves its decision, by code, in the brakes log
(`scripts/lib/guard-record.js`, brake `internal-history`): it stopped, warned, passed or was lowered with the variable.

How to get out of a finding: rewrite without the form; if it is a generic example, a placeholder; and if it is a **piece of data** —the
subject of a merge the release notes filter has to recognize, the example of the output a skill
has to produce— it is declared in `scripts/tests/fixtures/internal-history-allowed.json` with its file, its form, the
exact value and the reason. Never a whole file, and a declaration that stops appearing where it says is an error.

What this control does not look at: the scripts, the tests, the data and the YAML files (there the citation of the case in the header of a
piece is still the convention), and what the list of forms does not name. For another tool —the brake that looks at the
name of a branch or a message before publishing them— it exports `scan(text, zone)`, which does not touch the disk.

### The names of internal repos and projects

What is published does not name the internal repos or projects of the team and of the platform: from outside they lead nowhere, and
they say with whom and on what the team works. Each appearance falls into one of three classes:

- **(a) A repo or a project of the team** — it is rewritten **at the source**: «a team repo», «the plugins framework
  repo», «the platform's forms repo». The lesson stays. A piece of
  test data that needs a name uses a neutral one with the same property (the same name in two cases, a project with
  `%20`). The two unambiguous names —the framework's repo, stuck together, and the process modeler's repo— are also
  terms of the deny list, case-exact, with their pair in the table: the table stays as a net, not as a fix.
- **(b) The name of a public product of the platform** — it stays. It is the brand: the forms product, the dashboard,
  the extensions as a capability («working with … Extensions»), the process server through MCP (`bizuit-bpmn-mcp`, and the
  stories folder that carries its name in the test data) and the administrators role. That is why the other repos of
  the platform are not a term: they share the spelling with the product, and a term would force declaring as an exception each
  legitimate use of the brand. Named as a repo, they are rewritten all the same.
- **(c) A functional use** — it stays, declared. The name of the plugin host's site on each server carries stuck to it that
  of the framework's repo, and whoever reads the rule looks for it that way on their server: it has an exception in `permitidos` with its
  file and the whole identifier, which the stuck-names control respects (below). The recognizer of the step that uploads the package in the product pipelines no longer carries the
  name: it recognizes the step by its shape. The host's namespace (`….WebApi`) and the example site names of the forms
  product are platform code a plugin sees in its trace: they stay.

It also holds for the installation files (a comment of the installer, a hook's label). The rule is the
usual one: with the real table, the core goes out without any replacement. `export-real.test.sh` measured that until 2026-10-13
(see «The real test»); today the names brake keeps it, by not letting in a mention «covered by the pair».

### The examples with real code

An example does not carry names from a product's code. A product's components, hooks, services, screens, stories and files
do not name the client, but
they give away whoever has the code. All of them are invented, with four rules:

- **A neutral, even vocabulary.** Orders, articles, delivery notes, bags, labels, routes and branches of a generic
  «Acme». Inside a bench case, its reviewer and its test, the same real identifier has the same neutral one: a
  case that runs with a model is run again by hand on the day of the change.
- **Each real one, a different neutral one, that does not give it away.** It does not keep the real one's initial or length, beyond the
  prefix the code's convention asks for (`use…`, `I…`, `story-…`). The full rule of the invented one, with its
  test, is in «The invented names», below. Where the example
  put an identifier next to a client's invented name, the sentence stays general («a team
  product»).
- **The source is rewritten; the list stays as a net.** Each real identifier is a term of the deny list
  —case-exact, and it also holds stuck to another word— with its pair in the table. The names brake does not let one
  into a commit, and until 2026-10-13 `export-real.test.sh` looked for them in the copy with `scripts/publishing/code-identifiers.js`:
  each flattened name —without dashes, dots or underscores, and without case—, in the content and in the names of files
  and folders, so the same thing written with another spelling is also a red. It matches only between word boundaries
  (`abrirAlgoModal` yes, a longer word that contains it no), and an identifier that stuck together and in lowercase is an
  ordinary word declares it in its term's `noVe` (does not see). A name split across folders is another name. The searcher
  does not give green if it could not look —a list of another shape or a copy that cannot be read are a red line with their
  reason—, and its logic has its own test (`code-identifiers.test.js`), which runs on every change.
- **A default value is not a client's file.** The signed scope reviewer looks for the proposal and the plan
  by folder, not by a product's file name, and says which one it used.

With the same criterion:

- **The pipeline's toy stories** (`skills/tycon-pipeline/scripts/tests/fixtures/stories/`) are invented example
  stories, not trimmed stories of a product: they keep the shape
  their test measures —each line's prefix, the titles, the numbering, the tests table with the criteria each
  row cites— and that shape is fixed in `stories-shape.json`. Nothing regenerates them: they are edited in their file.
- **The long example of `story-format.md`**, and the same example in the .NET guide and in the commits one: it tells of an order
  and its dispatch, not a functionality of an own product.
- **The reviewers of a private pack.** The core does not name them, and their tests do not write the list by hand: two suites read it from
  the installed manifests and two others recognize, in the copy, the one that does not travel because its definition is missing. (The
  sibling plugins reviewer is still named in the tests that measure something about it: it is not a client's name.) A pack that chooses
  a reviewer by a product's path brings its equivalence cases and its snapshot in its own folder
  (`packs/<paquete>/equivalence-cases.js` and `equivalence-main.json`); the snapshot that travels does not bring them. The name of a
  client's e-commerce platform is one more term on the list.
- **The loose ones**: a brand as a search example, the real two-letter prefix in a toy package, a case with
  its commit, a cloud domain in an example URL (it goes `example.com`), the interchange standard of a product's
  industry (the rule stayed general: an SDK strict with the schema) and two example forms.

**What stays, on purpose.** A generic name that also exists as a file in some product (`ErrorBoundary`,
`access_token`, `playwright.config`) gives nobody away and is not a term: it would force declaring as an exception each
ordinary use. The cross-check against the file names of the product repos is repeated before publishing; what is added
to the list is what has two parts or more and belongs to a single product.

### The invented names

An invented name cannot resemble the real one it covers. Measured with the rule below: 80 pairs out of 217
(clients, people, machines and examples) brought an invented one that resembled it.

- **The rule.** An invented one does not keep from the real one the initial, the exact length or a word of four letters or more, and
  two real ones do not share an invented one. Each form of the pair and its prose form are measured.
  - *The initial* is compared without case or accents. The invented one's neutral prefix (`acme`, `globex`,
    `demo`, `sample`), loose or stuck, does not count, nor what both forms bring the same at the start by convention (`use…`,
    `I…`, `story-…`) or by structure (`Backend…`).
  - *The length*: that of the declared form and, for a client of several parts, also that of its name written stuck together or
    with a separator between the parts, which the exporter replaces all the same. A fixed-format identifier (a UUID)
    cannot change length: it is exempted.
  - *A word*: the same one, or five consecutive letters in common between a part of the real one and one of the invented one (a
    plural, another inflection, or a stretch inside a name written all stuck together). A **structural** word, which names the
    kind of thing and not the thing (`Repository`, `Service`, `Backend`, `Tests`, `Modal`, `Story`…), does not count.
  - *An intermediate form* —the real name of an application already written with its client's invented one— is measured without
    counting that invented one, which is not the real one's. When a client's invented one changes, its intermediate forms and its
    deny list terms carry a twin with the new name: otherwise, the application's real name
    would go out stuck to the new invented one.
- **The test.** A test of the team repo measures the whole table and brings the rule and its lists, each
  one with its reason. A pair that does not comply comes out named by its number and its category, never by its value. It does not travel in
  the copy (it reads the private table). It exits 2 —«no pude medir» (I could not measure)—, never a green, if the table is missing, if it cannot be read, if
  a pair brings a category the rule does not know, no form or an empty invented one, or if there is no pair to measure.
- **How the source is changed.** With a script, a single time: the longest form first, each form only between word
  boundaries (a short name is not touched inside a longer word that contains it), and the invented ones that do not change
  stay protected. A proper name that is also a dictionary word goes through the same script, with its
  inventory —file and line— reviewed beforehand. A common noun of the example domain is decided line
  by line: it only changes where it is the invented one (measured: 471 appearances were the invented one and 324 were the word).
  The new noun keeps the old one's gender, so the
  sentences stay well written. Among clients, and among machines, the
  new names keep the order of the old ones: the suites that sort names give the same verdict.
- **What a mass rename breaks.** The script can change something that is not a name: a
  three-letter abbreviation inside a regular expression, a common word written in uppercase for emphasis, or
  leave a conjunction that no longer fits before the new name. And it does not see what is written another way: the
  name all in uppercase
  or in lowercase, stuck to another word, or with `%20`. After a rename like that each old name is searched **without
  boundaries and without distinguishing case**, and what remains is read.
- **The old ones do not come back.** The old invented ones went into the deny list as **patterns**
  (`inventado-viejo-…`, old invented one), one per name, with its case, between boundaries and with the letters a line has to bring for
  it to be worth looking at. Besides each declared form, the same in uppercase and in lowercase go in, which the old table
  also produced. They go as patterns and not as terms because a term asks for its pair, and an old → new pair
  would make two real ones share an invented one. A pattern of eight alternatives or more carries those letters (`pistas`, clues) or the
  list's test stops it: without them it walks through every line of the copy. 26 forms were left out which, written as they are, are an everyday
  word or a first name: a pattern with them would stop legitimate text. Of those only the compounds go in (the
  name stuck to a repo or class suffix, or followed by a repo's folder).
- **A change written before the rename** that arrives with an old invented one is stopped by the detector, with the file and the
  line: the new name is written. It does not stop it if the name is one of the 26 and is alone, nor if it is an old acronym
  stuck to another acronym in uppercase: that has to be seen by whoever reviews.


## What is renamed or pruned in the copy

- `skill-rename`: `skills/tycon-create-story` goes out as `skills/tycon-create-story` (BMad's trademark policy asks for
  another name for an own version): the folder, its `name:` and the identifier in the text files that go out. It is
  declared in `skillRenames` of the allowlist. Exceptions, a closed list: the `NOTICE`, the `NOTICE.md` and the `LICENSE` of
  the folder and, in the third-party manifest, `based_on` and `license_source`. A remnant of the old name is a finding.
- `public-third-party`: the copy's third-party manifest keeps only the skills with an MIT or Apache-2.0 license that the
  harness uses, directly or indirectly, or that bring `publish: true` (since 2026-10-05: the whole of BMAD and the .NET,
  React, testing, security and debugging ones offered to whoever works with the bizuit pack); `own` and `derived`
  stay. The copy's installer downloads only those, from their origin. `publish: true` on one with another license, or that cannot be
  downloaded, is rejected by `third-party-coverage.js`.
- The old paths one repo names of the other are still rewritten by `rutas-del-otro-repo` (the other repo's paths); a generated
  replacement without an entry in the map that something of what goes out names stops with 2.

## The public CI

What the public repo's CI runs is ONE script of the repo, `scripts/ci/public-ci.sh`, and the workflow
only calls it: whoever sends a change from outside runs on their machine the same as the CI.

```bash
bash scripts/ci/public-ci.sh                                          # the usual seven steps
bash scripts/ci/public-ci.sh --range origin/main...HEAD               # also, the Spanish names brake
bash scripts/ci/public-ci.sh --clean-machine                          # also, the clean machine (it uses the network)
bash scripts/ci/public-ci.sh --root <otro-clon>                       # on another repo (by default, the script's)
```

The steps, in order and with one line each: `node --check` of each versioned `.js` (`git ls-files`, not what is on
disk) · `build/check.js` · `build/generate.js --check` · `suites-coverage.test.js` · `portable-suites.test.sh` · the
suites of `suites.json` that ask for exactly `["agent-skills"]` (four at a time, each one in its empty HOME and without the
vocabulary's tools on the PATH, like the portable ones) · the controls bench (`--tool both --baseline check`,
like the nightly) · the size of the controls (`control-size.js`, with `--range` if there is one: each warning goes up as a warning
of the pull request) · with `--range`, `spanish-names.js --range` · with `--clean-machine`, `clean-machine.test.sh` in its
public mode (`TYCON_CLEAN_MACHINE=1` and `TYCON_CLEAN_MACHINE_SOURCE=<raíz>` (root): asked for explicitly and on that repo).

- **It does not cut at the first red**: it runs all of them and exits 1 if any did not end green; 0 only with all green.
- **A step that could not run is red**, with «no pude correr» (I could not run) and the reason —its file or its tool is missing, the
  history is not enough for `--range`, there is no suite to run—. Never a skip. The declared exception is the
  size of the controls: it is a warning and never stops, so if it cannot measure it says so as a warning («no pude medir», I could not measure) and
  stays green.
- **It does not run the detector** (it needs the private list, which does not travel) and reads no secret.
- **It works in both layouts**: in the single repo the skills are `<raíz>/skills`; in the team repo they are located with
  `scripts/lib/skills-dir.js`. In both it exports `TYCON_GUIDES_DIR` and `TYCON_SKILLS_DIR` for the whole run.
- **`TYCON_PUBLIC_CI_OUT=<carpeta>`** (folder; optional): the output of each step (`<n>-<paso>.log`), the per-suite verdict of the
  sixth (`agent-skills-suites.tsv`, one line `✅|❌<TAB>raiz/ruta`, sorted; the output of each one in
  `agent-skills-suites/`) and the bench's report (`bench.json`). Without the variable it goes to a temporary folder, which the
  summary names. The rest of the variables are in the script's header.
- **`TYCON_PUBLIC_CI_PART=<parte>`** (part; optional, 2026-10-14): it runs only a part of the steps, to spread them over
  jobs that run at the same time. `checks` is everything except the portable ones and the controls bench; `controls-bench` is only
  the bench, which takes about 5 minutes and in its own job does not lengthen `checks`; `suites-<i>-of-<n>` is only part
  `<i>` of the portable ones, spread by weight with `scripts/ci/suites-shard.js` (the `pr` set). `checks`, `controls-bench`
  and the `<n>` parts of the suites together are the whole run; a single part is not the verdict, and the summary says so.
  GitHub's CI runs like this: a Node × part matrix, with five parts of the suites, and the `public-ci` job gathers them all.
- The sixth step did not run `export-real.test.sh`, which ran this script (inside it would be infinite); the suite was deleted on 2026-10-13.
- **`--root` decides the repo, not the caller's environment.** The script removes at startup the variables git passes to
  what a hook launches (`GIT_DIR`, `GIT_INDEX_FILE`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`…): with them set it would list the
  files of another repo, and a suite that builds test repos would commit on the caller's branch. An empty `--root`
  (the caller's undefined variable) exits 2 with the usage: it does not fall back to the script's repo.

The workflow is `.github/workflows/ci.yml` (inside it lives among the papers and arrives
through a synthetic, like the others). What it has to comply with is checked **by text** by
`scripts/ci/check-public-workflow.js <archivo>` —the repo has no YAML reader—, one line per broken rule (0 clean
· 1 broken rules · 2 could not read):

| Rule | What it demands |
|---|---|
| `triggers` | It runs on `pull_request`, on `merge_group` (the merge queue, which tests each pull request combined with the ones that got in before) and on `push` to `main`, and on nothing else. |
| `pull-request-target` | That trigger appears nowhere: it runs the pull request's code with the repo's permissions. |
| `secrets` | It reads no secret, nor the token by another path (with a dot, by index or dumping the whole context). |
| `uses-by-sha` | Each `uses:` is pinned by the full sha of its commit, with the tag as a comment. |
| `permissions` | A single `permissions` block, at the very top, with `contents: read`. |
| `fetch-depth` | The checkout brings the whole history (`fetch-depth: 0`): `--range` needs it. |
| `node-matrix` | The matrix (`strategy: matrix:`) is Node 24 and it is the one installed; separately, the `installer-floor` job installs Node 22 (the installer's floor), once and only there. |
| `range` | In a pull request and in the merge queue, `public-ci.sh` runs with `--range origin/<base>...HEAD`. |
| `clean-machine` | Every call to `public-ci.sh` carries `--clean-machine`. |
| `aggregate-job` | The `public-ci` job always runs (`if: always()`), depends on all the others and fails if any did not give `success`. |
| `parts` | The matrix splits the run into `checks` and `suites-1-of-<n>` … `suites-<n>-of-<n>`, all of them, in order and once, and the part reaches the script from the matrix: one missing leaves suites unrun and the verdict green all the same. |
| `after-queue` | Each job is skipped on the push to `main` the merge queue makes when a pull request gets in (the pusher is `github-merge-queue[bot]`), and only on that one: the queue already tested exactly that commit. Any other push to `main` runs whole, like an administrator's direct merge that skipped the queue (the emergency exit); in a pull request and in the queue nothing changes. The `public-ci` job adds the condition after `always()`. |
| `shape` | The file's code lines are EXACTLY the ones the control carries inside (`SHAPE`), in that order. |

🔴 **The `public-ci` job is the check with a stable name** the branch rules demand: renaming it
leaves the merges waiting for a check that does not arrive. It always runs because a job that depends on another that failed is skipped,
and a skipped check counts as approved.

🔴 **`shape` is the net, and it is on purpose.** The first twelve rules say why something is wrong; but a rule that looks for
«the forbidden» by text always lets another way of writing it through —the option inside a shell comment, the
call with another path, an `|| true` that swallows the red, an `exclude` in the matrix, an `if:` on a step, a job in flow
style (`{ … }`), the token by index, an `\x65` escape, a loose carriage return that for YAML is a line break—.
Measured: an adversarial review found thirteen classes like that. Instead of one more rule for each form, the control carries
inside the exact shape of the `ci.yml` there is: with the empty lines and the comment-only ones removed, the
file's lines have to be those of `SHAPE`, literal (with their indentation and without a comment at the end) and in that order. Only in the
two `uses:` lines can the full sha and the tag (`# vX.Y.Z`) be different. A `\r` not followed by `\n`, a tab
or a control character are red before looking at anything else; Windows line endings are accepted. The red says the
first line that does not match: its number, what there is and what was expected.

**Changing the `ci.yml` is changing two files in the same commit**: the `ci.yml` and `SHAPE` in
`scripts/ci/check-public-workflow.js`. It is not fixed by relaxing the rule. The two rules that look for something forbidden
(`pull-request-target`, `secrets`) also look at the comments. When bumping an action's version there is no need to touch
`SHAPE`: the sha is read from the tag (`git ls-remote https://github.com/actions/checkout 'refs/tags/v*'`) and the tag stays next to it.

Net: `scripts/tests/public-ci.test.sh` (portable; it also runs inside the copy) —the script over a fake repo
with a minimal script per step, and the real `ci.yml` plus altered copies: one per rule and one for each of those
classes—. The suite runs whole with `GIT_DIR` and company pointing to an outside repo, which at the end has to be
identical. Today the public CI itself runs the real script over the whole repo, in each pull request. Until 2026-10-13
`export-real.test.sh` also ran it, in the copy and in the internal one, and compared the two verdicts.

With `--clean-machine` the script also runs `scripts/tests/clean-machine.test.sh` in its public mode (see «The clean
machine»). If that file is missing, the step is red «no pude correr», like any missing file: there is no
switch to skip it.

## The clean machine

`scripts/tests/clean-machine.test.sh` installs the harness in a container that brings only what the
front page declares as a requirement —the two `Dockerfile`s of `scripts/tests/clean-machine/` are that list made executable—,
with the front page's installation block as is, and runs the pipeline's mechanical skeleton over an example repo
and over the stack pack's example plugin. It also measures what happens without network, without `python3` and without `node`, and that
uninstalling leaves the machine as it was. It does not bring Claude Code: the test fulfills its role.

```bash
TYCON_CLEAN_MACHINE=1 bash scripts/tests/clean-machine.test.sh   # internal mode: it exports both copies of the working tree
bash scripts/ci/public-ci.sh --clean-machine                     # public mode: on that repo, like the public CI
```

- **When it measures**: in the nightly, in the public CI and when it is asked for with `TYCON_CLEAN_MACHINE=1`. On a
  dev's machine and in each change's control it runs only what does not use Docker and exits NO MEDIDO (not measured) with its reason (exit 0): nobody
  builds images without asking for it. Asked for and without Docker, it exits 1 saying why. Never green without having measured.
- **It never hangs**: each step runs under a cap and there is a total budget; the one that goes over comes out red with its name.
- **The copy goes into the image in a layer, never mounted**, and the private replacements listing stays outside what
  Docker sees.
- In `suites.json` it asks for `["docker", "red"]` (network) and runs alone (`exclusive`).

What it measures case by case, the variables and the caps: the test's header. Its card, with the measured
duration: [harness-pieces.en.md](../harness-pieces.en.md) §`scripts/tests/clean-machine.test.sh`.

**The blocks that require an integration.** A block of `claude-md-blocks/` that declares on its first line
`<!-- requires-integration: <integración> -->` (integration) is written in `~/.claude/CLAUDE.md` (and in its Codex mirror) only with
that integration on: outside, nobody receives a rule about a service they do not use. The comment never reaches the
`CLAUDE.md` or the mirror; when the integration is turned off the block is removed by itself at the next run; and if it cannot be
known (broken configuration, without `node`, an integration the reader does not know, or a marker almost well written) nothing is added or removed, and the sync
says so. Today no block carries it: the last one, the one with the Azure DevOps rules, left the `CLAUDE.md` and travels with its
connector (`integrations/azure-devops/rules.md`), which shows it the first time the agent uses that CLI in the session
(`claude-md-blocks/retired.json` removes it from the machines that had it). `tool-names` and `background-execution` do not carry it even though they name integrations that can be
turned off, because they depend on none. The first is a table of names: it says what each tool is called if it is there,
and the row of one that is not there orders nothing to be done. The second offers to notify through Telegram as an option within a
rule —running in the background what takes long— that holds the same without it. Splitting them by integration would be changing their
content, not deciding whether they are loaded. The mechanism accepts any integration: if tomorrow a whole block comes to
depend on one, it is marked on its first line and nothing more. Net: `scripts/tests/integrations-off.test.sh` (T32).

## The real test: `export-real.test.sh`

> **It no longer exists.** `export-real.test.sh` was deleted on 2026-10-13, together with `harness-layer-real`,
> `third-party-real` and `public-papers`: they built the public copy from the private repo, which no longer builds it, and
> came out NO MEDIDO every night. What they measured is measured today on what is published: the papers with
> `repo-papers.test.js`, third-party work with `third-party-attribution.test.js`, the installation in an empty home with
> `clean-machine.test.sh`, the suites' verdict with the public CI (`scripts/ci/public-ci.sh`) and the names in Spanish
> with the thermometer (`spanish-names.js --count --json`). The brake of each commit keeps both names ceilings
> (`names-ceiling.json` and `spanish-names-ceiling.json`): no suite compares the count with the ceiling by itself. What
> follows stays as history.

`export.test.js` tests the mechanism with fake repos; this test runs it over the real repos and measures what can only be
seen there. It exports `nucleo` and `bizuit` and checks, in a folder with a fixed base (`/tmp/tycon-exportador.XXXXXX`, never the
TMPDIR of whoever runs it):

- **T20** — both copies go out (exit 0) with the detector at zero over the content, the paths and the metadata, without
  any secret, the allowlist itself at zero, the source repos intact and without a single network call.
- **T21** — the core's copy installs and starts in an empty HOME like that of someone from outside (links only to the
  copy, `env -i`, fake tools that note each call, a fake `launchctl`): the installer exits 0 with the
  eight integrations off and without alarms, each startup hook keeps quiet, `build/check.js` and `generate.js --check` give 0
  (and with the internal repo's `.toml` files, «DESACTUALIZADO» (outdated): the test sees what it says it looks at), the copy's commit control
  rejects `$VAR` stuck to an ñ, and after the meter and the capturer no loose file remains.
- **T22** — from the copy, the portable suites, `suites-coverage` and the controls bench give the same verdict as
  the internal one at the same commits (the internal one runs in a `--shared` clone, clean). The
  long run is `scripts/ci/public-ci.sh` —what the public CI runs— over the `core,bizuit --single-repo` copy and
  over the internal one, and the portable ones, the suites that ask for agent-skills and the bench's cases are compared. It runs in the
  commit gate. In Azure it exits NO MEDIDO with its reason: in each change's control, as always, and since
  2026-10-10 also in the nightly, until the cut (it took 112 minutes and left the whole suite unmeasured).
- **T23** — `bizuit` overlaid on the core loads without variables (`packs: ["bizuit"]`, its reviewer in the set, the
  harness's audit without missing items) and the core alone with `packs: [bizuit]` stops naming the pack.
- **T33** — the exported commit brings the same allowlist, table and denial as the disk (the
  ones the exporter uses); T21 waits for the meter's point without computing its date (with the local date it gave red every
  day from 21 to 24 h in UTC-3); a block that builds a verdict and does not end well, or a test HOME that cannot be built,
  give red (rehearsed before measuring); and what runs only in the internal one is declared or does not go out.

```bash
bash scripts/tests/export-real.test.sh                       # the harness's working tree and agent-skills' origin/main
TYCON_EXPORTADOR_T22=0 bash scripts/tests/export-real.test.sh    # without the long part (said: NO MEDIDO)
```

The exporter only reads commits, and it reads its configuration from disk. That is why, without a variable, the harness is exported from a
LOOSE commit of its working tree, built with `commit-tree` from a temporary index —without a branch, without a push, without touching the
index—: content and configuration come from the same place. With `origin/main`, a PR's check measured the content of
the base with the change's configuration, and a real name the change added got through. `TYCON_EXPORTADOR_ARNES_REF` and
`TYCON_EXPORTADOR_SKILLS_REF` set another commit.

## The core without names

**The rule**: what goes out in the public copy —code, tests, guides, rules catalog,
reviewer instructions, steps and commands— is written without real names. Tests and examples use **neutral
names** (`acme` or «Cliente A» for a client, `acme-sql.database.windows.net` for a server, `example.com` for a
domain, «el dev» for a person); a real case lives with its name only in the team repo (it is not published).
The replacements table stays as a net: it covers what escapes.

**A neutral name does not give away the real one**: it does not keep its initial, its suffix, its exact
length, a word of its own, or the client's industry. An example table, process, project or class is a
whole new name, never «new prefix + real name»; and an example list does not follow the real one either one to one or in the
same order. The invented ones of the replacements table are **not** used to write something new: each one corresponds to a
real one, and the table only covers what was left written. Why: the names list
can give zero and the copy bring internal data the list does not see.

**What the list sees of each term**: there is no need to write each form. The detector derives from each
term its split forms —with a dash, an underscore, stuck together or `%20`; with an accent or without it; in singular and in plural; the
host without its dots; after an escape (`\n`) inside a string; split with quotes or concatenated; and split across
two lines—. Also: the ñ and the ç written in ASCII; the singular in «e» of a plural in «-es»
(`Deportes` → «Deporte»); an acronym in another case next to a backslash or before an at sign; as the value of a
key with `=`, between braces or with a comment behind it; and an acronym stuck with its own uppercase spelling
(`DeployZORBStaging`) or in the value of a project key in any case (`ENGRAM_PROJECT=zorbviejo`). The stuck
acronym is not searched inside a base64 string (40 or more characters of that alphabet with at least four digits: the
`integrity` of a lockfile, an embedded image), where it appears by chance. Turning off an acronym's stuck forms
(`"glued": false`) in the same commit that brings a stuck name is an exception, like removing the term: it goes separately. A case-exact term (`mayusculas`) is a name and is not split in a sentence: `QuickReview` does not
forbid «quick review». Each pattern of the list declares the samples it has to see (`ve`) and the ones it must not (`noVe`), and a
test runs them; `internal-data-leftovers.test.js` sweeps the same forms with a synthetic list.

**The brake** (`scripts/publishing/new-names.js`, in the harness's pre-commit and in agent-skills'): a commit that
puts a client's, person's, server's or machine's name into a file that goes out **is not created**. What it looks at:

- **The net, not the added.** Per file, a category and text that appears more times after than before; in a merge,
  more than in any of the parents. Touching up, moving, re-indenting or renaming what already had the name does not stop, and
  bringing `main` into a branch does not either.
- **What goes out, as it goes out.** The classification and the transformations are the exporter's (`whatShips`): an emptied
  key, the catalog section of a clients' reviewer or a Codex translation do not count; what a package leaves
  in `pendientes` (pending), does. Also, the names stuck to an identifier and the path of a new file.
- **The real index.** It reads the index git passes to the hook: with `git commit -a` or `git commit <ruta>` it is not the
  usual one, and the exporter's isolated git (which deletes every `GIT_*`) would not see it.
- **The list up to date.** It also stops a `denylist.json` term without its pair in `replacements.json` (without a pair, a name
  with an exception goes out in the copy with the detector at zero: measured in the lab), a new product of
  `scripts/ci/product-parity.json` the list does not see (the onboarding brings its term in the same commit), a new first-level
  folder not classified, and the thermometer's ceiling going up without a new term.

**How to get out**, in the order the message says it: (a) a neutral name, or a generic subject («a client», «an
internal server»); the message shows next to each finding what the table would cover it with if it stayed, but that invented one
is not for writing (without a pair: the generic subject or a new pair); (b) if it is a case, the rule and its why without the name (the
case lives in the team's incident log); (c) only if a person decides it and in a separate commit, an `out` with a reason or an exact-value
exception in `permitidos`. An exception that travels in the same commit as the name that needs it stops all the same:
the exception goes separately.

**When it does not look and says so**: «I could not look» (the list cannot be read, git fails, the classification throws) stops; off with
`TYCON_NEW_NAMES=0` it passes and says so on every commit; without the other repo (agent-skills for a harness commit, or the harness
behind for an agent-skills one) it warns loudly and lets it through. In the public copy, without the list or the team profile,
it keeps quiet: there is no list there by design. Each commit that had something to look at leaves a line of counts —never a text
found— in `~/.claude/.tycon-pipeline/new-names.jsonl` and in the brakes log that goes up to the mailbox (brake
`new-names`). In the joined repo there is no other repo: each run looks at its logical source, split by path, and
each finding comes out once. A range whose base is from before the union compares the half that base does not bring with its
own history (the parent, with the other repo's shape, of the union's merge).

**In the harness's pull request**, the «Controles de lint (siempre)» (lint controls, always) step runs the same brake on the change's diff
(`--range <base>...HEAD`). Without a range —a run that is not a PR's, on `main`— it warns «no medido» (not measured) and does not add to the
failures.

**The thermometer** (until 2026-10-13; see «The real test»): `export-real.test.sh` exported both copies with the table **empty** and compares, per
package, the names the detector sees (content and paths) plus the stuck ones against
`scripts/publishing/names-ceiling.json`. Above is red, with both figures and the five files with the most; equal,
green; below, green with «bajó a N: bajá el techo» (it went down to N: lower the ceiling). The ceiling only goes down —each cleanup batch lowers it to what it
measures— except in the commit that teaches the list a name, where it is re-measured and goes up saying how many terms.

**What the brake does not cover** (and that is why the thermometer exists): what goes in with the brake off, from the Azure
DevOps website or from a machine without the harness's hooks; and the pull request's step does not protect `main` while there is no
branch policy that queues that pipeline (today a PR does not queue it). All of that is already in `main` at the
next commit and does not stop again: the thermometer turns it red that night.

**With the core clean**: the ceiling is at 0 in both packages and exporting with the
real table replaces nothing —all the pairs stay in `paresSinUso` (unused pairs), and `export-real.test.sh` demanded it (T46) until 2026-10-13—. The
two private files stay, they are neither deleted nor emptied, and each one plays another role: **the list (`denylist.json`) is
the control** —the brake, the thermometer and the detector look with it—; **the table (`replacements.json`) is the net** —it covers when
exporting what escaped—. A replacement when exporting is a name that passed the brake, and the thermometer already turned it red:
it is fixed in the file, not in the table. What each package leaves in `pendientes` is also at 0 (T45), so it goes in
clean when its story publishes it; the exception listed in the test is what another story removes from the tree.

## The third-party skills

**What belongs to others is referenced, not copied**. agent-skills brought some 2,000 files from others —four skills with
a proprietary license, which forbids keeping copies outside their owner's services and redistributing them— and the public
copy cannot carry any of that. The counterpart is that each dev has, folder by folder, the same content as
today; and that is measured by content, not by name.

- **The manifest**: `scripts/publishing/third-party-skills.json`. It splits everything versioned in agent-skills into three
  universes: `own` (the team's, by glob), `derived` (others' work with the team's changes, like `skills/tycon-create-story` —which goes out in the copy with its `LICENSE` and its
  `NOTICE.md`—, and
  the harness's pieces that credit someone else, with license, copyright and where it was read from) and `third_party` (others' work: ONE
  entry per folder, with `origin`, a 40-hex-digit `commit`, `path` in the origin, `tree` —the git tree hash
  of what has to remain—, `omit`, license and `install`). The license does not decide what is downloaded: it decides what could
  travel in a copy, and for what belongs to others that is nothing. `install` does: `download` (the step downloads it), `official-plugin` (the
  proprietary ones: the step never downloads them; they come with the official plugin) or `retire` (it stops being declared with the retirement).
- **The control without network**: `node scripts/publishing/third-party-coverage.js [--json]` — each versioned path in a single
  universe, no dead declaration, no versioned symbolic link undeclared and, while what belongs to others is still in the
  tree, each folder with the declared tree. Exit 0/1/2, like the detector. agent-skills' pre-commit runs it (without
  the content, in milliseconds) when a commit touches `skills/`, `agents/`, `.agents/`, `.claude/` or a link: a
  skill from the internet copied without declaring stops the day it is copied.
- **The installer's step**: `scripts/publishing/install-third-party.js`, from `install-tycon-hooks.sh` and its Windows
  twin at every startup. It restores first from the clone's git history (without network: the retirement's pull deletes
  the files, not the objects) and then, with the retirement done, from the origin, verifying the tree before writing.
  It never deletes or overwrites what it did not write; file by file with a temporary and a rename; a lock against two startups at the same
  time (the lock is per clone, by its real path: through the link and through the real path it is the same); a network cap of 20 s (`TYCON_THIRD_PARTY_NETWORK_BUDGET_S`); off with `TYCON_THIRD_PARTY=0`, and it says so. Without the
  proprietary ones' plugin, one line per day with the two commands to install it
  (`TYCON_THIRD_PARTY_PROPRIETARY_NOTICE=0` turns it off). Its state: `~/.claude/.tycon-pipeline/third-party-state.json`.
  **If the retirement's pull got stuck** —the retirement deleted someone else's file the dev had modified and the pull with
  `--autostash` of the startup line left the index in conflict—, it removes from the index only those paths: the dev's file
  stays on disk (and is named as modified), the stash too. Another conflict it names and does not touch.
- **The test against the origins**: `scripts/tests/third-party-origin.test.sh`, nightly and with network: each entry has
  to give its tree in its origin; without network it exits NO MEDIDO, never green. `third-party-real.test.sh` compared the manifest (until 2026-10-13)
  with the real agent-skills; `pipeline.js tooling-expected` warns if a skill the pipeline invokes is missing.
- **The detector** adds the `foreign-license` pattern: a line with the copyright notice and the reservation of all
  rights together, or a proprietary skill's frontmatter, is a finding; the sentence quoted in prose is not.

**Adding a skill from the internet**: an entry in `third_party`, never the copied folder (INSTALL.md §«Agregar una
skill team-wide», adding a team-wide skill). **Moving its version**: another `commit` and another `tree` in its entry, reviewed like any change;
nothing updates by itself. Today agent-skills
versions only its own and the derived, each target of what belongs to others is in its `.gitignore`, and `.agents/`, `.claude/` and
`skills-lock.json` are not versioned. The equivalence, folder by folder and with the table of declared
differences, was measured by `third-party-real.test.sh` until 2026-10-13 (T24, and T25
with the real startup line). The public copy does not have agent-skills' history: its step downloads from the origins
(`export-real.test.sh` measured it, without network, until 2026-10-13).

## What publishing receives

What the first publication takes from here, without deciding it again:

- **What is published**: the `--package core,bizuit --single-repo` export (the core plus the stack pack, in a
  single repo).
- **To which repo**: the one `readPublicRepo()` of `export.js` returns. The name lives only in
  `public-repos.json`, which does not travel, and it is not repeated here.
- **The correspondence of paths** between the internal and the published: `ajustes` and `renamed` of the exporter's `--json`.
- **Before announcing** the repo GitHub's private vulnerability reporting has to be turned on: `SECURITY.md` gives it
  as a channel and, without turning it on, the button does not exist.
- **The check the ruleset demands** is called `public-ci`: it is the `ci.yml`'s aggregator job (see «The public CI»).
- **The contributions**: the contributions flow `CONTRIBUTING.md` describes —a pull request is not merged on
  GitHub; what is accepted goes into the internal repo and comes back in the next sync, and the rest is closed with its reason—
  is the one publishing implements.

And what the installation program adds:

- The copy brings the installation program: `scripts/setup/harness.js` and `scripts/setup/harness/`, with the fixed
  startup copy.
- The sync stamps `version.json`, and only when the publishable tree changed. The number is
  `YYYY.MM.DD.N`: the date of the sync's commit and the order on that day, counting what `main` and
  `mirror/sync` already bring (§«Publishing», «The version»). The commit's tree, and its `Mirror-Tree` trailer, is the final one: that of
  the export plus that file.
- In the `--json` of `plan`, `first` and `sync`, `tree` is that final tree, `version` is the number and `exportedTree` is the
  tree the exporter left, without the file.
- `verify` validates the file in a part of its own, (i): against its sync's trailers and against the number's
  rule. It exports nothing and compares no trees, and a `main` that never brought the file is not a finding.
- The copy brings `scripts/setup/public-remotes.json`, with which the installation program recognizes a clone of the
  public repo and knows from which repo it downloads the published version (§«The papers»). Using the harness does not need a
  clone: the front page downloads the script through the API, without a credential, and the script installs the version in `~/.tycon/harness`.
- The public repo's two branches are the two installation channels: `mirror/sync` is «up to date» and `main` is «stable».
  Marking stable is merging the sync pull request, without tags.

If publishing or the installation program change any of this, it changes here in the same commit. Net: a test
of the team repo looks for each point in this section (in the Spanish guide).

## A single internal repo

The harness and agent-skills were two internal repos and became **one**: the harness's, with `agents/`,
`skills/` and `packs/` at its root and the two histories joined, without rewriting any commit. What is published does not change:
it is the same tree, and its commits say the same as before. Where it comes from changes.

**One physical source, two logical ones.** The allowlist is still split by source (`arnes` and `agent-skills`), and so are the tables
of this guide. In the single repo, a file's source is said by its path: `agents/**`, `skills/**`, `packs/**`
and `.tycon/post-commit-ignore` belong to `agent-skills`; everything else, to `arnes`. The repo already brings a single `.gitignore` and a
single commit control, so `merged-gitignore` has nothing to join: what goes out is what there is. With two physical repos —the toy tests—
the exporter and the sync go on as before.

**What the single repo is** is said by the tree of the harness commit being published, not the disk: if it brings
`skills/tycon-pipeline/`, `agents/` and the allowlist (`scripts/publishing/allowlist.json`) at the same root, both
sources come from that commit. The exporter and `mirror.js` use the same criterion —`mirror.test.js` crosses them—, and there
neither of the two looks at another clone, whatever `TYCON_SKILLS_DIR` says: on a machine that still has the old agent-skills
clone, the copy does not come from it. A commit from before the union does not have that shape, and it is read with two repos.

**One commit, two trailers.** In the single repo `mirror.js` takes **one** commit, the harness's —by default its `HEAD`—, and
uses it for both sources:

- the two trailers, `Mirror-Harness-Commit` and `Mirror-Agent-Skills-Commit`, name that same commit;
- `version.json` keeps its two keys, `harness` and `agent_skills`, with the same value;
- the date of the sync's commit is that of that commit;
- `--agent-skills` is superfluous: if it names another commit, it exits 2 saying both (two commits do not come from one repo);
- the `--json` brings `singleRepo: true`, and the text output says «un solo repo interno» (a single internal repo).

Nothing published changes shape: a sync commit is still recognized by its two trailers, and
`verify` keeps comparing each source of `version.json` with its own. Leaving a single trailer is for when the
two-repo mode is retired.

**The first sync after the union.** What was published from two repos names two different internal commits,
and both are in the joined history. That is why the sync from the single repo recognizes it as what came
before and builds its commit on top, with the public tip as the parent. Before reading the marks of the outside changes
it checks that this repo has, in the history of what it publishes, each commit the previous sync names
(the last one merged into public `main`, or the root publication):

| The previous sync names… | What happens |
|---|---|
| the same commit, or one earlier than the one being published | it goes on: it is the normal case |
| one later than the one being published | it goes on: it is an old run, and the usual decides it («hay una sincronización más nueva», there is a newer sync) |
| one this repo does not know | 2, naming the commit and the cause —the clone is shallow, or agent-skills' history is not joined—, without pushing anything |
| one it knows and that is not in the history of the one being published | 2: it would be publishing from a branch that does not bring what was already published |

The reason is the usual one: in that history live the marks of the outside changes already brought in (§«Outside changes»), and
what is not seen is not «there is none». It holds for `plan` and for `sync`. What to do: run from a whole clone of the internal repo's `main`,
which brings both histories (a shallow clone is completed with `git fetch --unshallow`). With two physical
repos this check does not run.

The pipeline does not declare the agent-skills repo as a resource: what touches `agents/`, `skills/` or `packs/` is published
like any other change (§«The publishing pipeline»). Two cases of `scripts/tests/mirror.test.js` test it,
`Mirror_OneCommit_BothTrailersSame_VersionJsonShapeKept` and
`Mirror_FirstSyncAfterUnion_RecognizesPrevious_StopsIfUnknown`, with a toy single repo built like the real one:
a merge of two unrelated histories.

## Publishing

Until the cut to GitHub the exporter built the copy and `scripts/publishing/mirror.js` took it to the public repo and
absorbed the outside changes (`plan`, `first` and `sync`). Since the cut the public repo is the **source**: there is no copy
to take, and that half of the script was removed. `plan`, `first` and `sync` exit 2 saying they no longer exist.

`verify` remains: it clones what was published and reviews it with the private list, with its whole history. The repo it reviews is the one in
`public-repos.json` —the only place with its name—, read with `readPublicRepo()` of `export.js`. It is tested without network
against a fake repo (`scripts/tests/mirror.test.js`) and only its pipeline runs it (§«The publishing
pipeline»).

```bash
# what was published, against the private list (without a token it reviews what is public)
node scripts/publishing/mirror.js verify [--json] [--strict] [--report <archivo>] [--denied <f>] [--public-repos <f>]
```

**Pushing is installing**. The public repo's two branches are the two installation channels:
`mirror/sync` is the «up to date» channel (`latest`) and `main` the «stable» one (`stable`). Marking a version stable **is**
merging the sync pull request: without tags or releases. The consequence: whoever can push to the internal repo's `main`,
or change the publishing pipeline, reaches the machines that follow the «up to date» channel (§«The App's
key»). Since `mirror/sync` is rewritten on every sync, it is consumed with a local branch and `reset`, not with
`pull`.

**Whoever merges** does it with the anonymous email GitHub gives their account (the form `<id>+<usuario>@…`, with the
option of keeping the email private), and the merge commit is signed by the automatic signer of GitHub's web commits,
which is not a person. The name of whoever merges stays in the public history: its exception —limited
to the identity of the commits, never to the content or the messages— is written by a person.

**What `verify` looks at.** It clones the whole repo, with **all the refs the server serves** —branches, tags, those of
the pull requests and any other—, and reviews with the detector and the private list, everything at zero. When in doubt it looks at
more: what is not looked at comes out as clean.

| Part | What |
|---|---|
| (a) | the content of `main`, file by file |
| (a') | each file of each tree reachable from any ref, **and the name of its path**: the public history keeps each merged tree and the list learns new names |
| (b) | the list of paths of `main` |
| (c) | the identity (author and committer) and the message of all the commits and tags —also the nested tags, with the name each one declares—, the name of each ref, and that the server serves no replacement ref |
| (d) | the repo's description, site and topics |
| (e) | the title, the body and the branch of the open `mirror/sync` pull request |
| (f) | no outside change left unabsorbed (§«Outside changes») |
| (g) | no **open** alert from GitHub's secret scanning (§«Test alerts on GitHub») |
| (h) | with the repo public, private vulnerability reporting on, because `SECURITY.md` offers it as a channel |
| (i) | the version number: the `version.json` of `main` and that of `mirror/sync`, each against its sync |
| (k) | the releases: the title, the mark and the notes of each one, the branch or the commit it was cut from, and the name of each attachment. An uploaded attachment is «unread»: its content is not downloaded |
| (l) | the title and the body of **all** the pull requests and the issues, open and closed; the name of each pull request's branch and that of its target branch (they stay on the pull request's page with the branch already deleted); what the timeline keeps —the previous title of a renamed one, a label or a milestone already deleted, the reason a review was dismissed with—; and the repo's labels and milestones |
| (m) | the comments, of the four kinds: those of the conversation of a pull request or an issue, the review ones (on a line of the change, with the fragment of the change and the path they show), the body of each review and the ones left on a commit (with the file's path, if they bring it) |

**Parts (k), (l) and (m)** are what is published that is not git: what a `gh` typed in a terminal or GitHub's website
publish without going through any brake on the machine. They are read through the API, and each list **up to its last page**:
keeping the first would be taking the old as clean, which is where the list learns new names. A page that could not
be read leaves its part in «I could not look» (2) and the others are looked at anyway; the same for an element that cannot be
read (it is not skipped: skipped, the list would be taken as read with one less). The place is said by a number the
API gave —the pull request's, the comment's identifier—, never by a text. Left out, knowingly, are the
discussions and the wiki: the repo does not use them and they are turned off in its configuration.

The reviews do not have a list for the whole repo: part (m) asks for them **pull request by pull request**, one call for each
pull request that existed. That is why the secret alerts and the vulnerability reporting —(g) and (h), two calls— are read
before these lists: if one day the hourly quota is not enough, (m) stays in «I could not look» and the alerts were already
read. Moving to a batch query is pending (for that day thousands of pull requests are missing).

**How far a file got is said by the commits that bring it**, not by its object: a submodule that was in
`main` (its object is a commit of another repo) comes out as «llegó a main» (it reached main), and the name of a path that was in `main` and
is also in a branch is said once, with what has to be done for the place it got furthest to.

**The identity with GitHub's `noreply` email is not a finding** in part (c): it is the identity with which one
writes in the public repo, and the same one the brake demands when pushing (§«The brake before publishing»; the rule lives in the
detector, which both share).
What is still looked at against the list is the name one signs with and the account that goes inside that email.

**With the public repo as the source.** The parts tied to the sync from the internal side —(f), (i) and (j)— compared
what was published with the internal: there is nothing to compare against any more, and the report always gives them as «no aplica» (does not apply). A commit of the owner
written directly on `main` is not an «outside change». The `--direct` option, which used to turn them off, is still accepted and
changes nothing.

**The report: `--report <archivo>`** (file) leaves in a file the same as `--json` —the verdict, each place with what has to
be done, what could not be looked at; never the text found—, also if `verify` stopped before looking at anything. From there
the pipeline builds its notice (§«The publishing pipeline», «The notice»).

What is not a file is reviewed under a fictitious path, which no per-path exception of a real file
covers: `<commit-identity>` (the identity of the commits: there lives the only exception of a person's name, that of
whoever merges), `<commit-message>` (the messages and the names of the refs), `<pull-request>` (the pull
request's texts) and `<repository-about>` (the description, the site and the topics).

**Third parties' identity in outside pull requests.** A pull request from someone outside brings commits with their
usual git identity, and the team cannot delete that ref. In the commits that hang **only** from the refs of
pull requests, the identity is not judged with the generic email rule; the list's terms are searched there,
just as in the message and in the content. In what is reachable from a branch, a tag or any other ref nothing
changes. The output says how many commits there are, and the `--json` counts them in `pullOnlyCommits`.

**Replacement refs.** Git lets you declare that an object be read instead of another (a replacement ref). `verify` builds
its clone without applying them: it reads the published object, not the one that covers it. And each replacement ref the server serves is
a finding of part (c), of category `replace-ref`, whether it covers something or not: the output locates it by its number in
`git for-each-ref`.

**A commit or a tag that cannot be read with certainty.** Each one is read in UTF-8 and, if it declares another
encoding, also in that one (what is declared may not be what is written); a 16-bit one, in both byte orders. If
the encoding cannot be read —one node cannot read, or null bytes without a declared 16-bit one—, its identity
and its message **are not taken as reviewed**: part (c) stays in «I could not look» and `verify` exits 2. The reason says
how many objects there are and which one is the first.

The output names part, category and place (file and line, or commit), **never the text found**. A path that is a
finding is not printed: if it is in `main` part (b) locates it by its number, and if not, (a') by its object. What
comes from the repo is printed sanitized (above, «What is not printed»). It refers to the repo
as «el repo de public-repos.json» (the repo of public-repos.json), without its URL: a run's log is not a private channel. It exits 1 with
findings (§«If `verify` gives 1»), even if it also could not look at something: it says both things. It exits 2 if it could not look at
any of (a) to (f) or (i); with a shallow internal clone, (f) stays in «I could not look». And it exits 0 if there are no findings in what it looked at, with what it could not measure —(g) without a token that reads
alerts, (g) or (h) without permission— listed as «NO MEDIDO» (not measured) in the output and in `notMeasured` of the `--json`, never kept quiet.
With `--strict`, any «NO MEDIDO» is 2. In a private repo —any one, whatever its plan: GitHub's
answer says so— (g) and (h) do not exist: they come out as «no aplica» (`notApplicable`), not as «NO MEDIDO», and they do not
count for `--strict`.

**The `--json` keys**, all in English; the message in Spanish goes in `message`:

- Every run: `command`, `exit` and `message`, also when it exits 0.
- `plan`: `state`, `harness` and `agentSkills` (`{ ref, sha }`), `singleRepo` (`true` if both come from a
  single internal repo, and then both `sha`s are the same; it also comes in `first` and `sync`), `warnings`, `tree`,
  `version`, `exportedTree`,
  `publicTip`, `counts` (`{ added, modified, deleted }`), `paths` (up to 50, `{ status, path }`), `pathsOmitted`,
  `pathsHidden` (how many of the listed paths are not printed), `foreign` (`{ commit, paths, absorbed, discarded }`) and
  `replacements`.
- `tree`, `version` and `exportedTree`, in `plan`, `first` and `sync`: `exportedTree` is always the tree the
  exporter left, without `version.json`. `tree` is the **final** one —that one plus `version.json`— and `version`, its number: what
  would be published (`unpublished`, `changes`) or what was published. In «sin cambios» (no changes) they are those of `main` (`version` is
  `null` if `main` went out without the file). They are `null` when the run does not get to number: «cambios ajenos sin traer» (outside changes not brought in)
  and, in `sync`, «hay una sincronización más nueva» (there is a newer sync). In `sync` on an unpublished repo they do not come: that run does not
  export.
- `first` and `sync`: `outcome` —`published` in `first`; `unpublished`, `unchanged`, `newer-sync`, `foreign-changes`,
  `synced` or `incomplete` in `sync`; `rejected` in both—. `sync` also brings what `plan` brings, and `syncTip`, `commit`,
  `pushed` and `pullRequest` (`{ number, action }`, with `action` = `created`, `updated`, `unchanged` or `closed`). With
  `incomplete`, `pullRequest` is `null` (none was left open) or brings `action` = `not-updated`, `commented` or
  `not-closed`, and `closed` lists the ones that run did manage to close. `first` brings `commit`, `tree`, `version`,
  `exportedTree`, `replacements` and `verify`, with the result of its `verify --strict`.
- `verify`: `strict`, `private`, `findings` (`{ part, category, place }`), `notMeasured`, `notApplicable` and
  `couldNotLook` (`{ part, reason }`), `looked` and `pullOnlyCommits` (a number; `null` if it could not look at the clone).
- When it stops: `exporter`, `secretShapes` (`{ file, line, rule, masked }`), `rules` (`{ missing }`), `textFindings`
  or `push`.

**The organization's lanes.** Each merge to the internal repo's `main` and each nightly push queue a run
of the publishing pipeline, and the team's Azure DevOps organization has few lanes (simultaneous
jobs): publishing competes with the nightlies and with each pull request's control. Off, the
run is expected to last about half a minute and not queue at the lock: the pipeline has not run yet, and that is not
measured (§«The publishing pipeline», «What is not measured yet»). On, a run that does not change the tree
ends in «no changes» after exporting (measured without the pipeline: between 40 seconds and a bit more than two minutes), and
runs one at a time. The exporter's exclusions are not copied into the pipeline to filter triggers: they would be
two lists that drift apart by themselves. If the lanes bother, it is measured first with the first real sync and
solved in a separate story.

## The publishing pipeline

`mirror.js` is not run by hand: the team's publishing pipeline runs it, registered
in Azure DevOps as `publicacion-espejo` (mirror publishing). That way nobody has the credential on their machine and nobody pushes to the public repo
on their own. The file does not name the target repo: it is the one in `public-repos.json`.

**When it runs**

- Every day at 09:00 UTC, after the dashboard.
- By hand, choosing the mode.

**A merge to the internal repo's `main` does not trigger it** (`trigger: none`, from shortly after the cut). Until the cut to GitHub
each merge triggered it, in bursts and without a path filter: the internal one was the source and each change had to reach the
copy. Since the cut the source is the public one, and that trigger only queued runs that ended at the guard without
doing anything (47 on 2026-10-13). Going back to writing in the internal one —the cut's rollback— is also putting back the
trigger, without a path filter: copying the exporter's exclusions into the pipeline would be two lists that drift apart by themselves.
The harness's trigger control (`scripts/ci/check-trigger-without-docs.js`) measures the products' pipelines,
which build and ask for production; this one does neither of the two things and is not on its list. Run by hand on
this YAML (`--file`) it gives 2: with `trigger: none` it has nothing to measure. It stays fixed in
`scripts/tests/trigger-without-docs.test.sh` and in the pipeline's test (below, «The contract»): whoever puts
a trigger back on it has to do it on purpose.

**The modes** (the `mode` parameter)

| `mode` | What runs | Who queues it |
|---|---|---|
| `sync` (by default) | In the daily run, `mirror.js verify --strict`. By hand, nothing: it exits 2 (there is no syncing from the internal side) | the automatic triggers |
| `verify` | `mirror.js verify --strict` | a person |
| `plan`, `first` | nothing: they exit 2. They were the rehearsal and the first publication, from when the public repo was a copy | — |

Since the cut the variables group brings direct mode (`TYCON_MIRROR_DIRECT=1`): the pipeline only verifies, and
`mirror.js` has nothing else to do any more.

The daily run is the only one that measures by itself GitHub's secret scanning alerts: the token is needed, and the
nightly bench does not have it nor should it. That is why it verifies even if the sync is stopped by an outside
change.

**With publishing off, the daily run does not verify.** It is an automatic run: it ends at its first stage
(below, «The switch»). It happens at two moments: between the repo becoming public and the switch-on, and during an
incident, while publishing is off (§«If `verify` gives 1»). In both, the alerts are measured by queuing
`mode: verify` by hand, which does not look at the switch. If nobody queues it, nobody measures them.

**The brakes, in the order they run**

1. **The first stage downloads nothing and does not touch the key.** It exits 2 if the run is not from `refs/heads/main`. It exits 2 if
   `first` or `plan` were not queued by hand.
2. **The switch.** An automatic run ends at that first stage, in green and with the notice «publicación
   apagada» (publishing off), if the variable `TYCON_MIRROR_ENABLED` is not exactly `1`. Runs by hand do not look at that variable:
   that is why the rehearsal and the first publication can be done with publishing off.
3. **A run that is off does not queue.** The second stage, the one that uses the lock and the key, only starts if the
   first said yes. That Azure does not ask for the lock for a stage that is skipped is what is expected: it is not
   measured yet (below).
4. **One run at a time.** The `publicacion-github` environment has an exclusive lock, and the runs wait in
   order: none is skipped.
5. **The commit that is published has to be in `main`.** It is checked in the clone, before downloading the key. The
   pipeline passes no commit to `mirror.js`, which exports that of its own clone: with a single internal repo, that
   commit is the one of both sources (§«A single internal repo»).
6. **No configuration by option.** `mirror.js` publishes with the files of `scripts/publishing/` of that same
   commit. The pipeline does not pass it `--allowlist`, `--replacements`, `--denied` or `--public-repos`.
7. **Sealed environment.** The two scripts that use the credential —the one that asks for the token and `mirror.js`— run with a
   closed list of variables: `PATH`, `HOME` and their own (the token's three variables for one; the temporary folder
   and the token for the other). Of everything else the step has nothing reaches them: neither another base of the API or of git
   —through there the key's signature or the token would go out to another server—, nor another location of the internal repos,
   nor node options, nor proxies or certificates. It is a list of what is allowed, not of what is forbidden: a
   variable a script starts reading tomorrow does not get there either. `PATH` and `HOME` are inherited, because without them there is no
   `node` or agent-skills. What prevents changing them when queuing is a project option; what prevents changing them
   from inside —a variable added to the group or to the pipeline's definition reaches the step before the environment
   is sealed— is the permissions (below, «What it needs in Azure DevOps»).
8. **The switch is looked at twice**: at the first stage and, again, in the step that runs `mirror.js`. That step
   repeats the first stage's brakes except the branch one, which point 5 covers. Relaunching the second stage of
   an old run does not reuse that time's «yes»: if publishing is off, the step ends in green, with
   the notice and without calling `mirror.js`. By hand it does not look at it, just like the first stage. That second look comes
   after asking for the token: a run that is turned off between one and the other does not publish, but the token was already issued. It is
   not revoked: it expires by itself, in one hour.
9. **It does not write in the internal side.** It takes a snapshot before and another after (the commit and the state of the working tree), of the
   clone and of the path where agent-skills is looked for —`~/.claude/agent-skills`, which with a single internal repo is a link
   to the same clone—; if they differ, the run stays red. The clone does not keep the Azure credential.
10. **A 1 or a 2 from `mirror.js` leaves the run red**, with its summary in the step's log. No step
    tolerates failures.
11. **Three defensive brakes**, so the run does not decide blindly or hang. If Azure does not report how
    the run was queued, the first stage exits 2, and so does the step that runs `mirror.js`. If the path where
    agent-skills is looked for is not a repo with the whole history and with `origin/main`, it exits 2 before downloading the key
    (with a single internal repo that path leads to the clone, which was already downloaded whole: the step stays while the shared
    template does not guarantee it itself). And each stage has a time cap: 5 minutes the first and 45 the
    second.

**What does not leave the run.** The token is registered as a secret before any echo, and no step leaves a trace
of what it runs. It reaches `mirror.js` through a pipe, not in an argument: any process on the
machine sees an argument. The key is a secure file, and only the step that asks for the token uses it: that step deletes it as soon as
the script came back, whether it went well or badly, and also if it is cut off in the middle. It does not wait for the end of the job. If the
key cannot be deleted, the step exits 2 **without registering the token**. The private replacements listing stays in
`mirror.js`'s temporary folder, which is deleted at the end: the pipeline uploads no artifact.

**What it needs in Azure DevOps**

- The variables group `publicacion-github`: `TYCON_MIRROR_APP_ID`, `TYCON_MIRROR_INSTALLATION_ID` and
  `TYCON_MIRROR_ENABLED`.
- The secure file `publicacion-github.private-key.pem`: the App's key (§«The App's key»).
- The `publicacion-github` environment, with its exclusive lock.
- The three authorized **only** for this pipeline. The file and the group also have branch control: they are only
  handed to a run of `refs/heads/main`. That control is the one that counts. The brake of point 1 is there so the
  run says why it ends, but a branch's YAML can be edited.
- The pipeline declares no repository of another project as a resource: the permission it had
  to read the agent-skills repo is no longer needed and can be withdrawn. That Azure stopped asking for it is looked at in its
  first run on `main` after the union.
- **When registering it**, before the first run, three more things:
  - The project has to limit the variables that can be set when queuing a run (in Azure DevOps, «Limit
    variables that can be set at queue time»): it is what protects, when queuing, `PATH` and `HOME`, which the two scripts
    of the credential inherit. Measured on 2026-10-03: the project already limits them.
  - The permission to **queue** runs of this pipeline stays only with the harness's owner, denied to the
    service accounts of the other pipelines. The reason: a run by hand of `sync` or of `first` does not look at the switch, and
    for Azure «by hand» is also a run another pipeline or the API queues.
  - Only the harness's owner can **edit** the pipeline and **administer** the variables group, the secure file
    and the environment; denied to the service accounts. The reason: a variable added to the group or to the
    pipeline's definition reaches the step before the environment is sealed, with the key and the token at hand.

**Direct mode.** Since the cut the public repo is the source, and syncing from the internal side would overwrite it.
`TYCON_MIRROR_DIRECT=1` in the variables group turns it on (or, for a run by hand, the `direct` parameter). With it:

- the daily run **does not sync**: it runs only `verify --strict --direct`, and it does so even if publishing is
  off —`TYCON_MIRROR_ENABLED` turns off publishing, not looking—;
- `mode: verify` runs the same; `sync` by hand, `first` and `plan` exit 2;
- a merge to the internal repo's `main` publishes nothing: the run ends at its first stage, in green.

The mode is read twice, like the switch: at the guard and again in the step that runs `mirror.js`.

**The notice.** Every verification that runs leaves its report in the run's temporary folder, and the step «Avisar lo
que encontró la verificación» (report what the verification found) —which runs even if the previous one failed— sends the harness's owner, through Telegram,
what it found: each place (never the text found) and what to do with it, with what has to be rotated first. **In green
it keeps quiet.** It also notifies an «I could not look», and a verification that failed without leaving a report that can be read: that is not
«clean» —nor is a 0 without a report—. And if the run **had to verify** and the verification did not leave even its
code (the previous step failed, the job's cap cut it off), it notifies anyway: that is the silence that costs the most. If there was
something to notify and the notice did not go out, the step is **red** and says so. **With the repo private**, what stayed only in the
history of `main` —which is accepted there (§«If `verify` gives 1»)— does not trigger the notice: it is counted in the step's log, and
the notice goes out only if there is something else (another finding, a secret, something nobody read —a binary without permission, a
submodule—, a part not looked at), saying how many were left aside. A notice every night for something that has no
fix stops being read. The verification does not change: it looks at the same and the run stays red. The text is built by
`scripts/ci/verify-notice.js`; `scripts/lib/tycon-telegram-notify.sh` sends it, with `TELEGRAM_BOT_TOKEN` (secret) and `TYCON_TELEGRAM_CHAT_ID` from this pipeline's variables
group. Both run with the sealed environment: the credential does not reach the one that builds the text,
and nothing but the credential and the chat (nor another base of Telegram's API) reaches the one that sends. The other nightlies
notify with a pull request; here there is no pull request to open, and what was published does not withdraw itself.

**How it is turned off and how it is turned on.** `TYCON_MIRROR_ENABLED` in the variables group: `1` turns it on, any other value
turns it off. Off, each merge still gives a run that ends at its first stage; it is expected to last about
half a minute, still not measured. Off, the daily verification does not run either (above, «The modes»). It is step 2 of
§«If `verify` gives 1».

**How it is queued by hand**

```bash
# <id>: the number of the publicacion-espejo pipeline in Azure DevOps
az pipelines run --id <id> --branch main --project tycon-claude-guides --parameters mode=plan
```

Queuing a run is the harness owner's decision. A relaunched old run does not move the pull request back:
`mirror.js` sees that the branch already brings a newer sync and ends without touching anything.

**A run in red.** The step that failed says what `mirror.js`'s code was. With 1 there are findings: an outside
change not brought in (§«Outside changes»), something the exporter does not let out, a push GitHub rejected, or `verify`'s
(§«If `verify` gives 1»). With 2 it could not: a precondition was missing or GitHub did not answer. The log says where,
never the text found.

The pipeline's own brakes say why they end, before getting to `mirror.js` (the messages are in Spanish, as the pipeline prints them):

| Message | What happened | How it ends |
|---|---|---|
| «publicación apagada: TYCON_MIRROR_ENABLED no es 1…» (publishing off: … is not 1) | an automatic run with publishing off. If it adds «la guarda la dejó pasar; al volver a mirar, está apagada» (the guard let it through; on looking again, it is off), the step that runs `mirror.js` said it | green, with a notice |
| «La publicación sólo corre desde refs/heads/main…» (publishing only runs from …) | the run is from another branch | 2 |
| «No sé cómo se encoló esta corrida (Build.Reason vacío)…» (I do not know how this run was queued) | Azure did not report the run's reason: neither the first stage nor the step that runs `mirror.js` decide blindly | 2 |
| «mode: … sólo se encola a mano» · «mode desconocido…» (only queued by hand · unknown mode) | `first` or `plan` in an automatic run, or a mode that does not exist | 2 |
| «El commit bajado del arnés … no está en main…» (the harness commit downloaded … is not in main) | the clone did not download a commit of `main` | 2 |
| «El clon de AgentSkills no tiene origin/main…» (the AgentSkills clone has no origin/main) | the path where agent-skills is looked for does not bring `origin/main` (with a single internal repo, the clone itself) | 2 |
| «No se pudo pedir el token de la App…» (the App's token could not be requested) | the token script failed; its reason is above in the log | 2 |
| «No pude borrar la llave de la App después de usarla: el token no se registra y la corrida termina acá» (I could not delete the App's key after using it: the token is not registered and the run ends here) | the key stayed on disk | 2 |
| «La corrida cambió un repo interno…» (the run changed an internal repo) | the after snapshot is not equal to the before one | 1 |

**The contract.** A test of the team repo, `mirror-pipeline.test.sh`, reads the yml and also **runs its steps**, taken out by their
`displayName`, with a fake `node` and toy repos. That is why the yml's scripts read everything from the environment and do not
carry Azure macros inside: what the test runs is, letter for letter, what Azure runs. Whoever changes a step
runs that test. It does not travel in the copy: it tests a file that stays out.

**The test fixes the yml's shape**, by closed lists: the keys of the root, of each stage and of each job, and
the steps of each job one by one, in their order and with all their keys. What it does not recognize stops: a step written
with a key other than `script:`, one step too many, a variable declared outside the root, a condition on the
token's step, an extra parameter in the template, a command to the agent that is not one of the two the yml uses. The cost is on
purpose: **adding a step, a key or a parameter to the pipeline forces touching the test's list**. Of the
two steps that use the credential it also measures which variables reach `node` —the whole list, not a sample—,
that the key does not stay on disk and that the switch is looked at again.

**What the test still does not see**: a `git` built in parts (the command's name kept in a variable);
some reading differences between its reader and python's, which with the shape fixed change no verdict;
and what Azure does with the yml (below). Before a change's first run:

```bash
bash scripts/tests/mirror-pipeline.test.sh
node scripts/ci/check-tolerant-steps.js pipelines/azure-pipelines-public-leak-check.yml
node scripts/ci/check-stage-dependencies.js pipelines/azure-pipelines-public-leak-check.yml
# against Azure, without running or queuing
bash integrations/azure-devops/scripts/validate-pipeline-in-ado.sh --project tycon-claude-guides --pipeline <id> \
  --yaml pipelines/azure-pipelines-public-leak-check.yml
```

**What is not measured yet.** The test runs the steps, not Azure. What follows is only seen in a real
run, and not all of it in the same one:

- **In the first run by hand, `mode: plan`** (a rehearsal: it writes nothing): in which folder a deployment job
  works; whether Azure strikes out the token on the same line that registers it; whether `node` and git are missing some
  variable with the sealed environment (none of the language ones is passed to them); and whether the own cleanup of the task that downloads
  the key, at the end of the job, tolerates that the key is no longer there. And, queued from another branch —the test of the branch
  control—, whether that control stops the run before the brake of point 1 (it gives red anyway, without its message).
- **In the first automatic run with publishing off** (the first merge to `main` after registering): that
  the skipped stage does not ask for the lock or the key. A run by hand does not show it: it does not look at the switch, and its
  second stage is never skipped.
- **In the first run on `main` after the union of the two repos**: that Azure no longer asks to
  authorize the other project's repository; that the shared template leaves `~/.claude/agent-skills` as a link
  to the clone, with the whole history; and that `mirror.js` says «un solo repo interno» and names a single commit.
- **When relaunching by hand the second stage of an old run**: whether the step that runs `mirror.js` reads today's value
  of the switch. The yml looks at it again there (point 8); whether it is any use depends on Azure giving it today's value.

## Outside changes

*This section is from before the cut to GitHub: today the public repo is the source and `verify` gives part (f) as «no aplica».
It stays so as to understand what was published until then.*

The internal one was the source. An **outside change** is a commit of public `main` that did not come out of a sync: each
commit of the first-parent chain of `main` that the last merged sync does not contain —a merge whose second
parent is a sync commit, or the root publication— and that is not itself a merged sync.
It appears when someone merges another pull request on GitHub or edits a file from the website.

`mirror.js` recognizes a sync commit by its shape, not by its origin: it is enough against carelessness, not
against a pull request built on purpose to look like one. That is why **on GitHub only the sync
pull request is merged**, never another; the origin check does not exist yet.

Outside changes are absorbed, not compared. One is **absorbed** when its sha appears in a
`Public-Commit:` mark of some commit of the internal history (of the harness or of agent-skills), up to the commits that are
published. The mark says that the internal side already decided what to do with that change: bring it in or discard it.

- **Not absorbed**: `plan` says `foreign-changes` and exits 1; `sync` exits 1 with «cambios ajenos sin traer» (outside changes not brought in), the sha, the
  paths and the missing mark, without pushing or opening anything; and `verify` counts it as a finding in its part (f).
- **With a shallow internal clone** it cannot be known: a mark can be in the history the clone did not bring.
  `plan` and `sync` exit 2 («no pude leer la historia», I could not read the history) and `verify` leaves part (f) in «I could not look».
- **All absorbed**: `sync` goes on as normal. The new commit has as its parent the public tip, which already contains them, and
  its tree is the export. If what was absorbed ended up different in the internal side, the pull request shows it and the public one
  becomes equal to the internal one again.

**How the mark is put by hand.** The two commands that write it, `import --commit <sha>` and
`import --commit <sha> --discard "<motivo>"` (reason), do not exist yet. Until then the mark is written by hand in a
commit of the internal side, and `sync` reads it all the same: it does not care who put it. It is the way out for when the repo is already public
and those commands do not exist yet.

- **To bring the change in**: the same change is made in the internal repo where the file lives, by the usual
  path (branch, hooks, pull request), and the commit carries the mark:

  ```bash
  git commit -m "fix: lo que arregla el cambio" --trailer "Public-Commit: <sha completo del commit público>"
  ```

- **To discard it**: an empty commit with both marks, the sha's and the reason's:

  ```bash
  git commit --allow-empty -m "chore: descarta un cambio ajeno del repo público" \
    --trailer "Public-Commit: <sha completo del commit público>" \
    --trailer "Public-Commit-Discarded: <motivo, en una línea>"
  ```

  (The messages and placeholders are in Spanish as the team writes them: what the change fixes; discards an outside change from the public repo; the full sha of the public commit; the reason, on one line.)

  The next sync undoes it in the public repo: the pull request shows the rollback.

Five cautions. `mirror.js` looks for the mark in any line of the message: it has to go **alone on its line** and with
the **full** sha (the short one does not count); `--trailer` leaves it like that, and also as a git trailer. The discard one goes in
the **same commit** as the sha's (in `--json` it comes out as `discarded`). The mark counts when its commit is in the
history that is published: merged into the internal side's `main`. One mark goes for each outside commit, with its sha. And putting the
mark without bringing the change in **is** discarding it: the public one ends up equal to the internal one again, so the discard is
written with its reason.

What avoids getting here: on GitHub no pull request that is not the sync one is merged. A contribution
from outside goes into the internal side and comes back through the sync; the command that brings it in (`import`) does not exist yet either.

## If `verify` gives 1

First, which part gave 1 (the output names it). Two are not a name or a published secret, and they have their own
way out: (g), an open secret scanning alert (§«Test alerts on GitHub»; if the secret is real,
it goes on here), and (h), the private vulnerability reporting off, which is turned on in the repo's configuration. Parts
(f), (i) and (j) no longer give 1: with the public repo as the source they do not run (§«Publishing»).

The others —(a) to (e), and (k), (l) and (m)— say that in what was published there is something the private list does not let out: a
real name, an email or a secret, in the content, in a path, in the history, in the identity or the message of a
commit, in a text of the repo, or in a release, a pull request, an issue or a comment.

**Each finding says what to do**, on the line below its place (and in the notice that arrives through Telegram). It depends
on how far what was found got, not on what it is:

| How far it got | What is done |
|---|---|
| It is a secret, wherever it is | **It is rotated first**: published, it is taken as compromised. Then, whatever its row says |
| It hangs only from a branch or from a tag | That branch or that tag is deleted: with that it stops being served |
| It is in a release (its title, its notes, an attachment) | The release is deleted, or the attachment |
| It reached `main` | It is removed, and the purge is also requested from GitHub's support |
| It is in a pull request —in its commits, its title, its body— | The pull request is closed and its branch deleted, and the purge is also requested: the pull request's reference keeps serving it even if the branch is gone |
| It is in an issue or a comment | It is deleted or corrected, and the purge is also requested: GitHub keeps the edit history |
| It is in the description, a topic, a label or a milestone | It is corrected in the repo's configuration |

What else is done depends on whether the repo is already public:

**With the repo private: it is never recreated**. What escaped is fixed in the
internal side and leaves what was published with the next sync; in the private repo's history it stays, and that is accepted.
If what escaped is a secret (a key, a token, a password), the secret is rotated: the repo is not touched.
No story, task or review asks to recreate it because of something already published. While the repo is private, the
«what to do» line of each finding says this same thing —it does not ask for the purge, which is for what is already public— and the Telegram
notice counts separately what stayed only in the history of `main`.

**It is recreated only once: when making it public.** What is public is born empty, without the private one's history (the open
cut goes without history), and `first` is run with the internal side already clean. A repo
with previous history or one that gave 1 is never made public.

Recreating it has **two steps that are not obvious** (measured in a run of the publishing pipeline):

1. **The App is left uninstalled.** It is installed only in that repo; on deleting it, GitHub removes the whole installation
   from the organization (the installation's page gives 404 and `orgs/<org>/installations` returns zero). The pipeline fails
   at «Pedir el token de la App» (request the App's token) with «la API contestó 404 al pedir el token (se esperaba 201)» (the API answered 404 when asking for the token; 201 was expected). **The organization's
   owner** reinstalls it, from the App's page → «Install» → «Only select repositories» → the recreated repo. A person's
   `gh` token cannot do it: adding a repo to an installation asks for another kind of credential.
2. **The new installation brings another number.** It has to be set in `TYCON_MIRROR_INSTALLATION_ID` of the variables group
   `publicacion-github` (it is read with `gh api orgs/<org>/installations`). The App's key and `TYCON_MIRROR_APP_ID` do not
   change.

Then, in this order: `mode: plan` by hand (it has to say «no publicado», not published; it checks the token and the export without
writing anything) and only then `mode: first`. Before deleting the repo it is worth checking that the owner is available for
step 1: without them, publishing stays stopped.

**With the repo public**, in this order:

1. If what was found is a secret, **it is revoked first** with its provider. Published, it is already compromised.
2. Publishing is turned off: `TYCON_MIRROR_ENABLED=0` in the publishing pipeline's variables (with any
   value that is not `1`, the automatic runs end at their first stage: §«The publishing pipeline»).
   Off, the daily verification does not run either: while it lasts, `verify` is queued by hand (`mode: verify`).
3. Nobody merges the open sync pull request.
4. It is fixed in the internal side, by the usual path.
5. **The harness's owner** decides, between the two ways out there are: creating the repo again —the issues, the
   stars and the pull requests are lost— or asking GitHub to purge its copies.

If what was found is the **name of a path** the list learned after it was published, the internal side's fix —deleting it
or renaming it— reaches the public repo with a sync, which removes it from `main` without naming it (§«Publishing», «A
path whose name has to be hidden»). The name is still in the history, and part (a') keeps saying it: the decision of
step 5 is needed all the same.

Two cases of part (c) have their own way out. A **replacement ref** (category `replace-ref`) is deleted from the
public repo —whoever administers it deletes it—, and `verify` goes back to 0: what was published did not change, it only stopped being covered. And
a commit or a tag with an **encoding that cannot be read** does not give 1 but 2 («I could not look»): `verify`
stays at 2 until that object is no longer reachable from some ref.

The public history **is not rewritten**: `main`'s ruleset forbids the force push, and a copy someone already
downloaded is not withdrawn. That is why the filter is what runs before pushing (§«Publishing», «Pushing is publishing») and
`verify` looks at what GitHub serves, with its whole history.

## Test alerts on GitHub

GitHub scans public repos looking for values with the shape of a provider's secret (a key, a token), and it does not
read the team's list of exceptions (`permitidos`). In a private repo on the free plan it does not scan: the first
scan arrives when making it public, which has no way back. The harness's tests seed values like that on purpose, to
test that something is detected or masked.

- **What avoids it**: the provider secret-shape control of `plan`, `first` and `sync` (§«Publishing»),
  which accepts no exceptions. A test value **is built in parts** —two literals joined, so that no
  line of the file brings the whole value—, and at run time it gives the same.
- **If an alert shows up anyway because of a test value**: on GitHub, in the repo's security tab, the
  secret scanning alert is opened and closed with the reason «used in tests» and a comment. A person with
  permission on the repo does it, not the App (its permission on the alerts is read-only). Then the value is built in
  parts in the internal side, so the next sync does not carry it whole.
- **Part (g) of `verify` counts only the open alerts**: one closed as «used in tests» stops counting. Without
  a token that reads alerts, (g) comes out «NO MEDIDO», never «clean».
- **If GitHub rejects a `sync` push** because of its protection against secrets: `sync` exits 1 with GitHub's message,
  names the file GitHub cites and does not retry. The value is built in parts in the internal side and the next sync
  comes out clean.
- **If the secret is real**, it is not a test alert: it is revoked first, and §«If `verify` gives 1» follows.

## How the public name is changed

The public repo's name is provisional. Publishing reads it from a single place:
`public-repos.json`, which does not travel in the copy. Changing it is three steps, in this order:

1. **Rename the repo on GitHub.** GitHub redirects the old URL for git and for the API, and the App's installation
   follows the repo: meanwhile the sync keeps working.
2. **Change the line of `public-repos.json`**, in a commit of the internal side.
3. **Update the guides that name it** in prose.

For publishing, changing it **touches no code**: `mirror.js` and `github-app-token.js` read it with `readPublicRepo()`
of `export.js`, and the papers write it with the `{{public-org}}` and `{{public-repo}}` placeholders (§«The papers»). The
published copy recognizes itself by its remote (`scripts/lib/harness-repo.js`), not by its name. It is tested by
`Mirror_RenamePublicRepo_OnlyTheFileChanges` of `scripts/tests/mirror.test.js`: with only that line changed, `plan`,
`sync` and the token request point to the new repo.

That the name does not slip into another place is looked after by `MirrorPipeline_PublicNameOnlyInOneFile`, of
`mirror-pipeline.test.sh`: it walks everything versioned in the internal side that is not prose —everything
except the `.md` files and the binaries, not a list of extensions— and stops if some file brings it. With a single internal
repo it is one pass, which already brings `agents/`, `skills/` and `packs/`; with two repos, one per repo. No file
brings it written as the repo's address. Twelve that already brought it as the product's label or as the name of a folder
—the installer, its tests, the front page's, two files of the clean machine test and a planning
comment— are declared there as an exception, each one with its reason. The prose that can name it is that of
the `.md` files: a versioned `.txt` or `.html` cannot.
With the new name those exceptions stop being needed and the test warns about it, without stopping: removing them is still
pending. Until then, changing the name asks for a fourth step:
a test of the team repo compares the file against the name written in it, and it has to be changed
there too.

## The App's key

Publishing's credential is a GitHub App of the organization, not anyone's personal token: the App opens the pull request,
and that is why a person can approve it (nobody approves their own pull request). The App is installed
only in the public repo, with the permissions the sync uses: content, pull requests and workflows (write),
and metadata, administration, secret scanning alerts and issues (read). The issues one belongs to the verification:
without it it cannot read the list of pull requests and issues or their timeline.

An App does not have a fixed token: it has a **private key**. With it `scripts/publishing/github-app-token.js` asks
GitHub, once per run, for an installation token limited to the repo in `public-repos.json` and to those permissions, which
expires by itself in one hour. It asks for them **by name**: a permission added to the App does not reach the run until
it is also added to that script's list (and one added to the App in excess, neither). It reads `TYCON_MIRROR_APP_ID`,
`TYCON_MIRROR_INSTALLATION_ID` and `TYCON_MIRROR_APP_KEY_FILE` (the
key's file) and, with `TYCON_MIRROR_API_URL`, another base of the API (unencrypted only towards the machine itself, for
the tests). It prints the token alone, on standard output, so whoever calls it captures it and registers it as a
secret; every failure exits 2 with the reason, without the key or the token. `mirror.js` receives it in `TYCON_MIRROR_TOKEN`.

The key is kept in a single place, as an Azure DevOps secure file, and no copy stays on any machine; only
the publishing pipeline uses it, and only from `main`: the secure file is called
`publicacion-github.private-key.pem`. What follows is what is already known; the full, rehearsed procedure
is not written yet.

- **Where it is revoked**: on GitHub, in the App's configuration, the private keys section: the key is deleted. Without
  it no new tokens are requested, and the ones already issued expire by themselves.
- **How it is rotated**: a new key is generated in the App, the secure file is replaced with it and only then is the
  old one deleted.
- **What is reviewed in the public repo if it leaked**: the branches, the tags, the releases and the
  workflow changes `mirror.js` did not make (what the sync writes is `mirror/sync` and its pull request, nothing else), and
  `verify` is run.
- **Before giving someone write permission on the harness's `main`**, it is reviewed who has it: whoever can
  change the publishing pipeline on `main` can use the credential and what they push reaches
  the machines that follow the «up to date» channel («Pushing is installing»).

## The brake before publishing

When the harness is maintained directly in its public repo, **a pushed branch is already public**: before any pull request
or merge, and with no way back (deleting the branch does not delete the commits; they stay reachable by their identifier and, if there was a
pull request, by the pull request's ref). The exporter and its detector stop being in the middle. What remains before publishing
is this brake, in three places that share a script (`scripts/hooks/public-push-guard.js`):

| Half | When it runs | What it looks at |
|---|---|---|
| git's `pre-push` | On every `git push`, with any tool | Each new commit of the push |
| The `gh` brake | Before each command of an agent session | The text a `gh` publishes without pushing |
| The validation step | In the validation of each pull request, always | Each commit of the pull request, its branch, its title and its body |

**Which remote is public.** Every one that is not Azure DevOps's or a local folder (a folder is followed to its
`origin`). It is decided with the address git passes to the hook, never with `origin`, and an address that cannot be read
is public: comparing against «the public repo» would let through an ssh alias, a loose address or an own copy.
Only a **harness push** is looked at, and it is one by any of three signals: the working tree brings
`scripts/install-tycon-hooks.sh`, what is pushed brings it (a harness branch pushed while standing on another, or from a repo
without a working tree), or the remote is a repo the harness declares its own. In any other push, and towards a remote
that is not public, it behaves exactly as without the brake, without reading the list and without a line.

**What the `pre-push` looks at**, in each commit that remote does not have yet —not in the net difference: a commit that
puts in a name and another that removes it leave the name in the history—. «What it already has» comes from the remote tip
git reports and from **what the remote itself answers** (the brake asks it on every push). The
tracking branches are not used: they do not keep which repo they came from, and after re-pointing a clone to the public repo they were still
those of the previous repo. If the remote does not answer —the brake waits 20 seconds and asks for no keys—, everything is looked at.

- the content and the path of each file the commit adds or changes, with the **full detector** (the terms of
  the list, and the patterns that need no list: secrets, emails, machine paths). A binary without permission, a
  symbolic link and a submodule count as «unread»;
- the message, and the author and the committer: the name against the list, and the email has to be a GitHub `noreply`
  (`…@users.noreply.github.com`, or `noreply@github.com` as the committer of a merge made on GitHub);
- the name of the branch or the tag; in an annotated tag, also the name it declares, its message and who signed it;
- a pull request number in a message or in a branch name (the shape is defined by `scripts/publishing/internal-history.js`;
  the harness's story numbers pass). That shape asks for a space before the number and a branch name has no
  spaces: the name is also looked at with the separators turned into spaces (`arreglo/pr-123` counts). A
  pull request of the public repo does not count —the subject with which GitHub merges, «Merge pull request #N from …», names one—: the control
  asks the remote being pushed to (in a range or in a `gh`, GitHub's `origin`) and, if it does not answer, it counts. If
  that control is not in the harness that runs, the numbers are not measured and the brake says so;
- an extra header in a commit (the mark a merge embeds): it is text that is published with it;
- the **forbidden paths**: `.engram/`, `specs/`, `tasks/`, `inbox/` _(del repo del equipo; no está en esta copia)_, `.advisors/`, `.dashboard/`, and the ones the private
  list adds in `forbiddenPaths`;
- that the ref is a branch or a tag: a note, a half-done stash or what `--mirror` publishes do not go out.

In a merge what counts is what comes from none of its parents: what it brings from the other branch was already looked at in its commits, or
is already published. Deleting a remote ref publishes nothing and passes.

**Where the list comes from**, in order: `TYCON_PUBLISH_DENYLIST` (a file) · the maintenance clone the machine
declares (`harness.js config set paths.maintainers <carpeta>`, folder) · the clone the machine maintains (`paths.maintained`) ·
the harness the brake runs from. **Never the tree being pushed** (not even if the machine declares that tree as its
clone): the branch would choose which list it is looked at with. The first two are a declaration: declared and without a
list is «I could not look», even if there is another one further down. On a machine **with the profile of the team that maintains the
harness** the list is mandatory: without a list, it does not go out. Without a profile and without a list —someone from outside with their copy— it runs what
needs no list, and says so in one line. The same with the profile of **another organization**: the private list is not
given to anyone outside, and demanding it would leave them unable to ever push.

The owner team is recognized by the `team-repos.json` of the **installed** profile (next to `team-profile.json`, in the harness
that runs the brake) when it declares `maintainers`, the maintenance repo where the list lives. Never that of the tree
being pushed: a tree that brings a profile does not change which organization the machine belongs to. When in doubt it is the owner
team and the list is mandatory: without `team-repos.json` (a local profile, a half-done installation), unreadable, of a
shape the brake does not know, or with the harness that runs the brake inside the tree being pushed.

**Declaring anything is almost never needed.** On the maintainer's machine, the internal clone is already declared as the
one the machine maintains (`paths.maintained`) and the brake finds the list there. `paths.maintainers` is for when
that clone stops bringing it (after the cut, when the one maintained is the public one), and from then on it does more
than give the list: see «The maintainer's machine», below. When saving any key,
`harness.js config set` asks the configuration's readers first —this harness's and, in the machine's real account,
the copy the production brake has installed in `/opt/tycon`—: if one that accepted today's file
rejects the new one, it writes nothing and says who. One that already rejected it, or that could not be asked, does not stop: it is
written and a warning is given. The production brake's copy is only updated by reinstalling it, with its own
installer: with an old one, the new key is not saved until it is reinstalled, and meanwhile
the list is declared with `TYCON_PUBLISH_DENYLIST` in the terminal's profile. Why: a key
saved without the reader knowing it leaves the machine's configuration invalid.

**When it does not go out**, and with what code: `1` there are findings · `2` I could not look (without the list, an object that cannot be
read, the time cap of 120 seconds —`TYCON_PUBLIC_PUSH_LIMIT_MS` changes it; expired, it does not go out—, git's lines
malformed or that could not be read, the pull request numbers control broken). «I could not look» is never green. The output
says **where** —file and line, «el mensaje del commit X» (the message of commit X), «la ref nº N del empuje» (ref no. N of the push)— and the category; never the text
found, nor a path or a branch name that are themselves the finding.

**How to get out of a false stop.** With an exception with a reason in the private list (`permitidos`), as in the
exporter (§«The detector's exceptions»). There is no variable that turns the brake off, and the ones that say where the
list and the brake come from (`TYCON_PUBLISH_DENYLIST`, `TYCON_GUIDES_DIR`, `TYCON_HOME`) belong to the tests: the session's brake
does not let a `push` or a `gh` that publishes run with one of them on the same line; nor with the ones that take away git's
hooks folder (`HOME`, `GIT_CONFIG_GLOBAL`, `-c core.hooksPath=…`). If what was stopped is real, it is
removed from the branch's **history**, not just from the tip; and a secret that reached a commit is taken as compromised: it is rotated.

**Why the installer sets it up.** With a global hooks folder (`core.hooksPath`), git ignores each repo's `.githooks/`:
nobody would call a repo's `pre-push`. The installer leaves `scripts/hooks/git-pre-push-global.sh` as the
`pre-push` of that folder, so it runs from any clone, also a freshly made one. The `pre-push` the person already
had moves to `pre-push.local` and runs first, with the same input; if it rejects, it rejects (and if it is there and cannot be
run, it is said). The dispatcher calls the **installed** harness's brake, not that of the tree being pushed: a branch is not
judged with its own version of the brake. And it decides nothing else: whether the remote is public and whether the push is the harness's
the brake decides. Only if the brake cannot be run (the script is missing, `node` is missing) does it decide, and the push goes out
only towards what is clearly not public, or when nothing says it is the harness's. `.githooks/pre-push` does the
same in a clone with its own hooks folder; without the harness installed it lends the dispatcher its own tree's brake
(with an argument, not with a variable).

**The `gh` brake.** A pull request, a comment or a release created with `gh` publish text without going through `git push`.
Every `gh` that is not on the closed list of **read** commands (`view`, `list`, `status`, `checks`, `diff`, `checkout`,
`download`, `clone`, `gh api` with `GET`, a GraphQL query, and the groups that publish no text; the list lives in
`integrations/github/scripts/command-reader.js`) and that points to the harness's public repo —because it runs in a clone with a
public remote, or because it names it with `--repo`, `GH_REPO` or the `gh api` path— is reviewed: each option value
(except what chooses something that already exists: the repo, the base branch, a commit),
each file it reads (`--body-file`, `--notes-file`, `--input`, `campo=@archivo`, field=@file) and each file it uploads, with its
name. What the terminal builds before running cannot be read, and what cannot be read does not go out: a
`$(…)` substitution, a variable, standard input, the editor, the web. Nor a `gh` that publishes passed as text to a
terminal (`bash -c "gh …"`, `iex "gh …"`, `cmd /c`, `eval`, `ssh`; through a pipe or in a block; kept in a
variable on the same line), nor the code of a line that runs it given to an interpreter (`python3 -c
'os.system("gh …")'`, `node -e`, `ruby -e 'system "gh …"'`): the `gh` is run directly. A read `gh` run in those ways passes. The same text given to another program —`git commit -m "… gh pr create …"`, a `grep`, a `sed`— is data
and passes.

**What it covers and what it does not.** The `gh` brake covers the accident, not the evasion. It reads the command line: it does not see a `gh`
inside a script that line runs, nor one built in pieces inside a text, nor a program that is not a terminal
and runs an option of its own (a git alias that starts with `!`). Nor a `gh` typed in a terminal, nor GitHub's
website. All of that is looked at afterwards by the verification of what was published, and on the server's side by the repo's protections.

**When it is not known which repo it goes to**, it is looked at anyway, as if it went to the public one: a `cd` to a variable, to a folder that
is not there or with a wildcard, or inside a subshell, a repo in a variable, `GH_REPO` set in a way the brake does not follow (as PowerShell sets it), a
GraphQL mutation. A clean text passes; one with a finding does not. Only what is known to go to another repo is not looked at.

**A file is looked at if the `gh` runs alone.** The file is read before the command runs: if another command on the
same line can write it (`echo … > cuerpo.md && gh pr create --body-file cuerpo.md`), what was looked at is not what
is published, and it does not go out. The form that is read:

```bash
# el texto en un archivo escrito antes, en otra llamada
gh pr create --title "feat: el título" --body-file cuerpo.md
# o el bloque con el delimitador entre comillas
gh pr create --title "feat: el título" --body "$(cat <<'EOF'
El cuerpo, tal cual.
EOF
)"
```

(The comments say: the text in a file written before, in another call; or the block with the delimiter in quotes. «El cuerpo, tal cual» is «the body, as is».)

It is a brake of the agent's session: a `gh` typed in a terminal, GitHub's website or another tool do not go through
it. That is looked at by the verification of what was published, at night (§«If `verify` gives 1»).

**On Windows, today**, the `gh` brake stops when the assistant launches the hook through Git's bash, which is the usual. If
it launches it through PowerShell, it warns and does not stop: PowerShell does not return the program's exit code. It happens to all
the brakes that stop by exit code; it is declared in `scripts/tests/windows/known-gaps.json` and is closed with
the way of registering the hooks that does not depend on the shell.

**In the validation of each pull request.** The two halves above run on the machine of whoever writes; a pull request
opened from another machine, or with the brake skipped, arrives anyway. That is why the validation runs the same brake, in its
range mode (`public-push-guard.js range --base <commit> --head <commit> …`), in the job that runs **always**
—also with documentation only—: each commit the pull request adds to its target branch, the branch's name, and the title and
the body, which `scripts/ci/pr-texts.js` brings from GitHub's API. Unlike the `pre-push`:

- **the list is always mandatory**: it comes from the private repo to a temporary folder of that job —never to an
  artifact, which anyone downloads— and the step deletes it at the end. Without a list, red; and without the internal-history
  control (the pull request numbers one), too;
- **it does not stop publishing, it stops the merge**: a pull request's branch is already public. That is why it says what to do, in order:
  close the pull request, delete the branch and ask GitHub's support for the purge; and a secret is rotated first;
- if the title and the body cannot be read, red. In a run that is not a pull request's (by hand, on a branch) the
  commits and the branch are looked at, and the brake says there was no title or body;
- in a pull request, **without its branch's name it is also red**: that name appears on the pull request's page. The last
  line of the brake says what it looked at (`branch=`, `title=`, `body=`, each one 0 or 1) and the step only gives green if it matches
  what it asked it to look at;
- **the clone has to bring the whole history**: in a shallow one the pull request's missing commits cannot be
  looked at, and that is «I could not look», not «clean». And a submodule is always said, even if the
  tree's own `.gitmodules` asks git to ignore it;
- with the own repo on Azure —the internal one, which is not published as is— the step says «no aplica» (does not apply) and does not judge. With
  any other provider, it judges.

The run's notice carries fixed text and the count; the place of each finding goes in the step's log. A limit:
the step runs the pull request's own brake, because the YAML that calls it also belongs to the pull request. What that lets through
the verification of what was published looks at, at night.

**How to know whether it is set up.** `node scripts/hooks/public-push-guard.js status` says whether the `pre-push` git runs is
the harness's and has execute permission, where the list comes from, whether it can be read, whether it is up to date and whether the
pull request numbers are measured; it exits `1` if something is missing. `harness.js doctor` says the same as data or as a notice —never in red, and
during an installation or an update it does not look at it: a red there would stop the updates of every machine that
does not have the brake, and the installation does not call git—, looking at the **global** hooks folder, not that of the repo one
is standing in.

**If the list is behind, the brake warns.** The list is read from a clone's disk, and a clone nobody fetches
gets old: an exception already published is not in the list being read, and the brake stops what already had permission. The
notice is built with three measures: whether the file on disk is the one of the remote main branch as that clone knows it
(it covers a clone standing on a working branch and a list edited by hand), how many days since it was fetched (it warns
past three), and —only when pushing, which already goes out to the network— whether the remote has commits the clone did not bring. It comes out in the
push, whether it passes or stops, in `status` (with `status --fetch` it asks the remote) and in `doctor` (`doctor --fetch`). It is a
notice: it never changes the verdict or the exit code. It carries only counts —how many commits, how many days— and the
clone's folder; never the subject of a commit or the name of a branch of the private repo. What it does not see: without network and without
anyone having fetched the clone, only the age.

**The global hooks folder.** The brake runs because git has as its global hooks folder the one the installer
fills. If git points to another —another tool's, an old one—, the installer fills its own and no harness hook
runs. Both installers say so, with both paths and the command to point it, and they tell apart a folder that does not
exist and one that cannot be compared (relative, or with a Unix shape on Windows). They do not change it by themselves.

### The maintainer's machine

Whoever maintains the harness works in a clone of the public repo, which brings nothing private: neither the list, nor the
harness's configuration for its own repo, nor the memory. All of that lives in a private clone, and the machine says which one
it is:

```bash
node scripts/setup/harness.js config set paths.maintainers <carpeta del clon privado>
```

(`<carpeta del clon privado>` is the private clone's folder.)

With that key set:

- **The harness's repos are recognized by their remote**, also when the harness that runs is an installed version (which
  is not a clone and has no remote of its own). The remote of the declared clone counts, and with it what the harness declares as
  its public repo. On that machine, in every clone of those repos —whatever folder it is in— the
  controls that exclude the harness's repos stop running: the gate that demands a story or a lane, the retrospectives log and
  the unpushed-work notice. Without the key, the folder's name decides, as always. By hand:
  `node scripts/lib/harness-repo.js <carpeta>` says what it decided and where each identity came from.
- **The merge of a clone of the public repo finds its configuration.** `merge.mode` and `merge.check` are read from what is
  committed on the private clone's remote main branch (not from its working tree: it does not depend on which branch it is on
  or on loose edits). For the public repo, not finding it exits 2 with the reason: it never ends in a direct
  push. `merge-pr.js plan` says where it read from (`configFrom`).
- **The commit's names brake looks with the machine's list.** In a clone of the public repo the tree brings no list,
  and everything that is committed is published as is: there is no exporter to remove anything. The brake looks for the list in the
  same places as the brake before publishing, never in the tree being committed, and looks at what the commit adds
  in any file. Only names: secrets, emails, binaries and links are looked at by the brake when pushing. Declared and
  without a list is «I could not look» and the commit is not created; undeclared, on a team machine it says so in one line and
  lets it through.
- **The memory is not exported when committing in the public repo**: it travels with the next commit made in the private clone
  (`guides/integrations/engram-workflow.md`, «Fin de sesión», end of session).

`doctor` names the declared clone, warns if the folder is not there or is not the root of a clone, and warns when a machine
that maintains (`paths.maintained`) has not declared `paths.maintainers` yet.

## State

- **The exporter**: both copies go out with the detector at zero and without a single client name in identifiers;
  the core's installs and starts clean and passes its own tests, and bizuit overlays the core.
- **The names**: the names brake runs when committing and in the harness's pull request, and the thermometer has its
  ceiling at 0 (§«The core without names»).
- **Publishing**: `mirror.js` (`plan`, `first`, `sync` and `verify`), `github-app-token.js`, the numbered version and
  the single internal repo are tested without network, against toy repos and a toy API. The first real sync
  from the single repo is left for the republishing.
- **The brake in the pull request and the night's verification**: the validation of each pull request runs the publishing
  brake in its range mode, and `verify` also looks at the releases, the pull requests, the issues and the comments.
  Tested without network, against toy repos and a toy API: the first real run on the public repo is missing.
- **What does not exist yet**: `import` and the copy's own remote (§«Outside changes»).
