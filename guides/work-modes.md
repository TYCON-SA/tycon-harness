# Los modos de trabajo

En inglés: [work-modes.en.md](work-modes.en.md).

> **Desde cuándo.** En los repos del arnés ya están prendidos. En los productos, desde el 5 de enero de 2027
> a las 00:00 de la hora universal; hasta esa hora se trabaja como siempre. En la nube de Claude, tu equipo los puede
> prender antes. Si el arnés no te preguntó el modo, donde trabajás todavía no están prendidos.

## Qué elegís y qué te cambia

Un modo de trabajo es la receta de pasos de un trabajo: si lleva historia (el archivo que dice qué hay que hacer y cómo
se prueba), plan, revisores, revisión a fondo y prueba en vivo antes del pedido. Lo elegís vos al encargar el trabajo,
con un click. Más pasos dan más controles y más espera; menos pasos, un trabajo más rápido con menos ojos encima.

Vienen cuatro de fábrica:

| Modo | Historia | Pasos | Qué no trae | Prioridad |
|---|---|---|---|---|
| Funcionalidad nueva | completa | 11 | — | no |
| Mejora | corta | 9 | Revisar el plan, Revisión a fondo, Probar en vivo | no |
| Cambio chico | sin historia | 4 | Validar la historia, Revisar el plan, Revisores, Revisión a fondo, Probar en vivo | no |
| Urgencia | sin historia | 4 | Validar la historia, Revisar el plan, Revisores, Revisión a fondo, Probar en vivo | sí |

Los pasos son los que cuenta el cuadro al elegir. «Funcionalidad nueva» es el predeterminado: el que corre cuando no hay
nadie para elegir. El cuadro no lo marca, porque ahí hay una persona eligiendo: pone primero el modo sugerido.

Un ejemplo de cada uno:

- **Funcionalidad nueva:** algo que no existía. Una pantalla nueva para cargar facturas, con su lógica y sus pruebas.
- **Mejora:** cambiar algo que ya anda. Sumar un filtro por fecha a una lista que ya existe.
- **Cambio chico:** un arreglo acotado. Corregir un texto mal escrito o un valor por defecto equivocado.
- **Urgencia:** un cambio chico que no puede esperar. Un error que frena a los usuarios hoy. Con una coordinadora en la
  máquina (la sesión que reparte el trabajo entre las demás), su trabajo pasa primero en la fila.

**En todos los modos:** «Arranque», «Implementar», «Correr las pruebas» y «Preparar el pull request».

Además de los pasos, un modo prende o apaga controles chicos adentro de cada paso. Dos son de «Preparar el pull
request»:

- «Resumen con lo difícil de deshacer»: al cerrar un trabajo con historia, el asistente suma dos renglones: lo más
  difícil de deshacer y lo que decidió sin preguntarte. Viene prendida en «Funcionalidad nueva», «Mejora» y «Cambio
  chico». En un trabajo sin historia todavía no suma nada.
- «Arreglar la verificación sola»: viene prendida en «Funcionalidad nueva», «Mejora», «Cambio chico» y «Urgencia», pero
  todavía no funciona. Un rojo en la verificación del pedido (la CI) se arregla como hoy, con cualquier modo.

Y cuatro prenden o apagan las herramientas de tu organización. No controlan nada: si una falla, el trabajo sigue y se
cierra igual. En un trabajo con historia corren las cuatro, con cualquier modo que las prenda. En un arreglo sin historia,
sólo las horas y el aviso de cierre; si las horas no se abrieron, el pull request lo dice:

- «Abrir el registro de horas», en «Arranque». Prendida en los cuatro modos. En «Cambio chico» y «Urgencia» es la única
  de las cuatro que viene prendida.
- «Pasar la tarjeta a activa», en «Arranque». Prendida en «Funcionalidad nueva» y «Mejora».
- «Avisar el cierre»: el mensaje de que el trabajo terminó, por el canal de cada máquina. Prendida en «Funcionalidad
  nueva» y «Mejora».
