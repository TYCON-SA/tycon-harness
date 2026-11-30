# NOTICE — bmad-create-epics-and-stories

## English

This skill is a modified copy of `bmad-create-epics-and-stories` from the BMad Method.

- **Origin**: https://github.com/bmad-code-org/BMAD-METHOD
- **Commit**: `31ae226bb43f8435352562edf6d94839dd3119dd`
- **Path**: `src/bmm-skills/3-solutioning/bmad-create-epics-and-stories`
- **License**: MIT — Copyright (c) 2025 BMad Code, LLC. The original license text is in `LICENSE`, unchanged.
- **Trademark**: BMad™, BMad Method™ and BMad Core™ are trademarks of BMad Code, LLC. The harness publishes this
  modified version as `tycon-create-epics`, as the BMad trademark policy asks of a modified version. This harness is
  not affiliated with, endorsed by or certified by BMad Code, LLC.
- **Why the team keeps its own copy**: BMad Method 7 removed this skill and replaced it with a ticket tree that does
  not fit the team's story format (one file per story, read by the harness's controls).

### What the team changed

| File | Status |
|---|---|
| `SKILL.md` | New name; the description says it writes one file per story and adds the requests in Spanish ("armá las épicas", "creá las épicas y las historias", "partí el PRD en épicas") |
| `workflow.md` | The configuration is read from BMAD 7 (`_bmad/config.toml`, with its active initiative), from BMAD 6 (`_bmad/bmm/config.yaml`) or, without either, from the repo itself; the story folder is resolved inside the stories repo; the user name, the languages and the optional skills of the menus no longer need BMAD 6 |
| `steps/step-01-validate-prerequisites.md` | The document search also finds the BMAD 7 documents (each in its own folder, under the initiative or the epic); a BMAD 7 PRD gives its epic map, invariants and OKRs instead of FRs; the epic map file is chosen so that a generated story index or an existing map is never overwritten, and new epics are numbered after the highest one |
| `steps/step-02-design-epics.md` | With a BMAD 7 PRD, its epic map is the proposal instead of designing the epics again; the menus offer the optional skills only when installed; the epic map path is the one chosen in step 1 |
| `steps/step-03-create-stories.md` | Each story is written in its own file, from the `tycon-create-story` template and `story-format.md`, as a draft; the first number of each epic comes from `story-number.js` with the story folder, and the next ones count up from it, with one question per epic when there is a doubt; the file name follows the harness's rule; it carries an example story that passes the harness's story lint; work item notices wait for the close; `sprint-status.yaml` is updated only when the story index is not generated; the epic map lists each story with a link to its file; the other story numbers in the examples are written as markers (`Story N.1`) |
| `steps/step-04-final-validation.md` | A new check runs the harness's story lint on every story file and asks it to say it reviewed it; the closing hands each story to `tycon-create-story`, answers the work item notices once and no longer calls `bmad-help` |
| `templates/epics-template.md` | Each story is one line with a link to its file, instead of the whole story |
| `scripts/tests/create-epics.test.js` | New, written by the team: the tests of this skill |

To see every change line by line, compare this folder with the path above at that commit.

## Castellano

Esta skill es una copia modificada de `bmad-create-epics-and-stories`, del BMad Method.

- **Origen**: https://github.com/bmad-code-org/BMAD-METHOD
- **Commit**: `31ae226bb43f8435352562edf6d94839dd3119dd`
- **Ruta**: `src/bmm-skills/3-solutioning/bmad-create-epics-and-stories`
- **Licencia**: MIT — Copyright (c) 2025 BMad Code, LLC. El texto original está en `LICENSE`, sin cambios.
- **Marca**: BMad™, BMad Method™ y BMad Core™ son marcas de BMad Code, LLC. El arnés publica esta versión modificada
  como `tycon-create-epics`, como pide la política de marca de BMad para una versión modificada. Este arnés no está
  afiliado, avalado ni certificado por BMad Code, LLC.
- **Por qué el equipo tiene su propia copia**: BMad Method 7 sacó esta skill y la reemplazó por un árbol de tickets que
  no encaja con el formato de historias del equipo (un archivo por historia, que leen los controles del arnés).

### Qué cambió el equipo

| Archivo | Estado |
|---|---|
| `SKILL.md` | Nombre nuevo; la descripción dice que escribe un archivo por historia y suma los pedidos en castellano («armá las épicas», «creá las épicas y las historias», «partí el PRD en épicas») |
| `workflow.md` | La configuración se lee de BMAD 7 (`_bmad/config.toml`, con su iniciativa activa), de BMAD 6 (`_bmad/bmm/config.yaml`) o, sin ninguna, del propio repo; la carpeta de historias se resuelve dentro del repo de historias; el nombre de la persona, los idiomas y las skills optativas de los menús ya no necesitan BMAD 6 |
| `steps/step-01-validate-prerequisites.md` | La búsqueda encuentra también los documentos de BMAD 7 (cada uno en su carpeta, bajo la iniciativa o la épica); un PRD de BMAD 7 aporta su mapa de épicas, invariantes y OKR en lugar de FR; el archivo del mapa de épicas se elige para no pisar nunca un índice generado ni un mapa existente, y las épicas nuevas se numeran después de la más alta |
| `steps/step-02-design-epics.md` | Con un PRD de BMAD 7, su mapa de épicas es la propuesta en lugar de diseñar las épicas de nuevo; los menús ofrecen las skills optativas sólo si están instaladas; la ruta del mapa es la que elige el paso 1 |
| `steps/step-03-create-stories.md` | Cada historia se escribe en su propio archivo, desde la plantilla de `tycon-create-story` y `story-format.md`, como borrador; el primer número de cada épica sale de `story-number.js` con la carpeta de historias y los siguientes cuentan desde ahí, con una sola pregunta por épica si hay duda; el nombre del archivo sigue la regla del arnés; trae una historia de ejemplo que pasa el lint de historias del arnés; los avisos de pedidos de trabajo esperan al cierre; `sprint-status.yaml` se actualiza sólo si el índice no es generado; el mapa de épicas nombra cada historia con un enlace a su archivo; los demás números de historia de los ejemplos van como marcadores (`Story N.1`) |
| `steps/step-04-final-validation.md` | Un control nuevo corre el lint de historias del arnés sobre cada archivo y le pide que diga que lo revisó; el cierre pasa cada historia a `tycon-create-story`, atiende una sola vez los avisos de pedidos de trabajo y ya no llama a `bmad-help` |
| `templates/epics-template.md` | Cada historia es un renglón con el enlace a su archivo, en lugar de la historia entera |
| `scripts/tests/create-epics.test.js` | Nuevo, escrito por el equipo: las pruebas de esta skill |

Para ver cada cambio línea por línea, comparar esta carpeta con la ruta de arriba en ese commit.
