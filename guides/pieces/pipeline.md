# Las bibliotecas del pipeline

En inglés: [pipeline.en.md](pipeline.en.md).

Las fichas de este grupo de [las piezas del arnés](../harness-pieces.md). Cada una dice **qué es** la pieza,
**por qué existe**, **quién la usa** y **dónde se prueba**. El detalle de cada pieza está en
[la guía de detalle](../maintaining/pieces-in-detail.md), bajo el mismo título.

## skills/tycon-pipeline/scripts/lib/first-story.js — la primera historia de la máquina

**Qué es:** Dice si una historia es la primera que cierra la máquina, por evidencia, y al cerrarla ofrece una sola vez la instalación completa en tres renglones.

**Por qué existe:** La instalación por defecto es la mínima: quien no lee la portada nunca veía un freno. La oferta llega cuando ya vio funcionar el arnés.

**Quién la usa:** `marker.js clear` (la oferta, después de archivar el volcado), el paso «preparar el pull request» (la respuesta) y la ejecución de primera vez (`isFirstStory`).

**Dónde se prueba:** `scripts/tests/first-story.test.js`, T7 de `harness-state.test.js` y el grupo `UPGRADE` de `harness-questions.test.sh`

**Detalle:** [ver](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibfirst-storyjs--la-primera-historia-de-la-máquina)

## skills/tycon-pipeline/scripts/lib/models.js — el modelo de cada trabajo del pipeline

**Qué es:** El único lugar donde se define el modelo de cada trabajo del pipeline y cómo lo cambia la organización (`models`).

**Por qué existe:** Estaba escrito en seis lugares y una organización no podía decir quién paga. Con `mandatory_ceiling: true` el tope baja el modelo y avisa, sin frenar.

**Quién la usa:** El pipeline, el control de lanzamientos, el despliegue de Codex, la paridad y la pestaña Configuración del sitio.

**Dónde se prueba:** `skills/tycon-pipeline/scripts/tests/models.test.js`

**Guía:** [harness-cost-tiering](../harness-cost-tiering.md)

**Detalle:** [ver](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibmodelsjs--el-modelo-de-cada-trabajo-del-pipeline)

## scripts/lib/models-env.js — las variables de Claude Code sobre otro proveedor

**Qué es:** Imprime las variables `ANTHROPIC_DEFAULT_<ALIAS>_MODEL` que Claude Code necesita para que cada nivel use el modelo de la tabla del proveedor de la máquina (`team-repos.json → models.providers`). Con `--format json` o `vscode`, las mismas en JSON.

**Por qué existe:** Los revisores piden `haiku`, `sonnet` u `opus`. Con Claude Code sobre Ollama, cada alias recibe un modelo que existe sólo si su variable está puesta, y el arnés no puede ponerla: el entorno de la sesión vive antes de que arranque.

**Quién la usa:** La función `claude-ollama` de la guía de Ollama, y quien quiera ver qué modelo es cada nivel en su máquina.

**Dónde se prueba:** `scripts/tests/models-env.test.js`

**Guía:** [ollama](../integrations/ollama.md)

## scripts/lib/nightly-model.js — el modelo del proceso de la noche

**Qué es:** Dice con qué forma, proveedor y modelo corre la noche (`team-repos.json → models.nightly`, con el tope y los permitidos; la forma vieja se sigue leyendo) y qué llave necesita (una sola, `NIGHTLY_MODEL_KEY`; ninguna con local). Trae la tabla de combinaciones que usan el lector, el sitio y la llamada. Si falta algo, devuelve un estado y no corre.

**Por qué existe:** Un proceso de la noche no es la máquina de un dev: no tiene proveedor ni sesión, así que «el modelo del dev» no vale. El modelo se cambia desde el sitio, no con un pedido de código.

**Quién la usa:** Los procesos de la noche (los aprendizajes y las propuestas de hallazgos) y los temas de la oficina.

**Dónde se prueba:** `scripts/tests/nightly-model.test.js`

**Guía:** [organization-site](../organization-site.md)

## scripts/lib/nightly-call.js — la llamada al modelo de la noche

