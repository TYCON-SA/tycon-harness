# Los pendientes: la puerta (T-596, paso 1)

Para las tres sesiones que siguen: los conectores de plataforma (dos sesiones) y la mudanza de las deudas y las
propuestas de guías. Lo que hay hecho y lo que cada una tiene que respetar.

## La regla

Un pendiente del equipo se escribe, se lista y se cierra **sólo** por `scripts/lib/pending/pending.js`. Son pendientes
las deudas (hoy `tasks/todo.md`, DEF-…) y las propuestas de guías. Nadie los escribe en un archivo propio.

Lo que tiene otro dueño se lee y no se copia: el estado de las historias, los pedidos abiertos, la lista de firmas, las
propuestas de instintos (se deciden en la pestaña «Aprendizajes» del sitio) y las fichas del vigilante y de
dependencias (con su ciclo propio). Decisión del dueño del 6/12: no son tipos de pendiente, y la puerta los rechaza.

## La puerta

```js
const PD = require('<arnés>/scripts/lib/pending/pending.js');
await PD.run('pending.create', { kind, key, title, detail?, story?, short? }, opts); // → { id, created, warnings? }; lo que avisa el alta sale en `aviso`
await PD.run('pending.list',   { kind? }, opts);                             // → [{ id, kind, key, title, state: 'abierto' }]; y, si los sabe, `story` y `detail`
await PD.run('pending.close',  { id, outcome: 'hecho' | 'descartado', reason }, opts); // → { id, outcome }
// sólo el tablero: deja la ficha en curso con «<sesión> (<máquina>)»; si la tiene otra sesión, `ocupada` y quién
await PD.run('pending.take',   { id, session, machine, replace? }, opts);    // → { id, quien, taken, antes? }
// sólo el tablero: la suelta su dueña, o la coordinadora o una persona; otra sesión oye `ajena`
await PD.run('pending.release', { id, session?, machine? }, opts);           // → { id, released, antes? }
// sólo el tablero: una nota fechada y firmada, sin tocar el título ni el detalle
await PD.run('pending.note',   { id, session, text }, opts);                 // → { id }
// sólo el tablero: ata la ficha a una historia (o la desata con null) sin cerrarla
await PD.run('pending.link',   { id, story, session }, opts);                // → { id, story, linked, antes? }
```

- `kind`: `deuda` o `propuesta-guia`. Cualquier otro, también los de instintos, vigilante y dependencias, es `rechazado`.
- `key`: la clave del pendiente en su origen (`DEF-12`, el id del hallazgo), sin espacios. **Crear con una clave que ya
  está abierta devuelve ese mismo pendiente** (`created: false`): un proceso de la noche puede crear cada vez sin
  duplicar. En el sitio la clave también la mira el tablero al sumar una fila (T-1532): dos máquinas que la dan de alta a
  la vez reciben el mismo número, y la segunda oye `created: false`. Si una abierta dice casi lo mismo con otra clave
  (las palabras de su clave y su título, `similarTo`), el alta queda y avisa cuál (T-1547).
- `pending.js related --id <id>[,<id>…]` lista las abiertas que se parecen a las de un pedido, para sumarlas a su
  renglón «Cierra:» si también las resolvió. Sólo lee.
- `list` devuelve sólo los abiertos, y la lista entera o nada: una lectura cortada es `no_medido`, nunca `[]`. Cada
  pendiente trae además, si el conector los sabe, `story` (el id de su historia) y `detail`.
