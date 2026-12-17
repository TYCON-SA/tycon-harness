# The harness pieces

Spanish version: [harness-pieces.md](harness-pieces.md).

This is the index of the pieces. Each piece has its card in its group's file, in `guides/pieces/`; below is each
group with the list of its pieces. Each card says, in a few lines, **what** the piece is, **why it exists**, **who
uses it** and **where it is tested**, with its guide if it has one. Its title `## <path>` is the piece: you search by
name, and in the list it goes with the files that come with it.
A new card goes in the group it belongs to and is added to its list; a full group is split in two.
The detail of each piece (how it is calibrated, what it measures, its test net) is in
[the detail guide](maintaining/pieces-in-detail.md), under the same title; the reason for each line, in the code header.

## Where each thing lives

The harness tree as it is today, with the full path of each folder.

```
INDEX.md · README.md · README.es.md · INSTALL.md · story-format.md · engram-version · team-profile.json
scripts/install-tycon-hooks.sh · .ps1   called by each machine's startup line
scripts/setup/              install each machine and keep it up to date
scripts/hooks/              what the installer registers + the two global git hooks — flat
scripts/ci/                 commit and pull request controls (the products copy it whole)
scripts/nightly/            what runs in Azure with nobody around:
  scripts/nightly/dashboard/ · scripts/nightly/dependencies/ · scripts/nightly/open-prs/ · scripts/nightly/watcher/
scripts/instincts/          the instincts: the upload to the mailbox and the night that proposes (an operations pipeline runs it)
scripts/tools/              by hand: audits and utilities
  scripts/tools/harness-map/     the harness map
scripts/lib/                libraries + what two or more stages call
scripts/controls-bench/ · scripts/metrics/ · scripts/production/ · scripts/publishing/ · scripts/tests/
guides/                     the guides for using the harness
  guides/integrations/       the optional integrations (Azure DevOps, time tracking, CodeGraph, engram, instincts)
  guides/maintaining/        the ones for whoever maintains the harness
  guides/pieces/             the card of each piece, one file per group (the index is guides/harness-pieces.md)
claude-md-blocks/ · commands/ · adapters/ · build/
mods/harness-mods/          the harness's Claude Code mods (the run banner, /pipeline, /mods)
pipelines/                  the six azure-pipelines-*.yml
  pipelines/templates/      their shared pieces
packs/                      its README and go/ (the Go pack, turned off); a team's (reviewers, skills, guides, templates) arrive with its profile
examples/packs/             example packs to copy: they are neither installed nor activated
docs/charla/                the harness talk and map, to tell others about it (HTML pages that open without a server)
inbox/                      what is waiting for someone to decide
  inbox/instincts/          the mined instincts
  inbox/dependencies/ · inbox/watcher/   the cards of the two nightly processes
specs/ · qa/ · tasks/
onboarding/
  onboarding/mini-class/    the mini-class
artifacts/
.engram/ · .advisors/ · .dashboard/ · .tycon/ · .githooks/ · _bmad/
```

**The four rules**

1. **Location.** A file lives in the stage where it does its work. What two or more stages call goes in
   `scripts/lib/`. What the installer registers and the global git hooks go in `scripts/hooks/`, flat: the
   installer only looks for them there.
2. **The order** (what runs when) lives in the installer's list and in the harness map. Never in numbered
   folders.
3. **Role suffix** (`-guard` blocks, `-notice` warns, `-meter` measures) only on what gets renamed anyway. What is already
   in English without a suffix stays as it is.
4. **The `type` of each piece in the map** (skill, reviewer, script, guide…) is derived by
   the map census from its path. It is not typed by hand.

Old paths called from outside the repo keep working: the old path keeps a replacement that launches the
new one, until it is retired.

---

## Guides, packs and configuration

In [pieces/guides.en.md](pieces/guides.en.md):

