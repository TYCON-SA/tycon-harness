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
  assert.ok(slowScript && Array.isArray(args) && args[1] === 'entries', `la prueba sólo espera el armado de la lista, y se lanzó: ${program} ${(args || []).join(' ')}`);
  const timeout = options && options.timeout;
  slowScript.calls.push({ program, timeout });
  if (!(timeout >= slowScript.needsMs)) {
    return { status: null, signal: 'SIGTERM', stdout: '', stderr: slowScript.saidBeforeTheCut || '', error: Object.assign(new Error(`spawnSync ${program} ETIMEDOUT`), { code: 'ETIMEDOUT' }) };
  }
  return { status: 0, signal: null, stdout: `${JSON.stringify({ entries: slowScript.entries, hash: 'x', sello: 'sello-de-la-prueba' })}\n`, stderr: '' };
};
const SS = require(path.join(ROOT, 'scripts', 'lib', 'signature-sources.js'));
childProcess.spawnSync = spawnSync;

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
  assert.strictEqual(SS.plazoDeLaLista({}, NOW), 15000, 'sin freno que lo consulte, el de siempre');
  assert.strictEqual(SS.plazoDeLaLista(brakeWith(45), NOW), 35000);
  assert.strictEqual(SS.plazoDeLaLista(brakeWith(26), NOW), 16000);
  assert.strictEqual(SS.plazoDeLaLista(brakeWith(17), NOW), 15000, 'con un reloj de 20 s queda el piso');
  assert.strictEqual(SS.plazoDeLaLista(brakeWith(-5), NOW), 15000, 'con el reloj ya vencido corta el freno, no un plazo de cero');
  assert.strictEqual(SS.plazoDeLaLista(brakeWith(3600), NOW), 40000, 'el techo: el reloj del freno no pasa de 50 s');
  for (const bad of ['', 'mañana', '-1', '0', '1e12', '99999999999999999999']) {
    assert.strictEqual(SS.plazoDeLaLista({ TYCON_SAFETY_DEADLINE_S: bad }, NOW), 15000, bad);
  }
});

test('T3 RangeList_StillTooSlow_DeniesAndSaysSo — si el guion igual no termina, no hay lista y el aviso dice el plazo y cómo seguir', () => {
  // 🔴 rojo si: un armado que se agota deja pasar una lista a medias, o el aviso sólo dice «spawnSync bash ETIMEDOUT»,
  // o toma por motivo lo que el guion alcanzó a decir antes del corte.
  const machine = loaded(60000, { saidBeforeTheCut: 'ℹ️ un aviso cualquiera del guion\n' });
  const words = byRange('b');
  const l = SS.listaDelRango(words, '/repo-de-la-prueba', { env: brakeWith(45), ahora: NOW });
  assert.strictEqual(l.entradas, undefined, 'sin lista');
  assert.match(l.error, /^no pude armar la lista de la firma por rango \(el guion no terminó en 35 s: la máquina está cargada o es lenta\)\. No se firmó nada\. Volvé a correr el mismo comando/);
  assert.doesNotMatch(l.error, /ETIMEDOUT|un aviso cualquiera/);
  // la misma decisión no gasta otro plazo entero del freno
  assert.strictEqual(SS.listaDelRango(words, '/repo-de-la-prueba', { env: brakeWith(45), ahora: NOW }), l);
  assert.strictEqual(machine.calls.length, 1);
  // y por el camino del cuadro tampoco hay rutas que mostrar: el pedido se niega
  assert.deepStrictEqual(Object.keys(SS.listaDelRango(words, '/repo-de-la-prueba')), ['error']);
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
    { windowsHide: true, cwd: repo, encoding: 'utf8', env: { ...GIT_ENV, PATH: `${bin}${path.delimiter}${GIT_ENV.PATH}` } });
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

// ── El tope de la herramienta ────────────────────────────────────────────────────────────────────────────────────────
// Un freno con reloj propio frena cuando su reloj vence; si la herramienta lo corta antes, el comando corre sin mirar.
// La herramienta le da a un gancho 600 s cuando la lista de ganchos no dice otra cosa (guides/safety-guard.md): un
// `timeout` escrito en la lista para uno de estos frenos tiene que dejarle su reloj entero (hasta 50 s) y un margen.
const BRAKES_WITH_CLOCK = ['@tcg:safety-guard-pre.sh', 'tycon-pipeline/scripts/on-bash-write-gate.js', 'tycon-pipeline/scripts/on-pre-commit.js', '@tcg:pr-auto-complete-guard.js'];
const LONGEST_CLOCK_S = 50;

test('T6 BrakeClock_ToolGivesMoreThanTheClock — la herramienta le da a cada freno con reloj más tiempo que su reloj', () => {
  // 🔴 rojo si: alguien le pone a uno de estos ganchos un `timeout` de 50 s o menos → la herramienta lo corta antes de
  // que frene, y el comando corre sin mirar.
  const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'), 'utf8'));
  const hooks = (Array.isArray(list) ? list : list.hooks).filter((h) => h && typeof h.spec === 'string');
  for (const spec of BRAKES_WITH_CLOCK) {
    const mine = hooks.filter((h) => h.spec === spec);
    assert.ok(mine.length > 0, `${spec} ya no está en la lista de ganchos: actualizá esta prueba con su nombre nuevo`);
    for (const h of mine) {
      assert.ok(h.timeout === undefined || h.timeout >= LONGEST_CLOCK_S + 10, `${spec} (${h.event}): la herramienta lo corta a los ${h.timeout} s, antes o al borde de su reloj de hasta ${LONGEST_CLOCK_S} s`);
    }
  }
  // y los relojes de fábrica no pasan de ese máximo
  const guard = fs.readFileSync(path.join(ROOT, 'scripts', 'hooks', 'safety-guard-pre.sh'), 'utf8');
  const factory = /^SG_CLOCK_S="\$\{TYCON_SAFETY_TIMEOUT_S:-(\d+)\}"$/m.exec(guard);
  assert.ok(factory, 'no encuentro el reloj de fábrica del freno de seguridad');
  assert.strictEqual(Number(factory[1]), LONGEST_CLOCK_S);
  // un valor fuera de rango cae al mismo de fábrica
  assert.match(guard, /\(\( SG_CLOCK_S > 50 \)\); then SG_CLOCK_S=50; fi$/m);
  const clock = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'gate-clock.js'));
  assert.strictEqual(clock.segundosDelFrenoDeEscrituras({}), LONGEST_CLOCK_S);
  assert.ok(clock.segundosDelReloj(undefined) <= LONGEST_CLOCK_S);
});
