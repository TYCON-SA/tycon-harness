# Contrato entre Advisors TYCON y skills BMAD

En inglés: [bmad-contract.en.md](bmad-contract.en.md).

Esta guía documenta **qué inputs/outputs asumen los advisors TYCON** de cada skill BMAD que invocan. Sirve para detectar **breaking changes** cuando BMAD sube de versión.

**Versión BMAD actual piñada**: `6.3.0` — es la del **fork del equipo** (`~/SourceCode/BMAD`, su `package.json`).

**El pipeline ya no planifica ni implementa con BMAD**: esos dos pasos los hace el orquestador. De BMAD le quedan
`bmad-code-review`, a pedido, y `bmad-agent-analyst`, que sugiere un aviso. Las demás skills siguen instaladas para quien
las use a mano.

**Lo que distribuye agent-skills es otra cosa**: cada carpeta `bmad-*` está fijada,
una por una, por commit del repo de BMAD y por hash de árbol de git en el manifiesto de terceros del arnés,
`scripts/publishing/third-party-skills.json` (entradas `third_party` con `from: bmad-code-org-bmad-method@…`), y
`tycon-create-story` y `tycon-create-epics` figuran como derivadas (tienen cambios del equipo). El manifiesto es la única fuente: esta guía no
repite qué foto de BMAD es; se lee ahí, y `node scripts/publishing/third-party-coverage.js` verifica que el árbol de
cada carpeta sea el declarado.

---

## Por qué existe este documento

Los advisors TYCON son wrappers que corren **antes/después** de skills BMAD. No modifican BMAD, pero **dependen de su output**. Si BMAD v6.4 cambia:

- El formato del Dev Agent Record
- La estructura de archivos que genera
- Los nombres/signatures de skills
- El comportamiento de `approach: [EXTRACT]` vs `[ADAPT]` vs `[CREATE]`

Los advisors se rompen silencioso. Este documento es el mapa de **qué estamos asumiendo** para poder chequearlo rápido ante un upgrade.

---

## Workflow de upgrade de BMAD

Cuando salga BMAD v6.4 (o cualquier nueva versión):

1. **NO hacer `npm install` directo** en `~/SourceCode/BMAD`. Crear branch de upgrade.
2. Leer changelog de upstream (`bmad-code-org/BMAD-METHOD`).
3. Revisar este documento sección por sección. Por cada item: ¿el cambio de BMAD rompe esta asunción?
4. Si hay breaking changes → arreglar los advisors afectados ANTES de pushear el upgrade al repo BMAD fork.
5. Correr una story de prueba end-to-end con el pipeline para detectar problemas no documentados acá.
6. Si todo OK → mergear upgrade + actualizar este documento con la nueva versión piñada + notas de cambios.
7. Mover lo que distribuye agent-skills es un cambio aparte y revisado: por cada carpeta, el `commit`, el `path` y el
   `tree` nuevos de su entrada en `scripts/publishing/third-party-skills.json` (el árbol se mide con
   `git rev-parse <commit>:<path>` en un clon del origen). El paso del instalador reemplaza sólo lo que escribió él y
   nadie tocó; nada se actualiza solo.

---

## Contratos por skill BMAD

### `tycon-create-story`

**Usado por**: no directamente por el pipeline (el pipeline asume que la story ya existe).

**Output que asume `tycon-story-validator`**:
- Archivo `.md` con frontmatter YAML que incluye:
  - `epic`, `story`, `title`, `status`, `sprint`, `priority`, `approach`, `depends_on`
- Body con secciones: `## Story`, `## Acceptance Criteria` (con H3 para subgrupos), `### Tests` (tabla), `## Tasks / Subtasks`, `## Dev Notes`, `## Dev Agent Record`.
- Formato **Mary+GOLD** según `story-format.md`.

**Fragilidad**: si `tycon-create-story` cambia el formato (ej: renombra `approach` a `mode`), el validator queda desalineado.

---

### `bmad-dev-story`, `bmad-agent-dev` y `bmad-agent-quick-flow-solo-dev`

