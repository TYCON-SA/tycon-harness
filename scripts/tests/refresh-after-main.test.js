'use strict';
/**
 * refresh-after-main.test.js — el clasificador de la refirma tras traer `main` (scripts/lib/refresh-after-main.js).
 *
 * Cada prueba arma un repo de git: `main` con un archivo de control, un pedido que lo cambia con la constancia del
 * dueño, `main` que avanza sobre la misma ruta y el merge de `main` en el pedido. Sólo es refirma cuando el blob que se
 * firma es exactamente lo que git da al traer `main` sobre lo que el dueño firmó; todo lo demás es `control-change`.
 *
 * stable-data: los commits llevan fecha y autor fijos; ninguna prueba compara contra la hora real.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ram = require('../lib/refresh-after-main.js');

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.com', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.com',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
};
delete ENV.GIT_DIR; delete ENV.GIT_INDEX_FILE; delete ENV.GIT_WORK_TREE;

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { env: ENV, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.replace(/\n+$/, '');
}
const LABS = [];
test.after(() => { for (const d of LABS) fs.rmSync(d, { recursive: true, force: true }); });

const F = 'scripts/hooks/control.sh';
const LINEAS = Array.from({ length: 12 }, (_, i) => `linea ${i + 1}`);
const texto = (cambios) => `${LINEAS.map((l, i) => (cambios[i + 1] !== undefined ? cambios[i + 1] : l)).join('\n')}\n`;

function escribir(dir, rel, contenido) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), contenido);
}
function commit(dir, msg) { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', msg); return git(dir, 'rev-parse', 'HEAD'); }
const blob = (dir, rev, p = F) => git(dir, 'rev-parse', `${rev}:${p}`);
function hashOf(rules) {
  return crypto.createHash('sha256').update(rules.map((e) => `${e.path}\t${e.blob}\n`).sort().join('')).digest('hex');
}
const constancia = (rules, extra) => ({ hash: hashOf(rules), rules, at: '2026-01-01', by: 'dueño', ...(extra || {}) });

/**
 * El caso de siempre: el pedido cambia la línea 1 y el dueño lo firma; `main` cambia la línea 10; el pedido trae `main`.
 * Devuelve el repo, la constancia anterior y la entrada que se firma ahora.
 */
function refirmaReal() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
  LABS.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  escribir(dir, F, texto({}));
  commit(dir, 'base');
  git(dir, 'checkout', '-q', '-b', 'pedido');
  escribir(dir, F, texto({ 1: 'linea 1 endurecida' }));
  const c = commit(dir, 'el cambio propio');
  const anterior = constancia([{ path: F, blob: blob(dir, c) }]);
  git(dir, 'checkout', '-q', 'main');
  escribir(dir, F, texto({ 10: 'linea 10 de main' }));
  commit(dir, 'main avanza');
  git(dir, 'checkout', '-q', 'pedido');
  git(dir, 'merge', '-q', '--no-edit', 'main');
  return { dir, anterior, entrada: { path: F, blob: blob(dir, 'HEAD') } };
}
const clasificar = (dir, o) => ram.classify({ root: dir, base: 'main', tip: 'HEAD', approvals: [], baseHashes: new Set(), ...o });

test('RefreshAfterMain_TraerMain_EsRefirma (T40)', () => {
  const { dir, anterior, entrada } = refirmaReal();
  const r = clasificar(dir, { entries: [entrada], approvals: [anterior] });
  assert.strictEqual(r.clase, 'refresh-after-main', r.motivo);
  assert.strictEqual(r.refirma_de, anterior.hash);
});

// 🔴 Falla con: el clasificador carga otro archivo de al lado; en la CI el de la base se copia solo y la refirma no vale
test('RefreshAfterMain_CopiadoSoloAOtraCarpeta_SigueSiendoRefirma (T-2111)', () => {
  const { dir, anterior, entrada } = refirmaReal();
  const alone = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-solo-'));
  LABS.push(alone);
  const copy = path.join(alone, 'refresh-after-main-copia.js');
  fs.copyFileSync(require.resolve('../lib/refresh-after-main.js'), copy);
  const r = require(copy).classify({ root: dir, base: 'main', tip: 'HEAD', approvals: [anterior], baseHashes: new Set(), entries: [entrada] });
  assert.strictEqual(r.clase, 'refresh-after-main', r.motivo);
});