**Qué es:** La única llamada al modelo de la noche: recibe la elección, la variable de la llave y el pedido, y devuelve el texto o un código de una lista cerrada (`http_429`, `tiempo`, `cortada`…). Anthropic con llave, OpenAI y Ollama van por HTTP; la suscripción, por la CLI `claude`. Nunca tira y la llave no sale.

**Por qué existe:** Antes cada proceso tenía su llamada, con fallos y cortes distintos para lo mismo. Una sola hace que una combinación nueva sirva a toda la noche a la vez.

**Quién la usa:** `scripts/instincts/instinct-model.js` (aprendizajes y temas de la oficina) y `scripts/nightly/findings/propose.js` (propuestas de hallazgos).

**Dónde se prueba:** `scripts/tests/nightly-call.test.js`

**Guía:** [organization-site](../organization-site.md)

## skills/tycon-pipeline/scripts/lib/run-size.js — el tamaño de la corrida

**Qué es:** Decide si una corrida del pipeline es liviana (la story sólo declara documentación o textos) o completa (lo demás), y estima cuánto va a tardar con las corridas anteriores de la máquina.

**Por qué existe:** Una story que sólo reescribía una guía salía con pase adversarial y cuatro horas estimadas: el riesgo contaba archivos, no lo que tocan.

**Quién la usa:** `pipeline.js` (el arranque, el riesgo, la sugerencia de modelo, el portón del pase y los revisores), `marker.js set-size` y `test-gate.sh` (las suites de una liviana).

**Dónde se prueba:** `skills/tycon-pipeline/scripts/tests/run-size.test.js` y los casos `7.32` de `unit-steps-and-closure.test.js`