**Usadas por**: nadie en el pipeline. «Armar el plan» e «Implementar» traen sus reglas en `step-03-plan.md` y
`step-05-implement.md`, y un cambio de estas skills no los afecta. Siguen instaladas para usarlas a mano.

---

### `bmad-code-review`

**Usado por**: opcional, puede correrse en Step 5 en paralelo con los advisors TYCON.

**Inputs esperados**: diff del repo (detectado automáticamente).

**Outputs**: reporte de review con findings clasificados por severity.

**Fragilidad**: el pipeline consolida outputs en Step 6. Si `bmad-code-review` cambia su formato de output (ej: pasa de markdown a JSON), el consolidator del Step 6 necesita updates.

---

### `bmad-party-mode`

**Usado por**: no en el pipeline principal. Usado para discusiones de diseño arquitectónico.

**Outputs esperados**: transcripts de subagentes multi-persona.

**Fragilidad**: baja — no es dependencia del workflow de implementación.

---

### `bmad-advanced-elicitation`

**Usado por**: no en el pipeline. Usado para refinamiento de specs.

**Outputs esperados**: prompts estructurados con técnicas de elicitación (pre-mortem, red team, etc.).

**Fragilidad**: baja.

---

## Estructura de directorios que asume el pipeline

El pipeline asume que el BMAD installer genera:

```
~/_bmad/
├── core/
│   └── config.yaml          # user_name, communication_language, document_output_language
└── _config/
    ├── manifest.yaml        # version: 6.3.0
    └── skill-manifest.csv   # listado de skills disponibles

~/.claude/agent-skills/
└── skills/
    ├── bmad-*/              # skills BMAD: las que distribuye el equipo las fija el manifiesto de terceros;
    │                        # las que agrega un installer de BMAD más nuevo quedan sin versionar y el paso no las toca
    ├── gds-*/               # skills Game Dev Studio (v6.3.0+)
    ├── wds-*/               # skills Web Dev Studio (v6.3.0+)
    └── tycon-pipeline/      # skill custom del team, no tocado por installer
```

**Fragilidad**: si BMAD v6.4 reorganiza estos paths (ej: mueve skills a otro directorio), el pipeline no encuentra los skills y falla al invocar.

---

## Convenciones de naming que asumimos

### Skills de agente

| Patrón | Ejemplo | Rol |
|---|---|---|
| `bmad-agent-*` | `bmad-agent-dev` (Amelia) | Persona con identidad y communication style |
| `bmad-agent-quick-flow-*` | `bmad-agent-quick-flow-solo-dev` (Barry) | Quick flow |
| `bmad-*` (sin `agent`) | `bmad-dev-story` | Workflow skill |

Si BMAD v6.4 unifica o renombra estas familias, el Step 2 del pipeline (que elige skill según `approach`) necesita actualización.

### Nombres de personas

- **Amelia** → `bmad-agent-dev`
- **Barry** → `bmad-agent-quick-flow-solo-dev`
- **Winston** → `bmad-agent-architect`
- **Mary** → `bmad-agent-analyst`
- **Bob** → `bmad-agent-sm`
- **John** → `bmad-agent-pm`
- **Sally** → `bmad-agent-ux-designer`
- **Paige** → `bmad-agent-tech-writer`
- **Quinn** → `bmad-agent-qa`

El pipeline menciona Amelia y Barry por nombre en los steps. Si BMAD renombra personas, actualizar los steps.

---

## Formato del Dev Agent Record

Lo escribe el orquestador en «Implementar», y varios advisors lo leen para correlacionar warnings con cambios. Formato actual:

```markdown
## Dev Agent Record

### Agent Model Used
Claude Opus 4.7 (1M context)

### Debug Log References
- Build: `dotnet build` — 0 errores
- Tests: `dotnet test --filter "XYZ"` — N/N PASS
- Full suite: `dotnet test` — M/M PASS

### Completion Notes List
- Implementación usó pattern X por razón Y
- Edge case Z manejado con approach W

### File List
- `src/path/file1.cs` (NEW)
- `src/path/file2.cs` (MODIFIED — added method)
- `tests/path/file1Tests.cs` (NEW — 9 tests)

### Change Log
- 2026-04-18: Story implementada. Tests 9/9 PASS.
```

