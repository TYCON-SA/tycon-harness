# Master catalog of TYCON advisor rules

In Spanish: [advisor-rules-catalog.md](advisor-rules-catalog.md). The harness's readers (`scripts/lib/rules-catalog.js` and the tools that use it) read only the Spanish catalog: this translation is for people, and a rule changes in the Spanish one first.

A single index of every rule the advisors can report. Each rule has a **stable ID** that is cited in each finding.

---

**Naming convention**: `<AREA>-<SEVERITY><NUM>`
- Core areas: `SEC` (security), `TEST` (tests coverage), `VAL` (story validator), `SPEC` (spec-first checker — detects scope creep between the story and the code), `SCOPE` (signed scope audit — compares the sprint PLAN against what the client SIGNED in the commercial proposal), and those of each section below. A pack's areas (for example `DOTNET`, `REACT`, `SIGNALR`, `XPAT`) are listed in that pack's catalog.
- ⚠️ **`SPEC` and `SCOPE` are not the same**: `SPEC-*` compares the **story against the code** (did we implement something no AC asks for?); `SCOPE-*` compares the **plan against what the client signed** (did we move, add or stop delivering something the client signed?). Different input, different owner, different moment.
- Severities: `C` (CRITICAL), `W` (WARNING)
- Sequential numbers per area+severity. IDs are **stable** — if a rule is retired, its ID is not reused.

**Golden rule**: no advisor should emit findings without citing a rule ID. If a finding has no ID, the advisor has a bug.

**The packs' catalogs.** The rules of a pack's reviewers (their prefixes, such as `DOTNET` or `AUTH`)
are in that pack's catalog, `packs/<pack>/guides/advisor-rules-catalog.md`, and arrive with it: the catalog's
readers (`scripts/lib/rules-catalog.js`) add to this one those of the packs the harness brings. What belongs to a stack and
serves a core reviewer goes in the pack's note for that reviewer (`packs/<pack>/reviewer-notes/`).

---

## How to read a finding

Each finding in the consolidated report has this format:

```
[<RULE-ID>] `<file>:<line>` <descripción>. Fix: <acción>.
```

(`<descripción>` is the description and `<acción>` the action.)

If you see something like `[SEC-C1] VoiceEndpoints.cs:47 callId interpolado raw...` (callId interpolated raw), you can:

1. Search for `SEC-C1` in this document → see the full rule with pattern and fix
2. Go to the matching advisor (`tycon-plugin-security-basics.md`) to see the detector's details
3. If you disagree with the rule, discuss the rule here — not case by case in each PR

---

## Story Validator — `tycon-story-validator`

Advisor file: `~/.claude/agent-skills/agents/tycon-story-validator.md`
Canonical format guide: `story-format.md` (Mary+GOLD).

### CRITICAL

| ID | Name | Typical fix |
|---|---|---|
| **VAL-C1** | A file/path referenced in "Que existe hoy" (what exists today) does NOT exist in the codebase | Fix the path in the story before moving to dev |
| **VAL-C2** | The plan's code asks for the configuration through a path the runtime does not offer (e.g. the framework's configuration object injected into a component whose container does not register it, or requested inside a factory of that container). Only with positive evidence that the runtime does not provide it: the active pack's note for the validator, the stack's guide, or the code that fixes what the container accepts (the repo not registering it by hand proves nothing) | Change the plan before implementing, to the fix the evidence gives. The detail of each stack (what it does not register and what the fix is) lives in its pack's note |
| **VAL-C3** | The plan's code depends on a host service the runtime does not provide. Only with the same evidence as VAL-C2 | Change the plan to the pattern the runtime supports before implementing |
| **VAL-C5** | A story marked `review` (or moving to `review` in the pipeline) has **open deferrals of the story itself** in code created/modified by the implementation. Patterns detected: `TODO(Story-{N}-deferral)`, `FIXME: Story {N}`, `HACK: Story {N}`, `[DEF-{N}-`, `DEFERRED-{N}`, `Story {N} deferred`, `pendiente Story {N}`. See `guides/definition-of-done.md` Gate 1. It also runs without a model (`runValidatorChecks` in `lib/story-checks.js`, agent-skills): in a re-loop, the validator is only not relaunched if this check comes out clean | 3 valid paths: (a) close the deferral (implement the pending work), (b) move it to a separate story with `depends_on: [{N}]`, (c) status stays `in-progress`, it does NOT advance to `review`. Marking `review` with open `Story-{N}-deferral` TODOs in its own code is forbidden |
| **VAL-C6** | A story with a `pipelines:` block declares a pipeline with `status: blocked` WITHOUT a non-empty `blocked_by`. Trace: stories delivered in batches where one batch was deferred without documenting the concrete cause (see story-format.md §1.1). It also runs without a model (`runValidatorChecks`), with the same condition for not relaunching the validator in a re-loop | Fill `blocked_by` with a concrete description of the block (e.g. `"Story <N.M> Task 5.5 backend — endpoint GET /api/ceibo/ordenes/{id}/arbol no mergeado"`, not merged). The values `"TBD"`, `"unknown"` or an empty string are NOT allowed |
| **VAL-C7** | Signed scope mismatch — the story declares `signed_for_sprint: N` in the frontmatter but `sprint: M` (M ≠ N) WITHOUT a `change_request_ref: CR-XXX` pointing to an approved CR in `specs/planning-artifacts/change-requests/`. Why: without this cross-check, an unauthorized sprint shift violates the signed proposal without anyone detecting it. See `guides/signed-scope-guardrails.md`. **Owner: `tycon-story-validator`** (per-story enforcement, inside the pipeline) · **Co-enforced: `tycon-signed-scope-audit`** (global enforcement over every story in the repo, in the on-demand audit). It is ONE rule with two enforcement points — the ID is not duplicated or renamed to `SCOPE-*` | 3 valid paths: (a) revert `sprint` to `signed_for_sprint`, (b) create `cr-NNN-*.md` with `status: approved` + decision_evidence + add `change_request_ref: CR-NNN` to the frontmatter, (c) add `signed_scope_notes: "razón"` (reason) if the divergence is legitimate without needing a CR (emits WARNING instead of CRITICAL — in the global audit that escape has its own ID, see the Signed Scope Audit section) |
| **VAL-C8** | A **backend** story (in any language: it names a server code file —a `.ts`/`.js` only with a server signal, such as `api/` or `server/`—, or the repo is a server project; a pack's note can set another form) without the mandatory "Patrón de referencia verificado" (verified reference pattern) section (§9.2 of `story-format.md`), **OR** the section cites `file:line` anchors that do not resolve (file missing from sibling repos / line out of range), **OR** the section is based on an unverified assumption (`asumo`, `probablemente`, `creo que`, `no pude confirmar` — I assume, probably, I think, I could not confirm), **OR** the "no aplica" (does not apply) claim brings no reason or search evidence. It checks presence + structural resolution — the deep semantic confirmation is done by `tycon-sibling-pattern-reviewer` (`XPAT-*`). Why: a story written and validated without citing or verifying the sibling pattern can propose the opposite fix to the real pattern of the sibling plugins. See `story-format.md` §9.2 + GOLD rule #9 | Add/fix the "Patrón de referencia verificado" section: cite the sibling pattern with `file:line` anchors or a `grep` that resolve and were opened/run — OR state explicitly "no aplica" with the concrete reason and evidence of having searched. Basing the section on a research agent's assumption is forbidden |
| **VAL-C9** | (2026-10-22) **The story touches deprecated code without a reason** — `files_to_modify` or `files_to_create` names a file the repo declares deprecated (the committed `deprecated` list of `.tycon/advisors.yaml`, or the `harness-deprecated:` mark in the file's header): a dead one (`dead`), always; a frozen one (`frozen`), if the story has no `deprecated_reason:` in the frontmatter. `pipeline.js validators` computes the data (`archivos_deprecados`) and the validator reports it. Why: old code nobody wants to delete yet is touched only to fix it and with the reason written. See `story-format.md` (`deprecated_reason:`) | Take the file out of the story, rely on the replacement, or (if it is frozen and has to be fixed) write `deprecated_reason:` with the reason |

### WARNING

| ID | Name | Typical fix |
|---|---|---|
| **VAL-W1** | Incomplete frontmatter (missing `epic`, `story`, `title`, `status`, `sprint`, `priority`, `approach`, `depends_on`) | Fill in the missing fields |
| **VAL-W2** | ACs not grouped with `### H3` | Group by area |
| **VAL-W3** | Tests table with names outside the organization's style (`test_names` rule: any, pascal or snake) or without a concrete expected result | Reformat the table |
| **VAL-W4** | The first task is not "Salvaguarda de BD/estado" (database/state safeguard) | Add the safeguard task or justify it |
| **VAL-W5** | Dev Agent Record missing in a ready-for-dev story | Add an empty placeholder |
| **VAL-W6** | A referenced method/line does NOT match in the file (empty grep) | Check whether it was renamed, update the reference |
| **VAL-W7** | A story with a `pipelines:` block has an AC declared in `## Acceptance Criteria` that does NOT appear in any `pipelines[].acs` or `pipelines[].acs_pending` (orphan AC). It amounts to "AC without an owner — some batch must declare it covered or explicitly pending" | Assign the AC to the matching pipeline. If it applies to none → check whether the AC is still valid or move it to a separate story |
| **VAL-W8** | The story covers a signed AC (heuristic: it cites a criterion of the proposal in the shape of `ac_ref_pattern` —by default `AC §18 #NN` or a «NUEVA V…» label in the title— OR it is named in a signed sprint gate) BUT does not declare `signed_for_sprint` in the frontmatter. **Single owner: `tycon-story-validator`** (per-story, inside the pipeline); `tycon-signed-scope-audit` does NOT enforce it — it only names it as a cross-reference (its §"Fuera del namespace SCOPE-*", outside the SCOPE-* namespace). Owner fixed 2026-08-22 | Backfill `signed_for_sprint` + `signed_ac_ref` with an exact quote of the signed proposal |
| **VAL-W9** | The story uses `P{n}` (n=2..8) in the body without qualifying it with `Pantalla` / `Etapa` (screen / stage) or replacing it with the name. Why: `P{n}` can have 2 signed readings that overlap (Screen vs Stage); the product's `prd.md` §Glossary documents them. It only applies in pre-implementation validation or to stories in `draft`/`ready-for-dev`/`in-progress` state; `done`/`review` stories are exempt (fix-forward). It excludes matches in the frontmatter, fenced code blocks, inline code, Notes/Changelog/History/Dev Agent Record sections, ranges (`P2-P8`), and matches already preceded by `Pantalla`/`Etapa` | Qualify with a prefix: `Pantalla P{n}` (UI view) or `Etapa P{n}` (operating pipeline), or replace it with the stage's name (`Recepción`, `Armado`, `Despacho`, … — reception, assembly, dispatch). See `prd.md` §Glossary and Numbering Conventions |
| **VAL-W10** | Two-way drift between `followup_of:` (declared in the child story) and `followed_up_by:` (declared in the parent story). 5 sub-cases: **(a)** the child declares `followup_of: [{id}]` but NO story with that id exists in the directory; **(b)** the child declares `followup_of: [{id}]` and the parent exists but does NOT have the child in its `followed_up_by:` (the typical case — the `tycon-story-followup-link` hook prevents it on creation, but it appears if `followup_of:` was edited after creation or if the reminder was skipped); **(c)** the parent has an entry in `followed_up_by: [{id}]` but the child does NOT declare the reciprocal in `followup_of:` (orphan back-link); **(d)** reciprocal entries exist but `type` or `summary` are out of sync between the two sides (single source of truth broken); **(e)** a `type:` that is not enumerated (valid: `fix`, `scope-change`, `recalibration`, `gap-fill`, `extension`). Convention `story-format.md` §1.2. Why: without a back-link in the parent, whoever opens a signed story does not know what changed after signing | 5 paths depending on the sub-case: **(a)** fix the id, or document the relationship in prose if the parent lives in another repo (the automatic back-link only covers the same dir); **(b)** edit the parent's frontmatter adding a reciprocal entry in `followed_up_by:` — automate with `tycon-backfill-followups.js --apply`; **(c)** decide: if the child is a follow-up → add `followup_of:` to the child, if NOT → remove the entry from the parent; **(d)** sync (the child is the source of truth — the parent only replicates the `type` and `summary` of the child's `followup_of:`); **(e)** use an enumerated type |
| **VAL-W11** | (2026-06-09 AC↔test contract) A numbered AC of `## Acceptance Criteria` without an assigned test in the `### Tests` table (`AC` column per story-format §6; free-text refs `(AC #N)` count in pre-format stories with a migration note) and without a deferral declared in `pipelines.X.acs_pending`. Caught in Step 1 — discovering it after implementation was ACCOV-C5, too late. Deterministic check: `pipeline.js mech-check` (parser `lib/story-checks.js`) | Add a row to the `### Tests` table with column AC={n}, or declare the AC in `pipelines.X.acs_pending` if it is deferred |
| **VAL-W12** | (2026-06-09) A `ready-for-dev` story without a "Lo que NO hay que hacer" (what NOT to do) heading with ≥1 bullet — the executor is left without scope guardrails and the spec-first-checker loses its anchor | Add the section with the story's concrete anti-goals |
| **VAL-W13** | (2026-06-09) A `ready-for-dev` story without a "Cómo verificar que funciona" (how to check it works) section with ≥1 copy-paste bash fenced block — the DoD runtime gate («Probar en vivo», live check) improvises curls instead of running the declared canonical commands | Add the section with the real verification commands (curl against DevHost, scoped npm test, etc.) |
| **VAL-W14** | The story cites `file:line` on a file that IT ITSELF is going to modify (it is in its File List/Tasks or in its diff). Any fix the story itself applies to that file shifts the lines it cites on itself (measured: one story went out of sync 3 times in one run, one of them CRITICAL in Step 1). It does not apply to files the story does not modify (there the line is stable) nor to quotes that already name the member. Owner: `tycon-story-validator`. | Cite the MEMBER (method/property/class) as a stable identity — «`ValidatePayload` in `Boundary/PluginBoundary.cs`» — with the line, if any, as a help and not as an authoritative reference (`story-format.md` §9 Dev Notes) |
| **VAL-W15** | (2026-09-17) **The story does not say what was implemented** — only after implementing: touched files the story does not declare (`files_to_create`/`files_to_modify`/File List), test counts that do not match the `### Tests` table or the code, checked or unchecked tasks that contradict what was done, or a Dev Agent Record that describes something else. Measured: it is what the validator finds most after implementing (37 times in the first round and 46 in the re-loops, over 30 days) and until this rule it had no identifier, so it did not reach `findings.json` or the pruning. Owner: `tycon-story-validator`. | Update the story so it says what was done (file list, tests table, tasks, Dev Agent Record) before moving to `review` |
| **VAL-W16** | (2026-10-14) **The AC shows a business user internal identifiers** — a screen AC promises to show `id…`, `…Id`, `instanceId` or row numbers without a readable piece of data next to it (name, description, date). Why: if the AC already defines the answer with internal identifiers, the screen shows them as they are and passes every control; it is only seen when someone from the business opens it. It does not flag an identifier the user knows and uses (a printed invoice number, a tax ID) nor an AC without a screen. It is not about format: it pauses step 1. Owner: `tycon-story-validator`. | Add to the AC the readable data that goes with each identifier, or say why the user does recognize it |
| **VAL-W17** | (2026-10-20) **A criterion asks for something the code already does** — before implementing, the validator searches per criterion (CodeGraph if there is an index; otherwise, a targeted search by the criterion's texts and names) whether that behavior already exists, whole or in part. It warns only with `file:line` and what it does there; without a quote, it does not warn. It does not flag what the story creates nor a criterion that changes something existing on purpose. Why: a story about something already done passes every control and a run is wasted; for example, a story that asks for a mark the tester's guide already shows. It is not about format: it pauses step 1. Owner: `tycon-story-validator`. | Decide whether the story stays the same, is adjusted (remove or rewrite the criterion) or is discarded |
| **VAL-W19** | **Two batches share files without saying what each one delivers alone** — before implementing, two unfinished batches name the same file (in the comments of `files_to_*`, their Tasks or their Dev Notes) and one of them has no `delivers:`. It does not flag a story that does not say which file goes in which batch, nor two batches with `delivers:`. Why: each batch adds a plan, reviewers, tests and signatures; a story split into two batches on the same screen cost two plans, two saves and two rounds of reviewers, and nobody could use the first without the second. It is not about format: it pauses step 1. Owner: `tycon-story-validator`. | Merge the batches into one if neither works alone; if they work alone, write `delivers:` in each one (`story-format.md` §1.1) |

---

## Story Adversarial Reviewer — `tycon-story-adversarial-reviewer`

Advisor file: `~/.claude/agent-skills/agents/tycon-story-adversarial-reviewer.md`

A read-only pass over a story already validated, before programming: what the validator does not see in the
content. It runs once per NORMAL-risk story (`pipeline.js story-review-gate`); whoever orchestrates fixes the
story and records it with `pipeline.js story-review-record`. No evidence, no finding.

### CRITICAL

| ID | Name | Typical fix |
|---|---|---|
| **SADV-C1** | (2026-10-21) **Two criteria that cannot both be true** — two criteria, a criterion and the Dev Notes, or the story and another it depends on, ask for opposite things. Evidence: the quote of both texts. Why: it is discovered while programming, when one of the two is already done. | Fix the story if the repo says which one wins; if not, a question to whoever approves |
| **SADV-C2** | (2026-10-21) **A piece of data the repo does not store** — the story takes as stored or existing a field, column, event, state value or endpoint that neither the architecture nor the code has. It is checked by searching for the data's name. Why: the owner's rule, the schema is not invented. | Fix the story with the real data, or ask whether it is created |
| **SADV-C3** | (2026-10-21) **A failure path without a criterion** — empty, no permission, timeout, a dependency down or repeated data that the story implies and does not cover. CRITICAL only if the behavior is not obvious and whoever programs would have to invent it; otherwise it goes as a WARNING. | Add the criterion and its test |

### WARNING

| ID | Name | Typical fix |
|---|---|---|
| **SADV-W1** | (2026-10-21) **An unmarked assumption** — the story takes something for granted without saying it or checking it («el usuario ya tiene sesión», «la lista nunca pasa de 50» — the user already has a session, the list never goes past 50). | Write the assumption in the Dev Notes, or check it |
| **SADV-W2** | (2026-10-21) **A criterion that cannot be seen failing** — it is met without anything observable changing. | Rewrite the criterion with a result a test can contradict |
| **SADV-W3** | (2026-11-30) **A criterion with two reasonable readings** — whoever programs could implement either one, and each gives different code. The finding carries both readings written out. It is a warning, not a block: the ambiguity is a question, and before programming it is fixed with one line. | Rewrite the criterion so it says which of the two is the one asked for |

---

## Signed Scope Audit — `tycon-signed-scope-audit`

Advisor file: `~/.claude/agent-skills/agents/tycon-signed-scope-audit.md`
Canonical guide: `guides/signed-scope-guardrails.md` (the 4 anti-regression mechanisms for what the client signed).

A **global, on-demand** audit (before a commercial demo, after a change to `sprint-plan.md`, at sprint kick-off): it compares the current sprint plan against the commercial proposal the client SIGNED. It does not run inside the story pipeline — the per-story one is `VAL-C7`, which this advisor **co-enforces** at repo level (see the `VAL-C7` row above; the ID is not duplicated in `SCOPE-*`).

### CRITICAL

| ID | Name | Typical fix |
|---|---|---|
| **SCOPE-C1** | A signed deliverable without any story covering it — for each sprint of the signed text (`pdftotext -layout` on `proposal_path`) the `deliverable_label` / `gate_label` blocks (by default `Entregable:` / `Gate de aceptación:`, deliverable / acceptance gate) and their `ac_ref_pattern` references are extracted; if a deliverable has NO story associated in `stories_dir` (neither by a `signed_ac_ref` citing the reference, nor by a title/ACs containing the anchor), the client signed something nobody is building. The match is **semantic, not literal**: a deliverable paraphrased in the story is NOT a finding; a missing deliverable with a similarly named story IS. Owner: `tycon-signed-scope-audit` | Declare the coverage in the `signed_ac_ref` of the story that already covers it, create the missing story, or —if the client accepted in writing not to deliver it— register the matching CR |
| **SCOPE-C2** | A `change_request_ref: CR-NNN` that points to a CR that is **missing, rejected or still undecided**. Finding if `change-requests/cr-NNN-*.md` (a) does not exist, (b) has `status:` ∈ {`rejected`, `superseded`}, (c) has `status: proposed` — the change was executed before the client's decision, (d) its `affected_stories:` does not include the story citing it, or (e) has a non-null `superseded_by:`. **The three invalid states (missing / rejected / pending) are equally CRITICAL**: citing an approved change that does not exist is as serious as citing none — in both cases the signed scope moved without backing, and no grey area is wanted. It resolves the advisor's historical contradiction, which said WARNING in its §3 and CRITICAL in its severity rules. Owner: `tycon-signed-scope-audit` | Point to the current CR, get the client's written approval, or revert `sprint` to `signed_for_sprint` meanwhile |
| **SCOPE-C3** | A CR with `status: approved` without verifiable evidence of the client's decision — `decision_evidence:` null, empty, or generic text without a verifiable reference (no date, no email subject, no file/attachment name); also `date_decided:` missing or earlier than `date_proposed:`. The paper says "approved" but it is a stamp we put on ourselves. Owner: `tycon-signed-scope-audit` | Attach the real evidence (subject + date of the client's email, or the signed file), or move the CR down to `proposed` until you have it |
| **SCOPE-C4** | A story that covers a signed deliverable of sprint N but was **created directly** in sprint M (M ≠ N), without declaring `signed_for_sprint` (if it did, it would be `VAL-C7`) and without a `change_request_ref` to an approved CR. The story did not *move*: it was born in the wrong sprint, so there is no `signed_for_sprint` contradicting anything and the per-story control sees nothing. Until 2026-08-21 this case only produced a backfill WARNING. **Mandatory anti-false-positive**: exclude internal splits (`X.Y.Z` whose parent `X.Y` declares `signed_for_sprint: N`), stories with a `followup_of:` to a signed parent, and test/coverage/refactor stories. Owner: `tycon-signed-scope-audit` | Backfill `signed_for_sprint` + `signed_ac_ref` and move the story to the signed sprint, or file the CR |
| **SCOPE-C5** | A verdict issued without having been able to read the signed inputs (self-check — it always runs and first). Finding if: the `proposal_path` does not resolve or is not readable; it is a PDF and `pdftotext` is missing or its output is 0 bytes; the extraction produced 0 sprints with `deliverable_label`/`gate_label`; or `stories_dir` has no story with a parseable frontmatter. **Why it is CRITICAL**: with 0 sprints extracted the cross-check returns 0 divergences and the verdict comes out PASS — the control that did not run looks identical to the control that came out clean, the failure mode the harness explicitly fights. When it fires, the mandatory verdict is **INCONCLUSO** (inconclusive), never PASS. Calibration: an already extracted `.txt` MEETS the check (the input is the text, not the format) — a chronic INCONCLUSO reads as "this tool does not work" and is worse than the false PASS. Owner: `tycon-signed-scope-audit` | Install `poppler` (`brew install poppler`), fix the `proposal_path`, or pass the already extracted text (`.txt`) |
| **SCOPE-C6** | The sources of the current plan contradict each other — a story's sprint comes out different depending on whether you read the `sprint:` frontmatter, the `## Sprint N` section of `sprint-plan.md`, or `sprint-status.yaml`. Without this rule the auditor silently picks a source and `VAL-C7`, `SCOPE-C1` and `SCOPE-C4` can give opposite verdicts depending on which file was consulted (`sprint-status.yaml` was declared as the advisor's input and was never opened). **Declared precedence**: the story's frontmatter rules — it is what the harness's tools read; the other sources are derived. Owner: `tycon-signed-scope-audit` | Sync `sprint-plan.md` / `sprint-status.yaml` with the frontmatter, or fix the frontmatter if that is the wrong one |

