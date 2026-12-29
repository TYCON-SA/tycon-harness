#!/usr/bin/env bash
# pre-commit-stories.test.sh — que el pre-commit de ESTE repo lintee las stories.
#
# EL AGUJERO QUE CIERRA. Una regla nueva del lint de frontmatter (`followup_reason:`) vive adentro de
# `lint-story-frontmatter.js` y llega al pre-commit de todos los repos sin tocar ningún hook, pero sólo si el
# pre-commit llama al lint. Si el de este repo corriera sólo `build/check.js`, y encima únicamente cuando el commit
# tocara `adapters/|build/|scripts/controls-bench/|scripts/hooks/|…`, un commit de `specs/` saldría por el `exit 0`
# sin mirar nada, y la regla del arnés no se aplicaría al propio arnés.
#
# 🔴 LOS DOS CASOS QUE SOSTIENEN LA PIEZA, y ninguno se puede perder:
#    · el que FRENA (story rota → exit 1): sin él, el arreglo se puede borrar y todo sigue verde;
#    · el que NO frena (stories sanas, y un commit sin `.md` → exit 0): sin él, el control se
#      apaga a la semana. Las stories sanas del repo y sus `.md` pasan.
#
# El banco es un repo de juguete con la MISMA estructura relativa, y se corre el hook REAL de
# `.githooks/pre-commit` — no una copia de su lógica.

set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# las carpetas que van en un JSON que lee node: en Windows, en su forma (C:/…), no la de bash (/tmp/…)
. "$RAIZ/scripts/tests/lib/native-path.sh"
# `.githooks/pre-commit` sólo llama a `.githooks/pre-commit-checks`, que trae los controles: cuál copiar lo elige
# scripts/tests/lib/pre-commit-hook.js, como en githook-livefire.test.sh.
# Si el ayudante falla, lo que diga se ve (no se tapa su salida de error) y queda el nombre de siempre.
HOOK="$(node "$RAIZ/scripts/tests/lib/pre-commit-hook.js" harness "$RAIZ")"
[ -n "$HOOK" ] || HOOK="$RAIZ/.githooks/pre-commit"
FALLOS=0
ok()  { echo "  ok   — $1"; }
mal() { echo "  MAL  — $1"; FALLOS=$((FALLOS+1)); }

[ -f "$HOOK" ] || { echo "  MAL  — no encontré $HOOK"; exit 1; }

STORY_SANA='---
story: "9.9"
epic: "9"
status: draft
---

# Story 9.9 — de juguete

## Acceptance Criteria
1. algo
'

# Frontmatter SIN el `---` de cierre: el modo de falla original, el que deja la story
# invisible para el validator, el backfill, los scripts de status y el hook de DoD — sin dar error.
STORY_ROTA='---
story: "9.8"
epic: "9"
status: draft

# Story 9.8 — de juguete, rota

## Acceptance Criteria
1. algo
'

# ── Banco: repo de juguete con el hook y lo que el lint necesita, en las MISMAS rutas ─────────
montar() {
  local T="$1"
  mkdir -p "$T/repo/.githooks" "$T/repo/scripts" "$T/repo/specs"
  cp "$HOOK" "$T/repo/.githooks/pre-commit"
  # El lint viaja con `scripts/lib/` y NO se copia el reemplazo de su ruta vieja: así el hook y el
  # portón (C-06/C-07, T25) tienen que resolverlo en su ruta nueva — con el reemplazo al lado, un `require` viejo
  # seguiría andando y la prueba no lo vería.
  cp -R "$RAIZ/scripts/lib" "$T/repo/scripts/" 2>/dev/null
  cp -R "$RAIZ/scripts/metrics" "$T/repo/scripts/" 2>/dev/null
  cp -R "$RAIZ/scripts/ci" "$T/repo/scripts/" 2>/dev/null   # el portón, para C-06/C-07
  # la suite mide el lint y el cierre de las historias, no los modos de trabajo: en el banco sus tres fechas van apagadas,
  # sean las que sean las del arnés (con las fechas prendidas, el mismo gancho lo mide C-36 de githook-livefire.test.sh)
  local dates="$T/repo/scripts/lib/modes-launch.js"
  sed -E 's/^(const MODES_(FROM_HARNESS|FROM_PRODUCTS|PLANNED_PRODUCTS) = ).*;/\1null;/' "$RAIZ/scripts/lib/modes-launch.js" > "$dates"
  [ "$(grep -cE '^const MODES_[A-Z_]+ = null;' "$dates")" = 3 ] || { echo "  MAL  — no pude apagar las fechas de los modos en el banco"; exit 1; }
  git init -q -b main "$T/repo"
  ( cd "$T/repo" && git -c user.email=b@b -c user.name=b commit -q --allow-empty -m base )
}

