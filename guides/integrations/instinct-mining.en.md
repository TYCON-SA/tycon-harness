# instinct-mining — what the team repeats, turned into rules

In Spanish: [instinct-mining.md](instinct-mining.md).

**What for**: the harness learns from the whole team's work, without depending on the agent remembering to save
something to memory. What several machines repeat is proposed as a rule, a person approves it on the organization site
and every machine gets it.

Inspired by [ECC continuous-learning-v2](https://github.com/affaan-m/ECC/blob/main/skills/continuous-learning-v2/SKILL.md),
adapted to the harness.

---

## The path, in five steps

```
1. GRABA       cada máquina, en cada herramienta, una línea saneada         integrations/instincts/scripts/instinct-observe.js
                     │  (local: tycon-observations/<AAAA-MM>.jsonl)
                     ▼
2. SUBE        un día cerrado por vez, sólo lo de la organización            scripts/instincts/instinct-upload.js
                     │  (al buzón de la organización, con la subida del arranque)
                     ▼
3. PROPONE     la noche de la organización cuenta lo que se repite           scripts/instincts/instinct-nightly.js
                     │  y el modelo de la noche redacta cada propuesta       scripts/instincts/instinct-model.js
                     │  (inbox/instincts/propuestas/ del repo de operaciones)  pipelines/operations/instinct-proposals.yml
                     ▼
4. DECIDE      quien mantiene aprueba o rechaza en la pestaña Aprendizajes   scripts/site/tabs/learnings.js
                     │
                     ▼
5. RECIBE      la regla aprobada llega a cada máquina con la actualización   packs/<paquete>/claude-md-blocks/team-learnings.md
```

No machine calls a model to propose: the organization's nightly processes build the proposals once, with what every
machine uploads.

---

## 1. Records: the team profile turns it on

The recorder is `integrations/instincts/scripts/instinct-observe.js`, an integration you turn on and off. The harness
installer registers it on Mac, Linux and Windows, in Claude Code and in Codex; Python is not needed. It records only with
the `instincts` integration turned on:

- **For the team, the profile turns it on** (`integrations.instincts: true` in `team-profile.json`) and it reaches each
  machine with the update.
- **On one machine**, `TYCON_INSTINCTS=0` (or `~/.tycon/config.json`) turns it off, and `TYCON_INSTINCTS=1` turns it on
  for testing.
- **The old variables decide nothing.** `TYCON_INSTINCT_MINING` and `TYCON_INSTINCT_OBSERVER` no longer turn on or
  launch anything.

It runs in the background: it does not slow down the tool. It records one line per tool in
`tycon-observations/<AAAA-MM>.jsonl`, in the machine's folder for loose logs (`TYCON_INSTINCT_OBS_DIR` changes it). Each
line has `ts`, `session_id` (8 characters), `tool`, `project`, `summary` (what the tool received, sanitized) and
`status`. It also has `repo` (the repo folder relative to the repos root, or to home if it is outside) and `origin` (the
host and the organization of the `origin` remote, without the repo name or credentials). The four Azure forms give
`dev.azure.com/<org>`, and GitHub gives `github.com/<dueño>`. Outside a repo, both are `null`.

With the integration turned on, the first session on each machine says once what is recorded, where it is uploaded and
how to opt out. It leaves a stamp (`instincts-notice.json`, in the harness state folder). If a machine still has
`TYCON_INSTINCT_MINING=1` or `TYCON_INSTINCT_OBSERVER=1` with the integration off, the notice says once that those
variables no longer turn anything on.

If the recorder fails (unreadable event, folder without permission, full disk), it exits 0 without writing to the
screen. It writes the reason in `instinct-observe.errors.log`, next to what was recorded (100 KB cap).

### The sanitizing

What is recorded does not leave the machine without going through here, and the sanitizing runs the same even if it
never uploads:

| Pattern | What remains |
|---|---|
| `/Users/<user>/...` (the person's folder, absolute) | `$HOME/...` |
| `api_key=`, `token=`, `password=` or `bearer=` followed by a value, and their variants | `<clave>=[REDACTED]` |
| `sk-XXXXXXXXXX` (16 characters or more) | `[REDACTED-SK]` |
| `ghp_XXXXXXXXXX` (16 characters or more) | `[REDACTED-GHP]` |
| More than 500 characters | cut with `...` |
| `sig=XXXX` (the signature of an Azure link) | covered |
| Credentials in a URL (`https://usuario:clave@`), `-u usuario:clave`, `Authorization: …` | covered |
| What the tool receives names `/clients/` | the line is not recorded |
| Tool outside the list (MCP ones included) | `summary` is `null`: only its name travels |

On Windows, the command of the `PowerShell` tool is recorded and sanitized the same as the `Bash` one. To look at what is
recorded before turning the integration on for the whole team, turn it on on one machine (`TYCON_INSTINCTS=1`), work
for a while and read the month's file: there must be no secrets or absolute paths.

## 2. Uploads to the organization's mailbox

With the organization's mailbox configured, the upload at each startup (`scripts/metrics/upload-runs.js`) also sends one
compressed file per closed day (in universal time), starting on the day of the notice.
`scripts/instincts/instinct-upload.js` builds it:

- **Only the organization's.** It uploads the line whose `origin` is the profile's organization (`ado.org`). A line
  from GitHub, from another organization, without a repo or that names `/clients/` does not go out. It is counted by
  reason in the day's coverage.
- **Six fields.** `ts`, `session_id`, `tool`, `repo`, `summary` and `status`: neither the project nor the remote.
- **Neither what came before the notice nor the current day.** On the day of the notice, only what was recorded after
  the time of the notice is uploaded.
- **Without overwriting.** Each day goes to `<carpeta>/instincts/v<versión>/<día>.jsonl.gz`. A day already uploaded is
  not sent again. If a line arrived late, the whole day is uploaded with another version. A cut halfway does not leave
  the day as uploaded.
- **With a cap.** A day over 5 MB compressed is uploaded up to the cap, and the coverage says so (`truncado`).
- **«Could not» is not «nothing».** Without `ado.org` in the profile, or with unreadable recordings, the coverage says
  `no_medido` with the reason.

A machine with the integration turned on and no mailbox (without the key, or with `mailbox` off) records anyway, but
uploads nothing. It says so once at startup, and again only if that changes.

The download (`scripts/metrics/download-runs.js`) brings the days only with `--instincts`, the newest version of each.
The dashboard's nightly process and the site do not download them: they count them in `omitidos`.

## 3. Proposes: the organization's nightly processes

The team's proposals are built every night, at 02:00 UTC, by the organization's pipeline
`pipelines/operations/instinct-proposals.yml`, which runs `scripts/instincts/instinct-nightly.js`. How that pipeline is
installed, with its connection to the mailbox and the model's key, is in `pipelines/operations/README.md`.

- **It downloads the instinct days from the mailbox** (`download-runs.js` with `--instincts`) and decides by their
  state: if it cannot read the mailbox, or there is no day at all, the report comes out «no medido» (not measured) and
  nothing is proposed.
- **It counts, without a model, what repeats across the team** in the last 60 days: the same repo, the same tool and the
  same 60 characters of the summary, 3 times or more. It counts people, not machines: the person of a machine is the
  owner its `place.json` in the mailbox declares, so two machines of the same person count as one. With 2 people or
  more it is a **team** proposal; with a single one, a **one-person** proposal, which the tab shows apart as «good for
  everyone?» and, if approved, becomes a team rule. New one-person proposals do not go through the team drafting: the
  model looks at them apart, up to 30 per night with the most repeated first, and says whether it is a good idea even
  though a single person saw it. A good one stays in analysis, marked «to review» with the reason, and is drafted another
  night; the others are discarded with the reason. The ones that do not get in, or that the model did not answer, wait.
  People and machines are counted, never named: the email does not leave the night, and a machine with no readable
  owner counts as one person.
- **It leaves out the noise**, before choosing what to write, with five rules: a count with no lesson (a tool that does
  not record content), a work, temporary or harness state folder, a path from a single machine, a rule for a single
  project that the project did not ask for, and what is
  done in a harness repo or with its tools (the repos `team-repos.json` declares, the harness place and its own folder):
  that is the work of whoever maintains it, not a team rule. What is filtered is counted in the report and does not take a slot in the
  cap.
- **The nightly model writes each proposal**: the one the organization chooses once on the site for the whole night
  (`models.nightly`): the access (subscription, API key or local), the provider (Anthropic, OpenAI or Ollama) and the
  model. It writes in the language of the team's answers (`response.language` in the profile; without a fixed one, in
  Spanish). There is a single key, the secret pipeline variable `NIGHTLY_MODEL_KEY`: with the Anthropic subscription it
  holds the token from `claude setup-token`; with an API key, that key; local needs no key. The call is the single one of
  the night, `scripts/lib/nightly-call.js` (the finding cards and the office topics use it too), and the key never shows
  up in what is written. Which combinations exist and how to move from the old form: `guides/organization-site.en.md`,
  the «nightly process» row. At most 20 per night, first the
  ones waiting without wording and then the new ones. What the model writes goes through a review against what was
  already decided and the harness catalog, and through the recorder's sanitizing.
- **A new proposal is born written** or discarded with its reason, in `inbox/instincts/propuestas/<huella>.json` in the
  operations repo. What did not make it (because of the cap, without a model, without a key or with the model down) waits
  without a file for another night, and the report counts it by cause. What a person decided is not proposed again
  or touched.
- **It recommends approving or rejecting each one**, with its reason, in
  `.dashboard/instincts/recomendaciones.json`. What falls under a rule is recommended for rejection without calling the
  model; the model recommends the rest, up to 30 per night, in a call separate from the one that writes.
- **Only what it recommends approving reaches a person**, as `pendiente` (pending). What it recommends rejecting becomes
  `descartada` (discarded), kept with its reason, and is not proposed again; if it came from a single person and two
  people repeat it later, it is looked at again. What still lacks its rule or its recommendation stays `en_analisis` (in
  analysis): the tab does not show it, but says how many there are. If it stops repeating before it has its rule, it is discarded, and
  comes back if it repeats again. A model failure never discards: that proposal waits
  for another night.
- **A project asks for its own rules** with its name in `proyectos-con-reglas.json`, in the instincts mailbox folder of
  the operations repo (`{ "proyectos": ["<nombre de la carpeta del repo>"] }`), by pull request. What the nightly
  processes had discarded for it because of that rule is analyzed again.
- **The nightly report** stays in `.dashboard/instincts/` of the operations repo, with the tokens the model provider
  reported.
- **The morning summary** adds the line «aprendizajes: …» (learnings: …) with the new proposals and those waiting for
  a decision, and warns if something was left without wording for lack of a model, of a key or because of a failure.

## 4. Decides: the site's Learnings tab

The team's proposals are decided in the **Learnings** tab of the organization site, only for maintainers
(`guides/organization-site.en.md`, «Learnings»: what it shows and the two write identities it needs). Approving confirms
the text of the rule, in one line. Rejecting asks for a reason. Both decisions stay in the proposal's file, by pull
request to the operations repo, and the nightly processes do not propose them again.

**The operations repo must be readable only by maintainers.** The proposals live there: what repeats in each machine's
work, sanitized but not meant for the whole team. In Azure DevOps, the devs group (`Readers`) with read denied on that
repo; in GitHub, a private repo with access only for maintainers.

## 5. Receives: the rule reaches each machine

On approval, a pull request to the profile repo adds the rule to the `packs/<paquete>/claude-md-blocks/team-learnings.md`
block of a pack the organization already has. Each team machine gets it in its `CLAUDE.md` (and in Codex's `AGENTS.md`)
with the next update, with no manual steps.

---

## What it takes to turn it on

| Piece | Who | Where it is explained |
|---|---|---|
| `integrations.instincts: true` in the team profile | a maintainer, by pull request to the profile repo | this file, step 1 |
| The organization's mailbox, with its key | a maintainer | `guides/organization-site.en.md`, the runs mailbox |
| The nightly pipeline, with its connection to the mailbox and the model's key as a secret variable | a maintainer | `pipelines/operations/README.md` |
| The nightly model chosen (`models.nightly`) | a maintainer, on the site | `guides/organization-site.en.md` |
| The site with the two write identities (profile and operations) | a maintainer | `guides/organization-site.en.md`, «Learnings» |

To see whether a machine has the integration turned on and where the value comes from:
`node scripts/lib/tycon-config.js explain`.

## Cost

| Piece | Cost |
|---|---|
| The recorder | nothing: it uses no model and writes to the local disk |
| The upload | one compressed file per closed day, with the startup upload that already exists |
| The nightly processes | the calls to the organization's nightly model: up to 20 wordings and 30 recommendations per night; the report notes the tokens |

## Environment variables

| Variable | Default value | What it does |
|---|---|---|
| `TYCON_INSTINCTS` | whatever the profile says | `=0` turns the recorder off on this machine; `=1` turns it on for testing |
| `TYCON_INSTINCT_OBS_DIR` | `tycon-observations/` in the loose logs folder | where the recorder records |
| `TYCON_INSTINCT_MINING`, `TYCON_INSTINCT_OBSERVER` | — | they no longer do anything: the startup notice says so once |

---

## The old proposals and `/tycon-instincts`

Until the organization's nightly processes, each machine ran its own observer that left proposals in a local mailbox.
`/tycon-instincts` stays for those old proposals (the ones in `pending/` and `promoted/`): `review`, `show`, `approve`,
`reject` and `status`. It no longer has `run`, and the startup trigger that launched the observer
was retired. `scripts/instincts/instinct-observer.js` stays as a
library for the nightly processes.

Where those proposals live is decided by a single piece, `scripts/instincts/instinct-dirs.js`:

| | Where it is written | How it is recognized |
|---|---|---|
| **Clone of a harness maintainer** | The tree's instincts mailbox _(from the team repo; not in this copy)_ | The tree **brings its mailbox**: the mailbox's `README.md` _(from the team repo; not in this copy)_ exists (the repo versions it; no script creates it) |
| **Harness installed on a maintainer's machine** (the tree brings no mailbox and the configuration declares the clone of the private maintenance repo, `paths.maintainers`) | That clone's instincts mailbox | That clone brings its mailbox (the same `README.md`) |
| **Harness installed** (no private clone with a mailbox) | The person's home: `<estado>/inbox/instincts/` | That file does not exist. `<estado>` is the harness state folder on that machine |

- **It is read in every place**, and what was already decided in any of them is not proposed again. Nobody creates a
  folder by reading.
- **What the review discarded** stayed in the mailbox's `descartados/` folder (local, outside git).
- **To see where each thing is**: `/tycon-instincts status`, or `node scripts/instincts/instinct-dirs.js`. A folder that
  exists and cannot be read is never shown as empty: `status` puts «?», and a whole place not looked at comes out in a
  line that starts with «!».

## The old installer

`scripts/setup/install-instinct-mining.sh` is no longer needed: the harness installer registers the recorder. With no
options it exits 0 saying so and registers nothing. `--uninstall` still removes the hooks it used to register, on Mac
and Linux (it never ran on Windows).

## References

- The recorder and its notice: `integrations/instincts/scripts/instinct-observe.js` and `instincts-notice.js`; the
  manifest, `integrations/instincts/integration.json`.
- The upload: `scripts/instincts/instinct-upload.js`. The nightly processes: `scripts/instincts/instinct-nightly.js` and
  `instinct-model.js`, with their pipeline `pipelines/operations/instinct-proposals.yml`.
- The tab: `scripts/site/tabs/learnings.js` (`guides/organization-site.en.md`, «Learnings»).
- The old ones: `scripts/instincts/instinct-{observer,promote,draft,dirs}.js` and `commands/tycon-instincts.md`.
