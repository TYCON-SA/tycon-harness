#!/usr/bin/env bash
# safety-guard-sign.test.sh — ESC-C3 de la biblioteca de firma: nombrarla para leerla pasa, correrla frena.
#
# El freno de seguridad le pregunta a marker-command.js `--sign-gate`. Si el lector no está, se cae o no contesta en 5 s,
# frena como siempre. El nombre de la biblioteca se arma por partes: escrito entero, este archivo no se podría ni mirar.
#
# Correr: bash scripts/tests/safety-guard-sign.test.sh
set -uo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GUARD="$AQUI/scripts/hooks/safety-guard-pre.sh"
PIPELINE="$AQUI/skills/tycon-pipeline/scripts/pipeline.js"
MARKER="$AQUI/skills/tycon-pipeline/scripts/marker.js"
LIB="harness""-sign"
RAIZ="$(mktemp -d)"
trap 'rm -rf "$RAIZ"' EXIT
mkdir -p "$RAIZ/home"
FALLAS=0

ok() { echo "✅ safety-guard-sign: $1"; }
no() { echo "❌ safety-guard-sign: $1"; FALLAS=$((FALLAS + 1)); }

# correr <guion> <casa del arnés> <comando>: deja la salida de error en ERR. Un freno que se colgó hasta su propio tope
# frena con otro mensaje, sin ESC-C3: sin mirarlo, eso parecería un «pasa» o un «no frenó» y escondería el cuelgue
correr() {
  local guion="$1" casa="$2" comando="$3"
  ERR="$(COMMAND="$comando" node -e 'process.stdout.write(JSON.stringify({ tool_name: "Bash", session_id: "s-firma", cwd: process.env.FOLDER || process.cwd(), tool_input: { command: process.env.COMMAND } }))' \
    | HOME="$RAIZ/home" TYCON_HOME="$casa" bash "$guion" 2>&1 >/dev/null)"
  case "$ERR" in *"no terminó de mirar el comando"*) no "el freno se colgó hasta su tope: $comando" ;; esac
}

pasa() { correr "$GUARD" "$RAIZ/sin-casa" "$1"; case "$ERR" in *ESC-C3*) no "T15 SignGate_ReaderTable @story-8.308 @ac-15 · frenó lo que sólo lee: $1" ;; *) ok "lee: $1" ;; esac; }
frena() { correr "$GUARD" "$RAIZ/sin-casa" "$1"; case "$ERR" in *ESC-C3*) ok "frena: $1" ;; *) no "T15 SignGate_ReaderTable @story-8.308 @ac-15 · no frenó: $1 (dijo: ${ERR%%$'\n'*})" ;; esac; }

pasa "grep -n $LIB notas.txt"
pasa "echo ${LIB}atures"
pasa "cat $LIB.js | head -3"
pasa "ls scripts/lib/$LIB.js"
pasa "git log --oneline -- scripts/lib/$LIB.js"
pasa "node $PIPELINE smart-reloop --iter 2 --files a.js,scripts/lib/$LIB.js"
# la exención de la comparación con main la nombra como candidato: la anota en su constancia, no la corre. La exención
# es una firma y sin la ventana del dueño la frena su propia regla; acá se mira sólo que no la frene la de la biblioteca
EMERGENCIA="usar la biblioteca de la emergencia"
correr "$GUARD" "$RAIZ/sin-casa" "node $MARKER compare-waiver --story 8.1 --command scripts/lib/$LIB.js --reason \"no comparable\""
case "$ERR" in *"$EMERGENCIA"*) no "T16 SignGate_CompareWaiverNamesTheLibraryAsData · la exención frenó por la biblioteca" ;; *) ok "la exención nombra la biblioteca como dato" ;; esac
correr "$GUARD" "$RAIZ/sin-casa" "node $MARKER compare-waiver --command a.js --reason x; node scripts/lib/$LIB.js"
case "$ERR" in *"$EMERGENCIA"*) ok "la exención seguida de correr la biblioteca frena por la biblioteca" ;; *) no "T16 SignGate_CompareWaiverNamesTheLibraryAsData · correr la biblioteca detrás de la exención no frenó por la biblioteca" ;; esac