correr_hook() { ( cd "$1/repo" && bash .githooks/pre-commit ) > "$1/out.txt" 2>&1; echo $?; }

# ── caso 1 · una story ROTA en el commit → el hook FRENA ──────────────────────────────────────
# 🔴 Sin el bloque del lint en el hook, da exit 0.
T=$(mktemp -d); montar "$T"
printf '%s' "$STORY_ROTA" > "$T/repo/specs/story-9.8-rota.md"
( cd "$T/repo" && git add specs/story-9.8-rota.md )
RC=$(correr_hook "$T")
if [ "$RC" != "0" ] && grep -q "9.8" "$T/out.txt"; then
  ok "C-01 una story ilegible frena el commit (exit $RC) y el hook la nombra"
else
  mal "C-01 una story ilegible NO frenó (exit $RC) — el lint no está cableado"; sed -n '1,10p' "$T/out.txt"
fi
rm -rf "$T"

# ── caso 1b · la misma story ROTA con espacios y una tilde en el nombre → también FRENA ─────────
# 🔴 Con la lista sin comillas, el nombre se parte en pedazos que no existen y el
# lint sale «0 revisadas · OK»: exit 0.
T=$(mktemp -d); montar "$T"
printf '%s' "$STORY_ROTA" > "$T/repo/specs/story 9.8 ñandú rota.md"
( cd "$T/repo" && git add "specs/story 9.8 ñandú rota.md" )
RC=$(correr_hook "$T")
if [ "$RC" != "0" ] && grep -q "ñandú rota" "$T/out.txt"; then
  ok "C-01b una story ilegible con espacios y tilde en el nombre frena el commit (exit $RC) y el hook la nombra"
else
  mal "C-01b una story ilegible con espacios en el nombre NO frenó (exit $RC) — la lista se parte"; sed -n '1,10p' "$T/out.txt"
fi
rm -rf "$T"

# ── caso 2 · stories SANAS → NO frena ─────────────────────────────────────────────────────────
# El espejo obligatorio: un control que frena lo legítimo se apaga, y se lleva puesto el caso 1.
T=$(mktemp -d); montar "$T"
printf '%s' "$STORY_SANA" > "$T/repo/specs/story-9.9-sana.md"
( cd "$T/repo" && git add specs/story-9.9-sana.md )
RC=$(correr_hook "$T")
[ "$RC" = "0" ] && ok "C-02 una story sana pasa (exit 0)" \
  || { mal "C-02 una story SANA fue frenada (exit $RC)"; sed -n '1,10p' "$T/out.txt"; }
rm -rf "$T"

# ── caso 3 · un commit sin `.md` no paga el costo ─────────────────────────────────────────────
T=$(mktemp -d); montar "$T"
echo 'x' > "$T/repo/nota.txt"
( cd "$T/repo" && git add nota.txt )
RC=$(correr_hook "$T")
if [ "$RC" = "0" ] && ! grep -qi "frontmatter" "$T/out.txt"; then
  ok "C-03 un commit sin .md no dispara el lint"
else
  mal "C-03 un commit sin .md disparó el lint (exit $RC)"; sed -n '1,10p' "$T/out.txt"
fi
rm -rf "$T"

# ── caso 4 · sin el lint en disco: avisa y NO frena ───────────────────────────────────────────
# Fail-open RUIDOSO, igual que el snippet canónico de la cabecera del lint: un pre-commit que
# frena a todo el equipo porque falta un archivo se desactiva con --no-verify el mismo día.
T=$(mktemp -d); montar "$T"
rm -f "$T/repo/scripts/lib/lint-story-frontmatter.js"
printf '%s' "$STORY_ROTA" > "$T/repo/specs/story-9.8-rota.md"
( cd "$T/repo" && git add specs/story-9.8-rota.md )
RC=$(correr_hook "$T")
if [ "$RC" = "0" ] && grep -qiE "lint|frontmatter" "$T/out.txt"; then
  ok "C-04 sin el lint en disco: avisa y deja pasar (exit 0)"
