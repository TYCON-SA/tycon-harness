# skill-scout — search first, create later

In Spanish: [skill-scout.md](skill-scout.md).

A harness skill that fires by itself when you are about to **create a new skill, agent, guide or hook**. It searches the local catalog first, ranks matches, and shows you 3 paths: use / extend / create.

Why: duplicated layers are "scar tissue". A new skill that duplicates something existing → two artifacts half maintained → scattered knowledge. Adapted from [ECC skill-scout](https://github.com/affaan-m/ECC/blob/main/skills/skill-scout/SKILL.md), but with a LOCAL scope only (no GitHub/web search — the team's pain is duplicating what is inside, not ignoring what is outside).

## When it fires automatically

The agent reads the SKILL.md and activates it when your prompt contains:

- **ES**: "necesito una skill", "crear una skill", "agregar skill", "skill nueva", "hace falta un advisor", "agregar guía", "necesitamos un hook"
- **EN**: "create skill", "add a skill", "new skill", "is there a skill", "build a skill", "make a skill", "add advisor", "new advisor"

Exceptions (it does NOT fire):

- If you ask EXPLICITLY "skip the search, I know it does not exist" → it respects your decision.
- If you are modifying a concrete file you already named (e.g. "edit `~/.claude/agents/tycon-X.md`") → it is not a creation.
- If you are in the middle of an already approved plan where it was decided to create something new → it does not question it again.

## How to use it by hand

If you want to invoke it on purpose (e.g. you are hesitating whether to create something new):

```
/tycon-skill-scout intent="agregar un advisor que detecte X"
```

(The intent is written in Spanish here: «add an advisor that detects X».)

Or just ask: "is there a harness skill that does X?"

## What it searches

4 places, in order:

1. **Skills**: `~/.claude/agent-skills/skills/*/SKILL.md` — all the installed skills (BMAD + the harness's + community).
2. **Agents**: `~/.claude/agents/*.md` — the harness's reviewers.
3. **Guides**: `~/.claude/tycon-harness/guides/*.md` — the team's guides.
4. **Hooks + scripts**: `~/.claude/tycon-harness/scripts/**` — the hooks and auxiliary scripts.

Additionally: it crosses against `advisor-rules-catalog.md` to detect whether the rule you want to enforce already exists in some advisor.

## The 3 paths it offers you

| Path | When it applies | Effort |
|---|---|---|
| **(A) USE** | The match covers 90-100% of the intent. An invocable artifact exists. | 0 — invoke what is already there |
| **(B) EXTEND** | The match covers 50-90% — a sub-case, a rule, or a trigger is missing. | 5-30 min — edit 1 file |
| **(C) CREATE** | Match <50% or no match. A mandatory justification of why (A) and (B) are not enough. | 30 min - 2 h — a new file + integration |

## Real cases it avoids

**Case 1** — "I need an advisor that validates that migrations are not edited after the commit"

Without skill-scout: the agent proposes creating `migration-immutability-checker`. An hour later: `dotnet-hooks.md` Hook 1 already existed and enforces exactly that.

With skill-scout: it detects Hook 1 + rules `MIGRATION-C1..C5`, recommends **(A) USE** what is already there.

**Case 2** — "add an advisor that detects use of the project's query builder without parameterizing"

Without skill-scout: the agent creates a new `safe-query-builder-checker`. It ends up living in parallel with `tycon-plugin-dotnet-conventions`, which already has rules `DOTNET-C2`.

With skill-scout: it detects `tycon-plugin-dotnet-conventions`, recommends **(B) EXTEND** with a sub-rule `DOTNET-Cn`.

**Case 3** — "we need a skill that closes stories in ADO automatically"

Without skill-scout: the agent creates a new skill. It ends up living alongside `tycon-story-work-item`, which already does the full ADO lifecycle.

With skill-scout: it detects `tycon-story-work-item`, recommends **(A) USE** + checking whether the automatic close is already covered in the pipeline's «Cerrar la historia» (close the story).

## Anti-patterns as a dev

- ❌ Skipping the scout when the catalog grows. "It is small, I will do it quickly" ends in duplication.
- ❌ Creating a new advisor if the rules catalog (`advisor-rules-catalog.md`) already cites an equivalent one — the right answer is to EXTEND the advisor that cites that rule.
- ❌ Confusing "there is a guide that documents the pattern" with "it is enforced". Sometimes you need to ADD enforcement (a hook) on top of an existing guide, not create an advisor.

## What it is NOT for

- **It is not a linter of duplicated skills**. It does not run periodically over the catalog. To audit the whole closet (what to retire, what to consolidate): `tycon-skill-stocktake` is going to do that (the next item of the ECC analysis).
- **It does not search GitHub or the web**. If you want to know what skills there are in the community: use the original ECC `skill-scout` (`origin: community`). Here the scope is local.
- **It does not replace the PO's/architect's judgment**. Once you see the 3 paths, you decide — the scout shows you options, it does not choose them.

## Limitations v1 + roadmap

- **There is no sophisticated scoring**: Grep + filename match + frontmatter description. No TF-IDF or embeddings. For v1 it is enough.
- **It does not detect implicit rules in advisors without frontmatter**: it reads only what the frontmatter declares. If an advisor covers Y but its description says X, it is left out. v2: index the body.
- **It does not persist decisions**: if you take path (A) USE an existing advisor but later it is changed, it does not remember the decision. v2: log to `~/.claude/tycon-skill-decisions.log` for retro.

## References

- Skill: `~/.claude/agent-skills/skills/tycon-skill-scout/SKILL.md`
- Rules catalog (cross-check before creating an advisor): [`advisor-rules-catalog.en.md`](../advisor-rules-catalog.en.md)
- ECC inspiration: [github.com/affaan-m/ECC/blob/main/skills/skill-scout/SKILL.md](https://github.com/affaan-m/ECC/blob/main/skills/skill-scout/SKILL.md)
