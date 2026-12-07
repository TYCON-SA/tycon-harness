# Rules for reviewers — the CLAUDE.md section the reviewer checks

In Spanish: [reviewer-rules.md](reviewer-rules.md).

**Since 2026-09-19.** Each product repo declares its review rules in a fixed section of its `CLAUDE.md`:

```markdown
## Reglas para revisores

- Toda operación de base con el constructor de consultas parametrizadas del proyecto; nunca SQL armado por concatenación.
- Las tablas NO llevan prefijo `XY_`.
```

(The heading is matched literally, in Spanish: `## Reglas para revisores`. The example rules say: «Every database
operation with the project's parameterized query builder; never SQL built by concatenation» and «Tables do NOT carry the `XY_` prefix».)

The pipeline cuts it out and pastes it **at the start of each reviewer's context**, marked as «rules to check». It is
the only way a step-5 reviewer sees the repo's own rules: reviewers **do not load the `CLAUDE.md`**
(`omitClaudeMd: true` in their definition).

## Why this way

Measured on copies of the 9 product repos, with a planted violation of a rule that only lived in their `CLAUDE.md`:

| How the rule reaches the reviewer | Detected | Reviewer tokens |
|---|---|---|
| The whole `CLAUDE.md` (as it was before) | 10 of 20 | 7.2 M |
| Without `CLAUDE.md` | 5 of 20 | 3.4 M |
| **The section pasted as rules to check** | **17 of 20** | **3.5 M** |

With the whole file, the reviewer **sees** the rule but does not treat it as something to check. Pasted at the start
and marked, it applies it. And it costs half.

## The convention

- **Exact heading**: `## Reglas para revisores` (level 2). It runs from there to the next level 1 or 2 heading; the
  `###` inside are kept (they help to group).
- **Where**: `CLAUDE.md` at the repo root or `.claude/CLAUDE.md`. If both are there, both are pasted, in that order,
  each with its source.
- **Ceiling: 4,000 bytes.** Past the ceiling it is not cut (a half rule is worse than a long one), but the pipeline
  flags it (`excede_techo`) and it is worth trimming: each byte is paid in every reviewer of every run.
- **No credentials, ever.** The section travels to every reviewer.

## How to write a rule a reviewer can check

A rule works if someone who reads **only the diff** can say «this follows it» or «this does not».

- ✅ «Every new migration is born with its `NNN_Name.rollback.sql`.» — it shows in the diff.
- ✅ «`DEMO_Entregas` is immutable: never an UPDATE of content nor a DELETE.» — it shows in the SQL.
- ✅ «With `IConnectionFactory`, only `System.Data.Common`; never cast to `SqlConnection`.»
- ❌ «Write clean code.» — there is nothing to look at.
- ❌ «Run the tests before pushing.» — it is about the process, not the diff (it goes elsewhere in the `CLAUDE.md`).
- Name the concrete thing (table, class, prefix, file) and what is forbidden or required.
- If the rule has an exception, write it next to it: the reviewer does not guess it.

## What happens if the repo does not have the section

Nothing is blocked. The pipeline reports `reglas_revisores.estado` (`ausente`, `vacia`, `sin_claude_md`, `no_medido`)
and the orchestrator tells the dev in one line per run: *«este repo no tiene «Reglas para revisores»: los revisores no
ven sus reglas propias»* (this repo has no «Reglas para revisores»: the reviewers do not see its own rules).

## Which repos have it

**Since 2026-09-19, all of the team's product repos with the harness** (front and back) have it. A new repo with the
harness is born without the section: the pipeline warns about it on every run.


## The notice when committing

`scripts/ci/reviewer-rules.js`, called from the global pre-commit (`git-pre-commit-global.sh`), looks at the lines
**added** to a `CLAUDE.md` that ended up **outside** the section:

- **With `TYPESAFE_API_KEY`** on the machine: a request to TypeSafe (5 s cap) asks, line by line, whether it is a rule a
  reviewer should check; it warns about the ones that score ≥ 0.5. Before leaving, each line is **redacted**:
  credentials, paths and emails (`sanear()` from `scripts/metrics/tokens-digest.js`) and the names of the list below.
- **Without a key**, or if TypeSafe does not answer or errors: it warns about every new line outside the section (that
  is not empty nor a heading) and says why it warns without filtering.
- If the `CLAUDE.md` does not have the section, it says so once.
- **It never blocks the commit.** What it prints is also redacted. Off: `TYCON_REVIEWER_RULES=0`.
- It leaves a line of counts (no text) in `~/.claude/.tycon-pipeline/reviewer-rules.jsonl`.

The key is not required: it lives in the `~/.zshrc` of the machine that has it.

## Names that are redacted before sending

The `cliente` category terms of the (private) deny list, with their rules: `palabra` (only as a whole word) and
`mayusculas` (case-sensitive; otherwise it is not). A single list for the guard, the exporter and this redaction: a
separate copy in this guide drifted from the other. To add a name, its term is added to the list, with its pair in the
replacement table. Without the list —the public copy does not ship it— nothing is sent to TypeSafe and the notice says
so.

## Difference with Codex

`omitClaudeMd` does not exist in Codex: the Codex reviewer still loads its `AGENTS.md`. The section in the context
**does** reach both (`pipeline.js` builds it). Detail: `guides/maintaining/codex-divergence-inventory.md`
§«Revisores sin el CLAUDE.md».
