# El modelo de la máquina de firmas (épica 11)

El dueño pidió un modelo formal de cómo viaja una firma, para encontrar dónde se pierde un click. Los modelos están en
esta carpeta, escritos en TLA+, y los revisa TLC, que recorre todos los órdenes posibles de los pasos. La primera
versión (T-1278, 15/12) encontró siete fallas (T-1315 a T-1321), todas cerradas en main. Esta versión (16/12) pone el
modelo al día con main y suma el carril y el turno pesado. El quinto modelo (T-1341, 16/12) sale de las firmas: modela
las sesiones de fondo y sus copias de trabajo. El sexto y el séptimo (T-1398, 16/12) modelan el relevo de la
coordinadora: la designación con sus firmas y tareas, y la cola de pedidos con el cuidador.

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

## Cómo correrlo

TLC 1.8.0, de la página de versiones del proyecto TLA+ (tlaplus). Archivo `tla2tools.jar`, sha256
`23fd7a13617b05a86f2ed3de0d86776968fa1f4096bbff2f5db98190728d091d`, en `~/.tycon/tools/`. Pide Java 11 o más. La
versión 1.8.0 se vuelve a publicar con el mismo nombre: el 16/12 bajó con sha256
`b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7`, y con ella se corrieron los de `SessionFolders`. En un Mac con chip de
Apple hace falta un Java para ese chip: uno para Intel no arranca sin Rosetta.

```bash
docs/signature-model/run.sh            # los 64 chequeos, unos minutos
docs/signature-model/run.sh HeavyTurn  # sólo los de un modelo
```

Cada `.cfg` revisa una sola propiedad, y su primera línea dice qué salida espera y por qué. TLC sale 0 sin
contraejemplo, 12 con una propiedad rota y 13 con una de liveness rota. `run.sh` compara cada salida con la esperada y
sale 0 si todas coinciden. Las salidas completas, con la traza de cada contraejemplo, quedan en
`$TMPDIR/signature-model/`.
