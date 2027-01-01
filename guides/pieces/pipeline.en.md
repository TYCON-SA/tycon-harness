# Pipeline libraries

Spanish version: [pipeline.md](pipeline.md).

The cards of this group of [the harness pieces](../harness-pieces.en.md). Each one says **what** the piece is,
**why it exists**, **who uses it** and **where it is tested**. The detail of each piece is in
[the detail guide](../maintaining/pieces-in-detail.md) (in Spanish), under the same title.

## skills/tycon-pipeline/scripts/lib/first-story.js — the machine's first story

**What it is:** Says whether a story is the first one the machine closes, by evidence, and when closing it offers the full installation once, in three lines.

**Why it exists:** The default installation is the minimal one: whoever does not read the front page never saw a guard. The offer arrives once they have seen the harness work.

**Who uses it:** `marker.js clear` (the offer, after archiving the dump), the «prepare the pull request» step (the answer) and the first-time run (`isFirstStory`).

**Where it is tested:** `scripts/tests/first-story.test.js`, T7 of `harness-state.test.js` and the `UPGRADE` group of `harness-questions.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibfirst-storyjs--la-primera-historia-de-la-máquina)

## skills/tycon-pipeline/scripts/lib/models.js — the model for each pipeline job

**What it is:** The only place where the model of each pipeline job is defined, and how the organization changes it (`models`).

**Why it exists:** It was written in six places and an organization could not say who pays. With `mandatory_ceiling: true` the ceiling lowers the model and warns, without blocking.

**Who uses it:** The pipeline, the launch control, the Codex deployment, the parity check and the site's Configuration tab.

**Where it is tested:** `skills/tycon-pipeline/scripts/tests/models.test.js`

**Guide:** [harness-cost-tiering](../harness-cost-tiering.en.md)

**Detail:** [see](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibmodelsjs--el-modelo-de-cada-trabajo-del-pipeline)

## scripts/lib/models-env.js — Claude Code variables on another provider

**What it is:** Prints the `ANTHROPIC_DEFAULT_<ALIAS>_MODEL` variables that Claude Code needs so that each level uses the model from the machine's provider table (`team-repos.json → models.providers`). With `--format json` or `vscode`, the same ones in JSON.

**Why it exists:** The reviewers ask for `haiku`, `sonnet` or `opus`. With Claude Code on Ollama, each alias gets a model that exists only if its variable is set, and the harness cannot set it: the session environment exists before the session starts.

**Who uses it:** The `claude-ollama` function of the Ollama guide, and anyone who wants to see which model each level is on their machine.

**Where it is tested:** `scripts/tests/models-env.test.js`

**Guide:** [ollama](../integrations/ollama.en.md)

## scripts/lib/nightly-model.js — the model of the nightly process

**What it is:** Says which access, which provider and which model the night runs with (`team-repos.json → models.nightly`: the team's choice, with the ceiling and the allowed list; the old form, provider and level, is still read) and which key it needs (a single one, `NIGHTLY_MODEL_KEY`; none with local). It holds the table of combinations that the reader, the site and the call share. Without configuration, without a model, outside the list, with a combination that is not done or without a key, it returns a state and does not run.

**Why it exists:** A nightly process is not a dev's machine: it has no provider and no session, so «the dev's model» does not apply. The model is changed from the site, not with a code pull request.

**Who uses it:** The nightly processes (learnings and finding proposals) and the office topics.

**Where it is tested:** `scripts/tests/nightly-model.test.js`

**Guide:** [organization-site](../organization-site.en.md)

## scripts/lib/nightly-call.js — the call to the nightly model

**What it is:** The single call to the nightly model: it takes the choice (access, provider and model), the name of the key's variable and the request, and returns the text or a code from a closed list (`http_429`, `tiempo`, `cortada`, `sin_llave`…). Anthropic with an API key, OpenAI and Ollama go over HTTP; the Anthropic subscription goes through the `claude` CLI with the token from `claude setup-token`. It never throws and the key never shows.

**Why it exists:** Each process used to have its own call, with different failures and cutoffs for the same thing. A single one makes a new combination serve the whole night at once.

**Who uses it:** `scripts/instincts/instinct-model.js` (learnings and office topics) and `scripts/nightly/findings/propose.js` (finding proposals).

**Where it is tested:** `scripts/tests/nightly-call.test.js`

**Guide:** [organization-site](../organization-site.en.md)

## skills/tycon-pipeline/scripts/lib/run-size.js — the size of the run

**What it is:** Decides whether a pipeline run is light (the story only declares documentation or texts) or full (everything else), and estimates how long it will take from the machine's previous runs.

**Why it exists:** A story that only rewrote a guide came out with an adversarial pass and four hours estimated: the risk counted files, not what they touch.

**Who uses it:** `pipeline.js` (the start, the risk, the model suggestion, the pass gate and the reviewers), `marker.js set-size` and `test-gate.sh` (the suites of a light run).

**Where it is tested:** `skills/tycon-pipeline/scripts/tests/run-size.test.js` and the `7.32` cases of `unit-steps-and-closure.test.js`

**Guide:** [harness-cost-tiering](../harness-cost-tiering.en.md#the-size-of-the-run-light-or-full)

## skills/tycon-pipeline/scripts/lib/suite-times.js — times and concurrent suites

**What it is:** The seconds of each suite and how many run at once: cores minus two or minus the load; two cores for the person.

**Why it exists:** `suite-times.js slow` lists the slow ones; a gate run by hand narrows from the fork point with main.

**Who uses it:** The gate and the portable suites.

**Where it is tested:** `suite-times.test.js`, `suite-workers.test.js`

**Guide:** [test-execution-discipline](../test-execution-discipline.en.md)

## skills/tycon-pipeline/scripts/lib/story-review-record.js — the story review before coding

**What it is:** The record of a story's review before coding: a reviewer reads it once and whoever orchestrates fixes it. Only `story-review-record` writes it; `story-review-gate` decides whether it runs.

**Why it exists:** The only adversarial review ran after coding: a broken story was discovered while coding.

**Who uses it:** Step 6 of `tycon-create-story`, step 1 of the pipeline and the close of the run.

**Where it is tested:** `skills/tycon-pipeline/scripts/tests/story-review.test.js` and the reviewer's exam (`scripts/controls-bench/reviewer-exams/tycon-story-adversarial-reviewer.json`)

**Guide:** [harness-cost-tiering](../harness-cost-tiering.en.md#where-each-model-comes-from-and-how-an-organization-changes-it)

## skills/tycon-pipeline/scripts/lib/runtime-waiver.js — the matrix signature record

**What it is:** The signature record with which the dev waives a criterion that cannot be verified by running, in `.tycon/runtime-waivers.jsonl`.

**Why it exists:** Waiving without a signature would open the door to skipping the matrix. The person gives the signature (in the permission window, with a click or an «aprobado» where the window does not reach) and it carries a hash chain that detects hand edits. A discarded signature is reported, with the reason.

**Who uses it:** The `marker.js runtime-waiver` command, the matrix, step 8 and the commit guard.

**Where it is tested:** `unit.test.js`, `runtime-matrix.test.js`, `dod-hook-smoke-test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibruntime-waiverjs--el-registro-de-firmas-de-la-matriz)

