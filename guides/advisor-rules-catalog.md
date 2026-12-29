# Catálogo maestro de reglas de advisors TYCON

En inglés: [advisor-rules-catalog.en.md](advisor-rules-catalog.en.md).

Índice único de todas las reglas que los advisors pueden reportar. Cada regla tiene un **ID estable** que se cita en cada finding.

---

**Convención de naming**: `<AREA>-<SEVERITY><NUM>`
- Áreas del núcleo: `SEC` (security), `TEST` (tests coverage), `VAL` (story validator), `SPEC` (spec-first checker — detecta scope creep entre la story y el código), `SCOPE` (signed scope audit — compara el PLAN de sprints contra lo que el cliente FIRMÓ en la propuesta comercial), y las de cada sección de abajo. Las de un paquete (por ejemplo `DOTNET`, `REACT`, `SIGNALR`, `XPAT`) las lista el catálogo de ese paquete.
- ⚠️ **`SPEC` vs `SCOPE` no son lo mismo**: `SPEC-*` compara la **story contra el código** (¿implementamos algo que ningún AC pide?); `SCOPE-*` compara el **plan contra lo firmado por el cliente** (¿movimos, agregamos o dejamos de entregar algo que el cliente firmó?). Distinto insumo, distinto dueño, distinto momento.
- Severities: `C` (CRITICAL), `W` (WARNING)
- Números secuenciales por área+severity. Los IDs son **estables** — si una regla se retira, su ID no se reutiliza.

**Regla de oro**: ningún advisor debe emitir findings sin citar un rule ID. Si un finding no tiene ID, el advisor tiene un bug.

**Los catálogos de los paquetes.** Las reglas de los revisores de un paquete (sus prefijos, como `DOTNET` o `AUTH`)
están en el catálogo de ese paquete, `packs/<paquete>/guides/advisor-rules-catalog.md`, y llegan con él: los lectores
del catálogo (`scripts/lib/rules-catalog.js`) suman al de acá los de los paquetes que trae el arnés. Lo de un stack que
le sirve a un revisor del núcleo va en la nota del paquete para ese revisor (`packs/<paquete>/reviewer-notes/`).

---

## Cómo leer un finding

Cada finding en el reporte consolidado tiene este formato:

```
[<RULE-ID>] `<file>:<line>` <descripción>. Fix: <acción>.
```

Si ves algo tipo `[SEC-C1] VoiceEndpoints.cs:47 callId interpolado raw...`, podés:

1. Buscar `SEC-C1` en este documento → ver la regla completa con patrón y fix
2. Ir al advisor correspondiente (`tycon-plugin-security-basics.md`) para ver detalles del detector
3. Si no estás de acuerdo con la regla, discutir la regla acá — no caso por caso en cada PR

---

## Story Validator — `tycon-story-validator`

Archivo del advisor: `~/.claude/agent-skills/agents/tycon-story-validator.md`
Guía canónica de formato: `story-format.md` (Mary+GOLD).

### CRITICAL

| ID | Nombre | Fix típico |
|---|---|---|
| **VAL-C1** | Archivo/path referenciado en "Que existe hoy" NO existe en el codebase | Corregir path en la story antes de pasar a dev |
| **VAL-C2** | El código del plan pide la configuración por un camino que el entorno de ejecución no ofrece (p. ej. el objeto de configuración del framework inyectado en un componente cuyo contenedor no lo registra, o pedido dentro de una fábrica de ese contenedor). Sólo con evidencia positiva de que el entorno no lo da: la nota del paquete activo para el validador, la guía del stack, o el código que fija lo que el contenedor admite (que el repo no lo registre a mano no prueba nada) | Cambiar el plan antes de implementar, al arreglo que da la evidencia. El detalle de cada stack (qué no registra y cuál es el arreglo) vive en la nota de su paquete |
| **VAL-C3** | El código del plan depende de un servicio del host que el entorno de ejecución no provee. Sólo con la misma evidencia que VAL-C2 | Cambiar el plan al patrón que el entorno soporta antes de implementar |
| **VAL-C5** | Story marcada `review` (o pasando a `review` en el pipeline) tiene **deferrals abiertos del propio story** en código creado/modificado por la implementación. Patterns detectados: `TODO(Story-{N}-deferral)`, `FIXME: Story {N}`, `HACK: Story {N}`, `[DEF-{N}-`, `DEFERRED-{N}`, `Story {N} deferred`, `pendiente Story {N}`. Ver `guides/definition-of-done.md` Gate 1. Corre también sin modelo (`runValidatorChecks` en `lib/story-checks.js`, agent-skills): en un re-loop, el validador sólo se deja de relanzar si este chequeo sale limpio | 3 caminos válidos: (a) cerrar el deferral (implementar el work pendiente), (b) mover a story aparte con `depends_on: [{N}]`, (c) status sigue `in-progress`, NO avanza a `review`. Está prohibido marcar `review` con TODOs `Story-{N}-deferral` abiertos en propio código |
| **VAL-C6** | Story con bloque `pipelines:` declara un pipeline con `status: blocked` SIN `blocked_by` no-vacío. Trace: stories entregadas en tandas donde una tanda quedó diferida sin documentar la causa concreta (ver story-format.md §1.1). Corre también sin modelo (`runValidatorChecks`), con la misma condición para no relanzar al validador en un re-loop | Completar `blocked_by` con descripción concreta del bloqueo (e.g. `"Story <N.M> Task 5.5 backend — endpoint GET /api/ceibo/ordenes/{id}/arbol no mergeado"`). NO se permite valor `"TBD"`, `"unknown"` o cadena vacía |
| **VAL-C7** | Signed scope mismatch — story declara `signed_for_sprint: N` en frontmatter pero `sprint: M` (M ≠ N) SIN `change_request_ref: CR-XXX` apuntando a CR aprobado en `specs/planning-artifacts/change-requests/`. Por qué: sin este cruce, un shift no autorizado de sprint viola la propuesta firmada sin que nadie lo detecte. Ver `guides/signed-scope-guardrails.md`. **Owner: `tycon-story-validator`** (aplicación per-story, dentro del pipeline) · **Co-enforced: `tycon-signed-scope-audit`** (aplicación global sobre todas las stories del repo, en el audit on-demand). Es UNA regla con dos puntos de aplicación — el ID no se duplica ni se renombra a `SCOPE-*` | 3 caminos válidos: (a) revertir `sprint` al `signed_for_sprint`, (b) crear `cr-NNN-*.md` con `status: approved` + decision_evidence + agregar `change_request_ref: CR-NNN` al frontmatter, (c) agregar `signed_scope_notes: "razón"` si la divergencia es legítima sin requerir CR (emite WARNING en vez de CRITICAL — en el audit global ese escape tiene ID propio, ver la sección Signed Scope Audit) |
| **VAL-C8** | Story de **backend** (en cualquier lenguaje: nombra un archivo de código de servidor —un `.ts`/`.js` sólo con señal de servidor, como `api/` o `server/`—, o el repo es un proyecto de servidor; una nota del paquete puede fijar otra forma) sin la sección obligatoria "Patrón de referencia verificado" (§9.2 de `story-format.md`), **O** la sección cita anclas `archivo:línea` que no resuelven (archivo inexistente en repos hermanos / línea fuera de rango), **O** la sección está basada en una asunción no verificada (`asumo`, `probablemente`, `creo que`, `no pude confirmar`), **O** la afirmación "no aplica" no trae razón ni evidencia de búsqueda. Verifica presencia + resolución estructural — la confirmación semántica profunda la hace `tycon-sibling-pattern-reviewer` (`XPAT-*`). Por qué: una story escrita y validada sin citar ni verificar el patrón hermano puede proponer el fix opuesto al patrón real de los plugins hermanos. Ver `story-format.md` §9.2 + regla GOLD #9 | Agregar/corregir la sección "Patrón de referencia verificado": citar el patrón hermano con anclas `archivo:línea` o `grep` que resuelvan y hayan sido abiertas/corridas — O afirmar explícitamente "no aplica" con la razón concreta y la evidencia de haber buscado. Prohibido basar la sección en una asunción de research agent |
| **VAL-C9** | (2026-10-22) **La historia toca código deprecado sin motivo** — `files_to_modify` o `files_to_create` nombra un archivo que el repo declara deprecado (lista `deprecated` de `.tycon/advisors.yaml` commiteada, o la marca `harness-deprecated:` en la cabecera del archivo): uno muerto (`dead`), siempre; uno congelado (`frozen`), si la historia no trae `deprecated_reason:` en el frontmatter. El dato lo calcula `pipeline.js validators` (`archivos_deprecados`) y el validador lo reporta. Por qué: el código viejo que nadie quiere borrar todavía se toca sólo para arreglarlo y con el motivo escrito. Ver `story-format.md` (`deprecated_reason:`) | Sacar el archivo de la historia, apoyarse en el reemplazo, o (si es congelado y hay que arreglarlo) escribir `deprecated_reason:` con el motivo |

### WARNING

| ID | Nombre | Fix típico |
|---|---|---|
| **VAL-W1** | Frontmatter incompleto (falta `epic`, `story`, `title`, `status`, `sprint`, `priority`, `approach`, `depends_on`) | Completar campos faltantes |
| **VAL-W2** | ACs no agrupados con `### H3` | Agrupar por área |
| **VAL-W3** | Tabla de tests con nombres fuera del estilo de la organización (regla `test_names`: any, pascal o snake) o sin resultado esperado concreto | Reformatear tabla |
| **VAL-W4** | Primera task no es "Salvaguarda de BD/estado" | Agregar task de salvaguarda o justificar |
| **VAL-W5** | Dev Agent Record ausente en story ready-for-dev | Agregar placeholder vacío |
| **VAL-W6** | Método/línea referenciada NO matchea en el archivo (grep vacío) | Verificar si fue renombrado, actualizar referencia |
| **VAL-W7** | Story con bloque `pipelines:` tiene un AC declarado en `## Acceptance Criteria` que NO aparece en ningún `pipelines[].acs` ni `pipelines[].acs_pending` (orphan AC). Equivale a "AC sin dueño — alguna tanda debe declararlo cubierto o explícitamente pendiente" | Asignar el AC al pipeline correspondiente. Si no aplica a ninguno → revisar si el AC sigue siendo válido o moverlo a story aparte |
| **VAL-W8** | Story cubre AC firmado (heurística: cita un criterio de la propuesta con la forma de `ac_ref_pattern` —por defecto `AC §18 #NN` o un rótulo «NUEVA V…» en el título— O nombrada en gate de sprint firmado) PERO no declara `signed_for_sprint` en frontmatter. **Owner único: `tycon-story-validator`** (per-story, dentro del pipeline); `tycon-signed-scope-audit` NO la aplica — la nombra sólo como referencia cruzada (su §"Fuera del namespace SCOPE-*"). Dueño fijado 2026-08-22 | Backfill `signed_for_sprint` + `signed_ac_ref` con cita exacta de la propuesta firmada |
| **VAL-W9** | Story usa `P{n}` (n=2..8) en el cuerpo sin calificar con `Pantalla` / `Etapa` ni reemplazar por el nombre. Por qué: `P{n}` puede tener 2 lecturas firmadas que se solapan (Pantalla vs Etapa); el `prd.md` §Glosario del producto las documenta. Aplica solo en validación pre-impl o stories en estado `draft`/`ready-for-dev`/`in-progress`; stories `done`/`review` quedan exentas (fix-forward). Excluye matches en frontmatter, fenced code blocks, inline code, secciones Notas/Changelog/History/Dev Agent Record, rangos (`P2-P8`), y matches ya precedidos por `Pantalla`/`Etapa` | Calificar con prefijo: `Pantalla P{n}` (vista UI) o `Etapa P{n}` (pipeline operativo), o reemplazar por el nombre de la etapa (`Recepción`, `Armado`, `Despacho`, …). Ver `prd.md` §Glosario y Convenciones de Numeración |
| **VAL-W10** | Drift bidireccional entre `followup_of:` (declarado en la story hija) y `followed_up_by:` (declarado en la story padre). 5 sub-casos: **(a)** hija declara `followup_of: [{id}]` pero NO existe story con ese id en el directorio; **(b)** hija declara `followup_of: [{id}]` y la padre existe pero NO tiene a la hija en su `followed_up_by:` (caso típico — el hook `tycon-story-followup-link` lo previene al crear, pero aparece si se editó el `followup_of:` post-create o si se skippeó el reminder); **(c)** padre tiene entry en `followed_up_by: [{id}]` pero la hija NO declara recíproco en `followup_of:` (orphan back-link); **(d)** entries recíprocos existen pero `type` o `summary` desincronizados entre los dos lados (single-source-of-truth roto); **(e)** `type:` no enumerado (válidos: `fix`, `scope-change`, `recalibration`, `gap-fill`, `extension`). Convención `story-format.md` §1.2. Por qué: sin back-link en la padre, quien abre una story firmada no sabe qué cambió post-firma | 5 caminos según sub-caso: **(a)** corregir id, o documentar la relación en prosa si la padre vive en otro repo (el back-link automático solo cubre same-dir); **(b)** editar frontmatter de la padre agregando entry recíproco en `followed_up_by:` — automatizar con `tycon-backfill-followups.js --apply`; **(c)** decidir: si la hija sí es follow-up → agregar `followup_of:` a la hija, si NO → remover entry de la padre; **(d)** sincronizar (la hija es source-of-truth — la padre solo replica el `type` y `summary` del `followup_of:` de la hija); **(e)** usar un type enumerado |
| **VAL-W11** | (2026-06-09 contrato AC↔test) AC numerado de `## Acceptance Criteria` sin test asignado en la tabla `### Tests` (columna `AC` per story-format §6; refs texto-libre `(AC #N)` cuentan en stories pre-formato con nota de migración) y sin deferral declarado en `pipelines.X.acs_pending`. Atrapado en Step 1 — descubrirlo post-implementación era ACCOV-C5, demasiado tarde. Check determinístico: `pipeline.js mech-check` (parser `lib/story-checks.js`) | Agregar fila a la tabla `### Tests` con columna AC={n}, o declarar el AC en `pipelines.X.acs_pending` si se difiere |
| **VAL-W12** | (2026-06-09) Story `ready-for-dev` sin heading "Lo que NO hay que hacer" con ≥1 bullet — el ejecutor queda sin guardrails de scope y spec-first-checker pierde su ancla | Agregar la sección con los anti-objetivos concretos de la story |
| **VAL-W13** | (2026-06-09) Story `ready-for-dev` sin sección "Cómo verificar que funciona" con ≥1 fenced block bash copy-paste — el DoD runtime gate («Probar en vivo») improvisa curls en vez de ejecutar los comandos canónicos declarados | Agregar la sección con los comandos de verificación reales (curl contra DevHost, npm test scoped, etc.) |
| **VAL-W14** | La story cita `archivo:línea` sobre un archivo que ELLA MISMA va a modificar (figura en su File List/Tasks o en su diff). Cualquier fix que la propia story aplique sobre ese archivo desplaza las líneas que cita sobre sí misma (medido: una story se desincronizó 3 veces en una misma corrida, una de ellas CRITICAL en el Step 1). No aplica a archivos que la story no modifica (ahí la línea es estable) ni a citas que ya nombran el miembro. Owner: `tycon-story-validator`. | Citar el MIEMBRO (método/propiedad/clase) como identidad estable — «`ValidatePayload` en `Boundary/PluginBoundary.cs`» — con la línea, si va, como ayuda y no como referencia autoritativa (`story-format.md` §9 Dev Notes) |
| **VAL-W15** | (2026-09-17) **La story no dice lo que se implementó** — sólo después de implementar: archivos tocados que la story no declara (`files_to_create`/`files_to_modify`/File List), conteos de tests que no coinciden con la tabla `### Tests` o con el código, tareas tildadas o sin tildar que contradicen lo hecho, o un Dev Agent Record que describe otra cosa. Medido: es lo que más encuentra el validador después de implementar (37 veces en la primera vuelta y 46 en los re-loops, en 30 días) y hasta esta regla no tenía identificador, así que no llegaba a `findings.json` ni a la poda. Owner: `tycon-story-validator`. | Actualizar la story para que diga lo que se hizo (lista de archivos, tabla de tests, tareas, Dev Agent Record) antes de pasar a `review` |
| **VAL-W16** | (2026-10-14) **El AC le muestra a un usuario de negocio identificadores internos** — un AC de pantalla promete mostrar `id…`, `…Id`, `instanceId` o números de fila sin un dato legible al lado (nombre, descripción, fecha). Por qué: si el AC ya define la respuesta con identificadores internos, la pantalla los muestra tal cual y pasa todos los controles; se ve recién cuando alguien de negocio la abre. No marca un identificador que el usuario conoce y usa (número de factura impreso, CUIT) ni un AC sin pantalla. No es de formato: pausa el paso 1. Owner: `tycon-story-validator`. | Sumar al AC el dato legible que acompaña a cada identificador, o decir por qué el usuario sí lo reconoce |
| **VAL-W17** | (2026-10-20) **Un criterio pide algo que el código ya hace** — antes de implementar, el validador busca por criterio (CodeGraph si hay índice; si no, búsqueda dirigida por los textos y nombres del criterio) si ese comportamiento ya existe, entero o en parte. Avisa sólo con `archivo:línea` y lo que hace ahí; sin cita, no avisa. No marca lo que la story crea ni un criterio que cambia a propósito algo existente. Por qué: una historia sobre algo hecho pasa todos los controles y se gasta una corrida; por ejemplo, una historia que pide una marca que la guía del tester ya muestra. No es de formato: pausa el paso 1. Owner: `tycon-story-validator`. | Decidir si la historia sigue igual, se ajusta (sacar o reescribir el criterio) o se descarta |
| **VAL-W19** | **Dos tandas comparten archivos sin decir qué entrega cada una sola** — antes de implementar, dos tandas sin terminar nombran el mismo archivo (en los comentarios de `files_to_*`, sus Tasks o sus Dev Notes) y alguna no trae `delivers:`. No marca una story que no dice qué archivo va en qué tanda, ni dos tandas con `delivers:`. Por qué: cada tanda suma plan, revisores, pruebas y firmas; una historia partida en dos tandas sobre la misma pantalla costó dos planes, dos guardados y dos vueltas de revisores, y nadie podía usar la primera sin la segunda. No es de formato: pausa el paso 1. Owner: `tycon-story-validator`. | Juntar las tandas en una si ninguna sirve sola; si sirven solas, escribir `delivers:` en cada una (`story-format.md` §1.1) |

