# El modelo de la máquina de firmas (épica 11)

El dueño pidió un modelo formal de cómo viaja una firma, para encontrar dónde se pierde un click. Los modelos están en
esta carpeta, escritos en TLA+, y los revisa TLC, que recorre todos los órdenes posibles de los pasos. La primera
versión (T-1278, 15/12) encontró siete fallas (T-1315 a T-1321), todas cerradas en main. Esta versión (16/12) pone el
modelo al día con main y suma el carril y el turno pesado. El quinto modelo (T-1341, 16/12) sale de las firmas: modela
las sesiones de fondo y sus copias de trabajo. El sexto y el séptimo (T-1398, 16/12) modelan el relevo de la
coordinadora: la designación con sus firmas y tareas, y la cola de pedidos con el cuidador. El octavo (T-1430, 17/12)
modela el tablero de pendientes con dos máquinas y el sitio, y el noveno (T-1431, 17/12), la actualización del arnés
con sesiones vivas. El 24/12 se pusieron al día con main los cuatro de las firmas (1, 2, 3 y 6), el turno pesado,
las sesiones con sus copias, la cola de pedidos, el tablero y la actualización: quedaron con lo que el código hace
hoy, sin lo que ya no hace. Dos modelos chicos (24/12) miran una pregunta cada uno: la actualización cortada (#3422) y
el tope de sesiones con un archivo sin leer (#3416). Otros dos (26/12) miran el permiso de una sesión de fondo que le
llega a la persona como cuadro y el permiso de un solo uso de producción.

## Lo que salió, en corto

- **Ningún camino aplica algo sin click.** Se cumple en los cuatro modelos.
- **Todo click perdido termina avisado en el camino viejo**, también si la sesión se cierra o se relanza: owner-next dice
  los clicks gastados de una sesión cerrada (T-1344), y la retomada hereda una vez el click sin usar.
- **En el camino nuevo, si el guion muere y la sesión se cierra, un «Sí» queda sin aviso** (T-1345). Un «Sí» puede
  aplicarse dos veces sólo si el guion muere después del efecto y antes de salir; está avisado (T-1346).
- **En el carril, ningún renglón desaparece** y pasar el tope por delegación pide las dos mitades. Lo que falla: una
  firma que el guion le niega a la coordinadora, o un carril delegado que el freno de escribir no deja usar, vuelve a
  ella en cada vuelta y no le llega al dueño.
- **El turno pesado nunca pasa de lo permitido, tampoco en el hueco del relevo.** El modelo está al día con main del
  24/12: T1, T2 y T4 están cerradas en el código, y el modelo ya no las tiene. Queda T3, que es un tope a propósito.
- **Abrir, reusar o relanzar una sesión nunca pasa el tope, ni repite el nombre de una viva, ni la deja sin su carpeta.**
  Las tres fallas de la primera versión (T-1378, T-1379, T-1380) están cerradas en el código.
- **En el relevo nunca firman dos coordinadoras**, y una firma delegada la hace siempre la coordinadora a la que se le
  dio la fila. Lo que la vieja sabía se perdía: el aviso del cuidador sobre un pedido traspasado en rojo (T-1402) y la
  tarea con prioridad que eligió el dueño (T-1403). Los dos arreglos entraron con el #2949.
- **En el tablero de pendientes, con main del 24/12 se cumple todo**: el T-n no se repite, una ficha tiene un solo
  dueño, una cerrada sigue cerrada, ninguna nota se pierde y un cierre termina en el sitio o avisado. Las fallas del 17/12
  (T-1536, T-1537, T-1532) están cerradas en el código.
- **Una actualización con carpetas o con git deja un freno sin archivo por un instante**, y la herramienta pasa sin
  anotarlo (T-1534). Lo demás del 17/12 (T-1529, T-1535, T-1530, T-1531) está cerrado en el código. Un click viejo nunca
  firma.
- **La actualización del freno de producción nunca lo deja sin una pieza, sólo instala lo publicado, no retrocede con
  una vuelta atrás del arnés y nunca corren dos a la vez.** Una pieza cambiada a mano sale siempre en rojo; una a medio
  instalar, nunca. Mientras instala hay piezas de dos versiones, a propósito (sección 15).
- **En un camino corto, todo el código que guardó el trabajo entra en lo que se revisa**, también después de ampliar o
  achicar su lista, traer main o pasar a otra sesión. Lo de un trabajo anterior, ya cerrado, no entra (sección 10).
- **Una actualización cortada en el cambio de carpetas marcaba como fallida a la versión sana.** Con el #3422 no pasa,
  tampoco con dos arranques a la vez, otro corte en el medio o una vuelta atrás de la persona.
- **Con un archivo de sesión sin leer, se abre una de más por cada sesión así** (#3416), y su nombre se vuelve a dar
  sin el arreglo de los nombres. Con el arreglo, no se repite, tampoco pasadas las 24 h.
- **El permiso de una sesión de fondo, como cuadro** (26/12): un «Sí» aprueba sólo el pedido de su cuadro y se gasta una
  vez; un click tardío no aprueba nada; ninguna sesión queda esperando, tampoco si la coordinadora muere o la relevan; un
  «No» nunca aprueba (sección 13).
- **Un click de producción hace correr su sentencia una sola vez**, también con dos sesiones o dos puertas a la vez, y
  sólo la consulta, el servidor y la sesión que aprobó, dentro de los 10 minutos y en el mismo arranque. La puerta anota
  al empezar y al terminar, y el cuadro siguiente avisa si una quedó sin su final (sección 14).

## 1. El camino viejo (`SignatureToday.tla`)

1. El freno niega el comando y arma el cuadro con su sello. En Windows, `owner-decisions.js show` muestra ese mismo
   cuadro antes del comando, sin negar ni escribir nada (`Show`): la pregunta es la misma, y el resto del camino no cambia.
   `show -- <comando>` hace lo mismo con cualquier firma de marker.js o pipeline.js. En Windows, la entrada de los
   frenos de consola (pre-bash.js) cambia por ese pedido el comando de una firma que sólo el freno de seguridad negaría
   con el cuadro: el modelo no cambia, porque `show` es la misma consulta sin efectos y el comando sin click sigue negado.
2. El dueño contesta «Sí, aprobar». El gancho del click lo anota como **libre**.
3. La sesión repite el comando. El freno **vence** el pedido anterior sin usar y le devuelve su click, una sola vez.
   Después gasta un click libre de la huella vigente y escribe el **pedido**.
4. El guion de la firma consume el pedido y escribe la constancia.

Los avisos del click perdido son los de main:

- **H1 y H2 (T-1315, T-1316):** el click que se gasta por segunda vez queda anotado en `perdidos/<sesión>.jsonl`. El
  freno lo dice en su próxima respuesta deny o ask a esa sesión. Un pedido pisado por un agente de fondo devuelve su
  click.
- **H3 (T-1317):** cuando la sesión repite con un click de una pregunta que cambió, el freno contesta «lo que se mostró
  cambió», y la sesión se lo dice a la persona.
- **H4, H5 y H6 (T-1318, T-1344):** owner-next, al borrar el renglón de una sesión cerrada, dice sus clicks sin usar y
  también los gastados: el pedido que ningún guion consumió y lo anotado en `perdidos/`. Una sesión de fondo parada,
  que se puede relanzar, no cuenta como cerrada.
- **La retomada (10.34 B3):** `relaunch` abre la sesión con otro id. El click sin usar de la vieja le pasa una vez, si
  la conversación copiada lo trae. Lo gastado de la vieja lo dice owner-next, ya con la vieja cerrada.

| Propiedad | main |
|---|---|
| `NoApplyWithoutClick`: nada entra sin click | se cumple |
| `NoDoubleApply`: una firma no se aplica dos veces, tampoco con el click heredado | se cumple |
| `LostClickRecorded`: un click gastado sin efecto queda anotado | se cumple |
| `LostClickTold`, con la sesión viva: todo click perdido termina dicho a la persona | se cumple |
| `LostClickTold`, la sesión se puede cerrar | se cumple |
| `LostClickTold`, la sesión parada se relanza | se cumple |
| `ClosedSpentClickKnown`: el click gastado de una sesión cerrada termina dicho | se cumple |

Una sesión parada que nadie relanza guarda sus clicks: owner-next no los dice mientras se pueda retomar. Es lo que pide
el diseño, y el modelo no obliga a relanzarla.

## 2. El camino nuevo (`DecisionPath.tla`)

`owner-decisions.js`: la sesión **pide** la decisión y el cuadro lleva su código. Al click, el gancho la marca
**tomada** y corre el guion. El guion pasa el pase, hace su efecto y, al salir con 0, la marca **aplicada** él mismo,
aunque el gancho haya muerto (T-1346). Si el guion sale con error y el gancho vive, el gancho la marca **fallida** y
avisa. Con «No», **negada**, sólo desde pendiente. Nadie repite el comando. El click en la pestaña de la coordinadora
vale igual para una sesión de fondo.

La toma sin gancho ni guion vivos **vence cuando alguien la mira**: el pedido, `status` o el click siguiente. No vence
sola. Si el guion ya había pasado el pase, la decisión queda **fallida** con «no sé si se aplicó», y se puede pedir de
nuevo (D4).

| Propiedad | main |
|---|---|
| `NoApplyWithoutClick` | se cumple |
| `NoSilentLostClick`: un «Sí» nunca queda colgado en silencio | se cumple, contando la toma sin gancho como «por vencer» |
| `NoFalseNotice`: ningún aviso dice «no se aplicó» sobre algo aplicado | se cumple |
| `ClickEndsResolved`, con la sesión viva: todo «Sí» termina aplicado o avisado | se cumple |
| `ClickEndsResolved`, la sesión se puede cerrar | **no** (N5) |
| `NoDoubleApply` | **no** (N6, avisado) |

- **N5 (T-1345).** El guion muere y la sesión que pidió se cierra. Nadie mira la toma, y queda tomada para siempre: la
  persona no recibe aviso de que su «Sí» no aplicó nada. Pasos: pedir → «Sí» → muere el guion → se cierra la sesión.
- **N6 (T-1346).** Con la marca del guion, ya no alcanza con que muera el gancho: el guion tiene que morir después del
  efecto y antes de salir (lo corta el plazo del gancho, la máquina se duerme). La decisión queda fallida con «no sé si
  se aplicó». Si se pide de nuevo (D4), un segundo «Sí» aplica otra vez. El aviso dice «mirá su efecto antes de
  pedirla de nuevo».

## 3. El carril (`SignatureLane.tla`)

1. La sesión pide el carril (`marker.js adhoc set`). El freno lo niega y anota el renglón.
2. owner-next lo da a la coordinadora como **delegable** («firmala vos»), o como **cuadro** al dueño.
3. La coordinadora corre el comando con `--for-session`, o el dueño hace click.
4. El guion corre su control previo con el pedido sin gastar. Si lo niega, el renglón queda. Si no, `exigir()` firma,
   **cierra el renglón** y el guion declara el carril.
5. La sesión escribe la lista, y el freno de escribir (`story-gate.js`) mira el carril otra vez.

Pasar el tope por delegación pide dos mitades (T-1946): el perfil nombra `adhoc-lane:sobre-cupo` y la lista cae en los
repos del arnés. owner-next, el freno y el guion lo miden con la misma pregunta, antes que el modo suspendido. En los
repos del arnés, la delegación abre también el riesgo alto (decisión 98), y los frenos de escribir y de guardar lo dejan
con la misma medida (adhoc-list.js `delegadoEnElArnes`), sin mirar el modo suspendido. En el modelo, `risky` queda como
lo que cambió después de abrir: el riesgo que al escribir no se pudo medir, o el repo que ya no se reconoce.

En Windows, la sesión puede pedirlo desde la consola PowerShell, que no firma (`fromPs`). El renglón queda marcado y
owner-next no da el cuadro: le pide a la sesión que lo repita por la consola Bash, donde el click se comprueba. En Windows
el freno no delega.

Hay tres arreglos, que se prenden por separado. `FixAsk`: owner-next pregunta lo mismo que el freno de escribir
antes de decir «firmala vos». `FixAfter`: lo que el guion le negó a la coordinadora pasa al dueño en la vuelta
siguiente. `FixConsole`: el pedido repetido por la consola Bash le saca al renglón la marca de PowerShell
(signature-list.js `anotarFirma`, con la consola que le pasa el freno).

| Propiedad | hoy | con los arreglos |
|---|---|---|
| `NoRowVanishes`: ningún renglón desaparece sin decisión | se cumple | — |
| `OverCapNeedsHalves`: pasar el tope por delegación, sólo con las dos mitades | se cumple | — |
| `OwnerNextAgrees`: lo que owner-next da como delegable, el guion lo acepta en pasar el tope | se cumple | — |
| `RowReachesOwner`: toda firma pedida termina escrita, contestada o en el cuadro del dueño | **no** | se cumple |

- **El guion niega lo que owner-next delegó.** Pasos: la sesión pide el carril → owner-next lo da a la coordinadora →
  ella corre el comando → el freno lo deja → el control previo del guion lo niega (el aviso a la persona no salió, la
  ampliación saca entradas, otro carril delegado en el repo) → el renglón queda → owner-next lo vuelve a dar como
  delegable. Nunca sale como cuadro.
- **El freno de escribir no deja usar el carril.** Pasos: la lista nombra una ruta de riesgo alto cuyo riesgo no se
  puede medir al escribir → owner-next lo da a la coordinadora → ella lo firma y se declara → la sesión escribe y el freno la
  frena → la sesión pide el carril otra vez → owner-next se lo vuelve a dar a ella.
- **La marca de PowerShell no se va** (`-consola`, con los otros dos arreglos prendidos). Pasos: la sesión lo pide
  desde PowerShell → el renglón queda marcado → owner-next le pide repetirlo por Bash → la sesión lo repite → el renglón
  sigue marcado → owner-next le pide lo mismo otra vez. Nunca sale como cuadro.
- Cada arreglo solo no alcanza; con las constantes de `-arreglo` y uno solo en `TRUE`, TLC encuentra la vuelta. `FixAsk`
  solo, porque el aviso que no sale se sabe recién al correr. `FixAfter` solo, porque el guion aceptó el carril que
  después no se puede usar.

## 4. El turno pesado y su reserva (`HeavyTurn.tla`)

Al día con main del 24/12. Hay dos lugares para las ejecuciones grandes de pruebas. El segundo se da con la memoria libre
en el piso o arriba (40 % de fábrica). Con coordinadora viva, quien recibió un «no» queda en la fila y toma el turno sólo
con el «arrancá». El pase va con la reserva, que owner-wait le da a la primera de su fila con el turno libre del todo.
`reserve` se niega mientras corre una ejecución grande. Ninguna ejecución grande va al lado de un pase.

Lo que cambió en el código desde la primera versión del modelo:

- **En el hueco del relevo el turno se toma igual** (T-1348), con el lugar publicado, sin fila ni «arrancá». El pase que
  arranca ahí también publica el suyo.
- **`grant` no se adelanta a un pase** que llegó antes a la fila (T-1349), salvo que la coordinadora lo pida con
  `--replace`.
- **`grant` hace la misma pregunta que `take`** (T-2192): cuenta lo que corre y los «arrancá» sin tomar. owner-wait da
  solo también el segundo lugar.
- **El «arrancá» que frenó la memoria** vence sin sacar a la sesión de su lugar en la fila.
- **La reserva de un pase lanzado** vale tres horas mientras viva su sesión, en vez de 90 minutos.

| Propiedad | hoy |
|---|---|
| `AtMostTwo`: nunca más de dos, también con relevo | se cumple |
| `NoRunBesidePass`: nada al lado de un pase, también con relevo | se cumple |
| `NoRunBesidePass`, con un pase que pasa su tope | **no** (T3) |
| `FreeTurnIsGiven`: con el turno libre y alguien en la fila, a la primera se le puede dar | se cumple |
| `PassGetsTurn` y `GatesGetTurn`: ni el pase ni un portón esperan para siempre | se cumple |
| Lo mismo detrás de una sesión con prioridad (`PassAfterFirst`, `GatesAfterFirst`) | se cumple cuando ella deja de pedir |

- **T3.** El freno del pase tiene un tope contra lo colgado. Un pase que lo pasa deja de frenar, y una ejecución grande
  puede arrancar a su lado. Es a propósito: sin tope, un pase colgado frenaría la máquina para siempre.
- **T5 está cerrada.** owner-wait elegía a la primera con un orden y `grant` la negaba con otro, y el turno quedaba libre
  sin dueño. Ahora la fila es una sola (`Queue`), con las de prioridad primero y sin la que siguió trabajando.
- **Lo que no está en el modelo:** cuánto dura cada tope. El pase que arranca en un relevo guarda su lugar tres horas,
  igual que los demás. Antes era una, y el paso que lo vence (`PassAges`) es el mismo con cualquier número.

## 5. Las sesiones y sus copias (`SessionFolders.tla`)

`coordination.js open --repo` toma un nombre libre y abre la sesión en su copia `<principal>--wt-<nombre>`, en la rama
`wt/<nombre>`, sólo debajo del tope. Libre quiere decir: ninguna sesión viva con ese nombre, y ni copia ni rama con él.
Una sesión parada (`stop`, o cerrada por Claude Code por quieta) no deja archivo de sesión, y vuelve con `relaunch --id`.
`close` cierra una quieta o parada con su rama en main, o viva con su pedido traspasado al cuidador.

Al día con main del 24/12. Lo que cambió en el código desde la primera versión del modelo:

- **`relaunch` mira antes de lanzar** (T-1378, T-1379, T-1380): el tope, que ninguna viva tenga su nombre, que su carpeta
  siga, y que no se haya vuelto a crear después de abrirse la sesión.
- **El barrido saltea la copia de una parada** de las últimas 72 horas. Pasado eso la parada queda vieja (`stale`): se
  puede retomar, pero su copia ya no se cuida, y si no está, `relaunch` se niega.
- **`close` manda la copia a la Papelera** si su trabajo está en main (T-1905). El cuidador hace lo mismo al ver entrar un
  pedido traspasado. Los dos con las guardas del barrido (`worktree-sweep.js`).
- **`open --reuse`** abre en la copia de ese nombre que quedó, sin una viva adentro. Ya estaba, y el modelo no lo tenía.

| Propiedad | hoy |
|---|---|
| `UniqueLiveNames`: dos sesiones vivas nunca se llaman igual | se cumple |
| `NoStartOverCap`: ninguna sesión arranca con la máquina en el tope | se cumple |
| `SessionKeepsFolder`: una viva, o parada en las últimas 72 h, conserva su copia | se cumple |
| `RelaunchKeepsFolder`: la relanzada vuelve a su copia, no a una borrada ni a la rehecha para otra | se cumple |
| `NoForeverOrphan`: una copia sin sesión termina borrada | **no** (S4, avisado) |

- **S4 (sin ficha).** Una copia cuyo pedido se cerró sin entrar a main no se borra nunca, y su nombre queda tomado para
  siempre en `coordination.session_names`. El barrido la nombra una vez por día: está avisado, y la borra una persona.

## 6. El relevo de la coordinadora (`CoordinatorRelay.tla`)

La designación se lee del registro común de las firmas: la última, la confirmada y las que siguen en pie. Vigente es la
confirmada o, sin ella, la última. Nadie anota que una sesión se cerró: cada lector mira si su proceso vive.
`designate-relay` por click, con el rol en el perfil, anota la designación y su confirmación juntas, y reemplaza a la
confirmada sin retirarla. Una vigente cerrada se retira con `withdraw-relay --session`, que pide el click del dueño.

Las firmas delegables llevan el id de la coordinadora confirmada y viva al anotarse. owner-next se las da sólo a ella.
Si ya no es ella, o venció el plazo, pasan al dueño. La firma la decide el freno de la sesión que corre el comando: tiene
que ser la vigente confirmada. La tarea con prioridad es de la designada de ahora (T-1403, #2949): no tiene un paso
propio en el relevo, y salió del modelo.

| Propiedad | main |
|---|---|
| `OneSigner`: nunca firman dos sesiones por delegación | se cumple |
| `SameCoordinator`: la que firma es la misma que da turnos y abre tareas | se cumple |
| `SignedByCurrent`: una firma delegada la hace la coordinadora a la que se le dio la fila | se cumple |

- **Las firmas a nombre de la vieja no pasan.** Una fila dada a A pasa al dueño si A se cierra o es reemplazada. El
  freno de A ya no la acepta como delegada.

## 7. La cola de pedidos y el cuidador (`PrQueue.tla`)

Al día con main del 24/12. La sesión traspasa su pedido al cuidador (`pr-keeper.js hand-off`) y termina. El traspaso pide
el cuidador vivo y el pedido abierto. Lo avisado antes del traspaso sale de nuevo, ahora con el traspaso. El cuidador anota un aviso por problema nuevo, con la clave `<pedido>:<causa>@<punta>` en `sent.json`. El turno de la
coordinadora lo entrega y lo guarda entre los entregados. Mientras el problema siga igual y el cuidador viva, cada
coordinadora nueva lo oye una vez (T-1402). El cuidador termina sin coordinadora en tres vueltas seguidas, o cuando el
arnés se actualizó (T-2042). La coordinadora recibe la línea para lanzarlo de nuevo.

| Propiedad | hoy |
|---|---|
| `CurrentKnows`: con coordinadora viva, ella sabe el rojo vigente de un pedido traspasado | se cumple |
| `RedGetsFixed`: un pedido traspasado en rojo no queda así para siempre | se cumple |
| `DroppedComesBack`: un pedido que se cayó de la cola vuelve a ella | se cumple, salvo el retenido con «No encolar» en el título, que el modelo no trae |

- **Q1 (T-1402) está cerrada**: el aviso que oyó una coordinadora le llega también a la que la releva.
- **Q2 está cerrada.** El traspaso borraba lo avisado de `sent.json`, y una vuelta en curso lo volvía a escribir. Ahora lo
  escribe sólo el cuidador, que compara la hora de cada aviso con la del traspaso.
- **Lo que no está en el modelo:** relanzar una CI en rojo. Lo cubre `PrKeeper_RerunFailsBeforeTheNextLap_Notices`, en
  las pruebas del cuidador.
- **Que el cuidador termine no pierde el pedido.** El rojo que llega en ese hueco se anota cuando la coordinadora lo
  relanza.

## 8. El tablero de pendientes con dos máquinas (`PendingBoard.tla`)

`pending.js` escribe el tablero por el sitio. El sitio atiende un cambio por vez y da el número T-n con un contador que
nunca baja. Cada cambio de una fila lleva lo que leyó el comando antes de decidir: su estado y los campos que va a
escribir. Si la fila ya no está así, el sitio contesta choque y no escribe. Un cambio repetido, con el mismo id de
pedido, recibe la respuesta guardada y no se aplica dos veces. Un alta de una clave que ya tiene una ficha abierta
devuelve esa. Tomar, soltar, anotar y cerrar van sin cola: sin red no escriben y lo dicen. Después vuelven a leer el
sitio y contestan con esa lectura. Sólo crear, sin red, queda en la cola de la máquina, que sale en orden cuando vuelve.

El modelo tiene dos máquinas, una ficha para tomar, soltar, anotar y cerrar, y una clave que las dos pueden dar de alta.
Cada máquina corre hasta dos comandos, y la red se corta una vez. Al día con main del 24/12: los tres arreglos del
17/12 (A, B y C) entraron con el mismo pedido y salieron del modelo como constantes, con la cola de los cierres.

| Propiedad | 17/12 | main del 24/12 |
|---|---|---|
| `OneOwner`: una ficha tiene un solo dueño a la vez | **no** (T-1536) | se cumple |
| `NoRepeatedNumber`: ningún T-n se repite, y un alta da una sola ficha | se cumple | se cumple |
| `OneFichaPerKey`: una clave abierta es una sola ficha | **no** (T-1532) | se cumple |
| `ClosedStaysClosed`: una ficha cerrada en el sitio sigue cerrada | **no** (T-1536) | se cumple |
| `NoteNotOnClosed`: una nota no cae sobre una ficha cerrada sin aviso | **no** (T-1536) | se cumple |
| `NoNoteLost`: una nota que se dijo sumada sigue en la ficha | **no** (T-1536) | se cumple |
| `CloseReachesSite`: un cierre dicho termina cerrado en el sitio, o avisado | **no** (T-1536, T-1537) | se cumple |
| `QueueEndsOnSite`: lo que una máquina tiene en cola termina en el sitio | **no** (T-1537) | se cumple |

Lo que sigue es cómo fallaba el 17/12, antes de los arreglos.

- **T-1536.** El «antes» sale de la relectura del hijo, no de la lectura con la que decidió el comando.
  Entre las dos pasa más o menos un segundo: dos procesos y dos lecturas del sitio. Lo que otra máquina escribe en ese
  hueco, el hijo lo toma por bueno y lo pisa. Pasa de cuatro formas:
  - Dos tomas: A lee T-1 libre → B lee T-1 libre → A la toma y lo confirma → B relee, la toma y lo confirma. Las dos
    oyeron «es tuya». La prueba T18 de `pending-door.test.js` ya lo nombra como límite.
  - Una toma o una suelta vieja: A lee T-1 abierta → B la cierra y oye «cerrado» → A relee, escribe «en curso» y la
    vuelve a abrir. El sitio no mira si la ficha está cerrada.
  - Una nota sobre una cerrada: A lee T-1 abierta → B la cierra → A escribe la nota, la relee y oye «nota sumada».
    Anotar, al releer, no mira si la ficha sigue abierta.
  - Dos notas: A y B leen la misma nota → A suma la suya y lo confirma → B escribe la nota que armó con su lectura, y
    la de A desaparece.

  El arreglo A cierra las cuatro: la escritura vieja choca, y el comando dice que no la hizo.
- **T-1537.** Sin red, cerrar deja el cierre en la cola de la máquina y dice «✅ cerrado». El renglón
  lleva como «antes» el estado de la copia. Pasos: A sin red cierra T-1 → B toma T-1 → vuelve la red de A → la cola
  manda el cierre, el estado ya no es el que vio A, y choca. El renglón queda en la cola para siempre, y la ficha sigue
  abierta. Lo listan `board.js queue` y `board.js check`, si alguien los corre; la oficina dibuja sólo las altas de la
  cola. Pasa igual con `close --outcome descartado`. Es el camino del tope de 1 MB (#2932): la máquina se veía sin red, y
  cada cierre quedó en la cola con «✅ cerrado». Un renglón de más de 23 horas ya no sale: queda rechazado en la cola.
  El arreglo B: cerrar va sin cola, como tomar y anotar.
- **T-1532.** Crear lee el sitio, no ve la clave y la da de alta: leer y sumar no son un solo paso.
  Pasos: A y B crean la misma clave a la vez → las dos la ven libre → el sitio suma T-2 y T-3. A la segunda, crear le
  contesta T-2, el número de la otra: T-3 queda abierta y nadie la nombra. Pasa igual con un alta que esperó en la cola.
  El arreglo C: el sitio, que atiende un cambio por vez, devuelve la ficha abierta de la misma clave en vez de sumar otra.
- **Lo que el modelo cumple hoy.** El número T-n lo da el sitio, un cambio por vez, y su contador no baja. Un alta cuya
  respuesta se corta vuelve a salir de la cola con el mismo id de pedido, y el sitio no suma otra ficha. El número
  provisorio `pendiente-n` es de cada máquina: dos máquinas pueden tener el mismo, y crear lo dice.

## 9. La actualización del arnés con sesiones vivas (`HarnessUpdate.tla`)

Una actualización de la versión 1 a la 2 corre mientras otras sesiones trabajan. Las dos versiones son sanas. El modelo
mira qué lee cada proceso, quién juzga la versión nueva, qué árbol queda y quién se entera.

El árbol cambia de una de tres formas. En un clon, git reescribe archivo por archivo: borra el viejo y escribe el nuevo
(`doUpdate`). La versión bajada en Mac y Linux mueve dos carpetas con el diario `swap.json` en el medio (`swap`). Con
enlaces, la forma de Windows, el enlace `harness` pasa a la versión nueva de una vez (`swapLinks`).

Al lado corren cuatro cosas. Un gancho de una sesión viva lee su archivo al arrancar y una biblioteca después.
`bootstrap.js` de una sesión que arranca repara el diario, sólo con el candado libre. El arranque siguiente, con el
candado, adopta lo que hay en `harness/`. Si es más nueva que el estado, no anota nada como fallido (#3422, el mismo
paso que la sección 11); si no, anota la del estado como fallida. Una firma tiene el cuadro armado por el código de
antes y el click validado por el de después.

Al día con main del 24/12. Cuatro de los arreglos del 17/12 ya son el código y salieron del modelo como constantes:
la versión bajada carga la salud antes del cambio, `bootstrap.js` y el respaldo en shell reparan el diario sólo con el
candado libre, el arranque pone al día la copia fija con la lista de su versión, y la pregunta cambiada pide avisarle a
la persona. La forma con enlaces sigue siendo sólo de Windows.

| Propiedad | 17/12 | main del 24/12 |
|---|---|---|
| `HookFindsFile`: ningún gancho arranca sin su archivo | **no** con carpetas y en el clon (T-1534) | igual: **no** con carpetas y en el clon; se cumple con enlaces |
| `HookOneVersion`: ningún gancho carga archivos de dos versiones | **no** con carpetas y en el clon (T-1534) | igual: **no** con carpetas y en el clon; se cumple con enlaces |
| `KnownSaneJudge`: juzga la salud de la versión que corría | **no** con carpetas (T-1529) | se cumple |
| `NoUnjudgedTree`: la versión nueva no queda sin la salud de la actualización | **no** con carpetas (T-1535) | se cumple |
| `NewVersionLands`: la versión nueva termina puesta, y el estado lo sabe | **no** con enlaces (T-1535) | se cumple |
| `FixedCopyCatchesUp`: la copia fija termina igual a la del árbol | **no** con carpetas y en el clon (T-1535, T-1530) | se cumple |
| `OldClickSignsNothing`: un click al cuadro de antes no firma con el código de después | se cumple | se cumple |
| `OldClickTold`: la persona sabe que ese click no firmó | **no** si cambia sólo el texto (T-1531) | se cumple |
| `SignatureEnds`: con el dueño presente, la firma no queda pedida para siempre | se cumple | se cumple |

Lo que sigue es cómo fallaba el 17/12. T-1534 sigue igual.

- **T-1534.** Pasos, con carpetas: la actualización aparta `harness/` → un gancho arranca. No hay archivo: `node` sale 1 y
  la herramienta pasa sin que quede anotado. Si el gancho arrancó antes, su biblioteca ya es la de la versión 2. En el
  clon pasa lo mismo entre el borrado y la escritura de git. Con enlaces, Node arranca el gancho desde la ruta real de
  su versión, y su biblioteca es de esa misma versión.
- **T-1529.** Pasos: cambio de carpetas → aplicador → salud. La versión bajada no carga la salud antes del cambio: la pide
  después, por ruta, y ya es la de la versión 2. La versión nueva se juzga a sí misma. El clon la carga antes
  (`preloadRecovery`), y con enlaces el proceso sigue en la versión 1.
- **T-1535.** Pasos, con carpetas: la actualización aparta `harness/` → una sesión arranca y `bootstrap.js`, sin candado,
  completa el cambio y borra el diario → la actualización no puede mover la carpeta y termina sin salud ni copia fija.
  El arranque siguiente dice «el respaldo volvió atrás», cuando no volvió. Con enlaces, la reparación vuelve los enlaces
  a la versión 1 después del cambio. La actualización sigue y anota la 2. El arranque siguiente marca la 2 como fallida,
  y esa versión no se reintenta sola.
- **T-1530.** Pasos, en el clon: la versión 2 suma un archivo a la copia fija → actualización → salud verde → la copia la
  arma el programa de la versión 1, con su lista. El archivo nuevo no entra hasta la actualización siguiente. Ningún
  arranque la rehace: el doctor lo dice como advertencia.
- **T-1531.** Pasos: cuadro de la versión 1 → click → el dueño se va → actualización → la sesión repite. El freno de la
  versión 2 arma otro texto con el mismo sello y contesta «la pregunta cambió con el mismo código». Ese motivo pide un
  click nuevo, pero no pide decirle a la persona que el suyo no firmó. El motivo de un código distinto sí lo pide.

## 10. Lo que se manda a revisar de un camino corto (`LaneReview.tla`)

Los revisores, el portón del pase y el cupo de un camino corto miden lo mismo: lo cambiado desde su base. La base es el
guardado más nuevo de la rama que anotó otro camino corto; lo que guardó el propio no cuenta como base. El modelo recorre
un trabajo con todos sus órdenes: abrir, guardar código o un documento, ampliar o achicar la lista (otra firma, y quizá
otro motivo), traer main, que otra sesión lo tome, y cerrar. Abrir después es otro trabajo.

`KeepId` dice si ampliar o achicar en la misma copia conserva quién es el camino corto. Con `TRUE`, `marker.js adhoc
set` anota la identidad de antes en el registro del carril (`identidad`), y `idDelCarril` la usa.

| Propiedad | antes de este cambio (`KeepId = FALSE`) | con este cambio (`KeepId = TRUE`) |
|---|---|---|
| `AllSavedCodeReviewed`: todo el código que guardó el trabajo abierto entra en lo que se revisa | **no** | se cumple |
| `NoForeignInheritance`: lo que guardó un trabajo anterior, ya cerrado, no entra en lo que se revisa del nuevo | se cumple | se cumple |

- **La primera regla depende de conservar la identidad.** Con `KeepId = FALSE`, TLC la rompe en tres pasos: abrir,
  guardar código y firmar otra lista. Los `.cfg` con `-hoy` corren esa variante, la de antes de este cambio, para que el modelo muestre por qué hace
  falta.
- **Con este cambio.** La identidad se conserva al ampliar, al achicar y cuando otra sesión toma el trabajo (el registro pasa
  entero). Cerrar y abrir da una identidad nueva, y el trabajo nuevo mide desde lo que guardó el anterior.
- **Traer main** no cambia la base: la punta juntada con main (`puntaJuntadaConMain`) es la misma base, sin lo de main.
  El modelo lo toma como un paso que no cambia nada.
- **Un camino corto abierto antes de esta versión** conserva desde su próxima ampliación la identidad que tiene en ese
  momento.
- **Fuera del modelo.** Un camino corto que vence (6 horas sin tocarse) y se firma de nuevo, o que la sesión lleva a
  otra copia y trae de vuelta, empieza con otra identidad: cuenta como un trabajo nuevo. Al revés, pedir otro trabajo
  en la misma copia sin cerrar el anterior es, para el guion, ampliar el mismo: lo guardado antes se sigue revisando.
  `Take` y `BringMain` son pasos que el modelo supone sin efecto; lo que hacen lo prueban sus suites.

## 11. La actualización cortada (`HarnessCut.tla`)

`HarnessUpdate.tla` no tiene cortes: su arranque siguiente llega sólo después de una actualización terminada o trabada.
Este modelo chico (24/12, pedido #3422) mira sólo el corte. La actualización de la versión bajada se puede cortar en
cualquier punto: el proceso muere, su candado queda huérfano y lo que tenía en memoria se pierde. El arranque siguiente
toma el candado, lee el estado, repara el diario, compara `harness/` con el estado, corre la salud pendiente, puede
grabar temprano, corre la salud si la última sana es de otra versión y graba. Si otro le pisó el candado, su escritura
falla y no graba nada. `Fix` es el arranque del #3422: `harness/` más nueva que el estado se adopta sin marcar nada.

| Propiedad | antes del #3422 | con el #3422 |
|---|---|---|
| `NoFalseMark`: ninguna versión sana queda marcada como fallida | **no** | se cumple, también con dos arranques a la vez, con dos cortes del arranque que lo retoma, con la vuelta atrás de la persona y con el respaldo en shell |
| `CutAdopted`: lo que quedó en `harness/` termina en el estado, con su salud | — | se cumple, con todo lo anterior junto |
| `FallbackMarked`: la versión que no arrancó termina marcada | — | se cumple |

- **La falla de antes**, pasos: la actualización aparta `harness/` → se corta en medio del cambio de carpetas (o justo
  después) → el arranque siguiente completa el cambio → ve `harness/` en la 2 y el estado en la 1 → anota la 1, que estaba
  sana, como fallida, y lo graba. El aviso dice que el respaldo volvió atrás, y no volvió.
- **El arreglo vale desde que la versión que se instala lo trae**: el arranque que retoma el corte corre el código de
  `harness/`, el de la versión nueva.
- **Fuera del modelo:** el corte de la vuelta atrás misma, y una versión que se corta y además no arranca.
- **También fuera: la copia fija y su lista (T-2371).** Con la salud en verde, la actualización refresca la copia fija,
  borra los módulos que la versión nueva ya no trae y recién después graba la lista nueva. Cortada en ese hueco, la
  salud retomada leía la lista vieja, daba la copia por incompleta y volvía a la versión anterior. La máquina quedaba
  ahí: la versión siguiente fallaba por lo mismo. `NoFalseMark` no lo veía porque el modelo no tiene la copia. Desde
  T-2371, con la salud pendiente, el doctor no cuenta como faltante lo que la versión juzgada ya no trae. Lo que sí trae
  y falta sigue dando falla. Lo prueba el caso CC de `harness-release.test.sh`.
- **También fuera: la limpieza de `versions/` en la forma con enlaces (T-2379).** Una salud pendiente que sale en rojo al
  arrancar vuelve por el enlace, y la versión deshecha queda sin enlace en el mismo arranque que corre desde ella. La
  limpieza la borraba ahí, lo que el programa cargaba después ya no estaba y el arranque se caía sin grabar: el estado
  seguía en la versión deshecha con la salud pendiente. El modelo no lo ve porque no tiene carpetas ni la limpieza. La
  limpieza ahora deja la versión desde la que corre el programa para el arranque siguiente
  (`harness-release-links.test.sh`, T16).
- **El candado que reintenta (#3418)** no cambia ningún paso: tomar el candado sigue siendo un paso que pasa o no.

## 15. La actualización del freno de producción (`GuardUpdate.tla`)

Al abrir una sesión, `guard-auto-update.js` lanza la actualización sin contraseña si el freno quedó viejo y esa versión
no falló después de la última actualización buena. La corre la copia de root del instalador (`update-guard.sh:41`). La
persona puede correr la instalación con contraseña cuando quiere. Las dos toman el mismo candado del sistema, copian la
versión bajada a una carpeta de root y verifican esa copia contra lo publicado. Exigen la punta, o un commit de main con
el mismo freno; la sola exige además sólo hacia adelante y el mismo instalador. Las dos ensayan el freno nuevo y anotan
lo que van a instalar. Después reemplazan las piezas de `/opt/tycon` de a una, cada una escrita aparte y movida. Al final
escriben la constancia y la versión instalada; la sola deja además su renglón del registro. Una salida con error de la
sola deja un renglón de falla; un corte no deja nada. El modelo (26/12, épica 11) mira el freno y una biblioteca, dos
actualizaciones solas y una con contraseña, un corte, una vuelta atrás de la persona, el asistente que edita la carpeta
bajada, alguien con root que cambia una pieza y el aviso de arranque. Cada propiedad tiene su falla puesta a propósito,
para ver que el chequeo la caza.

| Propiedad | hoy | con la falla puesta a propósito |
|---|---|---|
| `AlwaysGuard`: ninguna pieza del freno falta, en ningún momento | se cumple | **no**, si la pieza se borra antes de escribirla |
| `NoMixed`: nunca hay piezas de dos versiones a la vez | **no**, a propósito | — |
| `HealsOrTold`: lo que quedó a medias o viejo termina al día, o el aviso de arranque dice que hace falta algo | se cumple, con un corte, una falla de red, otro instalador y una vuelta atrás | **no**, con un aviso que calla la falla y las 24 h; **no**, sin tope de reintentos de una falla pasajera (`RetryCap`); **no**, con un aviso que sigue diciendo «se reintenta sola» pasado el tope (`QuietTransient`) |
| `OneUpdater`: nunca hay dos actualizaciones copiando o instalando a la vez, sola o con contraseña | se cumple, también después de un corte | **no**, sin el candado |
| `OnlyPublished`: en `/opt` sólo entra contenido de una versión publicada | se cumple, aunque el asistente edite la carpeta bajada en cualquier momento | **no**, si se verifica la carpeta del usuario y se copia después |
| `NoRegress`: volver atrás el arnés no hace retroceder el freno | se cumple | **no**, sin «la punta» ni «sólo hacia adelante» |
| `NoFalseTamper`: el aviso dice «alguien lo cambió» sólo si hay en `/opt` algo que no es de ninguna versión publicada | se cumple, también con una instalación cortada y una versión nueva bajada antes del arranque siguiente | **no**, sin la lista de lo que se estaba instalando |
| `TamperRed`: una pieza cambiada a mano sale siempre en rojo | se cumple, aunque una instalación se corte después | **no**, si la lista anota también lo que hay en el disco |

- **La mezcla es a propósito**, y lo dice el código (`install-guard.sh:1258` y `:1709`). Las piezas se reemplazan de a
  una: mientras se instala, o si se corta en ese tramo, hay un freno de una versión con bibliotecas de otra. Si el freno
  falla al cargar, frena lo que nombra una base. Antes de la primera pieza queda escrita, de root, la lista de lo que se
  va a instalar (`:1435-1458`); el aviso cuenta como vieja, no como cambiada, una pieza que está en esa lista, y el
  gancho la relanza. La lista se borra con la constancia (`:1725`).
- **El candado** es del sistema (`flock`, `tomar_candado`, `:344-379`), sobre un archivo que sólo root puede abrir. El
  sistema lo suelta cuando el proceso termina, también con un corte, y tomarlo es un solo paso. La sola, con el candado
  tomado, sale sin anotar nada; la con contraseña espera hasta dos minutos. La primera instalación, sin `production/`,
  lo deja creado sin tomarlo: sin el freno instalado no corre ninguna sola. El aviso cuenta una actualización como viva
  sólo con su proceso vivo, de este arranque de la máquina y de menos de una hora (`guard-update-notice.js:134-142`).
- **Lo que pide contraseña** (otro instalador, una falla de la verificación o del ensayo) queda anotado una vez por
  versión desde la última actualización buena, y el aviso lo dice. El gancho no lo reintenta hasta que llega otra versión.
- **La falla pasajera del servidor de versiones** (el tope de consultas, la red, un 5xx o 429) no pide nada: el gancho reconoce su
  motivo (`guard-auto-update.js` `pasajera`, con los textos sacados del instalador en su prueba) y la relanza a la hora
  que dio el servidor, o 30 min después de la falla o del último relanzamiento, hasta 3 veces por versión. Mientras tanto el aviso dice
  «se reintenta sola». Pasado el tope es una falla de verdad. El modelo lo tiene con `transient`, `tries` y `Retries`
  = 1, sin la espera (el reintento es un paso con fairness). Vive en el gancho y no en el instalador: cambiar el
  instalador pediría la contraseña en cada Mac.
- **La vuelta atrás:** la versión bajada vieja no pasa «la punta» (`:794-822`), que alcanza sola. «Sólo hacia adelante»
  (`:823-832`) sola no alcanza: mira la versión instalada, que después de un corte queda atrás de las piezas. La falla
  puesta a propósito saca las dos.
- **Fuera del modelo:** lo que hace cada pieza (una mezcla cuenta como mezcla aunque el freno nuevo ande con la biblioteca
  vieja). Tampoco están la configuración administrada, la puerta, el lanzador y el intérprete, que el modo sin contraseña
  no cambia (`:1219`), ni la instalación con contraseña desde un clon. La persona corre la instalación con contraseña una
  vez. Un comando del instalador que está corriendo cuando lo cortan tiene el candado hasta que termina: el modelo corta
  todo junto. La sola espera a que termine la actualización del arnés (`esperar_al_arnes`) antes de tomar el candado: esa espera y la
  copia son un solo paso. La lista guarda hasta 4 blobs por archivo: después de cinco cortes seguidos, cada uno antes que
  el anterior, una pieza puede salir en rojo de más, y pide la contraseña como antes. Después de un corte, si
  en esa hora otro proceso toma el número de la actualización cortada, el aviso dice «se está actualizando» hasta que
  pasa la hora. Si la lista no se puede borrar al final, sus blobs (publicados) siguen contando como viejos hasta la
  próxima instalación. Las pruebas del
  candado, del corte con un hijo de fondo vivo y del paso desde el instalador de antes están en
  `scripts/tests/guard-update-fixes.test.sh`.

## 12. El tope de sesiones con un archivo sin leer (`SessionCap.tla`)

`SessionFolders.tla` da la cuenta del tope por exacta. Este modelo chico (24/12, pedido #3416) mira la cuenta corta. Un
archivo de sesión que no se lee no cuenta para el tope ni para los nombres. `open` cuenta las que trabajan con su archivo
leído, más las anotadas en `opened.json` en los últimos 10 minutos. `Mode` separa main de antes del #3416 (con algo sin
leer no abre), el #3416 (abre si lo leído da lugar) y su arreglo de los nombres (también da por tomado el nombre de cada
renglón de `launched.json` que ninguna sesión leída explica, y mientras alguna no se lee no poda renglones viejos).

| Propiedad | antes del #3416 | #3416 | con el arreglo de los nombres |
|---|---|---|---|
| `NoStartOverCap`: ninguna apertura arranca en el tope | se cumple | **no** | **no** |
| `StartOverCapOnlyByUnread`: de más, a lo sumo una por cada sesión que trabaja sin que su archivo se lea | — | — | se cumple, con dos archivos rotos |
| `UniqueLiveNames`: dos vivas que abrió la coordinadora nunca se llaman igual | se cumple | **no** | se cumple, también pasadas las 24 h |

- **La de más**, pasos: se abre una sesión → su archivo deja de leerse → pasan los 10 minutos de `opened.json` → la
  cuenta no la ve y se abre otra. Queda una de más por cada sesión así, como dice el pedido: la cuenta puede quedar corta.
- **El nombre repetido sin el arreglo**, pasos: se abre «A» → su archivo deja de leerse → pasan los 10 minutos → `open`
  vuelve a dar «A».
- **Con el arreglo**, el nombre de una sesión sin leer queda tomado mientras su renglón siga en `launched.json`, y la
  poda no saca un renglón viejo mientras alguna sesión no se lee: la misma regla que sin poder leer las caídas. `close`
  poda sólo con todas las sesiones leídas.
- **Fuera del modelo:** las copias `<principal>--wt-<n>`, que sin `--reuse` también toman el nombre, y las sesiones
  abiertas a mano o por el freno de sesiones, que no dejan renglón en `launched.json`.

## 13. El permiso de una sesión de fondo, como cuadro (`PermissionRelay.tla`)

Modelo chico (26/12, épica 11). Una sesión de fondo pide un permiso y su gancho (`scripts/hooks/permission-relay.js`)
anota el renglón en la lista con un id nuevo y espera. La coordinadora lo muestra con `owner-next`. La persona contesta
«Sí, aprobar» o «No», cuando quiera, también tarde. Con «No», la coordinadora corre `owner-reject`. En cada vuelta el
gancho lee su renglón y mira su coordinadora. Después busca un «Sí» en la pestaña de ella y lo gasta. Sale con allow, con
deny, o muerto si Claude Code lo mata. Lo mata cuando la persona contesta en la ventana de la sesión o la sesión se
cierra. La coordinadora puede morir o ser relevada en cualquier paso, y la anterior puede seguir viva.

Las constantes separan el código de las fallas puestas a propósito: `Seal` (qué ata el click a su renglón: la pregunta
entera, con el id, o sin él), `AtomicSpend` (el gasto con `wx`), `Deadline` (el plazo) y `CheckCoord` (mirar la
coordinadora en cada vuelta). Los dos pedidos dicen lo mismo, de la misma sesión (`-hoy`) o de dos (`-dossesiones`): es
el caso más parecido posible.

| Propiedad | el código | la falla puesta a propósito |
|---|---|---|
| `ShownIsApproved`: un «Sí» aprueba sólo el pedido de su cuadro, y nada corre sin un «Sí» | se cumple, con el pedido repetido y con dos sesiones | **no**, sin el id en la pregunta (`-sinid`) o sin id ni sesión (`-solocuerpo`) |
| `OneUse`: un «Sí» se gasta una sola vez | se cumple; sin el id, también, por el gasto atómico; sin el gasto atómico, también, por el id | **no**, sin el id y sin gasto atómico |
| `LateClickNothing`: un «Sí» dado cuando su gancho ya no esperaba no aprueba nada | se cumple | **no**, sin el id: aprueba el pedido repetido |
| `NoForeverWait`: ninguna sesión queda esperando | se cumple | **no**, sin el plazo |
| `CoordGoneEnds`: si su coordinadora muere o la relevan, el gancho se niega sin esperar el plazo | se cumple | **no**, sin mirarla en cada vuelta |
| `NoNeverApproves`: un «No» nunca aprueba; el pedido marcado corre sólo con un «Sí» en su propio cuadro | se cumple | **no**, sin el id: corre con el «Sí» del anterior |
| `NoFalseNo`: si `owner-reject` dice que negó, el pedido no corrió ni corre | se cumple, también si la persona contesta en la ventana de la sesión | — |

- **Lo que ata el click al pedido es el id del renglón.** La pregunta lleva el id, la sesión, la huella y el pedido
  entero, y `buscarPermiso` la compara letra por letra. El id es nuevo en cada pedido: el mismo pedido repetido, o el de
  otra sesión, pide otro click. Sin el id, TLC encuentra el «Sí» de un pedido vencido aprobando el siguiente.
- **Un «Sí» se gasta una vez por dos razones**, cada una alcanza sola (`-sinid` y `-sinatomico`): la pregunta es de un
  solo renglón, y el gasto con `wx` falla si otro gancho ya lo gastó.
- **Un click tardío no aprueba nada**, tampoco el que se da en la pestaña de la coordinadora nueva después de un relevo.
  Sólo cuentan los de la pestaña que el gancho tomó al empezar, con su proceso vivo.
- **Si la coordinadora muere, cambia o se releva**, el gancho se niega en su vuelta siguiente, a los 2 segundos. Si la
  persona contesta en la ventana de la sesión, el gancho muere y el renglón se cierra; el «Sí» que dé después en la
  pestaña de la coordinadora no aprueba nada.
- **El «No» se confirma con el pedido todavía abierto.** `owner-reject` marca el renglón sólo con su gancho esperando, y
  con el candado de la lista. El gancho, con el «Sí» ya gastado, relee el renglón con ese candado al sacarlo: con el «No»,
  niega. Si el gancho ya decidió o terminó, `owner-reject` dice que el pedido ya no esperaba y pudo haber corrido, y lo
  anota así en gates.log (`ya-no-esperaba`). Con un «Sí» y un «No» al mismo cuadro, gana el que llega antes al renglón.
- **Fuera del modelo:** que el click sea de la persona (`validarEnClaude`); que nadie reescriba el renglón a mano (los
  frenos de escribir niegan la carpeta del estado), porque el gancho arma la pregunta desde el renglón; que el texto del
  cuadro sea el del pedido (`pedidoDe`, `huellaDe`); el tope del gancho en Claude Code (31 minutos), que el plazo de
  hasta 30 no alcanza; los errores dentro del gancho; y una coordinadora que vuelve a ser la designada después de un
  relevo. Los `.cfg` dan un solo «Sí» por recorrido: con dos (`MaxClicks = 2`) el recorrido pasa a millones de estados y
  no entra en la corrida de la noche.

## 14. El permiso de un solo uso de producción (`ProdApproval.tla`)

Una sesión pide una sentencia por la puerta de producción, la persona la aprueba con un click en el cuadro de la sesión
y la puerta la corre una vez (26/12, épica 11). El verificador del click (`scripts/production/session-approval.js`)
busca el click, mira que no tenga más de 10 minutos y lo gasta con la marca `usadas/<id>`, que el sistema crea de a una.
La puerta anota en `production.log` que empieza («start», con su corrida), corre la sentencia y anota su final con la
misma corrida. El cuadro siguiente para lo mismo, de cualquier sesión, avisa si una quedó sin su final: cuándo empezó,
si fue otra sesión, y que pudo haber corrido. Avisa y no frena: la persona lo comprueba y decide. Una consulta del
modelo es el servidor, la sentencia, el tope de filas y la forma: lo que entra en el código del cuadro, menos la sesión.

| Propiedad | se cumple | falla puesta a propósito (da su contraejemplo) |
|---|---|---|
| `NoDoubleUse`: un click hace correr la sentencia a lo sumo una vez, también con dos puertas a la vez | sí | `sin-candado`: gastar no es de a uno |
| `OnlyWhatWasApproved`: corre sólo la consulta y la sesión que el click aprobó, y nada sin click | sí | `sin-codigo`: el click no está atado a la consulta · `error-pasa`: «no pude verificar» deja correr |
| `NoStaleUse`: nada corre con un click de más de 10 minutos ni de antes de un reinicio | sí | `sin-vencer` · `sin-proceso`: no se mira el arranque |
| `SpentAccounted`: nadie vuelve a aprobar sin aviso una igual que pudo haber corrido, aunque la puerta muera o la máquina se reinicie | sí | `sin-aviso` · `solo-su-sesion`: avisa sólo de las de la misma sesión |
| `RunLogged`: toda sentencia que corrió tiene por lo menos su inicio en `production.log` | sí | `inicio-falla-pasa`: corre aunque no pudo anotar que empieza |

- **Las tres formas que cambian algo afuera** anotan igual: la consulta, el cambio de administración de Azure y el
  borrado de un grupo. Abrir el firewall ya anota la regla antes de abrirla, y bajar un servidor a no producción es local.
- **Si la puerta muere antes de anotar que empieza**, el click queda gastado y nada corrió: el cuadro siguiente es el de
  siempre.
- **Un final que no sabe si quedó es, para el modelo, una puerta muerta**: con un error que no es un «no» claro de la base o
  de Azure (tope, señal, red, un texto que no reconoce), la puerta no escribe la corrida en el final, y el cuadro
  siguiente avisa como si hubiera muerto (`Die`). Un «no» claro sí la cierra.
- **Un final deja atrás su corrida y las iguales que empezaron antes que ella**, no las que empezaron después: con dos a
  la vez, la que muere sigue avisando aunque la otra termine.
- **El click vale para la pregunta entera**, con su aviso o sin él: en el modelo, el cuadro y el click guardan si la
  pregunta avisaba, y la puerta sigue sólo si coincide con el aviso de ahora. Si el aviso cambió, pide otro click; nunca
  uno menos.
- **El aviso del código mira el servidor y la sentencia**, no el tope de filas ni la forma: avisa también entre ellos.
  El modelo es más fino; el código avisa de más, nunca de menos.
- **Fuera del modelo:** el cuadro del sistema de la Mac (la puerta desde la terminal, sin sesión); que el click sea de la
  persona (lo cuida `owner-approvals.js`); el catálogo que cambia entre el click y la consulta; tres clicks o más para la
  misma consulta (el modelo da dos).

## 16. La pestaña donde se completa (`SignatureTab.tla`)

La firma de un cambio de control tiene dos pestañas: la de la sesión que la pidió y la de la coordinadora, que muestra el
cuadro (T-2482). El modelo suma lo que `SignatureToday` no mira: en qué pestaña se dio el click y en cuál se completa,
Claude Code que niega el comando cuando el freno ya gastó el click, y un «No» de la persona después de un «Sí» sin usar.

| Propiedad | antes | con la regla |
|---|---|---|
| `NoApplyWithoutClick`: nada entra sin click | — | se cumple |
| `NoDoubleApply`: un click firma una sola vez, también si Claude Code negó el primer intento | — | se cumple |
| `OnlyWhereClicked`: se completa sólo en la pestaña donde se hizo el click | falla | se cumple |
| `NoStopsTheClick`: después de un «No», ningún click de antes firma | falla | se cumple |

Las demás firmas siguen con la regla de antes: el click de la coordinadora le sirve a la sesión que pidió la firma.

## Lo que este modelo no cubre

- **Que el click sea de la persona.** El modelo lo da por cierto: el gancho es el único que lo anota. Eso lo cuida
  `owner-approvals.js`, no el orden de los pasos.
- **El tiempo.** Los vencimientos (10 minutos, 1 hora, 90 minutos) son pasos que pueden pasar o no. Donde un
  vencimiento no puede pasar en la realidad, el modelo no lo deja: una reserva no vence mientras el pase espera
  lanzarse.
- **El pase extra, el lugar guardado (`next`), el turno de sesión, el segundo lugar al lado de una reserva sin lanzar y
  los topes que cambia la máquina** (`max_heavy_runs`) no están en el modelo del turno pesado. Tampoco el modo suspendido,
  en el que las pruebas y el pase corren sin turno: lo que «se cumple» del turno pesado vale sin él.
- **Una sesión con «arrancá» que puede tomar el turno lo toma antes de que venza**, para `GatesGetTurn`.
- **Lo que la coordinadora decide.** El modelo le deja dar turnos a mano en cualquier orden que el código permite, sin
  `--replace`.
- **En las sesiones:** los puestos fijos (`--slot`), las sesiones abiertas con `--cwd` y las interactivas. El candado
  de las aperturas es atómico en el modelo: se lo roba otra apertura sólo pasados 2 minutos, y una apertura tarda
  menos. `relaunch` mira la carpeta y lanza en un solo paso. El modelo supone que todos los archivos de sesión se leen: con
  uno ilegible, `open` y `relaunch` se niegan. Las horas del barrido (4 horas sin uso, main que avanza) son pasos que pueden pasar o no.
- **En el relevo:** las ventanas de milisegundos entre una guarda y su escritura (`grant`, `reserve`, el pase del relevo
  que publica su lugar después de decidir), el proceso reusado que hace ver viva a una coordinadora cerrada, y la sesión
  retomada con su mismo id, que vuelve a ser coordinadora. El «arrancá» de sesión, de hasta 8 horas, sobrevive al
  relevo: es su diseño.
- **En la cola:** los pedidos apilados sobre otra rama. En el repo del arnés la rama se borra al entrar y la plataforma pasa el
  de arriba a main; no hubo ninguno. Tampoco están el cuidador designado en otra máquina, el reencolado de un intento
  que falló, la pausa por firma del dueño, los borradores ni lo que el cuidador arregla solo (traer main, relanzar un
  rojo que la CI no explica).
- **En el tablero:** una sola ficha y una sola clave. Tampoco están el pase y la suelta de la coordinadora (`take
  --replace`), los hechos de la oficina que mueven filas, el tope de las notas con su historial, ni `save` y `restore`.
  El tiempo no está: el plazo de 23 horas de la cola y el de 24 del sitio son pasos que no ocurren. La lectura del hijo y
  su escritura son un solo paso, porque en ese hueco el choque ya protege. Tampoco está la caída al tablero local: si el
  sitio dice que no tiene tablero o disco, la máquina escribe en su tablero local con su contador, quieto desde la
  migración, y un T-n puede repetir uno del sitio. Quedó para mirar en T-1533.
- **En la actualización:** que Claude Code lea la lista de ganchos una sola vez por sesión; no está comprobado. Tampoco
  están los ganchos que la versión 2 renombra o saca, hasta que el aplicador reescribe la configuración. Faltan los
  guiones de shell que se leen por nombre mientras corren, y las rutas armadas desde `~/.claude/tycon-harness`, que no
  quedan fijas con enlaces. Una mezcla de versiones cuenta siempre como falla. En la realidad, un error dentro del freno
  frena y uno al cargar deja pasar. Faltan también el hueco de un milisegundo del enlace en Windows, un clon con el
  candado de git tomado y un corte de luz a mitad del cambio. Las ventanas de tiempo son pasos que pueden pasar o no.

## Cómo correrlo

TLC 1.8.0, de la página de versiones del proyecto TLA+ (tlaplus). Archivo `tla2tools.jar`, sha256
`23fd7a13617b05a86f2ed3de0d86776968fa1f4096bbff2f5db98190728d091d`, en `~/.tycon/tools/`. Pide Java 11 o más. La
versión 1.8.0 se vuelve a publicar con el mismo nombre: el 16/12 bajó con sha256
`b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7`, y con ella se corrieron los de `SessionFolders`. En un Mac con chip de
Apple hace falta un Java para ese chip: uno para Intel no arranca sin Rosetta.

```bash
docs/signature-model/run.sh            # todos los chequeos, unos minutos
docs/signature-model/run.sh HeavyTurn  # sólo los de un modelo
```

`run.sh` corre también con TLC 1.7.4, que no conoce la opción que evita el rastro del contraejemplo: con esa versión no
la pasa, y el rastro queda en la carpeta temporal, que se borra.

## Cuándo se corren solos

- **De noche**, con las demás suites: `scripts/tests/signature-model.test.sh` corre `run.sh` entero y sale en rojo si
  un chequeo no da lo que espera. Si la máquina no tiene el jar en `~/.tycon/tools/`, baja TLC 1.7.4, que no se vuelve a
  publicar, y comprueba su sha256 (`936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`). Sin Java o sin
  red, sale «no medido». El portón de cada historia la corre sólo si el cambio toca esta carpeta.
- **En cada pedido**, un aviso: `modeled-files.json` dice qué archivos del código describe cada modelo. Si el pedido
  toca uno, la CI pública avisa «tiene modelo: ¿sigue valiendo?» (`scripts/ci/modeled-files.js`). Avisa y nunca frena:
  el modelo no lee el código, y sólo una persona o un agente puede decir si lo que cambió lo deja viejo. Un modelo nuevo
  suma ahí sus archivos.

Cada `.cfg` revisa una sola propiedad, y su primera línea dice qué salida espera y por qué. TLC sale 0 sin
contraejemplo, 12 con una propiedad rota y 13 con una de liveness rota. `run.sh` compara cada salida con la esperada y
sale 0 si todas coinciden. Las salidas completas, con la traza de cada contraejemplo, quedan en
`$TMPDIR/signature-model/`.

Los `.cfg` que esperan 0 y sólo difieren en la invariante recorren los mismos estados: `run.sh` los recorre una vez, con
todas sus invariantes juntas, y da igual un renglón por cada uno. Si juntos no dan 0, lo dice y corre cada uno solo. Una
invariante nueva sobre un recorrido que ya está no agrega tiempo; una combinación nueva de constantes, sí.

Cuando un modelo tiene partes intercambiables (dos sesiones, dos consultas, dos puertas), su `.cfg` puede llevar
`SYMMETRY Symmetry`: TLC recorre uno solo de los estados que son iguales salvo los nombres. `ProdApproval` baja así de 9,7
a 1,5 millones de estados. Vale sólo para las invariantes, nunca para una propiedad de liveness, y sólo si ningún paso
mira cuál es cuál. Los `.cfg` con una falla puesta a propósito de esos mismos chequeos también la llevan: así se ve que,
con la simetría, cada uno sigue encontrando la suya.
