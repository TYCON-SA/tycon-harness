#!/usr/bin/env bash
# instinct-observer-catalog.test.sh — las piezas con las que la noche redacta y revisa las propuestas de instintos
# contra lo que ya existe (scripts/instincts/instinct-observer.js), sin modelo.
#
# Sin la segunda llamada, la noche re-propondría lo que ya existe: repetiría un instinto ya decidido o un control que
# ya corre. Lo que pasa la confianza y el hash va a una SEGUNDA llamada que lo revisa contra los instintos decididos
# (con su proyecto; los rechazados con su motivo) y contra el catálogo detallado (qué audita cada revisor,
# el pre-commit, scripts/ci/), todo leído del disco. Se descarta lo que la revisión cita con un hash o una
# pieza que su prompt mostró. Lo que quedó en inbox/instincts/descartados/ lo resume `instinct-promote.js list`.
# El prompt que PROPONE no cambia: con los decididos adentro, el modelo los copiaría.
#
# Cómo corre: la biblioteca se COPIA a un árbol de prueba (así su REPO_ROOT es el árbol, no el arnés)
# y HOME apunta a una casa de prueba. Nunca escribe en el arnés.
#
# Manual: bash scripts/tests/instinct-observer-catalog.test.sh
set -uo pipefail
# Una TYCON_HOME heredada del ambiente de quien corre movería la carpeta de usuario de cada caso (tycon-home.js la mira
# antes que HOME): acá manda la del árbol de prueba.
unset TYCON_HOME
TCG="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OBS="$TCG/scripts/instincts/instinct-observer.js"
fallos=0
ok()  { echo "✅ $1"; }
bad() { echo "❌ $1 — $2"; fallos=$((fallos+1)); }

LAB=$(mktemp -d)
# Al salir —también cortada con Ctrl-C, Esc o un kill— se cierra todo lo que corre desde el laboratorio.
# Sin esto, un observador colgado puede sobrevivir días al 100 % de un núcleo con su carpeta ya borrada.
limpiar() {
  pkill -9 -f "$LAB/" 2>/dev/null
  chmod -R u+rwX "$LAB" 2>/dev/null; rm -rf "$LAB"
}
trap limpiar EXIT
trap 'exit 130' INT TERM HUP
# Tope de tiempo por llamada (una corrida sana tarda menos de 2 s): colgado, sale 142 y el caso da rojo.
con_limite() { perl -e 'alarm shift; exec @ARGV or die "no pude ejecutar $ARGV[0]\n"' "${TYCON_TEST_LIMIT_S:-60}" "$@"; }
mkdir -p "$LAB/bin"
ln -sf "$(command -v node)" "$LAB/bin/node"

# Un árbol vacío con el observador (y sus compañeros instinct-promote e instinct-draft) adentro, en
# scripts/instincts/ y con la biblioteca del arnés en scripts/lib/, como en el arnés.
# Es un árbol de MANTENEDOR: trae su buzón (inbox/instincts/README.md, la señal que mira instinct-dirs.js),
# así que todo se escribe y se lee adentro, como siempre. El árbol que NO lo trae (una versión bajada, la copia pública)
# tiene su suite: instinct-outside-tree.test.sh. Imprime su ruta.
arbol() {
  local A="$LAB/$1"
  mkdir -p "$A/scripts/hooks" "$A/scripts/ci" "$A/scripts/tests" "$A/scripts/instincts" "$A/scripts/setup/harness" "$A/build" "$A/.githooks" \
    "$A/inbox/instincts/promoted" "$A/inbox/instincts/archived" "$A/inbox/instincts/pending" \
    "$A/home/.claude/agent-skills/agents" "$A/home/.claude/agent-skills/skills"
  printf '# el buzón del árbol de prueba\n' > "$A/inbox/instincts/README.md"
  cp "$OBS" "$A/scripts/instincts/instinct-observer.js"
  cp "$TCG/scripts/instincts/instinct-promote.js" "$TCG/scripts/instincts/instinct-draft.js" "$TCG/scripts/instincts/instinct-dirs.js" "$A/scripts/instincts/" 2>/dev/null
  cp "$TCG/scripts/setup/harness/tycon-home.js" "$A/scripts/setup/harness/"
  cp -R "$TCG/scripts/lib" "$A/scripts/lib"
  echo "$A"
}

# Evalúa $2 (JS) con el observador del árbol $1 cargado como `o`, dos candidatos (Totora y
# el arnés) y dos propuestas fijas. Sin modelo.
con_observador() {
  HOME="$1/home" PATH="$LAB/bin:/usr/bin:/bin" con_limite node -e '
      const o = require(process.argv[1]);
      const candidatos = [
        { key: "Totora|Bash|grep -rn obtenerDetalle", count: 7, items: [{ ts: 1, status: "ok", summary: "grep -rn obtenerDetalle" }] },
        { key: "tycon-claude-guides|Read|scripts/x.js", count: 4, items: [{ ts: 2, status: "ok", summary: "Read scripts/x.js" }] },
      ];
      const propuestas = [
        { trigger: "PROPUESTA-UNO buscar símbolos", action: "usar codegraph_search", candidate_index: 1 },
        { trigger: "PROPUESTA-DOS correr la suite entera", action: "npm test sin filtro", candidate_index: 2 },
      ];
      process.stdout.write(String(eval(process.argv[2])));
    ' "$1/scripts/instincts/instinct-observer.js" "$2"
}
prompt_de()   { con_observador "$1" 'o.buildPrompt(candidatos, 11)'; }
revision_de() { con_observador "$1" "o.promptDeRevision(propuestas, candidatos, ${2:-undefined}).prompt"; }

