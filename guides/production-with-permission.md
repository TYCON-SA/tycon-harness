# Producción con permiso

En inglés: [production-with-permission.en.md](production-with-permission.en.md).

**Cada consulta a una base de producción se aprueba de a una, y la contraseña no pasa por la
conversación.** Esta guía es para el dev que la usa, y para el que quiera entender por qué está.

## Por qué existe

Un permiso dado para una tarea no vale para la siguiente. Sin un freno, **el asistente puede seguir
consultando producción en el turno siguiente sin pedir permiso**, y hasta **abrir una regla de
firewall en el servidor de producción**. Que sean lecturas no cambia nada: una regla
—"cada sentencia se aprueba"— escrita en la memoria del asistente no alcanza.

Dos causas, y las dos se arreglan con lo mismo:

1. **La regla vivía en la memoria.** Un control que hay que acordarse de invocar es un control que
   no corre.
2. **La contraseña estaba a mano.** Con la llave disponible, ningún freno que lea el texto de un
   comando es una frontera: un script o una variable pasan por al lado.

## Cómo funciona, en una línea cada cosa

- **Una sola puerta**: `/opt/tycon/bin/tycon-prod-sql <host> '<sentencia>'`. Es lo único que consulta
  o cambia producción —un `select`, o un cambio como `alter database …`—, y **cada sentencia la aprueba una persona
  antes de que se lea la clave**. Desde tu terminal, la propia puerta abre un cuadro del sistema con el servidor y la
  sentencia. Pedida por una sesión de Claude Code (una sentencia o cualquier otra forma con cuadro), la puerta no abre ese cuadro: imprime la pregunta, la sesión te la
  muestra en su cuadro de opciones y tu click la aprueba, también desde el celular o la app. Siempre un solo cuadro por
  sentencia: Claude Code no pregunta además por la puerta.
- **Un freno** prohíbe todo otro camino a esa base: `sqlcmd` directo, `az sql`, una cadena de
  conexión (el servidor se reconoce en `Server`, `Data Source`, `Address`, `Network Address` y `Failover Partner`,
  también con las comillas o barras pegadas que el shell junta; si el servidor sale de una sustitución, de una variable
  o de unas llaves, `Server=$(…)`, se trata como producción, y una clave armada así, `$(…)=<servidor>`, frena con un
  servidor de producción), leer la clave del Llavero, escribir el catálogo, o
  invocar la puerta de cualquier forma que no sea la canónica. También mira adentro de los guiones que el comando corre, aunque ya
  estuvieran en el disco, y de lo que corren `npm run` y `make`. Nombrar la puerta para leerla o buscarla
  (`cat`, `grep`, `less`, `git log`) no es invocarla; con un programa que puede correrla sí lo es: `find -exec`,
  `rg --pre`, `sort --compress-program`, `git -c core.pager=…` o un subcomando de git que corre algo (`difftool`,
  `rebase --exec`, `grep -O`), `less +!…`, `awk`, `sed`, `open`, una variable delante del programa que no sea de
  idioma, zona o colores (`GIT_PAGER=<programa>`), `env -S` o `time -p` con la puerta, un `$( … )` que la corre
  (`echo "$(<puerta> …)"`), un `<( … )` o `>( … )`, o un tubo a algo que no es un lector (`| sh`, `| xargs`,
  `| python3`, `| awk`). Para leerla, `cat`, `head`, `grep` o `git show`; `sed` y `awk` no.
- **Un catálogo por proyecto** (`<repo>/.tycon/production.json`) dice qué servidores son de
  producción. **Lo que nadie declaró se trata como producción**, así que un servidor nuevo se frena
  hasta que alguien lo declare. La excepción son los nombres inventados de las pruebas y los ejemplos, que no
  pueden llegar a un servidor real: los que terminan en `.invalid`, `.example` o `.test`, y `example.com`,
  `example.net` y `example.org` con sus subdominios. Sin declarar, no cuentan como servidor, si el comando
  los escribe enteros (sin una barra ni otro servidor detrás de una coma) y todos los catálogos se pudieron leer. Si
  un catálogo los declara, vale lo declarado. La puerta no usa la excepción. La lista vive sólo en
  `scripts/production/production-index.js`.
- **El freno vive en la configuración administrada de root**, que es lo único que resiste a
  `disableAllHooks`, a otra sesión y a la herramienta Monitor. No tiene variable que lo apague.

## Emergencia: producción caída

Cuando producción está caída (por ejemplo, la base llegó a su tope y dejó de escribir), el camino es la misma puerta.
No hace falta el portal de Azure ni que alguien te dicte los comandos. Cada paso que toca producción lo aprueba **la
persona** que tiene que poder autorizar ese cambio en esa base: con su click en la sesión (también desde el celular), o
en el cuadro del sistema si corre la puerta desde su terminal.

1. **Probá la conexión**: `/opt/tycon/bin/tycon-prod-sql <host> 'select 1'`. En un Azure SQL, el mismo click de la
   sentencia cubre el firewall: si no deja entrar a esta máquina, la puerta abre su regla a nombre de la sesión y
   después corre la sentencia, una sola vez. La pregunta lo dice entero, con cuánto dura la regla.
2. **Si igual la rechaza el firewall** (error 40615, «is not allowed to access the server»; por ejemplo, la regla
   todavía no llegó al servidor), la puerta lo dice y da el comando: `/opt/tycon/bin/tycon-prod-sql --open-firewall
   <host>`. **Lo corre la sesión** y la persona lo aprueba con su click en la sesión. Abre la regla de esta máquina a
   nombre de esa sesión, y la regla se cierra sola cuando la sesión termina, o a las 8 h. Si el modo automático de
   Claude Code no deja correrlo, la sesión se lo dice a la persona en una línea, con el comando para su terminal: el
   mismo con `--session <id>`.
3. **Mirá el estado** por la puerta, no por `az`: el tamaño y el tope con
   `'select name, size/128 as mb, max_size/128 as max_mb from sys.database_files'`, y la edición y el nivel con
   `'select edition, service_objective from sys.database_service_objectives'`. Miden la base a la que entra la
   puerta: la `base` del servidor en su catálogo; si el catálogo no la declara, la puerta entra a `master` y lo que
   ves es `master`.
4. **Mitigá con una sentencia**, que la persona aprueba en el cuadro. Por ejemplo, subir el tope:
   `/opt/tycon/bin/tycon-prod-sql <host> 'alter database [<base>] modify (maxsize = 250 GB)'`. El nivel de servicio
   también se cambia así (`modify (service_objective = '…')`, con la comilla escapada como en el shell).
5. **Contale a la persona qué cambió** y anotalo en el incidente. La regla del firewall se cierra sola; si querés
   cerrarla ya: `--close-firewall <host>`.

## Cambios de administración en Azure: alertas, tamaño o plan

Lo que cambia un recurso de producción en Azure sin conectarse a la base —una alerta de espacio, el tamaño o el plan
de la base— también va por la puerta, con el mismo cuadro y anotado en `production.log`. Es **el mismo comando de
`az`, sin la palabra `az`**, con cada argumento como una palabra simple o entre comillas simples:

```bash
# una alerta de espacio al 80 % (el cuadro muestra el comando entero; la persona lo aprueba)
/opt/tycon/bin/tycon-prod-sql --azure monitor metrics alert create -n espacio-80 -g <grupo> --scopes <id del recurso de la base> --condition 'avg storage_percent > 80'

# las lecturas no cambian nada: corren sin cuadro, y quedan anotadas igual
/opt/tycon/bin/tycon-prod-sql --azure monitor metrics alert list -g <grupo>
```

- **Con cuadro**: `monitor metrics alert create|update|delete`, `sql db update` y `sql elastic-pool update`.
- **Sin cuadro, sólo lectura**: `monitor metrics alert list|show`, `monitor metrics list|list-definitions`,
  `sql db list|show|list-usages|list-editions`, `sql server list|show` y `sql elastic-pool list|show`.
- **La regla de firewall** no va por acá: la de esta máquina es `--open-firewall <host>`.
- **Lo demás no tiene camino aprobado** (borrar una base o un servidor, cambiar un candado, otra regla de firewall):
  el freno lo dice, y el asistente le deja el comando a la persona para que lo corra en su terminal, diciéndole qué
  hace. No se disfraza ni se parte para que pase.
- **Un argumento con `@` al principio o después de un `=`** (`@ruta`, `--name=@ruta`, `--set clave=@ruta`) no pasa:
  `az` leería el contenido de un archivo, y ni el cuadro ni la persona lo ven. Tampoco
  `--debug` ni `--verbose`: `az` imprimiría los pedidos con sus encabezados, y la credencial llegaría a la conversación.

Cuando el freno corta un comando de `az` con camino, el mensaje trae el mismo comando por la puerta, listo para correr.

Lo que se frena igual, aun en una emergencia: `sqlcmd` directo, `az sql …` contra un servidor de producción (también
las lecturas, como `az sql db list`; el freno dice qué consulta usar en su lugar) y la regla de firewall creada con
`az`. Todas las formas de la puerta, sin tocar producción: `/opt/tycon/bin/tycon-prod-sql --help`.

## Instalarlo (una vez por máquina, sólo quien toca producción)

```bash
open ~/.claude/tycon-harness/scripts/production/install-guard.command
```

Pide tu contraseña del Mac una vez y cierra la caché al terminar. **Los hooks nuevos quedan activos
en la sesión SIGUIENTE** de Claude Code.

El orden al sumar a alguien es **primero el freno, después la clave**: una máquina con la clave y
sin el freno es el estado peligroso (y el aviso de arranque lo grita).

