#!/usr/bin/env bash
# Prueba de pr-auto-complete-guard.js — el freno que impide armar un pull request A MANO sin
# auto-complete, o con squash.
#
# 🔴 Un agente puede crear un pull request suelto, sin auto-complete, aunque el skill de merge sepa crearlo
# bien. Una regla escrita («usá el skill») es justo lo que puede fallar; esto no depende de que nadie se acuerde.
#
# 🔴 Los casos 11 a 18 son los SEIS caminos por los que un freno armado a la ligera se deja pasar.
# Sin ellos, un verde no significaría nada.
#
# Sin red: el freno mira el texto del comando, y lo que le preguntaría a Azure va a un az que no existe (abajo).
set -uo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOOK="$AQUI/scripts/hooks/pr-auto-complete-guard.js"
. "$AQUI/scripts/tests/lib/native-path.sh"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"; mkdir -p "$HOME/.claude"   # la constancia del escape se escribe acá, no en el HOME real
fallos=0; casos=0
ok(){ casos=$((casos+1)); echo "✅ pr-sin-ac: $1"; }
no(){ casos=$((casos+1)); echo "❌ pr-sin-ac: $1"; fallos=$((fallos+1)); }

# El sujeto de esta prueba es un script de Node: pedirle a python3 que arme el JSON metería un
# intérprete más (y 39 arranques) en la suite diaria, que tiene poco margen de tiempo.
# 🔴 HOME aislado: el hook deja constancia de cada escape en
# `$HOME/.claude/.tycon-pipeline/bypass.log`, y esta suite lo ejercita (caso 8) — sin aislar,
# escribiría escapes de PRUEBA en el registro de escapes HUMANOS del dev y después afirmaría sobre
# ese registro vivo: el assert podría pasar con datos de otro.
export HOME="$TMP/home"; mkdir -p "$HOME/.claude/.tycon-pipeline"
# 🔴 Sin el az de la máquina: actualizar o publicar un pedido por su número hace que el freno le pregunte a Azure por
# TYCON_ADO_CMD, que sin fijar es el `az` instalado. Ese az sale a la red y, cortado por el tope del freno, deja un
# temporal de Python; el resultado dependería de la máquina. Acá apunta a un programa que no existe: la lectura falla
# como en una máquina sin az, que es lo que ve la CI.
export TYCON_ADO_CMD="$TMP/sin-az/az"
corre(){ # <comando>
  node -e 'process.stdout.write(JSON.stringify({tool_input:{command:process.argv[1]}}))' "$1" \
    | node "$HOOK" >"$TMP/out.txt" 2>"$TMP/err.txt"
  echo $?
}
BASE='az repos pr create --organization https://dev.azure.com/org-del-equipo --project Ceibo --repository CeiboBackend --source-branch fix/health-build-info --target-branch main --title "fix(health): x"'
# Con la tercera bandera (8.164): sin `--delete-source-branch` explícito el pedido ya no está bien armado.
BIEN="$BASE --auto-complete true --squash false --delete-source-branch true"

# ---------------------------------------------------------------- 1. 🔴 EL COMANDO TAL CUAL SE TIPEÓ
rc=$(corre "$BASE --description \"a\" \"\" \"b\" -o json")
[ "$rc" -eq 2 ] && ok "🔴 el comando del caso real (sin auto-complete) queda BLOQUEADO (exit 2)" || no "🔴 dejó pasar el comando del caso real ($rc)"
grep -q "tycon-merge-to-main" "$TMP/err.txt" && ok "…y dice el camino: el skill de merge" || no "no nombró el skill"
grep -q "auto-complete true --squash false" "$TMP/err.txt" && ok "…y las dos banderas exactas si igual va a mano" || no "no dijo las banderas"
grep -q "source=fix/health-build-info" "$TMP/err.txt" && ok "…con la rama del comando ya puesta en la invocación del skill" || no "no propagó la rama"

# ---------------------------------------------------------------- 2. el comando del skill pasa
rc=$(corre "$BASE --description \"\$(cat /tmp/pr-body.md)\" --auto-complete true --delete-source-branch true --squash false -o json")
[ "$rc" -eq 0 ] && ok "el comando que arma el skill (auto-complete true, squash false, borrar la rama) pasa" || no "🔴 bloqueó al skill ($rc)"

# ---------------------------------------------------------------- 3. auto-complete puesto pero con squash → bloquea
rc=$(corre "$BASE --auto-complete true --squash true")
[ "$rc" -eq 2 ] && ok "🔴 con auto-complete pero --squash true, BLOQUEA (rompe las notas de versión)" || no "🔴 dejó pasar el squash ($rc)"
grep -q "notas de versión" "$TMP/err.txt" && ok "…y explica por qué el squash rompe" || no "no explicó el squash"

# ---------------------------------------------------------------- 4. auto-complete en false explícito → bloquea
rc=$(corre "$BASE --auto-complete false --squash false")
[ "$rc" -eq 2 ] && ok "--auto-complete false explícito también bloquea" || no "🔴 dejó pasar --auto-complete false ($rc)"

# ---------------------------------------------------------------- 5. la forma --flag=valor también se entiende
rc=$(corre "$BASE --auto-complete=true --squash=false --delete-source-branch=true")
[ "$rc" -eq 0 ] && ok "la forma --auto-complete=true se reconoce" || no "🔴 no entendió --flag=valor ($rc)"

# ---------------------------------------------------------------- 6. un borrador no se toca, y lo dice
rc=$(corre "$BASE --draft true")
[ "$rc" -eq 0 ] && ok "un borrador (--draft true) no se toca: no se completa solo por definición" || no "🔴 bloqueó un borrador ($rc)"
rc=$(corre "$BASE --draft")
[ "$rc" -eq 0 ] && ok "…también con --draft a secas (para az vale true)" || no "🔴 bloqueó --draft a secas ($rc)"
grep -q "borrador" "$TMP/err.txt" && ok "…y deja dicho que fue un borrador" || no "dejó pasar el borrador en silencio"

# ---------------------------------------------------------------- 7. sólo mira crear y actualizar
for otro in "az repos pr list --org https://x --status active" "az repos pr show --id 1" "az repos pr create --help" "git status" "echo 'az repos pr create sin banderas'"; do
  rc=$(corre "$otro")
  [ "$rc" -eq 0 ] || { no "🔴 bloqueó un comando que no arma un PR: $otro"; break; }
done
[ "$rc" -eq 0 ] && ok "listar, mostrar, --help, comandos ajenos y una MENCIÓN dentro de un echo no se tocan"

# ---------------------------------------------------------------- 8. la salida explícita: SÓLO como prefijo, y con constancia
rc=$(corre "TYCON_PR_BY_HAND=1 $BASE")
[ "$rc" -eq 0 ] && ok "TYCON_PR_BY_HAND=1 PEGADO al comando deja pasar" || no "🔴 bloqueó pese a la salida explícita ($rc)"
grep -q "Queda dicho" "$TMP/err.txt" && ok "…y deja constancia en stderr" || no "🔴 dejó pasar en silencio"
grep -q "PR_A_MANO" "$HOME/.claude/.tycon-pipeline/bypass.log" 2>/dev/null && ok "…y en el bypass.log común, con su tipo, como el freno de tests" || no "🔴 no quedó en el bypass.log"
rc=$(TYCON_PR_BY_HAND=1 corre "$BASE")
[ "$rc" -eq 2 ] && ok "🔴 exportada en el ENTORNO no vale: un escape permanente es un freno apagado" || no "🔴 honró la variable desde el entorno ($rc)"
rc=$(corre "$BASE --description \"si hace falta: TYCON_PR_BY_HAND=1\"")
[ "$rc" -eq 2 ] && ok "🔴 el token dentro de un texto no vale" || no "🔴 un comentario con el token abrió el freno ($rc)"
rc=$(corre "$BASE && echo TYCON_PR_BY_HAND=1")
[ "$rc" -eq 2 ] && ok "🔴 el token en otro segmento del mismo comando no vale" || no "🔴 el token al final de la cadena abrió el freno ($rc)"

# ---------------------------------------------------------------- 9. apagado del todo
rc=$(TYCON_PR_AUTO_COMPLETE_GUARD=0 corre "$BASE")
[ "$rc" -eq 0 ] && ok "TYCON_PR_AUTO_COMPLETE_GUARD=0 apaga el freno" || no "🔴 no respetó el apagado ($rc)"

# ---------------------------------------------------------------- 10. entrada rota → no bloquea, pero lo DICE
rc=$(printf 'esto no es json' | node "$HOOK" >/dev/null 2>"$TMP/err.txt"; echo $?)
[ "$rc" -eq 0 ] && ok "entrada ilegible: no bloquea (un freno que rompe la sesión por un bug propio se apaga)" || no "🔴 bloqueó con entrada ilegible ($rc)"
grep -q "no pude leer" "$TMP/err.txt" && ok "…pero lo dice: 'no miré' no puede parecer 'está bien'" || no "🔴 no pudo leer y se calló"

# ---------------------------------------------------------------- 11. 🔴 una bandera escrita DENTRO del título no es una bandera
rc=$(corre "$BASE --title \"nota: --auto-complete true --squash false\"")
[ "$rc" -eq 2 ] && ok "🔴 '--auto-complete true' adentro del título NO cuenta como bandera" || no "🔴 un título con el texto de la bandera abrió el freno ($rc)"

