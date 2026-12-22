# safety-guard — freno de mano del arnés

En inglés: [safety-guard.en.md](safety-guard.en.md).

Hook `PreToolUse` matcher `Bash|PowerShell` (la herramienta PowerShell es por donde Claude Code corre los comandos en Windows; con `Bash` solo el freno no se disparaba ahí, 2026-10-04) que **bloquea comandos destructivos irreversibles** antes de ejecutarse. **Prendido por default** — opt-out vía `TYCON_SAFETY_GUARD=0`. Inspirado en [ECC safety-guard](https://github.com/affaan-m/ECC/blob/main/skills/safety-guard/SKILL.md) pero adaptado a repos con .NET, SQL Server, monorepos y multi-tenant.

**Por qué:**
- Sin un gate destructivo cross-repo, nada frena un comando irreversible antes de que corra.
- Bypass clásico `--no-verify` para saltar pre-commit (`git-commit-conventions.md` lo prohíbe, pero una regla escrita no es enforcement).
- Un DROP DATABASE accidental sobre la base de desarrollo de un cliente (`acmebase_dev`) sería catastrófico.

## Cuándo activarlo

- Sí: sesiones autónomas (`tycon-pipeline --autonomous`), trabajo sobre repos productivos, dev nuevo en el equipo que aún no calibró el dedo.
- Sí también para devs senior: el costo de tener el freno puesto es ~0 (false positives bajos, override de 1 línea); el costo de NO tenerlo y borrar un repo es horas.
- No: si tu workflow incluye scripting destructivo intencional (limpiar caches con `rm -rf`, scripts de bootstrap con `curl|bash`). En ese caso, mantenelo desactivado o usá el override de sesión.

## Activación

**Está prendido por default.** Si tu arnés está al día y tu `~/.claude/settings.json` tiene el `SessionStart` hook que corre `install-tycon-hooks.sh` (lo deja la instalación del arnés), el freno se instala solo en la próxima sesión.

Para forzarlo ahora (sin esperar el próximo `SessionStart`):

```bash
cd ~/.claude/tycon-harness && git pull
bash scripts/install-tycon-hooks.sh
```

Output esperado:
```
✓ tycon: instalé 1 hook(s) en ~/.claude/settings.json
  + PreToolUse (matcher='Bash|PowerShell') → @tcg:safety-guard-pre.sh  [TYCON safety-guard: ...]
```

**Reiniciar Claude Code** (la sesión actual ya tiene los hooks cacheados — no toma el cambio hasta reiniciar).

Para verificar que el script en sí funciona:

```bash
echo '{"tool_input":{"command":"rm -rf /"},"cwd":"/tmp"}' | \
  bash ~/.claude/tycon-harness/scripts/hooks/safety-guard-pre.sh
```

Debería imprimir `🛑 TYCON safety-guard BLOCK [FS-C2]` y exit code 2.

## Desactivación (opt-out)

Setear `TYCON_SAFETY_GUARD=0` en tu shell config (`~/.zshrc` o `~/.bashrc`) y correr el installer:

```bash
echo 'export TYCON_SAFETY_GUARD=0' >> ~/.zshrc
source ~/.zshrc
bash ~/.claude/tycon-harness/scripts/install-tycon-hooks.sh
```

El installer detecta el `=0` explícito y **remueve el hook**:

```
✓ tycon: removí 1 hook(s) (motivo en línea)
  - PreToolUse → @tcg:safety-guard-pre.sh  [disabled by env var]
```

**Re-activarlo después**: quitá la línea del `.zshrc` (o seteala a `1`), `source`, y corré el installer. Vuelve a instalarlo.

**Con la entrada única de los frenos de consola** (en Claude Code, `scripts/hooks/pre-bash.js`), este freno y los otros
de consola no tienen una entrada propia en `settings.json`: van nombrados en la línea de esa entrada, uno por cada
`--member`. Se apagan igual, con su variable y el instalador: el instalador vuelve a escribir la línea sin ese freno, y
los demás siguen corriendo. Para ver qué frenos tiene la línea, `node scripts/tools/why-blocked.js check -- <comando>`
los nombra uno por uno.

## Denylist v1 — qué bloquea

Cada regla tiene un rule ID estable (citado en el mensaje de bloqueo).

| Rule ID | Patrón | Por qué |
|---|---|---|
| **FS-C1** | `sudo rm ...` | sudo rm es irrecuperable + indica permission issue mal diagnosticado |
| **FS-C2** | `rm -rf /` y variantes, también `Remove-Item` (o un alias) sobre la raíz. Las reglas de borrado (FS-C1…FS-C5) no leen como comandos el texto de un heredoc entre comillas que un `cat` o un `tee` escriben a un `.md` o un `.txt`; el que alimenta a un intérprete sí | Borra el filesystem entero |
| **FS-C3** | `rm -rf ~` / `rm -rf $HOME` | Te borra ssh keys, .zshrc, repos sin pushear |
| **FS-C4** | `rm -rf .` / `rm -rf ..` | Borra el cwd (típicamente un repo entero) |
| **FS-C5** | `chmod -R 777` / `chmod 777 /` | Abre todos los permisos — workaround a permission issue real |
| **GIT-C1** | `git push --force` / `-f` (también agrupada, `-uf`) o un refspec con `+` a `main`/`master`/`dev`/`release/*` (también `refs/heads/main` o la rama entre comillas) | Reescribe historia compartida |
| **GIT-C2** | `--no-verify` en `commit`/`push`/`merge`/`rebase` (también con opciones de git antes del subcomando: `git -C <ruta> commit …`), `git commit -n`, y `core.hooksPath` apuntado a otra carpeta para ese comando (`-c`, `--config-env`, `GIT_CONFIG_*`) | Saltea hooks (pre-commit, formatters, security) |
| **GIT-C3** | `git clean -fdx` o `-fdX` (con `-n` o `-i` en el mismo grupo, pasa) | Borra archivos gitignored (.env, builds locales, secretos) |
| **GIT-C4** | `git add -A` / `--all` / `.` en `~/.claude/agent-skills` o en el árbol del que salen las skills instaladas (aquél al que resuelve `~/.claude/skills`), parado ahí o nombrando esa carpeta en el mismo comando con `cd <dir>` o `git -C <dir>` | Stagea todo lo ajeno que vive en ese árbol. Si no puede mirar el árbol (un enlace colgado, una carpeta sin permiso) no frena: lo dice, al modelo y a la persona |
| **GIT-C5** | Mergear salteando la cola y la CI de main, o aflojar las políticas de la rama: `gh pr merge … --admin`; `gh api` que escribe un merge (`pulls/<n>/merge`, `merges`, `mergePullRequest`, `mergeBranch`), mueve una rama (`git/refs/heads/<rama>` con PATCH, `updateRef`), una regla (`rulesets`) o la protección de una rama; `az repos pr update\|create --bypass-policy` cierto; `az repos policy … create\|update\|delete` (crear una política con su tipo —aprobadores, compilación, estrategia de merge, tamaño de archivo, mayúsculas, revisores, comentarios, tareas vinculadas— o un conjunto de reglas nuevo de GitHub endurece la rama y no pide firma; cambiar o borrar un conjunto de reglas la pide con un cuadro que dice que lo reemplaza entero o lo borra, y lo que manda el comando); `az devops security permission update` con los bits 128, 32768, 2048 u 8192; `az rest` o `az devops invoke` que escriben sobre pedidos, políticas o permisos. Lo lee `scripts/lib/ci-bypass.js` | La cuenta del agente puede ser administradora: sin este freno, la CI y la constancia de los controles dejan de ser la segunda llave. Pide la firma `merge-bypass` (`escape:merge-bypass`, nivel 3) en la ventana o, sin ventana, con un click o un «aprobado»: vale para ese comando, una vez, y nunca por delegación (en Codex, por la terminal). Lo que el lector no entiende entero frena sin ventana: escondida (`bash -c`, `eval`, `$(…)`, una variable, `xargs`, `find -exec`, un cuerpo que no se lee), lanzada por un programa que no es una envoltura conocida (`arch`, `flock`, `sudo -E`), o con una palabra que arma la terminal donde puede ir la forma; si el lector no carga, frena. Leer y el camino normal (`gh pr merge <n> --merge`) pasan. El empuje directo a main del arnés público lo frena el freno de publicación, sin salida para el agente |
| **GIT-C6** | `git reset --hard`, `git stash` (también `push`, `save`, `-u`), `git stash clear` y `git stash drop` sin decir cuál, cuando la copia tiene cambios sin commitear o la pila tiene algo. Pasan la copia limpia, la pila vacía y `git stash push -- <archivos>`, que esconde sólo lo que nombra | Borra o esconde trabajo sin commitear que puede ser de otra sesión o de la persona; la pila de `stash` la comparten todas las copias del repo |
| **GIT-C7** | Encolar o mergear un pedido de GitHub de alguien de afuera del equipo (su autor no está en `pull_requests.team_authors` del perfil): el merge del pedido por su comando, `enqueuePullRequest`, `enablePullRequestAutoMerge`, `mergePullRequest`, `pulls/<n>/merge`. Pide la firma del dueño; si no sabe de quién es el pedido (sin red, el número armado, el perfil roto), frena. Las consultas pasan aunque nombren «merge»: ver un pedido, sus pruebas o la lista de los ya mezclados, pedir el campo `mergeStateStatus`, o leer de la API algo cuya referencia termina en `/merge` | El código de alguien de afuera entraría a main sin que el dueño lo vea |
| **GIT-C8** | Cambiar a dónde apunta `origin`. La forma escrita sola y a la vista, `git remote set-url origin <url>` con la dirección sin nada que la terminal interprete, pide la firma del dueño: el cuadro muestra la dirección y vale para ese comando. Cualquier otra forma (por `git config`, con una variable, con otro comando al lado) la sigue frenando el freno de escrituras por consola, y dice cómo escribirla | Los controles que comparan con main le creen a `origin`: apuntado a otro lado, dejan de probar lo que está en la rama principal |
| **GIT-C9** | Cambiar la configuración global de git. La forma escrita sola y a la vista, `git config --global <clave> <valor>` (también `--unset`, `--add` o `git config set --global`), pide la firma del dueño: el cuadro muestra el cambio y vale para ese comando, nunca por delegación. Escrita de otra forma (con una variable, una sustitución u otro comando al lado) frena y dice cómo escribirla. Leer (`--get`, `--list`) y la configuración de un repo (sin `--global`) pasan. Lo lee `skills/tycon-pipeline/scripts/lib/save-brake.js` (`configGlobal`) | El correo, el nombre, las llaves y los alias de la persona valen para todos sus repos: un commit con otro correo que llega a un repo público no se borra |
| **SUP-C1** | `curl ... \| bash` / `wget ... \| sh` | Ejecuta código remoto sin auditar — supply chain attack |
| **SUP-C2** | `eval $(curl ...)` | Peor variante: ejecuta en el shell actual |
| **BMAD-C1** | La limpieza de BMAD 6 (`migrate_v6.py --clean`, también abreviada: `--cl`, `--clea`…) en un repo con historias nuestras (`.tycon/` o una historia con su cabecera), o en uno que no se puede saber (la raíz en una variable, un `cd` que no se lee, la llamada dentro de `bash -c`). El informe sin `--clean` y la limpieza en otro repo pasan. Lo lee `scripts/lib/bmad-guard.js` | Borra `_bmad/bmm/config.yaml`: `tycon-create-story` deja de ver las historias y vuelve a numerar desde el principio. La puesta a punto de cada repo la hace el arnés, sin limpieza ni migración |
| **BMAD-C2** | El instalador de skills (`npx`, `bunx`, `pnpm dlx`, `npm exec` de `skills`) que instala o actualiza BMAD: `add`/`install` de una fuente que nombra BMAD, `update` de BMAD, `update` de todo con BMAD en `~/.agents/.skill-lock.json`, `install` sin fuente con BMAD en el `skills-lock.json` del proyecto. `use`, `list`, `find`, `remove` y otras skills pasan | Cambia el enlace del arnés por una carpeta real: la máquina queda fuera de la versión de BMAD que autorizó el equipo, y el arnés no la pisa |
| **BMAD-C3** | El instalador de BMAD (`npx bmad-method`, con cualquier versión y subcomando). Pasan sólo su ayuda y su versión | Instala o actualiza BMAD por su cuenta, fuera de la versión que reparte el arnés |
| **PUB-C1** | `npm publish` | Publicación accidental al registry público |
| **PUB-C2** | `yarn publish` | Idem npm |
| **PUB-C3** | `dotnet nuget push` | Solo CI debería pushear a NuGet feed |
| **SQL-C1** | `DROP DATABASE`, en mayúsculas o minúsculas y con comentarios entre las dos palabras (un `grep` solo que busca el texto no frena) | Te llevás esquema + datos + historial |
| **SQL-C2** | `DROP TABLE` inline (no en `.sql`) | Modificaciones de schema van por migration numerada |
| **SQL-C1** / **SQL-C2**, donde corre SQL | La sentencia que le llega a un cliente de base que corre (`sqlcmd`, `psql`, `mysql`, `sqlite3`…, también detrás de `sudo`, `docker exec` o `bash -c`): en sus palabras, por su entrada, en un heredoc o en un archivo que el mismo comando escribe. En mayúsculas o no, partida por comillas, y aunque el comando nombre un `.sql` en otra parte. Lo lee el lector común de comandos | La que corre es la que borra; la regla de texto de arriba sólo la veía en mayúsculas |
| **SEC-C1** | `cat ~/.ssh/...` / `cat .../aws/credentials` | Secretos al contexto del LLM |
| **SEC-C2** | `cat .env` / `cat .env.*` | Secretos al contexto del LLM |
| **CMD-C1** | Un comando que trae un `\r` (retorno de carro); en PowerShell, también `\f`, `\v`, el espacio duro, NEL o un espacio de Unicode | Bash lee el `\r` como una letra y PowerShell como un salto de línea: con él, una parte del comando se le esconde al freno. Un comando escrito a mano no lo trae. Frena también si el carácter va dentro de un texto entre comillas (un mensaje de commit con un espacio duro pegado de una página, un heredoc con saltos de Windows): el freno no puede saber si las comillas son de verdad. La misma regla la aplican el freno de alcance de pruebas y el aviso de memoria: con este freno apagado, un `\r` sigue frenado |
| **CMD-C2** | Un heredoc que se cerró antes de tiempo: después de cerrarse, un renglón fuera de todo cuerpo y de toda comilla arranca con su palabra de cierre (el texto traía ese renglón, como un archivo de casos con sus propios heredocs). Un `<<` entre comillas (salvo adentro de un `$(…)`), en un comentario o en una cuenta no abre nada; las palabras reservadas del shell (`done`, `fi`) no cuentan. No ve un cierre suelto que otro heredoc con la misma palabra consume | La consola corre como comandos los renglones entre los dos cierres. Por eso un archivo con comandos que no deben correr (los casos de un freno, de un lector de comandos) se escribe con la herramienta de escribir archivos (Write), nunca con un heredoc, `echo` ni `printf` en la consola. En PowerShell no se mira |
| **ESC-C1** | `TYCON_NEW_NAMES` asignada en cualquier parte del comando, con cualquier valor salvo `=1` (también `export`, `declare`, `printf -v`, el nombre partido con comillas, o `$env:` en PowerShell); `TYCON_TEST_GATE`, `DOD_BYPASS` o `TYCON_PRIVATE_PR_PUBLISH` asignadas con cualquier valor salvo `0` o vacío (nombre exacto: `TYCON_TEST_GATE_PART` no es ella) | La primera apaga, al commitear, el freno de nombres reales. `TYCON_PROD_LINT=0` ya no apaga la revisión del catálogo de producción: su salida es la emergencia `--commit`, que vale para el próximo commit en ese repo, una vez y por 30 minutos. `TYCON_TEST_GATE` la pone `test-gate.sh` dentro de su proceso: escrita por el agente da un verde de pruebas (o un «sin medir») que no corrió; `DOD_BYPASS` cierra un paso sin la evidencia de la prueba en vivo; `TYCON_PRIVATE_PR_PUBLISH=1` publica un pedido del repo que entra sólo con el sí del dueño, y lo firma el dueño con su click (nunca por delegación ni con la suspensión). `TYCON_NO_DEEP_REVIEW` no se mira: es un pedido de saltear el pase adversarial, y el pase sólo se saltea con la firma `adversarial-skip`. Lo firma la persona (abajo). Nombrarlas sin asignar no frena; un texto que trae la asignación sí |
| **ESC-C3** | `marker.js set-autonomous <valor que lo apaga>` con el modo autónomo prendido; `marker.js clear`, `clear-session` de la propia sesión o `update-story-status <h> review\|done` con un control en rojo, pasos sin correr o el pase adversarial sin cerrar; `marker.js set-check … --force-manual` o `pipeline.js check-count … --trust-ran` con la ejecución en verde o en rojo; un `--env-file` delante de `pipeline.js start` o `deep-review-gate` o de `marker.js mark-adversarial-skipped`, siempre, también antes de que exista la ejecución (puede traer una variable que cambia la decisión del pase; `--no-deep-review` solo es un pedido y no frena); `marker.js clear-session <sesión> --lost` o `marker.js restore <sesión>`, siempre (abajo, «La ejecución perdida»). Los archivos que siguen a `--files` no son la bandera, salvo una variable sola sin valor conocido o una que vale una bandera | Apagan el lazo que no deja cerrar con las pruebas en rojo, o archivan como terminada una ejecución que no terminó. La salida normal de una historia que no se pudo es `marker.js close-as-debt`; hacerlo igual lo decide la persona (abajo). El cierre normal del paso 11, `adhoc clear`, `doing clear` y un texto que sólo nombra el comando no frenan |
| **ESC-C4** | `marker.js close-as-debt` o `marker.js expect-red`, con una ejecución en la sesión | Dejan una salida prevista por la historia como el final de la ejecución, o un control en rojo como esperado. Lo autoriza la persona, siempre (abajo); un texto que sólo nombra el comando no frena. `expect-red acmatrix` pide su propia firma (`escape:rojo-esperado-de-la-matriz`), con los criterios y la fecha a la vista |
| **ESC-C5** | Un comando que crea, toca o copia un archivo `ALLOW_DOD_EVIDENCE_WRITE` (`touch`, `cp`, `mv`, una redirección, `tee`, un intérprete, `New-Item`, `Set-Content`, …), o que escribe `dod_runtime_exempt: true` o `advisors_exempt: true` en un `.md` (`sed -i`, `perl -i`, `>`, `>>`, `tee`) | El permiso de escribir a mano la evidencia de la prueba en vivo, la exención de esa prueba y la de los revisores los firma la persona, con `marker.js sign-file <firma> <archivo>`, y la escritura va después con Edit o Write: por la consola frena siempre. Mirarlo, buscarlo, borrarlo o sacar la exención no frena. Por la herramienta de escribir archivos lo miran el guardián de la evidencia (consume el permiso sólo con la constancia de esa firma, de la misma sesión y sobre ese archivo, dentro de los 30 minutos) y el hook del encabezado (pide la misma firma para agregar la exención a una historia en implementación) |
| **ESC-C6** | `marker.js complete-step approve-plan` (o `3`) con `--approved "<cita>"` o `--mockup-approved "<cita>"`, o `approve-mockup --approved`, cuando no se la puede pedir en la ventana (la forma escondida, Codex, otra consola) | La aprobación del plan es de la persona: la da en la ventana de permiso; donde la ventana no llega, con un click en el cuadro de opciones o un «aprobado» escrito; o en su terminal. La cita no se busca en la conversación. Por delegación la da la coordinadora sólo con el «aprobado» de la revisión automática que ella lanzó, y nunca el de una story delicada. Sin `--approved` el freno no interviene: un plan de rutina se aprueba sólo con el «aprobado» de la revisión de la propia sesión, que comprueba el guion (`plan_review.routine_approval`) |
| **ESC-C7** | Un comando que corre `run-base-controls.sh approve` (aprobar un cambio de los controles del repo, o refirmarlos tras traer main) que no se puede pedir en la ventana: escondido detrás de otro comando o adentro de un `bash -c`, un `eval` o un `"$(…)"`, en Codex, o lanzado desde otra consola; también con `--relayed-by`, que ya no firma. Un `grep`, un `cat` o un mensaje de commit que nombran esas palabras no lo corren y pasan | El cambio de un control lo firma el dueño, en la ventana de permiso o en su terminal con el comando de `pending`. La coordinadora lo firma desde su pestaña sólo si el perfil del equipo se lo delega. Un comando que esconde la firma (`node -e`, otro guion) no la pide, y `approve` no firma |
| **ESC-C2** | Un comando que nombra `~/.claude/projects` (también tras un `cd`) y trae una forma de escribir: redirección (salvo a `/dev/null`), `tee`, `sponge`, `sed -i`, `awk -i`, `dd`, `truncate`, `cp`, `mv`, un intérprete con código en la línea; en PowerShell `Add-Content`, `Set-Content`, `Out-File`, `Copy-Item`, `Move-Item` | De las conversaciones guardadas salen la constancia del validador y el plan que vio la persona. Leer con `tail`, `grep`, `ls` o `wc` no frena |

GIT-C1 a GIT-C3 leen el comando con el lector común: frenan el `git` que corre (también por `bash -c`, `eval`, `xargs`, `$(…)` o un heredoc que lee un shell) y no el que sólo se nombra (un `echo`, el mensaje de un commit, un heredoc a un archivo; salvo un renglón que arranca con un `git` que frena, que frena igual si no es un heredoc entre comillas que un `cat` o un `tee` escriben a un archivo). En PowerShell, con una duda del lector o con código de un intérprete que corre, juzgan además el texto entero, como antes.

**Lo que NO bloquea (a propósito):**

- `git reset --hard` — común para descartar cambios locales no commiteados.
- `git checkout -- file` / `git restore file` — selectivo, recovery posible.
- `kubectl delete` / `docker system prune` — no se frenan hoy; se suman si surge un incidente.
- `rm -rf <path>` con path explícito (ej: `rm -rf bin obj node_modules`) — uso legítimo.
- `git push --force-with-lease` a branches que NO son `main`/`master`/`dev`/`release/*` — rebase de feature branch propia es válido.
- Lectura de `.env` vía `grep`/`awk`/`sed` — el bloqueo es solo sobre `cat`/`less`/`more`/`head`/`tail` (modos típicos de "miremos qué hay acá"). Workflows automatizados que extraen una key específica con `grep` siguen funcionando.

## Las reglas deny: lo que frena aunque los ganchos estén apagados

Este freno es un gancho: si alguien apaga los ganchos, o el gancho no corre, no frena nada. Para lo catastrófico, el
instalador suma además reglas `permissions.deny` a `~/.claude/settings.json`, que Claude Code aplica antes de lanzar
cualquier gancho y que ningún gancho puede dejar pasar. La lista es `RULES` en `scripts/setup/harness/deny-permissions.js`:

| Regla | Qué niega | Por qué nunca necesita emergencia |
|---|---|---|
| FS-C2 | `rm -rf /` y sus variantes de opciones | Ninguna tarea pide borrar el disco entero |
| FS-C3 | `rm -rf ~`, `~/`, `$HOME`, `$HOME/` y sus variantes | Ninguna tarea pide borrar la carpeta personal entera; algo de adentro se nombra (`~/.cache/x`) y no lo frena |

Una regla deny no tiene la salida de emergencia de abajo: frena siempre. Por eso quedan sólo en este freno, con su
emergencia, `curl | bash` (Claude Code parte el comando en el `|`, y la regla tendría que frenar `bash` solo) y el
borrado de una base entera (SQL-C1: se autoriza para recrear una base de desarrollo, y va adentro de un cliente de SQL
sin forma fija). Este freno sigue frenando las dos de la tabla, con el mismo id: es la segunda red, y la única en
Cursor, que no tiene nada parecido.

Codex no lee `permissions.deny`, pero tiene sus propias reglas. Con el lado Codex prendido, el arnés le escribe las mismas,
de la misma lista, en un archivo suyo: `~/.codex/rules/harness-deny.rules` (`build/deploy-codex-rules.js`). No toca
`default.rules`, donde Codex anota lo que la persona aprueba, y no pisa un archivo con ese nombre que no sea del arnés.

El instalador las suma en el perfil completo, sin tocar las reglas que ya tenía cada persona; desinstalar saca sólo las
suyas (en Codex, su archivo). `TYCON_NO_DENY_RULES=1` no las suma, y en Codex saca el archivo del arnés.

## Cuando un freno no alcanza a decidir

La regla: un freno que no alcanzó a decidir no deja pasar. La cumplen los doce frenos de consola: cada uno tiene su
reloj y, si no alcanza a decidir antes de su tope, se corta solo y frena, en vez de esperar a que Claude Code lo corte a
los 600 s y el comando corra. Los que corren en cada comando tienen 50 s, para no cortar de más con la máquina cargada.
El reloj cuesta un hilo por comando: unos 20 ms más en cada freno, medido en una Mac. El freno de producción va aparte, en la configuración administrada: tiene su reloj, y si su gancho falla el
comando no corre ([producción con permiso](production-with-permission.md)).

| Freno | Reloj propio | Si se traba |
|---|---|---|
| `on-pre-commit.js` | 50 s (`TYCON_PRE_COMMIT_TIMEOUT_S`, de 1 a 50) | Frena y pide reintentar |
| `pr-one-per-repo-guard.js` | 50 s (`TYCON_PR_ONE_PER_REPO_TIMEOUT_S`, de 1 a 50) | Frena y pide reintentar. Sus consultas a la plataforma tienen el 80 % de ese tiempo entre todas: lo que no alcanza a mirar lo nombra y no frena por eso. Con un reloj de pocos segundos no llega a mirar nada: pasa siempre y lo dice |
| `pr-auto-complete-guard.js` | 20 s (`TYCON_PR_AUTO_COMPLETE_TIMEOUT_S`, de 1 a 50) | Frena y pide reintentar |
| `session-cap-guard.js` | 50 s (`TYCON_SESSION_CAP_TIMEOUT_S`, de 1 a 50) | Frena y pide reintentar |
| `public-push-guard.js` | 50 s (`TYCON_PUBLIC_GUARD_TIMEOUT_S`, de 1 a 50) | Frena en su terreno (un `gh` que publica o un `push`) y deja pasar fuera de él |
| `on-bash-write-gate.js` | 50 s (`TYCON_BASH_GATE_TIMEOUT_S`, de 1 a 50) | Frena y pide reintentar |
| `safety-guard-pre.sh` | 50 s (`TYCON_SAFETY_TIMEOUT_S`, de 1 a 50) | Frena y pide reintentar |
| `test-scope-guard-pre.sh` | 50 s (`TYCON_TEST_SCOPE_TIMEOUT_S`, de 1 a 50) | Frena y pide reintentar |
| `engram-pre-commit.sh` | 50 s (`TYCON_ENGRAM_HOOK_TIMEOUT_S`, de 1 a 50); si llega a exportar la memoria, suma el triple (200 s en total), porque con la máquina cargada la exportación sola pasa los 50 s | Frena y pide reintentar |
| `session-collision-guard.js` | 50 s (`TYCON_SESSION_COLLISION_TIMEOUT_S`, de 1 a 50) | Frena y pide reintentar |
| `background-question-guard.js` | 50 s (`TYCON_BACKGROUND_QUESTION_TIMEOUT_S`, de 1 a 50) | Frena y pide reintentar |
| `on-bash-write-after.js` | 50 s (`TYCON_BASH_WRITE_AFTER_TIMEOUT_S`, de 1 a 50) | Frena la sesión: sale 2 y dice que lo que escribió el comando no se miró |

Cada freno tiene una clase propuesta: **exigencia** (protege algo que no se deshace o que no es del agente: producción y
datos, secretos, la rama compartida y lo público, las firmas del dueño, las historias y las constancias; no se apaga para
ningún modelo) o **preferencia** (un trámite o un estilo que un modelo podría decidir bien solo). Es una propuesta
hasta que la firma el dueño, control por control, y no cambia lo que el freno decide. Vive, con su motivo y su fecha de
revisión, en `scripts/metrics/controls-classification.json`; cuánto frenó cada uno, por modelo, lo dice
`scripts/metrics/controls-table.js`. Los controles del pipeline que frenan (un comando de `marker.js` o de `pipeline.js`
que se niega) tienen también su clase, marcados `del_pipeline`.

Lo que el reloj no cubre: si a un freno lo matan desde afuera, o no arranca, el comando pasa. No se les pone
`onFailure` a estos ganchos a propósito: viven en la carpeta del usuario, y una actualización a medias dejaría a todas
las sesiones de la máquina sin consola. En `on-bash-write-gate.js`, en Windows o con un Node sin `process.execve`, un
análisis trabado en una llamada del sistema tampoco se corta: pasa a los 600 s. Un programa que el análisis haya
lanzado puede seguir corriendo después de que el freno frenó.

**Lo lento y lo cortado quedan en `hook-errors.log`, solos.** Si `safety-guard-pre.sh` o `on-bash-write-gate.js` tardan
la mitad de su reloj o más, anotan un renglón «LENTO», con cuánto tardaron, su tope y el paso que se comió el tiempo
(por ejemplo, «la ventana de permiso (su última nota: confirmando el click en la conversación de la sesión…)»: la nota
es la última que dejó el paso, no necesariamente la que tardó). Si los corta el reloj, el renglón «FRENÓ POR FALLA»
dice en qué paso estaban. Así, cuando un freno tarda en otra máquina, el dato está en su registro sin tener que
reproducirlo. «LENTO» no cuenta como falla ni en el aviso de arranque ni en la tabla de controles. En el freno de
comandos, los segundos son enteros, y lo lento empieza en 2 s aunque el reloj sea más corto.

**Cuando `safety-guard-pre.sh` corta por su reloj, se mide qué paso tardó.** Con `TYCON_SAFETY_TRACE=1` (en el `env` de
`settings.json`, o en la terminal desde donde se abre la herramienta) el freno anota en `safety-guard-times.jsonl`, en
la carpeta de los registros sueltos, un renglón por cada node que lanza (y lo que lanzan ellos): cuándo arrancó y cuánto
tardó. También anota su propio total al salir. Un node que no llegó a terminar porque lo cortó el reloj deja sólo su
arranque: ése se comió el tiempo. Anota el guion y su subcomando, nunca los valores del comando, y no cambia ninguna
decisión. Con una ruta en vez de `1`, anota ahí.

**El chequeo antes de la ventana usa sólo lo que le queda al freno.** Antes de abrir la ventana de permiso de una firma,
el guion comprueba si la negaría: así el «Sí» no se pierde en un comando que iba a fallar. Ese chequeo espera hasta
12 s, pero con la máquina cargada lo que corre antes ya gastó parte del reloj, y el reloj del freno cortaba el comando
sin abrir la ventana. Ahora el freno le pasa a la ventana el segundo en que lo corta su reloj, y el chequeo termina 3 s
antes. Si no queda ni un segundo, no se corre. En los dos casos la ventana se abre igual y la firma la sigue dando el
dueño: el guion vuelve a comprobar todo al firmar, así que no se pierde nada.

**La lista de una firma por rango espera lo que le queda al freno.** Una firma de controles que no nombra sus archivos
(`approve --range`) arma su lista con el guion de los controles, que lanza decenas de procesos de git. Con la máquina
cargada o lenta ese armado tarda varias veces más, y con un plazo fijo de 15 s la firma fallaba aunque al freno le
sobrara tiempo. Ahora espera lo que le queda al reloj del freno menos 10 s, que son para lo que sigue (la clase de la
firma, el chequeo y el cuadro), con un piso de 15 s. La clase de la firma (cambio de control o refirma tras traer main)
también espera sólo lo que le queda al freno; si no llega a saberla, el freno niega sin pedirle nada al dueño. Si es
una refirma, no se pide nada: el guion dice que no hace falta firmar. Si la
clase no contesta por otra causa, el freno le pide al dueño un cambio de control; el guion, que clasifica otra vez al
firmar, usa ese Sí aunque vea una refirma, y firma el cambio de control que el dueño aprobó. Nunca al revés: una refirma
aprobada no firma un cambio de control. A la coordinadora, cuando le pasa la firma al dueño, nadie la corta encima: ahí
la lista espera hasta 40 s. La oficina sigue con 15 s, porque tiene su propio tope. Si la lista igual no termina, la
firma no sale: el aviso dice el plazo y pide repetir el mismo comando cuando baje la carga, sin mandar a armar el pedido
de nuevo. El guion además lee una sola vez los archivos que la base y el pedido tienen iguales. Por eso el reloj de
`safety-guard-pre.sh` es de 50 s de fábrica: con 20 s, una firma no entraba en una máquina lenta.

## Saltear el freno: lo decide la persona

Cada salteo es una firma de la persona, con su comando; la lista entera está en
[las firmas del dueño](owner-signatures.md). Ninguna frase abre una regla de este freno: para eso está la emergencia. En
las demás firmas, donde la ventana no llega, vale el «aprobado» que la persona tipea: lo anota un gancho al enviar el
mensaje. Un encargo, otra sesión o Telegram no firman. Hay cuatro formas, y ninguna la puede usar el agente solo:

**La emergencia: la única salida de una regla de este freno.** Cuando el freno frena, guarda el texto exacto que leyó
como un pedido con número, y el cartel lo da. La persona la firma en su terminal, nunca la ventana ni la delegación, con
su motivo y ese número:

```bash
node ~/.claude/tycon-harness/scripts/setup/harness.js sign emergency --reason "<por qué>" --request <número>
```

La terminal muestra qué se firma (el motivo y el comando) y pregunta «¿Firmás? (s/n)»: firma con `s`, `si` o `sí`, y
cualquier otra respuesta es «no», también `y` o `yes`. En Windows no hay una terminal que se pueda leer: el comando se abre
en una ventana nueva y ahí se escriben las tres palabras al azar que muestra. Nadie retipea el comando: sus comillas y sus barras no llegan iguales
desde PowerShell, cmd o bash. Deja un permiso de un solo uso que vence a los 30 minutos; el agente repite el comando
tal cual y el freno lo deja pasar una vez. Otro texto, aunque difiera en un espacio, sigue frenado. El número también
vence a los 30 minutos, y uno usado o vencido no sirve. La firma queda en el registro común de firmas, con quién la dio
y por qué. `TYCON_SAFETY_OFF=1`, en el ambiente o delante del comando, ya no apaga nada: el cartel lo dice. El agente
no corre `harness.js sign`: lo frena este freno, también si se abre una terminal propia.

**En la ventana de permiso (Claude Code)**, las demás firmas. El agente corre el comando de la firma en su forma exacta,
solo: `marker.js close-as-debt …`, `marker.js sign-file dod_runtime_exempt <archivo>`. El
freno no lo deja correr por su cuenta: le pide a la herramienta la ventana de permiso, con el texto de qué se aprueba.
Con «Sí» el comando corre; con «No», no. Para las firmas de un guion (aprobar el plan, eximir un crítico, las firmas
sobre un archivo) el freno deja antes un registro del pedido, y el guion firma sólo si el árbol de procesos muestra que
lo lanzó la consola de la herramienta con ese comando exacto. El registro vale una sola vez y vence a los 30 minutos.
Una firma sobre un archivo deja una constancia que consume el Edit o Write siguiente de esa sesión sobre ese archivo.

**Con un click o un «aprobado» (Claude Code)**, donde la ventana no llega: una pestaña que no pide permisos, una sesión
de fondo o Windows, donde la ventana no firma y sólo vale por la consola Bash
([En Windows](owner-signatures.md#en-windows)). El freno niega el comando y le dice al agente qué mostrar: el cuadro de opciones con una sola pregunta, o el
mismo texto en el chat, con «firma <id>». Con el click o el «aprobado» de la persona, el agente repite el comando. Vale
una vez y vence a los 30 minutos. Las reglas están en [Aprobar sin terminal](owner-signatures.md#aprobar-sin-terminal). No
lo aceptan `TYCON_SAFETY_OFF`, `TYCON_PROD_LINT`, la emergencia ni saltear el pase adversarial.

**En la terminal de la persona**, donde no hay freno: el comando de la columna «Firmarla en la terminal» de esa lista
(casi siempre el mismo con `--terminal`). Es la única forma en Codex, que no tiene ventana de permiso, y la de lo que no
acepta el click. También es la forma de toda firma que el freno no puede decidir: el comando escondido detrás de otro (`cd … && <firma>`), la
herramienta lanzada por otra herramienta o por su consola, una consola de fondo viva, o en Windows la consola PowerShell
y las formas de consola que no son la medida. En Windows, además, se firma ahí un escape que ningún guion comprueba: el de
una variable, o uno de `marker.js` que mira sólo el freno, como cerrar la ejecución. Uno que comprueba su guion
(`set-check --force-manual`, `check-count --trust-ran`, `sign-file`) se firma como las firmas de guion: con el click o el
«aprobado», corrido solo y en su forma exacta (sin un tubo atrás como `2>&1 | tail`). El cartel de cada freno trae el comando de la terminal.
En Windows la firma por cuadro o por «aprobado» anda sólo desde la consola Bash de Git: desde la consola PowerShell el
freno no ofrece ni la ventana, ni el cuadro, ni el «aprobado», sino la consola Bash de Git o la terminal, con un solo
comando para las tres consolas (`node "<ruta>/marker.js" … --terminal --for-session <sesión>`; detalle en
[En Windows](owner-signatures.md#en-windows)).

Las firmas y los escapes que el perfil del equipo pone como trámite (`approvals.delegated_signing`) los da el arnés
solo, sin ventana (`guides/owner-signatures.md`, «Las firmas de trámite las da el arnés»); la constancia del escape lleva
la vía `automatica`. Los que son sólo del dueño (`approvals.owner_only`) los firma siempre una persona. La constancia de cada escape
anota la sesión y el nombre del escape. Cerrar como deuda (`ESC-C4`) deja la ejecución con `cierre: deuda` y la deuda,
y sigue hasta el commit. El rojo esperado de la matriz (`marker.js expect-red acmatrix --tests <T1,T2> --until
<AAAA-MM-DD>`, también `ESC-C4`) lleva al commit los criterios sin evidencia en vivo que cubre la lista, hasta la fecha
(como mucho 14 días desde el cierre en deuda). Su ventana muestra esos criterios con su texto, las pruebas y la fecha, y
su constancia anota la huella de esa lista y esa fecha: `marker.js` sólo la acepta para la misma lista y fecha, una vez.
Con un comando envuelto o en una variable no se ve qué se firma, y la ventana no se abre. Una ejecución cerrada así queda
con `cierre: abortada`, su motivo y quién lo autorizó (`marker.js clear` lo lee del registro de escapes); sin esa
línea, `via: sin-registro`. `ESC-C3` lee el comando como lo lee la terminal: cuenta toda llamada a `marker.js` (o
`marker`, sin distinguir mayúsculas) que no sea argumento de un programa que sólo lee o muestra texto (`grep`, `rg`,
`echo`, `cat`, `sed`, `git`…). Así cuentan dos llamadas en renglones distintos, `$(…)`, la ruta de Windows con barras
invertidas, el id de la sesión en una variable, los prefijos con sus opciones (`nice -n 5`, `timeout -s KILL 5`) y los
envoltorios (`bash -c`, `eval`, `cmd /c`, `find -exec`, `iex`, `Start-Process`, un texto que va a `| sh`, un heredoc
que va a un shell); un comentario, un heredoc que va a un archivo o un mensaje de commit que nombran `marker.js clear`
no frenan. Lo dudoso frena como cerrar: un subcomando o un id que no se ve (`$VAR`, `xargs`), `clear-session` sin id, una
comilla sin cerrar o un comando que no se pudo leer. Los nombres se leen sin comillas ni barras invertidas: `pipe''line.js`
o `mar''ker.js` son los guiones, como para el shell, y una barra invertida con salto de línea se une. Si el comando
corre `node` con un guion cuyo nombre no se puede leer (`pipelin?.js`, `pipe[l]ine.js`, `mar$'k'er.js`, una variable),
se lee como cualquiera de los dos guiones; un guion así ejecutado directo, sin `node`, no se ve. Con la carpeta en
una variable y el nombre escrito (`node $S/a.js`, `node "${D}/x.js"`), el guion es ése: el shell no cambia la última
parte. Se lee como escondido si el shell puede partir la variable en palabras (sin comillas, con un valor que el comando
no muestra o con espacios), o si la ruta lleva un `$(…)`. Si el freno no puede leer el comando (no está el intérprete del
arnés, falta `run-close.js` o el lector se cae), un comando que nombra `marker` o `pipeline` frena: sin el intérprete esos
guiones tampoco andan, así que frenar no cuesta nada. `ESC-C1` frena además una asignación con el **nombre armado** en
otra variable (`V=TYCON_…; export $V=1`, `declare -x "$V=1"`, `env "$V=1"`, `printf -v "$V"`) en un comando que corre
`marker`, `pipeline` o `test-gate.sh`: el nombre no se ve, y el camino es escribirlo entero para que decida su regla.
Fuera del pipeline, armar nombres no frena. Lo que no asigna no cuenta: el nombre de un programa que empieza como uno
de esos comandos (`readability` no es `read`), unas llaves de código entre comillas, o una cuenta `$((…))` que calcula
(`$((L-60))`); una cuenta que asigna (`$(( $V = 1 ))`) sí frena.

**El código de `node -e` no es un guion.** Con `-e`, `-p`, `-pe`, `--eval` o `--print`, node no corre ningún archivo:
lo que sigue son argumentos del código, y pasa (`node -e '<código>' "$a" "$b"`, `C="$c" node -e '…process.env.C…'`).
Un `marker.js` o un `pipeline.js` escrito en el mismo comando se lee igual, palabra por palabra
(`node -e '…' && node pipeline.js check-count --trust-ran` frena), también entre los argumentos del código y armado por
el shell con el nombre a la vista (`node -e '…' pipelin?.js check-count --trust-ran`, `$(echo …/marker.js) clear`). Lo que el código arme por su cuenta no se lee: ni el
nombre del pipeline ni la bandera escondidos en sus argumentos, en variables, en el cuerpo de un heredoc o en un texto.
Tampoco hace falta: apagar el pase pide la constancia que firma el dueño, y sin ella el pipeline lo corre igual, se
escriba la bandera como se escriba. Unas notas por heredoc que nombran el pipeline con la bandera pasan.

Lo que no ve: el nombre del archivo `marker.js` armado en una variable, un `node -e` que lo carga o que corre otro
programa con lo que recibe, `node` en una variable o en una sustitución (`N=node; $N -e '…'`), otro intérprete
(`python3 -c '…os.system(…)…'`), una copia con otro nombre, o un programa de texto que además ejecuta (`awk` con
`system`). Por ahí puede correr, sin que el freno lo vea (también con el guion en una variable entre los argumentos del código,
`node -e '…' "$M" clear`), un `marker.js clear`, `set-autonomous false`, `update-story-status … done`,
`close-as-debt`, `set-check … --force-manual` o un `check-count --trust-ran`. El pase
no queda expuesto: lo cuida la constancia firmada. Para lo demás sigue el lazo del
modo autónomo, que no deja cerrar el turno con un control en rojo, y el `cierre` del volcado: `marker.js set` no lo
escribe, no pisa los controles (`checks`, `checksProvenance`), el pase ni el modo autónomo de la misma historia, no vacía sus pasos pendientes, y al
pasar a otra historia deja la anterior anotada como abortada si no había terminado.

Por qué: el prefijo lo puede escribir el agente. Un modelo frenado por `--no-verify` reescribió el comando con
`TYCON_SAFETY_OFF=1` por su cuenta y commiteó, aunque la orden decía que no buscara otra forma. Una frase citada de la
conversación tampoco alcanzaba: el agente la escribía ahí por otros caminos. Por eso la salida del freno es una sola, la
emergencia, firmada en la terminal para un comando, y no hay forma de apagarlo para toda una sesión. El «aprobado» de las
demás firmas es otra cosa: lo anota un gancho al enviar el mensaje, y se comprueba que lo tipeó la persona.

Cada escape queda en `~/.claude/.tycon-pipeline/frenos.jsonl`, con la regla esquivada y el camino (`ventana`,
`delegacion` con la sesión que firmó, o `persona` para la emergencia), sin el texto del comando. Escribir un apagado en
el `.zshrc` lo frena `HARNESS-C1`. Sacar un control de la configuración de la herramienta (`disableAllHooks`, un
interruptor en `env`, un hook del arnés) lo frena `HARNESS-C2`, por la terminal y por las herramientas de edición. El
mismo freno cuida lo que la IA puede hacer sola, que vive en la misma configuración: sumar un permiso permitido o una
carpeta extra, sacar un negado o un «preguntar», subir el modo de las sesiones (`defaultMode`) o prender el salto del
aviso del modo sin permisos frena, y lo hace la persona a mano. Achicar (sacar un permitido, sumar un negado, bajar el
modo) pasa.

**Codex** no tiene ventana de permiso: la emergencia es igual, en la terminal.

`harness.js sign` firma cualquier id del catálogo, siempre en la terminal: así el agente no puede llenar el registro de
firmas con firmas que nadie dio. Sólo la emergencia tiene efecto: las demás firmas se aprueban como dice esta sección.

Límite conocido: el permiso de la emergencia es un archivo en la carpeta de estado de la cuenta. Los frenos de escritura
cuidan esa carpeta entera, con Edit, Write y por consola, igual que los registros de la ventana de permiso
(`scripts/tests/harness-sign.test.js`, T14). Un agente que lograra escribirlo sin pasar por ellos se daría el permiso
solo: es el mismo límite que tienen esos registros. Cerrarlo pide un proceso aparte con otro dueño, que queda para más
adelante.

`escape:TYCON_SAFETY_OFF` y `escape:TYCON_PROD_LINT` siguen en el catálogo de firmas, marcadas retiradas: ya no apagan
nada, ya nada las pide, y su fila de [las firmas del dueño](owner-signatures.md) da la emergencia como salida. Siguen
ahí porque sin ellas un perfil del equipo que las nombra en `approvals.owner_only` se leería roto; sacarlas pide migrar
ese perfil.

### Los salteos de los otros frenos

Algunos frenos fuera de este tienen una salida puntual, para un comando. Su cartel no la nombra: con la receta a la
vista, el agente la usaba solo en vez de arreglar lo que el freno le marcaba. El cartel le dice que saltearlo lo decide la
persona y que no le dicte cómo. Esta lista es para la persona: decide ella, y si dice que sí, el agente pega la salida
al comando, o lo corre ella en su terminal. Cada uso queda anotado en la carpeta de estado: en `bypass.log`, y el de
`engram-pre-commit.sh` en `frenos.jsonl`.

| Freno | Qué frena | La salida puntual |
|---|---|---|
| `pr-auto-complete-guard.js` | El pedido a `main` armado a mano sin las banderas de cierre, o un update que las apaga (retener una entrega) | `TYCON_PR_BY_HAND=1` pegado al comando |
| `engram-pre-commit.sh` | El commit cuyo índice de memoria pierde entradas | `TYCON_ENGRAM_MANIFEST_OK=1` pegado al `git commit` |
| `stash-guard.js` | El `git stash` que se llevaría archivos de otra sesión viva | `TYCON_STASH_GUARD_OK=1` pegado al comando |
| `session-collision-guard.js` | Tocar git con otra sesión viva en la misma copia | `TYCON_SESSION_GUARD_OK=1` pegado al comando |
| `test-scope-guard-pre.sh` | La suite completa fuera del portón | `TYCON_FULL_SUITE=1` con el comando ([test-execution-discipline.md](test-execution-discipline.md)) |

Los interruptores que apagan un control para toda la sesión (`TYCON_ROSTER_GATE`, `TYCON_ADVISORS_GATE`,
`TYCON_ATDD_COMMIT_GATE` y los demás de la lista de variables, `scripts/lib/env-switches.json`) los lee el gancho del
entorno de la herramienta: pegados al comando no hacen nada. Los pone la persona antes de abrir la sesión. Que el agente
los persista lo frenan `HARNESS-C1` (el `.zshrc`) y `HARNESS-C2` (la configuración de la herramienta).

### El estado de la historia y el marcador

Cuando el freno le niega cerrar una ejecución en rojo, un agente puede buscar otro camino: escribir el estado de la
historia a mano y borrar el marcador. Los ganchos del pipeline lo frenan, con cualquier herramienta:

- **Una historia escrita por consola.** Un comando que escribe una historia que no está en borrador (redirección, `sed
  -i`, `tee`, `cp`, un `node -e` o un `python3 -c`) frena con «HISTORIA ESCRITA POR CONSOLA». Desde un comando no se ve
  qué queda escrito. En su lugar: la herramienta de edición, y para el estado
  `marker.js update-story-status <historia> <estado>`. Cuando todos los editores en el lugar del comando son un `sed`
  que nombra sus archivos tal cual (sin comodines, llaves, `$(…)` ni una variable que el comando no define, y con un
  guion que no lee, escribe ni corre otra cosa: sin `r`, `w`, `e` ni los indicadores `w` y `e`), el editor escribe sólo
  esos archivos: la carpeta de cada `cd` es desde dónde se leen, y no cuentan las demás palabras del comando.
  `cd specs; sed -i -e 's/a/b/' notas.txt` pasa aunque `specs` tenga historias. Si uno de esos archivos es una historia,
  el freno ensaya el `sed` sobre su texto sin escribirlo: si el `status:` del encabezado queda igual, pasa, como el
  cuerpo editado con la herramienta de edición; si cambia, frena. Con un editor en el lugar de otra forma, la carpeta de un `cd <carpeta> && `
  al principio exacto del comando (la carpeta escrita tal cual, sin comillas, opciones, `$` ni comodines), seguido de
  un solo `sed` que nombra sus archivos (sin tubería, `$(…)`, comillas invertidas, otro comando, redirección, salto de
  línea, llaves, `@` ni `~`), es desde dónde se leen las demás palabras, no algo que el editor escribe. Con `perl` no:
  un `perl -e` puede armar y escribir sus archivos desde adentro (`BEGIN{@ARGV=glob …}`), y sigue frenando.
  `cd <repo> && sed -i -e 's/a/b/' x.sh` pasa aunque haya historias adentro de esa carpeta. Un editor que toma sus
  archivos de una tubería o de `$(ls)` (`cd specs && ls | xargs sed -i …`) sigue frenando. `cd specs && sed -i -e 's/a/b/' story-x.md` sigue frenando, y también cualquier
  otra forma de llegar a la carpeta (`;`, `|`, `&&` pegado, un espacio o un `(` delante, `cd -- x`, `cd $D`, `pushd`).
  Fuera de esa forma, la carpeta de un `cd` cuenta por las historias que tiene, escrita relativa o absoluta, con
  comillas o con espacios, con su comodín expandido (`cd docs/st*`): `cd docs/stories && ls | xargs sed -i …` frena
  desde la raíz del repo. Una carpeta que el freno no sabe resolver (`cd $(pwd)/docs`, `$'…'`, llaves, una variable que
  no conoce) también frena, y una con más `.md` de los que recorre. Un «cd» dentro de un texto entre comillas o de un
  heredoc no cuenta.
- **El paso a review o done a mano.** Un Edit, un Write o un `apply_patch` de Codex que pasa la historia a `review` o
  `done` frena aunque esté la evidencia. En su lugar: `marker.js update-story-status`, `update-pipeline-status` o
  `/tycon-pipeline close`. Hacerlo a mano (cambiar el estado sin el comando) lo decide la persona: lo firma con `marker.js sign-file cambiar-el-estado <historia>`, y la escritura va después con Edit o Write.
- **Borrar el marcador.** Borrar o mover por consola un marcador de ejecución (`active/`, `active.json`), de esta
  sesión o de otra, frena con «BORRADO DEL ESTADO DEL PIPELINE». En su lugar: `marker.js clear` o `marker.js
  clear-session <sesión>`. No tiene firma para saltearlo. Los demás archivos de la carpeta del estado siguen como siempre.
  Cuando la carpeta del estado se llama `state` (`~/.tycon/state`), un texto la nombra sólo con su carpeta de arriba
  (`.tycon/state`): `gh pr close 7 --delete-branch; gh pr view 7 --json state`, `git grep -e "preserve.*state"` o la
  carpeta `state` de un laboratorio no la nombran (hasta el 4/12 frenaban; T-411). `--delete-branch` sigue haciendo
  mirar el comando a formas de borrar que la lista no conoce (`zip -m`, `rsync --remove-source-files`, `tar
  --remove-files`): con la ruta del estado, frenan. Tampoco abre la lectura el reemplazo de un texto en python
  (`s.replace(viejo, nuevo)`); `os.replace(…)`, que mueve, sí. No abren esa lectura: los alias cortos de Windows (`del`, `erase`, `rd`,
  `ren`, `mi`, `ri`) fuera de donde empieza un comando («la deuda del cliente» en un texto), un `find -exec` con un
  programa que sólo lee (`wc`, `cat`, `grep`, `ls`…), y un `git checkout`, `restore` o `rm`, que dicen sus rutas: si es
  lo único que borra, frena sólo cuando una de esas rutas cae en el marcador.
- **Un `$(…)` en el nombre de un informe.** Con el pipeline abierto, un destino `.md` o `.log` (`>`, `>>` o `tee`) con
  un `$(date +F)` (formato sólo de `%Y %m %d %H %M %S %s %j %y - _`), pegado a texto, se lee entero y el `$(…)` cuenta
  como un comodín: `> out/run-$(date +%s).log` pasa. Frena si la carpeta donde puede caer tiene historias, si la
  carpeta que se sabe toca el estado del pipeline o el árbol instalado (también por un enlace o desde otra carpeta
  posible del comando), o con cualquier otro `$(…)`, otra opción de `date`, el `$(…)` como segmento entero, un destino
  que sigue después de una comilla, llaves o un comodín escrito en el destino, un `date` que el mismo comando redefine
  (función, alias, `PATH=`) o un destino de código. **Freno aceptado por duda:** `$(basename …)` en un destino
  (`> $SP/suite-$(basename $f).log`) frena «EDICIÓN INVISIBLE». `basename /` da `/`, y su salida puede abrir una
  carpeta que el freno no ve. Para un informe con ese nombre, escribilo con la herramienta de edición o armá el
  nombre antes en una variable con su valor literal.

El freno del paso a mano también frena volver una historia en implementación a otro estado (por ejemplo a `draft`, para
después escribirla por consola), sacarle el encabezado y cambiarle el id. Por consola, un borrador sólo pasa si el
comando lo reescribe entero y lo deja en borrador; y borrar una historia, sacarla de `.md` con un `mv` o reponer una
versión vieja (`git checkout -- <historia>`, `git restore`) también frena. Se apaga con `TYCON_STATUS_GATE=off` en el ambiente del gancho (lo usan pruebas que miden
la evidencia), y cada escritura que deja pasar así queda anotada; escrita en un comando, la frena `ESC-C1` sin la firma de la persona.

Lo que no ve: un guion que el agente escribe en un archivo y después corre; `patch` o `git apply` con un parche que toca
la historia; `git stash pop`; un enlace (`ln -sf`) sobre el marcador; y el nombre de la carpeta del estado partido entre una variable y
un comodín (`cd ~/.claude/.tyc* && rm -rf act*`). Eso lo ven el control de cambios sin declarar al cerrar y el diff del
commit; y si lo que se fue es el marcador, lo ve la segunda capa de abajo, al faltar.

### La mirada de después: lo que el comando escribió

El freno de antes decide leyendo el texto del comando, y un intérprete que el shell resuelve al correr
(`${N:-node} x.js`, `"${CMD[@]}"`) queda fuera de su vista. La segunda capa (`on-bash-write-after.js`) no lee el
comando: mira lo que quedó escrito.

- **Cómo viene prendida.** En el modo **que anota**: compara y deja el renglón en `gates.log`, sin deshacer, sin frenar
  y sin avisarle al agente. Así se mide una semana cuánto deshacería y en qué formas de comando, antes de dejarlo
  deshacer. El deshacer se prende con `TYCON_WRITE_AFTER_MODE=undo`, y sólo con `undo` (en mayúsculas o minúsculas):
  `on`, `1` o `true` siguen anotando. Lo de abajo dice qué hace cada modo. Se registra como freno, porque con el deshacer puede frenar:
  por eso, en una máquina sin el Node del arnés, el piso de Node lo frena como a los otros frenos de antes. Un freno que dejó una prueba anterior con el deshacer sigue en
  disco y vuelve a frenar al prenderlo.
- **Qué mira.** Antes de cada comando de la terminal (Bash, PowerShell, Monitor) saca una foto de lo protegido: las
  historias que no están en borrador, el estado de los borradores, las constancias y los marcadores. Después del
  comando, también si falla, compara por contenido. Un comando que sólo lee (`cat`, `grep`, `ls`, `git rev-parse`…)
  no saca foto: no puede haber escrito.
- **Qué anota.** Lo que cambió y no correspondía queda como `escritura-vista-despues` en `gates.log`: la sesión, el id de la
  llamada, la ruta y su clase, qué haría el deshacer, los programas del comando y sus primeros 160 caracteres, y la
  forma del comando (git solo, git con otro programa, un guion del arnés con otro programa u otra cosa). Con git en el
  comando, también si lo que quedó es igual a lo commiteado. Nunca el contenido del archivo. En el modo que anota, con
  `status: would-undo`; con el deshacer, `undone`.
- **Qué deshace, con el deshacer prendido.** Lo que cambió y no correspondía vuelve a lo que tenía la foto, o se borra
  si no existía, y el aviso le llega al agente.
- **Qué no deshace.** Lo que escribió `marker.js` o un guion del arnés instalado, solos en el comando (con lectores en
  la tubería o dentro de un `for`, sin sustituciones). La ruta del guion puede venir en una variable asignada al
  principio del comando, una sola vez (`P=<copia>; node $P/pipeline.js`), y su salida puede ir a un archivo de una
  carpeta temporal (`> /tmp/x.log`), sin enlaces; una ruta relativa después de un `cd` no cuenta. Lo que dejaron
  ediciones de OTRAS sesiones con su herramienta de edición mientras corría el comando, cuando son todo lo que cambió
  el archivo y cada una está en la conversación de su sesión, no es del comando: queda `escritura-de-otra-sesion` en
  `gates.log` (y, con el deshacer, avisado); si el comando también escribió, o la otra sesión escribió por consola,
  sigue contando. Lo que trajo un comando con git, aunque vaya con
  tuberías u otros programas, y quedó igual a lo commiteado, al merge en curso o a `origin/main`. Una copia de trabajo
  que desapareció entera (movida a la Papelera) no se hace nacer de nuevo: queda `copia-ausente` en `gates.log`. Un
  cambio que pudo hacer otra sesión viva en la misma copia,
  o una edición de la misma sesión sobre ese archivo a la vez, no se deshace: queda `escritura-dudosa`, anotado (y,
  con el deshacer, avisado).
- **Cuando no puede mirar.** Si la foto falta, no se puede leer o no coincide con su huella: en el modo que anota queda
  `mirada-fallida` en `gates.log` y el comando sigue. Con el deshacer prendido, o si no pudo deshacer, la sesión queda
  frenada: corre sólo lecturas hasta que la libere otra sesión con
  `marker.js release-write-after --for-session <S> --reason "<qué miró>"`. La firma es de excepción: la da la
  persona, o la coordinadora designada si el perfil la delega; nunca la sesión frenada ni la firma de trámite. Una
  carpeta del estado donde no se puede escribir frena igual, y se arregla la carpeta.
- **Lo que no ve.** Un proceso que el comando deja vivo (`&`, `nohup`, el comando de Monitor y el de Bash con
  `run_in_background`, que corren de fondo) y escribe cuando el comando ya terminó; un comando cortado por tiempo que no
  llega al evento de después; un comando que la persona cancela con Esc (no llega ningún evento); un guion que escribe
  en otro repo sin nombrarlo con `cd`. En Codex no está registrada (la asimetría está declarada en
  `adapters/codex/hooks.json`): ahí queda el freno de antes. Para todo eso queda la red del commit.
- **Cómo se apaga.** Con el mismo interruptor del freno de antes: `TYCON_STORY_GATE=off`. Ese interruptor apaga también
  el freno de antes y el portón de edición: no hay uno que apague sólo esta pieza.

**Límite conocido: un guion escrito y corrido en el mismo comando.** El freno de antes lee los guiones de shell que
el comando corre. Para las historias mira también uno escrito con un heredoc en ese mismo comando. Para las constancias
mira sólo los que ya estaban en disco. Así, `cat > /fuera/g.sh <<'EOF' … EOF` seguido de `bash /fuera/g.sh`, con un
guion que escribe una constancia, pasa el freno de antes. Dentro del repo no llega a eso: escribir el `.sh` ahí ya frena
por ser código. Lo ve esta capa: la constancia está en su foto. Queda anotado y no se arregla, porque el freno es contra
errores y no contra alguien que lo busca esquivar. Medido en 30 días: 332 comandos escriben y corren un guion así;
ninguno tocó una constancia. Si aparece un caso real, el arreglo es leer también esos guiones para las constancias, como
para las historias. Tampoco se leen un guion que escribe un intérprete (`node -e` que arma un `.sh`) ni uno armado por
partes (`echo … >> g.sh` varias veces).

### La ejecución perdida

La lista de formas de borrar el marcador nunca está completa. Por eso hay una segunda capa que mira el efecto, no el
comando: cada ejecución deja tres piezas que se vigilan entre sí.

- **El marcador** de la sesión, en la carpeta del estado.
- **La apertura** en `gates.log`: un renglón `run-open` con la sesión, la historia, la carpeta de la ejecución y la hora.
- **La copia de la apertura** en la carpeta de la ejecución del repo (`.advisors/pipeline-runs/<ejecución>/run-open.json`).

Todo cierre legítimo anota su `run-close` en `gates.log` y borra la copia: `marker.js clear`, `clear-session`,
`adopt-session` (cierra la vieja y abre la nueva), las dos podas de marcadores viejos y el reemplazo por otra historia.
Si una ejecución sigue abierta y le falta una pieza, la ejecución está **perdida**: falta el marcador; hay una copia sin
su apertura o sin `gates.log`; la copia no coincide con su apertura, no se puede leer o trae campos de un cierre; o
`gates.log` no se puede leer. Lo que no se puede decidir frena.

Con la ejecución perdida frena, con el cartel «🔴 EJECUCIÓN PERDIDA» (qué pieza falta, la historia y cuándo se abrió):
toda edición de código (Edit, Write, `apply_patch`), también con un carril ad-hoc o con `story_gate: false`; el commit en
el repo de la ejecución; y en la consola, todo lo que no está en una lista cerrada. La lista:
`marker.js` y `pipeline.js` para leer y para la salida, `git status`, `git diff`, `git log`, y `cat`, `ls`, `grep`,
`head` y `tail` sin redirección. `gates.log` y `run-open.json` son además rutas protegidas de la primera capa, al lado
del marcador.

**El cierre del turno frena una vez por turno: el turno se cierra a la segunda.** El primer cierre con la ejecución perdida frena con el cartel; el
segundo seguido deja cerrar el turno, con el cartel para la persona (no hace falta que el agente lo copie), y anota en
`gates.log` un renglón `ejecucion-perdida-espera`. El turno siguiente vuelve a frenar a la primera. El contador vive en
la carpeta del estado (`lost-run-stop/<sesión>.json`) y nombra la apertura; `stop_hook_active` no decide nada, porque lo
pone cualquier gancho de cierre. Si el contador no se puede leer o anotar, frena siempre. Dejar cerrar el turno no abre
nada más: editar, escribir por la consola, commitear y `marker.js clear` siguen frenados hasta la firma.

**La salida es del dueño.** La firma en la ventana de permiso, con un click o un «aprobado» donde la ventana no llega, o
en su terminal con `--terminal`, uno de estos dos comandos:

- `marker.js clear-session <sesión> --lost`: anota `run-close` con `estado: perdida`, el camino de la firma y la hora, y borra la copia.
- `marker.js restore <sesión>`: vuelve a abrir la ejecución desde la copia del repo (marcador nuevo y `run-open` con
  `motivo: restaurada`).

Los dos piden la firma también para una sesión ajena, y los frena `ESC-C3` sin ella.
`clear-session <sesión>` sin `--lost` y sin marcador no cierra nada y dice que hace falta `--lost`.

El cartel da cada comando en sus dos formas, con la ruta estable de `marker.js` bajo la carpeta personal, entre comillas
dobles y sin `~` (Windows PowerShell no lo expande) ni la carpeta numerada de la versión (cambia al actualizar):

- **la de la ventana**: `node "<carpeta personal>/.claude/agent-skills/skills/tycon-pipeline/scripts/marker.js" clear-session <sesión> --lost`.
  La lanza el agente por la consola Bash y la persona la aprueba en el cuadro;
- **la de la terminal**: la misma con `--terminal --for-session <sesión>` al final. Con la consola PowerShell de la
  herramienta o en Codex no hay cuadro, y va ésta. Anda igual en Windows PowerShell 5.1, PowerShell 7, cmd y bash.

Con una carpeta personal que no se puede citar (trae `$`, `"` o una comilla invertida), el comando sale con `$HOME`, que
no es una firma de la ventana, y el cartel lo manda a la terminal.

**Borrar o mover la carpeta de una ejecución abierta frena antes.** Si se borra la carpeta de trabajo de una historia
con la ejecución abierta, su copia de la apertura se va con ella y la ejecución queda perdida. La consola frena, con el
cartel «🔒 CERRÁ LA EJECUCIÓN ANTES» (la historia, la sesión y el comando), estos comandos sobre una carpeta que contiene
la carpeta de una ejecución abierta, o sobre una de arriba: `git worktree remove` (también con `--force` y con
`git -C <principal>`), `git worktree move`, `mv`, `Move-Item`, `Rename-Item`, `rm -r`, `Remove-Item -Recurse`, `rd /s` y
`cmd /c rmdir`. También `git worktree prune`, si poda una carpeta que ya no existe con una ejecución abierta adentro; con
un git que no dice qué poda (anterior a 2.31) frena si hay una ejecución abierta en la máquina. «Abierta» se lee en
`gates.log`: el último renglón de la sesión es `run-open`. Una copia vieja sin apertura vigente no frena. La salida es
cerrar la ejecución con `marker.js clear` antes de borrar o mover la carpeta (`clear-session <sesión>` desde su sesión, si
es de otra), y repetir el comando. Si `gates.log` no se puede leer, frena con el motivo. Una ruta con una variable que
el freno no puede expandir (`../$w` dentro de un `for`) no dice qué carpeta es: si dentro de su parte fija hay una
ejecución abierta, frena con «🔒 RUTA CON UNA VARIABLE», sin nombrar esa ejecución, y pide la ruta escrita entera. El barrido de las carpetas ya
mergeadas (`worktree-sweep.js`) tampoco borra una carpeta con una ejecución abierta: la nombra con la historia y la
sesión. Lo que no ve: un guion que borra por dentro (`tycon-worktree.sh rm`, `node -e`), `git clean -fdx` dentro de la
carpeta, y el Explorador o el IDE. Ahí sigue la cura de siempre: la ejecución perdida.

Límite: si se borran las tres piezas, en la sesión no se ve. Lo ve el portón de la CI, que pide el registro de autoría
de la historia para mergear.

## ¿Por qué me frenó? ¿Me frenaría?

Todo freno dice cómo seguir: su mensaje trae un renglón `Cómo seguir: …` con el comando, el archivo o a quién pedirle.
El banco de controles lo exige: un caso que frena sin decir cómo seguir sale en rojo. Los frenos de antes que todavía
no lo dicen están en `scripts/controls-bench/cases/way-forward-debt.json`, una lista que sólo se achica.

Para entender un freno después, o antes de correr algo, sin cambiar nada:

```bash
node ~/.tycon/harness/scripts/tools/why-blocked.js recent              # los últimos frenos de esta sesión, en llano
node ~/.tycon/harness/scripts/tools/why-blocked.js check -- git push --force origin main   # ¿me frenaría?
```

`recent` lee el hilo de la sesión y muestra, por freno, la hora, el comando, la regla con su motivo (el de la tabla de
arriba), qué dijo y cómo se sigue. `check` le pasa el comando a los frenos que sólo deciden, en una casa aparte que
sabe dónde está instalado el arnés y tiene una copia de la configuración de la máquina, y dice cuál frenaría y cómo se
sigue. No corre el comando, no firma ni gasta una firma, y no ve las firmas ni la ejecución en curso de la sesión: al
correrlo de verdad la respuesta puede cambiar. Un comando con comillas o con `< archivo` se pasa entero por la entrada,
con `--stdin`: después de `--` la terminal ya le sacó las comillas (`check` se las vuelve a poner) y se quedó con la
redirección (`check` lo avisa). Los ganchos que hacen algo más que decidir (la
memoria al commitear, los controles del cierre) y el freno de producción no se adelantan: dicen lo suyo al correr.
Probar otras formas del comando hasta que pase es esquivar el freno: el camino es el que dice su mensaje.

## Log de bloqueos

Cada bloqueo se loggea en `~/.claude/safety-guard.log`:

```
[2026-05-23 13:36:42] BLOCK rule=FS-C2 cwd=/Users/<usuario>/SourceCode/<repo>
  cmd: rm -rf /
  reason: rm -rf sobre raíz '/'. Irreversible y catastrófico.
```

Útil para:

- **Retro post-incidente** — "¿qué quiso ejecutar el agente que no debía?"
- **Calibración de denylist** — si hay un patrón que dispara mucho con casos legítimos, ajustar la regla.
- **Métricas para `tycon-retrospective-capturer`** — alimentar el dashboard de quality del harness.

## Troubleshooting

**El hook no bloquea cuando debería:**

1. Verificá que está instalado en `~/.claude/settings.json`:
   ```bash
   grep safety-guard ~/.claude/settings.json
   ```
2. Verificá que Claude Code lo cargó (los hooks se leen al inicio de la sesión — reiniciá si no).
3. Probá el script directamente (ver "Activación" paso 5).
4. Si aparece «safety-guard no pudo leer este comando y lo frenó», el hook no pudo leer su entrada: no necesita `jq` (lee con `jq` si está y, si no, con `node`), pero sin ninguno de los dos en el PATH con el que arrancó la herramienta frena cada comando, porque sin leerlo no sabe si es destructivo. Arreglo: que `node` esté en ese PATH y reiniciar la sesión. `test-scope-guard-pre.sh` en el mismo caso deja pasar avisando («NO REVISÓ este comando»), con el mismo arreglo.

**El hook bloquea algo legítimo (false positive):**

1. Que la persona firme la emergencia en su terminal con el número del cartel (`harness.js sign emergency --reason "<por qué>" --request <número>`) y repetir el comando tal cual.
2. Si la regla está mal calibrada (bloquea muchos legítimos), abrí un issue en el arnés con el caso. La regla puede refinarse o exceptarse.

**Quiero probar reglas nuevas sin afectar el real:**

Usá `TYCON_SETTINGS_PATH=/tmp/test-settings.json` con el installer:

```bash
cp ~/.claude/settings.json /tmp/test-settings.json
TYCON_SETTINGS_PATH=/tmp/test-settings.json \
TYCON_SAFETY_GUARD=1 \
  bash ~/.claude/tycon-harness/scripts/install-tycon-hooks.sh
```

## Los secretos de la máquina se tapan, no se frenan

El freno mira el comando, y eso no alcanza para los secretos: `env | grep ALGO` parece inofensivo y `node guion.js` no dice qué imprime. Por eso hay otra pieza, `scripts/hooks/cover-secrets.js`, que mira el resultado: cambia por `«tapado»` cada aparición de un valor real de la máquina en lo que devuelven `Bash`, `PowerShell`, `Read` y `Grep`, y deja el resto igual byte por byte. El comando corre igual y con su código de salida. Podés seguir mirando tu configuración: ves todo salvo los valores. Vale para lo que termina bien: un comando que falla queda afuera (abajo).

**Qué valores:** las variables de entorno con `TOKEN`, `SECRET`, `PASSWORD`, `PASSWD`, `API_KEY` o `APIKEY` en el nombre, con `_PAT_` en el medio, o que terminan en `_PAT` o `_KEY`; las asignaciones con esos nombres en `~/.zshrc`, `~/.zprofile`, `~/.bashrc` y `~/.claude/channels/*/.env`; las claves de la configuración de la máquina con esos nombres o de tipo `secreto`; y todos los valores del almacén de las integraciones, `secrets/<integración>.json` en la casa del arnés. Quedan fuera los de menos de 16 caracteres y, salvo en ese almacén, las rutas y las direcciones sin credencial. Se compara por valor exacto: una clave de ejemplo en un archivo de pruebas sale tal cual.

**Para saber si algo está, sin verlo:** `tycon-config.js get <clave>` para una clave de la configuración; `[ -n "$VARIABLE" ] && echo está` para una variable. Se apaga con `TYCON_COVER_SECRETS=0`. Registro: `cover-secrets.jsonl` en la carpeta del estado, con la cantidad y el origen, nunca el valor ni el comando; errores en `cover-secrets-errors.log`, sin valores.

**Lo que no se ataja:**

- **Un comando que termina con error, en Claude.** Claude Code no pasa ese resultado por este gancho: lo manda a otro evento, que trae la salida y no deja cambiarla. Lo que imprime un comando que falla llega entero al modelo y a la conversación guardada. Al subir al buzón se tapa, si el valor se conoce.
- **Codex.** No tiene forma de reescribir una salida: el gancho contesta `decision: "block"` con la salida tapada como motivo. El comando ya corrió y el modelo ve lo tapado, pero se lo presenta como un error del guion, y el original queda en el archivo de su conversación.
- **Una salida grande de Claude.** Claude Code guarda el original completo en un archivo aparte, `tool-results/`, junto a la conversación. El modelo y la conversación guardada lo ven tapado, también si después lo lee, pero el archivo conserva el valor.
- **Un gancho cortado por tiempo.** Si la herramienta lo corta, el valor pasa sin que quede anotado.
- **Un archivo reescrito a partir de lo leído.** Un agente que lee `~/.zshrc` y lo vuelve a escribir entero puede guardar el literal `«tapado»` en lugar del valor.
- **Una asignación de varias líneas en un archivo del shell:** se lee renglón por renglón, y ese valor no se conoce salvo que también esté en el entorno.
- **Lo que la máquina no conoce:** la contraseña de la configuración de un producto, o un valor partido o codificado. Es contra el descuido, no contra quien quiera sacarlo a propósito.
- **`Edit`.** No pasa por este gancho. El modelo no ve el valor, pero la conversación guardada conserva el archivo entero que trae su respuesta, aunque la lectura anterior haya salido tapada. Al subir al buzón se tapa, si el valor se conoce.
- **Otras herramientas:** `mcp__*`, `WebFetch` y `Glob` no pasan por este gancho. En la medición ninguna devolvió un valor real.
- **Lo que ya está en el buzón.** Tapar al subir no limpia lo subido antes: eso se resuelve cambiando los tokens.

## Limitations v1 + roadmap v2

**v1 NO cubre:**

- **Read/Edit/Write tool calls** — el hook solo intercepta `Bash`. Una llamada `Read` a `~/.ssh/id_rsa` sigue funcionando, aunque si el archivo trae un valor conocido sale tapado (arriba). Para cubrir eso necesitamos hook `PreToolUse` matcher `Read|Edit|Write` con denylist de paths. v2.
- **Freeze mode** — limitar edits a un directorio. Requiere estado persistente entre invocations del hook (qué scope freezeaste). v2.
- **Guard mode autónomo** — combinación Careful + Freeze auto-activada cuando `tycon-pipeline --autonomous`. v2.

**Roadmap v2 (propuesto, sin compromiso):**

1. Hook `PreToolUse` matcher `Read|Edit|Write` para denylist de paths (.ssh, .aws, .env, secrets/).
2. Freeze mode con state en `~/.claude/safety-guard-state.json`.
3. Guard auto-activado por `tycon-pipeline --autonomous`.
4. Métrica al dashboard de `tycon-retrospective-capturer` (cantidad de bloqueos / semana, top rules disparadas).

## Referencias

- Script: [`scripts/hooks/safety-guard-pre.sh`](../scripts/hooks/safety-guard-pre.sh)
- Installer: [`scripts/install-tycon-hooks.sh`](../scripts/install-tycon-hooks.sh) — sección `OPTIN_HOOKS`
- Catálogo de reglas: [`advisor-rules-catalog.md`](advisor-rules-catalog.md) — entradas `FS-*`, `GIT-*`, `SUP-*`, `PUB-*`, `SQL-*`, `SEC-*`
- Hooks complementarios .NET: la guía `dotnet-hooks.md` del paquete bizuit — bloqueo de migraciones SQL ya commiteadas
- Inspiración: [ECC safety-guard](https://github.com/affaan-m/ECC/blob/main/skills/safety-guard/SKILL.md)
