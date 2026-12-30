# El portón de CI — lo que igual se verifica cuando el commit ya llegó al servidor

En inglés: [ci-gate.en.md](ci-gate.en.md).

**Qué significa su visto bueno: hay archivos con el nombre correcto y lo que el servidor verificó él mismo; el servidor no re-ejecuta nada.**
Cada chequeo dice su nivel en la salida y en `--json` (`verificacion`): «verificado por el servidor», «archivo
presente», «ejecución registrada» o «no medido». Un ✅ no quiere decir «se probó».

> **Adopción, medido el 2026-08-31** (el piloto de un producto del equipo es del 2026-08-30): 13 repos de cuatro
> productos, código y especificaciones, y el portón vigilaba 470 de 470 historias (33 antes de corregir **dónde**
> estaba instalado: la trampa (c), más abajo). Es una medición de esa fecha, no el estado de hoy: el de hoy lo
> dice cada noche el inventario de adopción (§«Dónde no está: el inventario de cada noche»).
>
> Con "un solo dev, siempre en la misma máquina, con el arnés puesto", un control cuyo caso no
> existe es ceremonia. El portón se adopta porque **el equipo son varias personas, a veces sobre
> el mismo proyecto**.
>
> **Bloqueante desde el primer día**, no en modo aviso: en modo aviso, si el portón no puede ni
> arrancar (un permiso), el merge pasa igual, con apariencia de control instalado. "No pude ni
> arrancar" y "corrí y avisé" son resultados distintos, y el aviso no los distingue. Frena sólo donde la rama
> principal exige su compilación (la política de rama en Azure, el control requerido en GitHub).

## Lo que el portón NO resuelve

- **No re-ejecuta nada**: no compila, no corre pruebas, no levanta la app. Lo que corrió, corrió en la máquina del dev.
- **De lo que dice la evidencia de cierre sólo lee si declara FAIL**: una evidencia que dice «hola» pasa (nivel
  «ejecución registrada: no declara FAIL»), aunque la corrida no haya probado nada.
- **Lo escrito en la máquina del dev no tiene procedencia**: el registro de autoría y el de aprobaciones son «ejecución
  registrada»: tienen forma válida, no prueban quién los escribió.
- **La exención no se firma en el servidor**: se exige y se muestra su razón (`<campo>_reason`). Una exención sin razón
  avisa hasta el 2026-12-03 y frena desde ese día (`exencion-sin-razon`). La firma del dueño viaja en el repo: una
  exención que el diff agrega a una historia, en cualquier estado, frena sin su renglón en `.tycon/exemptions.jsonl`
  (`exencion-sin-constancia`). Ese renglón lo anota el arnés cuando el dueño firma la exención sobre la historia; una
  exención escrita a mano, por consola o con un parche no lo trae. El renglón no prueba quién lo escribió: los frenos de
  escritura de la máquina no dejan escribirlo a mano. Cada renglón nuevo trae además el registro del cuadro del dueño
  (`constancia-sin-cuadro`, §«Las constancias nuevas y el cuadro del dueño»), que tampoco es una llave.
- **La evidencia atada al cambio no prueba que la evidencia sea verdadera**: detecta una edición posterior o una
  evidencia anterior al código (§«La evidencia atada al cambio»).
- **Es opt-in por repo**: un repo sin el pipeline, o sin la política que lo exige, no tiene red del servidor y no da
  error. Lo cuenta el inventario de cada noche.
- **Sólo mira historias que pasan a `review`/`done`**: un cambio de código que no toca una historia pasa (§«Lo que este
  control NO cubre»).

## Dónde no está: el inventario de cada noche

`scripts/nightly/gate-adoption/gate-adoption.js` lee por la API de Azure DevOps (los proyectos de la organización) o
de GitHub (la organización), sin clonar, y da un estado por repo:

| Estado | Qué quiere decir |
|---|---|
| `requerido` | la rama principal exige una compilación cuyo YAML nombra `tycon-ci-gate.js` |
| `requerido-con-escape` | lo mismo, y ese YAML trae `continueOnError: true`, `continue-on-error: true` o `\|\| true` en una línea que no es comentario (en cualquier paso: el guion no separa pasos) |
| `pipeline-sin-política` | hay una compilación cuyo YAML lo nombra y la rama no la exige |
| `sin-portón` | ningún YAML lo nombra |
| `no-aplica` | repo vacío, archivado o sin rama principal |
| `no-medido` | la API no contestó, contestó un error o un 403, o el YAML no se pudo leer. Nunca `sin-portón` |

`requerido` no prueba que el portón corra de verdad: dice que la rama exige una compilación cuyo YAML lo nombra. No
mira si la definición de la compilación está habilitada ni si el paso que lo nombra se ejecuta.

Además, la cuenta es la de los repos que la credencial ve. Sin credencial no se mide nada y la línea sale `?` (GitHub
listaría sólo los repos públicos); una credencial sin alcance sobre los repos privados los deja afuera sin error, y eso
no se puede detectar desde la API.

El detalle por repo queda en el registro del pipeline; al resumen diario llega una sola línea, sólo con números:
`Portón de CI (repos): requerido N · con escape N · pipeline sin política N · sin portón N · no aplica N · no medido N`
(`?` si la lista de repos no se pudo leer entera). Mide la rama principal de cada repo. Con Azure y GitHub a la vez, la
línea es la suma de las dos; si a una le falta la suya, sale `?`. Lo corre la revisión nocturna (`production-watch.yml`) cuando la
organización carga sus parámetros: `gateAdoptionAzureProjects` (proyectos separados por coma) o
`gateAdoptionGithubOrg`. Con GitHub, la compilación nocturna necesita además la variable secreta `GH_TOKEN`, con lectura
sobre los repos privados de la organización.

## La versión del portón que baja cada organización

Las dos plantillas del repo de historias (`stories-gate.yml`, Azure y GitHub) bajan el arnés de `main` por defecto e
imprimen el commit que usaron, para poder reproducir un veredicto viejo. Para fijarla, una variable: `harnessRef` en
Azure, la variable del repo `TYCON_HARNESS_REF` en GitHub (rama, etiqueta o commit). Quien la fija queda atrás en los
arreglos hasta que la sube.

## Qué chequea — y por qué sólo esto

`scripts/ci/tycon-ci-gate.js`, 0 dependencias, sin red, sin modelo. Únicamente lo que se puede
decidir **con el repo y nada más**: un control que necesita el estado de la sesión
(`~/.claude/…`), la base de engram o un servidor local **no puede correr acá**, y fingir que sí
sería peor que no tenerlo.