// El clasificador lleva su propia copia de runGit (clean-git-env.js) porque se carga solo: las dos lanzan git igual, así
// no se separan con el tiempo
test('RefreshAfterMain_SuGitLanzaIgualQueRunGit (T-2111)', (t) => {
  const { dir, anterior, entrada } = refirmaReal();
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-gemelos-')));
  LABS.push(scratch);
  const cp = require('child_process');
  const original = cp.spawnSync;
  const seen = [];
  t.mock.method(cp, 'spawnSync', (cmd, args, opts) => {
    if (cmd === 'git' && args.includes('hash-object')) {
      const fd = opts.stdio[0];
      seen.push({
        fd: typeof fd, rest: opts.stdio.slice(1), timeout: opts.timeout, maxBuffer: opts.maxBuffer, windowsHide: opts.windowsHide,
        mode: process.platform === 'win32' ? null : fs.fstatSync(fd).mode & 0o777, folders: fs.readdirSync(scratch).filter((n) => n.startsWith('git-input-')).map((n) => n.replace(/[^-]+$/, '')),
      });
    }
    return original(cmd, args, opts);
  });
  const keys = ['TMPDIR', 'TEMP', 'TMP'];
  const before = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) process.env[k] = scratch;
  try {
    assert.strictEqual(clasificar(dir, { entries: [entrada], approvals: [anterior] }).clase, 'refresh-after-main');
    assert.strictEqual(require('../lib/clean-git-env.js').runGit(dir, ['hash-object', '--stdin'], { input: 'uno\n' }).ok, true);
  } finally {
    for (const k of keys) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
  }
  assert.strictEqual(seen.length, 2, 'una llamada de cada copia');
  assert.deepStrictEqual(seen[0], seen[1], 'el clasificador lanza git como runGit');
  assert.deepStrictEqual(seen[0].folders, ['git-input-'], 'la entrada, en una carpeta propia');
  // el clasificador deja además la de sus mezclas: también se borra
  assert.strictEqual(seen[0].fd, 'number', 'la entrada por un archivo, no por un caño');
  assert.deepStrictEqual(fs.readdirSync(scratch), [], 'y se borra');
});

// 🔴 Falla con: `git hash-object --stdin` de la fusión sin tope; un git que no termina deja colgado al freno de firmas
test('RefreshAfterMain_GitQueNoTermina_SeCortaYEsControl (T-2111)', { skip: process.platform === 'win32' ? 'el git de mentira es un guion de sh' : false }, (t) => {
  const { dir, anterior, entrada } = refirmaReal();
  const fakeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-colgado-'));
  LABS.push(fakeDir);
  fs.writeFileSync(path.join(fakeDir, 'git'), '#!/bin/sh\nexec /bin/sleep 30\n', { mode: 0o755 });
  const cp = require('child_process');
  const original = cp.spawnSync;
  const cut = [];
  // la del blob de la fusión va por runGit: con su tope, y acá un git que no termina y un tope corto
  t.mock.method(cp, 'spawnSync', (cmd, args, opts) => {
    if (cmd !== 'git' || !args.includes('hash-object')) return original(cmd, args, opts);
    assert.ok(Number.isInteger(opts.timeout) && opts.timeout > 0, 'la llamada lleva tope');
    const r = original(cmd, args, { ...opts, timeout: 500, env: { ...opts.env, PATH: fakeDir } });
    cut.push(r.error && r.error.code);
    return r;
  });
  const r = clasificar(dir, { entries: [entrada], approvals: [anterior] });
  assert.deepStrictEqual(cut, ['ETIMEDOUT'], 'git se cortó por el tope');
  // cortado es «no sé»: cambio de control, con la firma del dueño
  assert.strictEqual(r.clase, 'control-change');
  assert.match(r.motivo, /git hash-object/);
});

/**
 * Dos archivos de control firmados juntos; `main` cambia sólo el segundo y el pedido lo trae: el primero queda tal cual
 * lo firmó el dueño y el segundo es la fusión. Devuelve el repo, la constancia y las dos entradas de ahora.
 */
const G = 'scripts/hooks/otro-control.sh';
function refirmaMezclada() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
  LABS.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  escribir(dir, F, texto({}));
  escribir(dir, G, texto({}));
  commit(dir, 'base');
  git(dir, 'checkout', '-q', '-b', 'pedido');
  escribir(dir, F, texto({ 1: 'linea 1 endurecida' }));
  escribir(dir, G, texto({ 1: 'linea 1 endurecida' }));
  const c = commit(dir, 'el cambio propio');
  const anterior = constancia([{ path: F, blob: blob(dir, c, F) }, { path: G, blob: blob(dir, c, G) }]);
  git(dir, 'checkout', '-q', 'main');
  escribir(dir, G, texto({ 10: 'linea 10 de main' }));
  commit(dir, 'main avanza en el segundo');
  git(dir, 'checkout', '-q', 'pedido');
  git(dir, 'merge', '-q', '--no-edit', 'main');
  return { dir, anterior, entradas: [{ path: F, blob: blob(dir, 'HEAD', F) }, { path: G, blob: blob(dir, 'HEAD', G) }] };
}

// 🔴 Falla con: un archivo que quedó tal cual lo firmó el dueño que impide reconocer lo que trajo main en otro.
test('RefreshAfterMain_UnoTalCualYOtroDeMain_EsRefirma', () => {
  const { dir, anterior, entradas } = refirmaMezclada();
  assert.strictEqual(entradas[0].blob, anterior.rules[0].blob, 'el primero quedó como se firmó');
  const r = clasificar(dir, { entries: entradas, approvals: [anterior] });
  assert.strictEqual(r.clase, 'refresh-after-main', r.motivo);
  assert.strictEqual(r.refirma_de, anterior.hash);
  // todo tal cual no es traer main: ese hash ya está firmado
  const soloElPrimero = clasificar(dir, { entries: [entradas[0]], approvals: [anterior] });
  assert.strictEqual(soloElPrimero.clase, 'control-change');
  assert.match(soloElPrimero.motivo, /tal cual/);
});

