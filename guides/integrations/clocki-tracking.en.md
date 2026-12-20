# clocki — Automatic time tracking in Clockify

In Spanish: [clocki-tracking.md](clocki-tracking.md).

Skill + hooks that open and close time entries in Clockify when you work on something (a story, a fix, a refactor, a
planning session). Designed so the TYCON team has transparent, frictionless, cross-platform (Mac/Linux/Windows)
tracking.

## How it works

### When you work on a story (via `tycon-pipeline`)

When you invoke `tycon-pipeline` (e.g. "let's implement story-2-3.md"):

1. Start — preflight (branch guard).
2. **Start — automatic clocki-start**:
   - Reads `title` + `id` from the story's frontmatter.
   - Resolves the project in Clockify by auto-matching the basename of the cwd (e.g. cwd `~/SourceCode/Ceibo` →
     project `Ceibo`). Caches the result.
   - Opens a time entry with the description `Story <N.M> — <título>` (capped at 100 chars).
   - **It does not ask for confirmation** — the pipeline is explicit intent.
3. The pipeline goes on as usual.
4. The timer keeps running. If you do a `git commit`, a code review, etc., it all counts as time on the story.
5. **The timer closes by itself** when:
   - More than 15 min pass with no activity (the sweep sets the end time back to the last activity timestamp).
   - You start something else (a new `clocki:start` closes the previous one).
   - You type `/clocki stop`.

### When you work without a story (ad hoc, fix, planning)

The `UserPromptSubmit` hook detects intent keywords in your prompt ("fixeemos", "refactor", "agregar", "trabajemos",
"review", "investiguemos", etc. — Spanish for let's fix, refactor, add, let's work, review, let's investigate). If it
detects intent **and** there is no active timer in that cwd:

1. It injects a system-reminder asking the agent to judge whether it is real work or just talk.
2. If the agent judges it is, **it asks you**: *"Detecté trabajo: fix bug login. ¿Abro timer en project Ceibo? (sí /
   cambiar desc / cambiar project / no)"* (Work detected: fix bug login. Open a timer in project Ceibo? (yes / change
   desc / change project / no))
3. You confirm → timer open. You decline → ignored.

Tradeoff: **authorship with confirmation** (not silent and automatic). Zero ghost entries; one extra question when you
start something new.

### Automatic close on idle time

Any tool call (Edit, Bash, Read, etc.) updates `lastActivity`. If **15 minutes pass with no activity**:

- On the next `SessionStart` or `UserPromptSubmit`, the sweep detects the stale timer.
- It emits a reminder to the agent to close it with `end = lastActivity` (NOT `now` — idle time is not counted).
- If you closed VS Code and come back the next day, the timer is closed retroactively with the real time worked.

## Manual commands

| Command | What it does |
|---|---|
| `/clocki start "descripción"` | Opens a timer by hand. Resolves the project automatically. Asks for confirmation if there is no single match. |
| `/clocki stop` | Closes the active timer in this cwd. |
| `/clocki status` | Shows the active timer (description, project, time elapsed). |
| `/clocki config` | Sets cwd → workspace/project by hand (overrides the auto-match). |

## Installation (once per machine)

**Prerequisite**: Clockify MCP installed. If you do not have it:

```bash
# macOS / Linux
bash ~/.claude/tycon-harness/integrations/clockify/scripts/install-mcp.sh

# Windows
pwsh ~\.claude\tycon-harness\integrations\clockify\scripts\install-mcp.ps1
```

**Install the hooks**:

```bash
# macOS / Linux
bash ~/.claude/agent-skills/skills/clocki/scripts/install-clocki-hooks.sh
```

```powershell
# Windows
pwsh $HOME\.claude\agent-skills\skills\clocki\scripts\install-clocki-hooks.ps1
```

The install script:
- Checks that Node.js is in PATH.
- Creates `<estado>/` with defaults (`idleTimeoutMinutes: 15`, etc.).
- Patches `~/.claude/settings.json` adding three hooks (SessionStart, UserPromptSubmit, PostToolUse) **without
  overwriting** existing hooks (idempotent — it can run several times without duplicating).
- You restart the Claude Code session → done.

## System files

### `~/.claude/agent-skills/skills/clocki/` (shared, team-wide via git pull)

```
SKILL.md                              # documentación + flujo para el agente
scripts/
├── lib.js                            # helpers compartidos (state I/O, normalización)
├── sweep.js                          # hook SessionStart: detecta stale, emite reminder
├── on-prompt.js                      # hook UserPromptSubmit: sweep + intent detection
├── touch-activity.js                 # hook PostToolUse: bumps lastActivity
├── install-clocki-hooks.sh           # installer macOS/Linux
└── install-clocki-hooks.ps1          # installer Windows
```

