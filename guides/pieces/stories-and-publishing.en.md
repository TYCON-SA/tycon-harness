# Stories, the gate and publishing

Spanish version: [stories-and-publishing.md](stories-and-publishing.md).

The cards of this group of [the harness pieces](../harness-pieces.en.md). Each one says **what** the piece is,
**why it exists**, **who uses it** and **where it is tested**. The detail of each piece is in
[the detail guide](../maintaining/pieces-in-detail.md) (in Spanish), under the same title.

## scripts/tools/tycon-backfill-followups.js

**What it is:** A Node script without dependencies that syncs the `followed_up_by:` back-links of the parent stories from the children's `followup_of:`. It has a dry-run mode, `--apply` and `--render-table`.

**Why it exists:** A signed story can gather follow-ups in another epic without a back-link visible from the parent.

**Who uses it:** Whoever maintains stories; it complements the `tycon-story-followup-link` hook and the story validator's rule.

**Where it is tested:** `scripts/tests/backfill-discovery.test.js`

**Guide:** [story-format.en.md](../../story-format.en.md)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptstoolstycon-backfill-followupsjs)

## scripts/lib/lint-story-frontmatter.js

**What it is:** A Node script without dependencies that checks that each story's frontmatter can be read by the harness, with the same criterion the other tools use.

**Why it exists:** When the frontmatter cannot be read, the tools skip the story silently. It decides by the declared identity, not by the file name.

**Who uses it:** Each repo's `.githooks/pre-commit`, on the stories of the commit.

**Where it is tested:** `scripts/tests/lint-story-detector.test.sh`

**Guide:** [story-format.en.md](../../story-format.en.md)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsliblint-story-frontmatterjs)

## guides/wiki-topics.md

_guides/wiki-topics.md + scripts/tools/lint-wiki.sh_

**What it is:** The wiki-by-topics pattern: a living summary of the specs repo, with alignment in both directions between story and topic, checked by `lint-wiki.sh`.

**Why it exists:** It keeps the repo's summary aligned with its stories without copying the script into each repo.

**Who uses it:** The `.githooks/pre-commit` of the specs repos that adopt it.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guideswiki-topicsmd)

## scripts/hooks/engram-pre-commit.sh

**What it is:** A `PreToolUse` hook that, before `git commit`, runs `engram sync --project <name>` and adds `.engram/` to the commit.

**Why it exists:** So that the memory chunks travel with the commit. It only acts if the repo has `.engram-project`, and it fails open. On `git push` it does nothing. It cross-checks the index against its files with `scripts/lib/manifest-engram.js`.

**Who uses it:** The `install-tycon-hooks.sh` installer registers it; it runs on its own on each commit.

**Where it is tested:** no suite of its own

**Guide:** [engram-workflow.md](../integrations/engram-workflow.md) (in Spanish)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksengram-pre-commitsh)

## scripts/lib/manifest-engram.js

**What it is:** `scripts/lib/manifest-engram.js`, the single criterion of whether the memory index declares all its files.

**Why it exists:** A memory file without an entry in the index does not exist for the other machines, and gives no error. It has a repair command that rescues the exact entry from the git history.

**Who uses it:** The commit hook, the daily notice and the CI gate's check.

**Where it is tested:** its own suite and the bench case `04-rebuild-engram.json`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibmanifest-engramjs)

## guides/ci-gate.md

_guides/ci-gate.md + scripts/ci/tycon-ci-gate.js_

**What it is:** The CI gate: the harness controls that can be decided with the repo and nothing else.

**Why it exists:** The local controls depend on the machine; a commit from the web or without the harness skips them. It checks the frontmatter, the closing evidence and the reviewers' record.

**Who uses it:** The pipelines of the specs repos and their `.githooks/pre-commit` (with `--staged`).

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesci-gatemd)

## scripts/hooks/lane-llm-notice.js

**What it is:** The startup notice of the quick fixes, with `--report`: how many there were and how they were signed.

**Why it exists:** The quick fix opens the gate without a story, and the coordinator can sign it without asking. Its trace stays in a file nobody would read; this notice reports it, only when there is a new one.

**Who uses it:** The startup hook, and the owner, who looks at what the coordinator signed. It is turned off with `TYCON_LANE_LLM_NOTICE=0`.

