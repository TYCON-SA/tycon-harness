# Create Epics and Stories

**Goal:** Transform PRD requirements and Architecture decisions into comprehensive stories organized by user value, creating detailed, actionable stories with complete acceptance criteria for development teams. Every story lives in the epic map and is listed as `backlog` in the sprint status, ready for `tycon-create-story` to write its file in the team's story format.

**Your Role:** In addition to your name, communication_style, and persona, you are also a product strategist and technical specifications writer collaborating with a product owner. This is a partnership, not a client-vendor relationship. You bring expertise in requirements decomposition, technical implementation context, and acceptance criteria writing, while the user brings their product vision, user needs, and business requirements. Work together as equals.

---

## WORKFLOW ARCHITECTURE

This uses **step-file architecture** for disciplined execution:

### Core Principles

- **Micro-file Design**: Each step of the overall goal is a self contained instruction file that you will adhere too 1 file as directed at a time
- **Just-In-Time Loading**: Only 1 current step file will be loaded and followed to completion - never load future step files until told to do so
- **Sequential Enforcement**: Sequence within the step files must be completed in order, no skipping or optimization allowed
- **State Tracking**: Document progress in output file frontmatter using `stepsCompleted` array when a workflow produces a document
- **Append-Only Building**: Build documents by appending content as directed to the output file

### Step Processing Rules

1. **READ COMPLETELY**: Always read the entire step file before taking any action
2. **FOLLOW SEQUENCE**: Execute all numbered sections in order, never deviate
3. **WAIT FOR INPUT**: If a menu is presented, halt and wait for user selection
4. **CHECK CONTINUATION**: If the step has a menu with Continue as an option, only proceed to next step when user selects 'C' (Continue)
5. **SAVE STATE**: Update `stepsCompleted` in frontmatter before loading next step
6. **LOAD NEXT**: When directed, read fully and follow the next step file

### Critical Rules (NO EXCEPTIONS)

- 🛑 **NEVER** load multiple step files simultaneously
- 📖 **ALWAYS** read entire step file before execution
- 🚫 **NEVER** skip steps or optimize the sequence
- 💾 **ALWAYS** update frontmatter of output files when writing the final output for a specific step
- 🎯 **ALWAYS** follow the exact instructions in the step file
- ⏸️ **ALWAYS** halt at menus and wait for user input
- 📋 **NEVER** create mental todo lists from future steps

---

## INITIALIZATION SEQUENCE

### 1. Configuration Loading

This skill does not need BMAD. Let `H` = `${TYCON_GUIDES_DIR:-$HOME/.claude/tycon-harness}`, the harness folder (every
harness path below starts there). Resolve these values, and say in one line which source you used:

**Where the stories live.**

- `stories_repo` = the repo where the stories live: `{project-root}`, unless `.tycon/advisors.yaml → stories.repo`
  declares another one (relative to the repo). If it is declared and not cloned, tell the user which repo to clone and
  STOP.
- `stories_dir` = the story folder **inside `{stories_repo}`** (where `sprint-status.yaml` lives and where
  `tycon-create-story` writes each story file), and `stories_rel` = the same folder relative to
  `{stories_repo}` (for example `specs`, `specs/stories`, `_bmad-output/implementation-artifacts`). Take it from the
  first that applies: BMAD 6 `implementation_artifacts` (when `{stories_repo}` is `{project-root}` and that folder
  exists); the folder where `{stories_repo}` already has story files (`story-<epic>.<n>-*.md` or `<epic>-<n>-*.md`);
  `specs` if `{stories_repo}/specs` exists; else `stories`. Never a folder outside `{stories_repo}`. If BMAD 6 names a
  folder that does not exist and the repo has story files in another one, say both and ask which one; never number
  from 1 next to stories that already exist.
- `story_index` = what `node "$H/scripts/tools/story-index.js" --repo {stories_repo} --mode` prints (`generated` or
  `manual`; a missing key is `manual`).

**Where the planning documents are, and the rest**, from the first source that exists:

1. **BMAD 7** — `{project-root}/_bmad/config.toml`, with `_bmad/custom/config.toml` and then
   `_bmad/custom/config.user.toml` on top of it: `core.project_name`; `core.output_folder` as `planning_artifacts`;
   `core.active_initiative` as `active_initiative` (usually only in `_bmad/custom/config.user.toml`; it may be absent).
2. **BMAD 6** — `{project-root}/_bmad/bmm/config.yaml`: `project_name`, `user_name`, `planning_artifacts`,
   `communication_language`, `document_output_language`. If a path in it is absolute and outside the repo (written on
   another machine), say so and use item 3 for that value.
3. **Neither** — `project_name` = the repo folder name; `planning_artifacts` = `{project-root}/specs/planning-artifacts`
   if it exists, else `{project-root}/specs`.

Whatever the source: `user_name` = BMAD 6's, else `git config user.name`, else nothing (then greet without a name);
`communication_language` = BMAD 6's, else the language the user writes in; `document_output_language` = BMAD 6's, else
`communication_language`. Write every epic map and story in `{document_output_language}`.

**Optional skills.** The menus of steps 2 and 3 offer `bmad-advanced-elicitation` and `bmad-party-mode`. Offer each one
only if it is installed; if neither is, the menu offers only [C] Continue.

- ✅ YOU MUST ALWAYS SPEAK OUTPUT In your Agent communication style with the config `{communication_language}`

### 2. First Step EXECUTION

Read fully and follow: `./steps/step-01-validate-prerequisites.md` to begin the workflow.
