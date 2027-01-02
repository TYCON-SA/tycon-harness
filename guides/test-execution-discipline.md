# Disciplina de ejecución de tests — no fundir la máquina del dev

En inglés: [test-execution-discipline.en.md](test-execution-discipline.en.md).

> **Regla de oro:** durante el desarrollo, el agente corre **solo los tests del/los archivo(s) que tocó**.
> La suite completa corre **en el portón de `/tycon-merge-to-main`, cuando el dev la pide, o una vez
> al cierre del Step 4 del pipeline de historias** (`test-gate.sh`), **nunca dos veces seguidas** y,
> como recomendación, no en paralelo con un fan-out de subagentes (regla 3).
>
> **En un repo que acota el portón (`test_gate` en `.test-gate.yaml`, como el arnés), la suite completa no corre nunca
> en la máquina del dev**: `test-gate.sh` corre sólo las suites cercanas a lo que cambió, con un tope, y la completa la
> corre la CI del pedido.

## El problema

`vitest run` (y `dotnet test`, y `npm test` a secas) **paralelizan por default** usando ~`cores-1`
workers/forks. Cada worker de vitest carga **jsdom + el grafo completo de módulos React**. En una
máquina típica del equipo (**8 cores / 16 GB RAM**), correr la **suite completa** (cientos de archivos,
1500+ tests) lanza ~7 forks que juntos **exhauntan la RAM → swap → thrash**. Síntoma diagnóstico:
el `collect` de vitest se dispara a cientos de segundos (ej: **822s**) y la máquina se **congela**.

Se agrava cuando, **al mismo tiempo**, el agente tiene **8–11 subagentes (advisors) corriendo en paralelo**
(cada uno con greps/reads). La combinación full-suite + fan-out es la que mata la máquina.

## Reglas de comportamiento (el agente) — NO-NEGOCIABLES

1. **Durante la iteración: solo el archivo tocado.**
   - Vitest/Jest: `npm test -- <patrón-del-archivo>` (ej: `npm test -- ZonasResumen`).
   - .NET xUnit: `dotnet test --filter "FullyQualifiedName~<Clase>"` o `--filter "Name~<Test>"`.
   - **NUNCA** `npm test` / `vitest run` / `dotnet test` **sin scope** mientras se itera (lo frena `scripts/hooks/test-scope-guard-pre.sh`).

2. **La suite completa: en el portón de `/tycon-merge-to-main`, con el OK del dev, o dentro del
   pipeline de stories.** Fuera del pipeline, un commit a `dev` va con los tests del área tocada: el
   portón del merge la re-corre como bloqueante, así que correrla antes es doble costo. Dentro del
   pipeline, la corrida de `test-gate.sh` al cierre del Step 4 es la corrida completa autorizada
   (el código rechaza un verde que no
   venga de `test-gate.sh`). Fuera de esos casos, si parece necesaria, preguntar — sobre todo si
   el dev está usando la máquina (mal ejemplo: dos suites completas, ~3500 tests, para un commit
   a `dev` con las scoped en verde). No "para confirmar" en medio del trabajo, no dos corridas
   seguidas; si ya corrió y pasó, no se vuelve a correr salvo que el diff haya cambiado
   sustancialmente desde entonces.

   *Precisión (desde 2026-08-28)*: "salvo que el diff haya cambiado" ahora lo
   decide un chequeo mecánico, no el ojo — `suite-freshness.js check` compara la huella del código
   que la corrida verde midió (guardada en `tests-result.json → code_state`) contra el working tree
   actual. Si el pipeline iteró fixes después del verde de «Correr las pruebas» y `suite-freshness` da STALE, la
   re-corrida del cierre (la última vuelta de Revisores, al converger) reemplaza a la de «Correr las pruebas» — una sola, nunca una por
   iteración: un verde que describe código que ya no existe no cuenta como "ya corrió y pasó". El
   portón de `/tycon-merge-to-main` corre build + tests sobre el código ya mergeado (en .NET, sin
   `Integration`/`EdgeCase`), o los corre la validación del PR en el servidor.

   *Después de un rojo, repetir primero la suite que falló*: `bash …/test-gate.sh <repo> <story> --suite <ruta>` (la
   `ruta` de su entrada en `suites.json`). Mientras quede alguna sin salir verde sola, la corrida completa sale 76 sin
   lanzar nada y da el comando de cada una.

   *Traer main no repite lo que ya se midió*: con el portón acotado porque una CI corre la completa, si lo que midió la
   última corrida, mezclado con main, da exactamente lo que hay en la carpeta, corren sólo las suites que fallaron y las
   que nombran archivos que trajo main. Se compara la carpeta, no los commits. Cualquier otro cambio corre lo de siempre
   (`lib/after-main.js`). No ve un archivo ignorado que lea una suite, ni el destino de un enlace fuera del repo: eso queda
   para la CI del pedido. En el árbol armado del privado vale lo mismo, comparando cada repo: el privado y el público. Si
   además cambió el perfil del equipo, o el público salió de otro lado, corre lo de siempre.

   *Una parte que no cambió conserva su verde*: una story que toca dos proyectos del mismo repo (el backend y el sitio)
   corre cada uno por separado. Si una parte ya dio verde en esta story y rama, y no cambió nada de lo que la puede
   afectar, no vuelve a correr. Lo que la puede afectar es la carpeta de la parte, lo común del repo, lo ignorado por git
   (un `.env`, algo generado), el portón, las versiones de sus herramientas y las variables que cambian una prueba
   (`lib/part-keep.js`). Nunca se conserva una parte de navegador, una que nombra una ruta de la otra parte o de fuera
   del repo, ni un repo con workspaces. Para correrlas todas: `TYCON_TEST_GATE_ALL_PARTS=1`. El merge a main y la CI
   corren todo.

   *La completa no corre en la máquina*: en un repo que acota el portón corren sólo las suites que leen lo tocado, y
   como mucho 60 (el tope de la máquina; el repo lo cambia con `test_gate.max_local_suites`). Si son más (se tocó un
   archivo de control o una pieza central que nombran cientos), corren las más cercanas al cambio: la suite tocada, la
   que se llama como el archivo, la que lo nombra por su ruta. Las demás quedan diferidas, con su motivo, para la CI del
   pedido, y el cierre lo dice: «la suite completa la corre …, hasta el tope de 60». Las suites
   tocadas y las repetidas que quedaron viejas corren siempre.

   *Sin base no corre nada*: si no se sabe qué se tocó, el portón sale 7 («sin acotar: la cubre la CI del pedido») en
   vez de correr todas las suites, y dice cómo dar la base: `TYCON_COVERAGE_BASE="$(git merge-base origin/main HEAD)"`.

   *Una ejecución grande espera su turno*: en una máquina con coordinadora, desde 100 suites por correr, acotada o no, va una
   por vez. Si otra tiene el turno, el portón sale 75 sin correr nada y dice quién lo tiene.

