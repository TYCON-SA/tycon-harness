# The machine: installation, git hooks and session notices

Spanish version: [machine.md](machine.md).

The cards of this group of [the harness pieces](../harness-pieces.en.md). Each one says **what** the piece is,
**why it exists**, **who uses it** and **where it is tested**. The detail of each piece is in
[the detail guide](../maintaining/pieces-in-detail.md) (in Spanish), under the same title.

## scripts/install-tycon-hooks.sh

_(scripts/install-tycon-hooks.sh and scripts/install-tycon-hooks.ps1)_

**What it is:** It is the idempotent self-installer of the canonical set of TYCON hooks in `~/.claude/settings.json`; on Windows, `scripts/setup/applier-batch.js` groups several steps into a single process.

**Why it exists:** Without it, each new hook would have to be registered by hand on each dev's machine. It makes a backup before the first change and delegates to `sync-claude-md-blocks.sh`.

**Who uses it:** The `SessionStart` hook, after the `git pull`. It is turned off with `TYCON_NO_AUTOINSTALL=1`.

**Where it is tested:** `scripts/tests/applier-batch.test.js`, `scripts/tests/installer-ps1.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsinstall-tycon-hookssh)

## .githooks/pre-commit

_(.githooks/pre-commit + .githooks/pre-commit-checks + scripts/hooks/git-pre-commit-global.sh)_

**What it is:** It is the only commit control, in two parts: the harness's and the skills', which live in `.githooks/pre-commit-checks`.

**Why it exists:** Each part runs in its own process, so an early exit does not skip the other. With a global `core.hooksPath`, git ignores each repo's `.githooks/` and `.git/hooks/`, and the three global hooks (`pre-commit`, `post-commit`, `pre-push`) close that gap by running the repo's. It includes the Claude-Codex parity check (`build/check.js`).

**Who uses it:** Git on each commit; the public CI runs the same control (`public-ci.sh`).

**Where it is tested:** `scripts/tests/githook-livefire.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#githookspre-commit)

## scripts/hooks/git-prepare-commit-msg-global.sh

**What it is:** On every commit of a run, it adds the lines saying which story, run and model it came from (`Harness-Story`, `Harness-Run` and the model lines).

**Why it exists:** The console's commit brake requires those lines, but it doesn't see a commit made by a script, an `sh -c` or the editor: that one went out with no trail (T-533). Outside a run, and on a merge, it changes nothing; it never blocks over the trail.

**Who uses it:** Git, from `~/.git-hooks/prepare-commit-msg`, which `install-tycon-hooks.sh` (and the `.ps1`) installs. The one the person already had stays as `.local` and runs first, as does the repo's own.

**Where it is tested:** `scripts/tests/githook-prepare-commit-msg.test.js`

## scripts/hooks/git-post-commit-global.sh

**What it is:** After each commit it says, in one line, which files were left out.

**Why it exists:** With selective staging, a commit says nothing about what it leaves behind. It never blocks or commits for you. What a repo wants to exclude is declared in `.tycon/post-commit-ignore`.

**Who uses it:** Git, from `~/.git-hooks/post-commit`, which `install-tycon-hooks.sh` installs. The notice is turned off with `TYCON_POST_COMMIT_NOTICE=0`; the person's and the repo's post-commit hooks run anyway.

