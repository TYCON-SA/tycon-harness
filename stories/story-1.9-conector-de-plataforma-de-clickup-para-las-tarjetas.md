---
epic: 1
story: "1.9"
title: "Conector de plataforma de ClickUp para las tarjetas"
status: review
created: 2026-12-02
sprint: 1
priority: "P2"
approach: "[CREATE]"
origin: first-time
depends_on: []
files_to_create:
  - integrations/clickup/integration.json
  - integrations/clickup/scripts/connector.js
  - integrations/clickup/scripts/clickup-api.js
  - integrations/clickup/scripts/work-items.js
  - guides/integrations/clickup-platform.md
  - guides/integrations/clickup-platform.en.md
  - scripts/tests/platform-clickup.test.js
  - scripts/tests/lib/fake-clickup.js
files_to_modify:
  - scripts/lib/platform/work-item-field.js
  - scripts/lib/platform/work-items-config.js
  - scripts/tests/platform-work-item.test.js
  - scripts/tests/platform-contract.test.js
  - guides/integrations/platform-connectors.md
  - guides/integrations/platform-connectors.en.md
  - INDEX.md
  - scripts/lib/spanish-words.json
  - skills/tycon-pipeline/steps/close-work-item.md
  - skills/tycon-pipeline/scripts/lib/external-flags.js
  - scripts/tests/harness-health.test.sh
  - scripts/tests/suites.json
runtime_not_verifiable:
  - ac: 7
    reason: "Que falle de verdad la segunda página de una búsqueda pide cortarla en vivo: en una búsqueda chica esa página es la vacía del final y ClickUp la devuelve en pocos milisegundos, así que el tope de tiempo no la corta de forma repetible (probado: 45 intentos alrededor del límite cortaron la primera o ninguna), y una búsqueda de más de 100 tareas pediría crear más de 100 tarjetas reales en el workspace del equipo. La búsqueda lee las páginas con la misma función (todas) que lo asignado, cuya página posterior a la primera sí se cortó en vivo (criterio 16). T8 prueba la segunda página que devuelve 500."
    covered_by: T8
---

# Story 1.9: Conector de plataforma de ClickUp para las tarjetas

Status: review

## Story

Como un equipo que lleva sus tarjetas en ClickUp y su código en otra plataforma,
quiero que el arnés cree y siga la tarjeta de cada historia en ClickUp por la misma capa de plataforma que usan Azure DevOps, GitHub y GitLab,
para la tarjeta y la historia no se desaten y nadie cargue a mano lo que el arnés ya sabe.

## Acceptance Criteria

### Lo que tiene que pasar

