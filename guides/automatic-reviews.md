# Las revisiones automáticas

Antes de programar, un agente revisa el **plan** de la historia; después de programar, la **revisión a fondo** ejecuta
el código para buscarle defectos. Esta guía junta cuándo corre cada revisión, quién la lanza, con qué revisor, quién
aprueba, cuándo el dueño cuenta como ausente y cómo se configura. En inglés: [automatic-reviews.en.md](automatic-reviews.en.md).

Todo se configura en el sitio de la organización, pestaña Configuración, «Cómo trabaja el agente» (secciones **Revisión del
plan**, **Con qué corre la revisión**, **Revisión a fondo** y **Vueltas de revisores**), y queda en `team-repos.json` del
repo del perfil. Un valor malo cae al de fábrica sólo en su clave, y se dice.

**Primero manda el modo de trabajo** ([Los modos de trabajo](work-modes.md)): dice si el cambio lleva la revisión del plan
y la revisión a fondo, y quién aprueba el plan; ahí tu organización puede pedir más: que lo apruebe siempre una persona
(`plan_review.routine_approval: person`). Si el modo las trae, las matrices de abajo dicen cuándo corren. Si no las
trae, no corren, salvo que el cambio toque algo delicado o no se pueda medir: ahí la revisión a fondo se suma igual y el
plan lo aprueba una persona.

## Qué corre en cada modo

Así vienen los cuatro de fábrica, con una historia de rutina. Tu organización los puede cambiar.

| Modo | Revisión del plan | Quién aprueba el plan | Revisores | Revisión a fondo |
|---|---|---|---|---|
| Funcionalidad nueva | La que dice la matriz 1 | La revisión, si dio «aprobado». Si no, una persona | Sí | La que dice la matriz 2 |
| Mejora | No | Una persona | Sí | No |
| Cambio chico | No | Nadie: no lleva plan | No | No |
| Urgencia | No | Nadie: no lleva plan | No | No |

**Si el cambio toca algo delicado,** se suma lo que al modo le falta:

- Los revisores y la revisión a fondo corren en los cuatro.
- El plan, si el modo lo lleva, lo aprueba una persona. La única excepción es la nube de Claude, si tu organización lo
  deja a la revisión (abajo, «Dejar lo delicado a la revisión»).
- En «Mejora», con historia, se suma además la revisión del plan. Ahí sólo informa: aprueba la persona.

**Sin historia,** el plan lo aprueba siempre una persona, también en «Funcionalidad nueva». La revisión del plan informa y
no aprueba. Los revisores, la revisión a fondo y la prueba en vivo que trae el modo se piden antes de guardar.

Un ejemplo de cada modo:

- **Funcionalidad nueva:** una pantalla para cargar facturas. La revisión mira el plan y da «aprobado»: se empieza a
  programar sin un click tuyo. Si la pantalla suma una tabla a la base, el plan lo aprobás vos.
- **Mejora:** un filtro por fecha en una lista. El plan te llega a vos. Después corren los revisores. No hay revisión a
  fondo.
- **Cambio chico:** un texto mal escrito en un botón. No corre ninguna revisión. Si el mismo arreglo toca quién puede ver
  qué, corren los revisores y la revisión a fondo.
- **Urgencia:** un error que hoy frena a los usuarios. El modo viene sin revisiones, para salir rápido. Si el arreglo toca
  la base de datos, que es algo delicado, corren igual.

El texto del pedido dice lo que se sumó y por qué, por ejemplo: «Se sumó: Revisión a fondo — lo pide la regla Base de
datos, por `010_facturas.sql`».

## Delicada o de rutina

Una historia es **delicada** si `pipeline.js risk-class` la marca así: toca seguridad, datos, frenos, firmas, el
instalador, producción, una migración, código con hilos, colas, candados o servicios de fondo (o una ruta de
`concurrency_paths:` en `.tycon/advisors.yaml`), o declara `sensible:`. En duda, delicada. Lo demás es **de rutina**.

Con un modo de trabajo se mide igual, y cada motivo lleva el nombre de una regla: Base de datos, Pagos, Permisos, Secretos
y cifrado, Producción, Controles del arnés, Dependencias, Concurrencia, o Declarada por la historia. Ese nombre es el que
sale en el pedido.

## Cuándo el dueño cuenta como ausente