**Where it is tested:** `scripts/tests/githook-livefire.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksgit-post-commit-globalsh)

## scripts/hooks/session-collision-guard.js

**What it is:** It warns when a session opens where another one already lives in the same checkout; with `TYCON_SESSION_GUARD=1`, it stops both from touching git.

**Why it exists:** With two chats in the same clone, a commit from one can take changes from the other or land on the branch the other one just switched to, without a single git error.

**Who uses it:** A hook when the session opens (warning) and before a git command that writes (block); it looks at the disk with `scripts/lib/live-sessions.js`.

**Where it is tested:** `controls-bench/cases/hooks/38-session-collision-guard.json`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshookssession-collision-guardjs)

## scripts/hooks/pre-bash.js

**What it is:** The single entry for Claude Code's console brakes: before each Bash, PowerShell or Monitor command it runs, in one process, the brakes the installer names on its line (`--member "<brake>" "<matcher>"`). Each JS brake runs in its own thread, with its file untouched (`scripts/lib/pre-bash-group.js` and `scripts/lib/pre-bash-member.js`); the two bash ones, as child processes.

**Why it exists:** On Windows with the antivirus, every process that starts gets scanned: eleven brakes in eleven processes meant waiting about 5 s before each command. Together, the wait happens once. They all run even when one blocks, and the answer is combined the way Claude Code combined it: a «no» from any of them wins.

**Who uses it:** The installer (`scripts/setup/apply-hooks.js`) writes it instead of the separate entries of the brakes the list (`hooks-list.json`) marks with `"group": "pre-bash"`. If the group does not load or crashes, each brake that left no result runs on its own, as before, and it goes to `hook-errors.log`. Turning a group brake off is the usual way: its variable, which the installer reads. Going back to a version without the group removes the entry before registering the separate brakes. In Codex the brakes are still registered one by one: the divergence is declared in `adapters/codex/hooks.json`.

**Where it is tested:** `scripts/tests/pre-bash-group.test.js`, `scripts/tests/pre-bash-parity.test.js` and `controls-bench/cases/hooks/frenos-de-consola-en-un-proceso.json`

## scripts/lib/canonical-path.js

**What it is:** It warns if the harness clone is not in the canonical path where the rest of the harness thinks it is.

**Why it exists:** If the clone ends up in another folder nothing fails, but the reviewers do not find the guides their procedure tells them to read, and they read less, silently. It never blocks.

**Who uses it:** The installer at each startup (the Windows `.ps1` too). It is turned off with `TYCON_NO_CANONICAL_PATH=1`.

**Where it is tested:** `scripts/tests/canonical-path.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibcanonical-pathjs)

## scripts/lib/harness-repo.js

**What it is:** It says whether a repo is one of the harness repos, according to its `origin` remote and not according to the folder.

**Why it exists:** The exclusion was written three times looking at the folder name: a product repo cloned under a folder with that name went through without controls. With an unreadable remote, the doubt goes toward more control.

**Who uses it:** `retro-pending.js`, `unpushed-work-notice.js` and `lib/story-gate.js`. Maintainers declare their private clone in `paths.maintainers`.

**Where it is tested:** `controls-bench/cases/hooks/14-retro-pending.json`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibharness-repojs)

## scripts/lib/night-data.js

**What it is:** It says in which clone, on this machine, the night's data are, and how old the copy that is read is.

**Why it exists:** The notices looked in the wrong clone, and a dead piece looked the same as a healthy one. `resolve()` answers for the maintenance clone (`paths.maintainers`) and `resolveOperations()` for the operations one (`paths.operations`).

**Who uses it:** The `dependencies-notice.js`, `bench-notice.js` and `dashboard-notice.js` notices, and those that write or read the machine's records. `scripts/ci/nightly-dod-notice.sh` fetches the clones every night.

**Where it is tested:** `scripts/tests/night-notices.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibnight-datajs)

## scripts/lib/repos-root.js

**What it is:** It works out where this person's repos are.

**Why it exists:** There were two variables for the same idea, and a deduction that assumed the harness was cloned next to the projects; the audits read «zero repos» as «all good». Now there is a single variable, `TYCON_REPOS_ROOT`, and the deduction comes from the person's sessions.

**Who uses it:** The memory audits (`engram-autoheal`, `harness-audit`) and the reviewers that look for sibling plugins.

**Where it is tested:** `scripts/tests/repos-root.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibrepos-rootjs)

## scripts/hooks/worktree-sweep.js

**What it is:** It deletes on its own the working folders (git worktrees) that are already merged and clean.

**Why it exists:** Each story opens its own and nobody closes it. It does not touch the main checkout or folders with changes, locked or recent; the ones with unmerged work it only names.

**Who uses it:** The session startup, once a day, and the story close (`/tycon-pipeline close`, step 9) with `--story`. It is turned off with `TYCON_WORKTREE_SWEEP=0`.