| Chequeo | Qué atrapa |
|---|---|
| **Frontmatter legible** | Una story cuyo frontmatter no cierra. Las tools del arnés no dan error con eso: la **saltean en silencio** (medido en un producto del equipo: 4 stories invisibles durante 2 meses, una tapando una deuda de evidencia). |
| **Evidencia de cierre** | Una story que pasa a `review`/`done` sin su `.advisors/dod-runtime/<id>-*.md` **en el repo** (un `.md` real: la matriz por AC, el self-audit y el plan manual no cuentan — 2026-09-05). Es la mitad del gate local que no depende de la sesión. Si el código vive en otro repo, la evidencia igual nace acá: ver §"Stories en un repo, código en otro". Escape declarado: `dod_runtime_exempt: true` + razón, que lo decide la persona (el arnés le pide la firma `marker.js sign-file dod_runtime_exempt <historia>` en cualquier estado, también al crear la story). La evidencia se busca en git (en el índice con `--staged`), y de lo que dice sólo se lee si declara FAIL (§«Límite conocido»). |
| **Evidencia atada al cambio** | En el pedido, una evidencia de cierre anterior al código declarado que el pedido cambia (`evidencia-vieja`), o un registro de humos cuyas salidas o capturas no son las que anotó (`registro-de-humo-inconsistente`). Usa la regla del freno local (`evidence-vs-commit.js`); sin ella, o sin respuesta de git, `evidencia-no-comparada`. Avisa hasta el 2026-12-09 y frena desde ese día (§«La evidencia atada al cambio»). |
| **Constancia de revisores** | Una story que pasa a `done` sin una corrida del pipeline en el repo (`.advisors/pipeline-runs/<id>-…`). Es el ADVISORS-GATE del pre-commit en su mitad verificable desde el servidor (la otra mitad vive en el `gates.log` local). Escape declarado: `advisors_exempt: true` + razón, que lo decide la persona (el arnés le pide la firma `marker.js sign-file advisors_exempt <historia>` y deja su renglón en `.tycon/exemptions.jsonl`). |

| **Índice de memoria** (2026-09-17) | Un cambio que deja la memoria de engram a medio declarar: entradas que la rama base declara y este cambio ya no, o archivos de memoria nuevos sin entrada. `engram sync --import` lee el ÍNDICE, no la carpeta, así que un archivo sin entrada **no existe para las demás máquinas y no da error**; y una entrada perdida no vuelve sola. Mismo criterio que el freno del commit (`scripts/lib/manifest-engram.js`) y misma asimetría: lo que este cambio ROMPE frena, lo heredado y lo no comparable avisan. Sólo lee algo si el diff toca `.engram/`. **Acá importa especialmente**: es lo único que ve los commits hechos fuera del asistente — la web de Azure, otra máquina, un hook salteado. |
| **Registro de autoría** (2026-08-30) | Una story que pasa a `done` sin decir **quién la implementó y quiénes la revisaron** — o diciéndolo mal. Es la respuesta del arnés al *play* del playbook "que un revisor con IA mire cada PR en CI": acá la revisión ya ocurre antes del PR y con más contexto, así que en vez de re-revisar en el servidor se **verifica** que la hizo otro. Frena si: falta el `review-roster.json` del run (a partir del corte), si el que implementó figura como revisor, o si el archivo no se puede leer. **Un advisor con hallazgos que el registro no lista AVISA y no frena desde el 2026-09-22**: en sus dos apariciones falló la regla y no lo que vigila —una vez con las fuentes que escribe el propio pipeline; otra, con la vuelta o el modelo pegados al nombre del revisor, frenando 5 stories sanas de un pull request—, y cero atrapadas reales. Se baja y no se borra porque un control cuyas únicas fallas son propias termina apagado entero con la exención `advisors_exempt`, y ahí se pierden las tres que sí sirven. Vuelve a frenar con `TYCON_ROSTER_NAMES=block`; la causa se ataca eligiendo el firmante de los revisores que corrieron, en vez de tipearlo, y con eso se revisa si vuelve a frenar o si sobra. Escape: el mismo `advisors_exempt: true` + razón. |
| **Registro de aprobaciones** (2026-10-19) | Una story que pasa a `review`/`done` con una aprobación de un **agente anotada como de una persona**. Cada corrida deja `approvals.jsonl`: qué se aprobó (el plan, la maqueta, cada AC imposible de verificar, la exención de un CRITICAL), cuándo, el commit, el tipo y quién. Dos tipos: **manual** (una persona con nombre, `--approved-by <correo o usuario>`) y **automática** (un agente con cuál y su modelo, o una regla). Lo que aprueba un agente por delegación de una persona es automático y nombra la delegación (`--delegated-by <persona> --agent "<nombre> (<modelo>)"`); sin tipo o sin quién, automática «sin nombrar». Frena siempre si una línea manual nombra a un agente, una regla, una delegación o a nadie, o si el registro no se lee. Frena también si una corrida que llegó a los revisores **y declara anotar aprobaciones** (su `review-roster.json` trae `registro_aprobaciones`, que pone el arnés desde que anota aprobaciones) no trae el registro, o lo trae sin la línea del plan. Sin esa marca —un dev con el arnés de antes, cuyo portón en CI ya es el nuevo— la falta avisa y no frena: la fecha no dice qué arnés corrió en la máquina. Lista cuántas fueron manuales y cuántas automáticas. Ante la duda, automática: quien es persona se nombra con su correo. **Límite**: el registro distingue tipos, no prueba identidad — un agente que escribe el correo de una persona en `--approved-by` queda manual; lo único firmado de verdad es lo que pasa por la terminal (la matriz, `runtime-waiver`). La exención `advisors_exempt` con su razón, que la persona firma sobre la historia, perdona que falte el registro, no una línea mala. |
| **Constancias con su cuadro** | Una constancia nueva que firma una persona (un cambio de control, una exención, una exención en vivo, una aprobación manual) sin el registro del cuadro con que el dueño la aprobó, o con uno que no es de esa línea (`constancia-sin-cuadro`). En `aviso` la lista y pasa; en `freno` frena (§«Las constancias nuevas y el cuadro del dueño»). |
| **Modo de trabajo** | Un pedido cuyos registros del modo no se pueden leer (`modo-sin-registro`), con un registro que no vale (`modo-registro-rechazado`), que cambia o borra uno de la base (`modo-registro-cambiado`) o cuya línea «Modo de trabajo» no es la del registro (`modo-linea-distinta`). Muestra el modo y lo que no tuvo. Un pedido sin modo elegido no frena por eso. Va por fases según la fecha del grupo del repo: apagado no lee nada (§«El modo de trabajo del pedido»). |
| **Pruebas sin rutas de la máquina** (2026-12-02) | Una prueba que el pedido agrega y que carga algo de una ruta de una máquina (`/home/…`, `/Users/…`, `C:\Users\…`) o de la carpeta del arnés instalado (`prueba-con-ruta-de-maquina`, con `scripts/ci/check-test-machine-paths.js`). Pasa en la máquina del dev y en esta CI da «Cannot find module». El ayudante de la capa se copia al repo con `qa-guide.js vendor-layer-probe --to <ruta>`. Sólo en el servidor: en el commit lo corre el freno de commit global. Verificado por el servidor; «no medido» con su porqué sin el control, en el repo del arnés o si git no contesta. |