# Los renglones "- …" que siguen al encabezado que empieza con $2, en el archivo $1.
seccion() {
  node -e '
    const [archivo, prefijo] = process.argv.slice(1);
    const lineas = require("fs").readFileSync(archivo, "utf8").split("\n");
    const i = lineas.findIndex((l) => l.startsWith(prefijo));
    if (i < 0) process.exit(0);
    for (let j = i + 1; j < lineas.length && lineas[j].startsWith("- "); j++) console.log(lineas[j]);
  ' "$1" "$2"
}
# Posición (renglón) del primer texto $2 dentro de la sección $3 del archivo $1; vacío si no está.
renglon_de() { seccion "$1" "$3" | grep -nF -- "$2" | head -1 | cut -d: -f1; }

tiene()    { grep -qF -- "$2" "$1"; }
no_tiene() { ! grep -qF -- "$2" "$1"; }

instinto() { # $1=archivo  $2=trigger (o vacío)  $3=proyecto (o vacío)  $4..=renglones extra
  local f="$1" trig="$2" proy="$3"; shift 3
  { echo "# Auto-generated by instinct-observer.js"
    [ -n "$trig" ] && echo "trigger: \"$trig\""
    echo "action: \"una acción\""
    [ -n "$proy" ] && echo "project: \"$proy\""
    for extra in "$@"; do echo "$extra"; done
  } > "$f"
}

# ── Árbol completo ─────────────────────────────────────────────────────────────────────────────
A=$(arbol completo)
instinto "$A/inbox/instincts/promoted/20260910-a-aaaaaaaaaa.yaml" "MARCA-APROBADO buscar con CodeGraph primero" "Totora" \
  "hash: aaaaaaaaaa" "approved_at: 2026-09-10T02:50:25.573Z"
sed -i.bak 's/^action: "una acción"$/action: "ACCION-APROBADA codegraph_search antes de grep"/' "$A/inbox/instincts/promoted/20260910-a-aaaaaaaaaa.yaml" && rm -f "$A/inbox/instincts/promoted/"*.bak
# Otro proyecto y MÁS NUEVO: si el orden fuera sólo por fecha, iría primero.
instinto "$A/inbox/instincts/promoted/20260912-b-abababab01.yaml" "MARCA-APROBADO-OTRO-PROYECTO generar audio" "AZ400-MS" \
  "hash: abababab01" "approved_at: 2026-09-12T13:46:44.348Z"
# Sin proyecto (global) y VIEJO: cuenta como relevante, así que va antes que el de otro proyecto.
instinto "$A/inbox/instincts/promoted/20260601-g-acacacac02.yaml" "MARCA-APROBADO-GLOBAL tail de builds" "" \
  "hash: acacacac02" "approved_at: 2026-06-01T10:00:00.000Z"
instinto "$A/inbox/instincts/archived/20260914-c-bbbbbbbbbb.yaml" "MARCA-RECHAZADO correr la suite completa al iterar" "tycon-claude-guides" \
  "hash: bbbbbbbbbb" "rejected_at: 2026-09-14T18:32:42.080Z" 'rejection_reason: "MOTIVO-RECHAZO la regla de tests pide scope"'
instinto "$A/inbox/instincts/archived/20260910-d-cccccccccc.yaml" "MARCA-BLOQUE hook de dotnet test por edición" "PluginHost, Totora" \
  "hash: cccccccccc" "rechazado: 2026-09-10" "motivo_rechazo: |" "  MOTIVO-EN-BLOQUE primera línea" "" "  y segunda línea"
# Sin trigger: con hash y fecha, para que si se procesara, apareciera su [hash].
instinto "$A/inbox/instincts/archived/20260910-roto-eeeeeeeeee.yaml" "" "Totora" "hash: eeeeeeeeee" "rejected_at: 2026-09-10T00:00:00.000Z"
instinto "$A/inbox/instincts/pending/20260914-p-dddddddddd.yaml" "MARCA-PENDIENTE todavía sin decidir" "Totora" "hash: dddddddddd"

