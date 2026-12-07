# Los pendientes: la puerta (T-596, paso 1)

Para las tres sesiones que siguen: los conectores de Azure DevOps y GitHub, los de GitLab y ClickUp, y la mudanza de
deudas, propuestas y hallazgos. Lo que hay hecho y lo que cada una tiene que respetar.

## La regla

Un pendiente del equipo se escribe, se lista y se cierra **sólo** por `scripts/lib/pending/pending.js`. Son pendientes
las deudas (hoy `tasks/todo.md`, DEF-…), las propuestas de guías y de instintos, y los hallazgos del vigilante y de
dependencias. Nadie los escribe en un archivo propio.

Lo que tiene otro dueño se lee y no se copia: el estado de las historias, los pedidos abiertos y la lista de firmas.

## La puerta

```js
const PD = require('<arnés>/scripts/lib/pending/pending.js');
await PD.run('pending.create', { kind, key, title, detail?, story? }, opts); // → { id, created }
await PD.run('pending.list',   { kind? }, opts);                             // → [{ id, kind, key, title, state: 'abierto' }]
await PD.run('pending.close',  { id, outcome: 'hecho' | 'descartado', reason }, opts); // → { id, outcome }
```

- `kind`: `deuda`, `propuesta-guia`, `propuesta-instinto`, `hallazgo-vigilante` o `hallazgo-dependencias`.
- `key`: la clave del pendiente en su origen (`DEF-12`, el id del hallazgo), sin espacios. **Crear con una clave que ya
  está abierta devuelve ese mismo pendiente** (`created: false`): un proceso de la noche puede crear cada vez sin
  duplicar.
- `list` devuelve sólo los abiertos, y la lista entera o nada: una lectura cortada es `no_medido`, nunca `[]`.
- Las respuestas son las de la capa de plataforma: `{ ok: true, value }` o `{ ok: false, reason, detail }`, con los
  motivos de `guides/integrations/platform-connectors.md`. La puerta valida los argumentos antes de llamar al conector
  y lo que devuelve después: lo que sale del contrato es `no_medido`.
- `opts`: los de la capa (`env`, `home`) y, para el tablero, `stateDir`. Las pruebas pasan `connector: 'site'` y una
  carpeta de estado temporal.

Lectores, sin copiar: `PD.readStories(repoDir)` (el frontmatter, por `story-index.js`), `PD.readOpenRequests(repo)`
(`change-request.list` de la plataforma del repo) y `PD.readSignatures(home)` (`signature-list.js`).

## Dónde vive

- **Por defecto, el tablero** (`site-connector.js` sobre `board.js`, que decide sitio o máquina y encola sin red). El
  pendiente es una fila con `tema: pendiente/<kind>` y el título `<clave> · <título>`. Son campos que el sitio ya
  acepta: no hace falta actualizar el sitio.
- **Otra plataforma, sólo si el perfil la elige para el área `pending`**: `integrations.platform.pending: "github"`. El
  `default` del perfil no la alcanza. Entonces la puerta llama a la capa con `pending.create`, `pending.list` y
  `pending.close`, que ya están en el contrato (`scripts/lib/platform/contract.js`, área `pending`).
- Un perfil que no se puede leer no cae al tablero: la puerta contesta `sin_plataforma` y no escribe en ninguno.

## Para las sesiones de conectores (Azure DevOps y GitHub; GitLab y ClickUp)

1. Se extiende el conector que ya está en `integrations/<plataforma>/`: se suman las tres operaciones a `operations` de
   su `integration.json` y a su `connector.js`. No se crea otro conector.
2. Un pendiente es un pedido de trabajo (un issue, una tarea) con una marca que lo distingue: la etiqueta
   `pendiente/<kind>` y la clave al principio del título, como en el tablero. `list` busca por esa etiqueta y devuelve
   sólo los abiertos; `create` busca la clave antes de crear.
3. Se reusa lo que ya tiene el conector para `work-item.create`, `work-item.find` y `work-item.close`.
4. La prueba: roja→verde contra el conector de mentira o la CLI de mentira que ya usan sus pruebas, con el caso del
   duplicado, el de la lectura cortada (`no_medido`) y el caso Windows. Más la conformidad de
   `scripts/tests/platform-contract.test.js`.

## Para la sesión de la mudanza

1. Cada escritor de hoy (las deudas de `tasks/todo.md`, las propuestas de guías y de instintos, los hallazgos del
   vigilante y de dependencias) pasa a `PD.run('pending.create', …)` con su `kind` y su clave de siempre.
2. Cada lector pasa a `PD.run('pending.list', { kind })`. Lo que hoy cierra un renglón a mano pasa a `pending.close`.
3. Lo que ya está escrito se muda una vez, con un guion que crea cada uno por la puerta. Como crear no duplica, se
   puede correr dos veces.
4. El control de arranque (paso 3 del encargo) avisa si aparece un pendiente escrito fuera del tablero. Va con la
   mudanza o en su propio pedido.

## Qué no cambia

- `board.js` y el sitio no cambian: el pendiente usa los campos que ya existen.
- Las operaciones nuevas no tocan a los conectores que no las declaran: la capa las contesta `no_soportado`.
- Casos de la puerta: `scripts/tests/pending-door.test.js`.
