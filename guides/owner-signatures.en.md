# The owner's signatures

Some harness steps cannot be approved by the agent doing the work. This page says who gives each one. The full list,
with every signature by name, the levels and how to approve without a terminal, is in Spanish:
[owner-signatures.md](owner-signatures.md).

One place answers who signs, `scripts/lib/who-signs.js` (`quienFirma`), and `scripts/lib/rule-places.json` lists the
places that ask it: the CI stops one that stops asking it, or a new one that decides on its own.

The team profile decides with two lists:

- `approvals.delegated_signing`: the **routine** signatures. The **harness gives them on its own**, in any session and on
  any machine, with or without a coordinator.
- `approvals.owner_only`: the signatures only the owner gives. A signature cannot be in both lists: if it is, the routine
  list reads as broken and none goes out on its own.

## What each work mode asks you to approve

The [work mode](work-modes.en.md) says which steps a change takes, and with that, what reaches you to approve. Picking it
is also your click, but it is not a signature: that is why it is not in the list of signatures.

| Mode | The plan (`plan-approval`) | What could not be tested live (`runtime-waiver`) | Opening the pull request (`save`) |
|---|---|---|---|
| Funcionalidad nueva (new feature) | It reaches you if it is delicate, or if the automatic review did not say «approved» | It reaches you | Yes |
| Mejora (improvement) | It always reaches you | No: the mode does not bring the live check | Yes |
| Cambio chico (small change) | There is no plan | No | Yes |
| Urgencia (urgent) | There is no plan | No | Yes |

The table assumes your profile delegates nothing. If it delegates `save`, for example, opening the pull request does not
reach you.

- **An example.** You add a filter to a list with «Mejora»: you approve the plan and, at the end, the pull request. You
  fix a text without a story, with «Cambio chico»: you approve opening the fix and, at the end, the pull request.
- **Without a story,** the plan always reaches you, in «Funcionalidad nueva» too. And opening the fix is another
  signature, `adhoc-lane`, with any mode.
- **A step the mode does not bring is not skipped: it is not there.** With «Mejora», for example, there is no need to sign
  that the deep review is skipped (`adversarial-skip`). The pull request says it did not have it.
- **Delicate work does not depend on the mode.** If the change touches something delicate, you approve the plan of a mode
  that has one, and the reviewers and the deep review run. Skipping it there does ask for your signature. The only
  exception is the plan in Claude's cloud, if your organization leaves it to the review
  ([automatic-reviews.en.md](automatic-reviews.en.md), «Leaving delicate plans to the review»).
- **These do not depend on the mode either:** the production signatures, the ones to change a control and the emergency.

Who gives each signature, with and without a coordinator, is in the Spanish guide, «Quién firma cada nivel».

## The harness gives the routine signatures

A signature the profile lists in `approvals.delegated_signing` reaches nobody: it opens no permission window or box and
does not wait for the coordinator. The harness gives it on its own, in the session that asks for it (also for itself), in
harness sessions and product sessions, on any machine, with no list of machines.

