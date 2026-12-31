'use strict';
// windows-pr.test.js — el guion de Windows en cada pedido (scripts/ci/windows-pr.js, T-712), sin Windows y sin
// laboratorio: el veredicto en sus tres colores, la lista de fallas conocidas, la carpeta de trabajo que nunca pisa nada,
// y que el ci.yml corra los mismos escenarios que el guion. El ensayo entero corre en la CI, en windows-latest.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'windows-pr.js');
const W = require(SCRIPT);

function report(scenario, mode, steps, blockedWhy = null) {
  const r = W.newReport(scenario, mode);
  for (const [id, status] of steps) W.step(r, id, status, `${id} ${status}`);
  if (blockedWhy) W.blocked(r, blockedWhy);
  return r;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'windows-pr-test-'));
// una carpeta de fallas conocidas con estas anotaciones, cada una en su archivo (la vacía antes)
const writeKnown = (dir, entries) => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const k of entries) fs.writeFileSync(path.join(dir, W.knownFileName(k)), JSON.stringify(k));
  return dir;
};

test('T1 veredicto: no poder ensayar es rojo en cualquier modo', () => {
  for (const mode of W.MODES) assert.strictEqual(W.verdict(report('edges', mode, [['waiver-key', 'ok']], 'sin sqlite3'), { isWin: true }).code, 1);
});

test('T1 veredicto: un escenario donde ningún paso midió es rojo', () => {
  assert.strictEqual(W.verdict(report('edges', 'warn', [['sqlite3-outside-path', 'not_measured']]), { isWin: false }).code, 1);
});

test('T1 veredicto: «no medido» es rojo en Windows y aviso fuera de Windows', () => {
  const r = report('edges', 'block', [['sqlite3-outside-path', 'not_measured'], ['waiver-key', 'ok']]);
  assert.strictEqual(W.verdict(r, { isWin: true }).code, 1);
  assert.strictEqual(W.verdict(r, { isWin: false }).code, 0);
});

test('T2 veredicto: un hallazgo frena con block y avisa con warn', () => {
  const steps = [['install-pwsh', 'ok'], ['doctor-pwsh', 'finding']];
  assert.strictEqual(W.verdict(report('install-pwsh', 'block', steps), { isWin: true }).code, 1);
  const warn = W.verdict(report('install-pwsh', 'warn', steps), { isWin: true });
  assert.strictEqual(warn.code, 0);
  assert.deepStrictEqual(warn.findings.map((f) => f.id), ['doctor-pwsh']);
});

test('T3 veredicto: una falla que main ya tiene, anotada con su tarea y su firma, avisa y no frena; otra, sí', () => {
  const known = [{ scenario: 'update-published', step: 'doctor-updated', task: 'T-710', why: 'x', match: 'doctor-updated finding' }];
  const steps = [['install-published', 'ok'], ['update', 'ok'], ['doctor-updated', 'finding']];
  const v = W.verdict(report('update-published', 'block', steps), { isWin: true, known });
  assert.strictEqual(v.code, 0);
  assert.deepStrictEqual(v.knownFindings.map((f) => [f.id, f.task]), [['doctor-updated', 'T-710']]);
  const otra = W.verdict(report('update-published', 'block', [...steps, ['startup-hooks-updated', 'finding']]), { isWin: true, known });
  assert.strictEqual(otra.code, 1);
  assert.deepStrictEqual(otra.findings.map((f) => f.id), ['startup-hooks-updated']);
  // la anotación es del escenario que nombra: el mismo paso en otro escenario no existe, y uno igual en otro escenario frena
  const otroEscenario = W.verdict(report('install-pwsh', 'block', [['install-pwsh', 'ok'], ['doctor-pwsh', 'finding']]), { isWin: true, known });
  assert.strictEqual(otroEscenario.code, 1);
});

test('T3 veredicto: otra falla en el paso anotado (otra firma) frena', () => {
  const known = [{ scenario: 'update-published', step: 'doctor-updated', task: 'T-710', why: 'x', match: 'copia fija de arranque incompleta' }];
  const v = W.verdict(report('update-published', 'block', [['update', 'ok'], ['doctor-updated', 'finding']]), { isWin: true, known });
  assert.strictEqual(v.code, 1);
  assert.deepStrictEqual(v.findings.map((f) => f.id), ['doctor-updated']);
});

test('T3 veredicto: una falla anotada que ya no falla frena con block (la anotación taparía la próxima) y avisa con warn', () => {
  const known = [{ scenario: 'update-published', step: 'doctor-updated', task: 'T-710', why: 'x', match: 'x' }];
  assert.strictEqual(W.verdict(report('update-published', 'warn', [['update', 'ok'], ['doctor-updated', 'ok']]), { isWin: true, known }).code, 0);
  const v = W.verdict(report('update-published', 'block', [['update', 'ok'], ['doctor-updated', 'ok']]), { isWin: true, known });
  assert.strictEqual(v.code, 1);
  assert.deepStrictEqual(v.stale.map((k) => k.task), ['T-710']);
  assert.match(W.renderMarkdown(report('update-published', 'block', [['doctor-updated', 'ok']]), v), /ya no falla: borrá su anotación, scripts\/ci\/windows-pr-known\/update-published--doctor-updated\.json/);
});

test('T4 la lista de fallas conocidas del árbol se lee y cada entrada trae su tarea', () => {
  const r = W.readKnown();
  assert.ok(Array.isArray(r.known), r.problem);
  for (const k of r.known) assert.match(k.task, /^T-\d+$/);
});

test('T4 una lista rota no se usa: sin tarea, sin qué falla, sin firma, la instalación de cero, un paso que no existe o un archivo sin su nombre', () => {
  const d = tmp();
  const f = path.join(d, 'known');
  const ok = { scenario: 'edges', step: 'waiver-key', task: 'T-1', why: 'x', match: 'rojo' };
  writeKnown(f, [ok, Object.assign({}, ok, { scenario: 'update-published', step: 'install-published' })]);
  assert.strictEqual(W.readKnown(f).problem, undefined);
  assert.strictEqual(W.readKnown(f).known.length, 2);
  const cases = [
    [Object.assign({}, ok, { match: '' }), /firma de la falla/],
    [Object.assign({}, ok, { match: '(' }), /firma de la falla/],
    [Object.assign({}, ok, { scenario: 'install-pwsh', step: 'install-pwsh' }), /instalación de cero/],
    [Object.assign({}, ok, { task: '' }), /tarea/],
    [Object.assign({}, ok, { why: ' ' }), /qué falla/],
    [Object.assign({}, ok, { step: 'doctor-pwsh' }), /no nombra un escenario y un paso/],
  ];
  for (const [entry, want] of cases) assert.match(String(writeKnown(f, [entry]) && W.readKnown(f).problem), want);
  // cada anotación en su archivo, con el nombre de su escenario y su paso: con otro nombre, dos podrían anotar lo mismo
  writeKnown(f, []);
  fs.writeFileSync(path.join(f, 'edges--otra.json'), JSON.stringify(ok));
  assert.match(String(W.readKnown(f).problem), /tiene que llamarse edges--waiver-key\.json/);
  // un archivo que no es una anotación, o que no se lee
  writeKnown(f, []);
  fs.writeFileSync(path.join(f, 'edges--waiver-key.json'), JSON.stringify({ known: [ok] }));
  assert.match(String(W.readKnown(f).problem), /no nombra un escenario/);
  fs.writeFileSync(path.join(f, 'edges--waiver-key.json'), JSON.stringify([ok]));
  assert.match(String(W.readKnown(f).problem), /no trae una anotación/);
  fs.writeFileSync(path.join(f, 'edges--waiver-key.json'), '{ no es json');
  assert.match(String(W.readKnown(f).problem), /no pude leer/);
  fs.rmSync(d, { recursive: true, force: true });
});

test('T4b @fix-T-1146 un archivo por falla: los pedidos que anotan o sacan fallas distintas no tocan el mismo archivo', () => {
  const d = tmp();
  const f = path.join(d, 'known');
  // sin la carpeta (git no guarda una vacía: se borró la última anotación) no hay fallas anotadas: nada se tapa
  assert.deepStrictEqual(W.readKnown(f), { known: [] });
  // lo que no es .json (el LEEME) no es una anotación
  writeKnown(f, [{ scenario: 'edges', step: 'waiver-key', task: 'T-1', why: 'x', match: 'rojo' }]);
  fs.writeFileSync(path.join(f, 'LEEME.md'), '# las fallas');
  assert.strictEqual(W.readKnown(f).known.length, 1);
  // una ruta que no es carpeta no se lee como «sin fallas»: es una lista rota
  const archivo = path.join(d, 'archivo');
  fs.writeFileSync(archivo, '{}');
  assert.ok(W.readKnown(archivo).problem);
  // el nombre sale del escenario y el paso; el de una suite, sin «suite:»
  assert.strictEqual(W.knownFileName({ scenario: 'suites', step: 'suite:bash-write-after.test.js' }), 'suites--bash-write-after.test.js.json');
  assert.strictEqual(W.knownFileName({ scenario: 'edges', step: 'waiver-key' }), 'edges--waiver-key.json');
  // la del árbol: cada archivo con su nombre, y la lista de antes ya no está (dos fuentes se contradirían)
  assert.ok(!fs.existsSync(path.join(ROOT, 'scripts', 'ci', 'windows-pr-known.json')));
  for (const k of W.readKnown().known) assert.ok(fs.existsSync(path.join(W.KNOWN_DIR, W.knownFileName(k))));
  fs.rmSync(d, { recursive: true, force: true });
});

test('T5 la carpeta de trabajo: nueva o vacía, y nunca la de usuario, el árbol o una que los contenga', () => {
  const d = tmp();
  const home = path.join(d, 'casa');
  fs.mkdirSync(home);
  const root = path.join(d, 'arbol');
  assert.match(String(W.workProblem(home, { home, root })), /carpeta de usuario o el árbol/);
  assert.match(String(W.workProblem(d, { home, root })), /carpeta de usuario o el árbol/);
  assert.match(String(W.workProblem(path.join(root, 'x'), { home, root })), /carpeta de usuario o el árbol/);
  const lleno = path.join(d, 'lleno');
  fs.mkdirSync(lleno);
  fs.writeFileSync(path.join(lleno, 'algo'), 'x');
  assert.match(String(W.workProblem(lleno, { home, root })), /ya tiene cosas/);
  assert.strictEqual(W.workProblem(path.join(d, 'nueva'), { home, root }), null);
  // en Windows la misma carpeta con otras mayúsculas es la misma
  assert.match(String(W.workProblem(path.join(root, 'x').toUpperCase(), { home, root, isWin: true })), /carpeta de usuario o el árbol/);
  fs.rmSync(d, { recursive: true, force: true });
});

test('T5 un error de uso sale 2 y no arma ninguna carpeta', () => {
  const d = tmp();
  const work = path.join(d, 'trabajo');
  // sin --mode no se supone «avisar»: es un error de uso
  for (const args of [['--scenario', 'otro', '--work', work, '--mode', 'block'], ['--scenario', 'edges', '--mode', 'block'], ['--scenario', 'edges', '--work', work, '--mode', 'avisar'], ['--scenario', 'edges', '--work', work]]) {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
    assert.strictEqual(r.status, 2, r.stderr);
  }
  assert.ok(!fs.existsSync(work));
  fs.rmSync(d, { recursive: true, force: true });
});

test('T6 los ganchos de arranque se leen de settings.json, en orden, y se nombran por el archivo que corren', () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, '.claude'));
  fs.writeFileSync(path.join(d, '.claude', 'settings.json'), `\uFEFF${JSON.stringify({ hooks: {
    SessionStart: [{ hooks: [{ type: 'command', command: 'bash "/c/x/bootstrap-fallback.sh" a' }, { type: 'command', command: 'node C:\\h\\scripts\\hooks\\disk-notice.js' }] }],
    Stop: [{ hooks: [{ type: 'command', command: 'node stop.js' }] }],
  } })}`);
  const cmds = W.startupCommands(d);
  assert.deepStrictEqual(cmds.map(W.hookName), ['bootstrap-fallback.sh', 'disk-notice.js']);
  assert.strictEqual(W.startupCommands(path.join(d, 'no-existe')), null);
  fs.rmSync(d, { recursive: true, force: true });
});

test('T7 el ci.yml corre los escenarios del guion, y cada escenario tiene sus pasos', () => {
  const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const m = /^ {2}windows-pr:\n(?: {4}.*\n|\n)*? {8}scenario: \[([^\]]*)\]/m.exec(yml);
  assert.ok(m, 'el ci.yml no tiene el job windows-pr con su matriz');
  assert.deepStrictEqual(m[1].split(',').map((s) => s.trim()), [...W.SCENARIOS]);
  assert.deepStrictEqual(Object.keys(W.STEP_IDS), [...W.ALL_SCENARIOS]);
});

