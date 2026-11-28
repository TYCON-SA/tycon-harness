# Clockify MCP Server

In Spanish: [clockify-mcp.md](clockify-mcp.md).

Optional MCP server to integrate Clockify (time tracking) with Claude Code. It lets the agent list
workspaces/projects/tasks, query time entries, generate summary reports and manage tracking through conversation from
any project.

Chosen implementation: **[aslamanver/mcp_clockify](https://github.com/aslamanver/mcp_clockify)** — Node-based,
distributed via npm, broad API coverage (time entries + projects + tasks + workspaces).

---

## Why it is optional (and why user-scope)

- **Optional**: not every dev tracks in Clockify. The guide exists for those who do.
- **User-scope** (not project-scope): it is installed once per machine and is available in **all** projects. Tracking
  is not a detail of the project but of the dev's personal workflow.
- **Personal API key**: each dev uses their own key. It is not committed to any repo. It lives only in
  `~/.claude.json` (mac/linux) or `%USERPROFILE%\.claude.json` (Windows) — managed by `claude mcp add`.

---

## Installation (once per machine)

### Option A — Automatic script (recommended)

**macOS / Linux:**

```bash
bash ~/.claude/tycon-harness/integrations/clockify/scripts/install-mcp.sh
```

**Windows (PowerShell):**

```powershell
pwsh ~\.claude\tycon-harness\integrations\clockify\scripts\install-mcp.ps1
```

> If your execution policy blocks it, run it like this:
> ```powershell
> powershell -ExecutionPolicy Bypass -File ~\.claude\tycon-harness\integrations\clockify\scripts\install-mcp.ps1
> ```

The scripts:

1. Check that you have `claude` and `npx` in PATH.
2. Ask you for the API key with masked input (it does not stay in history or on screen).
3. If the server already exists (reinstall), remove it first.
4. Run `claude mcp add` with scope `user`.
5. Check that the server ends up as `✓ Connected`.

### Option B — Manual command

If you prefer to see what happens, or the script fails for some reason:

```bash
claude mcp add \
  --scope user \
  --env="CLOCKIFY_API_KEY=<TU_API_KEY>" \
  clockify \
  -- npx -y mcp_clockify@latest
```

**Important gotcha:** `--env=KEY=VALUE` must use `=` and NOT a space. The `-e` / `--env` flag is variadic in
`claude mcp add`, so with a space it swallows the server name (`clockify`) and fails with:

```
Invalid environment variable format: clockify
```

### If your server has another name

The harness assumes the server is called `clockify`, and with that name it builds the tools it asks the agent to use
(`mcp__clockify__create-clockify-time-entry` and the others). If you registered it under another name on your machine,
tell it once:

```bash
node ~/.tycon/harness/scripts/lib/tycon-config.js set integrations.mcp_servers '{"clockify":"<tu nombre>"}'
```

It stays in `~/.claude/tycon.json`, only on your machine: the team profile cannot set it. If the installed production
guard is older than this key, the command does not write it and tells you how to bring the guard up to date first.

Limit: deploying the server to Codex still looks for it as `clockify`. With another name, Codex does not get it.

### Get your API key

1. Log in to Clockify (https://clockify.me).
2. Top right corner → **Profile Settings**.
3. **API** tab.
4. Click **Generate** (or copy the existing one if you had already generated it).

The key is a base64-ish string of ~52 chars. It is **personal** — do not share it, do not commit it.

---

## Verification

```bash
claude mcp list | grep clockify
```

It should show:

```
clockify: npx -y mcp_clockify@latest - ✓ Connected
```

Restart your Claude Code session (close and open the editor or the `claude` CLI). The new tools show up at startup.

---

## What it provides

Typical tools (the exact list depends on the package version; run `claude mcp list` with the server active to see the
ones the server describes):

- **Workspaces** — list the workspaces your user belongs to
- **Projects** — list the projects of a workspace, get details
- **Tasks** — list the tasks of a project
- **Time entries** — list entries (with date/user/project filters), create, edit, delete
- **Summary reports** — totals grouped by user/project/task for a date range

### Typical use cases

- *"how much did I track this week in TotoraBackend?"*
- *"create a 2h entry for `Story 13-1` today"*
- *"summary report of the last sprint for the whole workspace"*
- *"which projects do I have open in Clockify"*

---

## Team-wide distribution

The command is trivial, but **the API key is personal**. This is how the flow is set up:

1. **Guide + scripts in this repo** (the harness) — they arrive automatically via the `SessionStart` hook that runs
   `git pull` in each new session (see `README.md` step 4).
2. **Each dev runs the script only once** with their own key.
3. **There is no centralized key storage** — Vault/1Password would be overkill for an optional MCP.

That is why this guide is under "Optional setup" in the README, not in the mandatory installation flow.

---

## Troubleshooting

**`claude mcp add` fails with `Invalid environment variable format: clockify`**

You used `-e CLOCKIFY_API_KEY=... clockify` with a space. Fix it to `--env=CLOCKIFY_API_KEY=...` with `=`.

**The server shows up but not as `✓ Connected`**

- Check that the key is valid: paste Clockify's health check command
  (`curl -H "X-Api-Key: $KEY" https://api.clockify.me/api/v1/user`) — if it returns 401, the key is wrong.
- Look at the server logs: `claude mcp get clockify` shows the config; run the command by hand
  (`CLOCKIFY_API_KEY=... npx -y mcp_clockify@latest`) and look at the stderr output.

**I want to rotate the key**

Just reinstall — the script is idempotent, it removes the old config before adding the new one.

```bash
bash ~/.claude/tycon-harness/integrations/clockify/scripts/install-mcp.sh
```

**I want to uninstall it**

```bash
claude mcp remove --scope user clockify
```

**I want to use it only in one specific project (not user-wide)**

Change `--scope user` to `--scope project` in the manual command. That writes it in `<repo>/.mcp.json` and it can be
committed — but **do not commit the key in plain text** (use an environment variable or the project's secret manager).
For almost every use, `user` is the right choice.

---

## Anti-patterns

- ❌ Committing the API key in any file of the repo (even in a `.env.example` with the real key).
- ❌ Using `--scope project` with the key inline. If tracking belongs to the project, use an environment variable and
  reference it with `$CLOCKIFY_API_KEY` (Claude Code will resolve the env var when it starts the server).
- ❌ Sharing your key with another dev. Each one generates their own — Clockify tracks who created each entry.
- ❌ Assuming the server is available on every machine of the team. It is **optional**; your workflow must not break
  if the dev next to you did not install it.

---

## Changelog

- 2026-05-12 — Initial version. Implementation: `aslamanver/mcp_clockify` (npm). User-scope. `.sh` + `.ps1` scripts
  for mac/linux and Windows.

> **Multi-model**: this setup is the CANONICAL one for both tools — you register the MCP on the Claude side and the
> deployer on the Codex side translates it by itself (`[mcp_servers]` in `~/.codex/config.toml`; the API key travels
> through the ENVIRONMENT, never to the file). Do not register it twice. Watch out under Codex: the tool names use an
> UNDERSCORE (measured sanitizing — see the names table on the Codex side).
