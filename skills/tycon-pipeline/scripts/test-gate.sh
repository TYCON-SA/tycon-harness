#!/usr/bin/env bash
# =============================================================================
# tycon-pipeline — Test Gate (cierre de «Correr las pruebas»)
# =============================================================================
# Corre la suite de tests + coverage UNA SOLA VEZ y persiste el resultado como
# artefacto machine-parseable.
#
#   - El advisor tycon-plugin-tests-coverage LEE este artefacto (sin Bash): nunca corre la
#     suite. Así la suite no se repite dentro del fan-out del paso de revisores ni corre en paralelo con
#     subagentes, que es lo que congela la máquina.
#   - El gate de coverage 75% sale del parseo del cobertura.xml / coverage-final.json real,
#     no de una afirmación del LLM.
#   - marker.checks.tests se setea vía `marker.js run-check` (exit code real,
#     provenance=run-check, gates.log) — el Stop-gate autónomo lee ground-truth.
#
# Uso:
#   test-gate.sh <repo-dir> [story-id|story-path] [subdir] [--touched]
#
#   `--touched` (el paso «Correr las pruebas»): vitest, jest y dotnet corren sólo las pruebas de lo tocado
#   (lib/touched-filter.js) y la constancia lo dice en `filtered_run`. La completa corre al salir de los revisores, sin
#   la opción: suite-freshness.js da STALE con un verde filtrado y «Preparar el pull request» no cierra con él.
#
#   Detecta el stack: *.csproj → dotnet test --collect; package.json con vitest
#   → npx vitest run --coverage; las de lib/test-runners.js (pytest, Playwright…). Un solo proyecto con pruebas en una
#   subcarpeta se corre con ese alcance. Escribe:
#     <repo>/.advisors/tests-result.json   ← el artefacto que lee el advisor
#
#   En un repo con MÁS DE UN proyecto testeable, el alcance se DEDUCE de los
#   archivos que la story declara (`files_to_create`/`files_to_modify`) o, si no
#   hay story, del diff real. Si no se puede deducir, FRENA (exit 4) en vez de
#   elegir mal. Ver `lib/test-scope.js`.
#   Pasar la RUTA de la story en $2 (en vez del id) habilita la deducción por
#   declaración y saca el id del frontmatter. Una ruta que no se encuentra frena (2): una relativa se lee desde la
#   carpeta en que se lanza el portón.
#
# Exit: el exit code REAL de la suite (0 verde, !=0 rojo) · 2 la story del argumento no está (no se corrió NADA)
#       · 3 «sin medir»: no reconoce ninguna herramienta de pruebas
#       (deja tests-result.json con `no_stack` y el motivo en llano, y el check `tests` en `sin-medir`)
#       · 4 alcance ambiguo (no se corrió NADA) · 5 falta la herramienta que corre las
#       pruebas, `npx`, `dotnet` o `npm` (no se corrió NADA)
#       · 6 la suite salió 0 sin ninguna prueba corrida, o sin informe que lo cuente (no es verde).
#       · 7 «sin acotar»: la corrida del repo hermano no pudo acotarse a lo tocado (no se sabe qué se tocó, o ninguna
#       suite lo lee) y no corrió nada: no es verde ni rojo; la cubre la CI del pedido (esta máquina no comprueba que salga verde).
#       · 8 «entorno sin preparar»: el entorno de pruebas que declara la organización para el repo no quedó listo y no
#       se corrió NADA (lib/test-environment.js; tests-result.json con `env_not_ready` y el motivo)
#
# Sin `python3`, `timeout` ni `realpath`: en Windows no son
# requisito. El informe es lib/test-gate-report.js.
#
# Coverage sobre archivos NUEVOS (git diff --diff-filter=A + untracked): el
# umbral 75% (TEST-W2) NO bloquea acá — queda en el artefacto y el advisor lo
# reporta como WARNING con cita al archivo.
# =============================================================================
set -uo pipefail

# 🔴 Lanzado DENTRO de `node --test` (una prueba que corre este gate), el hijo heredaría NODE_TEST_CONTEXT y el
# `node --test` de la suite escribiría en el formato interno de Node, no el resumen `ℹ tests N`: el informe no contaría
# ninguna prueba y quedaría verde. Por eso la suite corre como en una terminal.
unset NODE_TEST_CONTEXT

# `--suite <ruta>` (en cualquier lugar de los argumentos): corre sólo esa suite de suites.json, con el mismo ambiente que
# la corrida completa. Es la que se repite primero después de un rojo (ver «Primero la suite que falló», en la rama de
# suites.json). Se saca antes de leer los posicionales.
SUITE_ONLY=""
# `--touched` (en cualquier lugar de los argumentos): el paso «Correr las pruebas» corre sólo las pruebas de lo tocado
# (lib/touched-filter.js: vitest, jest y dotnet; las demás herramientas corren entero). La suite completa corre una sola
# vez al salir de los revisores, sin `--touched`; «Preparar el pull request» no cierra con un verde filtrado.
TG_TOUCHED=""
# Los argumentos tal cual, para volver a lanzar el portón dentro de su entorno de pruebas (ver «El entorno de pruebas»).
_TG_ORIG=("$@")
_TG_ARGS=()
while [[ $# -gt 0 ]]; do
  if [[ "$1" == "--suite" ]]; then
    [[ -n "${2:-}" ]] || { echo "[test-gate] 🔴 --suite sin ruta: test-gate.sh <repo> [story] --suite <ruta de suites.json>" >&2; exit 2; }
    SUITE_ONLY="$2"; shift 2
  elif [[ "$1" == "--touched" ]]; then
    TG_TOUCHED=1; shift
  else
    _TG_ARGS+=("$1"); shift
  fi
done
set -- ${_TG_ARGS[@]+"${_TG_ARGS[@]}"}

# REPO canonicalizado a ABSOLUTO: la rama
# multi-proyecto embebe los paths de los .csproj en un bash -c que corre tras
# `cd $REPO_RUN` — con un repo-dir relativo dejaban de resolver (MSB1009 falso).
REPO="$(cd "${1:?Falta <repo-dir>}" && pwd)"
STORY_ARG="${2:-}"
STORY_ID="${STORY_ARG:-unknown}"
# Los archivos de trabajo de la corrida van a la carpeta temporal del sistema (TMPDIR), no a /tmp fijo.
TG_TMP="${TMPDIR:-/tmp}"; TG_TMP="${TG_TMP%/}"
# La CLAVE con que se nombra la copia sellada del resultado: el número solo si es único en el
# repo de la story, `<tema>__<número>` si se repite. La calcula lib/evidence-key.js desde la RUTA de la
# story; si no puede decidirla, la copia no se escribe (lo dice el informe) — las pruebas corren igual.
unset TYCON_EVIDENCE_KEY TYCON_EVIDENCE_KEY_FAILED
case "$STORY_ARG" in
  *.md)
    # La corrida del repo hermano no escribe copia sellada: se nombra con la clave de la story y pisaría
    # la del repo de la story. Su resultado viaja en `companions` del artefacto de ese repo.
    if [[ "${TYCON_TEST_GATE_COMPANION:-}" == "1" ]]; then
      export TYCON_EVIDENCE_KEY_FAILED="corrida del repo hermano: la copia sellada es la del repo de la story (su resultado va en companions)"
    elif [[ "${TYCON_TEST_GATE_PART:-}" == "1" ]]; then
      # una parte de una story que toca varios proyectos: la copia sellada es la del total, que escribe correr_partes
      export TYCON_EVIDENCE_KEY_FAILED="parte de una corrida por proyectos: la copia sellada es la del total"
    elif [ ! -f "$STORY_ARG" ]; then
      export TYCON_EVIDENCE_KEY_FAILED="no encontré la story $STORY_ARG"
    else
      if _TG_KEY="$(node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/evidence-key.js" "$STORY_ARG" 2>&1)"; then
        export TYCON_EVIDENCE_KEY="$_TG_KEY"
      else
        export TYCON_EVIDENCE_KEY_FAILED="$_TG_KEY"
      fi
    fi ;;
esac
# El script y sus vecinos (marker.js, lib/) se resuelven desde su PROPIA ubicación,
# no desde $HOME: así el gate funciona en un checkout alternativo del harness y es
# testeable con un HOME falso (los tests le pasan uno para no ensuciar el real).
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MARKER_JS="$SCRIPT_DIR/marker.js"
# Las lecturas de un JSON van juntas en un solo proceso (lib/gate-read.js), no un `node -e` por campo: cada node cuesta su
# arranque. gate-read.js da un valor por campo terminado en NUL, ya sin los saltos del final ni bytes nulos (como `$(…)`);
# `_tg_leer` los deja en las variables nombradas, en orden, y falla si alguno no llega (gate-read.js ausente o roto).
# Un dato del portón que no llegó no se decide en blanco: `_tg_sin_lectura` deja el check `tests` en rojo y sale 1, que
# no es verde ni «sin pruebas» (3). `$2`: el lector que no contestó, si no es gate-read.js. `$3`: 4 sale como «no sé qué
# correr», y los repos hermanos corren al salir.
_tg_leer() { local __v; for __v in "$@"; do IFS= read -r -d '' "$__v" || return 1; done; }
_tg_sin_lectura() {
  local lector="${2:-lib/gate-read.js}" codigo="${3:-1}"
  echo "🔴 [test-gate] no pude leer $1 ($lector no contestó): el portón no decide sin ese dato — no es verde" >&2
  echo "Cómo seguir: volvé a correrlo. Si se repite, es una falla del arnés en esta máquina: decíselo a la persona." >&2
  rm -f "$OUT_FILE"
  marcar_tests_en_rojo "$codigo" "no pude leer $1 ($lector no contestó)"
  borrar_arbol_privado
  [[ "$codigo" == 4 ]] || trap - EXIT
  exit "$codigo"
}
# _tg_split <separador> <texto> — deja los pedazos en _TG_PARTS, partidos adentro de este mismo bash. Una respuesta que ya
# está en una variable no se parte con otro proceso (`< <(printf …)`): uno que entrega vacío o se cae deja la lista en
# nada, y un repo hermano en rojo quedaba sin correr con la puerta en verde. Con \x1f y la coma, un campo vacío en el
# medio se conserva. Casos: tests/test-gate-reads.test.js.
_TG_PARTS=()
_tg_split() {
  local IFS="$1" LC_ALL=C
  set -f   # un pedazo con `*` no se cambia por los archivos de la carpeta
  # shellcheck disable=SC2206
  _TG_PARTS=($2)
  set +f
  return 0
}
GATE_READ="$SCRIPT_DIR/lib/gate-read.js"
OUT_DIR="$REPO/.advisors"
OUT_FILE="$OUT_DIR/tests-result.json"
# Una parte de una story que toca varios proyectos del repo (ver «Varios proyectos tocados»): su artefacto va aparte y
# el de la raíz lo arma la corrida que la lanzó.
if [[ "${TYCON_TEST_GATE_PART:-}" == "1" && -n "${TYCON_TEST_GATE_OUT_FILE:-}" ]]; then OUT_FILE="$TYCON_TEST_GATE_OUT_FILE"; fi
# El umbral lo resuelve el informe: la variable de la máquina, si sirve › la organización › 75. Acá va
# tal cual, vacía si no está, para que el artefacto pueda decir de dónde salió.
COV_MIN="${TYCON_COVERAGE_MIN:-}"
TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

mkdir -p "$OUT_DIR"

# 🔴 Una salida que NO corrió la suite (4 freno, 5 falta el corredor) deja el check `tests` del marcador en ROJO con
# su código, igual que la 6. Sin esto, un verde de una corrida anterior queda en pie y `complete-step run-tests` lo acepta:
# «no pude correr» se dice en el artefacto y también en el marcador. Sin
# corrida activa, run-check no escribe nada. Nunca corta el gate.
# «Sin acotar» se lee de la CONSTANCIA, no del número: un corredor (jest, vitest, npm test, dotnet) o una suite también
# pueden salir 7 porque fallan, y eso es un rojo. Sólo la corrida cruzada de suites.json escribe `unscoped: true`.
es_sin_acotar() {
  node -e 'try{process.exit(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).unscoped===true?0:1)}catch(e){process.exit(1)}' "$1"
}

marcar_tests_en_rojo() {
  local codigo="$1" motivo="$2"
  # TYCON_TEST_GATE_MARK: la marca no corre pruebas y no toma el candado de `run-check`; con el de otra sesión saldría
  # 75 sin escribir, y el verde viejo quedaría en pie.
  ( cd "$REPO" && TYCON_TEST_GATE=1 TYCON_TEST_GATE_MARK=1 node "$MARKER_JS" run-check tests -- \
      node -e 'console.error("test-gate: " + process.argv[1]); process.exit(Number(process.argv[2]))' "$motivo" "$codigo" ) >&2 || true
}

# Una story pasada como ruta que no se encuentra: sin ella el portón no sabe qué tocó la story ni qué rama del hermano
# medir, y seguir sin story daría un verde que no dice nada de ella. Una ruta relativa se lee desde la carpeta en que
# se lanza el portón, no desde el repo.
if [[ "$STORY_ARG" == *.md && ! -f "$STORY_ARG" ]]; then
  echo "[test-gate] 🔴 no encontré la story «${STORY_ARG}» desde $(pwd): sin ella no sé qué tocó ni qué rama medir, y no corro nada. Pasá la ruta absoluta de la story." >&2
  echo "Cómo seguir: volvé a correrlo con la ruta absoluta de la historia." >&2
  marcar_tests_en_rojo 2 "no encontré la story $STORY_ARG: no corrí nada"
  exit 2
fi

# --- El repo hermano ----------------------------------------------
# Una story que vive en este repo y cambia otro declarado en `.tycon/advisors.yaml → evidence.companion_repos` (el repo
# hermano): al SALIR —por cualquiera de las salidas de abajo, también la 3 «sin pruebas acá», porque el repo de la story
# puede no tener suite y el código vivir en el hermano— se corre este mismo gate sobre cada hermano en el que la story
# declara archivos, con el alcance deducido de esos archivos. Sin esto, la suite del hermano no la corre ningún portón
# (por ejemplo, una story que toca dos repos de un producto del equipo).
#   · El resultado de cada hermano va a `companions` del artefacto de ESTE repo, y `all_green` dice el total.
#   · La salida combina: el código de este repo si falló; si no, el del primer hermano que falló. «Sin pruebas» (3) no
#     es falla; un repo sin pruebas con el hermano verde sale 0.
#   · Si el total es rojo, el check `tests` del marcador queda en rojo: la corrida del hermano escribe el suyo al
#     terminar y no puede dejar en verde un repo rojo.
#   · La corrida del hermano no sigue a los hermanos del hermano (TYCON_TEST_GATE_COMPANION=1) ni sella evidencia.
REPO_STORY="$REPO"   # la raíz que recibió el gate; REPO se mueve si hay alcance
# La corrida CRUZADA: la del repo hermano, o la que recibe un repo con la ruta de una story de otro repo (la story en el
# privado y el código en el público). Ahí el marcador es del otro repo: la base de «lo tocado» es la bifurcación y la
# corrida se acota a lo tocado. Va sólo a los comandos que la leen, en su línea: exportada, la heredarían las suites.
TG_CROSS=""
if [[ "${TYCON_TEST_GATE_COMPANION:-}" == "1" ]]; then
  TG_CROSS=1
elif [[ "$STORY_ARG" == *.md && -f "$STORY_ARG" ]]; then
  # Se compara el repo (su carpeta .git común), no el checkout: un worktree del mismo repo no es otro repo.
  # Vacío si git no contesta: con bash 3.2, `cd ""` no falla y devuelve la carpeta misma, que se compararía como otro repo.
  _tg_repo_git() {
    local d
    d="$(cd "$1" 2>/dev/null && git rev-parse --git-common-dir 2>/dev/null)" || return 0
    [[ -n "$d" ]] || return 0
    ( cd "$1" && cd "$d" 2>/dev/null && pwd -P ) || true
  }
  _TG_TOP_REPO="$(_tg_repo_git "$REPO")"
  _TG_TOP_STORY="$(_tg_repo_git "$(dirname "$STORY_ARG")")"
  if [[ -n "$_TG_TOP_REPO" && -n "$_TG_TOP_STORY" && "$_TG_TOP_REPO" != "$_TG_TOP_STORY" ]]; then TG_CROSS=1
  elif [[ -z "$_TG_TOP_REPO" || -z "$_TG_TOP_STORY" ]]; then
    # Sin saber de qué repo es cada uno no se puede decir que sea cruzada: corre como siempre, y se dice.
    if [[ -z "$_TG_TOP_REPO" ]]; then _TG_SIN_REPO="$REPO"; else _TG_SIN_REPO="$(dirname "$STORY_ARG")"; fi
    echo "[test-gate] ⚠️  no pude averiguar el repo git de $_TG_SIN_REPO: si la story vive en otro repo, esta corrida no se acota" >&2
  fi
