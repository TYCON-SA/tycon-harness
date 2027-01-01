# Aprobar el plan

**Objetivo**: pedir aprobación explícita del usuario antes de ejecutar el plan.

> 🔴 **La firma se pide de una sola forma.** Cuando el plan lo aprueba una persona, corré
> `marker.js complete-step approve-plan --approved "<cita>"` **solo**, en su propia llamada: sin `&&`, `;`, tuberías
> ni otro comando en la misma línea (con algo al lado lo frena ESC-C6 y no queda nada firmado). La única pregunta al
> dueño es el cuadro que da el freno al correr ese comando. No le preguntes antes con un cuadro tuyo ni por texto si
> aprueba: ese click no firma, y el dueño termina aprobando dos veces. Lo que sí va antes es mostrar el plan (abajo,
> «El plan se muestra siempre»). Donde el freno no da cuadro (Codex, o sin conversación legible), se pide en texto y se
> cita su «aprobado».
>
> **Sólo en Windows**, antes de ese comando: `node ~/.claude/tycon-harness/scripts/lib/owner-decisions.js show plan-approval -- complete-step approve-plan --approved "<cita>"`.
> Si imprime un cuadro, es el del freno: mostralo tal cual con AskUserQuestion y, con el click, corré una sola vez el
> comando que dice. Si dice que no hace falta, corré el comando de siempre. En Mac y Linux no se usa.


> ⏱️ **Espera humana**: este paso es uno de los dos que miden cuánto se esperó a una
> persona. Antes de presentar el plan: cerrá el paso anterior y consultá `pipeline.js next` (anota el
> arranque de «Aprobar el plan»). Si se presenta primero y se cierra el anterior después, la espera queda
> contada como trabajo del paso anterior.

## Quién aprueba el plan

**Un plan de rutina se aprueba con el aprobado de su revisión, con o sin coordinadora; uno delicado, siempre el dev.**
Sin revisión aprobada no se aprueba solo: ni el de riesgo bajo ni por la sesión que lo escribió, y la opción vieja de
aprobarlo solo sale 2 sin escribir nada. Lo aprueba:

- **una persona**, en la ventana de permiso; donde la ventana no llega (una pestaña sin permisos, una sesión de fondo),
  con un click en el cuadro de opciones o un «aprobado» escrito, según `guides/owner-signatures.md`, «Aprobar sin
  terminal»; en Codex, que no tiene cuadro, en su terminal (`--terminal`). No le ofrezcas la terminal en Claude
  Code: una vez ofrecida, se sigue usando aunque el click ande; o
- **la revisión automática, en un plan de rutina** (`plan_review.routine_approval: review`, de fábrica): con
  coordinadora, ella firma por delegación con la revisión que lanzó; sin coordinadora, `complete-step approve-plan` sin
  `--approved` cierra con el «aprobado» de la revisión que lanzó la propia sesión. Con `plan_review.routine_approval:
  person` (o la variable `TYCON_PLAN_ROUTINE_APPROVAL=person` en la máquina), lo aprueba siempre una persona. Una story
  con pantalla tampoco se aprueba sin click: la maqueta la ve una persona. La revisión es el pase adversarial en **modo
  plan**, sobre la story, el plan y el repo, nunca sobre el hilo de la sesión que planeó. De fábrica corre una sola
  lente, «suposición falsa» (lo que el plan cree del código y no es cierto). Antes de cerrarlo, el plan ya pasó por la
  pasada de suposiciones de quien lo escribió (`step-03-plan.md`). La organización puede sumar las otras
  (`plan_review.lenses`). Corre con el revisor que elige la organización (`review_runner`; de fábrica, Claude) y sólo
  un hallazgo confirmado de gravedad «defecto» la rechaza (`review.blocking_severity`); lo demás confirmado son notas
  para implementar. La guía entera: `guides/automatic-reviews.md`.

**El flujo, paso por paso.**

1. **La sesión termina el plan** y lo da por cerrado: `pipeline.js next` llega a «Aprobar el plan» y trae
   `plan_review_action`, lo que dice la matriz de la organización (`plan_review`) para este plan: `run` (revisar),
   `ask` (preguntarle al dueño), `wait` (esperar al dueño) o `skip` (seguir sin revisión), con el motivo y, si toca, el
   comando. `complete-step approve-plan` lo vuelve a decir. La revisión corre sobre el plan cerrado, nunca por cada
   edición.
2. **Se pregunta o no.** En una delicada se revisa siempre (`plan_review.delicate: always`). En una de rutina, de
   fábrica se le pregunta al dueño: justo antes de mostrarle el cuadro, `marker.js review-ask --kind plan`; con la
   respuesta, `marker.js review-answer --kind plan --choice review|skip|wait` (la coordinadora, con `--for-session
   <sesión>`); la respuesta queda en el registro común de las firmas, con su copia en `gates.log`. Con el dueño ausente (la marca de ausente, o la pregunta sin respuesta pasados los minutos de
   `plan_review.owner_away_minutes`), según `plan_review.routine_owner_away`: revisar sin preguntar, esperar o seguir sin
   revisión. Con «seguir sin revisión», el plan lo firma el dueño.
