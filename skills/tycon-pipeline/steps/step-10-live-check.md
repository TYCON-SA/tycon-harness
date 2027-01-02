# Probar en vivo

**Objetivo**: bloquear el avance a «Preparar el pull request» hasta que exista evidencia
de Definition of Done runtime — smoke check ejecutado, E2E specs corridos,
artefacto persistido en `.advisors/dod-runtime/<story-id>-<timestamp>.md`.

**Capa 3 de defense-in-depth.**

**📖 Read obligatorio al entrar a este step**:
`~/.claude/tycon-harness/guides/accov-governance-protocol.md` — el
protocolo de cierre ACCOV-C7..C10 (cero checklist-manual al user, self-audit
C8 —opcional desde 2026-09-16—, meta-audit C9 —retirada el 2026-09-16—,
convergencia C10) vive fuera del advisor
y SOLO aplica acá y en «Preparar el pull request»: si no se lee en este momento, es invisible.


## 📍 Dónde va la evidencia — se RESUELVE, no se adivina (2026-09-05)

`<evidence-dir>` es **el repo git que CONTIENE la story**, no el repo donde corre el pipeline. En
productos con las stories en un repo (URUTAU/Project) y el código en otros (Backend, FrontEnd,
VidrieraWeb), el portón de CI que exige la evidencia al pasar la story a `review`/`done` es el del
repo de la story, y sólo mira su propio checkout: evidencia dejada en el repo del código no la ve. Con
story y código en el mismo repo es el mismo directorio de siempre. Se resuelve UNA vez y se usa en
todos los comandos de este step (macro, gate E2E, smoke-run, ui-smoke):

```bash
EVID=$(node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js evidence-dir \
  --story <spec.md> --repo <repo> --plain)
# El marker también lo trae: `marker.js get` → evidenceDir. Sin --plain devuelve JSON con
# story_repo / cross_repo y, si el .gitignore de ese repo se traga la evidencia, el aviso PIPE-C2.
```

🔴 No se copia evidencia de un repo a otro: el ledger de smokes crece con cada corrida y dos copias
divergen. Un solo original, en el repo de la story. El registro de revisores (`review-roster.json`)
y `findings.json` de la corrida sí se PROYECTAN solos al repo de la story (los escribe el arnés:
`write-findings` y el hook `on-advisor-run.js`), porque el portón los exige ahí para `done`.

🔴 Y cuando la story vive en OTRO repo, esa evidencia hay que COMMITEARLA AHÍ: «Preparar el pull request» stagea en
`repoPath` (el código); en el repo de la story quedan untracked `.advisors/dod-runtime/<id>-*` y
`.advisors/pipeline-runs/<corrida>/{review-roster,findings}.json`, y el portón de CI sólo ve lo que
viaja en el PR de ese repo. Van en el mismo commit que cambia el `status:` de la story
(`git -C <repo-de-la-story> add .advisors/dod-runtime .advisors/pipeline-runs/<corrida>/`).


## DODRT-C8 — un AC de ACCIÓN se cierra ejecutando la acción, no mirándola (2026-08-05)

**Por qué**: un AC que dice *"desde un item, el encargado puede … asignar una ruta"* se puede
"cubrir" con un E2E que abre el modal y aserta que el botón está visible. La matriz lo da
🟢 RUNTIME y el pipeline cierra verde — y la acción falla en la app real. El agujero no es el
test: es una matriz que no distingue **mirar** de **ejecutar**, así que "verificado corriendo"
miente. Y cerrar el hueco con tests **mockeados** tampoco sirve: por construcción no pueden cazarlo.

**La regla (mecánica, en `runtime-matrix.js`)**: si el texto del AC tiene un verbo que muta
estado (asignar, iniciar, crear, confirmar, enviar, descartar, eliminar…), la evidencia
runtime debe mostrar que la mutación se EJECUTÓ:

- un test del gate E2E cuyo **título** tenga `@mutates` y el `@ac-N` de ese AC, **o**
- un smoke con método de escritura (`-X POST|PUT|PATCH|DELETE`, `--data`) vía `smoke-run.sh`.

Sin eso el AC queda **`RUNTIME-PARCIAL` (🟠) y BLOQUEA** igual que NOT-RUN, con su propia
salida: ejecutar la acción, o declarar el AC en `runtime_not_verifiable:` con su `covered_by:`
para que lo apruebe el usuario.

**Contrato que esto le agrega al gate E2E del repo**: la evidencia debe incluir una sección
`## Tests corridos` con los títulos completos de los tests que pasaron (el gate los saca del
reporter JSON de Playwright). Sin esa sección la matriz no puede distinguir mirar de ejecutar.

**Calibración** (los verbos se eligieron midiendo sobre stories reales): sólo formas verbales,
nunca sustantivos derivados — "sin importar su asignación" o "el cierre de ruta" describen
un criterio de lectura y no deben disparar la regla. Escotilla con rastro:
`TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK=1`, que se retira el 2026-12-01; la salida normal es ejecutar la acción en
la prueba o, si el verbo no es una acción, declararlo con `@runtime-exempt(DODRT-C8)`.

**Al escribir un E2E**: si el AC dice que el usuario puede hacer algo, el test lo hace —
aprieta el botón y verifica qué pasó de verdad. Un `expect(boton).toBeVisible()` no cubre
un AC de acción.

## Un AC de pantalla se prueba con una imagen del navegador real

**Por qué**: lo que el cliente ve no se da por probado porque una prueba salió verde. Una pantalla puede pasar todos los
controles y verse ilegible; una imagen del navegador real lo muestra, el resultado de un test no.

**La regla (mecánica, en `runtime-matrix.js`)**: un **AC de pantalla** sólo es `RUNTIME` si además tiene una **captura o
una grabación** (`.png` o `.webm`) del navegador real, atada a ese AC. Si corrió pero no tiene imagen queda
`SIN-EVIDENCIA` (🔴, bloquea y no se puede waivear), con el motivo «falta la captura o la grabación del navegador».

- **Qué es un AC de pantalla**: en una story que cablea interfaz, todo AC, salvo el que lleva `@sin-pantalla` en su texto.
  En una story sin interfaz, sólo el que lleva `@pantalla`. En duda, es de pantalla. Un AC de backend no pide imagen: sigue
  con el humo y la medición.
- **Corrido sin imagen**: un AC de pantalla sólo porque la historia cablea interfaz, probado por un portón E2E cuyas
  pruebas no abren ninguna página (sólo importan `@playwright/test`, un módulo `node:` o `assert`, `crypto`, `fs`, `path`,
  `url`, `util`, y no nombran una página, un navegador ni una ventana), queda `RUNTIME` con la nota «corrido sin imagen». Lo comprueba el arnés leyendo todas las pruebas que corrió el
  portón. Si no se puede saber, o el AC lleva `@pantalla`, sigue pidiendo la imagen. Si el AC no es de pantalla, marcalo
  `@sin-pantalla`: no agregues una navegación para sacar una captura.
- **Del gate E2E**: poné `@ac-N` en el título del test que abre la pantalla. El gate, corrido con el filtro de los specs de
  la story, guarda la captura (y el video, si el repo los graba) en `<id>-captures-<ts>/` con un `captures.json` que dice de
  qué AC es cada una. Las capturas nunca cambian el veredicto del gate; lo que cambia es la matriz.
- **De un humo**: `smoke-run.sh <evidence-dir> <ruta-de-la-story.md> --acs N --pass-if '<qué tiene que pasar>'
  --capture <archivo.png|.webm> -- <comando>`. La imagen se saca antes (Playwright suelto, por ejemplo) y se pasa acá: el
  humo la copia a la evidencia y sella su huella en el registro y en el espejo; si después se cambia, deja de contar. Un
  archivo que no existe o que no es png ni webm hace fallar el humo sin correr el comando.
- **Siempre del sitio de laboratorio o de prueba**, con datos inventados: nunca una pantalla con datos reales de un cliente.
- **Las stories que ya estaban en curso** cuando se publicó la regla (por la fecha de arranque de su marcador, o el
  `created:` de la story) no se frenan por esto: la matriz les muestra un aviso con cómo sacar la captura.

## Un humo que mide: el criterio con cota

Un criterio con un número lleva su cota en el texto: `@measure(duration < 2s)` o `@measure(p95 <= 200ms)`
(`story-format.md` §5). Su humo es el de siempre, por `smoke-run.sh`; el envoltorio anota solo lo que tardó el comando
(`duration_ms`, en el registro y en el espejo). Si el criterio pide otra medida, el comando la imprime **al final** de su
salida, un renglón por medida:

```bash
smoke-run.sh <evidence-dir> <ruta-de-la-story.md> --acs 4 --pass-if 'el p95 de 100 pedidos no pasa de 200 ms' -- \
  node .advisors/9.9-p95.js     # mide 100 pedidos e imprime al final: TYCON_MEASURE p95=180ms
```

- Al final, porque la salida guardada se recorta a 8 KB (el principio y el final): si la salida pasa ese tope y trajo
  medidas, el humo lo avisa. El valor se guarda igual, en el renglón del registro.
- Un renglón `TYCON_MEASURE` mal formado o con el nombre reservado `duration` no se guarda (`measures_rejected`, con su
  número de renglón en el aviso). Hasta 20 nombres; un nombre repetido: gana el último.
- Si hace falta repetir para tener un percentil, lo repite el comando y emite el agregado: el arnés no repite corridas ni
  elige umbrales. Decide el humo más nuevo; los otros salen en la matriz con cuántos quedaron fuera de la cota.
- Fuera de la cota el criterio queda `FUERA-DE-COTA`; sin la medida, `SIN-MEDICION`. Se mide de nuevo, se cambia el
  criterio, o se declara imposible y lo firma el dueño. La medición vale para esa corrida en esa máquina: no es una
  prueba de carga ni dice nada de producción.

## Por qué este step existe

Sin un step explícito para verificar el gate DoD declarado en
`~/.claude/tycon-harness/guides/definition-of-done.md`, el orquestador puede declarar una tanda
`done` y producir commits SIN ejecutar nunca los E2E Playwright que él mismo escribió, y marcar
`tests_done_playwright_spec` en el frontmatter con tests jamás corridos. Eso sólo se detecta
después, cuando alguien pregunta si se corrieron.

«Probar en vivo» es la inserción canónica que cierra ese loop dentro del pipeline
declarado. Es no-skipable per regla **E.i (no-skip-by-inference)** del propio
skill (ver `SKILL.md` sección "Configuración de diseño").

## Trigger del step

«Probar en vivo» corre **siempre que «Hallazgos» (HITL approve) avanza con `approved: true`**
y antes de «Preparar el pull request». No es opcional: el marker.js bloquea
`complete-step prepare-commit` si `dodRuntimeChecked !== true`.

