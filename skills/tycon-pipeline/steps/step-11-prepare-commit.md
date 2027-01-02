# Preparar el pull request

**Objetivo**: armar el commit y el pull request según las convenciones TYCON, y tomar la foto del código que va a
salir. El commit y el empuje de la rama de trabajo los hace el agente sin preguntar; la persona aprueba el pull
request, en la ventana de permiso y con la evidencia adelante.

## Inputs

- `story_id` y `story_title` del frontmatter de la story
- `modified_files` de «Implementar»
- `consolidated_report` de «Hallazgos» (para derivar el qué y el por qué del mensaje)
- `had_override` de «Hallazgos» (si hubo override de CRITICAL, se anota)

## Qué frena `complete-step prepare-commit` y qué decide el agente

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js complete-step prepare-commit
```

El comando frena en código lo siguiente (no hace falta repetir la verificación a mano; sí leer su mensaje y arreglar):

- **Falta la suite completa** (`tests-filtered`, también en una ejecución en deuda): la última constancia de las pruebas
  (la del repo o la de un repo hermano) es la filtrada de «Correr las pruebas» (`test-gate.sh --touched`). Sale 1 y da
  el comando: la completa, sin `--touched`, como pide la salida de los revisores (`step-07-reviewers.md`).
- **Código sin revisar** (`unreviewed-code`, no se abre con `--out-of-order`): un cambio de código posterior al último
  cierre de los revisores, con la misma regla que `pipeline.js next` (una prueba o un texto no cuentan; ver
  `step-07-reviewers.md` §«Otra vuelta»). Sale 2 y dice «cambió código después de los revisores: <hasta cinco rutas, y
  «y N más»>. Corré los revisores sobre lo cambiado (`pipeline.js next` dice cómo) y volvé a cerrar». Si los revisores
  vuelven a cerrar después de este paso, `next` lo pide otra vez («lo preparado ya no es lo revisado»), y cerrarlo de
  nuevo retoma la foto del código. Recién entonces `next` dice que se cierre la ejecución.
- **Archivos sin seguir de antes de arrancar** (T-605): un archivo sin seguir y no ignorado que ya estaba antes de
  arrancar la ejecución (un tablero de otra herramienta, una nota suelta) entraría en la foto, y el remoto no lo tendría
  nunca: el pedido se trabaría al final. Sale 2 y los nombra. Decidí cada uno: si va en el pedido, `git add <archivo>`;
  si no va, el exclude de la copia (el mensaje da su ruta: en un worktree no es `.git/info/exclude`) o el
  `.gitignore`, o sacarlo de la copia. Un repo sin commits no se mira. Lo sin seguir que escribió la ejecución lo
  mira el control de lo no declarado, y el `.gitignore` del propio arranque no cuenta. El registro del modo de trabajo de
  la rama y la constancia de la historia (`.tycon/work-mode-choices/`) los suma al commit este paso y lo dice: no hay que
  agregarlos a mano, ni declararlos, ni pedir otra vuelta de revisores por ellos. No suma el de otra rama ni uno escrito
  a mano: ésos siguen la regla de arriba.
- **Lo que se guarda no es lo revisado** (`reviewed-tree-mismatch`, después del anterior; no se abre con
  `--out-of-order`): sella cada repo de la última vuelta de revisores (nunca el del pase) y lo compara con el sello de
  esa vuelta. Cualquier archivo distinto frena, también una prueba o un texto, salvo el papeleo: el que no cuenta para
  el ok de guardar, `tasks/todo.md`, y de la historia de la corrida su estado, sus tildes, su Change Log, su Dev Agent
  Record y sus «Cambios de comportamiento». Tampoco frena lo que trajo `main`: con la rama al día (también con la mezcla
  sin cerrar, antes de su commit), un archivo que quedó igual al de `main` no lo cambia el pedido, aunque la foto
  revisada trajera otra versión (una rama apilada sobre otra historia que ya entró). Si todo lo distinto es lo revisado
  más una mezcla limpia de `main` en archivos que la rama también cambia (la misma regla que la constancia de
  controles: `git merge-file` sin choques da lo de ahora), frena pidiendo la **vuelta de main**: un `smart-reloop` sólo
  sobre esos archivos, que no cuenta para el tope de vueltas ni pide firma aunque el tope ya se haya pasado. Lo escrito
  a mano al resolver un choque, o un cambio propio, frena como siempre. Sale 2, nombra cada archivo y el `smart-reloop` de la vuelta siguiente (con `--files` del diff completo, como
  siempre). Lo sin commitear adentro de un submódulo o de un repo anidado, que el sello no ve (anota de cada uno sólo su
  commit), también frena, con su carpeta adelante: otra vuelta no lo arregla, se commitea en su repo o se descarta. Uno
  que no se puede mirar frena igual. Igual sin cambios: «lo que se guarda es lo revisado (<sellos>)». Antes comprueba que la copia de la vuelta
  siga siendo la de su sello. Una vuelta sin sello (de una corrida anterior) no se compara: lo dice y queda en
  `gates.log` como no medido. El ok de guardar hace la misma comparación antes de la firma.
- **Cambios sin declarar** (`undeclared-changes`, va primero y no se abre con `DOD_BYPASS`): lo que cambió en el repo
  contra el commit de arranque (más lo no rastreado) y no pasó por Edit/Write ni está en `files_to_create`,
  `files_to_modify` o el File List del Dev Agent Record. Un lock cuenta si su manifiesto está declarado. La salida es
  nombrarlo en el File List o revertirlo. Lo borrado por la terminal (node_modules) sale como aviso; sin git o sin
  commit de arranque dice «no medido» y no frena.
- **La comparación con main** (`compare-previous-gate`, después de los cambios sin declarar; sale 1): sólo si la
  historia tiene candidatos (`pipeline.js compare-candidates`, ver `step-10-live-check.md`). Frena por dos cosas:
  un candidato sin humo comparado que lo cubra ni exención firmada (también si su único humo dio «no comparado»), y una
  diferencia con main que la historia no declara (el comando, los dos códigos de salida y las líneas que difieren).
  Una diferencia se resuelve de una de dos formas: declarándola en la sección `## Cambios de comportamiento` de la
  historia, con un renglón `<comando>: qué cambia` (el comando del humo, o un prefijo suyo que termina en espacio,
  seguido de «:»), o arreglando el código. Declarar es papeleo: no dispara la vuelta de revisores. Arreglar el código
  sí, como todo arreglo después de «Hallazgos». Un candidato sin humo se resuelve con un humo que lo cubra o con la
  exención (`marker.js compare-waiver`); una línea `compare_exempt:` en el frontmatter no exime. Cada exención y cada
  candidato «cubierto por declaración» sale como aviso (el candidato, el motivo y quién firmó; o el humo y su
  `--covers`), y queda en `compare-avisos.md` de la corrida para el texto del pedido.