- `take` lo atiende sólo el tablero (con otra plataforma, `no_soportado`): la ficha queda «en curso» con `quien` =
  «<sesión> (<máquina>)», a la vista en el tablero y en `list` (campo `quien`). Si ya la tiene otra sesión, aunque sea
  en otra máquina, no la pisa: contesta `ocupada` (un motivo propio de `take`, fuera de los de la capa), con quién la
  tiene. El nombre pelado de la sesión, como lo escribe la oficina al verla trabajar, es de la misma sesión: se le suma
  la máquina, y la oficina no se la saca. Sin red no la toma: el cambio no queda en la cola. Después de escribir
  vuelve a leer; sin poder leer o escribir el tablero, nunca dice tomada. Parar o cerrar la sesión con su coordinadora
  la suelta, como a las demás fichas de la sesión. Tiene dueño una ficha en curso, firma, entrando, espera o trabada,
  salvo el «Sin sesión» que deja una sesión parada. `take`, `release`, `note` y `close` mandan con el cambio lo que
  leyeron de la fila antes de decidir (`visto`, el «antes» del sitio, T-1536): si otra máquina la escribió después de
  esa lectura, el sitio lo rechaza; así dos tomas no quedan las dos convencidas, ni una toma o una nota reabre una
  ficha cerrada en el medio. Límites: dos sesiones del mismo nombre en dos máquinas se confunden; y sin red, con la copia vieja, la que ya la
  tenía oye «ya lo era» aunque en el sitio la haya tomado otra.
- Que una sesión **nombre** una ficha de la puerta en lo que hace no se la da: la oficina mueve una ficha de la puerta
  sólo si ya es de esa sesión. Antes, la primera ficha que una sesión citaba al pasar quedaba a su nombre y `take` se
  la negaba a la que la iba a hacer (T-1010, T-1014).
- `release` y `take` con `replace` siguen la regla de cerrar o parar otra sesión (`coordination.js`, `namedSession`):
  la ficha de otra sesión la suelta o la pasa la coordinadora designada o una persona en su terminal (quien corre sin
  `CLAUDE_CODE_SESSION_ID`). La dueña suelta la suya con su sesión y su máquina. Cuando no es la dueña, una nota en la
  ficha dice quién la tenía. Soltarla la deja sin dueño y, si estaba en curso, en espera o trabada, sin empezar; una en
  firma o entrando sigue así. Como `take`, sin red no la suelta, y sólo dice suelta si al volver a leerla no tiene dueño.
  Límite: el nombre de la sesión dueña lo dice quien corre el comando, como en `take`.
- `note` la puede sumar cualquier sesión, tenga o no la ficha. Va en la nota de la fila como «[nota dd/mm hh:mm,
  <sesión>] <texto>», después del detalle y antes de la historia: el sitio no tiene otro campo para eso. `list` la
  devuelve aparte, en `notas: [{ cuando, autor, texto }]`, y el detalle queda como se anotó. Una nota nunca se rechaza
  por el tope de la nota (2000 letras, T-1399): si no entra, las notas más viejas pasan, enteras, al historial de la
  máquina que anota (`pendientes-historial.jsonl` de su carpeta de estado), y la primera nota de la ficha dice cuántas
  hay ahí y cómo verlas (`pending.js history --id`). Si sin notas viejas igual no entra, se corta el final del detalle
  y el entero queda en el historial. Lo mismo vale para la nota de un pase o de una suelta. Sin red la nota no llega a
  la ficha, pero queda en ese historial y la respuesta lo dice. Como `take`, con la escritura fallada vuelve a leer
  (T-1607): si la nota entró y la respuesta se cortó, es anotada; con el sitio, una que no se ve es `no_medido`, porque
  repetirla la duplicaría si entró, y el historial la guarda como «no sé si subió», no como «no subió». El historial no va a un campo nuevo de la fila: las
  máquinas sin actualizar rechazarían el tablero entero del sitio. Límite: el historial es de la máquina que movió las
  notas; la ficha nombra cuál. El texto es un renglón sin « · », que separa las notas. La sesión y la máquina no llevan
  paréntesis, «]» ni «·»: con ellos, una sesión firmaría una nota que parece de otra.
- `link` (T-1601) ata una ficha abierta a una historia, o la desata con `story: null` (`pending.js link --id
  <T-n>[,<T-n>…] --story <id>|none --session <nombre>`). Es para la ficha anotada suelta que resulta ser trabajo de una
  historia: cerrarla la sacaría de la cuenta de fallas abiertas, y anotarla de nuevo la duplicaría. Cambia sólo el
  «historia <id>» del final de la nota: la ficha sigue abierta, con su dueño y su detalle, y desde entonces `list` la
  devuelve con ese `story` (y `pending.js list --story` la muestra). Una nota firmada por la sesión dice de qué historia
  a cuál pasó: es el historial del cambio, y entra por el mismo camino que `note` (nunca se rechaza por el tope). La ata
  cualquier sesión; ya atada a esa historia no escribe nada (`linked: false`). Como `note`, va sin cola y vuelve a leer.
