#!/usr/bin/env bash
# harness-release.test.sh — la instalación `release`: una versión BAJADA de GitHub como archivos, sin git (T8 a T16).
#
# Lo que no se puede perder:
#   T9  · `update --check` en una instalación `release` mira la API —la ref del canal (`mirror/sync` con barra), y su
#         `version.json` con If-None-Match— y decide POR NÚMERO: `mirror/sync` mayor → 3; menor o ausente → lee `main`
#         (0 al día, con la nota); `stable` lee `main`; el segundo pedido lleva el ETag y no baja nada; pasa por el proxy
#         de HTTP_PROXY; un proxy mudo es «proxy sin respuesta»; una IP no ruteable es «sin red» dentro del tope; 401,
#         404 y el límite de la API son 2, cada uno con su motivo.
#         Con el candado tomado por otro proceso vivo, `--check` mira igual: dice la versión nueva y quién tiene el
#         candado, y no graba el estado ni toca el candado.
#   T11 · la credencial es SIEMPRE el permiso pegado una vez (`config set github.token`, por stdin): con una guardada
#         en git y un permiso, usa el permiso y nunca la guardada; sin permiso y el repo privado, `install` sale 1 y
#         `update` 2 con UNA acción (crear el permiso, el enlace, pegarlo); un 404 nombra las tres causas y, con
#         `/user`, cuál es la probable; git NUNCA se invoca (un `git` testigo en el PATH); el valor del permiso no aparece
#         en NADA de lo escrito (estado, registros, salidas, settings) salvo su archivo, que queda 0600.
#
# Laboratorio: scripts/tests/lib/harness-lab.sh (la máquina sin arnés + el servidor de juguete). Nunca ~/.claude ni el
# checkout real. 🔴 Sin pipes sobre el comando medido.
#
#   HP  · la carpeta global de hooks de git en la versión bajada, sin que el dev corra nada: con la
#         política auto el arranque la pone, la anota y lo dice una vez en el aviso; con ask el aviso la pide y la pone
#         `update --yes`; sin el pre-push del arnés en su lugar no la pone; si la persona la sacó, el arranque no la vuelve
#         a poner.
#
#   SJ  · la actualización la juzga la salud de la versión que estaba: una versión nueva con una salud que se da por roja
#         sola se instala igual (T-1529).
#   CF  · la copia fija queda con la lista de la versión anterior tras actualizar; el arranque siguiente, con el
#         programa nuevo y la salud en verde, suma lo que le faltaba (T-1530).
#   T13 · también: con el candado tomado por un proceso vivo, ni bootstrap.js ni el respaldo en shell tocan el diario
#         (T-1535); con el dueño muerto, el arranque siguiente repara.
#   CA  · una actualización cortada después del cambio de carpetas y antes de grabar el estado: el arranque adopta la
#         versión nueva que quedó en harness/, corre su salud y no marca como fallida a la anterior (el respaldo en
#         shell sólo vuelve atrás; uno hacia adelante no es él).
#   CC  · una actualización cortada después de refrescar la copia fija y antes de grabar el estado: la salud retomada no
#         vuelve atrás por el módulo que la versión nueva ya no trae; un archivo que sí trae y falta sigue volviendo
#         atrás (T-2371).
#   CD  · una máquina ya trabada por ese corte con versiones que no lo toleran se destraba sola en la actualización a
#         una que sí: queda en la nueva, sin nada fallido, con la lista de la copia fija al día y doctor sin rojos.
#   CE  · la vuelta atrás sola al arrancar (la salud retomada en rojo, o el respaldo en shell) repone la copia fija y su
#         lista desde la versión que quedó; si no puede, el arranque sigue y el aviso lo dice (T-2377).
#
#   Sin laboratorio (el servidor de juguete no arranca o su git no contesta, como en Windows): el último renglón dice
#   «⏭ harness-release.test.sh: NO MEDIDO — <motivo>» y sale 77, sin contar ningún caso como rojo.
#
#   RB  · la vuelta atrás a mano quita los ganchos que sumó la versión deshecha (en Claude Code, en Codex y del
#         registro) y deja los propios de la persona; la ida otra vez los registra una sola vez.
#
# Uso: bash scripts/tests/harness-release.test.sh [--only T9|T11|T13|HP|VC|AP|SK|SJ|CF|CA|CC|CD|CE|TT|RB]
set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$RAIZ/scripts/tests/lib/harness-lab.sh"
# los enlaces que arma la prueba, como los arma el arnés: en Windows el `ln -s` del bash de Git copia la carpeta
source "$RAIZ/scripts/tests/lib/make-link.sh"
# la política de la máquina de juguete: aplicar sin preguntar (`update --yes` sin terminal exige `auto`); lo de `ask`
# —la pregunta, el aviso de «disponible»— lo miden otras suites y vale igual para la versión bajada
export TYCON_UPDATE_APPLY=auto
# El arranque corre en el lugar: desprendido, con la máquina cargada (la puerta de pruebas corre varias suites a la vez)
# pasa sus 20 s de espera, sale 0 y sigue aparte con el candado tomado, y el comando siguiente de la prueba sale 3
# «otra sesión está actualizando». El arranque desprendido con su candado lo mide harness-update.test.sh (T39L).
export TYCON_STARTUP_DETACH=0
# el respaldo busca un Node de nvm cuando el del PATH no alcanza: que no encuentre el de la máquina que corre la suite
export NVM_DIR="${TMPDIR:-/tmp}/harness-release-without-nvm"; unset NVM_HOME
ONLY=""; [ "${1:-}" = "--only" ] && ONLY="${2:-}"
corre() { [ -z "$ONLY" ] || [ "$ONLY" = "$1" ]; }
# sin laboratorio no hay nada que medir (en Windows el git de juguete no contestaba y salían 180 rojos que no decían
# nada del arnés): el último renglón lo dice con el motivo y la suite sale 77, la salida de «no se midió»
no_medido() {
  echo "⏭ harness-release.test.sh: NO MEDIDO — el laboratorio no se armó en esta máquina: ${LAB_NOT_MEASURED:-harness_lab_create falló (arriba, por qué)}"
  exit 77
}
FALLOS=0
ok()  { echo "  ok   — $1"; }
mal() { echo "  MAL  — $1"; FALLOS=$((FALLOS+1)); }
# qué hay en un lugar que debería ser un enlace, para que el rojo diga la causa: enlace (a dónde y su ruta real), carpeta o nada
lugar_del_enlace() { if [ -L "$1" ]; then printf "enlace a %s, real %s" "$(readlink "$1" 2>&1)" "$(cd "$1" 2>&1 && pwd -P)"; elif [ -d "$1" ]; then printf "carpeta, no enlace"; elif [ -e "$1" ]; then printf "archivo"; else printf "no está"; fi; }
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) EN_WINDOWS=1 ;; *) EN_WINDOWS=0 ;; esac
BASE="$(mktemp -d)"
node "$RAIZ/scripts/tests/lib/lab-guard.js" "$BASE" harness-release || exit 1
trap 'rm -rf "$BASE"; kill $(jobs -p) 2>/dev/null' EXIT
j() { python3 -c "import json,sys; d=json.load(open(sys.argv[1], encoding='utf-8')); print($2)" "$1" 2>/dev/null; }
ESTADO() { printf '%s' "$LAB_HOME/.claude/.tycon-pipeline/harness-state.json"; }
estado() { j "$(ESTADO)" "$1"; }
LOG() { printf '%s' "$LAB_HOME/.claude/.tycon-pipeline/harness/startup.log"; }
TYCON_DIR() { printf '%s' "$LAB_HOME/.tycon"; }
# el nombre del lugar del arnés se lee de su definición, no se escribe (T36 de mirror-pipeline: coincide con el repo público)
# la ruta va como argumento y no dentro del texto: Git Bash traduce /c/… a C:/… sólo en los argumentos, y el Node de
# Windows no abre una ruta de bash (el nombre salía vacío y los casos del enlace miraban ~/.claude/ entera)
PLACE_NAME="$(node -p "require(process.argv[1]).PLACE_NAME" "$RAIZ/scripts/setup/harness/tycon-home.js")"
[ -n "$PLACE_NAME" ] || { echo "🔴 no pude leer el nombre del lugar de tycon-home.js"; exit 1; }
# por la API: sin las rutas públicas (sin TYCON_RELEASE_GIT, la salvaguarda de public-git.js): el camino por la API,
# el de una máquina con permiso y el respaldo de una sin permiso cuando github.com no contesta
por_api() { ( unset TYCON_RELEASE_GIT; "$@" ); }
# el número de peticiones del servidor que matchean un patrón (en su registro)
pedidos() { local n; n="$(grep -c -- "$1" "$LAB_RELEASE_LOG" 2>/dev/null)"; printf '%s' "${n:-0}"; }
# instala la versión `latest` en una HOME fresca; deja en INSTALL_OUT y INSTALL_RC lo que salió
instala() {
  harness_lab_release_fresh_home
  INSTALL_OUT="$(harness install --version "${1:-latest}" --yes 2>&1)"; INSTALL_RC=$?
}

# ───────────────────────────────────────────── TT ─────────────────────────────────────────────
# 🔴 T-2143: la restitución de una skill de terceros baja su comprimido a una carpeta temporal; si algo fallaba entre que
# la creaba y la borraba (acá, la caché de terceros que no es una carpeta), la carpeta quedaba tirada en el temporal del
# sistema, una por cada skill y cada arranque. Sin laboratorio ni red: el cliente devuelve el comprimido. Va antes de
# los casos con laboratorio: si el laboratorio no se arma, no_medido sale 77 y este igual quedó medido.
if corre TT; then
  echo "TT · RestoreThirdParty_MiddleStepFails_NoTempLeft — la carpeta temporal de terceros se borra también cuando algo falla"
  out="$(node - "$RAIZ" <<'JS' 2>&1
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = process.argv[2];
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-terceros-'));
const TMP = path.join(base, 'tmp'); fs.mkdirSync(TMP);
const H = path.join(base, 'home'); fs.mkdirSync(path.join(H, '.tycon'), { recursive: true });
const src = path.join(base, 'src'); fs.mkdirSync(path.join(src, 'repo-abc', 'x'), { recursive: true });
fs.writeFileSync(path.join(src, 'repo-abc', 'x', 'a.txt'), 'hola\n');
const tgz = path.join(base, 't.tgz');
// el tar que usa el paquete: en Windows el de System32 (el de Git toma «C:» por otra máquina). En macOS, sin los
// metadatos del sistema: su tar agrega un `._repo-abc` al lado de la carpeta y el comprimido deja de tener una sola raíz,
// como los de GitHub (los otros tar no leen la variable)
execFileSync(require(path.join(ROOT, 'scripts', 'setup', 'harness', 'npx.js')).tarCmd(), ['-czf', tgz, '-C', src, 'repo-abc'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
const GH = require(path.join(ROOT, 'scripts', 'lib', 'git-tree-hash.js'));
const tree = GH.treeSha([{ mode: '100644', path: 'a.txt', sha: GH.blobSha(Buffer.from('hola\n')) }]);
const inc = path.join(base, 'incoming'); fs.mkdirSync(path.join(inc, 'scripts', 'publishing'), { recursive: true });
fs.writeFileSync(path.join(inc, 'scripts', 'publishing', 'third-party-skills.json'), JSON.stringify({ third_party: [
  { install: 'download', target: 'skills/x', path: 'x', origin: 'https://github.com/org/name', commit: 'a'.repeat(40), tree }] }));
const REL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
const c = { public: null, get: () => ({ ok: true, status: 200, body: fs.readFileSync(tgz) }) };
process.env.TMPDIR = TMP; process.env.TEMP = TMP; process.env.TMP = TMP;
const ctx = { home: H, env: {} };
const left = () => fs.readdirSync(TMP).filter((n) => n.startsWith('tycon-third-party-'));
let r = REL.restoreThirdParty(ctx, c, inc, {});
const sano = r.notes.length === 0 && left().length === 0 && fs.existsSync(path.join(inc, 'skills', 'x', 'a.txt'));
console.log(`SANO ${sano ? 1 : 0} ${JSON.stringify(r.notes)} restos=${left().join(',')}`);
fs.rmSync(path.join(H, '.tycon', 'third-party'), { recursive: true, force: true });
fs.writeFileSync(path.join(H, '.tycon', 'third-party'), 'no soy una carpeta');
r = REL.restoreThirdParty(ctx, c, inc, {});
const dicho = r.notes.some((n) => n.includes('skills/x') && n.includes('queda para el aplicador'));
console.log(`FALLA ${dicho ? 1 : 0} restos=${left().length} ${left().join(',')}`);
fs.rmSync(base, { recursive: true, force: true });
JS
)"
  case "$out" in *"SANO 1 "*) ok "sin falla: la skill se copia y el temporal queda vacío" ;; *) mal "sin falla: $out" ;; esac
  case "$out" in *"FALLA 1 restos=0"*) ok "con la caché rota: lo dice («queda para el aplicador») y no deja la carpeta temporal" ;; *) mal "con la caché rota: $out" ;; esac
fi

