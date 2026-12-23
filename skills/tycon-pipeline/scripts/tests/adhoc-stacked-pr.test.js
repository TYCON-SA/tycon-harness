'use strict';
/**
 * adhoc-stacked-pr.test.js — traer a la rama de un camino corto otra rama con pedido abierto en el mismo repo es
 * integración, no trabajo propio (T-1285, decisión del dueño del 15/12): sus archivos no cuentan contra la lista ni el
 * tope. Sólo si la rama traída es la punta EXACTA de un pedido abierto; la plataforma se reemplaza en la prueba.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const procesos = require('child_process');
const { spawnSync } = procesos;

// cuenta los procesos de git que lanza la medida. Va antes de cargar adhoc-base.js, que se guarda `execFileSync` al cargarse
let lanzados = 0;
for (const k of ['execFileSync', 'spawnSync']) {
  const deVerdad = procesos[k];
  procesos[k] = (programa, ...resto) => { if (programa === 'git') lanzados += 1; return deVerdad(programa, ...resto); };
}

const SCRIPTS = path.join(__dirname, '..');
const base = () => require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));

const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.com', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.com',
  GIT_AUTHOR_DATE: '2026-12-15T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-15T12:00:00Z' };
function sh(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV }, windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const tmp = (t, pre) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
function escribir(d, r, c = 'x\n') {
  const f = path.join(d, r);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, c);
  return f;
}

/**
 * Un repo con `origin` desnudo y local: `main`, la rama de otro arreglo (`otro`, empujada, con `src/otro.js`) y la rama
 * del carril desde `main`. Devuelve la carpeta, la base del carril y la punta de `otro`.
 */