3. **Suite completa y abanico de subagentes, mejor uno después del otro** (recomendación). Si hay revisores o
   subagentes corriendo, conviene esperar a que terminen antes de lanzar la suite completa (y viceversa). Fuera del
   portón, la suite sin filtro la frena `scripts/hooks/test-scope-guard-pre.sh`; el portón mismo no mira si hay
   subagentes corriendo. No lleva freno propio: casi nunca se pide una suite completa fuera del portón, y entre
   sesiones ya ordena la máquina el turno pesado.

4. **Cap de subagentes en paralelo.** No spawnear 8–11 agentes de una. Batchear en grupos de **≤4–5**
   o secuenciar. (El runtime ya capa la concurrencia, pero un fan-out grande igual suma carga de I/O.)

5. **Gatear sobre el exit code real, NO sobre output pipeado.** `npm test | tail` devuelve el exit del
   `tail` (0), enmascarando el rojo. Capturar `$?` del comando directo o leer el resumen real. Las pruebas con la
   salida por `| tail` o `| head` las mira el freno de pruebas (regla `salida-cortada`,
   `scripts/lib/test-output-cut.js`; prueba: `test-output-cut.test.js`). **Sólo avisa, nunca frena**: la primera vez
   de cada sesión dice el riesgo y cómo correrlo bien, y después calla; cada corte queda anotado. En sombra habría
   frenado 851 veces en 64 sesiones, y el rojo tapado ya lo ataja el cierre de pruebas. Con `set -o pipefail` o
   `PIPESTATUS` el código de salida no se pierde, y no avisa. Se apaga con `TYCON_TEST_OUTPUT_CUT=0`.
   `node scripts/lib/test-output-cut.js green-report` cuenta, con lo que anotó la sombra, cuántas veces la sesión dio
   las pruebas por verdes después de cortar su salida, y en cuántas lo que vio mostraba fallas.

6. **Flakes que pasan en aislamiento = no re-confirmar** corriendo la suite de nuevo. Correr el archivo
   solo; si pasa aislado, es flake de carga, se documenta, no se re-corre el conjunto.

7. **Una suite que compara la HUELLA de un artefacto generado no corre mientras otro proceso lo
   regenera.** `dashboard.test.sh` (C-27) hashea la página del tablero antes y después
   para probar que la suite no lo toca; si en paralelo se corre `dashboard.js` (que lo reescribe), el
   caso sale rojo sin defecto alguno, y descartarlo cuesta una segunda
   corrida. Misma regla que «suite completa y subagentes no se superponen», extendida
   a los artefactos generados: primero se regenera, después se corre la suite, nunca a la vez.

8. **Una sola corrida de cada check por repo: `marker.js run-check` toma un candado, y la segunda sale 75.** Si ya
   hay una corrida del mismo check en marcha en el mismo repo, la segunda no lanza nada; el 75 no es un rojo: dice
   desde qué hora corre la otra, su pid y su sesión. `test-gate.sh` pasa ese 75 tal cual, sin `tests-result.json`. Se espera su
   resultado, no se relanza. El candado de un proceso muerto se suelta solo; por edad no se suelta. Si quedó colgado,
   la negativa nombra la carpeta del candado para sacarlo a mano.

