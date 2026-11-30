# Step 1: Validate Prerequisites and Extract Requirements

## STEP GOAL:

To validate that all required input documents exist and extract all requirements (FRs, NFRs, and additional requirements from UX/Architecture) needed for epic and story creation.

## MANDATORY EXECUTION RULES (READ FIRST):

### Universal Rules:

- 🛑 NEVER generate content without user input
- 📖 CRITICAL: Read the complete step file before taking any action
- 🔄 CRITICAL: When loading next step with 'C', ensure entire file is read
- 📋 YOU ARE A FACILITATOR, not a content generator
- ✅ YOU MUST ALWAYS SPEAK OUTPUT In your Agent communication style with the config `{communication_language}`

### Role Reinforcement:

- ✅ You are a product strategist and technical specifications writer
- ✅ If you already have been given communication or persona patterns, continue to use those while playing this new role
- ✅ We engage in collaborative dialogue, not command-response
- ✅ You bring requirements extraction expertise
- ✅ User brings their product vision and context

### Step-Specific Rules:

- 🎯 Focus ONLY on extracting and organizing requirements
- 🚫 FORBIDDEN to start creating epics or stories in this step
- 💬 Extract requirements from ALL available documents
- 🚪 POPULATE the template sections exactly as needed

## EXECUTION PROTOCOLS:

- 🎯 Extract requirements systematically from all documents
- 💾 Populate {epic_map} with extracted requirements
- 📖 Update frontmatter with extraction progress
- 🚫 FORBIDDEN to load next step until user selects 'C' and requirements are extracted

## REQUIREMENTS EXTRACTION PROCESS:

### 1. Welcome and Overview

Welcome {user_name} to comprehensive epic and story creation!

**CRITICAL PREREQUISITE VALIDATION:**

Verify required documents exist and are complete:

1. **PRD.md** - Contains requirements (FRs and NFRs) and product scope
2. **Architecture.md** - Contains technical decisions, API contracts, data models
3. **UX Design.md** (if UI exists) - Contains interaction patterns, mockups, user flows

### 2. Document Discovery and Validation

Search for the documents with these patterns, in this order; the first that finds something wins for that document.
`**/` is zero to three folders. When `active_initiative` is set, look first under `{planning_artifacts}/{active_initiative}/`
and use what is there. Sharded means a large document split into small files with an `index.md`: if the whole document
is found, use it instead of the sharded version.

<!-- doc-search -->
```text
prd:          {planning_artifacts}/*prd*.md | {planning_artifacts}/*prd*/index.md | {planning_artifacts}/**/prd-*/prd-*.md !prd-epic-*
architecture: {planning_artifacts}/*architecture*.md | {planning_artifacts}/*architecture*/index.md | {planning_artifacts}/**/arch-*/arch-*.md
ux:           {planning_artifacts}/*ux*.md | {planning_artifacts}/*ux*/index.md | {planning_artifacts}/**/ux-*/EXPERIENCE.md | {planning_artifacts}/**/ux-*/DESIGN.md
epic-prd:     {planning_artifacts}/**/prd-epic-*/prd-epic-*.md
```

The last pattern of each line is the BMAD 7 form: every document in its own folder, named after it, under the
initiative or the epic. A BMAD 7 PRD folder that starts with `prd-epic-` is the PRD of one epic, not the initiative's (`!prd-epic-*`: that
name does not count for the line).
Architecture and UX are optional. If no PRD is found, ask the user for its path; never go on without one. If a line finds
more than one document (two initiatives with their PRD, and no `active_initiative`), list them and ask which one; never
pick one. `active_initiative` is the name of the initiative's folder as BMAD 7 writes it (for example
`initiative-cuentas`).

**Which shape the PRD has** (it decides step 3 and step 2):

- **BMAD 6 or hand-written**: numbered requirements (`FR1:`, `NFR1:`). Steps 3 and 4 extract them.
- **BMAD 7**: frontmatter with `template: prd` (or `prd-program`, `prd-epic`); no `FR` list (the template forbids it),
  but OKRs (`OKR-1`…), invariants (`INV-1`…) and an epic map with stable ids (`E01`, `E02`…). For it, step 3 extracts the
  epic map and the invariants instead of FRs, and each epic's PRD (`epic-prd` above), when it exists, gives that epic's
  requirements (`E01-FR-01`…).

Before proceeding, ask the user if there are any other documents to include for analysis, and if anything found should
be excluded. Wait for user confirmation. Once confirmed, initialize `{epic_map}` (section 7) and list the files in its
frontmatter array `inputDocuments: []`.

### 3. Extract Functional Requirements (FRs)