1. **Given** un repo cuyo `.tycon/work-items.yaml` declara `org: <id del workspace>` y el bloque `lists:` con `story`, `bug` y `epic` (ids de lista; ver Dev Notes «La configuración»), y el secreto `clickup.token` cargado en la máquina **When** el arnés pide work-item.create con type historia, título, descripción, criterios, etiquetas y una estimación en horas **Then** la tarea se crea en la lista `lists.story` con el estado inicial de esa lista, la estimación queda en el campo nativo `time_estimate` (en milisegundos), las etiquetas en la tarea, y la respuesta trae su id
2. **Given** la misma configuración **When** el arnés pide work-item.create con type error **Then** la tarea se crea en la lista de errores, no en la de historias
3. **Given** un pedido de creación con `epic` = el id de una tarea de la lista `lists.epic` (o un número de épica que `epic_links` traduce a ese id, como en los otros conectores) **When** se crea la tarea **Then** la tarea nueva queda unida a la del épico con un enlace entre tareas (no como subtarea ni como dependencia); un épico que no existe, o un enlace que la API no deja crear, vuelve en warnings con su motivo y la tarea igual se crea (la respuesta trae su id, para que reintentar no la duplique)
4. **Given** una tarea abierta (su estado no es de tipo done ni closed) y state_active: in progress en la configuración **When** el arnés pide work-item.update con ese estado al empezar la implementación **Then** la tarea pasa a in progress y la respuesta trae el estado previo y el nuevo
5. **Given** una tarea en cualquier estado y una configuración sin state_closed **When** el arnés pide work-item.close con horas y comentario **Then** en este orden: las horas quedan como una entrada del registro de tiempo nativo de la tarea, después se publica el comentario, el estado no cambia y la respuesta dice hoursAs field; con state_closed declarado, la tarea además pasa a ese estado, como último paso
6. **Given** tareas del workspace `org` con una etiqueta en varias páginas, algunas cerradas **When** el arnés pide work-item.find con esa etiqueta **Then** busca en todo el workspace pidiendo también las cerradas y las subtareas (`include_closed` y `subtasks` explícitos: la API no las devuelve sin pedirlas) y devuelve los ids de todas, de todas las páginas
8. **Given** una tarea existente y otra que no existe **When** el arnés pide work-item.read de cada una **Then** la primera devuelve su estado y cerrado true sólo si el tipo de su estado es done o closed; la segunda es no_encontrado
11. **Given** tareas abiertas del workspace `org` asignadas a la persona del token **When** el arnés pide assigned.list **Then** devuelve una fila por tarea, de todas las páginas, con id, título, estado, asignado, enlace y tipo según su lista: `lists.story` → historia, `lists.bug` → error, `lists.epic` → épica, cualquier otra → tarea; si no se puede saber quién es la persona del token, la respuesta es el «no» de esa falla (red, rechazado o no_medido), nunca una lista vacía
12. **Given** una historia cuyo pedido de trabajo es una tarea de ClickUp con id alfanumérico **When** work-item-field.js escribe y después lee ese id, por las tres entradas que hoy exigen un número (`write`, `get` y `set`) **Then** lo guarda y lo devuelve igual (letras sin tilde y números, de 1 a 64); un id con espacios, barras o que empieza con guion sigue rechazado, y un id numérico sigue andando igual que hoy
13. **Given** el conector instalado en integrations/clickup **When** corre la prueba de conformidad del contrato (sin token: cada operación contesta sin_credencial antes de cualquier llamada de red, por el criterio 9) y la prueba de neutralidad **Then** cada operación declarada contesta con la forma del contrato, y la neutralidad sigue en verde: su candado de nombres (T12 de platform-neutrality) ya suma solo cada conector de `integrations/`, así que con éste pasa a mirar también ese nombre en el núcleo

### Modos de falla

7. **Given** una búsqueda por etiqueta cuya segunda página falla **When** el arnés pide work-item.find **Then** la respuesta es no_medido con el motivo, nunca la lista de la primera página
9. **Given** una máquina sin el token de ClickUp **When** el arnés pide cualquier operación **Then** la respuesta es sin_credencial con el comando para cargarlo, sin llamar a la API
10. **Given** un pedido de update con un estado que la lista de la tarea no tiene **When** el arnés lo pide **Then** la respuesta es rechazado y nombra el estado y los que la lista sí tiene; la tarea no cambia
14. **Given** una tarea cuyo estado es de tipo done o closed **When** el arnés pide work-item.update sin `reopen` **Then** no la toca y responde `pideReabrir: true` con su estado, como pide el contrato; con `reopen: true`, la pasa al estado pedido
15. **Given** una estimación con `unit` days o points **When** el arnés pide create o update **Then** si la estimación trae `hours`, va eso a `time_estimate`; si no, la tarea se crea o actualiza igual y `estimate` vuelve en `unsupported` con el motivo (ClickUp guarda tiempo, no puntos)
16. **Given** una lectura de lo asignado cuya segunda página falla **When** el arnés pide assigned.list **Then** la respuesta es no_medido con el motivo, nunca las filas de la primera página
17. **Given** un cierre donde la entrada de tiempo se registra y el comentario falla (o falla el cambio a state_closed) **When** el arnés pide work-item.close **Then** la respuesta es ok con lo que sí se hizo y un warning con lo que falló; si falla la entrada de tiempo, no se hace nada más y la respuesta es el «no» de esa falla (red, rechazado o no_medido)

