# Publicación con espejo: el exportador

En inglés: [mirror-publishing.en.md](mirror-publishing.en.md).

> Script: `scripts/publishing/export.js`. Pruebas: `scripts/tests/export.test.js` (repos y configuraciones de mentira).

## Qué es y qué no es

El repo público es la fuente del arnés: lo que se escribe ahí es lo que sale. Hasta el corte a GitHub el arnés se
publicaba con **espejo**: los repos internos eran la fuente, y en cada publicación el exportador armaba una copia
pública. Esa copia ya no se arma: pedírsela al exportador (`--output`) sale 2 diciéndolo.

El exportador quedó como **control**. `--explain` clasifica el primer nivel de cada fuente, y la clasificación
(`whatShips`) la usan como biblioteca el freno de nombres nuevos, el control de historia interna, el reparto del repo
de mantenimiento y el instalador. No publica nada, no tiene remoto y no llama a ningún servicio. Lo ya publicado lo
revisa `verify` (§«La publicación»), y lo que se empuja lo mira el freno antes de publicar (§«El freno antes de
publicar»).

Los dos repos internos de antes —el arnés y `agent-skills`— son hoy uno solo, y la clasificación lo sigue leyendo como
dos fuentes partidas por ruta: `agents/**`, `skills/**`, `packs/**` y `.tycon/post-commit-ignore` son de
`agent-skills`, y todo lo demás, de `arnes`. Donde esta guía dice «Repo», es la fuente.

## Cómo se corre

```bash
# el primer nivel de cada fuente clasificado, las exclusiones fijas y las transformaciones (no escribe nada)
node scripts/publishing/export.js --explain [--json] [--harness <ref>] [--agent-skills <ref>]
```

- Las dos referencias son `origin/main` por defecto. Los repos se ubican como en el resto del arnés:
  `TYCON_GUIDES_DIR` (o el clon donde vive el script) y `TYCON_SKILLS_DIR` (o `~/.claude/agent-skills`). Si el commit
  del arnés es del repo único, las dos fuentes salen de ese commit y el otro clon no se busca.
- La configuración es la de `scripts/publishing/`: `allowlist.json` (pública), `replacements.json` y `denylist.json`
  (**privadas**). Las pruebas pasan otras con `--allowlist`, `--replacements` y `--denied`. Las privadas no viajan: en
  un clon del repo público no están, y `--explain` sale 2 hasta que se le pasan con `--denied` y `--replacements` (en
  la máquina de quien mantiene, las del clon del repo del equipo).
- **Salida**: `0` clasificado; una entrada sin clasificar o una exclusión fija que ya no cubre ningún archivo salen
  marcadas con 🛑 · `2` no pudo clasificar (una configuración rota, una referencia que no es un commit, un repo que no
  está) o se le pidió una copia. «No pude mirar» nunca es «limpio».
- Un valor vacío (`--harness ""`) es un error, no «el default».

## Qué entra: la lista blanca

`allowlist.json` dice, por paquete y por fuente, los globs que **entran** (`in`) y los que quedan **afuera** (`out`, cada uno
con su motivo en `reason`; `until` = la story que lo trae). Los globs son los del detector: `**` cruza carpetas, `*` y `?` no. Lo que no
cubre ningún «in» no sale: es una lista blanca.

Para que nada quede afuera ni adentro en silencio, **toda entrada del primer nivel de cada repo tiene que estar
clasificada**: la toma un «in» de algún paquete, o la cubre entera un «out» o una exclusión fija. Un archivo o
una carpeta nueva en la raíz hace salir 2 hasta que alguien decida. La tabla viva la imprime `--explain`; ésta la
compara con su salida la prueba `scripts/tests/publishing-guide-tables.test.js`, así que no se desactualiza en silencio.
En «Decisión», la primera palabra es la regla que manda sobre la entrada, y los globs de adentro son lo que entra o
queda afuera dentro de ella:

| Repo | Entrada | Decisión |
|---|---|---|
| arnes | `.advisors/` `.dashboard/` `.engram/` `_bmad/` `inbox/` _(del repo del equipo; no está en esta copia)_ `qa/` `specs/` `tasks/` | fija (ver abajo) |
| arnes | `pipelines/` | entra (núcleo): `pipelines/operations/**` (los pipelines que corre el repo de operaciones de cada organización); el resto de la carpeta, fija (ver abajo): la validación de cada pedido y sus plantillas son del repo privado |
| arnes | `perfil-equipo.json` _(del repo del equipo; no está en esta copia)_ | fija (ver abajo) |
| arnes | `README.md` `README.es.md` `INDEX.md` `INSTALL.md` `story-format.md` `story-format.en.md` `engram-version` `.gitignore` `.gitattributes` `.test-gate.yaml` _(del repo del equipo; no está en esta copia)_ `.githooks/` `adapters/` `build/` `claude-md-blocks/` `commands/` `integrations/` `mods/` `examples/` `docs/` | entra (núcleo) |
| arnes | `getting-started/` | entra (núcleo): `getting-started/reference.md` `getting-started/reference.es.md` (la referencia de la instalación, en los dos idiomas) y `getting-started/one-minute.md` `getting-started/one-minute.es.md` (el arnés en un minuto) y `getting-started/mac.md` `getting-started/windows.md` `getting-started/linux.md` (las guías de cada sistema) |
| arnes | `scripts/` | entra (núcleo), menos `scripts/tools/harness-map/*.json` _(del repo del equipo; no está en esta copia)_ (las exclusiones del mapa y la configuración de su versión pública: datos del mapa interno, que queda afuera; el código de la carpeta sí sale) `scripts/tests/fixtures/legacy-names-d1/` _(del repo del equipo; no está en esta copia)_ (nombra a propósito los nombres viejos), `scripts/tests/fixtures/legacy-names-f/` _(del repo del equipo; no está en esta copia)_ (la clasificación de los nombres viejos: su prueba se saltea sin el mapa del equipo), `scripts/publishing/public-repos.json` _(del repo del equipo; no está en esta copia)_ (lo leen el exportador, la sincronización y el reconocedor de repos del arnés, en el interno), `scripts/publishing/split.json` _(del repo del equipo; no está en esta copia)_ y `scripts/publishing/split.js` _(del repo del equipo; no está en esta copia)_ (el reparto del corte a GitHub: nombra las carpetas privadas y corre una vez, en el interno), `scripts/publishing/team-repo.js` _(del repo del equipo; no está en esta copia)_ y `scripts/publishing/team-layer.json` _(del repo del equipo; no está en esta copia)_ (publican la capa del equipo al repo privado del equipo: los corre el dueño), `scripts/ci/overlay-harness.js` _(del repo del equipo; no está en esta copia)_ (pone la copia de GitHub encima del checkout de Azure en los nocturnos del equipo, que quedan afuera, y usa el reparto), `scripts/controls-bench/evidence/` _(del repo del equipo; no está en esta copia)_ (salida cruda de corridas reales; las conclusiones están en las guías) `scripts/tests/fixtures/product-pipeline/` _(del repo del equipo; no está en esta copia)_ (los pipelines de un producto del equipo; sólo los usa una prueba que no viaja) y `scripts/nightly/dashboard/declared.json` (datos operativos del equipo: la copia lleva un sintético) |
| arnes | `guides/` | entra (núcleo), menos `guides/decisions/vuelta-atras-2026-08-31.md` _(del repo del equipo; no está en esta copia)_ (inventario de riesgo de la producción de un cliente) y `guides/decisions/revision-adversarial-engram-2026-08-25-codex.md` _(del repo del equipo; no está en esta copia)_ (fechado, y nada de lo que sale lo nombra) |
| arnes | `.engram-project` | afuera: prende la memoria del equipo; sin él, apagada es el default documentado |
| arnes | `.tycon/` | afuera: la configuración del equipo para este repo (revisores, portones, servidores de producción) |
| arnes | `CLAUDE.md` _(del repo del equipo; no está en esta copia)_ | afuera: la portada interna del repo del equipo; el público no la trae |
| arnes | `AGENTS.md` | afuera: el puntero a `CLAUDE.md` para las otras herramientas; el público no la trae |
| arnes | `.github/` | entra (núcleo): `.github/control-changes.jsonl` `.github/control-changes/**` (el registro de cambios de controles) `.github/ISSUE_TEMPLATE/**` `.github/pull_request_template.md` (los formularios de GitHub), `.github/CODE_OF_CONDUCT.md` `.github/CONTRIBUTING.md` `.github/SECURITY.md` (la comunidad) y `.github/workflows/**` (los flujos de GitHub) |
| arnes | `LICENSE` `NOTICE` | entra (núcleo): la licencia y los avisos de titularidad y de atribución |
| arnes | `artifacts/` _(del repo del equipo; no está en esta copia)_ `onboarding/` _(del repo del equipo; no está en esta copia)_ | afuera: páginas, charlas y onboarding del equipo |
| agent-skills | `agents/` | entra: en el núcleo `agents/*.md` (los revisores de un stack viven en su paquete, que llega con la capa del equipo) |
| agent-skills | `skills/` | entra: en el núcleo `skills/tycon-*/` (entre ellas tycon-create-epics), `skills/check-story-drift/` y `skills/tycon-create-story/` (las de un stack viven en su paquete, que llega con la capa del equipo). Afuera: `skills/bizuit-sdd/` _(del repo del equipo; no está en esta copia)_ (deprecada, no se publica), `skills/core/signalr-realtime/` _(del repo del equipo; no está en esta copia)_ (describe el producto de un cliente; sólo serviría reescrita) y `skills/tycon-pipeline/HISTORIA.md` _(del repo del equipo; no está en esta copia)_ (la historia de la skill, con casos del equipo) |
| agent-skills | `packs/` | entra: en el núcleo `packs/README.md` (la carpeta sin paquetes: los de un equipo llegan con su capa). Afuera: `packs/*/**` (cada paquete) |
| agent-skills | `.tycon/` | afuera: la configuración del equipo para este repo |

«Repo» es la fuente: las dos son partes de un mismo repo, partido por ruta (arriba, «Qué es y qué no es»). Por eso
agent-skills ya no trae un `.gitignore` ni un `README.md` propios —el del repo es el de la fila del arnés—, y de
`.tycon/` le toca un archivo: `post-commit-ignore`. Los controles del commit (`.githooks/pre-commit` y
`.githooks/pre-commit-checks`) son del arnés.

Los paquetes de un stack no van en el núcleo: un repo que no declara `packs:` activa los que diga `packs.default` (en
este orden: `TYCON_PACKS_DEFAULT`, el perfil del equipo y el archivo de la máquina; sin nadie, ninguno). En esta clave
el perfil del equipo gana sobre el archivo de la máquina.

`skills/tycon-create-story` y `skills/tycon-create-epics` salen: son de BMAD (MIT), modificadas por el equipo, y viajan
con su `LICENSE` original y un `NOTICE.md` de lo que cambió (la licencia del repo es Apache-2.0). La skill de SDD de
Bizuit está deprecada y no se publica (sus dos suites se van con ella). Las skills de terceros no figuran:
agent-skills no las versiona (§«Las skills de terceros»).

## Exclusiones fijas

Viven en el código (`EXCLUIDOS_SIEMPRE`), por repo y con su motivo, y **nunca salen, cubra lo que cubra «in»**: un
`**` o un `scripts/**` no es error, se filtran y se cuentan (`excluidosFijos`). Dos reglas las protegen:

- Una entrada de «in» que **nombra** una exclusión fija (el perfil del equipo, `tasks/x/**`) es un error de la lista.
- Una exclusión fija que cae bajo un glob de «in» en uso **tiene que coincidir con algún archivo** del commit. Si no,
  sale 2 con «exclusión fija sin archivo: … — ¿se renombró?»: así un renombre no publica en
  silencio lo que antes quedaba afuera. Las de «clase» (lo privado de la publicación en agent-skills, que hoy no tiene
  ninguno; el mapa de renombres, que el retiro borra; y las de nombre viejo) no piden archivo. Lo mismo vale para cada «out» de la lista y cada `afuera` privado que cae bajo un glob de «in»:
  sin archivo, «afuera sin archivo: … — ¿se renombró?».
- Un glob con `**` pegado a un nombre (`scripts/**.json`) es un 2: el detector lo lee como «cualquier cosa, cruzando
  carpetas» y la cuenta de qué exclusión cae bajo qué «in» no, así que dirían cosas distintas. Se escribe
  `scripts/**/*.json`. Tampoco se aceptan rutas absolutas ni segmentos `..`.

