#!/usr/bin/env bash
# portable-suites.test.sh — las suites que dicen no necesitar nada (`requiere: []` en suites.json) dan verde
# en una HOME VACÍA y con un PATH sin ninguna herramienta del vocabulario (T13
# Suites_PortablesVerdesEnHomeVacia).
#
# Qué mide: la CLASIFICACIÓN de `suites.json`, no el arnés. Una suite marcada portable que en este entorno
# necesita `az`, `engram`, `codegraph`, `codex`, `claude`, el perfil del equipo o algo del HOME de quien la
# corre es un rojo de la clasificación: se corrige su `requiere` (y se entiende por qué), nunca esta prueba.
#
# El entorno:
#   · HOME temporal vacía — sin settings.json, sin tycon.json — con los dos enlaces de instalación y nada más:
#     ~/.claude/agent-skills al real (es el lugar fijo de instalación, no un servicio) y ~/.claude/agents →
#     agent-skills/agents (el que cada dev crea a mano, INSTALL.md §3; por él se descubren los revisores);
#     TYCON_PROFILE=0 (sin el perfil del equipo, que desde el clon interno se encuentra por la ubicación del
#     script); TYCON_MAILBOX_JSON a un archivo inexistente (la llave del buzón viene con el clon interno, afuera no está).
#   · PATH armado con ENLACES a todo lo que hay en el PATH real MENOS az, engram, codegraph, codex y claude.
#     Enlaces y no copias: un binario copiado pierde sus dylibs. Se verifica que ninguna de las cinco quede.
#   · TYCON_GUIDES_DIR / TYCON_SKILLS_DIR apuntan a los clones: es layout, no un servicio. TYCON_CHROME=0: la
#     máquina vacía no tiene navegador (Chrome sin sesión se cuelga en una HOME sin perfil; el caso que lo usa sale NO MEDIDO).
#   · Cada suite corre en su proceso, desde la raíz del arnés (como en el portón y el nocturno), con SU PROPIA
#     HOME vacía y su TMPDIR (cuatro a la vez sobre una misma HOME se pisan: settings.json, sellos, registros),
#     con un tope de tiempo. Cuántas a la vez: TYCON_PORTABLE_PARALLEL; en la CI, 4; a mano, la misma regla que el
#     portón (núcleos y carga, lib/suite-times.js), y la línea de arranque lo dice. Un tope agotado es rojo, no «no medido».
#
# Dice cuántas corrió: CERO portables es un rojo, no un verde (una lista sin `requiere` daría 0 y silencio).
# Las entradas de agent-skills se declaran NO MEDIDAS si el árbol no está; nunca se cuentan como verdes.
# Se excluye a sí misma (correrse adentro de sí misma sería infinito).
# Costo: una segunda pasada de las portables (~600 suites, cerca de una hora con 4 en paralelo). Por eso NO está en suites.json
# (para el equipo no puede haber más espera en el portón ni en el nocturno): se corre a
# mano, y en el gate del commit de toda story que toque suites.json o el instalador. suites-coverage.test.js la lista
# como excepción declarada, con este motivo.
# Correr: bash scripts/tests/portable-suites.test.sh  (para probar la lista entera, no sólo las portables: TYCON_PORTABLE_ALL=1)
#
# UNA PARTE de las portables (TYCON_PORTABLE_SHARD=<i>/<n>): la CI pública de GitHub reparte este paso en
# <n> trabajos que corren a la vez (scripts/ci/public-ci.sh, TYCON_PUBLIC_CI_PART=suites-<i>-of-<n>). El reparto es el
# de la validación de Azure: scripts/ci/suites-shard.js, por peso, con el juego `pr` de scripts/ci/suites-weights.json;
# las <n> partes juntas son todas las portables y ninguna queda en dos. Dentro de la parte arrancan primero las más
# pesadas (con 4 a la vez, una larga que arranca última estira la parte entera). Un valor que no sea <i>/<n> con i
# entre 1 y n, o un reparto que no se puede hacer (falta suites-shard.js, los pesos no se dejan leer), es ROJO: correr
# todas, o ninguna, en silencio daría otro veredicto que el pedido. Una parte sin ninguna suite es rojo (cero no es verde).
#
# SÓLO ALGUNAS (TYCON_PORTABLE_ONLY=<ruta>,<ruta>…): corre sólo esas portables, con la misma HOME vacía. Lo
# usa la parte installer-floor de la CI pública (el Node más viejo que acepta el instalador). Una ruta que no es una
# portable declarada es rojo.
#
# MENOS ALGUNAS (TYCON_PORTABLE_SKIP=<ruta>,<ruta>…): no corre esas portables, y las nombra. Lo usa la CI pública en un
# pedido para las del instalador que el cambio no toca (scripts/ci/public-ci.sh); las corre el banco nocturno. Se
# sacan antes del reparto en partes. Una ruta que no es una portable no saltea nada: escrita mal, corre de más.
# En un pedido public-ci la usa también para las portables que el cambio no toca (T-625), y pasa además
# TYCON_PORTABLE_EMPTY_OK=1: una parte a la que, salteadas ésas, no le queda ninguna sale verde y lo dice (la cola de
# merge corre todas). Sin esa variable, o sin ninguna salteada, una parte vacía sigue siendo rojo.
#
# LAS QUE FALLAN POR LA CARGA (T-1029): una suite de scripts/tests/load-sensitive-suites.json que sale roja se repite una
# vez, al final de la corrida y sola. Verde en la repetición, la corrida no frena por ella; roja otra vez, es una roja
# más. Cada repetición y su resultado quedan en un renglón «🟠 suites-portables: repetida …» y, en la CI, en
# portable-retries.json y en el resumen del trabajo de GitHub. Una suite que no está en la lista no se repite nunca.