**Where it is tested:** `scripts/tests/worktree-sweep.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksworktree-sweepjs)

## scripts/hooks/dev-behind-main-notice.js

**What it is:** When the session opens it warns, in one line, if `dev` is missing commits from `main` or if there is work in `dev` that has not reached `main` for a week.

**Why it exists:** It was reported by a step that wrote in the log of a green run, which nobody opens. It stays quiet about what is by design (version commits, work in progress) and says «I don't know» with old data.

**Who uses it:** The session startup, in the product repos. Bringing it up to date follows `guides/git-commit-conventions.md` §«Poner `dev` al día». It is turned off with `TYCON_DEV_BEHIND_NOTICE=0`.

**Where it is tested:** `scripts/tests/dev-behind-main-notice.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksdev-behind-main-noticejs)

## scripts/hooks/stuck-pr-notice.js

**What it is:** When the session opens it warns which auto-complete pull requests have been in conflict for more than an hour, or clean and not merged, and the pull requests and issues from outside people on the public GitHub repo (`scripts/lib/outside-contributions.js`).

**Why it exists:** An auto-complete pull request that conflicts, or that does not merge, tells nobody: it stays open for days while everyone believes it merged. If it could not read it says «not measured», it never stays silent as if there were nothing.

**Who uses it:** The session startup, in the harness repos. Threshold: `TYCON_STUCK_PR_HOURS` (1). It is turned off with `TYCON_STUCK_PR_NOTICE=0`.

**Where it is tested:** `scripts/tests/stuck-pr-notice.test.js`, `scripts/tests/outside-contributions.test.js`

## scripts/lib/deferred-notice.js

**What it is:** The slow startup notices (the bench, the production guard, dependencies, stuck pull requests, unclosed runs and pending items outside the door) are looked at in the background: startup says what the previous look left, with its age, and launches the current one. What is said once is still said once.

**Why it exists:** The session waits for the slowest hook. With the machine loaded, those notices took 4 to 9 s each (T-997).

**Who uses it:** Those six notices, only as a Claude Code hook. It is turned off with `TYCON_DEFERRED_NOTICES=0`.

**Where it is tested:** `scripts/tests/deferred-notice.test.js`

## scripts/tools/pr-keeper.js

**What it is:** The machine's pull request keeper: one process that every 9 minutes reads the open requests of the harness repos, keeps one state per request, and tells the coordinator when one conflicts, is behind its target, or has red checks or a red security analysis. It fixes the mechanical part on its own, with caps: it brings the target into a request that is behind and has no control change record, and reruns once a red the CI does not explain.

**Why it exists:** After a request is opened, nobody looks at it until someone remembers, and each notice read the network on its own. With the keeper there is one reading: the startup notice, the coordinator's turn and `pr-wait` read its state. Each notice is reported once per request, cause and head, and says what to do.

**Who uses it:** The confirmed coordinator launches it in the background (`pr-keeper.js run`); it stops on its own without a coordinator. A task's session hands it its pull request when opened (`pr-keeper.js hand-off`, T-980). `scripts/hooks/stuck-pr-notice.js` and `scripts/tools/coordination.js` (its turn and `pr-wait`) read it. `guides/coordination.en.md` §«The pull request keeper».

**Where it is tested:** `scripts/tests/pr-keeper.test.js`

## scripts/lib/outside-contributions.js

**What it is:** It measures the open pull requests and issues from people outside the team on the public repo, and whether a pull request's CI is waiting for approval.

**Why it exists:** A pull request from a fork does not run its CI until someone on the team approves it, and an issue from outside reaches nobody: without a notice, the outside person waits for days. Who is from outside is decided by the rule of the outside pull request guard (`scripts/lib/external-pr.js`). Without network, or without knowing who is on the team, it says «not measured».

**Who uses it:** `scripts/hooks/stuck-pr-notice.js` at startup and `scripts/nightly/open-prs/open-prs.js --outside-from` in the daily summary.

**Where it is tested:** `scripts/tests/outside-contributions.test.js`

## scripts/hooks/extension-notices.js

**What it is:** When the session opens, it says the notices that the active packs bring in their `notices.json`, only in the repos where they apply and once per session. The reader is `scripts/lib/extension-notices.js`.

**Why it exists:** A rule that only works in a product's repos traveled in the instructions of every session, also in those of repos where it does not apply. Now the pack brings it and the core says it where it belongs. The notice goes in a file separate from the manifest, so an older harness does not break when it receives it.

**Who uses it:** The session startup. It is turned off with `TYCON_EXTENSION_NOTICES=0`.

