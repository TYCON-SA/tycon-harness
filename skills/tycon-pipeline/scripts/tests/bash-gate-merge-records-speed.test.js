'use strict';
/**
 * bash-gate-merge-records-speed.test.js — el freno de escrituras mira las constancias que trae un merge con un git por ref,
 * no con dos por cada constancia (T-1560).
 *
 * QUÉ CUIDA: `git merge origin/main` en una copia del arnés tardaba 27 a 60 s esperando a git: por cada constancia que
 * traía, el freno preguntaba su objeto en la rama que entra y en la principal del remoto, y main trae cientos. Cerca del
 * reloj de 50 s del freno, con la máquina cargada, el merge frenaba por tiempo. La decisión no cambia: lo que la rama
 * principal ya tiene igual pasa, y lo que trae otra rama sin pasar por main frena.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-gate-merge-records-speed.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const R = require(path.join(__dirname, '..', 'lib', 'bash-gate-records.js'));

const CONSTANCIAS = 40;

/** Un remoto con `n` constancias en main, y una copia que lo bajó con `git fetch` y quedó atrás. */
function lab(t, n = CONSTANCIAS) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'merge-constancias-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const fecha = '2026-01-01T00:00:00Z';
  const env = { ...process.env, GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid', GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha };
  const git = (dir, ...a) => cp.execFileSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...a], { stdio: ['ignore', 'pipe', 'ignore'], env, encoding: 'utf8' });
  const remoto = path.join(raiz, 'remoto');
  const copia = path.join(raiz, 'copia');
  git(raiz, 'init', '-q', '-b', 'main', remoto);
  fs.writeFileSync(path.join(remoto, 'a.txt'), 'a\n');
  git(remoto, 'add', '.');
  git(remoto, 'commit', '-q', '-m', 'uno');
  git(raiz, 'clone', '-q', remoto, copia);
  // main avanza con las constancias de muchos pedidos (una con un nombre raro, que git escribe entre comillas)
  fs.mkdirSync(path.join(remoto, '.github', 'control-changes'), { recursive: true });
  for (let i = 0; i < n; i++) fs.writeFileSync(path.join(remoto, '.github', 'control-changes', `c${i}.json`), `{"n":${i}}\n`);
  fs.writeFileSync(path.join(remoto, '.github', 'control-changes', 'con espacio ñ.json'), '{"n":"raro"}\n');
  git(remoto, 'add', '.');
  git(remoto, 'commit', '-q', '-m', 'constancias');
  git(copia, 'fetch', '-q', 'origin');
  return { remoto, copia, git };
}

function contarGit(fn) {
  const orig = cp.spawnSync;
  let n = 0;
  cp.spawnSync = function (cmd) { if (cmd === 'git') n++; return orig.apply(this, arguments); };
  try { return { r: fn(), n }; } finally { cp.spawnSync = orig; }
}

test('MergeDeMain_ConstanciasQueMainYaTiene_PasanConPocosGit', (t) => {
  const L = lab(t);
  const { r, n } = contarGit(() => R.constanciasTocadas('git merge --no-edit origin/main', L.copia));
  assert.deepStrictEqual(r, [], 'lo que main ya tiene igual pasa, también la del nombre raro');
  assert.ok(n < CONSTANCIAS, `${CONSTANCIAS} constancias se miran con pocos git, no con dos por cada una: ${n}`);
});

test('MergeDeOtraRama_LaConstanciaQueMainNoTiene_Frena', (t) => {
  const L = lab(t);
  // una rama local con una constancia propia, y otra igual a la de main pero con otro contenido
  L.git(L.copia, 'checkout', '-q', '-b', 'otra', 'origin/main');
  fs.writeFileSync(path.join(L.copia, '.github', 'control-changes', 'nueva.json'), '{"n":"nueva"}\n');
  fs.writeFileSync(path.join(L.copia, '.github', 'control-changes', 'c3.json'), '{"n":"cambiada"}\n');
  L.git(L.copia, 'add', '.');
  L.git(L.copia, 'commit', '-q', '-m', 'propias');
  L.git(L.copia, 'checkout', '-q', 'main');
  const r = R.constanciasTocadas('git merge --no-edit otra', L.copia);
  const frenan = (nombre) => r.some((x) => x.includes(`.github/control-changes/${nombre} desde otra`));
  assert.ok(frenan('nueva.json'), `la constancia que main no tiene frena: ${JSON.stringify(r)}`);
  assert.ok(frenan('c3.json'), 'la que main tiene con otro contenido también');
  assert.ok(!frenan('c4.json'), 'la que main tiene igual pasa');
});

test('ReadTreeDeUnaSubcarpeta_LasConstanciasQueTrae_Frenan', (t) => {
  // main tiene las mismas constancias en la raíz y en `sub/`: `read-tree origin/main:sub` las trae desde un árbol, que no
  // es la rama principal, y frenan como antes del arreglo (la lista de una ref con `:` no se arma de una vez)
  const L = lab(t);
  const sub = path.join(L.remoto, 'sub', '.github', 'control-changes');
  fs.mkdirSync(sub, { recursive: true });
  for (let i = 0; i < 3; i++) fs.copyFileSync(path.join(L.remoto, '.github', 'control-changes', `c${i}.json`), path.join(sub, `c${i}.json`));
  L.git(L.remoto, 'add', '.');
  L.git(L.remoto, 'commit', '-q', '-m', 'sub');
  L.git(L.copia, 'fetch', '-q', 'origin');
  const r = R.constanciasTocadas('git read-tree origin/main:sub', L.copia);
  for (let i = 0; i < 3; i++) assert.ok(r.some((x) => x.includes(`.github/control-changes/c${i}.json desde origin/main:sub`)), `c${i}.json frena: ${JSON.stringify(r)}`);
});