function escenario(t) {
  const raiz = tmp(t, 'apilado-');
  const origen = path.join(raiz, 'origen.git');
  const d = path.join(raiz, 'repo');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origen], { windowsHide: true });
  fs.mkdirSync(d);
  sh(d, 'init', '-q', '-b', 'main');
  escribir(d, 'src/a.js', 'a\n');
  escribir(d, 'src/compartido.js', 'c\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'base');
  sh(d, 'remote', 'add', 'origin', origen);
  sh(d, 'push', '-q', 'origin', 'main');
  const baseSha = sh(d, 'rev-parse', 'HEAD');
  sh(d, 'checkout', '-q', '-b', 'otro');
  escribir(d, 'src/otro.js', 'del otro arreglo\n');
  escribir(d, 'src/compartido.js', 'c del otro\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'el otro arreglo');
  sh(d, 'push', '-q', 'origin', 'otro');
  const punta = sh(d, 'rev-parse', 'HEAD');
  sh(d, 'checkout', '-q', '-b', 'carril', 'main');
  return { d, baseSha, punta };
}
const adhocDe = (d, baseSha) => ({ reason: 'arreglo apilado', allowedFiles: [path.join(d, 'src/a.js')], files: [],
  bases: { [d]: { sha: baseSha, traida: true } } });
const rutas = (m, d) => (m.porRepo[d].cambios || []).map((c) => c.ruta).sort();
const conPedido = (punta, pedido = 4242) => ({ sha, ramas }) => (sha === punta && ramas.includes('otro') ? { pedido, rama: 'otro', motivo: null } : { pedido: null, rama: null, motivo: 'sin pedido' });

test('@ficha-T-1285 Apilado_MergeCommiteadoDeRamaConPedido_NoCuenta', (t) => {
  const { d, baseSha, punta } = escenario(t);
  sh(d, 'merge', '-q', '--no-ff', '-m', 'traigo el otro arreglo', 'origin/otro');
  escribir(d, 'src/a.js', 'a del carril\n');
  const m = base().medirLoPropio(adhocDe(d, baseSha), { pedidoAbierto: conPedido(punta) });
  assert.deepStrictEqual(m.fallas, []);
  assert.deepStrictEqual(rutas(m, d), ['src/a.js'], 'lo del otro pedido no es del carril');
  // el informe de la medida dice qué se tomó como integración
  assert.deepStrictEqual(m.porRepo[d].integradas, [{ sha: punta, pedido: 4242, rama: 'otro' }]);
});

test('@ficha-T-1285 Apilado_PlataformaMuda_EsPropio', (t) => {
  const { d, baseSha } = escenario(t);
  sh(d, 'merge', '-q', '--no-ff', '-m', 'traigo el otro arreglo', 'origin/otro');
  const m = base().medirLoPropio(adhocDe(d, baseSha), { pedidoAbierto: () => ({ pedido: null, rama: null, motivo: 'la plataforma no contestó' }) });
  assert.deepStrictEqual(rutas(m, d), ['src/compartido.js', 'src/otro.js'], 'sin pedido abierto, es trabajo propio');
  assert.equal(m.porRepo[d].integradas, undefined);
});

test('@ficha-T-1285 Apilado_MergeEnCurso_NoCuenta', (t) => {
  const { d, baseSha, punta } = escenario(t);
  sh(d, 'merge', '-q', '--no-ff', '--no-commit', 'origin/otro');
  const m = base().medirLoPropio(adhocDe(d, baseSha), { pedidoAbierto: conPedido(punta) });
  assert.deepStrictEqual(rutas(m, d), [], 'el merge en curso de una rama con pedido abierto no es propio');
});

test('@ficha-T-1285 Apilado_PuntaQueNoEsLaDelPedido_Cuenta', (t) => {
  const { d, baseSha, punta } = escenario(t);
  // el pedido siguió: su punta ya no es la traída
  sh(d, 'merge', '-q', '--no-ff', '-m', 'traigo el otro arreglo', 'origin/otro');
  const m = base().medirLoPropio(adhocDe(d, baseSha), { pedidoAbierto: conPedido(`${punta.slice(0, 39)}${punta.endsWith('0') ? '1' : '0'}`) });
  assert.deepStrictEqual(rutas(m, d), ['src/compartido.js', 'src/otro.js']);
});

test('@ficha-T-1285 Apilado_LoCambiadoEncimaDeLoTraido_EsPropio', (t) => {
  const { d, baseSha, punta } = escenario(t);
  sh(d, 'merge', '-q', '--no-ff', '-m', 'traigo el otro arreglo', 'origin/otro');
  escribir(d, 'src/compartido.js', 'c del carril encima\n');
  const m = base().medirLoPropio(adhocDe(d, baseSha), { pedidoAbierto: conPedido(punta) });
  assert.deepStrictEqual(rutas(m, d), ['src/compartido.js'], 'el archivo traído y cambiado después cuenta');
});

test('@ficha-T-1285 Apilado_PreparadoDistintoYCarpetaRestaurada_EsPropio', (t) => {
  const { d, baseSha, punta } = escenario(t);
  sh(d, 'merge', '-q', '--no-ff', '-m', 'traigo el otro arreglo', 'origin/otro');
  // lo propio preparado, y la carpeta vuelta a la punta del pedido: lo preparado es lo que se commitea
  escribir(d, 'src/otro.js', 'propio, escondido\n');
  sh(d, 'add', 'src/otro.js');
  sh(d, 'restore', '--source=origin/otro', '--worktree', 'src/otro.js');
  const m = base().medirLoPropio(adhocDe(d, baseSha), { pedidoAbierto: conPedido(punta) });
  assert.deepStrictEqual(rutas(m, d), ['src/otro.js']);
  sh(d, 'commit', '-q', '-m', 'escondido');
  const m2 = base().medirLoPropio(adhocDe(d, baseSha), { pedidoAbierto: conPedido(punta) });
  assert.deepStrictEqual(rutas(m2, d), ['src/otro.js'], 'ya commiteado, sigue siendo propio');
});

test('@ficha-T-1285 Apilado_TraerLaPropiaDelRemoto_NoSacaNada', (t) => {
  const { d, baseSha } = escenario(t);
  // el pedido del propio carril ya tiene un commit en el remoto que la copia local no tiene
  sh(d, 'checkout', '-q', '-b', 'remota', 'carril');
  escribir(d, 'src/b.js', 'propio, ya empujado\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'propio empujado');
  sh(d, 'push', '-q', 'origin', 'remota:carril');
  sh(d, 'checkout', '-q', 'carril');
  sh(d, 'branch', '-q', '--set-upstream-to=origin/carril');
  escribir(d, 'src/a.js', 'a del carril\n');
  sh(d, 'commit', '-q', '-am', 'propio local');
  sh(d, 'merge', '-q', '--no-ff', '-m', 'traigo la mía', 'origin/carril');
  const todas = ({ ramas }) => ({ pedido: 4242, rama: ramas[0], motivo: null });
  const m = base().medirLoPropio(adhocDe(d, baseSha), { pedidoAbierto: todas });
  assert.deepStrictEqual(rutas(m, d), ['src/a.js', 'src/b.js'], 'lo del propio pedido sigue contando');
});

test('@ficha-T-1285 Apilado_RamaYaEnMain_NoPreguntaALaPlataforma', (t) => {
  const { d, baseSha } = escenario(t);
  sh(d, 'push', '-q', 'origin', 'otro:main');
  sh(d, 'fetch', '-q', 'origin');
  sh(d, 'merge', '-q', '--no-ff', '-m', 'traigo el otro arreglo', 'origin/otro');
  let preguntas = 0;
  base().medirLoPropio(adhocDe(d, baseSha), { pedidoAbierto: () => { preguntas += 1; return { pedido: null }; } });
  assert.equal(preguntas, 0, 'lo que ya está en main se mide con la regla de siempre');
});

test('@ficha-T-1285 PuntaDePedidoAbierto_SinPlataforma_NoEsPedido', (t) => {
  const { d, punta } = escenario(t);
  const { puntaDePedidoAbierto } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'pr-open-tip.js'));
  const casa = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js')).casaDePrueba('adhoc-stacked-pr');
  t.after(casa.limpiar);
  const r = puntaDePedidoAbierto({ sha: punta, ramas: ['otro'], cwd: d, env: casa.env });
  assert.equal(r.pedido, null);
  assert.ok(r.motivo, 'dice por qué');
  assert.equal(puntaDePedidoAbierto({ sha: punta, ramas: [], cwd: d }).pedido, null);
  assert.match(puntaDePedidoAbierto({ sha: 'no-es', ramas: ['otro'], cwd: d }).motivo, /no se puede leer/);
});

