# Git worktrees en el harness TYCON

En inglés: [git-worktrees.en.md](git-worktrees.en.md).

**Qué es**: `git worktree add` crea un segundo directorio de trabajo del **mismo** repo
(comparten el `.git`), con su propia branch checkeada. No es un clone: cero fetch extra,
cero divergencia de historia, y los commits hechos en el worktree son visibles al instante
desde el checkout principal.

**Veredicto del análisis (2026-08-03)**: se adopta para **3 casos concretos** (tabla §1).
**NO** se adopta como default de cada corrida de pipeline — el costo por worktree
(`npm install`/`dotnet restore` desde cero, sin índice codegraph, disco) no se justifica
cuando se corre una story a la vez, que es el caso del 95% del tiempo.

---

> 🔴 **Dos sesiones sobre el mismo checkout**: lo que el arnés hace solo, sin depender de que el agente
> se acuerde de una regla:
>
> - **El arranque de una historia crea su copia** cuando hay otra sesión viva en el checkout (su transcripción, un
>   subagente suyo o su ejecución abierta), sin coordinadora viva y fuera del arnés y `agent-skills`: `pipeline.js start`
>   la lleva a `<principal>--wt-<clave>` (PIPE-C10, `steps/step-01-start.md`).
> - **El aviso de llegada sale siempre** (`scripts/hooks/session-collision-guard.js`, al abrir la sesión): nombra a la
>   otra y le pide al agente que se lo diga a la persona.
> - **Un stash que se llevaría archivos de otra sesión está frenado**, igual que el `drop`, `pop` o `clear` de lo que
>   guardó otra (la pila de stash es común a todas las copias del repo). La salida es de la persona:
>   `TYCON_STASH_GUARD_OK=1` pegado al comando, con constancia.
>
> Por qué importa: con dos sesiones sobre el mismo checkout, un commit puede arrastrar una deleción ajena del índice y
> otro caer en la rama de la otra sesión. Ningún freno lo impide: una sola sesión toca git a la vez, y la otra trabaja en
> su propia copia. En los dos repos donde el worktree está prohibido (éste y `agent-skills`) el consejo es coordinar, no
> abrir un worktree.
>
> **Cómo se trabaja entonces con otra sesión viva:** en un CLON
> descartable en el scratchpad de la sesión, con `origin` apuntando al remoto real, y se pushea desde
> ahí; el checkout compartido no se toca. El costo es que el checkout queda atrás y el dev no ve nada
> en su editor hasta el próximo arranque (medido: 21 commits atrás). Por eso, **al
> terminar la tanda**, si ninguna otra sesión tocó git en los últimos 3 minutos (el mismo criterio
> del aviso), el agente adelanta el checkout con `git merge --ff-only --autostash origin/main` y lo
> dice; si hay actividad, lo dice y el checkout se actualiza solo al arrancar. No se permiten
> worktrees acá: habría que arreglar antes el freno de `git add -A` para que reconozca el repo por
> identidad y no por ruta, y el `.git` compartido es justo lo que dos sesiones se pisan.

## 1. Cuándo SÍ y cuándo NO

| Caso | Veredicto | Por qué |
|---|---|---|
| **2 pipelines de stories distintas, mismo repo, en paralelo** | ✅ una copia por historia, que crea `start` sola con otra sesión viva (PIPE-C10; §3 para hacerla a mano) | Compartiendo working tree hay un solo HEAD, el `git diff HEAD` repo-wide contamina cruzado el set de advisors y el coverage, y `.advisors/tests-result.json` es un único archivo que la 2da corrida pisa. PIPE-C0 no lo detecta (matchea por storyId): lo ve PIPE-C10, por las sesiones vivas del checkout. |
| **`/tycon-merge-to-main` sin congelar el working tree del dev** | ✅ worktree persistente `--merge` (§4) | El merge hoy checkoutea `<target>` EN TU working tree, corre build+tests ahí, y recién al final te devuelve la branch. Con working tree sucio directamente aborta o stashea. |
| **Fan-outs (tool `Workflow` / `Agent`) con agentes que ESCRIBEN en paralelo** | ✅ `isolation: 'worktree'` (§5) | Aísla las escrituras de cada agente; el worktree se auto-limpia si el agente no cambió nada. |
| Advisors del Step 5 del pipeline | ❌ | Son read-only por frontmatter (`Read, Grep, Glob`; ninguno tiene `Write`/`Edit` salvo `tycon-retrospective-capturer`). No hay nada que aislar. |
| Default de todo pipeline run | ❌ | Costo fijo por worktree sin beneficio si no hay paralelismo real. |
| Worktrees de `~/.claude/agent-skills` o el arnés | ❌ | El safety-guard (GIT-C4, `git add -A` bloqueado en agent-skills) matchea por **substring literal del path** — un worktree en otra ruta lo esquiva. Y ambos repos se auto-pullean vía `SessionStart` en su ruta fija: un worktree no recibe ese sync. |