---

## Story Adversarial Reviewer — `tycon-story-adversarial-reviewer`

Archivo del advisor: `~/.claude/agent-skills/agents/tycon-story-adversarial-reviewer.md`

Una pasada de sólo lectura sobre una historia ya validada, antes de programar: lo que el validador no ve en el
contenido. Corre una vez por historia de riesgo NORMAL (`pipeline.js story-review-gate`); quien orquesta corrige la
historia y lo registra con `pipeline.js story-review-record`. Sin evidencia no hay hallazgo.

### CRITICAL

| ID | Nombre | Fix típico |
|---|---|---|
| **SADV-C1** | (2026-10-21) **Dos criterios que no pueden ser ciertos a la vez** — dos criterios, un criterio y las Dev Notes, o la historia y otra de la que depende, piden cosas opuestas. Evidencia: la cita de los dos textos. Por qué: se descubre programando, cuando alguno de los dos ya está hecho. | Corregir la historia si el repo dice cuál gana; si no, una pregunta a quien aprueba |
| **SADV-C2** | (2026-10-21) **Un dato que el repo no guarda** — la historia da por guardado o existente un campo, columna, evento, valor de estado o endpoint que ni la arquitectura ni el código tienen. Se comprueba buscando por el nombre del dato. Por qué: regla del dueño, el esquema no se inventa. | Corregir la historia con el dato real, o preguntar si se crea |
| **SADV-C3** | (2026-10-21) **Un camino de falla sin criterio** — vacío, sin permiso, tiempo agotado, dependencia caída o dato repetido que la historia implica y no cubre. CRITICAL sólo si el comportamiento no es obvio y quien programa tendría que inventarlo; si no, va como WARNING. | Sumar el criterio y su prueba |

### WARNING

| ID | Nombre | Fix típico |
|---|---|---|
| **SADV-W1** | (2026-10-21) **Un supuesto sin marcar** — la historia da algo por cierto sin decirlo ni verificarlo («el usuario ya tiene sesión», «la lista nunca pasa de 50»). | Escribir el supuesto en las Dev Notes, o verificarlo |
| **SADV-W2** | (2026-10-21) **Un criterio que no se puede ver fallar** — se cumple sin que cambie nada observable. | Reescribir el criterio con un resultado que una prueba pueda contradecir |
| **SADV-W3** | (2026-11-30) **Un criterio con dos lecturas razonables** — quien programa podría implementar cualquiera de las dos, y cada una da código distinto. El hallazgo trae las dos lecturas escritas. Es aviso, no bloqueo: la ambigüedad es una pregunta, y antes de programar se arregla con una línea. | Reescribir el criterio para que diga cuál de las dos es la pedida |

---

## Signed Scope Audit — `tycon-signed-scope-audit`

Archivo del advisor: `~/.claude/agent-skills/agents/tycon-signed-scope-audit.md`
Guía canónica: `guides/signed-scope-guardrails.md` (los 4 mecanismos anti-regresión del firmado del cliente).

Auditoría **global y on-demand** (pre-demo comercial, post-cambio de `sprint-plan.md`, sprint kick-off): compara el plan de sprints actual contra la propuesta comercial que el cliente FIRMÓ. No corre dentro del pipeline de story — el per-story es `VAL-C7`, que este advisor **co-enforcea** a nivel repo (ver fila `VAL-C7` arriba; el ID no se duplica en `SCOPE-*`).

### CRITICAL

| ID | Nombre | Fix típico |
|---|---|---|
| **SCOPE-C1** | Entregable firmado sin ninguna story que lo cubra — por cada sprint del texto firmado (`pdftotext -layout` sobre `proposal_path`) se extraen los bloques `deliverable_label` / `gate_label` (por defecto `Entregable:` / `Gate de aceptación:`) y sus referencias `ac_ref_pattern`; si un entregable no tiene NINGUNA story asociada en `stories_dir` (ni por `signed_ac_ref` que cite la referencia, ni por título/ACs que contengan el ancla), el cliente firmó algo que nadie está construyendo. El match es **semántico, no literal**: un entregable parafraseado en la story NO es finding; un entregable ausente con una story de nombre parecido SÍ lo es. Owner: `tycon-signed-scope-audit` | Declarar la cobertura en el `signed_ac_ref` de la story que ya lo cubre, crear la story faltante, o —si el cliente aceptó por escrito no entregarlo— registrar el CR correspondiente |
| **SCOPE-C2** | `change_request_ref: CR-NNN` que apunta a un CR **inexistente, rechazado o todavía sin decidir**. Finding si `change-requests/cr-NNN-*.md` (a) no existe, (b) tiene `status:` ∈ {`rejected`, `superseded`}, (c) tiene `status: proposed` — el cambio se ejecutó antes de la decisión del cliente, (d) su `affected_stories:` no incluye la story que lo cita, o (e) tiene `superseded_by:` no nulo. **Los tres estados inválidos (no existe / rechazado / pendiente) son CRITICAL por igual**: citar un cambio aprobado que no existe es tan grave como no citar ninguno — en los dos casos el alcance firmado se movió sin respaldo, y no se quiere zona gris. Resuelve la contradicción histórica del advisor, que decía WARNING en su §3 y CRITICAL en sus severity rules. Owner: `tycon-signed-scope-audit` | Apuntar al CR vigente, obtener la aprobación escrita del cliente, o revertir el `sprint` al `signed_for_sprint` mientras tanto |
| **SCOPE-C3** | CR con `status: approved` sin evidencia verificable de la decisión del cliente — `decision_evidence:` nulo, vacío, o texto genérico sin referencia verificable (sin fecha, sin asunto de mail, sin nombre de archivo/adjunto); también `date_decided:` ausente o anterior a `date_proposed:`. El papel dice "aprobado" pero es un sello puesto por nosotros mismos. Owner: `tycon-signed-scope-audit` | Adjuntar la evidencia real (asunto + fecha del mail del cliente, o el archivo firmado), o bajar el CR a `proposed` hasta tenerla |
| **SCOPE-C4** | Story que cubre un entregable firmado del sprint N pero fue **creada directamente** en el sprint M (M ≠ N), sin declarar `signed_for_sprint` (si lo declarara sería `VAL-C7`) y sin `change_request_ref` a un CR aprobado. La story no *se movió*: nació en el sprint equivocado, así que no hay `signed_for_sprint` que contradiga nada y el control per-story no ve nada. Hasta 2026-08-21 este caso sólo producía un WARNING de backfill. **Anti-falso-positivo obligatorio**: excluir splits internos (`X.Y.Z` cuyo padre `X.Y` declara `signed_for_sprint: N`), stories con `followup_of:` a una padre firmada, y stories de test/coverage/refactor. Owner: `tycon-signed-scope-audit` | Backfillear `signed_for_sprint` + `signed_ac_ref` y mover la story al sprint firmado, o tramitar el CR |
| **SCOPE-C5** | Veredicto emitido sin haber podido leer los insumos firmados (auto-chequeo — corre siempre y primero). Finding si: el `proposal_path` no resuelve o no es legible; es PDF y falta `pdftotext` o su salida es 0 bytes; la extracción produjo 0 sprints con `deliverable_label`/`gate_label`; o `stories_dir` no tiene ninguna story con frontmatter parseable. **Por qué es CRITICAL**: con 0 sprints extraídos el cross-check devuelve 0 divergencias y el veredicto sale PASS — el control que no corrió se ve idéntico al control que salió limpio, el modo de falla que el arnés combate explícitamente. Cuando dispara, el veredicto obligatorio es **INCONCLUSO**, nunca PASS. Calibración: un `.txt` ya extraído CUMPLE el chequeo (el insumo es el texto, no el formato) — un INCONCLUSO crónico se lee como "esta herramienta no anda" y es peor que el PASS falso. Owner: `tycon-signed-scope-audit` | Instalar `poppler` (`brew install poppler`), corregir el `proposal_path`, o pasar el texto ya extraído (`.txt`) |
| **SCOPE-C6** | Las fuentes del plan actual se contradicen entre sí — el sprint de una story sale distinto según se lea el frontmatter `sprint:`, la sección `## Sprint N` de `sprint-plan.md`, o `sprint-status.yaml`. Sin esta regla el auditor elige una fuente en silencio y `VAL-C7`, `SCOPE-C1` y `SCOPE-C4` pueden dar veredictos opuestos según qué archivo se consultó (el `sprint-status.yaml` estaba declarado como input del advisor y no se abría nunca). **Precedencia declarada**: el frontmatter de la story manda — es lo que leen las tools del arnés; las otras fuentes son derivadas. Owner: `tycon-signed-scope-audit` | Sincronizar `sprint-plan.md` / `sprint-status.yaml` con el frontmatter, o corregir el frontmatter si el equivocado es ése |

### WARNING

| ID | Nombre | Fix típico |
|---|---|---|
| **SCOPE-W1** | Story agregada que parece alcance nuevo, no infraestructura — presente en el sprint N del plan actual, sin matchear ningún entregable/gate firmado de N (el complemento de `SCOPE-C1`) y sin señales de infra en frontmatter/título (`test`, `coverage`, `refactor`, `closure`, `chore`, `infra`, `spike`, `bugfix`, o `followup_of:` presente → NO es finding). Apareció trabajo que el cliente no firmó y que tampoco es plomería interna. Owner: `tycon-signed-scope-audit` | Registrar el CR (o la nota comercial) que respalda la feature, o reclasificarla si es infra |
| **SCOPE-W2** | Divergencia justificada sólo con `signed_scope_notes` — story con `sprint` ≠ `signed_for_sprint`, sin `change_request_ref`, **con** `signed_scope_notes:` no vacío. Es el escape declarado de `VAL-C7` (camino (c) de su fix): degrada la severidad a WARNING, no la silencia, para que quede auditable. Owner: `tycon-signed-scope-audit` | Ninguno automático — ítem de revisión humana del audit periódico. Si la nota resulta insuficiente, se convierte en CR |
| **SCOPE-W3** | `signed_ac_ref` que no se encuentra en el documento firmado — normalizar la cita (minúsculas, colapsar espacios, quitar acentos y `§`/`#`) y buscar sus anclas (la referencia de AC + ≥1 sintagma de ≥3 palabras) sobre el texto extraído de la propuesta; finding si no hay match, o si la referencia de AC existe pero apunta a un sprint distinto al `signed_for_sprint` declarado. Señal barata de que el documento firmado cambió o la cita fue inventada. Owner: `tycon-signed-scope-audit` | Corregir la cita con el texto real del PDF firmado (copiar/pegar del `pdftotext`) |
| **SCOPE-W4** | Cambio de alcance documentado como nota suelta en `sprint-plan.md` / `sprint-status.yaml`, sin CR formal — texto que describe un movimiento de scope (`movid[ao] a Sprint`, `postergad[ao]`, `cambio de alcance`, `change request`) que (a) no nombra ningún `CR-NNN`, o (b) nombra uno sin archivo en `change-requests/`. El cambio está "explicado" donde nadie lo audita. Owner: `tycon-signed-scope-audit` | Crear la entrada formal en `change-requests/` con el template, y dejar la nota del `sprint-plan.md` apuntando a ella |

**Nivel INFO sin rule ID (a propósito)**: las stories agregadas que son infraestructura, test coverage, refactor o split interno son legítimas y NO reciben ID — el catálogo sólo tiene severidades `C` y `W`, y un ID INFO sería la primera excepción. Se listan como texto sin ID en la sección ✅ OK del reporte; su valor auditable son los casos *must-not-flag* de `SCOPE-W1`.

**Fuera del namespace `SCOPE-*` a propósito**: story que cubre un AC firmado sin declarar `signed_for_sprint` → `VAL-W8` (del validator). Cambios sutiles DENTRO de un AC (ej. "200 OK con persistencia transaccional" degradado a "200 OK") → **ninguna regla los cubre**; el cross-check es a nivel scope/sprint, no AC-level, y `SCOPE-W3` sólo detecta que la cita dejó de existir, no que su contenido se ablandó.

---

## Deferral Tracker — `tycon-deferral-tracker`

Cierra el loop entre lo que la story declaró diferir (`acs_pending` / `tasks_pending` / `tests_pending` en bloque `pipelines:`) y la trazabilidad concreta en código + repo + engram. Corre en Step 5 del `tycon-pipeline`, en paralelo con los otros advisors post-build. CRITICAL inmediato — bloquea commit prep.

### CRITICAL

| ID | Nombre | Fix típico |
|---|---|---|
| **DEFTR-C1** | Story con bloque `pipelines:` declara un AC/task/test como pending (`acs_pending`, `tasks_pending`, `tests_pending`) **pero NO existe ni una deuda abierta `DEF-{N.M}-...` de la story en los pendientes del equipo (ni, por lo anotado antes de T-596, una línea `[DEF-{N.M}-...]` en el `tasks/todo.md` congelado) NI una observation de engram con `type=decision` y keyword `Story {N.M}` que documente el bloqueo**. Equivale a "diferimos algo y nadie lo escribió en los lugares acordados — la deuda es fantasma" | Anotar la deuda por la puerta: `node scripts/tools/pending.js create --kind deuda --key DEF-{N.M}-{slug} --title … --detail "<bloqueador concreto + cómo desbloquear>" --story {N.M}`. **Y** guardar engram observation `mem_save type=decision content="Story {N.M} — ..."`. Mínimo 1 de 2. Recomendado los 2 |
| **DEFTR-C2** | `it.skip(...)`, `describe.skip(...)`, `xit(...)`, `[Fact(Skip="...")]`, `[Theory(Skip="...")]` en código modificado/creado por la implementación SIN comentario inmediatamente arriba con patrón `TODO(Story-{N}-deferral: ...)` o `// DEFERRED Story {N} — ...`. Aplica a archivos de tests del diff. Trace: tests skipped sin razón documentada se acumulan y nadie los reactiva | Agregar comentario inmediatamente arriba del `skip` referenciando la story owner + AC/Task + blocker. Ejemplo: `// TODO(Story-<N.M>-deferral: AC#7 ListadoEditor — blocked by backend Task 5.5)` |

### WARNING

| ID | Nombre | Fix típico |
|---|---|---|
| **DEFTR-W1** | `TODO(Story-{N}-deferral)` sin formato canónico esperado. El patrón completo es: `TODO(Story-{N.M}-deferral: AC#X \| Task y.z \| blocker: descripción concreta)`. Si el TODO existe pero no incluye `AC#`, `Task`, o `blocker:` → WARNING (el TODO es legible para humano pero el advisor no puede correlacionar con la story) | Completar el TODO con los 3 campos. Si la story no tiene AC asociado al deferral, omitir `AC#` y dejar `Task y.z` + `blocker:` |
| **DEFTR-W2** | Engram observation que documenta el deferral existe pero los pendientes del equipo NO tienen la deuda. Ambos lugares son canonical: engram para retro/correlación, los pendientes (el tablero) para el dev. Si solo está en engram, el dev no lo ve en el tablero | Anotar también la deuda `DEF-{N.M}-...` con `scripts/tools/pending.js create --kind deuda` |
| **DEFTR-W3** | Documentación de deferral en `tasks/todo.md`/engram menciona AC/Task que NO está declarado en `pipelines:` del frontmatter (desincronización inversa). Cross-check inverso: por cada `[DEF-{N.M}-...]` en `tasks/todo.md` y por cada engram obs `type=decision` keyword `Story {N.M}`, verificar que mencione algún item de `acs_pending`/`tasks_pending`/`tests_pending` del bloque `pipelines:` actual | Sincronizar el frontmatter — agregar el AC/Task al bloque `pipelines:` correspondiente, O remover la entrada de `tasks/todo.md`/engram si el deferral ya no aplica |

---

## AC Coverage Checker — `tycon-ac-coverage-checker`

Cross-checkea CADA AC + CADA Test declarado en la tabla `### Tests` de una story Mary+GOLD contra implementación concreta en código. Cierra el gap entre "spec firmado" y "código merged" que el DoD Gate 2 §1-§5 + Gate 1 no cubren (chequean cosas estructurales pero NO que cada AC literal esté implementado). Corre en Step 5 del `tycon-pipeline`, en paralelo con los otros advisors post-build. CRITICAL inmediato — bloquea commit prep si encuentra ACs/Tests sin evidencia.

**Por qué**: una story puede quedar `done` con el DoD Gate 2 y el Gate 1 en verde y tener ACs/Tests sin implementación (un evento que no se publica, catálogos fijos en el código en vez de cargados desde la API, un test con un id de relleno, un test cross-tenant que falta, un debounce que no es real). Sin este advisor, ningún otro detecta estos gaps.

### CRITICAL

