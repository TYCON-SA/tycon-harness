# The harness in one minute

English · [Castellano](one-minute.es.md)

**What it is.** A development cycle for your coding agent (Claude Code, Codex or Cursor). The agent writes fast; the harness
brings method to it: every change is written down first, tested, and reviewed by other agents. And there are checks
that stop you, not just warn you.

**Your first day, in three steps:**

1. **Install**, in the terminal: `npx @tyconsa/harness@latest`. It shows what changes and asks once. You need Node 22
   or later and your agent already installed (on Windows, PowerShell 7 and Git for Windows).
2. **Open your agent in your repo's folder and ask** "create a story to …" with what you want to do. It builds the
   story by answering three plain questions (what it has to do, how you can tell it works, what it must not touch),
   shows it to you and writes it when you say yes.
3. **Say "implementemos la story"** (the agent recognizes it in Spanish) **and pick the work mode** in the box. The mode
   says which steps it takes: with "Funcionalidad nueva" (new feature), all of them (the plan, the tests, the code, the
   reviewers and the live check). At the end it leaves you the commit message. If the box does not show up, work modes
   are not on there and every step runs.

**What it never does without you:** it never commits or pushes without your permission, and it never picks the mode for
you. You always approve the plan of something delicate; a routine one, whoever the mode says, or always a person if your
organization asks for it.

**The harness's words:**

| Word | What it is |
|---|---|
| **story** | your request in writing, with its criteria and its tests; the agent follows it |
| **reviewer** | an agent that reviews the change before the commit (security, conventions, coverage) |
| **guard** | a check that stops a command and says why and how to go on |
| **run** | one pass through a story, from validation to commit |
| **pull request** | the request that takes the change to the main branch |
| **work mode** | which steps a change takes; you pick it: Funcionalidad nueva (new feature), Mejora (improvement), Cambio chico (small change) or Urgencia (urgent); the last two need no story |

If something doesn't work: `/tycon-harness` in Claude Code says what's missing, without touching anything; from any
terminal, `node ~/.claude/tycon-harness/scripts/setup/harness.js doctor` does the same.

**Several sessions at once?** It is optional: in the session that will organize the others, write "This session is the
coordinadora". From then on you talk to a single tab, and what the others need from you reaches you there. In normal
mode, the permission a background session asks for reaches you as a box, with the whole request: you approve it with a
click or say no. In auto mode permission is rarely asked, and what still is stays in that session's window, with a
notice to the coordinator. In no-permissions mode nothing is asked. With one or two sessions you don't need it. How it
works: [Working with a coordinator](../guides/working-with-a-coordinator.en.md). Everything else is on the
[cover page](../README.md).
