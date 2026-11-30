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

- 🎯 Generate stories for each epic following the template exactly
- 🚫 FORBIDDEN to deviate from template structure
- 🚫 FORBIDDEN to write a story file: every story lives only in the epic map until `tycon-create-story` writes its file
- 💬 Each story must have clear acceptance criteria
- 🚪 ENSURE each story is completable by a single dev agent
- 🔗 **CRITICAL: Stories MUST NOT depend on future stories within the same epic**

## EXECUTION PROTOCOLS:

- 🎯 Generate stories collaboratively with user input
- 💾 Append epics and stories to {epic_map} following template, and list each story as `backlog` in the sprint status
- 📖 Process epics one at a time in sequence
- 🚫 FORBIDDEN to skip any epic or rush through stories

## STORY GENERATION PROCESS:

### 1. Load Approved Epic Structure

Load {epic_map} and review:

- Approved epics_list from Step 2
- FR coverage map
- All requirements (FRs, NFRs, additional, **UX Design requirements if present**)
- Template structure at the end of the document

**UX Design Integration**: If UX Design Requirements (UX-DRs) were extracted in Step 1, ensure they are visible during story creation. UX-DRs must be covered by stories — either within existing epics (e.g., accessibility fixes for a feature epic) or in a dedicated "Design System / UX Polish" epic.

### 2. Explain Story Creation Approach

**STORY CREATION GUIDELINES:**

For each epic, create stories that:

- Follow the exact template structure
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

**STORY FORMAT (from template):**

<!-- story-format -->
```
### Story {N}.{M}: {story_title}

As a {user_type},
I want {capability},
So that {value_benefit}.

**Acceptance Criteria:**

**Given** {precondition}
**When** {action}
**Then** {expected_outcome}
**And** {additional_criteria}
```

Write the user story and the criteria in `{document_output_language}`. Include the failure modes as criteria (what
happens when something is missing, fails or is not allowed) and, for a BMAD 7 PRD, the invariants (`INV-N`) the story
must not break. These criteria are what `tycon-create-story` later turns into the story file, with its tests table and
its developer context: write them so that each one can become a test.

**Work item notices.** None should appear: this skill writes no story file. If one appears, the story was written as a
file by mistake: tell the user and remove that file.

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

#### E. Append to Document and List the Story

When story is approved:

- **Number**: the first story of each epic gets its number from the harness, with the folder of the sprint status:

  <!-- story-number -->
  ```bash
  node "<this skill's directory>/../tycon-create-story/scripts/story-number.js" next --repo "{stories_repo}" --epic {N} --specs "{stories_rel}"
  ```

  - Exit 0: its `next` is the number of the first story of the epic. The next stories of the same epic count up from
    it (`next` + 1, + 2…) without calling it again: this session writes them, and the script does not read the
    epic map. Before using a number, check that neither the sprint status nor `{stories_dir}` has it.
  - Exit 3 (a doubt: a branch that names a number, a worktree it could not read, no remote): tell the user all its
    `doubts` once and ask ONE question for the whole epic: from which number it starts. Never pick one yourself, and
    never ask story by story.
  - Exit 2: say its line and STOP.
- **Epic map**: append the story to its epic in `{epic_map}`, following the template structure, with that number.
- **Sprint status**: the story key is `{N}-{M}-{slug}`, where `{slug}` is the title without accents, in lowercase, with
  every run of characters other than `a-z` and `0-9` turned into one dash, no dash at the start or the end, at most 60
  characters (the same rule as `story-without-bmad.js`; `tycon-create-story` names the file after the key). If
  `story_index` is `manual`: add `{N}-{M}-{slug}: backlog` under `development_status` in
  `{stories_dir}/sprint-status.yaml` (create the file with `development_status:` if missing, and the epic line
  `epic-{N}: backlog` if missing), preserving every comment. `backlog` means the story exists only in the epic map. If
  `story_index` is `generated`: do not touch `sprint-status.yaml` (the harness builds it from the story files and
  rebuilds it in `main`); the story is listed only in `{epic_map}`, and tell the user once that it shows in the sprint
  status when its file is written.