- `close` va sin cola, como `take` (T-1537): sin red contesta que no cerró, y con la respuesta cortada, `no_medido`.
  Antes un cierre sin red quedaba en la cola con «cerrado» ya contestado, y si otra máquina movía la ficha chocaba al
  salir y quedaba ahí, con la ficha abierta, sin que nadie se enterara.
- Un rechazo por una regla del tablero dice cuál (T-1541): el sitio manda la lista y la respuesta la trae en `detail`.
- Las respuestas son las de la capa de plataforma: `{ ok: true, value }` o `{ ok: false, reason, detail }`, con los
  motivos de `guides/integrations/platform-connectors.md`. La puerta valida los argumentos antes de llamar al conector
  y lo que devuelve después: lo que sale del contrato es `no_medido`.
- `opts`: los de la capa (`env`, `home`) y, para el tablero, `stateDir`. Las pruebas pasan `connector: 'site'` y una
  carpeta de estado temporal.

Lectores, sin copiar: `PD.readStories(repoDir)` (el frontmatter, por `story-index.js`; con una historia que no se pudo
leer, `no_medido`), `PD.readOpenRequests(repo)` (`change-request.list` de la plataforma del repo) y
`PD.readSignatures(home)` (`signature-list.js`).

## Dónde vive

- **Por defecto, el tablero** (`site-connector.js` sobre `board.js`, que decide sitio o máquina y encola sin red). El
  pendiente es una fila con `tema: pendiente/<kind>` y el título `<clave> · <título>`; `story` va en la nota
  («historia <id>»), no en el campo `historia`, que es de la fila del trabajo de esa historia. Son campos que el sitio
  ya acepta: no hace falta actualizar el sitio.
  - Antes de crear, listar o cerrar, lee el sitio (la copia de la máquina puede no tener lo que sumó otra). Una
    máquina con el tablero en el sitio que todavía no lo pudo leer contesta `no_medido`: no usa su tablero local.
    Una máquina que ya trabajaba con el sitio y lee que el sitio no tiene tablero, centro o disco pasa a su tablero local
    (lo decidió la historia 8.341: un sitio sin tablero nunca lo tuvo). La respuesta de la puerta lo dice en `aviso`
    (T-1533): desde ahí numera su tablero local, y sus T-n pueden repetir los del sitio.
  - El número del pendiente sale del tablero, no de la salida de `board.js` (en el sitio, la salida trae antes lo que
    se vació de la cola). Sin red, el número es `pendiente-n`, como en la cola.
- **Otra plataforma, sólo si el perfil la elige para el área `pending` y dice dónde.** Las dos claves van juntas en el
  perfil del equipo:

  ```json
  "integrations": { "platform": { "default": "<conector del código>", "pending": "<conector de los pendientes>", "pending_place": { "project": "acme/pendientes" } } }
  ```

  El `default` del perfil no la alcanza. La puerta llama a la capa con `pending.create`, `pending.list` y
  `pending.close`, que ya están en el contrato (`scripts/lib/platform/contract.js`, área `pending`), y le pasa el lugar
  en `args.place`.
- **Con la plataforma y sin `pending_place`**, la puerta no llama al conector: va al tablero y devuelve un `aviso`.
- Un perfil que no se puede leer, o un `pending_place` sin forma, no cae al tablero: la puerta contesta
  `sin_plataforma` y no escribe en ninguno.

### El lugar (`args.place`)