set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SUITES="$RAIZ/scripts/tests/suites.json"
T="$(mktemp -d)"
# 🔴 La HOME vacía NO va bajo /tmp ni /var/folders: va bajo .advisors/ del clon (git la ignora: `**/.advisors/*`).
#    Motivo: deploy-codex-copies.test.sh distingue «un Codex temporal» de «el de la máquina» por la ruta
#    (build/deploy-codex-hooks.js trata /tmp y /var/folders como temporales), y con la HOME ahí su caso C-04 daría
#    rojo por el entorno de esta prueba, no por la suite.
#    Si el propio clon vive bajo una carpeta temporal (una sesión que trabaja desde un clon descartable en /tmp),
#    TYCON_PORTABLE_HOME=<carpeta> la pone en otro lado; se crea y se borra entera al terminar.
CASA="${TYCON_PORTABLE_HOME:-$RAIZ/.advisors/portables-home-$$}"
trap 'rm -rf "$T" "$CASA"' EXIT
# Entera (sin TYCON_PORTABLE_ONLY ni TYCON_PORTABLE_SHARD) es una suite completa: en una máquina con coordinadora va una por
# vez (scripts/tools/heavy-turn.js). Con el turno de otra no corre, y dice quién lo tiene; sin coordinadora, corre siempre.
# En Git Bash `$$` es un pid que node no ve: el turno se daría por muerto, así que ahí no se pide.
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) _turno_pide=0 ;; *) _turno_pide=1 ;; esac
if [ "$_turno_pide" = 1 ] && [ -z "${TYCON_PORTABLE_ONLY:-}" ] && [ -z "${TYCON_PORTABLE_SHARD:-}" ] && [ -f "$RAIZ/scripts/tools/heavy-turn.js" ]; then
  _turno_rc=0
  node "$RAIZ/scripts/tools/heavy-turn.js" take --what "suites portables" --process $$ || _turno_rc=$?
  if [ "$_turno_rc" = 77 ]; then echo "NO MEDIDO suites-portables: la máquina ya corre una suite completa (arriba, quién la tiene)"; exit 77; fi
  [ "$_turno_rc" = 0 ] || echo "⚠️  suites-portables: no pude mirar el turno de la suite completa (salió $_turno_rc): corro igual"
  trap 'node "$RAIZ/scripts/tools/heavy-turn.js" release --process $$ >/dev/null 2>&1; rm -rf "$T" "$CASA"' EXIT
fi

# Dónde están las skills lo dice LA función que usan todos los lectores de suites.json: la
# variable › este clon si es unido › lo instalado. Pedida por su modo de línea de comandos, que sale 1 con el motivo
# si la carpeta no existe: ese motivo es el que acompaña a cada «NO MEDIDA».
SK_REPO=""; SK_SOURCE=""; SK_WHY=""
if SK_REPO="$(node "$RAIZ/scripts/lib/skills-dir.js" --repo 2>"$T/skills-dir.err")"; then
  SK_SOURCE="$(node "$RAIZ/scripts/lib/skills-dir.js" --source 2>>"$T/skills-dir.err")" || SK_SOURCE="sin dato"
else
  SK_REPO=""; SK_WHY="$(tr '\n' ' ' < "$T/skills-dir.err")"
fi
HAY_SKILLS=0; [ -n "$SK_REPO" ] && [ -d "$SK_REPO/skills/tycon-pipeline" ] && HAY_SKILLS=1
if [ "$HAY_SKILLS" = 1 ]; then
  echo "suites-portables: raíz agent-skills: $SK_REPO/skills (salió de: $SK_SOURCE)"
elif [ -z "$SK_WHY" ]; then
  SK_WHY="$SK_REPO/skills no trae tycon-pipeline (salió de: $SK_SOURCE)"
fi

# ── la HOME vacía: sólo los dos enlaces de instalación (agent-skills, y ~/.claude/agents → agent-skills/agents, el
#    que cada dev crea a mano en INSTALL.md §3 y por el que Claude Code y el arnés descubren los revisores) ────────────
#    Cada suite recibe SU PROPIA HOME vacía (una carpeta bajo $CASA con los dos enlaces): cuatro suites a la vez sobre
#    una misma HOME se pisan (settings.json, sellos, registros) y aparecen rojos que no son de la suite.
rm -rf "$CASA"; mkdir -p "$CASA" "$T/tmp"

# ── el PATH sin las herramientas del vocabulario ──────────────────────────────────────────────────
BIN="$T/bin"; mkdir -p "$BIN"
IFS=':' read -r -a DIRS <<< "$PATH"
for d in "${DIRS[@]}"; do
  [ -d "$d" ] || continue
  for f in "$d"/*; do
    b="${f##*/}"
    case "$b" in az|engram|codegraph|codex|claude) continue ;; esac
    [ -e "$BIN/$b" ] || ln -s "$f" "$BIN/$b" 2>/dev/null || true
  done
done
for b in az engram codegraph codex claude; do
  if PATH="$BIN" command -v "$b" >/dev/null 2>&1; then echo "❌ suites-portables: $b sigue en el PATH armado — la medición no vale"; exit 1; fi
done
PATH="$BIN" command -v node >/dev/null 2>&1 || { echo "❌ suites-portables: no quedó node en el PATH armado"; exit 1; }

# ── ninguna suite escribe en el árbol: skills/ ni el .bench/ del banco ──────────────────────────────────────────
#    La foto se toma antes de lanzar nada y se compara al final: una suite que deja (o borra) algo ahí le cambia el
#    árbol a las que corren a la vez. Es lo que harían integrations-off y no-hardcoded-paths si corrieran el instalador con
#    el paso de terceros prendido sobre el agent-skills de su HOME, que es este clon;
#    o harness-uninstall, harness-snapshot, installer-shared-pieces, install-third-party, no-hardcoded-paths,
#    integrations-off y engram-autoheal si dejaran el reporte de paridad en .bench/, o bench-git-deterministic, el
#    registro del corredor del banco. Por eso las skills de terceros NO se instalan antes de lanzar:
#    con el árbol ya completo, una suite que las vuelva a bajar no deja nada nuevo y la foto no la ve.
skills_foto() { local d; for d in "$RAIZ/skills" ${SK_REPO:+"$SK_REPO/skills"} "$RAIZ/scripts/controls-bench/.bench"; do [ -d "$d" ] && (cd "$d" && find . \( -type f -o -type l \) | sed "s|^\.|$d|"); done | LC_ALL=C sort -u; }
skills_foto > "$T/skills-antes.txt"

