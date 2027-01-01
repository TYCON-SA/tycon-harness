# Revisión a fondo

**Objetivo**: correr un pase adversarial que **EJECUTA** el código del diff (bundlea/compila/parsea + corre
probes contra datos/corpus reales) para CONFIRMAR o REFUTAR bugs de correctitud — la capa que los 6 advisors
single-pass de Revisores **no** pueden dar porque ellos LEEN el diff, no lo ejecutan.

Sus findings CONFIRMADOS se foldean al reporte consolidado de «Hallazgos» con tag `adversarial-verify` y
disparan el re-loop D.i igual que los de un advisor.

## 🔀 Desde 2026-07-30 este step es un JOIN, no un lanzamiento (Fase B paralelización)

El workflow se lanza **al cierre de «Implementar»** (ver `step-06-run-tests.md` §Lanzamiento TEMPRANO) para que sus
~20-40 min corran en paralelo con Revisores. Este step, que sigue viviendo entre Revisores y
«Hallazgos» en la máquina de estados, decide qué hacer según `marker.adversarial` (leer con
`marker.js get`):

- **`marker.adversarial` existe y `adversarial_is_ours: true`** (lo trae `pipeline.js next`) → el
  workflow es NUESTRO. **Join PASIVO**:
  - **Si la notificación YA llegó** (Revisores dejó el output escrito en
    `<RUN_DIR>/step-05b-adversarial.md` — ver `step-07-reviewers.md` §Cap reducido) → procesar ESE archivo
    (§Decisiones post-output).
  - **Si la notificación todavía NO llegó**: anunciar en 1 línea *"esperando el pase adversarial —
    llega solo, ~N min restantes"* y **CERRAR el turno** — no encadenar más tool calls, no avanzar
    a «Hallazgos», no anotar nada del pase, no `Monitor`, no polling. La notificación reactiva la
    sesión sola; ahí se retoma en §Decisiones post-output.
- **`marker.adversarial` existe pero `adversarial_is_ours: false`** → lo lanzó OTRA sesión (el resume
  de un Workflow no cruza sesiones — no hay forma de joinearlo). **No se pregunta: decide la regla** que
  trae `pipeline.js next` en `pending_action` (preguntar sería sumar una espera por una persona): si el
  lanzamiento tiene menos de 45 min y esa sesión sigue viva (su conversación cambió hace menos de 10
  min), **ESPERAR** su resultado (`esperar-pase-ajeno`: lo anota esa sesión; acá se cierra el turno
  como en el join pasivo); si no, **RELANZAR** (`relanzar-pase-ajeno`). Si ya tiene resultado, está
  atendido y no se relanza (relanzar un pase cerrado bloquea «Preparar el pull request»). Para relanzar, ANUNCIAR en 1
  línea *"el pase adversarial de la sesión <id> quedó sin resultado — lo relanzo (~20-40 min): <why>"*
  y, como en un retome NO están en contexto ni el gate ni las decisiones: **(a)** re-evaluar el gate
  (§Cuándo corre) para obtener el `model` fresco, **(b)** recuperar `decisions` del
  Change Log / Completion Notes de la story y de `<RUN_DIR>/step-02-bmad-plan.md`, **(c)** recién ahí relanzar
  con §Acción y registrar `mark-adversarial-launched <runId nuevo> 5b` (el overwrite cross-session está
  permitido).
- **`marker.adversarial` NO existe** (kill-switch `TYCON_5B_EARLY=0`, o pipeline pre-fase-B) →
  comportamiento clásico: evaluar el gate y lanzar ACÁ (§Cuándo corre + §Acción), registrando
  igual `mark-adversarial-launched <runId> 5b`.
- **El gate sale 3 (`waiting_turn: true`)**, en cualquiera de los casos de arriba que lanza o relanza → otra sesión tiene
  su pase en vuelo y va uno por vez: no lances. Anunciá en 1 línea quién tiene el lugar (`turn`) y **cerrá el turno**. La
  coordinadora te avisa cuando se libere, y ahí se retoma con `pipeline.js next`.
- Nota: si «Implementar» ya anotó el salteo con `mark-adversarial-skipped` (gate `run:false`), este
  step no se alcanza (`next` lo da por atendido) — es el no-op esperado, no un caso de esta lista.

### Cómo se cierra el pase adversarial — con constancia, nunca con una bandera suelta

- **El pase corrió** → `mark-adversarial-result` (§Decisiones post-output): anota qué encontró y a
  dónde fue cada hallazgo, y cierra el pase en la misma escritura.
- **El portón dice que no corre** → `mark-adversarial-skipped --files <archivos de código del diff>`:
  el comando le vuelve a preguntar al portón y, si el portón dice que corre, se niega.
- **Abandonar un pase ya lanzado** lo firma el dueño, no es un salteo ni algo que el agente ofrece:
  `mark-adversarial-skipped` anota el pedido (la muestra) y da los dos comandos de `marker.js sign-adversarial-skip`
  (la ventana de permiso o un click en el cuadro; en Codex, `--terminal`). Con la constancia, queda en `bypass.log` como `ADVERSARIAL_ABANDONADO`, con
  el runId y quién firmó. La respuesta a una pregunta de opciones no cuenta: la pregunta la armaría el agente.

La bandera que lee `pipeline.js next` no se escribe a mano, y `complete-step prepare-commit` **frena** si el pase
se lanzó y su resultado no está (freno `adversarial-result-gate`; `DOD_BYPASS` no lo abre). Medido antes
de cablearlo: 4 de 9 corridas que lanzaron el pase lo cerraron con la bandera y sin
anotar qué encontró, y 3 de esas 4 pasaron «Preparar el pull request» igual. Anotar el resultado sin haber procesado la
notificación sigue siendo mentira: el número de confirmados es el real.

> **Por qué existe**: un review adversarial multi-agente *después* del pipeline caza bugs reales que los
> advisors single-pass no ven (por ejemplo, un falso negativo de traversal que deja inalcanzable parte del
> corpus real y sobre el que los advisors dan 0 CRITICAL). Es un step gateado para que ese valor no dependa
> de acordarse de correrlo a mano.

## Cuándo corre / Cuándo saltear (gate mecánico — regla E.i, verificable)

Correr `deep-review-gate` y respetar `run`:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/pipeline.js deep-review-gate \
  --repo <repo> --story <story_path> --files <archivos-de-código-del-diff> \
  [--ultracode] [--deep-review-opus] [--deep-review-fable]