### La copia compartida

**No se usa para trabajar.** En un repo con worktrees de trabajo (en una rama propia), su carpeta principal (la que no
es un worktree) es de todas las sesiones de la máquina: ahí sólo se pone al día (`git fetch`, `git merge origin/main`,
`git pull`) y se vuelve a main. El freno del commit frena el `git commit` y el `git push` de una rama de trabajo desde
esa carpeta (regla `copia-compartida`, `skills/tycon-pipeline/scripts/lib/shared-clone-rule.js`): una rama de una sesión
ahí le cambia el piso a las demás. El commit y el empuje de una rama compartida (`main`, `dev`…) no los juzga esta
regla: los cuida el freno de guardar, y así se pone `dev` al día. Los worktrees que el arnés cuelga por su cuenta
(sueltos, de subagentes, de merge) no vuelven compartida a la copia de un dev; un repo sin worktrees de trabajo se
commitea en su única copia como siempre. Vale también para el dev que trabajaba solo en su copia cuando el pipeline le
abre un worktree a otra historia (PIPE-C10): desde ese momento su copia es compartida, y su trabajo pasa a un worktree.
Tampoco se arranca una historia ahí: el pipeline la arranca en su copia propia (PIPE-C11), o, donde no la crea solo (el
arnés, una coordinadora viva), pausa con `PIPE-C11-shared-copy` y da el paso exacto para abrir el worktree y arrancar.

Si en la copia hay una ejecución del pipeline abierta, no se sigue: se avisa a la coordinadora o a la persona. El
marcador de la ejecución guarda las rutas de la copia (el repo, la historia, la carpeta de la ejecución) y no se muda
con estos pasos. Si no, así se pasa el trabajo a un worktree propio, sin perder la rama ni lo que está sin commitear (el
mensaje del freno los trae con las rutas y los nombres ya puestos):

1. `git -C <copia> stash push -u -m <nombre> -- <tus archivos>`, sólo si hay algo tuyo sin commitear. Se nombran los
   archivos uno por uno, archivos que existen (una carpeta o uno borrado lo frena GIT-C6): en la copia compartida puede haber cambios de otra sesión, y el freno de los cambios escondidos (GIT-C6)
   frena el stash de toda la copia.
2. `git -C <copia> switch <rama principal>`: la copia vuelve a la rama principal (si ya está ahí, se saltea).
3. `git -C <copia> worktree add ../<repo>--wt-<nombre> <rama>`; si la rama todavía no existe,
   `git -C <copia> worktree add -b <rama> ../<repo>--wt-<nombre> origin/<rama principal>`.
4. En el worktree, `git stash list --format='%H %gs'` dice el identificador del tuyo (la línea con `<nombre>`), y
   `git stash apply <identificador>` lo aplica. Por identificador: la pila de stash es de todas las copias, y el número
   cambia si otra sesión guarda algo en el medio.
5. Commitear y empujar desde el worktree.

---

## 2. Convención de naming y ubicación

```
<parent>/<RepoName>--wt-<slug>      # worktree de trabajo (efímero, por story/tarea)
<parent>/<RepoName>--merge          # worktree de merge (persistente, §4)
```

- **Sibling del checkout principal**, nunca adentro del repo.
- **El nombre del repo va adelante, siempre**. No es estética: el registro de horas
  asocia el proyecto por **basename del cwd** (match exacto → parcial), así que
  `<repo>--wt-story-3-2` sigue registrando en el proyecto correcto. Un worktree llamado
  `story-3-2` a secas rompe el registro en silencio.
- **Branch**: la de la story (`feat/...`) o `wt/<slug>`. Git prohíbe la misma branch
  checkeada en dos worktrees — eso es un guardrail, no un problema.
- **Helper** (mac/linux): `scripts/tools/tycon-worktree.sh` de este repo. En Windows, los
  comandos crudos — son git puro, idénticos en todas las plataformas:

```bash
git worktree add -b wt/<slug> ../<RepoName>--wt-<slug>   # branch nueva desde HEAD
git worktree add ../<RepoName>--wt-<slug> <branch>       # branch existente
git worktree list
git worktree remove ../<RepoName>--wt-<slug> && git worktree prune
```

---

## 3. Pipelines en paralelo (la regla de recursos NO desaparece)

