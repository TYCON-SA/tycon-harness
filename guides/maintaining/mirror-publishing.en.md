# Publishing with a mirror: the exporter

In Spanish: [mirror-publishing.md](mirror-publishing.md).

> Script: `scripts/publishing/export.js`. Tests: `scripts/tests/export.test.js` (fake repos and configurations).

## What it is and what it is not

The public repo is the harness's source: what is written there is what goes out. Until the cut to GitHub the harness
was published with a **mirror**: the internal repos were the source, and on each publication the exporter built a
public copy. That copy is no longer built: asking the exporter for it (`--output`) exits 2 saying so.

The exporter stayed as a **control**. `--explain` classifies the first level of each source, and the classification
(`whatShips`) is used as a library by the new-names brake, the internal-history control, the maintenance repo's split
and the installer. It publishes nothing, it has no remote and it calls no service. What is already published is
reviewed by `verify` (§«Publishing»), and what is pushed is looked at by the brake before publishing (§«The brake
before publishing»).

The two internal repos of before —the harness and `agent-skills`— are a single one today, and the classification still
reads it as two sources split by path: `agents/**`, `skills/**`, `packs/**` and `.tycon/post-commit-ignore` belong to
`agent-skills`, and everything else to `arnes`. Where this guide says «Repo», it is the source.

## How it is run

```bash
# the first level of each source classified, the fixed exclusions and the transformations (writes nothing)
node scripts/publishing/export.js --explain [--json] [--harness <ref>] [--agent-skills <ref>]
```

- Both refs are `origin/main` by default. The repos are located as in the rest of the harness: `TYCON_GUIDES_DIR`
  (or the clone where the script lives) and `TYCON_SKILLS_DIR` (or `~/.claude/agent-skills`). If the harness's commit
  is from the single repo, both sources come from that commit and the other clone is not looked for.
- The configuration is the one in `scripts/publishing/`: `allowlist.json` (public), `replacements.json` and
  `denylist.json` (**private**). The tests pass others with `--allowlist`, `--replacements` and `--denied`. The
  private ones do not travel: a clone of the public repo does not have them, and `--explain` exits 2 until they are
  passed with `--denied` and `--replacements` (on the maintainer's machine, the ones in the team repo's clone).
- **Exit**: `0` classified; an unclassified entry or a fixed exclusion that no longer covers any file come out marked
  with 🛑 · `2` it could not classify (a broken configuration, a ref that is not a commit, a repo that is not there) or
  it was asked for a copy. «I could not look» is never «clean».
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

(The italic note «_(del repo del equipo; no está en esta copia)_» means «from the team repo; not in this copy»; it is
written in Spanish.)

«Repo» is the source: the two are parts of one same repo, split by path (above, «What it is and what it is not»). That
is why agent-skills no longer brings a `.gitignore` or a `README.md` of its own —the repo's is the one in the harness's
row—, and of `.tycon/` it gets one file: `post-commit-ignore`. The commit controls (`.githooks/pre-commit` and
`.githooks/pre-commit-checks`) belong to the harness.