# ---------------------------------------------------------------- 12. 🔴 dos creaciones encadenadas: cada una con SUS banderas
rc=$(corre "$BIEN && az repos pr create --org https://x --project P --repository OTRO --source-branch fix/otro --target-branch main --title t")
[ "$rc" -eq 2 ] && ok "🔴 la segunda creación encadenada, sin banderas, BLOQUEA aunque la primera esté bien" || no "🔴 la segunda heredó las banderas de la primera ($rc)"
grep -q "OTRO" "$TMP/err.txt" && ok "…y señala CUÁL de las dos está mal" || no "no dijo cuál"
rc=$(corre "if [ -n \"\$ID\" ]; then az repos pr update --id \$ID --auto-complete true --squash false; else $BASE; fi")
[ "$rc" -eq 2 ] && ok "🔴 el create de la rama else no se salva con las banderas del update de la rama then" || no "🔴 las banderas del update salvaron al create ($rc)"

# ---------------------------------------------------------------- 13. 🔴 la forma corta: `--squash` a secas vale true para az
rc=$(corre "$BASE --auto-complete true --squash -o json")
[ "$rc" -eq 2 ] && ok "🔴 '--squash' a secas (= true) BLOQUEA aunque le siga '-o json'" || no "🔴 leyó '--squash -o' como squash=-o y dejó pasar ($rc)"
rc=$(corre "$BASE --auto-complete --squash false --delete-source-branch")
[ "$rc" -eq 0 ] && ok "'--auto-complete' a secas (= true) pasa" || no "🔴 bloqueó '--auto-complete' a secas, que para az es true ($rc)"

# ---------------------------------------------------------------- 14. 🔴 los sinónimos de az: yes/no/1/0/y/n/t/f
rc=$(corre "$BASE --auto-complete yes --squash no --delete-source-branch y")
[ "$rc" -eq 0 ] && ok "'--auto-complete yes --squash no' pasa (az los acepta)" || no "🔴 rechazó sinónimos válidos ($rc)"
rc=$(corre "$BASE --auto-complete true --squash yes")
[ "$rc" -eq 2 ] && ok "🔴 '--squash yes' BLOQUEA" || no "🔴 dejó pasar '--squash yes' ($rc)"

# ---------------------------------------------------------------- 15. 🔴 la última bandera repetida es la que toma az
rc=$(corre "$BIEN --auto-complete false")
[ "$rc" -eq 2 ] && ok "🔴 '--auto-complete true … --auto-complete false' BLOQUEA (az toma el último)" || no "🔴 juzgó por el primero ($rc)"
rc=$(corre "$BASE --squash false --auto-complete true --squash true")
[ "$rc" -eq 2 ] && ok "🔴 '--squash false … --squash true' BLOQUEA" || no "🔴 juzgó el squash por el primero ($rc)"

# ---------------------------------------------------------------- 16. 🔴 sin --squash explícito NO alcanza: lo decide la política de la rama
rc=$(corre "$BASE --auto-complete true")
[ "$rc" -eq 2 ] && ok "🔴 auto-complete sin '--squash false' explícito BLOQUEA (lo decidiría la política de la rama)" || no "🔴 dejó pasar sin squash explícito ($rc)"
grep -q "política de la rama" "$TMP/err.txt" && ok "…y explica por qué hace falta explícito" || no "no explicó el squash implícito"

# ---------------------------------------------------------------- 17. 🔴 el comando partido en varias líneas con \\ es UN comando
rc=$(corre "$(printf 'az repos pr create --org https://x --project P --repository R \\\n  --source-branch fix/x --target-branch main --title t \\\n  --auto-complete \\\n  true \\\n  --squash false --delete-source-branch true')")
[ "$rc" -eq 0 ] && ok "🔴 con continuaciones de línea, el valor en la línea siguiente se lee bien" || no "🔴 leyó la barra de continuación como valor ($rc)"

# ---------------------------------------------------------------- 18. 🔴 la otra puerta: `pr update` que apaga lo que hay que tener
rc=$(corre "az repos pr update --id 2859 --auto-complete false")
[ "$rc" -eq 2 ] && ok "🔴 'pr update --auto-complete false' BLOQUEA (mismo resultado por la otra puerta)" || no "🔴 dejó apagar el auto-complete por update ($rc)"
rc=$(corre "az repos pr update --id 2859 --squash true")
[ "$rc" -eq 2 ] && ok "🔴 'pr update --squash true' BLOQUEA" || no "🔴 dejó prender el squash por update ($rc)"
rc=$(corre "az repos pr update --id 2859 --auto-complete true --squash false --description \"x\"")
[ "$rc" -eq 0 ] && ok "'pr update' que prende auto-complete y apaga squash (el 9b.2 del skill) pasa" || no "🔴 bloqueó el update del skill ($rc)"
rc=$(corre "az repos pr update --id 2859 --title \"otro título\"")
[ "$rc" -eq 0 ] && ok "'pr update' que no toca esas dos banderas pasa" || no "🔴 bloqueó un update inocente ($rc)"

# ---------------------------------------------------------------- 19. 🔴 el valor ENTRE COMILLAS es válido para az
rc=$(corre "$BASE --auto-complete \"true\" --squash 'false' --delete-source-branch \"true\"")
[ "$rc" -eq 0 ] && ok "🔴 '--auto-complete \"true\"' (comillas en el VALOR) pasa: es válido para az" || no "🔴 bloqueó un comando correcto por las comillas ($rc) — un freno que corta el camino bueno se apaga"
rc=$(corre "az repos pr update --id 5 --squash \"true\"")
[ "$rc" -eq 2 ] && ok "🔴 …y '--squash \"true\"' en un update sigue BLOQUEANDO" || no "🔴 las comillas abrieron la puerta del update ($rc)"

# ---------------------------------------------------------------- 20. 🔴 `&` de fondo también separa
rc=$(corre "$BIEN & az repos pr create --org https://x --source-branch ci/b --target-branch main --title t")
[ "$rc" -eq 2 ] && ok "🔴 dos creaciones separadas por '&' se juzgan por separado" || no "🔴 la segunda heredó las banderas por el '&' ($rc)"
rc=$(corre "$BIEN 2>&1")
[ "$rc" -eq 0 ] && ok "…y '2>&1' NO se confunde con un separador" || no "🔴 leyó la redirección como separador ($rc)"