### Tests (26 verificaciones)

| # | Test | AC | Nivel | Escenario | Resultado esperado |
|---|------|----|-------|-----------|--------------------|
| T1 | `ClickUp_CreaHistoria_EnListaDeHistorias` | 1 | unit | API simulada; create type historia con estimación de 16 h | POST a la lista de historias, time_estimate en milisegundos, tags, id en value |
| T2 | `ClickUp_CreaError_EnListaDeErrores` | 2 | unit | create type error | POST a la lista de errores |
| T3 | `ClickUp_Epico_EnlazaTarea` | 3 | unit | create con epic existente, con epic inexistente y con el enlace que la API rechaza | enlace creado; el inexistente y el rechazado vuelven en warnings y la tarea existe con su id |
| T4 | `ClickUp_Update_PasaAEstadoActivo` | 4 | unit | tarea en Open, update state in progress | PUT con status in progress; previo Open |
| T5 | `ClickUp_Close_RegistraHorasSinCambiarEstado` | 5 | unit | close con 3.5 h sin state_closed | entrada de tiempo de 3.5 h, comentario publicado, ningún cambio de status, hoursAs field |
| T6 | `ClickUp_Close_ConStateClosed_CambiaEstado` | 5 | unit | close con state_closed declarado | entrada de tiempo y cambio al estado declarado |
| T7 | `ClickUp_Find_TodasLasPaginas` | 6 | unit | tres páginas con tareas abiertas y cerradas | los ids de las tres páginas |
| T8 | `ClickUp_Find_PaginaQueFalla_NoMedido` | 7 | unit | la segunda página devuelve 500 | ok false, reason no_medido |
| T9 | `ClickUp_Read_EstadoYCerrado` | 8 | unit | tarea en done, tarea en in progress, id que nunca existió (la API contesta 401 «Team not authorized»), tarea borrada (404), token que no anda | cerrado true, cerrado false, no_encontrado sin decir «token rechazado», no_encontrado, rechazado |
| T10 | `ClickUp_SinToken_SinCredencial` | 9 | unit | sin el secreto de ClickUp en la máquina | sin_credencial con el comando para cargarlo y ninguna llamada a la API |
| T11 | `ClickUp_EstadoInexistente_Rechazado` | 10 | unit | update a un estado que la lista no tiene | rechazado con el estado pedido y los de la lista; ningún PUT |
| T12 | `ClickUp_Asignadas_Filas` | 11 | unit | dos tareas asignadas | dos filas con tipo, id, titulo, estado, asignado y enlace |
| T13 | `WorkItemField_IdAlfanumerico` | 12 | unit | set y get de 86b2x7k1q; set de ids con espacio, barra y guion inicial | el alfanumérico se guarda y se lee igual; los otros siguen rechazados |
| T14 | `Conformance_ClickUp_DeclaredOps` | 13 | integration | conformance('clickup') sin token | problems vacío |
| T15 | `Neutrality_NucleoNoNombraClickUp` | 13 | integration | la prueba de neutralidad de la capa, con el conector nuevo en `integrations/` | verde (regresión: no se espera rojo previo) |
| T16 | `ClickUp_Update_TareaCerrada_PideReabrir` | 14 | unit | tarea en done, update sin reopen y con reopen | sin PUT y pideReabrir true; con reopen, PUT al estado pedido |
| T17 | `ClickUp_Estimacion_DiasOPuntos` | 15 | unit | estimación en days con hours, y en points sin hours | la primera va a time_estimate; la segunda, tarea creada y estimate en unsupported |
| T18 | `ClickUp_Asignadas_PaginaQueFalla_NoMedido` | 16 | unit | la segunda página de asignadas devuelve 500 | ok false, reason no_medido |
| T19 | `ClickUp_Close_ResultadoParcial` | 17 | unit | comentario que falla tras registrar las horas; entrada de tiempo que falla | ok con warning; el «no» de la falla y ningún comentario ni cambio de estado |
| T20 | `ClickUp_Asignadas_SinPersona_NoMedido` | 11 | unit | la lectura de la persona del token devuelve 500 | ok false, reason no_medido, ninguna lectura de tareas |
| T21 | `ClickUp_Raiz_SoloHttpsOLocal_SinCredenciales` | — | unit | `TYCON_CLICKUP_API_URL` a api.clickup.com, a esta máquina por http o https, a otro servidor https (también con otro puerto o un nombre que empieza igual), http remota, `ftp://localhost`, con usuario o clave, ilegible | la de ClickUp y la local valen; lo demás es un «no» no_medido con su motivo |
| T22 | `ClickUp_TopeDeTiempo_DeLaVariableOElDeFabrica` | — | unit | `TYCON_CLICKUP_DEADLINE_MS` vencido o inválido; pedido con y sin cuerpo | vencido: ninguna llamada; inválido: vuelve al de fábrica; con cuerpo, tipo JSON |
| T23 | `ClickUp_MarcarActiva_IdConLetras` | — | unit | el arranque marca activa una tarjeta con id `86abc12` y otras con id numérico | el id con letras llega tal cual; el de dígitos, como número |
| T24 | `ClickUp_Find_EtiquetaConEspacios` | 6 | unit | buscar `story 1.9`; buscar etiquetas con salto de línea, coma, punto y coma, borde en blanco, vacía o larga | encuentra la tarea; lo demás, rechazado |
| T25 | `ClickUp_Config_IdsLargosComoTexto` | — | unit | `lists:` con un id de 18 dígitos y uno con ceros adelante, sin comillas | quedan como texto, sin cambiar; uno que entra entero sigue siendo número |
| T26 | `ClickUp_RespuestaCortada_NoSeSabeSiSeHizo` | 1 | unit | la respuesta de crear la tarea se corta a la mitad; la de leerla; la de cambiarle el estado; la conexión se cae antes de contestar la creación; la creación contesta 200 sin JSON; sin servidor | crear: «a medias: no sé si se creó», que se busque antes de reintentar (la tarea quedó creada) y el resumen dice «quedó a medias»; leer: no_medido «se cortó»; cambiar: «a medias», no se sabe si se hizo; conexión caída: red, «a medias»; 200 sin JSON: «a medias»; sin servidor: red, sin «a medias»; ninguno dice «no es JSON» |