fi
# La carpeta temporal del árbol armado del privado adelgazado (ver la rama suites.json) se borra siempre al
# salir: por el trap de EXIT y por los de las señales, que además cortan la corrida de las suites que esté en vuelo.
TG_PRIVATE_TREE_DIR=""
TG_SUITES_PID=""
TG_TREE_PUB_ROOT=""
TG_NO_COMPANIONS=""
TG_TREE_TOUCHED_FILE=""
_TG_HEREDADOS_ARGS=()
TG_TOP_FULL=""
TG_FULL_SUITE_BY=""
TG_MEASURED=""
TG_AFTER_MAIN=""
# El id de esta corrida: lo fija la de arriba y lo heredan sus partes y sus repos hermanos. Con él, la espera a main de dos
# partes de la misma corrida se suma (marker.js waiting-on-main set), y la de una corrida nueva reemplaza la de antes.
# El corredor no se lo pasa a las suites.
[[ -n "${TYCON_TEST_GATE_RUN:-}" ]] || export TYCON_TEST_GATE_RUN="$$-$(date +%s)"
# La salida de una parte o de un repo hermano sumada al total (`$1`): un rojo (cualquier salida fuera de 0, 3, 7 y 78)
# gana sobre todo y el primero se queda; la espera a main (78) gana sobre verde, «sin pruebas» (3) y «sin acotar» (7);
# «sin acotar» gana sobre verde y «sin pruebas». Imprime el total nuevo.
combinar_salida() {
  local final="$1" hrc="$2"
  _es_rojo() { [[ "$1" != "0" && "$1" != "3" && "$1" != "7" && "$1" != "78" ]]; }
  if _es_rojo "$hrc"; then _es_rojo "$final" || final="$hrc"
  elif [[ "$hrc" == "78" ]]; then _es_rojo "$final" || final=78
  elif [[ "$hrc" == "7" && ( "$final" == "0" || "$final" == "3" ) ]]; then final=7; fi
  echo "$final"
}
# Total 78 de partes o hermanos: no queda tests-result.json (ni la copia que viaja de esta corrida) y el check `tests` dice
# espera-main, aunque una parte o un hermano lo haya dejado verde. Sin la espera anotada no se puede: queda rojo.
salir_esperando_a_main() {
  rm -f "$OUT_FILE"
  [[ -n "${TYCON_EVIDENCE_KEY:-}" ]] && rm -f "${TYCON_EVIDENCE_DIR:-$REPO/.advisors/dod-runtime}/${TYCON_EVIDENCE_KEY}-tests-result.json"
  ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" waiting-on-main mark ) >&2 \
    || marcar_tests_en_rojo 78 "el total espera a main pero no quedó la espera anotada: no es verde"
  echo "🟡 [test-gate] $1: resultado total → salida 78, la corrida espera a main. No es un rojo de la historia; no quedó tests-result.json." >&2
  exit 78
}
borrar_arbol_privado() {
  # La corrida de las suites va en su propio grupo de procesos (ver la rama suites.json): se corta el grupo entero, así
  # run-check y el corredor reciben la señal y el corredor corta sus suites. Cortar sólo el subshell las dejaría vivas
  # sobre el árbol ya borrado (casos: tests/test-gate-private-tree.test.js, el corte).
  if [[ -n "${TG_SUITES_PID:-}" ]]; then
    kill -TERM -- "-$TG_SUITES_PID" 2>/dev/null || kill -TERM "$TG_SUITES_PID" 2>/dev/null || true
    wait "$TG_SUITES_PID" 2>/dev/null || true
    TG_SUITES_PID=""
  fi
  if [[ -n "${TG_PRIVATE_TREE_DIR:-}" && -d "$TG_PRIVATE_TREE_DIR" ]]; then
    rm -rf "$TG_PRIVATE_TREE_DIR" || echo "[test-gate] ⚠️  no pude borrar la carpeta del árbol armado: queda en $TG_PRIVATE_TREE_DIR" >&2
  fi
  TG_PRIVATE_TREE_DIR=""
}
# Un corte por señal con el árbol armado: se borra todo, el check `tests` queda en rojo con el código (un verde de una
# corrida anterior no queda en pie, como en el 4, el 5 y el 6) y no se corren los repos hermanos.
cortar_arbol_privado() {
  borrar_arbol_privado
  # una suite sola (`--suite`) no es la corrida completa: su corte no toca el check `tests`
  [[ -n "$SUITE_ONLY" ]] || marcar_tests_en_rojo "$1" "la corrida se cortó (señal) mientras medía el repo privado adelgazado: no es verde"
  trap - EXIT
  exit "$1"
}
# Lo mismo fuera del árbol armado: una señal corta el grupo del corredor y sus suites, el check `tests` queda en rojo y no
# se corren los hermanos. Sin esto, bash esperaba al corredor en primer plano para atender la señal, y el corredor seguía
# con el turno de las ejecuciones grandes (casos: tests/test-gate-failed-first.test.js T31).
cortar_corrida() {
  borrar_arbol_privado
  [[ -n "$SUITE_ONLY" ]] || marcar_tests_en_rojo "$1" "la corrida se cortó (señal): no es verde"
  trap - EXIT
  exit "$1"
}
# El número de este portón para quien lo vigila desde Node con process.kill: el corredor de suites.json
# (`TYCON_GATE_PROCESS`) y el tope de pruebas de un producto. En el bash de Git `$$` es el número de MSYS, que Windows no
# conoce: lo daría por muerto. Ahí va el de Windows, que MSYS deja en /proc/<pid>/winpid.
tg_numero_del_porton() {
  local n=$$ w=""
  if [[ -r "/proc/$$/winpid" ]]; then
    read -r w < "/proc/$$/winpid" || true
    [[ "$w" =~ ^[0-9]+$ ]] && n=$w
  fi
  echo "$n"
}
# --- El tope de pruebas de un dev de producto (historia 9.29) ---------------------------------------------------------
# Sin coordinadora viva y con `coordination.max_heavy_runs` escrita, las pruebas de un producto toman un lugar del turno
# de la máquina antes de correr (heavy-turn.js take --wait) y lo sueltan al terminar. Con el tope lleno esperan, dicen
# quién corre y arrancan solas; a los 30 minutos corren igual. Sin la clave no cambia nada. Las suites del arnés
# (suites.json) no pasan por acá: su corredor pide el turno como siempre.
HEAVY_TURN_JS="$SCRIPT_DIR/../../../scripts/tools/heavy-turn.js"
TG_TOPE_TOMADO=""
TG_TOPE_ESPERA=""
# Suelta el lugar tomado: después de correr y, antes de lanzar los repos hermanos, en la trampa de salida (cada hermano
# lanza su propio portón: con tope 1, se esperaría a sí mismo).
tg_tope_soltar() {
  [[ -n "$TG_TOPE_TOMADO" ]] || return 0
  node "$HEAVY_TURN_JS" release --process "$TG_TOPE_TOMADO" >/dev/null 2>&1 || true
  TG_TOPE_TOMADO=""
}
# Una señal mientras espera: no corrió nada, así que no toca el check `tests` ni lanza los hermanos. La espera queda
# anotada: repetida enseguida, sigue la cuenta.
tg_tope_cortado() {
  [[ -n "$TG_TOPE_ESPERA" ]] && kill -TERM "$TG_TOPE_ESPERA" 2>/dev/null
  echo "🟡 [test-gate] la espera del tope de pruebas se cortó: no corrí las pruebas ni los repos hermanos. Repetí el portón: sigue la cuenta de la espera." >&2
  trap - EXIT
  exit "$1"
}
tg_tope_tomar() {
  local n rc=0
  n="$(tg_numero_del_porton)"
  # de fondo y con `wait`: así una señal corta la espera enseguida, sin esperar al proceso que mira
  trap 'tg_tope_cortado 143' TERM
  trap 'tg_tope_cortado 130' INT
  trap 'tg_tope_cortado 129' HUP
  node "$HEAVY_TURN_JS" take --wait --process "$n" --what "pruebas de $(basename "$REPO_RUN")${SCOPE:+ ($SCOPE)}" --repo "$REPO_RUN" --scope "${SCOPE:-}" &
  TG_TOPE_ESPERA=$!
  wait "$TG_TOPE_ESPERA" || rc=$?
  TG_TOPE_ESPERA=""
  trap - TERM INT HUP
  case "$rc" in
    0) TG_TOPE_TOMADO="$n" ;;
    10) ;;
    11)
      TG_NO_COMPANIONS="otra ejecución de este portón siguió la espera del tope de pruebas"
      echo "🟡 [test-gate] no corrí nada: otra ejecución de este mismo portón siguió la espera del tope de pruebas." >&2
      exit 75 ;;
    *) echo "[test-gate] ⚠️  no pude mirar el tope de pruebas (salida $rc): corro sin tope" >&2 ;;
  esac
}
correr_hermanos_al_salir() {
  local rc=$?
  trap - EXIT
  tg_tope_soltar
  borrar_arbol_privado
  if [[ "${TYCON_TEST_GATE_COMPANION:-}" == "1" || "${TYCON_TEST_GATE_PART:-}" == "1" || -z "$STORY_ARG" || ! -f "$STORY_ARG" ]]; then exit "$rc"; fi
  # El árbol del privado adelgazado no se pudo armar (o su lista está rota): el portón ya sale 4 sin medir nada, y
  # correr el público solo como hermano no lo vuelve medible.
  if [[ -n "$TG_NO_COMPANIONS" ]]; then
    echo "[test-gate] repos hermanos: no se corren — $TG_NO_COMPANIONS" >&2
    exit "$rc"
  fi
  local story_abs blancos err
  story_abs="$(cd "$(dirname "$STORY_ARG")" && pwd)/$(basename "$STORY_ARG")"
  err="$(mktemp "$TG_TMP/test-gate-hermanos-XXXXXX")"
  if ! blancos="$(node "$SCRIPT_DIR/lib/companion-repos.js" targets "$REPO_STORY" "$story_abs" 2>"$err")"; then
    # «No pude averiguar» no es «no hay hermanos»: con el repo en verde, salir 0 dejaría sin correr la suite de un
    # hermano que la story toca. Sale 4 (el «no sé qué correr» del gate) y el check `tests` queda en rojo.
    echo "[test-gate] 🔴 no pude averiguar los repos hermanos que toca la story ($(head -1 "$err")): sus suites NO se corrieron, y eso no es verde" >&2
    rm -f "$err"
    local fin="$rc"
    [[ "$rc" == "0" || "$rc" == "3" ]] && fin=4
    marcar_tests_en_rojo "$fin" "no pude averiguar los repos hermanos que toca la story: sus suites no se corrieron"
    exit "$fin"
  fi
  # Los avisos (un hermano declarado que no está en disco, un alcance que no se pudo deducir) se dicen siempre.
  cat "$err" >&2
  rm -f "$err"
  [[ -z "$blancos" ]] && exit "$rc"
  local filas="" final="$rc" root scope archivos hrc fila lista
  _tg_split $'\n' "$blancos"; lista=(${_TG_PARTS[@]+"${_TG_PARTS[@]}"})
  for fila in ${lista[@]+"${lista[@]}"}; do
    _tg_split $'\x1f' "$fila"
    root="${_TG_PARTS[0]:-}"; scope="${_TG_PARTS[1]:-}"; archivos="${_TG_PARTS[2]:-}"
    [[ -z "$root" ]] && continue
    hrc=0
    # El público que fue debajo del árbol armado ya se midió ahí, con lo privado encima (las mismas suites
    # que leen lo tocado). Correrlo otra vez solo duplicaría la corrida (unos 8 minutos más); su resultado es el de
    # este repo.
    if [[ -n "${TG_TREE_PUB_ROOT:-}" && "$root" == "$TG_TREE_PUB_ROOT" ]]; then
      echo "[test-gate] repo hermano $(basename "$root"): se midió dentro del árbol armado del privado (no se corre dos veces)" >&2
      filas+="${root}"$'\x1f'"${scope}"$'\x1f'"${archivos}"$'\x1f'"${rc}"$'\n'
      continue
    fi
    echo "[test-gate] repo hermano $(basename "$root"): la story declara ahí ${archivos//,/, } → corre su suite${scope:+ (alcance $scope)}" >&2
    # TYCON_TEST_GATE_STORY_REPO: el repo de la story, para que el cruce de cobertura del hermano mire sólo lo que la
    # story crea en él (lib/companion-repos.js declared-in).
    # `< /dev/null`: una suite que lee la entrada estándar no espera a nadie ni se queda con la de quien llamó.
    if [[ -n "$scope" ]]; then
      TYCON_TEST_GATE_COMPANION=1 TYCON_TEST_GATE_STORY_REPO="$REPO_STORY" TYCON_TEST_SCOPE= bash "$SCRIPT_DIR/test-gate.sh" "$root" "$story_abs" "$scope" ${TG_TOUCHED:+--touched} < /dev/null || hrc=$?
    else
      # Sin alcance propio: el de este repo (TYCON_TEST_SCOPE) no vale para el hermano.
      TYCON_TEST_GATE_COMPANION=1 TYCON_TEST_GATE_STORY_REPO="$REPO_STORY" TYCON_TEST_SCOPE= bash "$SCRIPT_DIR/test-gate.sh" "$root" "$story_abs" ${TG_TOUCHED:+--touched} < /dev/null || hrc=$?
    fi
    # 75: en el hermano hay otra corrida de las pruebas en marcha. El total no se midió: no queda tests-result.json, el
    # check queda en rojo (este repo pudo dejarlo verde) y la puerta sale 75, igual que si el ocupado fuera este repo.
    if [[ "$hrc" == "75" ]]; then
      rm -f "$OUT_FILE"
      marcar_tests_en_rojo 1 "corrida a medias: el repo hermano $(basename "$root") no corrió porque otra corrida de sus pruebas está en marcha; no es verde"
      echo "🟡 [test-gate] el repo hermano $(basename "$root") no corrió: otra corrida de sus pruebas está en marcha. Esperá su resultado; no quedó tests-result.json." >&2
      exit 75
    fi
    # Un 7 del hermano sin la constancia de «sin acotar» es un rojo de verdad: se combina como 1.
    if [[ "$hrc" == "7" ]] && ! es_sin_acotar "$root/.advisors/tests-result.json"; then
      echo "[test-gate] ⚠️  el repo hermano $(basename "$root") salió 7 sin la constancia de «sin acotar»: es un rojo" >&2
      hrc=1
    fi
    # 8: el entorno de pruebas del hermano no quedó listo y su suite no corrió (lib/test-environment.js)
    # (con su constancia: una suite que sale 8 de verdad es un rojo, y lo dice el informe del hermano)
    if [[ "$hrc" == "8" ]] && node -e 'try{process.exit(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).env_not_ready===true?0:1)}catch(e){process.exit(1)}' "$root/.advisors/tests-result.json"; then
      echo "🟡 [test-gate] el repo hermano $(basename "$root"): entorno sin preparar, su suite no corrió (no es verde)" >&2
    fi
    # 78: el hermano espera a main (lib/main-check.js); su espera quedó anotada con su repo
    [[ "$hrc" == "78" ]] && echo "🟡 [test-gate] el repo hermano $(basename "$root") espera a main" >&2
    filas+="${root}"$'\x1f'"${scope}"$'\x1f'"${archivos}"$'\x1f'"${hrc}"$'\n'
    # Un rojo de verdad gana; la espera a main, sobre verde, 3 y 7; «sin acotar» (7), sobre verde y «sin pruebas» (3).
    # El 3 de «la herramienta no arrancó» no es «sin pruebas acá»: este repo tiene pruebas y no se midieron.
    if [[ "$final" == "3" && "$hrc" == "0" && -z "${TG_NOT_MEASURED:-}" ]]; then final=0
    else final="$(combinar_salida "$final" "$hrc")"; fi
  done
  [[ "$final" == "78" ]] && salir_esperando_a_main "repos hermanos (este repo: $rc)"
  node -e '
    const fs = require("fs"), p = require("path");
    const [out, ts, storyId, rc, final, filas, frescura, repoStory] = process.argv.slice(1);
    const companions = filas.split("\n").filter(Boolean).map((l) => {
      const [root, scope, archivos, exit] = l.split("\x1f");
      const n = Number(exit);
      return { root, scope: scope || null, files: archivos.split(",").filter(Boolean), exit: n, green: n === 0,
        no_suite: n === 3, ...(n === 7 ? { unscoped: true } : {}), artifact: p.join(root, ".advisors", "tests-result.json") };
    });
    let art = null;
    try { art = JSON.parse(fs.readFileSync(out, "utf8")); } catch (_e) { art = null; }
    // Un artefacto de OTRA corrida (la salida 3 no escribe uno) no se completa: se reemplaza por uno de ésta.
    if (!art || art.ts !== ts) {
      art = { ts, story_id: storyId, runner: null, repo: null, suite_exit: Number(rc), suite_green: false,
        no_suite_here: Number(rc) === 3, totals: {},
        coverage: { per_new_file: {}, new_files_pct: null, threshold: null, meets_threshold: null },
        provenance: `test-gate.sh: el repo de la story no corrió suite propia (salida ${rc}); el resultado de los repos hermanos está en companions` };
    }
    art.companions = companions;
    art.all_green = Number(final) === 0;
    // La huella de cada hermano, con su nombre, al lado de la de este repo: `suite-freshness.js
    // check` la compara para saber si el verde sigue midiendo el código de los dos. La constancia que arma este bloque
    // (este repo sin suite propia) no trae la de este repo: se mide acá. Si medir falla, la entrada queda sin huella y el
    // chequeo dice «sin datos»: el hermano nunca se omite.
    let sf = null;
    try { sf = require(frescura); } catch (e) { process.stderr.write(`[test-gate] ⚠️  no pude cargar ${frescura} (${e && e.message}): la constancia queda sin la huella de los hermanos y el chequeo de frescura dirá «sin datos»\n`); }
    if (sf) {
      const propia = art.code_state && art.code_state.state_hash !== undefined ? art.code_state : sf.codeState(repoStory);
      art.code_state = { ...propia, repos: sf.siblingStates(companions.map((c) => c.root)) };
    }
    // este repo no tiene pruebas que el portón sepa correr, pero un hermano las corrió: lo medido es el hermano, y
    // «pruebas no medidas» ya no es cierto (el marcador lo dejó la corrida del hermano)
    if (art.no_stack && companions.some((c) => c.green)) {
      delete art.no_stack; delete art.no_stack_reason;
      art.no_suite_here = true;
    }
    // «Sin acotar» en un hermano sube arriba: el total no es verde aunque este repo lo esté, y quien lee sólo el nivel
    // de arriba (el revisor de cobertura) no puede leerlo verde.
    if (Number(final) === 7) {
      const sin = companions.filter((c) => c.unscoped).map((c) => p.basename(c.root));
      // el motivo propio (si este repo tampoco se pudo acotar) se conserva; los hermanos se suman
      const motivos = [art.unscoped ? art.unscoped_reason : null, sin.length ? `repo(s) hermano(s) sin acotar: ${sin.join(", ")}` : null].filter(Boolean);
      art.unscoped = true;
      art.unscoped_reason = `${motivos.join("; ") || "sin acotar"} — la cubre la CI del pedido`;
      art.merge_requires_ci = true;
    }
    fs.mkdirSync(p.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(art, null, 2) + "\n");
  ' "$OUT_FILE" "$TS" "$STORY_ID" "$rc" "$final" "$filas" "$SCRIPT_DIR/lib/suite-freshness.js" "$REPO_STORY" \
    || echo "[test-gate] ⚠️  no pude anotar los repos hermanos en $OUT_FILE (mirá el error de arriba)" >&2
  if [[ "$final" == "7" ]]; then
    marcar_tests_en_rojo 7 "sin acotar: la cubre la CI del pedido (un repo hermano no se pudo acotar a lo tocado); no es verde"
    ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" mark-tests-not-scoped "un repo hermano no se pudo acotar a lo tocado" ) >&2 || true
    echo "🟡 [test-gate] sin acotar: la cubre la CI del pedido — antes del merge, mirá que salga verde (esta máquina no lo comprueba)." >&2
  elif [[ "$final" == "3" && -n "${TG_NOT_MEASURED:-}" ]]; then
    # la corrida del hermano dejó su verde en el marcador: el total vuelve a «sin medir»
    ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" mark-tests-not-measured "$TG_NOT_MEASURED" ) >&2 \
      || marcar_tests_en_rojo 3 "pruebas no medidas (no pude anotar «sin medir»): $TG_NOT_MEASURED"
  elif [[ "$final" != "0" ]]; then
    marcar_tests_en_rojo "$final" "el total de la story (este repo + sus repos hermanos) no está en verde: salida $final"
  fi
  echo "[test-gate] repos hermanos: resultado total → salida $final (este repo: $rc)" >&2
  exit "$final"
}
trap correr_hermanos_al_salir EXIT

# --- Alcance: explícito, deducido, o FRENO -----------------------------------
# Override explícito: en un repo con DOS stacks, el caller manda. Tercer posicional o env var.
#   test-gate.sh <repo> <story> <subdir>      ·      TYCON_TEST_SCOPE=<subdir> test-gate.sh ...
SCOPE="${3:-${TYCON_TEST_SCOPE:-}}"
SCOPE_SOURCE="explicito"

# 🔴 REPO MULTI-STACK: DEDUCIR, y si no se puede, FRENAR.
#
# Con `apinetcore/` (.NET) y `mcp/` (node --test) en el mismo repo, y la story tocando sólo `mcp/`, un
# `dotnet test` por el .csproj que aparece primero es el stack equivocado. Un aviso por stderr no alcanza: un
# control que avisa y sigue se aprende a ignorar, y una constancia en rojo del proyecto equivocado es PEOR que
# ninguna, porque parece verificación. Se deduce de lo que la story declara (o del diff), y si hay ambigüedad
# NO se corre nada.
DEDUC_TSV="$(node "$SCRIPT_DIR/lib/test-scope.js" "$REPO" "$STORY_ARG" --tsv 2>/dev/null)" || DEDUC_TSV=""
# El deductor contesta siempre, y empieza con 0 o 1 (si el repo tiene más de un proyecto). Sin esa respuesta, un repo con
# varios proyectos pasaría por uno de uno solo y correría las pruebas de otro. Con el alcance escrito por quien llama no
# hace falta.
# Sale 4, «no sé qué correr», y los repos hermanos se miran igual: pueden decir ellos por qué (una story que no se lee).
if [[ -z "$SCOPE" && "$DEDUC_TSV" != [01]$'\x1f'* ]]; then
  _tg_sin_lectura "qué proyecto toca la story" "lib/test-scope.js" 4
fi
# 🔴 El separador es \x1f, NO un tabulador: bash trata el tab como espacio en blanco de IFS y
# colapsa los separadores consecutivos, así que un campo vacío en el medio corre todos los de
# atrás (el alcance llegaría valiendo "1", que es el flag de ambigüedad).
_tg_split $'\x1f' "${DEDUC_TSV%%$'\n'*}"
TG_MULTI="${_TG_PARTS[0]:-}"; TG_SCOPE="${_TG_PARTS[1]:-}"; TG_SOURCE="${_TG_PARTS[2]:-}"; TG_STORY_ID="${_TG_PARTS[3]:-}"
TG_AMBIG="${_TG_PARTS[4]:-}"; TG_CANDS="${_TG_PARTS[5]:-}"; TG_REASON="${_TG_PARTS[6]:-}"; TG_SCOPES="${_TG_PARTS[7]:-}"
TG_MULTI="${TG_MULTI:-0}"; TG_AMBIG="${TG_AMBIG:-0}"
# Cuando $2 es la RUTA de la story, el id sale del frontmatter — una sola verdad: lo lee el
# deductor, que ya abrió el archivo. Si $2 era un id, se respeta tal cual.
if [[ -n "$TG_STORY_ID" ]]; then STORY_ID="$TG_STORY_ID"; fi

# --- El repo declara que su suite no corre en la máquina ---------------------------------------------------------------
# `test_gate.scope: none` en el `.test-gate.yaml` commiteado (lib/test-gate-scope.js): la suite le pega a algo que esta
# máquina no tiene que tocar (la base de otra persona, un servicio compartido). No se corre nada y sale 3, «sin medir»,
# con el motivo y quién la corre; los hermanos de la story corren igual (correr_hermanos_al_salir).
_tg_none_rc=0
_tg_none="$(node "$SCRIPT_DIR/lib/test-gate-scope.js" "$REPO")" || _tg_none_rc=$?
if [[ "$_tg_none_rc" == "11" ]]; then
  _tg_split $'\x1f' "$_tg_none"
  _TG_NONE_BY="${_TG_PARTS[0]:-}"; _TG_NONE_WHY="${_TG_PARTS[1]:-}"
  _RAZON="el repo declara que su suite no corre en esta máquina (.test-gate.yaml: ${_TG_NONE_WHY}); la corre ${_TG_NONE_BY}"
  # con esta marca, un hermano en verde no convierte el 3 en verde al combinar (correr_hermanos_al_salir)
  TG_NOT_MEASURED="$_RAZON"
  echo "[test-gate] ⏭  sin suite local: $_RAZON" >&2
  node -e '
    const fs = require("fs"), p = require("path");
    const [out, storyId, ts, reason, by] = process.argv.slice(1);
    fs.mkdirSync(p.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({
      ts, story_id: storyId, runner: null, repo: null,
      suite_exit: 3, suite_green: false,
      no_local_suite: true, no_local_suite_reason: reason, full_suite_by: by,
      totals: {},
      coverage: { per_new_file: {}, new_files_pct: null, threshold: null, meets_threshold: null },
      provenance: "test-gate.sh NO MIDIÓ — el repo declara que su suite no corre en la máquina (.test-gate.yaml); no se corrió ninguna suite",
    }, null, 2) + "\n");
  ' "$OUT_FILE" "$STORY_ID" "$TS" "$_RAZON" "$_TG_NONE_BY" || echo "[test-gate] ⚠️  no pude escribir la constancia en $OUT_FILE" >&2
  # Como cualquier «sin pruebas acá»: una parte o un hermano no tocan el marcador; el repo de la story anota «sin medir».
  if [[ "${TYCON_TEST_GATE_PART:-}" != "1" && "${TYCON_TEST_GATE_COMPANION:-}" != "1" ]]; then
    if ! ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" mark-tests-not-measured "$_RAZON" ) >&2; then
      echo "[test-gate] ⚠️  no pude anotar «sin medir» en el marcador: el check tests queda en rojo" >&2
      marcar_tests_en_rojo 3 "pruebas no medidas (no pude anotar «sin medir»): $_RAZON"
    fi
  fi
  exit 3
fi