# ───────────────────────────────────────────── T9 ─────────────────────────────────────────────
if corre T9; then
  echo "T9 · update --check por la API: la ref del canal, el número, el ETag, el proxy, la red y los motivos"
  harness_lab_create "$BASE/lab9" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala 2026.10.07.1
  [ "$INSTALL_RC" = 0 ] && ok "install --version 2026.10.07.1 sale 0" || mal "install --version salió $INSTALL_RC: $INSTALL_OUT"
  [ "$(estado "d['sources'][0]['kind']")" = release ] && ok "el estado dice kind: release" || mal "el estado no dice release: $(harness_lab_state)"
  [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && ok "versión instalada 2026.10.07.1" || mal "versión instalada: $(estado "d['version']['number']")"
  [ -f "$(TYCON_DIR)/harness/version.json" ] && ok "el árbol quedó en ~/.tycon/harness" || mal "no hay ~/.tycon/harness/version.json"

  # al día en stable (main sin cambios): 0, y por la API el segundo pedido de version.json lleva el ETag y no pide el
  # comprimido (sin permiso se mira por info/refs: lo cuenta release-api-count.test.sh)
  : > "$LAB_RELEASE_LOG"
  # la falla que anotaron arranques viejos se borra con una mirada sana a
  # mano; si no, doctor y cada sesión siguen diciendo «no se pudo actualizar» con el arnés al día
  falla="$(node -e "console.log(require(process.argv[1]).paths(process.argv[2]).failuresFile)" "$LAB_HOME/.tycon/harness/scripts/setup/harness/state.js" "$LAB_HOME")"
  mkdir -p "$(dirname "$falla")"
  printf '{"since":"2026-10-14T14:38:47.224Z","count":4,"reason":"EPERM","last":"2026-10-15T09:00:00.000Z","kind":"update"}\n' > "$falla"
  out="$(por_api harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "al día: --check sale 0 ($out)" || mal "al día: --check salió $rc: $out"
  [ ! -e "$falla" ] && ok "al día: la mirada sana a mano borró la falla vieja de los arranques" || mal "la falla vieja quedó después de un --check sano: $falla"
  out="$(por_api harness_release update --check 2>&1)"; rc=$?
  [ "$(pedidos '"ifNoneMatch":"\\"')" -ge 1 ] && ok "el segundo pedido de version.json lleva If-None-Match (304 barato)" || mal "ningún pedido llevó If-None-Match: $(harness_lab_release_log)"
  [ "$(( $(pedidos tarball) + $(pedidos tar.gz) ))" = 0 ] && ok "--check no baja ningún comprimido" || mal "--check pidió el comprimido"
  [ "$(pedidos 'git/ref/heads/main')" -ge 1 ] && ok "pidió la ref de main (stable)" || mal "no pidió git/ref/heads/main: $(harness_lab_release_log)"

  # stable: una versión nueva en main → 3 con el número
  harness_lab_publish_stable 2026.10.07.2
  out="$(harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 3 ] && ok "versión nueva en main: --check sale 3" || mal "versión nueva: --check salió $rc: $out"
  case "$out" in *2026.10.07.2*) ok "dice el número nuevo" ;; *) mal "no dice 2026.10.07.2: $out" ;; esac
  case "$out" in *undefined*|*"[object"*) mal "la línea de lo disponible trae un hueco: $out" ;; *) ok "la línea de lo disponible está entera (sin undefined)" ;; esac

  # con el candado tomado por otro proceso vivo (un arranque o un team-refresh que tarda), --check mira igual: sólo mira,
  # y el candado es para escribir. Dice quién lo tiene, dice la versión nueva y no graba el estado
  lock="$(node -e "console.log(require(process.argv[1]).paths(process.argv[2]).lockDir)" "$LAB_HOME/.tycon/harness/scripts/setup/harness/state.js" "$LAB_HOME")"
  sleep 300 & dormido=$!; vivo=$dormido
  # en el candado, el número que escribe el arnés: en Windows el de Windows (`$!` es el de MSYS, que Windows no conoce)
  [ "$EN_WINDOWS" = 1 ] && vivo="$(cat "/proc/$!/winpid" 2>/dev/null)"
  # sin el número, el candado quedaría vacío y el caso no mediría nada
  [ -n "$vivo" ] || { mal "candado tomado: no pude leer el número de proceso de Windows (/proc/$!/winpid)"; vivo="sin-numero"; }
  mkdir -p "$lock"; printf '%s\n%s\n' "$vivo" "$(node -e 'process.stdout.write(require("os").hostname())')" > "$lock/pid"
  antes="$(cksum < "$(ESTADO)")"
  out="$(harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 3 ] && ok "candado tomado: --check sale 3 por la versión nueva" || mal "candado tomado: --check salió $rc: $out"
  case "$out" in *2026.10.07.2*) ok "candado tomado: dice el número nuevo" ;; *) mal "candado tomado: no miró la versión (no dice 2026.10.07.2): $out" ;; esac
  case "$out" in *"otra sesión"*) ok "candado tomado: dice que otra sesión tiene el candado" ;; *) mal "candado tomado: no dice que otra sesión lo tiene: $out" ;; esac
  [ "$(cksum < "$(ESTADO)")" = "$antes" ] && ok "candado tomado: el estado no se grabó" || mal "candado tomado: --check grabó el estado sin el candado"
  [ -d "$lock" ] && [ "$(head -1 "$lock/pid")" = "$vivo" ] && ok "candado tomado: el candado del otro sigue intacto" || mal "candado tomado: --check tocó el candado del otro"
  kill "$dormido" 2>/dev/null; wait "$dormido" 2>/dev/null; rm -rf "$lock"

  # latest: mirror/sync MAYOR que main → 3 por la ref con barra; MENOR → lee main (nota); AUSENTE → lee main
  # (T44: con un público que no tiene esa rama, o que la dejó
  #  atrás, el canal de versiones sigue `main` — donde cada merge por pedido sube el número. Lo mismo, con una
  #  instalación por git, lo fija harness-channel.test.sh, casos (7) y (8).)
  harness_release channel latest >/dev/null 2>&1
  : > "$LAB_RELEASE_LOG"
  harness_lab_publish_sync 2026.10.07.5
  out="$(por_api harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 3 ] && ok "latest con mirror/sync mayor: 3" || mal "latest mayor: salió $rc: $out"
  [ "$(pedidos 'git/ref/heads/mirror/sync')" -ge 1 ] && ok "pidió la ref con barra (git/ref/heads/mirror/sync)" || mal "no pidió mirror/sync: $(harness_lab_release_log)"
  case "$out" in *2026.10.07.5*) ok "dice 2026.10.07.5" ;; *) mal "no dice 2026.10.07.5: $out" ;; esac
  harness_lab_publish_sync 2026.10.07.1
  out="$(harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 3 ] && ok "latest con mirror/sync menor que main: lee main (3 por la 2026.10.07.2)" || mal "latest menor: salió $rc: $out"
  case "$out" in *"latest lee main"*) ok "dice que latest lee main" ;; *) mal "no dice «latest lee main»: $out" ;; esac
  harness_lab_delete_sync
  out="$(harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 3 ] && ok "latest sin mirror/sync: lee main" || mal "latest sin sync: salió $rc: $out"
  case "$out" in *"no tiene mirror/sync"*) ok "dice que el remoto no tiene mirror/sync" ;; *) mal "no lo dice: $out" ;; esac
  # volver a stable sobre una instalación bajada: no hay clon que mirar; lo dice y no se queja de git
  out="$(harness_release channel stable 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "channel stable sale 0 sin clon" || mal "channel stable salió $rc: $out"
  case "$out" in *"próximo update"*) ok "dice que lo dirá el próximo update" ;; *) mal "no lo dice: $out" ;; esac
  case "$out" in *"not a git"*|*"fatal:"*|*"no es un clon"*) mal "channel stable se quejó de git: $out" ;; *) ok "sin quejas de git" ;; esac

  # proxy: HTTP_PROXY → pasa por el proxy de juguete; NO_PROXY lo saca; un proxy mudo es «proxy sin respuesta»
  : > "$LAB_RELEASE_LOG"
  out="$(HTTP_PROXY="$LAB_RELEASE_PROXY" harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 3 ] && [ "$(pedidos '"via_proxy":true')" -ge 1 ] && ok "con HTTP_PROXY los pedidos pasan por el proxy" || mal "proxy: rc=$rc, pedidos por proxy $(pedidos '"via_proxy":true'): $out"
  t0=$(date +%s)
  out="$(HTTP_PROXY="$LAB_RELEASE_MUTE_PROXY" TYCON_UPDATE_NETWORK_BUDGET_S=4 harness_release update --check 2>&1)"; rc=$?
  t1=$(date +%s)
  [ "$rc" = 2 ] && ok "proxy mudo: --check sale 2" || mal "proxy mudo: salió $rc: $out"
  case "$out" in *"proxy sin respuesta"*) ok "dice «proxy sin respuesta»" ;; *) mal "no dice «proxy sin respuesta»: $out" ;; esac
  [ $((t1 - t0)) -le 15 ] && ok "dentro del tope ($((t1 - t0)) s)" || mal "tardó $((t1 - t0)) s"

  # sin red: una IP no ruteable, dentro del tope
  t0=$(date +%s)
  out="$(TYCON_RELEASE_API=http://10.255.255.1:9 TYCON_UPDATE_NETWORK_BUDGET_S=4 por_api harness_release update --check 2>&1)"; rc=$?
  t1=$(date +%s)
  [ "$rc" = 2 ] && ok "sin red: --check sale 2" || mal "sin red: salió $rc: $out"
  case "$out" in *"sin red"*) ok "dice «sin red»" ;; *) mal "no dice «sin red»: $out" ;; esac
  [ $((t1 - t0)) -le 15 ] && ok "dentro del tope ($((t1 - t0)) s)" || mal "tardó $((t1 - t0)) s"

  # 401 (el permiso guardado no vale), 404 (repo privado sin permiso) y el límite de la API: 2 con su motivo
  printf 'clave-que-no-vale' | harness_release config set github.token >/dev/null 2>&1
  harness_lab_release_control '{ "auth": "token:la-buena" }'
  out="$(harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "401: --check sale 2" || mal "401: salió $rc: $out"
  case "$out" in *"venció"*|*"revoc"*) ok "dice que el permiso venció o se revocó" ;; *) mal "401 sin su motivo: $out" ;; esac
  harness_release config unset github.token >/dev/null 2>&1
  out="$(harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "404 sin permiso: --check sale 2" || mal "404: salió $rc: $out"
  case "$out" in *"sin permiso"*) ok "dice «sin permiso»" ;; *) mal "404 sin su motivo: $out" ;; esac
  harness_lab_release_control '{ "auth": "none", "ratelimit": true }'
  out="$(por_api harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "límite de la API: --check sale 2" || mal "límite: salió $rc: $out"
  case "$out" in *"GitHub limita las consultas"*"hasta las"*) ok "dice que GitHub limita las consultas, y hasta qué hora" ;; *) mal "límite sin su motivo: $out" ;; esac
  harness_lab_release_control '{ "auth": "none" }'
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T11 ────────────────────────────────────────────
if corre T11; then
  echo "T11 · la credencial: siempre el permiso pegado; git nunca; el valor nunca escrito"
  harness_lab_create "$BASE/lab11" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  harness_lab_git_witness
  LAB_PERMIT="permiso-de-laboratorio-$(date +%s)"   # no es un secreto: el detector de la copia pública lo toma por uno si se llama TOKEN
  # una credencial «guardada» en git (un helper que la contesta) y el repo privado que pide la buena
  printf '#!/bin/sh\n[ "$1" = get ] && printf "username=x\\npassword=la-guardada-de-git\\n"\nexit 0\n' > "$LAB_BIN/git-credential-lab"; chmod +x "$LAB_BIN/git-credential-lab"
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=credential.helper GIT_CONFIG_VALUE_0=lab
  harness_lab_release_control "{ \"auth\": \"token:$LAB_PERMIT\" }"

  # sin permiso: install sale 1 con UNA acción (crear el permiso, el enlace, pegarlo) y no escribe nada
  harness_lab_release_fresh_home
  antes="$(harness_lab_home_hash)"
  out="$(harness install --version latest --yes 2>&1)"; rc=$?
  [ "$rc" = 1 ] && ok "sin permiso y repo privado: install sale 1" || mal "install sin permiso salió $rc: $out"
  case "$out" in *"config set github.token"*) ok "la acción: pegarlo con config set github.token" ;; *) mal "no dice la acción: $out" ;; esac
  case "$out" in *"github.com/settings/"*) ok "trae el enlace para crearlo" ;; *) mal "sin el enlace: $out" ;; esac
  case "$out" in *"sin permiso"*"no ve el repo"*"invitaci"*) ok "nombra las tres causas del 404" ;; *) mal "no nombra las tres causas: $out" ;; esac
  [ "$(harness_lab_home_hash)" = "$antes" ] && ok "no escribió nada" || mal "install sin permiso escribió en la HOME"
  [ ! -d "$(TYCON_DIR)/harness" ] && ok "sin ~/.tycon/harness" || mal "dejó ~/.tycon/harness"

  # el permiso, pegado por stdin: queda 0600, y la instalación lo usa (y NUNCA la guardada de git)
  printf '%s' "$LAB_PERMIT" | harness config set github.token >/dev/null 2>&1; rc=$?
  [ "$rc" = 0 ] && ok "config set github.token sale 0" || mal "config set salió $rc"
  perm="$(python3 -c 'import os,sys; print(oct(os.stat(sys.argv[1]).st_mode & 0o777)[2:])' "$(TYCON_DIR)/config.json" 2>/dev/null)"
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) echo "  ⏭    — config.json 0600 NO MEDIDO en Windows: Windows no tiene los permisos de archivo de POSIX (chmod no cambia nada)" ;;
    *) [ "$perm" = 600 ] && ok "config.json queda 0600" || mal "config.json con permisos $perm" ;;
  esac
  : > "$LAB_RELEASE_LOG"
  out="$(harness install --version latest --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "con el permiso, install sale 0" || mal "install con permiso salió $rc: $out"
  sha="$(printf '%s' "$LAB_PERMIT" | shasum -a 256 | cut -c1-64)"
  [ "$(pedidos "\"auth_sha256\":\"$sha\"")" -ge 1 ] && ok "los pedidos a la API llevan el permiso pegado" || mal "ningún pedido llevó el permiso: $(harness_lab_release_log)"
  guardada="$(printf '%s' "la-guardada-de-git" | shasum -a 256 | cut -c1-64)"
  [ "$(pedidos "$guardada")" = 0 ] && ok "la credencial guardada de git nunca viajó" || mal "viajó la guardada de git"
  [ "$(grep -c '"host":"codeload".*"auth":true' "$LAB_RELEASE_LOG")" = 0 ] && ok "la bajada a codeload va sin la credencial" || mal "la credencial viajó a codeload"
  # git nunca invocado por el mecanismo
  [ ! -s "$LAB_GIT_WITNESS_LOG" ] && ok "git no se invocó ni una vez" || mal "git se invocó: $(head -3 "$LAB_GIT_WITNESS_LOG")"
  # 404 con /user 200: la causa probable es la invitación
  harness_lab_release_control "{ \"auth\": \"invited:$LAB_PERMIT\" }"
  out="$(harness_release update --check 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "404 con /user 200: --check sale 2" || mal "invitación: salió $rc: $out"
  case "$out" in *"invitaci"*"probable"*|*"probable"*"invitaci"*) ok "dice que la causa probable es la invitación" ;; *) mal "no señala la invitación: $out" ;; esac
  harness_lab_release_control "{ \"auth\": \"token:$LAB_PERMIT\" }"
  harness_release doctor >/dev/null 2>&1
  harness_release update --check >/dev/null 2>&1
  harness_release startup >/dev/null 2>&1
  # el valor del permiso en NADA de lo escrito, salvo su archivo
  hits="$(grep -rl -- "$LAB_PERMIT" "$LAB_HOME" 2>/dev/null | grep -v "/\.tycon/config\.json$")"
  [ -z "$hits" ] && ok "el permiso no aparece en nada escrito (estado, registros, settings)" || mal "el permiso aparece en: $hits"
  [ -z "$(grep -l -- "$LAB_PERMIT" "$LAB_RELEASE_LOG" 2>/dev/null)" ] && ok "ni en el registro del servidor" || mal "el permiso quedó en el registro del servidor"
  salidas="$(harness_release doctor 2>&1; harness_release version 2>&1; harness_release update --check 2>&1)"
  case "$salidas" in *"$LAB_PERMIT"*) mal "el permiso aparece en una salida" ;; *) ok "ni en las salidas de doctor, version y update" ;; esac
  unset GIT_CONFIG_COUNT GIT_CONFIG_KEY_0 GIT_CONFIG_VALUE_0
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T8 ─────────────────────────────────────────────
if corre T8; then
  echo "T8 · release al lado de tree: la máquina con clon no cambia; install --version sobre ella sale 2; latest y un número que no está"
  harness_lab_create "$BASE/lab8" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  harness_lab_pull_tree
  # la máquina con clon: install de siempre, y después install --version → 2 sin escribir
  out="$(harness install --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "la máquina con clon instala como siempre" || mal "install (clon) salió $rc: $out"
  [ "$(estado "d['sources'][0].get('kind','tree')")" = tree ] && ok "su estado sigue siendo tree" || mal "el estado del clon no es tree"
  antes="$(harness_lab_home_hash)"
  out="$(harness install --version latest --yes 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "install --version sobre una máquina con clon sale 2" || mal "install --version sobre el clon salió $rc: $out"
  case "$out" in *"migrate --to-home"*) ok "y manda a la mudanza (tanda D)" ;; *) mal "no nombra migrate --to-home: $out" ;; esac
  [ "$(harness_lab_home_hash)" = "$antes" ] && ok "no escribió nada" || mal "install --version sobre el clon escribió en la HOME"
  [ ! -e "$(TYCON_DIR)" ] && ok "sin ~/.tycon" || mal "creó ~/.tycon"
  # update, rollback y doctor del clon: como siempre (sus suites lo miden entero; acá, que salen igual)
  harness update --check >/dev/null 2>&1; rc=$?; [ "$rc" = 0 ] && ok "update --check del clon sale 0 (al día)" || mal "update --check del clon salió $rc"
  harness doctor >/dev/null 2>&1; rc=$?; [ "$rc" = 0 ] && ok "doctor del clon sale 0" || mal "doctor del clon salió $rc"
  # la máquina nueva: latest, y un número que no está
  harness_lab_release_fresh_home
  out="$(harness install --version latest --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && ok "install --version latest instala la punta del canal (2026.10.07.1)" || mal "latest: rc=$rc versión $(estado "d['version']['number']"): $out"
  [ -z "$(grep -E 'incoming/|previous/' "$(ESTADO)")" ] && ok "el estado no nombra incoming/ ni previous/" || mal "el estado nombra incoming/ o previous/"
  # los enlaces de la máquina, al árbol nuevo: el lugar y agent-skills apuntan a ~/.tycon/harness
  for l in "$PLACE_NAME" agent-skills; do
    if [ -L "$LAB_HOME/.claude/$l" ] && [ "$(cd "$LAB_HOME/.claude/$l" 2>/dev/null && pwd -P)" = "$(cd "$(TYCON_DIR)/harness" && pwd -P)" ]; then ok "el enlace ~/.claude/$l apunta a ~/.tycon/harness"; else mal "el enlace ~/.claude/$l falta o apunta a otro lado: $(lugar_del_enlace "$LAB_HOME/.claude/$l") · ~/.tycon/harness: $(lugar_del_enlace "$(TYCON_DIR)/harness")"; fi
  done
  harness_lab_release_fresh_home
  out="$(harness install --version 2026.10.07.9 --yes 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "un número que no está: sale 2" || mal "número ausente: salió $rc: $out"
  case "$out" in *"2026.10.07.9 no está"*"busqué"*) ok "dice entre qué números buscó" ;; *) mal "no dice el rango: $out" ;; esac
  [ ! -d "$(TYCON_DIR)/harness" ] && ok "no instaló nada" || mal "dejó ~/.tycon/harness"
  # --dry-run: dice qué instalaría y no escribe nada; sin --yes y sin terminal: sale 2 sin escribir; --repo explícito
  antes="$(harness_lab_home_hash)"
  out="$(harness install --version latest --dry-run 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "install --version --dry-run sale 0" || mal "--dry-run salió $rc: $out"
  case "$out" in *"se instalaría la versión 2026.10.07.1"*) ok "dice qué instalaría" ;; *) mal "no dice qué instalaría: $out" ;; esac
  [ "$(harness_lab_home_hash)" = "$antes" ] && [ ! -d "$(TYCON_DIR)/harness" ] && ok "--dry-run no escribió nada" || mal "--dry-run escribió"
  out="$(harness install --version latest 2>&1 </dev/null)"; rc=$?
  [ "$rc" = 2 ] && ok "sin --yes y sin terminal: sale 2" || mal "sin --yes salió $rc: $out"
  case "$out" in *"sin \`--yes\` y sin terminal"*) ok "y lo dice" ;; *) mal "no lo dice: $out" ;; esac
  [ "$(harness_lab_home_hash)" = "$antes" ] && ok "y no escribió nada" || mal "sin --yes escribió"
  out="$(harness install --version latest --repo "$LAB_RELEASE_ORG/$LAB_RELEASE_NAME" --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['sources'][0]['repo']")" = "$LAB_RELEASE_ORG/$LAB_RELEASE_NAME" ] && ok "--repo <org/nombre> explícito instala y queda en el estado" || mal "--repo: rc=$rc repo=$(estado "d['sources'][0]['repo']"): $out"
  out="$(harness_lab_release_fresh_home; harness install --version latest --repo "sin-barra" --yes 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "--repo sin la forma org/nombre: sale 2" || mal "--repo mal formado salió $rc: $out"
  # la punta del canal con un número sin la forma YYYY.MM.DD.N: no se instala (sería el nombre de una carpeta) y lo dice
  harness_lab_publish_stable raro
  harness_lab_release_fresh_home
  out="$(harness install --version latest --yes 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "la punta con un número sin forma: sale 2" || mal "número sin forma: salió $rc: $out"
  case "$out" in *"raro"*"sin forma"*|*"sin forma"*"raro"*) ok "dice que «raro» no tiene forma" ;; *) mal "no lo dice: $out" ;; esac
  [ ! -d "$(TYCON_DIR)/harness" ] && ok "y no escribió nada" || mal "escribió ~/.tycon/harness con la versión sin forma"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T10 ────────────────────────────────────────────