else
  mal "C-04 sin el lint: exit $RC y/o sin aviso — o frena de más, o se saltea en silencio"; sed -n '1,10p' "$T/out.txt"
fi
rm -rf "$T"

# ── caso 5 · las stories legítimas pasan ──────────────────────────────────────────────────────
# La medición que sostiene que esto sea BLOQUEANTE y no sólo avise. Si un día deja de valer, el
# arreglo hay que reconsiderarlo — no bajarle el volumen a este caso.
# Un repo con stories propias (specs/, como el de mantenimiento) se mide con las suyas. El público no trae stories:
# ahí se mide con stories de muestra que arma esta prueba, una por cada forma que un commit legítimo trae (la mínima,
# con id compuesto, con bloque `pipelines:`, la que sigue a otra con su causa, con finales de línea de Windows). Una
# regla nueva del lint que rechace alguna de estas formas frenaría commits legítimos: eso pone este caso en rojo.
if [ -d "$RAIZ/specs" ]; then
  if node "$RAIZ/scripts/lib/lint-story-frontmatter.js" >/dev/null 2>&1; then
    ok "C-05 todas las stories reales del repo pasan el lint (por eso entra bloqueante)"
  else
    mal "C-05 hay stories del repo que NO pasan el lint — el hook estaría frenando commits legítimos"
  fi
else
  M5="$(mktemp -d)"; mkdir -p "$M5/repo/specs/stories"
  printf '%s' "$STORY_SANA" > "$M5/repo/specs/stories/story-9.9-minima.md"
  printf '%s\n' '---' 'story: 1.3-B-frontend' 'epic: "1"' 'status: ready-for-dev' 'title: "Una story con id compuesto: y dos puntos"' '---' '' '# Story 1.3-B' '' '## Acceptance Criteria' '1. algo' > "$M5/repo/specs/stories/story-1.3-B-frontend.md"
  printf '%s\n' '---' 'story: "4.2"' 'epic: "4"' 'status: in-progress' 'pipelines:' '  A-backend:' '    status: done' '    tests_pending: []' '  B-frontend:' '    status: blocked' '---' '' '# Story 4.2' '' '## Acceptance Criteria' '1. algo' > "$M5/repo/specs/stories/story-4.2-tandas.md"
  printf '%s\n' '---' 'story: "4.3"' 'epic: "4"' 'status: draft' 'followup_of: "4.2"' 'followup_reason: descubrimiento' '---' '' '# Story 4.3' '' '## Acceptance Criteria' '1. algo' > "$M5/repo/specs/stories/story-4.3-sigue.md"
  printf '%s' "$STORY_SANA" | sed 's/9\.9/9.6/g' | perl -pe 's/\n/\r\n/' > "$M5/repo/specs/stories/story-9.6-crlf.md"
  ( cd "$M5/repo" && STORIES_DIR="$M5/repo/specs/stories" node "$RAIZ/scripts/lib/lint-story-frontmatter.js" ) > "$M5/out.txt" 2>&1; RC5=$?
  if [ "$RC5" = "0" ] && grep -q " 5 revisadas" "$M5/out.txt"; then
    ok "C-05 las 5 stories de muestra, una por cada forma legítima, pasan el lint (por eso entra bloqueante)"
  else
    mal "C-05 alguna story de muestra con una forma legítima NO pasa el lint (exit $RC5) — el hook estaría frenando commits legítimos"; sed -n '1,10p' "$M5/out.txt"
  fi
  rm -rf "$M5"
fi

# ── C-06 · el PORTÓN también corre al commitear: una story a `done` sin evidencia FRENA ──────
# 🔴 Sin el bloque del portón en el hook, exit 0. El freno equivalente vive en un hook de Claude Code,
# así que un commit desde la terminal, VS Code, Codex o la web de ADO se lo saltearía sin rastro.
T=$(mktemp -d); montar "$T"
printf '%s' "$STORY_SANA" | sed 's/^status: draft/status: in-progress/' > "$T/repo/specs/story-9.9-sana.md"
( cd "$T/repo" && git add specs/story-9.9-sana.md && git -c user.email=b@b -c user.name=b commit -q -m "nace" )
printf '%s' "$STORY_SANA" | sed 's/^status: draft/status: done/' > "$T/repo/specs/story-9.9-sana.md"
( cd "$T/repo" && git add specs/story-9.9-sana.md )
RC=$(correr_hook "$T")
# La aserción exige la REGLA que rechazó (`sin-evidencia-de-cierre`), no una palabra suelta: la salida
# VERDE del portón también dice «tycon-ci-gate», y el pie de error del lint dice «evidencia» — con el
# grep laxo, un portón mutado a «línea verde + exit 1» y un lint roto sobre una story sana pasarían
# los dos por este caso.
# T25 R3_CiGate_RequiresLib: el banco no lleva el reemplazo de la ruta vieja del lint, así que
# el portón sólo llega a juzgar si su `require` del detector apunta a `scripts/lib/`.
if [ "$RC" != "0" ] && grep -q "sin-evidencia-de-cierre" "$T/out.txt"; then
  ok "C-06 (T25 R3_CiGate_RequiresLib) una story a done SIN evidencia ni revisores frena en el commit (exit $RC)"