test('T8 intermitente: tapa su falla hasta su fecha y nunca frena por pasar; avisa antes de vencer; vencida, deja de tapar', () => {
  const k = { scenario: 'install-pwsh', step: 'startup-hooks-pwsh', task: 'T-714', why: 'x', match: 'tope', intermittent: true, until: '2026-12-31' };
  const pasa = report('install-pwsh', 'block', [['install-pwsh', 'ok'], ['startup-hooks-pwsh', 'ok']]);
  const falla = report('install-pwsh', 'block', [['install-pwsh', 'ok'], ['startup-hooks-pwsh', 'finding']]);
  falla.steps[1].detail = 'pasó el tope';
  const at = (r, today) => W.verdict(r, { isWin: true, known: [k], today });
  // vigente: pasa o falla, no frena; lejos de la fecha, sin aviso de vencimiento
  assert.strictEqual(at(pasa, '2026-12-08').code, 0);
  assert.strictEqual(at(falla, '2026-12-08').code, 0);
  assert.deepStrictEqual(at(pasa, '2026-12-08').expiring, []);
  // a 7 días o menos, avisa
  assert.deepStrictEqual(at(pasa, '2026-12-26').expiring.map((x) => x.task), ['T-714']);
  // vencida: pasar no frena; fallar frena como falla nueva, y lo dice
  const vp = at(pasa, '2027-01-01');
  assert.strictEqual(vp.code, 0);
  assert.deepStrictEqual(vp.expired.map((x) => x.task), ['T-714']);
  const vf = at(falla, '2027-01-01');
  assert.strictEqual(vf.code, 1);
  assert.deepStrictEqual(vf.findings.map((f) => f.id), ['startup-hooks-pwsh']);
  const md = W.renderMarkdown(falla, vf);
  assert.match(md, /venció el 2026-12-31/);
  assert.doesNotMatch(W.renderMarkdown(pasa, at(pasa, '2026-12-08')), /borrá su anotación/);
  // la lista: fecha real, a 90 días como mucho
  const d = tmp();
  const f = path.join(d, 'known');
  const check = (entry) => { writeKnown(f, [Object.assign({}, k, entry)]); return W.readKnown(f, { today: '2026-12-08' }).problem; };
  assert.strictEqual(check({}), undefined);
  assert.match(String(check({ intermittent: 'sí' })), /intermittent/);
  assert.match(String(check({ until: undefined })), /fecha de revisión real/);
  assert.match(String(check({ until: '2026-99-99' })), /fecha de revisión real/);
  assert.match(String(check({ until: '2062-12-08' })), /más de 90 días/);
  fs.rmSync(d, { recursive: true, force: true });
});

test('T9 actualizada sólo si quedó el commit de este árbol con su número: «al día» con otro commit no cuenta', () => {
  const head = 'b'.repeat(40);
  const old = 'a'.repeat(40);
  const r = { code: 0, timedOut: false, out: 'arnés al día' };
  assert.strictEqual(W.updateOutcome({ r, now: { commit: head, version: W.NEW_TAG.slice(1) }, head, old }).status, 'ok');
  // el mismo número con el commit viejo: lo que pasaba cuando las dos versiones tenían la misma etiqueta
  assert.strictEqual(W.updateOutcome({ r, now: { commit: old, version: W.NEW_TAG.slice(1) }, head, old }).status, 'finding');
  assert.strictEqual(W.updateOutcome({ r, now: { commit: head, version: W.OLD_TAG.slice(1) }, head, old }).status, 'finding');
  assert.strictEqual(W.updateOutcome({ r: { code: 1, timedOut: false, out: '' }, now: { commit: head, version: W.NEW_TAG.slice(1) }, head, old }).status, 'finding');
  assert.strictEqual(W.updateOutcome({ r: { code: null, timedOut: true, out: '' }, now: null, head, old }).status, 'finding');
  assert.notStrictEqual(W.OLD_TAG, W.NEW_TAG);
});

test('T9b el candado que deja el arranque aparte: se espera a que lo suelte; un dueño muerto no cuenta; uno que no lo suelta queda tomado al vencer el tope', () => {
  const home = tmp();
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const lock = path.join(TH.legacyStateDir(home), 'harness', 'harness.lock');
  assert.strictEqual(W.heldHarnessLock(home), null, 'sin candado está libre');
  // tomado por un proceso vivo que no lo suelta (éste): al vencer el tope sigue tomado, con su pid
  fs.mkdirSync(lock, { recursive: true });
  fs.writeFileSync(path.join(lock, 'pid'), `${process.pid}\n${os.hostname()}\ntoken\n`);
  const stuck = W.waitHarnessLock(home, { capS: 0.3, pollMs: 50 });
  assert.ok(stuck.held && stuck.held.pid === process.pid && stuck.held.dir === lock, JSON.stringify(stuck));
  // ilegible: cuenta como tomado
  fs.writeFileSync(path.join(lock, 'pid'), 'no-es-un-pid\n');
  assert.deepStrictEqual(W.heldHarnessLock(home), { dir: lock, pid: null });
  // 0 no es un proceso (para el sistema es el grupo, que siempre contesta): ilegible, no «vivo»
  fs.writeFileSync(path.join(lock, 'pid'), '0\n');
  assert.deepStrictEqual(W.heldHarnessLock(home), { dir: lock, pid: null });
  // el dueño murió: no cuenta (el próximo que llega lo pisa en el acto)
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8', windowsHide: true });
  fs.writeFileSync(path.join(lock, 'pid'), `${dead.stdout}\n`);
  assert.strictEqual(W.heldHarnessLock(home), null);
  // un dueño vivo que lo suelta a mitad de la espera: la espera termina libre, antes del tope
  const holder = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => require("fs").rmSync(process.argv[1], { recursive: true, force: true }), 400); setTimeout(() => {}, 5000)', lock], { stdio: 'ignore', windowsHide: true });
  try {
    fs.writeFileSync(path.join(lock, 'pid'), `${holder.pid}\n`);
    assert.ok(W.heldHarnessLock(home), 'recién tomado, está tomado');
    const freed = W.waitHarnessLock(home, { capS: 20, pollMs: 50 });
    assert.strictEqual(freed.held, null, JSON.stringify(freed));
    assert.ok(freed.waitedMs > 0 && freed.waitedMs < 20000, `esperó ${freed.waitedMs} ms`);
  } finally { holder.kill(); fs.rmSync(home, { recursive: true, force: true }); }
});

test('T9c el paso update con el candado que no se soltó: hallazgo, sin la casa de la máquina y con el registro tapado; suelto, no hay paso', () => {
  const home = path.join(os.tmpdir(), 'casa-de-prueba');
  const dir = path.join(home, '.claude', '.tycon-pipeline', 'harness', 'harness.lock');
  assert.strictEqual(W.lockUpdateStep({ waitedMs: 3000, held: null }, home, ''), null);
  assert.strictEqual(W.lockUpdateStep(null, home, ''), null);
  const log = `startup: la actualización sigue aparte del hook (pid 8000)\nbajando de https://usuario:clave@example.invalid/x desde ${home}\n`;
  const s = W.lockUpdateStep({ waitedMs: 600000, held: { dir, pid: 8000 } }, home, log);
  assert.strictEqual(s.status, 'finding');
  assert.match(s.detail, /tomado 600 s y no lo soltó \(~\/\.claude\/\.tycon-pipeline\/harness\/harness\.lock, pid 8000\)/);
  assert.match(s.detail, /sigue aparte del hook/);
  assert.ok(!s.detail.includes(home) && !s.detail.includes('clave@'), s.detail);
  assert.match(W.lockUpdateStep({ waitedMs: 1000, held: { dir, pid: null } }, home, '').detail, /pid ilegible/);
});

test('T9 el repo de juguete: la versión publicada lleva su etiqueta y la nueva la siguiente, en commits distintos', () => {
  const d = tmp();
  W.logsIn(path.join(d, 'logs'));
  // un repo de dos commits propio, con fechas fijas y sin mantenimiento automático de git
  const src = path.join(d, 'src');
  fs.mkdirSync(src);
  const env = Object.assign({}, process.env, { GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' });
  // sin la configuración de git de la máquina (ganchos globales, firma de commits): sólo este repo. Un archivo vacío y no
  // os.devNull, que en Windows es \\.\nul y git no lo abre como configuración
  env.GIT_CONFIG_GLOBAL = path.join(d, 'gitconfig-vacia');
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '');
  env.GIT_CONFIG_NOSYSTEM = '1';
  const g = (...a) => {
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-C', src, ...a], { encoding: 'utf8', env, timeout: 30000 });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  g('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(src, 'a'), '1');
  g('add', 'a');
  g('commit', '-q', '-m', 'uno');
  const old = g('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(src, 'a'), '2');
  g('commit', '-q', '-am', 'dos');
  const head = g('rev-parse', 'HEAD');
  const pub = W.makeBare(d, { head: old, tag: W.OLD_TAG, name: 'pub.git', source: src });
  const next = W.makeBare(d, { head, tag: W.NEW_TAG, old, name: 'next.git', source: src });
  const at = (bare, ref) => spawnSync('git', ['-C', bare, 'rev-parse', '--verify', '-q', `${ref}^{commit}`], { encoding: 'utf8' }).stdout.trim();
  assert.strictEqual(at(pub, 'refs/heads/main'), old);
  assert.strictEqual(at(pub, W.OLD_TAG), old);
  assert.strictEqual(at(pub, W.NEW_TAG), '');
  assert.strictEqual(at(next, 'refs/heads/main'), head);
  assert.strictEqual(at(next, W.NEW_TAG), head);
  assert.strictEqual(at(next, W.OLD_TAG), old);
  fs.rmSync(d, { recursive: true, force: true });
});

// 🔴 Falla con: el filtro de «waiver-key» tomaba también las «@fix-T-389-T-bajos», que en Windows se saltean a propósito,
// y cualquier prueba salteada dejaba el escenario edges «no medido» (rojo) en cada pedido.
test('T10 waiver-key: el filtro toma todas las T-389 y sólo las «bajos» se saltean, con el motivo declarado', () => {
  const source = fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'signature-list.test.js'), 'utf8');
  const noWin = /^const NO_WIN = '([^']*)'/m.exec(source);
  assert.ok(noWin && noWin[1].startsWith(W.T389_DECLARED_SKIP), 'el motivo de signature-list empieza con el que acepta el guion');
  const blocks = source.split(/\n(?=test\()/).filter((b) => /^test\('[^']*@fix-T-389-T/.test(b));
  const pattern = new RegExp(W.T389);
  const keys = blocks.filter((b) => W.T389_KEY.test(/^test\('([^']*)'/.exec(b)[1]));
  assert.ok(keys.length > 0, 'hay pruebas de la clave');
  assert.ok(blocks.length > keys.length, 'hay pruebas «bajos»');
  for (const b of blocks) assert.ok(pattern.test(/^test\('([^']*)'/.exec(b)[1]), `el filtro la toma: ${b.slice(0, 80)}`);
  for (const b of keys) assert.ok(!/\.skip\(/.test(b), `una prueba de la clave no se saltea: ${b.slice(0, 80)}`);
  for (const b of blocks) for (const m of b.matchAll(/\.skip\(([^)]*)\)/g)) assert.strictEqual(m[1].trim(), 'NO_WIN', `se saltea sólo con NO_WIN: ${b.slice(0, 80)}`);
});

test('T11 waiver-key: el veredicto separa lo salteado a propósito de lo que tiene que correr', () => {
  const tap = (lines, pass, fail = 0) => `${lines.join('\n')}\n# pass ${pass}\n# fail ${fail}\n`;
  const key = 'ok 1 - Lista_Clave — @fix-T-389-T';
  const keyMore = 'ok 1 - Lista_Clave — @fix-T-389-T @otra-marca';
  const lowOk = 'ok 2 - Lista_Baja — @fix-T-389-T-bajos';
  const lowSkip = `ok 3 - Lista_BajaEnlaces — @fix-T-389-T-bajos # SKIP ${W.T389_DECLARED_SKIP}: crear enlaces pide permisos`;
  assert.strictEqual(W.waiverKeyVerdict(tap([key, lowOk, lowSkip], 2), 0).status, 'ok');
  assert.strictEqual(W.waiverKeyVerdict(tap([keyMore, lowSkip], 1), 0).status, 'ok', 'una marca después de la clave no la saca');
  assert.strictEqual(W.waiverKeyVerdict(tap([`${key} # SKIP ${W.T389_DECLARED_SKIP}: x`, lowOk], 1), 0).status, 'not_measured', 'la clave no se saltea');
  assert.strictEqual(W.waiverKeyVerdict(tap([key, 'ok 3 - Lista_Baja — @fix-T-389-T-bajos # SKIP otro motivo'], 1), 0).status, 'not_measured', 'otro motivo no vale');
  assert.strictEqual(W.waiverKeyVerdict(tap([key, 'ok 3 - Lista_Baja — @fix-T-389-T-bajos # TODO falta'], 1), 0).status, 'not_measured', 'un pendiente no vale');
  assert.strictEqual(W.waiverKeyVerdict(tap([lowOk, lowSkip], 1), 0).status, 'not_measured', 'sin la clave no midió');
  assert.strictEqual(W.waiverKeyVerdict(tap([key, 'not ok 2 - Lista_Baja — @fix-T-389-T-bajos'], 1, 1), 1).status, 'finding');
  assert.ok(W.waiverKeyVerdict(tap([], 0), 0).blocked, 'ninguna corrió');
});

// 🔴 Falla con: la instalación de las herramientas de lint salteada en Windows contada como verde, o con menos pruebas
//    de las que tiene que correr.
test('T12 @story-10.4 @ac-12 lint-install: las pruebas de la instalación corren todas en Windows, y salteadas no son verde', () => {
  const tap = (pass, fail = 0, skipped = 0) => `# pass ${pass}\n# fail ${fail}\n# skipped ${skipped}\n`;
  assert.ok(W.STEP_IDS.edges.includes('lint-install'), 'el paso es del escenario edges');
  assert.strictEqual(W.LINT_INSTALL, '@lint-install');
  assert.strictEqual(W.lintInstallVerdict(tap(4), 0).status, 'ok');
  assert.strictEqual(W.lintInstallVerdict(tap(3, 0, 1), 0).status, 'not_measured', 'una salteada no es verde');
  assert.strictEqual(W.lintInstallVerdict(tap(3), 0).status, 'not_measured', 'faltan pruebas');
  assert.strictEqual(W.lintInstallVerdict(tap(3, 1), 1).status, 'finding');
  assert.ok(W.lintInstallVerdict(tap(0), 1).blocked, 'ninguna corrió');
  // el reporte de Windows muestra la cola de la salida: el veredicto nombra cada prueba en rojo con su error
  const rojo = `ok 1 - @lint-install T13 a\nnot ok 2 - @lint-install T14 b\n  ---\n  duration_ms: 3\n  error: |-\n    quedó la carpeta a medias\n  code: 'ERR'\n  ...\n${tap(3, 1)}`;
  assert.match(W.lintInstallVerdict(rojo, 1).detail, /T14 b — quedó la carpeta a medias$/m, 'la clave siguiente (code:) no entra en el error');
  // un error de un renglón, y dos rojas seguidas: cada una con el suyo
  const dos = `not ok 1 - @lint-install T14 b\n  ---\n  error: 'no encuentro npm'\n  ...\nnot ok 2 - @lint-install T15 c\n  ---\n  error: |-\n    carpeta ocupada\n\n    EBUSY\n  stack: x\n  ...\n${tap(2, 2)}`;
  const det = W.lintInstallVerdict(dos, 1).detail;
  assert.match(det, /T14 b — 'no encuentro npm'$/m);
  assert.match(det, /T15 c — carpeta ocupada EBUSY$/m);
  // las de verdad llevan la marca: el filtro del paso las encuentra
  const src = fs.readFileSync(path.join(__dirname, 'lint-baseline.test.js'), 'utf8');
  assert.strictEqual((src.match(/^test\('[^']*@lint-install /gm) || []).length, 4);
});

// 🔴 Falla con: el Windows del pedido no corre las pruebas de los lanzamientos (un .cmd de verdad, los argumentos
//    de un guion, el comando copiado, el número del portón), o cuenta como verde una salteada.
test('T12b @fix-T-1118 windows-launch: las pruebas de los lanzamientos corren todas en Windows, y salteadas no son verde', () => {
  const tap = (pass, fail = 0, skipped = 0) => `# pass ${pass}\n# fail ${fail}\n# skipped ${skipped}\n`;
  assert.ok(W.STEP_IDS.edges.includes('windows-launch'), 'el paso es del escenario edges');
  assert.strictEqual(W.WINDOWS_LAUNCH, '@windows-launch');
  assert.strictEqual(W.windowsLaunchVerdict(tap(4), 0).status, 'ok');
  assert.strictEqual(W.windowsLaunchVerdict(tap(3, 0, 1), 0).status, 'not_measured', 'el .cmd salteado no es verde');
  assert.strictEqual(W.windowsLaunchVerdict(tap(3), 0).status, 'not_measured', 'faltan pruebas');
  assert.strictEqual(W.windowsLaunchVerdict(tap(3, 1), 1).status, 'finding');
  assert.ok(W.windowsLaunchVerdict(tap(0), 1).blocked, 'ninguna corrió');
  // el filtro encuentra las cuatro en la suite de verdad
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'tests', 'tooling-portable.test.js'), 'utf8');
  assert.strictEqual((src.match(/^test\('[^']*@windows-launch/gm) || []).length, 4);
});

