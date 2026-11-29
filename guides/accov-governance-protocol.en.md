# ACCOV-C7..C10 governance protocol — closing a story

In Spanish: [accov-governance-protocol.md](accov-governance-protocol.md).

> **Extracted from `tycon-ac-coverage-checker.md` on 2026-06-09**: these 4 rules are a story CLOSING protocol
> (self-audit, meta-audit, convergence, manual checklist forbidden), not AC↔code coverage checks. They lived inside the
> heaviest advisor of Step 5's hot path (~30 KB reread on EVERY iteration) even though they apply only once, when
> transitioning to `review`/`done`. Now the ORCHESTRATOR (tycon-pipeline, in «Probar en vivo» (live check) and
> «Preparar el pull request» (prepare the pull request)) reads this doc on demand at the close; the advisor keeps
> C1/C2/C3/C5/C4/W1/W2.
>
> The rule IDs do NOT change (ACCOV-C7..C10) — the catalog and the reports cite them the same.
>
> **Cut of 2026-09-16**: **C9 is retired** (the self-audit's meta-audit with a model) and **C8 becomes optional** (the
> hook does not block if it is missing; if it exists half done, it warns). C7 and C10 remain. Measured reason: zero
> ACCOV-C7..C10 findings in the 286 recorded, and since 2026-07-10 the per-AC matrix (DODRT-C6) crosses each criterion
> with a real run — what the meta-audit did by rereading the agent's prose.

### CRITICAL

**[ACCOV-C7] The agent hands the user a "manual checklist" when closing the story** (post-2026-05-20).

**Rule**: the pipeline's output when closing a story is the result of `npx playwright test` + `dotnet test`. **Zero
manual checklist for the user.**

If the agent hands the user a message like *"you can try X, Y, Z to check it is complete"*, **the pipeline failed** — it
means the agent declared done without having automated what it itself defined as the "well done" criterion. The user is
the **release approver**, NOT the manual QA. If the user has to open the browser to check something, the agent failed +
the pipeline failed.

**Why**: a story can close with its Playwright tests green and, even so, leave most of what the agent itself asks to
test unautomated. Whatever needs testing to call the story complete is exactly what the automatic Playwright has to
cover, without the user taking part.

**How it is detected** (combined heuristics):

1. **Heuristic 1 — keyword scan of the agent's final message**:
   If the agent's last output to the user (before declaring done) contains any of these patterns (they are matched in
   Spanish):
   - `"verificá X"`, `"probá X"`, `"asegurate de X"` (check X, try X, make sure of X)
   - `"checklist a probar"`, `"items a verificar"`, `"para que veas que..."` (checklist to test, items to check, so you
     see that...)
   - `"abrir el browser"`, `"hacer click en"`, `"navegar a"` (open the browser, click on, navigate to)
   - `"checkear visualmente"`, `"smoke manual"` (check visually, manual smoke)

   → CRITICAL.

2. **Heuristic 2 — gap between Playwright + manual instructions**:
   If the agent delivers DoD evidence that counts `N` Playwright tests AND also a narrative text with `M` items to test
   (M > 0), where `M` includes ASSERTS that are NOT in the `N` tests, → CRITICAL.

   The advisor maps the checklist's asserts (extracted from the agent's text) against the `expect(...)` and locator
   queries of each Playwright test. If `assert ∈ checklist ∧ assert ∉ playwright_tests` → finding.

3. **Heuristic 3 — coverage per interaction declared in Tasks**:
   Every user-visible interaction mentioned in the spec's `## Tasks / Subtasks` (verbs `click`, `escribir`,
   `seleccionar`, `cerrar`, `abrir`, `ver`, `filtrar`, `hover` — type, select, close, open, see, filter) must have a
   Playwright test that exercises it. If `interaction ∈ tasks ∧ interaction ∉ playwright_tests` → CRITICAL.

**Exception**: runtime coverage of a purely backend endpoint with no UI (e.g. a worker running in the background) that
requires DODRT-C1 curl but does NOT require Playwright (there is no user-visible interaction). That case uses DODRT-C1
directly with no extra Playwright.