- «Comentario con el estado en el pull request»: el que se actualiza con cada paso. Prendida en «Funcionalidad nueva» y
  «Mejora».

Un modo propio de tu organización, que no reemplaza a uno de fábrica, puede no nombrar alguna de las cuatro. Si es con
historia, entra prendida; si es sin historia, entran prendidas sólo las horas. La que el modo apaga queda apagada.

Ningún modo apaga esto:

- Si el cambio toca algo delicado (base de datos, permisos, secretos, pagos, producción, dependencias, procesos en
  paralelo o los controles del arnés) o no se puede medir, vuelven los revisores y la revisión a fondo aunque el modo
  no los traiga. Con historia, además, el plan lo aprueba una persona y el aviso dice qué regla los pidió.
- Los frenos de siempre, como el de producción o el de los comandos peligrosos, no dependen del modo.

## Cómo se elige

Pedís el trabajo como siempre, y cómo lo pedís depende de si tiene una historia:

- **Con historia**, lo usual en dos modos («Funcionalidad nueva» y «Mejora»): el trabajo arranca desde una historia. Si
  todavía no la tenés, pedile al asistente que la escriba («creá una historia para …»), y después: «implementemos la
  story specs/story-3-2.md».
- **Sin historia**, lo usual en los otros dos («Cambio chico» y «Urgencia»): lo pedís directo, por ejemplo «arreglá el
  texto del botón Guardar».

Al arrancar, el arnés muestra un cuadro: «¿Con qué modo de trabajo va…?», con cada modo y lo que cuesta. Hacés click en
uno. El asistente no puede elegir por vos, y la elección queda guardada con el cambio. El cuadro ofrece los mismos modos
con historia o sin ella. Sin historia, lo que la necesita no corre: lo dicen cada opción y el texto del pedido. Si el
trabajo empezó sin historia y después tiene una, sigue con el modo que elegiste. Una historia también puede ir en
«Cambio chico» o «Urgencia», sólo si lo elegís vos: si el cambio toca algo delicado, los revisores se suman igual.

**El modo sugerido.** La primera opción del cuadro es la que el arnés sugiere, con el porqué: «Sugerido: un solo archivo de
prueba, sin programa». Sale de los archivos que va a tocar el cambio y de la historia, con esta regla. Vale el primer
renglón que se cumple:

| Si el cambio… | Sugiere |
|---|---|
| toca accesos, claves, pagos, producción, el despliegue, datos o un control, o no se pudo medir | el modo con más pasos |
| es una historia nueva | el modo con más pasos |
| es una historia que corrige o extiende otra | el más corto que tenga revisores |
| son sólo pruebas o textos | el modo con menos pasos |
| crea una pantalla | el modo con más pasos |
| cambia una pantalla que ya existe | el más corto que tenga revisores |
| toca uno o dos archivos de programa | el modo con menos pasos |
| toca tres o más archivos de programa | el más corto que tenga revisores |

La regla mira los pasos de cada modo, así que sirve también para los que arme tu organización. Podés elegir cualquier otro,
con menos pasos o con más: vale con un click, y nada te lo vuelve a preguntar. Un modo con prioridad, como «Urgencia», no se
sugiere nunca: que algo no puede esperar lo sabés vos. Si el motivo dice que algo está roto, la opción sugerida te lo
recuerda.

- **En Codex** no hay cuadro. La sesión te muestra su sello (un código que ata tu elección a esa sesión), y en tu
  terminal corrés
  `harness.js sign work-mode --session <sesión> --seal "<sello>"`. Escribís el número del modo. El sugerido lo dice la
  sesión, al lado del comando: la lista de la terminal marca el predeterminado.
- **Con una coordinadora,** ella propone un modo para cada tarea, con su porqué:
  `coordination.js propose-modes --task "<encargo>" --repo <carpeta> --mode <id> --why "<porqué>"`. Vos ves el cuadro con
  el propuesto primero y elegís; ella abre la sesión con `coordination.js open … --mode-choice <tarea>`. Si avisaste que
  no estás, `open … --proposal <id> --why "<porqué>"` deja su propuesta anotada, y corre el predeterminado. En un repo
  donde los modos todavía no están prendidos no propone nada, y la sesión se abre sin modo.