# Descripción larga (más de 160): la lista entre paréntesis tiene que llegar entera. El punto dentro del
# paréntesis va seguido de MAYÚSCULA: si se cortara adentro de paréntesis, se cortaría ahí.
cat > "$A/home/.claude/agent-skills/agents/tycon-revisor-prueba.md" <<'EOF'
---
name: tycon-revisor-prueba
description: Advisor Core during/post. Audita MARCA-REVISOR código .NET contra las convenciones (SafeQueryBuilder, IBackendPlugin, feature structure, orchestrator pattern, BizuitUserContext, rollback en catch. Tx abierta, read/write-while-tx-open, DateTime sin Kind, FIN-DE-LA-LISTA). Reglas PRUEBA-C1..C2. Usar cuando hay cambios en .cs.
tools: Read, Grep
---
cuerpo del revisor
EOF
cat > "$A/home/.claude/agent-skills/agents/worker-prueba.md" <<'EOF'
---
name: worker-prueba
description: "Advisor Core condicional. Audita MARCA-WORKER BackgroundService sin stoppingToken. Solo invocar si hay workers."
---
EOF
cat > "$A/home/.claude/agent-skills/agents/tycon-abrev-prueba.md" <<'EOF'
---
name: tycon-abrev-prueba
description: Advisor Core condicional. Audita MARCA-ABREV Server vs. Client boundary, e.g. Server Actions sin validar. Reglas ABREV-C1.
---
EOF
mkdir -p "$A/home/.claude/agent-skills/skills/tycon-skill-prueba"
printf '#!/usr/bin/env bash\n# hook de prueba\n' > "$A/scripts/hooks/hook-prueba.sh"

cat > "$A/.githooks/pre-commit" <<'EOF'
#!/usr/bin/env bash
# Casos: scripts/ci/comentado.js ← un comentario no corre nada
LINT="$REPO_ROOT/scripts/lint-prueba.js"
node "$LINT" $CHANGED_MD
node "$REPO_ROOT/scripts/ci/porton-prueba.js" --repo "$REPO_ROOT" --staged
node "$REPO_ROOT/build/check.js" > /tmp/x.log   # antes corría scripts/ci/viejo-en-comentario.js
echo "si falla, corré node scripts/ci/en-echo.js a mano"
bash "$REPO_ROOT/scripts/tests/real-test.sh"
cat > /tmp/nota.txt <<'NOTA'
node scripts/ci/en-heredoc.js
NOTA
if [ -n "$X" ]; then echo "corré scripts/ci/en-then.js"; fi
true && echo "o scripts/ci/en-segmento.js"
grep -q x <<< "scripts/ci/en-herestring.js"
n=$(( a << b ))
node "$REPO_ROOT/scripts/ci/despues-de-aritmetica.js"
EOF
cat > "$A/scripts/lint-prueba.js" <<'EOF'
#!/usr/bin/env node
/**
 * lint-prueba.js — MARCA-LINT chequea que el frontmatter sea legible.
 */
EOF
cat > "$A/scripts/ci/porton-prueba.js" <<'EOF'
'use strict';
/**
 * porton-prueba.js — MARCA-PORTON exige la evidencia de cierre
 * en el repo de la story.
 *
 * DETALLE-QUE-NO-VA porque es el segundo párrafo.
 */
EOF
printf '// check.js — MARCA-CHECK paridad Claude-Codex.\n' > "$A/build/check.js"
for f in comentado viejo-en-comentario en-echo en-heredoc en-then en-segmento en-herestring despues-de-aritmetica; do
  printf '// =====\n// %s.js — MARCA-CI-%s verifica algo de noche.\n// =====\n' "$f" "$f" > "$A/scripts/ci/$f.js"
done
printf 'sin cabecera\n' > "$A/scripts/ci/sin-cabecera.sh"
printf '#!/usr/bin/env bash\n# real-test.sh — un test\n' > "$A/scripts/tests/real-test.sh"

P="$LAB/completo.prompt.txt"
prompt_de "$A" > "$P" 2>"$LAB/completo.err"; RC=$?
if [ "$RC" = 0 ] && tiene "$P" "### Candidate 1" && tiene "$P" "Advisors (code reviewers that run in the pipeline) (2): tycon-abrev-prueba, tycon-revisor-prueba" \
  && no_tiene "$P" "MARCA-APROBADO" && no_tiene "$P" "MARCA-RECHAZADO" && no_tiene "$P" "MARCA-REVISOR" \
  && no_tiene "$P" "Pre-commit checks" && no_tiene "$P" "covered_by"; then
  ok "C-01 el prompt que PROPONE queda como antes: nombres de revisores y sin decididos, descripciones ni pre-commit (con los decididos adentro, el modelo los copiaba)"
else
  bad "C-01 prompt que propone" "rc=$RC $(head -c 300 "$LAB/completo.err")"
fi

R="$LAB/completo.revision.txt"
revision_de "$A" > "$R" 2>"$LAB/revision.err"
APROB="Approved ("
seccion "$R" "$APROB" | grep -F -- "- [aaaaaaaaaa] (Totora) MARCA-APROBADO buscar con CodeGraph primero → ACCION-APROBADA codegraph_search antes de grep" >/dev/null \
  && ok "C-02 la revisión recibe cada aprobado con su hash, su proyecto y su acción" \
  || bad "C-02 aprobado" "$(seccion "$R" "$APROB") $(head -c 300 "$LAB/revision.err")"