Un worktree por story resuelve la **contaminación de estado** (HEAD, diff, `.advisors/`),
no la **máquina compartida**. Las reglas de `test-execution-discipline.md` aplican
**sumadas entre worktrees**, porque los cores y la RAM son los mismos:

1. **Full suite en UN worktree a la vez** — el cap `maxWorkers: '50%'` es por proceso;
   dos procesos vitest concurrentes = 100% de cores = el swap thrash documentado.
2. **El 2do pipeline arranca con `TYCON_5B_EARLY=0`** (regla ya existente de `step-06-run-tests.md`
   §Riesgo multi-sesión — el cap de subagentes es por máquina, no por pipeline).
3. **Gates runtime NO simultáneos**: DevHost/E2E usan puertos fijos (`:5001`); dos
   worktrees no pueden levantar la app a la vez sin override de puerto.

Lo que ya funciona **sin tocar nada** (verificado 2026-08-03): los markers del pipeline
son per-sessionId con `repoPath` propio; `on-write-collision.js` compara paths absolutos
(dos worktrees = paths distintos = cero falsas colisiones); `.advisors/` y `.tycon/` viven
por worktree (el aislamiento de `tests-result.json` pasa a ser correcto de fábrica); y el
story-discovery de `pipeline.js` ya soporta `.git` como archivo (que es lo que un worktree
tiene) — con test unitario que lo cubre.

---

## 4. El worktree de merge persistente

```bash
scripts/tools/tycon-worktree.sh merge-tree            # crea/reusa <parent>/<RepoName>--merge en main
```

Persistente **a propósito**: conserva `node_modules/`, `bin/`, `obj/` entre merges, así el
gate de build+tests del `/tycon-merge-to-main` no paga un install completo cada vez. El
skill lo ofrece como opción cuando el working tree del dev está sucio (opción (c) de su
primer paso) y en ese modo **rebindea `repo_path` al worktree**: tu checkout se queda en `dev`,
intacto, mientras el merge y su gate corren al lado.

Restricción de git: si tu working tree principal **ya está** en `<target>`, el worktree no
puede checkoutear esa branch → usar el modo normal.

---

## 5. Aislamiento de escrituras en fan-outs

- Tool `Agent`: `isolation: "worktree"` — el agente corre en un worktree propio,
  auto-removido si no cambió nada.
- Tool `Workflow`: `agent(prompt, { isolation: 'worktree' })` — **caro** (~200-500ms de
  setup + disco por agente): usarlo SOLO cuando ≥2 agentes **mutan archivos** en paralelo
  (migraciones masivas, codemods por lote). No aplica a los revisores ni a la revisión a fondo del pipeline: los
  hunters compilan y corren probes pero no editan el repo.

---

## 6. Setup por worktree — checklist y gotchas

| Qué | Estado en un worktree recién creado | Acción |
|---|---|---|
| `node_modules/`, `bin/`, `obj/`, `dist/` | **No existen** (no son parte del checkout) | `npm install` / `dotnet restore` ANTES de cualquier gate o suite |
| `.codegraph/` | No existe (gitignored; 61 MB en un repo del equipo) | **NO inicializar** en worktrees efímeros. Sin `.codegraph/` la regla CodeGraph no aplica → grep/Grep permitidos (la excepción ya está prevista en el README) |
| Registro de horas | Cache de proyecto keyed por **path absoluto** → primer uso en el worktree re-matchea por basename | Nada, si respetaste el naming §2. Puede pedir UNA confirmación la primera vez |
| `.tycon/` (`advisors.yaml`, `runtime-waivers.jsonl`), `.engram-project`, `.engram/` | **Trackeados** → viajan solos con el checkout | Nada. Los waivers firmados en el worktree se commitean ahí y llegan por el merge de la branch |
| `.advisors/`, `.dashboard/` | Nacen vacíos por worktree | Nada — ese aislamiento es exactamente el beneficio |
| `tasks/todo.md` | Por worktree (efímero) | Nada |
| `.env` / secrets NO trackeados | **No viajan** | Copiarlos a mano si el gate runtime los necesita |
| Hooks `SessionStart` (git pull de guides/agent-skills, installer) | Globales, con paths absolutos al checkout principal | Indiferentes al worktree — funcionan igual |

---

## 7. Cleanup

```bash
scripts/tools/tycon-worktree.sh rm <slug>    # se niega si el worktree tiene cambios sin commitear
```

`git worktree remove` + `git worktree prune`. La **branch queda** (se borra aparte con
`git branch -d` cuando ya mergeó). Un worktree olvidado no rompe nada, pero ocupa disco y
ensucia `git worktree list` — limpiar al cerrar la story.

