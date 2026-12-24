# El modelo de la máquina de firmas (épica 11)

El dueño pidió un modelo formal de cómo viaja una firma, para encontrar dónde se pierde un click. Los modelos están en
esta carpeta, escritos en TLA+, y los revisa TLC, que recorre todos los órdenes posibles de los pasos. La primera
versión (T-1278, 15/12) encontró siete fallas (T-1315 a T-1321), todas cerradas en main. Esta versión (16/12) pone el
modelo al día con main y suma el carril y el turno pesado. El quinto modelo (T-1341, 16/12) sale de las firmas: modela
las sesiones de fondo y sus copias de trabajo. El sexto y el séptimo (T-1398, 16/12) modelan el relevo de la
coordinadora: la designación con sus firmas y tareas, y la cola de pedidos con el cuidador. El octavo (T-1430, 17/12)
modela el tablero de pendientes con dos máquinas y el sitio, y el noveno (T-1431, 17/12), la actualización del arnés
con sesiones vivas. Dos modelos chicos (24/12) miran una pregunta cada uno: la actualización cortada (#3422) y el tope de
sesiones con un archivo sin leer (#3416).

## Lo que salió, en corto

- **Ningún camino aplica algo sin click.** Se cumple en los cuatro modelos.
- **Con la sesión viva, todo click perdido termina avisado**, en el camino viejo y en el nuevo. Los arreglos de main
  avisan el click perdido en vez de impedirlo, y alcanza.
- **Si la sesión se cierra a mitad de camino, quedan dos clicks sin aviso**, uno en cada camino (T-1344, T-1345). En el
  camino nuevo, un «Sí» puede aplicarse dos veces si el gancho murió después del efecto, pero eso está avisado (T-1346).
- **El carril encuentra T-1335 en tres pasos**, con el modo suspendido que rige hoy. Lo arregla que owner-next mande
  al dueño todo lo que pasa el tope. Mover sólo el orden del control no alcanza.
- **El turno pesado nunca pasa de lo permitido sin relevo.** En el hueco del relevo, sí (T-1348). Además, un pase en la
  fila puede esperar para siempre, porque el «arrancá» no sigue el orden de la fila (T-1349). Con el «arrancá» en orden,
  el pase siempre llega. Con el arreglo de T-1348 (#2931), el hueco del relevo ya no deja pasar nada.
- **Relanzar una sesión parada no mira el tope ni el nombre** (T-1379, T-1378). Con el barrido borrando la copia de una
  parada (T-1380), dos sesiones vivas terminan con el mismo nombre en la misma carpeta. `open` solo cumple todo.
- **En el relevo nunca firman dos coordinadoras**, y una firma delegada la hace siempre la coordinadora a la que se le
  dio la fila. Lo que se pierde es lo que la vieja sabía: el aviso del cuidador sobre un pedido traspasado en rojo
  (T-1402) y la tarea con prioridad que eligió el dueño (T-1403). Los dos arreglos entran con el #2949.
- **En el tablero de pendientes, el número T-n no se repite**, y un alta cortada no deja dos fichas. Lo que falla es que
  la escritura arma lo que vio con una segunda lectura: dos tomas a la vez quedan con dos dueños, una toma vieja reabre
  una ficha cerrada, y una nota cae sobre una cerrada o pisa otra (T-1536). Sin red, un cierre dice «cerrado» y puede chocar
  en la cola sin que nadie lo vea (T-1537). Dos altas de la misma clave a la vez dejan dos fichas (T-1532).
- **Una actualización con carpetas o con git deja un freno sin archivo por un instante**, y la herramienta pasa sin
  anotarlo (T-1534). Una sesión que arranca en ese instante repara el cambio sin candado y lo pisa (T-1535). La copia fija
  queda con la lista vieja (T-1530), y una pregunta cambiada no se avisa (T-1531). Un click viejo nunca firma.
- **Una actualización cortada en el cambio de carpetas marcaba como fallida a la versión sana.** Con el #3422 no pasa,
  tampoco con dos arranques a la vez, otro corte en el medio o una vuelta atrás de la persona.
- **Con un archivo de sesión sin leer, se abre una de más por cada sesión así** (#3416), y su nombre se vuelve a dar
  sin el arreglo de los nombres. Con el arreglo, no se repite, tampoco pasadas las 24 h.

## 1. El camino viejo, con los avisos de main (`SignatureToday.tla`)

1. El freno niega el comando y arma el cuadro con su sello.
2. El dueño contesta «Sí, aprobar». El gancho del click lo anota como **libre**.
3. La sesión repite el comando. El freno **vence** el pedido anterior sin usar y le devuelve su click, una sola vez.
   Después gasta un click libre de la huella vigente y escribe el **pedido**.
4. El guion de la firma consume el pedido y escribe la constancia.

La constante `Notices` separa el 15/12 (`FALSE`) de main (`TRUE`). Con `TRUE`, el modelo hace lo de #2916:

- **H1 y H2 (T-1315, T-1316):** el click que se gasta por segunda vez queda anotado en `perdidos/<sesión>.jsonl`. El
  freno lo dice en su próxima respuesta deny o ask a esa sesión. Un pedido pisado por un agente de fondo devuelve su
  click.
- **H3 (T-1317):** cuando la sesión repite con un click de una pregunta que cambió, el freno contesta «lo que se mostró
  cambió», y la sesión se lo dice a la persona.
- **H4 (T-1318):** owner-next, al borrar el renglón de una sesión cerrada, dice sus clicks **sin usar**.

| Propiedad | 15/12 | main |
|---|---|---|
| `NoApplyWithoutClick`: nada entra sin click | se cumple | se cumple |
| `NoDoubleApply`: una firma no se aplica dos veces | se cumple | se cumple |
| `LostClickRecorded`: un click gastado sin efecto queda anotado | — | se cumple |
| `LostClickTold`, con la sesión viva: todo click perdido termina dicho a la persona | **no** (H3: cuadro → click → cambia lo pedido) | se cumple |
| `LostClickTold`, la sesión se puede cerrar | **no** | **no** (H6) |
| `ClosedSpentClickKnown`: el click gastado de una sesión cerrada queda dicho | **no** | **no** (H5) |

**Lo nuevo (T-1344):**

- **H5.** Pasos: cuadro → click → la sesión repite → se cierra. El freno ya gastó el click y escribió el pedido, pero
  el guion no llegó a consumirlo. Pasa también si otro freno niega el comando y después la sesión se cierra. owner-next
  busca sólo los clicks sin usar, y éste está gastado.
- **H6.** El click perdido queda anotado, pero el aviso sale sólo en la próxima respuesta del freno a esa sesión. Si la
  sesión se cierra antes, no sale nunca.

## 2. El camino nuevo, con la parte D de main (`DecisionPath.tla`)

`owner-decisions.js`: la sesión **pide** la decisión y el cuadro lleva su código. Al click, el gancho la marca
**tomada** y corre el guion. El guion pasa el pase, hace su efecto, y el gancho la marca **aplicada**. Con «No»,
**negada**. Nadie repite el comando.

`PartD = TRUE` es main. D2, D3 y D4 quedaron como las pidió el modelo. D1 cambió en dos cosas, y el modelo las sigue:

- La toma sin gancho vivo **vence cuando alguien la mira**: el pedido, `status` o el click siguiente. No vence sola.
- Si el guion ya había pasado el pase, la decisión queda **fallida** con «no sé si se aplicó», y no vuelve a pendiente.

| Propiedad | antes de D | main |
|---|---|---|
| `NoApplyWithoutClick` | se cumple | se cumple |
| `NoSilentLostClick`: un «Sí» nunca queda colgado en silencio | **no** (N1, N2) | se cumple, contando la toma sin gancho como «por vencer»: si nadie la mira, no (N5) |
| `NoFalseNotice`: ningún aviso dice «no se aplicó» sobre algo aplicado | **no** (N3) | se cumple |
| `ClickEndsResolved`, con la sesión viva: todo «Sí» termina aplicado o avisado | **no** (N1) | se cumple |
| `ClickEndsResolved`, la sesión se puede cerrar | **no** | **no** (N5) |
| `NoDoubleApply` | se cumple | **no** (N6, avisado) |

**Lo nuevo:**

- **N5 (T-1345).** El gancho muere y la sesión que pidió se cierra. Nadie mira la toma, y queda tomada para siempre: la
  persona no recibe aviso de que su «Sí» no aplicó nada. Pasos: pedir → «Sí» → muere el gancho → se cierra la sesión.
  El click siguiente al mismo cuadro también vencería la toma, pero el cuadro ya está contestado: el modelo no cuenta
  con él.
- **N6 (T-1346).** El guion hizo su efecto y el gancho muere antes de marcar «aplicada». La decisión queda fallida con
  «no sé si se aplicó». Si se pide de nuevo (D4), un segundo «Sí» aplica otra vez. El aviso ya dice «mirá su efecto
  antes de pedirla de nuevo»: falta decidir si alcanza.

## 3. El carril (`SignatureLane.tla`)

1. La sesión pide el carril (`marker.js adhoc set`). El freno lo niega y anota el renglón.
2. owner-next lo da a la coordinadora como **delegable** («firmala vos»), o como **cuadro** al dueño.
3. La coordinadora corre el comando con `--for-session`, o el dueño hace click.
4. `exigir()` firma y **cierra el renglón**. Después, el guion declara el carril, salvo que su último control lo
   niegue: «pasar el tope lo aprueba sólo el click de la persona, nunca la delegación».

`adhoc-lane:sobre-cupo` es una firma de sólo click del dueño, y la delegación no la acepta. Con el **modo suspendido**
(`Suspended`, el que rige hoy), el freno consulta la delegación también para ésas, y la acepta: así pasó T-1335. Sin el
modo suspendido no pasa. Hay dos arreglos posibles, que se prenden por separado: `FixRouting` (owner-next manda al dueño lo que el guion no acepta por delegación) y `FixOrder`
(el control del guion corre antes de cerrar el renglón).

| Propiedad | hoy | con `FixRouting` | sólo `FixOrder` |
|---|---|---|---|
| `NoRowVanishes`: ningún renglón desaparece sin decisión | **no** (T-1335) | se cumple | se cumple |
| `OwnerNextAgrees`: lo que owner-next da como delegable, el guion lo acepta | **no** | se cumple | — |
| `OverCapOnlyByClick`: pasar el tope entra sólo por click | se cumple | se cumple | — |
| `RowReachesOwner`: toda firma que el freno pide al dueño le llega como cuadro | — | se cumple | **no** |

- **T-1335**, pasos: pedido sobre el tope → owner-next lo da como delegable → la coordinadora lo corre. `exigir()`
  cierra el renglón y el guion no declara nada. owner-next mide el sobre cupo «sin el tope» (T-1287), y no mira que el
  guion nunca acepta la delegación en esa firma.
- **Sólo `FixOrder`**: el renglón queda, pero owner-next lo vuelve a dar como delegable. La coordinadora gira y la firma
  nunca le llega al dueño.
- **Que `exigir()` cierre el renglón antes del control del guion** vale para cualquier guion que niegue algo después:
  T-1343.

## 4. El turno pesado y su reserva (`HeavyTurn.tla`)

Hay dos lugares para las ejecuciones grandes de pruebas. El segundo se da con la memoria libre en el piso o arriba (40 %
de fábrica). Con coordinadora viva, quien recibió un «no» queda en la fila y toma el turno sólo con el «arrancá». El pase
va con la reserva, que owner-wait le da a la primera de la fila sólo con el turno libre del todo. `reserve` se niega
mientras corre una ejecución grande. Ninguna ejecución grande va al lado de un pase.

| Propiedad | hoy | con el «arrancá» en orden |
|---|---|---|
| `AtMostTwo` y `NoRunBesidePass`, sin relevo | se cumplen | — |
| `AtMostTwo`, con relevo: nunca más de dos | **no** (T1) | — |
| `NoRunBesidePass`, con relevo: nada al lado de un pase | **no** (T1) | — |
| Las dos de arriba, con el arreglo de T-1348 (#2931, `RelayTakes`) | se cumplen | — |
| `NoRunBesidePass`, pase ágil de más de 90 min | **no** (T3) | — |
| `GatesGetTurn`: ningún portón espera para siempre | **no** (T4) | — |
| `PassGetsTurn`: el pase no espera para siempre | **no** (T2) | se cumple, también con relevo |

- **T1 (T-1348).** En el hueco del relevo (la coordinadora vieja cerrada, la nueva sin designar), `take` deja correr
  sin tomar ni publicar lugar. Pasos: dos portones corriendo → relevo → arranca un tercero. O: un portón corriendo →
  relevo → el pase arranca a su lado. Lo que arrancó en el hueco no tiene lugar publicado, y la coordinadora nueva lo ve
  libre.
- **T2 (T-1349).** `grant` no mira el orden de la fila. Si la coordinadora sigue dando el «arrancá» a portones que
  llegaron después, las ejecuciones se solapan y el turno nunca queda libre del todo. La reserva del pase nunca sale.
  TLC lo encuentra con dos portones que se turnan.
- **T3 (ficha en la cola de la máquina, clave `modelo-turno-pase-largo`).** La reserva vence a los 90 minutos de puesta,
  no de lanzado el pase. El marcador del pase deja de frenar a la hora. Un pase ágil que termina más de 90 minutos
  después de su reserva queda sin freno, y una ejecución grande arranca a su lado. Son topes contra lo colgado: falta
  decidir si alcanzan.
- **T4 (ficha en la cola de la máquina, clave `modelo-turno-porton-sin-turno`).** Un portón con «arrancá» puede no
  tomarlo porque la memoria bajó del piso. Su «arrancá» vence, sale de la fila y vuelve atrás. Si la memoria sube y baja
  justo así, el portón espera para siempre. Es menor: hace falta que la memoria acompañe en contra todas las veces.
- **Dos corridas con la memoria en 50 % o más** es lo que el diseño permite: el piso es 40 %, y se mide una sola vez, al
  dar el segundo lugar. El modelo lo cumple.

## 5. Las sesiones y sus copias (`SessionFolders.tla`)

`coordination.js open --repo` toma un nombre libre y abre la sesión en su copia `<principal>--wt-<nombre>`, en la rama
`wt/<nombre>`, sólo debajo del tope. Libre quiere decir: ninguna sesión viva con ese nombre, y ni copia ni rama con él.
Una sesión parada (`stop`, o cerrada por Claude Code por quieta) no deja archivo de sesión, y vuelve con `relaunch --id`.
`close` cierra una quieta o parada con su rama en main, o viva con su pedido traspasado al cuidador. La copia no la
borra `close`: la borra el barrido (`worktree-sweep.js`) cuando está limpia, con la punta en main, 4 horas sin uso y
sin una sesión **viva** adentro.

`RelaunchChecks` es el arreglo de `relaunch`: mirar el tope, el nombre, que la carpeta siga y que no se haya vuelto a
crear después de abrirse la sesión, antes de lanzar. `SweepSparesStopped` es el del barrido: saltear la copia de una
sesión parada en las últimas 72 horas. Pasado eso la parada queda vieja (`stale`): se puede retomar, pero el barrido ya
no cuida su copia. Por eso `StoppedKeepsFolder` habla de la parada reciente, y `relaunch` tiene que mirar la carpeta:
la de una vieja pudo borrarse y rehacerse para otra sesión con el mismo nombre. Sin ese último chequeo, TLC encuentra
el caso. Los dos arreglos entraron con T-1378, T-1379 y T-1380 (16/12); en los `.cfg` «hoy» siguen en `FALSE`, para
mostrar lo que pasaba antes.

| Propiedad | hoy | con el arreglo |
|---|---|---|
| `UniqueLiveNames`: dos sesiones vivas nunca se llaman igual | **no** (S1) | se cumple |
| `NoStartOverCap`: ninguna sesión arranca con la máquina en el tope | **no** (S2) | se cumple |
| `StoppedKeepsFolder`: una sesión parada en las últimas 72 h conserva su copia | **no** (S3) | se cumple, con los dos arreglos |
| `RelaunchKeepsFolder`: la relanzada vuelve a su copia, no a una borrada ni a la rehecha para otra | **no** (S3) | se cumple, con los dos arreglos |
| `NoForeverOrphan`: una copia sin sesión termina borrada | **no** (S4, avisado) | igual |

- **S1 (T-1378).** Pasos: `open a` → `stop a` → el barrido borra `--wt-a` y `wt/a` → `open` sin nombre toma «a» y
  rehace la copia → `relaunch` de la vieja «a». Dos sesiones vivas llamadas «a», en la misma carpeta y la misma rama.
  Con `claude respawn`, `relaunch` mira sólo que no haya una viva con su mismo id de fondo.
- **S2 (T-1379).** Con tope 1: `open a` → `stop a` → `open b` → `relaunch a`. Quedan dos trabajando. `relaunch` no
  llama a `capCheck`, y el freno del tope deja pasar `claude respawn`.
- **S3 (T-1380).** `open a` → `stop a` → el barrido borra la copia. El barrido protege la carpeta de una sesión viva, y
  una parada no lo es. La coordinadora igual la ofrece para `relaunch`.
- **S4 (sin ficha).** Una copia cuyo pedido se cerró sin entrar a main no se borra nunca, y su nombre queda tomado para
  siempre en `coordination.session_names`. El barrido la nombra una vez por día: está avisado, y la borra una persona.

Lo que el modelo cumple hoy: `open` nunca repite un nombre vivo, nunca pasa el tope, y nunca pisa una copia que existe.

## 6. El relevo de la coordinadora (`CoordinatorRelay.tla`)

La designación se lee de `gates.log`: la última, la confirmada y las que siguen en pie. Vigente es la confirmada o, sin
ella, la última. Nadie anota que una sesión se cerró: cada lector mira si su proceso vive. `designate-relay` por click,
con el rol en el perfil, anota la designación y su confirmación juntas, y reemplaza a la confirmada sin retirarla. Una
vigente cerrada se retira con `withdraw-relay --session`, que pide el click del dueño.

Las firmas delegables llevan el id de la coordinadora confirmada y viva al anotarse. owner-next se las da sólo a ella.
Si ya no es ella, o venció el plazo, pasan al dueño. La firma la decide el freno de la sesión que corre el comando: tiene
que ser la vigente confirmada. La tarea con prioridad lleva el id de la sesión en cuya pestaña contestó el dueño. La abre
o la descarta sólo la designada viva con ese id.

`TaskFollows` es el arreglo posible de R1: al designar una nueva, las tareas en espera pasan a ella.

| Propiedad | hoy | con `TaskFollows` |
|---|---|---|
| `OneSigner`: nunca firman dos sesiones por delegación | se cumple | — |
| `SameCoordinator`: la que firma es la misma que da turnos y abre tareas | se cumple | — |
| `SignedByCurrent`: una firma delegada la hace la coordinadora a la que se le dio la fila | se cumple | — |
| `PriorityFollowsRelay`: la tarea que eligió el dueño la puede abrir la coordinadora de ahora | **no** (R1) | se cumple |

- **R1 (T-1403).** Pasos: el dueño elige una tarea con prioridad en la pestaña de A → designa a B por click. La tarea
  sigue atada a A. Para B es «de otra coordinadora»: no frena `open`, y B sólo la puede descartar. Vence a las 12 horas.
  La guía lo dice, así que es una decisión para revisar: la elección del dueño se pierde en cada relevo.
  El arreglo entra con el #2949, tal como lo modela `TaskFollows`.
- **Las firmas a nombre de la vieja no pasan.** Una fila dada a A pasa al dueño si A se cierra o es reemplazada. El
  freno de A ya no la acepta como delegada.

## 7. La cola de pedidos y el cuidador (`PrQueue.tla`)

La sesión traspasa su pedido al cuidador (`pr-keeper.js hand-off`) y termina. El traspaso mira sólo que el latido del
cuidador esté fresco. El cuidador anota un aviso por problema nuevo, con la clave `<pedido>:<causa>@<punta>` en
`sent.json`. Sale una sola vez mientras el problema siga igual. El turno de la coordinadora lo entrega y lo borra en el
acto. Sin coordinadora confirmada y viva en tres vueltas seguidas, el cuidador termina. La coordinadora siguiente recibe
la línea para lanzarlo de nuevo. Las líneas de la foto (listo sin encolar, se cayó de la cola) se calculan en cada turno.

`ResendOnRelay` es el arreglo posible de Q1: al confirmar una coordinadora nueva, los avisos vigentes salen otra vez.

| Propiedad | hoy | con `ResendOnRelay` |
|---|---|---|
| `CurrentKnows`: con coordinadora viva, ella sabe el rojo vigente de un pedido traspasado | **no** (Q1) | se cumple |
| `RedGetsFixed`: un pedido traspasado en rojo no queda así para siempre | **no** (Q1) | se cumple |
| `DroppedComesBack`: un pedido que se cayó de la cola vuelve a ella | se cumple | — |

- **Q1 (T-1402).** Pasos: traspaso → la CI se pone en rojo → el cuidador anota el aviso → el turno de A lo entrega y lo
  borra → A se cierra → el dueño confirma a B. La clave sigue en `sent.json`, así que el aviso no vuelve. Ninguna línea
  de la foto dice un rojo fuera de la cola, y la sesión que lo traspasó ya terminó. Pasa igual si A compacta su
  conversación.
  El arreglo entra con el #2949, tal como lo modela `ResendOnRelay`.
- **El traspaso durante la cuenta del cuidador no pierde el pedido.** El cuidador puede aceptar un traspaso y terminar a
  los pocos minutos por falta de coordinadora. El rojo que llega en ese hueco espera en `notices/`, o se anota cuando la
  coordinadora nueva relanza el cuidador. El modelo lo cumple sin arreglo.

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
`bootstrap.js` de una sesión que arranca repara el diario sin el candado. El arranque siguiente, con el candado, adopta
lo que hay en `harness/`. Una firma tiene el cuadro armado por el código de antes y el click validado por el de después.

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

## 10. La actualización cortada (`HarnessCut.tla`)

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
- **El candado que reintenta (#3418)** no cambia ningún paso: tomar el candado sigue siendo un paso que pasa o no.

## 11. El tope de sesiones con un archivo sin leer (`SessionCap.tla`)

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

## Lo que este modelo no cubre

- **Que el click sea de la persona.** El modelo lo da por cierto: el gancho es el único que lo anota. Eso lo cuida
  `owner-approvals.js`, no el orden de los pasos.
- **El tiempo.** Los vencimientos (10 minutos, 1 hora, 90 minutos) son pasos que pueden pasar o no. Donde un
  vencimiento no puede pasar en la realidad, el modelo no lo deja: una reserva no vence mientras el pase espera
  lanzarse.
- **El pase extra, el lugar guardado (`next`), el turno de sesión y el segundo lugar al lado de una reserva sin
  lanzar** del turno pesado no están en el modelo. Tampoco el modo suspendido, en el que las pruebas y el pase corren
  sin turno: lo que «se cumple» del turno pesado vale sin él.
- **Una sesión con «arrancá» que puede tomar el turno lo toma antes de que venza** (justicia fuerte en el modelo).
- **Lo que la coordinadora decide.** El modelo le da al «arrancá» cualquier orden, porque el código lo permite.
- **En las sesiones:** los puestos fijos (`--slot`), las sesiones abiertas con `--cwd` y las interactivas. El candado
  de las aperturas es atómico en el modelo: se lo roba otra apertura sólo pasados 2 minutos, y una apertura tarda
  menos. Las horas del barrido (4 horas sin uso, main que avanza) son pasos que pueden pasar o no.
- **En el relevo:** las ventanas de milisegundos entre una guarda y su escritura (`grant`, `reserve`, el pase del relevo
  que publica su lugar después de decidir), el proceso reusado que hace ver viva a una coordinadora cerrada, y la sesión
  retomada con su mismo id, que vuelve a ser coordinadora. El «arrancá» de sesión, de hasta 8 horas, sobrevive al
  relevo: es su diseño. El pase ágil del relevo no está en el modelo del turno pesado: lo frena su lugar publicado.
- **En la cola:** los pedidos apilados sobre otra rama. En el repo del arnés la rama se borra al entrar y la plataforma pasa el
  de arriba a main; no hubo ninguno. Tampoco están el cuidador designado en otra máquina, el reencolado de un intento
  que falló ni la pausa por firma del dueño.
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
