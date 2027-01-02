'use strict';
// modes-launch.test.js — las fechas en que se prenden los modos de trabajo (scripts/lib/modes-launch.js) y el aviso que
// las anuncia al arrancar (scripts/hooks/extension-notices.js).
//
// Lo que no se puede perder:
//   · sin fechas, nadie ve nada distinto en ningún repo;
//   · la fecha prevista de los productos sólo alimenta el aviso: aunque pase, los productos siguen apagados;
//   · la del arnés no prende a un producto, y un repo que no se reconoce va con los productos;
//   · una fecha mal escrita no apaga en silencio, y la prueba de abajo la frena en el pedido que la trae.
//
// stable-data: las fechas se fijan dentro del proceso y el día se pasa como argumento; el gancho usa fechas relativas a
// hoy. Zona horaria fija, porque el aviso dice la hora de la máquina.
process.env.TZ = 'America/Argentina/Buenos_Aires';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { fakeHomeEnv, conCarpetaPersonal } = require('../../skills/tycon-pipeline/scripts/tests/lib/fake-home.js');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'lib', 'modes-launch.js');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'extension-notices.js');
const ML = require(LIB);
const NAMES = ['MODES_FROM_HARNESS', 'MODES_FROM_PRODUCTS', 'MODES_PLANNED_PRODUCTS'];
const FACTORY = Object.fromEntries(NAMES.map((n) => [n, ML[n]]));

const temporary = [];
process.on('exit', () => { for (const d of temporary) fs.rmSync(d, { recursive: true, force: true }); });
function tmp(prefix) { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); temporary.push(d); return d; }
// el `origin` público del arnés: ninguna variable cambia qué repos son de su grupo
const HARNESS_URL = require(path.join(ROOT, 'scripts', 'setup', 'public-remotes.json')).remotes[0];
const PRIVATE_URL = 'https://git.example/acme/harness-private.git';
function repo(url) {
  const dir = path.join(tmp('modes-launch-'), 'repo');
  execFileSync('git', ['init', '-q', dir]);
  if (url) execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', url]);
  return dir;
}
const HARNESS = repo(HARNESS_URL);
const PRODUCT = repo('https://git.example/acme/product.git');

/** Corre `fn` con esas fechas puestas y las devuelve a como estaban. */
function withDates({ harness = null, products = null, planned = null }, fn) {
  Object.assign(ML, { MODES_FROM_HARNESS: harness, MODES_FROM_PRODUCTS: products, MODES_PLANNED_PRODUCTS: planned });
  try { return fn(); } finally { Object.assign(ML, FACTORY); }
}
const at = (day, hour = '12:00') => Date.parse(`${day}T${hour}:00Z`);

test('ModesLaunch_LasFechasDelArchivo_EstanBienYEnOrden', () => {
  // la que mira el pedido que pone o cambia una fecha
  assert.deepEqual(ML.problems(FACTORY), []);
});

test('ModesLaunch_ElArnes_SePrendeALas0UTCDeSuFecha_YNingunProducto', (t) => withDates({ harness: ML.MODES_FROM_HARNESS }, () => {
  // con la fecha del arnés del archivo, cualquiera que sea, y los productos sin fecha, que la fija la prueba: el día
  // empieza a las 00:00 UTC, en Buenos Aires las 21:00 del anterior
  const start = Date.parse(`${ML.MODES_FROM_HARNESS}T00:00:00Z`);
  const states = (when) => {
    t.mock.timers.enable({ apis: ['Date'], now: when });
    try { return { harness: ML.live(HARNESS), product: ML.live(PRODUCT), unknown: ML.live(null), any: ML.anyLive() }; } finally { t.mock.timers.reset(); }
  };
  const off = { harness: false, product: false, unknown: false, any: false };
  const on = { harness: true, product: false, unknown: false, any: true };
  assert.deepEqual(states(start - 1000), off, 'un segundo antes, apagados');
  assert.deepEqual(states(start), on, 'a esa hora, prendidos sólo en el arnés');
  for (const days of [0.5, 1, 180]) assert.deepEqual(states(start + days * 86400000), on, `${days} días después`);
}));

