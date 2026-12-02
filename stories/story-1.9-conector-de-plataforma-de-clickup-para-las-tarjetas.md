---
epic: 1
story: "1.9"
title: "Conector de plataforma de ClickUp para las tarjetas"
status: ready-for-dev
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
  - scripts/tests/platform-clickup.test.js
  - scripts/tests/lib/fake-clickup.js
files_to_modify:
  - scripts/lib/platform/work-item-field.js
  - scripts/lib/platform/work-items-config.js
  - scripts/tests/platform-work-item.test.js
  - scripts/tests/platform-contract.test.js
  - guides/integrations/platform-connectors.md
  - INDEX.md
---

# Story 1.9: Conector de plataforma de ClickUp para las tarjetas

Status: ready-for-dev

## Story

Como un equipo que lleva sus tarjetas en ClickUp y su código en otra plataforma,
quiero que el arnés cree y siga la tarjeta de cada historia en ClickUp por la misma capa de plataforma que usan Azure DevOps, GitHub y GitLab,
para la tarjeta y la historia no se desaten y nadie cargue a mano lo que el arnés ya sabe.

## Acceptance Criteria

### Lo que tiene que pasar

1. **Given** un repo cuyo `.tycon/work-items.yaml` declara `org: <id del workspace>` y el bloque `lists:` con `story`, `bug` y `epic` (ids de lista; ver Dev Notes «La configuración»), y el secreto `clickup.token` cargado en la máquina **When** el arnés pide work-item.create con type historia, título, descripción, criterios, etiquetas y una estimación en horas **Then** la tarea se crea en la lista `lists.story` con el estado inicial de esa lista, la estimación queda en el campo nativo `time_estimate` (en milisegundos), las etiquetas en la tarea, y la respuesta trae su id
2. **Given** la misma configuración **When** el arnés pide work-item.create con type error **Then** la tarea se crea en la lista de errores, no en la de historias
3. **Given** un pedido de creación con `epic` = el id de una tarea de la lista `lists.epic` (o un número de épica que `epic_links` traduce a ese id, como en los otros conectores) **When** se crea la tarea **Then** la tarea nueva queda unida a la del épico con un enlace entre tareas (no como subtarea ni como dependencia); un épico que no existe vuelve en warnings con su motivo y la tarea igual se crea
4. **Given** una tarea abierta (su estado no es de tipo done ni closed) y state_active: in progress en la configuración **When** el arnés pide work-item.update con ese estado al empezar la implementación **Then** la tarea pasa a in progress y la respuesta trae el estado previo y el nuevo
5. **Given** una tarea en cualquier estado y una configuración sin state_closed **When** el arnés pide work-item.close con horas y comentario **Then** en este orden: las horas quedan como una entrada del registro de tiempo nativo de la tarea, después se publica el comentario, el estado no cambia y la respuesta dice hoursAs field; con state_closed declarado, la tarea además pasa a ese estado, como último paso
6. **Given** tareas del workspace `org` con una etiqueta en varias páginas, algunas cerradas **When** el arnés pide work-item.find con esa etiqueta **Then** busca en todo el workspace pidiendo también las cerradas y las subtareas (`include_closed` y `subtasks` explícitos: la API no las devuelve sin pedirlas) y devuelve los ids de todas, de todas las páginas
8. **Given** una tarea existente y otra que no existe **When** el arnés pide work-item.read de cada una **Then** la primera devuelve su estado y cerrado true sólo si el tipo de su estado es done o closed; la segunda es no_encontrado
11. **Given** tareas abiertas del workspace `org` asignadas a la persona del token **When** el arnés pide assigned.list **Then** devuelve una fila por tarea, de todas las páginas, con id, título, estado, asignado, enlace y tipo según su lista: `lists.story` → historia, `lists.bug` → error, `lists.epic` → épica, cualquier otra → tarea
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

### Tests (19 verificaciones)

