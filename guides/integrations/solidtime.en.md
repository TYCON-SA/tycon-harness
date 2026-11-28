# Solidtime — time tracking with your organization's instance

In Spanish: [solidtime.md](solidtime.md).

An optional integration. If your organization chose Solidtime as its time tool, the harness opens, keeps and closes a
time entry in its instance while you work on a story. No story is held up by this: if something is not configured or
the instance does not answer, it says so in one line and goes on.

## What it does

The harness core knows nothing about any time tool. It emits a neutral work event
(`scripts/lib/work-signal.js`: starts, continues, ends) and the integration the organization chose receives it. The
Solidtime one (`integrations/solidtime/`) translates it to the instance's API:

| Event | What it does in Solidtime |
|---|---|
| a story starts | reads the running entry; if it is for the same story it reuses it, if it is for another one it closes it, and opens a new one with the description `Story <id> — <título>`, the time in UTC and the project named like the repo folder (if there is none, no project: the integration does not create projects) |
| the work continues | notes the last activity on your machine, without calling the instance |
| it ends | closes the entry and returns the seconds recorded |
| 15 minutes without activity | closes the entry with the end at your last activity |

There can only be one open entry per person: the integration always reads the running one before opening another.

## What has to be configured

There are two things, with two different owners:

1. **The organization chooses the tool and sets the instance URL** in the team profile: from the site
   (Configuración → Integraciones → Registro de horas, that is, Settings → Integrations → Time tracking), or in
   `team-profile.json`:

   ```json
   { "integrations": { "timeTracking": "solidtime", "solidtime": { "url": "https://horas.acme.example" } } }
   ```

   The URL has to start with `https://` (to test on your machine, `http://localhost` is fine): the token does not
   travel in the clear.

2. **Each person saves their token** once, on their machine:

   ```bash
   node ~/.tycon/harness/scripts/setup/harness.js config set solidtime.token
   ```

   You paste it in the terminal and it is not shown. It also accepts stdin (`printf '%s' '<token>' | … config set
   solidtime.token`). It never goes as an argument, because it would stay in the shell history. It is saved in
   `~/.tycon/secrets/solidtime.json`, and only your user can read the folder and the file. `config show` says whether
   it is there or missing, never the value. The `TYCON_SOLIDTIME_TOKEN` variable also works and wins over the file.

   The token comes from your profile in the Solidtime instance (a personal access token).

## What stays on your machine

In `~/.tycon/state/time-tracking/solidtime/`:

- `identity.json`: your organization and your member in the instance, so they are not requested every time.
- `sessions/<sesión>.json`: the entry each session opened and its last activity.
- `errors.jsonl`: each call that failed, with the action and the code. Never the token, the URL or the response.

## When something fails

| Notice | What happens | What to do |
|---|---|---|
| `falta la URL de la instancia` (the instance URL is missing) | the organization did not set it | ask for it on the site, Configuración → Integraciones |
| `falta tu token` (your token is missing) | it is not saved on your machine | `harness.js config set solidtime.token` |
| `HTTP 401` | the token expired or is not from that instance | create another one and save it again |
| `HTTP 422` | the instance rejected the request | look at `errors.jsonl` and the instance version |
| `sin conexión` / `tiempo agotado, 10 s` (no connection / timed out, 10 s) | the instance does not answer | the story goes on; next time it tries again |
| `integración de horas desconocida` (unknown time integration) | `timeTracking` says something that is not `none` or an installed integration | fix the value in the profile |