// 🔴 Falla con: el archivo tal cual que cambió de modo, o se aflojó después de traer main, y pasa por lo firmado.
test('RefreshAfterMain_UnoTalCualPeroCambiado_EsControl', () => {
  {
    const { dir, anterior, entradas } = refirmaMezclada();
    fs.chmodSync(path.join(dir, F), 0o755);
    git(dir, 'update-index', '--cacheinfo', `100755,${git(dir, 'rev-parse', `:${F}`)},${F}`);
    git(dir, 'commit', '-q', '-m', 'modo');
    const r = clasificar(dir, { entries: entradas, approvals: [anterior] });
    assert.strictEqual(r.clase, 'control-change');
    assert.match(r.motivo, /modo/);
  }
  const { dir, anterior, entradas } = refirmaMezclada();
  escribir(dir, F, texto({ 1: 'linea 1 endurecida', 5: 'linea 5 aflojada' }));
  commit(dir, 'afloja el primero');
  const r = clasificar(dir, { entries: [{ path: F, blob: blob(dir, 'HEAD', F) }, entradas[1]], approvals: [anterior] });
  assert.strictEqual(r.clase, 'control-change');
});

test('RefreshAfterMain_CambioPropioNuevo_EsControl (T40)', () => {
  const { dir, anterior } = refirmaReal();
  // después de traer main, el pedido afloja otra línea: eso no lo firmó el dueño
  const actual = fs.readFileSync(path.join(dir, F), 'utf8');
  escribir(dir, F, actual.replace('linea 5', 'linea 5 aflojada'));
  commit(dir, 'otro cambio');
  const r = clasificar(dir, { entries: [{ path: F, blob: blob(dir, 'HEAD') }], approvals: [anterior] });
  assert.strictEqual(r.clase, 'control-change');
});

test('RefreshAfterMain_Conflicto_EsControl (T40)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
  LABS.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  escribir(dir, F, texto({}));
  commit(dir, 'base');
  git(dir, 'checkout', '-q', '-b', 'pedido');
  escribir(dir, F, texto({ 3: 'linea 3 del pedido' }));
  const c = commit(dir, 'el cambio propio');
  const anterior = constancia([{ path: F, blob: blob(dir, c) }]);
  git(dir, 'checkout', '-q', 'main');
  escribir(dir, F, texto({ 3: 'linea 3 de main' }));
  commit(dir, 'main toca la misma línea');
  git(dir, 'checkout', '-q', 'pedido');
  spawnSync('git', ['-C', dir, 'merge', '-q', '--no-edit', 'main'], { env: ENV });
  // el conflicto lo resuelve la sesión a mano: la resolución no la firmó nadie
  escribir(dir, F, texto({ 3: 'linea 3 resuelta' }));
  commit(dir, 'merge resuelto');
  const r = clasificar(dir, { entries: [{ path: F, blob: blob(dir, 'HEAD') }], approvals: [anterior] });
  assert.strictEqual(r.clase, 'control-change');
});

test('RefreshAfterMain_SinConstanciaOSinBase_EsControl (T40)', () => {
  const { dir, anterior, entrada } = refirmaReal();
  assert.strictEqual(clasificar(dir, { entries: [entrada], approvals: [] }).clase, 'control-change');
  assert.strictEqual(clasificar(dir, { entries: [entrada], approvals: [anterior], base: null }).clase, 'control-change');
  assert.strictEqual(clasificar(dir, { entries: [entrada], approvals: [anterior], base: '' }).clase, 'control-change');
});

test('RefreshAfterMain_SumaIgualEnOtroLugar_EsControl (T40)', () => {
  const { dir, anterior } = refirmaReal();
  // las mismas líneas que el merge, pero la del pedido en otro lugar del archivo: el diff línea por línea la aceptaría
  const lineas = fs.readFileSync(path.join(dir, F), 'utf8').split('\n');
  const [primera] = lineas.splice(0, 1, 'linea 1');
  lineas.splice(6, 1, primera);
  escribir(dir, F, lineas.join('\n'));
  commit(dir, 'la suma en otro lugar');
  const r = clasificar(dir, { entries: [{ path: F, blob: blob(dir, 'HEAD') }], approvals: [anterior] });
  assert.strictEqual(r.clase, 'control-change');
});

test('RefreshAfterMain_RefirmaSobreRefirma_EsControl (T40)', () => {
  const { dir, anterior, entrada } = refirmaReal();
  const delegada = { ...anterior, via: 'delegacion', clase: 'refresh-after-main', refirma_de: 'x', maquina: 'm', signed_by_session: 's' };
  const r = clasificar(dir, { entries: [entrada], approvals: [delegada] });
  assert.strictEqual(r.clase, 'control-change');
});

