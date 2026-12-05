# Censo de reglas escritas que nada hace cumplir (T-517)

Las guías del arnés y los bloques del CLAUDE.md dicen «nunca» y «siempre» cientos de veces. Una regla en prosa sin un
freno ni una prueba depende de que el modelo se acuerde, y eso falla justo cuando hay apuro. Este informe las cuenta.

## Lo que dio

| | Cuántas |
|---|---:|
| Oraciones con «nunca» o «siempre» (84 archivos) | 845 |
| Con un freno o una prueba nombrados en su párrafo | 334 |
| Sólo con un revisor | 13 |
| Sólo nombran una herramienta que no frena | 88 |
| Sin nada a la vista | 410 |
| **Sin freno ni prueba** | **511 (60 %)** |
| Marcadas como regla (en mayúsculas, en negrita o al principio de la oración) | 241 |
| **Marcadas como regla y sin freno ni prueba** | **149** |

El CLAUDE.md de la máquina del dueño, medido aparte con `--extra` (sólo los números: tiene datos personales): 14
oraciones, 10 sin nada, 5 de las 7 marcadas sin freno ni prueba.

Dónde se juntan las marcadas sin control: el sitio de la organización (17), las convenciones de git (12), la
coordinación (11), la publicación del espejo (10), el formato de historias (10), la disciplina de pruebas (7) y la
guía de engram (6).

## Cómo leerlo

- **Es una cota de arriba.** Entra toda oración con la palabra, también las que describen cómo se porta una pieza
  («nunca sale 0»). Las marcadas son las que están escritas como pauta: ésas son el número que importa.
- **«Sin nada» es una candidata, no un veredicto.** El censo sólo ve un control si el párrafo, el renglón o el título
  de la sección lo nombra. Muestra a mano sobre 27 marcadas de las guías que más usa el agente (git, pruebas, estilo de
  respuesta, el índice): **unas 9 sí tienen un freno o un medidor que la guía no cita** (el `git push --force` a main y
  el `git add -A` los frena el freno de mano; el `npm test` sin filtro, el freno de pruebas; «nunca se pega lo que ya vive
  en un archivo», el medidor de estilo), **4 no son pautas** y **14 no tienen nada**. Juicio a ojo, sin correr los frenos.
- Así que hay dos arreglos distintos: a las que tienen control escondido les falta **citarlo** (barato, y el censo las
  pasa solas a «con freno»); a las que no tienen nada les toca **decidir**: hacerles un freno, una prueba, o bajarlas a
  recomendación.

Ejemplos marcados sin nada en la muestra: no commitear solo al terminar, no empujar sin que lo pidan, no hacer
`--amend` sobre lo empujado, `--no-ff` en los merges, mensajes de commit genéricos, `git config --global` sin pedido,
no lanzar la suite completa con subagentes corriendo.

## Volver a contarlo

```bash
node scripts/tools/unenforced-rules.js                   # el resumen
node scripts/tools/unenforced-rules.js --md <archivo>    # estas tablas
node scripts/tools/unenforced-rules.js --extra ~/.claude/CLAUDE.md   # sumando el CLAUDE.md de la máquina
```

Qué cuenta como regla, como control y cada tipo de evidencia está en la cabecera del guion. Sus pruebas:
`node --test scripts/tests/unenforced-rules.test.js`. Es un censo: sale 0 aunque encuentre reglas sin control, y 2 si
no pudo medir.

Las tablas de abajo las escribe el guion (`--md`), con los números de este commit. De las guías de integraciones
citan sólo dónde está la regla: esas guías nombran sus herramientas y este informe no.

## Por archivo

| Archivo | Reglas | Sin freno ni prueba | Sin nada |
|---|---:|---:|---:|
| `guides/organization-site.md` | 70 | 64 | 55 |
| `guides/maintaining/mirror-publishing.md` | 50 | 44 | 37 |
| `guides/coordination.md` | 50 | 44 | 31 |
| `guides/owner-signatures.md` | 30 | 23 | 22 |
| `guides/maintaining/installation-mechanism.md` | 34 | 26 | 18 |
| `guides/git-commit-conventions.md` | 18 | 16 | 16 |
| `guides/production-with-permission.md` | 18 | 18 | 15 |
| `story-format.md` | 20 | 18 | 15 |
| `guides/what-the-harness-does.md` | 17 | 16 | 15 |
| `guides/test-execution-discipline.md` | 20 | 14 | 14 |
| `guides/integrations/engram-workflow.md` | 15 | 12 | 11 |
| `guides/integrations/platform-connectors.md` | 15 | 13 | 9 |
| `guides/workflow-orchestration.md` | 12 | 10 | 9 |
| `guides/ci-gate.md` | 9 | 8 | 8 |
| `guides/automatic-reviews.md` | 9 | 7 | 7 |
| `guides/agent-architecture.md` | 12 | 10 | 6 |
| `INDEX.md` | 6 | 6 | 6 |
| `guides/maintaining/english-names.md` | 6 | 6 | 5 |
| `guides/integrations/gitlab-platform.md` | 5 | 5 | 5 |
| `guides/safety-guard.md` | 17 | 6 | 4 |
| `guides/maintaining/controls-bench.md` | 8 | 5 | 4 |
| `guides/integrations/ado-projects.md` | 4 | 4 | 4 |
| `guides/integrations/codegraph-mcp.md` | 4 | 4 | 4 |
| `guides/integrations/ollama.md` | 4 | 4 | 4 |
| `guides/integrations/solidtime.md` | 4 | 4 | 4 |
| `guides/response-style.md` | 4 | 4 | 4 |
| `guides/reviewer-packs.md` | 4 | 4 | 4 |
| `guides/reviewer-rules.md` | 4 | 4 | 4 |
| `guides/maintaining/bmad-contract.md` | 5 | 5 | 3 |
| `guides/git-worktrees.md` | 5 | 4 | 3 |
| `claude-md-blocks/response-style/executive.auto.md` | 3 | 3 | 3 |
| `claude-md-blocks/response-style/executive.es.md` | 3 | 3 | 3 |
| `guides/accov-governance-protocol.md` | 5 | 3 | 3 |
| `guides/integrations/ado-in-the-core.md` | 3 | 3 | 3 |
| `guides/integrations/clickup-platform.md` | 4 | 3 | 3 |
| `guides/maintaining/codex-divergence-inventory.md` | 6 | 3 | 3 |
| `guides/maintaining/context-budget.md` | 3 | 3 | 3 |
| `guides/working-with-a-coordinator.md` | 3 | 3 | 3 |
| `guides/advisor-rules-catalog.md` | 36 | 12 | 2 |
| `guides/maintaining/pieces-in-detail.md` | 212 | 8 | 2 |
| `guides/integrations/instinct-mining.md` | 5 | 5 | 2 |
| `guides/integrations/github-platform.md` | 3 | 3 | 2 |
| `guides/constitution.md` | 2 | 2 | 2 |
| `guides/definition-of-done.md` | 2 | 2 | 2 |
| `guides/harness-cost-tiering.md` | 7 | 2 | 2 |
| `guides/integrations/ado-queue-and-listings.md` | 2 | 2 | 2 |
| `guides/integrations/clocki-tracking.md` | 2 | 2 | 2 |
| `guides/integrations/gcs-mailbox.md` | 2 | 2 | 2 |
| `guides/pieces/guides.md` | 2 | 2 | 2 |
| `guides/wiki-topics.md` | 2 | 2 | 2 |
| `scripts/setup/harness/team-stories/CLAUDE.md` | 2 | 2 | 2 |
| `guides/pieces/metrics.md` | 10 | 8 | 1 |
| `guides/pieces/machine.md` | 11 | 7 | 1 |
| `guides/pieces/nightly.md` | 6 | 4 | 1 |
| `guides/estimates.md` | 3 | 2 | 1 |
| `guides/maintaining/maintaining-the-harness.md` | 2 | 2 | 1 |
| `claude-md-blocks/background-execution.md` | 2 | 1 | 1 |
| `claude-md-blocks/names/tool-names.codex.md` | 1 | 1 | 1 |
| `claude-md-blocks/response-style/detailed.auto.md` | 1 | 1 | 1 |
| `claude-md-blocks/response-style/detailed.es.md` | 1 | 1 | 1 |
| `guides/autonomous-mode.md` | 1 | 1 | 1 |
| `guides/harness-pieces.md` | 2 | 1 | 1 |
| `guides/maintaining/harness-audit.md` | 1 | 1 | 1 |
| `guides/maintaining/npm-package.md` | 1 | 1 | 1 |
| `guides/maintaining/vocabulary.md` | 1 | 1 | 1 |
| `guides/pieces/pipeline.md` | 2 | 1 | 0 |
| `guides/pieces/ci.md` | 10 | 0 | 0 |
| `guides/pieces/stories-and-publishing.md` | 2 | 0 | 0 |

## Las que no tienen nada a la vista

Primero las marcadas como regla (✱).