test('ModesLaunch_LaFechaPrevistaDeLosProductos_SoloAnuncia', () => {
  // con la fecha del arnés del archivo, una prevista a los siete días y sin la que los prende, que fija la prueba: los
  // productos la ven anunciada y no se prenden
  const start = Date.parse(`${ML.MODES_FROM_HARNESS}T00:00:00Z`);
  const day = (n) => new Date(start + n * 86400000).toISOString().slice(0, 10);
  withDates({ harness: ML.MODES_FROM_HARNESS, planned: day(7) }, () => {
    for (const n of [0, 6, 7, 8, 180]) assert.deepEqual([ML.phase(PRODUCT, day(n)), ML.live(PRODUCT, day(n))], ['antes', false], day(n));
    // el aviso sale en un producto desde que se prende el arnés, más de tres días antes, y dice que se puede correr
    assert.equal(ML.notice(PRODUCT, start - 1000), null);
    for (const n of [0, 6]) assert.match(ML.notice(PRODUCT, start + n * 86400000).text, /prevista y se puede correr/, day(n));
  });
});

test('ModesLaunch_Problems_FrenaUnaFechaMalPuesta', () => {
  const bad = (d) => ML.problems({ MODES_FROM_HARNESS: null, MODES_FROM_PRODUCTS: null, MODES_PLANNED_PRODUCTS: null, ...d }).join('\n');
  assert.match(bad({ MODES_FROM_HARNESS: '31/12/2026' }), /MODES_FROM_HARNESS/);
  assert.match(bad({ MODES_FROM_HARNESS: '2026-02-30' }), /MODES_FROM_HARNESS/);
  // prender los productos en un día que no se anunció
  assert.match(bad({ MODES_FROM_HARNESS: '2026-12-31', MODES_FROM_PRODUCTS: '2027-01-05' }), /MODES_PLANNED_PRODUCTS/);
  assert.match(bad({ MODES_FROM_HARNESS: '2026-12-31', MODES_FROM_PRODUCTS: '2027-01-05', MODES_PLANNED_PRODUCTS: '2027-01-12' }), /MODES_PLANNED_PRODUCTS/);
  // los productos sin el arnés, o con menos de tres días de aviso
  assert.match(bad({ MODES_FROM_PRODUCTS: '2027-01-05', MODES_PLANNED_PRODUCTS: '2027-01-05' }), /MODES_FROM_HARNESS/);
  assert.match(bad({ MODES_FROM_HARNESS: '2026-12-31', MODES_PLANNED_PRODUCTS: '2027-01-02' }), /3 días/);
  assert.equal(bad({ MODES_FROM_HARNESS: '2026-12-31', MODES_PLANNED_PRODUCTS: '2027-01-05' }), '');
  assert.equal(bad({ MODES_FROM_HARNESS: '2026-12-31', MODES_FROM_PRODUCTS: '2027-01-05', MODES_PLANNED_PRODUCTS: '2027-01-05' }), '');
});

test('ModesLaunch_SinFechas_NadieLosVe', () => withDates({}, () => {
  for (const r of [HARNESS, PRODUCT, null]) {
    assert.equal(ML.phase(r, '2099-01-01'), 'antes');
    assert.equal(ML.live(r, '2099-01-01'), false);
    assert.equal(ML.notice(r, at('2099-01-01')), null);
  }
  assert.equal(ML.anyLive('2099-01-01'), false);
}));

test('ModesLaunch_FechaDelArnes_ElProductoSigueApagado', () => withDates({ harness: '2026-12-31' }, () => {
  assert.equal(ML.phase(HARNESS, '2026-12-30'), 'antes', 'el arnés no tiene días de aviso');
  assert.equal(ML.phase(HARNESS, '2026-12-31'), 'salida');
  assert.equal(ML.live(HARNESS, '2026-12-31'), true);
  assert.equal(ML.live(PRODUCT, '2099-01-01'), false);
  assert.equal(ML.live(null, '2099-01-01'), false, 'un repo que no se reconoce va con los productos');
  assert.equal(ML.live(repo(null), '2099-01-01'), false);
  assert.equal(ML.anyLive('2026-12-30'), false);
  assert.equal(ML.anyLive('2026-12-31'), true);
}));

test('ModesLaunch_PrevistaPasadaYLaQuePrendeEnNull_LosProductosSiguenComoHoy', () => {
  withDates({ harness: '2026-12-31', planned: '2027-01-05' }, () => {
    for (const day of ['2027-01-04', '2027-01-05', '2027-01-06', '2099-01-01']) {
      assert.equal(ML.phase(PRODUCT, day), 'antes', day);
      assert.equal(ML.live(PRODUCT, day), false, day);
    }
  });
});

test('ModesLaunch_FechaDeLosProductos_TresDiasDeAviso', () => withDates({ harness: '2026-12-31', products: '2027-01-05', planned: '2027-01-05' }, () => {
  assert.deepEqual(['2027-01-01', '2027-01-02', '2027-01-04', '2027-01-05'].map((d) => ML.phase(PRODUCT, d)), ['antes', 'aviso', 'aviso', 'salida']);
}));

