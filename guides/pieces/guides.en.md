# Guides, packs and configuration

Spanish version: [guides.md](guides.md).

The cards of this group of [the harness pieces](../harness-pieces.en.md). Each one says **what** the piece is,
**why it exists**, **who uses it** and **where it is tested**. The detail of each piece is in
[the detail guide](../maintaining/pieces-in-detail.md) (in Spanish), under the same title.

## guides/harness-pieces.md

**What it is:** The index of the harness pieces: where each thing lives and, per group, the list of pieces. The cards are in `guides/pieces/<group>.md`, and their English version beside them (`<group>.en.md`). Guides are named in English; their content is written in Spanish first.

**Why it exists:** The README is imported whole into every session and every reviewer; with the cards inside it was huge, and almost nobody used them. Here they live in full and the README stayed as an index. Split by groups, each file has its ceiling and a new card always fits.

**Who uses it:** Whoever looks for the detail of a piece; the pre-commit keeps the index and guide pair with `claude-md-blocks/budget.json`.

**Where it is tested:** `scripts/tests/pieces-cards.test.js`; that no link or mention of a guide leads nowhere, `scripts/tests/guide-links.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesharness-piecesmd)

## guides/what-the-harness-does.md

**What it is:** The walk through the whole harness: what turns on at each moment of a working day, and why it exists.

**Why it exists:** The README lists pieces ordered by file and is good for searching, not for telling. Without the walk written down, nobody could explain the harness in detail.

**Who uses it:** Whoever wants to understand or explain the harness; it brings three scripts ready to say out loud.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guideswhat-the-harness-doesmd)

## artifacts/mapa-arnes.html

**What it is:** The visual map of the harness in blocks: work intake, stages in order, who watches the controls and what runs without the dev. It has a public version that is generated on its own.

**Why it exists:** A census requires every piece to be cited in a card or declared in `fuera-del-mapa.json` with its reason, so the map does not go out of date.

**Who uses it:** Whoever needs to see where a component runs and in which file it lives; the pre-commit regenerates the public version.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#artifactsmapa-arneshtml)

## story-format.md

**What it is:** The Mary+GOLD format for writing stories that can be implemented without ambiguity, with delivery in batches and links between follow-up stories.

**Why it exists:** An ambiguous story gets implemented wrong. The format sets what it carries and how the ones that fix another one are linked.

**Who uses it:** Whoever creates, validates or implements stories.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#story-formatmd)

## guides/integrations/engram-workflow.md

**What it is:** The guide to setup, the project name rule and the session cycle with the engram persistent memory.

**Why it exists:** Memory is only useful if it is saved with the right project and at the right time.

**Who uses it:** Whoever uses engram, if the integration is on.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesintegrationsengram-workflowmd)

## guides/git-commit-conventions.md

**What it is:** The commit guide: in a run the person approves the pull request, not the commit; outside a run, nothing without consent; HEREDOC format, the Co-Authored-By line and `/tycon-merge-to-main`.

**Why it exists:** A commit without permission or badly built dirties the shared history.

**Who uses it:** Whoever commits, pushes or merges, person or agent.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesgit-commit-conventionsmd)

## guides/workflow-orchestration.md

**What it is:** The guide to the six workflow rules, the principles, the structure of `tasks/` and the integration of BMAD with the reviewers.

**Why it exists:** A non-trivial change without a plan drifts; the guide sets how to plan and record.

**Who uses it:** Whoever plans non-trivial changes.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesworkflow-orchestrationmd)

## packs/bizuit/guides/bizuit-plugin-dotnet.md

**What it is:** The guide to the .NET stack for Bizuit plugins: `IBackendPlugin`, `SafeQueryBuilder`, transactions and orchestrator. It belongs to the bizuit pack, which travels with the team profile.

**Why it exists:** So that everyone writes the same way.

**Who uses it:** Whoever writes or reviews .NET backend code for Bizuit plugins.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md)

## packs/bizuit/guides/bizuit-plugin-react.md

**What it is:** The guide to the React/TS stack for Bizuit plugins: Tailwind limits in production, `text-gray-900` inputs, a fixed pattern for modals, icons, the SDK's Bearer authentication and tests with vitest. It belongs to the bizuit pack.

**Why it exists:** So that everyone writes the same way.

**Who uses it:** Whoever writes or reviews React frontend code for Bizuit plugins.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md)

## packs/bizuit/guides/bizuit-plugin-nextjs.md

**What it is:** The guide to the Next.js (App Router) stack for Bizuit plugins: the server/client boundary, data loading, the metadata API, Server Actions with validation, environment variables, Route Handlers and hydration safety. It belongs to the bizuit pack.

**Why it exists:** So that everyone writes the same way.

**Who uses it:** Whoever writes or reviews Next.js frontend code for Bizuit plugins.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md)

## packs/bizuit/guides/bizuit-bpmn-spec-contract.md

**What it is:** The guide to the contract of BIZUIT BPMN process specs: they are written with the product's tool (`write_spec`), not with the file editor. It belongs to the bizuit pack.

**Why it exists:** Writing the file directly is worse than writing it badly: a document without a rules table gives no error, it gives silence, and «0 findings» reads as «came out clean». A control you have to remember to invoke does not run.

**Who uses it:** Whoever writes or reviews the spec of a BPMN process.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md)

## guides/agent-architecture.md

**What it is:** The guide to the TYCON reviewer architecture: wrappers over BMAD with a pipeline that has a human in the loop, severity levels, shadow mode and a dashboard.

**Why it exists:** Without a common architecture, each reviewer is defined in its own way.

**Who uses it:** Whoever invokes reviewers or integrates BMAD.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesagent-architecturemd)

## packs/ (agent-skills) — reviewer packs

_`packs/<pack>/pack.json` (in the team profile) · `skills/tycon-pipeline/scripts/lib/packs.js` · `pipeline.js validators` · `scripts/lib/installed-packs.js` (harness) · `guides/agent-architecture.md` §«Paquetes de revisores»_

**What it is:** The reviewer packs: those of a product or client live in `pack.json` manifests with a closed vocabulary, not in the pipeline's code.

**Why it exists:** A reviewer that stops running gives no error, it gives fewer findings. A bad manifest blocks with a reason and never degrades to «without that pack».

**Who uses it:** `pipeline.js` (`advisors`, `validators`), `harness-audit.js` and `instinct-draft.js`.

**Where it is tested:** `tycon-pipeline/scripts/tests/packs.test.js`, `package-equivalence.test.js`, `scripts/tests/installed-packs.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#packs-agent-skills--paquetes-de-revisores)