Lo lee **sólo la puerta**, del perfil del equipo. Ningún conector lee el perfil por su cuenta ni el
`.tycon/work-items.yaml` de la carpeta actual: un proceso de la noche puede correr en cualquier carpeta. Quien llama
a la puerta tampoco lo pasa: un `place` en los argumentos se rechaza. Cada conector valida su forma y contesta
`rechazado` si no es la suya. La forma de cada plataforma está en `guides/integrations/platform-connectors.md`,
§«Los pendientes del equipo»: el núcleo no nombra plataformas.

La configuración (`scripts/lib/tycon-config.js`) sólo mira la forma general: un objeto con valores de texto.

## Cómo se entera el tablero (con los pendientes en otra plataforma)

El pendiente se escribe **sólo** en la plataforma. El tablero lo lee con `pending.list` cada vez que se arma, sin
copiarlo. Una fila cerrada en la plataforma desaparece sola.

Quién lee:

1. **El sitio**, con un permiso de sólo lectura de la plataforma en su configuración del servidor. Nunca en el
   navegador ni en un repo.
2. **Si la organización no le da ese permiso**, cada máquina lee con el permiso de su dev y le pasa la lista al sitio,
   igual que hoy pasa la foto de la oficina.

Si la plataforma no responde (`no_medido`, `red`), el tablero lo dice y muestra lo último que leyó, con su hora. Nunca
la muestra vacía como si no hubiera pendientes.

## Para las sesiones de conectores

1. Se extiende el conector que ya está en `integrations/<plataforma>/`: se suman las tres operaciones a `operations` de
   su `integration.json` y a su `connector.js`. No se crea otro conector.
2. Un pendiente es un pedido de trabajo (un issue, una tarea) **en el lugar de `args.place`**, con una marca que lo
   distingue: la etiqueta `pendiente/<kind>` y la clave al principio del título, como en el tablero. `list` busca por
   esa etiqueta y devuelve sólo los abiertos; `create` busca la clave antes de crear. Lo primero que hace cada
   operación es validar `args.place` con la forma de su plataforma (la tabla de `guides/integrations/platform-connectors.md`,
   §«Los pendientes del equipo»).
3. Se reusa lo que ya tiene el conector para `work-item.create`, `work-item.find` y `work-item.close`.
4. La prueba: roja→verde contra el conector de mentira o la CLI de mentira que ya usan sus pruebas, con el caso del
   duplicado, el de la lectura cortada (`no_medido`) y el caso Windows. Más la conformidad de
   `scripts/tests/platform-contract.test.js`.

5. Las etiquetas `pendiente/<kind>` son sólo dos: `pendiente/deuda` y `pendiente/propuesta-guia`. Si para mostrar en
   el tablero algo de instintos, del vigilante o de dependencias un conector necesita leer por etiqueta, eso queda como
   lectura: no se crea ni se cierra por `pending.*`.

## Para la sesión de la mudanza

1. Cada escritor de hoy de las deudas (`tasks/todo.md`) y de las propuestas de guías pasa a
   `PD.run('pending.create', …)` con su `kind` y su clave de siempre. Los de instintos, vigilante y dependencias no
   cambian: el tablero los lee de donde ya están.
2. Cada lector pasa a `PD.run('pending.list', { kind })`. Lo que hoy cierra un renglón a mano pasa a `pending.close`.
3. Lo que ya está escrito se muda una vez, con un guion que crea cada uno por la puerta. Como crear no duplica, se
   puede correr dos veces.
4. El control de arranque (paso 3 del encargo) avisa si aparece un pendiente escrito fuera del tablero. Va con la
   mudanza o en su propio pedido.

## Falta (seguimiento)

- La versión mínima del arnés para `pending` y `pending_place` (`scripts/lib/org-config.js`, como `PLATFORM_SINCE`): es
  la etiqueta del merge de este pedido, que todavía no existe. Hasta entonces, una máquina vieja rechaza un perfil que
  traiga esas claves. Nadie las pone antes de que entre.

## Qué no cambia

- `board.js` y el sitio no cambian: el pendiente usa los campos que ya existen.
- Las operaciones nuevas no tocan a los conectores que no las declaran: la capa las contesta `no_soportado`.
- Casos de la puerta: `scripts/tests/pending-door.test.js`.