# --- Varios proyectos tocados: una corrida por proyecto ---------------------------------------------------------
# Una story que toca dos o más proyectos con pruebas del mismo repo (el back en pytest y el front en Vitest) corre cada
# uno con su suite, en serie, cada uno con su artefacto; el de la raíz junta los resultados en `parts` y es verde sólo
# si todas lo son. Frenar con 4 dejaría el back sin medir. Archivos que no caen en ningún proyecto siguen
# frenando con 4, y una story de otro repo sigue con la salida 7 de la corrida cruzada.
correr_partes() {
  local partes="$1" story_abs="" final=0 filas="" scope hrc out
  [[ -n "$STORY_ARG" && -f "$STORY_ARG" ]] && story_abs="$(cd "$(dirname "$STORY_ARG")" && pwd)/$(basename "$STORY_ARG")"
  # el artefacto de una corrida anterior no puede quedar a la vista si éste no se llega a escribir
  rm -f "$OUT_FILE"
  echo "[test-gate] la story toca ${partes//,/, }: corre cada proyecto" >&2
  _tg_split ',' "$partes"; _lista=(${_TG_PARTS[@]+"${_TG_PARTS[@]}"})
  # Una parte que ya dio verde en esta story y en la que nada cambió desde entonces conserva ese verde y no corre
  # (lib/part-keep.js dice cuándo: nunca una de navegador, nunca sin story). TYCON_TEST_GATE_ALL_PARTS=1 corre todas.
  local rama huella despues motivo kept
  rama="$(git -C "$REPO" rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
  for scope in ${_lista[@]+"${_lista[@]}"}; do
    [[ -z "$scope" ]] && continue
    out="$OUT_DIR/tests-result.part-${scope//\//_}.json"
    hrc=0; kept=0
    huella="$(node "$SCRIPT_DIR/lib/part-keep.js" fingerprint --repo "$REPO" --scope "$scope" --scopes "$partes" --story-file "${story_abs:-$STORY_ARG}" < /dev/null)" || huella=""
    if [[ -n "$huella" && "${TYCON_TEST_GATE_ALL_PARTS:-}" != "1" ]] \
      && motivo="$(node "$SCRIPT_DIR/lib/part-keep.js" decide --previous "$out" --current "$huella" --story "$STORY_ID" --branch "$rama" < /dev/null)"; then
      kept=1
      echo "[test-gate] parte $scope: conservo su verde ($motivo)" >&2
    else
      [[ -n "$huella" && -n "${motivo:-}" ]] && echo "[test-gate] parte $scope: corre ($motivo)" >&2
      TYCON_TEST_GATE_PART=1 TYCON_TEST_GATE_OUT_FILE="$out" TYCON_TEST_SCOPE= bash "$SCRIPT_DIR/test-gate.sh" "$REPO" "${story_abs:-$STORY_ARG}" "$scope" ${TG_TOUCHED:+--touched} < /dev/null || hrc=$?
      # con un verde se anota la huella de después de correr (con lo que la herramienta escribió en lo ignorado, como
      # bin/), sólo si lo versionado no cambió mientras corría: con eso el próximo arreglo sabe si esta parte cambió
      if [[ "$hrc" == "0" && -n "$huella" ]]; then
        despues="$(node "$SCRIPT_DIR/lib/part-keep.js" fingerprint --repo "$REPO" --scope "$scope" --scopes "$partes" --story-file "${story_abs:-$STORY_ARG}" < /dev/null)" || despues=""
        node "$SCRIPT_DIR/lib/part-keep.js" stamp --artifact "$out" --before "$huella" --current "$despues" --story "$STORY_ID" --branch "$rama" < /dev/null || true
      fi
    fi
    motivo=""
    # 75: otra corrida de las pruebas está en marcha en este repo; no se juntan partes ni se corren hermanos
    if [[ "$hrc" == "75" ]]; then
      TG_NO_COMPANIONS="otra corrida de las pruebas está en marcha en este repo"
      # una parte anterior ya pudo dejar el check en verde: a medias no es verde
      [[ -n "$filas" ]] && marcar_tests_en_rojo 1 "corrida a medias: la parte $scope no corrió porque otra corrida de las pruebas está en marcha en este repo; no es verde"
      echo "🟡 [test-gate] la parte $scope no corrió: otra corrida de las pruebas está en marcha en este repo. Esperá su resultado; no quedó tests-result.json." >&2
      exit 75
    fi
    # un 7 de una parte sin la constancia de «sin acotar» es un rojo de verdad
    if [[ "$hrc" == "7" ]] && ! es_sin_acotar "$out"; then hrc=1; fi
    # 78: la parte espera a main (lib/main-check.js); su espera quedó anotada, sumada a la de las otras partes
    [[ "$hrc" == "78" ]] && echo "🟡 [test-gate] la parte $scope espera a main" >&2
    filas+="${scope}"$'\x1f'"${hrc}"$'\x1f'"${kept}"$'\n'
    # un rojo de verdad gana sobre la espera a main (78), ésta sobre «sin acotar» (7), y éste sobre verde
    final="$(combinar_salida "$final" "$hrc")"
  done
  [[ "$final" == "78" ]] && salir_esperando_a_main "partes (${partes//,/, })"
  node -e '
    const fs = require("fs"), p = require("path");
    const [out, ts, storyId, final, filas, dir] = process.argv.slice(1);
    // la carpeta viaja como argumento propio, no dentro de las filas: el bash de Git en Windows convierte una ruta
    // suelta a la forma que lee node, y una ruta pegada a otros campos no
    const parts = filas.split("\n").filter(Boolean).map((l) => {
      const [scope, exit, kept] = l.split("\x1f");
      const file = p.join(dir, `tests-result.part-${scope.replace(/\//g, "_")}.json`);
      let a = null; try { a = JSON.parse(fs.readFileSync(file, "utf8")); } catch (_e) { a = null; }
      // una parte conservada no corrió: su artefacto es el de su verde, y se dice de cuándo
      const conservada = kept === "1" ? { kept: true, kept_from: a ? a.ts : null } : {};
      return { scope, exit: Number(exit), green: Number(exit) === 0, runner: a ? a.runner : null, totals: a ? a.totals : {}, artifact: file,
        ...(a && a.filtered_run ? { filtered: true } : {}), ...conservada };
    });
    // una parte con filtro hace filtrado al total: falta la suite completa de esa parte
    const filtradas = parts.filter((x) => x.filtered).map((x) => x.scope);
    const suma = (k) => parts.reduce((n, x) => n + (Number.isFinite(x.totals && x.totals[k]) ? x.totals[k] : 0), 0);
    // cero pruebas corridas entre todas las partes no es verde (salida 6), como en una corrida de un solo proyecto
    let fin = Number(final);
    const corridas = suma("total") - suma("skipped");
    // con filtro en todas las partes, que ninguna prueba lea lo tocado no es un rojo (como con un solo proyecto)
    const ningunaLeeLoTocado = fin === 0 && !(corridas > 0) && parts.length > 0 && filtradas.length === parts.length;
    if (fin === 0 && !(corridas > 0) && !ningunaLeeLoTocado) fin = 6;
    // una parte que dejó pruebas sin correr (salteadas sin motivo o que no se pudieron medir) sale 6 con pruebas
    // corridas: el total dice cuántas y en qué parte, no «ninguna corrió»
    const sinCorrer = suma("not_run");
    const conSinCorrer = parts.filter((x) => Number.isFinite(x.totals && x.totals.not_run) && x.totals.not_run > 0).map((x) => x.scope);
    const art = { ts, story_id: storyId, runner: parts.map((x) => x.runner || "?").join("+"), repo: null,
      suite_exit: fin, suite_green: fin === 0 && parts.length > 0,
      ...(fin === 6 && sinCorrer > 0 ? { not_run: `${sinCorrer} prueba(s) sin correr en ${conSinCorrer.join(", ")}: salteadas sin motivo o que no se pudieron medir. Eso no es verde` }
        : fin === 6 ? { no_tests_run: "ninguna de las partes corrió pruebas: eso no es verde" } : {}),
      ...(fin === 7 ? { unscoped: true, merge_requires_ci: true,
        unscoped_reason: `parte(s) sin acotar: ${parts.filter((x) => x.exit === 7).map((x) => x.scope).join(", ")} — la cubre la CI del pedido` } : {}),
      totals: { total: suma("total"), passed: suma("passed"), failed: suma("failed"), skipped: suma("skipped"),
        ...(sinCorrer > 0 ? { not_run: sinCorrer } : {}) },
      ...(filtradas.length ? { filtered_run: { mode: "filtered", parts: filtradas, full_suite_pending: true,
        ...(ningunaLeeLoTocado ? { none_matched: true } : {}) } } : {}),
      parts,
      coverage: { per_new_file: {}, new_files_pct: null, threshold: null, meets_threshold: null,
        no_cross_check: "la cobertura está en el artefacto de cada parte (parts[].artifact)" },
      provenance: "test-gate.sh: una corrida por proyecto tocado; el total es verde sólo si todas lo son" };
    fs.mkdirSync(p.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(art, null, 2) + "\n");
    // la copia que viaja (la que lee runtime-matrix.js) es la del TOTAL, no la de la última parte
    const clave = process.env.TYCON_EVIDENCE_KEY;
    if (clave && !process.env.TYCON_EVIDENCE_KEY_FAILED && /^[A-Za-z0-9][A-Za-z0-9._+~-]*$/.test(clave) && !clave.includes("..")) {
      const evDir = process.env.TYCON_EVIDENCE_DIR || p.join(p.dirname(out), "dod-runtime");
      fs.mkdirSync(evDir, { recursive: true });
      fs.writeFileSync(p.join(evDir, `${clave}-tests-result.json`), JSON.stringify({ kind: "tests-result-sellado", story_id: storyId,
        ts, runner: art.runner, suite_exit: art.suite_exit, suite_green: art.suite_green, halted: null, totals: art.totals,
        coverage: art.coverage, provenance: art.provenance }, null, 2));
    }
  ' "$OUT_FILE" "$TS" "$STORY_ID" "$final" "$filas" "$OUT_DIR" || {
    echo "[test-gate] 🔴 no pude juntar las partes en $OUT_FILE: sin artefacto, esto no es verde" >&2
    [[ "$final" == "0" ]] && final=1
  }
  # el total de pruebas lo decidió el artefacto (cero pruebas → 6)
  if [[ "$final" == "0" ]] && ! node -e 'try{process.exit(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).suite_green===true?0:1)}catch(e){process.exit(1)}' "$OUT_FILE"; then
    final=6
  fi
  if [[ "$final" == "7" ]]; then
    ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" mark-tests-not-scoped "una parte de la story no se pudo acotar a lo tocado" ) >&2 || true
  elif [[ "$final" != "0" ]]; then
    marcar_tests_en_rojo "$final" "una de las partes de la story (${partes//,/, }) no está en verde: salida $final"
  fi
  echo "[test-gate] partes: resultado total → salida $final" >&2
  exit "$final"
}
if [[ -z "$SCOPE" && -z "$SUITE_ONLY" && "$TG_MULTI" == "1" && "$TG_SCOPES" == *,* ]]; then correr_partes "$TG_SCOPES"; fi

if [[ -z "$SCOPE" && "$TG_MULTI" == "1" ]]; then
  if [[ "$TG_AMBIG" == "0" && -n "$TG_SCOPE" ]]; then
    SCOPE="$TG_SCOPE"; SCOPE_SOURCE="${TG_SOURCE:-desconocida}"
    echo "[test-gate] alcance DEDUCIDO → '$SCOPE' (fuente: $SCOPE_SOURCE — $TG_REASON)" >&2
  else
    {
      echo ""
      echo "🔴 [test-gate] FRENADO — NO PUEDO SABER QUÉ SUITE CORRER, así que no corro ninguna."
      echo "   Proyectos con tests en este repo: ${TG_CANDS:-(ninguno)}"
      echo "   Motivo: ${TG_REASON:-sin datos para deducir}"
      echo ""
      echo "   Decile vos cuál mirar:"
      echo "       test-gate.sh $REPO ${STORY_ID} <subdir>"
      echo "   o pasá la RUTA de la story en \$2 para que se deduzca de lo que declara"
      echo "   (\`files_to_create\` / \`files_to_modify\`)."
      echo ""
      echo "   Por qué frena en vez de elegir: elegir mal deja constancia en rojo de un proyecto"
      echo "   que la story no tocó, con el nombre de la story puesto. Eso parece verificación."
      echo ""
    } >&2
    node -e '
      const fs = require("fs"), p = require("path");
      const [out, storyId, ts, reason, cands] = process.argv.slice(1);
      fs.mkdirSync(p.dirname(out), { recursive: true });
      fs.writeFileSync(out, JSON.stringify({
        ts, story_id: storyId, runner: null, repo: null,
        suite_exit: 4, suite_green: false,
        halted: true, halt_reason: reason,
        candidates: cands ? cands.split(",").filter(Boolean) : [],
        totals: {},
        coverage: { per_new_file: {}, new_files_pct: null, threshold: null, meets_threshold: null },
        provenance: "test-gate.sh FRENADO — alcance ambiguo, no se ejecutó ninguna suite",
      }, null, 2) + "\n");
    ' "$OUT_FILE" "$STORY_ID" "$TS" "${TG_REASON:-sin datos para deducir}" "$TG_CANDS"
    echo "[test-gate] constancia del freno → $OUT_FILE" >&2
    marcar_tests_en_rojo 4 "FRENADO, alcance ambiguo: no se corrió ninguna suite (${TG_REASON:-sin datos para deducir})"
    exit 4
  fi
fi

if [[ -n "$SCOPE" ]]; then
  if [[ -d "$REPO/$SCOPE" ]]; then REPO="$(cd "$REPO/$SCOPE" && pwd)"
  elif [[ -d "$SCOPE" ]]; then REPO="$(cd "$SCOPE" && pwd)"
  else echo "[test-gate] scope '$SCOPE' no existe bajo $REPO" >&2; exit 2; fi
  # OUT_FILE NO se mueve a propósito: el artefacto vive en el `.advisors/` de la RAÍZ, que es
  # donde el advisor `tycon-plugin-tests-coverage` lo busca (recibe el repo root, no el subdir).
  echo "[test-gate] alcance $SCOPE_SOURCE → $REPO" >&2
fi

# --- Detección de stack ------------------------------------------------------
# _tg_hay <archivo…> — ¿existe alguno? Lo mira este mismo bash: un `ls` caído diría que no hay ninguno.
_tg_hay() { local f; for f in "$@"; do if [[ -e "$f" ]]; then return 0; fi; done; return 1; }

# 🔴 Un `.csproj` en el subárbol NO alcanza: `dotnet test` necesita una solución o un proyecto
# EN la carpeta donde corre. Sin este chequeo, un alcance que es un CONTENEDOR de proyectos
# (ej. `custom-forms/`, con la solución un nivel más abajo) pasaría la detección, correría
# `dotnet test` ahí, saldría MSB1003 y dejaría `tests-result.json` en ROJO con el id de la story
# puesto — de un comando que no puede funcionar nunca. Una constancia falsa es peor que ninguna.
_DOTNET_CORRIBLE=""
if _tg_hay "$REPO"/*.sln "$REPO"/*.csproj; then _DOTNET_CORRIBLE="sí"; fi
# _tg_csproj_adentro <carpeta> [más adentro] — ¿hay un .csproj en sus carpetas, o en las de ellas? Lo mira este mismo bash: a un
# `find` una carpeta que no se deja leer lo hace salir mal aunque haya encontrado el proyecto. Sin node_modules ni enlaces.
_tg_csproj_adentro() {
  local d
  for d in "$1"/* "$1"/.[!.]*; do
    if [[ ! -d "$d" || -L "$d" || "${d##*/}" == node_modules ]]; then continue; fi
    if _tg_hay "$d"/*.csproj; then return 0; fi
    if [[ -z "${2:-}" ]] && _tg_csproj_adentro "$d" fin; then return 0; fi
  done
  return 1
}
_HAY_DOTNET="$_DOTNET_CORRIBLE"
if [[ -z "$_HAY_DOTNET" ]] && _tg_csproj_adentro "$REPO"; then _HAY_DOTNET="sí"; fi

# _tg_paquete <expresión> <package.json> — ¿algún renglón la cumple? Lo busca este mismo bash: un `grep` caído diría que no, y
# el repo se mediría con otra herramienta. Un package.json que no se deja leer tampoco es un «no».
_TG_RE_VITEST='"vitest"'
_TG_RE_NODE='"test"[[:space:]]*:[[:space:]]*"[^"]*node --test'
_TG_RE_JEST='"jest"[[:space:]]*:|"test"[[:space:]]*:[[:space:]]*"[^"]*jest'
_tg_paquete() {
  # por bytes: con una letra que no es UTF-8 en el renglón, la expresión no coincidiría
  local l LC_ALL=C
  [[ -f "$2" ]] || return 1
  [[ -r "$2" ]] || _tg_sin_lectura "la herramienta de pruebas del repo" "$2"
  while IFS= read -r l || [[ -n "$l" ]]; do if [[ "$l" =~ $1 ]]; then return 0; fi; done < "$2"
  return 1
}

RUNNER=""
# Las herramientas de lib/test-runners.js: la que declaró la organización (team-repos.json → stack.test_runners) va
# antes que todo; las de fábrica nuevas (pytest, Go, Maven, Gradle, Karma), después de las de siempre. El comando sale
# de la configuración del arnés, nunca del repo que se prueba.
GENERICO_JSON="$(node "$SCRIPT_DIR/lib/test-runners.js" resolve "$REPO" 2>/dev/null)" || GENERICO_JSON=""
# contesta siempre, también cuando no hay ninguna: vacío es que se cayó, y la que declaró la organización quedaría afuera
[[ -n "$GENERICO_JSON" ]] || _tg_sin_lectura "la herramienta de pruebas del repo" "lib/test-runners.js"
# los problemas que encontró (por stderr), el nombre, de dónde salió y la herramienta que lanza: una sola lectura
_tg_leer GENERICO_NOMBRE GENERICO_ORIGEN GENERICO_HERRAMIENTA < <(node "$GATE_READ" runner "$GENERICO_JSON" --problems name source tool) \
  || _tg_sin_lectura "la herramienta de pruebas del repo"
if [[ -n "$GENERICO_NOMBRE" && "$GENERICO_ORIGEN" == "organizacion" ]]; then
  RUNNER="$GENERICO_NOMBRE"; GENERICO=1
elif [[ -n "$_HAY_DOTNET" && ( -n "$_DOTNET_CORRIBLE" || -z "$GENERICO_NOMBRE" ) ]]; then
  # un .csproj más abajo no le gana al proyecto de acá (pytest.ini, go.mod…): sólo una solución o un proyecto .NET en
  # esta misma carpeta
  RUNNER="dotnet"
elif _tg_paquete "$_TG_RE_VITEST" "$REPO/package.json"; then
  RUNNER="vitest"
elif _tg_paquete "$_TG_RE_NODE" "$REPO/package.json"; then
  # Runner nativo de Node (`node --test`) — el 3er stack del equipo, sin jest ni vitest.
  # Sin esta rama, un repo así cae en el `exit 3` de «no se detectó
  # stack» y la matriz runtime queda SIN artefacto: marca los ACs como NOT-RUN con la suite realmente
  # verde. Un gate que no puede mirar bloquea igual que uno que mira y ve rojo, pero por la razón equivocada.
  RUNNER="node-test"
elif _tg_paquete "$_TG_RE_JEST" "$REPO/package.json"; then
  # jest: sin esta rama,
  # el gate dice «no se detectó stack» y sale 3, y la suite del frontend no pasa por ningún control.
  # Su JSON (`--json`) y su coverage (`coverage/coverage-final.json`) tienen el MISMO formato que
  # vitest, así que el parser de abajo los lee sin ramas nuevas.
  RUNNER="jest"
elif [ -f "$REPO/scripts/tests/suites.json" ]; then
  # suites.json. El repo del ARNÉS no tiene package.json ni .csproj: sus suites son
  # archivos sueltos declarados en `scripts/tests/suites.json`, que el pipeline de Azure ya corre cada
  # noche. Sin este runner el gate sale 3 («no se detectó stack») y nunca escribe tests-result.json: la
  # matriz de DoD marcaría criterios como NOT-RUN con la suite realmente verde. El runner usa la MISMA
  # lista que el nocturno.
  RUNNER="suites-json"
elif [[ -n "$GENERICO_NOMBRE" ]]; then
  # una herramienta de fábrica con su detector EN esta carpeta (go.mod, pytest.ini…) gana sobre la búsqueda de un
  # proyecto node en las subcarpetas: el proyecto es el de acá
  RUNNER="$GENERICO_NOMBRE"; GENERICO=1
else
  # workspace contenedor: primer subdir con package.json + un runner conocido
  for d in "$REPO"/*/; do
    # el de una carpeta que no se deja leer no frena a las demás: se dice, y se sigue con la que viene
    if [[ -f "${d}package.json" && ! -r "${d}package.json" ]]; then
      echo "[test-gate] ⚠️  no pude leer ${d}package.json: no sé si ahí hay pruebas, y no las corro" >&2; continue
    fi
    if _tg_paquete "$_TG_RE_VITEST" "${d}package.json"; then
      REPO_RUN="${d%/}"; RUNNER="vitest"; break
    fi
    if _tg_paquete "$_TG_RE_NODE" "${d}package.json"; then
      REPO_RUN="${d%/}"; RUNNER="node-test"; break
    fi
    if _tg_paquete "$_TG_RE_JEST" "${d}package.json"; then
      REPO_RUN="${d%/}"; RUNNER="jest"; break
    fi
  done
fi
REPO_RUN="${REPO_RUN:-$REPO}"
if [[ -z "$RUNNER" && -n "$GENERICO_NOMBRE" ]]; then RUNNER="$GENERICO_NOMBRE"; GENERICO=1; REPO_RUN="$REPO"; fi
GENERICO="${GENERICO:-}"

# Un solo proyecto con pruebas, en una subcarpeta (el back en `backend/` con pytest.ini y nada en la raíz): el deductor
# no tiene alcance que deducir, y la raíz no tiene corredor. Se corre ése, con su alcance, en vez de salir 3.
if [[ -z "$RUNNER" && -z "$SCOPE" && -n "$TG_CANDS" && "$TG_CANDS" != *,* ]]; then
  _UNICO="${TG_CANDS%%:*}"
  if [[ -n "$_UNICO" && "$_UNICO" != "." && -d "$REPO/$_UNICO" ]]; then
    echo "[test-gate] alcance: el único proyecto con pruebas, $_UNICO/" >&2
    trap - EXIT
    TYCON_TEST_SCOPE= exec bash "$SCRIPT_DIR/test-gate.sh" "$REPO" "$STORY_ARG" "$_UNICO" ${SUITE_ONLY:+--suite "$SUITE_ONLY"} ${TG_TOUCHED:+--touched}
  fi
fi

# `--suite` es una suite de suites.json: con otro corredor no hay a qué entrada apuntar.
if [[ -n "$SUITE_ONLY" && "$RUNNER" != "suites-json" ]]; then
  echo "[test-gate] 🔴 --suite sólo sirve en un repo con scripts/tests/suites.json; acá el corredor es ${RUNNER:-ninguno}: no corrí nada" >&2
  trap - EXIT
  exit 2
fi