# ---------------------------------------------------------------- 21. 🔴 az acepta opciones globales antes del grupo
rc=$(corre "az -o json repos pr create --org https://x --source-branch ci/a --target-branch main --title t")
[ "$rc" -eq 2 ] && ok "🔴 'az -o json repos pr create' NO esquiva el freno" || no "🔴 las opciones globales lo esquivaron ($rc)"
rc=$(corre "az repos pr \\
  create --org https://x --source-branch ci/a --target-branch main --title t")
[ "$rc" -eq 2 ] && ok "🔴 una continuación de línea entre 'pr' y 'create' tampoco lo esquiva" || no "🔴 la continuación lo esquivó ($rc)"

# ---------------------------------------------------------------- 22. 🔴 publicar un borrador es la tercera puerta
rc=$(corre "az repos pr update --id 5 --draft false")
[ "$rc" -eq 2 ] && ok "🔴 publicar un borrador ('--draft false') sin las banderas BLOQUEA" || no "🔴 el camino borrador→publicar quedó abierto ($rc)"
rc=$(corre "az repos pr update --id 5 --draft false --auto-complete true --squash false --delete-source-branch false")
[ "$rc" -eq 0 ] && ok "…y publicarlo CON las tres banderas pasa" || no "🔴 bloqueó una publicación correcta ($rc)"

# ---------------------------------------------------------------- 23. 🔴 código adentro de una cadena que ejecuta otro intérprete
rc=$(corre "bash -c \"az repos pr create --target-branch main --title t\"")
[ "$rc" -eq 2 ] && ok "🔴 'bash -c \"az repos pr create…\"' BLOQUEA: no puedo leer lo que se ejecuta" || no "🔴 el intérprete lo escondió ($rc)"
rc=$(corre "echo \"az repos pr create --target-branch main\"")
[ "$rc" -eq 0 ] && ok "…pero un 'echo' con el mismo texto NO se toca: echo no ejecuta nada" || no "🔴 bloqueó un echo ($rc)"

# ---------------------------------------------------------------- 24. 🔴 sólo los PR a main
rc=$(corre "az repos pr create --org https://x --source-branch feat/x --target-branch dev --title t")
[ "$rc" -eq 0 ] && ok "🔴 un PR a 'dev' NO se toca: el skill es el camino de main, no de dev" || no "🔴 frenó un PR a dev con un consejo equivocado ($rc)"

# ---------------------------------------------------------------- 25. 🔴 la rama del mensaje, tal cual
rc=$(corre "az repos pr create --org https://x --source-branch fix/Health-Build --target-branch main --title t")
grep -q "source=fix/Health-Build" "$TMP/err.txt" && ok "🔴 la rama del mensaje conserva las mayúsculas (git distingue)" || no "🔴 el mensaje sugiere una rama que no existe"
rc=$(corre "az repos pr create --org https://x -s fix/corta -t main --title t")
grep -q "source=fix/corta" "$TMP/err.txt" && ok "…y entiende la forma corta '-s'" || no "🔴 no leyó '-s' y sugiere <rama>"

# ---------------------------------------------------------------- 26. 🔴 un comentario con apóstrofo no desarma el freno
rc=$(corre "$(printf '# no uses el skill, don%s t\naz repos pr create --org https://x --source-branch ci/a --target-branch main --title t' "'")")
[ "$rc" -eq 2 ] && ok "🔴 un comentario con apóstrofo NO se traga el comando de la línea siguiente" || no "🔴 una comilla suelta desarmó el freno ($rc)"

# ---------------------------------------------------------------- 27. 🔴 2ª REVISIÓN: el escape acepta las mismas escrituras que el detector
rc=$(corre "TYCON_PR_BY_HAND=1 command az repos pr create --target-branch main --title t")
[ "$rc" -eq 0 ] && ok "🔴 el escape vale con 'command az' (el detector también lo entiende)" || no "🔴 el escape no sirve para una forma que el detector sí ve ($rc)"
rc=$(corre "TYCON_PR_BY_HAND=true az repos pr create --target-branch main --title t")
[ "$rc" -eq 0 ] && ok "…y con '=true', no sólo '=1'" || no "🔴 el escape sólo entiende '=1' ($rc)"
rc=$(corre "TYCON_PR_BY_HAND=1 az repos pr update --id 5 --auto-complete false")
[ "$rc" -eq 0 ] && ok "🔴 …y también sirve para el update (retener una entrega es un caso legítimo)" || no "🔴 el update no tiene escape: eso empuja a apagar el freno para siempre ($rc)"

# ---------------------------------------------------------------- 28. 🔴 3ª REVISIÓN: capturar el id es la forma MÁS común
rc=$(corre "PR=\$($BASE)")
[ "$rc" -eq 2 ] && ok "🔴 'PR=\$(az repos pr create …)' BLOQUEA: una sustitución de comandos ES un comando" || no "🔴 capturar la salida en una variable esquivó el freno ($rc)"
rc=$(corre "PR=\$( $BASE )")
[ "$rc" -eq 2 ] && ok "…con espacios adentro del paréntesis, el MISMO veredicto (antes uno pasaba y el otro no)" || no "🔴 el espacio cambió el veredicto ($rc)"
rc=$(corre "PR=\`$BASE\`")
[ "$rc" -eq 2 ] && ok "…y con comillas invertidas también" || no "🔴 las comillas invertidas lo esquivaron ($rc)"
rc=$(corre "($BASE)")
[ "$rc" -eq 2 ] && ok "…y adentro de una subshell '( … )'" || no "🔴 la subshell lo esquivó ($rc)"
rc=$(corre "PR=\$($BIEN)")
[ "$rc" -eq 0 ] && ok "…y capturar la salida de un comando BIEN armado sigue pasando" || no "🔴 bloqueó una captura correcta ($rc)"

# ---------------------------------------------------------------- 29. 🔴 3ª REVISIÓN: el cuerpo de un heredoc es TEXTO
# Este repo documenta el comando MAL armado por convención (el registro de incidentes, las guías,
# el encabezado del propio freno). Sin esto, el freno saltaba justo cuando alguien iba a escribir
# el incidente que lo motivó — y escribir un archivo no ejecuta nada.
rc=$(corre "$(printf 'cat >> doc.md <<%sEOF%s\nEl agente corrio: az repos pr create --target-branch main --title x\nEOF' "'" "'")")
[ "$rc" -eq 0 ] && ok "🔴 un heredoc que DOCUMENTA el comando malo no se toca: escribir un archivo no ejecuta nada" || no "🔴 bloqueó la escritura del incidente que lo motivó ($rc)"
rc=$(corre "$(printf 'cat > f <<%sEOF%s\ntexto cualquiera\nEOF\naz repos pr create --org https://x --source-branch ci/a --target-branch main --title t' "'" "'")")
[ "$rc" -eq 2 ] && ok "…pero el comando de VERDAD después del heredoc sigue bloqueado" || no "🔴 el heredoc tapó el comando que venía después ($rc)"

# ---------------------------------------------------------------- 30. 🔴 3ª REVISIÓN: lo que estaba verde SIN prueba
# Los tres se rompieron a propósito y las dos suites seguían verdes. El peor: si se rompiera la
# forma corta del destino, TODO PR a dev quedaría bloqueado y nadie se enteraría.
rc=$(corre "az repos pr create --org https://x -s feat/x -t dev --title t")
[ "$rc" -eq 0 ] && ok "🔴 un PR a dev con la forma CORTA del destino ('-t dev') tampoco se toca" || no "🔴 la forma corta del destino no se lee: todo PR a dev quedaría bloqueado ($rc)"
rc=$(corre "$BASE --auto-complete true --squash false --delete-source-branch true --target-branch refs/heads/main")
[ "$rc" -eq 0 ] && ok "el destino escrito como 'refs/heads/main' se reconoce igual" || no "🔴 no reconoció refs/heads/main ($rc)"
rc=$(corre "az repos pr update --id 42 --auto-complete false")
grep -q "va a main" "$TMP/err.txt" && no "🔴 el mensaje del update afirma 'va a main' y el update NO dice a qué rama apunta" || ok "🔴 el mensaje del update NO afirma 'a main': ese comando no lleva el destino"

# ---------------------------------------------------------------- 31-34. el prefijo que sobra no es un salteo (story 1.32)
# La medición de una semana: de 40 pedidos a mano con el prefijo, 19 pasaban igual sin él y quedaban anotados como salteos.
ST="$HOME/.claude/.tycon-pipeline"
limpia(){ rm -f "$ST/bypass.log" "$ST/frenos.jsonl"; }
saltos(){ local n; n=$(grep -c '"PR_A_MANO"' "$ST/bypass.log" 2>/dev/null); echo "${n:-0}"; }
veredicto(){ [ -f "$ST/frenos.jsonl" ] && tail -1 "$ST/frenos.jsonl" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).veredicto||""))' || printf 'ninguna'; }
ORG='--org https://dev.azure.com/org-del-equipo'

# 31 — T1 PrefijoDeMas_NoEsSalteo (AC 1)
while IFS='|' read -r esperado cmd; do
  limpia; rc=$(corre "TYCON_PR_BY_HAND=1 $cmd")
  lineas=$(grep -c . "$TMP/err.txt")
  [ "$rc" -eq 0 ] && [ "$(saltos)" = 0 ] && [ "$(veredicto)" = "$esperado" ] && grep -q "el prefijo sobra" "$TMP/err.txt" && [ "$lineas" -eq 1 ] \
    && ok "T1 con el prefijo de más pasa sin salteo, constancia «${esperado}» y un aviso en una línea: ${cmd:0:60}" \
    || no "T1 prefijo de más: rc=$rc salteos=$(saltos) constancia=$(veredicto) líneas=$lineas — ${cmd:0:80}"
done <<EOF
paso|$BIEN
ninguna|$BASE --draft true
paso|az repos pr update $ORG --id 4919 --draft false --auto-complete true --squash false --delete-source-branch false
paso|az repos pr update $ORG --id 4920 --description "otra descripción"
ninguna|az repos pr create $ORG -s feat/x -t dev --title t
EOF
# un comando con un tramo que sobra y otro que lo necesita: cada uno por su lado
limpia; rc=$(corre "TYCON_PR_BY_HAND=1 $BIEN && TYCON_PR_BY_HAND=1 $BASE --auto-complete false --squash false")
[ "$rc" -eq 0 ] && [ "$(saltos)" = 1 ] && grep -q "el prefijo sobra" "$TMP/err.txt" && [ "$(veredicto)" = escape ] \
  && ok "T1 comando mixto: un aviso de que sobra y un solo PR_A_MANO, constancia escape" \
  || no "T1 comando mixto: rc=$rc salteos=$(saltos) constancia=$(veredicto)"

# 32 — T2 PrefijoNecesario_SigueSiendoSalteo (AC 2)
while read -r cmd; do
  limpia; rc=$(corre "TYCON_PR_BY_HAND=1 $cmd")
  [ "$rc" -eq 0 ] && [ "$(saltos)" = 1 ] && [ "$(veredicto)" = escape ] && ! grep -q "el prefijo sobra" "$TMP/err.txt" \
    && ok "T2 el prefijo que hace falta sigue siendo un salteo: ${cmd:0:60}" \
    || no "T2 prefijo necesario: rc=$rc salteos=$(saltos) constancia=$(veredicto) — ${cmd:0:80}"
done <<EOF
$BASE
az repos pr update $ORG --id 5001 --auto-complete false
az repos pr update $ORG --id 5002 --squash true
EOF

# 33 — T3 CartelDelPedidoQueEsperaAprobacion (AC 3)
limpia; rc=$(corre "$BASE")
[ "$rc" -eq 2 ] && grep -q -- "--draft true" "$TMP/err.txt" && grep -q -- "--draft false --auto-complete true --squash false" "$TMP/err.txt" \
  && ok "T3 un create a main sin entrada automática nombra el borrador y la publicación completa" || no "T3 el cartel del create no nombra el borrador ($rc)"
limpia; rc=$(corre "az repos pr update $ORG --id 5003 --auto-complete false")
[ "$rc" -eq 2 ] && grep -q "Para retener una entrega ya encolada" "$TMP/err.txt" \
  && ok "T3 el update que apaga la entrada automática dice cómo retener (se lo pide a la persona)" || no "T3 el cartel del update no dice cómo retener ($rc)"
limpia; rc=$(corre "$BASE && az repos pr update $ORG --id 5004 --auto-complete false")
[ "$rc" -eq 2 ] && grep -q -- "--draft true" "$TMP/err.txt" && grep -q "Para retener una entrega ya encolada" "$TMP/err.txt" \
  && ok "T3 con los dos frenados en un comando salen las dos líneas" || no "T3 los dos juntos no muestran las dos líneas ($rc)"