// ── T-1357: la rama apilada sobre otra con pedido abierto (diseño aprobado por el dueño el 16/12) ─────────────────────

/**
 * La rama del carril sale de la punta de `otro` (sin merge) y cambia `src/a.js`. `guardado`: el renglón de la constancia
 * del carril de `otro` en la carpeta de estado de prueba (`revisado`, y los contenidos de su punta salvo `distinto`).
 */
function apilado(t, { guardado = true, revisado = true, distinto = false, soloIndice = false, enOtraCopia = false } = {}) {
  const { d, baseSha, punta } = escenario(t);
  sh(d, 'checkout', '-q', '-b', 'apilada', punta);
  escribir(d, 'src/a.js', 'a del carril\n');
  const estado = tmp(t, 'estado-');
  // la rama base guardada desde otra copia del mismo repo (un worktree), como las ramas wt/…
  let copia = d;
  if (enOtraCopia) {
    copia = path.join(path.dirname(d), 'copia-del-otro');
    sh(d, 'worktree', 'add', '-q', '--detach', copia, punta);
  }
  if (guardado) {
    const blob = (r) => sh(d, 'rev-parse', `${punta}:${r}`);
    const otroContenido = blob('src/a.js');
    const archivos = Object.fromEntries(['src/compartido.js', 'src/otro.js'].map((r) => {
      const cambia = (distinto || soloIndice) && r === 'src/otro.js';
      return [r, { indice: distinto && cambia ? otroContenido : blob(r), disco: cambia ? otroContenido : blob(r) }];
    }));
    const renglon = { ts: '2026-12-16T08:00:00Z', repo: copia, rama: 'otro', base: baseSha, carril: 'carril-del-otro', marca: soloIndice ? false : true, revisado, archivos };
    fs.writeFileSync(path.join(estado, 'carril-guardados.jsonl'), `${JSON.stringify(renglon)}\n`);
  }
  return { d, baseSha, punta, estado };
}
// sin base anotada, como un carril recién abierto: se mide desde la bifurcación con main
const apiladoDe = (d) => ({ reason: 'arreglo apilado', allowedFiles: [path.join(d, 'src/a.js')], files: [path.join(d, 'src/a.js')] });
const TODO = ['src/a.js', 'src/compartido.js', 'src/otro.js'];