# ── correr las portables, de a 4, con tope ────────────────────────────────────────────────────────
node - "$RAIZ" "${SK_REPO:-}" "$HAY_SKILLS" "$CASA" "$BIN" "$T" "$SUITES" "${SK_WHY:-}" <<'JS'
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const [RAIZ, SK, HAY_SKILLS, CASA, BIN, T, SUITES, SK_WHY] = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(SUITES, 'utf8'));
const todas = [...(cfg.diarias || []), ...(cfg.semanales || [])].filter((e) => e && e.ruta);
const esYo = (e) => /portable-suites\.test\.sh$/.test(e.ruta);
// TYCON_PORTABLE_ALL=1: diagnóstico para CLASIFICAR — corre la lista entera en este entorno; lo que falla necesita algo.
const TODAS = process.env.TYCON_PORTABLE_ALL === '1';
let portables = todas.filter((e) => (TODAS || (Array.isArray(e.requiere) && e.requiere.length === 0)) && !esYo(e));
const sinRequiere = todas.filter((e) => !Array.isArray(e.requiere)).length;
console.log(`suites-portables: ${todas.length} suites declaradas · ${portables.length} ${TODAS ? 'a correr (TYCON_PORTABLE_ALL=1: diagnóstico, no el veredicto de la clasificación)' : 'portables (requiere: [])'}` +
  (sinRequiere ? ` · ⚠️ ${sinRequiere} sin \`requiere\` (las juzga suites-coverage.test.js)` : ''));