**Expected output** (the advisor finds a checklist in the final message):

```
[ACCOV-C7] The agent handed the user a "checklist to test" of 13 items
manually, where only 5 are covered by the existing Playwright tests.
Items without coverage:
  - "ListadoToolbar shows a red dot on each item" → NOT in any expect()
  - "Click on ⓘ OR-186 shows IHC Instructions" → only OR-185 covered
  - "Filter input '185' → 1 row" → not asserted
  - ...
Action: add Playwright tests that cover those asserts. Do NOT transition
to done until each checklist item has its test exercising it.
```

---

### CRITICAL

**[ACCOV-C8] Pre-flight self-audit** (post-2026-05-20 · **optional since 2026-09-16**).

> **Optional since 2026-09-16.** The `on-pre-commit.js` hook **no longer blocks** if it is missing, and if it exists
> with too few sections it **warns without blocking**. If it exists, C10 (convergence) keeps running. Reason: it was the
> agent's prose about itself validated by regex, and the CI gate no longer counted it as evidence; what blocks the close
> is the per-AC matrix. What follows describes the format for whoever writes it.

**Rule (until 2026-09-16)**: before declaring a story `review` or `done`, the agent MUST produce a file
`.advisors/dod-runtime/<storyId>-self-audit.md` that EXPLICITLY lists the following. Without that file in the staged
diff, the `on-pre-commit.js` hook BLOCKED the commit.

> **Provenance**: **the agent** writes this artifact (unlike the real-run evidence `<storyId>-<ts>.md` /
> `<storyId>-e2e-gate-*.md`, which the scripts write and the `on-dod-evidence-guard.js` guard protects). The guard
> **exempts** `*-self-audit*.md` (fix 2026-06-14): it is a structured self-review, not a fakeable test verdict — its
> honesty was closed by ACCOV-C9 (meta-audit, retired 2026-09-16) + C10 (convergence), not by provenance. It does NOT
> require `touch`.

**Why**: each follow-up question from the user asking for confirmation uncovers new gaps (E2E not run, mocks-only, an AC
without Playwright, a manual checklist for the user, untested UI, etc.). Pattern: the agent declares done with premature
coverage and lets the user do the QA by asking. ACCOV-C8 forces a self-audit before declaring done, not after the user
asks.

**Mandatory structure of the self-audit** (the section headings are in Spanish, as the hook reads them):

```markdown
# Self-Audit Story <id>

**Timestamp**: <ISO 8601>
**Status target**: review | done
**Agent**: <model-id>

## 1. Cobertura por AC

For EACH AC declared in the spec's `## Acceptance Criteria`:

| AC | Implemented | Tests that cover it | Type (mock-only / runtime-real) | Gaps |
|----|--------------|---------------------|----------------------------------|------|
| #1 | ✓ code in X.tsx | T1 vitest, T2 Playwright | runtime-real (E2E without a mock endpoint) | none |
| #2 | ✓ ... | ... | ... | ... |
| #N | ✓ | ... | ... | ... |

## 2. Cobertura por interacción del UI

For EACH interaction listed in `## Tasks / Subtasks` (verbs: click, type, select, close, open, see, filter, hover):

| Interaction | Test that exercises it | Gaps |
|---|---|---|
| Click stage dropdown | T-Dropdown Playwright | none |
| Close Dialog X / ESC / click outside | T-Dialog-close-{X,ESC,backdrop} | none |
| ... | ... | ... |

## 3. Gaps conocidos NO cerrados

List ALL the gaps detected that are NOT closed in this iteration, with a concrete reason + a closing plan.

| Gap | Reason not closed | Plan |
|---|---|---|
| Real SignalR (not mock) | Requires WebSocket integration test setup | Story X.Y.Z follow-up |
| Real NFR2 backend | Requires a seed of 500 items in the DB | Story X.Y.Z |
| ... | ... | ... |

## 4. Verificación de no-regresión

- vitest full suite: <N>/<N> PASS
- xUnit full suite (unit + integration): <N>/<N> PASS
- type-check: green
- build: green
- Playwright: <N>/<N> PASS