**Se limpian solos** (2026-10-16, pedido del dueño: ese día había 30 worktrees y 28 ya estaban mergeados).
`scripts/hooks/worktree-sweep.js` hace dos cosas con el mismo criterio —borra sólo lo que está **limpio** y con su
HEAD **ya en origin/main**, con `git worktree remove` sin `--force` y `git branch -d`—:

- **Al cerrar la story** (`/tycon-pipeline close`, paso 9): `node <arnés>/scripts/hooks/worktree-sweep.js --story <N.M>`
  trae origin y borra los worktrees cuya rama nombra la story. Los que tienen cambios o commits sin mergear los nombra
  y no los toca.
- **Al arrancar sesión**, en cada arranque y de fondo, en todos los repos conocidos: lo mismo, más los resguardos
  para no pisar a otra sesión viva. No toca:
  - un worktree usado en las últimas horas: `maintenance.worktree_idle_hours` del perfil, 4 de fábrica, que
    `TYCON_WORKTREE_SWEEP_IDLE_HOURS` pisa en la máquina;
  - uno recién creado sin trabajo propio;
  - uno que es la carpeta de una sesión viva;
  - uno con una ejecución sin terminar, estacionada o con una firma pendiente.

  Si adentro hay una ejecución terminada, cierra su marcador antes de borrar. El arranque dice lo que dejó la pasada
  anterior. Lo que deja con trabajo lo nombra una vez por día. Una vez por semana cuenta las ramas remotas ya mergeadas
  y da el comando para borrarlas.

Nunca toca el checkout principal, uno bloqueado (`git worktree lock`) ni el de la sesión. Apagar:
`TYCON_WORKTREE_SWEEP=0`. Ver qué haría: `--force --dry-run`.

**Lo que git ignora va a la Papelera, no se pierde** (2026-12-21, T-1905). Un worktree entrado que guarda algo que git
ignora y no se vuelve a armar solo —la evidencia de `.advisors/` que deja cada ejecución y cada camino corto, una nota,
un `.env`— no se borra: va a la Papelera de la máquina (`scripts/lib/trash-folder.js`: `~/.Trash` en macOS, la de
freedesktop en Linux, `papelera/` de la carpeta del estado en Windows), con su registro del repo adentro
(`.git-worktree-entry`), y el repo lo olvida. Una carpeta con submódulos queda.
Antes quedaba en el disco para siempre: el 21/12 había 82 en la MacBook y 61 ya habían entrado, y la oficina las
recorría con git en cada lectura. Para volver a usar uno: devolver la carpeta a su lugar y su `.git-worktree-entry` a
`.git/worktrees/<nombre>` del repo.

**Al cerrar una sesión y al entrar su pedido.** `coordination.js close` manda a la Papelera la carpeta de la sesión que
cierra si su trabajo ya está en main y no tiene nada sin guardar, con las mismas protecciones del barrido (no toca una
carpeta que se reusa entre sesiones, el checkout principal ni una carpeta con otra sesión viva). Si su rama la sigue el cuidador de pedidos, la
manda él cuando ve entrar el pedido (`pr-keeper.js`). Lo que no se puede mover queda, y el mensaje del cierre dice por
qué.

**Los temporales de las sesiones también.** Claude Code guarda lo temporal de cada sesión en
`/tmp/claude-<uid>/<proyecto>/<sesión>/` y no lo borra al cerrarla. Las copias que una sesión arma en su `scratchpad/`
viven ahí. `scripts/hooks/temp-sweep.js`, una vez por día al arrancar, borra la carpeta de una sesión que ya no vive y
que nadie tocó en `maintenance.temp_days` días (2 si el perfil no dice otra cosa). Si adentro hay un clon con cambios
sin commitear, commits sin subir o una rama sin remoto, la deja y la nombra. Si no puede leer las sesiones, no borra
ninguna. Ver qué haría: `node <arnés>/scripts/hooks/temp-sweep.js --force --dry-run`.

**Las copias que dejó una sesión de fondo.** Una sesión de fondo tiene además su carpeta `tmp` en
`~/.claude/jobs/<id>/`, en Mac, Linux y Windows, y Claude Code no la vacía hasta que se borra la sesión. Las copias del
repo que arma ahí pesan más de 100 MB cada una. El mismo barrido saca de ellas, dos días después de que la sesión terminó,
los archivos que ya están guardados en un servidor: los compara uno por uno con el historial de la rama principal que
bajaron los clones de la máquina. Lo que no está en ningún servidor queda en su lugar, igual que las notas, los parches y
un `.git` con commits sin subir, y el aviso del arranque lo nombra. Un `.tar` se borra sólo si todo lo de adentro está en
un servidor.