| ID | Nombre | Fix típico |
|---|---|---|
| **ACCOV-C1** | Test `T-N` declarado en la tabla `### Tests` de la story sin test correspondiente en código. Heurística: grep en los archivos de prueba de cualquier corredor (`.test.*`, `.spec.*`, `Tests.cs`, `test_*.py`, `*_test.go`, `src/test/**`) por el nombre del test, sea cual sea su estilo (regla `test_names`), por su etiqueta, o por substring del título descriptivo. Excepción: si la story marca el test como `~~T37~~` o `[DEFERRED]` (strikethrough), saltearlo | Crear el test con nombre matching el `T-N` declarado. Si el test queda diferido, marcar strikethrough en la story + entry en `tasks/todo.md` (cae bajo DEFTR-C1) |
| **ACCOV-C2** | AC con keyword crítico declarado en `## Acceptance Criteria` pero sin implementación grep-able. La tabla de keywords (abajo, la misma del revisor) cubre eventos publicados, auditoría, validación de entrada, filtro por tenant, catálogos cargados desde la API, debounce y transiciones de estado, con las formas de cada stack | Implementar el comportamiento que falta. Si el AC realmente NO requiere implementación grep-able (falso positivo de heurística), justificar en PR + override explícito |
| **ACCOV-C3** | Test marcado como `[Fact]` o `it()` con nombre matching un AC, pero body SOLO contiene `Assert.NotNull` / `expect(x).toBeDefined()` sin verificación semántica de comportamiento. Es decir, el test existe en nombre pero no verifica nada útil — pasa con cualquier implementación incluso vacía | Agregar assertions semánticas: `Equal(`, `Contains(`, `Verify(... Times.Once)`, `toEqual(`, `toHaveBeenCalledWith(` validando el comportamiento esperado por el AC |
| **ACCOV-C4** | (2026-05-13) Modo `transition-to-done`: deferred-tracked items NO se aceptan como advisory cuando la story transiciona a `done`. Si hay deudas abiertas de la story en los pendientes, tags `[story-{N}-*]` activos en el `tasks/todo.md` congelado O `pipelines.X` con `status != done` → BLOQUEA transición. Por qué: los tests trackeados como deferred que el modo `review` marca advisory pasarían a `done` sin cerrarse | Cerrar todos los deferrals activos antes de transicionar a `done`, O ratificar con CR aprobado documentado en engram + commit |
| **ACCOV-C1-EXT** | (2026-05-13) Tests requeridos mencionados en **Task descriptions** del spec sin implementación. Amplía ACCOV-C1 más allá de la tabla `### Tests` — patterns: `"Test paridad ... vs ..."`, `"Test [nombre]"`, `"agregar test para"`, `"escribir test que verifique"`, `"verificar via test"`, `"covered by test"`. Por qué: un test pedido solo en una Task description (ej. *"Test paridad PUT vs POST event-discriminator"*), y no en la tabla `### Tests`, escapa a ACCOV-C1 | Implementar el test mencionado en la Task description, O mover el test a la tabla `### Tests` para tracking estructurado |
| **ACCOV-C5** | (2026-05-20) AC declarado en `## Acceptance Criteria` sin NINGÚN T-ID asignado en la tabla `### Tests`. Por qué: si un AC se agrega a la story y la tabla `### Tests` no se actualiza, el orquestador usa la tabla como guía y ese AC queda sin coverage E2E | Agregar a la tabla `### Tests` un T-ID dedicado al AC, citando `(AC #N)` en la columna "Resultado esperado". Excepción: si el AC dice "(implementación deferida — sin test esperado)" literal, saltearlo **Precedente escrito (2026-09-06)**: AC cubierto por una medición local que no viaja → `accov-governance-protocol.md` §6 (promover a fixture primero; la excepción exige 4 condiciones y waiver del dev). |
| **ACCOV-C6** | (2026-05-20) AC implementado solo con tests MOCKEADOS sin runtime equivalente. Por qué: con tests mockeados (`vi.fn().mockResolvedValue(...)`) el path real (button → fetch → SQL) nunca se ejerce, y un bug SQL (HTTP 500 por columnas inexistentes) llega a prod | Agregar Playwright E2E sin `page.route()` del endpoint involucrado + xUnit integration test del repo method (no solo mock). Excepción: story con `dod_runtime_exempt: true` en frontmatter |
| **ACCOV-C7** | (2026-05-20) El agente pasa un "checklist manual" al user al cerrar la story. La regla: el output del cierre es el resultado de `playwright test` + `dotnet test`, cero checklist manual. Si el agente dice "podés probar X, Y, Z para verificar", el pipeline falló — declaró done sin automatizar lo que él mismo definió como criterio "está bien hecho" | Convertir CADA item del checklist manual en un Playwright/xUnit test. Toda interacción user-visible mencionada en Tasks (click/escribir/seleccionar/ver/filtrar/hover) debe tener test que la ejerza. Excepción: cobertura runtime de endpoint puramente backend sin UI (usa DODRT-C1 + curl) |
| **ACCOV-C8** | (2026-05-20; **opcional desde 2026-09-16**: el hook ya no frena si falta, y si existe a medias avisa sin frenar — lo que frena el cierre es la matriz por AC) Self-audit `.advisors/dod-runtime/<storyId>-self-audit.md` al transicionar a `review`/`done`. Archivo debe enumerar (1) cobertura por AC, (2) cobertura por interacción UI, (3) gaps no cerrados con plan, (4) verificación no-regresión, (5) confianza 1-10 con razón. Hoy `on-pre-commit.js` no frena el commit por este archivo: si falta no dice nada, y si existe sin alguna de las cinco secciones avisa | Generar el self-audit ANTES de proponer el commit final. Estructura obligatoria documentada en el agent file. Heurística anti-rellenar: §3 "ninguno" + §2 con >5 items = sospechoso (CRITICAL). Confianza ≥9 con gaps documentados = contradicción (CRITICAL) |
| ~~ACCOV-C9~~ | ~~Meta-audit del self-audit obligatorio (2026-05-20)~~ | **RETIRADA 2026-09-16.** Cero hallazgos ACCOV-C7..C10 en los 286 registrados y anterior a la matriz por AC (DODRT-C6, 2026-07-10), que cruza cada AC con una ejecución real en vez de releer la prosa del agente. El `tycon-ac-coverage-checker` ya no la corre por default; queda a pedido. No se reusa el ID. |
| **ACCOV-C10** | (2026-05-20) Convergencia del self-audit entre iteraciones. Transición `review → done` requiere CONVERGENCIA: `gaps_iter_N ⊆ gaps_iter_{N-1}` (cero gaps nuevos). Si iter N descubre gaps que iter N-1 no tenía → bloquea done. Por qué: si cada "¿segurísimo?" descubre gaps nuevos, hace falta un criterio que cierre el ciclo | Cerrar gaps nuevos en código antes del próximo iter, O si son non-blocking aceptables, agregarlos al iter anterior + re-escribir como base + re-iter. Edge: solo existe iter 1 → permite si confidence ≥8 + no critical gaps. Excepción: `dod_convergence_exempt: true` + razón (típico hotfix urgente) |
| **ACCOV-C11** | (2026-08-25) Fix que agrega o modifica una **guarda de frescura** (un control que compara «lo medido» contra «el estado del producto») marcado `disposition: fixed` sin haberse visto en un checkout/worktree LIMPIO, en las dos direcciones: camino feliz verde (clon nuevo, nadie tocó nada → NO acusa) y rojo por la razón correcta. 🔴 Instrumento PROHIBIDO: `mtime`/`birthtime` de un archivo versionado como proxy de «cuándo cambió el producto» — en cualquier clon ese dato es la hora del checkout. Por qué: una guarda así pasa todo el pipeline (incluida la re-verificación D.i) porque en la máquina del dev el mtime SÍ es la edición; en CI acusa siempre y traba la publicación | Estampar un hash del CONTENIDO desde la propia medición y comparar hashes, o la fecha de commit del archivo (`git log -1 --format=%cI -- <path>`) sólo si el clon garantiza profundidad (con shallow vuelve vacío y cae al mtime otra vez). Probarlo en un worktree limpio ANTES de cerrar. Sin excepción: si no se puede probar así, el finding NO se cierra como `fixed` — se declara no verificado, con el motivo. Detalle: `accov-governance-protocol.md` |

### WARNING

| ID | Nombre | Fix típico |
|---|---|---|
| **ACCOV-W1** | AC declarado en `## Acceptance Criteria` que no aparece literalmente en ningún test del repo (búsqueda fuzzy por 3 keywords distintivos del AC). Si menos de 2 keywords matchean → WARNING (no CRITICAL porque heurística es laxa). Trace: AC sin coverage en test puede pasar el grep de ACCOV-C2 pero no tiene test que regrese si se rompe en el futuro | Agregar test cubriendo el AC o agregar el AC a la tabla `### Tests` |
| **ACCOV-W2** | Story declara `pipelines:.X.acs: [N1, N2, ...]` como `done` pero alguno de esos ACs falla ACCOV-C1 o ACCOV-C2 → eleva el WARNING a CRITICAL. Es decir, declarar un pipeline `done` con ACs cuya implementación falta el grep es bloqueante (no solo informativo) | Revertir el pipeline a `pending` o `review` hasta que ACCOV-C1/C2 estén verdes, O documentar override en commit + engram (raro — la heurística de ACCOV-C2 es robusta) |

**Heurística de ACCOV-C2** (tabla canónica de keywords → grep esperado):

| Keyword en AC | Grep esperado | Tipo |
|---|---|---|
| "se publica el evento ..." / "emite ..." / "broadcast" / "SignalR ... broadcast" | la llamada que publica con el nombre del evento citado: `publish(`, `emit(`, `send(`, `BroadcastAsync(` / `SendAsync(` (SignalR), `socket.emit(` | backend |
| "registra en la auditoría" / "audit event" | la llamada al servicio de auditoría del repo con la acción citada (p. ej. `LogAsync(` en .NET, `audit.log(`, `logger.audit(`) | backend |
| "valida ..." / "regla de validación" / "FluentValidation" / "validation rule" | el validador del pedido de entrada: `AbstractValidator<` / `RuleFor` (.NET), un esquema `zod` / `joi` / `pydantic`, anotaciones `@Valid` (Java) | backend |
| "filtra por tenant" / "aislado por tenant" / "TenantId" / "tenant scoping" | el filtro por tenant en las consultas: `WHERE TenantId`, `.where(tenant_id=`, el alcance del ORM | backend |
| "catálogo cargado desde la API" | la carga del catálogo desde el store o el servicio, no una lista fija en el código | frontend |
| "lista desplegable con el catálogo" | el `<select>` (o el componente equivalente) armado sobre el catálogo cargado, no `<option>` fijos | frontend |
| "500ms debounce" / "anti doble click" / "anti double-click" | `setTimeout.*500`, un candado mientras dura el pedido, o la función `debounce` del repo | frontend |
| "escucha el evento `x.actualizado`" | la suscripción con el nombre del evento: `.on(`, `addEventListener(`, `subscribe(` | frontend |
| "la auditoría registra `{ACTION}` con el valor anterior y el nuevo" / "`oldValue` y `newValue`" | la llamada de auditoría con `{ACTION}` y los dos valores (p. ej. `LogAsync("{ACTION}"` con oldValue/newValue) | backend |
| "transición de estado" / "rechaza con 409" | el cambio de estado y la respuesta 409: `409`, `Conflict`, `HttpStatus.CONFLICT`, o la excepción de conflicto del repo | backend |

Anti-patterns (lo que NO hace este advisor):
- NO ejecuta los tests (eso es `tycon-plugin-tests-coverage`).
- NO valida que el endpoint responda 200 (eso es DoD Gate 2 §1 smoke check).
- NO escribe tests faltantes (solo reporta).
- NO entiende semántica de código — es heurística de grep. Falsos positivos posibles cuando el AC usa keyword no canonical.

---

## Pipeline Preflight (paso «Arranque» del pipeline) — `tycon-pipeline`

Archivo del step: `~/.claude/agent-skills/skills/tycon-pipeline/steps/step-01-start.md`

Reglas que se ejecutan ANTES de arrancar el pipeline. Guards de workflow, no del código.

Forma canónica: `pipeline.js start --story <spec> --repo <dir>` corre C0/C1/C2/C4/C5 (+C6/C7/C8/C9) en 1 comando y pausa solo ante conflicto cross-sesión, rama protegida o pipeline abandonado.

### CRITICAL

| ID | Nombre | Fix típico |
|---|---|---|
| **PIPE-C0** | Story ya tiene pipeline activo en OTRA sesión (`marker.js find-by-story`) | Retomar con `marker.js adopt-session <sid>` (recomendado si la sesión vive); `clear-session <sid>` si murió; paralelo intencional documentado en engram. NO arrancar el «Arranque» desde cero. |
| **PIPE-C1** | Rama protegida detectada (`main`/`master`/`production`/`prod`/`release`) | `git checkout -b feat/{story-id}-{slug}` antes de implementar. Override requiere "continuar en main" explícito. |
| **PIPE-C5** (caso crítico) | `status: in-progress` en frontmatter SIN marker activo → pipeline abandonado (sesión previa murió sin cerrar) | Pausa con 3 opciones: retomar (engram summary + git status), reset a `ready-for-dev`, o cancelar. |

### WARNING

| ID | Nombre | Fix |
|---|---|---|
| **PIPE-C2** | `.gitignore` no contiene `.advisors/` o `.dashboard/` | Auto-append al `.gitignore` del repo (no pregunta — son artifacts locales del pipeline) |
| **PIPE-C3** | Working tree no limpio (cambios sin commitear) | Opcional, solo con `--strict-working-tree`. Advertir al usuario. |
| **PIPE-C4** | Marker file del pipeline no se pudo setear (`marker.js set`) — los hooks anti-bypass quedan ciegos | Avisar y NO bloquear; reintentar en Step 1. (Marker per-sessionId, 2026-05-15/17.) |
| **PIPE-C5** (caso normal) | Update de `status:` a `in-progress` falló (frontmatter sin línea `status:`, permisos) | Avisar y NO bloquear — el marker per-session sigue vigente; solo afecta detección cross-sesión futura. |
| **PIPE-C6** | Modo autónomo Nivel 1 no se pudo activar (`marker.js set-autonomous`) — default ON desde 2026-06-23 | Avisar y NO bloquear: cae a HITL puro. Opt-out: `--no-autonomous` / `TYCON_PIPELINE_NO_AUTONOMOUS=1`. |
| **PIPE-C7** | Repo TIENE specs Playwright pero NO declaró su gate E2E en `.tycon/advisors.yaml` (discoverability 2026-06-23) | Avisar al arrancar (`pipeline.js start` emite `E2E-GAP`): declarar `e2e.gate` + `frontend_dir` en `.tycon/advisors.yaml` — sin eso «Probar en vivo» no puede correr los E2E scoped. |
| **PIPE-C9** | Tooling esperado no disponible (codegraph / engram / workflow-tool / MCPs declarados por el repo) | AVISAR SIEMPRE (nunca degradar en silencio — regla TOOL.i) + escalera `raise_it`: CLI vía Bash si el binario está, fallback documentado si no. `workflow-tool` ausente → PREGUNTAR (se pierde la revisión a fondo). |
| **VAL-W18** | (2026-10-21) **Las pruebas de la story piden algo que el proyecto no declara** — lo calcula un programa, no el validador: `pipeline.js validators` devuelve `dependencias_de_pruebas` comparando las pruebas declaradas y el texto de la story con el `package.json` y el `tsconfig.json` más cercanos (`skills/tycon-pipeline/scripts/lib/test-deps.js`, tabla en `test-deps.json`). Hoy mira: el proveedor de cobertura de vitest (lo exige el portón, que corre `vitest run --coverage`), `@playwright/test`, `@types/node` y `node` en `compilerOptions.types` para pruebas TypeScript que usan Node, y los paquetes `@scope/nombre` que la story nombra en sus pruebas. No avisa si la story pone ese `package.json` en sus archivos y nombra el paquete. Un archivo ilegible sale «no medido», nunca lista vacía. Por qué: una story armada con pruebas nuevas dejó sin verificar tres paquetes; el pase adversarial vio uno por criterio propio. Lo suma el pipeline en el paso 1 (`steps/step-02-validate-story.md`), no un revisor; pausa como cualquier WARNING. Pasa a bloqueante cuando el tablero muestre que no da falsas alarmas. Owner: `pipeline.js validators` (programa). | Sumar el paquete al `package.json` (o `node` a `compilerOptions.types`), o poner ese archivo en la story con el paquete nombrado |
| **VAL-W21** | (2026-12-03) **Las pruebas simulan un servicio de afuera y ninguna va contra el real** — lo calcula un programa, no el validador: `pipeline.js validators` lo devuelve en `servicio_real` (`lib/story-checks.js`) y el paso «Validar la historia» lo suma a su reporte, antes de programar. Mira la sección de pruebas: si algún renglón simula (mock, stub, fake, simulado…) un servicio de afuera (proveedor, terceros, externo, vendor, pasarela…; «provider» suelto no, porque casi siempre es plomería propia) y ninguno va contra el real (sandbox o claves de prueba; real, en vivo o staging junto al servicio de afuera), avisa. Por qué: del reporte de fricción de un dev, una historia con todo simulado pasaba sin que nadie preguntara por el servicio real. Es un aviso: lo decide la persona. Medido el 3/12 sobre 5226 historias de los repos hermanos: salta en 38 (0,7 %) | Una prueba contra el servicio real o su sandbox (con sus claves de prueba), o una línea `sin-servicio-real: <por qué>` en la historia |
| **VAL-W20** | (2026-11-23) **La columna Archivos nombra lo que no es código declarado** — lo calcula un programa, no el validador: `pipeline.js mech-check` (`lib/story-checks.js`), que corre con los revisores, después de programar (no al validar la historia), mira la columna opcional `Archivos` de la tabla `### Tests` (story-format §6) y avisa si una celda nombra un archivo que no está en `files_to_modify` / `files_to_create` escrito igual, algo que no es código, o una prueba. Por qué: la matriz vence la evidencia de cada criterio por esos nombres; uno mal escrito deja su criterio venciendo con cualquier cambio, y se ve recién al cerrar | Escribir el nombre igual que en la lista declarada, nombrar el código que la prueba ejercita (no la prueba), o sacarlo de la celda |
| **DEPR-W1** | (2026-10-22) **Lo vivo nombra lo deprecado** — lo calcula un programa: `pipeline.js mech-check` mira cada línea agregada de un archivo que NO está deprecado y avisa si importa, requiere o escribe una ruta que la lista `deprecated` de `.tycon/advisors.yaml` declara deprecada (`skills/tycon-pipeline/scripts/lib/deprecated.js` → `vivoQueNombraDeprecado`), con el archivo, la línea y la ruta. Se detecta por nombre: un uso indirecto (registro dinámico, reflexión) no se ve. Por qué: lo vivo que se apoya en lo deprecado hace imposible borrarlo. No frena. Owner: `pipeline.js mech-check` (programa). | Apoyarse en el reemplazo que dice el motivo de la entrada, o decidir con la persona si esa parte deja de estar deprecada |

