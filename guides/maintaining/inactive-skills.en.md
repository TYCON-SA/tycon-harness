# Skills that are not loaded (`skills-inactivas/`)

In Spanish: [inactive-skills.md](inactive-skills.md).

Everything in `skills/` is loaded in every session: the name and description of each skill go in the list the
agent rereads on every answer, in every repo. A pack that is not used costs the same. That is why the unused packs
are moved to the **`skills-inactivas/`** (inactive skills) folder, next to `skills/`: they are not loaded, git ignores them and nothing is deleted.

## Where the folder is

In the tree the installed skills come from, which on any machine is reached by the same path:
**`~/.claude/agent-skills/skills-inactivas/`**, next to `~/.claude/agent-skills/skills/`.

That path holds in the three machine shapes that live side by side since the harness and the skills are a single repo:

| Machine shape | What `~/.claude/agent-skills` is |
|---|---|
| Two clones (the usual one) | the clone of the old skills repo |
| Re-pointed clone | the same clone, which now pulls from the unified repo |
| A single tree (a new machine) | a link to the harness's clone, which brings `skills/` at its root |

In all three, `skills-inactivas/` stays out of git: the line is in the repo's `.gitignore`.

## What is there today

The BMAD packs `gds-*` (games, 36) and `wds-*` (design, 12), with 0 uses in 30 days (measured on 2026-09-19). They
are not versioned: BMAD installed them on each machine, so on another machine they may not exist, or still be in
`skills/`.

## Turning a skill back on

```bash
mv ~/.claude/agent-skills/skills-inactivas/<skill> ~/.claude/agent-skills/skills/
```

On a machine with the harness installed by version that folder is the installation: the agent cannot write it and the
next update undoes the change. There you run the `mv` yourself in your terminal, or the skill comes back through a pull request to the
harness's repo.

And open a new session. In Codex, also run the installer so it creates its link, calling it by the path of the
harness's clone (not by the `~/.claude/tycon-harness` link: calling it through the link registers the hooks a
second time):

```bash
TYCON_CODEX=1 bash <clon del arnés>/scripts/install-tycon-hooks.sh
```

(`<clon del arnés>` is the harness's clone.)

## Turning another one off

The `mv` the other way round. In Codex, the installer cleans up by itself the link that was left without a target.

🔴 Reinstalling a BMAD module can put its skills back in `skills/`: look at the folder afterwards.