### Sólo en una Mac: en Windows no se instala

**Producción se toca sólo desde una Mac con el freno instalado.** El freno y la puerta usan piezas de macOS: la
contraseña de administrador de la Mac, el Llavero y los cuadros del sistema. En Windows no se instalan, tampoco por WSL.

- **Con Claude Code en Windows, el freno no corre**: lo registra su instalador y nadie más. Nada frena ahí una consulta a
  producción, y la puerta no existe.
- **Con Codex en Windows, corre sin protección**: se puede editar y, si se cuelga, el comando corre. No lo cuentes
  como una barrera.
- **No cargues una clave de producción en una máquina con Windows.** Es el estado peligroso de arriba: la clave sin el
  freno.
- El control del catálogo (`.tycon/production.json`) sí corre en Windows, en cada commit.

Por eso `install-guard.test.sh` no corre en la CI de Windows, y tampoco `prod-firewall.test.sh` ni
`prod-firewall-deleted-server.test.sh`, que miden sólo la puerta: están declaradas con su motivo en `NOT_ON_WINDOWS`, en
`scripts/ci/windows-pr.js`. Las suites de la puerta que además miden el freno solo corren en Windows con esos casos, y
los de la puerta dicen que ahí no se miden.

### Actualizarlo sin contraseña (si la organización lo eligió)

De fábrica, cada actualización del freno pide tu contraseña. Si la organización eligió en el sitio «solo, desde la
versión publicada» (`guard.update: auto`), podés instalar UNA vez, con tu contraseña, un permiso de `sudo` acotado:

```bash
sudo bash ~/.tycon/harness/scripts/production/install-guard.sh --allow-auto-update
```

Qué habilita: correr como root, sin contraseña, un solo guion y sin argumentos, `sudo -n
/opt/tycon/setup/update-guard.sh`. El guion instala la versión publicada del freno, verificada contra GitHub. Sólo
avanza, nunca vuelve atrás. No fija un origen nuevo, y sin red no hace nada. Una versión que trae otro instalador, un
origen que cambió (aunque sea una mudanza oficial) o una versión bajada con enlaces simbólicos no se instalan solos:
piden tu contraseña. Cada actualización queda en
`/opt/tycon/production/update-log.jsonl`, y el aviso de arranque muestra la última. Se niega si tu máquina no tiene el
permiso, o si el perfil del equipo de tu máquina dice «con la contraseña»: tocar ese perfil sólo puede apagarlo, nunca
prenderlo.

**Quién la lanza.** Al abrir una sesión, un gancho de arranque mira si hay una versión publicada más nueva que la
instalada. Si la hay, y la máquina tiene el permiso y la organización eligió «solo», lanza `sudo -n
/opt/tycon/setup/update-guard.sh` como proceso aparte: no lo espera ni traba el arranque. No lo vuelve a lanzar para una
versión que ya falló, hasta que se publique otra. La excepción es una falla del servidor de versiones que se arregla
sola esperando: el tope de consultas, la red caída, o el servidor caído o saturado. Ésa la vuelve a lanzar a la hora
que dio el servidor, o 30 minutos después de la falla o del último reintento, hasta 3 veces. Mientras tanto el aviso de arranque dice
que no hace falta nada.

**Antes de reemplazar nada, ensaya el freno nuevo.** El instalador arma en una carpeta temporal la misma disposición de
`/opt/tycon`, desde la copia verificada, y corre ahí el freno nuevo con tu usuario, sin tus variables ni tus catálogos:
un comando común (`ls`) tiene que pasar y uno de base (`sqlcmd`) tiene que frenar. Si no, no toca `/opt/tycon` y anota
por qué. El temporal se borra siempre. Lo que el ensayo no prueba: el lanzador del freno (`node-shim.sh`), la puerta
(`tycon-prod-sql`) y el intérprete (`node-official.json`), que van por rutas fijas de `/opt/tycon`. Por eso una versión
que cambia cualquiera de ellos, o el instalador, no se instala sola: anota la falla y pide tu contraseña.

**Si falla, sigue andando el de antes.** Cada intento que sale con error, por el camino que sea, deja en
`/opt/tycon/production/update-log.jsonl` un renglón con la versión que intentó, el motivo y la hora. El aviso de arranque
dice qué versión sigue andando, cuál falló y por qué, y trae el comando con tu contraseña:

```bash
sudo bash ~/.tycon/harness/scripts/production/install-guard.sh
```

Es la salida también si el ensayo frenó de más. Mientras tanto el freno viejo decide como antes. Si el freno quedó viejo
y no hay falla anotada, el aviso dice si se está actualizando (otra actualización en curso, o una versión publicada hace
menos de un día) o da el comando.

**Cómo se enciende en una organización.** Primero, un pedido al repo del perfil del equipo con `guard.update: auto`,
que aprueba el dueño. Después, cada máquina de producción corre una vez, con su contraseña, el
`install-guard.sh --allow-auto-update` de arriba. Para saber qué le falta a tu máquina,
`node ~/.tycon/harness/scripts/tools/prepare-machine.js` lo dice, con el comando, y no lo corre.

Lo que cuesta, dicho antes:

- **Cualquier programa que corra con tu usuario puede pedir esa actualización.** `sudo` no distingue una sesión de
  otra, así que el agente, un script o un hook también la pueden disparar. No pueden elegir qué se instala: el guion sólo
  pone al día con lo publicado.
- **El freno publicado se adopta sin una persona en el teclado.** Hoy la contraseña es una decisión consciente de
  adoptar. Con el permiso, un freno publicado más flojo llega solo. El ancla sigue siendo el repo del equipo en GitHub,
  con sus pedidos y su revisión.
- **Si la organización vuelve a «con la contraseña», tu máquina no cambia sola.** El aviso de arranque te da el comando
  para sacar el permiso. Hasta que lo saques, un agente que reescriba el perfil de tu máquina a «solo» puede seguir
  actualizándola.

Para sacarlo, y volver a la contraseña cada vez:

```bash
sudo bash ~/.tycon/harness/scripts/production/install-guard.sh --remove-auto-update
```

### Los nombres en inglés

La carpeta es `scripts/production/`, el instalador es `install-guard.command` (el `.command` con su nombre de antes
sigue abriendo éste), el catálogo es `.tycon/production.json` con las claves `servers`,
`environment`, `keychain` y `port`, y el índice y la memoria son `production-index.json` y `production-memory.json`.
Los valores de `environment` son `production` y `non-production`; `produccion` y `no-produccion` siguen valiendo, y el
índice guarda siempre éstos, porque la copia de `/opt/tycon` es la que lo lee. Una máquina con un arnés anterior a los
valores en inglés no reconoce `production` ni `non-production`: trata ese servidor como no declarado y lo frena (nunca
lo deja pasar). Para un repo que comparten máquinas que todavía no se actualizaron, conviene seguir con los de antes.

Lo que corre de verdad es la copia de `/opt/tycon`, y ésa cambia sólo cuando cada persona **reinstala con su
contraseña**. Lo que hace el freno con los nombres de antes:

- **el catálogo** se sigue leyendo y protegiendo con sus dos nombres y sus claves de antes, hasta que los productos lo
  migren. Un catálogo nuevo conviene escribirlo con el nombre nuevo. Tener los dos catálogos en el mismo repo es un
  error: el commit no se crea;
- **el índice, la memoria y el registro** se escriben y se protegen sólo con el nombre nuevo. La memoria y el índice de
  antes se pasan **una vez** a los nuevos al regenerar (sumar sólo agrega servidores de producción) y se borran; desde
  ahí, un servidor bajado con `--reclassify` no vuelve. Si la memoria de antes está tocada o no se lee, queda, y el
  freno no decide nada sobre bases hasta que la resolvés: `--verify` si sólo se tocó la de antes, `--reclassify <host>`
  si no. Al reinstalar, el instalador borra lo de antes que ya está en lo nuevo, y lo que no, lo deja y lo dice;
- **la configuración de la máquina**: el freno lee sólo `paths` e `integrations` de `~/.tycon/config.json`. Con sus
  nombres en castellano, los ignora y lo dice: el índice se arma sin esa configuración, y lo que no encuentra lo frena;
- las opciones de la puerta son `--load-key`, `--reclassify`, `--verify` y `--max-rows`. Hasta reinstalar, la puerta
  instalada entiende sólo las de antes; el aviso de arranque te nombra la que entiende tu puerta, y pide reinstalar
  el freno. Si es muy viejo, dice que no lo reconoce: puede ser uno viejo o estar cambiado. Al reinstalar, el instalador trae solo el origen que ya
  habías aceptado y saca el archivo administrado viejo (queda un respaldo al lado).

## Cargar la clave (la primera vez)

No la tipeés en el chat, ni se la pases al asistente. Un comando te deja en el Escritorio un
`cargar-clave-<entrada>.command` y lo abre:

```bash
/opt/tycon/bin/tycon-prod-sql --load-key <host>
```

Ahí cargás usuario y contraseña, y el archivo se borra solo. La entrada queda en un llavero propio
(`~/Library/Keychains/tycon-prod.keychain-db`) que confía **sólo** en la herramienta del sistema.
(Si te olvidás de este paso, la primera consulta hace lo mismo y sale sin consultar.)

## El día a día