## El freno de pruebas sin alcance: qué reconoce

El freno (`scripts/hooks/test-scope-guard-pre.sh`) lee el comando como lo lee el shell (con `scripts/lib/test-scope.js`)
y frena la suite completa sin acotar aunque no esté al principio:

- **detrás de un prefijo**: `time`, `nice`, `nohup`, `timeout 60`, `env A=b`, `A=b`, `command`, `exec`, `sudo`, `!`,
  `xargs`, `watch`;
- **adentro de una agrupación o del control de flujo**: `( … )`, `{ …; }`, `if`, `for`, `while`, `case`, una función,
  un alias, `$( … )`;
- **lanzada por otro programa**: `bash -c`, `sh -c`, `eval`, `bash <<<`, `echo … | bash`, `ssh`, `docker exec`/`run`,
  `su -c`, `script -c`, `tmux`, `screen`, `find -exec` y, en PowerShell, `&`, `iex`, `pwsh -Command`, `cmd /c` y
  `Start-Process`;
- **por otro gestor o con su ruta**: `pnpm`, `yarn`, `bun test`, `npx -y`, `npm t`, `npm run test:*`,
  `uv`/`poetry`/`pipenv run`, `python -m pytest`, `py.test`, `node_modules/.bin/vitest`, `dotnet.exe`, y `node --test`.

Qué cuenta como alcance, por herramienta: un archivo o una carpeta de pruebas concreta (no `.` ni `./`), `--filter` de
`dotnet test` con valor, `-k` de `pytest` con valor, el patrón después de `--` en `npm test`, un archivo después de
`node --test`. **No** cuentan el valor de una opción (`-o bin/out`, `--reporter verbose`, `--project web`), un filtro
vacío, algo que sólo se sabe al correr (`pytest $X`, `node --test $c`, `dotnet test --filter "$F"`) ni un filtro por
nombre de vitest, jest o `node --test` (`-t`, `--grep`, `--test-name-pattern`): esos igual cargan todos los archivos,
en paralelo. Una variable con una parte fija que nombra el archivo (`node --test $f.test.js`) sí acota. Lo que sale
sólo de una variable no: en zsh una variable con espacios llega como UN argumento (`for c in "--test-name-pattern=X
a.test.js"; do node --test $c; done` le pasa a node un patrón sin archivos, y corre la suite entera). Se escriben los
archivos o el filtro literales. Lo que no puede leer (comillas sin cerrar, el texto de un shell armado con variables)
frena y lo dice.

El escape `TYCON_FULL_SUITE=1` vale cuando acompaña al comando de pruebas: como prefijo, con `env`, exportado o con
`$env:` antes en el mismo comando. Nombrarlo en un texto (un `echo`, un mensaje de commit) no lo usa.

Además, con la revisión a fondo de la ejecución corriendo, la sesión no corre pruebas, ni acotadas ni `node --test`:
los cazadores corren las suyas en ese rato, y una sesión que corre las propias les quita la máquina hasta que la
herramienta los corta y sus lentes quedan sin medir. Se espera la notificación de esa revisión. El mismo freno lo mide en
sombra (regla `pase-abierto`, `scripts/lib/pass-open-tests.js`): anota sin frenar, hasta que una persona decida.

## Las suites del arnés: cuántas a la vez, cuáles corren y cuáles son las lentas

- **Probar lo que tocaste, como la CI.** En un clon del arnés, `node scripts/tools/test-changed.js` elige las suites de
  lo tocado con el criterio de un pedido de la CI pública, las corre por el corredor portable (casa vacía, TMPDIR
  aceptado), corre el banco de los ganchos tocados y las reglas del repo, y sale con el código real (0 verde ·
  1 rojo · 3 verde con suites que quedan para la CI · 77 no medido). `--budget <s>` fija cuánto tiempo de suites corre
  (120 por defecto). El empuje de una rama del arnés lo corre solo con las suites de menos de 15 s y un tope de 90 s. Si
  el tope lo corta, vale lo que terminó (un rojo sale rojo) y nombra lo que faltó; cuánto llevaba cada una en curso queda
  en el registro de tiempos, para no elegir de nuevo una larga. Un rojo no frena todavía: queda anotado en la sombra (`node scripts/lib/shadow-mode.js report`), y decide el dueño. Una
  prueba sin su renglón en `suites.json` o un guion sin la guarda del piso de Node frenan ya en el commit.