**Where it is tested:** `scripts/tests/lane-llm-notice.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshookslane-llm-noticejs)

## guides/maintaining/controls-bench.md

_guides/maintaining/controls-bench.md + scripts/controls-bench/_

**What it is:** The test bench of the harness controls, in Claude Code and in Codex.

**Why it exists:** A control you have to remember to invoke does not run; the controls need their own control. It runs deterministic cases (`runner.js`) and live fire (`live-fire.js`).

**Who uses it:** Whoever maintains the harness; the installer checks it daily and `bench-notice.js` warns at startup.

**Where it is tested:** `scripts/controls-bench/`

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesmaintainingcontrols-benchmd)

## build/

_build/ + adapters/_

**What it is:** The generator of the migration to Codex: `build/generate.js` translates the canonical advisors into Codex configurations.

**Why it exists:** The advisors are written once and Codex consumes them translated. `build/equivalences.json` is the only table of names.

**Who uses it:** The pre-commit of the harness and of the skills repo; `build/check.js` checks freshness and `build/check-hook-coverage.js` requires cases in the bench.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#build)

## guides/maintaining/codex-divergence-inventory.md

**What it is:** The piece-by-piece inventory of what changes between Claude Code and Codex: hooks, advisors, steps, MCP servers, guides and skills.

**Why it exists:** It classifies each piece as a wrapper, a name or nonexistent, so that no asymmetry exists without being written down.

**Who uses it:** Whoever ports a piece to Codex, before porting it.

**Where it is tested:** no suite of its own

**Guide:** [codex-divergence-inventory.md](../maintaining/codex-divergence-inventory.md) (in Spanish)

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesmaintainingcodex-divergence-inventorymd)

## scripts/publishing/detector.js

_scripts/publishing/_

**What it is:** The detector of what cannot go out in an open source publication: terms from the private deny list and generic patterns such as credentials, machine paths and real emails.

**Why it exists:** Checking it by eye before each publication does not scale. It exits 0 clean, 1 with findings, 2 if it could not look.

**Who uses it:** The exporter, the public repo's CI and the publishing guards.

**Where it is tested:** `scripts/tests/publishing-detector.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptspublishingdetectorjs)

## scripts/publishing/third-party-skills.json

_scripts/publishing/ + guides/maintaining/mirror-publishing.md_

**What it is:** The `third-party-skills.json` manifest of third-party skills: who owns each folder and, for what is not ours, the source repo, commit and tree hash.

**Why it exists:** What is not ours is referenced and not copied, because the public copy cannot carry it (some have a proprietary license) and every machine must have the same content.

**Who uses it:** `third-party-coverage.js`, `install-third-party.js` (inside `install-tycon-hooks.sh`) and `pipeline.js tooling-expected`.

**Where it is tested:** `third-party-skills.test.js`, `install-third-party.test.sh`, `third-party-real.test.sh` and `third-party-origin.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptspublishingthird-party-skillsjson)

## scripts/publishing/export.js

_scripts/publishing/ + guides/maintaining/mirror-publishing.md_

**What it is:** What is left of the exporter of the public copy: the readers of git objects and of the public repo's name. It no longer builds copies nor classifies; run by hand it exits 2.

**Why it exists:** The daily verification, the request for its token and the names brakes read a commit's tree and the public repo's name the same way, from a single place.

**Who uses it:** `mirror.js`, the publishing token request and the names brakes.

**Where it is tested:** `scripts/tests/export.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptspublishingexportjs)

## scripts/publishing/mirror.js

_scripts/publishing/ + guides/maintaining/mirror-publishing.md_

**What it is:** `mirror.js` carries the exporter's copy to the public GitHub repo by a single path, with the `plan`, `first`, `sync` and `verify` subcommands.

**Why it exists:** It avoids manual pushes and names that slip through. The name of the public repo comes from `public-repos.json`; the token, from `TYCON_MIRROR_TOKEN`.

**Who uses it:** The publishing pipeline, with its token issued by `scripts/publishing/github-app-token.js`.

**Where it is tested:** `scripts/tests/mirror.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptspublishingmirrorjs)

## pipelines/azure-pipelines-public-leak-check.yml

_pipelines/azure-pipelines-public-leak-check.yml + scripts/tests/mirror-pipeline.test.sh + scripts/ci/verify-notice.js + guides/maintaining/mirror-publishing.md_

**What it is:** The pipeline that runs `mirror.js`, in two stages: one decides and the other publishes or verifies.

**Why it exists:** Nobody publishes from their machine or has the credential. The stage that uses the key only starts if the first one authorizes it.

**Who uses it:** Each merge to `main`, the daily run and whoever queues it by hand. `scripts/ci/verify-notice.js` builds the Telegram notice.

**Where it is tested:** `scripts/tests/mirror-pipeline.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#pipelinesazure-pipelines-public-leak-checkyml)

## scripts/hooks/public-push-guard.js

_scripts/hooks/public-push-guard.js + scripts/hooks/git-pre-push-global.sh + .githooks/pre-push + integrations/github/scripts/command-reader.js + scripts/ci/pr-texts.js + guides/maintaining/mirror-publishing.md_

