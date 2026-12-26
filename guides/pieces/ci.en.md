# CI controls, versions and deployments

Spanish version: [ci.md](ci.md).

The cards of this group of [the harness pieces](../harness-pieces.en.md). Each one says **what** the piece is,
**why it exists**, **who uses it** and **where it is tested**. The detail of each piece is in
[the detail guide](../maintaining/pieces-in-detail.md) (in Spanish), under the same title.

## scripts/lib/tycon-telegram-notify.sh

**What it is:** A script that sends a Telegram notice from Claude Code or Codex: it prints the `message_id`, and `--edit <id>` rewrites the same notice.

**Why it exists:** It allows one notice per batch instead of a cascade. It is outbound only on purpose: a second inbound consumer would break the channel for the other one. Without configuration it exits with code 3 and says so.

**Who uses it:** Any harness session or process that has to send a notice.

**Where it is tested:** `scripts/tests/telegram-notify.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibtycon-telegram-notifysh)

## scripts/ci/release-notes.sh

**What it is:** The canonical `release-notes.sh`: it builds the release notes that the administrator who installs a plugin reads. The `--type plugin|formulario` flag chooses the case.

**Why it exists:** Copied into each repo, nothing keeps the copies the same, and the one missing a filter publishes «Merged PR…» to the administrator.

**Who uses it:** The products' pipelines.

**Where it is tested:** in the organization's private repo, against the team-profile template: `release-notes-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscirelease-notessh)

## scripts/ci/recompute-zip-notes.sh

**What it is:** The forms deployment step: for each ZIP it asks the host which version is published and rewrites the note inside the package.

**Why it exists:** The note must say what changes compared with what is installed, not with the previous build. It exits with code 3 when it could not, so the step turns orange and not green.

**Who uses it:** The products' forms pipelines.

**Where it is tested:** in the organization's private repo, against the team-profile template: `recompute-zip-notes-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscirecompute-zip-notessh)

## scripts/tools/release-notes-parity.js

**What it is:** A control that compares the behavior of the noise filter of each copy of `release-notes.sh` against a fixed corpus of commit messages.

**Why it exists:** An unfiltered copy lets noise into the note or, worse, deletes a real change. It judges against what is expected, not against the majority, and an unreadable copy fails.

**Who uses it:** The daily suite, which `install-tycon-hooks.sh` launches.

**Where it is tested:** in the organization's private repo, against the team-profile template: `release-notes-parity-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptstoolsrelease-notes-parityjs)

## scripts/ci/publish-bump.sh

**What it is:** The single script that commits and publishes the forms version bump for the five products.

**Why it exists:** When two builds finish close together, the second push bounces. It keeps the `Commit: <sha>` mark; without it a form may never get a new version.

**Who uses it:** The pipelines of the five products, through `forms-to-version.sh`.

**Where it is tested:** in the organization's private repo, against the team-profile template: `publish-bump-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscipublish-bumpsh)

## scripts/lib/meter-backup.sh

**What it is:** A function that decides whether the local backup of the SDLC stage meter should run now.

**Why it exists:** If it runs before the Azure nightly process has its turn, it leaves a loose file in `.dashboard/` that breaks the startup `pull`.

**Who uses it:** The installer, which loads it.

**Where it is tested:** `scripts/tests/meter-backup.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibmeter-backupsh)

## scripts/ci/product-scripts-retire.js

**What it is:** The list of the 15 scripts that only the product pipelines run, with the date they leave the core: 15/1/2027.

**Why it exists:** Those scripts belong to an organization's products: their place is the products pack of the team profile. Until that date, the core copy warns on every Azure run; from that date, the test stops while one is left.

**Who uses it:** Whoever maintains the harness: `--insert` adds the warning or updates an old one, and without options it says what is missing.

**Where it is tested:** `scripts/tests/product-scripts-retire.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsciproduct-scripts-retirejs)

## scripts/ci/affected-forms.js

**What it is:** The calculation of which forms to test and build for a change: what changed plus its cone of dependents, derived from the real imports.

**Why it exists:** Testing only what changed misses breakages; building all of them is wasteful. On `main` everything is tested and built. When in doubt it returns all of them, and if it finds no forms it exits with code 3.

**Who uses it:** The forms pipelines and `forms-to-version.sh`.

**Where it is tested:** in the organization's private repo, against the team-profile template: `affected-forms-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsciaffected-formsjs)

## scripts/ci/typecheck-forms.js

**What it is:** The type check (`tsc --noEmit`) of each form that is tested. It says clean, with errors, without tsconfig or not measured.

**Why it exists:** Packaging the forms does not check types, so a type error could live for months on `main` with the tests in green. A package that tsc does not find comes out «not measured», never as an error; that is why it first installs the forms each one imports from.

**Who uses it:** The test stage of the forms pipelines, in warning mode with a review date.