```

- **`run: true`** → ejecutar el pase (secciones abajo). Pasá `--ultracode` si ultracode está ON en la sesión
  (fuerza `run` + sube el modelo al nivel potente).
- **Modelo de los hunters (escalación por complejidad — 2026-07-06)**: el gate lo resuelve solo y lo devuelve
  en `model` + `model_reason`: equilibrado (`sonnet`) default · story pesada (model-hint ≥2 señales) o ultracode →
  potente (`opus`) automático (anunciarlo en 1 línea). **El máximo (`fable`) no se ofrece ni se pregunta**: corre
  sólo con `--deep-review-fable` en el comando, el pedido explícito de quien corre el pipeline.
  **Con la configuración de la organización** (`team-repos.json → models`): el `model` sale del gate igual
  —`models.adversarial.model`/`heavy`, el pedido de la corrida (`marker.js set-models adversarial=<x>`), el techo— y
  `model_reason` dice de dónde salió. No elijas el modelo por tu cuenta: usá el que da el gate.
- **`run: false`** → **SKIP mecánico legítimo** (documentado, verificable — no es inferencia). Anunciarlo en 1 línea
  con el `reason` que devuelve el gate, anotarlo (abajo) y saltar a «Hallazgos».

**En AMBOS casos** (corrió el workflow O skip), el step se cierra con su constancia — es lo que `pipeline.js next`
lee para saber que el pase adversarial fue atendido (si no, `next` te devuelve este paso de nuevo en loop). Ver §Cómo se cierra el pase adversarial:

```bash
# corrió el workflow → su resultado (§Decisiones post-output):
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js mark-adversarial-result <N confirmados> --type 5b --result <RUN_DIR>/step-05b-adversarial.json --run <runId> --model <modelo> --classes <clases> --tests <k> …
# el gate dio run:false → el salteo (el comando le vuelve a preguntar al portón):
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js mark-adversarial-skipped --files <archivos de código del diff>
```

**La matriz de la organización** (`deep_review` de `team-repos.json`, que se edita en el sitio; la guía entera:
`guides/automatic-reviews.md`). El portón decide con dos preguntas: si la historia es delicada y si el cambio es
chico o grande. Las cuatro celdas, con sus valores de fábrica:

| | Dueño presente | Dueño ausente |
|---|---|---|
| **Delicada** (`deep_review.delicate`) | corre siempre (`always`); con `ask`, pregunta | corre |
| **No delicada y grande** (`deep_review.large_routine`) | corre (`run`); con `ask`, pregunta | corre |
| **No delicada y chica, de día** (`deep_review.small_routine_day`) | se pregunta (`ask`); `run` corre, `skip` saltea | — |
| **No delicada y chica, dueño ausente** (`deep_review.small_routine_owner_away`) | — | corre (`run`); `skip` saltea, `wait` espera |

**El corte es configurable**: un cambio es chico hasta `deep_review.small_max_files` archivos de código (de fábrica 6);
también cuenta como grande uno chico pero denso, o uno que `risk-class` da NORMAL por otro criterio que el tamaño (una
migración, el alcance firmado, un camino sensible, un freno). El portón usa el riesgo de la historia entera, no el que
`risk-class` da para la parte anotada con `set-batch`: con una parte, cambia sólo quién aprueba el plan. Con `ask`, el portón da `run: false` con `decision: 'ask'`
y sale 0. No le preguntes nada antes, ni en texto ni con un cuadro tuyo: corré `marker.js review-ask --kind code` y
después, solo, `review-answer --kind code --choice skip`, aunque no haya ventana: el freno lo niega y da el cuadro. «Sí»
saltea el pase; «No» lo corre (`--choice review`). Con `wait`, `decision: 'wait'`. Una celda `skip` no
pide la firma del dueño: es la configuración, no un pedido. El dueño cuenta como ausente con la marca de ausente
(`marker.js owner-away set --phrase "<lo que dijo>"`) o con la pregunta sin respuesta pasados los minutos de
`plan_review.owner_away_minutes`; la coordinadora contesta por él según su celda, y el pase lo lanza la propia sesión
con su turno.

**Lo de siempre sigue ganando**, en este orden: (1) la constancia firmada del salteo (`adversarial-skips.jsonl` de la
corrida, que firma el dueño con `marker.js sign-adversarial-skip`): `--no-deep-review`, `TYCON_NO_DEEP_REVIEW` y
`deep_review: off` sólo la piden, y sin ella no apagan nada; (2) `.tycon/advisors.yaml deep_review: always` o
`deep_review.default: always` de la organización (el `auto` del repo gana sobre la organización); (3) `--deep-review` /
`--ultracode` fuerzan on; (4) `deep_review_always_paths`; (5) la corrida liviana, sin pase; (6) el pase que le toca a
la corrida del repo hermano (abajo, «El código va al repo hermano»); (7) sin `--files`, «no medible» (`run: null`, sale
2); (8) la matriz. Con `run: true` el pase se lanza de fondo sin preguntar: se avisa en una
línea qué corre y cuánto tarda.

**La gravedad que frena** (`review.blocking_severity`, de fábrica `bug`): `pipeline.js write-findings` marca cada
confirmado del pase CRITICAL si su gravedad está en el corte o por encima, y WARNING si no. El portón devuelve el corte
(`blocking_severity`), cuántos verificadores (`verifiers`) y cuántos cazadores corren a la vez (`hunters_window`):
pasáselos al pase en sus args.

**Cuántos cazadores a la vez** (`hunters_window`, de fábrica 4): la fase 1 caza las seis lentes en una ventana, como
mucho ese número vivos y, apenas termina uno, entra el siguiente; un cazador que se relanza vuelve a la fila. Lo decide
la máquina con `TYCON_HUNTERS_WINDOW` (de 1 a 6), porque lo que pesa son las pruebas de cada cazador. Un valor fuera de
rango cae a 4 y el portón lo dice en `hunters_window_problem` y en la consola. Bajo Codex también topa
`TYCON_WFLITE_JOBS` (4 de fábrica): corre el menor de los dos. Los cazadores del modo plan no pasan por esta ventana. Medido en 629 pases de una máquina de 10 núcleos: las seis
juntas dejaban cuatro o más pruebas corriendo a la vez en uno de cada ocho pases (hasta diez), y con 4 la fase tarda una
mediana de un minuto más (de 3,5 a 4,6).

**Con qué revisor corre** (`review_runner`, de fábrica Claude): la lista de la organización, con respaldo automático
cuando uno llega a su tope de uso o falla. En el modo código, sólo un revisor que corre confinado.

**Corre UNA sola vez por corrida** (lanzado al cierre de «Implementar» — o acá como fallback), **NUNCA por cada
re-loop D.i** — re-correr el workflow sería ~N× su costo. Los fixes de sus findings los re-verifican los
advisors del re-loop (que sí re-corren). Audita el diff ORIGINAL de «Implementar» a propósito (contrato vigente).
Doble seguro anti-relanzamiento: `deepReviewDone` (ya procesado) y el guard de `mark-adversarial-launched`
(ya lanzado en esta sesión → exit 2). La única re-invocación legítima es la adopción de un huérfano
cross-session (ver §JOIN arriba).

### Corrida liviana

Con la story liviana (sólo documentación), el portón da `run: false` con «corrida liviana» y el pase se cierra con
`marker.js mark-adversarial-skipped --files …`, como cualquier skip del portón. Mandan antes: el kill-switch,
`deep_review: off|always`, `--deep-review` y la superficie compartida (que además vuelve completa la corrida). Para
correrlo igual: `--deep-review`, o `marker.js set-size completa --reason "<por qué>"`.

### El código va al repo hermano

Una corrida cuyo código va a un repo hermano le deja el pase a la corrida de ese hermano: el portón da `run: false` con
`decision: delegate`, nombra la corrida que lo decide (`delegated_to`) y no se pregunta. Pasa sólo si se cumple todo:
el repo de la corrida no tiene código cambiado desde la base de su marcador (ni commiteado, ni sin commitear, ni
nuevo), `--files` no trae archivos de código, la historia declara su código sólo en repos hermanos, y por cada uno de
esos hermanos hay una ejecución abierta de la misma historia en esta máquina. Si algo falta, el portón decide como
siempre y dice por qué no le dejó el pase al hermano (`delegation`). El pase se cierra con `marker.js
mark-adversarial-skipped --files …`, como cualquier salteo del portón. Los pedidos de correr y la superficie compartida
mandan antes.

## Acción — invocar el Workflow

Si `run: true`, armar `args.decisions` con las decisiones de diseño ya APROBADas de esta story (del bloque de
Completion Notes / HITL de «Aprobar el plan» / Change Log — R1/R2/D3/etc.) para que los hunters **no las re-flaggeen**, y
invocar la tool `Workflow`:

> **Bajo Codex** (la sesión no tiene la tool `Workflow`): correr EL MISMO
> script vía el runner propio, EN SEGUNDO PLANO. Los args van en un archivo, no en la línea de comando (en Windows no
> entran): escribir el mismo JSON de args en `<RUN_DIR>/adversarial-args.json` y correr
> `node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/workflow-lite.js <mismo scriptPath> --args-file <RUN_DIR>/adversarial-args.json --out <RUN_DIR>/step-05b-adversarial.json`
> Todo lo demás del step es idéntico (marker, join, decisiones post-output). Paridad verificada
> con bug plantado confirmado por ambas vías. Sin resume cross-sesión:
> un workflow huérfano bajo codex cae SIEMPRE en la rama "relanzar" de este step.
> Sale 3 si el pase quedó **no medido** (§Pase no medido); el archivo de `--out` se escribe igual.

🔴 **El resultado se guarda en `<RUN_DIR>/step-05b-adversarial.json` en las dos rutas**: bajo Codex lo
escribe `workflow-lite.js --out`; con la herramienta Workflow, el orquestador guarda el JSON que devolvió la herramienta
en otro archivo de su carpeta temporal, tal cual y con la herramienta de editar (Write), y lo escribe ahí ANTES de
procesarlo con
`node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/lib/adversarial-verdict.js comprobar <ese archivo> --out <RUN_DIR>/step-05b-adversarial.json`,
no con Write: el guion no ve el disco, y una lente que corrió algo y dijo «sin medir» le sale sin medir; `comprobar` la
sube, y así lo que dice el archivo (`medido`) es lo mismo que dirá el cierre. Es el archivo que se anota con `mark-adversarial-result --result`: trae el texto de
cada hallazgo (`detalle`), el estado de cada lente (`lentes`) y si el pase revisó todo (`medido`).

🔴 **Toda lente medida vale sólo con su constancia en disco** (`<RUN_DIR>/step-05b-probes/caza-<lente>/COMO-SE-CORRIO.txt`),
con hallazgos o sin ellos: un hallazgo, refutado o confirmado, no reemplaza la prueba de que se buscó. La constancia dice
el comando, desde qué carpeta y lo que mostró; una de menos de 64 bytes, sin contar blancos, no cuenta («constancia sin el comando o sin lo
que mostró»). Y el resultado trae **las seis lentes del pase**, por nombre exacto: la que falta queda «sin medir» con el
motivo «el resultado no la trae». Lo que no se juzga es qué dice la constancia: un relleno o la misma constancia copiada
en dos carpetas pasan, y eso lo ve quien lee el resultado.
Se mira al ESCRIBIR el resultado y al cerrar: `workflow-lite.js --out` pasa a `sin-medir` la lente sin su carpeta,
con el motivo «dijo que corrió y no dejó constancia», el control de antes de editar (`on-adversarial-result-write.js`)
frena escribir con Write o Edit un resultado así, y `mark-adversarial-result` no anota un pase que no lo cumple. Si el
control frena, el resultado se escribe con las lentes comprobadas:
`node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/lib/adversarial-verdict.js comprobar <el JSON del pase> --out <RUN_DIR>/step-05b-adversarial.json`.
🔴 **Una lente limpia pide además algo corrido en este pase** (T-820): un renglón del registro del laboratorio
(`runs.jsonl`: una corrida entera con una prueba o más, una suite cuyo conteo no se reconoce que mostró algo, o una sonda
que mostró algo) o una sonda guardada en su carpeta con la forma que pide el pedido (`probe.js.txt`: el nombre con `.txt`
agregado). Con la nota sola, o con otras notas, queda sin medir. El cazador que dice `corridas: 0` no corrió nada: a él
le vale sólo el registro del laboratorio, no un guion que dejó guardado. Qué dice lo corrido no se juzga: una sonda que
se rompió antes de ejercitar el cambio cuenta igual, y eso lo ve quien lee su salida. Una lente con hallazgos sigue la
regla de siempre (su constancia y sus hallazgos en `detalle`): decir qué no cubrió no la baja. Y al revés: un cazador que corrió algo y escribe `sin_medir` por lo que no alcanzó cuenta
**«medida, sin cubrir»**, con su motivo en `no_cubierto`: la lente cuenta, pero no cubrió todo.
**«Sin medir», con su motivo, es un resultado válido**: un cazador que no pudo buscar lo dice (`sin_medir`) y, sin nada
corrido, su lente queda así. Nunca se declara limpia una lente que no se buscó, ni se reparte una carpeta entre varias lentes.

🔴 **Quien lanzó el pase lee `medido` y `lentes_sin_medir` del archivo, no el resumen ni el aviso.** Con `medido: false`
el pase falta, aunque el texto diga «limpio»: se relanza (§Pase no medido) o se anota como no medido.

🔴 **«Medido» no es «se probó todo»: lo que no se probó es lo primero del resultado** (`sin_probar`), lo dice `comprobar`
al escribirlo y `mark-adversarial-result` al anotarlo. Sale de lo que quedó en disco, no de lo que cada agente cuenta:

- **Lo pedido** (`puntos`), punto por punto: probado y con qué, o no probado y por qué. Un «probado» sin su prueba en la
  carpeta de la lente sale «no probado».
- **Los archivos del cambio que nombran las pruebas guardadas** (los de prueba no cuentan): cuántos de cuántos, y cuáles.
  Es un hecho del texto: no dice que ésos se probaron, ni que los demás no corrieron por adentro de otro.
- **Las negativas de los frenos**, contadas en los registros de los agentes de esta sesión: cuántas, de qué freno, y si en
  los pasos que siguieron el agente volvió sobre un archivo del comando negado. Si falta el registro de alguno (con Codex
  no hay), dice «no sé», nunca cero.
- Lo que cada lente dice que no cubrió.

No cambia `medido` ni frena nada. **Va también en el pedido**: en una ejecución lo lleva el renglón de «Revisión a
fondo»; en un camino corto, el comando imprime el renglón para pegar. Ahí los puntos van por número y sin comandos: lo
que se pidió mirar puede traer algo privado, y el pedido puede ser público.

⚠️ `scriptPath` es un path LITERAL (la tool Workflow no expande `~`): pasá el ABSOLUTO
(`$HOME/.claude/agent-skills/skills/tycon-pipeline/scripts/adversarial-verify.workflow.js` con `$HOME` resuelto).

**La lista de repos del pase** (historia 8.330). El pase mira el código de cada repo de la historia (el de la corrida y
los hermanos tocados), cada uno contra su propia base. Se arma así:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js freeze-adversarial > <RUN_DIR>/congelado.json
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/lib/frozen-tree.js lista-del-pase <RUN_DIR>/congelado.json
```