test('RefreshAfterMain_BorradoNuevoOErrorDeGit_EsControl (T40)', () => {
  // una entrada borrada: la ruta firmada ya no está en la punta
  {
    const r = refirmaReal();
    git(r.dir, 'rm', '-q', F);
    git(r.dir, 'commit', '-q', '-m', 'borra');
    const b = clasificar(r.dir, { entries: [r.entrada], approvals: [r.anterior] });
    assert.strictEqual(b.clase, 'control-change');
    assert.match(b.motivo, /no está en la punta/);
  }
  const { dir, anterior, entrada } = refirmaReal();
  // un archivo nuevo que cambió: no está en main, así que no hay qué traer
  escribir(dir, 'scripts/hooks/nuevo.sh', 'uno\n');
  const c = commit(dir, 'nuevo');
  const previa = constancia([{ path: 'scripts/hooks/nuevo.sh', blob: blob(dir, c, 'scripts/hooks/nuevo.sh') }]);
  escribir(dir, 'scripts/hooks/nuevo.sh', 'dos\n');
  commit(dir, 'nuevo cambia');
  const nuevo = { path: 'scripts/hooks/nuevo.sh', blob: blob(dir, 'HEAD', 'scripts/hooks/nuevo.sh') };
  assert.strictEqual(clasificar(dir, { entries: [nuevo], approvals: [previa] }).clase, 'control-change');
  // un commit que git no encuentra (un clon superficial, o un --base que no resuelve)
  assert.strictEqual(clasificar(dir, { entries: [entrada], approvals: [anterior], base: 'f'.repeat(40) }).clase, 'control-change');
  assert.strictEqual(clasificar(dir, { entries: [entrada], approvals: [anterior], root: path.join(dir, 'no-es-un-repo') }).clase, 'control-change');
});

test('RefreshAfterMain_CambioRevertidoEnMain_EsControl (T40)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
  LABS.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  escribir(dir, F, texto({}));
  commit(dir, 'base');
  // un aflojamiento firmado por el dueño, mergeado en main y después revertido
  escribir(dir, F, texto({ 1: 'linea 1 aflojada' }));
  const w = commit(dir, 'aflojado y firmado');
  const vieja = constancia([{ path: F, blob: blob(dir, w) }]);
  escribir(dir, 'scripts/ci/approvals.jsonl', `${JSON.stringify(vieja)}\n`);
  commit(dir, 'la constancia');
  escribir(dir, F, texto({}));
  commit(dir, 'revert');
  // un pedido nuevo lo reaplica; main avanza; el pedido trae main
  git(dir, 'checkout', '-q', '-b', 'pedido');
  escribir(dir, F, texto({ 1: 'linea 1 aflojada' }));
  commit(dir, 'reaplica');
  git(dir, 'checkout', '-q', 'main');
  escribir(dir, F, texto({ 10: 'linea 10 de main' }));
  commit(dir, 'main avanza');
  git(dir, 'checkout', '-q', 'pedido');
  git(dir, 'merge', '-q', '--no-edit', 'main');
  const r = clasificar(dir, { entries: [{ path: F, blob: blob(dir, 'HEAD') }], approvals: [vieja], baseHashes: new Set([vieja.hash]) });
  assert.strictEqual(r.clase, 'control-change');
  assert.match(r.motivo, /base/);
});

test('RefreshAfterMain_RenombreOModo_EsControl (T40)', () => {
  // main renombra la ruta que el pedido editó
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
    LABS.push(dir);
    git(dir, 'init', '-q', '-b', 'main');
    escribir(dir, F, texto({}));
    commit(dir, 'base');
    git(dir, 'checkout', '-q', '-b', 'pedido');
    escribir(dir, F, texto({ 1: 'linea 1 endurecida' }));
    const c = commit(dir, 'el cambio propio');
    const anterior = constancia([{ path: F, blob: blob(dir, c) }]);
    git(dir, 'checkout', '-q', 'main');
    git(dir, 'mv', F, 'scripts/hooks/otro.sh');
    commit(dir, 'main renombra');
    git(dir, 'checkout', '-q', 'pedido');
    git(dir, 'merge', '-q', '--no-edit', 'main');
    const r = clasificar(dir, { entries: [{ path: 'scripts/hooks/otro.sh', blob: blob(dir, 'HEAD', 'scripts/hooks/otro.sh') }], approvals: [anterior] });
    assert.strictEqual(r.clase, 'control-change');
  }
  // un cambio de modo sin cambio de contenido
  {
    const { dir, anterior, entrada } = refirmaReal();
    fs.chmodSync(path.join(dir, F), 0o755);
    git(dir, 'update-index', '--cacheinfo', `100755,${git(dir, 'rev-parse', `:${F}`)},${F}`);
    git(dir, 'commit', '-q', '-m', 'modo');
    assert.strictEqual(clasificar(dir, { entries: [entrada], approvals: [anterior] }).clase, 'control-change');
  }
  // un enlace cuyo destino es el texto que daría el merge: el mismo blob, otro tipo
  {
    const { dir, anterior, entrada } = refirmaReal();
    const contenido = git(dir, 'cat-file', 'blob', entrada.blob);
    const tree = git(dir, 'ls-tree', 'HEAD', '--', F);
    assert.ok(tree.startsWith('100644'), tree);
    spawnSync('git', ['-C', dir, 'update-index', '--add', '--cacheinfo', `120000,${entrada.blob},${F}`], { env: ENV });
    git(dir, 'commit', '-q', '-m', 'enlace');
    assert.ok(contenido.length > 0);
    assert.strictEqual(blob(dir, 'HEAD'), entrada.blob);
    assert.strictEqual(clasificar(dir, { entries: [entrada], approvals: [anterior] }).clase, 'control-change');
  }
});

