#!/usr/bin/env node
'use strict';
/**
 * range-list-under-load.test.js — la firma de controles por rango no falla porque la máquina esté cargada o sea lenta.
 * stable-data: la hora se inyecta; los commits de la prueba fijan sus fechas.
 *
 * EL CASO (8/12). Con un agente de fondo corriendo comandos, el freno de firmas no llegó a armar el cuadro dos veces:
 * «no pude armar la lista de la firma por rango (spawnSync bash ETIMEDOUT)». El armado de la lista tenía un plazo fijo
 * de 15 s y al freno, con un reloj de 50 s, le sobraban 22. Medido: el armado lanza más de cien procesos de git; tarda
 * unos 3 s con la máquina tranquila, más de 10 s con 40 procesos de CPU al lado, y pasó de 15 s con la memoria agotada.
 *
 * Lo que no se puede perder:
 *   · con la máquina cargada, la lista espera lo que le queda al freno (menos la reserva para lo que sigue), no 15 s;
 *   · el plazo nunca baja del piso de siempre ni pasa del techo, diga lo que diga el ambiente;
 *   · si el guion igual no termina, no hay lista: el pedido se niega, y el aviso dice el plazo y cómo seguir;
 *   · el guion lee una vez los archivos que la base y el pedido tienen iguales: una lectura por carpeta, no dos;
 *   · la herramienta le da a cada freno con reloj propio más tiempo que su reloj: el freno llega a frenar antes.
 *
 * Correr:   node --test scripts/tests/range-list-under-load.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { spawnSync } = childProcess;

const ROOT = path.resolve(__dirname, '..', '..');
const CONTROLS = path.join(ROOT, 'scripts', 'ci', 'run-base-controls.sh');

// ── La máquina cargada, simulada: el guion que arma la lista tarda `needsMs` ────────────────────────────────────────
// La pieza de la firma toma `spawnSync` al cargarse: se cambia antes de cargarla por un lanzador que contesta como un
// guion que tarda `needsMs`. Si el plazo que le dan no alcanza, contesta lo que contesta node cuando corta un proceso
// por su plazo. Así la prueba no espera ni carga la máquina, y mide lo mismo en main y en el arreglo.
let slowScript = null;
childProcess.spawnSync = (program, args, options) => {
  // lo demás que lanza la pieza (git, para el cuadro) corre de verdad
  if (!(slowScript && Array.isArray(args) && args[1] === 'entries')) return spawnSync(program, args, { ...options, windowsHide: true });
  const timeout = options && options.timeout;
  slowScript.calls.push({ program, timeout });
  // lo que tarda de verdad: adelanta el reloj de la prueba, si el caso lo puso
  if (slowScript.whileItRuns) slowScript.whileItRuns();
  // el guion que se niega enseguida, con su motivo en el último renglón
  const refuses = typeof slowScript.refuses === 'function' ? slowScript.refuses(slowScript.calls.length) : slowScript.refuses;
  if (refuses) return { status: 1, signal: null, stdout: '', stderr: `${refuses}\n` };
  if (!(timeout >= slowScript.needsMs)) {
    return { status: null, signal: 'SIGTERM', stdout: slowScript.saidBeforeTheCut || '', stderr: slowScript.warnedBeforeTheCut || '', error: Object.assign(new Error(`spawnSync ${program} ETIMEDOUT`), { code: 'ETIMEDOUT' }) };
  }
  return { status: 0, signal: null, stdout: `${JSON.stringify({ entries: slowScript.entries, hash: 'x', sello: 'sello-de-la-prueba' })}\n`, stderr: '' };
};
const SS = require(path.join(ROOT, 'scripts', 'lib', 'signature-sources.js'));
childProcess.spawnSync = spawnSync;
// la prueba dice en cada caso si hay un freno encima: lo que traiga el ambiente de quien la corre no cuenta
delete process.env.TYCON_SAFETY_DEADLINE_S;

// una hora fija: la prueba no lee el reloj
const NOW = 1800000000000;
const brakeWith = (secondsLeft) => ({ TYCON_SAFETY_DEADLINE_S: String(NOW / 1000 + secondsLeft) });
const ENTRIES = [{ path: 'scripts/ci/toy-rules.json', blob: 'a'.repeat(40) }];
// cada caso con su huella: la lista se recuerda por carpeta, base, rango y huella
const byRange = (fingerprint) => ['bash', CONTROLS, 'approve', '--root', '/repo-de-la-prueba', '--base', 'main', '--range', 'main...HEAD', '--expect', fingerprint.repeat(64)];
const loaded = (needsMs, more = {}) => { slowScript = { needsMs, entries: ENTRIES, calls: [], ...more }; return slowScript; };

test('T1 RangeList_LoadedMachine_WaitsWhatTheBrakeHasLeft — con la máquina cargada la lista sale: espera lo que le queda al freno', () => {
  // 🔴 rojo si: el armado vuelve a un plazo fijo de 15 s → con un freno al que le quedan 45 s, un guion que tarda 25 s
  // por la carga deja la firma sin cuadro («no pude armar la lista de la firma por rango»), como el 8/12.
  const machine = loaded(25000);
  const l = SS.listaDelRango(byRange('a'), '/repo-de-la-prueba', { env: brakeWith(45), ahora: NOW });
  assert.strictEqual(l.error, undefined, l.error);
  assert.deepStrictEqual(l.entradas, ENTRIES);
  assert.strictEqual(l.sello, 'sello-de-la-prueba');
  assert.deepStrictEqual(machine.calls.map((c) => c.timeout), [35000], 'lo que le queda al freno (45 s) menos la reserva de 10 s');
});

test('T2 RangeList_Deadline_FloorAndCeiling — el plazo sale del reloj del freno, entre el piso y el techo', () => {
  // 🔴 rojo si: el plazo baja de los 15 s de siempre cuando al freno le queda poco, o un valor absurdo del ambiente
  // deja al armado esperando minutos.
  assert.strictEqual(SS.plazoDeLaLista({}, NOW), 15000, 'sin freno que lo consulte, el de siempre: quien la pide puede tener su tope');
  assert.strictEqual(SS.sinRelojEncima(() => SS.plazoDeLaLista({}, NOW)), 40000, 'quien sabe que nadie lo corta encima pide el techo');
  assert.strictEqual(SS.plazoDeLaLista({}, NOW), 15000, 'y al salir vuelve el de siempre');
  assert.throws(() => SS.sinRelojEncima(() => { throw new Error('se cae adentro'); }), /se cae adentro/);
  assert.strictEqual(SS.plazoDeLaLista({}, NOW), 15000, 'también si lo de adentro se cae');
  assert.strictEqual(SS.sinRelojEncima(() => SS.plazoDeLaLista(brakeWith(17), NOW)), 15000, 'con el freno encima manda su reloj');
  assert.strictEqual(SS.plazoDeLaLista(brakeWith(45), NOW), 35000);
  assert.strictEqual(SS.plazoDeLaLista(brakeWith(26), NOW), 16000);
  assert.strictEqual(SS.plazoDeLaLista(brakeWith(17), NOW), 15000, 'con un reloj de 20 s queda el piso');
  assert.strictEqual(SS.plazoDeLaLista(brakeWith(-5), NOW), 15000, 'con el reloj ya vencido corta el freno, no un plazo de cero');
  assert.strictEqual(SS.plazoDeLaLista(brakeWith(3600), NOW), 40000, 'el techo: el reloj del freno no pasa de 50 s');
  // un valor que el freno no escribiría cuenta como «sin freno»
  for (const bad of ['', 'mañana', '-1', '0', '1e12', '99999999999999999999']) {
    assert.strictEqual(SS.plazoDeLaLista({ TYCON_SAFETY_DEADLINE_S: bad }, NOW), 15000, bad);
  }
});

test('T3 RangeList_StillTooSlow_DeniesAndSaysSo — si el guion igual no termina, no hay lista y el aviso dice el plazo y cómo seguir', () => {
  // 🔴 rojo si: un armado que se agota deja pasar una lista a medias, o el aviso sólo dice «spawnSync bash ETIMEDOUT»,
  // o toma por motivo lo que el guion alcanzó a decir antes del corte.
  // el guion cortado alcanzó a escribir una lista entera y un aviso: ninguno de los dos se toma
  const machine = loaded(60000, { saidBeforeTheCut: `${JSON.stringify({ entries: ENTRIES, hash: 'x', sello: 'a-medias' })}\n`, warnedBeforeTheCut: 'ℹ️ un aviso cualquiera del guion\n' });
  const words = byRange('b');
  const l = SS.listaDelRango(words, '/repo-de-la-prueba', { env: brakeWith(45), ahora: NOW });
  assert.strictEqual(l.entradas, undefined, 'sin lista');
  assert.match(l.error, /^no pude armar la lista de la firma por rango \(el guion no terminó en 35 s: la máquina está cargada o es lenta\)\. No se firmó nada\. Volvé a correr el mismo comando/);
  assert.doesNotMatch(l.error, /ETIMEDOUT|un aviso cualquiera/);
  assert.match(l.error, /TYCON_SAFETY_TIMEOUT_S/, 'con el freno encima, dice la variable de su reloj');
  assert.ok(SS.esListaSinTerminar(l.error));
  // la misma decisión no gasta otro plazo entero del freno
  assert.strictEqual(SS.listaDelRango(words, '/repo-de-la-prueba', { env: brakeWith(45), ahora: NOW }), l);
  assert.strictEqual(machine.calls.length, 1);
});

test('T3b RangeList_CoordinatorPassingASignature_WaitsTheCeiling — la coordinadora que pasa la firma espera el plazo largo; la oficina, el de siempre', () => {
  // 🔴 rojo si: al pasar la firma (`owner-next`) la lista vuelve a 15 s → el cuadro que el freno armó con más plazo no se
  // puede volver a armar un paso después, con la misma carga, y el renglón del dueño sale «saltado». O si el plazo
  // largo le llega a quien tiene su propio tope (a la oficina la cortan a los 30 s).
  const machine = loaded(25000);
  const l = SS.sinRelojEncima(() => SS.listaDelRango(byRange('d'), '/repo-de-la-prueba', { env: {}, ahora: NOW }));
  assert.deepStrictEqual(l.entradas, ENTRIES, l.error);
  assert.deepStrictEqual(machine.calls.map((c) => c.timeout), [40000]);
  // sin eso, el de siempre, y agotada no nombra el reloj del freno, que ahí no cambia nada
  const office = loaded(25000);
  const cut = SS.listaDelRango(byRange('e'), '/repo-de-la-prueba', { env: {}, ahora: NOW });
  assert.deepStrictEqual(office.calls.map((c) => c.timeout), [15000]);
  assert.match(cut.error, /el guion no terminó en 15 s/);
  assert.doesNotMatch(cut.error, /TYCON_SAFETY_TIMEOUT_S/);
});

test('T3d RangeList_RememberedWithItsDeadline — una lista que no terminó se vuelve a armar si ahora el plazo es más largo; con el mismo, no', () => {
  // 🔴 rojo si: la lista agotada a los 15 s queda recordada para todo el proceso, y la coordinadora que después la pide
  // con 40 s recibe el mismo «no terminó» sin volver a probar. O si con el mismo plazo se arma de nuevo (gasta otro plazo
  // entero del freno).
  const machine = loaded(25000);
  const corta = SS.listaDelRango(byRange('f'), '/repo-de-la-prueba', { env: {}, ahora: NOW });
  assert.match(corta.error, /el guion no terminó en 15 s/);
  const igual = SS.listaDelRango(byRange('f'), '/repo-de-la-prueba', { env: {}, ahora: NOW });
  assert.strictEqual(igual, corta, 'con el mismo plazo, la recordada');
  const larga = SS.sinRelojEncima(() => SS.listaDelRango(byRange('f'), '/repo-de-la-prueba', { env: {}, ahora: NOW }));
  assert.deepStrictEqual(larga.entradas, ENTRIES, larga.error);
  assert.deepStrictEqual(machine.calls.map((c) => c.timeout), [15000, 40000]);
  // la que salió bien se recuerda aunque después el plazo sea otro
  assert.strictEqual(SS.listaDelRango(byRange('f'), '/repo-de-la-prueba', { env: {}, ahora: NOW }), larga);
  assert.strictEqual(machine.calls.length, 2);
});

test('T3c RangeList_ScriptText_NotReadAsUnfinished — lo que dice el guion al negarse no se lee como una lista sin terminar', () => {
  // 🔴 rojo si: un renglón del guion que empieza como el motivo del plazo cambia la negativa: se le diría «repetí el
  // comando» a un pedido que hay que armar de nuevo.
  loaded(0, { refuses: 'el guion no terminó en 35 s: una imitación' });
  const l = SS.listaDelRango(byRange('9'), '/repo-de-la-prueba', { env: brakeWith(45), ahora: NOW });
  assert.strictEqual(l.error, 'no pude armar la lista de la firma por rango (dijo: el guion no terminó en 35 s: una imitación)');
  assert.strictEqual(SS.esListaSinTerminar(l.error), false);
  // y el motivo común sale como siempre
  loaded(0, { refuses: 'run-base-controls entries: la lista del pedido cambió' });
  const usual = SS.listaDelRango(byRange('8'), '/repo-de-la-prueba', { env: brakeWith(45), ahora: NOW });
  assert.strictEqual(usual.error, 'no pude armar la lista de la firma por rango (run-base-controls entries: la lista del pedido cambió)');
  assert.strictEqual(SS.esListaSinTerminar(usual.error), false);
});

test('T4 RangeList_ShortClock_KeepsTheFloor — con un reloj corto el plazo es el de siempre, y agotado frena igual', () => {
  // 🔴 rojo si: con poco reloj el armado se saltea o deja pasar sin lista.
  const machine = loaded(25000);
  const l = SS.listaDelRango(byRange('c'), '/repo-de-la-prueba', { env: brakeWith(17), ahora: NOW });
  assert.deepStrictEqual(machine.calls.map((c) => c.timeout), [15000]);
  assert.match(l.error, /el guion no terminó en 15 s/);
});

// ── El guion de verdad: cuántas veces lee git ───────────────────────────────────────────────────────────────────────
const NO_BASH = process.platform === 'win32' && 'el git que cuenta es un guion de bash';
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@example.invalid', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@example.invalid',
  GIT_AUTHOR_DATE: '2026-12-08T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-08T12:00:00Z',
};
delete GIT_ENV.GIT_DIR; delete GIT_ENV.GIT_INDEX_FILE; delete GIT_ENV.GIT_WORK_TREE;

function tmp(t, prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return fs.realpathSync(d);
}

/** Un repo de juguete con `folders` controles, cada uno en su carpeta, y un pedido que cambia la regla de uno solo. */
function requestOverFolders(t, folders) {
  const repo = tmp(t, 'range-load-repo-');
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
  const git = (...a) => {
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', `core.hooksPath=${path.join(repo, '.git', 'no-hooks')}`, '-C', repo, ...a], { windowsHide: true, env: GIT_ENV, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const controls = [];
  let hook = '#!/usr/bin/env bash\n';
  for (let i = 0; i < folders; i++) {
    // cada control carga una pieza de su carpeta: el guion recorre ese código, y para eso lee la carpeta. Cada archivo
    // lleva el número de su carpeta: dos archivos con el mismo texto son un solo blob, y git lo daría leído
    put(`scripts/zone${i}/toy-check.js`, `'use strict';\n// zone ${i}\nconst lib = require('./toy-lib.js');\nprocess.exit(lib.mode(__dirname) === 'block' ? 0 : 1);\n`);
    put(`scripts/zone${i}/toy-lib.js`, `'use strict';\n// zone ${i}\nconst fs = require('fs');\nconst path = require('path');\nmodule.exports = { mode: (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'toy-rules.json'), 'utf8')).mode };\n`);
    put(`scripts/zone${i}/toy-rules.json`, '{ "mode": "block" }\n');
    controls.push({ name: `toy${i}`, script: `scripts/zone${i}/toy-check.js`, rules: [`scripts/zone${i}/toy-rules.json`] });
    hook += `node "$REPO_ROOT/scripts/zone${i}/toy-check.js"\n`;
  }
  put('.githooks/pre-commit-checks', hook);
  put('scripts/ci/controls-from-base.json', JSON.stringify({
    hook: '.githooks/pre-commit-checks',
    passes: [{ name: 'pre-commit', mode: 'index', cmd: ['bash', '.githooks/pre-commit-checks'] }],
    controls, content: [], workflows: [], approvals: '.tycon/control-changes/',
  }, null, 2));
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'request');
  put('scripts/zone0/toy-rules.json', '{ "mode": "warn" }\n');
  git('add', '-A'); git('commit', '-q', '-m', 'afloja el control de juguete');
  return repo;
}