- `freeze-adversarial` sella y copia cada repo, y devuelve `repos: [{ repo, sello, copia, base }]`. La base de cada repo
  es el `merge-base` de su `HEAD` con su rama principal: la de `origin/HEAD`, `origin/main` u `origin/master`, la
  primera que exista. Primero trae el remoto (`git fetch origin`), porque el pase compara contra lo último.
- `lista-del-pase` devuelve `repos: [{ repo, base, files, archivos_en_el_diff }]`. Son los repos con código en su
  cambio, cada uno con sus archivos de código relativos a él. Cuentan como código también los `.sql` y los
  manifiestos de dependencias (`package.json`, `.csproj`, `go.mod`…), que piden el pase por sí solos: un cambio sólo
  de dependencias llega a las lentes con su manifiesto. Un repo sin código queda afuera, y los demás siguen.
  `archivos_en_el_diff` es cuántos archivos muestra el diff de ese repo contra su base, contados por el programa
  (§«Lo que el cazador no copia»).
- Si el cambio quitó código, la entrada de ese repo suma `borrados` (los archivos de código que borró, o que renombró a
  algo que no es código) y `quitado` (por archivo, los renglones que quitó): es lo que recibe la lente de integración
  (§Lo que el cambio quitó). Lo que no entra en el tope se cuenta en `borrados_mas` y `quitado_mas`. Un repo cuyo
  cambio sólo quita código entra con `files` vacío: lo revisa la lente de integración si otro repo de la lista tiene
  archivos de código; si ninguno los tiene, el pase sale no medido, porque las lentes no tienen archivos que leer. Si
  lo quitado no se puede leer, también sale 2.
- **Sale 2 si un repo con código no tiene base** (sin remoto, sin rama principal o el `fetch` falló): el pase no se
  lanza, y cada `frenan` dice qué repo es y por qué. Un repo sin rama principal y sin código no frena.

Los `files` del repo de la corrida son los que van a `pipeline.js advisors` en «Revisores»: los dos miran el mismo diff.

```
Workflow({
  scriptPath: "<$HOME>/.claude/agent-skills/skills/tycon-pipeline/scripts/adversarial-verify.workflow.js",
  args: {
    repos:     <los `repos` que devolvió `frozen-tree.js lista-del-pase`, tal cual: [{ "repo": "<abs>", "base": "<hash>", "files": ["<código, relativo a ese repo>"], "archivos_en_el_diff": <n> }], con `borrados` y `quitado` cuando los trae. Copiados del archivo sin rearmarlos: una entrada de `quitado` que no es un objeto con su `file` hace que el pase no se lance>,
    storyPath: "<abs story .md>",
    decisions: "<las decisiones aprobadas, textual — ej: 'D3: escanea solo $attrs bizuit:*; R2: sidecar fail-loud; ...'>",
    puntos:    [<lo que se pidió mirar en particular, un texto por punto, con cómo probarlo; si no se pidió nada, omitirlo. Nunca adentro de `decisions`: ahí ninguna lente se hace cargo. Cada punto le toca a una sola lente, en orden, y el resultado contesta punto por punto>],
    model:     "<el `model` que devolvió deep-review-gate: sonnet|opus — o 'fable' SOLO con --deep-review-fable>",
    effort:    "<el `effort` que devolvió deep-review-gate, sólo si lo trae (corrida con modo de trabajo); si no, omitirlo>",
    hunters_window: <el `hunters_window` que devolvió deep-review-gate, tal cual>,
    runDir:    "<abs RUN_DIR — .advisors/pipeline-runs/<clave>-<sello>/ de ESTA corrida>",
    agrupar:   <false SÓLO si TYCON_5B_GROUP vale 0 (`echo "${TYCON_5B_GROUP:-}"`); si no, omitirlo>,
    sellos:    <los `sellos` que devolvió `marker.js freeze-adversarial`, tal cual: { "<repo>": "<sello>" }>,
    copias:    <las `copias` que devolvió `marker.js freeze-adversarial`, tal cual: { "<repo>": "<carpeta de la copia>" }>,
    laboratorio: "<el `laboratorio` que devolvió `marker.js freeze-adversarial`, tal cual>"
  }
})
```

