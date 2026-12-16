# Instalación y mantenimiento — el arnés

> Onboarding humano de **una sola vez** (setup por máquina, setup opcional, mantenimiento
> del repo, troubleshooting). NO es contexto operativo para Claude: vive separada del índice
> (`INDEX.md`) para no inflar el contexto que se carga por sesión. El índice es lo operativo de cada
> sesión; el índice de las piezas es `guides/harness-pieces.md`. La portada para personas es `README.md`.

---

## Instalación (una vez por máquina nueva)


### 1. Instalar sin clonar

Una línea, la misma en los tres sistemas (la de la portada): `npx @tyconsa/harness@latest`. Muestra el plan y pregunta
«¿Instalo? [s/N]». El paquete de npm no trae el arnés: baja la versión publicada de GitHub como archivos (sin git), sin
credencial (el repo es público) y sin pasar por la API, a una carpeta temporal, y sigue con
`harness.js install --version latest`. A mano, sin npx, las tres líneas por sistema de la portada (`README.es.md`,
«2. Bajar e instalar»): bajar el guion `get-harness.sh` / `.ps1` de `raw.githubusercontent.com`, leerlo, correrlo;
hace lo mismo. Las dos dejan el arnés en `~/.tycon/harness`, que se actualiza solo, y `harness.js install` crea el enlace
estable `~/.claude/tycon-harness` (y los de las skills, los agentes y los paquetes) apuntando ahí; todo lo demás nombra
al arnés por ese enlace. Usar el arnés no necesita un clon; el clon es el modo desarrollador (portada, «Otras formas de
instalar»).

Si el enlace ya apuntaba a otro clon válido, el instalador no lo mueve y lo dice: sólo
`install-tycon-hooks.sh --link <ruta>` (`-Link` en Windows, donde es un *junction*) lo re-apunta.

**El permiso de GitHub es opcional para el repo público.** Sin permiso, la API de GitHub tiene un tope de 60
consultas por hora por conexión —toda una oficina comparte una—, así que el arnés no la usa para mirar ni para bajar: lee
las ramas de la página pública `info/refs` (la que lee `git ls-remote`, sin necesitar git), el número de versión del raw
de cada commit y el comprimido de codeload. A la API le queda una consulta por actualización, la que verifica lo bajado.
Si GitHub dice que esa conexión llegó al tope, la versión nueva espera hasta la hora que GitHub indica: el arranque avisa
una vez («se baja sola en el primer arranque después de las HH:MM») y no lo cuenta como un fallo. El permiso
(`harness.js config set github.token`) sirve para los repos privados, como la capa del equipo; con un permiso guardado,
todo va por la API como antes.


### 2. El import y la línea de arranque

`harness.js install` escribe las dos: la línea `@~/.claude/tycon-harness/INDEX.md` (el índice de guías) en
`~/.claude/CLAUDE.md` (si falta) y la línea de arranque de cada sesión en `~/.claude/settings.json`. No hay que agregar
nada a mano. Una máquina con la línea de antes (`…/README.md`, cuando el índice se llamaba así) la ve reescrita sola en
la actualización siguiente.

### 3. Los enlaces a las skills y a los revisores (los crea el instalador)

Claude Code descubre las skills en `~/.claude/skills/` y los **subagentes advisor** (ver `guides/agent-architecture.md`)
en `~/.claude/agents/`. **Esas dos son carpetas tuyas**: el instalador las crea (si no están) y deja adentro un enlace por
cada skill y por cada revisor del arnés, apuntando al árbol que la máquina corre (`~/.tycon/harness` en una instalada sin
clonar; tu clon, en el modo desarrollador). `~/.claude/agent-skills` sí es un enlace al árbol entero. Lo que pongas en
esas carpetas —una skill o un agente tuyo— y las skills de tu cuenta que baja Claude Code (`~/.claude/skills/synced`)
quedan ahí: una actualización del arnés no las toca. Una máquina que tenía la forma vieja (las dos como enlace al árbol
entero) se convierte sola en el próximo arranque, y lo tuyo que había caído adentro del arnés pasa a la carpeta.

Verificá:

```bash
ls -la ~/.claude/tycon-harness ~/.claude/agent-skills ~/.claude/skills ~/.claude/agents
# tycon-harness y agent-skills -> ~/.tycon/harness (o tu clon) · skills y agents: carpetas, con un enlace por entrada adentro
node ~/.claude/tycon-harness/scripts/setup/harness.js doctor    # tiene que cerrar con «nada en rojo»
```

En Windows, lo mismo en una terminal de PowerShell (el bloque de arriba es de bash y ahí no corre):

```powershell
Get-Item "$env:USERPROFILE\.claude\tycon-harness","$env:USERPROFILE\.claude\agent-skills","$env:USERPROFILE\.claude\skills","$env:USERPROFILE\.claude\agents" | Format-List Name,Attributes,Target
# tycon-harness y agent-skills son enlaces (Attributes incluye ReparsePoint) al árbol que corre; skills y agents, carpetas
node "$env:USERPROFILE\.claude\tycon-harness\scripts\setup\harness.js" doctor    # tiene que cerrar con «nada en rojo»
```

Si `~/.claude/skills` o `~/.claude/agents` ya eran carpetas tuyas (quien ya usaba Claude Code con skills o agentes
propios), el instalador **no las pisa ni las mueve**: deja adentro un enlace por cada skill y por cada revisor del
arnés, y lo tuyo queda como estaba. Una entrada tuya que se llama igual que una del arnés no se toca: el instalador la
nombra. (En Windows, el enlace a un archivo suelto pide el modo desarrollador: si falta, lo dice y no escribe.)


### 4. La actualización y los hooks

`harness.js install` escribe las dos piezas (el import y la línea de arranque) y registra en `~/.claude/settings.json` el
set de hooks del instalador (la tabla de «Los hooks que instala», más abajo), con una copia de seguridad antes de cada
cambio. En cada sesión, la línea de arranque mira si hay una versión nueva del canal «estable» y, si la hay, avisa y
pregunta: no la aplica sin que lo pidas (`npx @tyconsa/harness@latest`, que pregunta antes de actualizar).
`TYCON_UPDATE=0` la apaga; `harness.js doctor` dice cómo quedó todo y `harness.js uninstall` quita sólo lo que registró.
Cómo funciona por dentro (el estado, los canales y las versiones, las copias y la vuelta atrás, la desinstalación, lo
que queda fuera en Windows y cuándo se reabre la decisión sobre la integridad) vive en una sola guía,
[`guides/maintaining/installation-mechanism.md`](guides/maintaining/installation-mechanism.md); acá queda el paso a paso.

**En Windows, `~/.tycon/versions`.** Cada versión vive en su carpeta, `~/.tycon/versions/<versión>/`, y `~/.tycon/harness`
y `~/.tycon/previous` son uniones (enlaces de carpeta) a la activa y a la anterior. Así la actualización anda con otras
sesiones o VS Code abiertos: cambia la unión y no mueve la carpeta que alguien está usando. Una versión vieja se borra
sola en un arranque cuando ningún programa la tiene abierta. Si `doctor` la lista como «pendiente de limpiar» hace días,
cerrá las otras sesiones de Claude Code y de Codex y VS Code; si sigue, reiniciá la máquina. La primera vez, una máquina
ya instalada pasa a esta forma sola: lo intenta en silencio en cada arranque. Si la carpeta sigue en uso tres días (o
diez arranques), el arranque te avisa una vez qué cerrar y qué comando correr (`harness.js update --yes`, en una
terminal suelta); mientras tanto `doctor` lo muestra como pendiente. En Mac y Linux no hay `versions/`: nada cambia.

**El Node propio del arnés, `~/.tycon/node`.** Tu Node hace falta para instalar; después `install`, `update`, `apply` y
el arranque bajan el Node 24 oficial de nodejs.org (unos 50 MB, la versión de `scripts/production/node-official.json`),
lo verifican contra la huella que viaja en el arnés —nunca contra la que sirve el servidor— y lo dejan en
`~/.tycon/node/versions/<versión>/`, con el enlace `~/.tycon/node/current` a la que se usa. Los hooks del arnés, sus
guiones y sus instaladores corren con él; tus proyectos, tu terminal y lo que corre `npm install -g` siguen con tu Node:
el arnés no toca el PATH. Si no lo puede bajar (sin red, una huella que no coincide, una plataforma sin entrada en la
lista), sigue con tu Node y lo dice en el arranque y en `doctor`. En el arranque la bajada corre aparte del hook, con un
tope de 180 s, y tras una falla de red espera 6 horas; a mano se intenta siempre. Respeta `HTTPS_PROXY`. Se apaga con
`TYCON_HARNESS_NODE=0`. `uninstall` lo deja y te dice cómo borrarlo. `doctor` dice qué Node usa el arnés y cuántos hooks
corren con él.

### 5. Si tu organización no es la que mantiene el arnés

El arnés anda sin Azure DevOps, sin herramienta de horas y sin engram: todo eso nace apagado y nada lo pide. Tres pasos te dejan
como a un dev del equipo:

