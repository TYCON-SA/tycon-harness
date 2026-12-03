'use strict';
/**
 * fake-az-resident.js — un node que queda vivo mientras corre una suite de bash y atiende, sin arrancar otro node por
 * llamada, al `az` de mentira y a los ayudantes `node -e` de la suite que sólo leen y escriben archivos.
 *
 * Por qué existe: una suite que habla con el `az` de mentira arranca un node por cada llamada (scripts/tests/lib/fake-az.sh
 * termina en `exec node -`), y otro por cada ayudante que arma un fixture o mira el resultado. Arrancar node es casi todo
 * su tiempo: work-items.test.sh hacía unas 775 llamadas y unos 700 ayudantes. Acá el JavaScript del `az` de mentira se
 * compila una vez y cada llamada lo corre entero de nuevo, en una función nueva: el mismo texto, las mismas respuestas,
 * el mismo registro de llamadas. Lo que cambia es sólo quién lo ejecuta.
 *
 * Qué ve el programa que se prueba: un ejecutable `<carpeta>/az` (un guion de bash corto) que recibe los argumentos, el
 * entorno y la carpeta de trabajo, y devuelve la salida, los errores y el código de salida que dio el `az` de mentira.
 * El contrato del proceso es el mismo: el programa lo arranca con `spawnSync` y lee lo mismo.
 *
 * Lo que se emula del proceso, porque el JavaScript del `az` de mentira y los ayudantes lo usan: `process.argv`,
 * `process.env` (el entorno entero del que llama), `process.exit` (corta ahí, como en node), `process.stdout.write`,
 * `process.stderr.write`, `fs.writeSync` al descriptor 1 o 2, `console.log`/`console.error`, y la carpeta de trabajo.
 * Una excepción sin atrapar sale 1 con la traza en los errores, como node. Un ayudante sólo puede pedir módulos de node:
 * un módulo del arnés cargado acá quedaría en la caché entre llamadas, y eso no es lo mismo que un proceso nuevo.
 *
 * Uso desde shell:
 *   node scripts/tests/lib/fake-az-resident.js <carpeta> <fake-az.sh> & PID=$!
 *   until [ -f <carpeta>/listo ] || [ -f <carpeta>/error ] || ! kill -0 "$PID"; do sleep 0.05; done
 *   → <carpeta>/az          el `az` de mentira (para TYCON_ADO_CMD)
 *   → <carpeta>/nodo        como `node -e '<código>' <args…>`
 *   → <carpeta>/cliente.sh  la función `residente <az|e> <args…>`, para cargarla con `.` y no arrancar ni un bash
 *
 * Protocolo: dos FIFO en la carpeta. El cliente toma el turno (crea `<carpeta>/turno` con `set -C`, sin pisarlo),
 * escribe en `pedido` los campos separados por NUL, el primero dice cuántos siguen (id, tipo, carpeta de trabajo,
 * cuántas variables, las variables `CLAVE=valor`, los argumentos), y lee en `respuesta` la línea `<id> <código>`. La
 * salida y los errores quedan en `<carpeta>/salida` y `<carpeta>/errores`; al terminar de leerlos manda el pedido `fin`
 * y el node suelta el turno. Si el node no está vivo o no contesta en 60 s, el cliente sale 98 y lo dice. El node se va
 * solo cuando muere quien lo arrancó.
 *
 * Casos: scripts/tests/work-items.test.sh (la suite entera pasa por acá, y el T0 prueba al cliente contra node).
 */
const fs = require('fs');
const path = require('path');
const util = require('util');
const { execFileSync } = require('child_process');
const { builtinModules } = require('module');

const [dir, fakeSh] = process.argv.slice(2);
if (!dir || !fakeSh) { process.stderr.write('uso: fake-az-resident.js <carpeta> <fake-az.sh>\n'); process.exit(2); }

function fracaso(msg) {
  try { fs.writeFileSync(path.join(dir, 'error'), `${msg}\n`); } catch { /* la carpeta no existe: lo dice el stderr */ }
  process.stderr.write(`fake-az-resident: ${msg}\n`);
  process.exit(2);
}

// El JavaScript del `az` de mentira: lo que va entre `exec node - "$@" <<'JS'` y `JS`, sin tocar un carácter.
const lineas = fs.readFileSync(fakeSh, 'utf8').split('\n');
const ini = lineas.findIndex((l) => l === 'exec node - "$@" <<\'JS\'');
const fin = ini < 0 ? -1 : lineas.indexOf('JS', ini + 1);
if (ini < 0 || fin < 0) fracaso(`no encontré el JavaScript de ${fakeSh} entre «exec node - "$@" <<'JS'» y «JS»`);
const fake = new Function('require', 'process', lineas.slice(ini + 1, fin).join('\n'));

