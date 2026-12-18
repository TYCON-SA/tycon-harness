'use strict';
/**
 * pr-messages.test.js — una sola lectura de los commits de un pedido (scripts/lib/pr-messages.js).
 *
 * Los mensajes de los commits de un pedido se leen para dos cosas: qué fichas cierra («Cierra: T-n») y qué explica la
 * sesión de un cambio de control («Cambia-control:», «Por-que:», «Riesgo:»). Las leen tres lugares: el latido de la
 * retro al entrar a main (close-from-merge.js), la oficina con los commits que da la plataforma (office.js) y la firma
 * del cambio de control (signature-sources.js). Cada uno leía a su manera, y en dos casos leían distinto:
 *
 * - El latido contaba también la descripción del merge, y la oficina no. Cuando el arnés mergea en GitHub o GitLab, la
 *   descripción del pedido va en el merge: una ficha declarada sólo ahí la cerraba el latido y la oficina la marcaba
 *   «entró sin declararla». Cuentan sólo los commits del pedido, como dice la guía de commits.
 * - La firma no conocía «Cierra:»: escrita justo debajo de «Riesgo:», el cuadro mostraba «Riesgo: bajo Cierra: T-62».
 *
 * Repos de juguete con git de verdad. Sin red.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const CM = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'close-from-merge.js'));
const fuentes = require(path.join(ROOT, 'scripts', 'lib', 'signature-sources.js'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pr-messages-'))); dirs.push(d); return d; };

const ENV = (() => {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GIT_|TYCON_)/.test(k)) e[k] = v;
  return { ...e, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Persona B', GIT_AUTHOR_EMAIL: 'b@example.com',
    GIT_COMMITTER_NAME: 'Persona B', GIT_COMMITTER_EMAIL: 'b@example.com', GIT_AUTHOR_DATE: '2026-10-01T10:00:00',
    GIT_COMMITTER_DATE: '2026-10-01T10:00:00' };
})();
function git(dir, args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...args], { encoding: 'utf8', env: ENV });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
/** Un repo con main y una rama `rama` con un commit cuyo mensaje es `mensaje`. */
function repoConRama(mensaje) {
  const dir = tmp();
  git(dir, ['init', '--quiet', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'base.txt'), 'base\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'base']);
  git(dir, ['checkout', '--quiet', '-b', 'rama']);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', mensaje]);
  git(dir, ['checkout', '--quiet', 'main']);
  return dir;
}

// 🔴 Falla con: el latido que cierra una ficha declarada sólo en la descripción del merge, que la oficina no lee.
test('PrMessages_MergeDescription_DoesNotClose @fix-U9: sólo los commits del pedido declaran; la descripción del merge no', async () => {
  const dir = repoConRama('fix: arregla lo de T-60\n\nCierra: T-61\n');
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'fix: arregla lo de T-60 (#80)\n\nUn pedido que dice en su descripción:\n\nCierra: T-60\n', 'rama']);
  const pedidas = [];
  const run = async (op, args) => { pedidas.push(args.id); return { ok: true, value: { id: args.id, outcome: 'hecho' } }; };
  const r = await CM.cerrarDelMerge({ repo: dir, merge: git(dir, ['rev-parse', 'HEAD']), home: tmp(), run });
  assert.deepStrictEqual(r.cerradas, ['T-61'], 'cierra la del commit y no la de la descripción');
  assert.deepStrictEqual(pedidas, ['T-61']);
  // la oficina, con los commits del mismo pedido que le da la plataforma, lee lo mismo
  assert.deepStrictEqual(CM.fichasDe([git(dir, ['log', '-1', '--format=%B', 'rama'])]), ['T-61']);
  // el número del pedido se sigue leyendo del mensaje del merge
  const t = CM.textosDelMerge(dir, git(dir, ['rev-parse', 'HEAD']));
  assert.strictEqual(t.pedido, '80');
});

