# The harness constitution

In Spanish: [constitution.md](constitution.md).

This rule is not negotiable. Every story that adds or touches an integration follows it. A proposal that does not follow
it is fixed before it is implemented.

> **The core knows what to do, the team profile says with which tools, and each dev's machine keeps their
> credentials. The core names no tool in particular.**

## The three layers

| Layer | What it keeps | Who changes it | Notices | Time tracking | Code index | Own reviewers |
|---|---|---|---|---|---|---|
| **Core** (the published harness) | What to do and when: «notify the person», «record the run's time», «ask the index before searching», «run the reviewers the team turned on». The controls, the steps and the contract each tool fulfills. | The harness maintainers, through a pull request to the public repo | That a notice is due, when and with what text | That a run has hours, when they start and when they close | That before searching by hand the index is queried, if there is one | How a reviewer pack is loaded and when each reviewer runs |
| **Team profile** (editable from the organization site) | Which tools the team works with: which one, on or off, for which repos | The profile maintainers, from the site's Configuration tab | Through which channel notices go out, or none | In which tool hours are recorded, or none | Whether the team uses a code index, and which one | Which reviewer packs the organization turns on |
| **Dev's machine** | The credentials and what belongs to each person: keys, sessions, personal identifiers | Each dev, on their machine, never in a repo | The channel key and who gets written to | The time-tracking tool's key | Whatever the index needs to run locally | Nothing: reviewers carry no credentials |

How to read it:

- The core does not say «send this by Telegram» or «open an entry in tool X». It says «notify» or «record the time», and
  the profile says with what. If the profile names no tool, the core keeps working and the integration stays off.
- The profile keeps no key. A key in the profile travels to every machine of the team and stays in the repo's history.
- The machine does not decide which tool the team uses. If a dev has the key of a tool the profile did not turn on,
  that integration does not run.

## What does not follow it today

- **Time tracking (already done).** The core names no time-tracking tool: the profile chooses which one (none or
  another integration) and the core only asks «record the time». Each tool's skill and hooks live in its integration.
- **Notices.** The core names Telegram: the notice when a run waits for a person, the night notice about the evidence,
  and the installation. The same change in progress takes them out: the organization chooses one or more channels from
  the site, every notice goes through a single path, and the credentials stay on each dev's machine (or, for the night
  notices, in the server's secrets).
- **The product pipeline scripts.** Thirteen scripts in `scripts/ci` (the forms and plugin smoke tests, the deployment,
  the versioning and the rest listed in `scripts/ci/product-scripts-retire.js`) are run only by an organization's
  product pipelines. Their place is the products pack of the team profile. They leave the core on 15/1/2027. Until then
  the core copy stays whole and warns on every run, and from that day a test stops while one is left.
- **Packs and the products in the examples.** The core still names the path of packs that do not ship with it
  (`packs/<pack>/`) and invented products in its examples. The cleanups keep removing them, and a ceiling per file
  (`scripts/ci/core-pack-names.js`, with its rules in `core-pack-names.json`) stops the commit that adds them to a new
  file or goes over one's ceiling. What goes down only warns, with the new number. Tests, bench cases, connectors, the
  publishing tables and what lives in `packs/` do not count.

## How it applies in a story

1. **When writing it:** if the story adds or touches an integration, it says in which layer each part lives. What the
   core does goes with a generic verb («notify», «record hours», «index»), never with a tool's name.
2. **When reviewing it:** a new tool name in the core's code is a finding.
3. **When configuring:** the tool is chosen from the organization site (Configuration), and each dev loads the
   credential on their machine.