- [guides/harness-pieces.md](pieces/guides.en.md#guidesharness-piecesmd)
- [guides/what-the-harness-does.md](pieces/guides.en.md#guideswhat-the-harness-doesmd)
- [artifacts/mapa-arnes.html](pieces/guides.en.md#artifactsmapa-arneshtml)
- [story-format.md](pieces/guides.en.md#story-formatmd)
- [guides/integrations/engram-workflow.md](pieces/guides.en.md#guidesintegrationsengram-workflowmd)
- [guides/git-commit-conventions.md](pieces/guides.en.md#guidesgit-commit-conventionsmd)
- [guides/workflow-orchestration.md](pieces/guides.en.md#guidesworkflow-orchestrationmd)
- [guides/agent-architecture.md](pieces/guides.en.md#guidesagent-architecturemd)
- [packs/ (agent-skills) — reviewer packs](pieces/guides.en.md#packs-agent-skills--reviewer-packs)
- [scripts/lib/tycon-config.js + team-profile.json — the harness configuration](pieces/guides.en.md#scriptslibtycon-configjs--team-profilejson--the-harness-configuration)
- [guides/reviewer-rules.md](pieces/guides.en.md#guidesreviewer-rulesmd)
- [guides/maintaining/bmad-contract.md](pieces/guides.en.md#guidesmaintainingbmad-contractmd)
- [guides/advisor-rules-catalog.md](pieces/guides.en.md#guidesadvisor-rules-catalogmd)
- [guides/accov-governance-protocol.md](pieces/guides.en.md#guidesaccov-governance-protocolmd)
- [guides/guide-update-proposals.md](pieces/guides.en.md#guidesguide-update-proposalsmd)
- [guides/definition-of-done.md](pieces/guides.en.md#guidesdefinition-of-donemd)
- [guides/test-execution-discipline.md](pieces/guides.en.md#guidestest-execution-disciplinemd)
- [guides/git-worktrees.md](pieces/guides.en.md#guidesgit-worktreesmd) _(guides/git-worktrees.md + scripts/tools/tycon-worktree.sh)_

## CI controls, versions and deployments

In [pieces/ci.en.md](pieces/ci.en.md):

- [scripts/lib/tycon-telegram-notify.sh](pieces/ci.en.md#scriptslibtycon-telegram-notifysh)
- [scripts/ci/release-notes.sh](pieces/ci.en.md#scriptscirelease-notessh)
- [scripts/ci/recompute-zip-notes.sh](pieces/ci.en.md#scriptscirecompute-zip-notessh)
- [scripts/tools/release-notes-parity.js](pieces/ci.en.md#scriptstoolsrelease-notes-parityjs)
- [scripts/ci/publish-bump.sh](pieces/ci.en.md#scriptscipublish-bumpsh)
- [scripts/lib/meter-backup.sh](pieces/ci.en.md#scriptslibmeter-backupsh)
- [scripts/ci/product-scripts-retire.js](pieces/ci.en.md#scriptsciproduct-scripts-retirejs)
- [scripts/ci/affected-forms.js](pieces/ci.en.md#scriptsciaffected-formsjs)
- [scripts/ci/typecheck-forms.js](pieces/ci.en.md#scriptscitypecheck-formsjs)
- [scripts/ci/forms-to-version.sh](pieces/ci.en.md#scriptsciforms-to-versionsh)
- [scripts/ci/backend-to-version.sh](pieces/ci.en.md#scriptscibackend-to-versionsh)
- [scripts/ci/label-prs.sh](pieces/ci.en.md#scriptscilabel-prssh)
- [scripts/ci/nightly-dod-notice.sh](pieces/ci.en.md#scriptscinightly-dod-noticesh)
- [scripts/ci/sql-compile.js](pieces/ci.en.md#scriptscisql-compilejs)
- [scripts/ci/check-bash32-quoting.sh](pieces/ci.en.md#scriptscicheck-bash32-quotingsh)
- [scripts/ci/public-ci.sh](pieces/ci.en.md#scriptscipublic-cish)
- [scripts/ci/lint-baseline.js](pieces/ci.en.md#scriptscilint-baselinejs) _(scripts/ci/lint-baseline.js + build/lint/)_
- [scripts/ci/run-base-controls.sh](pieces/ci.en.md#scriptscirun-base-controlssh) _(scripts/ci/run-base-controls.sh + scripts/ci/controls-from-base.json + scripts/ci/bench-against-base.js + the `repo-lint` step of public-ci.sh with `--base`)_
- [scripts/tests/clean-machine.test.sh](pieces/ci.en.md#scriptstestsclean-machinetestsh) _(scripts/tests/clean-machine.test.sh + scripts/tests/clean-machine/ + scripts/tests/fixtures/example-repo/)_
- [scripts/ci/check-artifact-paths.js](pieces/ci.en.md#scriptscicheck-artifact-pathsjs)
- [scripts/ci/rollback-guard.sh](pieces/ci.en.md#scriptscirollback-guardsh)
- [scripts/ci/smoke-plugin.sh](pieces/ci.en.md#scriptscismoke-pluginsh) _(scripts/ci/smoke-plugin.sh + scripts/ci/smoke-forms.sh)_
- [scripts/ci/deploy-plugin.sh](pieces/ci.en.md#scriptscideploy-pluginsh)
- [scripts/ci/deploy-record.sh](pieces/ci.en.md#scriptscideploy-recordsh)
- [scripts/ci/check-product-parity.js](pieces/ci.en.md#scriptscicheck-product-parityjs)
- [scripts/ci/check-trigger-without-docs.js](pieces/ci.en.md#scriptscicheck-trigger-without-docsjs)
- [scripts/ci/check-tests-without-ci.js](pieces/ci.en.md#scriptscicheck-tests-without-cijs)
- [scripts/tests/hidden-window.test.js](pieces/ci.en.md#scriptstestshidden-windowtestjs)
- [scripts/tools/test-changed.js](pieces/ci.en.md#scriptstoolstest-changedjs)
- [scripts/tools/ready-to-queue.js](pieces/ci.en.md#scriptstoolsready-to-queuejs)
- [scripts/ci/check-branch-rules.js](pieces/ci.en.md#scriptscicheck-branch-rulesjs)

## Pipeline libraries

In [pieces/pipeline.en.md](pieces/pipeline.en.md):

- [skills/tycon-pipeline/scripts/lib/first-story.js — the machine's first story](pieces/pipeline.en.md#skillstycon-pipelinescriptslibfirst-storyjs--the-machines-first-story)
- [skills/tycon-pipeline/scripts/lib/models.js — the model for each pipeline job](pieces/pipeline.en.md#skillstycon-pipelinescriptslibmodelsjs--the-model-for-each-pipeline-job)
- [scripts/lib/models-env.js — Claude Code variables on another provider](pieces/pipeline.en.md#scriptslibmodels-envjs--claude-code-variables-on-another-provider)
- [scripts/lib/nightly-model.js — the model of the nightly process](pieces/pipeline.en.md#scriptslibnightly-modeljs--the-model-of-the-nightly-process)
- [scripts/lib/nightly-call.js — the call to the nightly model](pieces/pipeline.en.md#scriptslibnightly-calljs--the-call-to-the-nightly-model)
- [skills/tycon-pipeline/scripts/lib/run-size.js — the size of the run](pieces/pipeline.en.md#skillstycon-pipelinescriptslibrun-sizejs--the-size-of-the-run)
- [skills/tycon-pipeline/scripts/lib/suite-times.js — times and concurrent suites](pieces/pipeline.en.md#skillstycon-pipelinescriptslibsuite-timesjs--times-and-concurrent-suites)
- [skills/tycon-pipeline/scripts/lib/story-review-record.js — the story review before coding](pieces/pipeline.en.md#skillstycon-pipelinescriptslibstory-review-recordjs--the-story-review-before-coding)
- [skills/tycon-pipeline/scripts/lib/runtime-waiver.js — the matrix signature record](pieces/pipeline.en.md#skillstycon-pipelinescriptslibruntime-waiverjs--the-matrix-signature-record)
- [scripts/lib/work-modes.js — the work modes](pieces/pipeline.en.md#scriptslibwork-modesjs--the-work-modes)
- [skills/tycon-pipeline/scripts/lib/topics.js — the topics the harness recognizes](pieces/pipeline.en.md#skillstycon-pipelinescriptslibtopicsjs--the-topics-the-harness-recognizes)
- [scripts/lib/work-rules.js — the rules that add controls](pieces/pipeline.en.md#scriptslibwork-rulesjs--the-rules-that-add-controls)
- [scripts/tools/risk-vs-topics.js — what today's rule marks and the topics do not](pieces/pipeline.en.md#scriptstoolsrisk-vs-topicsjs--what-todays-rule-marks-and-the-topics-do-not)
- [skills/tycon-pipeline/scripts/lib/edit-check.js — the check after each edit](pieces/pipeline.en.md#skillstycon-pipelinescriptslibedit-checkjs--the-check-after-each-edit)

## Nightly processes and the site

In [pieces/nightly.en.md](pieces/nightly.en.md):

- [scripts/ci/check-stage-dependencies.js](pieces/nightly.en.md#scriptscicheck-stage-dependenciesjs)
- [scripts/nightly/dependencies/](pieces/nightly.en.md#scriptsnightlydependencies) _(scripts/nightly/dependencies/ + scripts/ci/audit-dependencies.js)_
- [scripts/nightly/dependencies/work-items.js](pieces/nightly.en.md#scriptsnightlydependencieswork-itemsjs)
- [work-items.js state](pieces/nightly.en.md#work-itemsjs-state) _(work-items.js state + the cross-check in scripts/nightly/dependencies/nightly-dependencies.js)_
- [scripts/nightly/dependencies/daily-summary.js](pieces/nightly.en.md#scriptsnightlydependenciesdaily-summaryjs)
- [scripts/nightly/open-prs/open-prs.js](pieces/nightly.en.md#scriptsnightlyopen-prsopen-prsjs)
- [scripts/nightly/assigned/assigned-items.js](pieces/nightly.en.md#scriptsnightlyassignedassigned-itemsjs)
- [scripts/nightly/deployments/deployments.js](pieces/nightly.en.md#scriptsnightlydeploymentsdeploymentsjs)
- [scripts/site/ — the organization site](pieces/nightly.en.md#scriptssite--the-organization-site)

## Integrations and maintainer guides

In [pieces/integrations.en.md](pieces/integrations.en.md):

- [guides/integrations/ado-queue-and-listings.md](pieces/integrations.en.md#guidesintegrationsado-queue-and-listingsmd)
- [guides/integrations/clockify-mcp.md](pieces/integrations.en.md#guidesintegrationsclockify-mcpmd)
- [guides/integrations/clocki-tracking.md](pieces/integrations.en.md#guidesintegrationsclocki-trackingmd)
- [guides/integrations/codegraph-mcp.md](pieces/integrations.en.md#guidesintegrationscodegraph-mcpmd)
- [guides/signed-scope-guardrails.md](pieces/integrations.en.md#guidessigned-scope-guardrailsmd)
- [guides/integrations/ado-projects.md](pieces/integrations.en.md#guidesintegrationsado-projectsmd)
- [guides/safety-guard.md](pieces/integrations.en.md#guidessafety-guardmd)
- [guides/maintaining/context-budget.md](pieces/integrations.en.md#guidesmaintainingcontext-budgetmd)
- [guides/maintaining/skill-scout.md](pieces/integrations.en.md#guidesmaintainingskill-scoutmd)
- [guides/maintaining/rules-distill.md](pieces/integrations.en.md#guidesmaintainingrules-distillmd)
- [guides/maintaining/harness-audit.md](pieces/integrations.en.md#guidesmaintainingharness-auditmd)
- [guides/integrations/instinct-mining.md](pieces/integrations.en.md#guidesintegrationsinstinct-miningmd)
- [guides/harness-cost-tiering.md](pieces/integrations.en.md#guidesharness-cost-tieringmd)

## Measurement: the bench, metrics, the office and the dashboard

In [pieces/metrics.en.md](pieces/metrics.en.md):

- [scripts/nightly/watcher/vigilante.js](pieces/metrics.en.md#scriptsnightlywatchervigilantejs) _(scripts/nightly/watcher/vigilante.js + inbox/watcher/)_
- [scripts/controls-bench/periodic-exam.js](pieces/metrics.en.md#scriptscontrols-benchperiodic-examjs)
- [scripts/ci/push-nightly-data.js](pieces/metrics.en.md#scriptscipush-nightly-datajs)
- [scripts/lib/result-travel.js](pieces/metrics.en.md#scriptslibresult-traveljs)
- [scripts/ci/carry-night-results.js](pieces/metrics.en.md#scriptscicarry-night-resultsjs)
- [pipelines/azure-pipelines-banco.yml](pieces/metrics.en.md#pipelinesazure-pipelines-bancoyml)
- [scripts/ci/suites-shard.js](pieces/metrics.en.md#scriptscisuites-shardjs) _(scripts/ci/suites-shard.js + scripts/ci/suites-weights.json)_
- [scripts/ci/suites-over-limit.json](pieces/metrics.en.md#scriptscisuites-over-limitjson) _(scripts/ci/suites-over-limit.json + scripts/tests/lib/suite-parts.js + scripts/tests/lib/suite-parts.sh)_
- [scripts/tests/lib/product-lab.js](pieces/metrics.en.md#scriptstestslibproduct-labjs) _(scripts/tests/lib/product-lab.js + scripts/tests/product-lab-known-gaps.json + scripts/tools/compare-matrix.js)_
- [scripts/tools/command-replay.js](pieces/metrics.en.md#scriptstoolscommand-replayjs) _(scripts/tools/command-replay.js + scripts/tools/command-corpus.js)_
- [scripts/tests/fixtures/shell-corpus.jsonl](pieces/metrics.en.md#scriptstestsfixturesshell-corpusjsonl) _(scripts/tests/fixtures/shell-corpus.jsonl + scripts/tests/fixtures/shell-readers.json + scripts/tests/lib/shell-readers.js)_
- [scripts/metrics/sdlc-stage-metrics.js](pieces/metrics.en.md#scriptsmetricssdlc-stage-metricsjs) _(scripts/metrics/sdlc-stage-metrics.js + scripts/nightly/dashboard/dashboard.js + scripts/nightly/projects/snapshot.js + scripts/nightly/projects/state-age.js + scripts/metrics/author-concentration.js)_
- [scripts/metrics/tokens-digest.js](pieces/metrics.en.md#scriptsmetricstokens-digestjs)
- [scripts/metrics/reviewers-cost.js](pieces/metrics.en.md#scriptsmetricsreviewers-costjs)
- [scripts/metrics/run-change.js](pieces/metrics.en.md#scriptsmetricsrun-changejs)
- [scripts/metrics/retro-heartbeat.js](pieces/metrics.en.md#scriptsmetricsretro-heartbeatjs)
- [pipeline.js dod-checker-needed](pieces/metrics.en.md#pipelinejs-dod-checker-needed) _(pipeline.js dod-checker-needed · deferrals-open · qa-legibilidad (AgentSkills) + the «closing hooks» card)_
- [scripts/lib/validator-verdict.js](pieces/metrics.en.md#scriptslibvalidator-verdictjs) _(scripts/lib/validator-verdict.js + the validator re-loop in pipeline.js (AgentSkills))_
- [scripts/metrics/step-times.js](pieces/metrics.en.md#scriptsmetricsstep-timesjs) _(scripts/metrics/step-times.js + each commit's lane in scripts/hooks/unpushed-work-notice.js)_
- [scripts/lib/office-messages.js](pieces/metrics.en.md#scriptsliboffice-messagesjs) _(scripts/lib/office-messages.js + the office route scripts/tools/office/messages.js + the hooks scripts/hooks/office-inbox-watch.js and office-message-rule.js + scripts/tools/office-message.js)_
- [scripts/tools/work-in-progress.js](pieces/metrics.en.md#scriptstoolswork-in-progressjs) _(scripts/tools/work-in-progress.js + commands/wip.md; in 3D and live: scripts/tools/office.js; each session's state: scripts/hooks/session-state.js)_
- [scripts/hooks/office-link-start.js](pieces/metrics.en.md#scriptshooksoffice-link-startjs) _(scripts/hooks/office-link-start.js + `harness.js team-refresh`; the connection: scripts/tools/office/site-link.js)_
- [scripts/metrics/upload-runs.js](pieces/metrics.en.md#scriptsmetricsupload-runsjs) _(scripts/metrics/upload-runs.js + scripts/metrics/download-runs.js)_
- [scripts/lib/merge-metrics.js](pieces/metrics.en.md#scriptslibmerge-metricsjs)
- [scripts/lib/people.js](pieces/metrics.en.md#scriptslibpeoplejs)
- [scripts/lib/guard-record.js](pieces/metrics.en.md#scriptslibguard-recordjs)
- [scripts/metrics/controls-table.js](pieces/metrics.en.md#scriptsmetricscontrols-tablejs) _(scripts/metrics/controls-table.js + scripts/metrics/controls-classification.json + scripts/lib/session-model.js)_
- [scripts/metrics/monthly-report.js](pieces/metrics.en.md#scriptsmetricsmonthly-reportjs)
- [scripts/nightly/dashboard/reducer.js](pieces/metrics.en.md#scriptsnightlydashboardreducerjs)
- [lib/installed-tree.js](pieces/metrics.en.md#libinstalled-treejs)
- [test-gate.sh](pieces/metrics.en.md#test-gatesh) _(test-gate.sh (AgentSkills) + the «evaluated the threshold» card)_
- [scripts/nightly/dashboard/prune.js](pieces/metrics.en.md#scriptsnightlydashboardprunejs) _(scripts/nightly/dashboard/prune.js + scripts/metrics/collect-findings.js + scripts/lib/rules-catalog.js)_
- [pipelines/azure-pipelines-tablero.yml](pieces/metrics.en.md#pipelinesazure-pipelines-tableroyml) _(pipelines/azure-pipelines-tablero.yml + scripts/nightly/dashboard/seal.js + scripts/hooks/dashboard-notice.js)_
- [scripts/controls-bench/report-name.js](pieces/metrics.en.md#scriptscontrols-benchreport-namejs)

## The machine: installation, git hooks and session notices

In [pieces/machine.en.md](pieces/machine.en.md):

- [scripts/install-tycon-hooks.sh](pieces/machine.en.md#scriptsinstall-tycon-hookssh) _(scripts/install-tycon-hooks.sh and scripts/install-tycon-hooks.ps1)_
- [.githooks/pre-commit](pieces/machine.en.md#githookspre-commit) _(.githooks/pre-commit + .githooks/pre-commit-checks + scripts/hooks/git-pre-commit-global.sh)_
- [scripts/hooks/git-post-commit-global.sh](pieces/machine.en.md#scriptshooksgit-post-commit-globalsh)
- [scripts/hooks/git-prepare-commit-msg-global.sh](pieces/machine.en.md#scriptshooksgit-prepare-commit-msg-globalsh)
- [scripts/hooks/session-collision-guard.js](pieces/machine.en.md#scriptshookssession-collision-guardjs)
- [scripts/hooks/pre-bash.js](pieces/machine.en.md#scriptshookspre-bashjs) _(scripts/hooks/pre-bash.js + scripts/lib/pre-bash-group.js + scripts/lib/pre-bash-member.js)_
- [scripts/lib/canonical-path.js](pieces/machine.en.md#scriptslibcanonical-pathjs)
- [scripts/lib/harness-repo.js](pieces/machine.en.md#scriptslibharness-repojs)
- [scripts/lib/night-data.js](pieces/machine.en.md#scriptslibnight-datajs)
- [scripts/lib/repos-root.js](pieces/machine.en.md#scriptslibrepos-rootjs)
- [scripts/hooks/worktree-sweep.js](pieces/machine.en.md#scriptshooksworktree-sweepjs)
- [scripts/hooks/dev-behind-main-notice.js](pieces/machine.en.md#scriptshooksdev-behind-main-noticejs)
- [scripts/hooks/stuck-pr-notice.js](pieces/machine.en.md#scriptshooksstuck-pr-noticejs)
- [scripts/lib/deferred-notice.js](pieces/machine.en.md#scriptslibdeferred-noticejs)
- [scripts/tools/pr-keeper.js](pieces/machine.en.md#scriptstoolspr-keeperjs)
- [scripts/lib/outside-contributions.js](pieces/machine.en.md#scriptsliboutside-contributionsjs)
- [scripts/hooks/extension-notices.js](pieces/machine.en.md#scriptshooksextension-noticesjs)
- [scripts/hooks/missing-path-notice.js](pieces/machine.en.md#scriptshooksmissing-path-noticejs)
- [scripts/hooks/deprecated-session-notice.js](pieces/machine.en.md#scriptshooksdeprecated-session-noticejs)
- [scripts/hooks/deprecated-read-notice.js](pieces/machine.en.md#scriptshooksdeprecated-read-noticejs)
- [skills/tycon-pipeline/scripts/lib/deprecated.js](pieces/machine.en.md#skillstycon-pipelinescriptslibdeprecatedjs)
- [skills/tycon-pipeline/scripts/on-deprecated-edit.js](pieces/machine.en.md#skillstycon-pipelinescriptson-deprecated-editjs)
- [scripts/hooks/cover-secrets.js](pieces/machine.en.md#scriptshookscover-secretsjs)
- [scripts/hooks/failed-query-notice.js](pieces/machine.en.md#scriptshooksfailed-query-noticejs)
- [scripts/hooks/context-size-notice.js](pieces/machine.en.md#scriptshookscontext-size-noticejs)
- [scripts/hooks/wait-notice.js](pieces/machine.en.md#scriptshookswait-noticejs)
- [scripts/hooks/prod-access-guard.js](pieces/machine.en.md#scriptshooksprod-access-guardjs) _(scripts/hooks/prod-access-guard.js + scripts/production/ + guides/production-with-permission.md)_
- [claude-md-blocks/budget.json](pieces/machine.en.md#claude-md-blocksbudgetjson) _(claude-md-blocks/budget.json + scripts/ci/check-claude-md-blocks.js)_
- [mods/harness-mods/](pieces/machine.en.md#modsharness-mods) _(mods/harness-mods/ + scripts/setup/harness/plugin-dirs.js)_
- [claude-md-blocks/](pieces/machine.en.md#claude-md-blocks) _(claude-md-blocks/ + scripts/setup/sync-claude-md-blocks.sh / `scripts/setup/sync-claude-md-blocks.ps1`)_
- [scripts/setup/harness/tools.js](pieces/machine.en.md#scriptssetupharnesstoolsjs) _(scripts/setup/harness/tools.js + `scripts/setup/harness/tool-change.js` + `scripts/setup/agents-md-blocks.js` + `scripts/hooks/harness-startup.js`)_
- [scripts/setup/harness/harness-node.js — the harness's own Node](pieces/machine.en.md#scriptssetupharnessharness-nodejs--the-harnesss-own-node) _(scripts/setup/harness/harness-node.js + `scripts/lib/harness-node.sh` + `scripts/production/node-official.json`)_
- [scripts/setup/harness/release.js — the version switch with links (Windows)](pieces/machine.en.md#scriptssetupharnessreleasejs--the-version-switch-with-links-windows) _(scripts/setup/harness/release.js + `tycon-home.js` + `bootstrap.js` + `bootstrap-fallback.ps1`)_
- [scripts/lib/canonical-path.js — skills and agents folders, always real](pieces/machine.en.md#scriptslibcanonical-pathjs--skills-and-agents-folders-always-real) _(scripts/lib/canonical-path.js `ensureRepoLinks` + `scripts/hooks/branch-guard-notice.js`)_
- [scripts/lib/maintainers-sync.js — startup brings the maintenance clone up to date](pieces/machine.en.md#scriptslibmaintainers-syncjs--startup-brings-the-maintenance-clone-up-to-date) _(scripts/lib/maintainers-sync.js + `scripts/hooks/branch-guard-notice.js`)_
- [guides/response-style.md](pieces/machine.en.md#guidesresponse-stylemd)
- [engram-version](pieces/machine.en.md#engram-version)
- [scripts/setup/check-engram-project.sh](pieces/machine.en.md#scriptssetupcheck-engram-projectsh)
- [scripts/setup/install-effects.json](pieces/machine.en.md#scriptssetupinstall-effectsjson)
- [scripts/setup/harness/plan.js and prompt.js](pieces/machine.en.md#scriptssetupharnessplanjs-and-promptjs)
- [scripts/setup/harness/profile.js](pieces/machine.en.md#scriptssetupharnessprofilejs)
- [scripts/setup/harness/read-permissions.js](pieces/machine.en.md#scriptssetupharnessread-permissionsjs)
- [scripts/setup/harness/questions.js](pieces/machine.en.md#scriptssetupharnessquestionsjs)
- [scripts/setup/get-harness.sh and get-harness.ps1](pieces/machine.en.md#scriptssetupget-harnesssh-and-get-harnessps1)

## Stories, the gate and publishing

In [pieces/stories-and-publishing.en.md](pieces/stories-and-publishing.en.md):

- [scripts/tools/tycon-backfill-followups.js](pieces/stories-and-publishing.en.md#scriptstoolstycon-backfill-followupsjs)
- [scripts/lib/lint-story-frontmatter.js](pieces/stories-and-publishing.en.md#scriptsliblint-story-frontmatterjs)
- [guides/wiki-topics.md](pieces/stories-and-publishing.en.md#guideswiki-topicsmd)
- [scripts/hooks/engram-pre-commit.sh](pieces/stories-and-publishing.en.md#scriptshooksengram-pre-commitsh)
- [scripts/lib/manifest-engram.js](pieces/stories-and-publishing.en.md#scriptslibmanifest-engramjs)
- [guides/ci-gate.md](pieces/stories-and-publishing.en.md#guidesci-gatemd)
- [scripts/hooks/lane-llm-notice.js](pieces/stories-and-publishing.en.md#scriptshookslane-llm-noticejs)
- [guides/maintaining/controls-bench.md](pieces/stories-and-publishing.en.md#guidesmaintainingcontrols-benchmd)
- [build/](pieces/stories-and-publishing.en.md#build)
- [guides/maintaining/codex-divergence-inventory.md](pieces/stories-and-publishing.en.md#guidesmaintainingcodex-divergence-inventorymd)
- [scripts/publishing/detector.js](pieces/stories-and-publishing.en.md#scriptspublishingdetectorjs)
- [scripts/publishing/third-party-skills.json](pieces/stories-and-publishing.en.md#scriptspublishingthird-party-skillsjson)
- [scripts/publishing/export.js](pieces/stories-and-publishing.en.md#scriptspublishingexportjs)
- [scripts/publishing/mirror.js](pieces/stories-and-publishing.en.md#scriptspublishingmirrorjs)
- [pipelines/azure-pipelines-public-leak-check.yml](pieces/stories-and-publishing.en.md#pipelinesazure-pipelines-public-leak-checkyml)
- [scripts/hooks/public-push-guard.js](pieces/stories-and-publishing.en.md#scriptshookspublic-push-guardjs)
- [scripts/tools/merge-pr.js](pieces/stories-and-publishing.en.md#scriptstoolsmerge-prjs)
- [scripts/ci/version-tag.js](pieces/stories-and-publishing.en.md#scriptsciversion-tagjs)
- [scripts/setup/npm/index.js](pieces/stories-and-publishing.en.md#scriptssetupnpmindexjs)
- [.github/workflows/npm-publish.yml](pieces/stories-and-publishing.en.md#githubworkflowsnpm-publishyml)
- [scripts/ci/npm-package-version.js](pieces/stories-and-publishing.en.md#scriptscinpm-package-versionjs)
- [scripts/setup/harness/team-init.js](pieces/stories-and-publishing.en.md#scriptssetupharnessteam-initjs)
- [scripts/setup/harness/team-local.js](pieces/stories-and-publishing.en.md#scriptssetupharnessteam-localjs)
- [scripts/publishing/new-names.js](pieces/stories-and-publishing.en.md#scriptspublishingnew-namesjs)
- [scripts/lib/legacy-names.js](pieces/stories-and-publishing.en.md#scriptsliblegacy-namesjs)
- [scripts/ci/legacy-options.sh and legacy-options.js](pieces/stories-and-publishing.en.md#scriptscilegacy-optionssh-and-legacy-optionsjs)
- [scripts/publishing/spanish-names.js](pieces/stories-and-publishing.en.md#scriptspublishingspanish-namesjs)
- [scripts/publishing/internal-history.js](pieces/stories-and-publishing.en.md#scriptspublishinginternal-historyjs)
- [scripts/lib/estimates.js](pieces/stories-and-publishing.en.md#scriptslibestimatesjs)
- [scripts/lib/similar-stories.js](pieces/stories-and-publishing.en.md#scriptslibsimilar-storiesjs)
- [skills/tycon-pipeline/scripts/lib/real-hours.js](pieces/stories-and-publishing.en.md#skillstycon-pipelinescriptslibreal-hoursjs)
