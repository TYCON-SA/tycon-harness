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
#     portón (núcleos y carga, lib/suite-times.js), y la línea de arranque lo dice. Un tope agotado es rojo, no «no medido»,
#     salvo fuera de la CI con la máquina saturada al vencer (carga de un minuto sobre los núcleos): ahí la suite sale
#     NO MEDIDA y la mide la CI, porque con 20-30 de carga una suite de 40 s tarda 13 min sin estar rota (T-1207).
#     Igual, fuera de la CI: una suite roja con la máquina saturada al terminar se repite una vez, al final de la
#     corrida; sólo la segunda dice el veredicto (con 20-58 de carga caían topes de reloj de casos distintos cada vez).
#   · --progress-fd <n>: además, un renglón de avance por suite terminada («[12/99] ✅ x.test.js (34s)»)
#     a ese descriptor; lo usa test-changed.js para mostrar el avance mientras corre.
#
# Dice cuántas corrió: CERO portables es un rojo, no un verde (una lista sin `requiere` daría 0 y silencio).
#
# LAS PRUEBAS QUE NO CORRIERON. Un verde tiene que decir que algo se midió:
#   · de cada suite de node que deja el resumen de node:test («ℹ tests N», o «# tests N» en TAP) se leen sus ejecutadas y
#     sus salteadas (skipped + todo). Una suite que no ejecutó NINGUNA es roja aunque salga 0. Un resumen que no cuadra,
#     o una suite que usa node:test y no dejó ninguno, tampoco es verde. Las suites sin node:test se juzgan por su salida.
#   · una suite que sale 77, o que sale 0 con «⏭ <suite>: NO MEDIDO — <motivo>» en su última línea (la marca de los
#     corredores de suites), es NO MEDIDA: no es verde. También la de node que no ejecutó ninguna porque cada salto dice
#     «NO MEDIDO — <motivo>» (la copia pública sin los pipelines del equipo): declaró que no midió. En la CI, un 77 sigue
#     rojo: la CI trae lo que la suite necesita. Una no medida no entra en la cuenta de salteadas ni en la línea de base.
#   · al final se publica el total de salteadas de la plataforma, y cada suite se compara con su línea de base
#     (skips-baseline.json, al lado de este corredor, por plataforma). Si una suma saltos sin que el pedido toque esa
#     línea, la corrida es roja y dice cuáles. Una suite que en la plataforma no ejecuta ninguna a propósito va en
#     `sin_ejecutar` de esa línea: cuenta aparte, nunca como verde. Sin línea de base para la plataforma, sólo se publica.
#     Una línea de base que no se deja leer es rojo. --write-skips-baseline escribe en ella lo medido en la corrida
#     (sólo las suites que dieron verde o que no ejecutaron ninguna y salieron 0), para armarla o ponerla al día en un pedido.
#
# Los casos pendientes de una suite de node (`t.todo`) salen 0 y node:test los cuenta como pasados: la suite verde que los
# trae se nombra aparte, con cada caso y su motivo. En la CI, un pendiente cuyo motivo empieza con «no medido» es rojo: la
# CI instala lo que la prueba necesita (shfmt, ESLint), y si igual no midió, algo de la CI no llegó.
# Lo que una suite verde de node escribe con `t.diagnostic` (lo que midió, contra qué tope; por qué no midió un caso) se
# repite debajo de su renglón ✅, hasta MEDIDAS_MAX renglones: una medida que se acerca a su tope se ve antes de dar rojo.
# Las entradas de agent-skills se declaran NO MEDIDAS si el árbol no está; nunca se cuentan como verdes.
# Se excluye a sí misma (correrse adentro de sí misma sería infinito).
# Costo: una segunda pasada de las portables (~600 suites, cerca de una hora con 4 en paralelo). Por eso NO está en suites.json
# (para el equipo no puede haber más espera en el portón ni en el nocturno): se corre a
# mano, y en el gate del commit de toda story que toque suites.json o el instalador. suites-coverage.test.js la lista
# como excepción declarada, con este motivo.
# Correr: bash scripts/tests/portable-suites.test.sh  (para probar la lista entera, no sólo las portables: TYCON_PORTABLE_ALL=1)
#
# EN WINDOWS (el bash de Git): lo corre Windows en cada pedido (scripts/ci/windows-pr.js, los escenarios
# suites-<i>-of-<n>). El PATH de cada suite no se arma con enlaces (ahí `ln -s` copia): es el de verdad, con cada carpeta
# que trae alguna de las cinco herramientas cambiada por una copia sin ellas (enlaces duros y «junctions»). Cada suite recibe además las variables del sistema sin las que Windows no
# arranca nada (SystemRoot, ComSpec, PATHEXT…), su TEMP/TMP y su APPDATA en la HOME vacía; las .sh corren con el bash
# de Git (scripts/lib/git-bash.js), y un corte mata el árbol entero de la suite con taskkill.
#
# UNA PARTE de las portables (TYCON_PORTABLE_SHARD=<i>/<n>): la CI pública de GitHub reparte este paso en
# <n> trabajos que corren a la vez (scripts/ci/public-ci.sh, TYCON_PUBLIC_CI_PART=suites-<i>-of-<n>). El reparto es el
# de la validación de Azure: scripts/ci/suites-shard.js, por peso, con el juego `github` de scripts/ci/suites-weights.json
# o el que diga TYCON_PORTABLE_WEIGHT_SET (la noche de Windows pide `windows`; uno que el archivo no trae es ROJO);
# las <n> partes juntas son todas las portables y ninguna queda en dos. Dentro de la parte arrancan primero las más
# pesadas (con 4 a la vez, una larga que arranca última estira la parte entera). Un valor que no sea <i>/<n> con i
# entre 1 y n, o un reparto que no se puede hacer (falta suites-shard.js, los pesos no se dejan leer), es ROJO: correr
# todas, o ninguna, en silencio daría otro veredicto que el pedido. Una parte sin ninguna suite es rojo (cero no es verde).
#
# SÓLO ALGUNAS (TYCON_PORTABLE_ONLY=<ruta>,<ruta>…): corre sólo esas portables, con la misma HOME vacía. Lo
# usa la parte installer-floor de la CI pública (el Node más viejo que acepta el instalador). Una ruta que no es una
# portable declarada es rojo.
#
# LA SALIDA ENTERA DE LAS ROJAS (TYCON_PORTABLE_REDS_FILE=<archivo>): un renglón JSON `{ruta, salida}` por cada suite
# roja, para quien juzga si la falla ya estaba (test-changed.js). La pantalla sigue trayendo el extracto.
#
# MENOS ALGUNAS (TYCON_PORTABLE_SKIP=<ruta>,<ruta>…): no corre esas portables, y las nombra (con el motivo de
# TYCON_PORTABLE_SKIP_WHY, si quien las saltea trae otro: Windows en cada pedido, las que no corren en Windows). Lo usa la CI pública en un
# pedido para las del instalador que el cambio no toca (scripts/ci/public-ci.sh); las corre el banco nocturno. Se
# sacan antes del reparto en partes. Una ruta que no es una portable no saltea nada: escrita mal, corre de más.
# En un pedido public-ci la usa también para las portables que el cambio no toca (T-625), y pasa además
# TYCON_PORTABLE_EMPTY_OK=1: una parte a la que, salteadas ésas, no le queda ninguna sale verde y lo dice (la cola de
# merge corre todas). Sin esa variable, o sin ninguna salteada, una parte vacía sigue siendo rojo.

set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SUITES="$RAIZ/scripts/tests/suites.json"
# --progress-fd <n>: el descriptor del avance (ver arriba); sin la opción, no hay avance
PROGRESS_FD=""
if [ "${1:-}" = "--progress-fd" ]; then PROGRESS_FD="${2:-}"; fi
# El Node fijo del arnés (T-1886): las suites corren con la versión de scripts/production/node-official.json, la lista de
# la que el instalador baja el Node propio del arnés; su carpeta va primera en el PATH (antes de armar el de las suites).
# La elige scripts/lib/pinned-node.js (cabecera): sin ese Node en la máquina sigue con el del PATH y lo dice. Con
# TYCON_PUBLIC_CI_PART=installer-floor no cambia nada (el piso del instalador).
if [ -f "$RAIZ/scripts/lib/pinned-node.js" ]; then
  _nodo_fijo="$(node "$RAIZ/scripts/lib/pinned-node.js" dir --root "$RAIZ")" || _nodo_fijo=""
  if [ -n "$_nodo_fijo" ]; then PATH="$_nodo_fijo:$PATH"; export PATH; fi
fi

