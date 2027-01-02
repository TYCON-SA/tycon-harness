# Índice de guías del arnés

> Esto es el índice de guías que Claude carga en cada sesión. La portada para personas es [README.es.md](README.es.md)
> (castellano) y [README.md](README.md) (English).

Este archivo se carga en cada sesión. Dice qué guía leer según la tarea: las guías no se cargan solas, se leen
cuando la tarea lo pide. Vale igual con Claude Code y con Codex. Si algo del arnés no anda, el comando
`/tycon-harness` dice la versión, si está bien instalado y si hay una nueva.

Las rutas de este índice son desde la raíz del arnés, la carpeta de este archivo, no desde la carpeta de una skill. Su
nombre estable es el enlace `~/.claude/tycon-harness`: `scripts/lib/repos-root.js` es
`~/.claude/tycon-harness/scripts/lib/repos-root.js`.


---

## Qué contiene

Cada pieza (guía, script, hook, control) con su caso y su medición: **[guides/harness-pieces.md](guides/harness-pieces.md)**,
a demanda; el árbol y sus reglas: [Dónde vive cada cosa](guides/harness-pieces.md#dónde-vive-cada-cosa).
Recorrido completo: **[guides/what-the-harness-does.md](guides/what-the-harness-does.md)**.
Las guías: `guides/` para usar el arnés, `guides/integrations/` para las integraciones opcionales y
`guides/maintaining/` para quien lo mantiene.

## Cuándo leer cada guía

El agente lee estas guías **según la tarea**, no todas siempre. Una ruta escrita acá no se carga sola: se lee cuando
la fila aplica.

| Trabajando en... | Leer (on-demand) |
|---|---|
| Entender el arnés entero, explicárselo a alguien, o dar la charla | `guides/what-the-harness-does.md` |
| Entender en detalle UNA pieza — su porqué, su medición, su red de pruebas | `guides/harness-pieces.md` (este archivo es el índice; el detalle está ahí) |
| Ver qué versión del arnés tenés, si está bien instalado y si hay una nueva | el comando `/tycon-harness` (sólo mira, no cambia nada) |
| Armar el borrador del parte del producto de la semana (qué entró a main: lo nuevo, los arreglos, la documentación, con su historia) para que el dueño lo edite y lo mande | `node scripts/tools/product-report.js --repo <repo>... [--since AAAA-MM-DD] [--until AAAA-MM-DD] [--out <archivo>]` (sólo lee) |
| Ver qué está en curso en esta máquina: qué hace cada sesión, en qué paso va, a qué hora termina y qué sesiones están libres | el comando `/wip` (sólo mira, no cambia nada) |
| Ver los frenos de la semana de todas las máquinas | `node scripts/tools/brakes-week.js` (sólo lee) |
| Ver la historia de la semana en esta máquina: qué sesión abrió cada trabajo, quién lo retomó, qué siguió a qué, qué sesiones abrió la coordinadora y sus mensajes por día | `node scripts/tools/week-map.js [--messages] [--days N] [--json]` (sólo lee; no cambia nada) |
| Ver lo mismo dibujado como una oficina en 3D: una persona por sesión, con su estado, su hora de fin y los pasos de su corrida · escribirle a una sesión desde su ventana · recibir un aviso de gancho que empieza con `[oficina <id>]` | el comando `/office` (no cambia nada; lo que le escribís a una sesión nunca firma) · `commands/office.md` §«Escribirle a una sesión»; `/office-local` abre la página local aunque la máquina esté aprobada en el sitio |
| Abrir el sitio de la organización en el navegador · el comando dice que la organización no cargó la dirección | el comando `/org-site` (sólo abre, no cambia nada; la dirección es `site.url` del perfil del equipo) |
| Coordinar varias sesiones en una máquina: qué va al dueño, abrir y nombrar sesiones, el tope, los turnos de la revisión a fondo, las firmas, el permiso de una sesión de fondo que llega como cuadro · el comando `/coordinate` | `guides/coordination.md` (en inglés, `guides/coordination.en.md`) + `scripts/tools/coordination.js` |
| La coordinadora sola con el dueño ausente (modo autónomo): la marca, qué espera la vuelta, los avisos (`coordination.away_notify`) | `guides/autonomous-mode.md` (en inglés, `autonomous-mode.en.md`) |
| Dejar lista una máquina para trabajar con una coordinadora: qué carpetas aprobar, el freno, la confirmación · una sesión que abrió la coordinadora pidió aprobar la carpeta | `node scripts/tools/prepare-machine.js --repo <repo>` (sólo lee) + `guides/working-with-a-coordinator.md` §«Cómo se arranca» |
| Dar de alta una organización nueva: el repo del perfil del equipo con sus tres archivos | `harness.js team-init` (`getting-started/reference.es.md` §Dar de alta tu organización) |
| Configurar el arnés para una organización: dónde vive cada repo, a quién se asignan los avisos de la noche, los despliegues, las personas, los umbrales | con el sitio de la organización desplegado, su pestaña **Configuración** (sólo para los que mantienen: valida con los lectores del arnés y propone cada cambio con un pedido; `guides/organization-site.md`); sin sitio, con un pedido al repo de operaciones (`harness.js team-config` muestra de sólo lectura lo que hay en los clones; la portada, §Para equipos) |
| «Configurá las pruebas de mi proyecto en la configuración del arnés» (la frase del sitio): declarar la herramienta de prueba de un proyecto que la puerta no conoce, con su detalle por repo, como pedido al perfil del equipo | `guides/organization-site.md` §«Tu tecnología» (en inglés, `guides/organization-site.en.md`): lo que la receta permite, dónde está el clon del perfil y cómo va el pedido |
| Usar el sitio de la organización (qué es, cada pestaña, la configuración sección por sección, qué ve cada rol, los problemas comunes) · instalarlo (probarlo con Docker, Azure Container Apps, Render o una máquina propia) · qué secretos lleva y con qué permiso · la prueba sin sesión de un sitio instalado | `guides/organization-site.md` (en inglés, `guides/organization-site.en.md`) |
| Crear, validar o implementar stories | `story-format.md` |
| Linkear una story nueva a la que viene a fixear/recalibrar (back-links `followup_of:` / `followed_up_by:`) | `story-format.md` §1.2 |
| Back-fillear back-links de follow-ups en stories existentes (audit periódico de un repo) | `scripts/tools/tycon-backfill-followups.js` (dry-run / `--apply` / `--render-table`) |
| Una story "no aparece" para el validator / el backfill / los scripts de status, o adoptar el lint de frontmatter en un repo | `story-format.md` §1.0 + `scripts/lib/lint-story-frontmatter.js` |
| **Agregar o tocar una integración** (avisos, registro de horas, índice de código, revisores propios, cualquier herramienta de afuera) — la regla innegociable: el núcleo no nombra herramientas | `guides/constitution.md` |
| Memoria persistente con engram (si la integración está prendida) | `guides/integrations/engram-workflow.md` |
| Commit, push, merge, cualquier cosa de git | `guides/git-commit-conventions.md` |
| Nombrar algo que ejecuta la máquina · frenó el freno de castellano · renombrar sin romper a nadie | `guides/maintaining/english-names.md` |
| Qué palabra va en una guía en castellano (historia, revisor, ejecución, arnés, portón, historial) · avisó el control de las palabras de las guías | `guides/maintaining/vocabulary.md` |
| Escribir o revisar los comentarios del código (qué hace y por qué, en presente; sin historia ni referencias internas) | `guides/maintaining/code-style.md` |
| Sumar o actualizar una skill de terceros · de quién es cada cosa y con qué licencia | el manifiesto `scripts/publishing/third-party-skills.json` + `guides/maintaining/mirror-publishing.md` §«Las skills de terceros» |
| Correr 2 pipelines/stories en paralelo en el mismo repo · mergear sin congelar el working tree del dev · aislar escrituras de agentes paralelos | `guides/git-worktrees.md` (helper: `scripts/tools/tycon-worktree.sh`) |
| Planificación de cambios no triviales | `guides/workflow-orchestration.md` |
| Crear/reescribir un artefacto de planning (UX spec, navigation map, architecture, PRD) sobre dominio ya cubierto por un artefacto aprobado | `guides/workflow-orchestration.md` §12 — frontmatter `reconciles:`/`supersedes_in:` OBLIGATORIO; sin eso no pasa de `draft` (caso UX spec V7 que ignoró el catálogo firmado) |
| Story que crea/modifica layout o navegación de pantalla | `guides/workflow-orchestration.md` §11 — validar contra el artefacto de IA antes de `done` (enforced por `WIRING-C5` desde 2026-06-10) |
| Pipeline de agentes, invocar advisors, integración BMAD | `guides/agent-architecture.md` |
| El arnés te preguntó el modo de trabajo, querés saber qué hace cada modo, o sos la coordinadora con los modos prendidos y vas a encargar una tarea | `guides/work-modes.md` (en inglés, `guides/work-modes.en.md`) |
| Cuándo corren la revisión del plan y la del código, quién la lanza, con qué revisor, quién aprueba, cuándo el dueño cuenta como ausente (`skills/tycon-pipeline/scripts/marker.js owner-away`), o configurarlas | `guides/automatic-reviews.md` (en inglés, `guides/automatic-reviews.en.md`) |
| Entender qué hace la revisión a fondo del pipeline (el paso «Revisión a fondo»), leer las pruebas con las que confirmó un hallazgo, o promoverlas a la suite (`skills/tycon-pipeline/scripts/marker.js promote-probe`) | `skills/tycon-pipeline/steps/step-08-adversarial-pass.md` |
| Entender por qué un advisor reportó X, agregar/retirar reglas | `guides/advisor-rules-catalog.md` |
| Qué reglas escritas («nunca», «siempre») no tienen un freno ni una prueba · antes de sumar una regla en prosa a una guía | `node scripts/tools/unenforced-rules.js` (el censo; sólo informa) + el último informe en `docs/censo-reglas-sin-control.md` |
| Armar un paquete de revisores propio para el stack de tu organización: qué archivos lleva, cuándo corre un revisor, cómo se activa y cómo se examina (con un ejemplo para Svelte y FastAPI) | `guides/reviewer-packs.md` (en inglés, `guides/reviewer-packs.en.md`) + `examples/packs/svelte-fastapi/` |
| Escribir una acción extra que un modo corre antes o después de un paso, prenderla en un modo, o entender por qué una frenó la ejecución (`accion-extra-freno`, `skills/tycon-pipeline/scripts/marker.js extra-actions retry`) | `guides/extra-actions.md` (en inglés, `guides/extra-actions.en.md`) + `examples/packs/extra-action-example/` |
| Las guías de un paquete de tu organización (su stack, sus formularios, sus hooks) · qué guías trae un paquete activo | `packs/<paquete>/guides/` del paquete activo (`harness.js config` dice cuáles están activos); qué guía leer en cada caso lo dice el bloque del paquete (`packs/<paquete>/claude-md-blocks/`), que se escribe en el CLAUDE.md sólo con el paquete activo |
| Cerrar una story (transición a `review`/`done`) — protocolo ACCOV-C7..C10 | `guides/accov-governance-protocol.md` |
| Pasar una story de `review` → `done` (sign-off post-implementación) | `guides/definition-of-done.md` |
| Se versionaron y redesplegaron TODOS los formularios de un repo sin motivo · por qué el detector de cambios no cuenta los merges | cabecera y bucle de `scripts/ci/forms-to-version.sh` |
| Por qué en `main` se construyen y empaquetan TODOS los formularios aunque sólo algunos suban de versión · antes de proponer «construir sólo lo que sube» | `guides/harness-pieces.md` §`affected-forms.js` («construir en `main` también los que NO suben de versión… pone al día producción») |
| Un merge de **sólo documentación** construyó, desplegó a staging, subió la versión y pidió aprobación de PROD · qué rutas pueden ir en el `trigger` de un pipeline y cuáles no (`.tycon/**` no) · un sitio sin filtro de rutas | `scripts/ci/check-trigger-without-docs.js` (cabecera; se corre a mano sin argumentos) |
| Escribí pruebas de navegador y quiero saber si el pipeline las corre · el control dice que un repo tiene pruebas sin correr | `scripts/ci/check-tests-without-ci.js` (cabecera; se corre a mano sin argumentos, avisa y no frena) |
| **Correr CUALQUIER test** (vitest/jest/dotnet) — SIEMPRE antes de `npm test`/`dotnet test` | `guides/test-execution-discipline.md` (sin filtro, lo frena `scripts/hooks/test-scope-guard-pre.sh`) |
| Cambiar la matriz o un control de cierre: probarlos sobre un producto de tres repos, contar cuántas historias cambian entre dos versiones, sumar un caso al laboratorio | `scripts/tests/lib/product-lab.js` y `scripts/tools/compare-matrix.js` (cabeceras) |
| Pasar un freno al lector común de comandos: probar que no decide peor que hoy en los comandos reales de la máquina, sin ejecutarlos | `node scripts/tools/command-corpus.js` (el corpus, local: nunca a un repo ni a la nube) y `node scripts/tools/command-replay.js --old … --new …` (cabeceras) |
| Instalar el MCP de la herramienta de horas (opcional) | `guides/integrations/clockify-mcp.md` |
| Registro automático de horas (timer con confirmación + cierre por inactividad) | `guides/integrations/clocki-tracking.md` |
| Registrar horas en otra herramienta (opcional): la URL en el perfil, el token de cada dev, qué hace y qué avisa | `guides/integrations/solidtime.md` |
| Usar el arnés con modelos de Ollama (Claude Code o Codex): variables, perfiles, qué anda y qué no | `guides/integrations/ollama.md` (en inglés, `guides/integrations/ollama.en.md`) |
| Usar el arnés con Cursor: qué anda tal cual, qué falta y las advertencias | `guides/integrations/cursor.md` (en inglés, `guides/integrations/cursor.en.md`) |
| Instalar/configurar CodeGraph (índice de código MCP, opcional) | `guides/integrations/codegraph-mcp.md` |
| Crear stories que generen su pedido de trabajo en la plataforma del equipo; configurar `.tycon/work-items.yaml` · sumar un conector de plataforma | `guides/integrations/ado-projects.md` (Azure DevOps), `guides/integrations/github-platform.md` (GitHub), `guides/integrations/clickup-platform.md` (las tarjetas en ClickUp, el código en otra plataforma), `guides/integrations/platform-connectors.md` (uno nuevo) |
| Consultar una base de PRODUCCIÓN · te frenó el freno de producción y querés saber por qué · declarar un servidor en `.tycon/production.json` · instalar o actualizar el freno (pide `sudo`) | `guides/production-with-permission.md` |
| Activar/desactivar el freno de mano del harness (bloqueo de `rm -rf /`, `--no-verify`, `curl\|bash`, `DROP DATABASE`, etc.) | `guides/safety-guard.md` |
| «¿Por qué me frenó?» (los últimos frenos de la sesión, con la regla y cómo seguir) · «¿me frenaría este comando?» sin correrlo | `node scripts/tools/why-blocked.js recent` · `check -- <comando>` (sólo informa) + `guides/safety-guard.md` §«¿Por qué me frenó? ¿Me frenaría?» |
| Escribir un freno nuevo (arranca en sombra: anota lo que habría frenado, sin frenar) · poner una regla en sombra en el perfil del equipo (`shadow.rules`) · ver qué habría frenado y decidir al vencer | cabecera de `scripts/lib/shadow-mode.js` · `node scripts/lib/shadow-mode.js report` |
| Apareció «regla en sombra … venció» o «… vence en N días» al arrancar · decidir si una regla en sombra pasa a frenar, se retira o se prorroga | `scripts/hooks/shadow-notice.js` (cabecera) · `node scripts/lib/shadow-mode.js report` |
| Anotar, listar, tomar o cerrar una deuda o una propuesta (los pendientes del equipo, el tablero) · ver quién tiene una ficha · soltar o pasar una ficha tomada, o sumarle una nota · por qué `tasks/todo.md` quedó congelado y el commit no deja abrir un pendiente ahí | `node scripts/tools/pending.js list\|create\|take\|close\|release\|note` (cabecera) · `scripts/ci/check-frozen-pending.js` (cabecera) · el diseño en `docs/pendientes-la-puerta.md` |
| Qué firmas le pide el arnés al dueño, cuáles se pueden delegar a la coordinadora y cuáles son sólo del dueño (`approvals.delegated_signing`, `approvals.owner_only`) | `guides/owner-signatures.md` |
| Setup del grabador silencioso (instinct mining) + comando `/tycon-instincts` | `guides/integrations/instinct-mining.md` |
| Bajar costo del pipeline TYCON (Haiku como executor, Opus como advisor on-demand) + flag `--cost-tier lean` + qué effort/modelo de sesión usar para una story (effort hint PIPE-C8) | `guides/harness-cost-tiering.md` |
| Un commit llegó a `main` sin pasar por los controles (otra máquina, la web de ADO, hooks salteados) · adoptar el portón de CI en un repo · entender por qué el portón pide el **registro de autoría** (quién implementó, quiénes revisaron) | `guides/ci-gate.md` |
| Mudar historias ya cerradas de un repo a otro sin que el portón pida otra vez sus firmas (el manifiesto de la mudanza) | `guides/ci-gate.md` §«La mudanza de historias de otro repo» + `node scripts/tools/story-move-manifest.js` (cabecera) |
| Apareció «dev atrasada en …» o «dev con trabajo trabado en …» al arrancar · la persona dijo que sí a poner `dev` al día · «dev: no sé si está al día» | `guides/git-commit-conventions.md` §«Poner `dev` al día» + `scripts/hooks/dev-behind-main-notice.js` (cabecera) |
| Apareció «pedido N (repo) en choque hace H h» o «con auto-completar no entró» al arrancar · «pedidos trabados: no medido» | `scripts/hooks/stuck-pr-notice.js` (cabecera) |
| Apareció «EMPUJE EN ESPERA», «no pude contar los pedidos con la CI en marcha», «el freno de empujes no contó» o «no pudo correr» al empujar una rama del arnés · qué cuenta para el tope de 3 y qué no (las colgadas) | `scripts/hooks/pre-push-ci-queue.js` (cabecera; lo que no pudo contar queda en `ci-queue.log` de la carpeta del estado) |
| Apareció el aviso "el desempate por modelo abrió N permisos" · decidir si el modelo del portón se queda o se saca (`--report`) | `scripts/hooks/lane-llm-notice.js` |
| Apareció «sql: … SIN COMPILAR» o «NO compila» al commitear · configurar la base contra la que se compilan las migraciones · una migración que borra datos y hay que validarla | `scripts/ci/sql-compile.js` (cabecera) + `guides/definition-of-done.md` §1.quater |
| Apareció «retro-pending: merge(s) a main sin su archivo de retrospectiva» al cerrar el turno o al arrancar · un merge necesita su retro · se quiere la retro con modelo | `scripts/metrics/retro-heartbeat.js` (cabecera; a mano: `--repo <repo> --merge <sha> [--story <id>]`) · antes: `node scripts/hooks/retro-pending.js --judge <repo>` · con modelo: pedir «retro con modelo» |
| Escribir una story que **corrige, recalibra o extiende** otra (`followup_of:`) — qué causa declarar en `followup_reason:` · por qué el lint frena a una story nueva y a una vieja no · agregar una causa al vocabulario | `scripts/metrics/rework-causes.json` (las cuatro causas, con el motivo de cada una) + `story-format.md` §1.2 |
| Apareció "ya hay otra(s) sesión(es) viva(s) sobre este mismo checkout" al arrancar · dos chats sobre el mismo repo | `scripts/hooks/session-collision-guard.js` + `guides/git-worktrees.md` |
| Apareció «el arnés corre desde X, no desde la ruta canónica» al arrancar · un dev tiene el arnés o los proyectos en otra carpeta y pregunta si eso rompe algo | `node ~/.claude/tycon-harness/scripts/lib/canonical-path.js` (callado si el arnés está donde debe; si no, dice dónde corre) + `INSTALL.md` (el arnés y los proyectos pueden vivir en cualquier carpeta) |
| La matriz da un criterio por corrido con evidencia de otra story · evidencia huérfana | `skills/tycon-pipeline/scripts/pipeline.js evidence-key --story <ruta>` |
| Una auditoría del arnés dice «0 repos» · un revisor dice «no encontré hermanos» · querés saber dónde cree el arnés que están tus repos, o decírselo | `node ~/.claude/tycon-harness/scripts/lib/repos-root.js` (imprime la raíz y de dónde salió) · `TYCON_REPOS_ROOT` es la única variable, para auditorías y revisores |
| Un aviso de arranque no salió o salió en una línea: lo verde no se dice, lo de la máquina va a la coordinadora una vez por día, lo de los productos a sus repos · ver el aviso entero | `scripts/lib/startup-audience.js` (cabecera) · el aviso entero: `node <gancho> < /dev/null` |
| Apareció "ARNÉS ATRASADO" al arrancar · un dev choca contra un freno cuyo habilitador "no está registrado" · un control nuevo no llega a una máquina aunque el clon "se actualiza solo" | `scripts/hooks/branch-guard-notice.js` (cabecera) · el comando `/tycon-harness` dice la versión y si hay una nueva |
| Mantener el arnés: publicar, el banco de controles, el catálogo de reglas, la auditoría, el costo del pipeline, el lado Codex, los procesos de la noche | `guides/maintaining/maintaining-the-harness.md` |


---

## Regla siempre activa — CodeGraph

En un repo con carpeta `.codegraph/` en su raíz, o cuando la sesión tiene tools de CodeGraph
(`mcp__codegraph*`, incluidas las `codegraph-<subcarpeta>` del modo contenedor del instalador),
las preguntas sobre la estructura del código que ese índice cubre —dónde se define algo, quién lo
llama, qué rompe un cambio— se contestan primero con CodeGraph: devuelve el grafo completo, que una
búsqueda de texto no ve. La búsqueda de texto queda para lo que no es código (markdown, specs,
logs, `.json`/`.yaml`/`.sql`), strings literales, nombres de archivo, lo que el índice no cubre, y
como respaldo si CodeGraph falla. Sin índice ni tools de CodeGraph en la sesión, la regla no
aplica. En una copia de trabajo (`git worktree`) sin `.codegraph/` propia no se usa CodeGraph, aunque
la sesión tenga sus tools: contestaría con el código de otra rama. Ahí va la búsqueda de texto, y no
se arma un índice sin que la persona lo pida. Setup (opcional, por dev): `guides/integrations/codegraph-mcp.md`.

---

## Cheat sheet — comandos del día a día

- Implementar una story: `"implementemos la story specs/story-2-3.md"` → skill `tycon-pipeline`.
- Agentes BMAD por nombre: Amelia (dev), Winston (arquitectura), Mary (análisis), Barry (quick-flow), party mode.
- Stories: `tycon-create-story` (Mary+GOLD; crea el WI de ADO vía `tycon-story-work-item`), `tycon-story-validator`.
- Épicas desde un PRD: `tycon-create-epics` (el mapa de épicas y cada historia como backlog; su archivo lo escribe después `tycon-create-story`), no la de épicas de BMAD ni el menú CE de John.
- Review: `bmad-code-review`, `security-review`, advisors `tycon-plugin-*`.
- Merge a main: `/tycon-merge-to-main`. Drift de stories: `/check-story-drift`.
- Engram (si la integración está prendida): siempre con `project:` (nombres canónicos en `guides/integrations/engram-workflow.md`).
- **Commits: en una ejecución, el agente commitea y empuja su rama de trabajo solo; la persona aprueba el pull request y cada
  empuje a una rama compartida, en la ventana de permiso. Fuera de una ejecución, cada `git push` pregunta en la ventana
  de permiso (el freno de guardar), y el commit se hace cuando la persona lo pide.**

---

## Instalación y mantenimiento

El setup por máquina y el opcional (la herramienta de horas, CodeGraph), el mantenimiento y el troubleshooting
viven en **[INSTALL.md](INSTALL.md)**: onboarding humano de una sola vez, no contexto de cada sesión. Cómo instala,
actualiza, vuelve atrás y desinstala el arnés, en una sola guía: `guides/maintaining/installation-mechanism.md`.