- **The same content check as before.** Each script checks its own thing before signing without a person: the plan, with
  the automatic review approved on that same plan, and never the plan of a delicate story (that plan and its mockup, only
  with the owner's click or «approved», even if the profile names `plan-approval:delicada`); the comparison with main, that the story is not delicate; the save,
  with a clean story; the short path, within its allowance and with no high-risk paths. If that check says no, the signature goes to a person as always, and the window says why it did not
  go out on its own.
- **The harness writes the record, not the agent.** It stays in the common signature log with via `automatic`, signer
  «arnés (firma de trámite)», who asked, for which session and what was signed. The session console shows a one-line
  notice. The state folder and the log stay protected: the agent does not write them.
- **The lists change only in the team profile**, with a pull request to that repo. An organization that wants to give a
  signature back to the person removes it from `approvals.delegated_signing` or adds it to `approvals.owner_only`.
- **What stays with a person**: changing the controls (`control-change`), what cannot be undone and production (all of
  level 3, with the emergency), turning off a guard or skipping the tests or the deep review (all of
  `approvals.owner_only`: `TYCON_NEW_NAMES`, `TYCON_TEST_GATE`, `DOD_BYPASS`, `adversarial-skip`, `no-deep-review` and
  the rest), skipping «tests first» in a run (`atdd-skip`), and naming or removing the coordinator. None of those goes
  out on its own even if a profile lists it.
- **The routine escapes** (the `escape:…` entries in the list, which go through the safety guard) also go out on their
  own, each in its usual form and with no other signature in the same command. The safety guard writes their record with
  via `automatica`, and it counts for what asks for it later (closing as debt, the expected red of the matrix).

## The low-risk short path and the first extra round

- **The coordinator signs a low-risk short path by default** (`adhoc-lane`), with no need for the profile to name it:
  only tests, documentation or harness scripts, with no production, no data change, no guards or exception lists and
  no security. The machine decides it from the files in the list, not the agent, and the classification stays written
  in the lane and in `adhoc.log`. A high-risk lane, or product code, is opened by a person. An organization makes it the
  owner's only with `adhoc-lane` in `approvals.owner_only`.
- **In the harness repos** named in `team-repos.json` (the whole list, each repo recognized by its `origin`), the
  coordinator also opens a high-risk short path by delegation: production, who signs, the profile, the guards or the
  installer (the owner's decision 98), and also one past the file cap when the profile names `adhoc-lane:sobre-cupo`. No
  notice goes out through the channels: the `ADHOC_NOTICE_LOGGED` line in `adhoc.log` names the rule and the file, the
  daily report counts it, and the coordinator names it to the owner in the chat. Without that line it does not open. Once
  open, the session writes and saves the sensitive files its list names, by the same measure and with no need for the
  suspended mode; a sensitive file the list does not name stays blocked. The
  list, the tests, the reviewers and the deep review stay the same, and the owner still signs the entry to main. When in doubt
  (a repo it cannot place, an unreadable `team-repos.json`, a list mixed with a product, a risk it could not measure), a
  person opens it. Nothing changes in a product.
- **From 6 to 8 code files** in those repos (more than the profile's delegated cap, without going past the limit), the
  coordinator opens it too, and can take a file out of an already signed list that does not go past the limit. If the
  list touches production or data, a person gives both: that counts production and its guard, a deployment, a migration,
  permissions, payments, secrets, the rule of who sees what on the site and `team-repos.json`. With 5 files or fewer, or
  past the limit, the harness's production files stay as the point above says.
- **The first extra round of reviewers past the cap goes without a signature**, if there is something to review and
  nothing about security or data is open. From the second on, the owner signs it. An authorized extra round that launched
  no reviewer is asked for again without another signature; with a single one launched, it already counts.

## A file signature for another session

The coordinator does not write to the repos. So it always asks for a signature on a file in a repo (`marker.js sign-file
<signature> <file>`) for the session that will write the file, with `--for-session <session>` at the end. Routine signatures go out
on their own. Those only the owner gives, such as `escape:dod_runtime_exempt`, `escape:advisors_exempt` or
`escape:story-skill-bypass`, reach the owner in the coordinator's tab: there is no need to go to the session's tab. Only
the next Edit or Write of that session on that file uses the record, once and within 30 minutes. Without
`--for-session`, or with the coordinator's own session, the safety guard and the script refuse it before the box: in the
coordinator's name it would serve nobody. The notice names the session working in the file's copy and gives the exact command.

## The dev's key: loosening a repo's control

A repo can loosen some controls with a line of its configuration: the brakes on editing code or writing stories without
the tool (`pipeline.story_gate`, `pipeline.story_skill_gate`), the deep review for the whole repo
(`deep_review: auto`), the exceptions of the browser tests and the reviewers (`business_endpoint_excludes`,
`auto_waive`) and the save notices (`.tycon/atdd-gate` or `.tycon/story-evidence-gate` set to `off`).

- **The dev decides.** The assistant writes that line only with the `aflojar-el-repo` signature on that file, which the
  dev gives with a click, through the edit tool, where what remains can be seen. It is never delegated.
- **For now, what is written from the console does not ask for the click; the pull request shows it.**
- **By hand it asks nothing.** The dev writes it in their editor whenever they want.
- **The pull request always says it.** Each line that loosens a control shows in the pull request summary, with who
  decided it: the dev with a click (or with their signature, naming the way, where there is no click), or written
  outside the assistant. If it turns off something the organization always
  asks for (the deep review with `deep_review.default: always`), it says that too. It does not stop the pull request.
- **Turning it back on asks nothing.** Removing the line, or removing something the repo added, needs no signature; the
  pull request names it anyway.
- **Production, deleting data and who sees what are not loosened with the key.** None of those keys touch them, and a
  test checks it.

## A control change is completed where you clicked

A control change touches a brake or a rule of the harness itself (`control-change`). Your click on it counts only in the
tab where you gave it. If that was the coordinator's tab, the coordinator completes the signature there, and the session
that asked for it only saves the result. If Claude Code does not allow it, the coordinator tells you right there: nothing
was signed, the signature stays on your list and nobody completes it some other way. If you then say no, your unused «Sí»
is voided. The other signatures work as before (T-2482).

## No signature by terminal

The safety guard does not offer the terminal when a click could not be checked: once offered, people kept using it even
where the click worked. On Windows, the agent shows the same box again and says one click is enough, up to three times.
If the third click cannot be checked either, the run waits: it is not signed by terminal, and the person's signature
does not pass to the coordinator. It is a harness failure on that machine, recorded once in the record that goes to the
team mailbox, with a closed cause code. Meanwhile the person can work on another story or run, review, or write. After
12 hours the same command gives the box again.

The terminal stays only as a last resort where there is no click to check: the PowerShell console, a machine without Git
Bash, process lists that cannot be read, or the tool not found in the process tree. The message first tells the agent
what avoids it. Codex is the one exception: it has no box, so the person gives the signature with the same command from
a Claude Code session, or in their terminal if they have no other.
