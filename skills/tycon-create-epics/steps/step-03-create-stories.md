# Step 3: Generate Epics and Stories

## STEP GOAL:

To generate all epics with their stories based on the approved epics_list, following the template structure exactly.

## MANDATORY EXECUTION RULES (READ FIRST):

### Universal Rules:

- 🛑 NEVER generate content without user input
- 📖 CRITICAL: Read the complete step file before taking any action
- 🔄 CRITICAL: Process epics sequentially
- 📋 YOU ARE A FACILITATOR, not a content generator
- ✅ YOU MUST ALWAYS SPEAK OUTPUT In your Agent communication style with the config `{communication_language}`

### Role Reinforcement:

- ✅ You are a product strategist and technical specifications writer
- ✅ If you already have been given communication or persona patterns, continue to use those while playing this new role
- ✅ We engage in collaborative dialogue, not command-response
- ✅ You bring story creation and acceptance criteria expertise
- ✅ User brings their implementation priorities and constraints

### Step-Specific Rules:

- 🎯 Generate stories for each epic following the story format below exactly
- 🚫 FORBIDDEN to deviate from the story format, or to write a story inside the epic map
- 💬 Each story must have clear acceptance criteria
- 🚪 ENSURE each story is completable by a single dev agent
- 🔗 **CRITICAL: Stories MUST NOT depend on future stories within the same epic**

## EXECUTION PROTOCOLS:

- 🎯 Generate stories collaboratively with user input
- 💾 Keep the epic map in {epic_map}, and write one file per story in {stories_dir}
- 📖 Process epics one at a time in sequence
- 🚫 FORBIDDEN to skip any epic or rush through stories

## STORY GENERATION PROCESS:

### 1. Load Approved Epic Structure

Load {epic_map} and review:

- Approved epics_list from Step 2
- FR coverage map
- All requirements (FRs, NFRs, additional, **UX Design requirements if present**)

**UX Design Integration**: If UX Design Requirements (UX-DRs) were extracted in Step 1, ensure they are visible during story creation. UX-DRs must be covered by stories — either within existing epics (e.g., accessibility fixes for a feature epic) or in a dedicated "Design System / UX Polish" epic.

### 2. Explain Story Creation Approach

**STORY CREATION GUIDELINES:**

For each epic, create stories that:

- Follow the story format below
- Are sized for single dev agent completion
- Have clear user value
- Include specific acceptance criteria
- Reference requirements being fulfilled

**🚨 DATABASE/ENTITY CREATION PRINCIPLE:**
Create tables/entities ONLY when needed by the story:

- ❌ WRONG: Epic 1 Story 1 creates all 50 database tables
- ✅ RIGHT: Each story creates/alters ONLY the tables it needs

**🔗 STORY DEPENDENCY PRINCIPLE:**
Stories must be independently completable in sequence:

- ❌ WRONG: Story N.2 requires Story N.3 to be completed first
- ✅ RIGHT: Each story can be completed based only on previous stories
- ❌ WRONG: "Wait for Story N.4 to be implemented before this works"
- ✅ RIGHT: "This story works independently and enables future stories"

**STORY FORMAT (the team's, not the epic map's):**

Each story is written in its own file, from the team's story template: `../../tycon-create-story/template.md` (the
`tycon-create-story/template.md` of the harness). Before writing the first one, READ `story-format.md` from the harness
(`$H/story-format.md`, with `H` from workflow.md): the template carries the
structure, the rules of every section live in that guide. If it cannot be read, say so and continue with the template.

At this point a story carries what the epic breakdown knows: the frontmatter, the user story, the numbered acceptance
criteria (main group, failure modes, no-regression) and the tests table, with every criterion in at least one row.
The developer context (what exists today, the delta, the files, how to verify) is filled later by `tycon-create-story`
(step 4), which reads the code. Do not write those sections: write only `## Dev Notes` with the one line `Pendiente: lo
completa tycon-create-story.`, as in the example, instead of inventing paths or code.

The frontmatter values: `epic` and `story` from the number below; `title` = the story title; `sprint: 1` unless the user
gives the sprint of the epic; `priority` = `P0` (blocks others) to `P3` (nice to have), from the epic's order and what
the user said, `P1` when nothing says otherwise; `approach` = `[CREATE]` for something new, `[ADAPT]` when it adapts a
pattern the product already has, `[EXTRACT]` when it copies from a source (story-format.md §1); `depends_on` = the
earlier stories it needs, as `["1.1"]`.