## Tasks / Subtasks

- [x] [SEQ] Task 1: Salvaguarda de estado — verificar que el repo está como dice la historia: existen `scripts/lib/platform/work-item-field.js`, `scripts/lib/platform/work-items-config.js`, `scripts/tests/platform-work-item.test.js`, `scripts/tests/platform-contract.test.js`, `guides/integrations/platform-connectors.md`, `INDEX.md`; todavía no existen `integrations/clickup/integration.json`, `integrations/clickup/scripts/connector.js`, `integrations/clickup/scripts/clickup-api.js`, `integrations/clickup/scripts/work-items.js`, `guides/integrations/clickup-platform.md`, `scripts/tests/platform-clickup.test.js`, `scripts/tests/lib/fake-clickup.js` (AC: todos)
- [x] [SEQ] Task 2: las pruebas T1 a T14 y T16 a T20, en rojo por la causa correcta; T15 es regresión y sigue en verde (AC: todos). T21 a T25 se sumaron en la corrida, por el chequeo de mutantes y el pase adversarial; T26, por la revisión de TYCON
- [x] [SEQ] Task 3: el código que las pone en verde (AC: todos)

### Task Dependencies

Task 1 → Task 2 → Task 3 (secuencial)

## Lo que NO hay que hacer

- No tocar leer, crear o mover sprints: las tarjetas nacen en listas de backlog fijas y el equipo las pasa al sprint a mano.
- No tocar mover la tarjeta a staging, a producción o a terminado: lo hace el equipo a mano.
- No tocar los pedidos de cambio, la CI, la cola y los despliegues: siguen en la plataforma del código.
- No tocar sacar la evidencia del pipeline de git a un almacenamiento externo: historia siguiente, cambio de núcleo.
- No escribir el código antes de ver las pruebas en rojo.
- No tocar la foto nocturna de proyectos (`scripts/nightly/projects/snapshot.js`): su clave `ado_work_item` es numérica por contrato con el sitio, y una tarjeta de ClickUp sale ahí sin pedido (null). Abrir esa clave a ids alfanuméricos es otra historia, porque cambia el contrato de la foto.

