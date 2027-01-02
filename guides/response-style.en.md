# Response style — executive first (the why behind the block)

In Spanish: [response-style.md](response-style.md).

> **Golden rule** (the one that is obeyed without reading this — it is always loaded in `~/.claude/CLAUDE.md`, block
> `TYCON_BLOCK:response-style`, source `claude-md-blocks/response-style.md`): the conclusion first, in plain language
> (*castellano llano*), with the detail saved in a file and OFFERED instead of dumped — and the same for what a subagent
> returns. This guide is the **why**: what each part of the rule closes, how it is measured, and what the block says on
> purpose even if it looks redundant. It is read when the rule, the meter or an agent's report format has to be touched
> — not in every session. Inside the block all of this weighed 17,034 bytes, 36% of the CLAUDE.md loaded in every
> session; with the why here, the block weighs 6,270.

## 1. The problem

Answers came out too verbose and technical. Detail is not excessive for existing — it is excessive for being ON TOP,
burying the conclusion. The rule is not "write less": it is **"put the conclusion first and the detail on request"**.
And the reader is an **executive**: they do not want the how, they want what happened, what is missing and what they
decide. A technically flawless message the reader cannot use to decide is a failed message — it is not a format
preference, it is the requirement.

## 2. What each part of the rule closes

Each part exists because without it the rule is followed to the letter and fails anyway. They are listed so that nobody
"discovers" again the gap each one closes:

| Part | What fails without it | What it says |
|---|---|---|
| Conclusion first | A rule that only covers the messages that ASK for a decision leaves out the close of a run, which comes out as a technical dump | "Conclusion first, detail on request", in every message and in the pipeline's close |
| Plain language | "Conclusion first" does not say WITH WHICH WORDS nor IN HOW MANY LINES: you can write a perfectly ordered wall that still cannot be understood | Nothing untranslated, a ~10-line cap, no `##` for a one-off question, one decision at a time, options described by what happens |
| Progress notices | Read as if it applied only INSIDE a message and not BETWEEN messages: with 16 subagents one notice comes out per subagent; none long, all together a wall | Each notice is an answer; they are grouped by batch; the detail is offered |
| The detail has a destination | Saying WHAT NOT TO DO is not enough: when a task produces material, the chat is the only place it can go, so it goes there | The detail has a MANDATORY destination (a file BEFORE the answer) + the `turn-meter.js` meter |
| A subagent's report | "My answers" is read as only the main agent's; the dump piles up in the subagents' reports (40 lines with rule IDs, without one line saying what happened) | A subagent's report is also an answer: 1-3 bullets + action + detail apart; the orchestrator's duties |
| No alternative | "Detail below under `### Detalle`, **or** offered directly": that "or" is the leak; the letter is followed and 30 lines get pasted anyway | The detail goes to a file and the report returns the path. And look at `tools:` before asking for the file |
| Who reads | With the rule written and the meter on, it is broken anyway. The pattern is not forgetting: it is ABANDONING it as soon as there is interesting technical material to tell | "Who reads this: an executive" + the mother rule (§3) |

## 3. The mother rule (it governs everything else)

**Every communication from the model to a person —on any channel— is written so that person UNDERSTANDS and can
DECIDE, not to show the work done.**

1. **Conclusion first**, in business words: what happened / what is being done / what comes next.
2. **Zero untranslated jargon** the first time it appears.
3. **The detail never travels alone**: it stays saved in a file and is delivered only if the person asks for it. `scripts/hooks/turn-meter.js` measures the length of every answer when the turn ends.
4. **Every question carries clear context + a clear question**, and one decision at a time — if the reader cannot
   decide with what you sent, the message failed.

**Scope**: every surface where the model emits text a person will read — the chat, the advisors' and subagents'
reports, the pipeline's checkpoints and closes, the background-task notices, the Telegram messages. If a skill's rule
clashes with this one, this one wins (exceptions: the commit message and the artifacts the dev has to read whole to
approve).

**The form that works** to report status: a **status table** (`thing | Done / Running / No`) and two closing lines.
What is forbidden unless explicitly asked: explaining the **how** (root causes, file names, rule IDs, the reasoning
behind the finding) · repeating *"I'll let you know when…"* (if something runs it is said once, in one line) · telling
what was investigated, what was ruled out, or why something came out the way it did.

**Progress template** (the preferred way to report the status of any work): (1) **what is being done** — as you would
tell the product owner; (2) **what result we expect / it gave** — 2-3 concrete numbered confirmations; (3) **what comes
next** — forked if it applies ("if it goes well → X · if it finds something → that is the next job").

**Why the block opens by naming the moment of failure.** With the rule already written, and with an automatic meter
included, it was broken anyway, repeatedly, within one session. The failure pattern is not forgetting the rule: it is
**abandoning it as soon as there is interesting technical material to tell**. Hence the block's line: if you are about
to explain something you found valuable to discover, that is exactly the moment the rule applies.

## 4. Why the detail has a mandatory destination

