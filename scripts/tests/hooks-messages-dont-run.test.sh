#!/usr/bin/env bash
# hooks-messages-dont-run.test.sh — que el TEXTO de un mensaje no EJECUTE nada.
#
# EL DEFECTO QUE CUBRE. En `scripts/hooks/engram-pre-commit.sh` el consejo de recuperación nombra el
# comando entre backticks adentro de un `echo` con comillas DOBLES. Para bash eso no es formato:
# es **sustitución de comando**. Entonces, cada vez que se dispara la guarda del manifest, el
# hook CORRE `engram sync` —justo sobre un repo cuyo índice de memoria está roto— y además le
# BORRA el nombre del comando al consejo: el dev termina leyendo "🔴 NO borres el manifest:
# no lo reconstruye", sin el comando del que habla. Dos daños de un solo par de comillas, y
# ninguno da error.
#
# Se reproduce con un `engram` falso primero en el PATH que registra cada invocación: 2 llamadas
# donde debía haber 1. Peor: la del backtick corre SIN `--project`, así que engram deriva el
# proyecto del basename de la carpeta.
#
# 🔴 DOS CAPAS, y la primera es la que impide el gemelo:
#   C-01 barre TODOS los .sh del repo. Un caso atado a cuatro números de línea no vería
#        el mismo defecto en el archivo de al lado.
#   C-02/C-03 prueban la EJECUCIÓN y el TEXTO, no la sintaxis: un mensaje puede quedar bien
#        escrito y seguir corriendo algo, y un backtick escapado puede seguir comiéndose la palabra.
#
# Sin red.

set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
HOOK="$RAIZ/scripts/hooks/engram-pre-commit.sh"
source "$RAIZ/scripts/tests/lib/fake-home.sh"
FALLOS=0
ok()  { echo "  ok   — $1"; }
mal() { echo "  MAL  — $1"; FALLOS=$((FALLOS+1)); }

# ── C-01 · ningún echo con comillas dobles trae un backtick sin escapar, en todo el repo ──────
# 🔴 Rojo si se desescapa cualquiera de los backticks de engram-pre-commit.sh.
#
# QUÉ NO MIRA. Lo que git no lleva: `.git*`, `node_modules*`, `scratchpad*`, `.bench*` y `artifacts*`, a cualquier altura
# (`scratchpad/` guarda copias enteras del repo, y sus mensajes no son código del arnés). `.git*` saltea también `.github/`
# y `.githooks/`, que git sí lleva: un guion de shell que se sume ahí no se mira. Tampoco las casas de laboratorio
# de las otras suites, `.advisors/portables-home-*` y `.advisors/public-ci-home-*`: un guion que una suite deje escrito
# ahí no se mira. El resto de `.advisors` sí.
# 🔴 Esas carpetas se PODAN (se sacan de `dn`), no se saltean al leerlas: cada casa trae un enlace al propio clon, que en
#    Windows es una unión de carpetas. El recorrido la sigue, vuelve a entrar al repo por cada casa y no termina.
barrer() { # <carpeta> — cuántos mensajes hay, y una línea por cada uno
  python3 - "$1" <<'PY'
import re, os, sys
raiz = sys.argv[1]
NO_VIAJA = ('.git', 'node_modules', 'scratchpad', '.bench', 'artifacts')
CASAS = ('portables-home-', 'public-ci-home-')
hits = []
for dp, dn, fn in os.walk(raiz):
    fuera = NO_VIAJA + (CASAS if os.path.basename(dp) == '.advisors' else ())
    dn[:] = [d for d in dn if not d.startswith(fuera)]
    for f in fn:
        if not f.endswith(('.sh', '.bash')): continue
        p = os.path.join(dp, f)
        try: lineas = open(p, encoding='utf8', errors='replace').read().split('\n')
        except OSError: continue
        for i, l in enumerate(lineas, 1):
            m = re.search(r'echo\s+(-[a-zA-Z]+\s+)?"([^"]*)"', l)
            if not m: continue
            if re.search(r'(?<!\\)`', m.group(2)):
                hits.append(f"{os.path.relpath(p, raiz)}:{i}")
print(len(hits))
for h in hits: print("   ", h)
PY
}
SALIDA=$(barrer "$RAIZ")
N=$(echo "$SALIDA" | head -1)
if [ "$N" = "0" ]; then
  ok "C-01 ningún mensaje del repo ejecuta lo que nombra (0 backticks sin escapar en echo \"…\")"
else
  mal "C-01 hay $N mensaje(s) que EJECUTAN el comando que nombran en vez de mostrarlo:"
  echo "$SALIDA" | tail -n +2
fi

# ── C-01b · el barrido saltea las casas de las otras suites, y nada más que eso ───────────────
# 🔴 Rojo si se vuelve a entrar a las casas (en Windows no termina), o si por podarlas se deja de mirar todo `.advisors`
#    o una carpeta con ese nombre en otro lado.
J=$(mktemp -d)
COMILLA='`'   # aparte: escrito entero, el mensaje de prueba lo cuenta C-01 en este mismo archivo
for D in .advisors/portables-home-1/h1 .advisors/public-ci-home-1 scratchpad/x .advisors/otra scripts/portables-home-1; do
  mkdir -p "$J/$D"; printf 'echo "corré %salgo%s"\n' "$COMILLA" "$COMILLA" > "$J/$D/a.sh"