RECH=$(seccion "$R" "Rejected by the developer")
echo "$RECH" | grep -F -- "- [bbbbbbbbbb] (tycon-claude-guides) MARCA-RECHAZADO correr la suite completa al iterar — rejected because: MOTIVO-RECHAZO la regla de tests pide scope" >/dev/null \
  && ok "C-03 la revisión recibe cada rechazado con su proyecto y su motivo" \
  || bad "C-03 rechazado" "$RECH"

echo "$RECH" | grep -F "MARCA-BLOQUE hook de dotnet test por edición — rejected because: MOTIVO-EN-BLOQUE primera línea y segunda línea" >/dev/null \
  && ok "C-04 el motivo escrito en bloque (motivo_rechazo: |) se lee y queda en una línea" \
  || bad "C-04 motivo en bloque" "$RECH"

[ -n "$RECH" ] && no_tiene "$R" "MARCA-PENDIENTE" && no_tiene "$R" "[dddddddddd]" && no_tiene "$R" "[eeeeeeeeee]" \
  && ok "C-05 lo pendiente no cuenta como decidido, y un archivo sin trigger se saltea" \
  || bad "C-05 pendiente o roto" "entró algo que no es una decisión"

N_REC=$(renglon_de "$R" "MARCA-APROBADO buscar" "$APROB"); N_GLO=$(renglon_de "$R" "MARCA-APROBADO-GLOBAL" "$APROB"); N_OTRO=$(renglon_de "$R" "MARCA-APROBADO-OTRO-PROYECTO" "$APROB")
if [ -n "$N_REC" ] && [ -n "$N_GLO" ] && [ -n "$N_OTRO" ] && [ "$N_REC" -lt "$N_OTRO" ] && [ "$N_GLO" -lt "$N_OTRO" ]; then
  ok "C-06 van antes los del proyecto con candidatos y los globales, aunque el de otro proyecto sea más nuevo"
else
  bad "C-06 orden por relevancia" "totora=$N_REC global=$N_GLO otro=$N_OTRO"
fi

if tiene "$R" "### P1" && tiene "$R" "project: Totora" && tiene "$R" "PROPUESTA-UNO buscar símbolos" && tiene "$R" "project: tycon-claude-guides" \
  && tiene "$R" "The same habit in a DIFFERENT project is NOT covered" && tiene "$R" "covered_by must START with the [hash] or the piece name"; then
  ok "C-07 la revisión lleva cada propuesta numerada con el proyecto de su candidato, y las reglas de proyecto y de cita"
else
  bad "C-07 prompt de revisión" "$(head -c 300 "$R")"
fi

REV=$(seccion "$R" "Advisors (code reviewers that run in the pipeline) — what each one audits")
if echo "$REV" | grep -F -- "- tycon-revisor-prueba: Audita MARCA-REVISOR código .NET contra las convenciones (SafeQueryBuilder, IBackendPlugin, feature structure, orchestrator pattern, BizuitUserContext, rollback en catch. Tx abierta, read/write-while-tx-open, DateTime sin Kind, FIN-DE-LA-LISTA)" >/dev/null \
  && ! echo "$REV" | grep -F "PRUEBA-C1" >/dev/null && ! echo "$REV" | grep -F "Usar cuando" >/dev/null; then
  ok "C-08 la línea de cada revisor llega hasta el final de su lista (más de 160 caracteres), sin IDs de reglas ni cuándo invocarlo"
else
  bad "C-08 línea del revisor" "$REV"
fi
if echo "$REV" | grep -F -- "- worker-prueba: Audita MARCA-WORKER BackgroundService sin stoppingToken" >/dev/null \
  && echo "$REV" | grep -F -- "- tycon-abrev-prueba: Audita MARCA-ABREV Server vs. Client boundary, e.g. Server Actions sin validar" >/dev/null; then
  ok "C-09 entran los revisores que no son tycon-*, y una abreviatura («vs.», «e.g.») no corta la oración"
else
  bad "C-09 revisores" "$REV"
fi

PRE=$(seccion "$R" "Pre-commit checks")
if echo "$PRE" | grep -F -- "- scripts/lint-prueba.js: MARCA-LINT chequea que el frontmatter sea legible." >/dev/null \
  && echo "$PRE" | grep -F -- "- scripts/ci/porton-prueba.js: MARCA-PORTON exige la evidencia de cierre en el repo de la story." >/dev/null \
  && echo "$PRE" | grep -F -- "- build/check.js: MARCA-CHECK paridad Claude-Codex." >/dev/null \
  && echo "$PRE" | grep -F -- "- scripts/ci/despues-de-aritmetica.js" >/dev/null; then
  ok "C-10 el pre-commit lista lo que su guion ejecuta, con la primera frase de la cabecera (dos renglones unidos), también después de un \$(( a << b ))"
else
  bad "C-10 pre-commit" "$PRE"
fi
if [ -n "$PRE" ] && ! echo "$PRE" | grep -E "comentado|viejo-en-comentario|en-echo|en-heredoc|en-then|en-segmento|en-herestring|real-test" >/dev/null && no_tiene "$R" "DETALLE-QUE-NO-VA"; then
  ok "C-11 no cuenta como control del pre-commit lo nombrado en un comentario, un echo (también tras then o &&), un heredoc, un here-string o bajo scripts/tests/"