Saying **what not to do** is not enough. The diagnosis: when a task produces a lot of material —4 exploring subagents,
a script's output, a matrix of findings— **the chat is the only place that material can go, so it goes there**. Asking
for brevity without giving an alternative destination is asking the model to throw away work just done, and under that
pressure the dump wins. The rule is not followed by will; it is followed by having somewhere to write.

That is why the block says **"it is written to a file BEFORE writing the answer"** — the order is the rule, not a piece
of advice. Destinations: the pipeline's run dir, the session's scratchpad, a `.md` in the repo if it is a deliverable,
or an Artifact if it is visual. And "never paste something that already lives in a file": if it is in an artifact it is
cited — the reader opens it if they want; duplicating it in the chat is the anti-pattern, not a service. It applies in
particular to: advisors' reports · subagents' results (theirs are NOT seen, so they have to be relayed — but relaying
is summarizing, not transcribing) · raw output of scripts, tests or linters · lists of touched files · matrices and
tables of more than ~8 rows · transcripts.

## 5. Subagents: the two layers, and the "or" that was the leak

The user ALSO sees the block each subagent returns —advisor, hunter, judge, explorer—, and that is where the dump piled
up: raw, verbose output, with no executive summary nor an option to see the detail. The report rule is: 1-3 plain
bullets, one line of action, and the detail apart. If it also allows *"below, under a `### Detalle`, **or** offered
directly"*, that **`or`** makes dumping legal, and dumping is what happens: the advisors start with their 3 correct
bullets and then paste 30 lines of rule IDs anyway. They follow the letter and the user still reads a wall. That is why
there is no alternative: the detail goes to a file and the report returns the path — the same logic §4 already applied
to the main agent, extended to the subagent.

**The impossible instruction.** An advisor dumps its whole table into the chat if the prompt asks it to write a file
**it cannot create**. Almost all the harness advisors are read-only (`tools: [Read, Grep, Glob]` — 15 of 16 as of
2026-07-27; the only exception was `tycon-retrospective-capturer`). Asking one of those to write a `.md` is asking for
something impossible, and under that contradiction the model does the only thing left: dump the detail into the chat.
The rule is not broken by carelessness — it is broken by an instruction that cannot be followed. Hence the
orchestrator's duty to look at `tools:` before asking for the file, and the variant for agents without `Write`
(summary + *"I have the detail, ask me for it"*, with a cap and a literal ban on pasting it; the orchestrator asks for
the detail with a follow-up message and writes it itself).

**The two layers are on purpose.** Besides the orchestrator's duty, each `agents/tycon-*.md` closes with §"Cómo se
devuelve un reporte" (how a report is returned; 16 of 16 as of 2026-09-03). The agent's layer is the one that
**survives a badly written prompt**. The agents that already have their own output format (the advisors, with their
findings table by rule ID) do not lose it — they write it to the file: the table is still the audit; the summary is the
only thing read in the chat.

## 6. The meter: what it measures, why characters, why it does not block

Hook `scripts/hooks/turn-meter.js`, on two events: `Stop` (measures the turn's final message) and
`UserPromptSubmit` (charges the verdict at the start of the next turn, once per breach, and
re-injects the rule in compact form along with the path of the archived text). Installed by `install-tycon-hooks.sh`
on each machine; cases in `scripts/controls-bench/cases/hooks/02-meters.json`.

- **What it counts**: prose characters OUTSIDE code blocks; tables and code do not count (an artifact the user asked
  for is not verbosity). Also prose lines and section headings. The list of work modes that the harness asked that session
  to write in the last 12 hours does not count either.
- **Thresholds**: `TYCON_RESPONSE_MAX_PROSE_CHARS` (the one that gates; without the variable, the team profile's
  `response.max_chars` or the chosen style's cap: **1300** ≈13 lines in `executive`, the team's default) ·
  `TYCON_RESPONSE_MAX_LINES` (15) · `TYCON_RESPONSE_MAX_HEADERS` (1) · `TYCON_RESPONSE_MAX_SENTENCE_WORDS` (35, the
  message's longest sentence).
- **Sentence length (2026-10-02)**: from ASD-STE100 (Simplified Technical English, which does not exist for Spanish)
  only «one idea per sentence» was taken. Measured on 6,500 final messages over 30 days: the median sentence had 12
  words, but 56% of the messages had one of more than 25 and 23%, one of more than 35. The block asks for ~20 (what the
  model aims at); the meter charges from 35. Its controlled vocabulary was ruled out: mixing two words for the same
  thing in one message happened between 1% and 7% of the time, too little to pay for a rule loaded in every session.
- **Language**: it also warns when the final message comes out in a language other than `response.language` (`es` or
  `en`); with `auto`, the person's, from their last five messages together (someone who answers "yes" or "?" says
  nothing alone). It counts function words (de, que, los · the, of, and) outside code, tables, paths and quotes, and
  decides only with 70 % on one side: a Spanish message full of English commands and names does not warn. Over
  50,413 real messages longer than 200 characters: 3,423 in English, and with `auto`, 117 doubtful warnings (0.2 %),
  almost all from pasted text (`scripts/lib/message-language.js`).
- **Opt-out**: `TYCON_RESPONSE_METER=0`. It stays quiet in the evals sandbox (`TYCON_EVAL_SANDBOX=1`) so as not to bias
  the bench's measurements.
- **Compliance statistics**: `node scripts/hooks/turn-meter.js --report style [--all]`.
- **Automatic drain**: the text that went over is archived in `~/.claude/response-style/long/` — what went too long is
  already saved and can be cited by path instead of pasted again.

**Two numbers with different roles, on purpose**: the block says *target ~10 lines* (what the model aims at when
writing) and *the meter gates at 1300 characters ≈ 13 lines* (the threshold it charges). If the block kept only the
threshold, the target would rise from 10 to 13 without anyone deciding it — that is why the hook's notice still says
"~10 lines".

🔴 **It is measured in characters, not lines**: counting source lines does not work, because a long paragraph with no
breaks is ONE line and six lines on screen; a wall passes the control with "3 lines". The right proxy of what the
reader sees is the number of characters. Empirical reference: a correct executive message measured ~1180 prose
characters; the cap was set just above.

**Why a meter and not more normative text**: this rule was the only one in the harness without a mechanical gate —
everything else that is followed (tests, advisors, lints, safety-guard) is followed because something checks it. **Why
it does not block the turn**: blocking would make the model write a second message after the wall already read, that
is, more noise. It measures, archives and charges in the next turn. (The background-execution measure,
in the same hook, does the same.)

## 7. Relation to the pipeline

- **COMM.i** (`tycon-pipeline/SKILL.md`, 2026-07-05): at every checkpoint that asks for a decision, plain summary →
  question → detail below. It is the precedent of this rule.
- **COMM.ii** (2026-07-25): the run's close is also executive first. It was born the same day as this block.
- **COMM.iii** (2026-07-30): long steps in the background — sibling block `background-execution.md`.
- If this rule and a skill's template clash, this one wins unless the skill explicitly says "va completo al chat" (it
  goes whole into the chat).