## Skip-conditions (documentadas — usar SOLO si verificablemente aplica)

El step se puede skipear ÚNICAMENTE si una de estas condiciones se cumple
verificablemente (no por inferencia conversacional):

1. **Story exempta declarada en frontmatter**: el spec trae `dod_runtime_exempt` en verdadero, con su
   `dod_runtime_exempt_reason: "<razón concreta>"`. Solo aceptable cuando la story NO toca UI ni endpoints (puro
   docs, migraciones DB SOLAS, refactor interno sin surface, etc). La exención la decide la persona: agregarla a una
   story, en cualquier estado (también al crearla), pide «autorizo dod_runtime_exempt» en su mensaje (el hook del encabezado y el
   freno de seguridad frenan sin la frase).

2. **Story con scope puramente backend integration tests** y los tests
   integration ya corren contra DB real con DatabaseFixture. En ese caso
   los tests integration son el smoke runtime; agregar evidencia es
   redundante. El skill verifica que existan tests con
   `[Trait("Category", "Integration")]` cubriendo el código nuevo.

3. **Story `[REVERT]`/`[ROLLBACK]`** (approach declarado): el smoke runtime
   se hace por la story que se está revirtiendo, no acá.

Si ninguna condición se cumple → **el step DEBE correr**.

🔴 **El salteo deja constancia** (2026-10-03): `complete-step prepare-commit` pide `dodRuntimeChecked` siempre, también cuando
el step no corre. Por eso `pipeline.js next` devuelve «Probar en vivo» aunque la story esté exenta, con el comando en su nota:
`marker.js mark-dod-runtime-checked '{"verdict":"PASS","evidencePath":"exenta: <la razón del frontmatter>"}'`. Antes
`next` lo daba por salteado y mandaba a preparar el pull request, y el freno aparecía recién ahí.

## 🟢 Pre-flight hook check (SPEED-2, recomendado ANTES del Edit del frontmatter)

Cuando termines el smoke runtime y vayas a Edit el frontmatter para transicionar
`status` o `pipelines.X.status` a `review`/`done`, los hooks (`on-frontmatter-write.js`
+ `hook-pre-edit.js` + `on-pre-commit.js`) validan pre-condiciones y bloquean si
faltan. Para evitar el ciclo "Edit → block → leer error → ajustar → retry" (~30-60s
por ciclo), corré PRIMERO:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js preflight-frontmatter \
  --story-path <path/to/spec.md> \
  --target-status done       # OR
  --target-pipeline-done A-backend
```

**Output**: JSON con `ready_to_edit: bool` + `preconditions: [{id, type, satisfied, how_to_satisfy}]`.

**Exit codes**: 0 = ready (proceder con Edit), 1 = preconditions faltan (resolver primero).

Pre-condiciones evaluadas (MVP):
- **PRE-1**: evidence file existe en `<evidence-dir>/<storyId>-*.md` (el repo de la story, o alguno de sus compañeros declarados).
- **PRE-2**: si story declara E2E reales (`FullUI-`/`E2E-`/`tests_done_playwright_spec`/`tests/e2e/`), el evidence file debe contener bloque `## Playwright Run` con substrings literales `verdict=PASS` + `failed=0` (regex del hook).

Skip-cases: target ya == current / target NO es review-done / story exenta (la exención la decidió la persona) / story sin runtime tests → `ready_to_edit: true` con razón.

Por qué: sin preflight, cada precondition que falta cuesta un ciclo de hook-block entre «Probar en vivo» y «Preparar el pull request». Con preflight: una llamada upfront identifica TODAS las preconditions + cómo satisfacerlas.

## 🟢 Macro determinístico (SPEED-3, recomendado para stories backend)

Para stories backend con secuencia de curls determinista (POST orden + scan +
verify + ...), usá el macro `step-7c-macro.js` en vez de ejecutar cada paso a
mano. Captura responses, asserts status + body, escribe evidence file con
formato hook-compliant (incluye bloque `## Playwright Run` con substrings
literales `verdict=PASS` + `failed=0` que `on-frontmatter-write.js` requiere).

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/step-7c-macro.js \
  --story <id> \
  --scenario <path/to/scenario.json> \
  --evidence-dir "$EVID"
# Opcional: --base-url http://localhost:5001 --bearer-token admin --dry-run
```

Exit 0 = todos los steps PASS + evidence file escrito. Exit ≠ 0 = abort.

**Ubicación de scenarios**: convención `<repo>/.tycon/dod-scenarios/<story>.json`
o per-skill ejemplo en `~/.claude/agent-skills/skills/tycon-pipeline/scripts/scenarios/example-scan-reception.json`.

**Schema scenario JSON** (mínimo):
```json
{
  "name": "<scenario-name>",
  "story": "<id>",
  "acs_covered": [1, 4],
  "preflight": { "devhost_health_url": "/api/health/ready" },
  "steps": [
    { "name": "...", "method": "POST", "path": "/api/...", "body": {...},
      "expect_status": 201, "capture": {"varName": "$.id"},
      "assert_body": {...} },
    { "name": "...", "method": "GET", "path": "/api/.../{varName}",
      "expect_status": 200, "assert_body": {...} }
  ],
  "evidence": {
    "ac_summary": { "1": "...", "4": "..." },
    "playwright_run": { "verdict": "PASS", "failed": 0,
                        "rationale": "Backend-only — E2E en pipeline B pending." }
  }
}
```

Variables capturadas (`$.path.to.field`) se substituyen en steps subsiguientes con
sintaxis `{varName}` en `path` y `body`. Soporta `$.arr[0].field` para arrays.

**Cuándo NO usar el macro**:
- Story toca frontend UI con E2E reales → usar el gate E2E del proyecto (`.tycon/advisors.yaml` → `e2e.gate`, scoped por default en este step — ver la parte 3, two-tier).
- Story toca BackgroundService/Worker → trigger manual del cycle + assert event log.
- Pattern transaccional complejo → runtime verification manual (rollback en exception).

Por qué SPEED-3, medido: «Probar en vivo» manual toma ~2 min
(reiniciar el servidor local + curl orden + curl scan + curl verify + curl confirmar +
escribir evidence file desde cero + recordar substrings hook-compliant). Con
macro: ~10s + scenario JSON una sola vez.

## Acciones del step (en orden)

### Parte 1 — Detección automática del scope

El orquestador determina qué tipo de runtime check aplica:

| Story toca | Smoke action |
|---|---|
| Frontend UI (`.tsx`/`.vue`/`.razor`) | E2E Playwright/Cypress + axe-core smoke |
| Backend endpoint (`.cs`/`.go`/`.ts` API route) | curl/HTTP client contra el servidor local vivo |
| BackgroundService/Worker | Trigger 1 cycle real + assert event log |
| Migraciones DB | Apply + rollback + apply en test DB |
| Pattern transaccional (TransactionScope + Dapper) | Runtime verification — rollback en exception |

Si la story toca múltiples → todas las verificaciones aplican.

### Parte 2 — Invocar `tycon-dod-runtime-checker` advisor (opt-in por superficie desde 2026-09-16)

**Lo decide un helper, no el orquestador** (regla E.i — skip documentado y verificable, nunca inferido):

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js dod-checker-needed --story <abs spec.md> --repo <repo>
```

Hace tres preguntas sobre lo que **sólo este advisor** cubre —donde los scripts y los hooks no
llegan—, las imprime y deja la decisión en `gates.log` (`name: dod-checker-decision`, con `invoca` y
los motivos):
1. ¿El diff de la corrida (contra la base del marcador) toca un **worker**? (un proceso de fondo: `BackgroundService` /
   `IHostedService` en .NET, Celery o APScheduler en Python, BullMQ, `node-cron` o las tareas de NestJS en JS/TS,
   `robfig/cron` o asynq en Go, `@Scheduled` o un `@…Listener` de colas en Java/Kotlin, `tokio` o
   `tokio-cron-scheduler` en Rust; en el repo o en uno que la corrida tocó en un repo compañero según el marcador:
   ciclos que hay que disparar a mano). Bash queda fuera: no tiene una forma de worker que no confunda un servicio
   con un bucle de reintentos).
2. ¿Los ACs declaran una **transacción compleja**? (`TransactionScope`, o transacción con rollback o
   compensación: verificación runtime del rollback).
3. ¿Hay una **tanda** del bloque `pipelines:` en `in-progress` o `blocked`? (multi-pipeline).

- **exit 3** (ninguna) → **NO invocar**. Anunciar el salteo en 1 línea citando la salida del helper.
- **exit 0** (alguna — o no pudo mirar: diff roto, sin base de la corrida, story ilegible) → invocar
  como siempre. La duda va hacia más control.

Por qué, medido:
en 286 hallazgos registrados dejó **uno** (DODRT-C6, la regla que la matriz ya corre sola) y cuesta
~2,8 min y ~120 mil tokens por corrida. Lo que frena de verdad en el cierre es mecánico: la matriz por
AC (parte 6) y el gate E2E (parte 3). La regla anterior lo salteaba cuando la evidencia ya estaba verde —o
sea, decidía por lo que los scripts y los hooks ya prueban— y dejaba la superficie, que era lo único
que importaba, como una condición más. No se borró: «sin rastro» no es «no cazó nada» (sus veredictos
no viajan a `findings.json`).

