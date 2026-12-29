# Los modos de trabajo

En inglés: [work-modes.en.md](work-modes.en.md).

> **Hoy están apagados.** El arnés todavía no pregunta el modo, y se trabaja como siempre. Se prenden en una fecha que
> se avisa antes. Si el arnés no te preguntó el modo, donde trabajás todavía no están prendidos.

## Qué elegís y qué te cambia

Un modo de trabajo es la receta de pasos de un trabajo: si lleva historia (el archivo que dice qué hay que hacer y cómo
se prueba), plan, revisores, revisión a fondo y prueba en vivo antes del pedido. Lo elegís vos al encargar el trabajo,
con un click. Más pasos dan más controles y más espera; menos pasos, un trabajo más rápido con menos ojos encima.

Vienen cuatro de fábrica:

| Modo | Historia | Pasos | Qué no trae | Prioridad |
|---|---|---|---|---|
| Funcionalidad nueva | completa | 11 | — | no |
| Mejora | corta | 9 | Revisar el plan, Revisión a fondo, Probar en vivo | no |
| Cambio chico | sin historia | 4 | Revisar la historia, Revisar el plan, Revisores automáticos, Revisión a fondo, Probar en vivo | no |
| Urgencia | sin historia | 4 | Revisar la historia, Revisar el plan, Revisores automáticos, Revisión a fondo, Probar en vivo | sí |

Los pasos son los que cuenta el cuadro al elegir. «Funcionalidad nueva» es el predeterminado: sale primero en el cuadro,
y es el que corre cuando no hay nadie para elegir.

Un ejemplo de cada uno:

- **Funcionalidad nueva:** algo que no existía. Una pantalla nueva para cargar facturas, con su lógica y sus pruebas.
- **Mejora:** cambiar algo que ya anda. Sumar un filtro por fecha a una lista que ya existe.
- **Cambio chico:** un arreglo acotado. Corregir un texto mal escrito o un valor por defecto equivocado.
- **Urgencia:** un cambio chico que no puede esperar. Un error que frena a los usuarios hoy. Con una coordinadora en la
  máquina (la sesión que reparte el trabajo entre las demás), su trabajo pasa primero en la fila.

**En todos los modos:** «Arranque», «Programar», «Correr las pruebas de lo tocado» y «Guardar el cambio».

Además de los pasos, un modo prende o apaga controles chicos adentro de cada paso. Dos son de «Guardar el cambio»:

- «Resumen con lo difícil de deshacer»: al cerrar un trabajo con historia, el asistente suma dos renglones: lo más
  difícil de deshacer y lo que decidió sin preguntarte. Viene prendida en «Funcionalidad nueva», «Mejora» y «Cambio
  chico». En un trabajo sin historia todavía no suma nada.
- «Arreglar la verificación sola»: viene prendida en «Funcionalidad nueva», «Mejora», «Cambio chico» y «Urgencia», pero
  todavía no funciona. Un rojo en la verificación del pedido (la CI) se arregla como hoy, con cualquier modo.

Ningún modo apaga esto:

- Si el cambio toca algo delicado (base de datos, permisos, secretos, pagos, producción, dependencias, procesos en
  paralelo o los controles del arnés) o no se puede medir, vuelven los revisores y la revisión a fondo aunque el modo
  no los traiga. Con historia, además, el plan lo aprueba una persona y el aviso dice qué regla los pidió.
- Los frenos de siempre, como el de producción o el de los comandos peligrosos, no dependen del modo.

## Cómo se elige

Pedís el trabajo como siempre, y cómo lo pedís depende de si el modo lleva historia:

- **Con historia** («Funcionalidad nueva» y «Mejora»): el trabajo arranca desde una historia. Si todavía no la tenés,
  pedile al asistente que la escriba («creá una historia para …»), y después: «implementemos la story
  specs/story-3-2.md».
- **Sin historia** («Cambio chico» y «Urgencia»): lo pedís directo, por ejemplo «arreglá el texto del botón Guardar».

