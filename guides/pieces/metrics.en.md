# Measurement: the bench, metrics, the office and the dashboard

Spanish version: [metrics.md](metrics.md).

The cards of this group of [the harness pieces](../harness-pieces.en.md). Each one says **what** the piece is,
**why it exists**, **who uses it** and **where it is tested**. The detail of each piece is in
[the detail guide](../maintaining/pieces-in-detail.md) (in Spanish), under the same title.

## scripts/nightly/watcher/vigilante.js

_(scripts/nightly/watcher/vigilante.js + inbox/watcher/)_

**What it is:** The production watcher: it looks at production every night and leaves a draft with what smells wrong, to decide in the morning.

**Why it exists:** It covers what stayed under the threshold of the Azure alerts, with four rules (trickle, breakdown, health and drift). It touches nothing. Each card remembers its pull request (`pr:`), and what was rejected is not opened again. What was decided is recorded before counting.

**Who uses it:** The watcher's nightly process and the dev, with `/tycon-vigilante`; both YAML files call `scripts/ci/open-pr-per-finding.sh`.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsnightlywatchervigilantejs)

## scripts/controls-bench/periodic-exam.js

**What it is:** The periodic exam of the reviewers: it runs on its own on the machine designated by `exam-config.json` and reports when it does not run.

**Why it exists:** A launcher with nested conditions stopped running without anyone noticing. It seals the week when it finishes, keeps two result files and exits 0 if it measured. What it could not measure it says, it does not paint it as zero.

**Who uses it:** The system trigger it generates from `exam-config.json`, and the startup notice; `--dry-run` diagnoses without spending.

**Where it is tested:** `periodic-exam.test.js` and, for the Mac scheduled task, `periodic-exam-mac.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscontrols-benchperiodic-examjs)

## scripts/ci/push-nightly-data.js

**What it is:** The script that saves on `main` what the nightly processes wrote, with `save` and `sync`.

**Why it exists:** Pushing `HEAD` uploaded a local commit that did not exist on the remote and moved the checkout. Now the checkout does not move: it builds a commit with only the step's paths and does not push if any check fails. Nothing new is not all good, and could not is not there is none.

**Who uses it:** The nightly pipelines and `open-pr-per-finding.sh`.

**Where it is tested:** `scripts/tests/push-nightly-data.test.js`, `scripts/tests/pipelines-push-guard.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscipush-nightly-datajs)

## scripts/lib/result-travel.js

**What it is:** How the night's results that a machine produces travel (the reviewer exam, the guide cases and the weekly review): each one goes as a new entry to the `night-results` branch.

**Why it exists:** The machine cannot push to `main` of the maintenance repo. It publishes without touching the clone, keeps the result first in the state folder and records whether it traveled or not, so that a failed push shows at startup.

**Who uses it:** `periodic-exam.js`, `guide-runner`, the weekly review and the `bench-notice.js` notice.

**Where it is tested:** `scripts/tests/result-travel.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibresult-traveljs)

## scripts/ci/carry-night-results.js

**What it is:** The script that carries to a checkout of `main` the `night-results` entries it has not carried yet, from oldest to newest.

**Why it exists:** It is the other end of `result-travel.js`. It writes on `main` and anyone can push to the branch, so it applies only what has the shape of a result. An old file does not overwrite a new one, and what was carried is recorded in `carried.json`.

**Who uses it:** A nightly process of the maintenance repo, between `push-nightly-data.js sync` and `save`.

**Where it is tested:** `scripts/tests/carry-night-results.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscicarry-night-resultsjs)

## pipelines/azure-pipelines-banco.yml

**What it is:** The `pipelines/azure-pipelines-banco.yml` pipeline that runs the controls bench and the harness test suites at night.

**Why it exists:** Launching them from each machine's startup overlapped them, and the notice shouted regressions without a real defect. The report travels through git so that every machine reads the same snapshot. A not measured is an orange warning, never green.

**Who uses it:** The Azure nightly process; `bench-notice.js` reads the report. The list of suites lives in `scripts/tests/suites.json`.

**Where it is tested:** `scripts/tests/bench-unmeasured.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#pipelinesazure-pipelines-bancoyml)

## scripts/ci/suites-shard.js

_(scripts/ci/suites-shard.js + scripts/ci/suites-weights.json)_

**What it is:** The script that splits the suites into parallel jobs by weight and gathers their results.

**Why it exists:** A single long job got cut without writing the report. A job that did not finish is never taken as green: its suites stay as not measured. A malformed request exits 2 without a list.

**Who uses it:** The nightly process, the validation of merge pull requests and the `pr-verdict.js` verdict.

**Where it is tested:** `scripts/tests/suites-shard.test.js`, `scripts/tests/pr-suites-shards.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscisuites-shardjs)