**Where it is tested:** `scripts/tests/extension-notices.test.js` and case 63 of the bench

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksextension-noticesjs)

## scripts/hooks/missing-path-notice.js

**What it is:** It warns when a read command named a path that does not exist.

**Why it exists:** An `ls` to the wrong folder returns empty, and that empty is read as «there is no documentation». The failure is silenced in several ways, so the control looks at the disk and not at the output. When in doubt, it stays quiet.

**Who uses it:** The hook that runs after each terminal command, in Claude Code and in Codex.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksmissing-path-noticejs)

## scripts/hooks/deprecated-session-notice.js

**What it is:** When the session opens, it tells the model which code in the repo is deprecated, with its level and its reason, and the rule.

**Why it exists:** An agent looking for «how X is done here» finds the old code and copies it. If the repo declares it (the `deprecated` key of `.tycon/advisors.yaml`, committed), the startup says it before the agent searches. Once per day and repo it warns about entries that no longer point to anything or are past their review date.

**Who uses it:** The session startup, in Claude Code and in Codex.

**Where it is tested:** `scripts/tests/deprecated-notices.test.js` and case 64 of the bench

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksdeprecated-session-noticejs)

## scripts/hooks/deprecated-read-notice.js

**What it is:** When the agent reads a deprecated file, it adds the reason and that it should not be used as an example.

**Why it exists:** The startup list gets lost among many things; the notice arrives right when the file enters the conversation. Once per file and session.

**Who uses it:** The hook that runs after each read (Read) and each terminal command; in Codex, only the terminal.

**Where it is tested:** `scripts/tests/deprecated-notices.test.js` and case 64 of the bench

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksdeprecated-read-noticejs)

## skills/tycon-pipeline/scripts/lib/deprecated.js

**What it is:** It answers «is this path deprecated?»: the repo's committed list and the `harness-deprecated:` mark in a file's header.

**Why it exists:** A single answer for everyone who needs it: the startup, the notice on read, the reviewers, the validator (VAL-C9), mech-check (DEPR-W1), the edit guard and the night. What it cannot look at it does not classify.

**Who uses it:** The deprecated code notices, `pipeline.js` and `on-deprecated-edit.js`.

**Where it is tested:** `skills/tycon-pipeline/scripts/tests/deprecated.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibdeprecatedjs)

## skills/tycon-pipeline/scripts/on-deprecated-edit.js

**What it is:** Editing deprecated code without a story that asks for it warns or blocks, depending on the repo.

**Why it exists:** Frozen code is touched only to fix it, with a story that declares it and brings `deprecated_reason:`; dead code is not touched. Deleting or moving it always passes: it is the outcome being sought.

**Who uses it:** The edit dispatcher and the terminal gate (`on-bash-write-gate.js`).

**Where it is tested:** `skills/tycon-pipeline/scripts/tests/deprecated-gates.test.js` and case 64 of the bench

**Detail:** [see](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptson-deprecated-editjs)

## scripts/hooks/cover-secrets.js

**What it is:** It replaces with `«tapado»` the real values of the machine's secrets in what commands, reads and searches return.

**Why it exists:** A filtered `env` or a script printed a token, and the conversation is uploaded to the mailbox. A guard does not see what a script does; covering looks at the result.

**Who uses it:** The hook of each tool; `upload-runs.js`, with the same library (`known-secrets.js`). It is turned off with `TYCON_COVER_SECRETS=0`.

**Where it is tested:** `scripts/tests/cover-secrets.test.js`, `controls-bench/cases/hooks/78-cover-secrets.json`

**Detail:** [in the detail guide](../maintaining/pieces-in-detail.md#scriptshookscover-secretsjs)

## scripts/hooks/failed-query-notice.js

**What it is:** It warns when a query to a service returned empty with its exit code masked, and when the `--project` of an `az` command does not exist.

**Why it exists:** «I don't see it» is not «there is none»: an `az` that fails with a filter at the end leaves the output empty, the same as «there are none».

**Who uses it:** The hook that runs after each terminal command; on Windows also after PowerShell. It is turned off with `TYCON_FAILED_QUERY_NOTICE=0`.

**Where it is tested:** `controls-bench/cases/hooks/39-consulta-fallida-notice.json`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksfailed-query-noticejs)

## scripts/hooks/context-size-notice.js

**What it is:** Past 300 thousand tokens, it asks to recommend `/clear` when the step finishes. It does not block.

**Why it exists:** Each message rereads the whole context of the session.

**Who uses it:** The message and startup hooks. Threshold: `context_notice.tokens`.

**Where it is tested:** `scripts/tests/context-size-notice.test.js`

## scripts/hooks/wait-notice.js

**What it is:** It sends a Telegram notice when an active pipeline run is left waiting for a person.

**Why it exists:** Waiting for a person is a good part of a run's clock, and nothing warned: whoever left it running found out late about an unanswered question. Each new wait is a new message; without Telegram turned on it does nothing.

**Who uses it:** The end-of-turn, question and permission hooks. Deadline: `wait_notice.minutes`.

**Where it is tested:** `scripts/tests/wait-notice.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshookswait-noticejs)