**Los advisors parsean este formato**. Si cambia en v6.4, hay que actualizar los parsers.

---

## Señales tempranas de breaking change

Después de un upgrade de BMAD, si ves algo de esto durante el uso del pipeline, es señal de drift:

- **Advisor reporta "archivo referenciado no existe"** sobre archivos que BMAD dice haber creado → File List inconsistente.
- **Build-gate del Step 4 no encuentra comando de build** → el detector de framework puede haberse desalineado si BMAD cambió cómo inicializa proyectos.
- **El Step 7 no pausa aunque hay warnings visibles** → el parser del consolidated report falla por cambio de formato en advisor.

Cualquiera de estas señales = abrir este documento, revisar el contrato, updatear lo que rompa.

---

## BMAD 7: el piloto

El arnés trae una versión de BMAD 7 sólo para planificar (la que fija el bloque `bmad7`): 13 carpetas, en el bloque de
`scripts/publishing/third-party-skills.json`. Son Mary, John, Winston, Sally, `bmad`, `bmad-facilitate`,
`bmad-party-mode`, `bmad-advanced-elicitation`, `bmad-brainstorming`, `bmad-review`, `bmad-deep-recon` y los dos registros
de módulo. No trae `bmad-build`, Sofia ni el `bmad-agent-dev` de la 7. Mientras dura el piloto, las demás máquinas siguen
con la 6.

**Quién la usa.** Las máquinas que nombra `bmad-pilot.json`, en el repo del perfil del equipo, al lado de
`team-profile.json`:

```json
{ "version": "7.1.0", "machines": [{ "id": "<huella de 16 hex>", "label": "Mac de ejemplo" }] }
```

La huella de una máquina la da `node scripts/lib/machine-id.js`. El archivo llega a cada máquina con la capa del equipo.
El repo que lo suma sube en el mismo commit `requires.harness` de `team-layer.json` a esta versión del arnés; si no, una
máquina con una versión anterior rechaza la capa entera.

**Para liberarla a todo el equipo**, la lista de máquinas pasa a ser `"all"`: `{ "version": "7.1.0", "machines": "all" }`.
Cada máquina activa la 7 en su próxima actualización, sin anotar su huella. Un arnés anterior no conoce `"all"`: el
mismo commit sube `requires.harness` a la primera versión que lo entiende. Volver atrás es volver a la lista.

**La máquina no lo pisa.** Sólo cuenta el archivo de la capa del equipo: ni la configuración de la máquina, ni una
variable, ni un archivo en la casa de la persona meten una máquina en el piloto. Si la máquina pudiera decirlo, el agente
se metería solo. **Sin el archivo, el interruptor está apagado** y todas las máquinas quedan con la 6. Un archivo roto
también deja la 6: la capa no se apila y el instalador lo dice.

**Qué pide la máquina.** `uv` y un Python 3.11 o más que `uv` encuentre. El instalador los instala si faltan, sin pedir
administrador (`scripts/setup/ensure-uv-python.js`). Si igual falta algo, la máquina sigue con la 6 y lo
avisa una vez por día, con el comando de su gestor (Homebrew, winget, dnf, pacman o pipx). **Antes de poner la 7**, el
arnés la baja a su caché y corre una vez cada guion con `--help` para llenar la caché de `uv`, con un tope de tiempo. Si
no puede (sin red, o un guion que no arranca), la máquina sigue con la 6, lo dice y lo reintenta al día siguiente: nunca
queda una 7 sin sus dependencias.

**Cuándo cambia.** Al instalar, al actualizar y en cada actualización «al día»: entrar o salir de la lista vale sin
esperar una versión nueva. En un clon (no una instalación bajada) queda la 6, y si la lista nombra la máquina, lo dice.