## scripts/ci/suites-over-limit.json

_(scripts/ci/suites-over-limit.json + scripts/tests/lib/suite-parts.js + scripts/tests/lib/suite-parts.sh)_

**What it is:** The list of decisions about the suites that take more than 45 seconds in a branch's validation.

**Why it exists:** Without a decision the validation grows longer. Each suite is split into parts, sent to the nightly process or carries an exception signed by the owner. The installer lab ones run on the branch only if the change touches the installer, according to `scripts/ci/heavy-suites.json`.

**Who uses it:** The branch validation, `suites-for-change.js` and whoever adds a new suite.

**Where it is tested:** `scripts/tests/suite-parts.test.js`, `suites-coverage.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscisuites-over-limitjson)

## scripts/tests/lib/product-lab.js

_(scripts/tests/lib/product-lab.js + scripts/tests/product-lab-known-gaps.json + scripts/tools/compare-matrix.js)_

**What it is:** A test product of three repos, with real merges, on which the matrix and the closing checks run. `compare-matrix.js` counts how many stories change result between two versions.

**Why it exists:** What depends on the shape of a product does not show in the test of a rule. When the matrix or the closing checks change, the measurement runs before and after, and the totals go in the story. A closing defect found in a product adds its case in the same change, with invented names.

**Who uses it:** The queue, the night and whoever changes a closing control.

**Where it is tested:** `scripts/tests/product-lab.test.js`, `compare-matrix.test.js`

## scripts/tools/command-replay.js

_(scripts/tools/command-replay.js + scripts/tools/command-corpus.js)_

**What it is:** The replay of real commands. `command-corpus.js` gathers the console commands of the last two weeks into a local file. `command-replay.js` passes each through today's brake and the new one, without running it, and says where they differ. With `--open-run`, as during a run: some brakes only act there.

**Why it exists:** A brake moves to the shared command reader only if it decides no worse than today on any real command. Commands can carry secrets: the corpus never goes inside a repo or to the cloud, and the differences cover them.

**Who uses it:** Whoever moves a brake to the shared reader, on each machine, before it leaves shadow mode.

**Where it is tested:** `scripts/tests/command-corpus.test.js`, `command-replay.test.js`

## scripts/tests/fixtures/shell-corpus.jsonl

_(scripts/tests/fixtures/shell-corpus.jsonl + scripts/tests/fixtures/shell-readers.json + scripts/tests/lib/shell-readers.js)_

**What it is:** The shared corpus of the command readers: about 400 commands with their correct split, Windows paths included. Each reader splits it with its own code, and the test requires a match, an «unreadable», or a difference listed in the exceptions with its reason. The corpus is also compared with `shfmt`, which only the CI installs (Linux and Windows).

**Why it exists:** A reading fix in one brake did not reach the others: the corpus merges the expected truth, not the code.

**Who uses it:** Whoever fixes or moves a reader: adds the command and the test says which readers differ.

**Where it is tested:** `scripts/tests/shell-readers-differential.test.js`

## scripts/metrics/sdlc-stage-metrics.js

_(scripts/metrics/sdlc-stage-metrics.js + scripts/nightly/dashboard/dashboard.js + scripts/nightly/projects/snapshot.js + scripts/nightly/projects/state-age.js + scripts/metrics/author-concentration.js)_

**What it is:** The SDLC stage meter and the dashboard that shows it.

**Why it exists:** A number without a denominator is the problem that exists; `null` with a reason is never swapped for 0. It derives the time per stage from the git history and uses the states in `scripts/metrics/states.json`.

**Who uses it:** The metrics nightly process and the team dashboard.

**Where it is tested:** `scripts/tests/sdlc-transitions.test.js`, `scripts/tests/dashboard.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsmetricssdlc-stage-metricsjs)

## scripts/metrics/tokens-digest.js

**What it is:** It rescues from each pipeline run its consumption and the compressed thread of the conversation, and keeps them next to the run's dump.

**Why it exists:** The Claude Code conversation deletes itself, and without it nobody knows why each run cost what it did. The rescue keeps it, counts the consumption once per answer and recovers the error message of each guard in red.

**Who uses it:** The closing archiver (`marker.js`), the session startup and `marker.js run-check`, which keeps the tail of the output in `gates.log`.