- **Un rojo con `node --test <archivo>`: primero se repite con el corredor.** Con los modos de trabajo prendidos para los
  productos, una suite suelta da rojos que la CI no da: `undeclared-changes` da 19 de 27 suelta y 27 de 27 con el
  corredor. No es una falla del código: el corredor le arma a cada suite una casa de prueba donde la persona no está, y
  suelta esa casa falta. Si con el corredor también da rojo, es de verdad. La ruta va como la nombra
  `scripts/tests/suites.json`:

  ```bash
  TYCON_PORTABLE_ONLY=tycon-pipeline/scripts/tests/undeclared-changes.test.js bash scripts/tests/portable-suites.test.sh
  ```

  Las pocas que piden algo de la máquina no corren por ahí: el corredor dice que «no es una portable declarada», lo mismo
  que con una ruta mal escrita.

- **Para guardar un camino corto, las pruebas de lo tocado.** `marker.js adhoc test -- node
  scripts/tools/test-changed.js --lane` corre, de la lista del pedido, sólo las suites tocadas y las que nombran un
  archivo de código tocado. Lo tocado es lo que cambió desde la última ejecución en verde del camino corto en esa
  copia del repo, no la rama entera (lo que trajo `main` no cuenta). Empujar no es probar: una rama sin esa verde se
  prueba entera, esté empujada o no. Si nada cambió desde la verde, sale verde sin correr. El tope es de 30 suites:
  las tocadas corren siempre y, de las demás, las más cortas; lo que queda lo corre la CI del pedido. Sumar un renglón
  a `suites.json` o a sus pesos no elige suites. Las que recorren el repo entero, o las que se eligen porque el cambio
  toca cómo corren las pruebas, no van: las corre la CI de cada pedido, y la cola de merge corre todas antes de
  `main`. Sale 0 en verde; si ninguna suite nombra lo tocado, sale «sin pruebas» y no guarda: falta la prueba de lo
  cambiado. El costo: un rojo de una suite lejana aparece en el pedido (unos 30 minutos) y no antes. `--lane --all`
  corre la rama entera, sin tope. `--lane` no va con `--budget` ni con `--pre-push`. Avisa también, en menos de un
  segundo y sin cambiar el resultado, si a un freno que trae la rama le falta su caso de Windows en el banco: en la CI
  del pedido eso es rojo.

- **El commit que sólo suma la constancia del dueño, en la CI del pedido.** Si la punta anterior salió entera en verde,
  no repite lo que ya salió verde sobre el mismo código: el banco de la base hereda su verde, `checks` corre la firma y
  lo que mira los commits, y el análisis de calidad no corre otra vez. Ante cualquier duda corre todo. Si main avanzó
  entre las dos ejecuciones, lo que se saltea no se repite sobre la mezcla nueva: es a propósito, porque la cola de
  merge lo corre todo contra el main de ese momento.

- **Cuántas a la vez.** El portón (`test-gate.sh`) y las portables corren `min(núcleos menos dos, núcleos menos la
  carga de 1 min)` suites a la vez, nunca menos de cuatro (o de núcleos menos dos en una máquina chica). La carga se mide
  antes de lanzar la primera: es la de los demás. Dos núcleos quedan para la persona, que sigue usando la máquina; con la
  máquina libre se usa el resto, y con la máquina cargada las cuatro del piso siguen corriendo: de a una, un portón de
  380 suites no terminaba. Antes de lanzar cada suite que pasa del piso se vuelve a mirar: con la carga sobre el doble de
  los núcleos, espera a que termine otra. Un portón de 100 suites o más que arranca con menos de tres a la vez lo dice en
  su primera línea, con la hora estimada de fin, y le avisa a la coordinadora mientras corre. `TYCON_SUITES_MAX_WORKERS` (portón) y `TYCON_PORTABLE_PARALLEL` (portables) mandan sobre la
  regla; en la CI corre la mitad de los núcleos en el portón y 4 en las portables. La línea de arranque dice el número y
  de dónde salió: «8 a la vez (10 núcleos, carga 1.2 al arrancar)».
- **Cuáles corren.** Un portón corrido a mano, sin la ejecución del pipeline de este repo, acota desde la
  bifurcación con main (`origin/HEAD`, `origin/main` o `main`): corren las suites que leen lo que la rama cambió,
  también lo ya commiteado. Sin rama principal no acota y lo dice. La línea «acotado a lo tocado: N archivos desde <sha> (<fuente>):
  corren M de T» dice cuántas y por qué.
- **Cuáles son las lentas.** Cada ejecución deja los segundos de cada suite en el registro de la máquina
  (`suite-times.jsonl`, en la carpeta de estado). `node scripts/tools/suite-times.js slow` lista las 20 más lentas por
  la mediana de sus últimas mediciones, con su tendencia; `--max-load <c>` deja sólo las ejecuciones con la máquina
  tranquila, y `runs` lista las ejecuciones. Antes de partir una suite o mandarla a la noche, conviene mirar dónde se va su
  tiempo: casi siempre es trabajo repetido de la propia prueba (un proceso por archivo para sacar una huella, la misma
  consulta a git por cada módulo que se importa), y bajarlo no cambia lo que prueba.