## scripts/lib/work-modes.js — the work modes

**What it is:** The work modes as data: which steps of the run are done and which controls run inside each step. Without the `work_modes` section of `team-repos.json` the four factory modes apply (New feature, Improvement, Small change and Urgent); an organization mode with the same id replaces the factory one. A broken mode drops out alone. Whatever a saved mode lacks takes the value of the factory mode with the same id (in a mode of your own, the careful value); what this version does not know is ignored. `work-modes.js check` prints the modes, both lists and the problems.

**Why it exists:** So that the whole harness reads from a single place which steps and controls each mode has, and the organization is never left without modes or without a default.

**Who uses it:** Nothing reads it yet: the run will read it once it runs by a mode.

**Where it is tested:** `scripts/tests/work-modes.test.js`, `team-repos.test.js`, `org-config-repo-key.test.js`

## skills/tycon-pipeline/scripts/lib/topics.js — the topics the harness recognizes

**What it is:** The closed list of topics a rule can pick, with one detector per technology; packs add their own. `catalog` says what a repo can pick; `detect`, which topics a change touches. As today, payments and permissions mark by the path, and manifests and .sql files also inside tests.

**Why it exists:** So that a rule says «touches payments» with no free text read by a model, and never promises to watch what the harness cannot watch.

**Who uses it:** The rules (`work-rules.js`); `risk-paths.js` and `pipeline-risk.js` take their expressions from here.

