# The go pack

A reviewer for the common Go conventions. It comes with the harness, **turned off**: your organization turns it on,
without copying anything.

> **`all` now includes the Go reviewer.** An organization with `packs.default: all` (or a machine installed with
> `--packs all`) has it on. It runs only if the change touches Go code, and brings 4 rules that block the story.

En castellano: [README.md](README.md).

## What it reviews

The `go-reviewer` reviewer reads the `.go` files the story changed and flags what the code adds or changes.

| Blocks the story | Only warns |
|---|---|
| An error lost entirely: a call that returns an error and nobody looks at the result | An error that leaves an exported function without saying what was being done |
| A `context.Context` that gets cut: the request's cancellation or deadline does not reach what is called | A file, an HTTP response or query rows that are not closed, or are closed wrong |
| A goroutine that never ends | Three or more identical tests that change only the data, without a table |
| A `panic` in a package that is not `main` over data that arrives while the program runs | An error discarded on purpose without a comment saying why |

What each rule leaves out (for example `fmt.Println`, a `defer f.Close()` on a file that is only read, `Must*`
functions or `init()`) is in the reviewer's instructions, `agents/go-reviewer.md`. The catalog, with each rule's usual
fix, is in `guides/advisor-rules-catalog.md`.

## When it runs

When the diff touches a `.go`. A change to `go.mod` or `go.sum` alone does not add it: no rule looks there. It runs on
the middle model (`standard`), and in a review round it runs again only if a `.go` changed.

## How to turn it on

In your team profile (`team-profile.json`), or in the site's Configuration tab, Packs section:

```json
{ "packs": { "default": ["go"] } }
```

With other packs, they go in the same list (`["go", "other"]`); `"all"` turns on every installed pack. A repo can narrow
the list with `packs:` in its `.tycon/advisors.yaml`. Without a profile, a machine turns it on with
`TYCON_PACKS_DEFAULT=go`.

## How it is examined

The exam brings, for each rule, a case the reviewer has to flag and its corrected twin, which it must not flag
(`exam/go-reviewer.json`). It runs like any pack's exam
([guides/reviewer-packs.en.md](../../guides/reviewer-packs.en.md), «How to examine a reviewer»):

```bash
node scripts/controls-bench/advisor-runner.js --pack packs/go --tool claude --runs 2
```

It costs about two minutes of model time per case and pass.