**1. Los paquetes vienen con el perfil de tu equipo.** El núcleo trae uno solo, apagado, el de Go (`packs/go/`); los revisores, skills, guías y
plantillas de un stack (por ejemplo, el de .NET + React/Next.js) viven en el repo del perfil de cada
equipo y llegan con su capa (`guides/maintaining/installation-mechanism.md`, «La capa del equipo sobre la versión bajada»). Los
activa la organización con `packs.default` en ese perfil (o en la pestaña Configuración del sitio, sección Paquetes);
sin perfil, tu máquina puede fijarlo en `~/.tycon/config.json` (`"packs": { "default": "all" }`) o con
`TYCON_PACKS_DEFAULT=all` (si el perfil los declara, el perfil del equipo gana sobre ese archivo). Un repo sólo puede
achicar la lista con `packs:` en su `.tycon/advisors.yaml`. Sin un paquete
activo el pipeline no lanza sus revisores, y lo dice en la primera corrida.

**2. Confirmá los hooks globales de git.** El instalador los copia a `~/.git-hooks/`, y git los usa sólo con una
carpeta global de hooks. Si git no tenía ninguna, `install` (o `apply`) la apuntó a esa carpeta; si ya tenías otra, no
la tocó. Mirá cómo quedó:

```bash
git config --global --get core.hooksPath
```

Si no devuelve nada (por ejemplo, git no dejó escribir la configuración), activalos a mano (en PowerShell, la misma línea
con `"$env:USERPROFILE\.git-hooks"`):

```bash
git config --global core.hooksPath ~/.git-hooks
```

Si devuelve otra carpeta (husky, hooks tuyos), no la pises: decidí vos. Sin la carpeta global, el arnés funciona igual,
pero sin los controles que corren al commitear. `harness.js doctor` te dice si quedó.

**3. engram y la herramienta de horas son opcionales.** engram (memoria entre sesiones) se prende con `TYCON_ENGRAM=1` o
`"integrations": { "engram": true }` en `~/.tycon/config.json`; la herramienta de horas, con `TYCON_TIME_TRACKING=<nombre>` y
`guides/integrations/clockify-mcp.md`. Apagados, las guías que los nombran siguen de largo y el pipeline saltea solo su paso de
horas. Sin Azure DevOps, el pipeline también saltea su parte (el pedido en ADO del Arranque y el cierre en Azure DevOps) y una story
nueva no te pide crear un work item.

### 4b. La configuración del arnés: rutas e integraciones

Nada de la máquina ni de la organización está escrito en el código. Cada valor se resuelve en este orden y
`node ~/.claude/tycon-harness/scripts/lib/tycon-config.js explain` te muestra cada uno con su origen:

1. **variable de entorno** (`TYCON_REPOS_ROOT`, `TYCON_ADO_ORG`, `TYCON_TELEGRAM_CHAT_ID`, `TYCON_TIME_TRACKING`, `TYCON_ENGRAM`,
   `TYCON_CODEGRAPH`, `TYCON_MAILBOX`, `TYCON_CODEX`, `TYCON_NIGHTLY` — `0`/`1`, y `detect` para Codex);
2. **el archivo de tu máquina**, `~/.tycon/config.json` (en una máquina sin mudar, `~/.claude/tycon.json`; nunca versionado; lo ven todas las sesiones, también las de la
   extensión de VS Code, que no cargan el rc del shell);
3. **el perfil del equipo**, team-profile.json en la raíz del arnés, si existe: llega con la capa del equipo y su
   original vive en el repo del perfil de tu organización, donde se edita (versionado: sólo valores del equipo —
   la organización de Azure DevOps y qué integraciones están prendidas; nada personal, el lector lo rechaza). El nombre
   de antes, perfil-equipo.json, sigue valiendo, con un aviso de una línea que dice cómo renombrarlo;
4. si nada lo dice: **apagado** o sin valor.