if corre T10; then
  echo "T10 · bajar el comprimido DEL commit: cambiado → no coincide y nada queda; la rama movida → usa el commit pedido; corte a mitad"
  harness_lab_create "$BASE/lab10" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  [ "$INSTALL_RC" = 0 ] && ok "instalada 2026.10.07.1" || mal "install salió $INSTALL_RC: $INSTALL_OUT"
  harness_lab_publish_stable 2026.10.07.2
  harness_lab_release_control '{ "auth": "none", "tamper": true }'
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" != 0 ] && ok "un archivo cambiado en el comprimido: update no instala (rc=$rc)" || mal "update instaló un comprimido cambiado: $out"
  case "$out" in *"no coincide"*) ok "dice «no coincide»" ;; *) mal "no dice «no coincide»: $out" ;; esac
  [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && ok "sigue en 2026.10.07.1" || mal "la versión cambió: $(estado "d['version']['number']")"
  [ -z "$(ls -A "$(TYCON_DIR)/incoming" 2>/dev/null)" ] && ok "incoming/ quedó vacía: nada a medias" || mal "quedó algo en incoming/: $(ls -A "$(TYCON_DIR)/incoming")"
  harness_lab_release_control '{ "auth": "none", "truncate": true }'
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" != 0 ] && ok "comprimido cortado a mitad: update no instala (rc=$rc)" || mal "update instaló un comprimido cortado: $out"
  case "$out" in *cortado*|*ilegible*) ok "dice que está cortado" ;; *) mal "no lo dice: $out" ;; esac
  [ -z "$(ls -A "$(TYCON_DIR)/incoming" 2>/dev/null)" ] && ok "sin carpeta a medias" || mal "quedó algo en incoming/"
  # la rama se mueve mientras se baja: la ref dice OTRO commit, pero el comprimido es el del commit pedido (el que se miró)
  sha2="$(harness_lab_remote_head main)"
  harness_lab_publish_stable 2026.10.07.3
  harness_lab_release_control "{ \"auth\": \"none\", \"ref_moved_to\": \"$sha2\" }"
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "update aplica (rc=0): $out" || mal "update salió $rc: $out"
  [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && [ "$(estado "d['sources'][0]['commit']")" = "$sha2" ] && ok "instaló el commit que miró (2026.10.07.2, $sha2), no la punta que se movió" || mal "versión $(estado "d['version']['number']") commit $(estado "d['sources'][0]['commit']") (esperado 2026.10.07.2 $sha2)"
  harness_lab_release_control '{ "auth": "none" }'
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T12 ────────────────────────────────────────────
if corre T12; then
  echo "T12 · el cambio con diario: versión sana; salud roja vuelve y failed; terceros desde la caché sin red"
  harness_lab_create "$BASE/lab12" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  # el enlace del lugar ya apunta a OTRA carpeta válida: install lo fuerza a ~/.tycon/harness
  harness_lab_release_fresh_home
  mkdir -p "$BASE/lab12-otro-clon/.git"
  make_link "$BASE/lab12-otro-clon" "$LAB_HOME/.claude/$PLACE_NAME" || mal "T12 no pude armar el enlace del lugar a otro clon"
  INSTALL_OUT="$(harness install --version latest --yes 2>&1)"; INSTALL_RC=$?
  [ "$INSTALL_RC" = 0 ] && ok "instalada 2026.10.07.1" || mal "install salió $INSTALL_RC: $INSTALL_OUT"
  [ "$(cd "$LAB_HOME/.claude/$PLACE_NAME" 2>/dev/null && pwd -P)" = "$(cd "$(TYCON_DIR)/harness" && pwd -P)" ] && ok "el enlace del lugar que apuntaba a otro clon ahora apunta a ~/.tycon/harness" || mal "el enlace del lugar sigue en $(readlink "$LAB_HOME/.claude/$PLACE_NAME")"
  harness_lab_publish_stable 2026.10.07.2
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "update --yes aplica: $out" || mal "update salió $rc: $out"
  [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "versión 2026.10.07.2 en el estado" || mal "versión $(estado "d['version']['number']")"
  [ "$(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']")" = 2026.10.07.2 ] && ok "harness/ trae su manifiesto con la versión" || mal "harness/.tycon-release.json no dice 2026.10.07.2"
  [ "$(j "$(TYCON_DIR)/previous/.tycon-release.json" "d['version']")" = 2026.10.07.1 ] && ok "previous/ es la 2026.10.07.1" || mal "previous/ no es la anterior"
  [ ! -e "$(TYCON_DIR)/swap.json" ] && ok "sin diario al terminar" || mal "quedó swap.json"
  # el respaldo en shell volvió a previous/ sin tocar el estado (se simula con los dos rename a mano): el arranque
  # siguiente toma lo que hay en harness/ como la verdad y deja la versión caída como failed
  T="$(TYCON_DIR)"
  mv "$T/harness" "$T/harness.tmp" && mv "$T/previous" "$T/harness" && mv "$T/harness.tmp" "$T/previous"
  node "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap.js" startup >/dev/null 2>&1
  [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && ok "tras la vuelta atrás del shell, el estado dice lo que hay en harness/ (2026.10.07.1)" || mal "el estado dice $(estado "d['version']['number']") con harness/ en 2026.10.07.1"
  [ "$(estado "d['failed']['commit']")" = 2026.10.07.2 ] && ok "y la 2026.10.07.2 queda como failed (no se reintenta sola)" || mal "failed: $(estado "d['failed']")"
  grep -q "el respaldo volvió atrás" "$(LOG)" && ok "el registro lo dice" || mal "el registro no habla de la vuelta atrás: $(tail -3 "$(LOG)")"
  # se deshace a mano y el arranque vuelve a reconciliar: la verdad es harness/
  mv "$T/harness" "$T/harness.tmp" && mv "$T/previous" "$T/harness" && mv "$T/harness.tmp" "$T/previous"
  node "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap.js" startup >/dev/null 2>&1
  [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "deshecho a mano, el estado vuelve a 2026.10.07.2" || mal "estado en $(estado "d['version']['number']")"
  # una versión con un hook que deniega todo: la salud no pasa, vuelve y failed
  harness_lab_publish_stable 2026.10.07.3 scripts/hooks/lab-hook.js 'process.exit(2);'
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 1 ] && ok "salud roja: update sale 1" || mal "salud roja: salió $rc: $out"
  case "$out" in *"no quedó sana"*"volvió sola a 2026.10.07.2"*) ok "dice que volvió sola a 2026.10.07.2" ;; *) mal "no lo dice: $out" ;; esac
  [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "el estado volvió a 2026.10.07.2" || mal "estado en $(estado "d['version']['number']")"
  [ "$(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']")" = 2026.10.07.2 ] && ok "harness/ es la 2026.10.07.2 otra vez" || mal "harness/ no volvió"
  [ "$(estado "d['failed']['commit']")" = 2026.10.07.3 ] && ok "failed registra la 2026.10.07.3" || mal "failed: $(estado "d['failed']")"
  out="$(harness_release update 2>&1)"; rc=$?
  case "$out" in *"ya falló"*) ok "no se reintenta sola ($out)" ;; *) mal "reintentó la fallida: $out" ;; esac
  # terceros: un manifiesto de juguete que declara una skill del mismo repo; dos actualizaciones con el mismo manifiesto, la segunda sin red
  tp_commit="$(harness_lab_remote_head main)"
  tp_tree="$(harness_lab_git "$LAB_REMOTE_TREE" rev-parse "$tp_commit:skills/tycon-pipeline")"
  # la clave es `third_party`, la del manifiesto real (no `thirdParty`, la del lector); dos skills del MISMO commit → un
  # solo comprimido
  entry_tp() { printf '{ "name": "%s", "install": "download", "origin": "https://github.com/%s/%s", "commit": "%s", "path": "skills/tycon-pipeline", "tree": "%s", "target": "%s", "license": "MIT" }' "$1" "$LAB_RELEASE_ORG" "$LAB_RELEASE_NAME" "$tp_commit" "$tp_tree" "$2"; }
  manifest="{ \"retirement\": \"done\", \"third_party\": [ $(entry_tp lab-third skills/lab-third), $(entry_tp lab-third-2 skills/lab-third-2) ] }"
  harness_lab_publish_stable 2026.10.07.4 scripts/hooks/lab-hook.js 'process.exit(0);'   # el hook sano otra vez
  harness_lab_publish_stable 2026.10.07.5 scripts/publishing/third-party-skills.json "$manifest"
  : > "$LAB_RELEASE_LOG"
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "update con terceros aplica" || mal "update con terceros salió $rc: $out"
  [ -f "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md" ] && [ -f "$(TYCON_DIR)/harness/skills/lab-third-2/SKILL.md" ] && ok "las dos skills de terceros quedaron en harness/skills/" || mal "falta skills/lab-third*: $out · $(tail -3 "$(LOG)")"
  [ "$(pedidos "tar.gz/$tp_commit")" = 1 ] && ok "las dos salieron de UN comprimido del origen" || mal "pidió el comprimido $(pedidos "tar.gz/$tp_commit") veces"
  harness_lab_publish_stable 2026.10.07.6
  : > "$LAB_RELEASE_LOG"
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ -f "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md" ] && ok "la segunda vez también está" || mal "segunda: rc=$rc"
  [ "$(( $(pedidos "tarball/$tp_commit") + $(pedidos "tar.gz/$tp_commit") ))" = 0 ] && ok "y salió de la caché, sin pedirla otra vez" || mal "volvió a bajar la de terceros"
  # la caché se verifica por los bytes, no por su manifiesto: un archivo tocado en la caché se vuelve a bajar
  cache_skill="$(ls -d "$(TYCON_DIR)"/third-party/*/skills__lab-third | head -1)"
  printf 'pisado\n' >> "$cache_skill/SKILL.md"
  harness_lab_publish_stable 2026.10.07.7
  : > "$LAB_RELEASE_LOG"
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(pedidos "tar.gz/$tp_commit")" -ge 1 ] && ok "la caché tocada no se usó: volvió a bajar del origen" || mal "la caché tocada se usó igual (rc=$rc, pedidos $(pedidos "tar.gz/$tp_commit"))"
  grep -q pisado "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md" && mal "la skill instalada trae el archivo pisado" || ok "la skill instalada es la del árbol declarado"
  # ── con la versión AL DÍA, `update` repone
  # lo que falta o está mal de terceros (desde la caché, sin red), y la verificación del aplicador los ve por la caché ──
  TP="$RAIZ/scripts/publishing/install-third-party.js"
  M12="$BASE/lab12/manifest-check.json"
  printf '{ "retirement": "done", "own": [], "derived": [], "third_party": [ { "target": "skills/lab-third", "install": "download", "license": "MIT", "license_source": "LICENSE del origen (laboratorio)", "used_by": [], "why": "laboratorio", "origin": "https://github.com/%s/%s", "commit": "%s", "path": "skills/tycon-pipeline", "tree": "%s", "omit": [] } ] }\n' "$LAB_RELEASE_ORG" "$LAB_RELEASE_NAME" "$tp_commit" "$tp_tree" > "$M12"
  REPO12="$LAB_HOME/.claude/agent-skills"
  out="$(node "$TP" --repo "$REPO12" --manifest "$M12" --check 2>&1)"
  [ -z "$out" ] && ok "la verificación del aplicador, por la CACHÉ de la bajada: con la skill entera, calla" || mal "con la skill entera dijo: «${out}»"
  printf 'contenido mal\n' >> "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md"
  out="$(node "$TP" --repo "$REPO12" --manifest "$M12" --check 2>&1)"
  case "$out" in *"lab-third"*"no da el árbol declarado"*"npx @tyconsa/harness@latest"*) ok "con el contenido mal, lo nombra por la caché y manda a la línea de npx" ;; *) mal "con el contenido mal: «${out}»" ;; esac
  : > "$LAB_RELEASE_LOG"
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ! grep -q "contenido mal" "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md" && ok "update AL DÍA repone la skill con el contenido mal (desde la caché)" || mal "update al día no la repuso: rc $rc: $out · $(tail -2 "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md")"
  case "$out" in *"skills de terceros que faltaban (skills/lab-third)"*repuestas*) ok "…y lo dice" ;; *) mal "update no dice qué repuso: $out" ;; esac
  [ "$(( $(pedidos "tarball/$tp_commit") + $(pedidos "tar.gz/$tp_commit") ))" = 0 ] && ok "…sin pedir el comprimido (la caché estaba bien)" || mal "al día volvió a bajar el comprimido"
  rm -rf "$(TYCON_DIR)/harness/skills/lab-third"
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ -f "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md" ] && ok "update AL DÍA repone la skill que falta entera" || mal "update al día no repuso la que faltaba: rc $rc: $out"
  [ -f "$(TYCON_DIR)/harness/skills/lab-third-2/SKILL.md" ] && ok "…y no toca la que estaba bien" || mal "lab-third-2 desapareció"
  out="$(harness_release update --yes 2>&1)"
  case "$out" in *"que faltaban"*) mal "con todo entero, update igual dice que repuso: $out" ;; *) ok "con todo entero, update al día no repone nada" ;; esac
  # `only`: la que está bien no se vuelve a copiar (el registro no la nombra otra vez)
  N_COPIAS="$(grep -c "skills/lab-third-2 desde la caché" "$(LOG)")"
  rm -rf "$(TYCON_DIR)/harness/skills/lab-third"
  harness_release update --yes >/dev/null 2>&1
  [ "$(grep -c "skills/lab-third-2 desde la caché" "$(LOG)")" = "$N_COPIAS" ] && [ -f "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md" ] && ok "al día repone SÓLO lo que falta: la otra skill no se vuelve a copiar (only)" || mal "al día volvió a copiar la que estaba bien ($N_COPIAS → $(grep -c "skills/lab-third-2 desde la caché" "$(LOG)"))"
  # sin manifiesto en la caché, el contenido distinto NO se puede saber sin red: al día sólo cuenta lo que falta entero
  rm -rf "$(TYCON_DIR)"/third-party/*/skills__lab-third
  printf 'contenido mal\n' >> "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md"
  : > "$LAB_RELEASE_LOG"
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(( $(pedidos "tarball/$tp_commit") + $(pedidos "tar.gz/$tp_commit") ))" = 0 ] && grep -q "contenido mal" "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md" && ok "sin caché, al día (update sale 0, sin pedir el comprimido) no toca una skill presente con otro contenido: no puede saberlo sin red" || mal "sin caché, al día: rc $rc, pedidos $(( $(pedidos "tarball/$tp_commit") + $(pedidos "tar.gz/$tp_commit") )), contenido $(tail -1 "$(TYCON_DIR)/harness/skills/lab-third/SKILL.md"): $out"
  case "$out" in *"que faltaban"*) mal "sin caché dijo que repuso algo: $out" ;; *) ok "…y no dice que repuso nada" ;; esac
  # el filtro del manifiesto: un destino fuera del árbol y un commit sin forma de sha se dicen y no se tocan
  manifest_malo="{ \"retirement\": \"done\", \"third_party\": [ $(entry_tp lab-third skills/lab-third), { \"name\": \"fuera\", \"install\": \"download\", \"origin\": \"https://github.com/$LAB_RELEASE_ORG/$LAB_RELEASE_NAME\", \"commit\": \"$tp_commit\", \"path\": \"skills/tycon-pipeline\", \"tree\": \"$tp_tree\", \"target\": \"../fuera-del-arbol\", \"license\": \"MIT\" }, { \"name\": \"sin-sha\", \"install\": \"download\", \"origin\": \"https://github.com/$LAB_RELEASE_ORG/$LAB_RELEASE_NAME\", \"commit\": \"abc\", \"path\": \"skills/tycon-pipeline\", \"tree\": \"$tp_tree\", \"target\": \"skills/sin-sha\", \"license\": \"MIT\" } ] }"
  harness_lab_publish_stable 2026.10.07.8 scripts/publishing/third-party-skills.json "$manifest_malo"
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.8 ] && ok "con un manifiesto que trae entradas malas, la versión se instala igual" || mal "update con entradas malas: rc $rc: $out"
  case "$out" in *"../fuera-del-arbol"*"no es un destino dentro del árbol"*) ok "…el destino fuera del árbol se dice y no se toca" ;; *) mal "no dice el destino fuera del árbol: $out" ;; esac
  case "$out" in *"skills/sin-sha"*"no tiene forma de sha"*) ok "…y el commit sin forma de sha también" ;; *) mal "no dice el commit sin forma: $out" ;; esac
  [ ! -e "$(TYCON_DIR)/fuera-del-arbol" ] && [ ! -e "$(TYCON_DIR)/harness/skills/sin-sha" ] && [ -z "$(ls "$(TYCON_DIR)/incoming" 2>/dev/null)" ] && ok "…y nada se escribió fuera del árbol ni para esas entradas" || mal "se escribió algo para las entradas malas: $(ls "$(TYCON_DIR)" "$(TYCON_DIR)/incoming" 2>/dev/null | tr '\n' ' ')"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T13 ────────────────────────────────────────────
# T13 arma a mano el corte del cambio con carpetas (dos rename y swap.json), el de Mac y Linux. En Windows el arnés
# cambia siempre enlaces (tycon-home.js, linksMode): harness y previous son uniones a versions/<v>, con su propio diario,
# y mover una unión como si fuera una carpeta arma un disco que ahí no puede pasar. El corte de Windows, en cada etapa,
# lo mide harness-release-links.test.sh (T5); el respaldo de PowerShell, el ensayo de Windows (T16).
if corre T13 && [ "$EN_WINDOWS" = 1 ]; then
  echo "  ⏭    — T13 el corte entre los dos rename NO MEDIDO en Windows: ahí el cambio de versión es con enlaces y no con carpetas; lo mide harness-release-links.test.sh (T5)"
elif corre T13; then
  echo "T13 · un corte entre los dos rename se repara en el arranque siguiente desde el diario"
  harness_lab_create "$BASE/lab13" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  harness_lab_publish_stable 2026.10.07.2
  harness_release update --yes >/dev/null 2>&1
  # el corte: harness/ ya salió a previous-nueva, incoming/<v> todavía no entró — se simula con el diario en «harness-out»
  T="$(TYCON_DIR)"
  rm -rf "$T/trash"; mkdir -p "$T/incoming"
  mv "$T/harness" "$T/incoming/2026.10.07.9" && printf '{ "version": "2026.10.07.9", "files": [] , "commit": "x", "tree": "y" }\n' > "$T/incoming/2026.10.07.9/.tycon-release.json"
  printf '{ "schema": 1, "stage": "harness-out", "incoming": "%s", "version": "2026.10.07.9", "harness": "%s", "previous": "%s" }\n' "$T/incoming/2026.10.07.9" "$T/harness" "$T/previous" > "$T/swap.json"
  out="$(node "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap.js" startup 2>&1)"; rc=$?
  [ -d "$T/harness" ] && ok "el arranque (bootstrap.js) completó el cambio: harness/ está" || mal "harness/ no está tras el arranque: $out"
  [ ! -e "$T/swap.json" ] && ok "el diario se sacó" || mal "queda swap.json"
  grep -q "reparaci" "$(LOG)" && ok "el registro dice que reparó" || mal "el registro no dice reparación: $(tail -3 "$(LOG)")"
  # harness/ borrada a mano, con previous/: el arranque vuelve a la anterior (diario «harness-out» sin incoming)
  rm -rf "$T/harness"
  printf '{ "schema": 1, "stage": "harness-out", "incoming": "%s", "version": "x", "harness": "%s", "previous": "%s" }\n' "$T/incoming/nada" "$T/harness" "$T/previous" > "$T/swap.json"
  node "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap.js" startup >/dev/null 2>&1
  [ -d "$T/harness" ] && [ ! -e "$T/swap.json" ] && ok "sin la nueva, el arranque deshizo: previous → harness" || mal "no deshizo: $(ls "$T")"
  # por el respaldo en shell (sin node en el camino de la reparación)
  mv "$T/harness" "$T/incoming/2026.10.07.9"
  printf '{ "schema": 1, "stage": "harness-out", "incoming": "%s", "version": "2026.10.07.9", "harness": "%s", "previous": "%s" }\n' "$T/incoming/2026.10.07.9" "$T/harness" "$T/previous" > "$T/swap.json"
  bash "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap-fallback.sh" >/dev/null 2>&1
  [ -d "$T/harness" ] && [ ! -e "$T/swap.json" ] && ok "el respaldo en shell también repara desde el diario" || mal "el respaldo en shell no reparó: $(ls "$T")"
  grep -q "respaldo en shell" "$(LOG)" && ok "y lo dice en el registro" || mal "el respaldo no dejó su línea"
  # el corte justo DESPUÉS de escribir «previous-cleared» (o «start») pero antes del primer rename: harness/ ya no está
  # y la etapa es la vieja; bootstrap.js y el respaldo en shell lo completan igual
  mv "$T/harness" "$T/incoming/2026.10.07.9"
  printf '{ "schema": 1, "stage": "previous-cleared", "incoming": "%s", "version": "2026.10.07.9", "harness": "%s", "previous": "%s" }\n' "$T/incoming/2026.10.07.9" "$T/harness" "$T/previous" > "$T/swap.json"
  node "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap.js" startup >/dev/null 2>&1
  [ -d "$T/harness" ] && [ ! -e "$T/swap.json" ] && ok "«previous-cleared» con harness/ ausente: bootstrap.js completó el cambio" || mal "previous-cleared no se reparó: $(ls "$T")"
  mv "$T/harness" "$T/incoming/2026.10.07.9"
  printf '{ "schema": 1, "stage": "start", "incoming": "%s", "version": "2026.10.07.9", "harness": "%s", "previous": "%s" }\n' "$T/incoming/2026.10.07.9" "$T/harness" "$T/previous" > "$T/swap.json"
  bash "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap-fallback.sh" >/dev/null 2>&1
  [ -d "$T/harness" ] && [ ! -e "$T/swap.json" ] && ok "«start» con harness/ ausente: el respaldo en shell completó el cambio" || mal "start no se reparó en shell: $(ls "$T")"
  # con el candado del arnés tomado por un proceso vivo —una actualización en curso—, ni bootstrap.js ni el respaldo en
  # shell tocan el diario: es de ese cambio, y uno cortado lo repara el arranque siguiente (T-1535)
  LOCKD="$LAB_HOME/.claude/.tycon-pipeline/harness/harness.lock"
  sleep 300 & DORMIDO=$!; VIVO=$DORMIDO
  # el número que escribe el arnés: en Windows el de Windows, como arriba
  [ "$EN_WINDOWS" = 1 ] && VIVO="$(cat "/proc/$!/winpid" 2>/dev/null)"
  [ -n "$VIVO" ] || { mal "candado del arnés: no pude leer el número de proceso de Windows (/proc/$!/winpid)"; VIVO="sin-numero"; }
  mkdir -p "$LOCKD" && printf '%s\n%s\ntoken-lab\n' "$VIVO" "$(node -p 'require("os").hostname()')" > "$LOCKD/pid"
  mv "$T/harness" "$T/incoming/2026.10.07.9"
  printf '{ "schema": 1, "stage": "harness-out", "incoming": "%s", "version": "2026.10.07.9", "harness": "%s", "previous": "%s" }\n' "$T/incoming/2026.10.07.9" "$T/harness" "$T/previous" > "$T/swap.json"
  node "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap.js" startup >/dev/null 2>&1
  [ ! -e "$T/harness" ] && [ -d "$T/incoming/2026.10.07.9" ] && [ -e "$T/swap.json" ] && ok "con el candado tomado, bootstrap.js no tocó el diario ni las carpetas" || mal "bootstrap.js reparó con el candado tomado: $(ls "$T")"
  grep -q "no lo reparo ahora" "$(LOG)" && ok "y lo dice en el registro" || mal "el registro no dice por qué no reparó: $(tail -2 "$(LOG)")"
  bash "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap-fallback.sh" >/dev/null 2>&1
  [ ! -e "$T/harness" ] && [ -d "$T/incoming/2026.10.07.9" ] && [ -e "$T/swap.json" ] && ok "el respaldo en shell tampoco" || mal "el respaldo en shell reparó con el candado tomado: $(ls "$T")"
  kill "$DORMIDO" 2>/dev/null; wait "$DORMIDO" 2>/dev/null
  # muerto de verdad, y a nombre de un número que no existe: el suyo lo puede heredar otro programa (lib/dead-process.js)
  SIN_DUENO="$(node "$RAIZ/scripts/tests/lib/dead-process.js" disown "$LOCKD" "$VIVO" token-lab 2>&1)" || mal "candado del arnés: $SIN_DUENO"
  node "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap.js" startup >/dev/null 2>&1
  [ -d "$T/harness" ] && [ ! -e "$T/swap.json" ] && ok "con el dueño del candado muerto, el arranque siguiente lo pisa y repara" || mal "no reparó con el candado huérfano: $(ls "$T")"
  # sin node en el PATH el respaldo no sabe si harness.js arranca: no vuelve a nada, y lo dice. «Sin node» de verdad: los
  # comandos de /usr/bin y /bin en una carpeta propia, salvo node. `PATH=/usr/bin:/bin` no alcanzaba: en Ubuntu el
  # paquete nodejs pone node en /usr/bin (#1855). Para que el caso lo cuide en cualquier máquina, el /usr/bin que se
  # copia trae un node, como en ese Ubuntu.
  USR_CON_NODE="$BASE/usr-bin-con-node"; mkdir -p "$USR_CON_NODE"
  for f in /usr/bin/*; do ln -s "$f" "$USR_CON_NODE/${f##*/}" 2>/dev/null; done
  ln -sf "$(command -v node)" "$USR_CON_NODE/node"
  SIN_NODE="$BASE/bin-sin-node"; mkdir -p "$SIN_NODE"
  for d in "$USR_CON_NODE" /bin; do for f in "$d"/*; do b="${f##*/}"; case "$b" in node|nodejs) continue ;; esac; [ -e "$SIN_NODE/$b" ] || ln -s "$f" "$SIN_NODE/$b"; done; done
  mkdir -p "$T/previous"
  before="$(ls "$T/harness" | wc -l | tr -d ' ')"
  PATH="$SIN_NODE" bash "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap-fallback.sh" >/dev/null 2>&1
  [ "$(ls "$T/harness" | wc -l | tr -d ' ')" = "$before" ] && [ -d "$T/previous" ] && ok "sin node, el respaldo no volvió a previous/" || mal "sin node el respaldo movió carpetas: $(ls "$T")"
  grep -q "node no está en el PATH" "$(LOG)" && ok "y dice que node no está en el PATH" || mal "no dice que falta node: $(tail -2 "$(LOG)")"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── SJ ─────────────────────────────────────────────