- **Never write a story file** (`story-{N}.{M}-*.md` or `{N}-{M}-*.md`): `tycon-create-story` writes it.
- **Record where they are**: step 1 already added this map's line to `{stories_repo}/.tycon/epic-maps.jsonl` when it
  initialized the map (if it is missing, add it now, creating the file if needed), one JSON object per line, with the paths relative to `{stories_repo}` and always with `/`
  (all three inside `{stories_repo}`: step 1 keeps the epic map there). `tycon-create-story` reads it to find
  these stories in any folder:

  <!-- epic-maps -->
  ```json
  {"epic_map": "{epic_map relative to stories_repo}", "sprint_status": "{stories_rel}/sprint-status.yaml", "stories_dir": "{stories_rel}", "epics": ["{each new epic number}"], "written_at": "{the output of: date -u +%Y-%m-%dT%H:%M:%SZ}"}
  ```

  With a generated story index, `"sprint_status": null`. `written_at` comes from running
  `date -u +%Y-%m-%dT%H:%M:%SZ` and is only information: nothing is decided by it. Each map has one line. If this
  `epic_map` is already listed with the same `sprint_status` and `stories_dir`, leave it; if with other ones (the index
  changed, the story folder moved), change that line to this run's paths: never add a second line for the same map,
  because two lines with different paths are a conflict that stops `tycon-create-story` until a person says which one
  is right. Never touch the lines of other maps. `epics` lists the epic numbers this map reserves, as numbers (`[7, 8]`): `story-number.js`
  counts them as taken before the map has them. If `{stories_dir}` does not exist yet, create it with an empty
  `.gitkeep` inside and commit it with the line: that way the folder exists in every clone, and `tycon-create-story`
  can tell the current line from an old one. If `{stories_repo}/.gitattributes` has no `.tycon/epic-maps.jsonl merge=union`
  line, add it: two branches that each add a map then merge without a conflict. The file is committed together with
  the epic map and the sprint status.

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

- Verify the document follows template structure exactly
- Ensure all placeholders are replaced
- Check that every story of the epic map has its `backlog` line in the sprint status (unless the index is generated)
- Confirm all FRs are covered
- **Confirm all UX Design Requirements (UX-DRs) are covered by at least one story** (if UX document was an input)
- Check formatting consistency

## TEMPLATE STRUCTURE COMPLIANCE:

The epic map, {epic_map}, must follow this structure exactly:

1. **Overview** section with project name
2. **Requirements Inventory** with all three subsections populated
3. **FR Coverage Map** showing requirement to epic mapping
4. **Epic List** with approved epic structure
5. **Epic sections** for each epic (N = 1, 2, 3...)
   - Epic title and goal
   - All stories for that epic (M = 1, 2, 3...)
     - Story title and user story
     - Acceptance Criteria using Given/When/Then format

### 7. Present FINAL MENU OPTIONS

After all epics and stories are complete:

Display: "**Select an Option:** [A] Advanced Elicitation [P] Party Mode [C] Continue"

Offer [A] and [P] only when that skill is installed (workflow.md, «Optional skills»).

#### Menu Handling Logic:

- IF A: Invoke the `bmad-advanced-elicitation` skill
- IF P: Invoke the `bmad-party-mode` skill
- IF C: Save content to {epic_map}, check the sprint status lines, update frontmatter, then read fully and follow: ./step-04-final-validation.md
- IF Any other comments or queries: help user respond then [Redisplay Menu Options](#7-present-final-menu-options)

#### EXECUTION RULES:

- ALWAYS halt and wait for user input after presenting menu
- ONLY proceed to next step when user selects 'C'
- After other menu items execution, return to this menu
- User can chat or ask questions - always respond and then end with display again of the menu options

## CRITICAL STEP COMPLETION NOTE

ONLY WHEN [C continue option] is selected and [all epics and stories saved to the epic map following the template structure exactly, and listed in the sprint status], will you then read fully and follow: `./step-04-final-validation.md` to begin final validation phase.

---

## 🚨 SYSTEM SUCCESS/FAILURE METRICS

### ✅ SUCCESS:

- All epics processed in sequence
- Stories created for each epic
- Template structure followed exactly
- Every story listed as `backlog` in the sprint status, and no story file written
- All FRs covered by stories
- Stories appropriately sized
- Acceptance criteria are specific and testable
- Each story is ready for `tycon-create-story` to write its file

### ❌ SYSTEM FAILURE:

- Deviating from template structure, or writing a story file
- Missing epics or stories
- Stories too large or unclear
- Missing acceptance criteria
- Not following proper formatting

**Master Rule:** Skipping steps, optimizing sequences, or not following exact instructions is FORBIDDEN and constitutes SYSTEM FAILURE.