else
  bad "C-11 lo que no corre" "$PRE"
fi

CI=$(seccion "$R" "CI scripts")
if echo "$CI" | grep -F -- "- comentado.js: MARCA-CI-comentado verifica algo de noche." >/dev/null \
  && echo "$CI" | grep -xF -- "- sin-cabecera.sh" >/dev/null && ! echo "$CI" | grep -F "porton-prueba.js" >/dev/null; then
  ok "C-12 scripts/ci/ entra entero, sin repetir lo que figura en el pre-commit; sin cabecera, el nombre solo"
else
  bad "C-12 CI" "$CI"
fi

# ── Tope: con muchas decisiones, se prioriza lo relevante, lo aprobado y lo nuevo ───────────────────
T=$(arbol tope)
LARGO=$(printf 'x%.0s' $(seq 1 120))
for i in $(seq -w 1 120); do
  instinto "$T/inbox/instincts/archived/2026-rel-$i-1${i}000001.yaml" "RELEVANTE-$i $LARGO" "Totora" \
    "hash: 1${i}000001" "rejected_at: 2026-08-$(printf '%02d' $(( (10#$i % 28) + 1 )))T00:00:00.000Z" "rejection_reason: \"motivo $i\""
  instinto "$T/inbox/instincts/archived/2026-otro-$i-2${i}000002.yaml" "AJENO-$i $LARGO" "Ceibo" \
    "hash: 2${i}000002" "rejected_at: 2026-09-14T00:00:00.000Z" "rejection_reason: \"motivo ajeno $i\""
done
instinto "$T/inbox/instincts/archived/2026-rel-nuevo-3000000001.yaml" "RELEVANTE-MAS-NUEVO $LARGO" "Tycon-Claude-Guides, Otro" "hash: 3000000001" "rejected_at: 2026-09-13T00:00:00.000Z"
instinto "$T/inbox/instincts/archived/2026-rel-viejo-3000000002.yaml" "RELEVANTE-MAS-VIEJO $LARGO" "Totora" "hash: 3000000002" "rejected_at: 2026-06-01T00:00:00.000Z"
instinto "$T/inbox/instincts/promoted/2026-aprob-viejo-3000000003.yaml" "APROBADO-RELEVANTE-VIEJO $LARGO" "Totora" "hash: 3000000003" "approved_at: 2026-05-01T00:00:00.000Z"

MEDIDA=$(con_observador "$T" '(() => {
  const r = [undefined, "ollama"].map((ej) => {
    const d = o.instintosYaDecididos(candidatos, o.topeDecididos(ej));
    const lista = d.texto.split("\n").filter((l) => l.startsWith("- "));
    const chars = lista.reduce((s, l) => s + l.length + 1, 0);
    const omitidos = Number((d.texto.match(/\((\d+) more decided/) || [])[1]);
    return `${o.topeDecididos(ej)}:${chars <= o.topeDecididos(ej)}:${omitidos === 243 - lista.length}`;
  });
  return r.join(" ");
})()' 2>&1)
[ "$MEDIDA" = "16000:true:true 8000:true:true" ] \
  && ok "C-13 tope de 16.000 caracteres (8.000 con ollama), medido en caracteres, y el número de omitidos es exacto" \
  || bad "C-13 tope" "dio: $MEDIDA"

RT="$LAB/tope.revision.txt"
revision_de "$T" '"ollama"' > "$RT" 2>/dev/null
LISTA_R=$(seccion "$RT" "Rejected by the developer"); LISTA_A=$(seccion "$RT" "Approved (")
if echo "$LISTA_A" | grep -F "APROBADO-RELEVANTE-VIEJO" >/dev/null && echo "$LISTA_R" | grep -F "RELEVANTE-MAS-NUEVO" >/dev/null \
  && ! echo "$LISTA_R" | grep -F "RELEVANTE-MAS-VIEJO" >/dev/null && ! echo "$LISTA_R" | grep -F "AJENO-" >/dev/null; then
  ok "C-14 bajo el tope entran primero lo aprobado, lo del proyecto con candidatos (también en una lista con coma y otras mayúsculas) y lo nuevo; lo ajeno queda afuera aunque sea de hoy"
else
  bad "C-14 prioridad" "aprobado=$(echo "$LISTA_A" | grep -c APROBADO-RELEVANTE) nuevo=$(echo "$LISTA_R" | grep -c MAS-NUEVO) viejo=$(echo "$LISTA_R" | grep -c MAS-VIEJO) ajenos=$(echo "$LISTA_R" | grep -c AJENO-)"
fi

