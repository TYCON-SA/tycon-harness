# Wiki by topics (Karpathy pattern)

In Spanish: [wiki-topics.md](wiki-topics.md).

A live, cross-file summary of a specs repo, organized **by topic** (not by sprint). Each topic page summarizes the
current state + decisions + pending changes + the affected stories + links to the canonical sources. It lets you
answer *"what is the state of X?"* by opening **one** page, instead of rebuilding it from 5-6 files.

> **Shared guide since 2026-06-27**, so that any specs repo can adopt it with the fast version of the lint (see §Lint —
> the first version hung the pre-commit with many stories).

## When to use it

**Specs** repos (PRD / architecture / stories) where the same topic is touched from many stories and rebuilding its
current state means opening several files. **Opt-in per repo** — not every project needs it. Today a single product
repo uses it; this guide is for the next one that adopts it.

## Structure

```
specs/wiki/topics/
├── <slug-tema-1>.md
├── <slug-tema-2>.md
└── ...
```

### Frontmatter of a topic page

```yaml
---
title: "..."
type: topic
status: vigente | vigente-con-cambio-propuesto | obsoleto
last_updated: YYYY-MM-DD
maintained_by: agente   # pages from before 2026-08-23 say `claude` — same meaning, do not migrate
related_stories: ["2.5", "5.4", ...]   # ids of the stories that touch the topic
related_crs: ["CR-009", ...]
pending_decisions:
  - id: <slug>
    blocking: "Sprint N planning"
    description: "..."
---
```

(The `status` values stay in Spanish: `vigente` is current, `vigente-con-cambio-propuesto` is current with a proposed
change, `obsoleto` is obsolete.)

### Frontmatter of the affected story

Each story listed in a topic's `related_stories` MUST declare the topic (two-way alignment — the lint enforces it):

```yaml
topics: [<slug>, ...]
```

(The `topics` field is already documented in `story-format.md` §frontmatter.)

## Lint (story ↔ wiki)

`scripts/tools/lint-wiki.sh` checks 3 rules:

1. Each story in a topic's `related_stories` has `topics: [<slug>]` in its frontmatter.
2. Each story with `topics: [<slug>]` exists as a page `specs/wiki/topics/<slug>.md` and is listed there.
3. `pending_decisions` with `blocking` → reported as **warnings** (informative, it does not block).

Exit `0` if OK, `1` if there are errors.

> **🔴 Performance (why this version is the canonical one):** the original implementation ran `grep -lE` over ALL
> `stories/*.md` for **each** related_id of **each** topic → `O(topics × ids × N_stories)` + ~1300 forks. With ~270
> stories (measured) it went past the git pre-commit timeout and **looked hung**. The version in this guide builds 2
> indexes with **a single `awk` pass each** and does the cross-checks on those small indexes (~16 s stable vs >90 s). It
> is **compatible with macOS's bash 3.2** (no `declare -A`; it forces string comparison in `awk` so that
> `"13.3" != "13.30"` — awk's numeric `==` would make them equal). **Always copy this version; do not rewrite the naive
> `grep -lE`.**

## Setup in a repo that adopts the pattern

1. **Do NOT copy the script.** It lives only in this repo; the project references it by path. That works because the
   team onboarding clones the harness at a fixed path (`~/.claude/tycon-harness`) and the `SessionStart` hook runs a
   `git pull` on it at every start, and because a `pre-commit` always runs locally, never in CI. The script resolves the
   `specs/` to lint from the root of the git repo where it runs (or by argument / env `SPECS_DIR`). Unified 2026-07-24 —
   before, it was copied to each repo and the copies had to be kept in sync by hand.

2. **Versioned git pre-commit hook** that runs the lint only if the commit touches the wiki or stories. Create
   `<repo>/.githooks/pre-commit`:
   ```bash
   #!/usr/bin/env bash
   set -e
   REPO_ROOT="$(git rev-parse --show-toplevel)"; cd "$REPO_ROOT"
   TYCON_GUIDES_DIR="${TYCON_GUIDES_DIR:-$HOME/.claude/tycon-harness}"
   WIKI_LINT="$TYCON_GUIDES_DIR/scripts/tools/lint-wiki.sh"
   if git diff --cached --name-only | grep -qE "^(specs/wiki/topics/|specs/stories/.*\.md$)"; then
     if [ ! -f "$WIKI_LINT" ]; then
       echo "⚠️  No encontré $WIKI_LINT — se saltea el wiki lint."
       echo "   Cloná el arnés (onboarding) o exportá TYCON_GUIDES_DIR."
     else
       echo "→ Wiki lint (specs/wiki/topics/ ↔ specs/stories/)..."
       bash "$WIKI_LINT" || { echo "❌ Wiki lint detectó drift. (Bypass emergencia: git commit --no-verify)"; exit 1; }
     fi
   fi
   ```
   (The hook's messages are in Spanish: «I did not find $WIKI_LINT — the wiki lint is skipped», «Clone the harness
   (onboarding) or export TYCON_GUIDES_DIR», «Wiki lint found drift. (Emergency bypass: git commit --no-verify)».)

   Turn it on (once per clone): `git config core.hooksPath .githooks`.

   > It is worth wiring the **story frontmatter lint** into the same hook (`scripts/lib/lint-story-frontmatter.js`, see
   > `story-format.md` §1.0) — same reference-by-path criterion, snippet in that script's header.

3. **Document** the pattern + the 3 operations in the repo's `CLAUDE.md`.

## Operations (3)

- **ingest** — new input arrives (feedback, decision, retro): *"ingest this into the wiki, topic X"* → the agent updates
  the page + adds backlinks in the affected stories + runs the lint.
- **query** — to understand the current state of a topic: open the page, do not rebuild it.
- **lint** — `bash ~/.claude/tycon-harness/scripts/tools/lint-wiki.sh` detects drift between topic pages and stories.
  Run it before planning each sprint and before merging feedback to main (the pre-commit hook enforces it).
