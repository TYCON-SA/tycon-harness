---
description: El trabajo en curso de esta máquina dibujado como una oficina en 3D — una persona por sesión, con su estado, su hora de fin y sus pasos; desde la ventana de una sesión le podés escribir (nunca firma)
allowed-tools: Bash(node:*)
---

Abrile al usuario la oficina del trabajo en curso de esta máquina. **Este comando no limpia, no adopta ni corta nada.** Lo
único que la página puede hacer es que la persona le escriba a una sesión desde su ventana (abajo, «Escribirle a una
sesión»), y eso nunca firma ni aprueba.

**El programa**: `<arnés>/scripts/tools/office.js`, con `<arnés>` = `$TYCON_GUIDES_DIR` si está definida y, si no,
`~/.claude/tycon-harness` (en Windows, `$env:USERPROFILE\.claude\tycon-harness`; desde la terminal de Claude Code, que
en Windows es Git Bash, `~/.claude/tycon-harness` también sirve). Si el archivo no está, decí que el arnés instalado no
trae el comando todavía y que se actualiza con `/tycon-harness`. No corras nada más.

## Qué corro

`node <arnés>/scripts/tools/office.js --open < /dev/null`, una sola vez, **mirando el código de salida**:

| Código | Qué significa |
|---|---|
| 0 | la oficina quedó abierta en el navegador; la salida dice su dirección, o que ya estaba abierta |
| 1 | no pudo arrancar el proceso local: decilo con el motivo que imprimió |
| otro | el programa falló: mostrá el error tal cual |

**Qué abre.** Con la dirección del sitio en el perfil del equipo y la máquina aprobada, abre la pestaña «Oficinas» del sitio,
en la oficina de esta máquina. Sin sitio, con la máquina sin aprobar o si espera la aprobación, abre la página local;
mientras espera la aprobación, la salida lo dice en una línea con la huella, que quien mantiene compara para aprobarla.
`--local` abre siempre la página local; `/office-local` corre eso mismo.

## Qué le mostrás

Una línea: la dirección que imprimió y que la página se actualiza sola mientras esté abierta. Si dice «ya estaba
abierta», es la misma de antes. No resumas lo que dice la página: para eso está `/wip`.

## Cómo se actualiza

Mientras la página está abierta, un proceso local (uno solo por máquina, sólo en esta máquina y con un token) vigila
las carpetas del arnés y le manda cada cambio a la página por WebSocket: una sesión que cambia de paso, espera algo o
termina se ve sin volver a correr nada. No consulta nada cada tantos segundos; los pedidos de git, Azure DevOps y
GitHub se preguntan a lo sumo una vez por minuto. La página no le puede mandar órdenes al proceso; lo único que le manda
es un mensaje para una sesión, por su propia ruta (abajo). Sin la dirección del
sitio en el perfil, el proceso se cierra solo a los 2 minutos sin la página abierta y a las 8 horas; con ella vive con las
sesiones: se cierra a los 10 minutos sin ninguna y a las 12 horas. Cuando se cierra, la página dice «La oficina se cerró. Corré /office
otra vez para verla al día.» y deja la última foto.

## Qué trae la página

Los datos son los mismos de `/wip`, más las firmas pendientes y la sesión coordinadora. Cada sesión es una persona en
su escritorio (hasta diez, acomodados según cuántas haya; con más, primero las que trabajan, y las demás en las tarjetas
de abajo), con su nombre, su estado en palabras y su hora de fin. El estado sale de si la sesión trabaja, no de su paso:
«Trabajando», «Parada» o «Tu firma» cuando espera algo del dueño. La hora se calcula al entrar a cada paso y queda fija
hasta el próximo: sale en rojo si va más de 15 minutos tarde. El detalle dice además la hora que prometió la corrida al
arrancar. Una hora de fin que pasó no es un pronóstico: dice «se pasó de la hora» y desde cuándo no hay novedades; la del trabajo que cambió dice «sin hora: el trabajo cambió». Una sesión sin pipeline anota su hora con `marker.js doing --until HH:MM`, se compara con la primera que prometió, y un aviso se lo recuerda si no la tiene; con `--waiting-for` dice qué espera y desde cuándo, sin hora. «Corriendo pruebas» se dice sólo si la sesión tiene pruebas corriendo entre sus procesos; si no se puede saber, lo dice. Si el perfil del
equipo trae la dirección del sitio de la organización, el encabezado tiene «Abrir el sitio» y el cartel de la pared también
lo abre. Arriba de la etiqueta, una burbuja más chica dice lo que hace mientras tanto, si lo tocó en la última hora. Una
sesión sin pipeline dice su encargo, lo que está haciendo y su última acción, leídos sólo del principio y del final de su
conversación. Su título es lo que ella anotó que hace, o su último mensaje; el encargo se muestra como encargo. La tarjeta
y el panel al tocar a la persona dicen lo mismo.