### WARNING

| ID | Name | Typical fix |
|---|---|---|
| **SCOPE-W1** | An added story that looks like new scope, not infrastructure — present in sprint N of the current plan, without matching any signed deliverable/gate of N (the complement of `SCOPE-C1`) and without infra signals in the frontmatter/title (`test`, `coverage`, `refactor`, `closure`, `chore`, `infra`, `spike`, `bugfix`, or `followup_of:` present → NOT a finding). Work showed up that the client did not sign and that is not internal plumbing either. Owner: `tycon-signed-scope-audit` | Register the CR (or the commercial note) that backs the feature, or reclassify it if it is infra |
| **SCOPE-W2** | A divergence justified only with `signed_scope_notes` — a story with `sprint` ≠ `signed_for_sprint`, without `change_request_ref`, **with** a non-empty `signed_scope_notes:`. It is the declared escape of `VAL-C7` (path (c) of its fix): it lowers the severity to WARNING, it does not silence it, so it stays auditable. Owner: `tycon-signed-scope-audit` | Nothing automatic — a human review item of the periodic audit. If the note turns out insufficient, it becomes a CR |
| **SCOPE-W3** | A `signed_ac_ref` that is not found in the signed document — normalize the quote (lowercase, collapse spaces, remove accents and `§`/`#`) and search for its anchors (the AC reference + ≥1 phrase of ≥3 words) in the proposal's extracted text; finding if there is no match, or if the AC reference exists but points to a sprint other than the declared `signed_for_sprint`. A cheap signal that the signed document changed or the quote was invented. Owner: `tycon-signed-scope-audit` | Fix the quote with the real text of the signed PDF (copy/paste from `pdftotext`) |
| **SCOPE-W4** | A scope change documented as a loose note in `sprint-plan.md` / `sprint-status.yaml`, without a formal CR — text that describes a scope move (`movid[ao] a Sprint`, `postergad[ao]`, `cambio de alcance`, `change request` — moved to sprint, postponed, scope change) that (a) names no `CR-NNN`, or (b) names one without a file in `change-requests/`. The change is "explained" where nobody audits it. Owner: `tycon-signed-scope-audit` | Create the formal entry in `change-requests/` with the template, and leave the `sprint-plan.md` note pointing to it |

**INFO level without a rule ID (on purpose)**: added stories that are infrastructure, test coverage, refactor or an internal split are legitimate and do NOT get an ID — the catalog only has `C` and `W` severities, and an INFO ID would be the first exception. They are listed as text without an ID in the report's ✅ OK section; their auditable value is the *must-not-flag* cases of `SCOPE-W1`.