## scripts/hooks/prod-access-guard.js

_(scripts/hooks/prod-access-guard.js + scripts/production/ + guides/production-with-permission.md)_

**What it is:** It requires a person to approve, one by one, each query to a production database, and keeps the Keychain password out of the conversation.

**Why it exists:** Once a read was authorized, the assistant could go on with more queries without asking for permission. A control you have to remember to invoke does not run, so the guard lives in the managed configuration.

**Who uses it:** The hook before each command. Each project declares its servers in `.tycon/production.json`; what is not declared is treated as production.

**Where it is tested:** `scripts/tests/prod-access-guard.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptshooksprod-access-guardjs)

## claude-md-blocks/budget.json

_(claude-md-blocks/budget.json + scripts/ci/check-claude-md-blocks.js)_

**What it is:** It sets the ceiling, in bytes, of each CLAUDE.md block that each machine loads in each session.

**Why it exists:** Nothing measured how much those blocks weighed. Raising a ceiling is written here, with the reason, in the same commit. With `--staged` everything is read from the index.

**Who uses it:** The harness pre-commit, with `scripts/ci/check-claude-md-blocks.js`, which blocks the commit that goes over.

**Where it is tested:** `scripts/tests/claude-md-blocks.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#claude-md-blocksbudgetjson)

## mods/harness-mods/

_(mods/harness-mods/ + scripts/setup/harness/plugin-dirs.js)_

**What it is:** It is a Claude Code plugin that draws above the prompt which step the pipeline run is on, with the `/pipeline` and `/mods` commands.

**Why it exists:** The banner lived on a single Mac, without a repo or tests, and was lost. The steps are a copy of `STEP_SEQUENCE` from `pipeline.js`.

**Who uses it:** The whole team, only in Claude Code. The installer adds its folder to `CLAUDE_CODE_PLUGIN_DIRS` (`scripts/setup/harness/plugin-dirs.js`).

**Where it is tested:** `scripts/tests/harness-mods.test.js`, `scripts/tests/harness-mods-plugin.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#modsharness-mods)

## claude-md-blocks/

_(claude-md-blocks/ + scripts/setup/sync-claude-md-blocks.sh / `scripts/setup/sync-claude-md-blocks.ps1`)_

**What it is:** They are the team-wide blocks of `~/.claude/CLAUDE.md`, versioned here and synced to each machine between `TYCON_BLOCK:<name>` markers.

**Why it exists:** `~/.claude/CLAUDE.md` is not versioned and the guides are read on demand, so a rule that must always be loaded cannot live in `guides/`. The sync only replaces what is between its markers.

**Who uses it:** `install-tycon-hooks.sh`, at each session startup, through `scripts/setup/sync-claude-md-blocks.sh`. It is turned off with `TYCON_NO_CLAUDEMD_SYNC=1`.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#claude-md-blocks)

## scripts/setup/harness/tools.js

_(scripts/setup/harness/tools.js + `scripts/setup/harness/tool-change.js` + `scripts/setup/agents-md-blocks.js` + `scripts/hooks/harness-startup.js`)_

**What it is:** It detects which tools the machine has (Claude Code, Codex) and plugs the harness into each one.

**Why it exists:** Whoever only uses Codex could not install the harness. Each tool has its own plugs: `agents-md-blocks.js` leaves the blocks in `AGENTS.md`.

**Who uses it:** `install`, `scripts/setup/harness/tool-change.js` (adding or removing a tool) and `scripts/hooks/harness-startup.js`.

**Where it is tested:** `scripts/tests/harness-tools.test.sh`, `scripts/tests/agents-md-blocks.test.js`

**Guide:** [installation-mechanism](../maintaining/installation-mechanism.md) (in Spanish)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupharnesstoolsjs)

## scripts/setup/harness/harness-node.js — the harness's own Node

_(scripts/setup/harness/harness-node.js + `scripts/lib/harness-node.sh` + `scripts/production/node-official.json`)_

**What it is:** It downloads and maintains the official Node 24 that the harness uses, separate from the machine's.

**Why it exists:** Each hook started with the first `node` in the PATH, sometimes an old one that the CI does not test. If it cannot download it, the harness goes on with the one in the PATH and says so; it is never a red.

**Who uses it:** `runApplierOnly` (`install`, `update`, `apply` and the startup); the shell scripts take it from `harness-node.sh`. The list is in `scripts/production/node-official.json`.

**Where it is tested:** `scripts/tests/harness-node.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupharnessharness-nodejs--el-node-propio-del-arnés)