Si la máquina está aprobada en el sitio de la organización, a su pestaña «Oficinas» viaja todo lo que muestra esta página:
el nombre de cada sesión, su título, su encargo, lo que está haciendo y su última acción, el tablero y las tablas, los
tokens, los mensajes entre sesiones (los avioncitos) y la conversación de cada sesión, que allá también se abre con «Ver
conversación». Cada texto viaja sin la carpeta personal ni las claves que se reconocen; los de la foto, cortados a 200
caracteres, y los mensajes de la conversación, enteros hasta 8000. De la última acción, sólo qué hizo y a qué hora, sin el
nombre del archivo. Del título de un trabajo de otro proyecto, en las tablas, viaja «Otro proyecto». La conversación sale
a lo sumo una vez por minuto por sesión y sólo a un sitio que la entiende, y el sitio la guarda sólo en memoria, nunca en
su disco. Lo ven las personas con rol en el sitio: con la regla de fábrica, quien mantiene ve todas las máquinas y cada
dev, las suyas. Una máquina sin aprobar no manda nada.

«Lo que te necesita», debajo de lo que te toca, junta lo que espera al dueño: las firmas de «Tu firma», los cuadros
abiertos de las sesiones, las sesiones que anotaron que te esperan (`marker.js doing --waiting-for` que te nombra) y lo
que te toca según el tablero. Cada cosa dice qué hace falta, dónde se contesta, por qué sólo vos (el riesgo de su ficha,
si la tiene) y la opción recomendada, si alguien la anotó con «recomiendo: …» en su texto; si no, lo dice. Sólo una
espera en texto se contesta ahí: la respuesta le llega a esa sesión como un mensaje de la oficina. Una firma o un cuadro
se contestan en el chat de su sesión, con el click, y lo del tablero, con la coordinadora. Si la sesión dejó de esperar,
la respuesta queda en el registro sin entregarse («ya estaba resuelto»); si cerró, no se manda a nadie. Esta parte es
sólo de la oficina local: no viaja al sitio.

Las tablas «Hoy» y «Pendientes» se arman solas de las mismas tarjetas que el kanban: nadie las escribe. Tienen una fila por
tema, con una línea de estado contada de las tarjetas, y al tocarla se abren sus trabajos. El tema de cada trabajo lo elige
una vez el modelo de la noche de la organización, de fondo y sólo con la página abierta: armar la foto no lo espera, y se le
manda sólo el título. Sin modelo, el tema sale de los títulos de los pedidos recientes. Si un tema quedó mal, se corrige con
`tema` en la fila del tablero. Cuánto gastó: `node scripts/tools/office/topics.js --report`.

Las historias en curso, en revisión o listas de tus proyectos (donde abriste una sesión o hiciste un commit propio en los
últimos 7 días) salen solas: en «Pendientes», bajo «De tus proyectos», una fila por proyecto, y en el kanban, en «Sin
sesión», las que no tienen una ejecución en esta máquina, plegadas en una sola línea «Historias de tus proyectos · N»
después de las demás tarjetas: se abre con un toque o el teclado y sigue abierta con cada foto nueva. Se leen de fondo, de la rama principal traída de cada repo, sin
red, sólo con la página abierta y a lo sumo cada media hora. Una historia que se programa en otra máquina dice «sin
asignar». No viajan al sitio de la organización. Leerlas a mano: `node scripts/tools/office/project-stories.js --refresh`.

La sala se dibuja con ritmo para no cargar la máquina: más rápido mientras la tocás, a un ritmo tranquilo si hay personas que se
mueven, muy de vez en cuando si nadie se mueve, y nada si no se ve.