**What it is:** The guard before publishing: a git `pre-push` and a `gh` guard that review what goes to a public remote.

**Why it exists:** With the harness written directly in the public repo, a pushed branch is already public and there is no exporter in between.

**Who uses it:** Git on each push (global hook), the `gh` guard and the validation of each pull request, in `range` mode.

**Where it is tested:** `scripts/tests/public-push-guard.test.js`, `scripts/tests/githook-pre-push.test.sh` and `scripts/tests/gh-pr.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshookspublic-push-guardjs)

## scripts/tools/merge-pr.js

_scripts/tools/merge-pr.js + scripts/tests/merge-pr.test.js + skills/tycon-merge-to-main/steps/step-09b-create-change-request.md + scripts/setup/harness/version-order.js_

**What it is:** A tool with six commands (`plan`, `update-branch`, `bump-version`, `wait-checks`, `message`, `check-version`) that the merge skill uses when the repo lives on GitHub. It neither creates nor merges the pull request.

**Why it exists:** On GitHub the server does not complete a pull request on its own, and the merge sets the version number. It also says where the full suites run, according to `merge_suites` in `team-repos.json`.

**Who uses it:** The `tycon-merge-to-main` skill.

**Where it is tested:** `scripts/tests/merge-pr.test.js` and `scripts/tests/team-repos.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptstoolsmerge-prjs)

## scripts/ci/version-tag.js

_scripts/ci/version-tag.js + .github/workflows/version-tag.yml + scripts/setup/harness/version-order.js + scripts/tests/version-by-merge.test.js_

**What it is:** `version-tag.js tag` puts the `v<number>` tag on the `main` commit the Windows night tested whole and green: one version per day. A person approves the second one of the day and the urgent one, launched by hand.

**Why it exists:** A tag sets the version number, not each pull request: that way two pull requests in parallel never take the same number, and no version comes out without its Windows test.

**Who uses it:** The `version-tag.yml` workflow; installed machines read the tag when they look for updates.