- **Cuánto puede tardar cada una.** Cada suite tiene un tope: cinco veces lo más que tardó en esta máquina, según ese
  registro, entre 10 y 60 minutos; sin medición, 60. La que lo pasa se corta con todos sus procesos y cuenta roja, con
  el renglón «❌ cortada por tiempo: pasó su tope de N min (de dónde salió)». Un proceso que se fue de su grupo queda
  vivo, pero la ejecución sigue. Su tiempo no se anota, así que una vez colgada no sube su próximo tope. El 23/11, una prueba de guard-record, que tarda menos de medio minuto, quedó colgada
  horas en un árbol temporal, con la máquina sin procesos. `TYCON_SUITE_MAX_SECONDS` fija el tope para todas; con `0`
  no hay tope.

## Cuántas tandas de pruebas a la vez, en la máquina de un dev de producto

Con dos o tres sesiones abiertas, las pruebas de cada una pueden correr juntas y congelar la máquina. Para que corran de a
una (o de a dos), el dev lo escribe en la configuración de su máquina:

```bash
node ~/.claude/tycon-harness/scripts/lib/tycon-config.js set coordination.max_heavy_runs 1
```

Es la misma clave que usa la coordinadora para las ejecuciones grandes, de 1 a 8. Conviene ponerla en cada máquina y no
en el perfil del equipo: en una máquina con coordinadora también valdría.

- **Qué cuenta.** Las pruebas con las que el portón cierra una historia en un repo de producto (`test-gate.sh`): cada
  repo, y cada proyecto dentro de un repo, es una tanda. No cuentan las pruebas sueltas que se corren a mano, ni las
  suites del arnés, que piden su turno por su lado.
- **Con el tope lleno**, la tanda espera y lo dice: «espera: corren 1 de 1 (Ana, desde las 10:12)». Arranca sola cuando se
  libera un lugar; si espera otra sesión desde antes, va primero ésa. Si la herramienta de la sesión corta los comandos
  largos, conviene correr el portón de fondo: una espera cortada y repetida enseguida sigue contando desde donde quedó, y
  cortada no corre las pruebas ni los repos hermanos.
- **A los 30 minutos de espera** la tanda corre igual, y queda el renglón `heavy-run-cap` en `gates.log`. Una tanda que ya
  corre no se corta.
- **Sin la clave**, o en una máquina con una coordinadora designada (aunque se haya cerrado y espere su relevo), todo sigue
  como antes. Un valor mal escrito es «sin tope»,
  y el portón lo dice una vez por sesión.
- **Un entorno de pruebas declarado** (`stack.test_environments`) se prepara antes de la espera y queda levantado mientras
  espera.

## El fix técnico durable (por proyecto)

La disciplina de comportamiento no alcanza (un dev humano, o un agente futuro, puede correr la suite
completa igual). **Acotá los workers en la config** para que la suite completa **nunca** sature, aun
cuando se corra entera: <!-- censo: no es pauta -->

### Vitest (`vitest.config.ts`)

```ts
export default defineConfig({
  // ...
  test: {
    // Cap de workers — evita exhaust de RAM/CPU al correr la suite completa.
    // '50%' = mitad de los cores (4 en una máquina de 8). Override en CI con VITEST_MAX_WORKERS
    // (los runners de CI suelen tener más RAM y se benefician de más paralelismo).
    maxWorkers: process.env.VITEST_MAX_WORKERS ?? '50%',
    minWorkers: 1,
    // ...resto de la config
  },
});
```

- En máquinas con poca RAM relativa al nº de cores (típico: 16 GB / 8 cores con jsdom), `'50%'` es el
  balance. Si igual thrashea, bajar a un fijo (`maxWorkers: 3`) o `'40%'`.
- **Alternativa nuclear** (suites muy pesadas o CI con poca RAM): `fileParallelism: false` (corre los
  archivos en serie dentro de un worker) — más lento pero RAM mínima.

### Vitest — además del cap: atacar el COSTO, no solo el paralelismo (medido: 2.7x)

El cap evita el freeze pero no acorta la suite. Medido: de ~330s de pared los tests eran solo
97s — el resto era `collect` (768s: cada archivo re-evalúa el grafo de módulos entero) y
`environment` (244s: un jsdom por archivo). Diagnóstico: mirar el desglose que vitest imprime en
`Duration (transform … collect … tests … environment …)`. Si `collect >> tests`, el problema son
los barrels pesados, no tus tests. Fix validado (una suite 330s→120s, otra 39s→15s, 1719/1719 verdes):

```ts
test: {
  // Workers thread (más livianos que forks → menos RAM → menos riesgo de swap thrash):
  pool: 'threads',
  // Pre-bundlear UNA vez los barrels gigantes que cada archivo re-evaluaba módulo a módulo
  // (lucide-react solo ya son ~1500 módulos):
  deps: { optimizer: { web: { enabled: true, include: ['lucide-react', '<otros barrels pesados>'] } } },
}
```

**Descartados CON evidencia — no reintentar a ciegas:**
- `isolate: false` (la palanca más agresiva, archivos en ms): si la suite usa `vi.mock` per-file
  (lo normal en React), compartir el module registry entre archivos rompe en masa (~800 rojos en
  la suite medida). Solo viable re-arquitecturando los mocks (DI en vez de `vi.mock`).