3. **Quién lanza la revisión.** Se lanza con «Armar el plan» cerrado y sin una pregunta abierta a la persona sobre esta
   revisión (salvo que cuente como ausente): si no, `plan-review` se niega sin lanzar nada y dice por qué.
   - **Con coordinadora**, la lanza la coordinadora: `marker.js plan-review --for-session <sesión>` prepara la revisión y devuelve los args
     del pase (`modo: 'plan'`, con su `pedido`, un número al azar de esta revisión) y en `comando` la línea que lo corre
     con el revisor de la organización. Si la sesión tiene la herramienta Workflow, puede usarla con los mismos args.
     Después: `marker.js plan-review --for-session <sesión> --result <resultado.json> --model opus`. Un resultado sin
     ese número, o con el de otra revisión, queda sin veredicto; uno que no se puede leer, también, y el comando sale 3.
     Sin herramienta para correrlo: `--no-tool "<motivo>"`.
   - **Sin coordinadora**, la propia sesión: `marker.js plan-review` (sin `--for-session`) prepara la revisión de su
     plan, con el mismo comando y la misma forma de anotar el resultado. El resultado vale sólo desde la ruta que nombró
     la preparación (el `--out` del comando): uno de otra ruta queda sin veredicto, «el resultado no vino del corredor».
     En una story de rutina con `plan_review.routine_approval: review` (de fábrica) su «aprobado» aprueba el plan; en
     una delicada o con `person` es **informativa**: informa, el plan lo aprueba el dueño y su cuadro dice el resultado.
     Lo que garantiza (y lo que no): `guides/automatic-reviews.md`, «Qué garantiza la revisión que lanza la propia
     sesión».
4. **Los cuatro resultados.**
   - **4a. Aprobado** (o aprobado con notas), en una story de rutina con `plan_review.routine_approval: review`. Con
     coordinadora y `plan-approval` delegado, ella firma `complete-step approve-plan --for-session <sesión> --approved
     revisión` (vía `review` en el registro de firmas) y al dueño no le llega nada. El texto de la aprobación lo arma el
     arnés con quién lanzó la revisión y su veredicto: por la revisión, cualquier otro texto en `--approved` se rechaza,
     porque podría atribuir una firma que nadie dio. Sin coordinadora, la sesión
     cierra con `complete-step approve-plan` sin `--approved`: el guion vuelve a comprobar la revisión (la misma corrida,
     la misma huella del plan, de la story y de la parte) y aprueba sin click, a nombre de «revisión automática»; si el
     plan cambió después de la revisión, frena y hay que volver a lanzar `marker.js plan-review`. Si el cambio sólo
     responde a lo que la revisión pidió (sumar la nota que ella misma pidió), ese comando lo juzga con un modelo y, si el
     modelo dice que sí, no corre el pase: devuelve `sinPase: true` y la firma sigue, con lo que cambió en su cuadro. Si
     cambia lo que el plan hace, o no hay modelo, prepara el pase entero como siempre y dice por qué. Con `person`, sin delegación o en una
     delicada, le llega al dueño con «revisado, sin hallazgos» (o con sus notas).
   - **4b. Rechazado.** `pipeline.js next` le muestra los hallazgos a la sesión (`plan_review`). La sesión corrige el
     plan y lo vuelve a cerrar, y la revisión vuelve a correr. Si el hallazgo pide corregir la historia y el arreglo es
     técnico (las pruebas, las tareas, las notas de desarrollo o la lista de archivos del encabezado), no se vuelve a
     «Validar la historia»: la vuelta siguiente ve el cambio y, si aprueba, deja las constancias de validación y de
     revisión adversarial al día (`lib/story-revalidation.js`). Un criterio o lo que la historia hace sí vuelven a
     validarse completos. No llega al dueño mientras siga rechazado, salvo con
     `plan_review.rejected_reaches_owner` en sí o al llegar al tope de rechazos seguidos (`review.max_rounds`, de
     fábrica 3): entonces llega con los hallazgos y «rechazado N veces seguidas», y el dueño decide partir la historia o
     firmar una vuelta extra. Un plan delicado con su revisión en rechazo no se aprueba por la delegación, por la
     terminal ni con un «aprobado» escrito: se corrige el plan y la revisión vuelve a correr. Sólo el dueño puede
     aprobarlo igual, con su click en el cuadro; el texto lo arma el arnés («rechazo vencido por decisión de la persona, con su click», con
     el veredicto que se pisa).
   - **4c. Sin veredicto.** Llega al dueño con «no se pudo revisar: <motivo>». Si el motivo es que el plan o la historia
     cambiaron mientras corría, se reintenta una sola vez sobre el plan cerrado; la segunda vez llega al dueño. No se
     relanza por cada cambio: se juntan todos, y se relanza cuando el plan y la historia quedaron como van a quedar.
     De la historia cuenta lo que define la construcción: el registro de después («Dev Agent Record», su «Change Log»,
     los «Follow-ups», «Ajustes después de la firma») y el `status` no la cambian; cualquier otra palabra, sí, y ante una forma que no se lee con
     certeza (un título con sangría o subrayado, un comentario, un bloque de código sin cerrar) cuenta la historia entera.
   - **Los ajustes de redacción mientras se revisa.** Un ejemplo, una palabra o los hallazgos de la vuelta anterior no
     se escriben en el cuerpo mientras corre o antes de firmar: van como `- [ ] …` en «## Ajustes después de la firma»,
     que no tira la revisión. Después de firmar el plan se pasan al cuerpo y se marcan `- [x]`. Los revisores del código y
     el pase adversarial leen esa sección como parte de lo pedido, y una historia en `done` con un ajuste sin pasar no se
     commitea (el control del encabezado, `lint-story-frontmatter.js`).
   - **La cuarta vuelta.** Tres vueltas de la revisión del plan de la misma historia (por cualquier motivo: cortadas,
     sin veredicto, rechazadas o aprobadas) se lanzan sin preguntar; la cuarta no. `plan-review` se niega hasta que la
     persona responde «review» a su pregunta (`review-ask --kind plan` y `review-answer`), o firma la vuelta extra de esa
     historia. Su ausencia no la destraba.
   - **4d. Sin revisión.** Con `skip`, con `never` o eligiendo seguir sin revisión: el plan lo firma el dueño, y su
     cuadro lo dice («sin revisión (se eligió seguir)» o «sin revisión (el perfil no revisa)»).