```bash
# consultar producción (se abre el cuadro: leelo antes de aprobar)
/opt/tycon/bin/tycon-prod-sql acme-sql.database.windows.net 'select top 10 * from Articulos'

# un cambio va por el mismo camino, con el mismo cuadro
/opt/tycon/bin/tycon-prod-sql <host> 'alter database [acme] modify (maxsize = 250 GB)'

# todas las formas (no toca producción)
/opt/tycon/bin/tycon-prod-sql --help

# más filas de las 50 por defecto
/opt/tycon/bin/tycon-prod-sql <host> 'select …' --max-rows 200

# revisar que la entrada del Llavero siga sana (no lee la contraseña)
/opt/tycon/bin/tycon-prod-sql --verify

# un host que ya NO es producción (queda en el registro, y lo aprobás en el cuadro)
/opt/tycon/bin/tycon-prod-sql --reclassify <host>
```

🔴 **El punto entero de esto es que cada sentencia se mire.** Y si te aparece un cuadro del Llavero **sin que vos
hayas aprobado una sentencia antes**, denegá: algo está leyendo la clave por otro camino.

**Desde una sesión de Claude Code, la aprobás con un click en la sesión.** El cuadro del sistema se ve sólo en la
pantalla de la Mac: si seguís la sesión desde el celular, desde claude.ai o desde Claude Desktop, no te llega y la
consulta se vence. Por eso, cuando a la puerta la llama una sesión, no abre el cuadro del sistema: sale sin consultar e
imprime la pregunta, con el servidor, la sentencia entera, la sesión y un código propio de esa sentencia. La sesión te la
muestra con su cuadro de opciones, sin cambiarle una letra, con «Sí, aprobar» y «No». Con tu click, la sesión repite el
mismo comando, y recién ahí la puerta lee la clave y consulta. **Un solo cuadro por sentencia**: en este camino el del
sistema no se abre, ni antes ni después (lo prueba la suite de la puerta, contando los cuadros de cada camino).

La puerta verifica el click igual que las firmas de los cambios de control: lee en la conversación de la sesión tu
respuesta a esa pregunta exacta, con ese código, contestada por vos y no por un gancho. **Es la misma seguridad que esas
firmas, por eso se eligió**: el mismo click que ya aprueba un cambio en los controles del arnés aprueba una sentencia.
Un click sirve para una sola sentencia y vence a los 10 minutos. Otra sentencia, otro servidor, otro tope de filas u
otra sesión piden otro click. No valen un «aprobado» escrito, un mensaje de otra sesión, uno de la oficina ni lo que
diga el asistente. Vale tu click en la pestaña de la sesión o en la de la coordinadora confirmada, como cualquier click
tuyo. El resto no cambia: la clave se lee recién después de la aprobación, cada sentencia queda en `production.log`
(con `"aprobacion":"click-en-la-sesion"`), y el tope de 1.200 caracteres es el mismo.

**La puerta anota al empezar y al terminar, y avisa si una quedó sin su final.** Antes de correr la sentencia, un cambio
de Azure o el borrado de un grupo, anota en `production.log` que empieza (`"accion":"start"`, con su ejecución en
`"run"`); al terminar, el renglón de siempre lleva la misma ejecución y el click. Si no puede anotar el principio, no
corre nada y lo dice. Si una operación se cortó en el medio (la puerta murió, la cortó el tope de la consola o la máquina
se durmió), queda el principio sin su final: pudo haber corrido. Lo mismo cuando la puerta termina diciendo «no sé si
quedó»: con un error, el final cierra la ejecución sólo si es un «no» claro (un error de la base con su número y su
nivel, un rechazo al conectar a la base, o un rechazo de Azure que no aplica nada, como falta de permiso o un candado); un tope, una señal, la red o un texto que no reconoce la dejan abierta. El cuadro siguiente para la misma sentencia en el mismo
servidor, de cualquier sesión, lo dice en un renglón aparte: cuándo empezó y si fue otra sesión. **Avisa y no frena**:
comprobalo en la base (o en Azure) antes de aprobar otra vez, y decidí vos.

**Desde tu terminal, sin sesión: una sola ventana, la de la puerta.** Es un cuadro del sistema titulado «Producción: ¿lo aprobás?», con
quién pide, el servidor y la sentencia, y «Rechazar» marcado por defecto. Recién con «Aprobar» la puerta lee la clave y
consulta. Si no contestás en 2 minutos, se da por rechazada. Claude Code ya no abre además su permiso: no agregaba
control, porque sin el cuadro de la puerta no se consulta nada (lo prueba la suite de la puerta), y duplicaba las
ventanas. Lo mismo pasa al bajar un servidor a no producción (`--reclassify`), al abrir el firewall (`--open-firewall`)
y al borrar un grupo de recursos (`--delete-group`); cerrar el firewall, `--verify`, `--locks` y `--load-key` no piden
cuadro: no consultan ni cambian nada que no se deshaga. Pedidas por una sesión, esas formas también se aprueban con tu
click en la sesión. La pregunta dice qué hace cada una, y empieza
avisando cuando apaga el freno o cuando no tiene vuelta atrás, con el servidor o el grupo exactos: «APAGAR EL FRENO para
<servidor>» (`--reclassify`) o «BORRAR SIN VUELTA ATRÁS el grupo de recursos <grupo>» (`--delete-group`). Leé esa primera
línea antes del click: desde el celular, un click borra un grupo para siempre o deja un servidor sin freno. **El cuadro del sistema necesita la sesión de la Mac**: por
SSH, o desde una sesión sin pantalla, la puerta no consulta (falla cerrada, a propósito). Y la sentencia tiene que
entrar entera en el cuadro: hasta 1.200 caracteres en 20 renglones de 60; una más larga se rechaza antes de abrirlo,
para que nunca apruebes una sentencia cortada.

**El cuadro dice quién pide.** Su primera línea es la carpeta del proyecto y la sesión: «Pide: Cliente/Codigo · sesión
0123abcd (principal)». Desde una terminal, fuera de Claude Code, dice eso. Si no reconocés la sesión, rechazá.

**Un cuadro por vez.** Si llega un pedido mientras hay un cuadro abierto, espera a que contestes ése; no se apilan. Si
en 90 segundos no se contesta, el pedido que esperaba sale sin abrir su cuadro ni leer la clave, y dice qué sesión tiene
el cuadro abierto. Quien pide lo vuelve a intentar después, de a una consulta por vez.

**Un subagente no usa la puerta.** El freno lo frena con cualquier forma de la puerta: el cuadro lo contesta una
persona que mira la sesión principal, y un subagente, sobre todo uno en segundo plano, le apila cuadros de algo que no
está siguiendo (pasó: diecinueve consultas en 26 segundos). El subagente devuelve las sentencias y la sesión principal
las corre de a una. Claude Code avisa al freno cuando llama un subagente, pero no si es de fondo: por eso se frenan
todos.

**La puerta va en primer plano.** Su cuadro vence a los 2 minutos, y una puerta que corre de fondo lo abre sin que nadie
lo esté mirando: el pedido se cancela solo, sin cambiar nada, y la sesión no sabe qué pasó. Por eso el freno frena la
puerta pedida de fondo (`run_in_background`) y la pedida por el Monitor, que corre de fondo siempre. Frena todas las
formas, también una lectura que no abre cuadro: la regla es una sola. Lo que hay que hacer es avisarle antes a la persona
qué cuadro va a aparecer y qué tiene que hacer en él, y correr la puerta en primer plano con un tope de 5 minutos
(`timeout: 300000`). El tope hace falta porque, al vencer el tope de la consola de Claude Code (2 minutos si no se pide
otro), la consola no corta el comando: lo pasa a segundo plano, y el cuadro queda sin nadie que lo mire. La puerta
puede esperar hasta 90 segundos su turno y otros 2 minutos el cuadro. Por eso el freno también frena la puerta en
primer plano sin ese tope, o con uno menor: el mensaje dice cuál traía y pide el de 5 minutos. Es lo último que mira de
la puerta, así que un comando con otro problema se frena primero por ése. Cada bloqueo queda anotado con la regla
`puerta-de-fondo`.

El tope que aplica la consola también sale de su configuración, y el freno la mira:
- `BASH_DEFAULT_TIMEOUT_MS` de 5 minutos o más hace de tope para un pedido que no lo trae;
- `BASH_MAX_TIMEOUT_MS` o `CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS` por debajo de 5 minutos lo recortan, así que el freno
  frena y nombra la variable. Esa configuración es de la persona: se le avisa, no se cambia.

Lo que el freno todavía no ve:
- **Una sesión abierta de fondo por la coordinadora que corre la puerta en su propio primer plano.** El cuadro aparece
  mientras la persona mira otra pestaña. Su primer renglón dice de qué carpeta y de qué sesión viene.
- **Un comando que la consola corre para otra máquina** (una sesión adjunta). Ahí el tope lo pone la consola, más corto,
  y no llega al freno.
- **Borrar un grupo de recursos (`--delete-group`).** La puerta consulta Azure antes de abrir el cuadro, y en el peor
  caso los 5 minutos no alcanzan.

**Cuando no se aprueba, la puerta dice por qué.** Sale con código 2, sin leer la clave ni cambiar nada, con uno de tres
mensajes. Los tres empiezan igual, «la persona no aprobó esta sentencia» (u «operación»), y siguen con la causa:

- **Vencido** («el cuadro se venció a los 120 s sin respuesta»): nadie contestó a tiempo. Si la puerta corrió de fondo,
  nadie vio el cuadro: corré la puerta en primer plano, con el tope, y avisá antes qué cuadro va a aparecer.
- **Rechazado**: la persona apretó «Rechazar», es decir, dijo que no. Preguntale por qué antes de volver a pedirlo.
- **Sin cuadro** («el cuadro no se pudo abrir»): el programa del cuadro salió con error, no contestó o contestó algo que
  la puerta no entiende. Entre paréntesis va lo que se sabe, como el código con que salió el programa.