// Un merge de un solo padre (squash o avance rápido): el commit es el pedido entero, y su mensaje declara.
test('PrMessages_SingleParent_ItsOwnMessageDeclares @fix-U9', async () => {
  const dir = repoConRama('fix: algo (#81)\n\nCierra: T-63\n');
  git(dir, ['merge', '--quiet', '--ff-only', 'rama']);
  const r = await CM.cerrarDelMerge({ repo: dir, merge: git(dir, ['rev-parse', 'HEAD']), home: tmp(), run: async (op, a) => ({ ok: true, value: { id: a.id } }) });
  assert.deepStrictEqual(r.cerradas, ['T-63']);
});

// 🔴 Falla con: el cierre que lee git aunque le pasen los mensajes (el cuidador no tiene una copia del repo), o que no
//    devuelve en `fallas` lo que no cerró ni marca la ya cerrada (el cuidador avisaría una que cerró el latido).
test('T-1604 CerrarDelMerge_ConTextosDeLaPlataforma_DevuelveLasFallas: sin git; «ya cerrada» y «sin tiempo» quedan marcadas', async () => {
  const git = () => { throw new Error('no debía leer git'); };
  const run = async (op, a) => (a.id === 'T-70' ? { ok: true, value: { id: a.id } }
    : { ok: false, reason: 'no_encontrado', detail: `el pendiente ${a.id} ya está cerrado en el tablero` });
  const r = await CM.cerrarDelMerge({ merge: 'f'.repeat(40), home: tmp(), run, git, textos: ['fix: x\n\nCierra: T-70, T-71'], pedido: 90 });
  assert.deepStrictEqual(r.cerradas, ['T-70']);
  assert.deepStrictEqual(r.fallas.map((f) => [f.id, f.yaCerrada]), [['T-71', true]]);
  // sin tiempo, no intenta y lo dice como falla que no es «ya cerrada»
  const sin = await CM.cerrarDelMerge({ merge: 'f'.repeat(40), home: tmp(), run, git, topeMs: 0, textos: ['Cierra: T-72'], pedido: 91 });
  assert.deepStrictEqual(sin.fallas, [{ id: 'T-72', por: 'sin tiempo', yaCerrada: false }]);
});

// 🔴 Falla con: la firma que pega «Cierra: T-62» al riesgo cuando va justo debajo, sin renglón en blanco.
test('PrMessages_ClosesMark_EndsTheExplanation @fix-U9: «Cierra:» o «Closes:» debajo de «Riesgo:» no es parte del riesgo', () => {
  for (const marca of ['Cierra: T-62', 'Closes: T-62', 'cierra: t-62']) {
    const dir = repoConRama(['ctl: deja pasar b', '', 'Cambia-control: el control deja de frenar b=2', 'Por-que: frenaba una prueba legítima',
      'Riesgo: bajo', marca, '', 'Co-Authored-By: alguien <a@example.com>'].join('\n'));
    const e = fuentes.explicacionDe(dir, { uno: 'rama' });
    assert.strictEqual(e.riesgo, 'bajo', marca);
    assert.strictEqual(e.cambia, 'el control deja de frenar b=2');
    // y la misma marca cierra la ficha
    assert.deepStrictEqual(CM.fichasDe([git(dir, ['log', '-1', '--format=%B', 'rama'])]), ['T-62']);
  }
});

// Lo que no cambia: un renglón partido sigue en el de abajo, y una nota al pie con guion corta el valor.
test('PrMessages_Explanation_AsToday @fix-U9: renglón partido, nota al pie y «palabra:» dentro del valor', () => {
  const dir = repoConRama(['ctl', '', 'Cambia-control: el control deja de frenar b=2', 'Por-que: cada corrida lanzaba muchos procesos. Ahora',
    'se saltean. Nota: los demás siguen igual.', 'Riesgo: bajo', 'Signed-off-by: alguien <a@example.com>', 'esto no es del riesgo'].join('\n'));
  const e = fuentes.explicacionDe(dir, { uno: 'rama' });
  assert.strictEqual(e.porque, 'cada corrida lanzaba muchos procesos. Ahora se saltean. Nota: los demás siguen igual.');
  assert.strictEqual(e.riesgo, 'bajo');
});