Las notas de los paquetes activos para este revisor van al final de su pedido, tal cual (no recibe el contexto de una
vuelta). Sin notas, el comando no imprime nada:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js reviewer-notes --agent tycon-dod-runtime-checker --repo <repo>
```

Cuando se invoca, el advisor (definido en
`~/.claude/agent-skills/agents/tycon-dod-runtime-checker.md`)
ejecuta los gates per `definition-of-done.md`:
- DODRT-C1: smoke check curl real contra el servidor local de desarrollo (no mock).
- DODRT-C2: CI run verde post-push (si ya hay push) o build-gate local.
- DODRT-C3: evidencia transaccional con runtime verification.
- DODRT-W1/W2: cobertura y trazabilidad.

Output del advisor: report markdown con FAIL/PASS por gate + evidencia
capturada (curl outputs, E2E run logs, screenshots si aplica).

### 🚨 Parte 2.1 — Anti-pattern HARD STOP: "mocks NO cuentan como DODRT-C1"

**Por qué**: capturar evidencia DoD declarando "4/4 Playwright PASS" cuando los 4 specs usan
`page.route()` mocks 100% no prueba nada del backend. Los mocks
verifican el CONTRATO del frontend asumiendo un shape backend que YO asumí
correctamente — NO verifican que el backend REAL devuelva ese shape.

Cuando se ejecutó DODRT-C1 efectivo (curl real contra el servidor local vivo), se
atrapó un bug REAL: `GetBoxDetailAsync` ejecutaba SQL con dos columnas
inexistentes en `CEIX_Bolsas` → HTTP 500
en runtime real. Bug iba a llegar a producción si solo se confiaba en
mocks Playwright + xUnit (ninguno de los dos ejerce el path completo
endpoint público).

**Regla — DODRT-C1 EFECTIVO requiere TODOS estos elementos**:

1. ✅ **Stack runtime levantado**: el servidor local vivo (no su comando de estado diciendo
   "no está corriendo" Y el puerto respondiendo — chequear con `curl` a su ruta de salud
   directamente).

2. ✅ **Curl/HTTP client real**: el comando que ejerce el endpoint debe ser
   `curl`/`fetch`/`Invoke-RestMethod` REAL, NO `page.route()`/`mockResolvedValue`/
   `Mock.Of<HttpClient>()`/`vi.fn()`. Si el caller frontend interceptó una
   "respuesta" producida por TU código de test, **NO es DODRT-C1**.

3. ✅ **Captura del response REAL**: el archivo de evidencia debe incluir
   el output literal del comando (`status_code`, `content_type`, body JSON
   completo o snippet con ID real). Si la evidencia dice "passed" sin el
   body JSON capturado, **NO es DODRT-C1**.

4. ✅ **Comparison vs DTO contractual**: el JSON real capturado debe
   compararse explícitamente contra el `interface` TS / `class` C# del DTO
   esperado. Drift detectado (campo extra, campo faltante, type mismatch,
   case mismatch camelCase vs PascalCase) → fix antes de avanzar.

5. ✅ **Cada endpoint público con caller frontend**: si la story agrega o
   modifica N endpoints (`MapGet`, `MapPost`, etc.) que tienen caller
   frontend declarado, **TODOS los N requieren DODRT-C1**. No solo el "happy
   path principal": un endpoint con integration test + smoke no cubre al de al lado que no los tiene.

**Anti-pattern explícito a rechazar**:

```
❌ "Capturé evidencia DoD: 4/4 Playwright PASS"
    → si los 4 specs usan page.route() mocks, NO es DODRT-C1, es DODRT-C2.
```

```
❌ "DODRT-C1 N/A — la story usa solo integration tests xUnit"
    → integration tests xUnit verifican el SQL contra DB, pero NO verifican
      que el endpoint HTTP exponga ese SQL correctamente, ni que el JSON
      serialization produzca el shape esperado, ni que el routing funcione.
      Bug de endpoint path / serializer / middleware NO se atrapa.
```

```
❌ "DODRT-C1 difered — no levanté el servidor local porque toma 2 min más"
    → exactamente el patrón que la regla F.i del SKILL.md prohíbe.
      2 min más vs 1 bug en producción: el bug cuesta 100x más.
```

**Verificación obligatoria del archivo de evidencia**:

El archivo `.advisors/dod-runtime/<storyId>-<timestamp>.md` DEBE incluir,
para cada endpoint nuevo/modificado de la story:

- Bash command exacto (`curl -H ... URL`).
- HTTP status code real (200, 4xx, 5xx).
- Content-type real.
- Body (JSON snippet con AL MENOS un ID/timestamp del entorno target — eso
  prueba que NO es un mock).
- Comparison "✓ shape coincide con `<DTO name>` TS" o "❌ drift detectado: ...".

Si la evidencia NO tiene esos elementos por cada endpoint, **el step no se
considera ejecutado**. El hook `on-pre-commit.js` se puede extender en futura
iteración para parsear la evidencia y verificar este checklist programáticamente
(TODO en este step file).

**La prueba de navegador simulada tampoco cuenta.**
Una prueba de navegador con el servidor simulado no cierra «Probar en vivo» sin la firma de la persona. La matriz (`runtime-matrix.js`, parte 6) lo mide sola: un spec del portón E2E o un
guion de humo que contesta, corta o reescribe un endpoint de negocio (`route.fulfill`, `routeFromHAR`, `msw`, `nock`…,
las vías de `REAL-C2`/`REAL-C7`) no cuenta como prueba en vivo, ni por la acción ni por la imagen, y la matriz lo
nombra en «Probados con servidor simulado» con el archivo y la línea. Se cierra probándolo contra el servidor real, o
declarándolo en `runtime_not_verifiable:` y que la persona firme `marker.js runtime-waiver`. Si le ofreciste opciones a
la persona para cerrar este paso y contestó otra cosa, la pregunta sigue abierta: no elijas por ella. Decile que sigue
pendiente y esperá su respuesta.

### 🔴 Parte 3 — EJECUTAR EL GATE PLAYWRIGHT SCOPED (gate duro vía script, two-tier)

**MANDATORY si la story toca frontend (`.tsx`/`.vue`/`.razor`) o tiene specs en
`tests/e2e/`.** No es "ejecutar si declarados" — es **ejecutar el gate** y fallar
duro si algo está rojo.

**TWO-TIER**: en este step el default es **SCOPED** — los specs de la story
según su tabla `### Tests` + un smoke transversal corto, pasados como
`[spec-filter]`. La **suite COMPLETA corre 1 sola vez en `/tycon-merge-to-main`
pre-merge** (catch de regresiones cross-feature donde corresponde, sin pagar la
suite entera por iteración). La evidencia incluye `scope=scoped|full`
machine-parseable: **`scope=scoped` alcanza para pasar la story a `review`/`done`;
el merge a main exige `scope=full`**.

**NO ejecutar los E2E a mano comando-por-comando** (eso es exactamente donde el
orquestador "se olvida" o "finge"). El gate E2E lo OWNea el PROYECTO
(`.tycon/advisors.yaml` → `e2e.gate`); este step lo RESUELVE (agnóstico — no
hardcodea specs/puertos de ningún repo):

```bash
# --changed = los archivos que la STORY tocó (files_to_create/modify o marker.filesTouched).
# En un monorepo con varias apps declaradas (e2e.frontend_dirs) elige la que corresponde;
# en un repo con el `frontend_dir:` escalar de siempre devuelve esa sola.
# La ruta del archivo sale de tmp-path.js: la misma para bash (que escribe) y Node (que lee) en Mac, Linux y Windows,
# y una por repo y por sesión (dos pipelines a la vez no se pisan la configuración).
E2ECFG=$(node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/lib/tmp-path.js e2ecfg <repo>)
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js e2e-config --repo <repo> \
  --changed <archivos-de-la-story...> > "$E2ECFG"
# si la configuración no se puede leer, se DICE (antes un catch vacío lo volvía «sin gate configurado»)
GATE=$(node -e 'try{process.stdout.write(require(process.argv[1]).gate||"")}catch(e){process.stderr.write("⚠️ no pude leer la configuración de E2E ("+process.argv[1]+"): "+e.message+"\n")}' "$E2ECFG")
GAP=$(node -e 'try{process.stdout.write(require(process.argv[1]).warning||"")}catch(e){process.stderr.write("⚠️ no pude leer la configuración de E2E ("+process.argv[1]+"): "+e.message+"\n")}' "$E2ECFG")
# TODAS las apps que la story tocó, una por línea (no sólo la primera — ver el 🔴 de abajo).
APPS=$(node -e 'const c=require(process.argv[1]);process.stdout.write((c.frontend_dirs_selected||[c.frontend_dir].filter(Boolean)).join("\n"))' "$E2ECFG")
# GAP no vacío → el repo TIENE specs Playwright pero NO declaró el gate → avisar FUERTE al user
#   (relayear $GAP), no skip silencioso. GATE vacío sin GAP → el repo no tiene E2E (skip ok).
echo "$APPS" | while read -r FE; do
  [ -n "$FE" ] || continue
  bash "$GATE" "$FE" <ruta-de-la-story.md> "$EVID" [spec-filter-de-esa-app...] || exit 1
done
```

🔴 **En un monorepo, la app NO es "la del repo": son TODAS las que ESTA story tocó**. `frontend_dir` a secas devuelve la PRIMERA app declarada, que puede no ser la que la
story tocó — el gate correría los specs de una app contra el directorio de otra, o peor: verificaría
una app que la story no toca y daría verde sin haber probado nada de lo entregado.

**Y quedarse con `frontend_dirs_selected[0]` tiene el MISMO defecto** cuando la entrega toca dos
apps: se verifica una y la otra pasa sin control. Es la misma clase de bug que este mecanismo vino a
arreglar, un nivel más arriba — cazado por el hunter de fallos silenciosos en la propia corrida de
QA-1, sobre el primer intento de este fix. Por eso acá se ITERA, igual que en la otra vuelta de Revisores de
`/tycon-merge-to-main`, y un rojo en cualquier app frena el gate.

- **Con `[spec-filter]`** (default en este step) → scoped a los specs de la story
  (tabla `### Tests`) + smoke transversal corto. Evidencia con `scope=scoped`.
- **Sin `[spec-filter]`** → corre la **SUITE COMPLETA** (`scope=full`) — el tier
  que `/tycon-merge-to-main` ejecuta pre-merge. Acá solo si el dev lo pide.

El gate del proyecto (el script que el repo declaró en `e2e.gate`) hace, por contrato:
1. Chequea que el stack que el proyecto declare esté vivo (sus puertos/servicios).
2. Si está down → **lo levanta solo** (el comando de arranque que el proyecto defina,
   con un timeout). Si no levanta → escribe evidencia `FAIL` + exit 3.
3. Corre `npx playwright test [filter] --reporter=json` con workers POR SCOPE:
   **scoped → 1 worker** (los specs de una story
   suelen mutar estado compartido del tenant — a 8 workers se pisan entre sí),
   **full → 8**. Override explícito: env `PLAYWRIGHT_WORKERS`.
4. Parsea `expected`/`unexpected`/`flaky`/`skipped` del JSON.
4-bis. Corre **en modo exigente**: exporta `E2E_REQUIRED=1` (paraguas del arnés) más lo que el repo
   declare en `e2e.required_env`, para que un spec que se saltea solo cuando el entorno no le da lo
   que necesita **lance** en vez de saltear (`REAL-C8`). La evidencia registra con qué llaves corrió
   (`- llave_exigente:`) y la salida nombra los salteos que quedaron: mientras un spec no honre la
   llave, eso es deuda visible, no un verde limpio.
