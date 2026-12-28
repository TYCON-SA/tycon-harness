#!/usr/bin/env node
/**
 * adversarial-copied-data.test.js — el pase adversarial no se cae por un dato que un agente copió mal.
 *
 * Si el guion le pide a un cazador que copie el commit base y compara esa copia con la base pedida, una letra de más
 * deja la lente sin medir y el pase no medido. Reanudar la corrida devuelve las mismas respuestas guardadas, con el
 * error adentro, y el pase se repite entero.
 *
 * Qué fija: (1) lo que el programa sabe (la base, la carpeta de la prueba) no se le pide al cazador: lo completa el
 * guion; (2) la prueba de que el cazador miró el cambio de la historia es lo que vio, no una copia: cuántos archivos
 * mostró su diff, contra lo que contó el programa; (3) un conteo distinto relanza esa lente sola, en la misma corrida;
 * (4) sin el conteo en los args, la base se sigue comparando como antes (un pase que hoy no vale no pasa a valer);
 * (5) el aviso de un pase a medio medir pide repetir sólo esas lentes, y no reanudar; (6) lo quitado roto en los args
 * no se descarta en silencio: el pase no se lanza; (7) el programa cuenta los archivos del diff igual que el cazador.
 *
 * Nunca se toca la casa real: las pruebas con git corren con una casa de mkdtemp.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adversarial-copied-data.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const GUION = path.join(__dirname, '..', 'adversarial-verify.workflow.js');
const FROZEN = path.join(__dirname, '..', 'lib', 'frozen-tree.js');
const LENTES = [...fs.readFileSync(GUION, 'utf8').matchAll(/key: '([a-z-]+)',\s*\n\s*prompt: `(LENTE: [^.]{8,40})/g)]
  .map((m) => ({ key: m[1], marca: m[2] }));
const BASE = '0123456789abcdef0123456789abcdef01234567';
const OTRA_BASE = 'fedcba9876543210fedcba9876543210fedcba98';
// la base con una letra de más en el medio, como la copió el cazador del caso real
const BASE_MAL_COPIADA = `${BASE.slice(0, 20)}f${BASE.slice(20)}`;
// tmp-de-la-maquina: es sólo el texto de la carpeta que el guion pone en los pedidos; nunca se crea ni se lee
const RUN = '/tmp/r/run';
const carpeta = (k) => `${RUN}/step-05b-probes/caza-${k}`;

/** Corre el guion en el proceso, con `contestar(lente, pedido, vuelta)` como cazador. */
async function correr(args, contestar) {
  const source = fs.readFileSync(GUION, 'utf8').replace(/^export const meta =/m, 'const meta =');
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const fn = new AsyncFunction('args', 'log', 'agent', 'parallel', 'pipeline', source);
  const pedidos = [];
  const logs = [];
  const agent = async (prompt, opts) => {
    pedidos.push({ prompt, opts });
    if (/REFUTARLO/.test(prompt)) return { verdict: 'REFUTED', reasoning: 'no se reproduce', adjusted_severity: 'not-a-bug', probe_dir: '', todos_el_mismo_defecto: true };
    const lente = LENTES.find((l) => prompt.includes(l.marca));
    return contestar(lente.key, prompt, prompt.includes('SEGUNDA VEZ:') ? 2 : 1);
  };
  const parallel = (thunks) => Promise.all(thunks.map((t) => t().catch(() => null)));
  const r = await fn(args, (m) => logs.push(m), agent, parallel, null);
  return { r, pedidos, logs, cazas: pedidos.filter((p) => !/REFUTARLO/.test(p.prompt)) };
}