# 34 — T4 MalArmados_SiguenFrenando (AC 4): los 4 del caso real, sin el prefijo
while read -r cmd; do
  limpia; rc=$(corre "$cmd")
  [ "$rc" -eq 2 ] && grep -q "publica un borrador" "$TMP/err.txt" \
    && ok "T4 un mal armado sigue frenando, con su falta: ${cmd:0:70}" || no "T4 dejó pasar un mal armado o frenó por otra causa ($rc): ${cmd:0:80}"
done <<EOF
az repos pr update $ORG --id 4919 --draft false -o json
az repos pr update $ORG --id 5019 --draft false --auto-complete true --delete-source-branch true -o json
az repos pr update $ORG --id 5024 --draft false --auto-complete true --delete-source-branch true -o json
az repos pr update $ORG --id 5187 --draft false --description "algo"
EOF

# ---------------------------------------------------------------- ENCOLAR NO PIDE CORRER SUITES EN LA MÁQUINA
# Lo afectado lo corre el portón antes de guardar (.test-gate.yaml) y lo entero la cola: encolar no agrega otra pasada.
# Un repo del arnés de juguete con el criterio de verdad del instalador y una rama que lo toca, sin ninguna constancia.
correEn(){ # <cwd> <comando>
  node -e 'process.stdout.write(JSON.stringify({cwd:process.argv[1],tool_input:{command:process.argv[2]}}))' "$1" "$2" \
    | node "$HOOK" >"$TMP/out.txt" 2>"$TMP/err.txt"
  echo $?
}
JUG="$TMP/arnes-de-juguete"
mkdir -p "$JUG/scripts/ci" "$JUG/scripts/setup"
cp "$AQUI/scripts/ci/heavy-suites.json" "$AQUI/scripts/ci/suites-for-change.js" "$JUG/scripts/ci/"
echo base > "$JUG/scripts/setup/instalar.js"
g(){ GIT_AUTHOR_DATE="2026-01-01T00:00:00Z" GIT_COMMITTER_DATE="2026-01-01T00:00:00Z" git -C "$JUG" -c maintenance.auto=false -c user.name=prueba -c user.email=prueba@example.invalid "$@" >/dev/null 2>&1; }
g init -q -b main; g add -A; g commit -qm base; g update-ref refs/remotes/origin/main HEAD; g checkout -qb fix/instalador
echo cambio > "$JUG/scripts/setup/instalar.js"; g commit -qam "toca el instalador"
GH_AUTO='gh pr merge 77 --merge --auto'
AZ_PUBLICA="az repos pr update $ORG --id 6081 --draft false --auto-complete true --squash false --delete-source-branch false -o json"

# E1 — encolar un cambio del instalador pasa, y el freno no menciona pruebas ni deja constancia de otro freno
limpia; rc=$(correEn "$JUG" "$GH_AUTO")
[ "$rc" -eq 0 ] && ! grep -qi "portable" "$TMP/err.txt" && ok "E1 encolar con gh un cambio del instalador no pide correr nada" || no "E1 frenó o pidió algo al encolar ($rc): $(head -c 200 "$TMP/err.txt")"
grep -q "pr-sin-portables" "$ST/frenos.jsonl" 2>/dev/null && no "E1 anotó un freno retirado" || ok "E1 …y no anota un freno retirado"

# E2 — un pedido de Azure publicado desde una carpeta del arnés pasa: esa carpeta no dice nada del repo del pedido
limpia; rc=$(correEn "$JUG" "$AZ_PUBLICA")
[ "$rc" -eq 0 ] && ok "E2 un pedido de Azure desde un worktree del arnés no frena" || no "E2 frenó un pedido de Azure bien armado ($rc): $(head -c 200 "$TMP/err.txt")"
limpia; rc=$(correEn "$JUG" "cd /tmp/otro-repo && $AZ_PUBLICA")
[ "$rc" -eq 0 ] && ok "E2 …tampoco con un cd a otro repo en el mismo comando" || no "E2 frenó con el cd a otro repo ($rc): $(head -c 200 "$TMP/err.txt")"

# E3 — el prefijo viejo no rompe nada ni deja constancia de un salteo
limpia; rc=$(correEn "$JUG" "TYCON_PORTABLE_BY_HAND=1 $GH_AUTO")
[ "$rc" -eq 0 ] && ! grep -q "PORTABLE_A_MANO" "$ST/bypass.log" 2>/dev/null && ok "E3 un comando con el prefijo viejo pasa y no anota salteo" || no "E3 el prefijo viejo frenó o anotó un salteo ($rc)"

# E4 — lo que este freno sí mira sigue igual, parado en la misma carpeta
limpia; rc=$(correEn "$JUG" "gh pr merge 77 --squash --auto")
[ "$rc" -eq 2 ] && grep -q "aplasta los commits" "$TMP/err.txt" && ok "E4 un gh pr merge que aplasta sigue frenando" || no "E4 dejó pasar un merge que aplasta ($rc)"
limpia; rc=$(correEn "$JUG" "az repos pr update $ORG --id 6081 --draft false -o json")
[ "$rc" -eq 2 ] && grep -q "publica un borrador" "$TMP/err.txt" && ok "E4 publicar un borrador sin sus banderas sigue frenando" || no "E4 dejó pasar un borrador sin banderas ($rc)"

# ---------------------------------------------------------------- GhMerge_QueNoSeLee_Frena
# Lo que no se lee no está aprobado, también del lado de gh: otro intérprete, una opción que arma la terminal o un
# lector de comandos que se rompe.
# 🔴 mutación: el `gh pr merge` ilegible se juzga como uno legible (`const faltas = false ? … : faltasGh(seg)`)
rc=$(corre "bash -c \"gh pr merge 77 --squash\"")
[ "$rc" -eq 2 ] && grep -q "no se deja leer desde acá" "$TMP/err.txt" && ok "GhMerge_QueNoSeLee_Frena: un gh pr merge adentro de bash -c frena" || no "🔴 GhMerge_QueNoSeLee_Frena: el intérprete escondió el gh pr merge ($rc)"
# 🔴 mutación: la opción que arma la terminal no se anota como falta
rc=$(corre "gh pr merge 77 --merge \$OPC")
[ "$rc" -eq 2 ] && grep -q "lo reemplaza la terminal" "$TMP/err.txt" && ok "GhMerge_QueNoSeLee_Frena: una opción en una variable frena" || no "🔴 GhMerge_QueNoSeLee_Frena: dejó pasar la opción que arma la terminal ($rc)"
# 🔴 mutación: el lector de comandos de gh que tira un error devuelve null (como si se hubiera leído)
# Las dos rutas las lee node adentro de un texto (el archivo y NODE_OPTIONS): en la forma de node, `C:/…` en Windows.
# El módulo se suma a lo que ya traiga NODE_OPTIONS, sin pisarlo.
echo "require('$(native_path "$AQUI")/integrations/github/scripts/command-reader.js').comandosGh = () => { throw new Error('lector roto'); };" > "$TMP/gh-roto.js"
rc=$(NODE_OPTIONS="${NODE_OPTIONS:+${NODE_OPTIONS} }--require $(native_path "$TMP")/gh-roto.js" corre "gh pr merge 77 --merge --auto")
[ "$rc" -eq 2 ] && grep -q "no pude leer el comando" "$TMP/err.txt" && ok "GhMerge_QueNoSeLee_Frena: con el lector de gh roto, frena" || no "🔴 GhMerge_QueNoSeLee_Frena: con el lector de gh roto dejó pasar ($rc)"
rc=$(corre "gh pr merge 77 --merge --auto")
[ "$rc" -eq 0 ] && ok "GhMerge_QueNoSeLee_Frena: …y el mismo comando, con el lector sano, pasa" || no "GhMerge_QueNoSeLee_Frena: el comando sano frenó ($rc)"