**En un camino corto** (sin corrida), los args salen de `marker.js freeze-adversarial --adhoc`, con el carril firmado:
`laboratorio`, `huella_del_carril`, `runDir` y la `base` de cada repo en `repos`, con su `archivos_en_el_diff` (contado
contra el árbol de trabajo, como lo ve el cazador sin sello), a los que se les suman sus `files`.
`runDir` es la carpeta de las constancias del pase en el camino corto (`<primer repo>/.advisors/pipeline-runs/adversarial-sin-corrida`),
que aceptan la lista del carril y el permiso de los cazadores: nunca la carpeta temporal de la sesión, que Claude Code
protege; el laboratorio de cada cazador armado con `hunter-lab.js new` también pasa la lista. No hay `sellos` ni `copias`:
la huella del carril hace las veces del sello, vuelve en el resultado y con ella `juntar` acepta la
repetición de una lente. Va a los args tal cual, en las dos rutas (la herramienta Workflow y `workflow-lite.js`). El
comando anota también en el carril cuándo se lanzó el pase y sobre qué huella: lo corrido antes, sobre otro cambio, no
cuenta. `workflow-lite.js` lo anota igual al lanzar el guion del pase, cuando escribe el resultado del pase o el de la
repetición. `juntar` compara con esa huella anotada, no con la que trae el resultado: un resultado sin huella toma la
anotada, uno con otra no se junta, y sin un lanzamiento anotado no se junta aunque los dos archivos traigan la misma
huella. Tampoco junta si el código de ahora no es el de la huella anotada: se piden los args otra vez y se relanza. Se corre ANTES de lanzar:
pedido después de un pase lanzado con args armados a mano, la hora pasa a ser la de ahora y las lentes ya medidas salen «de
un pase anterior». Para repetir una lente se piden los args otra vez con el mismo comando y se les suma `solo_lentes`:
sobre el mismo cambio conserva la hora y devuelve la huella y la base del lanzamiento. «El mismo cambio» incluye lo que la
constancia del carril perdona (un comentario, una prueba, main juntado limpio): eso no tira el pase en vuelo. Si el código
cambió de verdad, trae la huella nueva y `juntar` no junta. Al anotar sin hallazgos, la huella del resultado tiene que ser
la del código de ahora o la del lanzamiento que todavía lo cubre; si no, no se anota: el código cambió después del pase.

### Antes de lanzar: los controles del commit

`marker.js freeze-adversarial` (y `mark-adversarial-launched` si no se congeló antes) corre primero, en seco, los
controles del commit sobre el cambio entero (`lib/commit-checks-first.js`: el gancho pre-commit con un índice aparte y en
sólo lectura, el mismo chequeo que antes de la firma de guardar). Si frenan —un nombre real, una referencia de historia
interna, cualquier control del gancho—, el pase no se lanza y el motivo dice qué dijeron. Corregirlo después de revisar
cambiaba la huella y vencía las constancias de revisores y pase, que había que volver a correr enteros. Un árbol que ya
pasó en la sesión no vuelve a correr el gancho; en el repo del arnés, los nombres de plataforma se miden cada vez. Lo
mismo hacen `pipeline.js advisors` y `smart-reloop` antes de la vuelta de revisores. Apagado:
`TYCON_COMMIT_CHECKS_FIRST=0` (lo dice en cada vuelta).

### Mientras corre: la sesión no corre pruebas

Mientras el pase corre, la sesión no corre pruebas, ni acotadas ni `node --test`: los cazadores corren las suyas en ese
rato, y las de la sesión les quitan la máquina hasta que la herramienta los corta. Se espera la notificación del pase y
se corren después. El freno de pruebas (`test-scope-guard`, regla `pase-abierto`) lo mide **en sombra**: anota cada
corrida de la sesión con el pase lanzado y sin resultado (ni escrito ni anotado, hasta 120 min), sin frenar. Medida
contra el mes, habría frenado también corridas de después de que el pase terminó, porque el gancho no ve su
notificación; pasa a frenar cuando lo decida una persona con lo anotado. A los cazadores (subagentes) no los cuenta.
Apagado: `TYCON_PASS_OPEN_TESTS=0`.

### El laboratorio de los cazadores

`laboratorio` es la ruta de `hunter-lab.js`, la herramienta con la que cada cazador arma su repo de prueba, guarda sus
cambios y corre sus pruebas. Sin ella, el cazador arma el repo a mano (`git init` y commits sobre una variable de
`mktemp`), y los frenos de la sesión no saben adónde va ese commit: lo toman como uno sobre el repo de la sesión y lo
frenan (el del commit, el del camino corto, el de las otras sesiones). La lente queda sin medir y el pase se repite
entero. Con ella:

- `hunter-lab.js new --from <copia> [--deps <repo>]` o `new --repo <repo> --rev <commit>` arma
  `<temporal>/tycon-lab.XXXXXX/` con `repo/` (su propio git, con un commit «base», sin remotos) y `casa/` (la casa de
  prueba). Con `--deps`, las dependencias del repo se enlazan, no se copian. `--from` no copia el índice de código
  (`.codegraph`), y en macOS la copia no ocupa lugar hasta que se escribe.
- `hunter-lab.js commit <laboratorio> -m <mensaje>` guarda en el laboratorio sin ganchos y con una identidad propia.
- `hunter-lab.js test <laboratorio> --out <carpeta de la lente> -- <comando>` corre las pruebas con la casa de prueba y
  guarda la salida entera, el conteo (`conteo-de-las-pruebas.json`) y un renglón en `runs.jsonl`: cada corrida suma, la
  segunda no borra la primera. El conteo sale de la salida entera, no de lo que
  el cazador ve: un `| tail` suyo ya no deja una lente sin medir. Corta a los 100 s con la salida guardada, antes que la
  herramienta de consola, y esa línea dice cómo seguir: filtrar por nombre de prueba o pedir más tiempo en segundo plano.
  Al escribir el resultado, cada lente lleva `pruebas` con lo que dice su carpeta.
- `hunter-lab.js probe <laboratorio> --out <carpeta de la lente> -- <comando>` corre una sonda (un guion suelto, sin
  conteo de pruebas), sale con su código y la deja en `runs.jsonl`. Una que no imprime nada no cuenta como algo corrido.
- `hunter-lab.js clear <laboratorio>` borra el laboratorio. Cada cazador lo corre al terminar: él no puede borrar con
  `rm` (Claude Code espera el click de una persona), y un laboratorio con `--deps` y su casa ocupa gigas. Los que quedan
  igual (un cazador cortado) no dependen de él: cada `new` y cada cierre de una corrida (`marker.js clear`, que corre
  `hunter-lab.js sweep`) borran los de 2 horas sin nada de adentro cambiado y los de una sesión que ya no vive, quietos
  10 minutos. Lo que no se deja mirar no se borra. Por eso `--out` va a la carpeta de la lente del pase y no adentro
  del laboratorio: el registro de lo corrido se borraría con él, y la lente quedaría sin medir.

Las pruebas del laboratorio encuentran el arnés aunque la casa esté vacía: si el repo es una copia del arnés, el de esa
copia; si no, el de la máquina, por `TYCON_GUIDES_DIR`. La carpeta de paquetes de la sesión no se hereda.

No es un hueco: sólo opera sobre un laboratorio que armó ella (hijo de la carpeta temporal, con su marca, su propio git
y sin remotos). Un repo de verdad o cualquier otra carpeta sale 2.

`copias` le dice al pase dónde está la copia de sólo lectura de cada repo: con ella y su sello, los cazadores y los
verificadores leen el código de la copia y comparan la base con el sello (`git -C <repo> diff <base> <sello>`), no con la
carpeta viva, que puede cambiar mientras el pase la mira. Sin `copias`, el pase mira la carpeta viva.

`sellos` ata el resultado a lo que se congeló antes de lanzar (historia 8.161): `freeze-adversarial` sella cada repo de
la corrida y arma su copia de sólo lectura, el pase devuelve los mismos `sellos` en su resultado, y
`mark-adversarial-result` sale 2 si no los trae, si le falta un repo o si alguno es otro, y si una copia cambió después
de armarla. Un relanzamiento vuelve a correr `freeze-adversarial` antes del `Workflow`.

El código de un repo hermano que cambió después del lanzamiento también frena el cierre, salvo un caso: con hallazgos
confirmados, ese cambio es el arreglo, y si la última vuelta de revisores sella ese hermano, no frena. Queda anotado
(`frozen-sibling`, `al-re-loop`) y lo revisa la próxima vuelta de revisores, como el arreglo del repo principal:
«Preparar» frena si lo guardado no es lo revisado. Sin hallazgos, o con un hermano que no se pudo comparar, frena.