else
  mal "C-06 (T25 R3_CiGate_RequiresLib) una story a done sin evidencia NO frenó (exit $RC) — el portón no corre al commitear"; sed -n '1,8p' "$T/out.txt"
fi
rm -rf "$T"

# ── C-07 · …y con su evidencia y su exención declarada, pasa (el espejo) ────────────────────
# Cada exención lleva su razón escrita (`<campo>_reason`): sin ella el portón frena desde EXEMPT_REASON_FROM.
T=$(mktemp -d); montar "$T"
printf '%s' "$STORY_SANA" | sed 's/^status: draft/status: in-progress/' > "$T/repo/specs/story-9.9-sana.md"
( cd "$T/repo" && git add specs/story-9.9-sana.md && git -c user.email=b@b -c user.name=b commit -q -m "nace" )
printf '%s' "$STORY_SANA" | sed 's/^status: draft/status: done\ndod_runtime_exempt: true\ndod_runtime_exempt_reason: prueba\nadvisors_exempt: true\nadvisors_exempt_reason: prueba/' > "$T/repo/specs/story-9.9-sana.md"
# sin la constancia del dueño en el repo (.tycon/exemptions.jsonl), las exenciones agregadas frenan
( cd "$T/repo" && git add specs/story-9.9-sana.md )
RC=$(correr_hook "$T")
if [ "$RC" != "0" ] && grep -q "exencion-sin-constancia" "$T/out.txt"; then
  ok "C-07 las exenciones agregadas sin su constancia en el repo frenan (exit $RC)"
else
  mal "C-07 las exenciones sin constancia no frenaron (exit $RC)"; sed -n '1,8p' "$T/out.txt"
fi
mkdir -p "$T/repo/.tycon"
# cada constancia con el cuadro del dueño, como la escribe la firma de la exención: la regla del cuadro frena sin él
node -e 'const s = require(process.argv[1]); const c = require("crypto");
  const linea = (campo) => JSON.stringify(s.conCuadro({ story: "9.9", campo, archivo: "specs/story-9.9-sana.md", via: "prueba" },
    s.aprobacionDe({ codigo: 0, via: "click", registro: { aprobacion: c.createHash("sha256").update("prueba-" + campo).digest("hex"), ts: "2026-08-25T12:00:00Z" } }, campo)));
  process.stdout.write(linea("dod_runtime_exempt") + "\n" + linea("advisors_exempt") + "\n");' "$RAIZ/scripts/lib/signed-record-approval.js" > "$T/repo/.tycon/exemptions.jsonl"
( cd "$T/repo" && git add .tycon/exemptions.jsonl )
RC=$(correr_hook "$T")
[ "$RC" = "0" ] && ok "C-07 (T25 R3_CiGate_RequiresLib) con las exenciones declaradas y su constancia pasa (exit 0)" || { mal "C-07 (T25 R3_CiGate_RequiresLib) frenó una story con exenciones declaradas y su constancia (exit $RC)"; sed -n '1,8p' "$T/out.txt"; }
rm -rf "$T"

# ── C-08 · la story se RENOMBRA (`git mv`) y cierra en el mismo commit → el portón la ve igual ─
# 🔴 Con `--diff-filter=ACM` el rename (R) no entra en CHANGED_MD y el hook sale 0
# mudo — ni lint ni portón — con `status: done` sin evidencia.
T=$(mktemp -d); montar "$T"
printf '%s' "$STORY_SANA" | sed 's/^status: draft/status: in-progress/' > "$T/repo/specs/story-9.9-sana.md"
( cd "$T/repo" && git add specs/story-9.9-sana.md && git -c user.email=b@b -c user.name=b commit -q -m "nace" )
( cd "$T/repo" && git mv specs/story-9.9-sana.md specs/story-9.9-renombrada.md )
printf '%s' "$STORY_SANA" | sed 's/^status: draft/status: done/' > "$T/repo/specs/story-9.9-renombrada.md"
( cd "$T/repo" && git add specs/story-9.9-renombrada.md )
RC=$(correr_hook "$T")
if [ "$RC" != "0" ] && grep -q "sin-evidencia-de-cierre" "$T/out.txt"; then
  ok "C-08 una story renombrada y cerrada en el mismo commit también frena (exit $RC)"