# ---------------------------------------------------------------- 8.164-SinBorrarRama_Frena @story-8.164 @ac-1 (T1)
# 🔴 Sin `--delete-source-branch` explícito, la rama sobrevive al pedido: el 1/11 había 1.019 ramas ya entradas. `false`
# sólo vale desde una rama de larga vida (§9b.4 del paso de merge), que el freno tiene que poder VER en el comando.
limpia
AZM='az repos pr create --org https://x --project P --repository R --target-branch main --title t --auto-complete true --squash false'
for caso in \
  "frena|$AZM --source-branch story/x" \
  "frena|$AZM --source-branch story/x --delete-source-branch false" \
  "frena|$AZM --delete-source-branch false" \
  "pasa|$AZM --source-branch dev --delete-source-branch false" \
  "pasa|$AZM -s refs/heads/main --delete-source-branch false" \
  "pasa|$AZM --source-branch story/x --delete-source-branch true" \
  "frena|az repos pr update --id 5 --draft false --auto-complete true --squash false" \
  "pasa|az repos pr update --id 5 --draft false --auto-complete true --squash false --delete-source-branch false" \
  "pasa|az repos pr update --id 5 --auto-complete true --squash false" \
  "frena|$AZM --source-branch dev --delete-source-branch true" \
  "frena|$AZM -s refs/heads/main --delete-source-branch true" \
  "frena|$AZM -s DEV --delete-source-branch true" \
  "frena|$AZM -s Refs/Heads/Master --delete-source-branch true" \
  "frena|$AZM --delete-source-branch true" \
  "frena|$AZM -s dev --delete-source-branch" \
  "pasa|$AZM -s story/dev --delete-source-branch true" \
  "pasa|$AZM -s dev-fix --delete-source-branch true" \
  "pasa|$AZM -s feature/master --delete-source-branch true" \
  "frena|$AZM -s story/dev --delete-source-branch false" \
  "frena|$AZM -s story/x --delete-source-branch maybe" \
  "frena|$AZM -s story/x --delete-source-branch 2" \
  "frena|$AZM -s story/x --delete-source-branch=" \
  "pasa|$AZM --sour dev -s story/x --delete-source-branch true" \
  "frena|$AZM -s story/x --sour dev --delete-source-branch true" \
  "pasa|$AZM -s dev --delete-source-branch true --delete-source-branch false" \
  "frena|$AZM -s dev --delete-source-branch false --delete-source-branch true" \
  "frena|$AZM -sdev --delete-source-branch true" \
  "pasa|$AZM -sstory/x --delete-source-branch true" \
  "frena|$AZM -s=dev --delete-source-branch true" \
  "frena|$AZM --sour=dev --delete-source-branch true" \
  "pasa|$AZM --sour=story/x --delete-source-branch true" \
  "frena|$AZM -s story/x --delete-source-branch=true -s=main" \
  "pasa|az repos pr create --org https://x --project P --repository R -tdev --title t -s story/x" \
  "frena-otra|az repos pr create --org https://x --project P --repository R -tmain --title t -s story/x" \
  "frena-otra|az repos pr create --org https://x --project P --repository R -t story/y --target main --title t -s story/x" \
  "frena|$AZM -s \"\$BRANCH\" --delete-source-branch true" \
  "frena|$AZM -s \"\$(echo dev)\" --delete-source-branch true" \
  "frena|$AZM -s 'de*' --delete-source-branch true" \
  "frena|$AZM -s 'de?' --delete-source-branch true" \
  "frena|$AZM -s 'd[e]v' --delete-source-branch true" \
  "frena|$AZM -s @rama.txt --delete-source-branch true" \
  "frena|az repos pr create --org https://x --project P --repository R -t \"\$T\" --title t -s story/x --auto-complete true --squash false --delete-source-branch true" \
  "frena|$AZM -s story/x --delete-source-branch \"\$B\"" \
  "frena|az repos pr create --org https://x --project P --repository R --target-branch main --title t -s story/x --auto-complete \"\$A\" --squash false --delete-source-branch true" \
  "frena|az repos pr create --org https://x --project P --repository R --target-branch main --title t -s story/x --auto-complete true --squash \"\$Q\" --delete-source-branch true" \
  "frena|az repos pr update --id 5 --draft \"\$D\" --auto-complete true --squash false --delete-source-branch false" \
  "frena|az repos pr create --org https://x --project P --repository R --target-branch main --title \$T -s story/x --auto-complete true --squash false --delete-source-branch true" \
  "pasa|az repos pr create --org https://x --project P --repository R --target-branch main --title \"\$T\" -s story/x --auto-complete true --squash false --delete-source-branch true" \
  "pasa|az repos pr create --org https://x --project P --repository R --target-branch main --title=x\"\$T\" -s story/x --auto-complete true --squash false --delete-source-branch true" \
  "pasa|$AZM -s story/x --delete-source-branch true --description \"\$(cat x)\"" \
  "pasa|$AZM -s story/x --delete-source-branch true --description @desc.md" \
  "frena|az repos pr update --id 5 --draft false --auto-complete true --squash false --delete-source-branch true" \
  "frena|az repos pr update --id 5 --delete-source-branch true" \
  "frena|az repos pr update --id 5 --delete-source-branch" \
  "frena|az repos pr update --id 5 --draft false --auto-complete true --squash false --delete-source true" \
  "frena|$AZM -s dev --delete-source-branch false '--delete-source-branch' true" \
  "frena|$AZM -s story/x --delete-source-branch true '-s' dev" \
  "frena|$AZM -s story/x --delete-source-branch true \"--source-branch\" dev" \
  "frena|$AZM -s story/x --delete-source-branch false --draft true \$X" \
  "frena|az repos pr create --org https://x --project P --repository R --target-branch dev --title t \$X" \
  "frena|az repos pr update --id 5 \$X" \
  "frena|$AZM --source-branch={feat,dev} --delete-source-branch true" \
  "frena|$AZM -s{feature/x,dev} --delete-source-branch true" \
  "frena|$AZM -s story/{a..c} --delete-source-branch true" \
  "pasa|X=\$Y $AZM -s story/x --delete-source-branch true" \
  "frena|timeout -s KILL 60 $AZM --delete-source-branch true" \
  "pasa|timeout -s KILL 60 $AZM -s story/x --delete-source-branch true" \
  "pasa|$AZM -s story/x --delete-source-branch true --description 'arreglo {a,b} y \$HOME'" \
  "frena|$AZM -s{story/x,\"dev\"} --delete-source-branch true" \
  "frena|$AZM -s ' dev' --delete-source-branch true" \
  "frena|$AZM -s 'main ' --delete-source-branch true" \
  "frena|$AZM -s DEV --delete-source-branch true" \
  "frena|$AZM --delete-source-branch true -s story/x -s{\"a b\",dev}" \
  "frena|$AZM --delete-source-branch true -s story/x '-s dev'" \
  "frena|$AZM --delete-source-branch true -s story/x '--source-branch= main'" \
  "frena|$AZM --delete-source-branch true -s story/x \"\$F\" dev" \
  "frena|$AZM --delete-source-branch true -s story/x --draft \"\$F\" dev" \
  "frena|az repos pr update --id 5 \"\$F\" true" \
  "frena|$AZM -s story/x --delete-source-branch true \"-\$X\" dev" \
  "frena|az repos pr update --id 5 \"--delete-source-\$X\" true" \
  "frena|$AZM -s story/x --delete-source-branch true --open \"\$F\"" \
  "frena|$AZM -s story/x --delete-source-branch true --verbose \"\$F\"" \
  "frena|$AZM -s story/x --delete-source-branch true -tmain \"\$F\"" \
  "frena|$AZM -s story/x --delete-source-branch true --description \"\$F\" true" \
  "frena|$AZM -s story/x --delete-source-branch true --tit \"\$F\"" \
  "frena|$AZM --delete-source-branch true -s{x,\\ dev}" \
  "frena|$AZM --delete-source-branch true -s \"\"" \
  "frena|$AZM --delete-source-branch true --source-branch=" \
  "frena|$AZM --delete-source-branch true -s '  '" \
  "frena|$AZM --delete-source-branch true -s ''" \
  "frena|$AZM --delete-source-branch true -s ' '" \
  "frena|'az' repos pr create -t main --title x --auto-complete true --squash false -s dev --delete-source-branch true" \
  "frena|\"az\" repos pr create -t main --title x --auto-complete true --squash false -s dev --delete-source-branch true" \
  "frena|az 'repos' pr create -t main --title x --auto-complete true --squash false -s dev --delete-source-branch true" \
  "frena|az repos \"pr\" create -t main --title x --auto-complete true --squash false -s dev --delete-source-branch true" \
  "frena|az repos pr 'create' -t main --title x --auto-complete true --squash false -s dev --delete-source-branch true" \
  "frena|az re\"pos\" pr create -t main --title x --auto-complete true --squash false -s dev --delete-source-branch true" \
  "frena|az repos pr \"update\" --id 5 --delete-source-branch true" \
  "pasa|echo 'az repos pr create -t main -s dev --delete-source-branch true'" \
  "frena|az re\\pos pr create -t main --title x --auto-complete true --squash false -s dev --delete-source-branch true" \
  "frena|az repos pr cr\\eate -t main --title x --auto-complete true --squash false -s dev --delete-source-branch true" \
  "frena|$AZM -s dev --delete-source-branch false {--delete-source-branch,true,--title,\"x\\\"y\"}" \
  "frena|$AZM -s dev --delete-source-branch false --description x \\> \"\$F\" true" \
  "frena|$AZM -s story/x --delete-source-branch true -d \"\$(cat cuerpo.md)\" \"\$F\"" \
  "frena|$AZM -s story/x --delete-source-branch true --description \"\$(echo -sdev)\"" \
  "frena|$AZM -s story/x --delete-source-branch true -d \"\$(cat cuerpo.md)\"" \
  "pasa|$AZM -s story/x --delete-source-branch true 2> \"\$LOG\"" \
  "pasa|$AZM -s story/x --delete-source-branch true > \"\$OUT\"" \
  "pasa|$AZM -s story/x --delete-source-branch true >> \"\$OUT\" 2>&1" \
  "pasa|$AZM -s story/x --delete-source-branch true --merge-commit-message \"\$M\"" \
  "pasa|$AZM -s story/x --delete-source-branch true -o \"\$O\"" \
  "pasa|$AZM -s story/x --delete-source-branch true --title \"\$T\"" \
  "pasa|$AZM -s story/x --delete-source-branch true --title 'usá -s dev'"; do
  esperado="${caso%%|*}"; cmd="${caso#*|}"
  rc=$(corre "$cmd")
  falta=$(node -e 'const az=require(process.argv[1]); const s=az.segmentos(process.argv[2])[0]; process.stdout.write(String(az.faltasDe(s).faltas.length > 0))' "$AQUI/integrations/azure-devops/scripts/command-reader.js" "$cmd" 2>/dev/null)
  # Un «frena» tiene que frenar por la regla de esta historia (la tercera bandera, lo que no se lee o una expansión
  # partida), no por otra falta cualquiera. `frena-otra` es un caso que frena por las dos banderas de antes.
  texto=$(node -e 'const az=require(process.argv[1]); process.stdout.write(az.faltasDe(az.segmentos(process.argv[2])[0]).faltas.join(" | "))' "$AQUI/integrations/azure-devops/scripts/command-reader.js" "$cmd" 2>/dev/null)
  if [ "$esperado" = frena ]; then
    [ "$rc" -eq 2 ] && [ "$falta" = true ] && echo "$texto" | grep -E -- 'delete-source-branch|no puedo leer|fuera de comillas' >/dev/null \
      && ok "8.164-SinBorrarRama_Frena frena por la regla nueva y faltasDe coincide: $cmd" || no "8.164-SinBorrarRama_Frena dejó pasar o frenó por otra cosa ($rc, faltasDe=$falta, «${texto}»): $cmd"
  elif [ "$esperado" = frena-otra ]; then
    [ "$rc" -eq 2 ] && [ "$falta" = true ] \
      && ok "8.164-SinBorrarRama_Frena frena y faltasDe coincide: $cmd" || no "8.164-SinBorrarRama_Frena dejó pasar ($rc, faltasDe=$falta): $cmd"
  else
    [ "$rc" -eq 0 ] && [ "$falta" = false ] \
      && ok "8.164-SinBorrarRama_Frena pasa y faltasDe coincide: $cmd" || no "8.164-SinBorrarRama_Frena frenó un pedido bien armado ($rc, faltasDe=$falta): $cmd"
  fi