A stack's packs do not go in the core: a repo that does not declare `packs:` activates the ones `packs.default` says
(in this order: `TYCON_PACKS_DEFAULT`, the team profile and the machine's file; with nobody, none). In this key the team
profile wins over the machine's file.

`skills/tycon-create-story` and `skills/tycon-create-epics` go out: they are BMAD's (MIT), modified by the team, and
travel with their original `LICENSE` and a `NOTICE.md` of what changed (the repo's license is Apache-2.0). Bizuit's SDD
skill is deprecated and is not published (its two suites go with it). The third-party skills are not listed:
agent-skills does not version them (§«The third-party skills»).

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

The classification does not only say which files go out: it also says with what content. What describes something
that does not travel is adapted by deterministic, named transformations; the full list, with what each one does, is
printed by `--explain`. The ones that weigh most in what the names brake and the internal-history control look at:

| Transformation | What it does |
|---|---|
| `revisores-de-paquete` | A pack's reviewer goes out whole or does not go out: no surface of a reviewer that a `packs/*/pack.json` declares goes in the core (its `.md`, its Codex translations, its bench case). |
| `manifiesto-codex` · `linea-base-banco` · `catalogo-de-reglas` | The files that mix reviewers lose the entry or the section of the ones that do not go out. |
| `suites-json` · `suite-parts-json` · `suites-y-casos-fuera` | The entry in `suites.json` (and the one in `suite-parts.json`) of every suite that does not travel goes with it; the ones declared in `suitesOutside` or `casesOutside` go out together with their entry. |
| `vaciar` · `sinteticos` · `public-texts` | A key declared in `empty` is left empty; a file declared in `synthetic` is its synthetic; an exact text in `publicTexts` becomes its public version. |
| `internal-blocks` | The text of the internal blocks of the `.md` files goes out. |

The JSON files are edited in place, without re-serializing them: the one-line arrays and the indentation stay as they
were.

## The replacements

`replacements.json` (private) has one pair per real one: its category (the one in `denylist.json`), its **forms**
—each spelling with its own anonymous one and the same case, `AcmeCorp`→`ClienteA`, `ACME`→`CLIENTEA`,
`acmecorp`→`clientea`— and, optionally, `anonimoProsa` («Cliente A»), for the `.md` files. When the exporter built the
copy, the table covered what escaped. Today the names brake reads it: it shows next to each finding what it would
cover it with (§«The core without names») and it requires a pair for each term of the list. An invalid table (two real
ones with the same anonymous one, a brand as a loose word, an invented category, a form without an anonymous one) is
an «I could not look», and it stops. The detector looks at the same variants the table reaches —another case, inside
an identifier, a client of several parts written apart—, with the same functions of `detector.js`.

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

The controls that looked at the built copy —the links, the README's paths, the attributions, the compilation— no
longer run: there is no copy. What remains is the ones the classification shares with the names brake:

- **Glued names**: the word boundary lets `<Term>Project` through, and since the detector uses the same boundary, a
  glued name would pass both. The terms with `palabra: true` are searched as the prefix of an identifier and, the ones
  that do not tell case apart, in any position, in the content **and in the paths**. A glued one that **has to stay**
  (the functional name of a site that carries a repo's name glued to it) is declared in `permitidos` with its file and
  the whole identifier; with the exception of another file, or with another identifier in the same one, it keeps
  stopping. In a path there is no exception.
- **The harness's list of clients**: they are the `cliente` terms of the deny list, and each one needs its pair in the
  table.

## The papers

What a public repo needs lives in its place in the repo, with the name already set, and the allowlist takes each one
with an «in» of the core:

- `LICENSE` (Apache License 2.0, the ASF's canonical text) and `NOTICE` (holder, trademarks and one `* <path>` line
  for each derived work, with its origin, its license and its copyright).
- `README.md` (English) and `README.es.md` (Spanish): the front page. The index of guides each session loads is
  `INDEX.md`.
- `.github/CONTRIBUTING.md`, `.github/CODE_OF_CONDUCT.md`, `.github/SECURITY.md` and `.github/workflows/ci.yml`
  (§«The public CI»).
- `scripts/setup/public-remotes.json`: the list of public remotes,
  `{ "remotes": ["https://github.com/<organization>/<repo>"] }`. With it the installation program recognizes a clone of
  the public repo and knows from which repo it downloads the published version.
- `scripts/setup/get-harness.sh` and `scripts/setup/get-harness.ps1`: the front page's entry scripts (the
  `install:script` block), with the public repo's address already set.

The two names brakes look at them as at any file that is published.

## The internal history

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
like the nightly)
· with `--range`, `spanish-names.js --range` · with `--clean-machine`, `clean-machine.test.sh` in its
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

The internal mode, which built both copies with the exporter, is no longer used: the exporter does not build copies. The public mode is the one that measures.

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

## The core without names

**The rule**: what is published —code, tests, guides, rules catalog, reviewers' instructions, steps and commands— is
written without real names. Tests and examples use **neutral names** (`acme` or «Cliente A» for a client,
`acme-sql.database.windows.net` for a server, `example.com` for a domain, «the dev» for a person); a real case lives
with its name only in the team repo (it is not published).

**A neutral name does not give away the real one**: it does not keep its initial, nor its suffix, nor its exact
length, nor a word of its own, nor the client's line of business. A table, a process, a project or an example class
is a whole new name, never «new prefix + real name»; and an example list does not follow the real one either one by
one or in the same order. The invented names of the replacements table are **not** used to write something new: each
one corresponds to a real one, and the table only covers what was left written. Why: the list of names can give zero
and what is published bring internal data the list does not see.

**What the list sees of each term**: there is no need to write each form. The detector derives from each term its
split forms —with a hyphen, an underscore, glued or `%20`; with or without an accent; in singular and in plural; the
host without its dots; split with quotes, concatenated or across two lines— and an acronym glued with its own
uppercase spelling. An exact-case term (`mayusculas`) is a name and is not split in a sentence: `QuickReview` does not
forbid «quick review». Each pattern of the list declares the samples it has to see (`ve`) and the ones it must not
(`noVe`), and a test runs them; `internal-data-leftovers.test.js` sweeps the same forms with a synthetic list.

**The brake** (`scripts/publishing/new-names.js`, in the pre-commit): a commit that puts a name of a client, a person,
a server or a machine into a file that is published **is not created**. It looks at the net, not the added: per file,
a category and text that appears more times after than before (in a merge, more than in any of the parents), so
touching up, moving or renaming what already had the name does not stop. It looks at what is published as it is
published (the exporter's classification, `whatShips`), the names glued to an identifier and the path of a new file,
and it reads the index git passes to the hook. It also stops a term of `denylist.json` without its pair in
`replacements.json`, a new unclassified top-level folder and the names ceiling going up without a new term.

**How to get out**, in the order the message says it: (a) a neutral name, or a generic subject («a client», «an
internal server»); the message shows next to each finding what the table would cover it with if it stayed, but that
invented name is not for writing it; (b) if it is a case, the rule and its why without the name (the case lives in the
team's incident log); (c) only if a person decides it and in a separate commit, an `out` with a reason or an
exact-value exception in `permitidos`. An exception that travels in the same commit as the name that needs it stops
all the same.

**When it does not look and says so**: «I could not look» (the list cannot be read, git fails, the classification
throws) stops; turned off with `TYCON_NEW_NAMES=0` it passes and says so on each commit. In a clone without the list
and without the team profile it stays quiet: there is no list there by design (on the maintainer's machine, it looks
for it where the machine declares it: §«The maintainer's machine»). Each commit that had something to look at leaves
a line of counts —never a found text— in `~/.claude/.tycon-pipeline/new-names.jsonl` and in the brakes record (brake
`new-names`).

**The names ceiling**: `scripts/publishing/names-ceiling.json` keeps, per package, how many real names what is
published still has. It is at 0 in both packages and the brake of each commit guards it: it only goes down, except in
the commit that teaches a name to the list. The list (`denylist.json`) is the control —the brake and the detector look
with it—; the table (`replacements.json`) is the net.

### The names of internal repos and projects

What is published does not name the team's or the platform's internal repos or projects: from outside they lead
nowhere, and they say with whom and on what the team works. Each occurrence falls into one of three classes:

- **(a) A repo or a project of the team** — it is rewritten at the source: «a repo of the team», «the plugins
  framework repo». A test datum that needs a name uses a neutral one with the same property (the same name in two
  cases, a project with `%20`).
- **(b) The name of a public product of the platform** — it stays: it is the brand (the forms product, the dashboard,
  the processes server over MCP, `bizuit-bpmn-mcp`). Named as a repo, it is rewritten all the same.
- **(c) A functional use** — it stays, declared: the name of the plugins host's site on each server carries the
  framework repo's name glued to it, and it has an exception in `permitidos` with its file and the whole identifier.

It also holds for the installation's files (a comment of the installer, a hook's label). The names brake guards it: it
does not let a new mention in.

### The examples with real code

An example does not carry names from a product's code: its components, hooks, services, screens, stories and files do
not name the client, but they give away whoever has the code. They are all invented:

- **A neutral, even vocabulary**: orders, articles, delivery notes, labels and branches of a generic «Acme». Within a
  bench case, its reviewer and its test, the same real identifier has the same neutral one.
- **Each real one, a different neutral one that does not give it away** (below, «The invented names»).
- **The source is rewritten; the list stays as a net.** Each real identifier is a term of the deny list —exact-case,
  and it also holds glued to another word— with its pair in the table. The names brake does not let one into a commit.
- **The pipeline's toy stories** (`skills/tycon-pipeline/scripts/tests/fixtures/stories/`) are invented, not trimmed
  stories of a product: they keep the shape their test measures, pinned in `stories-shape.json`.

A generic name that also exists as a file in some product (`ErrorBoundary`, `access_token`, `playwright.config`) gives
nobody away and is not a term: it would force declaring each ordinary use as an exception.

### The invented names

An invented name cannot look like the real one it covers. Measured with the rule below: 80 pairs out of 217 (clients,
people, machines and examples) brought an invented one that looked alike.

- **The rule.** An invented name does not keep from the real one the initial, the exact length or a word of four
  letters or more, and two real ones do not share an invented one. The invented one's neutral prefix (`acme`,
  `globex`, `demo`, `sample`), what both forms bring alike by convention (`use…`, `I…`) and a **structural** word,
  which names the kind of thing and not the thing (`Repository`, `Service`, `Backend`, `Tests`…), do not count.
- **The test.** A test of the team repo measures the whole table; a pair that does not comply comes out named by its
  number and its category, never by its value. It does not travel (it reads the private table), and it exits 2 —«I
  could not measure»—, never a green, if the table is missing or if there is no pair to measure.
- **After a mass rename** each old name is searched **without boundaries and without telling case apart**, and what
  remains is read: the rename script does not see the name written another way (all uppercase, glued to another word,
  with `%20`).
- **The old ones do not come back.** The old invented names went into the deny list as **patterns**
  (`inventado-viejo-…`), one per name, and not as terms: a term asks for its pair, and an old → new pair would make two
  real ones share an invented one.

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

*This section is from before the cut to GitHub: it pins what the first publication took, when there was exporting and
syncing. Today the exporter does not build the copy, `plan`, `first` and `sync` exit 2 and `verify` gives part (i) as
«not applicable» (§«Publishing»).*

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
  `mirror/sync` already bring. The commit's tree, and its `Mirror-Tree` trailer, is the final one: that of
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

## Publishing

Until the cut to GitHub, `scripts/publishing/mirror.js` took the exporter's copy to the public repo and absorbed the
outside changes (`plan`, `first` and `sync`). Since the cut the public repo is the **source**: there is no copy to take,
and those three subcommands exit 2 saying they no longer exist.

`verify` remains: it clones what is published and reviews it with the private list, with its whole history. The repo
it reviews is the one in `public-repos.json` —the only place with its name—, read with `readPublicRepo()` of
`export.js`. It is tested without network against a fake repo (`scripts/tests/mirror.test.js`) and its pipeline runs
it (§«The publishing pipeline»).

```bash
# what is published, against the private list (without a token it reviews what is public)
node scripts/publishing/mirror.js verify [--json] [--strict] [--report <file>] [--denied <f>] [--public-repos <f>]
```

**Pushing is installing.** The public repo's two branches are the two installation channels: `mirror/sync` is the
«up to date» channel (`latest`) and `main` the «stable» one (`stable`). Whoever can push to those branches reaches the
machines that follow the channel (§«The App's key»).

**What `verify` looks at.** It clones the whole repo, with **all the refs the server serves** —branches, tags, the
pull requests' ones and any other—, and reviews with the detector and the private list, everything at zero. When in
doubt it looks at more: what is not looked at comes out as clean.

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

**With the public repo as the source**, the parts that compared what is published with the internal side —(f), (i)
and (j)— no longer have anything to compare against, and the report always gives them as «not applicable». The
`--direct` option, which used to turn them off, is still accepted and changes nothing.

**Parts (k), (l) and (m)** are what is published that is not git: what a `gh` typed in a terminal or GitHub's web
publish without going through any brake of the machine. They are read through the API, and each list **to its last
page**. A page or an element that could not be read leaves its part at «I could not look», and the others are looked
at all the same. Left out, knowingly, are the discussions and the wiki: the repo does not use them and they are turned
off in its configuration.

**The identity with GitHub's `noreply` email is not a finding** in part (c): it is the identity with which one writes
in the public repo, and the same one the brake demands when pushing (§«The brake before publishing»). What is still
looked at against the list is the name one signs with and the account that goes inside that email. In the commits that
hang **only** from the pull request refs of someone from outside, the identity is not judged with the generic email
rule; the list's terms are searched there.

**How it ends.** The output names part, category and place (file and line, or commit), **never the found text**, and
it refers to the repo as «el repo de public-repos.json» (the repo of public-repos.json), without its URL. It exits 1
with findings (§«If `verify` gives 1»), even if it also could not look at something: it says both things. It exits 2 if
it could not look at some part. And it exits 0 if there are no findings in what it looked at, with what it could not
measure —(g) without a token that reads alerts, (g) or (h) without permission— listed as «NO MEDIDO» (not measured),
never kept quiet. With `--strict`, any «NO MEDIDO» is 2. In a private repo (g) and (h) do not exist: they come out as
«not applicable» and do not count for `--strict`.

**The report: `--report <file>`** leaves in a file the same as `--json` —the verdict, each place with what has to be
done, what could not be looked at; never the found text—, also if `verify` stopped before looking at anything. The
pipeline builds its notice from there. The `--json` keys are in English (`command`, `exit`, `message`, `strict`,
`direct`, `private`, `findings`, `notMeasured`, `notApplicable`, `couldNotLook`, `looked`, `pullOnlyCommits`); the message in
Spanish goes in `message`.

## The publishing pipeline

`mirror.js` is not run by hand: the team's publishing pipeline runs it, registered in Azure DevOps as
`public-leak-check` (until 2026-10-13 it was called `publicacion-espejo`). That way nobody has the credential on their machine. The file does not name the destination
repo: it is the one in `public-repos.json`.

**When it runs**: every day at 09:00 UTC, after the dashboard, and by hand. A merge to `main` of the internal repo does
not trigger it (`trigger: none`): since the cut the source is the public repo. `scripts/tests/trigger-without-docs.test.sh`
and the pipeline's test (below, «The contract») pin it: whoever puts a trigger back on it has to do it on purpose.

**The direct mode.** Since the cut the variables group carries `TYCON_MIRROR_DIRECT=1` (for a run by hand, the
`direct` parameter): the public repo is the source, and the pipeline only verifies.

| `mode` | What runs | Who queues it |
|---|---|---|
| `sync` (default) | In the daily run, `mirror.js verify --strict --direct`. By hand, nothing: it exits 2 | the daily run |
| `verify` | `mirror.js verify --strict --direct` | a person |
| `plan`, `first` | nothing: they exit 2. They were the rehearsal and the first publication, from when the public repo was a copy | — |

The verification does not depend on the switch: with the direct mode it runs even if `TYCON_MIRROR_ENABLED` is not
`1`, because turning publishing off does not turn looking off. The daily run is the only one that measures GitHub's
secret-scanning alerts on its own: it needs the token, and the nightly bench does not have it and must not have it.

**The brakes, in the order they run**

1. **The first stage downloads nothing and does not touch the key.** It exits 2 if the run is not from
   `refs/heads/main`, if Azure does not report how it was queued (it does not decide blind) or if the mode does not run
   with the direct mode.
2. **One run at a time.** The `publicacion-github` environment has an exclusive lock, and the runs wait in order.
3. **The downloaded commit has to be on `main`**, and that is checked before downloading the key. `mirror.js` uses the
   configuration in `scripts/publishing/` of that same commit: the pipeline does not pass it `--denied` or
   `--public-repos`.
4. **Sealed environment.** The two scripts that use the credential —the one that requests the token and `mirror.js`—
   run with a closed list of variables: `PATH`, `HOME` and their own. Nothing else the step has reaches them (no other
   API or git base, no node options, no proxies). It is a list of what is allowed, not of what is forbidden.
5. **The mode is looked at twice**: in the first stage and again in the step that runs `mirror.js`.
6. **It does not write on the internal side.** It takes a photo of the clone before and another after; if they differ,
   the run turns red.
7. **A 1 or a 2 from `mirror.js` leaves the run red**, with its summary in the step's log. Each stage has a time
   limit: 5 minutes the first and 90 the second.

**What does not leave the run.** The token is registered as a secret before any echo, and it reaches `mirror.js`
through a pipe, not in an argument. The key is a secure file, and the step that requests the token deletes it as soon
as the script returned, whether it went well or badly; if it cannot be deleted, the step exits 2 **without registering
the token**. The pipeline uploads no artifact.

**What it needs in Azure DevOps**

- The variables group `publicacion-github`: `TYCON_MIRROR_APP_ID`, `TYCON_MIRROR_INSTALLATION_ID`,
  `TYCON_MIRROR_ENABLED` and `TYCON_MIRROR_DIRECT`.
- The secure file `publicacion-github.private-key.pem`: the App's key (§«The App's key»).
- The `publicacion-github` environment, with its exclusive lock.
- The three authorized **only** for this pipeline, and the file and the group with a branch control: they are handed
  only to a run of `refs/heads/main`. That control is the one that counts: a branch's YAML can be edited.
- The project limits the variables that can be set at queue time (that is how it protects `PATH` and `HOME`). Queuing
  this pipeline, editing it and administering the group, the secure file and the environment are left only to the
  harness's owner, denied to the service accounts: a variable added to the group reaches the step before the
  environment is sealed.

**The notice.** Every verification that runs leaves its report in the run's temporary folder, and the step «Avisar lo
que encontró la verificación» (notify what the verification found) —which runs even if the previous one failed— sends
the harness's owner, through Telegram, what it found: each place (never the found text) and what to do with it, with
what has to be rotated first. **In green it stays quiet.** It also notifies an «I could not look» and a verification
that did not leave a report that can be read; if there was something to notify and the notice did not go out, the step
is **red** and says so. **With the repo private**, what stayed only in the history of `main` —which is accepted there
(§«If `verify` gives 1»)— does not trigger the notice: it is counted in the step's log. The text is built by
`scripts/ci/verify-notice.js`; it is sent by `scripts/lib/tycon-telegram-notify.sh`, with `TELEGRAM_BOT_TOKEN`
(secret) and `TYCON_TELEGRAM_CHAT_ID` from the variables group, both with the sealed environment.

**How it is queued by hand**

```bash
# <id>: the number of the public-leak-check pipeline in Azure DevOps
az pipelines run --id <id> --branch main --project <harness-project> --parameters mode=verify
```

Queuing a run is decided by the harness's owner.

**A run in red.** The step that failed says `mirror.js`'s code: with 1 there are findings from `verify` (§«If
`verify` gives 1»); with 2 it could not (a precondition was missing or GitHub did not answer). The log says where,
never the found text. The pipeline's own brakes say why they end before reaching `mirror.js`: «La publicación sólo
corre desde refs/heads/main…» (publishing only runs from refs/heads/main), «No sé cómo se encoló esta ejecución
(Build.Reason vacío)…» (I do not know how this run was queued), «modo directo: el público es la fuente y no se
sincroniza desde lo interno…» (direct mode: the public repo is the source), «No se pudo pedir el token de la App…» (the
App's token could not be requested) and «La ejecución cambió un repo interno…» (the run changed an internal repo).

**The contract.** A test of the team repo, `mirror-pipeline.test.sh`, reads the yml and also **runs its steps**,
taken by their `displayName`, with a fake `node` and toy repos: what the test runs is, letter by letter, what Azure
runs. It pins the yml's shape by closed lists —the keys and the steps, one by one—, so **adding a step, a key or a
parameter forces touching the test's list**. Whoever changes a step runs that test. It does not travel: it tests a file
that is not published.

## Outside changes

*This section is from before the cut to GitHub: today the public repo is the source and `verify` gives part (f) as
«not applicable».*

When the internal side was the source, an **outside change** was a commit on the public `main` that did not come from
a sync: someone merged another pull request on GitHub or edited a file from the web. The sync demanded it be
**absorbed**, with a `Public-Commit: <full sha>` mark in a commit of the internal side: the same change brought over,
or an empty commit with also `Public-Commit-Discarded: <reason>` to discard it. Unabsorbed, `sync` exited 1 without
pushing anything. Today there is no sync: a commit written directly on the public `main` is not an outside change.

## If `verify` gives 1

First, which part gave 1 (the output names it). Two are not a published name or secret, and have their own way out:
(g), an open alert of the secret scanning (§«Test alerts on GitHub»; if the secret is real, it continues here), and
(h), the private vulnerability reporting turned off, which is turned on in the repo's configuration. Parts (f), (i)
and (j) no longer give 1: with the public repo as the source they do not run (§«Publishing»).

The rest say that in what is published there is something the private list does not let out: a real name, an email or
a secret, in the content, in a path, in the history, in the identity or the message of a commit, in a text of the
repo, or in a release, a pull request, an issue or a comment. **Each finding says what to do**, on the line below its
place (and in the notice that arrives through Telegram). It depends on how far what was found got, not on what it is:

| How far it got | What is done |
|---|---|
| It is a secret, wherever it is | **It is rotated first**: published, it is taken as compromised. Then, whatever its row says |
| It hangs only from a branch or from a tag | That branch or that tag is deleted: with that it stops being served |
| It is in a release (its title, its notes, an attachment) | The release is deleted, or the attachment |
| It reached `main` | It is removed, and the purge is also requested from GitHub's support |
| It is in a pull request —in its commits, its title, its body— | The pull request is closed and its branch deleted, and the purge is also requested: the pull request's reference keeps serving it even if the branch is gone |
| It is in an issue or a comment | It is deleted or corrected, and the purge is also requested: GitHub keeps the edit history |
| It is in the description, a topic, a label or a milestone | It is corrected in the repo's configuration |

**With the repo private: it is never recreated.** What escaped is fixed by the usual path and leaves `main`; in the
private repo's history it stays, and that is accepted. If it is a secret (a key, a token, a password), it is rotated:
the repo is not touched. While the repo is private, the «what to do» line of each finding does not ask for the purge,
which is for what is already public, and the Telegram notice counts separately what stayed only in the history of
`main`.

**With the repo public**, in this order:

1. If what was found is a secret, **it is revoked first** with its provider. Published, it is already compromised.
2. Nobody merges to `main` until it is fixed. The pipeline publishes nothing, so there is nothing to turn off:
   `TYCON_MIRROR_ENABLED` does not change what it does with the direct mode, and the daily verification keeps running.
3. It is fixed by the usual path: branch, pull request and review.
4. **The harness's owner** decides, between the two ways out there are: creating the repo again —the issues, the
   stars and the pull requests are lost— or asking GitHub to purge its copies.

Two cases of part (c) have their own way out. A **replacement ref** (category `replace-ref`) is deleted from the
public repo —whoever administers it deletes it—, and `verify` goes back to 0: what was published did not change, it
only stopped being covered. And a commit or a tag with an **encoding that cannot be read** does not give 1 but 2 («I
could not look»): `verify` stays at 2 until that object is no longer reachable from some ref.

The public history **is not rewritten**: `main`'s ruleset forbids the force push, and a copy someone already
downloaded is not withdrawn. That is why the filter is what runs before pushing (§«The brake before publishing») and
`verify` looks at what GitHub serves, with its whole history.

## Test alerts on GitHub

GitHub scans the public repos looking for values shaped like a provider's secret (a key, a token), and it does not
read the team's list of exceptions (`permitidos`). The harness's tests plant values like that on purpose, to test that
something is detected or masked.

- **What avoids it**: a test value **is built in parts** —two literals joined, so that no line of the file brings the
  whole value—, and at run time it gives the same.
- **If an alert for a test value shows up anyway**: in the repo's security tab the secret-scanning alert is closed
  with the reason «used in tests» and a comment. A person with permission on the repo does it, not the App (its
  permission on the alerts is read-only). Then the value is built in parts.
- **Part (g) of `verify` counts only the open alerts**: one closed as «used in tests» stops counting. Without a token
  that reads alerts, (g) comes out «NO MEDIDO», never «clean».
- **If the secret is real**, it is not a test alert: it is revoked first, and §«If `verify` gives 1» follows.

## How the public name is changed

Publishing reads the public repo's name from a single place: `public-repos.json`, which does not travel. Changing it is
three steps, in this order:

1. **Rename the repo on GitHub.** GitHub redirects the old URL for git and for the API, and the App's installation
   follows the repo.
2. **Change the line of `public-repos.json`**, in a commit of the team repo.
3. **Update what has it written in the public repo**: the list of remotes and the entry scripts (§«The papers»), and
   the guides that name it in prose.

`mirror.js` and `github-app-token.js` read it with `readPublicRepo()` of `export.js`: changing it does not touch their
code. That the name does not slip into another file of the team repo is guarded by a test of that repo
(`mirror-pipeline.test.sh`), with its exceptions declared, each one with its reason; changing the name asks for
changing it there too.

## The App's key

The verification's credential is a GitHub App of the organization, not anyone's personal token. It is installed only
in the public repo. It reads what `verify` looks at —metadata, administration, secret-scanning alerts and issues— and
keeps the write permissions the sync used: contents, pull requests and workflows.

An App does not have a fixed token: it has a **private key**. With it `scripts/publishing/github-app-token.js` asks
GitHub, once per run, for an installation token limited to the repo of `public-repos.json` and to the read permissions
`verify` uses: the write access the App keeps does not reach the run. The token expires on its own in an hour, and the
verification does not renew it: it fits in that hour because the reviews of the pull requests are read in batches. It asks for them **by name**: a permission added to the App does not reach the run
until it is also added to that script's list. It reads `TYCON_MIRROR_APP_ID`, `TYCON_MIRROR_INSTALLATION_ID` and
`TYCON_MIRROR_APP_KEY_FILE` (the key's file); every failure exits 2 with the reason, without the key or the token.
`mirror.js` receives it in `TYCON_MIRROR_TOKEN`.

The key is kept in a single place, as an Azure DevOps secure file (`publicacion-github.private-key.pem`), and no copy
stays on any machine; only the publishing pipeline uses it, and only from `main`.

- **Where it is revoked**: on GitHub, in the App's configuration, private keys section: the key is deleted. Without it
  no new tokens are requested, and the ones already issued expire on their own.
- **How it is rotated**: a new key is generated in the App, the secure file is replaced with it and only then the old
  one is deleted.
- **If it leaked**: the branches, the tags, the releases and the workflow changes are reviewed in the public repo, and
  `verify` is run.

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

**Writing files through the API is a push, and it stops.** A call that writes a file on a branch —the contents API
(`PUT` or `DELETE` on `repos/<o>/<r>/contents/…`), the git data API (`git/blobs`, `git/trees`, `git/commits`) or the
`createCommitOnBranch` mutation— leaves a commit in the repo without `git push`. The push's rules (this brake on each
new commit and the repo's ones) run on local commits, and that one never was: it always stops, whatever the text says,
when it goes to the harness's public repo or it is not known where it goes. It also stops with a path or a query that
the terminal builds or that cannot be read. Reading through the API (`GET`, a GraphQL query) passes. The path is the
usual one: the change in a local copy, a commit and `git push`. Moving a branch (`git/refs`) is another form: the
session's brake that asks for the signature to skip the CI looks at it.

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

**On Windows, today**, the `gh` brake stops all the same whether the assistant launches the hook through Git's bash or
through PowerShell, like all the brakes that run before a tool: they answer with a JSON, which does not depend on the
console. The exception is a brake written in bash on a machine without the harness's own Node (T-1666). The ones that
run when the turn closes and the ones that run after a tool, launched through PowerShell, only warn: they are
declared, with their date, in `scripts/tests/windows/known-gaps.json`.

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

- **The exporter**: it no longer builds the copy. `--explain` and the classification the commit brakes use remain.
- **The names**: the names brake runs on commit, and the names ceiling is at 0 (§«The core without names»).
- **Publishing**: the public repo is the source. `mirror.js verify` and `github-app-token.js` are tested without
  network, against toy repos and a toy API, and their pipeline runs the verification every day.
- **The brake before publishing**: it runs on each `git push`, before each `gh` of an agent's session and in the
  validation of each pull request (§«The brake before publishing»).