El registro de producción anota los tres como `"accion":"rechazada"`, con su `"motivo"`: `vencido`, `rechazado` o
`sin-cuadro`. Sólo la respuesta exacta de «Aprobar» aprueba.

**La consulta va siempre en línea.** El cuadro muestra el comando y nada más: lo que trae un archivo no se ve
antes de aprobar, así que la puerta no acepta archivos. Una consulta puede ocupar varios renglones dentro de
las comillas simples. Si le pedís a la puerta un archivo, el freno no deja pasar el comando y, cuando el archivo
se puede pasar a una consulta en línea, te da ese comando listo para correr.

**Tope: unos 20 renglones de pantalla de 60 columnas y hasta 1200 caracteres**, el mismo que pone la puerta. El
cuadro muestra eso y corta el principio sin aviso, así que un comando más largo no pasa: el freno dice cuánto
ocupa y hay que partir la consulta en consultas más cortas. Un renglón de más de 60 columnas cuenta como varios,
y un tabulador o un carácter ancho ocupan más de una columna.

**Sin caracteres que engañen.** Ni caracteres de control (un retorno de carro, una secuencia de la terminal) ni
invisibles o de dirección: harían ver en el cuadro otra cosa que lo que corre. Los frena el freno y, otra vez,
la puerta.

La puerta trae **formato fijo** a propósito (junta el error con la salida, corta filas, imprime el
código de salida): así no hace falta agregarle `| head` ni `2>&1`, que la forma canónica no acepta.

## Declarar un servidor

En el repo que tiene las migraciones de esa base (`database/` o `BD/`), y **sólo** con estas
claves — el usuario de la base NO va acá, va junto a la contraseña en el Llavero:

```json
{
  "servers": [
    { "host": "acme-sql.database.windows.net", "environment": "production", "keychain": "tycon-prod-acme", "base": "acmebase" },
    { "host": "srv.globex.test", "environment": "production", "keychain": "tycon-prod-globex", "base": "GlobexDb", "port": 1435 },
    { "host": "acme-sql-staging.database.windows.net", "environment": "non-production" },
    { "host": "acme-test.example.com", "environment": "non-production" }
  ]
}
```

`port` va **sólo si el servidor no escucha en el 1433** — el caso típico es una instancia
nombrada de SQL Server en un puerto propio. Es un número, sin comillas, entre 1 y 65535, y la
puerta se lo pega al host al conectarse (`-S "host,puerto"`, que es lo que el cliente entiende
para una instancia nombrada). **El nombre de instancia con barra invertida no hace falta y sigue
rechazado**: con el puerto se llega igual.

🔴 **Por qué es un campo y no una coma dentro de `host`.** El host es la IDENTIDAD del servidor:
con él la puerta lo busca en este catálogo, arma el nombre del servicio en el Llavero, y el freno
lo reconoce cuando aparece en un comando. Si se admitiera `host,1435` ahí, el mismo servidor
tendría dos escrituras y la que importa para frenar —el nombre pelado— podría no estar declarada.
Con el puerto acá, **la persona sigue tipeando sólo el nombre**, y ninguna validación se aflojó
para que esto funcione. Vale desde el 2026-09-29.

`base` dice a qué base entra la puerta, y en Azure SQL **hace falta**: ahí no hay `USE` ni nombres
de tres partes, así que sin ella el cliente entra a `master` y toda tabla da «Invalid object name»
(medido contra un servidor real, con la clave ya bien). Es opcional para un servidor cuyo
usuario ya cae en la base correcta.

Un servidor de **no producción** se puede declarar en cualquier repo que lo use. El pre-commit
rechaza el archivo si tiene una clave de más, un ambiente que no existe, un `keychain` que no
empieza con `tycon-prod-`, una `base` con corchetes, comillas o espacios, o un `port` que no sea
un número entero en rango.

**Producción es pegajosa**: un host que alguna vez se vio como producción no vuelve a
no-producción por reescribir un archivo ni por borrar el índice. Lo único que lo baja es
`--reclassify`, que pasa por el cuadro.

## El firewall: la IP de tu máquina, por la puerta

Si la IP de tu máquina no está habilitada en el firewall de un Azure SQL de producción, el freno corta
el comando de Azure que crearía la regla, aunque lo autorices en el chat. El camino es la puerta:

```bash
/opt/tycon/bin/tycon-prod-sql --open-firewall <host>     # cuadro de aprobación; abre la regla de esta máquina
/opt/tycon/bin/tycon-prod-sql --close-firewall <host>    # cuadro; la cierra
```

- **Con una consulta, el mismo click** (desde 2026-12-22): una sentencia a un Azure SQL de producción se aprueba con
  una pregunta que también cubre abrir el firewall. Con ese click, la puerta mira el Llavero sin leer la clave, prueba
  la entrada sin la clave y, si el firewall la rechaza con una IP pública, abre la regla de la sesión. Recién ahí lee
  la clave y corre la sentencia, una sola vez. Si abrir la regla falla, no lee la clave ni corre nada. Si la prueba no
  da una respuesta clara (red, tiempo vencido, una IP privada), no abre nada y la sentencia dice su error. Un servidor
  que no es de Azure no hace la prueba, y su pregunta no nombra el firewall.

- **Una sola regla por máquina y por servidor**, con nombre fijo `tycon-gate-<id>` (un hash del
  identificador del equipo: no dice de quién es la máquina), para una sola IP. Si tu IP cambió, la
  misma regla se actualiza; nunca hay dos. La puerta no acepta rangos, `0.0.0.0`, «permitir servicios
  de Azure» ni un nombre de regla.
- **La IP sale del propio Azure SQL**: la puerta intenta entrar con un usuario que no existe y sin la
  clave, y lee la IP del rechazo («Client with IP address … is not allowed»). No llama a ningún
  servicio externo ni lee el Llavero. Si la conexión llega a pedir la clave, ya tenés acceso y no abre
  nada.
- **Se cierra sola**: al terminar la sesión del asistente que la pidió, un hook de la configuración
  administrada (`prod-firewall-close.js`) la cierra, salvo que otra sesión viva la siga usando. Si el
  fin de sesión no corrió (ventana cerrada de golpe, sesión caída), el mismo hook la cierra al arrancar
  cualquier sesión de la máquina (también una compactación o un `/clear`) y lo dice en una línea.
  Cerrar no pide cuadro.
- **Cuánto dura de verdad**: lo que vive la sesión que la pidió, con un tope de **8 h** desde que se abrió
  con su cuadro. «Viva» se mira por su proceso, que Claude Code anota en `~/.claude/sessions` (igual en
  macOS, Linux y Windows), así que una sesión que espera a la persona sigue viva. Si ese registro no
  está, el respaldo es la actividad de su conversación en los últimos 3 minutos, y el hook lo dice al
  cerrar. El tope se aplica en el primer comando, arranque o fin de sesión de la máquina después de las
  8 h (el freno de producción lanza el cierre aparte), y el aviso trae el comando para volver a abrirla.
  Una regla sin una fecha de apertura que se pueda leer cuenta como vencida. Abierta desde la terminal sin `--session`, la regla no
  es de ninguna sesión y se cierra en el próximo arranque de cualquiera.
- **Si el servidor se borró** con la regla abierta, la regla se fue con él. Al abrir, la puerta anota la
  suscripción y el grupo del servidor. Al cerrar, pregunta por ese servidor ahí: si Azure contesta que
  no existe, y tampoco está en otra suscripción, lo da por cerrado y lo dice. Si se movió, la cierra
  donde está. Un «sin permiso» no cuenta como borrado (Azure esconde lo que tu cuenta ya no ve).
- **Si la regla es de antes de anotar el lugar**, la puerta busca el servidor en todas tus suscripciones.
  Si no aparece en ninguna, le pregunta a Azure si su nombre está libre (`checkNameAvailability`). Sólo con
  el nombre libre lo da por cerrado: el nombre forma la dirección pública del servidor, así que ningún
  servidor lo tiene, tampoco uno que tu cuenta no ve. Si el nombre está en uso, si una suscripción no
  contestó, si tu cuenta no tiene ninguna suscripción válida, o si la respuesta no es clara, la regla sigue
  anotada como abierta y el aviso sigue: «no sé» no cuenta como cerrada.
- **El caso que queda**: un servidor movido a una suscripción que tu cuenta no puede leer se da por cerrado,
  aunque la regla viajó con él; tu cuenta tampoco podría cerrarla.
- **Qué quedó abierto** vive en `production-firewall.json` (en la carpeta del estado, al lado de
  `production.log`), protegido como la memoria de producción; cada apertura y cada cierre quedan en
  `production.log`.
- Sólo para Azure SQL (`*.database.windows.net`): un SQL Server propio, con `port`, no pasa por acá.

## Borrar en Azure: el grupo, el candado y el recurso

Borrar un grupo de recursos se lleva todo lo que tiene adentro, también un servidor de producción con sus bases. El
catálogo declara servidores, no grupos, así que **el freno no sabe qué grupo contiene qué**. Por eso frena todos estos
comandos, sin mirar el nombre del grupo ni el catálogo, y sin preguntarle a Azure:

- `az group delete`, en cualquier forma (con opciones globales delante, con `sudo`, `az.cmd`, `az.exe`, escondido en
  `bash -c` o `xargs`).
- `az lock delete`: quita el candado que protege contra el borrado. Crear, listar y mirar candados pasa.
- `az rest` con el método delete, o con un método que sale de una variable: la dirección puede ser un grupo o un
  servidor. Los otros métodos pasan. Lo mismo `Invoke-AzRestMethod -Method DELETE` en PowerShell.