| Repo | Nunca sale | Por qué |
|---|---|---|
| arnes | `.engram/` `.dashboard/` `.advisors/` `inbox/` _(del repo del equipo; no está en esta copia)_ `tasks/` `specs/` `qa/` `_bmad/` | memoria, series, evidencia, hallazgos y planes del equipo |
| arnes | `guides/maintaining/incident-log.md` `guides/guide-update-proposals.md` _(del repo del equipo; no está en esta copia)_ `guides/decisions/telemetria-produccion-inventario-*.md` | casos nominados, propuestas internas, inventario de producción |
| arnes | `scripts/metrics/censo-*.json` `scripts/ci/product-parity.json` `scripts/ci/pipeline-debt.json` `scripts/metrics/corridas-buzon.json` _(del repo del equipo; no está en esta copia)_ | censos, productos y deuda por repo de cliente, la llave del buzón |
| arnes | `team-profile.json` _(del repo del equipo; no está en esta copia)_ `perfil-equipo.json` _(del repo del equipo; no está en esta copia)_ (de «clase»: el clon tiene uno de los dos, o los dos en la transición) | el perfil del equipo, con su nombre de hoy y el de antes, que sigue valiendo |
| arnes | `pipelines/**` | los pipelines del equipo (los nocturnos, el de pull request y sus pedazos compartidos) |
| arnes | `scripts/nightly/dependencies/repos.json` _(del repo del equipo; no está en esta copia)_ (de «clase») | la lista de repos del equipo que revisa el nocturno de dependencias |
| arnes | `commands/tycon-vigilante.md` _(del repo del equipo; no está en esta copia)_ `scripts/controls-bench/ultimo-*.json` | operación interna y resultados del equipo |
| arnes | `**/denylist*.json` `**/replacements*.json` | lo privado de la publicación: la lista de denegación y la tabla de reemplazos |
| arnes | `scripts/lib/renames.json` _(del repo del equipo; no está en esta copia)_ (de «clase»: el retiro lo borra) | el mapa de renombres a inglés: los nombres viejos no viajan |
| agent-skills | `skills/projects/` _(del repo del equipo; no está en esta copia)_ `skills/infrastructure/` _(del repo del equipo; no está en esta copia)_ | skills de proyectos de clientes y de la infraestructura de la empresa |
| agent-skills | `**/denylist*.json` `**/replacements*.json` (de «clase»: agent-skills hoy no tiene ninguno) | lo privado de la publicación, por si algún día aparece |
| los dos | los archivos privados de la publicación con su nombre viejo (de «clase») | el exportador las arma en cada corrida desde el mapa de renombres, así que esta tabla no las enumera: nombrarlas sería escribir las rutas viejas en una guía que viaja |

## Transformaciones con nombre

La clasificación no sólo dice qué archivos salen: dice también con qué contenido. Lo que describe algo que no viaja se
adapta por transformaciones deterministas, con nombre; la lista completa, con lo que hace cada una, la imprime
`--explain`. Las que más pesan en lo que miran el freno de nombres y el control de historia interna:

| Transformación | Qué hace |
|---|---|
| `revisores-de-paquete` | Un revisor de paquete sale entero o no sale: en el núcleo no va ninguna superficie de un revisor que declare un `packs/*/pack.json` (su `.md`, sus traducciones a Codex, su caso del banco). |
| `manifiesto-codex` · `linea-base-banco` · `catalogo-de-reglas` | Los archivos que mezclan revisores pierden la entrada o la sección de los que no salen. |
| `suites-json` · `suite-parts-json` · `suites-y-casos-fuera` | La entrada de `suites.json` (y la de `suite-parts.json`) de toda suite que no viaja se va con ella; las que se declaran en `suitesOutside` o `casesOutside` salen junto con su entrada. |
| `vaciar` · `sinteticos` · `public-texts` | Una clave declarada en `empty` queda vacía; un archivo declarado en `synthetic` es su sintético; un texto exacto de `publicTexts` pasa a su versión pública. |
| `internal-blocks` | Sale el texto de los bloques internos de los `.md`. |

Los JSON se editan en su lugar, sin re-serializarlos: los arreglos en una línea y las sangrías quedan como estaban.

## Los reemplazos

`replacements.json` (privada) tiene un par por real: su categoría (la de `denylist.json`), sus **formas** —cada grafía
con su propio anónimo y la misma caja, `AcmeCorp`→`ClienteA`, `ACME`→`CLIENTEA`, `acmecorp`→`clientea`— y, opcional,
`anonimoProsa` («Cliente A»), para los `.md`. Cuando el exportador armaba la copia, la tabla tapaba lo que se escapaba.
Hoy la lee el freno de nombres: muestra al lado de cada hallazgo con qué lo taparía (§«El núcleo sin nombres») y exige
un par por cada término de la lista. Una tabla inválida (dos reales con el mismo anónimo, una marca como palabra
suelta, una categoría inventada, una forma sin anónimo) es un «no pude mirar», y frena. El detector mira las mismas
variantes que la tabla alcanza —otra caja, dentro de un identificador, un cliente de varias partes escrito separado—,
con las mismas funciones de `detector.js`.

### La tabla real

Se armó con los términos de `denylist.json` y de las auditorías internas,
los autores humanos del historial de los dos repos (nombre, parte local del correo, forma corta), los nombres que las
suites ya tratan como personales (C-11 de `dashboard.test.sh`) y los usuarios de cada línea donde el detector marcó una
persona. Todo lo que entró a la tabla entró también a `denylist.json`, así el detector lo sigue viendo si una forma
nueva se escapa. El orden importa, porque los pares se aplican de a uno: primero la organización y los servidores;
después correos, nombres completos, usuarios y máquinas; recién después los nombres sueltos; y en cada familia de un
cliente, lo compuesto antes que lo corto (`AcmeBackend` antes que `Acme`, `ACME Portal` antes que `ACME`).

| Qué | Cómo queda | Por qué así |
|---|---|---|
| Clientes | un nombre inventado, una sola palabra, con la misma caja en cada forma (`Acme`, `ACME`, `acme`) | un identificador sigue siendo un identificador (`AcmeBackend`). Las palabras que ya usa el repo (`delta`, `radio`…) no se eligieron |
| Personas | `DevA`/`deva`, `Dev A`; en prosa, «el dev» y «otro dev»; correos a `…@example.com`; usuarios a `usuarioa`, `usuario-c` | las guías ya dicen «el dev»; los dominios de ejemplo (RFC 2606) no son correos de nadie |
| Máquinas | `Devas-Mac`, `equipo-deva` | conservan la forma de un nombre de host |
| Una forma que deriva de otra | la misma caja en las dos (`ACME Portal` → `BETA Portal`, como `ACME` → `BETA`) | una prueba arma el enlace desde el nombre del proyecto y lo compara con uno escrito a mano: si las dos formas se anonimizan distinto, el enlace no coincide |
| La organización de Azure DevOps | `org-del-equipo`, **por forma**: `dev.azure.com/…` y sus subdominios, `….visualstudio.com`, los remotos SSH, el usuario `…@`, `Build Service (…)` y la clave `org: '…'`; el GUID de la colección a un GUID de mentira | se reemplaza donde aparece como organización (una URL, un remoto, un usuario), nunca como palabra suelta |
| Servidores internos | un host de un dominio reservado (`.example`) | los servidores son internos; la web pública del producto sale tal cual. Con un dominio reservado la tabla de rutas de la regla BZURL (paquete bizuit) se sigue leyendo igual |
| Un cliente cuyo nombre, en minúscula, está dentro de una palabra común | distingue mayúsculas en el detector | en minúscula disparaba dentro de esa palabra; la forma en minúscula la cubre la tabla |
| `database.windows.net`, `azurewebsites.net` | ya no son términos: son patrones que encuentran el **host entero** | el sufijo es infraestructura pública; lo que nombra a alguien es el host, y así una excepción puede distinguir un host de mentira de uno real |
| Los clientes | cada término `cliente` de la lista de denegación con su par; si falta uno, el exportador sale 2 nombrándolo por su posición | la lista de clientes es una sola: los términos `cliente` de `denylist.json`, que también son los nombres que se tachan antes de mandar a un modelo. Una segunda lista, en otra guía, se desfasaba: medido, siete de sus nombres no estaban ni en la lista de denegación ni en la tabla |
| Abreviaturas y proyectos de un cliente | con su propio par, como el cliente: el prefijo de tablas y formularios, el nombre de un proyecto | aparecen como prefijo (`X_Tabla`) o solos, y ninguna regla general los deriva del nombre del cliente |

La tabla es privada: en lo que se publica no queda ninguna correspondencia entre un inventado y su real.


### Las excepciones del detector (`permitidos`)

Cada excepción nombra el **valor exacto** que permite, con su motivo — nunca un archivo entero: un secreto o un nombre
real nuevo en ese mismo archivo sigue saltando. Son de tres clases, las únicas admitidas:

1. **Valores inventados**: los que usan las pruebas —sembrados a propósito para probar que algo se detecta o se
   enmascara (la cadena de conexión de mentira de las suites del tablero, el JWT de ejemplo de jwt.io, la llave de ejemplo
   de la documentación de AWS, los correos del dominio de mentira `cliente-secreto`…), nombres de archivo o autores de
   commits de mentira— y los de ejemplo en la documentación (un servidor o un usuario de ejemplo).
2. **Código o documentación que nombra una clave sin tener ninguna**: la asignación que lee la clave de la
   configuración o la pide por teclado, dos constantes de la cuenta de tokens, el marcador que indica el largo de una
   llave en la documentación del SDK.
3. **Lo que la tabla ya anonimizó y el patrón genérico igual reconoce por su forma**: una ruta `/Users/usuarioa/`, el
   usuario@host de una URL de git de `org-del-equipo`. Un servidor de un cliente no entra acá: en lo que se publica va
   un host inventado entero (clase 1), nunca el real con una parte cambiada.

Un valor que codifica un nombre donde el detector no lo puede ver no se permite: se corrige en el interno. Por ejemplo,
un JWT de mentira que lleva un nombre en base64 pasa a llevar `{"sub":"dev"}`.

Aparte de las excepciones, dos correos que no son de una persona pasan en cualquier archivo (`emailsPermitidos`):
`arnes@tycon.com.ar`, el autor del único commit de cada copia, y `azure-pipelines@dev.azure.com`, la identidad de
servicio pública con que Azure Pipelines firma los commits nocturnos.

## Los controles

Los controles que miraban la copia armada —los enlaces, las rutas del README, las atribuciones, la compilación— ya no
corren: no hay copia. Quedan los que la clasificación comparte con el freno de nombres:

- **Nombres pegados**: el borde de palabra deja pasar `<Término>Project`, y como el detector usa el mismo borde, un
  nombre pegado pasaría los dos. Se buscan los términos con `palabra: true` como prefijo de un identificador y, los que
  no distinguen caja, en cualquier posición, en el contenido **y en las rutas**. Un pegado que **tiene que quedar** (el
  nombre funcional de un sitio que lleva pegado el de un repo) se declara en `permitidos` con su archivo y el
  identificador entero; con la excepción de otro archivo, o con otro identificador en el mismo, sigue frenando. En una
  ruta no hay excepción.
- **La lista de clientes del arnés**: son los términos `cliente` de la lista de denegación, y cada uno necesita su par
  en la tabla.

## Los papeles

Lo que un repo público necesita vive en su lugar en el repo, con el nombre ya puesto, y la lista blanca toma cada uno
con un «in» del núcleo:

- `LICENSE` (Apache License 2.0, el texto canónico de la ASF) y `NOTICE` (titular, marcas y una línea `* <ruta>` por
  cada derivada, con su origen, su licencia y su copyright).
- `README.md` (inglés) y `README.es.md` (castellano): la portada. El índice de guías que carga cada sesión es
  `INDEX.md`.
- `.github/CONTRIBUTING.md`, `.github/CODE_OF_CONDUCT.md`, `.github/SECURITY.md` y `.github/workflows/ci.yml`
  (§«La CI pública»).
- `scripts/setup/public-remotes.json`: la lista de remotos públicos,
  `{ "remotes": ["https://github.com/<organización>/<repo>"] }`. Con ella el programa de instalación reconoce un clon
  del público y sabe de qué repo baja la versión publicada.
- `scripts/setup/get-harness.sh` y `scripts/setup/get-harness.ps1`: los guiones de entrada de la portada (el bloque
  `install:script`), con la dirección del repo público ya puesta.

Los dos frenos de nombres los miran como a cualquier archivo que se publica.

## La historia interna

Lo publicado explica cada regla y su porqué; no cuenta la historia del equipo. El número de una story, el código de una
tanda, quién decidió algo y cuándo, el caso que motivó la regla con su enlace al registro de incidentes, una rama de
trabajo, un commit, una corrida o un número de pull request no llevan a nada desde afuera, y dicen con quién y sobre qué
trabaja el equipo. El caso concreto —qué producto, qué story, qué pasó— vive en el registro de incidentes, que no se
publica; la guía queda con la regla, escrita de modo que se entienda sin él.

Lo cuidan dos controles, y los dos viajan:

- **En la prosa**, `scripts/publishing/internal-history.js` mira lo que cada commit **agrega**: corre en el pre-commit
  y sobre el diff de cada pedido de cambio. «Prosa» son los `.md` de `guides/`, de la raíz, `getting-started/`,
  `.github/`, `claude-md-blocks/`, `skills/`, `commands/`, `agents/` y `packs/`, por la ruta con que salen; se mira el
  archivo entero, también los cercos de código.
- **En todo lo publicado**, también el código y las pruebas, `scripts/tests/internal-history.test.js` no deja pasar un
  número de pull request.

Las formas que el control de la prosa busca (el nombre de cada una es el que aparece en su mensaje):

| Forma | Qué ve | Qué se escribe en su lugar |
|---|---|---|
| `product-story` | una story con su número, atribuida a un producto, un repo o un cliente del equipo | qué pasó, sin el número ni de quién era |
| `story-number`, `story-bare` | el número de una story o de una épica del propio arnés, con la palabra o sin ella | nada: la regla se explica sola; un ejemplo genérico va como `story <N.M>` |
| `batch-code` | el código de una tanda de trabajo | nada |
| `owner-decision` | quién decidió algo, entre paréntesis o con su fecha | el motivo de la decisión |
| `case-label` | el rótulo con que una guía presentaba el caso que disparó una regla | «Por qué:» y el motivo |
| `incident-log` | un enlace o un ancla al registro de incidentes | el registro nombrado, sin enlace, o nada |
| `team-path` | una ruta, entre comillas invertidas, a un archivo del equipo que no se publica | lo que ese archivo decía, o un marcador (`specs/<story>.md`) |
| `pr-number`, `azure-run`, `private-commit`, `work-branch`, `debt-id` | un número de pull request o de corrida, un commit, una rama de trabajo, el identificador de una deuda | qué se midió o qué cambió, sin el número |

Cómo cuenta: por archivo, por forma y por lo que la identifica (el número de la story, el ancla del caso, el código de
la tanda), lo de después contra lo de antes. Busca por párrafo: una forma partida por el corte de renglón se ve igual.
Retocar un párrafo que ya traía una forma, renombrar una guía o mudarla dejando un talón no frena; lo que llega desde
un archivo que no era prosa o no se publicaba, sí; en un merge no es nuevo lo que traía cualquiera de las ramas; y un
archivo que empieza a publicarse se mira entero. Si el commit toca lo que decide qué se publica —la lista blanca, la
tabla, el manifiesto de un paquete, el exportador— se miran todos los archivos de prosa, no sólo los tocados. En el repo
del equipo «se publica» lo dice el exportador y se lee el texto como sale (sin los bloques internos; un papel, con la
ruta de su destino; y también lo que un paquete deja pendiente para la copia que une los paquetes); en el repo
público, todo lo versionado.