- The pipeline steps and one agent cite the block **by section name** ("regla madre", §"Lo que devuelve un SUBAGENTE"):
  `steps/step-02-validate-story.md`, `steps/step-07-reviewers.md`, `agents/tycon-retrospective-capturer.md`. Those two
  names were kept in the pruning on purpose; renaming them leaves dead pointers on the other side.

## 8. What stayed in the block on purpose (for the next pruning)

The 2026-09-03 pruning brought the block down from 17,034 to 6,270 bytes, and the whole `CLAUDE.md` from 46,706 to
≈35,942 (−23%). Several sentences were kept even if they look redundant, because their strength comes from HOW they are
said and, summarized, they become ignorable:

- The line that names the moment of failure ("it is not broken by forgetting: it is broken when there is interesting
  technical material to tell").
- "Without a destination, the dump always wins; that is why the order" — half the strength of the file rule is knowing
  why it is written BEFORE.
- The subagent rule written without "or" (a legal alternative gets used).
- The duty to look at `tools:` with its explicit consequence ("faced with that, they dump into the chat").
- The test "would someone who did not touch the code understand it?" — a one-line criterion that can be applied at the
  moment of sending.
- The concrete list of jargon and the ✅/❌ pair of options — an example binds more than "no jargon".
- "It is verified exhaustively, not narrated exhaustively" — it defuses the clash with the exhaustive-verification
  rules of project CLAUDE.md files.
- "It is measured in characters: a paragraph without breaks is one line and six lines on screen" — the meter enforces
  it AFTER; the model writes BEFORE.
- "Clean, 0 findings is a complete report" — without it empty reports get inflated by listing what was reviewed, which
  is the most common way to inflate them.
- The positive form "status table + two lines" — it is the only description of what a correct message LOOKS LIKE;
  everything else is prohibitions.
- Four that a pruning tends to remove and have to be returned: the ~10-line target (without it, the only number was the
  threshold of 13), "notifying that something finished is fine and expected" (without it, "group by batch" reads as
  "notify less"), "ask the one that unblocks" (the only criterion to choose which decision goes first), and "every
  launch closes with this format instruction" (the orchestrator's checklist item).

If in a next pruning any of these seems superfluous, this is the place to read why it is there. And if
`node scripts/hooks/turn-meter.js --report style` shows compliance dropping in the weeks after the pruning, the
first thing returned to the block is these sentences — not the history.

**Next candidate — PRUNED on 2026-09-06**: after this pruning the heaviest block of the `CLAUDE.md` became the ADO one
(then `claude-md-blocks/ado-runs-list-lag.md`; today it is no longer in the `CLAUDE.md`: its rules live in
`integrations/azure-devops/rules.md` and show up the first time that CLI is used), with the same pattern that motivated
this one: rules that pile up per incident, with their history inside. The same recipe was applied — the rule stays, the
history goes to `guides/integrations/ado-queue-and-listings.md`— and it went down from **9,979 to 4,134 bytes** without
losing a rule (verified sentence by sentence against the previous version). The whole `CLAUDE.md` ended at **31,035
bytes**. Since the same day each block has a declared ceiling in `claude-md-blocks/budget.json` and the pre-commit
blocks the one that goes over, so this kind of bloat no longer depends on someone remembering to look.