test('@ficha-T-1357 Apilada_BaseConRevisoresYPase_CuentaSoloLoPropio', (t) => {
  const { d, punta, estado } = apilado(t);
  const m = base().medirLoPropio(apiladoDe(d), { pedidoAbierto: conPedido(punta), estado });
  assert.deepStrictEqual(m.fallas, []);
  assert.deepStrictEqual(rutas(m, d), ['src/a.js'], 'lo de la base revisada no es de la sesión');
  assert.deepStrictEqual(m.porRepo[d].base, { sha: punta, de: 'apilada', apilada: { pedido: 4242, rama: 'otro', punta } });
});

test('@ficha-T-1357 Apilada_BaseRevisadaEnOtraCopiaDelRepo_CuentaSoloLoPropio', (t) => {
  const { d, punta, estado } = apilado(t, { enOtraCopia: true });
  const m = base().medirLoPropio(apiladoDe(d), { pedidoAbierto: conPedido(punta), estado });
  assert.deepStrictEqual(rutas(m, d), ['src/a.js'], 'el worktree de la base es el mismo repo');
});

test('@ficha-T-1357 Apilada_GuardadoQueCoincideSoloEnLoPreparado_CuentaTodo', (t) => {
  const { d, punta, estado } = apilado(t, { soloIndice: true });
  const m = base().medirLoPropio(apiladoDe(d), { pedidoAbierto: conPedido(punta), estado });
  assert.deepStrictEqual(rutas(m, d), TODO, 'en una rama apilada vale el disco, que es lo que vieron los revisores');
});

test('@ficha-T-1357 Apilada_SinConstanciaDeLaBase_CuentaTodo', (t) => {
  const { d, punta, estado } = apilado(t, { guardado: false });
  const m = base().medirLoPropio(apiladoDe(d), { pedidoAbierto: conPedido(punta), estado });
  assert.deepStrictEqual(rutas(m, d), TODO);
});

test('@ficha-T-1357 Apilada_BaseGuardadaSinRevisoresNiPase_CuentaTodo', (t) => {
  const { d, punta, estado } = apilado(t, { revisado: false });
  const m = base().medirLoPropio(apiladoDe(d), { pedidoAbierto: conPedido(punta), estado });
  assert.deepStrictEqual(rutas(m, d), TODO, 'un guardado sin las dos constancias no descuenta la base');
});

test('@ficha-T-1357 Apilada_ConstanciaDeOtroContenido_CuentaTodo', (t) => {
  const { d, punta, estado } = apilado(t, { distinto: true });
  const m = base().medirLoPropio(apiladoDe(d), { pedidoAbierto: conPedido(punta), estado });
  assert.deepStrictEqual(rutas(m, d), TODO);
});

test('@ficha-T-1357 Apilada_ElPedidoSiguioOtraPunta_CuentaTodo', (t) => {
  const { d, punta, estado } = apilado(t);
  const otra = `${punta.slice(0, 39)}${punta.endsWith('0') ? '1' : '0'}`;
  const m = base().medirLoPropio(apiladoDe(d), { pedidoAbierto: conPedido(otra), estado });
  assert.deepStrictEqual(rutas(m, d), TODO);
});

test('@ficha-T-1357 Apilada_PedidoCerrado_CuentaTodo', (t) => {
  const { d, estado } = apilado(t);
  const m = base().medirLoPropio(apiladoDe(d), { pedidoAbierto: () => ({ pedido: null, rama: null, motivo: 'cerrado' }), estado });
  assert.deepStrictEqual(rutas(m, d), TODO);
});