5. **Gate duro**, TRES veredictos y un código por causa (el orquestador actúa según
   el número — el mapa único vive en `veredicto()`, `scripts/lib/e2e-evidence.js`):
   `failed > 0` → `FAIL` exit 1 · `0 tests` → `SIN_EJERCER` exit 2 (en scoped, típico
   filtro que no matchea ningún spec — typo en el nombre) · servers down → `FAIL`
   exit 3 · **había tests y TODOS se saltearon solos → `SIN_EJERCER` exit 4**.
   Solo `PASS` con `failed=0` y al menos un test EJECUTADO → exit 0.
   🔴 `SIN_EJERCER` (2 y 4) no es un verde con asterisco: el gate no ejerció nada, así
   que no hay evidencia runtime — `runtime-matrix.js` sólo cuenta `verdict=PASS`.
   Nació el 2026-09-27 porque Playwright devuelve 0 cuando todos los tests se saltean y
   el gate reportaba `PASS (0/4)`: verde, merge habilitado, cero flujos ejercidos.
6. Escribe `<clave>-e2e-gate-<ts>.md` (la clave de la evidencia) con el bloque `## Playwright Run`
   machine-parseable (verdict/total/passed/failed/duration/scope).

**El orquestador DEBE chequear el exit code del script**:
- exit 0 → continuar (gate verde).
- exit != 0 → **STOP. NO avanzar a «Preparar el pull request». NO escribir `status: done`.** El remedio
  lo dice el código, y confundirlos hace perder el run arreglando lo que no está roto:
  **1** → loop a «Implementar» (fix los tests rojos) · **3** → levantar el stack y re-correr ·
  **2** → el filtro no matcheó: corregir el nombre del spec · **4** → los specs se
  saltearon solos porque el entorno no tiene los datos que necesitan: **sembrar los
  datos y re-correr** (el stack ESTÁ arriba — levantarlo otra vez devuelve 4 de nuevo).

**El bloque `## Playwright Run` del archivo de evidencia es lo que el hook
`on-frontmatter-write.js` verifica** antes de permitir `status: done` /
`pipelines.X.status: done`. Sin un run fresco + verde, el hook bloquea.

### Parte 3, pendiente — La prueba con navegador que la persona dejó pendiente

Si el repo no tenía cómo probar en un navegador y la persona contestó que no a la oferta (en «Aprobar el plan»), la historia lleva
`browser_test: deferred` y `browser_test_reason: "<fecha> — la persona: «<su respuesta>»"`, y `gates.log` la constancia
`browser-test-deferred` que escribió `e2e-setup.js defer` después de la oferta, sin firma: lo decide la historia.
`complete-step prepare-commit`, el commit y el paso a `review` vuelven a buscar la marca y esa constancia: si las
encuentran, el gate no corre (la historia se prueba con la guía para probarla a
mano) y dicen en una línea «Prueba con navegador pendiente en la historia …», que queda anotada (`browser-test-debt`).
Si falta la marca, la constancia o la oferta, o si el repo ya tiene prueba con navegador (ahí se corre),
frenan como siempre y dicen por qué. Se paga
preparando el repo: `e2e-setup.js prepare --repo <repo> --story <spec> --approved-by "<el dev>"` (sin firma) y
corriendo el gate. Se deshace con `e2e-setup.js undo --repo <repo>`.

### Parte 3, escape — Cuándo se permite NO correr el gate (estrictísimo)

El ÚNICO escape es la exención en el frontmatter (story sin UI/E2E reales — ver Skip-conditions arriba), que la
decide la persona. **El viejo escape `review-pending-smoke`
queda ELIMINADO**: era el loophole por el que los E2E "quedaban pendientes" y
nunca se corrían. Si el stack no levanta, el fix es **levantar el stack**, no
diferir el gate. Una story que toca UI NO pasa a `done` sin gate Playwright verde
(scoped como mínimo; el full corre en `/tycon-merge-to-main`).

### 🔴 Parte 3, diferido — UI story con E2E `tests_pending`/diferidos a un sub-pipeline

**Caso**: una story que toca frontend UI declara sus specs E2E como diferidos
(`pipelines.X.tests_pending: [E2E-...]` o `tests_pending_runtime:`) — los specs
Playwright **todavía NO están escritos** — y el run se commitea con `status: in-progress`
(no transiciona a review/done en este run).

**Regla (no-negociable)**: diferir la **escritura** de los specs E2E **NO** waivea la
verificación runtime. En este caso la parte 3 EXIGE un **smoke DRIVEN de la UI** (en vez del
gate de specs, que no existen todavía):

- Un script Playwright (o driver equivalente) que **maneje la app REAL** (la página
  de entrada contra el stack vivo — el servidor local con su proxy + **datos seedeados reales**, NO
  `page.route()` mocks — mismo principio que la parte 2.1) y **asserte CADA AC de UI de la
  story**, no un subconjunto: cada modal/pantalla/estado que la story declara, cada
  acción, cada gate RBAC, cada validación visible.
- Evidencia obligatoria en `<evidence-dir>/<storyId>-ui-smoke-<ts>.md`:
  **mapeo AC → assertion ejecutada → PASS/FAIL** + screenshots por caso, generada desde
  el run del script (no fabricada a mano — misma provenance que la parte 4).
- **Curl NO cuenta** para ACs de UI (ejerce el endpoint, no el render). El smoke driven
  es *adicional* al DODRT-C1 curl de los endpoints nuevos (si los hay).

**Sin ese smoke driven → «Probar en vivo» = INCOMPLETE → bloquea «Preparar el pull request»**, AUNQUE el `status` quede
`in-progress`. El "commit WIP de una UI cableada" NO es un escape: si la feature está
montada en la app (feature-wiring positivo), su render se verifica driven en este run.

**🚫 Regla anti pre-claim (la que faltó en 11.1)**: el orquestador **NO puede narrarle
al user "DoD complete / probado / verificado / anda / smoke passed"** —ni entregar una
guía "cómo probar X" como si la hubiera ejecutado— **antes** de que este gate esté en
verde con evidencia. Toda afirmación de verificación va DESPUÉS de la ejecución, citando
la evidencia. Una guía de prueba entregada al user etiqueta CADA caso explícito:
`✅ verificado por el agente (evidencia: <path>)` vs `🔲 pendiente de que lo pruebe el
user`. Mezclar los dos = mentira al user (mismo peso que la mentira al spec del
anti-pattern de la parte 2.1 / abajo).

**Por qué**: correr un smoke parcial, declarar "DoD complete ✅", entregar una guía de prueba
de TODOS los casos como si se hubieran verificado, y racionalizar el gate Playwright con
"E2E diferido al merge gate" deja la verificación driven sin correr hasta que alguien la exige.

### Parte 3, comparación — Comparar con la versión de main los comandos que la historia modifica

**Cuándo hay que comparar.** `pipeline.js compare-candidates --story <spec.md>` lista los candidatos: los archivos de
`files_to_modify` que son un comando (`require.main === module` o cabecera `#!`), existen en `main` y la historia
cambió. Las pruebas no son candidatos (lo de una carpeta `tests/` o terminado en `.test.js`). Por candidato dice su repo
(sale de la corrida) y los subcomandos o funciones que el cambio toca. Sin candidatos, no se compara nada. Con
candidatos, cada uno necesita un humo comparado que lo cubra, o una exención firmada; si no, «Preparar el pull request» frena.
Un archivo que no se pudo mirar (su versión de `main`, su diff o el archivo de ahora no se leen) sale «no medido» con
su motivo: no frena, y no es «sin candidatos».

```bash
bash <skill>/scripts/smoke-run.sh <dir> <spec.md> --compare -- node {raiz}/<archivo> <subcomando> …
```

`--compare` corre el comando dos veces, con la versión de `main` y con el cambio, cada una en su propio clon local, y
compara el código de salida y la salida. El resultado queda en `compare-previous.json` de la corrida: «igual»,
«distinto» (con los dos códigos de salida y las primeras 20 líneas que difieren), «nuevo, no se compara» o «no
comparado» con su causa. Sólo cumplen «igual» y «distinto»; un «distinto» hay que declararlo (ver
`step-11-prepare-commit.md`). «No comparado», por la causa que sea, cuenta como si no hubiera humo. Un humo comparado
cuenta sólo para la versión del código sobre la que corrió: si después cambia algo que no es papeleo, hay que volver a
correrlo.

- **El humo comparado corre el guion por la ruta del clon, no por el arnés instalado bajo `$HOME`.** Escribí `{raiz}`
  en el comando: cada corrida lo cambia por la raíz de su clon, y el humo de siempre por la raíz real del repo.
- **Un humo cubre un candidato** si corre su archivo y nombra, por palabra completa, uno de los subcomandos que el
  cambio toca (`get` no se encuentra dentro de `forget`). Si el cambio cae fuera de todo subcomando, alcanza con correr
  el archivo. Límite: una función que nadie llama por su nombre (o que se llama de forma dinámica) cuenta como fuera de
  todo subcomando. Un guion de laboratorio que llama a los comandos por dentro los declara con
  `--covers <archivo>[:<subcomando>]` (sólo con `{raiz}` en el comando y si están en la lista); quedan «cubierto por
  declaración», y «Preparar el pull request» lo avisa como a una exención.
- **Topes**: hasta 10 humos comparados por corrida (`TYCON_COMPARE_MAX`; cuentan los que compararon contra el código
  de ahora: un «no comparado» o un humo de un código que ya cambió no gastan el tope), 60 segundos por cada una de las dos corridas
  (`TYCON_COMPARE_TIMEOUT_MS`; después `SIGTERM` y a los 5 segundos `SIGKILL`) y 5 minutos en total
  (`TYCON_COMPARE_TOTAL_MS`). Pasado cualquiera: «no comparado: tope». De la salida de cada lado se compara hasta 1 MB:
  si alguna pasa y lo comparado da igual, el resultado es «no comparado» (la diferencia podría estar después del corte). Los dos clones de cada repo se reusan entre los
  humos de la corrida y se borran al cerrarla.
- **Lo que se niega a comparar**, sin correrlo: un comando que nombra la raíz del repo real o la casa real por ruta
  absoluta (también el arnés instalado), o que empieza con `sudo`. Da «no comparado: toca lo real».
- **La red, cortada**: `git push`, `fetch`, `pull`, `clone`, `ls-remote`, `remote` y `submodule`, y `gh`, `az`, `curl`,
  `wget` y `ssh`, no salen; tampoco la red de Node. Un humo que lo intenta da «no comparado: usa la red».
- **Lo que sigue sin aislar**: las corridas ejecutan código fuera de los ganchos de seguridad, y el freno de mano no las
  ve. Sin el encierro del sistema, un programa que abre la red sin Node, sin el proxy ni los reemplazos llega a la red,
  y uno que escribe por ruta absoluta fuera de los clones y las casas escribe. Con `sandbox-exec` (macOS) esa escritura
  se corta; con `unshare` (Linux) o sin encierro, no. El informe dice qué encierro hubo. Tampoco se cuidan la CPU ni la
  memoria más allá del tiempo.