done
corre "$AZM --source-branch story/x" >/dev/null
grep -q -- "--auto-complete true --squash false --delete-source-branch" "$TMP/err.txt" \
  && ok "8.164-SinBorrarRama_Frena el mensaje trae el comando con las tres banderas" || no "8.164-SinBorrarRama_Frena el mensaje no trae las tres banderas juntas"
# Un `update` no dice la rama: la falta pide `false` (o el skill, o el escape) y no recomienda `true`, que también frena.
for cmd in "az repos pr update --id 5 --draft false --auto-complete true --squash false" \
           "az repos pr update --id 5 --draft false --auto-complete true --squash false --delete-source-branch true"; do
  texto=$(node -e 'const az=require(process.argv[1]); process.stdout.write(az.faltasDe(az.segmentos(process.argv[2])[0]).faltas.join(" | "))' "$AQUI/integrations/azure-devops/scripts/command-reader.js" "$cmd" 2>/dev/null)
  echo "$texto" | grep -- '--delete-source-branch false' >/dev/null && ! echo "$texto" | grep 'Va en `true`' >/dev/null \
    && ok "8.164-SinBorrarRama_Frena la falta de un update pide false y no recomienda true: ${cmd:26:60}" \
    || no "8.164-SinBorrarRama_Frena la falta de un update no pide false o recomienda true («${texto}»): ${cmd:26:60}"
done
# Lo que no se puede leer se nombra: el aviso dice cuál valor no pudo leer.
corre "$AZM -s \"\$BRANCH\" --delete-source-branch true" >/dev/null
grep -q 'no puedo leer' "$TMP/err.txt" && grep -q -- '\$BRANCH' "$TMP/err.txt" \
  && ok "8.164-SinBorrarRama_Frena un origen ilegible se nombra en el aviso" || no "8.164-SinBorrarRama_Frena el aviso no nombra el valor ilegible: $(head -c 300 "$TMP/err.txt")"
rm -f "$HOME/.claude/.tycon-pipeline/bypass.log"
rc=$(corre "TYCON_PR_BY_HAND=1 $AZM --source-branch story/x")
[ "$rc" -eq 0 ] && grep -q "PR_A_MANO" "$HOME/.claude/.tycon-pipeline/bypass.log" 2>/dev/null \
  && ok "8.164-SinBorrarRama_Frena el escape lo saltea y queda registrado" || no "8.164-SinBorrarRama_Frena el escape no pasó o no dejó constancia ($rc)"
# La lista de larga vida del freno es la del paso de merge, la única declarada (§9b.4).
PASO="$AQUI/skills/tycon-merge-to-main/steps/step-09b-create-change-request.md"
del_paso=$(grep -m1 'Declaradas acá' "$PASO" | grep -o '`[a-z]*`' | tr -d '`' | sort | tr '\n' ' ')
del_freno=$(node -e 'process.stdout.write(require(process.argv[1]).RAMAS_DE_LARGA_VIDA.slice().sort().join(" ") + " ")' "$AQUI/integrations/azure-devops/scripts/command-reader.js" 2>/dev/null)
[ -n "$del_freno" ] && [ "$(echo "$del_paso" | tr -s ' ')" = "$(echo "$del_freno" | tr -s ' ')" ] \
  && ok "8.164-SinBorrarRama_Frena la lista de larga vida del freno es la de §9b.4 ($del_freno)" || no "8.164-SinBorrarRama_Frena las listas difieren: paso «${del_paso}» · freno «${del_freno}»"

# ---------------------------------------------------------------- 8.225 (b): el pedido por otro camino
# El pedido dentro de una sustitución de comandos, por una tubería o un heredoc a un shell, con el programa en una
# variable, como `python -m azure.cli`, o con la rama agregada al correr: se juzga igual que suelto, o frena con «no
# puedo leer». Nunca pasa sin mirarlo.
BORRA_DEV="az repos pr create --organization https://dev.azure.com/org-del-equipo --project Ceibo --repository CeiboBackend --source-branch dev --target-branch main --title t --auto-complete true --squash false --delete-source-branch true"
rc=$(corre "$BORRA_DEV")
[ "$rc" -eq 2 ] && ok "8.225-Sustitucion_PedidoAdentro_SeJuzga el create que borra dev, suelto, frena (la referencia)" || no "8.225 el create que borra dev suelto no frenó ($rc)"
for envuelto in "VAR=\"\$($BORRA_DEV)\"" "echo \"\$($BORRA_DEV)\"" "VAR=\`$BORRA_DEV\`"; do
  rc=$(corre "$envuelto")
  [ "$rc" -eq 2 ] && ok "8.225-Sustitucion_PedidoAdentro_SeJuzga «${envuelto:0:20}…» frena" || no "8.225-Sustitucion_PedidoAdentro_SeJuzga «${envuelto:0:60}» pasó ($rc)"
done
for partido in "${BORRA_DEV/--source-branch dev/--source-branch \$(echo dev)}" "${BORRA_DEV/--source-branch dev/\$(echo --source-branch) dev}" "${BORRA_DEV/--source-branch dev/--source-branch \`echo dev\`}"; do
  rc=$(corre "$partido")
  [ "$rc" -eq 2 ] && ok "8.225-Sustitucion_PedidoAdentro_SeJuzga una sustitución sin comillas dentro del pedido frena" || no "8.225-Sustitucion_PedidoAdentro_SeJuzga «${partido:0:80}…» pasó ($rc)"