**Where it is tested:** `skills/tycon-pipeline/scripts/tests/topics.test.js`, `scripts/tests/work-rules.test.js`, and the manifest keys in `packs.test.js`

**Guide:** [reviewer-packs](../reviewer-packs.en.md#what-a-pack-contains)

## scripts/lib/work-rules.js — the rules that add controls

**What it is:** The rules «if the change touches this topic, in these modes, add these controls», as data in `team-repos.json` (`work_rules`). Without the section the nine factory rules apply; a new factory rule arrives suggested and a removed one does not come back. `convert` turns today's folders into rules.

A rule of the organization's own watches a folder, the screen or the size, and only adds: what the factory ones ask for is decided by today's risk. One that cannot be used is reported.

**Why it exists:** So there is a single way to mark risk, which the organization sees and changes.

**Who uses it:** `rule-check.js` with a story and `mode-owed.js` in the short path, for what the organization's own rules add.

**Where it is tested:** `scripts/tests/work-rules.test.js` and `work-rules-checks.test.js`

## skills/tycon-pipeline/scripts/lib/rule-check.js — which rule asks for each control

**What it is:** It names today's high risk (`computeDelicate` with a story, `riesgoDeArchivos` without one): which rule asks for it, because of which file, and what the mode is missing. It adds what the organization's own rules ask for. What the topics would see on top goes apart (`sombra`, the shadow).

**Why it exists:** So a person sees "asked by the rule Database, because of x.sql" without changing what is asked.

**Who uses it:** With a mode: the step closing (`workMode.sumados`), the plan review, the pass gate, the batch closing and the waiting card. In the short path: `adhoc test` keeps the shadow in the lane and in the record (`reglas-de-trabajo`); the save brake names the rule.

**Where it is tested:** `rule-check.test.js` and `save-brake-rules.test.js`, in `skills/tycon-pipeline/scripts/tests/`

## skills/tycon-pipeline/scripts/lib/screen-change.js — whether a screen asks for a mockup

**What it is:** It compares the screen before and after. If only texts, colors or styles from a closed list change, it asks for no mockup; when in doubt it does, and names the file, the line and what changed. Another word passes only in a heading, a paragraph or a cell that is not inside a component of the project, a list, the label of a field or something that is touched, in any language. It reads React and `.css`. It does not see a letter in the color of its background.

**Why it exists:** So nobody approves a mockup for a text, without letting a change of the screen through.

**Who uses it:** The screen of the short path (`adhoc-screen.js`) and `mockup.js`, when the pull request is prepared.

**Where it is tested:** `screen-change.test.js` and `adhoc-screen.test.js` of the pipeline, and `78-camino-corto-maqueta.json` in the controls bench

## scripts/tools/risk-vs-topics.js — what today's rule marks and the topics do not

**What it is:** A read-only measurement: in each clone's commits of the last days, the files that ask for controls today and that no topic with a factory rule marks, by case (permissions or payments by the path, a manifest or a .sql in tests, others). It looks at today's clone, not at each commit's tree; on a dozen repos it takes minutes.

**Why it exists:** To decide with numbers, and not by eye, what stops asking for controls the day the modes decide.

**Who uses it:** Whoever maintains the harness, by hand (`--repo <clone>… [--days <n>] [--json]`).

**Where it is tested:** `scripts/tests/risk-vs-topics.test.js`

## skills/tycon-pipeline/scripts/lib/edit-check.js — the check after each edit

**What it is:** After a file of a harness repo is edited, it checks that the file loads (`node --check`, `bash -n`) and, with the lint tools on the machine, whether it adds a finding the baseline does not have. It tells only the session, with the tests that name the file; when it is fine, it says nothing.

**Why it exists:** A syntax error was found an hour later, in CI. This way it arrives in the same turn, in under a second.

**Who uses it:** The after-edit dispatcher, right after `on-edit`.

**Where it is tested:** The pipeline's `edit-check.test.js`, T27 and T28 of `scripts/tests/lint-baseline.test.js` and a bench case
