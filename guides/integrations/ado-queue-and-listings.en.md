# Azure DevOps — why the rules block says what it says

In Spanish: [ado-queue-and-listings.md](ado-queue-and-listings.md).

> **What this document is.** The Azure DevOps rules live in `integrations/azure-devops/rules.md`, and the agent
> sees them the first time it uses that CLI in a session, only in the organizations that chose Azure DevOps. Before,
> they were the `claude-md-blocks/ado-runs-list-lag.md` block, which was loaded **whole, in every session, on every
> team machine**. As of 2026-09-06 it weighed **9,979 bytes** —27 % of the
> `CLAUDE.md`— and almost all of that weight was **explanation**: each rule dragged along its full
> diagnosis. The why of each rule lives here; the block keeps
> the rule. It is the same pruning done to the style block on 2026-09-03
> (`guides/response-style.md`), with the same criterion: **more normative text was never the
> answer**, and a rule you have to reread whole every session to apply one line is weight
> that is always paid and almost never used.
>
> **Before pruning again, read this**: what stayed in the block stayed on purpose. If a rule
> looks redundant to you, the failure mode it prevents is down here.

---

## 1 · A lagging listing does not prove the run does not exist (2026-08-20)

**What happens:** after a push to `main`, `az pipelines runs list` can keep not showing the commit's run
for more than 4 minutes. **Why it misleads:** the absence reads as "the trigger did not
fire", and a manual run queued at that point ends up DUPLICATED when the listing refreshes and the
real run shows up, running from the start.

The way to confirm the absence, in order:

1. **The bump gives the run away**: if `origin/main` has a `chore: bump version ... [skip ci]`
   AFTER your own commit, a run ALREADY ran or is running — do not queue anything.
2. **Try by id**: `az pipelines runs show --id <N>` with the ids following the last known
   run. It usually shows up before the listing does (that is how the run the listing does not show appears), but
   it also lags: if it does not show up, that does not prove anything either. A team dev reported on 2026-11-03 a
   run that took 8 minutes to show up by id. The figure is theirs: we did not measure it here.
3. **The pipeline UI** when in doubt, or wait ≥5 min from the push. Waiting is not proof: with
   a lag like the one in that report, 5 minutes may not be enough.

`manual` does not prove a person launched it either: the same dev reported a run that shows
`manual` although it started on its own. We did not measure that here either.