test('RefreshAfterMain_MainAvanzaDespues_MismoResultado (T40)', () => {
  const { dir, anterior, entrada } = refirmaReal();
  const antes = clasificar(dir, { entries: [entrada], approvals: [anterior] });
  git(dir, 'checkout', '-q', 'main');
  escribir(dir, F, texto({ 10: 'linea 10 de main', 12: 'linea 12 de main' }));
  commit(dir, 'main vuelve a avanzar');
  git(dir, 'checkout', '-q', 'pedido');
  const despues = clasificar(dir, { entries: [entrada], approvals: [anterior] });
  assert.strictEqual(antes.clase, 'refresh-after-main');
  assert.deepStrictEqual(despues, antes);
});

/**
 * Corre el clasificador con un `git` envoltorio delante en el PATH, que anota cada llamada. El módulo se carga de nuevo
 * con ese PATH (toma el ambiente al cargarse) y después se deja como estaba.
 */
function contandoGit(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-git-'));
  LABS.push(dir);
  const log = path.join(dir, 'llamadas.log');
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const antes = process.env.PATH;
  const ruta = require.resolve('../lib/refresh-after-main.js');
  process.env.PATH = `${dir}${path.delimiter}${antes}`;
  delete require.cache[ruta];
  try {
    const r = fn(require(ruta));
    const llamadas = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    return { r, llamadas };
  } finally {
    process.env.PATH = antes;
    delete require.cache[ruta];
    require(ruta);
  }
}

// 🔴 Falla con: con muchos archivos, commits y constancias anteriores, el clasificador lee cada archivo en cada commit una
// vez por archivo y por constancia (cientos de llamadas a git) y el freno de firmas no termina de mirar en su tope.
test('RefreshAfterMain_ConstanciaGrande_LeeCadaCommitUnaVez (fila 164)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
  LABS.push(dir);
  const RUTAS = Array.from({ length: 15 }, (_, i) => `scripts/hooks/control-${i}.sh`);
  git(dir, 'init', '-q', '-b', 'main');
  for (const p of RUTAS) escribir(dir, p, texto({}));
  commit(dir, 'base');
  git(dir, 'checkout', '-q', '-b', 'pedido');
  for (let i = 0; i < 20; i++) { escribir(dir, `notas/${i}.md`, `${i}\n`); commit(dir, `nota ${i}`); }
  for (const p of RUTAS) escribir(dir, p, texto({ 1: 'linea 1 endurecida' }));
  commit(dir, 'el cambio propio');
  const entradas = RUTAS.map((p) => ({ path: p, blob: blob(dir, 'HEAD', p) }));
  // tres constancias anteriores del dueño que firmaron otra versión: ninguna es la anterior de una refirma
  const viejas = [2, 3, 4].map((n) => constancia(RUTAS.map((p) => ({ path: p, blob: crypto.createHash('sha1').update(`${n}${p}`).digest('hex') }))));
  const { r, llamadas } = contandoGit((lib) => lib.classify({ root: dir, base: 'main', tip: 'HEAD', entries: entradas, approvals: viejas, baseHashes: new Set() }));
  assert.strictEqual(r.clase, 'control-change');
  assert.match(r.motivo, /ningún commit del pedido tiene scripts\/hooks\/control-0\.sh como lo firmó el dueño/);
  const lecturas = llamadas.filter((l) => / ls-tree /.test(` ${l} `)).length;
  // 21 commits del pedido más la punta: cada uno se lee una vez, con todas las rutas juntas
  assert.ok(lecturas <= 25, `leyó el árbol ${lecturas} veces (una por commit alcanza)`);
});

// 🔴 Falla con: leer juntas una ruta y la carpeta que la contiene cambia el motivo (git muestra lo de adentro y no la
// carpeta), o muchas rutas largas pasan el largo de la línea de comandos y el clasificador dice que no pudo leer.
test('RefreshAfterMain_CarpetaDeOtraYMuchasRutas_MismoMotivo (fila 164)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
  LABS.push(dir);
  const largas = Array.from({ length: 120 }, (_, i) => `scripts/hooks/${'x'.repeat(90)}-${i}.sh`);
  git(dir, 'init', '-q', '-b', 'main');
  escribir(dir, 'a/b/c.sh', texto({}));
  for (const p of largas) escribir(dir, p, texto({}));
  commit(dir, 'base');
  git(dir, 'checkout', '-q', '-b', 'pedido');
  escribir(dir, 'a/b/c.sh', texto({ 1: 'cambio' }));
  for (const p of largas) escribir(dir, p, texto({ 1: 'cambio' }));
  const c = commit(dir, 'el cambio propio');
  const vieja = constancia([{ path: 'a/b', blob: 'f'.repeat(40) }, { path: 'a/b/c.sh', blob: blob(dir, c, 'a/b/c.sh') }]);
  const r = clasificar(dir, { entries: [{ path: 'a/b', blob: 'e'.repeat(40) }, { path: 'a/b/c.sh', blob: blob(dir, c, 'a/b/c.sh') }], approvals: [vieja] });
  assert.deepStrictEqual(r, { clase: 'control-change', motivo: 'a/b no es un archivo común en la punta' });
  // 120 rutas de casi cien letras: van en tandas y todas se leen (todas tal cual: ya firmado, no es refirma)
  const entradas = largas.map((p) => ({ path: p, blob: blob(dir, c, p) }));
  const r2 = clasificar(dir, { entries: entradas, approvals: [constancia(entradas)] });
  assert.strictEqual(r2.clase, 'control-change');
  assert.match(r2.motivo, /ya está firmado tal cual$/);
});

