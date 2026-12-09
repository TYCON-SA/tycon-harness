# Instalar el arnés TYCON con Claude Code · Windows

Copiá todo el bloque de la parte 1 y pegáselo a Claude Code: te guía paso a paso y te avisa cuando un paso lo tenés que
hacer vos. No hace falta cuenta de GitHub ni permiso: el arnés se baja de un repo público. Los opcionales (parte 2) van
después, en una sesión nueva de Claude Code.

Instala el perfil completo (`full`), que cambia cómo te contesta Claude en todos tus proyectos ([qué cambia](reference.es.md#qué-cambia-la-instalación-completa)). Para el perfil mínimo, escribí «quiero el perfil mínimo» arriba del bloque al pegarlo.

## Parte 1 — instalación base

<!-- guided:base -->
```text
Necesito instalar en esta máquina el arnés TYCON para trabajar con Claude Code (y con BIZUIT Extensions). El arnés
vive en un repo público de GitHub: se baja sin cuenta y sin permiso. Seguí estos pasos EN ORDEN, en PowerShell 7,
corriendo cada comando TAL CUAL (no lo reescribas ni lo "mejores"). Si una salida no es la esperada, o aparece un error
que no está acá, PARÁ, no arregles nada a mano y mostrame la salida tal cual.

Perfil: si arriba de este pedido te escribí «quiero el perfil mínimo», en los pasos 2 y 3 cambiá --profile full por
--profile minimal, y salteá el paso 4. Si no, va full.

Si un paso contesta 403 o «límite de la API de GitHub»: GitHub limita los pedidos sin credencial a 60 por hora por
dirección de red, y una oficina entera suele compartir la suya. PARÁ y avisame, sin reintentar: o espero a que se
renueve (como mucho una hora) y repetimos ese paso; o, si tengo un permiso de GitHub propio, lo pongo YO en la variable
TYCON_GITHUB_TOKEN con la línea de abajo, en la misma terminal donde corro la línea npx (no se ve al pegarlo; vos no
lo leas ni lo muestres), y la vuelvo a correr: lo usa y lo guarda:
    $s = Read-Host -AsSecureString 'Permiso de GitHub'; $env:TYCON_GITHUB_TOKEN = [System.Net.NetworkCredential]::new('', $s).Password
Bajar el arnés va siempre sin credencial y casi no pasa por la API: gasta una sola consulta, la que verifica lo bajado.

1. Herramientas:
   $PSVersionTable.PSVersion.ToString(); node --version; npx --version; tar --version
   Esperado: PowerShell 7.algo, node v24 (con v22 también anda), npx (viene con node) y tar (viene con Windows 10 y posteriores). Lo
   que falte, decime que lo instale yo, de a uno:  winget install Microsoft.PowerShell · winget install OpenJS.NodeJS.LTS
   Mirá también si está Git para Windows, con git --version. Si falta, decime que lo instale yo: winget install Git.Git
   Para BMAD 7 (las skills de planificación) hacen falta también uv y un Python 3.11 o más. No los instales antes: el
   instalador del arnés los revisa y, si faltan, los instala solo sin pedir administrador (uv con winget, Python con
   uv python install 3.12). Si no puede, lo dice con el paso exacto y sigue con lo demás: hacé ese paso al final. Si
   dice que uv se instaló pero la consola todavía no lo ve, cerrá y volvé a abrir la terminal y volvé a instalar.
   No frenes la instalación por esto. Para mirar después:  uv --version; uv python find ">=3.11"
   Después de instalar algo, tengo que cerrar y volver a abrir la terminal y Claude Code: avisame y esperá.
   (El arnés se baja como archivos, no se clona. Git para Windows hace falta para que corran los controles que son guiones
   de bash, entre ellos el freno de seguridad, y para firmar con un click. Sin él no se pierde seguridad, se traba la
   terminal: todo comando queda frenado, también los legítimos, y cada intento tarda unos 2,5 minutos. Se midió con Claude
   Code 2.1.316. Codex, sin él, no se enchufa. Para firmar sin él queda la ventana nueva de tres palabras.)

2. Ver el plan de instalación (no instala nada): dame esta línea para mi ventana:
       npx @tyconsa/harness@latest --audience me --profile full --integrations none --packs all --dry-run
   La primera vez npx pregunta si baja el paquete («Need to install the following packages … Ok to proceed?
   (y)»): contesto y. Baja la versión a una carpeta temporal y muestra el plan. Te paso la salida: mostrame
   el plan resumido (qué escribe, qué hooks pone, y si configura la carpeta global de hooks de git) y preguntame si sigo.

3. Con mi sí, instalar, en mi ventana (la misma línea, sin la opción del final):
       npx @tyconsa/harness@latest --audience me --profile full --integrations none --packs all
   Vuelve a mostrar el plan y pregunta «¿Instalo? [s/N]»: te paso la salida antes de contestar y, si es el mismo plan,
   contesto s. Esperado: termina con «versión: …» y un resumen, sin rojo. El arnés queda en $env:USERPROFILE\.tycon\harness
   (archivos, sin git).

4. Los controles que corren al commitear (hooks globales de git). Si git no tenía una carpeta global de hooks, la
   instalación la configuró (el plan lo decía): con ella git deja de llamar a los .git/hooks/ propios de mis repos, y el
   arnés los corre en su lugar (pre-commit, post-commit y pre-push; los de otro nombre no), junto con el
   .githooks/pre-commit de cada repo. Mirá cómo quedó:
   git config --global --get core.hooksPath
   Si no devuelve nada, corré:  git config --global core.hooksPath "$env:USERPROFILE\.git-hooks"
   Si devuelve otra carpeta, NO la pises: mostrámela y decidimos.

5. Verificar (tres comandos):
   node "$env:USERPROFILE\.claude\tycon-harness\scripts\setup\harness.js" doctor
   @(Get-ChildItem "$env:USERPROFILE\.claude\skills" -Directory).Count
   (Select-String -Path "$env:USERPROFILE\.claude\CLAUDE.md" -Pattern "INDEX.md").Count
   Esperado: doctor dice «perfil: full» (o «perfil: minimal» si pedí el mínimo) y cierra con «todo en orden» (o «N aviso(s), nada en rojo»); más de 40 skills; 1.

6. Armame UN solo bloque de texto, para guardarlo o para pedir ayuda, con la salida de los pasos 1 y 3 (el final), y
   la salida COMPLETA del paso 5, más una línea final «OK» o «NO OK». Después decime que cierre y vuelva a abrir Claude
   Code.

Para trabajar con BIZUIT Extensions: el paquete bizuit ya queda prendido para todos mis repos (--packs all). Las guías
para empezar un plugin o un formulario están en ~/.claude/tycon-harness/packs/bizuit/guides/ (vienen con el perfil de tu equipo) y te mandan a los templates públicos.
```
<!-- /guided:base -->


## Si npx no anda — el guion de entrada, a mano

Si en esta máquina npx no puede bajar el paquete (una red que no deja pasar el registro de npm, por ejemplo), el mismo
instalador se baja como guion: se baja, se lee y después se corre. Reemplaza los pasos 2 y 3 de arriba; el resto
sigue igual. Primero el plan, sin instalar nada:

```powershell
Invoke-WebRequest -OutFile get-harness.ps1 https://raw.githubusercontent.com/TYCON-SA/tycon-harness/main/scripts/setup/get-harness.ps1
Get-Content get-harness.ps1
pwsh -File get-harness.ps1 -- --profile full --integrations none --packs all --dry-run
```

Con el plan leído y tu sí, la instalación:

```powershell
pwsh -File get-harness.ps1 -- --profile full --integrations none --packs all --yes
```

## Parte 2 — opcionales: engram, codegraph, codex y telegram

```text
Esto va DESPUÉS de la parte 1, en una sesión NUEVA de Claude Code (ya cerré y reabrí). Las mismas reglas: cada comando
TAL CUAL, en PowerShell 7 salvo donde diga Bash; si una salida no es la esperada, PARÁ y mostrámela tal cual.

- Primero preguntame cuáles de las cuatro quiero. Hacé sólo esas, en este orden, cada una completa antes de la otra.
- Son independientes: si una falla, PARÁ, mostrame la salida y preguntame si seguimos con la siguiente. No desinstales
  nada ni toques lo de la parte 1 para arreglarla.
- No soy administrador de esta máquina: si Windows pide permiso de administrador, lo cancelo y te aviso. No busques otro
  camino por tu cuenta.
- Nunca leas ni muestres un token o una clave, aunque te lo pida.
- «PRENDER <x>» son estos dos comandos, con <x> el nombre de la integración:
     node "$env:USERPROFILE\.claude\tycon-harness\scripts\lib\tycon-config.js" set integrations.<x> true
     node "$env:USERPROFILE\.claude\tycon-harness\scripts\setup\harness.js" apply
  Esperado: el primero dice «integrations.<x>: (sin valor) → true en …tycon.json»; el segundo termina sin rojo.
  Para apagar una que quedó a medias: los mismos dos comandos con false en vez de true.

A. engram — memoria del agente entre sesiones. No pide cuenta. El arnés fija la versión 3.7.2 (archivo engram-version
   del arnés). Sin administrador va el binario oficial de esa versión, bajado de GitHub.
   A1. $env:PROCESSOR_ARCHITECTURE
       Esperado: AMD64. Si dice ARM64, en A2 cambiá amd64 por arm64, y el número esperado es
       01e4f5dab2f941cf810d1373e7c6998c014499bee9c2d5783e34da94c70ac7f2.
   A2. $z = "$env:TEMP\engram_3.7.2.zip"; Invoke-WebRequest https://github.com/Gentleman-Programming/engram/releases/download/v3.7.2/engram_3.7.2_windows_amd64.zip -OutFile $z; (Get-FileHash $z -Algorithm SHA256).Hash.ToLower()
       Esperado: 515a716ce966202058d4b9f310626fde72583cfc64ccefbf0dcc81456260089c (el de checksums.txt de esa versión).
   A3. New-Item -ItemType Directory -Force "$env:USERPROFILE\bin" | Out-Null; Expand-Archive "$env:TEMP\engram_3.7.2.zip" -DestinationPath "$env:USERPROFILE\bin" -Force; & "$env:USERPROFILE\bin\engram.exe" version
       Esperado: «engram 3.7.2» (si además avisa que hay una versión nueva, ignoralo). Si el antivirus bloquea o borra
       engram.exe, PARÁ: no lo apagues. La guía oficial de engram lo explica como falso positivo; la alternativa es
       compilarlo con Go, y eso lo decidimos juntos.
   A4. $p = [Environment]::GetEnvironmentVariable('Path','User'); if (($p -split ';') -notcontains "$env:USERPROFILE\bin") { [Environment]::SetEnvironmentVariable('Path', "$env:USERPROFILE\bin;$p", 'User') }; 'ok'
       Esperado: ok. (Suma esa carpeta a MI ruta de usuario: no pide administrador.)
   A5. PRENDER engram. Puede intentar instalar sqlite3 con winget: si Windows pide administrador, lo cancelo. Sin
       sqlite3 engram anda igual; sólo no corren dos de los chequeos de salud de la memoria (pero para cambiar de
       versión hace falta: sin sqlite3 el guion de abajo no actualiza).
   A6. Conectar engram a Claude Code (no hace preguntas):
           node "$env:USERPROFILE\.claude\tycon-harness\scripts\setup\ensure-engram-claude.js"
       Esperado: «engram quedó conectado a Claude Code» (sin salida si ya estaba). Instala jq con winget si falta (lo
       usan los guiones del plugin de engram; si Windows pide administrador, lo cancelo y te aviso) y corre
       engram setup claude-code con un claude que arranque: el de consola o, si no hay uno sano, el de la extensión de
       VS Code. Suma a las permitidas de Claude Code las herramientas que guardan memoria (no las de borrar), para que
       no pida permiso en cada recuerdo. Si dice que el claude de consola «no arranca», es el de npm que quedó roto
       aunque npm dijo que salió bien: no hace falta para engram, pero decime que lo cambie por el instalador nativo,
       en PowerShell y sin administrador: npm uninstall -g @anthropic-ai/claude-code, y después bajarlo y correrlo (lo puede mirar antes):
           Invoke-WebRequest https://claude.ai/install.ps1 -OutFile "$env:TEMP\install-claude.ps1"; & "$env:TEMP\install-claude.ps1"
       Después cierro VS Code entero y lo vuelvo a abrir. Para mirarlo después: harness.js doctor dice si engram está
       conectado, si falta jq y si el claude de consola arranca.
   Nota: la memoria viaja en los commits sólo en los repos que tienen un archivo .engram-project
   (~/.claude/tycon-harness/guides/integrations/engram-workflow.md).
   CUANDO EL ARNÉS FIJE OTRA VERSIÓN: no se repite este paso. Se actualiza sola, de fondo, al cerrarse la última sesión
   de Claude Code (el arranque lo avisa y, si no pudo, dice por qué). Para hacerlo ya, lo hace un guion que respalda
   la memoria y la cuenta antes y después; si algo baja, avisa y da el comando para volver. PARÁ y decime que cierre TODAS las sesiones de
   Claude Code y de Codex y que en una terminal corra:
       sqlite3 --version
   (si no lo encuentra, antes: pwsh -File "$env:USERPROFILE\.claude\tycon-harness\scripts\setup\ensure-sqlite3.ps1"; si
   Windows pide administrador, lo cancelo y te aviso) y
       node "$env:USERPROFILE\.claude\tycon-harness\scripts\setup\engram-upgrade.js" --status
   (mira y no cambia nada: dice cuánta memoria hay, cuánta ya está en los repos y cuánta vive sólo en esta máquina) y
   después:
       node "$env:USERPROFILE\.claude\tycon-harness\scripts\setup\engram-upgrade.js"
   Esperado: termina con «✓ engram <número> instalado, con la memoria contada completa» (o, sin base, «No había
   base») y el lugar del respaldo. Si el arranque muestra la alarma con «Volvé a correr el guion», que lo corra; si el guion muestra
   «Para volver», vale lo del 🛑 de abajo.
   --acknowledge es sólo para una alarma que una persona ya revisó; no lo corro yo.
   Al terminar, el guion deja engram conectado a Claude Code (lo mismo que A6: jq con winget si falta, y
   engram setup claude-code sin preguntas); si no puede, dice el paso. Después abre las sesiones de nuevo. Si en cualquier momento
   dice ⛔, PARÁ y que mande la salida completa en el pedido o issue del arnés: ⛔ es «no se pudo», y en general no se
   instaló nada ni se tocó la memoria. Si el ⛔ dice «El ejecutable cambió: para volver, …», que corra ese comando. Si
   --restore dice que volver dejaría memoria aparte (sale 2), no se corre: decide la persona. Si pide arreglar el
   PATH, que lo arregle, abra otra terminal y corra de nuevo el mismo comando.
   Si dice 🛑, que no siga usando engram, que corra EXACTAMENTE el comando «Para volver» que muestra (lleva
   la carpeta; deja el ejecutable, la base y el plugin como estaban, sin borrar nada) y que mande la salida completa.
   Nunca --restore sin carpeta «por las dudas»: si la base tiene memoria nueva, el guion se niega, lo explica y da el
   comando con la carpeta; volver igual lo decide la persona, no yo.

B. codegraph — índice del código, para que el agente encuentre las cosas sin leer archivo por archivo. No pide cuenta.
   Se instala con npm en mi usuario, sin administrador. El equipo no fija versión: el instalador baja la última.
   B1. PARÁ y preguntame dos cosas: la ruta de UN repo mío con código (nunca mi carpeta de usuario), y si quiero que de
       ahí en adelante indexe solo cada repo que abra (por defecto, sí).
   B2. pwsh -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.claude\tycon-harness\scripts\setup\install-codegraph.ps1" "<ruta del repo>"
       (si contesté que no indexe solo, agregá -NoAuto al final). Puede tardar unos minutos.
       Esperado: termina con «OK: CodeGraph instalado.».
   B3. codegraph --version; Push-Location "<ruta del repo>"; claude mcp list; Pop-Location
       Esperado: un número de versión y una línea «codegraph» en la lista.
   B4. PRENDER codegraph (en el arnés sólo deja constancia: no registra nada).

C. codex — el mismo arnés bajo Codex, el asistente de OpenAI. Pide cuenta de OpenAI: un plan de ChatGPT (Plus, Pro,
   Business, Edu o Enterprise) o una clave de API. Pide Git para Windows: sin él no se enchufa, porque sus frenos no correrían.
   Lo que no salga como acá, PARÁ y anotalo.
   C1. codex --version
       Si no está: npm install -g @openai/codex (instalador oficial por npm, sin administrador) y otra vez codex --version.
       Esperado: un número de versión.
   C2. Esto lo hago YO, porque abre el navegador. PARÁ y decime que en una ventana NUEVA de PowerShell 7 corra:
           codex login
       Entro con mi cuenta de OpenAI. Esperá mi «listo».
   C3. PRENDER codex. Esperado: además del resumen, puede salir un aviso «TRUST»: es normal la primera vez.
   C4. Esto lo hago YO. PARÁ y decime que en una ventana de PowerShell 7 corra codex, adentro escriba /hooks, apruebe
       todos y salga. Sin eso los hooks del arnés no corren bajo Codex, y no dan error. Se repite cada vez que el
       arranque diga «TRUST».
   C5. node "$env:USERPROFILE\.claude\tycon-harness\scripts\lib\harness-audit.js" --parity
       Esperado: sin rojos. Si hay, mostrámelos tal cual: no los silencies.
   Nota: una vez por día el arnés corre de fondo una prueba dentro de Codex que gasta de mi plan; se apaga con la
   variable TYCON_BENCH_DAILY en 0 (portada del arnés, «Dónde se pone un interruptor»). Eso lo decido y lo hago yo.

D. telegram — avisos a mi celular cuando termina algo largo. Sólo salida: el arnés avisa, no lee lo que yo le escriba.
   Pide una cuenta de Telegram y un bot MÍO. El aviso lo manda un script de bash: en Windows corre con la herramienta
   Bash (Git Bash, viene con Git para Windows), no con PowerShell.
   D1. Esto lo hago YO, en Telegram. PARÁ y decime que: le escriba /newbot a @BotFather, le dé un nombre y un usuario
       que termine en «bot», y guarde el token que me da (a vos NO te lo paso); le escriba «hola» a mi bot (si no, el
       bot no puede escribirme); y le escriba a @userinfobot, que me contesta mi número de id. Te paso SÓLO ese número.
   D2. Esto lo hago YO, para que el token no pase por el chat. PARÁ y decime que en una ventana de PowerShell 7 corra:
           $t = Read-Host 'Token del bot' -MaskInput; New-Item -ItemType Directory -Force "$env:USERPROFILE\.claude\channels\telegram" | Out-Null; Set-Content -Path "$env:USERPROFILE\.claude\channels\telegram\.env" -Value "TELEGRAM_BOT_TOKEN=$t" -Encoding utf8NoBOM; Remove-Variable t; 'listo'
       y pegue el token cuando lo pida. Esperado: listo. Vos no abras ni leas ese archivo.
   D3. Con el número que te pasé en lugar de <ID>:
       node "$env:USERPROFILE\.claude\tycon-harness\scripts\lib\tycon-config.js" set telegram.chat_id <ID>
       [Environment]::SetEnvironmentVariable('TYCON_TELEGRAM_CHAT_ID', '<ID>', 'User'); 'ok'
       Esperado: «telegram.chat_id: (sin valor) → <ID> en …tycon.json» y ok. El arnés lee el archivo; el script que
       manda el aviso lee la variable, que vale desde la próxima sesión.
   D4. Con la herramienta Bash:
       bash ~/.claude/tycon-harness/scripts/lib/tycon-telegram-notify.sh --chat-id <ID> "Prueba del arnés: si ves esto, los avisos andan."
       Esperado: un número (o «ok») y el mensaje en mi Telegram: preguntame si llegó. Si sale «telegram-notify: …», PARÁ.
   D5. (Opcional) La herramienta propia de Telegram dentro de Claude Code: es el plugin oficial de Anthropic, que el
       arnés usa si está. No lo probamos en Windows. Necesita Bun:
           npm install -g bun; bun --version
       Después PARÁ y decime que yo escriba en Claude Code, de a uno:
           /plugin install telegram@claude-plugins-official
           /telegram:access allow <ID>
           /telegram:access policy allowlist
       (si el primero no encuentra el plugin: /plugin marketplace add anthropics/claude-plugins-official, y otra vez).
       Usa el mismo token de D2. Si falla, lo dejamos: D4 ya alcanza para los avisos.

R. Reporte de la parte 2. Corré:
       node "$env:USERPROFILE\.claude\tycon-harness\scripts\lib\tycon-config.js" integrations --json
       node "$env:USERPROFILE\.claude\tycon-harness\scripts\setup\harness.js" doctor
   y armame UN solo bloque de texto, para guardarlo o para pedir ayuda (sin tokens, sin mi id de Telegram):

   PARTE 2 — opcionales · Windows
   engram: PRENDIDA / SALTEADA / FALLÓ en el paso ___ · engram version: ___ · setup claude-code: SÍ / NO
   codegraph: PRENDIDA / SALTEADA / FALLÓ en el paso ___ · versión: ___ · aparece en claude mcp list: SÍ / NO
   codex: PRENDIDA / SALTEADA / FALLÓ en el paso ___ · versión: ___ · login: SÍ / NO · /hooks aprobado: SÍ / NO
          · --parity sin rojos: SÍ / NO (si no, los rojos tal cual)
   telegram: PRENDIDA / SALTEADA / FALLÓ en el paso ___ · llegó el aviso de prueba: SÍ / NO · plugin: SÍ / NO / SALTEADO
   integrations --json: (la salida)
   doctor: (la salida COMPLETA)
   Otras cosas raras: ___
   OK / NO OK

   Después decime que cierre y vuelva a abrir Claude Code (en el repo de codegraph, si lo prendí). En esa sesión nueva,
   /mcp tiene que mostrar engram y codegraph conectados (los que haya prendido); y si instalé el plugin de Telegram,
   pedile «mandame hola por Telegram».
```

## Si el arnés no se actualiza (un archivo tomado)

Si cada arranque dice «no se pudo actualizar desde … (N arranques)» con `EPERM`, `EBUSY` o «un archivo está tomado»,
Windows no deja mover la carpeta del arnés porque hay algo abierto adentro (VS Code, una sesión de tu agente, una
terminal o una ventana del Explorador). El arranque reintenta lo mismo cada vez y no se destraba solo:

1. Cerrá VS Code (todas las ventanas), tu agente y las terminales.
2. Abrí PowerShell desde el menú Inicio (no dentro de VS Code) y corré:

   ```powershell
   cd $env:USERPROFILE
   npx @tyconsa/harness@latest
   ```

3. Si vuelve a decir `EPERM`, reiniciá la máquina y corré el paso 2 antes de abrir VS Code.

Caso verificado (2026-10-20): una máquina con Windows 11 trabada desde el 14/10 se destrabó así, con todo cerrado.