# ── Fail-open ────────────────────────────────────────────────────────────────────────────────────
V=$(arbol vacio)
printf '#!/usr/bin/env bash\n' > "$V/scripts/hooks/hook-prueba.sh"
printf -- '---\nname: tycon-sin-desc\n---\n' > "$V/home/.claude/agent-skills/agents/tycon-sin-desc.md"
PV="$LAB/vacio.prompt.txt"
prompt_de "$V" > "$PV" 2>/dev/null; RC=$?
node -e '
  const t = require("fs").readFileSync(process.argv[1], "utf8");
  const i = t.indexOf("edit (it froze two machines).\n");
  process.exit(i >= 0 && t.slice(i).startsWith("edit (it froze two machines).\n\n\nFor each candidate")
    && t.includes("Advisors (code reviewers that run in the pipeline) (1): tycon-sin-desc") ? 0 : 1);
' "$PV" && [ "$RC" = 0 ] \
  && ok "C-15 el prompt que propone mantiene la forma de la versión 1 (renglón de nombres y costura hasta las instrucciones)" \
  || bad "C-15 forma del prompt que propone" "rc=$RC"

D=$(arbol desnudo)
DES=$(con_observador "$D" '(() => { const r = o.promptDeRevision(propuestas, candidatos); return [r.prompt === "", r.sinCatalogo, r.sinDecididos, r.conocidas.size].join(" "); })()' 2>&1)
[ "$DES" = "true true true 0" ] \
  && ok "C-16 sin nada decidido ni catálogo no hay revisión que hacer, y queda dicho por qué (sin catálogo, sin decididos)" \
  || bad "C-16 revisión sin contra qué" "dio: $DES"

# la lectura se niega con el ayudante común, que no usa permisos: un archivo pasa a ser una carpeta (leerlo da EISDIR) y
# una carpeta un archivo (listarla da ENOTDIR). Frena en los tres sistemas, también como root.
{
  U=$(arbol ilegible)
  printf '#!/usr/bin/env bash\n# hook legible\n' > "$U/scripts/hooks/hook-legible.sh"
  instinto "$U/inbox/instincts/promoted/20260910-a-aaaaaaaaaa.yaml" "MARCA-ILEGIBLE" "Totora" "hash: aaaaaaaaaa"
  instinto "$U/inbox/instincts/promoted/20260911-b-bbbbbbbbbb.yaml" "MARCA-LEGIBLE-AL-LADO" "Totora" "hash: bbbbbbbbbb"
  printf '// x.js — MARCA-CI-ILEGIBLE\n' > "$U/scripts/ci/x.js"
  ILEGIBLES=("$U/inbox/instincts/promoted/20260910-a-aaaaaaaaaa.yaml" "$U/scripts/ci/x.js" "$U/inbox/instincts/archived" "$U/home/.claude/agent-skills/agents" "$U/.githooks")
  for p in "${ILEGIBLES[@]}"; do node "$TCG/scripts/tests/lib/no-access.js" sin-lectura "$p"; done
  RU="$LAB/ilegible.revision.txt"
  revision_de "$U" > "$RU" 2>"$LAB/ilegible.err"; RC=$?
  for p in "${ILEGIBLES[@]}"; do node "$TCG/scripts/tests/lib/no-access.js" devolver "$p"; done
  if [ "$RC" = 0 ] && tiene "$RU" "hook-legible" && tiene "$RU" "MARCA-LEGIBLE-AL-LADO" && no_tiene "$RU" "MARCA-ILEGIBLE" \
    && tiene "$RU" "- x.js" && no_tiene "$RU" "MARCA-CI-ILEGIBLE" && [ ! -s "$LAB/ilegible.err" ]; then
    ok "C-17 archivos y carpetas ilegibles: no revienta y la revisión sale con lo que sí pudo leer"
  else
    bad "C-17 ilegibles" "rc=$RC $(head -c 300 "$LAB/ilegible.err")"
  fi
}

# ── La cita: tiene que EMPEZAR por algo que la revisión mostró ─────────────────────────────────────
CITAS=$(con_observador "$A" '(() => {
  const k = o.promptDeRevision(propuestas, candidatos).conocidas;
  return [
    "[aaaaaaaaaa] MARCA-APROBADO buscar con CodeGraph",
    "tycon-revisor-prueba",
    "scripts/ci/porton-prueba.js",
    "build/check.js",
    "hook-prueba.",
    "hook-prueba.sh:REGLA-C1",
    "`comentado.js`",
    "build infrastructure",
    "not the same as [aaaaaaaaaa]",
    "no (closest: [aaaaaaaaaa])",
    "none (lo más parecido es tycon-revisor-prueba)",
    "dddddddddd",
    "check",
    "similar to [aaaaaaaaaa] but not the same",
    "tycon-revisor-prueba does not cover this",
    "hook-prueba isn’t the same habit",
    "[aaaaaaaaaa] — not the same",
    "[aaaaaaaaaa] (different project)",
    "tycon-revisor-prueba — does not cover this",
    "advisor: tycon-revisor-prueba",
    "Approved instinct [aaaaaaaaaa]",
    "scripts/ci/comentado.js",
  ].map((c) => String(o.citaVerificada(c, k))).join(" ");
})()' 2>&1)
[ "$CITAS" = "aaaaaaaaaa tycon-revisor-prueba scripts/ci/porton-prueba.js build/check.js hook-prueba hook-prueba comentado.js null null null null null null null null null null null null tycon-revisor-prueba aaaaaaaaaa comentado.js" ] \
  && ok "C-18 una cita vale si EMPIEZA por un hash o una pieza mostrada (con ruta, etiqueta, punto final o regla); una categoría, una frase negativa, una salvedad justo después, un pendiente o un nombre sin guion, no" \
  || bad "C-18 verificación de citas" "dio: $CITAS"