### ADVISORY (nunca bloquea)

| ID | Nombre | Acción |
|---|---|---|
| **PIPE-C8** | Modelo y/o reasoning effort de sesión no matchea la complejidad de la story (`pipeline.js model-hint`: LOW→equilibrado/`medium` · NORMAL→potente/`high` · pesada→potente/`xhigh`, el nivel máximo sólo si la organización lo declara · effort `max` nunca automático) | Sugerir `/model` en 1 línea (a lo sumo UN anuncio, solo-effort si el modelo ya matchea en banda LOW/heavy; en NORMAL común el effort default se calla). El user decide, override no se re-discute. (Modelo 2026-07-06; effort 2026-07-11.) |

---

## Security — `tycon-plugin-security-basics`

Archivo del advisor: `~/.claude/agent-skills/agents/tycon-plugin-security-basics.md`

### CRITICAL

| ID | Nombre | Fix típico |
|---|---|---|
| **SEC-C1** | URL o ruta armada con un valor de afuera sin escaparlo | Codificar el valor (`quote`, `encodeURIComponent`, `Uri.EscapeDataString`, `UriUtils.encodePathSegment`, `url.PathEscape`) y restringir el formato en la ruta |
| **SEC-C2** | Secretos escritos en el código | Leerlos de la configuración o de un gestor de secretos; sacar el valor del historial |
| **SEC-C3** | Entrada sin validar en una ruta que escribe | Validar contra un esquema o un tipo con reglas de obligatoriedad y formato (Pydantic, Zod, FluentValidation, Bean Validation) y rechazar con 400 |
| **SEC-C4** | Datos sensibles en la respuesta, sin un objeto de salida | Mapear a un objeto de salida con la lista explícita de campos públicos |
| **SEC-C5** | Datos del usuario en los registros | Registrar identificadores opacos, con parámetros estructurados |
| **SEC-C6** | Criptografía mal usada | El generador seguro del lenguaje (`secrets`, `crypto.randomBytes`, `RandomNumberGenerator`, `SecureRandom`, `crypto/rand`), Argon2id/bcrypt, GCM |
| **SEC-C7** | Acceso a archivos con una ruta de afuera | Resolver la ruta absoluta y rechazar si queda fuera de la raíz permitida |
| **SEC-C8** | Cadena de conexión escrita en el código | Leerla de la configuración y pasarla por inyección o una fábrica de conexiones |
| **SEC-C9** | Configuración de seguridad con un valor por defecto escrito en el código | Fallar al arrancar si falta la clave o credencial; nunca un valor por defecto que funcione. Espejo general de AUTH-C6 |
| **SEC-C10** | Ruta que escribe o lee datos sensibles abierta a «todos los usuarios registrados» (su lista de roles incluye el rol general, y entonces equivale a «cualquiera autenticado») | Sacar el rol general de la lista; un caso que pruebe 403 para un usuario con sólo ese rol |
| **SEC-C11** | Entrada sin tope que se guarda o que crece sin podar (cuerpo leído sin límite, campo de texto sin largo máximo o tope del servidor apagado, guardado en un campo sin tope; una fila por guardado). Por tamaño o crecimiento es SEC-C11, no SEC-C3 | Tope de tamaño en la entrada (413), largo máximo por campo, y podar o actualizar en vez de agregar |
| **SEC-C12** | Credencial del usuario devuelta tal cual (un objeto de salida con `token`/`rawToken`/`password`/`secret`/`apiKey`, típicamente en un GET) | Devolver sólo si existe, los últimos 4 caracteres o el vencimiento; la credencial se usa del lado del servidor |

### WARNING

| ID | Nombre | Fix típico |
|---|---|---|
| **SEC-W1** | CORS demasiado abierto (cualquier origen junto con credenciales) | Enumerar los orígenes permitidos |
| **SEC-W2** | SQL armado concatenando texto, sin parámetros | Consulta parametrizada (placeholders, `PreparedStatement`, el constructor de consultas del ORM) o la biblioteca de consultas seguras que el repo declare |
| **SEC-W3** | Deserialización sin tipo fuera de una ruta que escribe (en una que escribe es SEC-C3; CRITICAL si es un deserializador de objetos sobre datos de afuera: `pickle`, `yaml.load`, `BinaryFormatter`) | Tipo estricto o esquema |
| **SEC-W4** | Webhook sin verificar la firma del proveedor | Verificar la firma con el SDK del proveedor o un HMAC contra el secreto de la configuración, con comparación de tiempo constante, antes de procesar |
| **SEC-W5** | Webhook sin control de duplicados | Guardar el id del evento del proveedor (`event.id`, `MessageSid`, `X-GitHub-Delivery`) y saltear los ya vistos antes de procesar |
| **SEC-W6** | Credenciales del webhook en los registros | Registrar sólo metadatos seguros (proveedor, tipo de evento, id, hora); nunca el cuerpo completo, la firma ni encabezados de autorización |
| **SEC-W8** | Texto de un ARCHIVO EXTERNO al código publicado con el saneado aplicado sólo a «el mensaje» | Sanear **campo por campo** todo lo que se publique de esa fuente (motivos, títulos, notas, no sólo el campo obvio) con el mismo saneador del repo, y un caso que cargue cada campo con un marcador |
| **SEC-W7** | Servicio local escuchando en todas las interfaces | Escuchar en `127.0.0.1` por defecto (escala a CRITICAL si expone rutas sin autenticación) |

---

## Tests Coverage — `tycon-plugin-tests-coverage`

Archivo del advisor: `~/.claude/agent-skills/agents/tycon-plugin-tests-coverage.md`

### CRITICAL

| ID | Nombre | Fix típico |
|---|---|---|
| **TEST-C1** | Test suite en rojo | Arreglar tests rojos antes de commit |
| **TEST-C2** | Método público nuevo con 0% coverage | Mockear dependencies externas, no el service |
| **TEST-C3** | `Map()` / endpoint sin test de auth metadata | Test reflection sobre `Map()` |

### WARNING

| ID | Nombre | Fix típico |
|---|---|---|
| **TEST-W1** | AC sin test asociado | Agregar test o documentar excepción |
| **TEST-W2** | Coverage < 75% en archivo nuevo. 🔴 **2026-08-25 — el número era MENTIROSO en .NET**: `test-gate.sh` tomaba el `max(line-rate)` por filename, y en C# cada método `async` compila a una clase APARTE con el MISMO filename. Para un repository que los tests mockean, la clase "real" tiene sólo el constructor (line-rate=1) y las máquinas de estado con las consultas dan 0 — el max() se quedaba con el 1. Medido contra el cobertura real de un producto del equipo: un repository reportaba **100%** y su valor real es **13,3%** (8 líneas de 60); 45 de sus 187 archivos con datos inflaban >5 puntos, el peor 86,7. Ahora se SUMAN las líneas por filename dentro de cada `coverage.cobertura.xml`, y el `max()` queda sólo ENTRE cobertura distintos (el caso que ese max vino a resolver: un assembly que no tocó el archivo lo reporta en 0). Afecta a TODO repo .NET del equipo — el número baja y esa baja es la real. Red: `skills/tycon-pipeline/scripts/tests/test-coverage-parser.js` | Agregar tests faltantes |
| **TEST-W3** | Tests count < declarado en story | Implementar faltantes o corregir tabla |
| **TEST-W4** | Edge case/error path sin test | Test para branches no-happy-path |
| **TEST-W8** | El test mockea el repositorio/la base y por eso NUNCA ejercita la comparación SQL real: el defecto se disfraza de la condición que el código detecta («0 filas = no existía») y vive con tests verdes (caso `DOTNET-W13`, 7 meses en producción). **No la aplica ningún advisor hoy**: la cita `tycon-plugin-dotnet-conventions` como ángulo de `DOTNET-W13` (2026-09-02); se documenta acá para que la cita no quede huérfana (`rules-distill`). W5–W7 no existen: el número lo eligió la cita y se respeta para no renumerar. | Un test de integración contra SQL real por cada `WHERE` de igualdad sobre `datetime2`/decimales, o un assert sobre la SQL generada — no un mock del repositorio |
| **TEST-W9** | El test o el doble construye A MANO un objeto/estado para el que existe un constructor real en el repo (`build<X>Payload`, `create<X>`, o el propio componente que el mock reemplaza) y no lo usa: puede estar probando una forma de datos o un comportamiento que el código real NO produce. Dos formas: un doble que no imita el comportamiento real deja verde un AC falso; y una guarda que lee el payload en una forma que el constructor real nunca arma — el test lo arma a mano con la forma que la guarda espera, y el AC no se cumple nunca en producción. Sin esta regla sólo lo cazaba el pase adversarial. **Owner: `tycon-plugin-tests-coverage`** (aviso, no freno; semi-mecánico: existencia e importación del constructor). | Que el test importe y use el constructor/componente real; si no puede (dependencias pesadas), decir por qué junto al doble |
| **TEST-W10** | Assert de performance sobre un AGREGADO entre tablas o entornos: un test de integración con `SET STATISTICS IO` (o equivalente) asserta un total o una suma que incluye tablas distintas de la que el cambio toca. El agregado es una propiedad del plan que el motor elige en cada entorno (versión, estadísticas, volumen sembrado), no del cambio (medido: el total de lecturas SUBIÓ en CI, 1.329→1.928, mientras la tabla tocada bajó igual que en la máquina del dev, 659→321). Owner: `tycon-plugin-tests-coverage` (la cita desde 2026-09-06). | Assertar sólo la métrica que el cambio causa DIRECTAMENTE (la tabla u operación tocada); el agregado se mide y se REPORTA en el mensaje de falla para diagnóstico, nunca se asserta como gate. |
| **TEST-W11** | Pruebas no medidas: `tests-result.json` con `no_stack: true` (salida 3 de `test-gate.sh`): el portón no reconoce ninguna herramienta de pruebas en el repo y no corrió nada. Sin esta regla, la salida 3 se leía como TEST-C1 «artefacto ausente»: un crítico falso en un repo cuyas pruebas el portón no sabe correr. **Owner: `tycon-plugin-tests-coverage`** (aviso, no freno; el check del marcador queda «sin medir» y el cierre lo dice). | Declarar el comando de pruebas del repo en el sitio de la organización, pestaña Configuración → Tu tecnología → Cómo se corren las pruebas (`stack.test_runners` de `team-repos.json`) |

---

## DoD Runtime Checker — `tycon-dod-runtime-checker`

(2026-05-13) Cierra el gap entre **"build verde + tests verde + advisors verde"** y **"production-ready"**. La guía `definition-of-done.md` declara que *"Build verde NO alcanza"* — este advisor enforce los gates runtime que ningún otro advisor cubre. Corre **post-push, pre-`done`-transition** (NO en Step 5 paralelo — separado).

**Por qué**: con todos los advisors en verde post-loop D.i pueden escapar 3 gaps reales: smoke check runtime NO ejecutado, CI run post-push NO verificado, una transacción con la conexión de la capa de datos adentro NO verificado runtime. Este advisor cubre esos 3 gaps explícitamente.

### CRITICAL

| ID | Nombre | Fix típico |
|---|---|---|
| **DODRT-C1** | Smoke check runtime ausente — no existe evidencia de curl real contra el servidor local de desarrollo para los endpoints/features nuevos de la story. Heurística: identificar las rutas nuevas en los archivos modificados según el framework, buscar `.advisors/pipeline-runs/story-{N}-*/smoke-check.md` con output curl + response code. Si falta → CRITICAL | Levantar el servidor local de desarrollo, correr curl con la credencial que pida cada endpoint nuevo, capturar response code + body parseable, guardar en `.advisors/pipeline-runs/story-{N}-*/smoke-check.md` |
| **DODRT-C2** | CI run post-push no verificado — commit pusheado pero no hay evidencia de que CI pasó verde. Heurística: la CI de la rama por la capa (`platform.js ci read`; el comando de Azure DevOps, en `guides/integrations/ado-in-the-core.md`) o `gh run list --commit <sha> --json conclusion`. Si vacío → CRITICAL (puede ser un filtro de rutas del trigger que no incluye los archivos cambiados); si `failed` → CRITICAL | (a) verificar que el trigger del pipeline matchee los paths del diff; (b) si es el filtro de rutas, agregar un commit que toque una ruta del filtro para forzar el trigger; (c) re-correr advisor cuando CI termine |
| **DODRT-C3** | Patterns transaccionales sin runtime verification — código envuelve operaciones críticas en una transacción (`TransactionScope`, `transaction.atomic`, `@Transactional`, `prisma.$transaction`…), pero no hay test que fuerce excepción mid-transaction y verifique rollback total. Heurística: grep tx patterns en files modificados, cross-check con un test del feature que fuerce una excepción en medio y verifique que el estado no cambió | Agregar un test con una transacción real (base en memoria o en un contenedor) que fuerce una excepción mid-update y asserte que el estado no cambió. Sin esto, la conexión de la capa de datos puede no quedar dentro de la transacción |
| **DODRT-C4** | (2026-05-20) E2E declarado en `pipelines.X.tests_done` falla realness check del `tycon-e2e-realness-checker`. Heurística: leer frontmatter `pipelines:` block, por cada E2E name en `tests_done`, localizar el spec entre las pruebas de punta a punta del repo (las del disparo de `tycon-e2e-realness-checker`) y aplicar reglas REAL-C1/C2/C3. Si algún spec falla → bloquea status→done. Defensa estructural contra "E2E verde declarado como cobertura runtime de AC user-visible" cuando el spec en realidad es API-only stub o mockea backend de negocio. 🔴 **Pendiente (2026-08-21)**: el set de realness se amplió y esta fila —y el `.md` de este advisor— siguen enumerando las tres reglas originales; hay que ampliarlo a **todo el set `REAL-C*`**, si no los CRITICAL nuevos del realness checker no bloquean `status→done` | Fixear el spec según finding REAL-Cn correspondiente: agregar interacción UI real + asserts visuales DOM (REAL-C1), remover `page.route()` sobre endpoints de negocio (REAL-C2), agregar asserts visuales después del dev seam (REAL-C3). O remover el E2E falso de `tests_done` y declarar cobertura runtime por otro medio |
| **DODRT-C5** | (2026-07-03) UI story con E2E diferido (`pipelines.X.tests_pending` con `E2E-*` inexistentes) + smoke DRIVEN por-AC ausente/parcial/mockeado, O el orquestador afirmó "DoD complete/probado/verificado/smoke passed" (o entregó una guía "cómo probar" como si la hubiera ejecutado) sin ejecución real — sub-check anti pre-claim. Aplica AUNQUE el status siga `in-progress` (WIP no waivea). Heurística: diff cablea componentes de UI montados + `tests_pending` con `E2E-*` sin spec → exige `.advisors/dod-runtime/<story>-ui-smoke-*.md` real (app viva + datos seedeados, no `page.route()`) aserteando CADA AC de UI; cruzar AFIRMADO vs EJECUTADO | Correr un script Playwright que maneje la app real y asserte los N ACs de UI (cada modal/pantalla/RBAC/validación/estado visible), capturar evidencia (mapeo AC→assertion + screenshots). "E2E diferido" y "WIP in-progress" NO waivean. Nunca narrar verificación sin ejecutar; las guías al user etiquetan `✅ verificado-por-mí (evidencia)` vs `🔲 para-el-user`. Complementa ACCOV-C7 |
| **DODRT-C6** | (2026-07-10) Matriz de verificación runtime por AC: `dod` verde prueba que el spec E2E declarado terminó en 0, NO qué ACs quedaron ejercitados. Cada AC necesita evidencia de EJECUCIÓN (gate E2E con exit 0, o smoke registrado vía `smoke-run.sh`). Verde sólo si todo AC es RUNTIME o el resto está declarado `runtime_not_verifiable:` y aprobado por el USUARIO desde su terminal | Correr los ACs sin evidencia (E2E/smoke real) o declararlos imposibles con su `covered_by:` y pedirle el waiver TTY al usuario. Script: `runtime-matrix.js` |
| **DODRT-C7** | Guía de prueba manual del tester ausente o ilegible para una story operable a mano: faltan los pasos en criollo (`<repo>/qa/<sid>-pasos.md`), hay ACs verificados corriendo sin pasos, hay jerga de software, falta la review de legibilidad con veredicto OK, falta declarar con qué usuario se prueba, o (desde 2026-08-05) hay ACs cuyo TITULAR en la guía sería el texto técnico del criterio — incluidos los no verificables por la app, que igual aparecen y el tester los lee. Sólo se exige descripción cuando el AC no se entiende solo (lo decide el mismo detector de jerga), para no pedir de más | Escribir los pasos en castellano llano (qué hacer / qué tenés que ver), declarar `Usuario:` por AC o `Usuario por defecto:`, y correr la pasada de legibilidad. Script: `qa-guide.js --check` |
| **DODRT-C8** | (2026-08-05) **"Verificado corriendo" sobre un AC de ACCIÓN cuya acción nunca se ejecutó**: el AC describe algo que el usuario HACE (asignar, confirmar, crear, enviar, iniciar…) y la corrida sólo OBSERVÓ la pantalla — el E2E aserta que el botón es visible, la matriz lo da 🟢 RUNTIME y la acción falla en la app real. Heurística: verbo de mutación en el texto del AC + ausencia de (a) test del gate E2E titulado `@mutates` con el `@ac-N` del AC, o (b) smoke con método de escritura (`-X POST\|PUT\|PATCH\|DELETE`, `--data`). Veredicto `RUNTIME-PARCIAL`: bloquea igual que NOT-RUN | Hacer que la prueba EJECUTE la acción: test E2E con `@mutates ... @ac-N` que apriete el botón de verdad, o smoke que escriba vía `smoke-run.sh`. Si es materialmente imposible, declarar el AC en `runtime_not_verifiable:` con su `covered_by:` y que lo apruebe el usuario. Requiere que el gate E2E del repo escriba la sección `## Tests corridos` en su evidencia. Escotilla (deja rastro): `TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK=1`, que se retira el 2026-12-01: desde ese día se ignora, y la salida normal es ejecutar la acción o, si el verbo no es una acción, `@runtime-exempt(DODRT-C8)`. **2026-08-25 — el verbo se juzga por CONTEXTO, no por la lista sola** (por qué: en una feature READ-ONLY el falso positivo deja al pipeline SIN salida limpia, porque las tres salidas previstas exigen declarar una mutación que no ocurre). Neutralizan: negación INMEDIATA (`no se descarta`) y lookup (`resuelve en Parameters` — sólo `resolver` con complemento `en/por/contra/desde`). Desde 2026-10-07 también el condicional (`cada deploy borraría la columna`: describe lo que pasaría, no algo que el usuario hace; el futuro `se creará` sigue disparando) y el rechazo HTTP (`se rechaza sin invocar el handler: 401` — sólo `rechazar` con un código 4xx a menos de 45 caracteres en la misma oración; `el supervisor rechaza la solicitud` sigue disparando). Medido sobre 8336 ACs locales: saca 2, los dos rechazos de un sistema. Desde 2026-10-09, el «sin» pegado a un infinitivo de la lista (`sus pruebas pasan sin editar`, `reusa el servicio sin modificar sus contratos`: describen algo que NO pasa), salvo que el AC hable de repetición o duplicado (`el mismo pedido 2x → 200 sin crear duplicado`, `llega de nuevo`, `nuevamente`, `upsert`…): ahí alcanza UNA señal para que siga disparando. Medido sobre 11.888 criterios de 1.003 stories: cambian 59. Límite aceptado: dos criterios de acción cuyo verbo real no está en la lista (`arrancar`, `agregar`) marcaban sólo por ese «sin» y dejan de marcar; sumar verbos a la lista se mide aparte. NO neutralizan: negación lejana, ni un AC de RE-EJECUCIÓN (`con la orden ya iniciada … NO crea un duplicado` — ahí la acción SÍ se ejecuta, dos veces, y es justo donde más vale exigir la corrida; pide repetición + duplicación juntas). Cuando aun así la heurística se equivoca —el verbo NOMBRA un endpoint, un botón o un permiso y el AC verifica que la acción se BLOQUEA: `los endpoints asignar / cerrar retornan 403`— la salida es declararlo EN EL AC: `@runtime-exempt(DODRT-C8): <motivo>`. Corrige la CLASIFICACIÓN, NO la verificación (el AC sigue necesitando su evidencia de corrida). Motivo OBLIGATORIO (sin motivo no cuenta y avisa), cada uso contado en el artefacto y en warnings, y con ≥3 en una misma story el artefacto grita. Medido sobre 1222 stories / 8864 ACs del equipo: el fix de contexto rescata 213 falsos positivos con 0 positivos nuevos, y quedan ~238 que sólo la declaración resuelve |
| **DODRT-C9** | (2026-08-25) **Procedencia del target del smoke — "verde contra la laptop" indistinguible de "verde"**: el smoke corre contra un servidor local de desarrollo que sirve un backend cuyo commit existe SOLO en esa máquina (el push nunca se ejecutó); la evidencia dice "verde" sin registrar contra qué, y los endpoints responden 200 precisamente porque el código que falta en el remoto está en el disco — el front se promueve a main llamando endpoints que no existen en ningún deploy posible. DODRT-C2 no lo cubre (su waive branch-aware aplica al commit propio; acá el agujero es el repo DEPENDIENTE). Heurística: evidencia de smoke en `.advisors/dod-runtime/` sin bloque `## Target` (URL + por repo involucrado: path, SHA del HEAD servido, presencia en `origin`) → C9 evidencia ciega; SHA declarado NO presente en origin (verificable con `git branch -r --contains <sha>` si el path existe) → C9; smoke `localhost` de story frontend sin NINGÚN repo backend declarado → C9 procedencia incompleta; path no verificable en esta máquina → WARNING explícito, nunca silencio. **Excepción**: el repo de la propia historia sin commits todavía (la primera historia de un repo recién creado) es procedencia válida —lo probado es el diff de la historia, sólo en este disco— y no es C9; `smoke-run.sh` lo anota solo en el registro del humo (`target.estado: sin-commits`). Un repo del que se depende sin commits sigue siendo C9. Criterio ÚNICO: "presente en origin" (alcanzable desde algún ref de origin — una feature pusheada sin mergear NO es finding); "ancestor de origin/main" queda informativo. Límite declarado: el bloque lo escribe el auditado (v2: el smoke-runner estampa la procedencia solo) | Agregar el bloque `## Target` a la evidencia (`git rev-parse HEAD` + `git branch -r --contains <sha>` por repo involucrado); si el SHA no está en origin → pushear ANTES de cerrar la story. Complementa la capa mecánica: hook `unpushed-work-notice.js` (aviso al arranque/stop/push) + step 0.6 de `/tycon-merge-to-main` (scan del grupo de repos en el preflight) |
| **DODRT-C10** | (2026-10-15) **Resultado fabricado — la prueba encuentra lo que el propio flujo escribió**: la evidencia de un AC escribe en la base (o archivo, cola, estado) el dato que el «Then» dice que la app produce y después lo verifica, sin una acción de la app en el medio. Sembrar el «Given» y después ejercer la app NO es finding; tampoco un `INSERT` cuando el AC mismo es sobre la base. Lee el registro de humos, las salidas guardadas (`<clave>-smoke-outputs/`), los `.md`/`.sql`/scripts de la carpeta de evidencia y el Debug Log. **Límite honesto**: sólo ve lo que quedó en la evidencia; un `INSERT` por fuera del envoltorio no deja rastro (preventiva y parcial, como C9). Caso: revisión de otro arnés, 2026-10-15. | Ejercer la acción de la app que produce el dato (sembrar sólo el «Given»), o pasar el AC a `runtime_not_verifiable:` con `reason:` + `covered_by:` y la firma del dev por terminal. |