## scripts/setup/harness/release.js — the version switch with links (Windows)

_(scripts/setup/harness/release.js + `tycon-home.js` + `bootstrap.js` + `bootstrap-fallback.ps1`)_

**What it is:** It switches the harness version on Windows by moving junctions (folder links) between the versions in `~/.tycon/versions/<version>/`.

**Why it exists:** Renaming a folder in use fails on Windows, and the machine was left behind without knowing it. Mac and Linux do not change.

**Who uses it:** The harness applier (`install`, `update`, the startup) on Windows.

**Where it is tested:** `scripts/tests/harness-release-links.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupharnessreleasejs--el-cambio-de-versión-con-enlaces-windows)

## scripts/lib/canonical-path.js — skills and agents folders, always real

_(scripts/lib/canonical-path.js `ensureRepoLinks` + `scripts/hooks/branch-guard-notice.js`)_

**What it is:** It keeps `~/.claude/skills` and `~/.claude/agents` as real folders, with one link for each skill and each reviewer of the harness.

**Why it exists:** With a link to the whole folder, what the dev or their account created fell inside the harness and the update lost it. The old shape is converted on its own.

**Who uses it:** The applier at each startup; `scripts/hooks/branch-guard-notice.js` warns if PowerShell 7 is missing.

**Where it is tested:** `scripts/tests/repo-links-real-folders.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibcanonical-pathjs--las-carpetas-de-skills-y-agentes-siempre-reales)

## scripts/lib/maintainers-sync.js — startup brings the maintenance clone up to date

_(scripts/lib/maintainers-sync.js + `scripts/hooks/branch-guard-notice.js`)_

**What it is:** At startup and in the background, it brings the maintenance repo clone up to date, with `merge --ff-only` and only if it is safe.

**Why it exists:** That clone provides the private front page and the night's notices, and it stayed days behind in silence. If there is another branch, local changes or divergence, it does not touch it.

**Who uses it:** `scripts/hooks/branch-guard-notice.js`, only on a machine that declares `paths.maintainers`. It is turned off with `TYCON_MAINTAINERS_SYNC=0`.

**Where it is tested:** `scripts/tests/maintainers-sync.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibmaintainers-syncjs--el-arranque-pone-al-día-el-clon-de-mantenimiento)

## guides/response-style.md

**What it is:** The reasons behind the response style block (`claude-md-blocks/response-style.md`) that is loaded in every session.

**Why it exists:** It explains the main rule, the mandatory destination of the detail and the meter, and writes down what was left in the block on purpose, so that a future trim does not remove it.

**Who uses it:** Whoever trims or edits the style block, and the response meter.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesresponse-stylemd)

## engram-version

_engram-version + scripts/setup/check-engram-version.sh / `scripts/setup/check-engram-version.ps1`_

**What it is:** A check that keeps the whole team on the same engram version, the one written in `engram-version`.

**Why it exists:** If a machine runs another version, it writes a format the rest cannot read, and gives no error. If it is behind it updates on its own, if it is ahead it warns, and if there is a newer one it warns once a week.

**Who uses it:** `install-tycon-hooks.sh`, at each startup.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#engram-version)

## scripts/setup/check-engram-project.sh

**What it is:** A check that `.engram/config.json` and `.engram-project` declare the same engram project name.

**Why it exists:** When the two files differ, what is saved and what is searched fall into different drawers, and the failure is silent.

**Who uses it:** The session startup hook, installed by `install-tycon-hooks.sh`. It warns, it never blocks; with `--strict` it exits 1.

**Where it is tested:** `scripts/tests/engram-project-check.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupcheck-engram-projectsh)