- Está puesta **la marca de ausente**. La pone quien recibe el mensaje del dueño cuando dice que se va («seguí en
  autónomo», «me voy», «hasta mañana» o algo parecido): la coordinadora, o la propia sesión si no hay coordinadora, con
  `marker.js owner-away set --phrase "<lo que dijo>"`. La frase tiene que estar en un mensaje que el dueño tipeó en esa
  pestaña en los últimos 30 minutos; si no, sale 2 y no pone la marca. Se borra sola cuando el dueño vuelve: un
  mensaje tipeado por él, un mensaje de la oficina verificado, una firma suya, o a las 24 horas. La oficina la muestra
  mientras está puesta.
  Con la marca puesta, `owner-next` no arma el cuadro de una firma: dice que se le avise al dueño por los canales de los
  avisos y que se espere a que escriba, y la firma queda en la lista sin cambios.
- O la pregunta de una revisión lleva `plan_review.owner_away_minutes` minutos sin respuesta (de fábrica 20). Los
  minutos se cuentan desde que se anotó la pregunta (`marker.js review-ask`).

## Matriz 1: la revisión del plan

Vale en un modo que trae «Revisar el plan» (de los de fábrica, «Funcionalidad nueva») y en un cambio sin modo.

| ¿Delicada? | ¿Se corre? (de fábrica) | Quién aprueba si sale «aprobado» |
|---|---|---|
| Sí | Siempre, sin preguntar (`plan_review.delicate: always`) | El dueño, con su click o su «aprobado» y el resultado en el cuadro; también la maqueta. Nunca la coordinadora ni el arnés solos, aunque el perfil nombre `plan-approval:delicada` |
| No | Se le pregunta al dueño (`plan_review.routine: ask`). Dueño ausente: se revisa (`plan_review.routine_owner_away: review`) | La revisión, con o sin coordinadora (`plan_review.routine_approval: review`): con coordinadora, ella firma en nombre del dueño; sin coordinadora, se aprueba sin click. Con `person`, el dueño |

Se lanza con «Armar el plan» cerrado y sin una pregunta abierta a la persona sobre esta revisión (salvo que cuente como
ausente): antes, `plan-review` se niega sin lanzar nada y dice por qué. La cuarta vuelta de la misma historia, por
cualquier motivo, la decide una persona: su «review» a la pregunta, o la vuelta extra firmada; su ausencia no alcanza. La lanza la coordinadora (`marker.js plan-review --for-session <sesión>`); sin coordinadora, la propia sesión
(`marker.js plan-review`). La de la propia sesión aprueba un plan de rutina igual que la de la coordinadora; sólo
informa en una historia delicada o con `plan_review.routine_approval: person`. De fábrica corre dos lentes: «suposición
falsa», lo que el plan cree del código y no es cierto, y «demasiado complicado», un plan más grande que el problema que
resuelve. Si lo es, el hallazgo dice cuál es la versión simple; una mejora del código no es demasiado por ser grande.
Los resultados:

| Resultado | Qué pasa |
|---|---|
| «aprobado» | Rutina: se aprueba, con o sin coordinadora (con coordinadora, ella firma; sin ella, `complete-step approve-plan` cierra sin click). Delicada, o con `plan_review.routine_approval: person`: le llega al dueño con «revisado, sin hallazgos» (una delicada la aprueba sólo el dueño, aunque el perfil nombre `plan-approval:delicada`) |
| «aprobado con notas» | Confirmados por debajo del corte de gravedad: cuenta como aprobado, la sesión los corrige al implementar y el cuadro los muestra |
| «rechazado» | Sólo por un confirmado en el corte (de fábrica, un defecto). La sesión corrige el plan y la revisión vuelve a correr. Llega al dueño al tope de rechazos seguidos (`review.max_rounds`, de fábrica 3), o enseguida con `plan_review.rejected_reaches_owner: true`. Cada hallazgo lleva un número de la historia que no cambia entre vueltas (H1, H2…), y desde la segunda vuelta la revisión dice cuáles quedaron resueltos, cuáles siguen y cuáles son nuevos. Si a la 3.ª vuelta aparecen hallazgos nuevos, el plan no converge: llega a una persona con la propuesta de partir la historia en vez de otra vuelta |
| «sin veredicto» | Le llega al dueño con «no se pudo revisar: <motivo>». Si el plan o la historia cambiaron mientras corría, se reintenta una sola vez, con todos los cambios juntos. De la historia cuenta lo que define la construcción: su registro de después, «Ajustes después de la firma» y el `status` no la cambian; ante la duda, cuenta la historia entera |
| Se eligió no revisar | Aprueba el dueño, y el cuadro dice «sin revisión» |