OMITIDO=$(con_observador "$T" '(() => {
  const r = o.promptDeRevision(propuestas, candidatos, "ollama");
  return [o.citaVerificada("[3000000002] viejo", r.conocidas), o.citaVerificada("[3000000001] nuevo", r.conocidas)].map(String).join(" ");
})()' 2>&1)
[ "$OMITIDO" = "null 3000000001" ] \
  && ok "C-19 el hash de un decidido que el tope dejó afuera no verifica: el modelo no pudo haberlo leído" \
  || bad "C-19 hash omitido" "dio: $OMITIDO"

LEIDO=$(con_observador "$A" '(() => {
  const v = o.leerRevision("```yaml\n- p: P1\n  covered_by: \"[aaaaaaaaaa] algo\"\n  why: \"igual\"\n\n- p: 2\n  covered_by: none\n```", 2);
  const cero = o.leerRevision("- p: 0\n  covered_by: \"[aaaaaaaaaa]\"\n- p: 1\n  covered_by: none\n", 2);
  return [v.size, v.get(1).covered_by, v.get(1).why, v.get(2).covered_by, cero.get(1).covered_by, cero.get(2).covered_by].join("|");
})()' 2>&1)
[ "$LEIDO" = "2|[aaaaaaaaaa] algo|igual|none|[aaaaaaaaaa]|none" ] \
  && ok "C-20 los veredictos se leen con «p: 1» o «p: P1»; si numeró desde 0, cada uno va a su propuesta y no a la siguiente" \
  || bad "C-20 lectura de veredictos" "dio: $LEIDO"

# ── /tycon-instincts review muestra lo descartado ──────────────────────────────────────────────────
# Con la carpeta de usuario del árbol de prueba: el comando lee TODOS los lugares donde puede haber
# propuestas, también el clon que la máquina declara que mantiene. Con la carpeta de usuario real, en una máquina que
# declara uno, la lista sumaría los descartados de ese clon («2 propuesta(s)» en vez de 1).
E1=$(arbol descartados)
mkdir -p "$E1/inbox/instincts/descartados"
# stable-data: la lista sólo resume lo descartado en los últimos 14 días; el caso lleva la fecha de hoy, que no se afirma
HOY=$(date -u +%Y%m%d)
instinto "$E1/inbox/instincts/descartados/$HOY-cubierta-c3c3c3c3c3.yaml" "PROPUESTA-CUBIERTA buscar con CodeGraph" "Totora" \
  "hash: c3c3c3c3c3" 'cubierto_por: "aaaaaaaaaa"' 'motivo_de_la_revision: "mismo caso"' "veces_descartada: 2"
en_e1() { ( cd "$E1" && HOME="$E1/home" USERPROFILE="$E1/home" node scripts/instincts/instinct-promote.js "$@" ); }
LISTA=$(en_e1 list 2>&1)
MOSTRADO=$(en_e1 show c3c3c3c3c3 2>&1)
if echo "$LISTA" | grep -F "1 propuesta(s) que la revisión del observer descartó" >/dev/null && echo "$LISTA" | grep -F "PROPUESTA-CUBIERTA" >/dev/null \
  && echo "$LISTA" | grep -F "la cubre: aaaaaaaaaa — mismo caso" >/dev/null && echo "$MOSTRADO" | grep -F "cubierto_por" >/dev/null; then
  ok "C-26 la lista de pending resume lo que la revisión descartó (con qué lo cubre), y show lo encuentra"
else
  bad "C-26 lista de descartados" "$(echo "$LISTA" | tail -6 | tr '\n' ' ')"
fi

# Una copia vieja del mismo descarte (la dejaría un borrado fallido): la lista cuenta la propuesta, no los archivos.
cp "$E1/inbox/instincts/descartados/$HOY-cubierta-c3c3c3c3c3.yaml" "$E1/inbox/instincts/descartados/$HOY-copia-vieja-c3c3c3c3c3.yaml"
LISTA2=$(en_e1 list 2>&1)
if echo "$LISTA2" | grep -F "1 propuesta(s) que la revisión del observer descartó" >/dev/null && echo "$LISTA2" | grep -F "(descartada 2 veces)" >/dev/null; then
  ok "C-28 la lista cuenta una vez la descartada y dice cuántas veces lo fue, también si quedó una copia vieja"
else
  bad "C-28 descartes repetidos" "$(echo "$LISTA2" | tail -4 | tr '\n' ' ')"
fi