## Cómo verificar que funciona

```bash
node --test scripts/tests/platform-clickup.test.js scripts/tests/platform-contract.test.js scripts/tests/platform-work-item.test.js scripts/tests/platform-neutrality.test.js
```

## Dev Notes

### Patron de referencia verificado

No aplica: historia escrita en el modo primera vez, sin proyecto BMAD.

### Que existe hoy

- **Archivo:** `scripts/lib/platform/work-item-field.js` — lo modifica la historia
- **Archivo:** `scripts/lib/platform/work-items-config.js` — lo modifica la historia
- **Archivo:** `scripts/tests/platform-work-item.test.js` — lo modifica la historia
- **Archivo:** `scripts/tests/platform-contract.test.js` — lo modifica la historia
- **Archivo:** `guides/integrations/platform-connectors.md` — lo modifica la historia
- **Archivo:** `INDEX.md` — lo modifica la historia
- **No existe:** `integrations/clickup/integration.json`, `integrations/clickup/scripts/connector.js`, `integrations/clickup/scripts/clickup-api.js`, `integrations/clickup/scripts/work-items.js`, `guides/integrations/clickup-platform.md`, `scripts/tests/platform-clickup.test.js`, `scripts/tests/lib/fake-clickup.js`

### Que hay que hacer (la delta)

1. Crear `integrations/clickup/integration.json`
2. Crear `integrations/clickup/scripts/connector.js`
3. Crear `integrations/clickup/scripts/clickup-api.js`
4. Crear `integrations/clickup/scripts/work-items.js`
5. Crear `guides/integrations/clickup-platform.md`
6. Crear `scripts/tests/platform-clickup.test.js`
7. Crear `scripts/tests/lib/fake-clickup.js`
8. Modificar `scripts/lib/platform/work-item-field.js`
9. Modificar `scripts/lib/platform/work-items-config.js`
10. Modificar `scripts/tests/platform-work-item.test.js`
11. Modificar `scripts/tests/platform-contract.test.js`
12. Modificar `guides/integrations/platform-connectors.md`
13. Modificar `INDEX.md`
14. Modificar `skills/tycon-pipeline/steps/close-work-item.md`, `skills/tycon-pipeline/scripts/lib/external-flags.js` y `scripts/tests/harness-health.test.sh`; crear `guides/integrations/clickup-platform.en.md` y modificar `guides/integrations/platform-connectors.en.md`; registrar `scripts/tests/platform-clickup.test.js` en `scripts/tests/suites.json`
15. Que se cumplan los criterios 1 a 17, con las pruebas T1 a T26 en verde

### La configuración

Ninguna clave nueva lleva el nombre de la plataforma en el núcleo (criterio 13).

- **Por repo**, en `.tycon/work-items.yaml` (lo lee `scripts/lib/platform/work-items-config.js`): `org` (ya existe: el id
  del workspace), `state_active` y `state_closed` (ya existen), `epic_links` (ya existe) y una clave nueva y genérica,
  `lists:`, un bloque de un nivel con `story`, `bug` y `epic` (ids de lista). Se suma `lists` a `KEYS`. Ejemplo:

  ```yaml
  org: "1234567"
  state_active: "in progress"
  lists:
    story: "900100000001"
    bug: "900100000002"
    epic: "900100000003"
  ```

