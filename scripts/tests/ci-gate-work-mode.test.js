'use strict';
// ci-gate-work-mode.test.js — el portón de CI controla el modo de trabajo de cada pedido (scripts/lib/work-mode-gate.js
// y scripts/ci/tycon-ci-gate.js). Las tres fases por fecha, qué registro vale en la CI sin la máquina, el renglón del
// modo y lo que no tuvo, la línea del pedido, lo que el modo deja de pedir en freno, el arreglo de un cambio de afuera,
// `choose`, `record-process` y `copy-to` (scripts/lib/work-mode-choice.js).
//
// stable-data: sin red; cada prueba arma su casa, su carpeta del perfil y sus repos de git en temporales.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const GATE = path.join(ROOT, 'scripts', 'ci', 'tycon-ci-gate.js');
const WMG_FILE = path.join(ROOT, 'scripts', 'lib', 'work-mode-gate.js');
const WMC_FILE = path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js');
const gate = require(GATE);
const WMC = require(WMC_FILE);
const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
const SRA = require(path.join(ROOT, 'scripts', 'lib', 'signed-record-approval.js'));
const oa = require(path.join(ROOT, 'scripts', 'lib', 'owner-approvals.js'));
const { registrosDe } = require(path.join(ROOT, 'scripts', 'hooks', 'owner-approval-record.js'));
const { sinGitDelPadre } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));
const WMG = () => require(WMG_FILE);
const ML_FILE = path.join(ROOT, 'scripts', 'lib', 'modes-launch.js');
const ML = require(ML_FILE);
const { modesOff } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'mode-run.js'));
// El registro del modo anota su ficha de prioridad en la casa de la CUENTA (scripts/lib/real-home.js), no en la de HOME:
// un guion lanzado aparte con sólo HOME cambiado escribe en la casa real. Con esto lee la casa de prueba como la de la
// cuenta (account-home-stub.js); `base` es lo que ya traía NODE_OPTIONS. La ruta va con `/`: entre comillas, la barra
// invertida de Windows es un escape.
const ACCOUNT_HOME_STUB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'account-home-stub.js');
const accountHome = (home, base = '') => ({
  TYCON_TEST_ACCOUNT_HOME: home,
  NODE_OPTIONS: `${base} --require ${JSON.stringify(ACCOUNT_HOME_STUB.replace(/\\/g, '/'))}`.trim(),
});
// Las fichas de prioridad que el registro dejó en una casa de prueba, estén en la carpeta del estado que estén.
const priorityCardsIn = (home) => fs.readdirSync(home, { recursive: true }).filter((f) => /work-mode-choices[\\/]vigentes[\\/][^\\/]+\.json$/.test(f));

const AHORA = Date.parse('2026-12-06T13:00:00Z');
const HOY = '2026-12-06';
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const CARPETA = '.tycon/work-mode-choices';

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (pre) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre))); temps.push(d); return d; };

const ENV_GIT = { ...sinGitDelPadre(), GIT_AUTHOR_DATE: '2026-12-06T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-06T12:00:00Z', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=Dev Uno', '-c', 'user.email=dev@example.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args],
    { cwd, encoding: 'utf8', windowsHide: true, env: ENV_GIT });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const escribir = (dir, rel, txt) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); };

/** Un repo con `origin` local, `main` empujada y la rama `rama` desde main. */
function repo({ rama = 'wt/x', base = {} } = {}) {
  const origin = tmp('wmg-origin-');
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const dir = tmp('wmg-repo-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Dev Uno');
  git(dir, 'config', 'user.email', 'dev@example.com');
  escribir(dir, 'README.md', 'hola\n');
  for (const [r, c] of Object.entries(base)) escribir(dir, r, c);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'remote', 'add', 'origin', origin);
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'checkout', '-q', '-b', rama);
  const commit = (archivos = {}, msg = 'pedido') => {
    for (const [r, c] of Object.entries(archivos)) { if (c === null) fs.rmSync(path.join(dir, r), { force: true }); else escribir(dir, r, c); }
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--allow-empty', '-m', msg);
    return git(dir, 'rev-parse', 'HEAD');
  };
  return { dir, base: git(dir, 'rev-parse', 'main'), commit };
}

/**
 * Un commit en la rama de `dir` con el archivo `<carpeta>/<nombre>`, sin escribirlo en el disco: Windows no admite un
 * nombre con un salto de línea, y un pedido armado en otra máquina sí lo puede traer. `carpeta` no está en HEAD.
 */
function commitDeNombre(dir, carpeta, nombre, texto) {
  const conEntrada = (input, ...args) => {
    const r = spawnSync('git', args, { cwd: dir, input, encoding: 'utf8', windowsHide: true, env: ENV_GIT });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  let entrada = `100644 blob ${conEntrada(texto, 'hash-object', '-w', '--stdin')}\t${nombre}\0`;
  const niveles = carpeta.split('/').reverse();
  for (const nivel of niveles) entrada = `040000 tree ${conEntrada(entrada, 'mktree', '-z')}\t${nivel}\0`;
  const raiz = conEntrada(`${git(dir, 'ls-tree', '-z', 'HEAD')}${entrada}`, 'mktree', '-z');
  git(dir, 'update-ref', 'HEAD', git(dir, 'commit-tree', raiz, '-p', 'HEAD', '-m', 'pedido'));
}

/** Una carpeta del perfil con `work_modes` (sin sección: los cuatro de fábrica). */
function perfil(work_modes) {
  const dir = tmp('wmg-tree-');
  if (work_modes) {
    fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
      version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
      profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
      operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes,
    }, null, 2));
  }
  return dir;
}
const fabrica = (id) => JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === id)));
/** Un modo de la organización a partir de uno de fábrica, con pasos prendidos o apagados; uno apagado, sin sus casillas. */
function modoCon(id, name, desde, pasos = {}) {
  const m = { ...fabrica(desde), id, name, default: false };
  for (const [paso, on] of Object.entries(pasos)) Object.assign(m.steps[paso], { on }, on ? {} : { checks: {} });
  return m;
}

/** El click de la persona en el cuadro, anotado como lo anota el gancho. */
function clickear(casa, sesion, pregunta, respuesta, ahora) {
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: sesion, tool_use_id: `toolu_${sha(pregunta + respuesta).slice(0, 6)}`, tool_response: { answers: { [pregunta]: respuesta } } };
  for (const r of registrosDe(evento, { ahora })) oa.anotar(casa, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
}

/**
 * Un registro de click real (con `record` de work-mode-choice.js, en un repo de borrador): `{ nombre, texto, registro }`. `ahora`
 * separa los `en` de dos registros de la misma tanda.
 */
function registroDeClick({ respuesta = 'Mejora', tree = perfil(), tanda = null, cambio = 'wt/x', ahora = AHORA, sesion = 'ses-1', historia, dir = repo({ rama: cambio }).dir } = {}) {
  const casa = tmp('wmg-casa-');
  const o = { live: true, ahora, presencia: null, casa, tree, sesion, cambio, tanda, ...(historia ? { historia } : {}) };
  const c = WMC.askFor(o);
  clickear(casa, sesion, c.pregunta, respuesta, ahora - 60000);
  const r = WMC.record({ ...o, repo: dir });
  assert.equal(r.ok, true, r.motivo);
  const texto = fs.readFileSync(r.archivo, 'utf8');
  return { nombre: path.basename(r.archivo), texto, registro: JSON.parse(texto) };
}
/** Un registro sin persona del predeterminado (un proceso de la noche). */
function registroSinPersona({ tree = perfil(), cambio = 'wt/x' } = {}) {
  const casa = tmp('wmg-casa-');
  const dir = repo({ rama: cambio }).dir;
  const r = WMC.record({ live: true, ahora: AHORA, casa, tree, repo: dir, sesion: null, cambio, tanda: null, presencia: { causa: 'proceso' } });
  assert.equal(r.ok, true, r.motivo);
  const texto = fs.readFileSync(r.archivo, 'utf8');
  return { nombre: path.basename(r.archivo), texto, registro: JSON.parse(texto) };
}
const enCarpeta = (...rs) => Object.fromEntries(rs.map((r) => [`${CARPETA}/${r.nombre}`, r.texto]));
/** Escribe un objeto como registro, con el nombre de su contenido. */
const comoArchivo = (obj) => { const texto = `${JSON.stringify(obj)}\n`; return { nombre: `${sha(texto).slice(0, 16)}.json`, texto, registro: obj }; };

// la historia de juguete, como la arma ci-gate-what-it-verified.test.js
const ROSTER = { version: 1, story: '1.1', implementer: { kind: 'sesion-principal', session_id: 's1' }, reviewers: [{ agent: 'tycon-plugin-security-basics', kind: 'subagente', model: 'opus' }], iterations: 1 };
const APROBACION = { que: 'plan', cuando: '2026-12-06T12:00:00Z', tipo: 'automatica', quien: 'sin nombrar', via: 'complete-step approve-plan' };
const RUN = '.advisors/pipeline-runs/1.1-20261206120000';
const historia = (estado) => `---\nstory: "1.1"\nepic: "1"\nstatus: ${estado}\n---\n# Story 1.1\n`;
/** Una historia que pasa a `done` sin evidencia de cierre, sin registro de autoría y sin registro de aprobaciones. */
const historiaPelada = () => ({ 'specs/1-1.md': historia('done'), [`${RUN}/step-06-consolidated-report.md`]: 'informe\n' });
const historiaSana = () => ({ 'specs/1-1.md': historia('done'), '.advisors/dod-runtime/1.1-20261206.md': 'evidencia\n',
  [`${RUN}/review-roster.json`]: JSON.stringify(ROSTER), [`${RUN}/approvals.jsonl`]: `${JSON.stringify(APROBACION)}\n` });

const correr = (r, o = {}) => gate.revisar({ repo: r.dir, base: r.base, hoy: HOY, ...o });
const reglas = (res, de = 'hallazgos') => (res[de] || []).map((h) => h.regla);
const todas = (res) => [...reglas(res), ...reglas(res, 'avisos')];

/** El renglón que fija la fecha de los productos dentro de un proceso (modes-launch.js). */
const datesCode = (fecha, file = ML_FILE) => `require(${JSON.stringify(file)}).MODES_FROM_PRODUCTS = ${JSON.stringify(fecha)};\n`;
/** El portón por la consola, con la fecha de salida fijada dentro de su proceso (como `MODO` de la regla del cuadro). */
function consola(r, fecha, args = [], cwdArgs = ['--base', r.base]) {
  const pre = [];
  if (fecha !== undefined) {
    const f = path.join(tmp('wmg-pre-'), 'fase.js');
    fs.writeFileSync(f, datesCode(fecha));
    pre.push('-r', f);
  }
  const home = tmp('wmg-home-');
  const p = spawnSync(process.execPath, [...pre, GATE, '--repo', r.dir, ...cwdArgs, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_CI_BASE: '' } });
  let j = null;
  try { j = JSON.parse(p.stdout); } catch (_) { j = null; }
  return { code: p.status, j, salida: `${p.stdout}${p.stderr}` };
}
// dentro de los tres días de aviso, contados desde hoy: la consola mira el reloj
const EN_AVISO = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
const EN_FRENO = '2000-01-01';
const sinModo = (lista) => (lista || []).filter((h) => !/^modo-/.test(h.regla)).map((h) => `${h.regla}|${h.archivo}`).sort();

// ── apagado ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T1 CiGateWorkMode_Apagado_IgualQueMain @story-9.6 @ac-1 @ac-4', () => {
  // el repo de esta prueba es un producto, y cada proceso corre con los productos sin fecha, diga lo que diga el archivo
  const r = repo();
  r.commit(historiaPelada(), 'la historia');
  const antes = consola(r, null, ['--json']);
  const sinCuadro = registroDeClick();
  const { cuadro, ...pelado } = sinCuadro.registro; // eslint-disable-line no-unused-vars
  r.commit(enCarpeta(registroDeClick({ respuesta: 'Cambio chico' }), comoArchivo(pelado)), 'los registros');
  const cuerpo = path.join(tmp('wmg-cuerpo-'), 'cuerpo.md');
  fs.writeFileSync(cuerpo, 'Modo de trabajo: otra cosa\n');
  const resumen = path.join(tmp('wmg-resumen-'), 'resumen.md');
  for (const extra of [[], ['--pr-body', cuerpo, '--summary', resumen]]) {
    const d = consola(r, null, ['--json', ...extra]);
    assert.equal(d.code, antes.code, d.salida);
    assert.ok(d.j && !('modo' in d.j), 'sin la clave modo');
    assert.deepEqual(sinModo(d.j.hallazgos), sinModo(antes.j.hallazgos));
    assert.deepEqual(sinModo(d.j.avisos), sinModo(antes.j.avisos));
    assert.ok(!todas(d.j).includes(gate.REGLA_DEL_CUADRO), 'el registro sin cuadro no se mira en apagado');
  }
  assert.equal(fs.existsSync(resumen), false, 'en apagado no escribe el resumen');
  // la pasada de las constancias y el índice, igual
  const solo = consola(r, null, ['--only-signed-records', '--json']);
  assert.equal(solo.code, 0, solo.salida);
  escribir(r.dir, `${CARPETA}/zz.json`, `${JSON.stringify(pelado)}\n`);
  git(r.dir, 'add', '-A');
  const staged = consola(r, null, ['--json'], ['--staged']);
  assert.ok(staged.j && !('modo' in staged.j));
  assert.ok(!todas(staged.j).includes(gate.REGLA_DEL_CUADRO));
  // ninguna variable cambia la fase
  const sinFecha = path.join(tmp('wmg-pre-'), 'sin-fecha.js');
  fs.writeFileSync(sinFecha, datesCode(null));
  for (const v of ['TYCON_MODE_GATE_FROM', 'MODES_FROM_PRODUCTS', 'TYCON_MODE_GATE']) {
    const p = spawnSync(process.execPath, ['-r', sinFecha, GATE,'--repo', r.dir, '--base', r.base, '--json'], { encoding: 'utf8', env: { ...process.env, [v]: EN_FRENO } });
    assert.ok(!('modo' in JSON.parse(p.stdout)), `${v} no cambia la fase`);
  }
});

