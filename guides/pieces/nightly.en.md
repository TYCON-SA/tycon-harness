# Nightly processes and the site

Spanish version: [nightly.md](nightly.md).

The cards of this group of [the harness pieces](../harness-pieces.en.md). Each one says **what** the piece is,
**why it exists**, **who uses it** and **where it is tested**. The detail of each piece is in
[the detail guide](../maintaining/pieces-in-detail.md) (in Spanish), under the same title.

## scripts/ci/check-stage-dependencies.js

**What it is:** A control that checks that the condition of each stage of a pipeline says what it really depends on.

**Why it exists:** In Azure DevOps a badly hooked stage gives no error: it can package with the tests in red, or stay green with the previous stage skipped. Without an explicit condition there is no finding.

**Who uses it:** The CI and the daily suite, on the products' pipelines.

**Where it is tested:** `scripts/tests/stage-dependencies.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptscicheck-stage-dependenciesjs)

## scripts/nightly/dependencies/

_(scripts/nightly/dependencies/ + scripts/ci/audit-dependencies.js)_

**What it is:** The nightly dependency review: it looks at `main` of each repo, and of each form with its lockfile, and opens a pull request for each new finding.

**Why it exists:** The verdict of the dependency control changes without the code changing, and it only ran on pull requests. It warns and does not block. What is declared does not wake up, what is expired counts again, and not measured is never clean.

**Who uses it:** The nightly pipelines in Azure and GitHub, and the dev who decides each pull request.

**Where it is tested:** `scripts/tests/audit-dependencies.test.sh`, `scripts/tests/nightly-dependencies.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsnightlydependencies)

## scripts/nightly/dependencies/work-items.js

**What it is:** The step that creates a Bug in the owning team's Azure DevOps project for each live vulnerability, assigned and with the dev mentioned. It is the entry point: what talks to the platform is in `integrations/<connector>/scripts/dependency-notices.js`.

**Why it exists:** The only notice was the harness pull request, which only maintainers see. It is turned on with `azure.pedidos_activos: true` in `repos.json`; it never creates the same work item twice and, if it could not query, it creates nothing.

**Who uses it:** The nightly dependency review, before the night's commit.

**Where it is tested:** no suite of its own

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsnightlydependencieswork-itemsjs)

## work-items.js state

_(work-items.js state + the cross-check in scripts/nightly/dependencies/nightly-dependencies.js)_

**What it is:** The cross-check between the state of each dependency Bug and the night's measurement.

**Why it exists:** A Bug closed by mistake left the vulnerability alive and the dashboard said done. After one night of grace it leaves a comment for the dev and never changes the state. An unread work item never counts as a match.

**Who uses it:** The nightly dependency process and the daily summary.

**Where it is tested:** `scripts/tests/nightly-dependencies.test.sh`, `scripts/tests/daily-summary.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#work-itemsjs-state)

## scripts/nightly/dependencies/daily-summary.js

**What it is:** The daily summary: a single Telegram message with what the two nightly queues left, with what changed at the top.

**Why it exists:** Several things reached no channel at all. And a night that measured fine but did not deliver the summary read as if there were nothing. It records the delivery in the snapshot, and the startup hook complains if it is missing.

**Who uses it:** The dependency and watcher queues, and the `dependencies-notice.js` hook.

**Where it is tested:** `scripts/tests/daily-summary.test.sh`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsnightlydependenciesdaily-summaryjs)

## scripts/nightly/open-prs/open-prs.js

**What it is:** The step that lists the pull requests of the whole organization that have been open for more than 2 days and appends them to the end of the daily summary.

**Why it exists:** A pull request with auto-complete and a broken build keeps waiting for an impossible green and nobody finds out. It warns by age, only to the dev. If Azure does not answer, it says so: not measured is not zero.

With `--outside-from` it also leaves the «From outside: …» line (`scripts/lib/outside-contributions.js`).

**Who uses it:** The watcher pipeline and `daily-summary.js deliver --extra`; with `--json` the site reads it.

**Where it is tested:** `scripts/tests/open-prs.test.sh`, `scripts/tests/daily-summary.test.sh`, `scripts/tests/outside-contributions.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsnightlyopen-prsopen-prsjs)

## scripts/nightly/assigned/assigned-items.js

**What it is:** The script that leaves, each night, what is assigned to each person in `.dashboard/assigned/`.

**Why it exists:** The organization site shows each dev their open work items without querying the platform live. It keeps an allowlist (never the title) and, if a query fails, it says not measured with the reason.

**Who uses it:** The nightly dashboard process and the organization site.