# un cambio del autor (un archivo editado con node), empujado a main ANTES de publicar la versión: harness_lab_publish_stable
# escribe un solo archivo, y estos casos cambian uno que ya existe
autor_cambia() { # autor_cambia <script de node que recibe la carpeta del autor>
  local a="$LAB_AUTHOR_TREE"
  harness_lab_git "$a" fetch -q origin >/dev/null 2>&1
  harness_lab_git "$a" checkout -q -B main origin/main >/dev/null 2>&1 || return 1
  node -e "$1" "$a" || return 1
  harness_lab_git "$a" add -A >/dev/null && harness_lab_git "$a" commit -q -m "cambio del autor" >/dev/null && harness_lab_git "$a" push -q origin main >/dev/null 2>&1
}
if corre SJ; then
  echo "SJ · la actualización la juzga la salud de la versión que estaba, no la que trae la nueva (T-1529)"
  harness_lab_create "$BASE/labsj" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  [ "$INSTALL_RC" = 0 ] && ok "instalada 2026.10.07.1" || mal "install salió $INSTALL_RC: $INSTALL_OUT"
  # la versión 2 trae una salud que se da por roja sola: si la actualización la juzgara con ella, volvería atrás
  autor_cambia 'const f = process.argv[1] + "/scripts/setup/harness/health.js"; require("fs").appendFileSync(f, "\nmodule.exports.check = () => ({ ok: false, failures: [\"la salud que trae la versión nueva\"], warnings: [] });\n");' || mal "no pude cambiar la salud del autor"
  harness_lab_publish_stable 2026.10.07.2
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "la juzgó la salud de la 2026.10.07.1: la 2026.10.07.2 quedó instalada" || mal "la juzgó la salud que traía la versión nueva: rc $rc: $out"
  case "$out" in *"la salud que trae la versión nueva"*) mal "el motivo es el de la salud nueva: $out" ;; *) ok "el motivo de la salud nueva no aparece" ;; esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── CF ─────────────────────────────────────────────
if corre CF; then
  echo "CF · la copia fija se pone al día con la lista de la versión nueva en el arranque siguiente (T-1530)"
  harness_lab_create "$BASE/labcf" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  [ "$INSTALL_RC" = 0 ] && ok "instalada 2026.10.07.1" || mal "install salió $INSTALL_RC: $INSTALL_OUT"
  # la versión 2 suma un archivo a la copia fija: un id escrito a mano en fixedCopyFiles, como team-skill-extras.json
  autor_cambia '
const fs = require("fs"), p = require("path"), a = process.argv[1];
const f = p.join(a, "scripts/setup/harness.js");
const ancla = "out.push({ id: `${PROGRAM_DIR}/harness/team-skill-extras.json`, src: path.join(setup, \x27harness\x27, \x27team-skill-extras.json\x27) });";
const s = fs.readFileSync(f, "utf8");
if (!s.includes(ancla)) { console.error("no encontré el ancla de fixedCopyFiles"); process.exit(1); }
fs.writeFileSync(f, s.replace(ancla, ancla + "\n  out.push({ id: `${PROGRAM_DIR}/harness/lab-extra.json`, src: path.join(setup, \"harness\", \"lab-extra.json\") });"));
fs.writeFileSync(p.join(a, "scripts/setup/harness/lab-extra.json"), "{ \"lab\": true }\n");' || mal "no pude sumar el archivo a la copia fija del autor"
  harness_lab_publish_stable 2026.10.07.2
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "instalada 2026.10.07.2" || mal "update salió $rc: $out"
  EXTRA="$LAB_HOME/.claude/.tycon-pipeline/harness/program/harness/lab-extra.json"
  [ ! -e "$EXTRA" ] && ok "la actualización la copió con la lista de la 2026.10.07.1: el archivo nuevo no entró (el caso)" || mal "el archivo nuevo ya estaba tras la actualización: el caso no mide nada"
  node "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap.js" startup >/dev/null 2>&1
  [ -f "$EXTRA" ] && ok "el arranque siguiente, con el programa nuevo y la salud en verde, la puso al día" || mal "la copia fija sigue sin el archivo nuevo: $(tail -3 "$(LOG)")"
  [ "$(estado "'program/harness/lab-extra.json' in d['bootstrap']['sha256']")" = True ] && ok "y el estado registra su sha256" || mal "el estado no registra el archivo nuevo"
  grep -q "copia fija no traía" "$(LOG)" && ok "el registro lo dice" || mal "el registro no lo dice: $(tail -3 "$(LOG)")"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── CA ───────────────────────────────────────
# una actualización cortada DESPUÉS del cambio de carpetas y antes de grabar el estado (con el aplicador a mitad): harness/
# ya es la versión nueva y el estado sigue diciendo la anterior. El respaldo en shell nunca avanza, así que no es él
if corre CA; then
  echo "CA · una actualización cortada tras el cambio de carpetas: el arranque adopta la nueva sin marcar fallida a la anterior"
  harness_lab_create "$BASE/labca" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  [ "$INSTALL_RC" = 0 ] && ok "instalada 2026.10.07.1" || mal "install salió $INSTALL_RC: $INSTALL_OUT"
  harness_lab_publish_stable 2026.10.07.2
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "actualizada a 2026.10.07.2" || mal "update salió $rc: $out"
  # el corte: el estado vuelve a ser el de antes de la actualización (la versión, la fuente y la última salud de la .1),
  # con las carpetas ya cambiadas (harness/ la .2, previous/ la .1) y la marca de la salud pendiente de la .2
  python3 - "$(ESTADO)" "$(TYCON_DIR)/previous/.tycon-release.json" <<'PY'
import json, sys
f, prev = sys.argv[1], json.load(open(sys.argv[2], encoding='utf-8'))
d = json.load(open(f, encoding='utf-8'))
cur = d['version']['number']
cur_commit = [s for s in d['sources'] if s.get('kind') == 'release'][0]['commit']
for s in d['sources']:
    if s.get('kind') == 'release':
        s.update({'commit': prev['commit'], 'tree': prev['tree'], 'version': prev['version']})
d['version']['number'] = prev['version']
d['last_health_version'] = prev['version']
# la marca que graba la actualización antes de correr la salud: la versión nueva, con la salud pendiente
d['failed'] = {'commit': cur, 'sources': {'harness': cur_commit}, 'reason': 'interrupted', 'pending': 'health'}
json.dump(d, open(f, 'w', encoding='utf-8'), indent=2)
PY
  [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && [ "$(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']")" = 2026.10.07.2 ] \
    && ok "el corte armado: el estado dice 2026.10.07.1 y harness/ es la 2026.10.07.2" || mal "no pude armar el corte: estado $(estado "d['version']['number']")"
  antes="$(grep -c "el respaldo volvió atrás" "$(LOG)" 2>/dev/null)"
  node "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap.js" startup >/dev/null 2>&1
  [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "el arranque adoptó lo que hay en harness/ (2026.10.07.2)" || mal "el estado dice $(estado "d['version']['number']")"
  # 🔴 mutación: sin mirar el orden de las versiones, la anterior quedaba como fallida y doctor en rojo hasta otra versión
  [ "$(estado "d.get('failed')")" = None ] && ok "nada quedó como fallido (la 2026.10.07.1 no falló: se cortó la actualización)" || mal "quedó como fallida: $(estado "d.get('failed')")"
  [ "$(grep -c "el respaldo volvió atrás" "$(LOG)" 2>/dev/null)" = "$antes" ] && ok "el registro no dice que volvió el respaldo" || mal "el registro dice «el respaldo volvió atrás» por un corte hacia adelante"
  grep -q "la actualización se cortó antes de grabar el estado" "$(LOG)" && ok "el registro dice que la actualización se cortó" || mal "el registro no lo dice: $(tail -3 "$(LOG)")"
  [ "$(estado "d.get('last_health_version')")" = 2026.10.07.2 ] && ok "y la salud de la 2026.10.07.2 corrió en ese arranque" || mal "la última salud es de $(estado "d.get('last_health_version')")"
  case "$(estado "d.get('notice') or ''")" in *"quedó a medias (2026.10.07.1 → 2026.10.07.2"*) ok "el aviso dice que la actualización se cortó y se retomó" ;; *) mal "el aviso: $(estado "d.get('notice')")" ;; esac
  node "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap.js" startup >/dev/null 2>&1
  case "$(estado "d.get('notice') or ''")" in *"quedó a medias"*) mal "el aviso del corte sigue en el arranque siguiente: $(estado "d.get('notice')")" ;; *) ok "el arranque siguiente ya no lo repite" ;; esac
  out="$(harness doctor 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "doctor sin rojos después" || mal "doctor salió $rc: $(printf '%s\n' "$out" | grep -v '✓' | head -4)"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── CC ─────────────────────────────────────────────
# T-2371: una actualización cortada DESPUÉS de refrescar la copia fija (que ya borró el módulo que la versión nueva no
# trae) y antes de grabar el estado con la lista nueva. El estado del disco dice «salud pendiente» con la lista vieja
# corte: el estado como lo grabó la actualización antes de la salud (la 2, salud pendiente), con la lista de la copia
# fija de la 1 y la última salud de la 1 (guardado en cc-estado-1.json después de instalar la 1)
corte() {
  python3 - "$(ESTADO)" "$BASE/cc-estado-1.json" <<'PY'
import json, sys
f, old = sys.argv[1], json.load(open(sys.argv[2], encoding='utf-8'))
d = json.load(open(f, encoding='utf-8'))
commit = [s for s in d['sources'] if s.get('kind') == 'release'][0]['commit']
d['bootstrap'] = old['bootstrap']
d['last_health_version'] = old.get('last_health_version')
d['failed'] = {'commit': d['version']['number'], 'sources': {'harness': commit}, 'reason': 'interrupted', 'pending': 'health'}
json.dump(d, open(f, 'w', encoding='utf-8'), indent=2)
PY
}
if corre CC; then
  echo "CC · una actualización cortada tras refrescar la copia fija: la salud retomada no vuelve atrás por el módulo retirado (T-2371)"
  harness_lab_create "$BASE/labcc" || no_medido
  harness_lab_release_server || no_medido
  # la 1 trae un módulo de la copia fija que la 2 saca (como repoint.js en la 2026.12.28.1)
  autor_cambia 'require("fs").writeFileSync(process.argv[1] + "/scripts/setup/harness/lab-retired.js", "module.exports = {};\n");' || mal "no pude sumar el módulo a la 1"
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  [ "$INSTALL_RC" = 0 ] && ok "instalada 2026.10.07.1" || mal "install salió $INSTALL_RC: $INSTALL_OUT"
  # la carpeta de la copia fija se la pide al arnés (la que mira doctor; en Windows no es la del registro), y lo que se
  # mira o se borra ahí lo hace node con esa ruta como argumento: Git Bash no traduce una ruta de Windows dentro del texto.
  # Dice «si» o «no» (si el archivo está después); un error (no cargó, o borrar algo que no estaba) no dice ninguna de las dos
  STATE_JS="$LAB_HOME/.tycon/harness/scripts/setup/harness/state.js"
  en_copia() { node -e 'const fs = require("fs"), p = require("path"); const f = p.join(require(process.argv[1]).paths(process.argv[2]).bootstrapDir, process.argv[4]); if (process.argv[3] === "rm") fs.rmSync(f); console.log(fs.existsSync(f) ? "si" : "no");' "$STATE_JS" "$LAB_HOME" "$1" "$2" 2>&1; }
  [ "$(en_copia hay program/harness/lab-retired.js)" = si ] && ok "la copia fija de la 1 trae el módulo" || mal "la copia fija de la 1 no trae el módulo: el caso no mide nada"
  cp "$(ESTADO)" "$BASE/cc-estado-1.json"
  autor_cambia 'require("fs").rmSync(process.argv[1] + "/scripts/setup/harness/lab-retired.js");' || mal "no pude sacar el módulo de la 2"
  harness_lab_publish_stable 2026.10.07.2
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "actualizada a 2026.10.07.2" || mal "update salió $rc: $out"
  [ "$(en_copia hay program/harness/lab-retired.js)" = no ] && ok "la copia fija refrescada ya no tiene el módulo" || mal "el módulo sigue en la copia fija"
  corte
  [ "$(estado "'program/harness/lab-retired.js' in d['bootstrap']['sha256']")" = True ] && ok "el corte armado: salud pendiente y la lista de la 1" || mal "no pude armar el corte"
  harness_lab_bootstrap startup >/dev/null 2>&1
  # 🔴 mutación: sin el arreglo, la salud retomada daba «copia fija de arranque incompleta» y volvía a la 1
  [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "el arranque retomó la salud y se quedó en la 2026.10.07.2" || mal "volvió a $(estado "d['version']['number']"): $(estado "d.get('notice')")"
  [ "$(estado "d.get('failed')")" = None ] && ok "nada quedó como fallido" || mal "quedó como fallida: $(estado "d.get('failed')")"
  [ "$(estado "'program/harness/lab-retired.js' in d['bootstrap']['sha256']")" = False ] && ok "la lista de la copia fija quedó la de la 2" || mal "la lista sigue nombrando el módulo retirado"
  out="$(harness_release doctor 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "doctor sin rojos después" || mal "doctor salió $rc: $(printf '%s\n' "$out" | grep -v '✓' | head -4)"
  # el límite: el mismo corte con un archivo que la 2 SÍ trae y falta en la copia sigue siendo una copia incompleta.
  corte
  quita="$(en_copia rm program/harness/team-skill-extras.json)"
  [ "$quita" = no ] && ok "la copia ya no tiene team-skill-extras.json" || mal "no pude sacar team-skill-extras.json de la copia fija: ${quita:0:200}"
  harness_lab_bootstrap startup >/dev/null 2>&1
  # lo que hace el producto, en las dos: la salud retomada sale en rojo por el archivo que falta (sólo ése) y el árbol
  # vuelve a la 1. El registro se lee con node (su carpeta, la que da state.js)
  sana="$(node -e "const fs = require('fs'); try { const t = fs.readFileSync(require(process.argv[1]).paths(process.argv[2]).log, 'utf8'); console.log(t.split(/\r?\n/).filter((l) => l.includes('salud pendiente: la versión 2026.10.07.2 no quedó sana')).pop() || ''); } catch (e) { console.log(''); }" "$STATE_JS" "$LAB_HOME")"
  case "$sana" in *"copia fija de arranque incompleta: faltan program/harness/team-skill-extras.json)"*"volvió sola a 2026.10.07.1"*) ok "con un archivo que la 2 trae y falta, la salud sigue en rojo y vuelve a la 1" ;; *) mal "la salud retomada no salió en rojo por el archivo que falta: «${sana:0:240}»" ;; esac
  case "$sana" in *lab-retired.js*) mal "la salud cuenta también el módulo retirado: ${sana:0:240}" ;; *) ok "la falla no cuenta el módulo retirado" ;; esac
  [ "$(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']")" = 2026.10.07.1 ] && ok "el árbol en uso es la 2026.10.07.1" || mal "el árbol en uso no volvió a la 1: $(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']")"
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) echo "  ⏭    — CC el estado grabado tras la vuelta atrás NO MEDIDO en Windows: la limpieza borra la carpeta de la versión deshecha mientras su programa corre y el arranque se cae antes de grabar (T-2379)" ;;
    *)
      [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && ok "el estado dice la 2026.10.07.1" || mal "el estado no volvió a la 1: $(estado "d['version']['number']"), failed.reason $(estado "(d.get('failed') or {}).get('reason')")"
      case "$(estado "d.get('notice') or ''")" in *"copia fija de arranque incompleta"*team-skill-extras.json*) ok "el aviso nombra el archivo que falta" ;; *) mal "el aviso: $(estado "d.get('notice')")" ;; esac ;;
  esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── CD ─────────────────────────────────────────────