**Un plan delicado espera al dev.** `pipeline.js risk-class --story <story_path>` dice si la story es **delicada**
(`delicate`): rutas sensibles en la story o en el plan, la superficie compartida, producción, el portón de CI, el
instalador, una migración, la constancia de controles, o `sensible:` en el frontmatter; en duda, delicada. Su plan es
nivel 2: lo aprueba el dev con su click o su «aprobado», también de noche, y su maqueta lo mismo. La revisión corre
sobre él, pero sólo ataca y avisa. No hay salida sin el dev: ni la coordinadora, ni la firma de trámite, ni la revisión
de la propia sesión, aunque el perfil nombre `plan-approval:delicada`. La única excepción la escribe la organización:
con `plan_review.delicate_approval: review`, sin modo de trabajo o en la nube de Claude, lo aprueba su revisión si dio «aprobado».
`marker.js plan-review` te dice cuál de los dos es tu caso: seguí lo que dice
(`guides/automatic-reviews.md`, «Dejar lo delicado a la revisión»).

**El cuadro de la firma dice el resultado.** La pregunta de `plan-approval` trae una línea «Revisión automática: …» con
el resultado de la revisión de ese mismo plan, y si el plan cambió después, que la revisión es de otra versión.

Al firmar, el guion vuelve a calcular la huella del plan y de la story, y si es delicada: una revisión de otro plan, de
otra corrida o de otra sesión no cuenta.

- 📋 **El plan se muestra siempre.** Es lo único que la persona ve de qué se va a hacer: (1) el plan escrito en
  `step-02-bmad-plan.md` de la carpeta de la corrida; (2) **un mensaje de texto tuyo** con ese plan tal cual, sin
  resumirlo — la persona no ve el archivo, ni la salida de los comandos, ni tu razonamiento: sólo tus mensajes.
- 🗣️ **La pregunta a la persona trae el plan entero**, en tu mensaje: nunca un «¿lo apruebo?» a secas. Cuando el comando frena, su salida normal trae
  el bloque «Mostrale esto a la persona» con el plan: copialo tal cual **como último mensaje de tu turno, sin ningún
  comando después**, y pedí la aprobación en el turno siguiente. De un texto largo escrito antes de un comando, a la
  persona le llega sólo un resumen de unas 200 letras. Si creés que ya lo mostraste y el comando dice
  que no, no alcanza: escribilo de nuevo. Con riesgo bajo, `--approved` también comprueba que el plan se vio: si la
  conversación se lee y el plan no está en lo que la persona vio, no cierra. Por qué: medido en un laboratorio, el
  agente dijo que el plan ya estaba en sus mensajes sin haberlo mostrado, preguntó a secas y la persona aprobó sin
  verlo. **Salvo con el cuadro de la firma**: si el plan trae «## Qué hace» y «## Archivos», el cuadro muestra qué hace,
  cuántos archivos toca y de qué zonas, y dónde está el plan completo, y el click en ese cuadro cuenta como plan visto. El plan
  entero se le muestra si lo pide. Vale sólo el click: un «aprobado» escrito, la ventana o la terminal no muestran el
  cuadro. Sin esas dos secciones, sigue haciendo falta el plan entero.