### Dejar lo delicado a la revisión

Hay equipos donde una persona mira cada cambio antes de publicarlo, en otro lugar que el arnés no ve. Para ellos el click
del plan llega antes de que haya algo que mirar. Con `plan_review.delicate_approval: review` en `team-repos.json`, el plan
de una historia delicada lo aprueba su revisión, si dio «aprobado», y el cierre no lo devuelve a una persona. Tampoco si
el arnés no pudo saber si es delicada.

- **Prendela sólo donde Claude no pueda llegar a una base que otros usan.** Vale para todo lo delicado, también las
  tablas. Donde Claude trabaja en la nube, es para los proyectos sin una base conectada, o con una descartable de ese
  pedido. Un proyecto con una base conectada, o la máquina de una persona, tiene que esperar a que correr una migración
  contra una base compartida pida un click. El arnés no lo comprueba: lo cuida quien escribe esta configuración, que en
  la nube es el programa que manda cada pedido.
- **Prendela sólo si alguien mira el cambio antes de publicarlo.** El arnés tampoco lo comprueba: sin esa persona, un
  cambio delicado llega al final sin que nadie lo haya visto. Para ella, al guardar mide el cambio entero, en todos
  los repositorios de la historia, y anota qué toca, en palabras: el último renglón `delicate-to-look-at` de `gates.log`,
  campo `toca` (vacío, nada delicado). Si ese renglón falta, no se sabe qué toca: quien lo muestra lo dice, y no lo toma
  por un cambio común.
- **De fábrica está apagada** (`person`): lo aprueba el dueño, como dice la tabla de arriba.
- **Dos cosas siguen frenando, y el mensaje dice cuál:** una historia o un plan que no se pueden leer, porque no hay qué
  aprobar; y algo mal escrito en `plan_review`, porque ahí la clave no está prendida.
- **No cambia lo demás.** Un plan rechazado sigue sin pasar, `plan_review.routine_approval: person` manda sobre ella, los
  revisores y la revisión a fondo corren igual, y los frenos de producción y de borrado no se mueven.
- **Con un modo de trabajo vale sólo en la nube de Claude.** Ahí la revisión aprueba también el plan de un modo que pide
  una persona («Mejora») y el que una regla manda a una persona; si el modo no trae «Revisar el plan», se la suma. En una
  Mac o en Windows, con un modo, la opción no hace nada. Sin modo vale en cualquier máquina.
- **En la nube alcanza a todos:** a los pedidos que manda un programa y a quien trabaja ahí a mano. Si alguien trabaja a
  mano, la organización que la prende tiene que asegurarse de que una persona mire el cambio antes de publicarlo.
- **Una historia con pantalla sigue pidiendo una persona:** aprueba la maqueta y el plan juntos, también en la nube.
- **En la nube, el freno de bases del arnés no está:** existe sólo en las Mac. Ahí lo que impide llegar a una base es la
  red del entorno, si está en «Limitado». Con la red en «Completo» no prendas esta opción.
- **En la nube, escribí también `plan_review.routine: always`.** De fábrica pregunta si se revisa un plan de rutina, y ahí
  nadie contesta.

### Con un modo de trabajo