**Where it is tested:** in the organization's private repo, against the team-profile template: `typecheck-forms-template.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscitypecheck-formsjs)

## scripts/ci/forms-to-version.sh

**What it is:** The calculation of which forms get their version bumped in a run.

**Why it exists:** Looking only at `HEAD~1` misses the first merge of a grouped batch, and the change never arrives. It never exits 0 without being able to decide.

**Who uses it:** The pipelines of the five products; it runs in the daily suite from `install-tycon-hooks.sh`.

**Where it is tested:** its own test suite, under `scripts/tests/`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsciforms-to-versionsh)

## scripts/ci/backend-to-version.sh

**What it is:** The decision of whether a backend run brings something new since the last version.

**Why it exists:** Without it, repeating a run or testing the harness left an empty version in staging, the bot's bump on `main` and a production request. When in doubt it creates a version and warns; the `versionarYDesplegar` checkbox forces the usual path.

**Who uses it:** The backend pipeline of each product and the canonical one of the organization pack that ships it.

**Where it is tested:** in the organization's private repo, against the team-profile template: `backend-to-version-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscibackend-to-versionsh)

## scripts/ci/label-prs.sh

_scripts/ci/label-prs.sh + scripts/ci/run-base.sh_

**What it is:** The script that tags each `main` run with `PR-<id>` and writes a summary with the link to each pull request. It shares the base with `forms-to-version.sh` through `scripts/ci/run-base.sh`.

**Why it exists:** With `batch: true` the run groups several merges and its title does not say which ones. It is traceability, not a control: it exits 0 and warns if it could not tag.

**Who uses it:** The `main` build job of each product.

**Where it is tested:** in the organization's private repo, against the team-profile template: `label-prs-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscilabel-prssh)

## scripts/ci/nightly-dod-notice.sh

**What it is:** The Telegram notice of the DoD evidence that the nightly process measures: it compares today's snapshot with the previous one and warns only if it moved.

**Why it exists:** It reads what is published on `origin/main` and does not touch the checkout; reading the disk warned «it did not run» by mistake. A send that does not arrive is retried in the next run.

**Who uses it:** A LaunchAgent on the dev's Mac.

**Where it is tested:** `scripts/tests/nightly-dod-notice.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscinightly-dod-noticesh)

## scripts/ci/sql-compile.js

**What it is:** A control that compiles, without running, each new or modified SQL migration (`database/` or `BD/`) before the commit, and warns without blocking.

**Why it exists:** A syntax error blocks the whole deployment, and nothing else touches a loose `.sql`. «Not compiled» is never read as «compiles». It is turned off with `TYCON_SQL_COMPILE=0`.

**Who uses it:** The global git pre-commit.

**Where it is tested:** `scripts/tests/sql-compile.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscisql-compilejs)

## scripts/ci/check-bash32-quoting.sh

**What it is:** A lint that flags a `$variable` stuck to a non-ASCII character in shell scripts.

**Why it exists:** The bash 3.2 of macOS splits the variable and breaks the text, and the suites do not see it on other interpreters. It is a rule nobody can remember; it needs a control.

**Who uses it:** The pre-commit (on what is staged) and by hand on the repo.

**Where it is tested:** `scripts/tests/bash32-quoting.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscicheck-bash32-quotingsh)

## scripts/ci/public-ci.sh

_scripts/ci/public-ci.sh + scripts/ci/check-public-workflow.js + the connector's shortcut (`ci-fast-path.js`) + the `ci.yml`_

**What it is:** The public repo's CI in a script anyone can run on their machine, plus `scripts/ci/check-public-workflow.js`, which checks the exact shape of `ci.yml`. The run ends in a stable job called `public-ci`.

**Why it exists:** The public repo accepts changes from strangers, and the CI cannot be an untested list of commands. It does not stop at the first red, and a step that could not run is red.

**Who uses it:** The copy's `ci.yml` workflow, the nightly test and whoever contributes.

**Where it is tested:** `scripts/tests/public-ci.test.sh`, `scripts/tests/ci-fast-path.test.js`

**Guide:** [mirror-publishing.md](../maintaining/mirror-publishing.md)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscipublic-cish)

## scripts/ci/lint-baseline.js

_scripts/ci/lint-baseline.js + build/lint/_

**What it is:** The harness lint, with correctness rules only, against a baseline: what was already there does not stop anything; what is new does.

**Why it exists:** An undefined variable or a require of a missing file switch a brake off without warning: hooks let things through on an exception.

**Who uses it:** The pre-commit, on what the commit brings (it installs the tools once per machine; if it cannot, it goes through saying «not reviewed»), and the `lint` step of `public-ci.sh`, with the base's rules.

**Where it is tested:** `scripts/tests/lint-baseline.test.js` and `scripts/tests/public-ci.test.sh`

## scripts/ci/run-base-controls.sh

_(scripts/ci/run-base-controls.sh + scripts/ci/controls-from-base.json + scripts/ci/bench-against-base.js + the `repo-lint` step of public-ci.sh with `--base`)_

**What it is:** The script that reviews a pull request with the base's controls, according to `scripts/ci/controls-from-base.json`, and the bench with the base's cases.

**Why it exists:** A pull request could loosen the control that was blocking it and skip it. Loosening it requires the owner's signature record; if it cannot be run, it is red. What the inventory marks with `sign_on_change` always requires it.

**Who uses it:** The GitHub CI (`ci.yml` through `public-ci.sh --base`) and the validation of pull requests in the maintenance repo.

**Where it is tested:** `scripts/tests/base-controls.test.sh`, `scripts/tests/public-ci.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscirun-base-controlssh)

