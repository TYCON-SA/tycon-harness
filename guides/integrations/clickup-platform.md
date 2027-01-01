# ClickUp para las tarjetas del equipo

En inglés: [clickup-platform.en.md](clickup-platform.en.md).

Esta guía es para el equipo que lleva sus tarjetas en ClickUp y su código en otra plataforma (GitHub, GitLab o Azure
DevOps). Es el caso de ClickUp para lo que los pasos del arnés dicen en neutro: «el pedido de trabajo» de la historia.
Los pedidos de cambio, la CI, la cola y los despliegues siguen en la plataforma del código. Cómo se arma un conector:
`guides/integrations/platform-connectors.md`.

El conector vive en `integrations/clickup/`. Habla con la API v2 de ClickUp por HTTPS, con el token de cada persona.

---

## Qué es cada cosa en ClickUp

| En los pasos del arnés | En ClickUp |
|---|---|
| el pedido de trabajo de la historia | una tarea, en la lista de su tipo |
| su tipo (historia, error, épica) | la lista donde nace: `lists.story`, `lists.bug` o `lists.epic` |
| su estado | el estado de la tarea; cerrada es un estado de tipo «done» o «closed» |
| la estimación | el tiempo estimado de la tarea (su campo nativo), en horas |
| las horas trabajadas | una entrada del registro de tiempo de la tarea |
| el épico de la historia | un enlace entre la tarea y la tarea del épico (no es subtarea ni dependencia) |
| lo asignado | las tareas abiertas del workspace asignadas a la persona del token, con su tipo según la lista |

Lo que el arnés no pasa a una tarea (la prioridad, un campo propio, una estimación en puntos sin sus horas) no se carga
en silencio: el paso lo recibe como «no soportado» con su nombre.

## Cómo se configura

**La organización**, en el perfil del equipo (`team-profile.json`): los pedidos de trabajo van a ClickUp y lo demás
sigue en la plataforma del código.

```json
{ "integrations": { "platform": { "default": "github", "workItems": "clickup" } } }
```

**El repo de historias**, en `.tycon/work-items.yaml`: el workspace y las tres listas. Los ids se copian de la dirección
de ClickUp (el número después de `/v/li/` en una lista, y el primero de la dirección en el workspace).

```yaml
org: "1234567"            # el id del workspace
state_active: "in progress"   # el estado al empezar la implementación (tiene que existir en la lista)
state_closed: "Closed"        # opcional: sin él, el cierre carga horas y comentario y no mueve la tarjeta
lists:
  story: "900100000001"
  bug: "900100000002"
  epic: "900100000003"
epic_links:               # opcional: el número de épica de la historia → la tarea del épico
  "4": "86b2x7k1q"
```

**Cada persona**, en su máquina: su token personal de ClickUp (Settings → Apps → API Token). Nunca va al perfil del
equipo.

```bash
node ~/.tycon/harness/scripts/setup/harness.js config set clickup.token
```

Se pega en la terminal, sin eco. También vale la variable `TYCON_CLICKUP_TOKEN`. Sin token, cada operación contesta
«sin credencial» con ese comando, sin llamar a ClickUp.

## Qué hace el arnés con la tarjeta

- **Al crear la historia**: crea la tarea en la lista de su tipo, con la descripción y los criterios, las etiquetas y
  el tiempo estimado. La descripción y los criterios que llegan en HTML se pasan a markdown, porque ClickUp no dibuja
  HTML; lo que ya viene en markdown llega igual, salvo que traiga alguna de las etiquetas que se convierten (un `<br>`
  en una tabla, un `<p>` en un bloque de código): entonces se convierte entero. Si la historia tiene épico, la enlaza con la tarea del épico; si el
  épico no existe o el enlace falla, la tarea igual queda creada y el aviso lo dice (reintentar la duplicaría). Un
  número de épica que `epic_links` no traduce no se busca en ClickUp: la tarea queda suelta y el aviso dice que hay que
  sumarla a `epic_links` de `.tycon/work-items.yaml`.
- **Al empezar la implementación**: la pasa a `state_active`. Un estado que la lista no tiene se rechaza nombrando los
  que sí tiene, sin tocar la tarea. Una tarea cerrada no se reabre sin que una persona lo pida.
- **Al cerrar**: primero carga las horas como una entrada del registro de tiempo, después publica el comentario y, si
  la configuración trae `state_closed`, la pasa a ese estado. Si falla el comentario o el cambio de estado, lo que ya
  quedó hecho se dice en un aviso; si fallan las horas, no hace nada más.
- **Buscar por etiqueta y lo asignado**: leen todas las páginas del workspace (la búsqueda, también las tareas
  cerradas y las subtareas). Una página que falla es «no medido», nunca una lista a medias.
