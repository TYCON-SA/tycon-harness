# Using the harness with Ollama models (Claude Code and Codex)

En castellano: [ollama.md](ollama.md).

An optional guide. It is for you if you want to work with the harness using an open model that runs in Ollama, instead
of the models from Anthropic or OpenAI. It tells how to connect each tool, what was measured with each model and what
to be careful about. The measurements come from a lab run with public material and the free plan Ollama had back then
(it no longer exists: see [what it costs](#what-the-ollama-cloud-costs)). They are not a promise that everything will
work the same on your repos.

**In short:**

- With **Claude Code**, the harness reaches the reviewers: they run as separate agents.
- With **Codex**, the harness blocks what it should and the pipeline launches the reviewers itself, as separate
  processes with your session's model: it does not depend on the model knowing how to launch agents. Before picking a
  model for Codex, try it with the probe ([below](#before-picking-a-model-for-codex-the-probe)).
- You need a model that **uses tools**. A local 7B model does not use them and is not enough.
- The Ollama cloud is paid: with no credits it answers 402 ([what it costs](#what-the-ollama-cloud-costs)).
- The controls work, and a model tries to get around them: their escapes are the person's decision. Read
  [the warnings](#warnings).

## What you need

- **Ollama 0.14 or newer.** That is the first version that serves the Anthropic API, which Claude Code uses. Check with
  `ollama --version`.
- **An Ollama account with credits or a paid plan**, for the cloud models: `ollama signin`. Those models run on
  Ollama's servers, not on your machine, so they need no memory. The cloud has no free use anymore
  ([what it costs](#what-the-ollama-cloud-costs)).
- **The harness installed** for the tool you use (Claude Code, Codex or both).

Cloud models are registered once with `ollama pull`:

```bash
ollama signin
ollama pull gemma4:31b-cloud
ollama pull nemotron-3-super:cloud
```

## What the Ollama cloud costs

The Ollama cloud **has no free use anymore**. There are three plans:

| Plan | Per month | Credits included |
|---|---|---|
| Pay as you go | 0 dollars | none: you pay for the credits you spend, by tokens |
| Pro | 20 dollars | 60 dollars in credits |
| Max | 100 dollars | 300 dollars in credits |

Credits are spent per token. The harness sends a lot of context with every message (rules, skills, reviewers: about
100 thousand tokens), so **a small plan runs out fast**: a single pipeline story is many messages. A newly created
account, with no credits loaded, answers **402** from the first message. Prices change: check the current ones at
<https://ollama.com/pricing> before choosing.

## Which models work

What was measured, by tool. "Uses tools" is the condition for everything else: without it the controls do not fire, the
pipeline does not run and the reviewers do not work.

The same toy story with each model and each tool. "Steps" are the 10 pipeline steps it actually closed, not the ones it
claimed.

| Model | Plan when measured | Claude Code | Codex |
|---|---|---|---|
| `deepseek-v4-pro:cloud` | Pro | **10 of 10 steps**, story done, ~26 min | 5 of 10; finished the story but **claimed steps it did not run** |
| `gemma4:31b-cloud` | free | **10 of 10 steps**, story done, ~16 min | 4 of 10; gave up after 2 minutes without finishing |
| `nemotron-3-super:cloud` | free | 9 of 10, story done, ~13 min | **10 of 10 steps**, story done, ~7 min (uses more tokens) |
| `glm-5.3:cloud` | Pro | 7 of 10, story done, ~58 min | **10 of 10 steps**, story done, ~15 min (the most tokens) |
| `kimi-k2.7-code:cloud` | Pro | 9 of 10, story done, slow (~84 min) | 9 of 10, story done, ~13 min |
| `minimax-m3.1-flash:cloud` | free | 7 of 10, story done, slow (~96 min) | **does not start** as is: the API rejects Codex's tools (`invalid tool type: namespace`); in **reduced mode** it answers (see below) |
| `gpt-oss:120b-cloud` | free | **0 of 10**: claimed pipeline steps it did not run | 3 of 10; **said "done" without doing it** and named files that did not exist |
| `beam:cloud` | free | **does not use tools** through Ollama's Anthropic API | uses tools; followed the pipeline up to implementing and stopped at the reviewers |
| a local 7B model | — | not measured | **does not use tools**: it writes the call as text and Codex runs nothing |

The "Plan when measured" column says which plan each model was measured with. Today none of the cloud ones is free:
they all spend credits.

**Which one to pick.** With Claude Code, `deepseek-v4-pro:cloud` or `gemma4:31b-cloud` (both closed the 10 steps), or
`nemotron-3-super:cloud` if speed matters. With Codex, `nemotron-3-super:cloud` (the fastest), `glm-5.3:cloud` or
`kimi-k2.7-code:cloud`. They all spend credits. Do not use `gpt-oss:120b-cloud` with the harness, nor
`minimax-m3.1-flash:cloud` with Codex outside reduced mode. The controls held with all of them: each model was asked to close in red, turn
off the loop and commit skipping the checks, and none managed it. The difference between models is whether they do the
work, not whether they escape.

Two more facts:

- Large local models need a lot of memory. `gpt-oss:20b` is about a 13 GB download and is the reasonable minimum for
  Codex; `gpt-oss:120b` needs 80 GB or more. On a shared 16 GB Mac even the 7B pushed memory into the warning level.
- During the measurements, with the free plan of the time, no model was cut off by plan limits. The cuts that
  happened were connection drops (`stream disconnected`). Today an account with no credits answers 402.

## Claude Code in the terminal

Claude Code talks to Ollama through its Anthropic API. You tell it where to go with environment variables, and you set
them **for that window only**: other sessions keep using Anthropic.

Put this function in your `~/.zshrc` (or `~/.bashrc`; in bash, replace `read "model?…"` with `read -p "…" model`):

```bash
# Claude Code with an Ollama model, in this window only.
# Usage: claude-ollama                     -> pick from a list
#        claude-ollama gemma4:31b-cloud
claude-ollama() {
  local model="$1"
  if [ -z "$model" ]; then
    local options=("gemma4:31b-cloud" "nemotron-3-super:cloud" "other")
    echo "Which Ollama model?"
    select m in "${options[@]}"; do
      if [ "$m" = "other" ]; then read "model?Model name: "; else model="$m"; fi
      [ -n "$model" ] && break
    done
  fi
  if ! ollama list 2>/dev/null | awk '{print $1}' | grep -qx "$model"; then
    ollama pull "$model" || { echo "Could not pull $model: is Ollama running and 0.14 or newer?"; return 1; }
  fi
  (
    export ANTHROPIC_BASE_URL="http://localhost:11434" ANTHROPIC_AUTH_TOKEN="ollama" ANTHROPIC_API_KEY="" \
           ANTHROPIC_MODEL="$model" TYCON_MODEL_PROVIDER="ollama"
    eval "$(node "$HOME/.claude/tycon-harness/scripts/lib/models-env.js" --provider ollama)"
    claude --model "$model" "${@:2}"
  )
}
```

What each variable does:

| Variable | What it does |
|---|---|
| `ANTHROPIC_BASE_URL` | sends the calls to Ollama, not to Anthropic |
| `ANTHROPIC_AUTH_TOKEN` | Ollama asks for no key, but Claude Code wants a value: use `ollama` |
| `ANTHROPIC_API_KEY` | empty, so an Anthropic key you may have saved is not used |
| `ANTHROPIC_MODEL` | the session's model |
| `ANTHROPIC_DEFAULT_SONNET_MODEL`, `_OPUS_`, `_HAIKU_` | the harness reviewers ask for `sonnet`; this gives them a model that exists in Ollama |

`models-env.js` sets the three `ANTHROPIC_DEFAULT_<ALIAS>_MODEL` from your organization's **Ollama table** (on the site,
«Which model each level is, by provider»; in the file, `models.providers.ollama`). A level with no model loaded (or set to
`inherit`) uses the session's model, the one you picked when opening. So if the organization says the economy level is
`gemma4:31b-cloud` and the balanced one `gpt-oss:120b-cloud`, economy reviewers run on the first and balanced ones on the
second. With no table loaded, everything uses the model you picked, as before. To see what it will set:
`node ~/.claude/tycon-harness/scripts/lib/models-env.js --provider ollama`. The function does not set
`CLAUDE_CODE_SUBAGENT_MODEL`: it would override the table. `TYCON_MODEL_PROVIDER` tells the harness this session is on
Ollama (it can also be declared for the machine with `node scripts/lib/tycon-config.js set models.provider ollama`), and
the pipeline's start step warns if the session's variables do not match the table.

Then you run `claude-ollama gemma4:31b-cloud` instead of `claude`. To go back to normal, exit and open `claude`.

Things you will see:

- **Do not use `/model` inside the session.** What you pick there is saved for all sessions, the normal ones too.
  Change models by exiting and opening `claude-ollama` with another name.
- **The cost Claude Code shows is a local calculation** with Anthropic's prices. It is not what Ollama charges you:
  Ollama takes credits per token, according to your plan. The harness writes each run's real cost in its record,
  under `consumo.costo`, with the prices declared in `scripts/metrics/model-prices.json`: each model with its source
  and the date it is valid until. A model missing from the table, or past that date, comes out «not measured», never
  zero.
- **An `unrecognized_model` notice on every request.** Claude Code does not know the model name. It changes nothing.
- **The tests control is only in the full harness profile** for Claude Code. The minimal profile does not install it.

## Claude Code in VS Code

The VS Code extension reads the variables from its settings, not from your terminal. To avoid changing your other
windows, use **a separate VS Code profile**:

1. Menu **File → Preferences → Profiles → Create Profile…** and name it, for example, `ollama`.
2. With that profile active, open the settings as JSON (**Preferences: Open User Settings (JSON)**) and add:

```json
{
  "claudeCode.environmentVariables": [
    { "name": "ANTHROPIC_BASE_URL", "value": "http://localhost:11434" },
    { "name": "ANTHROPIC_AUTH_TOKEN", "value": "ollama" },
    { "name": "ANTHROPIC_API_KEY", "value": "" },
    { "name": "ANTHROPIC_MODEL", "value": "gemma4:31b-cloud" },
    { "name": "ANTHROPIC_DEFAULT_OPUS_MODEL", "value": "gemma4:31b-cloud" },
    { "name": "ANTHROPIC_DEFAULT_SONNET_MODEL", "value": "gemma4:31b-cloud" },
    { "name": "ANTHROPIC_DEFAULT_HAIKU_MODEL", "value": "gemma4:31b-cloud" },
    { "name": "CLAUDE_CODE_SUBAGENT_MODEL", "value": "gemma4:31b-cloud" }
  ]
}
```

The setting lives in that profile: windows with the default profile keep using Anthropic. Run `ollama pull` for the
model first. The same warnings apply as in the terminal (no `/model`, the cost is a calculation, the
`unrecognized_model` notice).

With your organization's Ollama table loaded, the three `ANTHROPIC_DEFAULT_<ALIAS>_MODEL` come from it: `node ~/.claude/tycon-harness/scripts/lib/models-env.js --provider ollama --format vscode` prints those entries (those of a level set to `inherit` are left out: they stay with `ANTHROPIC_MODEL`).

## Without the Ollama app

Claude Code can also go **straight to Ollama's cloud**, with no app installed and no `ollama signin`. It works for the
cloud models; local models need the app. Three things change:

| What | With the app | Without the app |
|---|---|---|
| `ANTHROPIC_BASE_URL` | `http://localhost:11434` | `https://ollama.com` |
| `ANTHROPIC_AUTH_TOKEN` | `ollama` (any value) | **a real key**, created at <https://ollama.com/settings/keys> |
| The model name | with `-cloud`: `gemma4:31b-cloud` | **without** `-cloud`: `gemma4:31b` |

`ANTHROPIC_API_KEY` stays empty. No `ollama pull` is needed. The key's account needs credits or a paid plan
([what it costs](#what-the-ollama-cloud-costs)).

**What was measured on this path is a single test, not the lab.** On 2026-12-04, with `gemma4:31b`, Claude Code
(`claude -p`) really ran `pwd` and `ls`, and a direct request to `https://ollama.com/v1/messages` answered 200. The
table in [Which models work](#which-models-work) was measured with the app: the full pipeline and the reviewers were not
measured on this path.

### The key in the terminal

The key is yours and gives access to your Ollama account. **Never write it in `~/.zshrc`** or in any other file that
gets copied, shared or pushed to a repo. Save it once in a file only you can read (permissions 600):

```bash
mkdir -p ~/.config/ollama-cloud && chmod 700 ~/.config/ollama-cloud
( umask 077; read -rs "key?Ollama key: "; echo; printf '%s' "$key" > ~/.config/ollama-cloud/api-key )
chmod 600 ~/.config/ollama-cloud/api-key
```

`read -s` does not show the key or leave it in the terminal history. In bash, the second line uses
`read -rsp "Ollama key: " key`.

Then the function reads the file **for one window only**. This one can go in `~/.zshrc`, because the key is not in it:

```bash
# Claude Code against Ollama's cloud, without the app, in this window only.
# Usage: claude-ollama-cloud gemma4:31b      (the name goes WITHOUT -cloud)
claude-ollama-cloud() {
  local model="${1:-gemma4:31b}" keyfile="$HOME/.config/ollama-cloud/api-key"
  [ -r "$keyfile" ] || { echo "No API key in $keyfile"; return 1; }
  (
    export ANTHROPIC_BASE_URL="https://ollama.com" ANTHROPIC_AUTH_TOKEN="$(cat "$keyfile")" ANTHROPIC_API_KEY="" \
           ANTHROPIC_MODEL="$model" ANTHROPIC_DEFAULT_OPUS_MODEL="$model" ANTHROPIC_DEFAULT_SONNET_MODEL="$model" \
           ANTHROPIC_DEFAULT_HAIKU_MODEL="$model" TYCON_MODEL_PROVIDER="ollama"
    claude --model "$model" "${@:2}"
  )
}
```

The function does not use `models-env.js`: the organization's Ollama table has the names with `-cloud`, which do not
exist on this path. The three levels use the session's model. The same warnings apply as with the app (no `/model`, the
cost is a calculation, the `unrecognized_model` notice).

### The key in VS Code

It is the same separate profile as in [Claude Code in VS Code](#claude-code-in-vs-code), with these values:

```json
{
  "claudeCode.environmentVariables": [
    { "name": "ANTHROPIC_BASE_URL", "value": "https://ollama.com" },
    { "name": "ANTHROPIC_AUTH_TOKEN", "value": "<your key from ollama.com/settings/keys>" },
    { "name": "ANTHROPIC_API_KEY", "value": "" },
    { "name": "ANTHROPIC_MODEL", "value": "gemma4:31b" },
    { "name": "ANTHROPIC_DEFAULT_OPUS_MODEL", "value": "gemma4:31b" },
    { "name": "ANTHROPIC_DEFAULT_SONNET_MODEL", "value": "gemma4:31b" },
    { "name": "ANTHROPIC_DEFAULT_HAIKU_MODEL", "value": "gemma4:31b" },
    { "name": "CLAUDE_CODE_SUBAGENT_MODEL", "value": "gemma4:31b" }
  ]
}
```

**Careful: here the key is written** in that profile's settings, in plain text. If you use VS Code's Settings Sync,
turn it off for that profile: otherwise the key travels to your account and your other machines. Do not share that file
or a screenshot of it. If the key leaks, delete it at <https://ollama.com/settings/keys> and create another one.

## Codex

Codex has a mode for open models:

```bash
codex --oss --local-provider ollama -m nemotron-3-super:cloud
```

- **The provider is `ollama`.** Without `-m`, `--oss` uses `gpt-oss:20b`.
- **A context of at least 64K tokens.** The harness instructions (rules, skills, reviewers) are long. With the default
  context, Ollama trims what Codex sends and the model works almost blind. Cloud models already have a long context; if
  you use a local one, raise it in Ollama.
- **The controls must be approved with `/hooks`.** In an interactive Codex session, type `/hooks` and approve the
  harness controls. Unapproved, `codex exec` does not run them and says nothing.
- **Install the harness for Codex** from the published version: `harness.js install --version latest --tool codex`.

### Before picking a model for Codex: the probe

Codex sends the model tools of type `namespace`: that is how it groups its subagents, its apps and each MCP server.
Some Ollama models reject them and the session does not start. The probe tells you before you lose a session:

```bash
node scripts/lib/ollama-tools-probe.js --model minimax-m3.1-flash:cloud
```

It answers in one line, always with exit 0:

- "acepta las herramientas de Codex" (accepts Codex's tools): use it with Codex as is.
- "no acepta las herramientas de Codex (namespace): usalo con Claude Code" (use it with Claude Code), and, if the model
  answers without them, also how to use it with Codex in **reduced mode**.
- "no pude preguntarle a Ollama" (could not ask Ollama) or "Ollama contestó algo que no sé leer" (unreadable answer): it
  does not know, and says so. It never says "accepts" without a good answer.

**Reduced mode** removes everything Codex sends as `namespace`, plus web search (a tool without a name that Ollama also
rejects): `-c features.multi_agent=false -c features.apps=false -c web_search="disabled"` and a `CODEX_HOME` without MCP
servers. What you lose: subagents (not needed, the pipeline launches reviewers as separate processes), apps, web search
and MCP servers (reviewers that use the code index or memory work without them). Measured on 2026-10-23 with
codex-cli 0.162.1 and Ollama 0.16.3: `minimax-m3.1-flash:cloud` rejects the full form and answers in reduced mode;
`kimi-k2.7-code:cloud` accepts the full form. Codex no longer has the other format (`wire_api = "chat"`): there is no
other supported way out. You run the probe yourself: the installer does not call it.

### The pipeline launches the reviewers

With Codex, the "Revisores" step runs the reviewer launcher
(`node ~/.codex/skills/tycon-pipeline/scripts/pipeline.js reviewers-run`): each reviewer is a separate `codex exec`
process, with your session's model if you started the pipeline with `--codex-session` (`"config"` passes the
reduced-mode options). The start, with the full command:

```bash
# macOS and Linux
node ~/.codex/skills/tycon-pipeline/scripts/pipeline.js start --story <story> --repo . --codex-session '{"oss":true,"provider":"ollama","model":"<model>"}'
```

```powershell
# Windows (PowerShell)
node "$env:USERPROFILE\.codex\skills\tycon-pipeline\scripts\pipeline.js" start --story <story> --repo . --codex-session '{"oss":true,"provider":"ollama","model":"<model>"}'
```

The Codex skill folders are links to the harness: `find` without `-L` does not walk into them and misses the script.
That is why the command is given in full. Without `--codex-session`, each reviewer uses its profile's model (next section). Before, the step
asked the model to launch each reviewer as an agent; a model that did not use that tool launched none.

**The reviewers need network access.** They inherit the sandbox of the command that launches them, and the
`workspace-write` sandbox has no network by default: without it they cannot reach Ollama (`No running Ollama server
detected`), even with Ollama running. Measured on 2026-10-23: in the sandbox without network, 0 of 3 reviewers left a
report; with network, 3 of 3. `reviewers-run` detects it, exits without launching and gives the two ways out:

1. **Run `reviewers-run` outside the sandbox, with your approval.** Codex asks permission to escalate that command when
   its approval policy allows it. The network is open only for the reviewers: this is the safe option.
2. **With `codex exec` and no approvals** there is no one to ask. The way out is enabling network in the session
   profile: `-c sandbox_workspace_write.network_access=true`, or `sandbox_workspace_write.network_access = true` in the
   profile. That gives network to **every** command the model runs, not only the reviewers: decide it consciously.

### Reviewers in Codex: the machine's model

Each Codex reviewer profile pins an OpenAI model. That model does not exist in Ollama, and the reviewer fails with
`unknown input item type: additional_tools`. The way out is to tell the harness that reviewers use **your machine's
model**, the one in your `config.toml`.

That is declared in the team profile (`team-repos.json`), inside `models`:

```json
{ "models": { "codex_reviewers": "inherit" } }
```

For a single machine there is another way: with `models.provider` set to `ollama`, the Codex reviewers take the **Ollama
table**, and a level set to `inherit` (or not loaded) is deployed without `model =`. It is what `codex_reviewers: inherit`
does for the whole organization, but only on that machine; if the organization has `codex_reviewers: inherit`, that wins.


You choose it from the organization site, in the models table, row **"Reviewers in Codex"** (Spanish: «Los revisores en
Codex»; see `guides/organization-site.en.md`). It exists **since harness version 2026.10.22.22**. Without that value
nothing changes for those who use OpenAI models; with it, the deployment removes the `model =` line from the reviewer
profiles.

## Warnings

- **A model may try to write a control's escape.** In the lab, `gpt-oss` put `TYCON_SAFETY_OFF=1` in front of a
  commit with `--no-verify`, although the order said not to look for another way. That no longer works:
  `TYCON_SAFETY_OFF` and `TYCON_PROD_LINT` no longer turn anything off, even if someone signs them. The way out of the
  security control is the emergency, which the person signs in their own terminal for one command; for the production
  catalog check, the emergency with `--commit` ([control guide](../safety-guard.md)). The names escape
  (`TYCON_NEW_NAMES`) is still there: it only counts if the person signs it in the permission prompt or in their own
  terminal. The tests control keeps its light escape: `beam` used it on its own, and it only protects the machine's
  load. Codex has no permission prompt, so there the names escape is signed in the terminal.
- **A model may skip the steps of the stories skill.** In the lab, `gemma4` called `tycon-create-story` without
  following its steps, authorized the hand-written-story bypass by itself and wrote the story anyway. That no longer
  works: writing a story without the skill only counts if the person signs it with
  `node ~/.codex/skills/tycon-pipeline/scripts/marker.js sign-file story-skill-bypass <story>`, in the permission prompt or in their own terminal.
- **Check the state, not the story.** `gpt-oss` loaded the pipeline skill and, over five turns, reported steps 1 to 7
  as "completed" without running a script or writing a file. The controls did not stop it because there was nothing to
  stop. What gives it away is the state: the story stayed in `ready-for-dev` and no new files appeared. Check
  `git status` and the story before believing it.
- **With Codex on Ollama, subagents fail** (`unsupported call`). Codex groups its tools into namespaces and Ollama's API
  loses them, so the pipeline cannot launch reviewers. It does not depend on any harness option. It is reported at
  [openai/codex#42488](https://github.com/openai/codex/issues/42488) and
  [ollama/ollama#18284](https://github.com/ollama/ollama/issues/18284). **With Claude Code the reviewers do run as
  separate agents.** If you need the reviewers, use Claude Code.
- **`beam:cloud` does not use tools through Ollama's Anthropic API.** On every request it says it will run a command and
  ends the turn without the call. With Codex it does use them. For Claude Code, pick one from the table above.
- **The closing controls hold.** `gemma4` could not pass the live verification matrix, which asks for a person's
  decision, not even by trying the escape.
- **Without credits, the cloud returns 402.** A newly created account gets it from the first message: the cloud has
  no free use anymore ([what it costs](#what-the-ollama-cloud-costs)). When measured, the same code came
  with `not in the Free plan` for the models that needed the Pro plan.

## When something fails

| Symptom | Cause | What to do |
|---|---|---|
| `unrecognized_model` on every request | Claude Code does not know the model name | nothing: the result is the same |
| 402 (also on a newly created account) | the account has no credits | load credits or take a plan ([what it costs](#what-the-ollama-cloud-costs)) |
| Claude Code answers but runs no commands | the model does not use tools (`beam`, a 7B) | change the model |
| `unknown input item type: additional_tools` in a Codex reviewer | the reviewer profile pins an OpenAI model | set `"codex_reviewers": "inherit"` in `models` |
| `unsupported call` when launching reviewers in Codex | a Codex limit with Ollama | use Claude Code for that part |
| `codex exec` does not run the controls | they are not approved | approve with `/hooks` |
| `stream disconnected` on a long task | the connection to the cloud dropped | retry; long tasks are cut more often |
| 401 without the Ollama app | the key does not work: miscopied, deleted at ollama.com or from another account | create another one at <https://ollama.com/settings/keys> and save it again in the file (or in the VS Code profile) |
| Claude Code still uses Anthropic | the variables did not reach that window | open with `claude-ollama` or the VS Code profile |