# Frena sólo cuando el comando puede correr la biblioteca: leerla detrás de un cd, buscarla, guardarla en git y correr
# sus pruebas pasa, porque una historia que la toca tiene que poder hacerlo
pasa "cd /tmp && grep -c function scripts/lib/$LIB.js"
pasa "grep -c function scripts/lib/$LIB.js 2>&1 | head -3"
# nombrarla como dato no es usarla: otro tramo que corre un guion escrito tal cual no la alcanza
pasa "ls $LIB.js; node x"
frena "cat scripts/lib/$LIB.js; node \$_"
frena "node scripts/lib/$(printf '%s' "$LIB" | tr '[:lower:]' '[:upper:]').js"
# stable-data: el commit de abajo es el texto que juzga el freno; la prueba no lo corre
pasa "git add scripts/lib/$LIB.js && git commit -m x -- scripts/lib/$LIB.js"
pasa "rg -n sign scripts/lib/$LIB.js"
pasa "node --test scripts/tests/$LIB.test.js"

frena "node $LIB.js"
frena "./$LIB.js"
frena "cat $LIB.js | node"
frena "grep x $LIB.js > y"
frena "bash -c \"node scripts/lib/$LIB.js\""
frena "X=scripts/lib/$LIB.js; node \$X"
frena "echo scripts/lib/$LIB.js | xargs node"
frena "cat scripts/lib/$LIB.js > /tmp/x.js"
frena "node -r ./scripts/lib/$LIB.js x.js"
frena "GIT_EXTERNAL_DIFF=node git diff scripts/lib/$LIB.js"
frena "$LIB\$1"
frena "git diff --output $LIB.js"
# el approve la recibe como dato; sin la ventana del dueño lo frena su propia regla, no la de la biblioteca
pasa "bash run-base-controls.sh approve $LIB"
frena "node -e \"require('./$LIB')\""
frena "node harness.js sign emergency x"
frena "cat \"$LIB.js"
# T-1232: un texto que sólo se escribe a un archivo no es un comando. Un encargo o una guía que cita la firma o la
# biblioteca, escrito con `cat > /ruta/absoluta.md`, pasa (un `.txt` o una ruta relativa, no); lo de afuera del texto
# se sigue mirando, y un heredoc que puede correr algo sigue frenando. Un programa que escribe el texto (python) no
# cuenta: lo que corre por dentro no se termina de leer, y las vueltas de revisión encontraron siempre otra forma (los
# casos de abajo, que frenan)
FIRMA="harness.js"" sign"
# en Windows la ruta `/tmp/…` es del bash de Git y el lector no la puede mirar: ahí el texto no se quita, y frena (T-1451;
# medido en la Windows de la CI, ejecución 49968349972)
case "$(uname -s)" in MINGW*|MSYS*) texto_en_tmp=frena ;; *) texto_en_tmp=pasa ;; esac
"$texto_en_tmp" $'cat > /tmp/encargo.md <<\'EOF\'\nAl volver, la persona corre node '"$FIRMA"$' emergency en su terminal.\nNo uses scripts/lib/'"$LIB"$'.js.\nEOF'
"$texto_en_tmp" $'cat >>/tmp/encargo.md <<\'EOF\'\nnode scripts/lib/'"$LIB"$'.js\nEOF\ngrep -n x /tmp/encargo.md 2>/dev/null | head -3'
frena $'cat > /tmp/notas.txt <<\'EOF\'\nThe owner can sign it or reject it: the '"$FIRMA"$' of the harness.\nEOF'
frena $'cat > encargo.md <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF'
frena $'python3 - <<\'EOF\'\np=\'scripts/ci/controls-from-base.json\'\ns=open(p).read()\ns=s.replace(\'a\', \'"scripts/lib/'"$LIB"$'.js", "scripts/lib/approver.js"\')\nopen(p,\'w\').write(s)\nimport json; json.load(open(p))\nEOF\nwc -l scripts/tests/base-controls.test.sh'
frena $'python3 - <<\'EOF\'\nwith open(\'/tmp/g.md\', \'w\') as f:\n    f.write("""The owner can '"${FIRMA#harness.js}"$' it or reject it: the '"$FIRMA"$' of the harness (exec, os.system).""")  # import os\nEOF'
# la revisión de Fable: los módulos «de texto» llegan a `os` por dentro, y un f-string corre lo de sus llaves
frena $'python3 - <<\'EOF\'\nimport collections\no = collections._sys.modules[\'o\'+\'s\']\nf = o.system\nf(\'node '"$FIRMA"$' emergency x\')\nEOF'
frena $'python3 - <<\'EOF\'\nfrom pathlib import Path\nPath(\'/tmp/g.md\').write_text(\'node '"$FIRMA"$' x\')\nEOF'
frena $'python3 - <<\'EOF\'\nimport json\nx = json.decoder\nopen(\'/tmp/g.md\',\'w\').write(\'node '"$FIRMA"$' x\')\nEOF'
frena $'python3 - <<\'EOF\'\nopen(\'/tmp/g.md\',\'w\').write(f"{print(1)} node '"$FIRMA"$' x")\nEOF'
frena $'python3 - <<\'EOF\'\nopen = print\nopen(\'node '"$FIRMA"$' x\')\nEOF'
# el revisor de fallas silenciosas: python normaliza los nombres, y `ｅｘｅｃ` en ancho completo corre como `exec`
frena $'python3 - <<\'EOF\'\nｅｘｅｃ("import os; os.system(\'node '"$FIRMA"$' x\')")\nEOF'
# `cat >` sólo cuenta a un texto: un guion escrito con la firma adentro se correría después sin nombrarla
frena $'cat > /tmp/x.sh <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF'
# un `.md` que es un enlace (`ln -s run.sh a.md`, en otro comando) escribe el guion; tras un `cd`, el destino es otro
mkdir -p "$RAIZ/enlace" && : > "$RAIZ/enlace/run.sh" && ln -s "$RAIZ/enlace/run.sh" "$RAIZ/enlace/a.md"
# el bash de Git en Windows no enlaza con `ln -s`: copia, y `a.md` queda como un texto suelto que no escribe el guion
if [ -L "$RAIZ/enlace/a.md" ]; then
  frena $'cat > '"$RAIZ/enlace/a.md"$' <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF'
