# Models of the possible orders and random tests

While planning a product story, the agent may suggest one of these two checks in the chat. It is a suggestion: it blocks
nothing, and without a yes from the person nothing is written or installed. In Spanish:
[formal-checks.md](formal-checks.md).

| The person says | What happens | When it helps |
|---|---|---|
| «hacé el modelo» (make the model) | A small TLA+ model that tries every order | Two things change the same data, and one order does harm |
| «sumá la prueba al azar» (add the random test) | A test that makes up hundreds of inputs | Money, dates, or a format that is written and read back |

## The model

An example: a message goes from sent to delivered, and from delivered to read. The "delivered" and "read" notices arrive
separately. If "delivered" arrives late, the message goes back from read to delivered. `MessageStatus.tla`:

```tla
---- MODULE MessageStatus ----
EXTENDS Naturals
CONSTANT OnlyForward
VARIABLE status              \* 1 sent, 2 delivered, 3 read
Init == status = 1
Arrive(n) == status' = IF OnlyForward /\ n < status THEN status ELSE n
Next == Arrive(2) \/ Arrive(3)
Spec == Init /\ [][Next]_status
NeverBack == [][status' >= status]_status
====
```

And `MessageStatus.cfg`, without the fix:

```
SPECIFICATION Spec
PROPERTY NeverBack
CONSTANT OnlyForward = FALSE
```

It finds the failure: `Action property NeverBack is violated`, with the order that causes it (1, 3, 2). With the fix,
`OnlyForward = TRUE`, it goes through every state and says `No error has been found`.

What the agent does:

1. It writes both files **in the run folder**, next to the plan. They go to the repo only if the person asks: a saved model
   that nobody runs again gets old.
2. It runs the model first as the story says and, if a failure shows up, again with the fix: it changes that
   value in the `.cfg`.
3. It reports the result in two lines: which order fails and what changes in the plan. If the first run does not fail, it
   says «el modelo no mostró la falla que sugerí» (the model did not show the failure I suggested): the order may be
   harmless, or the model may be badly written.

A yes that comes after the plan was approved does not change it. If the model finds a failure, the agent tells the person,
who decides. A model checks the idea, not the code: a badly written one gives false comfort.

### What you need

Java 11 or later (`java -version`) and `tla2tools-1.7.4.jar` in `~/.tycon/tools/`. The harness installer adds neither. A jar
of another version already there is left alone.

- **Java on a Mac**: `brew install --cask temurin`
- **Java on Windows**: `winget install --id EclipseAdoptium.Temurin.21.JDK -e`
- **The jar**, on a Mac or in Git Bash on Windows, if it is not there yet. A harness test holds the official address:

```bash
MODEL_TEST=~/.claude/tycon-harness/scripts/tests/signature-model.test.sh
mkdir -p ~/.tycon/tools
curl -fL -o ~/.tycon/tools/tla2tools-1.7.4.jar "$(sed -n 's/^JAR_URL="\(.*\)"$/\1/p' "$MODEL_TEST")"
shasum -a 256 ~/.tycon/tools/tla2tools-1.7.4.jar   # in Git Bash: sha256sum
```

It must give `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`. If it gives anything else, delete that
file and do not use it. Check the hash before every run, also if the jar was already there.

To run it, from the folder of the model:

```bash
java -cp ~/.tycon/tools/tla2tools-1.7.4.jar tlc2.TLC -metadir "$(mktemp -d)" -config MessageStatus.cfg MessageStatus.tla
```

If Java is missing, the agent does not install it. It says «No pude correr el modelo: falta Java 11 o más» (it could not
run the model: Java 11 or later is missing), gives the install command, and goes on. The model stays written and the
plan does not change. If the jar is missing, or the run ends with neither of the two results above, it also says «No
pude correr el modelo», with the reason. It never counts it as done.

## The random test

With the yes, the plan gets the test and, if missing, the library. A new library changes the dependency file, so a person
approves that plan. A plan already approved is left alone: the test goes in a separate change.

**React/TS**: `npm install --save-dev fast-check@4`. Version 5 needs Node 22.12 or later.

```ts
test('installments add up to the total', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 10_000_000 }), fc.integer({ min: 1, max: 36 }), (cents, count) =>
    installments(cents, count).reduce((a, b) => a + b, 0) === cents), { seed: 42 });
});
```

**.NET**: `dotnet add package FsCheck.Xunit --version "3.*"`, in the test project. It needs xunit 2.

```csharp
[Property(Replay = "42,43")]
public bool Installments_add_up(PositiveInt cents, PositiveInt count) =>
    Installments.Split(cents.Get, count.Get).Sum() == cents.Get;
```

If each installment is rounded on its own, both libraries find the same case: 1 cent in 2 installments.

Three rules:

1. **The seed is written in the test** (`seed`, `Replay`): CI always runs the same inputs.
2. **Real randomness, only by hand**: take the seed out, run it, and do not save that change.
3. **Every red stays as a fixed test**, with the inputs that failed, next to the random test.