if (!portables.length) { console.log('❌ suites-portables: CERO portables — o nadie declaró `requiere: []` o la lista está rota. Cero no es verde.'); process.exit(1); }
// menos algunas (TYCON_PORTABLE_SKIP, ver la cabecera): antes del reparto, para que las partes se repartan lo que queda
const SKIP = (process.env.TYCON_PORTABLE_SKIP || '').split(',').map((s) => s.trim()).filter(Boolean);
const salteadas = portables.filter((e) => SKIP.includes(e.ruta)).map((e) => e.ruta);
if (salteadas.length) {
  portables = portables.filter((e) => !SKIP.includes(e.ruta));
  const quien = process.env.TYCON_PORTABLE_EMPTY_OK === '1' ? 'la cola de merge' : 'el banco nocturno';
  console.log(`suites-portables: salteo ${salteadas.length} que el cambio no toca (las corre ${quien}): ${salteadas.join(', ')}`);
  if (!portables.length) { console.log('❌ suites-portables: salteadas todas, no queda ninguna portable: cero no es verde'); process.exit(1); }
}
// una parte de las portables (TYCON_PORTABLE_SHARD=<i>/<n>, ver la cabecera): el reparto de scripts/ci/suites-shard.js
const SHARD = process.env.TYCON_PORTABLE_SHARD || '';
if (SHARD) {
  const m = /^([1-9]\d*)\/([1-9]\d*)$/.exec(SHARD);
  if (!m || Number(m[1]) > Number(m[2])) { console.log(`❌ suites-portables: TYCON_PORTABLE_SHARD=${SHARD} no es una parte: <i>/<n>, con i entre 1 y n`); process.exit(1); }
  const [i, n] = [Number(m[1]), Number(m[2])];
  let shard; let weights;
  try {
    shard = require(path.join(RAIZ, 'scripts', 'ci', 'suites-shard.js'));
    weights = shard.readWeights(path.join(RAIZ, 'scripts', 'ci', 'suites-weights.json'), 'github');
  } catch (e) {
    console.log(`❌ suites-portables: no pude repartir las portables para la parte ${i} de ${n}: ${String((e && e.message) || e).split('\n')[0]}`); process.exit(1);
  }
  const weightOf = (e) => { const b = path.posix.basename(e.ruta); return Object.prototype.hasOwnProperty.call(weights.weights, b) ? weights.weights[b] : weights.fallback; };
  // assign() devuelve, por parte, los mismos objetos que recibe: cada uno lleva su entrada de suites.json
  const parts = shard.assign(portables.map((e) => ({ name: path.posix.basename(e.ruta), entry: e })), weights, n);
  const mine = parts[i - 1].suites.map((s) => s.entry);
  console.log(`suites-portables: parte ${i} de ${n} (repartidas por peso con scripts/ci/suites-shard.js, juego github): ${mine.length} de ${portables.length} portables · ~${Math.round(parts[i - 1].load)} s de peso`);
  if (!mine.length) {
    // en un pedido, public-ci eligió por lo que toca (TYCON_PORTABLE_EMPTY_OK=1, ver la cabecera): a esta parte no le
    // queda ninguna de este pedido, y la cola de merge corre todas. Fuera de eso, cero no es verde
    if (process.env.TYCON_PORTABLE_EMPTY_OK === '1' && salteadas.length) {
      console.log(`suites-portables: a la parte ${i} de ${n} no le queda ninguna portable de este pedido: no corre nada (la cola de merge corre todas)`);
      process.exit(0);
    }
    console.log(`❌ suites-portables: a la parte ${i} de ${n} no le tocó ninguna portable: cero no es verde (¿más partes que portables?)`); process.exit(1);
  }
  // primero las más pesadas (a igual peso, en el orden de suites.json)
  portables = mine.map((e, at) => ({ e, at, w: weightOf(e) })).sort((a, b) => (b.w - a.w) || (a.at - b.at)).map((x) => x.e);
}
// sólo algunas portables, por su ruta (TYCON_PORTABLE_ONLY=<ruta>,<ruta>…; 2026-10-16): el trabajo del piso del
// instalador de la CI pública corre así las suites de lo que corre con el Node del sistema. Una ruta que no es una
// portable declarada es rojo, nunca un salto: un nombre mal escrito dejaría la parte corriendo de menos y en verde.
const ONLY = (process.env.TYCON_PORTABLE_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
if (ONLY.length) {
  const faltan = ONLY.filter((r) => !portables.some((e) => e.ruta === r));
  if (faltan.length) { console.log(`❌ suites-portables: TYCON_PORTABLE_ONLY nombra lo que no es una portable declarada: ${faltan.join(', ')}`); process.exit(1); }
  portables = portables.filter((e) => ONLY.includes(e.ruta));
  console.log(`suites-portables: sólo ${portables.length} (TYCON_PORTABLE_ONLY): ${ONLY.join(', ')}`);
}

// La cobertura de código (T-588): con TYCON_COVERAGE_OUT=<archivo.lcov>, cada suite corre con NODE_V8_COVERAGE en su
// propia carpeta (Node mide también los procesos que la suite lanza), lo medido se suma al cerrar la suite y la carpeta se
// borra; al final queda un lcov (scripts/ci/v8-coverage.js). No cambia cómo corre ninguna suite ni el veredicto: medir
// mal se dice en una línea y la corrida sigue.
const COBERTURA = process.env.TYCON_COVERAGE_OUT || '';
let V8 = null;
const coberturaAcumulada = new Map();
const coberturaFuentes = new Map();
const coberturaCuenta = { procesos: 0, ilegibles: 0, ms: 0, sinMedir: 0 };
// en un pedido que corre sólo las suites de lo que toca (TYCON_PORTABLE_EMPTY_OK=1 con algo salteado) no se mide: una
// cobertura de una parte de las suites se compararía con la de main, entera, y se leería como una caída que no es
if (COBERTURA && process.env.TYCON_PORTABLE_EMPTY_OK === '1' && salteadas.length) {
  console.log('suites-portables: no mido la cobertura: en este pedido corren sólo las suites de lo que toca, y una medición parcial se leería como una caída');
  // La marca de «no medida a propósito», al lado de donde iría la medición: quien junta la cobertura de las partes
  // la distingue de una parte que debía medir y no dejó nada
  try {
    fs.mkdirSync(path.dirname(COBERTURA), { recursive: true });
    fs.writeFileSync(`${COBERTURA}.no-medida`, 'en este pedido corren sólo las suites de lo que toca\n');
  } catch (e) { console.log(`⚠️  suites-portables: no pude dejar la marca de cobertura no medida en ${COBERTURA}.no-medida (${e.message})`); }
} else if (COBERTURA) {
  try { V8 = require(path.join(RAIZ, 'scripts', 'ci', 'v8-coverage.js')); } catch (e) { console.log(`⚠️  suites-portables: no pude cargar el lector de la cobertura (${e.message}): no la mido`); }
}
function medirCobertura(dir) {
  if (!V8) return;
  const t0 = Date.now();
  try {
    const r = V8.acumular(dir, coberturaAcumulada, { raiz: RAIZ, fuentes: coberturaFuentes });
    coberturaCuenta.procesos += r.procesos; coberturaCuenta.ilegibles += r.ilegibles;
  } catch (e) { console.log(`⚠️  suites-portables: no pude leer la cobertura de ${dir} (${e.message})`); }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* se borra entera al final igual */ }
  coberturaCuenta.ms += Date.now() - t0;
}
function escribirCobertura() {
  if (!V8) return;
  try {
    fs.mkdirSync(path.dirname(COBERTURA), { recursive: true });
    fs.writeFileSync(COBERTURA, V8.aLcov(coberturaAcumulada));
    console.log(`suites-portables: cobertura de ${coberturaCuenta.procesos} proceso(s) de Node, ${coberturaAcumulada.size} archivo(s) del repo${coberturaCuenta.ilegibles ? `, ${coberturaCuenta.ilegibles} medición(es) ilegible(s)` : ''}${coberturaCuenta.sinMedir ? `, ${coberturaCuenta.sinMedir} suite(s) sin medir (no_coverage en suites.json)` : ''} → ${COBERTURA} (leerla llevó ${seg(coberturaCuenta.ms)})`);
  } catch (e) { console.log(`⚠️  suites-portables: no pude escribir la cobertura en ${COBERTURA} (${e.message})`); }
}
/** La HOME vacía de UNA suite: sólo los dos enlaces de instalación. Una por suite, así no se pisan entre sí. */
let nCasa = 0;
function casaVacia() {
  const h = path.join(CASA, `h${++nCasa}`);
  fs.mkdirSync(path.join(h, '.claude'), { recursive: true });
  if (HAY_SKILLS === '1') { fs.symlinkSync(SK, path.join(h, '.claude', 'agent-skills')); fs.symlinkSync(path.join(SK, 'agents'), path.join(h, '.claude', 'agents')); }
  const tmp = path.join(T, 'tmp', `t${nCasa}`); fs.mkdirSync(tmp, { recursive: true });
  return { home: h, env: {
    HOME: h, USERPROFILE: h, PATH: BIN, TMPDIR: tmp, LANG: process.env.LANG || 'en_US.UTF-8',
    TYCON_PROFILE: '0', TYCON_GUIDES_DIR: RAIZ, TYCON_SKILLS_DIR: SK ? path.join(SK, 'skills') : '', TYCON_MAILBOX_JSON: path.join(h, 'no-hay-llave.json'),
    // la máquina vacía tampoco tiene navegador: Chrome sin sesión se queda colgado para siempre en una HOME sin perfil
    // (medido con dashboard-runs.test.sh); el caso que lo necesita sale NO MEDIDO, no se cuelga
    TYCON_CHROME: '0',
    // una suite que lance el corredor sobre su repo de juguete no anota en el registro de tiempos
    TYCON_SUITE_TIMES: 'off',
    // el instalador lanza de FONDO el chequeo de paridad, que en un clon deja su reporte en scripts/controls-bench/.bench/
    // del árbol, a veces cuando la suite ya terminó: cada suite lo manda a su carpeta temporal (la foto del final lo controla)
    TYCON_PARITY_BENCH_DIR: path.join(tmp, 'parity-bench'),
    // sin el mantenimiento automático de git en los repos de juguete de las suites: git puede dejar de fondo un
    // empaquetado que se cruza con el clon que lo copia («failed to copy file … tmp_idx», visto en la CI de Linux). Lo
    // reciben las suites que heredan el entorno; las que arman el suyo lo ponen en su propia configuración de git.
    GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'gc.auto', GIT_CONFIG_VALUE_0: '0', GIT_CONFIG_KEY_1: 'maintenance.auto', GIT_CONFIG_VALUE_1: 'false',
  } };
}
// Cuántas a la vez: la misma función que el portón (lib/suite-times.js), con TYCON_PORTABLE_PARALLEL y 4 en la CI;
// la carga es la de antes de lanzar ninguna, la ajena. Sin la librería, 4 (o la variable) y se dice.
let ST = null;
try { ST = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'suite-times.js')); } catch (e) {
  console.log(`⚠️  suites-portables: no pude cargar la función de cuántas a la vez (${e.code || e.message}): uso ${Number(process.env.TYCON_PORTABLE_PARALLEL) > 0 ? process.env.TYCON_PORTABLE_PARALLEL : 4}`);
}
const MAQUINA = ST ? ST.machine(process.env) : { nucleos: os.availableParallelism ? os.availableParallelism() : os.cpus().length, carga: Math.round(os.loadavg()[0] * 100) / 100 };
const DECISION = ST
  ? ST.workersFor({ env: process.env, varName: 'TYCON_PORTABLE_PARALLEL', maquina: MAQUINA, ci: ST.isCI(process.env) || Boolean(process.env.TYCON_PUBLIC_CI_OUT), ciDefault: 4 })
  : { workers: Number.isInteger(Number(process.env.TYCON_PORTABLE_PARALLEL)) && Number(process.env.TYCON_PORTABLE_PARALLEL) > 0 ? Number(process.env.TYCON_PORTABLE_PARALLEL) : 4, wait: false, warning: null };