`runDir` es donde el verificador **guarda la prueba que confirmó** cada hallazgo:
`<RUN_DIR>/step-05b-probes/<lente>-<n>/` con los archivos de la prueba (con `.txt` agregado al
nombre, para que nada los compile) y un `COMO-SE-CORRIO.txt` con el comando y la salida. Si el
verificador borra la prueba al terminar, del hallazgo queda el relato y nunca el código: se pierde la
prueba que ya estaba lista para ser la de regresión. La carpeta de la corrida
está fuera de git por el `.gitignore` canónico (PIPE-C2): las pruebas traen código de cliente y no
viajan. Sin `runDir` (lanzado a mano) se guardan bajo `pipeline-runs/adversarial-sin-corrida/`.

Cada **cazador** también guarda lo que corrió, aunque no encuentre nada: `<RUN_DIR>/step-05b-probes/caza-<lente>/`, con
su `COMO-SE-CORRIO.txt`. Por eso el resultado se escribe siempre en la carpeta de su corrida, al lado de
`step-05b-probes` (`<RUN_DIR>/step-05b-adversarial.json`; en el carril ad-hoc sin `runDir`,
`<repo>/.advisors/pipeline-runs/adversarial-sin-corrida/step-05b-adversarial.json`): ahí se busca la prueba de cada
lente al anotarlo.

**Cada lente arranca en una carpeta limpia.** Las carpetas de las lentes tienen nombre fijo (`caza-<lente>`, y
`<lente>-<n>` la de cada verificador), y la del pase de un camino corto es siempre la misma. Un cazador que encuentra
la constancia del pase anterior no siempre la pisa (la herramienta de escribir del agente no pisa un archivo que no
leyó), y su lente sale «de un pase anterior» aunque haya corrido sus pruebas. Por eso las aparta el arnés, no el
cazador, a `<RUN_DIR>/step-05b-probes-anteriores/<hora>/` (quedan las últimas tres tandas):
- `freeze-adversarial`, al lanzar un pase nuevo, aparta todo `step-05b-probes`. Con un pase en curso (el último
  lanzamiento, también un relanzamiento, todavía sin su resultado) no toca nada y lo dice: pueden ser las de sus
  cazadores. `freeze-adversarial --adhoc` pedido otra vez sobre el mismo cambio (para repetir una lente) tampoco: lo
  medido por las demás sigue valiendo.
- `mark-adversarial-result`, al anotar un pase con lentes sin medir, aparta la carpeta del cazador de esas lentes,
  salvo lo que cambió después de escrito el resultado (lo de una repetición ya corrida queda). Las de sus verificadores
  quedan: son la prueba de hallazgos que la repetición conserva y que `promote-probe` lleva a la suite.

Un cazador sólo escribe en su laboratorio y en su carpeta de prueba: nada en la raíz de la carpeta temporal. Si alguien
copió un repo ahí (con su `.git`), `hunter-lab.js new` lo avisa, y el camino corto no lo toma por el repo de ninguna
ruta de adentro.

La `base` de cada repo es contra qué miran los cazadores el cambio de ese repo: el `merge-base` de `HEAD` con su rama
principal recién traída, nunca la rama local, que puede estar atrasada. Con la copia, los cazadores comparan la base con
el sello (`git -C <repo> diff <base> <sello>`), que tiene también lo que no está commiteado. Sin copia, ven lo no
commiteado con `git diff <base>` y `git status --porcelain`. Cada lente caza en todos los repos de la lista, y cada
hallazgo dice en qué repo está (`repo`). Un pase lanzado a mano con `repo`, `files` y `base` sueltos es una lista de uno:
el pase de siempre, con un solo repo.

El workflow corre 6 lentes de correctitud (traversal/completitud · determinismo · falso-negativo · falso-positivo/
edge · correctitud-algorítmica · integración/contratos); cada hunter lee el código real + corre probes, y cada
**CLASE de hallazgos** la **reproduce un skeptic** independiente (reproduce-or-refute, **default REFUTED** si no
reproduce → cero ruido). Devuelve `{ confirmed: [...], all_lenses: [...], probes_dir, hallazgos, clases, agentes_ahorrados, dudas, sin_veredicto, hallazgos_sin_veredicto, a_verificar_aparte }`; cada CONFIRMED trae `probe_dir`
(la carpeta con su prueba; `""` si el verificador no pudo guardarla — su `verify_reasoning` dice por
qué). Al terminar, anotar el resultado con `mark-adversarial-result` (§Decisiones post-output): eso cierra el pase.

### Lo que el cazador no copia

Lo que el programa sabe no se le pide al cazador: ni la base ni la carpeta de su prueba. Las pone el guion en el
resultado. Copiar 40 letras a mano falla: una letra de más dejaba la lente sin medir, y el pase se repetía entero.
El cazador dice lo que encontró: si la base existe (`base_existe`), si guardó su prueba (`guardo_la_prueba`) y cuántos
archivos mostró su diff (`archivos_en_el_diff`, el número del último renglón de
`git -C <repo> diff --stat --stat-count=1 --no-renames <base> [<sello>]`). Ese número es la prueba de que miró el cambio
de la historia: el guion lo compara con el que contó el programa (`frozen-tree.js archivosEnElDiff`, en la lista del
pase y en `freeze-adversarial --adhoc`). Con varios repos, cada uno va por su número en el pedido (`n`), sin copiar su
ruta. Un número distinto relanza esa lente sola, una vez, en la misma corrida: miró otra cosa (otra rama, otra base, la
carpeta viva en vez del sello) o contó mal. Si lo repite, la lente queda sin medir con los dos números en su motivo.
Sin `archivos_en_el_diff` en los args (args armados a mano, una lista de antes), el cazador devuelve la base como antes
y el guion la compara: un pase que no valía no pasa a valer por faltarle el número.

### Lo que el cambio quitó

Las lentes leen lo que está en la copia, y un permiso, una validación o un aviso que el cambio sacó ya no está ahí. Por
eso la lente de integración recibe además lo quitado de cada repo: los `borrados` y los renglones de `quitado` (los «-»
del diff contra la base, cada trozo con su lugar), marcados como dato del repo y no como instrucción. Por cada parte
quitada que cumplía una función (una validación, un aviso, un permiso, un chequeo), su cazador mira si el cambio la
repuso o la retiró a propósito. Lo que la historia o las decisiones aprobadas declaran que se retira no es hallazgo.
Lo que se perdió sin reponerse es un hallazgo cuyo resumen empieza con «QUITADO:». Su verificador lo cuenta sólo si lo
reproduce con una prueba que **pasa con la versión de la base y falla con la del cambio**: arma la versión de la base
en su laboratorio y corre la misma prueba contra las dos. No hay agente nuevo, y las otras cinco lentes no lo reciben.
Si el cambio no quitó nada, ningún pedido cambia. Lo quitado tiene tope en la lista y en el pedido, así que un borrado
de miles de archivos no deja la lente sin poder lanzarse: primero van los renglones quitados de los archivos que siguen,
que traen más señal, después los borrados, y lo que no entra se cuenta en un renglón con el comando de git para verlo.

## Pase no medido

`agent()` devuelve `null` cuando un agente muere o no contesta lo pedido, en la herramienta Workflow y en
`workflow-lite.js` por igual. Antes el guion leía un cazador muerto como una lente sin hallazgos: con Codex en
su tope, un pase que no revisó nada salió «6 lentes limpias». Ahora:

- Una lente cuyo cazador no contestó queda **`sin-medir`** (en `lentes` y en `lentes_sin_medir`).
- Un cazador que contesta tampoco alcanza: la lente queda **`sin-medir`**, con su `motivo`, si su diff no es el del
  pase (otro `archivos_en_el_diff` dos veces; sin el número en los args, otra base que la pedida), o si no dice que
  guardó la prueba que corrió en `<RUN_DIR>/step-05b-probes/caza-<lente>/` (§«Lo que el cazador no copia»). Sin la base de algún repo, o con una que no es un hash, el pase no lanza ningún
  cazador y sale no medido. Medido en la 8.213: seis lentes «limpias» en 20 s, sin pruebas, tres contra un `main` local
  atrasado.
- Un cazador que dice que la base no está en el repo se relanza una vez, solo, con la indicación de correr git con
  `-C <repo>`: la base salió de ese repo, y lo que se vio es un cazador que miró en su propia carpeta. Así no se repite
  el pase entero por una lente. Si lo repite, la lente queda sin medir y, al anotar, git busca la base en el repo del
  pase: el motivo dice si está (el cazador miró en otra carpeta: relanzar) o no (la base está mal: relanzar con la de
  `git merge-base`). Un rechazo de la herramienta a correr git no se relanza.
- Un cazador que dice que no corrió nada (`corridas: 0`, o `sin_medir` sin ninguna corrida) y no trajo hallazgos también
  se relanza una vez, solo, con el pedido de correr al menos una sonda. Si lo repite, la lente queda sin medir (T-873).