Una clave invierte el 2 y el 3 cuando el perfil la declara: `packs.default` (sólo `TYCON_PACKS_DEFAULT` le gana al
perfil). Qué puede pisar cada máquina sobre lo del equipo, en
[Con sitio o sin sitio](getting-started/reference.es.md#con-sitio-o-sin-sitio).

```json
// ~/.tycon/config.json — lo tuyo, nunca versionado
{
  "paths": { "repos": "~/Proyectos" },
  "telegram": { "chat_id": "…" },
  "integrations": { "codegraph": true }
}
```

| Integración | Qué prende | Apagada, qué pasa |
|---|---|---|
| Azure DevOps | `ado.org` (perfil, o `TYCON_ADO_ORG`) | work items y PR abiertos no se consultan; el instalador no refresca la lista de proyectos con `az`. Los frenos que sólo leen los comandos `az` del agente siguen |
| Registro de horas | `integrations.timeTracking` (`none` o el nombre de una integración de horas; sin ella, la llave vieja de cada herramienta, en `guides/integrations/`) | no se registra ningún hook de horas; el despachador de ediciones sigue, sin el control de la integración. Cada integración trae los suyos en `integrations/<nombre>/` |
| engram | `integrations.engram` | no se registran el sync de commit ni el aviso diario; los chequeos de versión/proyecto no corren; cada comando de engram lo dice y sale 0 |
| CodeGraph | `integrations.codegraph` (informativa) | la instala cada dev con `install-codegraph.sh`; el arnés no registra nada de CodeGraph por sí mismo |
| Buzón de corridas | `integrations.mailbox`; la llave es `scripts/metrics/corridas-buzon.json`, que llega con el perfil de tu equipo (o la ruta de `TYCON_MAILBOX_JSON`). El buzón puede ser Azure Blob Storage (la llave de siempre) o Google Cloud Storage (`"provider": "gcs"`, con una clave HMAC que sólo crea: `guides/integrations/gcs-mailbox.md`) | no se sube ni se baja nada; la vista de corridas es sólo de esta máquina |
| Instintos | `integrations.instincts` del perfil del equipo (para apagarla en una máquina: `TYCON_INSTINCTS=0`) | no se registra la grabadora (`instinct-observe.js`) ni se graba nada; el aviso de arranque sólo dice, una vez, si las variables viejas siguen puestas |
| Codex | `integrations.codex`: `true` · `false` · `"detect"` (`TYCON_CODEX` manda) | no se despliega el lado Codex |
| Nocturnos del equipo | `integrations.nightly` | no se registran los avisos de tablero, dependencias y retro; `bench-notice` calla lo nocturno y sigue con el banco local |
| Telegram | `telegram.chat_id` (o el plugin de Telegram) | no se manda ningún aviso, y quien lo iba a mandar lo dice |

Un archivo de configuración **roto** (ilegible, clave desconocida, tipo equivocado) nunca se lee como «todo
apagado»: un comando frena nombrando archivo, clave y motivo; un hook lo dice en cada corrida, sale 0 y no hace su
parte. Verificar: `node ~/.claude/tycon-harness/scripts/lib/tycon-config.js validate`.

### Los hooks que instala

El instalador (`install-tycon-hooks.sh`, y su gemelo `.ps1`) registra en `~/.claude/settings.json` este set: una fila por
evento y script de sus dos listas, `HOOKS_CANONICAL` y `OPTIN_HOOKS`. Los de una integración se registran sólo con su
llave prendida (4b). «Bloquea» quiere decir que puede denegar una herramienta o no dejar cerrar el turno; el resto avisa o
mide. «Ninguno propio»: se saca a mano de `settings.json`, y con `TYCON_NO_AUTOINSTALL=1` el instalador deja de tocar ese
archivo. «Perfil» dice si el hook está en los dos perfiles de instalación o sólo en `full` (`install.profile` en
`~/.tycon/config.json`, o `TYCON_INSTALL_PROFILE`; sin elegir es `full`, y el perfil del equipo fija `full`): en `minimal`
sólo quedan los que dicen «minimal y full» —entre ellos el freno de comandos destructivos, `safety-guard-pre.sh`, que se
apaga sólo con su variable en `0`, y el portón de edición, `hook-pre-edit.js`—, y de los dos que nacen prendidos y son de `full` (`test-scope-guard-pre.sh`,
`telegram-zombie-sweep.sh`) sólo los que tengan su variable en `1`. Sale de
`scripts/setup/install-effects.json` (`profiles`), y una prueba cruza la columna con esa lista.

| Hook | Evento | Qué hace | ¿Bloquea? | Perfil | Interruptor |
|---|---|---|---|---|---|
| `integrations/clockify/scripts/on-prompt.js` | UserPromptSubmit | Detecta en el pedido que empieza o termina un trabajo y propone abrir o cerrar el timer de la herramienta de horas | No | minimal y full | con esa herramienta como herramienta de horas (`TYCON_TIME_TRACKING=none` lo saca) |
| `tycon-pipeline/scripts/on-prompt.js` | UserPromptSubmit | Reconoce el pedido de implementar una story y avisa si otra sesión trabaja en lo mismo | No | minimal y full | ninguno propio |
| `integrations/clockify/scripts/touch-activity.js` | PostToolUse | Anota la última actividad, para cerrar el timer de horas por inactividad | No | minimal y full | con esa herramienta como herramienta de horas (`TYCON_TIME_TRACKING=none` lo saca) |
| `integrations/solidtime/scripts/on-prompt.js` | UserPromptSubmit | Cierra en la herramienta de horas el registro que quedó quince minutos sin actividad, con el fin en la última actividad | No | minimal y full | con esa herramienta como herramienta de horas (`TYCON_TIME_TRACKING=none` lo saca) |
| `integrations/solidtime/scripts/on-activity.js` | PostToolUse | Anota la última actividad, para cerrar el registro de horas por inactividad | No | minimal y full | con esa herramienta como herramienta de horas (`TYCON_TIME_TRACKING=none` lo saca) |
| `integrations/instincts/scripts/instinct-observe.js` | PostToolUse | Graba de fondo una línea saneada por herramienta, con el repo y la organización del remoto, para encontrar lo que el equipo repite | No | minimal y full | integración de instintos (`TYCON_INSTINCTS=0`) |
| `tycon-pipeline/scripts/hook-post-edit.js` | PostToolUse (Edit\|Write) | Después de editar: registra la edición para el pipeline y el timer; al escribir una story, sus pasos de alta | No | minimal y full | ninguno propio |
| `tycon-pipeline/scripts/hook-pre-edit.js` | PreToolUse (Edit\|Write) | Antes de editar: el portón de carril (código sin pipeline ni ad-hoc declarado), el frontmatter de la definición de hecho, el orden de las pruebas (ATDD), la story escrita a mano y el choque entre sesiones | Sí: deniega la edición | minimal y full | `TYCON_STORY_GATE=off` (carril) · `TYCON_STORY_SKILL_GATE=off` (story a mano) |
| `tycon-pipeline/scripts/on-skill-invoke.js` | PostToolUse (Skill) | Deja constancia de que se invocó la skill que crea stories: es la evidencia que pide el freno de la story escrita a mano | No | minimal y full | `TYCON_STORY_SKILL_GATE=off` |
| `tycon-pipeline/scripts/on-pre-commit.js` | PreToolUse (Bash) | Antes de un `git commit`: frena el de una story sin la evidencia de ejecución que pide su definición de hecho | Sí: deniega el commit | full | ninguno propio |
| `push-phantom-ref-notice.js` | PreToolUse (Bash) | Apagado por defecto. Prendido: antes de subir cambios, avisa si nombran un archivo de código que no existe en el repo | No | full | `TYCON_PUSH_GHOST=1` lo prende |
| `pr-one-per-repo-guard.js` | PreToolUse (Bash) | Apagado de fábrica. Prendido, frena abrir un pull request en Azure DevOps si ese repo ya tiene uno abierto | Sí, sólo prendido | full | `TYCON_PR_ONE_PER_REPO=1` lo prende |
| `pr-auto-complete-guard.js` | PreToolUse (Bash) | Frena el pull request a `main` armado con `az` sin `--auto-complete true` y `--squash false` explícitos | Sí | full | `TYCON_PR_AUTO_COMPLETE_GUARD=0` · puntual: `TYCON_PR_BY_HAND=1` pegado al comando |
| `session-cap-guard.js` | PreToolUse (Bash) | Frena abrir una sesión de Claude de fondo, por cualquier camino, cuando la máquina ya está en el tope de sesiones trabajando; si no puede contarlas, frena igual. Dice el camino: `coordination.js open`, que espera turno | Sí | full | ninguno: el tope lo cambia una persona (`coordination.max_working`) |
| `coordination-fill-gate.js` | Stop | Sólo en la sesión coordinadora: con lugar, memoria libre (40 % o más) y una historia lista sin sesión de su proyecto, no deja cerrar el turno hasta que abra una sesión o anote por qué no; tres bloqueos seguidos y al cuarto deja cerrar y lo anota | Sí | full | ninguno: la salida es el motivo (`coordination.js keep-free`, vale 30 minutos) |
| `public-push-guard.js` | PreToolUse (Bash) | En un clon del arnés con un remoto público, frena el `gh` que publica un texto que no puede salir (un secreto, un correo, una ruta de máquina, un término de la lista privada) o que no se puede leer desde el comando | Sí | full | ninguno: de un freno falso se sale con una excepción con motivo en la lista privada |
| `tycon-pipeline/scripts/on-bash-write-gate.js` | PreToolUse (Bash\|PowerShell\|Monitor) | El portón de carril por la terminal: deniega escribir código con `sed -i`, heredoc, `tee` o `cp` sin pipeline ni ad-hoc declarado | Sí | full | `TYCON_STORY_GATE=off` |
| `tycon-pipeline/scripts/on-bash-write-after.js` | PreToolUse (Bash\|PowerShell\|Monitor y ediciones) | Saca la foto de las historias, las constancias y los marcadores antes de cada comando que puede escribir. Viene en el modo que anota y no frena; con el deshacer prendido (`TYCON_WRITE_AFTER_MODE=undo`), una sesión frenada porque no se pudo mirar corre sólo lecturas | Sólo con el deshacer | full | `TYCON_STORY_GATE=off` |
| `tycon-pipeline/scripts/on-bash-write-after.js` | PostToolUse (Bash\|PowerShell\|Monitor y ediciones) | Compara lo protegido con la foto y anota en `gates.log` lo que el comando escribió sin corresponder. Con el deshacer prendido lo deshace y avisa, y si no lo pudo mirar deja frenada la sesión | No | full | `TYCON_STORY_GATE=off` |
| `tycon-pipeline/scripts/on-bash-write-after.js` | PostToolUseFailure (Bash\|PowerShell\|Monitor y ediciones) | Lo mismo cuando el comando falla | No | full | `TYCON_STORY_GATE=off` |
| `tycon-pipeline/scripts/on-advisor-run.js` | PreToolUse (Task\|Agent) | Anota cada subagente lanzado: es lo que cuenta el pipeline para saber qué revisores corrieron | No | minimal y full | ninguno propio |
| `tycon-pipeline/scripts/on-advisor-cap.js` | PreToolUse (Task\|Agent) | Pasado el tope de vueltas de revisores, frena lanzar a mano un revisor que no está en la vuelta abierta: sería una vuelta más sin la firma del dueño | Sí | full | ninguno propio |
| `tycon-pipeline/scripts/on-advisor-run.js` | PostToolUse (Task\|Agent) | Ata cada revisor lanzado al agente que le dio la herramienta: si uno muere al arrancar y se relanza, el reporte del relanzado va a su salida | No | minimal y full | ninguno propio |
| `tycon-pipeline/scripts/on-advisor-done.js` | SubagentStop | Cuando termina un revisor, anota los críticos que reportó, leídos de sus propias palabras: el cierre de los hallazgos frena si el agente no los anotó todos | No | minimal y full | ninguno propio |
| `tycon-pipeline/scripts/on-stop-dod-gate.js` | Stop | Con el pipeline en modo autónomo, no deja cerrar el turno con un control de la definición de hecho en rojo | Sí, sólo en modo autónomo | full | ninguno propio (fuera del modo autónomo no hace nada) |
| `response-style-meter.js` | Stop | Mide la prosa del mensaje final del turno y deja el veredicto para el turno siguiente | No | full | `TYCON_RESPONSE_METER=0` |
| `response-style-notice.js` | UserPromptSubmit | Cobra el veredicto del medidor de estilo del turno anterior | No | full | `TYCON_RESPONSE_METER=0` |
| `wait-notice.js` | Stop | Apagado por defecto. Prendido: con una corrida activa, si nadie se movió en cinco minutos, avisa por Telegram que la corrida espera | No | full | `TYCON_WAIT_NOTICE=1` lo prende |
| `wait-notice.js` | PreToolUse (AskUserQuestion\|ExitPlanMode\|mcp__spokenly__ask_user_dictation) | Apagado por defecto. Prendido: una pregunta a la persona abre la espera del aviso | No | full | `TYCON_WAIT_NOTICE=1` lo prende |
| `wait-notice.js` | PostToolUse (AskUserQuestion\|ExitPlanMode\|mcp__spokenly__ask_user_dictation) | Apagado por defecto. Prendido: la respuesta cierra la espera del aviso | No | full | `TYCON_WAIT_NOTICE=1` lo prende |
| `wait-notice.js` | UserPromptSubmit | Apagado por defecto. Prendido: la persona escribió: la espera del aviso se cierra | No | full | `TYCON_WAIT_NOTICE=1` lo prende |
| `background-question-guard.js` | PreToolUse (AskUserQuestion\|mcp__spokenly__ask_user_dictation\|SendMessage) | Una sesión de fondo que abrió la coordinadora no le pregunta a la persona, y sólo la coordinadora le escribe: con la coordinadora confirmada y viva, niega y dice qué mandarle a ella | Sí | full | `TYCON_BG_QUESTION_GUARD=0` |
| `owner-approval-record.js` | UserPromptSubmit | Anota el «aprobado» que escribe la persona, para que una firma pendiente lo use sin terminal, una vez | No | minimal y full | `TYCON_OWNER_APPROVALS=0` |
| `owner-approval-record.js` | PostToolUse (AskUserQuestion) | Anota el click de la persona en el cuadro de opciones, para que una firma pendiente lo use sin terminal, una vez | No | minimal y full | `TYCON_OWNER_APPROVALS=0` |
| `owner-approval-record.js` | PostToolUseFailure (Bash, PowerShell) | Si el comando que gastó un click no llegó a correr (no existe o no tiene permiso), el click vuelve a valer para ese mismo comando, una vez | No | minimal y full | `TYCON_OWNER_APPROVALS=0` |
| `context-size-notice.js` | UserPromptSubmit | Cuando la sesión pasa el umbral de tokens (300 mil), le pide al agente que recomiende `/clear` o una sesión nueva al terminar el paso; otra vez cada 100 mil más | No | full | `TYCON_CONTEXT_NOTICE=0` |
| `context-size-notice.js` | SessionStart | Después de `/clear` o de compactar, el aviso de contexto vuelve a cero | No | full | `TYCON_CONTEXT_NOTICE=0` |
| `wait-notice.js` | Notification (permission_prompt) | Apagado por defecto. Prendido: un pedido de permiso abre la espera del aviso | No | full | `TYCON_WAIT_NOTICE=1` lo prende |
| `wait-notice.js` | SessionEnd | Apagado por defecto. Prendido: la sesión se cerró: su espera se cierra sin avisar | No | full | `TYCON_WAIT_NOTICE=1` lo prende |
| `session-state.js` | SessionStart | Anota el estado de la sesión para /office: su nombre, su proceso y su paso | No | full | `TYCON_SESSION_STATE=0` |
| `session-state.js` | Notification (permission_prompt) | Un pedido de permiso: la sesión espera «un permiso» | No | full | `TYCON_SESSION_STATE=0` |
| `session-state.js` | PermissionRequest (Bash\|PowerShell\|Edit\|Write\|MultiEdit\|NotebookEdit\|Read\|Glob\|Grep\|WebFetch\|WebSearch\|mcp__.*) | Un pedido de permiso, en el momento: anota la herramienta y qué pide, para que la coordinadora se entere con `owner-wait` | No | full | `TYCON_SESSION_STATE=0` |
| `permission-relay.js` | PermissionRequest (Bash\|PowerShell\|Edit\|Write\|NotebookEdit\|WebFetch) | Con una coordinadora confirmada y viva, su `owner-wait` y la lista encendida, el permiso de una sesión de fondo en modo normal le llega a la persona como cuadro en la pestaña de la coordinadora, con el pedido entero; su click lo deja correr una vez y su «No» lo niega. Sin respuesta en `coordination.permission_wait_minutes` (10), o ante cualquier duda, vuelve la ventana de siempre | No | full | `TYCON_PERMISSION_RELAY=0` |
| `agile-pass-turn.js` | PreToolUse (Agent\|Task\|Workflow) | Con una coordinadora designada y viva, una sesión sin el pipeline que lanza un pase adversarial (todo Workflow, o un Agent que se dice adversarial) sin el «arrancá» ni una reserva para ella queda frenada, con quién tiene el turno de tarea pesada y cómo pedirlo; queda anotado en gates.log. Un error al leer el turno no frena | Sí | full | `TYCON_AGILE_PASS_TURN=0` |
| `session-state.js` | PreToolUse (AskUserQuestion\|ExitPlanMode\|mcp__spokenly__ask_user_dictation) | Una pregunta a la persona: la sesión espera «una respuesta» | No | full | `TYCON_SESSION_STATE=0` |
| `session-state.js` | PostToolUse | Terminó el uso de una herramienta: la espera de un permiso se cierra | No | full | `TYCON_SESSION_STATE=0` |
| `session-state.js` | PostToolUseFailure | Una herramienta falló (un comando aprobado que salió distinto de 0): la espera de un permiso también se cierra | No | full | `TYCON_SESSION_STATE=0` |
| `session-state.js` | UserPromptSubmit | La persona escribió: la espera se cierra | No | full | `TYCON_SESSION_STATE=0` |
| `session-state.js` | Stop | El turno se cerró: la espera se cierra | No | full | `TYCON_SESSION_STATE=0` |
| `session-state.js` | SessionEnd | La sesión se cerró: su archivo de estado se borra | No | full | `TYCON_SESSION_STATE=0` |
| `blocking-meter.js` | Stop | Mide la herramienta bloqueante más larga del turno y los mensajes que quedaron esperando | No | full | `TYCON_BLOCKING_METER=0` |
| `blocking-notice.js` | UserPromptSubmit | Cobra el veredicto del medidor de bloqueo del turno anterior | No | full | `TYCON_BLOCKING_METER=0` |
| `coordination-notice.js` | UserPromptSubmit | Sólo en la sesión coordinadora: avisa una vez cuando la máquina llega al tope de sesiones trabajando, lo pasa o cambia cuántas trabajan, y una vez por día de las firmas que esperan hace más de un día | No | full | `TYCON_COORDINATION_NOTICE=0` |
| `coordination-notice.js` | SessionStart | Después de compactar o de limpiar la conversación, le pide a la sesión coordinadora que lea sus reglas otra vez; si limpiarla le quitó la designación, le dice cómo recuperarla | No | full | `TYCON_COORDINATION_NOTICE=0` |
| `why-blocked-notice.js` | UserPromptSubmit | Cuando preguntás por qué te frenó el arnés, le pasa al asistente el último freno de la sesión para que te lo explique en llano | No | full | `TYCON_WHY_BLOCKED_NOTICE=0` |
| `large-read-meter.js` | Stop | Mide cuánto se leyó de un solo archivo en el turno; anota y no avisa | No | full | `TYCON_READ_METER=0` |
| `pipeline-cut-notice.js` | SessionStart | Tras un corte de sesión del pipeline (`marker.js cut`, con `pipeline.cut_session` en `on`), le dice a la sesión nueva qué ejecución adoptar, qué releer y lo que pidió el dueño | No | full | `TYCON_PIPELINE_CUT_NOTICE=0` |
| `branch-guard-notice.js` | SessionStart | Avisa si el clon del arnés o el de las skills no está en `main`, o está atrasado; con `paths.maintainers`, pone al día de fondo el clon de mantenimiento (sólo en full) | No | minimal y full | `TYCON_BRANCH_GUARD=0` · `TYCON_MAINTAINERS_SYNC=0` |
| `deprecated-session-notice.js` | SessionStart | Si el repo declara código deprecado (`deprecated` en `.tycon/advisors.yaml`), le da al modelo la lista y la regla; una vez por día avisa las entradas que ya no apuntan a nada o pasaron su fecha | No | full | — (sin la clave, calla) |
| `retro-pending.js` | PostToolUse (Bash) | Anota cada `git push` a `main` de un repo bajo el arnés | No | full | `TYCON_RETRO_PENDING=0` |
| `retro-pending.js` | Stop | No deja cerrar el turno si un merge a `main` no tiene su archivo de métricas (tope: tres veces seguidas) | Sí | full | `TYCON_RETRO_PENDING=0` |
| `retro-pending.js` | SessionStart | Lista los merges a `main` que no tienen su archivo de métricas | No | full | `TYCON_RETRO_PENDING=0` |
| `retro-staleness-notice.js` | SessionStart | Avisa si el capturador de retrospectivas lleva más de siete días sin correr | No | minimal y full | `TYCON_RETRO_STALENESS=0`; integración de los nocturnos (`TYCON_NIGHTLY=0`) |
| `integrations/instincts/scripts/instincts-notice.js` | SessionStart | Dice una vez qué graba la grabadora de instintos, adónde sube y cómo bajarse; o que las variables viejas ya no la prenden | No | full | `TYCON_INSTINCTS=0` |
| `bench-notice.js` | SessionStart | Avisa si la última corrida del banco de controles dejó rojos | No | full | `TYCON_BENCH_NOTICE=0` |
| `dependencies-notice.js` | SessionStart | Dice si corrió la revisión nocturna de dependencias y qué encontró | No | minimal y full | `TYCON_DEPS_NOTICE=0`; integración de los nocturnos (`TYCON_NIGHTLY=0`) |
| `dashboard-notice.js` | SessionStart | Dice de cuándo es el tablero del arnés publicado y si está completo | No | minimal y full | `TYCON_DASHBOARD_NOTICE=0`; integración de los nocturnos (`TYCON_NIGHTLY=0`) |
| `owner-email-notice.js` | SessionStart | Dice una vez que la máquina informa al equipo el correo global de git, y cómo verlo o cambiarlo; otra vez sólo si cambia | No | minimal y full | `TYCON_OWNER_EMAIL_NOTICE=0`; integración del buzón (`TYCON_MAILBOX=0`) |
| `unclosed-runs-notice.js` | SessionStart | Dice una vez por día si alguna corrida del pipeline quedó sin cerrar, de qué stories y qué hacer; esas corridas se suben marcadas | No | minimal y full | `TYCON_UNCLOSED_NOTICE=0`; integración del buzón (`TYCON_MAILBOX=0`) |
| `production-notice.js` | SessionStart | Regenera el índice de servidores de producción declarados y, en las máquinas autorizadas, avisa si el freno de producción falta | No | full | `TYCON_PRODUCTION_NOTICE=0` |
| `hook-failures-notice.js` | SessionStart | Avisa qué controles del arnés fallaron en las últimas 24 horas, con cuántas veces dejaron pasar y cuántas frenaron; calla sin fallas | No | full | — (sin fallas, calla; nunca frena) |
| `guard-update-notice.js` | SessionStart | En las máquinas con el freno de producción, compara el permiso de actualizarlo sin contraseña con lo que eligió la organización y da el comando para corregirlo | No | full | `TYCON_GUARD_UPDATE_NOTICE=0` |
| `guard-auto-update.js` | SessionStart | En las máquinas con el freno de producción y el permiso de actualizarlo sin contraseña, si la organización eligió que se actualice solo y quedó viejo, lanza la actualización de fondo; no reintenta una versión que ya falló | No | full | `TYCON_GUARD_AUTO_UPDATE=0` |
| `lane-llm-notice.js` | SessionStart | Cuenta los arreglos rápidos de los últimos 7 días y cómo se firmaron, si hubo alguno nuevo | No | full | `TYCON_LANE_LLM_NOTICE=0` |
| `engram-auto-upgrade.js` | SessionEnd | Si engram está atrasado respecto de la versión que fija el arnés, lo actualiza de fondo con respaldo y conteo de la memoria cuando no queda ninguna sesión de Claude Code ni de Codex abierta; un intento por día | No | minimal y full | `TYCON_ENGRAM_AUTO_UPGRADE=0`; integración engram (`TYCON_ENGRAM=0`) |
| `engram-drift-notice.js` | SessionStart | Revisa la memoria de engram una vez por día: proyectos sin nombre fijo, memoria repartida, observaciones sin exportar. Y, una vez, lo que falta después de que engram se actualizó solo (`engram setup claude-code`, jq) | No | minimal y full | `TYCON_ENGRAM_DRIFT=0` (sólo la revisión diaria); integración engram (`TYCON_ENGRAM=0`) |
| `unpushed-work-notice.js` | SessionStart | Avisa las ramas del repo y de su grupo con commits que no están en el remoto | No | full | `TYCON_UNPUSHED_NOTICE=0` |
| `dev-behind-main-notice.js` | SessionStart | En un repo de producto del equipo, avisa si a `dev` le faltan commits de `main` o tiene trabajo trabado hace una semana | No | full | `TYCON_DEV_BEHIND_NOTICE=0` |
| `finished-open-notice.js` | SessionStart | Avisa las ejecuciones que terminaron todos sus pasos y siguen abiertas, y los caminos cortos con su pedido abierto o ya en main, con cómo se cierra cada uno; no cierra nada | No | full | `TYCON_FINISHED_OPEN_NOTICE=0` |
| `stuck-pr-notice.js` | SessionStart | En un repo del arnés, avisa qué pedidos con auto-completar llevan más de una hora en choque o sin entrar | No | full | `TYCON_STUCK_PR_NOTICE=0` |
| `shadow-notice.js` | SessionStart | Avisa qué reglas en sombra vencieron o vencen en 3 días o menos, con lo que habrían frenado y quién decide | No | full | `TYCON_SHADOW_NOTICE=0` |
| `pending-outside-notice.js` | SessionStart | Avisa si un commit escribió una deuda o una propuesta de guía en `tasks/todo.md` o en la lista de propuestas, que quedaron congelados, en vez de anotarla por la puerta de los pendientes | No | full | `TYCON_PENDING_OUTSIDE_NOTICE=0` |
| `extension-notices.js` | SessionStart | Dice los avisos de los paquetes activos (su `notices.json`) que aplican en el repo de la sesión, una vez por sesión | No | minimal y full | `TYCON_EXTENSION_NOTICES=0` |
| `extension-notices.js` | PostToolUse | Después del primer comando de una plataforma que la organización eligió (su CLI), le da al asistente las reglas de ese conector (su `notices.json`), una vez por sesión | No | minimal y full | `TYCON_EXTENSION_NOTICES=0` |
| `extension-notices.js` | PostToolUseFailure | Lo mismo cuando ese primer comando falló (Claude Code avisa el comando fallado con este evento) | No | minimal y full | `TYCON_EXTENSION_NOTICES=0` |
| `unpushed-work-notice.js` | PostToolUse (Bash) | Anota los repos donde se commiteó y, al subir a `main`, avisa si un repo hermano tiene trabajo sólo local | No | full | `TYCON_UNPUSHED_NOTICE=0` |
| `unpushed-work-notice.js` | Stop | Si la sesión commiteó y quedó algo sin subir, frena el cierre una vez por repo y rama | Sí, una vez | full | `TYCON_UNPUSHED_NOTICE=0` |
| `office-link-start.js` | SessionStart | Con la dirección del sitio en el perfil, pide el alta de la máquina en la oficina del sitio y lanza el proceso que le manda la foto | No | full | `TYCON_OFFICE_LINK=0` |
| `office-message-rule.js` | SessionStart | Le dice a la sesión qué es un mensaje que la persona le escribe desde `/office`, cómo lo comprueba y que nunca firma | No | full | `TYCON_OFFICE_MESSAGES=0` |
| `office-inbox-watch.js` | SessionStart | De fondo: espera los mensajes que la persona le escribe a esta sesión desde `/office` y la despierta con ellos | No | full | `TYCON_OFFICE_MESSAGES=0` |
| `office-inbox-watch.js` | Stop | Al cerrar cada turno vuelve a armar el vigilante de los mensajes de `/office`, si el anterior ya entregó o se fue | No | full | `TYCON_OFFICE_MESSAGES=0` |
| `coordination-tasks-watch.js` | SessionStart | De fondo, sólo en la coordinadora con un archivo de tareas declarado (`coordination.js watch-tasks`): la despierta cuando ese archivo aparece o cambia | No | full | `TYCON_TASKS_WATCH=0` |
| `coordination-tasks-watch.js` | Stop | Al cerrar cada turno de la coordinadora vuelve a armar el vigilante de su archivo de tareas | No | full | `TYCON_TASKS_WATCH=0` |
| `provider-retry.js` | StopFailure | De fondo: cuando el proveedor corta el turno (sobrecarga, error del servidor, límite de pedidos), espera 1, 2, 4 y 8 minutos y despierta a la sesión para que siga; al quinto corte seguido se calla | No | full | `TYCON_PROVIDER_RETRY=0` |
| `office-link-start.js` | UserPromptSubmit | Mientras se trabaja, a lo sumo cada 30 min, pone al día la capa del equipo sin cambiar la versión y, si trae la dirección del sitio, enlaza la oficina sin abrir sesión | No | full | `TYCON_TEAM_REFRESH=0` |
| `worktree-sweep.js` | SessionStart | Una vez por día borra las carpetas de trabajo (worktrees) limpias y ya mergeadas, con su rama; las que tienen trabajo sólo las nombra | No | full | `TYCON_WORKTREE_SWEEP=0` |
| `temp-sweep.js` | SessionStart | Una vez por día borra de las carpetas temporales lo que dejaron las pruebas y las sesiones y nadie usa hace 24 horas; lo que está en uso o es de otra aplicación no lo toca | No | full | `TYCON_TEMP_SWEEP=0` |
| `bmad-notice.js` | SessionStart | Avisa si BMAD quedó fuera de la versión que reparte el arnés: el respaldo de la limpieza de BMAD 6 en el repo, una carpeta real `bmad*` donde el arnés pone un enlace, o BMAD en el registro del instalador de skills; nunca frena ni borra | No | full | `TYCON_BMAD_NOTICE=0` |
| `disk-notice.js` | SessionStart | Con el disco libre por debajo del umbral (15 %), dice cuánto queda y las cinco cosas conocidas que más ocupan, con el comando que limpia cada una; nunca corre esos comandos | No | full | `TYCON_DISK_NOTICE=0` |
| `missing-path-notice.js` | PostToolUse (Bash) | Apagado por defecto. Prendido: avisa cuando un comando de lectura nombró una ruta que no existe | No | full | `TYCON_MISSING_PATH_NOTICE=1` lo prende |
| `deprecated-read-notice.js` | PostToolUse (Read, Bash) | Apagado por defecto. Prendido: al leer un archivo deprecado, le recuerda al modelo el motivo y que no lo copie | No | full | `TYCON_DEPRECATED_READ_NOTICE=1` lo prende |
| `cover-secrets.js` | PostToolUse (Bash, Read, Grep) | Tapa los valores reales de los secretos de la máquina en lo que devuelven las herramientas | No | minimal y full | `TYCON_COVER_SECRETS=0` |
| `failed-query-notice.js` | PostToolUse (Bash) | Apagado por defecto. Prendido: avisa cuando una consulta a un servicio volvió vacía con el código de salida tapado | No | full | `TYCON_FAILED_QUERY_NOTICE=1` lo prende |
| `rebuild-before-verify.js` | PostToolUse (Edit\|Write, Bash) | Marca el frontend como «sucio» al editar un componente y lo limpia al correr el build de desarrollo que declara el repo | No | full | `TYCON_REBUILD_VERIFY=0` |
| `rebuild-before-verify.js` | UserPromptSubmit | Con el frontend sucio, recuerda correr el build antes de pedir una verificación visual | No | full | `TYCON_REBUILD_VERIFY=0` |
| `artifact-archive.js` | PostToolUse (Artifact) | Al publicar un artefacto, copia su fuente a la carpeta artifacts del repo, sin commitear | No | full | `TYCON_ARTIFACT_ARCHIVE=0` |
| `safety-guard-pre.sh` | PreToolUse (Bash) | Freno de mano: bloquea comandos destructivos o riesgosos (`rm -rf /`, `git push --force` a `main`, `curl \| bash`, `DROP DATABASE`, leer `.env` o `.ssh`…) | Sí | minimal y full | `TYCON_SAFETY_GUARD=0` · para un comando: la emergencia, que la persona firma en su terminal (`harness.js sign emergency`) |
| `test-scope-guard-pre.sh` | PreToolUse (Bash) | Bloquea correr pruebas sin filtro (`npm test`, `vitest run` o `dotnet test` pelados) | Sí | full | `TYCON_TEST_SCOPE_GUARD=0` · la suite completa a propósito: `TYCON_FULL_SUITE=1` pegado al comando |
| `engram-pre-commit.sh` | PreToolUse (Bash) | En un `git commit` de un repo con su archivo .engram-project, exporta la memoria y la suma al commit; frena si el commit pierde una entrada del índice de memoria | Sí, por el índice | minimal y full | `TYCON_ENGRAM_HOOK=0` · sólo el freno del índice: `TYCON_ENGRAM_MANIFEST_GUARD=0`; integración engram (`TYCON_ENGRAM=0`) |
| `telegram-zombie-sweep.sh` | SessionStart | Sólo en máquinas con el plugin oficial de Telegram: cierra sus lanzadores huérfanos | No | full | `TYCON_TG_ZOMBIE_SWEEP=0` |
| `session-collision-guard.js` | PreToolUse (Bash) | Apagado por defecto. Prendido, frena tocar git si otra sesión viva trabaja sobre el mismo checkout | Sí | minimal y full | `TYCON_SESSION_GUARD=1` lo prende |
| `session-collision-guard.js` | SessionStart | Avisa al abrir una sesión donde ya hay otra viva (también si sólo se mueve un subagente suyo o tiene su ejecución abierta) y le pide al agente que se lo diga a la persona | No | minimal y full | `TYCON_SESSION_GUARD=0` lo calla |

### 5. Verificar

Abrí una sesión nueva de Claude Code en cualquier proyecto y pedile:

> "¿Qué guías del arnés conocés?"

Debería responder mencionando varias de las guías listadas en el índice, `INDEX.md` (`story-format.md`, `engram-workflow.md`, `advisor-rules-catalog.md`, etc.).

Después pedile:

> "¿Qué revisores del arnés tenés disponibles?"

Debería mencionar los advisors **Core** (los que corren en el pipeline post-implementación). La **lista canónica** vive en `guides/advisor-rules-catalog.md` y en el Step 5 de `tycon-pipeline` — NO hardcodear un número acá (drifteó históricamente). El set Core incluye: `tycon-story-validator`, `tycon-plugin-{dotnet|react|nextjs}-conventions` (según stack), `tycon-plugin-tests-coverage`, `tycon-plugin-security-basics`, `tycon-ac-coverage-checker`, `tycon-spec-first-checker`, `tycon-deferral-tracker`, `tycon-dod-runtime-checker`, `tycon-retrospective-capturer`.

Y advisors **condicionales** (se invocan solo si su trigger se cumple): `signalr-hub-reviewer`, `signalr-client-reviewer`, `migration-impact-analyzer`, `http-resilience-reviewer`, `worker-lifecycle-reviewer`, `multi-tenant-isolation-reviewer`, `drizzle-migration-reviewer`, `nextjs-app-router-security`, `llm-cost-reviewer`, `auth-session-reviewer`, **`tycon-feature-wiring-checker`** (específico de un stack: React 18 + Zustand + .NET 9 Minimal API sobre un framework de plugins — detecta "código done, feature dead": componentes exportados sin mount, store actions sin callsites, hooks side-effect sin invocación, keyboard handlers sin user action, endpoints sin caller frontend; por qué: advisors, builds y tests en verde no prueban que la función esté conectada), **`tycon-sibling-pattern-reviewer`** (diff toca `.cs` de un plugin del framework — verifica que la story de backend nazca anclada a un patrón verificado en los plugins hermanos y detecta reinvención de patrones de framework ya resueltos; reglas `XPAT-C1..C3` / `XPAT-W1..W2`; por qué: sin verificación cross-proyecto, una story puede escribirse y validarse con un fix opuesto al patrón real de los plugins hermanos), **`tycon-e2e-realness-checker`** (diff toca `**/tests/e2e/*.spec.ts` Playwright — detecta E2E "verdes" pero que NO ejercen el flujo real: API-only stubs sin clicks UI, `page.route().fulfill()` mockeando endpoints de negocio, dev seams sin asserts visuales del DOM; reglas `REAL-C1..C3` / `REAL-W1..W2` con opt-out `// @realness-exempt: <razón>`; integrado con `tycon-dod-runtime-checker` via nueva regla `DODRT-C4` que cross-checkea cada E2E declarado en `pipelines.X.tests_done` del frontmatter y BLOQUEA `status→done` si algún spec falla realness; por qué: un E2E puede dar "PASS" siendo sólo un API contract check con `page.route()` mockeando todo el backend, sin que ningún otro advisor lo detecte).

Si alguno falla, revisá:
- Path absoluto del `@import` en tu `~/.claude/CLAUDE.md` (paso 2)
- Los enlaces `~/.claude/skills` y `~/.claude/agents` (paso 3): `harness.js doctor` dice si falta alguno
- La actualización (paso 4): `harness.js version` muestra la versión instalada y el canal; `harness.js doctor` dice si
  algo quedó mal

Para trabajar con una coordinadora, el paso guiado dice qué le falta a la máquina, de a una y con su comando (las
carpetas principales que aprobar, el freno de producción, la confirmación de la coordinadora). Sólo lee:

```bash
node ~/.tycon/harness/scripts/tools/prepare-machine.js --repo <repo> [--repo <otro repo>]
```

### 6. Cómo llegan las actualizaciones

La versión bajada vive en `~/.tycon/harness` (`~/.claude/tycon-harness` es un enlace a esa carpeta). No es un clon: no
hay `git pull` que hacer. Al arrancar cada sesión, el arnés mira si su canal tiene una versión nueva. Qué hace con ella
depende de la política, `update.apply`:

- **`ask`** (la de fábrica): deja un aviso en la sesión y no toca nada; mira como mucho una vez cada 6 horas. La versión
  nueva se aplica a mano, desde una terminal: `npx @tyconsa/harness@latest` (la misma línea que instala; con el arnés
  instalado, pregunta «¿Actualizo?» y actualiza).
- **`auto`**: la instala sola al arrancar la sesión.

La política se fija con `update.apply` en `~/.tycon/config.json` o con la variable `TYCON_UPDATE_APPLY`; `TYCON_UPDATE=0`
apaga la consulta. Si el perfil del equipo fija `update.apply: auto`, manda el perfil: ni la máquina, ni la variable, ni
`TYCON_UPDATE=0` lo cambian, y `doctor` dice qué valor no se usó. `harness.js update --check` dice si hay una versión
nueva sin aplicarla.

La versión anterior queda guardada en `~/.tycon/previous`. Si la nueva no pasa la comprobación de salud, el arnés vuelve
solo a la anterior; para volver a mano, `harness.js rollback` (sin bajar nada). Después de volver atrás, el arnés deja
de actualizarse solo hasta que lo sueltes con `harness.js rollback --release`.

En el modo desarrollador (el enlace apunta a tu clon) actualizar es tuyo: el arnés no toca el git de ese clon.

**No hace falta tocar tu CLAUDE.md personal nunca más.** Las actualizaciones llegan solas o con `update --yes`.

---

## Setup opcional (cada dev decide si lo activa)

Estos pasos no son obligatorios para usar el flujo estándar del arnés, pero son útiles si los necesitás.

### MCP de la herramienta de horas — registro conversacional

Si registrás horas con una herramienta que trae su propio MCP, podés instalarlo para que Claude (en cualquier proyecto) consulte y cargue horas. El instalador (`integrations/clockify/scripts/install-mcp.sh` o `.ps1`), el paso a paso y el troubleshooting viven en `guides/integrations/clockify-mcp.md`.

### CodeGraph MCP — índice de código para los agentes

CodeGraph indexa el codebase (tree-sitter → SQLite local) y lo expone como MCP server, para que los agentes consulten símbolos / call graph / dependencias en vez de escanear archivos con `grep` — menos tokens, menos tool calls.

**macOS / Linux:**

```bash
bash ~/.claude/tycon-harness/scripts/setup/install-codegraph.sh /ruta/al/repo
```

**Windows (PowerShell):**

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.claude\tycon-harness\scripts\setup\install-codegraph.ps1" C:\ruta\al\repo
```

El script instala el CLI `codegraph`, autodetecta si el target es un repo suelto o un contenedor con subproyectos, indexa cada repo y lo registra como MCP server (machine-local, no se commitea). El índice `.codegraph/` se gitignora solo.

**Se corre una sola vez por máquina.** Además del setup del repo indicado, instala un hook `SessionStart` que de ahí en adelante auto-configura CodeGraph en cualquier *otro* repo que abras — no hay que volver a correr nada. Para optar por no usar el hook: `--no-auto` (`-NoAuto` en Windows).

Que los agentes usen CodeGraph *por defecto* ya está cubierto: la sección "Regla siempre activa — CodeGraph" del índice (`INDEX.md`) se carga en toda sesión (self-gating — solo aplica a repos con `.codegraph/`).

Detalles, modo automático y troubleshooting: `guides/integrations/codegraph-mcp.md`.

---

### Lado Codex — el MISMO arnés bajo el asistente de OpenAI

El arnés corre igual en Claude Code y en Codex: Claude Code es el CANÓNICO (el markdown manda) y
Codex consume una traducción automática — advisors, hooks, servidores MCP, skills y el archivo de
reglas se despliegan y se mantienen solos. Migración completa y verificada (2026-08): tres
corridas doradas punta a punta con paridad medida por regla objetivo.

**Requisitos**: `codex` en el PATH y logueado (`codex login`).

**Activar (una vez)**:

```bash
# 1. La llave de opt-in, persistente (sin ella NADA del lado Codex se instala ni se mantiene):
echo 'export TYCON_CODEX=1' >> ~/.zshrc && source ~/.zshrc

# 2. Desplegar ahora (después se mantiene solo en cada arranque de sesión):
bash ~/.claude/tycon-harness/scripts/install-tycon-hooks.sh

# 3. Verificar:
node ~/.claude/tycon-harness/scripts/lib/harness-audit.js --parity
```

**El paso manual irreducible**: abrir una sesión interactiva de `codex`, correr `/hooks` y
APROBAR. Codex aprueba hooks POR HASH y lo exige interactivo por seguridad propia — sin esa
aprobación los hooks NO corren y no dan error. Se repite cuando el instalador avise "TRUST"
(significa que los hooks cambiaron).

**Secretos**: los servidores MCP bajo Codex leen sus secretos del AMBIENTE (el deployer jamás
los copia a archivos). Si falta un export (p. ej. el de la llave de una integración), el despliegue grita la
instrucción exacta en cada arranque hasta que esté. **En Mac, las apps gráficas** (el panel
de Codex en VSCode) no pasan por `~/.zshrc`: el instalador deja un LaunchAgent
(`ar.com.tycon.harness-env`) que en cada login publica la llave y los secretos MCP para ellas,
leyéndolos de `~/.claude.json` — sin copiarlos a ningún archivo nuevo (opt-out:
`TYCON_NO_GUI_ENV=1`). Al instalarse, macOS avisa "se agregaron elementos en segundo plano" —
es este agente; y VSCode hay que **reabrirlo entero** una vez para que vea las variables. En
**Windows** la vía equivalente son las variables de usuario del registro, permanentes y
visibles por las apps gráficas: el onboarding (PASO 7) deja así la llave y los secretos con
`[Environment]::SetEnvironmentVariable(..., 'User')` — un `$PROFILE` de PowerShell NO
alcanza (las apps gráficas tampoco lo leen). **Linux**: sin cubrir (asimetría declarada — no
hay devs Linux; si aparece uno, la vía es un `environment.d` de systemd).

**Un instalador por vez** (Mac/Linux): desde que el mantenimiento corre también desde el
arranque de Codex, dos sesiones abriéndose juntas lanzarían dos instaladores; un lock por
máquina deja correr uno solo (el otro se va en silencio) — sin eso la paridad medía a mitad de
escritura y daba un rojo transitorio en cada reinicio. **Asimetría declarada en Windows**: el
`.ps1` no tiene lock, y bajo Codex el hook de mantenimiento invoca al `.sh` vía Git Bash
mientras Claude corre el `.ps1` — dos instaladores distintos sin lock común. Se cierra en la
verificación F3 (máquina Windows real); hasta entonces, si un dev Windows ve un rojo de
paridad justo al reiniciar, es este caso: se cura solo en el arranque siguiente.

**El mapa de la máquina** — dónde vive cada pieza. Del lado Claude **nada se movió**: la
migración solo agregó piezas GENERADAS dentro de `~/.codex/` — que es el home de Codex: su
estado propio y lo tuyo quedan intactos (los despliegues son quirúrgicos). Lo que el arnés
escribió no se edita a mano: se edita el canónico, que lo re-pisa. Todo se mantiene solo:

| Pieza | Lado Claude (canónico) | Lado Codex (generado) | Lo despliega |
|---|---|---|---|
| Reglas globales | `~/.claude/CLAUDE.md` | `~/.codex/AGENTS.md` (espejo del global + su propia tabla de nombres) | `sync-claude-md-blocks.sh` |
| Reglas de proyecto | `CLAUDE.md` de cada repo | `AGENTS.md` puntero de una línea en el mismo repo ("leé CLAUDE.md") — sin copia; se commitea al repo | el instalador lo deposita si falta |
| 28 advisors | `~/.claude/agent-skills/agents/*.md` | `~/.codex/<name>.config.toml` (perfiles, `codex exec -p <name>`) **y** `~/.codex/agents/<name>.toml` (subagentes nativos) | `build/generate.js --deploy` |
| Los hooks del arnés | scripts reales en los repos del equipo (el arnés y `agent-skills`), registrados en `~/.claude/settings.json` | los MISMOS scripts, registrados en `~/.codex/hooks.json` (merge quirúrgico — lo tuyo queda intacto) | `build/deploy-codex-hooks.js` |
| Servidores MCP | el registro de TU máquina (`~/.claude.json`; los que vienen por plugin, de la tabla de equivalencias) | `[mcp_servers]` de `~/.codex/config.toml` + los `writable_roots` del sandbox (secretos jamás al archivo) | `build/deploy-codex-mcp.js` |
| ~160 skills (BMAD incluido) | `~/.claude/agent-skills/skills/` | `~/.codex/skills/*` → symlinks — BMAD se instala UNA vez, del lado Claude, SIEMPRE | `build/deploy-shared-skills.js` |
| Prohibir borrar la raíz o la carpeta personal entera | `permissions.deny` de `~/.claude/settings.json` | `~/.codex/rules/harness-deny.rules` (archivo propio: `default.rules` es tuyo) | `build/deploy-codex-rules.js` |

Las cinco filas `build/` las orquesta `build/deploy-codex-all.js` (lo invoca el instalador
en cada arranque, con huella digital: solo re-despliega si algo cambió); las reglas de
`AGENTS.md` las escribe `scripts/setup/agents-md-blocks.js` desde los bloques del arnés, entre sus
marcas (lo que vos escribís fuera de las marcas no se toca). Y el mantenimiento corre desde el
arranque de **cualquiera de las dos herramientas**: en Codex, su hook de arranque
(`harness-startup.js`) corre la misma copia fija que la línea de arranque de Claude Code y
actualiza el arnés — un dev puede usar Codex como principal, o solo. Y todo lo audita
`harness-audit.js --parity`, que corre solo en cada arranque — el rojo te lo grita el
arranque siguiente.

Dos gotchas: (a) si el instalador imprime "TRUST", re-aprobar con `/hooks`; (b) `--parity` con
rojos te dice exactamente qué y cómo — un rojo que no entiendas se consulta, no se silencia.
Asimetrías declaradas: `guides/maintaining/codex-divergence-inventory.md`.


## Mantenimiento (para el que mantiene el repo)

### Agregar una guía nueva

1. Crear el archivo `.md` en `guides/` con contenido en español y ejemplos copy-pasteables.
2. Agregar la sección `## guides/nueva-guia.md` en **`guides/harness-pieces.md`** —que es el índice
   de las piezas—, con la línea en cursiva de sus rutas y el detalle: por qué existe,
   cómo se midió, su red de pruebas. El caso con nombre va al registro de incidentes, no a la guía. 🔴 **El índice (`INDEX.md`) ya no lista piezas**: se importa ENTERO en
   cada sesión y en cada subagente y tiene techo en bytes (`claude-md-blocks/budget.json` →
   `imported`); agregarle una ficha es volver a inflar lo que se podó. Si el índice
   enlaza una sección de la guía, el ancla es el nombre de la sección en minúsculas, sin los caracteres
   que no sean letra, dígito, espacio, `-` o `_`, y con los espacios en `-`; un enlace sin destino
   frena el commit.
3. Agregar **una fila** en la tabla "Cuándo leer cada guía":
   ```markdown
   | Trabajando en X | `@guides/nueva-guia.md` |
   ```
4. Commit + push.

Los devs reciben la guía con la próxima actualización del arnés (sola, o con `npx @tyconsa/harness@latest`). Nadie toca su
CLAUDE.md personal.

### Modificar una guía existente

1. Editá el archivo.
2. Commit descriptivo (`docs: aclarar regla X en engram-workflow`).
3. Push.

Si el cambio es mayor (ej: cambio de formato, regla nueva que cambia comportamiento), considerá:
- Anotar en la sección `## Changelog` de la guía (si tiene una).
- Mencionarlo en un mensaje de Slack/Teams para que el equipo sepa.

### Descontinuar una guía

1. Remover el archivo.
2. Remover las referencias: la fila de la tabla «Cuándo leer cada guía» y su sección de
   `guides/harness-pieces.md` (si el índice la enlazaba, sacar también el enlace: uno sin destino
   frena el commit).
3. Commit: `docs: descontinuar <guía> (motivo)`.

### Agregar una skill team-wide (propia del equipo o encontrada en internet)

Las **skills** viven en este mismo repo, en su carpeta `skills/` (los revisores, en `agents/`):


- **Path local:** la carpeta de skills de tu clon, `~/.claude/tycon-harness/skills/`
- **Cómo las descubre Claude Code:** escanea `~/.claude/skills/` (el enlace que deja el instalador, paso 3) al iniciar sesión.

**Una skill encontrada en internet NO se copia al repo: se declara.** Lo ajeno se referencia, no se copia:
va una entrada en el manifiesto de terceros del arnés, `scripts/publishing/third-party-skills.json` (sección
`third_party`), con su `origin` (URL del repo), el `commit` exacto (40 hexadecimales: nunca una rama ni un tag), el
`path` dentro del origen, el `tree` (el hash de árbol que tiene que quedar: `git rev-parse <commit>:<path>` en un clon
del origen), `omit` si sobra algo, su licencia con de dónde se leyó, `install: download` y el porqué. El paso del
instalador la pone en cada máquina en el próximo arranque —verificada por árbol, sin pisar nada— y el pre-commit del
repo frena si alguien la copia al árbol sin declararla. El detalle: `guides/maintaining/mirror-publishing.md` §«Las skills
de terceros». Lo que sigue es para una skill **del equipo**.

**Flujo para agregar una skill nueva del equipo:**

Se hace en una copia de trabajo del repo del arnés, nunca en el arnés instalado (`~/.tycon/harness` y sus enlaces de
`~/.claude`): la próxima actualización lo reemplaza entero, y el agente no lo puede escribir.

1. Crear la carpeta de la skill con el skill `/skill-creator`:
   ```bash
   mkdir -p <copia de trabajo del arnés>/skills/mi-skill
   # crear SKILL.md y los archivos necesarios adentro
   ```
2. Validar que `SKILL.md` tenga frontmatter `name` + `description` — sin esto Claude Code no la ve. Si su nombre no
   entra en un glob de `own` del manifiesto de terceros (`skills/tycon-*`, …), se suma ahí: el pre-commit del
   repo frena toda carpeta que no esté declarada en ningún universo.
3. Commit + push:
   ```bash
   cd <copia de trabajo del arnés>
   git add skills/mi-skill
   git commit -m "feat(skills): add mi-skill — <descripción breve + fuente si aplica>"
   git push
   ```
4. Reiniciar la sesión de Claude Code (las skills se descubren al arranque).

**Cómo la reciben los otros devs:**

La línea de arranque (paso 4 de instalación) trae la versión nueva del repo en cada sesión nueva. **Nadie tiene que acordarse de nada** — la skill aparece disponible la próxima vez que abren Claude Code.

**Eliminar una skill:**

```bash
cd <copia de trabajo del arnés>
git rm -r skills/skill-a-eliminar
git commit -m "chore(skills): remove skill-a-eliminar (motivo)"
git push
```

**Qué NO va en `skills/`:**

- Skills de BMAD (`bmad-*`, `gds-*`, `wds-*`, `cis-*`, `tea-*`) — esas las genera el installer del repo BMAD, no se tocan a mano.
- Guías / documentos de referencia — van en `guides/`.

### Reglas de contenido

- **Los tres "Claude"** (multi-modelo): la herramienta canónica se nombra (Claude Code), el
  actor de runtime y el modelo son genéricos ("el agente"/"el modelo" — también en cópulas:
  "Claude es un…"), las primitivas son de quien son. Criterio completo y disparador:
  [guides/maintaining/three-claude-criterion.md](guides/maintaining/three-claude-criterion.md).
- **Español** (idioma default del equipo).
- **Copy-pasteable**: comandos y snippets ejecutables, no pseudocódigo.
- **Sin detalles proyecto-específicos**: los nombres de proyectos concretos solo aparecen en tablas ilustrativas. Las reglas deben ser universales para todos los proyectos.
- **Anti-patrones explícitos**: cada guía debería tener una sección "lo que NO hay que hacer" con razones.
- **Referencias cruzadas**: si una guía menciona otra, linkearla con path relativo (`../story-format.md`).

### Contrato de contexto — qué se carga vs. qué se lee on-demand (H3 + H20)

Regla que evita dos bugs históricos: reglas duplicadas que inflan el contexto (H3) y reglas
que viven solo en una guía y el modelo nunca ve (H20).

**Qué se carga SIEMPRE en contexto (cada sesión):**
- El `INDEX.md` de este repo, el índice de guías (vía el `@import` del `~/.claude/CLAUDE.md` del dev).
- El `~/.claude/CLAUDE.md` personal del dev.
- Las inyecciones automáticas de los MCP servers (engram "PROACTIVE SAVE", codegraph
  "don't grep first", telegram) — el server las mete solo, no hace falta repetirlas.

**Qué NO se carga (lectura on-demand):**
- Todas las guías de `guides/` y `story-format.md`. Un `` `path.md` `` en backticks NO es un
  import (verificado 2026-05-21). El modelo las abre con `Read` cuando aplica el trigger de
  la tabla "Cuándo leer cada guía", o cuando un step del pipeline las referencia.

**Las dos reglas que se derivan:**
1. **H20 — no escondas reglas operativas solo en guías.** Si una regla la necesita el modelo
   en TODA sesión → va en el índice, `INDEX.md` (que se carga). Las guías son para profundidad/detalle
   topical. Y si un step del pipeline o un advisor DEPENDE de una guía, ese step DEBE
   referenciarla explícitamente (ej: `step-10-live-check` → `definition-of-done.md`, `step-02-validate-story` →
   `story-format.md`) para que se lea on-demand al ejecutarse.
2. **H3 — una sola fuente canónica por regla.** Cada regla vive textual en UN solo archivo;
   el resto la referencia con un puntero (`Ver guides/X.md`), NO la re-escribe. **Y la copia
   canónica debe estar en un archivo que SÍ carga** (INDEX.md/CLAUDE.md) si es una regla
   always-on — si no, el dedup la vuelve invisible. No dupliques en contexto lo que un MCP
   server ya inyecta solo.


---

## Por qué este repo

Antes, las mismas convenciones (engram, commits, workflow) estaban copiadas literalmente en 10+ `CLAUDE.md` de proyectos. Cada cambio implicaba editar N archivos y pedir N PRs. Si un proyecto se quedaba con una versión vieja, Claude actuaba inconsistente entre repos.

Ahora:

- **Una fuente de verdad.** Cada convención vive en un solo archivo.
- **Cero actualizaciones en proyectos.** Los `CLAUDE.md` de proyecto no contienen estas reglas.
- **Onboarding de 2 minutos.** El guion de la portada (bajar, leer, correr) y listo: sin clonar nada.
- **Versionado independiente.** El repo evoluciona sin tocar el fork de BMAD ni los proyectos.

---

## Troubleshooting

**Claude no aplica las reglas de una guía:**
- Las guías **NO se cargan solas** en contexto. Lo único que se importa es el **índice** (`INDEX.md`), vía el `@import` de tu `~/.claude/CLAUDE.md`. Las guías son lectura **on-demand**: Claude las abre con `Read` cuando aplica el trigger de la tabla "Cuándo leer cada guía". Si no las está aplicando, pedíle explícitamente que lea la guía.
- Verificá la línea del `@import` del índice en tu `~/.claude/CLAUDE.md`: `@~/.claude/tycon-harness/INDEX.md`.
- `node ~/.claude/tycon-harness/scripts/setup/harness.js update --check` — puede que haya una versión nueva con la guía
  cambiada; `update --yes` la aplica.
- Reiniciá la sesión de Claude Code (el `@import` del índice se carga al inicio).

**El gancho de arranque falla con «Cannot find module …/.tycon/state/harness/bootstrap.js»:**
- La línea de arranque llama a la copia fija en `~/.tycon/state/harness`, y la copia quedó sólo en
  `~/.claude/.tycon-pipeline/harness` (una máquina que pasó a `~/.tycon/state` sin mudarse). Mientras tanto el arnés no
  arranca ni se actualiza, y no se puede reparar solo.
- Se arregla una vez, copiando `bootstrap.js`, `bootstrap-fallback.sh`, `bootstrap-fallback.ps1` y `program/` de
  `~/.claude/.tycon-pipeline/harness/` a `~/.tycon/state/harness/` (sin borrar nada). En Claude Code alcanza con pedirlo:
  «mi arranque falla con Cannot find module …bootstrap.js: reparalo».
- Para confirmar: cerrar y abrir Claude Code (el error no sale) y `harness.js doctor` dice «copia fija de arranque en
  …/.tycon/state/harness» sin «incompleta». Desde ahí se actualiza sola.

**"Context too large" al iniciar sesión:**
- Lo único que se carga siempre es el **índice**, `INDEX.md` (vía el `@import` de CLAUDE.md). Las guías y `story-format.md` **NO** se importan: un path en backticks dentro de la tabla "Cuándo leer" es texto, **no** un import (verificado empíricamente 2026-05-21 — un `@path` en un code-span nunca fue resuelto como import). Por eso este `INSTALL.md` existe: el onboarding humano se sacó del índice para que el contexto por sesión sea mínimo.
- Si igual se infla, revisá qué reglas/secciones agregaste al índice y considerá moverlas a una guía on-demand.

**Quiero sugerir un cambio a una guía:**
- PR al repo. Los Project Administrators (el dev, otro dev) revisan y mergean.