**Vuelta atrás.** Para una máquina, sacarla de la lista; para todas, borrar el archivo. El arnés repone la 6 desde la
caché, sin red, y saca las carpetas que sólo tiene la 7. **Lo que una persona cambió a mano no se pisa ni se borra**: una
carpeta se reemplaza o se saca sólo si trae archivos de la 6 o de la 7 que puso el arnés, sin otros ni cambiados (le
pueden faltar: así se repara una copia que se cortó a mitad). Si no, queda como está y el instalador lo dice. Sin el
piloto, las carpetas que la 6 y la 7 comparten se reparan como siempre.

**Lo del instalador viejo de la 6.** Antes de que el arnés repartiera BMAD, el instalador de la 6 corrido en la casa
dejaba `~/_bmad` y carpetas `bmad-*` reales en `~/.claude/skills`, donde el arnés pone enlaces. Con la 7 puesta en el
árbol en uso, la actualización al día las aparta sola (`scripts/setup/harness/bmad6-set-aside.js`), en Mac, Linux y
Windows, y el arranque lo dice. Aparta sólo lo que puede comprobar que es de la 6 sin cambios: cada carpeta real cuyos
archivos son, uno por uno, los de una carpeta del manifiesto de hashes del instalador (`~/_bmad/_config/files-manifest.csv`)
con ese nombre, y al final `~/_bmad`, si su `_config/manifest.yaml` dice una 6, cada archivo coincide y ya no queda
ninguna carpeta de la 6: es lo único que prueba que una carpeta es de la 6. Primero hace una copia completa en
`~/.tycon/backups/bmad6-<fecha-hora>/respaldo/` y la compara con el original; después escribe ahí `VOLVER.md`, con la
lista y los comandos para volver a ponerlo (bash y PowerShell, relativos a esa carpeta); recién entonces mueve el
original a `apartado/`, al lado. Nunca borra. Lo reconocido con un archivo cambiado o de más no se aparta y se dice cuál,
una vez, hasta que cambie. Lo que no reconoce (sin `~/_bmad`, otra versión, una carpeta que el manifiesto no conoce) no
lo toca ni lo nombra. Si el movimiento falla (en Windows, un archivo tomado), se reintenta en la próxima actualización
con el mismo respaldo. Con la carpeta de copias en otro disco no copia nada y lo dice. Si `~/.claude/skills` es un
enlace, no toca nada. Para volver: sacar la máquina del piloto y después los comandos de `VOLVER.md`, que sacan el
enlace del arnés con ese nombre y no pisan nada (si la máquina sigue en la 7, lo vuelve a apartar). No mira
`~/.codex/skills`.

**A mano, sólo mirando:** `node scripts/lib/bmad-switch.js` (qué versión le toca a esta máquina y por qué) y
`node scripts/lib/uv-check.js` (si puede correr la 7).


### Un repo con la 7: la puesta a punto

La 7 guarda su configuración en el repo, en `_bmad/`, y la arma con su propio guion, que pregunta. Si cada persona
contesta distinto, cada copia queda distinta. Por eso la puesta a punto de un repo se hace una vez, con
`node scripts/tools/bmad-repo-setup.js --repo <raíz del repo>`, y lo que deja en `_bmad/` se commitea en un pedido del
repo: así llega igual a todas las copias. No commitea ni empuja.

**Quién la corre.** Una persona del piloto, a mano, una vez por repo. Se corre desde el arnés instalado
(`~/.tycon/harness/scripts/tools/bmad-repo-setup.js`): desde un clon del arnés sale siempre «esta máquina usa la 6»,
porque el piloto se decide con el arnés instalado. Al terminar dice el comando para commitear `_bmad/` sin los
`.user.toml`, que son de cada persona.

**Si alguien del piloto usa la 7 en un repo sin preparar**, la 7 se pone a punto sola, con sus propias preguntas, y
ofrece la limpieza de la 6 y la migración. No se aceptan: se corta y se corre esta puesta a punto.

