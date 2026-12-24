#!/usr/bin/env bash
# run-base-controls.sh — la revisión de un pedido corre los controles de la BASE sobre lo que trae el pedido.
# Casos: scripts/tests/base-controls.test.sh
#
# POR QUÉ EXISTE: la revisión de un pedido corría los controles tal como venían en el propio pedido. Un pedido que vaciaba
# el pre-commit, borraba el guion de un control, sumaba su excepción a una lista o bajaba un modo de `block` a `warn` se
# salteaba el control que lo tenía que frenar. Acá el control y su regla salen de la base (la punta de la rama destino; en
# la cola de merge, la base del grupo) y el contenido, del pedido mezclado con la base, como lo mide la cola: si lo
# revisado no trae la base (un merge que GitHub armó con un main viejo, o una rama atrasada), la mezcla se arma acá, y si
# choca es rojo. Así un renombre de main no frena a un pedido atrasado, y lo que main endureció lo alcanza igual. Si el
# pedido y main cambian la misma regla, no se ofrece la firma: lo firmado sería lo de la rama, y lo medido, la mezcla.
# Límite: la mezcla usa los atributos de fusión del checkout, así que un `merge=union` que declara el pedido puede volver
# limpia una mezcla que en GitHub choca.
#
# CÓMO: un COMMIT ARMADO. El árbol de la punta del pedido con cada archivo de regla del inventario
# (scripts/ci/controls-from-base.json) en su versión de la base, en el disco y en el índice (hay controles que leen su
# regla del índice), y como padre el ancestro común armado igual. Los controles de la base corren sobre él: el pre-commit
# en modo índice, como al commitear, y los demás pasos del inventario en modo rango o sobre el árbol. La pasada del
# pedido (los mismos pasos sobre la punta tal cual, con sus propios guiones) corre ADEMÁS, nunca en su lugar: un control
# nuevo del pedido también frena. Los archivos de regla son: el pre-commit, el inventario, cada guion de control, el
# código que corre cada guion (lo que carga con `require` o con `path.join(__dirname, …)`, lo que lanza como proceso
# hijo, las bibliotecas de las skills que nombra) y las listas, modos y umbrales que el inventario nombra.
#
# EL CAMBIO DE CONTROL. Si el pedido cambia archivos de regla (o un workflow del inventario):
#   · la base y el pedido pasan → entra (endurecer un control no pide trámite);
#   · la base frena y el pedido pasa → es un AFLOJAMIENTO: rojo, salvo la constancia del dueño en uno de los archivos de
#     constancias del inventario, anclada al hash del cambio (ruta y blob de cada archivo cambiado). Con la constancia, la
#     pasada se repite con lo aprobado en su versión del pedido y lo demás de la base, y tiene que dar verde: una
#     constancia no tapa un rojo que viene de otra regla. La firma `approve` la da el dueño: desde una sesión, con su «Sí»
#     en la ventana de permiso; con `--terminal`, en una terminal de verdad, como `marker.js runtime-waiver`. El rojo
#     imprime el comando exacto;
#   · con dos o más archivos de regla cambiados, una pasada más por cada lista cambiada que la base tiene: sólo ésa en
#     su versión de la base y lo demás del pedido, hasta el primer rojo. Así se ve la lista que afloja lo que trae otro
#     archivo de regla del mismo pedido (algo nuevo del código de un control o de otra lista), que la pasada de la base
#     no ve porque los vuelve a los dos. Límites conocidos: una excepción escrita en el código mismo de un control no se
#     separa así (el código se vuelve entero, no de a un archivo); y sacar una excepción de la lista junto con el código
#     que ya no la necesita puede frenar y pedir la constancia;
#   · una lista de interruptores con «sign_on_change: "turns-off"» (la de las variables) pide la constancia sólo si
#     cambia una entrada que apaga un control: se suma, cambia, pasa de configuración a «apaga» o se saca una que apagaba;
#   · borrar una regla o un workflow que la base tiene es un aflojamiento;
#   · borrar o cambiar una constancia del dueño que el ancestro tiene (un archivo de una carpeta de constancias, o un
#     renglón de un registro .jsonl) pide la constancia del dueño, como una regla con «sign_on_change»: se compara lo que
#     guarda git, así que mudarla tal cual no cuenta y sumar renglones al final tampoco;
#   · un pedido de una copia ajena del repo (un fork; la CI lo marca con TYCON_FROM_FORK=true) que trae constancias
#     nuevas → rojo: se escribieron en la máquina de otra persona y no hay llave que diga quién las aprobó. Sólo valen las
#     que ya están en la base; la firma del dueño va por una rama del repo, con los commits del pedido;
#   · lo sensible del freno local (scripts/lib/sensitive-paths.json de la base: lo que el ok de guardar por delegación no
#     cubre) pide la constancia del dueño en cada cambio, como una regla con «sign_on_change», sin ser regla: no cambia
#     lo que corren las pasadas. Cuenta lo que cambia entre el ancestro y lo medido, sin renombres; por la ruta, por el
#     destino de un enlace, un submódulo, o un archivo que carga uno de firmas o de avisos. Una base sin la lista no
#     aplica, y lo dice;
#   · el pedido que DECLARA un cambio de control (un renglón `Cambia-control: …` en uno de sus commits, el que la sesión
#     escribe para el cuadro de la firma), con «declared_control_change» del inventario de la base en «block», pide la
#     constancia del dueño para todo lo que cambia, aunque la base y el pedido pasen: anunció una constancia, y no entra
#     sin ella, tampoco por la cola (T-575: el #2366 se encoló con la CI en verde y entró antes de que llegara). En
#     «shadow» anota lo que habría frenado y deja pasar, también vencida: decide quien nombra la regla. Sin la clave no
#     aplica. Lo que trajo main no cuenta; declarar sin cambiar ningún archivo de control avisa y no frena;
#   · «control_change_paused_until» del inventario de la base (una hora UTC) apaga la exigencia de la constancia hasta
#     esa hora: cada ejecución lo imprime, lo aprobado se mide igual que con una constancia, y después vuelve sola. No
#     cubre al pedido que la alarga, ni al que le deja la aprobación a la plataforma o saca algo que la base cuida;
#   · «control_change_approval»: "platform" del inventario de la base deja la aprobación a la plataforma (el dueño del
#     código, por el CODEOWNERS que escribe `code-owners`): lo mismo que la pausa, sin hora. La constancia no se pide, lo
#     aprobado se mide igual y cada cambio queda listado;
#   · el pedido frena → rojo, como siempre.
# Cada cambio queda listado archivo por archivo: lo que se suma (+), lo que se saca (-) y lo que cambia (~).
#
# LA ALARMA A POSTERIORI. Lo que entró a la base mientras el pedido estaba abierto: desde donde el pedido salió de la
# base hasta la base (con un commit revisado que es un merge, como el de GitHub, el pedido es su segundo padre), o
# --alarm-range. Un workflow del inventario que cambió en ese tramo sin constancia del dueño para su versión final AVISA,
# y las sumas a los archivos de regla se cuentan. Avisa, no frena: ya está en la base.
#
# USO:
#   bash scripts/ci/run-base-controls.sh run --root <pedido> --base <rev> --range <base>...<punta> [--out <dir>]
#        [--alarm-range <a>..<b>] [--approvals-out <ruta>]
#   bash scripts/ci/run-base-controls.sh check-inventory --root <dir> [--ref <rev>]
#   bash scripts/ci/run-base-controls.sh pending --root <pedido> --base <rev> --range <base>...<punta> [--approvals-out <ruta>]
#        (si el pedido toca un gancho con casos en el banco de la base, avisa que el banco puede pedir otra firma sobre
#        los archivos del pedido que el dueño todavía no firmó y da también ese comando: scripts/ci/bench-against-base.js)
#   bash scripts/ci/run-base-controls.sh approval-state --root <dir> --base <rev> --range <base>...<punta>
#        (¿le falta a esa punta la constancia del dueño? en JSON, con la cuenta de `run`: se lo preguntan el re-encolado de
#        fondo y «¿listo para encolar?», por scripts/lib/ready-to-queue.js)
#   bash scripts/ci/run-base-controls.sh approve --root <dir> [--base <rev>] --entries '<json>' [--out <ruta>] [--terminal]
#   bash scripts/ci/run-base-controls.sh approve --root <dir> --file <ruta> --rev <commit> [--out <ruta>] [--terminal]
#   bash scripts/ci/run-base-controls.sh approve --root <dir> --base <rev> --range <base>...<punta> --expect <huella> [--out <ruta>] [--terminal]
#   En Windows, desde una pestaña, `approve` entra por node: run-base-controls-window.js, al lado de este guion, con los
#   mismos argumentos (`pending` da ese comando). Con --terminal va con bash, también en Windows.
#        (la lista la arma el guion desde el pedido, como `pending`, y la huella es la que `pending` imprime: el comando no
#        nombra ningún archivo, y así lo firma también el click cuando la lista nombra la puerta de producción)
#   bash scripts/ci/run-base-controls.sh entries --root <dir> --base <rev> --range <base>...<punta> --expect <huella>   (esa lista, en JSON)
#   bash scripts/ci/run-base-controls.sh removed-approvals --root <dir> --ref <rev> (--from <commit> | --since <fecha>) [--until <fecha>]
#        (la cuenta de la noche: las constancias que salieron de <rev>, con y sin la firma del dueño; la llama
#        scripts/ci/approvals-removed.js)
#   bash scripts/ci/run-base-controls.sh classify --root <dir> --base <rev> --entries '<json>'   (la clase de la firma, en JSON)
#   bash scripts/ci/run-base-controls.sh unnamed --hook <copia> --harness <arnés> [--public-hook <archivo>]
#        (los controles del inventario del arnés que su gancho público llama y la copia propia del pre-commit de otro
#        repo no; la copia los corre con el gancho público y TYCON_CHECKS_ONLY. Uno que el arnés no trae sale 1)
#   bash scripts/ci/run-base-controls.sh sensitive --root <dir> --ref <rev> --files-from <archivo>
#        (de las rutas del archivo, las sensibles en <rev> con su motivo, en JSON: la prueba de paridad con save-ok.js)
#   bash scripts/ci/run-base-controls.sh code-owners --root <dir> [--ref <rev>] [--check <archivo>]
#        (el CODEOWNERS de los controles de <rev>, o del árbol de trabajo sin --ref; con --check sale 1 si no cuadra)
#
# LA FIRMA CUBRE LOS ARCHIVOS, NO LA PUNTA (T-1025). Una constancia del dueño que agregó el pedido cubre cada archivo que
# firmó mientras su blob siga igual: traer main o un commit que no toca lo firmado no la vence, y cambiar un archivo firmado
# pide la firma de ése solo (`pending` y `approve --range` piden lo que falta). Una firma por ficha: `approve` anota en la
# constancia la ficha que declara el pedido («Ficha: T-n» o «Cierra: T-n» en uno de sus commits; si declara una sola), y
# esa constancia, copiada tal cual a la rama de otro pedido de la misma ficha, lo cubre si el pedido cambia los mismos
# archivos (lo que trae con el mismo contenido queda firmado; lo demás pide su firma). En un pedido de otra ficha no cubre
# de a un archivo. Una constancia cubre de a un archivo sólo si todo lo que firmó sigue cambiado en el pedido. Lo que
# decide si un archivo pide la firma no cambia.
#
# LA REFIRMA TRAS TRAER MAIN. Traer main a un pedido con un cambio de control firmado cambia el blob de lo firmado y pide
# firmar otra vez. Si `scripts/lib/refresh-after-main.js` comprueba que es sólo eso (`approve --base`), el guion la escribe
# sin pedir firma, con `clase: refresh-after-main`. En la CI, la refirma vale sólo si el clasificador de la BASE la comprueba.
#
# SALIDAS: 0 verde · 1 rojo (o `approve` sin la firma) · 2 uso (o `approve --terminal` sin terminal) · 9 no pude correr (la última línea dice por qué). «No pude
# correr» nunca cae a los controles del pedido: eso es el hueco que esto cierra.
#
# LOS LÍMITES (guides/harness-pieces.md §scripts/ci/run-base-controls.sh): el propio workflow corre del pedido
# (GitHub y Azure corren el del pedido), así que un pedido que deja de llamar a este guion no corre nada de la base: lo
# frena el control de los workflows mientras todavía lo llame, y la alarma lo dice en el pedido siguiente. Las pruebas
# (suites, banco) son del código del pedido. Y el contenido de un archivo de regla cambiado lo juzga sólo la pasada del
# pedido: la de la base lo ve en su versión de la base.
set -uo pipefail
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_COMMON_DIR GIT_PREFIX GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
STDIN_INTERACTIVE=0
[ -t 0 ] && STDIN_INTERACTIVE=1
command -v node >/dev/null 2>&1 || { echo "no pude correr: no encuentro node en el PATH"; exit 9; }
command -v git >/dev/null 2>&1 || { echo "no pude correr: no encuentro git en el PATH"; exit 9; }
# la carpeta de este guion, para cargar la ventana de permiso de su mismo árbol (la pone siempre este guion)
# en el bash de Git, como la lee node (`C:/Users/…`): con un espacio en la carpeta el bash no le convierte `/c/…` a
# node, y el comando impreso y lo que el programa carga de su carpeta no se encontraban. La convierte `cygpath -m` desde
# la ruta por la que se llamó al guion: `pwd -W` resuelve el enlace de la instalación y nombraba su destino. En Mac y
# Linux, `pwd`
script_dir() {
  cd "$(dirname "${BASH_SOURCE[0]}")" || return 1
  # tolera: un bash de Git sin cygpath sigue con `pwd -W`, que es lo que hacía antes
  case "$(uname -s)" in MINGW*|MSYS*) cygpath -m "$(pwd)" 2> /dev/null || pwd -W ;; *) pwd ;; esac
}
SELF_DIR="$(script_dir)" || { echo "no pude correr: no encuentro la carpeta del guion"; exit 9; }
# El programa de node va entre `: <<'JS'` y el renglón «JS», y se le pasa por la entrada leído de este archivo, sin here
# document: el bash 3.2 de macOS escribe el temporal de uno en /var/tmp, /tmp o la carpeta actual, y dentro de un encierro
# que no lo deja (la corrida aislada, con la ventana de permiso clasificando una firma desde otra carpeta) no arrancaba.
# Ese `: <<'JS'` no corre nunca (el exec reemplaza a bash antes): guarda el programa como texto para `bash -n` y es la
# marca por la que lo lee la ventana de Windows (run-base-controls-window.js). Se lee una vez antes de lanzarlo, y sin él
# no corre nada: un programa vacío saldría 0. Va todo en un solo grupo: bash lo lee entero antes de correrlo, así sed no
# se come lo que a bash le falta leer cuando el guion le llega por una tubería (`bash <(git show …)`), que terminaba en 0
# sin correr nada.
{
  PROGRAMA="$(sed -e '1,/^: [<][<].JS.$/d' -e '/^JS$/,$d' "${BASH_SOURCE[0]:-}")" || PROGRAMA=""
  [ -n "${PROGRAMA}" ] || { echo "no pude correr: no pude leer el programa de node de ${BASH_SOURCE[0]:-la entrada}"; exit 9; }
  BASE_CONTROLS_STDIN_INTERACTIVE="${STDIN_INTERACTIVE}" BASE_CONTROLS_SELF_DIR="${SELF_DIR}" exec node - "$@" < <(printf '%s\n' "${PROGRAMA}")
  echo "no pude correr: no pude lanzar node"; exit 9
}
: <<'JS'
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const INVENTORY = 'scripts/ci/controls-from-base.json';
// la lista de lo sensible del freno local (la leen también scripts/lib/signatures.js y save-ok.js): se lee de la base
const SENSITIVE_LIST = 'scripts/lib/sensitive-paths.json';
const NOT_RUN = 9;
const SELF = 'scripts/ci/run-base-controls.sh';
const CODE = /\.(c?js|mjs|sh)$/;
// en la ventana nueva de Windows los argumentos llegan por el ambiente: la consola no deja pasar las comillas del JSON.
// Sólo para `approve` en Windows, y se borran al leerlos: un ambiente heredado no cambia los de otro comando
const enLaVentana = process.env.TYCON_WAIVER_IN_WINDOW === '1' && !!process.env.BASE_CONTROLS_WINDOW_ARGS
  && process.argv[2] === 'approve' && (process.platform === 'win32' || process.env.TYCON_WAIVER_PLATFORM === 'win32');
const [cmd, ...rest] = enLaVentana ? JSON.parse(process.env.BASE_CONTROLS_WINDOW_ARGS) : process.argv.slice(2);
delete process.env.BASE_CONTROLS_WINDOW_ARGS;

function usage(code) {
  console.error('uso: bash scripts/ci/run-base-controls.sh run|pending|approval-state --root <pedido> --base <rev> --range <base>...<punta> · check-inventory --root <dir> [--ref <rev>] · approve --root <dir> [--base <rev>] --entries <json> | --file <ruta> --rev <commit> | --base <rev> --range <base>...<punta> --expect <huella> · entries --root <dir> --base <rev> --range <base>...<punta> --expect <huella> · classify --root <dir> --base <rev> --entries <json> | --range … --expect <huella> · removed-approvals --root <dir> --ref <rev> (--from <commit> | --since <fecha>) [--until <fecha>] · unnamed --hook <copia> --harness <arnés> [--public-hook <archivo>] · sensitive --root <dir> --ref <rev> --files-from <archivo> · code-owners --root <dir> [--ref <rev>] [--check <archivo>]');
  process.exit(code);
}
// las opciones que son rutas: ninguna empieza con «~»
const PATH_OPTIONS = ['--root', '--out', '--file', '--approvals-out', '--files-from', '--check'];
function opt(name) {
  const i = rest.indexOf(name);
  if (i < 0) return null;
  const v = rest[i + 1];
  if (v === undefined || v.startsWith('--')) { console.error(`run-base-controls: ${name} pide un valor`); usage(2); }
  // una ruta que empieza con «~»: entre comillas la consola no la expande, y escrita en una constancia es una carpeta
  // llamada «~». Dicho con la carpeta que va, no como «no existe»
  if (PATH_OPTIONS.includes(name) && v.startsWith('~')) notRun(`${name} ${v} empieza con «~», que entre comillas no es la carpeta de una cuenta: escribí la ruta absoluta${/^~(?:[\\/]|$)/.test(v) ? ` (${path.join(os.homedir(), v.replace(/^~[\\/]?/, ''))})` : ''}`);
  return v;
}
function notRun(msg) { console.log(`no pude correr: ${msg}`); process.exit(NOT_RUN); }
// antes de leer nada: una ruta con «~» se niega aunque el comando fuera a fallar antes por otra cosa
for (const name of PATH_OPTIONS) { const i = rest.indexOf(name); if (i >= 0 && String(rest[i + 1] || '').startsWith('~')) opt(name); }