- `az resource delete`, salvo que se lea el tipo de todo lo que borra y nada sea de `Microsoft.Sql`, de
  `Microsoft.Resources` (el grupo) ni de `Microsoft.Authorization` (el candado). Si nombra un servidor SQL, lo decide
  el catálogo como cualquier otro comando: producción o desconocido frena, un no-producción declarado pasa. Sin tipo
  legible (una variable, un `-n` sin `--resource-type`, un comodín), frena.
- `azd down`, que borra los recursos de un entorno.
- En PowerShell, `Remove-AzResourceGroup`, `Remove-AzResource`, `Remove-AzSqlServer`, `Remove-AzSqlDatabase` y
  `Remove-AzResourceLock`, siempre.
- El borrado escondido también: con el programa en una variable (`$A group delete`), en la segunda línea del comando,
  dentro de un programa de `awk` o `sed`, en el código de `python -c` o `node -e`, en un guion que corre un shell, por
  `ssh` y con `xargs` cuando el subcomando viene de la entrada. El mensaje de un commit que nombra estos comandos no se
  frena: no es un comando. En el código de un intérprete, la sola mención frena en lo que el comando escribe y corre, y
  en un guion de la carpeta temporal. Un archivo del repo al que el comando sólo le agrega algo o le vuelca otra versión
  antes de correrlo (pruebas agregadas con un heredoc, un `git show HEAD:… >` sobre el mismo archivo) frena si lo que ya
  tenía le pasa un borrado al shell; si sólo lo nombra como dato (una prueba que clasifica comandos), no.

Un grupo que **no** es de producción (uno de prueba) lo puede borrar el asistente por la puerta, con el cuadro de
aprobación:

```bash
/opt/tycon/bin/tycon-prod-sql --delete-group <grupo>     # sólo el nombre; antes de borrar, abre el cuadro
```

La puerta le pregunta a Azure qué hay en el grupo y lo borra sólo si puede probar que es seguro: el grupo está en una
sola suscripción, todos sus servidores SQL están declarados no-producción, no tiene una base de un tipo que el catálogo
no cubre (Postgres, MySQL, MariaDB, una instancia administrada, Cosmos, Synapse) y los listados coinciden. Si no, sale 2
sin borrar y dice por qué: un servidor de producción, uno sin declarar, un listado cortado o `az` que no contestó. El
borrado lo aprobás en el cuadro de la puerta, que dice el grupo, la suscripción, cuántos recursos y qué servidores
tiene. Sale con `--no-wait`: la puerta dice que Azure **aceptó el pedido**, no que el grupo ya no está, y da el comando
para confirmarlo (`az group exists`). Un grupo con candado lo rechaza Azure, y la puerta lo dice.

Un grupo con algo de producción, o que la puerta no puede probar seguro, lo borra
**una persona, en su propia terminal**, fuera del asistente, después de mirar qué contiene. El mensaje del freno ante un `az group delete` directo
nombra los dos caminos: la puerta (`--delete-group <grupo>`, que pide la aprobación del dueño en el cuadro) para un grupo
que no es de producción, y una persona para lo demás. El corte queda anotado con la regla `borrado-de-azure`.

El límite: el freno cubre los comandos del asistente en esta máquina. **No** cubre el portal de Azure, Terraform, un
despliegue con `az deployment group create --mode Complete` (borra lo que la plantilla no nombra), los SDK ni a otra
persona. La protección de verdad en Azure es un candado `CanNotDelete` en el servidor de producción, que pone una persona
con permiso de candados; el freno impide que el asistente lo quite.

## El candado: que nadie borre el servidor por descuido

El freno corta los borrados que corre el asistente, pero no ve el portal, Terraform ni a otra persona. La protección de
verdad la da Azure: un candado `CanNotDelete` sobre el servidor de producción (o sobre su grupo) hace que Azure rechace
el borrado, venga de donde venga. El candado **lo pone una persona** con permiso de locks
(`Microsoft.Authorization/locks/write`): cambia el Azure del cliente, y el asistente no lo hace.

La puerta dice cuáles lo tienen, sin cambiar nada:

```bash
/opt/tycon/bin/tycon-prod-sql --locks     # sin nada más; abre el cuadro de aprobación, como toda forma de la puerta, y sólo lee
```

Por cada servidor de producción declarado en Azure SQL dice `con candado` (con su nombre y si está en el servidor o en el
grupo), `sin candado` o `no sé` (con el motivo: sin `az`, sin sesión, el servidor en dos suscripciones o en ninguna, o el
catálogo de un repo que no se pudo leer: los demás se revisan igual).
Cuenta un candado `CanNotDelete` o `ReadOnly` sobre el servidor o su grupo. A uno sin candado le imprime el comando, para
que lo corra una persona con permiso de locks, fuera del asistente:

```bash
az lock create --name tycon-no-borrar --lock-type CanNotDelete --resource-group <grupo> --resource-name <servidor> \
  --resource-type Microsoft.Sql/servers --subscription <suscripción>
```

Lo medido: `az lock list` devuelve cada candado con su `id`, `level` y `name`, y el `id` dice si es del grupo o del
servidor. Un candado tarda unos segundos en irse: borrar el grupo justo después de sacarlo falló con `ScopeLocked`, así
que hay que esperar o reintentar. Los límites: un candado lo puede quitar cualquiera con permiso de locks (el asistente
no, porque el freno corta `az lock delete`); la puerta no ve los candados de suscripción, y un servidor con uno de esos
puede salir `sin candado`. Sale 2 si algún servidor quedó en `no sé`.
Medido en Azure con un servidor de prueba: con el candado `CanNotDelete` sobre el servidor, `--locks` dice
`con candado`, el borrado del servidor lo rechaza Azure con `ScopeLocked`, y **`--close-firewall` también falla con
`ScopeLocked`**: la regla de firewall es un recurso hijo del servidor y el candado la alcanza, así que la regla que abrió
la puerta queda abierta. Por eso no pongas el candado sobre un servidor real al que la puerta le abre el firewall: el
cierre seguro deja de funcionar. Cómo combinar los dos lo decide el dueño.

## Los límites, dichos antes

- 🔴 **El click en la sesión lo verifica código del arnés, no de root.** El cuadro del sistema lo abre la puerta, que es
  de root y tiene huella. El click lo confirma el arnés instalado en tu cuenta (`scripts/production/session-approval.js`
  y la verificación de las firmas), leyendo la conversación de la sesión. Es el mismo límite que tienen las firmas de
  los controles: un programa que reescriba a propósito la conversación y el registro de clicks podría fingirlo. Se
  aceptó a cambio de poder aprobar desde el celular. Si no te alcanza, corré la puerta desde tu terminal: ahí sigue el
  cuadro del sistema.
- **El cambio llega a cada máquina al reinstalar el freno.** La puerta vive en `/opt/tycon` y se instala con tu
  contraseña: hasta reinstalarlo, una sesión sigue abriendo el cuadro del sistema.

- 🔴 **La regla que pregunta por `az sql server firewall-rule` es de CORTESÍA**, no un freno: se
  esquiva partiendo una palabra en dos (`az sql ser''ver …`). Para producción y para lo desconocido
  el control es el **hook**, que corre antes que las reglas y no se esquiva así. No confíes en el
  cuadro del firewall como si fuera una barrera. Para habilitar tu IP, el camino es la puerta
  (`--open-firewall`).
- **`az` es del usuario** (Homebrew o el instalador de Microsoft), no un binario de root con huella:
  rompe la regla de la puerta y se acepta con tres condiciones: se busca en rutas fijas, nunca en el
  `PATH`; nunca recibe la clave de la base ni nada del Llavero; y sólo se le piden `account list`,
  `sql server list`, `sql server show` y `sql server firewall-rule show|create|update|delete` sobre `tycon-gate-<id>`,
  y la consulta de si el nombre de un servidor está libre (sólo lee). Un
  `az` reemplazado en una de esas rutas no ve la clave, pero sí puede crear otra regla con tu cuenta:
  tu cuenta de Azure ya podía hacerlo a mano.
- **El fin de sesión puede no correr** (ventana cerrada de golpe, sesión caída): la regla queda abierta
  hasta el próximo arranque en esa máquina, que la cierra. Una máquina que no vuelve a abrir una
  sesión la deja abierta hasta que alguien lo haga: es el costo de no tener vencimiento por horas.
- **Una sesión quieta cuenta como terminada**: «viva» es actividad en los últimos 3 minutos. Si se le
  cierra la regla, la vuelve a abrir con el cuadro.
- **Codex no abre reglas**: no tiene el cuadro de la configuración administrada ni un evento de fin de
  sesión.
- **La contraseña de producción vive también en otras casas** que esto no toca: la configuración del
  App Service, `dotnet user-secrets`, y un `appsettings.Production.json` si alguien lo baja.
- 🔴 **Cualquier programa de tu cuenta puede leer la clave** con `/usr/bin/security`, sin cuadro: la
  entrada del Llavero confía en esa herramienta, y el llavero no se bloquea solo. Un programa que se
  conecta por dentro (Python con `pyodbc`, un `node` propio) no nombra el servidor y el freno no lo ve.
  Lo que lo frena es otra cosa: el freno mira adentro de los guiones que el comando corre y frena si
  nombran el llavero o un servidor declarados. Cerrar esto del todo (que sólo la puerta pueda leer la
  clave, con Touch ID) es el paso que sigue, todavía sin hacer.