**Qué contesta.** Sólo las preguntas que conoce: el sistema de diseño, vacío, y la topología del repo. La topología es
«varios repos» si el repo declara hermanos en `repo_group` de `.tycon/advisors.yaml` (lo commiteado), o «un repo» si
no; `--topology monorepo|polyrepo` la dice a mano. Una topología ya guardada en `_bmad/config.toml` manda sobre
`repo_group`, porque la 7 no vuelve a preguntarla, y se dice cuál quedó. Un `--topology` distinto del guardado para y
lo dice: se cambia a mano en `_bmad/config.toml`. Una pregunta que no conoce para todo: se
contesta en un pedido al arnés, nunca se adivina.

**Qué no hace nunca.** La limpieza de la 6 ni la migración que mueve las historias: el flujo de la 7 las ofrece, y el
arnés no las corre.

**Qué deja en `_bmad/custom/`:**

- la carpeta de salida (`core.output_folder` en `config.toml`), que es la de planificación del arnés. Se escribe antes
  de la puesta a punto: la 7 la lee al ponerse a punto, y sin ella crea `_bmad-output/` en el repo. Si el equipo ya
  fijó otra, para y lo dice: no la pisa. Si el repo planifica con la 6 en otra carpeta (`planning_artifacts` de
  `_bmad/bmm/config.yaml`, casi siempre `specs/`), también para sin escribir: con la 7 puesta, `tycon-create-epics` toma
  la carpeta de la 7 y dejaría de encontrar el PRD y el mapa de épicas. El aviso dice las dos salidas: fijar a mano la
  carpeta de la 6 en `_bmad/custom/config.toml`, o mover los documentos a la del arnés. Con la de la 6, el control de
  planificación mira toda esa carpeta (por ejemplo, todo `specs/` menos las historias), no sólo `planning-artifacts/`;
- una regla para los agentes y la facilitación de la 7 (`rules.toml`, entre sus marcas: lo de afuera es del equipo y
  no se toca), y un tema para el orquestador (`knowledge/tycon-next-steps.md`). Los dos dicen que las épicas las corta
  `tycon-create-epics`, las historias las escribe `tycon-create-story` y las implementa `tycon-pipeline`, y que lo que
  falta de BMAD no se instala con `npx`. Un tema cambiado a mano no se pisa.

**Cuándo corre.** Sólo en una máquina del piloto, con `uv` y con la versión de la 7 que fija el arnés. Si no, sale sin
llamar a la 7 ni escribir nada, y dice qué falta. Una segunda corrida no duplica nada: sin preguntas pendientes no
manda respuestas.

**Si la 7 falla a mitad de camino.** La carpeta de salida vuelve a como estaba, pero lo que la 7 ya escribió en
`_bmad/` no se deshace: el aviso dice qué quedó, que no se commitea y que volver a correr la puesta a punto, cuando se
arregle el problema, lo rehace.

---

## Lo medido: los planes sin BMAD

Dejar de pasar los planes por BMAD podía bajar su calidad. Se midió el primer veredicto de la revisión automática del
plan en cada corrida, antes y después del cambio, en el registro de una máquina del equipo (los renglones `plan-review`
de `gates.log`, agrupados por corrida):

| | Antes del cambio | Después (hasta el 4/12) |
|---|---|---|
| Corridas medidas | 143 corridas | 22 corridas |
| Primer veredicto «rechazado» | 52 % | 45 % |

No hay empeoramiento, y la medición se cerró el 4/12. La primera regla comparaba el primer veredicto de tres corridas
contra una base de 149 resultados (15 % rechazados) que guardaba el último veredicto de cada sesión, después de corregir
el plan: no eran comparables. Para volver a medir, se compara primer veredicto contra primer veredicto.

---

## Cuándo actualizar este documento

- Al pinear una nueva versión de BMAD (obligatorio).
- Al descubrir un contrato no documentado que un advisor asume (agregarlo).
- Al retirar un advisor (remover su sección si era la única que dependía del contrato).