// git sin las variables que un hook le pasa a lo que lanza: decide la carpeta
const GIT_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|INDEX_FILE|WORK_TREE|COMMON_DIR|PREFIX|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/.test(k)));
function git(root, args, { input, env, allowFail } = {}) {
  const r = spawnSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', windowsHide: true, input, env: { ...GIT_ENV, ...(env || {}) }, maxBuffer: 512 * 1024 * 1024 });
  if (r.error) throw new Error(`git ${args[0]}: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) throw new Error(`git ${args.join(' ')}: ${(r.stderr || '').trim().split('\n')[0]}`);
  return r;
}
const trimNl = (s) => s.replace(/\n+$/, '');
// Una corrida pregunta muchas veces lo mismo de la base. Con la versión escrita entera (40 caracteres) la respuesta no
// cambia: se recuerda. «No está» (sale 1) se recuerda sólo si ya se sabe que ese commit existe: la corrida crea commits
// (la fusión con main, la refirma) y un commit que todavía no existía puede aparecer. Con un nombre (`main`, `HEAD`) se
// pregunta cada vez. Un error de git no se recuerda. TYCON_GIT_MEMO=0 lo apaga.
const RECUERDO = new Map();
const EXISTEN = new Set();
// la CI marca un pedido que viene de una copia ajena del repo (un fork): `true` o `1`
const deCopiaAjena = /^(true|1)$/.test(String(process.env.TYCON_FROM_FORK || ''));
const fija = (rev) => process.env.TYCON_GIT_MEMO !== '0' && /^[0-9a-f]{40}$/.test(String(rev));
function recordado(root, rev, args, leer) {
  if (!fija(rev)) return leer(git(root, args, { allowFail: true }));
  const k = `${root}\0${args.join('\0')}`;
  if (RECUERDO.has(k)) return RECUERDO.get(k);
  const r = git(root, args, { allowFail: true });
  const v = leer(r);
  if (r.status === 0) { RECUERDO.set(k, v); EXISTEN.add(`${root}\0${rev}`); }
  else if (r.status === 1 && EXISTEN.has(`${root}\0${rev}`)) RECUERDO.set(k, v);
  return v;
}
function resolveCommit(root, rev) {
  return recordado(root, rev, ['rev-parse', '--verify', '-q', `${rev}^{commit}`], (r) => (r.status === 0 ? trimNl(r.stdout) : null));
}
// un blob, por la ruta exacta desde la raíz (`rev:./x` resolvería contra la carpeta de quien llama)
// Con la versión fija, el árbol entero se lee una sola vez (`ls-tree`) y los blobs que hacen falta, de a muchos en un
// `cat-file --batch`: una pregunta por archivo eran más de mil procesos de git por corrida (fila 269), y con la máquina
// cargada el control se colgaba minutos. Una ruta que no tiene la forma simple de `ls-tree` (`a//b`, `a/./b`, una
// barra al final) se sigue preguntando a git, que es quien sabe resolverla. TYCON_GIT_MEMO=0 también apaga esto.
// Los textos se leen por carpeta, no el árbol entero: el árbol armado del privado pasa de 300 MB (fotos del tablero y del
// banco, memoria, evidencias), y leído entero por cada versión que se mira la validación se quedaba sin memoria cerca de
// los 2 GB. El código que recorre un control toca pocas carpetas, y cada una sigue siendo un solo `cat-file`.
const ARBOLES = new Map();
// Los textos se guardan por repo y por blob, no por versión: el mismo blob tiene el mismo texto en todas. La base y la
// punta de un pedido comparten casi todos sus archivos, y la carpeta que ya se leyó en una versión no lanza otro git
// en la otra si no cambió nada. Eran dos lecturas por carpeta en cada lista de una firma, y con la máquina cargada cada
// proceso de git cuenta: el armado de la lista corre dentro del reloj del freno de firmas.
const TEXTOS = new Map();
const textosDe = (root) => { if (!TEXTOS.has(root)) TEXTOS.set(root, new Map()); return TEXTOS.get(root); };
const rutaSimple = (p) => !/\/\/|(^|\/)\.\.?(\/|$)|\/$|\\/.test(p);
const carpetaDe = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
function arbol(root, rev) {
  if (!fija(rev)) return null;
  const k = `${root}\0${rev}`;
  if (ARBOLES.has(k)) return ARBOLES.get(k);
  const r = git(root, ['ls-tree', '-r', '-t', '-z', '--full-tree', rev], { allowFail: true });
  let t = null;
  if (r.status === 0) {
    t = { entradas: new Map(), textos: textosDe(root), porCarpeta: new Map(), leidas: new Set() };
    for (const linea of r.stdout.split('\0')) {
      const m = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/.exec(linea);
      if (!m) continue;
      t.entradas.set(m[4], { tipo: m[2], sha: m[3], modo: m[1] });
      if (m[2] !== 'blob') continue;
      const c = carpetaDe(m[4]);
      if (!t.porCarpeta.has(c)) t.porCarpeta.set(c, []);
      t.porCarpeta.get(c).push(m[3]);
    }
    EXISTEN.add(k);
  }
  ARBOLES.set(k, t);
  return t;
}
/** Los textos de los blobs de una carpeta del árbol (sin las de adentro), en un `cat-file --batch`: la primera vez que se pide uno de ellos. */
function textos(root, t, carpeta) {
  if (t.leidas.has(carpeta)) return;
  t.leidas.add(carpeta);
  const shas = [...new Set(t.porCarpeta.get(carpeta) || [])].filter((s) => !t.textos.has(s));
  if (!shas.length) return;
  const r = spawnSync('git', ['-C', root, 'cat-file', '--batch'], { windowsHide: true, input: `${shas.join('\n')}\n`, env: GIT_ENV, maxBuffer: 1024 * 1024 * 1024 });
  if (r.error || r.status !== 0) return;
  const out = r.stdout;
  let i = 0;
  while (i < out.length) {
    const fin = out.indexOf(10, i);
    if (fin < 0) break;
    const m = /^([0-9a-f]+) blob (\d+)$/.exec(out.toString('utf8', i, fin));
    if (!m) return;
    const n = Number(m[2]);
    t.textos.set(m[1], out.toString('utf8', fin + 1, fin + 1 + n));
    i = fin + 1 + n + 1;
  }
}
function blobOf(root, rev, p) {
  if (!p || p.startsWith('.') && (p.startsWith('./') || p.startsWith('../'))) return null;
  const t = rutaSimple(p) ? arbol(root, rev) : null;
  if (t) { const e = t.entradas.get(p); return e ? e.sha : null; }
  return recordado(root, rev, ['rev-parse', '--verify', '-q', `${rev}:${p}`], (r) => (r.status === 0 ? trimNl(r.stdout) : null));
}
function show(root, rev, p) {
  const sha = blobOf(root, rev, p);
  if (!sha) return null;
  const t = rutaSimple(p) ? arbol(root, rev) : null;
  const e = t && t.entradas.get(p);
  if (e && e.tipo === 'blob') { textos(root, t, carpetaDe(p)); if (t.textos.has(sha)) return t.textos.get(sha); }
  return recordado(root, rev, ['cat-file', 'blob', `${rev}:${p}`], (r) => (r.status === 0 ? r.stdout : null));
}
// muchos blobs con un solo git, `{ id → texto }`, o null si git falló; lo que no es un blob no está. Un proceso por constancia tarda más que el
// tope del freno de seguridad con la máquina cargada, y el clasificador y el chequeo previo de la firma corren dentro de él
function blobsOf(root, ids) {
  const out = new Map();
  if (!ids.length) return out;
  const r = spawnSync('git', ['-C', root, 'cat-file', '--batch'], { windowsHide: true, input: `${ids.join('\n')}\n`, env: GIT_ENV, maxBuffer: 512 * 1024 * 1024 });
  if (r.error || r.status !== 0) return null;
  const b = r.stdout;
  for (let i = 0; i < b.length;) {
    const nl = b.indexOf(10, i);
    if (nl < 0) break;
    const [id, tipo, largo] = b.toString('utf8', i, nl).split(' ');
    i = nl + 1;
    if (largo === undefined) continue;
    if (tipo === 'blob') out.set(id, b.toString('utf8', i, i + Number(largo)));
    i += Number(largo) + 1;
  }
  return out;
}
// la lista de archivos de un árbol, una vez por árbol: el recorrido del código pregunta por muchas rutas
const TREES = new Map();
function exists(root, rev, p) {
  const key = `${root}\0${rev}`;
  if (!TREES.has(key)) TREES.set(key, new Set(git(root, ['ls-tree', '-r', '--name-only', '-z', rev]).stdout.split('\0').filter(Boolean)));
  return TREES.get(key).has(p);
}
const short = (sha) => String(sha).slice(0, 12);
// Lo que se imprime puede traer texto del pedido (claves de un JSON, rutas y nombres de su inventario, la salida de un
// control) y no puede armar líneas propias en el registro ni comandos de la CI: un salto de línea dentro de un valor se
// muestra escapado (`safe`), y TODA línea que sale por la salida estándar pasa por `neutral`: los caracteres de control
// escapados y `::` (GitHub, que recorta los espacios del comienzo) y `##` (Azure) partidos, en cualquier posición.
const escapeControl = (s) => String(s).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
// sin pares: «:::» queda «: : :» y «###» queda «# # #» (un reemplazo de a pares dejaría uno entero)
const neutral = (line) => escapeControl(line).replace(/:(?=:)/g, ': ').replace(/#(?=#)/g, '# ');
const safe = (s) => escapeControl(String(s).replace(/\r?\n/g, '\\n'));
const writeOut = console.log.bind(console);
console.log = (...args) => writeOut(args.map(String).join(' ').split('\n').map(neutral).join('\n'));
const asPath = (r) => (typeof r === 'string' ? r : r && r.path);
const isOptional = (r) => typeof r === 'object' && r !== null && r.optional === true;
// una regla que ninguna pasada lee (un modo que sólo mira la máquina, como el alcance del portón): con «sign_on_change» su
// cambio pide la constancia aunque la base y el pedido pasen
const signsOnChange = (r) => typeof r === 'object' && r !== null && r.sign_on_change === true;
// Lo sensible del freno local: lo que el ok de guardar por delegación no cubre (skills/tycon-pipeline/scripts/lib/save-ok.js)
// pide la constancia del dueño en cada cambio, aunque la base y el pedido pasen. Sin eso, un pedido que afloja la lógica
// de un freno que no es regla del inventario entraba en verde. Las dos funciones repiten `patron` y `requiereSensible` de
// save-ok.js, porque este guion no carga código del árbol: scripts/tests/sensitive-parity.test.js vigila que decidan lo
// mismo.
function patronSensible(p) {
  const re = String(p).toLowerCase().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0001').replace(/\*\*/g, '\u0002').replace(/\*/g, '[^/]*')
    .replace(/\u0001/g, '(?:.*/)?').replace(/\u0002/g, '.*');
  return new RegExp(`^${re}$`);
}
function requiereSensible(texto, lista) {
  const nombres = lista.map((n) => n.replace(/\.js$/, '').replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|');
  const nombre = `['"\`](?:[^'"\`]*/)?(?:${nombres})(?:\\.js)?['"\`]`;
  if (new RegExp(`(?:require\\s*\\(\\s*|from\\s+)${nombre}`, 'i').test(texto)) return true;
  // la ruta armada: `require(path.join(raiz, 'lib', 'approvals.js'))`, con `path.resolve` o `join` suelto, o con `import(…)`;
  // el nombre es el último argumento (con o sin coma final), y los argumentos pueden traer llamadas adentro, hasta dos
  // niveles (`path.dirname(path.resolve(r))`)
  return new RegExp(`(?:require|import)\\s*\\(\\s*(?:path\\s*\\.\\s*)?(?:join|resolve)\\s*\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*?${nombre}\\s*,?\\s*\\)`, 'i').test(texto);
}
/**
 * La lista de lo sensible de `rev`: `{ patrones, requiere }`, o null si ese árbol no la trae (el pedido que la introduce).
 * Ilegible es «no pude correr»: sin la lista no hay verde.
 */
function sensitiveOf(root, rev) {
  const txt = show(root, rev, SENSITIVE_LIST);
  if (txt === null) return null;
  let j;
  try { j = JSON.parse(txt); } catch (e) { notRun(`${SENSITIVE_LIST} de ${short(rev)} no es JSON válido (${e.message}): sin la lista de lo sensible no sé qué pide la constancia`); }
  const grupos = j && Array.isArray(j.sensitive) ? j.sensitive : null;
  const rutas = grupos && grupos.every((g) => g && Array.isArray(g.paths) && g.paths.every((x) => typeof x === 'string')) ? grupos.flatMap((g) => g.paths) : null;
  const requiere = j && Array.isArray(j.requires_sensitive) && j.requires_sensitive.every((x) => typeof x === 'string') ? j.requires_sensitive : null;
  if (!rutas || !requiere) notRun(`${SENSITIVE_LIST} de ${short(rev)} no trae «sensitive» (grupos con «paths») y «requires_sensitive»: sin la lista de lo sensible no sé qué pide la constancia`);
  return { patrones: rutas.map(patronSensible), requiere };
}
const esRutaSensible = (lista, p) => lista.patrones.some((re) => re.test(String(p).toLowerCase()));
/**
 * Por qué un archivo de `rev` es sensible, como lo decide save-ok.js en la máquina, o null. Por la ruta; un enlace por
 * su destino dentro del repo (save-ok.js mira la ruta real); un submódulo no tiene texto: no se sabe qué carga, como un
 * archivo que no se puede leer; y por el texto, si carga un archivo de firmas o de avisos. Uno borrado cuenta sólo por
 * su ruta. Lo que git no puede mostrar es «no pude correr».
 */
function sensitiveReason(root, rev, p, lista) {
  if (esRutaSensible(lista, p)) return 'está en la lista de lo sensible';
  // el modo, del árbol que ya se leyó entero; con una ruta rara o sin versión fija, preguntándole a git
  const t = rutaSimple(p) ? arbol(root, rev) : null;
  let modo;
  if (t) {
    const e = t.entradas.get(p);
    if (!e) return null;
    modo = e.modo;
  } else {
    const ls = git(root, ['ls-tree', '-z', rev, '--', p], { allowFail: true });
    if (ls.status !== 0) notRun(`no pude leer ${p} en ${short(rev)}: no sé si es sensible`);
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t/.exec(ls.stdout);
    if (!m) return null;
    modo = m[1];
  }
  if (modo === '160000') return 'es un submódulo: no sé qué carga';
  if (modo === '040000') return null;
  const texto = show(root, rev, p);
  if (texto === null) notRun(`no pude leer ${p} en ${short(rev)}: no sé qué carga`);
  if (modo === '120000') {
    const destino = path.posix.normalize(path.posix.join(path.posix.dirname(p), texto.trim()));
    if (!texto.trim().startsWith('/') && !destino.startsWith('../') && destino !== '..' && esRutaSensible(lista, destino)) return `es un enlace a ${destino}, que es sensible`;
    return null;
  }
  return requiereSensible(texto, lista.requiere) ? 'carga un archivo de firmas o de avisos' : null;
}
// una lista de interruptores (`{ entradas: [{ nombre, apagan, firma, clase }] }`) con «sign_on_change: "turns-off"»: pide la
// constancia sólo si cambia una entrada que apaga un control —se suma, cambia, pasa de configuración a «apaga» o se saca
// una que apagaba—. Una variable de configuración entra sin firma: con la firma en cada cambio, cada pedido que traía
// main perdía la suya aunque sólo sumara configuración. Una lista que no se lee de un lado firma, como si apagara; y
// también una con un nombre repetido: el lector (env-switches.js) toma la primera entrada, y comparar por nombre se
// quedaría con otra
const signsOnTurnOff = (r) => typeof r === 'object' && r !== null && r.sign_on_change === 'turns-off';
// «apaga» como lo lee el lector (env-switches.js, controls-off.js), que no mira la clase: valores que apagan, una firma,
// una clase que no es de configuración, «en_configuracion» (apaga con cualquier valor), «noche» (la cuenta la revisión de
// la noche) o una fecha de corte («enforce_from»)
const turnsOff = (e) => !!e && ((Array.isArray(e.apagan) && e.apagan.length > 0) || e.firma === true
  || (typeof e.clase === 'string' && e.clase !== 'configuracion')
  || (e.en_configuracion !== undefined && e.en_configuracion !== null) || e.noche === true
  || (e.enforce_from !== undefined && e.enforce_from !== null));
function switchesChangeTurnOff(before, after) {
  const entries = (text) => {
    if (text === null) return new Map();
    const j = JSON.parse(text);
    if (!j || !Array.isArray(j.entradas)) throw new Error('sin «entradas»');
    const m = new Map();
    for (const e of j.entradas) {
      const n = e && e.nombre;
      if (m.has(n)) throw new Error(`nombre repetido: ${n}`);
      m.set(n, e);
    }
    return m;
  };
  let a;
  let b;
  try { a = entries(before); b = entries(after); } catch (_e) { return true; }
  for (const n of new Set([...a.keys(), ...b.keys()])) {
    if (JSON.stringify(a.get(n)) === JSON.stringify(b.get(n))) continue;
    if (turnsOff(a.get(n)) || turnsOff(b.get(n))) return true;
  }
  return false;
}
const approvalFiles = (inv) => [].concat(inv.approvals || []).filter((x) => typeof x === 'string' && x);

// ── el inventario ────────────────────────────────────────────────────────────────────────────────────────────────────
function readInventory(root, rev) {
  const text = show(root, rev, INVENTORY);
  if (text === null) return { missing: true };
  try {
    const inv = JSON.parse(text);
    if (!inv || typeof inv !== 'object' || !Array.isArray(inv.controls) || typeof inv.hook !== 'string') return { error: 'no tiene «hook» y «controls»' };
    return { inv };
  } catch (e) { return { error: e.message }; }
}

// el destino de un atajo generado de un nombre viejo: su segunda línea es `tycon-legacy-shim: <destino>` (la forma que
// escribe scripts/lib/legacy-names.js --write-shims); null si el texto no es un atajo
const SHIM_LINE = /^\s*(?:\/\/|#|<!--)\s*tycon-legacy-shim:\s*(\S+?)\s*(?:-->)?\s*$/;
function shimTarget(text) {
  const lines = String(text || '').split('\n', 3);
  const m = lines.length > 1 ? SHIM_LINE.exec(lines[1]) : null;
  return m ? m[1] : null;
}

// La copia propia del pre-commit en el privado adelgazado (declarada en «own» de .tycon/internal-forms.json) le pide al
// gancho público del arnés que corra los controles del inventario que ella no nombra: llama a `run-base-controls.sh
// unnamed` y le pasa la lista. Esa copia no deja controles sin paso, porque el inventario público ya obliga a que el
// gancho público, o una pasada, corra cada uno. La declaración se lee de `formsRev`, en un pedido la base: un pedido
// que trae su propia declaración (el del arnés, que no delega) no la hace valer. Y como la llamada se lee como texto,
// cambiar una copia que delega pide la constancia del dueño (`analyze`): sacarle un control o dejar la delegación sin
// efecto no entra sin firma.
const FORMS = '.tycon/internal-forms.json';
const DELEGATES = /\$\{?TCG\}?\/scripts\/ci\/run-base-controls\.sh"?\s+unnamed\b/;
function delegatesUnnamed(root, rev, inv, hookText, formsRev = rev) {
  const delegates = String(hookText || '').split('\n').some((raw) => {
    const line = raw.trim();
    return line && !line.startsWith('#') && !/^echo\b/.test(line) && DELEGATES.test(line);
  });
  if (!delegates) return false;
  try {
    const own = (JSON.parse(show(root, formsRev, FORMS) || '{}') || {}).own;
    return !!own && typeof own === 'object' && !Array.isArray(own) && Object.prototype.hasOwnProperty.call(own, inv.hook);
  } catch (_) { return false; }
}

// los guiones que llama el pre-commit: `$REPO_ROOT/…`, `$TCG/…` y `harness_publishing <guion>` (sin comentarios ni echo)
function scriptsCalledByHook(text) {
  const out = new Set();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || /^echo\b/.test(line)) continue;
    for (const m of line.matchAll(/\$\{?(?:REPO_ROOT|TCG)\}?\/([\w.@/-]+?\.(?:js|sh))(?![\w.])/g)) out.add(m[1]);
    for (const m of line.matchAll(/harness_publishing\s+([\w.-]+\.js)\b/g)) out.add(`scripts/publishing/${m[1]}`);
  }
  return out;
}

// Las rutas que un texto de código nombra: los `require('./x')`, los `path.join(<algo>, 'a', 'b.js')` (de pedazos
// literales, con __dirname o con otra carpeta adelante), las cadenas con forma de ruta y lo que sigue a una variable de
// shell (`"$REPO_ROOT/scripts/x.sh"`). Cada una con cómo resolverla: contra la carpeta del guion o desde la raíz.
function namedPaths(text) {
  const out = [];
  for (const m of text.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) out.push({ lit: m[1], rel: 'dir' });
  for (const m of text.matchAll(/path\.(?:join|resolve)\(\s*([^()]*)\)/g)) {
    const args = m[1];
    const lits = [...args.matchAll(/(['"`])([^'"`\n$]*)\1/g)].map((x) => x[2]).filter(Boolean);
    if (!lits.length) continue;
    out.push({ lit: lits.join('/'), rel: /^\s*__dirname\s*,/.test(args) ? 'dir' : 'any' });
  }
  for (const m of text.matchAll(/(['"`])((?:(?!\1)[^\n\\])*)\1/g)) {
    for (const piece of m[2].split(/\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/)) {
      const p = piece.replace(/^\/+/, '');
      if (p.length > 2 && /^[\w.@/-]+$/.test(p)) out.push({ lit: p, rel: /^\.{1,2}\//.test(piece) ? 'dir' : 'any' });
    }
  }
  return out;
}
// resuelve una ruta nombrada por `file` contra el árbol: la carpeta del guion, la raíz y la carpeta de las skills
function resolveNamed(root, rev, file, { lit, rel }, wanted) {
  const dir = path.posix.dirname(file);
  const tries = rel === 'dir' ? [path.posix.join(dir, lit)] : [path.posix.join(dir, lit), lit, `skills/${lit}`];
  for (let c of tries) {
    c = path.posix.normalize(c);
    if (c.startsWith('..') || c.startsWith('/')) continue;
    if (wanted.test(c) && exists(root, rev, c)) return c;
    if (wanted === CODE && !/\.\w+$/.test(c) && exists(root, rev, `${c}.js`)) return `${c}.js`;
  }
  return null;
}

// el código que corre un control: recorrido desde su guion. Las pruebas no cuentan (scripts/tests/ no es código de control)
function codeClosure(root, rev, scripts) {
  const seen = new Set();
  const queue = [...scripts];
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f)) continue;
    const text = show(root, rev, f);
    if (text === null) continue;
    seen.add(f);
    for (const n of namedPaths(text)) {
      const c = resolveNamed(root, rev, f, n, CODE);
      if (c && c !== f && !/(^|\/)tests?\//.test(c) && !seen.has(c)) queue.push(c);
    }
  }
  return seen;
}

// los archivos de datos (.json) que nombra un guion y existen en el árbol
function dataNamedBy(root, rev, file, text) {
  const found = new Set();
  for (const n of namedPaths(text)) {
    if (!/\.json$/.test(n.lit)) continue;
    const c = resolveNamed(root, rev, file, n, /\.json$/);
    if (c) found.add(c);
  }
  return found;
}

/** Lo que el inventario dice, resuelto contra un árbol: archivos de regla, dueño de cada uno, workflows. */
function resolveInventory(root, rev, inv) {
  const owner = new Map();
  const rules = new Set();
  const signOnChange = new Set();
  const signOnTurnOff = new Set();
  const add = (p, who) => { if (!p) return; rules.add(p); if (!owner.has(p)) owner.set(p, who); };
  add(inv.hook, 'el pre-commit');
  add(INVENTORY, 'el inventario');
  const scripts = inv.controls.map((c) => c.script).filter(Boolean);
  for (const c of inv.controls) {
    add(c.script, `control ${c.name}`);
    for (const r of c.rules || []) {
      add(asPath(r), `control ${c.name}`);
      if (signsOnChange(r) && asPath(r)) signOnChange.add(asPath(r));
      if (signsOnTurnOff(r) && asPath(r)) signOnTurnOff.add(asPath(r));
    }
  }
  const closure = codeClosure(root, rev, [inv.hook, ...scripts]);
  for (const f of closure) add(f, 'código que corre un control');
  // todo guion que el pre-commit nombra es regla, también el que este árbol no trae (el respaldo de un nombre de antes):
  // si la base no lo tiene, el commit armado lo saca, y un pedido no puede crearlo para que corra en la pasada de la base
  const hookText = show(root, rev, inv.hook);
  if (hookText !== null) for (const p of scriptsCalledByHook(hookText)) add(p, 'el pre-commit');
  const workflows = (inv.workflows || []).filter((w) => w && w.path);
  // un workflow con «sign_on_change» pide la constancia en cada cambio (T-512): corre del pedido, así que el pedido que
  // lo cambia puede sacar el control que lo frenaría, y sus marcas no prueban lo que hace
  for (const w of workflows) {
    if (!owner.has(w.path)) owner.set(w.path, 'workflow');
    if (signsOnChange(w)) signOnChange.add(w.path);
  }
  return { rules, owner, closure, workflows, signOnChange, signOnTurnOff };
}

/**
 * Los problemas del inventario contra un árbol: guiones que faltan, controles sin entrada o que nada corre, datos sin
 * clasificar. `formsRev`: de dónde sale la declaración de la copia que delega (en un pedido, la base).
 */
function inventoryProblems(root, rev, inv, formsRev = rev) {
  const problems = [];
  const exists = (p) => !!blobOf(root, rev, p);
  if (!Array.isArray(inv.passes) || !inv.passes.length) problems.push('el inventario no trae ninguna pasada («passes»): sin pasadas no corre ningún control');
  const hookText = show(root, rev, inv.hook);
  const called = hookText === null ? new Set() : scriptsCalledByHook(hookText);
  const passText = (inv.passes || []).map((p) => (p.cmd || []).join(' ')).join('\n');
  for (const c of inv.controls) {
    if (!c.script) { problems.push(`un control del inventario no nombra su guion (${c.name || 'sin nombre'})`); continue; }
    if (!exists(c.script)) { if (c.optional !== true) problems.push(`el inventario nombra ${c.script} y el árbol no lo trae`); continue; }
    for (const r of c.rules || []) if (!isOptional(r) && !exists(asPath(r))) problems.push(`el inventario nombra ${asPath(r)} y el árbol no lo trae`);
  }
  if (hookText === null) { problems.push(`el inventario nombra ${inv.hook} y el árbol no lo trae`); return problems; }
  const listed = new Set(inv.controls.map((c) => c.script));
  // un guion que el pre-commit nombra y el árbol no trae (el respaldo de un nombre de antes) no corre: no es un control.
  // Un atajo generado de un nombre viejo (segunda línea `tycon-legacy-shim: <destino>`) se sigue hasta su destino, que
  // es el control; un destino fuera del árbol, que el árbol no trae o sin entrada frena. El atajo es regla (lo nombra el
  // pre-commit): en la pasada de la base corre su versión de la base.
  // un atajo vale sólo si el mapa de renombres del árbol lo declara (el nombre viejo con su destino): la línea sola la
  // puede escribir cualquiera, y un control nuevo disfrazado de atajo no se inventariaría
  let renames = [];
  try { renames = (JSON.parse(show(root, rev, 'scripts/lib/renames.json') || '{}').entries || []); } catch (_) { renames = []; }
  const declaredShim = (oldPath, newPath) => renames.some((e) => e && e.kind === 'file' && e.old === oldPath && e.new === newPath);
  const viaShim = new Set();
  for (const p of [...called].sort()) {
    if (listed.has(p) || !exists(p)) continue;
    const text = show(root, rev, p);
    if (text === null) { problems.push(`no pude leer ${p}, que el pre-commit nombra: no sé si es un control`); continue; }
    const target = shimTarget(text);
    if (target === null) { problems.push(`control sin inventariar: ${p}`); continue; }
    const norm = path.posix.normalize(target);
    if (path.posix.isAbsolute(target) || norm.startsWith('..') || norm !== target) problems.push(`el atajo ${p} apunta fuera del árbol (${safe(target)})`);
    else if (!exists(norm)) problems.push(`el atajo ${p} apunta a ${norm}, que el árbol no trae`);
    else if (!declaredShim(p, norm)) problems.push(`control sin inventariar: ${p} (dice ser un atajo de ${norm}, pero el mapa de renombres no lo declara)`);
    else if (!listed.has(norm)) problems.push(`control sin inventariar: ${norm} (el destino del atajo ${p})`);
    else viaShim.add(norm);
  }
  // un control del inventario que nada corre (ni el pre-commit, directo o por un atajo declarado, ni una pasada) sobra;
  // la copia del privado que delega en el gancho público (arriba) los corre todos
  const delegated = delegatesUnnamed(root, rev, inv, hookText, formsRev);
  for (const c of inv.controls) {
    if (!c.script || !exists(c.script) || c.script === SELF || delegated) continue;
    if (!called.has(c.script) && !viaShim.has(c.script) && !passText.includes(c.script)) problems.push(`ningún paso corre ${c.script}: lo llama el pre-commit o una pasada del inventario, o no es un control`);
  }
  const { rules, closure } = resolveInventory(root, rev, inv);
  const classified = new Set([...rules, ...(inv.content || []).map(asPath), ...approvalFiles(inv)].filter(Boolean));
  // una entrada de «content» que termina en «/» clasifica la carpeta entera
  // y también una carpeta de constancias
  const contentDirs = [...(inv.content || []).map(asPath), ...approvalFiles(inv)].filter((p) => p && p.endsWith('/'));
  const isClassified = (d) => classified.has(d) || contentDirs.some((dir) => d.startsWith(dir));
  const unclassified = new Set();
  for (const f of closure) {
    const text = show(root, rev, f);
    if (text === null) continue;
    for (const d of dataNamedBy(root, rev, f, text)) if (!isClassified(d)) unclassified.add(d);
  }
  for (const d of [...unclassified].sort()) problems.push(`sin clasificar: ${d} (nombrado por un control: va en las reglas de su control o en «content»)`);
  return problems;
}

// ── el diff de una regla, entrada por entrada ─────────────────────────────────────────────────────────────────────────
// un valor como texto con las claves ordenadas: dos objetos iguales con otro orden de claves son el mismo
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
function flatten(v, prefix, out) {
  if (Array.isArray(v)) {
    const key = prefix || '(raíz)';
    if (!out.arrays.has(key)) out.arrays.set(key, new Set());
    for (const item of v) out.arrays.get(key).add(canonical(item));
  } else if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (!keys.length) out.scalars.set(prefix || '(raíz)', '{}');
    for (const k of keys) flatten(v[k], prefix ? `${prefix}.${k}` : k, out);
  } else {
    out.scalars.set(prefix || '(raíz)', JSON.stringify(v));
  }
  return out;
}
/** Las entradas que cambian entre dos versiones de un JSON: [{sign, line}]. null si alguna no es JSON. */
function jsonDiff(beforeText, afterText) {
  let a; let b;
  try { a = beforeText === null ? {} : JSON.parse(beforeText); b = afterText === null ? {} : JSON.parse(afterText); } catch (_) { return null; }
  const A = flatten(a, '', { arrays: new Map(), scalars: new Map() });
  const B = flatten(b, '', { arrays: new Map(), scalars: new Map() });
  const lines = [];
  for (const [k, items] of B.arrays) for (const it of items) if (!(A.arrays.get(k) || new Set()).has(it)) lines.push({ sign: '+', line: `${k}: ${it}` });
  for (const [k, items] of A.arrays) for (const it of items) if (!(B.arrays.get(k) || new Set()).has(it)) lines.push({ sign: '-', line: `${k}: ${it}` });
  for (const [k, v] of B.scalars) {
    if (!A.scalars.has(k)) lines.push({ sign: '+', line: `${k}: ${v}` });
    else if (A.scalars.get(k) !== v) lines.push({ sign: '~', line: `${k}: ${A.scalars.get(k)} → ${v}` });
  }
  for (const [k, v] of A.scalars) if (!B.scalars.has(k)) lines.push({ sign: '-', line: `${k}: ${v}` });
  return lines;
}
/** Una línea por archivo cambiado y sus entradas. */
function describeChange(root, p, who, fromRev, toRev) {
  const before = show(root, fromRev, p);
  const after = show(root, toRev, p);
  const head = `${p} (${who})`;
  if (after === null) return [`   ${head}: borrado`];
  if (before === null && !p.endsWith('.json')) return [`   ${head}: nuevo`];
  if (!p.endsWith('.json')) return [`   ${head}: cambia (guion o workflow)`];
  const d = jsonDiff(before, after);
  if (d === null) return [`   ${head}: cambia (no es JSON válido de un lado)`];
  const adds = d.filter((x) => x.sign === '+').length;
  return [`   ${head}: ${adds} suma(s)${before === null ? ' (nuevo)' : ''}`, ...d.map((x) => `      ${x.sign} ${safe(x.line)}`)];
}

// ── las constancias del dueño ─────────────────────────────────────────────────────────────────────────────────────────
function hashOf(entries) {
  const text = entries.map((e) => `${e.path}\t${e.blob}\n`).sort().join('');
  return crypto.createHash('sha256').update(text).digest('hex');
}
// una entrada de `approvals` que termina en «/» es una carpeta: una constancia por archivo, `<hash>.json`, para que dos
// pedidos firmados no toquen el mismo archivo (GitHub no usa merge=union de .gitattributes: un registro de una línea por
// firma choca en cada merge). Los .jsonl de antes se siguen leyendo, línea por línea
const isApprovalDir = (f) => f.endsWith('/');
// una constancia vale sólo si sus reglas dan su hash: el chequeo del verde lo exige, y la alarma de lo que entró a main
// también, así que se filtra al leer
// una firma por delegación (`via: "delegacion"`) de las de antes vale sólo con la frase del dueño, la máquina y la sesión
// que firmó; la refirma tras traer main (`clase: refresh-after-main`) no lleva frase: la anterior del dueño, la máquina y
// la sesión. Que la forma cuadre no alcanza: una delegada nueva vale sólo si es una refirma que el clasificador comprueba
const DELEGATED_FIELDS = ['quote', 'maquina', 'signed_by_session'];
const REFRESH = 'refresh-after-main';
const REFRESH_FIELDS = ['refirma_de', 'maquina', 'signed_by_session'];
function approvalProblem(a) {
  if (!(a && typeof a.hash === 'string' && Array.isArray(a.rules) && a.rules.every((r) => r && typeof r.path === 'string' && typeof r.blob === 'string') && hashOf(a.rules) === a.hash)) return 'sus reglas no dan su hash';
  if (a.via === undefined) return a.clase === undefined ? null : 'una firma del dueño no lleva clase';
  if (a.via !== 'delegacion') return `su vía «${safe(a.via)}» no es una que el arnés conozca`;
  const lacking = (fields) => fields.filter((k) => typeof a[k] !== 'string' || !a[k].trim());
  if (a.clase === REFRESH) {
    if (a.quote !== undefined) return 'una refirma no lleva quote';
    const missing = lacking(REFRESH_FIELDS);
    return missing.length ? `es una refirma sin ${missing.join(', ')}` : null;
  }
  if (a.clase !== undefined) return `su clase «${safe(a.clase)}» no es una que el arnés conozca`;
  const missing = lacking(DELEGATED_FIELDS);
  return missing.length ? `es una firma por delegación sin ${missing.join(', ')}` : null;
}
const holdsUp = (a) => approvalProblem(a) === null;
// por qué un destino de `approve` no sirve (null si sirve): dentro del repo y sin enlaces en lo que ya existe del camino
function insideRepo(root, out) {
  if (path.isAbsolute(out)) return 'es una ruta absoluta';
  const rel = path.relative(root, path.resolve(root, out));
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return 'sale del repo';
  // la carpeta de git no es parte del pedido: su configuración y sus ganchos no se tocan
  if (rel.split(path.sep).some((s) => s.toLowerCase() === '.git')) return 'cae en la carpeta de git';
  let cur = root;
  for (const part of rel.split(path.sep)) {
    cur = path.join(cur, part);
    let st; try { st = fs.lstatSync(cur); } catch (_) { break; }
    if (st.isSymbolicLink()) return `pasa por un enlace (${path.relative(root, cur)})`;
  }
  return null;
}
// el nombre de un archivo viene del pedido: sale escapado, sin armar líneas propias en el registro
const notSigning = (what, rev, why) => console.log(`⚠️ base-controls: aviso — ${safe(what)} no firma nada (en ${short(rev)}): ${why}`);
// las constancias de un árbol, de todos los archivos y carpetas del inventario; lo que no se sostiene no firma nada, y se dice
function readApprovals(root, rev, files) {
  const out = [];
  for (const file of files) {
    if (isApprovalDir(file)) { out.push(...readApprovalDir(root, rev, file)); continue; }
    const text = show(root, rev, file);
    if (text === null) continue;
    let bad = 0; const wrong = new Map();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let a; try { a = JSON.parse(line); } catch (_) { bad++; continue; }
      const why = approvalProblem(a);
      if (why === null) out.push(a); else wrong.set(why, (wrong.get(why) || 0) + 1);
    }
    if (bad) console.log(`⚠️ base-controls: aviso — ${bad === 1 ? 'una línea' : `${bad} líneas`} de ${file} no se lee${bad === 1 ? '' : 'n'} (en ${short(rev)}): no firma${bad === 1 ? '' : 'n'} nada`);
    for (const [why, n] of wrong) notSigning(`${n === 1 ? 'una línea' : `${n} líneas`} de ${file}`, rev, why);
  }
  return out;
}
// una carpeta de constancias: cada archivo común `*.json` del primer nivel, nombrado por su hash
function readApprovalDir(root, rev, dir) {
  const out = [];
  const r = git(root, ['ls-tree', '-z', rev, '--', dir], { allowFail: true });
  // una carpeta que no está sale 0 y vacía: un error es «no pude listar», y se dice
  if (r.status !== 0) { notSigning(dir, rev, 'no pude listar la carpeta'); return out; }
  const recs = r.stdout.split('\0').filter(Boolean);
  const textos = blobsOf(root, recs.map((rec) => rec.slice(0, rec.indexOf('\t')).split(' ')).filter(([, type]) => type === 'blob').map(([, , id]) => id));
  if (!textos) { notSigning(dir, rev, 'no pude leer las constancias'); return out; }
  for (const rec of recs) {
    const tab = rec.indexOf('\t');
    const [mode, type, id] = rec.slice(0, tab).split(' ');
    const p = rec.slice(tab + 1);
    const name = p.slice(dir.length);
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755')) { notSigning(p, rev, 'no es un archivo común del primer nivel de la carpeta'); continue; }
    if (!name.endsWith('.json')) { notSigning(p, rev, 'no es un .json'); continue; }
    const text = textos.has(id) ? textos.get(id) : null;
    let a; try { a = text === null ? null : JSON.parse(text); } catch (_) { a = null; }
    if (a === null) { notSigning(p, rev, 'no se lee'); continue; }
    const why = approvalProblem(a);
    if (why !== null) { notSigning(p, rev, why); continue; }
    if (name !== `${a.hash}.json`) { notSigning(p, rev, `el nombre no es su hash (${short(a.hash)}…)`); continue; }
    out.push(a);
  }
  return out;
}
const approvedEntry = (approvals, p, blob) => approvals.some((a) => a && Array.isArray(a.rules) && a.rules.some((r) => r && r.path === p && r.blob === blob));
// ── la firma cubre los archivos firmados, no la punta (T-1025) ───────────────────────────────────────────────────────
// Una entrada {ruta, blob} del pedido queda cubierta si la trae, con ese mismo blob, una constancia del dueño (sin `via`
// ni `clase`) que agregó este pedido (su hash no está en la base). Traer main, o un commit que no toca lo firmado, no la
// vence; cambiar un archivo firmado sí, porque cambia su blob y esa entrada queda sin cubrir. Se pide firmar sólo lo que
// falta. Una firma por ficha: la constancia que `approve` escribe anota la ficha del pedido (`ficha`), y copiada tal cual
// a la rama de otro pedido de esa ficha cubre lo que ese pedido trae con los mismos blobs, si cambia los mismos archivos. Una
// constancia con ficha cubre de a un archivo sólo en un pedido que declara esa ficha; una sin ficha (las de antes), en
// cualquiera. La ficha la declara un commit del pedido con un renglón «Ficha: T-n» o «Cierra: T-n». Las constancias de la
// base no cubren de a un archivo: un pedido que vuelve un control a un contenido que el dueño firmó hace meses no entra
// con esa firma vieja. La constancia de la lista entera (su hash igual al del cambio) vale como siempre.
function fichasDeMensajes(texto) {
  const out = new Set();
  // con `-z` cada commit termina en NUL: se cuenta como fin de renglón, así se lee también el asunto del commit siguiente
  for (const m of String(texto || '').replace(/\0/g, '\n').matchAll(/^[ \t]*(?:Ficha|Cierra)[ \t]*:[ \t]*(.*)$/gim)) for (const id of m[1].match(/\bT-\d+\b/g) || []) out.add(id);
  return out;
}
// las fichas que declaran los commits de `desde..hasta`; sin poder leerlos, ninguna (no cubre nada de más)
function fichasDelPedido(root, desde, hasta) {
  const r = git(root, ['log', '-z', '--format=%B', `${desde}..${hasta}`], { allowFail: true });
  return r.status === 0 ? fichasDeMensajes(r.stdout) : new Set();
}
// lo que cambia el pedido, para las constancias: el diff de tres puntos contra la base, sin las constancias mismas. Lo
// usan el aviso del banco y la firma por archivo de los controles, medido igual: si no, una constancia buena se volvería
// a pedir después de traer main (T-2190). null si git no lo pudo leer
function cambiaDelPedido(a) {
  const files = approvalFiles(a.inv);
  const esConstancia = (p) => files.some((f) => (isApprovalDir(f) ? p.startsWith(f) && /^[^/]+\.json$/.test(p.slice(f.length)) : p === f));
  const r = git(a.root, ['diff', '--name-only', '--no-renames', '-z', `${a.base}...${a.prHead || a.tip}`], { allowFail: true });
  if (r.status !== 0) return null;
  return [...new Set(r.stdout.split('\0').filter(Boolean))].filter((p) => !esConstancia(p)).sort();
}
// lo mismo con el contenido de cada uno en la punta del pedido, como lo firma el banco; null si git no lo pudo leer
function cambiaDelPedidoConBlob(a) {
  const ps = cambiaDelPedido(a);
  return ps && ps.map((p) => ({ path: p, blob: blobOf(a.root, a.prHead || a.tip, p) || 'borrado' }));
}
// las constancias que cubren de a un archivo. Sin los hashes de la base no se sabe cuáles son nuevas: ninguna. Todo lo
// que firmó una tiene que seguir entre lo que cambia el pedido: si el dueño firmó juntos un archivo que afloja y otro
// que compensa, y el pedido vuelve el segundo a la base, la firma del primero ya no vale (lo que queda no es lo que
// vio). La constancia de la lista entera que pide el banco (`delPedido`: todo lo que cambia el pedido, con su blob)
// cubre también los archivos de control (T-2190), y cada archivo que no es de control tiene que seguir con el mismo
// contenido que firmó el dueño: si cambió después, la firma ya no es de lo que hay
function firmasPorArchivo(approvals, inBase, fichas, entries, delPedido = []) {
  if (!inBase) return [];
  const cambia = new Set((entries || []).map((e) => e.path));
  const otros = new Map((delPedido || []).map((e) => [e.path, e.blob]));
  return (approvals || []).filter((x) => x && x.via === undefined && x.clase === undefined && Array.isArray(x.rules)
    && !inBase.has(x.hash) && (x.ficha === undefined || (typeof x.ficha === 'string' && fichas.has(x.ficha)))
    && x.rules.every((r) => r && (cambia.has(r.path) || (otros.has(r.path) && otros.get(r.path) === r.blob))));
}
// lo que falta firmar del pedido: las entradas que ninguna de esas constancias trae con su blob
const faltanFirmar = (entries, porArchivo) => entries.filter((e) => !approvedEntry(porArchivo, e.path, e.blob));
// lo que falta firmar de `a` (de `analyze`), leído de las constancias de la rama del pedido
function porFirmarDe(a) {
  const rev = a.prHead || a.tip;
  const approvals = readApprovals(a.root, rev, approvalFiles(a.inv));
  return faltanFirmar(a.entries, firmasPorArchivo(approvals, baseApprovalHashes(a.root, a.base), fichasDelPedido(a.root, a.mb, rev), a.entries, cambiaDelPedidoConBlob(a)));
}
// la ficha de la firma: la única que declaran los commits de la carpeta que la base no tiene; con ninguna o con varias, null
function fichaDeLaFirma(root) {
  const base = opt('--base');
  const b = base ? resolveCommit(root, base) : null;
  if (!b) return null;
  const mb = git(root, ['merge-base', b, 'HEAD'], { allowFail: true });
  if (mb.status !== 0) return null;
  const fichas = [...fichasDelPedido(root, trimNl(mb.stdout), 'HEAD')];
  return fichas.length === 1 ? fichas[0] : null;
}
let FICHA_DE_LA_FIRMA = null;
// `by`: quién firmó — el dueño en su terminal o su ventana, la coordinadora en la ventana de la sesión designada
const approvalLine = (entries, by = 'dueño') => JSON.stringify({ hash: hashOf(entries), rules: entries, at: new Date().toISOString().slice(0, 10), by, ...(FICHA_DE_LA_FIRMA ? { ficha: FICHA_DE_LA_FIRMA } : {}) });
// La línea con el registro del cuadro que aprobó el dueño (scripts/lib/signed-record-approval.js): `r` es lo que devolvió
// la firma. Sin la biblioteca al lado, la línea como estaba; sin una persona que aprobara (la delegación), también, y lo dice
function withApprovalRecord(line, r, firma) {
  let sra = null;
  try { sra = require(path.join(process.env.BASE_CONTROLS_SELF_DIR || '', '..', 'lib', 'signed-record-approval.js')); } catch (_) { sra = null; }
  if (!sra) return line;
  const aprobacion = sra.aprobacionDe(r, firma);
  if (!aprobacion) { console.error(`⚠️ run-base-controls approve: la constancia ${sra.SIN_CUADRO}.`); return line; }
  return JSON.stringify(sra.conCuadro(JSON.parse(line), aprobacion));
}
// la refirma tras traer main, firmada por la sesión designada: la anterior del dueño, la máquina y la sesión del registro
const refreshLine = (entries, refirmaDe, maquina, sesion) => JSON.stringify({ hash: hashOf(entries), rules: entries, at: new Date().toISOString().slice(0, 10), by: 'refirma', via: 'delegacion', clase: REFRESH, refirma_de: refirmaDe, maquina, signed_by_session: sesion });
// los hashes de las constancias de la base, en cualquiera de las rutas de su inventario y sin mirar la forma: una
// constancia está en la base si su hash está, aunque se haya movido de ruta (se compara contra la base, nunca por fecha).
// null si la base no se pudo leer (sin inventario legible, o git no lista una carpeta de constancias): no es «ninguna»
function baseApprovalHashes(root, base) {
  const hashes = new Set();
  const read = readInventory(root, base);
  if (!read.inv) return null;
  const add = (text) => { try { const a = JSON.parse(text); if (a && typeof a.hash === 'string') hashes.add(a.hash); } catch (_) { /* no es una constancia */ } };
  for (const file of approvalFiles(read.inv)) {
    if (!isApprovalDir(file)) { const text = show(root, base, file); if (text !== null) text.split('\n').filter((l) => l.trim()).forEach(add); continue; }
    const r = git(root, ['ls-tree', '-z', base, '--', file], { allowFail: true });
    if (r.status !== 0) return null;
    const textos = blobsOf(root, r.stdout.split('\0').filter(Boolean).map((rec) => rec.slice(0, rec.indexOf('\t')).split(' ')[2]));
    if (!textos) return null;
    for (const text of textos.values()) add(text);
  }
  return hashes;
}
// Las constancias de un árbol como las guarda git, sin leerlas: el blob de cada archivo que cuelga de una carpeta y los
// renglones de cada .jsonl. Borrar o cambiar una del ancestro es un cambio de control aunque no se sostenga, así que se
// compara lo que git guarda y no lo que el lector acepta. `ls-tree` distingue «no está» (sale 0 y vacío) de «no pude
// mirar» (sale con error), y un error nunca se lee como «no hay constancias». `{ ok, why, files: ruta → blob, lines:
// ruta → renglones }`
function approvalSnapshot(root, rev, files) {
  const out = { ok: true, why: null, files: new Map(), lines: new Map() };
  for (const file of files) {
    const r = git(root, ['ls-tree', ...(isApprovalDir(file) ? ['-r'] : []), '-z', rev, '--', file], { allowFail: true });
    if (r.status !== 0) return { ok: false, why: `no pude listar ${safe(file)} en ${short(rev)} (${safe((r.stderr || '').trim().split('\n')[0])})` };
    const recs = r.stdout.split('\0').filter(Boolean).map((rec) => {
      const tab = rec.indexOf('\t');
      const [, type, id] = rec.slice(0, tab).split(' ');
      return { p: rec.slice(tab + 1), type, id };
    });
    if (isApprovalDir(file)) { for (const x of recs) out.files.set(x.p, x.id); continue; }
    const x = recs.find((y) => y.p === file);
    if (!x) continue;
    // en lugar del registro hay otra cosa (una carpeta, un submódulo): sus renglones son ésa, para que cambiarlo cuente
    if (x.type !== 'blob') { out.lines.set(file, [`${x.type} ${x.id}`]); continue; }
    const c = git(root, ['cat-file', 'blob', x.id], { allowFail: true });
    if (c.status !== 0) return { ok: false, why: `no pude leer ${safe(file)} en ${short(rev)}` };
    out.lines.set(file, c.stdout.split('\n').filter((l) => l.trim()));
  }
  return out;
}
// los renglones de `before` que faltan en `after`, contados como multiconjunto (dos renglones iguales son dos)
function missingLines(before, after) {
  const left = new Map();
  for (const l of after || []) left.set(l, (left.get(l) || 0) + 1);
  return before.filter((l) => { const n = left.get(l) || 0; left.set(l, n - 1); return n < 1; });
}
// Las constancias del ancestro que la punta saca o cambia: `{ ok, why, changed: [ruta], before, after }`. Un archivo de una
// carpeta cuenta si en su ruta hay otro contenido o nada. Sin nada en su ruta, no cuenta sólo si el mismo contenido aparece
// en una ruta nueva (una mudanza tal cual); una ruta del ancestro que conserva su contenido no sirve de destino, así que
// reescribir una constancia y dejar una copia de la vieja en otra carpeta cuenta igual. Se compara el blob, nunca el campo
// `hash`. Un .jsonl cuenta si le falta un renglón del ancestro; los agregados no, porque cada firma suma uno
function approvalChanges(root, from, to, files) {
  const a = approvalSnapshot(root, from, files);
  if (!a.ok) return a;
  const b = approvalSnapshot(root, to, files);
  if (!b.ok) return b;
  const destinos = new Map();
  for (const [q, blob] of b.files) if (a.files.get(q) !== blob) destinos.set(blob, (destinos.get(blob) || 0) + 1);
  const changed = [];
  for (const [p, blob] of a.files) {
    if (b.files.has(p)) { if (b.files.get(p) !== blob) changed.push(p); continue; }
    const n = destinos.get(blob) || 0;
    if (n > 0) destinos.set(blob, n - 1); else changed.push(p);
  }
  for (const [p, lines] of a.lines) if (missingLines(lines, b.lines.get(p)).length) changed.push(p);
  return { ok: true, why: null, changed: changed.sort(), before: a, after: b };
}
// Adónde va la firma de un cambio que saca renglones de un .jsonl de constancias: firmarlo en ese mismo registro le
// cambiaría el blob y la firma no cuadraría nunca. Sin destino pedido, va a la primera carpeta del inventario.
// `{ out, noFolder }`: `noFolder` son los registros cuya firma no tiene dónde ir
function approvalsTarget(changed, files, pedido, porDefecto) {
  const registros = changed.filter((p) => files.includes(p) && !isApprovalDir(p));
  let out = pedido || porDefecto;
  if (!registros.length || isApprovalDir(out)) return { out, noFolder: [] };
  const carpeta = files.find(isApprovalDir);
  if (!pedido && carpeta) out = carpeta;
  return { out, noFolder: isApprovalDir(out) ? [] : registros, hayCarpeta: Boolean(carpeta) };
}
const NO_FOLDER = (ps, hayCarpeta) => `la firma de lo que el pedido saca de ${ps.map(safe).join(', ')} va en una carpeta de constancias${hayCarpeta ? ' (--approvals-out <carpeta>/), nunca en ese mismo registro' : ', y el inventario no tiene ninguna'}: no se puede firmar`;
// el clasificador de la refirma: en la CI, el de la base (un pedido no trae el suyo); al firmar, el de al lado del guion
const CLASSIFIER = 'scripts/lib/refresh-after-main.js';
function classifierOfBase(root, base, work) {
  const text = show(root, base, CLASSIFIER);
  if (text === null) return null;
  const file = path.join(work, `refresh-after-main-${crypto.randomBytes(4).toString('hex')}.js`);
  fs.writeFileSync(file, text);
  // sin clasificador ninguna refirma vale: se dice por qué, para que el rojo no parezca una firma mal hecha
  try { return require(file); } catch (e) { console.log(`     ⚠️ no pude cargar el clasificador de la refirma de la base: ${e.message}`); return null; }
}
// el hash de la constancia del dueño si lo que pide firma es lo que firmó más lo que trajo main con fusión limpia (lo
// comprueba el clasificador de la base sobre el pedido); null si no, o si no se puede comprobar
// `entries`: lo que se comprueba, por omisión todo lo que cambia; con firmas por archivo, sólo lo que falta firmar
function refreshedFrom(a, work, approvals, baseHashes, entries = a.entries) {
  if (!baseHashes || !entries.length) return null;
  const classifier = classifierOfBase(a.root, a.base, work);
  if (!classifier || typeof classifier.classify !== 'function') return null;
  const c = classifier.classify({ root: a.root, base: a.base, tip: a.prHead || a.tip, entries, approvals, baseHashes });
  return c && c.clase === REFRESH && typeof c.refirma_de === 'string' ? c.refirma_de : null;
}
function classifierHere() {
  try { return require(path.join(process.env.BASE_CONTROLS_SELF_DIR || '', '..', 'lib', 'refresh-after-main.js')); } catch (_) { return null; }
}
// un argumento de shell entre comillas simples, para pegar tal cual en una terminal
const shq = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
// este guion con su ruta completa, para el comando que se le da a una persona: corre desde cualquier carpeta. En Git Bash
// de Windows la carpeta llega como /c/… o C:/…, o con barras \: sale con /, sin resolverla contra la unidad de trabajo
function selfPath() {
  const dir = process.env.BASE_CONTROLS_SELF_DIR;
  return dir ? `${dir.replace(/\\/g, '/').replace(/\/+$/, '')}/run-base-controls.sh` : null;
}
// El guion con que se firma desde esta máquina: el del arnés instalado, si la máquina tiene uno y no es éste. Una firma
// con el guion de una copia del repo la frena el freno de las constancias (lee el guion de la copia, que puede escribir
// cualquier cosa), y el click del dueño se pierde: `pending` corrido con la copia (el aviso del empuje, una sesión desde
// su carpeta) imprime igual la forma que pasa. Sin instalación (la CI, una casa de prueba), éste.
function guionParaFirmar() {
  const propio = selfPath();
  let instalado = null;
  try {
    const it = require(path.join(process.env.BASE_CONTROLS_SELF_DIR || '', '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'installed-tree.js'));
    const raiz = it.roots({ home: os.homedir() })[0];
    const g = raiz ? path.join(raiz, 'scripts', 'ci', 'run-base-controls.sh') : null;
    if (g && fs.existsSync(g)) instalado = g;
  } catch (_) { instalado = null; }
  if (!instalado || !propio) return propio;
  const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return p; } };
  return real(instalado) === real(propio) ? propio : instalado.replace(/\\/g, '/');
}
// En Windows la firma desde una pestaña entra por node, con la entrada que está al lado de este guion: la ventana de
// permiso comprueba la cadena de procesos de la consola a node, y con el bash de este guion en el medio se corta. En Mac
// y Linux, por bash, como siempre. La forma de la terminal (`conBash`) va por bash en todos lados: en Windows abre la
// ventana nueva
const ENTRADA_DE_NODE = 'run-base-controls-window.js';
const EN_WINDOWS = process.platform === 'win32' || process.env.TYCON_WAIVER_PLATFORM === 'win32';
const conLaEntrada = (ruta) => ruta.replace(/run-base-controls\.sh$/, ENTRADA_DE_NODE);
function lanzadorDeLaFirma(guion, { conBash = false } = {}) {
  if (EN_WINDOWS && !conBash) return `node ${guion ? shq(conLaEntrada(guion)) : conLaEntrada(SELF)}`;
  return `bash ${guion ? shq(guion) : SELF}`;
}
// con `guion` el comando nombra ese guion entre comillas; sin él, la ruta del repo (el rojo de la CI, que lee otra máquina)
function signCommand(root, entries, out, base, { guion = null, conBash = false } = {}) {
  return `${lanzadorDeLaFirma(guion, { conBash })} approve --root ${root === '<repo>' ? root : shq(root)}${base ? ` --base ${shq(base)}` : ''} --out ${shq(out)} --entries ${shq(JSON.stringify(entries))}`;
}
// la misma firma sin nombrar los archivos: la lista la arma el guion desde el pedido, y la huella ata el click a la lista
function signCommandByRange(root, out, base, range, hash, { guion = null } = {}) {
  return `${lanzadorDeLaFirma(guion)} approve --root ${shq(root)} --base ${shq(base)} --range ${shq(range)} --out ${shq(out)} --expect ${hash}`;
}

// ── el commit armado ─────────────────────────────────────────────────────────────────────────────────────────────────
const IDENT = { GIT_AUTHOR_NAME: 'run-base-controls', GIT_AUTHOR_EMAIL: 'run-base-controls@localhost', GIT_COMMITTER_NAME: 'run-base-controls', GIT_COMMITTER_EMAIL: 'run-base-controls@localhost' };
function treeOf(root, rev) { return trimNl(git(root, ['rev-parse', `${rev}^{tree}`]).stdout); }
// el árbol de `fromRev` con cada ruta de `paths` en su versión de `fromBase` (o sin ella, si `fromBase` no la tiene)
function armTree(root, work, fromRev, fromBase, paths) {
  const idx = path.join(work, `index-${crypto.randomBytes(4).toString('hex')}`);
  const env = { GIT_INDEX_FILE: idx };
  git(root, ['read-tree', fromRev], { env });
  const lines = [];
  for (const p of paths) {
    // un ls-tree que falla es «no pude leer», no «la base no lo tiene»: tira, y la corrida sale «no pude correr»
    const r = git(root, ['ls-tree', fromBase, '--', p]);
    const m = /^(\d+) blob ([0-9a-f]+)\t/.exec(r.stdout || '');
    if (m) lines.push(`${m[1]} ${m[2]}\t${p}`);
    else lines.push(`0 ${'0'.repeat(40)}\t${p}`);
  }
  if (lines.length) git(root, ['update-index', '--index-info'], { env, input: `${lines.join('\n')}\n` });
  const tree = trimNl(git(root, ['write-tree'], { env }).stdout);
  fs.rmSync(idx, { force: true });
  return tree;
}
function commitTree(root, tree, parent, msg) { return trimNl(git(root, ['commit-tree', tree, '-p', parent, '-m', msg], { env: IDENT }).stdout); }
/** El par (ancestro, punta) armado con `paths` de la base: los commits, y si quedaron iguales a los de verdad. */
function armPair(a, work, paths, label) {
  const baseTree = armTree(a.root, work, a.mb, a.base, paths);
  const tipTree = armTree(a.root, work, a.tip, a.base, paths);
  const same = baseTree === treeOf(a.root, a.mb) && tipTree === treeOf(a.root, a.tip);
  if (same) return { same, base: a.mb, tip: a.tip };
  const base = commitTree(a.root, baseTree, a.mb, `el ancestro ${short(a.mb)} con ${label}`);
  return { same, base, tip: commitTree(a.root, tipTree, base, `el pedido ${short(a.tip)} con ${label}`) };
}

// ── una pasada ───────────────────────────────────────────────────────────────────────────────────────────────────────
function runPass(a, work, label, rev, parentRev) {
  const dir = path.join(work, `tree-${crypto.randomBytes(4).toString('hex')}`);
  git(a.root, ['worktree', 'add', '--quiet', '--detach', dir, rev]);
  const results = [];
  try {
    git(dir, ['reset', '--quiet', '--soft', parentRev]);
    for (const pass of a.inv.passes || []) {
      // lo que la pasada necesita se mira en la BASE: si la base no lo tiene, no aplica; si lo tiene y el pedido lo
      // borró, la pasada falla (borrar lo que un control mira no es «no aplica»)
      const need = [].concat(pass.if_exists || []);
      if (need.some((p) => !blobOf(a.root, a.base, p))) { console.log(`· base-controls: ${pass.name} no aplica (la base no trae ${need.filter((p) => !blobOf(a.root, a.base, p)).join(', ')})`); continue; }
      const gone = need.filter((p) => !fs.existsSync(path.join(dir, p)));
      if (gone.length) {
        results.push({ name: pass.name, ok: false });
        console.log(`❌ base-controls: ${pass.name} — rojo (${label})\n     el pedido borra ${gone.join(', ')}, que la pasada ${pass.name} necesita`);
        continue;
      }
      const argv = pass.cmd.map((x) => x.replace(/\{base\}/g, parentRev).replace(/\{tip\}/g, rev).replace(/\{root\}/g, dir));
      // la pasada revisa un pedido: el pre-commit corre en modo pedido (TYCON_CHECKS_ON_PR), porque acá no está el
      // registro de la máquina que commiteó y un control que lo lee tiene que saberlo
      const env = { ...GIT_ENV, TYCON_GUIDES_DIR: dir, TYCON_SKILLS_DIR: dir, TYCON_NO_LIVENESS_PRECOMMIT: 'ci', TYCON_CHECKS_ON_PR: '1' };
      const r = spawnSync(argv[0], argv.slice(1), { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
      const output = `${r.stdout || ''}${r.stderr || ''}`.trim();
      const ok = r.status === 0 && !r.error;
      results.push({ name: pass.name, ok });
      console.log(`${ok ? '✅' : '❌'} base-controls: ${pass.name}${ok ? '' : ' — rojo'} (${label})`);
      if (output && !ok) console.log(output.split('\n').map((l) => `     ${safe(l.replace(/\r$/, ''))}`).join('\n'));
      if (r.error) console.log(`     no pude lanzar ${argv[0]}: ${r.error.message}`);
    }
  } finally {
    git(a.root, ['worktree', 'remove', '--force', dir], { allowFail: true });
  }
  return results;
}

// ── el análisis común de run y pending ───────────────────────────────────────────────────────────────────────────────
function analyze() {
  const rootArg = opt('--root'); const baseArg = opt('--base'); const range = opt('--range');
  if (!rootArg || !baseArg || !range) usage(2);
  if (!fs.existsSync(rootArg)) notRun(`--root ${rootArg} no existe`);
  const root = path.resolve(rootArg);
  const m = /^(.+?)\.\.\.(.+)$/.exec(range);
  if (!m) notRun(`--range pide <base>...<punta> y recibió «${range}»`);
  const base = resolveCommit(root, baseArg);
  if (!base) notRun(`la base ${baseArg} no resuelve a un commit en ${root}: sin la base no hay de dónde correr los controles (y los del pedido no son la revisión)`);
  const rangeBase = resolveCommit(root, m[1]); const revisado = resolveCommit(root, m[2]);
  if (!rangeBase || !revisado) notRun(`la historia no alcanza para --range ${range} en ${root}`);
  // el commit revisado en GitHub es un merge cuyo PRIMER padre es la base (o una versión anterior de ella: main pudo
  // avanzar entre que GitHub armó el merge y la revisión, o el trabajo se volvió a correr): el pedido propiamente dicho es
  // su segundo padre. Una rama que termina en «merge de main» también es un merge, pero su primer padre es la rama, que
  // no está en la base, y el segundo es main: ahí el pedido es la punta misma (si no, las entradas a firmar saldrían con
  // los contenidos de main)
  const parents = trimNl(git(root, ['rev-list', '--parents', '-n', '1', revisado]).stdout).split(' ').slice(1);
  const primeroEnLaBase = parents.length === 2
    && git(root, ['merge-base', '--is-ancestor', parents[0], rangeBase], { allowFail: true }).status === 0;
  let prHead = primeroEnLaBase ? parents[1] : null;
  // Lo que se mide es el pedido mezclado con la base, como lo mide la cola de merge. Si la base no está en lo revisado (un
  // merge que GitHub armó con un main viejo, o una rama atrasada), se arma esa mezcla acá: así lo que main renombró o
  // endureció después de que salió el pedido se mide con las reglas de main sobre un árbol que lo trae. Si la mezcla
  // choca, no hay qué medir: rojo, y el pedido trae main
  let tip = revisado;
  let mezclado = false;
  if (git(root, ['merge-base', '--is-ancestor', base, revisado], { allowFail: true }).status !== 0) {
    // se mezcla lo revisado entero (lo que agrega un merge también se mide); la punta del pedido sólo ancla la firma
    const pedido = prHead || revisado;
    const mt = git(root, ['merge-tree', '--write-tree', '--name-only', base, revisado], { allowFail: true });
    const salida = String(mt.stdout || '').split('\n');
    if (mt.status === 1) {
      const choques = salida.slice(1, salida.indexOf('')).filter(Boolean);
      console.log(`❌ base-controls: rojo — el pedido choca con main${choques.length ? ` (${choques.map(safe).join(', ')})` : ''}: traé main y resolvé el choque. La revisión mide el pedido mezclado con la base, y con un choque no hay mezcla que medir`);
      process.exit(1);
    }
    if (mt.status !== 0 || !/^[0-9a-f]{40,64}$/.test(salida[0].trim())) notRun(`no pude mezclar el pedido con la base (git merge-tree salió con ${mt.status}): sin la mezcla no sé qué mide la cola`);
    tip = trimNl(git(root, ['commit-tree', salida[0].trim(), '-p', base, '-p', revisado, '-m', `el pedido ${short(pedido)} mezclado con la base ${short(base)}`], { env: IDENT }).stdout);
    prHead = pedido;
    mezclado = true;
  }
  // la mezcla es la base más el pedido: su ancestro es la base misma (con un rango que arranca en otra base, como el del
  // privado, lo que trajo main contaría como del pedido)
  let mb = base;
  if (!mezclado) {
    const mbR = git(root, ['merge-base', rangeBase, tip], { allowFail: true });
    if (mbR.status !== 0) notRun(`no hay ancestro común entre ${m[1]} y ${m[2]}`);
    mb = trimNl(mbR.stdout);
  }
  const read = readInventory(root, base);
  if (read.missing) notRun(`la base ${short(base)} no trae ${INVENTORY}: no sé qué controles correr desde ella`);
  if (read.error) notRun(`el inventario de la base (${INVENTORY}) no se lee: ${read.error}`);
  const inv = read.inv;
  const { rules, owner, workflows, signOnChange, signOnTurnOff } = resolveInventory(root, base, inv);
  // la copia que delega en el gancho público (delegatesUnnamed): su llamada se lee como texto, así que cambiarla pide la
  // constancia del dueño aunque la base y el pedido pasen. También la del pedido que empieza a delegar: con la
  // declaración de la base, podría sumar una delegación que nunca corre y sacar un control en el mismo pedido
  if (delegatesUnnamed(root, base, inv, show(root, base, inv.hook))
    || delegatesUnnamed(root, tip, inv, show(root, tip, inv.hook), base)) signOnChange.add(inv.hook);
  const controlFiles = [...new Set([...rules, ...workflows.map((w) => w.path)])].sort();
  // un archivo que el pedido suma y que el código de un control carga en la punta también entra: la base no lo conoce,
  // y sin él la firma de un control que se afloja no lo ancla (se podría cambiar después con la firma valiendo). Lo que
  // trajo main mientras el pedido estaba abierto no es del pedido
  const scriptsOfBase = inv.controls.map((c) => c.script).filter(Boolean);
  const added = [...codeClosure(root, tip, [inv.hook, ...scriptsOfBase])]
    .filter((p) => !controlFiles.includes(p) && !blobOf(root, mb, p) && !blobOf(root, base, p));
  for (const p of added) owner.set(p, 'código que corre un control');
  const changed = [...controlFiles.filter((p) => blobOf(root, mb, p) !== blobOf(root, tip, p)), ...added];
  // las constancias del dueño que el pedido saca o cambia: se firman como un cambio de control, aunque la base y el pedido
  // pasen. Sin poder medirlas no se sigue: un verde sin mirarlas dejaría borrar una firma sin aviso
  const ap = approvalChanges(root, mb, tip, approvalFiles(inv));
  if (!ap.ok) notRun(`no pude medir las constancias del dueño: ${ap.why}`);
  for (const p of ap.changed) {
    if (!changed.includes(p)) changed.push(p);
    owner.set(p, 'constancia del dueño');
    signOnChange.add(p);
  }
  // lo sensible del freno local que cambia el pedido: la lista de la base, nunca la del pedido. Lo que cambia entre el
  // ancestro y lo medido (la mezcla, si se armó): lo que trajo main no es del pedido. Sin renombres, así cuentan el
  // origen y el destino. Un archivo que ya es regla conserva su motivo
  const sensibles = sensitiveOf(root, base);
  if (sensibles) {
    const cambiados = git(root, ['diff', '--name-only', '-z', '--no-renames', mb, tip]).stdout.split('\0').filter(Boolean);
    for (const p of cambiados) {
      const por = sensitiveReason(root, tip, p, sensibles);
      if (!por) continue;
      if (!changed.includes(p)) {
        changed.push(p);
        owner.set(p, `lo sensible del freno local (${por}): pide la constancia del dueño en cada cambio`);
      }
      signOnChange.add(p);
    }
  }
  changed.sort();
  // la constancia ancla lo que el dueño ve en su rama: el pedido, no el merge que arma GitHub
  const signedRev = prHead || tip;
  // una lista de interruptores firma sólo si el pedido cambia una entrada que apaga un control (signsOnTurnOff)
  for (const p of changed) if (signOnTurnOff.has(p) && switchesChangeTurnOff(show(root, mb, p), show(root, signedRev, p))) signOnChange.add(p);
  const entries = changed.map((p) => ({ path: p, blob: blobOf(root, signedRev, p) || 'borrado' }));
  // con la mezcla, la firma ancla lo del pedido y se mide lo mezclado: si en una regla difieren (main la cambió o la
  // renombró también), lo firmado no sería lo medido, y la constancia serviría después para otra cosa. Ahí no se firma
  const desparejos = mezclado ? changed.filter((p) => blobOf(root, signedRev, p) !== blobOf(root, tip, p)) : [];
  const files = approvalFiles(inv);
  const target = approvalsTarget(changed, files, opt('--approvals-out'), files[0] || '.tycon/control-changes.jsonl');
  // el pedido que declara un cambio de control lo firma el dueño entero (T-575), si el inventario de la base trae la regla
  const declara = declaredRule(inv) ? declaredControlChange(root, mb, signedRev) : [];
  return { root, base, baseArg, rangeBase, tip, mb, prHead, mezclado, desparejos, inv, rules, owner, workflows, signOnChange, sinListaSensible: !sensibles, controlFiles, changed, entries, hash: hashOf(entries), approvalsOut: target.out, noFolder: target.noFolder, hayCarpeta: target.hayCarpeta, declara };
}

/**
 * La regla del pedido que declara un cambio de control, del inventario de la base («declared_control_change»):
 * `{ block: true }` frena; `{ block: false, until, decides }` está en sombra: anota lo que habría frenado y deja pasar,
 * también después de `until` (vencida no pasa a frenar sola: decide quien dice `decides`, cambiando el inventario, que
 * firma en cada cambio). Sin la clave no aplica (null). Mal escrita no se adivina: «no pude correr».
 */
function declaredRule(inv) {
  const d = inv && inv.declared_control_change;
  if (d === undefined) return null;
  if (d && d.mode === 'block') return { block: true };
  if (d && d.mode === 'shadow' && /^\d{4}-\d{2}-\d{2}$/.test(String(d.until || '')) && typeof d.decides === 'string' && d.decides) return { block: false, until: d.until, decides: d.decides };
  return notRun(`«declared_control_change» del inventario de la base no se entiende: va { "mode": "block" } o { "mode": "shadow", "until": "AAAA-MM-DD", "decides": "<quién>" }`);
}
const shadowNote = (r) => (new Date().toISOString().slice(0, 10) > r.until
  ? `La sombra venció el ${r.until} y sigue sin frenar: decide ${r.decides}, con un cambio de «declared_control_change» en ${INVENTORY}.`
  : `Está en sombra hasta el ${r.until}: anota y deja pasar; después decide ${r.decides}.`);

/**
 * La pausa de la constancia del dueño, del inventario de la base («control_change_paused_until», una hora UTC
 * «AAAA-MM-DDTHH:MMZ»): hasta esa hora, la revisión no exige la constancia de un cambio de control y lo dice en cada
 * ejecución. La pasada de la base con lo del pedido tiene que dar verde igual, como con una constancia. Pasada la hora,
 * la vuelve a exigir sola. Sin la clave no aplica; mal escrita, no corre. Devuelve la hora si la pausa sigue, o null.
 */
const PAUSE_FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/;
function pausedUntil(inv) {
  const until = inv && inv.control_change_paused_until;
  if (until === undefined) return null;
  if (typeof until !== 'string' || !PAUSE_FORMAT.test(until) || Number.isNaN(Date.parse(until))) {
    return notRun(`«control_change_paused_until» del inventario de la base no se entiende: va una hora UTC, como "2026-12-14T03:00Z"`);
  }
  return Date.now() < Date.parse(until) ? until : null;
}
/**
 * Quién aprueba un cambio de control, del inventario de la base («control_change_approval»): sin la clave o con
 * «constancia», la constancia del dueño; con «platform», la plataforma, con la aprobación del dueño del código
 * (el archivo de dueños del código, o los revisores obligatorios por ruta). La revisión mide igual que con la pausa: la
 * pasada de la base con lo del pedido tiene que dar verde, y lo que cambia queda listado. Mal escrita, no corre.
 */
function approvalByPlatform(inv) {
  const m = inv && inv.control_change_approval;
  if (m === undefined || m === 'constancia') return false;
  if (m === 'platform') return true;
  return notRun('«control_change_approval» del inventario de la base no se entiende: va "constancia" o "platform"');
}
// lo que un inventario cuida, con cuánta firma pide: 1, sólo si afloja (una regla, un guion, un workflow); 2, si apaga
// («turns-off»); 3, en cada cambio («sign_on_change»)
function loQueCuida(inv) {
  const out = new Map([[inv.hook, 1]]);
  const poner = (ruta, n) => { if (ruta) out.set(ruta, Math.max(n, out.get(ruta) || 0)); };
  for (const c of inv.controls) poner(c && c.script, 1);
  for (const r of [...inv.controls.flatMap((c) => (c && Array.isArray(c.rules) ? c.rules : [])), ...(Array.isArray(inv.workflows) ? inv.workflows : [])]) {
    poner(asPath(r), signsOnChange(r) ? 3 : signsOnTurnOff(r) ? 2 : 1);
  }
  return out;
}
// la pausa no cubre al pedido que deja algo sin firma para cuando vence: un inventario que no se lee, una hora posterior a
// la de la base o que no se entiende, la aprobación dejada a la plataforma (una pausa sin hora), o algo que la base cuida y
// el pedido saca o pide con menos firma (una ruta, una pasada, o la regla del pedido que declara). Entraría sin firma
// durante la pausa y la exigencia no volvería nunca. Sumar controles, y acortar o sacar la pausa, sí entra.
function extendsPause(baseInv, tipRead, paused) {
  if (!tipRead.inv) return true;
  const cuida = loQueCuida(tipRead.inv);
  for (const [ruta, n] of loQueCuida(baseInv)) if ((cuida.get(ruta) || 0) < n) return true;
  const pasadas = new Set((Array.isArray(tipRead.inv.passes) ? tipRead.inv.passes : []).map((x) => JSON.stringify(x)));
  if ((baseInv.passes || []).some((x) => !pasadas.has(JSON.stringify(x)))) return true;
  const declara = (inv) => (inv.declared_control_change || {}).mode;
  if (declara(baseInv) === 'block' && declara(tipRead.inv) !== 'block') return true;
  const aprueba = tipRead.inv.control_change_approval;
  if (aprueba !== undefined && aprueba !== 'constancia') return true;
  const until = tipRead.inv.control_change_paused_until;
  if (until === undefined) return false;
  const ms = typeof until === 'string' && PAUSE_FORMAT.test(until) ? Date.parse(until) : NaN;
  return Number.isNaN(ms) || ms > Date.parse(paused);
}

/**
 * Los commits del pedido (de `desde`, sin incluirlo, a `hasta`) que declaran un cambio de control: un renglón que
 * empieza con `Cambia-control:` y dice algo (una letra o un número), el que la sesión escribe para explicarle el cambio
 * al dueño en el cuadro de la firma (scripts/lib/signature-sources.js). Con eso el pedido anuncia una constancia, y la
 * revisión la exige aunque la base y el pedido pasen, según la regla del inventario (`declaredRule`): sin esto, un pedido que cambia el código de un control sin aflojar
 * nada que la base vea daba verde, se encolaba y la cola lo mergeaba antes de que llegara la constancia (el #2366,
 * T-575). Lo que trajo main no cuenta: está en el ancestro. `[sha corto]`; si git no puede leer los commits, no se sigue
 * (un verde sin mirarlos dejaría pasar justo eso).
 */
function declaredControlChange(root, desde, hasta) {
  // -z: cada commit termina en NUL, que un mensaje de git no puede traer (otro separador lo podría traer el texto)
  const r = git(root, ['log', '-z', '--format=%H%n%B', `${desde}..${hasta}`], { allowFail: true });
  if (r.status !== 0) notRun(`no pude leer los commits del pedido (${desde.slice(0, 12)}..${String(hasta).slice(0, 12)}) para saber si declara un cambio de control`);
  const out = [];
  for (const reg of String(r.stdout).split('\0')) {
    const [sha, ...lineas] = reg.split(/\r?\n/);
    if (/^[0-9a-f]{40,64}$/.test(sha.trim()) && declaraEn(lineas)) out.push(short(sha.trim()));
  }
  return out;
}
// ¿Los renglones de un mensaje declaran un cambio de control? Como los lee el cuadro de la firma (explicacionDe, en
// scripts/lib/signature-sources.js): el valor de «Cambia-control:» sigue en los renglones de abajo hasta uno en blanco,
// otra clave de las tres (Cambia-control, Por-que, Riesgo), una nota al pie con guion («Co-Authored-By:») o un renglón
// de cierre («Cierra: T-12», «Closes: T-12», también mal escrito). Es la regla de scripts/lib/pr-messages.js, repetida
// porque el juez no carga código del árbol; la paridad la vigila scripts/tests/pr-messages.test.js. Declara si el valor
// dice algo: una letra o un número
const CLAVE_EXPLICA = /^(cambia-control|por-qu[eé]|riesgo)$/i;
const RENGLON_DE_CIERRE = /^(?:Cierra|Closes)(?:[ \t]*:|[ \t]+T-\d)/i;
function declaraEn(lineas) {
  let abierto = null;
  const dice = () => abierto !== null && /[\p{L}\p{N}]/u.test(abierto.join(' '));
  for (const linea of lineas) {
    const m = /^([\p{L}][\p{L}-]*):\s*(.*?)\s*$/u.exec(linea);
    const clave = m && CLAVE_EXPLICA.test(m[1]);
    if (clave || (m && m[1].includes('-')) || RENGLON_DE_CIERRE.test(linea) || !linea.trim()) {
      if (dice()) return true;
      abierto = clave && /^cambia-control$/i.test(m[1]) ? [m[2]] : null;
      continue;
    }
    if (abierto) abierto.push(linea.trim());
  }
  return dice();
}
function printChanges(a) {
  if (a.sinListaSensible) console.log(`base-controls: la base no trae ${SENSITIVE_LIST}: lo sensible del freno local no pide la constancia (no aplica)`);
  if (!a.changed.length) {
    console.log('base-controls: el pedido no cambia ningún archivo de regla ni workflow del inventario');
    // declarar sin nada que firmar no frena: la constancia no tendría qué anclar. Se dice, por si el control que la sesión
    // cambió no es de los que mide esta revisión
    if (a.declara.length) console.log(`⚠️ base-controls: aviso — el pedido declara un cambio de control (Cambia-control:) y no cambia ningún archivo de control que esta revisión mida (${a.declara.join(', ')}): no hay nada que firmar`);
    return;
  }
  console.log(`base-controls: reglas que cambia el pedido (${a.changed.length}):`);
  for (const p of a.changed) console.log(describeChange(a.root, p, a.owner.get(p) || 'regla', a.mb, a.tip).join('\n'));
}

// ── la alarma a posteriori ───────────────────────────────────────────────────────────────────────────────────────────
function alarm(a) {
  const ar = opt('--alarm-range');
  let from; let to = a.base;
  if (ar) {
    const m = /^(.+?)\.\.(.+)$/.exec(ar);
    const f = m && resolveCommit(a.root, m[1]); const t = m && resolveCommit(a.root, m[2]);
    if (!f || !t) { console.log(`⚠️ base-controls: aviso — --alarm-range ${ar} no resuelve: la alarma a posteriori NO miró nada`); return; }
    from = f; to = t;
  } else {
    // desde donde el pedido salió de la base (con el merge de GitHub, desde su segundo padre)
    const r = git(a.root, ['merge-base', a.base, a.prHead || a.tip], { allowFail: true });
    if (r.status !== 0) { console.log('⚠️ base-controls: aviso — no encuentro dónde salió el pedido de la base: la alarma a posteriori NO miró nada'); return; }
    from = trimNl(r.stdout);
  }
  if (from === to) return;
  const approvals = readApprovals(a.root, a.base, approvalFiles(a.inv));
  // cada archivo una vez: su versión final contra la del comienzo del tramo
  for (const w of a.workflows) {
    const before = blobOf(a.root, from, w.path); const after = blobOf(a.root, to, w.path);
    if (before === after || approvedEntry(approvals, w.path, after || 'borrado')) continue;
    const last = trimNl(git(a.root, ['log', '-1', '--format=%H', `${from}..${to}`, '--', w.path], { allowFail: true }).stdout || '') || to;
    console.log(`⚠️ base-controls: aviso — main trajo ${w.path} en ${short(last)} sin constancia del dueño. Revisá qué cambió (git diff ${short(from)} ${short(to)} -- ${w.path}); si está bien, lo firma el dueño: desde una sesión se corre este comando solo y él lo aprueba con su click en el cuadro de opciones o su «aprobado»: ${lanzadorDeLaFirma(null)} approve --root <repo> --file ${w.path} --rev ${short(to)}`);
  }
  for (const p of [...a.rules].sort()) {
    if (!p.endsWith('.json') || blobOf(a.root, from, p) === blobOf(a.root, to, p)) continue;
    const d = jsonDiff(show(a.root, from, p), show(a.root, to, p));
    if (!d) { console.log(`⚠️ base-controls: aviso — no pude comparar ${p} (main lo cambió y no es JSON válido de un lado): la alarma NO lo contó`); continue; }
    const adds = d.filter((x) => x.sign === '+');
    if (!adds.length) continue;
    console.log(`⚠️ base-controls: main trajo, mientras el pedido estaba abierto: ${p}: ${adds.length} suma(s)`);
    for (const x of adds) console.log(`      + ${safe(x.line)}`);
  }
}

// ── los comandos ─────────────────────────────────────────────────────────────────────────────────────────────────────
// --ref, o sin él el árbol de trabajo tal cual (lo versionado y lo nuevo que no ignora .gitignore), como un árbol de git
function refOrWorkTree(root, rev) {
  if (rev) {
    if (!resolveCommit(root, rev)) notRun(`${rev} no resuelve a un commit en ${root}`);
    return rev;
  }
  const idx = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'base-controls-idx-')), 'index');
  const env = { GIT_INDEX_FILE: idx };
  if (resolveCommit(root, 'HEAD')) git(root, ['read-tree', 'HEAD'], { env });
  git(root, ['add', '-A', '.'], { env });
  const tree = trimNl(git(root, ['write-tree'], { env }).stdout);
  fs.rmSync(path.dirname(idx), { recursive: true, force: true });
  return tree;
}
function cmdCheckInventory() {
  const rootArg = opt('--root'); if (!rootArg) usage(2);
  const root = path.resolve(rootArg);
  const rev = refOrWorkTree(root, opt('--ref'));
  const read = readInventory(root, rev);
  if (read.missing) notRun(`${rev} no trae ${INVENTORY}`);
  if (read.error) notRun(`${INVENTORY} no se lee: ${read.error}`);
  const problems = inventoryProblems(root, rev, read.inv);
  for (const p of problems) console.log(`❌ base-controls: ${p}`);
  console.log(problems.length ? `❌ base-controls: el inventario no cuadra (${problems.length})` : `✅ base-controls: el inventario cuadra con ${read.inv.hook} (${read.inv.controls.length} controles)`);
  process.exit(problems.length ? 1 : 0);
}

// El CODEOWNERS de los controles: cada archivo que esta revisión cuenta como control (las reglas, el código que corre
// cada control, los workflows y las constancias del inventario) y los patrones de lo sensible, con los dueños de
// «code_owners» del inventario. Sale del mismo cálculo que la revisión, así que la marca de la plataforma y lo que acá
// es un control son lo mismo. Límite: lo sensible por cargar un nombre de la lista («requires_sensitive») no se nombra.
// Con --check <archivo>, sale 1 si el archivo no es el que da el cálculo, y dice cómo escribirlo.
const CODEOWNERS_HEAD = [
  '# Los controles del arnés: un pedido que toca uno pide la aprobación del dueño del código.',
  '# Lo escribe scripts/ci/run-base-controls.sh code-owners, desde scripts/ci/controls-from-base.json y',
  '# scripts/lib/sensitive-paths.json: no se edita a mano.',
  '',
];
function codeownersText(root, rev, inv) {
  const owners = Array.isArray(inv.code_owners) ? inv.code_owners.filter((o) => typeof o === 'string' && /^@[\w.-]+(\/[\w.-]+)?$/.test(o)) : [];
  if (!owners.length || owners.length !== (inv.code_owners || []).length) notRun('«code_owners» del inventario va con una lista de dueños, como ["@usuario"] o ["@org/equipo"]');
  const r = resolveInventory(root, rev, inv);
  const rutas = new Set([...r.rules, ...r.workflows.map((w) => w.path), ...approvalFiles(inv), '.github/CODEOWNERS']);
  const sens = show(root, rev, SENSITIVE_LIST);
  if (sens !== null) {
    let j;
    try { j = JSON.parse(sens); } catch (e) { notRun(`${SENSITIVE_LIST} no es JSON válido (${e.message})`); }
    for (const g of (j && j.sensitive) || []) for (const p of (g && g.paths) || []) if (typeof p === 'string') rutas.add(p);
  }
  const raras = [...rutas].filter((p) => /[\s#\\!\[\]]/.test(p));
  if (raras.length) notRun(`estas rutas no se pueden escribir en un CODEOWNERS: ${raras.map(safe).join(', ')}`);
  return [...CODEOWNERS_HEAD, ...[...rutas].sort().map((p) => `/${p} ${owners.join(' ')}`)].join('\n') + '\n';
}
function cmdCodeowners() {
  const rootArg = opt('--root'); if (!rootArg) usage(2);
  const root = path.resolve(rootArg);
  const ref = opt('--ref');
  const rev = refOrWorkTree(root, ref);
  const donde = ref ? short(ref) : 'el árbol de trabajo';
  const read = readInventory(root, rev);
  if (read.missing) notRun(`${donde} no trae ${INVENTORY}`);
  if (read.error) notRun(`${INVENTORY} no se lee: ${read.error}`);
  const text = codeownersText(root, rev, read.inv);
  const check = opt('--check');
  if (!check) { process.stdout.write(text); return; }
  let actual = null;
  try { actual = fs.readFileSync(path.resolve(root, check), 'utf8'); } catch (e) { actual = null; }
  if (actual === text) { console.log(`✅ base-controls: ${check} cuadra con los controles (${donde})`); return; }
  console.log(`❌ base-controls: ${check} no cuadra con los controles (${donde})${actual === null ? ' (no existe)' : ''}. Se escribe con: bash scripts/ci/run-base-controls.sh code-owners --root . > ${check}`);
  process.exit(1);
}

// La lista para la copia propia del pre-commit de otro repo: los guiones del inventario del arnés que su gancho público
// llama y la copia no, uno por renglón. Uno que el arnés no trae frena (sale 1 y lo nombra): ese control no podría correr.
function cmdUnnamed() {
  const hookArg = opt('--hook'); const harnessArg = opt('--harness');
  if (!hookArg || !harnessArg) usage(2);
  const harness = path.resolve(harnessArg);
  const pub = path.resolve(opt('--public-hook') || path.join(harness, '.githooks', 'pre-commit-checks'));
  const read = (f, what) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return notRun(`no pude leer ${what} (${f}): ${e.code || e.message}`); } };
  const real = (f) => { try { return fs.realpathSync(f); } catch (_) { return path.resolve(f); } };
  if (real(pub) === real(hookArg)) notRun(`el gancho público (${pub}) es la misma copia: no hay a quién pedirle los controles que no nombra`);
  let inv;
  try { inv = JSON.parse(read(path.join(harness, INVENTORY), 'el inventario del arnés')); } catch (e) { notRun(`el inventario del arnés no se lee: ${e.message}`); }
  if (!inv || !Array.isArray(inv.controls)) notRun('el inventario del arnés no trae «controls»');
  const listed = new Map(inv.controls.filter((c) => c && typeof c.script === 'string').map((c) => [c.script, c]));
  // un gancho que llama al atajo de un nombre viejo (declarado en el mapa de renombres del arnés) llama a su destino
  let renames = [];
  try { renames = JSON.parse(fs.readFileSync(path.join(harness, 'scripts', 'lib', 'renames.json'), 'utf8')).entries || []; } catch (_) { renames = []; }
  const control = (p) => {
    if (listed.has(p)) return p;
    let shim = null;
    try { shim = fs.readFileSync(path.join(harness, p), 'utf8'); } catch (_) { return null; }
    const target = shimTarget(shim);
    return target && listed.has(target) && renames.some((e) => e && e.kind === 'file' && e.old === p && e.new === target) ? target : null;
  };
  const named = new Set([...scriptsCalledByHook(read(path.resolve(hookArg), 'la copia del pre-commit'))].map(control).filter(Boolean));
  // se pide con el nombre que usa el gancho público, que es el que su filtro reconoce
  const unnamed = [...scriptsCalledByHook(read(pub, 'el gancho público'))]
    .filter((s) => { const c = control(s); return c && c !== SELF && !named.has(c); }).sort();
  const missing = unnamed.filter((s) => !fs.existsSync(path.join(harness, s)) && (listed.get(s) || {}).optional !== true);
  if (missing.length) {
    for (const s of missing) console.log(`falta ${s} en el arnés (${harness}): ese control no podría correr`);
    process.exit(1);
  }
  for (const s of unnamed) if (fs.existsSync(path.join(harness, s))) console.log(s);
  process.exit(0);
}

/**
 * La cuenta única de la firma de un pedido: qué tiene que firmar el dueño y si lo firmó. La usan la revisión (`run`) y
 * `approval-state`, que es a quien le preguntan el re-encolado de fondo y «¿listo para encolar?». Con dos cuentas, uno
 * daba por listo lo que al otro le faltaba firmar (T-1596, T-1685, T-1688).
 *
 *   inBase              las huellas de las constancias que ya están en la base
 *   unproven, ajenas    las constancias que no cuentan: por delegación y sin probar, y las nuevas de una copia ajena
 *   faltan, signed      lo que falta firmar, y si está firmado entero
 *   viaMain()           la constancia del dueño que cubre lo que trajo main, o null (corre el clasificador de la base)
 *   firmaSiempre        lo cambiado que firma en cada cambio; `mustSign`, todo, si el pedido lo declara y la regla frena
 */
function firmaDelPedido(a, work) {
  // una aprobación por delegación nueva (su hash no está en la base) ya no vale, salvo la refirma tras traer main que el
  // clasificador de la base comprueba sobre el pedido, para estas mismas entradas y a partir de esa constancia del dueño
  const approvals = readApprovals(a.root, a.tip, approvalFiles(a.inv));
  const inBase = baseApprovalHashes(a.root, a.base);
  let classifier;
  const refreshHolds = (x) => {
    if (x.clase !== REFRESH || x.hash !== a.hash || !inBase) return false;
    if (classifier === undefined) classifier = classifierOfBase(a.root, a.base, work);
    if (!classifier || typeof classifier.classify !== 'function') return false;
    const c = classifier.classify({ root: a.root, base: a.base, tip: a.prHead || a.tip, entries: a.entries, approvals, baseHashes: inBase });
    return !!c && c.clase === REFRESH && c.refirma_de === x.refirma_de;
  };
  const unproven = approvals.filter((x) => x.via === 'delegacion' && !(inBase && inBase.has(x.hash)) && !refreshHolds(x));
  // en un pedido de una copia ajena, todas las que no están en la base, también las por delegación (su motivo de siempre
  // no sale en un pedido así)
  const ajenas = deCopiaAjena ? approvals.filter((x) => !(inBase && inBase.has(x.hash))) : [];
  unproven.push(...ajenas.filter((x) => !unproven.includes(x)));
  const valen = approvals.filter((x) => !unproven.includes(x));
  // firmado: la constancia de la lista entera (la línea tiene que cuadrar: el hash del cambio, y sus reglas son las que dan
  // ese hash), o cada archivo cubierto por las firmas por archivo (T-1025). Lo que falta firmar es lo único que la refirma
  // tras traer main tiene que explicar
  const faltan = faltanFirmar(a.entries, firmasPorArchivo(valen, inBase, fichasDelPedido(a.root, a.mb, a.prHead || a.tip), a.entries, cambiaDelPedidoConBlob(a)));
  const signed = (a.entries.length > 0 && !faltan.length)
    || valen.some((x) => x && x.hash === a.hash && Array.isArray(x.rules) && hashOf(x.rules) === a.hash);
  const viaMain = () => (signed ? null : refreshedFrom(a, work, valen, inBase, faltan));
  // el pedido que declara un cambio de control (`Cambia-control:`) anuncia la constancia: con la regla del inventario de
  // la base en «block» se exige para todo lo que cambia; en «shadow», sólo se anota lo que habría frenado
  const reglaDeclarada = declaredRule(a.inv);
  const declara = a.declara.length > 0 && a.changed.length > 0 && !!reglaDeclarada;
  const declarado = declara && reglaDeclarada.block;
  const firmaSiempre = a.changed.filter((p) => a.signOnChange.has(p));
  const mustSign = declarado ? a.changed.slice() : firmaSiempre;
  return { inBase, unproven, ajenas, faltan, signed, viaMain, reglaDeclarada, declara, declarado, firmaSiempre, mustSign };
}

/**
 * `approval-state`: ¿le falta a esta punta la constancia del dueño? Un renglón JSON, `{ estado, archivos, exige, motivo? }`,
 * con la misma cuenta que `run` y sin correr ninguna pasada:
 *
 *   no-aplica       la base no trae inventario de controles
 *   no-hace-falta   el pedido no cambia ningún archivo de control
 *   firmada         cada archivo de control está firmado tal como está en la punta
 *   falta           cambia algo que firma siempre, o declara un cambio de control, y no está firmado
 *   depende         cambia controles sin firma, y la revisión la pide sólo si la base frena: eso lo mide `run`
 *
 * `exige`: si la revisión exige hoy la constancia (sin la pausa y sin la aprobación en la plataforma). Con `depende` y
 * `exige`, el verde de la CI ya contestó que no hacía falta; sin `exige`, ese verde no dice nada de la firma. Un pedido que
 * declara el cambio es `falta` aunque su regla esté en sombra: él mismo anunció la firma. Sale 0 con el renglón; lo que no
 * se pudo medir sale sin él, como en los demás comandos (9, o 1 con un choque).
 */
function cmdApprovalState() {
  const rootArg = opt('--root'); const baseArg = opt('--base');
  if (!rootArg || !baseArg || !opt('--range')) usage(2);
  const decir = (o) => console.log(JSON.stringify(o));
  const base = fs.existsSync(rootArg) ? resolveCommit(path.resolve(rootArg), baseArg) : null;
  if (base && readInventory(path.resolve(rootArg), base).missing) { decir({ estado: 'no-aplica', archivos: [], exige: false }); return; }
  const a = analyze();
  const exige = !approvalByPlatform(a.inv) && !pausedUntil(a.inv);
  if (!a.changed.length) { decir({ estado: 'no-hace-falta', archivos: [], exige }); return; }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'base-controls-'));
  try {
    const f = firmaDelPedido(a, work);
    const pide = f.firmaSiempre.length > 0 || f.declara;
    if (a.desparejos.length && pide) decir({ estado: 'falta', archivos: a.desparejos, exige, motivo: DESPAREJOS(a.desparejos) });
    else if (f.signed || f.viaMain()) decir({ estado: 'firmada', archivos: a.changed, exige });
    else decir({ estado: pide ? 'falta' : 'depende', archivos: f.faltan.map((e) => e.path), exige });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function cmdRun() {
  const a = analyze();
  const outArg = opt('--out');
  const work = outArg ? (fs.mkdirSync(outArg, { recursive: true }), fs.mkdtempSync(path.join(path.resolve(outArg), 'base-controls-'))) : fs.mkdtempSync(path.join(os.tmpdir(), 'base-controls-'));
  const reasons = [];
  try {
    console.log(`base-controls: base ${short(a.base)} · ancestro ${short(a.mb)} · punta ${short(a.tip)}${a.mezclado ? ` (el pedido ${short(a.prHead)} mezclado con la base)` : a.prHead ? ` (merge; el pedido es ${short(a.prHead)})` : ''} · los controles y su regla salen de la base`);
    // el inventario: el de la base contra la base (sus guiones están), y el del pedido contra el pedido (sus controles nuevos tienen entrada)
    const paused = pausedUntil(a.inv);
    if (paused) console.log(`⚠️ base-controls: la exigencia de la constancia del dueño está APAGADA hasta ${paused} (UTC), por «control_change_paused_until» del inventario de la base: un cambio de control entra sin ella. Después de esa hora la vuelve a exigir sola.`);
    const baseProblems = inventoryProblems(a.root, a.base, a.inv);
    const tipRead = readInventory(a.root, a.tip);
    // con la aprobación en la plataforma, lo cubre la regla de la base sin hora: el pedido que la prende lo mide la base
    const platform = approvalByPlatform(a.inv);
    if (platform) console.log('⚠️ base-controls: un cambio de control no pide la constancia del dueño: lo aprueba el dueño del código en la plataforma (CODEOWNERS), por «control_change_approval» del inventario de la base');
    const pauseCovers = platform || (!!paused && !extendsPause(a.inv, tipRead, paused));
    if (paused && !platform && !pauseCovers) console.log(`⚠️ base-controls: el pedido alarga la pausa de la constancia, le deja la aprobación a la plataforma, saca algo que la base cuida o deja el inventario sin leer: la pausa no lo cubre, y un cambio de control pide la constancia del dueño.`);
    // Un problema de la base que el pedido deja bien no frena: cuando el público suma un control que la copia propia del
    // hook del privado no llama, todo pedido del privado frenaría, también el que lo arregla. Se mira con el inventario
    // DE LA BASE sobre el árbol del pedido: sacar el control del inventario del pedido no lo arregla. Sin un inventario
    // del pedido que se lea, frena todo como siempre.
    // Se perdona sólo «ningún paso corre X», y sólo si el pedido no cambia ningún archivo de control salvo el hook, ni el
    // mapa de renombres: así no puede llamar al control y vaciarlo en el mismo pedido, ni llamarlo por un atajo nuevo. Un
    // guion que falta no se perdona (el pedido lo traería con cualquier contenido).
    const RENOMBRES = 'scripts/lib/renames.json';
    const soloElHook = a.changed.every((f) => f === a.inv.hook) && blobOf(a.root, a.mb, RENOMBRES) === blobOf(a.root, a.tip, RENOMBRES);
    const sigueEnElPedido = new Set(tipRead.inv ? inventoryProblems(a.root, a.tip, a.inv, a.base) : baseProblems);
    const arreglados = soloElHook ? baseProblems.filter((p) => p.startsWith('ningún paso corre ') && !sigueEnElPedido.has(p)) : [];
    const quedan = baseProblems.filter((p) => !arreglados.includes(p));
    for (const p of arreglados) console.log(`· base-controls: inventario de la base — ${p} (el pedido lo arregla)`);
    for (const p of quedan) console.log(`❌ base-controls: inventario de la base — ${p}`);
    if (quedan.length) reasons.push('el inventario de la base no cuadra');
    if (tipRead.inv) {
      const tipProblems = inventoryProblems(a.root, a.tip, tipRead.inv, a.base);
      // los nombres y rutas salen del inventario del pedido: un salto de línea no arma una línea propia
      for (const p of tipProblems) console.log(`❌ base-controls: inventario del pedido — ${safe(p)}`);
      if (tipProblems.length) reasons.push('el inventario del pedido no cuadra');
    } else {
      console.log(`· base-controls: el pedido no trae un inventario que se lea (${safe(tipRead.error || 'borrado')}): corre el de la base`);
    }
    printChanges(a);

    // la pasada de la base y la del pedido
    const armed = armPair(a, work, [...a.rules], `la regla de la base ${short(a.base)}`);
    let baseRes; let prRes;
    if (armed.same) {
      console.log('base-controls: la regla de la base y la del pedido son la misma: una sola pasada');
      prRes = runPass(a, work, `base ${short(a.base)} = pedido`, a.tip, a.mb);
      baseRes = prRes;
    } else {
      baseRes = runPass(a, work, `base ${short(a.base)}`, armed.tip, armed.base);
      prRes = runPass(a, work, `pedido ${short(a.tip)}`, a.tip, a.mb);
    }
    // lo que la base tiene y el pedido borra, y los workflows con las marcas de la base
    const baseProblemsOfPr = [];
    for (const p of a.changed) if (blobOf(a.root, a.base, p) && !blobOf(a.root, a.tip, p)) baseProblemsOfPr.push(`el pedido borra ${p}, que la base tiene`);
    for (const w of a.workflows) {
      const text = show(a.root, a.tip, w.path);
      if (text === null) { if (!w.optional && !blobOf(a.root, a.base, w.path)) baseProblemsOfPr.push(`${w.path} no está en el pedido`); continue; }
      for (const s of w.must_contain || []) if (!text.includes(s)) baseProblemsOfPr.push(`${w.path} ya no trae la base (falta «${s}»)`);
    }
    console.log(`${baseProblemsOfPr.length ? '❌' : '✅'} base-controls: workflows y borrados${baseProblemsOfPr.length ? ' — rojo' : ''} (base ${short(a.base)})`);
    for (const p of baseProblemsOfPr) console.log(`     ${p}`);

    // ninguna pasada corrió (todas «no aplica», o el inventario no trae): no se midió nada, y eso no es verde
    if (!baseRes.length) reasons.push('no corrió ninguna pasada del inventario desde la base: no medido no es verde');
    const prRed = prRes.some((r) => !r.ok);
    // Con dos o más archivos de regla cambiados, una lista puede aflojar lo que trae otro archivo de regla del mismo
    // pedido: permite algo nuevo del código de un control o de otra lista. La pasada de la base devuelve los dos a la base
    // y no ve lo nuevo. Una pasada más por cada lista que la base tiene: sólo ésa en su versión de la base y todo lo demás
    // del pedido; si frena y la del pedido pasa, esa lista afloja algo y pide la constancia. Se vuelven de a una las
    // listas, no el código: un control y su biblioteca cambian juntos, y uno solo en la base se rompe sin aflojar nada
    const reglas = new Set(a.rules);
    const esLista = (p) => /\.(json|jsonl|ya?ml|txt)$/i.test(p);
    const enLaPunta = a.changed.filter((p) => reglas.has(p) && blobOf(a.root, a.tip, p));
    const listas = enLaPunta.filter((p) => esLista(p) && blobOf(a.root, a.base, p));
    let unaRed = false;
    const baseYaFrena = baseRes.some((r) => !r.ok) || baseProblemsOfPr.length > 0;
    if (!armed.same && !prRed && !baseYaFrena && enLaPunta.length >= 2) {
      for (const p of listas) {
        const una = armPair(a, work, [p], `la base ${short(a.base)} sólo en ${p}`);
        if (runPass(a, work, `la base ${short(a.base)} sólo en ${safe(p)}`, una.tip, una.base).some((r) => !r.ok)) { unaRed = true; break; }
      }
    }
    const baseRed = baseYaFrena || unaRed;
    // una pasada con «not_covered_by_approval» (la regla del cuadro del dueño) mira las constancias mismas: si la tapara una
    // constancia, una escrita a mano junto con el cambio que la deja pasar se aprobaría sola. Su rojo en la base es rojo
    const sinConstancia = new Set((a.inv.passes || []).filter((p) => p && p.not_covered_by_approval === true).map((p) => p.name));
    const rojoSinConstancia = baseRes.filter((r) => !r.ok && sinConstancia.has(r.name)).map((r) => r.name);
    // mezclado con la base, el pedido trae también lo que main endureció: el rojo puede venir de ahí, no del pedido
    if (prRed) reasons.push(`la pasada del pedido frena: ${prRes.filter((r) => !r.ok).map((r) => r.name).join(', ')}${a.mezclado ? ' (se midió mezclado con la base: el rojo puede venir de una regla que main endureció; traé main para verlo en tu rama)' : ''}`);
    // qué falta firmar y qué constancia no cuenta: la misma cuenta que contesta `approval-state`
    const firma = firmaDelPedido(a, work);
    const { inBase, unproven, ajenas } = firma;
    // un pedido de una copia ajena del repo (un fork; lo marca la CI con TYCON_FROM_FORK): su constancia se escribió en
    // la máquina de otra persona, con su freno o sin ninguno, y no hay llave que diga quién la aprobó. Sólo valen las que ya
    // están en la base; una nueva no firma nada y es rojo: la firma del dueño va por una rama del repo
    if (ajenas.length) reasons.push(`el pedido viene de una copia ajena del repo y trae constancias nuevas: no cuentan, porque se escribieron en la máquina de otra persona (${ajenas.map((x) => short(x.hash)).join(', ')}). La firma del dueño va por una rama del repo: se reabre el pedido con sus commits y la constancia se firma ahí`);
    if (unproven.length && !inBase) reasons.push(`no pude leer las constancias de la base ${short(a.base)}: una aprobación por delegación no se da por buena sin compararla (${unproven.map((x) => short(x.hash)).join(', ')})`);
    else if (unproven.length && !deCopiaAjena) reasons.push(`una aprobación por delegación nueva ya no vale: el dueño la firma con su click en la ventana o en el cuadro (${unproven.map((x) => short(x.hash)).join(', ')})`);
    if (rojoSinConstancia.length) reasons.push(`la pasada de la base ${rojoSinConstancia.join(', ')} frena, y ninguna constancia la tapa: mira las constancias mismas, así que corre siempre con el código de la base (una constancia del pedido tiene que traer el cuadro del dueño; se firma de nuevo con el comando de la firma)`);
    let approved = false;
    let refreshedOf = null;
    let approvedByPause = false;
    const { signed, reglaDeclarada, declara, declarado, firmaSiempre, mustSign } = firma;
    if (declara && !declarado && !baseRed && !prRed && !firmaSiempre.length && !pauseCovers) {
      const viaMain = firma.viaMain();
      if (!signed && !viaMain) console.log(`⚠️ base-controls: sombra (T-575) — habría frenado: el pedido declara un cambio de control (Cambia-control: en ${a.declara.join(', ')}) sin la constancia del dueño: ${a.changed.join(', ')}. ${shadowNote(reglaDeclarada)}`);
    }
    if ((baseRed || mustSign.length) && !prRed && deCopiaAjena && a.changed.length) {
      // una copia ajena que afloja un control no entra con ninguna constancia, tampoco con una que ya está en la base (un
      // control devuelto a un contenido que el dueño firmó una vez saldría aprobado): se mezcla por una rama del repo
      reasons.push(`el pedido viene de una copia ajena del repo y afloja un control (${a.changed.join(', ')}): ninguna constancia lo cubre en un pedido así. Se reabre en una rama del repo, con sus commits, y la firma del dueño va ahí`);
    } else if ((baseRed || mustSign.length) && !prRed && a.desparejos.length) {
      reasons.push(DESPAREJOS(a.desparejos));
    } else if ((baseRed || mustSign.length) && !prRed) {
      if (a.changed.length) {
        // sin línea para este hash: la constancia del dueño cubre lo que trajo main, si el clasificador de la base lo comprueba
        const viaMain = firma.viaMain();
        if (viaMain) refreshedOf = viaMain;
        // la pausa hace lo que haría la constancia: sigue a la pasada de la base con lo del pedido, que tiene que dar verde
        const byPause = !signed && !viaMain && pauseCovers;
        if (!signed && !viaMain && !byPause && a.noFolder.length) {
          reasons.push(NO_FOLDER(a.noFolder, a.hayCarpeta));
        } else if (!signed && !viaMain && !byPause && declarado && !baseRed && !a.changed.some((p) => a.signOnChange.has(p))) {
          reasons.push(`el pedido declara un cambio de control (Cambia-control: en ${a.declara.join(', ')}) sin la constancia del dueño: ${a.changed.join(', ')}. Hasta que llegue no entra, tampoco por la cola.${antesDeLaFirma(a)} La firma, desde una sesión, con el click del dueño en el cuadro de opciones o su «aprobado» (con el guion del arnés instalado si el repo no trae este): ${signCommand('<repo>', a.entries, a.approvalsOut, a.baseArg)}`);
        } else if (!signed && !viaMain && !byPause) {
          reasons.push(`el pedido afloja un control sin la constancia del dueño: ${a.changed.join(', ')}.${antesDeLaFirma(a)} La firma, desde una sesión, con el click del dueño en el cuadro de opciones o su «aprobado» (con el guion del arnés instalado si el repo no trae este): ${signCommand('<repo>', a.entries, a.approvalsOut, a.baseArg)}`);
        } else {
          // con la constancia: la regla de la base menos lo aprobado, que va en su versión del pedido; tiene que dar verde
          const rest = [...a.rules].filter((p) => !a.changed.includes(p));
          const ap = armPair(a, work, rest, `la regla de la base ${short(a.base)} y lo aprobado del pedido`);
          const apRes = runPass(a, work, `base ${short(a.base)} con lo aprobado`, ap.tip, ap.base);
          if (apRes.some((r) => !r.ok)) reasons.push(`la constancia cubre ${a.changed.join(', ')}, pero la base sigue frenando con eso aprobado: el rojo viene de otra regla (una que main endureció); el pedido tiene que ponerse al día`);
          else { approved = true; approvedByPause = byPause; }
        }
      } else {
        reasons.push('la base frena lo que trae el pedido (una regla que main endureció: el pedido tiene que ponerse al día)');
      }
    } else if (baseRed) {
      reasons.push(`la pasada de la base frena: ${[...baseRes.filter((r) => !r.ok).map((r) => r.name), ...(baseProblemsOfPr.length ? ['workflows y borrados'] : [])].join(', ')}`);
    }
    alarm(a);
    if (reasons.length) {
      for (const r of reasons) console.log(`❌ base-controls: rojo — ${r}`);
      process.exitCode = 1;
    } else if (approvedByPause && platform) {
      console.log(`✅ base-controls: cambio de control sin constancia, lo aprueba el dueño del código en la plataforma: ${a.changed.join(', ')}`);
    } else if (approvedByPause) {
      console.log(`✅ base-controls: cambio de control sin constancia, por la pausa hasta ${paused} (UTC): ${a.changed.join(', ')}`);
    } else if (approved && refreshedOf) {
      console.log(`✅ base-controls: cambio de control aprobado: ${a.changed.join(', ')} (constancia del dueño ${refreshedOf.slice(0, 12)} más lo que trajo main: sin firma nueva)`);
    } else if (approved) {
      console.log(`✅ base-controls: cambio de control aprobado: ${a.changed.join(', ')} (constancia del dueño ${a.hash.slice(0, 12)})`);
    } else if (a.changed.length) {
      console.log('✅ base-controls: verde — la base y el pedido pasan: entra sin constancia');
    } else {
      console.log('✅ base-controls: verde');
    }
  } catch (e) {
    console.log(`no pude correr: ${e.message}`);
    process.exitCode = NOT_RUN;
  } finally {
    git(a.root, ['worktree', 'prune'], { allowFail: true });
    if (!outArg) fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * `sensitive --root <dir> --ref <rev> --files-from <archivo>`: de las rutas del archivo (una por renglón), las que piden
 * la constancia del dueño por lo sensible en `rev`, con su motivo, en JSON. Con la lista de `rev`. Lo usa la prueba de
 * paridad con save-ok.js.
 */
function cmdSensitive() {
  const rootArg = opt('--root'); const ref = opt('--ref'); const from = opt('--files-from');
  if (!rootArg || !ref || !from) usage(2);
  if (!fs.existsSync(rootArg)) notRun(`--root ${rootArg} no existe`);
  const root = path.resolve(rootArg);
  const rev = resolveCommit(root, ref);
  if (!rev) notRun(`${ref} no resuelve a un commit en ${root}`);
  const lista = sensitiveOf(root, rev);
  if (!lista) notRun(`${short(rev)} no trae ${SENSITIVE_LIST}`);
  let rutas;
  try { rutas = fs.readFileSync(from, 'utf8').split('\n').map((l) => l.replace(/\r$/, '')).filter(Boolean); } catch (e) { notRun(`no pude leer ${from} (${e.code || e.message})`); }
  const out = [];
  for (const p of rutas) {
    const motivo = sensitiveReason(root, rev, p, lista);
    if (motivo) out.push({ path: p, motivo });
  }
  console.log(JSON.stringify(out));
}

const DESPAREJOS = (ps) => `el pedido y main cambian la misma regla (${ps.map(safe).join(', ')}): la firma ancla lo que tiene tu rama, y ahí no está lo de main. Traé main y pedí la firma después`;
function cmdPending() {
  const a = analyze();
  const banco = firmaDelBanco(a);
  // con desparejos no hay comando de ninguna firma: lo firmado no sería lo medido
  const controles = pendingDeControles(a, banco);
  if (controles !== 'desparejos') avisoDelBanco(a, banco, controles === 'la-cubre-el-banco');
}

// Los ganchos con casos en el banco de la base (scripts/controls-bench/cases/hooks/ de la base): la ruta de cada guion,
// como la nombra scripts/ci/bench-against-base.js (`${TCG}/…`, `${SKILLS}/…` o la copia `${FIXTURE}/tcg/…`). Un caso
// que no se lee queda en `problemas`
const BENCH_CASES = 'scripts/controls-bench/cases/hooks/';
function benchHookPath(script) {
  const m = /^\$\{(?:TCG|SKILLS)\}\/(.+)$/.exec(String(script || '')) || /^\$\{FIXTURE\}\/tcg\/(.+)$/.exec(String(script || ''));
  return m ? path.posix.normalize(m[1]) : null;
}
function ganchosDelBanco(root, base) {
  const ganchos = new Set();
  const problemas = [];
  const list = git(root, ['ls-tree', '-z', '--name-only', base, '--', BENCH_CASES], { allowFail: true });
  if (list.status !== 0) return { ganchos, problemas: ['no pude listar los casos del banco de la base'] };
  for (const f of list.stdout.split('\0').filter((x) => x.endsWith('.json'))) {
    let raw;
    try { raw = JSON.parse(show(root, base, f)); } catch (_) { problemas.push(f); continue; }
    for (const h of Array.isArray(raw && raw.hooks) ? raw.hooks : [raw || {}]) {
      for (const s of [h.script, ...(Array.isArray(h.cases) ? h.cases.map((c) => c && c.script) : [])]) {
        const p = benchHookPath(s);
        if (p) ganchos.add(p);
      }
    }
  }
  return { ganchos, problemas };
}

// Si el pedido toca un gancho con casos en el banco de la base, el banco de la CI (scripts/ci/bench-against-base.js) puede
// pedir la constancia del dueño sobre TODO lo que cambia el pedido, no sólo sobre los archivos de control. Sin este aviso
// la sesión pedía la firma de los archivos de control y se enteraba de la segunda recién con la CI en rojo: otro click
// del dueño. Acá se avisa y se arma ya ese comando, con las mismas entradas que arma el banco (todo lo que cambia, salvo
// las constancias). Sólo mira el guion del gancho, no lo que carga: por eso dice «puede». La firma del banco es de la
// lista entera de lo que cambia, y cubre también los archivos de control (firmasPorArchivo, T-2190): cuando trae cada
// entrada de control que falta, con su blob, es la única que se pide
// lo que pide el banco: null si el pedido no toca un gancho con casos en el banco de la base; si no, lo que hace falta
// para el aviso (`problemas`, `tocados`, `files`, `todas`, `entries` sin firmar, `yaEsta`) o `{ problemas }` solo
function firmaDelBanco(a) {
  const rev = a.prHead || a.tip;
  const { ganchos, problemas } = ganchosDelBanco(a.root, a.base);
  if (!ganchos.size) return { problemas };
  // dónde lee las constancias el banco: las del inventario de la base. Sin ninguna declarada el banco usa su carpeta de
  // siempre, que este guion no repite: ahí no se arma el comando
  const files = approvalFiles(a.inv);
  const cambia = cambiaDelPedido(a);
  if (!cambia) return { problemas, noLeido: true };
  const tocados = cambia.filter((p) => ganchos.has(p));
  if (!tocados.length) return { problemas };
  if (!files.length) return { problemas, tocados, sinCarpeta: true };
  const todas = cambia.map((p) => ({ path: p, blob: blobOf(a.root, rev, p) || 'borrado' }));
  const hashTodas = hashOf(todas);
  // como el banco: la constancia del dueño de la lista entera, o cada archivo firmado por él con su blob (T-1025); se pide
  // sólo lo que falta
  const delDueno = readApprovals(a.root, rev, files).filter((x) => x.via === undefined && x.clase === undefined && x.by === 'dueño');
  const entries = faltanFirmar(todas, firmasPorArchivo(delDueno, baseApprovalHashes(a.root, a.base), fichasDelPedido(a.root, a.mb, rev), todas));
  const yaEsta = !entries.length || delDueno.some((x) => x.hash === hashTodas && Array.isArray(x.rules) && hashOf(x.rules) === hashTodas);
  return { problemas, tocados, files, todas, entries, yaEsta };
}
// ¿la firma del banco trae cada entrada de control que falta, con su mismo blob? Entonces es la única que se pide
const bancoCubre = (banco, faltan) => !!(banco && banco.entries && !banco.yaEsta)
  && !banco.entries.some((e) => /::|##|[\x00-\x1f\x7f]/.test(e.path))
  && faltan.every((f) => banco.entries.some((e) => e.path === f.path && e.blob === f.blob));
function avisoDelBanco(a, banco = firmaDelBanco(a), cubreControles = false) {
  const { problemas = [] } = banco;
  if (problemas.length) console.log(`ℹ️ base-controls: no pude leer ${problemas.length === 1 ? 'un caso' : `${problemas.length} casos`} del banco de la base (${problemas.slice(0, 3).map(safe).join(', ')}): sus ganchos no entran en el aviso del banco`);
  if (banco.noLeido) { console.log('ℹ️ base-controls: no pude leer lo que cambia el pedido (git diff): el aviso del banco no se arma'); return; }
  if (!banco.tocados) return;
  if (banco.sinCarpeta) { console.log('ℹ️ base-controls: el pedido toca un gancho con casos en el banco de la base, pero el inventario de la base no declara dónde van las constancias: si el banco pide su firma, el comando lo da él'); return; }
  const { tocados, files, todas, entries, yaEsta } = banco;
  const hash = hashOf(entries);
  const nombres = `${tocados.slice(0, 3).map(safe).join(', ')}${tocados.length > 3 ? ` y ${tocados.length - 3} más` : ''}`;
  if (yaEsta) { console.log(`base-controls: el pedido toca un gancho con casos en el banco de la base (${nombres}), y el dueño ya firmó todo lo que cambia el pedido: el banco no pide otra firma por eso`); return; }
  console.log(cubreControles
    ? `⚠️ base-controls: el pedido toca un gancho con casos en el banco de la base (${nombres}): una sola firma, la de los archivos del pedido que el dueño todavía no firmó (${entries.length} de ${todas.length}), cubre al banco y a los archivos de control`
    : `⚠️ base-controls: el pedido toca un gancho con casos en el banco de la base (${nombres}): el banco puede pedir una firma sobre los archivos del pedido que el dueño todavía no firmó (${entries.length} de ${todas.length}), además de la de los archivos de control. Si la CI la pide («banco de la base»), es ésta, y se puede pedir junto con la otra`);
  if (entries.some((e) => /::|##|[\x00-\x1f\x7f]/.test(e.path))) { console.log(`base-controls: una ruta del pedido no se puede mostrar tal cual en un comando: la firma del banco se arma a mano con ${entries.length} archivo(s) (${hash})`); return; }
  const out = files.find(isApprovalDir) || files[0];
  console.log(`${cubreControles ? 'la firma (la de los controles y la del banco en una' : 'la firma del banco (los archivos del pedido sin firmar'}, huella ${hash.slice(0, 12)}): ${signCommand(a.root, entries, out, a.baseArg, { guion: guionParaFirmar() })}`);
}

// La parte de `pending` de los archivos de control. Devuelve 'desparejos' cuando no hay comando que dar
function pendingDeControles(a, banco = null) {
  printChanges(a);
  if (!a.changed.length) { console.log('base-controls: no hay nada que firmar'); return null; }
  if (a.desparejos.length) { console.log(`base-controls: ${DESPAREJOS(a.desparejos)}`); return 'desparejos'; }
  console.log(`hash: ${a.hash}`);
  if (a.noFolder.length) { console.log(`base-controls: ${NO_FOLDER(a.noFolder, a.hayCarpeta)}`); return null; }
  // las constancias del dueño (sin `via`) de lo commiteado, con el archivo de donde salió cada una
  const rev = a.prHead || a.tip;
  const todas = [];
  for (const file of approvalFiles(a.inv)) {
    for (const x of readApprovals(a.root, rev, [file])) todas.push({ x, file });
  }
  const deDueno = todas.filter(({ x }) => x.via === undefined);
  // una de este mismo cambio que no es del dueño: se dice por qué no cuenta, así nadie la da por buena
  for (const { x, file } of todas) {
    if (x.via !== undefined && x.hash === a.hash) console.log(`base-controls: hay una constancia de este cambio en ${safe(file)}, pero es por delegación: no cuenta como la firma del dueño`);
  }
  // la constancia de este mismo cambio ya está: la sesión que lee esto no tiene que pedir la firma otra vez
  const mismo = deDueno.find(({ x }) => x.hash === a.hash && Array.isArray(x.rules) && hashOf(x.rules) === a.hash);
  if (mismo) {
    const donde = isApprovalDir(mismo.file) ? `${mismo.file}${a.hash}.json` : mismo.file;
    console.log(`base-controls: no hace falta firmar: el dueño ya firmó este mismo cambio (${safe(donde)}); la revisión vuelve a pasar los controles con ella`);
    return null;
  }
  // cada archivo ya firmado con su blob, en constancias que agregó el pedido (T-1025): no se firma otra vez
  const inBase = baseApprovalHashes(a.root, a.base);
  const faltan = faltanFirmar(a.entries, firmasPorArchivo(deDueno.map(({ x }) => x), inBase, fichasDelPedido(a.root, a.mb, rev), a.entries, cambiaDelPedidoConBlob(a)));
  if (!faltan.length) {
    console.log('base-controls: no hace falta firmar: el dueño ya firmó cada archivo tal como está (en constancias de este pedido); traer main o un commit que no toca lo firmado no las vence');
    return null;
  }
  if (faltan.length < a.entries.length) console.log(`base-controls: el dueño ya firmó ${a.entries.length - faltan.length} de los ${a.entries.length} archivos tal como están: falta firmar ${faltan.map((e) => safe(e.path)).join(', ')} (huella ${hashOf(faltan)})`);
  // lo firmado más lo que trajo main: la revisión lo acepta con la constancia que ya está, sin firma nueva
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'base-controls-'));
  let deMain = null;
  try { deMain = refreshedFrom(a, work, deDueno.map(({ x }) => x), inBase, faltan); } finally { fs.rmSync(work, { recursive: true, force: true }); }
  if (deMain) { console.log(`base-controls: no hace falta firmar: es lo que el dueño firmó (${deMain.slice(0, 12)}) más lo que trajo main, con fusión limpia`); return null; }
  // si la revisión la va a exigir: siempre que cambie un archivo que firma siempre; si no, sólo cuando los controles de
  // la base dan rojo con el pedido, y eso lo mide `run`, que corre las dos pasadas. Sin esto, el hash de arriba se lee
  // como «hay que firmar» aunque el pedido entre sin constancia
  const siempre = a.changed.filter((p) => a.signOnChange.has(p));
  const regla = a.declara.length ? declaredRule(a.inv) : null;
  console.log(regla && regla.block
    ? `base-controls: la revisión va a exigir la constancia: el pedido declara un cambio de control (Cambia-control: en ${a.declara.join(', ')}), y hasta que llegue no entra, tampoco por la cola`
    : regla && !siempre.length
    ? `base-controls: el pedido declara un cambio de control (Cambia-control: en ${a.declara.join(', ')}): la regla que pide su constancia está en sombra: la revisión todavía no la exige. ${shadowNote(regla)}`
    : siempre.length
    ? `base-controls: la revisión va a exigir la constancia: cambia ${siempre.join(', ')}, que firma siempre`
    : 'base-controls: la revisión exige la constancia sólo si los controles de la base dan rojo con el pedido (lo mide `run`); con las dos pasadas en verde no la pide, salvo otro rojo (el inventario, una delegación sin probar)');
  // el cuadro de la firma muestra sólo la explicación del commit más nuevo: si hay de antes que el dueño no va a ver, la
  // sesión se entera ACÁ, antes de pedir la firma, y reescribe la explicación entera (sin esto se enteraba sólo el dueño)
  // sin saber si la revisión va a pedir la firma, la explicación se pide en condicional: escribir «Cambia-control:» en un
  // pedido que entra solo lo vuelve un pedido que declara un cambio de control, y eso sí pide la firma
  const aviso = avisoDeTapadas(a, { exigida: !!((regla && regla.block) || siempre.length) });
  if (aviso) console.log(`${/^(Antes|Si la revisión)/.test(aviso) ? '⚠️' : 'ℹ️'} base-controls: ${aviso}`);
  const guion = guionParaFirmar();
  if (guion && guion !== selfPath()) console.log(`base-controls: la firma va con el guion del arnés instalado (${guion}): con el de esta copia el freno de las constancias la frena`);
  if (EN_WINDOWS) console.log(`base-controls: en Windows la firma desde una pestaña entra por node (${ENTRADA_DE_NODE}, al lado del guion): con bash el click en el cuadro no se puede comprobar`);
  // la del banco trae cada archivo de control que falta con su blob: una sola firma, la de abajo (T-2190)
  if (bancoCubre(banco, faltan)) { console.log('base-controls: la firma de los archivos de control va en la del banco, más abajo: una sola firma cubre las dos'); return 'la-cubre-el-banco'; }
  const firma = signCommand(a.root, faltan, a.approvalsOut, a.baseArg, { guion });
  console.log(`la firma, desde la sesión (el dueño la aprueba en la ventana de permiso, o, donde la ventana no llega, con su click en el cuadro de opciones o su «aprobado»): ${firma}`);
  // sin nombrar los archivos: la que sirve cuando el comando de arriba lo frena otro freno (el de producción frena todo
  // comando que nombre la puerta, también dentro de --entries)
  console.log(`o, sin nombrar los archivos (la lista la arma el guion desde el pedido): ${signCommandByRange(a.root, a.approvalsOut, a.baseArg, opt('--range'), hashOf(faltan), { guion })}`);
  return null;
}

// Lo que el cuadro de la firma tapa de las vueltas anteriores, con el mismo lector que el cuadro (explicacionDe, del
// mismo árbol que este guion) y el rango de la firma por huella: lo que devuelve `explicacionDe`, `null` si el pedido
// no explica nada, o `{ noMedido: '<por qué>' }` si no se pudo leer (no saber no frena, pero se dice)
function explicacionesTapadas(root, base, tip) {
  let S = null;
  try { S = require(path.join(process.env.BASE_CONTROLS_SELF_DIR || '', '..', 'lib', 'signature-sources.js')); } catch (_) { return { noMedido: 'no pude cargar el lector de las explicaciones' }; }
  if (!S || typeof S.explicacionDe !== 'function') return { noMedido: 'el lector de las explicaciones de este árbol es de una versión anterior' };
  if (!base || !tip) return { noMedido: 'falta la base o la punta del pedido' };
  try {
    const e = S.explicacionDe(root, { rango: [base, tip], primerPadre: true });
    return e === undefined ? { noMedido: 'git no pudo leer los commits del pedido' } : e;
  } catch (_) { return { noMedido: 'el lector de las explicaciones falló' }; }
}

// El aviso para la sesión que va a pedir la firma, o null si no hay nada que decirle. Empieza con «Antes» cuando le pide
// algo (el pedido no explica nada, o la explicación más nueva es de un commit con cambios y tapa otras: falta la entera). Si la entera ya
// está en un commit sin cambios, a lo sumo cuenta lo que el dueño va a leer: no pide otro commit, así no se repite sin fin
function avisoDeTapadas(a, { exigida = true } = {}) {
  const e = explicacionesTapadas(a.root, a.base, a.prHead || a.tip);
  // sin ninguna explicación el cuadro de la firma sale vacío («el cambio no explica qué hace»): se pide ahora (T-829);
  // en condicional si todavía no se sabe si la revisión va a pedir la firma
  if (!e) return `${exigida ? 'Antes de pedir la firma' : 'Si la revisión pide la firma (lo dice `run`), antes de pedirla'}, escribí en un commit vacío nuevo las líneas Cambia-control:, Por-que: y Riesgo: (qué cambia del control, por qué y cuánto arriesga): el cuadro de la firma las lee de los commits del pedido, no de otro archivo, y sin ellas le muestra al dueño un cuadro vacío`;
  if (e.noMedido) return `no pude medir si el cuadro de la firma tapa explicaciones de commits anteriores (${e.noMedido}): miralo en el historial del pedido antes de pedir la firma`;
  if (!e.entera && e.reemplazadas > 0) {
    return `Antes de pedir la firma, escribí en un commit vacío nuevo la explicación entera del pedido (Cambia-control, Por-que y Riesgo), y en Riesgo repetí tal cual cada riesgo de antes que siga valiendo: el cuadro de la firma va a mostrar sólo la explicación del commit más nuevo, y hay ${e.reemplazadas} de antes que el dueño no ve${e.conCambios ? ` (${e.conCambios} de commits con cambios, que explican otra cosa)` : ''}`;
  }
  if (e.altoAntes) return 'el cuadro le va a decir al dueño que una vuelta anterior declaró un riesgo ALTO que la explicación más nueva no trae. Si sigue valiendo, repetilo tal cual en su Riesgo; si ya no vale, no hace falta nada: el dueño lo lee y decide';
  if (e.otroRiesgoAntes) return `el cuadro le va a decir al dueño que una vuelta anterior declaró otro riesgo («${safe(e.otroRiesgoAntes)}»${e.otrosRiesgosAntes > 1 ? `, y ${e.otrosRiesgosAntes - 1} más` : ''}) que la explicación más nueva no repite. Si sigue valiendo, repetilo tal cual en su Riesgo; si ya no vale, no hace falta nada: el dueño lo lee y decide`;
  return null;
}

// El mismo aviso dentro del rojo de la revisión, antes del comando de la firma: la sesión que lo copia de ahí sin pasar
// por `pending` se entera igual
// En la CI este guion corre desde una copia suelta, sin el lector al lado: ahí no se puede medir, y el rojo manda a
// `pending`, que corre en la máquina de la sesión con el lector y lo dice
function antesDeLaFirma(a) {
  const e = explicacionesTapadas(a.root, a.base, a.prHead || a.tip);
  if (e && e.noMedido) return ' Ojo: antes de pedir la firma corré `pending` en la copia del pedido: dice si el cuadro de la firma tapa explicaciones de commits anteriores.';
  const aviso = avisoDeTapadas(a);
  return aviso ? ` Ojo: ${aviso.replace(/^Antes/, 'antes')}.` : '';
}

// la ventana nueva de Windows (skills/tycon-pipeline/scripts/lib/runtime-waiver.js, del mismo árbol que este guion)
function waiverLib() {
  try { return require(path.join(process.env.BASE_CONTROLS_SELF_DIR || '', '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'runtime-waiver.js')); } catch (_) {
    if (process.platform !== 'win32') return null;
    console.error('🔒 run-base-controls approve --terminal: en Windows la firma se da en una ventana nueva, y no encuentro su biblioteca al lado de este guion: no se firmó nada.');
    process.exit(2);
  }
}

// En Windows la terminal no se lee: el comando corre otra vez en una ventana nueva, y ahí se firma con tres palabras al azar
function approveInNewWindow(rw, root, out, entries, clasificar) {
  if (process.env[rw.MARCA_VENTANA] !== '1') {
    console.error('🪟 Abro una ventana nueva para la firma: seguí ahí.');
    process.env.BASE_CONTROLS_WINDOW_ARGS = JSON.stringify([cmd, ...rest]);
    // adentro, node lee el programa de un archivo y no de la entrada, que queda para la consola
    // el código de la ventana no alcanza: firmó si la constancia está escrita
    const dest = path.join(root, isApprovalDir(out) ? `${out}${hashOf(entries)}.json` : out);
    const leer = () => { try { return fs.readFileSync(dest, 'utf8'); } catch (_) { return null; } };
    const antes = leer();
    const v = rw.abrirVentana({ script: path.join(process.env.BASE_CONTROLS_SELF_DIR || '', 'run-base-controls-window.js'), args: [cmd], titulo: 'Firma del dueño' });
    if (v.estado !== 'cerrada') { console.error(`🔒 run-base-controls approve: ${v.estado === 'vencida' ? `la ventana venció a los ${v.tope} s sin firmar${v.pid ? ` (la ventana arrancó: pid ${v.pid})` : ''}` : `no pude abrir la ventana (${v.motivo})`}: no se firmó nada.`); process.exit(1); }
    const despues = leer();
    const firmo = despues !== null && (isApprovalDir(out) || despues !== antes);
    if (v.codigo === 0 && !firmo) { console.error('🔒 run-base-controls approve: la ventana se cerró sin escribir la constancia: no se firmó nada.'); process.exit(1); }
    process.exit(v.codigo === 0 ? 0 : (v.codigo || 1));
  }
  if (!rw.hasTty()) { console.error('🔒 run-base-controls approve --terminal: en Windows firma sólo la ventana nueva que abre este comando: no se firmó nada.'); process.exit(2); }
  rw.dentroDeLaVentana();
  console.error('Vas a firmar, como dueño, este cambio de control:');
  for (const e of entries) console.error(`   ${safe(e.path)} (blob ${short(e.blob)})`);
  console.error(`La firma va a: ${safe(out)}${isApprovalDir(out) ? `${hashOf(entries)}.json` : ''}`);
  if (!rw.confirmarFrase({})) { console.error('run-base-controls approve: no se firmó nada.'); process.exit(1); }
  writeApproval(root, out, entries, withApprovalRecord(approvalLine(entries), { codigo: 0, via: 'terminal' }, 'control-change'));
  anotarFirmaPorTerminal(root, entries, clasificar);
}

// la firma por la terminal queda en el registro común de firmas, como la de la ventana o el cuadro: así la lista del
// dueño cierra el renglón que dejó el freno para ese pedido. Va con la sesión que lo pidió (`--for-session`) y con la
// clave del pedido, la misma que anotó el freno: cierra sólo ese renglón, no los otros pedidos de controles de la sesión.
// La clave sale del comando sin `--terminal`; en Windows el freno lo anota con la entrada de node, en Mac y Linux con
// este guion. Se anota en la casa de quien firma (la terminal es la de la persona, en su casa; una prueba, en la suya).
// La constancia ya está escrita: lo que no se puede anotar se dice y el pedido sigue en la lista hasta que venza, de
// más y nunca de menos. `clasificar` da la clase de la firma (el cambio de control o la refirma tras traer main); si
// falla, cambio de control, como ante cualquier duda
function anotarFirmaPorTerminal(root, entries, clasificar) {
  const sigue = 'el pedido sigue en la lista del dueño hasta que venza';
  const i = rest.indexOf('--for-session');
  const pedida = i >= 0 ? rest[i + 1] : null;
  if (!pedida || !/^[\w-]+$/.test(pedida)) {
    console.error(`ℹ️ run-base-controls approve: ${i >= 0 ? '--for-session no trae una sesión que se pueda leer' : 'sin --for-session la firma no nombra la sesión que la pidió'}: ${sigue}.`);
    return;
  }
  let c = null;
  try { c = clasificar ? clasificar() : null; } catch (_) { c = null; }
  const firma = c && c.clase === REFRESH ? REFRESH : 'control-change';
  const enWindows = process.platform === 'win32' || process.env.TYCON_WAIVER_PLATFORM === 'win32';
  const palabras = [enWindows ? 'run-base-controls-window.js' : 'run-base-controls.sh', cmd, ...rest.filter((w) => w !== '--terminal')];
  let quien = null;
  try { quien = os.userInfo().username; } catch (_) { quien = null; }
  let r;
  try {
    const lib = path.join(process.env.BASE_CONTROLS_SELF_DIR || '', '..', 'lib');
    const key = require(path.join(lib, 'signature-list.js')).claveDe(firma, pedida, palabras, { cwd: process.cwd() });
    r = require(path.join(lib, 'signature-log.js')).appendSignature({ signature: firma, via: 'terminal', signer: quien, target: pedida, key, reason: entries.map((e) => e.path).join(', '), source: 'run-base-controls.sh', remoteControl: false, home: os.homedir() });
  } catch (e) { r = { ok: false, error: String((e && e.message) || e).split('\n')[0] }; }
  if (!r || !r.ok) console.error(`⚠️ run-base-controls approve: la constancia está escrita, pero la firma no quedó en el registro común de firmas (${(r && r.error) || 'sin respuesta'}): ${sigue}.`);
}

function readFromTty(prompt) {
  let fd;
  try { fd = fs.openSync('/dev/tty', 'r+'); } catch (_) { return null; }
  fs.writeSync(fd, prompt);
  const buf = Buffer.alloc(256); let text = '';
  for (;;) {
    let n = 0;
    try { n = fs.readSync(fd, buf, 0, buf.length, null); } catch (_) { break; }
    if (!n) break;
    text += buf.slice(0, n).toString('utf8');
    if (text.includes('\n')) break;
  }
  fs.closeSync(fd);
  return text.split('\n')[0].trim();
}
// La lista de la firma armada desde el pedido (`--range`), como la arma `pending`, sin que el comando nombre los archivos:
// un comando que nombra la puerta de producción lo frena el freno de producción, y esa firma no se podía dar con un
// click. Lleva `--expect <huella>`, la de la lista que se mostró al pedirla: si el pedido cambió desde entonces, no
// coincide y no se firma nada. La salida de `analyze` va a la de error, para no ensuciar la que lee quien llama.
function entriesFromRange(cmdName) {
  const exp = opt('--expect');
  if (!exp || !/^[0-9a-f]{64}$/.test(exp)) { console.error(`run-base-controls ${cmdName}: con --range va --expect <huella de la lista>, la que da \`pending\`: no se firmó nada.`); process.exit(2); }
  let a = cmdName === 'approve' ? listaDelChequeo() : null;
  if (!a) {
    const log = console.log; console.log = (...x) => console.error(...x);
    try { a = analyze(); } finally { console.log = log; }
  }
  if (!a.entries.length) { console.error(`run-base-controls ${cmdName}: el pedido no cambia ningún archivo de control: no hay nada que firmar.`); process.exit(1); }
  // lo mismo que `pending`: con desparejos (el pedido mezclado con la base cambia lo que se firmaría) no hay comando
  if (a.desparejos.length) { console.error(`run-base-controls ${cmdName}: ${DESPAREJOS(a.desparejos)}: no se firmó nada.`); process.exit(1); }
  // se firma sólo lo que falta (T-1025): lo que el dueño ya firmó con su blob no se vuelve a pedir. La lista del chequeo
  // ya viene así: la armó `entries`. Con la constancia de la lista entera ya en la rama, la lista queda entera: firmarla
  // de nuevo es lo que anota su huella en esta máquina o le suma el cuadro, y eso lo decide `approve` como siempre
  const entera = a.inv && readApprovals(a.root, a.prHead || a.tip, approvalFiles(a.inv)).some((x) => x && x.via === undefined && x.hash === a.hash);
  const lista = a.inv && !entera ? porFirmarDe(a) : a.entries;
  if (!lista.length) {
    console.error(`run-base-controls ${cmdName}: no hace falta firmar: el dueño ya firmó cada archivo tal como está (en constancias de este pedido). No se firmó nada.`);
    process.exit(cmdName === 'approve' ? 0 : 1);
  }
  a = { ...a, entries: lista, hash: hashOf(lista) };
  // 🔴 la lista sale de la punta de --range, y el cuadro muestra el cambio de --root contra --base hasta su HEAD: si no
  // son la misma versión, el dueño vería un cambio y la constancia firmaría otro (con --range apuntado a otra rama). Lo
  // que se firma tiene que ser la punta de la carpeta, como con --entries
  const head = git(a.root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { allowFail: true });
  if (head.status !== 0) { console.error(`run-base-controls ${cmdName}: no pude leer la punta de ${a.root}: no sé si la lista es la del pedido. No se firmó nada.`); process.exit(2); }
  const distintas = a.entries.filter((e) => (blobOf(a.root, 'HEAD', e.path) || 'borrado') !== e.blob);
  if (distintas.length) {
    console.error(`run-base-controls ${cmdName}: la lista del rango no es la punta de ${a.root} (HEAD ${short(trimNl(head.stdout))}): ${distintas.map((e) => safe(e.path)).join(', ')}. No se firmó nada: el rango tiene que terminar en la punta de la carpeta que se firma.`);
    process.exit(1);
  }
  if (a.hash !== exp) {
    console.error(`run-base-controls ${cmdName}: la lista del pedido cambió desde que se pidió la firma (huella ${short(a.hash)}, se pidió ${short(exp)}): no se firmó nada. Pedí el comando de nuevo con \`pending\`.`);
    process.exit(1);
  }
  return a.entries;
}

function cmdApprove() {
  const root = path.resolve(opt('--root') || '.');
  let entries;
  if (!opt('--entries') && !opt('--file') && opt('--range')) entries = entriesFromRange('approve');
  if (opt('--entries')) {
    try { entries = JSON.parse(opt('--entries')); } catch (e) { console.error(`run-base-controls approve: --entries no es JSON: ${e.message}`); process.exit(2); }
    if (!Array.isArray(entries) || !entries.length || entries.some((e) => !e || typeof e.path !== 'string' || typeof e.blob !== 'string')) { console.error('run-base-controls approve: --entries es una lista de {path, blob}'); process.exit(2); }
    // la constancia sólo sirve si firma lo que el pedido trae en su punta: una entrada de otra versión (por ejemplo, la de
    // main, cuando la rama termina en un merge con main) haría firmar algo que la revisión no acepta. Se mira antes que
    // la terminal, así quien prepara el comando también se entera
    const head = git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { allowFail: true });
    if (head.status !== 0) { console.error(`run-base-controls approve: no pude leer la punta de ${root} (no es un repo, o no tiene commits): no sé si las entradas son las del pedido. No se firmó nada.`); process.exit(2); }
    const distintas = entries.filter((e) => (blobOf(root, 'HEAD', e.path) || 'borrado') !== e.blob);
    if (distintas.length) {
      console.error(`run-base-controls approve: las entradas no coinciden con la punta de ${root} (HEAD ${short(trimNl(git(root, ['rev-parse', 'HEAD']).stdout))}): ${distintas.map((e) => `${e.path} (firma ${short(e.blob)}, la punta tiene ${short(blobOf(root, 'HEAD', e.path) || 'borrado')})`).join(', ')}. No se firmó nada: pedí el comando de nuevo con \`pending\` sobre la rama del pedido al día.`);
      process.exit(1);
    }
  }
  // aprobar un control es sólo del dueño: la delegación con la cita ya no vale
  if (rest.includes('--relayed-by')) {
    console.error('🚫 run-base-controls approve: aprobar un control por delegación ya no vale: no se firmó nada. Lo aprueba el dueño en la ventana de permiso o con su click en el cuadro: este comando sin --relayed-by.');
    process.exit(1);
  }
  // con --terminal, o corrido a mano en una terminal, firma la terminal; si no, la ventana de permiso
  const enTerminal = rest.includes('--terminal') || process.env.BASE_CONTROLS_STDIN_INTERACTIVE === '1';
  // con --file la entrada sale de --rev, así que coincide con ella por construcción
  if (!entries && opt('--file')) {
    const p = opt('--file'); const rev = opt('--rev') || 'HEAD';
    entries = [{ path: p, blob: blobOf(root, rev, p) || 'borrado' }];
  } else if (!entries) {
    usage(2);
  }
  const read = readInventory(root, 'HEAD');
  // la ficha que declara el pedido viaja en la constancia: una firma cubre los demás pedidos de esa ficha (T-1025)
  FICHA_DE_LA_FIRMA = fichaDeLaFirma(root);
  const out = opt('--out') || (read.inv && approvalFiles(read.inv)[0]) || '.tycon/control-changes.jsonl';
  // el destino puede salir del inventario del pedido: se mira antes de preguntar, y la persona ve adónde va la firma
  const where = insideRepo(root, out);
  if (where) { console.error(`run-base-controls approve: el destino ${safe(out)} ${where}: no se firmó nada.`); process.exit(2); }
  // firmar lo que se saca de un registro en ese mismo registro le cambia el blob, y la firma no cuadraría nunca
  if (!isApprovalDir(out) && entries.some((e) => e.path === out)) {
    console.error(`run-base-controls approve: la firma de lo que el pedido saca de ${safe(out)} va en una carpeta de constancias (--out <carpeta>/), nunca en ese mismo registro: no se firmó nada.`);
    process.exit(1);
  }
  // la refirma tras traer main ya no se firma (T-949): si el clasificador comprueba que es lo que el dueño firmó más lo que
  // trajo main, con fusión limpia, la revisión lo acepta con la constancia que ya está. No se pide ni se escribe nada
  const clase = classifyApprove(root, entries, read.inv);
  if (clase && clase.clase === REFRESH && typeof clase.refirma_de === 'string') {
    console.log(`base-controls: no hace falta firmar: es lo que el dueño firmó (${clase.refirma_de.slice(0, 12)}) más lo que trajo main, con fusión limpia; la revisión lo acepta sin firma nueva`);
    return;
  }
  if (!enTerminal) { approveByWindow(root, out, entries, clase); return; }
  const rw = waiverLib();
  if (rw && rw.esWindows()) { approveInNewWindow(rw, root, out, entries, () => classifyApprove(root, entries, read.inv)); return; }
  if (process.env.BASE_CONTROLS_STDIN_INTERACTIVE !== '1') {
    console.error('🔒 run-base-controls approve --terminal: pide una terminal interactiva de verdad (la constancia es del dueño, no de un agente). Desde una sesión va sin --terminal: el dueño la aprueba con su click en el cuadro.');
    process.exit(2);
  }
  console.error('Vas a firmar, como dueño, este cambio de control:');
  for (const e of entries) console.error(`   ${safe(e.path)} (blob ${short(e.blob)})`);
  console.error(`La firma va a: ${safe(out)}${isApprovalDir(out) ? `${hashOf(entries)}.json` : ''}`);
  const answer = readFromTty('Escribí «apruebo» para firmarlo: ');
  if (answer === null) { console.error('🔒 run-base-controls approve: no pude abrir /dev/tty: pide una terminal interactiva de verdad.'); process.exit(2); }
  if (answer !== 'apruebo') { console.error('run-base-controls approve: no se firmó nada.'); process.exit(1); }
  writeApproval(root, out, entries, withApprovalRecord(approvalLine(entries), { codigo: 0, via: 'terminal' }, 'control-change'));
  anotarFirmaPorTerminal(root, entries, () => classifyApprove(root, entries, read.inv));
}

// ¿la firma de `approve` es la refirma tras traer main (`refresh-after-main`) o un cambio de control? Sin `--base`, o ante
// cualquier duda, cambio de control
function classifyApprove(root, entries, inv) {
  const base = opt('--base');
  if (!base) return { clase: 'control-change', motivo: 'sin --base no se puede comprobar que sea sólo traer main' };
  const classifier = classifierHere();
  if (!classifier) return { clase: 'control-change', motivo: 'no encuentro el clasificador de la refirma al lado de este guion' };
  const baseC = resolveCommit(root, base);
  if (!baseC) return { clase: 'control-change', motivo: `la base ${safe(base)} no resuelve a un commit` };
  const approvals = inv ? readApprovals(root, 'HEAD', approvalFiles(inv)) : [];
  const baseHashes = baseApprovalHashes(root, baseC);
  if (!baseHashes) return { clase: 'control-change', motivo: `no pude leer las constancias de la base ${safe(base)}` };
  return classifier.classify({ root, base: baseC, tip: 'HEAD', entries, approvals, baseHashes });
}
// ── la cuenta de la noche ─────────────────────────────────────────────────────────────────────────────────────────────
// Las constancias que salieron de `--ref`: cada commit de su primera línea contra su primer padre, con la misma
// comparación que la revisión de un pedido. Qué commits se miran: con `--from <commit>` (la punta que vio la medición
// anterior), los que entraron desde ahí, sin mirar fechas, así que un commit con fecha vieja empujado hoy también cuenta y
// ninguna noche deja un hueco; sin `--from` (la primera medición), los de `--since` a `--until` por fecha. Las rutas
// salen del inventario del padre y del commit, juntos: un commit que saca una carpeta del inventario, o el inventario
// entero, junto con sus constancias, también cuenta. Con la firma del dueño = ese commit suma una constancia del dueño
// (sin `via`, que su padre no tenía) que se sostiene y aprueba esa ruta con lo que quedó (`borrado`, el blob nuevo del archivo, o un registro
// .jsonl al que tampoco le quedan los renglones que se sacaron). Una línea de JSON: `{ medido: true, ref, tip, desde,
// hasta, from, con_firma, sin_firma }` (cada una `[{ commit, path }]`), o `{ medido: false, motivo }` y sale 3: lo que no
// se pudo mirar nunca se dice como cero.
function cmdRemovedApprovals() {
  const root = path.resolve(opt('--root') || '.');
  const ref = opt('--ref') || 'main';
  const since = opt('--since'); const until = opt('--until'); const from = opt('--from');
  // los avisos de las constancias que no firman nada no se imprimen: la salida es sólo el JSON
  console.log = () => {};
  const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  const noMedido = (motivo) => { say({ medido: false, ref, desde: since, hasta: until, from, motivo }); process.exit(3); };
  if (!from && (!since || Number.isNaN(Date.parse(since)))) noMedido('sin --from, --since pide una fecha');
  if (until && Number.isNaN(Date.parse(until))) noMedido('--until pide una fecha');
  const tip = resolveCommit(root, ref);
  if (!tip) noMedido(`${ref} no resuelve a un commit en ${root}`);
  let rango;
  if (from) {
    const desde = resolveCommit(root, from);
    if (!desde) noMedido(`la punta de la medición anterior (${short(from)}) no está en la historia que hay (¿un clon recortado?)`);
    const anc = git(root, ['merge-base', '--is-ancestor', desde, tip], { allowFail: true });
    if (anc.status === 1) noMedido(`la punta de la medición anterior (${short(from)}) ya no está en la línea de ${ref}: la historia se reescribió`);
    if (anc.status !== 0) noMedido(`no pude comparar la medición anterior con ${ref} (${(anc.stderr || '').trim().split('\n')[0]})`);
    rango = [`${desde}..${tip}`];
  } else {
    rango = [`--since=${since}`, ...(until ? [`--until=${until}`] : []), tip];
  }
  const log = git(root, ['rev-list', '--first-parent', ...rango], { allowFail: true });
  if (log.status !== 0) noMedido(`no pude leer la historia de ${ref} (${(log.stderr || '').trim().split('\n')[0]})`);
  const con = []; const sin = [];
  for (const c of trimNl(log.stdout).split('\n').filter(Boolean).reverse()) {
    // el primer padre que dice el commit; en un clon recortado puede no estar, y entonces ese commit no se pudo mirar
    const obj = git(root, ['cat-file', '-p', c], { allowFail: true });
    if (obj.status !== 0) noMedido(`no pude leer el commit ${short(c)}`);
    const m = /^parent ([0-9a-f]{40,64})$/m.exec(obj.stdout);
    if (!m) continue;   // el primer commit de la historia no saca nada
    const parent = resolveCommit(root, m[1]);
    if (!parent) noMedido(`la historia de ${ref} no llega al padre de ${short(c)} (¿un clon recortado?)`);
    const files = [];
    for (const rev of [parent, c]) {
      const read = readInventory(root, rev);
      if (read.error) noMedido(`el inventario de ${short(rev)} no se lee: ${read.error}`);
      if (read.inv) for (const f of approvalFiles(read.inv)) if (!files.includes(f)) files.push(f);
    }
    if (!files.length) continue;
    const ch = approvalChanges(root, parent, c, files);
    if (!ch.ok) noMedido(ch.why);
    if (!ch.changed.length) continue;
    // sólo cuentan las constancias del dueño que entraron en ese mismo commit: una vieja que aprobó otra versión de un
    // registro no puede tapar un borrado posterior
    const yaEstaban = new Set(readApprovals(root, parent, files).map((x) => x.hash));
    const delDueno = readApprovals(root, c, files).filter((x) => x.via === undefined && !yaEstaban.has(x.hash));
    for (const p of ch.changed) {
      const firmado = ch.before.lines.has(p)
        ? registroFirmado(root, delDueno, p, missingLines(ch.before.lines.get(p), ch.after.lines.get(p)))
        : approvedEntry(delDueno, p, ch.after.files.get(p) || 'borrado');
      (firmado ? con : sin).push({ commit: c, path: p });
    }
  }
  say({ medido: true, ref, tip, desde: since || null, hasta: until || null, from: from || null, con_firma: con, sin_firma: sin });
}
// ¿Una constancia del dueño aprueba que se saquen esos renglones de un registro .jsonl? Aprueba el registro con un blob
// (el de la punta del pedido que firmó, que puede no ser el que quedó en main si main sumó renglones después) al que
// tampoco le quedan esos renglones, o con el registro borrado. Lo que no se puede leer no aprueba
function registroFirmado(root, aprobaciones, p, sacados) {
  for (const a of aprobaciones) {
    for (const r of a.rules || []) {
      if (!r || r.path !== p) continue;
      if (r.blob === 'borrado') return true;
      if (!/^[0-9a-f]{40,64}$/.test(r.blob)) continue;
      const t = git(root, ['cat-file', 'blob', r.blob], { allowFail: true });
      if (t.status !== 0) continue;
      const quedan = new Set(t.stdout.split('\n').filter((l) => l.trim()));
      if (sacados.every((l) => !quedan.has(l))) return true;
    }
  }
  return false;
}

// la lista de la firma de `--range` y su huella, en JSON: la lee el cuadro del freno de firmas (signature-sources.js).
// Con su sello: los commits de los que salió, para que el chequeo previo de la misma decisión la reuse
function cmdEntries() {
  // el sello, antes y después de armar la lista: si algo se movió mientras se armaba, no hay sello y nadie la reusa
  const antes = selloDelRango();
  const entries = entriesFromRange('entries');
  const sello = antes && antes === selloDelRango() ? antes : null;
  process.stdout.write(`${JSON.stringify({ entries, hash: hashOf(entries), sello })}\n`);
}

// Los commits de los que sale la lista de una firma por rango: la carpeta, la base, las dos puntas del rango y la punta de
// la carpeta, resueltos ahora. null si alguno no resuelve. Los commits no cambian: con el mismo sello, `analyze` arma la
// misma lista
function selloDelRango() {
  const rootArg = opt('--root'); const baseArg = opt('--base'); const range = opt('--range');
  const m = rootArg && baseArg && range ? /^(.+?)\.\.\.(.+)$/.exec(range) : null;
  if (!m) return null;
  const root = path.resolve(rootArg);
  const revs = [baseArg, m[1], m[2], 'HEAD'].map((r) => resolveCommit(root, r));
  return revs.every(Boolean) ? JSON.stringify([root, ...revs]) : null;
}

// El chequeo previo del freno (TYCON_SIGN_PRECHECK) de una firma por rango trae la lista que el freno ya armó para su
// cuadro en la misma decisión (BASE_CONTROLS_PRECHECK_LIST, `{ entries, sello }`), y no se vuelve a armar: eran unos
// segundos del reloj del freno (fila A10). Se reusa sólo con el sello de ahora: si un commit se movió, se arma de nuevo.
// Nunca fuera del chequeo, ni en la terminal: lo que firma se arma siempre desde el pedido. Lo que sigue (la huella del
// comando, la punta de la carpeta) se comprueba igual sobre la lista reusada
function listaDelChequeo() {
  if (process.env.TYCON_SIGN_PRECHECK !== '1' || !process.env.BASE_CONTROLS_PRECHECK_LIST) return null;
  if (rest.includes('--terminal') || process.env.BASE_CONTROLS_STDIN_INTERACTIVE === '1') return null;
  let l = null;
  try { l = JSON.parse(process.env.BASE_CONTROLS_PRECHECK_LIST); } catch (_) { return null; }
  if (!l || typeof l.sello !== 'string' || !Array.isArray(l.entries) || !l.entries.length) return null;
  if (l.entries.some((e) => !e || typeof e.path !== 'string' || !e.path || typeof e.blob !== 'string' || !e.blob)) return null;
  if (l.sello !== selloDelRango()) return null;
  const entries = l.entries.map((e) => ({ path: e.path, blob: e.blob }));
  return { root: path.resolve(opt('--root')), entries, hash: hashOf(entries), desparejos: [] };
}

function cmdClassify() {
  const root = path.resolve(opt('--root') || '.');
  let entries;
  if (!opt('--entries') && !opt('--file') && opt('--range')) entries = entriesFromRange('classify');
  else try { entries = JSON.parse(opt('--entries') || ''); } catch (e) { console.error(`run-base-controls classify: --entries no es JSON: ${e.message}`); process.exit(2); }
  // la salida es sólo el JSON: los avisos de las constancias que no firman nada no se imprimen acá
  const log = console.log; console.log = () => {};
  let c;
  try { c = classifyApprove(root, entries, readInventory(root, 'HEAD').inv); } finally { console.log = log; }
  process.stdout.write(`${JSON.stringify(c)}\n`);
}

// desde una sesión: vale sólo si el dueño dijo «Sí» en la ventana de permiso a este mismo comando
// (scripts/lib/owner-window.js, del mismo árbol que este guion), o con su click en el cuadro; si no, no se firma.
// La refirma tras traer main no llega acá: `approve` la acepta sin firma antes. Una aprobación por delegación sólo
// escribe la línea de la refirma si el guion la vuelve a clasificar igual que el registro
function approveByWindow(root, out, entries, c) {
  // el comando entero de la terminal: lo dice la negativa sólo si el guion corre fuera de la herramienta (owner-window.js)
  const terminal = `${signCommand(root, entries, out, opt('--base'), { guion: selfPath(), conBash: true })} --terminal`;
  let ow = null;
  let porQue = '';
  try { ow = require(path.join(process.env.BASE_CONTROLS_SELF_DIR || '', '..', 'lib', 'owner-window.js')); } catch (e) { ow = null; porQue = ` (${String((e && e.message) || e).split('\n')[0]})`; }
  if (!ow) { console.error(`run-base-controls approve: no encuentro la ventana de permiso al lado de este guion${porQue}: no se firmó nada. Corré el guion del arnés instalado, que la trae.`); process.exit(1); }
  // el guion, tal como lo lanzó la consola: este proceso es el del .sh (node lo reemplazó con exec) o, si la consola
  // lanzó la entrada de node, el de esa entrada, que node deja en sus argumentos con su ruta entera
  const porLaEntrada = path.basename(String(process.argv[1] || '')) === ENTRADA_DE_NODE;
  const argv = [porLaEntrada ? process.argv[1] : path.join(process.env.BASE_CONTROLS_SELF_DIR, 'run-base-controls.sh'), cmd, ...rest];
  const sesion = process.env.CLAUDE_CODE_SESSION_ID || process.env.TYCON_SESSION_ID || process.env.CODEX_SESSION_ID || undefined;
  const firma = c && c.clase === REFRESH ? REFRESH : 'control-change';
  // la constancia que ya está en la carpeta se mira antes de la firma: después, el «Sí» del dueño no escribiría nada
  const antes = () => { const y = yaEnLaCarpeta(root, out, entries); return y ? { codigo: 1, motivo: y } : null; };
  const r = ow.exigir({ firma, argv, resumen: entries.map((e) => e.path).join(', '), propia: sesion, antes, terminal });
  if (r.codigo !== 0) { console.error(`run-base-controls approve: ${r.motivo}: no se firmó nada.`); process.exit(1); }
  if (r.via !== 'delegacion') {
    let by = 'dueño';
    try { by = require(path.join(process.env.BASE_CONTROLS_SELF_DIR, '..', 'lib', 'delegated-signing.js')).signerOf(r); } catch (_) { /* sin la biblioteca, el de siempre */ }
    // `firmada`: la refirma que el freno no pudo comprobar y le pidió al dueño como cambio de control se firma como lo
    // que aprobó (owner-window.js `exigir`). La constancia es la misma del dueño; cambia la firma de su registro
    writeApproval(root, out, entries, withApprovalRecord(approvalLine(entries, by), r, r.firmada || firma));
    return;
  }
  const reg = r.registro || {};
  if (firma !== REFRESH || reg.firma !== REFRESH || reg.refirma_de !== c.refirma_de || typeof reg.maquina !== 'string' || !reg.maquina || typeof reg.sesion !== 'string' || !reg.sesion) {
    console.error(`run-base-controls approve: la refirma no da lo mismo que el registro de la ventana (${safe(c ? c.motivo : 'sin clase')}): no se firmó nada. Va a la ventana o al cuadro del dueño: el mismo comando, sin la delegación.`);
    process.exit(1);
  }
  writeApproval(root, out, entries, withApprovalRecord(refreshLine(entries, c.refirma_de, reg.maquina, reg.sesion), r, firma));
}

// la biblioteca de las huellas de las constancias y la carpeta de estado de esta cuenta, o null si no están al lado
function huellasDeLaMaquina() {
  try {
    const dir = process.env.BASE_CONTROLS_SELF_DIR || '';
    const lib = require(path.join(dir, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'control-change-prints.js'));
    const stateDir = require(path.join(dir, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(os.homedir());
    return { lib, stateDir };
  } catch (e) { return { error: String((e && e.message) || e).split('\n')[0] }; }
}

// la huella de lo que escribió approve, en el registro de esta máquina: el freno de la consola la pide antes de commitear
// o empujar la constancia. Sin poder anotarla, se dice: la constancia ya está escrita y se firma de nuevo para anotarla
function anotarHuella(root, rel, texto) {
  const h = huellasDeLaMaquina();
  try {
    if (h.error) throw new Error(h.error);
    h.lib.anotar({ stateDir: h.stateDir, repo: root, archivo: rel, texto });
  } catch (e) {
    console.error(`⚠️ run-base-controls approve: la constancia quedó escrita, pero no pude anotar su huella en esta máquina (${e.message}): el freno la va a frenar antes del commit o del empuje. Firmala de nuevo para anotarla.`);
  }
}

// ¿esta máquina ya tiene la huella de este texto? Sin poder mirar, «no»: la firma se pide de nuevo y la anota
function huellaAnotada(texto) {
  const h = huellasDeLaMaquina();
  if (h.error) return false;
  const c = h.lib.conocidas(h.stateDir);
  return !c.error && c.huellas.has(h.lib.huellaDe(texto));
}

// La biblioteca del cuadro del dueño al lado de este guion, o null
function cuadroLib() {
  try { return require(path.join(process.env.BASE_CONTROLS_SELF_DIR || '', '..', 'lib', 'signed-record-approval.js')); } catch (_) { return null; }
}
// ¿el texto (una línea de un registro, o el archivo de una carpeta) trae un cuadro que corresponde a esa constancia? Fuera
// del catálogo del cuadro, o sin la biblioteca, sí: no hay nada que reescribir
function traeCuadro(rel, texto) {
  const lib = cuadroLib();
  return !lib || lib.verificar({ ruta: rel, texto }).ok;
}
// Desde dónde una constancia es del pedido: el ancestro común con la base (--base, o origin/main). Una constancia sin
// cuadro que ya está ahí no se reescribe: la regla del cuadro mira sólo lo nuevo, y cambiar una del ancestro pide otra
// firma. null si no se sabe: entonces tampoco se reescribe
function ancestroDeLaBase(root) {
  for (const b of [opt('--base'), 'origin/main'].filter(Boolean)) {
    const c = resolveCommit(root, b);
    if (!c) continue;
    const mb = git(root, ['merge-base', c, 'HEAD'], { allowFail: true });
    if (mb.status === 0 && trimNl(mb.stdout)) return trimNl(mb.stdout);
  }
  return null;
}
// ¿se puede reescribir con su cuadro el archivo `rel` de una carpeta, que ya trae la firma de este cambio sin el cuadro?
// Sólo si es del pedido (no está en el ancestro con la base)
function carpetaReescribible(root, rel, crudo) {
  if (traeCuadro(rel, crudo)) return false;
  const mb = ancestroDeLaBase(root);
  return !!mb && show(root, mb, rel) === null;
}
// En un registro .jsonl: las líneas del pedido que firman este mismo cambio sin el cuadro se reemplazan por `line`, en el
// lugar de la primera, en vez de sumar otra (la vieja seguiría sin cuadro). Las del ancestro con la base no se tocan.
// true si reescribió; false si no hay nada que reescribir, o `line` tampoco trae el cuadro (la delegación)
function reescribirSinCuadro(root, out, hash, line) {
  if (!cuadroLib() || !cuadroLib().entradaDe(out) || !traeCuadro(out, line)) return false;
  const dest = path.join(root, out);
  let texto;
  try { texto = fs.readFileSync(dest, 'utf8'); } catch (_) { return false; }
  const renglones = texto.split('\n');
  const deEsteCambio = (l) => { try { const o = JSON.parse(l); return !!o && o.hash === hash; } catch (_) { return false; } };
  const candidatas = renglones.map((l, i) => (deEsteCambio(l) && !traeCuadro(out, l) ? i : -1)).filter((i) => i >= 0);
  if (!candidatas.length) return false;
  const mb = ancestroDeLaBase(root);
  if (!mb) {
    console.error(`⚠️ run-base-controls approve: ${safe(out)} ya trae este cambio sin el cuadro, y sin --base ni origin/main no sé si esa línea es del pedido: se suma la nueva y la vieja queda como estaba.`);
    return false;
  }
  // las líneas del ancestro, contando las copias: ésas son de la base
  const enLaBase = new Map();
  for (const l of String(show(root, mb, out) || '').split('\n')) if (l.trim()) enLaBase.set(l, (enLaBase.get(l) || 0) + 1);
  const delPedido = [];
  for (const i of candidatas) {
    const n = enLaBase.get(renglones[i]) || 0;
    if (n) enLaBase.set(renglones[i], n - 1);
    else delPedido.push(i);
  }
  if (!delPedido.length) return false;
  const fuera = new Set(delPedido.slice(1));
  renglones[delPedido[0]] = line;
  fs.writeFileSync(dest, renglones.filter((_, i) => !fuera.has(i)).join('\n'));
  return true;
}

// por qué la firma no escribiría nada en la carpeta de constancias (la de este cambio ya está, o algo con su nombre), o null
function yaEnLaCarpeta(root, out, entries) {
  if (!isApprovalDir(out)) return null;
  const rel = `${out}${hashOf(entries)}.json`;
  let st;
  try { st = fs.lstatSync(path.join(root, rel)); } catch (_) { return null; }
  if (!st.isFile()) return `${safe(rel)} ya existe y no es un archivo común: no hace falta firmar, hay que mirarlo`;
  let prev = null;
  let crudo = '';
  try { crudo = fs.readFileSync(path.join(root, rel), 'utf8'); prev = JSON.parse(crudo); } catch (_) { prev = null; }
  // la misma firma sin su huella en esta máquina (se firmó en otra): firmar de nuevo acá anota la huella sin tocar el archivo
  // sin el cuadro del dueño (escrita por delegación, o antes de que la firma lo registrara): firmar de nuevo la reescribe
  if (prev && holdsUp(prev) && prev.hash === hashOf(entries) && carpetaReescribible(root, rel, crudo)) return null;
  if (prev && holdsUp(prev) && prev.hash === hashOf(entries)) return huellaAnotada(crudo) ? `${safe(rel)} ya trae esta misma firma: no hace falta firmar de nuevo` : null;
  return `${safe(rel)} ya existe y no es esta firma: miralo antes de pedir la firma`;
}

// la constancia en un .jsonl, o un archivo por firma en una carpeta
function writeApproval(root, out, entries, line) {
  if (!isApprovalDir(out)) {
    const dest = path.join(root, out);
    if (reescribirSinCuadro(root, out, hashOf(entries), line)) {
      anotarHuella(root, out, line);
      console.log(`✅ constancia reescrita con el cuadro del dueño en ${out}: la que firmaba este cambio sin el cuadro quedó en su lugar con él; commiteala en el pedido.`);
      return;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.appendFileSync(dest, `${line}\n`);
    anotarHuella(root, out, line);
    console.log(`✅ constancia escrita en ${out}: commiteala en el pedido.`);
    return;
  }
  // un archivo por firma, creado de una vez: lo que ya está no se pisa, ni siquiera con dos firmas a la vez
  const hash = hashOf(entries);
  const rel = `${out}${hash}.json`;
  const dest = path.join(root, rel);
  try {
    fs.mkdirSync(path.join(root, out), { recursive: true });
    fs.writeFileSync(dest, `${line}\n`, { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') {
      // un enlace o una carpeta con ese nombre no es una firma: el lector no lo cuenta, así que no se dice «ya estaba»
      let st = null; try { st = fs.lstatSync(dest); } catch (_) { /* se dice abajo */ }
      if (!st || !st.isFile()) {
        console.error(`run-base-controls approve: ${safe(rel)} ya existe y no es un archivo común (${st ? (st.isSymbolicLink() ? 'un enlace' : 'una carpeta u otra cosa') : 'no lo pude mirar'}): no se tocó y no se firmó nada.`);
        process.exit(1);
      }
      let prev = null; let why = 'no es esta firma';
      try { prev = JSON.parse(fs.readFileSync(dest, 'utf8')); } catch (e2) { why = e2.code ? `no lo pude leer (${e2.code})` : 'no es JSON'; }
      const crudo = prev ? fs.readFileSync(dest, 'utf8') : '';
      if (prev && holdsUp(prev) && prev.hash === hash && traeCuadro(rel, line) && carpetaReescribible(root, rel, crudo)) {
        // la del pedido sin el cuadro del dueño: se reescribe con él, en el mismo archivo
        fs.writeFileSync(dest, `${line}\n`);
        anotarHuella(root, rel, line);
        console.log(`✅ constancia reescrita con el cuadro del dueño en ${rel}: commiteala en el pedido.`);
        return;
      }
      if (prev && holdsUp(prev) && prev.hash === hash) {
        // firmada en otra máquina: con la firma del dueño de acá, se anota su huella sin tocar el archivo
        anotarHuella(root, rel, fs.readFileSync(dest, 'utf8'));
        console.log(`✅ ya estaba firmado: ${rel} trae esta misma firma; no se tocó y su huella quedó anotada en esta máquina.`);
        return;
      }
      console.error(`run-base-controls approve: ${safe(rel)} ya existe y ${why}: no se tocó y no se firmó nada. Miralo antes de seguir.`);
      process.exit(1);
    }
    console.error(`run-base-controls approve: no pude escribir ${safe(rel)} (${e.code || e.message}): no se firmó nada.`);
    process.exit(1);
  }
  anotarHuella(root, rel, line);
  console.log(`✅ constancia escrita en ${rel}: commiteala en el pedido.`);
}

try {
  if (cmd === 'run') cmdRun();
  else if (cmd === 'check-inventory') cmdCheckInventory();
  else if (cmd === 'pending') cmdPending();
  else if (cmd === 'approval-state') cmdApprovalState();
  else if (cmd === 'approve') cmdApprove();
  else if (cmd === 'classify') cmdClassify();
  else if (cmd === 'entries') cmdEntries();
  else if (cmd === 'removed-approvals') cmdRemovedApprovals();
  else if (cmd === 'unnamed') cmdUnnamed();
  else if (cmd === 'sensitive') cmdSensitive();
  else if (cmd === 'code-owners') cmdCodeowners();
  else if (cmd === '-h' || cmd === '--help') usage(0);
  else usage(2);
} catch (e) {
  notRun(e.message);
}
JS