- `clearMocks`/`restoreMocks`/`unstub*` globales como "higiene": destruyen los `vi.spyOn` de
  `beforeAll` → componentes renderizan vacío (`<body/>`) → falsos rojos masivos con síntoma
  "Unable to find element".
- Palanca siguiente si hace falta más: `environmentMatchGlobs` para correr stores/services/utils
  en `node` (sin jsdom), y fake timers en los archivos lentos que esperan timers reales.

**Gotcha de observabilidad**: una ejecución larga pipeada a `tail`/`head` deja ciego hasta el final.
Conviene mandarla a un archivo (`> /tmp/run.log 2>&1`) y leer el log. Lo mira la regla `salida-cortada` del freno de
pruebas, que avisa sin frenar (regla 5).

### .NET (`dotnet test`)

`dotnet test` paraleliza **por assembly** (no por test dentro del assembly, salvo `[Collection]`/
xUnit parallelization). El riesgo es menor, pero para suites grandes:

- Filtrar siempre durante iteración: `dotnet test --filter "FullyQualifiedName~<Clase>"`.
- Si hay varios proyectos de test, evitar `dotnet test` sobre la solución entera en iteración;
  apuntar al `.csproj` específico: `dotnet test tests/<Proj>.Tests/<Proj>.Tests.csproj --filter ...`.
- Para limitar paralelismo de xUnit: `xunit.runner.json` con `"maxParallelThreads": 2` o
  `"parallelizeAssembly": false`.

## El chequeo de mutantes: pruebas acotadas, nunca la suite

Al cerrar «Correr las pruebas», el chequeo de mutantes rompe el código nuevo a propósito y corre **sólo las pruebas que
la historia declara**, una vez por mutante, sobre una copia del repo. Nunca la suite entera: si no puede acotar, sale
«estructural» y no corre nada. <!-- censo: no es pauta -->

- **Qué recetas mutan:** Jest y Vitest (con el binario del paquete, `node_modules/.bin/…`), .NET (`dotnet test` con el
  `.csproj` de pruebas más cercano y un filtro por clase), pytest y `node --test`. Muta JavaScript/TypeScript, C# y
  Python. La receta se elige por la estructura del paquete, nunca leyendo una prueba.
- **Suites en bash:** si todas las pruebas que declara la historia son `*.test.sh`, corre cada una con `bash <suite>`;
  un mutante muere si la suite sale distinto de 0. No muta bash: un `.sh` declarado como código queda afuera, con su
  motivo. Mezclar suites en bash con pruebas de otra receta sale «estructural».
- **Sólo las pruebas de la historia:** con `node --test`, si cada archivo de prueba trae la marca `@story-<id>` de la
  historia, cada ejecución pasa sólo las pruebas con esa marca (el id va anclado: la marca de una historia no toma la de otra cuyo número empieza igual).
  Si un archivo no la trae, corre el archivo entero y lo dice. Una ejecución filtrada que no corre ninguna prueba es «no
  medido», no verde.
- **Una receta de la organización** (`stack.test_runners`) muta si declara `scoped`: el comando que corre sólo algunas
  pruebas, con `{files}` (los archivos) o `{classes}` (las clases de .NET). Sin `scoped`, el chequeo sale
  «estructural» y lo dice.
- **Cuándo frena:** sólo si ningún mutante murió (las pruebas no ejercen el código nuevo). Con `node --test` frena
  siempre. Con las demás recetas avisa y deja pasar hasta el 2026-11-18, para que cada equipo sume las pruebas que
  faltan; desde ese día frena igual. La receta de bash tiene su propia fecha: avisa hasta el 2026-11-30. Los
  sobrevivientes sólo avisan, con cualquier receta.
- **Los topes:** con el tiempo de cada suite medido en la máquina (el registro de tiempos del portón), cada ejecución
  tiene lo medido más la mitad (con techo de 10 min) y el total es eso por (1 + mutantes) (con techo de 20 min); con
  varias suites, manda la más lenta. Sin medida de alguna, los de siempre: .NET, 8 min en total y 3 min por ejecución
  (recompila en cada mutante); las demás, 3 min en total y 2 min por ejecución. Esos son también el piso de los
  medidos. Ninguna ejecución pasa lo que queda del total; el portón lo mata a los 22 min como red. Antes de la base
  imprime cuántos mutantes hay y cuánto puede tardar; una base que pasa su tope sale «no medido» con el tope y el
  tiempo medido.
- **La copia** no enlaza `bin/` ni `obj/`: .NET compila en la copia, nunca en el repo del dev.

## Suites que simulan la máquina del dev: la carpeta personal de prueba