## 5. Confianza del agente (escala 1-10)

<number> — <reason>. If <8, list what is MISSING to get to 10.
```

(The headings: 1. Coverage per AC · 2. Coverage per UI interaction · 3. Known gaps NOT closed · 4. Non-regression
check · 5. Agent's confidence, scale 1-10.)

**The advisor's anti-false-positive heuristics** (historical: the ACCOV-C9 meta-audit applied them, retired on
2026-09-16 — they only run if the dev asks for the meta-audit by hand; a §4 with «no re-corrí» (I did not re-run) asks
for no re-run outside the test-gate):

1. **Section 3 with "ninguno" (none) or empty + checklist > 5 items in section 2**: suspicious. The agent is NOT
   auditing — it is filling in. CRITICAL.
2. **Confidence >= 9 with gaps documented in section 3**: contradiction. CRITICAL — either move gaps to fixed or lower
   the confidence with a reason.
3. **An AC declared in the spec NOT mentioned in section 1**: CRITICAL.
4. **Section 4 says "no re-corrí" or "skipped"**: CRITICAL — re-run before declaring done.

**Anti-pattern when filling in the file**:

The agent MUST write the self-audit BEFORE proposing the final commit to the user. NOT after the user asks "are you
sure?". If halfway through writing the self-audit the agent notices a gap is serious (e.g. real SignalR mocked), it MUST
pause + report to the user + decide whether to fix or document it — not deliver and wait for the question.

**How the `on-pre-commit.js` hook enforces it**:

When it detects a frontmatter transition to `review`/`done` in the staged diff, it NOW checks 2 things
(post-2026-05-20):

a) `.advisors/dod-runtime/<storyId>-<timestamp>.md` exists (the original rule).
b) `.advisors/dod-runtime/<storyId>-self-audit.md` exists (new).

If (b) does NOT exist → since 2026-09-16 **it does not block** (it used to block).

If (b) exists but a mandatory section (1-5) is missing → since 2026-09-16 **it warns without blocking** (it used to
block).

---

### CRITICAL

**~~[ACCOV-C9] Mandatory meta-audit of the self-audit~~** (post-2026-05-20) — **RETIRED 2026-09-16**.

> **Retired on 2026-09-16**: it is no longer mandatory and the close does not run it. Zero findings in the 286
> recorded; and the hole it covered —gaps the agent does not list about itself— has been closed since 2026-07-10 by the
> per-AC matrix (an AC without a real run is red, whether the self-audit says so or not) plus C10. The text stays as
> history: it can be asked for by hand («meta-audit del self-audit») and the ID is not reused. How to measure whether
> it is needed again: `evidencia_rechazada_por_hook` on the dashboard and the matrix's `NOT-RUN`.

**Why**: an ACCOV-C8 self-audit with declared confidence and gaps can leave out other gaps the agent only recognizes
when asked again. Examples of what it leaves out:
- a new hook that was never smoke-tested;
- a hook that checks sections by regex but not the depth of their content;
- a "before the commit" rule that is cultural, not programmatic enforcement.

**Pattern**: the agent's self-audit has ITS OWN gaps (meta-gap). The agent CANNOT escape its own "this is finished"
bias. It needs an **external** auditor of the self-audit.

**Rule**: when the agent produces an ACCOV-C8 self-audit, this advisor (`tycon-ac-coverage-checker`) MUST run a
meta-pass:

1. **Cross-check AC vs self-audit §1**: each AC of the spec's `## Acceptance Criteria` → must be in the self-audit's
   §1 table. If missing → CRITICAL.

2. **Cross-check Tasks vs self-audit §2**: each interaction verb (`click`, `selecciona`, `escribe`, `cierra`, `filtra`,
   `hover`, etc.) in `## Tasks / Subtasks` → must be in the self-audit's §2. If missing → CRITICAL.

3. **Confidence vs gaps coherence**: if §5 declares confidence ≥ 9 AND §3 lists unclosed gaps → CONTRADICTION
   CRITICAL.