**Where it is tested:** `scripts/tests/tokens-digest.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsmetricstokens-digestjs)

## scripts/metrics/reviewers-cost.js

**What it is:** It measures, per run and per reviewer, how many reviewers were launched, how long each one took, how much it returned and how much it consumed.

**Why it exists:** The harness launched many reviewers and did not know what they cost. What is measured and what is estimated are never added together; the estimate's assumption lives in `reviewers-cost-assumption.json` and expires.

**Who uses it:** It is chained to the `tokens-digest.js` sweep at session startup; the runs view shows it. By hand: `--run` or `--all`.

**Where it is tested:** `scripts/tests/reviewers-cost.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsmetricsreviewers-costjs)

## scripts/metrics/run-change.js

**What it is:** It records what each run changed according to git: the commits it created and what it left uncommitted, in each repo where it wrote.

**Why it exists:** The conversation keeps the console command but not the change it made, so it left most of it out. Git does know.

**Who uses it:** The closing archiver (`marker.js clear`) calls it and leaves `<volcado>.cambio.json.gz`; the runs view shows it.

**Where it is tested:** `scripts/tests/run-change.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsmetricsrun-changejs)

## scripts/metrics/retro-heartbeat.js

**What it is:** It writes, without a model, the retrospective file of each merge to main, in the machine's state folder (never in a clone). From there it travels through the mailbox; without a key, it says so.

**Why it exists:** Launching the capturer with a model on each merge cost a lot of time and consumption for almost empty files. Here come the identity of the merge and the last review round; the rest stays null, with who covers it.

**Who uses it:** Step 10b of `/tycon-merge-to-main`, after asking `retro-pending.js --judge`. The capturer stays on request («retro con modelo»).

A pull request is claimed when it merges, by its commit on main; the heartbeat only accepts commits on main's line, and it is annulled with `retro-heartbeat.js --annul --sha`.

**Where it is tested:** `scripts/tests/retro-heartbeat.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsmetricsretro-heartbeatjs)

## pipeline.js dod-checker-needed

_(pipeline.js dod-checker-needed · deferrals-open · qa-legibilidad (AgentSkills) + the «closing hooks» card)_

**What it is:** It decides whether a story's close needs the DoD reviewer with a model, and records each decision of the closing hooks.

**Why it exists:** The close reread with a model what code already runs, and almost never found anything. Now the reviewer is invoked only if the diff brings a worker, a complex transaction or batches in flight; when in doubt, it invokes.

**Who uses it:** The pipeline at the close; the closing hooks leave a record in `frenos.jsonl`, which the dashboard reducer counts.

**Where it is tested:** `scripts/tests/guard-record.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#pipelinejs-dod-checker-needed)

## scripts/lib/validator-verdict.js

_(scripts/lib/validator-verdict.js + the validator re-loop in pipeline.js (AgentSkills))_

**What it is:** It leaves the story validator's verdict at the end of each report, and takes the validator out of the re-loop after two clean verdicts in a row.

**Why it exists:** It was the most expensive reviewer, and the re-loops almost never brought anything new. When in any doubt it is invoked anyway.

**Who uses it:** `pipeline.js` (the `validador-reloop` line in `gates.log`), the reviewer meter and the runs view.

**Where it is tested:** `scripts/tests/validator-verdict.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibvalidator-verdictjs)

## scripts/metrics/step-times.js

