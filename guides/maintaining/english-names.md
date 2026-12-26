# Nombres en inglés — lo que ejecuta la máquina se nombra en inglés; lo que lee una persona, en castellano

En inglés: [english-names.en.md](english-names.en.md).

Convención del arnés desde 2026-09-29. Alguien de afuera tiene que poder **usar** el núcleo sin leer
castellano: lo que escribe en una terminal o en un archivo de configuración va en inglés, y también el nombre de archivo
de cada guía, que es lo que busca para encontrarla. Lo que **lee** —la prosa, los mensajes, el contenido de las guías—
sigue en castellano, que es como trabaja el equipo.

La cuida un freno al commitear (`scripts/publishing/spanish-names.js`, en el pre-commit del repo, una vez por fuente, y
en el pull request del arnés): no deja entrar un nombre **nuevo** en castellano en lo que se publica. Un nombre castellano que ya
existe pasa hasta que se lo renombre. Y un termómetro nocturno cuenta lo que queda
(`spanishNames` en el `--json` del exportador, contra `scripts/publishing/spanish-names-ceiling.json`, que sólo baja).

## Qué va en inglés

Todo lo que la máquina ejecuta o lee como nombre, en lo que sale en la copia pública:

- archivos y carpetas que se ejecutan o se leen como configuración, pruebas incluidas;
- opciones y subcomandos de línea de comandos, y sus valores fijos;
- variables de entorno;
- claves de los archivos de configuración (las de `schemaFiles` en `scripts/lib/spanish-words.json`);
- nombres de los archivos de estado;
- el nombre de archivo de las guías de `guides/`. Su contenido sigue en castellano (y en inglés donde ya hay versión),
  y el sufijo de idioma (`.es`, `.en`) dice en qué idioma está, no es parte del nombre. Las guías de los paquetes
  (`packs/*/guides/`) viajan en la capa del equipo y no entran en esta regla.

Ejemplo: `--sin-sudo` pasa a `--without-sudo`; `instalar-freno.sh` a `install-guard.sh`; `TYCON_NO_SUBIR_CORRIDAS` a
`TYCON_NO_UPLOAD_RUNS`; la clave `motivo` de un archivo de esquema, a `reason`; la guía `sitio-de-la-organizacion.md`, a
`organization-site.md` (y su par `organization-site.en.md`).

## Qué sigue en castellano

- La prosa, los comentarios y los mensajes que imprimen los scripts.
- El contenido de las guías. Las que todavía tienen nombre de archivo en castellano (esta misma, entre otras) se
  renombran por tandas; mientras tanto, siguen con el nombre que tienen.
- Las descripciones de las pruebas y los ids y archivos de los casos del banco de controles.
- Los campos y valores de los registros (`frenos.jsonl` y compañía) y de las salidas `--json`: tienen historia en el
  buzón y en el tablero.
- Los vocabularios que son datos con historia: las causas de `followup_reason`, los ids de las métricas de
  `sources.json`, los estados de las stories.

Ejemplo: el mensaje `⛔ nombres en castellano: no pude mirar` queda así; el campo `"veredicto":"bloqueo"` de la
constancia de un freno también.

## Ruta o valor

Antes de renombrar una palabra, se clasifica **cada aparición** en ruta, valor o prosa, y sólo cambia el papel que se
renombra. La misma palabra puede ser las tres cosas: `dependencias` es una carpeta (ruta), un valor de
`--fuente` y una palabra de una guía. Renombrar la carpeta no cambia el valor ni la prosa.

Ejemplo: al pasar la carpeta `publicacion/` de `scripts/` a `scripts/publishing/`, cambiaron los globs de la lista blanca y los
comandos de las guías que la nombran; `--paquete nucleo` (un valor) y la frase «la publicación del núcleo» (prosa) no.

## Entre repos

El arnés y agent-skills se actualizan con pulls separados: en cada máquina puede haber uno adelantado y el otro no. Una
referencia de un repo a un archivo del otro usa el nombre **viejo**, o prueba el nuevo y el viejo, hasta que los dos
repos tengan el nuevo en todas las máquinas. Nunca se cambia al nombre nuevo sin probar los dos.