test('@ficha-T-1357 Guardado_AnotaSiTeniaRevisoresYPase', (t) => {
  const { d, baseSha } = escenario(t);
  escribir(d, 'src/a.js', 'a del carril\n');
  const estado = tmp(t, 'estado-');
  const carril = { ...adhocDe(d, baseSha), declaredAt: '2026-12-16T08:00:00Z', firmadaEn: '2026-12-16T08:00:00Z' };
  const leer = () => fs.readFileSync(path.join(estado, 'carril-guardados.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).pop();
  const medida = base().medirLoPropio(carril, { pedidoAbierto: () => ({ pedido: null }) });
  assert.equal(base().anotarGuardadoDelCarril({ adhoc: carril, medida, repo: d, dir: estado }).anotado, true);
  assert.equal(leer().revisado, false, 'sin constancias');
  const huella = base().huellaDelCarril(carril, medida);
  const conLasDos = { ...carril, revisores: { huella }, pase: { huella } };
  base().anotarGuardadoDelCarril({ adhoc: conLasDos, medida, repo: d, dir: estado });
  assert.equal(leer().revisado, true, 'con revisores y pase vigentes');
  base().anotarGuardadoDelCarril({ adhoc: { ...conLasDos, pase: { huella, salteado: true } }, medida, repo: d, dir: estado });
  assert.equal(leer().revisado, false, 'un pase salteado no cuenta');
});

// ── T-2177: los procesos de git de la medida no dependen de cuántas ramas guarda el repo ─────────────────────────────

/** 200 ramas de `origin` en `sha`, de una sola vez: un proceso por rama haría lenta la prueba. */
function conMuchasRamas(d, sha) {
  const input = Array.from({ length: 200 }, (_, i) => `create refs/remotes/origin/vieja-${i} ${sha}\n`).join('');
  const r = spawnSync('git', ['-C', d, 'update-ref', '--stdin'], { input, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
}
/** La medida y los procesos de git que lanzó. La primera pregunta de cada carpeta queda recordada: se mide una vez antes. */
function medidaContada(medir) {
  medir();
  lanzados = 0;
  const medida = medir();
  assert.ok(lanzados > 0, 'el contador ve los git de la medida');
  return { medida, procesosDeGit: lanzados };
}

test('@ficha-T-2177 Apilada_ConMuchasRamasEnElRemoto_LosMismosProcesosDeGit', (t) => {
  const { d, baseSha, punta, estado } = apilado(t);
  const medir = () => base().medirLoPropio(apiladoDe(d), { pedidoAbierto: conPedido(punta), estado });
  const pocas = medidaContada(medir);
  conMuchasRamas(d, baseSha);
  const muchas = medidaContada(medir);
  assert.equal(muchas.medida.porRepo[d].base.de, 'apilada', 'la medida pasó por la punta apilada');
  assert.deepStrictEqual(muchas.medida, pocas.medida);
  assert.equal(muchas.procesosDeGit, pocas.procesosDeGit, 'la rama principal se lee una vez, no una por rama');
});

test('@ficha-T-2177 Apilado_ConMuchasRamasEnLaPuntaTraida_LosMismosProcesosDeGit', (t) => {
  const { d, baseSha, punta } = escenario(t);
  sh(d, 'merge', '-q', '--no-ff', '-m', 'traigo el otro arreglo', 'origin/otro');
  const estado = tmp(t, 'estado-');
  const medir = () => base().medirLoPropio(adhocDe(d, baseSha), { pedidoAbierto: conPedido(punta), estado });
  const pocas = medidaContada(medir);
  conMuchasRamas(d, punta);
  const muchas = medidaContada(medir);
  assert.deepStrictEqual(muchas.medida.porRepo[d].integradas, [{ sha: punta, pedido: 4242, rama: 'otro' }], 'la medida pasó por la rama traída');
  assert.deepStrictEqual(muchas.medida, pocas.medida);
  assert.equal(muchas.procesosDeGit, pocas.procesosDeGit, 'la rama principal se lee una vez, no una por rama');
});