- **Un control en rojo** (`red-check`, y `expected-red` para el rojo esperado): sin la ejecución en deuda frena. Las
  salidas son arreglarlo y volver a correr el control, o `marker.js close-as-debt` con el permiso de la persona; en deuda
  pasa y lo dice.
- **Matriz de verificación en ejecución** (`checks.acmatrix`, DODRT-C6): tiene que estar en verde con `provenance:
  run-check` (`marker.js run-check acmatrix -- node <skill>/scripts/runtime-matrix.js --story <abs spec.md>`, que se
  puebla en `step-10-live-check.md`). Con una tanda anotada (`marker.js set-batch`), el freno mide sólo esa tanda y
  dice qué tanda midió y qué dejó afuera; las tandas cuyos archivos cambió la corrida vuelven a la matriz. La prueba
  con navegador también mira esas tandas: si la pantalla es de otra tanda, no se pide y se dice en una línea. Un
  criterio de la tanda declarado imposible de probar se firma con la misma matriz: el comando que muestra el freno
  lleva `--for-session <la sesión>`, para que la firma por terminal mida la misma tanda. Un criterio de otra tanda no
  se firma en esta corrida.
  **En deuda, el rojo esperado de la matriz.** Una ejecución cerrada en deuda (`close-as-debt`) por criterios que se
  pueden probar en vivo pero no ahora llega al commit con `marker.js expect-red acmatrix --tests <T1,T2> --until
  <AAAA-MM-DD>`, que firma la persona en su propia ventana (criterios, pruebas y fecha a la vista; tope de 14 días desde
  el cierre en deuda; el mismo comando renueva la fecha dentro del tope). El freno sigue calculando la matriz: acepta
  sólo los criterios sin correr que la lista cubre (al menos una prueba de la tabla los nombra y todas las que los
  nombran están en la lista) y nada más pendiente. Un criterio sin correr fuera de la lista, uno imposible sin su
  firma, una acción no ejercida, una pantalla sin imagen, código que la matriz no pudo leer o la fecha vencida frenan
  como siempre. Aceptado, anota `acmatrix-debt` en `gates.log` e imprime la línea `Sin evidencia en vivo: AC … —
  deuda <id>, vence <fecha>` que lleva el mensaje de commit, debajo de `Deuda:`. Volver a medir la matriz en rojo la
  deja en rojo: para seguir en deuda, la persona vuelve a firmar el rojo esperado. No es un camino sin evidencia: el paso a `review`/`done` sigue pidiendo la matriz en verde,
  y vencida la fecha el arranque de sesión lo avisa hasta que esos criterios tengan su evidencia.
- **`findings.json` presente** (insumo del `tycon-retrospective-capturer`): si el run dir existe y el archivo falta o no
  es un array, bloquea. Se escribe con `pipeline.js write-findings` y después `write-followups`
  (`step-09-findings.md`); verlo antes: `pipeline.js findings-status --story <story_path> --repo <repo>` (exit 3 = falta).
- **El pase adversarial atendido** (`adversarial-result-gate`, se evalúa SIEMPRE y no se abre con `DOD_BYPASS`):
  pase lanzado → su resultado anotado en o después del ÚLTIMO lanzamiento
  (`marker.js mark-adversarial-result <N confirmados> --type 5b --result <RUN_DIR>/step-05b-adversarial.json --run <runId> --model <modelo> --tests <k promovidas> [--own <p> --in "<rutas>"] [--deferred <d> --reason "<por qué>"]`);
  pase no lanzado → el salteo que decidió el portón (`marker.js mark-adversarial-skipped --files <archivos de código del diff>`);
  ninguno de los dos → bloquea con `no-atendido`. Con el pase lanzado y todavía sin resultado, este paso no frena: se
  hace y se repite mientras el pase corre (lo dice en una línea), y el resultado lo exige el freno de guardar al abrir el
  pedido o empujar.