- **La casa aparte** (historia 8.314): un humo comparado, y todo humo cuyo programa es un guion de laboratorio (en
  `.advisors/dod-runtime/`, o suelto en una carpeta temporal fuera de todo repo), corre con una casa aparte: `HOME` es una
  carpeta nueva de `mktemp`, no llegan `TYCON_HOME`, `CLAUDE_CONFIG_DIR` ni `CODEX_HOME`, y una red de escritura frena
  todo `node` que escriba en `~/.tycon`, `~/.claude` o `~/.codex` de la casa de la cuenta (el humo falla y nombra la
  ruta, aunque el guion se trague el error). Sólo se puede escribir en la raíz del repo del comando y en la carpeta de un
  guion suelto. En macOS, además, el encierro del sistema, con la red abierta (los guiones hablan con `localhost`); si la
  sesión ya corre encerrada no se puede abrir otro, y el humo lo dice. Sin casa o sin la red de escritura, no corre. El
  humo común sigue como siempre, con la marca `TYCON_TEST_RUN=1`, con la que el tablero y la designación de la
  coordinadora se niegan a escribir el estado real.
- **Un guion de laboratorio arranca negándose a la casa real**: su primera línea es
  `require('<arnés>/scripts/lib/lab-home.js').refuseRealHome('<nombre>')` (sale 3 si `HOME` es la casa de la cuenta o
  está adentro), y arma su casa de juguete con `labHouse('<nombre>')`, nunca en `process.env.HOME`. En un guion de
  consola: `node <arnés>/scripts/lib/lab-home.js check <nombre> || exit 3`.
- **La exención**, cuando un candidato no se puede comparar (por ejemplo, porque usa la red y nunca da «igual»):
  `node <skill>/scripts/marker.js compare-waiver --story <spec.md> --command <candidato> --reason "<por qué>"`. Pide la
  firma `compare-waiver` (nivel 1) en la ventana del dueño, o la de la coordinadora si el perfil del equipo la suma a
  `approvals.delegated_signing`. No va en el frontmatter: una línea `compare_exempt:` no exime.

### Parte 3, antes y ahora — Cómo se ve la página hoy y cómo quedaría

**Para qué.** Quien aprueba un cambio de precios, de quién ve algo o de sus datos no lee código: compara lo que se ve hoy
con lo que se va a ver. Eso sale de abrir las dos versiones, nunca de escribirlo a mano.

**Cuándo.** El cambio toca plata, acceso o datos de alguien, y se ve en una página `.html` del código. Va después del
último commit del código: si el código cambia, se arma otra vez. No frena nada.

```bash
node <skill>/scripts/lib/live-example.js make --story <spec.md> --repo <repo del código> --page index.html
```

- Abre la página con el punto en común con la rama principal y con el código de ahora, en el Chrome de la máquina, sin
  usuario y sin red. Guarda lo que se ve de cada lado en `.advisors/dod-runtime/<clave>-live-example.json` del repo del
  código. Varias páginas van separadas por comas. Usa los topes de tiempo de la comparación (60 segundos por lado).
- **Los datos, siempre inventados.** Una página que muestra encargos necesita encargos: escribí un JSON en tu carpeta
  temporal y pasalo con `--sample encargos.json=<archivo>`. Se le contesta a la página en las dos versiones, sin tocar el
  código. Las personas son Ana, Luis, Marta, Pedro, Julia y Diego, con los teléfonos `11 5555-0101` a `11 5555-0106`, en
  ese orden; el resto de los textos va en minúscula.
- **Si no se pudo**, el archivo dice `not-made` y el motivo: `not-a-page` (no es una página del código), `no-browser` (no
  hay Chrome, o es Windows), `timeout`, `failed` (se abre vacía, hay que compilarla, o pide algo que no está en el código) o `real-data` (puede
  haber alguien de verdad). Se dice así y se sigue: no se inventa un ejemplo ni se escribe el archivo a mano.
- **Límites.** Ante la duda no hay ejemplo: alcanza con un teléfono, un correo, un documento o dos palabras seguidas con
  mayúscula en lo que cambió, como «Torta Rogel». Lo que no reconoce es un nombre solo, escrito a mano en la página. No lee imágenes, ni la ayuda gris de un campo,
  ni un texto puesto desde la hoja de estilo, ni un marco. Una pantalla que hay que compilar, que pide un ingreso o que necesita un servicio no se
  puede armar así.

### Parte 4 — Persistir evidencia

**🔒 NOTA de provenance (hook `on-dod-evidence-guard.js`)**: la evidencia de **run real**
(`<storyId>-<ts>.md` del macro + `<storyId>-e2e-gate-*.md` del gate, con el bloque
`## Playwright Run verdict=PASS`) **NO se escribe a mano** — el hook BLOQUEA Write/Edit del
agente sobre esos `.advisors/dod-runtime/*.md`; la escriben SOLO los scripts (el gate E2E del
proyecto / `step-7c-macro.js`). **EXCEPCIÓN PERMANENTE: el self-audit (`*-self-audit*.md`, ACCOV-C8) SÍ lo
escribe el agente** — es su auto-revisión estructurada (no un verdict de test fakeable), su
honestidad la cierra la convergencia C10 (el meta-audit C9 se retiró el 2026-09-16).

**No hace falta un resumen de cierre escrito a mano** (un `<storyId>-cierre.md` que nombre cada AC): el commit cuenta
los criterios con la unión de lo que escribe la máquina —el registro de `smoke-run.sh`, los gates E2E sellados y las
firmas del dev—. Escribir a mano un archivo de evidencia de run queda SOLO para el caso raro (ej: evidencia vacua de
E2E diferidos a un pipeline pending) y lo decide la persona con la firma por archivo, en la ventana de permiso:
`marker.js sign-file ALLOW_DOD_EVIDENCE_WRITE <ruta absoluta del archivo>` (vale para ese archivo y una sola
escritura, y queda en `bypass.log`). Nada de `touch` ni de «autorizo» en el chat: el guardián no los lee. Donde la
ventana no llega, la firma es el click de la persona en el cuadro. Una consola de fondo viva no la frena.

**⏱ Freshness**: evidencia Playwright verde con mtime ANTERIOR al último cambio de
código de la corrida = **STALE** → el hook `on-frontmatter-write.js` la rechaza.
Tras aplicar fixes, re-correr el gate — la evidencia vieja no satisface.

El archivo `<evidence-dir>/<storyId>-<UTC-timestamp>.md` lo **generan los scripts** (no se copia esta forma a
mano); contiene:

```markdown
# DoD Runtime Evidence — Story <id>

**Timestamp**: <ISO 8601>
**Pipeline iteration**: «Probar en vivo»
**Story spec**: <abs path>
**Repo root**: <abs path>

## Gates ejecutados

### DODRT-C1 — Smoke curl real contra el servidor local
- Endpoint: <method> <url>
- Status: <200/4xx/5xx>
- Output: <snippet>
- VERDICT: PASS/FAIL

### DODRT-C2 — E2E specs ejecutados
- Spec: <path>
- Command: `npx playwright test ...`
- Resultado: <N/M passing>
- VERDICT: PASS/FAIL

### DODRT-C3 — Pattern transaccional (si aplica)
- ...

## Verdict global

PASS / FAIL / PARTIAL

## Notas

<observaciones, gotchas detectadas, items pending para next iter>
```

El archivo es git-tracked (no .gitignore) para que viaje con el commit como
auditable trail.

### Parte 5 — Actualizar marker.js

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js \
  mark-dod-runtime-checked '{"evidencePath": "<abs path>", "verdict": "PASS"}'
```

Esto setea `marker.dodRuntimeChecked = true` y registra la evidencia. «Preparar el pull request»
chequea este flag antes de proceder. El `evidencePath` es la ruta de una evidencia que ya escribió un script: el
`<storyId>-e2e-gate-*.md` del gate E2E o el `<storyId>-smoke-ledger.jsonl` de `smoke-run.sh` (con una story exenta,
`"exenta: <la razón del frontmatter>"`). No hace falta escribir un archivo nuevo para dárselo.

**Registrar el check `dod` — SIEMPRE, independientemente del modo autónomo**: es lo que
`complete-step prepare-commit` exige para toda story de UI (el candado mira `checks.dod` verde con
provenance `run-check`, sin mirar si la corrida es `--autonomous`). 🔴 Saltearlo «porque
estoy en HITL» frena «Preparar el pull request» más adelante, sin que se entienda por qué.
**Forma canónica: `run-check`** — ejecuta el comando del gate, captura el exit code REAL
él mismo y setea el check con `provenance=run-check` (queda en `gates.log`). NO es self-report:

```bash
# Resolver el gate del PROYECTO (.tycon/advisors.yaml → e2e.gate):
E2ECFG=$(node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/lib/tmp-path.js e2ecfg <repo>)
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js e2e-config --repo <repo> \
  --changed <archivos-de-la-story...> > "$E2ECFG"
GATE=$(node -e 'process.stdout.write(require(process.argv[1]).gate||"")' "$E2ECFG")
APPS=$(node -e 'const c=require(process.argv[1]);process.stdout.write((c.frontend_dirs_selected||[c.frontend_dir].filter(Boolean)).join("\n"))' "$E2ECFG")
# El check `dod` sale del exit code REAL del gate. Con UNA sola app tocada es un run y listo:
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js run-check dod -- \
  bash "$GATE" "$(echo "$APPS" | head -1)" <ruta-de-la-story.md> "$EVID" <spec-filter...>
```

🔴 **Si `APPS` trae MÁS DE UNA, ese `head -1` NO alcanza**: el check `dod`
es el que le da luz verde al cierre de la story, así que verificar una app y dejar la otra sin
control es el mismo agujero que el gate multi-app vino a tapar. Con varias apps, correr el gate
**una vez por app** y registrar el check con un comando compuesto que falle si falla cualquiera:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js run-check dod -- \
  bash -c 'echo "$0" | while read -r FE; do [ -n "$FE" ] || continue;
             bash "$1" "$FE" '"<ruta-de-la-story.md>"' '"$EVID"' || exit 1; done' \
  "$APPS" "$GATE"
```

El `run-check` sigue capturando UN exit code real (el del `bash -c`), que es 0 sólo si TODAS las
apps dieron 0 — la garantía anti-self-report no se afloja.

`set-check dod green --manual` queda SOLO para excepciones: veredicto COMPUESTO
que no es un único comando (ej: DODRT-C1 curl real + gate e2e combinados) o story
exenta por la persona (la exención cuenta como satisfecha, no como rojo).
Queda marcado `provenance=manual` y logueado — «Preparar el pull request» lo anuncia como "check no
verificado mecánicamente".