else
  mal "C-08 el rename dejó al portón sin correr (exit $RC)"; sed -n '1,8p' "$T/out.txt"
fi
rm -rf "$T"

# ── C-09 · `review → done` sin evidencia: el hook AVISA y deja pasar ──────
# 🔴 Si el portón `--staged` frenara (exit 1) la misma transición que el hook del skill deja pasar avisando,
# la decisión de sólo avisar viviría en una sola de las dos copias.
T=$(mktemp -d); montar "$T"
printf '%s' "$STORY_SANA" | sed 's/^status: draft/status: review/' > "$T/repo/specs/story-9.9-sana.md"
# El commit de armado va SIN hooks (`core.hooksPath=/dev/null`): el hooksPath global delega en el
# pre-commit del repo, que rechazaría «(nueva) → review» sin evidencia — y entonces HEAD nunca
# tendría la story en review, y lo que se juzgaría sería «(nueva) → done», que frena bien.
( cd "$T/repo" && git add specs/story-9.9-sana.md && git -c core.hooksPath=/dev/null -c user.email=b@b -c user.name=b commit -q -m "en review" )
printf '%s' "$STORY_SANA" | sed 's/^status: draft/status: done/' > "$T/repo/specs/story-9.9-sana.md"
( cd "$T/repo" && git add specs/story-9.9-sana.md )
RC=$(correr_hook "$T")
if [ "$RC" = "0" ] && grep -q "AVISO" "$T/out.txt" && grep -q "sin-evidencia-de-cierre" "$T/out.txt"; then
  ok "C-09 review → done sin evidencia: avisa nombrando la regla y deja pasar (exit 0)"
else
  mal "C-09 review → done: exit $RC (tiene que avisar, no frenar)"; sed -n '1,8p' "$T/out.txt"
fi
# …y con la llave, frena — la misma llave que el hook del skill
RC=$( ( cd "$T/repo" && TYCON_REVIEW_A_DONE=block bash .githooks/pre-commit ) > "$T/out2.txt" 2>&1; echo $? )
[ "$RC" != "0" ] && ok "C-09b con TYCON_REVIEW_A_DONE=block frena (exit $RC)" || { mal "C-09b con la llave no frenó"; sed -n '1,6p' "$T/out2.txt"; }
# C-10 · PARIDAD con el hook del skill sobre la MISMA transición: los dos avisan, ninguno frena.
# Las skills se buscan como en todo el arnés (TYCON_SKILLS_DIR › el propio clon si es unido › las instaladas).
SKILL_HOOK="$(node "$RAIZ/scripts/lib/skills-dir.js" --skills)/tycon-pipeline/scripts/on-pre-commit.js"
if [ -f "$SKILL_HOOK" ]; then
  H2=$(mktemp -d)
  RCS=$( printf '{"hook_event_name":"PreToolUse","tool_name":"Bash","session_id":"pcs","cwd":"%s","tool_input":{"command":"git commit -m x"}}' "$(native_path "$T/repo")" \
        | HOME="$H2" node "$SKILL_HOOK" > "$T/skill.txt" 2>&1; echo $? )
  if [ "$RCS" = "0" ] && grep -q "AVISO" "$T/skill.txt"; then
    ok "C-10 paridad: el hook del skill también avisa y deja pasar la misma transición (exit 0)"
  else
    mal "C-10 paridad rota: el hook del skill dio exit $RCS sobre la misma transición"; sed -n '1,6p' "$T/skill.txt"
  fi
  rm -rf "$H2"
else
  echo "  ⚠️   — C-10 paridad NO verificada: no está $SKILL_HOOK (máquina sin el arnés). No es un verde."
fi
rm -rf "$T"


echo
if [ "$FALLOS" -gt 0 ]; then echo "FALLARON $FALLOS chequeo(s)"; exit 1; fi
echo "todo verde"
exit 0