// los args del camino corto: el conteo contra la carpeta viva y la huella del carril, sin sellos
const HUELLA = 'abcdef0123456789abcdef0123456789';
const ARGS = { repo: '/tmp/r', files: ['scripts/x.js'], runDir: RUN, base: BASE, archivos_en_el_diff: 3, huella_del_carril: HUELLA };
/** La respuesta de un cazador que miró bien y guardó su prueba. */
const bien = (k, extra = {}) => ({ lens: k, base_existe: true, archivos_en_el_diff: 3, guardo_la_prueba: true, findings: [], ...extra });
const porNombre = (r) => Object.fromEntries(r.lentes.map((l) => [l.lens, l]));

// 🔴 Falla con: comparar la base que copió el cazador con la pedida (una letra de más deja la lente sin medir)
test('C1 BaseMalCopiada_LaLenteCuenta: la base que copió mal un cazador no le quita la lente; la base del resultado es la del programa', async () => {
  assert.equal(LENTES.length, 6);
  const mala = LENTES[3].key;
  const { r } = await correr(ARGS, (k) => bien(k, { base: k === mala ? BASE_MAL_COPIADA : BASE }));
  assert.equal(r.medido, true, JSON.stringify(r.lentes));
  assert.deepEqual(r.lentes_sin_medir, []);
  for (const l of r.lentes) {
    assert.equal(l.base, BASE, `${l.lens}: la base la pone el programa`);
    assert.equal(l.probe_dir, carpeta(l.lens), `${l.lens}: la carpeta la pone el programa`);
  }
  assert.deepEqual(r.base_del_pase, { repo: '/tmp/r', base: BASE });
});

