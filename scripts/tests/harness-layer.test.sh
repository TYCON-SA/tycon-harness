#!/usr/bin/env bash
# harness-layer.test.sh — la capa privada: calcularla sobre un interno que agrega archivos (T5).
#
# Lo que no se puede perder:
#   · El arnés ya no clasifica lo que publica un commit interno. Con un interno que agrega archivos, `layer.js compute`
#     no puede saber si alguno es «de otra versión»: sale 1, lo dice («no pude saber qué publica el commit interno …
#     el arnés ya no clasifica …: la capa no se apila») y no escribe la lista. Nunca apila a ciegas.
#
# Laboratorio: repos de juguete en un temporal (git de verdad) y el exportador de juguete. Nunca ~/.claude.
# 🔴 Sin pipes sobre el comando medido.
set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LAYER="$RAIZ/scripts/setup/harness/layer.js"
TOY="$RAIZ/scripts/tests/fixtures/toy-exporter.js"
FALLOS=0
ok()  { echo "  ok   — $1"; }
mal() { echo "  MAL  — $1"; FALLOS=$((FALLOS+1)); }
BASE="$(mktemp -d)"
# la guarda común (el nombre viejo del lugar sale de place.js). Escrita a mano, con la ruta de bash dentro del texto de
# `node -p`, en Windows node no cargaba place.js, el nombre salía vacío y la guarda frenaba cualquier carpeta
node "$RAIZ/scripts/tests/lib/lab-guard.js" "$BASE" harness-layer || exit 1
trap 'rm -rf "$BASE"' EXIT
for v in $(env | sed -n 's/^\(GIT_[A-Z_]*\)=.*/\1/p'); do unset "$v"; done
export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
export GIT_AUTHOR_NAME=lab GIT_AUTHOR_EMAIL=lab@example.invalid GIT_COMMITTER_NAME=lab GIT_COMMITTER_EMAIL=lab@example.invalid

if [ ! -f "$LAYER" ]; then echo "  MAL  — no existe scripts/setup/harness/layer.js"; echo "❌ harness-layer: 1 fallo(s)"; exit 1; fi

g() { local d="$1"; shift; git -c core.autocrlf=false -c commit.gpgsign=false -c init.defaultBranch=main -c core.hooksPath=/dev/null -C "$d" "$@"; }
put() { mkdir -p "$(dirname "$1/$2")"; printf '%s\n' "$3" > "$1/$2"; }

# ── el interno unido de juguete ──────────────────────────────────────────────────────────────────────────────────────
INTERNO="$BASE/interno"; mkdir -p "$INTERNO"; g "$INTERNO" init -q
put "$INTERNO" .gitignore $'node_modules/\n**/.advisors/*'
put "$INTERNO" .githooks/pre-commit $'#!/usr/bin/env bash\necho despachador'
put "$INTERNO" guides/guia.md 'una guía pública'
put "$INTERNO" guides/maintaining/guia-de-quien-mantiene.md 'una guía pública de quien mantiene'
put "$INTERNO" guides/guide-update-proposals.md 'la guía de propuestas (privada, suelta en una carpeta pública)'
put "$INTERNO" guides/despues-igual.md 'privado hoy; la versión siguiente lo publica igual'
put "$INTERNO" guides/despues-distinto.md 'privado hoy; la versión siguiente lo publica con otro contenido'
put "$INTERNO" scripts/tests/suites.json $'{\n  "diarias": [],\n  "interna": true\n}'
put "$INTERNO" scripts/herramienta-privada.sh $'#!/usr/bin/env bash\necho privada'; chmod 755 "$INTERNO/scripts/herramienta-privada.sh"
put "$INTERNO" skills/publica/SKILL.md 'una skill pública'
put "$INTERNO" tasks/tarea.md 'una tarea'
put "$INTERNO" tasks/vieja.md 'la versión siguiente la borra'
put "$INTERNO" tasks/vieja-editada.md 'la versión siguiente la borra, pero alguien la editó'
put "$INTERNO" .dashboard/sdlc-stage-2026-10-01.json '{"punto":"del día"}'
# qué publica el interno: su lista blanca de juguete deja afuera lo privado suelto en guides/ y scripts/; el resto
# de lo privado (tasks/, .dashboard/, guides/maintaining/) ya lo dejan afuera las exclusiones fijas del exportador
put "$INTERNO" scripts/publishing/allowlist.json '{ "packages": { "core": {
  "arnes": { "in": ["**"], "out": [
    { "glob": "guides/despues-*.md", "reason": "privados hoy: la versión siguiente los publica" },
    { "glob": "scripts/herramienta-privada.sh", "reason": "una herramienta privada suelta en scripts/" } ] },
  "agent-skills": { "in": ["**"], "out": [] } } } }'
cp "$RAIZ/scripts/tests/fixtures/layer-lab-table.json" "$INTERNO/scripts/publishing/replacements.json"
g "$INTERNO" add -A
g "$INTERNO" commit -q -m 'interno v1'
PRIVADOS="tasks/,.dashboard/,guides/guide-update-proposals.md,guides/despues-igual.md,guides/despues-distinto.md,scripts/herramienta-privada.sh"
node "$TOY" --internal "$INTERNO" --out "$BASE/publico" --leave-out "$PRIVADOS" --transform scripts/tests/suites.json:suites-json >/dev/null \
  || mal "T5 el exportador de juguete falló"

ARBOL="$BASE/arbol"
g "$BASE" clone -q "$BASE/publico" "$ARBOL"
SALIDA="$(node "$LAYER" compute --internal "$INTERNO" --public "$ARBOL" --out "$BASE/capa-1.json" 2>&1)"; RC=$?
[ "$RC" = 1 ] && ok "T5 compute con agregados sale 1" || mal "T5 compute con agregados: rc $RC: $SALIDA"
case "$SALIDA" in
  *"no pude saber qué publica el commit interno"*"ya no clasifica"*"la capa no se apila"*) ok "T5 dice que no puede saber qué publica el interno y que no apila" ;;
  *) mal "T5 compute no dice por qué no apila: $SALIDA" ;;
esac
[ ! -e "$BASE/capa-1.json" ] && ok "T5 no escribe la lista" || mal "T5 escribió la lista sin poder calcularla"

if [ "$FALLOS" = 0 ]; then echo "✅ harness-layer: todo verde"; exit 0; fi
echo "❌ harness-layer: $FALLOS fallo(s)"; exit 1