done
rc=$(corre "VAR=\"\$($BIEN)\"")
[ "$rc" -eq 0 ] && ok "8.225-Sustitucion_PedidoAdentro_SeJuzga un create bien armado dentro de \"\$(…)\" pasa" || no "8.225-Sustitucion_PedidoAdentro_SeJuzga frenó el bien armado dentro de \$(…) ($rc): $(head -c 200 "$TMP/err.txt")"
for camino in "echo '$BORRA_DEV' | bash" "bash <<'EOF'
$BORRA_DEV
EOF" "\$AZ ${BORRA_DEV#az }" "\"\$AZ\" ${BORRA_DEV#az }" "python -m azure.cli ${BORRA_DEV#az }" "echo dev | xargs ${BORRA_DEV/--source-branch dev/--source-branch}" "find . -name x -exec ${BORRA_DEV/--source-branch dev/--source-branch \{\}} \\;"; do
  rc=$(corre "$camino")
  [ "$rc" -eq 2 ] && ok "8.225-OtroCamino_NoPasaSinMirar «${camino:0:24}…» frena" || no "8.225-OtroCamino_NoPasaSinMirar «${camino:0:80}» pasó ($rc)"
done

# de la revisión corta: una sustitución sin comillas como valor de una bandera, el programa o el verbo armados al correr,
# y el lanzador de python de Windows
AZSIN="${BIEN#az }"
for camino in "$BIEN --description \$(echo --squash true)" "$BIEN --title \`echo x --auto-complete false\`" \
  "\$(which az) $AZSIN" "\"\$(command -v az)\" $AZSIN" "az repos pr \$(echo create) ${BIEN#az repos pr create }" \
  "az repos \$X create ${BIEN#az repos pr create }" "py -m azure.cli $AZSIN" "py -3 -m azure.cli $AZSIN"; do
  rc=$(corre "$camino")
  [ "$rc" -eq 2 ] && ok "8.225-OtroCamino_NoPasaSinMirar «${camino:0:24}…» frena" || no "8.225-OtroCamino_NoPasaSinMirar «${camino:0:90}» pasó ($rc)"
done
rc=$(corre "$BIEN --description \"\$(cat /tmp/pr-body.md)\"")
[ "$rc" -eq 0 ] && ok "8.225-OtroCamino_NoPasaSinMirar la descripción entre comillas sigue pasando" || no "8.225 frenó --description \"\$(…)\" ($rc)"
rc=$(corre "X=\`$BIEN\`")
[ "$rc" -eq 0 ] && ok "8.225-OtroCamino_NoPasaSinMirar un pedido bien armado entre comillas invertidas sigue pasando" || no "8.225 frenó un pedido bien armado entre comillas invertidas ($rc)"

# ---------------------------------------------------------------- U1c: lo que corre adentro lo dice el lector común
# Las órdenes que corren adentro del comando las dice leerComando (scripts/lib/shell-parse.js). Antes las leía el freno
# de escrituras, que no seguía un pedido escrito a un archivo y corrido después: pasaba sin mirar.
for escrito in "printf '%s' \"$BORRA_DEV\" > /tmp/u1c-pr.sh && bash /tmp/u1c-pr.sh" "cat > /tmp/u1c-pr.sh <<'EOF'
$BORRA_DEV
EOF
mv /tmp/u1c-pr.sh /tmp/u1c-pr2.sh && sh /tmp/u1c-pr2.sh"; do
  rc=$(corre "$escrito")
  [ "$rc" -eq 2 ] && ok "U1c-EscritoYCorrido_SeJuzga «${escrito:0:24}…» frena" || no "U1c-EscritoYCorrido_SeJuzga «${escrito:0:90}» pasó ($rc)"
done
rc=$(corre "printf '%s' \"$BIEN\" > /tmp/u1c-pr.sh && bash /tmp/u1c-pr.sh")
[ "$rc" -eq 0 ] && ok "U1c-EscritoYCorrido_SeJuzga un pedido bien armado escrito y corrido pasa" || no "U1c-EscritoYCorrido_SeJuzga frenó el bien armado escrito y corrido ($rc): $(head -c 200 "$TMP/err.txt")"
rc=$(corre "cat > /tmp/u1c-notas.md <<'EOF'
$BORRA_DEV
EOF")
[ "$rc" -eq 0 ] && ok "U1c-EscritoYCorrido_SeJuzga el mismo pedido escrito a un archivo que nadie corre sigue pasando" || no "U1c frenó un heredoc que sólo escribe ($rc)"
# de Fable: un heredoc sin comillas corre su `$(…)`; el prefijo delante de `xargs`, `find -exec` o `env -S` no llega a
# la orden de adentro (el de hoy la frena igual); y un `flock -c` sigue como hoy
rc=$(corre "cat <<EOF
\$($BORRA_DEV)
EOF")
[ "$rc" -eq 2 ] && ok "U1c-HeredocConSustitucion_Frena el \$(…) de un heredoc sin comillas se juzga" || no "U1c-HeredocConSustitucion_Frena pasó ($rc)"
for prefijo in "TYCON_PR_BY_HAND=1 find . -maxdepth 0 -exec az repos pr update --id 5 --auto-complete false \\;" "echo 5 | TYCON_PR_BY_HAND=1 xargs gh pr merge --squash" "TYCON_PR_BY_HAND=1 env -S \"gh pr merge 5 --squash\""; do
  rc=$(corre "$prefijo")
  [ "$rc" -eq 2 ] && ok "U1c-PrefijoDelanteDelLanzador_Frena «${prefijo:0:30}…»" || no "U1c-PrefijoDelanteDelLanzador_Frena «${prefijo:0:80}» pasó ($rc)"
done
rc=$(corre "flock /tmp/u1c.lock -c '$BIEN'")
[ "$rc" -eq 0 ] && ok "U1c-Flock_BienArmadoPasa un flock -c con un pedido bien armado pasa" || no "U1c-Flock_BienArmadoPasa frenó ($rc): $(head -c 200 "$TMP/err.txt")"
# lo que corre por `ssh`, `trap`, `watch` o `flock -c` adentro de un texto se juzga (hoy pasaba sin mirar): frena nuevo,
# con razón. Con el prefijo delante del envoltorio frena igual, como delante de `xargs`; a mano, el prefijo va adentro
for frena in "ssh h '$BORRA_DEV'" "ssh h \"bash -c '$BORRA_DEV'\"" "trap '$BORRA_DEV' EXIT" "watch -n 5 '$BORRA_DEV'" "sudo flock /tmp/u1c.lock -c '$BORRA_DEV'" "TYCON_PR_BY_HAND=1 ssh h '$BORRA_DEV'"; do
  rc=$(corre "$frena")
  [ "$rc" -eq 2 ] && ok "U1c-AdentroDeUnTexto_Frena «${frena:0:30}…»" || no "U1c-AdentroDeUnTexto_Frena «${frena:0:90}» pasó ($rc)"
done
rc=$(corre "ssh h 'TYCON_PR_BY_HAND=1 $BORRA_DEV'")
[ "$rc" -eq 0 ] && ok "U1c-AdentroDeUnTexto_A_Mano el prefijo adentro del texto de ssh vale" || no "U1c-AdentroDeUnTexto_A_Mano frenó ($rc): $(head -c 200 "$TMP/err.txt")"
# de Fable (segunda y tercera vuelta): `su -c` sí se sigue; un `az` escrito suelto o un nombre con comillas no es el
# programa a la vista; dos tramos que se parecen no se juntan; una orden local junto a un `ssh` o un `trap` se juzga
for frena in "su bob -c '$BORRA_DEV'" "env -u az -S '$BORRA_DEV'" "env -u az -S'$BORRA_DEV'" "env -S '$BORRA_DEV' az" "\"env\" -S '$BORRA_DEV'" "\\env -S '$BORRA_DEV'" "TYCON_PR_BY_HAND=1 \"find\" . -maxdepth 0 -exec $BORRA_DEV \;" "$BIEN \$(echo --squash true); $BIEN" "bash <<'EOF'
ssh h 'true'
$BORRA_DEV
EOF" "bash -c \"trap 'true' EXIT; $BORRA_DEV\"" "sh -c '$BORRA_DEV' flock"; do
  rc=$(corre "$frena")
  [ "$rc" -eq 2 ] && ok "U1c-ComoHoy_Frena «${frena:0:30}…»" || no "U1c-ComoHoy_Frena «${frena:0:90}» pasó ($rc)"
done
# el prefijo vale aunque una variable dé dos palabras; con el programa a la vista detrás de `watch`, alcanza con el
# comando escrito; lo que `xargs` lee de la entrada es texto
for pasa in "sh <<'EOF'
F=\"--description a\"
TYCON_PR_BY_HAND=1 $BORRA_DEV \$F
EOF" "TYCON_PR_BY_HAND=1 watch $BORRA_DEV" "echo '$BORRA_DEV' | xargs echo" "echo '$BORRA_DEV' | xargs cat" "echo '$BORRA_DEV' | xargs tee /tmp/u1c.txt"; do
  rc=$(corre "$pasa")
  [ "$rc" -eq 0 ] && ok "U1c-ComoHoy_Pasa «${pasa:0:30}…»" || no "U1c-ComoHoy_Pasa «${pasa:0:90}» frenó ($rc): $(head -c 200 "$TMP/err.txt")"
done
# un texto que corre con una variable que no se sabe: el lector común no da la orden, y el freno suma lo que lee el
# de hoy (se va con T-998). El mismo texto que sólo se muestra o se guarda no es una orden
for frena in "echo \"$BORRA_DEV \$T\" | sh" "env -S \"$BORRA_DEV \$T\"" "echo '$BORRA_DEV '\"\$T\" | sh" \
             "echo '$BORRA_DEV' | bash /dev/stdin" "ash -c '$BORRA_DEV'" "mksh -c '$BORRA_DEV'"; do
  rc=$(corre "$frena")
  [ "$rc" -eq 2 ] && ok "U1c-TextoConVariable_Frena «${frena:0:30}…»" || no "U1c-TextoConVariable_Frena «${frena:0:90}» pasó ($rc)"
done
for pasa in "echo \"$BORRA_DEV \$T\"" "echo \"$BORRA_DEV \$T\" > $TMP/nota.txt" "echo \"$BORRA_DEV \$T\"; \$X" "git commit -m \"$BORRA_DEV \$T\"; curl -s x | sh"; do
  rc=$(corre "$pasa")
  [ "$rc" -eq 0 ] && ok "U1c-TextoConVariable_Pasa «${pasa:0:30}…»" || no "U1c-TextoConVariable_Pasa «${pasa:0:90}» frenó ($rc): $(head -c 200 "$TMP/err.txt")"
done
# mejora: la entrada de un shell armada con <<< o con una variable que se sabe corre, y el freno de hoy no la miraba
for frena in "cat <<< '$BORRA_DEV' | sh" "X='$BORRA_DEV'; echo \"\$X\" | sh"; do
  rc=$(corre "$frena")
  [ "$rc" -eq 2 ] && ok "U1c-Mejora_Frena «${frena:0:30}…»" || no "U1c-Mejora_Frena «${frena:0:90}» pasó ($rc)"
done

# ---------------------------------------------------------------- T-564: el repo que entra sólo con el sí del dueño
# El repo de mantenimiento del perfil instalado (team-repos.json → maintainers), o uno que lo declara en su
# .tycon/advisors.yaml (merge.owner_approval: true), entra sólo con el sí del dueño. Ahí el freno ofrecía «agregá
# --auto-complete true» y el pedido se completó solo, sin el voto (privado 7545 y 7341, diciembre). Ahora ofrece sólo el
# borrador y frena el create con --auto-complete true, también con el prefijo. Un laboratorio: el freno copiado a un
# arnés con su team-repos.json, que lee el perfil del arnés que corre, nunca el del repo.
LAB="$TMP/arnes"; mkdir -p "$LAB/scripts/hooks"
cp "$HOOK" "$LAB/scripts/hooks/"
for d in lib setup; do ln -s "$AQUI/scripts/$d" "$LAB/scripts/$d"; done
ln -s "$AQUI/skills" "$LAB/skills"; ln -s "$AQUI/integrations" "$LAB/integrations"
cat >"$LAB/team-repos.json" <<'EOF'
{ "version": 1, "maintainers": { "platform": "azure", "org": "org-del-equipo", "project": "Mantenimiento", "repo": "arnes-privado" } }
EOF
correLab(){ # <comando> [carpeta]
  node -e 'const e={tool_input:{command:process.argv[1]}};if(process.argv[2])e.cwd=process.argv[2];process.stdout.write(JSON.stringify(e))' "$1" "${2:-}" \
    | node "$LAB/scripts/hooks/pr-auto-complete-guard.js" >"$TMP/out.txt" 2>"$TMP/err.txt"
  echo $?
}
PRIV='az repos pr create --organization https://dev.azure.com/org-del-equipo --project Mantenimiento --repository arnes-privado --source-branch wt/historia-9-3 --target-branch main --title t'
CIERRE='--auto-complete true --squash false --delete-source-branch true'
rc=$(correLab "$PRIV $CIERRE")
[ "$rc" -eq 2 ] && ok "T564-Privado_CreateConAutoComplete_Frena el create del 7545 (con las tres banderas) frena en el repo de mantenimiento" || no "T564-Privado_CreateConAutoComplete_Frena pasó ($rc)"
grep -q "sí del dueño" "$TMP/err.txt" && grep -q -- "--draft true" "$TMP/err.txt" && ok "T564-Privado_CreateConAutoComplete_Frena …y dice por qué y el borrador" || no "T564-Privado_CreateConAutoComplete_Frena no dijo el sí del dueño ni el borrador: $(head -c 300 "$TMP/err.txt")"
rc=$(correLab "$PRIV")
[ "$rc" -eq 2 ] && ok "T564-Privado_SinBanderas_OfreceSoloBorrador sin auto-complete ni borrador sigue frenando" || no "T564-Privado_SinBanderas_OfreceSoloBorrador pasó ($rc)"
grep -q -- "--draft true" "$TMP/err.txt" && ! grep -q -- "--source-branch <rama> --auto-complete true" "$TMP/err.txt" && ! grep -q "tycon-merge-to-main" "$TMP/err.txt" \
  && ok "T564-Privado_SinBanderas_OfreceSoloBorrador …y ofrece sólo el borrador: ni las banderas ni el skill" || no "T564-Privado_SinBanderas_OfreceSoloBorrador ofreció otra salida: $(head -c 400 "$TMP/err.txt")"
rc=$(correLab "$PRIV --draft true")
[ "$rc" -eq 0 ] && ok "T564-Privado_Borrador_Pasa el borrador sin auto-complete pasa" || no "T564-Privado_Borrador_Pasa frenó el borrador ($rc)"
grep -q "sí del dueño" "$TMP/err.txt" && ok "T564-Privado_Borrador_Pasa …y recuerda que se publica con el sí del dueño" || no "T564-Privado_Borrador_Pasa no lo recordó: $(head -c 300 "$TMP/err.txt")"
rc=$(correLab "$PRIV --draft true --auto-complete true")
[ "$rc" -eq 2 ] && ok "T564-Privado_BorradorConAutoComplete_Frena un borrador que ya trae --auto-complete true frena" || no "T564-Privado_BorradorConAutoComplete_Frena pasó ($rc)"
rc=$(correLab "TYCON_PR_BY_HAND=1 $PRIV $CIERRE")
[ "$rc" -eq 2 ] && ok "T564-Privado_ConPrefijo_Frena el prefijo no reemplaza el sí del dueño" || no "T564-Privado_ConPrefijo_Frena el prefijo lo dejó pasar ($rc)"
rc=$(correLab "${PRIV/--repository arnes-privado/-r ARNES-PRIVADO} $CIERRE")
[ "$rc" -eq 2 ] && ok "T564-Privado_RepoCorto_Frena -r y otras mayúsculas también" || no "T564-Privado_RepoCorto_Frena pasó ($rc)"
REPO_PRIV="$TMP/clon-privado"; git init -q "$REPO_PRIV"; git -C "$REPO_PRIV" remote add origin https://org-del-equipo@dev.azure.com/org-del-equipo/Mantenimiento/_git/arnes-privado
rc=$(correLab "az repos pr create --source-branch wt/x --target-branch main --title t $CIERRE" "$REPO_PRIV")
[ "$rc" -eq 2 ] && ok "T564-Privado_PorLaCarpeta_Frena sin --repository, el repo de la carpeta es el privado: frena" || no "T564-Privado_PorLaCarpeta_Frena pasó ($rc)"
REPO_MARCA="$TMP/clon-marcado"; git init -q "$REPO_MARCA"; git -C "$REPO_MARCA" remote add origin https://dev.azure.com/org-del-equipo/Ceibo/_git/CeiboBackend
mkdir -p "$REPO_MARCA/.tycon"; printf 'merge:\n  mode: pr\n  owner_approval: true\n' >"$REPO_MARCA/.tycon/advisors.yaml"
rc=$(correLab "az repos pr create --source-branch wt/x --target-branch main --title t $CIERRE" "$REPO_MARCA")
[ "$rc" -eq 2 ] && ok "T564-Marcado_CreateConAutoComplete_Frena un repo que declara merge.owner_approval: true también" || no "T564-Marcado_CreateConAutoComplete_Frena pasó ($rc)"
rc=$(correLab "$BIEN")
[ "$rc" -eq 0 ] && ok "T564-OtroRepo_BienArmado_Pasa en otro repo el pedido bien armado sigue pasando" || no "T564-OtroRepo_BienArmado_Pasa lo frenó ($rc): $(head -c 300 "$TMP/err.txt")"
rc=$(correLab "az repos pr create --source-branch wt/x --target-branch main --title t $CIERRE" "$TMP")
[ "$rc" -eq 0 ] && ok "T564-OtroRepo_CarpetaSinRepo_Pasa fuera de un repo, el pedido bien armado pasa" || no "T564-OtroRepo_CarpetaSinRepo_Pasa lo frenó ($rc)"

# T-1024 — ningún cartel le enseña al agente la salida puntual: la decide la persona y la explica la guía. Lo que decide
# el freno no cambia (cada uno sigue frenando); el prefijo usado sigue dejando su constancia, que sí lo nombra.
cartel_sin_salida(){ # <nombre> <rc>
  [ "$2" -eq 2 ] && ! grep -q "TYCON_PR_BY_HAND" "$TMP/err.txt" && grep -q "Saltear este freno" "$TMP/err.txt" \
    && ok "$1" || no "$1 rc=$2: $(head -c 400 "$TMP/err.txt")"
}
rc=$(corre "$BASE"); cartel_sin_salida "T1024-CartelCreate_NoNombraLaSalida" "$rc"
rc=$(corre "az repos pr update $ORG --id 5003 --auto-complete false"); cartel_sin_salida "T1024-CartelRetener_NoNombraLaSalida" "$rc"
grep -q "decíselo a la persona" "$TMP/err.txt" && ok "T1024-CartelRetener_SeLoPideALaPersona" || no "T1024-CartelRetener_SeLoPideALaPersona: $(head -c 300 "$TMP/err.txt")"
rc=$(correEn "$JUG" "gh pr merge 77 --squash --auto"); cartel_sin_salida "T1024-CartelGhMerge_NoNombraLaSalida" "$rc"
rc=$(correLab "$PRIV $CIERRE"); cartel_sin_salida "T1024-CartelSiDelDueno_NoNombraLaSalida" "$rc"
rc=$(corre "$BASE")
grep -q "Los salteos de los otros frenos" "$TMP/err.txt" && ok "T1024-Cartel_SenalaLaGuia" || no "T1024-Cartel_SenalaLaGuia: $(head -c 300 "$TMP/err.txt")"
rc=$(corre "TYCON_PR_BY_HAND=1 $BASE")
[ "$rc" -eq 0 ] && grep -q "TYCON_PR_BY_HAND=1: dejo armar" "$TMP/err.txt" && ok "T1024-PrefijoUsado_SigueValiendoConSuConstancia" || no "T1024-PrefijoUsado_SigueValiendoConSuConstancia rc=$rc"

# T-1858 — la suite nunca llega al az de la máquina: el freno pregunta por TYCON_ADO_CMD, y acá un espía toma su lugar.
# Si el freno dejara de usar esa variable, este caso queda rojo: las demás lecturas volverían a ir al az instalado.
printf '%s\n' "require('fs').writeFileSync(process.env.AZ_SPY_FILE, process.argv.slice(2).join(' ')); process.exit(1);" >"$TMP/az-espia.js"
rc=$(AZ_SPY_FILE="$TMP/espia.txt" TYCON_ADO_CMD="$TMP/az-espia.js" corre "az repos pr update --id 5003 $ORG --auto-complete true --squash false --delete-source-branch true")
grep -q "5003" "$TMP/espia.txt" 2>/dev/null && ok "T1858-SinAzReal_LaLecturaVaAlDobleDeLaPrueba" || no "T1858-SinAzReal_LaLecturaVaAlDobleDeLaPrueba: el freno no le preguntó al doble (rc=$rc): $(head -c 300 "$TMP/err.txt")"

echo "─────────────"
[ "$fallos" -eq 0 ] && { echo "✅ pr-sin-auto-complete: todo verde ($casos casos)"; exit 0; } || { echo "❌ pr-sin-auto-complete: $fallos falla(s) de $casos"; exit 1; }
