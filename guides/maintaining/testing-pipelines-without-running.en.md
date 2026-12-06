# Testing a pipeline without running it — the three tools and what each one buys

In Spanish: [testing-pipelines-without-running.md](testing-pipelines-without-running.md).

**Why.** Testing a pipeline by really running it is slow: with pull requests queued and few
lanes for the whole organization, each test waits its turn. There are faster ways, and they do not
have to be invented: they already exist. What follows is what there is,
measured, with what each thing does **not** cover — which is the part that matters.

## The pyramid

| Tool | What it answers | Takes | What it does NOT cover |
|---|---|---|---|
| **Azure preview** | Is the YAML valid for Azure? | ~1 s | Expressions: a badly written condition PASSES |
| **Local runner** | Which stage runs and which is skipped? | seconds | External services, artifacts between runs, approvals |
| **Cases with fake answers** | Does a script's logic fail well? | seconds | The wiring: that the pipeline really calls it |
| **Real run** | Everything else | minutes, queued | — |

The rule that comes out of this: **one real run at the end, to confirm** — not ten to discover.

## 1 · Preview (`integrations/azure-devops/scripts/validate-pipeline-in-ado.sh`)

Azure accepts a "run in preview mode": it takes a YAML —**even one that is not
committed**— validates it and returns the final expanded YAML, with run identifier `-1`. It does not
run and **does not consume one of the two lanes**.

Measured, one case per class: it catches badly indented YAML, a duplicated key, a task that does not exist, a
`dependsOn` to a nonexistent stage and a template that is not in the repo. A 1200-line
pipeline: **1 second**.

🔴 **It does not catch expressions**: `succeededd()` with two "d"s passes the preview, because
expressions are evaluated at runtime. This validates the skeleton, not the behavior.

## 2 · Local runner (`Runner.Client`, from the community)

`dotnet tool install --global Runner.Client`, and then:

```bash
Runner.Client --event azpipelines -W azure-pipelines.yml            # only evaluates conditions
Runner.Client --event azpipelines -W azure-pipelines.yml -P ubuntu-latest=-   # runs on your machine
```

🔴 **The mapping to run locally is `-P ubuntu-latest=-`** (a single dash), not
`-self-hosted` as in GitHub Actions: measured on 2026-09-04, with `-self-hosted` the embedded agent
starts but no job picks it up —*"No agent is registered for the requested capabilities:
[self-hosted]"*— and each job ends `Failed` as if there were no agent. With `-` the steps run.

It is [runner.server](https://github.com/ChristopherHX/runner.server), **unofficial** and declared
experimental over "a subset" of Azure Pipelines. The subset includes exactly what no
other tool covered: **it evaluates the conditions and decides what runs and what is skipped**, printing
the evaluation step by step.

Measured against the day's real defect —a step that commits to the main branch without requiring that what came
before went well— it reproduced it exactly: the step without the clause **ran** with the
build in red, and the one that has it was skipped. And run against a real pipeline of the team, it
evaluated the stage conditions with the real results of each dependency and chained the
skips correctly.

🔴 **What it does not do**: without an agent it does not run the steps (it only evaluates stage and job conditions);
with `-P ubuntu-latest=-` it runs them **on your machine**, so everything that depends on the environment of the
Azure agent —artifacts from another run, service connections, environment approvals— fails
or is skipped. It is good for the **cut-off logic**, not for the deployment.

🔴 **And without an agent it only gets as far as the first stage that has steps** (measured on URUTAU,
2026-09-04): a job without an agent to run it ends `Failed`, and everything that depends on it is
skipped **in cascade**. Simulating `main` it opened `TraerArnes` and `Pruebas` and skipped `Build` and `Deploy`
— not because their condition is wrong, but because `Pruebas` (tests) "failed". In other words: without an agent it checks the
conditions of the stages that do not depend on a previous success (what opens on a PR and what on `main`);
for a `Deploy` condition the previous ones have to **finish well**, and that is a copy
of the YAML with the steps emptied, run with `-P ubuntu-latest=-`. That copy is made by
`scripts/ci/stub-pipeline-steps.js`: it keeps stages, jobs, `dependsOn`, conditions, each step's
`name` and the variables it published (with value `true`, or the one passed with
`--output`), and replaces each step with an `echo`; with `--fail <regex>` a step fails on purpose,
to see that it cuts what it has to cut (tests in red → the `Build` does not build). Measured over
the team's 12 pipelines on the night of 2026-09-04: the whole `main` chain, the pull request one
and the cut-off one are evaluated in ~35 seconds per scenario, without touching Azure. Cases:
`scripts/tests/stub-pipeline-steps.test.sh`.

🔴 **Each run with `-P` leaves an orphaned `Agent.Listener`** (measured: 80 processes after
36 runs that night; the final `Stopped Runner` does not kill it). They break nothing, but they consume
memory and polling. After a batch:
`ps -axo pid,ppid,command | grep "Agent.Listener run" | awk '$2==1{print $1}' | xargs kill`.

## 3 · Cases with fake answers

The pattern the harness already uses: a fake `curl` is injected through PATH and the script believes it is talking to the
server. That way states a real run **cannot provoke at will** are tested: a
migration that fails, a database rollback, degraded mode, an activation that drops
halfway. A complete example: `deploy-plugin-template.test.sh` (now in the organization's private repo, against the team-profile template), 19 cases, all of them failures.

## What does NOT exist

There is no official Azure DevOps simulator. GitHub Actions has `act`; here there is no
Microsoft equivalent. The only thing that shortens the **real run** is an own agent: the organization already has
seven groups that are not Microsoft's, and a pipeline pointed at one of those does not compete for the two
shared lanes. That changes where the team's pipelines run: it is a decision, not a
tool.