- **El freno lee texto.** Un nombre partido en pedazos que se arma al correr, un intérprete que recibe
  el programa con `-e` o `-c` y lo arma por dentro (`node -e`, `python3 -c` con una lista de
  argumentos), o un archivo cuyo nombre llega recién al correr (`find … -exec bash {} \;`,
  `echo x | xargs bash`) no se ven. Tampoco las recetas de `make -n` que se ejecutan igual (las que
  empiezan con `+` o llaman a `$(MAKE)`): con `-n` el freno no mira las recetas. Y hay dos lecturas de `make` que el
  freno no hace, a propósito, para no seguir agrandándolo: una regla por patrón que fabrica un `include` que falta (`make`
  la corre aunque sea con `-n`), y un `${call shell,…}` con llaves adentro de las llaves, que no se lee ni se avisa. Por
  eso la aprobación ya no depende del freno: la pide la puerta, aunque la llame un guion o un hook propio.
- **El cuadro de la puerta lo puede apretar una aplicación con permiso de Accesibilidad** (la terminal o
  el editor donde corre el asistente, si se lo diste). El freno frena los comandos que ve que lo intentan
  (`osascript` con System Events y un clic o una tecla, `cliclick`), pero eso es otra vez texto. Touch ID,
  cuando llegue, no lo puede contestar ningún programa.
- **El modo sin permisos de Claude Code** (`--permission-mode bypassPermissions`) respeta las reglas que
  preguntan, según su documentación y según la prueba en vivo con una regla de juguete. Igual, el cuadro
  de la puerta no depende de ese modo: lo pide la puerta.
- **Un guion más grande que 64 KB, o que no se puede leer, no se mira.** Tampoco un `npm run` sin ese
  script en el `package.json`, ni una receta de `make` que no se encuentra. El freno deja pasar (no frena
  trabajo normal por no poder leer) y lo anota en el registro de producción como «no mirado».
- **Sin snapshot de shell, el freno le pregunta al shell de login en vivo** qué es cada nombre que
  podría quedarse con la puerta (desde el 2026-09-16: Claude Code 2.1.272 ya no escribe snapshot y
  corre cada comando como `zsh -c -l`). Un archivo de arranque que le mienta a esa pregunta
  (redefiniendo `builtin`, por ejemplo) la esquiva — el mismo límite que ya tenía el snapshot, que
  también lo producía ese shell. Lo que el freno sí exige es que `command`, `builtin` y `whence`
  sigan siendo builtins: si no, frena.
- **La caché de `sudo`** deja una ventana en la que borrar el freno no pide contraseña. El
  instalador corre `sudo -K` al terminar; si querés cerrarla más, bajá `timestamp_timeout`.
- **Ponerse al día depende de lo que eligió la organización** (`guard.update`, en el sitio). Con «con la contraseña»
  (de fábrica), actualizar el freno pide `sudo`: hasta que lo corras, la máquina tiene la versión vieja, y el aviso de
  arranque te lo dice. Con «solo» y el permiso instalado en tu máquina, se pone al día sin contraseña, sólo con la versión
  publicada y verificada (abajo, «Actualizarlo sin contraseña»). Eso adopta el freno publicado sin una persona en el
  teclado.
- **Codex** no lee la configuración administrada de Claude Code: de ese lado el freno también frena
  la puerta y te pide que la sentencia la corras vos. Lo que no cubre está declarado en
  `guides/maintaining/codex-divergence-inventory.md`, no prometido.

Y cinco más, propios de leer los nombres como el shell:

- **Un nombre que un programa calcula sin que su texto esté a la vista no se ve.** Por ejemplo
  `rm $(cat lista)`. Un `while read` que borra lo que le llega por la tubería sí se lee: el freno mira
  lo que imprime el comando de la izquierda. La barrera en lo que no se ve es que
  producción es pegajosa: borrar el índice no baja ningún servidor de producción.
- **Un guion escrito en un comando anterior y corrido después con un shell** (`bash /tmp/guion.sh`) se
  lee para buscar servidores, no escrituras. Cerrarlo queda para una story aparte.
- **Borrar o mover una carpeta que contiene a las protegidas desde más arriba** (`rm -rf ~/.claude`,
  mover un repo entero) no se frena. El freno protege sus archivos, no todo lo que los contiene.
- **Hasta que cada máquina reinstala, el freno instalado sigue con los agujeros.** Lo que corre es la
  copia de `/opt/tycon`, y cambia sólo al reinstalar con `sudo`. El aviso de arranque lo dice, también
  cuando cambia sólo una biblioteca que el freno usa.
- **Si el freno está mal instalado** (falta el intérprete de root o el freno, o no coinciden sus datos),
  **decide con su criterio de emergencia**, que sólo mira si el comando nombra bases o el Llavero. Ese
  criterio no reconoce la mayoría de estas formas, y el comando pasa. No se amplía: ampliarlo frenaba
  11 de los últimos 4.000 comandos reales, que no tocaban nada. Frenar todo ahí dejaría la máquina sin
  terminal hasta reinstalar.
- **Si el freno no contesta a tiempo, o se cae con un error propio, frena TODO comando**, nombre bases
  o no: el freno juzga también lo que un comando ejecuta por dentro (un guion, `bash -c`, un heredoc), y
  eso el lanzador no lo ve. El lanzador tiene un reloj de 14 s para todo su trabajo, y el hook tiene un
  tope de 30 s en la configuración administrada: más del doble, para que el lanzador siempre conteste
  antes.
- 🔴 **Si el lanzador no contesta en 30 s, lo matan o no arranca, el comando no corre.** Vale desde
  Claude Code 2.1.295: el gancho de consola lleva `"onFailure": "block"` en la configuración administrada.
  Con una versión anterior la opción no hace nada: Claude Code corta al lanzador y el comando corre igual.
  Cada corte queda contado: la revisión nocturna de las ejecuciones cuenta cada hook que se pasó de tiempo.
- 🔴 **En Codex el freno corre sin `onFailure`.** Con el freno instalado, Codex lo lanza por el mismo lanzador que
  Claude Code (`/opt/tycon/node-shim.sh`): si el freno no contesta a los 14 s, el lanzador frena. Sin el freno
  instalado, Codex lo llama directo (`node …/prod-access-guard.js`), sin ese reloj; si el freno se cae o se cuelga, el
  comando corre. Y Codex no tiene la opción de frenar cuando el propio lanzador falla. En Claude Code esos fallos frenan.
- **Un freno colgado no se corta desde adentro.** El reloj propio del freno no interrumpe una expresión regular ni un
  análisis que ya empezó. En Claude Code lo ataja el tope del gancho con `onFailure: block`; en Codex, nada. Las
  expresiones del freno que crecían con el cuadrado del largo del comando ya no lo hacen: con el freno entero, una
  palabra hostil de 200 KB tarda 63 ms. Si una expresión nueva se vuelve lenta, la ataja sólo ese tope.
- **Si falta el lanzador, ningún comando de consola del agente corre, y el agente no lo puede arreglar.**
  Sale una persona, desde su terminal y con `sudo`: reinstala el freno
  (`sudo bash ~/.tycon/harness/scripts/production/install-guard.sh`) o saca el archivo administrado
  (`sudo rm "/Library/Application Support/ClaudeCode/managed-settings.d/tycon-production.json"`), que deja
  la máquina sin este freno hasta reinstalarlo.

## Antes de instalar en una máquina: medir cuánto frenaría

```bash
node ~/.claude/tycon-harness/scripts/production/measure-guard.js 4000
```

Pasa por el freno los últimos 4.000 comandos reales de esa máquina y cuenta cuántos frena, separando
los que nombran bases o el Llavero de los que **no**. **Umbral: 0 frenados que no nombran bases.** Si
da más, no se instala: es un falso positivo del freno y se arregla primero, porque un freno que frena
trabajo normal se termina apagando. No imprime ningún comando.

Medido el 2026-09-15: la primera versión, con todas sus pruebas en verde, frenaba
**313 de 4.000 (7,8 %)** comandos que no tocaban ninguna base; después del arreglo, **0**. Los que sí
frena son comandos que nombran servidores que la máquina todavía no tiene declarados — por eso, antes
de instalar, conviene declarar los servidores de prueba que se usan (por ejemplo `acme-test.example.com`).

## Cuando algo se frena y creés que no debería

El mensaje dice el motivo y el camino correcto. Los dos casos normales:

- **«no está declarado»** → es un servidor de prueba: declaralo en el `.tycon/production.json` del
  repo que lo usa.
- **«está declarado como producción»** → usá la puerta. Si de verdad dejó de serlo,
  `--reclassify`.
- **«no encontré el snapshot de shell de esta sesión»** → esa máquina tiene el freno de antes del
  2026-09-16 instalado. Claude Code 2.1.272 (la extensión de VS Code) ya no escribe ese snapshot, y
  el freno de ahora, sin snapshot, le pregunta al shell de login en vivo. Corré el instalador
  (`scripts/production/install-guard.command`, pide `sudo`) y volvé a intentar.
- **«no pude saber cuándo arrancó esta sesión para elegir su snapshot de shell»** → esa máquina tiene el freno de
  antes del 2026-11-27 instalado. Le pasaba a una sesión larga y retomada, y a cualquier sesión con el idioma de la
  terminal (`LANG`) en castellano en enero, abril, agosto y diciembre. El freno de ahora entiende la hora en cualquier idioma y reconoce la
  sesión retomada; si igual no sabe cuándo arrancó, revisa todos los snapshots y le pregunta al shell de login, en vez
  de cerrar la puerta. Corré el instalador (`scripts/production/install-guard.command`, pide `sudo`); mientras tanto,
  una sesión nueva suele destrabarla.