- **Por máquina**: el secreto `clickup.token` (env `TYCON_CLICKUP_TOKEN`), declarado en `settings` del manifiesto con
  `type: "secreto"`, como el token de la integración de horas en su manifiesto. Se carga con `harness.js config set clickup.token`, que es el comando que
  nombra el `sin_credencial` del criterio 9. Nunca va al perfil del equipo.
- **Por organización**: `integrations.platform.workItems: clickup` en el perfil; los pedidos de cambio siguen en la
  plataforma del código.

### Archivos a crear/modificar

| Accion | Archivo |
|--------|---------|
| Crear | `integrations/clickup/integration.json` |
| Crear | `integrations/clickup/scripts/connector.js` |
| Crear | `integrations/clickup/scripts/clickup-api.js` |
| Crear | `integrations/clickup/scripts/work-items.js` |
| Crear | `guides/integrations/clickup-platform.md` |
| Crear | `scripts/tests/platform-clickup.test.js` |
| Crear | `scripts/tests/lib/fake-clickup.js` |
| Modificar | `scripts/lib/platform/work-item-field.js` |
| Modificar | `scripts/lib/platform/work-items-config.js` |
| Modificar | `scripts/tests/platform-work-item.test.js` |
| Modificar | `scripts/tests/platform-contract.test.js` |
| Modificar | `guides/integrations/platform-connectors.md` |
| Modificar | `INDEX.md` |
| Modificar | `skills/tycon-pipeline/steps/close-work-item.md` (el id del cierre, entre comillas) |
| Modificar | `skills/tycon-pipeline/scripts/lib/external-flags.js` (el arranque manda tal cual un id con letras) |
| Modificar | `scripts/tests/suites.json` (registra la suite de ClickUp: sin eso no la corren el portón ni la CI) |
| Modificar | `scripts/tests/harness-health.test.sh` (T99 arma su lista con node: el python3 de pyenv agarraba el bash de juguete) |

## Dev Agent Record

### Agent Model Used

claude-opus-5-5 (Claude Code, pipeline TYCON)

### Completion Notes List

- Pruebas primero: T1–T14 y T16–T20 vistas en rojo por la causa correcta (conector inexistente; id con letras rechazado); T15 (neutralidad) sigue en verde y ahora mira también «clickup» en el núcleo.
- El comando de «Cómo verificar» corre 105 pruebas en verde.
- `platform-contract.test.js` T124 exigía comandos de pedido a todo conector de plataforma: ahora sólo a los que declaran `change-request.open` (ClickUp no abre pedidos de cambio). Se sigue midiendo a GitHub, Azure DevOps y GitLab igual que antes.
- El mensaje de `work-item-field.js` sigue diciendo «no es un número» (la prueba `WorkItem_HostileInput_NeverReachesTheCli` lo espera), ahora con «ni un id de letras y números».
- La guía nueva nace con su versión en inglés (`clickup-platform.en.md`) y `platform-connectors.en.md` cambia con su par: lo exige el control `scripts/ci/integration-guide-pairs.js`.
- La asignación a la persona no se hace (ClickUp asigna por id de persona, que el arnés no conoce): queda como aviso, no en silencio.

### File List