### `<estado>/` (local per-dev state, NOT committed)

`<estado>` (the state folder) is the `clocki/` folder of the harness's loose records: `~/.tycon/state/clocki/` on a
machine where the harness has its own home, `~/.claude/clocki/` otherwise. The applier's move takes it to the state
folder and leaves a link in the old place (on Windows, a directory junction), so whatever names the old path keeps
working. If the new folder already existed, the move joins them: what is missing goes to the new one, what is in both
is not overwritten (the old copy is set aside in `clocki.sin-juntar`, next to the old place) and nothing is deleted. That
leaves a single place for open entries.

The notices look up the open entry by session first and by folder second: a session that opened it with a worktree's
folder and writes somewhere else still counts as tracked. Another session's entry never counts.

```
active.json                           # timers activos por cwd
project-cache.json                    # cache cwd → workspace/project
settings.json                         # config: idleTimeoutMinutes, intentKeywords, etc
```

## Settings you can tune

Edit `<estado>/settings.json`:

```json
{
  "idleTimeoutMinutes": 15,
  "defaultWorkspaceId": null,
  "intentKeywords": ["implementemos", "fixear", "..."]
}
```

- `idleTimeoutMinutes`: how many minutes of idle time before closing (default 15). Raise it if you work with long
  pauses and want them to count; lower it for stricter tracking.
- `defaultWorkspaceId`: if you have several workspaces in Clockify, you can set one as default (without it, it uses
  the first one the API returns).
- `intentKeywords`: words that trigger intent detection in `UserPromptSubmit`. You can add your own.

## Anti-patterns

- ❌ `<estado>/` is **NOT** committed to any repo — it is per-dev state (active.json contains IDs specific to your
  Clockify account).
- ❌ Workspace/project IDs are **NOT** hardcoded in the repo — auto-match + cache resolves them per dev.
- ❌ The timer is **NOT** closed when `tycon-pipeline` ends — the commit + push + review is also work on that story.
  The idle timeout closes it when you actually stop.
- ❌ The Clockify API key is **NOT** logged to `active.json` or to logs — the scripts do not handle the key, only the
  agent uses it via MCP.

## Troubleshooting

**No timer opens when I start a story with `tycon-pipeline`:**
- Check that the MCP is installed: `claude mcp list | grep clockify` (it must say ✓ Connected).
- Look at the pipeline log: `.advisors/pipeline-runs/<story-id>-*/step-01-start.md` should exist and say
  `integración: clockify` (integration: clockify) and `status: ok`.

**When I start working the agent does not ask me anything:**
- Look at `<estado>/active.json` — if there is already an active timer in this cwd, it does not propose another one.
- Close it with `/clocki stop` and try again. If it still does not trigger, check whether your prompt has any of the
  `intentKeywords` (in `settings.json`).

**The timer does not close when I stop working:**
- The sweep only runs on SessionStart or UserPromptSubmit. If you closed VS Code and never came back, the timer stays
  "open" in Clockify until you start a session again (then it closes retroactively at lastActivity, so the entry ends
  up right anyway).
- To close it now, open a session and type `/clocki stop`, or wait for the automatic sweep.

**Auto-match picks the wrong project:**
- Delete the cwd's entry in `<estado>/project-cache.json`.
- The next `clocki:start` offers you the list of projects to pick by hand. That choice is cached.
- You can also use `/clocki config` to set it explicitly.

**I want to disable clocki temporarily:**
- Edit `~/.claude/settings.json` and comment out / remove the three hooks (`SessionStart`, `UserPromptSubmit`,
  `PostToolUse` that point to `clocki/scripts/*.js`).
- Or rename `<estado>/` to `<estado>.disabled/` — the scripts do not find the state dir and exit without doing
  anything (always exit 0).

**The skill does not show up when I type /clocki:**
- Check that `~/.claude/agent-skills/skills/clocki/SKILL.md` exists.
- Run `cd ~/.claude/agent-skills && git pull` to make sure the repo is up to date.
- Restart the Claude Code session.

## How new devs get it

If the new dev already did the setup in the harness README (clone of the repo + `SessionStart git pull` hook):

1. Next Claude Code session → the auto-pull brings the `clocki` skill from `~/.claude/agent-skills`.
2. The dev runs **once**: `bash ~/.claude/agent-skills/skills/clocki/scripts/install-clocki-hooks.sh` (or the `.ps1`
   on Windows).
3. Done. Future updates (changes to `SKILL.md`, to the scripts, etc.) arrive via the automatic git pull.

If the dev does not want clocki, they just do not run the install script. The skill stays available (typeable with
`/clocki ...`) but the hooks are not turned on automatically.