if [[ -z "$RUNNER" ]]; then
  # 🔴 La salida 3 deja constancia y el check `tests` queda «sin medir»: sin artefacto, el revisor de
  # pruebas lo leería como «el portón no corrió» (un crítico falso), y sin tocar el marcador la historia cerraría sin decir
  # que nadie midió nada (o con el verde de una corrida anterior).
  _MIRADAS="$(cd "$REPO" && { echo "."; for d in */; do [[ -d "$d" ]] && echo "${d%/}/"; done; } | head -12 | paste -sd ',' - | sed 's/,/, /g')"
  _RAZON="el portón no sabe correr las pruebas de este repo: miré ${_MIRADAS} y no encontré un proyecto de .NET, Vitest, Jest, node --test, pytest, Go, Maven, Gradle, Karma ni Playwright. Para medirlas, declará el comando de pruebas del repo en el sitio de la organización: pestaña Configuración → Tu tecnología → Cómo se corren las pruebas (stack.test_runners de team-repos.json)"
  echo "[test-gate] 🟡 pruebas no medidas: $_RAZON" >&2
  node -e '
    const fs = require("fs"), p = require("path");
    const [out, storyId, ts, reason] = process.argv.slice(1);
    fs.mkdirSync(p.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({
      ts, story_id: storyId, runner: null, repo: null,
      suite_exit: 3, suite_green: false,
      no_stack: true, no_stack_reason: reason,
      totals: {},
      coverage: { per_new_file: {}, new_files_pct: null, threshold: null, meets_threshold: null },
      provenance: "test-gate.sh NO MIDIÓ — no reconoce ninguna herramienta de pruebas en el repo; no se corrió ninguna suite",
    }, null, 2) + "\n");
  ' "$OUT_FILE" "$STORY_ID" "$TS" "$_RAZON" || echo "[test-gate] ⚠️  no pude escribir la constancia en $OUT_FILE" >&2
  # Una parte o un repo hermano sin pruebas no toca el marcador: el total lo decide la corrida que los lanzó, donde 3 es
  # «sin pruebas acá» y otra parte o el repo de la story pueden estar en verde.
  if [[ "${TYCON_TEST_GATE_PART:-}" != "1" && "${TYCON_TEST_GATE_COMPANION:-}" != "1" ]]; then
    # si el marcador no se deja escribir, un verde de otra corrida no puede quedar en pie: el check queda en rojo
    if ! ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" mark-tests-not-measured "$_RAZON" ) >&2; then
      echo "[test-gate] ⚠️  no pude anotar «sin medir» en el marcador: el check tests queda en rojo" >&2
      marcar_tests_en_rojo 3 "pruebas no medidas (no pude anotar «sin medir»): $_RAZON"
    fi
  fi
  exit 3
fi

# El alcance dice ".NET" pero no hay solución ni proyecto EN esta carpeta → frenar (ver arriba).
if [[ "$RUNNER" == "dotnet" && -z "$_DOTNET_CORRIBLE" ]]; then
  _RAZON="el alcance '$REPO' contiene proyectos .NET más abajo, pero no tiene ningún .sln ni .csproj propio: 'dotnet test' ahí sale MSB1003"
  {
    echo ""
    echo "🔴 [test-gate] FRENADO — el alcance NO ES UN PROYECTO, es una carpeta que los contiene."
    echo "   $_RAZON"
    echo ""
    echo "   Pasá el proyecto de verdad:"
    for _sln in $(find "$REPO" -maxdepth 3 \( -name '*.sln' -o -name '*.csproj' \) -not -path '*/node_modules/*' -not -path '*/bin/*' -not -path '*/obj/*' 2>/dev/null | head -5); do
      echo "       test-gate.sh <repo> ${STORY_ID} $(dirname "$_sln")"
    done
    echo ""
    echo "   Por qué frena en vez de intentar: correr y fallar deja constancia EN ROJO con el"
    echo "   nombre de la story puesto, de un comando que no podía funcionar. Eso parece"
    echo "   verificación y es peor que no dejar nada."
    echo ""
  } >&2
  node -e '
    const fs = require("fs"), p = require("path");
    const [out, storyId, ts, reason] = process.argv.slice(1);
    fs.mkdirSync(p.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({
      ts, story_id: storyId, runner: null, repo: null,
      suite_exit: 4, suite_green: false,
      halted: true, halt_reason: reason,
      totals: {},
      coverage: { per_new_file: {}, new_files_pct: null, threshold: null, meets_threshold: null },
      provenance: "test-gate.sh FRENADO — el alcance no es un proyecto ejecutable, no se corrió ninguna suite",
    }, null, 2) + "\n");
  ' "$OUT_FILE" "$STORY_ID" "$TS" "$_RAZON"
  echo "[test-gate] constancia del freno → $OUT_FILE" >&2
  marcar_tests_en_rojo 4 "FRENADO: $_RAZON"
  exit 4
fi

# --- La herramienta que corre las pruebas tiene que estar ---
# Sin `npx` o sin `dotnet` en el PATH (en Windows pasa: Git Bash no ve lo que instaló otro shell), `run-check`
# lanzaría un comando inexistente y dejaría un rojo con totales vacíos. Acá se dice qué falta,
# el artefacto lo anota, y NO se corre nada: «no pude correr» no es «pasaron» ni «fallaron».
case "$RUNNER" in
  dotnet) _HERRAMIENTA="dotnet" ;;
  vitest|jest) _HERRAMIENTA="npx" ;;
  node-test) _HERRAMIENTA="npm" ;;
  *) _HERRAMIENTA="node" ;;