- integrations/clickup/integration.json (nuevo)
- integrations/clickup/scripts/connector.js (nuevo)
- integrations/clickup/scripts/clickup-api.js (nuevo)
- integrations/clickup/scripts/work-items.js (nuevo)
- guides/integrations/clickup-platform.md (nuevo)
- guides/integrations/clickup-platform.en.md (nuevo)
- scripts/tests/platform-clickup.test.js (nuevo)
- scripts/tests/lib/fake-clickup.js (nuevo)
- scripts/lib/platform/work-item-field.js
- scripts/lib/platform/work-items-config.js
- scripts/tests/platform-work-item.test.js
- scripts/tests/platform-contract.test.js
- guides/integrations/platform-connectors.md
- guides/integrations/platform-connectors.en.md
- INDEX.md
- skills/tycon-pipeline/steps/close-work-item.md
- skills/tycon-pipeline/scripts/lib/external-flags.js
- scripts/tests/harness-health.test.sh
- scripts/tests/suites.json
- scripts/lib/spanish-words.json («clickup» entre las palabras permitidas: nombre propio de la plataforma; commit propio)

## Change Log

- Revisión de TYCON en el pedido #2164: la constancia del cambio de control sale del pedido (la firma el dueño del repo de TYCON). A una tarea que nunca existió la API le contesta 401 «Team not authorized»: el ClickUp de mentira la imita y el conector la informa como no_encontrado (T9). Un pedido que escribe y se corta dice que no se sabe si se hizo, y la creación pide buscar la tarjeta antes de reintentar (T26). El token sólo va a api.clickup.com o a esta máquina (T21). T124 exige los comandos de pedido a todo conector que atienda alguna operación de pedido de cambio, y ninguno a los que no. Después, por T17 de nightly-sources (el núcleo no suma nombres nuevos): «clickup» entra en el renglón de gitlab y glab, que ya nombra plataformas, y el motivo no repite el nombre. Segunda vuelta de TYCON: una escritura cuya conexión se cae antes de la respuesta, o que recibe un 2xx sin JSON, también dice que no se sabe si se hizo (una conexión que no llegó a abrirse sigue siendo red); ese «no» empieza con «a medias: », para que el resumen de la capa no diga «no se tocó» (T26). La lista de archivos suma spanish-words.json.

- Revisión adversarial previa (SADV-C2): fijadas las claves de configuración (`org`, bloque genérico `lists:` con story/bug/epic) y el secreto `clickup.token`; nueva sección «La configuración».
- Revisión adversarial previa (SADV-C3): criterio 14 (update sobre una tarea cerrada → pideReabrir), con T16.
- Revisión adversarial previa (SADV-C3): criterio 15 (estimación en days o points), con T17.
- Revisión adversarial previa (SADV-C3): criterio 11 con alcance y regla del tipo; criterio 16 (página de asignadas que falla), con T18.
- Revisión adversarial previa (SADV-W3): criterio 3 fija enlace entre tareas y el id (o epic_links) del épico.
- Revisión adversarial previa (SADV-C3): criterio 3 cubre el enlace al épico que la API rechaza (aviso, la tarea queda con su id); T3 lo prueba.
- Revisión adversarial previa (SADV-C3): criterio 11 cubre la falla al leer la persona del token («no» de esa falla); nueva T20.
- Revisión adversarial previa (SADV-W1): la foto nocturna de proyectos deja null el pedido de una tarjeta de ClickUp; queda fuera de alcance en «Lo que NO hay que hacer», con el motivo.
- Revisión del plan (suposición falsa): el paso de cierre del pedido arma `"id": <id>` sin comillas y un id con letras rompe ese JSON; se suma `skills/tycon-pipeline/steps/close-work-item.md` a los archivos (el id va entre comillas) y T13 lo comprueba.
- Implementación: se suman `guides/integrations/clickup-platform.en.md` y `guides/integrations/platform-connectors.en.md` (el control de pares de guías exige la versión en inglés de toda guía de `guides/integrations/`), y T124 de `platform-contract.test.js` pasa a exigir comandos de pedido sólo a los conectores que abren pedidos de cambio.
- Revisión adversarial previa (SADV-W3): criterio 5 fija el orden; criterio 17 (resultado parcial del cierre), con T19.
- Revisión adversarial previa (SADV-W1): criterio 6 fija el alcance (workspace) y los parámetros de cerradas y subtareas.
- Revisión adversarial previa (SADV-W1): criterio 13 aclara que la conformidad sin token contesta sin red.
- Pruebas: el chequeo de mutantes dejó sin probar la revisión de la dirección de la API y el tope de tiempo; nuevas T21 y T22. `harness-health.test.sh` T99 arma su lista con node: en una máquina con pyenv, `python3` es un guion de bash y agarraba el bash de juguete del PATH.
- Pase adversarial: el arranque mandaba el id a la plataforma como número (`external-flags.js`) y un id de ClickUp quedaba en null: va tal cual (T23). La búsqueda rechazaba etiquetas con espacios que la creación acepta (T24). El lector de `work-items.yaml` alteraba un id largo o con ceros adelante: queda como texto (T25).
- Revisores, vuelta 2: la suite de ClickUp no estaba en `scripts/tests/suites.json` y ni el portón ni la CI la corrían; queda registrada.
- Revisión adversarial previa (SADV-W2): T15 pasa a regresión (sigue verde) y la Task 2 lo dice.
- Revisión adversarial previa (SADV-W2): criterio 12 nombra las tres entradas de work-item-field.js y que el id numérico sigue andando.