- **Las aprobaciones en el repo de la story** (`approvals-story-repo`, se evalúa SIEMPRE y no se abre con `DOD_BYPASS`):
  vuelve a copiar el registro de aprobaciones al repo de la story y lo revisa con la regla del portón de CI (el plan, y
  la maqueta si se aprobó); lo que falte frena nombrando la corrida, y se anota con
  `marker.js complete-step approve-plan --approved "<cita>" --out-of-order` (o la exención `advisors_exempt`, con la firma de la persona sobre la historia, si se cerró sin pipeline).
- **La maqueta** (no se abre con `DOD_BYPASS`): con un modo de trabajo que la pide (su casilla `screen_mockup`), una story con pantalla y sin su maqueta aprobada
  frena, también si el modo no trae «Aprobar el plan». El mensaje dice cómo armarla y con qué comando se aprueba. Si nadie
  la miró con el plan, antes de frenar mide la pantalla contra `main`: si sólo cambian textos, colores o estilos, no la pide.
- **Una historia con pantalla y sin maqueta**, porque su plan dice `screen-change: text-and-style`: se compara la pantalla
  con la de main. Si cambió algo más que textos, colores o estilos, frena (no se abre con `DOD_BYPASS`), dice el archivo y
  el renglón, y pide la maqueta con `marker.js approve-mockup`. Para mirarlo antes: `mockup.js screen-change`.
- **Eximiciones de críticos, vueltas de revisores y los demás controles de cierre** que el comando nombra al frenar
  (waivers, tope de vueltas, maqueta, comprobaciones manuales): se resuelven como dice su mensaje.

Lo que decide el agente, porque el comando no lo ve o no lo frena:

- **Cambios después de la última vuelta de revisores que el registro no vio** (el comando frena los que vio): si el diff
  actual difiere del que auditaron los revisores, NO seguir: avisar «Detecté cambios al código desde la última corrida de revisores. Antes de armar el commit, vuelvo a
  «Revisores» para re-auditar el diff actualizado.» y volver a `step-07-reviewers.md` (iteración N+1). Excepción:
  cambios sólo fuera del diff (`tasks/lessons.md`, `tasks/todo.md`, el Change Log de la spec), documentada en
  la pre-condición de este paso.
- **Checks con `provenance: manual`**: no bloquean, pero se anuncian en el commit prep como `⚠ check '<name>' no
  verificado mecánicamente (provenance=manual — ver gates.log)`.
- **Matriz en rojo**: los ACs `SIN CORRER` los corre el agente (no se eximen); los imposibles declarados se le presentan
  al dev con la lista y el resumen llano. Esa eximición la firma **el dev** en la ventana de permiso, con un click o un
  «aprobado» donde la ventana no llega (`marker.js runtime-waiver <abs spec.md>`; ver
  `step-10-live-check.md`), vive en `.tycon/runtime-waivers.jsonl` del repo de la story (no en el
  frontmatter) y se vence sola si alguien reescribe la justificación. El mensaje de commit DEBE listar los ACs
  diferidos a prueba manual: no desaparecen, viajan con el commit.
- **Protocolo de cierre ACCOV-C7..C10**: leer `~/.claude/tycon-harness/guides/accov-governance-protocol.md` si no se
  leyó en `step-10-live-check.md`. El cierre NO entrega un «checklist manual a probar»: cada criterio de verificación
  que el agente definió queda automatizado. Si el mensaje de cierre dice «podés probar X, Y, Z», el pipeline falló.
- **La salida del comando trae «Arranque: hecho, con aviso: …»** si una parte opcional del Arranque falló (el aviso de
  trabajo o el pedido en ADO, `step-01-start.md`): pasárselo al dueño en el resumen.

## Formato del mensaje

Seguir `guides/git-commit-conventions.md`:

```
<tipo>(<scope>): <subject short>

<cuerpo explicando el qué y el por qué>

<trailers>
```

### Tipo

Derivar del frontmatter del story:
- Story con `approach: [CREATE]` → `feat`
- Story con `approach: [EXTRACT]` / `[ADAPT]` → `feat` si agrega capability nueva, `refactor` si reorganiza
- Story marcada como bug fix → `fix`
- Cambios de docs → `docs`

### Scope

Derivar del primer path modificado (ej: `Features/Voice` → scope `voice`).

### Subject

Primera línea corta (<72 chars) — tomar del `title` del story truncado.

### Cuerpo

Incluir:
- 1-2 líneas de qué hace la story (del "Como X, quiero Y, para Z")
- Resumen de los cambios principales
- ACs implementados (referenciados por número)
- Si `had_override: true`: línea explícita "OVERRIDE: CRITICAL de {advisor} aprobado por usuario — razón: {razón}"
- Si «Hallazgos» auto-fluyó con warnings (`auto_flowed_with_warnings: true`): sección **"Warnings auto-waived"** listando cada warning (rule ID + archivo + razón del waive: `auto_waive` list / fuera del diff). Visibilidad sin fricción.
- Si la ejecución quedó en deuda (`close-as-debt`): la línea `Deuda: <DEF-id> — <motivo>`, tal como la imprime
  `complete-step prepare-commit` (📌), y los controles en rojo esperado con sus pruebas.
- Si se editó una prueba vieja que estaba en rojo (`marker.js note-red-test`): un renglón por prueba, con su razón, tal
  como lo imprime `complete-step prepare-commit` (📌 «Prueba en rojo editada: …»).

### Trailers

Siempre agregar (línea en blanco separada) el trailer `Co-Authored-By:` con **el modelo
exacto que implementó**, tal como lo informa la sesión — bajo Codex, el modelo gpt que corresponda
(regla canónica: `~/.claude/tycon-harness/guides/git-commit-conventions.md`). Nunca el de un ejemplo. En la nube de Claude la sesión no
puede nombrar el modelo en lo que se sube: la línea va como la da la herramienta, sin el modelo:

```
Co-Authored-By: <modelo exacto de la sesión> <noreply@anthropic.com>
```

**El rastro de la ejecución** (T-518) va también en la cola, y nunca se escribe a mano: lo agrega un comando desde el
marcador. Escribí el mensaje en un archivo y, antes de commitear:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/lib/commit-trailers.js add <archivo del mensaje>
git commit -F <archivo del mensaje>
```

Agrega `Harness-Story`, `Harness-Run` (la carpeta de la ejecución), `Harness-Model-Level` y, si la herramienta da el
modelo concreto, `Harness-Model`; en la nube de Claude, sólo el nivel. Sin ejecución de la sesión en ese repo no agrega nada. El freno del commit frena un
commit de una ejecución sin esas líneas, o con otro valor, y dice este mismo comando; si falta sólo el nombre del modelo,
avisa y sigue.

## Acción

1. Armar el mensaje completo con el formato de arriba.

2. Mostrar al usuario:
   ```
   Listo. Mensaje de commit preparado:

   ```
   {mensaje aquí}
   ```

   Archivos a commitear: {lista}
   (story con maqueta aprobada: van también `<carpeta qa>/<clave>-mockup.html` y
   `<clave>-mockup-approval.json`; tienen que viajar con la story para que la revisión de la pantalla los encuentre)

   Lo commiteo y empujo a la rama de trabajo; el pull request sale con tu sí, en la ventana de permiso.
   ```

3. **El pull request y el empuje a una rama compartida (`main`, `master`, `dev`, `release/*`) no salen sin el sí de la
   persona.** El commit y el empuje de la rama de trabajo no lo piden.

4. Si la corrida tiene `compare-avisos.md` (exenciones de la comparación con main o candidatos cubiertos por
   declaración), su texto va entero en la descripción del pedido: el revisor del pedido y el dueño tienen que verlo.

5. El cierre de este paso imprime **«Riesgo del cambio: …»**: el puntaje de 0 a 1 con las reglas que se cumplieron
   (`lib/risk-score.js`). Ese renglón va en la descripción del pedido, tal cual: es el mismo que la persona ve en la
   ventana de permiso. Es un aviso: no frena nada. Si dice «no medido», va igual, con su motivo.

6. **El modo de trabajo del pedido**. En cada repo de la corrida, antes de armar su descripción:
   `node ~/.claude/tycon-harness/scripts/lib/work-mode-choice.js pr-line --repo <repo> [--base <ref>]`.
   Si sale 0, sus renglones van primero en el cuerpo del pedido, tal cual: el portón de la CI los compara con el registro.
   Si sale 1 (sin registro, o los modos todavía apagados), el cuerpo no cambia.
   Si la corrida cambió más de un repo, el registro del modo vive en el de la corrida (donde lo escribió el arranque) y
   el portón de cada pedido mira sólo su repo. Antes de commitear, por cada otro repo de la corrida (el de la historia y
   los hermanos que cambió):
   `node ~/.claude/tycon-harness/scripts/lib/work-mode-choice.js copy-to --from <repo de la corrida> --repo <otro repo>`.
   Copia tal cual los registros aceptados y los commitea en la rama de ese repo; un repo sin cambios propios no recibe
   nada, y con los modos apagados no hace nada. Si sale 1 (un archivo con el mismo nombre y otro contenido), frená y
   decilo: no se pisa un registro.

7. **Cómo se ve, antes y ahora**. Si «Probar en vivo» armó el ejemplo de una página, lo que imprime
   `node <skill>/scripts/lib/live-example.js show --story <spec.md> --repo <repo del código>` va en la descripción del
   pedido, tal cual. Si dice que es de otra versión del código, se arma de nuevo antes de abrir el pedido.

## La persona aprueba el pull request, en la ventana de permiso

Autorización siempre, firma nunca, y donde tiene consecuencias: la persona aprueba el pull request, no cada commit. El
commit y el empuje de la rama de trabajo los hace el agente sin preguntar (quedan en `gates.log`); se deshacen sin que
nadie más los vea. Abrir cada pull request, o empujar a una rama compartida (`main`, `master`, `dev`, `release/*`), pregunta en la
ventana de permiso de siempre, con la evidencia de la corrida en un renglón: las pruebas, los revisores, el pase y los
hallazgos («no medido» donde falta). No hay comando de terminal, constancia ni coordinadora en el medio. Una frase en
el chat o un mensaje de otra sesión no saltean la ventana.

Antes de preguntar, el freno mira que el pull request sea lo preparado:

- **Sin este paso cerrado**, el pull request y el empuje a una rama compartida frenan: «el pull request sale después de
  preparar».
- **Con el código cambiado desde la foto** (la que toma el cierre de este paso, en cada repo de la corrida), frenan:
  hay que volver a correr los revisores de lo que cambió y cerrar este paso otra vez. El papeleo (la historia, su
  `sprint-status.yaml`, la evidencia, la memoria) no vence la foto. Traer `main` sí la vence: `main` se trae antes de
  los revisores.
- **Si no pudo comprobarlo**, frena y lo dice: no poder mirar no es verde.

El cierre de este paso, antes de la foto, corre los controles del commit de cada repo en sólo lectura: si uno frenaría
el commit o regeneraría un archivo, el paso no cierra y dice cuál; se commitea lo regenerado y se vuelve a cerrar.
Corre también los **controles de la CI que se pueden correr en local** (los declara el paquete del stack en
`ciLocalChecks` de su `pack.json`, y el repo en `.tycon/ci-local-checks.json`, commiteado): uno en rojo frena el paso
con lo que dijo, porque la compilación del pull request daría el mismo rojo después de la cola. Uno que no corre o no
termina frena con «no medido».

En una pestaña que no pide permisos (la ventana se aprobaría sola), el gancho abre el pull request sin preguntar y lo dice
en pantalla, con la misma evidencia.

Lo delicado sigue con su firma: un pull request que cambia un freno, una firma, un control o algo de producción lleva la
firma de control del dueño, que no cambia.

### El orden del cierre

1. Primero, **exportar la memoria** del proyecto (y sumarla al stage), si el proyecto la usa.
2. **Cerrar este paso** (`marker.js complete-step prepare-commit`): corre los controles del commit y toma la foto.
3. **Pasar la historia a `review`** (`marker.js update-story-status <ruta de la historia> review`, la sección de abajo)
   y, si hay un `sprint-status.yaml` manual, su renglón. Va antes del commit y entra en él: un commit después de abrir el
   pedido deja vieja su compilación, y con auto-completar el pedido se traba esperando una que nadie encola (T-1209).
   La foto de este paso no mira el estado de la historia: pasarla a `review` después de cerrarlo no la vence.
4. **commitear** con el mensaje, la historia adentro: no pregunta. Después, **empujar** la rama de trabajo: tampoco
   pregunta.
   **Si vas a preguntarle a la persona si se sube** (lo pidió, o el empuje no corre sin ella), no armes un cuadro propio:
   el cuadro es el que imprime `node ~/.claude/tycon-harness/scripts/lib/keep-local-choice.js question --repo <carpeta del repo>`,
   tal cual, con su pregunta y sus dos opciones. Si no ibas a preguntar, no preguntes: este paso empuja solo. Con
   «Subirlo y abrir el pedido», seguí con el punto 5. Con **«Solo dejarlo local»** el gancho de los clicks lo anota con
   ese commit y esa rama: no empujes ni vuelvas a preguntar por el empuje, y cerrá la ejecución con `marker.js clear`
   (punto 6), que no pide pedido para ese repo. El aviso de trabajo sin subir lo dice una vez al cerrar el turno, sin
   retenerlo, y /wip lo muestra mientras no se suba. La elección vale sólo con ese cuadro: un texto («dejalo local»)
   no la anota, y un commit nuevo encima, otra rama u otro repo vuelven a pedir el empuje como siempre.
5. Recién ahí, **abrir los pull requests**: la ventana de permiso pregunta, con la evidencia. Antes de pedir la
   aprobación, mostrale a la persona los renglones de la corrida, uno por paso con su motivo
   (`node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/lib/run-lines.js --story <ruta de la story>`), tal cual.
   El pedido del repo privado del arnés nace en borrador y sin auto-completar: entra sólo con el «sí» del dueño, y lo
   publica la coordinadora (`guides/coordination.md`, «El orden de los pedidos»). El freno de guardar no lo deja salir
   publicado ni con auto-completar, en ninguna pestaña.
   Abrí primero el pedido de cada repo que no es el de la historia, y anotalo con `marker.js pr <número> --repo <carpeta>`:
   deja un renglón en `<clave>-pedidos.jsonl`, en la carpeta de evidencia. Commiteá y empujá ese archivo en la rama de la
   historia antes de abrir su pedido. Al final, con el pedido del repo de la historia abierto,
   `marker.js pr <número> --repo <carpeta del repo de la historia>`: ése queda sólo en la corrida, y su renglón lo escribe el
   cierre. Sin `--repo` el número también queda sólo en la corrida, sin saber de qué repo es. Así se sabe de qué historia es cada fusión aunque su rama
   sea `wt/<sesión>`.
6. Al final, **`marker.js clear`**, después del último push y del último pull request. Si un repo con commits de la
   corrida no tiene su pedido anotado, frena y lo nombra: abrilo, anotalo y volvé a correrlo. Un repo que a propósito no
   lleva pedido se nombra con `clear --no-pr <repo> --reason "<por qué>"`: queda en `gates.log` y no cuenta como listo. Imprime los renglones y el
   renglón final («pedido #12 abierto, compilación sin ver: no está listo todavía — 52 min de trabajo, …») y manda un
   aviso por los canales de la sesión; repetí el renglón final al cerrar tu mensaje.
   Cerrá la ejecución antes de borrar o mover su carpeta de trabajo (`git worktree remove`, `rm -rf`, `mv`): la copia de
   la apertura vive ahí, y sin ella la ejecución queda perdida. La consola frena ese borrado con «cerrá la ejecución antes» (`guides/safety-guard.md`, «La
   ejecución perdida»).
7. **Un pedido no está listo hasta ver su compilación en verde.** El cierre lanza de fondo la espera de la compilación
   de cada pedido de la corrida (`lib/pr-build-wait.js`) y termina en un aviso por los canales de la sesión: «listos
   para aprobar», «en rojo» con la etapa que falló, o «no medido» con el motivo. No le digas a la persona que el pedido
   está listo, ni pidas su aprobación, antes del aviso de «listos». Con un rojo, se arregla y se vuelve a empujar.
   El resultado también queda en `pr-build-wait/<sesión>-resultado.json` de la carpeta del estado.
8. Después del cierre, **la sesión termina**: `marker.js clear` lo dice en su último renglón. No arranques otra historia en
   esta sesión; la próxima va en una sesión nueva (o tras `/clear`). Releer la conversación entera en cada turno se llevó
   más de la mitad del costo de una ejecución medida, y el estado de la siguiente vive en disco.

## Decisiones

- **Commit y empuje de la rama de trabajo**: los hace el agente, en el orden de arriba.
- **Si el usuario pide cambiar el mensaje**: editar y re-mostrar.
- **El pull request sin el sí**: esperar. No hacer nada proactivo.

## Post-commit

Si el usuario commitea y mergea a main (vía `/tycon-merge-to-main` o manual):
- La métrica del merge la escribe el **latido** en el paso 10b del skill de merge (`scripts/metrics/retro-heartbeat.js` del arnés: un segundo, sin modelo); `retro-pending.js` no deja cerrar el turno sin ese archivo. El `tycon-retrospective-capturer` queda a pedido («retro con modelo»): no corre en cada push.
- 🔴 **Los aprendizajes a engram se guardan ACÁ, al cierre de la story** — no en cada push: `mem_save(project: <canónico>, …)` con las decisiones, gotchas y hallazgos no obvios de esta corrida (lo que los revisores cazaron, lo que la salvaguarda corrigió, lo que costó más de lo esperado). Es el único momento con la conversación completa a mano; el latido no lee nada de eso y el agente de retro ya no se lanza solo.

## Definition of Done — recordatorio crítico

**El pipeline TYCON termina aquí con el commit hecho, pero la story sigue en status `review` (NO `done`).**

Antes de transicionar `review` → `done` (o mergear a main como "story terminada"), el dev DEBE ejecutar el checklist de:

📖 **`~/.claude/tycon-harness/guides/definition-of-done.md`**

Resumen ejecutivo del gate (no skipear):

1. **Smoke check runtime** — `curl` real contra cada endpoint que la story toca, contra DevHost levantado, con auth. Verificar HTTP 200 esperado, NO 400/500.
2. **E2E fail-loud** — correr Playwright con la env var `*_REQUIRED=1` apropiada (e.g. `E2E_AUDIT_REQUIRED=1`). Si los tests skipean en este modo, hay un bug oculto.
3. **Dev panel** (si existe `dev.html`) — abrirlo y verificar que los botones de health-check estén verdes.
4. **Verificación cruzada** — si la story `depends_on` otra que está en `review`/`done`, validar runtime que sus artifacts siguen funcionando.

**Anti-pattern explícito**: marcar `done` solo porque "build verde + tests verdes" es insuficiente. El patrón `skip-on-not-ok` en specs E2E puede esconder bugs reales del backend (por ejemplo, una configuración del backend que causa un 400 silencioso).

**Output del recordatorio en la salida del pipeline**: el recordatorio de DoD va en el cierre, en UNA
línea — ver la sección "Output del pipeline al usuario" abajo, que es la fuente única del formato de
cierre (regla COMM.ii). El bloque de 5 líneas que estaba acá quedó consolidado allá; no repetir ambos.

## Output de este step

- `commit_message` (texto completo)
- `status: prepared | committed | committed-and-pushed`

Fin de la preparación del commit. 🔴 **El step NO termina acá**: faltan las tres secciones de abajo
(el registro de horas NO se cierra · dejar la story en `status: review` antes del commit · `marker.js clear`). Recién
con las tres el step está cerrado.

## 🚨 CRITICAL — NO cerrar el registro de horas

**El pipeline NO cierra el registro de horas al finalizar «Preparar el pull request».** Este es un error
recurrente que rompe el tracking de horas reales.

**Reglas explícitas (NO violar):**

1. **NO emitir** `work-signal stop` ni cerrar la entrada a mano con la herramienta de horas al final del pipeline. El
   registro queda **abierto**.
2. **NO borrar** el estado local de la integración de horas al terminar «Preparar el pull request»: refleja que sigue abierto.
3. El registro **solo se cierra** en estas 4 condiciones, en este orden de precedencia:
   - **(a)** El usuario lo cierra explícitamente con lo que su integración le da (su skill o su comando).
   - **(b)** El usuario arranca otra tarea o invoca otra story con `tycon-pipeline` → el `start` del nuevo flujo
     **cierra el previo** (lo hace la integración).
   - **(c)** El cierre por inactividad de la integración (15 min sin actividad) lo cierra con el fin en la última
     actividad.
   - **(d)** «Cerrar la historia» cierra la story en ADO (`close-work-item.md` §"Acción — cerrar el registro de
     horas"). Ahí sí terminó el trabajo lógico, y por eso es la única vía del pipeline que lo cierra.

**Por qué importa:** después del commit pipeline, el usuario suele pedir trabajo
adicional (smoke check DoD Gate 2, debugging, ajustes a la spec, integration tests
fix-up). Si el registro ya se cerró, ese trabajo no se trackea y el dev pierde horas
facturables.

**Patrón observado (2026-05-12):** tras preparar el pull request, el agente cerró el registro
"por prolijidad". Después el usuario pidió 27min adicionales de DoD smoke + commits +
integration tests, todos sin tracking. Tuvo que recuperarse manualmente con un entry
retroactivo. **No vuelva a pasar.**

## Output del pipeline al usuario (cierre ejecutivo — regla COMM.ii)

**Fuente única del formato de cierre.** Antes eran 3 bloques fijos de ~20 líneas que se repetían
idénticos en cada corrida y enterraban el resumen real (feedback del dev 2026-07-25). Ahora:

```markdown
**{Story id} lista.** {UNA frase en llano: qué hace ahora el sistema que antes no hacía.}

- {qué cambió de comportamiento observable, en llano}
- {qué se verificó DE VERDAD — corrido, no leído: "la suite pasó entera", "el endpoint respondió 200 contra DevHost"}
- {qué quedó pendiente o diferido, si hay algo}
- Advisors: {🟢 limpio | 🟡 N warnings, ninguno bloqueante}
{si va el resumen final (abajo): - Lo más difícil de deshacer: … · si no, estos dos renglones no se escriben}
{si va el resumen final (abajo): - Lo que decidí sin preguntarte: …}

Está listo para commitear: la ventana de permiso te pregunta antes de guardar.

Pendiente tuyo: antes de darla por terminada, probala andando (que compile y pasen las pruebas no alcanza){ · el reloj de horas sigue abierto}{ · el pedido de Azure DevOps se cierra después de mergear}.
Detalle técnico (findings, archivos, mensaje de commit completo) — pedímelo y te lo pego.
```

**Story de pantalla: el dev la VE antes de pedir el commit.** 🔴 Por qué (2026-10-14): si el cierre entrega
sólo el mensaje de commit, una pantalla inentendible pasa todos los controles y se ve recién en staging. Para una story de pantalla (la que pide la guía del tester), antes de pedir el commit:
listar las capturas de la sección `## Capturas` de la ÚLTIMA evidencia del gate E2E de la story (carpeta de
evidencia, `<sid>-e2e-gate-<ts>.md`) como enlaces que se abren con un clic —un enlace markdown por captura con la
ruta ABSOLUTA, `[01-la-lista](/ruta/absoluta/01-la-lista.png)`: el editor lo abre al tocarlo y en la terminal
queda la ruta para copiar—, y debajo la línea
**«Así se ve: ¿se entiende?»**. Sin capturas, esa misma línea dice el motivo que trae la evidencia. Va arriba del
«Está listo para commitear», no en el detalle diferido.

**El resumen final: los dos renglones según el modo de trabajo.** Antes de escribir el cierre, mirá el modo de la
corrida con `node <skill>/scripts/marker.js get`. Los dos renglones van sólo si el marcador trae `workMode` y su
`checks.final_summary` no es `false` (la casilla «resumen con lo difícil de deshacer» del modo). Sin `workMode`, o con
`false`, el cierre no los lleva, ni vacíos ni con «no aplica». Cuando van, cada uno dice algo concreto de esta historia,
en llano y en una línea:

- **Lo más difícil de deshacer**: lo que costaría volver atrás si sale mal después del merge (un dato que se borra o se
  migra, algo que ya ven otras personas o sistemas, un nombre que otros empiezan a usar). Si todo vuelve atrás con un
  revert, lo dice así: «nada: se deshace con un revert».
- **Lo que decidí sin preguntarte**: cada decisión de diseño o de alcance que tomaste sin consultarla (un valor por
  defecto, qué quedó afuera, cómo se resolvió algo que la historia no decía). Si no hubo, lo dice: «nada: lo que no
  decía la historia lo consulté».

Caso (decisión 286, 26/12): el dueño leía cierres que contaban lo verificado y no lo que se había decidido por él ni lo
que no tenía vuelta atrás; eso es lo que tiene que saber antes de aprobar.

**Reglas del cierre:**

- **Pruebas no medidas, dicho**: si el check `tests` quedó `sin-medir` (salida 3 del portón: no reconoce ninguna
  herramienta de pruebas en el repo), el bullet de lo verificado dice en una línea
  «pruebas no medidas: el portón no sabe correr las pruebas de este repo» y cómo medirlas (declarar el comando en el sitio de la organización, Configuración →
  Tu tecnología → Cómo se corren las pruebas). Nunca «la suite pasó» ni un silencio.
- **Las vueltas y lo abierto, dicho**: el bullet de los revisores copia la línea de
  `node <skill>/scripts/pipeline.js review-rounds --story <s> --repo <r>` («N vueltas de revisores (tope M); quedó
  abierto: …»). Lo que quedó como deuda se nombra; nunca un cierre que parece limpio con deuda adentro.
- **Máximo ~10 líneas** salvo que haya CRITICAL sin resolver (ahí manda COMM.i) o algo haya fallado.
- **El mensaje de commit SÍ va completo al chat** — es lo que el dev tiene que leer para aprobar.
  Es la única excepción al "detalle a pedido".
- **Los recordatorios van en UNA línea combinada y en llano**, no en 3 bloques con emoji y sangría.
  Sólo los que aplican: el del reloj si el Arranque avisó el trabajo a una herramienta de horas
  (`workSignalStarted`); el del pedido de trabajo si la story tiene `work_item` (o su nombre viejo). Sin «smoke», «DoD» ni «ADO» (caso
  2026-10-19: un dev solo, sin herramienta de horas ni Azure DevOps, leía «smoke de DoD» y «cierre en ADO» en su
  primera historia). El contenido normativo no cambia —
  sigue vigente todo lo de arriba (el registro de horas NO se cierra, probarla andando es obligatorio, el pedido se cierra
  después del merge); lo que cambia es cuánto espacio ocupan y cómo se dicen.
- **Sin conteos de líneas, sin listas de archivos tocados, sin rule IDs** en el cierre. Todo eso
  vive en `.advisors/pipeline-runs/<run-dir>/` y en el diff.
- **Lo que no corrió porque no aplicaba no se nombra**: el pase adversarial que no corrió por riesgo bajo, la herramienta de horas
  o Azure DevOps cuando no están. El cierre dice lo que pasó, no lo que no hacía falta.
- **Sin jerga del arnés**: el cierre no dice «gate», «matriz», «done», «riesgo LOW» ni nombres de comandos
  (`/tycon-…`). Se dice lo que significa: «las pruebas de cada criterio corrieron», «para darla por terminada».
  Caso 2026-10-19 (noche): un dev solo leyó «el gate lo salteó por riesgo LOW», «la matriz por criterio da verde» y
  «el reloj de horas y ADO no aplicaron» en su primera historia.
- **Después del commit, lo que sigue en una línea llana** con la frase que lo pide: «Cuando quieras subirla a main,
  decime "mergeala a main"». Nada de cerrarla con un comando.

## 🟢 Limpieza del marker file (MANDATORY post-2026-05-15)

Con `marker.js complete-step prepare-commit` ya marcado, **limpiar el marker del pipeline** para que los hooks dejen de
emitir reminders sobre esta story. Corré `marker.js clear` después del último push y del último pedido, no al aprobar
el mensaje: mientras la corrida está abierta, el gancho pregunta en la ventana antes de guardar. Si la persona decide no
guardar, se cierra igual al final.

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js clear
```

Si el flujo sigue sin pausa a «Cerrar la historia» (`close-work-item.md`), el clear ocurre allá. Si el flujo termina en «Preparar el pull request» (el agente commitea y empuja a su rama, y la persona aprueba el pull request), clear acá, después de abrirlo.

### Si el cierre ofreció la instalación completa

La primera vez que una máquina nueva con la instalación mínima cierra una historia, `marker.js clear` imprime una
oferta: un título, tres renglones (qué cambia, dónde, cómo se vuelve atrás) y las dos órdenes para contestar. Sale una
sola vez por máquina y la decide el cierre, no vos. **Corré `marker.js clear` sin recortar su salida** (sin `| tail` ni
`| head`): la oferta va al final y con un recorte se pierde. Si igual la leíste recortada, su último renglón trae la
orden `offer show`, que la vuelve a mostrar entera sin contestarla (medido: con `| tail -2` el agente vio sólo las
órdenes y la oferta no llegó a la persona).

1. Mostrá el título y los tres renglones **tal cual**, sin resumirlos ni agregarles nada, y preguntá sí o no (con
   `AskUserQuestion` bajo Claude Code; con una pregunta llana en otra herramienta). La recomendación no la das vos: es
   decisión de la persona.
2. Con «sí», corré la orden de `offer accept` que imprimió el cierre (instala la completa; la salida dice si terminó).
   Con «no», la de `offer decline` (queda anotado y no se vuelve a ofrecer).
3. Sin respuesta, no insistas: la oferta ya quedó anotada como mostrada.

No se ofrece ni se pregunta en otro momento: si el cierre no imprimió la oferta, no hay nada que hacer. Si imprimió un
solo renglón con la orden (sesión sin persona delante), no se pregunta: se deja el renglón en el cierre.

**Salteable** si el dev pidió pausa explícita ("dejá el marker, voy a iterar más") — pero entonces el marker queda activo y los hooks van a seguir recordando los steps pendientes hasta que se complete el flujo o se cleane manualmente.

## 🟢 Setear `status: review` en el frontmatter (MANDATORY fix robusto 2026-05-20)

Después de cerrar este paso y **antes del commit de la rama** (el tercer punto de «El orden del cierre»), mutar el frontmatter
de la story de `in-progress` a `review`, para que el cambio vaya en ese commit y no en uno posterior al pedido. Source of
truth durable cross-sesión:

```bash
node ~/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js update-story-status \
  "$STORY_PATH" "review"
```

**Por qué**: si el flujo termina en «Preparar el pull request» (no llega a «Cerrar la historia»), la story queda lista para review pero el `status:` previo (`in-progress`) reflejaría mal el estado real. Otra sesión que abra `tycon-pipeline` sobre esta story va a leer `review` y NO va a re-arrancar el Arranque (PIPE-C5 lo detecta).

**Si «Cerrar la historia» sigue inmediatamente** después de este paso: el `status: review` se sobreescribe a `done` allá. NO es opcional saltearlo — siempre mutá `review` acá aunque vayas a «Cerrar la historia» después; el costo del double-write es trivial y deja el log de mutación más auditable.

**Si el update falla** (frontmatter sin línea `status:` por algún motivo raro): WARNING al usuario pero NO bloquear el commit prep — el dev puede setearlo manualmente.

**El índice `sprint-status.yaml`** se toca sólo si hay uno manual, como en «Implementar». Se busca en la carpeta que dice
`implementation_artifacts` en `_bmad/bmm/config.yaml` o, sin esa clave, junto a la historia o en la carpeta más cercana
hacia arriba dentro del repo (el control del árbol revisado lo busca igual: su renglón es papeleo ahí también), y
`node ~/.claude/tycon-harness/scripts/tools/story-index.js --repo <repo> --mode` dice de qué tipo es. Con `manual` y sin
aviso, el renglón de la historia pasa a `review`, sin tocar los demás. Con `generated` no se edita. Si el comando imprime
un aviso, falla o no está, tampoco: se dice en una línea y se sigue. Si no se encuentra, se dice en una línea y se sigue.