Al arrancar, el arnés muestra un cuadro: «¿Con qué modo de trabajo va…?», con cada modo y lo que cuesta. Hacés click en
uno. El asistente no puede elegir por vos, y la elección queda guardada con el cambio. Para un trabajo sin historia,
el cuadro ofrece sólo los modos sin historia; si para una historia elegís uno sin historia, el arnés frena y te dice
por dónde seguir.

- **Con más de cuatro modos,** el cuadro muestra tres y, en el cuarto lugar, «Ver los demás (17)», que dice cuántos faltan.
  Los tres son los que mejor van con tu pedido: los que comparten una palabra con él, y el cuadro te dice cuál. El
  predeterminado siempre está entre los tres. Si tocás «Ver los demás», sale en el chat la lista entera, numerada, sin
  tope. Escribís el número o el nombre, y un cuadro te muestra ese modo para que lo confirmes con un click. Lo que
  escribís no elige nada: elige el click. Si el número no existe, te dice hasta cuál llega la lista. Si el nombre está a
  medias, te muestra los que se parecen.
- **En Codex** no hay cuadro. La sesión te muestra su sello (un código que ata tu elección a esa sesión), y en tu
  terminal corrés
  `harness.js sign work-mode --session <sesión> --seal "<sello>"`. Sale la lista entera y escribís el número o el nombre
  del modo: ahí ya queda elegido. Si te equivocás, te vuelve a preguntar.
- **Con una coordinadora,** ella propone un modo para cada tarea, con su porqué:
  `coordination.js propose-modes --task "<encargo>" --mode <id> --why "<porqué>"`. Vos ves el cuadro con el propuesto
  primero y elegís; ella abre la sesión con `coordination.js open … --mode-choice <tarea>`. Si avisaste que no estás,
  `open … --proposal <id> --why "<porqué>"` deja su propuesta anotada, y corre el predeterminado.
- **Sin nadie para elegir,** como un trabajo de la noche, corre el predeterminado. Un arreglo sin historia que la
  coordinadora abre por tu delegación va en «Cambio chico», y el pedido lo dice.
- **Con un solo modo,** no hay nada que elegir: no sale el cuadro.

**Cambiar de modo.** Pedile al asistente que lo cambie: corre
`node <arnés>/scripts/lib/work-mode-choice.js choose --repo <repo>` y vuelve el cuadro. Pasar a un modo que trae todo
lo del actual, y más, vale siempre. Pasar a cualquier otro vale sólo antes de que haya código.

**El pedido lo dice.** Su texto arranca con un renglón como «Modo de trabajo: Mejora · eligió <dev> (click) · <fecha>».

## Dónde se configura

Los modos viven en el perfil del equipo, en la sección `work_modes` de `team-repos.json`. Sin esa sección valen los
cuatro de fábrica. La organización puede:

- cambiar uno de fábrica, escribiéndolo con su mismo id: `new-feature`, `improvement`, `small-change` o `urgent`;
- sumar los suyos, con otro id;
- elegir cuál es el predeterminado;
- archivar uno: deja de ofrecerse y conserva lo que ya pasó con él.

En cada modo, cada paso dice si va, qué controles corre adentro, cuántas vueltas de revisión tiene y con qué nivel de
modelo. Si un repo fija sus vueltas en `review.max_rounds`, mandan las del repo. Un modo sin historia que además
prende revisores, plan, revisión a fondo o prueba en vivo todavía no anda: ese arreglo se abre sin modo, como hoy, y
esos pasos no corren. Para revisar lo escrito antes de proponerlo:
`node <arnés>/scripts/lib/work-modes.js check --tree <clon del perfil>`.

Para seguir: las acciones propias que un modo corre antes o después de un paso, en
[extra-actions.md](extra-actions.md); el nivel y el esfuerzo de cada paso, en
[harness-cost-tiering.md](harness-cost-tiering.md); lo que mira la CI del modo de un pedido, en
[ci-gate.md](ci-gate.md).
