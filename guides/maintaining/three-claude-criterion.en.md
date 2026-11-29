# The three "Claude"s — the multi-model criterion when writing harness material

In Spanish: [three-claude-criterion.md](three-claude-criterion.md).

When writing guides, skills, steps or site material, "Claude" is not a single thing — and since
the harness is multi-model (it runs the same under Claude Code and under Codex), using the wrong
word teaches something false for half of the tools. Three classes:

1. **The canonical tool** — where an MCP is registered, where the onboarding is pasted, whose
   primitives they are: write **"Claude Code"**. It is correct EVEN to activate
   Codex, because the Codex side is configured from there (the deployer translates). Generalizing this
   class **introduces** errors: where the canonical one IS Claude Code, changing the name leaves a
   false instruction.
2. **The runtime actor AND the model in general** — who detects the pipeline, implements the
   story, runs advisors; and also the subject of the thesis ("the genius with amnesia" is ANY
   model, not a brand): write **"the agent"** or **"the model"**. Careful: this class is not
   caught only by action verbs ("Claude detects") — also by the copula ("Claude is a…").
   Example: a title that says "Claude is a genius with amnesia".
3. **References to Claude Code's docs and primitives** — they stay as they are: they are its own.

**Old material**: the harness's guides (`guides/` + README + story-format) and the site (the
THREE copies: `index.html`, `index-slides.html`, `guion.md` — the content lives in triplicate and
is published whole) already got the full retroactive pass on 2026-08-23.
Phase 2 (the TYCON skills and steps of `agent-skills`: pipeline, hours, skill-scout,
merge-to-main) landed the same day — 26 corrections, reviewed adversarially. Left
OUT on purpose: the vendored packs (bmad-*, skill-creator, docx, doc-coauthoring,
impeccable, canvas-design, algorithmic-art — editing them creates drift with upstream) and the skills
whose canonical copy is in their product's repo (`bizuit-sdd` → the process documentation repo, `bizuit-bpmn` → the
MCP package): those are fixed when they are touched, in their canonical copy, with this criterion. Class 1 cosmetics are still dropped: generalizing where the canonical one IS Claude
Code introduces errors, it does not remove them.

**Historical records** (the incident log, the records of the migration to Codex, dated
cases in any guide) keep the name of that day's real actor: «2026-05-20: Claude
declared `done` without running the E2E» is a fact, not a generalization — rewriting it to «the
agent» would falsify the institutional memory. They are not class 2.

**Relatives that answer the same question** ("how do I name what is tool-specific so the
text survives under Codex?") — knowing them keeps them from drifting apart:
- [claude-md-blocks/names/](../../claude-md-blocks/names) — the EXACT names of tools live
  ONLY in the names block, with a variant per tool.
- `build/equivalences.json → text_substitutions` — the mechanical Claude→functional-description substitution
  the generator applies to the advisors' prose.