done
VISTOS=$(barrer "$J" | tail -n +2 | tr -d ' \r' | tr '\\' '/' | sort | tr '\n' ' ')
if [ "$VISTOS" = ".advisors/otra/a.sh:1 scripts/portables-home-1/a.sh:1 " ]; then
  ok "C-01b el barrido no entra a las casas de las otras suites, y mira lo demás de .advisors"
else
  mal "C-01b el barrido vio: ${VISTOS:-nada}"
fi
rm -rf "$J"

# ── Banco para C-02/C-03: repo de juguete con el manifest roto y un `engram` falso en el PATH ──
montar() {
  local T="$1"
  mkdir -p "$T/bin" "$T/repo/.engram"
  # el engram falso registra sus argumentos y no hace nada
  printf '#!/bin/sh\nprintf "%%s\\n" "$*" >> "%s/llamadas.txt"\nexit 0\n' "$T" > "$T/bin/engram"
  chmod +x "$T/bin/engram"
  git init -q -b main "$T/repo"
  echo 'proyecto-de-prueba' > "$T/repo/.engram-project"
  # manifest CON marcadores de conflicto → dispara la guarda que imprime el consejo
  printf '<<<<<<< HEAD\n{"a":1}\n=======\n{"a":2}\n>>>>>>> otra\n' > "$T/repo/.engram/manifest.json"
  ( cd "$T/repo" && git add -A && git -c user.email=b@b -c user.name=b commit -q -m base ) >/dev/null 2>&1
}

correr_hook() {
  local T="$1"
  # HOME de la prueba: la arma fake_home_create antes de montar; la constancia del freno
  # no va al frenos.jsonl real del dev.
  # 🔴 La prueba declara lo que necesita: la integración de engram PRENDIDA (TYCON_ENGRAM_HOOK=1, el interruptor del
  # propio hook). En la copia pública nace apagada (el perfil del equipo no viaja): sin esto el hook
  # sale sin hacer nada y C-02, C-03 y C-05 dan rojo.
  ( cd "$T/repo" && PATH="$T/bin:$PATH" ENGRAM_BIN="$T/bin/engram" TYCON_ENGRAM_HOOK=1 \
      bash "$HOOK" <<< '{"tool_input":{"command":"git commit -m prueba"}}' ) > "$T/salida.txt" 2>&1
  echo $?
}

# ── C-02 · el mensaje no dispara una invocación de más ────────────────────────────────────────
# 🔴 Rojo si se desescapa el backtick de la línea del consejo: 2 llamadas en vez de 1.
T=$(mktemp -d); fake_home_create "$T/casa" || exit 1; montar "$T"
RC=$(correr_hook "$T")
LLAMADAS=$(wc -l < "$T/llamadas.txt" 2>/dev/null | tr -d ' '); LLAMADAS=${LLAMADAS:-0}
SIN_PROJECT=$(grep -c -- '--project' "$T/llamadas.txt" 2>/dev/null || echo 0)
if [ "$LLAMADAS" = "1" ] && [ "$SIN_PROJECT" = "1" ]; then
  ok "C-02 una sola invocación de engram, y con --project (el hook, no el mensaje)"
else
  mal "C-02 engram se invocó $LLAMADAS vez/veces ($SIN_PROJECT con --project) — el texto del mensaje está ejecutando"
  sed 's/^/       llamada: /' "$T/llamadas.txt" 2>/dev/null
fi

# ── C-03 · el consejo conserva el comando del que habla ───────────────────────────────────────
# El otro daño del mismo defecto, y el que sufre el dev: la sustitución se come la palabra y el
# consejo de recuperación queda con un hueco justo donde iba lo que hay que tipear.
if grep -q 'engram sync' "$T/salida.txt"; then
  ok "C-03 el consejo nombra el comando (no se lo comió la sustitución)"
else
  mal "C-03 el consejo perdió el nombre del comando — el dev lee un consejo sin el comando"
  grep -iE 'manifest|reconstruye' "$T/salida.txt" | head -2 | sed 's/^/       /'
fi
[ "$RC" = "0" ] && ok "C-04 el hook sigue siendo fail-open (exit 0)" || mal "C-04 el hook frenó (exit $RC) — era fail-open"
# ── C-05 · la constancia del manifest roto va a la HOME de la prueba ─────────────
# El hook deja «no pude medir» en frenos.jsonl, que sube al buzón y alimenta el tablero: en la HOME real
# sería una constancia falsa por corrida. Evidencia POSITIVA: sin HOME temporal, la constancia no aparece acá.
if [ "$(fake_home_count frenos.jsonl '"freno":"engram-manifest"')" -gt 0 ]; then
  ok "C-05 la constancia engram-manifest quedó en la HOME de la prueba, no en la real"
else
  mal "C-05 🔴 la constancia engram-manifest no está en la HOME de la prueba: fue al frenos.jsonl real del dev"
fi
rm -rf "$T"

echo
if [ "$FALLOS" -gt 0 ]; then echo "FALLARON $FALLOS chequeo(s)"; exit 1; fi
echo "todo verde"
exit 0
