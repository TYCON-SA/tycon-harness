# CodeGraph MCP — code index for the agents

In Spanish: [codegraph-mcp.md](codegraph-mcp.md).

Setup of **CodeGraph** ([@colbymchenry/codegraph](https://www.npmjs.com/package/@colbymchenry/codegraph))
as an MCP server in Claude Code. CodeGraph indexes the codebase with tree-sitter and builds a
**semantic graph** (symbols, call graph, dependencies) in a local SQLite. The agents
query that graph instead of scanning files with `grep` — fewer tokens, fewer tool calls.

100% local, MIT. It supports C#, TypeScript, JavaScript, Python, Go, Rust, Java and ~12 more languages.

> **The organization can turn it on for the whole team** from its site (Configuration → Integrations →
> `integrations.codegraph`). Turned on that way, the harness installer adds it to its plan as one more line (covered by
> the same «¿Instalo?» (Shall I install?)) and installs it with `install-codegraph.sh --tool-only` (`-ToolOnly` on
> Windows): the CLI and the startup hook, without indexing any folder; the hook builds each repo's index the first time
> you open it. If that installation fails, the harness installation goes on and says so. `/tycon-harness` (doctor) and
> the pipeline warn if a machine does not have it. Without the organization, it is still **optional**: each dev decides
> whether to turn it on.

---

## Installation — once per machine

**macOS / Linux:**

```bash
bash ~/.claude/tycon-harness/scripts/setup/install-codegraph.sh /ruta/al/repo
```

**Windows (PowerShell):**

```powershell
pwsh ~\.claude\tycon-harness\scripts\setup\install-codegraph.ps1 C:\ruta\al\repo
```

The script:

1. Checks Node ≥ 18 and the `claude` CLI.
2. Installs the `codegraph` CLI globally.
3. **Autodetects** whether the target is a single repo or a container with subprojects
   (force it with `--repo` / `--container`, or `-Repo` / `-Container` on Windows).
4. Indexes each repo and registers it as an MCP server (`claude mcp add`, local scope).
5. Adds `.codegraph/` to git's local exclude (`.git/info/exclude`, the one that applies to a worktree): it does not touch
   the team's `.gitignore`. In a folder that is not a repo it adds nothing and says so.
6. **Installs a `SessionStart` hook** → from here on, any OTHER repo you open
   configures itself (see "Automatic mode").

After that: **restart the session (Claude Code; under Codex the server is re-translated by itself on the next startup)**,
approve the `codegraph*` server(s), check with `/mcp`.

---

## Automatic mode (the `SessionStart` hook)

After that single run, the script left `codegraph-session-hook.sh` (`.ps1` on
Windows) installed as a `SessionStart` hook in your `~/.claude/settings.json`. In each new session:

- If the directory is a project and **is not set up yet** → it indexes it, registers it
  as an MCP server and adds `.codegraph/` to git's local exclude. It runs in the background (`async`),
  it does not block startup. It runs when the session opens, not on every message.
- If it is already set up → it exits at once (marker `.codegraph/.tycon-setup-done`).

In other words: **you run the installer once and never touch anything again** — every future repo is
covered by itself. The newly registered MCP server becomes active in the **session after**
the first time you open that repo (that is inherent to how Claude Code loads MCP servers).

**What the hook does NOT cover:** containers with subprojects (a dir that is not a project
itself but has repos inside). For those, run the installer with `--container` once.

**Worktrees (`git worktree`): no index of their own.** The hook does not build one there: in a large repo each one takes
about 500 MB, and more while it is being built. A worktree without an index does not use CodeGraph; text search covers
it. If you want it in one worktree, run `codegraph init` standing in it: that worktree queries its own index, which
knows the changes of its branch. To remove it, `codegraph uninit --force`; the hook does not build it again. In a repo
without a main clone (`bare`) they are all worktrees: build it by hand in the one you always use.

The server is registered once per repo and without a fixed path, because Claude Code shares that registration among all
the worktrees: with the path of one, the others would answer with its code. A worktree that lives inside the clone
(`.claude/worktrees/`) and has no index finds the clone's and does not say so: that is why the harness rule tells the
agent not to use CodeGraph there.

**Opting out of the hook:** install with `--no-auto` (`-NoAuto` on Windows) — manual
mode, it configures only the given repo and you have to re-run the script for each other repo. If the hook was already
there, `--tool-only --no-auto` removes it from `~/.claude/settings.json` and leaves the rest as it was.

---

## The usage rule — it already travels with the harness

So that the agents use CodeGraph *by default* (without you asking "with codegraph"), the
index of this repo (`INDEX.md`) includes an **always-on rule** (section "Regla siempre
activa — CodeGraph" (Always-on rule — CodeGraph)). Since your `~/.claude/CLAUDE.md` imports that index, the rule is in
context in all your sessions, and it is **self-gating**: it applies when the repo has `.codegraph/` at
its root or the session has CodeGraph tools (including the `codegraph-<subcarpeta>` ones from the installer's
container mode). There is nothing to do.

Watch out: do not use `codegraph install` to register the server. With `--location local` it writes `.mcp.json`,
`.claude/settings.json` (with a hook that runs `codegraph prompt-hook` on every message) and `.claude/CLAUDE.md` in the
repo: they are left there to be pushed to a shared repo. Global, it adds its own section to `~/.claude/CLAUDE.md`
(between `<!-- CODEGRAPH_START -->` and `<!-- CODEGRAPH_END -->`), which duplicates what the server already sends. The
harness installer registers the server without writing to the repo.

If you want the rule to travel *with a specific repo* (e.g. for someone outside the
harness setup), paste this block into the repo's `CLAUDE.md` and commit it:

```markdown
## Búsqueda de código con CodeGraph

Las preguntas sobre la estructura del código —dónde se define algo, quién lo llama, qué rompe
un cambio— se contestan con las tools de CodeGraph: devuelven el grafo completo, que una
búsqueda de texto no ve.

| Necesito… | Tool |
|---|---|
| Encontrar un símbolo por nombre | `codegraph_search` |
| Contexto completo de una tarea (entry points + código) | `codegraph_context` |
| Quién llama a X / a qué llama X | `codegraph_callers` / `codegraph_callees` |
| Qué se rompe si cambio X | `codegraph_impact` |
| Detalle de un símbolo (con código) | `codegraph_node` |
| Estructura de archivos del proyecto | `codegraph_files` |
| Exploración profunda de un tema | `codegraph_explore` |

`grep` / `Grep` / `Glob` quedan solo para texto que NO es código (markdown, specs, logs,
`.json`/`.yaml`/`.sql`), strings literales, o nombres de archivo por patrón. Para leer un
archivo puntual ya identificado, `Read` directo está bien. Si una tool `mcp__codegraph*`
falla (server caído), recién ahí caer a `grep`.
```

---

## What is committed and what is not

| Piece | Where it lives | Committed? |
|---|---|---|
| `codegraph` CLI | global npm | No — per machine |
| `.codegraph/` index | Repo folder (SQLite) | **No** — added to git's local exclude, can be regenerated |
| MCP server registration | `~/.claude.json` scope `local` | No — per machine |
| `SessionStart` hook | `~/.claude/settings.json` | No — per machine |
| `.codegraph/` entry in `.git/info/exclude` | Repo, this machine only | No — it is not pushed |

A `.gitignore` that already had `.codegraph/` from before stays as it is.

None of the MCP config is portable (absolute paths resolved per machine) — that is why each
dev runs the installer locally.

---

## Index maintenance

The index syncs itself with file watchers while there is an active session. If it got
stale (a big pull while offline, etc.):

```bash
codegraph sync     # incremental — solo lo que cambió
codegraph index    # rebuild completo
codegraph status   # estadísticas del índice
```

---

## Troubleshooting

**`/mcp` does not show `codegraph` / it shows `failed`:**
- Restart Claude Code — the MCP config is read when the session starts.
- First time in a repo: the hook configures it in the background; the server becomes active in the
  **next** session. Restart once more.
- `command not found`: the server is registered with the absolute path of the binary; if you moved
  or reinstalled Node, run the installer again.

**The agent keeps using `grep` instead of the `codegraph` tools:**
- Does your `~/.claude/CLAUDE.md` import the harness `INDEX.md`? (step 2 of the
  harness setup). Without that import, the always-on rule is not loaded.
- Restart the session.

**The hook did not configure a new repo:**
- Is it a container with subprojects? The hook does not handle those — run `install-codegraph.sh
  --container`.
- Is the `codegraph` CLI still in PATH? The hook needs it; if it is missing, re-run the installer.

**I want to remove a repo from the index:** `codegraph uninit` (deletes `.codegraph/`) +
`claude mcp remove codegraph` from that directory.

---

## Notes

- Package version tested: **0.7.9** (pre-1.0, single author). The installer uses
  `@latest`; to pin it, edit `CODEGRAPH_VERSION` at the top of the script.
- The package has no `postinstall` script — it runs no code when installed.
- The `SessionStart` hook runs in EVERY repo you open (not only the team's). It is light: in
  repos already set up or that are not projects, it exits at once.

> **Multi-model**: the registration on the Claude side is the CANONICAL one; the Codex deployer translates it only if
> the `codegraph` binary is in the machine's PATH. Do not register twice.


## Gotcha — never HOME (2026-08-24)

The hook decides "this is a project" by signals (`.git`, `package.json`, `*.sln`, …). A session
opened without a folder starts in `$HOME`, and if there is a loose `package.json` there the signal is positive:
the hook indexes the whole home and registers an MCP with `--path $HOME` (measured: 2 h of CPU, 3.8 GB of
index). Since 2026-08-24 the hook exits at once if the cwd
is `$HOME` or `/`, before looking at anything else. If it happened to you before the fix: `claude mcp remove codegraph`
standing in `~`, and delete `~/.codegraph/codegraph.db*` (the index; `config.json`/`daemons/` are codegraph's global
state, leave them).