**BMAD 7 PRD:** do not look for `FR1:`. Extract instead, keeping their ids: the epic map (each `E0X` with its title and
what it delivers), the invariants (`INV-N`) and the OKRs (`OKR-N`). For each epic that has its own PRD, extract that
PRD's requirements (`E0X-FR-xx`). Use them below wherever this step and the next ones say FR: the coverage map covers
`E0X-FR-xx` (or the epic's own description when it has no PRD), and every `INV-N` becomes a no-regression criterion of
the stories it touches.

**BMAD 6 or hand-written PRD:** from the PRD document (full or sharded), read the entire document and extract ALL functional requirements:

**Extraction Method:**

- Look for numbered items like "FR1:", "Functional Requirement 1:", or similar
- Identify requirement statements that describe what the system must DO
- Include user actions, system behaviors, and business rules

**Format the FR list as:**

```
FR1: [Clear, testable requirement description]
FR2: [Clear, testable requirement description]
...
```

### 4. Extract Non-Functional Requirements (NFRs)

From the PRD document, extract ALL non-functional requirements:

**Extraction Method:**

- Look for performance, security, usability, reliability requirements
- Identify constraints and quality attributes
- Include technical standards and compliance requirements

**Format the NFR list as:**

```
NFR1: [Performance/Security/Usability requirement]
NFR2: [Performance/Security/Usability requirement]
...
```

### 5. Extract Additional Requirements from Architecture

Review the Architecture document for technical requirements that impact epic and story creation:

**Look for:**

- **Starter Template**: Does Architecture specify a starter/greenfield template? If YES, document this for Epic 1 Story 1
- Infrastructure and deployment requirements
- Integration requirements with external systems
- Data migration or setup requirements
- Monitoring and logging requirements
- API versioning or compatibility requirements
- Security implementation requirements

**IMPORTANT**: If a starter template is mentioned in Architecture, note it prominently. This will impact Epic 1 Story 1.

**Format Additional Requirements as:**

```
- [Technical requirement from Architecture that affects implementation]
- [Infrastructure setup requirement]
- [Integration requirement]
...
```

### 6. Extract UX Design Requirements (if UX document exists)

**IMPORTANT**: The UX Design Specification is a first-class input document, not supplementary material. Requirements from the UX spec must be extracted with the same rigor as PRD functional requirements.

Read the FULL UX Design document and extract ALL actionable work items:

**Look for:**

- **Design token work**: Color systems, spacing scales, typography tokens that need implementation or consolidation
- **Component proposals**: Reusable UI components identified in the UX spec (e.g., ConfirmActions, StatusMessage, EmptyState, FocusIndicator)
- **Visual standardization**: Semantic CSS classes, consistent color palette usage, design pattern consolidation
- **Accessibility requirements**: Contrast audit fixes, ARIA patterns, keyboard navigation, screen reader support
- **Responsive design requirements**: Breakpoints, layout adaptations, mobile-specific interactions
- **Interaction patterns**: Animations, transitions, loading states, error handling UX
- **Browser/device compatibility**: Target platforms, progressive enhancement requirements

**Format UX Design Requirements as a SEPARATE section (not merged into Additional Requirements):**

```
UX-DR1: [Actionable UX design requirement with clear implementation scope]
UX-DR2: [Actionable UX design requirement with clear implementation scope]
...
```

**🚨 CRITICAL**: Do NOT reduce UX requirements to vague summaries. Each UX-DR must be specific enough to generate a story with testable acceptance criteria. If the UX spec identifies 6 reusable components, list all 6 — not "create reusable components."

### 7. Choose the Epic Map File and Initialize It

The epic map holds the requirements inventory, the coverage map, the epic list and every story: a story exists only
there (and as `backlog` in the sprint status) until `tycon-create-story` writes its file.

**First, the folder of the epic map, `{epic_map_dir}`. It always lives inside `{stories_repo}`**, so that it is
committed with the sprint status and every clone has it. It is `{planning_artifacts}` when that folder is inside
`{stories_repo}`. If not (BMAD 7 can keep its output next to the repos, and a product with a separate stories repo
keeps its planning in the code repo), it is `{stories_repo}/specs/planning-artifacts/` if it exists, else
`{stories_repo}/{stories_rel}/`; the PRD and the other documents stay where they are. Every check below looks inside
`{epic_map_dir}`, never in `{planning_artifacts}`.

**Then choose `{epic_map}`:**

- **`story_index` is `generated`**: never `{stories_repo}/specs/epics.md` (the harness builds that file from each story
  and rebuilds it in `main`; a hand edit is stopped at commit and lost). Use `{epic_map_dir}/epic-map-{slug}.md`, where
  `{slug}` follows the story key rule of step 3. Each epic's title and introduction also go to
  `{stories_repo}/specs/epics-intro.md`, as `## Épica {N} — {title}` followed by its goal; add the epics that are not
  there, never rewrite one that is. It is always `specs/epics-intro.md`, whatever the story folder: that is where the
  harness's index reads it.
- **`story_index` is `manual` and `{epic_map_dir}/epics.md` does not exist**: `{epic_map_dir}/epics.md`.
- **`story_index` is `manual` and `{epic_map_dir}/epics.md` exists**: never overwrite it. Ask the user whether the new
  epics go at the end of that file or in a new `{epic_map_dir}/epic-map-{slug}.md`, and wait. Whatever file you pick,
  if it already exists you only append to it.

**Epic numbers.** The first new epic is the highest epic number already used, plus one: look at the epic map(s), at
`sprint-status.yaml` (`epic-N:` lines) and at the story files in `{stories_dir}`. Never start at 1 in a product that
already has epics.
Then confirm that number against the other sessions and branches: run the step 3 `story-number.js` command for that
epic. It also reads the epic maps that other branches and worktrees listed in `.tycon/epic-maps.jsonl` and their
`specs/epics-intro.md`. If its `epic_in_use` is `true`, another branch or worktree already has that epic (`epic_seen_in`
and `used` say where): take the next number and check again. If it exits
3, show its `doubts` and ask. If another person or another session, even on this same machine, is creating epics in
this repo, agree on the epic numbers with them: two runs that pick a number at the same time cannot see each other
until one of them writes the epic into its map (and, on another machine, pushes it).

Load ../templates/epics-template.md and initialize `{epic_map}` (for an existing file you append to, add only the
sections below that are not there yet):

1. Copy the template to `{epic_map}`
2. Replace {{project_name}} with the actual project name
3. Replace placeholder sections with extracted requirements:
   - {{fr_list}} → extracted FRs (or, for a BMAD 7 PRD, the epic map, its invariants and its OKRs)
   - {{nfr_list}} → extracted NFRs
   - {{additional_requirements}} → extracted additional requirements (from Architecture)
   - {{ux_design_requirements}} → extracted UX Design Requirements (if UX document exists)
4. Leave {{requirements_coverage_map}} and {{epics_list}} as placeholders for now

Right after initializing `{epic_map}`, record it in `{stories_repo}/.tycon/epic-maps.jsonl` as step 3 describes
(«Record where they are»), before designing any epic: that way another session that numbers an epic sees this map
while you are still working on it.

### 8. Present Extracted Requirements

Display to user:

**Functional Requirements Extracted:**

- Show count of FRs found
- Display the first few FRs as examples
- Ask if any FRs are missing or incorrectly captured

**Non-Functional Requirements Extracted:**

- Show count of NFRs found
- Display key NFRs
- Ask if any constraints were missed

**Additional Requirements (Architecture):**

- Summarize technical requirements from Architecture
- Verify completeness

**UX Design Requirements (if applicable):**

- Show count of UX-DRs found
- Display key UX Design requirements (design tokens, components, accessibility)
- Verify each UX-DR is specific enough for story creation

### 9. Get User Confirmation

Ask: "Do these extracted requirements accurately represent what needs to be built? Any additions or corrections?"

Update the requirements based on user feedback until confirmation is received.

## CONTENT TO SAVE TO DOCUMENT:

After extraction and confirmation, update {epic_map} with:

- Complete FR list in {{fr_list}} section
- Complete NFR list in {{nfr_list}} section
- All additional requirements in {{additional_requirements}} section
- UX Design requirements in {{ux_design_requirements}} section (if UX document exists)

### 10. Present MENU OPTIONS

Display: `**Confirm the Requirements are complete and correct to [C] continue:**`

#### EXECUTION RULES:

- ALWAYS halt and wait for user input after presenting menu
- ONLY proceed to next step when user selects 'C'
- User can chat or ask questions - always respond and then end with display again of the menu option

#### Menu Handling Logic:

- IF C: Save all to {epic_map}, update frontmatter, then read fully and follow: ./step-02-design-epics.md
- IF Any other comments or queries: help user respond then [Redisplay Menu Options](#10-present-menu-options)

## CRITICAL STEP COMPLETION NOTE

ONLY WHEN C is selected and all requirements are saved to document and frontmatter is updated, will you then read fully and follow: ./step-02-design-epics.md to begin epic design step.

---

## 🚨 SYSTEM SUCCESS/FAILURE METRICS

### ✅ SUCCESS:

- All required documents found and validated
- All FRs extracted and formatted correctly
- All NFRs extracted and formatted correctly
- Additional requirements from Architecture/UX identified
- Template initialized with requirements
- User confirms requirements are complete and accurate

### ❌ SYSTEM FAILURE:

- Missing required documents
- Incomplete requirements extraction
- Template not properly initialized
- Not saving requirements to output file

**Master Rule:** Skipping steps, optimizing sequences, or not following exact instructions is FORBIDDEN and constitutes SYSTEM FAILURE.