- **«el snapshot de shell … define … y no pude saber cuándo arrancó esta sesión»** → un snapshot de una sesión vieja
  define un nombre que se quedaría con la puerta, y el freno no puede descartar que sea de esta sesión. Borrá ese
  snapshot (la ruta va en el mensaje) si sabés que es viejo, o abrí una sesión nueva.
- **«el freno no pudo decidir»** → el freno no contesta a tiempo (o se cayó) y por eso frena, también
  un comando que no toca ninguna base. Suele ser la carga de la máquina: el mismo comando se reintenta en un
  momento desde la sesión, nunca en la terminal de la persona. Queda constancia en `hook-errors.log`; si lo cortó el
  reloj u otra señal, con el paso en que estaba (o por qué no se pudo saber) y la carga de la máquina. Si el cartel pide
  reinstalar, el freno instalado es de antes de que se anotaran los datos del intérprete y lo lee entero en cada
  comando: reinstalar (`scripts/production/install-guard.command`, pide `sudo`) trae esos datos y lo hace rápido.
- **«un nombre que el freno no sabe leer como el shell»** → el comando escribe en la carpeta protegida
  con una forma que el freno no puede decidir: un paréntesis sin cerrar, o un `setopt` antes. Si no
  querías tocar un archivo protegido, escribí los nombres enteros, sin llaves ni variables, y el freno
  los va a poder leer.

Si te frena algo que no tiene nada que ver con bases, **es un error nuestro**: decilo, porque un
freno que molesta sin motivo es el que alguien termina apagando.

## Para el que mantiene el arnés

- El freno: `scripts/hooks/prod-access-guard.js` · la puerta: `scripts/production/tycon-prod-sql`
- Aviso de arranque e índice: `scripts/hooks/production-notice.js` ·
  `scripts/production/production-index.js`
- Instalador: `scripts/production/install-guard.sh` (+ el `.command`) · configuración administrada:
  `scripts/production/managed-settings.tycon-production.json.template`. La organización del equipo sale
  de la configuración del arnés, que el asistente puede escribir: por eso la **primera
  instalación pide confirmar por teclado** el remoto del clon y la organización, y los deja fijados de
  root en `/opt/tycon/produccion/origen-de-confianza.json`; si después el remoto o la organización
  cambian, el instalador se niega y lo dice — si el cambio es tuyo, `--change-origin` (vuelve a
  preguntar por teclado). Un `tycon.json` o perfil ilegible lo frena nombrando el archivo, no como
  «sin organización». **La mudanza oficial a GitHub** no pide nada: si lo fijado es el clon de Azure del arnés y lo que
  se instala es la versión bajada del repo de GitHub declarado en `scripts/production/origin-moves.json` (el archivo al
  lado del instalador, no el de la carpeta que se instala), el instalador lo acepta solo y dice «el arnés se mudó a
  GitHub: actualizo el origen fijado». Cualquier otro cambio sigue pidiendo `--change-origin` y el teclado.
- Desde una **versión bajada** (`~/.tycon/harness`, sin git), el instalador recalcula desde el disco cada archivo y el
  árbol, y le pregunta a GitHub si ese árbol es el del commit que registra el estado. Ese commit tiene que ser **de
  main**: la punta, o uno anterior cuyo freno (los archivos que se copian a `/opt`) sea byte a byte el de la punta. En
  ese caso instala y avisa «hay una versión más nueva; actualizá cuando puedas». Frena con un commit de una rama o un
  cambio local, con un freno que cambió en la punta (una versión vieja también verifica contra GitHub, y el asistente la
  puede bajar), y cuando GitHub no contesta o contesta un error, también el 403 del límite de consultas. Hasta el
  2026-10-14 exigía la punta exacta, y un día de 30 publicaciones no dejaba instalarlo.
- **El aviso de arranque no frena el arranque** (desde 2026-12-03): mira el freno en un proceso aparte y lo espera
  hasta 8 s. Si no termina, lo corta, dice «el chequeo no terminó en 8 s» con el comando para mirarlo a mano
  (`--report`) y el arranque sigue; el próximo arranque vuelve a mirar. Una vez se quedó colgado 60 s, el tope del
  gancho, y no se pudo reproducir. `TYCON_PRODUCTION_NOTICE_TIMEOUT_MS` cambia el tope; con `0` mira en línea, como antes.
- Contra qué compara el aviso de arranque: en un clon, contra lo publicado (`origin/main`) y su historia. En una
  máquina que corre una **versión bajada** (`~/.tycon/harness`, sin git), contra esa versión —su manifiesto— y contra
  la constancia que el instalador deja de root en `/opt/tycon/production/installed-files.json`: igual a la versión que
  corre, al día; distinto pero igual a la constancia, «quedó viejo»; distinto de las dos, «alguien lo cambió». Nunca
  contra el clon que la máquina mantiene, que no trae los mismos bytes que la versión que se baja. Un freno instalado
  antes de la constancia no la tiene: ante un desajuste dice «quedó viejo», y reinstalar la deja escrita.
- **La copia propia** (desde 2026-10-14): el freno no se instala con las bibliotecas compartidas del arnés (la raíz de
  repos, la configuración, dónde vive cada cosa…), que cambian casi todos los días por motivos ajenos al freno y hacían
  pedir la contraseña del Mac en cada versión. Se instala con su copia, `scripts/production/guard-libs/`, y el aviso
  compara sólo eso y las piezas del freno: un cambio en el resto del arnés ya no pide reinstalar. La copia se actualiza
  a conciencia: `node scripts/production/guard-libs-check.js` (lo corre `install-guard.test.sh`, T34) frena cuando una
  compartida cambió en algo que el freno usa y nadie lo decidió, dice qué difiere, y ofrece `refresh` (la copia pasa a
  ser la compartida; el freno cambia y cada máquina reinstala una vez) o `keep` (queda la copia; se anota que se miró).
  Lo que difiere sólo en lo que el freno no usa se dice y no frena. Un freno instalado antes de la copia propia pide
  reinstalar una sola vez más, y ese aviso lo explica.
- **El lector de comandos se arma al instalar** (desde 2026-12-22): no tiene copia. `guard-libs/sources.json` guarda
  la versión revisada (`reviewed`) y lo marca `built`. El instalador copia `scripts/lib/shell-parse.js` sólo si es esa
  versión; si no, no instala nada, lo dice, y el freno de antes sigue frenando. Cualquier cambio del lector pone en
  rojo el control hasta que quien mantiene lo revisa y corre `refresh`, que mueve `reviewed` sin copiar nada. No hay
  espera: sin una versión revisada no habría nada que instalar.
- Red: `scripts/tests/prod-access-guard.test.sh`, `tycon-prod-sql.test.sh`, `install-guard.test.sh`
  y los casos `40-prod-access-guard.json` / `41-production-notice.json` del banco.
- Registro de ayuda: `~/.claude/.tycon-pipeline/production.log` (nunca la sentencia, sólo su huella).

## Lo que el freno NO deja pasar aunque esté escondido (desde 2026-09-15)

Un comando puede esconder lo que ejecuta: `bash -c '…'`, `eval`, `python3 -c '…'`, un cuerpo de
heredoc, o un guion que el mismo comando escribe y corre. El freno mira **también adentro de esos
textos** — si no, un `bash -c` lee la contraseña de producción del Llavero sin que nada frene.
Y cuando el comando nombra bases y esconde lo que corre de una forma que no se puede ver (por
ejemplo `bash -c "$CMD"`, con la variable definida en otro lado), **frena y lo dice**.

Lo que el comando **sólo escribe** a un archivo y no corre (`cat > server.js <<'EOF'`, `tee x <<EOF`) es contenido,
no algo que se ejecuta: el freno no lo lee buscando servidores ni el Llavero. Vale sólo si el comando entero usa
`cat`, `tee`, `mkdir`, `touch`, `echo`, `printf`, `ls` o `true`, sin `$(…)` ni tuberías a otro programa, y
el archivo tiene nombre fijo, se crea o se pisa (no se anexa) y vive en tu carpeta o en una temporal, fuera de
carpetas ocultas y de `~/Library`. No puede llamarse como un guion que otro corre (`*.sh`, `*.bash`, `*.zsh`, `*.command`, `Makefile`,
`package.json`, `Dockerfile`, con mayúsculas o sin); si
ya existía, no puede ser un enlace ni tener permiso de ejecución; y el comando no puede asignar variables (`PATH=…`).
Con `<<EOF` sin comillas el shell ejecuta el `$(…)` del cuerpo: ese cuerpo se libera sólo si no tiene `$` ni comillas
invertidas (con `<<'EOF'` no se expande nada), y el delimitador va escrito simple (`EOF`, `'EOF'` o `"EOF"`). Ante cualquier duda (un permiso negado, una ruta relativa sin la carpeta
de la sesión) se juzga como siempre. Con cualquier otra cosa (`node server.js`, `bash < x.sh`, `cat >> ~/.zshrc`) se
juzga como siempre.