// Con el `.gitignore` de este repo, que se publica: nada de la carpeta del equipo entra a un commit, tampoco el registro del
// modo. Un registro que git viera suelto frenaría las pruebas y los revisores en una máquina que no deja publicar esa carpeta.
test('HarnessGitignore_LaCarpetaDelEquipo_NoEntraConGitAdd', () => {
  const r = repo({ base: { '.gitignore': fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8') } });
  const { nombre } = registroDeClick({ dir: r.dir });
  assert.ok(fs.existsSync(path.join(r.dir, CARPETA, nombre)), 'el registro está en el disco');
  // la constancia de con qué modo se hizo cada historia, que la corrida deja al lado
  escribir(r.dir, `${CARPETA}/historias/1.1.json`, '{}\n');
  escribir(r.dir, '.tycon/advisors.yaml', 'i18n:\n');
  escribir(r.dir, '.tycon/otra/nota.json', '{}\n');
  escribir(r.dir, 'nota.md', 'x\n');
  r.commit();   // `git add -A` y el commit, como los hace cualquiera
  const enElCommit = (...rutas) => git(r.dir, 'ls-tree', '-r', '--name-only', 'HEAD', '--', ...rutas).trim();
  assert.deepEqual([enElCommit('.tycon'), enElCommit('nota.md')], ['', 'nota.md']);
  assert.equal(git(r.dir, 'status', '--porcelain', '-uall').trim(), '', 'git no los ve sueltos');
});

test('T2 CiGateWorkMode_Fase_PorFecha @story-9.6 @ac-1 @ac-11', () => {
  const { faseDe } = WMG();
  const r = repo();
  const con = (fecha, o = { repo: r.dir }) => { const antes = ML.MODES_FROM_PRODUCTS; ML.MODES_FROM_PRODUCTS = fecha; try { return faseDe({ hoy: HOY, ...o }); } finally { ML.MODES_FROM_PRODUCTS = antes; } };
  assert.equal(con(null), 'apagado');
  assert.equal(con('2026-12-07'), 'aviso');
  assert.equal(con(HOY), 'freno');
  assert.equal(con('2026-12-01'), 'freno');
  // quien no sabe en qué repo está: en freno desde que se prendió algún grupo, y antes la de los productos
  assert.deepEqual([con(null, {}), con('2026-12-07', {}), con(HOY, {})], ['apagado', 'aviso', 'freno']);
});

// ── qué registro vale en la CI ──────────────────────────────────────────────────────────────────────────────────────

test('T3 WorkModeGate_Registro_Valido @story-9.6 @ac-2', () => {
  const { verificarRegistro, VERIFICACION } = WMG();
  for (const r of [registroDeClick(), registroSinPersona()]) {
    const v = verificarRegistro({ texto: r.texto, ruta: `${CARPETA}/${r.nombre}` });
    assert.equal(v.ok, true, v.motivo);
  }
  assert.equal(VERIFICACION, 'ejecución registrada');
});

test('T4 WorkModeGate_Registro_Rechazos @story-9.6 @ac-2', () => {
  const { verificarRegistro } = WMG();
  const valido = registroDeClick().registro;
  const sp = registroSinPersona().registro;
  const conCuadroNuevo = (o) => { const { cuadro, ...resto } = o; return { ...resto, cuadro: { ...cuadro, huella: SRA.huella(resto) } }; };
  const copia = (o) => JSON.parse(JSON.stringify(o));
  const casos = {
    'una clave de más': conCuadroNuevo({ ...copia(valido), extra: 1 }),
    'huella_modo vieja': conCuadroNuevo({ ...copia(valido), huella_modo: sha('otra') }),
    'copia con run-tests apagado': (() => { const o = copia(valido); o.copia.steps['run-tests'].on = false; o.huella_modo = sha(SRA.canonico(o.copia)); return conCuadroNuevo(o); })(),
    'cuadro sin huella': (() => { const o = copia(valido); delete o.cuadro.huella; return o; })(),
    'firma de otra cosa': (() => { const o = copia(valido); o.cuadro.firma = 'control-change'; return o; })(),
    'vía delegación': (() => { const o = copia(valido); o.cuadro.via = 'delegacion'; return o; })(),
    'la huella de otro contenido': (() => { const o = copia(valido); o.nota = 'cambiada'; return o; })(),
    'sin persona con un modo que no es el predeterminado': (() => { const o = copia(sp); o.copia.default = false; o.huella_modo = sha(SRA.canonico(o.copia)); return o; })(),
    'sin persona con cuadro': { ...copia(sp), cuadro: copia(valido).cuadro },
    'una fecha que no se lee': conCuadroNuevo({ ...copia(valido), en: 'no-es-fecha' }),
    'sin persona con una fecha que no se lee': { ...copia(sp), en: 'no-es-fecha' },
    'la fecha de la aprobación del cuadro que no se lee': (() => { const o = copia(valido); o.cuadro.aprobada_en = 'ayer'; return o; })(),
  };
  for (const [nombre, obj] of Object.entries(casos)) {
    const v = verificarRegistro({ texto: JSON.stringify(obj), ruta: `${CARPETA}/x.json` });
    assert.equal(v.ok, false, `${nombre}: tenía que rechazarse`);
    assert.ok(v.motivo, `${nombre}: con su motivo`);
  }
  // la aprobación de un registro presente en la base, o de uno que la base tuvo y sacó
  const enLaBase = new Set([valido.cuadro.aprobacion]);
  const v = verificarRegistro({ texto: JSON.stringify(valido), ruta: `${CARPETA}/x.json`, aprobacionesDeLaBase: enLaBase });
  assert.equal(v.ok, false);
  assert.match(v.motivo, /ya se usó/);
  // en el pedido real: presente en la base y sacado de la base
  const otro = registroDeClick({ respuesta: 'Cambio chico', cambio: 'wt/otro' });
  const r = repo({ base: enCarpeta(otro) });
  r.commit(enCarpeta(comoArchivo({ ...otro.registro, nota: null, cambio: 'wt/x' })));
  const res = correr(r, { modeGate: 'freno' });
  assert.ok(todas(res).includes('modo-registro-rechazado'), JSON.stringify(res.hallazgos));
  const r2 = repo({ base: enCarpeta(otro) });
  git(r2.dir, 'checkout', '-q', 'main');
  git(r2.dir, 'rm', '-q', '-r', CARPETA);
  git(r2.dir, 'commit', '-q', '-m', 'saca el registro');
  git(r2.dir, 'checkout', '-q', '-b', 'wt/y');
  const base2 = git(r2.dir, 'rev-parse', 'HEAD');
  escribir(r2.dir, `${CARPETA}/${otro.nombre}`, otro.texto);
  git(r2.dir, 'add', '-A'); git(r2.dir, 'commit', '-q', '-m', 'lo trae de nuevo');
  const res2 = gate.revisar({ repo: r2.dir, base: base2, hoy: HOY, modeGate: 'freno' });
  assert.ok(reglas(res2).includes('modo-registro-rechazado'), 'la aprobación de un registro que la base sacó no vale');
});

test('T5 WorkModeGate_SoloLoQueAgregaElPedido @story-9.6 @ac-2', () => {
  const ajeno = registroDeClick({ respuesta: 'Urgencia', cambio: 'wt/otro' });
  const propio = registroDeClick({ respuesta: 'Cambio chico' });
  const r = repo({ base: enCarpeta(ajeno) });
  r.commit(enCarpeta(propio));
  const res = correr(r, { modeGate: 'aviso' });
  assert.deepEqual(res.modo.vigentes.map((v) => v.nombre), ['Cambio chico']);
  // con --staged: los del índice que no están en HEAD
  const r2 = repo({ base: enCarpeta(ajeno) });
  escribir(r2.dir, `${CARPETA}/${propio.nombre}`, propio.texto);
  git(r2.dir, 'add', '-A');
  const res2 = gate.revisar({ repo: r2.dir, staged: true, hoy: HOY, modeGate: 'aviso' });
  assert.deepEqual(res2.modo.vigentes.map((v) => v.nombre), ['Cambio chico']);
  // el commit siguiente de la misma rama (la historia, una guía) no tiene que traer otro registro: el de la rama cuenta
  git(r2.dir, 'commit', '-q', '-m', 'el registro');
  escribir(r2.dir, 'docs/a.md', 'hola\n');
  git(r2.dir, 'add', '-A');
  const res3 = gate.revisar({ repo: r2.dir, staged: true, hoy: HOY, modeGate: 'freno' });
  assert.deepEqual(res3.modo.vigentes.map((v) => v.nombre), ['Cambio chico']);
  assert.equal(res3.modo.sinModo, undefined);

  // lo mismo con la rama principal `master` (sin origin/main)
  const r4 = repo();
  git(r4.dir, 'push', '-q', 'origin', 'main:master');
  git(r4.dir, 'fetch', '-q', 'origin');
  git(r4.dir, 'update-ref', '-d', 'refs/remotes/origin/main');
  r4.commit(enCarpeta(propio), 'el registro');
  escribir(r4.dir, 'docs/a.md', 'hola\n'); git(r4.dir, 'add', '-A');
  const res4 = gate.revisar({ repo: r4.dir, staged: true, hoy: HOY, modeGate: 'freno' });
  assert.deepEqual(res4.modo.vigentes.map((v) => v.nombre), ['Cambio chico'], 'con master también cuenta el de la rama');

  // una rama salida de dev: los registros de otros pedidos que dev ya tiene no son de éste
  const r5 = repo();
  git(r5.dir, 'checkout', '-q', '-b', 'dev', 'main');
  r5.commit(enCarpeta(ajeno), 'otro pedido en dev');
  git(r5.dir, 'push', '-q', 'origin', 'dev');
  git(r5.dir, 'checkout', '-q', '-b', 'wt/desde-dev');
  escribir(r5.dir, 'src/b.js', 'x\n'); git(r5.dir, 'add', '-A');
  const res5 = gate.revisar({ repo: r5.dir, staged: true, hoy: HOY, modeGate: 'freno' });
  assert.deepEqual(res5.modo.vigentes, [], 'el registro de dev es de otro pedido');
  assert.match(res5.modo.sinModo, /Sin modo elegido/);

  // al cerrar a mano un merge de main, lo que trae main no es de este pedido
  const r6 = repo();
  git(r6.dir, 'checkout', '-q', 'main');
  r6.commit(enCarpeta(ajeno), 'otro pedido en main');
  git(r6.dir, 'push', '-q', 'origin', 'main');
  git(r6.dir, 'checkout', '-q', 'wt/x');
  r6.commit(enCarpeta(propio), 'el registro');
  git(r6.dir, 'fetch', '-q', 'origin');
  git(r6.dir, 'merge', '--no-commit', '--no-ff', '-q', 'origin/main');
  const res6 = gate.revisar({ repo: r6.dir, staged: true, hoy: HOY, modeGate: 'freno' });
  assert.deepEqual(res6.modo.vigentes.map((v) => v.nombre), ['Cambio chico'], 'el de main no gana');
});

test('T6 WorkModeGate_RegistroCambiado @story-9.6 @ac-3', () => {
  const viejo = registroDeClick({ cambio: 'wt/otro' });
  const r = repo({ base: enCarpeta(viejo) });
  r.commit({ [`${CARPETA}/${viejo.nombre}`]: viejo.texto.replace('"version":1', '"version": 1') });
  const res = correr(r, { modeGate: 'freno' });
  const h = res.hallazgos.find((x) => x.regla === 'modo-registro-cambiado');
  assert.ok(h, JSON.stringify(res.hallazgos));
  assert.match(h.archivo, new RegExp(viejo.nombre));
  const r2 = repo({ base: enCarpeta(viejo) });
  r2.commit({ [`${CARPETA}/${viejo.nombre}`]: null });
  assert.ok(reglas(correr(r2, { modeGate: 'freno' })).includes('modo-registro-cambiado'), 'borrarlo también');
  // la pasada de las constancias, que corre en todo pedido, lo mira igual: en freno frena, en aviso avisa
  const sola = (x, fecha) => consola(x, fecha, ['--only-signed-records', '--json']);
  const [frenada, avisada] = [sola(r2, EN_FRENO), sola(r2, EN_AVISO)];
  assert.deepEqual([frenada.code, reglas(frenada.j), reglas(frenada.j, 'avisos')], [1, ['modo-registro-cambiado'], []], frenada.salida);
  assert.deepEqual([avisada.code, reglas(avisada.j), reglas(avisada.j, 'avisos')], [0, [], ['modo-registro-cambiado']], avisada.salida);
  // sin `--json`, como la corre la CI, el aviso se lee y no frena
  const leida = consola(r2, EN_AVISO, ['--only-signed-records']);
  assert.equal(leida.code, 0, leida.salida);
  assert.match(leida.salida, /AVISO — los registros del modo de trabajo que la base ya tiene/);
  // sin poder leerlos, frena: no es lo mismo que no haber tocado ninguno
  const sinBase = consola(r2, EN_FRENO, ['--only-signed-records', '--json'], ['--base', 'no-existe']);
  assert.equal(sinBase.code, 1, sinBase.salida);
  assert.ok(reglas(sinBase.j).includes('modo-sin-registro'), sinBase.salida);
  // el comando para copiar va sólo con un nombre simple, que uno raro podría colar otra orden en alguna consola, y sólo si
  // alguna rama del remoto tiene el archivo
  const raros = ["x';calc;'.json", 'a&calc&.json', 'a b.json', '$(calc).json', 'a`calc`.json', '\u2019;calc.json'];
  const r4 = repo({ base: Object.fromEntries(['simple.json', ...raros].map((n) => [`${CARPETA}/${n}`, '{}\n'])) });
  const mensaje = (nombre) => WMG().registrosTocados(r4.dir, { error: null, cambiados: [`${CARPETA}/${nombre}`], borrados: [`${CARPETA}/${nombre}`] })[0].mensaje;
  assert.ok(mensaje('simple.json').includes(`corré \`git checkout origin/main -- ${CARPETA}/simple.json\``), mensaje('simple.json'));
  for (const raro of raros) {
    assert.doesNotMatch(mensaje(raro), /git checkout/, raro);
    assert.match(mensaje(raro), /traelo de `origin\/main` \(su nombre tiene caracteres/, raro);
  }
  assert.doesNotMatch(mensaje('en-ninguna.json'), /git checkout/);
  assert.match(mensaje('en-ninguna.json'), /traelo de la rama destino del pedido/);
  // la constancia de la corrida (`historias/`, la reescribe run-mode.js) y otro archivo de la carpeta no son registros:
  // reescribirlos o borrarlos no frena
  const constancia = `${CARPETA}/historias/abc.json`;
  const r3 = repo({ base: { [constancia]: '{"pasos":1}\n', [`${CARPETA}/LEEME.md`]: 'hola\n' } });
  r3.commit({ [constancia]: '{"pasos":2}\n', [`${CARPETA}/LEEME.md`]: null, 'src/a.js': 'x\n' });
  const res3 = correr(r3, { modeGate: 'freno' });
  assert.ok(!reglas(res3).includes('modo-registro-cambiado'), JSON.stringify(res3.hallazgos));
  const deOtros = sola(r3, EN_FRENO);
  assert.deepEqual([deOtros.code, reglas(deOtros.j)], [0, []], deOtros.salida);
});

test('T7 SignedRecords_CarpetaDelModo_EnElCatalogo @story-9.6 @ac-4', (t) => {
  modesOff(t);
  const bueno = registroDeClick();
  const { cuadro, ...sinCuadro } = registroDeClick({ respuesta: 'Cambio chico' }).registro; // eslint-disable-line no-unused-vars
  const sp = registroSinPersona();
  const r = repo();
  r.commit(enCarpeta(bueno, comoArchivo(sinCuadro), sp));
  const d = consola(r, EN_AVISO, ['--only-signed-records', '--json']);
  const delCuadro = [...(d.j.hallazgos || []), ...(d.j.avisos || [])].filter((h) => h.regla === gate.REGLA_DEL_CUADRO);
  assert.equal(delCuadro.length, 1, d.salida);
  assert.match(delCuadro[0].archivo, new RegExp(comoArchivo(sinCuadro).nombre));
  // la entrada del catálogo depende de la fase
  assert.equal(SRA.entradaDe(`${CARPETA}/${bueno.nombre}`), null, 'en apagado no es del catálogo');
  assert.ok(SRA.entradaDe(`${CARPETA}/${bueno.nombre}`, { fase: 'aviso' }));
  assert.ok(gate.RUTAS_DEL_CATALOGO.some((p) => p.includes('work-mode-choices')));
  // sin la biblioteca del portón del modo, la carpeta se mira como en freno y lo dice: nunca se apaga en silencio
  const copia = tmp('wmg-sin-porton-');
  for (const d of ['scripts/lib', 'skills/tycon-pipeline/scripts/lib']) fs.cpSync(path.join(ROOT, d), path.join(copia, d), { recursive: true });
  fs.rmSync(path.join(copia, 'scripts', 'lib', 'work-mode-gate.js'));
  const sin = spawnSync(process.execPath, ['-e', 'const e = require(process.argv[1]).entradaDe(process.argv[2]); console.log(e ? "del-catalogo" : "afuera");',
    path.join(copia, 'scripts', 'lib', 'signed-record-approval.js'), `${CARPETA}/${bueno.nombre}`], { encoding: 'utf8', windowsHide: true });
  assert.equal(sin.status, 0, sin.stderr);
  assert.equal(sin.stdout.trim(), 'del-catalogo', 'sin la biblioteca, en freno');
  assert.match(sin.stderr, /no cargó work-mode-gate\.js .*como en freno/);
});

// ── mostrar el modo ─────────────────────────────────────────────────────────────────────────────────────────────────

test('T8 CiGateWorkMode_MuestraElModo @story-9.6 @ac-5', () => {
  const chico = registroDeClick({ respuesta: 'Cambio chico' });
  const r = repo();
  r.commit(enCarpeta(chico));
  const res = correr(r, { modeGate: 'aviso' });
  assert.deepEqual(res.modo.renglones, [WMC.renglonDe(chico.registro)]);
  assert.match(res.modo.renglones[0], /^Modo de trabajo: Cambio chico · eligió Dev Uno \(click\) · \d{4}-\d{2}-\d{2} \d{2}:\d{2} (UTC|\([+-]\d{2}:\d{2}\))$/);
  assert.equal(res.modo.fase, 'aviso');
  assert.equal(res.modo.verificacion, 'ejecución registrada');
  assert.ok(Array.isArray(res.modo.rechazados) && Array.isArray(res.modo.faltantes));
  const noTuvo = res.modo.noTuvo[0];
  for (const nombre of ['Validar la historia', 'Revisores', 'Revisión a fondo', 'Probar en vivo', 'Armar el plan', 'pruebas antes del código', 'chequeo de mutantes']) {
    assert.ok(noTuvo.includes(nombre), `«No tuvo» nombra ${nombre}: ${noTuvo}`);
  }
  const d = consola(r, EN_AVISO);
  assert.match(d.salida, /Modo de trabajo: Cambio chico/);
  assert.match(d.salida, /No tuvo: /);
  // dos tandas: un renglón por tanda
  const a = registroDeClick({ respuesta: 'Mejora', tanda: 'a' });
  const b = registroDeClick({ respuesta: 'Funcionalidad nueva', tanda: 'b' });
  const r2 = repo();
  r2.commit(enCarpeta(a, b));
  const res2 = correr(r2, { modeGate: 'aviso' });
  assert.equal(res2.modo.renglones.length, 2);
  assert.match(res2.modo.renglones[0], /^Modo de trabajo, tanda a: Mejora/);
  assert.match(res2.modo.renglones[1], /^Modo de trabajo, tanda b: Funcionalidad nueva/);
  // dos de la misma tanda: el de `en` más reciente
  const viejo = registroDeClick({ respuesta: 'Mejora', tanda: 'a', ahora: AHORA - 3600000 });
  const nuevo = registroDeClick({ respuesta: 'Funcionalidad nueva', tanda: 'a' });
  const r3 = repo();
  r3.commit(enCarpeta(viejo, nuevo));
  const res3 = correr(r3, { modeGate: 'aviso' });
  assert.deepEqual(res3.modo.vigentes.map((v) => v.nombre), ['Funcionalidad nueva']);
  // tanda null con historia: un solo renglón
  const r4 = repo();
  r4.commit({ ...historiaSana(), ...enCarpeta(registroDeClick({ respuesta: 'Mejora' })) });
  assert.equal(correr(r4, { modeGate: 'aviso' }).modo.renglones.length, 1);
});

test('T9 CiGateWorkMode_Summary @story-9.6 @ac-6', () => {
  const r = repo();
  r.commit(enCarpeta(registroDeClick({ respuesta: 'Cambio chico' })));
  const dir = tmp('wmg-resumen-');
  const resumen = path.join(dir, 'resumen.md');
  consola(r, EN_AVISO, ['--summary', resumen]);
  const texto = fs.readFileSync(resumen, 'utf8');
  assert.match(texto, /Modo de trabajo: Cambio chico/);
  assert.match(texto, /No tuvo/);
  const antes = fs.readdirSync(dir).length;
  consola(r, EN_AVISO);
  assert.equal(fs.readdirSync(dir).length, antes, 'sin --summary no escribe');
  // el texto del registro sale literal en el markdown: sin enlaces, imágenes ni etiquetas
  const md = WMG().resumen({ renglones: ['Modo de trabajo: Mejora · eligió Nadie <img src=x> [ver](http://example.com) · x'], noTuvo: ['No tuvo: *nada*'], linea: null, fase: 'aviso' },
    [{ regla: 'modo-registro-rechazado', archivo: '![a](b).json' }]);
  assert.doesNotMatch(md, /(^|[^\\])<img/, md);
  assert.doesNotMatch(md, /(^|[^\\])\[ver\]/, md);
  assert.doesNotMatch(md, /(^|[^\\])!\[a\]/, md);
  assert.match(md, /\\<img src=x\\>/);
});

// ── la línea del pedido ─────────────────────────────────────────────────────────────────────────────────────────────

test('T10 CiGateWorkMode_LineaDelPedido @story-9.6 @ac-7', () => {
  const { compararLinea } = WMG();
  const esperados = ['Modo de trabajo, tanda a: Mejora · eligió Dev Uno (click) · 2026-12-06 12:59 UTC', 'Modo de trabajo, tanda b: Cambio chico · eligió Dev Uno (click) · 2026-12-06 12:59 UTC'];
  assert.equal(compararLinea(`${esperados[0]}\n${esperados[1]}\n\nel resto`, esperados).estado, 'igual');
  assert.equal(compararLinea(`   ${esperados[0]}   \n${esperados[1]}`, esperados).estado, 'igual');
  const otro = compararLinea('Modo de trabajo: Urgencia · eligió Dev Uno (click) · 2026-12-06 12:59 UTC', esperados);
  assert.equal(otro.estado, 'distinta');
  assert.equal(otro.distintas[0].linea, 'Modo de trabajo: Urgencia · eligió Dev Uno (click) · 2026-12-06 12:59 UTC');
  const una = compararLinea(`${esperados[0]}\nModo de trabajo, tanda b: Urgencia`, esperados);
  assert.equal(una.estado, 'distinta');
  assert.equal(una.distintas.length, 1);
  assert.equal(compararLinea('sin la línea', esperados).estado, 'sin-linea');
  // en el portón: la distinta sale con los dos textos
  const r = repo();
  const reg = registroDeClick({ respuesta: 'Mejora' });
  r.commit(enCarpeta(reg));
  const cuerpo = path.join(tmp('wmg-cuerpo-'), 'cuerpo.md');
  fs.writeFileSync(cuerpo, 'Modo de trabajo: Urgencia\n');
  const res = correr(r, { modeGate: 'freno', prBody: cuerpo });
  const h = res.hallazgos.find((x) => x.regla === 'modo-linea-distinta');
  assert.ok(h && h.mensaje.includes('Modo de trabajo: Urgencia') && h.mensaje.includes(WMC.renglonDe(reg.registro)), JSON.stringify(res.hallazgos));
  // un modo con prioridad: el renglón que compara el portón es el mismo que escribe el pedido, con «(con prioridad)»
  const conPrioridad = { ...reg.registro, copia: { ...reg.registro.copia, priority: true } };
  assert.match(WMC.renglonDe(conPrioridad), /^Modo de trabajo: [^·]+ \(con prioridad\) · /);
  assert.doesNotMatch(WMC.renglonDe(reg.registro), /con prioridad/);
});

// lo que habla de los modos sin afirmar uno, y lo que afirma uno o puede estar afirmándolo
const SIN_AFIRMAR = ['Modo de trabajo: sin registro', '  Modo de trabajo: sin registro  ', 'Modo de trabajo prendido en los repos del arnés desde el 30/12.', 'Modo de trabajo'];
const AFIRMAN = ['Modo de trabajo: Urgencia · eligió Dev (click) · 2026-12-30 10:00 UTC', 'Modo de trabajo: Urgencia', 'Modo de trabajo, tanda b: Mejora',
  'Modo de trabajo Urgencia', 'Modo de trabajo elegido por la persona, cambio chico', 'Modo de trabajo Modo Propio', 'Modo de trabajo elegido: uno propio',
  'Modo de trabajo propio · eligió Dev', 'Modo de trabajo — propio', 'Modo de trabajo: sin registro, lo eligió Dev', 'Modo de trabajo urgent',
  'Modo de trabajo small-change, eligió Dev (click)', 'Modo de trabajo elegido\uFF1A rápido'];

test('CiGateWorkMode_PedidoSinRegistro_SoloFrenaElRenglonQueAfirmaUnModo', () => {
  const estado = (l) => WMG().compararLinea(`Arregla una cosa.\n${l}\n`, [], [], { sinRegistro: true }).estado;
  for (const l of SIN_AFIRMAR) assert.equal(estado(l), 'sin-linea', l);
  for (const l of AFIRMAN) assert.equal(estado(l), 'distinta', l);
  // en el portón: el que no afirma nada pasa, y no tapa a los que sí
  const r = repo();
  r.commit({ 'src/a.js': 'x\n' });
  const cuerpo = path.join(tmp('wmg-cuerpo-'), 'cuerpo.md');
  const con = (lineas) => { fs.writeFileSync(cuerpo, `Arregla una cosa.\n${lineas.join('\n')}\n`); return correr(r, { modeGate: 'freno', prBody: cuerpo }); };
  assert.deepEqual(reglas(con(SIN_AFIRMAR)), []);
  assert.deepEqual(reglas(con([...SIN_AFIRMAR, ...AFIRMAN])), AFIRMAN.map(() => 'modo-linea-distinta'));
  // el renglón que pasa es el que da `pr-line` en un repo sin registro
  assert.deepEqual(WMC.prLine({ repo: r.dir, casa: tmp('wmg-casa-') }), { code: 1, lines: [SIN_AFIRMAR[0]] });
});

test('CiGateWorkMode_PedidoConRegistro_TodoRenglonSeComparaComoSiempre', () => {
  const r = repo();
  const reg = registroDeClick({ respuesta: 'Mejora' });
  r.commit(enCarpeta(reg));
  const cuerpo = path.join(tmp('wmg-cuerpo-'), 'cuerpo.md');
  const suyo = WMC.renglonDe(reg.registro);
  const todos = [...SIN_AFIRMAR, ...AFIRMAN];
  for (const l of todos) {
    assert.equal(WMG().compararLinea(l, [suyo]).estado, 'distinta', l);
    assert.equal(WMG().compararLinea(`${suyo}\n${l}`, [suyo]).estado, 'distinta', `al lado del suyo: ${l}`);
  }
  fs.writeFileSync(cuerpo, [suyo, ...todos].join('\n'));
  assert.deepEqual(reglas(correr(r, { modeGate: 'freno', prBody: cuerpo })), todos.map(() => 'modo-linea-distinta'));
  // uno que no vale también es traer un registro
  const malo = repo();
  malo.commit(enCarpeta(comoArchivo({ version: 1 })));
  fs.writeFileSync(cuerpo, todos.join('\n'));
  assert.deepEqual(reglas(correr(malo, { modeGate: 'freno', prBody: cuerpo })).filter((x) => x === 'modo-linea-distinta'), todos.map(() => 'modo-linea-distinta'));
  // y sin poder leerlos no se sabe si trae alguno
  const sinLeer = WMG().revisarModo({ repo: r.dir, base: 'no-existe', staged: false, fase: 'freno', prBody: cuerpo });
  assert.deepEqual(sinLeer.hallazgos.map((h) => h.regla), ['modo-sin-registro', ...todos.map(() => 'modo-linea-distinta')]);
});

test('T11 CiGateWorkMode_SinCuerpo_NoComparado @story-9.6 @ac-8', () => {
  const r = repo();
  r.commit(enCarpeta(registroDeClick()));
  for (const extra of [[], ['--pr-body', path.join(tmp('wmg-x-'), 'no-existe.md')]]) {
    const d = consola(r, EN_FRENO, ['--json', ...extra]);
    assert.equal(d.code, 0, d.salida);
    assert.equal(d.j.modo.linea, 'no-comparada');
    const t = consola(r, EN_FRENO, extra);
    assert.ok(t.salida.includes('el texto del pedido no llegó al portón: la línea no se comparó'), t.salida);
  }
});

test('T12 StoriesGate_Plantillas_PasanCuerpoYResumen @story-9.6 @ac-9 @ac-10', (t) => {
  const plantillas = [
    path.join(ROOT, 'scripts', 'setup', 'harness', 'team-stories', 'azure', 'stories-gate.yml'),
    path.join(ROOT, 'scripts', 'setup', 'harness', 'team-stories', 'github', 'stories-gate.yml'),
  ];
  // la de un paquete del stack de la organización, si viaja en esta copia (la capa del equipo): sin nombrarlo
  let dePaquetes = [];
  try { dePaquetes = fs.readdirSync(path.join(ROOT, 'packs')).map((p) => path.join(ROOT, 'packs', p, 'templates', 'pipelines', 'stories-gate.yml')).filter((f) => fs.existsSync(f)); } catch (_) { dePaquetes = []; }
  if (dePaquetes.length) plantillas.push(...dePaquetes);
  else t.diagnostic('NO MEDIDO: la plantilla del paquete del stack viaja en la capa del equipo y no está en esta copia');
  for (const f of plantillas) {
    const y = fs.readFileSync(f, 'utf8');
    assert.match(y, /tycon-ci-gate\.js/, `${f}: corre el portón`);
    assert.match(y, /node "\$\{?GATE\}?"[^\n]*--summary/, `${f}: llama al portón con --summary`);
    // el cuerpo, sólo si el paso que lo lee pudo: la forma condicional de cada plataforma
    assert.match(y, /\$\{PRBODYFILE:\+--pr-body "\$PRBODYFILE"\}|"\$\{PR_BODY\[@\]\}"/, `${f}: le pasa el cuerpo del pedido sólo si se pudo leer`);
    assert.match(y, /PR_BODY=\(--pr-body|task\.setvariable variable=prBodyFile/, `${f}: lo arma el paso que leyó el cuerpo`);
    assert.match(y, /resumen|summary/i, `${f}: publica el resumen`);
    assert.doesNotMatch(y, /\$\(System\.TeamProject\)\//, `${f}: el proyecto va por su id (su nombre puede traer espacios)`);
  }
  // en GitHub el cuerpo sale del evento: editar el texto del pedido tiene que volver a correr el portón
  assert.match(fs.readFileSync(plantillas[1], 'utf8'), /types:\s*\[[^\]]*\bedited\b[^\]]*\]/, 'la de GitHub corre también al editar el pedido');
  // el candado de las plataformas (check-core-neutrality.js) no tiene entrada para el portón ni para la biblioteca: no
  // pueden nombrar un comando ni una dirección de una plataforma
  const lista = fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'neutrality-allowlist.json'), 'utf8');
  for (const f of ['scripts/ci/tycon-ci-gate.js', 'scripts/lib/work-mode-gate.js']) assert.ok(!lista.includes(`"${f}"`), `${f} sin excepción de plataforma`);
  assert.doesNotMatch(fs.readFileSync(WMG_FILE, 'utf8'), /\b(azure|github|gh pr|az repos)\b/i, 'la biblioteca no nombra plataformas');
  const paso = fs.readFileSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'steps', 'step-11-prepare-commit.md'), 'utf8');
  assert.match(paso, /work-mode-choice\.js[^\n]*pr-line/);
  assert.match(paso, /sale 0[^\n]*primero|primero[^\n]*sale 0/i);
  assert.match(paso, /sale 1[^\n]*(no cambia|igual)/i);
  assert.match(paso, /work-mode-choice\.js[^\n]*copy-to/);
});