// 🔴 Falla con: el clasificador elige un solo commit del pedido con el archivo como se firmó, por el orden de
// `git rev-list` (la fecha del commit, que pone quien commitea). Un commit hijo de un main más nuevo, con ese archivo y
// fecha vieja, cambia contra qué main se compara, y el pedido saca lo que main endureció sin firma nueva (A54, H1).
test('RefreshAfterMain_CommitConFechaViejaYOtroMain_EsControl (A54)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
  LABS.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  escribir(dir, F, texto({}));
  commit(dir, 'base');
  git(dir, 'checkout', '-q', '-b', 'pedido');
  escribir(dir, F, texto({ 1: 'linea 1 aflojada' }));
  const c = commit(dir, 'el cambio propio');
  const firmado = blob(dir, c);
  const anterior = constancia([{ path: F, blob: firmado }]);
  git(dir, 'checkout', '-q', 'main');
  escribir(dir, F, texto({ 5: 'linea 5 endurecida por main' }));
  const v1 = commit(dir, 'main endurece (v1)');
  escribir(dir, F, texto({ 5: 'linea 5 endurecida por main', 10: 'linea 10 de main' }));
  commit(dir, 'main vuelve a tocar el archivo (v2)');
  git(dir, 'checkout', '-q', 'pedido');
  git(dir, 'merge', '-q', '--no-edit', 'main');
  // el pedido saca lo que endureció v1 y se queda con lo demás
  escribir(dir, F, texto({ 1: 'linea 1 aflojada', 10: 'linea 10 de main' }));
  commit(dir, 'saca lo que main endureció');
  // el commit X: hijo de v1, con el archivo tal como se firmó y fecha de 1990, traído sin cambiar el árbol
  git(dir, 'checkout', '-q', '--detach', v1);
  fs.writeFileSync(path.join(dir, F), git(dir, 'cat-file', 'blob', firmado) + '\n');
  git(dir, 'add', '-A');
  const viejo = spawnSync('git', ['-C', dir, 'commit', '-q', '-m', 'X'], { env: { ...ENV, GIT_AUTHOR_DATE: '1990-01-01T00:00:00Z', GIT_COMMITTER_DATE: '1990-01-01T00:00:00Z' }, encoding: 'utf8' });
  assert.strictEqual(viejo.status, 0, viejo.stderr);
  const x = git(dir, 'rev-parse', 'HEAD');
  assert.strictEqual(blob(dir, x), firmado);
  git(dir, 'checkout', '-q', 'pedido');
  git(dir, 'merge', '-q', '--no-edit', '-s', 'ours', x);
  const r = clasificar(dir, { entries: [{ path: F, blob: blob(dir, 'HEAD') }], approvals: [anterior] });
  assert.strictEqual(r.clase, 'control-change', `aceptó sacar lo de main: ${r.motivo}`);
  assert.match(r.motivo, /versiones distintas de main/);
});

/**
 * T-1235: el inventario de controles, un control por renglón. El pedido suma una regla al control y el dueño lo firma;
 * `main` suma otra regla al MISMO renglón; la sesión resuelve el choque conservando las dos (`resuelto`). Devuelve el
 * repo, la constancia anterior y la entrada de ahora.
 */
const INV = 'scripts/ci/controls-from-base.json';
const renglon = (reglas) => `{\n  "controls": [\n    { "name": "a", "rules": [${reglas.map((r) => `{ "path": "${r}" }`).join(', ')}] },\n    { "name": "b", "rules": [] }\n  ]\n}\n`;
function mismoRenglon(resuelto) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
  LABS.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  escribir(dir, INV, renglon(['uno.js', 'dos.js', 'tres.js']));
  commit(dir, 'base');
  git(dir, 'checkout', '-q', '-b', 'pedido');
  escribir(dir, INV, renglon(['uno.js', 'del-pedido.js', 'dos.js', 'tres.js']));
  const c = commit(dir, 'el pedido suma una regla');
  const anterior = constancia([{ path: INV, blob: blob(dir, c, INV) }]);
  git(dir, 'checkout', '-q', 'main');
  escribir(dir, INV, renglon(['uno.js', 'dos.js', 'de-main.js', 'tres.js']));
  commit(dir, 'main suma otra en el mismo renglón');
  git(dir, 'checkout', '-q', 'pedido');
  spawnSync('git', ['-C', dir, 'merge', '-q', '--no-edit', 'main'], { env: ENV });
  escribir(dir, INV, renglon(resuelto));
  commit(dir, 'merge resuelto');
  return { dir, anterior, entrada: { path: INV, blob: blob(dir, 'HEAD', INV) } };
}

// 🔴 Falla con: el dueño que tiene que volver a firmar porque main sumó otra regla en el mismo renglón del inventario.
test('RefreshAfterMain_MismoRenglonOtraRegla_EsRefirma (T-1235)', () => {
  const { dir, anterior, entrada } = mismoRenglon(['uno.js', 'del-pedido.js', 'dos.js', 'de-main.js', 'tres.js']);
  const r = clasificar(dir, { entries: [entrada], approvals: [anterior] });
  assert.strictEqual(r.clase, 'refresh-after-main', r.motivo);
  assert.strictEqual(r.refirma_de, anterior.hash);
});