- ❓ **La pregunta de la firma sale del plan, no de la cita.** El cuadro que da el freno dice, en este orden: lo que se
  aprueba, la historia (con su título si entra) y la sesión, el «Qué hace» del plan (2 líneas de hasta 140 letras), sus
  «Archivos» en cantidad y zonas («11 archivos: 6 de código (lib y tools), 4 pruebas, 1 historia»; las rutas no se
  muestran), dónde está el plan completo dicho en palabras, qué pasa si sale mal y, al final, la cita que pusiste en
  `--approved`. La cita no reemplaza nada de lo anterior. El cuadro entra en el tope de un teléfono (600 letras con su
  sello): lo que no entra, con la ruta del plan, va al detalle que owner-next imprime debajo de la pregunta, y se
  muestra si la persona lo pide. Si el plan no tiene `## Qué hace` y `## Archivos` (`step-03-plan.md`), la pregunta dice qué falta en lugar
  del resumen: agregalas antes de pedir la firma. Si cambiás el plan después de mostrar el cuadro, el click ya no vale:
  pedí el cuadro de nuevo.
- 🖥️ **Si no lo mostraste, lo muestra el arnés.** En Claude Code, antes de que corra `complete-step approve-plan`, el arnés le
  pone en pantalla a la persona el título del plan, cuántos pasos tiene y la ruta de su archivo («El plan de la historia
  … (te lo muestra el arnés)») y lo anota; el paso lo cuenta como mostrado. No reemplaza tu mensaje: si la persona pregunta por el plan, es ése. Por
  qué: en el mismo laboratorio el agente recibió el plan tres veces y no lo escribió nunca.
- 🧪 **La oferta de la prueba con navegador la muestra el arnés.** Si la historia cambia una pantalla y el repo no tiene
  cómo probar en un navegador, en Claude Code el arnés le muestra a la persona, junto con el plan, la oferta de
  prepararla: qué instala, qué escribe y cómo se vuelve atrás. Un repo ya preparado no la recibe, sea la historia que
  sea. Según lo que conteste la persona:
  - el sí → `node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/e2e-setup.js prepare --repo <repo> --story <spec> --approved-by "<el dev>"`
    (sin página estática, `--url <dirección donde corre la app>`, que se le pregunta);
  - el no → `node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/e2e-setup.js defer --repo <repo> --story <spec> --approved-by "<el dev>" --no "<su respuesta>"`:
    la historia queda con la prueba con navegador pendiente, y la próxima historia con pantalla vuelve a recibir la oferta.
  Los dos comandos corren sin firma: lo decide la historia. El no va después de la oferta, con la respuesta de la
  persona en `--no`, que queda en la historia. Por qué: medido en un repo nuevo, el agente instaló Playwright fuera del repo sin preguntar, y sin eso
  el cierre frenaba sin salida.
- **Con la persona** → checkpoint HITL exactamente como se describe abajo (con riesgo bajo o normal).
- El user puede forzar HITL siempre con `warnings_pause: true` en `.tycon/advisors.yaml` del repo.
- 🔴 `git push` y cambios de scope firmado NUNCA se aprueban solos — siguen human-gate sin excepción.
- 🖼️ **Pantalla**: si la story tiene pantalla (`risk-class` trae `mockup_required: true`), **se espera además la
  respuesta sobre la maqueta** (§La maqueta, abajo): una pantalla la ve una persona antes de construirla.

## Acción

Presentar al usuario:
1. El plan escrito en «Armar el plan»
2. La lista de archivos que va a modificar/crear
3. Tu recomendación. Aprobar un plan es una decisión importante (fija el diseño de la story), así que lleva su forma:
   «Recomiendo aprobarlo: {por qué}. {El contexto: qué hace el plan y qué deja afuera.} {Si hay caminos alternativos,
   cada uno con lo que gana y lo que cuesta.} Te llega el cuadro de la firma.»

La pregunta es el cuadro del freno: se corre `complete-step approve-plan --approved "<qué se aprueba>"` solo, en su
llamada, y el freno muestra el cuadro. «Sí» aprueba el plan (y la maqueta); «No» lo deja sin aprobar: se cambia lo que
pida la persona y se corre de nuevo. Sin otro cuadro tuyo antes: su click no firma. En texto, sólo donde no hay cuadro.

## La maqueta (stories con pantalla)

Hoy la pantalla se ve recién construida, y un error de diseño se descubre cuando ya está programado. En una story que
agrega o cambia una pantalla, el pipeline arma una **maqueta**: un HTML local, de un archivo, sin red y sin código, con
los textos reales de la pantalla. Se aprueba junto con el plan, y la revisión de la pantalla («Probar en vivo», parte 7, capas 9 y 10)
compara lo construido contra ella.

