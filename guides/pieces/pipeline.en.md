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

**What it is:** Says which provider and which model a nightly process runs with (`team-repos.json → models.nightly`, translated with its provider's table, with the ceiling and the allowed list) and which key it needs. Without configuration, without a model, outside the list or without a key, it returns a state and does not run.

**Why it exists:** A nightly process is not a dev's machine: it has no provider and no session, so «the dev's model» does not apply. The model is changed from the site, not with a code pull request.

**Who uses it:** The nightly process that drafts the team's learnings.

**Where it is tested:** `scripts/tests/nightly-model.test.js`

**Guide:** [organization-site](../organization-site.en.md)

## skills/tycon-pipeline/scripts/lib/run-size.js — the size of the run

**What it is:** Decides whether a pipeline run is light (the story only declares documentation or texts) or full (everything else), and estimates how long it will take from the machine's previous runs.

**Why it exists:** A story that only rewrote a guide came out with an adversarial pass and four hours estimated: the risk counted files, not what they touch.

**Who uses it:** `pipeline.js` (the start, the risk, the model suggestion, the pass gate and the reviewers), `marker.js set-size` and `test-gate.sh` (the suites of a light run).

**Where it is tested:** `skills/tycon-pipeline/scripts/tests/run-size.test.js` and the `7.32` cases of `unit.test.js`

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

**Why it exists:** Waiving without a signature would open the door to skipping the matrix. The person gives the signature (in the permission window, with a click or an «aprobado» where the window does not reach, or in their terminal) and it carries a hash chain that detects hand edits. A discarded signature is reported, with the reason.

**Who uses it:** The `marker.js runtime-waiver` command, the matrix, step 8 and the commit guard.

**Where it is tested:** `unit.test.js`, `test-runtime-matrix.js`, `dod-hook-smoke-test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibruntime-waiverjs--el-registro-de-firmas-de-la-matriz)