DECIDE=$(con_observador "$A" '(() => {
  const rev = { conocidas: new Set(["aaaaaaaaaa", "acacacac02", "tycon-revisor-prueba"]), proyectos: ["totora", "ceibo", "global"],
    proyectosPorHash: new Map([["aaaaaaaaaa", ["totora"]], ["acacacac02", []]]) };
  const d = (v, k) => { const r = o.decidirDescarte(v, rev, k); return r === null ? "null" : r.cita ? `cita:${r.cita}` : "sigue"; };
  return [
    d({ covered_by: "[aaaaaaaaaa]", why: "mismo caso" }, 0),
    d({ covered_by: "[aaaaaaaaaa]", why: "mismo caso" }, 1),
    d({ covered_by: "[aaaaaaaaaa]", why: "mismo caso" }, 2),
    d({ covered_by: "[acacacac02]", why: "global" }, 1),
    d({ covered_by: "tycon-revisor-prueba", why: "audita eso" }, 1),
    d({ covered_by: "[aaaaaaaaaa]", why: "different project, so NOT covered" }, 0),
    d({ covered_by: "none", why: "" }, 0),
  ].join(" ");
})()' 2>&1)
[ "$DECIDE" = "cita:aaaaaaaaaa sigue cita:aaaaaaaaaa cita:acacacac02 cita:tycon-revisor-prueba sigue null" ] \
  && ok "C-29 un decidido de otro proyecto no descarta (uno global o una pieza, sí), y un why que niega la cobertura tampoco" \
  || bad "C-29 decisión de descarte" "dio: $DECIDE"

# ── T18 R2_Instincts_ScriptsFindRepoRootAndLib ────────────────────────────────
# Los guiones viven en scripts/instincts/ y los datos en inbox/instincts/: desde ahí tienen que encontrar
# la raíz del arnés (dos niveles arriba), sus carpetas de datos y la biblioteca (scripts/lib/). Todo en un árbol de
# prueba: nada escribe en el arnés. Con un ambiente vacío (env -i): un perfil de la máquina no cambia el caso.
R2=$(arbol r2)
limpio() { con_limite env -i HOME="$R2/home" PATH="$LAB/bin:/usr/bin:/bin" "$@"; }

DUENO=$(limpio node -e 'process.stdout.write(require(process.argv[1]).ownerDePrefijo("NOEXISTE"))' "$R2/scripts/instincts/instinct-draft.js" 2>&1)
[ "$DUENO" = "UNKNOWN-ADVISOR" ] \
  && ok "T18 instinct-draft encuentra la biblioteca (scripts/lib/installed-packs.js) desde scripts/instincts/" \
  || bad "T18 draft + biblioteca" "dio: $(echo "$DUENO" | head -c 200)"

instinto "$R2/inbox/instincts/pending/20261002-r2-a1a1a1a1a1.yaml" "MARCA-R2-APROBAR" "Totora" "hash: a1a1a1a1a1" \
  "confidence: 0.95" "engram_promoted: false" 'tycon_artifact_suggestion: "advisor:NOEXISTE-C1"'
instinto "$R2/inbox/instincts/pending/20261002-r2-b2b2b2b2b2.yaml" "MARCA-R2-RECHAZAR" "Totora" "hash: b2b2b2b2b2"
LISTA_R2=$(cd "$R2" && limpio node scripts/instincts/instinct-promote.js list 2>&1)
APRUEBA=$(cd "$R2" && limpio node scripts/instincts/instinct-promote.js approve a1a1a1a1a1 2>&1)
RECHAZA=$(cd "$R2" && limpio node scripts/instincts/instinct-promote.js reject b2b2b2b2b2 --reason "prueba" 2>&1)
if echo "$LISTA_R2" | grep -F "MARCA-R2-APROBAR" >/dev/null && echo "$LISTA_R2" | grep -F "MARCA-R2-RECHAZAR" >/dev/null \
  && [ -f "$R2/inbox/instincts/promoted/20261002-r2-a1a1a1a1a1.yaml" ] && [ -f "$R2/inbox/instincts/archived/20261002-r2-b2b2b2b2b2.yaml" ] \
  && [ -z "$(ls -A "$R2/inbox/instincts/pending")" ] && [ -f "$R2/inbox/instincts/drafts/a1a1a1a1a1-advisor-noexiste-c1.md" ] \
  && echo "$APRUEBA" | grep -F "Archivo: inbox/instincts/drafts/a1a1a1a1a1-advisor-noexiste-c1.md" >/dev/null \
  && [ ! -e "$R2/scripts/instincts/pending" ] && [ ! -e "$R2/scripts/instincts/drafts" ] && [ ! -e "$R2/instincts" ]; then
  ok "T18 instinct-promote lista, aprueba (con su borrador) y rechaza sobre inbox/instincts/{pending,promoted,archived,drafts}"
else
  bad "T18 promote en inbox/instincts" "$(echo "$LISTA_R2 $APRUEBA $RECHAZA" | tail -4 | tr '\n' ' ' | head -c 300)"
fi

echo
[ "$fallos" = 0 ] && { echo "✅ instinct-observer-catalogo: todo verde"; exit 0; } || { echo "❌ instinct-observer-catalogo: $fallos fallo(s)"; exit 1; }