// 🔴 Falla con: una resolución del choque que no es lo firmado más lo de main y pasa por la mezcla fina.
test('RefreshAfterMain_MismoRenglonResueltoDistinto_EsControl (T-1235)', () => {
  // la resolución pierde la regla de main
  const sinMain = mismoRenglon(['uno.js', 'del-pedido.js', 'dos.js', 'tres.js']);
  assert.strictEqual(clasificar(sinMain.dir, { entries: [sinMain.entrada], approvals: [sinMain.anterior] }).clase, 'control-change');
  // la resolución saca otra regla que ninguno de los dos sacó
  const afloja = mismoRenglon(['uno.js', 'del-pedido.js', 'de-main.js', 'tres.js']);
  assert.strictEqual(clasificar(afloja.dir, { entries: [afloja.entrada], approvals: [afloja.anterior] }).clase, 'control-change');
});

/**
 * Un caso del inventario armado a mano: `base`, lo que firmó el dueño, lo que trajo main y la punta resuelta, como
 * textos. Devuelve lo que dice el clasificador.
 */
function inventarioACaso(archivo, base, firmado, deMain, punta) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
  LABS.push(dir);
  git(dir, 'init', '-q', '-b', 'main');
  escribir(dir, archivo, base);
  commit(dir, 'base');
  git(dir, 'checkout', '-q', '-b', 'pedido');
  escribir(dir, archivo, firmado);
  const c = commit(dir, 'el cambio propio');
  const anterior = constancia([{ path: archivo, blob: blob(dir, c, archivo) }]);
  git(dir, 'checkout', '-q', 'main');
  escribir(dir, archivo, deMain);
  commit(dir, 'main avanza');
  git(dir, 'checkout', '-q', 'pedido');
  spawnSync('git', ['-C', dir, 'merge', '-q', '--no-edit', 'main'], { env: ENV });
  escribir(dir, archivo, punta);
  commit(dir, 'merge resuelto');
  return clasificar(dir, { entries: [{ path: archivo, blob: blob(dir, 'HEAD', archivo) }], approvals: [anterior] });
}

// dos reglas sumadas en el mismo lugar del renglón no chocan por estructura: quedan las dos
test('RefreshAfterMain_MismoLugarDelRenglon_EsRefirma (T-1235)', () => {
  const r = inventarioACaso(INV, renglon(['uno.js', 'dos.js']), renglon(['uno.js', 'del-pedido.js', 'dos.js']),
    renglon(['uno.js', 'de-main.js', 'dos.js']), renglon(['uno.js', 'del-pedido.js', 'de-main.js', 'dos.js']));
  assert.strictEqual(r.clase, 'refresh-after-main', r.motivo);
});

// 🔴 Falla con: una regla que el pedido cambió y main también, mezclada campo por campo en algo que nadie firmó.
test('RefreshAfterMain_MismaReglaDeLosDosLados_EsControl (T-1235)', () => {
  const inv = (regla) => `{\n  "controls": [\n    { "name": "a", "rules": [{ "path": "uno.js" }, ${regla}] }\n  ]\n}\n`;
  const r = inventarioACaso(INV, inv('{ "path": "x.js", "optional": false, "sign_on_change": true }'),
    inv('{ "path": "y.js", "optional": false, "sign_on_change": true }'),
    inv('{ "path": "x.js", "optional": false, "sign_on_change": false }'),
    inv('{ "path": "y.js", "optional": false, "sign_on_change": false }'));
  assert.strictEqual(r.clase, 'control-change');
  // con una coma dentro del texto de la regla, igual
  const conComa = inventarioACaso(INV, inv('{ "path": "src/{a,b,c}/**" }'), inv('{ "path": "src/{*,b,c}/**" }'),
    inv('{ "path": "src/{a,b,c,d}/../**" }'), inv('{ "path": "src/{*,b,c,d}/../**" }'));
  assert.strictEqual(conComa.clase, 'control-change');
});

// 🔴 Falla con: la comparación por estructura usada fuera del inventario, o con un cambio firmado que no es de reglas.
test('RefreshAfterMain_FueraDelInventarioOFueraDeLasReglas_EsControl (T-1235)', () => {
  // un .js firmado: dos cambios en el mismo renglón separados por una coma
  const js = (cmd, verify) => `const r = run(${cmd}, [a, b], { verify: ${verify} });\n`;
  const r = inventarioACaso('scripts/hooks/control.js', js('cmd', 'true'), js('other', 'true'), js('cmd', 'false'), js('other', 'false'));
  assert.strictEqual(r.clase, 'control-change');
  // en el inventario, lo firmado cambia también otra cosa que no es una regla
  const otro = (nombre, reglas) => `{\n  "controls": [\n    { "name": "a", "script": "${nombre}", "rules": [${reglas.map((x) => `{ "path": "${x}" }`).join(', ')}] }\n  ]\n}\n`;
  const r2 = inventarioACaso(INV, otro('a.js', ['uno.js', 'dos.js']), otro('b.js', ['uno.js', 'del-pedido.js', 'dos.js']),
    otro('a.js', ['uno.js', 'dos.js', 'de-main.js']), otro('b.js', ['uno.js', 'del-pedido.js', 'dos.js', 'de-main.js']));
  assert.strictEqual(r2.clase, 'control-change');
  // la punta suma algo que no está ni en lo firmado ni en main
  const r3 = inventarioACaso(INV, renglon(['uno.js', 'dos.js', 'tres.js']), renglon(['uno.js', 'del-pedido.js', 'dos.js', 'tres.js']),
    renglon(['uno.js', 'dos.js', 'de-main.js', 'tres.js']), renglon(['uno.js', 'del-pedido.js', 'dos.js', 'de-main.js', 'tres.js', 'colado.js']));
  assert.strictEqual(r3.clase, 'control-change');
  // una regla repetida en un control: sacar una copia no es sacar la regla
  const r4 = inventarioACaso(INV, renglon(['r.js', 'r.js']), renglon(['r.js']), renglon(['r.js', 's.js']), renglon(['s.js']));
  assert.strictEqual(r4.clase, 'control-change');
});