Lo que ya es del repo público no es historia interna: un pedido o un commit de ese repo llevan a algún lado desde
afuera, y el asunto con que GitHub mergea («Merge pull request #N from …») tiene la forma de un número de pedido desde
el pedido 100. Tres formas lo distinguen preguntándole al repo público, una vez y sólo si hay algo que distinguir
(`git ls-remote`, sin la API de GitHub): `pr-number` y el `#N` suelto de `azure-run` pasan si N es un pedido del
público; `private-commit`, si el commit es del público (este clon lo tiene y se llega a él desde una punta del
público). Lo de Azure sigue siendo interno: «PR N» sin numeral, «PR !N», «corrida N», «build N». El repo público es
`origin` cuando es de GitHub, o el que se pasa con `--public-remote`. Si no contesta, nada es suyo: esas formas frenan
como siempre, y el mensaje dice por qué.

Cómo falla. Sale 0 si no hay nada, 1 con hallazgos y 2 si no pudo mirar; el mensaje dice el archivo, la línea y la
forma, nunca el texto encontrado. Qué hace con eso lo decide el modo, escrito en `scripts/publishing/internal-history.json`
(uno para el control y uno por forma: vale el más bajo): `block` no deja crear el commit, con 1 y con 2; `warn` dice lo
mismo y sale 0. La variable `TYCON_INTERNAL_HISTORY` (`block`, `warn`, `0`) pisa el modo del control: un valor que no se
entiende frena, apagado lo dice en cada commit, y bajarlo por variable también se dice. **El control frena**: la prosa
que se publica mide cero, la cuenta la da `node scripts/publishing/internal-history.js --all` y una prueba que viaja la
exige. En el pre-commit, si falta el guion en un clon del equipo el commit no se crea: no poder mirar no es verde. Un
error del propio control también es «no pude mirar», nunca un 1 que parezca un hallazgo. La última línea de su salida
normal son siempre las cuentas (`internal-history: findings=… cannot_look=… mode=…`); en la validación un hallazgo o un
«no pude mirar» suman a las fallas, y una forma que quedó escrita en aviso se ve como un aviso de la corrida con la
cuenta; también se avisa si esa línea falta o si el control está apagado. El detalle queda en el registro del paso.
Cada commit que tocó prosa que se publica deja su decisión, por código, en el registro de frenos
(`scripts/lib/guard-record.js`, freno `internal-history`): frenó, avisó, pasó o se lo bajó con la variable.

Cómo se sale de un hallazgo: reescribir sin la forma; si es un ejemplo genérico, un marcador; y si es un **dato** —el
asunto de un merge que el filtro de las notas de versión tiene que reconocer, el ejemplo de la salida que una skill
tiene que producir— se declara en `scripts/tests/fixtures/internal-history-allowed.json` con su archivo, su forma, el
valor exacto y el motivo. Nunca un archivo entero, y una declaración que deja de aparecer donde dice es un error.

Lo que este control no mira: los guiones, las pruebas, los datos y los YAML (ahí la cita del caso en la cabecera de una
pieza sigue siendo la convención), y lo que la lista de formas no nombra. Para otra herramienta —el freno que mira el
nombre de una rama o un mensaje antes de publicarlos— exporta `scan(text, zone)`, que no toca el disco.

## La CI pública

Lo que corre la CI del repo público es UN guion del repo, `scripts/ci/public-ci.sh`, y el workflow
sólo lo llama: quien manda un cambio de afuera corre en su máquina lo mismo que la CI.

```bash
bash scripts/ci/public-ci.sh                                          # los siete pasos de siempre
bash scripts/ci/public-ci.sh --range origin/main...HEAD               # además, el freno de nombres en castellano
bash scripts/ci/public-ci.sh --clean-machine                          # además, la máquina limpia (usa la red)
bash scripts/ci/public-ci.sh --root <otro-clon>                       # sobre otro repo (por defecto, el del guion)
```

Los pasos, en orden y con una línea cada uno: `node --check` de cada `.js` versionado (`git ls-files`, no lo que haya en
disco) · `build/check.js` · `build/generate.js --check` · `suites-coverage.test.js` · `portable-suites.test.sh` · las
suites de `suites.json` que piden exactamente `["agent-skills"]` (de a cuatro, cada una en su HOME vacía y sin las
herramientas del vocabulario en el PATH, como las portables) · el banco de controles (`--tool both --baseline check`,
como el nocturno)
· con `--range`, `spanish-names.js --range` · con `--clean-machine`, `clean-machine.test.sh` en su
modo público (`TYCON_CLEAN_MACHINE=1` y `TYCON_CLEAN_MACHINE_SOURCE=<raíz>`: pedida de forma explícita y sobre ese repo).

- **No corta en el primer rojo**: corre todos y sale 1 si alguno no quedó verde; 0 sólo con todos verdes.
- **Un paso que no pudo correr es rojo**, con «no pude correr» y el motivo —falta su archivo o su herramienta, la
  historia no alcanza para `--range`, no hay ninguna suite que correr—. Nunca un salto. La excepción declarada es el
  tamaño de los controles: es un aviso y nunca frena, así que si no puede medir lo dice como aviso («no pude medir») y
  sigue verde.
- **No corre el detector** (necesita la lista privada, que no viaja) y no lee ningún secreto.
- **Sirve en los dos layouts**: en el repo único las skills son `<raíz>/skills`; en el repo del equipo se ubican con
  `scripts/lib/skills-dir.js`. En los dos exporta `TYCON_GUIDES_DIR` y `TYCON_SKILLS_DIR` para toda la corrida.
- **`TYCON_PUBLIC_CI_OUT=<carpeta>`** (opcional): la salida de cada paso (`<n>-<paso>.log`), el veredicto por suite del
  sexto (`agent-skills-suites.tsv`, una línea `✅|❌<TAB>raiz/ruta`, ordenadas; la salida de cada una en
  `agent-skills-suites/`) y el reporte del banco (`bench.json`). Sin la variable va a una carpeta temporal, que el
  resumen nombra. El resto de las variables está en la cabecera del guion.
- **`TYCON_PUBLIC_CI_PART=<parte>`** (opcional, 2026-10-14): corre sólo una parte de los pasos, para repartirlos en
  trabajos que corren a la vez. `checks` es todo menos las portables y el banco de controles; `controls-bench` es sólo
  el banco, que tarda unos 5 minutos y en su propio trabajo no alarga `checks`; `suites-<i>-of-<n>` es sólo la parte
  `<i>` de las portables, repartidas por peso con `scripts/ci/suites-shard.js` (juego `pr`). `checks`, `controls-bench`
  y las `<n>` partes de las suites juntas son la corrida entera; una parte sola no es el veredicto, y el resumen lo dice.
  La CI de GitHub corre así: una matriz Node × parte, con cinco partes de las suites, y el job `public-ci` junta todas.
- El sexto paso no corría `export-real.test.sh`, que corría este guion (adentro sería infinito); la suite se borró el 2026-10-13.
- **El repo lo decide `--root`, no el entorno de quien llama.** El guion saca al arrancar las variables que git le pasa a
  lo que lanza un hook (`GIT_DIR`, `GIT_INDEX_FILE`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`…): con ellas puestas listaría los
  archivos de otro repo, y una suite que arma repos de prueba commitearía en la rama de quien llama. Un `--root` vacío
  (la variable sin definir de quien llama) sale 2 con el uso: no cae al repo del guion.

El workflow es `.github/workflows/ci.yml` (adentro vive entre los papeles y llega
por un sintético, como los demás). Lo que tiene que cumplir lo verifica **por texto**
`scripts/ci/check-public-workflow.js <archivo>` —el repo no tiene un lector de YAML—, una línea por regla rota (0 limpio
· 1 reglas rotas · 2 no pudo leer):

| Regla | Qué exige |
|---|---|
| `triggers` | Corre en `pull_request`, en `merge_group` (la cola de merge, que prueba cada pedido combinado con los que entraron antes) y en `push` a `main`, y en nada más. |
| `pull-request-target` | Ese disparador no aparece en ninguna parte: corre el código del pull request con los permisos del repo. |
| `secrets` | No lee ningún secreto, tampoco el token por otro camino (con punto, por índice o volcando el contexto entero). |
| `uses-by-sha` | Cada `uses:` va fijado por el sha completo de su commit, con el tag como comentario. |
| `permissions` | Un solo bloque `permissions`, arriba de todo, con `contents: read`. |
| `fetch-depth` | El checkout trae la historia completa (`fetch-depth: 0`): la necesita `--range`. |
| `node-matrix` | La matriz (`strategy: matrix:`) es Node 24 y es la que se instala; aparte, el job `installer-floor` instala Node 22 (el piso del instalador), una vez y sólo ahí. |
| `range` | En un pull request y en la cola de merge, `public-ci.sh` corre con `--range origin/<base>...HEAD`. |
| `clean-machine` | Toda llamada a `public-ci.sh` lleva `--clean-machine`. |
| `aggregate-job` | El job `public-ci` corre siempre (`if: always()`), depende de todos los demás y falla si alguno no dio `success`. |
| `parts` | La matriz parte la corrida en `checks` y `suites-1-of-<n>` … `suites-<n>-of-<n>`, todas, en orden y una vez, y la parte llega al guion desde la matriz: una que falta deja suites sin correr y el veredicto igual verde. |
| `after-queue` | Cada job se saltea en el push a `main` que hace la cola de merge al entrar un pedido (quien empuja es `github-merge-queue[bot]`), y sólo en ése: la cola ya probó exactamente ese commit. Cualquier otro push a `main` corre entero, como el merge directo de un administrador que salteó la cola (la salida de urgencia); en un pedido y en la cola no cambia nada. El job `public-ci` suma la condición detrás de `always()`. |
| `shape` | Las líneas de código del archivo son EXACTAMENTE las que el control lleva adentro (`SHAPE`), en ese orden. |

🔴 **El job `public-ci` es el chequeo con nombre estable** que las reglas de la rama exigen: renombrarlo
deja los merges esperando un chequeo que no llega. Corre siempre porque un job que depende de otro que falló se saltea,
y un chequeo salteado cuenta como aprobado.

🔴 **`shape` es la red, y es a propósito.** Las doce primeras reglas dicen por qué algo está mal; pero una regla que busca
«lo prohibido» por texto siempre deja pasar otra forma de escribirlo —la opción dentro de un comentario de shell, la
llamada con otra ruta, un `|| true` que se traga el rojo, un `exclude` en la matriz, un `if:` en un paso, un job en estilo
flujo (`{ … }`), el token por índice, un escape `\x65`, un retorno de carro suelto que para YAML es un salto de línea—.
Medido: una revisión adversarial encontró trece clases así. En vez de una regla más por cada forma, el control lleva
adentro la forma exacta del `ci.yml` que hay: sacadas las líneas vacías y las que son sólo comentario, las líneas del
archivo tienen que ser las de `SHAPE`, literales (con su sangría y sin un comentario al final) y en ese orden. Sólo en las
dos líneas `uses:` el sha completo y el tag (`# vX.Y.Z`) pueden ser otros. Un `\r` que no va seguido de `\n`, un tabulador
o un carácter de control son rojo antes de mirar nada más; los finales de línea de Windows se aceptan. El rojo dice la
primera línea que no coincide: su número, lo que hay y lo que se esperaba.

**Cambiar el `ci.yml` es cambiar dos archivos en el mismo commit**: el `ci.yml` y `SHAPE` en
`scripts/ci/check-public-workflow.js`. No se arregla relajando la regla. Las dos reglas que buscan algo prohibido
(`pull-request-target`, `secrets`) miran además los comentarios. Al subir la versión de una acción no hace falta tocar
`SHAPE`: el sha se lee del tag (`git ls-remote https://github.com/actions/checkout 'refs/tags/v*'`) y el tag queda al lado.

Red: `scripts/tests/public-ci.test.sh` (portable; corre también adentro de la copia) —el guion sobre un repo de mentira
con un guion mínimo por paso, y el `ci.yml` real más copias alteradas: una por regla y una por cada una de esas
clases—. La suite corre entera con `GIT_DIR` y compañía apuntando a un repo de afuera, que al final tiene que estar
idéntico. El guion real sobre el repo entero lo corre hoy la CI pública misma, en cada pedido. Hasta el 2026-10-13 lo corría
también `export-real.test.sh`, en la copia y en el interno, y comparaba los dos veredictos.

Con `--clean-machine` el guion corre además `scripts/tests/clean-machine.test.sh` en su modo público (ver «La máquina
limpia»). Si ese archivo falta, el paso es rojo «no pude correr», como cualquier archivo que falta: no hay un
interruptor para saltearlo.

## La máquina limpia

`scripts/tests/clean-machine.test.sh` instala el arnés en un contenedor que trae sólo lo que la
portada declara como requisito —los dos `Dockerfile` de `scripts/tests/clean-machine/` son esa lista hecha ejecutable—,
con el bloque de instalación de la portada tal cual, y corre el esqueleto mecánico del pipeline sobre un repo de ejemplo
y sobre el plugin de ejemplo del paquete del stack. Mide también lo que pasa sin red, sin `python3` y sin `node`, y que
desinstalar deje la máquina como estaba. No trae Claude Code: su papel lo cumple la prueba.

```bash
TYCON_CLEAN_MACHINE=1 bash scripts/tests/clean-machine.test.sh   # modo interno: exporta las dos copias del árbol de trabajo
bash scripts/ci/public-ci.sh --clean-machine                     # modo público: sobre ese repo, como la CI pública
```

El modo interno, que armaba las dos copias con el exportador, ya no se usa: el exportador no arma copias. Mide el modo público.

- **Cuándo mide**: en el nocturno, en la CI pública y cuando se la pide con `TYCON_CLEAN_MACHINE=1`. En la máquina de un
  dev y en el control de cada cambio corre sólo lo que no usa Docker y sale NO MEDIDO con su motivo (salida 0): nadie
  construye imágenes sin pedirlo. Pedida y sin Docker, sale 1 diciendo por qué. Nunca verde sin haber medido.
- **Nunca se cuelga**: cada paso corre bajo un tope y hay un presupuesto total; el que se pasa sale en rojo con su nombre.
- **La copia entra a la imagen en una capa, nunca montada**, y el listado privado de reemplazos queda fuera de lo que
  ve Docker.
- En `suites.json` pide `["docker", "red"]` y corre sola (`exclusive`).

Qué mide caso por caso, las variables y los topes: la cabecera de la prueba. Su ficha, con la duración
medida: [harness-pieces.md](../harness-pieces.md) §`scripts/tests/clean-machine.test.sh`.

**Los bloques que requieren una integración.** Un bloque de `claude-md-blocks/` que declara en su primera línea
`<!-- requires-integration: <integración> -->` se escribe en `~/.claude/CLAUDE.md` (y en su espejo de Codex) sólo con
esa integración prendida: afuera, nadie recibe una regla sobre un servicio que no usa. El comentario nunca llega al
`CLAUDE.md` ni al espejo; al apagar la integración el bloque se quita solo en la corrida siguiente; y si no se puede
saber (configuración rota, sin `node`, integración que el lector no conoce, o un marcador casi bien escrito) no se agrega ni se quita nada, y el sync lo
dice. Hoy ningún bloque lo lleva: el último, el de las reglas de Azure DevOps, salió del `CLAUDE.md` y viaja con su
conector (`integrations/azure-devops/rules.md`), que lo muestra la primera vez que el agente usa esa CLI en la sesión
(`claude-md-blocks/retired.json` lo saca de las máquinas que lo tenían). `tool-names` y `background-execution` no lo llevan aunque nombran integraciones que se pueden
apagar, porque no dependen de ninguna. El primero es una tabla de nombres: dice cómo se llama cada herramienta si está,
y la fila de una que no está no manda a hacer nada. El segundo ofrece avisar por Telegram como una opción dentro de una
regla —correr en segundo plano lo que tarda— que vale igual sin él. Partirlos por integración sería cambiarles el
contenido, no decidir si se cargan. El mecanismo acepta cualquier integración: si mañana un bloque entero pasa a
depender de una, se marca en su primera línea y nada más. Red: `scripts/tests/integrations-off.test.sh` (T32).

## El núcleo sin nombres

**La regla**: lo que se publica —código, pruebas, guías, catálogo de reglas, instrucciones de revisores, pasos y
comandos— se escribe sin nombres reales. Pruebas y ejemplos usan **nombres neutros** (`acme` o «Cliente A» para un
cliente, `acme-sql.database.windows.net` para un servidor, `example.com` para un dominio, «el dev» para una persona); un
caso real vive con su nombre sólo en el repo del equipo (no se publica).

**Un nombre neutro no delata al real**: no conserva su inicial, ni su sufijo, ni su largo exacto, ni una palabra suya,
ni el rubro del cliente. Una tabla, un proceso, un proyecto o una clase de ejemplo es un nombre entero nuevo, nunca
«prefijo nuevo + nombre real»; y una lista de ejemplo no sigue a la real ni uno a uno ni en el mismo orden. Los
inventados de la tabla de reemplazos **no** se usan para escribir algo nuevo: cada uno corresponde a un real, y la
tabla sólo tapa lo que quedó escrito. Por qué: la lista de nombres puede dar cero y lo publicado traer datos internos
que la lista no ve.

**Lo que la lista ve de cada término**: no hace falta escribir cada forma. El detector deriva de cada término sus
formas partidas —con guion, guion bajo, pegado o `%20`; con tilde o sin ella; en singular y en plural; el host sin sus
puntos; partido con comillas, concatenado o en dos renglones— y una sigla pegada con su propia grafía en mayúsculas. Un
término de caja exacta (`mayusculas`) es un nombre y no se parte en una frase: `QuickReview` no prohíbe «quick
review». Cada patrón de la lista declara las muestras que tiene que ver (`ve`) y las que no (`noVe`), y una prueba las
corre; `internal-data-leftovers.test.js` barre las mismas formas con una lista sintética.

**El freno** (`scripts/publishing/new-names.js`, en el pre-commit): un commit que mete un nombre de cliente, persona,
servidor o máquina en un archivo que se publica **no se crea**. Mira lo neto, no lo agregado: por archivo, una
categoría y texto que aparece más veces después que antes (en un merge, más que en cualquiera de los padres), así que
retocar, mover o renombrar lo que ya tenía el nombre no frena. Mira lo que se publica como se publica (la clasificación
del exportador, `whatShips`), los nombres pegados a un identificador y la ruta de un archivo nuevo, y lee el índice que
git le pasa al hook. Frena también un término de `denylist.json` sin su par en `replacements.json`, una carpeta nueva de
primer nivel sin clasificar y el techo de nombres que sube sin un término nuevo.

**Cómo salir**, en el orden en que lo dice el mensaje: (a) un nombre neutro, o un sujeto genérico («un cliente», «un
servidor interno»); el mensaje muestra al lado de cada hallazgo con qué lo taparía la tabla si quedara, pero ese
inventado no es para escribirlo; (b) si es un caso, la regla y su porqué sin el nombre (el caso vive en el registro de
incidentes del equipo); (c) sólo si lo decide una persona y en un commit aparte, un `out` con motivo o una excepción de
valor exacto en `permitidos`. Una excepción que viaja en el mismo commit que el nombre que la necesita frena igual.

**Cuándo no mira y lo dice**: «no pude mirar» (la lista no se lee, git falla, la clasificación tira) frena; apagado con
`TYCON_NEW_NAMES=0` pasa y lo dice en cada commit. En un clon sin la lista ni el perfil del equipo calla: ahí no hay
lista por diseño (en la máquina de quien mantiene, la busca donde la máquina la declara: §«La máquina de quien
mantiene»). Cada commit que tuvo algo que mirar deja una línea de conteos —nunca un texto encontrado— en
`~/.claude/.tycon-pipeline/new-names.jsonl` y en el registro de frenos (freno `new-names`).

**El techo de nombres**: `scripts/publishing/names-ceiling.json` guarda, por paquete, cuántos nombres reales tiene
todavía lo que se publica. Está en 0 en los dos paquetes y lo cuida el freno de cada commit: sólo baja, salvo en el
commit que le enseña un nombre a la lista. La lista (`denylist.json`) es el control —con ella miran el freno y el
detector—; la tabla (`replacements.json`) es la red.

### Los nombres de repos y proyectos internos

Lo publicado no nombra los repos ni los proyectos internos del equipo y de la plataforma: desde afuera no llevan a
nada, y dicen con quién y sobre qué trabaja el equipo. Cada aparición cae en una de tres clases:

- **(a) Un repo o un proyecto del equipo** — se reescribe en la fuente: «un repo del equipo», «el repo del framework
  de plugins». Un dato de prueba que necesita un nombre usa uno neutro con la misma propiedad (el mismo nombre en dos
  cajas, un proyecto con `%20`).
- **(b) El nombre de un producto público de la plataforma** — queda: es la marca (el producto de formularios, el
  tablero, el servidor de procesos por MCP, `bizuit-bpmn-mcp`). Nombrado como repo, se reescribe igual.
- **(c) Un uso funcional** — queda, declarado: el nombre del sitio del host de plugins en cada servidor lleva pegado el
  del repo del framework, y tiene una excepción en `permitidos` con su archivo y el identificador entero.

Vale también para los archivos de la instalación (un comentario del instalador, el rótulo de un hook). Lo cuida el
freno de nombres, que no deja entrar una mención nueva.

### Los ejemplos con código real

Un ejemplo no lleva nombres del código de un producto: sus componentes, hooks, servicios, pantallas, historias y
archivos no nombran al cliente, pero delatan a quien tenga el código. Se inventan todos:

- **Un vocabulario neutro, parejo**: pedidos, artículos, remitos, etiquetas y sucursales de una «Acme» genérica. Dentro
  de un caso del banco, su revisor y su prueba, el mismo identificador real tiene el mismo neutro.
- **Cada real, un neutro distinto, que no lo delata** (abajo, «Los nombres inventados»).
- **Se reescribe la fuente; la lista queda de red.** Cada identificador real es un término de la lista de denegación
  —de caja exacta, y vale también pegado a otra palabra— con su par en la tabla. El freno de nombres no deja entrar
  uno en un commit.
- **Las historias de juguete del pipeline** (`skills/tycon-pipeline/scripts/tests/fixtures/stories/`) son inventadas,
  no historias de un producto recortadas: conservan la forma que mide su prueba, fijada en `stories-shape.json`.

Un nombre genérico que también existe como archivo en algún producto (`ErrorBoundary`, `access_token`,
`playwright.config`) no delata a nadie y no es término: obligaría a declarar como excepción cada uso corriente.

### Los nombres inventados

Un nombre inventado no puede parecerse al real que tapa. Medido con la regla de abajo: 80 pares de 217 (clientes,
personas, máquinas y ejemplos) traían un inventado que se parecía.

- **La regla.** Un inventado no conserva del real la inicial, el largo exacto ni una palabra de cuatro letras o más, y
  dos reales no comparten inventado. No cuentan el prefijo neutro del inventado (`acme`, `globex`, `demo`, `sample`),
  lo que las dos formas traen igual por convención (`use…`, `I…`) ni una palabra **estructural**, que nombra la clase
  de cosa y no la cosa (`Repository`, `Service`, `Backend`, `Tests`…).
- **La prueba.** Una prueba del repo del equipo mide la tabla entera; un par que no cumple sale nombrado por su número
  y su categoría, nunca por su valor. No viaja (lee la tabla privada), y sale 2 —«no pude medir»—, nunca un verde, si
  falta la tabla o si no hay ningún par que medir.
- **Después de un renombre masivo** se busca cada nombre viejo **sin bordes y sin distinguir mayúsculas**, y se lee lo
  que queda: el guion del renombre no ve el nombre escrito de otra manera (todo en mayúsculas, pegado a otra palabra,
  con `%20`).
- **Los viejos no vuelven.** Los inventados viejos entraron a la lista de denegación como **patrones**
  (`inventado-viejo-…`), uno por nombre, y no como términos: un término pide su par, y un par viejo → nuevo haría que
  dos reales compartan inventado.

## Las skills de terceros

**Lo ajeno se referencia, no se copia**. agent-skills traía unos 2.000 archivos de otros —cuatro skills con
licencia propietaria, que prohíbe guardar copias fuera de los servicios de su dueño y redistribuirlas— y la copia
pública no puede llevar nada de eso. La contrapartida es que cada dev tenga, carpeta por carpeta, el mismo contenido que
hoy; y eso se mide por contenido, no por nombre.

- **El manifiesto**: `scripts/publishing/third-party-skills.json`. Reparte todo lo versionado en agent-skills en tres
  universos: `own` (del equipo, por glob), `derived` (ajeno con cambios del equipo, como `skills/tycon-create-story` —que sale en la copia con su `LICENSE` y su
  `NOTICE.md`—, y
  las piezas del arnés que acreditan a otro, con licencia, copyright y de dónde se leyó) y `third_party` (ajeno: UNA
  entrada por carpeta, con `origin`, `commit` de 40 hexadecimales, `path` en el origen, `tree` —el hash de árbol de git
  de lo que tiene que quedar—, `omit`, licencia e `install`). La licencia no decide qué se baja: decide qué podría
  viajar en una copia, y para lo ajeno es nada. `install` sí: `download` (lo baja el paso), `official-plugin` (las
  propietarias: el paso no las baja nunca; vienen con el plugin oficial) o `retire` (se deja de declarar con el retiro).
- **El control sin red**: `node scripts/publishing/third-party-coverage.js [--json]` — cada ruta versionada en un solo
  universo, ninguna declaración muerta, ningún enlace simbólico versionado sin declarar y, mientras lo ajeno siga en el
  árbol, cada carpeta con el árbol declarado. Exit 0/1/2, como el detector. El pre-commit de agent-skills lo corre (sin
  el contenido, en milisegundos) cuando un commit toca `skills/`, `agents/`, `.agents/`, `.claude/` o un enlace: una
  skill de internet copiada sin declarar frena el día que se copia.
- **El paso del instalador**: `scripts/publishing/install-third-party.js`, desde `install-tycon-hooks.sh` y su gemelo
  de Windows en cada arranque. Restituye primero desde la historia de git del clon (sin red: el pull del retiro borra
  los archivos, no los objetos) y después, con el retiro hecho, desde el origen, verificando el árbol antes de escribir.
  Nunca borra ni pisa lo que no escribió; archivo por archivo con temporal y renombre; cerrojo contra dos arranques a la
  vez (el cerrojo es por clon, por su ruta real: por el enlace y por la ruta real es el mismo); tope de red de 20 s (`TYCON_THIRD_PARTY_NETWORK_BUDGET_S`); apagado con `TYCON_THIRD_PARTY=0`, y lo dice. Sin el
  plugin de las propietarias, una línea por día con los dos comandos para instalarlo
  (`TYCON_THIRD_PARTY_PROPRIETARY_NOTICE=0` la apaga). Su estado: `~/.claude/.tycon-pipeline/third-party-state.json`.
  **Si el pull del retiro quedó trabado** —el retiro borró un archivo ajeno que el dev tenía modificado y el pull con
  `--autostash` de la línea de arranque dejó el índice en conflicto—, saca del índice sólo esas rutas: el archivo del dev
  queda en el disco (y se nombra como modificado), el stash también. Otro conflicto lo nombra y no lo toca.
- **La prueba contra los orígenes**: `scripts/tests/third-party-origin.test.sh`, nocturna y con red: cada entrada tiene
  que dar su árbol en su origen; sin red sale NO MEDIDO, nunca verde. `third-party-real.test.sh` comparaba el manifiesto (hasta el 2026-10-13)
  con el agent-skills real; `pipeline.js tooling-expected` avisa si falta una skill que el pipeline invoca.
- **El detector** suma el patrón `foreign-license`: una línea con el aviso de copyright y la reserva de todos los
  derechos juntos, o el frontmatter de una skill propietaria, es hallazgo; la frase citada en prosa no.

**Agregar una skill de internet**: una entrada en `third_party`, nunca la carpeta copiada (INSTALL.md §«Agregar una
skill team-wide»). **Moverla de versión**: otro `commit` y otro `tree` en su entrada, revisados como cualquier cambio;
nada se actualiza solo. Hoy agent-skills
versiona sólo lo propio y lo derivado, cada destino de lo ajeno está en su `.gitignore`, y `.agents/`, `.claude/` y
`skills-lock.json` no se versionan. La equivalencia, carpeta por carpeta y con la tabla de diferencias
declaradas, la medía `third-party-real.test.sh` hasta el 2026-10-13 (T24, y T25
con la línea de arranque real). La copia pública no tiene la historia de agent-skills: su paso baja de los orígenes
(lo medía `export-real.test.sh`, sin red, hasta el 2026-10-13).

## Lo que la publicación recibe

*Esta sección es de antes del corte a GitHub: fija lo que tomó la primera publicación, cuando se exportaba y se
sincronizaba. Hoy el exportador no arma la copia, `plan`, `first` y `sync` salen 2 y `verify` da la parte (i) como «no
aplica» (§«La publicación»).*

Lo que la primera publicación toma de acá, sin volver a decidirlo:

- **Qué se publica**: la exportación `--package core,bizuit --single-repo` (el núcleo más el paquete del stack, en un
  solo repo).
- **A qué repo**: al que devuelve `readPublicRepo()` de `export.js`. El nombre vive sólo en
  `public-repos.json`, que no viaja, y acá no se repite.
- **La correspondencia de rutas** entre lo interno y lo publicado: `ajustes` y `renamed` del `--json` del exportador.
- **Antes de anunciar** el repo hay que activar el reporte privado de vulnerabilidades de GitHub: `SECURITY.md` lo da
  como canal y, sin activarlo, el botón no existe.
- **El chequeo que el ruleset exige** se llama `public-ci`: es el job agregador del `ci.yml` (ver «La CI pública»).
- **Las contribuciones**: el flujo de contribuciones que describe `CONTRIBUTING.md` —un pull request no se mergea en
  GitHub; lo aceptado entra al repo interno y vuelve en la próxima sincronización, y lo demás se cierra con su motivo—
  es el que la publicación implementa.

Y lo que le suma el programa de instalación:

- La copia trae el programa de instalación: `scripts/setup/harness.js` y `scripts/setup/harness/`, con la copia fija de
  arranque.
- `version.json` lo estampa la sincronización, y sólo cuando el árbol publicable cambió. El número es
  `YYYY.MM.DD.N`: la fecha del commit de la sincronización y el orden en ese día, contando lo que ya traen `main` y
  `mirror/sync`. El árbol del commit, y su trailer `Mirror-Tree`, es el final: el de
  la exportación más ese archivo.
- En el `--json` de `plan`, `first` y `sync`, `tree` es ese árbol final, `version` es el número y `exportedTree` es el
  árbol que dejó el exportador, sin el archivo.
- `verify` valida el archivo en una parte propia, la (i): contra los trailers de su sincronización y contra la regla
  del número. No exporta nada ni compara árboles, y un `main` que nunca trajo el archivo no es un hallazgo.
- La copia trae `scripts/setup/public-remotes.json`, con el que el programa de instalación reconoce un clon del
  público y sabe de qué repo baja la versión publicada (§«Los papeles»). Usar el arnés no necesita
  clon: la portada baja el guion por la API, sin credencial, y el guion instala la versión en `~/.tycon/harness`.
- Las dos ramas del repo público son los dos canales de instalación: `mirror/sync` es «al día» y `main` es «estable».
  Marcar estable es mergear el pull request de sincronización, sin etiquetas.

Si la publicación o el programa de instalación cambian algo de esto, cambia acá en el mismo commit. Red: una prueba
del repo del equipo busca cada punto en esta sección.

## La publicación

Hasta el corte a GitHub, `scripts/publishing/mirror.js` llevaba la copia del exportador al repo público y absorbía los
cambios ajenos (`plan`, `first` y `sync`). Desde el corte el repo público es la **fuente**: no hay copia que llevar, y
esos tres subcomandos salen 2 diciendo que ya no existen.

Queda `verify`: clona lo publicado y lo revisa con la lista privada, con toda su historia. El repo que revisa es el de
`public-repos.json` —el único lugar con su nombre—, leído con `readPublicRepo()` de `export.js`. Se prueba sin red
contra un repo de mentira (`scripts/tests/mirror.test.js`) y lo corre su pipeline (§«El pipeline de publicación»).

```bash
# lo publicado, contra la lista privada (sin token revisa lo que es público)
node scripts/publishing/mirror.js verify [--json] [--strict] [--report <archivo>] [--denied <f>] [--public-repos <f>]
```

**Empujar es instalar.** Las dos ramas del repo público son los dos canales de instalación: `mirror/sync` es el canal
«al día» (`latest`) y `main` el «estable» (`stable`). Quien pueda empujar a esas ramas llega a las máquinas que siguen
el canal (§«La llave de la App»).

**Qué mira `verify`.** Clona el repo entero, con **todas las refs que el servidor sirve** —ramas, etiquetas, las de
los pull requests y cualquier otra—, y revisa con el detector y la lista privada, todo en cero. Ante la duda mira de
más: lo que no se mira sale como limpio.

| Parte | Qué |
|---|---|
| (a) | el contenido de `main`, archivo por archivo |
| (a') | cada archivo de cada árbol alcanzable desde cualquier ref, **y el nombre de su ruta**: la historia pública conserva cada árbol mergeado y la lista aprende nombres nuevos |
| (b) | la lista de rutas de `main` |
| (c) | la identidad (autor y committer) y el mensaje de todos los commits y etiquetas —también las etiquetas anidadas, con el nombre que cada una declara—, el nombre de cada ref, y que el servidor no sirva ninguna ref de reemplazo |
| (d) | la descripción, el sitio y los temas del repo |
| (e) | el título, el cuerpo y la rama del pull request abierto de `mirror/sync` |
| (f) | ningún cambio ajeno sin absorber (§«Cambios ajenos») |
| (g) | ninguna alerta **abierta** del escaneo de secretos de GitHub (§«Alertas de prueba en GitHub») |
| (h) | con el repo público, el reporte privado de vulnerabilidades prendido, porque `SECURITY.md` lo ofrece como canal |
| (i) | el número de versión: el `version.json` de `main` y el de `mirror/sync`, cada uno contra su sincronización |
| (k) | las versiones: el título, la marca y las notas de cada una, la rama o el commit de donde se cortó, y el nombre de cada adjunto. Un adjunto subido es «sin leer»: su contenido no se baja |
| (l) | el título y el cuerpo de **todos** los pedidos y los issues, abiertos y cerrados; el nombre de la rama de cada pedido y el de su rama destino (siguen en la página del pedido con la rama ya borrada); lo que conserva la línea de tiempo —el título anterior de uno renombrado, una etiqueta o un hito ya borrados, el motivo con que se descartó una revisión—; y las etiquetas y los hitos del repo |
| (m) | los comentarios, de las cuatro clases: los de la conversación de un pedido o de un issue, los de revisión (en una línea del cambio, con el fragmento del cambio y la ruta que muestran), el cuerpo de cada revisión y los que se dejan sobre un commit (con la ruta del archivo, si la traen) |

**Con el público como fuente**, las partes que comparaban lo publicado con lo interno —(f), (i) y (j)— ya no tienen
contra qué, y el informe las da siempre como «no aplica». La opción `--direct`, que antes las apagaba, se sigue
aceptando y no cambia nada.

**Las partes (k), (l) y (m)** son lo publicado que no es git: lo que un `gh` tecleado en una terminal o la web de
GitHub publican sin pasar por ningún freno de la máquina. Se leen por la API, y cada lista **hasta su última página**.
Una página o un elemento que no se pudo leer deja su parte en «no pude mirar», y las otras se miran igual. Quedan
afuera, a sabiendas, las discusiones y la wiki: el repo no las usa y se apagan en su configuración.

**La identidad con el correo `noreply` de GitHub no es un hallazgo** en la parte (c): es la identidad con que se
escribe en el público, y la misma que exige el freno al empujar (§«El freno antes de publicar»). Lo que sí se sigue
mirando contra la lista son el nombre con que se firma y la cuenta que va adentro de ese correo. En los commits que
cuelgan **sólo** de las refs de pull requests de alguien de afuera, la identidad no se juzga con la regla genérica de
correos; los términos de la lista sí se buscan ahí.

**Cómo termina.** La salida nombra parte, categoría y lugar (archivo y línea, o commit), **nunca el texto hallado**, y
se refiere al repo como «el repo de public-repos.json», sin su URL. Sale 1 con hallazgos (§«Si `verify` da 1»),
aunque además no haya podido mirar algo: dice las dos cosas. Sale 2 si no pudo mirar alguna parte. Y sale 0 si no hay
hallazgos en lo que miró, con lo que no pudo medir —(g) sin un token que lea alertas, (g) o (h) sin permiso— listado
como «NO MEDIDO», nunca callado. Con `--strict`, cualquier «NO MEDIDO» es 2. En un repo privado (g) y (h) no existen:
salen como «no aplica» y no cuentan para `--strict`.

**El informe: `--report <archivo>`** deja en un archivo lo mismo que `--json` —el veredicto, cada lugar con lo que hay
que hacer, lo que no se pudo mirar; nunca el texto hallado—, también si `verify` frenó antes de mirar nada. De ahí arma
su aviso el pipeline. Las claves de `--json` están en inglés (`command`, `exit`, `message`, `strict`, `direct`, `private`,
`findings`, `notMeasured`, `notApplicable`, `couldNotLook`, `looked`, `pullOnlyCommits`); el mensaje en castellano va
en `message`.

## El pipeline de publicación

`mirror.js` no se corre a mano: lo corre el pipeline de publicación del equipo, registrado en Azure DevOps como
`public-leak-check` (hasta el 2026-10-13 se llamó `publicacion-espejo`). Así nadie tiene la credencial en su máquina. El archivo no nombra el repo destino: es el de
`public-repos.json`.

**Cuándo corre**: todos los días a las 09:00 UTC, después del tablero, y a mano. Un merge a `main` del repo interno
no lo dispara (`trigger: none`): desde el corte la fuente es el público. Lo fijan
`scripts/tests/trigger-without-docs.test.sh` y la prueba del pipeline (abajo, «El contrato»): quien le vuelva a poner
un disparo tiene que hacerlo a propósito.

**El modo directo.** Desde el corte el grupo de variables trae `TYCON_MIRROR_DIRECT=1` (para una ejecución a mano, el
parámetro `direct`): el público es la fuente, y el pipeline sólo verifica.

| `mode` | Qué corre | Quién lo encola |
|---|---|---|
| `sync` (por defecto) | En la ejecución diaria, `mirror.js verify --strict --direct`. A mano, nada: sale 2 | la ejecución diaria |
| `verify` | `mirror.js verify --strict --direct` | una persona |
| `plan`, `first` | nada: salen 2. Eran el ensayo y la primera publicación, de cuando el público era una copia | — |

La verificación no depende del encendido: con el modo directo corre aunque `TYCON_MIRROR_ENABLED` no sea `1`, porque
apagar la publicación no apaga mirar. La ejecución diaria es la única que mide sola las alertas del escaneo de secretos
de GitHub: hace falta el token, y el banco nocturno no lo tiene ni lo debe tener.

**Los frenos, en el orden en que corren**

1. **La primera etapa no baja nada ni toca la llave.** Sale 2 si la ejecución no es de `refs/heads/main`, si Azure no
   informa cómo se encoló (no decide a ciegas) o si el modo no corre con el modo directo.
2. **Una ejecución por vez.** El entorno `publicacion-github` tiene un candado exclusivo, y las ejecuciones esperan en
   orden.
3. **El commit bajado tiene que estar en `main`**, y se comprueba antes de bajar la llave. `mirror.js` usa la
   configuración de `scripts/publishing/` de ese mismo commit: el pipeline no le pasa `--denied` ni `--public-repos`.
4. **Ambiente sellado.** Los dos guiones que usan la credencial —el que pide el token y `mirror.js`— corren con una
   lista cerrada de variables: `PATH`, `HOME` y lo suyo. De todo lo demás que tenga el paso no les llega nada (ni otra
   base de la API o de git, ni opciones de node, ni intermediarios). Es una lista de lo permitido, no de lo prohibido.
5. **El modo se mira dos veces**: en la primera etapa y otra vez en el paso que corre `mirror.js`.
6. **No escribe en lo interno.** Saca una foto del clon antes y otra después; si difieren, la ejecución queda roja.
7. **Un 1 o un 2 de `mirror.js` deja la ejecución en rojo**, con su resumen en el registro del paso. Cada etapa tiene
   un tope de tiempo: 5 minutos la primera y 90 la segunda.

**Lo que no sale de la ejecución.** El token se registra como secreto antes de cualquier eco, y a `mirror.js` le llega
por una tubería, no en un argumento. La llave es un archivo seguro, y el paso que pide el token la borra apenas volvió
el guion, haya salido bien o mal; si no se deja borrar, el paso sale 2 **sin registrar el token**. El pipeline no sube
ningún artefacto.

**Qué necesita en Azure DevOps**

- El grupo de variables `publicacion-github`: `TYCON_MIRROR_APP_ID`, `TYCON_MIRROR_INSTALLATION_ID`,
  `TYCON_MIRROR_ENABLED` y `TYCON_MIRROR_DIRECT`.
- El archivo seguro `publicacion-github.private-key.pem`: la llave de la App (§«La llave de la App»).
- El entorno `publicacion-github`, con su candado exclusivo.
- Los tres autorizados **sólo** para este pipeline, y el archivo y el grupo con control de rama: sólo se entregan a una
  ejecución de `refs/heads/main`. Ese control es el que vale: el YAML de una rama se puede editar.
- El proyecto limita las variables que se pueden fijar al encolar (así protege `PATH` y `HOME`). Encolar este
  pipeline, editarlo y administrar el grupo, el archivo seguro y el entorno quedan sólo para el dueño del arnés,
  negados a las cuentas de servicio: una variable agregada al grupo llega al paso antes de que se selle el ambiente.

**El aviso.** Toda verificación que corre deja su informe en la carpeta temporal de la ejecución, y el paso «Avisar lo
que encontró la verificación» —que corre aunque el anterior haya fallado— le manda al dueño del arnés, por Telegram,
lo que encontró: cada lugar (nunca el texto hallado) y qué hacer con él, con lo que hay que rotar primero. **En verde
calla.** También avisa un «no pude mirar» y una verificación que no dejó un informe que se pueda leer; si había algo
que avisar y el aviso no salió, el paso es **rojo** y lo dice. **Con el repo privado**, lo que quedó sólo en la
historia de `main` —que ahí se acepta (§«Si `verify` da 1»)— no dispara el aviso: se cuenta en el registro del paso.
El texto lo arma `scripts/ci/verify-notice.js`; lo manda `scripts/lib/tycon-telegram-notify.sh`, con
`TELEGRAM_BOT_TOKEN` (secreta) y `TYCON_TELEGRAM_CHAT_ID` del grupo de variables, los dos con el ambiente sellado.

**Cómo se encola a mano**

```bash
# <id>: el número del pipeline public-leak-check en Azure DevOps
az pipelines run --id <id> --branch main --project <proyecto-del-arnés> --parameters mode=verify
```

Encolar una ejecución la decide el dueño del arnés.

**Una ejecución en rojo.** El paso que falló dice el código de `mirror.js`: con 1 hay hallazgos de `verify`
(§«Si `verify` da 1»); con 2 no pudo (faltó una precondición o GitHub no contestó). El registro dice dónde, nunca el
texto hallado. Los frenos del propio pipeline dicen por qué terminan antes de llegar a `mirror.js`: «La publicación
sólo corre desde refs/heads/main…», «No sé cómo se encoló esta ejecución (Build.Reason vacío)…», «modo directo: el
público es la fuente y no se sincroniza desde lo interno…», «No se pudo pedir el token de la App…» y «La ejecución
cambió un repo interno…».

**El contrato.** Una prueba del repo del equipo, `mirror-pipeline.test.sh`, lee el yml y además **corre sus pasos**,
sacados por su `displayName`, con un `node` de mentira y repos de juguete: lo que corre la prueba es, letra por letra,
lo que corre Azure. Fija la forma del yml por listas cerradas —las claves y los pasos, uno por uno—, así que
**agregar un paso, una clave o un parámetro obliga a tocar la lista de la prueba**. Quien cambie un paso corre esa
prueba. No viaja: prueba un archivo que no se publica.

## Cambios ajenos

*Esta sección es de antes del corte a GitHub: hoy el público es la fuente y `verify` da la parte (f) como «no aplica».*

Cuando el interno era la fuente, un **cambio ajeno** era un commit del `main` público que no salía de una
sincronización: alguien mergeaba en GitHub otro pull request o editaba un archivo desde la web. La sincronización lo
exigía **absorbido**, con una marca `Public-Commit: <sha completo>` en un commit del interno: el mismo cambio traído, o
un commit vacío con además `Public-Commit-Discarded: <motivo>` para descartarlo. Sin absorber, `sync` salía 1 sin
empujar nada. Hoy no hay sincronización: un commit escrito directo en `main` del público no es un cambio ajeno.

## Si `verify` da 1

Primero, qué parte dio 1 (la salida la nombra). Dos no son un nombre ni un secreto publicado, y tienen su salida
propia: (g), una alerta abierta del escaneo de secretos (§«Alertas de prueba en GitHub»; si el secreto es de verdad,
sigue acá), y (h), el reporte privado de vulnerabilidades apagado, que se prende en la configuración del repo. Las
partes (f), (i) y (j) ya no dan 1: con el público como fuente no corren (§«La publicación»).

Las demás dicen que en lo publicado hay algo que la lista privada no deja salir: un nombre real, un correo o un
secreto, en el contenido, en una ruta, en la historia, en la identidad o el mensaje de un commit, en un texto del
repo, o en una versión, un pedido, un issue o un comentario. **Cada hallazgo dice qué hacer**, en el renglón de abajo
de su lugar (y en el aviso que llega por Telegram). Depende de hasta dónde llegó lo hallado, no de qué es:

| Hasta dónde llegó | Qué se hace |
|---|---|
| Es un secreto, esté donde esté | **Se rota primero**: publicado, se da por comprometido. Después, lo que diga su fila |
| Cuelga sólo de una rama o de una marca | Se borra esa rama o esa marca: con eso deja de servirse |
| Está en una versión (su título, sus notas, un adjunto) | Se borra la versión, o el adjunto |
| Llegó a `main` | Se saca, y además se pide la purga al soporte de GitHub |
| Está en un pedido —en sus commits, su título, su cuerpo— | Se cierra el pedido y se borra su rama, y además se pide la purga: la referencia del pedido lo sigue sirviendo aunque la rama no esté |
| Está en un issue o en un comentario | Se borra o se corrige, y además se pide la purga: GitHub guarda el historial de ediciones |
| Está en la descripción, un tema, una etiqueta o un hito | Se corrige en la configuración del repo |

**Con el repo privado: no se recrea nunca.** Lo que se escapó se arregla por el camino de siempre y sale de `main`;
en la historia del repo privado queda, y eso se acepta. Si es un secreto (una clave, un token, una contraseña), se
rota: el repo no se toca. Mientras el repo es privado, el renglón de «qué hacer» de cada hallazgo no pide la purga, que
es para lo que ya es público, y el aviso por Telegram cuenta aparte lo que quedó sólo en la historia de `main`.

**Con el repo público**, en este orden:

1. Si lo hallado es un secreto, **primero se revoca** en su proveedor. Publicado, ya está comprometido.
2. Nadie mergea a `main` hasta que esté arreglado. El pipeline no publica nada, así que no hay nada que apagar:
   `TYCON_MIRROR_ENABLED` no cambia lo que hace con el modo directo, y la verificación diaria sigue corriendo.
3. Se arregla por el camino de siempre: rama, pedido y revisión.
4. Decide **el dueño del arnés**, entre las dos salidas que hay: crear el repo de nuevo —se pierden los issues, las
   estrellas y los pull requests— o pedirle a GitHub que purgue sus copias.

Dos casos de la parte (c) tienen su salida propia. Una **ref de reemplazo** (categoría `replace-ref`) se borra del
repo público —la borra quien lo administra—, y `verify` vuelve a 0: lo publicado no cambió, sólo se dejó de tapar. Y
un commit o una etiqueta con una **codificación que no se puede leer** no da 1 sino 2 («no pude mirar»): `verify`
sigue en 2 hasta que ese objeto deje de ser alcanzable desde alguna ref.

La historia pública **no se reescribe**: el ruleset de `main` prohíbe el force push, y una copia que alguien ya
descargó no se retira. Por eso el filtro es lo que corre antes de empujar (§«El freno antes de publicar») y `verify`
mira lo que GitHub sirve, con toda su historia.

## Alertas de prueba en GitHub

GitHub escanea los repos públicos buscando valores con forma de secreto de un proveedor (una llave, un token), y no
lee la lista de excepciones del equipo (`permitidos`). Las pruebas del arnés siembran valores así a propósito, para
probar que algo se detecta o se enmascara.

- **Lo que lo evita**: un valor de prueba **se arma por partes** —dos literales unidos, de modo que ninguna línea del
  archivo traiga el valor entero—, y en ejecución da lo mismo.
- **Si igual aparece una alerta por un valor de prueba**: en la pestaña de seguridad del repo se cierra la alerta del
  escaneo de secretos con el motivo «used in tests» y un comentario. Lo hace una persona con permiso sobre el repo, no
  la App (su permiso sobre las alertas es de sólo lectura). Después el valor se arma por partes.
- **La parte (g) de `verify` cuenta sólo las alertas abiertas**: una cerrada como «used in tests» deja de contar. Sin
  un token que lea alertas, (g) sale «NO MEDIDO», nunca «limpio».
- **Si el secreto es de verdad**, no es una alerta de prueba: primero se revoca, y sigue §«Si `verify` da 1».

## Cómo se cambia el nombre público

La publicación lee el nombre del repo público de un solo lugar: `public-repos.json`, que no viaja. Cambiarlo son tres
pasos, en este orden:

1. **Renombrar el repo en GitHub.** GitHub redirige la URL vieja para git y para la API, y la instalación de la App
   sigue al repo.
2. **Cambiar la línea de `public-repos.json`**, en un commit del repo del equipo.
3. **Actualizar lo que lo trae escrito en el repo público**: la lista de remotos y los guiones de entrada
   (§«Los papeles»), y las guías que lo nombran en prosa.

`mirror.js` y `github-app-token.js` lo leen con `readPublicRepo()` de `export.js`: cambiarlo no toca su código. Que el
nombre no se cuele en otro archivo del repo del equipo lo cuida una prueba de ese repo (`mirror-pipeline.test.sh`), con
sus excepciones declaradas, cada una con su motivo; cambiar el nombre pide cambiarlo ahí también.

## La llave de la App

La credencial de la verificación es una GitHub App de la organización, no el token personal de nadie. Está instalada
sólo en el repo público. Lee lo que `verify` mira —metadatos, administración, alertas del escaneo de secretos e
issues— y conserva los permisos de escritura que usaba la sincronización: contenido, pull requests y workflows.

Una App no tiene un token fijo: tiene una **llave privada**. Con ella `scripts/publishing/github-app-token.js` le pide
a GitHub, una vez por ejecución, un token de instalación limitado al repo de `public-repos.json` y a los permisos de
lectura que usa `verify`: la escritura que la App conserva no llega a la ejecución. El token vence solo en una hora, y
la verificación no lo renueva: entra en esa hora porque las revisiones de los pedidos se leen de a lotes. Los pide **por nombre**: un permiso que se le suma a la App no llega a la ejecución hasta que
se suma también a la lista de ese guion. Lee `TYCON_MIRROR_APP_ID`, `TYCON_MIRROR_INSTALLATION_ID` y
`TYCON_MIRROR_APP_KEY_FILE` (el archivo de la llave); toda falla sale 2 con el motivo, sin la llave ni el token.
`mirror.js` lo recibe en `TYCON_MIRROR_TOKEN`.

La llave se guarda en un solo lugar, como archivo seguro de Azure DevOps (`publicacion-github.private-key.pem`), y no
queda copia en ninguna máquina; la usa sólo el pipeline de publicación, y sólo desde `main`.

- **Dónde se revoca**: en GitHub, en la configuración de la App, sección de llaves privadas: se borra la llave. Sin
  ella no se piden tokens nuevos, y los ya emitidos vencen solos.
- **Cómo se rota**: se genera una llave nueva en la App, se reemplaza el archivo seguro por ella y recién entonces se
  borra la vieja.
- **Si se filtró**: se revisan en el repo público las ramas, las etiquetas, las versiones y los cambios de workflows,
  y se corre `verify`.

## El freno antes de publicar

Cuando el arnés se mantiene directo en su repo público, **una rama empujada ya es pública**: antes de cualquier pedido
o merge, y sin vuelta atrás (borrar la rama no borra los commits; siguen alcanzables por su identificador y, si hubo un
pedido, por la ref del pedido). El exportador y su detector dejan de estar en el medio. Lo que queda antes de publicar
es este freno, en tres lugares que comparten guion (`scripts/hooks/public-push-guard.js`):

| Mitad | Cuándo corre | Qué mira |
|---|---|---|
| El `pre-push` de git | En cada `git push`, con cualquier herramienta | Cada commit nuevo del empuje |
| El freno de `gh` | Antes de cada comando de una sesión del agente | El texto que un `gh` publica sin empujar |
| El paso de la validación | En la validación de cada pedido, siempre | Cada commit del pedido, su rama, su título y su cuerpo |

**Qué remoto es público.** Todo el que no sea de Azure DevOps ni una carpeta local (una carpeta se sigue hasta su
`origin`). Se decide con la dirección que git le pasa al hook, nunca con `origin`, y una dirección que no se sabe leer
es pública: comparar contra «el repo público» dejaría pasar un alias de ssh, una dirección suelta o una copia propia.
Sólo se mira un **empuje del arnés**, y lo es por cualquiera de tres señales: el árbol de trabajo trae
`scripts/install-tycon-hooks.sh`, lo que se empuja lo trae (una rama del arnés empujada parado en otra, o desde un repo
sin árbol de trabajo), o el remoto es un repo que el arnés declara suyo. En cualquier otro empuje, y hacia un remoto
que no es público, sale exactamente como sin el freno, sin leer la lista y sin una línea.

**Qué mira el `pre-push`**, en cada commit que ese remoto todavía no tiene —no en la diferencia neta: un commit que
mete un nombre y otro que lo saca dejan el nombre en la historia—. «Lo que ya tiene» sale de la punta remota que
informa git y de **lo que el propio remoto contesta** (el freno se lo pregunta en cada empuje). Las ramas de
seguimiento no se usan: no guardan de qué repo salieron, y después de re-apuntar un clon al repo público seguían
siendo las del repo anterior. Si el remoto no contesta —el freno espera 20 segundos y no pide claves—, se mira todo.

- el contenido y la ruta de cada archivo que el commit agrega o cambia, con el **detector completo** (los términos de
  la lista, y los patrones que no necesitan lista: secretos, correos, rutas de máquina). Un binario sin permiso, un
  enlace simbólico y un submódulo cuentan como «sin leer»;
- el mensaje, y el autor y el committer: el nombre contra la lista, y el correo tiene que ser un `noreply` de GitHub
  (`…@users.noreply.github.com`, o `noreply@github.com` como committer de un merge hecho en GitHub);
- el nombre de la rama o de la marca; en una marca anotada, además, el nombre que declara, su mensaje y quién la firmó;
- un número de pedido en un mensaje o en un nombre de rama (la forma la define `scripts/publishing/internal-history.js`;
  los números de story del arnés pasan). Esa forma pide un espacio antes del número y un nombre de rama no tiene
  espacios: el nombre se mira además con los separadores vueltos espacios (`arreglo/pr-123` cuenta). No cuenta un
  pedido del repo público —el asunto con que GitHub mergea, «Merge pull request #N from …», nombra uno—: el control le
  pregunta al remoto al que se empuja (en un rango o en un `gh`, al `origin` de GitHub) y, si no contesta, cuenta. Si
  ese control no está en el arnés que corre, los números no se miden y el freno lo dice;
- una cabecera de más en un commit (la marca que un merge incrusta): es texto que se publica con él;
- las **rutas vedadas**: `.engram/`, `specs/`, `tasks/`, `inbox/` _(del repo del equipo; no está en esta copia)_, `.advisors/`, `.dashboard/`, y las que sume la lista
  privada en `forbiddenPaths`;
- que la ref sea una rama o una marca: una nota, un guardado a medias o lo que publica `--mirror` no salen.

En un merge cuenta lo que no viene de ninguno de sus padres: lo que trae de la otra rama ya se miró en sus commits, o
ya está publicado. Borrar una ref remota no publica nada y pasa.

**De dónde sale la lista**, en orden: `TYCON_PUBLISH_DENYLIST` (un archivo) · el clon de mantenimiento que declara la
máquina (`harness.js config set paths.maintainers <carpeta>`) · el clon que la máquina mantiene (`paths.maintained`) ·
el arnés desde el que corre el freno. **Nunca el árbol que se empuja** (tampoco si la máquina declara ese árbol como su
clon): la rama elegiría con qué lista se la mira. Los dos primeros son una declaración: declarados y sin
lista es «no pude mirar», aunque más abajo haya otra. En una máquina **con el perfil del equipo que mantiene el
arnés** la lista es obligatoria: sin lista, no sale. Sin perfil y sin lista —alguien de afuera con su copia— corre lo
que no necesita lista, y lo dice en una línea. Lo mismo con el perfil de **otra organización**: la lista privada no se
le da a nadie de afuera, y exigírsela lo dejaría sin poder empujar nunca.

Al equipo dueño lo reconoce el `team-repos.json` del perfil **instalado** (al lado de `team-profile.json`, en el arnés
que corre el freno) cuando declara `maintainers`, el repo de mantenimiento donde vive la lista. Nunca el del árbol
que se empuja: un árbol que trae un perfil no cambia de qué organización es la máquina. Ante la duda es el equipo
dueño y la lista es obligatoria: sin `team-repos.json` (un perfil local, una instalación a medias), ilegible, de una
forma que el freno no conoce, o con el arnés que corre el freno adentro del árbol que se empuja.

**Casi nunca hace falta declarar nada.** En la máquina de quien mantiene, el clon interno ya está declarado como el
que la máquina mantiene (`paths.maintained`) y el freno encuentra la lista ahí. `paths.maintainers` es para cuando
ese clon deja de traerla (después del corte, cuando el que se mantiene es el público), y desde entonces hace más
que dar la lista: ver «La máquina de quien mantiene», más abajo. Al guardar cualquier clave,
`harness.js config set` les pregunta antes a los lectores de la configuración —el de este arnés y, en la cuenta real de
la máquina, la copia que el freno de producción tiene instalada en `/opt/tycon`—: si uno que aceptaba el archivo de hoy
rechaza el nuevo, no escribe nada y dice quién. Uno que ya lo rechazaba, o al que no se le pudo preguntar, no frena: se
escribe y se avisa. La copia del freno de producción se actualiza sólo reinstalándolo, con su propio
instalador: con una vieja, la clave nueva no se guarda hasta reinstalarlo, y mientras
tanto la lista se declara con `TYCON_PUBLISH_DENYLIST` en el perfil de la terminal. Por qué: una clave
guardada sin que el lector la conozca deja inválida la configuración de la máquina.

**Cuándo no sale**, y con qué código: `1` hay hallazgos · `2` no pude mirar (sin la lista, un objeto que no se deja
leer, el tope de tiempo de 120 segundos —`TYCON_PUBLIC_PUSH_LIMIT_MS` lo cambia; vencido, no sale—, las líneas de git
mal formadas o que no se pudieron leer, el control de números de pedido roto). «No pude mirar» nunca es verde. La salida
dice **dónde** —archivo y línea, «el mensaje del commit X», «la ref nº N del empuje»— y la categoría; nunca el texto
encontrado, ni una ruta o un nombre de rama que sean ellos mismos el hallazgo.

**Cómo se sale de un freno falso.** Con una excepción con motivo en la lista privada (`permitidos`), como en el
exportador (§«Las excepciones del detector»). No hay variable que apague el freno, y las que dicen de dónde salen la
lista y el freno (`TYCON_PUBLISH_DENYLIST`, `TYCON_GUIDES_DIR`, `TYCON_HOME`) son de las pruebas: el freno de la sesión
no deja correr un `push` ni un `gh` que publica con una de ellas en la misma línea; tampoco con las que le sacan a git
su carpeta de hooks (`HOME`, `GIT_CONFIG_GLOBAL`, `-c core.hooksPath=…`). Si lo frenado es de verdad, se
saca de la **historia** de la rama, no sólo de la punta; y un secreto que llegó a un commit se da por comprometido: se rota.

**Por qué lo pone el instalador.** Con una carpeta global de hooks (`core.hooksPath`), git ignora el `.githooks/` de
cada repo: un `pre-push` del repo no lo llamaría nadie. El instalador deja `scripts/hooks/git-pre-push-global.sh` como
`pre-push` de esa carpeta, así corre desde cualquier clon, también uno recién hecho. El `pre-push` que la persona ya
tenía pasa a `pre-push.local` y corre primero, con la misma entrada; si rechaza, rechaza (y si está y no se puede
ejecutar, se dice). El despachador llama al freno del arnés **instalado**, no al del árbol que se empuja: una rama no
se juzga con su propia versión del freno. Y no decide nada más: si el remoto es público y si el empuje es del arnés lo
decide el freno. Sólo si el freno no se puede correr (falta el guion, falta `node`) decide él, y el empuje sale
únicamente hacia lo que claramente no es público, o cuando nada dice que es del arnés. `.githooks/pre-push` hace lo
mismo en un clon con carpeta de hooks propia; sin arnés instalado le presta al despachador el freno de su propio árbol
(con un argumento, no con una variable).

**El freno de `gh`.** Un pedido, un comentario o una versión creados con `gh` publican texto sin pasar por `git push`.
Todo `gh` que no esté en la lista cerrada de **lectura** (`view`, `list`, `status`, `checks`, `diff`, `checkout`,
`download`, `clone`, `gh api` con `GET`, una consulta de GraphQL, y los grupos que no publican texto; la lista vive en
`integrations/github/scripts/command-reader.js`) y que apunte al repo público del arnés —porque se corre en un clon con un
remoto público, o porque lo nombra con `--repo`, `GH_REPO` o la ruta de `gh api`— se revisa: cada valor de opción
(salvo lo que elige algo que ya existe: el repo, la rama base, un commit),
cada archivo que lee (`--body-file`, `--notes-file`, `--input`, `campo=@archivo`) y cada archivo que sube, con su
nombre. Lo que la terminal arma antes de correr no se puede leer, y lo que no se puede leer no sale: una sustitución
`$(…)`, una variable, la entrada estándar, el editor, la web. Tampoco un `gh` que publica pasado como texto a una
terminal (`bash -c "gh …"`, `iex "gh …"`, `cmd /c`, `eval`, `ssh`; por una tubería o en un bloque; guardado en una
variable de la misma línea), ni el código de una línea que lo ejecuta dado a un intérprete (`python3 -c
'os.system("gh …")'`, `node -e`, `ruby -e 'system "gh …"'`): se corre el `gh` directamente. Un `gh` de lectura corrido de esas formas pasa. El mismo texto dado a otro programa —`git commit -m "… gh pr create …"`, un `grep`, un `sed`— es un dato
y pasa.

**Escribir archivos por la API es un empuje, y frena.** Una llamada que escribe un archivo en una rama —la API de
contenidos (`PUT` o `DELETE` sobre `repos/<o>/<r>/contents/…`), la de datos de git (`git/blobs`, `git/trees`,
`git/commits`) o la mutación `createCommitOnBranch`— deja un commit en el repo sin `git push`. Las reglas del empuje
(este freno sobre cada commit nuevo y las del repo) corren sobre commits locales, y ése nunca lo fue: frena siempre,
diga lo que diga el texto, cuando va al repo público del arnés o no se sabe a dónde va. También frena con una ruta o
una consulta que la terminal arma o que no se lee. Leer por la API (`GET`, una consulta de GraphQL) pasa. El camino es
el de siempre: el cambio en una copia local, un commit y `git push`. Mover una rama (`git/refs`) es otra forma: la mira
el freno de la sesión que pide la firma de saltear la CI.

**Qué cubre y qué no.** El freno de `gh` cubre el accidente, no la evasión. Lee la línea de comando: no ve un `gh`
adentro de un guion que esa línea corre, ni armado a pedazos adentro de un texto, ni un programa que no es una terminal
y ejecuta una opción suya (un alias de git que empieza con `!`). Tampoco un `gh` tecleado en una terminal, ni la web de
GitHub. Todo eso lo mira después la verificación de lo publicado, y del lado de GitHub las protecciones del repo.

**Cuando no se sabe a qué repo va**, se mira igual, como si fuera al público: un `cd` a una variable, a una carpeta que
no está o con un comodín, o adentro de un subshell, un repo en una variable, `GH_REPO` puesto de una forma que el freno no sigue (como lo pone PowerShell), una
mutación de GraphQL. Un texto limpio pasa; uno con un hallazgo, no. Sólo lo que se sabe que va a otro repo no se mira.

**Un archivo se mira si el `gh` corre solo.** El archivo se lee antes de que corra el comando: si otro comando de la
misma línea puede escribirlo (`echo … > cuerpo.md && gh pr create --body-file cuerpo.md`), lo que se miró no es lo que
se publica, y no sale. La forma que sí se lee:

```bash
# el texto en un archivo escrito antes, en otra llamada
gh pr create --title "feat: el título" --body-file cuerpo.md
# o el bloque con el delimitador entre comillas
gh pr create --title "feat: el título" --body "$(cat <<'EOF'
El cuerpo, tal cual.
EOF
)"
```

Es un freno de la sesión del agente: un `gh` tecleado en una terminal, la web de GitHub u otra herramienta no pasan por
él. Eso lo mira la verificación de lo publicado, de noche (§«Si `verify` da 1»).

**En Windows, hoy**, el freno de `gh` frena igual si el asistente lanza el hook por el bash de Git o por PowerShell, como
todos los frenos que corren antes de una herramienta: contestan con un JSON, que no depende de la consola. La excepción
es un freno escrito en bash en una máquina sin el Node propio del arnés (T-1666). Los que corren al cerrar el turno y los
que corren después de una herramienta, lanzados por PowerShell, sólo avisan: están declarados, con su fecha, en
`scripts/tests/windows/known-gaps.json`.

**En la validación de cada pedido.** Las dos mitades de arriba corren en la máquina de quien escribe; un pedido
abierto desde otra máquina, o con el freno salteado, llega igual. Por eso la validación corre el mismo freno, en su
modo de rango (`public-push-guard.js range --base <commit> --head <commit> …`), en el trabajo que corre **siempre**
—también con sólo documentación—: cada commit que el pedido suma a su rama destino, el nombre de la rama, y el título y
el cuerpo, que `scripts/ci/pr-texts.js` trae de la API de GitHub. A diferencia del `pre-push`:

- **la lista es siempre obligatoria**: sale del repo privado a una carpeta temporal de ese trabajo —nunca a un
  artefacto, que cualquiera baja— y el paso la borra al terminar. Sin lista, rojo; y sin el control de historia
  interna (el de los números de pedido), también;
- **no frena la publicación, frena el merge**: la rama de un pedido ya es pública. Por eso dice qué hacer, en orden:
  cerrar el pedido, borrar la rama y pedir la purga al soporte de GitHub; y un secreto se rota primero;
- si el título y el cuerpo no se pueden leer, rojo. En una corrida que no es de un pedido (a mano, sobre una rama) se
  miran los commits y la rama, y el freno dice que no hubo título ni cuerpo;
- en un pedido, **sin el nombre de su rama también es rojo**: ese nombre figura en la página del pedido. La última
  línea del freno dice qué miró (`branch=`, `title=`, `body=`, cada uno 0 o 1) y el paso sólo da verde si coincide
  con lo que le pidió mirar;
- **el clon tiene que traer la historia entera**: en uno superficial los commits del pedido que faltan no se pueden
  mirar, y eso es «no pude mirar», no «limpio». Y un submódulo se dice siempre, aunque el `.gitmodules` del propio
  árbol le pida a git que lo ignore;
- con el repo propio en Azure —el interno, que no se publica tal cual— el paso dice «no aplica» y no juzga. Con
  cualquier otro proveedor, juzga.

El aviso de la corrida lleva texto fijo y la cuenta; el lugar de cada hallazgo va en el registro del paso. Un límite:
el paso corre el freno del propio pedido, porque el YAML que lo llama también es del pedido. Lo que eso deje pasar lo
mira la verificación de lo publicado, de noche.

**Cómo saber si está puesto.** `node scripts/hooks/public-push-guard.js status` dice si el `pre-push` que git corre es
el del arnés y tiene permiso de ejecución, de dónde sale la lista, si se puede leer, si está al día y si los números de
pedido se miden; sale `1` si algo falta. `harness.js doctor` dice lo mismo como dato o como aviso —nunca en rojo, y
durante una instalación o una actualización no lo mira: un rojo ahí frenaría las actualizaciones de toda máquina que
no tiene el freno, y la instalación no llama a git—, mirando la carpeta **global** de hooks, no la del repo donde se
esté parado.

**Si la lista está atrasada, el freno lo avisa.** La lista se lee del disco de un clon, y un clon que nadie trae se
queda viejo: una excepción ya publicada no está en la lista que se lee, y el freno frena lo que ya tenía permiso. El
aviso se arma con tres medidas: si el archivo del disco es el de la rama principal remota como la conoce ese clon
(cubre un clon parado en una rama de trabajo y una lista editada a mano), cuántos días hace que no se trae (avisa
pasados tres), y —sólo al empujar, que ya sale a la red— si el remoto tiene commits que el clon no trajo. Sale en el
empuje, pase o frene, en `status` (con `status --fetch` le pregunta al remoto) y en `doctor` (`doctor --fetch`). Es un
aviso: nunca cambia el veredicto ni el código de salida. Lleva sólo cuentas —cuántos commits, cuántos días— y la
carpeta del clon; nunca el asunto de un commit ni el nombre de una rama del repo privado. Qué no ve: sin red y sin que
nadie haya traído el clon, sólo la edad.

**La carpeta global de hooks.** El freno corre porque git tiene como carpeta global de hooks la que el instalador
llena. Si git apunta a otra —la de otra herramienta, una vieja—, el instalador llena la suya y ningún hook del arnés
corre. Los dos instaladores lo dicen, con las dos rutas y el comando para apuntarla, y distinguen una carpeta que no
existe y una que no se puede comparar (relativa, o con forma de Unix en Windows). No la cambian solos.

### La máquina de quien mantiene

Quien mantiene el arnés trabaja en un clon del repo público, que no trae nada privado: ni la lista, ni la
configuración del arnés para el propio repo, ni la memoria. Todo eso vive en un clon privado, y la máquina dice cuál
es:

```bash
node scripts/setup/harness.js config set paths.maintainers <carpeta del clon privado>
```

Con esa clave puesta:

- **Los repos del arnés se reconocen por su remoto**, también cuando el arnés que corre es una versión instalada (que
  no es un clon y no tiene remoto propio). Cuenta el remoto del clon declarado, y con él lo que el arnés declara como
  su repo público. En esa máquina, en todo clon de esos repos —esté en la carpeta que esté— dejan de correr los
  controles que excluyen a los repos del arnés: el portón que exige story o carril, el registro de retrospectivas y
  el aviso de trabajo sin subir. Sin la clave, decide el nombre de la carpeta, como siempre. A mano:
  `node scripts/lib/harness-repo.js <carpeta>` dice qué decidió y de dónde salió cada identidad.
- **El merge de un clon del público encuentra su configuración.** `merge.mode` y `merge.check` se leen de lo
  commiteado en la rama principal remota del clon privado (no de su árbol de trabajo: no depende de en qué rama esté
  ni de ediciones sueltas). Para el repo público, no encontrarla sale 2 con el motivo: nunca termina en un empuje
  directo. `merge-pr.js plan` dice de dónde leyó (`configFrom`).
- **El freno de nombres del commit mira con la lista de la máquina.** En un clon del público el árbol no trae lista,
  y todo lo que se commitea se publica tal cual: no hay exportador que saque nada. El freno busca la lista en los
  mismos lugares que el freno antes de publicar, nunca en el árbol que se commitea, y mira lo que el commit agrega
  en cualquier archivo. Sólo nombres: secretos, correos, binarios y enlaces los mira el freno al empujar. Declarada y
  sin lista es «no pude mirar» y el commit no se crea; sin declarar, en una máquina del equipo lo dice en una línea y
  deja pasar.
- **La memoria no se exporta al commitear en el público**: viaja con el próximo commit hecho en el clon privado
  (`guides/integrations/engram-workflow.md`, «Fin de sesión»).

`doctor` nombra el clon declarado, avisa si la carpeta no está o no es la raíz de un clon, y avisa cuando una máquina
que mantiene (`paths.maintained`) todavía no declaró `paths.maintainers`.

## Estado

- **El exportador**: ya no arma la copia. Quedan `--explain` y la clasificación que usan los frenos del commit.
- **Los nombres**: el freno de nombres corre al commitear, y el techo de nombres está en 0 (§«El núcleo sin nombres»).
- **La publicación**: el repo público es la fuente. `mirror.js verify` y `github-app-token.js` están probados sin red,
  contra repos y una API de juguete, y su pipeline corre la verificación cada día.
- **El freno antes de publicar**: corre en cada `git push`, antes de cada `gh` de una sesión del agente y en la
  validación de cada pedido (§«El freno antes de publicar»).