La persona se mueve según su estado: teclea cuando trabaja, mira la pantalla cuando corre pruebas o revisores, se queda
quieta cuando está parada, espera reclinada cuando su story espera entrar a los repos, y señala cuando es la coordinadora.
Levanta la mano, con un aro naranja que titila en el piso, sólo cuando su pantalla está frenada esperándote: un cuadro de
permiso o una pregunta abiertos, el plan de su ejecución esperando que lo apruebes, o su ejecución terminada esperando el ok
para guardar. Una firma que se da en la terminal no la mueve: va como tarjeta a la columna «Tu firma» del kanban, y la
persona sigue sentada en su escritorio, con «Esperando» y un reloj de arena si la sesión anotó qué espera, o «Parada» si
no anotó nada. Al tocarla se abre su detalle, con
los pasos de su corrida. Si la corrida tiene un modo de trabajo, el detalle lo nombra, el avance cuenta sólo los pasos de
ese modo y los demás van tachados, con «salteado por el modo». Un paso que sumó una regla dice cuál, con «sumado: <regla>»,
y debajo de la lista va un renglón por regla. Abajo, los pendientes son un kanban de cinco columnas (Tu firma, En curso, Esperan entrar, Sin
sesión, Hechos), con lo que quedó a medio camino plegado debajo. El panel de la pared cuenta esas columnas y al tocarlo
las lista.

Los dos racks del fondo muestran la carga de la máquina: el más cercano al panel, la memoria en uso (la misma que decide
los turnos pesados); el otro, el procesador. Cada uno enciende, de abajo para arriba, las filas de su porcentaje: verde
por debajo de 60 %, ámbar hasta 84 % y rojo desde 85 %. Las encendidas titilan más rápido cuantas más sesiones trabajan.
Con el mouse encima, o al tocarlo, un rack dice su número («Memoria en uso: 62 %»). Un rack todo en gris claro es una
medida que no se pudo leer: no se inventa ni se muestra la anterior. Si corre una ejecución grande de pruebas, la etiqueta
suma un renglón por cada una: «Turno de tarea pesada: <sesión>, 120 suites».

## Escribirle a una sesión

En la ventana «Ver conversación» de una sesión de Claude, con la oficina viva, hay un campo y un botón «Mandar», con este
aviso: «Esto le llega como un mensaje tuyo. No firma ni aprueba nada.» Un avioncito cruza hasta su escritorio, la ventana
dice si se mandó, si lo recibió, y muestra su respuesta en «Con vos» (marcado «desde la oficina»). Toda sesión tiene «Con
vos»: lo que le escribiste en su pestaña o desde acá, con sus respuestas.

Le llega por un vigilante de fondo que cada sesión arma al arrancar y al cerrar cada turno (`office-inbox-watch.js`): la
despierta si está quieta, o lo lee al terminar el paso si está trabajando. La herramienta lo anota como aviso del sistema,
nunca como la persona, y la sesión lo comprueba con `office-message.js verify` antes de actuar. Al contestar, la sesión
empieza su último mensaje del turno citando lo que le escribiste («Me escribiste desde la oficina: …»), en un párrafo
aparte: en su pestaña, sobre todo en la extensión de VS Code, el aviso no se ve, y la ventana «Con vos» y el resumen de
VS Code muestran sólo ese último texto. Desde esa cita, nada de ese mensaje cuenta como lo que hace la
sesión: tu texto no aparece en su tarjeta ni viaja al sitio. Por eso **un mensaje de la
oficina nunca firma, aprueba ni contesta un cuadro**, ni siquiera un «aprobado»: la ventana avisa antes de mandarlo, y un
cuadro abierto sigue esperando tu click. Reciben las sesiones de terminal, las de fondo y las de la extensión de VS Code;
`claude -p` y el SDK no, porque esperan al vigilante para salir, y otro editor tampoco mientras no esté medido. Lo que no
se puede, la ventana lo dice: una sesión sin vigilante (abierta antes de
instalar, o en Windows, donde no está medido), una de Codex, un mensaje que no tomó nadie en 10 segundos («No le llegó», y
el texto vuelve al campo), cinco esperando, o la función apagada (`TYCON_OFFICE_MESSAGES=0`). Cada intento queda en
`<estado>/office/messages.jsonl`, con las claves tapadas; el sitio de la organización no recibe nada de esto.

La página no necesita internet: la librería 3D y la del WebSocket vienen con el arnés. Si el navegador no puede dibujar
en 3D, lo dice y abre la tabla. Con `--json` el programa imprime los datos, y con `--out <archivo>` escribe la foto fija
de antes, sin proceso.
