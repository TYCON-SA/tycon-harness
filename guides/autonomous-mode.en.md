# The coordinator's autonomous mode

In Spanish: [autonomous-mode.md](autonomous-mode.md).

This page is for whoever works with a coordinator and wants to leave it working on its own: overnight, over a weekend,
or while they are busy with something else. What the coordinator is and how to start it is in
[Working with a coordinator](working-with-a-coordinator.en.md); its full rules, in
[Coordinating several sessions on one machine](coordination.en.md).

## What it is

Autonomous mode is the coordinator working **while the owner is away**. The owner leaves, and the machine keeps going:
the sessions finish what they have, whatever does not need the owner gets into `main`, and whatever does need them waits,
gathered together.

It is not another tool or another setting. It is the same coordinator, with a mark that says "the owner is not here".

## What it is for

- **The night is not wasted.** What is already approved moves on its own: tests, reviews, pull requests that get into
  `main` with CI green.
- **The owner does not come back to a mess.** What needs their signature waits for them in a list, one at a time, with
  its context.
- **Nobody is stuck waiting for an answer.** A session that needs the owner writes the question down and moves on to
  something else.

## How to start it

The owner tells the coordinator in their own words, in its tab: "keep going on your own", "I'm leaving", "see you
tomorrow".

- **What happens inside.** The coordinator sets the **away mark**:
  `marker.js owner-away set --phrase "<what the owner said>"`. The phrase has to be in a message the owner typed in their
  tab in the last 30 minutes: the agent does not set the mark on its own, nor because of a message from another session.
- **How to see it.** The office (`/office`) shows it while it is set.
- **How it is lifted.** On its own, when the owner comes back: a message from them, a message from them through the
  office, a signature of theirs, or after 24 hours.

Without the mark, the owner counts as away once they have gone a while without typing or signing on this machine (the minutes of
`plan_review.owner_away_minutes`, 20 by default); the mark only brings forward what would happen anyway. The question has
a single answer: `node <harness>/scripts/lib/owner-away.js status` says "ausente" (away) or "presente" (present), with the
reason. Before not showing a box, the session runs it; if it says present, the box goes out. `owner-next` uses the same
answer.

Silent on this machine, the owner is not away if they typed or answered a box on another machine of theirs within those
minutes. Each machine with its key approved on the organization site sends it its time, and the site returns only the
times of the other machines of the same person. An answered box, an in-person signature and a message the conversation
records as typed by the person travel. A message forwarded by another session or a scheduled one does not count: it is
data, not the person. With the away mark set, the machine says "I left" and its time stops counting on the others. That
time only turns off "away": it signs nothing on another machine. With no site or no network, each machine measures only
its own.

**Absence is not declared in a task.** A text that says "the owner is away" or "no boxes" does not expire and is not
lifted when the owner comes back, and a session would keep obeying it with the owner already back. It is not forwarded
between machines either: a phrase forwarded from another one proves nothing.
`coordination.js open` warns when a session's task declares it.

## Its rules, and what each one gains

| Rule | What it gains |
|---|---|
| **The mark.** The owner says they are leaving and the coordinator sets it; it lifts itself when they come back. | Every session knows, without asking, that there is nobody to ask. |
| **No option box.** With the owner away (the mark or the silence, as `owner-away.js status` says), nobody opens a question box: the decision is written down, with its recommendation, and the session moves on. | A box opened in the middle of the night used to leave a session stuck for hours, waiting for someone who was not there. |
| **Signatures are gathered for the return.** Whatever asks for the owner's signature stays in their list; when they come back, the coordinator hands it to them one at a time, by click. Signatures that touch the same files go in a single pull request. | The owner signs everything at once, in a short while, and no signature makes another one expire. |
| **The coordinator gives what it can.** Routine work the organization delegated to it (for example, approving an ordinary plan when the automatic review said "approved") it signs itself. | What can be undone does not wait for the owner. |
| **A fix opened by delegation says who opened it.** With the away mark set and work modes on (in the harness repos they already are; in the products, from January 5, 2027), it goes in a mode without a story, and the pull request says the coordinator opened it by delegation. What can be opened is the same as always. | In the morning it is clear which fixes went out without anyone choosing the mode. |
| **Notices according to the profile.** With the owner away, the organization chooses what reaches them through the notice channels (Telegram, Slack, Teams or email): see below. | Each organization decides whether it wants to know at night or only in the morning. |