# una máquina trabada por el corte, con versiones que no toleran el módulo retirado, se destraba sola al llegar una que sí
if corre CD; then
  echo "CD · una máquina ya trabada por el corte (con el código de antes) se destraba sola al llegar la versión con el arreglo (T-2371)"
  harness_lab_create "$BASE/labcd" || no_medido
  harness_lab_release_server || no_medido
  # la 1 y la 2, sin el arreglo: el renglón de los retirados vuelve a no retirar nada. La 3 lo trae de nuevo. La 1
  # trae además un módulo de la copia fija que la 2 saca
  export CD_LINE="  const retired = state.failed && state.failed.pending === 'health' ? ids.filter((f) => !installed[f] && !inTree[f] && !BOOTSTRAP_FILES.includes(f)) : [];"
  export CD_WITHOUT="  const retired = [];"
  cd_cambia() { autor_cambia 'const fs = require("fs"), a = process.argv[1], f = a + "/scripts/setup/harness.js", m = a + "/scripts/setup/harness/lab-retired.js"; const t = fs.readFileSync(f, "utf8"); const [de, a2] = process.env.CD_DIR === "saca" ? [process.env.CD_LINE, process.env.CD_WITHOUT] : [process.env.CD_WITHOUT, process.env.CD_LINE]; if (!t.includes(de + "\n")) throw new Error("no encontré el renglón de los retirados"); fs.writeFileSync(f, t.replace(de + "\n", a2 + "\n")); if (process.env.CD_MOD === "suma") fs.writeFileSync(m, "module.exports = {};\n");'; }
  CD_DIR=saca CD_MOD=suma cd_cambia || mal "no pude armar la 1 sin el arreglo"
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  [ "$INSTALL_RC" = 0 ] && ok "instalada 2026.10.07.1 (sin el arreglo)" || mal "install salió $INSTALL_RC: $INSTALL_OUT"
  cp "$(ESTADO)" "$BASE/cc-estado-1.json"
  autor_cambia 'require("fs").rmSync(process.argv[1] + "/scripts/setup/harness/lab-retired.js");' || mal "no pude sacar el módulo de la 2"
  harness_lab_publish_stable 2026.10.07.2
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "actualizada a 2026.10.07.2 (sin el arreglo)" || mal "update salió $rc: $out"
  # el corte y el arranque sin el arreglo: se traba en la 1. Un segundo arranque, como la sesión siguiente
  corte
  harness_lab_bootstrap startup >/dev/null 2>&1
  harness_lab_bootstrap startup >/dev/null 2>&1
  [ "$(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']")" = 2026.10.07.1 ] && ok "trabada: el árbol en uso volvió a la 2026.10.07.1" || mal "no se trabó: el árbol en uso es $(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']"); el caso no mide nada"
  harness_release doctor >/dev/null 2>&1 && mal "trabada pero doctor sin rojos: el caso no mide nada" || ok "trabada: doctor en rojo"
  # llega la 3, con el arreglo
  CD_DIR=pone cd_cambia || mal "no pude armar la 3 con el arreglo"
  harness_lab_publish_stable 2026.10.07.3
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "la actualización a la 3 salió 0" || mal "update a la 3 salió $rc: $(printf '%s' "$out" | head -3)"
  [ "$(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']")" = 2026.10.07.3 ] && ok "el árbol en uso es la 2026.10.07.3" || mal "el árbol en uso es $(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']")"
  [ "$(estado "d['version']['number']")" = 2026.10.07.3 ] && ok "el estado dice la 2026.10.07.3" || mal "el estado dice $(estado "d['version']['number']"), failed $(estado "(d.get('failed') or {}).get('reason')")"
  [ "$(estado "d.get('failed')")" = None ] && ok "nada quedó como fallido" || mal "quedó como fallida: $(estado "d.get('failed')")"
  [ "$(estado "'program/harness/lab-retired.js' in d['bootstrap']['sha256']")" = False ] && ok "la lista de la copia fija ya no nombra el módulo retirado" || mal "la lista sigue nombrando el módulo retirado"
  out="$(harness_release doctor 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "doctor sin rojos: destrabada" || mal "doctor salió $rc: $(printf '%s\n' "$out" | grep '✗' | head -3)"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── CE ─────────────────────────────────────────────
# la copia fija después de una vuelta atrás sola: la de la versión que quedó, comparada archivo por archivo con su árbol
if corre CE; then
  echo "CE · la vuelta atrás sola al arrancar repone la copia fija de la versión que quedó (T-2377)"
  harness_lab_create "$BASE/labce" || no_medido
  harness_lab_release_server || no_medido
  # la 1 trae un módulo que la 2 saca, y cada una su bootstrap.js: el contenido dice de cuál es la copia
  autor_cambia 'const fs = require("fs"), d = process.argv[1] + "/scripts/setup/harness/"; fs.writeFileSync(d + "lab-retired.js", "module.exports = {};\n"); fs.appendFileSync(d + "bootstrap.js", "// lab: la 1\n");' || mal "no pude armar la 1"
  harness_lab_publish_stable 2026.10.07.1
  autor_cambia 'const fs = require("fs"), d = process.argv[1] + "/scripts/setup/harness/"; fs.rmSync(d + "lab-retired.js"); fs.appendFileSync(d + "bootstrap.js", "// lab: la 2\n");' || mal "no pude armar la 2"
  harness_lab_publish_stable 2026.10.07.2
  # una máquina nueva por caso, de la 1 a la 2, con el corte: la copia fija ya es la de la 2; el estado, el de antes de la
  # salud con la lista de la 1
  ce_en_la_2() {
    instala 2026.10.07.1
    [ "$INSTALL_RC" = 0 ] || mal "$1: install salió $INSTALL_RC: $INSTALL_OUT"
    cp "$(ESTADO)" "$BASE/cc-estado-1.json"
    CE_COPIA="$(node -p 'require(process.argv[1]).paths(process.argv[2]).bootstrapDir' "$LAB_HOME/.tycon/harness/scripts/setup/harness/state.js" "$LAB_HOME")"
    harness_release update --yes >/dev/null 2>&1
    [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && grep -q "lab: la 2" "$CE_COPIA/bootstrap.js" && ok "$1: en la 2, con su copia fija" || mal "$1: no quedó en la 2 con su copia fija: el caso no mide nada"
    [ "${2:-}" = sin-corte ] || corte
  }
  # la 2 no arranca: el respaldo en shell vuelve las carpetas a la 1 y el arranque siguiente lo registra
  ce_respaldo() {
    printf 'esto no es js (\n' > "$(TYCON_DIR)/harness/scripts/setup/harness.js"
    bash "$CE_COPIA/bootstrap-fallback.sh" >/dev/null 2>&1
    harness_lab_bootstrap startup >/dev/null 2>&1
    ce_repuesta "$1"
  }
  # la copia y su lista son las del árbol de la 1; doctor no acusa la copia (sí la actualización fallida, a propósito)
  ce_repuesta() {
    [ "$(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']")" = 2026.10.07.1 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && ok "$1: volvió a la 1" || mal "$1: no volvió a la 1: $(estado "d.get('notice')")"
    grep -q "lab: la 1" "$CE_COPIA/bootstrap.js" && ! grep -q "lab: la 2" "$CE_COPIA/bootstrap.js" && ok "$1: la copia fija es la de la 1, por su contenido" || mal "$1: la copia fija no es la de la 1: $(tail -1 "$CE_COPIA/bootstrap.js")"
    # cada módulo del árbol, igual en la copia (el que falta también cuenta), y ninguno de más
    ce_arbol="$(TYCON_DIR)/harness/scripts/setup/harness"
    { for f in "$ce_arbol"/*.js "$ce_arbol/team-skill-extras.json"; do cmp -s "$f" "$CE_COPIA/program/harness/${f##*/}" || echo "falta o difiere: ${f##*/}"; done
      for f in "$CE_COPIA/program/harness"/*; do [ -f "$ce_arbol/${f##*/}" ] || echo "de más: ${f##*/}"; done; } > "$BASE/ce-diff.txt"
    [ ! -s "$BASE/ce-diff.txt" ] && cmp -s "$CE_COPIA/program/harness.js" "$(TYCON_DIR)/harness/scripts/setup/harness.js" && [ -f "$CE_COPIA/program/harness/lab-retired.js" ] && ok "$1: su programa y sus módulos son los del árbol que quedó" || mal "$1: el programa de la copia difiere del árbol: $(head -3 "$BASE/ce-diff.txt")"
    [ "$(estado "d['bootstrap']['version']")" = 2026.10.07.1 ] && ok "$1: el estado registra la copia de la 1" || mal "$1: el estado registra la copia de $(estado "d['bootstrap']['version']")"
    out="$(harness_release doctor 2>&1 | grep '✗')"
    case "$out" in *"copia fija"*) mal "$1: doctor acusa la copia fija: $out" ;; *"última actualización fallida: 2026.10.07.2"*) ok "$1: doctor no acusa la copia fija, sólo la actualización fallida" ;; *) mal "$1: doctor no dijo lo esperado: ${out:0:240}" ;; esac
  }
  ce_en_la_2 "salud en rojo"
  rm "$CE_COPIA/program/harness/team-skill-extras.json"
  harness_lab_bootstrap startup >/dev/null 2>&1
  ce_repuesta "salud en rojo"
  # con la 2 ya grabada en el estado (la copia y su lista son las de la 2), y con el corte
  ce_en_la_2 "respaldo en shell" sin-corte
  ce_respaldo "respaldo en shell"
  ce_en_la_2 "respaldo en shell tras un corte"
  ce_respaldo "respaldo en shell tras un corte"
  # sin poder reponerla (una carpeta en el lugar del módulo que la 1 trae): el arranque sale 0, vuelve igual y lo dice
  ce_en_la_2 "sin poder reponerla"
  rm "$CE_COPIA/program/harness/team-skill-extras.json"
  mkdir "$CE_COPIA/program/harness/lab-retired.js"
  harness_lab_bootstrap startup >/dev/null 2>&1; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && ok "sin poder reponerla: el arranque sale 0 y vuelve a la 1" || mal "sin poder reponerla: rc $rc, versión $(estado "d['version']['number']")"
  ce_aviso() { case "$(estado "d.get('notice') or ''")" in *"volvió a 2026.10.07.1, pero NO pude reponer la copia fija de arranque"*"harness.js install --version 2026.10.07.1"*) ok "sin poder reponerla: $1" ;; *) mal "sin poder reponerla: $1: el aviso es: $(estado "d.get('notice')")" ;; esac; }
  ce_aviso "el aviso lo dice, con el comando de una versión bajada"
  # sin el aviso ya grabado: si el arranque siguiente muere, no queda uno viejo que lo tape
  node -e 'const fs = require("fs"), f = process.argv[1], d = JSON.parse(fs.readFileSync(f, "utf8")); delete d.notice; fs.writeFileSync(f, JSON.stringify(d, null, 2));' "$(ESTADO)" && [ "$(estado "d.get('notice')")" = None ] || mal "sin poder reponerla: no pude borrar el aviso grabado: lo que sigue no mide nada"
  harness_lab_bootstrap startup >/dev/null 2>&1; rc=$?
  [ "$rc" = 0 ] || mal "sin poder reponerla: el arranque siguiente salió $rc"
  ce_aviso "el arranque siguiente lo sigue diciendo"
  # el comando del aviso la repone, una vez sacado lo que estorbaba
  rmdir "$CE_COPIA/program/harness/lab-retired.js"
  out="$(harness_release install --version 2026.10.07.1 --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && grep -q "lab: la 1" "$CE_COPIA/bootstrap.js" && [ -f "$CE_COPIA/program/harness/lab-retired.js" ] && [ -f "$CE_COPIA/program/harness/team-skill-extras.json" ] && ok "sin poder reponerla: el comando del aviso repone la copia" || mal "sin poder reponerla: el comando del aviso salió $rc y no la repuso: ${out:0:300}"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T17 ────────────────────────────────────────────
if corre T17; then
  echo "T17 · doctor en release: cada archivo contra su manifiesto; lo de terceros no es «de más»; sin git; sin red salvo --fetch"
  harness_lab_create "$BASE/lab17" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  T="$(TYCON_DIR)"
  out="$(harness_release doctor 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "doctor sale 0 sobre la instalación sana" || mal "doctor salió $rc: $out"
  case "$out" in *"2026.10.07.1"*"stable"*|*"stable"*"2026.10.07.1"*) ok "dice la versión y el canal" ;; *) mal "no dice versión y canal: $out" ;; esac
  case "$out" in *"sin versión anterior"*) ok "dice que no hay previous/" ;; *) mal "no habla de previous/: $out" ;; esac
  case "$out" in *"son los del manifiesto"*) ok "los archivos son los del manifiesto" ;; *) mal "no compara con el manifiesto: $out" ;; esac
  # un archivo editado y uno de más: aviso con la ruta, sin rojo
  printf '// editado a mano\n' >> "$T/harness/README.md"
  printf 'x\n' > "$T/harness/scripts/de-mas.txt"
  out="$(harness_release doctor 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "editado y de más: doctor sigue en 0 (avisos)" || mal "doctor salió $rc: $out"
  case "$out" in *"README.md: editado en la carpeta del arnés"*) ok "nombra el editado con su ruta" ;; *) mal "no nombra README.md editado: $out" ;; esac
  case "$out" in *"scripts/de-mas.txt: de más"*) ok "nombra el de más con su ruta" ;; *) mal "no nombra de-mas.txt: $out" ;; esac
  rm -f "$T/harness/scripts/de-mas.txt"
  # lo de terceros no cuenta como de más
  mkdir -p "$T/harness/skills/lab-third"; printf '# tercero\n' > "$T/harness/skills/lab-third/SKILL.md"
  printf '{ "retirement": "done", "thirdParty": [ { "name": "lab-third", "install": "download", "target": "skills/lab-third" } ] }\n' > "$T/harness/scripts/publishing/third-party-skills.json"
  out="$(harness_release doctor 2>&1)"
  case "$out" in *"lab-third"*) mal "lo de terceros se contó como de más: $out" ;; *) ok "lo de terceros no se cuenta como de más" ;; esac
  # sin git en el PATH, doctor corre igual; sin --fetch no sale a la red
  : > "$LAB_RELEASE_LOG"
  # Un python3 que es un atajo de un gestor de versiones (pyenv; asdf o volta para node): un guion que llama al gestor,
  # que no está en el PATH reducido. Se arma uno de mentira delante del PATH, como en la máquina del reporte (#1855).
  PY_REAL="$(command -v python3)"
  mkdir -p "$BASE/gestor-bin" "$BASE/atajos"
  printf '#!/bin/sh\nshift 2\nexec "%s" "$@"\n' "$PY_REAL" > "$BASE/gestor-bin/pyenv-falso"
  printf '#!/bin/sh\nexec pyenv-falso exec python3 "$@"\n' > "$BASE/atajos/python3"
  chmod +x "$BASE/gestor-bin/pyenv-falso" "$BASE/atajos/python3"
  # Se enlaza el ejecutable real, no el primero del PATH: el atajo, sin su gestor, no contesta ni a --version
  mkdir -p "$BASE/bin-sin-git"
  real_de() { # $1 = comando → la ruta del ejecutable que de verdad corre, preguntándole a él mismo
    local PATH="$BASE/atajos:$BASE/gestor-bin:$PATH"
    case "$1" in
      node) node -p process.execPath 2>/dev/null ;;
      python3) python3 -c 'import sys; print(sys.executable)' 2>/dev/null ;;
      *) command -v "$1" ;;
    esac
  }
  for b in node python3 bash sh; do p="$(real_de $b)"; [ -n "$p" ] && ln -sf "$p" "$BASE/bin-sin-git/$b"; done
  # en Windows el arnés pide PowerShell 7 (doctor lo da por requisito): va su carpeta, que no trae git
  SIN_GIT="$BASE/bin-sin-git"; [ "$EN_WINDOWS" = 1 ] && SIN_GIT="$SIN_GIT:$(dirname "$(command -v pwsh)")"
  out="$(PATH="$SIN_GIT" harness_release doctor 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "sin git en el PATH, doctor sale 0" || mal "sin git: doctor salió $rc: $out"
  case "$out" in *"falta git"*) mal "pide git: $out" ;; *) ok "no pide git" ;; esac
  [ "$(( $(pedidos repos) + $(pedidos info/refs) ))" = 0 ] && ok "sin --fetch no sale a la red" || mal "doctor salió a la red sin --fetch"
  out="$(harness_release doctor --fetch 2>&1)"
  [ "$(pedidos 'info/refs')" -ge 1 ] && ok "--fetch sí mira la red (info/refs: sin permiso no gasta la API)" || mal "--fetch no miró la red"
  case "$out" in *"red: "*) ok "y dice qué vio" ;; *) mal "no dice qué vio: $out" ;; esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T18 ────────────────────────────────────────────
if corre T18; then
  echo "T18 · los avisos sobre una instalación release: ninguno corre git sobre ~/.tycon; leen el clon declarado o callan; ninguno rojo"
  harness_lab_create "$BASE/lab18" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  T="$(TYCON_DIR)"
  harness_lab_git_witness
  # los avisos REALES del repo bajo prueba, apuntados al árbol bajado (TYCON_GUIDES_DIR) y con la HOME de juguete
  avisos="scripts/hooks/branch-guard-notice.js scripts/hooks/dependencies-notice.js scripts/hooks/dashboard-notice.js scripts/hooks/production-notice.js"
  corre_avisos() { # corre_avisos <etiqueta>
    local a out rc
    for a in $avisos; do
      [ -f "$RAIZ/$a" ] || continue
      out="$(TYCON_GUIDES_DIR="$T/harness" TYCON_EVAL_SANDBOX= node "$RAIZ/$a" 2>&1 </dev/null)"; rc=$?
      [ "$rc" = 0 ] && ok "$1 $(basename "$a") sale 0" || mal "$1 $(basename "$a") salió $rc: $out"
      case "$out" in *"not a git"*|*"no es un clon"*|*"no es un repo"*|*"no pude leer lo publicado"*|*"fatal:"*) mal "$1 $(basename "$a") se quejó del git: $out" ;; *) ok "$1 $(basename "$a") no se queja de git" ;; esac
    done
  }
  corre_avisos "sin clon declarado:"
  [ -z "$(grep -- "/.tycon/" "$LAB_GIT_WITNESS_LOG" 2>/dev/null)" ] && ok "ningún aviso corrió git sobre ~/.tycon" || mal "git sobre ~/.tycon: $(grep -- "/.tycon/" "$LAB_GIT_WITNESS_LOG" | head -3)"
  # una ruta que no vale no se guarda: relativa, inexistente o sin .git
  for bad in "relativa/clon" "$BASE/no-existe" "$LAB_HOME"; do
    out="$(printf '%s' "$bad" | harness_release config set paths.maintained 2>&1)"; rc=$?
    [ "$rc" = 2 ] && ok "paths.maintained rechaza «$(basename "$bad")» (${out})" || mal "paths.maintained aceptó «${bad}» (rc=${rc})"
  done
  # con el clon que la máquina mantiene declarado: los que miran el repo lo leen
  # la ruta entra por la entrada estándar, que Git Bash no traduce: en Windows va como la escribiría una persona ahí
  # (C:/…), no con la forma de bash (/tmp/…), que el Node de Windows no encuentra
  MANT="$LAB_TREE"; [ "$EN_WINDOWS" = 1 ] && MANT="$(cygpath -m "$LAB_TREE")"
  out="$(printf '%s' "$MANT" | harness_release config set paths.maintained 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "paths.maintained acepta el clon" || mal "paths.maintained rechazó el clon (rc=${rc}): $out"
  : > "$LAB_GIT_WITNESS_LOG"
  corre_avisos "con paths.maintained:"
  [ -z "$(grep -- "/.tycon/" "$LAB_GIT_WITNESS_LOG" 2>/dev/null)" ] && ok "tampoco ahora git sobre ~/.tycon" || mal "git sobre ~/.tycon: $(grep -- "/.tycon/" "$LAB_GIT_WITNESS_LOG" | head -3)"
  [ "$(node -e 'const h=require(process.argv[1]);process.stdout.write(String(h.maintainedDir(process.env.HOME, "x")))' "$RAIZ/scripts/setup/harness/tycon-home.js")" = "$MANT" ] && ok "maintainedDir devuelve el clon declarado" || mal "maintainedDir no devuelve paths.maintained"
  # y con el clon de MANTENIMIENTO declarado (de ahí leen la noche los avisos: scripts/lib/night-data.js; su lectura
  # la prueba scripts/tests/night-notices.test.js): tampoco git sobre ~/.tycon, ni queja
  out="$(printf '%s' "$MANT" | harness_release config set paths.maintainers 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "paths.maintainers acepta el clon (la misma forma que paths.maintained)" || mal "paths.maintainers rechazó el clon (rc=${rc}): $out"
  : > "$LAB_GIT_WITNESS_LOG"
  corre_avisos "con paths.maintainers:"
  [ -z "$(grep -- "/.tycon/" "$LAB_GIT_WITNESS_LOG" 2>/dev/null)" ] && ok "con el clon de mantenimiento declarado, tampoco git sobre ~/.tycon" || mal "git sobre ~/.tycon: $(grep -- "/.tycon/" "$LAB_GIT_WITNESS_LOG" | head -3)"
  harness_release config unset paths.maintainers >/dev/null 2>&1
  # el consejo «git pull» del instalador y de pipeline.js: sobre una instalación release dice harness.js update.
  # El tramo del instalador sólo se imprime cuando falta un control en el disco: se ejercita su rama a mano, con el
  # estado release de esta máquina
  out="$(bash -c 'SCRIPT_DIR="$1"; HOME="$2"; _tcg_root="$(cd "$SCRIPT_DIR/.." && pwd)"; _state_file="$(node -e "process.stdout.write(require(process.argv[1]).stateDir())" "$SCRIPT_DIR/setup/harness/tycon-home.js" 2>/dev/null)/harness-state.json"; if grep -q "\"kind\":[[:space:]]*\"release\"" "$_state_file" 2>/dev/null; then echo "     node $_tcg_root/scripts/setup/harness.js update"; else echo "     git -C x pull --ff-only && git -C $_tcg_root pull --ff-only"; fi' _ "$T/harness/scripts" "$LAB_HOME")"
  case "$out" in *"harness.js update"*) ok "el consejo del instalador en release dice harness.js update" ;; *) mal "el consejo del instalador sigue diciendo git pull: $out" ;; esac
  # pipeline.js está partido en lib/pipeline-*.js: el consejo puede vivir en una de sus partes
  grep -q 'harness.js update; en un clon, git pull' "$RAIZ/skills/tycon-pipeline/scripts/pipeline.js" "$RAIZ"/skills/tycon-pipeline/scripts/lib/pipeline-*.js && ok "el consejo de pipeline.js nombra harness.js update antes que git pull" || mal "pipeline.js sigue aconsejando sólo git pull"
  grep -q '"kind":\[\[:space:\]\]\*"release"' "$RAIZ/scripts/install-tycon-hooks.sh" && ok "el instalador decide el consejo por la forma de la instalación" || mal "el instalador no mira la forma de la instalación"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T19 ────────────────────────────────────────────
if corre T19; then
  echo "T19 · el respaldo en shell en release: con harness.js roto vuelve a previous/ y aplica, sin git ni bajar nada; sin previous/, el aviso"
  harness_lab_create "$BASE/lab19" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  T="$(TYCON_DIR)"
  harness_lab_git_witness
  : > "$LAB_RELEASE_LOG"
  # sin previous/ y con harness.js roto: el respaldo no baja nada, aplica con lo que hay y deja el aviso con el comando
  cp "$T/harness/scripts/setup/harness.js" "$BASE/harness.js.sano"
  printf "'use strict';\nfunction roto( {\n" > "$T/harness/scripts/setup/harness.js"
  out="$(bash "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap-fallback.sh" 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "el respaldo sale 0" || mal "el respaldo salió $rc: $out"
  grep -q "install --version" "$(LOG)" && ok "sin previous/: el registro deja el comando install --version" || mal "el registro no nombra install --version: $(tail -2 "$(LOG)")"
  [ ! -s "$LAB_GIT_WITNESS_LOG" ] && ok "git no se invocó" || mal "el respaldo invocó git: $(head -2 "$LAB_GIT_WITNESS_LOG")"
  [ "$(( $(pedidos tarball) + $(pedidos tar.gz) ))" = 0 ] && ok "no bajó nada" || mal "el respaldo pidió un comprimido"
  cp "$BASE/harness.js.sano" "$T/harness/scripts/setup/harness.js"
  # con previous/: vuelve a ella y aplica desde ~/.tycon/harness
  harness_lab_publish_stable 2026.10.07.2
  harness_release update --yes >/dev/null 2>&1
  printf "'use strict';\nfunction roto( {\n" > "$T/harness/scripts/setup/harness.js"
  : > "$LAB_GIT_WITNESS_LOG"
  antes_app="$(grep -c '^run ' "$LAB_HOME/.claude/.tycon-pipeline/lab-applier.log" 2>/dev/null || echo 0)"
  out="$(bash "$LAB_HOME/.claude/.tycon-pipeline/harness/bootstrap-fallback.sh" 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "el respaldo sale 0" || mal "el respaldo salió $rc: $out"
  [ "$(j "$T/harness/.tycon-release.json" "d['version']")" = 2026.10.07.1 ] && ok "volvió a previous/ (la .1 es harness/ otra vez)" || mal "harness/ es $(j "$T/harness/.tycon-release.json" "d['version']")"
  [ -d "$T/trash/"failed-* ] 2>/dev/null && ok "la rota quedó apartada en trash/" || mal "la versión rota no se apartó: $(ls "$T")"
  despues_app="$(grep -c '^run ' "$LAB_HOME/.claude/.tycon-pipeline/lab-applier.log" 2>/dev/null || echo 0)"
  [ "$despues_app" -gt "$antes_app" ] && ok "corrió el aplicador de ~/.tycon/harness" || mal "el aplicador no corrió ($antes_app → $despues_app)"
  [ ! -s "$LAB_GIT_WITNESS_LOG" ] && ok "sin git" || mal "invocó git: $(head -2 "$LAB_GIT_WITNESS_LOG")"
  grep -q "volv" "$(LOG)" && ok "el registro dice que volvió" || mal "el registro no lo dice: $(tail -2 "$(LOG)")"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T14 ────────────────────────────────────────────