/**
 * T-1528: la lista de exportados de un módulo, entera en un renglón. El pedido suma un nombre y el dueño lo firma; `main`
 * suma otro al MISMO renglón; la sesión resuelve el choque conservando los dos.
 */
const MOD = 'scripts/hooks/control.js';
const modulo = (cuerpo, nombres) => `'use strict';\n${cuerpo.join('\n')}\n\nmodule.exports = { ${nombres.join(', ')} };\n`;
const CUERPO = ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;', 'const f = 6;'];
const DEL_PEDIDO = [...CUERPO, 'const delPedido = 7;'];
const DE_MAIN = ['const deMain = 0;', ...CUERPO];
const JUNTOS = ['const deMain = 0;', ...CUERPO, 'const delPedido = 7;'];
const exportadosACaso = (punta, o = {}) => inventarioACaso(o.archivo || MOD, o.base || modulo(CUERPO, ['a', 'b']), o.firmado || modulo(DEL_PEDIDO, ['a', 'delPedido', 'b']),
  o.deMain || modulo(DE_MAIN, ['a', 'b', 'deMain']), punta);

// 🔴 Falla con: el dueño que tiene que firmar entero otra vez porque main sumó otro nombre a la lista de exportados.
test('RefreshAfterMain_ListaDeExportadosDeLosDosLados_EsRefirma (T-1528)', () => {
  const r = exportadosACaso(modulo(JUNTOS, ['a', 'delPedido', 'b', 'deMain']));
  assert.strictEqual(r.clase, 'refresh-after-main', r.motivo);
  // el orden de los nombres no cuenta
  assert.strictEqual(exportadosACaso(modulo(JUNTOS, ['deMain', 'a', 'b', 'delPedido'])).clase, 'refresh-after-main');
  // lo firmado saca un nombre que main conserva: la punta no lo trae
  const saca = exportadosACaso(modulo(JUNTOS, ['delPedido', 'b', 'deMain']), { firmado: modulo(DEL_PEDIDO, ['delPedido', 'b']) });
  assert.strictEqual(saca.clase, 'refresh-after-main', saca.motivo);
});

// 🔴 Falla con: una resolución del choque que no es lo firmado más lo de main y pasa por la mezcla de la lista.
test('RefreshAfterMain_ListaDeExportadosResueltaDistinto_EsControl (T-1528)', () => {
  const control = (punta, o) => assert.strictEqual(exportadosACaso(punta, o).clase, 'control-change');
  // pierde el nombre de main, pierde el del pedido, suma uno que nadie sumó, saca uno que nadie sacó
  control(modulo(JUNTOS, ['a', 'delPedido', 'b']));
  control(modulo(JUNTOS, ['a', 'b', 'deMain']));
  control(modulo(JUNTOS, ['a', 'delPedido', 'b', 'deMain', 'colado']));
  control(modulo(JUNTOS, ['delPedido', 'b', 'deMain']));
  // los nombres cuadran y el resto del archivo no es lo que da traer main sobre lo firmado
  control(modulo(JUNTOS, ['a', 'delPedido', 'b', 'deMain']).replace('const c = 3;', 'const c = 30;'));
  control(modulo([...JUNTOS, 'const colado = 8;'], ['a', 'delPedido', 'b', 'deMain']));
  // un nombre con valor, un nombre repetido o dos listas no son la forma que se mezcla sola
  control(modulo(JUNTOS, ['a', 'delPedido', 'b', 'deMain']).replace('{ a,', '{ a: deMain,'));
  control(modulo(JUNTOS, ['a', 'delPedido', 'b', 'deMain', 'a']));
  control(`${modulo(JUNTOS, ['a', 'delPedido', 'b', 'deMain'])}module.exports = { a };\n`);
  // el resto también choca: lo firmado y main cambian el mismo renglón del cuerpo
  control(modulo(['const a = 10;', ...JUNTOS.slice(2)], ['a', 'delPedido', 'b', 'deMain']), {
    firmado: modulo(['const a = 10;', ...CUERPO.slice(1), 'const delPedido = 7;'], ['a', 'delPedido', 'b']),
    deMain: modulo(['const deMain = 0;', 'const a = 11;', ...CUERPO.slice(1)], ['a', 'b', 'deMain']) });
});