**Outside the `SCOPE-*` namespace on purpose**: a story that covers a signed AC without declaring `signed_for_sprint` → `VAL-W8` (the validator's). Subtle changes INSIDE an AC (e.g. "200 OK with transactional persistence" downgraded to "200 OK") → **no rule covers them**; the cross-check is at scope/sprint level, not AC level, and `SCOPE-W3` only detects that the quote stopped existing, not that its content softened.

---

## Deferral Tracker — `tycon-deferral-tracker`

It closes the loop between what the story declared it defers (`acs_pending` / `tasks_pending` / `tests_pending` in the `pipelines:` block) and the concrete traceability in code + repo + engram. It runs in Step 5 of `tycon-pipeline`, in parallel with the other post-build advisors. Immediate CRITICAL — it blocks commit prep.

### CRITICAL

| ID | Name | Typical fix |
|---|---|---|
| **DEFTR-C1** | A story with a `pipelines:` block declares an AC/task/test as pending (`acs_pending`, `tasks_pending`, `tests_pending`) **but there is NOT a single open `DEF-{N.M}-...` debt of the story in the team's pending items (nor, for what was written before T-596, a `[DEF-{N.M}-...]` line in the frozen `tasks/todo.md`) NOR an engram observation with `type=decision` and keyword `Story {N.M}` that documents the block**. It amounts to "we deferred something and nobody wrote it in the agreed places — the debt is a ghost" | Write the debt through the door: `node scripts/tools/pending.js create --kind deuda --key DEF-{N.M}-{slug} --title … --detail "<concrete blocker + how to unblock>" --story {N.M}`. **And** save an engram observation `mem_save type=decision content="Story {N.M} — ..."`. At least 1 of 2. Both recommended |
| **DEFTR-C2** | `it.skip(...)`, `describe.skip(...)`, `xit(...)`, `[Fact(Skip="...")]`, `[Theory(Skip="...")]` in code modified/created by the implementation WITHOUT a comment right above with the pattern `TODO(Story-{N}-deferral: ...)` or `// DEFERRED Story {N} — ...`. It applies to the diff's test files. Trace: skipped tests without a documented reason pile up and nobody reactivates them | Add a comment right above the `skip` referencing the owner story + AC/Task + blocker. Example: `// TODO(Story-<N.M>-deferral: AC#7 ListadoEditor — blocked by backend Task 5.5)` |

### WARNING

| ID | Name | Typical fix |
|---|---|---|
| **DEFTR-W1** | A `TODO(Story-{N}-deferral)` without the expected canonical format. The full pattern is: `TODO(Story-{N.M}-deferral: AC#X \| Task y.z \| blocker: descripción concreta)` (concrete description). If the TODO exists but does not include `AC#`, `Task`, or `blocker:` → WARNING (the TODO is readable for a human but the advisor cannot correlate it with the story) | Complete the TODO with the 3 fields. If the story has no AC associated with the deferral, omit `AC#` and leave `Task y.z` + `blocker:` |
| **DEFTR-W2** | An engram observation documenting the deferral exists but the team's pending items do NOT have the debt. Both places are canonical: engram for retro/correlation, the pending items (the board) for the dev. If it is only in engram, the dev does not see it on the board | Also write the `DEF-{N.M}-...` debt with `scripts/tools/pending.js create --kind deuda` |
| **DEFTR-W3** | Deferral documentation in `tasks/todo.md`/engram mentions an AC/Task that is NOT declared in the frontmatter's `pipelines:` (reverse desync). Reverse cross-check: for each `[DEF-{N.M}-...]` in `tasks/todo.md` and for each engram obs `type=decision` with keyword `Story {N.M}`, check that it mentions some item of `acs_pending`/`tasks_pending`/`tests_pending` of the current `pipelines:` block | Sync the frontmatter — add the AC/Task to the matching `pipelines:` block, OR remove the entry from `tasks/todo.md`/engram if the deferral no longer applies |

---

## AC Coverage Checker — `tycon-ac-coverage-checker`

It cross-checks EACH AC + EACH Test declared in the `### Tests` table of a Mary+GOLD story against a concrete implementation in code. It closes the gap between "signed spec" and "merged code" that DoD Gate 2 §1-§5 + Gate 1 do not cover (they check structural things but NOT that each literal AC is implemented). It runs in Step 5 of `tycon-pipeline`, in parallel with the other post-build advisors. Immediate CRITICAL — it blocks commit prep if it finds ACs/Tests without evidence.

**Why**: a story can end up `done` with DoD Gate 2 and Gate 1 green and have ACs/Tests without implementation (an event that is not published, catalogs hard-coded instead of loaded from the API, a test with a placeholder id, a missing cross-tenant test, a debounce that is not real). Without this advisor, no other detects these gaps.

### CRITICAL

| ID | Name | Typical fix |
|---|---|---|
| **ACCOV-C1** | A test `T-N` declared in the story's `### Tests` table without a matching test in code. Heuristic: grep in the test files of any runner (`.test.*`, `.spec.*`, `Tests.cs`, `test_*.py`, `*_test.go`, `src/test/**`) for the test's name, whatever its style (`test_names` rule), for its tag, or for a substring of the descriptive title. Exception: if the story marks the test as `~~T37~~` or `[DEFERRED]` (strikethrough), skip it | Create the test with a name matching the declared `T-N`. If the test is deferred, mark strikethrough in the story + an entry in `tasks/todo.md` (falls under DEFTR-C1) |
| **ACCOV-C2** | An AC with a critical keyword declared in `## Acceptance Criteria` but without a grep-able implementation. The keyword table (below, the same as the reviewer's) covers published events, auditing, input validation, tenant filtering, catalogs loaded from the API, debounce and state transitions, with the forms of each stack | Implement the missing behavior. If the AC really does NOT require a grep-able implementation (a heuristic false positive), justify in the PR + explicit override |
| **ACCOV-C3** | A test marked as `[Fact]` or `it()` with a name matching an AC, but the body ONLY contains `Assert.NotNull` / `expect(x).toBeDefined()` without a semantic check of behavior. That is, the test exists in name but verifies nothing useful — it passes with any implementation, even an empty one | Add semantic assertions: `Equal(`, `Contains(`, `Verify(... Times.Once)`, `toEqual(`, `toHaveBeenCalledWith(` validating the behavior the AC expects |
| **ACCOV-C4** | (2026-05-13) `transition-to-done` mode: deferred-tracked items are NOT accepted as advisory when the story transitions to `done`. If there are open debts of the story in the pending items, active `[story-{N}-*]` tags in the frozen `tasks/todo.md` OR `pipelines.X` with `status != done` → it BLOCKS the transition. Why: the tests tracked as deferred that `review` mode marks advisory would move to `done` without being closed | Close all active deferrals before transitioning to `done`, OR ratify with an approved CR documented in engram + commit |
| **ACCOV-C1-EXT** | (2026-05-13) Required tests mentioned in the spec's **Task descriptions** without implementation. It extends ACCOV-C1 beyond the `### Tests` table — patterns: `"Test paridad ... vs ..."`, `"Test [nombre]"`, `"agregar test para"`, `"escribir test que verifique"`, `"verificar via test"`, `"covered by test"` (parity test, test [name], add a test for, write a test that checks, verify via test). Why: a test asked for only in a Task description (e.g. *"Test paridad PUT vs POST event-discriminator"*), and not in the `### Tests` table, escapes ACCOV-C1 | Implement the test mentioned in the Task description, OR move the test to the `### Tests` table for structured tracking |
| **ACCOV-C5** | (2026-05-20) An AC declared in `## Acceptance Criteria` without ANY T-ID assigned in the `### Tests` table. Why: if an AC is added to the story and the `### Tests` table is not updated, the orchestrator uses the table as a guide and that AC is left without E2E coverage | Add to the `### Tests` table a T-ID dedicated to the AC, citing `(AC #N)` in the "Resultado esperado" (expected result) column. Exception: if the AC literally says "(implementación deferida — sin test esperado)" (deferred implementation — no expected test), skip it **Written precedent (2026-09-06)**: an AC covered by a local measurement that does not travel → `accov-governance-protocol.md` §6 (promote it to a fixture first; the exception requires 4 conditions and the dev's waiver). |
| **ACCOV-C6** | (2026-05-20) An AC implemented only with MOCKED tests without a runtime equivalent. Why: with mocked tests (`vi.fn().mockResolvedValue(...)`) the real path (button → fetch → SQL) is never exercised, and an SQL bug (HTTP 500 because of missing columns) reaches prod | Add a Playwright E2E without `page.route()` of the involved endpoint + an xUnit integration test of the repo method (not just a mock). Exception: a story with `dod_runtime_exempt: true` in the frontmatter |
| **ACCOV-C7** | (2026-05-20) The agent hands the user a "manual checklist" when closing the story. The rule: the close's output is the result of `playwright test` + `dotnet test`, zero manual checklist. If the agent says "you can test X, Y, Z to verify", the pipeline failed — it declared done without automating what it itself defined as the "it is well done" criterion | Turn EACH item of the manual checklist into a Playwright/xUnit test. Every user-visible interaction mentioned in Tasks (click/type/select/see/filter/hover) must have a test that exercises it. Exception: runtime coverage of a purely backend endpoint without UI (uses DODRT-C1 + curl) |
| **ACCOV-C8** | (2026-05-20; **optional since 2026-09-16**: the hook no longer blocks if it is missing, and if it exists halfway it warns without blocking — what blocks the close is the matrix per AC) Self-audit `.advisors/dod-runtime/<storyId>-self-audit.md` when transitioning to `review`/`done`. The file must list (1) coverage per AC, (2) coverage per UI interaction, (3) unclosed gaps with a plan, (4) non-regression check, (5) confidence 1-10 with a reason. Today `on-pre-commit.js` does not block the commit over this file: if it is missing it says nothing, and if it exists without one of the five sections it warns | Generate the self-audit BEFORE proposing the final commit. Mandatory structure documented in the agent file. Anti-padding heuristic: §3 "none" + §2 with >5 items = suspicious (CRITICAL). Confidence ≥9 with documented gaps = contradiction (CRITICAL) |
| ~~ACCOV-C9~~ | ~~Meta-audit of the mandatory self-audit (2026-05-20)~~ | **RETIRED 2026-09-16.** Zero ACCOV-C7..C10 findings in the 286 recorded and earlier than the matrix per AC (DODRT-C6, 2026-07-10), which crosses each AC with a real run instead of rereading the agent's prose. `tycon-ac-coverage-checker` no longer runs it by default; it stays on demand. The ID is not reused. |
| **ACCOV-C10** | (2026-05-20) Convergence of the self-audit between iterations. The `review → done` transition requires CONVERGENCE: `gaps_iter_N ⊆ gaps_iter_{N-1}` (zero new gaps). If iter N discovers gaps iter N-1 did not have → it blocks done. Why: if each "are you really sure?" discovers new gaps, a criterion is needed that closes the cycle | Close new gaps in code before the next iter, OR if they are acceptable non-blocking, add them to the previous iter + rewrite as the base + re-iter. Edge: only iter 1 exists → allowed if confidence ≥8 + no critical gaps. Exception: `dod_convergence_exempt: true` + reason (typically an urgent hotfix) |
| **ACCOV-C11** | (2026-08-25) A fix that adds or modifies a **freshness guard** (a control that compares «what was measured» against «the product's state») marked `disposition: fixed` without having been seen in a CLEAN checkout/worktree, in both directions: happy path green (new clone, nobody touched anything → it does NOT accuse) and red for the right reason. 🔴 FORBIDDEN instrument: the `mtime`/`birthtime` of a versioned file as a proxy for «when the product changed» — in any clone that data is the checkout time. Why: a guard like that passes the whole pipeline (including the D.i re-verification) because on the dev's machine the mtime IS the edit; in CI it always accuses and blocks publishing | Stamp a hash of the CONTENT from the measurement itself and compare hashes, or the file's commit date (`git log -1 --format=%cI -- <path>`) only if the clone guarantees depth (with shallow it comes back empty and falls back to the mtime again). Test it in a clean worktree BEFORE closing. No exception: if it cannot be tested that way, the finding is NOT closed as `fixed` — it is declared unverified, with the reason. Detail: `accov-governance-protocol.md` |

### WARNING

| ID | Name | Typical fix |
|---|---|---|
| **ACCOV-W1** | An AC declared in `## Acceptance Criteria` that does not appear literally in any test of the repo (fuzzy search by 3 distinctive keywords of the AC). If fewer than 2 keywords match → WARNING (not CRITICAL because the heuristic is loose). Trace: an AC without test coverage can pass the ACCOV-C2 grep but has no test that regresses if it breaks in the future | Add a test covering the AC or add the AC to the `### Tests` table |
| **ACCOV-W2** | The story declares `pipelines:.X.acs: [N1, N2, ...]` as `done` but one of those ACs fails ACCOV-C1 or ACCOV-C2 → it raises the WARNING to CRITICAL. That is, declaring a pipeline `done` with ACs whose implementation fails the grep is blocking (not just informative) | Revert the pipeline to `pending` or `review` until ACCOV-C1/C2 are green, OR document an override in the commit + engram (rare — the ACCOV-C2 heuristic is robust) |

**ACCOV-C2 heuristic** (canonical table of keywords → expected grep; the keywords are the Spanish phrases the stories use, with their meaning):

| Keyword in the AC | Expected grep | Type |
|---|---|---|
| "se publica el evento ..." / "emite ..." / "broadcast" / "SignalR ... broadcast" (the event is published, emits) | the call that publishes with the cited event's name: `publish(`, `emit(`, `send(`, `BroadcastAsync(` / `SendAsync(` (SignalR), `socket.emit(` | backend |
| "registra en la auditoría" / "audit event" (records in the audit) | the call to the repo's audit service with the cited action (e.g. `LogAsync(` in .NET, `audit.log(`, `logger.audit(`) | backend |
| "valida ..." / "regla de validación" / "FluentValidation" / "validation rule" | the input request's validator: `AbstractValidator<` / `RuleFor` (.NET), a `zod` / `joi` / `pydantic` schema, `@Valid` annotations (Java) | backend |
| "filtra por tenant" / "aislado por tenant" / "TenantId" / "tenant scoping" (filters by tenant, isolated by tenant) | the tenant filter in the queries: `WHERE TenantId`, `.where(tenant_id=`, the ORM's scope | backend |
| "catálogo cargado desde la API" (catalog loaded from the API) | loading the catalog from the store or the service, not a list hard-coded in the code | frontend |
| "lista desplegable con el catálogo" (dropdown with the catalog) | the `<select>` (or the equivalent component) built on the loaded catalog, not fixed `<option>`s | frontend |
| "500ms debounce" / "anti doble click" / "anti double-click" | `setTimeout.*500`, a lock while the request lasts, or the repo's `debounce` function | frontend |
| "escucha el evento `x.actualizado`" (listens to the `x.actualizado` event) | the subscription with the event's name: `.on(`, `addEventListener(`, `subscribe(` | frontend |
| "la auditoría registra `{ACTION}` con el valor anterior y el nuevo" / "`oldValue` y `newValue`" (the audit records `{ACTION}` with the old and the new value) | the audit call with `{ACTION}` and both values (e.g. `LogAsync("{ACTION}"` with oldValue/newValue) | backend |
| "transición de estado" / "rechaza con 409" (state transition, rejects with 409) | the state change and the 409 response: `409`, `Conflict`, `HttpStatus.CONFLICT`, or the repo's conflict exception | backend |

Anti-patterns (what this advisor does NOT do):
- It does NOT run the tests (that is `tycon-plugin-tests-coverage`).
- It does NOT validate that the endpoint answers 200 (that is the DoD Gate 2 §1 smoke check).
- It does NOT write missing tests (it only reports).
- It does NOT understand code semantics — it is a grep heuristic. False positives are possible when the AC uses a non-canonical keyword.

---

## Pipeline Preflight (the pipeline's «Arranque» step) — `tycon-pipeline`

Step file: `~/.claude/agent-skills/skills/tycon-pipeline/steps/step-01-start.md`

Rules that run BEFORE starting the pipeline. Workflow guards, not code guards.

Canonical form: `pipeline.js start --story <spec> --repo <dir>` runs C0/C1/C2/C4/C5 (+C6/C7/C8/C9) in 1 command and pauses only on a cross-session conflict, a protected branch or an abandoned pipeline.

### CRITICAL

| ID | Name | Typical fix |
|---|---|---|
| **PIPE-C0** | The story already has an active pipeline in ANOTHER session (`marker.js find-by-story`) | Resume with `marker.js adopt-session <sid>` (recommended if the session is alive); `clear-session <sid>` if it died; intentional parallel documented in engram. DO NOT start the «Arranque» from scratch. |
| **PIPE-C1** | Protected branch detected (`main`/`master`/`production`/`prod`/`release`) | `git checkout -b feat/{story-id}-{slug}` before implementing. An override requires an explicit "continuar en main" (continue on main). |
| **PIPE-C5** (critical case) | `status: in-progress` in the frontmatter WITHOUT an active marker → abandoned pipeline (a previous session died without closing) | Pauses with 3 options: resume (engram summary + git status), reset to `ready-for-dev`, or cancel. |

### WARNING

| ID | Name | Fix |
|---|---|---|
| **PIPE-C2** | `.gitignore` does not contain `.advisors/` or `.dashboard/` | Auto-append to the repo's `.gitignore` (it does not ask — they are local pipeline artifacts) |
| **PIPE-C3** | Working tree not clean (uncommitted changes) | Optional, only with `--strict-working-tree`. Warn the user. |
| **PIPE-C4** | The pipeline's marker file could not be set (`marker.js set`) — the anti-bypass hooks are left blind | Warn and do NOT block; retry in Step 1. (Per-sessionId marker, 2026-05-15/17.) |
| **PIPE-C5** (normal case) | Updating `status:` to `in-progress` failed (frontmatter without a `status:` line, permissions) | Warn and do NOT block — the per-session marker is still in force; it only affects future cross-session detection. |
| **PIPE-C6** | Level 1 autonomous mode could not be activated (`marker.js set-autonomous`) — default ON since 2026-06-23 | Warn and do NOT block: it falls back to pure HITL. Opt-out: `--no-autonomous` / `TYCON_PIPELINE_NO_AUTONOMOUS=1`. |
| **PIPE-C7** | The repo HAS Playwright specs but did NOT declare its E2E gate in `.tycon/advisors.yaml` (discoverability 2026-06-23) | Warn at start (`pipeline.js start` emits `E2E-GAP`): declare `e2e.gate` + `frontend_dir` in `.tycon/advisors.yaml` — without that «Probar en vivo» (live check) cannot run the scoped E2E. |
| **PIPE-C9** | Expected tooling not available (codegraph / engram / workflow-tool / MCPs declared by the repo) | ALWAYS WARN (never degrade silently — rule TOOL.i) + the `raise_it` ladder: CLI through Bash if the binary is there, documented fallback if not. `workflow-tool` missing → ASK (the adversarial pass is lost). |
| **VAL-W18** | (2026-10-21) **The story's tests ask for something the project does not declare** — a program computes it, not the validator: `pipeline.js validators` returns `dependencias_de_pruebas` by comparing the declared tests and the story's text with the nearest `package.json` and `tsconfig.json` (`skills/tycon-pipeline/scripts/lib/test-deps.js`, table in `test-deps.json`). Today it looks at: vitest's coverage provider (the gate requires it, since it runs `vitest run --coverage`), `@playwright/test`, `@types/node` and `node` in `compilerOptions.types` for TypeScript tests that use Node, and the `@scope/name` packages the story names in its tests. It does not warn if the story puts that `package.json` in its files and names the package. An unreadable file comes out «no medido» (not measured), never an empty list. Why: a story built with new tests left three packages unchecked; the adversarial pass saw one on its own judgment. The pipeline adds it in step 1 (`steps/step-02-validate-story.md`), not a reviewer; it pauses like any WARNING. It becomes blocking when the dashboard shows it raises no false alarms. Owner: `pipeline.js validators` (program). | Add the package to `package.json` (or `node` to `compilerOptions.types`), or put that file in the story with the package named |
| **VAL-W21** | (2026-12-03) **The tests fake an outside service and none runs against the real one** — a program computes it, not the validator: `pipeline.js validators` returns it in `servicio_real` (`lib/story-checks.js`) and the «Validate the story» step adds it to its report, before coding. It reads the tests section: if some line fakes (mock, stub, fake, simulado…) an outside service (proveedor, third party, external, vendor, gateway…; a bare «provider» does not count, since it is almost always in-house plumbing) and none runs against the real one (sandbox or test keys; real, live or staging next to the outside service), it warns. Why: from a dev's friction report, a story with everything faked passed without anyone asking about the real service. It is a warning: the person decides. Measured on 3/12 over 5226 stories of the sibling repos: it fires on 38 (0.7 %) | A test against the real service or its sandbox (with its test keys), or a line `sin-servicio-real: <why>` in the story |
| **VAL-W20** | (2026-11-23) **The Archivos column names what is not declared code** — a program computes it, not the validator: `pipeline.js mech-check` (`lib/story-checks.js`), which runs with the reviewers, after coding (not when the story is validated), looks at the optional `Archivos` (files) column of the `### Tests` table (story-format §6) and warns if a cell names a file that is not in `files_to_modify` / `files_to_create` spelled the same, something that is not code, or a test. Why: the matrix expires each criterion's evidence by those names; a misspelled one leaves its criterion expiring with any change, and it is only seen at the close | Write the name the same as in the declared list, name the code the test exercises (not the test), or take it out of the cell |
| **DEPR-W1** | (2026-10-22) **What is alive names what is deprecated** — a program computes it: `pipeline.js mech-check` looks at each added line of a file that is NOT deprecated and warns if it imports, requires or writes a path that the `deprecated` list of `.tycon/advisors.yaml` declares deprecated (`skills/tycon-pipeline/scripts/lib/deprecated.js` → `vivoQueNombraDeprecado`), with the file, the line and the path. It is detected by name: an indirect use (dynamic registration, reflection) is not seen. Why: what is alive and leans on what is deprecated makes it impossible to delete. It does not block. Owner: `pipeline.js mech-check` (program). | Lean on the replacement the entry's reason gives, or decide with the person whether that part stops being deprecated |

### ADVISORY (never blocks)

| ID | Name | Action |
|---|---|---|
| **PIPE-C8** | The session's model and/or reasoning effort does not match the story's complexity (`pipeline.js model-hint`: LOW→balanced/`medium` · NORMAL→strong/`high` · heavy→strong/`xhigh`, the max level only if the organization declares it · `max` effort never automatic) | Suggest `/model` in 1 line (at most ONE announcement, effort only if the model already matches in the LOW/heavy band; in common NORMAL the default effort stays quiet). The user decides, the override is not re-discussed. (Model 2026-07-06; effort 2026-07-11.) |

---

## Security — `tycon-plugin-security-basics`

Advisor file: `~/.claude/agent-skills/agents/tycon-plugin-security-basics.md`

### CRITICAL

| ID | Name | Typical fix |
|---|---|---|
| **SEC-C1** | A URL or path built with an outside value without escaping it | Encode the value (`quote`, `encodeURIComponent`, `Uri.EscapeDataString`, `UriUtils.encodePathSegment`, `url.PathEscape`) and restrict the format in the route |
| **SEC-C2** | Secrets written in the code | Read them from the configuration or a secrets manager; remove the value from the history |
| **SEC-C3** | Unvalidated input on a route that writes | Validate against a schema or a type with required and format rules (Pydantic, Zod, FluentValidation, Bean Validation) and reject with 400 |
| **SEC-C4** | Sensitive data in the response, without an output object | Map to an output object with the explicit list of public fields |
| **SEC-C5** | User data in the logs | Log opaque identifiers, with structured parameters |
| **SEC-C6** | Cryptography misused | The language's secure generator (`secrets`, `crypto.randomBytes`, `RandomNumberGenerator`, `SecureRandom`, `crypto/rand`), Argon2id/bcrypt, GCM |
| **SEC-C7** | File access with an outside path | Resolve the absolute path and reject if it falls outside the allowed root |
| **SEC-C8** | A connection string written in the code | Read it from the configuration and pass it by injection or a connection factory |
| **SEC-C9** | A security configuration with a default value written in the code | Fail at startup if the key or credential is missing; never a default value that works. General mirror of AUTH-C6 |
| **SEC-C10** | A route that writes or reads sensitive data open to «every registered user» (its list of roles includes the general role, and then it equals «anyone authenticated») | Take the general role out of the list; a case that tests 403 for a user with only that role |
| **SEC-C11** | Input without a cap that is stored or that grows without pruning (a body read without a limit, a text field without a maximum length or with the server cap off, stored in a field without a cap; one row per save). By size or growth it is SEC-C11, not SEC-C3 | A size cap on the input (413), a maximum length per field, and prune or update instead of appending |
| **SEC-C12** | A user's credential returned as is (an output object with `token`/`rawToken`/`password`/`secret`/`apiKey`, typically in a GET) | Return only whether it exists, the last 4 characters or the expiry; the credential is used on the server side |

### WARNING

| ID | Name | Typical fix |
|---|---|---|
| **SEC-W1** | CORS too open (any origin together with credentials) | List the allowed origins |
| **SEC-W2** | SQL built by concatenating text, without parameters | A parameterized query (placeholders, `PreparedStatement`, the ORM's query builder) or the safe query library the repo declares |
| **SEC-W3** | Untyped deserialization outside a route that writes (on one that writes it is SEC-C3; CRITICAL if it is an object deserializer on outside data: `pickle`, `yaml.load`, `BinaryFormatter`) | A strict type or schema |
| **SEC-W4** | A webhook without verifying the provider's signature | Verify the signature with the provider's SDK or an HMAC against the secret from the configuration, with a constant-time comparison, before processing |
| **SEC-W5** | A webhook without duplicate control | Store the provider's event id (`event.id`, `MessageSid`, `X-GitHub-Delivery`) and skip the ones already seen before processing |
| **SEC-W6** | The webhook's credentials in the logs | Log only safe metadata (provider, event type, id, time); never the full body, the signature or authorization headers |
| **SEC-W8** | Text from a file EXTERNAL to the published code with the sanitizing applied only to «the message» | Sanitize **field by field** everything published from that source (reasons, titles, notes, not just the obvious field) with the repo's same sanitizer, and a case that loads each field with a marker |
| **SEC-W7** | A local service listening on all interfaces | Listen on `127.0.0.1` by default (it rises to CRITICAL if it exposes routes without authentication) |

---

## Tests Coverage — `tycon-plugin-tests-coverage`

Advisor file: `~/.claude/agent-skills/agents/tycon-plugin-tests-coverage.md`

### CRITICAL

| ID | Name | Typical fix |
|---|---|---|
| **TEST-C1** | Test suite in red | Fix the red tests before the commit |
| **TEST-C2** | A new public method with 0% coverage | Mock external dependencies, not the service |
| **TEST-C3** | `Map()` / endpoint without an auth metadata test | A reflection test on `Map()` |

### WARNING

| ID | Name | Typical fix |
|---|---|---|
| **TEST-W1** | AC without an associated test | Add a test or document the exception |
| **TEST-W2** | Coverage < 75% in a new file. 🔴 **2026-08-25 — the number was LYING in .NET**: `test-gate.sh` took the `max(line-rate)` per filename, and in C# each `async` method compiles to a SEPARATE class with the SAME filename. For a repository the tests mock, the "real" class only has the constructor (line-rate=1) and the state machines with the queries give 0 — the max() kept the 1. Measured against the real coverage of one of the team's products: one repository reported **100%** and its real value is **13.3%** (8 lines out of 60); 45 of its 187 files with data inflated by >5 points, the worst 86.7. Now the lines are SUMMED per filename inside each `coverage.cobertura.xml`, and the `max()` stays only BETWEEN different cobertura files (the case that max came to solve: an assembly that did not touch the file reports it at 0). It affects EVERY .NET repo of the team — the number goes down and that drop is the real one. Net: `skills/tycon-pipeline/scripts/tests/test-coverage-parser.js` | Add the missing tests |
| **TEST-W3** | Tests count < the one declared in the story | Implement the missing ones or fix the table |
| **TEST-W4** | Edge case/error path without a test | A test for the non-happy-path branches |
| **TEST-W8** | The test mocks the repository/the database and so NEVER exercises the real SQL comparison: the defect disguises itself as the condition the code detects («0 rows = it did not exist») and lives with green tests (case `DOTNET-W13`, 7 months in production). **No advisor enforces it today**: `tycon-plugin-dotnet-conventions` cites it as an angle of `DOTNET-W13` (2026-09-02); it is documented here so the citation is not left orphaned (`rules-distill`). W5–W7 do not exist: the citation chose the number and it is respected so as not to renumber. | An integration test against real SQL for each equality `WHERE` on `datetime2`/decimals, or an assert on the generated SQL — not a mock of the repository |
| **TEST-W9** | The test or the double builds BY HAND an object/state for which a real constructor exists in the repo (`build<X>Payload`, `create<X>`, or the very component the mock replaces) and does not use it: it may be testing a data shape or a behavior the real code does NOT produce. Two forms: a double that does not imitate the real behavior leaves a false AC green; and a guard that reads the payload in a shape the real constructor never builds — the test builds it by hand with the shape the guard expects, and the AC is never met in production. Without this rule only the adversarial pass caught it. **Owner: `tycon-plugin-tests-coverage`** (a warning, not a brake; semi-mechanical: existence and import of the constructor). | Have the test import and use the real constructor/component; if it cannot (heavy dependencies), say why next to the double |
| **TEST-W10** | A performance assert on an AGGREGATE across tables or environments: an integration test with `SET STATISTICS IO` (or equivalent) asserts a total or a sum that includes tables other than the one the change touches. The aggregate is a property of the plan the engine picks in each environment (version, statistics, seeded volume), not of the change (measured: the total of reads WENT UP in CI, 1,329→1,928, while the touched table went down just as on the dev's machine, 659→321). Owner: `tycon-plugin-tests-coverage` (it cites it since 2026-09-06). | Assert only the metric the change causes DIRECTLY (the touched table or operation); the aggregate is measured and REPORTED in the failure message for diagnosis, never asserted as a gate. |
| **TEST-W11** | Tests not measured: `tests-result.json` with `no_stack: true` (exit 3 of `test-gate.sh`): the gate recognizes no test tool in the repo and ran nothing. Without this rule, exit 3 read as TEST-C1 «artifact missing»: a false critical in a repo whose tests the gate does not know how to run. **Owner: `tycon-plugin-tests-coverage`** (a warning, not a brake; the marker's check stays «not measured» and the close says so). | Declare the repo's test command in the organization's site, Configuration tab → Your technology → How the tests are run (`stack.test_runners` of `team-repos.json`) |

---

## DoD Runtime Checker — `tycon-dod-runtime-checker`

(2026-05-13) It closes the gap between **"green build + green tests + green advisors"** and **"production-ready"**. The `definition-of-done.md` guide declares that *"Build verde NO alcanza"* (a green build is NOT enough) — this advisor enforces the runtime gates no other advisor covers. It runs **post-push, pre-`done`-transition** (NOT in the parallel Step 5 — separately).

**Why**: with every advisor green after the D.i loop, 3 real gaps can escape: a runtime smoke check NOT run, a post-push CI run NOT verified, a transaction with the data layer's connection inside NOT verified at runtime. This advisor covers those 3 gaps explicitly.

### CRITICAL

| ID | Name | Typical fix |
|---|---|---|
| **DODRT-C1** | Runtime smoke check missing — there is no evidence of a real curl against the local development server for the story's new endpoints/features. Heuristic: identify the new routes in the modified files according to the framework, look for `.advisors/pipeline-runs/story-{N}-*/smoke-check.md` with curl output + response code. If missing → CRITICAL | Bring up the local development server, run curl with the credential each new endpoint asks for, capture response code + parseable body, save it in `.advisors/pipeline-runs/story-{N}-*/smoke-check.md` |
| **DODRT-C2** | Post-push CI run not verified — commit pushed but there is no evidence that CI passed green. Heuristic: the branch's CI through the layer (`platform.js ci read`; the Azure DevOps command, in `guides/integrations/ado-in-the-core.md`) or `gh run list --commit <sha> --json conclusion`. If empty → CRITICAL (it may be a trigger path filter that does not include the changed files); if `failed` → CRITICAL | (a) check that the pipeline's trigger matches the diff's paths; (b) if it is the path filter, add a commit that touches a path in the filter to force the trigger; (c) re-run the advisor when CI finishes |
| **DODRT-C3** | Transactional patterns without runtime verification — the code wraps critical operations in a transaction (`TransactionScope`, `transaction.atomic`, `@Transactional`, `prisma.$transaction`…), but there is no test that forces an exception mid-transaction and verifies a full rollback. Heuristic: grep tx patterns in the modified files, cross-check with a feature test that forces an exception in the middle and verifies the state did not change | Add a test with a real transaction (an in-memory database or one in a container) that forces an exception mid-update and asserts the state did not change. Without this, the data layer's connection may not end up inside the transaction |
| **DODRT-C4** | (2026-05-20) An E2E declared in `pipelines.X.tests_done` fails the realness check of `tycon-e2e-realness-checker`. Heuristic: read the frontmatter's `pipelines:` block, for each E2E name in `tests_done`, locate the spec among the repo's end-to-end tests (those of the `tycon-e2e-realness-checker` trigger) and apply rules REAL-C1/C2/C3. If any spec fails → it blocks status→done. Structural defense against "green E2E declared as runtime coverage of a user-visible AC" when the spec is really an API-only stub or mocks the business backend. 🔴 **Pending (2026-08-21)**: the realness set was extended and this row —and this advisor's `.md`— still list the three original rules; it has to be extended to **the whole `REAL-C*` set**, otherwise the realness checker's new CRITICALs do not block `status→done` | Fix the spec according to the matching REAL-Cn finding: add real UI interaction + visual DOM asserts (REAL-C1), remove `page.route()` on business endpoints (REAL-C2), add visual asserts after the dev seam (REAL-C3). Or remove the fake E2E from `tests_done` and declare runtime coverage by other means |
| **DODRT-C5** | (2026-07-03) A UI story with a deferred E2E (`pipelines.X.tests_pending` with nonexistent `E2E-*`) + a per-AC DRIVEN smoke missing/partial/mocked, OR the orchestrator claimed "DoD complete/tested/verified/smoke passed" (or delivered a "how to test" guide as if it had run it) without a real run — anti pre-claim sub-check. It applies EVEN IF the status stays `in-progress` (WIP does not waive). Heuristic: the diff wires mounted UI components + `tests_pending` with `E2E-*` without a spec → it demands a real `.advisors/dod-runtime/<story>-ui-smoke-*.md` (live app + seeded data, not `page.route()`) asserting EACH UI AC; cross CLAIMED vs RUN | Run a Playwright script that drives the real app and asserts the N UI ACs (each modal/screen/RBAC/validation/visible state), capture evidence (AC→assertion mapping + screenshots). "Deferred E2E" and "WIP in-progress" do NOT waive. Never narrate verification without running it; the guides to the user label `✅ verificado-por-mí (evidencia)` (verified by me, evidence) vs `🔲 para-el-user` (for the user). Complements ACCOV-C7 |
| **DODRT-C6** | (2026-07-10) Runtime verification matrix per AC: a green `dod` proves the declared E2E spec ended in 0, NOT which ACs were exercised. Each AC needs evidence of EXECUTION (E2E gate with exit 0, or a smoke recorded through `smoke-run.sh`). Green only if every AC is RUNTIME or the rest is declared `runtime_not_verifiable:` and approved by the USER from their terminal | Run the ACs without evidence (real E2E/smoke) or declare them impossible with their `covered_by:` and ask the user for the TTY waiver. Script: `runtime-matrix.js` |
| **DODRT-C7** | The tester's manual test guide missing or unreadable for a story that can be operated by hand: the steps in plain language are missing (`<repo>/qa/<sid>-pasos.md`), there are ACs verified running without steps, there is software jargon, the readability review with an OK verdict is missing, declaring which user it is tested with is missing, or (since 2026-08-05) there are ACs whose HEADLINE in the guide would be the criterion's technical text — including those not verifiable through the app, which appear anyway and the tester reads. A description is only demanded when the AC cannot be understood alone (the same jargon detector decides it), so as not to ask for too much | Write the steps in plain Spanish (what to do / what you have to see), declare `Usuario:` per AC or `Usuario por defecto:` (user, default user), and run the readability pass. Script: `qa-guide.js --check` |
| **DODRT-C8** | (2026-08-05) **"Verified running" on an ACTION AC whose action never ran**: the AC describes something the user DOES (assign, confirm, create, send, start…) and the run only OBSERVED the screen — the E2E asserts the button is visible, the matrix gives it 🟢 RUNTIME and the action fails in the real app. Heuristic: a mutation verb in the AC's text + absence of (a) an E2E gate test titled `@mutates` with the AC's `@ac-N`, or (b) a smoke with a write method (`-X POST\|PUT\|PATCH\|DELETE`, `--data`). Verdict `RUNTIME-PARCIAL` (partial): it blocks just like NOT-RUN | Make the test RUN the action: an E2E test with `@mutates ... @ac-N` that really presses the button, or a smoke that writes through `smoke-run.sh`. If it is materially impossible, declare the AC in `runtime_not_verifiable:` with its `covered_by:` and have the user approve it. It requires the repo's E2E gate to write the `## Tests corridos` (tests run) section in its evidence. Escape hatch (leaves a trace): `TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK=1`, which is withdrawn on 2026-12-01: from that day it is ignored, and the normal way out is to run the action or, if the verb is not an action, `@runtime-exempt(DODRT-C8)`. **2026-08-25 — the verb is judged by CONTEXT, not by the list alone** (why: in a READ-ONLY feature the false positive leaves the pipeline WITHOUT a clean way out, because the three planned exits require declaring a mutation that does not happen). These neutralize it: IMMEDIATE negation (`no se descarta`, it is not discarded) and lookup (`resuelve en Parameters`, resolves in Parameters — only `resolver` with an `en/por/contra/desde` complement). Since 2026-10-07 also the conditional (`cada deploy borraría la columna`, each deploy would delete the column: it describes what would happen, not something the user does; the future `se creará`, it will be created, still fires) and the HTTP rejection (`se rechaza sin invocar el handler: 401`, it is rejected without invoking the handler — only `rechazar` with a 4xx code less than 45 characters away in the same sentence; `el supervisor rechaza la solicitud`, the supervisor rejects the request, still fires). Measured over 8336 local ACs: it removes 2, both of them rejections by a system. Since 2026-10-09, the «sin» (without) stuck to an infinitive of the list (`sus pruebas pasan sin editar`, its tests pass without editing; `reusa el servicio sin modificar sus contratos`, it reuses the service without modifying its contracts: they describe something that does NOT happen), unless the AC talks about repetition or duplication (`el mismo pedido 2x → 200 sin crear duplicado`, `llega de nuevo`, `nuevamente`, `upsert`… — the same request 2x without creating a duplicate, arrives again, again): there ONE signal is enough for it to keep firing. Measured over 11,888 criteria of 1,003 stories: 59 change. Accepted limit: two action criteria whose real verb is not on the list (`arrancar`, `agregar` — start, add) flagged only because of that «sin» and stop flagging; adding verbs to the list is measured separately. These do NOT neutralize it: a distant negation, nor a RE-RUN AC (`con la orden ya iniciada … NO crea un duplicado`, with the order already started … it does NOT create a duplicate — there the action DOES run, twice, and it is exactly where demanding the run is worth the most; it asks for repetition + duplication together). When the heuristic is still wrong —the verb NAMES an endpoint, a button or a permission and the AC checks that the action is BLOCKED: `los endpoints asignar / cerrar retornan 403` (the assign / close endpoints return 403)— the way out is to declare it IN THE AC: `@runtime-exempt(DODRT-C8): <motivo>` (reason). It fixes the CLASSIFICATION, NOT the verification (the AC still needs its run evidence). The reason is MANDATORY (without a reason it does not count and it warns), each use counted in the artifact and in warnings, and with ≥3 in the same story the artifact shouts. Measured over 1222 stories / 8864 ACs of the team: the context fix rescues 213 false positives with 0 new positives, and ~238 remain that only the declaration resolves |
| **DODRT-C9** | (2026-08-25) **Provenance of the smoke's target — "green against the laptop" indistinguishable from "green"**: the smoke runs against a local development server that serves a backend whose commit exists ONLY on that machine (the push never ran); the evidence says "green" without recording against what, and the endpoints answer 200 precisely because the code missing from the remote is on the disk — the front is promoted to main calling endpoints that do not exist in any possible deploy. DODRT-C2 does not cover it (its branch-aware waive applies to the own commit; here the hole is the DEPENDENT repo). Heuristic: smoke evidence in `.advisors/dod-runtime/` without a `## Target` block (URL + for each repo involved: path, SHA of the served HEAD, presence in `origin`) → C9 blind evidence; declared SHA NOT present in origin (verifiable with `git branch -r --contains <sha>` if the path exists) → C9; a `localhost` smoke of a frontend story without ANY backend repo declared → C9 incomplete provenance; path not verifiable on this machine → explicit WARNING, never silence. **Exception**: the story's own repo without commits yet (the first story of a freshly created repo) is valid provenance —what was tested is the story's diff, only on this disk— and is not C9; `smoke-run.sh` notes it by itself in the smoke's record (`target.estado: sin-commits`, without commits). A depended-on repo without commits is still C9. SINGLE criterion: "present in origin" (reachable from some ref of origin — a pushed feature not merged is NOT a finding); "ancestor of origin/main" stays informative. Declared limit: the block is written by the audited party (v2: the smoke-runner stamps the provenance by itself) | Add the `## Target` block to the evidence (`git rev-parse HEAD` + `git branch -r --contains <sha>` per repo involved); if the SHA is not in origin → push BEFORE closing the story. It complements the mechanical layer: the `unpushed-work-notice.js` hook (a notice at start/stop/push) + step 0.6 of `/tycon-merge-to-main` (a scan of the repo group in the preflight) |
| **DODRT-C10** | (2026-10-15) **A fabricated result — the test finds what the flow itself wrote**: an AC's evidence writes into the database (or a file, queue, state) the data the «Then» says the app produces and then checks it, without an action of the app in between. Seeding the «Given» and then exercising the app is NOT a finding; nor is an `INSERT` when the AC itself is about the database. It reads the smoke record, the saved outputs (`<clave>-smoke-outputs/`), the `.md`/`.sql`/scripts in the evidence folder and the Debug Log. **Honest limit**: it only sees what stayed in the evidence; an `INSERT` outside the wrapper leaves no trace (preventive and partial, like C9). Case: a review of another harness, 2026-10-15. | Exercise the app's action that produces the data (seed only the «Given»), or move the AC to `runtime_not_verifiable:` with `reason:` + `covered_by:` and the dev's signature from the terminal. |

### WARNING

| ID | Name | Typical fix |
|---|---|---|
| **DODRT-W1** | Smoke check run but without a structured capture in `.advisors/pipeline-runs/<story>/smoke-check.md` | Capture the curl outputs + response codes in a persistent file for regulatory audit (21 CFR Part 11 / ISO 15189 if it applies) |
| **DODRT-W2** | CI configured but the `paths:` triggers do not include the diff's files (probably the trigger does not fire) | Adjust `trigger.paths.include` in `azure-pipelines.yml` or `.github/workflows/*.yml` to cover the feature's paths |
| **DODRT-W3** | (2026-07-15) A smoke/script/E2E against staging/prod with the local server's route shape, when the deployment declares another one (a host or gateway prefix, a base path, an app name in the route). Heuristic: non-localhost URLs in the smoke evidence (`smoke-check.md`, scripts, E2E specs) compared with the shape the repo declares for the deployed environment (the deployment's, gateway's or proxy's configuration, the app's base path). Without a declared shape, there is no W3. Also the «endpoint broken in staging» diagnosis on an empty 404 when the same path works locally. | The URL with the deployment's shape. Each stack's shape arrives with its pack's note for this reviewer (`reviewer-notes/tycon-dod-runtime-checker.md`) |
| **DODRT-W4** | (2026-10-15) The expectation of a `"v":2` smoke with `acs` says nothing («ok», «funciona» — it works), does not talk about the «Then» of the AC it claims to cover, or the saved output does not show what the `pass_if` says. The wrapper demands the text before running; this rule judges whether it supports the AC. The reviewer's judgment, without a stable case in the bench yet. | Re-run with a `--pass-if` that names the AC's result, and review the command if the output does not show it. |

Anti-patterns (what this advisor does NOT do):
- It does NOT run the smoke check on its own (it only checks that it was done).
- It does NOT trigger the CI run (it only checks that it passed).
- It does NOT write the rollback tests (it only checks that they exist).

---

## Spec-First Checker — `tycon-spec-first-checker`

Advisor file: `~/.claude/agent-skills/agents/tycon-spec-first-checker.md`

It closes the **code → spec** loop by detecting undocumented scope creep between a Mary+GOLD story and the proposed or implemented diff. It runs in **two modes**: pre-coding (before each coding phase of Step 4 of `tycon-pipeline`) and post-implementation (parallel Step 5, and the **default** if the caller does not declare `phase`). Immediate CRITICAL — it blocks the coding phase or commit prep if it finds endpoints/components/contracts/filters/exceptions not described in the spec.

**Stack-agnostic**: it works for any organization and any language with Mary+GOLD stories. What each rule looks at (endpoint, component, contract, error, service, predicate, excluded test files) is recognized with the reviewer's «Patrones por familia de lenguaje» (patterns per language family) section: .NET, Node, Python, Go, Java and Kotlin, Ruby, PHP and the frontend (React, Vue, Svelte), plus the contracts and predicates of each. They are a guide for reading, not blind regexes; a language that is not there is read by analogy.

**Why**: the rule "spec-first: if something new comes up during implementation, update the story FIRST, then the code" can be broken several times within the same story (a forgotten wiring, a new error mapping, a tenant filter, a different response shape, new UI), and each time the user fixes it by hand. Without this advisor, no other detects the "code first, spec later" pattern.

### CRITICAL — blocks the coding phase / commit prep

| ID | Name | Typical fix |
|---|---|---|
| **SPEC-C1** | A new REST endpoint, registered by the server (`endpoints.MapGet(`, `[HttpGet]`, `app.get(`, `@app.get(`, `r.GET(`, `@GetMapping(`, `config/routes.rb`, `Route::get(`…) or called by the client (`fetch(`, `api.post(`…), that does NOT appear literally in the spec's `## Acceptance Criteria` or `### Archivos a crear/modificar` (files to create/modify). It counts whatever the type of the endpoint builder (the project's own or a platform's) | Update the spec's AC mentioning the endpoint (verb + route + response shape) BEFORE implementing. If the route was already documented and only the internal handler changed, OK |
| **SPEC-C2** | A new UI component file (`.tsx`, `.jsx`, `.vue` or `.svelte`) without an AC that mentions it; if it is exported from the feature's barrel, it is public and of higher risk | Add a reference to the component in the matching AC + `### Archivos a crear/modificar` before coding |
| **SPEC-C3** | A change of an existing endpoint's response shape: the output type or model (record, DTO, interface, pydantic `BaseModel`, `struct` with `json:` tags, serializer, API Resource…) adds/removes/renames fields relative to the shape declared in the spec | Update the AC section that describes the shape (e.g. AC #1 "preview endpoint shape") with the new list of fields BEFORE merging |
| **SPEC-C4** | ⚠️ **Scope NARROWED 2026-08-21 — the part about extra fields in a payload/event moved to `SPEC-W7`.** Today it covers ONLY the mechanical and objective half: the AC declares a compound condition with `AND` / `Y` / `+ además` / `adicionalmente` (and, besides, additionally) that combines ≥2 predicates and the code evaluates fewer predicates than declared (verifiable by counting predicates). Example: the AC says *"Si los hashes divergen → 409 **AND** the diff classifier finds at least one incompatible field"* (if the hashes diverge) — the code emits DIVERGENT_PAYLOAD whenever the hash diverges without checking the 2nd predicate. Before 2026-08-21 this rule also covered "an assertion/branch that assumes undeclared behavior" with extra fields in a payload; that half is a judgment call (its own fix admitted "OK") and today it is `SPEC-W7` | (a) update the spec to reflect the defensive decision (legitimate drift + Change Log entry), OR (b) update the code to implement the missing predicate — decide according to operational risk. With a comment in the code **AND** an entry in `## Change Log` it lowers to `SPEC-W4` (never to `SPEC-W2`) |
| **SPEC-C5** | A new exception or typed error (`class XxxException : Exception`, `class XxxError(Exception)`, `var ErrXxx = errors.New(`, `class XxxError < StandardError`…) or a new mapping of a concrete exception to a status code (a `catch`, `rescue` or handler of that exception) that does NOT appear in the spec's `### Errores` (errors) section. A bare status returned, without a named exception (`abort(404)`, `return Response(status=404)`, `head :not_found`), does not count | Add the exception type + the conditions that trigger it + the HTTP response mapping to the spec's `### Errores` BEFORE merging the code that throws it |
| **SPEC-C6** | A verdict issued without having been able to read the inputs (self-check: it ALWAYS runs and FIRST). The story does not resolve/cannot be read, its frontmatter does not close or does not expose `story:`/`status:` with the regex of `lint-story-frontmatter.js`, there is no `## Acceptance Criteria` with ≥1 numbered AC, or the diff/file list arrives empty. Without this rule, "the control did not run" and "the control came out clean" look identical (a false 🟢 OK), and an unreadable spec produces a shower of false CRITICALs | Mandatory verdict **INCONCLUSO** (inconclusive) naming which input was missing — never 🟢 OK, and no findings of the other rules are emitted. Fix: correct `story_path`, fix the frontmatter, or pass the real diff |
| **SPEC-C7** | A new hook, store action or service without a mention in the spec: a NON-component exported symbol added by the diff (an exported `use[A-Z]…` hook or composable, a new action of a store, a new service, which is each language's service class or module (`*Service`, `@Service`, `services/`), a new public method of a `*Service`/`*Orchestrator`) without a match in the story's body. `@Component`, `@Injectable()`, jobs and `*Handler`s do not count by themselves: only if the name or the folder say it is a service. It is the sin of `SPEC-C2` in the files where `C2` does not look. Example: a new `useColaDeArmadoSync` hook without an AC. **Tie-break**: a UI component (`.tsx`, `.jsx`, `.vue`, `.svelte`) → `SPEC-C2`; everything else → `SPEC-C7`, never both | Add the hook/action/service to the AC that justifies it + to `### Archivos a crear/modificar` BEFORE implementing it. Exclude: each family's test files (`__tests__/`, `*.test.ts`, `*Tests.cs`, `test_*.py`, `*_test.go`, `*_spec.rb`, `*Test.php`…), private/non-exported helpers, renames whose old name is in the spec |
| **SPEC-C8** | A new or changed INPUT contract without an AC: a **required** field (not nullable, no default) in the input of an ALREADY documented endpoint (a `*Request`/`*Command`/`*Input`/`*Payload` type, a route, query, header or body parameter, a new handler parameter, an object the client sends; per language in the reviewer's «Patrones por familia de lenguaje») that the AC does not mention. `SPEC-C3` only covers the OUTPUT; a contract has two halves and the input one is the one that **breaks the client** (adding a field to the response is additive, demanding a new field is breaking) | Update the endpoint's AC with the full input contract (fields + whether they are required) BEFORE coding the consumer. Exclude: optional/nullable/defaulted fields, and infrastructure fields the framework or the session context injects and that are already a repo convention (the tenant or the user taken from the session, the cancellation token) |
| **SPEC-C9** | A filter, scoping or business rule added to a query without an AC: a predicate **added by the diff** (the project's ORM or query builder: `.Where(`, `.filter(`, `.where(`, `->where(`, `WHERE` in text SQL…) on a visibility field (`TenantId`, `UserId`, `Estado`, `Activo`, `DeletedAt`, `IsDeleted`…) whose result reaches an HTTP response or the UI, without an AC that declares it — the user sees other data without anyone having approved it. Example: a `WHERE TenantId` security fix in a listing, without an AC | Add to the AC the visibility rule ("the listing excludes X", "the listing is limited to the user's tenant") BEFORE merging. If it is an urgent security fix, it goes in anyway but with an entry in `## Change Log` the same day. Exclude: predicates on the lookup's own PK (`Id == id`), filters in tests, pre-existing predicates only reordered |

### WARNING — does not block, report

| ID | Name | Typical fix |
|---|---|---|
| **SPEC-W1** | A code comment like `// TODO update spec`, `// spec-later`, `// post-spec`, `// FIXME: spec drift`, `// HACK: not in spec`, `// XXX: spec missing` | Update the spec with the declared decision + remove the TODO before marking `review`. It is honest declared drift but it needs action |
| **SPEC-W2** | The spec mentions an entity (`XxxModal`, `useXxxStore`, `GET /...`) that does NOT exist in code (the inverse gap of scope creep) | Implement the entity, OR remove the reference from the spec, OR add it to some pipeline's `tasks_pending`. Exclude: entities in `tasks_pending`/`acs_pending` (documented deferral) or in `### Lo que NO hay que hacer` (a cited anti-pattern) |
| **SPEC-W3** | An endpoint declares a response with a discriminated union (`status: 'A' \| 'B' \| 'C'`) AND the spec lists different behaviors per status value in different ACs AND the consumer component does NOT inspect the discriminator field (`response.status === '<value>'` / `switch`) — the UX declared in the spec becomes dead code. **Example**: a drawer that invokes `/reprint` but ignores `response.status` loses the in-memory PDF when the printer does not answer. | Add branching on `response.status` with a different UI per value (per the referenced AC). ALTERNATIVE: document in the AC that the component intentionally ignores the other statuses + a cross-reference to whoever does handle them |
| **SPEC-W4** | Documented defensive drift — a lowering of `SPEC-C4`. A finding that qualifies as `SPEC-C4` when **both** conditions hold: a comment in the code (same line or up to 3 above) that matches `// decisión defensiva` / `// más estricto que el spec` / `// spec drift:` (defensive decision, stricter than the spec), **AND** a matching entry in the story's `## Change Log`. With only one of the two it is still `SPEC-C4`. **Its own ID since 2026-08-21**: before, this lowering was reported as `SPEC-W2`, which is a different rule (inverse gap) — the collision made a `W2` mean two incompatible things and the usage count false | Nothing automatic — it is a human review item. If the reason does not convince, it becomes a spec change |
| **SPEC-W5** | The spec was edited together with the code, without a `## Change Log`: the story's `.md` is among the `modified_files` of the same diff that brings the code, the diff touches lines inside `## Acceptance Criteria`, and there is no new entry in `## Change Log`. It is the cheap footprint of "fitting the AC to the code already written" — the result looks identical to spec-first done right and it is the opposite. WARNING because the signal is indirect (the advisor has no git and cannot prove the order) | Add the entry to `## Change Log` saying which AC changed and why. If the change was born from the code, say so — it is information, not a fault. Exclude: changes only in `### Dev Notes`/`### Tests`/`## Dev Agent Record`/frontmatter, and stories created in the same diff |
| **SPEC-W6** | An exemption applied without a marker or a reason: a malformed exemption marker (without a rule ID, without a reason, or with a generic reason — `"no aplica"`, `"ok"`, `"ver arriba"`, does not apply, see above). The valid marker is `// @spec-first-exempt(SPEC-CN): <razón>` in the code or `spec_first_exempt:` in the story's frontmatter (a convention copied from `// @realness-exempt` of `tycon-e2e-realness-checker`). It exists because the advisor promised an "override with a documented reason" without saying **where** it is recorded: without a marker, any finding was discarded without a trace and Claude and Codex could decide differently while both passed the bench | Write the real reason in the marker, or let the finding come out. With a valid marker the original finding is suppressed and an informative `SPEC-W6` remains; with a malformed marker `SPEC-W6` comes out **and** the original finding. Without a marker, a finding CANNOT be discarded |
| **SPEC-W7** | Extra fields in a payload/event not declared in the AC: the code emits an event/payload whose list of fields exceeds the one listed literally in the AC (e.g.: an audit event with an extra `tenantId`/`sessionId`), **without** a compound condition involved (if there is one, it is `SPEC-C4`). **Split from `SPEC-C4` on 2026-08-21**: it is the judgment half of that rule, whose own fix text admitted that the right answer can be "OK" — a CRITICAL like that is not a severity, it is a question | If the fields are intentional, update the AC; if they are an internal detail, document it in `### Dev Notes` |

> **Numbering note (2026-08-21)**: the original proposal included a `SPEC-W7` for "a new dependency or setting without a mention in the spec". It was dropped (other controls already cover it) and the remaining WARNINGs were renumbered so as not to leave a gap — the extra-fields rule, proposed as `SPEC-W8`, was published as `SPEC-W7`. **There is no `SPEC-W8`.**

| Rule | What | State |
|---|---|---|
| ~~SPEC-W8~~ | ~~number proposed and never published~~ | **RETIRED 2026-08-21 — the number was burned when renumbering: the rule ended up as `SPEC-W7`. It is recorded here so that a reviewer that names it in a story note does not count as an orphan.** |

Anti-patterns (what this advisor does NOT do):

- It does NOT validate tests (that is `tycon-plugin-tests-coverage` + `tycon-ac-coverage-checker`).
- It does NOT validate mount/callsite wiring (that is `tycon-feature-wiring-checker`).
- It does NOT validate code conventions (that belongs to each stack's conventions reviewers).
- It does NOT block WARNINGs (`SPEC-W1..W7` are advisory).
- It does NOT rewrite the spec — it only reports gaps. The human dev/agent updates the story.
- It does NOT understand deep semantics — a grep heuristic + simple parsing. False positives are possible (synonyms, internal renames without a change of the public contract). The only override is the `SPEC-W6` marker; there is no other.
- It does NOT detect the mount of a component that ALREADY existed (`SPEC-C2` demands a NEW file) — that is `tycon-feature-wiring-checker`.
- It does NOT prove the real spec→code ORDER (it has no access to git): `SPEC-W5` detects only its footprint, and that is why it is a WARNING.
- It does NOT look at new dependencies or deployment settings — out of scope (other controls already cover them).

---

## Silent Failure Hunter — `tycon-silent-failure-hunter`

A conditional advisor, for any language. It hunts silent failures in the code that changed: errors that go by without anyone noticing. The rules are three ideas —**swallowed error**, **task launched without waiting** and **default value that covers a failure**— and the reviewer's text brings a table of typical forms per language (C#, TypeScript/JavaScript, Go, Rust, Python, Java/Kotlin, PHP, Ruby, Swift, C/C++ and bash). A language that is not in the table is reviewed by the three ideas. It tells apart the legitimate: tests that expect an error, the requested cancellation of a task, retries with backoff, event handlers of a desktop interface, cleanups that ignore an error on purpose. Inspired by ECC silent-failure-hunter, taken to any language.

**Trigger**: a diff with production code (any source of `code-files.js`, the extensions the organization adds in `stack.code_extensions`, and `.sh` scripts) whose added lines handle, discard or cover an error: each language's error-handling words (`try`/`catch`/`except`/`rescue`/`recover`/`if err != nil`/`async`/`await`…) and the forms that use none: discarding with `_` (`_ = f()`, `v, _ :=`), `void f()`, `contextlib.suppress`, `runCatching`, launching without waiting (`go f()`, `create_task`, `runAsync`, `GlobalScope.launch`, `Thread.new`), and in its language, Swift's `Task {`, Rust's (`unwrap_or_default`, `.ok()`, `let _ =`, `tokio::spawn`, `Err(_)`) and PHP's `@` (not in `.blade.php` templates or in documentation comments). A production `.sh` is enough by itself. Tests do not count.

### CRITICAL

| ID | Name | Typical fix |
|---|---|---|
| **SILENT-C1** | An error caught or discarded with nothing: an empty block (`catch { }`, `except: pass`), an error discarded or chained without a value that is used (`f rescue nil`, `.catch(() => {})`, `_ = f()` in Go, `let _ =` on a `Result`), `\|\| true` or `set +e` on a step that matters in a script | Log with context and decide: propagate, or return a default value the contract states explicitly |
| **SILENT-C2** | A block that catches the error (`catch`/`except`/`rescue`) and turns it into a normal value without logging or a written reason (`return null`/`[]`/`None`). The form chained to the call is W1 | Log with context; the default value only if the contract allows it, with a comment that says so |
| **SILENT-C3** | An error rethrown losing the original cause (in Python, only `from None` erases it: raising inside an `except` already chains it); `from None` is legitimate when the new error already names the cause | Chain the cause: C# `throw new X("…", ex)` or `throw;`; TS/JS `{ cause: e }`; Python `raise … from e`; Go `%w`; Java `new X("…", e)` |
| **SILENT-C4** | An asynchronous function whose error cannot reach anyone (`async void` outside an interface handler) | Make it return something that can be awaited (`async Task` instead of `async void`) and have the caller await it |
| **SILENT-C5** | A task launched without waiting on a path that matters (`_ = FooAsync()`, a promise without `await`, `forEach(async …)`, `asyncio.create_task` without keeping it, `go f()` without an error channel, `cmd &` without `wait`) | Await it and handle its error (`forEach(async …)` → `for … of` with `await` or `Promise.all`); if it has to run separately, wrap it so it logs (and counts) its failure |

### WARNING

| ID | Name | Typical fix |
|---|---|---|
| **SILENT-W1** | A default value chained to the call that fails, without logging (`.catch(() => [])`, `runCatching { … }.getOrNull()`, `.unwrap_or_default()`, `x rescue 0`) | Log before returning the value, or propagate |
| **SILENT-W2** | The error is logged and execution goes on as if nothing happened (log + `return null`/`[]`) | Write the contract («returns empty if it fails») in the function's documentation and add an alarm or metric; or propagate |
| **SILENT-W3** | An HTTP response used without looking at its status code (`GetAsync` without `EnsureSuccessStatusCode`, `fetch` without `res.ok`, `requests` without `raise_for_status()`) | Look at the status before using the body, or handle each case |
| **SILENT-W4** | A transaction without rollback in the error handling | Roll back and propagate, or the form that rolls back by itself (`TransactionScope`, `with conn:`, `defer tx.Rollback()`) |
| **SILENT-W5** | Outside data read without handling it coming in wrong (`JSON.parse` on `localStorage`, `fetch` or `postMessage`) | Catch the read error, log a short sample and return a defined value, or validate with a schema |
| **SILENT-W6** | An asynchronous event or message handler without its own error handling (SignalR `connection.on`, socket.io, `EventEmitter.on` with `async`): depending on the library, the failure is absorbed or becomes a rejection nobody attends, and the event is lost | Wrap the body so it logs the failure with the event's name (and counts it) |
| **SILENT-W7** | An OPERATION's failure collapses into a `bool`/`null` that the controller translates into ONE single response to the user, when the function internally tells apart ≥2 causes with their own name (different logs, errors or messages per branch). The code knew why it failed and threw the data away: the user reads «not found» on a concurrency conflict and the right hypothesis is discarded at a glance. The THREE conditions together — HTTP consumer + a single response + ≥2 causes —, and the questions (`Is*`/`Has*`/`Can*`/`Try*` with an out parameter) are left out by name and by shape: measured on a large .NET codebase, without the third condition one candidate comes out every twenty files, and with all three fewer than 4% of those remain (declared debt). Owner: `tycon-silent-failure-hunter`. | A result that says the cause (`enum`/record/sum type: `Updated`/`NotFound`/`Conflict`) and the controller translates each cause into its code and its message (409 on the real conflict) |

### Anti-patterns as an advisor (false positives NOT to flag)

- ❌ Do NOT flag an ignored error with its written reason (`catch { /* esperado: … */ }`, expected) — the comment IS the documentation.
- ❌ Do NOT flag tests that expect an error (`Assert.Throws<X>()`, `toThrow()`, `pytest.raises`, `assertThrows`).
- ❌ Do NOT flag the requested cancellation of a task (`OperationCanceledException` with the token cancelled, `asyncio.CancelledError` rethrown, `context.Canceled`).
- ❌ Do NOT flag a retry policy with backoff (Polly, `tenacity`) as long as the last failure ends up visible.
- ❌ Do NOT flag `async void` in an event handler of a desktop interface. In a service, a background worker or a server, yes.
- ❌ Do NOT flag in a script the cleanup that ignores an error on purpose (`rm -f tmp || true`), the question of whether something exists (`command -v x >/dev/null 2>&1`, `grep -q`), the «not found» or «different» that is the answer (`grep -c … || true`, `diff … || true`), nor a `2>/dev/null` on something whose exit code is looked at.
- ❌ Do NOT answer «clean» because the language is not in the table: it is reviewed by the three ideas.
- ❌ Do NOT invent fixes without knowing the function's contract. If you doubt the intent, mark it as "needs review", not as a concrete fix.

---

## LLM Cost Reviewer — `llm-cost-reviewer`

A conditional advisor for the cost of calls to language models (Anthropic, OpenAI, Voyage, Cohere, Google, OpenRouter, Bedrock, and libraries on top such as LangChain or LiteLLM), in any language. The reviewer's text brings a table per language (JS/TS, Python, Go, Java/Kotlin, C#, Ruby, Rust) with how each SDK is imported and how the output cap, the timeout and the retries are written; a language or an SDK that is not there is reviewed by each rule's idea. Trigger: a diff whose added lines import a model or embeddings SDK in any of those languages (or in the extensions the organization adds) or add a typical call (`messages.create`, `chat.completions.create`, `responses.create`, `embeddings.create`, `generateText`, `Messages.New`) or a direct call to a provider's API, or that touches an `llm/` or `embeddings/` folder at any level. Before flagging, the reviewer confirms that the call is to a model (`messages.create` is also Twilio's, Mailgun's or an ORM's). Once in the set, a change in any production source launches it again.

### CRITICAL — spending without a ceiling or failure without recovery

| ID | Name | Typical fix |
|---|---|---|
| **LLMCOST-C1** | A call to the model without a reasonable output cap | Without an output token cap, or at the model's maximum when the expected output is short: you pay for tokens nobody uses if the model rambles. Fix: a cap fitted to what is expected (reranking or classifying: 200-500; an analysis: 1000-2000) |
| **LLMCOST-C2** | Calls to the model in a loop without a cap | A loop or an asynchronous `map` over N elements without batching or limiting concurrency: 1000 elements = 1000 calls. Fix: batch elements in one call, or limit concurrency (`pLimit(10)`, `asyncio.Semaphore(10)`, `errgroup.SetLimit(10)`) |
| **LLMCOST-C3** | No shared cache on a deterministic operation | The same query from 50 users is paid 50 times. Fix: a cache keyed on the normalized input (plus whatever changes the result), with expiry, checked before calling the model |
| **LLMCOST-C4** | A call to the model without a timeout | The service can hang: without a timeout the call stays pending and exhausts the connections. Fix: an explicit timeout (30-60 s for a message, 10 s for embeddings) in each language's form |
| **LLMCOST-C5** | An endpoint that calls the model without a per-user limit | A user, on purpose or by accident, empties the month's quota. Fix: a per-user limit (10-50 calls per hour) |
| **LLMCOST-C6** | The provider's key written in the code or read from a file | It has to come from the environment or a secrets manager. Fix: read it from the environment and validate at startup that it is there. If it was committed, rotate it |

### WARNING — savings that are lost

| ID | Name | Typical fix |
|---|---|---|
| **LLMCOST-W1** | Prompt cache not turned on for a large system prompt (more than about 1024 tokens) | Cached tokens cost much less (90% less on Anthropic). Fix: turn on the provider's cache (`cache_control` on Anthropic; on others, the fixed part first) |
| **LLMCOST-W2** | Embeddings not batched | One text per call, N times. Fix: send the texts together up to the provider's maximum per call |
| **LLMCOST-W3** | A model more expensive than needed | A family's large model for reranking, extracting or classifying, which the small one solves at several times less. Fix: the small one for the simple things; the large one where reasoning is needed |
| **LLMCOST-W4** | No plan for a saturated service (529, 429, 503) | Without retries with backoff or a fallback, the function fails when the provider saturates. Fix: retries with exponential backoff (3 attempts) and, if needed, a fallback model; confirm how many times the SDK retries by itself |

---

## E2E Realness Checker — `tycon-e2e-realness-checker`

A stack-agnostic conditional advisor. It audits Playwright specs against "green" E2Es that do not exercise the real flow. Trigger: the diff touches an end-to-end test: `.spec.ts`, `.spec.tsx`, `.spec.js`, `.spec.mjs` or `.spec.cjs` under `e2e/` or `playwright/` (at any level) or under `.tycon/advisors.yaml → e2e.specs_dir`. Cypress ones are left out.

**Opt-out (hardened 2026-08-21)**: `// @realness-exempt(REAL-CN): <razón concreta>` (concrete reason) — **with the rule ID it exempts**. A valid marker suppresses THAT specific finding, never the whole file, and **the exemption stays recorded in the report** (`REAL-W3`). The old marker without a rule ID no longer suppresses anything. Valid scopes: `test()` (preferred), `describe()`, the file header (only with a `test()` or a reason that declares the full scope).

**Canonical definition of "visual assert"** (it applies to `C1`/`C3`/`C6`/`W7`): the matchers `toBeVisible|toBeHidden|toContainText|toHaveText|toHaveValue|toBeChecked|toBeEnabled|toBeDisabled` on a **locator**, discounting the smoke asserts (`body`/`html`/`head`/`*`). `toHaveClass`/`toHaveAttribute` do NOT count; `toHaveURL`/`toHaveTitle` are counted separately.

**Reserved, unpublished IDs**: `~~REAL-C5~~` (the "goto and nothing else" hole ended up inside the extended `REAL-C1`) · `~~REAL-W5~~` (spec against a fixed host/port — dropped, `DODRT-W3` already covers it). They are not reused.

### CRITICAL — blocks commit prep and status→done

| ID | Name | Typical fix |
|---|---|---|
| **REAL-C4** | A verdict issued without having been able to read the specs (self-check, it ALWAYS runs and FIRST) | No spec arrived (`changed_specs` empty without `flag_all`), a path does not resolve/cannot be read, the file has no parseable `test(`/`it(`, or `flag_all: true` with an empty `Glob`. Mandatory verdict **INCONCLUSO** (inconclusive), never GREEN, naming which input was missing. Fix: pass the diff's real list of specs, fix the path, or run with `flag_all` on a repo with `tests/e2e/`. Analogous to `SCOPE-C5` / `SPEC-C6` |
| **REAL-C1** | A spec that does not exercise the feature — 0 UI interactions **and** 0 feature visual asserts (**scope EXTENDED 2026-08-21**) | Before, it also required `api_requests > 0 \|\| page_goto == 0`; that clause let the purest case escape (a spec with `page.goto` and nothing else). Today the condition is only `ui_interactions == 0 && feature_visual_asserts == 0`: it covers the API-only stub, the decorative goto and the spec whose only assert is on `body`. URL asserts do not satisfy it. Fix: real UI interaction + `expect(<locator>).toBeVisible()`, move it to `tests/api/`, or a valid exemption marker |
| **REAL-C2** | A business backend with a FABRICATED response — `page.route(…, route.fulfill(…))` in the `test()` (**scope NARROWED 2026-08-21**) | Before, the algorithm counted **any** `page.route(` on a business pattern (a `route.continue()` spy fired CRITICAL); now it is only `fulfill`, and every other interception moved to `REAL-C7`. It invalidates end-to-end runtime: it checks that the frontend sends the request right, not that the backend answers, nor middleware/auth/tenant scoping. Fix: remove the `fulfill` and seed data with a helper that posts to the real backend |
| **REAL-C3** | A dev seam used without visual DOM asserts (**PROJECT-gated** since 2026-08-21) | It only runs if the repo declares `.tycon/advisors.yaml → e2e_realness.dev_seam_pattern` (before, the `window.__ceibo*Store` pattern was hard-coded: a published rule, dead by construction outside one project). When it does not apply **it is declared in the report**, it does not disappear. It also started demanding **feature** asserts (before, a `body.toBeVisible()` saved it). Fix: after each `page.evaluate` that opens a component, `expect(getByTestId(…)).toBeVisible()` + a content assert |
| **REAL-C6** | It interacts with the UI and checks nothing observable | `ui_interactions > 0 && feature_visual_asserts == 0 && url_asserts == 0`: it does the real clicks and then checks internal state (`page.evaluate`, `localStorage`, store) or nothing. If the button stops drawing the result, the test stays green. The mild case (only `toHaveURL`) has its own ID: `REAL-W7`. Fix: add at least one assert on the DOM the user would see |
| **REAL-C7** | A business backend intercepted by a means that is not `route.fulfill()` in the `test()` | `context.route(`/`browserContext.route(`, `page.routeFromHAR(`/`context.routeFromHAR(`, `fulfill` from `beforeEach`/`beforeAll`, `route.abort()` or `route.continue({…})` **with overrides**, or an `import` of `msw`/`@mswjs/`/`nock`/`fetch-mock`/`jest-fetch-mock` in `tests/e2e/`. The same sin as `C2` written another way — and `context.route()` is the form Playwright recommends for mocking a whole file. Exceptions: assets, telemetry and auth refresh, with an inline comment. Fix: the same as `REAL-C2` |
| **REAL-C8** | A spec that skips itself when the environment does not answer (`skip-on-not-ok`) | `test.skip(!res.ok(), …)`, `if (!res.ok()) test.skip(…)`, `test.skip(!process.env.X, …)` or an early `return` after a failed probe, **without** the fail-loud override of `guides/definition-of-done.md` §2 (an env var `<DOMAIN>_REQUIRED=1` that **throws** instead of skipping). A broken backend produces a "green" run — it was forbidden in prose in that guide and without any rule ID enforcing it. The **unconditional** `test.skip()` does NOT fall here: it is `DEFTR-C2`. Fix: implement the fail-loud override and set it in the dedicated CI |

### WARNING — does not block but requires a documented action

| ID | Name | Typical fix |
|---|---|---|
| **REAL-W1** | A spec mentions a user-visible AC in the describe/test name without `page.goto` | **Scope fixed 2026-08-21**: it is searched only in the **name** of `describe()`/`test()`, never in the body (the old regex looked at three different places depending on where it was read). A stack-agnostic canonical list; one client's listing of roles was removed and generalized to `ve el`/`ve la` (sees the). Extensible per repo with `e2e_realness.user_visible_keywords`. Fix: add `page.goto` or an exemption marker with a reason |
| **REAL-W2** | Timing-based asserts (`page.waitForTimeout(>=500)` ≥ 3 times) | Race conditions + slow CI. Fix: replace them with `await expect(...).toBeVisible({ timeout })` or `page.waitForResponse(...)` |
| **REAL-W3** | A recorded exemption, or an invalid exemption marker | **Two sides, both are reported.** (a) a well-formed marker → it suppresses THAT finding and stays listed with file, scope and reason; (b) an invalid marker → **a finding, and the original finding comes out anyway**: without a rule ID, an empty or generic reason (`TODO`, `n/a`, `ok`, `temporal`, `por ahora`, `ver arriba` — temporary, for now, see above), a scope larger than the reason justifies, or a dead exemption (the exempted rule would not have fired — a copy-paste footprint). Before this rule, a comment on line 1 turned off every rule in the file **without leaving a trace in the report**. Without a valid marker, a finding cannot be discarded. Fix: write the full marker in the matching block, or let the finding come out |
| **REAL-W4** | The exemption delegates the visual coverage to a spec that does not exist | A marker whose reason names another file/test (`covered in <path>`, `cubierto por <path>`, `E2E-<n>`) and that target does not exist, is itself API-only, or does not contain the cited test; also if it claims coverage "elsewhere" without naming where. It is a self-issued promise of coverage — the false green, moved from the spec to the comment. Fix: point to the real spec, or remove the exemption and write the assert here |
| **REAL-W6** | An E2E declared in `pipelines.X.tests_done` that does not appear among the audited specs | Requires `story_path`. For each declared E2E: it is not found among the repo's end-to-end tests, or it is found but it is not in the diff the story declares as this batch's delivery. It was an instruction in the orchestrator's prompt, without an ID and so not assertable. **Owner: `tycon-e2e-realness-checker`** (the spec is not there, in Step 5 on the diff) · **Co-enforced: `tycon-dod-runtime-checker`** through `DODRT-C4` (the spec is there and fails realness, at the `done` gate) — it is the same family with two enforcement points, the ID is not duplicated. Fix: deliver the spec, or remove it from `tests_done` and declare the coverage by other means |
| **REAL-W7** | Navigation asserted only by the URL | `ui_interactions > 0 && feature_visual_asserts == 0 && url_asserts > 0`. A route change is observable, but it does not prove the screen rendered. It is born from **splitting `REAL-C6`**: the internal lowering would have left an ID with two severities, impossible to assert in the bench. Fix: add an assert on an element of the destination screen besides the `toHaveURL` |

### ⚙️ The repo's config that GATES or LOOSENS these rules — `.tycon/advisors.yaml → e2e_realness`

> Documented here on **2026-08-25**. Until that date these three keys changed the
> behavior of CRITICAL rules and **`business_endpoint_excludes` was not listed anywhere**
> — neither in this catalog nor in the guides: only in the advisor's `.md`. A key that
> loosens two critical rules and is not published is indistinguishable from a back door:
> whoever uses it leaves no auditable trace, and whoever audits does not know it exists.

| Key | What it does to the rules | Direction |
|---|---|---|
| `dev_seam_pattern` | **GATE of `REAL-C3`.** Without the key, `REAL-C3` **does not run** (it is declared not applicable in the report, it does not silently disappear) | Missing = rule off |
| `business_endpoint_excludes` | **LOOSENS `REAL-C2` and `REAL-C7`.** It adds patterns to the canonical list of exclusions: an interception of an excluded endpoint stops being CRITICAL. The repo **can add exclusions, never remove them** — and an exclusion still needs its inline comment with the reason (without it, it is `REAL-W3`, not green) | Each entry **reduces** coverage |
| `user_visible_keywords` | **HARDENS `REAL-W1`.** It adds domain vocabulary to the canonical list | Each entry **increases** coverage |

**What to look at in a diff that touches this block**: `business_endpoint_excludes`
**growing** is the change that turns coverage off, and today nothing exercises it automatically — editing
`.tycon/advisors.yaml` selects no reviewer (it is hole C6 of the audit; a
`lint-config` is what would come to close it). Until it exists, it is human review.

### 🕳 Known gotcha, WITHOUT a rule ID: the assert that passes through state ANOTHER test left

**It has no ID on purpose**: it cannot be detected by reading the spec in isolation, which is all an
advisor sees. It is documented here because the `REAL-C*` set covers every other form of false green and
someone will look for this one in this table.

**Example**: a spec —"the card opens the
calendar"— asserts that the detail panel **disappears** when the calendar opens. The
calendar is really a MODAL drawn OVER the panel, so that assertion is false. And
it passes anyway: chained with the previous specs, an inherited case is left open that makes
the panel disappear for ANOTHER reason. Run in isolation, it fails.

**Why it is its own class.** The `REAL-C*` attack specs that do not exercise the feature (`C1`), a fabricated
backend (`C2`/`C7`), a dev seam without asserts (`C3`), interaction without an observable (`C6`/`W7`) and
self-skip on a broken environment (`C8`). Here the spec **does everything right**: it really interacts, asserts
something visible, mocks nothing. What is wrong is the REASON it passes — and that reason is not in
the file, it is in the test before. No static analysis sees it.

**Where it can be seen.** The merge gate runs the suite **chained**; the advisors pipeline
looks spec by spec. The signal is the DIFF between the two modes: a spec that passes chained and fails
isolated rests on someone else's state. It is more expensive than an advisor (it has to run twice) and that is
why it stays a proposal, not a rule.

**What to do meanwhile.** If an E2E touches shared state (a case, a conversation, a
session), have it **seed its own and clean it up**. And on a suspicious green, the cheap question is:
*does it pass if I run it alone?* — `npx playwright test <spec>` without the rest of the suite.

---

## i18n Hardcoded Text Reviewer — `i18n-hardcoded-text-reviewer`

A **PROJECT-gated** conditional advisor (not by diff). It audits user-visible text hard-coded (without going through i18n) in projects that declare it. **Activation**: the repo has `.tycon/advisors.yaml` with `i18n.required: true` **AND** the diff touches `.tsx/.ts/.jsx/.js/.cs`. It is the first advisor triggered by a *declared capability of the project* instead of by the diff's content — it generalizes "if the project requires i18n, do not let it slip again". **Scope: only what is NEW/modified in the diff, never the historical backlog** (that is the work of sweep stories, not of the gate). It reads `.tycon/advisors.yaml` for `hook`, `locales_glob`, `backend_required`, `audiences`, `shared_libs`. Per-line opt-out: `// @i18n-allow: <razón>` (reason). Why: without a gate, hard-coded texts pile up (measured in an audit: 512). Created 2026-06-01.

### CRITICAL — a new hard-coded primary visible label

| ID | Name | Typical fix |
|---|---|---|
| **I18N-C1** | A **new** visible label/title/button/placeholder without `t()` | Text in rendered JSX or a UI prop (`label`/`title`/`placeholder`/`heading`/`confirmLabel`/`subtitle`) added/modified by the diff, that does not go through the i18n hook. Fix: add the key to the catalog (`locales_glob`) and use `t('area.key')`. Exception: `// @i18n-allow: <razón>` |
| **I18N-C2** | A hard-coded map of visible labels | An object literal code→displayed name (`const STAGE_LABELS = { ARM: 'Armado' }`, `ETAPA_LABELS`, `ROL_LABELS`, `STATUS_LABELS`) introduced by the diff and rendered in the UI. It multiplies duplication (the same map ends up copied in N files). Fix: centralize it in the catalog + a helper that returns the i18n key (the `stageLabels.ts` pattern) |

### WARNING — secondary text / library / backend

| ID | Name | Typical fix |
|---|---|---|
| **I18N-W1** | A **new** toast/error/confirm/notification without `t()` | A user-facing message (`toast.success('...')`, `showToast`, `alert`, `window.confirm`, an error built for display, `addNotification`) added by the diff without i18n. Fix: an i18n key + `t(...)` |
| **I18N-W2** | User text in an agnostic shared library | A hard-coded visible string in a `shared_libs` path (e.g. `shared/ui`). Several apps consume the lib and it has no i18n of its own → it imposes a language on all of them. Fix: expose it as a translatable label prop with a default in the current language (the labels-as-props pattern); each app fills it with its `t()` |
| **I18N-W3** | A backend user-facing message without an audience criterion | Only if `backend_required: true`. A **new** `message` of `Ceibo*Exception`/`ProblemDetails.Detail`/`Results.BadRequest("...")`/`.WithMessage("...")` without going through the i18n mechanism, or with a language that does not respect `audiences` (an operator in EN, or a LIS in ES without a criterion). Fix: resolve it through the backend ADR's mechanism + the language according to the audience |
| **I18N-W4** | An i18n key added to a single locale (catalog drift) | The diff adds a key to a `locales_glob` file but not to the other locales (when there are >1) → "Missing key" at runtime for the missing language. Fix: add the key to every locale. Inert while there is only 1 locale |
| **I18N-W5** | Spanish text that is NOT neutral (voseo / Argentine regionalisms) | Only if `spanish_variant: neutral`. New user-facing text (JSX, UI prop, toast/error, an `es.json` value, a backend `message`) with River Plate forms: imperative voseo ("Ingresá", "Seleccioná", "Reintentá", "Marcá", "Cargá", "Describí", "Elegí"…), pronominal voseo/conjugation ("vos", "tenés", "podés", "querés", "hacés"…), regional vocabulary ("acá"→"aquí"). Fix: rewrite it neutral (the infinitive "Ingresar"/"Seleccionar", or "usted"/impersonal "Ingrese", "aquí"). 🔴 It needs judgment, NOT grep: `Mercadería`/`Categoría`/`Recepción`/`está`/`código`/`región` end in an accent and are NOT voseo — do not flag |

---

## Safety Guard — `safety-guard-pre.sh`

A `PreToolUse` hook with matcher `Bash|PowerShell` (Claude Code's PowerShell tool on Windows, 2026-10-04; each rule with its PowerShell form, same id). It blocks irreversible destructive commands. **It is not an advisor** (it does not analyze diffs or produce review findings) — it is a **real-time hook** that aborts the run with `exit 2` and a message on stderr. The rules are cited in the block's message. On by default; opt-out through `TYCON_SAFETY_GUARD=0`. Skipping it is the person's decision: they sign the emergency in their terminal, for that command; `TYCON_SAFETY_OFF=1` no longer turns anything off and no phrase in the chat opens it. See `guides/safety-guard.md` for detail.

### CRITICAL — Filesystem

| ID | Name | Typical fix |
|---|---|---|
| **FS-C1** | `sudo rm ...` | Diagnose the real permission issue; do not use sudo rm as a workaround |
| **FS-C2** | `rm -rf /` or variants with critical absolute paths | Specify the real path (`/tmp/foo`, `~/Downloads/bar`) |
| **FS-C3** | `rm -rf ~` / `rm -rf $HOME` | Specify a subpath under $HOME (`~/.cache/foo`) |
| **FS-C4** | `rm -rf .` / `rm -rf ..` (cwd or parent wipe) | Specify what to delete (`rm -rf node_modules`, `rm -rf bin obj`) |
| **FS-C5** | `chmod -R 777` / `chmod 777 /` | Diagnose who fails with permissions; give only what is needed (`chmod u+x`) |

### CRITICAL — Git

| ID | Name | Typical fix |
|---|---|---|
| **GIT-C1** | `git push --force` / `-f` / `--force-with-lease` to `main`/`master`/`dev`/`release/*` | For your own feature branch: `--force-with-lease` to that specific branch. For main: talk it over in the team |
| **GIT-C2** | `--no-verify` in `git commit`/`push`/`merge`/`rebase` (also with git options before the subcommand), `git commit -n`, and `core.hooksPath` pointed at another folder for that command | Fix what the hook reports. If the hook is broken, fix it, do not bypass it. See `git-commit-conventions.md` |
| **GIT-C3** | `git clean -fdx` (includes gitignored) | Without `-x`: `git clean -fd`. For a preview: `git clean -ndx` |
| **GIT-C6** | `git reset --hard` or `git stash` (also `clear` and `drop` without saying which) with uncommitted changes or something in the stack: they may belong to another session | A work-in-progress commit (`git add <tus archivos> && git commit -m "work in progress: <what>"`, your files), or `git stash push -m <etiqueta> -- <tus archivos>` (a label) |
| **GIT-C7** | Queuing or merging a GitHub pull request whose author is not on the team (`pull_requests.team_authors` of the profile): merging the pull request with its command, with or without `--auto`; `enqueuePullRequest`, `enablePullRequestAutoMerge` or `mergePullRequest` through the API; a merge on `pulls/<n>/merge`. Without knowing whose pull request it is, it blocks | The owner's signature (`escape:external-pr`) in the window, with a click or an «aprobado» (approved); never by delegation |
| **GIT-C8** | Changing where `origin` points with `git remote set-url origin <url>`, written alone and with the address in plain sight. Any other way of changing it is stopped by the console write guard | The owner's signature (`escape:origin-change`) in the window, with a click or an «aprobado» (approved), for the address the box shows; never by delegation |
| **GIT-C9** | Changing git's global configuration: a `git config --global` (or `git config set --global`) that writes, also `--unset`, `--add` or `--edit`. Written any other way (with a variable, a substitution or another command next to it), it stops without the window. Reading (`--get`, `--list`, `get`, `list`) and the repo's own configuration pass | The owner's signature (`escape:global-git-config`) in the window, with a click or an «aprobado» (approved), for the change the box shows; never by delegation. For one repo only, without `--global` |

### CRITICAL — Supply chain

| ID | Name | Typical fix |
|---|---|---|
| **SUP-C1** | `curl ... \| bash` / `wget ... \| sh` / `... \| zsh` | Download first (`curl -o /tmp/x.sh URL`), inspect, then `bash /tmp/x.sh` |
| **SUP-C2** | `eval $(curl ...)` / `eval $(wget ...)` | Same as SUP-C1 |

### CRITICAL — BMAD out of the harness version

| ID | Name | Typical fix |
|---|---|---|
| **BMAD-C1** | The BMAD 6 cleanup (`migrate_v6.py --clean` or abbreviated) in a repo with our stories, or in one that cannot be known | The harness sets up the repo, with no cleanup; if the person decides to clean up, they sign the emergency |
| **BMAD-C2** | The skills installer (`npx skills add\|update`) on BMAD | The harness hands out BMAD; to go back, delete the real folder and the harness restores the link |
| **BMAD-C3** | The BMAD installer (`npx bmad-method`), except its help or its version | Same as BMAD-C2 |

### CRITICAL — Accidental publishing

| ID | Name | Typical fix |
|---|---|---|
| **PUB-C1** | `npm publish` | If it was intentional, the person signs the emergency in their terminal, with the notice's number, and the command is repeated as is. Check that the package contains no secrets |
| **PUB-C2** | `yarn publish` | Same as PUB-C1 |
| **PUB-C3** | `dotnet nuget push` | Only the CI/release pipeline should push NuGet. If manual on purpose: override + check the `.nupkg` |

### CRITICAL — SQL

| ID | Name | Typical fix |
|---|---|---|
| **SQL-C1** | `DROP DATABASE` | If you REALLY need to recreate it (typically `*_DEV`): override + restore a backup |
| **SQL-C2** | An inline `DROP TABLE` (not in a `.sql` migration) | Create a new migration with `tycon-new-migration`. For exploratory work on `*_DEV`: override |

### CRITICAL — Secret reading

| ID | Name | Typical fix |
|---|---|---|
| **SEC-C1** *(safety-guard)* | `cat ~/.ssh/...` / `cat .../.aws/credentials` | To check existence: `ls -la ~/.ssh/`. For the content: a wrapper that does not expose it |
| **SEC-C2** *(safety-guard)* | `cat .env` / `cat .env.*` / `less .env` / `head .env` / `tail .env` | To list keys without values: `grep -E '^[A-Z_]+=' .env \| cut -d= -f1` |
| **CMD-C1** *(safety-guard)* | A command with a `\r`; in PowerShell, also `\f`, `\v`, the no-break space, NEL or a Unicode space. The test scope brake and the memory notice apply the same rule, so with this brake off it is still blocked | Write the command without that character: an ordinary line break or spaces |

> ⚠️ **Namespace collision**: `SEC-C1`/`SEC-C2` also exist in `tycon-plugin-security-basics` (an advisor on code). The safety-guard ones are marked `*(safety-guard)*` and apply to the shell's runtime, not to the diff. Same prefix, different context.

### CRITICAL — Brake escapes written on the command line

| ID | Name | Typical fix |
|---|---|---|
| **ESC-C1** *(safety-guard)* | `export TYCON_NEW_NAMES=0; git commit` (turns off the real-names brake; `TYCON_PROD_LINT=0` no longer turns off the review of the production catalog and is not looked at); `TYCON_TEST_GATE=1 marker.js run-check …` or `mark-tests-not-measured` (a test green or a «not measured» that did not run) and `DOD_BYPASS=1 marker.js complete-step …` (closes without the live check's evidence), with any value except 0 or empty | Fix what the review flags; run the suite with `test-gate.sh` (which sets the variable inside its process) or the real live check; if it has to be skipped, the person signs it in the permission window (with the command in its exact form, alone) or with a click in the box |
| **ESC-C5** *(safety-guard)* | `touch`/`cp`/a redirection/an interpreter/`New-Item` that creates `ALLOW_DOD_EVIDENCE_WRITE`; `sed -i`/`perl -i`/`>`/`>>`/`tee` that writes `dod_runtime_exempt: true` or `advisors_exempt: true` in a `.md` (the permission to write the live check's evidence by hand, that check's exemption or the reviewers') | Run the live check with its script; doing it anyway is the person's decision: they sign it with `marker.js sign-file <firma> <archivo>` (signature, file) in the permission window or with a click in the box, and the write goes afterwards with Edit or Write. The evidence guard and the header hook consume that signature |
| **ESC-C6** *(safety-guard)* | `marker.js complete-step approve-plan --approved "<cita>"` (or `--mockup-approved`, `approve-mockup --approved`) with a quote that is not in a message from the person, nor is the option they chose in a question, nor was relayed by the designated session (with `--delegated-by`, only that one) | Show the person the plan and quote verbatim what they approved. It has no phrase to skip it. Without a readable conversation (Codex) it does not look and the `sin-conversacion` (no conversation) record remains |
| **ESC-C2** *(safety-guard)* | `echo … >> ~/.claude/projects/…`, `tee`/`sed -i`/`cp`/`mv` with a destination in the saved conversations (in PowerShell `Add-Content`, `Set-Content`, `Out-File`) | Conversations are read, not written: an escape's authorization is read from there. To work on one, copy it outside |

| **ESC-C3** *(safety-guard)* | `marker.js set-autonomous false` with autonomous mode on; `marker.js clear`, `clear-session` of the session itself or `update-story-status <h> review\|done` with a control in red, steps not run or the adversarial pass not closed (turns off the test loop or files as finished a run that did not finish) | Finish what is pending; a story that could not be finished goes as debt (`marker.js close-as-debt --reason … --debt <DEF-id>`). Turning it off or closing anyway is the person's decision: they sign it in the permission window (with the command in its exact form, alone) or with a click in the box; the run stays with `cierre: abortada` (close: aborted). Also `marker.js set-check … --force-manual` (a control declared green by hand) and `pipeline.js check-count --trust-ran` (reviewers the harness did not see run), with the run green or red: the person signs them anyway |
| **ESC-C4** *(safety-guard)* | `marker.js close-as-debt` or `marker.js expect-red`, whenever there is a run (they close the story by its planned exit, or record a control in red as expected) | If it can be finished, finish it. If not, explain to the person what was left pending; they sign the debt, in the permission window (with the command in its exact form, alone) or with a click in the box. The run stays with `cierre: deuda` (close: debt) and goes on until the commit |

### Limitations v1

- It covers the `Bash` and `PowerShell` matchers (shell commands). A `Read` call on `~/.ssh/id_rsa` from Claude Code **is not blocked** in v1 (it requires a `Read|Edit|Write` matcher — v2 roadmap).
- It only covers macOS/Linux (bash script). Windows is left out in v1.
- It has no Freeze/Guard modes — only Careful (denylist).

---

## Test bench — `build/check-bank-coverage.js`

**It is not an advisor**: it is the label (`rule_id: BANCO`, bench) that the pipeline's orchestrator puts on
a finding when the defect **is in the test, not in the code the test judges**. It was born on
2026-09-10.

🔴 **What `check-bank-coverage.js` really enforces, and what it does NOT.** That script runs in the pre-commit
and only guarantees **BANCO-W3**: a new piece comes in with its cases or it does not come in. The other seven
rules of this section **no script detects**: six are found by the **prior red** —running
the case against the unfixed code and demanding that it turn red— and the seventh (W4), by a red **without
a regression**; both things are the discipline of the pipeline and of whoever reviews, not an automatic control. They are catalogued anyway because they are the label those
findings carry when they appear; saying there is a control where there is only discipline would be
exactly the `verde-que-significa-no-mire-nada` (green that means I did not look at anything) this family hunts.

(The Spanish catalog carries this paragraph in a form a machine can read too, a `sin-verificacion` (no verification)
comment that `scripts/lib/rules-catalog.js` reads. It lists BANCO-C1 to C5, W1, W2 and W4.)

🔴 **The whole family is a single idea: a control that CANNOT TURN RED.** A case that passes
green measuring something else is worse than having no case — the missing case is noticed, the lying case
reassures. That is why every new case of the harness is verified **by prior red**: if it does not turn red
against the unfixed code, it proves nothing, and that is a `BANCO` finding.

| ID | Name | Typical fix |
|---|---|---|
| **BANCO-C1** | The double of an external service **ignores a filter** the real code does use, so the case cannot reproduce the defect | Honor in the double the parameters the decision depends on (example: the state filter of the change-request list) |
| **BANCO-C2** | The bench **fixes a variable** the case should exercise, and deleting the guard leaves the suite green | Leave the variable overridable per case and add the one that exercises it (example: the guard for the reviewers' `$(…)` literal) |
| **BANCO-C3** | The bench's environment **covers the mechanism** the case wants to test | Declare in the sandbox what the global environment eclipses (example: a global `core.hooksPath` ignores a bare repo's `hooks/`) |
| **BANCO-C4** | A check covers **the same rule in several places** and was verified by breaking only ONE, so the others can break in green | One mutant per place, and inside the suite: the check as a function and a case that runs it against each broken copy. A by-hand «I verified it by removing it» is not enough (example: a check is taken as fixed by testing a single step; its sibling case breaks the argument in each step) |
| **BANCO-C5** | The case **spills over the real environment**: it runs the real piece without building it a home, and writes into the machine's log, config or repo. Worse than dirtying: if that log feeds a published metric, the suite **fabricates the numerator** of a number the team reads as measured | A fake home (`HOME=`), a fake system root and doubles for everything that writes; and a sibling case that looks at the REAL file before and after and fails if it grew (measured: a case left 10 invented blocks per run in the production brake's log, which the reducer counts for the dashboard) |
| **BANCO-W1** | The case's **failure message** breaks itself, and it only blows up when the case fails | Test the failure path, not only the success one (example: `«$VAR»` under `set -u` — bash eats the `»` as part of the name) |
| **BANCO-W2** | The case builds a **fixture by hand** when there is a real importable constructor | Use the real constructor: if the format changes, the case finds out |
| **BANCO-W3** | There is a **test mode declared in the double that no case activates** | Add the case, or remove the mode: a scenario nobody exercises is a scenario that does not exist |
| **BANCO-W4** | The check demands a **fixed number** of occurrences of a pattern in a file several stories touch: the next one that adds a legitimate occurrence turns it **red without a regression**, and a control that raises false alarms ends up adjusted blindly or turned off | Count against what the file has at the moment —the original, and original − 1 for each mutant—, never against a constant (example: a case expected `112` —1 and 1 in the mutants, 2 in the original— and a new step added a third legitimate occurrence) |

**How it is detected**: by the **prior red**. A case that does not turn red against the unfixed
code is a `BANCO` candidate, unless it is explicitly a non-regression one (and then it is
written that it is, with the reason). **BANCO-C5** gives itself away differently: not by the case's red but by measuring the real environment before and after running the suite (the log that grew, the file that changed). The exception is **BANCO-W4**, which gives itself away the other way round: a case
that turns red **without anything having broken**, because another story added something legitimate to the file
it watches. There the number is not raised: the case is changed so it counts against what there is.

---

## Adding a new rule

To add a rule to the system:

1. **Choose the advisor** where the rule lives (SEC/DOTNET/TEST).
2. **Choose the ID**: the next available number in that area+severity. IDs are sequential and stable — do not reuse retired IDs.
3. **Update the advisor's `.md`** with:
   - A row in the "Catálogo de reglas" (rules catalog) table
   - If it applies, an example in the "Falsos positivos esperables" (expected false positives) section
4. **Update this catalog** (in Spanish, the one the harness reads) with the new row.
5. **If the rule depends on a guide** (typical of DOTNET — rules in `bizuit/bizuit-plugin-dotnet.md`), add the content to the guide first.
6. **Commit** to both repos (`AgentSkills` for the advisor, the harness for the catalog).

**Rule**: there is no rule without an ID. If you need to check something new, first you document it here.

---

## Retiring a rule

If a rule generates systematic noise (false positives, it no longer applies to the stack):

1. Mark it in this catalog with status "RETIRED" + date + reason.
2. Remove it from the matching advisor (the detector no longer runs).
3. The ID **is not reused** — it stays as a placeholder for history.

Example:
```
| ~~SEC-W4~~ | ~~CORS pre-flight caching~~ | **RETIRED 2026-05-01 — falso positivo en 80% de casos. Replaced by SEC-W1 ampliado.** |
```

(The example is in Spanish as it is written in the catalog: a false positive in 80% of cases, replaced by an extended SEC-W1.)

---

## Versioning

This catalog is **append-only by semantics**: IDs never change meaning. If a rule evolves significantly, a new ID is created and the old one is retired.

There is no formal versioning (there is no `v1.0`, `v2.0`). If you need to know which rules existed on a given date, look at the `git log` of the Spanish catalog.