# En Windows el cambio de versión es con enlaces: previous/ es un enlace a versions/<v> y no hay una carpeta previous/
# vieja que apartar a trash/. La limpieza que le corresponde (versions/ libre se va, la tomada y la nombrada quedan) la
# mide harness-release-links.test.sh (T11). Mac y Linux la siguen midiendo acá.
if corre T14 && [ "$EN_WINDOWS" = 1 ]; then
  echo "  ⏭    — T14 la previous/ vieja a trash/ NO MEDIDO en Windows: ahí previous/ es un enlace a versions/<v> y no una carpeta; la limpieza de versions/ la mide harness-release-links.test.sh (T11)"
elif corre T14; then
  echo "T14 · la previous/ vieja se aparta en el cambio y se borra en el arranque siguiente; nombrada por el estado o un enchufe, no"
  harness_lab_create "$BASE/lab14" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  harness_lab_publish_stable 2026.10.07.2
  harness_release update --yes >/dev/null 2>&1
  harness_lab_publish_stable 2026.10.07.3
  T="$(TYCON_DIR)"
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "tercera versión aplicada" || mal "update salió $rc: $out"
  [ "$(j "$T/previous/.tycon-release.json" "d['version']")" = 2026.10.07.2 ] && ok "previous/ es la 2026.10.07.2" || mal "previous/ no es la .2"
  n="$(ls "$T/trash" 2>/dev/null | wc -l | tr -d ' ')"
  [ "$n" = 1 ] && ok "la previous/ vieja (.1) se apartó a trash/ durante el cambio, no se borró" || mal "trash/ tiene $n entradas"
  apartada="$T/trash/$(ls "$T/trash")"
  harness_release startup >/dev/null 2>&1
  [ ! -e "$apartada" ] && ok "el arranque siguiente la borró" || mal "el arranque no borró $apartada"
  # nombrada por un enchufe: no se borra
  harness_lab_publish_stable 2026.10.07.4
  harness_release update --yes >/dev/null 2>&1
  apartada="$T/trash/$(ls "$T/trash")"
  python3 - "$TYCON_SETTINGS_PATH" "$apartada" <<'PY'
import json,sys; p=sys.argv[1]; d=json.load(open(p)); d.setdefault("hooks",{}).setdefault("SessionStart",[]).append({"hooks":[{"type":"command","command":"node "+sys.argv[2]+"/scripts/hooks/lab-hook.js"}]}); json.dump(d,open(p,"w"),indent=2)
PY
  harness_release startup >/dev/null 2>&1
  [ -d "$apartada" ] && ok "nombrada por settings.json: no se borra" || mal "se borró una carpeta que un enchufe nombra"
  grep -q "no se borra: lo nombra" "$(LOG)" && ok "y el registro dice quién la nombra" || mal "el registro no lo dice"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── AP ─────────────────────────────────────────────
if corre AP; then
  echo "AP · el arranque que aplica una versión nueva corre el aplicador UNA vez (en Windows cada vuelta cuesta minutos)"
  harness_lab_create "$BASE/labap" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  harness_lab_publish_stable 2026.10.07.2
  reg="$(find "$LAB_HOME" -name lab-applier.log -print 2>/dev/null | head -1)"
  antes_ap="$(grep -c '^run check=0' "$reg" 2>/dev/null)"; antes_ap="${antes_ap:-0}"
  harness_release startup >/dev/null 2>&1
  despues_ap="$(grep -c '^run check=0' "$reg" 2>/dev/null)"; despues_ap="${despues_ap:-0}"
  [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "el arranque aplicó la 2026.10.07.2" || mal "el arranque no aplicó la .2: $(estado "d['version']['number']")"
  [ "$((despues_ap - antes_ap))" = 1 ] && ok "el aplicador corrió una vez en ese arranque" || mal "el aplicador corrió $((despues_ap - antes_ap)) veces en el arranque que aplicó la versión nueva"
  [ -n "$(estado "d.get('last_apply')")" ] && ok "el estado anota la hora del aplicador" || mal "el estado no anota last_apply"
  [ "$(estado "d.get('last_health_version')")" = 2026.10.07.2 ] && ok "la salud de la versión nueva quedó anotada" || mal "la salud no quedó anotada: $(estado "d.get('last_health_version')")"
  # sin versión nueva, el arranque sigue corriendo el aplicador (lo que hacía siempre)
  antes_ap="$despues_ap"
  harness_release startup --force >/dev/null 2>&1
  despues_ap="$(grep -c '^run check=0' "$reg" 2>/dev/null)"; despues_ap="${despues_ap:-0}"
  [ "$((despues_ap - antes_ap))" = 1 ] && ok "sin versión nueva, el arranque corre el aplicador una vez" || mal "sin versión nueva corrió $((despues_ap - antes_ap)) veces"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── SK ─────────────────────────────────────────────
if corre SK; then
  echo "SK · en Windows, un arranque sin nada nuevo no vuelve a correr el aplicador (A313); falta algo, pasó un día o --force: sí"
  harness_lab_create "$BASE/labsk" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  reg="$(find "$LAB_HOME" -name lab-applier.log -print 2>/dev/null | head -1)"
  corridas() { local n; n="$(grep -c '^run check=0' "$reg" 2>/dev/null)"; printf '%s' "${n:-0}"; }
  # el arranque de Windows, en esta máquina: la variable de prueba hace de Windows sólo para esta decisión
  win() { TYCON_HARNESS_APPLIER_PLATFORM=win32 harness_release startup "$@" >/dev/null 2>&1; }
  win; n0="$(corridas)"
  win; n1="$(corridas)"
  [ "$n1" = "$n0" ] && ok "sin nada nuevo, el segundo arranque no corre el aplicador" || mal "sin nada nuevo el arranque corrió el aplicador $((n1 - n0)) vez/veces"
  grep -q 'el aplicador no se repite' "$(LOG)" && ok "el registro dice por qué no corrió" || mal "el registro no dice que el aplicador se salteó: $(tail -5 "$(LOG)")"
  [ "$(estado "d.get('last_health_version')")" = 2026.10.07.1 ] && ok "la salud sigue anotada" || mal "la salud se perdió: $(estado "d.get('last_health_version')")"
  # falta una pieza del arnés (el dev sacó el hook del aplicador de settings.json): el arranque la repone
  python3 - "$LAB_HOME/.claude/settings.json" <<'PY2'
import json, sys
p = sys.argv[1]; d = json.load(open(p, encoding='utf-8'))
for ev in list(d.get('hooks') or {}):
    d['hooks'][ev] = [g for g in d['hooks'][ev] if not any('lab-hook.js' in (c.get('command') or '') for c in g.get('hooks', []))]
json.dump(d, open(p, 'w', encoding='utf-8'), indent=2)
PY2
  win; n2="$(corridas)"
  [ "$n2" = "$((n1 + 1))" ] && ok "falta una pieza: el arranque corre el aplicador" || mal "falta una pieza y el aplicador corrió $((n2 - n1)) vez/veces"
  win; n3="$(corridas)"
  [ "$n3" = "$n2" ] && ok "repuesta la pieza, el arranque siguiente vuelve a saltearlo" || mal "repuesta la pieza, el aplicador corrió $((n3 - n2)) vez/veces"
  # el último aplicado tiene más de un día: corre igual (la red de seguridad)
  python3 - "$(ESTADO)" <<'PY2'
import json, sys
p = sys.argv[1]; d = json.load(open(p, encoding='utf-8'))
d['last_apply'] = '2026-01-01T00:00:00.000Z'
json.dump(d, open(p, 'w', encoding='utf-8'), indent=2)
PY2
  win; n4="$(corridas)"
  [ "$n4" = "$((n3 + 1))" ] && ok "pasado un día, el arranque corre el aplicador" || mal "pasado un día el aplicador corrió $((n4 - n3)) vez/veces"
  # la configuración de la máquina cambió: corre
  node -e "const f=require(process.argv[1]).configFile(process.argv[2]); const fs=require('fs'); let j={}; try{j=JSON.parse(fs.readFileSync(f,'utf8'))}catch(_){} j.__prueba_sk=Date.now(); fs.mkdirSync(require('path').dirname(f),{recursive:true}); fs.writeFileSync(f, JSON.stringify(j,null,2))" "$LAB_HOME/.tycon/harness/scripts/setup/harness/tycon-home.js" "$LAB_HOME"
  win; n5="$(corridas)"
  [ "$n5" = "$((n4 + 1))" ] && ok "cambió la configuración de la máquina: el arranque corre el aplicador" || mal "cambió la configuración y el aplicador corrió $((n5 - n4)) vez/veces"
  win --force; n6="$(corridas)"
  [ "$n6" = "$((n5 + 1))" ] && ok "con --force corre el aplicador" || mal "con --force el aplicador corrió $((n6 - n5)) vez/veces"
  # fuera de Windows el arranque corre el aplicador siempre, como antes (la plataforma se nombra: en un Windows de
  # verdad, sin nombrarla, el arranque ES Windows)
  TYCON_HARNESS_APPLIER_PLATFORM=linux harness_release startup >/dev/null 2>&1; n7="$(corridas)"
  [ "$n7" = "$((n6 + 1))" ] && ok "fuera de Windows el arranque corre el aplicador como siempre" || mal "fuera de Windows el aplicador corrió $((n7 - n6)) vez/veces"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T15 ────────────────────────────────────────────
if corre T15; then
  echo "T15 · rollback: el cambio al revés sin bajar nada; sin previous/, dice install --version; hold"
  harness_lab_create "$BASE/lab15" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  out="$(harness_release rollback 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "sin previous/: rollback sale 2" || mal "rollback sin previous salió $rc: $out"
  case "$out" in *"install --version"*) ok "y dice install --version <n>" ;; *) mal "no lo dice: $out" ;; esac
  harness_lab_publish_stable 2026.10.07.2
  harness_release update --yes >/dev/null 2>&1
  : > "$LAB_RELEASE_LOG"
  out="$(harness_release rollback 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "rollback sale 0: $out" || mal "rollback salió $rc: $out"
  [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && ok "volvió a 2026.10.07.1" || mal "versión $(estado "d['version']['number']")"
  [ "$(j "$(TYCON_DIR)/harness/.tycon-release.json" "d['version']")" = 2026.10.07.1 ] && ok "harness/ es la .1" || mal "harness/ no es la .1"
  [ "$(( $(pedidos tarball) + $(pedidos tar.gz) ))" = 0 ] && ok "no bajó nada" || mal "rollback pidió un comprimido"
  [ -n "$(estado "d['hold']")" ] && [ "$(estado "d['hold']['commit']")" = 2026.10.07.2 ] && ok "deja la retención sobre la .2" || mal "sin retención: $(estado "d['hold']")"
  out="$(harness_release update --check 2>&1)"; rc=$?
  case "$out" in *retenci*) ok "con la retención, update no avanza a la .2" ;; *) mal "update sin la retención: $out" ;; esac
  # la deshecha queda en previous/: un segundo rollback la vuelve a poner y levanta la retención
  [ "$(j "$(TYCON_DIR)/previous/.tycon-release.json" "d['version']")" = 2026.10.07.2 ] && ok "la deshecha (.2) quedó en previous/" || mal "previous/ no es la .2: $(ls "$(TYCON_DIR)")"
  out="$(harness_release rollback 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "un segundo rollback deshace la vuelta (otra vez en la .2)" || mal "segundo rollback: rc=$rc versión $(estado "d['version']['number']"): $out"
  case "$out" in *"deshiciste la vuelta atrás"*) ok "y dice que deshizo la vuelta" ;; *) mal "no lo dice: $out" ;; esac
  [ "$(estado "d['hold']")" = None ] && ok "y levanta la retención" || mal "la retención sigue tras deshacer: $(estado "d['hold']")"
  harness_release rollback >/dev/null 2>&1   # otra vez en la .1, con retención
  harness_release rollback --release >/dev/null 2>&1
  [ "$(estado "d['hold']")" = None ] && ok "rollback --release levanta la retención" || mal "la retención sigue: $(estado "d['hold']")"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T15b ───────────────────────────────────────────
if corre T15b; then
  echo "T15b · con «auto» fijado por el perfil del equipo, la retención vale mientras lo publicado sea lo deshecho"
  # 🔴 mutación: sin el vencimiento, una vuelta atrás frena para siempre la actualización que el equipo fijó
  harness_lab_create "$BASE/lab15b" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  harness_lab_publish_stable 2026.10.07.2
  harness_release update --yes >/dev/null 2>&1
  harness_release rollback >/dev/null 2>&1
  [ "$(estado "d['hold']['commit']")" = 2026.10.07.2 ] && ok "retención sobre la .2" || mal "sin retención: $(estado "d['hold']")"
  printf '{ "update": { "apply": "auto" } }\n' > "$(TYCON_DIR)/harness/team-profile.json"
  out="$(harness_release update 2>&1)"; rc=$?
  case "$out" in *retenci*) ok "sin versión posterior a la deshecha, la retención sigue" ;; *) mal "update sin la retención: rc=$rc $out" ;; esac
  [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && ok "y no sube a la .2" || mal "subió: $(estado "d['version']['number']")"
  harness_lab_publish_stable 2026.10.07.3
  out="$(harness_release update 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.3 ] && ok "sale la .3: se aplica sin --yes" || mal "rc=$rc versión $(estado "d['version']['number']"): $out"
  case "$out" in *"la retención venció"*) ok "y dice que la retención venció" ;; *) mal "no lo dice: $out" ;; esac
  [ "$(estado "d['hold']")" = None ] && ok "la retención quedó borrada" || mal "la retención sigue: $(estado "d['hold']")"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── RB ─────────────────────────────────────────────
# 🔴 La vuelta atrás a mano volvía a la versión anterior y corría su aplicador, pero dejaba registrados los ganchos que
# sumó la versión deshecha, apuntando a un archivo que ya no está: un error en cada turno hasta la actualización
# siguiente. La vuelta sola (una salud roja) ya los quitaba. Mutación que lo pone en rojo: sacar la quita de `rollback`
# en release.js.
if corre RB; then
  echo "RB · Rollback_DropsHooksTheUndoneVersionAdded — la vuelta a mano quita los ganchos que sumó la deshecha; ida otra vez, una sola vez"
  harness_lab_create "$BASE/labrb" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_codex_pieces || mal "RB no pude sumar las piezas de Codex al laboratorio"
  harness_lab_publish_stable 2026.10.07.1
  harness_lab_tools both
  instala latest
  [ "$INSTALL_RC" = 0 ] && ok "instalada la .1" || mal "install salió $INSTALL_RC: $INSTALL_OUT"
  # los ganchos propios de la persona, en los mismos eventos, en Claude Code y en Codex: la vuelta no los toca
  mkdir -p "$LAB_HOME/mio"; printf 'process.exit(0);\n' > "$LAB_HOME/mio/propio.js"
  node - "$TYCON_SETTINGS_PATH" "$CODEX_HOME/hooks.json" "$LAB_HOME/mio/propio.js" <<'JS'
const fs = require('fs');
const [claude, codex, propio] = process.argv.slice(2);
for (const f of [claude, codex]) {
  const d = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  d.hooks = d.hooks || {};
  for (const ev of ['Stop', 'UserPromptSubmit']) (d.hooks[ev] = d.hooks[ev] || []).push({ hooks: [{ type: 'command', command: `node "${propio}"` }] });
  fs.writeFileSync(f, JSON.stringify(d, null, 2));
}
JS
  # la .2 suma un gancho en Stop y otro en UserPromptSubmit, en Claude Code (lab-hooks.txt, el aplicador de juguete) y en
  # Codex (su fragmento de hooks)
  a="$LAB_AUTHOR_TREE"
  harness_lab_git "$a" pull -q --ff-only origin main >/dev/null 2>&1 || true
  mkdir -p "$a/skills/tycon-pipeline"
  printf 'process.exit(0);\n' > "$a/skills/tycon-pipeline/lab-new-stop.js"
  printf 'process.exit(0);\n' > "$a/skills/tycon-pipeline/lab-new-prompt.js"
  printf 'Stop|tycon-pipeline/lab-new-stop.js\nUserPromptSubmit|tycon-pipeline/lab-new-prompt.js\n' >> "$a/lab-hooks.txt"
  node - "$a/adapters/codex/hooks.json" <<'JS'
const fs = require('fs');
const f = process.argv[2], d = JSON.parse(fs.readFileSync(f, 'utf8')), tcg = '$' + '{TCG}';
(d.hooks.Stop = d.hooks.Stop || []).push({ hooks: [{ type: 'command', command: `node ${tcg}/skills/tycon-pipeline/lab-new-stop.js` }] });
(d.hooks.UserPromptSubmit = d.hooks.UserPromptSubmit || []).push({ hooks: [{ type: 'command', command: `node ${tcg}/skills/tycon-pipeline/lab-new-prompt.js` }] });
fs.writeFileSync(f, JSON.stringify(d, null, 2));
JS
  harness_lab_publish_stable 2026.10.07.2
  # cuántas veces nombra un archivo al gancho; cuántas piezas del registro lo nombran
  veces() { python3 -c 'import sys; print(open(sys.argv[1], encoding="utf-8").read().count(sys.argv[2]))' "$1" "$2" 2>/dev/null || echo "sin $1"; }
  registradas() { estado "sum(1 for p in (d.get('managed') or []) if '$1' in str(p.get('id')))"; }
  # los ganchos de la .2 y los propios, como quedan en cada lugar: «stop prompt propio» en Claude, en Codex y en el registro
  cuenta_rb() { printf '%s %s %s | %s %s %s | %s %s' \
    "$(veces "$TYCON_SETTINGS_PATH" lab-new-stop.js)" "$(veces "$TYCON_SETTINGS_PATH" lab-new-prompt.js)" "$(veces "$TYCON_SETTINGS_PATH" mio/propio.js)" \
    "$(veces "$CODEX_HOME/hooks.json" lab-new-stop.js)" "$(veces "$CODEX_HOME/hooks.json" lab-new-prompt.js)" "$(veces "$CODEX_HOME/hooks.json" mio/propio.js)" \
    "$(registradas lab-new-stop.js)" "$(registradas lab-new-prompt.js)"; }
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "update a la .2" || mal "update a la .2: rc=$rc versión $(estado "d['version']['number']"): $out"
  c="$(cuenta_rb)"
  [ "$c" = "1 1 2 | 1 1 2 | 1 1" ] && ok "la .2 registró sus dos ganchos una vez, en Claude Code, en Codex y en el registro ($c)" || mal "después de la .2: $c (esperaba 1 1 2 | 1 1 2 | 1 1)"
  out="$(harness_release rollback 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.1 ] && ok "rollback a mano: otra vez en la .1" || mal "rollback: rc=$rc versión $(estado "d['version']['number']"): $out"
  c="$(cuenta_rb)"
  [ "$c" = "0 0 2 | 0 0 2 | 0 0" ] && ok "la vuelta quitó los ganchos de la .2 de Claude Code, de Codex y del registro, y dejó los propios ($c)" || mal "después del rollback: $c (esperaba 0 0 2 | 0 0 2 | 0 0): $out"
  case "$out" in *"salud no pasó"*|*"aplicador falló"*) mal "la vuelta no quedó sana: $out" ;; *) ok "la vuelta quedó sana (aplicador y salud)" ;; esac
  out="$(harness_release doctor 2>&1)"; rc=$?
  if [ "$rc" != 0 ] || [ -z "$out" ]; then mal "doctor no corrió bien (rc=$rc): $out"
  else case "$out" in *lab-new-*) mal "doctor todavía nombra un gancho de la .2: $out" ;; *) ok "doctor corrió (rc 0) y no nombra ningún gancho de la .2" ;; esac; fi
  # ida otra vez: se levanta la retención que dejó la vuelta y se vuelve a la .2
  harness_release rollback --release >/dev/null 2>&1
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "ida otra vez a la .2" || mal "ida otra vez: rc=$rc versión $(estado "d['version']['number']"): $out"
  c="$(cuenta_rb)"
  [ "$c" = "1 1 2 | 1 1 2 | 1 1" ] && ok "ida otra vez: cada gancho de la .2 quedó registrado una sola vez ($c)" || mal "ida otra vez: $c (esperaba 1 1 2 | 1 1 2 | 1 1)"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T16 ────────────────────────────────────────────