Una suite que instala, dispara controles o hace commits de juguete escribe constancias en
`~/.claude/.tycon-pipeline/` (y `frenos.jsonl` sube al buzón y alimenta el tablero). Corrida con la HOME real,
esas constancias son falsas y se mezclan con las del dev; y un `git commit` con la HOME real lee el
`core.hooksPath` global del dev y corre **sus** ganchos. Motivo: sin una pieza común, cada suite arma
su HOME falsa a mano y a su manera, y alguna termina ensuciando los registros reales.

- Toda suite bash nueva de ese tipo usa `scripts/tests/lib/fake-home.sh` (con `source`):
  `fake_home_create <dir> [--installer]` arma la HOME falsa (y fija el arnés y agent-skills con lo que
  resolvía la real); se puede llamar una vez por caso, o dentro de una subshell para que no salga de ahí.
- El control es **evidencia positiva**: `fake_home_count <registro> <texto>` cuenta lo que quedó en la HOME
  falsa. Nunca «el registro real no creció»: las sesiones del dev escriben ahí al mismo tiempo. <!-- censo: no es pauta -->
- En `node --test`, lo mismo con `ponerCarpetaPersonal` (tests/lib/fake-home.js) o con `casaDePrueba()` (sección
  siguiente), nunca a mano: HOME temporal ANTES de los `require` (hay rutas que se fijan al cargar
  el módulo) y devuelta en `test.after`, con una afirmación positiva sobre la temporal.
- La carpeta del laboratorio se protege con `scripts/tests/lib/lab-guard.js`: en bash,
  `node "$RAIZ/scripts/tests/lib/lab-guard.js" "$BASE" <suite> || exit 1`; en `node --test`,
  `labGuard(BASE, '<suite>')`. Frena si la carpeta cae en un clon del arnés, en agent-skills o en `.claude`, y toma
  el nombre del lugar de `place.js`. Motivo: copiada a mano de una suite vieja, la guarda traía escrito el nombre del
  repo interno, y el control de lo publicado la frenaba recién en el pedido. `harness-place.test.js` frena la copia.

## Una sola casa de prueba

Una prueba que cambia `HOME` a mano casi siempre se olvida de algo: `USERPROFILE` (Windows lee ésa), las casas mudadas
(`TYCON_HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`), la carpeta de repos, la configuración global de git o las variables
que git les pasa a sus ganchos. Así una prueba pasaba en una máquina y fallaba en otra o en la CI. Motivo de una sola
pieza: con dos (`lab-home.js` e `isolated-run.js`, con código copiado) y cada prueba armando la suya, la próxima se
olvidaba de otra cosa.

- La casa es `casaDePrueba(nombre)` de `scripts/lib/lab-home.js`: una carpeta nueva fuera de la casa de la cuenta, con
  HOME y USERPROFILE propias, una carpeta de repos vacía, una configuración global de git propia (identidad fija, sin
  mantenimiento de fondo) y nada de la máquina ni del repo padre. Se lanza con `{ env: c.env }` y se borra con
  `c.limpiar()`. La corrida aislada de un humo (`isolated-run.js`) arranca de la misma base, `sinLaMaquina()`.
- Siguen valiendo los ayudantes de la carpeta personal (sección anterior): `fakeHomeEnv`, `conCarpetaPersonal`,
  `ponerCarpetaPersonal` y `fake_home_create`.
- El control del commit (`scripts/ci/check-staged-ci-rules.js`, regla de `scripts/lib/test-house-rule.js`) frena una
  prueba NUEVA o tocada que cambia `HOME` a mano. Si de verdad hace falta (una prueba de qué pasa sin HOME), se dice
  en un comentario `casa-de-prueba: <motivo>`. Las que ya existían están en
  `scripts/tests/fixtures/test-house-baseline.json`, una lista que sólo puede achicarse; la cuida
  `scripts/tests/test-house.test.js`.
- Lo que no ve: una prueba que no toca `HOME` y llama a un código que lee la casa real. Para ésas, el lanzador de las
  suites les da a todas una carpeta de repos vacía y una configuración de git propia, y a las portables una HOME
  vacía. Corrida suelta, fuera del lanzador, no tiene esa red: ahí manda esta regla.
- En Windows, los corredores hacen que `USERPROFILE` siga a `HOME` cuando una prueba cambia sólo `HOME`
  (`scripts/lib/suite-home-follow.js`, que carga `entornoDeSuite`). Es una red para las pruebas viejas, no un permiso:
  cada vez que actúa deja en la salida un renglón `HOME-SIN-USERPROFILE` con la suite, el programa y las dos carpetas, y
  ésa es la lista de lo que falta pasar a la casa de prueba. No alcanza a un programa que no recibe `NODE_OPTIONS`
  (`env -i`, un ambiente armado a mano, una prueba que la pisa) ni a una suite corrida suelta: en Windows, ésas leen y
  escriben en la carpeta personal de verdad.

## La carpeta temporal de una prueba