1. **¿Corre?** `node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/mockup.js status --story <spec> --json`. Con
   `screen: false` este apartado no corre. Usa la misma detección que la revisión de la pantalla, sin contar las pruebas
   de sus listas de archivos (una prueba no es una pantalla); si no puede leer la story, sale 2 (no es «sin pantalla»).
   **Tampoco corre si el modo de trabajo tiene apagada su casilla** (`workMode.checks.screen_mockup` en `marker.js get`):
   `risk-class` no trae `mockup_required`, y el plan de una historia con pantalla lo aprueba quien lo aprobaba: nunca la
   revisión de la propia sesión.
   **Tampoco corre si en la pantalla sólo cambian textos, colores o estilos.** Se dice en el plan, con un renglón que lee
   quien lo aprueba: `screen-change: text-and-style — <qué cambia>`. Con él, «Aprobar el plan» cierra sin maqueta, y
   «Preparar el pull request» lo comprueba contra `main`: si no es cierto, frena, dice el archivo y el renglón, y pide la
   maqueta. Agregar, sacar, mover, esconder o agrandar algo no es estilo. Otra palabra es sólo texto en un título, un
   párrafo o una celda sueltos; en un botón, un enlace, un componente propio, una lista o la etiqueta de un campo, no. Ante la
   duda, armá la maqueta. Para mirarlo mientras programás:
   `node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/mockup.js screen-change --repo <repo>` (0 no la pide, 1 sí).
2. **Armarla**: el modelo (JSON) sale de la story y del plan: cada pantalla con su nombre y su estado, y cada
   elemento con su texto literal. La forma: `mockup.js schema`. La lee alguien que no programa, y tiene que entender
   en diez segundos qué cambia: arriba va `summary`, una frase llana con lo que cambia; lo que la pantalla ya tiene va
   con `existing: true` (atenuado, y lo demás sale marcado como nuevo); cada elemento lleva su `zone` aproximada
   (arriba, izquierda, derecha…); y los casos de falla —cargando, vacío, error— van como `variants` de su pantalla,
   con la parte que cambia, no como pantallas enteras repetidas. El rótulo de un recuadro (`box`) describe lo que se
   ve con las palabras del usuario, sin los nombres internos del sistema, y una variante dice también qué pasa al
   tocar cada cosa nueva («Al tocar otra deuda: …»).
   Escribí el modelo con la herramienta de editar (Write; en Codex, apply_patch) en un `.json` de tu carpeta
   temporal, y pasáselo:
   ```bash
   node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/mockup.js render --data <modelo.json> --story <spec> --open
   ```
   Sin `--out` la escribe donde la busca la revisión (`<carpeta qa>/<clave>-mockup.html`). Rechaza el texto de relleno
   (lorem ipsum, TBD, TODO, «...»): los textos son los que va a leer el usuario.
   **Lo que se abre encima va como capa.** Una ventana, un diálogo o un panel superpuesto que la story describa, o que
   la guía del stack del producto pida como modal, va como otra pantalla con `presentation: "layer"`, el nombre de la
   pantalla de abajo en `over` y el texto del botón o enlace que la abre en `trigger`. Lo que dice la story manda sobre
   la convención («en la página, no modal» va en la página). La maqueta fija el contenido y los estados, no la forma de
   presentarlos: la forma sale de la story y de la guía del stack, y donde la maqueta marca una capa, se construye una
   capa. Sólo la contradice una story que diga literalmente «en la página» o «no modal»; entonces se
   corrige la maqueta y se aprueba de nuevo. Palabras como «panel» o «sección» no la contradicen: un panel puede abrirse
   encima. La prueba en vivo lo comprueba (capa 12).
3. **Mirarla antes de mostrarla**: `node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/mockup.js shots <ruta>`
   la abre sin mostrar una ventana, a 1440 y a 390 px, con el Playwright fijado del arnés
   (`scripts/lib/pinned-playwright.js`) o, si no está, con el Google Chrome de la máquina
   (`scripts/lib/machine-chrome.js`, en macOS y en Linux), que no baja nada. Guarda una captura de cada ancho al lado de la maqueta (`<clave>-mockup-1440.png`, `<clave>-mockup-390.png`) y
   un informe (`<clave>-mockup-review.json`). Busca textos que se pisan, una página más ancha que la ventana y palabras
   partidas. Con un hallazgo sale 1: se arregla el modelo y se vuelve a mirar. «Aprobar el plan» no cierra sin el
   informe de esa misma maqueta y sin hallazgos. Sin ninguno de los dos sale 2 y lo dice: el fijado se instala con
   `node scripts/lib/pinned-playwright.js install`. Lo nuevo se marca con fondo y borde de zona, y lo explica la
   leyenda de arriba; nada se dibuja encima del contenido.