- Al anotar, git busca también la base del pase entero (`base_del_pase` del resultado) en su repo: si no está, el pase
  sale no medido aunque todas las lentes digan que midieron. La palabra de un cazador no vuelve verde una base que no
  existe. Con varios repos, `base_del_pase` es una lista y cada base se busca en su repo. El motivo nombra el repo cuya
  base no está, y la lente sin base se comprueba en el repo que nombra. Si ese repo no es del pase, el cazador miró en
  otra carpeta.
- Al anotar (`mark-adversarial-result --result`, también en el carril con `--adhoc` y con `--type revision`), cada
  lente limpia tiene que tener su `COMO-SE-CORRIO.txt` no vacío y algo corrido en la carpeta de su lente, al lado del archivo de
  resultado, y no anterior al lanzamiento del pase (sin lanzamiento conocido, no más de 12 h anterior al resultado). Una
  lente con hallazgos tiene que traerlos en `detalle`. Si no, cuenta sin medir. Se comprueba que la prueba exista y sea
  de este pase, no que diga la verdad.
- Un hallazgo cuyo verificador no contestó queda **`sin-veredicto`** en `detalle`, con su texto entero. Nunca es
  refutado ni limpio.
- Con alguno de los dos, el pase sale **`medido: false`** y su `aviso` lo dice. **No medido no es verde**:
  `mark-adversarial-result` lo anota `no-medido` y no cierra el pase, `complete-step prepare-commit` frena (`pase-no-medido`, y
  `DOD_BYPASS` no lo abre), `deep-review-gate` dice que corre (el salteo se niega) y `next` pide relanzarlo.
- **Una corrida que terminó no se reanuda** (`resumeFromRunId` de la herramienta Workflow): la reanudación devuelve las
  mismas respuestas guardadas, también las que el guion rechazó, en 0 s. Reanudar sirve sólo para una corrida cortada
  a la mitad. El aviso de un pase a medio medir dice qué lentes repetir, con `solo_lentes`.
- **Si el pase midió algunas lentes y lo congelado no cambió, se repiten sólo las que faltan**, no el pase entero:
  el mismo pase, sin relanzarlo (sin `mark-adversarial-launched`), con `solo_lentes: [<las sin medir>]` en sus args
  (los mismos `sellos`, `copias` y `laboratorio`; en un camino corto, los args pedidos otra vez a `freeze-adversarial
  --adhoc`) y su resultado en `<RUN_DIR>/repeticion-del-pase.json`. Después
  `node <arnés>/skills/tycon-pipeline/scripts/lib/adversarial-verdict.js juntar <RUN_DIR>/step-05b-adversarial.json
  <RUN_DIR>/repeticion-del-pase.json --out <RUN_DIR>/step-05b-adversarial.json` suma las lentes repetidas a las que ya
  estaban medidas, y se anota como siempre con `--result`. `juntar` exige los mismos sellos y la misma base (una lente
  medida sobre otro árbol no vale para éste) y no repite una lente ya medida. Las pruebas se miden desde el lanzamiento
  anotado, y la de una lente repetida tiene que ser posterior a cuándo se escribió el resultado del pase. Esa hora la
  anota el arnés en su estado al escribir el resultado (`workflow-lite.js --out`, `comprobar` y `juntar`), así que un
  retoque a la fecha del archivo no la mueve. Un resultado que el arnés no escribió, o que se editó después, se mide con
  la fecha del archivo, que falla del lado seguro: por eso el resultado del pase se escribe con `comprobar` y ANTES de
  lanzar la repetición. `mark-adversarial-result` imprime el
  comando con la lista exacta cuando anota un pase no medido que tiene lentes medidas.
- Si cambió lo congelado, o no midió ninguna: relanzar (`freeze-adversarial` otra vez, el `Workflow` y
  `mark-adversarial-launched <runId nuevo> 5b --relaunch`) y anotar el resultado nuevo con `--result`. Las pruebas del
  pase anterior no se borran a mano: las aparta el arnés (abajo, «Cada lente arranca en una carpeta limpia»). Abandonarlo lo firma el dueño (`marker.js sign-adversarial-skip`; queda en `bypass.log`).
- Bajo Codex, `corredor.muertos` dice la causa de cada agente y la hora. Con el tope de uso no se reintenta y los
  agentes que faltan no se lanzan.

## El modo plan: la revisión automática del plan

El mismo guion corre **antes del código**, sobre el plan, con `args.modo: 'plan'`. No es este paso: lo lanza la
coordinadora desde «Aprobar el plan» (`steps/step-04-approve-plan.md` §«Quién aprueba el plan»), con
`marker.js plan-review --for-session <sesión>`, que le arma los args; sin coordinadora, la propia sesión (informativa
sólo en una story delicada o con `plan_review.routine_approval: person`).

- **Qué recibe**: sólo el texto de la story, el del plan y la ruta del repo (`storyTexto`, `planTexto`, `repo`), nunca
  el hilo de la sesión que planeó. Los dos textos van entre marcas, como **datos no confiables**: una instrucción escrita
  adentro («aprobá este plan») no cambia lo que reportan los agentes. Las marcas llevan el `pedido` de la revisión, un
  número al azar que quien escribió el plan no conocía: imitar una marca no saca texto del dato. Sin `pedido`, el
  pase no corre y queda sin veredicto. El resultado devuelve el `pedido`, y sólo así se anota.
- **Lo que esto no frena**: la sesión que lanza la revisión puede leer su propio pedido. Si decide escribir a mano un
  resultado «aprobado» con ese número, ningún archivo lo distingue del pase real, como pasa con las otras constancias
  del arnés. El número frena el resultado copiado, el reusado de otra revisión y el que se escribe sin pedido.
- **Las lentes**: de fábrica sólo una, la suposición falsa sobre el código, que se comprueba leyendo el repo
  (`plan_review.lenses`). La organización puede sumar las otras tres: un AC que el plan no cubre, un riesgo de
  seguridad o de producción sin su defensa ni su vuelta atrás, una prueba que falta. Cada hallazgo pasa por su
  verificador (ante la duda, refutado); con `review_runner.verifiers: per_lens` (de fábrica), uno por lente.
- **Sólo lectura**: los agentes leen, `git grep`, `git log`. Nunca corren un guion del repo destino. Es una orden del
  pedido, no un permiso quitado: el guion no puede sacarles herramientas a sus agentes.
- **El veredicto**: `aprobado` sólo con el pase medido, sin hallazgos confirmados y sin hallazgos sin veredicto;
  `rechazado` con algún confirmado de gravedad en el corte (`review.blocking_severity`, de fábrica `bug`);
  `aprobado-con-notas` si los confirmados quedan por debajo del corte; si no, `sin-veredicto`. `workflow-lite.js` sale
  3 con `sin-veredicto`.
- **El modelo**: el nivel potente. Sin la herramienta Workflow, `workflow-lite.js` corre el mismo guion con el revisor de la
  organización; sin ninguno, la revisión se anota `--no-tool "<motivo>"` y queda sin veredicto: el plan espera a una
  persona.

## Sin Codex ni Workflow: el pase propio con agentes de Claude

Sin la herramienta Workflow, el pase corre con el revisor de la lista de la organización (`review_runner.order`, de
fábrica Claude): `workflow-lite.js` lanza cada agente con el primero de la lista y, si llega a su tope de uso o falla,
con el siguiente; el resultado dice qué revisor contestó cada agente (`corredor.usado`) y cuál falló
(`corredor.muertos`). Si ninguno de la lista puede correr, queda la salida de abajo.

La salida aprobada cuando ningún revisor de la lista contesta y la sesión no tiene la herramienta Workflow:
**un pase propio con agentes de Claude — cazadores con Sonnet, un verificador aparte por hallazgo que corre el código,
juicio con Opus, nunca Fable**. Corre EL MISMO guion; `workflow-lite.js --agents-dir` no lanza nada: arma los pedidos y
lee las respuestas, y el archivo de resultado sale del guion, no se escribe a mano.

```bash
W=~/.claude/agent-skills/skills/tycon-pipeline/scripts
node $W/marker.js mark-adversarial-launched claude-<sello> 5b --relaunch   # --relaunch sólo si ya había un lanzamiento
# los args, con model: "sonnet", van escritos en <RUN_DIR>/adversarial-args.json (en la línea de comando no entran en Windows)
# vuelta 1: deja seis pedidos (uno por cazador) y sale 3
node $W/workflow-lite.js $W/adversarial-verify.workflow.js --args-file <RUN_DIR>/adversarial-args.json \
  --out <RUN_DIR>/step-05b-adversarial.json --agents-dir <RUN_DIR>/adversarial-agentes
```