# --write-skips-baseline: escribe la línea de base de salteadas con lo medido (ver la cabecera), en cualquier lugar
ESCRIBIR_SALTEADAS=0
for _arg in "$@"; do if [ "$_arg" = "--write-skips-baseline" ]; then ESCRIBIR_SALTEADAS=1; fi; done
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
#    En el bash de Git (Windows) no se arma con enlaces: ahí `ln -s` COPIA cada archivo (las miles de la carpeta del
#    sistema), y una copia de un programa pierde las bibliotecas de su carpeta. Ahí lo arma el node de abajo: el PATH de
#    verdad con cada carpeta que trae alguna de las cinco cambiada por una copia sin ellas, y él mismo verifica que no
#    quede ninguna y que quede node.
BIN="$T/bin"; mkdir -p "$BIN"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) EN_GIT_BASH=1 ;; *) EN_GIT_BASH=0 ;; esac
if [ "$EN_GIT_BASH" = 0 ]; then
  # un enlace a cada programa del PATH menos esos cinco, en un solo proceso: con un `ln -s` por archivo eran unos 2.000
  # procesos por arranque y más de un minuto con la máquina cargada (T-1770). Como en el shell, gana la primera carpeta
  # del PATH; los nombres con punto no se enlazan (el `*` tampoco los toma); la ruta va tal cual, sin normalizar
  node -e '
    const fs = require("fs");
    const [dest, ...skip] = process.argv.slice(1);
    const excluded = new Set(skip);
    const taken = new Set();
    for (const dir of String(process.env.PATH || "").split(":")) {
      if (!dir) continue;
      let names;
      try { names = fs.readdirSync(dir).sort(); } catch { continue; }
      for (const name of names) {
        if (name.startsWith(".") || excluded.has(name) || taken.has(name)) continue;
        taken.add(name);
        try { fs.symlinkSync(dir + "/" + name, dest + "/" + name); } catch { /* como ln -s … || true */ }
      }
    }' "$BIN" az engram codegraph codex claude \
    || { echo "❌ suites-portables: no pude armar el PATH sin las cinco herramientas"; exit 1; }
  for b in az engram codegraph codex claude; do
    if PATH="$BIN" command -v "$b" >/dev/null 2>&1; then echo "❌ suites-portables: $b sigue en el PATH armado — la medición no vale"; exit 1; fi
  done
  PATH="$BIN" command -v node >/dev/null 2>&1 || { echo "❌ suites-portables: no quedó node en el PATH armado"; exit 1; }