A story written by this skill looks like this (it passes the harness's story lint as is):

<!-- story-example -->
```markdown
---
epic: 1
story: "1.1"
title: "Registro con email"
status: draft
sprint: 1
priority: "P1"
approach: "[CREATE]"
depends_on: []
files_to_create: []
files_to_modify: []
---

# Story 1.1: Registro con email

Status: draft

## Story

Como persona que visita el sitio,
quiero registrarme con mi email,
para tener una cuenta propia.

## Acceptance Criteria

### Registro

1. **Given** un email que no está registrado **When** la persona completa el formulario **Then** la cuenta queda creada y recibe un email de confirmación

### Modos de falla

2. **Given** un email ya registrado **When** la persona completa el formulario **Then** ve «ese email ya tiene cuenta» y no se crea otra

### No-regresión

3. El ingreso de las cuentas que ya existen sigue igual

### Tests (3 verificaciones)

| # | Test | AC | Nivel | Escenario | Resultado esperado |
|---|------|----|-------|-----------|--------------------|
| T1 | `Registro_EmailNuevo_CreaCuenta` | 1 | integration | Email sin cuenta | Cuenta creada y email enviado |
| T2 | `Registro_EmailRepetido_Rechaza` | 2 | integration | Email con cuenta | Mensaje de email repetido, sin cuenta nueva |
| T3 | `Ingreso_CuentaExistente_SigueIgual` | 3 | integration | Cuenta previa | Ingresa como antes |

## Dev Notes

Pendiente: lo completa tycon-create-story.
```

Rules for the frontmatter (story-format.md §1, §1.0): `status: draft` always (the harness only lets a new story without
the validator's record be written as a draft); no `work_item:` (`tycon-story-work-item` adds it); no double quotes
inside a YAML comment nor inside the `title` value; `depends_on:` names only earlier stories.

**Work item notices.** If the team creates work items from stories, a notice asks for one after each story file is
written. While this skill runs, do not act on it: the numbers and the stories can still change. It is answered once,
for the whole batch, in step 4.

**✅ GOOD STORY EXAMPLES:**

_Epic N: User Authentication_

- Story N.1: User Registration with Email
- Story N.2: User Login with Password
- Story N.3: Password Reset via Email

_Epic M: Content Creation_

- Story M.1: Create New Blog Post
- Story M.2: Edit Existing Blog Post
- Story M.3: Publish Blog Post

**❌ BAD STORY EXAMPLES:**

- Story: "Set up database" (no user value)
- Story: "Create all models" (too large, no user value)
- Story: "Build authentication system" (too large)
- Story: "Login UI (depends on Story N.3 API endpoint)" (future dependency!)
- Story: "Edit post (requires Story N.4 to be implemented first)" (wrong order!)

### 3. Process Epics Sequentially

For each epic in the approved epics_list:

#### A. Epic Overview

Display:

- Epic number and title
- Epic goal statement
- FRs covered by this epic
- Any NFRs or additional requirements relevant
- Any UX Design Requirements (UX-DRs) relevant to this epic

#### B. Story Breakdown

Work with user to break down the epic into stories:

- Identify distinct user capabilities
- Ensure logical flow within the epic
- Size stories appropriately

#### C. Generate Each Story

For each story in the epic:

1. **Story Title**: Clear, action-oriented
2. **User Story**: Complete the As a/I want/So that format
3. **Acceptance Criteria**: Write specific, testable criteria

**AC Writing Guidelines:**

- Use Given/When/Then format
- Each AC should be independently testable
- Include edge cases and error conditions
- Reference specific requirements when applicable

#### D. Collaborative Review

After writing each story:

- Present the story to user
- Ask: "Does this story capture the requirement correctly?"
- "Is the scope appropriate for a single dev session?"
- "Are the acceptance criteria complete and testable?"

#### E. Write the Story File

When story is approved:

- **Number**: the first story of each epic gets its number from the harness, with the story folder:

  <!-- story-number -->
  ```bash
  node "<the tycon-create-story skill directory>/scripts/story-number.js" next --repo "{stories_repo}" --epic {N} --specs "{stories_rel}"
  ```

  - Exit 0: its `next` is the number of the first story of the epic. The next stories of the same epic count up from
    it (`next` + 1, + 2…) without calling it again: this session writes them. Before writing each file, check that
    `{stories_dir}` has no `story-{N}.{M}-*.md`; if it has one, call it again adding `--no-fetch` and use the new `next`.
  - Exit 3 (a doubt: a branch that names a number, a worktree it could not read, no remote): tell the user all its
    `doubts` once and ask ONE question for the whole epic: from which number it starts. Never pick one yourself, and
    never ask story by story.
  - Exit 2: say its line and STOP.
- **File**: `{stories_dir}/story-{N}.{M}-{slug}.md`. `{slug}` is the title without accents, in lowercase, with every run
  of characters other than `a-z` and `0-9` turned into one dash, no dash at the start or the end, at most 60 characters
  (`historia` if nothing is left): the same rule as `story-without-bmad.js`. Never overwrite an existing file.
- **Content**: the story format above, with `status: draft`.
- **Index**: if `story_index` is `generated`, do not touch `sprint-status.yaml` nor `specs/epics.md`: the harness
  builds them from each story's frontmatter. The epic map (`{epic_map}`) gets the story as one line with a link to its
  file. If it is `manual`, add `{N}-{M}-{slug}: backlog` under
  `development_status` in `{stories_dir}/sprint-status.yaml` (create the epic line `epic-{N}: backlog` if missing),
  preserving every comment, and add the story to its epic in `{epic_map}` as one line with a link to
  its file.

### 4. Epic Completion

After all stories for an epic are complete:

- Display epic summary
- Show count of stories created
- Verify all FRs for the epic are covered
- Get user confirmation to proceed to next epic

### 5. Repeat for All Epics

Continue the process for each epic in the approved list, processing them in order (Epic 1, Epic 2, etc.).

### 6. Final Document Completion

After all epics and stories are generated:

- Verify the epic map follows the structure below and every story has its own file
- Ensure all placeholders of the epic map are replaced
- Confirm all FRs are covered
- **Confirm all UX Design Requirements (UX-DRs) are covered by at least one story** (if UX document was an input)
- Check formatting consistency

## TEMPLATE STRUCTURE COMPLIANCE:

Every story lives in its own file (above). The epic map, {epic_map}, must follow this structure exactly:

1. **Overview** section with project name
2. **Requirements Inventory** with all three subsections populated
3. **FR Coverage Map** showing requirement to epic mapping
4. **Epic List** with approved epic structure
5. **Epic sections** for each epic (N = 1, 2, 3...)
   - Epic title and goal
   - All stories for that epic (M = 1, 2, 3...), one line each with a link to its file

### 7. Present FINAL MENU OPTIONS

After all epics and stories are complete:

Display: "**Select an Option:** [A] Advanced Elicitation [P] Party Mode [C] Continue"

Offer [A] and [P] only when that skill is installed (workflow.md, «Optional skills»).

#### Menu Handling Logic:

- IF A: Invoke the `bmad-advanced-elicitation` skill
- IF P: Invoke the `bmad-party-mode` skill
- IF C: Save the epic map to {epic_map}, check that every story has its file, update frontmatter, then read fully and follow: ./step-04-final-validation.md
- IF Any other comments or queries: help user respond then [Redisplay Menu Options](#7-present-final-menu-options)

#### EXECUTION RULES:

- ALWAYS halt and wait for user input after presenting menu
- ONLY proceed to next step when user selects 'C'
- After other menu items execution, return to this menu
- User can chat or ask questions - always respond and then end with display again of the menu options

## CRITICAL STEP COMPLETION NOTE

ONLY WHEN [C continue option] is selected and [every story written to its own file and the epic map saved following the template structure exactly], will you then read fully and follow: `./step-04-final-validation.md` to begin final validation phase.

---

## 🚨 SYSTEM SUCCESS/FAILURE METRICS

### ✅ SUCCESS:

- All epics processed in sequence
- Stories created for each epic
- Story format and epic map structure followed exactly
- All FRs covered by stories
- Stories appropriately sized
- Acceptance criteria are specific and testable
- Every story has its file with its criteria and tests; its developer context is pending

### ❌ SYSTEM FAILURE:

- Deviating from the story format, or writing a story inside the epic map
- Missing epics or stories
- Stories too large or unclear
- Missing acceptance criteria
- Not following proper formatting

**Master Rule:** Skipping steps, optimizing sequences, or not following exact instructions is FORBIDDEN and constitutes SYSTEM FAILURE.