test('ModesLaunch_FechaMalEscrita_NoApagaEnSilencio', () => withDates({ harness: '31/12/2026' }, () => {
  assert.equal(ML.phase(HARNESS, '2026-12-01'), 'salida');
}));

test('ModesLaunch_VersionInstalada_ReconoceLosDosRepos', () => withDates({ harness: '2026-12-31' }, () => {
  assert.equal(ML.live(HARNESS, '2026-12-31'), true);
  // el privado, por lo que declara la configuración de la máquina
  const clone = repo(PRIVATE_URL);
  const home = tmp('modes-machine-');
  fs.mkdirSync(path.join(home, '.tycon'));
  fs.writeFileSync(path.join(home, '.tycon', 'config.json'), JSON.stringify({ paths: { maintainers: clone } }));
  conCarpetaPersonal(home, () => assert.equal(ML.live(clone, '2026-12-31'), true));
}));

test('ModesLaunch_NingunaVariableCambiaLaFase', () => {
  // el entorno se usa para vaciar las variables que cambian el grupo y para saber si la sesión corre en la nube, que sola
  // no prende nada; que ninguna cambia nada lo prueba modes-launch-switch.test.js
  const src = fs.readFileSync(LIB, 'utf8');
  assert.deepEqual(src.match(/process\.env(\.\w+|[^}]*)/g), ["process.env, [HR.ENV_IDENTIDADES]: '', TYCON_SKILLS_DIR: '', TYCON_HOME: undefined ", 'process.env.CLAUDE_CODE_REMOTE']);
});

test('Notice_Arnes_ElDiaYLosTresSiguientes', () => withDates({ harness: '2026-12-31' }, () => {
  assert.equal(ML.notice(HARNESS, at('2026-12-30')), null);
  const n = ML.notice(HARNESS, at('2026-12-31'));
  assert.match(n.text, /desde el jueves 31\/12, al empezar un trabajo en el arnés elegís .* Empezó la noche anterior, el miércoles 30\/12 a las 21:00\./);
  assert.ok(ML.notice(HARNESS, at('2027-01-03')));
  assert.equal(ML.notice(HARNESS, at('2027-01-04')), null);
}));

test('Notice_Productos_SaleCuandoSePrendeElArnesYDiceQueEsPrevista', () => withDates({ harness: '2026-12-31', planned: '2027-01-05' }, () => {
  assert.equal(ML.notice(PRODUCT, at('2026-12-30')), null);
  const n = ML.notice(PRODUCT, at('2026-12-31'));
  assert.match(n.text, /desde el martes 5\/1, al empezar un trabajo en un producto vas a elegir .* Empieza la noche anterior, el lunes 4\/1 a las 21:00\./);
  assert.match(n.text, /prevista/);
  assert.match(n.text, /se puede correr/);
  // con el día cumplido y sin el sí, no dice que empezó
  const late = ML.notice(PRODUCT, at('2027-01-05'));
  assert.match(late.text, /se corrió/);
  assert.match(late.text, /no cambia nada/);
  assert.equal(ML.notice(PRODUCT, at('2027-01-09')), null);
  // la fecha nueva es otro aviso, también en una sesión que ya leyó el primero
  ML.MODES_PLANNED_PRODUCTS = '2027-01-12';
  const second = ML.notice(PRODUCT, at('2027-01-05'));
  assert.match(second.text, /desde el martes 12\/1/i);
  assert.notEqual(second.key, n.key);
}));

test('Notice_Productos_ConElSi_YaNoDicePrevista', () => withDates({ harness: '2026-12-31', products: '2027-01-05', planned: '2027-01-05' }, () => {
  const before = ML.notice(PRODUCT, at('2027-01-04'));
  assert.match(before.text, /desde el martes 5\/1/i);
  assert.doesNotMatch(before.text, /prevista/);
  assert.notEqual(ML.notice(PRODUCT, at('2027-01-05')).key, before.key);
  assert.ok(ML.notice(PRODUCT, at('2027-01-08')));
  assert.equal(ML.notice(PRODUCT, at('2027-01-09')), null);
}));