### WARNING

| ID | Nombre | Fix típico |
|---|---|---|
| **DODRT-W1** | Smoke check ejecutado pero sin captura estructurada en `.advisors/pipeline-runs/<story>/smoke-check.md` | Capturar curl outputs + response codes en archivo persistente para auditoría regulatoria (21 CFR Part 11 / ISO 15189 si aplica) |
| **DODRT-W2** | CI configurado pero `paths:` triggers no incluyen archivos del diff (probable trigger no-fire) | Ajustar `trigger.paths.include` en `azure-pipelines.yml` o `.github/workflows/*.yml` para cubrir paths del feature |
| **DODRT-W3** | (2026-07-15) Smoke/script/E2E contra staging/prod con la forma de ruta del servidor local, cuando el despliegue declara otra (un prefijo del host o del gateway, una base path, un nombre de app en la ruta). Heurística: URLs no-localhost en la evidencia de smoke (`smoke-check.md`, scripts, specs E2E) comparadas con la forma que declara el repo para el entorno desplegado (configuración del despliegue, del gateway o del proxy, base path de la app). Sin forma declarada, no hay W3. También el diagnóstico «endpoint roto en staging» ante un 404 vacío cuando el mismo path anda en local. | La URL con la forma del despliegue. La forma de cada stack llega con la nota de su paquete para este revisor (`reviewer-notes/tycon-dod-runtime-checker.md`) |
| **DODRT-W4** | (2026-10-15) La expectativa de un humo `"v":2` con `acs` no dice nada («ok», «funciona»), no habla del «Then» del AC que dice cubrir, o la salida guardada no muestra lo que el `pass_if` dice. El envoltorio exige el texto antes de correr; esta regla juzga si sostiene el AC. Juicio del revisor, sin caso estable en el banco todavía. | Re-correr con un `--pass-if` que nombre el resultado del AC, y revisar el comando si la salida no lo muestra. |

Anti-patterns (lo que NO hace este advisor):
- NO ejecuta el smoke check por su cuenta (solo verifica que se haya hecho).
- NO triggea el CI run (solo verifica que pasó).
- NO escribe los tests de rollback (solo verifica que existen).

---

## Spec-First Checker — `tycon-spec-first-checker`

Archivo del advisor: `~/.claude/agent-skills/agents/tycon-spec-first-checker.md`

Cierra el loop **código → spec** detectando scope creep no documentado entre una story Mary+GOLD y el diff propuesto o implementado. Corre en **dos modos**: pre-coding (antes de cada coding phase del Step 4 del `tycon-pipeline`) y post-implementation (Step 5 paralelo, y **default** si el caller no declara `phase`). CRITICAL inmediato — bloquea coding phase o commit prep si encuentra endpoints/componentes/contratos/filtros/exceptions no descritos en spec.

**Stack-agnostic**: sirve para cualquier organización y cualquier lenguaje con stories Mary+GOLD. Lo que cada regla mira (endpoint, componente, contrato, error, servicio, predicado, archivos de prueba excluidos) se reconoce con la sección «Patrones por familia de lenguaje» del revisor: .NET, Node, Python, Go, Java y Kotlin, Ruby, PHP y el frontend (React, Vue, Svelte), más los contratos y los predicados de cada uno. Son guía para leer, no regex ciegos; un lenguaje que no está ahí se lee por analogía.

**Por qué**: la regla "spec-first: si surge algo nuevo durante implementación, actualizá la story PRIMERO, después código" se puede romper varias veces dentro de una misma story (un wiring olvidado, un error mapping nuevo, un filtro de tenant, un response shape distinto, UI nueva), y cada vez la corrige el usuario a mano. Sin este advisor, ningún otro detecta el patrón "código primero, spec después".

### CRITICAL — bloquea coding phase / commit prep