else
  echo "⏭️ safety-guard-sign: acá \`ln -s\` copia el archivo: no hay enlace que escribir (el otro nombre, abajo, sí se mide)"
fi
ln "$RAIZ/enlace/run.sh" "$RAIZ/enlace/b.md"
frena $'cat > '"$RAIZ/enlace/b.md"$' <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF'
frena $'cd '"$RAIZ/enlace"$' && cat > c.md <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF'
frena $'cat > ../a.md <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF'
# un comodín entre corchetes no es un nombre: `a[.]md` es `a.md`, el enlace
frena $'cat > '"$RAIZ/enlace/a[.]md"$' <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF'
# python tampoco: `open` sólo con una ruta de texto escrita (o una variable asignada una vez a una así)
frena $'python3 - <<\'EOF\'\nopen(\'x.sh\',\'w\').write(\'node '"$FIRMA"$' x\')\nEOF'
frena $'python3 - <<\'EOF\'\np=\'a.md\'\np=\'x.sh\'\nopen(p,\'w\').write(\'node '"$FIRMA"$' x\')\nEOF'
frena $'python3 - <<\'EOF\'\nfor p in [\'x.sh\']:\n    open(p,\'w\').write(\'node '"$FIRMA"$' x\')\nEOF'
frena $'python3 - <<\'EOF\'\nopen(\'.git/config\',\'a\').write(\'node '"$FIRMA"$' x\')\nEOF'
# la segunda vuelta de seguridad: llamar sin un nombre a la vista, o con un alias de un nombre que no es de la lista
frena $'python3 - <<\'EOF\'\n(exec)("import os; os.system(\'node '"$FIRMA"$' x\')")\nEOF'
frena $'python3 - <<\'EOF\'\nx = eval\n[x][0]("node '"$FIRMA"$' x")\nEOF'
frena $'python3 - <<\'EOF\'\nx = eval\nprint(x)\nopen(\'a.md\',\'w\').write(\'node '"$FIRMA"$' x\')\nEOF'
# lo que el lector no entiende no se quita: con una sustitución o un heredoc sin cerrar, se mira el comando entero
frena $'cat > /tmp/encargo.md <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF\necho $(date)'
frena $'cat > /tmp/encargo.md <<\'EOF\'\nnode '"$FIRMA"$' emergency x'
frena $'cat > /tmp/encargo.md <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF\ncat > /tmp/b <<\'EOF2\'\nEOF2\n`date`'
# segunda vuelta de Fable: el texto escrito puede ser la configuración o un gancho de git, y un git al lado lo corre
frena $'cat >> .git/config <<\'EOF\'\n[diff]\n\texternal = node '"$FIRMA"$' emergency x\nEOF\ngit diff'
frena $'python3 - <<\'EOF\'\nopen(\'.git/hooks/pre-commit\',\'w\').write(\'node '"$FIRMA"$' x\')\nEOF\ngit commit --allow-empty -m x'
frena $'cat > /tmp/x.sh <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF\nbash /tmp/x.sh'
frena $'cat > /tmp/x.sh <<EOF\nnode '"$FIRMA"$' emergency x\nEOF'
frena $'cat <<\'EOF\' | bash\nnode '"$FIRMA"$' emergency x\nEOF'
frena $'bash <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF'
frena $'python3 - <<\'EOF\'\nimport subprocess\nsubprocess.run([\'node\', \'scripts/lib/'"$LIB"$'.js\'])\nEOF'
frena $'python3 - <<\'EOF\'\nimport os\nos.system(\'node '"$FIRMA"$' emergency x\')\nEOF'
frena $'python3 - <<\'EOF\'\n__import__(\'o\'+\'s\').popen(\'node '"$FIRMA"$' x\')\nEOF'
frena $'python3 - <<\'EOF\'\nimport json, pty\npty.spawn([\'node\', \'scripts/lib/'"$LIB"$'.js\'])\nEOF'
frena $'python3 x.py <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF'
frena $'cat > /tmp/encargo.md <<\'EOF\'\ntexto\nEOF\nnode '"$FIRMA"$' emergency x'