Ejemplo: cuando la carpeta `publicacion/` pasó a `scripts/publishing/`, el pre-commit de agent-skills probaba la ruta nueva
y, si no estaba (un arnés un pull atrás), la vieja.

### Un archivo que vive en el repo del equipo

El perfil del equipo pasó de `perfil-equipo.json` a `team-profile.json`. Ese archivo vive en el
repo del perfil de cada organización, que el arnés no controla, y una máquina con una versión anterior sólo conoce el
nombre de antes. Por eso el arnés lee los dos sin fecha de retiro: primero el nuevo; si no está, el de antes, con un
aviso de una línea que dice cómo renombrarlo; con los dos, gana el nuevo y el de antes no se apila. La pareja de nombres
está escrita en `scripts/setup/harness/team.js` y en `scripts/lib/tycon-config.js`. Un repo del equipo que renombra el
suyo sube en el mismo commit `requires.harness` de `team-layer.json` a la versión que trae el nombre nuevo: una máquina
anterior rechazaría el perfil entero.

## Cómo se renombra

El nombre y todos los que lo llaman cambian en el mismo pedido —nunca con un `sed` sobre una palabra suelta—: los
`require`, las pruebas, las guías, los pipelines y, si es un hook, su clave en el banco y en Codex. El nombre anterior
**deja de valer** con la versión que trae el nuevo; lo que se llama desde afuera del repo (una opción, una variable, la ruta de
un guion) se dice en las notas de esa versión.

Los nombres en castellano anteriores a octubre de 2026 siguieron valiendo un tiempo, traducidos por un mapa. Ya no: se usa
el nombre en inglés. Lo que todavía reconoce un nombre de antes es esto:

| Qué | Hasta cuándo |
|---|---|
| Las opciones que los pipelines de los productos les pasan a los guiones de `scripts/ci` | mientras el guion declare el par (abajo) |
| El perfil del equipo, `perfil-equipo.json` | sin fecha (arriba) |
| Las pocas piezas que todavía leen `scripts/lib/legacy-names.js` | hasta que esa biblioteca se borre |
| Las rutas viejas que quedaron en la configuración de una máquina (`settings.json`, permisos, Codex, `~/.git-hooks`, el LaunchAgent del examen) | el instalador las reescribe al actualizar, comparando la ruta **completa** |

Una guía privada protegida por su nombre de archivo (una exclusión fija de `export.js` o un «afuera») se mueve **con su
glob**: si no, sale en la copia por su ruta nueva. La exportación sale 2 y `export.js --explain --json` la lista en
`exclusionesSinArchivo`.

### El traductor de scripts/ci

Los pipelines de los productos corren los guiones de `scripts/ci` también desde el artefacto `arnes-ci`, que es **sólo
esa carpeta**: en la etapa de producción no hay `scripts/lib`.
Por eso las opciones de esos guiones las traduce `scripts/ci/legacy-options.sh` (bash 3.2, sin node) o
`scripts/ci/legacy-options.js`, que viven en la misma carpeta, con los pares **declarados en el guion**:

    . "$(dirname "${BASH_SOURCE[0]}")/legacy-options.sh"
    legacy_options 'usuario:user clave:password' "$@" || exit 2     # el código de «opción desconocida» del guion
    set -- ${LEGACY_OPTIONS[@]+"${LEGACY_OPTIONS[@]}"}

    argv = aliasLegacyOptions(argv, 'tipo:type proyecto:project', 'scripts/ci/<guion>.js');

Un **valor** viejo de una opción se declara como `opcion=viejo:nuevo` (con el nombre nuevo de la opción): el traductor lo
pasa al nuevo cuando va detrás de esa opción (`--environment produccion` o `--environment=produccion`), y sólo ahí:

    legacy_options 'entorno:environment environment=produccion:production' "$@" || exit 2

En Azure DevOps cada nombre viejo deja un warning en la corrida, **salvo** que la salida normal y la de error vayan al
mismo lugar: eso es quien llama guardando la salida como dato (`NOTAS=$(release-notes.sh … 2>&1 | …)`), y el warning
terminaría adentro de la nota de versión. Cuando ningún producto usa un nombre viejo, su par se saca del guion; sin pares,
el traductor se borra.