if (MAQUINA.warning) console.log(`⚠️  suites-portables: ${MAQUINA.warning}`);
if (DECISION.warning) console.log(`⚠️  suites-portables: ${DECISION.warning}`);
const POOL = DECISION.workers;
if (ST) console.log(`suites-portables: ${ST.describeWorkers(DECISION, MAQUINA)}`);
// Las sensibles a la carga (T-1029): una suite de scripts/tests/load-sensitive-suites.json que sale roja se repite UNA
// vez, al final y sola, sin otra suite al lado. Verde en la repetición, no frena; roja otra vez, es roja como cualquiera.
// Una suite que no está en la lista no se repite nunca. Sin la lista, o ilegible, no se repite ninguna y se dice.
const SENSIBLES_RUTA = path.join(RAIZ, 'scripts', 'tests', 'load-sensitive-suites.json');
let SENSIBLES = {};
try {
  const l = JSON.parse(fs.readFileSync(SENSIBLES_RUTA, 'utf8')).suites;
  if (l && typeof l === 'object' && !Array.isArray(l)) SENSIBLES = l;
  else console.log('⚠️  suites-portables: la lista de sensibles a la carga no trae `suites`: no repito ninguna');
} catch (e) {
  console.log(`⚠️  suites-portables: no pude leer la lista de sensibles a la carga (${e.code || e.message}): no repito ninguna`);
}
const sensibleDe = (e) => {
  const s = Object.prototype.hasOwnProperty.call(SENSIBLES, e.ruta) ? SENSIBLES[e.ruta] : null;
  return s && typeof s === 'object' && (s.raiz || 'arnes') === e.raiz ? s : null;
};
const fichaDe = (s) => (typeof s.ticket === 'string' && s.ticket ? s.ticket : 'sin ficha');
const TOPE_MS = Math.max(10000, Number(process.env.TYCON_PORTABLE_CAP_MS || 900000));
// Una suite que ya terminó pero cuya salida sigue abierta dejó un proceso vivo que la retiene: el `close` no llega y la
// corrida esperaba hasta el tope sin decir quién (A272: harness-release-links imprimió «todo en verde» y se agotaron los
// 900 s). Pasado este margen desde que la suite terminó, se nombran los procesos de su grupo y se la corta en rojo.
const GRACIA_MS = Math.max(1000, Number(process.env.TYCON_PORTABLE_EXIT_GRACE_MS || 30000));
// Los procesos que siguen vivos en el grupo de la suite: pid y nombre del programa, nunca su línea de comando (puede
// traer un permiso). Los huérfanos conservan el grupo aunque su padre haya muerto.
function vivosDelGrupo(pgid) {
  if (process.platform === 'win32') return 'no se puede saber en Windows';
  const r = require('child_process').spawnSync('ps', ['-A', '-o', 'pid=,pgid=,comm='], { encoding: 'utf8', timeout: 5000 });
  if (r.status !== 0 || !r.stdout) return `no pude listarlos (ps: ${r.error ? r.error.code || r.error.message : `exit ${r.status}`})`;
  const lista = r.stdout.split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 3 && Number(c[1]) === pgid)
    .map((c) => `${path.basename(c.slice(2).join(' '))} (pid ${c[0]})`);
  return lista.length ? lista.join(', ') : 'ninguno a la vista';
}
const raizDe = (e) => (e.raiz === 'arnes' ? path.join(RAIZ, 'scripts') : path.join(SK || '', 'skills'));