/** Cuántas lecturas de textos (`git cat-file --batch`) hace el guion al armar la lista de ese pedido. */
function textReads(t, repo) {
  const bin = tmp(t, 'range-load-git-');
  const log = path.join(bin, 'calls.log');
  const real = spawnSync('bash', ['-c', 'command -v git'], { windowsHide: true, encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const r = spawnSync('bash', [CONTROLS, 'pending', '--root', repo, '--base', 'main', '--range', 'main...HEAD'],
    { windowsHide: true, cwd: repo, encoding: 'utf8', timeout: 120000, env: { ...GIT_ENV, PATH: `${bin}${path.delimiter}${GIT_ENV.PATH}` } });
  assert.match(`${r.stdout}${r.stderr}`, /scripts\/zone0\/toy-rules\.json/, `el guion no armó la lista del pedido: ${r.stdout}${r.stderr}`);
  return fs.readFileSync(log, 'utf8').split('\n').filter((line) => /cat-file --batch$/.test(line)).length;
}

test('T5 RangeList_SameFilesInBaseAndRequest_ReadOnce — una carpeta que el pedido no cambia se lee una vez, no una por versión', { skip: NO_BASH }, (t) => {
  // 🔴 rojo si: los textos se guardan por versión → cada carpeta de controles se lee en la base y otra vez en la punta
  // del pedido, y la lista lanza el doble de procesos de git: con la máquina cargada, es lo que agota el plazo.
  const few = textReads(t, requestOverFolders(t, 2));
  const many = textReads(t, requestOverFolders(t, 12));
  assert.ok(many > few, `con 12 carpetas (${many}) tiene que leer más que con 2 (${few}): la prueba no está midiendo`);
  assert.ok(many - few <= 10 + 2, `diez carpetas más sumaron ${many - few} lecturas (${few} → ${many}): se leen una vez por versión`);
});

// ── El freno entero ante la lista agotada ───────────────────────────────────────────────────────────────────────────
const START = 'Tue Dec  8 10:00:00 2026';
const BRAKE_TREE = [{ pid: 1, ppid: 0, inicio: START, comando: '/sbin/launchd' },
  { pid: 100, ppid: 1, inicio: START, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' },
  { pid: 200, ppid: 100, inicio: START, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
  { pid: 201, ppid: 200, inicio: START, comando: 'node /h/scripts/lib/owner-window.js gate' }];

const FINGERPRINT = 'f'.repeat(64);
/** Los archivos de `dir` que nombran `text` (un pedido de firma lleva el comando entero). */
function filesNaming(dir, text) {
  const found = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (fs.readFileSync(p, 'utf8').includes(text)) found.push(p); } };
  walk(dir);
  return found;
}

test('T7 RangeList_Exhausted_TheBrakeDenies — con la lista agotada el freno entero niega, con un solo motivo, y no lanza el chequeo', { skip: NO_BASH }, (t) => {
  // 🔴 rojo si: la decisión del freno sigue sin lista (abre la ventana, clasifica como refirma, firma), o le dice a la
  // sesión dos cosas opuestas: «volvé a correr el mismo comando» y «corré pending», que es el mismo armado sin plazo.
  const OW = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  const repo = requestOverFolders(t, 1);
  const home = tmp(t, 'range-load-home-');
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const machine = loaded(60000, { saidBeforeTheCut: `${JSON.stringify({ entries: ENTRIES, hash: 'x', sello: 'a-medias' })}\n` });
  const command = `bash ${CONTROLS} approve --root ${repo} --base main --range main...HEAD --out .tycon/control-changes/ --expect ${FINGERPRINT}`;
  const event = { session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, permission_mode: 'default', cwd: repo };
  const launched = [];
  const r = OW.decidir({
    evento: event, escapes: [], arbol: BRAKE_TREE, pid: 201, casa: home,
    delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: () => ({ ok: false, motivo: null }),
    comprobar: (o) => { launched.push(o.firma); return null; },
  });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.deepStrictEqual(r.firmas, ['control-change'], 'sin lista no hay refirma: queda en cambio de control');
  assert.match(r.texto, /^no pude armar la lista de la firma por rango \(el guion no terminó en 15 s: la máquina está cargada o es lenta\)\. No se firmó nada\. Volvé a correr el mismo comando cuando baje la carga\.$/);
  assert.doesNotMatch(r.texto, /pending|No hay cuadro que aprobar/);
  assert.strictEqual(machine.calls.length, 1, 'una sola espera por decisión: la clase y el cuadro usan la misma respuesta');
  assert.deepStrictEqual(launched, [], 'sin cuadro, el chequeo del guion no corre');
  // no quedó ningún pedido de firma en la casa
  assert.deepStrictEqual(filesNaming(home, FINGERPRINT), []);
  // en Windows (ahí la firma entra por node) la negativa es la misma: repetir el comando, sin la frase del click, que acá
  // no viene al caso
  const onWindowsCommand = `node ${path.join(ROOT, 'scripts', 'ci', 'run-base-controls-window.js')} approve --root ${repo} --base main --range main...HEAD --out .tycon/control-changes/ --expect ${'d'.repeat(64)}`;
  const onWindows = OW.decidir({
    evento: { ...event, tool_use_id: 'toolu_01w', tool_input: { command: onWindowsCommand } }, escapes: [], arbol: BRAKE_TREE, pid: 201, casa: home, plataforma: 'win32',
    delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: () => ({ ok: false, motivo: null }),
    comprobar: () => null,
  });
  assert.strictEqual(onWindows.decision, 'deny', onWindows.texto);
  assert.match(onWindows.texto, /el guion no terminó en 15 s/);
  assert.doesNotMatch(onWindows.texto, /click|terminal|pending/);
});

test('T9 ControlClass_OutOfTime_TheBrakeDeniesWithoutAsking — si no llega a saber la clase, el freno niega sin pedirle nada al dueño', { skip: NO_BASH }, (t) => {
  // 🔴 rojo si: sin clase a tiempo el freno sigue con el cuadro y la firma, para los que ya no le queda reloj → lo corta
  // su reloj con un aviso que no dice qué pasó, o le pide al dueño un Sí que no llega a usar.
  const OW = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  const repo = requestOverFolders(t, 1);
  const home = tmp(t, 'range-load-home-');
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  // la lista sale; al freno le quedan 3 s: menos que el margen para firmar y contestar
  const machine = loaded(1000);
  const command = `bash ${CONTROLS} approve --root ${repo} --base main --range main...HEAD --out .tycon/control-changes/ --expect ${FINGERPRINT.replace(/f/g, 'e')}`;
  const event = { session_id: 'ses-a', tool_use_id: 'toolu_02', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, permission_mode: 'default', cwd: repo };
  const launched = [];
  const r = OW.decidir({
    evento: event, escapes: [], arbol: BRAKE_TREE, pid: 201, casa: home, env: { ...process.env, ...brakeWith(3) }, ahora: NOW,
    delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: () => ({ ok: false, motivo: null }),
    comprobar: (o) => { launched.push(o.firma); return null; },
  });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.match(r.texto, /^no llegué a saber si esta firma es un cambio de control o una refirma tras traer main antes de que corte el reloj del freno/);
  assert.match(r.texto, /no se gastó ninguna aprobación\. Volvé a correr el mismo comando cuando baje la carga\.$/);
  assert.strictEqual(machine.calls.length, 1, 'la lista se armó una vez');
  assert.deepStrictEqual(launched, [], 'sin clase no hay chequeo ni cuadro');
  assert.deepStrictEqual(filesNaming(home, FINGERPRINT.replace(/f/g, 'e')), []);
});

test('T8 ControlClass_WaitsOnlyWhatTheBrakeHasLeft — la clase de la firma espera sólo lo que le queda al freno, y sin tiempo lo dice', (t) => {
  // 🔴 rojo si: la clase vuelve a 20 s fijos → después de una lista lenta le quedan 10 s al freno, la clase nunca vence
  // sola y corta el reloj con un aviso que no dice qué pasó. O si «no llegué» se confunde con «el guion no contestó».
  const OW = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  // el reloj quieto: la clase descuenta el tiempo real que pasó desde que entró (eso lo mide T10), y en un runner lento
  // esos milisegundos movían el plazo exacto que fija esta prueba (5000 → 4997). Quieto un día ANTES de NOW: si la
  // función leyera el reloj en vez de la hora que se le pasa, le quedarían más de 20 s y la segunda comparación da rojo
  t.mock.timers.enable({ apis: ['Date'], now: NOW - 86400000 });
  const calls = [];
  let takesMs = 100;
  childProcess.spawnSync = (program, args, options) => {
    calls.push({ what: args[1], timeout: options.timeout });
    if (options.timeout < takesMs) return { status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
    return { status: 0, stdout: '{"clase":"control-change","motivo":"de la prueba"}\n', stderr: '' };
  };
  t.after(() => { childProcess.spawnSync = spawnSync; });
  // con --entries no hay lista por rango que armar: sólo se lanza la clase
  const words = [CONTROLS, 'approve', '--root', '/repo-de-la-prueba', '--base', 'main', '--entries', JSON.stringify(ENTRIES)];
  const answered = { clase: 'control-change', motivo: 'de la prueba' };
  assert.deepStrictEqual(OW.clasificarConElGuion(words, os.tmpdir(), brakeWith(45), NOW), answered);
  assert.deepStrictEqual(OW.clasificarConElGuion(words, os.tmpdir(), brakeWith(8), NOW), answered);
  assert.deepStrictEqual(OW.clasificarConElGuion(words, os.tmpdir(), {}, NOW), answered);
  assert.deepStrictEqual(calls, [{ what: 'classify', timeout: 20000 }, { what: 'classify', timeout: 5000 }, { what: 'classify', timeout: 20000 }], 'lo que queda menos el margen de 3 s, y nunca más de 20 s');
  // sin tiempo no se lanza, y lo dice
  assert.deepStrictEqual(OW.clasificarConElGuion(words, os.tmpdir(), brakeWith(3), NOW), { sinTiempo: true });
  assert.strictEqual(calls.length, 3);
  // cortada por el plazo que le dejó el reloj: tampoco se sabe la clase
  takesMs = 9000;
  assert.deepStrictEqual(OW.clasificarConElGuion(words, os.tmpdir(), brakeWith(8), NOW), { sinTiempo: true });
  // con su plazo entero y sin contestar, lo de siempre: sin clase, queda en cambio de control
  takesMs = 60000;
  assert.strictEqual(OW.clasificarConElGuion(words, os.tmpdir(), {}, NOW), null);
  assert.strictEqual(OW.clasificarConElGuion(words, os.tmpdir(), brakeWith(45), NOW), null);
});

test('T10 ControlClass_AfterASlowList_CountsWhatIsLeftNow — después de una lista lenta, la clase cuenta lo que le queda al freno ahora', { skip: NO_BASH }, (t) => {
  // 🔴 rojo si: el plazo de la clase se calcula con la hora de antes de armar la lista → tras una lista de 30 s cree que
  // le sobran 30 s, nunca vence sola y corta el reloj del freno con un aviso que no dice qué pasó.
  const OW = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const calls = [];
  childProcess.spawnSync = (program, args, options) => { calls.push({ what: args[1], timeout: options.timeout }); return { status: 0, stdout: '{"clase":"control-change","motivo":"de la prueba"}\n', stderr: '' }; };
  t.after(() => { childProcess.spawnSync = spawnSync; });
  const repo = requestOverFolders(t, 1);
  const words = (fingerprint) => [CONTROLS, 'approve', '--root', repo, '--base', 'main', '--range', 'main...HEAD', '--expect', fingerprint.repeat(64)];
  // la lista tarda 30 s de reloj; al entrar le quedaban 45 s al freno: quedan 15, menos el margen de 3
  loaded(1000, { whileItRuns: () => t.mock.timers.tick(30000) });
  assert.deepStrictEqual(OW.clasificarConElGuion(words('1'), repo, brakeWith(45)), { clase: 'control-change', motivo: 'de la prueba' });
  assert.deepStrictEqual(calls, [{ what: 'classify', timeout: 12000 }]);
  // al entrar le quedaban 32 s: después de la lista quedan 2, menos que el margen. No se lanza, y lo dice
  t.mock.timers.setTime(NOW);
  loaded(1000, { whileItRuns: () => t.mock.timers.tick(30000) });
  assert.deepStrictEqual(OW.clasificarConElGuion(words('2'), repo, brakeWith(32)), { sinTiempo: true });
  assert.strictEqual(calls.length, 1);
});

test('T11 OwnerNext_LongWaitUntilOneRunsOut_OfficeKeepsTheFloor — la pasada de la coordinadora da el plazo largo hasta que una lista lo agota; la lectura de la oficina, nunca', { skip: NO_BASH }, (t) => {
  // 🔴 rojo si: al pasar la firma la lista vuelve a 15 s (el renglón del dueño sale «saltado» con la misma carga con
  // que el freno sí armó el cuadro), o el plazo largo va en cada renglón (tres que no se arman pasan el tope de la
  // consola), o un renglón que no agotó nada le saca el plazo largo al que sigue, o le llega a la lectura de la oficina,
  // que tiene su propio tope de 30 s.
  const SL = require(path.join(ROOT, 'scripts', 'lib', 'signature-list.js'));
  const OW = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  const root = tmp(t, 'range-load-list-');
  const home = path.join(root, 'home');
  const harness = path.join(root, 'harness');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  fs.mkdirSync(harness);
  fs.writeFileSync(path.join(home, '.claude', 'tycon.json'), JSON.stringify({ approvals: { signature_list: 'on' } }));
  fs.writeFileSync(path.join(home, '.claude', 'sessions', 'ses-a.json'), JSON.stringify({ pid: process.pid, sessionId: 'ses-a', name: 'ses-a', nameSource: 'user', status: 'idle', cwd: root }));
  // cada renglón firma un pedido de otra carpeta: el mismo pedido pedido dos veces es un solo renglón
  const rowFor = (fingerprint, minutesAgo) => {
    const repo = requestOverFolders(t, 1);
    const command = `bash ${CONTROLS} approve --root ${repo} --base main --range main...HEAD --out .tycon/control-changes/ --expect ${fingerprint.repeat(64)}`;
    return SL.anotarFirma({ casa: home, firma: 'control-change', titulo: 'un cambio de control', sesion: 'ses-a', destino: 'ses-a', comando: command, palabras: OW.canonica(command), cwd: repo, ahora: NOW - minutesAgo * 60000 });
  };
  const rows = [rowFor('2', 21), rowFor('3', 20), rowFor('4', 19)];
  assert.strictEqual(new Set(rows.map((r) => r.id)).size, 3, JSON.stringify(rows));
  // el guion se niega enseguida con el primero (su pedido cambió); con la máquina cargada, las otras dos listas no terminan
  const passing = loaded(60000, { refuses: (call) => (call === 1 ? 'run-base-controls entries: la lista del pedido cambió' : null) });
  const r = SL.siguiente({ casa: home, arnes: harness, env: {}, ahora: NOW, arbol: [], sesion: 'ses-a', validar: () => ({ ok: false }) });
  assert.deepStrictEqual(passing.calls.map((c) => c.timeout), [40000, 40000, 15000], 'el que no agotó nada no gasta el plazo largo; después de uno agotado, el de siempre');
  assert.deepStrictEqual(r.saltados.map((x) => x.id), rows.map((x) => x.id), JSON.stringify(r));
  assert.match(r.saltados[0].motivo, /la lista del pedido cambió/);
  assert.match(r.saltados[1].motivo, /el guion no terminó en 40 s/);
  assert.match(r.saltados[2].motivo, /el guion no terminó en 15 s/);
  // la lectura de la oficina, con otro renglón (la respuesta de una lista se recuerda en el proceso)
  const third = rowFor('5', 1);
  const office = loaded(60000);
  const open = SL.abiertos(home, { arnes: harness, env: {}, ahora: NOW });
  SL.aprobadasSinRepetir({ casa: home, filas: open.filas.filter((f) => f.id === third.id), ahora: NOW, arbol: [], validar: () => ({ ok: false }) });
  assert.deepStrictEqual(office.calls.map((c) => c.timeout), [15000]);
});

// ── El tope de la herramienta ────────────────────────────────────────────────────────────────────────────────────────
// Un freno con reloj propio frena cuando su reloj vence; si la herramienta lo corta antes, el comando corre sin mirar.
// La herramienta le da a un gancho 600 s cuando la lista de ganchos no dice otra cosa (guides/safety-guard.md): un
// `timeout` escrito en la lista para uno de estos frenos tiene que dejarle su reloj entero y un margen.
const LONGEST_FACTORY_CLOCK_S = 50;
const MARGIN_S = 10;

test('T6 BrakeClock_ToolGivesMoreThanTheClock — la herramienta le da a cada freno con reloj más tiempo que su reloj', () => {
  // 🔴 rojo si: alguien le pone a un freno con reloj propio un `timeout` igual o menor que su reloj → la herramienta lo
  // corta antes de que frene, y el comando corre sin mirar. O si la tabla dice un reloj que no es el del código.
  // La tabla de fallas de los ganchos dice el reloj de cada freno y el `timeout` que le escribe el instalador
  // (hook-failure-matrix.test.js los compara con la lista de ganchos); sin `timeout`, rige el tope de la herramienta.
  const policy = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'hook-failure-policy.json'), 'utf8'));
  const withClock = policy.frenos.filter((b) => typeof b.reloj_propio_ms === 'number');
  assert.ok(withClock.length >= 3, 'la tabla ya no dice el reloj de los frenos: actualizá esta prueba');
  for (const b of withClock) {
    const tool = b.timeout_del_instalador;
    assert.ok(tool === null || tool * 1000 >= b.reloj_propio_ms + MARGIN_S * 1000, `${b.spec || b.guion}: la herramienta lo corta a los ${tool} s, antes o al borde de su reloj de ${b.reloj_propio_ms / 1000} s`);
  }
  const clockOf = (spec) => { const b = policy.frenos.find((x) => x.spec === spec); assert.ok(b, `${spec} no está en la tabla`); return b.reloj_propio_ms; };
  // los dos relojes de fábrica, en el código y en la tabla
  const guard = fs.readFileSync(path.join(ROOT, 'scripts', 'hooks', 'safety-guard-pre.sh'), 'utf8');
  const factory = /^SG_CLOCK_S="\$\{TYCON_SAFETY_TIMEOUT_S:-(\d+)\}"$/m.exec(guard);
  assert.ok(factory, 'no encuentro el reloj de fábrica del freno de seguridad');
  assert.strictEqual(Number(factory[1]), LONGEST_FACTORY_CLOCK_S);
  // un valor fuera de rango cae al mismo de fábrica
  assert.match(guard, /\(\( SG_CLOCK_S > 50 \)\); then SG_CLOCK_S=50; fi$/m);
  assert.strictEqual(clockOf('@tcg:safety-guard-pre.sh'), LONGEST_FACTORY_CLOCK_S * 1000);
  const clock = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'gate-clock.js'));
  assert.strictEqual(clock.segundosDelFrenoDeEscrituras({}), LONGEST_FACTORY_CLOCK_S);
  assert.strictEqual(clockOf('tycon-pipeline/scripts/on-bash-write-gate.js'), LONGEST_FACTORY_CLOCK_S * 1000);
  // el de auto-completar: el reloj de fábrica de la biblioteca (20 s), el mismo en la tabla; el pre-commit, el más largo
  // (50 s desde T-1266: en Windows el commit del cierre de una corrida larga no llegaba a decidir en 20)
  // 🔴 rojo si: la tabla los da sin reloj (decía null) o con otro que el del código
  assert.strictEqual(clockOf('tycon-pipeline/scripts/on-pre-commit.js'), LONGEST_FACTORY_CLOCK_S * 1000);
  assert.strictEqual(clockOf('@tcg:pr-auto-complete-guard.js'), clock.segundosDelReloj(undefined) * 1000);
  assert.ok(clock.segundosDelReloj(undefined) <= LONGEST_FACTORY_CLOCK_S);
});