4. **Hook modification smoke test**: if the staged diff includes changes to `scripts/on-pre-commit.js` or
   `scripts/on-frontmatter-write.js` or any blocking harness PreToolUse hook → the self-audit's §3 or §4 MUST mention
   "smoke test of the new hook run" + covered cases (positive + negative). If not → CRITICAL.

5. **Infra changes coverage**: if the diff modifies an advisor markdown or a pipeline step file → the self-audit's §4
   MUST declare a verification of the change that was run (not just "ok, I wrote it"). If not → CRITICAL.

6. **"Ninguno" in §3 with a complex UI**: if §3 says "no gap" BUT the story has >5 new/modified UI files + >3
   UI-related ACs → automatic CRITICAL flag "self-audit suspected of being superficial".

7. **Gaps documented without a plan**: if §3 lists gaps but one of them has no concrete "Plan" (story id, schedule,
   closing condition) → WARNING.

**Expected output of the meta-audit**:

```
[ACCOV-C9] The self-audit's meta-audit detected:
  - §1 missing AC #4 (declared in the spec, not listed in the self-audit's AC table)
  - §2 missing interaction: "click Print list" mentioned in Task 7
    but not in the self-audit's §2 table
  - §3 vs §5 coherence: confidence 9/10 with gap "real SignalR transport not tested"
    → contradiction, lower to ≤7 or close the gap
  - §4 missing smoke test of the new hook (on-pre-commit.js was modified but
    the self-audit does not mention verifying the block)
```

