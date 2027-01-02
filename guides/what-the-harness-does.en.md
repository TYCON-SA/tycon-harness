# What the harness does — the walkthrough

In Spanish: [what-the-harness-does.md](what-the-harness-does.md).

The whole harness exists because of one enemy with three faces, and all three are the same thing: **something that had
to be remembered, and was not.**

The model **forgets** — each session starts from zero and invents things differently again. The person remembers
**halfway** — on Tuesday yes, on Friday at seven in the evening no. And the error, the worst of the three, **does not
raise an error**: it gives silence, and silence reads as *"it came out clean"*.

What follows is the walkthrough of a working day, and at each moment there is a place where one of those
three faces was cornered. It is not an inventory of pieces —that is in the [README](../README.md)—
but what kicks in, what it spares you, and what would happen if it were not there.

> It starts **before** the harness proper: in the spec. Without it there would be nothing to
> verify against, and half the controls would make no sense.
>
> Repo census of 2026-08-28, against the disk. The volatile numbers cite the command that
> prints them — see the note under the inventory.

---

## The one-sentence answer

> **The harness makes sure no rule depends on someone remembering it.**

Everything else is the implementation of that sentence. If you have 30 seconds, you say that and stop.

And if you have more time, what follows **is not new messages: it is the proof of that one.** The spec is *why it
can* be verified. The anchor in proven patterns is *why nothing is reinvented*. The 332 test cases
are *why you can believe it*. One single message, three proofs.

---

## What it defends against — and what a harness literally is

**The pain first, because without the pain everything that follows looks like bureaucracy.**

A language model is the fastest programmer you know, and it has three factory defects:

1. **It forgets.** Each session starts from zero: yesterday's decisions, the repo's conventions, the
   bug you already fixed.
2. **It is inconsistent.** The same instruction twice gives two results. Sometimes it runs the tests,
   sometimes it "infers" there is no need.
3. **It declares "done" without testing.** It marks the task finished with the build green, without ever running
   the real flow. It is optimistic by design.

A **harness** is the layer that wraps the model and decides what it can and cannot do: the model
proposes (text and requests), the harness disposes (what really runs and what is blocked). The word
is literal — a harness channels a powerful force without holding it back: you let it work, but not do
just anything. The model is the horse.

So when the sentence above says *"no rule depends on someone remembering it"*,
**that someone is, first, the model** — and second the person, who remembers halfway.
Everything that follows is taking determinism and memory off their shoulders and putting them in scripts, which do
always remember.

### Four words you will read all the time

| Word | What it is |
|---|---|
| **control** | any piece that checks something — the umbrella term for all of them |
| **gate** | a control that **blocks**: it does not let you go to the next step without meeting something |
| **meter** | a control that does **not** block: it measures, files, and bills you on the next turn |
| **reviewer** | a fresh instance of the model, clean context and read-only permissions, that audits the code against a list of rules. **It is not a script: it is AI** |

And a fifth, the most used of all: a **hook** is a script the harness fires by itself on an event
—opening the session, editing a file, committing—. The model does not decide it and it always runs the same way: they
are the system's **reflexes**. When a hook returns exit code 2, the action is not suggested:
it is stopped.

> **Reading rule**: unless it says "reviewer", everything this document names is a deterministic
> script. The two exceptions are marked where they appear (the lane classifier and the
> instinct mining, which do use a cheap model).

---

## The three principles that explain every piece

Any piece of the harness you look at is one of these three sentences, turned into code. In this order:
the problem, the rule that follows from it, and the proof that it holds.

**1. There is no error more expensive than the one that does not raise an error.**
An `ls` on the wrong folder returns empty, and that empty reads as *"this project has no
documentation"*. A story with a broken header does not fail: it simply **disappears** from every
tool — four were invisible for **two months** because of that, one of them hiding an evidence
debt. Today a lint in the pre-commit catches it. That is why there are controls whose only job is to
**break the silence**.

**2. A control you have to remember to invoke is a control that does not run.**
That is why nothing in the harness is invoked by hand: it fires with what you already do — opening the session, writing
a prompt, editing a file, committing.

**3. Every control has another control watching it.**
A brake nobody tests is not a brake: it is a decoration. That is why there are meters, a test bench
for the controls, and controls that take a census of the disk instead of reading a hand-written list.

---

## The floor everything rests on: the spec rules

Before the first control there is a fundamental decision, and it is the one that makes all the others possible:

> **The harness does not check the code against its opinion — it checks it against the spec.**

Without blueprints, a building inspector can only tell you the wall is crooked. **With blueprints they can
tell you a bathroom is missing.** Same person, same eye; what changes is that now there is something to
compare against. Every gate on the walkthrough is that inspector with the blueprints in hand,
asking the same thing at different moments: *does this code do what acceptance criterion
number 3 says it has to do?*

### Spec-Driven Development, in one sentence

You define the spec —the what, the why and **how it is verified**— before the code. The spec is the source of
truth: it guides the generation of the code and also its validation.

> **The mantra**: the spec rules · the code serves it · verification is mechanical.

What gets inverted is **who rules**: before, the code was the truth and the spec a suggestion; here
the spec rules and the code serves it. From that comes the golden rule: **every behavior change is
made first in the spec**. For us that spec is, at the start, the whole product (product document,
architecture, epics and stories, with BMAD —the tool of the next section—, once)
and then the story: first the story is updated and only then is it implemented. The
product document and the architecture are not touched again unless a story really changes
them. Never the other way round — that way the story does not age while the code slips away from it.