**Guía:** [harness-cost-tiering](../harness-cost-tiering.md#el-tamaño-de-la-corrida-liviana-o-completa)

## skills/tycon-pipeline/scripts/lib/suite-times.js — tiempos y suites a la vez

**Qué es:** Los segundos de cada suite y cuántas corren a la vez: núcleos menos dos o menos la carga; dos núcleos para la persona.

**Por qué existe:** `suite-times.js slow` lista las lentas; un portón a mano acota desde la bifurcación con main.

**Quién la usa:** El portón y las portables.

**Dónde se prueba:** `suite-times.test.js`, `suite-workers.test.js`

**Guía:** [test-execution-discipline](../test-execution-discipline.md)

## skills/tycon-pipeline/scripts/lib/story-review-record.js — la revisión de la historia antes de programar

**Qué es:** La constancia de la revisión de una historia antes de programar: un revisor la lee una vez y quien orquesta la corrige. La escribe sólo `story-review-record`; `story-review-gate` decide si corre.

**Por qué existe:** La única revisión adversarial corría después de programar: una historia rota se descubría programando.

**Quién la usa:** El paso 6 de `tycon-create-story`, el paso 1 del pipeline y el cierre de la ejecución.

**Dónde se prueba:** `skills/tycon-pipeline/scripts/tests/story-review.test.js` y el examen del revisor (`scripts/controls-bench/reviewer-exams/tycon-story-adversarial-reviewer.json`)

**Guía:** [harness-cost-tiering](../harness-cost-tiering.md#de-dónde-sale-cada-modelo-y-cómo-lo-cambia-una-organización)

## skills/tycon-pipeline/scripts/lib/runtime-waiver.js — el registro de firmas de la matriz

**Qué es:** El registro de firmas con el que el dev perdona un criterio que no se puede verificar corriendo, en `.tycon/runtime-waivers.jsonl`.

**Por qué existe:** Perdonar sin firma abriría la puerta a saltear la matriz. La firma la da la persona (en la ventana de permiso, con un click o un «aprobado» donde la ventana no llega) y lleva una cadena de hash que detecta ediciones a mano. Una firma descartada se dice, con el motivo.

**Quién la usa:** El comando `marker.js runtime-waiver`, la matriz, el paso 8 y el freno del commit.

**Dónde se prueba:** `unit.test.js`, `runtime-matrix.test.js`, `dod-hook-smoke-test.sh`

**Detalle:** [ver](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibruntime-waiverjs--el-registro-de-firmas-de-la-matriz)

## scripts/lib/work-modes.js — los modos de trabajo

**Qué es:** Los modos de trabajo como dato: qué pasos se hacen y qué controles corren en cada uno. Sin `work_modes` en `team-repos.json` valen los cuatro de fábrica; uno de la organización con el mismo id reemplaza al de fábrica, y uno roto cae solo. A un modo guardado, lo que le falta entra con el valor de fábrica (en uno propio, con el que cuida), y lo que no se conoce se ignora: `check` lo lista.

**Por qué existe:** Para leer de un solo lugar los pasos y los controles de cada modo, y que nunca falten los modos.

**Quién la usa:** `work-mode-choice.js`; la ejecución (`run-mode.js`), sólo con un registro aceptado; y «Corrió con», que anota los modos activos.

**Dónde se prueba:** `scripts/tests/work-modes.test.js`, `team-repos.test.js`, `org-config-repo-key.test.js`

## skills/tycon-pipeline/scripts/lib/topics.js — los temas que el arnés reconoce

**Qué es:** La lista cerrada de temas que una regla puede elegir, con un detector por tecnología; los paquetes suman los suyos. `catalog` dice qué puede elegir un repo; `detect`, qué temas toca un cambio. Como hoy, pagos y permisos marcan por la ruta, y manifiestos y .sql también en pruebas.

**Por qué existe:** Para que una regla diga «toca pagos» sin texto libre que interprete un modelo, y nunca prometa mirar lo que el arnés no sabe mirar.

**Quién la usa:** Las reglas (`work-rules.js`); `risk-paths.js` y `pipeline-risk.js` toman de acá sus expresiones.

**Dónde se prueba:** `skills/tycon-pipeline/scripts/tests/topics.test.js`, `scripts/tests/work-rules.test.js`, y las claves del manifiesto en `packs.test.js`

**Guía:** [reviewer-packs](../reviewer-packs.md#qué-lleva-un-paquete)

## scripts/lib/work-rules.js — las reglas que suman controles

**Qué es:** Las reglas «si el cambio toca este tema, en estos modos, suma estos controles», como dato de `team-repos.json` (`work_rules`). Sin la sección valen las nueve de fábrica; una de fábrica nueva llega sugerida y una borrada no vuelve. `convert` pasa las carpetas de hoy a reglas.

Una regla propia de la organización mira una carpeta, la pantalla o el tamaño, y sólo suma: lo de fábrica lo decide el riesgo de hoy. La que no se puede usar se dice.

**Por qué existe:** Para que haya una sola forma de marcar riesgo, que la organización ve y cambia.

**Quién la usa:** `rule-check.js` con historia y `mode-owed.js` en el camino corto, por lo que suman las propias.

**Dónde se prueba:** `scripts/tests/work-rules.test.js` y `work-rules-checks.test.js`

## skills/tycon-pipeline/scripts/lib/rule-check.js — qué regla pide cada control

**Qué es:** Le pone nombre al riesgo alto de hoy (`computeDelicate` con historia, `riesgoDeArchivos` sin ella): qué regla lo pide, por qué archivo y qué le falta al modo. Suma lo de las reglas propias. Lo que los temas verían de más va aparte (`sombra`).

**Por qué existe:** Para que una persona vea «lo pide la regla Base de datos, por x.sql» sin que cambie lo que se pide.

**Quién la usa:** Con modo: el cierre de los pasos (`workMode.sumados`), la revisión del plan, el portón del pase, el cierre de la tanda y la ficha de espera. En el camino corto: `adhoc test` guarda la sombra en el carril y en el registro (`reglas-de-trabajo`); el freno de guardar nombra la regla.

**Dónde se prueba:** `rule-check.test.js` y `save-brake-rules.test.js`, en `skills/tycon-pipeline/scripts/tests/`

## scripts/tools/risk-vs-topics.js — lo que la regla de hoy marca y los temas no

**Qué es:** Una medición de sólo lectura: en los commits de los últimos días de cada clon, los archivos que hoy piden controles y que ningún tema con regla de fábrica marca, por caso (permisos o pagos por la ruta, un manifiesto o un .sql en pruebas, otros). Mira el clon de hoy, no el árbol de cada commit; en una docena de repos tarda minutos.

**Por qué existe:** Para decidir con números, y no a ojo, qué deja de pedir controles el día que deciden los modos.

**Quién la usa:** Quien mantiene, a mano (`--repo <clon>… [--days <n>] [--json]`).

**Dónde se prueba:** `scripts/tests/risk-vs-topics.test.js`

## scripts/lib/work-mode-choice.js — el modo que elige el dev al encargar

**Qué es:** El modo que elige el dev en el cuadro al encargar una tarea, y su registro: un archivo por elección en `.tycon/work-mode-choices/`, con el modo, su huella y el click. El cuadro sugiere uno (`mode-suggestion.js`). Sin persona va el predeterminado, o «Cambio chico» en un arreglo. Desde Codex, `harness.js sign work-mode`. **Apagado:** hasta la fecha de `modes-launch.js`.

**Por qué existe:** Para dejar escrito, sin que el agente lo cambie, con qué modo se hizo cada cambio.

**Quién la usa:** las entradas; `choose`, `record-process` y `copy-to`, según la fase de `work-mode-gate.js`.

**Dónde se prueba:** `scripts/tests/work-mode-choice.test.js`, `ci-gate-work-mode.test.js`, `coordination-mode-choice.test.js`, `owner-approvals.test.js`, `work-modes.test.js` y `story-gate.test.js`

## scripts/lib/modes-launch.js — desde qué día deciden los modos en cada repo

**Qué es:** Las fechas en que se prenden los modos, una para los repos del arnés y otra para los productos, y su aviso. **Apagado:** un grupo con su fecha en `null`. En la nube de Claude, los productos se prenden también con `modes_in_cloud`. `modes-launch.js open-runs` lista los trabajos abiertos sin modo: se mira antes de poner una fecha.

**Por qué existe:** Los productos se prenden cuando se cumplen sus condiciones, no por calendario: la fecha prevista no prende nada.

**Quién la usa:** la elección del modo (`work-mode-choice.js`), el portón (`work-mode-gate.js`), «Cómo trabaja» y `extension-notices.js`, que da el aviso una vez por día.

**Dónde se prueba:** `modes-launch.test.js`, `modes-launch-switch.test.js`, `modes-launch-open-runs.test.js` y `modes-launch-phases.test.js`

## scripts/lib/work-mode-gate.js — el modo de cada pedido en el portón de CI

**Qué es:** El modo de trabajo de cada pedido en el portón de CI: verifica sin la máquina los registros que el pedido agrega, muestra el modo, compara la línea del pedido y dice qué deja de pedir el modo. A una historia la juzga con el modo que se eligió para ella y lo que le sumaron las reglas. Un pedido sin modo elegido no se frena: lleva los controles de siempre. No ve los pasos de un arreglo sin historia, y lo dice. **Apagado:** hasta la fecha del grupo del repo (`modes-launch.js`).

**Por qué existe:** Para que ningún pedido entre con un modo que nadie eligió.

**Quién la usa:** `tycon-ci-gate.js`, `signed-record-approval.js` y `work-mode-choice.js`.

**Dónde se prueba:** `ci-gate-work-mode.test.js`, `signed-record-approval-ci.test.js` y el banco (`porton-modo-registro-falso.json`)

## scripts/lib/work-priority.js — la prioridad de un modo

**Qué es:** Lee las fichas de un modo con prioridad (una por cambio y tanda, otra por tarea sin sesión, 12 horas cada una): si una sesión o un pedido tiene prioridad y qué tareas esperan. **Apagado:** sin fichas (los modos apagados), todo como siempre.

**Por qué existe:** Para que una urgencia vaya primero en la próxima sesión, el turno pesado y la cola de main, sin cortar lo que ya corre.

**Quién la usa:** `coordination.js`, `heavy-turn.js` y `stuck-pr-notice.js`.

**Dónde se prueba:** `work-priority.test.js`, `coordination-notice.test.js`, `heavy-turn.test.js` y `stuck-pr-notice.test.js`

## skills/tycon-pipeline/scripts/lib/run-mode.js — la corrida hace los pasos de su modo

**Qué es:** Los pasos, los topes y las casillas de adentro de cada paso (`checkOn`) de una ejecución con historia, según el modo que eligió el dev. Lee el registro aceptado de la rama y deja `workMode` en el marcador para los frenos. Un cambio que toca datos o no se puede medir trae de vuelta a los revisores. **Apagada hasta la fecha del grupo del repo (`modes-launch.js`).**

**Por qué existe:** Para que a un Cambio chico no lo frene un paso que su modo no tiene, sin que el agente cambie el modo ni apague una casilla con una bandera.

**Quién la usa:** `pipeline.js`, `marker.js`, los frenos de edición, de la historia y del commit, y la ventana de permiso.

**Dónde se prueba:** `run-mode.test.js` y `run-mode-checks.test.js` del pipeline, `work-modes.test.js` y el banco

**Detalle:** [ver](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibrun-modejs--la-corrida-hace-los-pasos-de-su-modo)

## skills/tycon-pipeline/scripts/lib/lane-test-gate.js — las pruebas del camino corto con un modo

**Qué es:** En un camino corto abierto con un modo, `marker.js adhoc test` sin comando corre el portón de pruebas sobre lo tocado, con la base del camino corto, y anota en él qué líneas cambiadas pasaron por una prueba. Lo que traiga la sesión en su entorno (una base, un alcance, otra salida) no le llega al portón. **Apagada hasta la fecha del grupo del repo (`modes-launch.js`).**

**Por qué existe:** Para que en un cambio sin historia las pruebas no las elija la sesión, y quede escrito si alguna pasa por lo que cambió.

**Quién la usa:** `marker.js adhoc test`.

**Dónde se prueba:** `run-mode-adhoc.test.js` del pipeline

## skills/tycon-pipeline/scripts/lib/adhoc-touched-tests.js — qué hace el guardado si las pruebas no pasan por lo tocado

**Qué es:** Lee lo que anotó `adhoc test` y dice si hay archivos tocados sin pruebas que pasen por sus líneas, o sin medir. Lo que hace el freno de guardar con eso se decide acá, en un solo renglón: anotarlo y guardar, o no guardar. De entrada, anotar. **Apagada hasta la fecha del grupo del repo (`modes-launch.js`).**

**Por qué existe:** Para que la decisión del dueño sobre anotar o frenar viva en un solo lugar y cambie sin tocar el freno.

**Quién la usa:** el freno de guardar (`save-brake.js`).

**Dónde se prueba:** `run-mode-adhoc.test.js` del pipeline

## skills/tycon-pipeline/scripts/lane-live-check.js — probar en vivo un cambio sin historia

**Qué es:** En un camino corto firmado, corre el comando que prueba la aplicación con el mismo envoltorio que una historia (`smoke-run.sh`) y anota en el camino corto si pasó, atado a su código: si el código cambia, deja de valer. No cuenta correr sólo pruebas automáticas ni simular el servidor. Lo que pide criterios de una historia (la matriz, la guía para el tester, la prueba a mano) no corre, y lo dice.

**Por qué existe:** Para que un cambio sin historia pueda mostrar que se probó andando, y sobre qué código.

**Quién la usa:** la sesión, a mano: `lane-live-check.js --pass-if '<qué tiene que pasar>' -- <comando>`. La lee el freno de guardar (`mode-owed.js`).

**Dónde se prueba:** `lane-live-check.test.js` del pipeline

## skills/tycon-pipeline/scripts/lib/mode-owed.js — qué pide guardar por el modo del camino corto

**Qué es:** Dice qué debe un camino corto por el modo que lleva (los revisores, la revisión a fondo y la prueba en vivo) y por las reglas propias que toca, y qué le falta. Cada cosa vale con su constancia; cambiar código la vence. Sin modo no pide nada; lo de riesgo alto se pide igual; la suspensión del perfil no la apaga. Lo que sin historia no corre se nombra y no frena: esa lista vive sólo acá. **Apagada hasta la fecha del grupo del repo (`modes-launch.js`).**

**Por qué existe:** Para que elegir un modo con revisores valga lo mismo con historia o sin ella.

**Quién la usa:** el freno de guardar (`save-brake.js`) y los comandos de revisores del camino corto (`pipeline-lane.js`).

**Dónde se prueba:** `mode-owed.test.js` del pipeline, y `mode-owed-save.json` en el banco de controles

## skills/tycon-pipeline/scripts/lib/screen-change.js — si una pantalla pide maqueta

**Qué es:** Compara la pantalla de antes con la de después. Si sólo cambian textos, colores o estilos de una lista cerrada, no pide maqueta; ante la duda, la pide y dice el archivo, el renglón y qué cambió. Otra palabra pasa sólo en un título, un párrafo o una celda que no estén adentro de un componente propio, una lista, la etiqueta de un campo o algo que se toca, en cualquier idioma. Lee React y `.css`. No ve una letra del color de su fondo.

**Por qué existe:** Para no aprobar una maqueta por un texto, sin que se cuele un cambio de la pantalla.

**Quién la usa:** la pantalla del camino corto (`adhoc-screen.js`) y `mockup.js`, al preparar el pull request.

**Dónde se prueba:** `screen-change.test.js` y `adhoc-screen.test.js` del pipeline, y `78-camino-corto-maqueta.json` en el banco de controles

## skills/tycon-pipeline/scripts/lib/step-runners.js — quién hace cada paso y con qué

**Qué es:** Quién hace cada paso del modo (la máquina, una persona, un agente o la sesión) y con qué nivel y esfuerzo se lanza cada agente del arnés, con el techo y sin máximos automáticos. **Apagada hasta la fecha del grupo del repo (`modes-launch.js`).**

**Por qué existe:** Para que cada modo cueste lo que vale y el pedido diga con qué se lanzó cada paso, sin inventar el esfuerzo de la sesión.

**Quién la usa:** `pipeline.js` (`validators`, `advisors`, `smart-reloop`, `deep-review-gate`), la revisión del plan, `reviewers-run` de Codex y `work-mode-choice.js pr-line`.

**Dónde se prueba:** `step-runners.test.js` del pipeline, y T6, T11 y T12 en las de Codex y del modo

**Detalle:** [ver](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibstep-runnersjs--quién-hace-cada-paso-y-con-qué)

## skills/tycon-pipeline/scripts/lib/extra-actions.js — acciones extra antes y después de un paso

**Qué es:** Corre las acciones que el modo pide antes o después de un paso prendido, siempre de un paquete instalado. Falla si sale distinto de 0, no termina, no está disponible o cambia archivos del repo. Con «frena si falla», la ejecución espera; la firma del plan ya guardada vale.

**Por qué existe:** Para que una organización sume sus pasos propios a la ejecución sin tocar el arnés, desde un paquete revisado. Apagada hasta la fecha del grupo del repo: sin un modo elegido, no corre nada.

**Quién la usa:** `pipeline.js start`, `marker.js complete-step` y `extra-actions retry`, el freno de edición y el renglón del pedido.

**Dónde se prueba:** `extra-actions.test.js` del pipeline, `scripts/tests/work-modes.test.js` y un caso del banco

**Guía:** [extra-actions](../extra-actions.md)

**Detalle:** [ver](../maintaining/pieces-in-detail.md#skillstycon-pipelinescriptslibextra-actionsjs--acciones-extra-antes-y-después-de-un-paso)

## skills/tycon-pipeline/scripts/lib/edit-check.js — el chequeo de después de cada edición

**Qué es:** Después de editar un archivo de un repo del arnés, mira si carga (`node --check`, `bash -n`) y, con las herramientas de lint en la máquina, si suma un hallazgo que la línea de base no tiene. Avisa sólo a la sesión, con las pruebas que nombran el archivo; si está bien, calla.

**Por qué existe:** Un error de sintaxis se descubría una hora después, en la CI. Así llega en el mismo turno, en menos de un segundo.

**Quién la usa:** El despachador de después de editar, justo después de `on-edit`.

**Dónde se prueba:** `edit-check.test.js` del pipeline, T27 y T28 de `scripts/tests/lint-baseline.test.js` y un caso del banco