**Exception**: if the self-audit explicitly declares `dod_meta_audit_exempt: true` + a concrete reason (e.g. "the story
is pure docs/config, there is no infra nor UI") → skip ACCOV-C9.

---

### CRITICAL

**[ACCOV-C10] Self-audit convergence between iterations** (post-2026-05-20).

**Why**: if the agent discovers new gaps EVERY TIME the user asks "absolutely sure?", it is necessary to know when the
cycle closes. It closes **when the self-audit converges** — when the set of gaps in iter N is a subset of the set of
iter N-1 (zero new). It is what the agent alone CANNOT detect (its own bias). The hook automates it.

**Rule**: the `review → done` transition requires the self-audit's CONVERGENCE.

**Algorithm**:

1. Each self-audit is saved as `<key>-self-audit-iter{N}.md` (the evidence key: the story's number, or
   `<topic>__<number>` if the number repeats in the repo — `pipeline.js evidence-key --story <path>`) with
   `iter: N` metadata in the frontmatter or as an explicit H1 heading.

2. The `on-pre-commit.js` hook, when it detects a transition to `done`:
   - Reads the last 2 self-audits (`iter-N` and `iter-{N-1}`).
   - Extracts the set of gaps from §3 (heading `## 3. Gaps conocidos`).
   - Extraction heuristic: each table row with a `Gap` column or each bullet point `- **<letter/name>**:` counts as a
     gap. Normalize by name (case-insensitive, trim).
   - Compares:
     - `gaps_N ⊆ gaps_{N-1}` (zero new, possibly closed some):
       → **CONVERGED**, allows `done`.
     - `gaps_N ⊃ gaps_{N-1}` (at least one new gap):
       → **NOT CONVERGED**, blocks `done` with detail.
     - `gaps_N == gaps_{N-1}` (same set):
       → **CONVERGED**, allows `done`.

3. Edge cases:
   - Only iter 1 exists (first self-audit): allows it if confidence ≥ 8/10 is declared in §5 + no critical gaps in §3
     (all with `non-blocking` in the impact column).
   - iter N exists but iter N-1 does not: probably renamed/skipped numbering. Look for the most recent previous one by
     the file's timestamp.

**Expected output of the hook when it does NOT converge**:

```
[ACCOV-C10] Self-audit NOT converged — new gaps in iter 7 vs iter 6:
  + Gap L: ACCOV-C9 itself not smoke-tested
  + Gap M: confidence threshold not parametrizable

Convergence requires: gaps_iter_N ⊆ gaps_iter_{N-1}. Action:
  (a) Close the new gaps in code before the next iter.
  (b) If the gaps are acceptable non-blocking, also add them to the previous
      iter + rewrite as the base + re-iter.
  (c) Transition to 'review' (not 'done') until convergence.
```

**Output when it converges**:

```
[ACCOV-C10] Self-audit CONVERGED — iter 7 with no new gaps vs iter 6.
Documented gaps (C, D, E, K): concrete plan Story <N.M>. Transition
to 'done' allowed.
```

**Exception**: stories with `dod_convergence_exempt: true` in the frontmatter + a reason (typical for urgent hotfixes
where gaps are accepted without convergence). It leaves a `had_convergence_exempt=true` log in the commit notes.

**Why this criterion ends the iterations**:

The user's "absolutely sure?" iterations produce information when they reveal undetected gaps. When the agent and the
user converge on the same set of gaps (adding no new ones), the marginal contribution of iterating more drops to zero —
the system is in epistemic equilibrium. ACCOV-C10 automates detecting that equilibrium.

---

**[ACCOV-C11] A freshness guard is not closed without seeing it green in a CLEAN checkout** (post-2026-08-25).

**Why**: a *freshness guard* is a control that stops an AC from passing by reading a snapshot of an old measurement. A
fix like that can be marked `disposition: fixed`, pass the D.i re-verification, the commit and the merge… and **break CI
on `main`**. The typical defect: to know whether the product changed since the measurement, the guard compares a
committed timestamp against `statSync(<product file>).mtimeMs`. On the machine where that was written it works —there
the mtime IS the edit's time—; **in any clean checkout the mtime is the time git wrote the file**, that is, always after
the measurement. The guard ALWAYS flags, without anyone having touched the product.

**Rule**: when a fix adds (or modifies) a control that compares *"what was measured"* against *"the product's state"*,
`disposition: fixed` requires having seen it **in a clean checkout or worktree**, in BOTH directions:

1. **green happy path** — a fresh clone, nobody touched anything, the control does NOT flag;
2. **red for the right reason** — the product is really changed and the control says so, citing the cause (not another
   assert of the same test falling for another reason).

(1) is the one that gets skipped: a control that was only tested where it was written is not tested.

🔴 **FORBIDDEN instrument**: the `mtime`/`birthtime` of a versioned file as a proxy for *"when the product changed"*.
That data does not survive a clone. **Valid instruments**: a hash of the CONTENT stamped by the measurement itself, or
the file's commit date (`git log -1 --format=%cI -- <path>`) **only** if the clone guarantees depth — with a shallow
clone it can come back empty and fall back to the mtime, which is the original defect with another face.

**Exception**: none. If it cannot be tested in a clean checkout, the finding is not closed as `fixed` — it is declared
**not verified**, with the reason.

**Why it is a rule and not an anecdote**: the pattern *"a notice that compares has to test its happy path"* can be
written in the project's memory and, even so, the fix gets written without applying it (`prevention_missed`). A note
that is remembered when convenient is not a control; this rule makes it verifiable at the close.

## 6. ACCOV-C5 precedent — an AC covered by a local measurement that does not travel (2026-09-06)

It applies to an AC that measures a property of a measurement run over a local population (`eval/mediciones/`,
`eval/corridas-sin-respaldo/`), **gitignored** — not runnable in CI nor on another machine —, with no row of its own in
`### Tests`. Without a written precedent, the closing reviewer accepts it by citing a previous run from memory and it
has to be argued from scratch at every checkpoint. Written here, the reviewer cites it and the dev recognizes it without
discussion.

**PREFERRED path — promote to a fixture what supports a signed verdict.** Before declaring the AC as
`runtime_not_verifiable`, consider promoting the population's pairs (spec + IR) to versioned fixtures (mold
`tests/roundtrip/fixtures/`): the measurement becomes re-runnable on any machine and can become a test — the waiver
disappears. Costs to weigh in each case: (a) maintenance — the archived IRs age (an IR can stop validating against the
current parser), and every promoted fixture enters the byte-by-byte signatures table or its declared exclusions
(`_byte-baseline-exclusiones.json` — staying out is a decision, not an oversight); (b) content — check that the pair
does not bring data that should not travel.

