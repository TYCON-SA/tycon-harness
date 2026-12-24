#!/usr/bin/env node
'use strict';
// private-inventory.test.js — al commitear en el público, el inventario de los controles se compara con el pre-commit del
// repo privado (scripts/lib/private-inventory.js, regla 4 de scripts/ci/check-staged-ci-rules.js).
// stable-data: los commits de la prueba fijan sus fechas y apagan el mantenimiento.
//
// Lo que no se puede perder:
//   · un control del inventario que el pre-commit propio del privado no corre se nombra, el mismo día;
//   · el pre-commit del privado sale de su `origin/main` y de su lista de copias propias, no del disco;
//   · sin clon declarado no dice nada; un clon declarado que no se lee es «no pude mirar», nunca «cuadra»;
//   · en el privado (sin inventario en el índice) no aplica;
//   · en el commit avisa y no frena, y sólo corre si el commit toca el inventario o el pre-commit;
//   · dentro del hook (con GIT_DIR y GIT_INDEX_FILE del público) igual lee el clon privado;
//   · no deja nada en las ramas ni en el índice de ninguno de los dos repos;
//   · una comparación cortada (por su tope o por una señal) frena el commit: no se sabe si miró algo (fila 268);
//   · check-inventory lee el árbol de una vez: sus llamadas a git no crecen con los controles (fila 269).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const PI = require(path.join(RAIZ, 'scripts', 'lib', 'private-inventory.js'));
const FRENO = path.join(RAIZ, 'scripts', 'ci', 'check-staged-ci-rules.js');
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.com', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.com',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
};
delete ENV.GIT_DIR; delete ENV.GIT_INDEX_FILE; delete ENV.GIT_WORK_TREE;

function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { env: ENV, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const LABS = [];
test.after(() => { for (const d of LABS) fs.rmSync(d, { recursive: true, force: true }); });
function tmpdir(prefix) { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); LABS.push(d); return d; }
function put(dir, rel, text) {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
}

const HOOK_CON = '#!/usr/bin/env bash\nnode "$REPO_ROOT/scripts/ci/toy.js"\n';
const HOOK_SIN = '#!/usr/bin/env bash\necho nada\n';
const INVENTARIO = JSON.stringify({
  hook: '.githooks/pre-commit-checks',
  passes: [{ name: 'pre-commit', mode: 'index', cmd: ['bash', '.githooks/pre-commit-checks'] }],
  controls: [{ name: 'toy', script: 'scripts/ci/toy.js', rules: [] }],
  content: [], workflows: [], approvals: [],
}, null, 2);