4. **Presentarla con el plan, en el chat**: **las dos capturas, mandadas a la conversación de quien aprueba** (no sólo
   su ruta), la ruta del archivo y la lista de `mockup.js texts <ruta>` por pantalla. El navegador puede no abrirse
   (sesión remota, Linux sin escritorio, la jaula de Codex) o estar en otra máquina: las capturas y la lista en el chat
   son lo que se aprueba seguro.
5. **La pregunta**: es el cuadro del plan, sin otra aparte: `--mockup-approved` va en el mismo comando (punto 7). Sin
   cuadro (Codex), en texto. Aunque el riesgo sea LOW, la respuesta sobre la maqueta se espera igual.
6. **Quién la aprueba**: quien aprueba el plan. Es el dueño o, si el dueño dejó el modo autónomo, quien tenga su
   **delegación** (la coordinadora). La cita dice quién aprobó y por qué vía, por ejemplo «aprobada por la
   coordinadora, por delegación del dueño». El guion no valida quién es: la cita es la constancia.
7. **Cierre**: `complete-step approve-plan --approved "<qué se aprueba>" --mockup-approved "<cita de la maqueta>"`. Sin la maqueta, con una maqueta que no pasa
   `mockup.js check`, sin su revisión con navegador limpia (`mockup.js shots`), o sin `--mockup-approved`, «Aprobar el
   plan» no cierra. Queda la huella en el marcador y en
   `<clave>-mockup-approval.json` (sin la cita), que va en el commit con la maqueta.

**En un modo de trabajo sin «Aprobar el plan»** («Cambio chico», «Urgencia» o uno de la organización) la maqueta se pide
igual, antes de escribir código: los puntos 1 a 3 son los mismos, se presenta sola y se aprueba con
`marker.js approve-mockup --approved "<cita>"`, un solo cuadro. No hace falta un plan. `pipeline.js next` lo avisa al
empezar «Implementar», y «Preparar el pull request» frena sin ella, salvo que mida que sólo cambiaron textos, colores o estilos: sin plan no hay
renglón que escribir. Sin un plan escrito la aprueba siempre una persona.

Si la maqueta cambia después (un arreglo de legibilidad cambió un texto), se le muestra de nuevo a quien la aprueba y
`marker.js approve-mockup --approved "<cita>"`. Es el mismo comando si la story ganó una pantalla después de aprobar el
plan: «Preparar el pull request» lo frena hasta que esté.

## Si el plan o la maqueta cambian después de aprobados

La aprobación vale para el plan y la maqueta que se aprobaron, por una persona o por la revisión automática. Si cualquiera
de los dos cambia, el freno de código no deja programar y `pipeline.js next` vuelve a «Aprobar el plan» y dice qué cambió:

- **Cambió el plan**: el paso queda pendiente otra vez, al cerrar de nuevo «Armar el plan» o al consultar `next`. Se
  aprueba con el mismo `complete-step approve-plan`. Si el cambio sobra, se vuelve al texto aprobado antes de correr
  cualquiera de los dos.
- **Cambió sólo la maqueta**: alcanza con `marker.js approve-mockup --approved "<cita>"`. La aprobación del plan queda.
- **No se pudo leer uno de los dos** (otra rama, un archivo borrado): no se borra ninguna aprobación. Cuando el archivo
  vuelve igual, se sigue sin pedir nada. La excepción es cambiar de sesión con el plan ilegible: ahí se aprueba de nuevo.

Se compara el texto entero del plan: una nota de avance agregada al plan también pide otra aprobación. **Las notas de
avance van en la historia**, no en el plan. Cerrar «Armar el plan» otra vez sin cambios, o traer main, no pide nada.

Un plan aprobado con una versión del arnés que no guardaba con qué compararlo sigue valiendo, y `next` lo dice. «Aprobar el
plan» marcado como hecho sin ninguna aprobación anotada (una ejecución retomada a mano, con los pasos declarados) no vale:
frena igual y se aprueba.

## Superficie visual del plan (opt-in — `visual_plan`)

Es una superficie HTML offline (single-file, 0-deps, sin red) que renderiza el plan como
documento interactivo: objetivo, mapa de archivos, flujo, pasos con semáforo, snippets,
**preguntas abiertas** y el bloque de aprobación. El usuario marca/responde en el browser y
exporta su feedback por copy-paste. Reemplaza el patrón hosted de `BuilderIO/skills · visual-plan`
sin mandar nada a `plan.agent-native.com` — el plan del cliente NUNCA sale de la máquina.

**Cuándo se activa (las dos condiciones):**

1. **Opt-in**: el repo tiene `visual_plan: true` en `.tycon/advisors.yaml`, **o** el pipeline se
   invocó con el flag `--visual-plan`. Sin esto, presentar el plan en texto como siempre (default).
2. **Hay pausa HITL real**: el plan lo aprueba una persona (no la coordinadora con la revisión automática).

