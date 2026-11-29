# The npm package: how it goes out, how it is approved and how it is withdrawn

In Spanish: [npm-package.md](npm-package.md).

The `@tyconsa/harness` package is the installer that `npx @tyconsa/harness@latest` runs. **It does not bring the harness**: it brings a
small program (`scripts/setup/npm/index.js`) that downloads the harness from GitHub, verified against the commit. This guide is for
whoever maintains the harness. To install, the front page.

## When a new version goes out

Only when what the package brings changes (the `scripts/setup/npm/` folder). The package has its own version
(`version` of `scripts/setup/npm/package.json`, semver), which is not the harness's number.

1. **In the pull request**, bump `version` (`1.0.2` → `1.0.3`; a change that breaks something for whoever already uses it, the middle
   number). The public CI demands it: a pull request that touches the folder without bumping it comes out red with «subí version» (bump version).
2. **The merge to `main`** triggers the `npm-publish.yml` workflow. It publishes **in stages** (`npm stage publish`): the version
   stays waiting, without anyone being able to install it yet.
3. **The owner approves it** with their two-factor verification: on npmjs.com (the package → the waiting version → approve) or with
   `npm stage approve <id>` from their session. Nobody else can approve it.
4. **It is confirmed**: `npm view @tyconsa/harness dist.attestations` brings the provenance record, the
   «Provenance» tab of the page names the repo, the commit and `npm-publish.yml`, and `npm view @tyconsa/harness dist-tags`
   says that version as `latest`. The `scripts/tests/npm-published.test.js` suite measures it every night.

## Who approves and with what

- The owner's npm account, with two-factor verification also required for writing (`auth-and-writes`). No npm
  credential lives in the repo, in the CI or on a machine: the CI publishes with **trusted publishing**, an identity
  of the run that npm accepts because the package declares as a trusted publisher `TYCON-SA` / `tycon-harness` /
  `npm-publish.yml`, with the «stages only» action.
- The repository variable `NPM_PUBLISH_ENABLED=true` (GitHub → Settings → Secrets and variables → Actions →
  Variables) turns publishing on. Without it, the workflow comes out green with a notice of what is missing and publishes nothing.

## If publishing fails

The workflow comes out red naming the cause. The usual ones (the messages are in Spanish, as the workflow prints them):

| What it says | What happened | What to do |
|---|---|---|
| «ya está publicada con otro contenido: subí version» (already published with other content: bump version) | two pull requests with the same version, or the folder was changed without bumping it | a pull request that bumps `version` |
| E401, E403 or an OIDC error when publishing | the trusted publisher is not there, or does not match the repo, the file or the action | check it on npmjs.com (see «Rotating the publisher») and repeat |
| «npm viejo o distinto» (old or different npm) | the fixed npm version the workflow installs changed | adjust the version in `npm-publish.yml` and in `check-public-workflow.js`, in the same pull request |
| «no pude preguntarle al registro» (I could not ask the registry) | npm down or not answering | repeat later |

To repeat a publish that did not go out: GitHub → Actions → `npm-publish` → «Run workflow» on `main`. It only runs
on `main`.

## Withdrawing a version

- **The normal thing is to deprecate it**: `npm deprecate @tyconsa/harness@<versión> "<por qué y cuál usar>"` (version; why, and which one to use). It can still be
  installed, but npm warns; `@latest` points to the last non-deprecated one published afterwards.
- **Deleting it** (`npm unpublish @tyconsa/harness@<versión>`) is only possible in the first **72 hours** and if nobody
  depends on it. That version number can never be used again: the next one goes up.
- A version that was published wrong is fixed with another version, not by rewriting it.

## Rotating the trusted publisher

On npmjs.com (the package → Settings → Trusted publishing) the publisher **is not edited: it is deleted and created**, with the
same three pieces of data (`TYCON-SA`, `tycon-harness`, `npm-publish.yml`) and the «stages only» action. It has to be rotated if
the name of the repo, of the GitHub organization or of the workflow file changes. Careful: **a publisher that does not publish
in 2 days expires**; if it is created ahead of time, it may have to be created again on the day of the merge.

## The first published version

The package's first published version went out by hand, before the workflow existed, and has no provenance
record. All the ones that came after go out through the workflow.