**EXCEPTION path — only when the promotion does not apply.** The AC can be closed as `runtime_not_verifiable` if the
four conditions are met, **together**:

1. The AC measures a property of a measurement run over a local, gitignored population.
2. There is generated evidence of that run (`resultados.md` with a declared population and numbers).
3. The mechanism the measurement exercises at population scale **is already covered by another T-ID with the real
   tools** (not mocked): the measurement is the «over a real population» variant, not the mechanism's only test.
4. An explicit waiver from the dev at the checkpoint — never automatic.

`covered_by:` in a `runtime_not_verifiable` AC has to be a **T-ID with an `@ac-N` tag**, never a file path:
`runtime-matrix.js` degrades a path to NOT-RUN instead of WAIVED-USER.

## 7. What expires a piece of evidence

An E2E gate or a smoke tests the code that was there when it ran. The per-AC matrix (`runtime-matrix.js`) does not
believe it if the code changed afterwards. To know it, the file's date is not enough: git rewrites it on every branch
change, even if the content stays the same. Nor is comparing the evidence's time with the commit's: the evidence is
taken before the commit that saves the code.

For each declared code file, the first one that applies decides (`lib/evidence-vs-commit.js`):

| Case | The evidence |
|---|---|
| The file's date is earlier than or equal to the evidence's time | Counts, without asking git |
| The file has uncommitted changes, staged too; it is not in git, it is marked so git does not look at it (`assume-unchanged`, `skip-worktree`), or git does not answer | Does not count |
| The evidence is not in any commit reachable from `HEAD` | Does not count: it may have tested another branch's code |
| Same repo: the file is equal in the evidence's commit and in `HEAD` | Counts, even if it changed and came back |
| Same repo: the file is different | Does not count, and the notice names the file and the commit |
| Another repo, evidence with an anchor: the `HEAD` file is equal to the one in the anchor's commit, or to the fingerprint if it was uncommitted | Counts |
| Another repo, evidence with an anchor: the file is different | Does not count, and the notice names the file and the commit |
| Another repo: the file's last commit is earlier than or equal to the evidence's | Counts |
| Another repo: the file's last commit is later, and a pull-request merge of this story, later than the evidence, brings the file as its branch had it at the evidence's time | Counts, and the matrix warns: the evidence is assumed to have run on that branch |
| Another repo: the file's last commit is later, without that merge | Does not count: across repos only times can be compared |
| Same repo or another: the file changed, it is a test and all its later changes are from another story | Counts, and the matrix warns |

What a test is is said by `isTestPath` from `lib/atdd-order.js`, with the helpers of a tests folder inside and the test
data outside. Which story a commit belongs to is read from the branch name, in the subject of its pull request's merge;
if it is not known, it expires: a direct commit, a squash, `Merged PR N: título`, a branch with no story or with two. A
change from another story in a test does not expire it, by the owner's decision, and it loosens the control on purpose:
a test that that story changed may no longer test the same thing. The same story fixing its test after the evidence does
expire it: that test was maybe green because it was wrong. A code change expires it, even if it comes along with a
test, except for the entry rule that follows.

### The story is closed with the code it entered main with

If a piece of evidence does not count because of the above, the matrix makes a second pass. There are five rules:

1. A story is finished if the code it entered `main` with is, by content, the one that was tested. It is judged against
   the entry commit, not against today's `main`.
2. If the story itself touched its code or its test after testing, the evidence expires.
3. What another story breaks later is reported by the nightly run, as a new breakage, without reopening the story.
4. Signatures and guards also need a nightly test: a `diarias` suite or a bench `cases/hooks` case, with the story's
   and the criterion's marks together. Sensitive is the same as for the save approval: the `SENSITIVE` list, and the
   code that loads a signatures or notices file.
5. The rest, with no nightly test, is accepted with the risk written: the matrix lists it in «Aceptado sin cobertura
   posterior» (accepted without later coverage).