> ⚠️ **Pruning note (2026-09-06):** the block dragged along a tail about a rule specific
> to one repo (forcing the trigger with a commit that touches a `.cs`) that **is no longer
> true**: that rule was **retired on 2026-09-02** when the pipeline's `paths.include` was fixed
> (verified: a merge that touched only `tests/` triggered main's CI).
> The tail does not travel to the new block.

## 2 · `runs list` does not show what is QUEUED either (2026-09-04)

**What happens:** after canceling queued deployments, `az pipelines runs list` project by
project shows nothing, and the **agent pool Jobs** screen still has jobs
(measured: **17**, two running and fifteen waiting, from 13 different runs). **Why it misleads:**
the empty listing reads as **"clean queue"**, and that is taking as measured what was not measured.

`az pipelines runs list` answers per PROJECT and with lag; it is not the queue. The queue is asked
of the **agent pool**:

```bash
# los trabajos sin terminar del pool compartido (`<id>` = el de "Azure Pipelines" en tu organización)
GET https://dev.azure.com/<org>/_apis/distributedtask/pools/<id>/jobrequests?api-version=7.1
# → los que NO tienen finishTime son los que ocupan o esperan carril; `owner._links.self` lleva
#   a la corrida, y de ahí salen proyecto, rama y quién la pidió.
```

**And canceling does not empty the queue right away:** the run goes to `cancelling` and its jobs stay
listed for a while. Measure again before stating anything.

🔴 It is the same failure as the previous rule, from the other side: there it was *"I do not see it, so it did not
run"*; here it is *"I do not see it, so there is nothing"*. **A listing that does not cover what you are
stating is not evidence: it is not having looked.**

## 3 · Canceling the RUN does not take its job out of the queue (2026-09-04)

**What happens:** dozens of runs are canceled, all of them end up `completed/canceled`… and the
**agent pool Jobs** screen keeps showing their jobs (measured: 20).

**Why:** the run and its **job request** (`jobrequest`) in the agent pool are two
different objects. Canceling the run removes the job only if it is already assigned to an agent; if
it is **waiting for an agent**, the request is left orphaned in the queue and Azure cleans it up only after
some minutes. With the queue full, that looks exactly the same as "you canceled nothing".

**The way that does work** — delete the request, not the run:

```bash
# 1. los pedidos vivos del pool (los que NO tienen finishTime)
GET  https://dev.azure.com/<org>/_apis/distributedtask/pools/<pool>/jobrequests?api-version=7.1
# 2. cada uno se BORRA por su id (204 = salió). El lockToken viene en el propio pedido; si no
#    tiene, va el nulo 00000000-0000-0000-0000-000000000000
DELETE https://dev.azure.com/<org>/_apis/distributedtask/pools/<pool>/jobrequests/<requestId>?lockToken=<tok>&api-version=7.1
```

The request's `owner.name` is the build number and `owner._links.self` leads to the run: from there come
the project, the branch and who requested it, so you do not delete someone else's.

🔴 **And the order matters**: first turn off what produces (your own processes, the pull requests'
auto-complete), then delete the requests, and only then look. The other way around is sweeping with the
tap running.

## 4 · A watcher that RE-QUEUES is a run factory (2026-09-04)

**What happens:** a background watcher that, on seeing a pull request policy `rejected` or
`queued` with its build already finished, **queues it again** —meant to unstick the policy
that hangs— does not tell that case apart from a validation that really fails. If an external
service is degraded (for example, the npm advisories registry), the validations fail, the
watcher re-queues them, they fail again and get re-queued again, in several repos at once.
**Why it misleads:** whoever cancels runs by hand does not suspect **their own processes, which
create them again**, and believes the queue is under control. The signal: several runs of the same pipeline
on the SAME merge commit.

The block's three rules come from there:

1. **A watcher WARNS; it does not re-queue on its own.** Re-queuing is an action with effects —it creates a
   run, takes a lane, can end in a merge— and those are not taken by a loop every two
   minutes. Faced with a stuck policy, the watcher says *"pull request N has been stuck for X:
   its check points to build B, which finished fine Y ago"*, and a person decides. It is the same
   criterion as the nightly dependency review, which opens a pull request for someone to
   decide instead of fixing things on its own.
   If someone wires the re-queuing anyway, it goes with a ceiling and a reason: **only once per
   evaluation**, and **only** when the build the policy points to finished WELL (the case of the
   hung policy). If the build **failed**, never: it failed for a reason, and repeating it without reading why is
   amplifying the outage, not unsticking it.
2. **Before canceling anything, turn off what produces.**
3. **Every background process you leave running is part of the system.** Before stating why
   something happens, `ps aux` of your own. The cause can be you.

🔴 The criterion is the same one that puts a **time budget** on a script's retry: *a
retry has to help with a stumble, not amplify an outage*. It holds for the script and for
whoever operates it. **A rule written
for the code and not applied to your own conduct is not learned.**

## 5 · The empty result can be a command that FAILED (2026-09-04)

**What happens:** an `az` **fails** (for example: the project is not called `Acme`, it is called
`Acme Logistica`), the trailing `| sed` swallows the error and the output comes out empty — identical to
"there are none". **Why it misleads:** you state *"that repo has no open pull request"* without
having been able to ask, and you close a piece of work that had an open pull request you did not see.

It is the same defect as an empty folder listing read as "there is nothing" (with the error hidden
by `2>/dev/null`), one layer up. Since 2026-09-06 there is also a
check that watches for it on its own: `scripts/hooks/failed-query-notice.js` warns when a query to a
service came back empty with the exit code masked, and when an `az`'s `--project` does not
exist in the organization. It starts turned off: `TYCON_FAILED_QUERY_NOTICE=1` turns it on.

## 6 · `succeeded` speaks of STAGING, not PROD (2026-08-28)

In the team's pipelines the deploy to PROD sits behind a manual approval that is clicked
AFTER validating in staging — that is the normal flow, not an exception. If nobody approves it,
it expires (24h), ADO marks the stage `skipped` WITHOUT failing the build, and the overall result stays
`succeeded` having deployed only staging. Measured: two builds of the same pipeline, one
`canceled` and the other `succeeded` — same underlying fact, neither reached prod.

```bash
az devops invoke --area build --resource timeline \
  --route-parameters project=<proj> buildId=<N> --api-version 7.1 -o json
# → records con type=='Stage': listá los nombres y decidí por el/los stage(s) de despliegue a
#   producción REALES del pipeline — nunca por substring 'PROD' a secas (matchea NONPROD/PREPROD
#   y pierde 'Production'). Desplegado ⟺ ESE stage con result=='succeeded'; skipped/ausente = no.
```

A `skipped` there = it stayed in staging (what is expected until someone approves), not "it failed".

---

## What the six have in common

**An action with effects —queuing a run, committing a trigger, retrying, notifying a
client— is not fired by what a listing does NOT show: it is fired by positive evidence of the
real state.** A listing that is empty, old, of another scope or from a command that failed is *"I do not know"*,
never *"it does not exist"*.
