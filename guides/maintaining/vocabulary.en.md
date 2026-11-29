# A single vocabulary

In Spanish: [vocabulary.md](vocabulary.md). This list is about the Spanish guides: the words it governs are Spanish
words, so they stay as they are, with their meaning next to them.

The Spanish guides say each thing with a single word. This is the list, and a control looks after it: a commit that
adds a word from the «No se escribe» (not written) column in a guide's prose is not created.

## The words

| Concept | Se escribe (written) | No se escribe (not written) |
|---|---|---|
| The written request, with criteria and tests | historia | `story`, `stories` |
| The agent that reviews the change | revisor | `advisor`, `advisors` |
| One pass of a story's walkthrough | ejecución | `corrida`, `corridas` |
| The product | arnés | `harness` |
| The CI control that stops a merge | portón | `gate`, `gates` |
| What git keeps of a repo | historial | `historia de git`, `historia del repo`, `historia de la rama` |

«historia» is only the written request. What git keeps is called «historial» (history). That is why the control counts that row with its
several-word phrases, never with «historia» on its own.

## What does not change

What the machine reads stays as it is:

- the names of commands and skills (`tycon-pipeline`, `tycon-create-story`);
- file paths (`guides/advisor-rules-catalog.md`), rule ids (`ADVISORS-GATE`) and
  configuration keys;
- the package (`@tyconsa/harness`) and the repo (`tycon-harness`);
- code between backticks, code blocks and the address of links.

Two phrases do not change either; they go as an exception in the rules, each with its reason:

- the phrase that starts the walkthrough, `implementemos la story` (let's implement the story), which the skill recognizes as is;
- the pair the front page presents on purpose, `una historia (story)`.

## What the control does not look at

- **pipeline.** It has two meanings: a story's walkthrough and the CI pipeline. A per-word control cannot tell them
  apart, so it stays as it is.
- **freno and control** (brake and control). They are not synonyms. A control looks; a brake is a control that stops. Both are used.
- **puerta** (door). Sometimes it names the CI gate, and sometimes the production brake or a turn of phrase like «abrir la puerta a» (open the door to).
  The control does not count it. In new prose, for the CI gate write «portón».
- **English.** Only the Spanish prose is measured. A `.en.md`, the `README.md` and an `X.md` that has its
  `X.es.md` next to it are the English of the pair. The `SKILL.md` files are not measured either: they are instructions for the agent.

## How the control works

The control is `scripts/ci/vocabulary.js`, with its rules in `scripts/ci/vocabulary.json`. It runs on every commit and looks at
the prose of `guides/`, `getting-started/`, `README.es.md`, `INDEX.md` and `INSTALL.md`.

The control informs and does not stop: neither the commit nor the pull request is left out because of a word. A synonym in a guide does not
break anything.

Each file has a ceiling: how many words to change it can still have. A new file is born with ceiling 0. If a
file goes over its ceiling, the control says the file, the line, the word and the one that goes in its place. If it stays below,
it warns the number that goes in the rules, so it is lowered in the same pull request.

To see how much is left in each file:

```bash
node scripts/ci/vocabulary.js --measure
```

If a word on the list changes, this table and `scripts/ci/vocabulary.json` change together: a test compares the
two. The table it compares is the one in the Spanish guide.