### El sufijo de rol de los hooks

Un hook de `scripts/hooks/` dice en su nombre qué hace: **`-guard`** si frena, **`-notice`** si avisa, **`-meter`** si
mide; el resto (repara, sincroniza, dispara otra cosa) va sin sufijo. La regla vale para lo que nace o se renombra
**desde ahora**: un hook que ya está en inglés no se renombra sólo para ganar el sufijo, porque cuesta su clave en el
banco, el `settings.json` de cada máquina y Codex. Esos quedan como están, con constancia en esta tabla.

| Hook (en `scripts/hooks/`) | Rol | Por qué no lleva sufijo |
|---|---|---|
| `advisor-liveness-on-change.js` | frena (`guard`) | se renombró antes de esta regla: sin segundo renombre |
| `safety-guard-pre.sh` · `test-scope-guard-pre.sh` | frenan | ya dicen `guard`; el `-pre` dice cuándo corren (antes de la herramienta) |
| `git-pre-commit-global.sh` | frena | en inglés desde antes de la regla |
| `git-post-commit-global.sh` | avisa | en inglés desde antes de la regla |
| `retro-pending.js` | avisa | en inglés desde antes de la regla |
| `instinct-observe.sh` · `instinct-observe.py` | miden | en inglés desde antes de la regla |
| `artifact-archive.js` · `engram-pre-commit.sh` · `harness-maintain.sh` · `harness-startup.js` · `rebuild-before-verify.js` · `telegram-zombie-sweep.sh` | ninguno (`none`) | no frenan, no avisan ni miden: copian, sincronizan, reparan o disparan otra cosa |
| `codegraph-session-hook.sh` · `codegraph-session-hook.ps1` | ninguno (`none`) | entraron a `scripts/hooks/` con su nombre; configuran CodeGraph |

## El glosario

Castellano → inglés. Es **inyectivo**: dos palabras castellanas nunca van a la misma inglesa (por eso `constancia` es
`record` y `registro` es `log`). Vive
en `scripts/lib/spanish-words.json` → `glossary`, y el freno lo usa para proponer el nombre en inglés.

Ejemplo: el freno ve `--sin-copia` y propone `--without-copy`, porque el glosario tiene `sin` y `copia`.

| Castellano | Inglés | Castellano | Inglés | Castellano | Inglés |
|---|---|---|---|---|---|
| `corrida` | `run` | `buzon` | `mailbox` | `tablero` | `dashboard` |
| `revisores` | `reviewers` | `hallazgos` | `findings` | `examen` | `exam` |
| `freno` | `guard` | `produccion` | `production` | `publicacion` | `publishing` |
| `aviso` | `notice` | `vida` | `liveness` | `latido` | `heartbeat` |
| `constancia` | `record` | `veredicto` | `verdict` | `nocturno` | `nightly` |
| `banco` | `bench` | `sonda` | `probe` | `foto` | `snapshot` |
| `deuda` | `debt` | `perfil` | `profile` | `paquete` | `package` |
| `nucleo` | `core` | `registro` | `log` | `consulta` | `query` |
| `fallida` | `failed` | `archivo` | `file` | `sesion` | `session` |
| `comando` | `command` | `reporte` | `report` | `clon` | `clone` |
| `dependencias` | `dependencies` | `proyecto` | `project` | `ruta` | `path` |
| `carpeta` | `folder` | `evidencia` | `evidence` | `lectura` | `read` |
| `carril` | `lane` | `codigo` | `code` | `hoy` | `today` |
| `salida` | `output` | `entrada` | `input` | `estado` | `state` |
| `rama` | `branch` | `maquina` | `machine` | `sello` | `seal` |
| `pasos` | `steps` | `cambio` | `change` | `reglas` | `rules` |
| `captura` | `capture` | `dias` | `days` | `casos` | `cases` |
| `sin` | `without` | `copia` | `copy` | `cargar` | `load` |
| `datos` | `data` | `bajar` | `download` | `subir` | `upload` |
| `motivo` | `reason` | `limpiar` | `clean` | `pendientes` | `pending` |