- Ver qué sacaría, sin borrar nada: `node <arnés>/scripts/hooks/temp-sweep.js --copies`.
- Rearmar una copia recortada: los comandos están en su nota, `COPIA-RECORTADA.md`.
- Un arreglo que quedó en una copia no se pierde, pero ahí nadie lo ve: commitealo en tu rama antes de terminar.

---

## 8. Puestos fijos: la opción `--slot`

La coordinadora abre cada sesión de fondo en una copia hermana del repo (`<repo>--wt-<nombre>`, desde `origin/main`)
(`guides/coordination.md`, «Abrir y nombrar las sesiones»). Claude Code 2.1.330 pide aprobar cada copia aparte, aunque
la principal esté aprobada. Los **puestos** quedan como opción, con `coordination.js open --repo <repo> --slot`, para no
aprobar una carpeta nueva por trabajo: son worktrees que no se borran, siempre las mismas carpetas, aprobadas una vez,
y cada trabajo cambia de rama adentro. Sin `--slot`, `open` usa un puesto libre donde ya abrió una sesión de fondo antes
que crear una copia. Nada crea puestos si no se piden.

```
<parent>/<RepoName>--slot-<n>      # n de 1 al tope de sesiones (coordination.max_working; 3 sin valor)
```

- Están **bloqueados** (`git worktree lock`): el barrido del §7 no los toca.
- Uno está **libre** si está sin rama, sobre main, sin cambios sin commitear y sin una toma anotada que no se soltó.
  Uno con rama, con cambios, o tomado en el registro de puestos lo está usando un trabajo: `coordination.js relaunch`
  vuelve a tomar el puesto de la sesión que relanza, aunque lo hubiera soltado, porque sigue trabajando en esa carpeta.
- Si la rama pedida ya está en un puesto, `take` (y `open --slot`) toma ése, salvo que haya otra sesión viva adentro.
  Una sesión sin proceso (parada con `claude stop`) no cuenta como viva adentro, aunque su transcripción se haya movido
  hace poco. Para el puesto que ya tiene la rama, una sesión con su proceso vivo ahí cuenta aunque esté quieta esperando.
- Si el tope sube, se crean los que faltan. Si baja, no se borra ninguno.
- El clon de `agent-skills` no lleva puestos: su freno de staging mira la ruta literal.

El guion es `scripts/tools/work-slots.js` (node: anda igual en Windows); `tycon-worktree.sh slot …` es un atajo.

```bash
node scripts/tools/work-slots.js take --branch <rama>   # toma el primero libre y cambia ahí a la rama; imprime su cd
node scripts/tools/work-slots.js release                # desde el puesto: lo deja sobre main, libre; la rama queda
                                                        # (también suelta un puesto que quedó tomado sobre main)
node scripts/tools/work-slots.js list                   # libres y ocupados, cada uno con su cd
node scripts/tools/work-slots.js pending-trust          # los que no tienen aprobación a la vista, con su cd
```

`take` crea la rama desde origin/main si no existe; `release` se niega si quedan cambios sin commitear. Los dos anotan
quién tomó o soltó el puesto (la sesión, o el nombre de la que abre la coordinadora): al cerrar una sesión, lo que otra
tomó en su puesto después no se le cobra. Y la sesión que soltó el puesto donde arrancó y sigue viva en otro deja de
contar como «adentro» para el freno de git: no frena los commits de quien lo recibió. La coordinadora abre una sesión de fondo en un puesto con
`coordination.js open --repo <repo> --slot` (`guides/coordination.md`).

Para aprobarlos de una tanda, el dueño corre cada línea que imprime `pending-trust` (`cd "<puesto>" && claude`) y acepta
la pregunta de Claude Code. Es una vez por puesto; la aprobación la da una persona, el guion no la escribe. Un puesto
sale en la lista mientras no tenga su propia aprobación anotada ni una sesión de fondo que ya abrió ahí (la anota
`coordination.js open`, y la saca si Claude Code después contesta que no): la de la carpeta principal no cuenta, y como
Claude Code 2.1.330 no anota la de los puestos, la lista dice que no sabe en lugar de darlos por aprobados.

---

**Por qué**: el pipeline ya es parcialmente worktree-safe (story-discovery
tolera `.git` file, markers per-session con `repoPath`, colisiones por path absoluto).
El bloqueo real para paralelizar stories no es el pipeline: es **compartir el
working tree** (HEAD único, diff repo-wide contaminado, `tests-result.json` pisado). El
merge-to-main es el otro costo silencioso: cada merge congela el working tree del dev
durante todo el gate.