### Notices while the owner is away

The `coordination.away_notify` option of the team profile says what reaches the owner while they are away:

| Value | What reaches them |
|---|---|
| `signatures` (default) | One notice for each signature or permission left waiting for them. It waits in their list anyway: the notice only tells them it is there. It is one line: which coordinator holds the box and what is being decided. It carries no command and not the box's question: the signature is given on that machine or by remote control. |
| `broken-only` | Only what really broke: a control that does not run, an outage. Signatures wait silently. |
| `never` | Nothing. Everything waits in their list for when they come back. |

It is changed in the team profile, like any other coordinator option.

## What the coordinator does during the night

The rules say what is not done with the owner away. This is what the coordinator does do so the night pays off:

- **It does not sit waiting.** It checks its sessions every 20 to 30 minutes with its own alarm (in Claude Code, `/loop`
  with no interval). Waiting for a session to write leaves dead hours: a stuck session does not always say so.
- **It gives the session that finishes another row.** A free session is wasted time. Whatever needs a signature is left
  ready and in the owner's list, and the session moves on to something else.
- **If the assigned rows run out, it takes others.** It picks the ones with no owner, no signature and nothing blocking
  them. First those that break something, then the guard and security ones.
- **It leaves the summary before morning.** What reached `main`, what waits for the owner's signature (one at a time,
  with its file) and what got stuck and why. The owner reads it in a minute and knows where to start.

## What it does NOT do

Autonomous mode does not give the coordinator anything it did not have. With the owner away:

- **It does not sign what belongs to the owner.** A delicate plan, a change to a control, whatever asks for a password
  and anything irreversible always wait for their return.
- **It does not skip the brakes.** They stop it just like any other session.
- **It does not decide the product.** What gets built and in what order is the owner's call; at night, work moves on
  with what is already decided.

## The panic button

Each story run also works in autonomous mode: the closing control does not let it end the turn with a control in red.
If that mode has to stop in every run on the machine at once, a person does it, in their terminal, by writing the reason
into the `STOP_AUTONOMY` file of the state folder:

```bash
echo "<why I am stopping them>" > ~/.tycon/state/STOP_AUTONOMY
```

- **It counts only with the reason inside.** An empty file, a folder or a link with that name stops nothing: any command
  can create one by accident, and it says neither who nor why. Each one that does not count is written to `gates.log`
  (`autonomy-panic`, `ignored`), and so is each stop (`stopped`, with the reason).
- **A session cannot set it.** The write brake stops every way of creating or emptying a file in the state folder,
  `touch` included.
- **It is lifted by hand.** The person deletes the file; `resume-autonomy` does not remove it. The other form, the
  variable `STOP_AUTONOMY=1`, counts only in the environment the tool starts with.

## An example night

Made up, to show the shape.

At 11 pm, the owner tells the coordinator "I'm leaving, keep going on your own" and closes the laptop. The coordinator
sets the mark.

During the night:

- Three sessions finish small fixes that were already approved. Their pull requests pass CI and get into `main`.
- One session needs to choose between two ways of doing a fix. It does not open a box: it writes down which one it
  recommends and why, and the coordinator gives it other work from the queue.
- Another session finishes a change to a control. It asks for its signature, which stays in the owner's list; since the
  profile says `signatures`, the owner gets a one-line notice. The session moves on.
- The coordinator approves two routine plans, because the organization delegated them to it.

At 8 am, the owner writes "good morning". The mark lifts itself. The coordinator hands over what was waiting: the
control's signature, by click, and the decision that was written down, with its recommendation. Everything else is
already in `main`.