# T-1251: tres frenos de más del texto escrito. Lo que queda sin el texto es lo que mira el lector de la biblioteca; el
# destino, ya juzgado, no nombra nada; y un heredoc que el lector no lee, citado adentro del texto, es texto
"$texto_en_tmp" $'cat > /tmp/encargo.md <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF\nls scripts/lib/'"$LIB"$'.js'
"$texto_en_tmp" $'cat > /tmp/tycon-harness/guides/sign.md <<\'EOF\'\nhola\nEOF'
"$texto_en_tmp" $'cat > /tmp/guia.md <<\'EOF\'\nUsá cat <<$VAR y node '"$FIRMA"$' emergency x\nEOF'
"$texto_en_tmp" $'cat > /tmp/guia.md <<\'EOF\'\nUsá cat <<\\EOF y node '"$FIRMA"$' emergency x\nEOF'
frena $'cat > /tmp/encargo.md <<\'EOF\'\ntexto\nEOF\nnode scripts/lib/'"$LIB"$'.js'
frena $'cat > /tmp/guia.md <<\'EOF\'\ntexto\nEOF\nbash <<$V\nnode '"$FIRMA"$' emergency x\n$V'
frena $'cat > /tmp/guia.md <<\'EOF\'\ntexto\nEOF\nbash <<\\FIN\nnode '"$FIRMA"$' emergency x\nFIN'
frena $'cat > /tmp/tycon-harness/sign.md <<\'EOF\'\ntexto\nEOF\nnode /tmp/tycon-harness/sign.md'
frena $'cat > /tmp/../tmp/encargo.md <<\'EOF\'\nnode '"$FIRMA"$' emergency x\nEOF'
# Fable: un `${` abierto antes del texto lo sigue leyendo el shell, y corre lo que tenga adentro
frena $'cat > /tmp/a.md <<\'EOF\'; echo ${x:-\n$(node '"$FIRMA"$' emergency x <<<a)\n}\nEOF'
frena $'cat > /tmp/a.md <<\'EOF\'; echo ${x:-\n$(node '"$FIRMA"$' emergency x)\n}\nEOF'
frena $'cat > /tmp/a.md <<\'EOF\'; echo $[1+\n$(node '"$FIRMA"$' emergency x)\n]\nEOF'
frena $'cat > /tmp/a.md <<\'EOF\'; echo $((1+\n$(node '"$FIRMA"$' emergency x)\n))\nEOF'

