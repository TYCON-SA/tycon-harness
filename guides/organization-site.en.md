<!-- maintainers-only -->
# The organization site: what it is, how to use it and how to install it

This guide is for whoever has never seen the site. It serves those who use it every day and whoever installs it for the
first time. First it tells what it is and how to use it; then, how to install it.
<!-- /maintainers-only -->

- **[Using the site](#what-it-is-and-what-it-is-for):** what it is, signing in for the first time, each tab, the
  configuration, what each person sees and the common problems.
<!-- maintainers-only -->
- **[The demo site](#the-demo-site):** the same site with example data, open and without an account, to show it.
- **[Installing it](#what-you-need-first):** what you need, how to try it on your machine and how to get it running.
<!-- /maintainers-only -->

Every step in this guide comes from the code or from a real run. What has not been tested for real yet says so on the
same line.

The screenshots come from a lab site with a made-up organization, **Acme**: its people, machines and products do not
exist. The screenshots show the site in Spanish, so each one is described in English in the text around it. Your site looks the
same, with your names.

## What it is and what it is for

It is a web page for the whole organization. Each person signs in with the organization's account and sees their own
things: their tasks, their change requests, their runs. Whoever maintains the harness sees everything, and also gets
the **Configuration** tab, where the organization is customized (who is responsible for what, the
notice channel, the thresholds).

The site reads and configures GitHub or Azure DevOps repos, and also shows the GitLab ones the team declares in
`repos.json` of the operations repo, with one `source` entry per repo: their products, snapshots, open change requests,
assigned work and runs. The **Configuration** tab does not offer them yet: those entries are written by hand.

**The words the site uses**, for whoever does not program:

- **The harness:** the set of rules, controls and helpers the team uses to program with Claude. This site shows what the
  harness measures.
- **A story:** a programming task described in writing, with what it has to meet.
- **The pipeline and a run:** the pipeline is the step-by-step path the harness walks someone through to do a story
  (validate it, plan, program, test, review). A **run** is one time someone went through that path.
- **A repo:** the shared folder where the code or the configuration lives, with its history of changes. Its **main
  branch** is the version that counts.
- **A change request** (*pull request*): a proposal to change a repo. Another person
  looks at it and, if it is fine, **merges** it: adds it to the main branch.
- **The reviewers** (also "agents"): automatic helpers that review the work of each run.
- **Tokens:** the measure of how much text the model read and wrote; it is what a run costs.
- **The night snapshot:** what the night processes measured and saved. On the cards it shows as "source of"
  and a date.
- **The refresh:** how often the site reads everything again (15 minutes, unless the organization picks another
  interval). What you do from the site does not wait for it: when an action is applied, or when the request it opened
  goes in, the page already shows it (decided cards leave and the menu numbers go down), even if the operations copy
  does not bring the new commit yet.
- **The median:** the middle value; half of the runs are below it and half above.

Each team machine uploads its runs to a shared place, the **runs mailbox**: an Azure Blob Storage container or a Google
Cloud Storage bucket, depending on the organization's cloud. At night, some harness processes check the
dependencies (the third-party packages each product uses), the tests and the products, and leave what they measured in
the organization's **operations repo**. The site reads those two places and shows them.

**A day of whoever maintains it.** At 4 in the morning the night processes run and leave their snapshot in the
operations repo. A while later the morning notice arrives (Telegram, Slack or Teams), with counts and the link to the
site. The maintainer opens the link and lands on **Home**, in "What to decide today": a
yellow card is something waiting for a decision (a new dependency, a test that turned red last night) and it says where
it is decided. If someone's run got stuck, they look it up in **Runs** and open its detail: there they see
which step the time went to and what a control found. If a new machine started sending runs, Home counts it and
**Configuration** asks to confirm whose it is: they confirm it, the change is proposed as a request to the operations
repo, and when the request goes in (by itself, with the organization's rule; otherwise, when someone approves it), that
person starts seeing their own things.

**A day of a developer.** They come in from the same link, or from the site address they saved. In **Home** they see
their own things: how many runs they did this week, their open pull requests and what is assigned to them. In **Runs**
they see only their runs, and in **Projects**, the products they work on. Nobody has to clone or run
anything on their machine to see it.

**Who uses it:**

- **Whoever maintains the harness:** installs it once, updates it deliberately, and edits the configuration from the
  Configuration tab.
- **Each person in the organization who programs with the harness:** signs in and sees their own things, if they are
  in the site's list. Whoever does not use the harness on a machine has no runs of their own, but still sees the rest of
  what is theirs.
- **Someone who is not in the list:** sees nothing. With "any Microsoft account" they can get past the sign-in, but the
  site shows them only a page with no data.

**What it does not do.** The site shows; it does not act. It writes to no repo, except the change requests that the
Configuration tab proposes, and those go in as the operations repo's branch policy says: by themselves with the
organization's rule, or when someone approves them if the organization asks for approval ("The branch policy of the
operations repo", in "Common to every installation"). It does not run pipelines, deploy or touch any machine. What it shows is, at most, as old as the last night snapshot or the last download of the mailbox.

**It is optional.** The harness works fully without the site: the configuration lives in the profile and operations
repos, and without the site it is changed with a pull request to each one. What each case needs (a solo dev or a team,
with or without the site), where each setting lives and what each machine can override, in the harness reference:
`getting-started/reference.md`, "With or without the site".

## Signing in for the first time

**The address.** Whoever installed the site gives it out: it comes in the morning notice, and maintainers have it in the
site's configuration (for maintainers: `site.url`, in People, in "The site's address on each machine").
If you do not have it, ask whoever sent you the link or whoever installed the harness on your machine.

**Signing in.** The site asks for the account your organization chose when installing it: Microsoft, Google or GitHub.
If your organization installed it on Azure, the first screen is Microsoft's. With "any Microsoft account", the first
screen has two buttons: one for your Microsoft account and one for guests of the organization's directory. Getting past
the sign-in is not enough: you get in only if you are in the site's list. After you sign in, the site shows you Home. At the top right are your email and the **Sign out** button; at
the bottom left, the **Theme** (automatic, light or dark).

**The language.** At the bottom left, next to the Theme, there is the **Español / English** selector, on every page
(also on the page for someone who is not in the list). The first time, the site comes up in your browser's language:
English if your browser is in English, Spanish if it is in Spanish or any other language. Once you choose one, it is
remembered per person: you sign in from another machine or another browser and you see the same. The site stores only a
fingerprint of your email and the language, never the email, and deletes it if you leave the list. What comes from
outside the site (names of repos, products and machines, what each person wrote) shows as it is. The help comes up in
the language you chose.

**What you see the first time** depends on who you are for the site:

- **A maintainer** sees every tab (Home, Offices, Runs, Maintenance, Learnings, Projects, Harness, How it works, Hours and
  tokens, Configuration and Help), and in Home what is waiting for a decision across the organization.
- **A confirmed person** sees Home, Offices, Runs, Projects and Help, with their own things.
- **Someone who is not in the list** sees only a page saying which account they signed in with, that the account is
  not in the list, whom to ask and how to sign in with another one. They see neither the menu on the left nor any data.

![The page for someone who is not in the list: "Your account is not in the list"](sitio-de-la-organizacion/capturas/sin-rol.png)

**Your machine, not confirmed yet.** Each team machine uploads its runs with the git email of whoever uses it. A
maintainer has to confirm that the machine is yours. Until they do, only maintainers see your runs; you still get in,
if you are in the list, and see the rest. Ask whoever maintains the harness (if you do not know
who, whoever sent you the link or whoever installed the harness on your machine). They confirm it in Configuration, the
change goes in (by itself or when someone approves it, depending on the organization), and from the next refresh on (at most 15 minutes later) you see your own
things.

## The tabs

On the left is the menu, with the numbered tabs. Each tab answers a question.

**"Not measured"**. A gray, striped card says **not measured** and the reason, for example "there is no
snapshot of this source". "Not measured" is not zero and not green: it means that today that piece of data could not be
known. If a card stays like that for more than a day, tell a maintainer: the reason says what is missing. "Pending
retrospectives" is the exception: they live on the machine of whoever merged, and there is a count only on a day the
night left its snapshot. That day the card leads to the list below, with the repo, the merge and how to do it; without
the snapshot it is gray and needs no notice.

### Home

**What it answers:** what is waiting for a decision of mine today?

For **a maintainer** it is "What to decide today": one card for each thing the night can bring. Each has a label
(**Decide**, in yellow if there is something; **Nothing**, in green if there is not; **Not measured**
if it could not be known), a count and the date of the snapshot it came from ("source of"). Some carry the "where it is
decided" link; the others are decided in the operations repo, where the night left its snapshot.
The cards are:

- **Dependencies:** the new ones with a vulnerability, the accepted ones not fixed yet, and the rejected ones without a
  declared debt (a date to pay it).
- **Watcher:** what the production watcher (a process that looks at the products in production) left pending, or
  accepted without a story.
- **Pull requests open more than two days** and **requests closed with the vulnerability alive**.
- **Red suites** and **red bench cases tonight:** the harness tests and the harness controls that turned red last
  night.
- **Declared data about to expire:** numbers someone wrote down by hand with a date to review them.
- **Machines to confirm, with runs** and **pending retrospectives** (this one leads to its list below).

![A maintainer's Home: "What to decide today", with cards in Decide, Nothing and Not measured](sitio-de-la-organizacion/capturas/inicio-quien-mantiene.png)

For **a person** it is "Your things": their runs of the last 7 days (with a link to Runs), their open change
requests, what is assigned to them and their projects.

**What is assigned to you, live.** Each dev's machine reads what is assigned to its person with their own token (the
same one their platform connector uses) every 5 minutes, and right away when a session or the office opens and when a
run takes or drops a story; it sends it to the site over its office connection. The site holds no platform credential
and does not query the platform.

- **What travels**: the night's whitelist (number, project, type, state, the platform account, days in the state, link
  and title), never the display name nor the token. If the read fails, only the reason's code travels.
- **Who sees it**: only the confirmed person of that machine, on their Home. It does not enter the rest of the site:
  neither maintainers nor other people nor the Offices tab see it, and it is not written to disk. The person comes from
  the machine's key, never from the message; an unconfirmed machine sends nothing, and one that moved to another person
  does not show the old list.
- **With the night's read**: for each platform the newest wins. Below the list, one line per source ("up to date N min
  ago, from your machine" or "from the night of dd/mm"); if your machine could not read, it says so and the night's read
  shows. If the platform account is not one of your identities, the line says so: that is how a wrong token shows.
- **With more than one tool**: if part of the work lives in another one, the organization adds it in the team profile with
  `assigned.also`, a list of up to 5: `[{ "platform": "<connector>", "org": "<workspace>" }]`. `org` and `host` (the server) go
  only if the tool asks for them: each one's guide says so, in `guides/integrations/`. One the tool does not use, or a
  mandatory one that is missing, is an error of the profile. It is added with a change request to the profile repo, not from the screen, and only once the profile requires a harness version that can read it. In a machine's file it
  does not count. Home joins the lists: each task says, next to its number, which tool it comes from, because two can share
  the same number. Below them it says, per tool, when it was read and whether a part is missing. With a single tool, the
  tasks do not name it. If one does not answer, the other keeps being read: the one that failed shows its last good list, with the reason.
- **How to turn it off**: `assigned.live: off` in the team profile (Configuration → Live assigned work), for the whole
  organization; a single machine, with `TYCON_ASSIGNED_LIVE=0`. How often: `assigned.every_minutes` (1 to 1440). Off,
  Home shows the night's read, as before.

![A person's Home: your runs, your open pull requests, what is assigned to you and your projects](sitio-de-la-organizacion/capturas/inicio-persona.png)

**What to do:** a card in Decide is resolved where its link says, not on the site. Once it is resolved, the card turns to
Nothing with the next night's snapshot.

### Runs

**What it answers:** how are the pipeline runs going? Where did the time go, and what did the controls find?

At the top, the scope: how many runs were read and from which machines. Then "What to look at first" explains the two outcomes of a control: **found an error** (a test or the build did not
pass and was fixed right there) and **stopped** (the control did not let something through). Both are the
control doing its job, not a problem. Next to each median, **n=** says how many runs the number comes from.

Below there is a **filter** (dates, product, machine, only runs with measured usage, only runs that reached the last
step) and cards with the filter's numbers: how many reached the end, how long a run takes, in how many a control found an
error, how many agents were launched and how much was used. Maintainers then see the three Runs cards from the night
dashboard: how long a run takes and how many steps it has (medians), and how many times a control blocked.

![Runs: the scope, "What to look at first" and the filter cards](sitio-de-la-organizacion/capturas/corridas-tabla.png)

Further down is **"Run by run"**: one row per run, newest first. Each row's bar splits the time
among the pipeline steps, with the legend's colors: Start, Validate the story, Build the plan, Approve the plan,
Implement, Run the tests, Implement + tests (older runs, which had them together), Reviewers, Findings and Prepare the
pull request. They are the steps of How it works, by name and without a number: the Adversarial pass goes inside Reviewers and
Live check inside Findings. "No mark" is a stretch the run did not record.

![The step legend and the "Run by run" table](sitio-de-la-organizacion/capturas/corridas-leyenda.png)

**Clicking a row** opens its detail: the timeline with each step and each control in its lane, what the controls found,
the reviewers that ran, the token usage per step and the files it touched. The timeline legend: a **green circle** means
the control looked and let it through; a **red triangle**, that it found an error; a **black square**, that it did not
let it through; a **dotted circle**, that how it came out was not recorded; an **orange line**, that another round of
reviewers starts; a **vertical bar**, a step marked together with the previous one; the **gray**, the time between
steps; and an **orange box**, the time waiting for a person (an unanswered question). If the detail shows a command to
run, it is for whoever maintains the harness. The files show only if the
organization chose to download the conversations ("Run conversations" section).

![A run's detail: the timeline, the controls, the reviewers and the usage](sitio-de-la-organizacion/capturas/corridas-detalle.png)

The detail also has the **«Signatures»** card: what was signed in that run, when (in UTC), who and how. The signatures
come from the machine's **common signature log**: those of the run's session, from its start to its close. At the top,
the count; then one row per signature, with one of four marks: **«By a person»** (the person named in the row signed it, in the window, the
terminal, a click or a written "approved"; whoever views the site may be someone else), **«By delegation»** (the coordinator gave it on your behalf; it has its own
color and the ⇄ glyph), **«By the harness (routine)»** (a routine signature the harness gives on its own) or
**«Done and notified»** (a session without permissions did it and told you: it is not your
signature). A signature requested by another session says so, with the first 8 characters of that session. A signature
recorded in the log of another folder (the HOME one, when it is not the account's) says so too. The texts are uploaded
sanitized (no paths, emails or credentials), capped in length, without any full session id, and capped at 200
signatures per run; those left out are counted. If the card has no rows, it says why: the run predates the card, the
machine did not have the log, there were no signatures, or they could not be read.

At the top, the **«The story end to end»** card puts in one place what the story asked for and how it was done: the
requirement (the title and its criteria), the plan (when and how it was approved, and the headings of the approved plan),
the commits (how many files in which repos, and the number of each pull request), the tests (how they ended and how many
were left red) and the reviewers (who implemented, who reviewed, in how many rounds and how many findings each left, with
the rule code). Only the plan's headings and the count of findings travel: the plan text, the reason for each finding and
the files it names stay on the machine. A part the run did not bring says «not measured» and why; runs from before the
card say so once.

**What to do:** a run that "stayed at 4" may be in progress or abandoned; its detail says how far it
got. A person sees only the runs of their confirmed machines; a maintainer sees them all.

**After a restart** (a deployment, or the site that switched itself off for lack of use), the tab shows the last saved
view, with the date it is from, while the mailbox is downloaded in full again; a banner says so and the page catches up on
its own. Each run's changes come back when the new view finishes building. The saved view lives on the site's disk
(`SITE_DATA_DIR`): **with no disk**, after a restart the tab waits for the first full download.

### Maintenance

Only for **maintainers**: what the night found, ordered by who has the ball. Next to the name, in the menu, goes how
many findings wait for your decision, for example "Maintenance (12)"; with none, just the name. The screen has up to four
blocks. "Your decision" is always there; of the other three, one that is empty is not shown:

- **Your decision**: what the production watcher and the review of the runs found, and the pending package
  vulnerabilities. Production first, because those are real customers. Within each group, first what the analysis
  recommends fixing, then what it recommends archiving, and last what has no analysis; packages, the most severe first.
- **Waiting for approval**: what you already sent and someone else has to approve, grouped by pull request, with its
  link (with `site.auto_apply` on, it only shows up when the repo policy did not let the site approve it itself). Once approved, it is applied that night. If the platform does not answer, a sentence says so and the findings
  stay to decide, but nothing is sent until it answers: that way no duplicate pull request is opened.
- **Fixes in progress** (closed at first): what was already decided and someone is doing, with its work item number and
  who it is assigned to, and the package vulnerabilities. Each team follows its own in its work item and, if it cannot
  update the package, declares the debt in its repo, with a deadline. A finding can be both here and in the history.
- **Decision history** (closed at first, at the bottom): what was decided in the last 30 days, with what was chosen, by
  whom and the day it was decided. Each row says its state: tonight's review applies it, the night could not apply it,
  or "applied, seen on" the day of the operations snapshot in which the site saw it applied, with its work item if it
  has one. A row from before the site recorded that date only says the day it was decided.

When you send, the site says what comes next in a single line: "Your decisions are in a pull request. Once someone
approves it, they are applied in the next nightly review, by 05:00 at the latest, and that is when the work item is
created." The time is the last night review among the sources sent, from the cron of its pipeline in the operations repo
(`pipelines/` or `.github/workflows/`), shown in the viewer's own time. If it cannot read a source's cron, it gives no
time. With `site.auto_apply` there is no pull request to approve. If a finding does not create its work item, one more
line says why (for example, that it already has one).

A package vulnerability is decided with **Accept** or **Reject**. Accept merges its pull request, which upgrades the
package. Reject closes it and asks for a one-line reason, which stays as a comment on the pull request and in the
finding. A finding without a pull request is decided too: Accept moves it to be fixed in its work item and Reject records
it. The night applies it, and only if the pull request is still the finding's. If it could not, the morning summary says
so and the row comes back to "Your decision" with the reason. The work item type does not change.

Each card says **what happened** in plain words, with the finding's data. For a runs finding, for example: "Between 21/10
and 24/10, 4 runs ended without the adversarial pass, the review that tries to break what was already approved. Stories:
4.1, 4.3. Machines: mac-a, mac-b. Sessions: Ponzio-5, Carrizo-4." Each session's name is the name the session had on
its machine during the run, and it only shows if it has the shape of a session name (letters without accents, numbers,
hyphen or underscore, no spaces, up to 40 characters); runs with a name without that shape, or with no name, are counted
apart ("2 runs without a name"). A run closed before the harness recorded the names does not have it. With an analysis, it says **why** it happens, what it **recommends** and what
fixing it would do, and whether the night's model or a person wrote it (the analysis is in Spanish). Without one, it
says why. If the night left a proposal, it says the AI model that reviews every night wrote it, and its button is
highlighted. With an analysis written by a person, the proposal repeats its recommendation if there were no new cases
after the analysis date; if there were, the model is told, and the reason names them. The buttons to decide are always in view, under the heading **Decide**.

**Archive** means "this is normal, nothing to touch". **Fix** means the night creates a work item to correct it. You
mark an option on each card (or "Follow the recommendations" for all the analyzed ones) and then **Send for approval**:
it opens a single pull request to the operations repo with all your choices. Nothing changes until someone else
approves it. If the organization turned on "The changes of a site maintainer" (`site.auto_apply`), the button says **Send** and
what you send is saved without waiting for anyone: that night's review applies it. Your marks stay saved in the browser until you send or clear them. Each term has its "?" with the
explanation.

### Learnings

**What it answers:** what does the team do over and over that is worth turning into a rule for everyone?

Only for **maintainers**. Every night, the team instincts review counts what keeps repeating across the machines (those
with learnings turned on in the team profile) and leaves one proposal per pattern in the operations repo. Next to the
name, in the menu, is how many are waiting for your decision, for example "Learnings (3)".

**What you see.** At the top, the last night: the day, whether it measured, which model wrote the wording, how many were
left without wording and how many it left out as noise. Below, the proposals to decide, first those seen on more machines
and then those that repeat more. Each card says what repeats (the tool, the pattern and the repo), on how many machines,
how many times and between which days, and the suggested rule with its confidence, or "no wording" and why. It also says
whether the night recommends approving or rejecting it and why, with the recommended button **highlighted**, as in
Maintenance: the reason comes from a fixed rule or from the model that reviews every night, and with no recommendation,
the card says why. It never says which machine or which person did it. If the proposal suggests a harness piece (a reviewer, a skill, a hook or a guide), the card has **Propose
to the harness**, which opens a new issue on the public repo with the draft written: you send it, with your account. At
the bottom, closed at first, the history of the last 30 days: who decided, when, the approved text or the reason for the
rejection. Each approved one says whether it is **in the profile** or **did not reach the profile** (for example,
because its request was closed without applying it); then **Propose to the profile again** opens only the profile
request again.

**How you decide.** As in Maintenance: you mark **Approve** or **Reject** on each card (the marks stay in the browser)
and at the end **Send for approval**. Approve opens the suggested rule so you can correct it: what goes to the team is
the text you confirm, in one line. A proposal without wording asks you to write it. Reject asks for a reason, in one
line. To decide many at once, **Follow the recommendations** marks each card with what the night recommends (the approval
with its rule and the rejection with its reason, both editable). With each card's **Select** box, or **Select all for** a
rule, you gather several, and **Reject the selected ones** marks them with one reason. None of this sends anything: you
review and only then **Send for approval**, up to 200 decisions at a time. Sending opens at most two requests:

1. with approved ones, one to the profile repo, which adds each rule to the `team-learnings.md` block of a pack the
   organization already has (`packs/<pack>/claude-md-blocks/team-learnings.md`). The pack that already has the block
   comes selected; if none has it, you choose. The block has a ceiling of 4,000 bytes: going over it stops the send and
   a rule has to be removed by hand. If the profile layer asks for a harness version older than pack blocks, the same
   request raises it;
2. one to the operations repo, which marks each proposal as approved or rejected. The night does not propose them again.

What is approved reaches every machine with its next update. While a request waits, its proposals say **Waiting for
approval** and cannot be sent again. With a learnings request open in the profile, approving another rule waits until it
is closed (both would change the same block); rejecting still works. If the profile request went out and the operations
one failed, sending again does not open another profile request. If a proposal changed since you saw it, the page asks
you to reload and overwrites nothing. With `site.auto_apply`, the button says **Send** and waits for no one.

<!-- maintainers-only -->
**What it needs.** Both site write identities: the operations one to reject and the profile one to approve (how to set
them, in "What «Learnings» needs", in the installation). Without one, the tab is shown in full, read-only, and each
button says what it is missing. The proposals live in the operations repo: that repo has to be readable only for the
maintainers, not for the whole team.
<!-- /maintainers-only -->

### Projects

**What it answers:** how is each product doing?

One row per product: the stories in progress (and how many in review), the stalled ones, their age in state («more than
30 days: 2 · more than 60: 1»), the blocked ones, which version is in test and which in production, whether it is
waiting for an approval, whether the watcher looks at it, its live vulnerabilities and how it compares with the other
products (parity). At the bottom, the total without counting shared things twice. A person sees the products they work
on. **Parity** compares each product with the others: what one does and the rest do not.

A story is **stalled** when it is in progress and has been in its state longer than the first of the two days in
`params.edad_en_estado_dias` of `sources.json` (for example `[30, 60]`); the age counts what has started, in progress
and blocked, against both. It is the same count as the night dashboard's age card. Without those days, stalled and age
say «not measured» with their reason: the site has no number of its own.

![Projects: one row per product](sitio-de-la-organizacion/capturas/proyectos.png)

Maintainers also see, above the table, «How the organization is doing»: the night dashboard cards that are about the
whole organization (see «The dashboard cards»).

Further down, **Estimates**: per product, one row per story repo and epic, with the range the epic was
given, the plan total, the current total (each story's adjustment, or its plan) and the actual hours of what was
closed; at the end, the product total. An epic whose current total falls outside its range is marked with how much
(«above by 25 h»). A repo without a log says «no estimates»; an old snapshot, or one from before estimates, says «not
measured». How to estimate: `guides/estimates.en.md`.

**What to do:** a stopped or blocked story gets unstuck in its repo, with its team; the site only shows it.

### Harness

**What it answers:** do the harness controls work? Only maintainers see it.

It shows whether each night snapshot arrived on time, how many cases of the **controls bench** (tests that confirm each
harness brake stops what it has to stop) and how many **test suites** (the harness's own tests) came out red, the
**reviewers' exam** (whether the automatic reviewers keep finding what they have to find), and the harness version the
site runs. Below, the night dashboard cards, grouped by their questions (see «The dashboard cards»).

![Harness: the night snapshots, the controls bench, the suites and the site version](sitio-de-la-organizacion/capturas/arnes.png)

**What to do:** a snapshot that did not arrive or a new red is looked at in the night process that produced it.

### The dashboard cards

The night dashboard measures the harness and the projects in six questions. The site shows those cards in their tab,
with the same number as the dashboard. Harness groups its own by question: four of the six, because the cards of the other
two are in Projects and Runs, in a grid above their table. There are 30 (20 in Harness, 7 in Projects and 3 in Runs), all of
them about the organization: only maintainers see them. A person sees their tabs as before.

**In Harness:**

- **Per-merge records that meet the format contract** (`contrato_v2`). Whether the records written when each merge closes are machine-readable.
- **Per-merge records with a date declared inside** (`fechas_declaradas`). A date inferred from the file name sorts, but it can't be used to draw a trend.
- **Closed stories that left proof it works at runtime** (`dod`). Of the closed stories, how many left evidence that they were tested live.
- **What comes back: stories with a later follow-up** (`rework`). How much of what was delivered had to be touched again.
- **Why it came back: our defect vs. a requirement change** (`rework_por_causa`). Separates what came back because of our mistake from what came back because what was asked changed.
- **Reworked next to delivered, month by month** (`rework_por_mes`). Shows, for each of the last months, how many stories were delivered and how many were reworked for each cause, to see whether rework grows or shrinks. It adds up to less than "Why it came back": that one counts all rework, from any date; this one, only what falls in these months and has a date.
- **Does what went through the pipeline come back less?** (`rework_por_carril`). Compares, per repo, rework with a pipeline record against rework without one.
- **Mutation score: share of mutants the tests kill** (`mutacion`). Whether the tests break when the code is broken on purpose.
- **Test runs that evaluated the 75% threshold on the changed lines** (`cobertura_tocada_evaluo`). How many times the coverage of what was touched was actually measured.
- **Closed stories that needed a manual testing guide, and had one** (`qa_guia`). The bridge between automated tests and a person who tests.
- **How long verifying takes: duration of the test suite** (`gates_dur`). A suite that takes hours is not run before committing: it gets skipped.
- **Pre-tool brakes: how many times they stopped something and how many times they were skipped** (`frenos`). The two numbers of the same rule together: without the first, a brake that worked looks useless. "Blocked" is a bit less than the blocks in Runs, which also count the commit controls.
- **Closing automatic controls: decisions that rejected a piece of evidence** (`evidencia_cierre`). How many times the brakes that prevent closing without evidence rejected it.
- **Escapes concentrated in a single rule** (`escapes_regla_dominante`). Whether what escapes the controls comes almost entirely from a single rule.
- **Rules that are candidates for retirement: tested, never found anything** (`reglas_candidatas`). Rules that can turn red but never found anything, despite plenty of mileage.
- **Rules the test bench actually tested** (`reglas_probadas`). A rule without a test that forces it to fire is not judged: it shows as "not tested", never as a candidate.
- **Reviewers worth a second look: they stop little and cost a lot** (`revisores_costo_beneficio`). How many reviewers almost never see what they flag get fixed and spend many tokens per launch: the mark only proposes keeping them for critical changes; a person decides.
- **Commits per lane: pipeline, declared shortcut or none** (`carriles`). How many commits went through the pipeline, how many through a declared shortcut and how many through none.
- **Machines with an active rollback: they do not update on their own** (`vueltas_atras`). How many machines undid an update and hold it back until a later version comes out.
- **Machines with the production guard outside today's origin** (`origen_freno`). How many machines have the production guard installed from the old origin or another one. With none left, the installer stops accepting the old one.

**In Projects:**

- **In the backlog: written and not started yet** (`backlog`). How many stories are written and not started.
- **With a status the dictionary does not recognize** (`estados_sin_diccionario`). The statuses nobody translated: they are the work list for the next dictionary.
- **Time per stage: from ready for development to closed** (`tiempo_por_etapa`). Where work stalls between one stage and the next.
- **Started stories stuck in the same status for a long time** (`edad_estado`). Started work —in progress or blocked— that has not moved for days. In Projects, "stalled" counts only the ones in progress.
- **Code changes without a story** (`sin_historia`). Changes that reached main in the last 28 days without naming their story. Only measured: it blocks no one.
- **Products where a single person made 75% or more of last year's commits** (`bus_factor`). The engineering risk is not the code: it is the only person who knows how to change it.
- **Products without a production pipeline** (`sin_pipeline_de_prod`). It is not quality: it is exposure. For them "deployments" is zero because there is nowhere to look.

**In Runs:**

- **Times the controls log recorded a block** (`bloqueos`). How many times a control actually stopped something, across the machines' whole controls log (including the commit ones): not the Controls column in Runs, which counts only each run's own. It is a bit more than "blocked" in the brakes card under Harness, which counts only the pre-tool brakes.
- **A pipeline run, end to end (median, hours)**. How long a full run lasts.
- **Model responses per pipeline run (median)** (`pasos`). A run's cost depends on how many steps it takes: that is the variable that explains it.

**How to hide one.** In Configuration, section «Notices and night runs», «Cards the site shows» has one checkbox per
card. Uncheck the ones you do not use and propose the change: it goes to `operations.json` in the operations repo
(`site.hidden_cards`). A hidden card is not built and does not reach the screen, and Harness says how many are hidden.

#### What is not measured yet

A card without its source shows **not measured**, with the reason and the date of the last snapshot; never zero. Today
they depend on sources that are not always there:

- The story contract and declared dates need the records of the night capturer.
- Process improvement, rework, backlog and time per stage need the night stages snapshot; age in status also needs the
  per-project snapshots.
- The quality and control ones (mutants, coverage, tester guide, brakes, escapes, lanes) and the three in Runs come from
  the runs mailbox: without a read mailbox, they stay not measured.
- Bus factor needs the declared products (`repos.json`), and products without a production pipeline need the declared
  pipeline debt.

If the card calculation fails, every card says so with its own reason: «the card calculation failed».

### How it works

**What it answers:** what does the agent do with a story, step by step, in this organization? Only maintainers see it.

At the top, **Your organization**: the integrations that are on and off (crossed out), the active reviewer packs and the
rules (how tests are named, which screens need an end-to-end test, which language the app uses). Below, the steps of the
run in order; apart, under "Outside the main path", "Close the story" (closing its work item on the team
platform), and at the end,
under "At any step", what acts throughout the run. Choosing a step shows:

- **Guides it cites:** the step file and the guides it names.
- **Depending on the story:** what is added only for some stories, with its condition. For example, for a story that
  touches a screen: the mockup in "Draft the plan", its approval in "Approve the plan", and the browser test, the
  screenshots and the readability review in "Try it live".
- **Reviewers:** the harness ones, grouped by when they join, and the ones from each pack, with their condition.
- **Checks:** the ones that block, warn or only record in that step. At the very bottom, the ones that act at any step.

Each piece says whether it belongs to the **harness** or to **your organization**. What depends on an integration that
is off shows as **off in your organization**.

Everything comes from what the harness runs on: the step table, the reviewer selection, the list of checks, the
detectors that decide each piece, and your organization's profile. When one of those sources changes, the tab changes
by itself.

![How it works: your organization at the top, the steps on the left and what happens in the chosen step on the right](sitio-de-la-organizacion/capturas/como-trabaja.png)

**Improving a harness piece.** The harness is not edited from the site. "View code" opens the file in the public repo;
"Suggest an improvement" opens a box where you write, in your own words, what you would change and why. "Open the
request on GitHub" opens a new request in the public repo with your text, the piece, the step and the version already
written: you send it with your own GitHub account. The site keeps no key for this.

**Editing a reviewer of your organization.** The reviewers of the packs that live in the profile repo have "Edit", and
each pack has "+ Add reviewer". You change the name, when it joins, what the change has to touch, which files it looks
at, the prefix of its rules and its instructions. "Check" runs it through the same reader the harness uses to load packs:
if something is wrong, it says so and "Propose" stays off. "Propose" opens a single request to the profile repo with the
pack and the reviewer's instructions, and another maintainer approves it, as in Configuration. Removing a reviewer is
done by hand in the profile repo.

**What to do:** if a piece is unclear or something is missing, "Suggest an improvement". If a pack of your organization
says it cannot be used, it is fixed by hand in the profile repo: until then the harness does not load it either.

**Work modes.** With work modes on, the tab adds a selector with your organization's
active modes, the default first; without the profile repo, the four factory modes. A mode with a problem is not offered,
and the problem is shown above the selector. When you pick a mode, without reloading the page:

- Each step says whether that mode runs it. The steps it skips are folded away and struck through in the list. Start,
  Implement, Run the tests and Prepare the pull request say "always", with a lock: no mode removes them.
- "Approve the plan" says whether the mode brings the automatic plan review.
- **Before:** and **After:** name the mode's extra actions on that step, with "stops if it fails" where it applies. One
  that cannot run says why: it is in no pack, or its pack is not active or has problems. The steps that review or test
  carry no actions. On a step the mode skips, its actions say "they do not run".
- Below the steps, **It can step up if…**: each rule of your organization that adds a control the mode does not have,
  and whether it is required or can be skipped with a signature. If the rules cannot be read, it says so with the reason.

Modes, actions and rules come from the same readers the harness runs on: the tab does not edit them (modes are changed on
their own page, below). With work modes off, the tab is the same as always.

**Work modes, each mode drawn.** With work modes on, above the selector there is a link to a separate page
(`/como-trabaja/modos`), also only for maintainers. At the top, the active modes, with the default marked; the archived
ones, apart and folded. In the middle, the chosen mode as a column of cards, one per step and with the screen names:

- Each card says who runs the step: the harness, the dev's session, a separate agent or a person. "Approve the plan" is
  the stop of the "The plan" box, below "Draft the plan" and "Review the plan".
- A step the mode does not run takes one line, dimmed, with "does not run". The four steps no mode removes carry a
  lock. A step that one of your organization's rules adds to the mode is dashed: "sometimes, if it touches something
  sensitive".
- On the left, the loops with their limit: "if there are errors, up to 3 times".

Touching a card shows its details on the side: what it does, who runs it, its loops, its level and effort where it uses
them, what it checks inside and its extra actions, as text. With no card open, the side shows the mode's data: whether it
goes first in the queue, how many steps it runs, which ones it leaves out and which ones it adds if it touches something
sensitive. At the bottom, what a person decides in any mode.

A broken mode is listed at the top with its reason, and it is fixed by hand in the profile repo. Without the profile
repo, the page says the same as Configuration and draws the four factory modes. With work modes off, the page says they
are off.

**Changing a mode.** With "Edit", each card gets a switch to turn that step on or off, and the details let you change
what it checks inside, how many times it loops back, the model and the effort. In the mode's data you change the name,
what it is good for (what the dev reads when picking it) and whether it goes first in the queue. Several modes can be
changed together.

- Turning a step off also turns off whatever needs it, and the bar at the bottom says so. Turning it back on restores it.
- What cannot be touched is grayed out and says why: a step that needs another one, or a model above the organization
  limit. Steps with a lock have no switch.
- "Approve the plan" lets you pick a person or the automatic review. Production, deleting data and who sees what always
  go to a person.
- A plan nobody would look at cannot be sent, and the bar says what is missing. There must always be one mode with
  "Reviewers": the last one cannot be turned off.
- "Fix the verification on its own" is shown and saved, but it does not work yet.

**Creating, archiving and picking the default.** Also with "Edit", and sent together with everything else:

- **"+ New"** asks for a name and which mode to copy. It is copied once, as it looks at that moment, with its actions;
  after that, each one goes its own way. A rule that names the modes it applies to does not reach it: the page says which.
- **"Use as the default"** picks the mode that comes first and the one that runs when nobody is there to pick. The previous
  one stops being the default in the same change. If the new one has fewer controls, "Review" puts that first and says
  which.
- **"Archive"** stops offering a mode and does not delete it: it stays in the file, and what was already done with it still
  counts. It is grayed out, with the reason, on the default, on the only one left and on the last one with "Reviewers".
  Under "Archived", **"Offer it again"** brings it back; if another mode already uses its name, it asks you to change it.
- **"Back to the built-in one"** shows on a factory mode your organization changed. It first shows what is lost, and only
  then changes it. It stays the default if it was.

"Review" says in words what changes. Whatever removes a control goes first and apart, with what is lost. "Send" opens a
pull request in the profile repo, or applies it by itself if the organization chose so, with the same path and the same
permissions as Configuration. Only what you changed is saved: the rest of the mode keeps improving with the harness.

If someone else changed something different while you were editing, the site joins both changes and asks you to confirm
again. If you both changed the same thing, it shows the two versions and you pick which one stays. With a pull request
already open on the same file it does not open another one: it gives you the link.

**How much a mode uses.** A mode's data says how much one of its jobs uses, in tokens, and how much each step does. The
number is the typical one (the median) of the jobs with that mode that finished in the last 30 days.

- It shows up with 10 measured jobs. With fewer, it says how many there are. What was not measured is said apart and does
  not count as zero.
- A job with no story does not record what it uses yet: the small change and urgent modes say "Not measured".
- They are tokens, not money. What the model reads again from the same conversation is not counted, same as in "Runs".
- The agents that review go apart, because they report a total of their own that cannot be split by step. Only the jobs
  that measured all of them count, and the page says how many.
- If the runs were not read in full, the page warns that some jobs may be missing.
- If a mode changed recently, its number mixes jobs from before and after the change.

**Seeing who changed a mode.** From a mode's data, "See the changes to this mode" opens another page
(`/como-trabaja/modos/cambios`), also for maintainers only. It says who changed it, when it went in and what changed, in
the same words as "Review"; whatever removed a control goes apart. "All" shows the ones of every mode.

- For a change made from the site, the who is the email of the person who asked for it. For one made by hand in the
  profile repo, it says "by hand in the repo" and shows the name that person committed with.
- It comes from that repo's history, which the site downloads in full. It looks at the last 200 times `team-repos.json`
  was saved, and a new change shows up with the next read.
- It does not say who approved the pull request. And whoever can write to that repo could put someone else's name: it is
  there to find out, not to enforce.

<!-- maintainers-only -->
### Hours and tokens

**What it answers:** how long did each machine's agent sessions work, and how many tokens did they use, day by day?
Maintainers only: a person with the developer role does not see the tab, and the `/api/horas` address answers that
they have no permission.

**At the top, the week.** The 7 newest days, against the 7 before. Four cards: the hours per day with the harness
working, team average per measured day; the week's tokens without cache; the days not measured (machine × day); and the
estimated cost of the week. Below, one row per person: it groups each person's machines through `people.machines`, and
a machine without a person shows its own name. A folder without a person that has the same machine fingerprint as an
assigned one (the machine changed folders in the mailbox) belongs to that person, and a day the machine uploaded through
both folders (with the same tokens) counts once; with different tokens they are two machines and both count. It gives the hours per measured day, the week total, how many of the 7
days were measured, the tokens without cache and the estimated cost. A person with no measured day says "not
measured", not zero. Hidden machines and those that never uploaded hours (old names, CI machines) are left out: the page
says how many.

**The cost is an estimate.** It multiplies each model's tokens by its price, in dollars per million: read (input
without cache), write (output) and cache read. The prices live in `operations.json`, under `site.prices`, with the page
each one came from and the day it was taken; they change through a pull request to the operations repo. Nothing counts
as zero without knowing it:

- A day uploaded by an older harness does not carry tokens per model: it says "no model data".
- A model missing from `site.prices` says "no price for <model>". It is also looked up with the Ollama cloud suffix
  (`-cloud` or `:cloud`) first, because Ollama answers with the name without the suffix.
- If part of the week has a cost and part does not, the page shows the cost of what could be counted and, below it,
  what was not counted.

The read tokens of a Claude model include cache writes, which cost more than input and differ by whether they last 5
minutes or 1 hour. They are priced on their own (`cache_escrita_5m` and `cache_escrita_1h` in `site.prices`). If the
model has no such price, that part is not counted as input: the page says "no cache-write price for <model>".

**The last 6 weeks.** Two bar charts, one per measure: the hours with the harness working per person, stacked by week,
and the tokens without cache per week. A week not measured stays empty and says "not measured", never zero. Hovering
over a bar shows its value. The cards at the top carry an arrow against the previous week, only if both were measured.
The machines that upload runs but no day of hours (an old harness) go in a single notice, with the list: the harness
needs an update on them. A folder with only logs (a lab machine, an old name) uploads no runs and gives no notice. One
with no runs in more than 30 days goes in a note as an old machine, with its last upload. A machine that has uploaded
nothing in more than 2 working days (and uploaded something in the last 30) goes in another notice, with its person and
its last upload.

**Below, folded, the day-by-day table.** First one row per person with the hours of each day: the hours with at least
one agent working on any of their machines, so two machines working the same hour count as one. For that, each machine
uploads its time ranges for the day. If one of their machines has an older harness
and does not upload them, that day's hours are added up and the cell says "added up, may overlap". A day without hours
says what happened: "—" no activity (their machines already uploaded that day and there was no session: no agent work,
a holiday or the machine was off), "not uploaded" (one of their machines has not uploaded that day yet; one that has
uploaded nothing since a week before does not count), "hours not measured"
(there were sessions, but their hours were not recorded) or "not measured". Saturdays and Sundays are shaded; holidays
are not told apart, because the site has no calendar. Inside, folded again, the usual one by machine. It is a table of the last 30 days, one column per machine and a total row per day. The day is each machine's own day
(its time zone), and only closed days arrive: today is watched in the office. Each cell has:

- **Hours with the harness working:** the time when at least one session was working on that machine. Two sessions at
  the same time count once; it never goes over the hours of the day.
- **Session hours:** the sum of the time of all sessions. Two sessions at the same time add up both, and it can go over 24.
- **Tokens:** read, write and cache, as on the office card, from that day's messages in all the machine's conversations
  (Claude with its agents, and Codex).

A session works from the moment a turn starts until it ends, without counting the time it waits for the person (a
permission, a question or a plan): a wait all night is not hours. The total of a day adds each kind of hours separately
across machines and says how many were not measured.

**«Not measured».** A machine with no file for a day says **not measured**, never zero: it may not have the mailbox set
up, be off, or not have uploaded yet. If only a part could not be read, the cell says "hours not measured" or "tokens not
measured", with the reason on mouse-over.

**Turning it off on a machine:** `TYCON_WORKDAYS=0` in its environment. It records and uploads nothing, and the site
shows it «not measured».

**The Codex limit:** Codex does not say when it asks for a permission, so the time it waits for the person inside a turn
counts as work. A Codex turn that is cut off without finishing counts up to its last tool.

### Configuration

**What it answers:** how is the organization configured, and how is it changed? Only maintainers see it. The next part
goes through it section by section.

At the top there are four cards: machines to confirm, sections with something to fix, sections up to date, and machines
with an old harness version or "no news" (they have not sent runs for a while, so their version is not
known). Below, seven tabs, one per theme: **Who can do what**, **Repos**, **Models and limits**,
**Merge rules**, **Credentials**, **Notices and night runs** and **The site and
installation**. A number next to a tab says how many things are waiting there.

![Configuration: the four cards at the top and the Who can do what tab](sitio-de-la-organizacion/capturas/configuracion-personas.png)

<!-- /maintainers-only -->

## The «Offices» tab

Each team machine's office, live: the same one `/office` draws on the machine, with one room per machine. Tapping one
makes it big, and its sessions show below with the same columns as the local page.

**Who sees what.** `site.offices.visibility` decides it, in Configuration. By default it is `maintainers`: maintainers see
every office and each dev sees the offices of their confirmed machines, as in Runs. With `everyone`, everyone who signs in
sees all of them, and that includes the whole conversation of every session of every dev, not only the snapshot: choose it
knowing that. Without a role, none.

**Joining takes zero steps for the dev.** Each team machine asks to join by itself: with the site address in the team
profile, when a session opens, or while people work (the team layer updates itself every 30 minutes). The machine makes
its key pair, sends the site only the public key and shows the dev one line with the fingerprint. The dev runs nothing.
A maintainer approves it once, in Configuration → «People and machines»: approving is confirming that the request's
fingerprint is the same one that machine left with its runs in the mailbox. Until it arrives, the request says it is
waiting for the machine to leave its fingerprint, and at what time the site reads the mailbox again. The key is valid
while the machine connects, and expires after 30 days without connecting: then the machine asks to join again, by
itself. Disabling a machine cuts its connection.

**What leaves the machine.** The same as the local office shows: each session with its name, its state, its work, its
assignment, what it is doing and its last action; the board, the tables, the tokens, the messages between sessions (the
paper planes), each session's conversation, which opens with «See conversation», as on the machine, and the two numbers
of the racks: the percentage of memory and of processor in use, whole numbers from 0 to 100 (not the machine's name, nor
its processes, nor totals in bytes), and, while a large test run is going, the name of the session that holds the
heavy-test turn and how many suites it runs (not its process nor its folder), and the files each live session declares:
its name and paths inside the repo (`<repo>/<path>`), never outside a repo. The site does not draw them: through the
signed board request it hands them to the other machines whose offices that machine's person sees, so they warn when
they declare the same file (T-2097). Each text leaves without the home folder or the keys that are recognized. The conversation travels apart from the snapshot, only to a site
that understands it, and the site keeps it only in memory: nothing from the office stays on its disk. So maintainers see
live what each dev is doing; each dev knows it from the fingerprint line.

**The team board, once.** When the board lives on the site, no machine sends it in its photo: each office shows only its
own, its sessions with their signatures and its "Your turn". The board is drawn once, above the offices, in "The team
board": its rows in their columns, its "Your turn", its tables and the time of the last change, given in the time zone
of the machine that made it. A row that a session is already working on is not repeated: it shows in that session's
office. Maintainers always see it, and a person only with `site.offices.visibility: everyone`, because the board counts
the work of every machine. Each machine's local office shows both together, as before.

On the site a row goes to the column of its state: its pull request does not move it to "Waiting to enter" or "Done",
and a signature for a session that already closed does not move to "No session" on its own. Each machine's local office
still does that. So that nothing is counted twice, shared mode needs the harness up to date on every machine: one that
is not keeps sending the board rows in its photo, and the site draws it as today, with those rows in its office.

<!-- maintainers-only -->
**How it works inside.**
- **The network.** Each machine opens an outgoing connection to the site (`wss://`, port 443). Nothing comes in.
- **A single copy of the site.** Each machine's last snapshot lives in the site's memory, so each install recipe keeps
  a single copy running.
- **The fingerprint also goes through the mailbox.** That way, a join request from outside has no way to bring a
  matching fingerprint.
- **The key is not renewed.** It expires only after 30 days without connecting, and it is disabled machine by machine.
- **What leaves, in a single list.** It is the local office's (`scripts/tools/office/fields.js`): what is added there
  leaves in both.
- **One process per machine.** It runs in the background, reports each change and lives while there are sessions open.
- **The machine routes.** `/live/machine` and `/live/enroll` stay outside the platform lock: the machine comes in with
  its key, not with a browser session.
- **The shared board.** `/live/board` is the door to the office board kept on the site, also outside the lock. Each
  request is signed with the machine's key, and the site only serves an approved one with a confirmed person. The board
  lives on the site's disk (`SITE_DATA_DIR/board/`), with the history of who changed what. Without `SITE_DATA_DIR`, the
  site answers that it does not keep the board. Its own limit, per address and per key, uses the same numbers as the
  offices.

<!-- /maintainers-only -->

The back channel is closed: the site cannot send orders to the machine. A message the machine does not expect is
dropped and cuts the connection.

<!-- maintainers-only -->
**An already installed site: the one-time step.** `/live/machine` and `/live/enroll` are in `RUTAS_SIN_SESION`, but the
platform lock of an already installed site does not learn it by itself. In Azure, run once the recipe's
`--excluded-paths` command, which already names them; in the local recipe with a tunnel, leave them free in the tunnel's
lock. The sessionless check confirms it: `node scripts/site/check-deploy.js --url https://<site address>`, which warns
«the one-time step is missing» if the lock covers them. The shared board adds `/live/board`: a site installed earlier
runs that command again. If both machine routes get through and only `/live/board` is covered, the check warns «the
board does not reach the site», and every `board.js` on an approved machine also says so when it falls back to its local
board.

**When the site restarts or updates.** When the platform signals that it is shutting the old instance down, the site
closes each machine connection asking it to reconnect (code 1012), and the machine comes back right away. If a machine
reconnects at a fixed pace, for example every minute, the site's log says so once an hour ("reconecta cada ~61 s"):
something in between cuts long connections. On Cloud Run it is the service timeout (see its recipe).
<!-- /maintainers-only -->

## Configuration, section by section

Each section is a part of a configuration file that lives in an organization repo: the **operations repo** (the night's
and the site's things) or the **team profile repo** (what reaches each machine). Each one says at the top right how it
is: **up to date**, **to confirm**, **not configured**, **view only**
, or **reviewed** while you have a reviewed change not proposed yet.

**The cycle of a change.** Nothing is written directly. You change a section's fields and press **Review changes**
: the site validates the change with the same rules the harness uses and says "Reviewed: it is well
written" or what is wrong. Then **Propose the change** shows,
at the top, a plain-language summary of what changes ("You add x@acme.example as dev in Who gets into the site",
"You change "Character limit" from 1300 to 1500") and, below it, only the lines that change, with three lines of
context: what goes out is red with a `−`, what comes in is green with a `+` (the sign is there so it reads without
relying on color), and the unchanged stretches are folded into "… N unchanged lines". **See the full files** opens both files in full. The file is written in a format with braces and quotes; you do not need to
understand it: check that the only thing that changes is what you changed. **Confirm and propose** opens a change request (a pull request) in that section's repo, and the section shows the link to the request.
It is sent only once: while the site works, the section's buttons and fields are switched off, and each proposal
carries its own mark, so a double click does not create two requests. If the response is cut off (the network, a site
restart in the middle of the request), the page does not show the error right away: it checks up to three times, after
2, 5 and 10 seconds, whether the request for that proposal exists, and shows its link if it does. Only when it finds
nothing does it show the error, which asks you to reload and check whether the request was opened before repeating it.
The page never resends the proposal by itself.
Someone on the team reviews it and merges it.

You do not need to reload the page. While the request is open, the page asks every 10 seconds whether it went in, for
up to 10 minutes; with the tab hidden it stops asking and resumes when you come back. When the request goes in or is
closed, the site rereads the repo and the page takes the new version. If, while you were editing, someone changed
**another part** of the same file, your change is put on top of the new version and the difference shows it before you
confirm again. If they changed **the same thing** as you, the section shows each value with both versions: **Keep
mine** or **Take the current one**, and what you entered is not lost. A
list counts as a single value: if you both touched the same list, you choose the whole list. If you reload the page with
something not yet proposed, the section offers **Recover what you were entering**. What you entered lives in your browser while the tab is open and never goes to the site. In a browser that
does not allow storing it (a private window, for example) the page works the same, without that offer. The accepted
differences between products are not merged: if their file changed, they ask you to reload as before.

**What each button does.** Every button that asks the site for something ("Review changes", "Confirm and propose",
"Invite", the machine buttons, "See its stages"…) turns off while it works and says what it is doing: "Checking…",
"Proposing…", "Saving…". A second click does nothing. After ten seconds it adds "still working". If it fails, it says
why next to the button, or where the section shows its errors, and the button is active again.

**Proposed is not saved.** While the pull request is open, the section says "Proposed in pull request N: not merged
yet", with the link, and not "no changes": that is what main has. When it goes in, it says "no changes" again. If it is
closed without merging, the section says so, the field shows what main has again, and what you wrote is kept so you can
recover it and propose it again.

**The difference shows what changes in value.** The site writes each file in its own format (two spaces, one item per
line). If the file in main was written another way, the difference does not fill the screen with that: it shows only
the lines whose value changes, with the change marked inside the line, and a line above says "The pull request also
reformats the file: lines that change in form, not in value: N".

**When new data needs a newer harness.** If what you propose in the team profile is only read by a newer harness (the
session names, the signature levels, the notification channels…), the same pull request raises `requires.harness` in
`team-layer.json` to that version, as long as every **active machine** (the ones with news in the last 14 days)
already has it. Before you confirm, the section says so: "The pull request also asks for harness …, because of …: the
active machines (N) already have it". If an active machine is behind, or its version could not be read, it does not
raise it: it stops and names them, with their person and version; propose again once they update. A machine with no
news in the last 14 days does not count, and the section says which ones were left out. If it is not known which
version the machines have (none active, the mailbox cannot be read, or the site does not know its own version), it
does not raise it either. A layer that cannot be read is never overwritten. Without `team-layer.json`, the pull request
carries one file.

**Download** downloads the changed file, for when the
site cannot propose: you hand it to whoever has access to that repo, who uploads it with a change request.

![A section changed and reviewed: "Reviewed: it is well written"](sitio-de-la-organizacion/capturas/configuracion-revisado.png)

![Before proposing: the lines that change, highlighted, with "Confirm and propose"](sitio-de-la-organizacion/capturas/configuracion-diferencia.png)

![The open request: the section shows its link](sitio-de-la-organizacion/capturas/configuracion-propuesto.png)

**What shows as "view only".** Some sections are shown without being editable, and they say why. For example, "Azure
DevOps" when the profile repo lives on GitHub, a section that the harness version the profile asks for cannot read yet
(the section says which version to ask for), or the thresholds while the night does not read the organization's file
yet. To change them, first do what they say.

The sections, in the order of the screen:

### Who can do what

- **Who gets into the site**: the list of who gets in and what they see, one row per person,
  with their role ("Maintains the site" or "Developer") and one or more emails. Nobody gets in if they
  are not here, with any sign-in. Maintainers see the Configuration tab and propose changes; devs see their own things.
  A person gets in with any of their emails and sees the same. To add someone: Configuration, in People, "Who gets into
  the site" → **+ Add person**, their email and their role; it is done here, without the Microsoft
  portal. For someone from outside the organization's directory, **Invite** (below, "Inviting someone") adds them and
  sends them the Microsoft invitation. The first time, the section brings the list built from what there was before (the maintainers and each person
  with a confirmed machine) and warns that it is not saved yet: it is saved when you propose it. If someone leaves the
  list, as soon as the request is approved and the site refreshes (at most 15 minutes), their next page is "Your
  account is not in the list", with no data. Above the list you see how people sign in to the site; that is changed at
  installation. The runs mailbox and the refresh go here too. The site's address does not: it is written in one place
  only, "The site's address on each machine". It lives in `operations.json`, in the
  operations repo. Another maintainer reviews it. **"How often the site updates"** takes 5 to 120 minutes; undeclared, 15. Shorter, a change shows sooner, but the site reads the operations
  repo, the profile repo and the mailbox again more often while it is awake: more reads to the cloud, which cost a bit
  more on an installation billed by use. It does not keep it awake: asleep it reads nothing, and on waking it reads
  everything.

- **How often the site rereads its data** (`site.refresh_minutes`, also in "Who gets into the site"): how many minutes
  pass before the site reads again the configuration (this operations repo), the runs mailbox and the team profile. It
  goes from 5 to 120 minutes; if you do not declare it, it is 15. It does not install versions: that is "How the site
  updates", in The site and installation. What the site itself changes does not wait for this interval: it shows as
  soon as it goes into the main branch.

- **People and machines**: whose each machine that sends runs is, and which projects each
  person works on. A new machine shows up in "To confirm" with the email it claims; **Confirm**
  puts it in that person's name. It lives in `operations.json`, in the operations repo. A maintainer
  reviews it.

![People and machines: one machine to confirm and the confirmed ones](sitio-de-la-organizacion/capturas/configuracion-confirmar-maquina.png)

- **Who gets the notices and the requests**: who gets assigned what the
  night finds (an old dependency, a watcher finding). It lives in `operations.json`, in the operations repo. A
  maintainer reviews it.

- **Who relays a developer's OK**: whether the organization works with a
  coordinating session that passes a developer's OK on to the session doing the work, to waive a reviewer's critical
  finding or sign off a criterion that cannot be tested live. «No» (the default): the developer writes the OK in their
  own session's chat. The question is "Who passes on the authorization to skip a serious check?": "Each developer
  (default)" means the developer writes the OK in their own session's chat; with "A coordinating session", "What do you
  call it?" appears (stored in `approvals.relay_session`, by default «coordinadora»). It only counts from here, never from
  a machine. Which session is the coordinator is designated on each machine: the developer asks that session in their
  own words, the session runs `marker.js designate-relay`, and the developer clicks the box that says which session it
  is and in which folder (with no click, the old sentence stays as the fallback). It is withdrawn with
  `marker.js withdraw-relay`. It is recognized by its
  conversation, not by its name: it keeps counting after the session restarts, and has to be designated again after a
  new chat or a `/clear`. A session with the same name cannot relay.
  Then comes **who signs each commit in a run** (`approvals.local_commit`). "No one: the agent commits on its own" is
  the default: the person approves the pull request, and the commit, which is local and can be undone, asks for nothing.
  "The coordinator, before each commit" adds a second look: the agent does not commit without its ok to save
  (`marker.js approve-save`), and a change after the ok needs another one. If the profile does not delegate the `save`
  signature, the person gives it in the window. The site does not propose it to a layer that requires a harness version
  that cannot read it yet.
  Below it is **who signs each thing**: one row for each signature in the catalog
  (`guides/owner-signatures.md`), with three choices. "In the owner's window" is the default, except for the four the coordinator signs (`guides/owner-signatures.md`), which show "To the coordinator (default)": the owner answers in the
  permission window; where the window does not reach, approves with a click in the options box or a written "aprobado"; in Codex, signs at their terminal. "Delegated to the coordinator" (`approvals.delegated_signing`) makes it routine: the
  harness gives it on its own, in any session, with or without a coordinator (`guides/owner-signatures.md`, «Las firmas
  de trámite las da el arnés»), and its sentence is recorded; what is delegated is not protected against an
  agent: if the coordinator decides to approve it on its own, the harness cannot tell it apart from the owner's ok, so
  delegate only low-risk things. "Owner only" (`approvals.owner_only`) locks it: the site does not offer to delegate it,
  and it does not offer it for what cannot be signed from another session's tab either. The fixed notice says so:
  "Loosening a control is always approved by a person, with a click (in Codex, at their terminal), and the emergency only at their terminal: it is not delegated." Without a
  designated session, delegation does nothing, and the section warns about it. Delegation applies only on the machines
  in the list below (`approvals.delegated_machines`), named by their fingerprint: the ones the runs mailbox saw are
  added with a button, and another one by typing its fingerprint. By default, on none. All of it counts only from
  here, never from a machine.
  Further down is **the level of each signature**: one row for each signature in the levels table
  (`guides/owner-signatures.md`), with its default level: 1 routine, 2 exception, 3 irreversible.
  The selector starts at that level, so the organization can raise it and never lower it (`approvals.levels`). The
  higher of the table and the profile applies. The screen offers only routine for delegation: a signature at 2 or more
  is not offered (the procedural exceptions are delegated by writing their name in the profile;
  `guides/owner-signatures.md`, «Qué excepciones se delegan»). If it was delegated, raising it removes it from the delegation in the same change. If
  the profile delegates it anyway, the harness removes it when reading and reports it as ignored; the rest stays
  delegated. Going back to the default level removes the signature from `approvals.levels`. Proposing levels requires
  the team layer to ask for a harness version that can read them.
  Who signs each level: 1, the coordinator if the profile delegates it (the plan, only with the approved verdict of the
  automatic review she launches), otherwise the dev; 2, always a person; 3, a person, and the emergency at their
  terminal. The person approves in the window; where the window does not reach (a tab without permissions, a background
  session), with a click or an "aprobado". With nobody to answer, anything not
  delegated waits: the system does not look at the time, it asks for the signature anyway and, if nobody answers, the
  session stays stopped at that step. With Codex, which has no window, everything is signed at the terminal. The full matrix
  is in `guides/owner-signatures.md`.

  The agent commits and pushes its working branch without asking: the person approves the pull request, and every push
  to a shared branch, in the permission window.

  **Who signs? In short.** To know who signs something on your machine, look here:

  | What has to be signed | No coordinator, you are there | No coordinator, you are away | Coordinator, you are there | Coordinator, you are away | The automatic review |
  |---|---|---|---|---|---|
  | Open the pull request · 1 | you | waits | the coordinator \* | the coordinator \* | does not apply |
  | Ask for another review · 1 | you | waits | the coordinator \* | the coordinator \* | does not apply |
  | Approve the plan · 1 | the session's own review, if it says approved \*\*; otherwise you | the session's own review, if it says approved \*\*; otherwise it waits | the coordinator, only with the approved verdict of the review she launches \*\* | the coordinator, only with the approved verdict of the review she launches \*\* | required: without its "approved", a person signs |
  | Approve the plan of a sensitive story · 2 | you | waits | you | waits | attacks and warns, never approves |
  | Skip a control · 2 | you | waits | you | waits | does not apply |
  | Accept a criterion that cannot be tested live · 2 | you | waits | you | waits | does not apply |
  | Mark a criterion as tested by hand · 2 | you | waits | you | waits | does not apply |
  | The emergency · 3 | you, at your terminal | waits | you, at your terminal | waits | does not apply |

  \* Only if that signature is "Delegated to the coordinator" and your machine is in "On which machines delegation
  applies"; otherwise it is the same as without a coordinator. \*\* The automatic review of the plan is launched by the
  coordinator or, without one, by the session itself, and it approves a routine plan only if it says "approved" (unless
  the organization asks for the click: option O4, `plan_review.routine_approval: person`); the plan of a sensitive story
  is always approved by the dev. On a change with a work mode, whether the review is enough is set by the mode, unless
  O4 asks for a person: that one overrides it. Why each routine is routine, and the notes, in
  `guides/owner-signatures.md`.

  **Where it is configured**, all in this section:
  - **A · whether there is a coordinator**: "Who passes on the authorization to skip a serious check?", with "What do
    you call it?" when it is "A coordinating session".
  - **B · on which machines**: "On which machines delegation applies", each one by its fingerprint.
  - **C · who signs each thing and its level**: "Who signs each thing" (the harness brings the list, the same for
    everyone; the team does not add or remove rows) and "The level of each signature" (it goes up, never down; only
    routine is delegated).
  - **On each machine**, the designation: the owner asks the chosen session, the session runs
    `marker.js designate-relay`, and the owner clicks its box; that click names it and confirms it to sign what is
    delegated. With the fallback sentence, that session also runs `node scripts/lib/delegated-signing.js confirm-designation`
    and the owner approves it with a click (see
    `guides/owner-signatures.md`, «Aprobar en nombre del dueño»). It is recognized by its conversation, keeps counting
    after a restart, and has to be repeated after a new chat or a `/clear`. If nobody designated it, nobody confirmed
    the designation, or the session is closed, there is no coordinator: everything goes to the developer.

- **"The changes of a site maintainer"**: whether a change proposed by a site maintainer goes in
  by itself, or stays as a request for another person to approve. It is off by default: undeclared, the request stays.
  The organization's rule turns it on ("The branch policy of the operations repo", below).
  On ("yes", `site.auto_apply` in `operations.json`), "Propose" opens the request, approves it with the site's identity
  and completes it; right after, the site reads the repo again and the section says "Applied". It only
  happens if the main branch's policies are met with that vote: if they ask for more (another reviewer, a named
  reviewer, a build), the site says what is missing and leaves the request to be approved. On GitHub, where whoever
  opens a request cannot approve it, the site does not vote: it merges directly if the repository lets its identity
  bypass the review, and if it requires someone else's approval it turns on auto-merge and the change goes in as soon as
  someone approves it; if the repository does not allow auto-merge either, the request stays. Before proposing, next to
  the button, the section says what will
  happen. Who did it stays written: the request's description names who asked for it, and the site's log records
  `cambio aplicado: <file>, pedido <link>` (change applied: file, request). What counts is the option already in the repo: the change that
  turns it on is left to be approved like any other, and only after that do changes go in by themselves. It lives in
  `operations.json`, in the operations repo.

### Repos

- **Where each repo lives**: where the harness, the team profile and the operations repo are.
  It reaches every machine. It lives in `team-repos.json`, in the profile repo. Whoever maintains the harness reviews
  it.

- **Each product's deployments**: which step of each pipeline is test and which is
  production, so that Projects says which version is out. It lives in `operations.json`, in the operations repo.
  Whoever knows the product's pipelines reviews it.

- **Accepted differences between products**: what a product does differently
  on purpose, with a date to look at it again; the night does not count it as a difference. It lives in
  `scripts/ci/product-parity.json`, in the operations repo. Whoever maintains the harness reviews it.

- **Your technology**: what the harness already recognizes, the file endings your team adds as code,
  the test tools (the built-in ones, and the ones your organization changed or added) and three rules: the test name
  style, which screens need a browser test and the application's language. Without saying anything, the harness does
  not impose any team's style. It lives in `team-repos.json` → `stack`, in the profile repo. A maintainer reviews it. A
  tool that is not on the list is requested with «Ask your agent» (below, §Your technology).

- **Work items**: where and how the night requests work. At the top, the **organization** and
  the **project** that receive the work items of the run review and the watcher; if one is missing, the section says
  which one and that the run review and the watcher will not request work; vulnerabilities still do, in each
  repo's project. Then, in a box, the **type** (empty, each project uses its
  backlog item) and the **fixed fields**. Below, **by severity**, a table with one row per field and one column per
  severity (critical, high, moderate and low); its values win over the fixed ones when the field matches. The fixed
  fields and the table apply to vulnerabilities only, and the section says so. With an organization and a project, the
  site reads the types, each type's fields and their allowed values from that project; without them, from the
  products' projects: each field shows its name (with its reference name underneath) and
  each value is picked from a dropdown. Values that start with a symbol, such as a colored circle, are shown without it
  and saved exactly as Azure DevOps accepts them. A field without fixed values is typed in. Without the work item read
  permission, or if Azure DevOps does not answer, a notice says why and everything is typed in by its reference name. A
  field's ✕ removes it (from all four severities, in the table) and can be undone until you save. The title, text, tags
  and assignment are set by the harness and cannot be changed here. "Review changes" validates it with the same reader
  the night uses: a field the harness sets, a value that is empty, starts with "@" or has a line break, or a severity
  that is not one of the four, is marked on its field and not proposed. A project without the chosen type uses its own,
  and the morning summary says so. It lives in `operations.json`, in the operations repo (`work_items`). A maintainer
  reviews it.

![Work items](sitio-de-la-organizacion/capturas/configuracion-pedidos.png)

Below is **Products** (the ones the night checks). **What the organization provides** (the skills, reviewers,
onboarding guides and packs of the profile repo, each with its link) is in The site and installation tab. Both are
view only: they are changed with a request in their repo.

**The configuration of each repo** shows, for each product repo, what the
`.tycon/advisors.yaml` of its main branch says. The repos are those of the dependency review and of `team-repos.json`,
without the public one, the profile repo or the operations repo. Each repo is read only when you open it. Today it edits
the **deprecated code** (`deprecated`): the old folders or files the agent must not copy or touch without a reason. It
goes row by row: path, level (frozen or dead), reason and a date to review it; on top, whether editing deprecated code
without a story warns or blocks. "Review changes" validates with the same reader the harness uses: a badly written row
says what it is missing and is not proposed. A row whose path no longer exists on the main branch, or whose date has
passed, is marked, but it can be proposed anyway. The request changes only that block of the file: the other keys and
the comments stay as they are. Without the file, the request creates it. Whoever maintains the site proposes it, with
`SITE_PRODUCTS_WRITE_TOKEN` (below); without that secret, the section shows what is declared and the file as it would
be, to copy it and open the request by hand.

![Repos](sitio-de-la-organizacion/capturas/configuracion-repos.png)

### Your technology

What the person sees in the section, and what the agent does when asked for a tool that is not there.

- **On the site**: the languages the harness already recognizes, the endings your team adds, the test tools table and
  the three rules. Each tool shows its name, the file that detects it, its origin and what can be done:
  - **included in the harness · not editable**: .NET, Vitest, Jest and Node, which the test gate runs internally.
    «Replace» copies (if the browser allows it) and shows the phrase for the agent, built for that tool: the agent
    builds an organization recipe detected by the same file, which wins; an admin approves it, and from the next
    execution on yours is used.
  - **built in · can be changed**: pytest, Go, Maven, Gradle, Karma and Playwright. «Change» brings the form filled
    with the built-in one, and saving leaves an organization copy with the same name that replaces it.
  - **changed by your organization**: that copy. «Back to the built-in one» deletes it.
  - **added by your organization**: a new tool, like the .NET Framework one with vstest.
  A tool's command runs on every team member's computer.

  ![How the tests run](sitio-de-la-organizacion/capturas/configuracion-tecnologia.png)

- **«Ask your agent»** leaves the sentence «set up my project's tests in the harness configuration». The person pastes
  it into their coding agent, opened in the project.
- **What the agent does** with that sentence:
  1. Looks at the project: which tool runs the tests, the **detection file** (the one in the project folder, for
     example `Cargo.toml`), the command, which report it leaves (JUnit or the Vitest/Jest JSON) and where, and whether it
     measures coverage and in what format (Cobertura, lcov, istanbul, JaCoCo or the Go profile). `{results}` is the
     run's folder.
  2. Writes the `stack.test_runners` entry in `team-repos.json` of the profile repo: `name` (lowercase and hyphens),
     `label` (the name a person sees on the site, for example «.NET Framework (vstest)»), `detect`, `command`,
     `results` and, if it measures, `coverage`.
  3. Validates it with the machines' reader before proposing:
     `node -e 'console.log(JSON.stringify(require("<harness>/scripts/lib/team-repos.js").parse(require("fs").readFileSync("team-repos.json","utf8")).sectionProblems || {}))'`.
     With no problems in `stack`, it proposes it as a request to the profile repo.
  4. An admin approves the request and the tool shows up in the list, where it can be changed.
- **What the recipe allows**, so the agent does not propose something the reader rejects or that never applies:
  - **The report** is `junit`, `jest-json` or `trx` (vstest's, `/Logger:trx`); `path` may use `*` and `**`.
  - **The detection file** is an exact name. It is looked for in the folder under test and, with `detect_depth` (0 to
    3), in its subfolders, skipping `bin`, `obj`, `node_modules` and dot folders. Pick one that belongs to the tool:
    `packages.config` is .NET Framework's; a bare `.sln` or `.csproj` is any .NET's and would take `dotnet test`'s
    place in the other repos.
  - **An organization tool wins over .NET** when its detection file is in the solution's folder (or its subfolders,
    with `detect_depth`). It runs once, from the solution.
  - **What changes from one repo to another** (a category filter, say) does not go in the command: it goes in `repos`,
    one `{ "repo": <repo>, "args": "…" }` entry per repo, with this same file's `<repo>` shape. The command uses it as
    `{args}`; a repo with no entry uses `args_default`, or nothing. `args` cannot hold quotes, `$`, backticks,
    backslashes or line breaks, because it goes inside quotes in the command. The repo is recognized by its `origin`
    remote.
    On the site, «Change» shows «Each repo's filter»: «Add a repo» picks from the organization's repos (those in the
    dependency review and those this file already names), and each row has its filter and its «Remove».
  - **The command runs with bash** and its first word has to be on the PATH (otherwise the gate says it is missing).
    Nothing is read from the repo under test.
- **Where the profile clone is**: `harness.js team-config --no-open` says which folder this machine uses (the
  `paths.team` key). If there is none, clone the `profile` repo from `team-repos.json` into a folder of your own.
- **The request** goes to the profile repo's main branch, **without auto-complete**: an admin reads and approves it.

#### A repo's test environment

Some suites need something set up before they run: a local database in a container, a running server, the variables the
tests use to find it, a pinned Node version for Playwright. Without it, the database tests get skipped and the browser
tests fail, and the test gate counts that as broken code. Every story rediscovers it.

- **Where it is declared**: in `stack.test_environments` of `team-repos.json`, like the test runners. Never in the repo
  under test: the organization decides the command, even when it calls a script in the repo. The site does not edit it
  yet: it goes as a request to the profile repo, with the same validation as above.
- **An entry**:

  ```json
  { "name": "acme-local", "label": "Acme local database and server",
    "repos": [ { "platform": "github", "org": "acme", "repo": "acme-stories" },
               { "platform": "github", "org": "acme", "repo": "acme-backend" },
               { "platform": "github", "org": "acme", "repo": "acme-web" } ],
    "prepare": "bash {sibling:acme-backend}/scripts/test-env/server.sh 5021 && source {sibling:acme-backend}/scripts/test-env/variables.sh 5021",
    "teardown": "bash {sibling:acme-backend}/scripts/test-env/server.sh 5021 stop",
    "requires": ["ACME_TEST_SQL"], "timeout_s": 600 }
  ```

  - `repos`: the repos it applies to, in this file's `<repo>` shape. A repo goes in one environment only.
  - `prepare`: runs with bash from the folder under test. Whatever it leaves exported (also with `source`) reaches the
    suite and `teardown`. `teardown` (optional) takes it down at the end, however the suite ends.
  - `{repo}` is the folder under test; `{sibling:<name>}`, another repo's folder. A companion repo of the story is found
    the way the gate finds it to run its suite (its copy on the story's branch), so the server that starts is the one for
    the code under test. Otherwise, the repo next to it: with the folder under test named `<repo>--<suffix>`,
    `<name>--<suffix>` first. Both come already quoted.
  - `requires` (optional): the variables the setup has to leave set. `timeout_s` (optional, 1 to 3600; 600 if omitted):
    the time limit for each command.
- **What the gate does**: it sets the environment up only when the suite is about to run, and takes it down at the end,
  after the companion repos. A repo with no tests of its own (the stories repo, for example) does not set it up: each
  companion that runs its suite does. Parts and companions of a run that already set it up inherit it and do not set it
  up again. The report records it in `test_environment`.
- **What is left running**: taking it down also stops whatever the setup left running (a server), even if `teardown`
  did not stop it. Whatever has to outlive the run is started separately, like a container. A cut (Ctrl-C) in the middle
  of the setup takes it down anyway, and if a run dies without taking it down, the next one stops what it left. On
  Windows that last part is not possible: there only `teardown` stops it.
- **One run per environment**: two runs of the same environment share what it starts (a fixed port, a database). If
  another run is using it, the gate neither sets it up nor takes it down and exits 75, as when another test run is in
  progress.
- **If it is not ready** (the setup fails, passes its time limit or does not leave a `requires` variable), the gate does
  not run the suite and exits **8, "test environment not ready"**: neither green nor red. Whatever the setup left half
  done is taken down anyway.
- **To turn it off** on a machine or in a CI that sets up the environment on its own: `TYCON_TEST_ENV=off`.

### Models and limits

- **How the agent answers**: the language, style and length of the answers on every machine. It
  lives in `team-profile.json`, in the profile repo. A maintainer reviews it.

- **Which model each pipeline job uses**: the model of the reviewers, the
  deep review, the helpers and the session, as a level, in one table per group with each job's default next to it;
  «the default» keeps the one the installed version comes with. There are four levels, written in the file as
  `economy`, `balanced`, `strong` and `max`. Each provider translates them to its own models,
  and a small line next to each selector says which: «Anthropic: sonnet · OpenAI: gpt-5.6-luna · Ollama: the dev’s · Cursor: the dev’s». A configuration saved with
  Claude's names (sonnet, opus) still works: it shows as levels and the next change to the section saves it as levels.
  With levels, the profile has to require the harness version that reads them; otherwise the site does not let you
  propose and says which one to require. With the required ceiling, a job set above the ceiling is marked in red and
  the change cannot be proposed. Below the reviewers' general level, each installed reviewer, grouped by pack, with the
  level it uses today, where it comes from (the first round, its own, or changed by the organization) and its dropdown;
  «like the first round» lets it follow the general level. The list comes folded and opens by itself if the
  organization changed any. It lives in `team-repos.json`, in the profile repo. A maintainer reviews it, looking at the
  cost.

- **Which model each level is, by provider**: below the job tables, one
  table per provider (Anthropic, OpenAI, Ollama, Cursor) with one row per level (`models.providers.<provider>.<level>`).
  Jobs still choose a level; this table says which model that level is in each provider, and each machine uses its
  provider's table (`models.provider` in `~/.tycon/config.json`, or `TYCON_MODEL_PROVIDER`; undeclared, Codex is OpenAI
  and everything else Anthropic). Anthropic's is fixed: each level is its alias. OpenAI's comes with today's models.
  Ollama's and Cursor's start as «the dev's» (`inherit`): with no model loaded, each dev keeps their own. Cursor's is
  saved but not applied yet. Below each table, the provider's **allowed models list** (`models.allowed`,
  comma-separated): with a list, the site does not let you propose a model outside it, and a machine that still gets
  one uses the dev's and warns. With tables, allowed lists or the nightly row, the profile has to require the harness
  version that reads them.

- **The nightly process**: one row where the team chooses once, for the whole night (learnings, finding proposals and
  office topics), the **access**, the **provider** and the **model** (`models.nightly`):

  | Access | Anthropic | OpenAI | Ollama |
  |---|---|---|---|
  | Subscription | ✅ (the token from `claude setup-token`) | ⏳ not yet: how long its token lasts is still to be measured | ❌ Ollama Cloud is used with its key |
  | API key | ✅ | ✅ | ✅ (Ollama Cloud) |
  | Local | ❌ it has no local models | ❌ its open models run on Ollama | ✅ (with its address) |

  The ones that do not exist or are not done yet show up disabled in the selector, with their reason, and the site does
  not let you propose them. There is a single key, the secret variable `NIGHTLY_MODEL_KEY` of the nightly pipeline: with
  the Anthropic subscription, the token from `claude setup-token`; with an API key, that key. Local needs no key, but the
  agent that runs the night has to reach the Ollama server (the address, by default `http://localhost:11434`). With
  Anthropic the model is an alias (haiku, sonnet, opus or fable) and the mandatory ceiling disables the ones above it;
  with OpenAI and Ollama you type its name, with suggestions from its table and the allowed list. With OpenAI, prefer a
  model without reasoning: in one that reasons, the answer cap also counts the reasoning, and the short finding
  proposals can come out cut every time. The key is created in
  the pipeline and never goes through the profile. **Before choosing the Anthropic subscription**, the copies of
  `instinct-proposals.yml` and `dependency-audit.yml` in the operations repo must be up to date: they are the ones that
  install the `claude` CLI, which only that access uses. The old form of the row (provider and level, with
  `OLLAMA_API_KEY` or `ANTHROPIC_API_KEY`) keeps working and shows as its equivalent; saving the row writes the new form,
  and from then on `NIGHTLY_MODEL_KEY` has to exist. Without the row, the nightly run still runs, but does not write with
  a model: no learnings, no finding proposals and no office topics.

- **Estimates**: the unit your organization estimates in (hours, days or points), the hours in a
  working day (1 to 24; empty, 8) and the hours a point is worth (empty: no rate, and with points the error is not
  calculated). Below, the unit the machines read today. Changing the unit does not rewrite what was already estimated.
  Each story's current estimate also reaches its work item, in Azure DevOps, GitHub or GitLab.
  It lives in `team-repos.json` → `estimates`, in the profile repo; the profile has to require a harness version that
  reads the key. A maintainer reviews it.

- **The short path limits**: how many implementation files a quick fix without a story can change. Two fields: what
  opens without a person, the coordinator by delegation or a tab without permissions (1 to 6; empty means 5), and how far
  the regular signature goes (1 to 12; empty means 8): more needs the person's separate click. Raising the first leaves
  more files without reviewers or the deep review when the risk is normal; raising the second removes the separate
  click on larger fixes. Sensitive files, high risk and the notice to the person do not change, and the first cannot
  exceed the second. An empty field removes the key from the profile. **This section never applies by itself**, even if
  the organization has «The changes of a site maintainer» turned on: it opens the request and a person other than the one who
  proposes it approves it. If the profile repo's main branch does not require such a reviewer, «Propose» stays off and
  says why. Neither the machine nor a variable changes the limits. It lives in `team-profile.json` →
  `short_path.coordinator_max_files` and `short_path.max_files`; who signs what is in `guides/owner-signatures.md`.

- **The sessions on each machine**: when one session coordinates the others,
  how many can be working at the same time on one machine (1 to 20; empty means by each machine's memory: one per 5 GB,
  at least 3) before the next one waits its turn,
  and what names new ones get: as today (whoever opens names it) or a built-in theme (animals, rivers, colors or
  trees) or an **Own list**, with an example of the names that come out. The own list is written here, one name per
  line: letters without accents, digits, hyphen and underscore, up to 40 characters and 200 names, no repeats; empty
  lines do not count. The machine's own reader checks it before it is proposed. Each machine can change both for
  itself, and its list wins over the profile's. The folder where the owner's signatures are left belongs to each
  machine and is not set here. Below, **Adversarial passes at once**: how many at most (1 to 200; empty means by each
  machine's memory: one per 8 GB) and with how much free memory the coordinator gives one more, the extra pass (in %, 1
  to 100; empty means 40). When it launches, an extra pass waits if free memory dropped under 30 %. Each machine can
  change both for itself. They are new keys: the profile has to require the harness version that reads them, and the
  section says so if it is missing. It lives in `team-profile.json` → `coordination.max_working`,
  `coordination.session_names`, `coordination.max_passes` and `coordination.pass_min_free_pct`; the whole recipe is in
  `guides/coordination.en.md`.

- **The /office office**: how many minutes without news a working session has to go before the office says «no news
  since HH:MM» (1 to 1440; empty means 15). The page measures it with its own clock, without asking the machine
  anything; a session in a long step is still alive and is only marked as quiet. It lives in `team-profile.json` →
  `office.quiet_minutes`.

- **Live assigned work**: whether each dev's machine reads what is assigned to its person with their own token and
  sends it to the site (`on` or `off`; empty means `on`), and how often in minutes (1 to 1440; empty means 5). With
  `off`, Home shows the night's read, as before, and a machine cannot turn it on. A single machine turns it off with
  `TYCON_ASSIGNED_LIVE=0`. It lives in `team-profile.json` → `assigned.live` and `assigned.every_minutes`.

- **What each machine cleans up on its own**: three numbers. How many idle hours pass before a work folder that is
  already merged is deleted (0 to 720; empty means 4). How many untouched days pass before the temporary folder of a
  session that is no longer alive is deleted (1 to 365; empty means 2). How much free disk, as a percentage, triggers
  the startup warning (1 to 99; empty means 15). Nothing with unsaved work is ever deleted, and the disk warning only
  shows the cleanup commands. A machine can override all three in its own configuration. It lives in
  `team-profile.json` → `maintenance`.

- **Thresholds: when something is painted green or red**: the limits
  the dashboard uses to color each number; in between, yellow. It lives in `scripts/nightly/dashboard/sources.json`, in
  the operations repo. A maintainer reviews it.

![Models and limits](sitio-de-la-organizacion/capturas/configuracion-claude.png)

### Merge rules

- **Work modes**: the link to the page where they are seen and changed (`/como-trabaja/modos`, under "How it works").
  There are no fields here: only whether it can be changed, or why not. It lives in `team-repos.json` → `work_modes`, in
  the profile repo.

- **The pipeline**: whether a run offers to cut the session at «Approve the plan» and «Findings», the two steps that
  wait for a person. With the cut, the wait doesn't carry the conversation into every turn: the new session starts with
  a notice that says which run to resume. It is never offered with a reviewer, the deep review or the plan review
  in flight. Empty means `off`: the run stays in the same session. A machine overrides it with `TYCON_PIPELINE_CUT`. It
  lives in `team-profile.json` → `pipeline.cut_session`. And whether the run writes its live comment (the steps and each
  criterion) on the change request and on the story's work item, one comment edited in place. Empty means `on`; `off`
  turns it off on every machine of the organization. A session turns it off for itself with `TYCON_STATUS_COMMENT=0`.
  It lives in `team-profile.json` → `pipeline.status_comment`.

- **Where the full tests run on merge**: on the machine or on the
  server, repo by repo, one row per repo (✎ opens its details). A repo without a full tests pipeline says what happens
  with its rule. It lives in `team-repos.json`, in the profile repo. A maintainer reviews it.

- **Test coverage**: the percentage of covered new lines below which the test control gives
  notice (it warns, it does not stop). It lives in `team-repos.json`, in the profile repo. A maintainer reviews it.

- **Reviewer rounds**: how many reviewer rounds a story gets before it stops, and how many rejections of its plan in a
  row before the owner decides (1 to 6; empty, 3). At the cap, a security or data critical is decided by a person and the rest stays as visible debt. You can also add
  rules that count as security or data. A repo can adjust the cap in its `.tycon/advisors.yaml`. It lives in
  `team-repos.json` → `review`, in the profile repo. A maintainer reviews it.

- **Weekly review**: whether the review that reads the week's merged work together once a week and proposes a control for each
  cause that repeats runs at all (empty, on), its cap in dollars per run (empty, 5) and its material cap in characters
  (empty, 600,000). It never applies anything: a person decides each proposal. It lives in `team-repos.json`, in the
  profile repo. A maintainer reviews it.

- **Hand-testing each criterion**: whether, besides what the harness tests, a person
  has to mark each criterion of the tester guide before the story is closed. «No» (the default): the guide says what the
  harness tested. «Yes»: closing stops until a person marks each criterion by answering in their own session's chat,
  naming it; the harness first shows them what they are about to mark, and neither the agent nor a relayed message can
  mark it. It only counts from here, never from a machine. It lives in `team-profile.json` → `qa.manual_check`, in the
  profile repo.

- **Brakes and meters**: which brakes and meters run on every machine. **Brakes** stop a command
  before it runs: the unscoped-tests brake. The two-sessions-in-one-folder and the one-pull-request-per-repo brakes
  no longer exist: their switches are still shown and do nothing. From here a brake can only be turned on: "As it comes by default" or "On for every machine"; written by hand,
  "on" in any case or `true` is accepted. Turning a brake off is not done from the profile: it belongs to each machine,
  with its variable (for example, `TYCON_TEST_SCOPE_GUARD=0`), and an "off" written by hand in the profile is ignored, the
  reader names it and the site does not propose it. The dangerous-command brake and the brake on pull requests to main
  that do not complete on their own are not here: they are always on and can only be turned off on each machine.
  **Meters** (response length and long waits) do not stop anything: they can be turned on or off. Either way, a
  machine that set the variable keeps its own setting. Empty, each one as it comes by default. Beware of any other value
  written by hand (a number, a text that is none of these): the reader does not understand it and treats the whole
  configuration of every machine as broken, not just this switch; the site does not let you propose it. It lives in
  `team-profile.json` → `switches`, in the profile repo.

- **Adversarial pass** (the deep review): when the review that runs a story's code to hunt for defects runs. Automatic (the
  default): by risk, and always when the story touches one of the repo's brakes, security or data. Always: on every
  story. There is no option to turn it off: skipping it is signed by the owner on each story. A repo that asks for
  automatic in its `.tycon/advisors.yaml` (`deep_review: auto`) wins over «always». It lives in `team-repos.json` →
  `deep_review`, in the profile repo. A maintainer reviews it.

- **Plan review** and **What runs the review**, and the new options of **Adversarial pass** and of **Reviewer rounds**:
  the automatic reviews, of the plan and of the code. When each one runs, who approves it, with what reviewer and when
  the owner counts as away; the whole guide is `guides/automatic-reviews.en.md`. They live in `team-repos.json` →
  `plan_review`, `review_runner`, `deep_review` and `review`, in the profile repo; a bad value falls back to the
  built-in only in its key. A maintainer reviews it. On a change with a work mode, the mode says whether it has each
  review, and replaces O18; O4 on `person` overrides the mode, and on `review` the mode decides; O15 applies only if neither the repo nor the mode sets the rounds. The options:

| Option | What it does | Key | Values | Built-in | When to change it |
|---|---|---|---|---|---|
| O1 | Plan review on delicate stories | `plan_review.delicate` | `always` · `ask` | `always` | `ask` if you prefer to decide each time, even on delicate ones |
| O2 | Plan review on routine stories | `plan_review.routine` | `always` · `ask` · `never` | `ask` | `always` to never ask; `never` if your team does not want it |
| O3 | Routine plan review with the owner away | `plan_review.routine_owner_away` | `review` · `wait` · `skip` | `review` | `wait` if you prefer it to wait; `skip` to go on without review |
| O4 | Who approves a routine plan reviewed with no bugs: the review (with or without a coordinator) or a person | `plan_review.routine_approval` | `review` · `person` | `review` | `person` if you want to sign every plan yourself (the old name, `plan_review.coordinator_approves: false`, means the same) |
| O5 | A rejected plan reaches the owner right away | `plan_review.rejected_reaches_owner` | `true` · `false` | `false` | `true` if you want to see every rejection, not only at the cap |
| O6 | Code review on delicate stories | `deep_review.delicate` | `always` · `ask` | `always` | `ask` if you prefer to decide each time |
| O7 | Up to how many code files a change is small | `deep_review.small_max_files` | integer from 1 to 50 | `6` | higher if your stories touch many small files |
| O8 | Code review, routine and small, with the owner around | `deep_review.small_routine_day` | `ask` · `run` · `skip` | `ask` | `run` to always run it; `skip` for the old behavior |
| O9 | Code review, routine and small, with the owner away | `deep_review.small_routine_owner_away` | `run` · `skip` · `wait` | `run` | `wait` if you prefer it to wait for the owner |
| O10 | Code review, routine and large | `deep_review.large_routine` | `run` · `ask` | `run` | `ask` if you prefer to decide each time |
| O11 | The reviewer | `review_runner.order[0]` | `claude` · `codex` · `cursor` · `claude-ollama` · `custom` | `claude` | if your team works with another tool |
| O12 | The reviewers' fallback order | `review_runner.order` | list of those values, no repeats | `["claude"]` | to have a fallback when one hits its usage limit |
| O13 | Minutes without an answer to count the owner as away | `plan_review.owner_away_minutes` | integer from 5 to 240 | `20` | more if the owner usually answers late |
| O14 | Your own reviewer's command (only with `custom`) | `review_runner.custom_command` | text | — | with a reviewer that is not a built-in one |
| O15 | The rounds cap, the same for plan and code | `review.max_rounds` | integer from 1 to 6 | `3` | lower to stop sooner; higher if your stories are long |
| O16 | How many verifiers | `review_runner.verifiers` | `per_lens` · `per_finding` | `per_lens` | `per_finding` to measure one per finding |
| O17 | From what severity a confirmed finding blocks | `review.blocking_severity` | `bug` · `robustness` · `all` | `bug` | `robustness` or `all` to also block on the rest |
| O18 | Which lenses the plan review runs | `plan_review.lenses` | list of `suposicion-falsa` · `ac-sin-cubrir` · `prueba-que-falta` · `riesgo-sin-defensa` · `demasiado-complicado` | `["suposicion-falsa","demasiado-complicado"]` | add lenses for a wider review, at the cost of more agents |

### Credentials

- **Integrations**: which services each machine uses (the time clock, the memory, the mailbox, the
  night, the CodeGraph code index); a machine can turn one off for itself. With CodeGraph on, the installer sets it up
  for each dev and the harness warns when a machine lacks it. It lives in `team-profile.json`, in the profile repo. A
  maintainer reviews it. The **«Avisos»** (notices) row chooses where the harness notifies (a run waiting for a person,
  the morning summary, the watcher): one or more of Telegram, Slack, Teams and email, or none; not declared, Telegram,
  as until now. With email, the server and its port. It never asks for a credential: each dev's session notices use
  their own (`harness.js config set notify.<key>`, on their machine; Telegram, the machine's bot) and the night ones,
  the server's secret variables (`pipelines/operations/README.md`). Saving the channels also raises the profile's
  `requires.harness` to the first version that reads them, with the rule in "When new data needs a newer harness",
  above.
  The **platform** rows choose where each thing goes (`integrations.platform`): the team's, the work items' and the
  queue's. Each one offers only the platforms that can serve it, by the operations their connector declares: the
  team's opens change requests, the work items' creates them and the queue's reads it. A platform that only holds the
  cards is offered **only for the work items**, while the code stays on another one; choosing it there writes
  `integrations.platform.workItems` with its name, and its token belongs to each person, on their machine. Which
  connectors there are and what each one does: `guides/integrations/platform-connectors.en.md`.

- **Azure DevOps**: the team's Azure DevOps organization. It reaches each machine. It lives in `team-profile.json`, in
  the profile repo. Whoever maintains the harness reviews it.

- **How the production guard updates** (`guard.update`): how the guard that
  protects the production databases gets up to date on the authorized machines. The two options, each with its cost:
  - "With the person's password" (the default, the safest): each update is done by that machine's person, typing their
    password. Until someone does it, the machine keeps the old guard.
  - "On its own, from the published version": the machine updates itself, with no password, using the published
    version, checked against the team's repository. The cost: a looser published guard arrives without anyone approving
    it on that machine, and any program running as the person's user can ask for the update (it cannot choose what gets
    installed). Each update is recorded and the startup notice shows it.
  Choosing "on its own" changes no machine: each person installs the permission once, with their password
  (`install-guard.sh --allow-auto-update`), and the startup notice gives them the command. If the organization goes
  back to "with the password", the notice on each machine with the permission says how to remove it
  (`--remove-auto-update`). It counts only from here, never from a machine. It lives in `team-profile.json` →
  `guard.update`, in the profile repo.

- **The run storage**: the key the machines upload their runs to the run storage (the machines' mailbox) with. **It is the only key the site
  asks for**; every other credential stays out of Configuration. With **Load a new key** you choose where the run storage is
  and paste the key: in Cloud Storage, the bucket and the HMAC key's id and secret; in Azure, the account, the container
  and the create-only SAS. Each one carries its rotation date. **Review** checks the shape and shows the file with the
  secret covered. **Test the key and propose it** tests it against the cloud with the same test the upload runs: listing,
  reading and deleting must come back «no permission». If the key can read, list or delete, the site rejects it and says
  why. If the cloud does not answer, it says «the key could not be tested» and proposes nothing. Only a key that can
  only create opens the pull request to the team profile, in `scripts/metrics/corridas-buzon.json`, with the date of the
  change. The secret goes in that file and nowhere else: the screen, the responses, the pull request's body and the
  site's logs show it covered, and it is never shown again. Creating the key in the cloud is still done outside the site
  (`guides/integrations/gcs-mailbox.en.md`). The test does not see whether the key can create (the first upload from a
  machine confirms it), nor, in Azure, whether the stored policy lets it overwrite a file that is already there
  (`node scripts/metrics/upload-runs.js --check-create-only` checks it from a machine). Whoever maintains the harness
  reviews it.

By default, both new options are at the safest setting: delegated signing off and the guard with the password.

### Notices and night runs

- **Where the morning summary is sent**: the notice channel, chosen from a
  list (Telegram, Slack, Teams, email or none); with email, the sender and the recipients. The chat, the channel address
  or the email password do not go here: they are secrets of the nightly processes. It lives in `operations.json`, in the
  operations repo. A maintainer reviews it.

- **Waiting notice**: how many minutes a run waits for a person before giving notice. The minutes
  reach every machine. The notice starts turned off: it runs only on a machine that set `TYCON_WAIT_NOTICE=1`, and the
  site neither turns it on nor off. With a coordinator designated and alive, at the first
  deadline the wait reaches her, on her next turn, and the owner only at the second one: the minutes since the wait
  started (30 by default), if it is still unresolved. When the session waits for another session (a turn it asked the
  coordinator for), the owner hears about it at a deadline of its own (120 minutes by default). With no coordinator,
  the owner gets the notice at the first deadline. It lives in `team-repos.json` → `wait_notice`, in the profile repo. A maintainer reviews it.

- **Context notice**: from how many tokens a session asks the agent to recommend clearing the conversation
  (`/clear`) or opening a new session, once the current step ends; it warns again every 100 thousand more. It warns, it
  does not stop. From 100,000 to 900,000; empty, 300,000. A machine can set its own number with
  `TYCON_CONTEXT_NOTICE_TOKENS` (the variable wins). It lives in `team-repos.json` → `context_notice`, in the profile
  repo. A maintainer reviews it.

- **Cards the site shows**: one checkbox per card of the night dashboard that the site
  shows in Harness, Projects and Runs. Untick the ones you do not use: they stop being built and shown, and Harness
  says how many are hidden. It lives in `operations.json`, in the operations repo (`site.hidden_cards`). A maintainer
  reviews it.

- **Run conversations**: whether the site also downloads what was said in each run;
  with that, the Runs detail shows the files it touched. It lives in `operations.json`, in the operations repo. A
  maintainer reviews it.

![Notices and night runs](sitio-de-la-organizacion/capturas/configuracion-avisos.png)

### The site and installation

- **The organization**: the name and logo shown in the top bar and the footer. It lives in
  `operations.json`, in the operations repo. A maintainer reviews it, unless the organization turned on "A
  maintainer's changes": then the site approves it itself.

- **The site's address on each machine**: the page that the `/org-site` command opens on each team member's machine
  (`site.url`). It must start with `https`. It only counts from the team profile: a machine cannot change it. Without
  an address, the command explains how to set it. It lives in `team-profile.json`, in the profile repo. It is the only
  site address: the machines read it, and so do the night processes (the morning summary, the findings cycle). If it is
  only in `operations.json` (where it used to live), the section says so and shows the value to move it to the profile;
  meanwhile the night keeps reading the one in `operations.json`, which stays as a fallback.

- **"How the site is updated"**: whether the site brings itself up to date with the new
  harness version or only notifies (`site.update` in `operations.json`). Undeclared, notice only. Automatic needs the
  update nightly and its permission: the recipe, in "How it keeps itself up to date".

- **How the machines update**: which version each machine takes and how it is
  applied. "Automatic, notice only": each machine updates itself on startup and tells the dev, who cannot skip it. "Asks
  each dev" (the default): the machine says a new version is out and each dev decides when to install it, with
  `npx @tyconsa/harness@latest`. It lives in `team-profile.json`, in the profile repo. A maintainer reviews it.

- **Installation profile**: how much the harness installs on each machine (minimal or full),
  with the list of what each one brings. It lives in `team-profile.json`, in the profile repo. A maintainer reviews it.

- **The organization's packs**: which harness packs (the reviewers and guides of a
  product or a client) are turned on on every machine. It lives in `team-profile.json`, in the profile repo. A
  maintainer reviews it.

Below is **Which harness version each machine has**, the one each machine
reported in its latest daily upload, with or without runs. It is view only: how they update is set by the option above (by default, on startup each machine asks its dev).

![The site and installation](sitio-de-la-organizacion/capturas/configuracion-instalacion.png)

### The permission for "Update now"

With automatic mode on, the new-version notice on Home brings an **"Update now"** button, only for the site's
maintainers. It starts the same nightly that updates the site (`site-update.yml` in the operations repo) instead of
waiting for the night, and Home says how it goes: running (the page reloads itself), finished fine, failed (the site
keeps the version it was running) or did not start, with the reason and the link to the run. What was started shows
for a day. While a run is going, the button does not show: one run at a time.

It is turned on with a variable, not a secret: `SITE_UPDATE_PIPELINE=<number>`, the number of that nightly's pipeline in
the operations repo's project. The site calls with its **managed identity**: no stored key or token. Today Azure DevOps
serves it; with the operations repo on another platform, the button does not show. Azure DevOps accepts a managed
identity only in an organization connected to Microsoft Entra: in one that is not, there is no button yet.

**The minimum permission.** The identity can only start that pipeline and read its runs. Nothing of the application
(neither its configuration nor its image), nor its secrets, nor any other pipeline, nor the repo's code:

1. **The identity in the Azure DevOps organization**, with a *Stakeholder* license (free) and **in no group** of the
   project: neither *Readers* nor *Contributors*, which open the code and every pipeline.
2. **View the project** of the operations repo (*View project-level information*), and nothing else of the project.
3. **On that pipeline alone**, in *Pipelines → the site nightly → Manage security*: *View builds* and *Queue builds* set
   to "Allow". No other (no *Edit build pipeline*, no *Delete*, no *Manage permissions*).

What the nightly runs, it runs with the project's build identity, as every night: starting it earlier adds no
permission. Not a permission but worth knowing: the identity picks no branch, variables or parameters; the site asks
for the run as it is.

**How to remove it.** Without `SITE_UPDATE_PIPELINE` the button goes away. To remove the permission, delete the identity
in that pipeline's *Manage security*, and remove it from the organization in *Organization settings → Users* if it does
nothing else there.

**If it says "did not start".** "no permission": step 3 is missing, or the identity is not in the organization. "does
not exist": the `SITE_UPDATE_PIPELINE` number is not that pipeline, or step 2 is missing. "no managed identity": the
site runs where there is none (outside Azure).

## What each role sees

The site decides who you are by your email, and only with the "Who gets into the site" list:

| Role | Home | Runs | Maintenance | Projects | Harness | How it works | Configuration |
|---|---|---|---|---|---|---|---|
| **Maintainer** | "What to decide today", for the whole organization | all runs | yes, and decides each one | all products | yes | yes, and proposes changes to its reviewers | yes, and proposes changes |
| **Confirmed person** (a dev in the list) | "Your things" | those of their confirmed machines | no | the products they work on | no | no | no |
| **Person with an unconfirmed machine** (a dev in the list) | "Your things" | those of their confirmed machines; the new machine's, not yet | no | the products they work on | no | no | no |
| **No role** (not in the list) | only the page "Your account is not in the list" | no | no | no | no | no | no |

**Learnings** and **Hours and tokens** are seen only by maintainers, like Maintenance: a confirmed person does not see
them in the menu. **Offices** is in both menus; which offices each one sees is in "The «Offices» tab".

**How you move from one role to another.** A maintainer decides it, in Configuration, and it goes in when someone
approves the request:

- To get in as a **dev**, your email has to be in "Who gets into the site" with the role "Developer". To see your runs, a
  machine of yours also has to be confirmed in your name ("People and machines"): it shows up by itself in "To confirm"
  when it uploads its first run.
- To **maintain**, your email has to be in "Who gets into the site" with the role "Maintains the site". Whoever installs
  puts the first person, while the list has nobody who maintains.
- To stop seeing, the email is removed from the list.

**The help, inside.** This guide is also inside the site, in the "Help" tab, and each role sees its part: a dev
sees how the site is used and its common problems; whoever maintains also sees the configuration section by section and
how it is installed. It comes from this same guide, in the site's language.

## Common problems

### I cannot sign in

**What you see:** "Could not sign in", with the reason; or the Microsoft, Google or GitHub page
does not let you through.

**Why it happens:** the site asks for an email your provider vouches for. Common cases: your account has no email in its
directory; your organization did not verify your email's domain; or you signed in with a personal Microsoft account
through the main button (personal accounts signing in directly are not accepted yet). It also happens if the browser
signs in by itself with another account.

**What to do:** if you are a guest of the organization's directory, sign in through the guests' button. If not, sign in
with your organization's account: sign out of the other one or open a private window. If the message is about the email,
ask whoever runs your directory to add or verify your email. To be in the site's list, ask a maintainer.

### I sign in and see nothing

**What you see:** the page "Your account is not in the list", with the account you signed in with.

**Why it happens:** you got past the sign-in, but that account is not in the "Who gets into the site" list. Maybe you
are using another email than the one in the list.

**What to do:** if you have another account, use "sign in with that one". If not, ask a maintainer to add you, with the
email you sign in with. It goes in when someone approves the request and the site refreshes (at most 15 minutes).

### I do not see my runs

**What you see:** you get in, but some of your runs are missing in Runs.

**Why it happens:** the machine they came from is not confirmed in your name yet. Or the email you sign in with is not
that machine's git email: for example, the Microsoft account has a user name different from the email.

**What to do:** ask a maintainer to confirm the machine. If the email does not match, a maintainer can record the other
one as yours in the organization's configuration.

### The site is stopped

**What you see:** the "Site stopped" page, which says since when.

**Why it happens:** the organization's configuration (`operations.json`, in the operations repo) has not validated for
more than 24 hours. During those 24 hours the site keeps the last good configuration and maintainers see a notice; past
that, it stops for everyone.

**What to do:** a maintainer fixes the file with a request in the operations repo. The site unblocks itself on the next
refresh.

![The site stopped](sitio-de-la-organizacion/capturas/sitio-frenado.png)

### Loading the runs

**What you see:** "loading the sources" or "loading the runs", and
the page reloads by itself.

**Why it happens:** the site has just started and is still reading the operations repo or downloading the runs mailbox.
The first mailbox download can take a few minutes.

**What to do:** wait. If it stays the same for more than ten minutes, tell a maintainer.

![Runs while the site downloads the mailbox](sitio-de-la-organizacion/capturas/cargando-corridas.png)

### Could not update

**What you see:** a red band at the top, "could not update since" a time, with the
reason.

**Why it happens:** the last refresh could not read a source (the operations repo or the mailbox). The site keeps showing
the last thing it read well.

**What to do:** nothing, if it goes away on the next refresh. If it stays, a maintainer looks at the reason: it is
almost always an expired credential or a permission that changed.

![The "could not update" band](sitio-de-la-organizacion/capturas/no-se-pudo-actualizar.png)

### "Propose" is off

**What you see:** in a Configuration section, "Propose the change" is not there, or it is gray, and next to it it says
why.

**Why it happens:** the site only proposes if the repo's main branch has a review policy (the one in "The branch policy
of the operations repo"); without any, the site could change the repo without leaving a request. Also when the policy
lets whoever creates the request approve it ("Allow requestors to approve their own changes", on Azure DevOps) and "A
maintainer's changes" is off: the site creates the request, and it would approve itself without the organization having
asked for it. On GitHub, with the push rule by path, the site does not propose `operations.json`. And when the site has
no permission to write to that repo, or when there is already an open request on the same file (the section shows its
link).

**What to do:** review, press **Download**, and hand the file to whoever has access to the repo. A maintainer can set
the organization's policy (with "The changes of a site maintainer" on) or grant the write permission. With an open request, wait
until it is merged or closed.

!["Propose" off, with its reason: the repo has no policy requiring review](sitio-de-la-organizacion/capturas/proponer-apagado.png)

### Configuration says the site rejected the request

**What you see:** when reviewing or proposing, a red box with the reason: "the session expired or was closed: reload
the page", "your account … is not among those who maintain the
site", "the site is loading…", or "the request was rejected by what stands in front of the site, not the site".

**Why it happens:** the session expired; or you signed in with another account (the message says which one); or the
site was restarting; or the cloud's sign-in, in front of the site, stopped the request.

**What to do:** reload the page. If it says your account does not maintain the site, sign out and sign in with the
organization's account. If it says it was rejected by what stands in front of the site and it persists after reloading,
tell a maintainer (the installation guide, in the Azure recipe, says how to fix it).

### The first page is slow to open

**What you see:** after a while without use, the first page is slow to open, sometimes more than half a minute.

**Why it happens:** in an installation that sleeps when nobody uses it (Azure Container Apps, Render), the first visit
wakes it up.

**What to do:** wait; the next pages open quickly.

## The demo site

It is the same site, with example data from a made-up organization (**Acme**), open to anyone with a link and with **no
account**, to show what it does without giving access to anything real. It runs as a separate instance: it is not the
organization's site and does not replace it, and nothing you see in it exists.

**What you see.** The tabs with the example data: Home, Offices, Runs (with their detail and their texts), Maintenance,
Projects, Harness, How it works, Hours and tokens, Configuration and Help. **Learnings** is not there: only an
organization's site has it. At the top of every page a fixed strip says **Example data**, and so does the title of the
browser tab. The **View as** selector lets you look at the site as its maintainer (everything, with Configuration) or as a
team member ("Yours", without Configuration). The buttons that change something (**Propose** in Configuration and in How it
works, **Invite** and **Revoke**) check as usual and show what would happen, and say that the demo site writes nothing.

**What it does not do.**

- **It writes nothing.** Not to a repo and not to disk, except in its own temporary folder, which is deleted when it shuts
  down. The language you pick lives only in the browser cookie.
- **It does not reach out.** It opens no outside connections and launches no `git` or any other process: what the real site
  asks the platform (pipelines, stages, request types, the review policy) is answered from inside, with example data. If
  something tried, it is logged and fails.
- **It has no accounts and no credentials.** It starts only with `SITE_DEMO=1` (with any other value it does not start, and
  the real site says `demo: false` in its startup line and in `/livez`). It accepts only `SITE_DEMO`, `PORT` and
  `SITE_PUBLIC_URL`: with any other site variable, or a platform identity, it does not start and says which.
- **The bare minimum of a public site.** It asks search engines not to index it (`noindex`) and limits each address to 60
  requests per minute (the last one in `X-Forwarded-For`, the one the platform's entry point adds).

**Try it on your machine.** From the harness clone: `SITE_DEMO=1 PORT=8080 node scripts/site/server.js` and open
`http://localhost:8080`. Under another machine name, add `SITE_PUBLIC_URL=http://<name>:8080`: the buttons compare the
origin of the request with that address.

**Install it on Azure Container Apps.** It is a separate instance; give it its own resource group. With the installer of the
Azure recipe, in two phases and with a configuration file without secrets (`subscription`, `resourceGroup`, `location`,
`environment`, `app`, `logAnalyticsWorkspace`, `logAnalyticsQuotaGb` and `image`, the published image by its digest
`@sha256:…`, from a version that carries the demo mode):

1. `node scripts/site/deploy/azure-container-apps.js --config demo.json --phase ambiente --dry-run` and then `--apply`:
   creates the environment. Ignore the two Entra ID redirect URIs it prints: the demo has no sign-in.
2. `node scripts/site/deploy/azure-container-apps.js --config demo.json --phase demo --dry-run` and then `--apply`:
   creates the app and prints the link.

The app comes up with **no lock** from the platform, **no disk**, **no identity** and no secrets; open from the start
(HTTPS only) and scaling to zero: it switches itself off when unused (zero replicas), and the first visit after a while takes
a few seconds to wake it. The configuration file does not accept a mailbox, a repo, a tenant or a disk: if it has them, it
does not run and says which. Running the `demo` phase again on an instance that already exists updates it (it does not create
another); if a step fails, it stops, says which one and what was created, and running it again finishes the job. It never
touches an app that is not a demo instance.

**Up to date.** The site updater also keeps it up to date with `stable`: `update-site.js` with `--demo` and the demo's
app and group. Since the demo is open, it does not run the check without a session on it: it asks for `/livez` with
`demo: true` and for the home page with the "Example data" strip. If that fails, it goes back to the previous digest, as
with the real site. The nightly runs it in its own step, with the same credential; that credential needs its role on the
demo's app too.

**Deleting it.** Everything of the demo is in its resource group: `az group delete --name <group> --subscription
<subscription>` deletes it all (it asks for confirmation). Do it only if that group is the demo's own. Without deleting it,
it is already off: with zero replicas no container runs.

## What you need first

- **The site image.** It is published automatically in the package registry of the harness public repo every time
  something it carries changes. You can also build it yourself (below).
- **A way to sign in to the organization:** Entra ID, Google Workspace, GitHub, or any OIDC provider (Okta, Keycloak).
  An application for the site is registered in that provider.
- **The organization's operations repo**, and an identity that can read it (that repo only). If you do not have it
  yet: how to create it and which files it holds, in the harness's `pipelines/operations/README.md` §2 (the examples, in
  `pipelines/operations/examples/`). The site only needs `operations.json`; the minimum, in the Docker trial.
- **Optional: the runs mailbox**, if the organization collects the runs of its machines. It can be an Azure Blob Storage
  container or a Google Cloud Storage bucket; it is chosen in `site.mailbox.provider` (Azure when not declared). How to
  set up the Google Cloud Storage one: `guides/integrations/gcs-mailbox.md`.
- **A place to run a container** with HTTPS in front: a cloud, a free service or your own machine.

## Try it on your machine with Docker

About ten minutes, most of it building the image. You need Docker running, a clone of the harness public repo and
Node 22 or newer (for the check in step 3).

Here the site address is `http://127.0.0.1`: the site requires `https://` for any other address, but accepts `http` on
your own machine, for trying it out. The same goes for the operations repo address.

1. **Build the image** (from the root of the clone; run for real: about 2 minutes the first time):

   ```bash
   docker buildx build -f scripts/site/Dockerfile -t sitio:local .
   ```

   **Or pull the image that is already published**, with nothing to build: `ghcr.io/<organization>/<repo>` (the organization and name of the harness public repo, in lowercase; the exact address is on the repo page, under "Packages"), with the
   `stable` tag (the latest one that passed the scan and the signature) or with a version, `v<number>`, the same one the
   site shows (for example `v2026.10.18.21`). There is never a `latest` tag.

   ```bash
   docker pull ghcr.io/<organization>/<repo>:stable
   ```

   The steps that follow work with either one: with the published image, replace `sitio:local` with
   `ghcr.io/<organization>/<repo>:stable` (or the version you chose) in the `docker run`.

2. **Start it**, with the port only on your machine and a volume for its disk:

   ```bash
   docker run --rm -p 127.0.0.1:8080:8080 -v sitio-datos:/data -e SITE_DATA_DIR=/data \
     -e SITE_PUBLIC_URL=http://127.0.0.1:8080 -e SITE_SESSION_KEY="$(openssl rand -hex 32)" \
     -e SITE_AUTH_PROVIDER=github -e SITE_AUTH_GITHUB_ORG=<your GitHub organization> \
     -e SITE_OIDC_CLIENT_ID=<the Client ID> -e SITE_OIDC_CLIENT_SECRET=<the secret> \
     -e SITE_OPERATIONS_REPO=<the https address of the operations repo> -e SITE_OPERATIONS_TOKEN=<a read token> \
     -e SITE_FIRST_MAINTAINER=<your email> sitio:local
   ```

   At startup the log says each variable is "presente" or "ausente", never its value. If a required one is missing, it
   does not start and says which one.

3. **Check that it is alive** (in another terminal):

   ```bash
   curl -s http://127.0.0.1:8080/livez
   node scripts/site/check-deploy.js --url http://127.0.0.1:8080
   ```

   `/livez` answers `{"ok":true}`. The check without a session makes sure that, without signing in, nothing is visible.
   With made-up values (a repo that does not exist) we measured it: the site starts, `/livez` gives 200, `/` redirects to
   the GitHub sign-in, `/api/inicio` gives 401, and the site is **stopped** because it cannot read the repo (`/healthz`
   gives 503 and the check says "el sitio está frenado" (the site is stopped)). With the real repo and its token, the site loads.

   **The minimum operations repo.** For the site to start without being stopped, `operations.json`, at the root of
   `main`, needs at least this (with your email instead of the example one). Measured: with this file, `/healthz` gives
   200 and the check without a session passes.

   ```json
   {
     "version": 1,
     "owners": { "default": "you@acme.example" },
     "reviewers": { "dependencies": ["you@acme.example"] },
     "site": { "access": [{ "role": "maintainer", "emails": ["you@acme.example"] }] }
   }
   ```

   `owners` and `reviewers` belong to the night processes, but the file does not validate without them (the container
   log says what is missing: "owners: falta" (owners: missing)). If the site is stopped, the exact reason is in that log, not in
   `/healthz`. With a repo like this, the log also says "el repo de operaciones no trae repos.json" (the operations repo has no repos.json) and "sin_foto"
   (no snapshot):
   that is normal until the night has run.

4. **Sign in.** Open http://127.0.0.1:8080 and sign in with your account. For that you first register the application
   on GitHub (*Settings → Developer settings → OAuth Apps → New OAuth App*, with the address `http://127.0.0.1:8080` and
   the callback `http://127.0.0.1:8080/auth/callback`). Signing in with a real account has not been tested for real yet.

To stop it: `Ctrl+C` in the terminal. The `sitio-datos` volume stays; remove it with `docker volume rm sitio-datos`.

## Common to every installation

This part applies wherever you install it.

### HTTPS in front

The site requires its public address (`SITE_PUBLIC_URL`) to be `https://` and uses a cookie that only travels over HTTPS.
Whoever installs it provides the TLS: the platform, a proxy or a tunnel. The container listens on port 8080.

### The disk

A persistent volume mounted as a folder at `SITE_DATA_DIR`. It holds the mirror of the mailbox (the runs' dumps and,
with `site.mailbox.threads: true`, a small summary of each conversation) and the last good configuration. Conversations
are not kept: each one is downloaded once, summarized and deleted, and a pass downloads at most 300 MB of conversations
at a time. The repos' clones and the change texts go to the container's disk, never to the volume (a network disk
mounted over SMB does not allow the `chmod` git does when cloning). Measured with a 6.9 GB mailbox: without
the conversations it takes 163 MB, plus the summaries (a few kilobytes per run) and, while a pass lasts, up to 300 MB of
conversations waiting to be summarized. **2 GB is enough**, with room to grow. **Without a volume the site still works**: it uses a temporary folder and says so. But what comes from the conversations in the Runs tab stays "not
measured", every restart downloads everything again, and a restart resets the 24-hour window a broken configuration has
before the site stops (and lifts the stop until it expires again).

### The memory

1 GB. Building the runs view with its conversations measures about 700 MB at peak.

### The organization's sign-in

The site does its own sign-in (`SITE_AUTH_PROVIDER`): generic `oidc` (Okta, Keycloak or another with discovery),
`microsoft`, `google` or `github`. It is chosen at installation, and Configuration shows it. In the provider you register
an application with the callback `<site address>/auth/callback` and a secret of 6 months at most. With any provider, who
gets in and what they see is decided by the site's list ("Who gets into the site"): getting past the sign-in is not
enough.

- **`google` and `github`** are limited to the organization: the domain (`SITE_AUTH_ALLOWED_DOMAINS`) or the GitHub
  organization (`SITE_AUTH_GITHUB_ORG`).
- **`microsoft`, one tenant** (`SITE_AUTH_MICROSOFT_ACCOUNTS=organization`, the default): the accounts of the
  organization's directory and its guests get in. `SITE_OIDC_ISSUER` is the tenant's. **This is the choice
  when everyone who signs in is a member or guest of the directory:** a single door, your own tenant's issuer with
  `SITE_AUTH_MICROSOFT_ACCOUNTS=organization`.
- **`microsoft`, any account** (`SITE_AUTH_MICROSOFT_ACCOUNTS=any`): work or school accounts from any organization get
  in, without inviting them to the directory. `SITE_OIDC_ISSUER` is `https://login.microsoftonline.com/organizations/v2.0` and
  `SITE_AUTH_MICROSOFT_TENANT` is the organization's tenant: its guests get in through it, with their own button. You get
  in only with an email verified by your organization. Microsoft personal accounts signing in directly are not accepted
  yet: it could not be checked that their email is reliable (a guest with a personal account uses the guests' button). Use this form only to accept any work account from other
  organizations, with the `organizations` issuer; never `common`. The measured case: an email that exists both as a
  work account and as a personal account lands on the personal account with `common`, and on the work account of another
  tenant with `organizations`. With neither does it reach the account in your own directory.
- **The risk, plainly:** with "any account", the first door is open to any Microsoft account, and all the control is in
  the site's list. Whoever is not in the list sees a page with no data; no request answers them with data. That is why
  the list is guarded like a password: each change is a request with who proposed it and who approved it.
- The site gets no permission on anybody's directory: it does not assign, invite or read users.
- **Signing out.** The **Sign out** button ends the session and leads to a "You signed out" page, with "Sign in again"
  and "Sign in with another account". **Sign out** does not go through the platform's lock or through Microsoft: the way
  back stays on the site, and the Microsoft session stays open (closing it would also sign you out of the portal and of
  your organization's repos). That is why, when you sign out, the site leaves a "signed out" mark in your browser (no data
  about you, it lasts 30 days): while it is there, the site does not sign you back in without a click from you. Reloading,
  going back or opening any page shows "You signed out", and both buttons ask you to choose the account at Microsoft.
  The mark is removed when you sign in.
  "Sign out" ends the session for a copy of the cookie too: the session is recorded as closed on the site's disk until it
  expires, and a copy somebody kept stops working. If the disk fails, or the site has no disk (`SITE_DATA_DIR`),
  "You signed out" warns that the session could not be invalidated on the server instead of saying you signed out: after a
  restart, a copy of the cookie would work again. With several replicas, the disk has to be shared: otherwise one replica
  does not know what another closed.
  If the folder of closed sessions cannot be read, the site lets people in anyway (locking everyone out would be worse)
  and maintainers see "closed sessions cannot be verified" above the tabs.

### The probes

If your platform has probes, **both go against `/livez`**, with a response timeout of about 5 seconds.

- **Liveness, never against `/healthz`.** `/healthz` gives 503 when the site is stopped by a broken configuration. A
  liveness probe against it would restart the container in a loop, and restarting does not fix the configuration.
- **Readiness, not against `/readyz` either.** The platform sends no traffic until that probe passes, and `/readyz`
  waits for every source, the whole mailbox included. The site already serves each tab as soon as it can build it: one
  that is still waiting says «loading» and reloads itself, and a stopped one explains why. `/readyz` gives 200 as soon as it read every
  source once, **also with the site stopped**: on purpose, so the site stays visible and explains why it is stopped. The
  stop shows in `/healthz`. `/readyz` is for whoever wants
  to know whether everything finished loading.

### The secrets, with the least privilege

Each installation says where each one is stored and how its value gets in. **No value goes in a file of the repo, in
`operations.json`, in an installation's configuration file, on the command line or in a printed plan.**

| Secret | What for | Minimum scope |
|---|---|---|
| `SITE_SESSION_KEY` | signing the session | 32 random bytes, only for the site |
| `SITE_OIDC_CLIENT_SECRET` | the sign-in | a registration only for the site, with no API permissions beyond `openid email profile` (with `github`, which is not OIDC, the site asks for `read:user user:email read:org`: read the account, its emails and whether it belongs to the organization); expires in 6 months at most |
| `SITE_OPERATIONS_TOKEN` (or the platform identity, `SITE_OPERATIONS_IDENTITY=managed`, no secret) | reading the operations repo | an identity of its own with read access to that repo only; if it is a token, for one organization, code read only, 90 days; on GitHub, fine-grained, one repo, `contents: read` |
| `SITE_MAILBOX_SAS` (or `SITE_MAILBOX_IDENTITY=managed`) | reading the runs in the mailbox | a read-and-list SAS (`rl`) tied to a stored access policy of the container, 6 months at most; or the platform identity with a read role on the container. With Google Cloud Storage, only `SITE_MAILBOX_IDENTITY=managed`: the site's service account with `roles/storage.objectViewer` on the bucket, no secret |
| the notice channel | sending the morning notice | it does not reach the site: the night process uses it. Telegram: the token is for the whole bot, use a dedicated one. Slack or Teams: the webhook address IS the credential |
| `SITE_OPERATIONS_WRITE_TOKEN` | proposing configuration changes from the site | on GitHub, fine-grained on the operations repo with `contents: write` and `pull_requests: write`; on Azure DevOps, a dedicated account with *Contribute*, *Create branch* and *Contribute to pull requests* on that repo only, *Force push* denied and no permission to bypass policies |
| `SITE_PROFILE_REPO` and `SITE_PROFILE_TOKEN` | reading the team profile (where each repo lives, the packs) | part of the normal installation: without them the Configuration tab says "falta el repo del perfil" (the profile repo is missing). The address of the profile repo and a read-only code token on that repo (it can be the same permission as the operations repo's, if both live in the same organization) |
| `SITE_PIPELINES_TOKEN` | read the pipelines, to choose them by name in the Configuration tab («Tests at merge» and «Deployments») and to see the name of each stage | part of the normal installation on Azure DevOps: only *Build: Read*, for the organization, 90 days; it can be the same token as the operations repo's with *Build: Read* added. Without it, the tab asks for the pipeline number by hand and says what is missing, and the saved stages show their identifier |
| `SITE_PROFILE_WRITE_TOKEN` | propose changes to the team profile | off by default: empty or commented out, never with a value; one dedicated identity and one repo per credential |
| `SITE_PRODUCTS_WRITE_TOKEN` | read and propose the `.tycon/advisors.yaml` of the product repos ("The configuration of each repo") | optional. On Azure DevOps, *Code: Read & write* and nothing else, only on the projects of the product repos; on GitHub, fine-grained on those repos with `contents: write` and `pull_requests: write`. Without it, the section reads with the operations credential (if it reaches those repos) and does not propose |

`SITE_FIRST_MAINTAINER` is not a secret: it is the email of whoever signs in first as maintainer, while the site's list
(`site.access` in `operations.json`) has nobody who maintains. Remove it afterwards.

### Where it reads operations from

The site reads its configuration and what the night leaves from the operations repo. There are three ways, depending on
where the site lives and where the repo lives. Pick only one: with `SITE_OPERATIONS_SOURCE=copy`,
`SITE_OPERATIONS_TOKEN` and `SITE_OPERATIONS_IDENTITY` are left over and the site does not start if they are set. `SITE_OPERATIONS_REPO`, though, is still
required with the copy: it is the address of the repo where «Propose» opens its pull requests, and without it the site
does not start.

1. **Copy with the platform identity, in Azure** (`SITE_OPERATIONS_SOURCE=copy`,
   `SITE_OPERATIONS_COPY=<account>/<container>`). A job in the operations repo (`site-copy.yml`, in
   `pipelines/operations/` for Azure DevOps and in `pipelines/operations/github/` for GitHub) copies what the site reads
   to a container, on every change to `main` and once a day. The site reads it with its identity and a reader role on
   that container. The Azure setup creates the account with the key turned off: only identities with their role get in.
   What it costs: one more pipeline and its identity, with the write role on the container. No secret that expires, and
   no Azure DevOps license for the site. A change takes as long as the job plus one refresh to show.
2. **Copy with a SAS, outside Azure** (another cloud or your own machine): the same copy, and the site reads it with
   `SITE_OPERATIONS_COPY_SAS`, a read-only container SAS (`sp=r` or `rl`), tied to a stored access policy on the
   container so it can be revoked (the commands, in the recipe for your own machine).
   What it costs: the SAS is signed with the account key, so that account needs the account key turned on, and that key
   opens the whole account (read, write and delete everything). That is why the copy goes in its own account, never the
   mailbox's; and the SAS expires (6 months at most) and is renewed by hand.
3. **Reading the repo directly** (`SITE_OPERATIONS_SOURCE` empty or `repo`, as always): the site clones the repo with
   `SITE_OPERATIONS_TOKEN`. In GitHub, an app installed on that one repo with `contents: read`, or a fine-grained token
   for one repo; in Azure DevOps, the site's identity added to the organization (`SITE_OPERATIONS_IDENTITY=managed`) or a
   personal access token with read-only code access.
   What it costs: the personal token expires (90 days) and belongs to a person; the identity in Azure DevOps takes a
   license. In exchange, a change shows on the next refresh, with no copy job.

With the copy, if the job stops running the site says so: with a copy older than 24 hours, maintainers see the last-good
banner ("the operations copy is N hours old"); older than 48, the site stops, as when the repo cannot be read. "Propose",
in the Configuration tab, still uses `SITE_OPERATIONS_WRITE_TOKEN`: it fetches a fresh `main` into a separate clone and
builds the pull request on that tip.

### Whoever can edit the installation can read its secrets

Whoever has permission to change the installation (its variables, its image) can read all its secrets and make
themselves a maintainer: change the session key or point to another repo. That permission is only for those who
maintain the harness. Removing `SITE_FIRST_MAINTAINER` protects against an oversight, not against that administrator.

### The branch policy of the operations repo

The rule is **"everything automatic"**: what the night saves and what the site proposes goes into `main` of the
operations repo without a person approving it. It is the same one the READMEs of the operations models say
(`pipelines/operations/README.md` and `pipelines/operations/github/README.md`). Set it before publishing the site: with
no policy at all, "Proponer" (propose) stays off.

**On Azure DevOps**, in *Project settings → Repositories → the operations repo*:

1. *Policies → Branch Policies → main*: **Require a minimum number of reviewers** at 1, on the whole branch, with *Allow
   requestors to approve their own changes* **on**, *Prohibit the most recent pusher from approving their own changes*
   off and *Reset code reviewer votes when there are new changes* on. No named reviewers: a "Required reviewers" policy
   leaves the request waiting for those people.
2. *Security*: **Bypass policies when pushing** set to "Allow" only for the build identity of the night processes, which
   save by pushing to `main`. Nobody else, not the site's identity either.
3. In `operations.json`, `site.auto_apply: true` ("The changes of a site maintainer", in People).

With that the night pushes directly, and the site opens its request, approves it with its identity and completes it
(the section says "Applied", *Aplicado*). A person cannot push to `main` (it bounces with `TF402455`): they go in through
a request, which they can approve themselves.

**On GitHub** the night goes in by itself. Whoever opens a pull request cannot approve it, so the site does not vote: it
merges its pull request directly when its identity can bypass review; if the repo asks for another person's approval,
it turns on **auto-merge** (*Allow auto-merge*) and the request goes in when someone approves it; and if GitHub does not
allow auto-merge, the request stays open for someone to approve and merge by hand. With the push rule by path in the
GitHub README, the site does not propose changes to `operations.json`: it validates and downloads them, and a maintainer
opens the pull request by hand.

**What you give up.** Nobody reviews those changes before they go in. A record remains: each change from the site is a
request with who asked for it, and the site's log records `cambio aplicado: <file>, pedido <link>` (change applied: file, request). Whoever
can write to the operations repo can make themselves a site maintainer or change a night process without anyone else
looking: what you guard is who has write access to that repo.

**Asking for approval again.** If the organization prefers another person to look at each change, turn off *Allow
requestors to approve their own changes* in the policy of step 1. The site keeps proposing, and the request stays for
another person to approve; with `site.auto_apply` on, the section says why it did not go in by itself. To ask for it
only on some files, keep the policy of step 1 and add one with a path filter (the Azure DevOps README says how).

### The permission for "Propose"

"Propose the change" opens a change request in the section's repo. For that the site needs to write to that repo:
`SITE_OPERATIONS_WRITE_TOKEN` for the sections of the operations repo and `SITE_PROFILE_WRITE_TOKEN` for those of the
team profile. On Azure DevOps, a token with *Code: Read & write* on those repos, **without** *Bypass policies when
pushing* or *Bypass policies when completing pull requests*: the site creates a branch and a request, it never writes
`main`. With a personal token, the requests come out in that person's name. If the policy lets whoever creates the
request approve it ("Allow requestors to approve their own changes", the organization's rule), the site proposes only
with "The changes of a site maintainer" on (below): off, the author would approve it without the organization having asked for
it. Without the permission, each section says
"To propose from here, the site needs permission to write to the repo. Meanwhile: review, download and upload it by
hand".

The product repos have their own secret, `SITE_PRODUCTS_WRITE_TOKEN`. To set it up:

1. Create the credential with the least permission. On Azure DevOps, an organization token with *Code: Read & write*
   and nothing else, limited to the projects of the product repos. On GitHub, a fine-grained one with *Contents: Read
   and write* and *Pull requests: Read and write*, only on those repos. The repos are the ones "The configuration of
   each repo" shows.
2. Load it as a site secret with that name and restart the site.
3. Check that the main branch of each repo requires at least one reviewer other than whoever creates the request.
   Without that policy, the site does not propose to that repo and says so.

With that secret the site only creates `team-config/...` branches and opens requests. It never writes `main` or
completes the request, even with "The changes of a site maintainer" on: that option applies to the profile and to operations, not
to the product repos.

An organization can choose not to require that reviewer on its product repos, for example because each dev merges to
`main` alone. Then "Propose" stays off on those repos: you review the change, download it and open the request by hand.

### What «Learnings» needs

The Learnings tab writes to two repos, always through a pull request:

- `SITE_OPERATIONS_WRITE_TOKEN`, the operations write identity: rejecting and marking each proposal (its file in
  the proposals folder of the operations repo). With the operations copy, it writes to the separate write clone, like Configuration.
- `SITE_PROFILE_REPO` with `SITE_PROFILE_WRITE_TOKEN`, the profile write identity: approving, which adds the rule to the
  `packs/<pack>/claude-md-blocks/team-learnings.md` block of a profile pack.

Without one of them, the tab is shown in full, read-only, and each button says which variable it is missing. The
operations repo has to be readable only for the maintainers: the proposals live there, and they are what repeats in
each machine's work. In Azure DevOps, the developers' group with read denied on that repo; in GitHub, a private repo
with access only for the maintainers.

### Inviting someone

With Microsoft in "organization only", someone from outside the directory (a personal account, someone from another
company) gets in only once they are in the directory and on the site's list. In Configuration → People, "Who gets into
the site" → **Invite someone**: their email and their products. "Invite" opens a request that adds
them to the list as a dev, with their products and a mark (`site.invitations`: who invited and when). Once the request
is approved and the site reads the new list, the site sends them the Microsoft invitation, which brings them to the
site. The invitation goes out in the site's first cycle after the request is approved; if nobody is using the site, it
may wait until someone signs in. Microsoft does not resend the email to an address invited shortly before (measured:
a second invitation to the same address, 36 minutes later, was created with no email). In that case whoever runs the
directory can get the invitation's redeem link and pass it on. The invitation email may land in spam; the sender is `invites@<directory>.onmicrosoft.com`. Next to their email you see the status: "invitation sent, has not signed in yet", "accepted" (signed in),
"waiting for tomorrow's limit" or "could not be sent" with the reason; a failure is retried on the next refresh (if
Microsoft never answered, the person may get a second email). Up to 10
invitations a day (`SITE_INVITATIONS_PER_DAY`); the rest wait for the next day.

- An email from one of the organization's own domains is not invited: that person needs an account in the organization's
  Microsoft 365, and the screen says so.
- An email that is not a Microsoft account accepts with a **one-time passcode** Microsoft emails to them, if the
  directory has it on. The installer reads it and leaves it in `SITE_INVITE_EMAIL_CODE`; if it is off or unknown, the
  screen warns when inviting and says where to turn it on.
- **Revoke** opens a request that removes them from the list and deletes their mark; if the invitation has
  not gone out yet, it no longer does. It does not delete them from the directory: for that, the Entra portal, with the
  link the screen gives.
- With another sign-in there is no button: with "any account" from Microsoft no invitation is needed (add them to the
  list); with Google or GitHub, add them to the list and they sign in with their Google or GitHub account for that email;
  without a managed identity, invite by hand in the portal and add them to the list.

### The invite permission

To send the invitation, the site's managed identity needs **one** Microsoft Graph permission: `User.Invite.All`, an
application permission. No other: the site does not read, change or delete users.

**Its risk, plainly**: whoever controls the site's identity can invite **any email** as a guest to the whole directory,
not just to this site. An accepted guest gets into any of the organization's applications that do not require
assignment, and sees what the organization shares with "everyone, including guests". How it is kept small: only
maintainers see the button; the invitation goes out only once the request is approved; the code calls Graph in one
place, with a fixed body (guest, back to the site, no groups or roles); the token lives only in memory; there is a daily
limit. Recommended: the directory's tightest guest restrictions, and requiring assignment in the other applications.

**How it is granted**: a directory administrator (Privileged Role Administrator or Global Administrator) grants it once,
with the installer and their `az` session:

```bash
node scripts/site/deploy/azure-container-apps.js --config <your file> --phase permiso-de-invitar --dry-run   # what it does
node scripts/site/deploy/azure-container-apps.js --config <your file> --phase permiso-de-invitar --apply
```

It assigns the role to the site's identity and leaves `SITE_INVITE_EMAIL_CODE`. Without the administrator role it says
so and changes nothing. While it is missing, the button says "The invite permission is missing", who grants it and this
command.

**To remove it**: in Entra → Enterprise applications → the site's identity → Permissions, revoke `User.Invite.All`. The
button says it is missing again, and nothing else changes.

### Changes that apply by themselves

With `site.auto_apply: true` in `operations.json` ("The changes of a site maintainer", in People), the site approves and completes
each request a maintainer proposes. For that its write identity needs, on Azure DevOps, *Code: Read & write* and
*Contribute to pull requests* on the repo, and never *Bypass policies*: the site skips no policy, and if one is not met
with its vote, the request stays. The review policy of `main` is the organization's (above): it lets the vote of whoever
creates the request count, asks for a single reviewer, does not prohibit the most recent pusher from approving and names
no reviewers. If it asks for more, the request stays and the section says what is missing. With no policy at all on `main`,
"Propose" stays off even with the option on. To turn it on, first the new image, then the key: an older image does not
know `site.auto_apply` and would take `operations.json` as invalid (it keeps the last good one). Each applied change
leaves its line in the site's log with the link to its request; the email of whoever asked for it does not go to the
log: the request says it.

### How it keeps itself up to date

The harness publishes the site image with its version number and moves the `stable` tag to that image **only** when it
passed the scanner and its signature was verified; `stable` never moves back. With that, each installation knows whether
there is something new:

- **The notice, the same for everyone.** Maintainers see at the top of every tab "there is a new version of the site: X
  (yours: Y)", and the Harness tab adds "last published". The site looks at the registry once an hour at most, without
  credentials; if it cannot look, it says so and never says "up to date" without having looked. The morning summary
  brings the site line. The version is not visible without a session.
- **Automatic or notice only**, in Configuration → The site and installation → "How the site is updated" (`site.update` in
  `operations.json`). **Without the key, notice only**: automatic needs permissions the organization grants
  deliberately. Before turning it on, a manual update that goes well, and the morning notice channel configured: a
  rollback leaves the nightly green and is reported in that notice.
- **Automatic** is done by the harness updater (`scripts/site/deploy/update-site.js`): it resolves `stable`, installs it
  **by digest**, wakes the site up and runs the check without a session on it. If the check fails, it goes back to the
  previous digest and says so; that digest is not retried until `stable` moves. It never installs a version lower than
  the one running. Each environment runs it with its own tool: each recipe has its **Up to date** paragraph.
- **From an old image, the first one goes by hand.** An image published before images carried their version does not
  tell the updater which version is running, and without knowing it, it installs nothing (it never downgrades): the
  result says "no se sabe qué versión corre" (which version runs is not known) and the first update goes by hand, with your environment's recipe. From
  then on, the automatic mode carries on by itself.
- **A one-time step when moving to a version with the "You signed out" page.** If the site sits behind the platform's
  lock (the cloud's built-in sign-in), the "You signed out" page and what it loads should stay outside that lock: that
  way it shows even after the lock's session expired, without going through its sign-in first. The updater changes the
  image, not the lock's configuration. It is done once, by hand, with the command in your environment's recipe (under
  its "Sign-in"). New installations already include it.

### The two ways to start it

The same image with Docker (`docker run … sitio:local`, above), or with Node alone from the clone, with the same
variables:

```bash
node scripts/site/server.js
```

### The check without a session

After any installation, and every morning from the night process:

```bash
node scripts/site/check-deploy.js --url https://<site address>
```

It asks, without a session, what a stranger would ask. It exits 0 if nothing is visible; 1 with the reason, which it prints in Spanish:
"el sitio responde sin iniciar sesión" (the site answers without signing in), "/api contesta con datos" (/api answers
with data), "el sitio está frenado" (the site is stopped), "/healthz cuenta de más" (/healthz tells too much), "falta
no-store" (no-store is missing), "acepta http" (it accepts plain http), "sin Referer: el candado de la plataforma
frenaría las escrituras de Configuración" (without a Referer, the platform's lock would stop Configuration's writes —
the site sends `Referrer-Policy: no-referrer`); 2 if it could not ask. It waits up to 90 seconds for the first answer: a sleeping site takes a
while to wake up. The morning notice carries the link only if it passed that morning.

It also asks for the sign-out page (`/saliste`) without a session. If the platform's lock answers it instead of the
site, the check does not fail: it exits 0 and adds a warning, "la página de salida queda detrás del candado: con el
candado vencido, «Saliste» pasa antes por el inicio de sesión de la plataforma; la receta de tu entorno trae la orden de
una vez" (with the lock's session expired, the sign-out page goes through the platform's sign-in first). It means the one-time lock step is
missing (leave the sign-out page free); your environment's recipe has the command. The morning notice repeats it next
to the link. What to fix is the lock's setting, not the image.

It also asks for the machine routes (`/live/machine` and `/live/enroll`) without a session. Machines cannot get past the
platform's lock, so if it answers them the check warns "falta el paso de una vez" (the one-time step is missing), without
failing: an organization that does not use offices does not need it. In Azure, it is
the same `--excluded-paths` command from the recipe, which already names them. In Google Cloud Run, also set the service
timeout to 3600 s (`--timeout=3600`, in "Kubernetes and other clouds"): with a short one, the offices' connection is cut
each time it runs out. Do it before setting `site.url` in the profile.

The site also has to see who is asking. Behind an intermediary, every connection arrives from its address, and the limits
per address would apply to the whole internet: two unsigned connections would hold back any machine. New installs already
have this. On one already installed, set `SITE_TRUST_PROXY=1` in the site's variables (your environment's recipe has the
command, under its sign-in section). Only with an intermediary in front: without one, anyone could make up their address.
Better than `1` is the list of the intermediary's addresses (for example `SITE_TRUST_PROXY=10.0.0.0/8`, or `127.0.0.1`
with an nginx on the same machine): the site then believes the address it brings only when the request comes from it,
and someone reaching the port directly cannot make up another one. With `1` it believes it wherever it comes from, and
the site says so when it starts. The demo takes the same variable.

## The recipes

Each recipe says what changes compared with the common part. **None of the three recipes has been tested for real
yet**: the first installation of each one tests it.

### Azure Container Apps

Free within the subscription quota, with scale to zero. The installation is a two-phase script that is first run as a
dry run:

```bash
node scripts/site/deploy/azure-container-apps.js --config <file outside any repo> --phase ambiente --dry-run
node scripts/site/deploy/azure-container-apps.js --config <file> --phase ambiente --apply
# add the two callbacks to the Entra ID registration
node scripts/site/deploy/azure-container-apps.js --config <file> --phase sitio --dry-run
node scripts/site/deploy/azure-container-apps.js --config <file> --phase sitio --apply
```

The `ambiente` (environment) phase creates the resource group, the log workspace (31 days, daily cap of 0.023 GB) and
the environment, and prints the address the site will have and the two callbacks to add to the registration. The `sitio`
(site) phase creates the disk, the application with internal ingress, the mailbox read role and the built-in sign-in, and
opens external ingress at the end. If a step fails, ingress stays internal, and running it again continues where it
stopped. It runs with your `az` session (it does not open a login). The configuration file holds subscription, group,
region, names, tenant, the image by its digest and the client identifier, and no secret; the script header lists each
key. The profile repo is part of the normal installation: its address goes in `profileRepo` in the file, and its token in
`SITE_PROFILE_TOKEN`, in the environment of whoever runs the setup, like the other secrets. Without both, the
Configuration tab says "falta el repo del perfil" (the profile repo is missing).

- **Sign-in:** two locks. In front, the platform's built-in sign-in with the same Entra ID registration. Behind it, the
  site's own, which decides with its list. `/healthz`, `/livez`, the "You signed out" page with what it loads, and `/idioma` stay outside the lock (without that, with the
  lock's session expired, the "You signed out" page goes through its sign-in first). A site already installed is fixed once:
  `az containerapp auth update -g <group> -n <app> --excluded-paths /healthz,/health,/livez,/saliste,/idioma,/static/site.css,/static/site.js,/static/fonts/lato-400.woff2,/static/fonts/lato-700.woff2,/live/machine,/live/enroll,/live/board`; and for the limits per address to hold, `az containerapp update -g <group> -n <app> --set-env-vars SITE_TRUST_PROXY=1`. `microsoftAccounts` in the
  configuration file picks the mode:
  - `organization` (the default): a single tenant. If the registration has "assignment required", people are assigned
    one by one in the portal (assigning a group needs an Entra ID P1/P2 license).
  - `any`: after setting up the application, the script reads that the registration asks for `email` and `xms_edov`,
    moves it to any Microsoft account with v2 access tokens (Azure does not accept the change without them), removes the
    required assignment and puts the platform's lock on the common issuer. Your `az` session does it, and it has to own
    the registration; the site gets no new permission. Before running it, the site's list has to have everyone who gets
    in today (the section builds it by itself from what there was before: propose it and have it approved).
- **The lock and the writes:** the built-in sign-in protects against forged requests by looking at the browser's
  `Referer`, not the `Origin`. A POST with a session and without a `Referer` from the site itself is rejected with 403,
  sub-status 60 (it shows in the environment's logs, as the middleware's `RequestCompleted`). For "Review changes" and
  "Propose" to go through, the site sends `Referrer-Policy: same-origin`: the `Referer` travels within the site and never
  outside it. An earlier image sent `no-referrer` and the Configuration tab could not write; the session-less check warns
  about it. There is no need to touch the lock's CORS or proxy convention.
- **Disk:** an Azure Files share in a storage account of the site's own (cents per month), never in the mailbox
  account.
- **Secrets:** application secrets. Their values come from environment variables of whoever runs the installation, with
  the names in the table. The mailbox is read with the managed identity, no secret. The operations repo, in one of two
  ways (`operationsIdentity` in the configuration file): `managed`, the site's identity, no secret; or `token`, a
  read-only token (*Code: Read*) in `SITE_OPERATIONS_TOKEN`, which expires and has to be rotated.
- **Sleeps:** scales to zero, no cost while asleep. With 1 GiB the free quota covers about 100 hours awake per month,
  and going over is charged. The first request after a while takes time to answer. If it gets no request in 90 days,
  Azure may delete the environment and the installation has to run again.
- **Cost:** zero within the quotas. With `operationsIdentity: managed`, reading the operations repo on Azure DevOps
  needs a Basic license for the site's identity (the first 5 in the organization are free; after that, about 6 dollars
  per month). **No license cost:** `operationsIdentity: token`, with a read-only token from an account that already has
  its own; in exchange, the token expires and has to be rotated.
- **Updating:** run the `sitio` phase again with the changed configuration file (the new image, another identity, a
  rotated secret). With the application already created, it updates it: it says what changed (the image, the secrets and
  the variables that are added or removed) and leaves the ingress as it was.
- **Who runs it:** needs Contributor on the resource group and Owner or User Access Administrator on the mailbox account
  (only to grant the role). The region is that of the mailbox account.

**Up to date**: a nightly of its own in the operations repo, `site-update.yml` (in `pipelines/operations/` for Azure
DevOps and in `pipelines/operations/github/` for GitHub), one hour before the dependencies one. It uses **its own
connection**, authorized only for that nightly, with **a custom role on the site application and nothing else**:

```bash
az role definition create --role-definition '{"Name": "Site updater", "Description": "Changes the site image and nothing else", "Actions": ["Microsoft.App/containerApps/read", "Microsoft.App/containerApps/write", "Microsoft.App/containerApps/revisions/read", "Microsoft.App/managedEnvironments/join/action"], "AssignableScopes": ["/subscriptions/<subscription>/resourceGroups/<group>"]}'
az role assignment create --assignee-object-id <the connection identity> --assignee-principal-type ServicePrincipal --role "Site updater" --scope /subscriptions/<subscription>/resourceGroups/<group>/providers/Microsoft.App/containerApps/<application>
```

Container Apps sends traffic to the new revision only if it starts; the nightly checks it anyway. Negative check: with
that identity, `az storage account keys list` on the disk account and an `update` on another application in the group
must fail.

### Render

Render's free plan, with `scripts/site/deploy/render.yaml` as the *Blueprint*. Replace the image with the digest of the
version you install.

- **Sign-in:** only the site's own; Render puts no lock in front.
- **Disk:** the free plan has none. Without `SITE_DATA_DIR`, what comes from the conversations stays "not measured" and
  a restart resets the 24-hour window of a broken configuration. With a Render disk (paid) mounted at `/data` and
  `SITE_DATA_DIR=/data`, it is complete.
- **Memory:** 512 MB on the free plan, less than the 1 GB the site asks for to build the runs view with its
  conversations. Not yet measured whether building it without conversations fits: if not, a paid plan.
- **Secrets:** in the service panel. The blueprint asks for them only when the service is created (`sync: false`);
  rotating one is done in the panel. The mailbox, with the read-and-list SAS.
- **Sleeps:** after 15 minutes without traffic, and wakes in about a minute (the check without a session waits for it).
  750 hours per month per workspace: one service fits. Without a payment method, if it goes over, Render suspends the
  service until the next month: it does not charge.

**Up to date**: with `site.update: "auto"`, the nightly (`SITE_PLATFORM=render`) asks for the redeploy through the Render
hook with the `stable` digest (`imgURL=<image>@sha256:…`). The hook is a secret (`SITE_RENDER_DEPLOY_HOOK`): it never
shows in the log. Render does it in the background; the next night's check without a session confirms it. If Render
rejects the image (a 404), it has to be from the same registry and name as the service's.

**If it was installed by tag** (optional): with the Render API key (`SITE_RENDER_API_KEY`, secret) and the service id
(`SITE_RENDER_SERVICE_ID`, the `srv-…` in its URL), the nightly asks Render which image the service runs before asking
for the redeploy. If it is pinned by tag (`:stable`, `:latest`), the result is `no_pudo` with the reason "installed by
tag" and the site band shows just like on Azure. If Render does not answer, it is `no_pudo` with its code, never "up to
date". Without both variables, everything stays as before. In Azure Pipelines they go in the pipeline's "Variables"
(the key as secret); in GitHub, the key as a secret and the id as a repo variable. Render has no read-only keys: a key
opens every workspace of its user. Create it from a user that is only in the site's workspace, and revoke it from
"Account Settings → API Keys" if it leaks.

### Your own machine

A Docker on an office server, with `scripts/site/deploy/local/compose.yaml` and the secrets in a `sitio.env` (copy
`sitio.env.example`) **outside any repo**. It starts with `start.js`, which refuses if the file is inside a git repo (one
extra commit would upload it with every secret) or if other users of the machine can read it:

```bash
cp scripts/site/deploy/local/sitio.env.example <folder outside the repo>/sitio.env && chmod 600 <folder outside the repo>/sitio.env
node scripts/site/deploy/local/start.js --secrets-file <folder outside the repo>/sitio.env
```

`compose.yaml` names no secrets file: it gets it from `start.js`. With `--dry-run`, `start.js` prints the command without
starting anything.

- **How to reach it**, the safest first: (1) **only the internal network** of the office, with an internal name and the
  certificate of the organization's internal authority; (2) through the organization's **VPN**; (3) only after that, a
  public **tunnel**, with the tunnel provider's lock in front (the organization's sign-in) in addition to the site's.
  The container publishes the port only on `127.0.0.1`, with a TLS proxy in front.
- **Sign-in:** the site's own, plus that of the proxy or the tunnel if the organization has one.
- **Disk:** the Docker volume `sitio-datos`.
- **Secrets:** `sitio.env`, outside any repo, readable only by whoever runs the container. The mailbox, with the SAS.
- **Sleeps:** no. The cost is the machine.
- **The night check:** it runs on a cloud agent and cannot reach an internal network. The notice says "sitio: no se pudo
  probar desde el nocturno" (could not be checked from the night run), without a link, unless the organization runs the
  night process on its own agent inside the network.

**Up to date**: first the harness script, with a `cron` or a systemd timer:

```bash
# every night at 03:00: resolves stable, recreates with SITE_IMAGE=<image>@<digest>, checks /livez and goes back if it fails
0 3 * * * node /opt/arnes/scripts/site/deploy/local/start.js --secrets-file /etc/sitio/sitio.env --update --image ghcr.io/<organization>/<repo>
```

Each night's result and the updater's state go to `/etc/sitio/site-update/` (next to the secrets file; another folder
with `SITE_UPDATE_DIR`). `compose.yaml` mounts it in the site, read-only: if it was installed by tag, whoever maintains
it sees the same band as on Azure. **If you installed it before this version**, start it once more with
`start.js --secrets-file …` so the container mounts the folder; until then the site stays as before and the band does
not show.

With systemd, a `oneshot` `.service` with the same command and a `.timer` with `OnCalendar=*-*-* 03:00`. **Watchtower**
stays as an alternative (the community-maintained copy, limited to the site container with `--label-enable`): it does
not check or go back, and it has the Docker socket, that is, it is administrator of the machine.

**The operations copy outside Azure** (also for Render): the read-only SAS, tied to a stored access policy on the
container so it can be revoked. The copy's account needs its key turned on to sign it:

```bash
az storage container policy create --account-name <account> -c <container> -n site-read --permissions rl --expiry <date>
az storage container generate-sas --account-name <account> -n <container> --policy-name site-read -o tsv
```

### Kubernetes and other clouds

**Not tested by the harness.** The image is pinned by digest and updated with the tools that follow tags: Argo CD Image
Updater or Flux (with the strategy that resolves `stable` to its digest), or each cloud's own command to change a
service image (Cloud Run: `gcloud run deploy --image <image>@<digest>`). After the change, the check without a session:
`node scripts/site/check-deploy.js --url https://<address>`.

**Google Cloud Run has two limits of its own.** It reserves `/healthz`: its front end answers it with a 404 and the
request never reaches the site. That is why the site answers the same on `/health`, and the check without a session asks
it only when `/healthz` is answered by someone else; a Cloud Run probe of your own goes against `/livez`, never
`/healthz`. And it cuts every request when the service timeout (`--timeout`) runs out: with a short timeout, the offices'
connection is cut each time it runs out (with 60 s, every minute). When creating the service, `--timeout=3600` (the maximum). It does not change the cost: with
a machine connected there is always an open request. On an existing one:
`gcloud run services update <service> --region <region> --timeout=3600`.

When a new revision is deployed, Cloud Run keeps the connections already open on the old instance until that timeout,
and the snapshots live in each instance's memory: on its own, the new revision's Offices tab would stay empty for up to
an hour. That is why the site cuts each machine connection after 10 minutes and the machine comes back by itself in a
few seconds, now to the new revision; the office does not flicker. It holds from the second deployment with this
version, because the first one is still served by the old instance. Whoever deploys often lowers it with
`SITE_OFFICE_RECONNECT_MINUTES` (1 to 60; `0` does not cut). To skip the wait, restart the office server on each
machine: the next session relaunches it.

**Up to date on Cloud Run**: with `site.update: "auto"`, the GitHub nightly keeps it up to date with the `cloudrun`
platform, which the `gcs` connector brings: it changes only the image, by digest, waits for the new revision with all
the traffic, checks it and, if it fails, goes back to the previous one. How to set it up: `guides/integrations/gcs-mailbox.md`
(«El sitio en Cloud Run, al día», in Spanish).

### A closed network

Without internet access, the site cannot look at the last published version and says so. The update is by hand: on a
machine with access, `docker pull <image>:stable` and `docker save` of that digest; carry the file, `docker load`, and
recreate the container with `SITE_IMAGE=<image>@<digest>`. Then, the check without a session against the internal
address.

## Inside, for whoever maintains the harness

How the site is built, for whoever changes it. Each piece has its tests in `scripts/tests/` (`site-*.test.js`).

### The server

A Node server with no dependencies, in Docker (`scripts/site/Dockerfile`) or with Node alone, that does not depend on
Claude or Codex.

- **The site does its own sign-in** (`oidc.js` and one file per provider in `auth-providers/`: generic `oidc`, Entra ID,
  Google and GitHub), with authorization code, PKCE, `state` and `nonce`. The `id_token` signature is verified with
  `crypto` (only RS256 and ES256), and each check has its test with a badly built token. Each provider is limited to the
  organization in its own way. **The identity never comes from a header** of a proxy or of the platform.
- **The session lives in a signed cookie**, for a fixed 8 hours, like the sign-in attempt: the site can restart or have
  several replicas. **The role is recomputed on every request** (`access.js`) and comes only from the `site.access` list
  of `operations.json` (the rule lives in `scripts/lib/people.js`): a maintainer is whoever has a `maintainer` entry (or
  the installation's first maintainer while the list has none); a person, whoever has a `dev` entry. Without
  `site.access`, the list is built from what there was before (`site.maintainers` and the people of `people.machines`).
  A person can have several emails: their things are computed with all of them. Everyone else has no role and sees a
  page with no data.
- **A single path for the data**: the routes table in `server.js`. A route that does not declare who may see it keeps
  the site from starting, and each route gets the model already filtered for whoever asks.
- **It reads straight from the sources** (`sources.js`): the operations repo, cloned with the credential in a header
  (never on disk), and the runs mailbox with a read-only SAS or the managed identity. What is specific to each cloud lives
  only in `cloud/`. Snapshots are copied with an allow list: no title, diagnosis or message reaches the model. The screen
  shows a state from a closed list, and the raw reason goes only to the log.
- **The refresh** runs every 15 minutes and keeps the last good one. If `operations.json` stops validating, the last good
  one is used for 24 hours, with a banner for the maintainers; after that the site stops for everyone. The window is
  stored in `SITE_DATA_DIR`. The image makes `/data` owned by the site user and declares it a volume, so a new volume is
  born writable. The mailbox download fetches several files at a time within its 2-minute cap; if it is cut short, the
  next pass starts 10 seconds later and resumes where it stopped. Navigation does not wait for everything: once the
  operations repo is read the tabs show, and only Runs waits for the mailbox. Every loading page reloads itself every 5
  seconds.
- **The tabs** (`views.js`) are built by the server, with no outside JavaScript and no inline `<script>`. "Not measured"
  is never 0.
- **The texts, in both languages** (`scripts/site/texts.js`): every text the site shows lives in that table, a key with
  its Spanish and its English. Adding a text means adding its key with both languages, and the view asks for it with
  `t(idioma, 'the.key')`; it is never written in the view. `site-texts.test.js` stops a key missing one of the two
  languages and a page built in English that carries Spanish. The language of each request is decided by `language.js`:
  the person's stored preference (in `SITE_DATA_DIR/idiomas.json`, by a fingerprint of the email), the `sitio-idioma`
  cookie, the browser and, last, Spanish. The messages the Configuration server builds in Spanish are translated on the
  way out with the same template from the table. The body of Runs and the catalog of what the harness installs still
  come out in Spanish.
- **What it does not do:** it writes to no repo except the requests of the Configuration tab, triggers nothing, and does
  not download conversations except for the Runs tab, with `site.mailbox.threads` and a disk.

### The Configuration tab

Only for maintainers (`tabs/config.js`, with all its routes registered as `maintainer`: a developer gets a 403 with no
data). It is the configuration of the organization, not that of any machine.

- **A common core** (`scripts/lib/org-config.js`): the sections (which part of which file, in which repo, with which
  reader) and "Revisar" (review), which applies the draft over the file as it is and validates all of it with the same
  reader the harness uses (`team-repos.js`, `operations-config.js`, the reading exported by `check-product-parity.js`).
  The rest of the file stays byte for byte. There is no validator of its own: two validators drift apart by themselves,
  and the night process judges with its own. The local page `harness.js team-config` uses the same core.
- **Keys that came later have their version** (`TEAM_REPOS_SINCE`, `MERGE_SUITES_SINCE`, `MODELS_SINCE`,
  `WAIT_NOTICE_SINCE`, `RESPONSE_SINCE`): a change is proposed only if the team profile asks for a harness version that
  can read it. A section whose reader cannot read its key yet says so.
- **It saves with a branch and a pull request, never on the main branch** (`scripts/lib/repo-proposal.js`): from the
  temporary clone the site already has, without touching its working tree or its index. The request is opened through
  the REST API of Azure DevOps or GitHub and says who asked for it. One request per file. If the file changed since the
  section was opened, or there is already an open request on it, nothing is created.
- **Without a policy that requires review on `main`, "Proponer" stays off.** On Azure DevOps a "Minimum number of
  reviewers" policy on the whole branch counts, or a "Required reviewers" one with a path filter; with the filter,
  "Proponer" is enabled file by file: only in the sections whose file the filter covers. In both, the vote of whoever
  creates the request counts only with `site.auto_apply` on: then the site approves and completes the request, if its
  vote meets the policy (`politicaDeRevision`, `aplicaSolo`). On GitHub the branch protection counts, or a rule that requires a pull request; with
  the push rule by path the site does not propose.
- **Every write is defended twice:** the site's `Origin` (or `Sec-Fetch-Site: same-origin`) and a double-submit token
  (`X-Site-Token`); then JSON and a body of up to 256 KB.
- **A single write credential at birth**, `SITE_OPERATIONS_WRITE_TOKEN`; the others, optional and off. Without a write
  identity, the tab validates and the browser builds the download of the validated file.
- **Thresholds only when the night process really reads them:** the section edits them only once the night left the
  mark `.dashboard/applied-config.json` with that file inside.

### The Runs tab

The runs view on the site, each person their own (`tabs/runs.js` on top of `scripts/nightly/dashboard/runs.js`: a single
code for the local view and the site's).

- **The server filters, before every answer** (`filtrarCorridas` in `access.js`). Someone else's run, one without a
  machine and an id that does not exist all answer the same: 404 with no body.
- **What travels, in parts:** the list, the detail when a run is opened and the texts when a change is opened. Each run
  has a stable id (16 hexadecimal characters of the sha256 of machine and session).
- **Built in a separate thread**, with a memory ceiling: measured with 551 runs, 34 seconds and about 690 MB at peak.
  While it rebuilds, or if it fails, it serves the previous one whole with its time.
- **Conversations, only with a disk** (`site.mailbox.threads: true` and `SITE_DATA_DIR`). Without that, what comes from
  the thread says "not measured". With it, each conversation is downloaded once, in batches of up to 300 MB, and
  summarized: the run's description, the time split and the list of changes. Then it is deleted from the disk. The table
  and the detail come from the summary. The change texts (the patches) are downloaded when someone opens a run's
  changes, and kept in a 200 MB cache on the container's disk; when it fills up, the ones opened longest ago are deleted.
  The mirror deletes what is no longer in the mailbox.

### The morning notice and the check without a session

- **The channel** (`scripts/lib/notify.js`): the only way out for the night notices. `operations.json → notify` chooses
  it; without `notify` nothing is sent. Telegram through its script; Slack and Teams through their webhook, whose address
  is never printed.
- **The text carries only counts and the link** (`daily-summary.js`): no project, repo, package, product, person, host or
  id names. The detail stays in the night snapshot and on the site.
- **The check without a session** (`scripts/site/check-deploy.js`) runs every morning before the notice; the link goes
  only if it passed.
- **The image** is published by `.github/workflows/site-image.yml` in the repo's package registry, with the harness
  version and `sha-<commit>` as tags and a provenance attestation. Each installation pins it by its digest.