**How the entry is recognized.** On `origin/main`'s first-parent line, what was tested is compared with the last commit
before the evidence: if it was already equal, the file «was already there». If not, with the first later commit that
changed the file: if it leaves other content, what was tested did not enter, even if it comes back later. Declared code
is needed, not counting tests nor `.json`, that entered after the evidence. Evidence taken after the entry is judged as
until now.

**Tests and what they load** are judged the same: someone else's change does not expire them, and one of its own
expires only that test's criteria. With batches that declare `files`, what belongs only to another batch does not
count.

**Whose a later merge is.** It is the story's own, and it expires, if the pull-request record says so, if its branch
names the story or if the subject of one of its commits names its number. A merge with no known story does not expire:
it is named in the notice, and if it was the story's own, rule 2 does not see it. The record is `<key>-pedidos.jsonl`,
in the evidence folder; it can be edited by hand, like a branch name, and that is why it is used only here, where it can
only expire too much.

The smoke and the gate record the anchor when they run, for each sibling repo: its commit and the fingerprint of up to
50 uncommitted files. The mirror's is the one that holds: the record and the gate travel with the code and get edited.
If its commit is not in the clone, or the sibling left no anchor, the evidence is read as one without an anchor.

A shallow clone is not compared: the notice says it could not compare against git. If the evidence expired, it is run
again. What reaches a commit already went through this same rule in the commit guard, with the uncommitted file: that is
why the evidence's commit is enough to judge it later.

The other conditions do not change: the mirror in `gates.log`, the disabled tests, the sealed output and the class of
the smoke's command. Evidence without a mirror does not count even if the file did not change.

The declared files are those of `files_to_create` and `files_to_modify`, written however they are: with quotes, with
comments with or without indentation, inline (also split over several lines) or at the same indentation as the key. An
inline list without its `]` is read up to the next key. The guards read only the usual form: reading more there would
loosen what they let through. The tests and smoke scripts the story declares are also looked at: they expire the
evidence like the code, except what was said above about a test changed by another story.

The matrix looks for each declared file in the story's repo, in the folder above, in each declared sibling and in its
copy of the story's branch, in that order and without repeating. It judges each copy it finds, with its own repo's
commit, and the first one that does not count decides. If the same path is in more than one place, the notice says in
which. A sibling with a copy on the story's branch (or, without a branch, with its number) is judged only in that copy:
the declared sibling is usually the shared clone, on `main` and without the story's code, and when it moves forward it
would expire the evidence without that code changing. Without a copy, the declared one is judged, and the notice says
what it was compared against and what was looked for. If its local `origin/main` changed the file in commits the
declared one does not have, that copy is old: it counts as not read, and the notice names the commit. Also if git does
not answer, because it is not known. Without `origin/main`, it is judged as it is.

A declared code file the matrix cannot read leaves it red: no evidence counts, even if the criteria are covered by
tests, because it is not known whether it changed. The notice names the path and the places where it looked for it. With
the story open, the way out is to fix the path if the file moved, create it or remove it from the list if it was to be
created, or bring the sibling up to date. In `done`, bring the sibling up to date or run the evidence again: the list is
not edited to turn it green. A file that is not code is not looked at, whether it is there or not.

### A criterion checked in staging

A test of the table with Level `staging` says its criterion is checked in staging, which has the code only after the
merge. Before `done`, if the criterion did not run, it stays «se comprueba en staging» (checked in staging, 🕓): it does
not block nor ask for a debt signature. To move to `done`, the `update-story-status` guard asks for a smoke of that
criterion run against staging: `smoke-run.sh <folder> <story> --acs N --environment staging -- <command against
staging>`. It asks for it even if there is a record of the green matrix, and even if the criterion ran somewhere else.
The environment only counts if this machine's mirror brings it. If staging fails, the story stays in `review` until the
smoke is green.

A story whose id does not fit the repo's story pattern (the default one is numbers: `8.12`, `3-4`) does not go through
the commit guard: neither the matrix nor the evidence are looked at. When one like that moves to `review` or `done`, the
guard warns, names the story and its id, and exits anyway: the notice does not block. For it to get in, the repo
declares its form in `stories.id_pattern` of `.tycon/advisors.yaml` and commits it.