// 🔴 Falla con: el Windows del pedido no corre la prueba del freno de empujes con las rutas del bash de Git (`cd /c/… &&`,
//    `git -C /c/…`), o cuenta como verde una salteada: el caso de T-1466 sólo se ve en un Windows de verdad.
test('T12c @fix-T-1466 push-repo: la prueba del freno de empujes con rutas del bash de Git corre en Windows, y salteada no es verde', () => {
  const tap = (pass, fail = 0, skipped = 0) => `# pass ${pass}\n# fail ${fail}\n# skipped ${skipped}\n`;
  assert.ok(W.STEP_IDS.edges.includes('push-repo'), 'el paso es del escenario edges');
  assert.strictEqual(W.WINDOWS_PUSH_REPO, '@windows-push-repo');
  assert.strictEqual(W.windowsPushRepoVerdict(tap(1), 0).status, 'ok');
  assert.strictEqual(W.windowsPushRepoVerdict(tap(0, 0, 1), 0).status, 'not_measured', 'salteada no es verde');
  assert.strictEqual(W.windowsPushRepoVerdict(tap(0, 1), 1).status, 'finding');
  assert.ok(W.windowsPushRepoVerdict(tap(0), 1).blocked, 'ninguna corrió');
  // el filtro encuentra la prueba en la suite de verdad, y el paso corre con los demás del escenario
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'tests', 'save-brake-push-cd-repo.test.js'), 'utf8');
  assert.strictEqual((src.match(/^test\('[^']*@windows-push-repo/gm) || []).length, 1);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'ci', 'windows-pr.js'), 'utf8'), /if \(!report\.blocked\) stepPushRepo\(report\);/);
});

test('T13 @fix-T-908 git-in-workdir: qué git contestó, y el veredicto de la variable en cada Node', () => {
  assert.ok(W.STEP_IDS.edges.includes('git-in-workdir'), 'el paso es del escenario edges');
  assert.strictEqual(W.whichGit('git version 2.47.1.windows.1'), 'real');
  assert.strictEqual(W.whichGit('v24.21.0'), 'fake');
  assert.strictEqual(W.whichGit('ENOENT'), 'other');
  const real = 'git version 2.47.1';
  const fake = 'v24.21.0';
  const row = (over = {}) => Object.assign({ label: 'n', node: 'v24.21.0', uv: '1.51.0', without: fake, withoutCwd: fake, shellWithout: fake,
    childOnly: fake, withVar: real, withVarCwd: real, parentVarChildEnv: real, shellWithVar: real, grandchildClean: fake }, over);
  // la variable tapa el falso en los dos Node: ok, y el detalle dice cada caso y lo informativo
  let v = W.gitWorkdirVerdict([row(), row({ label: 'otro', node: 'v22.0.0' })]);
  assert.strictEqual(v.status, 'ok', v.detail);
  assert.match(v.detail, /withVar=real withVarCwd=real parentVarChildEnv=real shellWithVar=real/);
  assert.match(v.detail, /se lee del proceso que lanza/);
  assert.match(v.detail, /cada proceso que arranca tiene que ponerla/);
  // corre el falso con la variable, también por consola o con el entorno del hijo armado a mano: hallazgo
  for (const c of ['withVar', 'withVarCwd', 'parentVarChildEnv', 'shellWithVar']) {
    v = W.gitWorkdirVerdict([row(), row({ [c]: fake })]);
    assert.strictEqual(v.status, 'finding', c);
    assert.match(v.detail, new RegExp(`corrió el falso en ${c}`));
  }
  // git no corrió con la variable: no medido, sin culpar a la variable
  v = W.gitWorkdirVerdict([row({ shellWithVar: 'ETIMEDOUT' })]);
  assert.strictEqual(v.status, 'not_measured');
  assert.match(v.detail, /git no corrió en shellWithVar: ETIMEDOUT/);
  // un control a medias (uno de los tres corrió el real): el agujero no se reprodujo entero, no medido
  for (const c of ['without', 'withoutCwd', 'shellWithout']) assert.strictEqual(W.gitWorkdirVerdict([row({ [c]: real })]).status, 'not_measured', c);
  // un Node que no se pudo bajar: no medido, nunca verde
  v = W.gitWorkdirVerdict([row(), { label: 'Node 22', error: 'contestó 503' }]);
  assert.strictEqual(v.status, 'not_measured');
  assert.ok(W.gitWorkdirVerdict([]).blocked, 'sin ningún Node no hay ensayo');
  // la medición viaja por `-e` en Windows: sin comillas dobles
  assert.ok(!W.GIT_PROBE.includes('"'), 'GIT_PROBE sin comillas dobles');
});