Una prueba que arma sus laboratorios con `mkdtemp` en la carpeta temporal del sistema y no los borra los deja ahí. Por
el portón o por el corredor portable no queda nada: cada suite recibe su TMPDIR y se borra al final. Lanzada sola
(`node --test <archivo>`, las reglas del commit y del empuje), quedan de a miles por día, y cada carpeta le da trabajo
al vigilante de archivos del sistema (fseventsd en macOS) con la máquina cargada.

- Una prueba de `node --test` que crea carpetas temporales carga, en su primera línea después de `'use strict'`,
  `skills/tycon-pipeline/scripts/tests/lib/own-tmp.js`. Le da al proceso su propia carpeta temporal (también a los
  hijos que heredan el ambiente) y la borra al salir. Va antes de cualquier `require` que lea `os.tmpdir()` al cargar.
- Los ayudantes que más pruebas usan (`window-passed.js`, `shell-path.js`, `path-forms.js`, `harness-copy.js`,
  `office-fixtures.js`, `console-paths.js` y `public-copy.js`) ya la piden, por `scripts/tests/lib/loose-tmp.js`: la
  prueba que carga uno arriba de todo no agrega nada. Esa pieza actúa sólo en una prueba que se lanza suelta; por un
  corredor no cambia nada.
- Un proceso que muere por una señal no llega a borrarla: queda una carpeta y no cientos. La borra la próxima prueba que
  tenga la suya, sin tocar la de una que sigue corriendo; si no, el barrido del arranque
  (`scripts/hooks/temp-sweep.js`).

## Una prueba no depende de un sha ni de una hora

Una prueba que sale roja de a ratos casi nunca tiene un error en lo que mide: tiene un dato que cambia en cada
corrida. Motivo: un rojo de azar traba pedidos que no lo causaron y enseña a reintentar en vez de leer.

- **Commits de laboratorio**: con fecha, autor y committer fijos (`GIT_AUTHOR_DATE`, `GIT_COMMITTER_DATE`), así el
  sha sale siempre igual. Un sha armado con la hora de la corrida tiene, por ejemplo, un prefijo de ocho caracteres
  sólo de dígitos más o menos 2 de cada 100 veces.
- **El mantenimiento automático de git, apagado** en todo laboratorio que hace `commit`, `fetch`, `push` o `merge`
  (`-c maintenance.auto=false -c gc.auto=0`, o `harness_lab_git` / `harness_lab_no_auto_maintenance` de
  `scripts/tests/lib/harness-lab.sh`). Desde git 2.55 queda corriendo de fondo después de que el comando volvió y
  toca el `.git` del laboratorio (`objects/maintenance.lock`, `info/refs`) mientras la prueba saca su huella.
- **El reloj**: la fecha se inyecta con la variable del programa que se prueba (`TYCON_TODAY`, `TYCON_…_NOW`). Si la
  prueba lee el reloj para otra cosa (medir cuánto tarda, nombrar un temporal), lo dice en un comentario
  `stable-data: <motivo>`.
- **Lo que se busca**, fuera del dato que cambia: un número corto buscado en una salida que trae una hora con
  milésimas o un sha lo encuentra ahí de a ratos. Se busca el número suelto, en su campo.
- **Una sola foto**: si la prueba compara una huella y después lista lo que cambió, las dos salen de la misma
  recorrida; si no, un rojo puede salir sin decir qué cambió.

`scripts/tests/stable-test-data.test.js` frena las pruebas NUEVAS que crean commits sin fechas fijas o sin apagar el
mantenimiento, o que leen el reloj sin inyectarlo ni declararlo. Las fechas y el mantenimiento se buscan en el código,
no en los comentarios. La declaración `stable-data: <motivo>` vale sólo escrita en un comentario y exime al archivo de
las dos reglas: es para el archivo que necesita fechas que cambian a propósito (una prueba del orden por fecha) o que
nombra las formas en sus textos, como el propio control. Las que ya existían están en
`scripts/tests/fixtures/stable-test-data-baseline.json`, una lista que sólo puede achicarse. El control mira el texto
y no ejecuta: no ve un sha o una hora que llegan por otro camino (un archivo que escribió otro guion, el `git log` de
un repo ajeno), ni el commit de una función que envuelve a git y se llama sin ninguna opción (`g "$R" commit`). Tampoco
distingue un comentario al final de un renglón o un texto entre comillas que nombran `GIT_AUTHOR_DATE` de la fecha
fijada de verdad, y toma por comentario un renglón de un texto de varias líneas que empieza con `//` o `*`. Ahí manda
esta regla.

## Checklist rápido antes de correr tests

- ¿Estoy iterando? → **solo el archivo tocado**, con filtro.
- ¿Voy a correr la suite completa? → en un repo que acota el portón (`test_gate`), **no**: la corre la CI del pedido.
  En los demás: ¿es el portón de `/tycon-merge-to-main`, el `test-gate.sh`
  del pipeline o lo pide el dev? Si no → **no**. ¿Ya la corrí en este diff, o hay subagentes
  corriendo? Si sí a cualquiera → **no**.
- ¿El proyecto tiene cap de `maxWorkers` en la config? → si no, **agregarlo** (es el fix durable).