test('MasDeUnaTanda_DecidenIgualQueUnaPorUna', (t) => {
  // las rutas se piden de a 200: con 450 constancias, la que cambia en la segunda o la tercera tanda frena igual
  const L = lab(t, 450);
  const { r: deMain, n } = contarGit(() => R.constanciasTocadas('git merge --no-edit origin/main', L.copia));
  assert.deepStrictEqual(deMain, [], 'lo que main ya tiene igual pasa');
  assert.ok(n < 20, `450 constancias se miran con pocos git: ${n}`);
  L.git(L.copia, 'checkout', '-q', '-b', 'otra', 'origin/main');
  for (const nombre of ['c300.json', 'c449.json', 'nueva.json']) fs.writeFileSync(path.join(L.copia, '.github', 'control-changes', nombre), '{"n":"otra"}\n');
  L.git(L.copia, 'add', '.');
  L.git(L.copia, 'commit', '-q', '-m', 'propias');
  L.git(L.copia, 'checkout', '-q', 'main');
  const r = R.constanciasTocadas('git merge --no-edit otra', L.copia);
  const frenan = (nombre) => r.some((x) => x.includes(`.github/control-changes/${nombre} desde otra`));
  for (const nombre of ['c300.json', 'c449.json', 'nueva.json']) assert.ok(frenan(nombre), `${nombre} frena: ${JSON.stringify(r)}`);
  for (const nombre of ['c10.json', 'c250.json', 'c420.json']) assert.ok(!frenan(nombre), `${nombre}, igual a la de main, pasa`);
});

// ── Decisión 110: traer main o cambiar de rama en un repo de producto no mira las constancias (son del arnés) ──
// El repo se sabe por su remoto. Cada lectura corre en otro proceso: el criterio del arnés se carga una vez por proceso.
const HARNESS_URL = 'https://github.com/example-org/harness-lab';
const PRODUCT_URL = 'https://github.com/example-org/product-lab';
function readApart(command, cwd, casa) {
  const program = `process.stdout.write(JSON.stringify(require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'bash-gate-records.js'))}).constanciasTocadas(process.argv[1], process.argv[2])));`;
  const env = { ...casa.env, TYCON_GUIDES_DIR: path.join(__dirname, '..', '..', '..', '..'), TYCON_HARNESS_IDENTITIES: HARNESS_URL };
  const r = cp.spawnSync(process.execPath, ['-e', program, command, cwd], { encoding: 'utf8', env, windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

/** La copia del laboratorio con una rama local que trae una constancia propia, y su remoto con esa dirección. */
function labWithRemote(t, url) {
  const L = lab(t, 3);
  L.git(L.copia, 'merge', '-q', '--ff-only', 'origin/main');
  L.git(L.copia, 'checkout', '-q', '-b', 'otra');
  fs.writeFileSync(path.join(L.copia, '.github', 'control-changes', 'nueva.json'), '{"n":"nueva"}\n');
  L.git(L.copia, 'add', '.');
  L.git(L.copia, 'commit', '-q', '-m', 'propia');
  L.git(L.copia, 'checkout', '-q', 'main');
  L.git(L.copia, 'remote', 'set-url', 'origin', url);
  const casa = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js')).casaDePrueba('merge-constancias-producto');
  t.after(casa.limpiar);
  return { ...L, casa };
}

// 🔴 Falla con: seguir mirando las constancias de un producto, o dejar de mirarlas en el arnés.
test('TraerOtraRama_EnUnProducto_Pasa_EnElArnesFrena @decision-110', (t) => {
  const producto = labWithRemote(t, PRODUCT_URL);
  const arnes = labWithRemote(t, HARNESS_URL);
  // cambiar de rama mira las constancias sin commitear
  for (const L of [producto, arnes]) fs.writeFileSync(path.join(L.copia, '.github', 'control-changes', 'c1.json'), '{"n":"sin commitear"}\n');
  for (const cmd of ['git merge --no-edit otra', 'git pull --no-edit . otra', 'git switch otra', 'git checkout otra']) {
    assert.deepStrictEqual(readApart(cmd, producto.copia, producto.casa), [], `producto: ${cmd}`);
    const r = readApart(cmd, arnes.copia, arnes.casa);
    assert.ok(r.some((x) => x.includes('.github/control-changes/')), `arnés: ${cmd} → ${JSON.stringify(r)}`);
  }
  // lo que no dice en qué repo corre, o corre otros comandos, se mira como siempre aunque la sesión esté en el producto
  for (const cmd of [`git --git-dir=${path.join(arnes.copia, '.git')} merge --no-edit otra`, 'git -C "$X" merge --no-edit otra',
    'cd "$X" && git merge --no-edit otra', `git rebase -x 'cp nueva.json ${path.join(arnes.copia, '.github', 'control-changes', 'x.json')}' otra`]) {
    assert.ok(readApart(cmd, producto.copia, producto.casa).length, `se mira: ${cmd}`);
  }
});

// 🔴 Falla con: que la excepción del producto alcance también a escribir a mano una constancia.
test('ConstanciaAMano_EnUnProducto_SigueFrenando @decision-110', (t) => {
  const producto = labWithRemote(t, PRODUCT_URL);
  const r = readApart('echo x >> .github/control-changes/nueva.json', producto.copia, producto.casa);
  assert.ok(r.some((x) => x.includes('control-changes/nueva.json')), JSON.stringify(r));
});