// 🔴 Falla con: pedirle al cazador que devuelva la base y la carpeta copiadas
test('C2 Pedido_NoPideCopiar: el cazador no devuelve la base ni la carpeta; corre el diff que cuenta y dice si guardó', async () => {
  const { cazas } = await correr(ARGS, (k) => bien(k));
  assert.equal(cazas.length, 6);
  for (const { prompt, opts } of cazas) {
    assert.doesNotMatch(prompt, /Devolvé base =/);
    assert.doesNotMatch(prompt, /probe_dir = "/);
    assert.ok(prompt.includes(`git -C /tmp/r diff --stat --stat-count=1 --no-renames ${BASE}`), 'el comando que cuenta los archivos del diff');
    assert.match(prompt, /archivos_en_el_diff/);
    assert.match(prompt, /guardo_la_prueba/);
    assert.ok(prompt.includes(carpeta(LENTES.find((l) => prompt.includes(l.marca)).key)), 'la carpeta se nombra para que la cree');
    assert.ok(!opts.schema.required.includes('base'), 'la base no es obligatoria');
    assert.ok(!opts.schema.required.includes('probe_dir'), 'la carpeta no es obligatoria');
    assert.ok(opts.schema.required.includes('archivos_en_el_diff'));
  }
});

// 🔴 Falla con: no relanzar la lente cuyo diff no es el del pase (se repetía el pase entero)
test('C3 OtroConteo_SeRelanzaSoloEsaLente: un conteo distinto relanza esa lente en la misma corrida; dos veces, queda sin medir', async () => {
  const [a, b] = LENTES.map((l) => l.key);
  const { r, cazas } = await correr(ARGS, (k, _p, vuelta) => {
    if (k === a) return bien(k, { archivos_en_el_diff: vuelta === 1 ? 7 : 3 });
    if (k === b) return bien(k, { archivos_en_el_diff: 7 });
    return bien(k);
  });
  assert.equal(cazas.length, 8, 'seis cazadores y una segunda vuelta para cada una de las dos lentes');
  const segundas = cazas.filter((c) => c.prompt.includes('SEGUNDA VEZ:'));
  assert.equal(segundas.length, 2);
  assert.ok(segundas.every((c) => c.prompt.includes(`diff --stat --stat-count=1 --no-renames ${BASE}`)));
  const ls = porNombre(r);
  assert.equal(ls[a].estado, 'medida', JSON.stringify(ls[a]));
  assert.equal(ls[a].otra_vez, true);
  assert.equal(ls[b].estado, 'sin-medir');
  assert.match(ls[b].motivo, /su diff mostró 7 archivo\(s\)/);
  assert.match(ls[b].motivo, /el del pase tiene 3/);
  assert.deepEqual(r.lentes_sin_medir, [b]);
});

// 🔴 Falla con: dejar de comparar la base cuando los args no traen el conteo (un pase que hoy no vale pasaría a valer)
test('C4 SinConteo_LaBaseSeComparaComoAntes: sin archivos_en_el_diff en los args, otra base deja la lente sin medir', async () => {
  const { archivos_en_el_diff: _c, ...sinConteo } = ARGS;
  const a = LENTES[0].key;
  const { r, cazas } = await correr(sinConteo, (k) => bien(k, { base: k === a ? OTRA_BASE : BASE, archivos_en_el_diff: undefined }));
  const ls = porNombre(r);
  assert.equal(ls[a].estado, 'sin-medir');
  assert.match(ls[a].motivo, /comparó contra/);
  assert.equal(r.medido, false);
  assert.ok(cazas.every((c) => c.opts.schema.required.includes('base')), 'sin conteo, la base se sigue pidiendo');
});

// 🔴 Falla con: exigir que el cazador copie la ruta de su carpeta
test('C5 Carpeta_LaPoneElPrograma: guardo_la_prueba en true alcanza; sin él y sin la carpeta, no guardó la prueba', async () => {
  const [a, b, c] = LENTES.map((l) => l.key);
  const { r } = await correr(ARGS, (k) => {
    if (k === a) return bien(k, { guardo_la_prueba: false });
    if (k === b) return bien(k, { guardo_la_prueba: undefined, probe_dir: carpeta(k) });
    if (k === c) return bien(k, { probe_dir: '/otra/carpeta/mal/copiada' });
    return bien(k);
  });
  const ls = porNombre(r);
  assert.equal(ls[a].estado, 'sin-medir');
  assert.match(ls[a].motivo, /no guardó la prueba/);
  assert.equal(ls[b].estado, 'medida', 'la respuesta de antes, con la carpeta exacta, sigue valiendo');
  assert.equal(ls[c].estado, 'medida', 'dijo que guardó: la carpeta mal copiada no le quita la lente');
  assert.equal(ls[c].probe_dir, carpeta(c), 'quien anota mira en disco la carpeta del programa');
});

// 🔴 Falla con: pedirle a un cazador de varios repos la ruta y la base de cada uno
test('C6 VariosRepos_PorNumero: cada repo se nombra por su número; un conteo distinto nombra el repo', async () => {
  const BASE2 = 'abcdefabcdefabcdefabcdefabcdefabcdefabcd';
  const args = { runDir: RUN, huella_del_carril: HUELLA, repos: [
    { repo: '/tmp/a', base: BASE, files: ['x.js'], archivos_en_el_diff: 2 },
    { repo: '/tmp/b', base: BASE2, files: ['y.js'], archivos_en_el_diff: 5 }] };
  const mala = LENTES[1].key;
  const { r, cazas } = await correr(args, (k) => ({ lens: k, guardo_la_prueba: true, findings: [],
    bases: [{ n: 1, base_existe: true, archivos_en_el_diff: 2 }, { n: 2, base_existe: true, archivos_en_el_diff: k === mala ? 4 : 5 }] }));
  const ls = porNombre(r);
  assert.equal(ls[mala].estado, 'sin-medir');
  assert.match(ls[mala].motivo, /\/tmp\/b/);
  assert.match(ls[mala].motivo, /su diff mostró 4/);
  for (const l of r.lentes.filter((x) => x.lens !== mala)) assert.equal(l.estado, 'medida', JSON.stringify(l));
  const ok = ls[LENTES[0].key];
  assert.deepEqual(ok.bases.map((b) => [b.repo, b.base]), [['/tmp/a', BASE], ['/tmp/b', BASE2]], 'las bases las pone el programa');
  const p = cazas[0].prompt;
  assert.doesNotMatch(p, /"base": "/);
  assert.ok(p.includes(`git -C /tmp/b diff --stat --stat-count=1 --no-renames ${BASE2}`));
});

// 🔴 Falla con: un aviso que dice «relanzá el pase» y deja reanudar la corrida, que devuelve las respuestas rechazadas
test('C7 Aviso_RepetirSoloLasQueFaltan: con lentes medidas y sin medir, el aviso pide solo_lentes y no reanudar', async () => {
  const a = LENTES[2].key;
  const { r } = await correr(ARGS, (k) => bien(k, k === a ? { archivos_en_el_diff: 9 } : {}));
  assert.equal(r.medido, false);
  assert.match(r.aviso, new RegExp(`solo_lentes: \\["${a}"\\]`));
  assert.match(r.aviso, /no reanudes/i);
});

// 🔴 Falla con: descartar en silencio una entrada de `quitado` que no es la de la lista (la lente de integración no se enteraba)
test('C8 QuitadoRoto_NoSeLanza: una entrada de lo quitado que no es un objeto frena el pase y nombra el repo', async () => {
  const args = { ...ARGS, repos: [{ repo: '/tmp/r', base: BASE, files: ['scripts/x.js'], archivos_en_el_diff: 3,
    quitado: ['@{file=src/suma.js; renglones=1}'] }] };
  const { r, cazas } = await correr(args, (k) => bien(k));
  assert.equal(cazas.length, 0, 'no se lanza ningún cazador');
  assert.equal(r.medido, false);
  assert.match(r.aviso, /\/tmp\/r/);
  assert.match(r.aviso, /quitado/);
  // lo que no entró en el tope, con otra forma (un texto, un número que no es), también frena: volverlo 0 le diría a la
  // lente de integración que no hubo más quitado
  for (const roto of [{ borrados_mas: '3' }, { borrados_mas: -1 }, { quitado_mas: { archivos: 'dos', renglones: 4 } }, { quitado_mas: 'x' }]) {
    const a = { ...ARGS, repos: [{ repo: '/tmp/r', base: BASE, files: ['scripts/x.js'], archivos_en_el_diff: 3, ...roto }] };
    const o = await correr(a, (k) => bien(k));
    assert.equal(o.cazas.length, 0, `con ${JSON.stringify(roto)} no se lanza`);
    assert.equal(o.r.medido, false);
  }
});

// 🔴 Falla con: un repo sin conteo que apaga la comparación por conteo de todos sin decirlo; o la ruta del repo sin
// comillas en el comando del conteo (una carpeta con espacios hace fallar a cada cazador)
test('C14 ConteoApagadoSeDice_RutaConEspacios: el aviso nombra el repo sin conteo; la ruta con espacios va entre comillas', async () => {
  const BASE2 = 'abcdefabcdefabcdefabcdefabcdefabcdefabcd';
  const args = { runDir: RUN, huella_del_carril: HUELLA, repos: [
    { repo: '/tmp/a', base: BASE, files: ['x.js'], archivos_en_el_diff: 2 }, { repo: '/tmp/b', base: BASE2, files: ['y.js'] }] };
  const { logs, cazas } = await correr(args, (k) => ({ lens: k, bases: [{ repo: '/tmp/a', base: BASE, base_existe: true }, { repo: '/tmp/b', base: BASE2, base_existe: true }], guardo_la_prueba: true, findings: [] }));
  assert.ok(logs.some((m) => /sin el conteo de archivos de \/tmp\/b/.test(m)), logs.join('\n'));
  assert.ok(cazas.every((c) => !/archivos_en_el_diff/.test(c.prompt)), 'sin el conteo de todos, se pide la base');
  const conEspacios = { ...ARGS, repo: '/Users/Ana Pérez/repo' };
  const o = await correr(conEspacios, (k) => bien(k));
  assert.match(o.cazas[0].prompt, /git -C '\/Users\/Ana Pérez\/repo' diff --stat/);
});

// 🔴 Falla con: comparar el conteo contra el sello cuando el cazador mira la carpeta viva (lanzado a mano sin las copias)
test('C12 ConteoSoloSiMiraLoMismo: con sellos y copias usa el conteo; con sellos y sin copias compara la base', async () => {
  const SELLO = '1111111111111111111111111111111111111111';
  const conCopia = { repo: '/tmp/r', files: ['scripts/x.js'], runDir: RUN, base: BASE, archivos_en_el_diff: 3,
    sellos: { '/tmp/r': SELLO }, copias: { '/tmp/r': '/tmp/copia' } };
  const a = await correr(conCopia, (k) => bien(k));
  assert.equal(a.r.medido, true, a.r.aviso);
  assert.match(a.cazas[0].prompt, new RegExp(`--no-renames ${BASE} ${SELLO}`));
  const { copias: _c, ...sinCopia } = conCopia;
  const b = await correr(sinCopia, (k) => bien(k, { base: BASE, archivos_en_el_diff: 99 }));
  assert.equal(b.r.medido, true, `un conteo que no se pidió no deja la lente sin medir: ${b.r.aviso}`);
  assert.ok(b.cazas.every((c) => !/archivos_en_el_diff/.test(c.prompt)), 'sin copia el pedido no pide el conteo');
  assert.ok(b.cazas[0].opts.schema.required.includes('base'));
});

// ── el conteo del programa ──
const LAB_HOME = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js');

// 🔴 Falla con: un conteo del programa distinto del que ve el cazador (renombres, borrados, lo sin commitear)
test('C9 ConteoDelPrograma_ComoElDelCazador: archivosEnElDiff cuenta lo mismo que git diff --stat --stat-count=1 --no-renames', (t) => {
  const casa = require(LAB_HOME).casaDePrueba('adv-copia');
  t.after(casa.limpiar);
  const env = { ...casa.env, GIT_AUTHOR_DATE: '2026-10-19T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-19T12:00:00Z',
    TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_WORKTREE_SWEEP: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0' };
  const repo = path.join(casa.repos, 'r');
  fs.mkdirSync(repo);
  const git = (...a) => {
    const r = spawnSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { encoding: 'utf8', env, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q');
  git('config', 'user.email', 'prueba@ejemplo.invalid');
  git('config', 'user.name', 'prueba');
  for (const f of ['a.js', 'b.js', 'c.js']) fs.writeFileSync(path.join(repo, f), `// ${f}\nmodule.exports = 1;\n`);
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  fs.appendFileSync(path.join(repo, 'a.js'), 'module.exports = 2;\n');
  fs.rmSync(path.join(repo, 'b.js'));
  fs.renameSync(path.join(repo, 'c.js'), path.join(repo, 'd.js'));
  fs.writeFileSync(path.join(repo, 'e.js'), '// nuevo\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'cambio');
  const sello = git('rev-parse', 'HEAD^{tree}');
  const ft = require(FROZEN);
  // lo que lee el cazador: el número del último renglón de su comando
  const ultimoNumero = (salida) => Number((salida.split('\n').pop().match(/(\d+)/) || [])[1]);
  const delCazador = git('diff', '--stat', '--stat-count=1', '--no-renames', base, sello);
  const n = ultimoNumero(delCazador);
  assert.equal(ft.archivosEnElDiff(repo, base, sello), n, `${delCazador}`);
  assert.equal(n, 5, 'a cambiado, b borrado, c→d sin renombre (dos), e nuevo');
  // sin sello (camino corto): el árbol de trabajo contra la base, como el `git diff <base>` del cazador
  fs.appendFileSync(path.join(repo, 'a.js'), '// sin commitear\n');
  const sinSello = git('diff', '--stat', '--stat-count=1', '--no-renames', base);
  assert.equal(ft.archivosEnElDiff(repo, base), ultimoNumero(sinSello));
  // una base que no está: null, no un número
  assert.equal(ft.archivosEnElDiff(repo, OTRA_BASE, sello), null);
});

// 🔴 Falla con: una lista del pase sin el conteo (el guion no tendría contra qué comparar)
test('C10 ListaDelPase_LlevaElConteo: cada repo de la lista lleva archivos_en_el_diff; sin conteo, sin el campo', () => {
  const ft = require(FROZEN);
  const sinQuitar = () => ({ borrados: [], quitado: [] });
  const archivos = () => ({ files: ['x.js'] });
  const l = ft.listaDelPase([{ repo: '/tmp/a', base: BASE, sello: 'abc' }, { repo: '/tmp/b', base: BASE, sello: 'def' }],
    { archivosDe: archivos, quitadoDe: sinQuitar, contarDe: (repo) => (repo === '/tmp/a' ? 4 : null) });
  assert.equal(l.repos[0].archivos_en_el_diff, 4);
  assert.ok(!('archivos_en_el_diff' in l.repos[1]), 'sin conteo, el guion compara la base como antes');
});

// 🔴 Falla con: un cambio sólo de dependencias que pide el pase y le llega sin archivos (pase no medido seguro)
test('C11 ListaDelPase_LlevaLosManifiestos: package.json cambiado entra en los archivos del pase; un .md no', (t) => {
  const casa = require(LAB_HOME).casaDePrueba('adv-manifiesto');
  t.after(casa.limpiar);
  const env = { ...casa.env, GIT_AUTHOR_DATE: '2026-10-19T12:00:00Z', GIT_COMMITTER_DATE: '2026-10-19T12:00:00Z',
    TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_WORKTREE_SWEEP: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0' };
  const repo = path.join(casa.repos, 'm');
  fs.mkdirSync(path.join(repo, 'web'), { recursive: true });
  const git = (...a) => {
    const r = spawnSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { encoding: 'utf8', env, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q');
  git('config', 'user.email', 'prueba@ejemplo.invalid');
  git('config', 'user.name', 'prueba');
  fs.writeFileSync(path.join(repo, 'web', 'package.json'), '{"dependencies":{}}\n');
  fs.writeFileSync(path.join(repo, 'LEEME.md'), '# a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(repo, 'web', 'package.json'), '{"dependencies":{"nueva":"1.0.0"}}\n');
  fs.writeFileSync(path.join(repo, 'LEEME.md'), '# b\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'dependencia');
  const sello = git('rev-parse', 'HEAD^{tree}');
  assert.deepEqual(require(FROZEN).archivosDeCodigo(repo, base, sello), { files: ['web/package.json'] });
});

// 🔴 Falla con: la regla de manifiestos de la lista del pase distinta de la que pide el pase (risk-paths.js), o la lista
// del pase cargando risk-paths.js (arrastra las firmas y la ventana del dueño a la imagen del sitio)
test('C13 ManifiestosDelPase_ComoLosDelRiesgo: frozen-tree dice lo mismo que esManifiesto y no carga risk-paths.js', () => {
  const ft = require(FROZEN);
  const RP = require(path.join(__dirname, '..', 'lib', 'risk-paths.js'));
  const nombres = ['package.json', 'web/package.json', 'web\\package.json', 'Package.JSON', 'package-lock.json', 'src/App.csproj',
    'csproj', 'requirements.txt', 'requirements-dev.txt', 'req/requirements.in', 'pyproject.toml', 'go.mod', 'go.sum', 'Gemfile',
    'Gemfile.lock', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'app/build.gradle', 'settings.gradle', 'a.js', '', 'docs/package.json.md'];
  for (const n of nombres) assert.equal(ft.esManifiestoDelPase(n), RP.esManifiesto(n), `«${n}»`);
  const texto = fs.readFileSync(FROZEN, 'utf8');
  assert.ok(!/require\(\s*'\.\/risk-paths\.js'\s*\)/.test(texto), 'frozen-tree.js no pide risk-paths.js');
});