Con un modo de trabajo, quién aprueba el plan lo dice el modo, y la organización manda sobre él para pedir más: con
`plan_review.routine_approval: person`, el plan lo aprueba siempre una persona, aunque el modo lo deje a la revisión. Al
revés no: `review` no le saca el click a un modo que lo pide. Con modo o sin él, alcanza con que lo pida el arnés que corre
o el instalado en la máquina, y si uno de los dos no se puede leer también aprueba una persona. El plan va a una persona,
en este orden, si: una regla pide que lo apruebe una persona, o no se pudo medir; el modo no tiene «Revisar el
plan»; el modo tiene prendida «lo aprueba una persona»; lo pide la organización, o no se pudo leer qué pide; o lo pide la
máquina (`TYCON_PLAN_ROUTINE_APPROVAL=person`). Si no, lo aprueba el «aprobado» de la revisión. Un cambio que toca producción,
la base de datos o quién ve qué va siempre a una persona: ninguna casilla del modo ni una regla editada lo cambian. La
única excepción es la nube de Claude con `plan_review.delicate_approval: review` («Dejar lo delicado a la revisión»). Las
lentes son las casillas de «Revisar el plan» del modo, no `plan_review.lenses`; ésas corren sólo si una regla le suma la
revisión a un modo que no la trae. El tope de rechazos sigue el mismo orden que las vueltas de
revisores: el repo, el modo, la organización y el de fábrica. Un cambio sin modo elegido sigue todo como arriba.

### Qué garantiza la revisión que lanza la propia sesión

Sin coordinadora, el «aprobado» de la revisión que lanza la propia sesión aprueba un plan de rutina. Lo que garantiza:

- **Corre como otro proceso y con sus lentes**: `marker.js plan-review` devuelve el comando del corredor
  (`workflow-lite.js` con el guion de la revisión a fondo), con el revisor, el modelo y las lentes de la organización. No es la
  sesión que escribió el plan la que lo juzga.
- **El veredicto queda atado a la versión exacta del plan y de la historia**: la preparación guarda sus huellas; si el plan
  cambia mientras corre, queda «sin veredicto», y al aprobar se vuelven a calcular las dos. Un plan, una historia o una
  parte que cambiaron después de la revisión no se aprueban solos: hay que volver a lanzarla.
- **Un cambio al plan que sólo responde a la revisión no la repite.** Si la revisión aprobó (con notas o sin ellas) y
  después el plan cambió, `marker.js plan-review` primero le pregunta a un modelo si el cambio sólo responde a lo que la
  revisión pidió, sin cambiar lo que el plan hace. El modelo sale de la misma lista de revisores de la organización
  (`review_runner.order`) y de la tabla de su proveedor: anda con cualquier proveedor del arnés. Si dice que sí, la
  revisión vale para el plan de ahora, no hay pase que correr, y el cuadro de la firma muestra lo que cambió y el motivo
  del modelo. Si dice que cambia lo que el plan hace, si no hay modelo que conteste, o si también cambiaron la historia, la
  parte o lo delicado, se repite la revisión entera. Cada cambio se juzga contra el plan que revisó el pase, sin tope de
  renglones. No cuenta como otra vuelta. Después de un rechazo no aplica: la corrección vuelve a revisarse entera. Un «cambia»
  del modelo queda anotado en gates.log: desde ahí no se le vuelve a preguntar, ni con el plan retocado, hasta otra revisión entera.
- **Sin veredicto o rechazado, el plan espera a una persona**, como con la coordinadora.
- **Queda anotada**: la revisión en gates.log (`plan-review`), la aprobación en el registro común de firmas
  (`signatures.jsonl`), y las dos en el marcador (`planApproval.revision`) y en `approvals.jsonl` de la ejecución, a nombre
  de «revisión automática (<modelo>)». Viaja en el commit del pedido y la lee el portón de CI.
- **La sesión no puede escribirse el veredicto**: la carpeta `plan-review/` del estado está protegida contra lo que el
  agente escribe, mueve o borra, y el resultado vale sólo desde la ruta que nombró la preparación (el `--out` del
  corredor). El corredor del arnés pasa sólo como lo imprime `marker.js plan-review`: con el pedido que preparó el
  arnés, una sola vez y por su ruta exacta (`--args-file '<…>/<destino>.args.json'`, absoluta, al lado del `--out` y
  en la carpeta de la revisión del estado; los args van en un archivo porque en Windows no entran en la línea de
  comando). Con un pedido armado a mano o leído de otra ruta (un `..`, otra carpeta con el mismo nombre, `~` o una ruta
  relativa), palabras que el shell lee distinto (una barra invertida, comillas dobles, `$`), otro `--out`, un destino
  en una variable o relativo después de un `cd`, la forma vieja `--args "$(cat …)"`, o revisores propios
  (`--agents-dir`, otra lista de `--runners`), el freno lo para. Con la herramienta Workflow
  de Claude Code el resultado pasa por la sesión, no llega a esa ruta, y el plan espera a una persona.