// el texto que aprobó el dueño: cambiar una letra pide su sí
test('Notice_Productos_TextoAprobadoLetraPorLetra', () => withDates({ harness: '2026-12-31', planned: '2027-01-05' }, () => {
  assert.equal(ML.notice(PRODUCT, at('2026-12-31')).text.split('\n').filter((l) => !l.startsWith('Qué trae cada modo: ')).join('\n'),
    'Modos de trabajo: desde el martes 5/1, al empezar un trabajo en un producto vas a elegir en qué modo lo hacés. Es un click y seguís. Empieza la noche anterior, el lunes 4/1 a las 21:00.\n'
    + 'Es una fecha prevista y se puede correr: si cambia, te llega otro aviso. Hasta ese día no cambia nada.');
}));

test('Notice_LasOtrasVariantes_TextoEntero', () => withDates({ harness: '2026-12-31', planned: '2027-01-05' }, () => {
  const text = (r, day) => ML.notice(r, at(day)).text.split('\n').filter((l) => !l.startsWith('Qué trae cada modo: ')).join('\n');
  assert.equal(text(HARNESS, '2026-12-31'), 'Modos de trabajo: desde el jueves 31/12, al empezar un trabajo en el arnés elegís en qué modo lo hacés. Es un click y seguís. Empezó la noche anterior, el miércoles 30/12 a las 21:00.');
  assert.equal(text(PRODUCT, '2027-01-05'), 'Modos de trabajo: en los productos iban a empezar el martes 5/1 y la fecha se corrió. Por ahora no cambia nada. La fecha nueva te llega por acá.');
}));

test('Notice_LaGuia_SoloSiEsta', (t) => withDates({ harness: '2026-12-31', planned: '2027-01-05' }, () => {
  const { existsSync } = fs;
  t.after(() => { fs.existsSync = existsSync; });
  const withGuide = (there) => {
    fs.existsSync = (f) => (path.basename(String(f)) === 'work-modes.md' ? there : existsSync(f));
    return ML.notice(PRODUCT, at('2026-12-31')).text.split('\n').slice(2);
  };
  assert.deepEqual(withGuide(true), ['Qué trae cada modo: ~/.claude/tycon-harness/guides/work-modes.md']);
  assert.deepEqual(withGuide(false), []);
}));

test('Notice_ConUnSoloModo_NoHayNadaQueElegir', () => withDates({ harness: '2026-12-31' }, () => {
  assert.equal(ML.notice(HARNESS, at('2026-12-31'), { activeModes: () => 1 }), null);
  assert.ok(ML.notice(HARNESS, at('2026-12-31'), { activeModes: () => 2 }));
}));

test('Notice_LaHoraSaleDeLaZonaDeLaMaquina', (t) => withDates({ harness: '2026-12-31', planned: '2027-01-05' }, () => {
  t.after(() => { process.env.TZ = 'America/Argentina/Buenos_Aires'; });
  const end = (zone) => { process.env.TZ = zone; return ML.notice(PRODUCT, at('2026-12-31')).text.split('\n')[0].split('seguís. ')[1]; };
  assert.equal(end('Europe/Madrid'), 'Empieza el martes 5/1 a las 01:00.');
  assert.equal(end('America/Los_Angeles'), 'Empieza el día anterior, el lunes 4/1 a las 16:00.');
}));

// ── el gancho ─────────────────────────────────────────────────────────────────────────────────

const utc = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
function runHook({ dates = {}, pre: more = '', cwd, session = 'ses-1', home = tmp('modes-home-'), event = 'SessionStart', extra = {}, env = {} }) {
  const pre = path.join(tmp('modes-pre-'), 'dates.js');
  // las tres fechas se fijan siempre: las del archivo cambian el día que se cargan
  const all = { ...Object.fromEntries(NAMES.map((n) => [n, null])), ...dates };
  fs.writeFileSync(pre, `Object.assign(require(${JSON.stringify(LIB)}), ${JSON.stringify(all)});\n${more}`);
  const r = spawnSync(process.execPath, ['-r', pre, HOOK], {
    input: JSON.stringify({ session_id: session, cwd, hook_event_name: event, ...extra }), encoding: 'utf8',
    env: { PATH: process.env.PATH, ...fakeHomeEnv(home), TYCON_HOME: path.join(home, '.tycon'), TYCON_PACKS_DIR: path.join(home, 'sin-paquetes'), TYCON_INTEGRATIONS_DIR: path.join(home, 'sin-integraciones'), ...env },
  });
  assert.equal(r.status, 0, r.stderr);
  return { out: r.stdout, home };
}

test('Hook_SinFechas_ElArranqueNoDiceNada', () => {
  assert.doesNotMatch(runHook({ cwd: PRODUCT }).out, /modo/);
  assert.doesNotMatch(runHook({ cwd: HARNESS }).out, /modo/);
});