- **Sin nadie para elegir,** como un trabajo de la noche, corre el predeterminado. Un arreglo sin historia que la
  coordinadora abre por tu delegación va en «Cambio chico», y el pedido lo dice.
- **Con un solo modo para elegir,** porque es el único activo o el único que se ofrece ahí, no sale el cuadro: queda registrado ése, y el pedido dice que era el único. Nadie comprueba
  que lo fuera, y por eso no baja ningún control del portón. Una rama que ya tenía otro modo lo conserva.
- **Un pedido sin modo elegido** no se frena por eso. El portón lo dice y le pide los mismos controles que siempre.

**Cambiar de modo.** Pedile al asistente que lo cambie: corre
`node <arnés>/scripts/lib/work-mode-choice.js choose --repo <repo>` y vuelve el cuadro. Pasar a un modo que trae todo
lo del actual, y más, vale siempre. Pasar a cualquier otro vale sólo antes de que haya código. Un arreglo sin historia que
esté abierto cambia con él, también el de otra sesión en la misma carpeta, y la próxima vez que se guarda se pide lo nuevo.
Si el arreglo ya se cerró, el pedido dice qué pasos quedaron sin medir. Lo que elegís para un arreglo no le baja el modo a
la historia de la misma rama.

**Un pedido de afuera.** A un pedido que viene de una copia ajena del repo no se le pide modo, y se le piden los mismos
controles que siempre. Si trae un modo, no le baja ninguno.

**El pedido lo dice.** Su texto arranca con un renglón como «Modo de trabajo: Mejora · eligió <dev> (click) · <fecha>».
En un repo público, ni el archivo ni el pedido llevan tu nombre: dicen «eligió la persona».

## Dónde se configura

Los modos viven en el perfil del equipo, en la sección `work_modes` de `team-repos.json`. Sin esa sección valen los
cuatro de fábrica. La organización puede:

- cambiar uno de fábrica, escribiéndolo con su mismo id: `new-feature`, `improvement`, `small-change` o `urgent`;
- sumar los suyos, con otro id;
- elegir cuál es el predeterminado;
- decir dónde se ofrece cada uno: en una computadora, en la nube de Claude o en los dos;
- archivar uno: deja de ofrecerse y conserva lo que ya pasó con él.

Con los modos prendidos, quien mantiene hace casi todo desde el sitio de la organización, sin escribir el archivo: en «Cómo
trabaja», la página «Modos de trabajo» ([organization-site.md](organization-site.md)). Si un modo lleva historia, sus
acciones extra y dónde se ofrece todavía se escriben a mano.

**Dónde se ofrece cada modo.** Con `"offered_in": ["local"]` un modo aparece para elegir sólo en una computadora; con
`["cloud"]`, sólo en la nube. Sin esa marca, o con los dos, aparece en los dos lados. Decide sólo si el modo aparece: lo
que hace es lo mismo en todos lados.

- El predeterminado se ofrece siempre en los dos lados, aunque tenga la marca. Para sacarlo de uno, elegí antes otro.
- Pedir un modo que ahí no se ofrece, escribiendo su nombre o por la coordinadora, se niega y dice cuáles valen.
- Un trabajo ya empezado sigue con su modo y su prioridad, aunque después lo desmarquen. Si lo habías elegido y la sesión no
  llegó a empezar, te vuelve a preguntar y dice por qué. Si ahí queda un solo modo, corre ése y dice qué descartó.
- Una tarea con prioridad que esperaba con un modo que ya no se ofrece ahí no se abre. El mensaje trae el comando para
  sacarla de la fila, porque mientras espera no se abre ninguna otra.
- Si en una computadora no se ofrece ningún modo sin historia y sin prioridad, como «Cambio chico», la coordinadora no puede
  abrir un arreglo por tu delegación, y lo dice. Si ahí queda sólo el predeterminado, lo abre con ése.