**Flujo cuando aplica:**

1. Construir un JSON con el contenido del plan («Armar el plan»). Schema: `node scripts/visual-plan.js schema`.
   Mapear: `objetivo`, `fileMap` (de la lista de archivos a crear/modificar), `tasks` (de las Tasks/Subtasks
   de la story), `flow` si el plan tiene un pipeline de datos claro, `code` para 1-2 snippets clave, y
   **`questions`** con las decisiones genuinas que el plan deja abiertas (contradicciones de la story,
   diferimientos a confirmar, ambigüedades de scope) — no inventar preguntas si no las hay.
2. Renderizar y abrir (`--open` lo abre el guion en el navegador, en Mac, Linux y Windows; si no puede,
   dice la ruta para abrirlo a mano). El JSON se escribe antes con la herramienta de editar (Write; en Codex,
   apply_patch) en un `.json` de tu carpeta temporal:
   ```bash
   node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/visual-plan.js render \
     --data <plan.json> --out .advisors/pipeline-runs/<clave>-<sello>/step-03-visual-plan.html \
     --story <spec.md> --open
   ```
   `--story` autocompleta los pills (priority/sprint/epic/approach/ADO) desde el frontmatter.
3. Pedir al usuario que revise, marque y toque **"Exportar feedback"**, y **pegue el texto de vuelta**.
4. Parsear el feedback pegado: el campo **Decisión** mapea a las decisiones de abajo
   (`APROBADO…` → aprobado; `CAMBIOS…` → volver a «Armar el plan» con las respuestas como feedback;
   `BLOQUEADO…` → tratar como cancelar/escalar). Las respuestas a las preguntas abiertas se
   incorporan al plan antes de ejecutar.

El plan en texto se sigue presentando como respaldo — el HTML es una superficie adicional, no
un reemplazo del registro textual de «Armar el plan» (que queda en `step-02-bmad-plan.md`).

## Decisiones del usuario

- **"Sí" / "dale" / "adelante"**: proceder a «Implementar».
- **"No" / "esperá" / "cambiá X"**: **volver a «Armar el plan»** con el feedback del usuario. El orquestador rehace el plan.
- **"cancelar" / "ya no"**: terminar el pipeline limpiamente. Registrar en el log de la corrida.

## Criterio de aprobación

**No asumir aprobación** por cualquier respuesta positiva ambigua. Si el usuario dice algo tipo "ok, pero..." o "sí, pero cambia...", tratar como cambio pedido, no como aprobación.

**Aprobación explícita** es requisito: palabras claras de "proceder" sin condiciones.

### Gate adicional para stories de backend — patrón de referencia verificado

🔴 Antes de presentar el plan al usuario, para una story de backend confirmar las dos condiciones:

- [ ] Toda decisión estructural del plan está respaldada por un patrón hermano **verificado** — `archivo:línea` (o `grep` con comando exacto) en un proyecto hermano o en el repo del framework, abierto/corrido y citado. **Ninguna decisión estructural se apoya en una asunción** ("asumo", "probablemente", "no pude confirmar").
- [ ] El plan es consistente con la sección "Patrón de referencia verificado" de la story (§9.2).

Si alguna no se cumple → **no presentar el plan como aprobable**: volver a «Armar el plan» con el feedback "verificar el patrón hermano con evidencia dura antes de aprobar". El plan de un backend story con una decisión estructural sin patrón verificado **no se aprueba**: es el escenario del que sale un fix inventado.

### Gate adicional para toda story — lo que el plan agrega

Antes de presentar el plan, con cualquier stack:

- [ ] El plan enumera cada excepción, filtro, campo de respuesta y servicio/hook nuevo con el AC que lo declara; lo que no cite AC se le muestra al usuario y se suma a la story sólo con su visto bueno. Vale también con risk=LOW: si el plan trae algo sin AC, no se auto-aprueba (Nivel 2) — se presenta y se espera la respuesta. Es el momento barato: en «Implementar» el ejecutor no puede tocar los AC y lo no declarado lo frena el revisor de alcance (SPEC-C3/C5/C7/C9).

## Cortar la sesión mientras se espera la firma (`pipeline.cut_session`)

Con la clave `pipeline.cut_session` en `on` (de fábrica, `off`), `next` trae `cut` en este paso. Con `cut.ok: true` y
mientras la firma se espera, cortá la sesión: corré `marker.js cut` (el comando exacto viene en `cut.comando`) y
decile al dev que escriba `/clear`. Así la espera no arrastra esta conversación a cada turno que viene.

- **Cuándo no se corta**: con la revisión del plan pedida o en vuelo, con un turno de tarea pesada de esta sesión, o sin
  las condiciones del pedido en disco. `cut.ok: false` dice el motivo; `marker.js cut` se niega igual y no toca nada.