_(scripts/metrics/step-times.js + each commit's lane in scripts/hooks/unpushed-work-notice.js)_

**What it is:** It is the only count of how long a run worked and how long it waited, separating work, human waiting and time between steps; it also records which lane each commit came in through.

**Why it exists:** Before, only the end of each step was marked, and the dead time before starting fell entirely on the next step. It also allows comparing rework between lanes, with the criterion set in `scripts/metrics/lane-hypothesis.json`.

**Who uses it:** The runs view and the dashboard; `pipeline.js next` records the start of each step.

**Where it is tested:** `scripts/tests/step-times.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsmetricsstep-timesjs)

## scripts/lib/office-messages.js

_(scripts/lib/office-messages.js + the office route scripts/tools/office/messages.js + the hooks scripts/hooks/office-inbox-watch.js and office-message-rule.js + scripts/tools/office-message.js)_

**What it is:** What the person writes to a session from `/office`: the mailbox, the watcher that wakes the session up and `office-message.js verify`, which the session runs before obeying.

**Why it exists:** To give a session instructions without looking for its tab. It arrives as a system notice, never as the person: that is why it does not sign.

**Who uses it:** A session's window in `/office` and each Claude session. Off: `TYCON_OFFICE_MESSAGES=0`.

**Where it is tested:** `scripts/tests/office-messages.test.js`, `office-inbox-watch.test.js` and `owner-approvals.test.js`

## scripts/tools/work-in-progress.js

_(scripts/tools/work-in-progress.js + commands/wip.md; in 3D and live: scripts/tools/office.js; each session's state: scripts/hooks/session-state.js)_

**What it is:** `/wip`: the machine's work in progress (story, step, time and session), what is waiting to enter the repos, the notes (`marker.js doing`), the free sessions and what was left halfway.

**Why it exists:** Knowing what each session was doing required reading the markers. The end time is the median of the measured steps, fixed when each step starts; without data, it says so.

**Who uses it:** Whoever coordinates several sessions. It only reads: it neither cleans nor adopts.

**Where it is tested:** `scripts/tests/`: `work-in-progress`, `office*`, `session-state`, `session-transcript`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptstoolswork-in-progressjs)

## scripts/hooks/office-link-start.js

_(scripts/hooks/office-link-start.js + `harness.js team-refresh`; the connection: scripts/tools/office/site-link.js)_

**What it is:** What links the machine's office with the organization site without the dev doing anything: the registration with
the fingerprint when a session opens, and the team layer kept up to date every 30 min while working.

**Why it exists:** A machine with the harness up to date was left without an office because its team layer still lacked the site's
address, and only a manual `update --yes` brought it.

**Who uses it:** Each team machine, on its own. Maintainers approve each machine once on the site.

**Where it is tested:** `scripts/tests/`: `office-site-link`, `harness-team` (T43); the bench, case 79

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksoffice-link-startjs)

## scripts/metrics/upload-runs.js

_(scripts/metrics/upload-runs.js + scripts/metrics/download-runs.js)_

**What it is:** It uploads each machine's runs to a private mailbox in Azure Storage or Google Cloud Storage (`integrations/gcs/`); `download-runs.js` downloads them, for now only from Azure. It also uploads the metrics of each merge.

**Why it exists:** The thread carries prompts, disk paths and client code, so it cannot travel through git. The upload key only creates new objects: it does not read, list, overwrite or delete.

**Who uses it:** The installer launches it in the background at each startup, after the `tokens-digest.js` sweep. The runs view reads what was downloaded.

**Where it is tested:** `scripts/tests/upload-runs.test.sh`, `scripts/tests/download-runs.test.sh`, `scripts/tests/mailbox-gcs.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsmetricsupload-runsjs)

## scripts/lib/merge-metrics.js

**What it is:** It carries the metrics file of each merge from the machine that wrote it to the dashboard, without anyone committing it.

**Why it exists:** The heartbeat left the file in the clone's `.dashboard/`: it dirtied the shared checkout, blocked its update and, without uploading, the dashboard and the retro did not see that merge. Now each machine writes it in its state folder and `upload-runs.js` uploads it to the mailbox. The same pass moves the ones left hanging in a clone: it never touches a versioned one or overwrites a different one.

**Who uses it:** `upload-runs.js` (the move and the merges phase).

**Where it is tested:** `scripts/tests/merge-metrics.test.js`, `scripts/tests/upload-runs.test.sh`

## scripts/lib/people.js

**What it is:** It is the single rule of who sees which runs on the organization site.

**Why it exists:** Each machine reports its dev's git email, and until a maintainer confirms whose it is (in `operations.json`, only with the email's fingerprint) its runs are seen only by maintainers. That way a machine that changed hands does not show someone else's runs.

**Who uses it:** The organization site, on each request.

**Where it is tested:** `scripts/tests/people.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibpeoplejs)

## scripts/lib/guard-record.js

**What it is:** It makes each guard that runs before a tool leave one line per decision (block, pass, escape or warning) in `frenos.jsonl`, with only the command's fingerprint.

**Why it exists:** The dashboard knew how many times a guard was skipped, but not how many times it blocked, and that is the data that decides whether a rule is retired. If it cannot write, the guard decides anyway.

**Who uses it:** The guards that run before each command; the reducer and the dashboard count what they leave.

**Where it is tested:** `scripts/tests/guard-record.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibguard-recordjs)

## scripts/metrics/controls-table.js

**What it is:** The table of this machine's controls, per guard and per model: how much it blocked, warned, let through with a signature and let through, the pipeline controls that blocked, each guard's failures and whether it is a requirement or a preference.

**Why it exists:** To decide which guard is relaxed and for which model, you need to know how much it blocks and how much is signed anyway. It only reads.

**Who uses it:** Whoever maintains the harness, by hand. The classification lives in `controls-classification.json`.

**Where it is tested:** `scripts/tests/controls-table.test.js`