const cola = portables.slice();
const rojas = [];
// las sensibles que salieron rojas en la primera pasada, y lo que dio cada repetición
const repetir = [];
const repeticiones = [];
let fase = 'primera';
const noMedidas = [];
let verdes = 0, vivos = 0;
const inicio = Date.now();
const tiempos = [];
function seg(ms) { return `${Math.round(ms / 1000)}s`; }
// Cortar la corrida corta también sus suites. Cada suite es líder de su propio grupo (`detached`, abajo), así que una
// señal al grupo de la terminal no les llega, y matar al bash de arriba dejaba a este proceso huérfano: seguía
// lanzando suites y reteniendo memoria. Al recibir la señal, o al quedar sin el bash que lo lanzó, mata el grupo de
// cada suite en curso y sale sin lanzar otra.
const enCurso = new Map();
function cortar(motivo, codigo) {
  const sinTerminar = [...enCurso.values()].map((x) => ({ s: x.s, ms: Date.now() - x.t0 }));
  for (const p of enCurso.keys()) { try { process.kill(-p.pid, 'SIGKILL'); } catch (_) { try { p.kill('SIGKILL'); } catch (__) { /* ya murió */ } } }
  anotarTiempos(sinTerminar);
  // el trap de salida del bash no corre si lo mataron con SIGKILL (el tope del empuje): sin esto, cada corte dejaba sus
  // carpetas temporales
  for (const d of [T, CASA]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* lo limpia la máquina */ } }
  console.log(`\n❌ suites-portables: ${motivo}: corté ${enCurso.size} suite(s) en curso y no lanzo más`);
  process.exit(codigo);
}
for (const [senal, codigo] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) process.on(senal, () => cortar(`me cortaron (${senal})`, codigo));
// Un corte por memoria mata con SIGKILL, que no llega a ningún `process.on`: sin más, las suites, cada una en su grupo,
// quedan vivas reteniendo memoria. El guardián corre en su propio grupo, recibe
// por su entrada el grupo de cada suite que arranca («+pid») y termina («-pid»), y cuando esa entrada se cierra (este
// proceso murió, de cualquier forma) mata los que quedan y sale. Sin grupos (Windows) no hay qué matar por grupo.
let guardian = null;
if (process.platform !== 'win32') {
  const GUARDIAN = [
    "const g = new Set(); let b = ''; process.stdin.setEncoding('utf8');",
    "process.stdin.on('data', (d) => { b += d; let i; while ((i = b.indexOf('\\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); const n = Number(l.slice(1)); if (n > 0) { if (l[0] === '+') g.add(n); else g.delete(n); } } });",
    "const fin = () => { for (const n of g) { try { process.kill(-n, 'SIGKILL'); } catch (_) { /* ya no está */ } } process.exit(0); };",
    "process.stdin.on('end', fin); process.stdin.on('error', fin);",
  ].join('\n');
  try {
    guardian = spawn(process.execPath, ['-e', GUARDIAN], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
    guardian.on('error', () => { guardian = null; });
    guardian.stdin.on('error', () => { guardian = null; });
    guardian.unref();
  } catch (e) {
    guardian = null;
    console.log(`⚠️  suites-portables: no pude lanzar el guardián (${e.code || e.message}): un corte con SIGKILL dejaría vivas las suites en curso`);
  }
}
const avisarGuardian = (signo, pid) => { if (guardian && pid) try { guardian.stdin.write(`${signo}${pid}\n`); } catch (_) { /* sin guardián */ } };
// En Git Bash el padre que ve node no es el bash de la corrida: ahí sólo valen las señales.
const PADRE = process.ppid;
// Muerto el padre, el sistema le pasa este proceso a otro en el momento, aunque el muerto siga sin recoger: preguntar si
// su número existe no alcanza, porque un proceso muerto sin recoger todavía contesta.
function padreVivo() {
  if (process.platform === 'win32') return true;
  if (process.ppid !== PADRE) return false;
  try { process.kill(PADRE, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}
if (process.platform !== 'win32') {
  setInterval(() => { if (!padreVivo()) cortar(`el bash que me lanzó (pid ${PADRE}) ya no está`, 143); }, 2000).unref();
}
// La espera por la carga (sólo cuando decide la máquina): con la carga sobre el doble de los núcleos y el piso de la regla
// corriendo, no lanza la siguiente; vuelve a mirar cada 5 s, y la lanza cuando baja o cuando corren menos que el piso.
const esperas = { veces: 0, ms: 0 };
let esperaDesde = null;
let timerEspera = null;
// Después de cada suite: lanza las que siguen y, sin ninguna en curso ni en la cola, pasa a repetir las sensibles rojas
// o cierra la corrida. Vuelve a mirar después de lanzar la repetición: una repetición que no llega a correr (su archivo
// ya no está) deja la cola vacía sin ninguna en curso, y sin esto nadie llamaba a fin() y la corrida salía 0 sin veredicto.
function avanzar() {
  siguiente();
  if (vivos || cola.length) return;
  if (repetir.length) {
    fase = 'repeticion';
    cola.push(...repetir.splice(0));
    console.log(`\nsuites-portables: repito ${cola.length} sensible(s) a la carga, de a una y sin otra suite al lado`);
    avanzar();
    return;
  }
  fin();
}
function siguiente() {
  // la repetición de una sensible a la carga corre sola: de a una
  while (vivos < (fase === 'repeticion' ? 1 : POOL) && cola.length) {
    if (DECISION.wait && vivos >= (DECISION.floor || 1) && ST.overloaded(MAQUINA.nucleos, ST.loadNow(process.env))) {
      if (esperaDesde === null) { esperaDesde = Date.now(); esperas.veces++; }
      if (!timerEspera) timerEspera = setTimeout(() => { timerEspera = null; siguiente(); }, 5000);
      return;
    }
    if (esperaDesde !== null) { esperas.ms += Date.now() - esperaDesde; esperaDesde = null; }
    const e = cola.shift();
    if (e.raiz === 'agent-skills' && HAY_SKILLS !== '1') { noMedidas.push(e.ruta); console.log(`⏭ ${path.basename(e.ruta)} — agent-skills no está en esta máquina: NO MEDIDA (${(SK_WHY || 'sin motivo').trim()})`); continue; }
    const abs = path.join(raizDe(e), e.ruta);
    if (!fs.existsSync(abs)) { rojas.push(`${e.ruta} (no existe en disco)`); console.log(`❌ ${path.basename(e.ruta)} — no existe en disco`); continue; }
    vivos++;
    const ej = /\.js$/.test(e.ruta) ? 'node' : 'bash';
    const t0 = Date.now();
    let salida = '';
    let agotado = false;
    const casa = casaVacia();
    // una suite con `no_coverage` en suites.json corre sin medir: es una prueba de tiempos que la medición vuelve lenta
    if (V8 && e.no_coverage) coberturaCuenta.sinMedir++;
    const dirCobertura = V8 && !e.no_coverage ? path.join(T, 'v8', path.basename(casa.home)) : null;
    if (dirCobertura) casa.env.NODE_V8_COVERAGE = dirCobertura;
    // `detached`: la suite es el líder de su propio grupo de procesos. Al agotarse el tope se mata EL GRUPO (-pid): matar
    // sólo al bash de la suite deja vivos a sus hijos, que retienen la salida y el `close` no llega nunca (medido: una
    // suite colgada en la máquina vacía dejó la corrida entera esperando, con el tope «vencido» y sin veredicto).
    const p = spawn(ej, [abs], { cwd: RAIZ, env: casa.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    enCurso.set(p, { s: e.ruta, t0 });
    avisarGuardian('+', p.pid);
    const matar = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch (_) { try { p.kill('SIGKILL'); } catch (__) { /* ya murió */ } } };
    let retenida = null, salioCon = null, gracia = null;
    const timer = setTimeout(() => { agotado = true; retenida = retenida || vivosDelGrupo(p.pid); matar(); }, TOPE_MS);
    p.stdout.on('data', (d) => { salida += d; });
    p.stderr.on('data', (d) => { salida += d; });
    p.on('exit', (code) => {
      salioCon = code;
      gracia = setTimeout(() => { retenida = vivosDelGrupo(p.pid); matar(); }, GRACIA_MS);
    });
    p.on('close', (code) => {
      // muerto el bash que lo lanzó (el tope del empuje), la suite pudo fallar sólo porque le borraron la copia: no es
      // un resultado, y corta ya en vez de esperar al vigía
      if (!padreVivo()) { cortar('el bash que me lanzó ya no está', 143); return; }
      clearTimeout(timer);
      clearTimeout(gracia);
      if (retenida !== null && !agotado) code = null;
      enCurso.delete(p);
      avisarGuardian('-', p.pid);
      vivos--;
      try { fs.rmSync(casa.home, { recursive: true, force: true }); } catch (_) { /* se borra entera al final igual */ }
      if (dirCobertura) medirCobertura(dirCobertura);
      const b = path.basename(e.ruta);
      // el tiempo de la repetición, sola, no se compara con el de una pasada de a varias: no se anota
      if (!e.repeticion) tiempos.push({ s: e.ruta, ms: Date.now() - t0, exit: agotado ? 124 : (code === null ? 124 : code) });
      const verde = code === 0 && !agotado;
      if (e.repeticion) {
        repeticiones.push({ suite: e.ruta, ticket: fichaDe(e.sensible), first: 'red', first_reason: e.motivoPrimera, second: verde ? 'green' : 'red' });
      }
      if (verde) {
        verdes++;
        console.log(`✅ ${b} (${seg(Date.now() - t0)})${e.repeticion ? ' — en la repetición, sola' : ''}`);
      } else {
        const motivo = agotado ? `se agotó el tope de ${seg(TOPE_MS)}${retenida ? `; seguían vivos: ${retenida}` : ''}`
          : retenida !== null ? `terminó (exit ${salioCon}) pero ${seg(GRACIA_MS)} después su salida seguía abierta; la retenían: ${retenida}`
            : `exit ${code}`;
        // Los renglones de falla de la suite (los de sus casos rojos), además de la cola: en una suite de mil casos, las
        // últimas ocho líneas son casos verdes y el conteo, y el registro de la CI decía sólo «exit 1» (T-954). Las
        // marcas: ❌ y «MAL  —» de las suites de bash, ✖ y ✗ de las de node, «not ok» de TAP (sin los # TODO ni # SKIP).
        // El conteo final de las de bash («❌ suite: 1 fallo(s)») queda último: el primer renglón es un caso.
        const renglones = salida.trim().split('\n');
        const corte = (l, n) => Array.from(l.slice(0, 2 * n)).slice(0, n).join('');
        const fallas = [...new Set(renglones.map((l) => l.trim()).filter((l) => /^(❌|✖|✗|MAL\s+—|not ok\b)/.test(l)
          && !/^✖ failing tests:?$/.test(l) && !/^not ok\b.*#\s*(TODO|SKIP)\b/i.test(l)))];
        const primera = fallas.length ? ` — ${corte(fallas[0], 200)}` : '';
        const cola8 = renglones.slice(-8).map((l) => `     ${l}`).join('\n');
        const bloqueFallas = fallas.length
          ? `     lo que falló (${fallas.length > 10 ? `los primeros 10 de ${fallas.length}` : fallas.length}):\n${fallas.slice(0, 10).map((l) => `       ${corte(l, 300)}`).join('\n')}\n     el final de su salida:\n`
          : '';
        const sensible = e.repeticion ? null : sensibleDe(e);
        if (sensible) {
          // roja en la primera pasada y en la lista: no es roja todavía; se repite al final, sola
          repetir.push({ ...e, repeticion: true, sensible, motivoPrimera: motivo });
          console.log(`🟠 ${b} — ${motivo} (${seg(Date.now() - t0)}) en la 1ª pasada: está en la lista de sensibles a la carga (${fichaDe(sensible)}); se repite una vez, sola, al final\n${bloqueFallas}${cola8}`);
        } else {
          const dosVeces = e.repeticion ? ' — roja también en la repetición, sola: dos veces seguidas' : '';
          rojas.push(`${e.ruta} (${motivo})${dosVeces}${primera}`);
          console.log(`❌ ${b} — ${motivo} (${seg(Date.now() - t0)})${dosVeces}\n${bloqueFallas}${cola8}`);
        }
        // En la CI pública, la salida ENTERA de la suite roja queda como un .log más en la carpeta que el último paso del
        // workflow imprime cuando algo sale rojo: con las últimas ocho líneas, el caso que falló quedaba afuera (las dos
        // suites del instalador que fallan de a ratos, 2026-10-13, no se pudieron diagnosticar por eso). La de la
        // primera pasada de una sensible queda aparte: la repetición no la pisa.
        if (process.env.TYCON_PUBLIC_CI_OUT) {
          try { fs.writeFileSync(path.join(process.env.TYCON_PUBLIC_CI_OUT, `portable-${b}${sensible ? '.primera' : ''}.log`), salida); } catch (err) { console.log(`     (no pude guardar su salida completa: ${err.code || err.message})`); }
        }
      }
      avanzar();
    });
  }
}
// Los segundos de cada suite al registro de tiempos (skills/tycon-pipeline/scripts/lib/suite-times.js): a
// TYCON_SUITE_TIMES, o al de la máquina si las corre una persona. En la CI de GitHub, además, el renglón marcado al
// final de la salida: el registro de la parte es lo que queda de la corrida. No poder anotar no cambia el veredicto.
// Con `sinTerminar` (la corrida se cortó) anota también cuánto llevaba cada suite en curso: sin eso, la más larga que el
// tope de quien corta nunca deja un tiempo y se la vuelve a elegir por corta.
function anotarTiempos(sinTerminar = null) {
  const st = ST;
  if (!st) { console.log('⚠️  suites-portables: no pude cargar el registro de tiempos: no anoto'); return; }
  const ci = Boolean(process.env.TYCON_PUBLIC_CI_OUT);
  const entry = st.entryOf({ origen: ci ? 'ci-github' : 'portables', repo: path.basename(RAIZ), head: st.headOf(RAIZ),
    workers: POOL, nucleos: MAQUINA.nucleos, carga: MAQUINA.carga, fingida: MAQUINA.fake, wallMs: Date.now() - inicio, suites: tiempos,
    cortada: Boolean(sinTerminar), unfinished: sinTerminar });
  if (ci) console.log(`${st.MARK}${JSON.stringify(entry)}`);
  try {
    const t = st.target(process.env, { byDefault: !process.env.TYCON_SUITE_RUNNER && !ci });
    if (!t.file) return;
    const r = st.append(entry, t.file);
    if (!r.ok) console.log(`⚠️  suites-portables: no pude anotar los tiempos: ${r.reason}`);
  } catch (e) { console.log(`⚠️  suites-portables: no pude anotar los tiempos: ${e.message}`); }
}
function fin() {
  anotarTiempos();
  escribirCobertura();
  const corridas = verdes + rojas.length;
  console.log(`\nsuites-portables: ${corridas} corridas · ${verdes} verdes · ${rojas.length} rojas · ${noMedidas.length} no medidas · ${seg(Date.now() - inicio)} con ${POOL} a la vez${esperas.veces ? ` · esperó ${esperas.veces} vez/veces (${seg(esperas.ms)}) por la carga` : ''}`);
  // cada repetición y su resultado, en un renglón propio; en la CI, además, en portable-retries.json de la carpeta de la
  // corrida y en el resumen del trabajo de GitHub (GITHUB_STEP_SUMMARY), que se ve aunque la parte dé verde
  const renglonesRep = repeticiones.map((r) => `🟠 suites-portables: repetida ${r.suite} (${r.ticket}): roja en la 1ª pasada (${r.first_reason}), ${r.second === 'green' ? 'verde sola en la repetición — no frena' : 'roja otra vez, sola — frena'}`);
  for (const l of renglonesRep) console.log(l);
  if (renglonesRep.length && process.env.GITHUB_STEP_SUMMARY) {
    try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${renglonesRep.map((l) => `- ${l}`).join('\n')}\n`); } catch (err) { console.log(`⚠️  suites-portables: no pude anotar las repeticiones en el resumen del trabajo (${err.code || err.message})`); }
  }
  if (repeticiones.length && process.env.TYCON_PUBLIC_CI_OUT) {
    try { fs.writeFileSync(path.join(process.env.TYCON_PUBLIC_CI_OUT, 'portable-retries.json'), `${JSON.stringify(repeticiones, null, 2)}\n`); } catch (err) { console.log(`⚠️  suites-portables: no pude anotar las repeticiones en un archivo (${err.code || err.message}); quedan en este registro`); }
  }
  if (rojas.length) {
    console.log('❌ portables que en una HOME vacía y sin herramientas NO dieron verde — se corrige su `requiere` en suites.json (o la suite, si depende del HOME de quien la corre), nunca esta prueba:');
    for (const r of rojas) console.log(`   · ${r}`);
    process.exit(1);
  }
  if (!corridas) { console.log('❌ suites-portables: no se corrió ninguna (todas NO MEDIDAS): cero no es verde'); process.exit(1); }
  console.log(`✅ suites-portables: las ${corridas} portables dan verde en una HOME vacía sin az/engram/codegraph/codex/claude`);
  process.exit(0);
}
siguiente();
JS
RC=$?
# un corte ya borró la carpeta de la corrida: sin la foto de antes no hay nada que comparar, y sale con el código del
# corte. Sin un corte (la corrida dio verde), que falte la carpeta es un rojo: no se pudo comparar
if [ ! -d "$T" ]; then
  [ "$RC" -ne 0 ] && exit "$RC"
  echo "❌ suites-portables: la carpeta de la corrida ($T) desapareció antes del final: no pude comparar la foto de skills/."
  exit 1
fi
skills_foto > "$T/skills-despues.txt"
if ! cmp -s "$T/skills-antes.txt" "$T/skills-despues.txt"; then
  echo "❌ suites-portables: una suite cambió skills/ o scripts/controls-bench/.bench/ del árbol (lo que corre a la vez lo ve cambiar a mitad de camino). Tiene que trabajar en su propia carpeta, o correr el instalador con TYCON_THIRD_PARTY=0 y TYCON_PARITY_BENCH_DIR=<su carpeta>. Para saber cuál: TYCON_PORTABLE_ONLY=<ruta>, de a una."
  diff "$T/skills-antes.txt" "$T/skills-despues.txt" | grep '^[<>]' | sed -e 's/^</   · se borró:/' -e 's/^>/   · apareció:/' | head -10
  exit 1
fi
exit "$RC"
