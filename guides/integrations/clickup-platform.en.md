# ClickUp for the team's cards

In Spanish: [clickup-platform.md](clickup-platform.md).

This guide is for a team that keeps its cards in ClickUp and its code on another platform (GitHub, GitLab or Azure
DevOps). It is the ClickUp case of what the harness steps call, in neutral terms, a story's "work item". Change
requests, CI, the queue and deployments stay on the code platform. How a connector is built:
`guides/integrations/platform-connectors.en.md`.

The connector lives in `integrations/clickup/`. It talks to the ClickUp API v2 over HTTPS, with each person's token.

---

## What each thing is in ClickUp

| In the harness steps | In ClickUp |
|---|---|
| the story's work item | a task, in the list of its type |
| its type (story, bug, epic) | the list it is created in: `lists.story`, `lists.bug` or `lists.epic` |
| its state | the task's status; closed is a status of type "done" or "closed" |
| the estimate | the task's time estimate (its native field), in hours |
| the hours worked | a time entry on the task |
| the story's epic | a link between the task and the epic's task (not a subtask nor a dependency) |
| assigned work | the workspace's open tasks assigned to the token's person, typed by their list |

What the harness does not pass to a task (the priority, a custom field, an estimate in points without its hours) is not
dropped silently: the step gets it back as "not supported", with its name.

## How it is configured

**The organization**, in the team profile (`team-profile.json`): work items go to ClickUp and the rest stays on the
code platform.

```json
{ "integrations": { "platform": { "default": "github", "workItems": "clickup" } } }
```

**The stories repo**, in `.tycon/work-items.yaml`: the workspace and the three lists. The ids come from ClickUp's
addresses (the number after `/v/li/` in a list, and the first one of the address for the workspace).

```yaml
org: "1234567"            # the workspace id
state_active: "in progress"   # the status when implementation starts (it must exist in the list)
state_closed: "Closed"        # optional: without it, closing logs hours and the comment and does not move the card
lists:
  story: "900100000001"
  bug: "900100000002"
  epic: "900100000003"
epic_links:               # optional: the story's epic number → the epic's task
  "4": "86b2x7k1q"
```

**Each person**, on their machine: their personal ClickUp token (Settings → Apps → API Token). It never goes to the
team profile.

```bash
node ~/.tycon/harness/scripts/setup/harness.js config set clickup.token
```

It is pasted in the terminal, without echo. The `TYCON_CLICKUP_TOKEN` variable also works. Without a token, every
operation answers "no credential" with that command, without calling ClickUp.

## What the harness does with the card

- **When the story is created**: it creates the task in the list of its type, with the description and the criteria,
  the tags and the time estimate. A description and criteria that arrive in HTML are turned into markdown, because
  ClickUp does not render HTML; text already in markdown arrives unchanged, unless it carries one of the converted tags
  (a `<br>` in a table, a `<p>` in a code block): then all of it is converted. If the story has an epic, it links it to the
  epic's task; if the epic does not exist or the link fails, the task is still created and the warning says so
  (retrying would duplicate it). An epic number that `epic_links` does not translate is not looked up in ClickUp: the
  task stays unlinked and the warning says to add it to `epic_links` in `.tycon/work-items.yaml`.
- **When implementation starts**: it moves it to `state_active`. A status the list does not have is rejected, naming
  the ones it does have, without touching the task. A closed task is not reopened unless a person asks for it.
- **When closing**: first it logs the hours as a time entry, then it posts the comment and, if the configuration has
  `state_closed`, it moves the task to that status. If the comment or the status change fails, what was already done is
  told in a warning; if the hours fail, nothing else is done.
- **Searching by tag and assigned work**: they read every page of the workspace (the search also includes closed tasks
  and subtasks). A page that fails is "not measured", never a half list.
- **Reading the card**: it brings its title, its text in markdown, its link and the accounts of whoever has it, besides
  the state. A person wrote the text: the harness keeps it as data and does not show it unless asked.

## If the team also uses another tool

The team's tool is one: that is where cards are created, moved and closed. If part of the work lives in a ClickUp
workspace and the team's tool is another, the organization adds it in the profile, and each dev's machine reads what is
assigned in both:

```json
{ "assigned": { "also": [{ "platform": "clickup", "org": "1234567" }] } }
```

`org` is the workspace number, the same one in `.tycon/work-items.yaml`. Two workspaces are two entries, and the cards of
both end up in a single list. The machine reads them with the person's token, and creates or changes nothing there. How
it looks on the site: `guides/organization-site.en.md`, "What is assigned to you, live".

## The team's pending items

Debts and guide proposals go to the site board, unless the team profile picks ClickUp for them:
`integrations.platform.pending: "clickup"` and the list in `integrations.platform.pending_place: { "list": "<list id>"
}`. Each pending item is a task in that list with the tag `pendiente/<kind>` and its key at the start of the name
(`DEF-12 · …`). Creating with a key that is already open returns that task, without another one. Closing comments the
reason and moves it to its list's closed status, and it only closes tasks with that tag that are in that list: its own
and those of another list added to it, which move to the closed status of their home list. If the task ends up without
the tag when created (an account that cannot set it), the creation says so: without it, it is not found as pending. It uses the same
token as the cards. A list that was not read whole is «not measured». Only the pending-items door writes and reads them
(`docs/pendientes-la-puerta.md`).

## What it does not do

- It does not read, create or move sprints: cards are born in the fixed lists and the team moves them to the sprint.
- It does not move the card to staging, to production nor to done: the team does that.
- It does not assign the task to the person: ClickUp assigns by the person's id, which the harness does not know. The
  warning says so.
- The nightly projects snapshot shows the story without a work item: that snapshot keeps numeric ids only.

## The token and the network

The token only travels to `https://api.clickup.com` or to this machine. `TYCON_CLICKUP_API_URL` changes the API
path, or points it to `127.0.0.1`, `localhost` or `[::1]` (the tests' fake server); the token is not sent to any other
server. A redirect is not followed. Each operation has a time limit (`TYCON_CLICKUP_DEADLINE_MS`, 2 minutes by
default): when reached, the answer is "not measured".

Two ClickUp answers worth knowing how to read:

- For a task that never existed, ClickUp answers 401 "Team not authorized", not 404 (a deleted one does get 404). On a
  task route, the connector reports it as "not found", not as a rejected token.
- If a request that writes (creating the card, changing its status) goes out but does not finish well (the time limit
  runs out, the connection drops, the answer is cut or a 200 arrives without JSON), ClickUp may have done it anyway.
  The answer starts with "a medias" ("half done") and says it is unknown whether it happened: before retrying, look the
  card up by its tag, so as not to duplicate it. If the connection never opened, it is "network" and the request did
  not go out.

## How it is tested

The connector's tests talk to a fake ClickUp (`scripts/tests/lib/fake-clickup.js`), never to the real one:
`node --test scripts/tests/platform-clickup.test.js`. The routes and fields come from the public API v2 documentation.
Before using it in a team, a manual check with a real token and a test list:

```bash
node ~/.tycon/harness/scripts/lib/platform/platform.js work-item create --args '{"repoDir": "<stories repo>", "title": "connector check", "tags": ["harness-check"]}'
node ~/.tycon/harness/scripts/lib/platform/platform.js work-item find --args '{"repoDir": "<stories repo>", "tag": "harness-check"}'
```