class Salida { constructor(code) { this.code = code; } }

const comoBuffer = (data, enc) => (Buffer.isBuffer(data) || data instanceof Uint8Array
  ? Buffer.from(data) : Buffer.from(String(data), typeof enc === 'string' ? enc : 'utf8'));

/** Un llamado: el proceso de mentira que ve el código, con su salida y sus errores. */
function llamado(argv, env, cwd) {
  const out = [];
  const err = [];
  const proc = {
    argv, env, execPath: process.execPath, platform: process.platform, pid: process.pid, exitCode: undefined,
    cwd: () => cwd,
    exit: (code) => { throw new Salida(code === undefined ? proc.exitCode : code); },
    stdout: { write: (s, enc) => { out.push(comoBuffer(s, enc)); return true; } },
    stderr: { write: (s, enc) => { err.push(comoBuffer(s, enc)); return true; } },
  };
  const escribir = (fd, data, off, len) => {
    if (typeof data === 'string') { const b = Buffer.from(data, typeof len === 'string' ? len : 'utf8'); (fd === 1 ? out : err).push(b); return b.length; }
    const desde = off || 0;
    const b = Buffer.from(data.subarray(desde, typeof len === 'number' ? desde + len : data.length));
    (fd === 1 ? out : err).push(b);
    return b.length;
  };
  const fsProc = Object.assign(Object.create(fs), {
    writeSync: (fd, ...resto) => (fd === 1 || fd === 2 ? escribir(fd, ...resto) : fs.writeSync(fd, ...resto)),
  });
  const consola = {
    log: (...a) => { out.push(Buffer.from(`${util.format(...a)}\n`)); },
    error: (...a) => { err.push(Buffer.from(`${util.format(...a)}\n`)); },
  };
  consola.info = consola.log;
  consola.warn = consola.error;
  return { proc, fsProc, consola, out, err };
}

const ayudantes = new Map();
function correr(tipo, args, env, cwd) {
  const argv = tipo === 'az' ? [process.execPath, '-', ...args] : [process.execPath, ...args.slice(1)];
  const l = llamado(argv, env, cwd);
  let code = 0;
  try {
    try { process.chdir(cwd); } catch { /* una carpeta que ya no existe: el código usa rutas absolutas */ }
    if (tipo === 'az') {
      fake((m) => (m === 'fs' ? l.fsProc : require(m)), l.proc);
    } else if (tipo === 'e') {
      const codigo = args[0];
      if (!ayudantes.has(codigo)) ayudantes.set(codigo, new Function('require', 'process', 'console', codigo));
      const req = (m) => {
        const base = String(m).replace(/^node:/, '');
        if (!builtinModules.includes(base)) throw new Error(`fake-az-resident: un ayudante sólo pide módulos de node, no ${m}`);
        return base === 'fs' ? l.fsProc : require(base);
      };
      ayudantes.get(codigo)(req, l.proc, l.consola);
    } else {
      throw new Error(`fake-az-resident: tipo de pedido desconocido: ${tipo}`);
    }
    code = l.proc.exitCode === undefined ? 0 : l.proc.exitCode;
  } catch (e) {
    if (e instanceof Salida) code = e.code === undefined ? 0 : e.code;
    else { l.err.push(Buffer.from(`${e && e.stack ? e.stack : String(e)}\n`)); code = 1; }
  }
  return { code: Number(code) || 0, out: Buffer.concat(l.out), err: Buffer.concat(l.err) };
}

try { execFileSync('mkfifo', [path.join(dir, 'pedido'), path.join(dir, 'respuesta')]); } catch (e) { fracaso(`mkfifo: ${e.message}`); }
// Abiertas para leer y escribir: ninguna de las dos puntas espera a la otra para abrir, y el node no ve un fin de
// archivo entre un pedido y el siguiente.
const pedidoFd = fs.openSync(path.join(dir, 'pedido'), 'r+');
const respuestaFd = fs.openSync(path.join(dir, 'respuesta'), 'r+');