fi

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
node - "$RAIZ" "${SK_REPO:-}" "$HAY_SKILLS" "$CASA" "$BIN" "$T" "$SUITES" "${SK_WHY:-}" "$PROGRESS_FD" "$ESCRIBIR_SALTEADAS" <<'JS'
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
// En Windows cada carpeta va con su nombre largo: la temporal de la máquina puede venir corta (C:\Users\RUNNER~1, en la
// CI de GitHub) y git devuelve la larga, así que una suite que compara su carpeta con la de git no la reconocería
const largo = (p) => { if (process.platform !== 'win32' || !p) return p; try { return fs.realpathSync.native(p); } catch (_) { return p; } };
const [RAIZ, SK, HAY_SKILLS, CASA, BIN, T, SUITES, SK_WHY, PROGRESS_FD, ESCRIBIR_SALTEADAS] = process.argv.slice(2).map((v, k) => ([2, 7, 8, 9].includes(k) ? v : largo(v)));
// En Windows (el bash de Git) el PATH de cada suite es el de verdad menos las carpetas que traen alguna de las cinco
// herramientas, con cualquiera de sus formas (`az`, `az.cmd`, `az.exe`…): ver el armado del PATH, arriba
const WIN = process.platform === 'win32';
// La pieza común con que los corredores aíslan cada suite (scripts/lib/lab-home.js): su carpeta temporal propia y el
// juicio de lo que deja ahí. Sin ella ninguna suite corre: cada una sale NO MEDIDA, con el motivo.
let LAB = null;
let LAB_FALTA = null;
try { LAB = require(path.join(RAIZ, 'scripts', 'lib', 'lab-home.js')); } catch (e) {
  LAB_FALTA = `no encontré scripts/lib/lab-home.js (${e.code || e.message}): es la pieza que le da a cada suite su carpeta temporal propia`;
}
// Lo que dejan hoy las suites en su carpeta temporal (la lista sólo baja): la que deja más es roja.
const BASE_QUEDA = LAB ? LAB.leerBaseDeLoQueQueda(path.join(RAIZ, 'scripts', 'tests', 'fixtures', 'leftover-tmp-baseline.json')) : { suites: {} };
if (BASE_QUEDA.problem) console.log(`⚠️  suites-portables: la línea de base de lo que dejan las suites no se deja leer: ${BASE_QUEDA.problem} — no perdona nada`);
const VOCABULARIO = ['az', 'engram', 'codegraph', 'codex', 'claude'];
const FORMAS = ['', '.exe', '.cmd', '.bat', '.ps1'];
let PATH_SUITES = BIN;
let BASH_SUITES = 'bash';
if (WIN) {
  const real = String(process.env.PATH || process.env.Path || '').split(';').filter(Boolean);
  const trae = (d, nombres) => nombres.some((b) => FORMAS.some((x) => { try { return fs.statSync(path.join(d, b + x)).isFile(); } catch (_) { return false; } }));
  const esDelVocabulario = (f) => VOCABULARIO.some((b) => FORMAS.some((x) => f.toLowerCase() === (b + x).toLowerCase()));
  // Una carpeta que trae alguna de las cinco se reemplaza por una copia SIN ellas, no se saca: `claude` instalado con
  // npm queda al lado de node.exe (C:\Program Files\nodejs, medido en la VM de Windows), y sacar la carpeta se llevaría
  // node. La copia: un enlace duro por archivo (sin permisos especiales; si no se puede, una copia) y una «junction» por
  // carpeta (npm.cmd busca su node_modules al lado)
  const sacadas = real.filter((d) => trae(d, VOCABULARIO));
  const sombras = new Map();
  for (const [k, d] of sacadas.entries()) {
    const sombra = path.join(T, `path-${k}`);
    fs.mkdirSync(sombra, { recursive: true });
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      if (esDelVocabulario(f.name)) continue;
      const de = path.join(d, f.name); const a = path.join(sombra, f.name);
      try {
        if (f.isDirectory()) fs.symlinkSync(de, a, 'junction');
        else { try { fs.linkSync(de, a); } catch (_) { fs.copyFileSync(de, a); } }
      } catch (e) { console.log(`⚠️  suites-portables: no pude pasar ${de} a la copia sin herramientas (${e.code || e.message})`); }
    }
    sombras.set(d, sombra);
  }
  const quedan = real.map((d) => sombras.get(d) || d);
  if (quedan.some((d) => trae(d, VOCABULARIO))) { console.log('❌ suites-portables: una de las cinco sigue en el PATH armado — la medición no vale'); process.exit(1); }
  if (!quedan.some((d) => trae(d, ['node']))) { console.log('❌ suites-portables: no quedó node en el PATH armado'); process.exit(1); }
  PATH_SUITES = quedan.join(';');
  // el bash de las suites `.sh` es el de Git, el que busca LA función del arnés: `bash` a secas puede ser el lanzador de WSL
  const gb = require(path.join(RAIZ, 'scripts', 'lib', 'git-bash.js')).findGitBash();
  if (!gb.path) { console.log(`❌ suites-portables: no encontré el bash de Git (${gb.reason})`); process.exit(1); }
  BASH_SUITES = gb.path;
  // el bash de Git sin login no carga su profile, que suma usr\bin\core_perl (shasum vive ahí): se suma a mano
  const perl = path.join(path.dirname(path.dirname(gb.path)), 'usr', 'bin', 'core_perl');
  if (fs.existsSync(perl)) PATH_SUITES += `;${perl}`;
  console.log(`suites-portables: Windows — ${sacadas.length ? `cambié en el PATH ${sacadas.join(', ')} por una copia sin` : 'ninguna carpeta del PATH trae'} ${VOCABULARIO.join('/')}; las .sh corren con ${BASH_SUITES}`);
}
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
  // quien saltea por otro motivo lo dice (TYCON_PORTABLE_SKIP_WHY): Windows en cada pedido, las que no corren en Windows
  const porque = process.env.TYCON_PORTABLE_SKIP_WHY || `que el cambio no toca (las corre ${quien})`;
  console.log(`suites-portables: salteo ${salteadas.length} ${porque}: ${salteadas.join(', ')}`);
  if (!portables.length) { console.log('❌ suites-portables: salteadas todas, no queda ninguna portable: cero no es verde'); process.exit(1); }
}
// una parte de las portables (TYCON_PORTABLE_SHARD=<i>/<n>, ver la cabecera): el reparto de scripts/ci/suites-shard.js
const SHARD = process.env.TYCON_PORTABLE_SHARD || '';
if (SHARD) {
  const m = /^([1-9]\d*)\/([1-9]\d*)$/.exec(SHARD);
  if (!m || Number(m[1]) > Number(m[2])) { console.log(`❌ suites-portables: TYCON_PORTABLE_SHARD=${SHARD} no es una parte: <i>/<n>, con i entre 1 y n`); process.exit(1); }
  const [i, n] = [Number(m[1]), Number(m[2])];
  const WEIGHT_SET = process.env.TYCON_PORTABLE_WEIGHT_SET || '';
  let shard; let weights;
  try {
    shard = require(path.join(RAIZ, 'scripts', 'ci', 'suites-shard.js'));
    // el juego de siempre va escrito en este renglón: test-changed.js lo lee de acá
    weights = shard.readWeights(path.join(RAIZ, 'scripts', 'ci', 'suites-weights.json'), 'github');
    if (WEIGHT_SET) weights = shard.readWeights(path.join(RAIZ, 'scripts', 'ci', 'suites-weights.json'), WEIGHT_SET);
  } catch (e) {
    console.log(`❌ suites-portables: no pude repartir las portables para la parte ${i} de ${n}: ${String((e && e.message) || e).split('\n')[0]}`); process.exit(1);
  }
  const weightOf = (e) => { const b = path.posix.basename(e.ruta); return Object.prototype.hasOwnProperty.call(weights.weights, b) ? weights.weights[b] : weights.fallback; };
  // assign() devuelve, por parte, los mismos objetos que recibe: cada uno lleva su entrada de suites.json
  const parts = shard.assign(portables.map((e) => ({ name: path.posix.basename(e.ruta), entry: e })), weights, n);
  const mine = parts[i - 1].suites.map((s) => s.entry);
  console.log(`suites-portables: parte ${i} de ${n} (repartidas por peso con scripts/ci/suites-shard.js, juego ${WEIGHT_SET || 'github'}): ${mine.length} de ${portables.length} portables · ~${Math.round(parts[i - 1].load)} s de peso`);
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
// en Windows, la limpieza de una prueba espera a que suelten sus archivos (lib/cleanup-retry.js dice cuál y por qué no
// alcanza a los borrados del arnés). Un corredor copiado solo a un repo de juguete no trae la pieza: corre sin ella
const LIMPIEZA_JS = path.join(RAIZ, 'scripts', 'tests', 'lib', 'cleanup-retry.js');
const LIMPIEZA = WIN && [LIMPIEZA_JS, path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js')].every((f) => fs.existsSync(f))
  ? require(LIMPIEZA_JS) : null;
const registroDeLimpieza = (tmp) => `${tmp}.cleanup-retry.jsonl`;
/**
 * La HOME vacía de UNA suite (sólo los dos enlaces de instalación) y su carpeta temporal propia: una por suite, así no se
 * pisan entre sí. Sin carpeta temporal, `{ problem }`: la suite no corre.
 */
let nCasa = 0;
function casaVacia() {
  if (!LAB) return { problem: LAB_FALTA };
  const carpeta = LAB.carpetaDeSuite(path.join(T, 'tmp'), `t${nCasa + 1}`);
  if (carpeta.problem) return { problem: carpeta.problem };
  const tmp = carpeta.dir;
  const h = path.join(CASA, `h${++nCasa}`);
  fs.mkdirSync(path.join(h, '.claude'), { recursive: true });
  // en Windows, un enlace de carpeta sin permisos especiales es una «junction»
  const tipo = WIN ? 'junction' : undefined;
  if (HAY_SKILLS === '1') { fs.symlinkSync(SK, path.join(h, '.claude', 'agent-skills'), tipo); fs.symlinkSync(path.join(SK, 'agents'), path.join(h, '.claude', 'agents'), tipo); }
  // Windows no arranca casi nada sin las variables del sistema (SystemRoot, ComSpec, PATHEXT…): ésas van como están; las
  // de la carpeta de usuario, a la HOME vacía de la suite. La temporal va abajo, con las tres variables en cualquier sistema
  const deWindows = WIN ? Object.assign(Object.fromEntries(['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData', 'CommonProgramFiles', 'USERNAME', 'OS']
    .filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]])),
  { APPDATA: path.join(h, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(h, 'AppData', 'Local'),
    HOMEDRIVE: h.slice(0, 2), HOMEPATH: h.slice(2),
    // Python en Windows escribe en cp1252 a un archivo o una tubería: los acentos salen rotos o tira un error
    PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }) : {};
  return { home: h, tmp, env: LAB.entornoDeSuite({
    ...deWindows,
    ...(LIMPIEZA ? { NODE_OPTIONS: `--require "${LIMPIEZA_JS.replace(/\\/g, '/')}"`, [LIMPIEZA.LOG_VAR]: registroDeLimpieza(tmp) } : {}),
    HOME: h, USERPROFILE: h, PATH: PATH_SUITES, LANG: process.env.LANG || 'en_US.UTF-8',
    TYCON_PROFILE: '0', TYCON_GUIDES_DIR: RAIZ, TYCON_SKILLS_DIR: SK ? path.join(SK, 'skills') : '', TYCON_MAILBOX_JSON: path.join(h, 'no-hay-llave.json'),
    // la máquina vacía tampoco tiene navegador: Chrome sin sesión se queda colgado para siempre en una HOME sin perfil
    // (medido con dashboard-runs.test.sh); el caso que lo necesita sale NO MEDIDO, no se cuelga
    TYCON_CHROME: '0',
    // una suite que lance el corredor sobre su repo de juguete no anota en el registro de tiempos
    TYCON_SUITE_TIMES: 'off',
    // el instalador lanza de FONDO el chequeo de paridad, que en un clon deja su reporte en scripts/controls-bench/.bench/
    // del árbol, a veces cuando la suite ya terminó: cada suite lo manda a una carpeta del corredor fuera de la suya (lo
    // que escribe tarde no se cuenta como suyo), que se borra con la del corredor al final
    TYCON_PARITY_BENCH_DIR: path.join(T, 'parity', `t${nCasa}`),
    // sin el mantenimiento automático de git en los repos de juguete de las suites: git puede dejar de fondo un
    // empaquetado que se cruza con el clon que lo copia («failed to copy file … tmp_idx», visto en la CI de Linux). Lo
    // reciben las suites que heredan el entorno; las que arman el suyo lo ponen en su propia configuración de git.
    GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'gc.auto', GIT_CONFIG_VALUE_0: '0', GIT_CONFIG_KEY_1: 'maintenance.auto', GIT_CONFIG_VALUE_1: 'false',
  }, tmp) };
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
const TOPE_MS = Math.max(10000, Number(process.env.TYCON_PORTABLE_CAP_MS || 900000));
// Una suite que ya terminó pero cuya salida sigue abierta dejó un proceso vivo que la retiene: el `close` no llega y la
// corrida esperaba hasta el tope sin decir quién (A272: harness-release-links imprimió «todo en verde» y se agotaron los
// 900 s). Pasado este margen desde que la suite terminó, se nombran los procesos de su grupo y se la corta en rojo.
const GRACIA_MS = Math.max(1000, Number(process.env.TYCON_PORTABLE_EXIT_GRACE_MS || 30000));
// Cuánto se espera, después de cortar el grupo de una suite, a que su salida se cierre sola antes de cerrarla (ver
// `cerrarSiSigueAbierta`).
const CIERRE_MS = 5000;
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

// ── las pruebas que no corrieron (ver la cabecera) ──────────────────────────────────────────────────────────────
const PLATAFORMA = process.platform;
const BASE_ARCHIVO = path.join(RAIZ, 'scripts', 'tests', 'skips-baseline.json');
const BASE_NOMBRE = 'scripts/tests/skips-baseline.json';
const ESCRIBIR_BASE = ESCRIBIR_SALTEADAS === '1';
let BASE_DOC = null;
let BASE_PROBLEMA = null;
try { BASE_DOC = JSON.parse(fs.readFileSync(BASE_ARCHIVO, 'utf8')); } catch (e) {
  if (e.code !== 'ENOENT') BASE_PROBLEMA = `no se deja leer (${String(e.message).split('\n')[0]})`;
}
/** La línea de base de una plataforma, normalizada: `{ salteadas: {ruta: n}, sin_ejecutar: Set }`, o el motivo de por qué no sirve. */
function lineaDeBase(doc, plataforma) {
  if (!doc) return { linea: null };
  if (typeof doc !== 'object' || Array.isArray(doc)) return { problema: 'no es un objeto' };
  const todas = doc.plataformas === undefined ? {} : doc.plataformas;
  if (!todas || typeof todas !== 'object' || Array.isArray(todas)) return { problema: '«plataformas» no es un objeto' };
  if (!Object.prototype.hasOwnProperty.call(todas, plataforma)) return { linea: null };
  const p = todas[plataforma];
  if (!p || typeof p !== 'object' || Array.isArray(p)) return { problema: `la de ${plataforma} no es un objeto` };
  // sin «salteadas», la plataforma declara sólo sus `sin_ejecutar`: las salteadas se publican y no se comparan
  const s = p.salteadas === undefined ? null : p.salteadas;
  if (s !== null && (!s || typeof s !== 'object' || Array.isArray(s))) return { problema: `«salteadas» de ${plataforma} no es un objeto` };
  const mal = Object.entries(s || {}).find(([, v]) => !Number.isInteger(v) || v < 0);
  if (mal) return { problema: `«salteadas» de ${mal[0]} en ${plataforma} no es un entero desde 0` };
  const se = p.sin_ejecutar === undefined ? [] : p.sin_ejecutar;
  if (!Array.isArray(se) || se.some((x) => typeof x !== 'string')) return { problema: `«sin_ejecutar» de ${plataforma} no es una lista de rutas` };
  return { linea: { salteadas: s, sin_ejecutar: new Set(se) } };
}
const LEIDA = BASE_PROBLEMA ? { problema: BASE_PROBLEMA } : lineaDeBase(BASE_DOC, PLATAFORMA);
if (LEIDA.problema) BASE_PROBLEMA = LEIDA.problema;
const BASE = LEIDA.linea || null;
/**
 * El resumen de node:test de una suite: `{ tests, salteadas, ejecutadas }`, `{ ilegible }` si no cuadra, o null si no hay.
 * Vale la ÚLTIMA aparición de cada clave: el resumen de la suite va al final, después del de cualquier proceso hijo.
 */
function resumenNode(salida) {
  const txt = sinAnsi(salida);
  const ult = (k) => {
    const m = [...txt.matchAll(new RegExp(`^\\s*(?:ℹ|#)\\s*${k}\\s+(\\d+)\\s*$`, 'gm'))];
    return m.length ? Number(m[m.length - 1][1]) : null;
  };
  const tests = ult('tests');
  if (tests === null) return null;
  const v = { pass: ult('pass'), fail: ult('fail'), skipped: ult('skipped') };
  const faltan = Object.keys(v).filter((k) => v[k] === null);
  if (faltan.length) return { ilegible: `su resumen de node:test no trae ${faltan.join(', ')}` };
  // todo y cancelled no los trae cualquier Node: sin ellos, 0
  const todo = ult('todo') || 0;
  const suma = v.pass + v.fail + v.skipped + todo + (ult('cancelled') || 0);
  if (suma !== tests) return { ilegible: `su resumen de node:test no cuadra (${tests} pruebas, y pass + fail + cancelled + skipped + todo da ${suma})` };
  return { tests, salteadas: v.skipped + todo, ejecutadas: tests - v.skipped - todo };
}
/** Los motivos de los saltos que dicen «NO MEDIDO» («﹣ <caso> (…) # NO MEDIDO — …», o «ok N - <caso> # SKIP NO MEDIDO — …» en TAP). */
function saltosNoMedidos(salida) {
  // el motivo va después de la duración («(0.4ms) # »): un «# NO MEDIDO» escrito en el nombre del caso no cuenta
  return sinAnsi(salida).split('\n').map((l) => /^\s*(?:﹣ .*?\([\d.]+m?s\)\s*#|ok \d+ .*?# SKIP)\s*(NO MEDIDO\b.*)$/.exec(l)).filter(Boolean).map((m) => m[1].trim());
}
const usaNodeTest = (abs) => { try { return /['"]node:test['"]/.test(fs.readFileSync(abs, 'utf8')); } catch (_) { return false; } };
const medidas = [];
const sinEjecutar = [];

const cola = portables.slice();
const rojas = [];
const noMedidas = [];
const repetir = [];
let verdes = 0, vivos = 0;
const inicio = Date.now();
const tiempos = [];
// cuántas entradas dejó cada suite en su carpeta temporal: de acá sale y se achica leftover-tmp-baseline.json
const dejaron = {};
// cuántos procesos de fondo se le cortaron a cada suite porque seguían vivos pasado el tope de la espera (T-1700)
const cortesDeFondo = {};
function seg(ms) { return `${Math.round(ms / 1000)}s`; }
// El avance, a un descriptor aparte (--progress-fd): quien lanza el corredor lee su salida al final, y una
// corrida de cientos de suites no decía cuánto faltaba. Si no se puede escribir, se deja de avisar; no cambia el veredicto.
const TOTAL = cola.length;
let avanceFd = /^[3-9]$/.test(String(PROGRESS_FD || '')) ? Number(PROGRESS_FD) : null;
function avance(renglon) {
  if (avanceFd === null) return;
  try { fs.writeSync(avanceFd, `[${verdes + rojas.length + noMedidas.length}/${TOTAL}] ${renglon}\n`); } catch (_) { avanceFd = null; }
}
// Fuera de la CI, con la carga de un minuto sobre los núcleos, un tope vencido no dice que la suite esté rota (T-1207):
// devuelve la carga para decirla, o null si la máquina no está saturada o si es la CI (ahí el tope sigue siendo rojo).
const EN_CI = ST ? (ST.isCI(process.env) || Boolean(process.env.TYCON_PUBLIC_CI_OUT)) : true;
// para los pendientes vale sólo lo que declara el entorno: sin la librería, EN_CI da true por las dudas (un tope vencido
// sigue siendo rojo), y eso pondría en rojo los pendientes de una persona
const CI_DECLARADA = Boolean(process.env.TYCON_PUBLIC_CI_OUT) || (ST ? ST.isCI(process.env)
  : ['CI', 'TF_BUILD', 'GITHUB_ACTIONS'].some((k) => !['', 'false', '0'].includes(String(process.env[k] || '').trim().toLowerCase())));
function saturada() {
  if (EN_CI) return null;
  const c = ST.loadNow(process.env);
  return c > MAQUINA.nucleos ? Math.round(c * 100) / 100 : null;
}

/**
 * Los casos pendientes (`t.todo`, `{ todo }`, `test.todo`) de una suite de node que salió verde: `{ n, casos }`. `n` sale
 * del resumen de node:test («ℹ todo N», o «# todo N» en TAP; vale el último) y cada caso trae su motivo. node:test los
 * cuenta como pasados y la suite sale 0: sin leerlos, un caso que no midió se contaba verde sin que nadie lo viera.
 */
const sinAnsi = (s) => String(s).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
function pendientesNode(salida) {
  const limpia = sinAnsi(salida);
  const cuentas = [...limpia.matchAll(/^\s*(?:ℹ|#)\s*todo\s+(\d+)\s*$/gm)];
  const n = cuentas.length ? Number(cuentas[cuentas.length - 1][1]) : 0;
  if (!n) return { n: 0, casos: [] };
  const casos = [];
  // sólo hasta el resumen («ℹ tests N»): después, la lista «failing tests» repite el renglón de cada caso que falló
  const resumenes = [...limpia.matchAll(/^\s*(?:ℹ|#)\s*tests\s+\d+\s*$/gm)];
  const renglones = (resumenes.length ? limpia.slice(0, resumenes[resumenes.length - 1].index) : limpia).split('\n');
  const spec = /^\s*[✔⚠]\s+([\s\S]+?)\s+\([\d.]+m?s\)\s+#\s+(.*)$/;
  for (let i = 0; i < renglones.length; i++) {
    // el informe de siempre: «✔ <caso> (1.2ms) # <motivo>», y «⚠» si el caso pendiente falló; TAP: «ok 3 - <caso> # TODO
    // <motivo>», o «not ok» si falló, con el «#» del nombre escrito «\#»
    let m = spec.exec(renglones[i]) || /^\s*(?:not\s+)?ok\s+\d+\s+-\s+(.+?)\s+#\s*TODO\b\s*(.*)$/i.exec(renglones[i]);
    // un nombre de varios renglones: el informe de siempre lo parte, y el «(ms) # motivo» queda en uno de los siguientes
    // (sólo si su primer renglón no cierra con su duración, y sin pasar al renglón de otro caso)
    if (!m && /^\s*[✔⚠]\s+\S/.test(renglones[i]) && !/\([\d.]+m?s\)/.test(renglones[i])) {
      for (let j = i + 1; j < Math.min(renglones.length, i + 6) && !m && !/^\s*[✔⚠✖ℹ▶﹣]/.test(renglones[j]); j++) {
        m = spec.exec(renglones.slice(i, j + 1).join('\n'));
        if (m) i = j;
      }
    }
    if (m) casos.push({ caso: m[1].replace(/\\#/g, '#').replace(/\s*\n\s*/g, ' ').trim(), motivo: m[2].trim() });
  }
  return { n, casos };
}
// en la CI, un caso pendiente que dice que no midió («no medido: falta shfmt…») es rojo: la CI instala lo que la prueba
// necesita, y si igual no midió, algo de la CI no llegó. Fuera de la CI es un pendiente nombrado, no un rojo
const noMidio = (c) => /^no medid[oa]\b/i.test(c.motivo);
const conPendientes = [];
const recorte = (s, n) => Array.from(String(s)).slice(0, n).join('');
/**
 * Lo que una suite de node escribió con `t.diagnostic`: «ℹ <texto>» en el informe de siempre, «# <texto>» en TAP, sin los
 * renglones del resumen («ℹ tests N», «# pass N»…) ni los «# Subtest:» de TAP. Cada uno recortado a 200 caracteres.
 */
const RESUMEN_NODE = /^(?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\s+[\d.]+$/;
const MEDIDAS_MAX = 5;
function medidasNode(salida) {
  const out = [];
  for (const l of sinAnsi(salida).split('\n')) {
    const m = /^\s*(?:ℹ|#)\s+(.+?)\s*$/.exec(l);
    if (!m || RESUMEN_NODE.test(m[1]) || /^Subtest:/.test(m[1])) continue;
    out.push(recorte(m[1], 200));
  }
  return out;
}

/**
 * El motivo de cada caso rojo de una suite de node: el informe de node:test los junta al final, bajo «✖ failing tests:»,
 * cada uno con su error y su `actual/expected`; la cola de la salida trae sólo los del último (T-1085: en Windows, 98
 * rojas quedaron sin motivo legible). Devuelve un Map del renglón «✖ <caso>» (recortado) a sus renglones de motivo:
 * dónde está, el error, hasta seis renglones más de su mensaje (de una comparación, sólo los que difieren: ahí se lee lo
 * que `actual` resume como [Object]) y, si los trae, `actual`, `expected` y un `code` que no sea el de los assert. Las
 * propiedades se leen sólo del bloque `{ … }` que sigue al error o a la pila, con su sangría: un mensaje que cita la
 * salida de otro proceso trae renglones iguales. Sin renglones vacíos: windows-pr.js corta el bloque de una roja en el
 * primero.
 */
function motivosNode(renglones) {
  const motivos = new Map();
  const desde = renglones.findIndex((l) => /^✖ failing tests:?\s*$/.test(l.trim()));
  if (desde < 0) return motivos;
  let caso = null;
  let donde = '';
  for (const crudo of renglones.slice(desde + 1)) {
    const l = crudo.trim();
    const at = /^test at (.+)$/.exec(l);
    if (at && !/^\s/.test(crudo)) { caso = null; donde = at[1]; continue; }
    if (/^✖ /.test(l) && !caso) { caso = { error: null, mensaje: [], compara: false, enProps: false, props: [], donde }; motivos.set(l, caso); continue; }
    if (!caso || !l) continue;
    if (caso.enProps) {
      const prop = /^ {4}(actual|expected|code): (.*?),?$/.exec(crudo.trimEnd());
      if (prop && !(prop[1] === 'code' && prop[2] === "'ERR_ASSERTION'")) caso.props.push(`${prop[1]}: ${prop[2]}`);
      continue;
    }
    if (caso.error === null) { caso.enProps = /\s\{$/.test(l); caso.error = l.replace(/\s*\{$/, ''); continue; }
    if (/^at /.test(l)) { caso.enProps = /\s\{$/.test(l); continue; }
    if (l === '+ actual - expected') { caso.compara = true; continue; }
    if (!caso.compara || /^[+-] /.test(l)) caso.mensaje.push(l);
  }
  for (const [k, c] of motivos) motivos.set(k, [c.donde && `en ${c.donde}`, c.error, ...c.mensaje.slice(0, 6), ...c.props].filter(Boolean));
  return motivos;
}
// Cortar la corrida corta también sus suites. Cada suite es líder de su propio grupo (`detached`, abajo), así que una
// señal al grupo de la terminal no les llega, y matar al bash de arriba dejaba a este proceso huérfano: seguía
// lanzando suites y reteniendo memoria. Al recibir la señal, o al quedar sin el bash que lo lanzó, mata el grupo de
// cada suite en curso y sale sin lanzar otra.
const enCurso = new Map();
// Lo que está corriendo, en un renglón de `running.txt` de la carpeta de la CI pública: la salida de este guion va a un
// archivo hasta el final, y una parte lenta o cortada a mano no decía qué corría (T-2448). public-ci.sh lo muestra cada
// minuto. Segundos que no avanzan entre dos renglones dicen que el que reparte está trabado, no una suite. No poder
// escribirlo no cambia el veredicto.
const RUNNING_FILE = process.env.TYCON_PUBLIC_CI_OUT ? path.join(process.env.TYCON_PUBLIC_CI_OUT, 'running.txt') : '';
function writeRunning() {
  const names = [...enCurso.values()].map((x) => `${x.s} (${seg(Date.now() - x.t0)})`);
  try { fs.writeFileSync(RUNNING_FILE, `${TOTAL - cola.length - names.length} de ${TOTAL} · corren: ${names.join(', ')}\n`); } catch (_) { /* es sólo un aviso */ }
}
if (RUNNING_FILE) setInterval(writeRunning, 5000).unref();
function cortar(motivo, codigo) {
  const sinTerminar = [...enCurso.values()].map((x) => ({ s: x.s, ms: Date.now() - x.t0 }));
  for (const p of enCurso.keys()) {
    if (WIN) { try { require('child_process').spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)], { stdio: 'ignore', windowsHide: true, timeout: 15000 }); } catch (_) { /* ya murió */ } continue; }
    try { process.kill(-p.pid, 'SIGKILL'); } catch (_) { try { p.kill('SIGKILL'); } catch (__) { /* ya murió */ } }
  }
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
// Las que no corrieron por no tener su carpeta temporal: a diferencia de las demás no medidas, dejan la corrida en rojo.
const sinCarpeta = [];
// TYCON_PORTABLE_REDS_FILE: a ese archivo va, por cada suite roja, un renglón JSON con su ruta y su salida ENTERA, con lo
// que la hizo roja escrito como un caso. Lo lee test-changed.js: el bloque de la pantalla trae cada caso recortado, y el
// motivo sólo de los primeros diez.
const ROJAS_A = process.env.TYCON_PORTABLE_REDS_FILE || '';
function anotarRoja(e, salida) {
  if (!ROJAS_A) return;
  try { fs.appendFileSync(ROJAS_A, `${JSON.stringify({ ruta: e.ruta, salida })}\n`); } catch (err) { console.log(`⚠️  suites-portables: no pude anotar la salida entera de ${e.ruta} en ${ROJAS_A} (${err.code || err.message})`); }
}
function siguiente() {
  while (vivos < POOL && cola.length) {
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
    const casa = casaVacia();
    if (casa.problem) { noMedidas.push(e.ruta); sinCarpeta.push(e.ruta); console.log(`⏭ ${path.basename(e.ruta)} — NO MEDIDA: ${casa.problem}`); continue; }
    vivos++;
    const esNode = /\.js$/.test(e.ruta);
    const conNodeTest = esNode && usaNodeTest(abs);
    const ej = esNode ? (WIN ? process.execPath : 'node') : BASH_SUITES;
    const t0 = Date.now();
    let salida = '';
    let agotado = false;
    // una suite con `no_coverage` en suites.json corre sin medir: es una prueba de tiempos que la medición vuelve lenta
    if (V8 && e.no_coverage) coberturaCuenta.sinMedir++;
    const dirCobertura = V8 && !e.no_coverage ? path.join(T, 'v8', path.basename(casa.home)) : null;
    if (dirCobertura) casa.env.NODE_V8_COVERAGE = dirCobertura;
    // `detached`: la suite es el líder de su propio grupo de procesos. Al agotarse el tope se mata EL GRUPO (-pid): matar
    // sólo al bash de la suite deja vivos a sus hijos, que retienen la salida y el `close` no llega nunca (medido: una
    // suite colgada en la máquina vacía dejó la corrida entera esperando, con el tope «vencido» y sin veredicto).
    const p = spawn(ej, [abs], { cwd: RAIZ, env: casa.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true, windowsHide: true });
    enCurso.set(p, { s: e.ruta, t0 });
    avisarGuardian('+', p.pid);
    // En Windows no hay grupos: se mata el árbol entero de la suite con taskkill, y se cierran sus salidas (un nieto
    // vivo las retiene y el `close` no llegaría nunca)
    const matar = WIN
      ? () => { try { require('child_process').spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)], { stdio: 'ignore', windowsHide: true, timeout: 15000 }); } catch (_) { /* ya murió */ } try { p.stdout.destroy(); p.stderr.destroy(); } catch (_) { /* ya cerradas */ } }
      : () => { try { process.kill(-p.pid, 'SIGKILL'); } catch (_) { try { p.kill('SIGKILL'); } catch (__) { /* ya murió */ } } cerrarSiSigueAbierta(); };
    // Un nieto que se fue del grupo de la suite (un `spawn` con `detached`, `setsid`) no muere con el grupo y puede
    // retener la salida: sin esto el `close` no llega nunca y la corrida queda colgada, en silencio y sin veredicto,
    // aunque el tope haya vencido. Pasado CIERRE_MS del corte, se cortan por su número los procesos que llevan la carpeta
    // temporal de esta suite, se nombran (sólo el programa, nunca su línea de comando) y se cierran sus salidas: el
    // `close` llega y el veredicto es rojo con el nombre de la suite y de quién retenía la salida.
    let cerrada = false, cierre = null, fuera = null;
    function cerrarSiSigueAbierta() {
      if (cierre || cerrada) return;
      cierre = setTimeout(async () => {
        if (cerrada) return;
        let lista = null;
        try { lista = await LAB.procesosDeLaSuite(casa.tmp); } catch (_) { lista = null; }
        if (cerrada) return;
        if (lista && lista.length) {
          fuera = lista.map((x) => `${path.basename(String(x.cmd).trim().split(/\s+/)[0] || '?')} (pid ${x.pid})`).join(', ');
          for (const x of lista) { try { process.kill(x.pid, 'SIGKILL'); } catch (_) { /* ya murió */ } }
        } else fuera = lista ? 'ninguno a la vista' : 'en este sistema no se pueden ver';
        try { p.stdout.destroy(); p.stderr.destroy(); } catch (_) { /* ya cerradas */ }
      }, CIERRE_MS);
    }
    let retenida = null, salioCon = null, gracia = null, cargaAlCortar = null;
    const timer = setTimeout(() => { agotado = true; cargaAlCortar = saturada(); retenida = retenida || vivosDelGrupo(p.pid); matar(); }, TOPE_MS);
    p.stdout.on('data', (d) => { salida += d; });
    p.stderr.on('data', (d) => { salida += d; });
    p.on('exit', (code) => {
      salioCon = code;
      gracia = setTimeout(() => { retenida = vivosDelGrupo(p.pid); matar(); }, GRACIA_MS);
    });
    p.on('close', async (code) => {
      // muerto el bash que lo lanzó (el tope del empuje), la suite pudo fallar sólo porque le borraron la copia: no es
      // un resultado, y corta ya en vez de esperar al vigía
      if (!padreVivo()) { cortar('el bash que me lanzó ya no está', 143); return; }
      cerrada = true;
      clearTimeout(cierre);
      if (fuera !== null) retenida = `${retenida || 'ninguno a la vista'}; fuera de su grupo retenía la salida: ${fuera}`;
      clearTimeout(timer);
      clearTimeout(gracia);
      if (retenida !== null && !agotado) code = null;
      const msSuite = Date.now() - t0;
      // Antes de medir y de borrar su casa, los procesos de fondo de la suite terminan (o se cortan pasado el tope): lo
      // que escriben o borran tarde no cambia el veredicto según la carga de la máquina (T-1700)
      // la cortada por el tope ya tiene su veredicto: lo suyo se corta enseguida
      const espera = LAB.esperarALaSuite ? await LAB.esperarALaSuite(casa.tmp, { tope: agotado ? 0 : LAB.topeDeEspera(process.env) }) : null;
      const dijoEspera = LAB.detalleDeLaEspera ? LAB.detalleDeLaEspera(espera, e.ruta) : null;
      if (dijoEspera) console.log(dijoEspera);
      // en Windows, los programas que recibieron HOME cambiada sin USERPROFILE (lab-home.js, `casasSeguidas`). Van debajo
      // de su suite, con sangría y «ℹ»: windows-pr.js pasa al registro de la CI sólo esos renglones
      // y, igual, los borrados de su limpieza que necesitaron más de un intento
      const casas = [...LAB.casasSeguidas(casa.tmp, e.ruta), ...(LIMPIEZA ? LIMPIEZA.notes(registroDeLimpieza(casa.tmp)) : [])].map((renglon) => `     ℹ ${renglon}`);
      // el corte de los que seguían vivos queda a la vista: en la salida de la suite y en el renglón CORTE-DE-FONDO
      if (espera && espera.cortados.length) {
        salida += `\n${dijoEspera.trim()}\n`;
        cortesDeFondo[e.ruta] = espera.cortados.length;
      }
      enCurso.delete(p);
      avisarGuardian('-', p.pid);
      vivos--;
      try { fs.rmSync(casa.home, { recursive: true, force: true }); } catch (_) { /* se borra entera al final igual */ }
      // Lo que dejó en su carpeta temporal: roja si deja algo que la línea de base no perdona. La cortada por el tope ya
      // tiene su veredicto: lo que dejó se dice y no se juzga.
      const queda = LAB.juzgarLoQueQueda(casa.tmp, e.ruta, BASE_QUEDA.suites);
      if (queda.dejo && !agotado) dejaron[e.ruta] = queda.dejo;
      if (queda.noBorrada) console.log(`⚠️  no pude borrar la carpeta temporal de ${e.ruta} (${casa.tmp}): ${queda.noBorrada} — no cuenta como limpia; el resultado de la suite no cambia`);
      const dejo = queda.rojo && !agotado ? LAB.detalleDeLoQueDejo(queda) : null;
      // la salida entera para quien juzga, con los motivos que no están en ella como un caso más
      // (los motivos de después, no medida y pendientes, se suman con `extra`: el nombre del caso es fijo y el detalle va abajo)
      const entera = (extra = '') => salida + (agotado ? `\n❌ cortada por tiempo: pasó su tope de ${seg(TOPE_MS)}\n` : '')
        + (retenida !== null && !agotado ? '\n❌ terminó y su salida quedó abierta\n' : '') + (dejo ? LAB.casoDeLoQueDejo(queda) : '') + extra;
      if (agotado && queda.dejo) console.log(`   ${e.ruta} cortada por el tope: dejó ${queda.dejo} entradas, no se juzgan`);
      if (dirCobertura) medirCobertura(dirCobertura);
      const b = path.basename(e.ruta);
      tiempos.push({ s: e.ruta, ms: msSuite, exit: agotado ? 124 : (code === null ? 124 : code) });
      // lo que la suite dice de sus pruebas (ver la cabecera): sólo las de node dejan un resumen que se lee
      const lectura = esNode ? resumenNode(salida) : null;
      if (lectura && !lectura.ilegible) {
        // una suite repetida (la máquina saturada) cuenta una vez: vale la segunda lectura
        const i = medidas.findIndex((x) => x.s === e.ruta);
        if (i >= 0) medidas[i] = { s: e.ruta, ...lectura }; else medidas.push({ s: e.ruta, ...lectura });
      }
      const ultima = (salida.trim().split('\n').pop() || '').trim();
      // en la CI un 77 sigue rojo, como antes de contar las no medidas: la CI trae lo que la suite necesita
      let noMedida = !agotado && ((code === 77 && !CI_DECLARADA) || (code === 0 && /^⏭ .*: NO MEDIDO/.test(ultima)));
      let porQueNoMedida = noMedida ? `${code === 77 ? 'salió 77' : 'salió 0 con la marca de no medida'} (${Array.from(ultima).slice(0, 200).join('') || 'sin motivo'})` : '';
      // una suite que no ejecutó ninguna porque cada salto dice «NO MEDIDO — <motivo>» (la copia pública sin los pipelines
      // del equipo, una herramienta que falta) declaró que no midió: es NO MEDIDA, ni verde ni rojo
      if (!noMedida && code === 0 && !agotado && lectura && !lectura.ilegible && lectura.ejecutadas === 0 && lectura.salteadas > 0) {
        const nm = saltosNoMedidos(salida);
        if (nm.length >= lectura.salteadas) { noMedida = true; porQueNoMedida = `sus ${lectura.salteadas} pruebas se saltean como no medidas (${Array.from(nm[0]).slice(0, 200).join('')})`; }
      }
      // una que no midió, o que salió sin ejecutar ninguna prueba, no corrió nada: no dejar nada no prueba que dejó de dejarlo
      const noCorrioNada = noMedida || Boolean(lectura && !lectura.ilegible && lectura.ejecutadas === 0);
      if (queda.pideSalir && !agotado && !noCorrioNada) console.log(`   ${e.ruta} ya no deja nada en su carpeta temporal: sacala de scripts/tests/fixtures/leftover-tmp-baseline.json (la lista sólo baja)`);
      let sinVerde = code === 77 && !agotado && CI_DECLARADA ? 'salió 77 (no medida), y en la CI eso es rojo: la CI trae lo que la suite necesita' : null;
      let declarada = false;
      if (code === 0 && !agotado && !noMedida) {
        if (lectura && lectura.ilegible) sinVerde = `${lectura.ilegible}: no la doy por verde`;
        else if (!lectura && conNodeTest) sinVerde = 'usa node:test y no dejó su resumen («ℹ tests N»): no la doy por verde';
        else if (lectura && lectura.ejecutadas === 0) {
          if (ESCRIBIR_BASE || (BASE && BASE.sin_ejecutar.has(e.ruta))) declarada = true;
          else sinVerde = `no ejecutó ninguna prueba (${lectura.tests} en su resumen, ${lectura.salteadas} salteadas)`;
        }
      }
      const cargaAlTerminar = agotado || code === 0 || noMedida || e.reintento ? null : saturada();
      const pend = code === 0 && !agotado && !noMedida && esNode ? pendientesNode(salida) : { n: 0, casos: [] };
      const sinMedir = pend.casos.filter(noMidio);
      // en la CI, un pendiente que no pude leer (otro formato del informe) tampoco pasa callado: puede ser un «no medido»
      if (pend.n > pend.casos.length) sinMedir.push({ caso: `${pend.n - pend.casos.length} caso(s) pendiente(s)`, motivo: 'no medido: no pude leer su renglón en la salida de la suite' });
      // la línea de base sólo lleva lo que se midió: una no medida no se compara ni se escribe, y una roja no se escribe
      const medida = medidas.find((x) => x.s === e.ruta);
      if (noMedida && medida) medidas.splice(medidas.indexOf(medida), 1);
      if (noMedida && !dejo) {
        noMedidas.push(e.ruta);
        const l = `⏭ ${b} — NO MEDIDA: ${porQueNoMedida}`;
        console.log(l);
        avance(l);
      } else if (code === 0 && !agotado && CI_DECLARADA && sinMedir.length) {
        const primero = `${recorte(sinMedir[0].caso, 200)} # ${recorte(sinMedir[0].motivo, 200)}`;
        const ademas = dejo ? `; además ${dejo}` : '';
        rojas.push(`${e.ruta} (en la CI, ${sinMedir.length} caso(s) pendiente(s) que no midieron${ademas}) — ${primero}`);
        anotarRoja(e, entera(`\n❌ casos pendientes que no midieron en la CI\n${sinMedir.map((c) => `     ${recorte(c.caso, 200)} # ${recorte(c.motivo, 200)}`).join('\n')}\n`));
        console.log(`❌ ${b} — salió 0, pero en la CI ${sinMedir.length} caso(s) pendiente(s) dicen que no midieron${ademas} (${seg(Date.now() - t0)}):\n${sinMedir.slice(0, 10).map((c) => `       ${recorte(c.caso, 200)} # ${recorte(c.motivo, 200)}`).join('\n')}`);
        avance(`❌ ${b} — en la CI, ${sinMedir.length} caso(s) que no midieron${ademas}`);
      } else if (dejo && !sinVerde && (code === 0 || noMedida)) {
        // también la que no midió o no ejecutó ninguna: lo que dejó está a la vista
        const tambien = noMedida ? `; además no medida: ${porQueNoMedida}` : '';
        rojas.push(`${e.ruta} (${dejo}${tambien})`);
        anotarRoja(e, entera(noMedida ? `\n❌ no midió\n     ${porQueNoMedida}\n` : ''));
        console.log(`❌ ${b} — ${dejo}${tambien} (${seg(Date.now() - t0)})`);
        avance(`❌ ${b} — ${dejo}${tambien}`);
      } else if (declarada) {
        if (medida) medida.ok = true;
        sinEjecutar.push(e.ruta);
        const l = `⏭ ${b} — no ejecutó ninguna prueba en ${PLATAFORMA}, ${ESCRIBIR_BASE ? 'y la anoto en' : 'como lo declara'} su línea de base (${BASE_NOMBRE}): no cuenta como verde`;
        console.log(l);
        avance(l);
      } else if (code === 0 && !agotado && !sinVerde) {
        if (medida) medida.ok = true;
        verdes++;
        const conCuantos = pend.n ? ` — ${pend.n} caso(s) pendiente(s), no medidos` : '';
        if (pend.n) conPendientes.push({ ruta: e.ruta, n: pend.n, casos: pend.casos });
        // lo que midió, debajo: con sangría, para que quien lee el registro (windows-pr.js) lo tome como de esta suite
        const dichas = esNode ? medidasNode(salida) : [];
        const medidasTxt = dichas.slice(0, MEDIDAS_MAX).map((d) => `\n     ℹ ${d}`).join('')
          + (dichas.length > MEDIDAS_MAX ? `\n     ℹ … y ${dichas.length - MEDIDAS_MAX} renglón(es) más de lo que midió` : '');
        console.log(`✅ ${b} (${seg(Date.now() - t0)})${e.reintento ? ' — al repetirla' : ''}${conCuantos}${medidasTxt}`);
        avance(`✅ ${b} (${seg(Date.now() - t0)})${e.reintento ? ' — al repetirla' : ''}${conCuantos}`);
      } else if (cargaAlTerminar !== null) {
        // roja con la máquina saturada: se repite una vez al final; un rojo de verdad falla las dos veces
        repetir.push({ ...e, reintento: true });
        console.log(`🔁 ${b} — salió roja (${retenida !== null ? 'salida retenida' : `exit ${code}`}) con la máquina saturada (carga ${cargaAlTerminar} en ${MAQUINA.nucleos} núcleos): la repito al final`);
      } else if (agotado && cargaAlCortar !== null && !e.reintento) {
        // la repetida ya salió roja una vez: si vuelve a vencer el tope, es roja
        noMedidas.push(e.ruta);
        const l = `⏭ ${b} — pasó el tope de ${seg(TOPE_MS)} con la máquina saturada (carga ${cargaAlCortar} en ${MAQUINA.nucleos} núcleos): NO MEDIDA, la mide la CI`;
        console.log(l);
        avance(l);
      } else {
        const motivo = (agotado ? `se agotó el tope de ${seg(TOPE_MS)}${retenida ? `; seguían vivos: ${retenida}` : ''}`
          : retenida !== null ? `terminó (exit ${salioCon}) pero ${seg(GRACIA_MS)} después su salida seguía abierta; la retenían: ${retenida}`
            : sinVerde || `exit ${code}`) + (dejo ? `; además ${dejo}` : '');
        // Los renglones de falla de la suite (los de sus casos rojos), además de la cola: en una suite de mil casos, las
        // últimas ocho líneas son casos verdes y el conteo, y el registro de la CI decía sólo «exit 1» (T-954). Las
        // marcas: ❌ y «MAL  —» de las suites de bash, ✖ y ✗ de las de node, «not ok» de TAP (sin los # TODO ni # SKIP).
        // El conteo final de las de bash («❌ suite: 1 fallo(s)») queda último: el primer renglón es un caso.
        const renglones = salida.trim().split('\n');
        const corte = (l, n) => Array.from(l.slice(0, 2 * n)).slice(0, n).join('');
        const fallas = [...new Set(renglones.map((l) => l.trim()).filter((l) => /^(❌|✖|✗|MAL\s+—|not ok\b)/.test(l)
          && !/^✖ failing tests:?$/.test(l) && !/^not ok\b.*#\s*(TODO|SKIP)\b/i.test(l)))];
        const motivos = motivosNode(renglones);
        // al resumen final, la primera falla y, si es de node, su error: el motivo se lee sin abrir el bloque
        const deLaPrimera = fallas.length ? (motivos.get(fallas[0]) || []).filter((m) => !/^en /.test(m)) : [];
        // «AssertionError [ERR_ASSERTION]:» o «Expected values to be strictly equal:» solos no dicen nada: va el que sigue
        const errorPrimera = /:$/.test(deLaPrimera[0] || '') ? deLaPrimera.slice(0, 2).join(' ') : deLaPrimera[0];
        const primera = fallas.length ? ` — ${corte(fallas[0], 200)}${errorPrimera ? ` — ${corte(errorPrimera, 200)}` : ''}` : '';
        rojas.push(`${e.ruta} (${motivo})${primera}`);
        anotarRoja(e, entera());
        const cola8 = renglones.slice(-8).map((l) => `     ${l}`).join('\n');
        const conMotivo = (l) => [`       ${corte(l, 300)}`, ...(motivos.get(l) || []).map((m) => `         ${corte(m, 300)}`)].join('\n');
        // los casos, todos: con su motivo los diez primeros, y del once en adelante sólo su nombre
        const bloqueFallas = fallas.length
          ? `     lo que falló (${fallas.length}${fallas.length > 10 ? '; el motivo, de los primeros 10' : ''}):\n${fallas.map((l, at) => (at < 10 ? conMotivo(l) : `       ${corte(l, 300)}`)).join('\n')}\n     el final de su salida:\n`
          : '';
        // pegados a su renglón: windows-pr.js corta el bloque en la primera línea vacía de la salida
        const deCasas = casas.splice(0).map((renglon) => `${renglon}\n`).join('');
        console.log(`❌ ${b} — ${motivo} (${seg(Date.now() - t0)})\n${deCasas}${bloqueFallas}${cola8}`);
        avance(`❌ ${b} — ${motivo} (${seg(Date.now() - t0)})${primera}`);
        // En la CI pública, la salida ENTERA de la suite roja queda como un .log más en la carpeta que el último paso del
        // workflow imprime cuando algo sale rojo: con las últimas ocho líneas, el caso que falló quedaba afuera (las dos
        // suites del instalador que fallan de a ratos, 2026-10-13, no se pudieron diagnosticar por eso).
        if (process.env.TYCON_PUBLIC_CI_OUT) {
          try { fs.writeFileSync(path.join(process.env.TYCON_PUBLIC_CI_OUT, `portable-${b}.log`), salida); } catch (err) { console.log(`     (no pude guardar su salida completa: ${err.code || err.message})`); }
        }
      }
      for (const renglon of casas) console.log(renglon);
      siguiente();
    });
  }
  // la cola vacía y ninguna viva: primero las que se repiten, y después el final. Se mira acá y no al cerrar cada suite:
  // si las últimas (o todas) salieron no medidas, no se lanzó ninguna que cierre, y la corrida terminaba en 0 sin resumen
  if (vivos || cola.length) return;
  if (repetir.length) { cola.push(...repetir.splice(0)); siguiente(); return; }
  fin();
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
/**
 * Las salteadas de la plataforma (ver la cabecera): las publica y, con línea de base, devuelve las suites que sumaron
 * saltos («ruta: antes → ahora»). Con --write-skips-baseline escribe lo medido en la línea de base en vez de comparar.
 */
function salteadasDeLaPlataforma() {
  const total = medidas.reduce((a, m) => a + m.salteadas, 0);
  const conSaltos = medidas.filter((m) => m.salteadas > 0).sort((a, b) => (a.s < b.s ? -1 : 1));
  console.log(`suites-portables: salteadas en ${PLATAFORMA}: ${total} prueba(s) en ${conSaltos.length} suite(s), de ${medidas.length} con resumen de node:test`);
  if (conSaltos.length) console.log(`suites-portables: salteadas por suite en ${PLATAFORMA}: ${JSON.stringify(Object.fromEntries(conSaltos.map((m) => [m.s, m.salteadas])))}`);
  console.log(`suites-portables: pruebas por suite (total/ejecutadas): ${JSON.stringify(Object.fromEntries(medidas.map((m) => [m.s, `${m.tests}/${m.ejecutadas}`])))}`);
  if (sinEjecutar.length) console.log(`suites-portables: sin ejecutar ninguna en ${PLATAFORMA}: ${JSON.stringify(sinEjecutar.slice().sort())}`);
  if (BASE_PROBLEMA) return [];
  if (ESCRIBIR_BASE) {
    const doc = BASE_DOC && typeof BASE_DOC === 'object' ? BASE_DOC : {};
    if (!doc.__doc) doc.__doc = 'La línea de base de las pruebas salteadas de las suites portables, por plataforma: la lee y la escribe scripts/tests/portable-suites.test.sh (cabecera).';
    doc.plataformas = doc.plataformas || {};
    const antes = BASE || { salteadas: {}, sin_ejecutar: new Set() };
    const s = { ...(antes.salteadas || {}) };
    const se = new Set(antes.sin_ejecutar);
    // sólo las que dieron verde o se declararon sin ejecutar: una roja no fija su número
    const escritas = medidas.filter((m) => m.ok);
    for (const m of escritas) {
      if (m.salteadas > 0) s[m.s] = m.salteadas; else delete s[m.s];
      if (m.ejecutadas === 0) se.add(m.s); else se.delete(m.s);
    }
    doc.plataformas[PLATAFORMA] = { salteadas: Object.fromEntries(Object.keys(s).sort().map((k) => [k, s[k]])), sin_ejecutar: [...se].sort() };
    try {
      fs.writeFileSync(BASE_ARCHIVO, `${JSON.stringify(doc, null, 2)}\n`);
      console.log(`suites-portables: escribí en ${BASE_NOMBRE} la línea de base de ${PLATAFORMA} con las ${escritas.length} suite(s) medidas (--write-skips-baseline)`);
    } catch (e) { BASE_PROBLEMA = `no pude escribirla (${e.code || e.message})`; }
    return [];
  }
  if (!BASE || !BASE.salteadas) {
    console.log(`suites-portables: ${BASE_NOMBRE} no tiene línea de base de salteadas de ${PLATAFORMA}: publico las salteadas y no comparo (--write-skips-baseline la arma)`);
    return [];
  }
  const bajaron = medidas.filter((m) => m.salteadas < (BASE.salteadas[m.s] || 0));
  if (bajaron.length) console.log(`suites-portables: bajaron las salteadas de ${bajaron.length} suite(s) en ${PLATAFORMA} (${bajaron.map((m) => `${m.s}: ${BASE.salteadas[m.s]} → ${m.salteadas}`).join(', ')}): su línea de base se puede bajar`);
  return medidas.filter((m) => m.salteadas > (BASE.salteadas[m.s] || 0)).map((m) => `${m.s}: ${BASE.salteadas[m.s] || 0} → ${m.salteadas}`);
}
function fin() {
  anotarTiempos();
  console.log(`LEFTOVER-TMP ${JSON.stringify(dejaron)}`);
  if (Object.keys(cortesDeFondo).length) console.log(`BACKGROUND-CUT ${JSON.stringify(cortesDeFondo)}`);
  escribirCobertura();
  const corridas = verdes + rojas.length;
  console.log(`\nsuites-portables: ${corridas} corridas · ${verdes} verdes${conPendientes.length ? ` (${conPendientes.length} con casos pendientes)` : ''} · ${rojas.length} rojas · ${noMedidas.length} no medidas · ${seg(Date.now() - inicio)} con ${POOL} a la vez${esperas.veces ? ` · esperó ${esperas.veces} vez/veces (${seg(esperas.ms)}) por la carga` : ''}${sinEjecutar.length ? ` · ${sinEjecutar.length} sin ejecutar ninguna (declaradas en la línea de base)` : ''}`);
  // las verdes con casos pendientes, nombradas: node:test los cuenta como pasados, y lo que no se midió no es verde
  if (conPendientes.length) {
    console.log('⏳ verdes con casos pendientes (no los midieron; en la CI, uno que dice «no medido» es rojo):');
    for (const p of conPendientes) console.log(`   · ${p.ruta}: ${p.n} pendiente(s)${p.casos.length ? ` — ${p.casos.slice(0, 3).map((c) => `${recorte(c.caso, 120)} # ${recorte(c.motivo, 120)}`).join(' · ')}` : ''}`);
  }
  const subieron = salteadasDeLaPlataforma();
  if (rojas.length) {
    console.log('❌ portables que en una HOME vacía y sin herramientas NO dieron verde — se corrige su `requiere` en suites.json (o la suite, si depende del HOME de quien la corre), nunca esta prueba:');
    for (const r of rojas) console.log(`   · ${r}`);
  }
  if (sinCarpeta.length) console.log(`❌ suites-portables: ${sinCarpeta.length} sin su carpeta temporal, no corrieron: no medido no es verde — ${sinCarpeta.slice(0, 20).join(', ')}${sinCarpeta.length > 20 ? ' …' : ''}`);
  if (corridas && (rojas.length || sinCarpeta.length)) process.exit(1);
  if (!corridas) { console.log('❌ suites-portables: no se corrió ninguna (todas NO MEDIDAS): cero no es verde'); process.exit(1); }
  if (BASE_PROBLEMA) { console.log(`❌ suites-portables: la línea de base de salteadas (${BASE_NOMBRE}) ${BASE_PROBLEMA}: sin ella no sé si subieron, y eso no es verde`); process.exit(1); }
  if (subieron.length) {
    console.log(`❌ suites-portables: subieron las salteadas en ${PLATAFORMA} y el pedido no tocó su línea de base (${BASE_NOMBRE}). Si el salto es a propósito, se sube ahí su número; si no, la suite dejó de medir algo:`);
    for (const s of subieron) console.log(`   · ${s}`);
    process.exit(1);
  }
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