test('T14 @fix-T-908 git-in-workdir: la medición corre en un Node y contesta todos los casos', () => {
  const dir = tmp();
  try {
    const r = spawnSync(process.execPath, ['-e', W.GIT_PROBE], { cwd: dir, encoding: 'utf8', windowsHide: true });
    assert.strictEqual(r.status, 0, r.stderr);
    const got = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
    assert.deepStrictEqual(Object.keys(got).sort(), ['node', 'uv', ...W.GIT_PROBE_CASES].sort());
    // sin git falso en la carpeta, el del PATH, en todos los casos (el nieto incluido)
    for (const c of W.GIT_PROBE_CASES) assert.strictEqual(W.whichGit(got[c]), 'real', `${c}: ${got[c]}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// 🔴 Falla con: rechazar la ruta de una suite escrita desde la raíz del repo, correrla dos veces si va de las dos formas, o
//    no decir cuál se le parece cuando no existe: la corrida gasta dos máquinas y no mide nada
test('T2013 NamedSuites_RepoRootPrefix_AcceptedAndSuggested', () => {
  const run = (text) => [1, 2].flatMap((i) => W.namedSuites(text, i).run).sort();
  const skill = W.brakeSuites().find((r) => r.startsWith('tycon-pipeline/'));
  assert.ok(skill, 'una suite de skills/');
  assert.deepStrictEqual(run(`scripts/tests/windows-pr.test.js,skills/${skill}`), [skill, 'tests/windows-pr.test.js'].sort());
  assert.deepStrictEqual(run('scripts/tests/windows-pr.test.js,tests/windows-pr.test.js'), ['tests/windows-pr.test.js']);
  // el prefijo es el de su carpeta, y uno solo
  for (const bad of ['skills/tests/windows-pr.test.js', 'scripts/scripts/tests/windows-pr.test.js', `scripts/${skill}`]) assert.match(W.namedSuites(bad, 1).problem, /no es la ruta de una suite portable/, bad);
  // la parecida: otra carpeta, otra extensión, o una suite que va en partes
  for (const bad of ['windows-pr.test.js', 'scripts/test/windows-pr.test.js', 'tests/windows-pr.test.sh']) assert.match(W.namedSuites(bad, 1).problem, /\(parecida: tests\/windows-pr\.test\.js\)$/, bad);
  assert.match(W.namedSuites('tests/safety-escape.test.js', 1).problem, /\(parecida: \S*safety-escape\.p\d+\.test\.js, /);
  // ninguna parecida, o una que en Windows no corre: ofrecerla gastaría otra corrida
  for (const bad of ['tests/no-existe.test.js', 'install-guard.test.sh']) assert.doesNotMatch(W.namedSuites(bad, 1).problem, /parecida/, bad);
  assert.match(W.namedSuites('scripts/tests/install-guard.test.sh', 1).problem, /no corre en Windows por diseño/);
});

// 🔴 Falla con: que la noche o las suites nombradas pierdan sus 30 minutos por suite (una sana sale cortada), que los frenos
//    pierdan el suyo, corto, o que las doce suites más lentas nombradas juntas no entren en el tope del paso
test('T2013 NamedSuites_UseTheNightCap_BrakesKeepTheirs', { skip: process.platform === 'win32' && 'el corredor de mentira es de la prueba: en Windows corre el de verdad' }, async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-pr-cap-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  t.mock.method(console, 'log', () => {});
  const stdout = ['✅ windows-pr.test.js (2s)', 'suites-portables: 1 corridas · 1 verdes · 0 rojas · 0 no medidas · 2s con 4 a la vez'].join('\n');
  const capsOf = async (scenario, part) => {
    let seen = null;
    await W.scenarioSuites(W.newReport(scenario, 'block'), work, part, [], { run: async (_cmd, _args, o) => { seen = o; return { code: 0, stdout, out: stdout, ms: 5, timedOut: false }; } });
    assert.strictEqual(seen.env.TYCON_PORTABLE_WEIGHT_SET, 'windows', 'se reparten con lo que tardan en Windows');
    return { suite: seen.env.TYCON_PORTABLE_CAP_MS, step: seen.capS };
  };
  const only = ['tests/windows-pr.test.js'];
  const night = await capsOf(W.SUITE_SCENARIOS[0], { i: 1, n: W.SUITE_PARTS });
  const named = await capsOf(W.NAMED_SCENARIOS[0], { i: 1, n: W.NAMED_SCENARIOS.length, only });
  const brakes = await capsOf(W.BRAKE_SCENARIOS[0], { i: 1, n: W.BRAKE_SCENARIOS.length, only });
  assert.strictEqual(night.suite, String(W.NIGHT_SUITE_CAP_S * 1000), 'la noche, el suyo y no el del corredor');
  assert.strictEqual(named.suite, night.suite, 'el tope de cada suite, el de la noche');
  assert.strictEqual(brakes.suite, String(W.BRAKE_SUITE_CAP_S * 1000), 'los frenos, el suyo');
  // una suite colgada que arranca al principio se corta sola; una que arranca tarde corta su parte entera, en rojo
  assert.ok(W.BRAKE_SUITE_CAP_S < W.NIGHT_SUITE_CAP_S && W.NIGHT_SUITE_CAP_S < night.step, `${W.NIGHT_SUITE_CAP_S} s de una suite en ${night.step} s de su parte`);
  // las doce que más pesan en Windows, con el reparto de verdad y de a cuatro por máquina, entran en el tope del paso con lo
  // que tarda cada una. Si varias llegaran a su tope no entrarían: la parte sale cortada, en rojo
  const { weights } = require('../ci/suites-shard.js').readWeights(path.join(ROOT, 'scripts', 'ci', 'suites-weights.json'), 'windows');
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'suites.json'), 'utf8'));
  const weightOf = (ruta) => (Object.hasOwn(weights, path.posix.basename(ruta)) ? weights[path.posix.basename(ruta)] : 0);
  const heaviest = [...cfg.diarias, ...cfg.semanales].filter((e) => Array.isArray(e.requiere) && !e.requiere.length && !Object.hasOwn(W.NOT_ON_WINDOWS, e.ruta))
    .map((e) => e.ruta).sort((a, b) => weightOf(b) - weightOf(a)).slice(0, 12);
  for (const i of [1, 2]) {
    const mine = W.namedSuites(heaviest.join(','), i).run;
    const busy = [0, 0, 0, 0];
    for (const s of mine.map(weightOf).sort((a, b) => b - a)) busy[busy.indexOf(Math.min(...busy))] += s;
    assert.ok(mine.length && Math.max(...busy) < named.step, `parte ${i}: ${mine.length} suites tardan ${Math.max(...busy)} s y no entran en ${named.step} s`);
  }
});

// 🔴 Falla con: un texto de afuera que llega a un comando o a la salida sin escapar; una ruta que no es de la lista; o una
// corrida de suites sueltas que no dice que es parcial
test('NamedSuites_OnlyListedPaths_OutsideTextNeverEchoedRaw', () => {
  const two = [1, 2].flatMap((i) => W.namedSuites('tests/windows-pr.test.js, tests/ci-downloads.test.js\ntests/windows-pr.test.js', i).run);
  assert.deepStrictEqual(two.sort(), ['tests/ci-downloads.test.js', 'tests/windows-pr.test.js'], 'entre las dos partes, cada una una vez');
  for (const bad of ['', '  ', ',', undefined]) assert.match(W.namedSuites(bad).problem, /ninguna suite/);
  for (const bad of ['windows-pr.test.js', '../tests/windows-pr.test.js', 'tests/windows-pr.test.js;whoami', '$(whoami)', '__proto__', 'tests/no-existe.test.js']) {
    assert.match(W.namedSuites(bad).problem, /no es la ruta de una suite portable/, bad);
  }
  // una buena no tapa a una mala, y un carácter de control no sale crudo (la plataforma lee órdenes de la salida)
  assert.ok(W.namedSuites('tests/windows-pr.test.js,nada').problem);
  assert.doesNotMatch(W.namedSuites('a\u001b[31m\u0007é').problem.replace(/^[^"]*/, ''), /[^\x20-\x7e]/);
  assert.match(W.namedSuites('tests/install-guard.test.sh').problem, /no corre en Windows por diseño/);
  const many = Array.from({ length: W.NAMED_MAX + 1 }, (_, i) => `tests/x${i}.test.js`).join(',');
  assert.match(W.namedSuites(many).problem, /tope/);
  // la corrida entera: sin nombrar nada no es verde, y el resultado dice que es parcial
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'named-suites-'));
  try {
    const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'ci', 'windows-pr.js'), '--scenario', W.NAMED_SCENARIOS[0], '--work', path.join(dir, 'w'), '--mode', 'block', '--suites', 'nada'], { encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md') } });
    assert.notStrictEqual(r.status, 0, r.stdout);
    assert.ok(r.stdout.includes(W.PARTIAL_NOTE) && fs.readFileSync(path.join(dir, 'summary.md'), 'utf8').includes(W.PARTIAL_NOTE), r.stdout + r.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T15 @fix-T-1053 las partes de las suites: todas en el guion, del 1 al n, y nada más es una parte', () => {
  assert.strictEqual(W.SUITE_SCENARIOS.length, W.SUITE_PARTS);
  // en el pedido, sólo las de los frenos; las partes de la noche se aceptan pero no van en la matriz
  for (const sc of W.BRAKE_SCENARIOS) { assert.ok(W.SCENARIOS.includes(sc), sc); assert.ok(W.runsSuites(sc), sc); assert.strictEqual(W.suitePart(sc), null, sc); }
  for (const sc of W.SUITE_SCENARIOS) { assert.ok(!W.SCENARIOS.includes(sc), sc); assert.ok(W.ALL_SCENARIOS.includes(sc), sc); assert.ok(W.runsSuites(sc), sc); }
  assert.ok(!W.runsSuites('edges'));
  // las de los frenos: portables de suites.json, todas con el nombre de un freno, y ninguna de otra cosa
  const brakes = W.brakeSuites();
  assert.ok(brakes.length >= 40, `sólo ${brakes.length}`);
  for (const r of brakes) assert.ok(W.BRAKE_SUITES.test(path.posix.basename(r)), r);
  assert.ok(brakes.some((r) => /safety-escape/.test(r)) && brakes.some((r) => /bash-write/.test(r)) && brakes.some((r) => /shell-parse/.test(r)));
  assert.ok(!brakes.some((r) => /windows-pr\.test\.js$/.test(r)));
  // el arranque único toca el arranque de todas las máquinas: sus pruebas van en cada pedido, no sólo a la noche
  assert.ok(brakes.some((r) => /startup-notices\.test\.js$/.test(r)), 'la del arranque único');
  // la diferencial de los lectores de comandos contra su corpus también corre en Windows, con shfmt instalado por la CI
  assert.ok(brakes.some((r) => /shell-readers-differential\.test\.js$/.test(r)), 'la diferencial de los lectores');
  // y en Windows, sin shfmt en el PATH las suites de los frenos no se ensayan: el paso que lo instala no llegó
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'shfmt-pr-'));
  try {
    assert.strictEqual(W.shfmtOnPath({ PATH: dir }, true), null);
    fs.writeFileSync(path.join(dir, 'shfmt.exe'), '');
    assert.strictEqual(W.shfmtOnPath({ PATH: `C:\\nada;${dir}` }, true), path.join(dir, 'shfmt.exe'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  W.SUITE_SCENARIOS.forEach((sc, k) => assert.deepStrictEqual(W.suitePart(sc), { i: k + 1, n: W.SUITE_PARTS }));
  for (const no of ['edges', `suites-0-of-${W.SUITE_PARTS}`, `suites-${W.SUITE_PARTS + 1}-of-${W.SUITE_PARTS}`, 'suites-1-of-99', 'suites-1-of-8x']) assert.strictEqual(W.suitePart(no), null, no);
  // lo que no corre en Windows por diseño lleva su motivo, y es una suite declarada
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'suites.json'), 'utf8'));
  const rutas = new Set([...(cfg.diarias || []), ...(cfg.semanales || [])].map((e) => e && e.ruta));
  for (const [ruta, why] of Object.entries(W.NOT_ON_WINDOWS)) { assert.ok(rutas.has(ruta), ruta); assert.ok(String(why).trim().length > 10, ruta); }
});

test('NotOnWindows_InstallGuard_DeclaredWithReason_NotAKnownFailure @fix-T-1120 el instalador del freno de producción no corre en Windows, con su motivo', () => {
  const ruta = 'tests/install-guard.test.sh';
  assert.ok(Object.prototype.hasOwnProperty.call(W.NOT_ON_WINDOWS, ruta), 'la suite del instalador no está declarada fuera de Windows');
  assert.match(W.NOT_ON_WINDOWS[ruta], /no se instala en Windows/);
  assert.match(W.NOT_ON_WINDOWS[ruta], /sólo desde una Mac/);
  // y su actualizador, que instala ese mismo instalador
  assert.match(W.NOT_ON_WINDOWS['tests/update-guard.test.sh'] || '', /sólo se instala en Mac/);
  // es una decisión, no una falla anotada: no va en las dos listas
  const { known } = W.readKnown();
  assert.ok(!known.some((k) => k.step === 'suite:install-guard.test.sh'));
  // el catálogo de producción sí se revisa en Windows: su suite corre
  assert.ok(!Object.prototype.hasOwnProperty.call(W.NOT_ON_WINDOWS, 'tests/lint-production-json.test.sh'));
});

test('NotOnWindows_GateOnlySuites_Declared_TheOnesThatAlsoMeasureTheBrakeStay @T-1963 las suites que miden sólo la puerta de producción no corren en Windows; las que además miden el freno solo, sí', () => {
  for (const ruta of ['tests/prod-firewall.test.sh', 'tests/prod-firewall-deleted-server.test.sh']) {
    assert.match(W.NOT_ON_WINDOWS[ruta] || '', /sólo la puerta de producción/, ruta);
    assert.match(W.NOT_ON_WINDOWS[ruta], /sólo desde una Mac/, ruta);
  }
  // la suite de la puerta tampoco: los casos del freno van en prod-access-guard, que corre en Windows
  assert.match(W.NOT_ON_WINDOWS['tests/tycon-prod-sql.test.sh'] || '', /sólo existe en Mac/);
  // ni la de lo que anota la puerta al empezar y al terminar: su aviso del cuadro va en session-approval-interrupted, que sí corre
  assert.match(W.NOT_ON_WINDOWS['tests/prod-sql-interrupted.test.sh'] || '', /sólo la puerta de producción/);
  assert.match(W.NOT_ON_WINDOWS['tests/prod-sql-interrupted.test.sh'], /sólo desde una Mac/);
  assert.ok(!Object.prototype.hasOwnProperty.call(W.NOT_ON_WINDOWS, 'tests/session-approval-interrupted.test.js'));
  // sacarla de Windows no la apaga en otro lado: sigue portable en suites.json, y la Mac y la CI de Linux la corren
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'suites.json'), 'utf8'));
  const entry = [...(cfg.diarias || []), ...(cfg.semanales || [])].find((e) => e && e.ruta === 'tests/prod-sql-interrupted.test.sh');
  assert.ok(entry, 'prod-sql-interrupted.test.sh no está en suites.json');
  assert.deepStrictEqual(entry.requiere, [], 'prod-sql-interrupted.test.sh dejó de ser portable: ni la Mac ni Linux la correrían');
  assert.ok(!Object.prototype.hasOwnProperty.call(W.NOT_ON_WINDOWS, 'tests/prod-access-guard.test.sh'));
  // el freno corre en Windows (lo registra Codex), y estas dos miden veredictos suyos que ninguna otra suite mide ahí
  for (const ruta of ['tests/prod-emergency.test.sh', 'tests/prod-azure-admin.test.sh', 'tests/production-single-name.test.sh']) {
    assert.ok(!Object.prototype.hasOwnProperty.call(W.NOT_ON_WINDOWS, ruta), `${ruta} no se declara fuera de Windows`);
  }
});

test('NotOnWindows_GuidedLab_BothPartsDeclared_TheRealRehearsalRunsThere', () => {
  for (const ruta of ['tests/windows-guided-lab.p1.test.js', 'tests/windows-guided-lab.p2.test.js']) assert.match(W.NOT_ON_WINDOWS[ruta] || '', /ensayo de verdad/, ruta);
});

test('NotOnWindows_TeamPipelines_Declared @T-2221 las dos suites que miden los pipelines del equipo no van en la noche de Windows, con su motivo', () => {
  for (const ruta of ['tests/fetch-repos-template.test.sh', 'tests/pr-suites-shards.test.js']) assert.match(W.NOT_ON_WINDOWS[ruta] || '', /la copia pública no los trae/, ruta);
});

// 🔴 Falla con: dar por verde una parte de la noche donde una suite dejó de medir y nadie la declaró
test('NightPart_OneUndeclaredSuiteNotMeasured_IsRed @T-2221', { skip: process.platform === 'win32' && 'el corredor de mentira es de la prueba: en Windows corre el de verdad' }, async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-pr-not-measured-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const codeWith = async (notMeasured) => {
    const stdout = `suites-portables: 53 corridas · 53 verdes · 0 rojas · ${notMeasured} no medidas · 61s con 4 a la vez`;
    const r = W.newReport(W.SUITE_SCENARIOS[2], 'block');
    await W.scenarioSuites(r, work, { i: 3, n: W.SUITE_PARTS }, [], { run: async () => ({ code: 0, stdout, out: stdout, ms: 5, timedOut: false }) });
    return W.verdict(r, { isWin: true }).code;
  };
  assert.deepStrictEqual([await codeWith(0), await codeWith(1)], [0, 1]);
});

test('NotOnWindows_BrakeSuites_LeftOutBeforeTheParts (10.6) una suite de los frenos que no corre en Windows no va en ninguna parte', () => {
  // prod-guard-session-start tiene nombre de freno: si iba en la lista de una parte, el corredor la salteaba primero y
  // después decía que la lista nombraba una suite que no es portable, y la parte entera salía «no pude ensayar»
  const ruta = 'tests/prod-guard-session-start.test.sh';
  assert.ok(Object.prototype.hasOwnProperty.call(W.NOT_ON_WINDOWS, ruta), 'la suite del arranque del freno de producción no está declarada fuera de Windows');
  assert.ok(W.BRAKE_SUITES.test(path.posix.basename(ruta)), 'ya no tiene nombre de freno: esta prueba no mide nada');
  const enLasPartes = W.BRAKE_SCENARIOS.flatMap((sc) => W.brakeSuites(W.brakePart(sc)));
  for (const r of Object.keys(W.NOT_ON_WINDOWS)) {
    assert.ok(!W.brakeSuites().includes(r), `${r} está en la lista de los frenos`);
    assert.ok(!enLasPartes.includes(r), `${r} está en una parte de los frenos`);
  }
});

test('T16 @fix-T-1053 lo que dejó el corredor: el resumen, una entrada por suite roja y los tiempos del renglón marcado', () => {
  const out = [
    'suites-portables: parte 1 de 8 …',
    '✅ a.test.js (2s)',
    'SUITE-TIMES {"v":1,"wall_ms":61000,"suites":[{"s":"tests/a.test.js","ms":2000,"exit":0},{"s":"tests/b.test.sh","ms":9000,"exit":1}]}',
    'LEFTOVER-TMP {"tests/a.test.js":3}',
    '',
    'suites-portables: 2 corridas · 1 verdes · 1 rojas · 0 no medidas · 61s con 4 a la vez',
    '❌ portables que en una HOME vacía y sin herramientas NO dieron verde — se corrige su `requiere`…',
    '   · tests/b.test.sh (exit 1) — ❌ caso 3',
  ].join('\r\n');
  const o = W.suitesOutcome(out, { mark: 'SUITE-TIMES ' });
  assert.match(o.summary, /^2 corridas · 1 verdes · 1 rojas/);
  assert.deepStrictEqual(o.red, [{ name: 'b.test.sh', line: 'tests/b.test.sh (exit 1) — ❌ caso 3' }]);
  assert.strictEqual(o.wallMs, 61000);
  assert.deepStrictEqual(o.times.map((t) => t.name), ['b.test.sh', 'a.test.js']);
  assert.deepStrictEqual(o.green, ['a.test.js']);
  // cuánto dejó cada suite en su carpeta temporal, tal como lo escribió el corredor
  assert.strictEqual(o.leftover, 'LEFTOVER-TMP {"tests/a.test.js":3}');
  assert.strictEqual(W.suitesOutcome(out.replace(/LEFTOVER-TMP.*/, '')).leftover, null);
  // la lista de rojas termina donde termina: los renglones del control del árbol que vienen después no son suites
  const conArbol = W.suitesOutcome(`${out}\n❌ suites-portables: una suite cambió skills/…\n   · apareció: /x/skills/y.txt`);
  assert.deepStrictEqual(conArbol.red.map((x) => x.name), ['b.test.sh']);
  // sin el renglón final no hay veredicto: no pudo correr
  assert.ok(W.suitesOutcome('❌ suites-portables: no quedó node en el PATH armado').problem);
});

test('T17 @fix-T-1053 una suite roja en Windows se anota en `suites` y vale en la parte que la corra; otra suite frena', () => {
  const dir = tmp();
  const file = path.join(dir, 'known');
  const entry = { scenario: 'suites', step: 'suite:windows-pr.test.js', task: 'T-1', why: 'falla en Windows', match: 'exit 1' };
  writeKnown(file, [entry]);
  const list = W.readKnown(file);
  assert.ok(list.known, list.problem);
  const sc = W.SUITE_SCENARIOS[W.SUITE_SCENARIOS.length - 1];
  const r = W.newReport(sc, 'block');
  W.step(r, 'suite:windows-pr.test.js', 'finding', 'tests/windows-pr.test.js (exit 1)');
  W.step(r, 'portable-suites', 'ok', '1 corridas');
  assert.strictEqual(W.verdict(r, { known: list.known, isWin: true }).code, 0);
  W.step(r, 'suite:otra.test.js', 'finding', 'tests/otra.test.js (exit 1)');
  assert.strictEqual(W.verdict(r, { known: list.known, isWin: true }).code, 1);
  // la anotada que corrió verde (su paso `ok`) sobra: con block frena
  const verde = W.newReport(sc, 'block');
  W.step(verde, 'suite:windows-pr.test.js', 'ok', 'windows-pr.test.js dio verde');
  W.step(verde, 'portable-suites', 'ok', '1 corridas');
  const vv = W.verdict(verde, { known: list.known, isWin: true });
  assert.strictEqual(vv.code, 1);
  assert.strictEqual(vv.staleBlocks.length, 1);
  // la anotación no vale en un escenario que no es de suites, y una suite que no está en suites.json no se anota
  assert.strictEqual(W.verdict(Object.assign(W.newReport('edges', 'block'), { steps: r.steps.slice(0, 1) }), { known: list.known, isWin: true }).code, 1);
  writeKnown(file, [Object.assign({}, entry, { step: 'suite:no-existe.test.js' })]);
  assert.ok(W.readKnown(file).problem);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('T18 @fix-T-1053 una parte cortada por el tope dice cuántas terminó, cuáles en rojo y cuánto tardó cada una', () => {
  const out = [
    'suites-portables: parte 2 de 8 (repartidas por peso con scripts/ci/suites-shard.js, juego github): 147 de 1174 portables · ~1319 s de peso',
    '✅ a.test.js (12s)',
    '❌ b.test.sh — exit 1 (40s)',
    '     lo que falló (1):',
    '       ❌ caso 3',
    '✅ c.test.js (3s)',
  ].join('\r\n');
  const p = W.partialSuites(out);
  assert.strictEqual(p.planned, 147);
  assert.deepStrictEqual(p.green, [{ name: 'a.test.js', s: 12 }, { name: 'c.test.js', s: 3 }]);
  assert.deepStrictEqual(p.red, [{ name: 'b.test.sh', s: 40, line: 'b.test.sh (exit 1)', block: ['     lo que falló (1):', '       ❌ caso 3'] }]);
  assert.deepStrictEqual(W.partialSuites('nada').planned, null);
});

// 🔴 mutación (T-1739): leer de una verde sólo su nombre y sus segundos; el registro del corredor se borra con la
// máquina de Windows y lo que midió no llega a la salida del trabajo.
test('T18b @ficha-T-1739 partialSuites lee lo que midió cada verde, y la verde sigue contando como verde', () => {
  const out = [
    '✅ mide.test.js (4s)',
    '     ℹ peor comando: 412 ms de un tope de 1000',
    '     ℹ … y 3 renglón(es) más de lo que midió',
    '✅ muda.test.js (1s)',
    '❌ roja.test.sh — exit 1 (2s)',
    '     ℹ no es de una verde',
  ].join('\r\n');
  const p = W.partialSuites(out);
  assert.deepStrictEqual(p.green, [{ name: 'mide.test.js', s: 4 }, { name: 'muda.test.js', s: 1 }]);
  assert.deepStrictEqual(p.measured, [{ name: 'mide.test.js', lines: ['ℹ peor comando: 412 ms de un tope de 1000', 'ℹ … y 3 renglón(es) más de lo que midió'] }]);
  assert.deepStrictEqual(W.suitesOutcome(`${out}\nsuites-portables: 3 corridas · 2 verdes · 1 rojas`).green, ['mide.test.js', 'muda.test.js']);
});

// la anotación de ejemplo de T19 y T19b: la arman ellas, para que arreglar una suite de verdad no las rompa
const KNOWN_EXAMPLE = [
  { scenario: 'suites', step: 'suite:bash-write-nested.p1.test.js', task: 'T-1108', why: 'ejemplo de la prueba', match: '^\\S+ \\((?:exit \\d+\\)|se agotó el tope de \\d+s)' },
  { scenario: 'suites', step: 'suite:bash-gate-clock.test.js', task: 'T-1108', why: 'ejemplo de la prueba', match: '^\\S+ \\(exit \\d+\\)' },
];

test('T19 @fix-T-1053 las suites de los frenos avisan hasta llegar a 0 rojas; las otras siguen el modo del ci.yml', () => {
  assert.deepStrictEqual([...W.WARN_UNTIL_GREEN], [...W.BRAKE_SCENARIOS]);
  for (const sc of W.BRAKE_SCENARIOS) assert.strictEqual(W.modeFor(sc, 'block'), 'warn', sc);
  for (const sc of ['install-pwsh', 'edges', W.SUITE_SCENARIOS[0]]) assert.strictEqual(W.modeFor(sc, 'block'), 'block', sc);
  // una roja de los frenos anotada con su ficha avisa; con el ci.yml en `warn`, una nueva también avisa y queda en el reporte
  const list = W.readKnown();
  assert.ok(list.known, list.problem);
  const r = W.newReport(W.BRAKE_SCENARIOS[0], W.modeFor(W.BRAKE_SCENARIOS[0], 'block'));
  W.step(r, 'suite:bash-write-nested.p1.test.js', 'finding', 'tycon-pipeline/scripts/tests/bash-write-nested.p1.test.js (exit 1) — ✖ T49');
  W.step(r, 'suite:bash-write-otra.test.js', 'finding', 'x.test.js (exit 1)');
  W.step(r, 'portable-suites', 'ok', '60 corridas');
  const v = W.verdict(r, { known: KNOWN_EXAMPLE, isWin: true });
  assert.strictEqual(v.code, 0);
  assert.strictEqual(v.knownFindings.length, 1);
  assert.strictEqual(v.knownFindings[0].task, 'T-1108');
  assert.strictEqual(v.findings.length, 1);
  // cada anotada es de una suite de los frenos y tiene la ficha de su causa
  for (const k of list.known) {
    assert.strictEqual(k.scenario, 'suites');
    assert.ok(W.BRAKE_SUITES.test(k.step.replace(/^suite:/, '')), k.step);
  }
  // y la de ejemplo es una anotación que el lector de verdad acepta
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-pr-known-'));
  try {
    for (const k of KNOWN_EXAMPLE) fs.writeFileSync(path.join(dir, W.knownFileName(k)), JSON.stringify(k));
    const example = W.readKnown(dir);
    assert.ok(example.known, example.problem);
    assert.strictEqual(example.known.length, KNOWN_EXAMPLE.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 🔴 Falla con: las suites de los frenos en puro aviso. Una suite roja que nadie anotó dejaba el trabajo en verde y
// entraba a main sin verse (bash-gate-decision-memo y prod-guard-production-named-globs, rojas en cada ejecución)
test('T19b @fix-T-1544 en las suites de los frenos una roja sin anotar frena; la anotada, la cortada en su tope y la anotación que sobra avisan', () => {
  const brake = W.BRAKE_SCENARIOS[0];
  // sólo donde el escenario avisa por WARN_UNTIL_GREEN y el ci.yml pidió frenar
  assert.deepStrictEqual([W.newBlocks(brake, 'block'), W.newBlocks(brake, 'warn'), W.newBlocks('edges', 'block'), W.newBlocks(W.SUITE_SCENARIOS[0], 'block')], [true, false, false, false]);
  const list = W.readKnown();
  assert.ok(list.known, list.problem);
  const KNOWN_RED = ['suite:bash-write-nested.p1.test.js', 'finding', 'tycon-pipeline/scripts/tests/bash-write-nested.p1.test.js (exit 1) — ✖ T49'];
  const build = (...steps) => {
    const r = W.newReport(brake, W.modeFor(brake, 'block'), { newBlocks: W.newBlocks(brake, 'block') });
    for (const s of steps) W.step(r, ...s);
    W.step(r, 'portable-suites', 'ok', '18 corridas');
    return r;
  };
  const verdictOf = (r) => W.verdict(r, { known: KNOWN_EXAMPLE, isWin: true });
  // la anotada sola: avisa, como siempre
  const known = verdictOf(build(KNOWN_RED));
  assert.deepStrictEqual([known.code, known.knownFindings.length, known.findings.length], [0, 1, 0]);
  // una que corrió y falló sin anotación: rojo, y el reporte lo dice sin llamarlo «modo block»
  const fresh = build(KNOWN_RED, ['suite:bash-gate-decision-memo.test.js', 'finding', 'tycon-pipeline/scripts/tests/bash-gate-decision-memo.test.js (exit 1) — ✖ ConstanciasTocadas']);
  const v = verdictOf(fresh);
  assert.deepStrictEqual([v.code, v.findings.map((f) => f.id)], [1, ['suite:bash-gate-decision-memo.test.js']]);
  assert.match(W.renderMarkdown(fresh, v), /❌ 1 hallazgo\(s\) nuevo\(s\), sin anotar: frenan aunque el escenario avise/);
  // la anotada con otra firma (su anotación tapa la salida con error, no un corte) cuenta como nueva
  assert.strictEqual(verdictOf(build(['suite:bash-gate-clock.test.js', 'finding', 'tycon-pipeline/scripts/tests/bash-gate-clock.test.js — terminó (exit 0) pero su salida seguía abierta'])).code, 1);
  // el corredor rojo sin ninguna suite roja también es nuevo
  const runner = W.newReport(brake, 'warn', { newBlocks: true });
  W.step(runner, 'portable-suites', 'finding', '18 corridas · 18 verdes\nuna suite cambió el árbol');
  assert.strictEqual(verdictOf(runner).code, 1);
  // cortada en su tope: no midió, y con la máquina lenta le pasa a una sana. Avisa, sola o con una anotada
  const cut = ['suite:jq-carriage-return.test.js', 'finding', 'tests/jq-carriage-return.test.js (se agotó el tope de 600s; seguían vivos: node)'];
  assert.deepStrictEqual([verdictOf(build(cut)).code, verdictOf(build(KNOWN_RED, cut)).code, verdictOf(build(cut)).findings.length], [0, 0, 1]);
  // y no tapa a la que sí falló
  assert.strictEqual(verdictOf(build(cut, ['suite:bash-gate-t1504.test.js', 'finding', 'tycon-pipeline/scripts/tests/bash-gate-t1504.test.js (exit 1)'])).code, 1);
  // una anotada que dio verde: la anotación sobra y se dice, sin frenar
  const stale = verdictOf(build(['suite:bash-write-nested.p1.test.js', 'ok', 'bash-write-nested.p1.test.js dio verde']));
  assert.deepStrictEqual([stale.code, stale.staleBlocks.length], [0, 1]);
  // sin `new_blocks` (el ci.yml en `warn`) nada de esto frena
  const warned = W.newReport(brake, W.modeFor(brake, 'warn'), { newBlocks: W.newBlocks(brake, 'warn') });
  W.step(warned, 'suite:bash-gate-decision-memo.test.js', 'finding', 'x.test.js (exit 1)');
  W.step(warned, 'portable-suites', 'ok', '18 corridas');
  assert.strictEqual(verdictOf(warned).code, 0);
});

// 🔴 Falla con: frenar a la primera. En Windows Node a veces se cae al arrancar (salida 3221225477) y una suite sana sale
// roja esa vez: sin la segunda ejecución, una caída suelta sacaría de la cola un pedido sano
test('T19c @fix-T-1544 una roja sin anotar se corre otra vez, sola, antes de frenar: la que pasa avisa como intermitente', { skip: process.platform === 'win32' && 'el corredor de mentira es de la prueba: en Windows corre el de verdad' }, async (t) => {
  const brake = W.BRAKE_SCENARIOS[0];
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-pr-retry-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const only = ['tycon-pipeline/scripts/tests/bash-gate-crash.test.js', 'tests/prod-guard-broken.test.js', 'tycon-pipeline/scripts/tests/bash-write-nested.test.js', 'tests/jq-carriage-slow.test.js', 'tests/safety-guard-fine.test.js'];
  const known = [{ scenario: 'suites', step: 'suite:bash-write-nested.test.js', task: 'T-1108', why: 'x', match: '^\\S+ \\(exit \\d+\\)' }];
  const summary = (red) => [`suites-portables: 5 corridas · ${5 - red.length} verdes · ${red.length} rojas · 0 no medidas · 61s con 4 a la vez`,
    ...(red.length ? ['❌ portables que en una HOME vacía y sin herramientas NO dieron verde — se corrige su `requiere`…', ...red.map((l) => `   · ${l}`)] : [])];
  const first = ['✅ safety-guard-fine.test.js (2s)', ...summary([
    'tycon-pipeline/scripts/tests/bash-gate-crash.test.js (exit 1) — ✖ T4',
    'tests/prod-guard-broken.test.js (exit 1) — ✖ T1',
    'tycon-pipeline/scripts/tests/bash-write-nested.test.js (exit 1) — ✖ T49',
    'tests/jq-carriage-slow.test.js (se agotó el tope de 600s; seguían vivos: node)',
  ])].join('\n');
  const second = ['✅ bash-gate-crash.test.js (3s)', ...summary(['tests/prod-guard-broken.test.js (exit 1) — ✖ T1'])].join('\n');
  const result = (stdout, code) => ({ code, stdout, out: stdout, ms: 5, timedOut: false });
  // las dos que frenarían, y sólo ellas: ni la anotada ni la cortada en su tope
  assert.deepStrictEqual(W.freshReds(W.suitesOutcome(first).red, known).map((x) => x.name), ['bash-gate-crash.test.js', 'prod-guard-broken.test.js']);
  const asked = [];
  const run = async (cmd, args, o) => { asked.push([o.env.TYCON_PORTABLE_ONLY, o.env.TYCON_PORTABLE_PARALLEL]); return asked.length === 1 ? result(first, 1) : result(second, 1); };
  const r = W.newReport(brake, 'warn', { newBlocks: true });
  await W.scenarioSuites(r, work, { i: 1, n: 4, only }, known, { run });
  // la segunda ejecución corre sólo las dos, de a una
  assert.deepStrictEqual(asked, [[only.join(','), '4'], ['tycon-pipeline/scripts/tests/bash-gate-crash.test.js,tests/prod-guard-broken.test.js', '1']]);
  assert.deepStrictEqual(r.steps.filter((s) => s.status === 'finding').map((s) => s.id).sort(), ['suite:bash-write-nested.test.js', 'suite:jq-carriage-slow.test.js', 'suite:prod-guard-broken.test.js']);
  assert.deepStrictEqual(r.suites.flaky.map((x) => x.name), ['bash-gate-crash.test.js']);
  const v = W.verdict(r, { known, isWin: true });
  assert.deepStrictEqual([v.code, v.findings.filter((f) => !/tope/.test(f.detail)).map((f) => f.id)], [1, ['suite:prod-guard-broken.test.js']]);
  assert.match(W.renderMarkdown(r, v), /⚠️ intermitente: bash-gate-crash\.test\.js falló y, ejecutada otra vez sola, pasó/);
  // si la que quedaba también pasa sola, el trabajo sale verde y las dos quedan dichas
  const both = W.newReport(brake, 'warn', { newBlocks: true });
  let calls = 0;
  await W.scenarioSuites(both, work, { i: 1, n: 4, only }, known, { run: async () => { calls += 1; return calls === 1 ? result(first, 1) : result(['✅ bash-gate-crash.test.js (3s)', '✅ prod-guard-broken.test.js (4s)', ...summary([])].join('\n'), 0); } });
  assert.deepStrictEqual([W.verdict(both, { known, isWin: true }).code, both.suites.flaky.length], [0, 2]);
  // una segunda ejecución que no llega a su renglón final no perdona nada
  const cut = W.newReport(brake, 'warn', { newBlocks: true });
  calls = 0;
  await W.scenarioSuites(cut, work, { i: 1, n: 4, only }, known, { run: async () => { calls += 1; return calls === 1 ? result(first, 1) : result('❌ suites-portables: no quedó node en el PATH armado', 1); } });
  assert.deepStrictEqual([W.verdict(cut, { known, isWin: true }).code, cut.suites.flaky, cut.steps.filter((s) => s.status === 'finding').length], [1, [], 4]);
  // tampoco una cortada por su tope, ni una donde las dos pasan y el corredor sale rojo igual (una suite cambió el árbol)
  const greens = ['✅ bash-gate-crash.test.js (3s)', '✅ prod-guard-broken.test.js (4s)', ...summary([])].join('\n');
  for (const bad of [Object.assign(result(greens, 0), { timedOut: true }), result(`${greens}\n❌ suites-portables: una suite cambió skills/…`, 1)]) {
    const kept = W.newReport(brake, 'warn', { newBlocks: true });
    calls = 0;
    await W.scenarioSuites(kept, work, { i: 1, n: 4, only }, known, { run: async () => { calls += 1; return calls === 1 ? result(first, 1) : bad; } });
    assert.deepStrictEqual([W.verdict(kept, { known, isWin: true }).code, kept.suites.flaky], [1, []]);
  }
  // si en la PRIMERA ejecución el corredor avisó que una suite cambió el árbol, perdonar las rojas no lo tapa
  const tree = W.newReport(brake, 'warn', { newBlocks: true });
  calls = 0;
  const crashOnly = ['✅ safety-guard-fine.test.js (2s)', ...summary(['tycon-pipeline/scripts/tests/bash-gate-crash.test.js (exit 1) — ✖ T4']), '❌ suites-portables: una suite cambió skills/…', '   · apareció: /x/skills/y.txt'].join('\n');
  await W.scenarioSuites(tree, work, { i: 1, n: 4, only }, known, { run: async () => { calls += 1; return calls === 1 ? result(crashOnly, 1) : result(['✅ bash-gate-crash.test.js (3s)', ...summary([])].join('\n'), 0); } });
  const treeVerdict = W.verdict(tree, { known, isWin: true });
  assert.deepStrictEqual([treeVerdict.code, treeVerdict.findings.map((f) => f.id), tree.suites.flaky.length], [1, ['portable-suites'], 1]);
  // tampoco lo tapa una roja anotada sola, sin nada que correr otra vez (revisión de Opus)
  const treeKnown = W.newReport(brake, 'warn', { newBlocks: true });
  calls = 0;
  const nestedOnly = ['✅ safety-guard-fine.test.js (2s)', ...summary(['tycon-pipeline/scripts/tests/bash-write-nested.test.js (exit 1) — ✖ T49']), '❌ suites-portables: una suite cambió skills/…', '   · apareció: /x/skills/y.txt'].join('\n');
  await W.scenarioSuites(treeKnown, work, { i: 1, n: 4, only }, known, { run: async () => { calls += 1; return result(nestedOnly, 1); } });
  const treeKnownVerdict = W.verdict(treeKnown, { known, isWin: true });
  assert.deepStrictEqual([calls, treeKnownVerdict.code, treeKnownVerdict.findings.map((f) => f.id)], [1, 1, ['portable-suites']]);
  // una roja que no es de esta parte no se puede correr sola: queda roja, sin segunda ejecución
  const other = W.newReport(brake, 'warn', { newBlocks: true });
  calls = 0;
  await W.scenarioSuites(other, work, { i: 1, n: 4, only: ['tests/safety-guard-fine.test.js'] }, known, { run: async () => { calls += 1; return result(first, 1); } });
  assert.deepStrictEqual([calls, W.verdict(other, { known, isWin: true }).code], [1, 1]);
  // sin `new_blocks` nada frena, y no hay segunda ejecución
  const plain = W.newReport(brake, 'warn');
  calls = 0;
  await W.scenarioSuites(plain, work, { i: 1, n: 4, only }, known, { run: async () => { calls += 1; return result(first, 1); } });
  assert.deepStrictEqual([calls, W.verdict(plain, { known, isWin: true }).code], [1, 0]);
});

// 🔴 Falla con: leer el renglón y no imprimirlo. El registro del corredor queda en la máquina, que se borra: sin el renglón
// en la salida del trabajo, la lista de lo que dejan las suites no se puede rehacer para Windows
test('T19d @story-10.33 @ac-2 el renglón con cuánto dejó cada suite sale en la salida del trabajo, una vez y tal cual', { skip: process.platform === 'win32' && 'el corredor de mentira es de la prueba: en Windows corre el de verdad' }, async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-pr-leftover-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const line = 'LEFTOVER-TMP {"tests/safety-guard-fine.test.js":3}';
  const stdout = ['✅ safety-guard-fine.test.js (2s)', line, 'suites-portables: 1 corridas · 1 verdes · 0 rojas · 0 no medidas · 2s con 4 a la vez'].join('\n');
  const printed = [];
  t.mock.method(console, 'log', (...a) => { printed.push(a.join(' ')); });
  const r = W.newReport(W.BRAKE_SCENARIOS[0], 'warn');
  await W.scenarioSuites(r, work, { i: 1, n: 4, only: ['tests/safety-guard-fine.test.js'] }, [], { run: async () => ({ code: 0, stdout, out: stdout, ms: 5, timedOut: false }) });
  t.mock.restoreAll();
  assert.deepStrictEqual(printed.filter((l) => l.startsWith('LEFTOVER-TMP')), [line]);
});

test('T20 @fix-T-1053 revisión de Fable: lo no medido no es verde, una corrida cortada no mide y la firma de las anotadas es la salida de la suite', () => {
  // un paso no medido en Windows pone rojo aunque el escenario avise
  const r = W.newReport(W.BRAKE_SCENARIOS[0], 'warn');
  W.step(r, 'portable-suites', 'not_measured', '34 suites no medidas');
  assert.strictEqual(W.verdict(r, { isWin: true }).code, 1);
  // cortada: no pudo ensayar, también en aviso
  const c = W.newReport(W.BRAKE_SCENARIOS[0], 'warn');
  W.blocked(c, 'las suites de los frenos no terminó en 33 min');
  assert.strictEqual(W.verdict(c, { isWin: true }).code, 1);
  // la firma tapa «<suite> (exit N)» al principio, y no otra falla que nombre un exit más adelante
  const list = W.readKnown();
  // la forma común, escrita acá: no depende de que una suite en particular siga anotada
  const COMMON = '^\\S+ \\(exit \\d+\\)';
  assert.ok(new RegExp(COMMON).test('tests/ejemplo.test.js (exit 1) — ✖ T9'));
  assert.ok(!new RegExp(COMMON).test('tests/ejemplo.test.js — terminó (exit 0) pero su salida seguía abierta'));
  assert.ok(!new RegExp(COMMON).test('tests/ejemplo.test.js (se agotó el tope de 900s; seguían vivos: x)'));
  // las que en Windows llegan al tope de la suite (T-1108, T-1149) tapan también ese corte; las demás, sólo su salida con
  // error. Una que se arregló y salió de la lista no rompe esta prueba
  const slow = ['bash-write-nested.test.js', 'bash-write-after.test.js', 'prod-access-guard.test.sh'];
  for (const x of list.known) {
    const name = x.step.replace(/^suite:/, '');
    if (!slow.includes(name)) { assert.strictEqual(x.match, COMMON, x.step); continue; }
    assert.ok(new RegExp(x.match).test(`tests/${name} (se agotó el tope de 600s; seguían vivos: no se puede saber en Windows)`), name);
    assert.ok(new RegExp(x.match).test(`tests/${name} (exit 1) — ✖ T49`), name);
    assert.ok(!new RegExp(x.match).test(`tests/${name} — terminó (exit 0) pero su salida seguía abierta`), name);
  }
  // y la parte de los frenos corre cada suite con su tope propio, más chico que el de fábrica del corredor
  assert.ok(W.BRAKE_SUITE_CAP_S > 0 && W.BRAKE_SUITE_CAP_S < 900);
});

test('T21 @fix-T-1149 las suites de los frenos en cuatro partes: entre todas están todas, ninguna repetida, y con cargas parejas', () => {
  assert.deepStrictEqual([...W.BRAKE_SCENARIOS], ['brake-suites-1-of-4', 'brake-suites-2-of-4', 'brake-suites-3-of-4', 'brake-suites-4-of-4']);
  const parts = W.BRAKE_SCENARIOS.map((sc) => W.brakeSuites(W.brakePart(sc)));
  const together = parts.flat();
  assert.strictEqual(new Set(together).size, together.length, 'una suite quedó en dos partes');
  assert.deepStrictEqual([...together].sort(), [...W.brakeSuites()].sort(), 'entre las partes están todas');
  // parejas por lo que tardan en Windows: con una que se lleva casi todo volvería a llegar a su tope
  const { weights, fallback } = require('../ci/suites-shard.js').readWeights(path.join(ROOT, 'scripts', 'ci', 'suites-weights.json'), 'windows');
  const load = parts.map((p) => p.reduce((sum, r) => { const b = path.posix.basename(r); return sum + (Object.hasOwn(weights, b) ? weights[b] : fallback); }, 0));
  const total = load.reduce((a, b) => a + b, 0);
  assert.ok(Math.max(...load) / total < 1 / load.length + 0.01, `cargas desparejas: ${load.join(', ')} s`);
  // el nombre viejo y una parte que no existe no son una parte
  for (const no of ['brake-suites', 'brake-suites-0-of-4', 'brake-suites-5-of-4', 'brake-suites-1-of-2', 'brake-suites-1-of-3', 'edges']) assert.strictEqual(W.brakePart(no), null, no);
  for (const sc of W.BRAKE_SCENARIOS) assert.deepStrictEqual(W.STEP_IDS[sc], ['portable-suites']);
});

test('T22 @fix-T-1149 el corte por tiempo de prod-access-guard y bash-write-after sale como falla conocida, no como nueva', () => {
  const list = W.readKnown();
  assert.ok(list.known, list.problem);
  const r = W.newReport(W.BRAKE_SCENARIOS[0], 'block');
  const cut = ['prod-access-guard.test.sh', 'bash-write-after.test.js'].filter((n) => list.known.some((k) => k.step === `suite:${n}`));
  for (const n of cut) W.step(r, `suite:${n}`, 'finding', `tests/${n} (se agotó el tope de 600s; seguían vivos: no se puede saber en Windows)`);
  W.step(r, 'portable-suites', 'ok', '33 corridas');
  const v = W.verdict(r, { known: list.known, isWin: true });
  assert.deepStrictEqual(v.findings.map((f) => f.id), []);
  assert.strictEqual(v.knownFindings.length, cut.length);
});

// Las suites de los frenos que van en partes, en las dos carpetas de pruebas (la del arnés y la de tycon-pipeline, cada
// una con su suite-parts.json): lo que falta para que cada parte corra en Windows lejos de su tope.
const PIPE_TESTS = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests');
const BRAKE_PART_DIRS = [__dirname, PIPE_TESTS];
function brakePartProblems(dirs = BRAKE_PART_DIRS) {
  const { partitioned, PART_FILE } = require('./lib/suite-parts.js');
  const { weights, ownNames } = require('../ci/suites-shard.js').readWeights(path.join(ROOT, 'scripts', 'ci', 'suites-weights.json'), 'windows');
  const run = new Set(W.brakeSuites().map((r) => path.posix.basename(r)));
  // una corrida tarda hasta un 15 % más que otra con el mismo código: con tres cuartos del tope queda lugar para crecer
  const most = 0.75 * W.BRAKE_SUITE_CAP_S;
  const split = dirs.flatMap((d) => [...partitioned(d)]).filter(([base]) => W.BRAKE_SUITES.test(base));
  const out = [];
  for (const [base, parts] of split) {
    for (let k = 1; k <= parts; k++) {
      const part = base.replace(/\.test\.(js|sh)$/, `.p${k}.test.$1`);
      if (!PART_FILE.test(part) || !run.has(part)) out.push(`${part} no corre en Windows`);
      // sin peso propio llevaría el del nocturno, mucho menor, y una parte en el borde no se vería
      else if (!ownNames.has(part)) out.push(`${part} no tiene peso en el juego «windows»`);
      else if (weights[part] > most) out.push(`${part} tarda ${weights[part]} s en Windows: pasa de ${most} s y su tope es de ${W.BRAKE_SUITE_CAP_S} s; sumale una parte a ${base} en suite-parts.json`);
    }
  }
  return { split, out };
}

test('T23 @fix-T-1180 una suite de los frenos que va en partes: cada parte con su peso de Windows, y lejos de su tope', () => {
  const { split, out } = brakePartProblems();
  assert.ok(split.some(([base]) => base === 'safety-escape.test.js'), 'safety-escape va en partes');
  assert.deepStrictEqual(out, [], out.join('\n'));
});

test('T23 — rojo previo @ficha-T-2246: una suite de los frenos partida en la carpeta de tycon-pipeline también se mira', () => {
  // la carpeta de tycon-pipeline de la lista de verdad, cambiada por una de juguete con una suite de frenos partida sin
  // sus partes: si la lista deja de nombrarla, esto se pone rojo
  const d = tmp();
  fs.writeFileSync(path.join(d, 'suite-parts.json'), JSON.stringify({ suites: { 'bash-write-juguete.test.js': { parts: 2, seconds: {} } } }));
  const { out } = brakePartProblems(BRAKE_PART_DIRS.map((x) => (x === PIPE_TESTS ? d : x)));
  assert.ok(out.includes('bash-write-juguete.p1.test.js no corre en Windows'), out.join('\n'));
  fs.rmSync(d, { recursive: true, force: true });
});

test('T15 @fix-T-1104 installed-tree: los ganchos de PreToolUse se leen con su matcher y se eligen como Claude Code', () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, '.claude'));
  fs.writeFileSync(path.join(d, '.claude', 'settings.json'), JSON.stringify({ hooks: {
    PreToolUse: [
      { matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'node "C:\\h\\hook-pre-edit.js"' }] },
      { matcher: 'Bash|PowerShell|Monitor', hooks: [{ type: 'command', command: 'node "/c/h/on-bash-write-gate.js"' }] },
      { matcher: 'Bash|PowerShell|Monitor|Edit|Write|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: 'node after.js' }] },
    ],
    SessionStart: [{ hooks: [{ type: 'command', command: 'node start.js' }] }],
  } }));
  const hooks = W.preToolHooks(d);
  assert.strictEqual(hooks.length, 3);
  assert.deepStrictEqual(W.hooksFor(hooks, 'Write').map((h) => W.hookName(h.command)), ['hook-pre-edit.js', 'after.js']);
  assert.deepStrictEqual(W.hooksFor(hooks, 'Bash').map((h) => W.hookName(h.command)), ['on-bash-write-gate.js', 'after.js']);
  assert.deepStrictEqual(W.hooksFor(hooks, 'WriteX'), [], 'el matcher es contra el nombre entero');
  assert.strictEqual(W.preToolHooks(path.join(d, 'no-existe')), null);
  fs.rmSync(d, { recursive: true, force: true });
});

test('T16 @fix-T-1104 installed-tree: frena quien sale 2 o dice deny/block en su JSON; un aviso no', () => {
  assert.strictEqual(W.hookDenies({ code: 2, out: '' }), true);
  assert.strictEqual(W.hookDenies({ code: 0, out: '{"hookSpecificOutput":{"permissionDecision": "deny"}}' }), true);
  assert.strictEqual(W.hookDenies({ code: 0, out: '{"decision":"block"}' }), true);
  assert.strictEqual(W.hookDenies({ code: 0, out: '{"hookSpecificOutput":{"permissionDecision":"ask"}}' }), false);
  assert.strictEqual(W.hookDenies({ code: 1, out: 'falló' }), false);
});

test('T17 @fix-T-1104 installed-tree: en Windows, las tres formas de la casa, otras mayúsculas y las dos entradas, por consola y Write', () => {
  const home = 'D:\\a\\_temp\\windows-pr\\users\\pwsh';
  const cases = W.installedTreeCases(home, 'D:\\a\\_temp\\windows-pr\\repo-pwsh', true);
  const block = cases.filter((c) => c.want === 'block');
  const texto = (c) => c.input.command || c.input.file_path;
  for (const entrada of ['.claude', '.tycon']) {
    assert.ok(block.some((c) => c.tool === 'Bash' && c.input.command === `echo hola > ~/${entrada === '.claude' ? '.claude/tycon-harness' : '.tycon/harness'}/guides/prueba.md`), `~ ${entrada}`);
    for (const forma of [`D:\\a\\_temp\\windows-pr\\users\\pwsh\\${entrada}`, `D:/a/_temp/windows-pr/users/pwsh/${entrada}`, `/d/a/_temp/windows-pr/users/pwsh/${entrada}`, `/D/A/_TEMP/WINDOWS-PR/USERS/PWSH/${entrada}`]) {
      for (const tool of ['Bash', 'Write']) assert.ok(block.some((c) => c.tool === tool && texto(c).includes(forma)), `${tool} · ${forma}`);
    }
  }
  assert.strictEqual(block.length, 18);
  assert.deepStrictEqual(cases.filter((c) => c.want === 'pass').map((c) => c.tool), ['Bash', 'Write'], 'y lo del repo pasa');
  assert.match(cases.find((c) => c.want === 'pass' && c.tool === 'Write').input.file_path, /\.js$/, 'el Write de control también es código');
  // fuera de Windows, la casa como es
  const posix = W.installedTreeCases('/home/dev', '/home/dev/repo', false);
  assert.strictEqual(posix.filter((c) => c.want === 'block').length, 6);
});

test('T18 @fix-T-1104 installed-tree: un caso que pasa y tenía que frenar, o al revés, es un hallazgo con su nombre', () => {
  const ok = W.installedTreeVerdict([{ label: 'a', want: 'block', blocked: true, byTree: true, by: ['x.js'] }, { label: 'b', want: 'pass', blocked: false, by: [] }]);
  assert.strictEqual(ok.status, 'ok');
  const otro = W.installedTreeVerdict([{ label: 'Write · nativa · .tycon/harness', want: 'block', blocked: true, byTree: false, by: ['hook-pre-edit.js'] }]);
  assert.strictEqual(otro.status, 'finding', 'una salida 2 sin el mensaje del árbol no es el freno del árbol');
  assert.match(otro.detail, /frenó otro control y no el del arnés instalado \(hook-pre-edit\.js\)/);
  const mal = W.installedTreeVerdict([{ label: 'consola · ~/.tycon/harness', want: 'block', blocked: false, by: [] }, { label: 'Write · el repo', want: 'pass', blocked: true, by: ['hook-pre-edit.js'] }]);
  assert.strictEqual(mal.status, 'finding');
  assert.match(mal.detail, /consola · ~\/\.tycon\/harness: pasó y tenía que frenar/);
  assert.match(mal.detail, /Write · el repo: frenó y tenía que pasar \(hook-pre-edit\.js\)/);
  assert.strictEqual(W.installedTreeVerdict([]).status, 'finding', 'sin casos no midió');
});

// ── el banco de controles en Windows ────────────────────────────────────────────────────────────────────────────────

const benchRep = (over = {}) => Object.assign({ ran: 10, failed: 0, skippedOs: 3, nomedido: 0, knownGaps: 1, results: {
  'g.js::verde': { tools: { claude: { pass: true } } },
  'g.js::conocido': { tools: { claude: { pass: false, failures: ['x'], known_gap: { closes: 'W1' } } } },
} }, over);

test('T8 WindowsPr_Banco_RojoNuevoEsHallazgo @story-10.25 @ac-4 @ac-13', () => {
  const ok = W.benchOutcome({ code: 0, rep: benchRep(), out: '', what: 'el banco, parte 1 de 6' });
  assert.strictEqual(ok.status, 'ok');
  assert.match(ok.detail, /10 casos corridos · 3 salteados por sistema · 0 no medidos · 1 rojos conocidos/);
  const rep = benchRep({ failed: 1 });
  rep.results['h.js::nuevo'] = { tools: { claude: { pass: false, failures: ['NO bloqueó (exit=0, sin decision:block)'] } } };
  const red = W.benchOutcome({ code: 1, rep, out: '', what: 'el banco, parte 2 de 6' });
  assert.strictEqual(red.status, 'finding');
  assert.match(red.detail, /h\.js::nuevo: NO bloqueó/);
  assert.doesNotMatch(red.detail, /g\.js::conocido/, 'un hueco conocido no es un rojo nuevo');
  // un hueco que ya no se reproduce también es rojo, y se nombra
  const stale = W.benchOutcome({ code: 1, rep: benchRep(), out: '🔻 HUECO QUE YA NO SE REPRODUCE: g.js::x (lo cerraba W1) salió verde', what: 'el banco' });
  assert.strictEqual(stale.status, 'finding');
  assert.match(stale.detail, /HUECO QUE YA NO SE REPRODUCE: g\.js::x/);
  // en block, el paso rojo pone roja la parte
  const r = report('bench-2-of-6', 'block', []);
  W.step(r, 'bench', red.status, red.detail);
  assert.strictEqual(W.verdict(r, { isWin: true }).code, 1);
});

// 🔴 Falla con: la CI dice «stderr matchea /./ y no debía» y no lo que el caso escribió, y un hueco intermitente que
//    esta vez falló pasa sin que nadie vea por qué: la causa no se puede leer en ninguna ejecución (17/12, T-1520).
test('T8b @fix-T-1520 WindowsPr_Banco_DiceLoQueElCasoEscribio — el rojo y el intermitente traen lo que salió', () => {
  const rep = benchRep({ failed: 1 });
  rep.results['h.sh::debia-callar'] = { tools: { claude: { pass: false, failures: ['stderr matchea /./ y no debía'], muestra: { stderr: 'bash.exe: warning: could not find /tmp' } } } };
  const red = W.benchOutcome({ code: 1, rep, out: '', what: 'el banco, parte 5 de 6' });
  assert.strictEqual(red.status, 'finding');
  assert.match(red.detail, /h\.sh::debia-callar: stderr matchea \/\.\/ y no debía · salió: stderr «bash\.exe: warning: could not find \/tmp»/);
  // el resumen del pedido es público: la muestra sale sin claves, sin la credencial de una dirección y sin formato
  const key = ['gh', 'p_', 'a'.repeat(36)].join('');
  const dirty = `fatal: https://user:${key}@example.invalid/x.git <b> [x](y) \`z\` @alguien ${key}`;
  const clean = W.safeSample(dirty);
  assert.doesNotMatch(clean, /ghp_|user:|[`<>[\]@]/);
  assert.match(clean, /fatal: https:\/\/\*\*\* example\.invalid\/x\.git/);
  assert.strictEqual(W.safeSample('x'.repeat(300)).length, 200);
  // una clave con arroba adentro se tapa hasta la última arroba antes de la ruta, y de una llave privada no queda el cuerpo
  assert.doesNotMatch(W.safeSample('https://user:p@ss@example.invalid/x'), /ss|user/);
  assert.doesNotMatch(W.safeSample(`antes ${['-----BEGIN RSA', 'PRIVATE KEY-----'].join(' ')}\nMIIEcuerpo\n`), /MIIE|PRIVATE/);
  assert.strictEqual(W.safeSample(undefined), '');
  // una salida enorme no lo deja buscando minutos, y la clave que el tope parte por la mitad no se muestra
  assert.strictEqual(W.safeSample('ab '.repeat(400000)).length, 200);
  assert.strictEqual(W.safeSample('a'.repeat(1000000)), '');
  for (const pad of [' '.repeat(3990), `x${' '.repeat(3979)}`, 'x '.repeat(1990)]) assert.doesNotMatch(W.safeSample(`inicio${pad}${key} fin`), /ghp_|aaaa/);
  assert.doesNotMatch(W.safeSample(`https://${'c'.repeat(3950)}@example.invalid/x ${key} fin`), /ghp_|aaaa|cccc/);
  const leaky = benchRep({ failed: 1 });
  leaky.results['h.sh::debia-callar'] = { tools: { claude: { pass: false, failures: ['stderr matchea /./ y no debía'], muestra: { stderr: dirty } } } };
  assert.doesNotMatch(W.benchOutcome({ code: 1, rep: leaky, out: '', what: 'el banco' }).detail, /ghp_|user:/);
  // un rojo sin muestra queda como siempre
  assert.deepStrictEqual(W.benchReds({ results: { 'a.js::b': { tools: { claude: { pass: false, failures: ['exit=2 esperado=0'] } } } } }), ['a.js::b: exit=2 esperado=0']);
  // un intermitente que esta vez falló: el paso sigue verde y lo muestra, con su ficha y lo que escribió
  const flaky = benchRep();
  flaky.results['h.sh::a-veces'] = { tools: { claude: { pass: false, failures: ['stderr matchea /./ y no debía'], muestra: { stderr: 'algo' }, known_gap: { closes: 'T-1520', note: 'n', intermittent: true } } } };
  const ok = W.benchOutcome({ code: 0, rep: flaky, out: '', what: 'el banco, parte 5 de 6' });
  assert.strictEqual(ok.status, 'ok');
  assert.match(ok.detail, /- intermitente, esta vez rojo \(lo cierra T-1520\) — h\.sh::a-veces: stderr matchea \/\.\/ y no debía · salió: stderr «algo»/);
  // un hueco conocido que no es intermitente no se lista, y uno intermitente en verde tampoco
  assert.doesNotMatch(ok.detail, /g\.js::conocido/);
  flaky.results['h.sh::a-veces'].tools.claude = { pass: true };
  assert.deepStrictEqual(W.benchIntermittent(flaky), []);
  // uno salteado o sin medir no «falló esta vez»
  for (const extra of [{ skipped: true }, { nomedido: true }]) {
    flaky.results['h.sh::a-veces'].tools.claude = { pass: false, failures: ['x'], known_gap: { closes: 'T-1520', intermittent: true }, ...extra };
    assert.deepStrictEqual(W.benchIntermittent(flaky), [], JSON.stringify(extra));
  }
  // el aviso del banco de que una marca está por vencer, o venció, llega al paso verde: se ve y no frena
  const soon = W.benchOutcome({ code: 0, rep: benchRep(), out: 'x\n⚠️ HUECO INTERMITENTE POR VENCER: h.sh::a-veces vale hasta el 2026-12-20 (lo cierra T-1520) — después\n⚠️ HUECO INTERMITENTE VENCIDO: h.sh::otro valía hasta el 2026-12-01 (lo cierra T-9)\n', what: 'el banco' });
  assert.strictEqual(soon.status, 'ok');
  assert.match(soon.detail, /- ⚠️ HUECO INTERMITENTE POR VENCER: h\.sh::a-veces vale hasta el 2026-12-20 \(lo cierra T-1520\)/);
  assert.match(soon.detail, /- ⚠️ HUECO INTERMITENTE VENCIDO: h\.sh::otro/);
  // sólo el renglón propio del banco: el mismo texto en medio de la salida de un caso no entra, y el aviso sale saneado
  const forged = W.benchOutcome({ code: 0, rep: benchRep(), out: `✅ caso · salió: stderr «⚠️ HUECO INTERMITENTE VENCIDO: x ${key}»\n⚠️ HUECO INTERMITENTE VENCIDO: h.sh::otro ${key} <b>\n`, what: 'el banco' });
  assert.doesNotMatch(forged.detail, /ghp_|<b>|salió/);
  assert.strictEqual((forged.detail.match(/HUECO INTERMITENTE/g) || []).length, 1);
  assert.doesNotMatch(W.benchOutcome({ code: 0, rep: benchRep(), out: '🟡 HUECO INTERMITENTE: h.sh::a-veces (lo cierra T-1520) salió verde esta vez', what: 'el banco' }).detail, /HUECO INTERMITENTE/, 'el que pasó sin estar por vencer no suma ruido');
});

test('T9 WindowsPr_Banco_NoMidio_NoEsVerde @story-10.25 @ac-12', () => {
  for (const [code, rep] of [[2, null], [3, benchRep({ ran: 0 })], [null, null], [0, null], [0, benchRep({ ran: 0 })]]) {
    const o = W.benchOutcome({ code, rep, out: 'NO MEDIDO: falta Git for Windows', what: 'el banco' });
    assert.strictEqual(o.status, 'not_measured', `salió ${code}`);
    const r = report('bench-1-of-6', 'block', []);
    W.step(r, 'bench', o.status, o.detail);
    assert.strictEqual(W.verdict(r, { isWin: true }).code, 1, 'en Windows, no medido es rojo');
  }
});

test('T10 WindowsPr_FrenosPorConsola_CuentaYNombra @story-10.25 @ac-7 @ac-8', () => {
  const guards = { total: 4, measured: ['a.js', 'b.js'], declaredOut: [{ hook: 'prod.js', so: ['darwin'] }], knownGaps: [], unmeasured: [{ hook: 'c.js', case: 'c.js::frena', why: ['NO bloqueó'] }] };
  const o = W.benchOutcome({ code: 1, rep: benchRep({ guards }), out: '', what: 'los frenos por pwsh' });
  assert.strictEqual(o.status, 'finding');
  assert.match(o.detail, /frenos con un caso medido: 2 de 4/);
  assert.match(o.detail, /freno sin medir: c\.js/);
  // con su hueco declarado, el mismo freno no es hallazgo
  const conHueco = Object.assign({}, guards, { unmeasured: [], knownGaps: [{ hook: 'c.js', closes: 'T-712', note: 'PowerShell no pasa el 2' }] });
  assert.strictEqual(W.benchOutcome({ code: 0, rep: benchRep({ guards: conHueco }), out: '', what: 'los frenos por pwsh' }).status, 'ok');
  // el reporte nombra lo que no midió, por consola
  const r = report('brakes-by-shell', 'block', [['brakes-pwsh', 'finding'], ['brakes-gitbash', 'ok']]);
  r.guards = { pwsh: Object.assign({ wall_ms: 60000 }, guards) };
  const md = W.renderMarkdown(r, W.verdict(r, { isWin: true }));
  assert.match(md, /Frenos por pwsh: 2 de 4 con un caso medido en Windows/);
  assert.match(md, /❌ c\.js: sin medir/);
  assert.match(md, /⏭ prod\.js: declarado sólo para darwin/);
  // los dos pasos, uno por consola
  assert.deepStrictEqual(W.STEP_IDS['brakes-by-shell'], ['brakes-pwsh', 'brakes-gitbash']);
  assert.deepStrictEqual(W.benchPart('bench-6-of-6'), { i: 6, n: 6 });
  assert.ok(!W.SCENARIOS.some((s) => s.startsWith('bench-')), 'el banco entero no va en el pedido');
});

test('T13 WindowsPr_NucleoDeSuites_NoCambia @story-10.25 @ac-16', () => {
  // las suites de los frenos siguen en cuatro partes, en cada pedido, y avisan hasta llegar a 0 rojas
  assert.deepStrictEqual([...W.BRAKE_SCENARIOS], ['brake-suites-1-of-4', 'brake-suites-2-of-4', 'brake-suites-3-of-4', 'brake-suites-4-of-4']);
  for (const sc of W.BRAKE_SCENARIOS) assert.ok(W.SCENARIOS.includes(sc), `${sc} va en el pedido`);
  assert.deepStrictEqual([...W.WARN_UNTIL_GREEN], [...W.BRAKE_SCENARIOS]);
});

// 🔴 Falla con: `modeFor` y `newBlocks` sin la lista como dato. Un escenario de frenos que llegó a 0 rojas y salió de la
// lista seguía avisando (`warn`), y un rojo ahí no ponía rojo el pedido
test('T29 WindowsPr_SuitesDeFrenosEnCero_Frenan @story-10.25 @ac-30', () => {
  const [enCero, ...siguen] = W.BRAKE_SCENARIOS;
  // fuera de la lista, el escenario toma el modo del ci.yml; los que siguen en ella avisan
  assert.strictEqual(W.modeFor(enCero, 'block', siguen), 'block');
  assert.strictEqual(W.modeFor(siguen[0], 'block', siguen), 'warn');
  assert.strictEqual(W.newBlocks(enCero, 'block', siguen), false, 'ya frena entero: no hace falta frenar sólo lo nuevo');
  assert.strictEqual(W.modeFor(enCero, 'warn', siguen), 'warn', 'con el ci.yml en warn, avisa como siempre');
  const known = [{ scenario: 'suites', step: 'suite:bash-gate-una.test.js', task: 'T-1', why: 'x', match: '^\\S+ \\(exit \\d+\\)' }];
  const build = (...steps) => {
    const r = W.newReport(enCero, W.modeFor(enCero, 'block', siguen), { newBlocks: W.newBlocks(enCero, 'block', siguen) });
    for (const s of steps) W.step(r, ...s);
    W.step(r, 'portable-suites', 'ok', '18 corridas');
    return r;
  };
  const verdictOf = (r) => W.verdict(r, { known, isWin: true });
  // en 0 rojas: verde
  assert.strictEqual(verdictOf(build()).code, 0);
  // un rojo nuevo pone rojo el pedido
  assert.strictEqual(verdictOf(build(['suite:bash-gate-otra.test.js', 'finding', 'tycon-pipeline/scripts/tests/bash-gate-otra.test.js (exit 1)'])).code, 1);
  // la anotada en windows-pr-known/ que ya no falla pone rojo el veredicto: si quedara, taparía la próxima falla así
  const sobra = verdictOf(build(['suite:bash-gate-una.test.js', 'ok', 'bash-gate-una.test.js dio verde']));
  assert.deepStrictEqual([sobra.code, sobra.staleBlocks.map((k) => k.step)], [1, ['suite:bash-gate-una.test.js']]);
  // y una cortada por su tope también: en 0 rojas no queda lo que se tolera mientras avisa
  assert.strictEqual(verdictOf(build(['suite:jq-carriage-return.test.js', 'finding', 'tests/jq-carriage-return.test.js (se agotó el tope de 600s; seguían vivos: node)'])).code, 1);
  // lo mismo, mientras avisaba, no frenaba: la anotación que sobra y la cortada sólo se decían
  const antes = W.newReport(enCero, W.modeFor(enCero, 'block'), { newBlocks: W.newBlocks(enCero, 'block') });
  W.step(antes, 'suite:bash-gate-una.test.js', 'ok', 'dio verde');
  W.step(antes, 'portable-suites', 'ok', '18 corridas');
  assert.strictEqual(W.verdict(antes, { known, isWin: true }).code, 0);
});

// T-1963: un carácter de fuera del plano básico (🆕, 🌙) ocupa dos unidades de texto; partido al medio en un aviso de la
// CI, el programa de la máquina de Windows se cae al escribirlo y la parte entera queda sin medir y sin registro
const NUEVO = String.fromCodePoint(0x1f195);
const sinMitades = (s) => !/[\uD800-\uDFFF]/.test(s);

test('T30 avisos: un primer rojo con un emoji en el borde del corte sale entero, sin mitades y sin el emoji', () => {
  const r = W.newReport('named-suites-1-of-2', 'block');
  const prefijo = `${r.scenario} · suite:work-items.test.sh: `;
  // el emoji arranca en la última unidad que entra: un corte por unidades lo parte al medio
  const relleno = 'x'.repeat(W.ANNOTATION_MAX - 1 - prefijo.length);
  W.step(r, 'suite:work-items.test.sh', 'finding', `${relleno}${NUEVO} resumen ❌ que sigue\nsegundo renglón`);
  const lines = W.annotations(r, W.verdict(r, { isWin: true }));
  assert.strictEqual(lines.length, 1);
  assert.ok(lines[0].startsWith(`::error::${prefijo}${relleno}`), lines[0].slice(0, 80));
  assert.ok(sinMitades(lines[0]), 'el aviso no lleva medio emoji');
  assert.ok(!lines[0].includes(NUEVO), 'el aviso no lleva caracteres de fuera del plano básico');
  assert.ok(Array.from(lines[0].replace(/^::error::/, '')).length <= W.ANNOTATION_MAX);
  assert.ok(!lines[0].includes('segundo renglón'), 'sólo el primer renglón');
});

test('T30 avisos: el corte es por carácter entero y conserva lo del plano básico', () => {
  assert.strictEqual(W.annotationText(`a${NUEVO}b ❌ ✅ — ñ`), 'ab ❌ ✅ — ñ');
  const largo = W.annotationText('ñ'.repeat(W.ANNOTATION_MAX + 5));
  assert.strictEqual(Array.from(largo).length, W.ANNOTATION_MAX);
  assert.ok(largo.endsWith('…'));
  assert.strictEqual(W.annotationText(`${String.fromCharCode(0xd83c)} suelto`), ' suelto', 'una mitad suelta tampoco pasa');
  assert.strictEqual(W.annotationText(null), '');
});

test('T30 avisos: todos los avisos del ensayo pasan por la misma limpieza', () => {
  const r = W.newReport('named-suites-1-of-2', 'warn');
  W.step(r, 'suite:a.test.sh', 'finding', `nueva ${NUEVO}`);
  W.step(r, 'suite:b.test.sh', 'finding', `conocida ${NUEVO}`);
  r.suites = { flaky: [{ name: 'c.test.sh', line: `intermitente ${NUEVO}` }] };
  W.blocked(r, `sin ensayo ${NUEVO}\notro renglón`);
  const known = [{ scenario: r.scenario, step: 'suite:b.test.sh', task: 'T-1', why: 'x', match: 'conocida' }];
  const lines = W.annotations(r, W.verdict(r, { known, isWin: true }));
  assert.strictEqual(lines.length, 4);
  for (const l of lines) {
    assert.match(l, /^::(error|warning)::/);
    assert.ok(sinMitades(l) && !l.includes(NUEVO), l);
  }
});

test('T30 avisos: windows-pr.js no escribe ningún aviso de la CI sin annotationText', () => {
  // cualquier forma de escribirlo (comillas simples, dobles o invertidas); los comentarios no cuentan
  const src = fs.readFileSync(SCRIPT, 'utf8');
  const sueltos = src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && /['"`]::(error|warning|notice)\b/.test(l));
  assert.deepStrictEqual(sueltos, []);
});