## Review Follow-ups (Advisors)

<!-- tycon-pipeline: generado por el paso de hallazgos. Cada item = finding advisor no resuelto (CRITICAL waived o WARNING). Al resolver el finding en el código, marcá [x]. El Arranque y «Validar la historia» detectan los abiertos al retomar (pipeline.js followups-status). -->

- [x] **[WARNING]** VAL-W15 — `stories/story-1.9-conector-de-plataforma-de-clickup-para-las-tarjetas.md` — T21/T22 (y T23-T25) sumadas a la tabla de Tests con el conteo <!-- fkey:VAL-W15|stories/story-1.9-conector-de-plataforma-de-clickup-para-las-tarjetas.md -->
- [x] **[WARNING]** VAL-W15 — `stories/story-1.9-conector-de-plataforma-de-clickup-para-las-tarjetas.md` — harness-health.test.sh (y external-flags.js) en files_to_modify, la tabla de archivos y la File List <!-- fkey:VAL-W15|stories/story-1.9-conector-de-plataforma-de-clickup-para-las-tarjetas.md -->
- [x] **[CRITICAL]** integration-contracts — `skills/tycon-pipeline/scripts/lib/external-flags.js:52` — el id con letras va tal cual; sólo dígitos sigue como número (T23) <!-- fkey:integration-contracts|skills/tycon-pipeline/scripts/lib/external-flags.js -->
- [x] **[WARNING]** false-positive-edge — `integrations/clickup/scripts/work-items.js:251` — find acepta lo que acepta la creación: sin caracteres de control ni separadores (T24) <!-- fkey:false-positive-edge|integrations/clickup/scripts/work-items.js -->
- [x] **[WARNING]** false-negative-classification — `scripts/lib/platform/work-items-config.js:40` — un número que no entra entero o con ceros adelante queda como texto (T25) <!-- fkey:false-negative-classification|scripts/lib/platform/work-items-config.js -->
- [x] **[WARNING]** algorithmic-correctness — `scripts/lib/platform/work-items-config.js:40` — misma causa que el anterior: el id largo queda como texto (T25) <!-- fkey:algorithmic-correctness|scripts/lib/platform/work-items-config.js -->
- [x] **[WARNING]** VAL-W15 — `stories/story-1.9-conector-de-plataforma-de-clickup-para-las-tarjetas.md` — la Task 2 y la lista de la delta nombran T21-T25 y los archivos sumados <!-- fkey:VAL-W15|stories/story-1.9-conector-de-plataforma-de-clickup-para-las-tarjetas.md -->
- [x] **[WARNING]** TESTS-SUITE-REG — `scripts/tests/suites.json` — platform-clickup.test.js no estaba registrada: ni el portón ni la CI la corrían; registrada <!-- fkey:TESTS-SUITE-REG|scripts/tests/suites.json -->