## scripts/setup/install-effects.json

**What it is:** The declared list of what the installation changes on the machine and in how the assistant works: `scripts/setup/install-effects.json`.

**Why it exists:** Written by hand, the front page presented as complete a list that was missing things. Now each hook, block, setting, piece and task has an entry with what it changes for the person.

**Who uses it:** The front pages, the close of `harness.js install`, the plan and `doctor`.

**Where it is tested:** `scripts/tests/install-effects.test.js`

**Guide:** [installation-mechanism.md](../maintaining/installation-mechanism.md) (in Spanish)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupinstall-effectsjson)

## scripts/setup/harness/plan.js and prompt.js

**What it is:** `plan.js` builds the plan that `install` shows before writing; `prompt.js` asks the program's only question.

**Why it exists:** `install` changes how the assistant answers in every project, so nothing is written without saying it first and without the person's agreement.

**Who uses it:** `harness.js install` and `update`.

**Where it is tested:** `scripts/tests/harness-prompt.test.js`, `scripts/tests/harness-plan.test.js` and `scripts/tests/harness-plan.test.sh`

**Guide:** [installation-mechanism.md](../maintaining/installation-mechanism.md) (in Spanish)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupharnessplanjs-y-promptjs)

## scripts/setup/harness/profile.js

**What it is:** The installation profile, `minimal` or `full`, and how it is chosen and changed.

**Why it exists:** The installation brought everything or nothing, and whoever comes from outside has to be able to choose. `install-effects.json` says what each profile brings.

**Who uses it:** `harness.js`, the applier (`.sh` and `.ps1`) and the blocks sync.

**Where it is tested:** `scripts/tests/harness-profile.test.sh`

**Guide:** [installation-mechanism.md](../maintaining/installation-mechanism.md) (in Spanish)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupharnessprofilejs)

## scripts/setup/harness/read-permissions.js

**What it is:** The harness read rules in `permissions.allow` of `~/.claude/settings.json`: the tree, its two links and each skill linked to it.

**Why it exists:** The first story stopped at Claude Code's «Allow this read?» box when reading a harness guide. The rules let it read those folders and nothing else; editing still asks. Codex does not need it: it reads without asking.

**Who uses it:** `harness.js` when installing and updating (after the applier, in both profiles), the registration and the uninstall. The standalone applier does not use it. Switch: `TYCON_NO_READ_PERMISSIONS=1`.

**Where it is tested:** `scripts/tests/read-permissions.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupharnessread-permissionsjs)

## scripts/setup/harness/questions.js

**What it is:** The installation questions: profile, integrations and stack pack.

**Why it exists:** Without them, whoever said nothing got `full`, and the integrations were turned on by editing `~/.claude/tycon.json` by hand. Now the person chooses when installing.

**Who uses it:** `installQuestions` in `harness.js`, in a first installation with a terminal.

**Where it is tested:** `scripts/tests/harness-questions.test.sh`

**Guide:** [installation-mechanism.md](../maintaining/installation-mechanism.md) (in Spanish)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupharnessquestionsjs)

## scripts/setup/get-harness.sh and get-harness.ps1

**What it is:** The `get-harness.sh` and `get-harness.ps1` scripts, the entry door of the public front page.

**Why it exists:** To get in you had to know how to choose a folder and read a git error. They are downloaded, read and run, never piped into a shell. They check requirements, clone the repo and end in `harness.js install`.

**Who uses it:** Whoever installs the harness for the first time.

**Where it is tested:** `scripts/tests/get-harness.test.sh`

**Guide:** [installation-mechanism.md](../maintaining/installation-mechanism.md) (in Spanish)

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptssetupget-harnesssh-y-get-harnessps1)