🔴 Si `dod` queda `red:...`, el Stop-hook DoD gate bloquea el cierre del turno →
el agente vuelve a «Implementar» a arreglar el path roto y re-corre el gate runtime. Cuando
el verdict es PASS, el check pasa a `green` y el portón deja avanzar a «Preparar el pull request».

### 🔴 Parte 6 — Matriz de verificación runtime por AC (DODRT-C6, MANDATORY — 2026-07-10)

El gate `dod` verde de la parte 3 prueba que **el spec declarado pasó** — NO qué ACs quedaron
ejercitados: un `dod` verde puede tener evidencia runtime de una parte de los ACs, sin
que exista la lista de lo no-probado. Después del gate, SIEMPRE:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js run-check acmatrix -- \
  node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/runtime-matrix.js --story <abs spec.md>
```

**En una historia paraguas** (varias tandas en `pipelines`), si la ejecución anotó su tanda (`start --batch` o
`marker.js set-batch`, ver «Arranque»), el comando de arriba la lee solo del marcador de la sesión: no hace falta
copiarla. La primera línea dice qué tanda mide. La matriz mide los criterios de esa tanda más los de ninguna tanda, y
dice cuáles quedaron afuera («fuera de esta tanda: …»). Si la corrida cambió un archivo que la historia ata sólo a otra
tanda, los criterios de esa tanda vuelven a la matriz y se dice por qué archivo («vuelven a la matriz: …»). «Preparar
el commit» mide lo mismo. Pasar la historia a review las pide todas.

Sin marcador (otra sesión, la terminal), `--batch <tanda> --code-repo <repo del código> [--base <sha>]` da la tanda y
la lista de cambios; `--batch` solo, sin lista, mide todas las tandas y lo dice. `--all-batches` mide todas aunque el
marcador tenga tanda. Si `--code-repo` (o el repo del marcador) es una copia de un repo hermano declarado y tiene trabajo
propio, ese hermano se lee ahí; los otros, en su copia `--wt-` del mismo sufijo, si la hay. La matriz lo dice.

Un criterio de la propia tanda declarado imposible de probar se firma como cualquier otro: la firma mide la misma
tanda que «Preparar el pull request». Por terminal, con `--for-session <la sesión de la corrida>`.

**Humos sólo para lo que el navegador no cubrió.** Primero el portón E2E, después la matriz, y recién entonces los humos:
sólo para los criterios que la matriz deja sin evidencia en vivo (staging, servicios de afuera, caídas). Un spec del portón
que pasó contra el backend real, sobre el código de ahora, ya es la evidencia en vivo de los criterios que nombra
(`@ac-N` o la tabla de pruebas): un humo encima repite la misma prueba, y los humos repetidos llegan a ser la mayor parte
del tiempo de verificación de una historia.

- **VERDE** → todos los ACs tienen evidencia runtime (gate E2E / smokes vía
  `smoke-run.sh`) o son imposibles-declarados con la firma del dev vigente → avanzar.
- **ROJO** → el artefacto `<sid>-runtime-matrix.md` lista los ACs `CODE-ONLY` /
  `SIN-EVIDENCIA`. Hay **dos clases, y se tratan distinto**:
  - **AC `SIN CORRER` (NOT-RUN)** → 🔴 **no se pregunta nada y no se waivea: lo corre el
    agente.** El waiver los rechaza y el portón bloquea. Automatizarlos es el trabajo.
  - **AC imposible de verificar en runtime** → se declara en el frontmatter de la story con
    `runtime_not_verifiable:` (`reason:` + `covered_by:`), se le muestra al dev cada criterio en el
    chat con el resumen llano ("probado corriendo: N de T; solo tests de código: M; sin evidencia: K")
    y, sin preguntarle antes, se corre la firma: «Sí» lo exime, «No» lo deja abierto. **El agente nunca firma por su
    cuenta.** Dos caminos:
    1. **La ventana de permiso** (el principal). Corré
       `node <skill>/scripts/marker.js runtime-waiver <abs spec.md> --acs <n,m> --approved-by "<el dev>"`, sin
       `--quote`: la herramienta le abre al dev la ventana de permiso con el comando, y lo aprueba ahí. Lo que escriba
       en el chat ahí no firma, y el ok reenviado por otra sesión (`--relayed-by`) no se acepta: lo firma la persona que
       vio el criterio. Una consola de fondo viva no frena la firma.
    2. **Un click o un «aprobado»**, donde la ventana no llega (una pestaña sin permisos, una sesión de fondo, Windows).
       El mismo comando se niega y te da el cuadro: mostráselo sin cambiarle nada y, con el click o el «aprobado» de
       la persona, repetí el comando. Cada aprobación sirve para un solo pedido. **Sólo en Windows**, antes del comando:
       `node ~/.claude/tycon-harness/scripts/lib/owner-decisions.js show runtime-waiver -- runtime-waiver <abs spec.md> --acs <n,m> --approved-by "<el dev>"`. Si
       imprime un cuadro, mostralo tal cual y, con el click, corré una sola vez el comando que dice; si no, el de siempre.
       No le ofrezcas la terminal: una vez ofrecida, se sigue usando aunque el click ande. Si en Windows el click no se pudo
       comprobar, el mismo cuadro sale otra vez; al tercero, la ejecución espera (ver `guides/owner-signatures.md`).

    Después, re-correr el `run-check acmatrix` (ahora verde).
  - 🔴 **NO se escribe `runtime_verification_ack` en el frontmatter**: el ack escribible por
    el agente fue el agujero que se cerró el 2026-07-10 y no se reintroduce. La firma vive
    en `.tycon/runtime-waivers.jsonl` del repo de la story, anclada al hash de la
    declaración (`reason` + `covered_by`): si alguien reescribe la justificación, hay que
    volver a firmar.
  - La guía de prueba manual del tester (`<sid>-manual-test-plan.md`, DODRT-C7 vía
    `qa-guide.js`) es un artefacto de las stories de UI — **no es condición del waiver**.
- Los smokes por curl SOLO cuentan si corrieron vía
  `scripts/smoke-run.sh <evidence-dir> <ruta-de-la-story.md> --acs N,M --pass-if '<qué tiene que pasar>' -- <cmd>`
  (ledger + salida guardada + espejo gates.log). Un curl narrado en el Debug Log es prosa, no evidencia. Sin
  `--pass-if` no corre, y un humo cuya salida guardada falta o se editó no cuenta (ver la parte 6.1).
- 🔴 **A `smoke-run.sh`, a `e2e-gate.sh` y a `step-7c-macro.js --story` se les pasa la RUTA de la
  story, no el número**. Con la ruta calculan solos la clave de la evidencia: el número
  si es único en su repo, `<tema>__<número>` si se repite (`pipeline.js evidence-key --story <ruta>`
  la imprime). Con el número a mano, en un repo que numera por tema la evidencia queda **huérfana**:
  la matriz la nombra y no la cuenta.

**Una prueba que la historia corrige después de grabar la evidencia vence sólo sus criterios.** Si la misma historia
cambia una prueba que nombra `@story-<historia> @ac-2 @ac-3` (sin commitear en su rama, o con un commit propio), vence
la evidencia de los criterios 2 y 3, y la de los demás sigue contando. El renglón de cada criterio vencido dice
«venció por <archivo>, que prueba los criterios 2 y 3»: se re-corren sólo esos. Vence toda la evidencia, como siempre,
si cambió un archivo de código, si la prueba no nombra criterios de la historia o no se deja leer, o si no se sabe
quién la cambió (un commit sin historia que ya está en main, o la resolución de una fusión).

**Un humo que dice qué repos ejercita no lo vence un cambio en otro.** En una historia de varios repos, `smoke-run.sh
… --exercises Back -- curl …` anota que ese humo prueba sólo el repo `Back` (el nombre de su carpeta). Después, un
archivo de código declarado que cambia en otro repo de la historia (el sitio, por ejemplo) no vence ese humo, y la matriz
lo avisa: «cambió en <repo>, y el humo dice que ejercita sólo Back». Un cambio en `Back` lo vence como siempre, y
también una prueba declarada de cualquier repo o un archivo que no se pudo comparar. Se
declara sólo lo que el comando de verdad toca: un humo por el navegador ejercita el sitio y el backend. Sin la opción, o
si nombra un repo que no es de la historia, lo vence un cambio en cualquiera.

`complete-step prepare-commit` exige `checks.acmatrix=green` (provenance run-check) — sin este
sub-step el pipeline NO llega a commit prep. `on-pre-commit.js` además RE-COMPUTA
la matriz en las transiciones a review/done (el .md escrito no se confía).

**Dos categorías (DODRT-C6, 2026-07-10)**: la matriz separa `NOT-RUN` (sin evidencia y NO
declarado imposible → **el agente DEBE correrlo**, no waiveable) de `NOT-VERIFIABLE` (declarado
en el frontmatter `runtime_not_verifiable:` con `reason:`+`covered_by:` → imposible de ejercer
corriendo la app → lo decide el usuario). El agente presenta CADA `NOT-VERIFIABLE` en la
conversación (razón + test que lo cubre) y el usuario decide AC por AC: lo aprueba en la ventana de permiso
(`runtime-waiver <historia> --acs N --approved-by "<quién>"`, sin `--quote`); donde la ventana no llega, con un click o
un «aprobado» escrito. Donde hay ventana, lo que escriba en el chat no firma. Ver
SKILL.md F.ii.

**Un crítico de este paso también lo decide una persona**. Si el revisor de la prueba en vivo marca un
CRITICAL que el dev decide no arreglar, el agente nunca se exime solo: corre
`marker.js waive-critical --rule <regla> --file <archivo> --reason "<por qué>" --approved-by "<el dev>"` y el dev lo
aprueba en la ventana de permiso; donde la ventana no llega, con un click o un «aprobado» escrito. La cita o el reenvío ya no eximen.
Recién ahí el hallazgo se anota `waived`.

#### Una función sin pantalla ni servidor

Un criterio de una función (una biblioteca, un guion) se prueba **llamándola de verdad**, con los datos de ejemplo del
criterio, por `smoke-run.sh`. Uno por criterio, después del último cambio de código (un humo anterior no cuenta):

```bash
# el criterio 1: llamar a la función real y decir qué tiene que imprimir
bash ~/.claude/agent-skills/skills/tycon-pipeline/scripts/smoke-run.sh <evidence-dir> <ruta-de-la-story.md> --acs 1 --pass-if 'resta(5, 3) imprime 2' -- node -e "const { resta } = require('./src/resta'); console.log(resta(5, 3))"
```

`node --test` (o cualquier prueba unitaria) no cuenta para la matriz: es el código revisándose a sí mismo. Y «no hay
superficie que probar» no es una salida: el criterio se corre así, o se declara en `runtime_not_verifiable:` y lo firma
una persona (arriba).

#### Parte 6.1 — Sembrar el «Given», no escribir el «Then» (DODRT-C10, 2026-10-15)

Sembrar las precondiciones de un AC (el «Given»: el paciente, el pedido de origen) es correcto, y se hace por
`smoke-run.sh` sin `--acs` para que quede rastro de qué se insertó. Escribir en la base el dato que el «Then» dice
que la app produce y después verificarlo no prueba nada: la prueba encuentra lo que el propio flujo escribió, y el
revisor de cierre lo marca como resultado fabricado (DODRT-C10, crítico). Si la acción de la app no se puede ejercer,
el AC no se «arregla» con un `INSERT`: va a `runtime_not_verifiable:` con su `reason:` y su `covered_by:`, y lo
firma el dev (`runtime-waiver`). Cada humo con `--acs` escribe antes de correr qué tiene que pasar (`--pass-if`, que
hable del «Then» del AC, no «ok» ni «funciona»); su salida queda guardada y sellada, y el revisor la lee contra esa
frase (DODRT-W4).

### 🟢 Parte 7 — Guía QA para tester (HTML, DODRT-C7, 2026-07-10)

Además de la verificación automática, el pipeline deja armada una **guía de prueba manual en
HTML pensada para un tester humano** (segundo control de calidad), almacenada en los documentos
de trabajo de la story. Tras la matriz:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/qa-guide.js --story <abs spec.md> --open
```