## Qué es «castellano» para el freno

Cada nombre se parte en palabras (guiones, guiones bajos, puntos, dígitos y mayúsculas internas; un sha no es una
palabra). Una palabra cuenta si:

1. está en `words` (las castellanas ya medidas), o
2. no está en el diccionario inglés del sistema ni en `allowed` —así una palabra nueva como `guardar` también cuenta—,
   salvo que tenga menos de 3 letras (una sigla como `js` o `id` no frena);
3. o es una de las `ambiguous` (castellanas que también se leen en inglés: `para`, `con`, `valor`, `en`, `es`…)
   **y** el nombre tiene otra castellana. `sin`, `solo`, `vista` y `de` no son ambiguas:
   pegadas a una palabra inglesa (`--sin-local`, `--alias-de`) pasarían sin contar, y en un nombre de
   este repo nunca son inglés.

El plural simple (`-s`, `-es`) se normaliza, y para decidir «es inglés» se prueban también las formas `-ed`, `-ing`,
`-ies`, `-ly`: el diccionario de macOS es de 1934 y no trae `navigated` ni `email`. Sin diccionario en la máquina
(Windows, un contenedor mínimo) el freno usa sólo `words` y lo dice.

Qué mira: lo que sale en alguna copia pública y, de eso, ejecutables, configuración y pruebas, y de los `.md` sólo el
nombre de archivo de las guías de `guides/`, sin el sufijo de idioma (nunca su contenido, ni las guías de los paquetes,
ni los casos del banco). Frena un nombre en castellano que **no existe en ninguna parte de lo que salía antes** del commit (en los dos
repos; en un merge, en ningún padre): una ruta nueva o un `git mv`, una opción `--x`, un subcomando del despacho,
una variable de entorno leída (en shell, sólo `TYCON_*` o exportadas) o una
clave de `schemaFiles`. Renombrar de castellano a inglés pasa; de inglés a castellano, o de castellano a castellano,
frena. Una guía con nombre castellano que ya estaba no frena al editarla ni al mudarla de carpeta con su nombre; una
guía nueva o renombrada, sí. El termómetro no cuenta las guías: las que faltan renombrar las sigue su propia medición.

## Cuando frena

El mensaje dice, por hallazgo, dónde (`archivo:línea` o la ruta), la categoría, el nombre, sus palabras en castellano y
la propuesta en inglés si el glosario tiene todas. Las salidas, en orden:

1. El nombre en inglés.
2. Si la palabra es inglés técnico, un nombre propio o un slug ajeno: un `allowed` con su `reason` en
   `scripts/lib/spanish-words.json`, **en un commit aparte** y decidido por una persona (una excepción que llega en el
   mismo commit que el nombre que la necesita no vale).

`TYCON_SPANISH_NAMES=0` lo apaga: lo dice en cada commit y deja constancia de escape. «No pude mirar» (la lista rota,
el exportador que no clasifica, un archivo de `schemaFiles` que no parsea) sale 2 y el commit no se crea. Sin el otro
repo, avisa fuerte y deja pasar. En la copia pública (sin el perfil del equipo) todo lo del repo cuenta como que sale.

A mano:

```bash
node scripts/publishing/spanish-names.js                      # lo stageado
node scripts/publishing/spanish-names.js --range main...HEAD  # un rango
node scripts/publishing/spanish-names.js --count --json       # el conteo del termómetro
```

## El techo

`scripts/publishing/spanish-names-ceiling.json` guarda lo medido por paquete. Se mide con el termómetro
(`spanish-names.js --count --json`, arriba); en el repo público da un solo paquete, `copy`. Ninguna suite compara sola
el conteo con el techo: lo cuida el freno, que no deja entrar un nombre nuevo. Cada renombre lo baja en su pull request. Sube sólo
en el commit que suma palabras a `words` (el freno frena el resto). Es un techo aparte del de nombres reales
(`names-ceiling.json`): miran cosas distintas y no pueden chocar.