## scripts/tests/clean-machine.test.sh

_(scripts/tests/clean-machine.test.sh + scripts/tests/clean-machine/ + scripts/tests/fixtures/example-repo/)_

**What it is:** The test that installs the harness in a container with only what the front page asks for and checks that everything works.

**Why it exists:** An empty user folder is not an empty machine: what the harness uses without declaring it only shows up where it is missing. If it cannot measure, it says so and does not give green.

**Who uses it:** The nightly process, the public CI and whoever runs it by hand with `TYCON_CLEAN_MACHINE=1`.

**Where it is tested:** `scripts/tests/clean-machine.test.sh`

**Guide:** [mirror-publishing.md](../maintaining/mirror-publishing.md)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptstestsclean-machinetestsh)

## scripts/ci/check-artifact-paths.js

**What it is:** A control that flags the pipelines that READ from a folder they never FILL.

**Why it exists:** A production deployment that looks for its artifact where nobody leaves it always fails, and spends an approval on each attempt. The control does not judge which folder is the right one: only the inconsistency within a file.

**Who uses it:** The CI and the daily suite, on the published pipelines.

**Where it is tested:** `scripts/tests/artifact-paths.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscicheck-artifact-pathsjs)

## scripts/ci/rollback-guard.sh

**What it is:** The guard that prevents promoting to production a package with a lower version than the installed one.

**Why it exists:** Queuing an old run by hand promoted that package, and the smoke test came out green anyway. It runs before uploading anything, compares with the version installed on the host and exits 2 if the package is lower. If it cannot look, it does not let it through either. There is no way to force the rollback.

**Who uses it:** The four production pipelines.

**Where it is tested:** in the organization's private repo, against the team-profile template: `rollback-guard-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscirollback-guardsh)

## scripts/ci/smoke-plugin.sh

_(scripts/ci/smoke-plugin.sh + scripts/ci/smoke-forms.sh)_

**What it is:** The smoke tests that verify the package installed on the server and validate everything the package brings before querying.

**Why it exists:** The name, version or size that come in the ZIP could alter the URL, run commands or give green without having verified. What does not pass the allowlist is not queried and the smoke test comes out red; when a form fails, it says why.

**Who uses it:** The deployment pipelines of each product, which publish `scripts/ci` from `main`.

**Where it is tested:** in the organization's private repo, against the team-profile template: `smoke-template.test.sh`, `smoke-forms-reason-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscismoke-pluginsh)

## scripts/ci/deploy-plugin.sh

**What it is:** The script that deploys a plugin to its server: it uploads without marking, asks, migrates, activates and only at the end marks it as current.

**Why it exists:** Every different order left production broken with the run in green. It does not block on empty configuration options: the server creates them empty and the version starts anyway, so it ends in green and warns which ones were left empty, to be filled in the plugin panel.

**Who uses it:** The deployment pipelines of each product, which publish `scripts/ci` from `main`.

**Where it is tested:** in the organization's private repo, against the team-profile template: `deploy-plugin-template.test.sh`, `deploy-plugin-config-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscideploy-pluginsh)

## scripts/ci/deploy-record.sh

**What it is:** The helper that records each approved deployment in its own run, with a log line and tags.

**Why it exists:** Without it the harness did not know what reached each server or when. Recording never changes the smoke test's verdict.

**Who uses it:** The smoke tests and `deploy-plugin.sh`, which load it inside an Azure run.

**Where it is tested:** in the organization's private repo, against the team-profile template: `deploy-record-template.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscideploy-recordsh)

## scripts/ci/check-product-parity.js

**What it is:** A control that compares the products' pipelines and says whether they do the same thing, reading what is published on `origin/main`.

**Why it exists:** Comparing by hand is not enough, and no review found the differences. A legitimate difference is declared with a reason and a review date; what could not be measured never comes out green.

**Who uses it:** The nightly review and the daily suite; the list of products lives in `scripts/ci/product-parity.json`.

