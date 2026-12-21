#!/usr/bin/env bash
# Prueba de pr-one-per-repo-guard.js — el freno que impide abrir un SEGUNDO pull request en un repo que ya
# tiene uno abierto.
#
# 🔴 La cola de Azure se puede llenar por la misma causa, con dos variantes:
# empujar de a poco a la misma rama, y abrir una tanda de pull
# requests y después OTRA sobre los mismos repos. Prometer no repetirlo no alcanza: se
# repite por la otra puerta. Una regla que hay que recordar no es un control.
#
# Sin red: un `az` de mentira en PATH contesta lo que cada caso pide.
set -uo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOOK="$AQUI/scripts/hooks/pr-one-per-repo-guard.js"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
# HOME de la prueba para toda la suite: el freno deja su constancia en frenos.jsonl.
source "$AQUI/scripts/tests/lib/fake-home.sh"
fake_home_create "$TMP/casa" || exit 1
fallos=0; casos=0
ok(){ casos=$((casos+1)); echo "✅ pr-uno: $1"; }
no(){ casos=$((casos+1)); echo "❌ pr-uno: $1"; fallos=$((fallos+1)); }

mkdir -p "$TMP/bin"
cat > "$TMP/bin/az" <<'AZ'
#!/usr/bin/env bash
# dos respuestas: la lista de pull requests, y el estado de la politica de cada uno. Como el az de verdad, rechaza una
# organizacion que no es una direccion
case " $* " in *" --org http"*) ;; *" --org "*) echo "--organization must be specified" >&2; exit 1;; esac
[ -n "${AZ_REPO_LIBRE:-}" ] && case " $* " in *" list "*" --repository ${AZ_REPO_LIBRE} "*) echo "[]"; exit 0;; esac
for a in "$@"; do [ "$a" = "policy" ] && [ -n "${AZ_POLICY_FALLA:-}" ] && exit 1; [ "$a" = "policy" ] && { [ -f "$AZ_POLICY" ] && cat "$AZ_POLICY"; exit "${AZ_EXIT:-0}"; }; done
[ -f "$AZ_SALIDA" ] && cat "$AZ_SALIDA"
exit "${AZ_EXIT:-0}"
AZ
chmod +x "$TMP/bin/az"
# Windows: Node no lanza un guion sin extensión; el doble lleva su lanzador .exe (scripts/tests/lib/fake-tool.js)
node "$AQUI/scripts/tests/lib/fake-tool.js" shim "$TMP/bin/az" || exit 1

export TYCON_PR_ONE_PER_REPO=1   # el freno esta APAGADO por default: el banco lo enciende
corre(){ # <comando> ; usa AZ_SALIDA y AZ_EXIT del entorno
  printf '{"tool_input":{"command":%s}}' "$(printf '%s' "$1" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')" \
    | PATH="$TMP/bin:$PATH" node "$HOOK" >"$TMP/out.txt" 2>"$TMP/err.txt"   # HOME de la prueba: fake_home_create (7.16)
  echo $?
}
CREAR='az repos pr create --org https://x --project Totora --repository FrontEnd --source-branch ci/nueva --target-branch main --title t'

# ---------------------------------------------------------------- 1. 🔴 otro pull request construyendo en el mismo repo
echo '[{"pullRequestId":2845,"title":"la amnistia","sourceRefName":"refs/heads/ci/otra"}]' > "$TMP/pr.json"
echo '[{"configuration":{"type":{"displayName":"Build"}},"status":"running"}]' > "$TMP/corriendo.json"
echo '[{"configuration":{"type":{"displayName":"Build"}},"status":"approved"}]' > "$TMP/terminada.json"
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$CREAR")
[ "$rc" -eq 2 ] && ok "🔴 con otro pull request CONSTRUYENDO en el mismo repo, BLOQUEA (exit 2)" || no "🔴 dejó abrir el segundo ($rc)"
grep -q "2845" "$TMP/err.txt" && ok "…y dice CUÁL está abierto, para poder sumarle el cambio" || no "no nombró el pull request abierto"
grep -q "Esperá a que esa construcción termine" "$TMP/err.txt" && ok "…y dice qué hacer en vez de sólo prohibir" || no "no dijo la salida"