- Con la lista vacía el modo no vale: para que no se ofrezca en ningún lado, archivalo. Una marca mal escrita tampoco vale; en
  uno de fábrica que cambiaste, vuelve el de fábrica. `check`, más abajo, dice las dos cosas.
- Una máquina con un arnés anterior no conoce la marca: la ignora y ofrece el modo igual.

**Sólo en la nube de Claude.** Con `"modes_in_cloud": true` en `team-repos.json`, los productos usan los modos en las
sesiones que corren en la nube de Claude, sin esperar su fecha. En las máquinas del equipo no cambia nada. Con otro valor
que no sea `true` o `false` siguen apagados, y la sesión lo dice al arrancar. Escribila cuando todas las máquinas tengan
la versión 2026.12.30.4 del arnés o una más nueva: una anterior no la conoce y descarta el archivo entero. Si el producto
tiene el portón del arnés en su CI, ese portón sigue con la fecha ([ci-gate.md](ci-gate.md), «Las tres fases»).

En la nube, el programa que manda un pedido deja activo un solo modo, el que eligió la persona, y el arnés arranca sin volver a
preguntar. Quién aprueba ahí el plan está en [automatic-reviews.md](automatic-reviews.md), «Dejar lo delicado a la revisión».

En cada modo, cada paso dice si va, qué controles corre adentro, cuántas vueltas de revisión tiene y con qué nivel de
modelo. Si un repo fija sus vueltas en `review.max_rounds`, mandan las del repo. Un arreglo sin
historia también pide los revisores, la revisión a fondo y la prueba en vivo que traiga su modo; y si trae «Aprobar el
plan», antes de tocar código te muestra un plan para que lo apruebes. Para revisar lo escrito antes de proponerlo:
`node <arnés>/scripts/lib/work-modes.js check --tree <clon del perfil>`.

## Lo que cambió con los modos

Si ya usabas el arnés, esto es lo que cambia donde los modos están prendidos:

| Antes | Con modos |
|---|---|
| Pipeline completo: toda historia hacía todos los pasos | Es «Funcionalidad nueva». Una historia puede llevar menos pasos si elegís otro modo |
| Camino corto o camino rápido | Se sigue abriendo igual, con su lista de archivos y su tope. Qué pasos lleva lo dice el modo; lo usual, «Cambio chico» o «Urgencia» |
| Historia delicada o de riesgo alto | Se mide igual. Suma los revisores y la revisión a fondo en cualquier modo, y el pedido dice qué regla los pidió |
| Quién aprueba un plan de rutina (`plan_review.routine_approval`) | Con `person`, siempre una persona. Con `review`, lo dice el modo |
| Dejar un plan delicado a la revisión (`plan_review.delicate_approval`) | Con un modo vale sólo en la nube de Claude, y ahí alcanza también al plan de «Mejora». En una Mac o en Windows lo aprueba una persona |
| Las lentes de la revisión del plan (`plan_review.lenses`) | Son controles del paso «Revisar el plan» de cada modo |
| Cuándo corre la revisión a fondo (`deep_review`) | Primero el modo dice si la trae. Si la trae, o la suma algo delicado, esas opciones siguen igual |
| El tope de vueltas (`review.max_rounds`) | El del repo sigue mandando. Sin él, vale el del modo y no el de la organización |
| Horas, tarjeta, aviso de cierre y comentario en el pedido: iguales para todos | Cada modo las prende o las apaga |
| La maqueta de una historia con pantalla | Se aprueba con el plan. Un modo sin «Aprobar el plan» no la pide |

Para seguir: las acciones propias que un modo corre antes o después de un paso, en
[extra-actions.md](extra-actions.md); el nivel y el esfuerzo de cada paso, en
[harness-cost-tiering.md](harness-cost-tiering.md); lo que mira la CI del modo de un pedido, en
[ci-gate.md](ci-gate.md).