- **La sesión nueva**: al arrancar recibe un aviso con la historia, el paso y el comando
  `marker.js adopt-session <sesión vieja>`. Lo corre antes de cualquier otra cosa, relee `SKILL.md` y este paso, y
  sigue con `pipeline.js next`. Las condiciones del pedido y las órdenes del dueño vienen en el mismo aviso.

## Edge cases

- Si el plan toca más de 10 archivos: antes de preguntar aprobación, alertar explícito al usuario que es un cambio grande y preguntar si quiere subdividir.
- Si el plan incluye acciones destructivas (borrar archivos, cambios de schema DB): destacar en el prompt de aprobación.

## Cierre del step — la aprobación queda CITADA en el marker (2026-08-19)

🔒 El portón de carril DENIEGA cualquier Edit/Write de código del repo mientras «Aprobar el plan» siga pendiente en el marker. Cerrarlo exige decir quién aprobó:

```bash
# Una persona: se corre al mostrar el plan, y el cuadro del freno es la pregunta:
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js complete-step approve-plan --approved "<qué se aprueba, en una línea>"
# La coordinadora, para otra sesión, sólo con el «aprobado» de su revisión automática (§Quién aprueba el plan). El texto
# de la aprobación lo arma el arnés; otro texto en --approved se rechaza:
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js complete-step approve-plan --for-session <sesión> --approved revisión
# Story con pantalla: además la aprobación de la maqueta (§La maqueta):
#   … --mockup-approved "<cita: quién aprobó la maqueta y por qué vía>"
```

Sin `--approved` (en Codex, `--terminal`) el comando bloquea, salvo un plan de rutina con el «aprobado» de la revisión de la propia sesión (4a); en una story con pantalla, también sin `--mockup-approved`. Queda en `marker.planApproval` y en `gates.log`. No se codea "mientras tanto": el orden es plan aprobado → tests (4.0 ATDD) → código.

### Quién aprobó: manual o automática

Cada aprobación queda además en `approvals.jsonl`, en la carpeta de la corrida, con qué se aprobó, cuándo, el commit,
el tipo y quién. Hay dos tipos:

- **manual**: la dio una persona con nombre. Se nombra con `--approved-by <correo o usuario>`.
- **automática**: la dio un agente (con cuál y su modelo) o una regla. Lo que aprueba un agente **por delegación** de
  una persona es automático: se anota con `--delegated-by <persona> --agent "<nombre> (<modelo>)"`, y la línea nombra
  de quién es la delegación. Por la revisión automática de la coordinadora, la línea queda automática a nombre de
  «revisión automática (<modelo>)», con la sesión de la coordinadora.

```bash
# la aprobó el dueño:
… complete-step approve-plan --approved "<cita>" --approved-by ana@example.com
# la aprobó la coordinadora por delegación del dueño:
… complete-step approve-plan --approved "<cita>" --delegated-by ana@example.com --agent "coordinadora (claude-opus-5-5)"
```

La aprobación de un agente nunca cuenta como la de una persona: un agente anotado con `--approved-by` queda
automático igual. Ante la duda, automática: **quien es persona se nombra con su correo** (un usuario suelto con nombre
de rol de agente, como «coordinadora» o «claude», queda automático; un correo `noreply` también).

El límite, dicho para que nadie le pida más: el registro distingue tipos, **no prueba identidad**. Un agente que escribe
el correo de una persona en `--approved-by` queda anotado como manual. Lo firmado de verdad por una persona es lo que
pasa por su click en el cuadro o, en Codex, por su terminal (como la firma de los AC imposibles de verificar, `runtime-waiver`). El plan y la maqueta que la
persona firma por su cuenta (con «firmo» en su terminal, `--terminal`, con su click en el cuadro o con su «aprobado»
escrito) quedan manuales, a nombre del usuario de la máquina; un nombre escrito en el comando no cuenta. Por las demás
vías (la ventana de permiso), sin `--approved-by` ni `--delegated-by`, la línea queda automática «sin nombrar». La maqueta la
aprueba quien aprobó el plan, en el mismo comando; `approve-mockup` acepta las mismas opciones. No se pide nada nuevo:
si la línea no se puede escribir, el marcador avisa y el paso sigue. El portón de CI la exige en el merge (ver
`guides/ci-gate.md`, «Registro de aprobaciones»). La misma forma vale para la exención de un CRITICAL al cerrar el
paso Hallazgos (`complete-step findings --approved-by …` o `--delegated-by …`); los AC firmados por terminal (`runtime-waiver`) son
manuales, a nombre del usuario de la terminal.

## Output de este step

- `approved: true|false`
- Feedback del usuario si pidió cambios
- Path al plan aprobado (para referencia en «Implementar»)
- `marker.planApproval` seteado (`complete-step approve-plan --approved`) y la línea `plan` en `approvals.jsonl`

Pasar a «Implementar» solo si `approved: true`.