test('Hook_ConLaFecha_LoVeLaPersonaUnaVezPorDia', () => {
  const dates = { MODES_FROM_HARNESS: utc(0), MODES_PLANNED_PRODUCTS: utc(5) };
  const first = runHook({ dates, cwd: PRODUCT });
  const json = JSON.parse(first.out);
  assert.match(json.systemMessage, /prevista/, 'lo ve la persona, no sólo el asistente');
  assert.ok(json.hookSpecificOutput.additionalContext.includes(json.systemMessage));
  assert.doesNotMatch(runHook({ dates, cwd: PRODUCT, home: first.home, session: 'ses-2' }).out, /modo/, 'otra sesión del mismo día no lo repite');
  // al día siguiente vuelve: la marca del día anterior no lo calla
  const once = fs.readdirSync(first.home, { recursive: true }).map((f) => path.join(first.home, f)).find((f) => path.basename(f) === 'startup-once.json');
  const marks = Object.fromEntries(Object.keys(JSON.parse(fs.readFileSync(once, 'utf8'))).map((k) => [k, '2000-01-01']));
  fs.writeFileSync(once, JSON.stringify(marks));
  assert.match(runHook({ dates, cwd: PRODUCT, home: first.home, session: 'ses-3' }).out, /prevista/);
  // con un solo modo activo no hay nada que elegir: los cuenta el gancho
  const one = `require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'))}).readModes = () => { const m = { id: 'solo', source: 'organization' }; return { default: m, active: [m] }; };\n`;
  assert.doesNotMatch(runHook({ dates, cwd: PRODUCT, pre: one }).out, /modo/);
  assert.doesNotMatch(runHook({ dates, cwd: PRODUCT, env: { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' } }).out, /modo/, 'la salida de `claude -p` la lee un programa');
  // una sesión que no lee nadie no lo dice ni lo gasta
  const background = runHook({ dates, cwd: PRODUCT, env: { CLAUDE_JOB_DIR: first.home } });
  assert.doesNotMatch(background.out, /modo/);
  assert.match(runHook({ dates, cwd: PRODUCT, home: background.home }).out, /prevista/);
});

test('Hook_EnLaNubeConElPerfilMalEscrito_LoDice', () => {
  const file = path.join(tmp('modes-team-'), 'team-repos.json');
  const repoOf = (name) => ({ platform: 'github', org: 'acme', repo: name });
  const team = { version: 1, public: repoOf('harness'), profile: repoOf('profile'), operations: repoOf('operations') };
  const says = (extra, env = { CLAUDE_CODE_REMOTE: 'true' }) => {
    fs.writeFileSync(file, typeof extra === 'string' ? extra : JSON.stringify({ ...team, ...extra }));
    return runHook({ cwd: PRODUCT, pre: `require(${JSON.stringify(LIB)}).TEAM_REPOS = ${JSON.stringify(file)};\n`, env }).out;
  };
  const bad = { modes_in_cloud: 'si' };
  const json = JSON.parse(says(bad));
  assert.match(json.systemMessage, /en la nube quedan apagados.*modes_in_cloud: tiene que ser true o false \(es "si"\)/);
  assert.ok(json.hookSpecificOutput.additionalContext.includes(json.systemMessage), 'lo sabe también el asistente');
  assert.match(says({ modes_in_clud: true }), /modes_in_clud: clave desconocida/);
  assert.match(says('{'), /\(no es JSON válido/);
  // la nube no entra por la terminal ni por el editor: se dice igual
  assert.match(says(bad, { CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_ENTRYPOINT: 'remote' }), /quedan apagados/);
  // bien escrito, sin la clave o en una máquina, el arranque no dice nada
  for (const [extra, env] of [[{ modes_in_cloud: true }], [{ modes_in_cloud: false }], [{}], [bad, {}]]) assert.doesNotMatch(says(extra, env), /[Mm]odo/, JSON.stringify([extra, env]));
});

test('Hook_FueraDeUnRepoODespuesDeUnComando_Calla', () => {
  const dates = { MODES_FROM_HARNESS: utc(0), MODES_PLANNED_PRODUCTS: utc(5) };
  assert.doesNotMatch(runHook({ dates, cwd: tmp('modes-loose-') }).out, /modo/);
  assert.doesNotMatch(runHook({ dates, cwd: PRODUCT, event: 'PostToolUse', extra: { tool_name: 'Bash', tool_input: { command: 'ls' } } }).out, /modo/);
});