- **La sesión no puede sacarse el click**: la variable `TYCON_PLAN_ROUTINE_APPROVAL` sólo aprieta (`person`); en
  `review` no saca el que pide la organización. Una llave de quién aprueba mal escrita, o una configuración de la
  organización que no se lee, o un lugar del arnés donde no hay un arnés, no aprueba sola: el plan espera a una persona,
  con el problema en el motivo.

Lo que **no** garantiza: que el plan sea lo que el dueño quería. La revisión busca errores sobre el código, no
intenciones. Por eso vale sólo para rutina: el dueño lo ve en el pedido (las aprobaciones de la ejecución) y puede
volver a pedir el click para todos los planes (`plan_review.routine_approval: person`). Y su límite, el de toda la
delegación: todas las sesiones corren con el mismo usuario del sistema, así que el arnés cierra el camino fácil (la
carpeta protegida y el resultado sólo del corredor), no una falsificación coordinada de la constancia y de los registros.

## Matriz 2: la revisión del código (la revisión a fondo)

Vale en un modo que trae «Revisión a fondo» (de los de fábrica, «Funcionalidad nueva») y en un cambio sin modo. En los
demás modos corre sólo si el cambio toca algo delicado: la primera fila.

| | Cambio chico (hasta `deep_review.small_max_files` archivos de código, de fábrica 6) | Cambio grande |
|---|---|---|
| Delicada | Corre siempre (`deep_review.delicate: always`) | Corre siempre |
| No delicada | De día, se pregunta (`deep_review.small_routine_day: ask`). Dueño ausente: corre (`deep_review.small_routine_owner_away: run`) | Corre (`deep_review.large_routine: run`) |

La lanza la propia sesión; la coordinadora sólo da el turno. Un cambio chico pero denso, o uno de riesgo NORMAL por
otro criterio que el tamaño, cuenta como grande. Lo de siempre sigue ganando: la constancia firmada de saltear, el
`always` del repo o de la organización, las banderas que lo fuerzan y la superficie compartida. Una ejecución de sólo
documentación no tiene revisión a fondo.

La primera vuelta de revisores sale sin esperarla. La segunda sí espera su resultado, si ya se sabe que corre: lo que
encuentre se arregla junto con lo de la primera vuelta. Una ejecución que ya hizo la segunda sigue como estaba, y una
vuelta que no lanza revisores no espera.

**El modo suspendido** (`approvals.suspended_until` del perfil del equipo, `guides/owner-signatures.md`, «El modo
suspendido»): hasta su fecha, en los repos que nombra, la revisión a fondo no corre en ningún cambio, tampoco en lo delicado
ni con el `always` del repo o de la organización. Sólo la corre un pedido explícito de la ejecución (`--deep-review`). En los demás
repos la matriz sigue igual.

## Matriz 3: con qué corre la revisión (las dos)

| Opción (`review_runner.order`) | Qué corre | Dónde se declara |
|---|---|---|
| `claude` (de fábrica) | Claude Code por terminal | `integrations/review-runner/integration.json` |
| `codex` | Codex por terminal | ídem |
| `cursor` | el agente de Cursor por terminal | ídem |
| `claude-ollama` | Claude Code con los modelos de Ollama | ídem |
| `custom` | el comando que escribe la organización (`review_runner.custom_command`) | el perfil (`team-repos.json`) |

La primera de la lista es «el revisor» y las demás, el orden de respaldo: si uno llega a su tope de uso o falla, el
mismo agente se relanza con el siguiente. En el modo código sólo corre un revisor confinado. Con
`review_runner.verifiers: per_lens` (de fábrica) la revisión lanza un verificador por clase de hallazgo, en vez de uno
por hallazgo.

## La gravedad que frena y el tope de vueltas

Sólo un hallazgo confirmado con gravedad en el corte `review.blocking_severity` (de fábrica `bug`) rechaza el plan o es
CRITICAL en el código; lo demás confirmado son notas o avisos. El tope de vueltas `review.max_rounds` (de fábrica 3) vale
para las dos revisiones; un repo lo ajusta en su `.tycon/advisors.yaml`, por commit. No hay ajuste por máquina.

## Los críticos de los revisores los anota el arnés