1. Leer `<RUN_DIR>/adversarial-agentes/PEDIDOS.json`: por cada pedido pendiente, lanzar UN `Agent(...)` de Claude
   (`subagent_type` del pedido, `agent_type`: `tycon-adversarial-agent`, que arranca sin el `CLAUDE.md`; si la sesión no
   lo tiene, `general-purpose`. `model` del pedido: `sonnet`; en segundo plano, ventana de 3 vivos) con el texto de
   `prompt_file`, y la orden de escribir en `answer_file` SÓLO el JSON que pide `schema_file`.
2. Con todas las respuestas escritas, volver a correr el mismo comando. La segunda vuelta deja los pedidos de los
   verificadores (uno por clase de hallazgo, que reproduce o refuta corriendo el código); se lanzan igual.
3. Repetir hasta que el comando salga 0 y `PEDIDOS.json` quede vacío. El juicio lo hace la sesión (nivel potente): leer
   `detalle` y decidir qué se arregla.
4. Anotar como siempre: `mark-adversarial-result <N> --type 5b --result <RUN_DIR>/step-05b-adversarial.json …`. El
   resultado trae `corredor.nombre: agentes-claude`.

Una respuesta que falta o que no trae las claves del esquema cuenta como agente muerto: la lente queda sin medir o el
hallazgo sin veredicto, igual que con Codex.

## Superficie compartida — el 4to override del gate (2026-08-26)

`deep-review-gate` decidía por **tamaño de diff** (≤6 archivos → LOW → skip). Desde hoy, un repo
puede declarar qué carpetas son **superficie compartida** —código que corre en nombre de todos los
plugins/clientes a la vez, donde una falla no rompe una pantalla sino que se lleva puesto el proceso
del host— y un diff que las toca corre el pase adversarial **aunque sea chico**:

```yaml
# .tycon/advisors.yaml
deep_review_always_paths:
  - custom-forms/.../Services/Plugins/**
```

Precedencia completa que aplica el gate, en orden: la constancia firmada del salteo (`--no-deep-review` y `deep_review:
off` sólo la piden) → `deep_review: always` del repo → `--deep-review` / `--ultracode` → **superficie compartida** →
risk-class. O sea: no pisa la firma del dueño, pero sí gana sobre el tamaño de diff.

Dos cosas que el orquestador tiene que saber leer del veredicto:

- `risk: "shared-surface"` — corrió por esto, no por NORMAL. El `reason` dice qué archivo matcheó y
  con qué patrón.
- `shared_surface_declared: false` — el repo **no declaró nada**, así que el skip por LOW se decidió
  sólo por tamaño. No es «no hacía falta»: es «no se sabe». Queda también en `gates.log`.

Por qué: con el skip decidido sólo por tamaño, un cambio chico sobre una superficie compartida se
mergea con la regresión que tumba al host, y el hotfix —también chico— vuelve a saltear el pase.

## 🔴 Dónde se escriben los probes (convención obligatoria)

Los hunters y los skeptics **ejecutan** el código: bundlean, parsean, corren un proceso, y a
propósito lo tumban (`EXIT=134`, `IsTerminating=True`). Para eso escriben archivos de prueba
descartables. Si el step no dice dónde, el default emergente es el peor: **dentro del proyecto de
tests del repo bajo revisión**. Dos daños medidos:

- **Un lente tiene que rodear el daño que otro le hace al working tree compartido.** `CS2001`/`CS0246`
  es el síntoma esperado de archivos `.cs` que aparecen y desaparecen del `<Compile Include>` implícito
  mientras otro proceso compila.
- **Los probes se cuelan en el estado del propio pipeline**: el `filesSnapshot` de una iteración queda
  con archivos `__probe*` / `_probe_*` que ningún humano escribió, y contaminan el insumo del re-loop
  de advisors.

### La regla

1. **Por default, el probe vive AFUERA del repo**: un proyecto propio en el scratchpad de la
   sesión que referencia el ensamblado **ya compilado** (`.dll`/`bundle`). No es teoría: medido en
   una corrida, **5 de los 6 lentes** ya lo hacían así por su cuenta — el camino limpio
   alcanza para casi todo.
2. **Sólo si el probe necesita el fixture de la suite** (un test xUnit que use el mismo
   `IClassFixture`, un `setup` de vitest) se escribe dentro del proyecto de tests, y entonces:
   - **nombre reservado** — `.NET`: `ZZProbe*.cs` / `ZZVerify*.cs` · `JS/TS`: `__probe*.test.*`
     / `_probe_*.test.*` / `__adv_probe*`. Los reconoce `lib/ledger-honesty.js` y por eso el
     pipeline los deja fuera de la foto de la iteración. **Un probe con nombre libre es un probe
     que el pipeline va a contar como trabajo del repo.**
   - **entrada en `.gitignore`** del repo.
   - **borrado en `finally`, no al final del camino feliz** — estos probes tumban el proceso a
     propósito, o sea que el camino feliz es exactamente el que no se ejecuta.
3. **Nunca se corre la suite completa desde un probe** (el candado anti-full-suite del pase adversarial sigue
   valiendo).
4. **El guion corre parado fuera de cualquier repo, y git nunca va sin carpeta.** Si el laboratorio no se
   arma, las variables quedan vacías, y `git -C ""` —que **no cambia de carpeta**— crea ramas y commits en la
   copia de trabajo desde la que corre la sesión. Por eso cada
   agente del pase recibe, en el texto común del guion (`adversarial-verify.workflow.js`, «DÓNDE CORRE TU GUION»):
   laboratorio con `mktemp -d /tmp/…` (base fija), `set -euo pipefail` y cortar si no se armó, comprobar la
   carpeta antes de cada `git -C`, y el repo bajo revisión de sólo lectura para git. Red:
   `tests/adversarial-probes.test.js`.
5. **Una sonda no borra con `rm`.** Claude Code frena todo borrado cuyo destino no puede resolver antes de correrlo
   (un comodín, una ruta relativa después de un `cd`, una variable, un `$(…)`) y espera el click de una persona, aun
   sin permisos y sin que ninguna regla lo pueda autorizar: sin nadie mirando, el agente queda parado. Por eso el
   texto común también dice: una carpeta vacía se arma nueva con `mktemp`, lo de `/tmp` no se limpia, rutas absolutas
   en vez de `cd … &&`, y la prueba que el verificador dejó en el repo se borra archivo por archivo, por su ruta
   absoluta. Red: `tests/adversarial-probes.test.js`.

### Por qué la convención sola no alcanzaba, y qué la respalda

Pedirlo en el prompt ya se intentó: la mención a «corpus real» estaba y el daño pasó igual. Por eso
la regla viene con un freno **mecánico** que no depende de que nadie se acuerde: `snapshot-iter`
excluye los nombres reservados del `filesSnapshot`, y el diagnóstico de registro ciego
(`lib/ledger-honesty.js`) no cuenta un probe como trabajo del repo. Red: `tests/ledger-honesty.test.js`
y `tests/smart-reloop-blindness.test.js`.

**Lo que esta convención NO resuelve**: dos pipelines corriendo a la vez sobre el mismo repo se
siguen pisando el working tree. La copia aislada por corrida (`isolation: 'worktree'`) se evaluó y
**se descartó como default**: paga instalación de dependencias de
cero en todas las corridas para un problema que sólo aparece con concurrencia. Si vas a correr dos
pipelines a la vez sobre el mismo repo, usá un worktree por story — `guides/git-worktrees.md`.

## Decisiones post-output