**Where it is tested:** `scripts/tests/product-parity.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscicheck-product-parityjs)

## scripts/ci/check-trigger-without-docs.js

**What it is:** A control that tests whether a documentation-only merge would trigger a build, a deployment and a production request, and whether the same pipeline does trigger with code.

**Why it exists:** A change without a single line of code bumped the version and asked for production approval, because of `.tycon/**` paths in the filter or pipelines without a path filter.

**Who uses it:** The daily suite, on the published trigger of each pipeline; the repos come from `product-parity.json`.

**Where it is tested:** `scripts/tests/trigger-without-docs.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscicheck-trigger-without-docsjs)

## scripts/ci/check-tests-without-ci.js

**What it is:** A control that says, repo by repo, whether there are browser tests that no pipeline runs, and whether at least the merge gate covers them.

**Why it exists:** Written tests went almost a month without running because the pipeline never wired them; the previous notice looked at the gate, not at the pipeline.

**Who uses it:** Whoever writes browser tests, by hand; the repos come from `product-parity.json`. It warns and does not block.

**Where it is tested:** `scripts/tests/tests-without-ci.test.sh`

## scripts/tests/hidden-window.test.js

**What it is:** The control that blocks every process launch, in the code that runs on the developer's machine, that does not ask for the hidden window (`windowsHide`).

**Why it exists:** On Windows, a process without a console that launches a console program without that option opens a visible window: with hundreds of git calls per minute, a rain of windows. Each folder of `scripts/` is declared inside or outside, with its reason.

**Who uses it:** The public CI, on each pull request.

**Where it is tested:** `scripts/tests/hidden-window.test.js`, with its reader in `scripts/tests/lib/hidden-window-scan.js`

## scripts/tools/test-changed.js

**What it is:** "Test what I touched": the suites of what changed, picked as a pull request's CI does and run through the portable runner within a time budget, plus the bench of the touched scripts and the repo rules. It exits with the real code.

**Why it exists:** The first warning of a red arrived 30 to 70 minutes after the edit.

**Who uses it:** Whoever works on the harness; the short path, with `--lane` (the suites of what changed since the last green run or, without one, of the whole branch, up to 30); and the push (`pre-push-repo-rules.js`): suites under 15 s, a 90 s cap, only reporting.

**Where it is tested:** `scripts/tests/test-changed.test.js`; the push, in `scripts/tests/pre-push-repo-rules.test.js`

**Guide:** [test-execution-discipline](../test-execution-discipline.en.md)

## scripts/tools/ready-to-queue.js

**What it is:** "Ready to queue?": it says yes or no for an open pull request and, with no, each reason with its code, in the order to fix them. The decision lives in a single function, `scripts/lib/ready-to-queue.js`, with no network.

**Why it exists:** Each session decided by hand whether a pull request was ready, and one got in with a red nobody had looked at. Not knowing is never "yes": it exits 3, "not measured". On a pull request to the harness repo it also checks the machine's team profile layer against the pull request's head: a version already in main did not install with the team's real profile. If the layer does not hold, it is "no"; if it cannot be measured (the machine has no layer, or the clone lacks the head), it says so on a separate line and does not block.

**Who uses it:** Whoever is about to queue a pull request, by hand; the startup notice's background read, which re-queues only with a yes. Before re-queuing one on its own, the background read also checks the team profile against its head, once per head and with a time cap: if it does not hold, it leaves the pull request waiting and says so; if it could not be measured, it re-queues it as before.

**Where it is tested:** `scripts/tests/ready-to-queue.test.js`

## scripts/ci/check-branch-rules.js

**What it is:** It compares the rule of the harness repo's main branch with what `scripts/ci/branch-rules.json` declares: the merge queue, the required checks and the code scanning tools. Requiring more is not red; requiring less is, and it names what is missing.

**Why it exists:** The queue lets in what the rule requires and nothing more: if someone drops a check from the rule, pull requests get in without that check looking at them, and nobody notices. Changing the rule is the owner's call; this list follows it.

**Who uses it:** The startup notice's background read, once a day; the next startup says the red or the "not measured". By hand: `node scripts/ci/check-branch-rules.js`.

**Where it is tested:** `scripts/tests/check-branch-rules.test.js`

## scripts/ci/check-escape-expiry.js

**What it is:** The check that escapes expire. Every variable that turns off or weakens a check and every excluded suite carry a date and a task. Without them, or from their date on, it is red; 14 days before, it warns. A pull request that closes an escape's task and leaves the escape in place is red too, Windows gaps included.

**Why it exists:** An escape without a date can stay forever: a suite excluded "until the design is chosen" stayed out after the fix and hid a broken brake. Nothing changes on the machines; what expires is the declaration.

**Who uses it:** The public CI, on every pull request (the `escape-expiry` step). By hand: `node scripts/ci/check-escape-expiry.js`.

**Where it is tested:** `scripts/tests/escape-expiry.test.js`