| Dónde | ✱ | Regla |
|---|---|---|
| `INDEX.md:73` | ✱ | \| **Correr CUALQUIER test** (vitest/jest/dotnet) — SIEMPRE antes de `npm test`/`dotnet test` |
| `INDEX.md:128` | ✱ | Fuera de una ejecución, NUNCA commitea ni empuja sin autorización explícita.** |
| `claude-md-blocks/names/tool-names.codex.md:16` | ✱ | 🔴 **Si una tool de esta tabla NO está en la sesión** (el deploy falló, el server no quedó registrado en esta máquina): **decilo explícitamente** ("no tengo la tool de X en esta sesión") y seguí sin ella — **NUNCA inventar un nombre ni s… |
| `claude-md-blocks/response-style/detailed.auto.md:30` | ✱ | **Nunca se pega lo que ya vive en un archivo.** |
| `claude-md-blocks/response-style/detailed.es.md:30` | ✱ | **Nunca se pega lo que ya vive en un archivo.** |
| `claude-md-blocks/response-style/executive.auto.md:53` | ✱ | **Nunca se pega lo que ya vive en un archivo.** |
| `claude-md-blocks/response-style/executive.es.md:53` | ✱ | **Nunca se pega lo que ya vive en un archivo.** |
| `guides/accov-governance-protocol.md:351` | ✱ | La guarda acusa SIEMPRE, sin que nadie haya tocado el producto. |
| `guides/agent-architecture.md:352` | ✱ | **Los Core no se listan — siempre corren.** |
| `guides/agent-architecture.md:438` | ✱ | Nunca modifican un skill BMAD. |
| `guides/agent-architecture.md:476` | ✱ | Nunca "el advisor decidió que está bien". |
| `guides/automatic-reviews.md:34` | ✱ | Siempre, sin preguntar (`plan_review.delicate: always`) |
| `guides/automatic-reviews.md:34` | ✱ | Nunca la coordinadora ni el arnés solos, aunque el perfil nombre `plan-approval:delicada` \| |
| `guides/ci-gate.md:56` | ✱ | Nunca `sin-portón` \| |
| `guides/ci-gate.md:310` | ✱ | 🔴 **`condition` y no `succeeded()` en los stages que dependen de éste.** En `main` el portón queda `Skipped`, y `succeeded()` evalúa la CADENA entera: un `Skipped` la envenena y el stage siguiente no corre NUNCA en `main` — sin error vi… |
| `guides/coordination.md:544` | ✱ | - **Firmas y decisiones van juntas, en una tanda por hora, y la tanda nunca frena el trabajo.** Lo que deja parada a una sesión va al dueño al instante. |
| `guides/coordination.md:589` | ✱ | - **Siempre repite el comando la sesión que lo pidió**, con o sin coordinadora. |
| `guides/coordination.md:694` | ✱ | Nunca el comando ni la pregunta. |
| `guides/coordination.md:886` | ✱ | - **Una sesión de fondo nunca queda esperando un permiso.** Lo que el cuadro no resuelve se niega con su motivo y una salida (hacerlo de otra forma, seguir sin él o pedírselo a la coordinadora), y queda en `gates.log` como `negado-de-fon… |
| `guides/coordination.md:1065` | ✱ | Nunca un 0 ni un número viejo. |
| `guides/coordination.md:1113` | ✱ | Nunca borra una fila ni le cambia el título o la hora prometida, y una hecha no vuelve atrás. |
| `guides/coordination.md:1191` | ✱ | - **Un número de historia nunca va solo.** El número puede ir, siempre con lo que hace dicho en palabras. |
| `guides/coordination.md:1289` | ✱ | - **Nunca se cierra un turno con «¿seguimos?».** Una sesión que espera recibe trabajo. |
| `guides/coordination.md:1366` | ✱ | \| Nunca cerrar un turno con «¿seguimos?» |
| `guides/git-commit-conventions.md:19` | ✱ | - NUNCA ejecutar `git commit` automáticamente al terminar de implementar. |
| `guides/git-commit-conventions.md:20` | ✱ | - NUNCA ejecutar `git push` sin que el usuario lo pida con esas palabras. |
| `guides/git-commit-conventions.md:69` | ✱ | - **NUNCA** mensajes genéricos: `"fix"`, `"update"`, `"sync"`, `"trigger rebuild"`, `"wip"`, `"changes"`, `"merge"`. |
| `guides/git-commit-conventions.md:70` | ✱ | - **SIEMPRE** lead con **QUÉ** cambió y **POR QUÉ**. |
| `guides/git-commit-conventions.md:89` | ✱ | ## Rebuild antes de commit — NUNCA commitear código que no compila |
| `guides/git-commit-conventions.md:141` | ✱ | - Siempre `--no-ff` (merge commit explícito) — no fast-forward. |
| `guides/git-commit-conventions.md:245` | ✱ | - `git push --force` a `main` o `master` → **nunca**, sin excepción. |
| `guides/git-commit-conventions.md:252` | ✱ | - `git commit --amend` sobre un commit ya pusheado → **nunca**. |
| `guides/git-commit-conventions.md:254` | ✱ | - La regla simple: **siempre commit nuevo**, salvo que el usuario pida amend explícitamente Y el commit no esté pusheado. |
| `guides/git-commit-conventions.md:258` | ✱ | - **NUNCA** `git config --global` sin pedido explícito. |
| `guides/git-commit-conventions.md:264` | ✱ | El commit SIEMPRE es **selectivo**: `git add` de los archivos puntuales que tocaste, nunca `git add -A` / `git add .`. |
| `guides/git-commit-conventions.md:272` | ✱ | Al hacer `git status` ahí vas a ver, **siempre**: |
| `guides/git-worktrees.md:69` | ✱ | - **El nombre del repo va adelante, siempre**. |
| `guides/git-worktrees.md:181` | ✱ | Nunca toca el checkout principal, uno bloqueado (`git worktree lock`) ni el de la sesión. |
| `guides/harness-cost-tiering.md:142` | ✱ | `max`: **NUNCA automático** — decisión explícita del dev (debugging gnarly, arquitectura ambigua) \| |
| `guides/harness-pieces.md:55` | ✱ | Nunca en carpetas numeradas. |
| `guides/integrations/ado-projects.md:117` | ✱ | (en la guía de la integración) |
| `guides/integrations/ado-projects.md:161` | ✱ | (en la guía de la integración) |
| `guides/integrations/ado-queue-and-listings.md:5` | ✱ | (en la guía de la integración) |
| `guides/integrations/clickup-platform.md:53` | ✱ | (en la guía de la integración) |
| `guides/integrations/codegraph-mcp.md:61` | ✱ | (en la guía de la integración) |
| `guides/integrations/codegraph-mcp.md:76` | ✱ | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:52` | ✱ | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:116` | ✱ | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:124` | ✱ | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:231` | ✱ | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:247` | ✱ | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:374` | ✱ | (en la guía de la integración) |
| `guides/integrations/gitlab-platform.md:98` | ✱ | (en la guía de la integración) |
| `guides/integrations/ollama.md:186` | ✱ | (en la guía de la integración) |
| `guides/integrations/ollama.md:274` | ✱ | (en la guía de la integración) |
| `guides/integrations/platform-connectors.md:39` | ✱ | (en la guía de la integración) |
| `guides/integrations/platform-connectors.md:172` | ✱ | (en la guía de la integración) |
| `guides/integrations/platform-connectors.md:193` | ✱ | (en la guía de la integración) |
| `guides/integrations/solidtime.md:44` | ✱ | (en la guía de la integración) |
| `guides/integrations/solidtime.md:57` | ✱ | (en la guía de la integración) |
| `guides/maintaining/bmad-contract.md:290` | ✱ | **Qué no hace nunca.** La limpieza de la 6 ni la migración que mueve las historias: el flujo de la 7 las ofrece, y el arnés no las corre. |
| `guides/maintaining/codex-divergence-inventory.md:79` | ✱ | > Si un matcher no matchea, el hook **no se dispara nunca** y no hay error. |
| `guides/maintaining/codex-divergence-inventory.md:167` | ✱ | Nunca pisa un `AGENTS.md` existente; el dev lo commitea una vez. |
| `guides/maintaining/context-budget.md:36` | ✱ | Las descripciones se cargan SIEMPRE para que el agente sepa cuándo invocar la skill. |
| `guides/maintaining/context-budget.md:121` | ✱ | Nunca imprime una ruta de transcripción ni un prompt: sólo números y el tipo. |
| `guides/maintaining/context-budget.md:126` | ✱ | **Sin transcripciones dice «no medido» con el motivo, nunca 0**, y una transcripción ilegible se cuenta aparte (`ilegibles`) sin cortar el reporte. |
| `guides/maintaining/controls-bench.md:323` | ✱ | diaria solo con `TYCON_CODEX=1`; y SIEMPRE que se toque la registración de hooks o el propio banco |
| `guides/maintaining/english-names.md:57` | ✱ | Nunca se cambia al nombre nuevo sin probar los dos. |
| `guides/maintaining/installation-mechanism.md:16` | ✱ | lo que corre la línea de arranque de cada sesión: engram si está prendido, `update` según la política, **el aplicador siempre**, comprobación de salud; sale 0 siempre |
| `guides/maintaining/installation-mechanism.md:95` | ✱ | Nunca `git pull`. |
| `guides/maintaining/installation-mechanism.md:149` | ✱ | Nunca al revés. |
| `guides/maintaining/installation-mechanism.md:336` | ✱ | - **Nunca se instala sin un plan**: una lista de efectos rota o ausente sale 2 nombrando el archivo; un `--check` que sale distinto de 0, un plan ilegible o uno al que algún paso no pudo anotarle una pieza («no pude anotar … en el plan»)… |
| `guides/maintaining/installation-mechanism.md:791` | ✱ | **El contenido nunca va a una salida, un registro ni al estado**; una clave sensible se avisa sin su valor. |
| `guides/maintaining/maintaining-the-harness.md:14` | ✱ | \| Cambiar una regla que tiene que estar SIEMPRE cargada en el `CLAUDE.md` de todos (estilo de respuesta, comunicación), o agregar un bloque nuevo |
| `guides/maintaining/mirror-publishing.md:46` | ✱ | Nunca queda adentro de la copia; se escribe ANTES de renombrar la copia a `--output` (si no se puede escribir, no hay copia: el renombre es el único punto sin retorno); un `--report` que apunta a un archivo que no es un listado del expor… |
| `guides/maintaining/mirror-publishing.md:101` | ✱ | Viven en el código (`EXCLUIDOS_SIEMPRE`), por repo y con su motivo, y **nunca salen, cubra lo que cubra «in»**: un `**` o un `scripts/**` no es error, se filtran y se cuentan (`excluidosFijos`). |
| `guides/maintaining/mirror-publishing.md:114` | ✱ | Nunca sale |
| `guides/maintaining/mirror-publishing.md:1171` | ✱ | La salida nombra parte, categoría y lugar (archivo y línea, o commit), **nunca el texto hallado**. |
| `guides/maintaining/mirror-publishing.md:1521` | ✱ | **Con el repo privado: no se recrea nunca**. |
| `guides/maintaining/mirror-publishing.md:1528` | ✱ | Nunca se pasa a público un repo con historia previa ni uno que dio 1. |
| `guides/maintaining/mirror-publishing.md:1711` | ✱ | Nunca el del árbol que se empuja: un árbol que trae un perfil no cambia de qué organización es la máquina. |
| `guides/maintaining/mirror-publishing.md:1804` | ✱ | - **la lista es siempre obligatoria**: sale del repo privado a una carpeta temporal de ese trabajo —nunca a un artefacto, que cualquiera baja— y el paso la borra al terminar. |
| `guides/organization-site.md:287` | ✱ | Nunca dice qué máquina ni qué persona lo hizo. |
| `guides/organization-site.md:393` | ✱ | - **Reglas candidatas a retiro: probadas, que nunca encontraron nada** (`reglas_candidatas`). |
| `guides/organization-site.md:675` | ✱ | **Cuando un dato nuevo necesita una versión más nueva del arnés.** Si lo que proponés en el perfil del equipo sólo lo lee una versión más nueva del arnés (los nombres de las sesiones, los niveles de las firmas, los canales de aviso…), el… |
| `guides/organization-site.md:898` | ✱ | Nunca aplica nada: las propuestas las decide una persona. |
| `guides/organization-site.md:1014` | ✱ | **Esta sección nunca se aplica sola**, aunque la organización tenga prendida «Los cambios de quien mantiene el sitio»: abre el pedido y lo aprueba una persona que no sea quien lo propone. |
| `guides/organization-site.md:1028` | ✱ | Nunca se borra algo con trabajo sin guardar, y el aviso de disco sólo muestra los comandos de limpieza. |
| `guides/organization-site.md:1033` | ✱ | Nunca se ofrece con un revisor, el pase adversarial o la revisión del plan en vuelo. |
| `guides/organization-site.md:1063` | ✱ | Siempre: en todas las historias. |
| `guides/organization-site.md:1156` | ✱ | Nunca en el repo que se prueba: el comando lo decide la organización, aunque llame a un guion del repo. |
| `guides/organization-site.md:1404` | ✱ | Nunca toca una aplicación que no sea una instancia demo. |
| `guides/organization-site.md:1448` | ✱ | Nunca hay una etiqueta `latest`. |
| `guides/organization-site.md:1581` | ✱ | - **La de vida, nunca contra `/healthz`.** `/healthz` da 503 con el sitio frenado por una configuración rota. |
| `guides/organization-site.md:1709` | ✱ | Nunca escribe `main` ni completa el pedido, aunque «Los cambios de quien mantiene el sitio» esté prendida: esa opción vale para el perfil y para operaciones, no para los repos de producto. |
| `guides/production-with-permission.md:24` | ✱ | Siempre un solo cuadro por sentencia: Claude Code no pregunta además por la puerta. |
| `guides/production-with-permission.md:326` | ✱ | **La consulta va siempre en línea.** El cuadro muestra el comando y nada más: lo que trae un archivo no se ve antes de aprobar, así que la puerta no acepta archivos. |
| `guides/production-with-permission.md:706` | ✱ | Nunca contra el clon que la máquina mantiene, que no trae los mismos bytes que la versión que se baja. |
| `guides/response-style.md:44` | ✱ | **El detalle nunca viaja solo**: queda guardado en un archivo y se entrega únicamente si la persona lo pide. |
| `guides/reviewer-rules.md:42` | ✱ | - **Sin credenciales, nunca.** La sección viaja a cada revisor. |
| `guides/reviewer-rules.md:81` | ✱ | - **Nunca frena el commit.** Lo que imprime también va tachado. |
| `guides/safety-guard.md:407` | ✱ | Nunca el contenido del archivo. |
| `guides/test-execution-discipline.md:30` | ✱ | - **NUNCA** `npm test` / `vitest run` / `dotnet test` **sin scope** mientras se itera. |
| `guides/test-execution-discipline.md:84` | ✱ | **Nunca full-suite + fan-out de subagentes simultáneo.** Si hay advisors/subagentes corriendo, **esperar** a que terminen antes de lanzar la suite completa (y viceversa). |
| `guides/test-execution-discipline.md:163` | ✱ | **Acotá los workers en la config** para que la suite completa **nunca** sature, aun cuando se corra entera: |
| `guides/test-execution-discipline.md:216` | ✱ | **Gotcha de observabilidad**: NUNCA validar una corrida larga pipeada a `tail`/`head` — deja ciego hasta el final. |
| `guides/test-execution-discipline.md:216` | ✱ | Siempre `> /tmp/run.log 2>&1` y leer el log. |
| `guides/test-execution-discipline.md:232` | ✱ | Nunca la suite entera: si no puede acotar, sale «estructural» y no corre nada. |
| `guides/test-execution-discipline.md:273` | ✱ | Nunca «el registro real no creció»: las sesiones del dev escriben ahí al mismo tiempo. |
| `guides/what-the-harness-does.md:120` | ✱ | Nunca al revés — así la historia no envejece mientras el código se le escapa. |
| `guides/what-the-harness-does.md:499` | ✱ | O sea que el lint de encabezados, el de la wiki y el portón de paridad pueden estar escritos, documentados, adoptados… y **no ejecutarse nunca**. |
| `guides/what-the-harness-does.md:539` | ✱ | **Por qué**: una story puede llegar a terminada con **toda la evidencia en regla** —smokes en navegador registrados, todos los ACs verificados, matriz verde, excepciones aprobadas— y sin que **ningún revisor la haya mirado nunca**. |
| `guides/wiki-topics.md:67` | ✱ | **Copiar siempre esta versión; no reescribir el `grep -lE` ingenuo.** |
| `guides/workflow-orchestration.md:41` | ✱ | Nunca improvisar sobre la marcha en tareas no triviales. |
| `guides/workflow-orchestration.md:252` | ✱ | **El agente NUNCA commitea/pushea sin aprobación explícita en el paso 3**, aunque todos los advisors reporten OK. |
| `guides/workflow-orchestration.md:583` | ✱ | La divergencia puede ser una decisión de implementación razonable, pero si **nunca vuelve al artefacto fuente**, las stories siguientes se construyen encima. |
| `scripts/setup/harness/team-stories/CLAUDE.md:7` | ✱ | **Nunca `git commit` ni `git push` sin que el dev lo pida explícitamente.** |
| `scripts/setup/harness/team-stories/CLAUDE.md:43` | ✱ | - **Nunca se implementa sin historia aprobada.** Si aparece algo nuevo durante la implementación, se actualiza la historia PRIMERO y después se codea. |
| `story-format.md:198` | ✱ | siempre. |
| `story-format.md:199` | ✱ | siempre. |
| `story-format.md:441` | ✱ | - Nunca usan lenguaje vago: NO "deberia funcionar bien", SI "retorna 409 Conflict con mensaje descriptivo" |
| `story-format.md:582` | ✱ | - La primera task SIEMPRE es **Salvaguarda de BD** o **Salvaguarda de estado**: verificar que las asunciones de la spec coinciden con la realidad del codigo/BD |
| `story-format.md:773` | ✱ | NUNCA commitear sin completarlo. |
| `story-format.md:916` | ✱ | - Nunca crear algo que ya existe — la seccion "Que existe hoy" previene esto |
| `story-format.md:945` | ✱ | NUNCA commitear sin completar: |
| `story-format.md:981` | ✱ | - 🔴 Una asuncion no verificada ("asumo", "probablemente", "no pude confirmar" de un research agent) **NUNCA** es base valida de esta seccion. |
| `story-format.md:983` | ✱ | **Por qué**: un error de runtime ("Unable to resolve service for type `UserContext`") puede generar una story `[ADAPT]` cuyo fix es LO OPUESTO al patron real (registrar `UserContext` en DI; los plugins hermanos NUNCA lo hacen — lo recibe… |
| `INDEX.md:27` |  | El agente lee estas guías **según la tarea**, no todas siempre. |
| `INDEX.md:36` |  | el comando `/office` (no cambia nada; lo que le escribís a una sesión nunca firma) · `commands/office.md` §«Escribirle a una sesión»; |
| `INDEX.md:106` |  | ## Regla siempre activa — CodeGraph |
| `INDEX.md:127` |  | - Engram (si la integración está prendida): siempre con `project:` (nombres canónicos en `guides/integrations/engram-workflow.md`). |
| `claude-md-blocks/background-execution.md:21` |  | Para sesiones largas, ofrecer aviso por Telegram al cierre de cada TANDA (nunca por agente — regla de avisos de progreso del bloque de estilo). |
| `claude-md-blocks/response-style/executive.auto.md:53` |  | Sin destino, el volcado gana siempre; por eso el orden. |
| `claude-md-blocks/response-style/executive.auto.md:62` |  | **Se agrupa por tanda** —nunca un mensaje por subagente; el corte es el checkpoint— y "te aviso cuando…" se dice una vez. |
| `claude-md-blocks/response-style/executive.es.md:53` |  | Sin destino, el volcado gana siempre; por eso el orden. |
| `claude-md-blocks/response-style/executive.es.md:62` |  | **Se agrupa por tanda** —nunca un mensaje por subagente; el corte es el checkpoint— y "te aviso cuando…" se dice una vez. |
| `guides/accov-governance-protocol.md:216` |  | - un hook nuevo que nunca fue smoke-tested; |
| `guides/accov-governance-protocol.md:351` |  | **en cualquier checkout limpio el mtime es la hora en que git escribió el archivo**, o sea siempre posterior a la medición. |
| `guides/advisor-rules-catalog.md:248` |  | ### ADVISORY (nunca bloquea) |
| `guides/advisor-rules-catalog.md:745` |  | Este catálogo es **append-only por semántica**: los IDs nunca cambian de significado. |
| `guides/agent-architecture.md:193` |  | Una clave fuera del vocabulario o una bandera que no existe hacen **inválido** al manifiesto: nunca se evalúan como falso. |
| `guides/agent-architecture.md:245` |  | Un mismo agente puede estar en dos grupos del mismo paquete (hermanos: `condicional` y `validacion`), nunca en dos paquetes ni repetido con el núcleo. |
| `guides/agent-architecture.md:472` |  | **Hardcodear la guía en el advisor** — siempre leer runtime desde el arnés (`~/.claude/tycon-harness/`). |
| `guides/automatic-reviews.md:91` |  | Corre siempre (`deep_review.delicate: always`) |
| `guides/automatic-reviews.md:91` |  | Corre siempre \| |
| `guides/automatic-reviews.md:165` |  | `always` para no preguntar nunca; |
| `guides/automatic-reviews.md:171` |  | `run` para correrla siempre; |
| `guides/automatic-reviews.md:185` |  | Lo decide el arnés, nunca la sesión: |
| `guides/autonomous-mode.md:86` |  | - **No firma lo del dueño.** Un plan delicado, un cambio a un control, lo que pide una contraseña y lo irreversible esperan su vuelta, siempre. |
| `guides/ci-gate.md:9` |  | > > Con "un solo dev, siempre en la misma máquina, con el arnés puesto", un control cuyo caso no > existe es ceremonia. |
| `guides/ci-gate.md:96` |  | Frena siempre si una línea manual nombra a un agente, una regla, una delegación o a nadie, o si el registro no se lee. |
| `guides/ci-gate.md:100` |  | Un registro **presente y malo** frena siempre, haya corte o no: dato malo es peor que dato ausente. |
| `guides/ci-gate.md:367` |  | Y `--staged` **ignora `--base`** a propósito: en un pre-commit lo de antes es siempre el último commit, no una rama remota. |
| `guides/ci-gate.md:380` |  | Exit 0 = al día · exit 1 = hay stories que no deberían haber llegado al servidor, **o no se pudo comparar** (no poder mirar nunca se reporta como limpio). |
| `guides/ci-gate.md:503` |  | **Quién la corre.** Siempre con código de afuera del pedido: |
| `guides/constitution.md:17` |  | Cada dev, en su máquina, nunca en un repo |
| `guides/constitution.md:51` |  | Lo que el núcleo hace va con un verbo genérico («avisar», «registrar horas», «indexar»), nunca con el nombre de una herramienta. |
| `guides/coordination.md:53` |  | Al dueño van cuatro cosas, siempre las mismas: |
| `guides/coordination.md:116` |  | `open` nunca reintenta. |
| `guides/coordination.md:122` |  | Si no puede traer `main` o crear la copia, dice el primer renglón del error y no abre: nunca arranca desde una punta vieja sin decirlo. |
| `guides/coordination.md:242` |  | La deuda vencida se dice siempre en el momento. |
| `guides/coordination.md:242` |  | `TYCON_FINISHED_OPEN_BACKGROUND=0` mira siempre en el momento. |
| `guides/coordination.md:264` |  | La foto que deja el arranque de cada sesión la muestran `status`, `/wip` y el aviso de la coordinadora, con su edad; para decidir se cuenta de nuevo, nunca con la foto. |
| `guides/coordination.md:320` |  | Por qué: un comando del agente que nunca vuelve, o un permiso que no le sale a nadie, deja a la sesión esperando para siempre. |
| `guides/coordination.md:354` |  | En la máquina corre **un pase adversarial por vez**, y nunca al lado de una ejecución grande de pruebas (el portón completo, de 100 suites o más, o las portables). |
| `guides/coordination.md:475` |  | Fuera de ese caso, «skip» del código lo contesta el dueño: pide la firma `review-skip`, su click o su «aprobado» en tu pestaña, nunca la delegación. |
| `guides/coordination.md:632` |  | Un pedido que nunca pidió entrar no se encola nunca: meterlo por primera vez es de la coordinadora. |
| `guides/coordination.md:635` |  | Un choque nunca lo toca, ni una ejecución cancelada. |
| `guides/coordination.md:687` |  | Por eso una coordinadora nunca le pasa al dueño un comando de firma de otra máquina. |
| `guides/coordination.md:884` |  | - **Lo aprueba sólo la persona, con su click en la pestaña de la coordinadora.** La coordinadora nunca, ni por delegación (`approvals.delegated_signing` no lo cubre), ni con un «aprobado» escrito, ni tocando la lista. |
| `guides/coordination.md:894` |  | Las herramientas que lleva son Bash, PowerShell, Edit, Write, NotebookEdit y WebFetch; el cuadro de preguntas y el plan, nunca. |
| `guides/coordination.md:898` |  | - **Si la persona contesta en la ventana de la sesión** o la sesión se cierra, el gancho muere y su renglón se cierra solo: nunca se pide un click por un pedido que ya no espera. |
| `guides/coordination.md:990` |  | Un archivo sin base se guarda sólo con `--force`; uno con la base vieja, nunca. |
| `guides/coordination.md:1088` |  | Lo pone el comando al guardarla y no cambia nunca, aunque cambie el título; uno cerrado no se reusa. |
| `guides/coordination.md:1186` |  | - **El comando va con su carpeta.** `cd <carpeta> && …`, nunca el comando suelto, y nunca una carpeta que ya se borró (un worktree mergeado). |
| `guides/coordination.md:1226` |  | - **Cada pedido al dueño viene completo.** La pestaña, los pasos y el comando entero, nunca «lo que te pasé». |
| `guides/coordination.md:1233` |  | - **Una sesión que termina recibe lo siguiente de lo aprobado en ese turno, o se cierra.** Siempre dentro del tope. |
| `guides/coordination.md:1250` |  | La excepción es el código que decide cosas y nunca se revisó. |
| `guides/coordination.md:1329` |  | \| Un número de historia nunca solo |
| `guides/definition-of-done.md:177` |  | La cadena de conexión de desarrollo (`appsettings.Development.json`) apunta a una base **real de sólo lectura** o a una réplica; nunca a una con escritura. |
| `guides/definition-of-done.md:245` |  | - **Datos de laboratorio**: la imagen es de un sitio de laboratorio o de prueba, con datos inventados; nunca de datos reales de un cliente. |
| `guides/estimates.md:15` |  | El archivo nunca se reescribe. |
| `guides/git-commit-conventions.md:29` |  | Usar siempre **HEREDOC** con mensaje multi-línea. |
| `guides/git-commit-conventions.md:52` |  | Línea en blanco, luego trailer `Co-Authored-By:` con el modelo exacto que implementó, tal como lo informa la sesión (bajo Codex, el modelo gpt que corresponda) — nunca el de un ejemplo. |
| `guides/git-commit-conventions.md:91` |  | **Regla obligatoria: Modificar → Build → Test → Commit.** En ese orden, siempre. |
| `guides/git-commit-conventions.md:234` |  | ## Lo que NO hay que hacer — nunca, bajo ninguna circunstancia |
| `guides/git-worktrees.md:68` |  | - **Sibling del checkout principal**, nunca adentro del repo. |
| `guides/harness-cost-tiering.md:183` |  | Un `team-repos.json` que no se puede leer, o un error dentro de `models`, deja los valores de hoy y lo dice (`models_problem`): nunca es «sin techo» callado y nunca frena. |
| `guides/integrations/ado-in-the-core.md:14` |  | (en la guía de la integración) |
| `guides/integrations/ado-in-the-core.md:22` |  | (en la guía de la integración) |
| `guides/integrations/ado-in-the-core.md:169` |  | (en la guía de la integración) |
| `guides/integrations/ado-projects.md:83` |  | (en la guía de la integración) |
| `guides/integrations/ado-projects.md:140` |  | (en la guía de la integración) |
| `guides/integrations/ado-queue-and-listings.md:166` |  | (en la guía de la integración) |
| `guides/integrations/clickup-platform.md:77` |  | (en la guía de la integración) |
| `guides/integrations/clickup-platform.md:96` |  | (en la guía de la integración) |
| `guides/integrations/clocki-tracking.md:144` |  | (en la guía de la integración) |
| `guides/integrations/clocki-tracking.md:154` |  | (en la guía de la integración) |
| `guides/integrations/codegraph-mcp.md:157` |  | (en la guía de la integración) |
| `guides/integrations/codegraph-mcp.md:182` |  | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:196` |  | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:243` |  | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:247` |  | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:374` |  | (en la guía de la integración) |
| `guides/integrations/engram-workflow.md:388` |  | (en la guía de la integración) |
| `guides/integrations/gcs-mailbox.md:46` |  | (en la guía de la integración) |
| `guides/integrations/gcs-mailbox.md:120` |  | (en la guía de la integración) |
| `guides/integrations/github-platform.md:40` |  | (en la guía de la integración) |
| `guides/integrations/github-platform.md:67` |  | (en la guía de la integración) |
| `guides/integrations/gitlab-platform.md:43` |  | (en la guía de la integración) |
| `guides/integrations/gitlab-platform.md:95` |  | (en la guía de la integración) |
| `guides/integrations/gitlab-platform.md:107` |  | (en la guía de la integración) |
| `guides/integrations/gitlab-platform.md:114` |  | (en la guía de la integración) |
| `guides/integrations/instinct-mining.md:68` |  | (en la guía de la integración) |
| `guides/integrations/instinct-mining.md:115` |  | (en la guía de la integración) |
| `guides/integrations/ollama.md:128` |  | (en la guía de la integración) |
| `guides/integrations/ollama.md:269` |  | (en la guía de la integración) |
| `guides/integrations/platform-connectors.md:32` |  | (en la guía de la integración) |
| `guides/integrations/platform-connectors.md:93` |  | (en la guía de la integración) |
| `guides/integrations/platform-connectors.md:115` |  | (en la guía de la integración) |
| `guides/integrations/platform-connectors.md:242` |  | (en la guía de la integración) |
| `guides/integrations/platform-connectors.md:254` |  | (en la guía de la integración) |
| `guides/integrations/platform-connectors.md:269` |  | (en la guía de la integración) |
| `guides/integrations/solidtime.md:22` |  | (en la guía de la integración) |
| `guides/integrations/solidtime.md:44` |  | (en la guía de la integración) |
| `guides/maintaining/bmad-contract.md:232` |  | Si no puede (sin red, o un guion que no arranca), la máquina sigue con la 6, lo dice y lo reintenta al día siguiente: nunca queda una 7 sin sus dependencias. |
| `guides/maintaining/bmad-contract.md:283` |  | Una pregunta que no conoce para todo: se contesta en un pedido al arnés, nunca se adivina. |
| `guides/maintaining/codex-divergence-inventory.md:17` |  | No se arregla con la tabla de equivalencias (sólo toca advisors): se > arregló con una **nota agnóstica en la prosa del skill** (el skill de horas + steps del pipeline) > que dice "usá la variante que exponga tu sesión, nunca concluyas '… |
| `guides/maintaining/controls-bench.md:89` |  | Contesta una sola pregunta: *¿este revisor sigue vivo?* Un revisor que se murió en silencio no emite su hallazgo crítico, el pipeline nunca frena para preguntarle nada al dev, y el problema pasa de largo. |
| `guides/maintaining/controls-bench.md:156` |  | - **Media pareja no es una pareja** (`"canario_media_pareja"`): probar sólo que grita deja sin cubrir que sepa callarse, y un revisor que grita siempre se termina ignorando igual que uno mudo. |
| `guides/maintaining/controls-bench.md:174` |  | Y nunca frena por plomería: sin red, sin sesión o con el corral escapándose, avisa y pasa — frenar un commit porque no había internet es la vía rápida a `--no-verify`. |
| `guides/maintaining/english-names.md:76` |  | Cada renombre sale de una entrada del mapa de renombres (`renames.json`) —nunca de un `sed` sobre una palabra suelta—, y el nombre viejo sigue andando, sin decir nada, hasta la fecha de retiro (`retire_after`): |
| `guides/maintaining/english-names.md:162` |  | Es **inyectivo**: dos palabras castellanas nunca van a la misma inglesa (por eso `constancia` es `record` y `registro` es `log`). |
| `guides/maintaining/english-names.md:199` |  | `sin`, `solo`, `vista` y `de` no son ambiguas: pegadas a una palabra inglesa (`--sin-local`, `--alias-de`) pasarían sin contar, y en un nombre de este repo nunca son inglés. |
| `guides/maintaining/english-names.md:208` |  | Qué mira: lo que sale en alguna copia pública y, de eso, ejecutables, configuración y pruebas, y de los `.md` sólo el nombre de archivo de las guías de `guides/`, sin el sufijo de idioma (nunca su contenido, ni las guías de los paquetes,… |
| `guides/maintaining/harness-audit.md:154` |  | Reglas de diseño (de la revisión adversarial que endureció la primera versión): la política vive en los DEPLOYERS y el audit la importa, nunca la re-deriva · predicados con alcance, no substrings · lo que el deployer respeta a propósito … |
| `guides/maintaining/installation-mechanism.md:78` |  | - **El aviso** trae el número de la versión nueva con su sha corto, la instalada, el canal, el comando para aplicarla y dónde ver los cambios: en `stable`, la comparación entre lo instalado y lo nuevo; en `latest`, entre la punta de `mai… |
| `guides/maintaining/installation-mechanism.md:78` |  | La base del enlace sale del origen fijado, nunca de una constante. |
| `guides/maintaining/installation-mechanism.md:82` |  | `update` a mano mira siempre. |
| `guides/maintaining/installation-mechanism.md:134` |  | En una rama propia o con commits propios no toca nada y avisa; el remedio que imprime nunca nombra una rama que no existe (antes de la primera actualización: `git -C <clon> checkout -b tycon/installed <commit registrado>`). |
| `guides/maintaining/installation-mechanism.md:145` |  | Que el remoto no es el público lo dicen `doctor` y `channel`, nunca `startup`. |
| `guides/maintaining/installation-mechanism.md:531` |  | - **Dónde**: `~/.tycon/harness` (la activa, siempre en la misma ruta real), `~/.tycon/previous` (la anterior, para volver sin red), `~/.tycon/incoming/<v>` (donde se arma una nueva), `~/.tycon/trash` (lo que se borra en el arranque sigui… |
| `guides/maintaining/installation-mechanism.md:581` |  | Hasta acá escribía siempre en la carpeta de Claude Code, y el lado Codex se armaba leyendo archivos de Claude: un dev que sólo usa Codex no podía instalarlo. |
| `guides/maintaining/installation-mechanism.md:627` |  | Lo que espera a la mudanza: los registros que los hooks en shell escriben al usarse siguen cayendo donde siempre; a una máquina nacida sin Claude Code no se le suma Claude Code (`install --tool claude` sale 2 y lo dice); y en una instala… |
| `guides/maintaining/installation-mechanism.md:739` |  | **`doctor`, `rollback` y `uninstall`.** `doctor` dice la capa en una línea (nombre, repo, commit, cuántos archivos, si está entera) y avisa —nunca en rojo: `doctor` corre dentro de la comprobación de salud— un archivo editado o faltante,… |
| `guides/maintaining/installation-mechanism.md:803` |  | **`doctor` y lo ajeno.** Con la capa, `doctor` avisa (nunca en rojo): lo que hay dentro de la carpeta de una skill de la lista y no es de la versión ni de la capa (la conexión, con «su lugar es…»; lo demás, «se pierde con la próxima vers… |
| `guides/maintaining/installation-mechanism.md:803` |  | La casa sale siempre, pero sin aviso (como `ok`, «todavía no la usaste») cuando no hay nada que diferir: sin el archivo de datos, sin la variable de la casa y sin conexión vieja por mudar. |
| `guides/maintaining/installation-mechanism.md:815` |  | Si el reloj de la bajada no alcanza, la salida dice «se acabó el tiempo: bajé N de M archivo(s)», nunca «sin red». |
| `guides/maintaining/installation-mechanism.md:846` |  | Es un aviso, nunca un rojo: un rojo de `doctor` hace volver atrás una actualización. |
| `guides/maintaining/mirror-publishing.md:41` |  | «No pude mirar» nunca es «limpio». |
| `guides/maintaining/mirror-publishing.md:178` |  | El `--json` nombra a cada par por su número en la tabla (`par-1`…), nunca por el real: la salida estándar no es un canal privado. |
| `guides/maintaining/mirror-publishing.md:178` |  | Texto o binario se decide con la regla del detector (un byte nulo en los primeros 8000), nunca por extensión: un binario se copia tal cual y el detector decide. |
| `guides/maintaining/mirror-publishing.md:205` |  | se reemplaza donde aparece como organización (una URL, un remoto, un usuario), nunca como palabra suelta \| |
| `guides/maintaining/mirror-publishing.md:217` |  | Cada excepción nombra el **valor exacto** que permite, con su motivo — nunca un archivo entero: un secreto o un nombre real nuevo en ese mismo archivo sigue saltando. |
| `guides/maintaining/mirror-publishing.md:227` |  | Un servidor de un cliente no entra acá: en lo que se publica va un host inventado entero (clase 1), nunca el real con una parte cambiada. |
| `guides/maintaining/mirror-publishing.md:299` |  | Eso se arregla en la tabla, en una exclusión o en la derivación, nunca en la prueba. |
| `guides/maintaining/mirror-publishing.md:340` |  | La copia lleva en su raíz lo que un repo público necesita, y los repos internos no lo llevan (su árbol trae lo que nunca sale: una `LICENSE` en su raíz diría que todo es Apache-2.0): |
| `guides/maintaining/mirror-publishing.md:858` |  | Una tabla, un proceso, un proyecto o una clase de ejemplo es un nombre entero nuevo, nunca «prefijo nuevo + nombre real»; y una lista de ejemplo no sigue a la real ni uno a uno ni en el mismo orden. |
| `guides/maintaining/mirror-publishing.md:901` |  | Cada commit que tuvo algo que mirar deja una línea de conteos —nunca un texto encontrado— en `~/.claude/.tycon-pipeline/new-names.jsonl` y en el registro de frenos que sube al buzón (freno `new-names`). |
| `guides/maintaining/mirror-publishing.md:910` |  | **En el pull request del arnés**, el paso «Controles de lint (siempre)» corre el mismo freno sobre el diff del cambio (`--range <base>...HEAD`). |
| `guides/maintaining/mirror-publishing.md:940` |  | `install` sí: `download` (lo baja el paso), `official-plugin` (las propietarias: el paso no las baja nunca; vienen con el plugin oficial) o `retire` (se deja de declarar con el retiro). |
| `guides/maintaining/mirror-publishing.md:969` |  | **Agregar una skill de internet**: una entrada en `third_party`, nunca la carpeta copiada (INSTALL.md §«Agregar una skill team-wide»). |
| `guides/maintaining/mirror-publishing.md:1004` |  | No exporta nada ni compara árboles, y un `main` que nunca trajo el archivo no es un hallazgo. |
| `guides/maintaining/mirror-publishing.md:1093` |  | El nombre de quien mergea queda en la historia pública: su excepción —acotada a la identidad de los commits, nunca al contenido ni a los mensajes— la escribe una persona. |
| `guides/maintaining/mirror-publishing.md:1118` |  | El lugar se dice por un número que dio la API —el del pedido, el identificador del comentario—, nunca por un texto. |
| `guides/maintaining/mirror-publishing.md:1140` |  | **Con el público como fuente.** Las partes atadas a la sincronización desde lo interno —(f), (i) y (j)— comparaban lo publicado con lo interno: ya no hay contra qué, y el informe las da siempre como «no aplica». |
| `guides/maintaining/mirror-publishing.md:1145` |  | **El informe: `--report <archivo>`** deja en un archivo lo mismo que `--json` —el veredicto, cada lugar con lo que hay que hacer, lo que no se pudo mirar; nunca el texto hallado—, también si `verify` frenó antes de mirar nada. |
| `guides/maintaining/mirror-publishing.md:1171` |  | Y sale 0 si no hay hallazgos en lo que miró, con lo que no pudo medir —(g) sin un token que lea alertas, (g) o (h) sin permiso— listado como «NO MEDIDO» en la salida y en `notMeasured` del `--json`, nunca callado. |
| `guides/maintaining/mirror-publishing.md:1191` |  | - `tree`, `version` y `exportedTree`, en `plan`, `first` y `sync`: `exportedTree` es siempre el árbol que dejó el exportador, sin `version.json`. |
| `guides/maintaining/mirror-publishing.md:1428` |  | Una corrida a mano no lo muestra: no mira el encendido, y su segunda etapa nunca se saltea. |
| `guides/maintaining/mirror-publishing.md:1586` |  | Sin un token que lea alertas, (g) sale «NO MEDIDO», nunca «limpio». |
| `guides/maintaining/mirror-publishing.md:1666` |  | En la validación de cada pedido, siempre |
| `guides/maintaining/mirror-publishing.md:1729` |  | «No pude mirar» nunca es verde. |
| `guides/maintaining/mirror-publishing.md:1729` |  | La salida dice **dónde** —archivo y línea, «el mensaje del commit X», «la ref nº N del empuje»— y la categoría; nunca el texto encontrado, ni una ruta o un nombre de rama que sean ellos mismos el hallazgo. |
| `guides/maintaining/mirror-publishing.md:1814` |  | Y un submódulo se dice siempre, aunque el `.gitmodules` del propio árbol le pida a git que lo ignore; |
| `guides/maintaining/mirror-publishing.md:1831` |  | Es un aviso: nunca cambia el veredicto ni el código de salida. |
| `guides/maintaining/mirror-publishing.md:1831` |  | Lleva sólo cuentas —cuántos commits, cuántos días— y la carpeta del clon; nunca el asunto de un commit ni el nombre de una rama del repo privado. |
| `guides/maintaining/mirror-publishing.md:1868` |  | El freno busca la lista en los mismos lugares que el freno antes de publicar, nunca en el árbol que se commitea, y mira lo que el commit agrega en cualquier archivo. |
| `guides/maintaining/npm-package.md:51` |  | Ese número de versión no se puede volver a usar nunca: la siguiente sube. |
| `guides/maintaining/pieces-in-detail.md:9` |  | El índice conserva lo que se usa en cada sesión (la tabla «Cuándo leer cada guía», las reglas siempre activas y los comandos del día a día) y tiene **techo medido** en `claude-md-blocks/budget.json` (sección `imported`). |
| `guides/maintaining/pieces-in-detail.md:107` |  | Cómo correr tests sin fundir la máquina del dev: solo el archivo tocado durante la iteración, suite completa en el portón de `/tycon-merge-to-main`, cuando el dev la pide o una vez al cierre del Step 4 del pipeline (nunca 2x seguidas, nu… |
| `guides/maintaining/vocabulary.md:19` |  | Por eso el control cuenta esa fila con sus frases de varias palabras, nunca con «historia» suelta. |
| `guides/organization-site.md:4` |  | Esta guía es para quien nunca vio el sitio. |
| `guides/organization-site.md:105` |  | El sitio guarda sólo una huella de tu correo y el idioma, nunca el correo, y la borra si salís de la lista. |
| `guides/organization-site.md:227` |  | «Te toca decidir» está siempre; de los otros tres, uno vacío no se muestra: |
| `guides/organization-site.md:260` |  | Los botones para decidir están siempre a la vista, bajo el título **Decidir**. |
| `guides/organization-site.md:393` |  | Reglas que saben ponerse rojas y nunca encontraron nada con recorrido de sobra. |
| `guides/organization-site.md:394` |  | Una regla sin prueba que la obligue a marcar no se juzga: sale «sin probar», nunca candidata. |
| `guides/organization-site.md:422` |  | Una ficha sin su fuente sale **no medido**, con el motivo y la fecha de la última foto; nunca en cero. |
| `guides/organization-site.md:481` |  | No salen las máquinas ocultas ni las que nunca subieron horas (nombres viejos, máquinas de CI): la página dice cuántas quedaron afuera. |
| `guides/organization-site.md:503` |  | Una semana sin medir queda vacía y dice «sin medir», nunca cero. |
| `guides/organization-site.md:513` |  | Dos sesiones a la vez cuentan una vez; nunca pasa de las horas del día. |
| `guides/organization-site.md:523` |  | **«No medido».** Una máquina sin archivo de un día dice **no medido**, nunca cero: puede no tener el buzón configurado, estar apagada o no haber subido todavía. |
| `guides/organization-site.md:577` |  | Lo ve siempre quien mantiene, y una persona sólo con `site.offices.visibility: everyone`, porque el tablero cuenta el trabajo de todas las máquinas. |
| `guides/organization-site.md:634` |  | La página nunca reenvía la propuesta sola. |
| `guides/organization-site.md:649` |  | Lo cargado vive en tu navegador mientras la pestaña está abierta, nunca va al sitio. |
| `guides/organization-site.md:880` |  | Con OpenAI conviene un modelo sin razonamiento: en uno que razona, el tope de la respuesta cuenta también lo que razona, y las propuestas cortas de las fichas pueden salir siempre cortadas. |
| `guides/organization-site.md:880` |  | La llave se crea en el pipeline y nunca pasa por el perfil. |
| `guides/organization-site.md:966` |  | ataca y avisa, nunca aprueba \| |
| `guides/organization-site.md:972` |  | \*\* La revisión automática del plan la lanza la coordinadora o, sin ella, la propia sesión, y aprueba un plan de rutina sólo si dice «aprobado» (salvo que la organización pida el click: la opción O4, `plan_review.routine_approval: perso… |
| `guides/organization-site.md:981` |  | - **C · quién firma cada cosa y su nivel**: «Quién firma cada cosa» (la lista la trae el arnés, igual para todos; el equipo no agrega ni saca filas) y «El nivel de cada firma» (se sube, nunca se baja; sólo la rutina se delega). |
| `guides/organization-site.md:989` |  | Vale sólo desde acá, nunca desde una máquina. |
| `guides/organization-site.md:994` |  | El freno de comandos peligrosos y el de pedidos a main sin completarse solos no están acá: vienen siempre encendidos y se apagan sólo en cada máquina. |
| `guides/organization-site.md:1063` |  | Automático (de fábrica): según el riesgo, y siempre que la historia toca un freno del repo, seguridad o datos. |
| `guides/organization-site.md:1077` |  | `always` para no preguntar nunca; |
| `guides/organization-site.md:1083` |  | `run` para correrla siempre; |
| `guides/organization-site.md:1129` |  | - **Lo que la receta permite**, para que el agente no proponga algo que el lector rechaza o que nunca aplica: |
| `guides/organization-site.md:1470` |  | Al arrancar, el registro dice cada variable como «presente» o «ausente», nunca su valor. |
| `guides/organization-site.md:1520` |  | Los clones de los repos y los textos de los cambios van al disco del contenedor, nunca al volumen (un disco de red montado por SMB no admite el `chmod` que git hace al clonar). |
| `guides/organization-site.md:1549` |  | Esta forma es sólo para aceptar cualquier cuenta de trabajo de otras organizaciones, con el emisor `organizations`; nunca `common`. |
| `guides/organization-site.md:1605` |  | apagada por defecto: vacía o comentada, nunca con un valor; una identidad dedicada y un repo por credencial \| |
| `guides/organization-site.md:1625` |  | Por eso la copia va en una cuenta propia, nunca la del buzón; y la SAS vence (6 meses como máximo) y se renueva a mano. |
| `guides/organization-site.md:1688` |  | En Azure DevOps, un permiso con *Code: Read & write* sobre esos repos, **sin** *Bypass policies when pushing* ni *Bypass policies when completing pull requests*: el sitio crea una rama y un pedido, nunca escribe `main`. |
| `guides/organization-site.md:1718` |  | La pestaña Aprendizajes escribe en dos repos, siempre por pull request: |
| `guides/organization-site.md:1788` |  | Para eso su identidad de escritura necesita, en Azure DevOps, *Code: Read & write* y *Contribute to pull requests* sobre el repo, y nunca *Bypass policies*: el sitio no saltea ninguna política, y si una no se cumple con su voto, el pedid… |
| `guides/organization-site.md:1801` |  | `stable` nunca vuelve atrás. |
| `guides/organization-site.md:1804` |  | El sitio mira el registro una vez por hora como máximo, sin credenciales; si no puede mirar, lo dice y nunca dice «al día» sin haber mirado. |
| `guides/organization-site.md:1816` |  | - **Desde una imagen vieja, la primera va a mano.** Una imagen publicada antes de que la imagen trajera su versión no le dice al actualizador qué versión corre, y sin saberlo no instala nada (nunca baja): el resultado dice «no se sabe qu… |
| `guides/organization-site.md:1905` |  | Para que «Revisar cambios» y «Proponer» pasen, el sitio manda `Referrer-Policy: same-origin`: el `Referer` viaja dentro del sitio y nunca afuera. |
| `guides/organization-site.md:1911` |  | - **Disco:** un recurso compartido de Azure Files en una cuenta de almacenamiento propia del sitio (centavos por mes), nunca en la cuenta del buzón. |
| `guides/organization-site.md:1960` |  | El hook es un secreto (`SITE_RENDER_DEPLOY_HOOK`): nunca sale en el registro. |
| `guides/organization-site.md:1965` |  | Si Render no contesta, sale `no_pudo` con su código, nunca «al día». |
| `guides/organization-site.md:2032` |  | Por eso el sitio contesta lo mismo en `/health`, y la prueba sin sesión lo pregunta sólo cuando a `/healthz` la contesta otro; una sonda propia de Cloud Run va contra `/livez`, nunca contra `/healthz`. |
| `guides/organization-site.md:2032` |  | No cambia el costo: con una máquina conectada siempre hay un pedido abierto. |
| `guides/owner-signatures.md:17` |  | - **Pasa por el mismo control de contenido que antes.** Cada guion comprueba lo suyo antes de firmar sin persona: el plan, con la revisión automática aprobada sobre ese mismo plan, y nunca el de una historia delicada (ese plan y su maque… |
| `guides/owner-signatures.md:87` |  | liberar el freno que sigue a una mirada fallida de lo que escribió un comando (nunca la sesión frenada: sólo la persona, o la coordinadora designada si el perfil la suma a approvals.delegated_signing) |
| `guides/owner-signatures.md:119` |  | mergear salteando la cola y la CI de main, o aflojar las políticas de la rama: un comando, nunca por delegación |
| `guides/owner-signatures.md:120` |  | encolar o mergear un pull request de alguien de afuera del equipo: un comando, nunca por delegación |
| `guides/owner-signatures.md:132` |  | Ninguna se delega sola: cada una va con su nombre en `approvals.delegated_signing` del perfil del equipo (un grupo de antes, como `escape-phrases`, no las trae), y vale con las mismas llaves que la rutina: la máquina en `approvals.delega… |
| `guides/owner-signatures.md:172` |  | Con `plan_review.routine_approval: person`, aprobás vos siempre \| |
| `guides/owner-signatures.md:174` |  | ataca el plan y avisa; su «aprobado» nunca aprueba un plan delicado \| |
| `guides/owner-signatures.md:180` |  | En Windows, siempre con el click o el «aprobado», o en tu terminal (ver «En Windows»). |
| `guides/owner-signatures.md:185` |  | Lo que queda en 2 o más sale de esa lista, salvo las excepciones de trámite («Qué excepciones se delegan»); lo que queda en 3, siempre. |
| `guides/owner-signatures.md:239` |  | - **Si tu push ya despliega algo** (en tu equipo, subir a una rama dispara un despliegue), quien administra puede subir «Abrir el pull request» a nivel 2 desde el sitio: entonces lo firma siempre una persona. |
| `guides/owner-signatures.md:271` |  | - **En Windows:** siempre el click o el «aprobado», y la ventana de permiso no firma (ver «En Windows»). |
| `guides/owner-signatures.md:308` |  | La pregunta entera, con su sello, entra en 600 letras; para entrar se achica en orden (el título, la cita, «Qué hace» a un renglón, la revisión sin sus notas, los criterios en tramos) y nunca saca lo que se aprueba, la sesión, los criter… |
| `guides/owner-signatures.md:308` |  | Lo que no entra va al **detalle**, que owner-next imprime debajo de la pregunta y nunca va dentro del cuadro: mostralo si lo pedís. |
| `guides/owner-signatures.md:736` |  | El freno, al negar, dice que hay una consola de fondo viva que no es un vigilante de sólo lectura, y nunca muestra su línea de comando. |
| `guides/owner-signatures.md:801` |  | - un motivo con un salto de línea (eso se niega siempre: la ventana muestra un renglón), vago («varios», «arreglos», «pendientes», «etc.») o con varios temas («;», «+», varias comas, o una coma y después una «y»); |
| `guides/owner-signatures.md:833` |  | Ese cambio no pide firma, pero nunca se aplica solo: lo aprueba una persona que no sea quien lo propone. |
| `guides/owner-signatures.md:855` |  | Un escape es siempre de la sesión que lo corre, así que nunca se delega. |
| `guides/owner-signatures.md:923` |  | - el plan, con la revisión automática aprobada; uno delicado, nunca: lo aprueba el dueño con su click o su «aprobado»; |
| `guides/owner-signatures.md:924` |  | - la maqueta (`approve-mockup`), igual que el plan, y nunca la de la propia sesión: la revisión que lanzó la sesión que implementa no cuenta para una pantalla, así que en su pestaña sin permisos la maqueta pide el click; |
| `guides/owner-signatures.md:946` |  | - **Pendientes en un worktree:** un worktree agregado nunca cuenta como repo de la coordinadora, aunque ella pida la firma parada en él. |
| `guides/owner-signatures.md:954` |  | La pregunta nombra la forma (`git push`, `… pr create`…) y el repo, nunca el comando, que puede traer una credencial; tampoco la rama escrita en el comando; en un camino rápido, también su motivo. |
| `guides/owner-signatures.md:954` |  | Un camino rápido es del repo de los archivos que anotó (si todavía no anotó ninguno, de cualquiera); un pedido pregunta siempre. |
| `guides/pieces/guides.md:13` |  | Partida por grupos, cada archivo tiene su tope y la ficha nueva siempre entra. |
| `guides/pieces/guides.md:111` |  | Un manifiesto malo frena con motivo y nunca degrada a «sin ese paquete». |
| `guides/pieces/machine.md:355` |  | **Por qué existe:** `~/.claude/CLAUDE.md` no está versionado y las guías se leen a demanda, así que una regla que debe estar siempre cargada no puede vivir en `guides/`. |
| `guides/pieces/metrics.md:75` |  | Un no medido es aviso naranja, nunca verde. |
| `guides/pieces/nightly.md:27` |  | Lo declarado no despierta, lo vencido vuelve a contar, y no medido nunca es limpio. |
| `guides/production-with-permission.md:180` |  | `produccion` y `no-produccion` siguen valiendo, y el índice guarda siempre éstos, porque la copia de `/opt/tycon` es la que lo lee. |
| `guides/production-with-permission.md:180` |  | Una máquina con un arnés anterior a los valores en inglés no reconoce `production` ni `non-production`: trata ese servidor como no declarado y lo frena (nunca lo deja pasar). |
| `guides/production-with-permission.md:201` |  | Hasta reinstalar, la puerta instalada entiende sólo las de antes; el aviso de arranque te nombra la que entiende tu puerta, y dice **«el freno quedó viejo: reinstalalo»** (nunca «alguien lo cambió»). |
| `guides/production-with-permission.md:261` |  | Y la sentencia tiene que entrar entera en el cuadro: hasta 1.200 caracteres en 20 renglones de 60; una más larga se rechaza antes de abrirlo, para que nunca apruebes una sentencia cortada. |
| `guides/production-with-permission.md:289` |  | Por eso el freno frena la puerta pedida de fondo (`run_in_background`) y la pedida por el Monitor, que corre de fondo siempre. |
| `guides/production-with-permission.md:396` |  | Si tu IP cambió, la misma regla se actualiza; nunca hay dos. |
| `guides/production-with-permission.md:450` |  | - En PowerShell, `Remove-AzResourceGroup`, `Remove-AzResource`, `Remove-AzSqlServer`, `Remove-AzSqlDatabase` y `Remove-AzResourceLock`, siempre. |
| `guides/production-with-permission.md:533` |  | - **`az` es del usuario** (Homebrew o el instalador de Microsoft), no un binario de root con huella: rompe la regla de la puerta y se acepta con tres condiciones: se busca en rutas fijas, nunca en el `PATH`; nunca recibe la clave de la b… |
| `guides/production-with-permission.md:607` |  | El lanzador tiene un reloj de 7 s para todo su trabajo, y el hook tiene un tope de 30 s en la configuración administrada: más del doble, para que el lanzador siempre conteste antes. |
| `guides/production-with-permission.md:723` |  | - Registro de ayuda: `~/.claude/.tycon-pipeline/production.log` (nunca la sentencia, sólo su huella). |
| `guides/production-with-permission.md:825` |  | La contraseña nunca viaja por los argumentos de un comando: iría a la lista de procesos, visible para cualquier programa del mismo usuario mientras dura. |
| `guides/production-with-permission.md:830` |  | Una config vieja con la clave mal guardada da «Login failed» siempre. |
| `guides/response-style.md:5` |  | > **Regla de oro** (la que se obedece sin leer esto — vive siempre cargada en `~/.claude/CLAUDE.md`, > bloque `TYCON_BLOCK:response-style`, fuente `claude-md-blocks/response-style.md`): la conclusión > primero, en castellano llano, con e… |
| `guides/response-style.md:78` |  | Y "nunca se pega algo que ya vive en un archivo": si está en un artefacto se cita — el lector lo abre si quiere; duplicarlo en el chat es el anti-pattern, no un servicio. |
| `guides/response-style.md:184` |  | - "Sin destino, el volcado gana siempre; por eso el orden" — la mitad de la fuerza de la regla del archivo es saber por qué se escribe ANTES. |
| `guides/reviewer-packs.md:38` |  | Su respuesta termina siempre con el renglón de veredicto (`Veredicto: hallazgos (FASTAPI-C1, FASTAPI-C1) · bloquea: sí`, o `Veredicto: limpio`), con la regla una vez por hallazgo: lo lee el arnés, y sin ese renglón el reporte queda como … |
| `guides/reviewer-packs.md:107` |  | Un repo puede achicar la lista con `packs:` en su `.tycon/advisors.yaml` (`packs: []` es ninguno), nunca sumar. |
| `guides/reviewer-packs.md:151` |  | Si no queda ningún caso para correr (un `--only` que no coincide, un archivo de casos vacío), frena: un examen que no corrió nada nunca sale verde. |
| `guides/reviewer-packs.md:175` |  | Lo que nunca se hace: escribir el paquete en la instalación del arnés (`~/.tycon/harness/packs/`, o `~/.claude/agent-skills/packs/`, que es lo mismo). |
| `guides/reviewer-rules.md:49` |  | - ✅ «`DEMO_Entregas` es inmutable: nunca UPDATE de contenido ni DELETE.» — se ve en el SQL. |
| `guides/reviewer-rules.md:50` |  | - ✅ «Con `IConnectionFactory`, sólo `System.Data.Common`; nunca castear a `SqlConnection`.» |
| `guides/safety-guard.md:119` |  | Por qué nunca necesita emergencia \| |
| `guides/safety-guard.md:203` |  | La persona la firma en su terminal, nunca la ventana ni la delegación, con su motivo y ese número: |
| `guides/safety-guard.md:447` |  | La lista de formas de borrar el marcador nunca está completa. |
| `guides/test-execution-discipline.md:71` |  | Las suites tocadas y las repetidas que quedaron viejas corren siempre. |
| `guides/test-execution-discipline.md:224` |  | - Filtrar siempre durante iteración: `dotnet test --filter "FullyQualifiedName~<Clase>"`. |
| `guides/test-execution-discipline.md:230` |  | ## El chequeo de mutantes: pruebas acotadas, nunca la suite |
| `guides/test-execution-discipline.md:236` |  | La receta se elige por la estructura del paquete, nunca leyendo una prueba. |
| `guides/test-execution-discipline.md:249` |  | Con `node --test` frena siempre. |
| `guides/test-execution-discipline.md:260` |  | - **La copia** no enlaza `bin/` ni `obj/`: .NET compila en la copia, nunca en el repo del dev. |
| `guides/test-execution-discipline.md:288` |  | - **Commits de laboratorio**: con fecha, autor y committer fijos (`GIT_AUTHOR_DATE`, `GIT_COMMITTER_DATE`), así el sha sale siempre igual. |
| `guides/what-the-harness-does.md:46` |  | **Declara "listo" sin probar.** Marca la tarea terminada con el build en verde, sin correr nunca el flujo real. |
| `guides/what-the-harness-does.md:54` |  | Todo lo que sigue es sacarles el determinismo y la memoria de encima y ponerlos en scripts, que sí se acuerdan siempre. |
| `guides/what-the-harness-does.md:68` |  | No lo decide el modelo y corre siempre igual: son los **reflejos** del sistema. |
| `guides/what-the-harness-does.md:207` |  | - **Quién aprueba qué:** lo delicado lo aprobás siempre vos, el dev que trabaja. |
| `guides/what-the-harness-does.md:214` |  | El plan nunca se aprueba solo. |
| `guides/what-the-harness-does.md:331` |  | **Por qué**: un smoke de cierre puede dar **verde contra un backend que sólo existe en la máquina del dev** — el commit nunca llega al servidor, y el frontend que lo consume se promueve igual. |
| `guides/what-the-harness-does.md:405` |  | No cambia quién aprueba (el plan, según el riesgo; guardar, siempre tu sí; producción, de una persona): agrega un portón que **no deja que el turno termine** mientras el "listo" esté en rojo, obligando a iterar probar→arreglar→volver a p… |
| `guides/what-the-harness-does.md:518` |  | De ahí la regla: **la ausencia en un listado no es evidencia de que algo no existe.** Un listado vacío o viejo es *"no sé"*, nunca *"no existe"*. |
| `guides/what-the-harness-does.md:569` |  | Un arnés sin esta capa es un tablero de alarmas que nadie probó nunca: todas las luces apagadas, y vos sin saber si es porque no hay fuego o porque se quemaron las lamparitas. |
| `guides/what-the-harness-does.md:592` |  | Incluye un señuelo: un control que no debería activarse nunca — si se activa, el banco está matcheando cosas que no corresponden, y entonces **todos sus verdes no valen nada** \| |
| `guides/what-the-harness-does.md:711` |  | ## Qué NO hace el arnés — la pregunta que siempre sigue |
| `guides/what-the-harness-does.md:758` |  | Lo delicado lo aprobás siempre vos \| |
| `guides/wiki-topics.md:78` |  | Se puede porque el onboarding del equipo clona el arnés en una ruta fija (`~/.claude/tycon-harness`) y el hook `SessionStart` le hace `git pull` en cada arranque, y porque un `pre-commit` corre siempre en local, nunca en CI. |
| `guides/workflow-orchestration.md:236` |  | El shadow mode (advisors con el output a `.advisors/shadow-logs/` sin mostrarlo al dev) nunca entró en vigor: era parte de la governance formal que el equipo descartó (Camino B). |
| `guides/workflow-orchestration.md:242` |  | No mostrar al dev 3 reportes separados — siempre consolidar. |
| `guides/workflow-orchestration.md:337` |  | Por qué: si el dev (Claude) edita manualmente `status: review → done` en el frontmatter de la story Mary+GOLD, salteando el orchestrator `tycon-pipeline close N.M`, la entrada de horas queda en 0 segundos, el ADO WI nunca se cierra, y la… |
| `guides/workflow-orchestration.md:557` |  | **Ninguna crea la story V2.** El sprint plan firma las 3 features asumiendo que se conectarían solas, y la integración nunca queda planificada explícitamente. |
| `guides/workflow-orchestration.md:577` |  | El artefacto de IA y el código nunca quedan en desacuerdo silencioso. |
| `guides/workflow-orchestration.md:618` |  | Si el informe trae `validationTarget:`, haya o no `validado_por:`, tiene que ser la ruta exacta del PRD desde la raíz del repo (también desde `specs/`, con la carpeta de salida de BMAD 6, `_bmad-output/planning-artifacts/`, o absoluta si… |
| `guides/working-with-a-coordinator.md:5` |  | Esta página es para el dev que nunca usó una. |
| `guides/working-with-a-coordinator.md:99` |  | Las contraseñas también se escriben ahí: la escribís vos, y ella nunca la ve. |
| `guides/working-with-a-coordinator.md:106` |  | Vale sólo en las máquinas que nombra la organización, con tu confirmación del arranque, y nunca en Windows. |
| `story-format.md:43` |  | Lo que bloquea: una pregunta con `Bloquea: sí` hasta que está `encontrada` en el repo (`repo:` a un archivo y una línea que existen) o la contestó una persona; una decisión reservada, siempre, hasta que la toma una persona. |
| `story-format.md:43` |  | Lo escrito puede contestar una pregunta, nunca tomar una decisión de una persona. |
| `story-format.md:446` |  | Sin esto se generan bugs de integracion silenciosos (un lado escribe el campo, el otro lado nunca lo lee). |
| `story-format.md:464` |  | - Lo que no entra en ninguna deja la story **sin criterios**: entra siempre el revisor de cobertura de criterios, y el commit que la pasa a `review` o `done` frena con el motivo. |
| `story-format.md:481` |  | Una marca ilegible (`@measure(p95 ~ 2)`, `==`, un nombre en mayúscula) deja el criterio `SIN-MEDICION`: nunca se ignora en silencio. |
| `story-format.md:971` |  | - Story con AC `"recompare con la marca elegida"` → bug post-merge: el orchestrator nunca leyo el campo del body porque otra story (que persistia DB) tomo precedencia. |

## Las que sólo tienen un revisor o nombran una herramienta

| Dónde | Regla | Qué nombra |
|---|---|---|
| `guides/advisor-rules-catalog.md:124` | Veredicto emitido sin haber podido leer los insumos firmados (auto-chequeo — corre siempre y primero). | `SCOPE-C5` (revisor), `tycon-signed-scope-audit` (revisor) |
| `guides/advisor-rules-catalog.md:124` | Cuando dispara, el veredicto obligatorio es **INCONCLUSO**, nunca PASS. | `SCOPE-C5` (revisor), `tycon-signed-scope-audit` (revisor) |
| `guides/advisor-rules-catalog.md:125` | Sin esta regla el auditor elige una fuente en silencio y `VAL-C7`, `SCOPE-C1` y `SCOPE-C4` pueden dar veredictos opuestos según qué archivo se consultó (el `sprint-status.yaml` estaba declarado como input del advisor y no se abría nunca). | `SCOPE-C6` (revisor), `VAL-C7` (revisor), `SCOPE-C1` (revisor), `SCOPE-C4` (revisor), `tycon-signed-scope-audit` (revisor) |
| `guides/advisor-rules-catalog.md:286` | Registrar sólo metadatos seguros (proveedor, tipo de evento, id, hora); nunca el cuerpo completo, la firma ni encabezados de autorización \| | `SEC-W6` (revisor) |
| `guides/advisor-rules-catalog.md:313` | Dos formas: un doble que no imita el comportamiento real deja verde un AC falso; y una guarda que lee el payload en una forma que el constructor real nunca arma — el test lo arma a mano con la forma que la guarda espera, y el AC no se cu… | `TEST-W9` (revisor), `tycon-plugin-tests-coverage` (revisor) |
| `guides/advisor-rules-catalog.md:314` | \| Assertar sólo la métrica que el cambio causa DIRECTAMENTE (la tabla u operación tocada); el agregado se mide y se REPORTA en el mensaje de falla para diagnóstico, nunca se asserta como gate. | `TEST-W10` (revisor), `tycon-plugin-tests-coverage` (revisor) |
| `guides/advisor-rules-catalog.md:483` | Un marcador válido suprime ESE finding puntual, nunca el archivo entero, y **la exención queda registrada en el reporte** (`REAL-W3`). | `REAL-W3` (revisor), `tycon-e2e-realness-checker` (revisor) |
| `guides/advisor-rules-catalog.md:505` | **Alcance fijado 2026-08-21**: se busca sólo en el **nombre** de `describe()`/`test()`, nunca en el cuerpo (el regex viejo miraba tres lugares distintos según dónde se lo leyera). | `REAL-W1` (revisor) |
| `guides/advisor-rules-catalog.md:562` | **Scope: solo lo NUEVO/modificado del diff, nunca el backlog histórico** (eso es trabajo de stories de sweep, no del gate). | `i18n-hardcoded-text-reviewer` (revisor) |
| `guides/advisor-rules-catalog.md:701` | Contar contra lo que el archivo tiene en el momento —el original, y original − 1 por cada mutante—, nunca contra una constante (ejemplo: un caso esperaba `112` —1 y 1 en los mutantes, 2 en el original— y un paso nuevo agregó una tercera … | `build/check-bank-coverage.js` (herramienta) |
| `guides/agent-architecture.md:122` | Son cosas que no deberían mergearse nunca sin review explícito. | `tycon-plugin-security-basics` (revisor) |
| `guides/agent-architecture.md:136` | **Severity:** `INFO` siempre. | `tycon-retrospective-capturer` (revisor) |
| `guides/agent-architecture.md:136` | Nunca emite al dev directamente. | `tycon-retrospective-capturer` (revisor) |
| `guides/agent-architecture.md:213` | - **`claude-md-blocks/`** (opcional, sin declararla en el manifiesto): las reglas del paquete que tienen que estar **siempre cargadas**, no leídas a demanda, como la de cómo se arma una URL contra el backend en cada entorno. | `scripts/setup/sync-claude-md-blocks.sh` (herramienta), `scripts/setup/agents-md-blocks.js` (herramienta), `scripts/lib/pack-pieces.js` (herramienta) |
| `guides/coordination.md:87` | Abre una sesión de verdad, de fondo, nunca un subagente, y devuelve cómo entrar a mirarla (`claude attach <nombre>`). | `coordination.js` (herramienta) |
| `guides/coordination.md:105` | **La lista propia de cada dev la arma su sesión, nunca el sitio.** El dev la pide en el chat con sus palabras, por ejemplo «llamá mis sesiones como los planetas». | `scripts/lib/tycon-config.js` (herramienta) |
| `guides/coordination.md:105` | Una lista con personas reales o marcas va sólo ahí: nunca en el perfil del equipo, en una guía ni en nada que se publique. | `scripts/lib/tycon-config.js` (herramienta) |
| `guides/coordination.md:149` | El modo no se elige: `open` no acepta `--permission-mode`, así que nunca abre una sesión con más permisos que la coordinadora. | `coordination.js` (herramienta) |
| `guides/coordination.md:186` | Hay tantos puestos como el tope y siempre son las mismas carpetas, así que el dueño los aprueba una sola vez: `node scripts/tools/work-slots.js pending-trust` lista, cada uno con su `cd`, los que no tienen aprobación a la vista, y `prepa… | `scripts/tools/work-slots.js` (herramienta), `prepare-machine.js` (herramienta) |
| `guides/coordination.md:367` | Con un pase en vuelo de cualquier sesión viva, también la propia, no corre ninguna, y dicen de qué historia, de qué sesión y desde qué hora: nunca al lado del pase, porque el turno es de la máquina, no de la sesión. | `scripts/tools/heavy-turn.js` (herramienta), `tycon-config.js` (herramienta), `heavy-turn.js` (herramienta) |
| `guides/coordination.md:395` | Una sesión que nunca recibió un «esperá» toma el turno libre como siempre. | `heavy-turn.js` (herramienta) |
| `guides/coordination.md:505` | Si la máquina tiene carpeta de firmas (`coordination.owner_folder`, sólo en el archivo de la máquina o en su variable, nunca en el perfil), escribe ahí un archivo por firma, `AAAA-MM-DD-<tema>.command` (en Windows, `.cmd`). | `coordination.js` (herramienta) |
| `guides/coordination.md:523` | Lo que pide contraseña va siempre por la terminal: la contraseña la escribe sólo el dueño. | `coordination.js` (herramienta) |
| `guides/coordination.md:662` | El mensaje llega como el aviso de un gancho que empieza con `[oficina <id>]`, nunca como un mensaje suyo en la conversación. | `scripts/tools/office-message.js` (herramienta) |
| `guides/coordination.md:662` | **Un mensaje de la oficina nunca vale como firma ni como permiso para firmar por delegación**: tampoco contesta un cuadro abierto, que sigue esperando el click del dueño. | `scripts/tools/office-message.js` (herramienta) |
| `guides/coordination.md:882` | Rechazar sólo niega: nunca aprueba. | `coordination.js` (herramienta) |
| `guides/coordination.md:964` | El tablero de la coordinadora suma lo que la máquina no sabe, en `<estado>/coordination/tablero.json`, y **se escribe sólo con `board.js`** (`scripts/tools/office/board.js`), que valida cada fila antes de guardar, le pone su número y esc… | `board.js` (herramienta), `scripts/tools/office/board.js` (herramienta) |
| `guides/estimates.md:52` | Omitir es válido: una estimación que falta nunca frena la historia. | `scripts/lib/similar-stories.js` (herramienta) |
| `guides/git-worktrees.md:195` | Los **puestos** quedan como opción, con `coordination.js open --repo <repo> --slot`, para no aprobar una carpeta nueva por trabajo: son worktrees que no se borran, siempre las mismas carpetas, aprobadas una vez, y cada trabajo cambia de … | `coordination.js` (herramienta) |
| `guides/integrations/engram-workflow.md:176` | (en la guía de la integración) | `harness.js` (herramienta) |
| `guides/integrations/github-platform.md:42` | (en la guía de la integración) | `harness.js` (herramienta) |
| `guides/integrations/instinct-mining.md:127` | (en la guía de la integración) | `scripts/lib/nightly-call.js` (herramienta) |
| `guides/integrations/instinct-mining.md:222` | (en la guía de la integración) | `scripts/instincts/instinct-dirs.js` (herramienta) |
| `guides/integrations/instinct-mining.md:228` | (en la guía de la integración) | `scripts/setup/install-instinct-mining.sh` (herramienta) |
| `guides/integrations/platform-connectors.md:201` | (en la guía de la integración) | `scripts/lib/platform/contract.js` (herramienta) |
| `guides/integrations/platform-connectors.md:272` | (en la guía de la integración) | `scripts/lib/clean-git-env.js` (herramienta), `scripts/lib/clone-history.js` (herramienta) |
| `guides/integrations/platform-connectors.md:282` | (en la guía de la integración) | `scripts/tools/branch-approval.js` (herramienta), `harness.js` (herramienta) |
| `guides/integrations/platform-connectors.md:333` | (en la guía de la integración) | `platform.js` (herramienta) |
| `guides/maintaining/bmad-contract.md:247` | Nunca borra. | `scripts/setup/harness/bmad6-set-aside.js` (herramienta) |
| `guides/maintaining/bmad-contract.md:275` | Se corre desde el arnés instalado (`~/.tycon/harness/scripts/tools/bmad-repo-setup.js`): desde un clon del arnés sale siempre «esta máquina usa la 6», porque el piloto se decide con el arnés instalado. | `scripts/tools/bmad-repo-setup.js` (herramienta) |
| `guides/maintaining/controls-bench.md:281` | El banco la apunta a un corral de dos hermanos mínimos con el patrón canónico, **anidados a 4 niveles** (el discovery full-depth sigue ejercitado) y con **las firmas copiadas del contrato real**, nunca inventadas: un corral inventado no … | `scripts/lib/repos-root.js` (herramienta) |
| `guides/maintaining/english-names.md:81` | Un **reemplazo** en la ruta vieja que lanza al nuevo, generado con `node scripts/lib/legacy-names.js --write-shims` (nunca a mano; su segunda línea dice `tycon-legacy-shim: <nuevo>`), también cuando cambia de carpeta. | `scripts/lib/legacy-names.js` (herramienta) |
| `guides/maintaining/installation-mechanism.md:198` | Las causas permanentes no se reintentan solas mientras no cambie lo que se miró (`harness.js update` a mano reintenta siempre): el clon viejo en otra rama o con commits propios; un archivo de la persona —sin versionar, ignorado o modific… | `harness.js` (herramienta) |
| `guides/maintaining/installation-mechanism.md:367` | Un valor fuera de la lista es configuración ROTA, nunca `full`. | `tycon-config.js` (herramienta) |
| `guides/maintaining/installation-mechanism.md:418` | Nunca en `startup`, `apply` ni `--from-existing`. | `tycon-config.js` (herramienta) |
| `guides/maintaining/installation-mechanism.md:449` | Si falta alguno, sale 1 con una línea por cada uno y un comando **sugerido** según el sistema (Homebrew en Mac, `apt` en Debian y Ubuntu, `winget` en Windows, la página oficial en el resto), que se imprime y nunca se corre. | `harness.js` (herramienta) |
| `guides/maintaining/installation-mechanism.md:548` | Si la persona pegó un permiso de sólo lectura (`harness.js config set github.token`, por stdin; queda 0600 y nunca se imprime), se manda en cada pedido a la API. | `harness.js` (herramienta) |
| `guides/maintaining/installation-mechanism.md:585` | - **Cuáles**: `install` las detecta (`scripts/setup/harness/tools.js`): una herramienta está si su ejecutable está en el `PATH` o existe su configuración propia —la que crea ELLA, nunca el arnés: `~/.claude.json`, y `auth.json` en la car… | `scripts/setup/harness/tools.js` (herramienta) |
| `guides/maintaining/installation-mechanism.md:611` | - **Una máquina sin Claude Code vive entera en `~/.tycon`**: su estado es `~/.tycon/state`, las copias de seguridad `~/.tycon/backups` y su configuración `~/.tycon/config.json` (la misma del permiso de GitHub, que `tycon-config.js` conoc… | `tycon-config.js` (herramienta), `tycon-home.js` (herramienta), `harness.js` (herramienta) |
| `guides/maintaining/installation-mechanism.md:653` | Azure contesta la página de login (302) tanto a un anónimo como a un PAT inválido: las dos son «sin credencial o no vale», nunca «sin red»; | `harness.js` (herramienta) |
| `guides/maintaining/maintaining-the-harness.md:33` | **Nunca aplica nada**: las propuestas van al final de `guides/guide-update-proposals.md` del repo de mantenimiento como «⏳ PENDIENTE» y el informe a `.dashboard/weekly-review/latest.json`; el resumen de la mañana siguiente dice cuántas h… | `scripts/nightly/weekly-review/weekly-review.js` (herramienta) |
| `guides/maintaining/mirror-publishing.md:953` | Nunca borra ni pisa lo que no escribió; archivo por archivo con temporal y renombre; cerrojo contra dos arranques a la vez (el cerrojo es por clon, por su ruta real: por el enlace y por la ruta real es el mismo); tope de red de 20 s (`TY… | `scripts/publishing/install-third-party.js` (herramienta), `install-tycon-hooks.sh` (herramienta) |
| `guides/maintaining/mirror-publishing.md:1375` | El registro dice dónde, nunca el texto hallado. | `mirror.js` (herramienta) |
| `guides/maintaining/mirror-publishing.md:1447` | Por eso **en GitHub se mergea sólo el pull request de sincronización**, nunca otro; la comprobación de origen todavía no existe. | `mirror.js` (herramienta) |
| `guides/maintaining/mirror-publishing.md:1668` | Se decide con la dirección que git le pasa al hook, nunca con `origin`, y una dirección que no se sabe leer es pública: comparar contra «el repo público» dejaría pasar un alias de ssh, una dirección suelta o una copia propia. | `scripts/install-tycon-hooks.sh` (herramienta) |
| `guides/maintaining/mirror-publishing.md:1702` | **Nunca el árbol que se empuja** (tampoco si la máquina declara ese árbol como su clon): la rama elegiría con qué lista se la mira. | `harness.js` (herramienta) |
| `guides/maintaining/mirror-publishing.md:1702` | Lo mismo con el perfil de **otra organización**: la lista privada no se le da a nadie de afuera, y exigírsela lo dejaría sin poder empujar nunca. | `harness.js` (herramienta) |
| `guides/maintaining/mirror-publishing.md:1864` | Para el repo público, no encontrarla sale 2 con el motivo: nunca termina en un empuje directo. | `merge-pr.js` (herramienta) |
| `guides/maintaining/pieces-in-detail.md:684` | Primero lo intenta renombrar:   en Windows eso falla entera si algo la tiene abierta, así nunca borra a medias una versión en uso. | `scripts/setup/harness/release.js` (herramienta) |
| `guides/maintaining/pieces-in-detail.md:687` | ## scripts/lib/canonical-path.js — las carpetas de skills y agentes, siempre reales | `scripts/lib/canonical-path.js` (herramienta) |
| `guides/maintaining/pieces-in-detail.md:691` | - **La forma vieja se convierte sola** cada vez que corre el aplicador (en cada arranque): lo que no es del arnés —lo que no   nombran el manifiesto de la versión, git en un clon, terceros ni la capa del equipo— se mueve a una carpeta te… | `scripts/lib/canonical-path.js` (herramienta) |
| `guides/maintaining/pieces-in-detail.md:779` | **La reparación es un comando, no un efecto secundario**: rescata la entrada **exacta** de la historia de git (todas las referencias: también el otro lado de un merge y las ramas sin mergear) y sólo reconstruye desde el propio archivo si… | `scripts/lib/manifest-engram.js` (herramienta) |
| `guides/maintaining/pieces-in-detail.md:779` | **nunca inventa, nunca borra, no reordena**, y escribe con el formato de engram **byte a byte** (sin salto final — el `--reindex` viejo lo agregaba y cada sync posterior lo sacaba, ensuciando el árbol en cada commit). | `scripts/lib/manifest-engram.js` (herramienta) |
| `guides/maintaining/pieces-in-detail.md:779` | Sale `0` sano · `1` deriva · `3` no medido, **nunca 2** (ése es el código con el que los hooks bloquean). | `scripts/lib/manifest-engram.js` (herramienta) |
| `guides/organization-site.md:754` | **Es la única llave que el sitio pide**; las demás credenciales nunca pasan por Configuración. | `scripts/metrics/upload-runs.js` (herramienta) |
| `guides/organization-site.md:1038` | Nunca pide una credencial: los avisos de la sesión de cada dev usan las suyas (`harness.js config set notify.<clave>`, en su máquina; | `harness.js` (herramienta) |
| `guides/organization-site.md:1209` | Vale sólo desde acá, nunca desde una máquina. | `install-guard.sh` (herramienta) |
| `guides/organization-site.md:1812` | Nunca instala una versión menor que la que corre. | `scripts/site/deploy/update-site.js` (herramienta) |
| `guides/organization-site.md:2065` | **La identidad nunca sale de una cabecera** de un proxy o de la plataforma. | `oidc.js` (herramienta) |
| `guides/organization-site.md:2077` | - **Lee directo de las fuentes** (`sources.js`): el repo de operaciones, clonado con la credencial en una cabecera (nunca en el disco), y el buzón de ejecuciones con una SAS de sólo lectura o la identidad administrada. | `sources.js` (herramienta) |
| `guides/organization-site.md:2087` | «No medido» nunca es 0. | `views.js` (herramienta) |
| `guides/organization-site.md:2114` | - **Se guarda con una rama y un pedido, nunca en la rama principal** (`scripts/lib/repo-proposal.js`): desde el clon temporal que el sitio ya tiene, sin tocar su árbol ni su índice. | `scripts/lib/repo-proposal.js` (herramienta) |
| `guides/organization-site.md:2151` | Slack y Teams por su webhook, cuya dirección nunca se imprime. | `scripts/lib/notify.js` (herramienta) |
| `guides/owner-signatures.md:704` | **Un mensaje de la oficina nunca vale como firma ni como permiso para firmar por delegación.** Lo que el dueño le escribe a una sesión desde `/office` le llega como el aviso de un gancho, que la herramienta anota como aviso del sistema y… | `office-message.js` (herramienta) |
| `guides/pieces/machine.md:65` | Nunca frena. | `scripts/lib/canonical-path.js` (herramienta) |
| `guides/pieces/machine.md:385` | Si no puede bajarlo, el arnés sigue con el del PATH y lo dice; nunca es un rojo. | `scripts/setup/harness/harness-node.js` (herramienta) |
| `guides/pieces/machine.md:407` | ## scripts/lib/canonical-path.js — las carpetas de skills y agentes, siempre reales | `scripts/lib/canonical-path.js` (herramienta) |
| `guides/pieces/machine.md:419` | **Detalle:** [ver](../maintaining/pieces-in-detail.md#scriptslibcanonical-pathjs--las-carpetas-de-skills-y-agentes-siempre-reales) | `scripts/lib/canonical-path.js` (herramienta) |
| `guides/pieces/machine.md:467` | Avisa, nunca bloquea; con `--strict` sale 1. | `scripts/setup/check-engram-project.sh` (herramienta), `install-tycon-hooks.sh` (herramienta) |
| `guides/pieces/machine.md:545` | Se bajan, se leen y se corren, nunca con tubería a un shell. | `scripts/setup/get-harness.sh` (herramienta), `get-harness.ps1` (herramienta), `harness.js` (herramienta) |
| `guides/pieces/metrics.md:129` | `null` con motivo nunca se cambia por 0. | `scripts/metrics/sdlc-stage-metrics.js` (herramienta) |
| `guides/pieces/metrics.md:153` | Lo medido y lo estimado nunca se suman; el supuesto de la estimación vive en `reviewers-cost-assumption.json` y vence. | `scripts/metrics/reviewers-cost.js` (herramienta) |
| `guides/pieces/metrics.md:175` | **Qué es:** Escribe, sin modelo, el archivo de retrospectiva de cada merge a main, en la carpeta de estado de la máquina (nunca en un clon). | `scripts/metrics/retro-heartbeat.js` (herramienta) |
| `guides/pieces/metrics.md:235` | Llega como aviso del sistema, nunca como la persona: por eso no firma. | `scripts/lib/office-messages.js` (herramienta) |
| `guides/pieces/metrics.md:289` | La misma pasada muda los que quedaron colgados en un clon: nunca toca uno versionado ni pisa otro distinto. | `scripts/lib/merge-metrics.js` (herramienta), `upload-runs.js` (herramienta) |
| `guides/pieces/metrics.md:391` | **Por qué existe:** El catálogo sólo podía crecer: «nunca encontró nada» y «nadie la miró» se veían igual. | `scripts/nightly/dashboard/prune.js` (herramienta) |
| `guides/pieces/metrics.md:391` | Nunca retira nada: marca, y decide una persona. | `scripts/nightly/dashboard/prune.js` (herramienta) |
| `guides/pieces/nightly.md:39` | Se enciende con `azure.pedidos_activos: true` en `repos.json`; nunca crea dos veces el mismo pedido y, si no pudo consultar, no crea nada. | `scripts/nightly/dependencies/work-items.js` (herramienta) |
| `guides/pieces/nightly.md:91` | Guarda una lista blanca (nunca el título) y, si una consulta falla, dice no medido con el motivo. | `scripts/nightly/assigned/assigned-items.js` (herramienta) |
| `guides/pieces/nightly.md:103` | Cuenta por el identificador exacto del stage declarado en `operations.json → deployments`, nunca por texto. | `scripts/nightly/deployments/deployments.js` (herramienta) |
| `guides/pieces/pipeline.md:61` | Nunca tira y la llave no sale. | `scripts/lib/nightly-call.js` (herramienta) |
| `guides/production-with-permission.md:122` | Sólo avanza, nunca vuelve atrás. | `update-guard.sh` (herramienta) |
| `guides/production-with-permission.md:122` | Se niega si tu máquina no tiene el permiso, o si el perfil del equipo de tu máquina dice «con la contraseña»: tocar ese perfil sólo puede apagarlo, nunca prenderlo. | `update-guard.sh` (herramienta) |
| `guides/production-with-permission.md:136` | El temporal se borra siempre. | `node-shim.sh` (herramienta) |
| `guides/safety-guard.md:313` | `harness.js sign` firma cualquier id del catálogo, siempre en la terminal: así el agente no puede llenar el registro de firmas con firmas que nadie dio. | `harness.js` (herramienta) |
| `guides/safety-guard.md:582` | Registro: `cover-secrets.jsonl` en la carpeta del estado, con la cantidad y el origen, nunca el valor ni el comando; errores en `cover-secrets-errors.log`, sin valores. | `tycon-config.js` (herramienta) |
| `guides/what-the-harness-does.md:290` | \| actualiza las reglas que tienen que estar siempre cargadas (estilo de respuesta, comunicación) | `sync-claude-md-blocks.sh` (herramienta) |
| `guides/workflow-orchestration.md:268` | - `tycon-plugin-security-basics` → siempre corre (secretos/inputs aplican a backend y frontend) | `tycon-plugin-security-basics` (revisor) |
| `story-format.md:150` | Se puede porque el onboarding clona el arnés en una ruta fija y el `SessionStart` le hace `git pull` en cada arranque, y porque un pre-commit corre siempre en local, nunca en CI. | `scripts/lib/lint-story-frontmatter.js` (herramienta) |
| `story-format.md:331` | **Qué lo exige y a quién.** `scripts/lib/lint-story-frontmatter.js`, en el **pre-commit de cada repo**, lo exige **sólo a la story que nace** en ese commit — sin historial en git— y rechaza **siempre** un valor fuera de la tabla (`fix`, … | `scripts/lib/lint-story-frontmatter.js` (herramienta) |
| `story-format.md:340` | **Dónde se lee.** `sdlc-stage-metrics.js` publica `rework_por_causa` en el snapshot (las cuatro causas siempre presentes, `sin_declarar`, `fuera_de_vocabulario` con nombre, `total` = stories con `followup_of:` en cualquier estado) y el t… | `sdlc-stage-metrics.js` (herramienta) |