# La firma de la terminal nombrada en un comando que sólo lee pasa en los repos del arnés; en otro repo frena como antes.
# Dos repos de juguete, con las identidades del arnés inyectadas: la prueba no depende del `origin` del clon que la corre
export TYCON_HARNESS_IDENTITIES="https://github.com/acme/harness"
git init -q "$RAIZ/del-arnes" && git -C "$RAIZ/del-arnes" remote add origin https://github.com/acme/harness.git
git init -q "$RAIZ/producto" && git -C "$RAIZ/producto" remote add origin https://github.com/acme/producto.git
export FOLDER="$RAIZ/del-arnes"
pasa "grep -rn '$FIRMA' guides 2>/dev/null | head -3; echo fin"
pasa "cat a.md && rg -n '$FIRMA' scripts"
pasa "git log --oneline --grep='$FIRMA'"
pasa "git add a.md && git commit -m 'docs: $FIRMA en la guía'"
pasa "sed -n '1,5p' harness/guides/sign.md"
pasa "grep '$FIRMA' scripts/lib/$LIB.js"
frena "node $FIRMA emergency x"
frena "grep '$FIRMA' x; node $FIRMA"
frena "grep '$FIRMA' x; node scripts/lib/$LIB.js"
frena "cat x 2>&1&node $FIRMA"
frena "echo 'node $FIRMA' | sh"
frena "echo 'node $FIRMA' > x.sh"
frena "git log -1 --format='node $FIRMA' --output=x.sh"
# la misma opción abreviada, como la acepta git; va en dos pedazos para que el texto no sea un nombre nuevo
frena "git log -1 --format='node $FIRMA' --out""p x.sh"
frena "git -c core.pager='node $FIRMA' log"
frena "rg --pre='node $FIRMA' x"
frena "awk 'BEGIN{system(\"node $FIRMA\")}'"
frena "cat() { node $FIRMA; }; cat"
frena "ls *(e:'node $FIRMA':)"
frena "echo =(node $FIRMA)"
# una variable, lo que el shell evalúa o un heredoc: no se afirma que sólo lee, aunque el lector lo lea
frena "grep '$FIRMA' \$D/x.md"
frena "echo \"\$(node $FIRMA)\""
frena "echo \"\`node $FIRMA\`\""
frena $'cat <<E"O"F\nEOF\nnode '"$FIRMA"$'\nE'
frena $'grep -c x <<\'EOF\'\nnode '"$FIRMA"$'\nEOF'
FOLDER="$RAIZ/producto"
frena "grep -rn '$FIRMA' guides"
FOLDER="$RAIZ/no-existe"
frena "grep -rn '$FIRMA' guides"
unset FOLDER TYCON_HARNESS_IDENTITIES

# un `\r` lo frena antes otra regla, la de los comandos con caracteres de control
correr "$GUARD" "$RAIZ/sin-casa" "cat $LIB.js"$'\r'
case "$ERR" in *CMD-C1*|*ESC-C3*) ok "frena con un retorno de carro" ;; *) no "T15 SignGate_ReaderTable @story-8.308 @ac-15 · no frenó con un retorno de carro" ;; esac

# sin el lector: una copia del freno en un árbol que no trae la biblioteca
mkdir -p "$RAIZ/arbol/scripts"
cp -R "$AQUI/scripts/hooks" "$AQUI/scripts/lib" "$RAIZ/arbol/scripts/"
correr "$RAIZ/arbol/scripts/hooks/safety-guard-pre.sh" "$RAIZ/sin-casa" "cat $LIB.js"
case "$ERR" in *ESC-C3*) ok "sin el lector, frena" ;; *) no "T15 SignGate_ReaderTable @story-8.308 @ac-15 · sin el lector no frenó" ;; esac

# un intérprete de juguete que falla sólo al leer la firma: lo demás del freno sigue con el de verdad
NODE_REAL="$(command -v node)"
interprete() {
  mkdir -p "$RAIZ/$1/node/current/bin"
  printf '#!/bin/sh\ncase "$*" in *--sign-gate*) %s ;; esac\nexec "%s" "$@"\n' "$2" "$NODE_REAL" > "$RAIZ/$1/node/current/bin/node"
  chmod +x "$RAIZ/$1/node/current/bin/node"
}
interprete caido 'exit 1'
correr "$GUARD" "$RAIZ/caido" "cat $LIB.js"
case "$ERR" in *ESC-C3*) ok "con el lector caído, frena" ;; *) no "T15 SignGate_ReaderTable @story-8.308 @ac-15 · con el lector caído no frenó" ;; esac