🔴 **El corte por fecha es mecánico y sin configuración**: el nombre del run dir trae su timestamp
(`<id>-YYYYMMDD…`). Un run anterior al estreno de la pieza no puede tener registro, así que su
ausencia sólo avisa; de ahí en adelante frena. Un registro **presente y malo** frena siempre, haya
corte o no: dato malo es peor que dato ausente. (Override sólo para pruebas: `TYCON_ROSTER_CUTOFF`.)

🔴 **Lo que el portón NO puede verificar, dicho acá para que nadie lo lea de más**: el registro es
una constancia **auto-declarada por la máquina** del dev — CI no ve `~/.claude/`. Server-side sólo
se comprueba coherencia interna (que el registro exista, sea válido, y concuerde con los hallazgos
del mismo run). El cruce que de verdad lo hace difícil de falsificar —el registro committeado
contra el ledger de spawns REALES que escribe el hook— vive en el pre-commit, en la máquina, y
tiene su propia salida escrita (`"sin_testigo": "<motivo>"` dentro del archivo, que viaja en el
diff y se puede contar). Ver `lib/review-roster.js` del skill `tycon-pipeline`.

**Qué NO chequea, a propósito**: el criterio de los revisores (eso es otro problema),
el lint de config (vive en el pipeline, que no está en CI), y nada que necesite correr la
app. Un portón que promete más de lo que puede cumplir es el mismo defecto que vino a cerrar.

🔴 **El detector de "esto es una story" se IMPORTA de `lint-story-frontmatter.js`, no se
reescribe.** Un detector propio da falsos positivos:
toma por story rota un reporte de medición que declara `story:` en el cuerpo, sin frontmatter.
Medido en el lint local: su criterio anterior habría rechazado 331 de
los 1608 `.md` de un repo del equipo. Hay un caso del autotest que lo fija.

## Lo que este control NO cubre — vigila el CIERRE, no el ENVÍO

El portón se activa cuando un cambio **declara** una historia `review`/`done`. Si alguien
implementa, sube el código y **no toca la historia**, no hay declaración: el portón no pide nada y
el cambio pasa. Verificado en laboratorio el 2026-08-31 con el portón real (`0 .md mirados`,
exit 0).

🔴 **Y el hueco cae justo sobre el caso que el portón vino a cubrir.** Existe para el que NO tiene
el arnés puesto —otra máquina, la web de ADO, hooks salteados—, y ése es el mismo que tampoco se
va a acordar de cerrar la historia. Cubre a quien sigue el proceso a medias, no a quien no lo
sigue.

Lo cerraría otra regla —**un cambio de código tiene que nombrar una historia**—, que ataca el
envío en vez del cierre. Antes de escribirla hay que **medir** cuántos cambios reales del equipo
hoy no nombran ninguna: si son muchos, frena a todos el primer día y termina apagada.

**Se mide cada noche, sin frenar ni avisar a nadie.** El nocturno de métricas corre
`scripts/metrics/story-reference.js` sobre los repos de código de `repos.json`: cuenta las entradas a
`main` de los últimos 28 días que no nombran una historia, por repo, por persona y por tipo. El número
se ve en la ficha «Cambios de código sin historia» del tablero (pestaña Proyectos; al abrirla, las
tablas) y en la misma ficha del sitio. Con ese número se decide si hace falta la regla que frena.

## Stories en un repo, código en otro — la evidencia nace en el repo de la STORY (2026-09-05)