El agente arma `findings.json` con lo que dijeron los revisores, pero no es el único que lo escucha. Cada revisor del
paso «Revisores» cierra su respuesta con un renglón fijo: `Veredicto: limpio`, o `Veredicto: hallazgos (SEC-C1, SEC-C1,
SEC-W2) · bloquea: sí`, con la regla una vez por hallazgo. Cuando el revisor termina, el arnés lee ese renglón de la
respuesta del propio revisor y anota cuántos críticos dio de cada regla. Lo anota en el estado de la máquina, en una
zona que el agente no puede escribir. Lo lee el gancho del fin de un subagente en Claude Code, y el lanzador de los
revisores en Codex.

Al escribir los hallazgos y al cerrar el paso «Hallazgos», el arnés compara `findings.json` con lo anotado, y frena si:

- falta un crítico, o aparece con una gravedad menor;
- un crítico figura como arreglado sin una vuelta posterior del mismo revisor que ya no lo reporte;
- un crítico figura como refutado sin la constancia del verificador;
- un revisor del set no dejó un renglón que se pueda leer.

Un revisor ilegible nunca cuenta como «sin críticos». Si cerró sin el renglón de veredicto, el arnés se lo pide una sola
vez, al mismo revisor y sin que cambie su revisión: en Claude Code, el gancho del fin del subagente lo hace seguir con ese
pedido; en Codex, el lanzador lo corre una vez más sobre el mismo contexto, con su propio reporte. Lo que conteste
después cuenta en la misma vuelta, y el pedido no suma una vuelta ni una salida. Si tampoco lo da, el cierre lo dice
(«ya se le pidió el renglón una vez») y queda la exención de una persona: el agente corre `marker.js waive-critical
--rule SIN-REPORTE --file <revisor> --reason '<por qué>'` y ella la aprueba en la ventana o en el cuadro. Si nunca se le pidió (por ejemplo, el gancho no corrió), el cierre dice primero
cómo pedírselo al mismo agente. Una exención por delegación no alcanza para dar algo por arreglado: eso lo cierra una
vuelta nueva del revisor o el dueño. Una ejecución sin nada anotado (por ejemplo, de antes de este control) lo dice en
una línea y sigue.

El revisor que reportó un crítico vuelve a la vuelta siguiente mientras ese crítico siga abierto: aunque el descuento
mecánico o el cálculo por diferencias lo saquen del set, y aunque el agente todavía no haya escrito los hallazgos. Sale
cuando un reporte suyo posterior ya no lo trae, o cuando el crítico tiene un destino que se sostiene: refutado con la
constancia del verificador, diferido, o eximido por el dueño.

Lo que ya estaba antes del cambio lo marca el revisor, no quien arregla. Si un hallazgo no lo introdujo el diff, el
revisor suma su regla al renglón en `preexistentes (…)`: `Veredicto: hallazgos (SEC-C1, SEC-W2) · bloquea: no ·
preexistentes (SEC-C1, SEC-W2)`. Ese hallazgo va a seguimiento (`deferred`, con `deuda: preexistente`) y no abre otra
vuelta. Al escribir los hallazgos, el arnés acepta la etiqueta sólo en los hallazgos de ese revisor, hasta cuantos
marcó para esa regla, y sólo si el hallazgo cae fuera de lo que cambió la historia desde la base de la ejecución. Lo
demás queda abierto, y lo avisa; también si la base o el diff no se pueden leer. Un crítico preexistente sigue anotado
como crítico y lo decide una persona al cerrar.

## Las opciones

En un cambio con modo de trabajo, O4 en `person` manda sobre el modo; en `review`, decide el modo. O18 la dice el modo.
O15 vale sólo si ni el repo ni el modo fijan las vueltas.

