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
| `SKILL.md` | New name; the description says it writes the epic map and lists each story as backlog for `tycon-create-story`, and adds the requests in Spanish ("armá las épicas", "creá las épicas y las historias", "partí el PRD en épicas") |
| `workflow.md` | The configuration is read from BMAD 7 (`_bmad/config.toml`, with its active initiative), from BMAD 6 (`_bmad/bmm/config.yaml`) or, without either, from the repo itself; the story folder is resolved inside the stories repo; the user name, the languages and the optional skills of the menus no longer need BMAD 6 |
| `steps/step-01-validate-prerequisites.md` | The document search also finds the BMAD 7 documents (each in its own folder, under the initiative or the epic); a BMAD 7 PRD gives its epic map, invariants and OKRs instead of FRs; the epic map file is chosen so that a generated story index or an existing map is never overwritten, new epics are numbered after the highest one and checked against the other branches, the epic map always lives inside the stories repo, and more than one PRD found is a question |
| `steps/step-02-design-epics.md` | With a BMAD 7 PRD, its epic map is the proposal instead of designing the epics again; the menus offer the optional skills only when installed; the epic map path is the one chosen in step 1 |
| `steps/step-03-create-stories.md` | Every story stays in the epic map, as in the original, and is listed as `backlog` in `sprint-status.yaml` (not when the story index is generated); no story file is written; the paths of the epic map and the sprint status are recorded in `.tycon/epic-maps.jsonl` of the stories repo, for `tycon-create-story` (one line per map, changed when the paths change; two lines with different paths are a conflict that a person settles); the first number of each epic comes from `story-number.js` with the story folder and the next ones count up from it, with one question per epic when there is a doubt; the story key follows the harness's rule; the criteria include the failure modes and a BMAD 7 PRD's invariants; the menus offer the optional skills only when installed; the story numbers in the examples are written as markers (`Story N.1`) |
| `steps/step-04-final-validation.md` | A new check looks at the sprint status (every story listed once, no story file written); the closing hands each `backlog` story to `tycon-create-story` and no longer calls `bmad-help` |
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
| `SKILL.md` | Nombre nuevo; la descripción dice que escribe el mapa de épicas y anota cada historia como backlog para `tycon-create-story`, y suma los pedidos en castellano («armá las épicas», «creá las épicas y las historias», «partí el PRD en épicas») |
| `workflow.md` | La configuración se lee de BMAD 7 (`_bmad/config.toml`, con su iniciativa activa), de BMAD 6 (`_bmad/bmm/config.yaml`) o, sin ninguna, del propio repo; la carpeta de historias se resuelve dentro del repo de historias; el nombre de la persona, los idiomas y las skills optativas de los menús ya no necesitan BMAD 6 |
| `steps/step-01-validate-prerequisites.md` | La búsqueda encuentra también los documentos de BMAD 7 (cada uno en su carpeta, bajo la iniciativa o la épica); un PRD de BMAD 7 aporta su mapa de épicas, invariantes y OKR en lugar de FR; el archivo del mapa de épicas se elige para no pisar nunca un índice generado ni un mapa existente, las épicas nuevas se numeran después de la más alta y se comparan con las otras ramas, el mapa de épicas vive siempre dentro del repo de historias, y más de un PRD encontrado es una pregunta |
| `steps/step-02-design-epics.md` | Con un PRD de BMAD 7, su mapa de épicas es la propuesta en lugar de diseñar las épicas de nuevo; los menús ofrecen las skills optativas sólo si están instaladas; la ruta del mapa es la que elige el paso 1 |
| `steps/step-03-create-stories.md` | Cada historia queda en el mapa de épicas, como en el original, y se anota `backlog` en `sprint-status.yaml` (no con el índice generado); no se escribe ningún archivo de historia; las rutas del mapa y del estado del sprint se anotan en `.tycon/epic-maps.jsonl` del repo de historias, para `tycon-create-story` (un renglón por mapa, que se cambia cuando cambian las rutas; dos renglones con rutas distintas son un conflicto que resuelve una persona); el primer número de cada épica sale de `story-number.js` con la carpeta de historias y los siguientes cuentan desde ahí, con una sola pregunta por épica si hay duda; la clave de la historia sigue la regla del arnés; los criterios suman los modos de falla y los invariantes de un PRD de BMAD 7; los menús ofrecen las skills optativas sólo si están instaladas; los números de historia de los ejemplos van como marcadores (`Story N.1`) |
| `steps/step-04-final-validation.md` | Un control nuevo mira el estado del sprint (cada historia anotada una vez, ningún archivo de historia escrito); el cierre pasa cada historia `backlog` a `tycon-create-story` y ya no llama a `bmad-help` |
| `templates/epics-template.md` | Igual al original |
| `scripts/tests/create-epics.test.js` | Nuevo, escrito por el equipo: las pruebas de esta skill |

Para ver cada cambio línea por línea, comparar esta carpeta con la ruta de arriba en ese commit.
