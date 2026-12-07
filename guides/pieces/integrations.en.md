# Integrations and maintainer guides

Spanish version: [integrations.md](integrations.md).

The cards of this group of [the harness pieces](../harness-pieces.en.md). Each one says **what** the piece is,
**why it exists**, **who uses it** and **where it is tested**. The detail of each piece is in
[the detail guide](../maintaining/pieces-in-detail.md) (in Spanish), under the same title.

## guides/integrations/ado-queue-and-listings.md

**What it is:** The guide with the reasons behind the six rules of the Azure DevOps block of each session.

**Why it exists:** A listing that is stale, empty or failed is not evidence of what it does not show; actions with effects are triggered by positive evidence. It explains each rule with its commands.

**Who uses it:** The agent and the dev when they act on Azure queues and runs.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesintegrationsado-queue-and-listingsmd)

## guides/integrations/clockify-mcp.md

**What it is:** The guide to install the time-tracking tool's MCP in Claude Code (optional).

**Why it exists:** It allows time tracking from the session. It brings the `.sh` and `.ps1` scripts of its integration, installs at user level and uses a personal key per dev.

**Who uses it:** Each dev who wants time tracking.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesintegrationsclockify-mcpmd)

## guides/integrations/clocki-tracking.md

**What it is:** The guide to automatic time tracking.

**Why it exists:** It opens the time entry when work starts and closes it when it detects more than 15 minutes of inactivity, with the end time set back. It matches folder and project on its own.

**Who uses it:** The time-tracking skill and its hooks, on each machine that installs it.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesintegrationsclocki-trackingmd)

## guides/integrations/codegraph-mcp.md

**What it is:** The guide to install CodeGraph as an MCP (optional).

**Why it exists:** It is an index of the code in a local database, to query symbols, callers and dependencies without scanning files. The scripts detect a standalone repo or a container by themselves; a startup hook configures each new repo.

**Who uses it:** The session's agents and each dev who installs it.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesintegrationscodegraph-mcpmd)

## guides/signed-scope-guardrails.md

**What it is:** The guide with four mechanisms against unauthorized drift from what the client signed.

**Why it exists:** With nothing that cross-checks the plan against what was signed, a sprint drift goes undetected for days. It uses the `signed_for_sprint` frontmatter, a mandatory change log, the VAL-C7 validator and a periodic audit.

**Who uses it:** Whoever builds the sprint plan, the story validator and the signed-scope advisor.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidessigned-scope-guardrailsmd)

## guides/integrations/ado-projects.md

**What it is:** The guide to the Azure DevOps integration.

**Why it exists:** When a story is created, its work item is created on its own. It covers the `on-story-create.js` hook, the `tycon-story-work-item` skill, the schema of `.tycon/work-items.yaml`, the work item type per template, the link to the Epic and the lifecycle.

**Who uses it:** The story creation hook and the dev who configures a repo.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesintegrationsado-projectsmd)

## guides/safety-guard.md

**What it is:** The guide to the handbrake: a hook that blocks irreversible destructive commands in Bash and PowerShell.

**Why it exists:** It blocks `rm -rf /`, a force push to main, `curl|bash`, dropping databases, `npm publish` or reading `.ssh`. It is on by default; it is turned off with `TYCON_SAFETY_GUARD=0`, and there is an emergency exit per command, which the person signs in their terminal.

**Who uses it:** The `PreToolUse` hook in each session.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidessafety-guardmd)

## guides/maintaining/context-budget.md

**What it is:** The guide to the harness token audit.

**Why it exists:** A Node script measures how many tokens the harness spends (skills, agents, MCPs, `CLAUDE.md`) when each session opens, points out the heaviest ones and proposes cuts ordered by savings.

**Who uses it:** Whoever maintains the harness.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesmaintainingcontext-budgetmd)

## guides/maintaining/skill-scout.md

**What it is:** The guide to the skill that fires before creating a skill, agent, guide or hook.

**Why it exists:** It avoids duplicate layers that split knowledge. It searches the local catalog and offers three paths: use what exists, extend it or create something new. It does not search GitHub or the web.

**Who uses it:** Whoever is going to create a new piece of the harness.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesmaintainingskill-scoutmd)

## guides/maintaining/rules-distill.md

**What it is:** The guide to the audit of the rules catalog against the reviewers that apply the rules.

**Why it exists:** A deterministic Node script detects five kinds of mismatch: broken references, orphans, zombies, wrong owner and rules applied by hooks. The owner of each rule comes from `scripts/lib/rules-catalog.js`.

**Who uses it:** Whoever maintains the rules catalog.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesmaintainingrules-distillmd)

## guides/maintaining/harness-audit.md

**What it is:** The guide to the reproducible check of the harness.

**Why it exists:** It scores seven categories from 0 to 10 (reviewer coverage, context efficiency, quality controls, memory, catalog integrity, safety guards, pipeline wiring) and lists the top five actions. It replaces the manual audit.

**Who uses it:** Whoever maintains the harness.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesmaintainingharness-auditmd)

## guides/integrations/instinct-mining.md

**What it is:** The guide to instincts: what the team repeats, turned into rules that are approved on the site.

**Why it exists:** The recorder (turned on by the team profile) records sanitized tool use in the background. Each machine uploads what belongs to its organization to the mailbox; the night counts what repeats, drafts and recommends in `recomendaciones.json`. It is decided in the Learnings tab; `/tycon-instincts` remains for the older ones.

**Who uses it:** Maintainers, to turn it on and set up the night; the dev, to know what is recorded.

**Where it is tested:** `instinct-observe.test.js`, `instinct-upload.test.js`, `instinct-nightly.test.js`, `instinct-model.test.js`, `instinct-dirs.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesintegrationsinstinct-miningmd)

## guides/harness-cost-tiering.md

**What it is:** The guide to lowering the cost of the pipeline: a cheap executor for the mechanical work, an expensive model only for judgment.

**Why it exists:** It assigns the model per job: it lowers a reviewer by one level, `pipeline.js advisors --cost-tier lean` offers the economy level as an option, and the orchestrator suggests a session effort according to the story's complexity. Each move is reverted separately.

**Who uses it:** The pipeline orchestrator and whoever chooses the session model.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesharness-cost-tieringmd)