// Un merge con varios commits, uno sin salto final: cada uno se lee entero y por separado; el número sale del merge.
test('PrMessages_MergeOfSeveralCommits @fix-U9: cada commit del pedido declara, aunque su mensaje no termine en salto', async () => {
  const dir = repoConRama('primero\n\nCierra: T-70\n');
  git(dir, ['checkout', '--quiet', 'rama']);
  fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '--cleanup=verbatim', '-m', 'segundo\n\nCloses: T-71']);
  git(dir, ['checkout', '--quiet', 'main']);
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'Merged PR 90: el pedido\n\nCierra T-72', 'rama']);
  const merge = git(dir, ['rev-parse', 'HEAD']);
  const t = CM.textosDelMerge(dir, merge);
  assert.strictEqual(t.pedido, '90');
  assert.deepStrictEqual(CM.fichasDe(t.textos), ['T-71', 'T-70']);
  // una marca mal escrita en la descripción del merge tampoco se dice: la descripción no se lee
  assert.deepStrictEqual(CM.marcasRaras(t.textos), []);
});

// El squash: el número del pedido sale de «título (#N)».
test('PrMessages_Squash_NumberFromTitle @fix-U9', () => {
  const dir = repoConRama('fix: algo (#81)\n\nCierra: T-63\n');
  git(dir, ['merge', '--quiet', '--ff-only', 'rama']);
  const t = CM.textosDelMerge(dir, git(dir, ['rev-parse', 'HEAD']));
  assert.strictEqual(t.pedido, '81');
  assert.deepStrictEqual(CM.fichasDe(t.textos), ['T-63']);
});

// El juez de la CI (run-base-controls.sh `declaraEn`) no carga código del árbol: repite la regla. Tiene que decir que un
// commit declara un cambio de control exactamente cuando el lector común lee algo en «Cambia-control:».
test('PrMessages_CiJudge_SameRule @fix-U9: el juez de la CI y el lector común leen igual la declaración', () => {
  const sh = fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'run-base-controls.sh'), 'utf8');
  const clave = /^const CLAVE_EXPLICA = .*$/m.exec(sh);
  const cierre = /^const RENGLON_DE_CIERRE = .*$/m.exec(sh);
  const fn = /^function declaraEn\(lineas\) \{[\s\S]*?\n\}\n/m.exec(sh);
  assert.ok(clave && cierre && fn, 'el juez ya no tiene declaraEn con sus dos reglas: actualizá esta prueba');
  // eslint-disable-next-line no-new-func
  const declaraEn = new Function(`${clave[0]}\n${cierre[0]}\n${fn[0]}\nreturn declaraEn;`)();
  const PR = require(path.join(ROOT, 'scripts', 'lib', 'pr-messages.js'));
  const casos = [
    'ctl\n\nCambia-control: deja pasar b\nPor-que: x\nRiesgo: bajo',
    'ctl\n\nCambia-control:\nCierra: T-12\nRiesgo: bajo',
    'ctl\n\nCambia-control:\nCierra T-12',
    'ctl\n\nCambia-control:\nCloses: #4',
    'ctl\n\nCambia-control:\nsigue abajo',
    'ctl\n\nCambia-control:\nCo-Authored-By: alguien',
    'ctl\n\nCambia-control:\n\nalgo suelto',
    'ctl\n\nCambia-control: ---\nPor-que: x',
    'ctl\n\nPor-que: x\nRiesgo: alto',
    'ctl\r\n\r\nCambia-control:\r\nCierra: T-1\r\n',
    'sin nada',
  ];
  for (const m of casos) {
    const lineas = m.split(/\r?\n/);
    assert.strictEqual(declaraEn(lineas), PR.explanationOf(m).cambia.length > 0, JSON.stringify(m));
  }
});

// Un «Cierra T-62» sin dos puntos (mal escrito) también corta el riesgo: lo que no es explicación no se le pega.
test('PrMessages_MalformedClosesMark_AlsoEndsTheExplanation @fix-U9', () => {
  const PR = require(path.join(ROOT, 'scripts', 'lib', 'pr-messages.js'));
  assert.deepStrictEqual(PR.explanationOf('ctl\n\nRiesgo: bajo\nCierra T-62').riesgo, ['bajo']);
  assert.deepStrictEqual(PR.explanationOf('ctl\n\nRiesgo: bajo\nCierran los dos frenos igual').riesgo, ['bajo Cierran los dos frenos igual'], 'una oración que empieza parecido sigue siendo parte del valor');
});