esac
[[ -n "$GENERICO" ]] && _HERRAMIENTA="$GENERICO_HERRAMIENTA"
# `command -v` sólo no alcanza: en Windows Git Bash encuentra el guion `npx`
# sin extensión, pero run-check lo lanza desde Node, que no lanza un `npx.cmd` sin shell; y bash cuenta también un
# archivo sin permiso de ejecución. `portable-tools.js can-launch` mira con la MISMA búsqueda con la que run-check lanza.
_NO_LANZA=""
if [[ "$_HERRAMIENTA" == ./* ]]; then
  # un envoltorio del proyecto (./gradlew): tiene que estar y poder ejecutarse; lo lanza bash, no run-check
  [[ -x "$REPO_RUN/${_HERRAMIENTA#./}" ]] || _NO_LANZA="no está en el proyecto o no se puede ejecutar"
elif [[ -n "$GENERICO" ]]; then
  # el comando de estas herramientas lo lanza bash (run-check corre `bash -c`): alcanza con que el shell lo vea
  command -v "$_HERRAMIENTA" >/dev/null 2>&1 || _NO_LANZA="no está en el PATH"
elif ! command -v "$_HERRAMIENTA" >/dev/null 2>&1; then
  _NO_LANZA="no está en el PATH"
elif ! _MOTIVO_LANZA="$(node "$SCRIPT_DIR/lib/portable-tools.js" can-launch "$_HERRAMIENTA" 2>&1)"; then
  _NO_LANZA="el shell lo ve, pero run-check no lo puede lanzar: ${_MOTIVO_LANZA:-sin motivo}"
fi
if [[ -n "$_NO_LANZA" ]]; then
  _RAZON="no pude correr las pruebas: falta $_HERRAMIENTA ($_NO_LANZA; el corredor $RUNNER lo necesita)"
  {
    echo ""
    echo "🔴 [test-gate] $_RAZON."
    echo "   No se corrió ninguna suite: esto NO es un resultado de las pruebas."
    echo "   Instalalo, o abrí la sesión con un PATH que lo vea, y volvé a correr test-gate.sh."
    echo ""
  } >&2
  node -e '
    const fs = require("fs"), p = require("path");
    const [out, storyId, ts, runner, tool, reason] = process.argv.slice(1);
    fs.mkdirSync(p.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({
      ts, story_id: storyId, runner, repo: null,
      suite_exit: 5, suite_green: false,
      halted: true, halt_reason: reason, missing_tool: tool,
      totals: {},
      coverage: { per_new_file: {}, new_files_pct: null, threshold: null, meets_threshold: null },
      provenance: "test-gate.sh NO CORRIÓ — falta la herramienta que corre las pruebas, no se ejecutó ninguna suite",
    }, null, 2) + "\n");
  ' "$OUT_FILE" "$STORY_ID" "$TS" "$RUNNER" "$_HERRAMIENTA" "$_RAZON"
  echo "[test-gate] constancia de que no se pudo correr → $OUT_FILE" >&2
  marcar_tests_en_rojo 5 "$_RAZON"
  exit 5
fi

# --- El entorno de pruebas ------------------------------------------------------------------------------------------
# La organización puede declarar cómo se prepara el entorno de pruebas de un repo (`stack.test_environments` de
# team-repos.json: una base local, un servidor levantado, variables, la versión de Node). Se prepara recién acá, cuando
# la suite va a correr: los cortes de arriba (sin story, alcance ambiguo, sin herramienta, sin pruebas) no preparan nada.
# Si este repo tiene uno y esta corrida todavía no lo preparó, el portón se vuelve a lanzar dentro de
# lib/test-environment.js: toma el candado del entorno (otra corrida que lo usa → 75, sin tocarlo), prepara, corre el
# portón con lo preparado (también los repos hermanos, que lo heredan), desarma y sale con la salida del portón. Si no
# queda listo, no corre nada y sale 8, «entorno sin preparar»: ni verde ni rojo. `TYCON_TEST_ENV=off` lo apaga.
# `name` sale bien también cuando no hay ninguno: si se cae, no se sabe, y sin el entorno una prueba puede saltearse sola y
# dar verde.
_TG_ENTORNO="$(node "$SCRIPT_DIR/lib/test-environment.js" name "$REPO" --story "$STORY_ARG")" \
  || _tg_sin_lectura "si el repo declara un entorno de pruebas" "lib/test-environment.js"
if [[ -n "$_TG_ENTORNO" ]]; then
  trap - EXIT
  exec node "$SCRIPT_DIR/lib/test-environment.js" run "$REPO" --story "$STORY_ARG" -- bash "$SCRIPT_DIR/test-gate.sh" ${_TG_ORIG[@]+"${_TG_ORIG[@]}"}
fi

# --- Correr la suite (UNA vez) vía run-check → exit code real + gates.log ----
# Las carpetas de resultados de más de 7 días que dejó la puerta (resumen y salida entera de cada suite roja) se borran
# acá: nadie más las limpia. Sólo las de este usuario con el nombre de mktemp de abajo.
node "$SCRIPT_DIR/lib/old-gate-results.js" "$TG_TMP" || true
RESULTS_DIR="$(mktemp -d "$TG_TMP/test-gate-XXXXXX")"
SUITE_EXIT=0
TEST_PROJECTS=()  # declarado arriba: la rama vitest también lo expande (set -u safe)

# 🔴 Marca de procedencia del check `tests`. `marker.js run-check tests` la lee y anota
# provenance='test-gate' en vez de 'run-check'; `complete-step run-tests` BLOQUEA un verde que no venga
# de acá. Un check verde con una fracción de las pruebas (sólo las que la story declara) no puede
# pasar por control: la corrida completa es la que cuenta.
export TYCON_TEST_GATE=1
# El buzón apagado para cada prueba: ninguna sube al buzón real del equipo, aunque se equivoque (la llave de esta
# máquina está en el árbol). La llave apunta a un archivo que no existe; una prueba que mide la subida pone sus propias
# variables y su destino de prueba.
export TYCON_MAILBOX=0 TYCON_NO_UPLOAD_RUNS=1 TYCON_MAILBOX_JSON="${TMPDIR:-/tmp}/sin-llave-del-buzon-$$/corridas-buzon.json" TYCON_SUITE_RUNNER=test-gate
# el tope de pruebas de un dev de producto: las suites del arnés piden su turno en su corredor
if [[ "$RUNNER" != "suites-json" ]]; then tg_tope_tomar; fi

# `--touched`: el filtro de lo tocado para vitest, jest y dotnet (lib/touched-filter.js). Sin poder filtrar bien (no se
# sabe qué se tocó, se tocó la configuración o un proyecto), corre entero y lo dice. Las demás herramientas, entero.
TG_FILTER_ARGS=()
TG_FILTER_JSON=""
if [[ -n "$TG_TOUCHED" && "$RUNNER" =~ ^(vitest|jest|dotnet)$ && -z "$SUITE_ONLY" ]]; then
  BASE_JSON="$(TYCON_TEST_GATE_CROSS_REPO="$TG_CROSS" node "$SCRIPT_DIR/lib/coverage-base.js" "$REPO" 2>/dev/null)" || BASE_JSON=""
  [[ -n "$BASE_JSON" ]] || BASE_JSON='{"ref":null,"source":null,"descartadas":[{"source":"coverage-base","motivo":"no se pudo correr lib/coverage-base.js"}]}'
  _tg_leer _TGF_BASE _TGF_BASE_SRC < <(node "$GATE_READ" base "$BASE_JSON" "corre entero") || { _TGF_BASE=""; _TGF_BASE_SRC=""; }
  _TGF_STORY=""; [[ -n "$STORY_ARG" && -f "$STORY_ARG" ]] && _TGF_STORY="$STORY_ARG"
  node "$SCRIPT_DIR/lib/touched-files.js" "$REPO_RUN" "$_TGF_STORY" "$_TGF_BASE" "$_TGF_BASE_SRC" > "$RESULTS_DIR/touched.json" 2>/dev/null \
    || echo '{"known":false,"reason":"touched-files.js falló"}' > "$RESULTS_DIR/touched.json"
  TG_FILTER_JSON="$(node "$SCRIPT_DIR/lib/touched-filter.js" "$RUNNER" "$REPO_RUN" "$RESULTS_DIR/touched.json" 2>/dev/null)" \
    || TG_FILTER_JSON='{"mode":"full","reason":"lib/touched-filter.js falló"}'
  # los argumentos del filtro, uno por renglón (son rutas o una expresión de dotnet: sin saltos de línea)
  while IFS= read -r _tgf; do [[ -n "$_tgf" ]] && TG_FILTER_ARGS+=("$_tgf"); done < <(node -e 'try{const j=JSON.parse(process.argv[1]);if(j.mode==="filtered")for(const a of j.args)process.stdout.write(String(a).replace(/[\r\n]/g,"")+"\n")}catch(e){}' "$TG_FILTER_JSON")
  _TGF_DESC="$(node -e 'try{const j=JSON.parse(process.argv[1]);process.stdout.write(String(j.mode==="filtered"?(j.describe||""):(j.reason||"")))}catch(e){}' "$TG_FILTER_JSON")"
  if [[ ${#TG_FILTER_ARGS[@]} -gt 0 ]]; then
    echo "[test-gate] con filtro (--touched): $_TGF_DESC. La suite completa corre al salir de los revisores, sin --touched."
  else
    TG_FILTER_JSON=""
    echo "[test-gate] --touched pedido, pero corre entero: $_TGF_DESC"
  fi
elif [[ -n "$TG_TOUCHED" && -z "$SUITE_ONLY" && "$RUNNER" != "suites-json" ]]; then
  # suites.json se acota por su cuenta (lo tocado, la liviana, `.test-gate.yaml`): ahí `--touched` no cambia nada
  echo "[test-gate] --touched pedido, pero el portón no sabe filtrar $RUNNER: corre entero"
fi
# el filtro ya escapado para los `bash -c` de abajo; vacío corre entero
_TGF_Q=""; [[ ${#TG_FILTER_ARGS[@]} -gt 0 ]] && _TGF_Q="$(printf ' %q' "${TG_FILTER_ARGS[@]}")"
# vitest: `run` entero, o `related <archivos> --run` con el filtro
_TGF_VITEST="run"; [[ -n "$_TGF_Q" ]] && _TGF_VITEST="related${_TGF_Q} --run --passWithNoTests"

if [[ -n "$GENERICO" ]]; then
  # El comando, con {results} ya reemplazado por la carpeta de esta corrida; la definición queda en runner.json para
  # el informe (qué reporte y qué cobertura leer). La marca de inicio sirve para leer sólo los reportes de esta corrida.
  node "$SCRIPT_DIR/lib/test-runners.js" resolve "$REPO_RUN" --results "$RESULTS_DIR" > "$RESULTS_DIR/runner.json" 2>/dev/null
  GENERICO_JSON="$(cat "$RESULTS_DIR/runner.json")"
  # el comando, de dónde salió y el comando sin cobertura (por si pytest no tiene pytest-cov): una sola lectura
  _tg_leer _CMD _CMD_ORIGEN _SIN_COV < <(node "$GATE_READ" runner "$GENERICO_JSON" command source commandWithoutCoverage) \
    || _tg_sin_lectura "el comando de la herramienta de pruebas"
  touch "$RESULTS_DIR/.inicio"
  echo "[test-gate] $RUNNER ($_CMD_ORIGEN): $_CMD"
  ( cd "$REPO_RUN" && node "$MARKER_JS" run-check tests -- \
      bash -c "set -o pipefail; $_CMD 2>&1 | tee $(printf %q "$RESULTS_DIR/run.log")" ) || SUITE_EXIT=$?
  # pytest sin pytest-cov rechaza --cov: se corre de nuevo sin cobertura, y el informe lo dice
  if [[ "$SUITE_EXIT" != "0" && "$SUITE_EXIT" != "75" && -n "$_SIN_COV" ]] && grep -q "unrecognized arguments: --cov" "$RESULTS_DIR/run.log" 2>/dev/null; then
    echo "[test-gate] ⚠️  $RUNNER sin pytest-cov: corre de nuevo sin cobertura" >&2
    echo "falta pytest-cov: las pruebas corrieron sin medir la cobertura" > "$RESULTS_DIR/sin-cobertura.txt"
    SUITE_EXIT=0
    ( cd "$REPO_RUN" && node "$MARKER_JS" run-check tests -- \
        bash -c "set -o pipefail; $_SIN_COV 2>&1 | tee $(printf %q "$RESULTS_DIR/run.log")" ) || SUITE_EXIT=$?
  fi
  # Las salidas 3 a 7 son del gate (sin pruebas, alcance, herramienta faltante, cero pruebas, sin acotar): la de una
  # herramienta no puede confundirse con ellas. pytest sale 5 cuando no encontró ninguna prueba: es un 6 del gate.
  if [[ "$RUNNER" == "pytest" && "$SUITE_EXIT" == "5" ]]; then
    echo "pytest no encontró ninguna prueba (salió 5)" > "$RESULTS_DIR/sin-pruebas.txt"
    SUITE_EXIT=6
  elif [[ "$SUITE_EXIT" =~ ^[3-7]$ ]]; then
    echo "[test-gate] $RUNNER salió $SUITE_EXIT: cuenta como falla (1), para no confundirlo con una salida del gate" >&2
    SUITE_EXIT=1
  fi
elif [[ "$RUNNER" == "dotnet" ]]; then
  # Race bi-assembly: `dotnet test` a nivel solución corre los assemblies de test EN PARALELO y, si
  # comparten la BD de test (DatabaseFixture droppea/recrea el schema), se pisan entre sí → exit=1 con
  # 0 failed reales. Si hay >1 proyecto de test, se corren SECUENCIALES, de a uno y TODOS: uno que sale rojo no deja
  # sin correr a los siguientes (una falla que ya estaba en el primero no esconde las del resto), y la salida es roja si
  # alguno salió rojo. Un solo run-check envuelve la corrida, con la salida real.
  while IFS= read -r tp; do TEST_PROJECTS+=("$tp"); done < <(find "$REPO_RUN" -maxdepth 3 -path '*/tests/*' -name '*.csproj' -not -path '*/node_modules/*' -not -path '*/bin/*' -not -path '*/obj/*' 2>/dev/null | sort)
  # Cross-check contra el .sln: el find por
  # layout '*/tests/*' puede DROPEAR un test project que viva fuera de tests/ o a
  # depth>3. Si el .sln declara MÁS proyectos test que los encontrados → warning
  # explícito + fallback a solución-level (corre TODO, aunque re-exponga la race —
  # nunca dropear assemblies en silencio).
  # La cuenta la hace este bash: un `grep` vacío o caído contesta «cero», y el proyecto que falta quedaba afuera callado.
  SLN_FILE=""
  for _sln in "$REPO_RUN"/*.sln; do if [[ -e "$_sln" ]]; then SLN_FILE="$_sln"; break; fi; done
  if [[ -n "$SLN_FILE" && ${#TEST_PROJECTS[@]} -ge 1 ]]; then
    SLN_TEST_COUNT=0
    _sln_texto="$(cat "$SLN_FILE" 2>/dev/null)" || _sln_texto=""
    # cada nombre de proyecto va entre comillas, y de su ruta cuenta el último tramo
    _tg_split $'"\\\n' "$_sln_texto"
    _sln_re='(^|[/._-])[Tt][Ee][Ss][Tt][Ss]?[/._-]|[Tt][Ee][Ss][Tt][Ss]?\.[Cc][Ss][Pp][Rr][Oo][Jj]'
    for _sln in ${_TG_PARTS[@]+"${_TG_PARTS[@]}"}; do
      if [[ "$_sln" =~ ^.+\.csproj ]] && [[ "${BASH_REMATCH[0]}" =~ $_sln_re ]]; then SLN_TEST_COUNT=$((SLN_TEST_COUNT + 1)); fi
    done
    if [[ -z "$_sln_texto" ]]; then
      echo "[test-gate] ⚠️ no pude leer $(basename "$SLN_FILE"), y sin él no sé si falta algún proyecto de test: corre la solución entera." >&2
      TEST_PROJECTS=()
    elif [[ "$SLN_TEST_COUNT" -gt ${#TEST_PROJECTS[@]} ]]; then
      echo "[test-gate] ⚠️ el .sln declara $SLN_TEST_COUNT proyectos de test pero find encontró ${#TEST_PROJECTS[@]} — fallback a solución-level para no dropear assemblies (OJO: re-expone la race bi-assembly; revisar el layout)." >&2
      TEST_PROJECTS=()
    fi
  fi
  if [[ ${#TEST_PROJECTS[@]} -gt 1 ]]; then
    echo "[test-gate] dotnet test SECUENCIAL — ${#TEST_PROJECTS[@]} proyectos de test (anti race bi-assembly), results → $RESULTS_DIR"
    SEQ_CMD="rc=0; "
    for tp in "${TEST_PROJECTS[@]}"; do
      SEQ_CMD+="dotnet test $(printf %q "$tp")${_TGF_Q} --collect:'XPlat Code Coverage' --results-directory $(printf %q "$RESULTS_DIR") --logger trx --nologo || rc=1; "
    done
    SEQ_CMD+='exit $rc'
    ( cd "$REPO_RUN" && node "$MARKER_JS" run-check tests -- bash -c "$SEQ_CMD" ) || SUITE_EXIT=$?
  else
    echo "[test-gate] dotnet test + coverage (1 sola corrida, results → $RESULTS_DIR)"
    ( cd "$REPO_RUN" && node "$MARKER_JS" run-check tests -- \
        dotnet test ${TG_FILTER_ARGS[@]+"${TG_FILTER_ARGS[@]}"} --collect:"XPlat Code Coverage" --results-directory "$RESULTS_DIR" --logger "trx;LogFileName=test-gate.trx" --nologo ) || SUITE_EXIT=$?
  fi
elif [[ "$RUNNER" == "node-test" ]]; then
  echo "[test-gate] node --test (1 sola corrida, salida → $RESULTS_DIR/node-test.txt)"
  # `set -o pipefail` es OBLIGATORIO acá: sin él el exit code que ve `run-check` sería el del
  # `tee` (siempre 0) y el gate daría verde con la suite en rojo — el mismo error de método que
  # `test-execution-discipline.md` prohíbe ("gatear sobre el exit code real, no sobre output
  # pipeado"). El `tee` hace falta porque `node --test` no tiene reporter a archivo como vitest.
  # TYCON_FULL_SUITE=1: los repos con guard anti-suite-completa lo exigen; donde no hay guard es inocuo.
  ( cd "$REPO_RUN" && node "$MARKER_JS" run-check tests -- \
      bash -c "set -o pipefail; TYCON_FULL_SUITE=1 npm test 2>&1 | tee $(printf %q "$RESULTS_DIR/node-test.txt")" ) || SUITE_EXIT=$?
elif [[ "$RUNNER" == "suites-json" ]]; then
  # Corre TODA la lista (diarias + semanales) con el mismo runner que usa el nocturno. El resumen
  # queda en $RESULTS_DIR/suites.json y el exit es el ACUMULADO: una roja o una AUSENTE = rojo.
  #
  # El runner corre en paralelo (según los núcleos y la carga) y DIFIERE las
  # suites con `gate_only_when_touching` que la story no toca (hoy exportador-real, 24-41 min). Para
  # eso necesita saber qué toca la story: lo declarado + el diff contra la base de la corrida + lo sin
  # trackear (lib/touched-files.js). La base se resuelve ACÁ, antes de correr, y el parser la reusa.
  # Si no se puede saber, no se pasa `--touched` y el runner corre todo — «no pude mirar» ≠ «no toca».
  #
  # El repo privado ADELGAZADO no trae lo que es del público. Medido solo, sus suites del público salían
  # ausentes y las de agent-skills corrían sobre el arnés INSTALADO (un verde que no dice nada de la rama). Se mide el
  # árbol armado —un clon del privado con sus cambios del disco y el público de la rama debajo— en una carpeta temporal
  # que se borra al salir, también si la corrida se corta. En la máquina corren sólo las suites que leen lo tocado (las
  # enteras las corre la CI del pedido y el nocturno): ver lib/private-tree.js.
  TG_TREE_ARGS=()
  _tg_thin=0
  node "$SCRIPT_DIR/lib/private-tree.js" detect "$REPO_RUN" || _tg_thin=$?
  # 0 «es», 10 «no es»; cualquier otra salida (el detector que se cae, node que falta) es «no sé», nunca «no es»
  if [[ "$_tg_thin" != "0" && "$_tg_thin" != "10" ]]; then
    [[ "$_tg_thin" == "4" ]] || echo "[test-gate] 🔴 el detector del privado adelgazado salió $_tg_thin: no sé si es el privado adelgazado, y medirlo solo leería el arnés instalado" >&2
    _tg_thin=4
  fi
  if [[ "$_tg_thin" == "4" ]]; then
    # la lista del privado adelgazado no se deja leer, o le falta su guion (el motivo, arriba): medirlo solo leería el
    # arnés instalado
    TG_NO_COMPANIONS="no se pudo saber si el repo es el privado adelgazado"
    marcar_tests_en_rojo 4 "no se pudo saber si el repo es el privado adelgazado (el motivo, arriba): no corrí nada"
    exit 4
  fi
  if [[ "$_tg_thin" == "0" ]]; then
    _tg_tmp_root="${TYCON_PRIVATE_TREE_TMP:-${TMPDIR:-/tmp}}"
    mkdir -p "$_tg_tmp_root"
    TG_PRIVATE_TREE_DIR="$(mktemp -d "${_tg_tmp_root%/}/arbol-privado-XXXXXX")" || { echo "[test-gate] 🔴 no pude crear la carpeta temporal del árbol armado en $_tg_tmp_root" >&2; TG_NO_COMPANIONS="no se pudo crear la carpeta del árbol armado"; marcar_tests_en_rojo 4 "no pude crear la carpeta del árbol armado"; exit 4; }
    trap 'cortar_arbol_privado 143' TERM
    trap 'cortar_arbol_privado 130' INT
    trap 'cortar_arbol_privado 129' HUP
    _TG_STORY_ARG="-"; [[ -n "$STORY_ARG" && -f "$STORY_ARG" ]] && _TG_STORY_ARG="$STORY_ARG"
    if ! _TG_TREE_JSON="$(node "$SCRIPT_DIR/lib/private-tree.js" build "$REPO_RUN" "$_TG_STORY_ARG" "$TG_PRIVATE_TREE_DIR")"; then
      # Sin público para poner debajo, o sin poder armar el árbol (el motivo, arriba): no se corre nada, y no es verde.
      TG_NO_COMPANIONS="no se pudo armar el árbol del privado adelgazado"
      marcar_tests_en_rojo 4 "no pude armar el árbol del privado adelgazado (el motivo, arriba): no corrí nada"
      exit 4
    fi
    _tg_tree_field() { node -e 'const j=JSON.parse(process.argv[1]);const v=process.argv[2].split(".").reduce((o,k)=>o==null?o:o[k],j);process.stdout.write(v==null?"":String(v))' "$_TG_TREE_JSON" "$1"; }
    # qué se mide y contra qué, leído una vez. Vacío no pasa: sin la carpeta de las skills, las suites leerían el arnés instalado
    _TG_PUB_ROOT="$(_tg_tree_field base.root)"; _TG_PRIV_ROOT="$(_tg_tree_field private.root)"; _TG_PUB_SOURCE="$(_tg_tree_field base.source)"
    _TG_TREE_DIR="$(_tg_tree_field tree)"; _TG_TREE_SKILLS="$(_tg_tree_field skills)"
    if [[ -z "$_TG_PUB_ROOT" || -z "$_TG_PRIV_ROOT" || -z "$_TG_PUB_SOURCE" || -z "$_TG_TREE_DIR" || -z "$_TG_TREE_SKILLS" ]]; then
      _tg_sin_lectura "los datos del árbol armado del privado" "lib/private-tree.js"
    fi
    TG_TREE_PUB_ROOT="$_TG_PUB_ROOT"
    # el juez de heredados mide un caso que la foto no conoce sobre los dos origin/main: le pasa de qué repos
    _TG_HEREDADOS_ARGS=(--assembled --private "$_TG_PRIV_ROOT" --public "$_TG_PUB_ROOT")
    _tg_rama="$(_tg_tree_field base.branch)"
    _tg_equipo="$(_tg_tree_field team)"
    # de dónde salió la capa del equipo (lib/private-tree.js → teamLayer): la variable, lo que declara la máquina, o
    # ninguna; lo declarado que no sirve se dice acá y no se usa
    case "$(_tg_tree_field teamSource)" in
      env) _tg_capa="capa del equipo: $_tg_equipo (de HARNESS_TEAM_DIR)" ;;
      machine) if [[ -n "$_tg_equipo" ]]; then _tg_capa="capa del equipo: $_tg_equipo (declarada por la máquina: paths.team)"
               else _tg_capa="sin capa del equipo: $(_tg_tree_field teamProblem)"; fi ;;
      *) _tg_capa='sin capa del equipo (ni HARNESS_TEAM_DIR ni paths.team en la configuración de la máquina)' ;;
    esac
    # Sin la rama de la story en el público, debajo va la versión del servidor y lo tocado es sólo del privado.
    _TG_PUB_TOUCHED="$_TG_PUB_ROOT"
    if [[ "$_TG_PUB_SOURCE" == "server" ]]; then
      _TG_PUB_TOUCHED="-"
      echo "[test-gate] árbol armado del privado adelgazado — público debajo: versión del servidor (origin/main de $_TG_PUB_ROOT, commit $(_tg_tree_field base.commit | cut -c1-12) del $(_tg_tree_field base.date | cut -c1-16)): esa carpeta está en ${_tg_rama:-un commit suelto}, que no es la rama del privado ni nombra la story ·$_tg_capa · armado en $(_tg_tree_field seconds) s"
    else
      echo "[test-gate] árbol armado del privado adelgazado — público debajo: $_TG_PUB_ROOT (rama ${_tg_rama:-suelta}, commit $(_tg_tree_field base.commit | cut -c1-12)$([[ "$(_tg_tree_field base.uncommitted)" == "true" ]] && echo ', con cambios sin commit')) · $_tg_capa · armado en $(_tg_tree_field seconds) s"
    fi
    # el árbol vive en la carpeta temporal: las HOME vacías de las portables van bajo `.advisors/` del privado de verdad
    # (git la ignora), fuera de ella, porque hay suites que tratan esa carpeta como «de prueba»
    export TYCON_SUITE_HOMES_ROOT="${TYCON_SUITE_HOMES_ROOT:-$REPO_RUN/.advisors}"
    # El alcance del privado se lee del privado de verdad (lo commiteado, lib/test-gate-scope.js), no del árbol
    # temporal. Si acota, el árbol SUMA `--scoped-by-repo` a `--only-touched`: sabiendo qué se tocó y sin suite que lo
    # lea, cierra en verde diciendo quién corre la completa; sin saber qué se tocó, `--only-touched` lo deja en 7 sin
    # correr nada (`--scoped-by-repo` sola correría todas las suites del árbol).
    _tg_scope_rc=0
    _tg_scope_by="$(node "$SCRIPT_DIR/lib/test-gate-scope.js" "$REPO_RUN")" || _tg_scope_rc=$?
    REPO_RUN="$_TG_TREE_DIR"
    TG_TREE_ARGS=(--skills "$_TG_TREE_SKILLS" --only-touched)
    if [[ "$_tg_scope_rc" == "0" && -n "$_tg_scope_by" ]]; then
      TG_FULL_SUITE_BY="$_tg_scope_by"
      TG_TREE_ARGS+=(--scoped-by-repo "$TG_FULL_SUITE_BY")
    elif [[ "$_tg_scope_rc" != "10" ]]; then
      echo "[test-gate] ⚠️  no pude leer test_gate de .test-gate.yaml del privado (salió $_tg_scope_rc): el árbol acota como siempre, sin cerrar en verde lo que ninguna suite lee" >&2
    fi
    echo "[test-gate] en la máquina corren sólo las suites que leen lo tocado; las otras quedan diferidas (las corre la CI del pedido y el nocturno)"
  fi
  # --- Primero la suite que falló ---
  # Una corrida completa roja anota en el marcador las suites que fallaron (`tests-failed record`). Mientras quede alguna,
  # la completa no lanza nada: sale 76 y da el comando para repetir cada una sola. Relanzar todas para ver si se arregló
  # una cuesta la suite entera cada vez. «Completa» es la de arriba sin `--suite`, con los recortes que la puerta pone
  # sola (lo tocado, la liviana, la cruzada); una parte o un repo hermano no anotan ni se niegan.
  # `--suite <ruta>` corre esa sola en el check `tests-suite`: en verde la saca de la lista. Una suite sola no es la
  # corrida completa: no escribe el check `tests`, salvo en una corrida acotada (la completa la corre la CI del pedido),
  # sin lo guardado de la completa roja, cuando saca la última roja y la constancia queda en verde. De tests-result.json,
  # la constancia de la completa que lee el revisor de pruebas, sólo saca su falla si es de esa misma completa: ver
  # `tests-failed clear`.
  # Repetir solas cierra, en un repo que acota el portón o en el árbol armado del privado: con la
  # lista vacía, la próxima completa no siempre corre todo. Si la carpeta no cambió desde la completa roja ni desde cada
  # repetición, cierra con lo guardado sin correr ninguna suite (la carpeta no cambió). Si cambió entre la completa y las
  # repeticiones, corren sólo las suites que leen lo cambiado. Si no, corre la completa como siempre (ver abajo).
  _TG_SUITES_FILE="$REPO_RUN/scripts/tests/suites.json"
  # --- La espera a main ---
  # La de este repo se lee una sola vez por corrida (marker.js waiting-on-main suites): las suites de la lista de esta
  # corrida que esperan a main, y el id de su registro. Si no se deja leer, la corrida no se acota (TG_WAIT_NO). Se borra
  # suite por suite, sólo con la suite medida en esta corrida: una corrida ocupada, sin turno o cortada no la borra, y una
  # que sale 0 sin haberla corrido tampoco.
  # Las suites que esperan se leen del JSON una vez, cuando cambia (TG_WAIT_SUITES), no en cada pregunta.
  TG_WAIT_JSON='{"id":null,"suites":[]}'; TG_WAIT_SUITES='[]'; TG_WAIT_NO=""
  leer_espera_main() {
    local out rc=0
    out="$(cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" waiting-on-main suites --repo "$REPO_STORY" --list "$_TG_SUITES_FILE")" || rc=$?
    if [[ "$rc" == "0" && -n "$out" ]]; then
      TG_WAIT_JSON="$out"
      _tg_leer TG_WAIT_SUITES < <(node "$GATE_READ" wait-suites "$TG_WAIT_JSON") || _tg_sin_lectura "las suites que esperan a main"
    else TG_WAIT_NO="no pude leer la espera a main (salió $rc)"; fi
  }
  _tg_espera_suites() { printf '%s' "$TG_WAIT_SUITES"; }
  # lo que corrió en esta corrida sale de la espera: en el cierre con lo guardado, el resumen nuevo, no el juntado
  _tg_borrar_espera_medida() {
    local medido="$RESULTS_DIR/suites.json"
    [[ "${TG_CLOSE_MODE:-}" == "same" ]] && return 0
    [[ "${TG_CLOSE_MODE:-}" == "changed" && -s "$RESULTS_DIR/suites-nuevas.json" ]] && medido="$RESULTS_DIR/suites-nuevas.json"
    [[ -s "$medido" ]] || return 0
    ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" waiting-on-main clear --repo "$REPO_STORY" --measured "$medido" ) \
      || echo "[test-gate] ⚠️  no pude sacar de la espera a main las suites que corrieron: queda anotada hasta la próxima corrida" >&2
  }
  # Roja con una suite que esperaba a main: si main ya pasó y esta rama no lo trae, se dice antes de que se arregle la
  # suite (lib/main-check.js branch-check, que no afirma nada que no pueda comprobar).
  _tg_branch_check() {
    local id linea rc=0
    id="$(node -e 'try{const w=JSON.parse(process.argv[1]);const r=JSON.parse(require("fs").readFileSync(process.argv[2],"utf8"));const rojas=new Set((r.fallas||[]).map((f)=>f&&f.entrada&&f.entrada.ruta));if(w.id&&(w.suites||[]).some((s)=>rojas.has(s)))process.stdout.write(w.id)}catch(e){process.stdout.write("?")}' "$TG_WAIT_JSON" "$RESULTS_DIR/suites.json")"
    if [[ "$id" == "?" ]]; then
      echo "🟡 [test-gate] no pude comprobar si main ya pasó (la espera o el resumen no se dejan leer): si una suite esperaba a main, traé main antes de tocarla" >&2
      return 0
    fi
    [[ -n "$id" ]] || return 0
    linea="$(node "$SCRIPT_DIR/lib/main-check.js" branch-check --repo "$REPO_RUN" --id "$id" 2>&1)" || rc=$?
    if [[ "$rc" != "0" ]]; then echo "🟡 [test-gate] no pude comprobar si main ya pasó (branch-check salió $rc: ${linea%%$'\n'*})" >&2
    elif [[ "$linea" == "no pude comprobar"* ]]; then echo "🟡 [test-gate] $linea" >&2
    elif [[ -n "$linea" ]]; then echo "🔴 [test-gate] $linea" >&2; fi
    return 0
  }
  if [[ -n "$SUITE_ONLY" ]]; then
    _tg_has=0
    node "$SCRIPT_DIR/lib/failed-first.js" has "$_TG_SUITES_FILE" "$SUITE_ONLY" || _tg_has=$?
    if [[ "$_tg_has" != "0" ]]; then
      [[ "$_tg_has" == "1" ]] && echo "[test-gate] 🔴 $SUITE_ONLY no está en $_TG_SUITES_FILE: no corrí nada (la ruta es la de su entrada, sin la raíz)" >&2
      borrar_arbol_privado; trap - EXIT; exit 2
    fi
    _TG_ONE_ARGS=()
    [[ -n "${TG_PRIVATE_TREE_DIR:-}" ]] && _TG_ONE_ARGS=(--skills "$_TG_TREE_SKILLS")
    echo "[test-gate] una sola suite: $SUITE_ONLY (mismo ambiente que la corrida completa; no escribe el check tests; en verde, saca su falla de la constancia de la completa)"
    _tg_rc=0
    # la repetición vuelve a medir esta suite: si no sale 78, sale de la espera a main al terminar (abajo)
    leer_espera_main
    # La foto de la carpeta en que corre la repetición: para cerrar sin otra completa, la carpeta de ahora
    # tiene que ser ésta. Sin foto, la repetición no se suma y la completa corre entera.
    _TG_ONE_TREE=""
    if [[ -z "${TG_PRIVATE_TREE_DIR:-}" ]]; then
      _TG_ONE_TREE="$(node "$SCRIPT_DIR/lib/after-main.js" snapshot "$REPO_RUN" 2>/dev/null | node -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>{try{process.stdout.write(JSON.parse(t).tree||"")}catch(e){}})' || true)"
    elif node "$SCRIPT_DIR/lib/after-main.js" snapshot-tree "$_TG_PRIV_ROOT" "$_TG_PUB_ROOT" "$_TG_PUB_SOURCE" "$(_tg_tree_field base.commit)" "${_tg_equipo:--}" "$(_tg_tree_field measured.private)" "$(_tg_tree_field measured.public)" > "$RESULTS_DIR/one-start.json" 2>/dev/null; then
      # en el árbol armado, la foto de cada repo, en una línea: la misma que compara lo guardado
      _TG_ONE_TREE="$(node "$SCRIPT_DIR/lib/after-main.js" fingerprint "$RESULTS_DIR/one-start.json" 2>/dev/null || true)"
    fi
    [[ -n "$_TG_ONE_TREE" ]] || echo "[test-gate] ⚠️  no pude sacar la foto de la carpeta: esta repetición no se suma a lo guardado y la próxima completa corre entera" >&2
    # --run-check: el corredor lo anota en el resumen con las marcas de la puerta; en rojo guarda además los casos que
    # fallaron y la salida entera de cada suite (la cola de run-check sola deja afuera el caso del medio).
    ( cd "$REPO" && node "$MARKER_JS" run-check tests-suite -- \
        node "$SCRIPT_DIR/lib/run-suites-json.js" "$REPO_RUN" "$RESULTS_DIR/suites.json" --suite "$SUITE_ONLY" ${_TG_ONE_ARGS[@]+"${_TG_ONE_ARGS[@]}"} --coverage "$RESULTS_DIR/coverage" --run-check tests-suite ) || _tg_rc=$?
    # El mismo juez que en la completa: si ya estaba roja antes del cambio (la foto o la base), avisa, no frena y sale de la
    # lista. Sin él, la completa se seguiría negando por un rojo que el pedido no frena.
    _TG_ONE_INHERITED=""
    if [[ "$_tg_rc" == "1" && -f "$RESULTS_DIR/suites.json" ]]; then
      _tg_her=0
      TYCON_MAIN_CHECK=1 node "$SCRIPT_DIR/lib/inherited-reds.js" apply "$REPO_RUN" "$RESULTS_DIR/suites.json" ${_TG_HEREDADOS_ARGS[@]+"${_TG_HEREDADOS_ARGS[@]}"} || _tg_her=$?
      if [[ "$_tg_her" == "0" ]]; then
        echo "🟡 [test-gate] $SUITE_ONLY ya estaba roja antes del cambio, en el nocturno de esta mañana o en la base: avisa y no frena, igual que en la validación del pedido" >&2
        ( cd "$REPO" && TYCON_TEST_GATE_MARK=1 node "$MARKER_JS" run-check tests-suite -- node -e 'console.error(`test-gate: ${process.argv[1]} ya estaba roja antes del cambio: avisa, no frena`)' "$SUITE_ONLY" ) >&2 \
          || echo "[test-gate] ⚠️  no pude dejar en verde el check tests-suite: queda como lo dejó la corrida" >&2
        _tg_rc=0
        _TG_ONE_INHERITED=1
      fi
      # 78: la suite está roja también en la punta de main, con los mismos casos (el tercer juez, lib/main-check.js): es
      # de main, no de la historia. La corrida espera a main: la espera queda anotada (marcador, registro de main roto,
      # nota de la sesión) y la suite sale de la lista de repetir primero. No es verde ni rojo: no queda tests-result.json.
      # Si la espera no se pudo anotar, no hay registro que la cierre ni id que esperar: no sale 78, sigue roja como si main
      # no se hubiera medido, y lo dice (un «no sé» no pone a nadie a esperar).
      if [[ "$_tg_her" == "78" ]]; then
        # --merge: la espera de las otras suites sigue; esta repetición suma la suya, no la reemplaza
        if ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" waiting-on-main set --repo "$REPO_STORY" --tree "$REPO_RUN" --summary "$RESULTS_DIR/suites.json" --run "$TYCON_TEST_GATE_RUN" --merge --single-suite ); then
          rm -f "$OUT_FILE"
          echo "🟡 [test-gate] $SUITE_ONLY está roja también en la punta de main, con los mismos casos: la corrida espera a main (arriba, el registro). No es un rojo de la historia: no toques esa prueba ni el código por eso; no quedó tests-result.json." >&2
          borrar_arbol_privado; trap - EXIT; exit 78
        fi
        echo "🔴 [test-gate] no pude anotar la espera a main (arriba, el motivo): $SUITE_ONLY sigue roja como si main no se hubiera medido" >&2
      fi
    fi
    # lo que corrió sale de la espera a main; roja y con la suite en la espera, si main ya pasó y la rama no lo trae, lo dice
    [[ "$_tg_rc" == "1" ]] && _tg_branch_check
    [[ "$_tg_rc" == "0" || "$_tg_rc" == "1" ]] && _tg_borrar_espera_medida
    # roja sola (no ocupada ni sin turno): si es de la lista de la completa, vuelve a la lista de las que fallaron y deja de
    # contar como verde (marker.js tests-failed repeat-red; el cierre de turno lo lee)
    if [[ "$_tg_rc" != "0" && "$_tg_rc" != "75" && "$_tg_rc" != "77" ]]; then
      ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" tests-failed repeat-red --path "$SUITE_ONLY" --repo "$REPO_STORY" ) \
        || echo "[test-gate] ⚠️  no pude anotar que $SUITE_ONLY volvió a fallar sola: el cierre de turno no va a dar por vieja la completa" >&2
    fi
    if [[ "$_tg_rc" == "0" ]]; then
      # La copia que viaja de la constancia, donde la escribe el informe: la clave de la evidencia (o el id) en su carpeta.
      _TG_SEALED=""
      if [[ -n "$STORY_ARG" && -z "${TYCON_EVIDENCE_KEY_FAILED:-}" ]]; then
        _TG_SEALED="${TYCON_EVIDENCE_DIR:-$REPO/.advisors/dod-runtime}/${TYCON_EVIDENCE_KEY:-$STORY_ID}-tests-result.json"
      fi
      # Quién corre la completa si esta corrida está acotada (la cruzada, el árbol armado del privado o el repo que acota
      # en .test-gate.yaml): con eso, sacar la última roja con la constancia en verde deja el check `tests` en verde.
      _TG_ONE_BY=""
      if [[ "$TG_CROSS" == "1" ]]; then _TG_ONE_BY="la CI del pedido (la corrida cruzada se acota a lo tocado)"
      elif [[ -n "${TG_PRIVATE_TREE_DIR:-}" ]]; then _TG_ONE_BY="la CI del pedido y el nocturno (árbol armado del privado)"
      else
        # salida 10: el repo no acota (lo normal); otra salida no acota y se dice, con el motivo que imprimió arriba
        _tg_one_rc=0
        _TG_ONE_BY="$(node "$SCRIPT_DIR/lib/test-gate-scope.js" "$REPO_RUN")" || _tg_one_rc=$?
        if [[ "$_tg_one_rc" != "0" ]]; then
          [[ "$_tg_one_rc" == "10" ]] || echo "[test-gate] ⚠️  no pude leer test_gate de .test-gate.yaml (salió $_tg_one_rc): la repetición no deja el check tests en verde" >&2
          _TG_ONE_BY=""
        fi
      fi
      ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" tests-failed clear --path "$SUITE_ONLY" --repo "$REPO_STORY" ${_TG_ONE_TREE:+--summary "$RESULTS_DIR/suites.json" --tree "$_TG_ONE_TREE" --coverage-file "$RESULTS_DIR/coverage/lcov.info"} \
          --result "$OUT_FILE" --story-id "$STORY_ID" ${_TG_SEALED:+--sealed "$_TG_SEALED"} ${_TG_ONE_INHERITED:+--inherited} ${_TG_ONE_BY:+--full-suite-by "$_TG_ONE_BY"} ) \
        || echo "[test-gate] ⚠️  $SUITE_ONLY salió verde pero no pude sacarla de la lista de las que fallaron: la corrida completa la va a seguir pidiendo" >&2
    fi
    borrar_arbol_privado; trap - EXIT; exit "$_tg_rc"
  fi
  if [[ "${TYCON_TEST_GATE_PART:-}" != "1" && "${TYCON_TEST_GATE_COMPANION:-}" != "1" ]]; then
    TG_TOP_FULL=1
    # cuánto tardó la corrida de arriba, para su renglón en gates.log
    _TG_T0_S="$(date +%s)"
    _tg_pend=0
    ( cd "$REPO" && node "$MARKER_JS" tests-failed pending --suites "$_TG_SUITES_FILE" --gate "$SCRIPT_DIR/test-gate.sh" --repo "$REPO_STORY" ${STORY_ARG:+--story "$STORY_ARG"} ) || _tg_pend=$?
    if [[ "$_tg_pend" == "76" ]]; then
      # el artefacto de una corrida anterior no puede quedar a la vista: se leería como el resultado de ésta
      rm -f "$OUT_FILE"
      TG_NO_COMPANIONS="primero se repiten solas las suites que fallaron"
      exit 76
    fi
    [[ "$_tg_pend" == "0" ]] || echo "[test-gate] ⚠️  no pude leer la lista de las suites que fallaron (salida $_tg_pend): corro la completa igual" >&2
  fi
  # la espera a main de este repo, también en una parte y en un hermano: lo que espera corre en esta corrida
  leer_espera_main
  [[ -n "$TG_WAIT_NO" ]] && echo "[test-gate] ⚠️  $TG_WAIT_NO: la corrida no se acota con lo guardado ni con lo que trajo main" >&2
  [[ "$(_tg_espera_suites)" != "[]" ]] && echo "[test-gate] esperan a main en este repo: $(_tg_espera_suites)"
  BASE_JSON="$(TYCON_TEST_GATE_CROSS_REPO="$TG_CROSS" node "$SCRIPT_DIR/lib/coverage-base.js" "$REPO" 2>/dev/null)" || BASE_JSON=""
  [[ -n "$BASE_JSON" ]] || BASE_JSON='{"ref":null,"source":null,"descartadas":[{"source":"coverage-base","motivo":"no se pudo correr lib/coverage-base.js"}]}'
  # Sin base, touched-files dice «no sé» y el runner corre todo (el lado seguro; la corrida cruzada sale 7 sin correr
  # nada); igual se dice por qué. En el árbol armado del privado lo tocado sale de los dos repos, no de esta base.
  _TG_SIN_TOCADO="corren todas las suites"
  [[ -n "${TG_PRIVATE_TREE_DIR:-}" ]] && _TG_SIN_TOCADO="en el árbol armado lo tocado sale de los dos repos, no de esta base"
  [[ "$TG_CROSS" == "1" ]] && _TG_SIN_TOCADO="sin acotar — no corre ninguna suite (salida 7), la cubre la CI del pedido"
  # La base y de dónde salió (env · marcador · HEAD), en una lectura: con «HEAD» por defecto lo commiteado no se ve, y
  # touched-files contesta «no sé». Una base ilegible se avisa por stderr.
  _tg_leer _TG_BASE _TG_BASE_SRC < <(node "$GATE_READ" base "$BASE_JSON" "$_TG_SIN_TOCADO") || _tg_sin_lectura "la base de la corrida"
  _TG_STORY_FILE=""; [[ -n "$STORY_ARG" && -f "$STORY_ARG" ]] && _TG_STORY_FILE="$STORY_ARG"
  # `${arr[@]+…}`: con el arreglo vacío y `set -u`, el bash 3.2 de macOS corta con «unbound variable».
  TOUCHED_ARGS=()
  if [[ -n "${TG_PRIVATE_TREE_DIR:-}" ]]; then
    # en el árbol armado, lo tocado es lo de los dos repos (las rutas del árbol son las de cada uno)
    if node "$SCRIPT_DIR/lib/private-tree.js" touched "$REPO" "$_TG_PUB_TOUCHED" "$_TG_STORY_ARG" "$RESULTS_DIR/touched.json" 2>"$RESULTS_DIR/touched.err"; then
      TOUCHED_ARGS=(--touched "$RESULTS_DIR/touched.json")
      # el informe cuenta las líneas tocadas en cada repo contra su base (no el árbol contra la base del privado). Va
      # sólo al informe, en su línea: exportada, la heredaban las suites que corren su propio portón de juguete.
      TG_TREE_TOUCHED_FILE="$RESULTS_DIR/touched.json"
    else
      echo "[test-gate] ⚠️  no pude averiguar qué archivos toca la story en los dos repos ($(head -1 "$RESULTS_DIR/touched.err")): sin acotar — no corre ninguna suite (salida 7), la cubre la CI del pedido" >&2
    fi
  elif node "$SCRIPT_DIR/lib/touched-files.js" "$REPO_RUN" "$_TG_STORY_FILE" "$_TG_BASE" "$_TG_BASE_SRC" > "$RESULTS_DIR/touched.json" 2>"$RESULTS_DIR/touched.err"; then
    TOUCHED_ARGS=(--touched "$RESULTS_DIR/touched.json")
  else
    echo "[test-gate] ⚠️  no pude averiguar qué archivos toca la story ($(head -1 "$RESULTS_DIR/touched.err")): $_TG_SIN_TOCADO" >&2
  fi
  # En una corrida liviana (sólo documentación) corren sólo las suites que leen lo tocado; las demás quedan
  # «diferidas por corrida liviana», con la lista en el resumen. El tamaño lo dice el marcador de la sesión; sin
  # marcador legible, todo como siempre. Sin saber qué toca la story, el runner corre todo igual.
  LIGHT_ARGS=()
  # La corrida cruzada se acota a lo tocado: las ~400 suites del repo de código no corren enteras en la máquina del dev,
  # las corre la CI del pedido. Sin poder acotar, el corredor sale 7 («sin acotar») sin correr nada.
  if [[ "$TG_CROSS" == "1" ]]; then
    LIGHT_ARGS=(--only-touched)
    echo "[test-gate] la story vive en otro repo: corren sólo las suites que leen lo tocado (la completa la corre la CI del pedido)"
  elif [[ -z "${TG_PRIVATE_TREE_DIR:-}" ]]; then
    # El repo declara en `.test-gate.yaml` (lo commiteado: `test_gate`, lib/test-gate-scope.js) que su suite entera
    # la corre una CI antes del merge: en la máquina corren sólo las suites que leen lo tocado. Sin la clave, todo.
    _tg_scope_rc=0
    TG_FULL_SUITE_BY="$(node "$SCRIPT_DIR/lib/test-gate-scope.js" "$REPO_RUN")" || _tg_scope_rc=$?
    if [[ "$_tg_scope_rc" == "0" && -n "$TG_FULL_SUITE_BY" ]]; then
      LIGHT_ARGS=(--scoped-by-repo "$TG_FULL_SUITE_BY")
      echo "[test-gate] el repo acota el portón (test_gate en .test-gate.yaml): si se sabe qué se tocó, corren sólo las suites que lo leen; la suite completa la corre $TG_FULL_SUITE_BY"
    elif [[ "$_tg_scope_rc" != "10" ]]; then
      echo "[test-gate] ⚠️  no pude leer test_gate de .test-gate.yaml (salió $_tg_scope_rc): corre la suite entera" >&2
    fi
  fi
  # Ya acotado porque una CI corre la completa, y lo único que cambió desde la última corrida es lo que trajo main: corren
  # las suites que fallaron y las que nombran lo que trajo main (lib/after-main.js). Lo de la historia ya se midió. Cualquier
  # otro cambio corre lo de siempre. Lo medido se anota al cerrar; si esta corrida no termina, no queda nada anotado.
  # En el árbol armado se compara cada repo de verdad: el árbol es una carpeta nueva cada vez, y main no la tiene.
  if [[ "$TG_TOP_FULL" == "1" ]]; then
    TG_MEASURED="$OUT_DIR/test-gate-measured.json"
    _tg_acotado="${#LIGHT_ARGS[@]}"
    if [[ -n "${TG_PRIVATE_TREE_DIR:-}" ]]; then
      # el árbol armado siempre está acotado: sus suites enteras las corren la CI del pedido y el nocturno
      _tg_acotado=1
      _tg_foto=(snapshot-tree "$_TG_PRIV_ROOT" "$_TG_PUB_ROOT" "$_TG_PUB_SOURCE" "$(_tg_tree_field base.commit)" "${_tg_equipo:--}" "$(_tg_tree_field measured.private)" "$(_tg_tree_field measured.public)")
      _tg_decide=(decide-tree)
    else
      _tg_foto=(snapshot "$REPO_RUN")
      _tg_decide=(decide "$REPO_RUN")
    fi
    if node "$SCRIPT_DIR/lib/after-main.js" "${_tg_foto[@]}" > "$RESULTS_DIR/measured-start.json"; then
      # con suites que esperan a main (o sin poder leer la espera), no: lo que esperaba tiene que volver a correr
      if [[ "$_tg_acotado" -gt 0 && "${TYCON_GATE_ALL_SUITES:-}" != "1" && -z "$TG_WAIT_NO" && "$(_tg_espera_suites)" == "[]" ]] \
        && node "$SCRIPT_DIR/lib/after-main.js" "${_tg_decide[@]}" "$TG_MEASURED" "$RESULTS_DIR/measured-start.json" "$RESULTS_DIR/touched.json"; then
        TOUCHED_ARGS=(--touched "$RESULTS_DIR/touched.json")
        if [[ -n "${TG_PRIVATE_TREE_DIR:-}" ]]; then
          TG_TREE_ARGS=(--skills "$_TG_TREE_SKILLS" --scoped-by-repo "${TG_FULL_SUITE_BY:-la CI del pedido}")
          TG_TREE_TOUCHED_FILE=""
        else
          LIGHT_ARGS=(--scoped-by-repo "${TG_FULL_SUITE_BY:-la CI del pedido}")
        fi
        TG_AFTER_MAIN=1
      fi
      rm -f "$TG_MEASURED"
    else
      echo "[test-gate] ⚠️  no pude anotar qué mide esta corrida: si después se trae main, corre lo de siempre" >&2
      rm -f "$TG_MEASURED"
      TG_MEASURED=""
    fi
  fi
  # El marcador se pregunta una vez por corrida: `get --strict` da la misma salida que `get`, y además sale distinto de 0
  # con un marcador roto. De esa salida, en una lectura, salen el tamaño de la corrida, la historia y la nota de la última
  # corrida (abajo); un tamaño ilegible se avisa por stderr.
  _TG_GET_RC=0
  _TG_GET="$(node "$MARKER_JS" get --strict 2>/dev/null)" || _TG_GET_RC=$?
  _tg_leer _TG_SIZE _TG_MARKER_STORY _TG_NOTA_LEIDA < <(printf '%s' "$_TG_GET" | node "$GATE_READ" marker "$REPO_STORY") \
    || _tg_sin_lectura "el marcador de la corrida"
  if [[ "$_TG_SIZE" == "liviana" ]]; then
    LIGHT_ARGS+=(--light)
    echo "[test-gate] corrida liviana: sólo las suites que leen algún archivo tocado (las demás, diferidas por corrida liviana)"
  fi
  # --- Repetir solas cierra, y lo guardado de una completa verde ---
  # Después de una completa roja, con sus rojas repetidas solas en verde, la completa no se vuelve a correr entera: si la
  # carpeta no cambió desde la completa ni desde cada repetición, cierra con lo guardado (la carpeta no cambió); si cambió
  # desde la completa (también por main traído), corren sólo las suites que leen lo cambiado, y cada repetida cuya
  # carpeta cambió después de repetirla vuelve a correr. Con cualquier duda (otro recorte, la lista de suites cambiada, lo
  # guardado tocado), corre la completa como siempre. Después de un verde, lo mismo contra él: contra el último verde de la
  # historia, que es una completa verde o el resumen juntado de un cierre en verde, nunca una acotada sola; un cambio en
  # un control, el instalador, lo compartido o la lista de suites, u otra historia, corre la completa como siempre. Sólo
  # en un repo que acota el portón (la completa la corre después la CI del pedido) o en el árbol armado del privado (ahí
  # la comparación es por repo). Lo guardado lo escriben `marker.js tests-failed save-red` y `save-green`, al final de la
  # corrida (bloque «Lo guardado de la historia»).
  _TG_RECORTE="${LIGHT_ARGS[*]-}"
  TG_CLOSE_MODE=""; TG_CLOSE_DIR=""; TG_CLOSE_ORIGIN=""; _TGD_FILES=""
  # Cada corrida de arriba dice un solo renglón con su modo y su motivo, y lo anota al final. «primera»:
  # el marcador no tiene la nota de una corrida terminada de esta historia en este repo (`testsSavedNote`); si la tiene
  # y esa corrida no guardó, su motivo acompaña a «no hay un verde guardado».
  TG_RUN_MODO=""; TG_RUN_MOTIVO=""; TG_RUN_TEXTO=""; TG_RUN_ORIGEN_AT=""
  # `get` imprime `{}` sin corrida y también con un marcador roto: --strict (arriba) sale distinto de 0 con el roto, y si
  # no se pudo preguntar tampoco se sabe si es la primera
  _TG_NOTA="?"
  [[ "$_TG_GET_RC" == "0" && -n "$_TG_GET" ]] && _TG_NOTA="$_TG_NOTA_LEIDA"
  # sin corrida abierta no hay nota: primera. Un marcador que no se deja leer no dice si es la primera: cuenta como
  # entera, que nunca achica las repeticiones
  _TG_PRIMERA_O_ENTERA=entera; [[ -z "$_TG_NOTA" ]] && _TG_PRIMERA_O_ENTERA=primera
  [[ "$_TG_NOTA" == "?" ]] && _TG_NOTA="no pude leer el marcador: no sé si es la primera corrida"
  _tg_completa() { TG_RUN_MODO="$_TG_PRIMERA_O_ENTERA"; TG_RUN_MOTIVO="$1"; TG_RUN_TEXTO="corre la completa como siempre: $1"; }
  if [[ "${TYCON_GATE_ALL_SUITES:-}" == "1" ]]; then
    TG_RUN_MODO="$_TG_PRIMERA_O_ENTERA"; TG_RUN_MOTIVO="TYCON_GATE_ALL_SUITES=1 pide correr todo"; TG_RUN_TEXTO="corre todo: $TG_RUN_MOTIVO"
  elif [[ "${TG_AFTER_MAIN:-}" == "1" ]]; then
    TG_RUN_MODO=acotada; TG_RUN_MOTIVO="lo único que cambió es lo que trajo main"; TG_RUN_TEXTO="$TG_RUN_MOTIVO"
  elif [[ "$TG_CROSS" == "1" ]]; then
    TG_RUN_MODO="$_TG_PRIMERA_O_ENTERA"; TG_RUN_MOTIVO="la historia vive en otro repo: corren las suites que leen lo tocado"; TG_RUN_TEXTO="$TG_RUN_MOTIVO"
  elif [[ -z "${TG_PRIVATE_TREE_DIR:-}" && -z "${TG_FULL_SUITE_BY:-}" ]]; then
    TG_RUN_MODO="$_TG_PRIMERA_O_ENTERA"; TG_RUN_MOTIVO="el repo no acota el portón"; TG_RUN_TEXTO="corre todo: $TG_RUN_MOTIVO"
  fi
  if [[ "$TG_TOP_FULL" == "1" && ( -n "${TG_PRIVATE_TREE_DIR:-}" || -n "${TG_FULL_SUITE_BY:-}" ) && "${TYCON_GATE_ALL_SUITES:-}" != "1" \
    && "${TG_AFTER_MAIN:-}" != "1" ]]; then
    _tg_roja_rc=0
    _tg_roja="$(cd "$REPO" && node "$MARKER_JS" tests-failed red-full --repo "$REPO_STORY")" || _tg_roja_rc=$?
    if [[ "$_tg_roja_rc" == "0" && ( -z "$_tg_roja" || "$_tg_roja" == "null" ) ]]; then
      _tg_roja="$(cd "$REPO" && node "$MARKER_JS" tests-failed green-full --repo "$REPO_STORY")" || _tg_roja_rc=$?
    fi
    if [[ -n "$TG_WAIT_NO" ]]; then
      _tg_completa "$TG_WAIT_NO"
    elif [[ "$_tg_roja_rc" != "0" ]]; then
      _tg_completa "no pude leer lo guardado de la última completa (salió $_tg_roja_rc)"
    elif [[ -z "$_tg_roja" || "$_tg_roja" == "null" ]]; then
      TG_RUN_MODO="$_TG_PRIMERA_O_ENTERA"; TG_RUN_MOTIVO="no hay un verde guardado de esta historia en esta sesión"
      [[ -n "$_TG_NOTA" && "$_TG_NOTA" != "-" ]] && TG_RUN_MOTIVO="$TG_RUN_MOTIVO; $_TG_NOTA"
      TG_RUN_TEXTO="corre la completa: $TG_RUN_MOTIVO"
    elif [[ ! -s "$RESULTS_DIR/measured-start.json" ]]; then
      _tg_completa "no hay foto de la carpeta al arrancar para comparar con lo guardado"
    else
      _tg_dec="$(node -e '
        const [roja, inicio, repo, base, recorte, storyId, ff, tocado, espera] = process.argv.slice(1);
        try {
          const r = JSON.parse(roja); const foto = JSON.parse(require("fs").readFileSync(inicio, "utf8"));
          // en el árbol armado la foto es la de cada repo; fuera, el árbol de la carpeta
          const tree = foto && foto.privado && foto.publico ? foto : foto.tree;
          const lib = require(ff);
          const d = lib.decide({ dir: r.dir, hash: r.hash, repo, tree, base: base || null, recorte, storyId: storyId || null, mustMeasure: lib.mustMeasureFrom(tocado), esperaMain: JSON.parse(espera) });
          process.stdout.write(JSON.stringify({ ...d, dir: r.dir }));
        } catch (e) { process.stdout.write(JSON.stringify({ mode: "full", reason: `no pude decidir (${e.message})` })); }
      ' "$_tg_roja" "$RESULTS_DIR/measured-start.json" "$REPO_RUN" "$_TG_BASE" "$_TG_RECORTE" "$_TG_MARKER_STORY" "$SCRIPT_DIR/lib/failed-first.js" "$RESULTS_DIR/touched.json" "$(_tg_espera_suites)")"
      # los campos de la decisión, en una lectura: las listas juntadas con comas; de `reactivadas`, sus nombres
      # (`{ raiz, ruta, nombre, motivo }`), para el renglón
      _tg_leer _TGD_MODE _TGD_DIR _TGD_ORIGEN _TGD_ORIGEN_AT _TGD_FILES _TGD_RERUN _TGD_REASON _TGD_REACTIVADAS \
        < <(node "$GATE_READ" decision "$_tg_dec" mode dir origen origen_at files rerun reason nombres:reactivadas) \
        || _tg_sin_lectura "la decisión sobre lo guardado"
      TG_CLOSE_MODE="$_TGD_MODE"; TG_CLOSE_DIR="$_TGD_DIR"; TG_CLOSE_ORIGIN="$_TGD_ORIGEN"; TG_RUN_ORIGEN_AT="$_TGD_ORIGEN_AT"
      case "$TG_CLOSE_MODE" in
        same) TG_RUN_MODO="sin correr"
              TG_RUN_TEXTO="la carpeta es la que midió la completa $TG_CLOSE_ORIGIN$([[ "$TG_CLOSE_ORIGIN" == "roja" ]] && echo ' y cada repetición'): no corro ninguna suite"
              TG_RUN_MOTIVO="$TG_RUN_TEXTO" ;;
        changed)
          # `rerun_suites`: las repetidas cuya carpeta cambió después de repetirlas; `reactivated_suites`: las que vuelven
          # por sus carpetas (diferidas o medidas por la completa), con su motivo aparte en `reactivated_reasons`. Van aparte
          # de los archivos: son claves de la lista de suites, no rutas del repo, y el corredor las corre antes de cualquier
          # filtro. Las listas salen de la decisión entera (JSON), no de un texto partido por comas; si no se dejan leer, la
          # completa: unas repetidas viejas que no vuelven a correr dejarían en verde un arreglo deshecho.
          if node -e 'const [f, dec, base] = process.argv.slice(1); const d = JSON.parse(dec); const rerun = d.rerun || []; const vuelven = d.reactivadas || []; if (!Array.isArray(d.files) || !Array.isArray(rerun) || !Array.isArray(vuelven)) throw new Error("la decisión no trae sus listas"); const clave = (x) => `${x.raiz}:${x.ruta}`; require("fs").writeFileSync(f, JSON.stringify({ known: true, files: d.files, rerun_suites: rerun, reactivated_suites: vuelven.map(clave), reactivated_reasons: Object.fromEntries(vuelven.map((x) => [clave(x), x.motivo])), sources: {}, reason: null, base: { ref: base || null, source: "repetidas" } }))' \
            "$RESULTS_DIR/touched-repetidas.json" "$_tg_dec" "$_TG_BASE"; then
            TOUCHED_ARGS=(--touched "$RESULTS_DIR/touched-repetidas.json")
            # en el árbol armado, que ninguna suite lea lo cambiado es cerrar con lo guardado, no «sin acotar» (salida 7)
            [[ -n "${TG_PRIVATE_TREE_DIR:-}" ]] && TG_TREE_ARGS=(--skills "$_TG_TREE_SKILLS" --scoped-by-repo "${TG_FULL_SUITE_BY:-la CI del pedido}")
            TG_RUN_MODO=acotada
            _tg_vuelven="$_TGD_REACTIVADAS"
            _tg_viejas="$([[ -n "$_TGD_RERUN" ]] && echo " y las repetidas que quedaron viejas ($_TGD_RERUN)")"
            if [[ -n "$_tg_vuelven" ]]; then
              TG_RUN_TEXTO="la carpeta cambió desde la completa $TG_CLOSE_ORIGIN ($_TGD_FILES): corren las suites que leen lo cambiado y las que vuelven por sus carpetas ($_tg_vuelven)$_tg_viejas"
            else
              TG_RUN_TEXTO="la carpeta cambió desde la completa $TG_CLOSE_ORIGIN ($_TGD_FILES): corren sólo las suites que leen lo cambiado$_tg_viejas"
            fi
            TG_RUN_MOTIVO="$TG_RUN_TEXTO"
          else
            _tg_completa "no pude leer las listas de la decisión sobre lo guardado"
            TG_CLOSE_MODE=""; TG_CLOSE_ORIGIN=""; TG_RUN_ORIGEN_AT=""
          fi ;;
        *) _tg_motivo="$_TGD_REASON"
           _tg_completa "${_tg_motivo:-no pude leer lo guardado}"; TG_CLOSE_MODE=""; TG_CLOSE_ORIGIN=""; TG_RUN_ORIGEN_AT="" ;;
      esac
    fi
  fi
  [[ "$TG_TOP_FULL" == "1" && -n "$TG_RUN_MODO" ]] && echo "[test-gate] modo $TG_RUN_MODO · $TG_RUN_TEXTO"
  # el cierre con lo guardado corre run-check desde el repo del marcador: en el árbol armado, el privado de verdad
  _TG_CLOSE_CWD="$REPO_RUN"; [[ -n "${TG_PRIVATE_TREE_DIR:-}" ]] && _TG_CLOSE_CWD="$REPO"
  # Lo que corrió por lo cambiado se junta con lo guardado de la completa (y las repeticiones, si era roja). Por run-check,
  # como en `same`: el check `tests` queda con el veredicto del resumen juntado, no con el del corredor.
  juntar_con_lo_guardado() {
    if [[ "$TG_CLOSE_MODE" == "changed" && ( "$SUITE_EXIT" == "0" || "$SUITE_EXIT" == "1" ) && -f "$RESULTS_DIR/suites.json" ]]; then
      cp "$RESULTS_DIR/suites.json" "$RESULTS_DIR/suites-nuevas.json"
      SUITE_EXIT=0
      ( cd "$_TG_CLOSE_CWD" && node "$MARKER_JS" run-check tests -- \
          node "$SCRIPT_DIR/lib/failed-first.js" merge --dir "$TG_CLOSE_DIR" --new "$RESULTS_DIR/suites-nuevas.json" --changed "$_TGD_FILES" --out "$RESULTS_DIR/suites.json" --coverage "$RESULTS_DIR/coverage" ) || SUITE_EXIT=$?
    fi
  }
  # Con la cobertura pedida, cada suite corre bajo el medidor de Node y deja su lcov; el informe lee el
  # juntado ($RESULTS_DIR/coverage/lcov.info) para las líneas tocadas.
  # Las suites que esperan a main corren en toda corrida que corre algo, sin pasar por los filtros (las repetidas del
  # corredor, que van antes de «no lee lo tocado» y de la cercanía): sin esto, en una corrida cruzada o sin nada guardado
  # una que no lee lo tocado quedaría diferida, y su espera no se borraría nunca. Sin archivo de lo tocado, el corredor
  # corre todo (o sale 7 sin correr): el borrado mira qué corrió de verdad.
  if [[ "$TG_CLOSE_MODE" != "same" && "$(_tg_espera_suites)" != "[]" && ${#TOUCHED_ARGS[@]} -eq 2 ]]; then
    if node -e '
      const fs = require("fs");
      const [src, dst, espera] = process.argv.slice(1);
      const t = JSON.parse(fs.readFileSync(src, "utf8"));
      const s = JSON.parse(espera);
      t.rerun_suites = [...new Set([...(Array.isArray(t.rerun_suites) ? t.rerun_suites : []), ...s])];
      t.rerun_reasons = { ...(t.rerun_reasons || {}), ...Object.fromEntries(s.map((r) => [r, "espera a main: vuelve a correr"])) };
      fs.writeFileSync(dst, JSON.stringify(t));
    ' "${TOUCHED_ARGS[1]}" "$RESULTS_DIR/touched-con-espera.json" "$(_tg_espera_suites)"; then
      TOUCHED_ARGS=(--touched "$RESULTS_DIR/touched-con-espera.json")
    else
      echo "[test-gate] ⚠️  no pude sumar las suites que esperan a main a lo tocado: pueden quedar diferidas y su espera sigue" >&2
    fi
  fi
  # El número de este portón para el corredor (`TYCON_GATE_PROCESS`), que lo vigila desde Node con process.kill. En el
  # bash de Git `$$` es el número de MSYS, que Windows no conoce: el corredor daría el portón por muerto a los 2 s y
  # cortaría las suites (salida 143). Ahí va el de Windows, que MSYS deja en /proc/<pid>/winpid.
  TG_GATE_PID="$(tg_numero_del_porton)"
  [[ "$TG_CLOSE_MODE" == "same" ]] || echo "[test-gate] suites.json — corriendo scripts/tests/suites.json en paralelo, con cobertura (1 sola corrida, resumen → $RESULTS_DIR/suites.json)"
  if [[ "$TG_CLOSE_MODE" == "same" ]]; then
    ( cd "$_TG_CLOSE_CWD" && node "$MARKER_JS" run-check tests -- \
        node "$SCRIPT_DIR/lib/failed-first.js" merge --dir "$TG_CLOSE_DIR" --out "$RESULTS_DIR/suites.json" --coverage "$RESULTS_DIR/coverage" ) || SUITE_EXIT=$?
  elif [[ -n "${TG_PRIVATE_TREE_DIR:-}" ]]; then
    # De fondo y con `wait`: así una señal corta la espera, el trap borra el árbol y no se espera a la suite. Con
    # `set -m` el trabajo de fondo tiene su propio grupo de procesos, que el trap corta entero.
    # El marcador es el del privado: run-check corre desde él; el corredor mide el árbol.
    set -m
    ( cd "$REPO" && TYCON_GATE_PROCESS=$TG_GATE_PID node "$MARKER_JS" run-check tests -- \
        node "$SCRIPT_DIR/lib/run-suites-json.js" "$REPO_RUN" "$RESULTS_DIR/suites.json" ${TOUCHED_ARGS[@]+"${TOUCHED_ARGS[@]}"} "${TG_TREE_ARGS[@]}" --coverage "$RESULTS_DIR/coverage" --run-check tests ) &
    TG_SUITES_PID=$!
    set +m
    wait "$TG_SUITES_PID" || SUITE_EXIT=$?
    TG_SUITES_PID=""
    juntar_con_lo_guardado
  else
    # De fondo, en su grupo y con `wait`, como en el árbol armado: una señal corta la espera y el trap corta el grupo.
    # `TYCON_GATE_PROCESS`: si a este portón lo matan sin señal que atrapar (kill -9), el corredor lo ve y se corta solo.
    trap 'cortar_corrida 143' TERM
    trap 'cortar_corrida 130' INT
    trap 'cortar_corrida 129' HUP
    set -m
    ( cd "$REPO_RUN" && TYCON_GATE_PROCESS=$TG_GATE_PID node "$MARKER_JS" run-check tests -- \
        node "$SCRIPT_DIR/lib/run-suites-json.js" "$REPO_RUN" "$RESULTS_DIR/suites.json" ${TOUCHED_ARGS[@]+"${TOUCHED_ARGS[@]}"} ${LIGHT_ARGS[@]+"${LIGHT_ARGS[@]}"} --coverage "$RESULTS_DIR/coverage" --run-check tests ) &
    TG_SUITES_PID=$!
    set +m
    wait "$TG_SUITES_PID" || SUITE_EXIT=$?
    TG_SUITES_PID=""
    trap - TERM INT HUP
    juntar_con_lo_guardado
  fi
elif [[ "$RUNNER" == "jest" ]]; then
  # `--maxWorkers` capado por default: jest paraleliza en ~cores-1 y cada worker carga jsdom + el
  # grafo de módulos. En una 8-core/16GB eso es el swap thrash que `test-execution-discipline.md`
  # documenta (2 veces congeló la máquina del dev). Override: TYCON_JEST_MAX_WORKERS=100%.
  JEST_WORKERS="${TYCON_JEST_MAX_WORKERS:-50%}"
  echo "[test-gate] jest --coverage (1 sola corrida, maxWorkers=$JEST_WORKERS)"
  ( cd "$REPO_RUN" && node "$MARKER_JS" run-check tests -- \
      bash -c "set -o pipefail; npx jest${_TGF_Q:+ --findRelatedTests${_TGF_Q} --passWithNoTests} --coverage --maxWorkers=$(printf %q "$JEST_WORKERS") --json --outputFile $(printf %q "$RESULTS_DIR/jest.json") 2>&1 | tee $(printf %q "$RESULTS_DIR/run.log")" ) || SUITE_EXIT=$?
else
  echo "[test-gate] vitest run --coverage (1 sola corrida)"
  ( cd "$REPO_RUN" && node "$MARKER_JS" run-check tests -- \
      bash -c "set -o pipefail; npx vitest ${_TGF_VITEST} --coverage --reporter=json --outputFile $(printf %q "$RESULTS_DIR/vitest.json") 2>&1 | tee $(printf %q "$RESULTS_DIR/run.log")" ) || SUITE_EXIT=$?
  # Sin el paquete de la cobertura (un repo nuevo sin @vitest/coverage-v8), vitest sale en rojo aunque las pruebas pasen:
  # no es un rojo de las pruebas. Se vuelven a correr sin cobertura, para que el check diga lo que pasó con ellas, y la
  # cobertura queda «no medida» con el paquete que falta.
  TG_COV_MISSING=""
  if [[ "$SUITE_EXIT" != "0" && -f "$RESULTS_DIR/run.log" ]]; then
    TG_COV_MISSING="$(grep -oE "Cannot find (dependency|package|module) '@vitest/coverage-[a-z0-9-]+'" "$RESULTS_DIR/run.log" | grep -oE "@vitest/coverage-[a-z0-9-]+" | head -1)"
  fi
  if [[ -n "$TG_COV_MISSING" ]]; then
    echo "🟡 [test-gate] cobertura no medida: falta $TG_COV_MISSING (instalalo en el repo: npm i -D $TG_COV_MISSING). Corro las pruebas sin cobertura." >&2
    SUITE_EXIT=0
    # una cobertura de una corrida anterior no se lee como la de ésta; y la del archivo de configuración queda apagada
    rm -rf "$REPO_RUN/coverage"
    ( cd "$REPO_RUN" && node "$MARKER_JS" run-check tests -- \
        bash -c "set -o pipefail; npx vitest ${_TGF_VITEST} --coverage.enabled=false --reporter=json --outputFile $(printf %q "$RESULTS_DIR/vitest.json") 2>&1 | tee $(printf %q "$RESULTS_DIR/run.log")" ) || SUITE_EXIT=$?
  fi
fi

# De 3 a 7 son salidas del propio gate («sin suite», «no sé el alcance»…): una herramienta de pruebas que sale así
# es un rojo, y se pasa a 1 como ya hace el corredor genérico.
if [[ "$RUNNER" =~ ^(dotnet|node-test|jest|vitest)$ && "$SUITE_EXIT" =~ ^[3-7]$ ]]; then
  echo "[test-gate] $RUNNER salió $SUITE_EXIT: cuenta como falla (1), para no confundirlo con una salida del gate" >&2
  SUITE_EXIT=1
fi

# 77: el corredor no arrancó porque otra sesión tiene el turno de las ejecuciones grandes de la máquina (scripts/tools/heavy-turn.js;
# ya dijo quién). `run-check` lo anotó `sin-turno`: ni verde (un verde viejo no queda en pie) ni rojo (no hay prueba que
# arreglar); los cierres de los pasos lo frenan pidiendo el turno. Para quien llama es un 75.
if [[ "$SUITE_EXIT" == "77" && "$RUNNER" == "suites-json" ]]; then
  TG_NO_COMPANIONS="otra sesión tiene el turno de las ejecuciones grandes de la máquina"
  rm -f "$OUT_FILE"
  echo "🟡 [test-gate] no corrí nada: otra sesión tiene el turno de las ejecuciones grandes de la máquina (arriba, quién y desde cuándo). Esperá que termine; no quedó tests-result.json." >&2
  exit 75
fi
# 75: `run-check tests` no lanzó nada porque otra corrida de las pruebas está en marcha en este repo (ya dijo desde
# cuándo y de quién). No es un rojo: no se escribe tests-result.json, no se toca el check y no se corren los hermanos.
if [[ "$SUITE_EXIT" == "75" ]]; then
  TG_NO_COMPANIONS="otra corrida de las pruebas está en marcha en este repo"
  # el de una corrida anterior tampoco queda a la vista: se leería como el resultado de ésta
  rm -f "$OUT_FILE"
  echo "🟡 [test-gate] no corrí nada: otra corrida de las pruebas está en marcha en este repo (arriba, desde cuándo y de quién). Esperá su resultado; no quedó tests-result.json." >&2
  exit 75
fi
# Lo que ya estaba rojo antes del cambio avisa y no frena (lib/inherited-reds.js): lo que estaba rojo en el nocturno de
# esa mañana, con el juez de la validación de cada pedido y la foto que viaja en el árbol; y lo que la foto no perdona,
# medido solo sobre la base en el momento. Sale del resumen antes de la lista y del informe. Lo que no se pudo medir
# sigue rojo y dice por qué.
rm -f "$RESULTS_DIR/suites-antes-del-perdon.json"
_tg_perdonada=""
if [[ "$RUNNER" == "suites-json" && "$SUITE_EXIT" == "1" && -f "$RESULTS_DIR/suites.json" ]]; then
  # lo que guarda una completa verde es el resumen de antes del perdón: al cerrar con él, este mismo juez las vuelve a
  # juzgar con la foto del nocturno de ese día: un perdón de ayer no vale mañana
  cp "$RESULTS_DIR/suites.json" "$RESULTS_DIR/suites-antes-del-perdon.json" \
    || echo "[test-gate] ⚠️  no pude copiar el resumen de antes del perdón: si esta completa sale verde por lo heredado, no la guardo" >&2
  _tg_her=0
  TYCON_MAIN_CHECK=1 node "$SCRIPT_DIR/lib/inherited-reds.js" apply "$REPO_RUN" "$RESULTS_DIR/suites.json" ${_TG_HEREDADOS_ARGS[@]+"${_TG_HEREDADOS_ARGS[@]}"} || _tg_her=$?
  if [[ "$_tg_her" == "0" ]]; then
    # las que no se reproducen solas se dicen aparte: no estaban rojas antes, y la validación del pedido no las perdona
    _tg_norep="$(node -e 'try { const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write((((j.base_check || {}).suites) || []).filter((s) => s && s.verdict === "no-reproduce").map((s) => s.ruta).join(", ")); } catch (_) {}' "$RESULTS_DIR/suites.json" 2>/dev/null)"
    if [[ -n "$_tg_norep" ]]; then
      echo "🟡 [test-gate] rojas en la corrida completa que pasan solas en la base y en la rama: $_tg_norep — no se le cobran al cambio, pero no estaban rojas antes: mirá qué corrió al lado; si la validación del pedido las da rojas, son de la historia" >&2
    else
      echo "🟡 [test-gate] todo lo rojo ya estaba rojo antes del cambio, en el nocturno de esta mañana o en la base (arriba, cuáles): avisa y no frena, igual que en la validación del pedido" >&2
    fi
    ( cd "$REPO" && TYCON_TEST_GATE_MARK=1 node "$MARKER_JS" run-check tests -- node -e 'console.error("test-gate: lo rojo ya estaba rojo antes del cambio: avisa, no frena")' ) >&2 \
      || echo "[test-gate] ⚠️  no pude dejar en verde el check tests: queda como lo dejó la corrida" >&2
    SUITE_EXIT=0
    _tg_perdonada=1
  fi
  # 78: todo lo que quedó rojo está roto también en la punta de main, con los mismos casos (el tercer juez,
  # lib/main-check.js): es de main, no de la historia. La corrida espera a main: la espera queda anotada (marcador,
  # registro de main roto, nota de la sesión), nada entra en la lista de repetir primero, y no queda tests-result.json.
  # No es verde ni rojo, y no llega a lo guardado ni a lo medido: no queda como último verde. Los repos hermanos corren
  # igual y se combinan (correr_hermanos_al_salir): un rojo de un hermano gana sobre la espera.
  # Si la espera no se pudo anotar, no hay registro que la cierre ni id que esperar: no sale 78. Sigue roja como si main
  # no se hubiera medido, con las de main nombradas y marcadas en la lista (no hay que repetirlas), y lo dice: un «no sé»
  # no pone a nadie a esperar.
  if [[ "$_tg_her" == "78" ]]; then
    if ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" waiting-on-main set --repo "$REPO_STORY" --tree "$REPO_RUN" --summary "$RESULTS_DIR/suites.json" --run "$TYCON_TEST_GATE_RUN" ); then
      rm -f "$OUT_FILE"
      echo "🟡 [test-gate] todo lo rojo está roto también en la punta de main, con los mismos casos: la corrida espera a main (arriba, el registro). No es un rojo de la historia: no toques esas pruebas ni el código por eso; no quedó tests-result.json." >&2
      exit 78
    fi
    echo "🔴 [test-gate] no pude anotar la espera a main (arriba, el motivo): la corrida sigue roja como si main no se hubiera medido; las que están rojas también en main quedan nombradas aparte" >&2
  fi
fi
# En un repo de producto (.NET, jest, vitest, las herramientas de lib/test-runners.js), lo que ya fallaba antes del
# cambio se mide caso por caso sobre la base, la bifurcación con la rama principal del repo (lib/inherited-cases.js):
# cada prueba que falló se vuelve a correr ahí, y es heredada sólo si también falla con la misma clave. Con todo
# heredado avisa, vuelve a marcar el check tests en verde y deja la salida en 0; el informe lo dice con
# `suite_green_by: "heredadas"`. Lo que la base no pudo correr sigue rojo con su motivo. Vale igual para cada hermano,
# que corre este mismo portón.
if [[ "$RUNNER" != "suites-json" && "$SUITE_EXIT" == "1" ]]; then
  _tg_cas=0
  node "$SCRIPT_DIR/lib/inherited-cases.js" apply "$REPO_RUN" "$RESULTS_DIR" --runner "$RUNNER" --projects "${#TEST_PROJECTS[@]}" || _tg_cas=$?
  if [[ "$_tg_cas" == "0" ]]; then
    echo "🟡 [test-gate] todo lo que falló ya fallaba en la base, con la misma prueba (arriba, cuáles): avisa y no frena" >&2
    ( cd "$REPO" && TYCON_TEST_GATE_MARK=1 node "$MARKER_JS" run-check tests -- node -e 'console.error("test-gate: lo que falló ya fallaba en la base: avisa, no frena")' ) >&2 \
      || echo "[test-gate] ⚠️  no pude dejar en verde el check tests: queda como lo dejó la corrida" >&2
    SUITE_EXIT=0
  fi
fi
# Las pruebas ya corrieron, también las que se repiten sobre la base: el lugar del tope de pruebas queda para otra sesión.
# Una salida de antes (75, 78) o una medición de la base cortada lo suelta por la salida común, antes de los hermanos.
tg_tope_soltar
# Lo que corrió en esta corrida (la de arriba, una parte o un hermano) sale de la espera a main, suite por suite. Roja, con
# una suite que esperaba: si main ya pasó y esta rama no lo trae, se dice antes de pedir que se arregle.
if [[ "$RUNNER" == "suites-json" ]]; then
  [[ "$SUITE_EXIT" == "1" ]] && _tg_branch_check
  _tg_borrar_espera_medida
fi
# La corrida completa reemplaza la lista de las que fallaron: roja, con sus fallas; verde (o sin fallas con su entrada), vacía.
if [[ "$TG_TOP_FULL" == "1" ]]; then
  ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" tests-failed record --summary "$RESULTS_DIR/suites.json" --repo "$REPO_STORY" --full-ts "$TS" ) \
    || echo "[test-gate] ⚠️  no pude anotar las suites que fallaron: la próxima corrida completa no va a pedir repetirlas primero" >&2
fi
if [[ -n "${TG_MEASURED:-}" ]]; then
  _tg_anotar=record
  [[ -n "${TG_PRIVATE_TREE_DIR:-}" ]] && _tg_anotar=record-tree
  # el sexto archivo es la foto para lo guardado de la historia: la del arranque, aunque la carpeta haya cambiado
  node "$SCRIPT_DIR/lib/after-main.js" "$_tg_anotar" "$REPO_RUN" "$RESULTS_DIR/measured-start.json" "$RESULTS_DIR/suites.json" "$SUITE_EXIT" "$TG_MEASURED" "$RESULTS_DIR/para-lo-guardado.json" \
    || echo "[test-gate] ⚠️  no pude anotar qué midió esta corrida: si después se trae main, corre lo de siempre" >&2
fi
# Lo guardado de la historia, en un repo que acota el portón o en el árbol armado: una completa que midió todo lo suyo lo guarda, roja para repetir solas, verde para correr
# después sólo lo cambiado; un cierre en verde con lo guardado guarda su resumen juntado como el nuevo verde, que es el
# punto de partida de la próxima corrida (nunca una acotada sola: el juntado trae una suite por cada una de la completa de
# origen). La foto es la del arranque (after-main.js, `para-lo-guardado.json`): si la carpeta cambió mientras corría, la
# próxima corrida vuelve a correr lo que lee lo cambiado. Un cierre rojo, o uno que no se puede guardar, deja lo de antes.
# Cada corrida terminada anota al final su modo, su motivo y si guardó (marker.js tests-failed run-end).
if [[ "$TG_TOP_FULL" == "1" && "$RUNNER" == "suites-json" ]]; then
  _tg_drop() { ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" tests-failed "drop-$1" --repo "$REPO_STORY" ) \
    || echo "[test-gate] ⚠️  no pude borrar lo guardado de una completa anterior ($1): la próxima corrida lo compara y, si no coincide, corre entera" >&2; }
  _tg_guardar() { ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" tests-failed "$@" --repo "$REPO_STORY" ); }
  TG_GUARDO=no; TG_GUARDO_MOTIVO=""
  # la foto del arranque para lo guardado, o el motivo por el que no hay
  _TG_FOTO="$RESULTS_DIR/para-lo-guardado.json"; _TG_FOTO_NO=""; _TG_FOTO_CAMBIO=""
  if [[ -z "${TG_MEASURED:-}" || ! -s "$_TG_FOTO" ]]; then
    _TG_FOTO_NO="no hay foto de la carpeta al arrancar"
  else
    # arranca en «no pude leer»: una foto que no se leyó nunca se da por buena
    _TG_FOTO_NO="no pude leer la foto del arranque (lib/gate-read.js no contestó)"
    _tg_leer _TG_FOTO_NO _TG_FOTO_CAMBIO < <(node "$GATE_READ" photo "$_TG_FOTO") \
      || { _TG_FOTO_NO="no pude leer la foto del arranque (lib/gate-read.js no contestó)"; _TG_FOTO_CAMBIO=""; }
  fi
  _tg_antes="$RESULTS_DIR/suites.json"; _tg_perdon=()
  [[ -s "$RESULTS_DIR/suites-antes-del-perdon.json" ]] && { _tg_antes="$RESULTS_DIR/suites-antes-del-perdon.json"; _tg_perdon=(--after-inherited "$RESULTS_DIR/suites.json"); }
  _tg_base_args=(--measured "$_TG_FOTO" --coverage-file "$RESULTS_DIR/coverage/lcov.info" --base "$_TG_BASE" --trim "${_TG_RECORTE:-}")
  if [[ -z "${TG_PRIVATE_TREE_DIR:-}" && -z "${TG_FULL_SUITE_BY:-}" ]]; then
    TG_GUARDO_MOTIVO="el repo no acota el portón"
    _tg_drop red
    _tg_drop green
  elif [[ "${TG_AFTER_MAIN:-}" == "1" ]]; then
    # sólo midió lo que trajo main: lo rojo ya se usó; lo verde sigue siendo el origen de la próxima
    TG_GUARDO_MOTIVO="corrió sólo lo que trajo main: lo guardado sigue"
    _tg_drop red
  elif [[ -n "${TG_CLOSE_MODE:-}" ]]; then
    # el cierre con lo guardado: en verde, su resumen juntado (el de antes del juez de esta corrida) es el nuevo verde
    if [[ "$SUITE_EXIT" != "0" ]]; then
      TG_GUARDO_MOTIVO="salió en rojo: lo guardado sigue"
    elif [[ "${_tg_perdonada:-}" == "1" && ! -s "$RESULTS_DIR/suites-antes-del-perdon.json" ]]; then
      TG_GUARDO_MOTIVO="falta el resumen de antes del perdón"
    elif [[ -n "$_TG_FOTO_NO" ]]; then
      TG_GUARDO_MOTIVO="$_TG_FOTO_NO"
    else
      # can-save sale 0 si se puede guardar, 1 con el motivo; cualquier otra salida (se cayó) no guarda
      _tg_no_cierre=""; _tg_can_rc=0
      _tg_no_cierre="$(node "$SCRIPT_DIR/lib/failed-first.js" can-save "$_tg_antes")" || _tg_can_rc=$?
      if [[ "$_tg_can_rc" != "0" ]]; then
        TG_GUARDO_MOTIVO="${_tg_no_cierre:-no pude saber si el cierre se puede guardar (can-save salió $_tg_can_rc)}"
      elif _tg_guardar save-green --summary "$_tg_antes" ${_tg_perdon[@]+"${_tg_perdon[@]}"} "${_tg_base_args[@]}" ${TG_RUN_ORIGEN_AT:+--origin-at "$TG_RUN_ORIGEN_AT"}; then
        TG_GUARDO=verde
        _tg_drop red
        echo "[test-gate] guardé este verde (juntado con la completa de las $(node -e 'const d=new Date(process.argv[1]);process.stdout.write(Number.isNaN(d.getTime())?"??:??":`${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`)' "${TG_RUN_ORIGEN_AT:-}")): la próxima corrida corre sólo lo que cambie desde acá"
      else
        TG_GUARDO_MOTIVO="no pude guardar este verde: queda lo guardado de antes"
      fi
    fi
    [[ "$TG_GUARDO" == "no" ]] && echo "[test-gate] no guardo este cierre: $TG_GUARDO_MOTIVO; lo guardado de antes sigue"
  elif [[ "$SUITE_EXIT" == "1" && "${TYCON_GATE_ALL_SUITES:-}" != "1" && -z "$_TG_FOTO_NO" ]]; then
    if _tg_guardar save-red --summary "$RESULTS_DIR/suites.json" "${_tg_base_args[@]}"; then
      TG_GUARDO=rojo
      _tg_drop green
    else
      TG_GUARDO_MOTIVO="no pude guardar esta completa roja: queda lo guardado de antes"
      echo "[test-gate] ⚠️  no pude guardar esta completa roja: repetir solas no va a cerrar «Correr las pruebas», la próxima completa corre entera" >&2
    fi
  elif [[ "$SUITE_EXIT" == "0" && "${_tg_perdonada:-}" == "1" && ! -s "$RESULTS_DIR/suites-antes-del-perdon.json" ]]; then
    # verde por lo heredado sin el resumen de antes del perdón: guardarla daría por verdes mañana las rojas de hoy
    TG_GUARDO_MOTIVO="falta el resumen de antes del perdón"
    echo "[test-gate] ⚠️  no guardo esta completa verde: falta el resumen de antes del perdón; la próxima corrida corre la completa entera" >&2
    _tg_drop red
    _tg_drop green
  elif [[ "$SUITE_EXIT" == "0" && -z "$_TG_FOTO_NO" ]]; then
    if _tg_guardar save-green --summary "$_tg_antes" ${_tg_perdon[@]+"${_tg_perdon[@]}"} "${_tg_base_args[@]}"; then
      TG_GUARDO=verde
      _tg_drop red
    else
      TG_GUARDO_MOTIVO="no pude guardar este verde: queda lo guardado de antes"
      echo "[test-gate] ⚠️  no pude guardar esta completa verde: la próxima corrida corre la completa entera" >&2
    fi
  else
    if [[ "$SUITE_EXIT" == "1" && "${TYCON_GATE_ALL_SUITES:-}" == "1" ]]; then TG_GUARDO_MOTIVO="con TYCON_GATE_ALL_SUITES=1 una roja no se guarda"
    elif [[ "$SUITE_EXIT" != "0" && "$SUITE_EXIT" != "1" ]]; then TG_GUARDO_MOTIVO="la corrida salió $SUITE_EXIT"
    else TG_GUARDO_MOTIVO="${_TG_FOTO_NO:-no midió todo lo suyo}"; fi
    _tg_drop red
    _tg_drop green
  fi
  [[ "$TG_GUARDO" != "no" && "$_TG_FOTO_CAMBIO" == "1" ]] \
    && echo "[test-gate] la carpeta cambió mientras corría: guardo con la foto del arranque; la próxima corrida vuelve a correr lo que lee lo cambiado durante la corrida"
  # El renglón de la corrida (gates.log) y su nota en el marcador: sólo las que terminaron en verde, en rojo o «sin
  # acotar» (7: no se supo qué se tocó y la completa no corre en la máquina). La cortada por una señal, la sin turno y la
  # ocupada salieron antes y no llegan acá.
  if [[ -n "$TG_RUN_MODO" && ( "$SUITE_EXIT" == "0" || "$SUITE_EXIT" == "1" || "$SUITE_EXIT" == "7" ) ]]; then
    _tg_suites=0
    if [[ "${TG_CLOSE_MODE:-}" == "changed" ]]; then _tg_suites_de="$RESULTS_DIR/suites-nuevas.json"
    elif [[ "${TG_CLOSE_MODE:-}" == "same" ]]; then _tg_suites_de=""
    else _tg_suites_de="$RESULTS_DIR/suites.json"; fi
    [[ -n "$_tg_suites_de" ]] && _tg_suites="$(node -e 'try{const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).suites;process.stdout.write(String(Array.isArray(s)?s.length:0))}catch(e){process.stdout.write("0")}' "$_tg_suites_de")"
    ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" tests-failed run-end --repo "$REPO_STORY" --mode "$TG_RUN_MODO" --reason "$TG_RUN_MOTIVO" \
        --exit "$SUITE_EXIT" --saved "$TG_GUARDO" ${TG_GUARDO_MOTIVO:+--saved-reason "$TG_GUARDO_MOTIVO"} ${TG_RUN_ORIGEN_AT:+--origin-at "$TG_RUN_ORIGEN_AT"} \
        --suites "$_tg_suites" --duration-ms "$(( ($(date +%s) - ${_TG_T0_S:-$(date +%s)}) * 1000 ))" ) \
      || echo "[test-gate] ⚠️  no pude anotar esta corrida (modo y motivo) en el registro: el informe de repeticiones no la va a ver" >&2
  fi
fi

# --- Parsear resultados + coverage (best-effort, nunca rompe) ----------------
# Respaldo del cruce de cobertura: los archivos que la story declara CREAR. git deja de
# reportar "added" apenas se commitea, así que en una iteración de fix POSTERIOR al commit
# la lista de archivos nuevos queda vacía y el cruce se perdería sin decir nada (el
# `null` del reporte se lee igual que "esto está bien").
# Sin los que viven en un repo hermano: ésos los cruza la corrida del hermano, y acá salían como
# «declarados que no existen». En la corrida DEL hermano, al revés: sólo los que la story crea en él.
# Si la consulta falla, su error queda a la vista (stderr) y se cae a la lista de siempre.
if [[ -n "$STORY_ARG" && -f "$STORY_ARG" && "${TYCON_TEST_GATE_COMPANION:-}" == "1" && -n "${TYCON_TEST_GATE_STORY_REPO:-}" ]] \
  && DECLARED_NEW="$(node "$SCRIPT_DIR/lib/companion-repos.js" declared-in "$TYCON_TEST_GATE_STORY_REPO" "$STORY_ARG" "$REPO_STORY")"; then
  :
elif [[ -n "$STORY_ARG" && -f "$STORY_ARG" && "${TYCON_TEST_GATE_COMPANION:-}" != "1" ]] \
  && DECLARED_NEW="$(node "$SCRIPT_DIR/lib/companion-repos.js" declared-here "$REPO_STORY" "$STORY_ARG")"; then
  :
else
  # sale bien también sin story o sin nada declarado: si se cae, el informe no cruza esos archivos, y se dice
  DECLARED_NEW="$(node "$SCRIPT_DIR/lib/test-scope.js" "$REPO" "$STORY_ARG" --files-to-create 2>/dev/null)" \
    || { DECLARED_NEW=""; echo "[test-gate] ⚠️  no pude leer los archivos que la story declara crear (lib/test-scope.js no contestó): el informe no mide su cobertura" >&2; }
fi
TEST_PROJECT_COUNT="${#TEST_PROJECTS[@]}"
# Huella del código que esta corrida midió: «Revisores, otra vuelta» la compara con `suite-freshness.js check` al salir
# del loop de iteraciones — si el código cambió desde este verde, el verde ya no describe nada y se
# re-corre UNA vez sobre el código final (antes lo cazaba recién el DoD checker, paso «Probar en vivo»).
# Best-effort: sin git o con git fallando queda {"git":false} y el check dice SIN DATOS.
CODE_STATE_JSON="$(node "$SCRIPT_DIR/lib/suite-freshness.js" state "$REPO" 2>/dev/null || echo '{"git":false}')"
# Base de las «líneas tocadas»: el commit en el que arrancó la corrida
# (marcador), TYCON_COVERAGE_BASE, o HEAD — ver lib/coverage-base.js. Si no se puede resolver, el
# parser publica `touched_lines_pct: null` con el motivo; nunca rompe el gate.
# La rama suites-json ya la resolvió antes de correr: se reusa, no se recalcula.
if [[ -z "${BASE_JSON:-}" ]]; then
  BASE_JSON="$(TYCON_TEST_GATE_CROSS_REPO="$TG_CROSS" node "$SCRIPT_DIR/lib/coverage-base.js" "$REPO" 2>/dev/null)" || BASE_JSON=""
  [[ -n "$BASE_JSON" ]] || BASE_JSON='{"ref":null,"source":null,"descartadas":[{"source":"coverage-base","motivo":"no se pudo correr lib/coverage-base.js"}]}'
fi
# La sesión con la cadena canónica del arnés (lib/session-id.js: Claude, Codex, banco) — la línea de
# gates.log no puede quedar con sesión null bajo otra herramienta (revisor de fallos silenciosos).
_SID_ERR="$(mktemp "$TG_TMP/test-gate-sid-XXXXXX")"
GATE_SESSION_ID="$(node -e 'process.stdout.write(String(require(process.argv[1]).resolveSessionId()))' "$SCRIPT_DIR/lib/session-id.js" 2>"$_SID_ERR")" \
  || { echo "[test-gate] ⚠️  no pude resolver la sesión con lib/session-id.js ($(head -1 "$_SID_ERR")); el parser usa la misma cadena de variables" >&2; GATE_SESSION_ID=""; }
rm -f "$_SID_ERR"
export GATE_SESSION_ID
BASE_REF="$(node -e 'try{const j=JSON.parse(process.argv[1]);process.stdout.write(j.ref||"")}catch(e){}' "$BASE_JSON" 2>/dev/null || true)"
# El informe (totales, cobertura de archivos nuevos y de líneas tocadas, copia que viaja, línea de gates.log) lo
# escribe lib/test-gate-report.js, en node: en Windows `python3` no es requisito, y sin él la suite correría sin dejar
# artefacto (casos: tests/test-gate-report.test.js). Tampoco depende de `timeout` ni de
# `realpath`, que en un Git Bash pueden faltar: el informe trae su propio reemplazo de los dos.
# El artefacto de una corrida anterior se borra antes: si el informe falla, no puede quedar un verde viejo a la vista.
rm -f "$OUT_FILE"
TYCON_TEST_GATE_FILTER="${TG_FILTER_JSON:-}" TYCON_TEST_GATE_COVERAGE_MISSING="${TG_COV_MISSING:-}" TYCON_TEST_GATE_AFTER_MAIN="${TG_AFTER_MAIN:-}" TYCON_TEST_GATE_TREE_TOUCHED="${TG_TREE_TOUCHED_FILE:-}" node "$SCRIPT_DIR/lib/test-gate-report.js" "$RUNNER" "$REPO" "$REPO_RUN" "$RESULTS_DIR" "$OUT_FILE" "$SUITE_EXIT" "$STORY_ID" "$COV_MIN" "$TS" "$TEST_PROJECT_COUNT" "$SCOPE" "$SCOPE_SOURCE" "$DECLARED_NEW" "$CODE_STATE_JSON" "$BASE_REF" "$BASE_JSON" \
  || echo "[test-gate] ⚠️  el informe falló (lib/test-gate-report.js): mirá el error de arriba; no quedó artefacto" >&2

# 🔴 Una suite que sale 0 sin haber corrido ninguna prueba (o sin informe que lo cuente) NO es verde: nunca
# pasaron. El informe ya lo dejó dicho en el artefacto; acá el check `tests` del marcador queda en
# rojo con el mismo motivo —`run-check` ya lo había puesto verde por la salida 0— y el gate sale 6.
# La herramienta no arrancó (el informe lo dejó en `not_started`): salió con error sin correr ninguna prueba y sin un
# error del código. No es un rojo de las pruebas: es «sin medir», con lo que escribió la herramienta. En una parte o un
# repo hermano sigue contando como falla: ahí la salida 3 es «sin pruebas acá» y el total podría salir verde.
_NO_ARRANCO=""
[[ -n "$GENERICO" && "$SUITE_EXIT" != "0" ]] && _NO_ARRANCO="$(node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(j.not_started?String(j.not_started.reason||"sin detalle"):"")}catch(e){}' "$OUT_FILE")"
if [[ -n "$_NO_ARRANCO" ]]; then
  echo "🟡 [test-gate] sin medir: $RUNNER no arrancó y no corrió ninguna prueba. Escribió: $_NO_ARRANCO" >&2
  echo "   No es verde ni rojo: arreglá cómo se lanza la herramienta y volvé a medir." >&2
  if [[ "${TYCON_TEST_GATE_PART:-}" != "1" && "${TYCON_TEST_GATE_COMPANION:-}" != "1" ]]; then
    TG_NOT_MEASURED="la herramienta de pruebas ($RUNNER) no arrancó: $_NO_ARRANCO"
    # quien lee sólo el artefacto (el revisor de cobertura) tiene que ver «sin medir», no el rojo de la herramienta
    node -e 'const fs=require("fs");try{const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));j.gate_exit=3;j.not_measured=true;fs.writeFileSync(process.argv[1],JSON.stringify(j,null,2)+"\n")}catch(e){}' "$OUT_FILE" || true
    if ! ( cd "$REPO" && TYCON_TEST_GATE=1 node "$MARKER_JS" mark-tests-not-measured "$TG_NOT_MEASURED" ) >&2; then
      marcar_tests_en_rojo 3 "pruebas no medidas (no pude anotar «sin medir»): $RUNNER no arrancó"
    fi
    exit 3
  fi
  exit 1
fi
if [[ "$SUITE_EXIT" == "7" ]] && ! { [[ "$RUNNER" == "suites-json" ]] && es_sin_acotar "$OUT_FILE"; }; then
  echo "🔴 [test-gate] la suite salió 7 y no es «sin acotar» (no hay constancia de una corrida cruzada sin acotar): es un rojo; el gate sale 1" >&2
  SUITE_EXIT=1
fi
if [[ "$SUITE_EXIT" == "7" ]]; then
  ( cd "$REPO_RUN" && TYCON_TEST_GATE=1 node "$MARKER_JS" mark-tests-not-scoped "$(node -e 'try{process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).unscoped_reason||""))}catch(e){}' "$OUT_FILE")" ) >&2 || true
  echo "🟡 [test-gate] sin acotar: la cubre la CI del pedido — no se corrió ninguna suite (el motivo está en $OUT_FILE). No es verde: antes del merge, mirá que la CI del pedido salga verde (esta máquina no lo comprueba)." >&2
fi
if [[ "$SUITE_EXIT" == "0" ]]; then
  _VERDE="$(node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(j.suite_green===true?"si":(j.totals&&j.totals.failed>0)?"falla":j.not_run?"sin-correr":"no")}catch(e){process.stdout.write("no")}' "$OUT_FILE")"
  if [[ "$_VERDE" == "falla" ]]; then
    # la herramienta salió 0 pero el reporte trae fallas (Maven con testFailureIgnore, por ejemplo): es un rojo
    echo "🔴 [test-gate] la herramienta salió 0 pero el reporte trae pruebas fallidas: NO es verde." >&2
    ( cd "$REPO_RUN" && TYCON_TEST_GATE_MARK=1 node "$MARKER_JS" run-check tests -- node -e 'console.error("test-gate: la herramienta salió 0 con pruebas fallidas en el reporte: no es verde"); process.exit(1)' ) || true
    SUITE_EXIT=1
  elif [[ "$_VERDE" == "sin-correr" ]]; then
    # salteadas sin motivo o que no se pudieron medir (arriba, cuáles): ni verde ni un rojo de pruebas
    echo "🔴 [test-gate] la suite salió 0 pero dejó pruebas sin correr (salteadas sin motivo, o que no se pudieron medir; arriba, cuáles): NO es verde." >&2
    ( cd "$REPO_RUN" && TYCON_TEST_GATE_MARK=1 node "$MARKER_JS" run-check tests -- node -e 'console.error("test-gate: la suite dejó pruebas sin correr (salteadas sin motivo o que no se pudieron medir): no es verde"); process.exit(6)' ) || true
    SUITE_EXIT=6
  elif [[ "$_VERDE" != "si" ]]; then
    echo "🔴 [test-gate] la suite salió 0 pero no corrió ninguna prueba, o no se pudo contar: NO es verde." >&2
    ( cd "$REPO_RUN" && TYCON_TEST_GATE_MARK=1 node "$MARKER_JS" run-check tests -- node -e 'console.error("test-gate: la suite salió 0 sin ninguna prueba corrida (o sin informe que lo cuente): no es verde"); process.exit(6)' ) || true
    SUITE_EXIT=6
  fi
fi

# Acotada por el repo: el cierre lo dice en una línea, verde o rojo, sólo si el corredor acotó de verdad (con
# TYCON_GATE_ALL_SUITES=1, o sin saber qué se tocó, corrió todo y su resumen no trae `scoped`).
_tg_acoto=""; _tg_tope=""
if [[ -n "${TG_FULL_SUITE_BY:-}" && "$RUNNER" == "suites-json" ]]; then
  # si acotó y hasta qué tope, en una lectura del resumen
  _tg_leer _tg_acoto _tg_tope < <(node "$GATE_READ" scoped "$RESULTS_DIR/suites.json") \
    || { _tg_acoto=""; _tg_tope=""; echo "[test-gate] ⚠️  no pude leer si el corredor acotó (lib/gate-read.js no contestó)" >&2; }
fi
if [[ "$_tg_acoto" == "1" ]]; then
  echo "[test-gate] la suite completa la corre $TG_FULL_SUITE_BY: en esta máquina corrieron sólo las suites que leen lo tocado${_tg_tope}" >&2
fi

exit "$SUITE_EXIT"