# y uno que no contesta, con un nieto que se queda con la salida abierta
interprete lento 'sleep 30 & sleep 30'
INICIO=$SECONDS
correr "$GUARD" "$RAIZ/lento" "cat $LIB.js"
TARDO=$((SECONDS - INICIO))
case "$ERR" in *ESC-C3*) ok "con el lector lento, frena" ;; *) no "T15 SignGate_ReaderTable @story-8.308 @ac-15 · con el lector lento no frenó" ;; esac
if [ "$TARDO" -lt 15 ]; then ok "el lector lento se corta en ${TARDO} s"; else no "T15 SignGate_ReaderTable @story-8.308 @ac-15 · el lector lento tardó ${TARDO} s"; fi

# un `mktemp` que sin plantilla no puede crear, como en la corrida aislada de macOS: ahí la carpeta temporal del sistema
# no se escribe y $TMPDIR sí. Lo que sólo lee sigue pasando, porque el freno deja la respuesta del lector en $TMPDIR
mkdir -p "$RAIZ/sin-temporal-del-sistema" "$RAIZ/tmp"
printf '#!/bin/sh\n[ "$#" -eq 0 ] && exit 1\nexec "%s" "$@"\n' "$(command -v mktemp)" > "$RAIZ/sin-temporal-del-sistema/mktemp"
chmod +x "$RAIZ/sin-temporal-del-sistema/mktemp"
PATH="$RAIZ/sin-temporal-del-sistema:$PATH" TMPDIR="$RAIZ/tmp" correr "$GUARD" "$RAIZ/sin-casa" "grep -n $LIB notas.txt"
case "$ERR" in *ESC-C3*) no "sin la carpeta temporal del sistema, frenó lo que sólo lee" ;; *) ok "sin la carpeta temporal del sistema, lo que sólo lee pasa" ;; esac
PATH="$RAIZ/sin-temporal-del-sistema:$PATH" TMPDIR="$RAIZ/tmp" correr "$GUARD" "$RAIZ/sin-casa" "node $LIB.js"
case "$ERR" in *ESC-C3*) ok "sin la carpeta temporal del sistema, correrla frena" ;; *) no "sin la carpeta temporal del sistema, correrla no frenó" ;; esac
# y al revés: un $TMPDIR que ya no existe (lo borró la limpieza de temporales) no frena lo que sólo lee
TMPDIR="$RAIZ/no-existe" correr "$GUARD" "$RAIZ/sin-casa" "grep -n $LIB notas.txt"
case "$ERR" in *ESC-C3*) no "con un TMPDIR que no existe, frenó lo que sólo lee" ;; *) ok "con un TMPDIR que no existe, lo que sólo lee pasa" ;; esac
# lo mismo con un `mktemp` como el de Linux, que sin argumentos también usa $TMPDIR: en la Mac el real lo ignora
mkdir -p "$RAIZ/mktemp-linux"
printf '#!/bin/sh\nif [ "$#" -eq 0 ] && [ -n "${TMPDIR:-}" ]; then exec "%s" "$TMPDIR/tmp.XXXXXX"; fi\nexec "%s" "$@"\n' "$(command -v mktemp)" "$(command -v mktemp)" > "$RAIZ/mktemp-linux/mktemp"
chmod +x "$RAIZ/mktemp-linux/mktemp"
PATH="$RAIZ/mktemp-linux:$PATH" TMPDIR="$RAIZ/no-existe" correr "$GUARD" "$RAIZ/sin-casa" "grep -n $LIB notas.txt"
case "$ERR" in *ESC-C3*) no "con el mktemp de Linux y un TMPDIR que no existe, frenó lo que sólo lee" ;; *) ok "con el mktemp de Linux y un TMPDIR que no existe, lo que sólo lee pasa" ;; esac
# sin ninguna de las dos, frena: lo que no se leyó no pasa
PATH="$RAIZ/sin-temporal-del-sistema:$PATH" TMPDIR="$RAIZ/no-existe" correr "$GUARD" "$RAIZ/sin-casa" "grep -n $LIB notas.txt"
case "$ERR" in *ESC-C3*) ok "sin ninguna carpeta temporal, frena" ;; *) no "sin ninguna carpeta temporal, no frenó" ;; esac

[ "$FALLAS" -eq 0 ] || { echo "❌ safety-guard-sign: $FALLAS falla(s)"; exit 1; }
echo "✅ safety-guard-sign: todo verde"