| Opción | Qué hace | Clave | Valores | De fábrica | Cuándo cambiarla |
|---|---|---|---|---|---|
| O1 | Revisión del plan en historias delicadas | `plan_review.delicate` | `always` · `ask` | `always` | `ask` si preferís decidir cada vez, aun en lo delicado |
| O2 | Revisión del plan en historias de rutina | `plan_review.routine` | `always` · `ask` · `never` | `ask` | `always` para no preguntar nunca; `never` si tu equipo no la quiere |
| O3 | Revisión del plan de rutina con el dueño ausente | `plan_review.routine_owner_away` | `review` · `wait` · `skip` | `review` | `wait` si preferís que espere; `skip` para seguir sin revisión |
| O4 | Quién aprueba un plan de rutina revisado sin defectos: la revisión (con o sin coordinadora) o una persona | `plan_review.routine_approval` | `review` · `person` | `review` | `person` si querés firmar vos todos los planes (el nombre viejo, `plan_review.coordinator_approves: false`, vale lo mismo) |
| O5 | Un plan rechazado le llega al dueño enseguida | `plan_review.rejected_reaches_owner` | `true` · `false` | `false` | `true` si querés ver cada rechazo, no sólo al llegar al tope |
| O6 | Revisión del código en historias delicadas | `deep_review.delicate` | `always` · `ask` | `always` | `ask` si preferís decidir cada vez |
| O7 | Hasta cuántos archivos de código un cambio es chico | `deep_review.small_max_files` | entero de 1 a 50 | `6` | más alto si tus historias tocan muchos archivos chicos |
| O8 | Revisión del código, rutina y chica, con el dueño presente | `deep_review.small_routine_day` | `ask` · `run` · `skip` | `ask` | `run` para correrla siempre; `skip` para lo de antes |
| O9 | Revisión del código, rutina y chica, con el dueño ausente | `deep_review.small_routine_owner_away` | `run` · `skip` · `wait` | `run` | `wait` si preferís que espere al dueño |
| O10 | Revisión del código, rutina y grande | `deep_review.large_routine` | `run` · `ask` | `run` | `ask` si preferís decidir cada vez |
| O11 | El revisor | `review_runner.order[0]` | `claude` · `codex` · `cursor` · `claude-ollama` · `custom` | `claude` | si tu equipo trabaja con otra herramienta |
| O12 | El orden de respaldo de los revisores | `review_runner.order` | lista sin repetidos de esos valores | `["claude"]` | para tener un respaldo cuando uno llega a su tope de uso |
| O13 | Minutos sin respuesta para contar al dueño como ausente | `plan_review.owner_away_minutes` | entero de 5 a 240 | `20` | más si el dueño suele contestar tarde |
| O14 | El comando del revisor propio (sólo con `custom`) | `review_runner.custom_command` | texto | — | con un revisor que no es de los de fábrica |
| O15 | El tope de vueltas, el mismo para el plan y el código | `review.max_rounds` | entero de 1 a 6 | `3` | menos para cortar antes; más si tus historias son largas |
| O16 | Cuántos verificadores | `review_runner.verifiers` | `per_lens` · `per_finding` | `per_lens` | `per_finding` para medir uno por hallazgo |
| O17 | Desde qué gravedad un hallazgo confirmado frena | `review.blocking_severity` | `bug` · `robustness` · `all` | `bug` | `robustness` o `all` para frenar también por lo demás |
| O18 | Qué lentes corre la revisión del plan | `plan_review.lenses` | lista de `suposicion-falsa` · `ac-sin-cubrir` · `prueba-que-falta` · `riesgo-sin-defensa` · `demasiado-complicado` | `["suposicion-falsa","demasiado-complicado"]` | sumar lentes para una revisión más amplia, a cambio de más agentes |

## Si la coordinadora no atiende

Una sesión no queda quieta esperando a una coordinadora que no atiende. Lo decide el arnés, nunca la sesión:

- **La revisión del plan.** Si la coordinadora designada no está viva (Claude Code borró su archivo de sesión, o su
  proceso ya no está), la revisión la lanza la propia sesión. Si está viva, el arnés anota el pedido al cerrar el plan;
  si ella no lanza la revisión en `plan_review.coordinator_wait_minutes` minutos (de fábrica 10, de 1 a 120), la lanza
  la sesión. Sin saber si vive, la sesión la espera esos minutos.
- **La pregunta a la persona.** El freno del cuadro le manda la pregunta a la coordinadora y lo anota. Si en esos mismos
  minutos ella no contesta, la sesión vuelve a preguntar y la pregunta le llega a la persona.
- **La coordinadora se entera sola:** su aviso de cada turno nombra cada plan que espera su revisión y cada pregunta que
  le mandó el freno, con los minutos que le quedan.

Esta clave todavía no está en la pantalla del sitio: se cambia con un pedido al perfil del equipo.