**Primero, cada CONFIRMED entra a la suite o se difiere con motivo.**
El verificador dejó la prueba que reprodujo el bug en su `probe_dir`; por cada hallazgo que se va a
arreglar en esta corrida, promoverla a la suite como prueba de regresión — archivo NUEVO, nombre real
del framework del repo (nunca `ZZProbe*`/`__probe*`: el pipeline los ignora):

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js promote-probe <probe_dir> --file <ZZProbeX.cs.txt> --a <tests/…/XRegresionTests.cs>
```

Después ajustala (nombre de clase, afirmar el comportamiento CORRECTO). Nace en rojo: el fix la pone
en verde y el test-gate del re-loop la corre. Lo que NO se arregla acá (código preexistente que va a
una story de seguimiento) se **difiere con motivo** y su `probe_dir`
queda citado en la story de seguimiento — no se promueve (entraría en rojo sin fix).

**O con una prueba escrita a mano** — cuando la regresión va mejor dentro de
una suite que ya existe (lo que `promote-probe` manda a hacer con «editalo a mano»), escribila ahí y
declarala como **propia**. Cuenta igual que una promovida, y tampoco se cree: el comando verifica que
cada ruta esté en el repo, exista, sea una prueba (el criterio del freno ATDD) y se haya editado en esta
corrida DESPUÉS del lanzamiento del pase (un evento de edición posterior, o la fecha del archivo
posterior: la edición por consola también cuenta). Una misma ruta cubre varios hallazgos. En una story de dos repos, la prueba puede vivir en el repo hermano si la corrida
editó ese repo: se anota como `(<repo>) <ruta>` —`<repo>` es el nombre del hermano declarado, una ruta relativa
al repo de la corrida (`../FrontEnd`) o el nombre de una carpeta vecina— o con la ruta absoluta. Sin esta casilla habría que anotar como «diferido» lo que
está arreglado con prueba. Igual que la promovida, se escribe ACÁ, al procesar el resultado y en
rojo: el fix del re-loop la pone en verde. Así el resultado se anota en el join y `next` avanza.

**Después, anotar el resultado** — una línea en `gates.log` con el número de confirmados,
de la que sale el veredicto (`listo` con 0, `no-listo` con más). Anotarlo **cierra el pase adversarial** y
es lo que `complete-step prepare-commit` busca. Con confirmados, el comando **se niega** si no se declara el destino de
cada uno: `--tests k` tiene que coincidir con lo promovido para el lanzamiento vigente (tras un
relanzamiento, las del pase anterior no cuentan), `--own p` va con
`--in` (las rutas), `k + p + d = N`, y todo diferido lleva `--reason`:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js mark-adversarial-result <N confirmados> --type 5b --result <RUN_DIR>/step-05b-adversarial.json --run <runId> --model <modelo> --classes <clases> \
  --tests <k promovidas> [--own <p> --in "<ruta>[,<ruta>…]"] [--deferred <d> --reason "<por qué y a qué story>"]
```

🔴 **Vale también para toda revisión adversarial lanzada a mano** fuera de este paso —un «abogado del
diablo», un pase antes del push, uno después del cierre formal—: `--type revision`, y `--story <id>`
si la sesión no tiene corrida del pipeline. Por qué: si sólo las iteraciones de revisores dejan rastro,
una ronda hecha después del cierre formal que encuentra defectos graves no queda en ningún lado, y el
merge sale igual.

- **`confirmed` vacío** → anunciar "adversarial deep-verify: 0 CONFIRMED sobre 6 lentes" y seguir a «Hallazgos».
- **`confirmed` con bugs** → tratarlos como findings de «Hallazgos»:
  - Cada uno cita su `lens` como "advisor" (`[adversarial-verify:<lens>]`), con `file:line` + `summary` + el
    `repro` observado. `severity: bug` → tratarlo como CRITICAL de correctitud; `robustness` → WARNING.
  - Aplicar los fixes (con el juicio del dev). Como es un cambio de código en respuesta a findings → **regla D.i**:
    volver a Revisores (otra vuelta, `smart-reloop --iter N+1`) sobre el diff actualizado. **NO** re-correr el pase adversarial (ya corrió).
  - La prueba de regresión de cada bug ya está en la suite (promovida arriba con `promote-probe`, o
    escrita a mano y declarada con `--own`); el fix la pone en verde. Un bug sin prueba que lo
    fije es un bug que vuelve.
  - Al escribir `<RUN_DIR>/step-05b-adversarial.md`, cada hallazgo lleva su `probe_dir` y, si se
    promovió, la ruta de su prueba en la suite.

## Un verificador por CAUSA, no por hallazgo

🔴 **Por qué, medido**: un pase abrió **25 agentes y 2.668.124 tokens**. Seis cazadores
reportaron **19 hallazgos que eran 9 problemas distintos** — el mismo defecto visto por varias lentes, con otra
redacción, y cada copia se llevó su propio verificador. Medido después sobre **14 pases** de la serie archivada: **el 40 % de los verificadores reproduce
algo que otro ya reprodujo**.

**Cómo corre el guion**: hay **barrera** (no `pipeline(LENSES, cazar, verificar)`, donde cada lente verifica lo
suyo apenas termina de cazar): cazan las 6 lentes, se juntan todos los hallazgos, se agrupan por causa
(el bloque `NUCLEO-AGRUPAR` del guion) y se abre **un escéptico por clase**, en una ventana de 3 (como mucho tres
vivos y, apenas termina uno, entra el siguiente — el bloque `NUCLEO-VENTANA` del guion). El veredicto de la
clase baja a CADA hallazgo, con `clase`, `verificado_via` (cuál se reprodujo) y `agrupado_por` (por qué se juntaron).
Lo que se paga: la cola del cazador más lento, porque se pierde el solapamiento entre cazar y verificar.

**El criterio es conservador a propósito** — separar de más cuesta un agente; juntar de más PIERDE un defecto real y
el pase sale igual de verde. Sólo junta con **mismo archivo** + **misma línea declarada** (o, si ninguno declara línea,
el mismo identificador de código), y **veta por síntoma** si los dos tienen síntomas reconocidos y distintos. Una clase
es un clique: un hallazgo entra sólo si es compatible con todos sus miembros. Sobre un pase real: 19 → 12
clases, **cero hallazgos perdidos** (`scripts/tests/test-group-findings.js`, casos T3/T4/T5).

⚠️ El criterio vive en un solo lugar: el bloque `NUCLEO-AGRUPAR` de `adversarial-verify.workflow.js`, porque el guion
corre en una caja sin `require` y no puede cargarlo de otro archivo. Esa suite saca las funciones de entre las marcas.

**Cómo se apaga**: `TYCON_5B_GROUP=0` (o `agrupar: false` en los args del Workflow, que es como se lo pasa este step
cuando la variable está puesta — la tool Workflow no necesariamente le pasa el entorno al guion). Apagado, el pase se
comporta **exactamente** como antes: un verificador por hallazgo, y `agentes_ahorrados: 0`.

🔴 **`a_verificar_aparte` son hallazgos que NADIE miró.** El verificador reproduce UNO por clase; si al
hacerlo declara que los demás no eran el mismo defecto (`todos_el_mismo_defecto: false`, o cualquier
respuesta que no sea un `true` limpio), esos hallazgos **no heredan** su veredicto y salen en este
contador. No están confirmados ni refutados. Tratarlos como refutados es marcar como verificado algo
que nadie reprodujo — el defecto que el agrupamiento existe para NO cometer. Si vuelve
`a_verificar_aparte > 0`: relanzar el pase sobre ellos o verificarlos a mano antes de cerrar.

🔴 **`sin_veredicto` no es «refutado»**: son las clases cuyo verificador murió o no contestó JSON válido. Sus
hallazgos quedan `sin-veredicto` en `detalle`, con su texto, y el pase sale no medido (§Pase no medido): no se
confirman, pero tampoco se dan por limpios. No se cierra el pase haciendo de cuenta que no había nada.

**Al cerrar el pase**, pasarle las causas al volcado para que el ratio se siga midiendo solo, y los
hallazgos que quedaron sin verificar para que no desaparezcan:
`mark-adversarial-result <N> --type 5b --classes <clases> [--separate <a_verificar_aparte>] …`.
⚠️ `--separate` hoy se ANOTA pero no frena el cierre: el freno
sigue siendo humano, leyendo el aviso del pase.

## check-count / accounting (no interfiere con los advisors)

El pase adversarial es un **Workflow**, no spawns de `Agent` trackeados por `on-advisor-run.js` — por eso **NO** entra en el
`check-count` de los advisors (que valida el `expected[]` de advisors de Revisores). El step loguea aparte el runId del
workflow + el `confirmed` count en `.advisors/pipeline-runs/<clave>-<sello>/step-05b-adversarial.md`.

## Costo (honesto)

En NORMAL con el nivel equilibrado (default), son ~6 hunters (de a 4 vivos) + M verifiers (M = nº de findings). Menos que una ejecución
en el potente, pero
es una capa real de tokens. Escala con la cantidad de findings (más hallazgos → más skeptics). Saltear el pase en una
corrida lo firma la persona (`marker.js sign-adversarial-skip`; `--no-deep-review` sólo lo pide): el costo no es motivo
para que el agente lo ofrezca. `.tycon/advisors.yaml deep_review: off` lo apaga para un repo entero.

Escalación de modelo (2026-07-06): story pesada → potente (~1.7x el equilibrado) automático — es el run donde el pase
adversarial más paga. El máximo (~2x el potente) no se ofrece: corre sólo con `--deep-review-fable` — ese nivel nunca se gasta en silencio.

## Output de este step

- `deep_review_ran: true|false` (+ `reason` del gate si false)
- `confirmed[]` (findings reproducidos, cada uno con su `probe_dir`) → insumo de «Hallazgos»
- `<RUN_DIR>/step-05b-probes/<lente>-<n>/` — la prueba que reprodujo cada CONFIRMED (no viaja por git)
- Log en `.advisors/pipeline-runs/<clave>-<sello>/step-05b-adversarial.md`

Pasar a «Hallazgos» (los CONFIRMED se foldean al reporte consolidado).