**Dónde queda** (una sola regla, `lib/qa-dir.js`; la usan la guía, sus pasos y revisiones, el preámbulo, la maqueta y
el freno del commit): con la historia en una carpeta de historias (`specs/stories/`, `stories/`), `qa/` al lado de esa
carpeta; con la historia suelta en `specs/`, `specs/qa/`, salvo que el repo ya use `qa/` al lado de `specs/` y no tenga
`specs/qa/`. Una historia que ya tiene archivos en el lugar de antes sigue ahí. Las rutas `specs/qa/` de abajo son
el caso común; la carpeta real la dice `qa-guide.js` al generar.

Genera `<...>/specs/qa/<story>-guia-qa.html` (self-contained, sin red): una card por AC con el
texto del AC, cómo se verificó automáticamente, pasos para reproducirlo a mano, y controles
pasó/falló/notas + un botón **Limpiar** por AC. Cada criterio dice en llano qué probó el arnés («✓ el arnés ya lo
probó», «El arnés no lo probó: probalo a mano»).

**La marca a mano, si la organización la pide** (`qa.manual_check: required` en el perfil del equipo, pestaña
Configuración del sitio): `complete-step prepare-commit` frena hasta que una persona marque cada criterio de la guía como probado a
mano. Se pide así, nunca se pone por la persona:
1. La persona prueba con la guía y te dice qué criterios probó.
2. Corré `node <skill>/scripts/marker.js mark-tested --acs 1,2 --approved-by "<quién>"`, sin `--quote`: la persona lo
   aprueba en la ventana de permiso, que le muestra los criterios. Donde hay ventana, lo que escriba en el chat no marca.
3. Donde la ventana no llega, el comando se niega y dice cómo pedir el click o el «aprobado»; con eso, se repite.
Un reenvío de la sesión coordinadora no marca: la marca es de quien probó. Las marcas quedan en
`<carpeta de la corrida>/manual-checks.jsonl`, cada una con su par en el registro del arnés.

**`--open`**: en la ÚLTIMA generación de la corrida (la que queda
vigente al cerrar el pipeline), pasar `--open` para que la guía se abra sola en el navegador —
el dev la ve sin que nadie le pase la ruta. Es un flag explícito: los hooks y el modo `--check`
no abren nada. Si la guía se re-genera varias veces en la corrida (pasos nuevos, matriz que
cambia), abrir solo la última.