**Where it is tested:** `scripts/tests/assigned-items.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsnightlyassignedassigned-itemsjs)

## scripts/nightly/deployments/deployments.js

**What it is:** The `deployments.js` script that records what reached staging and what reached production in each product, by reading the timeline of each run.

**Why it exists:** A `succeeded` run proves nothing about production: without approval the stage stays `skipped`. It counts by the exact identifier of the stage declared in `operations.json → deployments`, never by text. Without permission or with `az` down, it says not measured.

**Who uses it:** The nightly dashboard process, the deployments card and the site's Projects tab; the test runs with `nightly-deployments`.

**Where it is tested:** `scripts/tests/nightly-deployments.test.js`

**Detail:** [see](../maintaining/pieces-in-detail.md#scriptsnightlydeploymentsdeploymentsjs)

## scripts/site/ — the organization site

**What it is:** a web page for the whole organization, where each person signs in with the organization account and sees
their own things (their work items, their pull requests, their runs), and those who maintain the harness see everything.

**What it is for:** it is the entry point of each day. The morning notice brings the link, and maintainers see there what
to decide; in the **Configuration** tab the organization is customized without cloning anything.

**Who uses it:** each person in the organization, to see their own things; those who maintain the harness, to see everything, edit
the configuration and install it. Who gets in is decided only by the `site.access` list, with the sign-in it chooses.

**Where to read more:** for people, the guide: how each tab is used, the configuration section by section, what each
role sees, the common problems, how it is installed and how it is built inside, in
[guides/organization-site.en.md](../organization-site.en.md) (in Spanish,
[guides/organization-site.md](../organization-site.md)). Its screenshots are taken by
`scripts/tools/site-guide-captures.js` from the site running with a lab organization. The pieces that come with it: the image
(`.github/workflows/site-image.yml`), the installations (`scripts/site/deploy/`: Azure Container Apps in two phases,
Render and your own machine), the check without a session (`scripts/site/check-deploy.js`) and the notice channel
(`scripts/lib/notify.js`); inviting from People, `scripts/site/invitations.js`. Test net: the `site-*` and `notify` suites.

**The demo site**: with `SITE_DEMO=1` the same server starts without a sign-in provider or credentials, on the «acme» sample data (`scripts/site/demo.js` and `scripts/site/demo/`, the same ones the guide's screenshots show), open with a link and read-only: a central guard does not let it open connections, launch processes or write outside its temporary folder, and the buttons that change something show what would happen. It is installed separately with the `demo` phase of the Azure Container Apps installer (`--phase ambiente` and then `--phase demo`). Test net: `site-demo.test.js`. **The operations copy**: with `SITE_OPERATIONS_SOURCE=copy`, `pipelines/operations/site-copy.yml` uploads to
a container only what the site reads (`RUTAS` of `scripts/site/operations-copy.js`, plus the logo from `site.brand.logo`)
and the site reads it with its own identity, without permission on the repo (it ignores what is healthy but it does not read; what is dangerous rejects the snapshot). «Up to date» means the same commit with the same list of files: if the snapshot changes without a new commit, it is uploaded again under another name (without overwriting the one the index names), and the site reopens it by its fingerprint; the age of the copy blocks like `operations.json`. Test net: `site-operations-copy.test.js`. **Up to date with `stable`**: the image reaches `stable` only scanned and signed; `scripts/site/deploy/update-site.js` installs it by fingerprint, tests it and rolls back (`site.update`). Test net: `site-latest-release.test.js` and `site-update.test.js`. **The dashboard cards**: they reach Harness, Projects and Runs through `scripts/site/tabs/cards.js`, which calls the same calculation that builds the dashboard page (`colectar()` of `scripts/nightly/dashboard/dashboard.js`), takes from each card only what is on its allowlist and hides the ones the organization unchecked in Configuration (`site.hidden_cards`); the dashboard page is no longer served on the site, only its seal. Test net: `site-cards.test.js`. **The Learnings tab** (`scripts/site/tabs/learnings.js`): only for maintainers, it shows the proposals that the night of the team's instincts leaves in the proposals folder of the operations repo, and decides them like Maintenance, in one submission. Each card says what the night recommends and why (`recomendaciones.json`), with the button highlighted; you can follow the recommendation or reject several with a reason, up to 200 decisions per submission. What is approved goes by pull request to the `team-learnings.md` block of a profile pack (with a ceiling of 4,000 bytes and the fingerprint of each rule, which is not repeated) and reaches every machine with its next update; the decisions go by pull request to the operations repo, written with the night's `archivoDecidido`, which reads them the same way. Test net: `site-learnings.test.js`.