// El cliente es una función de bash, sin otro programa: la suite la carga con `.` y la llama sin arrancar un proceso; el
// `az` y el `nodo` ejecutables son un bash que la carga. El turno se toma creando `turno` sin pisarlo (`set -C`) y lo
// suelta el node al recibir el «fin», así ni tomarlo ni soltarlo arranca un `mkdir`. La salida y los errores llegan con
// un punto al final, para que `$(<archivo)` no se coma los saltos de línea del final.
const comillas = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
const scriptCliente = `# Lo escribe scripts/tests/lib/fake-az-resident.js: le pasa el pedido al node residente y devuelve la salida, los
# errores y el código que dio, como si fuera el proceso.
residente(){ # <az|e> <args…>
  local _t=$1 _D=${comillas(dir)} _P=${process.pid} _n=0 _id _k _rc= _r _c _s _C= _e
  shift
  kill -0 "$_P" 2>/dev/null || { echo "fake-az-resident: el node residente no está vivo ($_P)" >&2; return 98; }
  case $- in *C*) _C=1 ;; esac
  set -C
  until { : > "$_D/turno"; } 2>/dev/null; do
    _n=$((_n + 1))
    if [ "$_n" -gt 3000 ]; then [ -n "$_C" ] || set +C; echo 'fake-az-resident: el turno sigue ocupado' >&2; return 98; fi
    sleep 0.01
  done
  [ -n "$_C" ] || set +C
  _id="$$-$RANDOM-$_n"
  _e=(); for _k in $(compgen -e); do _e+=("$_k=\${!_k}"); done
  exec 7<>"$_D/respuesta"
  printf '%s\\0' "$((4 + \${#_e[@]} + $#))" "$_id" "$_t" "$PWD" "\${#_e[@]}" "\${_e[@]}" "$@" 1<>"$_D/pedido"
  while IFS=' ' read -t 60 -r _r _c <&7; do [ "$_r" = "$_id" ] && { _rc=$_c; break; }; done
  exec 7<&-
  if [ -z "$_rc" ]; then
    printf '%s\\0' 4 "$_id" fin "$PWD" 0 1<>"$_D/pedido"
    echo 'fake-az-resident: el node residente no contestó en 60 s' >&2; return 98
  fi
  if [ -s "$_D/salida" ]; then _s=$(<"$_D/salida"); printf '%s' "\${_s%.}"; fi
  if [ -s "$_D/errores" ]; then _s=$(<"$_D/errores"); printf '%s' "\${_s%.}" >&2; fi
  printf '%s\\0' 4 "$_id" fin "$PWD" 0 1<>"$_D/pedido"
  return "$_rc"
}
`;
fs.writeFileSync(path.join(dir, 'cliente.sh'), scriptCliente);
for (const [nombre, tipo] of [['az', 'az'], ['nodo', 'e']]) {
  fs.writeFileSync(path.join(dir, nombre), `#!/bin/bash\n. ${comillas(path.join(dir, 'cliente.sh'))}\nresidente ${tipo} "$@"\n`, { mode: 0o755 });
}

let resto = Buffer.alloc(0);
let campos = [];
function atender(frame) {
  const [id, tipo, cwd, nEnv, ...mas] = frame;
  if (tipo === 'fin') { try { fs.unlinkSync(path.join(dir, 'turno')); } catch { /* ya estaba suelto */ } return; }
  let r;
  try {
    const n = Number(nEnv);
    const env = {};
    for (const kv of mas.slice(0, n)) { const i = kv.indexOf('='); env[kv.slice(0, i)] = kv.slice(i + 1); }
    r = correr(tipo, mas.slice(n), env, cwd);
  } catch (e) {
    r = { code: 99, out: Buffer.alloc(0), err: Buffer.from(`fake-az-resident: ${e && e.stack ? e.stack : e}\n`) };
  }
  const conPunto = (b) => (b.length ? Buffer.concat([b, Buffer.from('.')]) : b);
  fs.writeFileSync(path.join(dir, 'salida'), conPunto(r.out));
  fs.writeFileSync(path.join(dir, 'errores'), conPunto(r.err));
  fs.writeSync(respuestaFd, `${id} ${r.code}\n`);
}
fs.createReadStream(null, { fd: pedidoFd, autoClose: false }).on('data', (chunk) => {
  resto = Buffer.concat([resto, chunk]);
  for (let i = resto.indexOf(0); i >= 0; i = resto.indexOf(0)) {
    campos.push(resto.subarray(0, i).toString('utf8'));
    resto = resto.subarray(i + 1);
  }
  while (campos.length) {
    const n = Number(campos[0]);
    if (!Number.isInteger(n) || n < 4) { process.stderr.write(`fake-az-resident: pedido mal formado (${campos[0]})\n`); campos = []; break; }
    if (campos.length < n + 1) break;
    atender(campos.splice(0, n + 1).slice(1));
  }
});

// Se va cuando muere la suite que lo arrancó: un node colgado de una FIFO no se queda vivo para siempre.
const padre = process.ppid;
setInterval(() => { if (process.ppid !== padre) process.exit(0); }, 500);
fs.writeFileSync(path.join(dir, 'listo'), `${process.pid}\n`);