Lo que **no** se frena, a propósito, porque es trabajo de todos los días: buscar texto (`grep`,
`cat`, `echo`), preguntar si un cliente está instalado (`command -v sqlcmd`), listar servidores en
Azure sin nombrar ninguno, un `git merge` de rutina, o correr un guion del arnés que toca `.tycon/`.
Tampoco un `for` que nombra la puerta entre sus palabras y sólo lee:
`for f in prod-access-guard tycon-prod-sql; do grep -rl "$f" scripts; done` pasa. Para pasar, todo el comando,
también lo de adentro de cada `$( … )`, tiene que ser de lectores que no ejecutan lo que reciben (`grep`, `cat`,
`printf`, `wc`, `head`…), escritos sin ruta. Las palabras del `for` tienen que ser simples, y fuera de comillas
simples no puede haber paréntesis, corchetes ni llaves (fuera de los `$( … )`): zsh corre código con `*(e:…:)` y
`${(e)…}`. La variable del `for` es corta y en minúsculas (hasta cuatro caracteres, y no `path` ni `argv`). Tampoco
puede haber comillas invertidas, asignaciones, opciones de `printf` ni redirecciones que escriben (salvo a
`/dev/null`). Con `"$f"`, `| sh`, `xargs`, `find`, `rg` o `sort` adentro, frena como antes.
Medido sobre 4.000 comandos reales del dev: **0 frenados que no nombran bases**. El medidor
(`node scripts/production/measure-guard.js`) cuenta aparte lo que **no pudo** medir —tiempo agotado o
freno caído— y sale ≠ 0 si hay falsos positivos o algo sin medir: «no lo pude medir» no es «pasó
limpio».

### Los nombres se leen como los lee el shell

Comparar el texto del comando con los nombres protegidos —el catálogo, el
índice y la memoria— no alcanza. El shell transforma cada palabra antes de correrla, y
`rm -f ~/.claude/.tycon-pipeline/production-{index,memory}.json` borraría los dos archivos sin que nada
frene. Por eso el freno arma cada nombre como lo va a armar el shell, y juzga el resultado:

- **Llaves y rangos**: listas, llaves anidadas, `{h..j}`, `{01..10}`, `{,.bak}` y llaves en una carpeta.
  Entre comillas, escapadas o con un solo elemento quedan literales, igual que en el shell.
- **Formas de zsh**: la alternancia `(index|memory)` se expande como las llaves; `(N)` al final se saca y
  `**/` vale como `*`. Los operadores de glob extendido (`^`, `~`, `@(…)`) vuelven comodín la palabra.
- **Opciones del shell**: un comando con `setopt`, `shopt`, `emulate` o `set -o` cambia cómo se leen los
  nombres, así que lo que nombra en la carpeta protegida se trata como dudoso. `set -euo pipefail` y
  sus parecidas no cuentan: no cambian los nombres.
- **Comillas `$'…'`**: se decodifican antes de comparar; `$'production-\x69ndex.json'` es el índice.
- **Variables, modificadores y arreglos**: una variable que el propio comando define se reemplaza por su
  valor. Una que no define, un modificador de zsh (`$F:s/X/x/`) o un `${…}` con operador valen
  «cualquier cosa». Un arreglo vale todos sus elementos.
- **Mayúsculas**: `Production-Index.json` es el mismo archivo en el disco de macOS, y cuenta igual.
- **Todas las redirecciones**: `jq … 2>/dev/null > …/production-index.json` frena. Antes se miraba sólo
  la primera redirección del comando.
- **La carpeta de trabajo**: la cambian `cd`, `pushd`, `chdir` y `builtin cd`, con sus opciones; arranca
  en la carpeta de la sesión; `git -C` y `make -C` la fijan para su comando. Con `cd -` o un destino
  que no se puede leer queda desconocida, y entonces el nombre pelado del catálogo cuenta como protegido.
- **`xargs`**: si un comando anterior de la misma tubería nombra un archivo protegido o la carpeta
  protegida, el programa que corre `xargs` cuenta como escritura sobre eso. Un lector (`cat`, `jq`) pasa. Un
  intérprete (`python3`, `node`…) frena aunque su programa sólo lea, porque corre código que el freno no ve
  (`python3 -c` carga un `json.py` de la carpeta antes que el de verdad); el motivo no dice que escribe: dice
  que no puede asegurar que sólo lea, y sugiere `jq` o la herramienta de lectura. Lo que le llega se corta como
  lo corta `xargs`: en blancos y sin las comillas ni las barras de lo leído; con `-0`, en el carácter nulo; con
  `-d`, en ese carácter; con `-I`, por renglón (y si el comando no usa la marca, escrita entera y sin comillas,
  barras ni variables que la puedan armar, lo leído no le llega). Lee
  también el archivo de `-a <(…)`. A `parallel` le llega el dato en `{}` (y `{.}`, `{/}`…) aunque no tenga `:::`,
  en la carpeta de `--wd`, y el archivo que arma `--tmpl` con el dato es una escritura.
- **`find`** que borra (`-delete`) o corre un programa que escribe: como baja a las subcarpetas, se juzga
  cuando arranca en la carpeta protegida, en una que la contiene (`~`, `~/.claude`, un repo) o en una
  desconocida. Para saber si una carpeta contiene repos con catálogo mira hasta 5.000 subcarpetas; con más, o
  si no puede leerla, frena como «un nombre que el freno no sabe leer como el shell».
- **Sustituciones**: un `$(…)` en los argumentos de un programa que escribe frena si su texto nombra la
  carpeta protegida. Lo que imprime un `find` de una sustitución o de la tubería de un `read`
  (`rm $(find . -name …)`, `find … | while read f; do rm "$f"; done`) se juzga con las reglas del `find`, y lo
  que imprime una función que llama (`rm $(f)`), con su cuerpo y el de las funciones que ésa llama.
- **Funciones y trampas**: la llamada a una función corre su cuerpo con las variables de ese momento, también
  en `( f )`, `{ f; }`, `$(f)`, desde otra función y con lo que le llega por `<<<`, `< <(…)` o una tubería. El
  texto de un `trap` se juzga al ponerlo y otra vez al final del comando, con las variables de entonces.
- **Topes**: lo que el freno no termina de leer (más de 256 funciones o 64 llamadas distintas, un `parallel` de más de 64
  trabajos, un lazo de más de 64 comandos que entra a una tubería, más de 16 trampas) no se descarta: se juzga
  como un texto sin leer, que frena si nombra algo del alcance.
- **Bucles `for`**: las palabras de `for f in <palabras>` no se escriben; pasan a la variable y se juzgan donde
  se usan. `for f in $(ls ~/.claude/.tycon-pipeline/*.json); do cat "$f"; done` pasa; con `rm "$f"` adentro, frena.
- **Comodines y carpetas ocultas**: como en el shell, un comodín que no empieza con punto (`*-*`, `$ID-*`) no
  casa con una carpeta que empieza con punto; no se lo toma por la carpeta protegida. Si el comando cambia esa
  regla (`setopt globdots`, `shopt -s dotglob`), lo que queda en alcance es indecidible.
- **Intérpretes**: una variable sin resolver pasada como dato a `python3`, `node` y parecidos se trata como
  dato del programa, igual que antes; lo que frena es el nombre protegido escrito o una sustitución que lo nombra.

**La carpeta protegida**, para todo esto, es la raíz de `~/.claude/.tycon-pipeline/` o la carpeta
`.tycon/` de un repo, más cualquier nombre que empiece con `production` o `produccion`, sin distinguir
mayúsculas. Las subcarpetas del pipeline (`timing-history/`, `corridas-buzon/`…) no lo son: ahí estaban
casi todos los frenos falsos medidos. Lo que el freno no sabe leer **adentro** de ese alcance
frena, con su propio motivo. **Afuera**, no: `mkdir -p src/{a,b}` y `rm -rf "$TMP"/*` siguen pasando. Lo
que no escribe tampoco se frena: un `echo` que nombra el índice pasa.

**La medición.** Antes del arreglo se midieron 119 formas del shell, con zsh y bash reales: 65 no hacían
lo que tenían que hacer. De ésas, 59 pasaban tocando un archivo protegido y 6 frenaban sin tocar nada.
Las 119 son ahora una prueba (`scripts/tests/prod-guard-shell-forms.test.sh`), y 29 de ellas son casos
del banco. El umbral de siempre no cambia: 0 frenados que no nombran bases sobre los últimos 4.000
comandos reales.

## La clave del Llavero: cómo tiene que estar cargada

La carga la hace el `.command` que deja la puerta en el Escritorio, y eso está bien. Si alguien
carga la entrada **a mano con `-A`**, cualquier programa del usuario puede leer la contraseña sin
cuadro — y la puerta **se niega a usarla** y te dice que la borres y la vuelvas a cargar. Para
revisarlo: `tycon-prod-sql --verify` dice, clave por clave, quién puede leerla (y ahora **sale
≠ 0** si algo está mal, así que se puede llamar desde un guion).

La contraseña nunca viaja por los argumentos de un comando: iría a la lista de procesos, visible
para cualquier programa del mismo usuario mientras dura. Va por la entrada estándar.

## «Login failed» con la clave bien cargada: no recargues, mirá la config del cliente

🔴 **Si el servidor rechaza una clave recién cargada, puede no ser la clave.** El cliente que usa la puerta (`go-sqlcmd`) lee
`~/.sqlcmd/sqlconfig`, y si ahí hay un **contexto actual con usuario guardado, manda al servidor la
clave guardada ahí e ignora `SQLCMDPASSWORD`**, aunque reciba `-S` y `-U` explícitos. Una config
vieja con la clave mal guardada da «Login failed» siempre.

Se midió con un **servidor SQL de mentira** en la propia máquina que decodifica el usuario y la
clave del paquete de login (`scripts/tests/lib/tds-spy.py`): con la config presente el cliente
mandó la clave vieja; sin ella, la de la variable; con `-P`, la del argumento. Por eso la
puerta corre el cliente con `HOME` en una carpeta vacía —no ve ninguna config del usuario— y
`--verify` dice si esa config existe. Caso T32 de `scripts/tests/tycon-prod-sql.test.sh`, con
el cliente real y su control.

La regla: **un «Login failed» con `--verify` en verde NO es una clave mal cargada.**
Antes de pedirle a alguien que borre y recargue la entrada, hay que saber qué clave viajó de
verdad.