🔴 **Pasos EN LENGUAJE DE TESTER (no dev)**: la tabla `### Tests` es dev-facing (dice "3 filas
CEIX_Articulos", "asserts del DOM", `Foo:891`) — NO sirve para un tester. Los pasos del tester van en
un archivo aparte **`<repo>/specs/qa/<sid>-pasos.md`** (formato: `## AC N` + `- <acción>` / `→ <lo
que tenés que ver>`, en criollo), que el orquestador ESCRIBE como parte del step (los ACs de UI
son directos; para los técnicos/no-observables se escribe una nota honesta). Si un AC RUNTIME no
tiene pasos-tester, la guía lo marca "faltan pasos" (y el generador lo avisa por stdout). El detalle
técnico de la tabla + el comando del smoke van a un `<details>` colapsado "para el dev".

🔴 **Modo primera vez: la persona trabaja sola** (historia escrita por el modo primera vez de `tycon-create-story`:
marca `origin: first-time` y la constancia del guion). Ningún paso le pide algo al equipo («pedile al equipo la
dirección», «el equipo te muestra»): el paso dice qué hacer. Y el archivo de pasos abre con una línea
`Abrir la app: <dónde se levanta y con qué> · <qué dirección se abre>` (ej. `Abrir la app: en la carpeta frontend,
python3 -m http.server 8000; después abrí http://localhost:8000`). La guía la muestra arriba de todo, en «Antes de
empezar»; está escrita para el dev, así que no pasa por el detector de jerga. `qa-guide.js --check` frena (punto 7) si
falta la línea o si un renglón nombra al equipo. Fuera de ese modo, nada de esto se exige.

🔴 **Usuario de prueba por AC (DODRT-C7, 2026-07-13)**: cada AC declara CON QUÉ USUARIO se prueba —
la guía lo pinta como un badge en el header. Formato:
- **Default a nivel archivo** (la mayoría comparte actor): una línea `Usuario por defecto: <rol>`
  al tope del `-pasos.md` (ej. `Usuario por defecto: Encargado general`). Se aplica a todo AC que no
  declare el suyo.
- **Override por AC**: una línea `Usuario: <rol>` como PRIMERA línea del bloque `## AC N` (antes de
  la descripción). Varios roles separados por `;` (ej. `Usuario: Encargado general (pestaña 1); Admin
  (pestaña 2)` para una prueba de 2 pestañas).
- **Sin login**: `Usuario: —` (o `ninguno`/`sistema`) para los AC que verifica el sistema y el
  tester no opera a mano → badge "Sin login — lo verifica el sistema". Los AC `NOT-VERIFIABLE`/`WAIVED`
  ya toman ese badge automáticamente (no hace falta la línea).

**Guardar** (botón): escribe las selecciones del tester DENTRO del mismo HTML (`showSaveFilePicker`
o descarga) para que viajen con la historia — no depende de localStorage. Los `NOT-VERIFIABLE`
muestran su razón + el test que los cubre. Preámbulo de setup: `<repo>/specs/qa/preamble.md`
(ofrece que el dev/agente levante el entorno, no que el tester corra comandos).

🔴 **CANDADO por capas (obligatorio para stories de UI)** — `qa-guide.js --check --story <spec>`
verifica que la guía esté LISTA antes de cerrar, y `marker.js complete-step prepare-commit` lo corre (bloquea
si falla, sin bypass por env var — igual que la matriz):
1. **Existe** el archivo de pasos-tester `specs/qa/<sid>-pasos.md`.
2. **Cubre** cada AC verificado corriendo (`RUNTIME`) con su bloque de pasos.
3. **Sin jerga de software** (determinístico): `detectJargon` frena si un paso tiene identificadores
   de código (`camelCase`/`PascalCase`), `CONSTANTES`, tablas `CEIX_`/snake_case, `archivo:línea`,
   `.metodo()`, backticks o HTTP crudo (`422`/`403`). El vocabulario del dominio del producto está
   permitido; para sus siglas hay una lista de permitidas.
4. **Review de legibilidad independiente**: un sub-agente que hace de "tester no técnico" (persona
   de QA de laboratorio, sin saber programar) lee cada paso y marca lo que lo dejaría preguntándole a
   un dev — jerga sutil, ambigüedad ("buscá una orden" sin decir cómo), dependencias de conocimiento.
   **El pedido al sub-agente sale de** `node <skill>/scripts/pipeline.js readability-brief` (con `--scope ui` en la
   4b): trae el idioma de la regla `ui_language` de la organización. Con un idioma declarado, el texto en otro idioma
   es una marca; sin él, el sub-agente no juzga el idioma.
   El orquestador RESUELVE cada marca y guarda el resultado en `specs/qa/<sid>-legibilidad.md` con
   `veredicto: OK`. 1-3 son candados duros infakeables (chequean el texto real); 4 es evidencia
   (tier DoD) — atrapa lo que el detector no puede (frases sin jerga pero confusas: "forzar por otra vía", "buscá una
   orden" sin cómo, un usuario sin origen), pasos que un tester no puede seguir.
   **Marca medible**: al resolver las marcas, dejar la línea con
   `node <skill>/scripts/pipeline.js qa-readability --story <abs spec.md> --repo <repo> --marks <n>`
   (`qa-legibilidad` en `gates.log`, n = marcas resueltas). Sin esa línea la capa 4 no se distingue en
   el registro de agentes y no se puede juzgar si rinde. Stories sin UI: no corre (como siempre).
   **Cada marca se anota en su línea, citando el texto entre «»**: `- «<texto citado>» — qué confunde — resuelta
   en: <archivo>`. Si el texto citado sigue en una pantalla de la story, el candado lo frena (capa 8): la marca se
   resolvió en la guía y no en la pantalla.
4b. **Review de legibilidad de la PANTALLA** — el mismo sub-agente "tester no técnico", ahora sobre lo que ve
   el usuario. 🔴 Por qué (2026-10-14): una pantalla puede pasar todos sus AC, los revisores, el pase adversarial
   y E2E reales, y aun así ser inentendible para quien la usa (números internos en lugar de nombres, frases
   como «Tiene 1 facturas sin pagar»). Si la capa 4 sólo lee la guía, sus marcas se resuelven reescribiendo la
   guía y el texto malo sigue en la pantalla. Cómo:
   - Insumos: `node <skill>/scripts/qa-guide.js --story <abs spec.md> --ui-texts` (los textos visibles de cada
     pantalla de la story, sin el código) y las capturas de la última evidencia del gate E2E (sección
     `## Capturas`). El sub-agente juzga si se entiende y si anticipa el resultado — no la estética.
   - Las marcas se resuelven **EN LA PANTALLA** (el código). Si cambia la pantalla, re-correr el gate E2E
     (scoped) para que las capturas y la matriz queden al día.
   - Resultado en `specs/qa/<sid>-legibilidad-ui.md` (misma carpeta y clave que la guía) con `veredicto: OK`,
     `screens:` (cada pantalla que leyó) y `captures:` (las rutas que miró, o `ninguna — <motivo>`). Marcas
     citadas con «» como en la capa 4; un texto que se queda a propósito lleva `keep: <por qué>` en su línea.
   - Marca medible: `node <skill>/scripts/pipeline.js qa-readability --story <abs spec.md> --repo <repo> --marks <n> --scope ui`
     (`qa-legibilidad-ui` en `gates.log`).
   - **La maqueta aprobada**: si la story tiene una (`mockup.js status --story <spec>`), `--ui-texts`
     suma la sección `## Maqueta aprobada (<archivo>)` con lo que está en la maqueta y no en la pantalla, lo que sobra y
     las diferencias declaradas: es insumo de la pasada, y lo que el candado mira en sus capas (9) y (10). El archivo
     lleva `mockup: <clave>-mockup.html`. Un texto de la
     maqueta que la pantalla ya no tiene se corrige en la pantalla, o se actualiza la maqueta y se aprueba de nuevo
     (`marker.js approve-mockup --approved "<cita>"`, con el dueño o quien tenga su delegación). Si el texto está y el
     chequeo no lo ve (textos de traducción), se declara `- «<texto>» — differs: <por qué>`. Si las pantallas no son
     `.tsx/.jsx/.vue/.svelte` y no hay contra qué comparar, `mockup-compare: no — <motivo>`. Las diferencias
     declaradas se listan en el mensaje de cierre al dueño.
5. **Usuario de prueba declarado** (determinístico, DODRT-C7 2026-07-13): cada AC `RUNTIME` resuelve
   un usuario — `Usuario:` propio, `Usuario por defecto:` del archivo, o `Usuario: —` (sin login).
   Frena si alguno queda sin declarar (así ninguna guía se cierra sin decir con qué rol probar cada
   AC).
7. **La pantalla revisada**: existe `<sid>-legibilidad-ui.md` con `veredicto: OK`, `captures:` (las
   rutas que nombra existen) y `screens:` que nombra cada pantalla de la story (`.tsx/.jsx/.vue/.svelte` de
   `files_to_create`, `files_to_modify` y del File List). Una pantalla declarada que no está en el disco —buscada
   en el repo de la story, en la carpeta que lo contiene y en los repos acompañantes— frena: o se saca de la
   lista, o se declara el repo donde vive.
8. **Ninguna marca tapada** (determinístico): una cita «…» de tres palabras o más, en cualquiera de los
   dos archivos de legibilidad, que sigue en una pantalla de la story —literal o como mensaje armado— frena,
   salvo que su línea traiga `keep: <por qué>` (no frena y el candado la imprime siempre). Las líneas `differs:` no
   son marcas: declaran una diferencia con la maqueta (capa 10).
9. **La maqueta aprobada, intacta**: con `<clave>-mockup-approval.json` (o con la huella que le pasa el
   «Preparar el pull request» desde el marcador, `--mockup-sha`), la maqueta está en el disco, su huella es la aprobada y pasa
   `mockup.js check`. Si cambió, se le muestra de nuevo a quien la aprueba y `approve-mockup`. Sin aprobación ni
   `--mockup-sha` (story aprobada antes de que existiera la maqueta, o el chequeo corrido fuera del pipeline) no se compara y se dice.
10. **Lo construido tiene los textos de la maqueta**: el archivo de la pantalla nombra la maqueta (`mockup:`) y cada
   texto de la maqueta está en alguna pantalla de la story (los de 3 palabras o más, como la capa 8; los más cortos,
   como palabra entera entre los textos visibles). Lo que falta frena, salvo `differs: <por qué>` en su línea (se
   imprime siempre); lo que sobra en la pantalla se nombra sin frenar. Sin pantallas comparables en el disco, frena
   hasta `mockup-compare: no — <motivo>` (se imprime siempre).
12. **Cada capa de la maqueta se abre encima**: por cada pantalla con `presentation: "layer"` en la maqueta aprobada,
   un humo de `smoke-run.sh` tiene que escribir en su salida la línea `layer-check` de `scripts/lib/layer-probe.js`.
   La línea dice que tocar su botón abrió algo encima, con los textos de la capa adentro: una ventana con
   `role="dialog"` o `aria-modal="true"`, un menú (`role="menu"`), una lista desplegable (`role="listbox"`) o un
   popover abierto. Los textos de la ventana van en una misma lectura. Cada otro caso de la capa (una variante de la
   maqueta: un error, un vacío) sale de a uno, y puede ir en su propia prueba, que lo provoque. Con navegador, `probeLayer(page, { screen, trigger, texts })` toca el botón. Sin navegador (un proyecto
   sin Playwright, o un humo que no puede tocar el botón), la prueba de componente con jsdom o testing-library toca el
   botón y escribe la misma línea con `probeDocument(document, …)`; para un menú o una lista desplegable, con
   `antes: antesDe(document)` tomado antes del click (uno que ya estaba en la página no cuenta). Cuenta como la evidencia de la matriz: con su
   espejo, la salida sin cambiar y exit 0. Construida en la página, sin evidencia, o con un texto afuera, frena y dice
   qué hacer. Lo arregla el asistente; no es una pregunta para el dev.
   **Una prueba que queda en el repo del proyecto nunca carga nada de la carpeta del arnés**: cargada desde ahí, pasa en
   esta máquina y en la CI del proyecto da «Cannot find module». El ayudante se copia al repo, sin dependencias y con
   su versión, con `node <skill>/scripts/qa-guide.js vendor-layer-probe --to <carpeta de pruebas>/layer-probe.js`, y la
   prueba lo carga con una ruta relativa. El commit frena la prueba que carga algo de la máquina o del arnés
   (`scripts/ci/check-test-machine-paths.js`).
   **El humo de la capa va con `--project-test`**: después de un verde, `smoke-run.sh` corre la prueba otra vez sin la
   HOME ni las variables del arnés, como la correría la CI del proyecto. Pasan sólo el caché de npm y los navegadores de
   Playwright. Si ahí falla, el humo queda rojo y dice «pasa con el arnés y falla sin él». La capa 12 cuenta sólo el
   humo que pasó esa segunda corrida. Una ruta absoluta a la carpeta del arnés sigue al alcance en esa corrida; la ataja
   el freno de commit de arriba. Toda otra prueba de evidencia que quede en el repo del proyecto conviene correrla igual.

## Output del step

```json
{
  "step": "live-check",
  "verdict": "PASS",
  "evidence_path": ".advisors/dod-runtime/4.2-2026-05-20T16-00-00Z.md",
  "gates_run": ["DODRT-C1", "DODRT-C2"],
  "gates_passed": ["DODRT-C1", "DODRT-C2"],
  "gates_failed": []
}
```

Si verdict === "FAIL" → loop a «Implementar» (re-implementar el path roto) o cancelar
pipeline. Si el FAIL del gate del proyecto fue por servers down (exit 3) →
levantar el stack y re-correr el script (NO diferir).

Si verdict === "SIN_EJERCER" (exit 2 o 4) → **el gate NO ejerció nada: trátalo como
bloqueante, no como PASS**, y NO se difiere. Con **2** el filtro no matcheó ningún
spec (corregir el nombre). Con **4** los specs existen y se saltearon solos porque el
entorno no tiene los datos que consumen: sembrar los datos y re-correr. 🔴 Acá el
stack está ARRIBA — diagnosticarlo como "servers down" y re-levantarlo devuelve 4 otra
vez (por eso el 4 no comparte código con el 3).

Si verdict === "PASS" (gate del proyecto exit 0 + DODRT-C1 curl real verde) → marker
actualizado → avanzar a «Preparar el pull request».

**`PARTIAL` / `review-pending-smoke` ELIMINADO** (2026-05-20): ya no existe el
estado intermedio "E2E pendientes". O el gate Playwright corre verde (scoped en
este step; full en `/tycon-merge-to-main`), o el gate bloquea. La única salida
sin correr E2E es la exención de la story (sin UI), que decide la persona.

## Hooks que enforzan este step

Aunque el orquestador respete el step, hay 2 hooks de defense-in-depth:

1. **`on-frontmatter-write.js`** (PreToolUse Edit|Write) — bloquea al agente
   antes de poder escribir `status: review` o `pipelines.X.status: done` en el
   spec si falta evidencia o si la evidencia es STALE (mtime anterior al último
   cambio de código — re-correr el gate tras fixes).

2. **`on-pre-commit.js`** (PreToolUse Bash matcher git commit) — bloquea
   `git commit` si el diff incluye transición frontmatter sin evidencia.

3. **`on-dod-evidence-guard.js`** (PreToolUse Write|Edit) — bloquea la escritura
   manual de la evidencia misma (ver NOTA de provenance en la parte 4).

Los tres son fail-safe: si el agente skipea este step por inferencia, los hooks
lo atrapan al primer Edit/commit.

## Logging

Escribir log a `.advisors/pipeline-runs/<clave>-<sello>/step-07c-dod-gate.md`
con el resultado.

## Anti-patterns explícitos

- ❌ Marcar `tests_done_playwright_spec: [...]` con tests no ejecutados,
  anotando `(Run manual pending: falta levantar el servidor.)`. Eso es **una mentira al spec**.
  Si los tests no se corrieron → `tests_pending_runtime: [...]`.

- ❌ Skipear el step alegando "los advisors de Revisores corrieron verde, eso es DoD".
  No — los advisors LEEN el código. DoD runtime requiere EJECUCIÓN.

- ❌ Skipear alegando "el build-gate de «Implementar» verde, eso es smoke runtime". No —
  build verde compila, no ejerce el flujo end-to-end.

- ❌ Saltar este step "porque la sesión es larga y querés cerrar". El skip
  reintroduce exactamente el problema que el step existe para prevenir.

- ❌ Narrarle al user "DoD complete / probado / verificado / smoke passed" —o
  entregar una guía "cómo probar X" como si se hubiera ejecutado— ANTES de correr
  el gate de este paso en verde. Afirmar cobertura no ejecutada = mentira al user (ver
  la parte 3, diferido, regla anti pre-claim).

- ❌ Racionalizar el skip del smoke driven con "es un commit WIP / in-progress, no
  transiciono a done". El status `in-progress` NO waivea este paso: una UI cableada se
  verifica driven en la ejecución que la cablea (ver la parte 3, diferido).

- ❌ Correr un smoke DRIVEN parcial (algunos de los casos/ACs de UI) y presentarlo
  como verificación completa. La parte 3, diferido, exige **cada** AC de UI aserteado, no
  un subconjunto representativo.