/** El público de juguete: el guion real de la comparación, un inventario con un control y su pre-commit que lo llama. */
function publico() {
  const d = tmpdir('pinv-pub-');
  git(d, 'init', '-q', '-b', 'main');
  put(d, 'scripts/ci/run-base-controls.sh', fs.readFileSync(path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh'), 'utf8'));
  put(d, 'scripts/ci/toy.js', "'use strict';\nprocess.exit(0);\n");
  put(d, '.githooks/pre-commit-checks', HOOK_CON);
  put(d, PI.INVENTORY, INVENTARIO);
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'base');
  return d;
}
/** El privado de juguete: su pre-commit propio declarado en `own`, en `origin/main` (y otro distinto en el disco). */
function privado(hook, { propio = true } = {}) {
  const origen = tmpdir('pinv-origen-');
  git(origen, 'init', '-q', '-b', 'main');
  put(origen, '.githooks/pre-commit-checks', hook);
  put(origen, '.tycon/internal-forms.json', JSON.stringify({ layout: 'thin', own: propio ? { '.githooks/pre-commit-checks': 'el suyo' } : {}, mirror: {} }));
  git(origen, 'add', '-A');
  git(origen, 'commit', '-q', '-m', 'privado');
  const d = path.join(tmpdir('pinv-priv-'), 'clon');
  const r = spawnSync('git', ['clone', '-q', origen, d], { env: ENV, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return d;
}
/** Una casa del arnés que declara el clon privado (o no declara nada). */
function casa(clon) {
  const d = tmpdir('pinv-casa-');
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify(clon === undefined ? {} : { paths: { maintainers: clon } }));
  return { ...ENV, TYCON_HOME: d };
}

test('PrivateInventory_Toca — corre sólo si el commit toca el inventario o el pre-commit', () => {
  assert.strictEqual(PI.toca(['scripts/ci/controls-from-base.json']), true);
  assert.strictEqual(PI.toca(['guides/x.md', '.githooks/pre-commit-checks']), true);
  assert.strictEqual(PI.toca(['scripts/ci/toy.js', '.githooks/pre-commit']), false);
});

test('PrivateInventory_PrivateRunsTheControl_Cuadra — el privado corre el control: cuadra, y no deja ramas ni índice tocados', () => {
  const pub = publico();
  const clon = privado(HOOK_CON);
  const antes = { ramas: git(pub, 'for-each-ref'), indice: git(pub, 'ls-files', '-s'), privado: git(clon, 'status', '--porcelain') };
  const r = PI.comparar({ repo: pub, privado: clon });
  assert.strictEqual(r.estado, 'cuadra', JSON.stringify(r));
  assert.strictEqual(r.fecha, '2026-01-01');
  assert.strictEqual(PI.aviso(r), null);
  assert.deepStrictEqual({ ramas: git(pub, 'for-each-ref'), indice: git(pub, 'ls-files', '-s'), privado: git(clon, 'status', '--porcelain') }, antes);
});

test('PrivateInventory_PrivateLacksTheControl_Named — un control que el privado no corre se nombra, con qué hacer', () => {
  const pub = publico();
  const clon = privado(HOOK_SIN);
  const r = PI.comparar({ repo: pub, privado: clon });
  assert.strictEqual(r.estado, 'no-cuadra', JSON.stringify(r));
  assert.ok(r.problemas.some((p) => p.includes('scripts/ci/toy.js')), r.problemas.join('\n'));
  const msg = PI.aviso(r);
  assert.match(msg, /no cuadra con el pre-commit del privado \(origin\/main del 2026-01-01\)/);
  assert.match(msg, /scripts\/ci\/toy\.js/);
  assert.match(msg, /pedido al privado/);
});

test('PrivateInventory_ReadsOriginMain_NotTheDisk — el pre-commit del privado sale de origin/main, no del disco', () => {
  const pub = publico();
  const clon = privado(HOOK_SIN);
  put(clon, '.githooks/pre-commit-checks', HOOK_CON);
  assert.strictEqual(PI.comparar({ repo: pub, privado: clon }).estado, 'no-cuadra');
});

test('PrivateInventory_NotOwn_UsesPublicHook — si el privado no declara su pre-commit como propio, vale el del público', () => {
  const pub = publico();
  const clon = privado(HOOK_SIN, { propio: false });
  assert.strictEqual(PI.comparar({ repo: pub, privado: clon }).estado, 'cuadra');
});

test('PrivateInventory_StagedInventory_IsWhatCounts — cuenta el inventario del índice, no el del último commit', () => {
  const pub = publico();
  const clon = privado(HOOK_CON);
  const inv = JSON.parse(INVENTARIO);
  inv.controls.push({ name: 'nuevo', script: 'scripts/ci/nuevo.js', rules: [] });
  put(pub, PI.INVENTORY, JSON.stringify(inv, null, 2));
  put(pub, 'scripts/ci/nuevo.js', "'use strict';\n");
  put(pub, '.githooks/pre-commit-checks', `${HOOK_CON}node "$REPO_ROOT/scripts/ci/nuevo.js"\n`);
  git(pub, 'add', '-A');
  const r = PI.comparar({ repo: pub, privado: clon });
  assert.strictEqual(r.estado, 'no-cuadra', JSON.stringify(r));
  assert.ok(r.problemas.some((p) => p.includes('scripts/ci/nuevo.js')), r.problemas.join('\n'));
});

test('PrivateInventory_MachineDeclaration — sin clon declarado no dice nada; uno que no está es «no pude mirar»', () => {
  const pub = publico();
  const sin = PI.comparar({ repo: pub, env: casa(undefined) });
  assert.strictEqual(sin.estado, 'sin-clon');
  assert.strictEqual(PI.aviso(sin), null);
  const roto = PI.comparar({ repo: pub, env: casa(path.join(os.tmpdir(), 'no-esta-este-clon-privado')) });
  assert.strictEqual(roto.estado, 'no-pude', JSON.stringify(roto));
  assert.match(PI.aviso(roto), /no pude mirar/);
  const declarado = PI.comparar({ repo: pub, env: casa(privado(HOOK_SIN)) });
  assert.strictEqual(declarado.estado, 'no-cuadra', JSON.stringify(declarado));
});

test('PrivateInventory_MissingRef_NotRunNeverGreen — una ref que el clon no tiene es «no pude mirar»', () => {
  const r = PI.comparar({ repo: publico(), privado: privado(HOOK_CON), ref: 'origin/no-existe' });
  assert.strictEqual(r.estado, 'no-pude');
  assert.match(r.motivo, /origin\/no-existe no está en el clon privado/);
});

test('PrivateInventory_InThePrivateRepo_NotApplicable — en un repo sin inventario en el índice no aplica', () => {
  const clon = privado(HOOK_SIN);
  assert.strictEqual(PI.comparar({ repo: clon, privado: clon }).estado, 'no-aplica');
});

test('PrivateInventory_PreCommit_WarnsAndPasses — en el commit avisa y no frena; sin tocar el inventario, ni corre', () => {
  const pub = publico();
  const env = casa(privado(HOOK_SIN));
  put(pub, 'guides/una.md', 'texto\n');
  git(pub, 'add', '-A');
  let r = spawnSync(process.execPath, [FRENO, '--repo', pub], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /inventario/);
  put(pub, '.githooks/pre-commit-checks', `${HOOK_CON}# otra línea\n`);
  git(pub, 'add', '-A');
  r = spawnSync(process.execPath, [FRENO, '--repo', pub], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(`${r.stdout}${r.stderr}`, /no cuadra con el pre-commit del privado[\s\S]*scripts\/ci\/toy\.js/);
});

test('PrivateInventory_InsideAHook_ReadsThePrivateClone — con las variables que git exporta al hook, igual lee el privado', () => {
  const pub = publico();
  const env = { ...casa(privado(HOOK_SIN)), GIT_DIR: path.join(pub, '.git'), GIT_INDEX_FILE: path.join(pub, '.git', 'index') };
  put(pub, '.githooks/pre-commit-checks', `${HOOK_CON}# otra línea\n`);
  git(pub, 'add', '-A');
  const r = spawnSync(process.execPath, [FRENO, '--repo', pub], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(`${r.stdout}${r.stderr}`, /no cuadra con el pre-commit del privado[\s\S]*scripts\/ci\/toy\.js/);
});

// Fila 268 (25/11): la comparación se colgó unos 6 minutos en un commit; la cortaron y el commit salió con 0. Un corte, por
// el tope propio o por una señal desde afuera, no es «no pude mirar» (que avisa): no se sabe si miró, y frena.
function publicoQueCuelga(cuerpo) {
  const pub = publico();
  put(pub, 'scripts/ci/run-base-controls.sh', `#!/usr/bin/env bash\n${cuerpo}\n`);
  put(pub, '.githooks/pre-commit-checks', `${HOOK_CON}# otra línea\n`);
  git(pub, 'add', '-A');
  return pub;
}

test('T1 @fila-268 PrivateInventory_Timeout_IsCutNeverGreen — al pasarse de su tope, la comparación sale «cortada» y lo dice', () => {
  const pub = publicoQueCuelga('exec sleep 30');
  const t = Date.now();
  const r = PI.comparar({ repo: pub, privado: privado(HOOK_CON), env: { ...ENV, TYCON_PRIVATE_INVENTORY_TIMEOUT_MS: '1000' } });
  assert.ok(Date.now() - t < 20000, `el tope no cortó: ${Date.now() - t} ms`);
  assert.strictEqual(r.estado, 'cortado', JSON.stringify(r));
  assert.match(PI.aviso(r), /cortada[\s\S]*no sé si miró algo/);
});

test('T2 @fila-268 PrivateInventory_CutFromOutside_BlocksTheCommit — cortada por una señal o por su tope, el commit no pasa', () => {
  const env = casa(privado(HOOK_CON));
  for (const [cuerpo, extra] of [['kill -TERM $$', {}], ['exec sleep 30', { TYCON_PRIVATE_INVENTORY_TIMEOUT_MS: '1000' }]]) {
    const pub = publicoQueCuelga(cuerpo);
    const r = spawnSync(process.execPath, [FRENO, '--repo', pub], { env: { ...env, ...extra }, encoding: 'utf8' });
    assert.strictEqual(r.status, 2, `${cuerpo}: ${r.stdout}${r.stderr}`);
    assert.match(`${r.stdout}${r.stderr}`, /cortada[\s\S]*No medido no es verde/, cuerpo);
  }
});

// En Windows un bash de Git que cortó una señal no trae `signal`: sale con el número corrido 8 bits. Se simula ahí el
// lanzamiento de check-inventory; los git corren de verdad.
// 🔴 rojo: leer ese código como una salida propia: la comparación dice «no pude mirar» y el commit pasa.
test('T2b T-1958 PrivateInventory_SignalOfGitBashOnWindows_IsCut — la señal corrida 8 bits es un corte, y otro código no', () => {
  const cp = require('child_process');
  const real = cp.spawnSync;
  const plataforma = Object.getOwnPropertyDescriptor(process, 'platform');
  const ruta = require.resolve(path.join(RAIZ, 'scripts', 'lib', 'private-inventory.js'));
  const deSiempre = require.cache[ruta];
  const pub = publicoQueCuelga('exit 0');
  const priv = privado(HOOK_CON);
  let status = null;
  cp.spawnSync = (cmd, args, opts) => (cmd === 'bash' ? { status, signal: null, stdout: '', stderr: '' } : real(cmd, args, opts));
  try {
    delete require.cache[ruta];
    const inventario = require(ruta);
    const estado = (codigo, en) => {
      status = codigo;
      Object.defineProperty(process, 'platform', { ...plataforma, value: en });
      try { return inventario.comparar({ repo: pub, privado: priv, env: ENV }); } finally { Object.defineProperty(process, 'platform', plataforma); }
    };
    for (const n of [1, 9, 15, 64]) {
      const r = estado(n * 256, 'win32');
      assert.strictEqual(r.estado, 'cortado', `${n * 256}: ${JSON.stringify(r)}`);
      assert.match(r.motivo, new RegExp(`por una señal \\(señal ${n}\\)`));
    }
    // un código propio, uno de Windows (0xC0000005) y uno corrido que no es de ninguna señal no son un corte
    for (const codigo of [2, 255, 257, 65 * 256, 3221225477]) assert.strictEqual(estado(codigo, 'win32').estado, 'no-pude', String(codigo));
    assert.strictEqual(estado(0, 'win32').estado, 'cuadra');
    assert.strictEqual(estado(2304, 'linux').estado, 'no-pude', 'fuera de Windows la señal llega en `signal`');
  } finally {
    cp.spawnSync = real;
    require.cache[ruta] = deSiempre;
  }
});

// Fila 269 (25/11): check-inventory preguntaba a git por cada archivo (más de mil procesos por corrida, 20 s en reposo y
// minutos con la máquina cargada). Con la versión fija lee el árbol de una vez: con 1 control o con 60, las mismas llamadas.
test('T3 @fila-269 CheckInventory_ReadsTheTreeOnce — las llamadas a git no crecen con la cantidad de controles', () => {
  const bin = tmpdir('pinv-gitbin-');
  const log = path.join(bin, 'llamadas.log');
  const real = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  put(bin, 'git', `#!/usr/bin/env bash\necho x >> '${log}'\nexec '${real}' "$@"\n`);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  const llamadas = (n) => {
    const d = tmpdir('pinv-n-');
    git(d, 'init', '-q', '-b', 'main');
    put(d, 'scripts/ci/run-base-controls.sh', fs.readFileSync(path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh'), 'utf8'));
    const controles = [];
    let hook = '#!/usr/bin/env bash\n';
    for (let i = 0; i < n; i++) {
      put(d, `scripts/ci/toy${i}.js`, "'use strict';\nprocess.exit(0);\n");
      controles.push({ name: `toy${i}`, script: `scripts/ci/toy${i}.js`, rules: [] });
      hook += `node "$REPO_ROOT/scripts/ci/toy${i}.js"\n`;
    }
    put(d, '.githooks/pre-commit-checks', hook);
    put(d, PI.INVENTORY, JSON.stringify({ ...JSON.parse(INVENTARIO), controls: controles }, null, 2));
    git(d, 'add', '-A');
    git(d, 'commit', '-q', '-m', 'base');
    fs.writeFileSync(log, '');
    const r = spawnSync('bash', [path.join(d, 'scripts/ci/run-base-controls.sh'), 'check-inventory', '--root', d, '--ref', git(d, 'rev-parse', 'HEAD')],
      { env: { ...ENV, PATH: `${bin}:${ENV.PATH}` }, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
    return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length;
  };
  const uno = llamadas(1);
  const sesenta = llamadas(60);
  assert.ok(sesenta <= uno + 2, `con 60 controles hizo ${sesenta} llamadas a git y con 1, ${uno}: pregunta por cada archivo`);
});

// T-1585 (17/12): la comparación le daba el tope sólo a check-inventory; sus git corrían sin tope y uno se colgó 22 min en
// un commit. Ahora cada git recibe lo que queda del tope: con un git que no termina en cualquiera de sus pasos, la
// comparación sale «cortada» y nombra el paso. Se cuelga sólo el paso pedido (un proceso que no termina nunca, en lugar de
// ese git) y los demás corren de verdad. El proceso colgado se corta por el tope que le dio la comparación, achicado
// para no esperarlo entero: sin tope, la prueba falla ahí mismo. No hay una carrera contra el reloj (T-1652): con un
// tope medido al principio, la máquina cargada cortaba en un git de antes, o el git colgado terminaba antes que el tope.
const PASOS_GIT = ['cat-file -e', 'rev-parse', 'log', 'show', 'write-tree', 'read-tree', 'ls-tree', 'cat-file blob', 'hash-object', 'update-index', 'commit-tree'];
// El tope de la comparación en la prueba: menos que el tope propio de la función única de git (2 minutos), para que un git
// que no recibe lo que queda del tope de la comparación, y corre con el de la función, se vea acá.
const TOPE_DE_LA_PRUEBA_MS = 100000;

/**
 * Corre `fn` con un git que se cuelga en `cual.paso`. La comparación lanza git por la función única de git, que pide
 * `spawnSync` de child_process en cada llamada: se cambia mientras corre `fn`, no al cargar el módulo. Cada git que pasa
 * se anota en `cual.vistos`, y el que corre sin el tope de la comparación, en `cual.sinTope`: anotado y no tirado, porque
 * la función única ataja lo que tira el lanzador y lo devuelve como un git que no corrió.
 */
function conGitQueCuelga(cual, fn) {
  const cp = require('child_process');
  const real = cp.spawnSync;
  cp.spawnSync = (cmd, args, opts) => {
    if (cmd !== 'git') return real(cmd, args, opts);
    let i = 0;
    while (args[i] === '-C' || args[i] === '-c') i += 2;
    const paso = args[i] === 'cat-file' ? `cat-file ${args[i + 1]}` : args[i];
    cual.vistos += 1;
    const tope = opts && opts.timeout;
    if (!(tope > 0 && tope <= TOPE_DE_LA_PRUEBA_MS)) cual.sinTope.push(`git ${paso} (${tope})`);
    if (paso !== cual.paso) return real(cmd, args, opts);
    cual.veces += 1;
    return real(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { ...opts, timeout: Math.min(tope > 0 ? tope : 50, 50) });
  };
  try {
    return fn();
  } finally {
    cp.spawnSync = real;
  }
}

test('T4 T-1585 PrivateInventory_EveryGitHasTheCap — un git colgado en cualquier paso sale «cortado», nunca espera sin fin', () => {
  const pub = publico();
  put(pub, '.githooks/pre-commit-checks', `${HOOK_CON}# otra línea\n`);
  git(pub, 'add', '-A');
  const priv = privado(HOOK_CON);
  const env = { ...ENV, TYCON_PRIVATE_INVENTORY_TIMEOUT_MS: String(TOPE_DE_LA_PRUEBA_MS) };
  const cual = { paso: null, veces: 0, vistos: 0, sinTope: [] };
  const entera = conGitQueCuelga(cual, () => PI.comparar({ repo: pub, privado: priv, env }));
  assert.strictEqual(entera.estado, 'cuadra', `sin colgar ninguno, la comparación anda: ${JSON.stringify(entera)}`);
  assert.ok(cual.vistos >= PASOS_GIT.length, `la prueba vio ${cual.vistos} git: ya no pasan por donde se cuelgan`);
  assert.deepStrictEqual(cual.sinTope, [], 'cada git corre con lo que queda del tope de la comparación');
  for (const paso of PASOS_GIT) {
    Object.assign(cual, { paso, veces: 0 });
    const r = conGitQueCuelga(cual, () => PI.comparar({ repo: pub, privado: priv, env }));
    assert.deepStrictEqual(cual.sinTope, [], `${paso}: cada git corre con lo que queda del tope de la comparación`);
    assert.strictEqual(cual.veces, 1, `${paso}: la comparación no llegó a ese paso, o siguió después del corte`);
    assert.strictEqual(r.estado, 'cortado', `${paso}: ${JSON.stringify(r)}`);
    assert.match(r.motivo, new RegExp(`git ${paso.split(' ')[0]} cortado`), paso);
  }
});