if corre T16; then
  echo "T16 · diez actualizaciones y una vuelta: nada fuera de ~/.tycon nombra incoming/ ni previous/; la cuenta de hooks no cambia"
  harness_lab_create "$BASE/lab16" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  [ "$INSTALL_RC" = 0 ] && ok "instalada" || mal "install salió $INSTALL_RC: $INSTALL_OUT"
  hooks0="$(harness_lab_settings_commands | wc -l | tr -d ' ')"
  mtime0="$(python3 -c 'import os,sys; print(os.stat(sys.argv[1]).st_mtime_ns)' "$TYCON_SETTINGS_PATH")"
  sleep 1
  for i in 2 3 4 5 6 7 8 9 10 11; do
    harness_lab_publish_stable "2026.10.07.$i"
    out="$(harness_release update --yes 2>&1)" || mal "update a la .$i falló: $out"
  done
  out="$(harness_release rollback 2>&1)" || mal "rollback falló: $out"
  [ "$(estado "d['version']['number']")" = 2026.10.07.10 ] && ok "diez actualizaciones y una vuelta: en la .10" || mal "versión $(estado "d['version']['number']")"
  # lo que el arnés ESCRIBE en la máquina fuera de ~/.tycon: los enchufes, los enlaces, el estado y la
  # configuración; el código del programa (la copia fija) nombra esas carpetas en sus textos y no es un puntero
  hits=""
  for f in "$TYCON_SETTINGS_PATH" "$CLAUDE_MD_PATH" "$CODEX_HOME/hooks.json" "$CODEX_HOME/config.toml" "$CODEX_HOME/AGENTS.md" "$(ESTADO)" "$LAB_HOME/.claude/tycon.json" "$LAB_HOME"/Library/LaunchAgents/*.plist; do
    [ -f "$f" ] && grep -q -E "tycon/incoming|tycon/previous" "$f" && hits="$hits $f"
  done
  for l in "$PLACE_NAME" agent-skills; do
    if [ -L "$LAB_HOME/.claude/$l" ]; then case "$(readlink "$LAB_HOME/.claude/$l")" in *incoming*|*previous*) hits="$hits (enlace $l)" ;; esac
    else hits="$hits (falta el enlace $l)"; fi
  done
  [ -z "$hits" ] && ok "nada escrito fuera de ~/.tycon nombra incoming/ ni previous/ (enchufes, enlaces, estado, configuración)" || mal "lo nombran: $hits"
  [ "$(harness_lab_settings_commands | wc -l | tr -d ' ')" = "$hooks0" ] && ok "la cuenta de hooks es la misma ($hooks0)" || mal "hooks: $hooks0 → $(harness_lab_settings_commands | wc -l)"
  mtime1="$(python3 -c 'import os,sys; print(os.stat(sys.argv[1]).st_mtime_ns)' "$TYCON_SETTINGS_PATH")"
  [ "$mtime1" = "$mtime0" ] && ok "settings.json no se reescribió en las actualizaciones que no cambian hooks" || mal "settings.json se reescribió ($mtime0 → $mtime1)"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T46 ────────────────────────────────────────────
# `config set` acepta el valor por argumento (no para el secreto), lee una tubería
# cuyo escritor sigue vivo (sin esto, «EAGAIN … read»), y en una terminal lee el secreto SIN eco y sin las marcas del
# pegado; y doctor rotula el archivo de la máquina por su ruta real.
if corre T46; then
  echo "T46 · config set: por argumento, por tubería viva, el secreto nunca por argumento, la terminal sin eco; el rótulo del archivo"
  harness_lab_create "$BASE/lab46" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  T="$(TYCON_DIR)"
  cfg() { python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print($1)" "$T/config.json" 2>/dev/null || echo "(sin config.json)"; }
  # el valor por argumento (lo que el mensaje final de la mudanza y la guía ya sugerían)
  # en Windows, `C:/…`: por una tubería nadie le traduce a node una ruta del bash, y es la forma en que la guarda
  MANT="$(native_path "$LAB_TREE")"
  out="$(harness_release config set paths.maintained "$MANT" 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(cfg "d['paths']['maintained']")" = "$MANT" ] && ok "config set paths.maintained <ruta> por argumento guarda" || mal "por argumento: rc $rc: $out · $(cat "$T/config.json" 2>/dev/null)"
  harness_release config unset paths.maintained >/dev/null 2>&1
  # una tubería con el escritor vivo (gh auth token | …): se espera a los datos
  out="$( (sleep 0.5; printf '%s' "$MANT") | harness_release config set paths.maintained 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(cfg "d['paths']['maintained']")" = "$MANT" ] && ok "una tubería con el escritor vivo guarda igual (sin EAGAIN)" || mal "tubería viva: rc $rc: $out"
  case "$out" in *EAGAIN*) mal "la tubería viva dio EAGAIN: $out" ;; *) ok "…sin «EAGAIN» en la salida" ;; esac
  # el secreto NUNCA por argumento: 2 con el motivo, y nada escrito
  out="$(harness_release config set github.token un-valor-que-no-va 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "config set github.token <valor> sale 2" || mal "el secreto por argumento salió $rc: $out"
  case "$out" in *historial*) ok "…y dice por qué (quedaría en el historial del shell)" ;; *) mal "sin el motivo: $out" ;; esac
  [ "$(cfg "d.get('github',{}).get('token')")" = None ] && ok "…y no escribió el secreto" || mal "escribió el secreto pasado por argumento"
  case "$out" in *un-valor-que-no-va*) mal "la salida repite el valor" ;; *) ok "…ni lo repite" ;; esac
  # la terminal de juguete: el secreto pegado con marcas de pegado, sin eco; queda limpio y nunca aparece en la salida
  if [ "$EN_WINDOWS" = 1 ]; then echo "  ⏭    — el secreto pegado sin eco y Ctrl-C en la terminal NO MEDIDO en Windows: Windows no tiene la terminal simulada de Python (pty y termios no existen)"; else
  SECRETO="permiso-pty-$(date +%s)"
  # la persona pega DESPUÉS de ver la pregunta (LAB_PTY_DELAY): escrito antes de que el programa tome la terminal, el eco
  # lo haría la terminal misma, no el programa (así no se mide nada del programa)
  out="$(LAB_PTY_DELAY=1.5 harness_lab_pty "$(printf '\033[200~%s\033[201~' "$SECRETO")" node "$LAB_HOME/.tycon/harness/scripts/setup/harness.js" config set github.token 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "en la terminal, config set github.token sale 0" || mal "en la terminal salió $rc: $out"
  [ "$(cfg "d['github']['token']")" = "$SECRETO" ] && ok "…el valor guardado está limpio (sin las marcas del pegado)" || mal "el valor guardado: «$(cfg "d['github']['token']")»"
  case "$out" in *"$SECRETO"*|*"permiso-pty"*) mal "el secreto apareció en la terminal: $out" ;; *) ok "…y el secreto nunca apareció en la terminal" ;; esac
  case "$out" in *"pegá el permiso"*) ok "…la pregunta sí" ;; *) mal "sin la pregunta: $out" ;; esac
  harness_release config unset github.token >/dev/null 2>&1
  # Ctrl-C en la terminal: 130 y nada escrito
  out="$(LAB_PTY_DELAY=1.5 harness_lab_pty "$(printf '\003')" node "$LAB_HOME/.tycon/harness/scripts/setup/harness.js" config set github.token 2>&1)"; rc=$?
  [ "$rc" = 130 ] && [ "$(cfg "d.get('github',{}).get('token')")" = None ] && ok "Ctrl-C: sale 130 sin escribir" || mal "Ctrl-C: rc $rc, token «$(cfg "d.get('github',{}).get('token')")»: $out"
  fi
  # doctor rotula el archivo de la máquina por su ruta REAL. En esta máquina —una versión bajada instalada
  # con Claude Code, sin mudanza— el estado sigue donde siempre y la configuración de la máquina es ~/.claude/tycon.json
  # (tycon-home.js: la máquina «vive en ~/.tycon» sólo con ~/.tycon/state); la mudada dice ~/.tycon/config.json (T28y)
  [ ! -d "$LAB_HOME/.tycon/state" ] && ok "esta máquina (versión bajada con Claude Code, sin mudanza) conserva el estado donde siempre" || mal "esta máquina vive en ~/.tycon/state: el caso de abajo no es el que se quiere medir"
  node "$T/harness/scripts/lib/tycon-config.js" set integrations.engram true >/dev/null 2>&1
  out="$(harness_release doctor 2>&1)"
  case "$out" in *"integraciones: engram (~/.claude/tycon.json)"*) ok "doctor rotula el archivo de la máquina por su ruta real (acá, ~/.claude/tycon.json)" ;; *) mal "el rótulo del archivo (esperado ~/.claude/tycon.json): $(printf '%s\n' "$out" | grep -i integraciones)" ;; esac
  # el doctor de una versión bajada SIN mudar también imprime la línea del perfil de instalación (como el de un clon)
  case "$out" in *"perfil: full ("*) ok "doctor en una versión bajada sin mudar imprime la línea del perfil de instalación" ;; *) mal "sin la línea del perfil: $(printf '%s\n' "$out" | grep -i perfil)" ;; esac
  # una clave NO secreta por la terminal: con eco, como siempre (la persona ve lo que tipea), y guarda
  if [ "$EN_WINDOWS" = 1 ]; then echo "  ⏭    — paths.maintained pedido en la terminal NO MEDIDO en Windows: Windows no tiene la terminal simulada de Python (pty y termios no existen)"; else
  out="$(LAB_PTY_DELAY=1.5 harness_lab_pty "$LAB_TREE" node "$LAB_HOME/.tycon/harness/scripts/setup/harness.js" config set paths.maintained 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(cfg "d['paths']['maintained']")" = "$LAB_TREE" ] && ok "paths.maintained pedido en la terminal guarda" || mal "paths.maintained por terminal: rc $rc: $out"
  case "$out" in *"valor para paths.maintained"*"$LAB_TREE"*) ok "…y con eco (la ruta se ve en la terminal, como siempre)" ;; *) mal "sin eco o sin la pregunta: $out" ;; esac
  fi
  # el cierre de `install` rotula igual que doctor (misma pieza): sobre la máquina ya instalada, install --dry-run lo muestra
  node "$T/harness/scripts/lib/tycon-config.js" set integrations.engram true >/dev/null 2>&1
  out="$(harness_release install --dry-run 2>&1)"
  case "$out" in *"integraciones: engram (~/.claude/tycon.json)"*) ok "el cierre/plan de install rotula el archivo de la máquina por su ruta real" ;; *) mal "install no rotula el archivo: $(printf '%s\n' "$out" | grep -i integraciones)" ;; esac
  # el canal vigente junto a la versión, y el aviso cuando el estado quedó atrás: la variable pone latest, el
  # estado sigue diciendo stable
  out="$(TYCON_UPDATE_CHANNEL=latest harness_release doctor 2>&1)"
  case "$out" in *"versión bajada"*"canal latest (el estado todavía dice stable"*) ok "doctor dice el canal vigente (latest) y que el estado todavía dice stable" ;; *) mal "la línea de la versión con el canal cambiado: $(printf '%s\n' "$out" | grep -i 'versión bajada')" ;; esac
  out="$(harness_release doctor 2>&1)"
  case "$out" in *"todavía dice"*) mal "sin divergencia, doctor igual avisa: $(printf '%s\n' "$out" | grep -i 'versión bajada')" ;; *) ok "…y sin divergencia no avisa" ;; esac
  # dos valores sueltos: sobran, y lo dice
  out="$(harness_release config set paths.maintained "$LAB_TREE" otro 2>&1)"; rc=$?
  [ "$rc" = 2 ] && ok "config set con dos valores sale 2" || mal "dos valores: rc $rc: $out"
  case "$out" in *sobran*) ok "…y dice que sobran" ;; *) mal "no dice que sobran: $out" ;; esac
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── T47 ────────────────────────────────────────────
# En una instalación bajada el paso de terceros del aplicador VERIFICA contra el manifiesto
# del árbol (sin git, sin escribir) en vez de decir «no es un clon de agent-skills … no restituyo nada»: calla si está
# entero; si falta algo, una línea con lo que falta y la acción.
if corre T47; then
  echo "T47 · terceros en una instalación bajada: verifica contra el manifiesto; nombra lo que falta; nunca «no es un clon»"
  harness_lab_create "$BASE/lab47" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  instala latest
  T="$(TYCON_DIR)"
  TP="$RAIZ/scripts/publishing/install-third-party.js"
  mkdir -p "$T/harness/skills/lab-third"; printf '# tercero de laboratorio\n' > "$T/harness/skills/lab-third/SKILL.md"
  TREE_SHA="$(node -e 'const m=require(process.argv[1]); process.stdout.write(m.treeSha(m.diskListing(process.argv[2])))' "$TP" "$T/harness/skills/lab-third")"
  M="$BASE/lab47/manifest.json"
  printf '{ "retirement": "done", "own": [], "derived": [], "third_party": [ { "target": "skills/lab-third", "install": "download", "license": "MIT", "license_source": "LICENSE del origen (laboratorio)", "used_by": [], "why": "laboratorio", "origin": "https://example.invalid/lab-third.git", "commit": "0000000000000000000000000000000000000001", "path": "", "tree": "%s", "omit": [] } ] }\n' "$TREE_SHA" > "$M"
  REPO="$LAB_HOME/.claude/agent-skills"
  [ -L "$REPO" ] && [ ! -e "$REPO/.git" ] && [ -f "$REPO/.tycon-release.json" ] && ok "la máquina: agent-skills es un enlace a un árbol bajado (sin .git, con su manifiesto)" || mal "la máquina no es la de una instalación bajada: $(ls -ld "$REPO" 2>&1)"
  # la carpeta de usuario versionada con git (git init ~): el árbol bajado «parece» un clon; se reconoce por su manifiesto
  # igual, y el paso no escribe
  git -C "$LAB_HOME" init -q 2>/dev/null && ok "la casa de la máquina se versionó con git (el árbol bajado queda adentro de un repo)" || mal "no pude versionar la casa"
  # el bit de ejecución no cambia el veredicto: la bajada deja ejecutables donde el manifiesto declara 644 y en Windows no viaja
  chmod 755 "$T/harness/skills/lab-third/SKILL.md"
  out="$(node "$TP" --repo "$REPO" --manifest "$M" 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ -z "$out" ] && ok "con los terceros enteros, el paso calla" || mal "con los terceros enteros: rc $rc: «${out}»"
  out="$(node "$TP" --repo "$REPO" --manifest "$M" --check 2>&1)"
  [ -z "$out" ] && ok "…también con --check" || mal "--check con los terceros enteros: «${out}»"
  rm -rf "$T/harness/skills/lab-third"
  out="$(node "$TP" --repo "$REPO" --manifest "$M" 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(printf '%s\n' "$out" | grep -c .)" = 1 ] && ok "con una que falta: una sola línea, exit 0" || mal "con una que falta: rc $rc: $out"
  case "$out" in *"lab-third"*"npx @tyconsa/harness@latest"*) ok "…que la nombra y dice la acción (la línea de npx)" ;; *) mal "la línea no nombra lo que falta o la acción: $out" ;; esac
  case "$out" in *"no es un clon"*) mal "sigue diciendo «no es un clon»: $out" ;; *) ok "…y no dice «no es un clon»" ;; esac
  [ ! -e "$T/harness/skills/lab-third" ] && ok "…y no escribió nada (la que repone es la bajada), ni con la casa versionada" || mal "el paso escribió en el árbol bajado"
  case "$out" in *"ya está al día, igual vuelve a restituir"*) ok "…y la acción dice que update repone aunque la versión esté al día" ;; *) mal "la acción no dice que update repone al día: $out" ;; esac
  rm -rf "$LAB_HOME/.git"
  # un contenido que no da el árbol declarado también se nombra
  mkdir -p "$T/harness/skills/lab-third"; printf '# otro contenido\n' > "$T/harness/skills/lab-third/SKILL.md"
  out="$(node "$TP" --repo "$REPO" --manifest "$M" --check 2>&1)"
  case "$out" in *"lab-third"*"no da el árbol declarado"*) ok "con un contenido que no da el árbol declarado, lo nombra" ;; *) mal "no nombra el contenido distinto: «${out}»" ;; esac
  # un enlace adentro del destino: no se lee a través de él (escribiría/leería afuera) y se dice
  rm -rf "$T/harness/skills/lab-third"; mkdir -p "$T/harness/skills/lab-third"; printf '# afuera\n' > "$BASE/lab47/outside.md"
  make_link "$BASE/lab47/outside.md" "$T/harness/skills/lab-third/SKILL.md" || mal "no pude armar el enlace adentro del destino"
  out="$(node "$TP" --repo "$REPO" --manifest "$M" --check 2>&1)"
  case "$out" in *"lab-third"*"enlace"*) ok "con un enlace adentro del destino, lo nombra como tal" ;; *) mal "no nombra el enlace: «${out}»" ;; esac
  rm -rf "$T/harness/skills/lab-third"
  # el reporte de paridad escrito donde la pieza lo pone en una versión bajada (la carpeta del estado) no es
  # «de más» para doctor; el mismo archivo adentro del árbol sí lo es
  STATE_DIR="$(node -e 'process.stdout.write(require(process.argv[1]).stateDir())' "$T/harness/scripts/setup/harness/tycon-home.js")"
  mkdir -p "$STATE_DIR/controls-bench"; printf '{ "kind": "harness-parity", "deployed": false, "reds": 0, "surfaces": [] }\n' > "$STATE_DIR/controls-bench/harness-parity.json"
  out="$(harness_release doctor 2>&1)"
  case "$out" in *"harness-parity.json"*"de más"*) mal "el reporte de paridad en la carpeta del estado se cuenta como de más: $(printf '%s\n' "$out" | grep parity)" ;; *) ok "el reporte de paridad en la carpeta del estado no es «de más» para doctor" ;; esac
  mkdir -p "$T/harness/scripts/controls-bench/.bench"; printf '{ "kind": "harness-parity" }\n' > "$T/harness/scripts/controls-bench/.bench/harness-parity.json"
  out="$(harness_release doctor 2>&1)"
  case "$out" in *"harness-parity.json: de más"*) ok "…y el mismo archivo adentro del árbol sí (lo que pasaba antes de la G)" ;; *) mal "el reporte adentro del árbol no se cuenta como de más: $(printf '%s\n' "$out" | grep parity)" ;; esac
  rm -rf "$T/harness/scripts/controls-bench"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ═══ HP · la versión bajada: la carpeta global de hooks de git llega sola ═══════════════════════════════════
# Las máquinas del equipo ya instaladas (versión bajada, o mudadas) tienen los hooks del arnés en ~/.git-hooks y git sin
# carpeta global de hooks: el freno antes de publicar no corre, y sólo `install`, `apply` y la mudanza la ponen. Tiene que llegar
# sola. El aplicador de juguete no deja el pre-push del arnés: se pone a mano, como lo deja el real.
if corre HP; then
  echo "HP · la versión bajada: el arranque (auto) y update --yes ponen la carpeta global de hooks de git"
  harness_lab_create "${BASE}/labhp" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  harness_lab_release_fresh_home
  HPCFG="${LAB}/hp-gitconfig"; : > "${HPCFG}"
  hpv() { GIT_CONFIG_GLOBAL="${HPCFG}" git config --global --get core.hooksPath; }
  # en Windows, `C:/…`: la forma en que el arnés la recibe y git la contesta
  HPDIR="$(native_path "${TYCON_GIT_HOOKS_DIR}")"
  hpn() { estado "d.get('notice') or ''"; }
  hpforget() { python3 -c 'import json,sys; f=sys.argv[1]; d=json.load(open(f)); d.pop("git_hooks_path", None); json.dump(d, open(f, "w"), indent=2)' "$(ESTADO)"; }
  out="$(GIT_CONFIG_GLOBAL="${HPCFG}" harness install --version latest --yes 2>&1)"; rc=$?
  [ "${rc}" = 0 ] && [ -z "$(hpv)" ] && ok "sin el pre-push del arnés en su lugar, install no la pone" || mal "install (rc ${rc}, core.hooksPath=«$(hpv)»): ${out}"
  mkdir -p "${TYCON_GIT_HOOKS_DIR}" && printf '#!/usr/bin/env bash\n# git-pre-push-global.sh (laboratorio)\nexit 0\n' > "${TYCON_GIT_HOOKS_DIR}/pre-push" && chmod +x "${TYCON_GIT_HOOKS_DIR}/pre-push"
  # ask: el arranque no la pone y el aviso la pide
  GIT_CONFIG_GLOBAL="${HPCFG}" TYCON_UPDATE_APPLY=ask harness_release startup --force >/dev/null 2>&1
  [ -z "$(hpv)" ] && case "$(hpn)" in *"falta la carpeta global de hooks de git"*"update --yes la pone"*) true ;; *) false ;; esac \
    && ok "con ask, el arranque no la pone y el aviso la pide" || mal "ask: core.hooksPath=«$(hpv)» aviso=«$(hpn)»"
  # auto (la del perfil del equipo): la pone el arranque, la anota y lo dice una vez
  GIT_CONFIG_GLOBAL="${HPCFG}" TYCON_UPDATE_APPLY=auto harness_release startup --force >/dev/null 2>&1
  [ "$(hpv)" = "${HPDIR}" ] && case "$(hpn)" in *"el arnés puso la carpeta global de hooks de git"*) true ;; *) false ;; esac \
    && [ "$(estado "(d.get('git_hooks_path') or {}).get('value')")" = "${HPDIR}" ] \
    && ok "con auto, el arranque la pone, la anota y lo dice en el aviso" || mal "auto: core.hooksPath=«$(hpv)» anotada=«$(estado "(d.get('git_hooks_path') or {}).get('value')")» aviso=«$(hpn)»"
  GIT_CONFIG_GLOBAL="${HPCFG}" TYCON_UPDATE_APPLY=auto harness_release startup --force >/dev/null 2>&1
  case "$(hpn)" in *"carpeta global de hooks"*) mal "el arranque siguiente lo repite: «$(hpn)»" ;; *) ok "…y el arranque siguiente ya no lo dice" ;; esac
  # la persona la sacó: el arranque no la vuelve a poner
  GIT_CONFIG_GLOBAL="${HPCFG}" git config --global --unset core.hooksPath
  GIT_CONFIG_GLOBAL="${HPCFG}" TYCON_UPDATE_APPLY=auto harness_release startup --force >/dev/null 2>&1
  [ -z "$(hpv)" ] && ok "si la persona la sacó, el arranque no la vuelve a poner" || mal "el arranque volvió a ponerla: «$(hpv)»"
  # update que aplica (acá con auto: sin terminal, --yes exige auto) la pone en una máquina que el arnés nunca la puso
  hpforget
  out="$(GIT_CONFIG_GLOBAL="${HPCFG}" TYCON_UPDATE_APPLY=auto harness_release update --yes 2>&1)"; rc=$?
  [ "$(hpv)" = "${HPDIR}" ] && case "${out}" in *"git usa ahora la carpeta global de hooks del arnés"*) true ;; *) false ;; esac \
    && ok "update --yes la pone y lo dice" || mal "update --yes (rc ${rc}, core.hooksPath=«$(hpv)»): ${out}"
  kill "${LAB_RELEASE_PROCESS}" 2>/dev/null
fi

# ───────────────────────────────────────────── VC ─────────────────────────────────────────────
# una `~/.tycon/state` vacía —el resto de una instalación cortada— se barre y la instalación sigue. Sin esto, el aviso
# de que la sacó usaba el registro antes de armarlo y la instalación se caía.
if corre VC; then
  echo "VC · una ~/.tycon/state vacía de una instalación cortada: se saca y la instalación termina"
  harness_lab_create "$BASE/labvc" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  harness_lab_release_fresh_home
  mkdir -p "$(TYCON_DIR)/state"
  out="$(harness install --version latest --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && ok "la instalación sale 0" || mal "la instalación salió $rc: $out"
  case "$out" in *"before initialization"*) mal "se cayó por el registro sin armar: $out" ;; *) ok "no se cae al avisar que sacó el resto" ;; esac
  [ ! -d "$(TYCON_DIR)/state" ] && ok "el resto vacío ya no está" || mal "la carpeta de estado vacía sigue ahí"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

# ───────────────────────────────────────────── PF ─────────────────────────────────────────────
# T56: `--profile` en la versión bajada —el camino de npx y de get-harness— se guarda en la máquina. Sin esto, no se guarda en ningún
# lado, `npx … --profile minimal` instala full y el doctor dice «perfil sin elegir».
if corre PF; then
  echo "PF · --profile en la versión bajada: queda escrito antes del aplicador, el plan lo nombra, un valor que no existe sale 2, y update no cambia el perfil solo"
  harness_lab_create "$BASE/labpf" || no_medido
  harness_lab_release_server || no_medido
  harness_lab_publish_stable 2026.10.07.1
  pf_fresh() { harness_lab_release_fresh_home; rm -f "$LAB_HOME/.claude/tycon.json"; }
  pf_saved() { j "$LAB_HOME/.claude/tycon.json" "(d.get('install') or {}).get('profile')"; }
  # «<valor> <elegido> <aviso sin elegir>», del doctor del árbol instalado
  pf_doctor() { harness_release doctor --json > "$BASE/pf-doctor.json" 2>/dev/null; j "$BASE/pf-doctor.json" "'%s %s %s' % (d['profile']['value'], d['profile']['chosen'], any('perfil sin elegir' in w for w in d.get('warn', [])))"; }
  # full
  pf_fresh
  out="$(harness install --version latest --profile full --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(pf_saved)" = full ] && ok "--profile full: queda escrito en ~/.claude/tycon.json" || mal "full: rc=$rc perfil=«$(pf_saved)»: $out"
  [ "$(pf_doctor)" = "full True False" ] && ok "el doctor dice full, elegido, sin «perfil sin elegir»" || mal "el doctor con full dice «$(pf_doctor)»"
  # minimal: lo que se instala es minimal, no full
  pf_fresh
  out="$(harness install --version latest --profile minimal --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(pf_saved)" = minimal ] && ok "--profile minimal: queda escrito" || mal "minimal: rc=$rc perfil=«$(pf_saved)»: $out"
  # (el aplicador del laboratorio es de juguete: registra lo mismo con los dos perfiles. Lo que el aplicador recibe es el
  # perfil del estado; la cuenta de hooks de verdad la mide la máquina de laboratorio con el árbol real, T50)
  [ "$(estado "d['profile']['value']")" = minimal ] && [ "$(estado "d['profile']['origin']")" = maquina ] && ok "el estado dice minimal, elegido en la máquina" || mal "el estado dice «$(estado "d.get('profile')")»"
  [ "$(pf_doctor)" = "minimal True False" ] && ok "el doctor dice minimal, elegido, sin el aviso" || mal "el doctor con minimal dice «$(pf_doctor)»"
  # update a una versión nueva: el perfil elegido se queda como estaba
  harness_lab_publish_stable 2026.10.07.2
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.2 ] && ok "update aplica la 2026.10.07.2" || mal "update salió $rc: $out"
  [ "$(pf_saved)" = minimal ] && [ "$(estado "d['profile']['value']")" = minimal ] && [ "$(pf_doctor)" = "minimal True False" ] \
    && ok "después del update sigue minimal" || mal "después del update: perfil=«$(pf_saved)» estado=«$(estado "d.get('profile')")» doctor=«$(pf_doctor)»"
  # una máquina instalada sin elegir: update no le elige uno por su cuenta
  pf_fresh
  out="$(harness install --version latest --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ -z "$(pf_saved)" ] && ok "sin --profile no escribe ninguno" || mal "sin --profile: rc=$rc perfil=«$(pf_saved)»: $out"
  # (el árbol del laboratorio trae su propio perfil: lo que se mira es que el update no cambie lo que había)
  pf_before="$(pf_doctor) $(estado "d['profile']['origin']")"
  harness_lab_publish_stable 2026.10.07.3
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ -z "$(pf_saved)" ] && [ "$(pf_doctor) $(estado "d['profile']['origin']")" = "$pf_before" ] && ok "update tampoco: no escribe un perfil y queda como estaba ($pf_before)" || mal "update sobre la máquina sin elegir: rc=$rc perfil=«$(pf_saved)» antes «${pf_before}» después «$(pf_doctor) $(estado "d['profile']['origin']")»: $out"
  # el plan lo nombra (--dry-run, en una HOME limpia), y un perfil que no existe sale 2 sin escribir ni bajar nada
  pf_fresh
  out="$(harness install --version latest --profile minimal --dry-run 2>&1)"; rc=$?
  case "$out" in *"perfil: minimal (--profile)"*) ok "el plan dice «perfil: minimal (--profile)»" ;; *) mal "el plan no nombra el perfil (rc $rc): $out" ;; esac
  # cualquier pedido al GitHub de juguete cuenta: el valor se revisa antes de la red
  antes="$(harness_lab_home_hash)"; bajadas="$(pedidos '"host"')"
  out="$(harness install --version latest --profile mini --yes 2>&1)"; rc=$?
  [ "$rc" = 2 ] && case "$out" in *"perfil «mini»: tiene que ser minimal o full"*) true ;; *) false ;; esac && ok "--profile mini: sale 2 y lo dice" || mal "--profile mini salió $rc: $out"
  [ "$(harness_lab_home_hash)" = "$antes" ] && [ ! -d "$(TYCON_DIR)/harness" ] && [ "$(pedidos '"host"')" = "$bajadas" ] && ok "y no escribió ni pidió nada a GitHub" || mal "--profile mini escribió o bajó algo"
  # el perfil que no se puede escribir (el archivo de la máquina es una carpeta): sale 2 y el aplicador no corre (el estado
  # no anota ninguna aplicación; la línea de arranque, que se escribe antes, es la única entrada de settings.json)
  pf_fresh; mkdir -p "$LAB_HOME/.claude/tycon.json"
  out="$(harness install --version latest --profile minimal --yes 2>&1)"; rc=$?
  [ "$rc" = 2 ] && case "$out" in *"no pude escribir el perfil en "*"tycon.json"*"No corrí el aplicador"*) true ;; *) false ;; esac && [ -z "$(estado "d.get('last_apply') or ''")" ] \
    && ok "el perfil que no se puede escribir: sale 2, lo dice y no corre el aplicador" || mal "sin poder escribir el perfil: rc=$rc last_apply=«$(estado "d.get('last_apply')")»: $out"
  rm -rf "$LAB_HOME/.claude/tycon.json"
  # --dry-run no escribe nada (ni el perfil); la variable del perfil que contradice a --profile sale 2 sin escribir
  pf_fresh; antes="$(harness_lab_home_hash)"
  harness install --version latest --profile minimal --dry-run >/dev/null 2>&1
  [ "$(harness_lab_home_hash)" = "$antes" ] && [ ! -e "$LAB_HOME/.claude/tycon.json" ] && ok "--profile con --dry-run no escribe nada" || mal "--dry-run con --profile escribió en la HOME"
  out="$(TYCON_INSTALL_PROFILE=full harness install --version latest --profile minimal --yes 2>&1)"; rc=$?
  [ "$rc" = 2 ] && case "$out" in *"TYCON_INSTALL_PROFILE=full dicen cosas distintas"*) true ;; *) false ;; esac && [ "$(harness_lab_home_hash)" = "$antes" ] \
    && ok "--profile minimal con TYCON_INSTALL_PROFILE=full: sale 2, lo dice y no escribe" || mal "la variable en contra: rc=$rc: $out"
  # reinstalar con otro perfil sobre una máquina ya instalada: queda el nuevo, y el update de después lo conserva
  pf_fresh
  harness install --version latest --profile minimal --yes >/dev/null 2>&1
  out="$(harness_release install --version latest --profile full --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(pf_saved)" = full ] && [ "$(pf_doctor)" = "full True False" ] && ok "reinstalar con --profile full sobre minimal: queda full" || mal "reinstalar con full: rc=$rc perfil=«$(pf_saved)» doctor=«$(pf_doctor)»: $out"
  harness_lab_publish_stable 2026.10.07.4
  out="$(harness_release update --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(estado "d['version']['number']")" = 2026.10.07.4 ] && [ "$(pf_saved)" = full ] && [ "$(pf_doctor)" = "full True False" ] \
    && ok "el update después de full lo conserva" || mal "update tras full: rc=$rc versión=$(estado "d['version']['number']") perfil=«$(pf_saved)»: $out"
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null

  # casos de borde de --profile en la versión bajada
  harness_lab_create "$BASE/labpf2" || no_medido
  harness_lab_release_server || no_medido
  # reinstalar full → minimal saca lo que sólo trae full (un bloque de CLAUDE.md con profiles:[full]), como el clon
  harness_lab_publish_stable 2026.10.07.1 lab-blocks.txt "response-style"
  pf_fresh
  harness install --version latest --profile full --yes >/dev/null 2>&1
  pf_block() { grep -c 'TYCON_BLOCK:response-style START' "$LAB_HOME/.claude/CLAUDE.md" 2>/dev/null; }
  pf_managed() { estado "[p['id'] for p in d.get('managed', []) if p.get('kind') == 'block']"; }
  [ "$(pf_block)" = 1 ] && ok "con full, el bloque que sólo trae full está en CLAUDE.md" || mal "con full el bloque no está (bloque=$(pf_block) registro=$(pf_managed))"
  harness_lab_publish_stable 2026.10.07.2 lab-blocks.txt ""
  out="$(harness_release install --version latest --profile minimal --yes 2>&1)"; rc=$?
  [ "$rc" = 0 ] && [ "$(pf_block)" = 0 ] && [ "$(pf_managed)" = "[]" ] && [ "$(estado "d['profile']['value']")" = minimal ] \
    && ok "reinstalar con --profile minimal saca el bloque de full de CLAUDE.md y del registro" || mal "full → minimal: rc=$rc bloque=$(pf_block) registro=$(pf_managed) estado=«$(estado "d.get('profile')")»: $out"
  # una máquina nueva sin perfil fijado por nadie: el --dry-run dice que se va a preguntar (no promete full), y
  # --yes sale 2 pidiéndolo (el aplicador del laboratorio fija el suyo con su perfil de juguete: TYCON_PROFILE vacío lo apaga)
  pf_fresh
  out="$(TYCON_PROFILE= harness install --version latest --dry-run 2>&1)"; rc=$?
  [ "$rc" = 0 ] && case "$out" in *"perfil: sin elegir — install lo pregunta"*) true ;; *) false ;; esac && case "$out" in *"perfil: full (sin elegir)"*) false ;; *) true ;; esac \
    && ok "máquina nueva sin perfil: el --dry-run dice que install lo pregunta" || mal "el --dry-run sin perfil (rc $rc): $out"
  out="$(TYCON_PROFILE= harness install --version latest --yes 2>&1)"; rc=$?
  [ "$rc" = 2 ] && case "$out" in *"elegí el perfil"*) true ;; *) false ;; esac && ok "…y con --yes sale 2 pidiéndolo, como dice el plan" || mal "--yes sin perfil (rc $rc): $out"
  # con terminal, el perfil contestado: el plan lo nombra como respuesta, queda escrito y el
  # doctor lo da por elegido en la máquina
  if [ "$EN_WINDOWS" = 1 ]; then echo "  ⏭    — el perfil contestado en la terminal NO MEDIDO en Windows: Windows no tiene la terminal simulada de Python (pty y termios no existen)"; else
  out="$(TYCON_PROFILE= python3 - "$LAB_TREE" <<'PY'
import os, pty, sys, time, select
tree = sys.argv[1]
pid, fd = pty.fork()
if pid == 0:
    os.execvp('node', ['node', f'{tree}/scripts/setup/harness.js', 'install', '--version', 'latest'])
# cada pregunta se contesta cuando aparece, en su orden (la de integraciones puede no venir: se salta si llega la siguiente)
answers = [('Elegí 1, 2, minimal o full: '.encode(), b'minimal\n'), ('Nombres separados por coma, o Enter: '.encode(), b'\n'),
           ('paquete del stack en todos tus repos'.encode(), b'n\n'), ('Instalo? [s/N]'.encode(), b's\n')]
out = b''; pos = 0; t0 = time.time()
while time.time() - t0 < 120:
    r, _, _ = select.select([fd], [], [], 1)
    if fd not in r: continue
    try: chunk = os.read(fd, 4096)
    except OSError: break
    if not chunk: break
    out += chunk
    for i, (ask, say) in enumerate(answers):
        j = out.find(ask, pos)
        if j >= 0:
            os.write(fd, say); pos = j + len(ask); del answers[:i + 1]; break
os.waitpid(pid, 0)
print(out.decode('utf-8', 'replace'))
PY
)"
  case "$out" in *"perfil: minimal (respuesta)"*) ok "con terminal y el perfil contestado, el plan dice «perfil: minimal (respuesta)»" ;; *) mal "el plan con el perfil contestado: $out" ;; esac
  [ "$(pf_saved)" = minimal ] && [ "$(pf_doctor)" = "minimal True False" ] && [ "$(estado "d['profile']['origin']")" = maquina ] \
    && ok "…queda escrito y el doctor lo da por elegido en la máquina" || mal "el perfil contestado: perfil=«$(pf_saved)» doctor=«$(pf_doctor)» estado=«$(estado "d.get('profile')")»"
  fi
  # el perfil del equipo fija minimal: el plan (con terminal) nombra minimal, no el full del árbol que corre
  harness_lab_team_repo
  printf '{ "install": { "profile": "minimal" } }\n' > "$LAB_AUTHOR_TEAM/team-profile.json"
  harness_lab_team_publish "perfil minimal"
  harness_lab_team_server
  pf_fresh
  out="$(TYCON_PROFILE= harness install --version latest --team "$LAB_TEAM" --dry-run 2>&1)"; rc=$?
  [ "$rc" = 0 ] && case "$out" in *"perfil: el que fije el perfil del equipo"*) true ;; *) false ;; esac && ok "--dry-run con --team: dice que el perfil lo fija el equipo (si no, se pregunta)" || mal "--dry-run con --team (rc $rc): $out"
  if [ "$EN_WINDOWS" = 1 ]; then echo "  ⏭    — el plan con el perfil del equipo en la terminal NO MEDIDO en Windows: Windows no tiene la terminal simulada de Python (pty y termios no existen)"; else
  out="$(TYCON_PROFILE= python3 - "$LAB_TREE" "$LAB_TEAM" <<'PY'
import os, pty, sys, time, select
tree, team = sys.argv[1], sys.argv[2]
pid, fd = pty.fork()
if pid == 0:
    os.execvp('node', ['node', f'{tree}/scripts/setup/harness.js', 'install', '--version', 'latest', '--team', team])
out = b''; t0 = time.time()
while time.time() - t0 < 120:
    r, _, _ = select.select([fd], [], [], 1)
    if fd in r:
        try: chunk = os.read(fd, 4096)
        except OSError: break
        if not chunk: break
        out += chunk
        if b'Instalo?' in out:
            os.write(fd, b'n\n'); break
try:
    while True:
        r, _, _ = select.select([fd], [], [], 5)
        if fd not in r: break
        chunk = os.read(fd, 4096)
        if not chunk: break
        out += chunk
except OSError: pass
os.waitpid(pid, 0)
print(out.decode('utf-8', 'replace'))
PY
)"
  case "$out" in *"perfil: minimal (perfil)"*) ok "el plan con el perfil del equipo dice «perfil: minimal (perfil)»" ;; *) mal "el plan con el perfil del equipo no dice minimal: $out" ;; esac
  fi
  kill "$LAB_RELEASE_PROCESS" 2>/dev/null
fi

if [ "$FALLOS" = 0 ]; then echo "harness-release: todo verde"; else echo "❌ harness-release: $FALLOS fallo(s)"; exit 1; fi