| # | Test | AC | Nivel | Escenario | Resultado esperado |
|---|------|----|-------|-----------|--------------------|
| T1 | `ClickUp_CreaHistoria_EnListaDeHistorias` | 1 | unit | API simulada; create type historia con estimación de 16 h | POST a la lista de historias, time_estimate en milisegundos, tags, id en value |
| T2 | `ClickUp_CreaError_EnListaDeErrores` | 2 | unit | create type error | POST a la lista de errores |
| T3 | `ClickUp_Epico_EnlazaTarea` | 3 | unit | create con epic existente y con epic inexistente | enlace creado; el inexistente vuelve en warnings y la tarea existe |
| T4 | `ClickUp_Update_PasaAEstadoActivo` | 4 | unit | tarea en Open, update state in progress | PUT con status in progress; previo Open |
| T5 | `ClickUp_Close_RegistraHorasSinCambiarEstado` | 5 | unit | close con 3.5 h sin state_closed | entrada de tiempo de 3.5 h, comentario publicado, ningún cambio de status, hoursAs field |
| T6 | `ClickUp_Close_ConStateClosed_CambiaEstado` | 5 | unit | close con state_closed declarado | entrada de tiempo y cambio al estado declarado |
| T7 | `ClickUp_Find_TodasLasPaginas` | 6 | unit | tres páginas con tareas abiertas y cerradas | los ids de las tres páginas |
| T8 | `ClickUp_Find_PaginaQueFalla_NoMedido` | 7 | unit | la segunda página devuelve 500 | ok false, reason no_medido |
| T9 | `ClickUp_Read_EstadoYCerrado` | 8 | unit | tarea en done, tarea en in progress, id inexistente | cerrado true, cerrado false, no_encontrado |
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

## Tasks / Subtasks

- [ ] [SEQ] Task 1: Salvaguarda de estado — verificar que el repo está como dice la historia: existen `scripts/lib/platform/work-item-field.js`, `scripts/lib/platform/work-items-config.js`, `scripts/tests/platform-work-item.test.js`, `scripts/tests/platform-contract.test.js`, `guides/integrations/platform-connectors.md`, `INDEX.md`; todavía no existen `integrations/clickup/integration.json`, `integrations/clickup/scripts/connector.js`, `integrations/clickup/scripts/clickup-api.js`, `integrations/clickup/scripts/work-items.js`, `guides/integrations/clickup-platform.md`, `scripts/tests/platform-clickup.test.js`, `scripts/tests/lib/fake-clickup.js` (AC: todos)
- [ ] [SEQ] Task 2: las pruebas T1 a T14 y T16 a T19, en rojo por la causa correcta; T15 es regresión y sigue en verde (AC: todos)
- [ ] [SEQ] Task 3: el código que las pone en verde (AC: todos)

### Task Dependencies

Task 1 → Task 2 → Task 3 (secuencial)

## Lo que NO hay que hacer

- No tocar leer, crear o mover sprints: las tarjetas nacen en listas de backlog fijas y el equipo las pasa al sprint a mano.
- No tocar mover la tarjeta a staging, a producción o a terminado: lo hace el equipo a mano.
- No tocar los pedidos de cambio, la CI, la cola y los despliegues: siguen en la plataforma del código.
- No tocar sacar la evidencia del pipeline de git a un almacenamiento externo: historia siguiente, cambio de núcleo.
- No escribir el código antes de ver las pruebas en rojo.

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
14. Que se cumplan los criterios 1 a 17, con las pruebas T1 a T19 en verde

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

## Dev Agent Record

### Agent Model Used

### Completion Notes List

### File List

## Change Log

- Revisión adversarial previa (SADV-C2): fijadas las claves de configuración (`org`, bloque genérico `lists:` con story/bug/epic) y el secreto `clickup.token`; nueva sección «La configuración».
- Revisión adversarial previa (SADV-C3): criterio 14 (update sobre una tarea cerrada → pideReabrir), con T16.
- Revisión adversarial previa (SADV-C3): criterio 15 (estimación en days o points), con T17.
- Revisión adversarial previa (SADV-C3): criterio 11 con alcance y regla del tipo; criterio 16 (página de asignadas que falla), con T18.
- Revisión adversarial previa (SADV-W3): criterio 3 fija enlace entre tareas y el id (o epic_links) del épico.
- Revisión adversarial previa (SADV-W3): criterio 5 fija el orden; criterio 17 (resultado parcial del cierre), con T19.
- Revisión adversarial previa (SADV-W1): criterio 6 fija el alcance (workspace) y los parámetros de cerradas y subtareas.
- Revisión adversarial previa (SADV-W1): criterio 13 aclara que la conformidad sin token contesta sin red.
- Revisión adversarial previa (SADV-W2): T15 pasa a regresión (sigue verde) y la Task 2 lo dice.
- Revisión adversarial previa (SADV-W2): criterio 12 nombra las tres entradas de work-item-field.js y que el id numérico sigue andando.
