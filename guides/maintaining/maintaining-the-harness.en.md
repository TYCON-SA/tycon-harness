# Maintaining the harness — which guide to read

In Spanish: [maintaining-the-harness.md](maintaining-the-harness.md).

What whoever maintains the harness or runs an organization's night processes needs. It is not loaded in every
session: it is read on demand, from the «Mantener el arnés» (maintaining the harness) row of the index (`INDEX.md`). The day-to-day guides (stories,
git, tests, brakes) stay in the index.

| Working on... | Read (on demand) |
|---|---|
| Writing or editing guides, skills, steps or site material — how to name Claude/Codex/the agent | `guides/maintaining/three-claude-criterion.md` |
| Knowing how much context each session and each reviewer loads, and what it is made of | `node scripts/tools/context-budget.js [--measured]` — `--measured` gives the REAL floor of the launches, not the estimate |
| A BMAD upgrade, debugging an incompatibility with advisors | `guides/maintaining/bmad-contract.md` |
| Changing a rule that must ALWAYS be loaded in everyone's `CLAUDE.md` (response style, communication), or adding a new block | `claude-md-blocks/` — edit the `.md` and commit; it spreads by itself on the next `SessionStart` |
| Understanding why the Azure DevOps block says what it says —before pruning it, relaxing it or arguing about it— · the detail of the six cases with their commands | `guides/integrations/ado-queue-and-listings.md` |
| Touching the response-style rule, the `response-style-meter.js` meter, or an agent's report format · understanding why the block says what it says before pruning it | `guides/response-style.md` |
| An engram version notice showed up, or you validated a new version and want the team to adopt it | `engram-version` (the pin, with the bump procedure in its header) |
| Building or publishing the public copy · the exporter or `mirror.js` stopped · a stopped `git push` or `gh` · `verify` gives 1 · what goes in and what does not · the replacements · adding someone else's skill · clean machine | `guides/maintaining/mirror-publishing.md` (§«La publicación», publishing; third parties: `third-party-skills.json`) + the headers of `scripts/publishing/{export,mirror}.js` — by hand: `export.js --explain` |
| Releasing a new version of the npm package (`@tyconsa/harness`) · approving it · publishing failed · withdrawing a version · rotating the trusted publisher | `guides/maintaining/npm-package.md` |
| A commit is not created because of a real name in a file that is published · how to get out · the names thermometer in red · raising or lowering the ceiling | `guides/maintaining/mirror-publishing.md` §«El núcleo sin nombres» (the core without names) + `scripts/publishing/new-names.js` (header) |
| Before creating a new skill/agent/guide/hook (checking whether an equivalent already exists — avoids scar tissue) | `guides/maintaining/skill-scout.md` |
| Measuring how much of the context window the harness consumes in each session + what to trim | `guides/maintaining/context-budget.md` |
| Auditing drift between the rules catalog and the advisors (monthly, or after structural changes) | `guides/maintaining/rules-distill.md` |
| A full health check of the harness (score 0-10 over 7 categories, monthly or before a demo) | `guides/maintaining/harness-audit.md` |
| Before porting/touching a concrete piece (a hook, an advisor, a pipeline step, an MCP): what changes between Claude Code and Codex and which test case covers it | `guides/maintaining/codex-divergence-inventory.md` |
| Touching a harness hook (checking it is still green before the commit) · adding a new hook/advisor (it comes in WITH its cases) · the "controls-bench EN ROJO" (in red) notice showed up at startup | `guides/maintaining/controls-bench.md` |
| Knowing how much a pipeline run consumed, or reading the thread of one that already happened · a run says «no medido» (not measured) or «borrada» (deleted) · why the thread does not travel through git | `scripts/metrics/tokens-digest.js` (header) — by hand: `--run <volcado>` (dump) \| `--pending` \| `--all` |
| Knowing how much **the review of a run cost** (how many reviewers, how long they took, how much they consumed) · why one run says «estimado» (estimated) and another a number · renewing the estimate's assumption | `scripts/metrics/reviewers-cost.js` (header) + `scripts/metrics/reviewers-cost-assumption.json` — by hand: `--run <volcado>` \| `--all` |
| Deciding whether a catalog rule is retired · a rule shows up as «candidata a retiro», «rota» or «sin probar» (candidate for retirement, broken, untested) and you want to know why · changing the pruning criterion | `scripts/nightly/dashboard/prune.js` (header) + `scripts/nightly/dashboard/sources.json` → `prune` — by hand: `node scripts/nightly/dashboard/prune.js` · the counted catalog: `node scripts/lib/rules-catalog.js` · collisions: `--collisions` |
| Question 4 of the dashboard says «reportaron N de M máquinas» (N of M machines reported) and one is missing · declaring an expected machine · a control or escape comes out as «otro» (other) · the reducer refuses (exit 2) | `scripts/nightly/dashboard/reducer.js` (header) + `sources.json` (same folder) → `reducer` — by hand: `node scripts/nightly/dashboard/reducer.js --json` · this machine's alias: `--alias` · what was uploaded: `upload-runs.log` and `~/.claude/.tycon-pipeline/registros-buzon/cobertura.json` |
| Closing an incident a reviewer let through · changing a reviewer's prose · the gate stopped a reviewer change | Each incident in the log carries its **Revisor:** (reviewer) line `<revisor> · caso: <id>` (the case, depersonalized, in `scripts/controls-bench/cases/advisors/<revisor>.json`) or `ninguno — <motivo>` (none — reason); `node scripts/controls-bench/incident-cases.js --log <registro> --cases scripts/controls-bench/cases/advisors` stops the one that does not have it. Before committing a change to `agents/<revisor>.md`: `node scripts/controls-bench/reviewer-change-check.js run --agent <revisor>` (only its cases, once per change) and commit `scripts/controls-bench/reviewer-exams/<revisor>.json`; if the score goes up, that reviewer's baseline updates by itself. The CI gate stops without an exam, with the exam of another version of the file, or with a score lower than the baseline |
| Knowing what the night does with retrospectives · the morning summary says «faltan» (missing) or «sin mirar» (unreviewed) in «retros:» · running the sweep by hand | `scripts/metrics/retro-sweep.js` (header) + `retro-sweep.json` (what asks for no retro, with its reason). Every night, the dependencies nightly sweeps the merges to main of the repos in `team-repos.json` and runs **the heartbeat** (no model, one second) for each one without a file; it saves them in `.dashboard/retros/` of the operations repo. **The night does not run the retro with a model**: the learnings come out of the weekly review. The summary counts «latido sin modelo» (heartbeat without a model) and «retro con aprendizajes» (retro with learnings) separately. By hand: `node scripts/metrics/retro-sweep.js --repo <nombre>=<carpeta> --out <dir> --since <YYYY-MM-DD> --report <archivo.json>` |
| The weekly review: what it reads, when it runs, why it proposed (or did not propose) something · deciding a proposal · changing its cap or turning it off | `scripts/nightly/weekly-review/weekly-review.js` (header) + `prompt.md` (the request to the agent). **Once a week**, from the reviewers' exam trigger on the designated machine (Tuesday and Friday 02:00; it runs if 6 days have passed since the last complete one), an agent reads together the merges to main of the previous seven days in the repos of `team-repos.json`: subject, story, commits, files, their `findings.json`, what they added to the stories and to the pending items, and their retro (without any retro that week it does not run). The nightlies' saves and the version bumps (what asks for no retro in `retro-sweep.json`) are not read and do not count against the cap: the report counts them by reason. A single run, with a cap: up to 600,000 characters of material and **US$5** that the tool itself cuts off; what does not fit is named as not read. **Pattern rule: 3 or more merges from 2 or more different stories**; what comes back is validated (merges that exist among the ones read, one of three forms: a reviewer rule, a test or a guide line) and what does not comply is left discarded in the report. **It never applies anything**: each proposal is a team pending item, written through the pending-items door (`kind: propuesta-guia`, key `revision-semanal:<date>:<n>`; since T-596 `guides/guide-update-proposals.md` is frozen), and the report goes to `.dashboard/weekly-review/latest.json`; the next morning's summary says how many there are and the most repeated pattern. If the door warned about something while writing them (one ended up without its tag and would be written again the following week, or the profile does not say where the pending items go), the summary says how many warnings there were and the texts are in `pendientes.avisos` of the report: add the tag by hand, or state the place in the profile (`integrations.platform.pending_place`). It is decided on the board: a person approves it (and turns it into a story or applies it), or discards it with the reason (`scripts/tools/pending.js close`). Cap and switch: `team-repos.json → weekly_review { enabled, budget_usd, max_chars }`; machine off switch: `TYCON_NO_WEEKLY_REVIEW=1`. By hand, without writing to main: `node scripts/nightly/weekly-review/weekly-review.js --out <clon de mantenimiento> --team-repos <team-repos.json> --no-push` |
| Seeing the pipeline runs one by one (time per step, controls, agents, rounds, tokens) | `node scripts/nightly/dashboard/dashboard.js --view runs` (with permission on the Azure mailbox, those of every machine; it prints the page's path) |
| **Adding a story state to the vocabulary**, or understanding why a story shows up as «desconocida» (unknown) on the dashboard · why `cancelled` does not count as delivered · what happens if the dictionary becomes unreadable | `scripts/metrics/states.json` (the dictionary, with the reason for each decision inside) + `story-format.md` §1 |
| "el examen de los revisores NO ESTÁ CORRIENDO" (the reviewers' exam is NOT RUNNING) showed up at startup · changing which machine runs it or how often · understanding why the notice keeps quiet about some numbers that do exist | `scripts/controls-bench/periodic-exam.js` (startup: `--dry-run`) |
| Knowing whether a guide changes what the agent does · a guide comes out marked «revisar» (review) in `scripts/controls-bench/ultimo-guias.json` · adding a guide case | `scripts/controls-bench/guide-runner.js` (header; cases in `scripts/controls-bench/cases/guides/`). It runs after a complete exam, with its same off switch. «revisar» = with and without the guide the agent did the same: the guide or the case is looked at, but the guide is not deleted because of that. By hand, one run per side: `node scripts/controls-bench/guide-runner.js --case <nombre>` |
| A control treats a harness clone as if it were a product (or the other way round) · you want to know whether a repo counts as «del arnés» (the harness's) and why | `node scripts/lib/harness-repo.js <dir>` (the `origin` remote decides; the folder only if there is no remote) |

## Where it is written, where it is validated and what stays in Azure DevOps

**It is written in the public repo, on GitHub.** Everything the harness publishes (code, guides, skills, reviewers) comes in through
a merge pull request to `main`. That branch's rule demands one control: `public-ci`, the public CI
(`.github/workflows/ci.yml`). Another workflow sets the version number
(`.github/workflows/version-tag.yml`), once a day and only with a whole and green Windows night, scheduled or launched by hand: the
`v<number>` tag goes on the commit that night tested. A second version on the same day waits for the approval of the
`urgent-version` environment. For an urgent version, launch that workflow by hand on `main`: it runs a short Windows test and waits for that
same approval. That is why the CI's `version` step comes out red if the
pull request **touches** the number or the `"numbering": "merge-tag"` mark of `version.json`.

**What is private to the maintainer goes to their maintenance repo.** There lives what is not published (the incident
log with names, the team's data, the private lists of the publishing brake) and the stories. That repo does not
keep a copy of anything the public one brings: what it repeats is declared in its `.tycon/internal-forms.json`. The validation of
its pull requests is an Azure DevOps pipeline: the public one's, with the public material put on top (the YAML lives in that same
repo).

**What stays in Azure DevOps**, in an organization that runs there:

- **The night processes**: the controls bench and the suites, the dependencies review, the watchman, the
  metrics and the dashboard, the daily check of what was published and, on demand, the Windows test. They bring the harness's code
  from GitHub on every run; none of them keeps it.
- **Where they leave their data**: the bench and the suites, in the maintenance repo; the dependencies review, the
  watchman, the daily summary, the metrics and the dashboard, in the **operations repo**, which also receives their
  pull requests. Each machine that maintains the harness declares its two clones (`paths.maintainers` and `paths.operations`) and the
  startup notices read from there (`guides/harness-pieces.md`).
- **The runs mailbox**, in Azure storage: each machine uploads there what it measured.
- **The team layer** and each product's repos and pipelines, if the organization has them there.

An organization that lives on GitHub runs the same night processes as GitHub Actions: how they are installed is
explained by the README of the operations folder for GitHub, inside the pipelines folder.