- **Leer la tarjeta**: trae su título, su texto en markdown, su enlace y las cuentas de quienes la tienen, además del
  estado. El texto lo escribió una persona: el arnés lo guarda como dato y no lo muestra salvo que se lo pidan.

## Si el equipo usa además otra herramienta

La herramienta del equipo es una: ahí se crean, se mueven y se cierran las tarjetas. Si parte del trabajo está en un
workspace de ClickUp y la del equipo es otra, la organización lo agrega en el perfil, y la máquina de cada dev lee lo
asignado en las dos:

```json
{ "assigned": { "also": [{ "platform": "clickup", "org": "1234567" }] } }
```

`org` es el número del workspace, el mismo de `.tycon/work-items.yaml`. Con dos workspaces van dos renglones, y las
tarjetas de los dos quedan en una sola lista. La máquina las lee con el token de la persona, y no crea ni cambia nada ahí.
Cómo se ve en el sitio: `guides/organization-site.md`, «Lo que tenés asignado, en vivo».

## Los pendientes del equipo

Las deudas y las propuestas de guías van al tablero del sitio, salvo que el perfil del equipo elija ClickUp para
ellos: `integrations.platform.pending: "clickup"` y la lista en `integrations.platform.pending_place: { "list": "<id de
lista>" }`. Cada pendiente es una tarea de esa lista con la etiqueta `pendiente/<clase>` y la clave al principio del
nombre (`DEF-12 · …`). Crear con una clave que ya está abierta devuelve esa tarea, sin otra. Cerrar comenta el motivo y
la pasa al estado cerrado de su lista, y sólo cierra tareas con esa etiqueta que están en esa lista: las propias y las de
otra lista agregadas a ella, que pasan al estado cerrado de su lista de origen. Si la tarea queda sin la etiqueta al
crearla (una cuenta que no puede ponerla), el alta lo avisa: sin ella no se encuentra como pendiente. Usa el mismo token que las
tarjetas. Una lista que no se leyó entera es «no medido». Los escribe y los lee sólo la puerta de los pendientes
(`docs/pendientes-la-puerta.md`).

## Qué no hace

- No lee, crea ni mueve sprints: las tarjetas nacen en las listas fijas y el equipo las pasa al sprint a mano.
- No mueve la tarjeta a staging, a producción ni a terminado: eso lo hace el equipo.
- No asigna la tarea a la persona: ClickUp asigna por el id de la persona, que el arnés no conoce. El aviso lo dice.
- La foto nocturna de proyectos muestra la historia sin pedido de trabajo: esa foto guarda sólo ids numéricos.

## El token y la red

El token sólo viaja a `https://api.clickup.com` o a esta máquina. `TYCON_CLICKUP_API_URL` cambia la ruta de la API,
o la lleva a `127.0.0.1`, `localhost` o `[::1]` (el servidor de mentira de las pruebas); a cualquier otro servidor el
token no se manda. Una redirección no se sigue. Cada operación tiene un tope de tiempo (`TYCON_CLICKUP_DEADLINE_MS`, de
fábrica 2 minutos): alcanzado, la respuesta es «no medido».

Dos respuestas de ClickUp que conviene saber leer:

- A una tarea que nunca existió, ClickUp le contesta 401 «Team not authorized», no 404 (a una borrada, sí 404). En una
  ruta de tarea, el conector la informa como «no encontrado», no como un token rechazado.
- Si un pedido que escribe (crear la tarjeta, cambiarle el estado) sale pero no termina bien (vence el tope, se cae la
  conexión, se corta la respuesta o llega un 200 sin JSON), ClickUp pudo haberlo hecho igual. La respuesta empieza con
  «a medias» y dice que no se sabe si se hizo: antes de reintentar, buscá la tarjeta por su etiqueta, para no
  duplicarla. Si la conexión ni siquiera se abrió, es «red» y el pedido no salió.

## Cómo se prueba

Las pruebas del conector hablan con un ClickUp de mentira (`scripts/tests/lib/fake-clickup.js`), nunca con el real:
`node --test scripts/tests/platform-clickup.test.js`. Las rutas y los campos salen de la documentación pública de la API
v2. Antes de usarlo en un equipo, una prueba a mano con un token real y una lista de prueba:

```bash
node ~/.tycon/harness/scripts/lib/platform/platform.js work-item create --args '{"repoDir": "<repo de historias>", "title": "prueba del conector", "tags": ["prueba-arnes"]}'
node ~/.tycon/harness/scripts/lib/platform/platform.js work-item find --args '{"repoDir": "<repo de historias>", "tag": "prueba-arnes"}'
```