**Por qué.** Un producto puede tener las stories en un repo y el código en otros.
Si el pipeline corre parado en el repo del código, ahí deja la evidencia de cierre;
el freno local la acepta porque el `.tycon/advisors.yaml` del repo de stories declara esos repos como
compañeros. Pero **este portón sólo mira el checkout del PR**, a propósito (arriba: "sólo lo que
se decide con el repo y nada más"), así que cuando la story pasa a `review` en su repo el
servidor no encuentra nada y el pull request sale rojo. Copiar los archivos a mano no es salida:
si el `.gitignore` del repo de stories excluye `.advisors/` entero, ni siquiera se pueden subir sin forzar.
Medido: **los cinco repos de specs** de la organización tenían el mismo muro.

**La regla.** La evidencia de cierre **nace en el repo git que CONTIENE la story**, aunque el
código esté en otro. No se copia: el ledger de smokes crece con cada corrida y dos copias
divergen. El pipeline lo resuelve solo (`pipeline.js evidence-dir --story <spec> --repo <repo>
--plain`, y el marker lo guarda en `evidenceDir`); el paso «Probar en vivo» usa ese directorio en todos los
runners (macro, gate E2E, smoke-run). Para el freno local no cambia nada: la evidencia del repo
de la story es "propia" por definición. Para `done`, el arnés **proyecta** al repo de la story
sólo `review-roster.json` y `findings.json` de la corrida (`write-findings` y el hook
`on-advisor-run.js`), y `approvals.jsonl` (marker.js), que es lo que este portón exige; los reportes pesados de cada advisor se
quedan donde corrió el pipeline. Viaja también el plan aprobado, para quien revisa el pull request, retoma la story en
otra máquina o la audita cerrada; el portón no lo exige. Viaja la copia que se deja al aprobarlo
(`step-02-plan-aprobado.md`); el borrador (`step-02-bmad-plan.md`) no, ni con `git add -A`. A un repo con el bloque de antes, el
preflight le agrega sólo esa línea.

**Lo que tiene que dejar viajar el `.gitignore` del repo de specs** (es el bloque canónico que el
preflight agrega a un repo sin decisión previa; a uno que ya tiene `.advisors/` a secas sólo le
AVISA, no se lo pisa):

```gitignore
**/.advisors/*
!**/.advisors/dod-runtime/
!**/.advisors/pipeline-runs/
**/.advisors/pipeline-runs/*
!**/.advisors/pipeline-runs/*/
**/.advisors/pipeline-runs/*/*
!**/.advisors/pipeline-runs/*/review-roster.json
!**/.advisors/pipeline-runs/*/findings.json
!**/.advisors/pipeline-runs/*/approvals.jsonl
!**/.advisors/pipeline-runs/*/step-02-plan-aprobado.md
.dashboard/
```

(Las dos líneas del medio —tapar los hijos directos de `pipeline-runs/` y re-incluir sólo los
directorios de corrida— hacen falta: sin ellas viajan archivos
sueltos como `timing-dump-*.json`, y la sonda del preflight cae justo en ese hueco y vuelve a
agregar el bloque en cada `start`.)

`.advisors/` a secas **anula** cualquier negación de abajo (git no re-incluye nada dentro de un
directorio excluido).

**Y el portón no acepta *cualquier* `<id>-*` como evidencia.**
Una copia de sólo `<id>-runtime-matrix.md` —que lista los ACs
**incluidos los sin evidencia**— o un `<id>-self-audit.md`, que el agente escribe libremente, lo
pondrían verde sin una corrida real detrás. Aplica el mismo criterio que el freno local: un
`.md` con el prefijo de la story que no sea la matriz, el self-audit ni el plan de prueba manual.
Rojo previo verificado en el selftest.

## La mudanza de historias de otro repo

**Por qué.** Un producto puede pasar historias ya cerradas de un repo a otro (por ejemplo, de `backend/specs` a
`project/specs/stories`), con su texto igual y su evidencia. En el repo nuevo cada una aparece nueva en `done`, y el
portón le pide todo lo de un cierre: la constancia de cada exención, el registro de aprobaciones, la carpeta de
revisores, el registro de autoría. Ya los tuvo, en el repo de origen. Sin una salida, la mudanza de unas 60 historias
pedía unas 40 firmas, y algunas eran exenciones de revisión para historias que sí se revisaron.

**La salida: un manifiesto y la aprobación del pedido.** El pedido de la mudanza trae un manifiesto,
`.tycon/story-moves/<nombre>.json`, con el repo y el commit de origen y la huella (sha256) de cada archivo que se muda.
El dueño del código aprueba ese pedido en la plataforma del equipo, como cualquier cambio de control, y ésa
es la única firma. No hay constancia propia. El servidor de destino no puede leer el origen: la comparación con el
origen la hace la herramienta que arma el manifiesto, en la máquina que tiene los dos repos.

```bash
# en el repo destino, con la mudanza ya copiada (commiteada en la rama o en el índice)
node scripts/tools/story-move-manifest.js --from ../backend --commit origin/main --to . \
  --name parte-2 --source-name backend [--base origin/main]
```

La herramienta busca cada archivo que el destino agrega en el árbol del commit de origen, por su contenido exacto. Los
idénticos van al manifiesto; los que no, los lista aparte y no van, y el portón los revisa con las reglas de siempre.

**Qué acepta el portón, y qué sigue frenando.** Una historia cuenta como mudada, y el portón no le revisa evidencia,
exenciones ni revisores, si se cumplen todas estas condiciones:

- el manifiesto lo agrega **este** pedido. Uno que ya estaba en la base no acepta nada nuevo;
- cada archivo del manifiesto es nuevo en el repo (ni estaba antes ni es un renombre) y tiene esa huella. Con uno solo
  distinto, el manifiesto no acepta ninguna historia y frena (`mudanza-no-coincide`). Si no se puede leer, también
  frena (`mudanza-ilegible`);
- su número de historia (sin contar comillas, espacios ni mayúsculas) no estaba en el repo antes del pedido ni está en la
  punta de la base;
- toda la evidencia de su clave que el pedido agrega o cambia (`.advisors/dod-runtime/<clave>*`,
  `.advisors/pipeline-runs/<clave>*/`) está en el manifiesto. Si el pedido trae otra evidencia, la historia vuelve a sus
  reglas, con un aviso que dice por qué (`mudanza-no-aplica`).

La salida del portón lista las historias mudadas con su origen, y en `--json` van en `mudanzas`. Su nivel de
verificación es «ejecución registrada», nunca «verificado por el servidor»: que lo que llega coincide con el manifiesto
lo comprueba el servidor; que el manifiesto dice la verdad sobre el origen lo vale la aprobación del pedido.

**El commit de la mudanza también la reconoce.** El lint de historias del commit
(`scripts/lib/lint-story-frontmatter.js`, el que corre el `pre-commit` del repo destino) lee el mismo manifiesto con el
mismo criterio (`scripts/lib/story-move.js`): una historia que nombra un manifiesto agregado en ese commit, nueva en el
repo y con su huella, con un número que el repo no tenía y sin evidencia suya fuera del manifiesto, no «nace» en ese
commit. Cuenta el manifiesto que entra en ese commit: con `git commit -- <archivo>`, el preparado aparte no. Las reglas de una historia nueva (la causa de un seguimiento, los archivos
a modificar, una tanda cerrada en `done` con pendientes) se le avisan como a una vieja, en vez de frenar el commit. Sin
el manifiesto en el commit, o con un archivo que no coincide, la historia vuelve a sus reglas.

**Lo que no se muda así.** Los `approvals.jsonl` con líneas manuales son constancias firmadas: en el repo nuevo
piden su cuadro (`constancia-sin-cuadro`), y esa regla no la tapa ningún manifiesto. Una historia mudada no los
necesita, porque el portón no le pide el registro de aprobaciones: se quedan en el origen.

## Adopción — las dos trampas

**(a) El `--base` tiene que ser el destino del PR, no un punto viejo de la historia.** El portón
juzga UN DIFF, no el repo. Corriéndolo contra `HEAD~40` en repos reales aparecen decenas de
hallazgos — pero son historia anterior a que los gates locales existieran, no deuda del PR. Con el
base correcto (la rama destino, o el commit anterior en un build de `main`), sólo se juzga lo que
ese cambio trae.

**(b) El portón frena desde el primer día, y por eso el `--base` importa.** La etapa que se instala
(el snippet de abajo y `stories-gate.yml`) no lleva `continueOnError`: un rojo frena el PR. Lo que
ya está en `main` no lo pone en rojo, porque sólo juzga las historias que el cambio lleva a
`review`/`done` contra la rama destino (la trampa (a)). Con un `--base` viejo, en cambio, frena a
todo el mundo el primer día, y ésa es la vía rápida a que alguien lo apague.

**(c) 🔴 EL PORTÓN SE INSTALA DONDE VIVEN LAS STORIES, NO DONDE VIVE EL CÓDIGO.**

Es la trampa más cara de las tres, porque **no se ve**: el portón se instala, corre, no encuentra
nada y sale **verde**. La etapa dice "Controles del arnés: OK" y eso se lee como *revisé y está
bien*, cuando en realidad significa *no había nada que revisar*.

El portón juzga **un diff**: busca stories que se declaran `review`/`done` en ESE cambio. Si las
stories del producto viven en el repo de especificaciones —que es lo habitual— y el
portón está sólo en el repo de código, entonces **el cambio que hay que frenar ocurre en un repo
donde el portón no está**. Medido el 2026-08-31, con el portón ya instalado un día antes:

| Producto | Stories en repos de CÓDIGO | Stories en repos de ESPECIFICACIONES | Cubiertas |
|---|---|---|---|
| Producto A | 33 (Backend) | 23 | 33 de 56 |
| Producto B | 0 | 345 | **0 de 345** |
| Producto C | 0 | 49 | **0 de 49** |
| Producto D | 0 | 20 | **0 de 20** |

**Antes de instalarlo, contá.** Uno por repo del producto, sobre `origin/main` (no sobre la copia
local — una rama atrasada da un número plausible y equivocado):

```bash
git ls-tree -r origin/main --name-only | grep '\.md$' | while read f; do
  git show "origin/main:$f" | head -12 | grep -q '^story:' && echo x
done | wc -l
```

El repo de especificaciones no compila nada: su pipeline es **una sola etapa**, el portón, con
`trigger: none` + `pr: none` (lo encola la política de validación por build). Y necesita su propia
política de rama, si no el cambio entra por push directo y no pasa por nada.

## 🔴 Los DOS permisos que hay que dar en Azure DevOps — y el segundo NO da error claro

Los dos permisos (y el del bump, que es otro y va antes de la política), con las llamadas a la API, están en
`guides/integrations/ado-in-the-core.md`, §«El portón de la CI: los dos permisos».

## El snippet (Azure DevOps)

Éste es el que corre de verdad en los 13 repos (2026-08-31). 🔴 Va **DENTRO** del bloque
`resources:` que el repo ya tenga: un segundo `resources:` de primer nivel es error de compilación
y el run muere sin dejar rastro de etapas.

```yaml
resources:
  repositories:
    - repository: tcg
      type: git
      name: <proyecto-del-arnés>/<repo-del-arnés>   # dónde vive la copia del arnés en tu organización
      ref: refs/heads/main

stages:
  - stage: HarnessGate
    displayName: 'Controles del arnés (solo PRs)'
    dependsOn: []
    condition: eq(variables['Build.Reason'], 'PullRequest')
    jobs:
      - job: TyconGate
        displayName: 'tycon-ci-gate (bloqueante)'
        steps:
          # Con DOS checkouts, cada repo cae en su propia subcarpeta de $(Build.SourcesDirectory)
          # — por eso las rutas de abajo NO usan $(Build.SourcesDirectory) a secas.
          - checkout: self
            fetchDepth: 0
            # 🔴 Sin esto el `git fetch` de abajo NO tiene credenciales y falla con
            # "could not read Username". Con `|| true` encima, ese fallo era invisible y el
            # portón funcionaba de casualidad (fetchDepth: 0 ya trae la rama destino).
            persistCredentials: true
          - checkout: tcg
          - task: NodeTool@0
            inputs:
              versionSpec: '24.x'
          - script: |
              set -u
              GATE="$(Build.SourcesDirectory)/<repo-del-arnés>/scripts/ci/tycon-ci-gate.js"
              REPO="$(Build.SourcesDirectory)/$(Build.Repository.Name)"
              # La variable trae a veces `refs/heads/main` y a veces `main`: se normaliza, porque
              # un --base mal armado hace que el portón juzgue historia vieja y no este cambio.
              TARGET="$(System.PullRequest.TargetBranch)"
              TARGET="${TARGET#refs/heads/}"
              if [ ! -f "$GATE" ]; then
                echo "##vso[task.logissue type=error]No se encontró el portón en $GATE — un control ausente NO es un control aprobado"
                exit 1
              fi
              if ! git -C "$REPO" fetch --no-tags origin "$TARGET"; then
                echo "##vso[task.logissue type=warning]No se pudo actualizar origin/$TARGET — se usa lo que trajo el checkout"
              fi
              if ! git -C "$REPO" rev-parse --verify -q "origin/$TARGET" >/dev/null; then
                echo "##vso[task.logissue type=error]No existe origin/$TARGET en el clon — el portón no puede comparar contra la rama destino del PR"
                exit 1
              fi
              node "$GATE" --repo "$REPO" --base "origin/$TARGET"
            displayName: 'tycon-ci-gate (--base = rama destino del PR)'
```

🔴 **`condition` y no `succeeded()` en los stages que dependen de éste.** En `main` el portón queda
`Skipped`, y `succeeded()` evalúa la CADENA entera: un `Skipped` la envenena y el stage siguiente
no corre NUNCA en `main` — sin error visible. Se chequea el resultado de la dependencia DIRECTA y
se acepta `Skipped` explícitamente:

```yaml
    dependsOn: [HarnessGate]
    condition: in(dependencies.HarnessGate.result, 'Succeeded', 'SucceededWithIssues', 'Skipped')
```

Y **todo stage que declaraba `dependsOn` implícito hay que revisarlo**: un stage sin `dependsOn`
depende del ANTERIOR, así que al insertar el portón cambia de padre. Medido tres veces, en tres
productos: el stage de `Build` colgaba de `SecurityScan`, y al volver ése "solo PRs",
`main` habría dejado de construir NADA, sin un solo error.

## Permisos cross-project — con el scope de jobs CERRADO (medido en un producto del equipo, 2026-08-31)

Con Azure DevOps, los tres permisos y su verificación (con las llamadas a la API) están en
`guides/integrations/ado-in-the-core.md`, §«El portón de la CI: permisos entre proyectos».

## El mismo control, ANTES del commit (`--staged`, 2026-09-04)

Con `--staged` el portón mira **lo que está por commitearse** (el índice de git) en vez del diff
contra una rama. Mismo criterio, mismo mensaje, mismos escapes — diez segundos antes y en la
máquina. Va en el `.githooks/pre-commit` del repo, que el hook global del arnés ya delega:

```bash
GATE="$TYCON_GUIDES_DIR/scripts/ci/tycon-ci-gate.js"
if [ ! -f "$GATE" ]; then
  echo "⚠️  No encontré $GATE — se saltea el portón del arnés (el del pull request igual lo mira)." >&2
  exit 0
fi
if ! node "$GATE" --repo "$(git rev-parse --show-toplevel)" --staged; then
  echo "⛔ COMMIT RECHAZADO — el portón del arnés (el motivo está arriba)." >&2
  exit 1
fi
```

🔴 **Por qué hace falta, si el freno local ya existía.** El freno equivalente
(`on-pre-commit.js` del skill `tycon-pipeline`) es un hook **de Claude Code**: sólo se dispara si
el `git commit` pasa por su herramienta. Un commit desde la terminal, desde el botón de VS Code,
desde Codex o desde la web de Azure DevOps se lo saltea **sin enterarse** — no hay error, no hay
rastro, el commit sale y listo. Esto lo corre **git**, que corre siempre.

Sin el freno en git, una story puede entrar
declarándose `review` con su código sin pushear a ningún repo, y el rojo llega
recién al pull request, después del push. Con el freno en git, ese commit no se hace.

**Diferencias con el modo servidor, todas deliberadas:**

| | servidor (`--base`) | máquina (`--staged`) |
|---|---|---|
| lo nuevo | el commit (`HEAD`) | el índice (`git show :ruta`) |
| lo de antes | la rama destino del pull request | el último commit (`HEAD`) |
| alcance | todo lo que el pull request agrega | sólo lo que este commit agrega |
| dónde busca la evidencia | lo que trae el commit | el índice: lo que el commit va a llevar |

Lo ya commiteado **no se vuelve a reclamar**: si mordiera en cada commit por una story cerrada hace
semanas, el freno se apagaría en una semana. Y `--staged` **ignora `--base`** a propósito: en un
pre-commit lo de antes es siempre el último commit, no una rama remota.

## Correrlo a mano

```bash
node scripts/ci/tycon-ci-gate.js --repo ~/SourceCode/MiRepo --base origin/main
node scripts/ci/tycon-ci-gate.js --repo ~/SourceCode/MiRepo --base origin/main --json
node scripts/ci/tycon-ci-gate.js --repo ~/SourceCode/MiRepo --staged   # lo que estás por commitear
node scripts/ci/tycon-ci-gate.js --selftest      # el autotest, sin tocar nada
```

Exit 0 = al día · exit 1 = hay stories que no deberían haber llegado al servidor, **o no se pudo
comparar** (no poder mirar nunca se reporta como limpio).

### Validar una rama del arnés en Azure (2026-10-05)

Con Azure DevOps, cómo se encola la validación de una rama sin dejar validaciones viejas de la misma rama en la cola:
`guides/integrations/ado-in-the-core.md`, §«El portón de la CI: validar una rama del arnés».

## Límite conocido: de lo que dice la evidencia, el portón sólo lee si declara FAIL

El portón lee el veredicto con la misma regla que el freno local (`evidenciaDeclaraFail`, en
`lib/closing-evidence.js`; el portón lleva una copia comparada por `closing-evidence-parity.test.js`): un FAIL en
cualquiera de los tres formatos que escribe el pipeline (`verdict=FAIL`, `- verdict: FAIL`, `## Verdict global` + FAIL).
Si toda la evidencia de cierre de la historia declara FAIL, sale `evidencia-de-cierre-falla`. El registro de humos
(`-smoke-ledger.jsonl`) no se lee como texto: cuenta como «no FAIL» si tiene al menos una línea con salida 0. Un archivo
que no es texto, o que git no devuelve, no deja pasar: `veredicto-no-leido`.

La evidencia se busca en git: en lo que trae el commit, o en el índice con `--staged`. La que está en el disco y no en
git sale `sin-evidencia-de-cierre`, y el mensaje nombra el `.gitignore` como causa posible. La carpeta de corrida, igual,
y su registro de autoría se exige por la fecha en que la carpeta entró en git, no por la fecha del nombre, que elige
quien crea la carpeta.

**Entra avisando.** Todo esto avisa hasta el 2026-12-07 y frena desde ese día. Lo que ya frenaba antes (sin evidencia
ni en git ni en el disco) sigue frenando.

**Lo que sigue sin mirar.** Una evidencia que dice «hola» sigue pasando: no declara FAIL. El portón no cuenta qué
criterios menciona la evidencia ni si cada mención es un ✅; eso lo hace el freno local (`parseAcsFromEvidence`, y la
matriz por criterio). Quien lea un ✅ del portón tiene que saber que es «hay evidencia y no declara FAIL», no «la
evidencia aprobó».

## La evidencia atada al cambio

En el pedido, el portón mira si la evidencia de cierre es de este código. Toma el código que la historia declara
(`files_to_modify` y `files_to_create`) y que el pedido cambia. Alguna evidencia de cierre tiene que valer para todos
esos archivos, con la regla del freno local (`evidence-vs-commit.js` del skill): el archivo tiene que ser igual en el
commit que guardó la evidencia y en el pedido. Si ninguna vale, sale `evidencia-vieja`, y hace falta una ejecución
commiteada después del cambio. Cada línea del registro de humos con salida 0 cuenta como una evidencia, con el commit que
la agregó; un `.md` que no declara FAIL cuenta por su última versión, porque se reescribe con el mismo nombre. Una
evidencia que falla no ata nada. En el servidor el pedido llega fusionado con la rama destino: se juzga la punta del
pedido, y lo que la rama destino cambió en esos archivos no vence su evidencia.

**Lo que no mira.** Sólo el código que cambia este pedido. Si el código cambió en un pedido anterior y la historia se
cierra en otro, ese otro no lo ve.

**Lo que vence igual que el freno local.** Si la rama del pedido trae la rama destino después de su evidencia, y la rama
destino cambió un archivo declarado, la evidencia vence, como en la matriz del freno local: hay que volver a correrla.

El registro de humos se mira además por sus huellas. Cada línea `v:2` anota el sha256 de su salida (`output_sha`) y de su
captura (`capture_sha`). El portón lo recalcula sobre lo que guarda git: si es distinto, o el archivo no está, sale
`registro-de-humo-inconsistente`. Las líneas sin `v:2` se saltean, y la salida dice cuántas.

**Lo que no prueba.** Detecta una edición posterior o una evidencia anterior al código; no prueba que la evidencia sea
verdadera.

**No medido, y se dice.** No se mide cuando la historia no declara código, ni cuando el código declarado vive en otro
repo: ahí avisa «no verificable desde este repo» y no frena. Tampoco antes del commit (`--staged`), porque ahí la mide la
matriz del freno del commit. Un registro sin ninguna línea `v:2` deja sus huellas sin medir. Si git no contesta, o la
regla del skill no carga, sale `evidencia-no-comparada`: «no pude comparar» no es «está bien». Las huellas no necesitan
esa regla y corren igual.

**Entra avisando.** Todo esto avisa hasta el 2026-12-09 y frena desde ese día (`EVIDENCE_BOUND_FROM`). Lo que ya frenaba
sigue frenando.

## Las constancias nuevas y el cuadro del dueño

Una constancia que viaja en git y firma una persona trae el registro del cuadro con que el dueño la aprobó. Lo escribe el
comando de la firma, en la misma línea: `cuadro: { aprobacion, firma, via, aprobada_en, huella }`. Qué quiere decir cada
campo y qué hacer con una firma por delegación está en `guides/owner-signatures.md` §«El cuadro del dueño en cada
constancia».

La regla `constancia-sin-cuadro` mira las líneas nuevas del pedido en los archivos del catálogo de
`scripts/lib/signed-record-approval.js`:

- los cambios de control, en sus cuatro lugares (`control-changes/*.json` y `control-changes.jsonl`, en `.github/` y en
  `.tycon/`);
- `.tycon/exemptions.jsonl` y `.tycon/runtime-waivers.jsonl`;
- las líneas manuales de `approvals.jsonl` de cada ejecución. Las automáticas no llevan cuadro.

Es nueva la línea que no está en el ancestro común con la base, contando las copias. En un `.json` de carpeta es nuevo
el archivo agregado o cambiado, salvo el que sólo se movió. Las líneas de la base no se miran ni se reescriben.

Una línea nueva corresponde a un cuadro si:

- trae los cinco campos;
- su firma vale en ese archivo, y su vía es de una persona: `click`, `mensaje`, `terminal` o `ventana`;
- su `huella` es la de esa línea: un cuadro copiado a otra línea, o una línea cambiada después, no calza;
- su aprobación no aparece en el historial de la base, ni en una línea presente ni en una sacada;
- dentro del pedido, su aprobación se repite sólo con la misma firma y la misma `aprobada_en`.

Una línea que no es JSON no corresponde, y el portón dice cuál es.

**El modo.** Lo fija la constante `MODO` de la biblioteca. En `aviso`, el portón lista cada línea que no corresponde y
deja pasar. En `freno`, es un hallazgo que frena. Un valor desconocido cuenta como `freno`. Está en `freno`. Volver a
`aviso` es un commit que cambia el valor y trae su constancia de cambio de control. Ninguna variable ni opción lo cambia.

**Para no frenar de más, ni de menos.**

- Al cerrar a mano un merge de main que chocó, el pre-commit compara contra `HEAD` y contra el otro padre del merge
  (`MERGE_HEAD`): lo que trajo main no cuenta como nuevo. Sí cuenta lo que se escribe a mano al resolver el choque: una
  línea que no estaba en ningún padre, o una constancia de main cambiada.
- Una constancia de cambio de control que el pedido trae sin cuadro se arregla firmando de nuevo: `run-base-controls.sh
  approve` la reescribe con el cuadro en su mismo lugar (el archivo de la carpeta, o la línea del `.jsonl`), en vez de
  contestar que ya está firmada o de sumar otra línea. Reescribe sólo las del pedido: una que ya está en el ancestro con
  la base (`--base`, o `origin/main`) no la toca, porque la regla no la mira y cambiarla pediría otra firma. Si no sabe
  cuál es la base, suma la nueva y lo dice. Las exenciones, las exenciones en vivo y las aprobaciones manuales hacen lo
  mismo al firmarlas de nuevo con el cuadro: la nueva reemplaza la del pedido que firma lo mismo sin cuadro (la misma
  historia, campo y archivo; la misma historia y criterios; la misma aprobación manual). Las del ancestro con
  `origin/main` no se tocan, y sin `origin/main` se suma la nueva y lo dice.
- La regla corre con el código de la base, en una pasada propia de la revisión del pedido: `signed-records` en
  `scripts/ci/controls-from-base.json`, que corre `tycon-ci-gate.js --staged --only-signed-records` y está marcada
  `not_covered_by_approval`. Su rojo en la pasada de la base es rojo aunque el pedido traiga la constancia de su cambio.
  Si no, una constancia escrita a mano junto con un cambio de la biblioteca del cuadro, del portón o del pre-commit que
  la deja pasar se aprobaría sola.

**Las firmas por delegación.** La delegación clásica (`via: delegacion`) y las refirmas viejas tras traer main
(`refresh-after-main`) van sin cuadro. La refirma ya no se pide: la revisión acepta la constancia del dueño más lo que
trajo `main`, con fusión limpia. Dos choques por renglones cuentan como fusión limpia, porque los dos lados sólo suman a
una lista que va entera en un renglón: las reglas de un control en el inventario, y los nombres de
`module.exports = { … }` de un módulo, si la punta tiene los de `main` más los que sumó lo firmado y el resto del archivo
se fusiona solo. Con la regla en `freno`, ese pedido no entra hasta que el dueño firma otra vez con su cuadro.

**Sin la base.** Si la base no se lee, toda constancia de la punta cuenta como nueva, y el portón dice «no se pudo leer la
base: las constancias no se miraron». Lo mismo con un clon superficial, si el pedido trae constancias nuevas: sin el
historial entero no se ve una aprobación repetida. En `freno` frena, y en `aviso` avisa.

**Quién la corre.** Siempre con código de afuera del pedido:

- en el repo público, la revisión corre la pasada `signed-records` desde la base, y también el pre-commit de la base, que
  llama al portón con `--staged` cuando el commit trae una constancia. La biblioteca entra en el código de la base por su
  `require`, y cada cambio suyo pide la firma del dueño (`scripts/ci/controls-from-base.json`);
- en el repo privado y en los repos de producto, el pipeline corre `tycon-ci-gate.js --base` del arnés instalado.

Antes del commit, el mismo pre-commit lo dice en la máquina.

### Lo que no protege

- Un `cuadro` armado a mano y escrito por un camino que el freno de escrituras no ve: no hay llave que lo impida.
- Lo que ya estaba en la base.
- Las constancias por delegación.
- Una línea automática inventada en `approvals.jsonl`: no lleva cuadro, y no reemplaza a una manual.
- Un pedido que entra con el permiso de administrador de la plataforma, sin pasar por la CI.

La lista completa está en `guides/owner-signatures.md`.

## El modo de trabajo del pedido

El portón compara el modo de trabajo de cada pedido con su registro (`scripts/lib/work-mode-gate.js`). El
registro lo escribe el arnés con el click de la persona al encargar, un archivo por elección en
`.tycon/work-mode-choices/` del repo del cambio. En un repo cuyo `.gitignore` ignora esa carpeta, como el público del
arnés, el registro queda en la máquina: el arnés lo lee de ahí, y el pedido llega a la CI sin modo elegido.

### Las tres fases

La fecha es la del grupo del repo en `scripts/lib/modes-launch.js`: una para los repos del arnés y otra para los
productos. Un repo que no se reconoce va con los productos. El día empieza a las 00:00 de la hora universal.

| La fecha del grupo | Fase | Qué hace |
|---|---|---|
| `null` (hoy, la de los productos), o faltan más de tres días | apagado | No lee la carpeta: la salida y el código de salida son los de antes |
| faltan tres días o menos (sólo en los productos) | aviso | Muestra el modo y lo que no tuvo, y avisa lo que está mal en el registro; no frena por el modo ni perdona nada |
| hoy es ese día o después | freno | Frena un registro que está mal y deja de pedir lo que el modo no tiene |

Un pedido sin modo elegido no se frena por eso. El portón dice «Sin modo elegido: se le piden los mismos controles que
siempre», y no perdona nada. Si los registros no se pueden leer, sí frena: no es lo mismo que no tener ninguno.

La fecha la pone un commit con su constancia de cambio de control. Ninguna variable ni opción de la línea de comandos la
cambia.

**En la nube de Claude.** Si el perfil del equipo prende ahí los modos (`modes_in_cloud`,
[work-modes.md](work-modes.md)), el control de antes del commit, que corre en esa nube, ya está en «freno». La CI no
corre ahí y sigue con la fecha. Hasta que llegue, a una historia que se cierra le pide la evidencia y el registro de
autoría aunque su modo no los traiga, y el pedido sale en rojo.

### Qué vale en la CI

La CI no ve el registro de aprobaciones de la máquina: el nivel es «ejecución registrada». Mira sólo los registros que
el pedido agrega y verifica cada uno:

- las claves del registro, con `version: 1`;
- que la copia del modo sea un modo válido y la de su huella (`huella_modo`);
- con una persona: el cuadro con sus cinco campos, la firma `work-mode`, una vía de persona, la huella del archivo, y
  una aprobación que no se usó en la base ni en otro registro del pedido;
- sin persona (un proceso de la noche, o el dueño ausente): sin cuadro, con el modo predeterminado y su causa.

Un registro que la base ya tenía no se cambia ni se borra: para cambiar de modo se elige de nuevo y queda otro archivo.
En el repo del arnés lo mira además la pasada `signed-records`, que corre en todo pedido: frena aunque el pedido traiga
sólo código, y ninguna constancia lo tapa.

**Al revertir un pedido**, la reversión saca también su registro, y frena. Para seguir, volvé a ponerlo: en tu terminal,
parado en la rama de la reversión, `git checkout origin/main -- <ruta del registro>`, y después commit y push. El mensaje
del portón trae el comando con la ruta. En una sesión de Claude o de Codex el freno de escrituras no deja tocar esa
carpeta: por eso va en tu terminal.

### La línea del pedido y el resumen

«Preparar el pull request» pone primero, en el texto del pedido, los renglones de `work-mode-choice.js pr-line` (la
hora, con el huso de la máquina que eligió: `2026-12-06 18:30 (+05:30)`). El registro guarda sólo ese huso, nunca el
nombre de la zona, que trae una ciudad; uno sin huso sale en UTC, y uno de antes que la nombra vale y sale con el huso.
Si la rama cambió de modo, el
texto nombra también el de antes; lo que se pide lo decide sólo el vigente. La plantilla de cada plataforma le pasa ese texto al portón (`--pr-body`) y publica el resumen
(`--summary`). Sin el texto, el portón dice «el texto del pedido no llegó al portón: la línea no se comparó», y no frena
por eso. Cuando la ejecución cambió más de un repo, el mismo paso copia el registro a cada uno con `work-mode-choice.js
copy-to`: el portón de cada pedido mira sólo su repo.

En un pedido con registro, todo renglón que empieza con «Modo de trabajo» tiene que ser uno de los suyos. En uno sin
registro pasan el que da el propio `pr-line` («Modo de trabajo: sin registro») y el que habla de los modos en prosa
(«Modo de trabajo prendido en…»). Frena el que afirma un modo o puede estar afirmándolo: con dos puntos, con « · », con
el nombre o el id de un modo de fábrica, o con algo que no es una minúscula después de «Modo de trabajo».

### Lo que el modo perdona, y lo que no

Sólo en freno, y sólo si todos los modos vigentes del pedido tienen el paso apagado:

| Paso apagado | Deja de pedir |
|---|---|
| Probar en vivo | La evidencia de cierre y la evidencia atada al cambio |
| Revisores y Revisión a fondo, los dos | El registro de autoría |
| Armar el plan | El registro de aprobaciones y su línea del plan |
| Los mismos dos de revisión, y la historia trae la constancia del modo con que corrió | La constancia de revisores |

A una historia la juzga también con el modo con que corrió, y con los pasos que se le sumaron: el modo de un arreglo
posterior de la misma rama no le baja nada.

Perdona que algo FALTE. Lo que está y es malo frena en todo modo: un registro de autoría donde quien implementó revisa,
una aprobación de un agente anotada como manual, una evidencia que declara FAIL, una constancia sin su cuadro. Nunca
dependen del modo el frontmatter legible, las constancias con cuadro, el índice de memoria ni las pruebas sin rutas de
la máquina.

### Un cambio hecho fuera del arnés

Un pedido sin registro (hecho desde la web, desde otra máquina o con los ganchos salteados) pasa por los controles de
siempre. Si igual querés elegirle un modo, se hace desde una sesión
de Claude Code parada en la rama del pedido: `node <arnés>/scripts/lib/work-mode-choice.js choose --repo <repo> --base
origin/<destino>`. Mide antes el núcleo de datos sobre lo que la rama cambia: si toca de dónde sale un dato, ofrece sólo
los modos con revisores. Desde Codex, la persona lo firma en su propia terminal con la firma `work-mode` del arnés.
El archivo que queda se commitea y se empuja a la rama. Los pedidos que abre la noche llevan su registro
sin persona (`work-mode-choice.js record-process`, desde `open-pr-per-finding.sh`).

### Lo que no protege (el modo)

- La CI no puede comparar la copia del modo con el modo de la organización: le cree. Lo que impide escribirla a mano es
  el freno de escrituras de la máquina.
- Un registro sin persona dice «no había nadie»: la CI no lo puede comprobar. Por eso no perdona nada.
- El registro no se ata a la rama ni al repo del pedido (viaja tal cual a los otros repos de la ejecución): un click real
  de otro pedido, pegado en éste, vale si su aprobación no está en la base de este repo.
- El núcleo de datos no lo mide la CI: lo frena la máquina y, en un cambio de afuera, `choose`. Un cambio guardado
  esquivando los frenos de la máquina entra con el modo que alguien eligió.
- Los pipelines propios del arnés no son plantillas: corren el portón sin el texto del pedido, y dicen que la línea no
  se comparó.
- Un pedido que entra con el permiso de administrador de la plataforma, sin pasar por la CI.