## scripts/metrics/monthly-report.js

**What it is:** The report of one month of what the harness caught on this machine: blocks per brake, pipeline controls that went red, signatures, escapes, failures of the harness itself and merges with their heartbeat, six numbers on top and the month's control table below.

**Why it exists:** To tell what the harness did in the month without gathering the records by hand. It uses the counts of `controls-table.js`, only reads, and a missing record says «not measured».

**Who uses it:** Whoever maintains the harness, by hand: `--month YYYY-MM`. It writes `informe-YYYY-MM.md` in the dashboard folder.

**Where it is tested:** `scripts/tests/monthly-report.test.js`

## scripts/nightly/dashboard/reducer.js

**What it is:** It counts the guards and escapes of all machines from the runs mailbox and publishes only the counts. It also gathers which machine has a rollback in effect (it does not update on its own), which version it undid and since when.

**Why it exists:** The dashboard counted a single machine. Since what is published is seen by the whole team, the reducer uses an allowlist of fields and values (in `sources.json`), a minimum floor and aliases without a person.

**Who uses it:** The nightly dashboard (`dashboard.js`).

**Where it is tested:** `scripts/tests/reducer.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsnightlydashboardreducerjs)

## lib/installed-tree.js

**What it is:** It says which is the installed tree of the harness (`~/.tycon/harness` and its neighbors) and whether a path falls inside it, also through the links in `~/.claude`. With that, the write gate denies the agent writing there, in any permission mode: the harness is changed with a pull request to its repo, not by editing the installation.

**Why it exists:** In Claude Code's automatic mode, a write outside the project is approved on its own; besides, each update replaces the tree. A linked working clone does not count. In Codex its sandbox blocks it; with full access it writes.

**Who uses it:** `lib/story-gate.js`, through `on-story-gate.js` and `on-bash-write-gate.js`.

**Where it is tested:** `tycon-pipeline/scripts/tests/installed-tree.test.js` and the bench `59-arbol-instalado.json`.

## test-gate.sh

_(test-gate.sh (AgentSkills) + the «evaluated the threshold» card)_

**What it is:** It measures test coverage on the lines that the story added or modified, and evaluates the 75 % on that number.

**Why it exists:** Requiring it only on new files almost never judged anything. Without a base, diff or report, the result is `null` with a reason, never 0. The threshold comes from `TYCON_COVERAGE_MIN`, from `team-repos.json` or from the default value.

**Who uses it:** The pipeline's test control; the reducer and the dashboard count the runs. In the harness it uses `lib/coverage-wrapper.js` and `lib/node-coverage.js`.

**Where it is tested:** `tycon-pipeline/scripts/tests/test-coverage-parser.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#test-gatesh)

## scripts/nightly/dashboard/prune.js

_(scripts/nightly/dashboard/prune.js + scripts/metrics/collect-findings.js + scripts/lib/rules-catalog.js)_

**What it is:** It sorts each rule of the catalog into states (candidate for retirement, broken, active, untested…) by crossing findings, runs of its reviewer and the bench.

**Why it exists:** The catalog could only grow: «never found anything» and «nobody looked at it» looked the same. It never retires anything: it marks, and a person decides.

**Who uses it:** The dashboard (question 4). It is fed by `scripts/metrics/collect-findings.js`, which the installer launches, and by `scripts/lib/rules-catalog.js`.

**Where it is tested:** `scripts/tests/prune.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsnightlydashboardprunejs)

## pipelines/azure-pipelines-tablero.yml

_(pipelines/azure-pipelines-tablero.yml + scripts/nightly/dashboard/seal.js + scripts/hooks/dashboard-notice.js)_

**What it is:** It is the Azure DevOps nightly pipeline that generates and publishes the team dashboard page, with a seal of date and sources.

**Why it exists:** The page was generated by hand on one machine, went stale and showed data from a single machine without saying so.

**Who uses it:** Azure DevOps every night; `scripts/hooks/dashboard-notice.js` reads the seal (`seal.js`) at session startup and says how old it is.

**Where it is tested:** `scripts/tests/dashboard.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#pipelinesazure-pipelines-tableroyml)

## scripts/controls-bench/report-name.js

**What it is:** It decides the file name of the bench snapshot according to the scope of the run.

**Why it exists:** A narrowed run wrote to the same file as the full snapshot and overwrote it, and the notice showed it as the general state. Depending on someone passing `--json` is a control that does not run. It lives apart because requiring `advisor-runner.js` starts the whole bench.

**Who uses it:** The controls bench (`advisor-runner.js`).

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscontrols-benchreport-namejs)