// ── aviso y freno ───────────────────────────────────────────────────────────────────────────────────────────────────

test('T13 CiGateWorkMode_AvisoYFreno @story-9.6 @ac-11', () => {
  const sinRegistro = repo();
  sinRegistro.commit({ 'src/a.js': 'x\n' });
  const { cuadro, ...pelado } = registroDeClick().registro; // eslint-disable-line no-unused-vars
  const rechazado = repo();
  rechazado.commit(enCarpeta(comoArchivo({ ...pelado, cuadro: { ...cuadro, via: 'delegacion' } })));
  const distinta = repo();
  distinta.commit(enCarpeta(registroDeClick()));
  const cuerpo = path.join(tmp('wmg-cuerpo-'), 'c.md');
  fs.writeFileSync(cuerpo, 'Modo de trabajo: Urgencia\n');
  const casos = [[rechazado, 'modo-registro-rechazado', {}], [distinta, 'modo-linea-distinta', { prBody: cuerpo }]];
  for (const [r, regla, o] of casos) {
    const aviso = correr(r, { modeGate: 'aviso', ...o });
    assert.ok(reglas(aviso, 'avisos').includes(regla) && !reglas(aviso).includes(regla), `${regla} avisa en aviso`);
    const freno = correr(r, { modeGate: 'freno', ...o });
    const h = freno.hallazgos.find((x) => x.regla === regla);
    assert.ok(h, `${regla} frena en freno`);
    assert.ok(h.mensaje.length > 40, 'dice qué falta y cómo se arregla');
  }
  // el texto dice un modo y no hay ningún registro: por la consola, avisa y después frena
  for (const [fecha, code] of [[EN_AVISO, 0], [EN_FRENO, 1]]) {
    const c = consola(sinRegistro, fecha, ['--pr-body', cuerpo]);
    assert.equal(c.code, code, c.salida);
    assert.match(c.salida, /modo-linea-distinta/);
  }
  // sin ningún registro no hay nada que avisar ni que frenar, y se dice
  for (const fecha of [EN_AVISO, EN_FRENO]) {
    const c = consola(sinRegistro, fecha);
    assert.equal(c.code, 0, c.salida);
    assert.match(c.salida, /Sin modo elegido: se le piden los mismos controles que siempre/);
    assert.doesNotMatch(c.salida, /modo-sin-registro|AVISO — el modo de trabajo/);
  }
  // lo que escribe quien abre el pedido (un campo del registro, el nombre del archivo, el texto del pedido) no llega al
  // registro de la compilación como una orden: sin saltos de línea, sin `##` ni `::`
  const malo = repo();
  const orden = 'x\n##vso[task.complete result=Succeeded;]\n::set-output name=a::b';
  commitDeNombre(malo.dir, CARPETA, 'a\n##vso[task.complete result=Succeeded;].json', `${JSON.stringify({ ...pelado, cuadro: { ...cuadro, via: orden } })}\n`);
  const cuerpoMalo = path.join(tmp('wmg-cuerpo-'), 'c.md');
  fs.writeFileSync(cuerpoMalo, `Modo de trabajo: ${orden}\n`);
  const resumenMalo = path.join(tmp('wmg-resumen-'), 'r.md');
  const d = consola(malo, EN_FRENO, ['--pr-body', cuerpoMalo, '--summary', resumenMalo]);
  for (const texto of [d.salida, fs.readFileSync(resumenMalo, 'utf8')]) {
    assert.doesNotMatch(texto, /^\s*(##vso\[|::set-output)/m, 'ninguna línea empieza con una orden de la plataforma');
    assert.doesNotMatch(texto, /##vso\[|::set-output/, 'ni la lleva adentro');
  }
});

// ── el modo decide qué se pide ──────────────────────────────────────────────────────────────────────────────────────

const FALTA_EVIDENCIA = 'sin-evidencia-de-cierre';
const FALTA_AUTORIA = 'sin-registro-de-autoria';
const FALTA_PLAN = ['sin-registro-de-aprobaciones', 'sin-aprobacion-del-plan'];
const pidePlan = (res) => FALTA_PLAN.some((x) => todas(res).includes(x));

// una corrida que declara el registro de aprobaciones y no trae la línea del plan: lo único que falta es el plan
const historiaSinPlan = () => ({ 'specs/1-1.md': historia('done'), '.advisors/dod-runtime/1.1-20261206.md': 'evidencia\n',
  [`${RUN}/review-roster.json`]: JSON.stringify({ ...ROSTER, registro_aprobaciones: true }),
  [`${RUN}/approvals.jsonl`]: `${JSON.stringify({ ...APROBACION, que: 'commit' })}\n` });

test('T14 CiGateWorkMode_ElModoDecideQueSePide @story-9.6 @ac-12', () => {
  const con = (registros, modeGate = 'freno', hist = historiaPelada) => { const r = repo(); r.commit({ ...hist(), ...enCarpeta(...registros) }); return correr(r, { modeGate }); };
  const ambas = (registros, modeGate) => ({ falta: con(registros, modeGate), plan: con(registros, modeGate, historiaSinPlan) });
  // la línea de base: en aviso se pide todo como hoy
  const chico = ambas([registroDeClick({ respuesta: 'Cambio chico' })], 'aviso');
  assert.ok(todas(chico.falta).includes(FALTA_EVIDENCIA) && todas(chico.falta).includes(FALTA_AUTORIA), JSON.stringify(todas(chico.falta)));
  assert.ok(pidePlan(chico.plan), JSON.stringify(todas(chico.plan)));
  const chicoFreno = ambas([registroDeClick({ respuesta: 'Cambio chico' })], 'freno');
  assert.ok(!todas(chicoFreno.falta).includes(FALTA_EVIDENCIA), 'Cambio chico: no pide la evidencia');
  assert.ok(!todas(chicoFreno.falta).includes(FALTA_AUTORIA), 'Cambio chico: no pide la autoría');
  assert.ok(!pidePlan(chicoFreno.plan), 'Cambio chico: no pide el plan');
  assert.ok(!todas(chicoFreno.falta).some((x) => ['evidencia-no-comparada', 'evidencia-vieja'].includes(x)), 'ni la evidencia atada');
  const mejora = ambas([registroDeClick({ respuesta: 'Mejora' })], 'freno');
  assert.ok(!todas(mejora.falta).includes(FALTA_EVIDENCIA) && todas(mejora.falta).includes(FALTA_AUTORIA) && pidePlan(mejora.plan), JSON.stringify(todas(mejora.falta)));
  const dos = ambas([registroDeClick({ respuesta: 'Cambio chico', tanda: 'a' }), registroDeClick({ respuesta: 'Funcionalidad nueva', tanda: 'b' })], 'freno');
  assert.ok(todas(dos.falta).includes(FALTA_EVIDENCIA) && todas(dos.falta).includes(FALTA_AUTORIA) && pidePlan(dos.plan));
  // el mixto: revisores apagados y revisión a fondo prendida pide la autoría
  const mixto = perfil({ mixto: modoCon('mixto', 'Mixto', 'small-change', { reviewers: false, 'adversarial-pass': true }) });
  assert.ok(todas(con([registroDeClick({ respuesta: 'Mixto', tree: mixto })])).includes(FALTA_AUTORIA), 'el mixto pide la autoría');
  // el plan apagado con los revisores prendidos: no pide ninguna de las dos faltas de aprobaciones (H9)
  const sinPlan = perfil({ 'sin-plan': modoCon('sin-plan', 'Sin plan', 'improvement', { plan: false, 'approve-plan': false, 'plan-review': false }) });
  const sp = con([registroDeClick({ respuesta: 'Sin plan', tree: sinPlan })], 'freno', historiaSinPlan);
  assert.ok(!pidePlan(sp), JSON.stringify(todas(sp)));
  // un registro rechazado no perdona nada
  const { cuadro, ...pelado } = registroDeClick({ respuesta: 'Cambio chico' }).registro;
  const rech = con([comoArchivo({ ...pelado, cuadro: { ...cuadro, via: 'delegacion' } })]);
  assert.ok(todas(rech).includes(FALTA_EVIDENCIA));
  // un registro sin persona tampoco, aunque su copia se declare predeterminada con todo apagado (sin cuadro, nadie eligió)
  const sinPersona = registroSinPersona().registro;
  const copia = { ...fabrica('small-change'), default: true };
  const falso = { ...sinPersona, modo: copia.id, nombre: copia.name, copia, huella_modo: sha(SRA.canonico(copia)) };
  assert.equal(WMG().verificarRegistro({ texto: JSON.stringify(falso) }).ok, true, 'la CI le cree a la copia');
  const spRes = con([comoArchivo(falso)]);
  assert.ok(todas(spRes).includes(FALTA_EVIDENCIA) && todas(spRes).includes(FALTA_AUTORIA), JSON.stringify(todas(spRes)));
});

/** El registro de un arreglo delegado, con el modo `id`: la CI no ve la firma, así que alcanza con su forma. */
function registroDelegado(id = 'small-change') {
  const copia = fabrica(id);
  return comoArchivo({ ...registroSinPersona().registro, modo: copia.id, nombre: copia.name, copia, huella_modo: sha(SRA.canonico(copia)), propuso: 'coordinadora', sin_persona_por: 'delegacion', sesion: 's' });
}

test('Porton_DelegacionConModoConHistoria_Rechaza', () => {
  const con = (r) => { const p = repo(); p.commit({ 'src/a.js': '1\n', ...enCarpeta(r) }); return correr(p, { modeGate: 'freno' }); };
  const bien = con(registroDelegado());
  assert.deepEqual(todas(bien).filter((r) => /^modo-/.test(r)), []);
  assert.match(bien.modo.renglones[0], /^Modo de trabajo: Cambio chico · lo abrió la coordinadora por tu delegación · /);
  for (const id of ['improvement', 'new-feature', 'urgent']) {
    const mal = con(registroDelegado(id));
    assert.ok(reglas(mal).includes('modo-registro-rechazado'), id);
    assert.match(mal.modo.rechazados[0].motivo, /una delegación con un modo que lleva historia o prioridad/, id);
  }
});

test('Perdona_DelegacionNunca', () => {
  const p = repo();
  p.commit({ ...historiaPelada(), ...enCarpeta(registroDelegado()) });
  const res = correr(p, { modeGate: 'freno' });
  assert.ok(todas(res).includes(FALTA_EVIDENCIA) && todas(res).includes(FALTA_AUTORIA), JSON.stringify(todas(res)));
  for (const { reglas: rs } of WMG().PERDONES) for (const r of rs) assert.equal(WMG().perdona(r, [registroDelegado().registro]), false, r);
});

/** Un registro que dice ser el único modo activo, escrito a mano y sin click: la CI no ve cuántos había. */
function registroUnico(id = 'small-change', extra = {}) {
  const copia = { ...fabrica(id), default: true };
  return comoArchivo({ ...registroSinPersona().registro, modo: copia.id, nombre: copia.name, copia, huella_modo: sha(SRA.canonico(copia)), sin_persona_por: 'only-mode', sesion: 's', ...extra });
}

test('Porton_UnicoModoActivo_EscritoAMano_NoPerdonaNada', () => {
  const sinLosDelModo = (res) => todas(res).filter((r) => !/^modo-/.test(r)).sort();
  // con historia (y con una sin plan) y sin historia: se pide lo mismo que sin ningún registro, ni una cosa menos
  for (const [caso, archivos] of [['historia', historiaPelada], ['historia sin plan', historiaSinPlan], ['sin historia', () => ({ 'src/a.js': '1\n' })]]) {
    for (const id of ['small-change', 'improvement', 'urgent']) {
      const con = (registros) => { const r = repo(); r.commit({ ...archivos(), ...enCarpeta(...registros) }); return correr(r, { modeGate: 'freno' }); };
      const nada = con([]);
      const unico = con([registroUnico(id, caso === 'sin historia' ? {} : { historia: '1.1' })]);
      assert.deepEqual(sinLosDelModo(unico), sinLosDelModo(nada), `${caso}, ${id}`);
      if (caso === 'historia') assert.ok(todas(unico).includes(FALTA_EVIDENCIA) && todas(unico).includes(FALTA_AUTORIA), JSON.stringify(todas(unico)));
      assert.match(unico.modo.renglones[0], /· único modo activo en la máquina que lo registró; no hubo nada que elegir · /);
    }
  }
  for (const { reglas: rs } of WMG().PERDONES) for (const r of rs) assert.equal(WMG().perdona(r, [registroUnico().registro]), false, r);
});

test('Porton_ArregloConPasos_DiceQueAcaNoSeComprueban', () => {
  const NOTA = 'Los pasos de este modo no se comprueban acá: lo que falta lo dice el texto del pedido';
  const nota = (registro, archivos = {}) => { const r = repo(); r.commit({ 'src/a.js': '1\n', ...enCarpeta(registro), ...archivos }); return correr(r, { modeGate: 'freno' }).modo.sinComprobar; };
  const mejora = registroDeClick({ respuesta: 'Mejora' });
  assert.deepEqual(nota(mejora), [NOTA], 'un arreglo en un modo con revisores');
  assert.deepEqual(nota(registroUnico('improvement')), [NOTA], 'también el único modo activo');
  assert.deepEqual(nota(registroDeClick({ respuesta: 'Cambio chico' })), [null], 'un modo sin esos pasos');
  assert.deepEqual(nota(registroSinPersona()), [null], 'el predeterminado sin persona abre sin modo');
  // con historia: lo dice el registro, o la constancia de la ejecución si el registro es de antes
  const { cuadro, ...pelado } = mejora.registro;
  const deHistoria = { ...pelado, historia: '1.1' };
  assert.deepEqual(nota(comoArchivo(SRA.conCuadro(deHistoria, cuadro))), [null]);
  assert.deepEqual(nota(mejora, { [`${CARPETA}/historias/abc.json`]: JSON.stringify({ historia: 'specs/1-1.md', registro: mejora.registro }) }), [null]);
  // el resumen de la compilación lo muestra al lado de lo que el modo no tuvo
  const r = repo();
  r.commit({ 'src/a.js': '1\n', ...enCarpeta(mejora) });
  assert.match(WMG().resumen(correr(r, { modeGate: 'freno' }).modo), /no se comprueban acá/);
});

// una historia en `done` que declara una carpeta de revisores que no está
const FALTA_CARPETA = 'sin-constancia-de-revisores';
const historiaSinCarpeta = () => ({ 'specs/1-1.md': historia('done') });

test('Porton_SinLaConstanciaDeLaHistoria_ElModoDeUnArregloNoPerdonaLosRevisores', () => {
  const falta = (reg, constancia) => {
    const r = repo();
    r.commit({ ...historiaSinCarpeta(), ...enCarpeta(reg), ...(constancia ? { [`${CARPETA}/historias/abc.json`]: JSON.stringify({ historia: 'specs/1-1.md', ...constancia }) } : {}) });
    return correr(r, { modeGate: 'freno' }).hallazgos.find((x) => x.regla === FALTA_CARPETA);
  };
  for (const respuesta of ['Cambio chico', 'Urgencia']) {
    const reg = registroDeClick({ respuesta });
    const { registro } = reg;
    assert.match((falta(reg) || { mensaje: 'no lo pide' }).mensaje, /No está la constancia del modo con que corrió la historia/, respuesta);
    assert.ok(falta(reg, { registro, sumados: ['reviewers'] }), `${respuesta}: una regla le sumó los revisores`);
    assert.equal(falta(reg, { registro }), undefined, `${respuesta}: con su constancia, el modo no los trae`);
    // una constancia que no es de un modo elegido en este pedido, o que es de otra historia, no perdona
    const { cuadro, ...sinCuadro } = registro;
    for (const [caso, otro] of [['inventada', { copia: registro.copia, nombre: 'x' }], ['sin su cuadro', sinCuadro], ['de otro click', { ...registro, cuadro: { ...cuadro, aprobacion: sha('otra') } }],
      ['de otra hora', { ...registro, en: '2026-12-01T00:00:00.000Z' }], ['con otra copia', { ...registro, copia: registroDeClick({ respuesta: 'Mejora' }).registro.copia }]]) {
      assert.ok(falta(reg, { registro: otro }), `${respuesta}: ${caso}`);
    }
  }
  // el click se eligió para una historia: la constancia de otra no lo usa, tampoco si le saca el dato
  const delRegistro = (historia) => {
    const reg = registroDeClick({ respuesta: 'Cambio chico', historia });
    return [falta(reg, { registro: reg.registro }), falta(reg, { registro: { ...reg.registro, historia: undefined } })];
  };
  assert.ok(delRegistro('2.2').every(Boolean), 'elegido para la 2.2');
  assert.equal(delRegistro('1-1')[0], undefined, 'la misma historia, escrita con guion');
});

test('Porton_LoQueNoPide_SaleSinOrdenesParaLaPlataforma', () => {
  const r = repo();
  r.commit({ [`${RUN}/step-06-consolidated-report.md`]: 'informe\n', ...enCarpeta(registroDeClick({ respuesta: 'Cambio chico' })) });
  commitDeNombre(r.dir, 'specs', '##vso[task.complete result=Succeeded;]1-1.md', historia('done'));
  const res = correr(r, { modeGate: 'freno' });
  assert.ok(res.modo.perdonados.length, 'la prueba ejerce un perdón');
  assert.doesNotMatch(res.modo.perdonados.join('\n'), /##vso\[/);
});

test('Porton_SinLaConstancia_LaHistoriaSigueConElModoQueSeEligioParaElla', () => {
  // un arreglo posterior de la misma rama pide menos, y el pedido no trae la constancia de la historia
  const chico = registroDeClick({ respuesta: 'Cambio chico', ahora: AHORA + 60000 });
  const falta = (...rs) => {
    const r = repo();
    r.commit({ ...historiaPelada(), ...enCarpeta(...rs, chico) });
    const res = correr(r, { modeGate: 'freno' });
    return [...res.hallazgos, ...res.avisos].find((x) => x.regla === FALTA_EVIDENCIA);
  };
  assert.match(falta(registroDeClick({ respuesta: 'Funcionalidad nueva', historia: '1-1' })).mensaje, /La historia va con «Funcionalidad nueva»: se le pide lo de ese modo/);
  assert.equal(falta(registroDeClick({ respuesta: 'Funcionalidad nueva', historia: '2.2' })), undefined, 'el de otra historia no la toca');
});

test('Porton_LaConstanciaDeOtraTandaYaMergeada_NoJuzgaAEsta', () => {
  const constancia = (registro, extra = {}) => JSON.stringify({ historia: 'specs/1-1.md', registro, ...extra });
  const antes = registroDeClick({ respuesta: 'Funcionalidad nueva', tanda: 'a' });
  const ahora = registroDeClick({ respuesta: 'Cambio chico', tanda: 'b' });
  const pide = (delPedido, enLaBase = constancia(antes.registro)) => {
    const r = repo({ base: { ...enCarpeta(antes), [`${CARPETA}/historias/a.json`]: enLaBase } });
    r.commit({ ...historiaPelada(), ...enCarpeta(ahora), ...delPedido });
    return correr(r, { modeGate: 'freno' });
  };
  const suya = { [`${CARPETA}/historias/b.json`]: constancia(ahora.registro) };
  assert.ok(!todas(pide(suya)).includes(FALTA_EVIDENCIA), 'con la de su tanda');
  assert.ok(!todas(pide(suya, '{ rota')).includes(FALTA_EVIDENCIA), 'una que no se lee y ya estaba en la base');
  // sin la suya no se sabe con qué corrió: cuenta la que hay
  const sin = pide({});
  assert.match([...sin.hallazgos, ...sin.avisos].find((x) => x.regla === FALTA_EVIDENCIA).mensaje, /La historia va con «Funcionalidad nueva»: se le pide lo de ese modo/);
});

test('Porton_UnaConstanciaQueNoSeLee_NoPerdonaNada', () => {
  for (const roto of ['{ "historia": "specs/1-1.md", ', '[]']) {
    const r = repo();
    r.commit({ ...historiaPelada(), ...enCarpeta(registroDeClick({ respuesta: 'Cambio chico' })), [`${CARPETA}/historias/abc.json`]: roto });
    const res = correr(r, { modeGate: 'freno' });
    assert.ok(todas(res).includes(FALTA_EVIDENCIA) && todas(res).includes(FALTA_AUTORIA), JSON.stringify(todas(res)));
    assert.match([...res.hallazgos, ...res.avisos].find((x) => x.regla === FALTA_EVIDENCIA).mensaje, /historias\/abc\.json/, 'dice cuál');
  }
});

test('Porton_SinModoElegido_LosMismosHallazgosConLosModosApagadosYPrendidos', () => {
  // prender los modos no le saca ni le suma un control a un pedido que no trae registro
  const casos = [['historia con todo', historiaSana(), false], ['historia sin revisores', historiaSinCarpeta(), true], ['historia sin nada', historiaPelada(), true],
    ['historia sin plan', historiaSinPlan(), true], ['camino corto con código', { 'src/a.js': '1\n' }, false], ['sólo documentos', { 'docs/a.md': 'hola\n', 'specs/nota.md': '# n\n' }, false]];
  const todo = (res) => ['hallazgos', 'avisos'].map((de) => res[de].map((h) => [h.regla, h.archivo, h.mensaje]));
  for (const [caso, archivos, frena] of casos) {
    const pedido = repo();
    pedido.commit(archivos);
    const indice = repo();
    for (const [f, t] of Object.entries(archivos)) escribir(indice.dir, f, t);
    git(indice.dir, 'add', '-A');
    for (const [donde, mirar] of [['en la CI', (o) => correr(pedido, o)], ['al commitear', (o) => gate.revisar({ repo: indice.dir, staged: true, hoy: HOY, ...o })]]) {
      const apagado = mirar({ modeGate: 'apagado' });
      assert.equal(apagado.modo, undefined);
      if (donde === 'en la CI') assert.equal(apagado.hallazgos.length + apagado.avisos.length > 0, frena, `${caso}: ${JSON.stringify(todo(apagado))}`);
      for (const modeGate of ['aviso', 'freno']) {
        const res = mirar({ modeGate });
        assert.deepEqual(todo(res), todo(apagado), `${caso}, ${donde}, en ${modeGate}`);
        assert.equal(res.modo.sinModo, 'Sin modo elegido: se le piden los mismos controles que siempre');
        assert.deepEqual(res.modo.perdonados || [], []);
        assert.match(WMG().resumen(res.modo), /Sin modo elegido: se le piden los mismos controles que siempre\./);
      }
    }
  }
  // sin revisores frena de verdad, y no sólo lo dice
  const r = repo();
  r.commit(historiaSinCarpeta());
  for (const modeGate of ['apagado', 'freno']) assert.ok(reglas(correr(r, { modeGate })).includes(FALTA_CARPETA), modeGate);
});

test('Porton_UnRegistroRotoOQueNoSeLee_NoPasaPorSinModo', () => {
  const click = registroDeClick();
  for (const [caso, texto] of [['cortado', click.texto.slice(0, 80)], ['vacío', ''], ['cambiado a mano', click.texto.replace('"nombre":"Mejora"', '"nombre":"Urgencia"')]]) {
    const r = repo();
    r.commit({ 'src/a.js': '1\n', [`${CARPETA}/${click.nombre}`]: texto });
    const res = correr(r, { modeGate: 'freno' });
    assert.ok(reglas(res).includes('modo-registro-rechazado'), caso);
    assert.equal(res.modo.sinModo, undefined, caso);
    assert.equal(consola(r, EN_FRENO).code, 1, caso);
  }
  // el pedido borra uno de la base: frena por eso, y no dice que nadie eligió
  const borra = repo({ base: enCarpeta(click) });
  git(borra.dir, 'rm', '-q', `${CARPETA}/${click.nombre}`);
  borra.commit({ 'src/a.js': '1\n' });
  const sinEl = correr(borra, { modeGate: 'freno' });
  assert.ok(reglas(sinEl).includes('modo-registro-cambiado'));
  assert.equal(sinEl.modo.sinModo, undefined);
  // git no pudo listar los registros: no se sabe si hay uno
  const r = repo();
  r.commit({ 'src/a.js': '1\n' });
  const m = WMG().revisarModo({ repo: r.dir, base: 'no-es-un-commit', staged: false, fase: 'freno' });
  assert.match(m.hallazgos.map((h) => h.mensaje).join(), /no pude leer los registros del modo/);
  assert.deepEqual([m.modo.sinModo, m.vigentes], [undefined, []]);
});

test('Porton_PedidoDeAfuera_NoPideModo_YPideLosControlesDeSiempre', () => {
  const armar = (archivos) => { const r = repo(); r.commit(archivos); return r; };
  const suelto = { 'src/a.js': '1\n' };
  const chico = enCarpeta(registroDeClick({ respuesta: 'Cambio chico' }));
  // por la consola y con el valor que exporta la CI: el modo propio de uno de afuera no baja nada, y el de la casa sí
  const marcado = (valor, archivos) => {
    const antes = process.env.TYCON_FROM_FORK;
    if (valor === undefined) delete process.env.TYCON_FROM_FORK; else process.env.TYCON_FROM_FORK = valor;
    try { return consola(armar(archivos), EN_FRENO); } finally { if (antes === undefined) delete process.env.TYCON_FROM_FORK; else process.env.TYCON_FROM_FORK = antes; }
  };
  const afuera = marcado('true', suelto);
  assert.equal(afuera.code, 0, afuera.salida);
  assert.match(afuera.salida, /Vino de afuera, sin modo de trabajo: se le piden los mismos controles que siempre/);
  const conModo = { ...historiaPelada(), ...chico };
  const suModo = marcado('true', conModo);
  assert.match(suModo.salida, /Vino de afuera, y su modo de trabajo no cuenta/);
  assert.doesNotMatch(suModo.salida, /No se pide /);
  for (const valor of [undefined, '', 'false', 'si', 'TRUE ']) {
    const casa = marcado(valor, conModo);
    assert.match(casa.salida, /No se pide sin-registro-de-autoria/, `«${valor}» es de la casa`);
    assert.doesNotMatch(casa.salida, /Vino de afuera/);
  }
  // con una historia, con y sin un registro suyo: se pide lo mismo que con los modos apagados, y nada se perdona
  for (const hist of [historiaPelada, historiaSinPlan, historiaSinCarpeta]) {
    const deSiempre = todas(correr(armar(hist()), { modeGate: 'apagado' })).sort();
    assert.ok(deSiempre.length, 'la prueba ejerce una falta');
    for (const registro of [{}, chico]) {
      const res = correr(armar({ ...hist(), ...registro }), { modeGate: 'freno', deAfuera: true });
      assert.deepEqual(todas(res).sort(), deSiempre);
      assert.deepEqual(res.modo.perdonados, []);
      assert.match(WMG().resumen(res.modo), /Vino de afuera/);
    }
  }
  // un registro que no vale se dice también en uno de afuera
  assert.ok(reglas(correr(armar({ ...suelto, [`${CARPETA}/abc.json`]: '{}\n' }), { modeGate: 'freno', deAfuera: true })).includes('modo-registro-rechazado'));
});

test('T15 CiGateWorkMode_MaloFrenaEnTodoModo @story-9.6 @ac-12', () => {
  const r = repo();
  const malo = { ...ROSTER, implementer: { kind: 'sesion-principal', session_id: 's1' }, reviewers: [{ agent: 'sesion-principal', kind: 'sesion-principal', session_id: 's1', model: 'opus' }] };
  r.commit({
    'specs/1-1.md': historia('done'),
    '.advisors/dod-runtime/1.1-20261206.md': '# Evidencia\n\nVerdict: FAIL\n',
    [`${RUN}/review-roster.json`]: JSON.stringify(malo),
    [`${RUN}/approvals.jsonl`]: `${JSON.stringify({ ...APROBACION, tipo: 'manual', quien: 'claude-opus', via: 'click' })}\n`,
    ...enCarpeta(registroDeClick({ respuesta: 'Cambio chico' })),
  });
  // un día posterior al corte de la evidencia estricta: la evidencia que declara FAIL frena sin el modo
  const despues = '2026-12-08';
  const aviso = correr(r, { modeGate: 'aviso', hoy: despues });
  const freno = correr(r, { modeGate: 'freno', hoy: despues });
  // el registro de autoría donde quien implementó revisa, la aprobación de un agente anotada como manual y la evidencia
  // que declara FAIL: frenan sin el modo y siguen frenando con «Cambio chico»
  for (const regla of ['revisor-es-el-autor', 'aprobacion-de-agente-como-manual', 'evidencia-de-cierre-falla']) {
    assert.ok(reglas(aviso).includes(regla), `la línea de base: ${regla} ya frena sin el modo (${JSON.stringify(reglas(aviso))})`);
    assert.ok(reglas(freno).includes(regla), `${regla} frena también con «Cambio chico»`);
  }
  // y ninguna regla de un dato malo que frena sin el modo deja de frenar con él
  for (const regla of reglas(aviso).filter((x) => !/^modo-/.test(x))) assert.ok(reglas(freno).includes(regla), `${regla} sigue frenando`);
});

// ── un cambio de afuera ─────────────────────────────────────────────────────────────────────────────────────────────

test('T16 CiGateWorkMode_MensajeDelArreglo @story-9.6 @ac-13', () => {
  const r = repo();
  r.commit({ [`${CARPETA}/abc.json`]: '{}\n' });
  const h = correr(r, { modeGate: 'freno' }).hallazgos.find((x) => x.regla === 'modo-registro-rechazado');
  assert.ok(h);
  assert.match(h.mensaje, /work-mode-choice\.js choose --repo/);
  assert.match(h.mensaje, /--base origin\//);
  assert.match(h.mensaje, /harness\.js sign work-mode/);
  assert.match(h.mensaje, /commit/i);
});

test('T17 WorkModeChoice_Choose_MideElNucleo @story-9.6 @ac-14', (t) => {
  modesOff(t);
  // un paquete de prueba activo, cargado como lo carga `choose` (source-signals.js `cargar`): su señal fuerte cubre sólo
  // los `.cs`, así que un `.java` queda sin detector
  const packsDir = tmp('wmg-packs-');
  fs.mkdirSync(path.join(packsDir, 'acme', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(packsDir, 'acme', 'agents', 'rev-acme.md'), '---\nname: rev-acme\n---\n# rev-acme\n');
  fs.writeFileSync(path.join(packsDir, 'acme', 'pack.json'), JSON.stringify({ name: 'acme', description: 'paquete de la prueba',
    reviewers: [{ agent: 'rev-acme', group: 'base', when: { detection: 'csModified' }, surface: { paths: ['**/*.cs'] }, depth: 'lean', prefixes: ['ACM'] }],
    shortPathSignals: [{ id: 'consulta-a-datos', strength: 'strong', files: ['**/*.cs'], pattern: 'select', says: 'una consulta a datos' }] }));
  const antes = { dir: process.env.TYCON_PACKS_DIR, def: process.env.TYCON_PACKS_DEFAULT };
  process.env.TYCON_PACKS_DIR = packsDir;
  process.env.TYCON_PACKS_DEFAULT = 'all';
  t.after(() => {
    if (antes.dir === undefined) delete process.env.TYCON_PACKS_DIR; else process.env.TYCON_PACKS_DIR = antes.dir;
    if (antes.def === undefined) delete process.env.TYCON_PACKS_DEFAULT; else process.env.TYCON_PACKS_DEFAULT = antes.def;
  });
  const senalesCargadas = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'source-signals.js')).cargar({ packsDir }).senales;
  assert.ok(senalesCargadas.some((x) => x.id === 'consulta-a-datos' && x.paquete === 'acme'), 'el paquete de prueba está activo');
  const elegir = ({ archivos, respuesta }) => {
    const r = repo();
    r.commit(archivos);
    const casa = tmp('wmg-casa-');
    const o = { repo: r.dir, base: 'origin/main', casa, tree: perfil(), sesion: 'ses-c', ahora: AHORA, packsDir };
    const c = WMC.choose(o);
    assert.ok(c.cuadro, JSON.stringify(c));
    const etiquetas = c.cuadro.questions[0].options.map((x) => x.label);
    clickear(casa, 'ses-c', c.cuadro.questions[0].question, respuesta, AHORA - 60000);
    const w = WMC.choose(o);
    return { c, etiquetas, w, dir: r.dir };
  };
  const fuerte = elegir({ archivos: { 'src/Consulta.cs': 'select 1\n' }, respuesta: 'Mejora' });
  assert.deepEqual(fuerte.etiquetas, ['Funcionalidad nueva', 'Mejora'], 'sólo modos con revisores');
  assert.match(fuerte.c.cuadro.questions[0].question, /src\/Consulta\.cs/);
  assert.equal(fuerte.w.ok, true, fuerte.w.motivo);
  assert.equal(fuerte.w.registro.como, 'click');
  const java = elegir({ archivos: { 'src/Main.java': 'class A {}\n' }, respuesta: 'Funcionalidad nueva' });
  assert.deepEqual(java.etiquetas, ['Funcionalidad nueva', 'Mejora']);
  assert.match(java.c.cuadro.questions[0].question, /src\/Main\.java/);
  const md = elegir({ archivos: { 'docs/a.md': 'hola\n' }, respuesta: 'Cambio chico' });
  assert.deepEqual(md.etiquetas, ['Funcionalidad nueva', 'Mejora', 'Cambio chico', 'Urgencia']);
  assert.equal(md.w.registro.como, 'click');
  assert.equal(WMC.LIVE, false, 'funciona con LIVE en false');
  // un click en un modo fuera de los ofrecidos no escribe
  const r = repo();
  r.commit({ 'src/Otra.cs': 'select 2\n' });
  const casa = tmp('wmg-casa-');
  const o = { repo: r.dir, base: 'origin/main', casa, tree: perfil(), sesion: 'ses-d', ahora: AHORA, packsDir };
  const c = WMC.choose(o);
  clickear(casa, 'ses-d', c.cuadro.questions[0].question, 'Cambio chico', AHORA - 60000);
  const w = WMC.choose(o);
  assert.notEqual(w.ok, true, 'Cambio chico no estaba ofrecido');
  assert.equal(fs.existsSync(path.join(r.dir, CARPETA)), false);
  // con una elección pendiente de la coordinadora y la marca de ausente, igual pide el click y no toca la pendiente
  const r2 = repo();
  r2.commit({ 'docs/b.md': 'x\n' });
  const casa2 = tmp('wmg-casa-');
  const pend = path.join(require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js')).stateDir(casa2), 'work-mode-choices', 'pending', `${sha(fs.realpathSync(r2.dir))}.json`);
  fs.mkdirSync(path.dirname(pend), { recursive: true });
  fs.writeFileSync(pend, `${JSON.stringify({ sinPersona: true, mode: 'urgent', why: 'x', ts: new Date(AHORA).toISOString() })}\n`);
  const o2 = { repo: r2.dir, base: 'origin/main', casa: casa2, tree: perfil(), sesion: 'ses-e', ahora: AHORA, packsDir };
  const c2 = WMC.choose(o2);
  assert.ok(c2.cuadro, 'arma el cuadro aunque haya pendiente');
  clickear(casa2, 'ses-e', c2.cuadro.questions[0].question, 'Mejora', AHORA - 60000);
  const w2 = WMC.choose(o2);
  assert.equal(w2.ok, true, w2.motivo);
  assert.equal(w2.registro.como, 'click');
  assert.ok(fs.existsSync(pend), 'la pendiente sigue ahí');
});

// ── los pedidos que abre un proceso ─────────────────────────────────────────────────────────────────────────────────

/**
 * Una noche de dependencias en GitHub con el guion de verdad, armada como `open-pr-per-finding-github.test.sh`: un repo
 * de operaciones (bare) con la ficha `aa11` en `pending/`, el árbol de la noche (lo del arnés que usa y los datos de
 * `main` en un commit local, sólo `main` traído) y el `gh` de mentira. La fecha de los productos se fija siempre, con un
 * `--require` en `NODE_OPTIONS` sobre la copia de la biblioteca del árbol: `fase: 'aviso'` pone una, y `'apagado'`, ninguna; `modos` es la sección `work_modes` del `team-repos.json` del
 * árbol. `correr()` corre una noche y `armar()` rehace el árbol (la noche siguiente).
 */
function nocheDelGuion({ fase = 'aviso', modos = null } = {}) {
  const T = tmp('wmg-noche-');
  const OPS = 'acme-org/acme-operations';
  const remoto = path.join(T, 'remoto.git');
  const g = (cwd, ...a) => git(cwd, ...a);
  g(T, 'init', '-q', '--bare', '-b', 'main', remoto);
  const semilla = path.join(T, 'semilla');
  g(T, 'clone', '-q', remoto, semilla);
  g(semilla, 'checkout', '-q', '-B', 'main');
  for (const e of ['pending', 'promoted', 'archived']) escribir(semilla, `inbox/dependencies/${e}/.gitkeep`, '');
  escribir(semilla, 'inbox/dependencies/pending/aa11.yaml', ['id: aa11', 'detectado: 2026-10-12', 'veredicto: pendiente', 'paquete: browserslist',
    'severidad: high', 'noches: 2', 'ids:', '  - aa11', 'repos:', '  - A/A', 'avisos:', '  - https://x/GHSA-73wf', ''].join('\n'));
  g(semilla, 'add', '-A'); g(semilla, 'commit', '-q', '-m', 'base'); g(semilla, 'push', '-q', 'origin', 'main');
  const estado = path.join(T, 'gh.json');
  const log = path.join(T, 'gh.log');
  fs.writeFileSync(estado, JSON.stringify({ user: 'github-actions[bot]', now: '2026-10-14T05:00:00Z', users: ['lider'],
    collaborators: { [OPS]: ['lider'] }, remotes: { [OPS]: remoto }, pulls: {}, comments: {}, reviews: {}, issues: {} }));
  const J = path.join(T, 'job');
  const armar = () => {
    fs.rmSync(J, { recursive: true, force: true });
    for (const f of ['open-pr-per-finding.sh', 'push-nightly-data.js']) escribir(J, `scripts/ci/${f}`, fs.readFileSync(path.join(ROOT, 'scripts', 'ci', f)));
    // el árbol de la noche es el arnés entero (prepare-tree.sh): la biblioteca del pipeline también, que el registro usa
    for (const d of ['scripts/nightly/dependencies', 'scripts/nightly/findings', 'scripts/lib', 'skills/tycon-pipeline/scripts/lib']) fs.cpSync(path.join(ROOT, d), path.join(J, d), { recursive: true });
    escribir(J, 'scripts/ci/harness-tree.js', 'process.exit(0);\n');
    escribir(J, 'scripts/nightly/dependencies/repos.json', `${JSON.stringify({ repos: [] })}\n`);
    if (modos) fs.copyFileSync(path.join(perfil(modos), 'team-repos.json'), path.join(J, 'team-repos.json'));
    g(T, 'init', '-q', '-b', 'main', J);
    // los datos de `main`, sin shell: el archivo de git a un temporal y tar lo abre en el árbol
    const paquete = path.join(T, 'inbox.tar');
    g(T, '-C', remoto, 'archive', '-o', paquete, 'main', 'inbox');
    // con nombres relativos: el tar de GNU lee el `C:` de una ruta de Windows como el nombre de otra máquina
    const tar = spawnSync('tar', ['-x', '-f', path.basename(paquete), '-C', path.basename(J)], { cwd: T, encoding: 'utf8' });
    if (tar.status !== 0) throw new Error(tar.stderr);
    g(J, 'config', 'user.name', 'github-actions[bot]');
    g(J, 'config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
    g(J, 'add', '-A', '-f'); g(J, 'commit', '-q', '-m', 'arnés y datos de operaciones [local, no se empuja]');
    g(J, 'remote', 'add', 'origin', remoto);
    g(J, 'fetch', '-q', 'origin', 'main');
  };
  armar();
  const pre = path.join(T, 'fase.js');
  fs.writeFileSync(pre, datesCode(fase === 'aviso' ? EN_AVISO : null, path.join(J, 'scripts', 'lib', 'modes-launch.js')));
  const casa = tmp('wmg-home-');
  const correr = (env = {}) => spawnSync('bash', ['scripts/ci/open-pr-per-finding.sh', '--platform', 'github', '--repo', OPS, '--queue', 'inbox/dependencies',
    '--branch', 'dependencias', '--script', 'scripts/nightly/dependencies/nightly-dependencies.js', '--today', '2026-10-14'], {
    cwd: J, encoding: 'utf8', input: '', windowsHide: true,
    // sin la carpeta del agente de Azure: con ella, el guion corre el control del árbol de la corrida de verdad
    env: { ...ENV_GIT, AGENT_TEMPDIRECTORY: '', HOME: casa, USERPROFILE: casa, HARNESS_TREE: 'arbol-de-prueba', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/dev/null', GIT_CONFIG_KEY_1: 'maintenance.auto', GIT_CONFIG_VALUE_1: 'false',
      TYCON_GH_CMD: path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-gh.js'), FAKE_GH_STATE: estado, FAKE_GH_LOG: log,
      ...accountHome(casa, `--require ${pre}`), ...env },
  });
  const rama = 'dependencias/aa11';
  const punta = () => { const r = spawnSync('git', ['-C', remoto, 'rev-parse', '-q', '--verify', `refs/heads/${rama}`], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };
  const registros = (ref = rama) => g(remoto, 'ls-tree', '-r', '--name-only', ref, '--', CARPETA).split('\n').filter(Boolean);
  const pedidos = () => (JSON.parse(fs.readFileSync(estado, 'utf8')).pulls[OPS] || []);
  const ajustar = (fn) => { const st = JSON.parse(fs.readFileSync(estado, 'utf8')); fn(st); fs.writeFileSync(estado, JSON.stringify(st)); };
  /** El portón sobre la rama del pedido, con `main` como base: una copia de trabajo de la rama, como la de la CI. */
  const porton = (body = '') => {
    const c = path.join(tmp('wmg-pr-'), 'c');
    const prBody = path.join(path.dirname(c), 'body.txt');
    fs.writeFileSync(prBody, body);
    g(T, 'clone', '-q', remoto, c);
    g(c, 'checkout', '-q', rama);
    return gate.revisar({ repo: c, base: g(c, 'rev-parse', 'origin/main'), hoy: HOY, modeGate: 'aviso', prBody });
  };
  return { correr, armar, punta, registros, pedidos, ajustar, porton, remoto, rama, casa };
}

test('T18 OpenPrPerFinding_RegistroSinPersona @story-9.6 @ac-15', () => {
  // la orden que usa el guion: escribe en la carpeta que le dan, con la rama que le dan, sólo sin persona por proceso
  const r = repo({ rama: 'vigilante/abc' });
  git(r.dir, 'checkout', '-q', '--detach');
  const destino = tmp('wmg-destino-');
  const fijar = (fecha) => { const f = path.join(tmp('wmg-pre-'), 'f.js'); fs.writeFileSync(f, datesCode(fecha)); return f; };
  const home = tmp('wmg-home-');
  const correrOrden = (pre) => spawnSync(process.execPath, [...(pre ? ['-r', pre] : []), WMC_FILE, 'record-process', '--repo', r.dir, '--change', 'vigilante/abc', '--to', destino],
    { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, ...accountHome(home, process.env.NODE_OPTIONS || '') } });
  // lo que hace falta para entender una salida distinta de 0: también si el proceso no arrancó o lo cortaron
  const entero = (p) => `salida ${p.status}, señal ${p.signal}, ${p.error ? p.error.message : 'arrancó'}\n${p.stdout}\n${p.stderr}`;
  const apagado = correrOrden(fijar(null));
  assert.equal(apagado.status, 0, entero(apagado));
  assert.equal(fs.readdirSync(destino).length, 0, 'en apagado no escribe nada');
  const aviso = correrOrden(fijar(EN_AVISO));
  assert.equal(aviso.status, 0, entero(aviso));
  const [nombre] = fs.readdirSync(destino);
  const reg = JSON.parse(fs.readFileSync(path.join(destino, nombre), 'utf8'));
  assert.equal(reg.como, 'sin-persona');
  assert.equal(reg.sin_persona_por, 'proceso');
  assert.equal(reg.cambio, 'vigilante/abc');
  assert.equal(aviso.stdout.trim(), nombre, 'imprime el nombre del archivo');
  assert.equal(priorityCardsIn(home).length, 1, 'la ficha de prioridad queda en la casa de prueba, no en la de la cuenta');
  assert.equal(WMG().verificarRegistro({ texto: fs.readFileSync(path.join(destino, nombre), 'utf8'), ruta: `${CARPETA}/${nombre}` }).ok, true);
  // el guion la llama en cada lugar donde arma la rama, y abre el pedido aunque no pueda escribir el registro
  const guion = fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'open-pr-per-finding.sh'), 'utf8');
  assert.match(guion, /work-mode-choice\.js"? record-process/);
  const llamadas = guion.split('\n').filter((l) => /commit_de_rama /.test(l) && !/^\s*#/.test(l) && !/^\s*commit_de_rama\(\)/.test(l));
  assert.ok(llamadas.length >= 3, `arma la rama en tres lugares: ${llamadas.length}`);
  assert.match(guion, /registro_del_modo/, 'una función que suma el registro al índice temporal');

  // el guion de verdad, en `aviso`: la primera noche no puede abrir el pedido (403) y la rama ya queda con el registro
  const n = nocheDelGuion({ fase: 'aviso' });
  n.ajustar((st) => { st.no_pr_create = true; });
  const primera = n.correr();
  assert.equal(primera.status, 1, `la primera noche falla al pedir el pedido: ${entero(primera)}`);
  assert.equal(n.pedidos().length, 0);
  const regs1 = n.registros();
  assert.equal(regs1.length, 1, `la rama trae el registro antes del pedido: ${regs1.join(', ')}\n${primera.stdout}${primera.stderr}`);
  const reg1 = JSON.parse(git(n.remoto, 'show', `${n.rama}:${regs1[0]}`));
  assert.equal(reg1.como, 'sin-persona');
  assert.equal(reg1.sin_persona_por, 'proceso');
  assert.equal(reg1.cambio, n.rama);
  const punta1 = n.punta();
  // entre las dos entra a main otro pedido de la noche con su registro, casi igual: git no lo puede tomar por el de ésta
  const other = tmp('wmg-otro-');
  git(other, 'clone', '-q', n.remoto, 'c');
  const main = path.join(other, 'c');
  escribir(main, `${CARPETA}/${'0'.repeat(64)}.json`, git(n.remoto, 'show', `${n.rama}:${regs1[0]}`).replaceAll('aa11', 'bb22'));
  git(main, 'add', '-A'); git(main, 'commit', '-q', '-m', 'otro pedido de la noche'); git(main, 'push', '-q', 'origin', 'HEAD:main');
  // y alguien empuja a la rama uno que no escribió la noche, con un nombre que ordena último: no viaja al pedido
  git(main, 'fetch', '-q', 'origin', n.rama); git(main, 'checkout', '-q', '--detach', 'FETCH_HEAD');
  escribir(main, `${CARPETA}/${'f'.repeat(64)}.json`, JSON.stringify({ ...reg1, como: 'click', eligio: 'otra', sin_persona_por: null }));
  git(main, 'add', '-A'); git(main, 'commit', '-q', '-m', 'un registro ajeno'); git(main, 'push', '-q', 'origin', `HEAD:refs/heads/${n.rama}`);
  // la segunda noche retoma la misma rama: la rehace desde la base, abre el pedido y sigue un solo registro
  n.ajustar((st) => { st.no_pr_create = false; });
  n.armar();
  const segunda = n.correr();
  assert.equal(segunda.status, 0, entero(segunda));
  assert.equal(n.pedidos().length, 1, 'abre un pedido');
  assert.equal(n.pedidos()[0].head.ref, n.rama);
  assert.notEqual(n.punta(), punta1, 'la rama se rehizo');
  const regs2 = n.registros().filter((x) => !n.registros('main').includes(x));
  // el mismo de la primera noche: la rama se rehace también con el pedido ya abierto, y su texto lleva el renglón de ése
  assert.deepEqual(regs2, regs1, 'rehacer la rama no cambia el registro');
  assert.equal(git(n.remoto, 'rev-list', '--count', `main..${n.rama}`), '1', 'rehecha desde la base: un commit sobre main');
  assert.ok(priorityCardsIn(n.casa).length >= 1, 'la ficha de prioridad del guion queda en la casa de prueba, no en la de la cuenta');
  const res = n.porton(n.pedidos()[0].body);
  assert.equal(res.modo.linea, 'igual', `el texto del pedido dice el modo con que va: ${n.pedidos()[0].body}`);
  assert.ok(!reglas(res).includes('modo-registro-cambiado'), JSON.stringify(res.hallazgos));
  assert.equal(res.modo.sinModo, undefined);
  assert.equal(res.modo.vigentes.length, 1, JSON.stringify(res.modo));

  // la rama está y no se pudo bajar: lo avisa, porque el registro nuevo puede no ser el del texto del pedido
  const corte = path.join(tmp('wmg-corte-'), 'git.sh');
  fs.writeFileSync(corte, `git(){ case "$*" in "fetch -q origin refs/heads/${n.rama}") return 128;; esac; command git "$@"; }\n`);
  const cut = nocheDelGuion({ fase: 'aviso' });
  cut.ajustar((st) => { st.no_pr_create = true; });
  cut.correr();
  cut.ajustar((st) => { st.no_pr_create = false; });
  cut.armar();
  assert.match(cut.correr({ BASH_ENV: corte.split(path.sep).join('/') }).stderr, /no pude leer el registro del modo que ya tenía la rama dependencias\/aa11/);
  assert.doesNotMatch(`${primera.stderr}${segunda.stderr}`, /no pude leer el registro del modo que ya tenía/, 'la primera vez la rama no existe, y no es una falla');

  // en `apagado`: el pedido se abre y la rama no trae nada nuevo
  const ap = nocheDelGuion({ fase: 'apagado' });
  const rAp = ap.correr();
  assert.equal(rAp.status, 0, entero(rAp));
  assert.equal(ap.pedidos().length, 1);
  assert.deepEqual(ap.registros(), [], 'en apagado no escribe nada');
  assert.doesNotMatch(ap.pedidos()[0].body, /Modo de trabajo/);

  // con un solo modo activo: el pedido lleva ése, como cualquier otro de la noche
  const archivado = (id) => ({ ...fabrica(id), archived: true });
  const uno = nocheDelGuion({ fase: 'aviso', modos: { improvement: archivado('improvement'), 'small-change': archivado('small-change'), urgent: archivado('urgent') } });
  const rUno = uno.correr();
  assert.equal(rUno.status, 0, entero(rUno));
  assert.equal(uno.pedidos().length, 1, 'abre el pedido igual');
  assert.equal(uno.registros().length, 1);
  assert.equal(JSON.parse(git(uno.remoto, 'show', `${uno.rama}:${uno.registros()[0]}`)).sin_persona_por, 'proceso', 'la noche siguiente lo reconoce por la causa');
  assert.match(uno.pedidos()[0].body, /Modo de trabajo: Funcionalidad nueva/);
});

test('OpenPrPerFinding_LaPruebaNoHeredaLaCarpetaDelAgente', () => {
  // en el agente de Azure esa carpeta trae el control del árbol de la corrida de verdad, que no reconoce el de la prueba
  const agente = tmp('wmg-agente-');
  escribir(agente, 'arnes-guion/harness-tree.js', 'process.exit(1);\n');
  ENV_GIT.AGENT_TEMPDIRECTORY = agente;
  try {
    const r = nocheDelGuion({ fase: 'apagado' }).correr();
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    // y con la carpeta puesta a propósito, frena: el caso mide lo que dice
    const conLaCarpeta = nocheDelGuion({ fase: 'apagado' }).correr({ AGENT_TEMPDIRECTORY: agente });
    assert.equal(conLaCarpeta.status, 1, `${conLaCarpeta.stdout}${conLaCarpeta.stderr}`);
    assert.match(`${conLaCarpeta.stdout}${conLaCarpeta.stderr}`, /el árbol ya no es el que dejó la superposición/);
  } finally { delete ENV_GIT.AGENT_TEMPDIRECTORY; }
});

// ── el registro en los otros repos de la corrida ───────────────────────────────────────────────────────────────────

test('T25 WorkModeChoice_CopyTo_OtroRepo @story-9.6 @ac-20', () => {
  const casa = tmp('wmg-casa-');
  const tree = perfil();
  const corrida = repo({ rama: 'wt/x' });
  const o = { live: true, ahora: AHORA, presencia: null, casa, tree, sesion: 'ses-1', cambio: 'wt/x', tanda: null };
  const c = WMC.askFor(o);
  clickear(casa, 'ses-1', c.pregunta, 'Mejora', AHORA - 60000);
  const rec = WMC.record({ ...o, repo: corrida.dir });
  assert.equal(rec.ok, true, rec.motivo);
  corrida.commit();
  const otro = repo({ rama: 'wt/x' });
  otro.commit({ 'src/a.js': 'x\n' });
  const copiar = (destino, fase = 'aviso') => WMC.copyTo({ from: corrida.dir, repo: destino, casa, fase });
  const a = copiar(otro.dir);
  assert.equal(a.code, 0, a.motivo);
  const nombre = path.basename(rec.archivo);
  assert.equal(fs.readFileSync(path.join(otro.dir, CARPETA, nombre), 'utf8'), fs.readFileSync(rec.archivo, 'utf8'));
  assert.equal(git(otro.dir, 'log', '-1', '--format=%s', '--', CARPETA).length > 0, true, 'commiteado en su rama');
  const res = gate.revisar({ repo: otro.dir, base: otro.base, hoy: HOY, modeGate: 'freno' });
  assert.deepEqual(res.modo.vigentes.map((v) => v.nombre), ['Mejora']);
  assert.ok(!reglas(res).some((x) => /^modo-/.test(x)), JSON.stringify(res.hallazgos));
  // de nuevo: no copia otra vez
  const antes = git(otro.dir, 'rev-parse', 'HEAD');
  assert.equal(copiar(otro.dir).code, 0);
  assert.equal(git(otro.dir, 'rev-parse', 'HEAD'), antes);
  // un archivo del mismo nombre con otro contenido: sale 1 sin pisar
  const pisado = repo({ rama: 'wt/x' });
  pisado.commit({ 'src/a.js': 'x\n', [`${CARPETA}/${nombre}`]: '{"otro":1}\n' });
  const p = copiar(pisado.dir);
  assert.equal(p.code, 1);
  assert.equal(fs.readFileSync(path.join(pisado.dir, CARPETA, nombre), 'utf8'), '{"otro":1}\n');
  // un repo sin cambios propios no recibe nada
  const quieto = repo({ rama: 'wt/x' });
  const q = copiar(quieto.dir);
  assert.equal(q.code, 0);
  assert.equal(fs.existsSync(path.join(quieto.dir, CARPETA)), false);
  // uno con cambios sólo sin commitear sí
  const suelto = repo({ rama: 'wt/x' });
  escribir(suelto.dir, 'src/b.js', 'y\n');
  assert.equal(copiar(suelto.dir).code, 0);
  assert.ok(fs.existsSync(path.join(suelto.dir, CARPETA, nombre)));
  // el mismo archivo que un intento anterior dejó sin commitear: se commitea ahora
  const reintento = repo({ rama: 'wt/x' });
  reintento.commit({ 'src/a.js': 'x\n' });
  escribir(reintento.dir, `${CARPETA}/${nombre}`, fs.readFileSync(rec.archivo, 'utf8'));
  git(reintento.dir, 'add', '-A');
  assert.equal(copiar(reintento.dir).code, 0);
  assert.equal(git(reintento.dir, 'status', '--porcelain', '--', CARPETA), '', 'quedó commiteado');
  // en una rama compartida no commitea
  const enMain = repo({ rama: 'wt/x' });
  git(enMain.dir, 'checkout', '-q', 'main');
  escribir(enMain.dir, 'src/c.js', 'z\n');
  const m = copiar(enMain.dir);
  assert.equal(m.code, 1);
  assert.match(m.motivo, /rama main/);
  assert.equal(fs.existsSync(path.join(enMain.dir, CARPETA)), false);
  // un registro que `read` rechaza (traído de otra máquina) no se copia
  const ajena = tmp('wmg-casa-');
  const r2 = repo({ rama: 'wt/x' });
  r2.commit({ 'src/a.js': 'x\n' });
  const ajenaRes = WMC.copyTo({ from: corrida.dir, repo: r2.dir, casa: ajena, fase: 'aviso' });
  assert.equal(ajenaRes.code, 1, 'lo dice: el otro repo se quedaría sin registro');
  assert.match(ajenaRes.motivo, /no acepta/);
  assert.equal(fs.existsSync(path.join(r2.dir, CARPETA)), false);
  // en apagado nada
  const r3 = repo({ rama: 'wt/x' });
  r3.commit({ 'src/a.js': 'x\n' });
  assert.equal(copiar(r3.dir, 'apagado').code, 0);
  assert.equal(fs.existsSync(path.join(r3.dir, CARPETA)), false);
});