# ---------------------------------------------------------------- 1b. un pedido de GitHub y uno de Azure en la misma línea
# Los pedidos de GitHub los mira la capa de plataforma (lo prueba platform-change-request.test.js). Acá, sin sesión de
# gh, el de GitHub no se puede mirar: pasa y lo dice; y si la misma línea trae además uno de Azure, ése se sigue frenando.
GH='gh pr create --repo acme/widgets --base main --head feat/x --title t --body b'
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$GH")
{ [ "$rc" -eq 0 ] && grep -q "NO verifiqué" "$TMP/err.txt"; } && ok "un pedido de GitHub que no se puede mirar pasa y dice que no verificó" || no "🔴 el pedido de GitHub sin mirar no lo dijo ($rc): $(head -c 200 "$TMP/err.txt")"
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$GH && $CREAR")
{ [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt"; } && ok "🔴 con un pedido de GitHub en la misma línea, el de Azure se sigue frenando" || no "🔴 el gh de adelante tapó el pedido de Azure ($rc)"

# ---------------------------------------------------------------- 1b2. el comando crudo de otro conector (fila 189c)
# El freno miraba sólo los comandos de GitHub y de Azure: un `glab mr create` pasaba sin que nadie mirara. Ahora mira el
# comando que crea un pedido de cualquier conector (sus `changeRequestCommands`), con la capa de plataforma. Sin sesión
# de la plataforma no se puede mirar: pasa, lo dice y nombra el repo; y no tapa el de Azure de la misma línea.
GL='glab mr create -R acme/grupo/widgets --source-branch feat/x --target-branch main --title t'
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$GL")
{ [ "$rc" -eq 0 ] && grep -q "NO verifiqué" "$TMP/err.txt" && grep -q "acme/grupo/widgets" "$TMP/err.txt"; } && ok "un pedido de GitLab crudo se mira: sin poder consultar, pasa, lo dice y nombra el repo" || no "🔴 el glab mr create pasó sin mirar ($rc): $(head -c 200 "$TMP/err.txt")"
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$GL && $CREAR")
{ [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt"; } && ok "🔴 con un pedido de GitLab en la misma línea, el de Azure se sigue frenando" || no "🔴 el glab de adelante tapó el pedido de Azure ($rc)"
# del pase adversarial: `-R=` y `-Rvalor` se leen; listar, ver o comentar con la palabra «create» en un valor no es crear
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "glab mr create -R=acme/grupo/widgets --source-branch feat/x --title t")
{ [ "$rc" -eq 0 ] && grep -q "acme/grupo/widgets" "$TMP/err.txt" && ! grep -q "no sé a qué repo" "$TMP/err.txt"; } && ok "glab mr create -R=… lee el repo" || no "-R= no se leyó ($rc): $(head -c 200 "$TMP/err.txt")"
for no_crea in "glab mr list --title create" "glab mr view create" "glab mr note create -m x" "glab mr update 5 --title create"; do
  rc=$(corre "$no_crea")
  { [ "$rc" -eq 0 ] && ! grep -q "NO verifiqué" "$TMP/err.txt"; } && ok "«${no_crea}» no es crear" || no "«${no_crea}» se tomó como crear ($rc): $(head -c 160 "$TMP/err.txt")"
done
# sin -R y con un remoto que la lista del equipo no conoce, el repo sale del camino del remoto
git init -q "$TMP/clon-gl" && git -C "$TMP/clon-gl" remote add origin git@gitlab.acme.test:acme/grupo/widgets.git
printf '{"cwd":"%s","tool_input":{"command":"glab mr create --source-branch feat/x --title t"}}' "$TMP/clon-gl" \
  | PATH="$TMP/bin:$PATH" node "$HOOK" >"$TMP/out.txt" 2>"$TMP/err.txt"; rc=$?
{ [ "$rc" -eq 0 ] && grep -q "acme/grupo/widgets" "$TMP/err.txt" && ! grep -q "no sé a qué repo" "$TMP/err.txt"; } && ok "sin -R, el repo sale del camino del remoto" || no "el remoto no dio el repo ($rc): $(head -c 200 "$TMP/err.txt")"
rc=$(corre "glab mr list -R acme/grupo/widgets")
{ [ "$rc" -eq 0 ] && ! grep -q "NO verifiqué" "$TMP/err.txt"; } && ok "listar pedidos de GitLab no es crear: el freno no lo mira" || no "listar se tomó como crear ($rc): $(head -c 200 "$TMP/err.txt")"

# ---------------------------------------------------------------- 1b3. 🔴 el pedido dentro de otra orden (fila 244)
# `bash -c '…'`, `sudo …` y `xargs …` corren el comando de adentro: el pedido se mira igual que suelto.
for envuelto in "bash -c '$GL'" "sh -c \"$GL\"" "sudo $GL" "sudo -E $GL" "xargs $GL < /dev/null" "env A=b $GL"; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$envuelto")
  { [ "$rc" -eq 0 ] && grep -q "NO verifiqué" "$TMP/err.txt" && grep -q "acme/grupo/widgets" "$TMP/err.txt"; } && ok "«${envuelto%% *} …» de GitLab se mira" || no "🔴 «${envuelto}» pasó sin mirar ($rc): $(head -c 160 "$TMP/err.txt")"
done
# las opciones de un prefijo que llevan valor se saltean con su valor: si no, el valor se toma por el programa y el
# pedido pasa sin mirar. Las que no llevan valor (`sudo -S`, `sudo -E`) siguen sin comerse la palabra siguiente
for envuelto in "sudo -D /tmp $GL" "sudo -u root -D /tmp $GL" "sudo -T 30 $GL" "sudo -r rol -t tipo $GL" "sudo -R / $GL" \
  "sudo -S -E $GL" "nice -n 5 $GL" "time -o /tmp/t $GL" "exec -a nombre $GL" "env -u A $GL" "env -S \"$GL\"" \
  "env --split-string=\"$GL\""; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$envuelto")
  { [ "$rc" -eq 0 ] && grep -q "NO verifiqué" "$TMP/err.txt" && grep -q "acme/grupo/widgets" "$TMP/err.txt"; } && ok "«${envuelto% glab*} …» saltea la opción con su valor y mira el pedido" || no "🔴 «${envuelto% glab*} …» pasó sin mirar ($rc): $(head -c 160 "$TMP/err.txt")"
done
for envuelto in "bash -c '$CREAR'" "sudo $CREAR" "xargs $CREAR < /dev/null"; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$envuelto")
  { [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt"; } && ok "«${envuelto%% *} …» de Azure se frena con otro construyendo" || no "🔴 «${envuelto}» de Azure pasó ($rc)"
done
for envuelto in "bash -c '$GH'" "xargs $GH < /dev/null"; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$envuelto")
  { [ "$rc" -eq 0 ] && grep -q "NO verifiqué" "$TMP/err.txt"; } && ok "«${envuelto%% *} …» de GitHub se mira" || no "🔴 «${envuelto}» de GitHub pasó sin mirar ($rc): $(head -c 160 "$TMP/err.txt")"
done
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "bash -c 'glab mr list -R acme/grupo/widgets'")
{ [ "$rc" -eq 0 ] && ! grep -q "NO verifiqué" "$TMP/err.txt"; } && ok "listar dentro de bash -c no es crear" || no "listar dentro de bash -c se tomó como crear ($rc)"
# U1c: las órdenes de adentro las dice el lector común (leerComando). Un pedido escrito a un archivo y corrido después
# pasaba sin mirar; ahora se frena igual que suelto. El mismo pedido escrito a un archivo que nadie corre sigue pasando.
for escrito in "printf '%s' \"$CREAR\" > /tmp/u1c-uno.sh && bash /tmp/u1c-uno.sh" "cat > /tmp/u1c-uno.sh <<'EOF'
$CREAR
EOF
mv /tmp/u1c-uno.sh /tmp/u1c-dos.sh && sh /tmp/u1c-dos.sh"; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$escrito")
  { [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt"; } && ok "U1c-EscritoYCorrido «${escrito:0:24}…» de Azure se frena con otro construyendo" || no "🔴 U1c-EscritoYCorrido «${escrito:0:80}» pasó ($rc)"
done
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "cat > /tmp/u1c-notas.md <<'EOF'
$CREAR
EOF")
[ "$rc" -eq 0 ] && ok "U1c-EscritoYCorrido el pedido escrito a un archivo que nadie corre pasa" || no "U1c frenó un heredoc que sólo escribe ($rc)"
# de Fable: un heredoc sin comillas corre su `$(…)`; y el mismo texto en otra carpeta es otra orden
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "cat <<EOF
\$($CREAR)
EOF")
{ [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt"; } && ok "U1c-HeredocConSustitucion el \$(…) de un heredoc sin comillas se mira" || no "🔴 U1c-HeredocConSustitucion pasó ($rc)"
# lo que corre por `ssh`, `trap`, `watch` o `flock -c` adentro de un texto se mira (hoy pasaba sin mirar); `su -c` sí se
# sigue; un `az` escrito suelto o un nombre con comillas no es el programa a la vista; una orden local junto a un `ssh`
# se mira
for frena in "ssh h '$CREAR'" "ssh h \"bash -c '$CREAR'\"" "trap '$CREAR' EXIT" "watch -n 5 '$CREAR'" "sudo flock /tmp/u1c.lock -c '$CREAR'" "su bob -c '$CREAR'" "env -u az -S '$CREAR'" "env -S '$CREAR' az" "\"env\" -S '$CREAR'" "bash <<'EOF'
ssh h 'true'
$CREAR
EOF" "sh -c '$CREAR' flock"; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$frena")
  { [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt"; } && ok "U1c-SeMira_Frena «${frena:0:30}…»" || no "🔴 U1c-SeMira_Frena «${frena:0:80}» pasó ($rc)"
done
# lo que `xargs` lee de la entrada es texto
for pasa in "echo '$CREAR' | xargs echo" "echo '$CREAR' | xargs cat"; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$pasa")
  [ "$rc" -eq 0 ] && ok "U1c-ComoHoy_Pasa «${pasa:0:30}…»" || no "U1c-ComoHoy_Pasa «${pasa:0:80}» frenó ($rc)"
done
# un texto que corre con una variable que no se sabe: el lector común no da la orden, y el freno suma lo que lee el
# de hoy (se va con T-998). El mismo texto que sólo se muestra o se guarda no es una orden
for frena in "echo \"$CREAR \$T\" | sh" "env -S \"$CREAR \$T\"" "bash -c \"$CREAR \$T\""; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$frena")
  { [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt"; } && ok "U1c-TextoConVariable_Frena «${frena:0:30}…»" || no "🔴 U1c-TextoConVariable_Frena «${frena:0:80}» pasó ($rc)"
done
# las formas de la cuarta y quinta vuelta de Fable: el lector común duda o no ve la orden, y el freno suma lo que lee
# el de hoy (una palabra antes del -c, /dev/stdin, shells y lanzadores que el común no sigue)
for frena in "bash -O extglob -c '$CREAR'" "bash \$F -c '$CREAR'" "bash /dev/stdin <<< '$CREAR'" "echo '$CREAR' | bash /dev/stdin" \
             "script -q /dev/null bash -c '$CREAR'" "ash -c '$CREAR'" "mksh -c '$CREAR'" "toybox sh -c '$CREAR'" \
             "bash -c \"$CREAR --description \`echo d\`\"" "bash <<< \"$CREAR \$T\"" "bash -c '$CREAR '\"\$T\"" \
             "echo '$CREAR '\"\$T\" | sh" "bash -c \"$CREAR --description \$(echo \"d\")\"" "bash -c \"$CREAR \$T \\
 --draft\"" "C=\"$CREAR \$T\"; eval \"\$C\"" "C=\"$CREAR \$T\"; bash -c \"\$C\""; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$frena")
  { [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt"; } && ok "U1c-TextoConVariable_Frena «${frena:0:30}…»" || no "🔴 U1c-TextoConVariable_Frena «${frena:0:80}» pasó ($rc)"
done
# un texto que no corre no se juzga aunque otra parte del comando deje una duda
for pasa in "echo \"$CREAR \$T\"" "echo \"$CREAR \$T\" > $TMP/nota.txt" "echo \"$CREAR \$T\"; \$X" "git commit -m \"$CREAR \$T\"; curl -s x | sh"; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$pasa")
  [ "$rc" -eq 0 ] && ok "U1c-TextoConVariable_Pasa «${pasa:0:30}…»" || no "U1c-TextoConVariable_Pasa «${pasa:0:80}» frenó ($rc)"
done
# mejora: órdenes que corren de verdad y el freno de hoy no miraba (envoltorios que no conocía, docker exec, la entrada
# de un shell armada con <<< o con una variable que se sabe)
for frena in "caffeinate -i bash -c '$CREAR'" "stdbuf -oL bash -c '$CREAR'" "setsid bash -c '$CREAR'" "doas bash -c '$CREAR'" \
             "docker exec c sh -c '$CREAR'" "cat <<< '$CREAR' | sh" "X='$CREAR'; echo \"\$X\" | sh"; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$frena")
  { [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt"; } && ok "U1c-Mejora_Frena «${frena:0:30}…»" || no "U1c-Mejora_Frena «${frena:0:80}» pasó ($rc)"
done

# ---------------------------------------------------------------- 1c. 🔴 un pedido de Azure abierto por la capa de plataforma
# El paso del merge abre los pedidos de Azure con `platform.js change-request open`, no con `az repos pr create`: el freno
# los mira con `az`, igual que al crear a mano, y frena con otro construyendo.
CAPA="node platform.js change-request open --repo '{\"platform\":\"azure\",\"org\":\"acme\",\"project\":\"Totora\",\"repo\":\"FrontEnd\"}' --auto-complete --args '{\"sourceBranch\":\"ci/nueva\",\"targetBranch\":\"main\",\"text\":\"t\",\"deleteSourceBranch\":true}'"
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$CAPA")
{ [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt"; } && ok "🔴 un pedido de Azure por la capa, con otro CONSTRUYENDO, BLOQUEA" || no "🔴 el pedido de Azure por la capa pasó sin frenar ($rc): $(head -c 200 "$TMP/err.txt")"
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/terminada.json" corre "$CAPA")
[ "$rc" -eq 0 ] && ok "…y con el otro ya construido, deja pasar" || no "frenó un pedido de Azure por la capa sin nada construyendo ($rc)"
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" AZ_EXIT=1 corre "$CAPA")
{ [ "$rc" -eq 0 ] && grep -q "NO verifiqué" "$TMP/err.txt"; } && ok "…y si az no contesta, pasa y dice que no verificó" || no "🔴 sin az, el pedido por la capa no lo dijo ($rc)"

# ---------------------------------------------------------------- 2. sin ninguno abierto, deja pasar
echo '[]' > "$TMP/vacio.json"
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre "$CREAR")
[ "$rc" -eq 0 ] && ok "sin pull requests abiertos, deja pasar" || no "🔴 bloqueó con el repo limpio ($rc)"

# ---------------------------------------------------------------- 3. el de la MISMA rama no cuenta
echo '[{"pullRequestId":2845,"title":"el mismo","sourceRefName":"refs/heads/ci/nueva"}]' > "$TMP/mismo.json"
rc=$(AZ_SALIDA="$TMP/mismo.json" AZ_POLICY="$TMP/corriendo.json" corre "$CREAR")
[ "$rc" -eq 0 ] && ok "un pull request de la MISMA rama no bloquea (es el mismo, re-creado)" || no "🔴 bloqueó por su propia rama ($rc)"

# ---------------------------------------------------------------- 4. sólo mira la CREACIÓN
for otro in "az repos pr update --id 1 --auto-complete true" "az repos pr list --org https://x" "az pipelines runs list"; do
  rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$otro")
  [ "$rc" -eq 0 ] || { no "🔴 bloqueó un comando que no crea nada: $otro"; break; }
done
[ "$rc" -eq 0 ] && ok "actualizar, listar o consultar ejecuciones no se tocan"

# ---------------------------------------------------------------- 4b. 🔴 un pull request ya construido no bloquea
# Bloquear ante CUALQUIER pull request abierto le impediría a dos personas trabajar en cosas
# distintas del mismo repositorio, que es lo normal en un equipo. Lo que molesta no son dos pull requests: son dos
# construcciones del mismo pipeline a la vez.
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/terminada.json" corre "$CREAR")
[ "$rc" -eq 0 ] && ok "🔴 con otro pull request abierto pero YA CONSTRUIDO, deja abrir el segundo" \
  || no "🔴 bloqueó aunque la otra construcción ya había terminado ($rc) — eso frena el trabajo normal del equipo"

# ---------------------------------------------------------------- 5. 🔴 si no pudo preguntar, NO bloquea, pero lo DICE
rc=$(AZ_SALIDA="$TMP/nada" AZ_EXIT=1 corre "$CREAR")
[ "$rc" -eq 0 ] && ok "🔴 si no pudo consultar, NO bloquea (un freno que corta a ciegas se apaga)" || no "🔴 bloqueó sin haber podido mirar ($rc)"
grep -q "NO verifiqué" "$TMP/err.txt" && ok "…pero lo DICE: 'no miré' no puede parecer 'está bien'" || no "🔴 no pudo mirar y se calló"

# ---------------------------------------------------------------- 6. el apagado explícito funciona
# 🔴 APAGADO POR DEFAULT: en el dia a dia de un dev esto NO tiene que estorbar. Se enciende sólo
# para una tanda de cambios en varios repos, que es donde se llena la cola de la organizacion.
unset TYCON_PR_ONE_PER_REPO
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre "$CREAR")
export TYCON_PR_ONE_PER_REPO=1
[ "$rc" -eq 0 ] && ok "🔴 SIN encenderlo (el default), no estorba: un dev no lo ve nunca" || no "🔴 estorba por default: eso frena el trabajo diario del equipo ($rc)"

# ---------------------------------------------------------------- 7. las constancias van a la HOME de la prueba
# Cada caso deja «paso» o «bloqueo» en frenos.jsonl, que sube al buzón y alimenta el tablero: en la HOME
# REAL serían constancias falsas. Evidencia POSITIVA (el real no sirve de control: las sesiones del dev
# escriben ahí al mismo tiempo). Falla si, sin HOME temporal, el archivo de la prueba no existe.
N="$(fake_home_count frenos.jsonl '"freno":"pr-uno-por-repo"')"
[ "${N:-0}" -gt 0 ] && ok "T23 las constancias de los casos quedaron en la HOME de la prueba ($N), no en la real" \
  || no "T23 🔴 ninguna constancia en la HOME de la prueba: fueron al frenos.jsonl real del dev"

# ---------------------------------------------------------------- 8. una tarea con prioridad espera su pedido
# La sesión con prioridad la da la ficha que deja `record` de los modos de trabajo, con los modos prendidos (`live: true`), nunca
# escrita a mano. Las esperas (`coordination/pr-waits/`) no son constancias protegidas: las de los casos de descarte se
# escriben a mano a propósito, porque el freno tiene que descartarlas aunque estén.
# 🔴 Falla con: la sesión con prioridad sin la línea ni la espera; una sin prioridad que abre igual; la más nueva antes
# que la más vieja; una espera vencida, muerta o sin prioridad que sigue frenando; una carpeta ilegible que frena.
SES912="$(node -e 'console.log(require(process.argv[1]).claudeDir(process.env.HOME))' "$AQUI/skills/tycon-pipeline/scripts/lib/state-dir.js")/sessions"
ESTADO912="$(node -e 'console.log(require(process.argv[1]).stateDir(process.env.HOME))' "$AQUI/scripts/setup/harness/tycon-home.js")"
ESPERAS="$ESTADO912/coordination/pr-waits"
HUELLA="$(node -e 'console.log(require("crypto").createHash("sha256").update("dev.azure.com/acme/totora/frontend").digest("hex").slice(0,16))')"
mkdir -p "$SES912"
MUERTO="$(node -e 'console.log(require("child_process").spawnSync(process.execPath,["-e",""]).pid)')"
sesion912(){ printf '{"pid":%s,"sessionId":"%s","name":"%s","nameSource":"user","status":"idle"}' "${3:-$$}" "$1" "$2" > "$SES912/$1.json"; }
# un clon de FrontEnd en la rama de la sesión, y la ficha de su modo escrita por `record`
prioridad912(){ # <sesion> <rama> [origin] [sufijo del clon]
  local d="$TMP/clon-$1${4:+-$4}"
  git init -q -b main "$d" && git -C "$d" config user.email d@d && git -C "$d" config user.name d && git -C "$d" config commit.gpgsign false
  GIT_AUTHOR_DATE='2026-01-01T00:00:00Z' GIT_COMMITTER_DATE='2026-01-01T00:00:00Z' git -C "$d" -c maintenance.auto=false commit -q --allow-empty -m base && git -C "$d" checkout -q -b "$2"
  git -C "$d" remote add origin "${3:-https://dev.azure.com/acme/Totora/_git/FrontEnd}"
  node -e '
    const [root, casa, repo, sesion] = process.argv.slice(1);
    const p = require("path"); const fs = require("fs");
    const WMC = require(p.join(root, "scripts/lib/work-mode-choice.js"));
    const HOOK = require(p.join(root, "scripts/hooks/owner-approval-record.js"));
    const oa = require(p.join(root, "scripts/lib/owner-approvals.js"));
    const cambio = require("child_process").execFileSync("git", ["-C", repo, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
    const ahora = Date.now();
    const o = { live: true, presencia: null, casa, tree: fs.mkdtempSync(p.join(require("os").tmpdir(), "pr912-")), sesion, cambio, tanda: null, ahora };
    const c = WMC.askFor(o);
    const ev = { hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", session_id: sesion, tool_use_id: "toolu_" + sesion, tool_response: { answers: { [c.pregunta]: "Urgencia" } } };
    for (const r of HOOK.registrosDe(ev, { ahora: ahora - 60000 })) oa.anotar(casa, { ...r, herramienta: { pid: 4242, inicio: "x" } });
    const r = WMC.record({ ...o, repo: fs.realpathSync(repo) });
    if (!r.ok) { console.error(r.motivo); process.exit(1); }
  ' "$AQUI" "$HOME" "$d" "$1" || return 1
}
corre912(){ # <sesion> <comando> <carpeta>
  printf '{"session_id":"%s","cwd":"%s","tool_input":{"command":%s}}' "$1" "$3" "$(printf '%s' "$2" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')" \
    | PATH="$TMP/bin:$PATH" node "$HOOK" >"$TMP/out.txt" 2>"$TMP/err.txt"
  echo $?
}
FE='az repos pr create --org https://dev.azure.com/acme --project Totora --repository FrontEnd --target-branch main --title t --source-branch'
sesion912 ses-prio Prio; sesion912 ses-prio2 Prio2; sesion912 ses-otra Otra
prioridad912 ses-prio wt/prio && prioridad912 ses-prio2 wt/prio2 || no "T21 no pude dejar la ficha de prioridad con record"

# T21: con prioridad y otro construyendo, frena como hoy, suma la línea y anota la espera
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio "$FE wt/prio" "$TMP/clon-ses-prio")
{ [ "$rc" -eq 2 ] && grep -q "2845" "$TMP/err.txt" && grep -q "tu tarea tiene prioridad (modo Urgencia): reintentá cuando termine esa construcción; mientras tanto este freno no deja abrir otro pedido sin prioridad en este repo" "$TMP/err.txt"; } \
  && ok "T21 @story-9.12 @ac-21 con prioridad y otro construyendo: frena como hoy y dice que su tarea tiene prioridad" || no "T21 🔴 sin la línea de prioridad ($rc): $(head -c 300 "$TMP/err.txt")"
ESPERA="$ESPERAS/$HUELLA-ses-prio.json"
{ [ -f "$ESPERA" ] && node -e 'const w=require(process.argv[1]); if (JSON.stringify(Object.keys(w))!==JSON.stringify(["sid","origen","desde"])||w.sid!=="ses-prio"||w.origen!=="dev.azure.com/acme/totora/frontend"||!Date.parse(w.desde)) process.exit(1)' "$ESPERA"; } \
  && ok "T21 …y anota su espera { sid, origen, desde } por repo y sesión" || no "T21 🔴 no anotó la espera: $(ls "$ESPERAS" 2>&1)"

# T22: con esa espera, una sin prioridad frena aunque nada construya; de dos esperas con prioridad pasa la más vieja
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "$FE feat/otra" "$TMP")
{ [ "$rc" -eq 2 ] && grep -q "una tarea con prioridad espera para abrir su pedido en este repo: Prio, desde [0-9][0-9]:[0-9][0-9]" "$TMP/err.txt"; } \
  && ok "T22 @story-9.12 @ac-22 una sesión sin prioridad frena con la espera de la que tiene prioridad, sin nada construyendo" || no "T22 🔴 la sin prioridad abrió ($rc): $(head -c 300 "$TMP/err.txt")"
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio2 "$FE wt/prio2" "$TMP/clon-ses-prio2")
# 🔴 Falla con: salir con la espera de la primera antes de mirar la prioridad propia (la segunda no anota la suya)
{ [ "$rc" -eq 2 ] && [ -f "$ESPERAS/$HUELLA-ses-prio2.json" ] && grep -q "espera para abrir su pedido en este repo: Prio," "$TMP/err.txt" && grep -q "tu tarea tiene prioridad (modo Urgencia)" "$TMP/err.txt"; } \
  && ok "T22 la segunda con prioridad, frenada por la construcción, anota su espera y recibe su línea" || no "T22 🔴 la segunda no anotó su espera ($rc): $(ls "$ESPERAS") $(head -c 300 "$TMP/err.txt")"
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio2 "$FE wt/prio2" "$TMP/clon-ses-prio2")
{ [ "$rc" -eq 2 ] && grep -q "espera para abrir su pedido en este repo: Prio," "$TMP/err.txt"; } \
  && ok "T22 de dos esperas con prioridad, la más nueva espera a la más vieja" || no "T22 🔴 pasó la más nueva ($rc): $(head -c 300 "$TMP/err.txt")"

# T23: la de prioridad reintenta sin construcción: pasa y borra su espera
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio "$FE wt/prio" "$TMP/clon-ses-prio")
{ [ "$rc" -eq 0 ] && [ ! -f "$ESPERA" ]; } && ok "T23 @story-9.12 @ac-23 la sesión con prioridad pasa y borra su espera" || no "T23 🔴 no pasó o no borró su espera ($rc): $(head -c 300 "$TMP/err.txt")"
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio2 "$FE wt/prio2" "$TMP/clon-ses-prio2")
[ "$rc" -eq 0 ] && ok "T23 …y después pasa la siguiente" || no "T23 🔴 la siguiente sigue frenada ($rc)"
# la de prioridad pasa sin haber podido mirar todo: abre su pedido igual, así que su espera se borra, y no anota «paso»
# 🔴 Falla con: dejar la espera puesta (frena a las demás hasta una hora), o anotar «paso» de lo que no se miró
for que in politica lista; do
  AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio "$FE wt/prio" "$TMP/clon-ses-prio" >/dev/null
  [ -f "$ESPERA" ] || no "T808 no quedó la espera de la preparación ($que)"
  antes="$(fake_home_count frenos.jsonl '"veredicto":"paso"')"
  if [ "$que" = politica ]; then rc=$(AZ_POLICY_FALLA=1 AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio "$FE wt/prio" "$TMP/clon-ses-prio")
  else rc=$(AZ_EXIT=1 AZ_SALIDA="$TMP/nada" corre912 ses-prio "$FE wt/prio" "$TMP/clon-ses-prio"); fi
  { [ "$rc" -eq 0 ] && [ ! -f "$ESPERA" ]; } && ok "T808 la de prioridad pasa sin poder mirar (${que}) y borra su espera" || no "T808 🔴 sin poder mirar (${que}) su espera quedó puesta ($rc): $(ls "$ESPERAS")"
  [ "$(fake_home_count frenos.jsonl '"veredicto":"paso"')" = "$antes" ] && ok "T808 …y no anota «paso» de lo que no miró (${que})" || no "T808 🔴 anotó «paso» sin haber mirado (${que})"
  rm -f "$ESPERA"
done
# dos repos en la línea: el suyo libre y el otro construyendo. El comando se frena, así que la sesión no abrió nada
# 🔴 Falla con: borrar la espera del repo libre aunque el comando no pase (la sesión pierde su lugar)
AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio "$FE wt/prio" "$TMP/clon-ses-prio" >/dev/null
rc=$(AZ_REPO_LIBRE=FrontEnd AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio "$FE wt/prio && az repos pr create --org https://dev.azure.com/acme --project Totora --repository BackEnd --source-branch wt/prio --target-branch main --title t" "$TMP/clon-ses-prio")
{ [ "$rc" -eq 2 ] && grep -q "Totora/BackEnd YA TIENE" "$TMP/err.txt" && ! grep -q "Totora/FrontEnd YA TIENE" "$TMP/err.txt" && [ -f "$ESPERA" ]; } \
  && ok "T808 con otro repo de la línea construyendo, conserva su espera en el libre" || no "T808 🔴 el comando se frenó y perdió su espera ($rc): $(ls "$ESPERAS") $(head -c 200 "$TMP/err.txt")"
rm -f "$ESPERAS"/*-ses-prio.json
# una de sesión muerta, una de 61 min y una de una sesión sin ficha de prioridad: se descartan al leerlas y no frenan
sesion912 ses-muerta Muerta "$MUERTO"
AHORA_ISO="$(node -e 'console.log(new Date().toISOString())')"
VIEJA_ISO="$(node -e 'console.log(new Date(Date.now()-61*60000).toISOString())')"
mkdir -p "$ESPERAS"
printf '{"sid":"ses-muerta","origen":"dev.azure.com/acme/totora/frontend","desde":"%s"}' "$AHORA_ISO" > "$ESPERAS/$HUELLA-ses-muerta.json"
printf '{"sid":"ses-prio","origen":"dev.azure.com/acme/totora/frontend","desde":"%s"}' "$VIEJA_ISO" > "$ESPERAS/$HUELLA-ses-prio.json"
printf '{"sid":"ses-otra","origen":"dev.azure.com/acme/totora/frontend","desde":"%s"}' "$AHORA_ISO" > "$ESPERAS/$HUELLA-ses-otra.json"
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "$FE feat/otra" "$TMP")
{ [ "$rc" -eq 0 ] && [ -z "$(ls "$ESPERAS")" ]; } && ok "T23 las esperas muertas, vencidas o sin prioridad se descartan y no frenan" || no "T23 🔴 frenó o quedaron esperas ($rc): $(ls "$ESPERAS") $(head -c 200 "$TMP/err.txt")"
# la prioridad de un cambio de otro repo no cuenta en éste: frena por la construcción, sin línea ni espera
# 🔴 Falla con: contar la prioridad de la sesión sin mirar el repo de su cambio
sesion912 ses-prio3 Prio3
prioridad912 ses-prio3 wt/prio3 https://github.com/acme/otro.git || no "T23 no pude dejar la ficha de otro repo con record"
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio3 "$FE wt/prio3" "$TMP")
{ [ "$rc" -eq 2 ] && ! grep -q "tu tarea tiene prioridad" "$TMP/err.txt" && [ ! -f "$ESPERAS/$HUELLA-ses-prio3.json" ]; } \
  && ok "T23 la prioridad de otro repo no cuenta: frena por la construcción, sin línea ni espera" || no "T23 🔴 contó la prioridad de otro repo ($rc): $(ls "$ESPERAS") $(head -c 200 "$TMP/err.txt")"
# una sesión con cambios con prioridad en dos repos la tiene en los dos, no sólo en el del último registro
# 🔴 Falla con: mirar sólo la ficha más nueva de la sesión (la del otro repo)
sesion912 ses-dos Dos
{ prioridad912 ses-dos wt/dos && prioridad912 ses-dos wt/dos-back https://github.com/acme/back.git back; } || no "T23 no pude dejar las dos fichas con record"
rc=$(AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-dos "$FE wt/dos" "$TMP/clon-ses-dos")
{ [ "$rc" -eq 2 ] && grep -q "tu tarea tiene prioridad (modo Urgencia)" "$TMP/err.txt" && [ -f "$ESPERAS/$HUELLA-ses-dos.json" ]; } \
  && ok "T23 con cambios con prioridad en dos repos, la tiene en el más viejo también" || no "T23 🔴 perdió la prioridad en el repo más viejo ($rc): $(head -c 200 "$TMP/err.txt")"
rm -f "$ESPERAS/$HUELLA-ses-dos.json"
# Azure sin --org (la organización por defecto de az): la sesión con prioridad recibe su línea y su espera, y una sin
# prioridad queda detrás de esa espera. Sin --org ni valores por defecto, la organización sale del origin de la carpeta.
# 🔴 Falla con: armar la clave del repo sólo con las tres banderas o con ninguna
PARCIAL='az repos pr create -p Totora -r FrontEnd --target-branch main --title t --source-branch'
mkdir -p "$TMP/azcfg/azuredevops"
printf '[defaults]\norganization = https://dev.azure.com/acme\n' > "$TMP/azcfg/azuredevops/config"
rc=$(AZURE_CONFIG_DIR="$TMP/azcfg" AZ_SALIDA="$TMP/pr.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-prio "$PARCIAL wt/prio" "$TMP/clon-ses-prio")
{ [ "$rc" -eq 2 ] && grep -q "tu tarea tiene prioridad (modo Urgencia)" "$TMP/err.txt" && [ -f "$ESPERAS/$HUELLA-ses-prio.json" ]; } \
  && ok "T21 @story-9.12 @ac-21 sin --org (la de los valores por defecto de az): la línea y la espera" || no "T21 🔴 sin --org no vio la prioridad ($rc): $(ls "$ESPERAS") $(head -c 200 "$TMP/err.txt")"
rc=$(AZURE_CONFIG_DIR="$TMP/azcfg" AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "$PARCIAL feat/otra" "$TMP")
{ [ "$rc" -eq 2 ] && grep -q "una tarea con prioridad espera" "$TMP/err.txt"; } \
  && ok "T22 @story-9.12 @ac-22 sin --org, una sin prioridad queda detrás de la espera" || no "T22 🔴 sin --org abrió delante de la prioridad ($rc): $(head -c 200 "$TMP/err.txt")"
rc=$(AZURE_CONFIG_DIR="$TMP/sin-azcfg" AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "$PARCIAL feat/otra" "$TMP/clon-ses-prio2")
{ [ "$rc" -eq 2 ] && grep -q "una tarea con prioridad espera" "$TMP/err.txt"; } \
  && ok "T22 sin --org ni valores por defecto, la organización sale del origin de la carpeta" || no "T22 🔴 sin valores por defecto no armó la clave ($rc): $(head -c 200 "$TMP/err.txt")"
# sin organización en el comando, ni valores por defecto, ni origin de Azure: lo dice y no frena por prioridad
# 🔴 Falla con: devolver la clave nula callada (pasa como «no hay prioridad en este repo»)
rc=$(AZURE_CONFIG_DIR="$TMP/sin-azcfg" AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "$PARCIAL feat/otra" "$TMP")
grep -q "no sé a qué repo de Azure va el pedido (organización sin leer): esta vez no miro la prioridad" "$TMP/err.txt" \
  && ok "T22 sin organización por ningún lado, dice que no miró la prioridad" || no "T22 🔴 la clave nula pasó callada ($rc): $(head -c 200 "$TMP/err.txt")"
# una organización que no se reconoce no se repite: puede traer usuario y clave
# 🔴 Falla con: imprimir el valor de --org en el aviso
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "az repos pr create --org https://usuario:clave-secreta@otro.example/x -p Totora -r FrontEnd --target-branch main --title t --source-branch feat/otra" "$TMP")
{ grep -q "la organización del pedido no es una dirección de Azure DevOps que reconozca" "$TMP/err.txt" && ! grep -q "clave-secreta" "$TMP/err.txt"; } \
  && ok "T22 una organización que no se reconoce se dice sin repetir su valor" || no "T22 🔴 el aviso repitió la organización ($rc): $(head -c 200 "$TMP/err.txt")"
rm -f "$ESPERAS/$HUELLA-ses-prio.json"
# un pedido abierto con la capa de plataforma (`platform.js change-request open --repo dueño/repo`) también ve la espera
# (la plataforma, la que eligió la organización: la capa la necesita para listar y el freno para armar la clave)
# 🔴 Falla con: pasarle a originOf el repo de la capa sin su plataforma
HUELLA_OTRO="$(node -e 'console.log(require("crypto").createHash("sha256").update("github.com/acme/otro").digest("hex").slice(0,16))')"
printf '{"sid":"ses-prio3","origen":"github.com/acme/otro","desde":"%s"}' "$AHORA_ISO" > "$ESPERAS/$HUELLA_OTRO-ses-prio3.json"
printf '#!/bin/sh\necho "gh de mentira: sin red" >&2\nexit 1\n' > "$TMP/bin/gh"; chmod +x "$TMP/bin/gh"
node "$AQUI/scripts/tests/lib/fake-tool.js" shim "$TMP/bin/gh" || exit 1
rc=$(TYCON_PLATFORM=github AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "node $AQUI/scripts/lib/platform/platform.js change-request open --repo acme/otro --args '{\"sourceBranch\":\"feat/otra\",\"targetBranch\":\"main\"}'" "$TMP")
{ [ "$rc" -eq 2 ] && grep -q "una tarea con prioridad espera" "$TMP/err.txt"; } \
  && ok "T22 un pedido abierto con la capa de plataforma queda detrás de la espera" || no "T22 🔴 la capa de plataforma abrió delante de la prioridad ($rc): $(head -c 200 "$TMP/err.txt")"
# sin plataforma elegida, la capa no sabe a qué plataforma va el repo: la prioridad no se mira, y se dice
# 🔴 Falla con: dar por hecha una plataforma, o seguir callado como si el repo no tuviera prioridad
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "node $AQUI/scripts/lib/platform/platform.js change-request open --repo acme/otro --args '{\"sourceBranch\":\"feat/otra\",\"targetBranch\":\"main\"}'" "$TMP")
rm -f "$TMP/bin/gh" "$TMP/bin/gh.exe" "$ESPERAS/$HUELLA_OTRO-ses-prio3.json"
{ [ "$rc" -eq 0 ] && grep -q "no sé de qué plataforma es el repo del pedido: esta vez no miro la prioridad" "$TMP/err.txt"; } \
  && ok "T22 sin plataforma elegida, la capa no mira la prioridad y lo dice" || no "T22 🔴 sin plataforma elegida, frenó o se calló ($rc): $(head -c 200 "$TMP/err.txt")"
# la capa con la otra plataforma: la clave sale de su conector y da la misma que el pedido por el comando de Azure
# 🔴 Falla con: armar la clave del repo de la capa sin pasar por el conector que eligió
printf '{"sid":"ses-prio","origen":"dev.azure.com/acme/totora/frontend","desde":"%s"}' "$AHORA_ISO" > "$ESPERAS/$HUELLA-ses-prio.json"
rc=$(TYCON_PLATFORM=azure-devops AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "node $AQUI/scripts/lib/platform/platform.js change-request open --repo '{\"org\":\"acme\",\"project\":\"totora\",\"repo\":\"frontend\"}' --args '{\"sourceBranch\":\"feat/otra\",\"targetBranch\":\"main\"}'" "$TMP")
rm -f "$ESPERAS/$HUELLA-ses-prio.json"
{ [ "$rc" -eq 2 ] && grep -q "una tarea con prioridad espera" "$TMP/err.txt"; } \
  && ok "T22 la capa con la otra plataforma arma la misma clave y queda detrás de la espera" || no "T22 🔴 la capa con la otra plataforma no vio la espera ($rc): $(head -c 300 "$TMP/err.txt")"
# un proyecto y un repo con signos que la plataforma admite (paréntesis, «&»), con opciones en el comando: la misma clave
# que la del origin del clon, y queda detrás de la espera
# 🔴 Falla con: validar los nombres con el patrón del archivo del equipo (la clave da null y el pedido pasa adelante)
HUELLA_SIG="$(node -e 'console.log(require("crypto").createHash("sha256").update(require(process.argv[1]).originOf("https://dev.azure.com/acme/Proy%20(v2)/_git/Front%26Back")).digest("hex").slice(0,16))' "$AQUI/scripts/lib/work-priority.js")"
sesion912 ses-sig Signos
prioridad912 ses-sig wt/sig 'https://dev.azure.com/acme/Proy%20(v2)/_git/Front%26Back' || no "T22 no pude dejar la ficha del repo con signos con record"
printf '{"sid":"ses-sig","origen":"dev.azure.com/acme/proy (v2)/front&back","desde":"%s"}' "$AHORA_ISO" > "$ESPERAS/$HUELLA_SIG-ses-sig.json"
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "az repos pr create --org https://dev.azure.com/acme --project 'Proy (v2)' --repository 'Front&Back' --target-branch main --title t --source-branch feat/otra" "$TMP")
rm -f "$ESPERAS/$HUELLA_SIG-ses-sig.json"
{ [ "$rc" -eq 2 ] && grep -q "una tarea con prioridad espera" "$TMP/err.txt"; } \
  && ok "T22 un proyecto y un repo con paréntesis o «&», con opciones, quedan detrás de la espera" || no "T22 🔴 con signos en el nombre no vio la espera ($rc): $(head -c 300 "$TMP/err.txt")"
# un repo que no se reconoce con las tres partes leídas: el aviso no culpa a la organización
# 🔴 Falla con: caer en «organización sin leer» cuando la organización sí se leyó
rc=$(TYCON_PLATFORM=azure-devops AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "node $AQUI/scripts/lib/platform/platform.js change-request open --repo '{\"org\":\"acme\",\"project\":\"totora\",\"repo\":\" \"}' --args '{\"sourceBranch\":\"feat/otra\",\"targetBranch\":\"main\"}'" "$TMP")
grep -q "no reconozco el repo del pedido" "$TMP/err.txt" \
  && ok "T22 la capa con un repo que no se reconoce lo dice" || no "T22 🔴 la capa no dijo que no reconoce el repo ($rc): $(head -c 300 "$TMP/err.txt")"
# con opciones y las tres partes leídas, un nombre que no arma clave: lo dice, sin culpar a la organización
# 🔴 Falla con: caer en «organización sin leer» cuando la organización sí se leyó
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "az repos pr create --org https://dev.azure.com/acme --project 'a/b' --repository FrontEnd --target-branch main --title t --source-branch feat/otra" "$TMP")
{ grep -q "no reconozco el repo del pedido" "$TMP/err.txt" && ! grep -q "organización sin leer" "$TMP/err.txt"; } \
  && ok "T22 con opciones, un repo que no se reconoce no culpa a la organización" || no "T22 🔴 culpó a la organización o calló ($rc): $(head -c 300 "$TMP/err.txt")"
# las fichas de prioridad ilegibles: la espera de la otra no cuenta esta vez, se dice y no se borra
# 🔴 Falla con: tomar «no pude leer» como «ya no tiene prioridad» y borrar la espera válida
printf '{"sid":"ses-prio","origen":"dev.azure.com/acme/totora/frontend","desde":"%s"}' "$AHORA_ISO" > "$ESPERAS/$HUELLA-ses-prio.json"
VIGENTES="$ESTADO912/work-mode-choices/vigentes"
chmod 000 "$VIGENTES"
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "$FE feat/otra" "$TMP")
chmod 755 "$VIGENTES"
{ [ "$rc" -eq 0 ] && [ -f "$ESPERAS/$HUELLA-ses-prio.json" ] && grep -q "no cuenta esta vez" "$TMP/err.txt"; } \
  && ok "T23 con las fichas ilegibles, la espera no cuenta, se dice y queda" || no "T23 🔴 borró la espera o se calló ($rc): $(ls "$ESPERAS") $(head -c 200 "$TMP/err.txt")"
rm -f "$ESPERAS/$HUELLA-ses-prio.json"
# la carpeta de las esperas ilegible: se dice y no frena
chmod 000 "$ESPERAS"
rc=$(AZ_SALIDA="$TMP/vacio.json" AZ_POLICY="$TMP/corriendo.json" corre912 ses-otra "$FE feat/otra" "$TMP")
chmod 755 "$ESPERAS"
{ [ "$rc" -eq 0 ] && grep -q "no pude leer las esperas con prioridad" "$TMP/err.txt"; } && ok "T23 con la carpeta de las esperas ilegible, lo dice y no frena" || no "T23 🔴 la carpeta ilegible frenó o se calló ($rc): $(head -c 200 "$TMP/err.txt")"

echo "─────────────"
[ "$fallos" -eq 0 ] && { echo "✅ pr-uno-por-repo: todo verde ($casos casos)"; exit 0; } || { echo "❌ pr-uno-por-repo: $fallos falla(s)"; exit 1; }
