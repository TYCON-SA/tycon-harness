# rules-distill — structural audit catalog ↔ advisors

In Spanish: [rules-distill.md](rules-distill.md).

A Node script that crosses the rules catalog (`advisor-rules-catalog.md`) with the rule IDs the advisors in `~/.claude/agents/` really cite. It detects drift between what is documented and what is enforced.

Inspired by [ECC rules-distill](https://github.com/affaan-m/ECC/blob/main/skills/rules-distill/SKILL.md). **Simplified**: ECC uses an LLM cross-read to extract principles from skills without IDs. TYCON already has stable IDs (`SEC-C1`, `DOTNET-W3`, etc.), so the check is 100% deterministic — it needs no LLM.

## When to run it

- **Monthly** (catalog maintenance).
- After adding a new advisor (`tycon-silent-failure-hunter`, etc.) or a skill/hook with rules.
- After a big refactor of the catalog.
- Before a release or demo, to make sure the harness's public documentation is up to date with the code.

## Usage

```bash
node ~/.claude/tycon-harness/scripts/tools/rules-distill.js          # report
node ~/.claude/tycon-harness/scripts/tools/rules-distill.js --verbose # extra detail (all the items, not the top 20)
node ~/.claude/tycon-harness/scripts/tools/rules-distill.js --json   # JSON output
```

It needs no installation — pure Node, no dependencies.

## What it detects (5 categories)

| Category | Definition | Fix priority |
|---|---|---|
| **BROKEN-REFS** | the catalog declares an owner that does not exist in the filesystem (typo, advisor renamed or removed) | 🔴 High — the catalog lies |
| **ORPHANS** | an advisor cites a rule ID but the ID is not in the catalog | 🟡 Medium — invisible rule |
| **ZOMBIES** | the catalog declares a rule ID with owner = advisor, but that advisor does NOT cite it | 🟡 Medium — documented rule without enforcement |
| **OWNER-MISMATCH** | the catalog assigns owner = X, but X does not cite it (others do) | 🟢 Low — fix the assignment |
| **NON-ADVISOR ENFORCED** | the catalog declares owner = a hook script or a skill (not an advisor) | ⚪ Informative — not an error |

Multi-owner is reported separately (a rule cited by >1 advisor) — it is usually OK if it is a rule shared cross-advisor.

## How it works

### Step 1 — Parsing the catalog

It looks for sections with the header `## NAME — \`owner\``. The `owner` can be:
- **Advisor** (`tycon-X` or `X-reviewer` that has a file in `~/.claude/agents/<owner>.md`).
- **Hook script** (`.sh`/`.js`/`.ps1`/`.py` that lives in `~/.claude/tycon-harness/scripts/` or `scripts/hooks/`).
- **Skill** (that lives in `~/.claude/agent-skills/skills/<owner>/SKILL.md`).
- **Unknown** (if it matches none → broken-ref).

For each section, it extracts the rule IDs (regex `[A-Z]+-[CW]\d{1,2}`) with an assigned owner.

For YOUR custom rules to be classified right, **the section header MUST have the format `## NAME — \`owner\``** with backticks. If your header does NOT have them, the rules are "eaten" by the previous section and the report comes out wrong.

### Step 2 — Parsing advisors

For each `.md` in `~/.claude/agents/`, it extracts all the rule IDs mentioned (same regex). It does not tell legitimate mentions apart from anti-patterns ("DO NOT invent SEC-C1"): both count as a citation. Meta-textual false positives are rare but to be expected.

### Step 3 — Cross-check

For each ID in the catalog:
- If it has owner = advisor and the advisor does NOT cite it → **ZOMBIE**.
- If it has owner = hook/skill → **NON-ADVISOR ENFORCED** (informative).
- If it has owner = unknown → **BROKEN-REF**.

For each ID cited by an advisor:
- If it is NOT in the catalog → **ORPHAN**.
- If it is but the catalog's owner does not cite it → it contributes to OWNER-MISMATCH.

## Real case (run 2026-05-23 against the catalog of the time)

First concrete find: **74 orphans**. The real coverage of the TYCON advisors is ~30-40% greater than what the catalog documents.

Top orphan groups:
- `AUTH-C1..C6` + `AUTH-W1..W3` (10 rules) in `auth-session-reviewer`
- `DRIZZLE-C1..C5` + `DRIZZLE-W1..W4` (9 rules) in `drizzle-migration-reviewer`
- `LLMCOST-C1..` in `llm-cost-reviewer`
- `TENANT-*` shared between `auth-session-reviewer` + `multi-tenant-isolation-reviewer`
- `REAL-C1..C3` in `tycon-e2e-realness-checker`
- `DODRT-C4` in `tycon-dod-runtime-checker`

This indicates the catalog was left behind the advisors. Pending work: add the 74 rules to the catalog in one pass.

Legitimate zombies (3): `PIPE-C1..C3` with a declared owner `tycon-ac-coverage-checker` but that advisor does NOT cite them. Possible fixes:
- The PIPE-* belong to the pipeline orchestrator (`tycon-pipeline`), not to a reviewer advisor → fix the owner.
- Or reassign them to another advisor that enforces them.

## Limitations v1

- **It does not detect semantically duplicated rules with different IDs**: if `SEC-C5` and `TENANT-C3` enforce the same principle with different words, it does not detect it. That needs an LLM (roadmap v2 if it is worth it).
- **Meta-textual false positives**: a mention of `SEC-C1` in an anti-pattern ("DO NOT invent SEC-C1") counts as a citation. Inspect by hand whether the advisor that shows up as a suspicious "owner" only mentions it in a meta way.
- **It only reads `.md` in `~/.claude/agents/`**: the skills and hooks that enforce rules are NOT scanned to detect "real use" — only the catalog declares an owner. That is why the FS-* / GIT-* / etc rules of the safety-guard stay as "non-advisor enforced": the script does not read `safety-guard-pre.sh` to check that the rule is implemented, it only trusts that the file exists.
- **Rigid section header format**: it requires `## NAME — \`owner\``. If the header has `\`` in another place (e.g.: "## Foo — usa `mi-tool`"), the parser may take the first backtick as the owner. Solution: keep a single `\`<owner>\`` after the em-dash.

## Roadmap v2

- Detect semantically similar rules with different IDs (through embeddings or an LLM batch).
- Scan scripts/hooks (not only advisors) to check that the rules declared in the catalog with owner = hook are REALLY implemented there.
- Auto-generate suggested PRs to reassign zombies / add orphans to the catalog (output as a diff).

## References

- Script: [`scripts/tools/rules-distill.js`](../../scripts/tools/rules-distill.js)
- Catalog: [`guides/advisor-rules-catalog.en.md`](../advisor-rules-catalog.en.md) (the script reads the Spanish one, `advisor-rules-catalog.md`)
- Inspiration: [ECC rules-distill](https://github.com/affaan-m/ECC/blob/main/skills/rules-distill/SKILL.md)
- Complements: [`skill-scout`](skill-scout.en.md) (search BEFORE creating) ↔ [`rules-distill`](rules-distill.en.md) (consolidation AFTER creating)