| ID | Nombre | Fix típico |
|---|---|---|
| **SPEC-C1** | Endpoint REST nuevo, registrado por el servidor (`endpoints.MapGet(`, `[HttpGet]`, `app.get(`, `@app.get(`, `r.GET(`, `@GetMapping(`, `config/routes.rb`, `Route::get(`…) o llamado por el cliente (`fetch(`, `api.post(`…), que NO aparece literalmente en `## Acceptance Criteria` ni en `### Archivos a crear/modificar` del spec. Cuenta sea cual sea el tipo del constructor de endpoints (propio del proyecto o de una plataforma) | Actualizar AC del spec mencionando el endpoint (verbo + ruta + response shape) ANTES de implementar. Si la ruta ya estaba documentada y solo cambió el handler interno, OK |
| **SPEC-C2** | Archivo de componente UI nuevo (`.tsx`, `.jsx`, `.vue` o `.svelte`) sin AC que lo mencione; si se exporta desde el barrel del feature, es público y de mayor riesgo | Agregar referencia al componente en AC correspondiente + `### Archivos a crear/modificar` antes de codear |
| **SPEC-C3** | Cambio de response shape de endpoint existente: el tipo o modelo de salida (record, DTO, interface, pydantic `BaseModel`, `struct` con tags `json:`, serializer, API Resource…) agrega/quita/renombra campos respecto al shape declarado en spec | Actualizar la sección del AC que describe el shape (e.g. AC #1 "preview endpoint shape") con la lista nueva de campos ANTES de mergear |
| **SPEC-C4** | ⚠️ **Alcance ACOTADO 2026-08-21 — la parte de campos extra en payload/evento migró a `SPEC-W7`.** Hoy cubre SOLO la mitad mecánica y objetiva: el AC declara una compound condition con `AND` / `Y` / `+ además` / `adicionalmente` que combina ≥2 predicados y el código evalúa menos predicados de los declarados (verificable contando predicados). Ejemplo: el AC dice *"Si los hashes divergen → 409 **AND** the diff classifier finds at least one incompatible field"* — código emite DIVERGENT_PAYLOAD siempre que hash diverja sin chequear el 2do predicado. Antes del 2026-08-21 esta regla también cubría "assertion/branch que asume comportamiento no declarado" con campos de más en un payload; esa mitad es de juicio (su propio fix admitía "OK") y hoy es `SPEC-W7` | (a) update spec para reflejar la decisión defensiva (drift legítimo + Change Log entry), O (b) update code para implementar el predicado faltante — decidir según riesgo operativo. Con comentario en código **Y** entrada en `## Change Log` degrada a `SPEC-W4` (nunca a `SPEC-W2`) |
| **SPEC-C5** | Nueva excepción o error tipado (`class XxxException : Exception`, `class XxxError(Exception)`, `var ErrXxx = errors.New(`, `class XxxError < StandardError`…) o nuevo mapeo de una excepción concreta a un status code (un `catch`, `rescue` o manejador de esa excepción) que NO aparece en sección `### Errores` del spec. Un status devuelto a secas, sin excepción con nombre (`abort(404)`, `return Response(status=404)`, `head :not_found`), no cuenta | Agregar la exception type + condiciones que la disparan + HTTP response mapping a `### Errores` del spec ANTES de mergear el código que la lanza |
| **SPEC-C6** | Veredicto emitido sin haber podido leer los insumos (auto-chequeo: corre SIEMPRE y PRIMERO). La story no se resuelve/no se lee, su frontmatter no cierra o no expone `story:`/`status:` con el regex de `lint-story-frontmatter.js`, no hay `## Acceptance Criteria` con ≥1 AC numerado, o el diff/lista de archivos llega vacío. Sin esta regla, "el control no corrió" y "el control salió limpio" se ven idénticos (🟢 OK falso), y un spec ilegible produce una lluvia de falsos CRITICAL | Veredicto obligatorio **INCONCLUSO** nombrando qué insumo faltó — nunca 🟢 OK, y no se emiten findings de las otras reglas. Fix: corregir `story_path`, arreglar el frontmatter, o pasar el diff real |
| **SPEC-C7** | Hook, store action o servicio nuevo sin mención en el spec: símbolo exportado NO-componente agregado por el diff (hook o composable `use[A-Z]…` exportado, acción nueva de un store, servicio nuevo, que es la clase o el módulo de servicio de cada lenguaje (`*Service`, `@Service`, `services/`), método público nuevo de un `*Service`/`*Orchestrator`) sin match en el body de la story. No cuentan por sí solos `@Component`, `@Injectable()`, los jobs ni los `*Handler`: sólo si el nombre o la carpeta dicen que es un servicio. Es el pecado de `SPEC-C2` en los archivos donde `C2` no mira. Ejemplo: un hook `useColaDeArmadoSync` nuevo sin AC. **Desempate**: un componente de UI (`.tsx`, `.jsx`, `.vue`, `.svelte`) → `SPEC-C2`; todo lo demás → `SPEC-C7`, nunca los dos | Agregar el hook/acción/servicio al AC que lo justifica + a `### Archivos a crear/modificar` ANTES de implementarlo. Excluir: archivos de prueba de cada familia (`__tests__/`, `*.test.ts`, `*Tests.cs`, `test_*.py`, `*_test.go`, `*_spec.rb`, `*Test.php`…), helpers privados/no exportados, renombres cuyo nombre viejo sí está en el spec |
| **SPEC-C8** | Contrato de ENTRADA nuevo o cambiado sin AC: campo **obligatorio** (no nullable, sin default) en el input de un endpoint YA documentado (tipo `*Request`/`*Command`/`*Input`/`*Payload`, parámetro de ruta, query, header o body, parámetro nuevo del handler, objeto que manda el cliente; por lenguaje en «Patrones por familia de lenguaje» del revisor) que el AC no menciona. `SPEC-C3` cubre sólo la SALIDA; un contrato tiene dos mitades y la de entrada es la que **rompe al cliente** (agregar campo a la respuesta es aditivo, exigir un campo nuevo es breaking) | Actualizar el AC del endpoint con el contrato de entrada completo (campos + obligatoriedad) ANTES de codear el consumidor. Excluir: campos opcionales/nullable/con default, y campos de infraestructura que inyecta el framework o el contexto de la sesión y ya son convención del repo (el inquilino o el usuario tomados de la sesión, el token de cancelación) |
| **SPEC-C9** | Filtro, scoping o regla de negocio agregada a una consulta sin AC: predicado **agregado por el diff** (el ORM o el constructor de consultas del proyecto: `.Where(`, `.filter(`, `.where(`, `->where(`, `WHERE` en SQL de texto…) sobre un campo de visibilidad (`TenantId`, `UserId`, `Estado`, `Activo`, `DeletedAt`, `IsDeleted`…) cuyo resultado llega a una respuesta HTTP o a la UI, sin AC que lo declare — el usuario ve otros datos sin que nadie lo haya aprobado. Ejemplo: un security fix `WHERE TenantId` en un listado, sin AC | Agregar al AC la regla de visibilidad ("el listado excluye X", "el listado se acota al inquilino del usuario") ANTES de mergear. Si es un fix de seguridad urgente, entra igual pero con entrada en `## Change Log` el mismo día. Excluir: predicados sobre la PK del propio lookup (`Id == id`), filtros en tests, predicados preexistentes sólo reordenados |

### WARNING — no bloquea, reportar

| ID | Nombre | Fix típico |
|---|---|---|
| **SPEC-W1** | Comentario en código tipo `// TODO update spec`, `// spec-later`, `// post-spec`, `// FIXME: spec drift`, `// HACK: not in spec`, `// XXX: spec missing` | Actualizar el spec con la decisión declarada + remover el TODO antes de marcar `review`. Es drift declarado honesto pero requiere acción |
| **SPEC-W2** | Spec menciona entidad (`XxxModal`, `useXxxStore`, `GET /...`) que NO existe en código (gap inverso al scope creep) | Implementar la entidad, O remover la referencia del spec, O agregarla a `tasks_pending` de algún pipeline. Excluir: entidades en `tasks_pending`/`acs_pending` (deferral documentado) o en `### Lo que NO hay que hacer` (anti-pattern citado) |
| **SPEC-W3** | Endpoint declara response con discriminated union (`status: 'A' \| 'B' \| 'C'`) Y spec enumera comportamientos distintos por status value en ACs distintos Y componente consumer NO inspecciona el field discriminator (`response.status === '<value>'` / `switch`) — UX declarado en spec queda dead-code. **Ejemplo**: un drawer que invoca `/reprint` pero ignora `response.status` pierde el PDF in-memory cuando la impresora no responde. | Agregar branching sobre `response.status` con UI distinta por value (per AC referenciado). ALTERNATIVA: documentar en el AC que el componente ignora intencionalmente los demás statuses + referencia cruzada a quien sí los maneja |
| **SPEC-W4** | Drift defensivo documentado — degradación de `SPEC-C4`. Un hallazgo que califica como `SPEC-C4` cuando se cumplen **ambas** condiciones: comentario en el código (misma línea o hasta 3 arriba) que matchee `// decisión defensiva` / `// más estricto que el spec` / `// spec drift:`, **Y** entrada correspondiente en `## Change Log` de la story. Con una sola de las dos sigue siendo `SPEC-C4`. **ID propio desde 2026-08-21**: antes esta degradación se reportaba como `SPEC-W2`, que es una regla distinta (gap inverso) — la colisión hacía que un `W2` significara dos cosas incompatibles y que el conteo de uso fuera falso | Ninguno automático — es un ítem de revisión humana. Si la razón no convence, se convierte en un cambio de spec |
| **SPEC-W5** | El spec se editó junto con el código, sin `## Change Log`: el `.md` de la story está entre los `modified_files` del mismo diff que trae el código, el diff toca líneas dentro de `## Acceptance Criteria`, y no hay entrada nueva en `## Change Log`. Es la huella barata de "acomodar el AC al código ya escrito" — el resultado se ve idéntico a spec-first bien hecho y es lo contrario. WARNING porque la señal es indirecta (el advisor no tiene git y no puede probar el orden) | Agregar la entrada al `## Change Log` diciendo qué AC cambió y por qué. Si el cambio nació del código, decirlo — es información, no una falta. Excluir: cambios sólo en `### Dev Notes`/`### Tests`/`## Dev Agent Record`/frontmatter, y stories creadas en el mismo diff |
| **SPEC-W6** | Exención aplicada sin marcador ni razón: marcador de exención mal formado (sin rule ID, sin razón, o con razón genérica — `"no aplica"`, `"ok"`, `"ver arriba"`). El marcador válido es `// @spec-first-exempt(SPEC-CN): <razón>` en el código o `spec_first_exempt:` en el frontmatter de la story (convención copiada de `// @realness-exempt` de `tycon-e2e-realness-checker`). Existe porque el advisor prometía un "override con razón documentada" sin decir **dónde** se registra: sin marcador, cualquier hallazgo se descartaba sin rastro y Claude y Codex podían decidir distinto pasando ambos el banco | Escribir la razón real en el marcador, o dejar que el hallazgo salga. Con marcador válido el finding original se suprime y queda `SPEC-W6` informativo; con marcador mal formado sale `SPEC-W6` **y** el hallazgo original. Sin marcador, un hallazgo NO se puede descartar |
| **SPEC-W7** | Campos extra en payload/evento no declarados en el AC: el código emite un evento/payload cuya lista de campos excede la enumerada literalmente en el AC (ej.: audit event con `tenantId`/`sessionId` de más), **sin** condición compuesta involucrada (si la hay, es `SPEC-C4`). **Escindida de `SPEC-C4` el 2026-08-21**: es la mitad de juicio de aquella regla, cuyo propio texto de fix admitía que la respuesta correcta puede ser "OK" — un CRITICAL así no es una severidad, es una pregunta | Si los campos son intencionales, actualizar el AC; si son detalle interno, documentarlo en `### Dev Notes` |

> **Nota de numeración (2026-08-21)**: la propuesta original incluía un `SPEC-W7` para "dependencia o setting nuevo sin mención en el spec". Se descartó (ya lo cubren otros controles) y los WARNING restantes se renumeraron para no dejar hueco — la regla de campos extra, propuesta como `SPEC-W8`, quedó publicada como `SPEC-W7`. **No existe `SPEC-W8`.**

| Regla | Qué | Estado |
|---|---|---|
| ~~SPEC-W8~~ | ~~número propuesto y nunca publicado~~ | **RETIRADO 2026-08-21 — el número se quemó al renumerar: la regla quedó como `SPEC-W7`. Se registra acá para que un revisor que lo nombre en una nota de historia no cuente como huérfano.** |

Anti-patterns (lo que NO hace este advisor):

- NO valida tests (eso es `tycon-plugin-tests-coverage` + `tycon-ac-coverage-checker`).
- NO valida wiring mount/callsite (eso es `tycon-feature-wiring-checker`).
- NO valida convenciones de código (eso es de los revisores de convenciones de cada stack).
- NO bloquea WARNINGs (`SPEC-W1..W7` son advisory).
- NO reescribe el spec — solo reporta gaps. El dev/agent humano actualiza la story.
- NO entiende semántica profunda — heurística grep + parsing simple. Falsos positivos posibles (sinónimos, renombres internos sin cambio de contrato público). El único override es el marcador de `SPEC-W6`; no hay otro.
- NO detecta el mount de un componente que YA existía (`SPEC-C2` exige archivo NEW) — eso es `tycon-feature-wiring-checker`.
- NO prueba el ORDEN real spec→código (no tiene acceso a git): `SPEC-W5` detecta sólo su huella, y por eso es WARNING.
- NO mira dependencias nuevas ni settings de despliegue — fuera de alcance (ya lo cubren otros controles).

---

## Silent Failure Hunter — `tycon-silent-failure-hunter`

Advisor condicional, para cualquier lenguaje. Caza fallos silenciosos en el código que cambió: errores que pasan sin que nadie se entere. Las reglas son tres ideas —**error tragado**, **tarea lanzada sin esperar** y **valor por defecto que tapa una falla**— y el texto del revisor trae una tabla de formas típicas por lenguaje (C#, TypeScript/JavaScript, Go, Rust, Python, Java/Kotlin, PHP, Ruby, Swift, C/C++ y bash). Un lenguaje que no está en la tabla se revisa por las tres ideas. Distingue lo legítimo: pruebas que esperan un error, la cancelación pedida de una tarea, reintentos con espera, manejadores de eventos de una interfaz de escritorio, limpiezas que ignoran un error a propósito. Inspirado en ECC silent-failure-hunter, llevado a cualquier lenguaje.

**Trigger**: diff con código de producción (cualquier fuente de `code-files.js`, las terminaciones que suma la organización en `stack.code_extensions`, y los guiones `.sh`) cuyas líneas agregadas manejan, descartan o tapan un error: las palabras de manejo de errores de cada lenguaje (`try`/`catch`/`except`/`rescue`/`recover`/`if err != nil`/`async`/`await`…) y las formas que no usan ninguna: descartar con `_` (`_ = f()`, `v, _ :=`), `void f()`, `contextlib.suppress`, `runCatching`, lanzar sin esperar (`go f()`, `create_task`, `runAsync`, `GlobalScope.launch`, `Thread.new`), y en su lenguaje, `Task {` de Swift, las de Rust (`unwrap_or_default`, `.ok()`, `let _ =`, `tokio::spawn`, `Err(_)`) y el `@` de PHP (no en plantillas `.blade.php` ni en comentarios de documentación). Un `.sh` de producción alcanza solo. Las pruebas no cuentan.

### CRITICAL

| ID | Nombre | Fix típico |
|---|---|---|
| **SILENT-C1** | Error atrapado o descartado sin nada: bloque vacío (`catch { }`, `except: pass`), error descartado o encadenado sin valor que se use (`f rescue nil`, `.catch(() => {})`, `_ = f()` en Go, `let _ =` sobre un `Result`), `\|\| true` o `set +e` sobre un paso que importa en un guion | Registrar con contexto y decidir: propagar, o devolver un valor por defecto que el contrato diga en forma explícita |
| **SILENT-C2** | Bloque que atrapa el error (`catch`/`except`/`rescue`) y lo convierte en un valor normal sin registro ni razón escrita (`return null`/`[]`/`None`). La forma encadenada a la llamada es W1 | Registrar con contexto; el valor por defecto sólo si el contrato lo permite, con un comentario que lo diga |
| **SILENT-C3** | Error vuelto a lanzar perdiendo la causa original (en Python, sólo `from None` la borra: lanzar dentro de un `except` ya la encadena); `from None` es legítimo cuando el error nuevo ya nombra la causa | Encadenar la causa: C# `throw new X("…", ex)` o `throw;`; TS/JS `{ cause: e }`; Python `raise … from e`; Go `%w`; Java `new X("…", e)` |
| **SILENT-C4** | Función asíncrona cuyo error no puede llegar a nadie (`async void` fuera de un manejador de interfaz) | Que devuelva algo que se pueda esperar (`async Task` en lugar de `async void`) y que quien llama lo espere |
| **SILENT-C5** | Tarea lanzada sin esperar en un camino que importa (`_ = FooAsync()`, promesa sin `await`, `forEach(async …)`, `asyncio.create_task` sin guardar, `go f()` sin canal de error, `cmd &` sin `wait`) | Esperarla y manejar su error (`forEach(async …)` → `for … of` con `await` o `Promise.all`); si tiene que correr aparte, envolverla para que registre (y cuente) su fallo |

### WARNING

| ID | Nombre | Fix típico |
|---|---|---|
| **SILENT-W1** | Valor por defecto encadenado a la llamada que falla, sin registro (`.catch(() => [])`, `runCatching { … }.getOrNull()`, `.unwrap_or_default()`, `x rescue 0`) | Registrar antes de devolver el valor, o propagar |
| **SILENT-W2** | Se registra el error y se sigue como si nada (registro + `return null`/`[]`) | Escribir el contrato («devuelve vacío si falla») en la documentación de la función y sumar alarma o métrica; o propagar |
| **SILENT-W3** | Respuesta HTTP usada sin mirar su código de estado (`GetAsync` sin `EnsureSuccessStatusCode`, `fetch` sin `res.ok`, `requests` sin `raise_for_status()`) | Mirar el estado antes de usar el cuerpo, o manejar cada caso |
| **SILENT-W4** | Transacción sin deshacer en el manejo de error | Deshacer y propagar, o la forma que deshace sola (`TransactionScope`, `with conn:`, `defer tx.Rollback()`) |
| **SILENT-W5** | Datos de afuera leídos sin manejar que vengan mal (`JSON.parse` sobre `localStorage`, `fetch` o `postMessage`) | Atrapar el error de lectura, registrar una muestra corta y devolver un valor definido, o validar con un esquema |
| **SILENT-W6** | Manejador asíncrono de eventos o mensajes sin manejo de error propio (SignalR `connection.on`, socket.io, `EventEmitter.on` con `async`): según la biblioteca, el fallo queda absorbido o como un rechazo que nadie atiende, y el evento se pierde | Envolver el cuerpo para que registre el fallo con el nombre del evento (y lo cuente) |
| **SILENT-W7** | El fallo de una OPERACIÓN se colapsa en un `bool`/`null` que el controlador traduce a UNA sola respuesta al usuario, cuando la función distingue por dentro ≥2 causas con nombre propio (registros, errores o mensajes distintos por rama). El código sabía por qué falló y tiró el dato: el usuario lee «not found» ante un conflicto de concurrencia y la hipótesis correcta se descarta de un vistazo. Las TRES condiciones juntas — consumidor HTTP + una sola respuesta + ≥2 causas —, y las preguntas (`Is*`/`Has*`/`Can*`/`Try*` con parámetro de salida) quedan fuera por nombre y por forma: medido sobre un código .NET grande, sin la tercera condición sale un candidato cada veinte archivos, y con las tres queda menos del 4 % de esos (deuda declarada). Owner: `tycon-silent-failure-hunter`. | Un resultado que diga la causa (`enum`/record/tipo suma: `Updated`/`NotFound`/`Conflict`) y el controlador traduce cada causa a su código y su mensaje (409 ante el conflicto real) |

### Anti-patterns como advisor (false positives a NO flagear)

- ❌ NO flagear un error ignorado con su razón escrita (`catch { /* esperado: … */ }`) — el comentario ES la documentación.
- ❌ NO flagear las pruebas que esperan un error (`Assert.Throws<X>()`, `toThrow()`, `pytest.raises`, `assertThrows`).
- ❌ NO flagear la cancelación pedida de una tarea (`OperationCanceledException` con el token cancelado, `asyncio.CancelledError` que se vuelve a lanzar, `context.Canceled`).
- ❌ NO flagear una política de reintentos con espera (Polly, `tenacity`) mientras el último fallo termine visible.
- ❌ NO flagear `async void` en un manejador de eventos de una interfaz de escritorio. En un servicio, un trabajador de fondo o un servidor, sí.
- ❌ NO flagear en un guion la limpieza que ignora un error a propósito (`rm -f tmp || true`), la pregunta de si algo existe (`command -v x >/dev/null 2>&1`, `grep -q`), el «no encontré» o «distinto» que es la respuesta (`grep -c … || true`, `diff … || true`), ni un `2>/dev/null` sobre algo cuyo código de salida sí se mira.
- ❌ NO responder «limpio» porque el lenguaje no está en la tabla: se revisa por las tres ideas.
- ❌ NO inventar fixes sin saber el contrato de la función. Si dudás de la intención, marcalo como "needs review", no como fix concreto.

---

## LLM Cost Reviewer — `llm-cost-reviewer`

Advisor condicional para el costo de las llamadas a modelos de lenguaje (Anthropic, OpenAI, Voyage, Cohere, Google, OpenRouter, Bedrock, y bibliotecas encima como LangChain o LiteLLM), en cualquier lenguaje. El texto del revisor trae una tabla por lenguaje (JS/TS, Python, Go, Java/Kotlin, C#, Ruby, Rust) con cómo se importa cada SDK y cómo se escribe el tope de salida, el tiempo máximo y los reintentos; un lenguaje o un SDK que no está ahí se revisa por la idea de cada regla. Trigger: diff cuyas líneas agregadas importan un SDK de modelos o de embeddings en cualquiera de esos lenguajes (o en las terminaciones que suma la organización) o agregan una llamada típica (`messages.create`, `chat.completions.create`, `responses.create`, `embeddings.create`, `generateText`, `Messages.New`) o una llamada directa a la API de un proveedor, o que toca una carpeta `llm/` o `embeddings/` en cualquier nivel. Antes de marcar, el revisor confirma que la llamada es a un modelo (`messages.create` también es de Twilio, Mailgun o un ORM). Una vez en el set, lo vuelve a lanzar un cambio en cualquier fuente de producción.

### CRITICAL — gasto sin techo o falla sin recuperación

| ID | Nombre | Fix típico |
|---|---|---|
| **LLMCOST-C1** | Llamada al modelo sin un tope de salida razonable | Sin tope de tokens de salida, o en el máximo del modelo cuando la salida esperada es corta: se pagan tokens que nadie usa si el modelo divaga. Fix: un tope ajustado a lo esperado (reordenar o clasificar: 200-500; un análisis: 1000-2000) |
| **LLMCOST-C2** | Llamadas al modelo en un bucle sin tope | Un bucle o un `map` asíncrono sobre N elementos sin juntar ni limitar la concurrencia: 1000 elementos = 1000 llamadas. Fix: juntar elementos en una llamada, o limitar la concurrencia (`pLimit(10)`, `asyncio.Semaphore(10)`, `errgroup.SetLimit(10)`) |
| **LLMCOST-C3** | Sin caché compartida en una operación determinista | La misma consulta de 50 usuarios se paga 50 veces. Fix: caché con clave en la entrada normalizada (más lo que cambie el resultado), con vencimiento, mirada antes de llamar al modelo |
| **LLMCOST-C4** | Llamada al modelo sin tiempo máximo | El servicio puede colgarse: sin tiempo máximo la llamada queda pendiente y agota las conexiones. Fix: un tiempo máximo explícito (30-60 s un mensaje, 10 s embeddings) con la forma de cada lenguaje |
| **LLMCOST-C5** | Endpoint que llama al modelo sin límite por usuario | Un usuario, a propósito o sin querer, vacía la cuota del mes. Fix: un límite por usuario (10-50 llamadas por hora) |
| **LLMCOST-C6** | Clave del proveedor escrita en el código o leída de un archivo | Tiene que venir del entorno o de un gestor de secretos. Fix: leerla del entorno y validar al arrancar que está. Si se commiteó, rotarla |

### WARNING — ahorros que se pierden

| ID | Nombre | Fix típico |
|---|---|---|
| **LLMCOST-W1** | Caché de prompt sin activar en un prompt de sistema grande (más de unos 1024 tokens) | Los tokens cacheados cuestan mucho menos (90 % menos en Anthropic). Fix: activar la caché del proveedor (`cache_control` en Anthropic; en otros, la parte fija primero) |
| **LLMCOST-W2** | Embeddings sin juntar | Un texto por llamada, N veces. Fix: mandar los textos juntos hasta el máximo del proveedor por llamada |
| **LLMCOST-W3** | Modelo más caro del necesario | El modelo grande de una familia para reordenar, extraer o clasificar, que el chico resuelve a varias veces menos. Fix: el chico para lo simple; el grande donde hace falta razonar |
| **LLMCOST-W4** | Sin plan ante un servicio saturado (529, 429, 503) | Sin reintentos con espera ni respaldo, la función falla cuando el proveedor se satura. Fix: reintentos con espera exponencial (3 intentos) y, si hace falta, un modelo de respaldo; confirmar cuántas veces reintenta el SDK solo |

---

## E2E Realness Checker — `tycon-e2e-realness-checker`

Advisor condicional stack-agnostic. Audita specs Playwright contra E2E "verdes" que no ejercen el flujo real. Trigger: el diff toca una prueba de punta a punta: `.spec.ts`, `.spec.tsx`, `.spec.js`, `.spec.mjs` o `.spec.cjs` bajo `e2e/` o `playwright/` (en cualquier nivel) o bajo `.tycon/advisors.yaml → e2e.specs_dir`. Las de Cypress quedan afuera.

**Opt-out (endurecido 2026-08-21)**: `// @realness-exempt(REAL-CN): <razón concreta>` — **con el rule ID que exime**. Un marcador válido suprime ESE finding puntual, nunca el archivo entero, y **la exención queda registrada en el reporte** (`REAL-W3`). El marcador viejo sin rule ID ya no suprime nada. Alcances válidos: `test()` (preferido), `describe()`, header del archivo (sólo con un `test()` o razón que declare el alcance completo).

**Definición canónica de "assert visual"** (vale para `C1`/`C3`/`C6`/`W7`): matchers `toBeVisible|toBeHidden|toContainText|toHaveText|toHaveValue|toBeChecked|toBeEnabled|toBeDisabled` sobre un **locator**, descontando los smoke asserts (`body`/`html`/`head`/`*`). `toHaveClass`/`toHaveAttribute` NO cuentan; `toHaveURL`/`toHaveTitle` se cuentan aparte.

**IDs reservados, no publicados**: `~~REAL-C5~~` (el agujero "goto y nada más" quedó dentro de `REAL-C1` ampliada) · `~~REAL-W5~~` (spec contra host/puerto fijo — descartada, ya la cubre `DODRT-W3`). No se reutilizan.

### CRITICAL — bloquea commit prep y status→done

| ID | Nombre | Fix típico |
|---|---|---|
| **REAL-C4** | Veredicto emitido sin haber podido leer los specs (auto-chequeo, corre SIEMPRE y PRIMERO) | No llegó ningún spec (`changed_specs` vacío sin `flag_all`), un path no resuelve/no se lee, el archivo no tiene ningún `test(`/`it(` parseable, o `flag_all: true` con `Glob` vacío. Veredicto obligatorio **INCONCLUSO**, nunca GREEN, nombrando qué insumo faltó. Fix: pasar la lista real de specs del diff, corregir el path, o correr con `flag_all` sobre un repo con `tests/e2e/`. Análogo de `SCOPE-C5` / `SPEC-C6` |
| **REAL-C1** | Spec que no ejerce la feature — 0 interacciones UI **y** 0 asserts visuales de feature (**alcance AMPLIADO 2026-08-21**) | Antes exigía además `api_requests > 0 \|\| page_goto == 0`; esa cláusula dejaba escapar el caso más puro (spec con `page.goto` y nada más). Hoy la condición es sólo `ui_interactions == 0 && feature_visual_asserts == 0`: cubre el API-only stub, el goto decorativo y el spec cuyo único assert es sobre `body`. Los asserts de URL no la satisfacen. Fix: interacción UI real + `expect(<locator>).toBeVisible()`, mover a `tests/api/`, o marcador de exención válido |
| **REAL-C2** | Backend de negocio con respuesta FABRICADA — `page.route(…, route.fulfill(…))` en el `test()` (**alcance ACOTADO 2026-08-21**) | Antes el algoritmo contaba **cualquier** `page.route(` sobre un patrón de negocio (un espía `route.continue()` disparaba CRITICAL); ahora es sólo `fulfill`, y toda otra intercepción migró a `REAL-C7`. Invalida runtime end-to-end: verifica que el frontend manda bien la request, no que el backend responda, ni middleware/auth/tenant scoping. Fix: sacar el `fulfill` y sembrar datos con un helper que postee al backend real |
| **REAL-C3** | Dev seam usado sin asserts visuales del DOM (**PROJECT-gated** desde 2026-08-21) | Sólo corre si el repo declara `.tycon/advisors.yaml → e2e_realness.dev_seam_pattern` (antes el patrón `window.__ceibo*Store` estaba hardcodeado: regla publicada y muerta por construcción fuera de un proyecto). Cuando no aplica **se declara en el reporte**, no desaparece. Además pasó a exigir asserts de **feature** (antes un `body.toBeVisible()` la salvaba). Fix: tras cada `page.evaluate` que abre un componente, `expect(getByTestId(…)).toBeVisible()` + assert de contenido |
| **REAL-C6** | Interactúa con la UI y no comprueba nada observable | `ui_interactions > 0 && feature_visual_asserts == 0 && url_asserts == 0`: hace los clicks reales y después comprueba estado interno (`page.evaluate`, `localStorage`, store) o nada. Si el botón deja de dibujar el resultado, el test sigue verde. El caso leve (sólo `toHaveURL`) tiene ID propio: `REAL-W7`. Fix: agregar al menos un assert sobre el DOM que el usuario vería |
| **REAL-C7** | Backend de negocio interceptado por una vía que no es `route.fulfill()` en el `test()` | `context.route(`/`browserContext.route(`, `page.routeFromHAR(`/`context.routeFromHAR(`, `fulfill` desde `beforeEach`/`beforeAll`, `route.abort()` o `route.continue({…})` **con overrides**, o `import` de `msw`/`@mswjs/`/`nock`/`fetch-mock`/`jest-fetch-mock` en `tests/e2e/`. Mismo pecado que `C2` escrito de otra forma — y `context.route()` es la forma que Playwright recomienda para mockear todo un archivo. Excepciones: assets, telemetría y refresh de auth, con comentario inline. Fix: el mismo de `REAL-C2` |
| **REAL-C8** | Spec que se auto-saltea cuando el entorno no responde (`skip-on-not-ok`) | `test.skip(!res.ok(), …)`, `if (!res.ok()) test.skip(…)`, `test.skip(!process.env.X, …)` o `return` temprano tras un probe fallido, **sin** el override fail-loud de `guides/definition-of-done.md` §2 (env var `<DOMAIN>_REQUIRED=1` que **lanza** en vez de saltear). Un backend roto produce una corrida "verde" — estaba prohibido en prosa en esa guía y sin ningún rule ID que lo enforceara. El `test.skip()` **incondicional** NO cae acá: es `DEFTR-C2`. Fix: implementar el override fail-loud y setearlo en el CI dedicado |

### WARNING — no bloquea pero requiere acción documentada

| ID | Nombre | Fix típico |
|---|---|---|
| **REAL-W1** | Spec menciona AC user-visible en describe/test name sin `page.goto` | **Alcance fijado 2026-08-21**: se busca sólo en el **nombre** de `describe()`/`test()`, nunca en el cuerpo (el regex viejo miraba tres lugares distintos según dónde se lo leyera). Lista canónica stack-agnostic; la enumeración de roles de un cliente se retiró y se generalizó a `ve el`/`ve la`. Ampliable por repo con `e2e_realness.user_visible_keywords`. Fix: agregar `page.goto` o marcador de exención con razón |
| **REAL-W2** | Timing-based asserts (`page.waitForTimeout(>=500)` ≥ 3 veces) | Race conditions + slow CI. Fix: reemplazar por `await expect(...).toBeVisible({ timeout })` o `page.waitForResponse(...)` |
| **REAL-W3** | Exención registrada, o marcador de exención inválido | **Dos caras, las dos se reportan.** (a) marcador bien formado → suprime ESE finding y queda listado con archivo, alcance y razón; (b) marcador inválido → **finding, y el hallazgo original sale igual**: sin rule ID, razón vacía o genérica (`TODO`, `n/a`, `ok`, `temporal`, `por ahora`, `ver arriba`), alcance mayor al que la razón justifica, o exención muerta (la regla eximida no habría disparado — huella de copy-paste). Antes de esta regla, un comentario en la línea 1 apagaba todas las reglas del archivo **sin dejar rastro en el reporte**. Sin marcador válido, un hallazgo no se puede descartar. Fix: escribir el marcador completo en el bloque que corresponde, o dejar que el hallazgo salga |
| **REAL-W4** | La exención delega la cobertura visual en un spec que no existe | Marcador cuya razón nombra otro archivo/test (`covered in <path>`, `cubierto por <path>`, `E2E-<n>`) y ese destino no existe, es él mismo API-only, o no contiene el test citado; también si afirma cobertura "en otro lado" sin nombrar dónde. Es una promesa de cobertura auto-emitida — el falso verde, movido del spec al comentario. Fix: apuntar al spec real, o sacar la exención y escribir el assert acá |
| **REAL-W6** | E2E declarado en `pipelines.X.tests_done` que no aparece entre los specs auditados | Requiere `story_path`. Por cada E2E declarado: no se encuentra entre las pruebas de punta a punta del repo, o se encuentra pero no está en el diff que la story declara como entrega de esta tanda. Era una instrucción en el prompt del orquestador, sin ID y por lo tanto no asertable. **Owner: `tycon-e2e-realness-checker`** (el spec no está, en Step 5 sobre el diff) · **Co-enforced: `tycon-dod-runtime-checker`** vía `DODRT-C4` (el spec está y falla realness, en el gate de `done`) — es la misma familia con dos puntos de aplicación, el ID no se duplica. Fix: entregar el spec, o sacarlo de `tests_done` y declarar la cobertura por otro medio |
| **REAL-W7** | Navegación asertada sólo por la URL | `ui_interactions > 0 && feature_visual_asserts == 0 && url_asserts > 0`. Un cambio de ruta es observable, pero no prueba que la pantalla renderizó. Nace de **partir `REAL-C6`**: la degradación interna habría dejado un ID con dos severidades, imposible de assertar en el banco. Fix: agregar un assert sobre un elemento de la pantalla destino además del `toHaveURL` |

### ⚙️ Config del repo que GATEA o AFLOJA estas reglas — `.tycon/advisors.yaml → e2e_realness`

> Documentado acá el **2026-08-25**. Hasta esa fecha estas tres llaves cambiaban el
> comportamiento de reglas CRITICAL y **`business_endpoint_excludes` no figuraba en ningún
> lado** — ni en este catálogo ni en las guías: sólo en el `.md` del advisor. Una llave que
> afloja dos reglas críticas y no está publicada es indistinguible de una puerta trasera:
> quien la usa no deja rastro auditable, y quien audita no sabe que existe.

| Llave | Qué le hace a las reglas | Dirección |
|---|---|---|
| `dev_seam_pattern` | **GATE de `REAL-C3`.** Sin la llave, `REAL-C3` **no corre** (se declara no aplicable en el reporte, no desaparece en silencio) | Ausente = regla apagada |
| `business_endpoint_excludes` | **AFLOJA `REAL-C2` y `REAL-C7`.** Suma patrones a la lista canónica de exclusiones: una intercepción de un endpoint excluido deja de ser CRITICAL. El repo **puede sumar exclusiones, nunca quitarlas** — y una exclusión sigue necesitando su comentario inline con el motivo (sin él es `REAL-W3`, no verde) | Cada entrada **reduce** cobertura |
| `user_visible_keywords` | **ENDURECE `REAL-W1`.** Suma vocabulario del dominio a la lista canónica | Cada entrada **aumenta** cobertura |

**Lo que hay que mirar en un diff que toca este bloque**: que `business_endpoint_excludes`
**crezca** es el cambio que apaga cobertura, y hoy nada lo ejerce automáticamente — editar
`.tycon/advisors.yaml` no selecciona ningún revisor (es el hueco C6 de la auditoría; un
`lint-config` es lo que vendría a cerrarlo). Hasta que exista, es revisión humana.

### 🕳 Gotcha conocido, SIN rule ID: el assert que pasa por estado que dejó OTRO test

**No tiene ID a propósito**: no es detectable leyendo el spec aislado, que es lo único que ve un
advisor. Se documenta acá porque el set `REAL-C*` cubre todas las otras formas de falso verde y
alguien va a buscar ésta en esta tabla.

**Ejemplo**: un spec —"la tarjeta abre el
calendario"— assertea que el panel de detalle **desaparece** al abrir el calendario. El
calendario en realidad es un MODAL que se dibuja SOBRE el panel, así que esa aserción es falsa. Y
pasa igual: encadenado con los specs anteriores queda una gestión heredada abierta que hace
desaparecer el panel por OTRA razón. Corrido en aislamiento, falla.

**Por qué es su propia clase.** Los `REAL-C*` atacan specs que no ejercen la feature (`C1`), backend
fabricado (`C2`/`C7`), dev-seam sin asserts (`C3`), interacción sin observable (`C6`/`W7`) y
auto-skip sobre entorno roto (`C8`). Acá el spec **hace todo bien**: interactúa de verdad, assertea
algo visible, no mockea nada. Lo que está mal es la RAZÓN por la que pasa — y esa razón no está en
el archivo, está en el test de antes. Ningún análisis estático lo ve.

**Dónde sí se puede ver.** El gate de merge corre la suite **encadenada**; el pipeline de advisors
mira spec por spec. La señal es el DIFF entre los dos modos: un spec que pasa encadenado y falla
aislado está apoyado en estado ajeno. Es más caro que un advisor (hay que correr dos veces) y por
eso queda como propuesta, no como regla.

**Qué hacer mientras tanto.** Si un E2E toca estado compartido (una gestión, una conversación, una
sesión), que **siembre lo suyo y lo limpie**. Y ante un verde sospechoso, la pregunta barata es:
*¿pasa si lo corro solo?* — `npx playwright test <spec>` sin el resto de la suite.

---

## i18n Hardcoded Text Reviewer — `i18n-hardcoded-text-reviewer`

Advisor condicional **PROJECT-gated** (no por diff). Audita texto visible al usuario hardcodeado (sin pasar por i18n) en proyectos que lo declaran. **Activación**: el repo tiene `.tycon/advisors.yaml` con `i18n.required: true` **Y** el diff toca `.tsx/.ts/.jsx/.js/.cs`. Es el primer advisor gatillado por *capacidad declarada del proyecto* en vez de por el contenido del diff — generaliza "si el proyecto requiere i18n, que no se nos escape de nuevo". **Scope: solo lo NUEVO/modificado del diff, nunca el backlog histórico** (eso es trabajo de stories de sweep, no del gate). Lee `.tycon/advisors.yaml` para `hook`, `locales_glob`, `backend_required`, `audiences`, `shared_libs`. Opt-out por línea: `// @i18n-allow: <razón>`. Por qué: sin gate, los textos hardcodeados se acumulan (medido en una auditoría: 512). Creado 2026-06-01.

### CRITICAL — label visible primario nuevo hardcodeado

| ID | Nombre | Fix típico |
|---|---|---|
| **I18N-C1** | Label/título/botón/placeholder visible **nuevo** sin `t()` | Texto en JSX renderizado o prop de UI (`label`/`title`/`placeholder`/`heading`/`confirmLabel`/`subtitle`) agregado/modificado por el diff, que no pasa por el hook i18n. Fix: agregar la clave al catálogo (`locales_glob`) y usar `t('area.key')`. Excepción: `// @i18n-allow: <razón>` |
| **I18N-C2** | Mapa de labels visibles hardcodeado | Object literal código→nombre mostrado (`const STAGE_LABELS = { ARM: 'Armado' }`, `ETAPA_LABELS`, `ROL_LABELS`, `STATUS_LABELS`) introducido por el diff y renderizado en UI. Multiplica duplicación (el mismo mapa termina copiado en N archivos). Fix: centralizar en el catálogo + helper que devuelve la clave i18n (patrón `stageLabels.ts`) |

### WARNING — texto secundario / librería / backend

| ID | Nombre | Fix típico |
|---|---|---|
| **I18N-W1** | Toast/error/confirm/notificación **nuevo** sin `t()` | Mensaje user-facing (`toast.success('...')`, `showToast`, `alert`, `window.confirm`, error construido para mostrar, `addNotification`) agregado por el diff sin i18n. Fix: clave i18n + `t(...)` |
| **I18N-W2** | Texto de usuario en librería compartida agnóstica | String visible hardcodeado en un path de `shared_libs` (ej. `shared/ui`). La lib la consumen varias apps y no tiene i18n propio → impone idioma a todas. Fix: exponer como prop de label traducible con default en idioma actual (patrón labels-as-props); cada app la llena con su `t()` |
| **I18N-W3** | Mensaje user-facing de backend sin criterio de audiencia | Solo si `backend_required: true`. `message` de `Ceibo*Exception`/`ProblemDetails.Detail`/`Results.BadRequest("...")`/`.WithMessage("...")` **nuevo** sin pasar por el mecanismo i18n, o con idioma que no respeta `audiences` (operador en EN, o LIS en ES sin criterio). Fix: resolver vía el mecanismo del ADR backend + idioma según audiencia |
| **I18N-W4** | Clave i18n agregada a un solo locale (drift de catálogo) | El diff agrega una clave a un archivo de `locales_glob` pero no a los otros locales (cuando hay >1) → "Missing key" en runtime para el idioma faltante. Fix: agregar la clave a todos los locales. Inerte mientras haya 1 solo locale |
| **I18N-W5** | Texto en español NO neutro (voseo / argentinismos) | Solo si `spanish_variant: neutral`. Texto user-facing nuevo (JSX, prop UI, toast/error, valor `es.json`, `message` backend) con formas rioplatenses: voseo imperativo ("Ingresá", "Seleccioná", "Reintentá", "Marcá", "Cargá", "Describí", "Elegí"…), voseo pronominal/conjugación ("vos", "tenés", "podés", "querés", "hacés"…), léxico regional ("acá"→"aquí"). Fix: reescribir neutro (infinitivo "Ingresar"/"Seleccionar", o "usted"/impersonal "Ingrese", "aquí"). 🔴 Requiere criterio, NO grep: `Mercadería`/`Categoría`/`Recepción`/`está`/`código`/`región` terminan en acento y NO son voseo — no marcar |

---

## Safety Guard — `safety-guard-pre.sh`

Hook `PreToolUse` matcher `Bash|PowerShell` (la herramienta PowerShell de Claude Code en Windows, 2026-10-04; cada regla con su forma de PowerShell, mismo id). Bloqueo de comandos destructivos irreversibles. **No es un advisor** (no analiza diffs ni produce findings de review) — es un **hook en tiempo real** que aborta la ejecución con `exit 2` y mensaje a stderr. Las reglas se citan en el mensaje del bloqueo. Prendido por default; opt-out vía `TYCON_SAFETY_GUARD=0`. Saltearlo lo decide la persona: firma la emergencia en su terminal, para ese comando; `TYCON_SAFETY_OFF=1` ya no apaga nada y ninguna frase en el chat lo abre. Ver `guides/safety-guard.md` para detalle.

### CRITICAL — Filesystem

| ID | Nombre | Fix típico |
|---|---|---|
| **FS-C1** | `sudo rm ...` | Diagnosticar permission issue real; no usar sudo rm como workaround |
| **FS-C2** | `rm -rf /` o variantes con paths absolutos críticos | Especificar el path real (`/tmp/foo`, `~/Downloads/bar`) |
| **FS-C3** | `rm -rf ~` / `rm -rf $HOME` | Especificar subpath bajo $HOME (`~/.cache/foo`) |
| **FS-C4** | `rm -rf .` / `rm -rf ..` (cwd o parent wipe) | Especificar qué borrar (`rm -rf node_modules`, `rm -rf bin obj`) |
| **FS-C5** | `chmod -R 777` / `chmod 777 /` | Diagnosticar quién falla con permisos; dar solo lo necesario (`chmod u+x`) |

### CRITICAL — Git

| ID | Nombre | Fix típico |
|---|---|---|
| **GIT-C1** | `git push --force` / `-f` / `--force-with-lease` a `main`/`master`/`dev`/`release/*` | Para feature branch propia: `--force-with-lease` a esa branch específica. Para main: hablarlo en el equipo |
| **GIT-C2** | `--no-verify` en `git commit`/`push`/`merge`/`rebase` (también con opciones de git antes del subcomando), `git commit -n`, y `core.hooksPath` apuntado a otra carpeta para ese comando | Arreglar lo que el hook reporta. Si el hook está roto, fixearlo, no bypassearlo. Ver `git-commit-conventions.md` |
| **GIT-C3** | `git clean -fdx` (incluye gitignored) | Sin `-x`: `git clean -fd`. Para preview: `git clean -ndx` |
| **GIT-C6** | `git reset --hard` o `git stash` (también `clear` y `drop` sin decir cuál) con cambios sin commitear o la pila con algo: pueden ser de otra sesión | Un commit de trabajo en curso (`git add <tus archivos> && git commit -m "trabajo en curso: <qué>"`), o `git stash push -m <etiqueta> -- <tus archivos>` |
| **GIT-C7** | Encolar o mergear un pedido de GitHub cuyo autor no es del equipo (`pull_requests.team_authors` del perfil): el merge del pedido por su comando, con o sin `--auto`; `enqueuePullRequest`, `enablePullRequestAutoMerge` o `mergePullRequest` por la API; un merge sobre `pulls/<n>/merge`. Sin saber de quién es el pedido, frena. Las consultas pasan aunque nombren «merge» (ver un pedido, sus pruebas o la lista de los mezclados, el campo `mergeStateStatus`, una lectura de la API con una referencia que termina en `/merge`) | La firma del dueño (`escape:external-pr`) en la ventana, con un click o un «aprobado»; nunca por delegación |
| **GIT-C8** | Cambiar a dónde apunta `origin` con `git remote set-url origin <url>`, escrito solo y con la dirección a la vista. Otra forma de cambiarlo la frena el freno de escrituras por consola | La firma del dueño (`escape:origin-change`) en la ventana, con un click o un «aprobado», para la dirección que muestra el cuadro; nunca por delegación |
| **GIT-C9** | Cambiar la configuración global de git: un `git config --global` (o `git config set --global`) que escribe, también `--unset`, `--add` o `--edit`. Escrito de otra forma (con una variable, una sustitución u otro comando al lado), frena sin ventana. Leer (`--get`, `--list`, `get`, `list`) y la configuración del repo pasan | La firma del dueño (`escape:global-git-config`) en la ventana, con un click o un «aprobado», para el cambio que muestra el cuadro; nunca por delegación. Para un repo solo, sin `--global` |

### CRITICAL — Supply chain

| ID | Nombre | Fix típico |
|---|---|---|
| **SUP-C1** | `curl ... \| bash` / `wget ... \| sh` / `... \| zsh` | Bajar primero (`curl -o /tmp/x.sh URL`), inspeccionar, luego `bash /tmp/x.sh` |
| **SUP-C2** | `eval $(curl ...)` / `eval $(wget ...)` | Idem SUP-C1 |

### CRITICAL — BMAD fuera de la versión del arnés

| ID | Nombre | Fix típico |
|---|---|---|
| **BMAD-C1** | La limpieza de BMAD 6 (`migrate_v6.py --clean` o abreviada) en un repo con historias nuestras, o en uno que no se puede saber | La puesta a punto del repo la hace el arnés, sin limpieza; si la persona decide limpiar, firma la emergencia |
| **BMAD-C2** | El instalador de skills (`npx skills add\|update`) sobre BMAD | BMAD lo reparte el arnés; para volver, se borra la carpeta real y el arnés repone el enlace |
| **BMAD-C3** | El instalador de BMAD (`npx bmad-method`), salvo su ayuda o su versión | Idem BMAD-C2 |

### CRITICAL — Publicación accidental

| ID | Nombre | Fix típico |
|---|---|---|
| **PUB-C1** | `npm publish` | Si era intencional, la persona firma la emergencia en su terminal, con el número del cartel, y se repite el comando tal cual. Verificar que el package no contenga secretos |
| **PUB-C2** | `yarn publish` | Idem PUB-C1 |
| **PUB-C3** | `dotnet nuget push` | Solo CI/release pipeline debería pushear NuGet. Si manual a propósito: override + verificar `.nupkg` |

### CRITICAL — SQL

| ID | Nombre | Fix típico |
|---|---|---|
| **SQL-C1** | `DROP DATABASE` | Si REALMENTE necesitás recrear (típicamente `*_DEV`): override + restaurar backup |
| **SQL-C2** | `DROP TABLE` inline (no en `.sql` migration) | Crear migration nueva con `tycon-new-migration`. Para exploratorio en `*_DEV`: override |

### CRITICAL — Secret reading

| ID | Nombre | Fix típico |
|---|---|---|
| **SEC-C1** *(safety-guard)* | `cat ~/.ssh/...` / `cat .../.aws/credentials` | Para verificar existencia: `ls -la ~/.ssh/`. Para contenido: wrapper que no exponga |
| **SEC-C2** *(safety-guard)* | `cat .env` / `cat .env.*` / `less .env` / `head .env` / `tail .env` | Para listar keys sin valores: `grep -E '^[A-Z_]+=' .env \| cut -d= -f1` |
| **CMD-C1** *(safety-guard)* | Un comando con un `\r`; en PowerShell, también `\f`, `\v`, el espacio duro, NEL o un espacio de Unicode. La misma regla la aplican el freno de alcance de pruebas y el aviso de memoria, así que con este freno apagado sigue frenado | Escribir el comando sin ese carácter: un salto de línea común o espacios |

> ⚠️ **Colisión de namespace**: `SEC-C1`/`SEC-C2` también existen en `tycon-plugin-security-basics` (advisor sobre código). Las del safety-guard están marcadas `*(safety-guard)*` y aplican al runtime del shell, no al diff. Mismo prefijo, distinto contexto.

### CRITICAL — Escapes de frenos escritos en la línea del comando

| ID | Nombre | Fix típico |
|---|---|---|
| **ESC-C1** *(safety-guard)* | `export TYCON_NEW_NAMES=0; git commit` (apaga el freno de nombres reales; `TYCON_PROD_LINT=0` ya no apaga la revisión del catálogo de producción y no se mira); `TYCON_TEST_GATE=1 marker.js run-check …` o `mark-tests-not-measured` (un verde de pruebas o un «sin medir» que no corrió) y `DOD_BYPASS=1 marker.js complete-step …` (cierra sin la evidencia de la prueba en vivo), con cualquier valor salvo 0 o vacío | Arreglar lo que la revisión marca; correr la suite con `test-gate.sh` (que pone la variable adentro de su proceso) o la prueba en vivo de verdad; si hay que saltearla, la persona lo firma en la ventana de permiso (con el comando en su forma exacta, solo) o con un click en el cuadro |
| **ESC-C5** *(safety-guard)* | `touch`/`cp`/una redirección/un intérprete/`New-Item` que crea `ALLOW_DOD_EVIDENCE_WRITE`; `sed -i`/`perl -i`/`>`/`>>`/`tee` que escribe `dod_runtime_exempt: true` o `advisors_exempt: true` en un `.md` (el permiso de escribir a mano la evidencia de la prueba en vivo, la exención de esa prueba o la de los revisores) | Correr la prueba en vivo con su guion; hacerlo igual lo decide la persona: lo firma con `marker.js sign-file <firma> <archivo>` en la ventana de permiso o con un click en el cuadro, y la escritura va después con Edit o Write. El guardián de la evidencia y el hook del encabezado consumen esa firma |
| **ESC-C6** *(safety-guard)* | `marker.js complete-step approve-plan --approved "<cita>"` (o `--mockup-approved`, `approve-mockup --approved`) con una cita que no está en un mensaje de la persona, ni es la opción que eligió en una pregunta, ni la reenvió la sesión designada (con `--delegated-by`, sólo ésta) | Mostrarle el plan a la persona y citar textual lo que aprobó. No tiene frase para saltearlo. Sin conversación legible (Codex) no mira y queda la constancia `sin-conversacion` |
| **ESC-C2** *(safety-guard)* | `echo … >> ~/.claude/projects/…`, `tee`/`sed -i`/`cp`/`mv` con destino en las conversaciones guardadas (en PowerShell `Add-Content`, `Set-Content`, `Out-File`) | Las conversaciones se leen, no se escriben: la autorización de un escape se lee de ahí. Para trabajar, copiala afuera |

| **ESC-C3** *(safety-guard)* | `marker.js set-autonomous false` con el modo autónomo prendido; `marker.js clear`, `clear-session` de la propia sesión o `update-story-status <h> review\|done` con un control en rojo, pasos sin correr o la revisión a fondo sin cerrar (apaga el lazo de las pruebas o archiva como terminada una ejecución que no terminó) | Terminar lo pendiente; una historia que no se pudo va como deuda (`marker.js close-as-debt --reason … --debt <DEF-id>`). Apagarlo o cerrar igual lo decide la persona: lo firma en la ventana de permiso (con el comando en su forma exacta, solo) o con un click en el cuadro; la ejecución queda con `cierre: abortada`. También `marker.js set-check … --force-manual` (un control declarado en verde a mano) y `pipeline.js check-count --trust-ran` (revisores que el arnés no vio correr), con la ejecución en verde o en rojo: los firma la persona igual |
| **ESC-C4** *(safety-guard)* | `marker.js close-as-debt` o `marker.js expect-red`, siempre que haya una ejecución (cierran la historia por su salida prevista, o registran un control en rojo como esperado) | Si se puede terminar, terminar. Si no, explicarle a la persona qué quedó pendiente; la deuda la firma ella, en la ventana de permiso (con el comando en su forma exacta, solo) o con un click en el cuadro. La ejecución queda con `cierre: deuda` y sigue hasta el commit |

### Limitations v1

- Cubre los matchers `Bash` y `PowerShell` (los comandos de shell). Una llamada `Read` a `~/.ssh/id_rsa` desde Claude Code **no se bloquea** en v1 (requiere matcher `Read|Edit|Write` — roadmap v2).
- Cubre solo macOS/Linux (bash script). Windows queda fuera en v1.
- No tiene Freeze/Guard modes — solo Careful (denylist).

---

## Banco de pruebas — `build/check-bank-coverage.js`

**No es un advisor**: es la etiqueta (`rule_id: BANCO`) que el orquestador del pipeline le pone a
un hallazgo cuando el defecto **está en la prueba, no en el código que la prueba juzga**. Nació el
2026-09-10.

🔴 **Qué enforcea de verdad `check-bank-coverage.js`, y qué NO.** Ese guion corre en el pre-commit
y sólo garantiza **BANCO-W3**: una pieza nueva entra con sus casos o no entra. Las otras siete
reglas de esta sección **ningún script las detecta**: a seis las encuentra el **rojo previo** —correr
el caso contra el código sin arreglar y exigir que se ponga rojo— y a la séptima (W4), un rojo **sin
regresión**; las dos cosas son disciplina del pipeline y de quien revisa, no un control automático. Se catalogan igual porque son la etiqueta que llevan
esos hallazgos cuando aparecen; decir que hay un control donde sólo hay disciplina sería
exactamente el `verde-que-significa-no-mire-nada` que esta familia persigue.

<!-- sin-verificacion: BANCO-C1 BANCO-C2 BANCO-C3 BANCO-C4 BANCO-C5 BANCO-W1 BANCO-W2 BANCO-W4 -->
<!-- ↑ La lee scripts/lib/rules-catalog.js: es el párrafo de arriba en una forma que
     una máquina puede leer. Si una de estas reglas pasa a tener un guion que la verifique, se saca de
     acá en el mismo commit. -->

🔴 **La familia entera es una sola idea: un control que NO PUEDE PONERSE ROJO.** Un caso que pasa
en verde midiendo otra cosa es peor que no tener caso — el caso ausente se nota, el caso mentiroso
tranquiliza. Por eso todo caso nuevo del arnés se verifica **por rojo previo**: si no se pone rojo
contra el código sin arreglar, no prueba nada, y eso es un hallazgo `BANCO`.

| ID | Nombre | Fix típico |
|---|---|---|
| **BANCO-C1** | El doble de un servicio externo **ignora un filtro** que el código real sí usa, así que el caso no puede reproducir el defecto | Honrar en el doble los parámetros de los que depende la decisión (ejemplo: el filtro de estado de la lista de pedidos de cambio) |
| **BANCO-C2** | El banco **fija una variable** que el caso debería ejercitar, y borrar la guarda deja la suite verde | Dejar la variable sobreescribible por caso y agregar el que la ejercita (ejemplo: la guarda del literal `$(…)` de revisores) |
| **BANCO-C3** | El entorno del banco **tapa el mecanismo** que el caso quiere probar | Declarar en el sandbox lo que el entorno global eclipsa (ejemplo: `core.hooksPath` global ignora el `hooks/` de un repo bare) |
| **BANCO-C4** | Un chequeo cubre **la misma regla en varios lugares** y se verificó rompiendo UNO solo, así que los otros pueden romperse en verde | Un mutante por lugar, y adentro de la suite: el chequeo como función y un caso que la corre contra cada copia rota. Un «lo verifiqué quitándolo» a mano no alcanza (ejemplo: un chequeo se da por arreglado probando un solo paso; su caso hermano rompe el argumento en cada paso) |
| **BANCO-C5** | El caso **se derrama sobre el entorno real**: corre la pieza de verdad sin fabricarle su casa, y escribe en el registro, la config o el repo de la máquina. Peor que ensuciar: si ese registro alimenta una métrica publicada, la suite **fabrica el numerador** de un número que el equipo lee como medido | Casa falsa (`HOME=`), raíz de sistema falsa y dobles para todo lo que escriba; y un caso hermano que mire el archivo REAL antes y después y falle si creció (medido: un caso dejaba 10 bloqueos inventados por corrida en el registro del freno de producción, que el reductor cuenta para el tablero) |
| **BANCO-W1** | El **mensaje de fallo** del caso se rompe a sí mismo, y sólo explota cuando el caso falla | Probar el camino del fallo, no sólo el del éxito (ejemplo: `«$VAR»` bajo `set -u` — bash se come el `»` como parte del nombre) |
| **BANCO-W2** | El caso arma un **fixture a mano** habiendo un constructor real importable | Usar el constructor real: si el formato cambia, el caso se entera |
| **BANCO-W3** | Hay un **modo de prueba declarado en el doble que ningún caso activa** | Agregar el caso, o sacar el modo: un escenario que nadie ejercita es un escenario que no existe |
| **BANCO-W4** | El chequeo exige un **número fijo** de apariciones de un patrón en un archivo que tocan varias stories: la próxima que agregue una aparición legítima lo pone en **rojo sin regresión**, y un control que da falsas alarmas termina ajustado a ciegas o apagado | Contar contra lo que el archivo tiene en el momento —el original, y original − 1 por cada mutante—, nunca contra una constante (ejemplo: un caso esperaba `112` —1 y 1 en los mutantes, 2 en el original— y un paso nuevo agregó una tercera aparición legítima) |

**Cómo se detecta**: por el **rojo previo**. Un caso que no se pone rojo contra el código sin
arreglar es candidato a `BANCO`, salvo que sea explícitamente de no-regresión (y entonces se
escribe que lo es, con el motivo). **BANCO-C5** se delata distinto: no por el rojo del caso sino midiendo el entorno real antes y después de correr la suite (el registro que creció, el archivo que cambió). La excepción es **BANCO-W4**, que se delata al revés: un caso
que se pone rojo **sin que nada se haya roto**, porque otra story agregó algo legítimo al archivo
que vigila. Ahí no se sube el número: se cambia el caso para que cuente contra lo que hay.

---

## Agregar una regla nueva

Para agregar una regla al sistema:

1. **Elegir advisor** donde vive la regla (SEC/DOTNET/TEST).
2. **Elegir ID**: siguiente número disponible en ese área+severity. Los IDs son secuenciales y estables — no reusar IDs retirados.
3. **Actualizar el `.md` del advisor** con:
   - Fila en la tabla "Catálogo de reglas"
   - Si aplica, ejemplo en la sección "Falsos positivos esperables"
4. **Actualizar este catálogo** (el archivo actual) con la fila nueva.
5. **Si la regla depende de una guía** (típico de DOTNET — reglas en `bizuit/bizuit-plugin-dotnet.md`), agregar el contenido a la guía primero.
6. **Commit** a ambos repos (`AgentSkills` para el advisor, el arnés para el catálogo).

**Regla**: no hay regla sin ID. Si necesitás checkear algo nuevo, primero lo documentás acá.

---

## Retirar una regla

Si una regla genera ruido sistemático (falsos positivos, ya no aplica al stack):

1. Marcarla en este catálogo con status "RETIRED" + fecha + razón.
2. Remover del advisor correspondiente (el detector ya no corre).
3. El ID **no se reutiliza** — queda como placeholder para historial.

Ejemplo:
```
| ~~SEC-W4~~ | ~~CORS pre-flight caching~~ | **RETIRED 2026-05-01 — falso positivo en 80% de casos. Replaced by SEC-W1 ampliado.** |
```

---

## Versionado

Este catálogo es **append-only por semántica**: los IDs nunca cambian de significado. Si una regla evoluciona significativamente, se crea un ID nuevo y el viejo se retira.

No hay versionado formal (no hay `v1.0`, `v2.0`). Si necesitás saber qué reglas existían en una fecha dada, mirar `git log` de este archivo.