## scripts/lib/tycon-config.js + team-profile.json — the harness configuration

_`scripts/lib/tycon-config.js` · the profile · `~/.tycon/config.json` · the `~/.claude/tycon-harness` link · more, in the detail_

**What it is:** The harness configuration in a chain: environment, `~/.tycon/config.json`, team profile, off.

**Why it exists:** With values fixed to a machine and an organization, the harness could not be installed outside. An unreadable file blocks with a reason and is not read as «everything off».

**Who uses it:** The hooks, the installer and the harness commands.

**Where it is tested:** `scripts/tests/tycon-config.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptslibtycon-configjs--team-profilejson--la-configuración-del-arnés)

## guides/reviewer-rules.md

**What it is:** The `## Reglas para revisores` section of each repo's `CLAUDE.md`, which `pipeline.js` cuts out and puts at the start of each reviewer's context.

**Why it exists:** With the whole `CLAUDE.md` the reviewer sees the rule but does not check it; with only the section it detects it much better and spends less.

**Who uses it:** `pipeline.js advisors` and the reviewers of step 5; the pre-commit warns (without blocking) about new lines outside the section with `scripts/ci/reviewer-rules.js`.

**Where it is tested:** `tycon-pipeline/scripts/tests/reviewer-rules.test.js`, `scripts/tests/reviewer-rules.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesreviewer-rulesmd)

## guides/maintaining/bmad-contract.md

**What it is:** The contract of inputs and outputs between the TYCON reviewers and the BMAD skills.

**Why it exists:** When BMAD is updated, a map is needed to detect changes that break the reviewers.

**Who uses it:** Whoever updates BMAD.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesmaintainingbmad-contractmd)

## guides/advisor-rules-catalog.md

**What it is:** The master catalog of reviewer rules, with stable identifiers (for example `SEC-C1`, `DOTNET-W3`).

**Why it exists:** Each finding cites its identifier, so a rule can be explained, added or retired.

**Who uses it:** The reviewers, and whoever wants to know why one reported something.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesadvisor-rules-catalogmd)

## guides/accov-governance-protocol.md

**What it is:** The story closing protocol (`ACCOV-C7` to `ACCOV-C10`): self-audit, meta-audit, convergence and the ban on the manual checklist.

**Why it exists:** Closing a story without verifying each criterion leaves invisible gaps.

**Who uses it:** The pipeline orchestrator, when moving a story to `review` or `done`.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesaccov-governance-protocolmd)

## guides/guide-update-proposals.md

**What it is:** The mailbox of change proposals to guides and the catalog that `tycon-retrospective-capturer` generates.

**Why it exists:** No change to a guide is applied without the dev's OK; when applied it is marked as implemented and not deleted, to leave a trace.

**Who uses it:** The dev who reviews and approves proposals.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesguide-update-proposalsmd)

## packs/bizuit/guides/dotnet-hooks.md

**What it is:** A block of `.claude/settings.json` hooks for TYCON .NET projects: it blocks SQL migrations that are already committed and runs `dotnet format` on the `.cs` files. It belongs to the bizuit pack.

**Why it exists:** A migration that is already committed must not be edited, and the format must be even.

**Who uses it:** Whoever configures a TYCON .NET project (it is copied and pasted).

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md)

## guides/definition-of-done.md

**What it is:** The guide to the definition of done: the mandatory gate to move a story from `review` to `done`, with a smoke test of real endpoints, E2E that fails loudly and cross-verification.

**Why it exists:** A green build is not enough to know that the feature works.

**Who uses it:** Whoever closes a story.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesdefinition-of-donemd)

## guides/test-execution-discipline.md

**What it is:** The guide to running tests without freezing the machine: only the touched file while iterating, the full suite at the merge gate, and the `maxWorkers: '50%'` ceiling in `vitest.config`.

**Why it exists:** The full suite on a small machine runs it out of memory and freezes the dev.

**Who uses it:** Anyone who runs tests, person or agent.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidestest-execution-disciplinemd)

## guides/git-worktrees.md

_(guides/git-worktrees.md + scripts/tools/tycon-worktree.sh)_

**What it is:** The guide to git worktrees: one worktree per story in parallel, a persistent merge worktree and isolation of agents that write in parallel. Mandatory name `<RepoName>--wt-<slug>`.

**Why it exists:** Sharing a working tree contaminates the reviewers' diff and overwrites results; the worktree avoids freezing the dev's tree.

**Who uses it:** Whoever runs two pipelines in the same repo or merges without freezing their tree.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#guidesgit-worktreesmd)
