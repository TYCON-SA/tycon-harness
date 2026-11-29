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
| `SKILL.md` | New name; the description adds the requests in Spanish ("armá las épicas", "creá las épicas y las historias", "partí el PRD en épicas") |
| `workflow.md` | The configuration is read from BMAD 7 (`_bmad/config.toml`), from BMAD 6 (`_bmad/bmm/config.yaml`) or, without either, from the repo itself; it adds the stories repo and whether the story index is generated |
| `steps/step-01-validate-prerequisites.md` | The document search also finds a BMAD 7 document, which lives in its own folder |
| `steps/step-02-design-epics.md` | Identical to the original |
| `steps/step-03-create-stories.md` | Each story is written in its own file, from the `tycon-create-story` template and `story-format.md`, as a draft, with the number `story-number.js` gives; it carries an example story that passes the harness's story lint; `sprint-status.yaml` and the epic map are updated only when the story index is not generated; the epic map lists each story with a link to its file; the story numbers in the examples are written as markers (`Story N.1`) |
| `steps/step-04-final-validation.md` | A new check runs the harness's story lint on every story file; the closing hands each story to `tycon-create-story` and no longer calls `bmad-help` |
| `templates/epics-template.md` | Identical to the original |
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
| `SKILL.md` | Nombre nuevo; la descripción suma los pedidos en castellano («armá las épicas», «creá las épicas y las historias», «partí el PRD en épicas») |
| `workflow.md` | La configuración se lee de BMAD 7 (`_bmad/config.toml`), de BMAD 6 (`_bmad/bmm/config.yaml`) o, sin ninguna, del propio repo; suma el repo de historias y si el índice de historias es generado |
| `steps/step-01-validate-prerequisites.md` | La búsqueda de documentos encuentra también un documento de BMAD 7, que vive en su propia carpeta |
| `steps/step-02-design-epics.md` | Igual al original |
| `steps/step-03-create-stories.md` | Cada historia se escribe en su propio archivo, desde la plantilla de `tycon-create-story` y `story-format.md`, como borrador, con el número que da `story-number.js`; trae una historia de ejemplo que pasa el lint de historias del arnés; `sprint-status.yaml` y el mapa de épicas se actualizan sólo si el índice no es generado; el mapa de épicas nombra cada historia con un enlace a su archivo; los números de historia de los ejemplos van como marcadores (`Story N.1`) |
| `steps/step-04-final-validation.md` | Un control nuevo corre el lint de historias del arnés sobre cada archivo; el cierre pasa cada historia a `tycon-create-story` y ya no llama a `bmad-help` |
| `templates/epics-template.md` | Igual al original |
| `scripts/tests/create-epics.test.js` | Nuevo, escrito por el equipo: las pruebas de esta skill |

Para ver cada cambio línea por línea, comparar esta carpeta con la ruta de arriba en ese commit.