**Where it is tested:** `scripts/tests/version-by-merge.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsciversion-tagjs)

## scripts/setup/npm/index.js

_scripts/setup/npm/index.js + home-paths.json + package.json + README.md_

**What it is:** The installer of the npm package `@tyconsa/harness` (binary `tycon-harness`), which runs with `npx`.

**Why it exists:** It gives a single installation line, the same on Windows, Mac and Linux. The package does not bring the harness: it downloads it from GitHub and ends in `harness.js install`.

**Who uses it:** Whoever tries the harness from another organization.

**Where it is tested:** `scripts/tests/npx-installer.test.sh` and `scripts/tests/npm-package.test.js`

**Guide:** [npm-package.md](../maintaining/npm-package.md) (in Spanish)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupnpmindexjs)

## .github/workflows/npm-publish.yml

_.github/workflows/npm-publish.yml + scripts/ci/check-public-workflow.js `--publisher` + scripts/tests/npm-publish-workflow.test.js_

**What it is:** A workflow that publishes the installer package from the public CI, without a stored token, with npm's provenance record.

**Why it exists:** It avoids storing credentials. It publishes in stages: the version waits for the approval of a person with 2FA. It is enabled with the `NPM_PUBLISH_ENABLED` variable.

**Who uses it:** The public CI, on each push to `main` that touches `scripts/setup/npm/**`, or by hand.

**Where it is tested:** `scripts/tests/npm-publish-workflow.test.js`

**Guide:** [guides/maintaining/npm-package.md](../maintaining/npm-package.md) (in Spanish)

**Detail:** [see](../maintaining/pieces-in-detail.md#githubworkflowsnpm-publishyml)

## scripts/ci/npm-package-version.js

_scripts/ci/npm-package-version.js + the `version` step of scripts/ci/public-ci.sh_

**What it is:** A rule that requires bumping the semver version of the npm package when a pull request touches `scripts/setup/npm/`.

**Why it exists:** npm refuses to republish a version, and it is better to find out in the pull request and not after the merge.

**Who uses it:** The `version` step of the public CI.

**Where it is tested:** `scripts/tests/npm-package.test.js` and `scripts/tests/public-ci.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscinpm-package-versionjs)

## scripts/setup/harness/team-init.js

_scripts/setup/harness/team-init.js + the `harness.js team-init` command + getting-started/reference.md_

**What it is:** The guided onboarding of an organization: it builds the team profile repo with `team-layer.json`, `team-profile.json` and `team-repos.json`.

**Why it exists:** Copying the example by hand is easy to break, and the error only shows up when installing with `--team`. It validates with the same readers that stack the layer and writes nothing if something fails.

**Who uses it:** Whoever onboards an organization.

**Where it is tested:** `scripts/tests/harness-team-init.test.sh` and `scripts/tests/team-stories-templates.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupharnessteam-initjs)

## scripts/setup/harness/team-local.js

_scripts/setup/harness/team-local.js + `harness.js team-init --local` + `--team <folder>`_

**What it is:** The team layer read from a git repo on the machine: the profile of a person who works alone, without an account or a remote repo.

**Why it exists:** A solo dev's own reviewers stayed only in the installation, and the update deleted them. Their place is the profile repo. It is read like a remote repo: only what is committed on `main`, with the same closed list and validation, without running anything from the repo.

**Who uses it:** The installer and the update, when the profile is a folder.

**Where it is tested:** `scripts/tests/harness-team-local.test.js` and `scripts/tests/harness-team-init.test.sh` (T46 to T48)

## scripts/publishing/new-names.js

_scripts/publishing/ + guides/maintaining/mirror-publishing.md_

**What it is:** The guard against new real names in what is published.

**Why it exists:** A commit that puts the name of a client, a person, a server or a machine into a public file is not created. It looks at the net change per file, so as not to block touch-ups. It is turned off with `TYCON_NEW_NAMES=0`.

**Who uses it:** The pre-commit of the harness and of agent-skills, and the diff of each pull request. The exporter decides what goes out.

**Where it is tested:** `scripts/tests/new-names.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptspublishingnew-namesjs)

## scripts/lib/legacy-names.js

_scripts/lib/legacy-names.js/.sh/.ps1 + scripts/lib/renames.json + guides/maintaining/english-names.md_

**What it is:** A library that keeps an old name working while the rename to English lasts, according to the `renames.json` map.

**Why it exists:** Renaming without breaking anyone: old variables, options, files and keys do the same as the new ones until `retire_after`.

**Who uses it:** The renamed scripts and the installer, which rewrites the machine's old paths with `--migrate-machine`.

**Where it is tested:** `scripts/tests/legacy-names.test.js` and `scripts/tests/legacy-names-install.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsliblegacy-namesjs)

## scripts/ci/legacy-options.sh and legacy-options.js

_scripts/ci/legacy-options.sh/.js + guides/maintaining/english-names.md_

**What it is:** A translator that turns the old options of the product pipelines into the new ones in the `scripts/ci` scripts.

**Why it exists:** The old options keep working until retirement, also from the `arnes-ci` artifact, which does not carry the general library.

**Who uses it:** The `scripts/ci` scripts called by the products' pipelines.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscilegacy-optionssh-y-legacy-optionsjs)

## scripts/publishing/spanish-names.js

_scripts/publishing/ + scripts/lib/spanish-words.json + guides/maintaining/english-names.md_

**What it is:** The guard against new Spanish names in what the machine runs: paths, options, subcommands, variables and keys.

**Why it exists:** Someone from outside has to be able to use the core without reading Spanish. A Spanish name that already existed passes and is renamed in batches. It is turned off with `TYCON_SPANISH_NAMES=0`.

**Who uses it:** The pre-commit of the harness and of agent-skills, and the diff of each pull request.

**Where it is tested:** `scripts/tests/spanish-names.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptspublishingspanish-namesjs)

## scripts/publishing/internal-history.js

_scripts/publishing/internal-history.js + internal-history.json + guides/maintaining/mirror-publishing.md_

**What it is:** The control against internal history in the prose that is published, and in comments with `--zone comment`.

**Why it exists:** A story number, a batch code or a case with its link lead nowhere from outside. Since we write directly in the public repo, what is written is what goes out.

**Who uses it:** The pre-commit and the diff of each change request.

**Where it is tested:** `scripts/tests/internal-history-guard.test.js` and `scripts/tests/code-comments.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptspublishinginternal-historyjs)

## scripts/lib/estimates.js

**What it is:** Each repo's estimates record: it only grows, and the last line is the one that counts.

**Why it exists:** Without it, the error of an estimate is not measured.

**Who uses it:** `tycon-create-story`, the pipeline, the site and the pull request.

**Where it is tested:** `scripts/tests/estimates.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibestimatesjs)

## scripts/lib/similar-stories.js

**What it is:** Closed stories similar to a new one, with their real hours.

**Why it exists:** They give something to compare with when estimating; without measured hours, nothing.

**Who uses it:** `tycon-create-story`.

**Where it is tested:** `scripts/tests/similar-stories.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibsimilar-storiesjs)

## skills/tycon-pipeline/scripts/lib/real-hours.js

**What it is:** A story's real hours, according to the clock.

**Why it exists:** The error is measured against recorded hours, never guessed ones.

**Who uses it:** `pipeline.js estimate-real`.

**Where it is tested:** `skills/tycon-pipeline/scripts/tests/estimate-real.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibreal-hoursjs)