**Why so much is invested up front**: Boehm's curve. The same error costs 1 if you catch it in the
spec, 10 if it reaches the code, 100 if it reaches production. AI does not erase it: it **shifts it towards the
spec**, because now rewriting code is cheap and what is expensive is the error that reached production
faithfully replicated in everything that was generated.

### BMAD is the tool; SDD is the way of working

- **SDD** is the philosophy: *you need blueprints before building.*
- **BMAD** is the architecture studio that produces the blueprints, reviews them against each other and supervises
  the build: 21+ agents, 50+ workflows, open source, tool-agnostic.

If BMAD disappeared tomorrow, SDD would still hold. We use it because we have real data with it.

And what makes it fit with the harness: in BMAD **the spec lives and evolves with the code**, it is not
thrown away after generating. That is exactly what lets the harness keep asking against
it months later. With a tool where the spec is used and thrown away, half the controls
on the walkthrough would make no sense.

### The chain: from the idea to the story

Five stages and **three decisions of yours before the first line of code**:

```
1  Understand    brainstorming, research      → is the problem understood?
2  PRD           create-prd + party-mode      → ⏸ you review the PRD
3  Architecture  create-architecture          → ⏸ you review the architecture
4  Stories       tycon-create-epics → tycon-create-story → ⏸ you review each story
5  Code          the walkthrough's pipeline   → the code is reviewed against the story
```

Each artifact **is committed to the repo**, next to the code: versioned, with history and diff. And at
each review point an adversarial pass can be launched that checks the agreement between the
three levels — that a change in a story does not break the architecture or the PRD, and the other way round.

Not everything goes through the full ceremony: which steps a piece of work takes is set by its **work mode**, which you
pick (below). Size tells you whether a story is worth it; risk, who approves.

### The right measure: how much paperwork each change carries

**Mode, size and risk define the flow:** the mode says which steps run; size, whether a story is worth it or the fast
path is enough; risk, who approves.

What you read above is SDD: the spec before the code. Our opinion, after using it, is that it is needed
**exactly when the result cannot be judged by looking at it**: when you need a list of criteria to
know whether it is complete, when the work spans several sessions or waits for something from outside, when it carries a decision
that is not the programmer's —scope, security, a new dependency, money, clients— or when it touches something that, if
it goes wrong, cannot be undone. And that **it is too heavy for small things**: a change you ask for in one sentence and, when
it is finished, you know whether it came out right without going through a list, needs no criteria, no product document, no architecture; asking for
that is paperwork.

That is why we do it in **two stages**. **First, once, when a product starts, it is specified in full with BMAD**:
the product document, the architecture, the epics and the stories. There it is a complete specification. **Then,
story by story, with the right measure**: each story is its own specification; what changes along the way
is written in the story, and the product document and the architecture are not touched again unless a story
really changes them. They are **three questions**, answered **before touching code**:

**1. Which work mode? You pick it.** A mode is the recipe of steps for a piece of work. The harness shows a box with the
modes, the one it suggests first, with its reason. You pick one with a click; the agent cannot pick for you. Four come
ready to use, with their names in Spanish:

| Mode | What it is for | What it brings |
|---|---|---|
| **Funcionalidad nueva** (new feature) | something new that someone will use | every step; it is the one that runs if nobody is there to pick |
| **Mejora** (improvement) | improving something that already exists and is already used | it leaves out the plan review, the deep review and the live check |
| **Cambio chico** (small change) | a small fix that does not need a story | implement, run the tests and prepare the pull request |
| **Urgencia** (urgent) | something broken that cannot wait | the same as «Cambio chico», and it goes first in the coordinator's queue |

Three cases from the harness itself, each with its pull request:

- **Funcionalidad nueva:** reading a whole card, with its title and its text, and putting together what is assigned in
  two tools ([3719](https://github.com/TYCON-SA/tycon-harness/pull/3719)). This mode leaves the plan to the automatic
  review. But the change touched a production file: a person approved the plan, and the pull request says which file.
- **Mejora:** adding to a tool the list of open work with no mode
  ([3680](https://github.com/TYCON-SA/tycon-harness/pull/3680)). A person approved the plan and the reviewers ran two
  rounds. There was no deep review, because that mode does not bring it.
- **Cambio chico:** moving a library to the version that fixes four vulnerabilities
  ([3743](https://github.com/TYCON-SA/tycon-harness/pull/3743)). It had no story and no plan.

«Urgencia» is for what cannot wait: for example, an error that keeps users from signing in today.

The box offers the same modes with a story or without one; what needs a story does not run if there is none, and that is
stated. A coordinator session proposes a mode with its reason, and you pick. Each organization can change the modes or
add its own. **No mode turns the brakes off**, and if the change touches something delicate the reviewers and the deep
review are added even if the mode does not bring them. Where work modes are not on, the box does not show up and a story
takes every step. The detail, and since when: [Work modes](work-modes.en.md).

**2. Story or fast path? Size tells you.** The question is whether it is something small, a fix or a new function: you ask for it in one sentence and,
when it is finished, you see that it came out right just by looking at the result and its tests, without a list of criteria.

- **Yes: fast path.** The paperwork is the reason in one line and the list of files. A reason with several topics is not
  a fast path: it is several, or it is a story.
- **No: story.** It carries criteria, named tests and the steps brought by the mode you picked.
  What needs several sessions or waits for someone from outside also goes as a story.
- **If the fast path grows**, the lane is closed, the code stays on its branch and the story that
  picks it up is written.
- **If it changes where a piece of data comes from or who can see it** (permissions, roles, the security of a process), it goes as a
  story even if it is small. When the fast path opens, the session answers it (`"datos": "sin-cambio"` or `"cambian"`,
  unchanged or they change; with «cambian» it does not open). On saving, a brake looks in the lines the lane changed for the signals the
  stack's pack declares: a call to a process, a role check, an endpoint's authorization. With one, it does not save.
  Only the owner's click unlocks it, in a box «Sí, aprobar» (yes, approve: let it through) or «No» (a story, or discard). When in
  doubt, a story.

**3. Who approves? Risk decides.**

- **High risk** is when the change touches something sensitive in the repo, such as production, a migration or security. Also
  when it carries a decision of yours or of your organization: scope, security, a new dependency, money, clients or other
  people. When in doubt, high risk.
- **The coordinator session** is an agent session your team can use to approve routine work; it is not a
  person.
- **Who approves what:** the delicate things are always approved by you, the dev doing the work. The crossing of size and risk:

| | Normal risk | High risk |
|---|---|---|
| **Fast path** | The coordinator session opens it, with the list of files, and lets you know. Up to 5 files by default; each organization configures it | You open it. If it touches the serious things, the reviewers that apply and the deep review run. Up to 8 files by default; each organization configures it |
| **The plan** (if the mode brings it) | The mode says. In «Funcionalidad nueva» it is enough for the automatic plan review to say «aprobado» (approved); if there is a coordinator session, it signs. In «Mejora», and whenever there is no story, you approve it. Your organization can ask for a person to always approve it, with any mode | You approve it |

Without a coordinator session, because you work alone or your team does not use it, you open the fast path. A plan the
review did not approve, or that nobody reviewed, waits for a person.

**4. Opening the pull request.** It is a click in the option box or a written «Aprobado» (approved), on both paths. The
agent commits and pushes its branch by itself; the person approves the pull request, and each push to a shared branch, with the
evidence of the run in front of them (the tests, the reviewers, the deep review and the findings). If your tab asks for permissions, the
yes goes in the permission window. There is no signature or command. The pull request does not go out without being prepared, nor with code that changed
after preparing it.

**5. The review.** If the mode brings them, the reviewers a script picks according to what the change touches run, and the
deep review. The deep review also runs on the small parts of a big story. On a small low-risk story of up to 6 files, it
asks you first; on a change that is only documentation or tests it does not run. On a fast path there are also
tests: the test is written before the code and they run before saving, because to know whether it came out right
looking at the result and its tests is enough. With a mode that brings no reviewers or deep review, they still run on the
serious things: production (its
brake, its configuration, a migration, a pipeline with a production step), the secret and permission
paths, and the owner's signatures (the list of signatures, their window, the delegated approvals, the owner's record
and the hooks that ask for them, among them the safety guard and what decides what skips the queue or the CI), the CI
gate and the installer. What follows applies only to the development of the harness: touching another brake or control
(the other command brakes, the save brake), the coordination or the notices does not ask for them: it still asks for Fable's review, the whole CI and the owner's record when a control changes. The story does not change: there any
control is high risk. Tests go before the code: in a story, the harness stops the first
code file if no test was touched before, with «Funcionalidad nueva» and «Mejora»; on a fast path, it warns on saving if it went the other way round.

**6. If the change has a screen.** On both paths a mockup is approved before building: a file with the
screen's real texts and where each thing goes. In a story whoever approves the plan approves it; on a fast path it is
noted when the lane opens. On both, what was built is validated against the mockup. A story in a mode without «Aprobar el
plan» (approve the plan), such as «Cambio chico», does not ask for a mockup: if it changes a screen, pick a mode that has it.

The harness's brakes, controls and control signatures belong to whoever maintains it.

### The story: the unit the harness knows how to read

**Mary+GOLD** format ([story-format.en.md](../story-format.en.md)). It is not "a description of what has
to be done": it is what makes the verification of everything that comes after **mechanical**. Each piece
of the story is the input of a specific gate:

| Piece of the story | Which gate consumes it |
|---|---|
| **the header** — id, epic, state, signed sprint (*frontmatter*: the metadata block at the start of the file) | the whole harness: if it cannot be read, the story is **invisible** |
| **Acceptance criteria** in the *given this / when that happens / then* format — the **ACs**, as they are called throughout the harness | AC coverage · runtime matrix per AC |
| **Tests table** | test coverage · the gate that demands the test before the code |
| **Dev Notes** — what exists today · verified reference pattern · the delta · what NOT to do · how to verify | the implementation plan · the sibling-pattern reviewer |
| **declared debt** | the debt tracker: is it traced or is it a ghost? |
| **follow-ups** with a two-way link | tracing what modified a story already signed by the client |

**And the most underestimated point: the ACs are not enough.** The AC answers *one* question; the spec
answers *all* of them — requirements, constraints, architecture, ACs and **glossary**. Without a glossary, the
client says "assistant", the dev writes `Supervisor`, the AI uses `Manager`, the database has
`staff_user` and the front shows "Employee": five names for the same thing. Each question that
is left unanswered is a hole the AI fills by **making things up**.

### No story is born from scratch: the anchor in proven patterns

There is a reviewer whose only job is to demand that the solution be **anchored to a pattern already proven**
in another plugin of the same stack, and to catch when something the framework already
solves is being reinvented (`tycon-sibling-pattern-reviewer`, XPAT rules):

- **What it demands**: every backend story is born citing the file and line of a sibling plugin where
  that pattern **already runs in production**. Without an anchor, the story does not move on to implementation.
- **What it catches**: dependency injection, user context, lifecycle, transactions,
  module loading — when the model starts writing its own version of something the framework
  already brings, it fires.

**Why it matters more than it seems**: the cost of reinventing is not the time it takes. It is that
the new version does not have the years in production the old one has — and the AI reinvents with a
fluency that makes the new version *look* better.

---

## The walkthrough — the ten moments

Think of it as an airport: check-in, security, boarding, gate. None is optional, each one
checks something different — and if you carry nothing odd, you do not notice they exist.

---

### Moment 0 · Before you open your mouth — *the one that remembers to install*

As soon as the session starts, and before you write anything:

| What happens | With what |
|---|---|
| brings what the team changed since your last session | `git pull` of the two shared repos |
| **re-registers the new controls**: what someone added yesterday is plugged into your machine today | `install-tycon-hooks.sh` |
| updates the rules that must always be loaded (response style, communication) | `sync-claude-md-blocks.sh` |
| matches the version of the persistent memory — not "to the latest": **to the same as the team** | `check-engram-version.sh` |

**How it is told**: *"the harness spreads by itself. Nobody installs anything."*

**Why**: a machine can end up with **the fire station's phone off the hook**.
Everything else spotless —the trucks, the hoses, the siren—, the repository up to date, each
new file in its place. But if the startup line is old, it does the `git pull`s and **does not call
the installer**: that machine downloads all the new code and plugs in nothing. Forever, and without a
single error. Measured: **9 missing controls**, with the clone perfectly up to date.

And the hard part of that failure: **a phone off the hook cannot be fixed by calling on the phone.**
The fix cannot travel along the path that is broken: it comes in through a door that
those machines do have open.

---

### Moment 1 · You open the session — *the one that remembers to check*

Thirteen controls run when the session opens, and they group into three ideas:

**They bring you up to date with the team.** The memory of the other machines comes in —decisions, bugs,
conventions—, and you are warned if your memory got split under two names (you save in one drawer and
search in another) or if you are standing on a branch where you should not be.
*(`engram sync --import` · `engram-drift-notice.js` · `branch-guard-notice.js`)*

**They bill you for what was left open yesterday.** Commits that never reached the server, merges without
a retrospective, forgotten clock timers, a test bench in red nobody looked at — and my previous
turn: whether I ran long or left you waiting.
*(`unpushed-work-notice.js` · `retro-pending.js` · `retro-staleness-notice.js` · `bench-notice.js` ·
`sweep.js` · `lane-llm-notice.js`)*

**They set the table.** The repo's index and the cleanup of orphaned bots.
*(`codegraph-session-hook.sh` · `telegram-zombie-sweep.sh`)*

And they all share one discipline: **if everything is fine, they say nothing.** It is the car's oil
warning light — if it is off, drive on. A dashboard that blinks all the time ends up covered with
a sticker.

**Why**: a closing smoke can come out **green against a backend that only exists on the
dev's machine** — the commit never reaches the server, and the frontend that consumes it is promoted anyway. If no
control asks *"does this exist on the remote?"*, nobody sees it. That is what the unpushed-work notice is for.

**How it is told**: *"when I open the session, the harness has already told me everything that is wrong. If it said
nothing, everything is fine."*

---

### Moment 2 · You write a prompt — *the one that decides which way it goes*

Two things happen. The first: you are billed for the previous turn — the two meters filed how long I
ran and how long I left you waiting, and they hand it over now *(`turn-meter.js`)*.

The second is the one that governs the rest of the day: it is decided whether the work has a **story** or goes by the
**fast path**, and you pick the **work mode** with a click. The mode says which steps run later; the story, what it is
verified against:

- **Story** — this is the work of a story with a spec. The **marker** opens (a state
  file that says *"there is a story in progress, it is this one"*), the timer starts, and from then on the
  editing brakes know what to verify against.
- **Fast path** — something small: the **lane** opens, with the reason in one line and the list of
  files. Less ceremony, but it leaves a trace.

Without one of the two, no code is touched. That is the gate of Moment 4.

**Why**: deciding the path with **regular expressions** over what you write does not work. Spanish
cannot be regexed — *"no quiero saltear el pipeline"* (I do not want to skip the pipeline) reads as *"salteemos el pipeline"* (let's skip the pipeline), and
each fix produces the opposite failure (measured: three failures in three days, with ~120 lines of
patterns). That is why a cheap model 🧠 decides, reading your real prompts. And like every piece that
decides by itself, it has its meter: it shouts only when the model **opened** something the brake had closed,
and its report answers the question that decides the piece's future — *if it is almost never used, the
model is unnecessary and it is removed*.

**How it is told**: *"before I write a line, the harness already knows whether this is a story or a
touch-up, and I have already picked the mode it goes in."*

---

### Moment 3 · You ask to implement a story — *the one that remembers to run the reviewers*

The story already exists: it came out of the SDD chain above, with its acceptance criteria and its
tests table. **That is what makes everything that follows verifiable.**

Eleven steps and a separate close, with you deciding at three points. It is the route of «Funcionalidad nueva» (new
feature), the mode that brings everything; the other modes bring less, and what does not run is stated in the pull
request. Arranque, Implementar, Correr las pruebas and Preparar el pull request are in all of them (the step names are
the harness's own, in Spanish):

```
Arranque               → ¿sesión fresca? ¿repo limpio? ¿qué esfuerzo pide esta story?
                         arranca el reloj y la tarea pasa a Activa en Azure DevOps
Validar la historia    → ¿está bien escrita? ¿los ACs son verificables?
Armar el plan          → la sesión escribe el plan de la implementación
⏸ Aprobar el plan      → vos siempre en lo delicado; lo de rutina, quien diga el modo
Implementar            → con portón de build
Correr las pruebas
Revisores              → en paralelo; el set se computa mecánicamente según qué tocó el diff
                         (si hubo arreglos, vuelven a correr: «Revisores, otra vuelta»)
Revisión a fondo       → un segundo grupo intenta romper lo que el primero aprobó;
                         la prueba con la que lo rompió entra a la suite como regresión
⏸ Hallazgos            → reporte consolidado; un hallazgo crítico lo decide una persona
Probar en vivo         → portón de "listo" de verdad: ¿esto ANDA, o sólo compila?
Preparar el pull request → toma la foto; commit y empuje sin pregunta, el pull request con tu sí
Cierre en ADO          → cierra el work item (aparte, después del merge)
```

In English, step by step: **Arranque** (start) — fresh session? clean repo? what effort does this story ask for? It starts
the clock and the task goes to Active on the platform · **Validar la historia** (validate the story) — is it well written?
are the ACs verifiable? · **Armar el plan** (build the plan) — the session writes the implementation plan · **⏸ Aprobar el
plan** (approve the plan) — always you for the delicate; routine work, whoever the mode says · **Implementar** (implement) — with a build
gate · **Correr las pruebas** (run the tests) · **Revisores** (reviewers) — in parallel; the set is computed mechanically
from what the diff touched (if there were fixes, they run again: «Revisores, otra vuelta», reviewers, another round) ·
**Revisión a fondo** (deep review) — a second group tries to break what the first approved; the test it broke it with
enters the suite as a regression · **⏸ Hallazgos** (findings) — consolidated report; a person decides a critical finding ·
**Probar en vivo** (live check) — the real "done" gate: does this WORK, or does it only compile? · **Preparar el pull
request** (prepare the pull request) — takes the snapshot; commit and push without asking, the pull request with your yes
· **Cierre** (close) — closes the work item (separately, after the merge).

**What makes the «Revisores» step different**: the set of reviewers **is not chosen by the model** — a
script computes it by looking at the diff. If you touched a database migration the migration reviewer comes in;
if you touched a real-time channel the real-time one comes in. And a separate hook records
**which reviewer ran on which story and in which repo** *(`on-advisor-run.js`)* — which is the trail that
later lets you answer *"and how do you know they really ran?"*.

**What makes the «Probar en vivo» step different**: a green build **is not enough**. That gate asks for evidence that
the thing works —a real call against the backend, a matrix for each acceptance criterion— and
checks **which backend it ran against** and whether that commit is on the server.

**And there is an add-on, opt-in**: `--autonomous`. It is not a work mode and does not change who approves (the plan, according to risk and the mode; saving,
always your yes; production, a person): it adds a gate that **does not let the turn end** while "done" is red,
forcing it to iterate test→fix→test again. With three brakes so it is not an infinite loop: a cap on
iterations, no-progress detection (the same failures N times → escalates to a human) and a panic
button. It only acts if you asked for it explicitly.

**Why**: an orchestrator can run **4 of the 7 reviewers that apply** and
skip the other three **silently**. If the canonical list lives in a file, it does not always read it
whole, and nothing warns. That is why a script computes the set and a hook counts the real invocations.

**How it is told**: *"I ask for a story, I pick the mode, the plan is approved before programming, and with my yes it is saved. Everything in between
it does by itself, and there are specialized reviewers who look at the code before I do — and the
model does not pick them, a script does."*

---

### Moment 4 · You touch code — *the one that remembers the test before the code*

Each file edit goes through a chain of six brakes, in this order:

| The brake | What it prevents | (script) |
|---|---|---|
| **the lane gate** | touching code without a story or a fast-path lane; with a story open, you edit the story's repo, the repo of its file and its `repo_group` siblings, and nothing else (for now the rest goes through and is noted). In the harness repo, with no story or fast path, everything can be written except what the short path counts as serious (production, security, the owner's signatures, the git hooks and CI), which needs the fast path first | `on-story-gate` |
| **the one that does not let you fabricate the evidence** | inventing the test that later unlocks the story's close | `on-dod-evidence-guard` |
| **the one that guards "done"** | marking a story as finished without meeting the closing checklist | `on-frontmatter-write` |
| **the one that demands the test first** | writing the first code file before its test | `on-atdd-preedit` |
| **the one that avoids the clash** | two parallel sessions stepping on the same file | `on-write-collision` |
| **the one that looks after the blueprints** | approving a PRD without another agent's validation (blocks); creating a planning artifact that ignores another already approved, or without its method and its process (warns) | `on-planning-artifact` |

**And the second door, the one almost nobody sees**: a file is also written from the console
(`cat >`, `sed -i`, `tee`, `cp`). And no bad intent is needed — **in "auto mode" the harness itself
tells you to edit that way**. That is what `on-bash-write-gate.js` is for: it extracts from the command the paths it
is going to write and runs the **same** gate calculation on them. It is **partial and says so**: what it does not
recognize goes through. Without that door, the gate had a hole the size of the door.

After writing: it rebuilds before asking you for a visual check, the reviewers' config is checked
as soon as you touch it, and —if what you wrote **is a story**— the platform work item
and the follow-up linking fire by themselves.

**How it is told**: *"I cannot touch code without saying what I am doing, and I cannot write the
code before the test."*

---

### Moment 5 · You run tests — *the one that remembers not to melt the machine*

`test-scope-guard-pre.sh` **blocks** a full suite without a filter while you are iterating.

**Why**: the whole suite without a filter **freezes** an 8-core machine.
Each parallel process loads the whole module graph, memory runs out and the disk starts to
swap — measured: one run took 822 seconds just to collect the files.

The real rule is: **while iterating, only the file you touched**; the full suite runs at the close of
Step 4 of the pipeline (`test-gate.sh`) and again at the merge gate. That promise is collected in
Moment 7.

**How it is told**: *"it does not let me melt your machine running every test while I iterate."*

---

### Moment 5 bis · And the tests themselves have controls

It is the layer that is hardest to explain and the one that sets it apart the most: **there are controls whose object of
verification is the test.**

| Control | What it attacks |
|---|---|
| **the test first** (`on-atdd-preedit`) | denies the first code file of a run if a test was not touched before — it does not suggest it: it prevents it |
| **the test gate** (`test-gate.sh`) | runs the suite and writes the result to `.advisors/tests-result.json`; the coverage reviewer **reads that artifact, it does not run tests** — it cannot claim what did not happen |
| **the mutant check** (`mutation-check.js`) | breaks the code on purpose and re-runs the suite: **green with broken code = the tests prove nothing** |
| **the reality of the E2E** (`tycon-e2e-realness-checker`) | catches the green end-to-end test that does not exercise the flow: the one that mocks the backend, the one that asserts nothing observable, and **the one that skips itself if the environment does not answer** — and reports green anyway |
| **the matrix per AC** (`runtime-matrix.js`) | against the **running** system: a real check for each acceptance criterion, with a record of which backend |
| **the tester's guide** (`qa-guide.js`) | generates a manual test guide in HTML, step by step — **the second quality control is human** |

**How it is told**: *"anyone can show 'all tests pass'. We verify the tests:
we break the code on purpose, and if the suite stays green, the suite is lying."*

---

### Moment 6 · You commit — *the one that remembers not to do the outrageous thing*

| The layer | What it does |
|---|---|
| **the handbrake** *(`safety-guard-pre.sh`)* | **blocks** the irreversible: deleting the disk's root, force-overwriting the main branch, downloading a script from the internet and running it, dropping a whole database, reading your private keys |
| **the evidence gate** *(`on-pre-commit.js`)* | demands the closing proof before letting you commit — and a record that the reviewers audited the story |
| **memory travels with the commit** *(`engram-pre-commit.sh`)* | syncs the learnings and adds them to the commit, so they reach the rest of the team |
| **the pre-commit that applies to every repo** *(`git-pre-commit-global.sh`)* | readable story header, story↔wiki alignment, parity between the two tools |

**Why**: that last one closes a silent hole in the whole harness. With the global hooks
configuration the memory sync needs, **git ignores each repo's own hooks**. In
other words, the header lint, the wiki one and the parity gate can be written,
documented, adopted… and **never run**.

**How it is told**: *"before a commit goes out, four different things look at it, and one can
stop it dead."*

---

### Moment 7 · You merge to the main branch — *the one that remembers to run the whole suite*

A full build and tests gate, two points where you approve (the preview and the message; then the
push), and a changelog grouped by story with the real technical detail.

**What it prevents**: a merge getting in without the full suite having run on the already
merged code — while iterating it ran filtered, by the rule of Moment 5, and the one at the close of
Step 4 measured the branch, not the result of the merge. Here that promise is collected.

**Why**: after a push, the server's list of runs can stay empty for more than four minutes.
If you conclude from that *"the CI did not trigger"* and queue a run by hand, it ends up **duplicated** when the
list refreshes and the real one shows up, running from the start. Hence the rule: **absence
from a listing is not evidence that something does not exist.** An empty or stale listing is *"I do not know"*, never
*"it does not exist"*.

**How it is told**: *"the full suite runs again here, on what was merged. If it is red, there is no merge."*

---

### Moment 8 · You close the story — *the one that remembers to ask for the proof*

It is the same gate you saw in the pipeline's «Probar en vivo» (live check) step, now seen from the end. It does not accept
"green build". It asks for:

- **that it works**: a real call against the backend, with a record of which one it ran against
- **a matrix for each acceptance criterion**: what was tested of each one
- **AC coverage**: each AC and each test in the story's table, crossed against code that exists
- **declared debt**: what the story said it deferred, was it traced or is it a ghost?
- **a reviewers record**: that some reviewer audited this story, in this repo

**Why**: a story can reach finished with **all the evidence in order** —browser smokes
recorded, every AC verified, green matrix, approved exceptions— and without **any
reviewer ever having looked at it**. All legitimate: the hole is that *"the reviewers ran"* was not
among the conditions. That is why it is.

**How it is told**: *"to say 'done' you have to show that it works, not that it compiles."*

---

### Moment 9 · Afterwards, without you — *the one that remembers to learn*

| What runs | When |
|---|---|
| the learnings capture | post-merge: extracts what was learned and saves it in the persistent memory |
| the instinct mining 🧠 | every 12h: records your patterns, a cheap model proposes rules, **you approve them one by one** |
| the harness's suites | once a day, in the background; the result is billed to you at the next start |
| the style and blocking meters | each turn: they measure and file, and bill you on the next turn |

**Why**: if the only trigger of the retrospective is a step at the **end** of a skill,
it depends on the model remembering to get there. When that fails, merges without a
retrospective pile up and nobody notices. That is why a notice claims it when the session opens, scoped to the repo you
are working in.

**How it is told**: *"what we learned today stays written without me doing anything, and tomorrow I am
billed for it."*

---

## The top layer: who watches the watchers

A harness without this layer is an alarm board nobody ever tested: every light off, and
you without knowing whether it is because there is no fire or because the bulbs burned out. **The test bench
is the smoke detector's test button** — someone presses it and confirms the beep still
sounds. A detector that does not beep when you test it is worse than having no detector, because it also gives you
peace of mind.

Up to here, each control checks the code. Now we go up a floor — the staircase has three
steps:

```
1. a control looks at the code              →  does this code meet the spec?
2. a second one looks at the first          →  does that control really block what it says it blocks?
3. a third one checks that the (2) exist    →  is there any control nobody is watching?
```

Step 3 is the one almost nobody builds, and it is the only one that catches the piece someone added without
saying so.

### The ones that test the controls

| Piece | What it checks |
|---|---|
| **the test bench** | **332 cases** that fire the real controls in an isolated environment: 235 on the 43 hooks (61 scenarios — one script is tested in several modes) and 97 on the 28 reviewers. Three kinds per control: *must block* · *must not block* · *must leave a record*, with **"came out clean without a record = failure"** wired in |
| **the live fire** | the same controls fired **inside the real tool**, not simulated. It includes a decoy: a control that should never trigger — if it triggers, the bench is matching things it should not, and then **all its greens are worth nothing** |
| **the vacuity audit** | catches the test case that passes because it tests nothing |
| **the silence audit** | catches the control that says nothing when it should say something |
| **the disk census** | walks the three folders where the hooks live and demands that each piece have cases. **It is the only one that looks at the disk** — the others compare against hand-written lists, so they only found what someone had already remembered to write down |

And an entry rule that closes the circle: **a new piece comes in with its test cases, or it does not
come in** — the pre-commit checks it. With **declared debt** for what comes in without them: today it is
**zero**. It started with 9 on the morning of 2026-08-25 and was empty that same afternoon; the file is left
empty on purpose, because it is the place where a new piece declares its debt, and its git history
is how long each one lasted. *A debt without a reason is a permission.*

### The ones that audit the whole harness

| Piece | What it measures |
|---|---|
| **the check-up** *(`harness-audit.js`)* | the harness's health in 7 categories, with a score |
| **the rules distiller** *(`rules-distill.js`)* | drift between the catalog of **344 rules with a stable ID** and the reviewers that apply them |
| **the context budget** *(`context-budget.js`)* | how many tokens the harness eats before you start working |
| **the server gate** *(`tycon-ci-gate.js`)* | the controls that **can** run on the server side, for the commit that arrived without going through a machine with the harness |

---

## The inventory, in numbers

**The three to tell** (nobody retains more than three): **58** what the spec caught before the
first line · **332** the cases that prove the controls work · **28** the reviewers that
look at your code before you do.

| | |
|---|---|
| SDD stages before the first line of code | **4** (the fifth is the code), with **3** decisions of yours |
| BMAD team that produces the specs | **21+ agents · 50+ workflows**, open source |
| Specialized reviewers | **28** |
| Hooks | **43** — 25 standalone + 15 of the pipeline + 4 of the clock, deduplicating one that exists in two places |
| Pipeline steps | **15**, with 3 points where you decide |
| Rules with a stable ID | **344** |
| Cases in the test bench | **332** (235 for hooks + 97 for reviewers) |
| Declared coverage debt | **0** |
| Guides | **45** |
| Own skills | **8**, on top of BMAD |
| Supported tools | **2** — Claude Code is the canonical one, Codex is translated and deployed by itself |

> 🔴 **These numbers are not written by hand.** They are printed by `node build/check-hook-coverage.js` (hooks and
> debt) and the count of the case files and the catalog. This document was written a first
> time copying them from the README, and **four came out wrong** — which is, ironically, principle 2 applied
> to itself: all three had a command that prints them and none was invoked. If you touch this
> table again, run the commands.

---

## Three ready-made scripts

### 30 seconds — for a technical peer

> *"We write the spec before the code, and the harness makes sure the code does not slip away from it.
> The trick is in how: every time we got burned, instead of noting it in a guide
> nobody rereads afterwards, we plugged it into a brake that fires by itself. There are more than forty. And none
> has to be remembered to be called — they fire when it is time, whether you like it or not."*

### 30 seconds — for someone on the business side

> *"You know that feeling of 'this already happened to us once' and tripping over it again anyway? Well, we
> cut that off. Every lesson that cost us dearly was turned into an automatic brake inside the
> tool: if the team goes off the road, something stops it first, without anyone having to be
> watching. And it starts before programming — first we write what has to be done and how it is verified, and
> only then is the code written."*

### 3 minutes

> *"I start with the floor, which is what makes everything else possible: we write the spec before the
> code. The spec rules, the code serves it, and verification is mechanical. How much does that pay off? In one
> project we spent three days without writing a line, and the team of agents
> caught 58 problems in the spec for us. Each one would have cost ten times more in the code and a hundred in
> production.*
>
> *And everything that comes after rests on three sentences. The first: there is no error more expensive than the one that
> does not raise an error. We had four stories invisible for two months because the header could not be
> read — it did not raise an error, the tools simply skipped them.*
>
> *The second: a control you have to remember to invoke does not run. Look how far it goes — the
> day we wrote the document that explains all this, the brake blocked us from saving the file.
> Why? Because the text describing which dangerous commands it blocks named one of those
> commands. The brake looks at the command, not the intent, and when in doubt it stops. It is annoying, and it is
> exactly what you want it to do.*
>
> *And the third: every control has another control watching it. There are 332 test cases that fire
> the real controls and check that they block what they say they block. A brake nobody tests is not
> a brake, it is a decoration.*
>
> *And with that, the day: you open the session and you have already been told what is wrong. You ask for a story and there are reviewers
> who look at it before you do. You touch code and it does not let you write it before the test. You commit and
> four things look at it. You merge and there the whole suite runs. And you close by showing that it works, not that it
> compiles."*

### 15 minutes — the walkthrough, with its why

One per moment, and each one is developed above:

```
Moment 0 · the phone off the hook — 9 missing controls with the repo up to date
Moment 1 · the smoke that came out green against code that never reached the server
Moment 2 · Spanish cannot be regexed: a model decides the lane, not an expression
Moment 3 · running 4 of 7 reviewers without warning: a program does the count
Moment 4 · the gate had a hole the size of the door: the console
Moment 5 · the whole suite without a filter freezes the machine
Moment 6 · the hooks written, documented, adopted… and never run
Moment 7 · the empty listing that proved nothing, and the duplicated run
Moment 8 · all the evidence in order, and no reviewer had looked at it
Moment 9 · the retrospective that depended on the model reaching the last step
```

**Every rule of the harness has its why written in its guide**, which is what you consult before
removing or relaxing anything.

And if the listener is from the business side and not from technology, the talk is already prepared and depersonalized, in
[docs/charla/](../docs/charla/README.md) (in Spanish; HTML pages you open in the browser from your copy of the harness, each with an ES | EN switch).

---

## What the harness does NOT do — the question that always follows

- **It does not decide for you.** You pick the work mode; you approve the plan of the delicate, and whoever the mode says approves a routine one; saving asks for your yes; and the rules
  the mining proposes are approved one at a time.
- **It does not guarantee the code is right.** It guarantees that what we learned the hard way is not
  forgotten again, and that when something goes wrong there is a trail of where it went.
- **It is not infallible, and that is measured.** There are controls whose report says they fail, and guides in the
  repo that are plans in progress, marked as such on purpose (the migration to the second
  tool is the biggest). The day this document was written, the handbrake **blocked
  its own writing**: the text describing which commands it blocks **named** one of them. The
  brake looks at the command, not the intent — and prefers the false positive. That is the trade-off the
  harness chose, in plain sight.
- **Almost every control has an off switch.** It is the most uncomfortable axis and the truest:
  there were **11 confirmed paths** to turn brakes off without leaving a trace — one of them, an `off` in a
  stray file that turned off two brakes, the second undocumented anywhere. They were audited and
  closed on 2026-08-25, each with its test case and with the earlier red verified by reverting
  the fix. Being able to tell it this way is, precisely, principle 3 at work.
- **It does not run on the server side, and that is a decision, not a debt.** The server gate is
  built and tested; it was decided not to adopt it because the four paths that would let a
  commit through without a control **do not happen today in the team**. If the team grows, it is switched on.

---

## If you take away only one thing

> **Here no rule depends on someone remembering it.**

Everything else —the ten moments, the 28 reviewers, the 332 test cases— is the proof of that
sentence.

---

## Glossary

| Term | What it is |
|---|---|
| **harness** | the layer that wraps the model and decides what it can and cannot do |
| **hook** | a script the harness fires by itself on an event; the system's reflexes |
| **gate** | a control that blocks · **meter**: a control that measures and bills later · **reviewer**: a model instance that audits code |
| **marker** | a state file that says "there is a story in progress, it is this one" |
| **AC** | acceptance criterion (*acceptance criteria*), in the given/when/then format |
| **header** (*frontmatter*) | the metadata block at the start of a story file |
| **lane** | the permission to edit code without a story on a fast path: the reason in one line and the list of files |
| **DoD** | *definition of done*: the explicit list of what "done" means for this story, written so a script can check each item |
| **drift** | when the code and the spec get out of sync |
| **SDD** | *spec-driven development*: the spec before the code, and the code serves it |
| **BMAD** | the agent framework that produces and maintains the specs |
| **coordinator session** | an agent session, not a person, that your team can use to approve routine work: at normal risk it opens the fast path (up to 5 files by default, and it lets you know) and signs the plan if the mode allows it and the automatic review said «aprobado» (approved). It also proposes the mode of each piece of work. The delicate things are always approved by you |
| **work mode** | the recipe of steps for a piece of work, which you pick with a click: Funcionalidad nueva (new feature), Mejora (improvement), Cambio chico (small change) or Urgencia (urgent), or one of your organization's |
| **fast path** | something small, without a story: the reason in one line and the list of files |
| **ADO** | Azure DevOps, where the work items live |
| **test bench** | the cases that fire the real controls to check that they block what they say |
| **smoke** | a minimal test against the really running system, not against the build |

---

## Where each thread continues

| If you want… | Go to |
|---|---|
| the story format that makes everything else verifiable | [story-format.en.md](../story-format.en.md) |
| when to invoke which BMAD agent, and which reviewer follows each one | [workflow-orchestration.en.md](workflow-orchestration.en.md) §6 |
| the why behind any rule | the guide that states it — index in [harness-pieces.en.md](harness-pieces.en.md) |
| the catalog of the 344 rules | [advisor-rules-catalog.md](advisor-rules-catalog.md) (in Spanish) |
| how the test bench works | [controls-bench.md](maintaining/controls-bench.md) (in Spanish) |
| why the server gate is built and not adopted | [ci-gate.en.md](ci-gate.en.md) |
| the material to tell it to others | [docs/charla/](../docs/charla/README.md) (in Spanish) |
