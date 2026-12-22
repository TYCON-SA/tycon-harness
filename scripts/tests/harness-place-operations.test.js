'use strict';
/**
 * harness-place-operations.test.js — la regla de nacimiento del lugar del arnés, con enlaces y carpetas de verdad.
 * En Node a propósito: es la suite que el escenario `place` del pipeline 182 corre en el agente Windows, donde
 * un enlace es un junction y el bash de Git no pregunta bien por él.
 *
 * El riesgo: con un nombre nuevo, el lugar FALTA en todas las máquinas el primer día. Si se creara hacia el clon
 * que corre el instalador, como el equipo trabaja desde clones descartables, el primero que corriera
 * se quedaría con el nombre y al borrarlo lo dejaría colgado. Por eso el lugar nace hacia donde apunta el nombre viejo, o lo
 * que dice el estado, y recién después hacia el clon que corre; el viejo apunta al lugar y no se borra.
 *
 * Qué fija:
 *   T2  el laboratorio se niega a correr si la HOME no es la suya;
 *   T5  S1: viejo → X e instalador desde Y → el lugar va a X; viejo colgado y estado en Z → Z; sin nada → Y;
 *   T6  las 49 celdas de la matriz (y sus variantes), el lugar escrito antes que el viejo, una carpeta real que es un clon
 *       intacta, el ciclo resuelto, y una segunda corrida que no escribe;
 *   T7  conflicto, carpeta ajena y archivo en el lugar, el lugar que no se puede crear, --check de sólo lectura, el
 *       candado (tomado: espera y se va; viejo: se toma) y dos procesos a la vez;
 *   T8  --link con nombre temporal: re-apunta, un temporal que no se crea no borra nada, un cambio final que falla
 *       recrea el destino anterior, una carpeta real en el lugar sale 2, y la vuelta sola de la copia fija no re-apunta
 *       una carpeta real (cae al respaldo y lo anota en startup.log);
 *   T9  los lectores en Node y en shell: primero el lugar, después el viejo, el viejo sin decir nada, y bajo USERPROFILE
 *       cuando difiere de HOME.
 *   T42 una máquina que recibe el retiro tarde lo hace igual, sea cual sea su forma (mudada o no, con o sin el lugar);
 *   T43 no se retira el nombre por el que corre quien llama, ni uno por el que pasa el lugar, ni en la mudanza.
 *   T44 los otros dos lugares viejos (la carpeta del estado de siempre y la configuración vieja): sólo un enlace sin uso,
 *       con la línea de arranque reescrita y el freno leyendo la nueva; --check no escribe; la vuelta atrás los repone.
 * 🔴 Nunca la HOME real: el laboratorio fija HOME y USERPROFILE a su carpeta y se niega a seguir si os.homedir() da otra.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const IS_WIN = process.platform === 'win32';
const LINK_TYPE = IS_WIN ? 'junction' : 'dir';

// ── la guarda del laboratorio (T2) ──────────────────────────────────────────────────────────────────────────────────
const LAB = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'harness-place-operations-')));
if (process.env.TYCON_PLACE_LAB_KEEP_HOME !== '1') { process.env.HOME = LAB; process.env.USERPROFILE = LAB; }
if (path.resolve(os.homedir()) !== path.resolve(LAB)) {
  process.stderr.write(`harness-place-operations: me niego a correr — os.homedir() es ${os.homedir()}, no la carpeta del laboratorio ${LAB}\n`);
  try { fs.rmdirSync(LAB); } catch (_) { /* nada */ }
  process.exit(3);
}
// las rutas que el retiro del nombre viejo toma del ambiente: las de quien corre la prueba no valen en sus casas
for (const k of ['TYCON_SETTINGS_PATH', 'CLAUDE_MD_PATH', 'CODEX_HOME', 'TYCON_GIT_HOOKS_DIR', 'TYCON_LAUNCHAGENTS_DIR', 'TYCON_HOME']) delete process.env[k];
if (process.argv.includes('--guard-only')) { process.stdout.write('guarda: ok\n'); fs.rmdirSync(LAB); process.exit(0); }

const test = require('node:test');
const assert = require('node:assert');
const PLACE = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'place.js'));
const CP_FILE = path.join(ROOT, 'scripts', 'lib', 'canonical-path.js');
const CP = require(CP_FILE);
// la carpeta del estado de siempre de una casa (en una máquina mudada, un enlace a la nueva)
const PLACE_STATE_OF = (h) => require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).legacyStateDir(h);
test.after(() => { try { fs.rmSync(LAB, { recursive: true, force: true }); } catch (_) { /* un proceso de fondo todavía la usa */ } });

let seq = 0;
const dir = (...p) => { const d = path.join(LAB, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const dir2 = (name) => dir('copias', `${name}-${++seq}`);
/** Un clon de juguete del arnés: tiene scripts/install-tycon-hooks.sh (el criterio de «clon válido»). */
function clone(name) {
  const d = dir('clones', `${name}-${++seq}`);
  fs.mkdirSync(path.join(d, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(d, 'scripts', 'install-tycon-hooks.sh'), '#!/usr/bin/env bash\n');
  fs.writeFileSync(path.join(d, 'testigo.txt'), 'el clon de la persona\n');
  return fs.realpathSync(d);
}
/** Un clon de juguete que además trae el código que corre (scripts/lib y scripts/setup copiados: uno enlazado no sirve). */
function fullClone(name) {
  const d = clone(name);
  fs.cpSync(path.join(ROOT, 'scripts', 'lib'), path.join(d, 'scripts', 'lib'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'scripts', 'setup'), path.join(d, 'scripts', 'setup'), { recursive: true });
  return d;
}
function home(name) { const h = dir('homes', `${name}-${++seq}`); fs.mkdirSync(path.join(h, '.claude'), { recursive: true }); return h; }
const placeOf = (h) => PLACE.placePath(h);
const legacyOf = (h) => PLACE.legacyPlacePath(h);
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return null; } };
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch (_) { return false; } };
const isRealDir = (p) => { try { const s = fs.lstatSync(p); return s.isDirectory() && !s.isSymbolicLink(); } catch (_) { return false; } };
const exists = (p) => { try { fs.lstatSync(p); return true; } catch (_) { return false; } };
const direct = (p) => { try { return path.resolve(path.dirname(p), fs.readlinkSync(p)); } catch (_) { return null; } };
const link = (target, at) => fs.symlinkSync(target, at, LINK_TYPE);
// un archivo enlazado (settings.json): en Windows una unión sólo vale para carpetas, y a un archivo no se lo puede leer
const linkFile = (target, at) => fs.symlinkSync(target, at, 'file');
function cli(args, env = {}) {
  return spawnSync(process.execPath, [CP_FILE, ...args], { encoding: 'utf8', env: Object.assign({}, process.env, { TYCON_NO_CANONICAL_PATH: '' }, env) });
}
function writeState(h, tree) {
  const d = path.join(h, '.claude', '.tycon-pipeline'); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'harness-state.json'), JSON.stringify({ schema: 1, mode: 'managed', tree }, null, 2));
}
/** El hash de todo lo que hay bajo la HOME (nombres, tipos, destinos de los enlaces y contenidos). */
function homeHash(h) {
  const hash = crypto.createHash('sha256');
  const walk = (d) => {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n); const s = fs.lstatSync(p);
      if (s.isSymbolicLink()) hash.update(`L ${p} ${fs.readlinkSync(p)}\n`);
      else if (s.isDirectory()) { hash.update(`D ${p}\n`); walk(p); }
      else hash.update(`F ${p} ${fs.readFileSync(p).toString('base64')}\n`);
    }
  };
  walk(h);
  return hash.digest('hex');
}
/** Corre `fn` mirando en qué orden se crean los enlaces (el temporal cuenta por el nombre al que va). */
function observeWrites(fn) {
  const order = [];
  const orig = fs.symlinkSync;
  fs.symlinkSync = function (target, at, type) { order.push(String(at).replace(/\.tycon-new-\d+$/, '')); return orig.call(fs, target, at, type); };
  try { return { result: fn(), order }; } finally { fs.symlinkSync = orig; }
}

// ── T2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T2 Labs_RefuseRealHome_ToyHomeOnly — lanzado con otra HOME, se niega, sale ≠ 0 y no escribe', () => {
  const other = home('no-es-el-lab');
  const before = homeHash(other);
  const r = spawnSync(process.execPath, [__filename, '--guard-only'], { encoding: 'utf8', env: Object.assign({}, process.env, { TYCON_PLACE_LAB_KEEP_HOME: '1', HOME: other, USERPROFILE: other }) });
  assert.notStrictEqual(r.status, 0, `la guarda dejó correr con otra HOME: ${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /me niego a correr/);
  assert.strictEqual(homeHash(other), before, 'escribió algo en la HOME que no es la suya');
  const ok = spawnSync(process.execPath, [__filename, '--guard-only'], { encoding: 'utf8' });
  assert.strictEqual(ok.status, 0, `con la HOME del laboratorio, la guarda pasa: ${ok.stderr}`);
});

// ── T5 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T5 Birth_LegacyOrStateTree_NeverInstallerClone', () => {
  // (1) una máquina ya instalada: el viejo → X; el instalador nuevo corre primero desde Y, descartable
  const X = clone('X'); const Y = clone('Y'); const h = home('s1');
  link(X, legacyOf(h));
  const r = CP.ensurePlace({ clon: Y, home: h });
  assert.strictEqual(real(placeOf(h)), X, `el lugar nació hacia ${real(placeOf(h))}, no hacia X (${r.mensaje})`);
  assert.ok(!exists(legacyOf(h)), 'el viejo, un enlace al mismo clon que el lugar, no se retiró');
  fs.rmSync(Y, { recursive: true, force: true });
  assert.ok(real(placeOf(h)), 'borrar Y dejó el lugar colgado');
  // (2) el viejo colgado (su clon se borró) y el estado en Z: el lugar nace hacia Z, no hacia el clon que corre
  const Z = clone('Z'); const Y2 = clone('Y2'); const h2 = home('s1-state');
  link(path.join(LAB, 'borrado-hace-rato'), legacyOf(h2)); writeState(h2, Z);
  CP.ensurePlace({ clon: Y2, home: h2 });
  assert.strictEqual(real(placeOf(h2)), Z, 'con el viejo colgado, el lugar sigue al estado');
  assert.ok(isLink(legacyOf(h2)) && !real(legacyOf(h2)), 'y el viejo colgado queda como estaba: no se repara');
  // --prefer (lo pasa harness.js) vale como el estado
  const P = clone('P'); const h2b = home('s1-prefer');
  CP.ensurePlace({ clon: Y2, home: h2b, prefer: P });
  assert.strictEqual(real(placeOf(h2b)), P, '--prefer gana al clon que corre');
  // (3) sin viejo ni estado legible: recién ahí, el clon que corre
  const h3 = home('s1-none'); fs.mkdirSync(path.join(h3, '.claude', '.tycon-pipeline'), { recursive: true });
  fs.writeFileSync(path.join(h3, '.claude', '.tycon-pipeline', 'harness-state.json'), '{ esto no es json');
  CP.ensurePlace({ clon: Y2, home: h3 });
  assert.strictEqual(real(placeOf(h3)), Y2, 'sin estado legible, el clon que corre');
});

// ── T6 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Cada nombre en uno de sus siete estados. `which` es 'place' o 'legacy'; `ctx` trae los clones de la celda.
function build(h, which, kind, ctx, variant) {
  const at = which === 'place' ? placeOf(h) : legacyOf(h);
  switch (kind) {
    case 'F': return;
    case 'E': {
      if (which === 'place') return link(ctx.P, at);
      if (variant === 'atPlace') return link(placeOf(h), at);       // ya apunta al lugar
      if (variant === 'other') return link(ctx.K2, at);             // a otro clon: conflicto si el lugar resuelve
      if (variant === 'sameAsPlace') return link(ctx.placeTarget(), at);   // directo al mismo clon que el lugar
      return link(ctx.K, at);
    }
    case 'C': return link(path.join(LAB, 'no-existe', `${which}-${seq}`), at);
    case 'N': return link(ctx.notClone, at);
    case 'R': {
      fs.mkdirSync(path.join(at, 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(at, 'scripts', 'install-tycon-hooks.sh'), '#!/usr/bin/env bash\n');
      fs.writeFileSync(path.join(at, 'testigo.txt'), 'clon real\n');
      return;
    }
    case 'X': fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, 'mio.txt'), 'algo ajeno\n'); return;
    case 'A': fs.writeFileSync(at, 'un archivo donde iría el nombre\n'); return;
    default: throw new Error(kind);
  }
}
const KINDS = ['F', 'E', 'C', 'N', 'R', 'X', 'A'];
// lo que dice la matriz de «Cómo funciona» para cada celda: a dónde queda el lugar ('D' = el clon que corre, 'K' = el
// clon del viejo, 'LR' = la carpeta real del viejo, 'same' = como estaba) y qué le pasa al viejo ('gone' | 'same').
// El viejo ya no se mantiene: un enlace que lleva al lugar se retira (en estas casas no hay nada registrado
// con él), y uno colgado, a algo que no es un clon o a otro clon queda como estaba
function expected(p, v, variant) {
  if (p === 'X' || p === 'A') return { place: 'same', legacy: 'same', accion: 'real-folder' };
  if (p === 'F' || p === 'C' || p === 'N') {
    if (v === 'R') return { place: 'LR', legacy: 'same' };
    if (v === 'E') return { place: 'K', legacy: 'gone' };   // el lugar nace hacia el clon del viejo, y el viejo se retira
    return { place: 'D', legacy: 'same' };
  }
  // el lugar ya resuelve a un clon (E → P, o R)
  if (v === 'R') return p === 'E' && variant === 'placeAtLegacy' ? { place: 'same', legacy: 'same' } : { place: 'same', legacy: 'same', accion: 'conflict' };
  if (v !== 'E') return { place: 'same', legacy: 'same' };
  if (variant === 'other') return { place: 'same', legacy: 'same', accion: 'conflict' };
  return { place: 'same', legacy: 'gone' };   // al lugar, o directo al mismo clon: se retira
}
function cells() {
  const out = [];
  for (const p of KINDS) for (const v of KINDS) {
    // la variante por defecto de cada celda; las que la matriz parte en casos, con sus variantes
    if ((p === 'E' || p === 'R') && v === 'E') { for (const variant of ['sameAsPlace', 'atPlace', 'other']) out.push({ p, v, variant }); continue; }
    if (p === 'E' && v === 'R') { for (const variant of ['placeAtLegacy', 'apart']) out.push({ p, v, variant }); continue; }
    out.push({ p, v, variant: null });
  }
  return out;
}
test('T6 Birth_Matrix49Cells_PlaceFirst_RealCloneUntouched_CycleResolved_Idempotent', () => {
  const all = cells();
  assert.strictEqual(new Set(all.map((c) => `${c.p}${c.v}`)).size, 49, 'las 49 celdas');
  const running = clone('corre');
  for (const c of all) {
    const h = home(`m-${c.p}${c.v}${c.variant ? `-${c.variant}` : ''}`);
    const ctx = { P: clone('P'), K: clone('K'), K2: clone('K2'), notClone: dir('no-clones', `n-${++seq}`), placeTarget: () => (c.p === 'R' ? placeOf(h) : ctx.P) };
    if (c.p === 'E' && c.v === 'R' && c.variant === 'placeAtLegacy') { build(h, 'legacy', 'R', ctx); link(legacyOf(h), placeOf(h)); }
    else { build(h, 'place', c.p, ctx); build(h, 'legacy', c.v, ctx, c.variant); }
    const label = `celda ${c.p}×${c.v}${c.variant ? ` (${c.variant})` : ''}`;
    const placeBefore = real(placeOf(h)); const legacyDirectBefore = direct(legacyOf(h)); const legacyRealBefore = real(legacyOf(h));
    const { result: r, order } = observeWrites(() => CP.ensurePlace({ clon: running, home: h }));
    const exp = expected(c.p, c.v, c.variant);
    if (exp.accion) assert.strictEqual(r.accion, exp.accion, `${label}: acción ${r.accion} (${r.mensaje})`);
    // el lugar
    const want = { D: running, K: ctx.K, LR: legacyRealBefore, same: placeBefore }[exp.place];
    if (c.p === 'X' || c.p === 'A') assert.ok(c.p === 'X' ? isRealDir(placeOf(h)) : fs.lstatSync(placeOf(h)).isFile(), `${label}: el lugar se tocó`);
    else assert.strictEqual(real(placeOf(h)), want, `${label}: el lugar quedó en ${real(placeOf(h))}, se esperaba ${want} (${r.mensaje})`);
    // el viejo
    if (exp.legacy === 'gone') assert.ok(!exists(legacyOf(h)), `${label}: el viejo no se retiró (${direct(legacyOf(h))}; ${r.mensaje})`);
    else if (c.v === 'F') assert.ok(!exists(legacyOf(h)), `${label}: el viejo apareció`);
    else if (isLink(legacyOf(h))) assert.strictEqual(direct(legacyOf(h)), legacyDirectBefore, `${label}: el viejo se re-apuntó`);
    // una carpeta real que es un clon, en cualquiera de los dos nombres, intacta
    for (const n of [placeOf(h), legacyOf(h)]) if (fs.existsSync(path.join(n, 'testigo.txt')) && !isLink(n)) assert.ok(isRealDir(n), `${label}: la carpeta real ${n} se tocó`);
    // el lugar antes que el viejo
    const iP = order.indexOf(placeOf(h)); const iV = order.indexOf(legacyOf(h));
    if (iP >= 0 && iV >= 0) assert.ok(iP < iV, `${label}: el viejo se escribió antes que el lugar`);
    // la segunda corrida no escribe
    const again = observeWrites(() => CP.ensurePlace({ clon: running, home: h }));
    assert.deepStrictEqual(again.order, [], `${label}: la segunda ejecución escribió (${again.result.mensaje})`);
  }
  // el ciclo: el viejo apunta al lugar y el lugar al viejo (los dos colgados) → el lugar a D; el viejo, que ahora lleva
  // al lugar, se retira en la misma corrida
  const h = home('ciclo');
  link(legacyOf(h), placeOf(h)); link(placeOf(h), legacyOf(h));
  CP.ensurePlace({ clon: running, home: h });
  assert.strictEqual(real(placeOf(h)), running, 'el ciclo: el lugar hacia D');
  assert.ok(!exists(legacyOf(h)), 'el ciclo: el viejo no se retiró');
  // una máquina que ya tenía el viejo (directo al clon): el lugar nace hacia ese clon y el viejo se retira, sin anotarlo
  // como nacido por la regla de máquina nueva
  const had = home('ya-tenia'); link(running, legacyOf(had)); CP.ensurePlace({ clon: running, home: had });
  assert.ok(isLink(placeOf(had)) && real(placeOf(had)) === running && !exists(legacyOf(had)), 'una máquina que ya tenía el viejo: el lugar al clon y el viejo retirado');
  assert.ok(!fs.existsSync(path.join(had, '.claude', '.tycon-pipeline', 'legacy-place-born.json')), 'una máquina que ya tenía el viejo quedó anotada');
});

// ── T41 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Una máquina que no tenía el nombre viejo no lo recibe (las celdas V→L* son «—»): los
// textos nombran el lugar, y una máquina nueva queda con un solo nombre. Por la API y por la línea de comandos que
// llama el instalador; la segunda corrida no escribe.
test('T41 FreshMachine_NoLegacyAfterTandaC_OnboardingAgain', () => {
  assert.strictEqual(CP.LEGACY_FOR_NEW_MACHINES, false, 'la llave de máquina nueva sigue prendida después de la tanda C');
  const running = clone('corre-c');
  const fresh = home('nueva-c'); CP.ensurePlace({ clon: running, home: fresh });
  assert.ok(isLink(placeOf(fresh)) && real(placeOf(fresh)) === running, 'una máquina nueva: el lugar hacia el clon');
  assert.ok(!exists(legacyOf(fresh)), 'una máquina nueva recibió el nombre viejo');
  assert.ok(!fs.existsSync(path.join(fresh, '.claude', '.tycon-pipeline', 'legacy-place-born.json')), 'se anotó un viejo que no nació');
  const again = observeWrites(() => CP.ensurePlace({ clon: running, home: fresh }));
  assert.deepStrictEqual(again.order, [], 'la segunda ejecución escribió');
  // por la línea de comandos, como la llama el instalador
  const fresh2 = home('nueva-c-cli');
  const r = cli(['--ensure-link', '--clone', running, '--home', fresh2]);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.ok(isLink(placeOf(fresh2)) && !exists(legacyOf(fresh2)), `por la línea de comandos: ${r.stdout}`);
  assert.ok(!r.stdout.includes(legacyOf(fresh2)), `el mensaje nombra el viejo en una máquina que no lo tiene: ${r.stdout}`);
});

// ── T42 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Una máquina que recibe la versión con el retiro semanas después, desde cualquiera de las formas en que pudo quedar,
// retira el viejo en esa misma corrida, sin depender de un orden: sin mudar o mudada, con o sin el lugar, con el viejo
// al lugar o directo al clon, y con la carpeta del estado de siempre o la nueva. Los permisos con el nombre viejo pasan al
// lugar en el mismo paso, queda anotado y la corrida siguiente no escribe. Con un hook registrado por el viejo, en
// cualquiera de esas formas, el viejo queda.
test('T42 LateMachine_RetiresLegacyWhateverItsShape_NoOrderDependency', () => {
  const moved = (h, K) => {
    const own = path.join(h, '.tycon', 'harness');
    fs.mkdirSync(path.dirname(own), { recursive: true });
    link(K, own); link(own, placeOf(h)); link(own, legacyOf(h));
    fs.mkdirSync(path.join(h, '.tycon', 'state'), { recursive: true });
    link(path.join(h, '.tycon', 'state'), PLACE_STATE_OF(h));
  };
  const shapes = [
    { name: 'sin-mudar-sin-lugar', build: (h, K) => { link(K, legacyOf(h)); } },
    { name: 'sin-mudar-viejo-al-lugar', build: (h, K) => { link(K, placeOf(h)); link(placeOf(h), legacyOf(h)); } },
    { name: 'sin-mudar-viejo-al-clon', build: (h, K) => { link(K, placeOf(h)); link(K, legacyOf(h)); } },
    { name: 'mudada', build: moved },
  ];
  const old = PLACE.LEGACY_PLACE_NAME; const neu = PLACE.PLACE_NAME;
  const settingsOf = (h) => path.join(h, '.claude', 'settings.json');
  const write = (h, extra = {}) => fs.writeFileSync(settingsOf(h), JSON.stringify({ permissions: { allow: [`Bash(node ~/.claude/${old}/scripts/x.js)`], additionalDirectories: [`~/.claude/${old}`] }, ...extra }, null, 2) + '\n');
  for (const shape of shapes) {
    for (const withHook of [false, true]) {
      const K = clone(`tarde-${shape.name}`); const h = home(`tarde-${shape.name}${withHook ? '-hook' : ''}`);
      shape.build(h, K);
      write(h, withHook ? { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `node "$HOME/.claude/${old}/scripts/hooks/x.js"` }] }] } } : {});
      const before = fs.readFileSync(settingsOf(h), 'utf8');
      const label = `${shape.name}${withHook ? ' con un hook por el viejo' : ''}`;
      const r = CP.ensurePlace({ clon: K, home: h });
      assert.ok(real(placeOf(h)) === K, `${label}: el lugar no lleva al clon (${r.mensaje})`);
      if (withHook) {
        assert.ok(isLink(legacyOf(h)), `${label}: el viejo se retiró con un hook registrado`);
        assert.strictEqual(fs.readFileSync(settingsOf(h), 'utf8'), before, `${label}: settings.json cambió`);
        continue;
      }
      assert.ok(!exists(legacyOf(h)), `${label}: el viejo no se retiró (${r.mensaje})`);
      const s = JSON.parse(fs.readFileSync(settingsOf(h), 'utf8'));
      assert.deepStrictEqual(s.permissions.allow, [`Bash(node ~/.claude/${neu}/scripts/x.js)`], `${label}: el permiso`);
      assert.deepStrictEqual(s.permissions.additionalDirectories, [`~/.claude/${neu}`], `${label}: la carpeta adicional`);
      assert.ok(fs.existsSync(path.join(PLACE_STATE_OF(h), 'legacy-place-retired.json')), `${label}: el retiro no quedó anotado`);
      assert.ok(fs.existsSync(path.join(K, 'testigo.txt')), `${label}: el clon se tocó`);
      const again = observeWrites(() => CP.ensurePlace({ clon: K, home: h }));
      assert.deepStrictEqual(again.order, [], `${label}: la corrida siguiente escribió (${again.result.mensaje})`);
    }
  }
  // un settings.json que es un enlace (a un repo de configuración) sigue siendo un enlace, y un permiso anidado también
  // deja de nombrar el viejo
  const K = clone('tarde-enlace'); const h = home('tarde-settings-enlace'); link(K, legacyOf(h));
  const cfg = dir('config-repo', `c-${++seq}`); const realSettings = path.join(cfg, 'settings.json');
  fs.writeFileSync(realSettings, JSON.stringify({ permissions: { allow: [`Read(~/.claude/${old}/**)`], extra: { deep: [`~/.claude/${old}/x`] } } }, null, 2) + '\n');
  linkFile(realSettings, settingsOf(h));
  CP.ensurePlace({ clon: K, home: h });
  assert.ok(!exists(legacyOf(h)), 'con settings.json enlazado, el viejo no se retiró');
  assert.ok(isLink(settingsOf(h)), 'settings.json dejó de ser un enlace');
  const s = JSON.parse(fs.readFileSync(realSettings, 'utf8'));
  assert.deepStrictEqual([s.permissions.allow, s.permissions.extra.deep], [[`Read(~/.claude/${neu}/**)`], [`~/.claude/${neu}/x`]], 'los permisos del settings.json enlazado');
});

// ── T43 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Lo que no se retira aunque el viejo sea un enlace al lugar con sólo permisos: (1) cuando quien llama corre POR el nombre
// viejo (el instalador lanzado por ~/.claude/<viejo>/scripts/… se quedaría sin su carpeta a mitad de camino): se retira
// en la corrida siguiente, por otro camino; (2) mientras el lugar llegue al clon pasando por el viejo (quedaría colgado):
// la regla re-apunta antes el lugar a lo que el viejo lleva, y un --link pedido por el viejo hace lo mismo; (3) con
// `keepLegacy` (la mudanza), que lo deja para el arranque siguiente.
test('T43 Retirement_NotThroughItself_NotUnderThePlace_KeepLegacyForTheMove', () => {
  const perm = (h) => fs.writeFileSync(path.join(h, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: [`Read(~/.claude/${PLACE.LEGACY_PLACE_NAME}/**)`] } }, null, 2) + '\n');
  // (1) por el nombre viejo, con --clone y con --link
  for (const how of ['clone', 'link']) {
    const K = clone(`via-${how}`); const h = home(`via-viejo-${how}`); link(K, placeOf(h)); link(placeOf(h), legacyOf(h)); perm(h);
    const r = CP.ensurePlace(how === 'clone' ? { clon: legacyOf(h), home: h } : { clon: K, home: h, forzar: legacyOf(h) });
    assert.ok(isLink(legacyOf(h)) && real(legacyOf(h)) === K, `(1 ${how}) se retiró el nombre por el que corre quien llama (${r.mensaje})`);
    assert.ok(real(placeOf(h)) === K, `(1 ${how}) el lugar se movió`);
    CP.ensurePlace({ clon: K, home: h });
    assert.ok(!exists(legacyOf(h)), `(1 ${how}) por otro camino, la corrida siguiente no lo retiró`);
  }
  // (2) el lugar pasa por el viejo
  const K2 = clone('por-el-viejo'); const h2 = home('lugar-por-el-viejo'); link(K2, legacyOf(h2)); link(legacyOf(h2), placeOf(h2)); perm(h2);
  const r2 = CP.ensurePlace({ clon: K2, home: h2 });
  assert.ok(real(placeOf(h2)) === K2 && !PLACE.samePath(direct(placeOf(h2)), legacyOf(h2)), `(2) el lugar quedó colgado o sigue pasando por el viejo (${direct(placeOf(h2))}; ${r2.mensaje})`);
  assert.ok(!exists(legacyOf(h2)), `(2) con el lugar re-apuntado, el viejo no se retiró (${r2.mensaje})`);
  // …y un --link pedido por el viejo, en una máquina sin el lugar: el lugar va al clon, no al nombre viejo
  const K3 = clone('link-viejo'); const h3 = home('link-por-el-viejo'); link(K3, legacyOf(h3)); perm(h3);
  const r3 = CP.ensurePlace({ clon: K3, home: h3, forzar: legacyOf(h3) });
  assert.ok(real(placeOf(h3)) === K3 && !PLACE.samePath(direct(placeOf(h3)), legacyOf(h3)), `(2) --link por el viejo dejó el lugar apuntando al viejo (${direct(placeOf(h3))}; ${r3.mensaje})`);
  CP.ensurePlace({ clon: K3, home: h3 });
  assert.ok(real(placeOf(h3)) === K3 && !exists(legacyOf(h3)), '(2) después del --link por el viejo, el viejo no se retiró o el lugar quedó colgado');
  // (3) keepLegacy, por la API y por la línea de comandos
  const K4 = clone('mudanza'); const h4 = home('mudanza-keep'); link(K4, placeOf(h4)); link(placeOf(h4), legacyOf(h4)); perm(h4);
  CP.ensurePlace({ clon: K4, home: h4, forzar: K4, keepLegacy: true });
  assert.ok(isLink(legacyOf(h4)), '(3) keepLegacy: el viejo se retiró');
  const c = cli(['--ensure-link', '--clone', K4, '--home', h4, '--link', K4, '--keep-legacy']);
  assert.strictEqual(c.status, 0); assert.ok(isLink(legacyOf(h4)), `(3) --keep-legacy: el viejo se retiró (${c.stdout})`);
  CP.ensurePlace({ clon: K4, home: h4 });
  assert.ok(!exists(legacyOf(h4)), '(3) sin keepLegacy, la corrida siguiente no lo retiró');
  // (4) con una mudanza a medias (su diario en la casa propia) no se retira, lo pida quien lo pida
  const K5 = clone('diario'); const h5 = home('mudanza-a-medias'); link(K5, placeOf(h5)); link(placeOf(h5), legacyOf(h5)); perm(h5);
  const journal = path.join(h5, '.tycon', 'migrate.json'); fs.mkdirSync(path.dirname(journal), { recursive: true }); fs.writeFileSync(journal, '{ "stage": "links" }\n');
  CP.ensurePlace({ clon: K5, home: h5 });
  assert.ok(isLink(legacyOf(h5)), '(4) con la mudanza a medias, el viejo se retiró');
  fs.unlinkSync(journal); CP.ensurePlace({ clon: K5, home: h5 });
  assert.ok(!exists(legacyOf(h5)), '(4) terminada la mudanza, el viejo no se retiró');
  // (5) por el viejo escrito con otras mayúsculas, en un disco que no las distingue
  const K6 = clone('mayusculas'); const h6 = home('via-mayusculas'); link(K6, placeOf(h6)); link(placeOf(h6), legacyOf(h6)); perm(h6);
  const upper = path.join(path.dirname(legacyOf(h6)), PLACE.LEGACY_PLACE_NAME.toUpperCase());
  if (exists(upper)) {
    CP.ensurePlace({ clon: upper, home: h6 });
    assert.ok(isLink(legacyOf(h6)), '(5) por el viejo con otras mayúsculas, se retiró el nombre por el que corre');
  } else console.log('⏭ T43 (5): NO MEDIDO — este disco distingue mayúsculas');
  // (6) --link por el viejo en una máquina mudada sin el lugar: el lugar va a ~/.tycon/harness (el nombre estable), no a
  // la carpeta a la que lleva
  const K7 = clone('mudada-link'); const h7 = home('mudada-link-viejo'); const own = path.join(h7, '.tycon', 'harness');
  fs.mkdirSync(path.dirname(own), { recursive: true }); link(K7, own); link(own, legacyOf(h7)); perm(h7);
  CP.ensurePlace({ clon: K7, home: h7, forzar: legacyOf(h7) });
  assert.ok(PLACE.samePath(direct(placeOf(h7)), own), `(6) el lugar no apunta a ~/.tycon/harness: ${direct(placeOf(h7))}`);
  // (7) un retiro de permisos que falla al escribir no deja respaldos: el archivo queda como estaba y el viejo, también.
  // settings.json enlazado a una carpeta de sólo lectura: el respaldo se crea al lado del enlace y la escritura falla
  if (!IS_WIN && typeof process.getuid === 'function' && process.getuid() !== 0) {
    const K8 = clone('falla'); const h8 = home('permisos-que-fallan'); link(K8, placeOf(h8)); link(placeOf(h8), legacyOf(h8));
    const ro = dir('config-ro', `r-${++seq}`); const roSettings = path.join(ro, 'settings.json');
    const text8 = JSON.stringify({ permissions: { allow: [`Read(~/.claude/${PLACE.LEGACY_PLACE_NAME}/**)`] } }, null, 2) + '\n';
    fs.writeFileSync(roSettings, text8); linkFile(roSettings, path.join(h8, '.claude', 'settings.json'));
    fs.chmodSync(ro, 0o555);
    let r8; try { r8 = CP.ensurePlace({ clon: K8, home: h8 }); } finally { fs.chmodSync(ro, 0o755); }
    assert.match(r8.mensaje, /no pude sacar los permisos/, `(7) la escritura no falló donde se esperaba: ${r8.mensaje}`);
    assert.ok(isLink(legacyOf(h8)), `(7) con los permisos sin poder escribirse, el viejo se retiró (${r8.mensaje})`);
    assert.strictEqual(fs.readFileSync(roSettings, 'utf8'), text8, '(7) settings.json cambió');
    assert.deepStrictEqual([...fs.readdirSync(path.join(h8, '.claude')), ...fs.readdirSync(ro)].filter((n) => /bak-retire|tmp-retire/.test(n)), [], '(7) quedó un respaldo o un temporal');
  } else console.log('⏭ T43 (7): NO MEDIDO — Windows o root: no hay permiso que negar así');
});

// ── T44 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Los otros dos lugares viejos de una máquina mudada: la carpeta del estado de siempre y la
// configuración vieja. La regla los retira sólo si son un enlace a su lugar nuevo y lo registrado son permisos; la carpeta
// del estado, además, con la línea de arranque ya reescrita; la configuración, con el freno de producción leyendo la
// nueva. `--check` no escribe. La vuelta atrás que devuelve la línea vieja repone el enlace, y la regla lo vuelve a
// retirar con la línea nueva. En Windows la carpeta es una unión, como en la máquina de verdad.
test('T44 OldPlaces_RetiredOnlyWhenNothingUsesThem_RestoredByRollback @story-8.24 @ac-5 @ac-7', () => {
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const SL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'startup-line.js'));
  const sys = dir('sistema', `s-${++seq}`);
  const prevRoot = process.env.TYCON_PROD_ROOT;
  process.env.TYCON_PROD_ROOT = sys;
  try {
    const settingsOf = (h) => path.join(h, '.claude', 'settings.json');
    const moved = (name, { line = 'new', perm = true } = {}) => {
      const h = home(name);
      const st = path.join(h, '.tycon', 'state'); fs.mkdirSync(st, { recursive: true });
      fs.writeFileSync(path.join(h, '.tycon', 'config.json'), '{ "install": { "profile": "full" } }\n');
      link(st, TH.legacyStateDir(h));
      const cmd = SL.lineFor(line === 'new' ? st : TH.legacyStateDir(h), h, process.platform).command;
      const s = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: cmd }] }] } };
      if (perm) s.permissions = { allow: ['Bash(node ~/.claude/.tycon-pipeline/scripts/x.js)'] };
      fs.writeFileSync(settingsOf(h), JSON.stringify(s, null, 2) + '\n');
      return h;
    };
    const plan = (h) => Object.fromEntries(CP.oldPlacesPlan({ home: h, systemRoot: sys }).map((x) => [x.id, x]));
    // (a) la línea nueva y un permiso: --check no escribe; la regla retira y pasa el permiso
    const h = moved('viejos-limpia');
    const before = homeHash(h);
    const chk = CP.retireOldPlaces({ home: h, check: true });
    assert.strictEqual(homeHash(h), before, '(a) --check escribió');
    assert.deepStrictEqual(chk.planned.map((x) => [x.id, x.action]), [['.tycon-pipeline', 'remove']], `(a) el plan: ${JSON.stringify(chk)}`);
    const r = CP.retireOldPlaces({ home: h });
    assert.ok(!exists(TH.legacyStateDir(h)), `(a) la carpeta vieja no se retiró: ${r.lines.join(' · ')}`);
    assert.ok(fs.existsSync(path.join(h, '.tycon', 'state')), '(a) el estado nuevo se tocó');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(settingsOf(h), 'utf8')).permissions.allow, ['Bash(node ~/.tycon/state/scripts/x.js)'], '(a) el permiso');
    assert.ok(CP.readOldPlacesNote(h)['.tycon-pipeline'], '(a) el retiro no quedó anotado');
    assert.deepStrictEqual(CP.retireOldPlaces({ home: h }).lines, [], '(a) la segunda corrida dijo algo');
    // (b) la vuelta atrás devuelve la línea vieja: se repone el enlace y se borra la nota; con la línea nueva, se vuelve a retirar
    const s = JSON.parse(fs.readFileSync(settingsOf(h), 'utf8'));
    s.hooks.SessionStart[0].hooks[0].command = SL.lineFor(TH.legacyStateDir(h), h, process.platform).command;
    fs.writeFileSync(settingsOf(h), JSON.stringify(s, null, 2) + '\n');
    const back = CP.restoreOldPlaces({ home: h });
    assert.ok(isLink(TH.legacyStateDir(h)) && real(TH.legacyStateDir(h)) === real(path.join(h, '.tycon', 'state')), `(b) no se repuso: ${back.join(' · ')}`);
    assert.ok(!CP.readOldPlacesNote(h)['.tycon-pipeline'], '(b) la nota sigue');
    assert.strictEqual(plan(h)['.tycon-pipeline'].keep, 'line', '(b) con la línea vieja, la regla lo retiraría');
    s.hooks.SessionStart[0].hooks[0].command = SL.lineFor(path.join(h, '.tycon', 'state'), h, process.platform).command;
    fs.writeFileSync(settingsOf(h), JSON.stringify(s, null, 2) + '\n');
    CP.retireOldPlaces({ home: h });
    assert.ok(!exists(TH.legacyStateDir(h)), '(b) con la línea nueva otra vez, no se volvió a retirar');
    assert.deepStrictEqual(CP.restoreOldPlaces({ home: h }), [], '(b) sin uso, la vuelta atrás repuso algo');
    // (c2) colgado, carpeta real y archivo real en una casa mudada: quedan, cada uno con su motivo (lo que dice doctor)
    const h6 = moved('viejos-colgado'); fs.unlinkSync(TH.legacyStateDir(h6)); link(path.join(h6, 'no-existe'), TH.legacyStateDir(h6));
    const h7 = moved('viejos-carpeta'); fs.unlinkSync(TH.legacyStateDir(h7)); fs.mkdirSync(TH.legacyStateDir(h7)); fs.writeFileSync(path.join(TH.legacyStateDir(h7), 'mio.txt'), 'mío\n');
    const h8 = moved('viejos-archivo'); fs.writeFileSync(TH.legacyConfigFile(h8), '{ "propio": true }\n');
    for (const [hh, id, kind] of [[h6, '.tycon-pipeline', 'dangling'], [h7, '.tycon-pipeline', 'folder'], [h8, 'tycon.json', 'file']]) {
      assert.strictEqual(plan(hh)[id].keep, kind, `(c2) ${id} ${kind}: el plan dijo ${plan(hh)[id].keep}`);
      CP.retireOldPlaces({ home: hh, systemRoot: sys });
    }
    assert.ok(isLink(TH.legacyStateDir(h6)), '(c2) el enlace colgado se tocó');
    assert.strictEqual(fs.readFileSync(path.join(TH.legacyStateDir(h7), 'mio.txt'), 'utf8'), 'mío\n', '(c2) la carpeta real se tocó');
    assert.strictEqual(fs.readFileSync(TH.legacyConfigFile(h8), 'utf8'), '{ "propio": true }\n', '(c2) el archivo real se tocó');
    // (c) la línea vieja: queda; sin mudar: nada que decir; un enlace a otro lado: queda
    const h2 = moved('viejos-linea-vieja', { line: 'old' });
    CP.retireOldPlaces({ home: h2 });
    assert.ok(isLink(TH.legacyStateDir(h2)), '(c) con la línea vieja se retiró');
    const h3 = home('viejos-sin-mudar'); fs.mkdirSync(TH.legacyStateDir(h3), { recursive: true });
    assert.ok(CP.oldPlacesPlan({ home: h3 }).every((x) => !x.own && !x.retire && !x.keep), '(c) una casa sin mudar dice algo');
    const h4 = moved('viejos-otro-lado'); fs.unlinkSync(TH.legacyStateDir(h4)); link(dir('otro-estado', `o-${++seq}`), TH.legacyStateDir(h4));
    CP.retireOldPlaces({ home: h4 });
    assert.strictEqual(plan(h4)['.tycon-pipeline'].keep, 'elsewhere', '(c) un enlace a otro lado');
    assert.ok(isLink(TH.legacyStateDir(h4)), '(c) un enlace a otro lado se retiró');
    // (d) la configuración vieja, como enlace (en Windows sólo si el sistema deja crear un enlace a un archivo)
    const h5 = moved('viejos-config', { perm: false });
    try { fs.symlinkSync(path.join(h5, '.tycon', 'config.json'), TH.legacyConfigFile(h5), 'file'); } catch (e) {
      console.log(`⏭ T44 (d): NO MEDIDO — no se pudo crear un enlace a un archivo (${e.code}) — se mide en Mac y Linux (CI del pedido, la validación de Ubuntu y macOS)`); return;
    }
    const opt = path.join(sys, 'opt', 'tycon'); fs.mkdirSync(path.join(opt, 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(opt, 'hooks', 'prod-access-guard.js'), '// freno de juguete\n');
    fs.writeFileSync(path.join(opt, 'places.json'), JSON.stringify({ config_file: TH.legacyConfigFile(h5) }) + '\n');
    assert.strictEqual(plan(h5)['tycon.json'].keep, 'guard', '(d) un freno que lee la vieja');
    fs.writeFileSync(path.join(opt, 'places.json'), '{ esto no es json\n');
    assert.strictEqual(plan(h5)['tycon.json'].keep, 'guard', '(d) un places.json ilegible');
    fs.writeFileSync(path.join(opt, 'places.json'), JSON.stringify({ config_file: path.join(h5, '.tycon', 'config.json') }) + '\n');
    CP.retireOldPlaces({ home: h5, systemRoot: sys });
    assert.ok(!exists(TH.legacyConfigFile(h5)), '(d) con el freno leyendo la nueva, no se retiró');
    assert.ok(fs.existsSync(path.join(h5, '.tycon', 'config.json')), '(d) la configuración nueva se tocó');
  } finally {
    if (prevRoot === undefined) delete process.env.TYCON_PROD_ROOT; else process.env.TYCON_PROD_ROOT = prevRoot;
  }
});

// ── T44b ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Lo que deja los dos lugares viejos aunque parezcan libres: (1) una mudanza a medias (su diario) o `--keep-legacy`;
// (2) un freno instalado en la raíz del sistema, aunque TYCON_PROD_ROOT apunte a una raíz vacía (la variable vale sólo
// donde no hay freno, como en el propio freno), y una carpeta del freno que no se puede mirar; (3) un permiso que el
// retiro no puede reescribir (con TYCON_HOME fuera de la casa, `~/` no llega al estado nuevo). Y (4) dos retiros en el
// mismo proceso dejan cada uno su respaldo, sin pisarse: el primero guarda el settings.json original.
test('T44b OldPlaces_KeptDuringMove_RealGuardWinsOverTestRoot_UnrewritablePermission_TwoBackups @story-8.24 @ac-5 @ac-7', () => {
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const SL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'startup-line.js'));
  const sys = dir('sistema', `s-${++seq}`);
  const prevRoot = process.env.TYCON_PROD_ROOT;
  process.env.TYCON_PROD_ROOT = sys;
  const settingsOf = (h) => path.join(h, '.claude', 'settings.json');
  const moved = (name, allow = ['Bash(node ~/.claude/.tycon-pipeline/scripts/x.js)']) => {
    const h = home(name);
    const st = path.join(h, '.tycon', 'state'); fs.mkdirSync(st, { recursive: true });
    fs.writeFileSync(path.join(h, '.tycon', 'config.json'), '{ "install": { "profile": "full" } }\n');
    link(st, TH.legacyStateDir(h));
    const cmd = SL.lineFor(st, h, process.platform).command;
    fs.writeFileSync(settingsOf(h), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: cmd }] }] }, permissions: { allow } }, null, 2) + '\n');
    return h;
  };
  try {
    // (1) la mudanza a medias y --keep-legacy
    const h1 = moved('viejos-mudanza');
    const journal = path.join(h1, '.tycon', 'migrate.json'); fs.writeFileSync(journal, '{ "stage": "links" }\n');
    CP.retireOldPlaces({ home: h1 });
    assert.ok(isLink(TH.legacyStateDir(h1)), '(1) con la mudanza a medias, se retiró');
    fs.unlinkSync(journal);
    CP.retireOldPlaces({ home: h1, keepLegacy: true });
    assert.ok(isLink(TH.legacyStateDir(h1)), '(1) con keepLegacy, se retiró');
    const c1 = cli(['--ensure-link', '--clone', clone('mudanza-cli'), '--home', h1, '--keep-legacy']);
    assert.strictEqual(c1.status, 0);
    assert.ok(isLink(TH.legacyStateDir(h1)), `(1) con --keep-legacy, se retiró (${c1.stdout})`);
    CP.retireOldPlaces({ home: h1 });
    assert.ok(!exists(TH.legacyStateDir(h1)), '(1) sin mudanza ni keepLegacy, no se retiró');
    // (2) el freno instalado en la raíz del sistema gana sobre TYCON_PROD_ROOT
    const h2 = moved('viejos-freno-real', []);
    try { fs.symlinkSync(path.join(h2, '.tycon', 'config.json'), TH.legacyConfigFile(h2), 'file'); } catch (e) {
      console.log(`⏭ T44b (2): NO MEDIDO — no se pudo crear un enlace a un archivo (${e.code}) — se mide en Mac y Linux (CI del pedido, la validación de Ubuntu y macOS)`);
    }
    if (isLink(TH.legacyConfigFile(h2))) {
      const realSys = dir('sistema-real', `r-${++seq}`);
      const opt = path.join(realSys, 'opt', 'tycon'); fs.mkdirSync(path.join(opt, 'hooks'), { recursive: true });
      fs.writeFileSync(path.join(opt, 'hooks', 'prod-access-guard.js'), '// freno de antes\n');
      const g = CP.guardReadsNewConfig({ home: h2, env: { TYCON_PROD_ROOT: sys }, systemRoot: realSys });
      assert.deepStrictEqual([g.ok, g.guard], [false, true], `(2) con un freno en la raíz del sistema, TYCON_PROD_ROOT lo tapó: ${JSON.stringify(g)}`);
      CP.retireOldPlaces({ home: h2, systemRoot: realSys });
      assert.ok(isLink(TH.legacyConfigFile(h2)), '(2) con el freno de antes en la raíz del sistema, la configuración vieja se retiró');
      // una carpeta del freno que no se puede mirar no es «sin freno»
      if (!IS_WIN && typeof process.getuid === 'function' && process.getuid() !== 0) {
        const lockedSys = dir('sistema-cerrado', `c-${++seq}`);
        fs.mkdirSync(path.join(lockedSys, 'opt', 'tycon'), { recursive: true });
        fs.chmodSync(path.join(lockedSys, 'opt', 'tycon'), 0o000);
        let g2; try { g2 = CP.guardReadsNewConfig({ home: h2, env: {}, systemRoot: lockedSys }); } finally { fs.chmodSync(path.join(lockedSys, 'opt', 'tycon'), 0o755); }
        assert.strictEqual(g2.ok, false, `(2) una carpeta del freno sin permiso se tomó por «sin freno»: ${JSON.stringify(g2)}`);
      } else console.log('⏭ T44b (2 cerrada): NO MEDIDO — Windows o root: no hay permiso que negar así — se mide en Mac y Linux (CI del pedido, la validación de Ubuntu y macOS)');
    }
    // (3) un permiso que el retiro no puede reescribir: el enlace queda (con TYCON_HOME fuera de la casa)
    const h3 = home('viejos-tycon-home-afuera');
    const afuera = dir('otra-casa', `t-${++seq}`); fs.mkdirSync(path.join(afuera, 'state'), { recursive: true });
    fs.writeFileSync(path.join(afuera, 'config.json'), '{}\n');
    link(path.join(afuera, 'state'), TH.legacyStateDir(h3));
    const cmd3 = SL.lineFor(path.join(afuera, 'state'), h3, process.platform).command;
    fs.writeFileSync(settingsOf(h3), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: cmd3 }] }] }, permissions: { allow: ['Read(~/.claude/.tycon-pipeline/**)'] } }, null, 2) + '\n');
    const c3 = cli(['--ensure-link', '--clone', clone('tycon-home-afuera')], { HOME: h3, USERPROFILE: h3, TYCON_HOME: afuera, TYCON_PROD_ROOT: sys });
    const allow3 = JSON.parse(fs.readFileSync(settingsOf(h3), 'utf8')).permissions.allow;
    assert.ok(isLink(TH.legacyStateDir(h3)), `(3) se retiró con un permiso que no se pudo pasar al estado nuevo: ${JSON.stringify(allow3)} — ${c3.stdout}`);
    assert.ok(allow3.some((x) => x.includes('.tycon-pipeline')), `(3) el permiso cambió aunque el enlace queda: ${JSON.stringify(allow3)}`);
    // (3b) el freno anotó la configuración de la casa de siempre y la persona usa otra (TYCON_HOME): falla cerrado
    const sys3 = dir('sistema-tycon-home', `h-${++seq}`);
    const opt3 = path.join(sys3, 'opt', 'tycon'); fs.mkdirSync(path.join(opt3, 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(opt3, 'hooks', 'prod-access-guard.js'), '// freno de juguete\n');
    fs.writeFileSync(path.join(opt3, 'places.json'), JSON.stringify({ config_file: path.join(h3, '.tycon', 'config.json') }) + '\n');
    const g3 = spawnSync(process.execPath, ['-e', 'const g=require(process.argv[1]).guardReadsNewConfig({ systemRoot: process.argv[2] }); process.stdout.write(JSON.stringify(g));', CP_FILE, sys3],
      { encoding: 'utf8', env: Object.assign({}, process.env, { HOME: h3, USERPROFILE: h3, TYCON_HOME: afuera }) });
    const g3r = JSON.parse(g3.stdout || '{}');
    assert.deepStrictEqual([g3r.ok, g3r.guard], [false, true], `(3b) con TYCON_HOME en otra casa, el freno que lee la de siempre se dio por bueno: ${g3.stdout} ${g3.stderr}`);
    // (3c) TYCON_SETTINGS_PATH apunta a otro settings.json (uno que no existe) y el de Claude Code tiene la línea vieja:
    // no se sabe cuál lee Claude Code, así que el enlace queda
    const h3c = moved('viejos-settings-desviado');
    const s3c = JSON.parse(fs.readFileSync(settingsOf(h3c), 'utf8'));
    s3c.hooks.SessionStart[0].hooks[0].command = SL.lineFor(TH.legacyStateDir(h3c), h3c, process.platform).command;
    fs.writeFileSync(settingsOf(h3c), JSON.stringify(s3c, null, 2) + '\n');
    const prevSettings = process.env.TYCON_SETTINGS_PATH;
    process.env.TYCON_SETTINGS_PATH = path.join(h3c, '.claude', 'otro-settings.json');
    try { CP.retireOldPlaces({ home: h3c, systemRoot: dir('sistema-vacio', `v-${++seq}`) }); } finally {
      if (prevSettings === undefined) delete process.env.TYCON_SETTINGS_PATH; else process.env.TYCON_SETTINGS_PATH = prevSettings;
    }
    assert.ok(isLink(TH.legacyStateDir(h3c)), '(3c) con TYCON_SETTINGS_PATH a otro archivo, se retiró aunque settings.json tiene la línea vieja');
    // (5) sin permiso para mirar la carpeta de Claude Code: no es «no está» (doctor no puede decir «se retiró»)
    if (!IS_WIN && typeof process.getuid === 'function' && process.getuid() !== 0) {
      const h5 = moved('viejos-sin-permiso');
      fs.chmodSync(path.join(h5, '.claude'), 0o000);
      let p5;
      try { p5 = CP.oldPlacesPlan({ home: h5, systemRoot: dir('sistema-vacio', `v-${++seq}`) }).find((x) => x.id === '.tycon-pipeline'); } finally { fs.chmodSync(path.join(h5, '.claude'), 0o755); }
      assert.strictEqual(p5.keep, 'unknown', `(5) sin permiso para mirar, el plan dijo ${JSON.stringify([p5.kind, p5.keep])}`);
    } else console.log('⏭ T44b (5): NO MEDIDO — Windows o root: no hay permiso que negar así — se mide en Mac y Linux (CI del pedido, la validación de Ubuntu y macOS)');
    // (6) una nota del retiro que no se lee: la vuelta atrás repone igual lo que lo restaurado usa (falla cerrado)
    const h6 = moved('viejos-nota-ilegible');
    CP.retireOldPlaces({ home: h6, systemRoot: dir('sistema-vacio', `v-${++seq}`) });
    assert.ok(!exists(TH.legacyStateDir(h6)), '(6) precondición: no se retiró');
    fs.writeFileSync(path.join(h6, '.tycon', 'state', CP.OLD_PLACES_NOTE), '{ esto no es json\n');
    const s6 = JSON.parse(fs.readFileSync(settingsOf(h6), 'utf8'));
    s6.hooks.SessionStart[0].hooks[0].command = SL.lineFor(TH.legacyStateDir(h6), h6, process.platform).command;
    fs.writeFileSync(settingsOf(h6), JSON.stringify(s6, null, 2) + '\n');
    CP.restoreOldPlaces({ home: h6 });
    assert.ok(isLink(TH.legacyStateDir(h6)), '(6) con la nota ilegible, la vuelta atrás no repuso lo que la línea vieja usa');
    // (7) una carpeta que no se puede listar (la de los LaunchAgents) no es una carpeta vacía: lo que tiene adentro no
    // se miró, así que el enlace queda y el plan dice por qué
    if (!IS_WIN && typeof process.getuid === 'function' && process.getuid() !== 0) {
      const h7 = moved('viejos-carpeta-cerrada');
      const agents7 = path.join(h7, 'Library', 'LaunchAgents'); fs.mkdirSync(agents7, { recursive: true });
      fs.writeFileSync(path.join(agents7, 'propio.plist'), `<plist><string>${TH.legacyStateDir(h7)}/propio.sh</string></plist>\n`);
      const sys7 = dir('sistema-vacio', `v-${++seq}`);
      fs.chmodSync(agents7, 0o000);
      let p7;
      try {
        p7 = CP.oldPlacesPlan({ home: h7, systemRoot: sys7 }).find((x) => x.id === '.tycon-pipeline');
        CP.retireOldPlaces({ home: h7, systemRoot: sys7 });
      } finally { fs.chmodSync(agents7, 0o755); }
      assert.deepStrictEqual([p7.retire, p7.keep], [false, 'use'], `(7) con la carpeta de los LaunchAgents sin permiso, el plan dijo ${JSON.stringify([p7.retire, p7.keep, p7.reason])}`);
      assert.match(String(p7.reason), /LaunchAgents: no se pudo listar la carpeta \(E[A-Z]+\)/, '(7) el motivo no nombra la carpeta que no se pudo listar');
      assert.ok(isLink(TH.legacyStateDir(h7)), '(7) se retiró sin haber mirado los LaunchAgents');
    } else console.log('⏭ T44b (7): NO MEDIDO — Windows o root: no hay permiso que negar así — se mide en Mac y Linux (CI del pedido, la validación de Ubuntu y macOS)');
    // (4) dos retiros en el mismo proceso: dos respaldos, el primero con el settings.json original
    const h4 = moved('viejos-dos-respaldos');
    try { fs.symlinkSync(path.join(h4, '.tycon', 'config.json'), TH.legacyConfigFile(h4), 'file'); } catch (e) {
      console.log(`⏭ T44b (4): NO MEDIDO — no se pudo crear un enlace a un archivo (${e.code}) — se mide en Mac y Linux (CI del pedido, la validación de Ubuntu y macOS)`); return;
    }
    const s4 = JSON.parse(fs.readFileSync(settingsOf(h4), 'utf8'));
    s4.permissions.allow.push('Read(~/.claude/tycon.json)');
    const original = JSON.stringify(s4, null, 2) + '\n';
    fs.writeFileSync(settingsOf(h4), original);
    const r4 = CP.retireOldPlaces({ home: h4, systemRoot: dir('sistema-vacio', `v-${++seq}`) });
    assert.deepStrictEqual(r4.retired.sort(), ['.tycon-pipeline', 'tycon.json'], `(4) no se retiraron los dos: ${r4.lines.join(' · ')}`);
    const baks = fs.readdirSync(path.join(h4, '.claude')).filter((n) => n.startsWith('settings.json.bak-retire-')).sort();
    assert.strictEqual(baks.length, 2, `(4) los respaldos se pisaron: ${baks.join(', ')}`);
    assert.ok(baks.some((b) => fs.readFileSync(path.join(h4, '.claude', b), 'utf8') === original), '(4) ningún respaldo guarda el settings.json original');
  } finally {
    if (prevRoot === undefined) delete process.env.TYCON_PROD_ROOT; else process.env.TYCON_PROD_ROOT = prevRoot;
  }
});

// ── T44c ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// `uninstall` busca la raíz de repos en la configuración que lee el arnés (en una máquina mudada, ~/.tycon/config.json),
// sin pasar por la vieja: con la vieja retirada, no se queda sin raíz.
test('T44c Uninstall_ReposRoot_FromConfigInUse_WithoutOldConfig @story-8.24 @ac-7', () => {
  const U = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'uninstall.js'));
  const h = home('raiz-de-repos');
  fs.mkdirSync(path.join(h, '.tycon', 'state'), { recursive: true });
  const repos = dir('mis-repos', `r-${++seq}`);
  fs.writeFileSync(path.join(h, '.tycon', 'config.json'), JSON.stringify({ paths: { repos } }) + '\n');
  assert.strictEqual(U.reposRoot(h, {}).root, repos, 'con la configuración vieja retirada, no encontró la raíz de repos');
  // el nombre viejo de la clave también vale
  fs.writeFileSync(path.join(h, '.tycon', 'config.json'), JSON.stringify({ rutas: { repos } }) + '\n');
  assert.strictEqual(U.reposRoot(h, {}).root, repos, 'rutas.repos no se leyó');
  // la copia de respaldo también guarda la configuración en uso: con la vieja retirada, no se queda sin copia
  const SN = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'snapshot.js'));
  const listed = SN.files({ home: h, env: {} }).map((f) => (typeof f === 'string' ? f : (f && (f.path || f.file)) || '')).map((f) => path.resolve(f));
  assert.ok(listed.includes(path.resolve(h, '.tycon', 'config.json')), `la copia de respaldo no guarda ~/.tycon/config.json: ${listed.filter((f) => /tycon|config/.test(f)).join(', ')}`);
});

// ── T7 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// ── T46 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Lo que nombra la carpeta del estado de siempre en la configuración de Claude Code (ganchos, permisos, lo demás) y de
// Codex ya no deja el enlace para siempre: el retiro lo pasa primero al estado en uso, con respaldo al lado de cada
// archivo, lo anota y recién ahí saca el enlace. Una ruta con la cola de Windows (barras invertidas) también. Lo que no
// es esa configuración (una línea @ de CLAUDE.md) lo deja, sin reescribir nada a medias. Una máquina sin mudar (la carpeta
// real) no se toca: lo escrito sigue valiendo. En Windows la carpeta es una unión, como en la máquina de verdad.
test('T46 OldStateDir_RewritesClaudeAndCodexLines_ThenRetires_RealFolderUntouched @story-8.24 @ac-5', () => {
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const SL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'startup-line.js'));
  const sys = dir('sistema', `s-${++seq}`);
  const prev = { root: process.env.TYCON_PROD_ROOT, codex: process.env.CODEX_HOME, settings: process.env.TYCON_SETTINGS_PATH, md: process.env.CLAUDE_MD_PATH };
  process.env.TYCON_PROD_ROOT = sys;
  delete process.env.CODEX_HOME; delete process.env.TYCON_SETTINGS_PATH; delete process.env.CLAUDE_MD_PATH;
  try {
    const settingsOf = (h) => path.join(h, '.claude', 'settings.json');
    const codexOf = (h) => path.join(h, '.codex', 'config.toml');
    // los renglones que la nombran: un gancho por la casa con la cola de Windows, uno por `~`, un permiso y Codex
    const lines = (h, base) => {
      const s = {
        hooks: {
          SessionStart: [{ hooks: [{ type: 'command', command: SL.lineFor(path.join(h, '.tycon', 'state'), h, process.platform).command }] }],
          PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `node "${base}\\hooks\\lab-win.js"` }, { type: 'command', command: 'node ~/.claude/.tycon-pipeline/hooks/lab.js' }] }],
        },
        permissions: { allow: ['Bash(node ~/.claude/.tycon-pipeline/scripts/x.js)'] },
      };
      fs.writeFileSync(settingsOf(h), JSON.stringify(s, null, 2) + '\n');
      fs.mkdirSync(path.dirname(codexOf(h)), { recursive: true });
      fs.writeFileSync(codexOf(h), `model = "x"\nnotify = ["node", "${base.replace(/\\/g, '/')}/hooks/lab-codex.js"]\n`);
    };
    const moved = (name) => {
      const h = home(name);
      const st = path.join(h, '.tycon', 'state'); fs.mkdirSync(st, { recursive: true });
      fs.writeFileSync(path.join(h, '.tycon', 'config.json'), '{ "install": { "profile": "full" } }\n');
      link(st, TH.legacyStateDir(h));
      lines(h, TH.legacyStateDir(h));
      return h;
    };
    // (a) la regla vieja lo dejaba por «lo usa»; ahora reescribe y retira
    const h = moved('estado-renglones');
    const plan = CP.oldPlacesPlan({ home: h, systemRoot: sys }).find((x) => x.id === '.tycon-pipeline');
    assert.ok(plan.retire && plan.rewrite === 3 && plan.permissions === 1, `(a) el plan: ${JSON.stringify(plan)}`);
    const before = homeHash(h);
    const chk = CP.retireOldPlaces({ home: h, check: true, systemRoot: sys });
    assert.strictEqual(homeHash(h), before, '(a) --check escribió');
    assert.match(chk.lines.join(' · '), /3 renglón\(es\)/, `(a) --check: ${chk.lines.join(' · ')}`);
    const r = CP.retireOldPlaces({ home: h, systemRoot: sys });
    assert.ok(!exists(TH.legacyStateDir(h)), `(a) la carpeta vieja no se retiró: ${r.lines.join(' · ')}`);
    const after = fs.readFileSync(settingsOf(h), 'utf8') + fs.readFileSync(codexOf(h), 'utf8');
    assert.ok(!/\.tycon-pipeline/.test(after), `(a) algo la sigue nombrando:\n${after}`);
    const S = JSON.parse(fs.readFileSync(settingsOf(h), 'utf8'));
    const pre = S.hooks.PreToolUse[0].hooks.map((x) => x.command);
    assert.deepStrictEqual(pre, [`node "${path.join(h, '.tycon', 'state')}\\hooks\\lab-win.js"`, 'node ~/.tycon/state/hooks/lab.js'], '(a) los ganchos');
    assert.deepStrictEqual(S.permissions.allow, ['Bash(node ~/.tycon/state/scripts/x.js)'], '(a) el permiso');
    assert.match(fs.readFileSync(codexOf(h), 'utf8'), new RegExp(`${path.join(h, '.tycon', 'state').replace(/\\/g, '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/hooks/lab-codex\\.js`), '(a) Codex');
    assert.ok(fs.readdirSync(path.join(h, '.claude')).some((n) => n.startsWith('settings.json.bak-reroot-')), '(a) sin respaldo de settings.json');
    assert.ok(fs.readdirSync(path.join(h, '.codex')).some((n) => n.startsWith('config.toml.bak-reroot-')), '(a) sin respaldo de config.toml');
    assert.strictEqual(CP.readOldPlacesNote(h)['.tycon-pipeline'].rewritten, 3, '(a) la nota no dice lo reescrito');
    assert.match(r.lines.join(' · '), /retiré[^·]*3 renglón\(es\)/, `(a) la línea: ${r.lines.join(' · ')}`);
    assert.deepStrictEqual(CP.retireOldPlaces({ home: h, systemRoot: sys }).lines, [], '(a) la segunda corrida dijo algo');
    // (b) una línea @ de CLAUDE.md la nombra: queda, y ni settings.json ni Codex se reescriben a medias
    const h2 = moved('estado-claude-md');
    fs.writeFileSync(path.join(h2, '.claude', 'CLAUDE.md'), '@~/.claude/.tycon-pipeline/notas.md\n');
    const before2 = homeHash(h2);
    CP.retireOldPlaces({ home: h2, systemRoot: sys });
    assert.ok(isLink(TH.legacyStateDir(h2)), '(b) con la línea @ se retiró');
    assert.strictEqual(homeHash(h2), before2, '(b) se reescribió algo con un uso que no se reescribe');
    assert.strictEqual(CP.oldPlacesPlan({ home: h2, systemRoot: sys }).find((x) => x.id === '.tycon-pipeline').keep, 'use', '(b) el motivo');
    // (b2) una nota en CLAUDE.md que la nombra sin `@` (Claude no la carga, nada la usa): se retira igual
    const h2b = moved('estado-claude-md-nota');
    fs.writeFileSync(path.join(h2b, '.claude', 'CLAUDE.md'), 'El estado del arnés vivía en ~/.claude/.tycon-pipeline\n');
    assert.ok(CP.oldPlacesPlan({ home: h2b, systemRoot: sys }).find((x) => x.id === '.tycon-pipeline').retire, '(b2) el plan no la retira con una nota sin @');
    const r2b = CP.retireOldPlaces({ home: h2b, systemRoot: sys });
    assert.ok(!exists(TH.legacyStateDir(h2b)), `(b2) una nota sin @ en CLAUDE.md dejó el enlace: ${r2b.lines.join(' · ')}`);
    // T-631: no frena, pero se dice (si es un comando, deja de andar sin el enlace)
    assert.match(r2b.lines.join(' · '), /CLAUDE\.md todavía nombra \S+ en un renglón de texto: si es un comando, ya no anda/, `(b2) sin el aviso: ${r2b.lines.join(' · ')}`);
    // (b3) un @ pegado a la marca de Markdown (**@…**), que Claude también carga: queda
    const h2c = moved('estado-claude-md-negrita');
    fs.writeFileSync(path.join(h2c, '.claude', 'CLAUDE.md'), 'Las notas: **@~/.claude/.tycon-pipeline/notas.md**\n');
    CP.retireOldPlaces({ home: h2c, systemRoot: sys });
    assert.ok(isLink(TH.legacyStateDir(h2c)), '(b3) con un @ en negrita se retiró');
    // (b4) T-631: un gancho que la nombra con una forma que la cuenta no ve (la casa entre comillas y la ruta afuera): el
    // enlace queda y lo dice. El mismo aviso en el arranque siguiente sale sin la espera de la carrera con otra sesión;
    // arreglado el gancho, se retira y la lista de avisos queda vacía
    const h2d = moved('estado-forma-rara');
    const withOdd = JSON.parse(fs.readFileSync(settingsOf(h2d), 'utf8'));
    withOdd.hooks.PreToolUse[0].hooks.push({ type: 'command', command: 'node "$HOME"/.claude/.tycon-pipeline/hooks/raro.js' });
    fs.writeFileSync(settingsOf(h2d), JSON.stringify(withOdd, null, 2) + '\n');
    let looks = 0;
    const meanwhile = () => { looks += 1; return false; };
    const stays = (r) => r.lines.filter((l) => /queda: lo sigue nombrando .* con una forma que no sé reescribir/.test(l));
    const first = CP.retireOldPlaces({ home: h2d, systemRoot: sys, meanwhile });
    assert.ok(isLink(TH.legacyStateDir(h2d)), `(b4) se retiró con un gancho que la nombra: ${first.lines.join(' · ')}`);
    assert.strictEqual(stays(first).length, 1, `(b4) sin el aviso: ${first.lines.join(' · ')}`);
    assert.strictEqual(looks, 1, '(b4) el primer arranque mira si otra sesión lo retiró');
    assert.ok(CP.avisosDelRetiro(h2d).antes.has(stays(first)[0]), '(b4) el aviso no quedó anotado');
    const second = CP.retireOldPlaces({ home: h2d, systemRoot: sys, meanwhile });
    assert.deepStrictEqual(stays(second), stays(first), `(b4) el arranque siguiente dijo otra cosa: ${second.lines.join(' · ')}`);
    assert.strictEqual(looks, 1, '(b4) el arranque siguiente volvió a esperar por el mismo aviso');
    assert.ok(CP.avisosDelRetiro(h2d).antes.has(stays(first)[0]), '(b4) el aviso se perdió en el segundo arranque');
    const fixed = JSON.parse(fs.readFileSync(settingsOf(h2d), 'utf8'));
    fixed.hooks.PreToolUse[0].hooks = fixed.hooks.PreToolUse[0].hooks.filter((x) => !/raro\.js/.test(x.command));
    fs.writeFileSync(settingsOf(h2d), JSON.stringify(fixed, null, 2) + '\n');
    const third = CP.retireOldPlaces({ home: h2d, systemRoot: sys, meanwhile });
    assert.ok(!exists(TH.legacyStateDir(h2d)), `(b4) arreglado el gancho, no se retiró: ${third.lines.join(' · ')}`);
    assert.strictEqual(CP.avisosDelRetiro(h2d).antes.size, 0, '(b4) un arranque sin avisos no borró los de antes');
    // (c) una máquina sin mudar, con la carpeta real y los mismos renglones: nada se toca, ni con la reescritura sola
    const h3 = home('estado-sin-mudar');
    fs.mkdirSync(TH.legacyStateDir(h3), { recursive: true });
    lines(h3, TH.legacyStateDir(h3));
    const before3 = homeHash(h3);
    CP.retireOldPlaces({ home: h3, systemRoot: sys });
    const w3 = CP.rewriteOldStateMentions({ home: h3 });
    assert.strictEqual(w3.rewritten, 0, `(c) reescribió en una máquina sin mudar: ${JSON.stringify(w3)}`);
    assert.strictEqual(homeHash(h3), before3, '(c) una máquina sin mudar se tocó');
    assert.ok(isRealDir(TH.legacyStateDir(h3)), '(c) la carpeta real se tocó');
  } finally {
    for (const [k, v] of [['TYCON_PROD_ROOT', prev.root], ['CODEX_HOME', prev.codex], ['TYCON_SETTINGS_PATH', prev.settings], ['CLAUDE_MD_PATH', prev.md]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});

// ── T46b ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Lo que la reescritura NO hace: (a) un renglón que nombra la carpeta entera (un `rm -rf` propio) no se reescribe —
// `rm -rf` del enlace y del estado no son lo mismo— y deja el enlace, con su motivo y sin avisar en cada arranque;
// (b) una casa propia con la carpeta vieja REAL no se toca; (c) settings.local.json y los ganchos de Codex
// (`codex/hooks.json`) se reescriben como settings.json, y la línea dice que Codex pide aprobarlos otra vez; (d) si un
// archivo no se puede escribir, el enlace queda, lo dice, y no deja un respaldo de más.
test('T46b OldStateDir_BareMentionKept_RealFolderUntouched_LocalAndCodexHooks_WriteFailureKeeps @story-8.24 @ac-5', () => {
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const SL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'startup-line.js'));
  const sys = dir('sistema', `s-${++seq}`);
  const prev = { root: process.env.TYCON_PROD_ROOT, codex: process.env.CODEX_HOME, settings: process.env.TYCON_SETTINGS_PATH, md: process.env.CLAUDE_MD_PATH };
  process.env.TYCON_PROD_ROOT = sys;
  delete process.env.CODEX_HOME; delete process.env.TYCON_SETTINGS_PATH; delete process.env.CLAUDE_MD_PATH;
  try {
    const settingsOf = (h) => path.join(h, '.claude', 'settings.json');
    const own = (name, { real = false } = {}) => {
      const h = home(name);
      const st = path.join(h, '.tycon', 'state'); fs.mkdirSync(st, { recursive: true });
      fs.writeFileSync(path.join(h, '.tycon', 'config.json'), '{ "install": { "profile": "full" } }\n');
      if (real) fs.mkdirSync(TH.legacyStateDir(h), { recursive: true }); else link(st, TH.legacyStateDir(h));
      return h;
    };
    const start = (h) => ({ SessionStart: [{ hooks: [{ type: 'command', command: SL.lineFor(path.join(h, '.tycon', 'state'), h, process.platform).command }] }] });
    const write = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof o === 'string' ? o : JSON.stringify(o, null, 2) + '\n'); };
    // (a) la carpeta entera
    const h = own('estado-pelado');
    write(settingsOf(h), { hooks: { ...start(h), Stop: [{ hooks: [{ type: 'command', command: 'rm -rf "$HOME/.claude/.tycon-pipeline"' }, { type: 'command', command: 'node ~/.claude/.tycon-pipeline/hooks/x.js' }] }] } });
    const before = homeHash(h);
    const p = CP.oldPlacesPlan({ home: h, systemRoot: sys }).find((x) => x.id === '.tycon-pipeline');
    assert.strictEqual(p.keep, 'use', `(a) el plan: ${JSON.stringify(p)}`);
    assert.match(p.reason, /no reescribe/, '(a) el motivo');
    const r = CP.retireOldPlaces({ home: h, systemRoot: sys });
    assert.deepStrictEqual(r.lines, [], `(a) el arranque dijo algo: ${r.lines.join(' · ')}`);
    assert.strictEqual(homeHash(h), before, '(a) se reescribió algo con la carpeta entera nombrada');
    assert.ok(isLink(TH.legacyStateDir(h)), '(a) el enlace se retiró');
    // (b) casa propia con la carpeta vieja real: ni el retiro ni la reescritura sola la tocan
    const h2 = own('estado-real-casa-propia', { real: true });
    write(settingsOf(h2), { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'node ~/.claude/.tycon-pipeline/hooks/x.js' }] }] } });
    const before2 = homeHash(h2);
    CP.retireOldPlaces({ home: h2, systemRoot: sys });
    const w2 = CP.rewriteOldStateMentions({ home: h2 });
    assert.strictEqual(w2.skipped, 'folder', `(b) ${JSON.stringify(w2)}`);
    assert.strictEqual(homeHash(h2), before2, '(b) la casa con la carpeta real se tocó');
    assert.ok(isRealDir(TH.legacyStateDir(h2)), '(b) la carpeta real se tocó');
    // (c) settings.local.json y los ganchos de Codex
    const h3 = own('estado-local-codex');
    write(settingsOf(h3), { hooks: start(h3) });
    write(path.join(h3, '.claude', 'settings.local.json'), { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'node ~/.claude/.tycon-pipeline/hooks/local.js' }] }] } });
    write(path.join(h3, '.codex', 'hooks.json'), { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: `node ${TH.legacyStateDir(h3)}/hooks/codex.js` }] }] } });
    const r3 = CP.retireOldPlaces({ home: h3, systemRoot: sys });
    assert.ok(!exists(TH.legacyStateDir(h3)), `(c) no se retiró: ${r3.lines.join(' · ')}`);
    const after3 = fs.readFileSync(path.join(h3, '.claude', 'settings.local.json'), 'utf8') + fs.readFileSync(path.join(h3, '.codex', 'hooks.json'), 'utf8');
    assert.ok(!/\.tycon-pipeline/.test(after3) && /\.tycon[\\/]state[\\/]hooks[\\/]local\.js/.test(after3) && /codex\.js/.test(after3), `(c) los archivos:\n${after3}`);
    assert.match(r3.lines.join(' · '), /Codex va a pedir aprobar otra vez/, `(c) la línea: ${r3.lines.join(' · ')}`);
    // (d) un archivo que no se puede escribir (su carpeta sin permiso de escritura): el enlace queda, lo dice, sin respaldo de más
    if (!IS_WIN && !(typeof process.getuid === 'function' && process.getuid() === 0)) {
      const h4 = own('estado-sin-escribir');
      write(settingsOf(h4), { hooks: { ...start(h4), PreToolUse: [{ hooks: [{ type: 'command', command: 'node ~/.claude/.tycon-pipeline/hooks/x.js' }] }] } });
      const cd = path.join(h4, '.claude');
      fs.chmodSync(cd, 0o555);
      let r4;
      try { r4 = CP.retireOldPlaces({ home: h4, systemRoot: sys }); } finally { fs.chmodSync(cd, 0o755); }
      assert.ok(isLink(TH.legacyStateDir(h4)), `(d) se retiró sin poder reescribir: ${r4.lines.join(' · ')}`);
      assert.match(r4.lines.join(' · '), /queda: no pude reescribir/, `(d) la línea: ${r4.lines.join(' · ')}`);
      assert.deepStrictEqual(fs.readdirSync(cd).filter((n) => /bak-reroot/.test(n)), [], '(d) quedó un respaldo de más');
    } else console.log('⏭ T46b (d): NO MEDIDO — Windows o root: no hay permiso que negar así');
  } finally {
    for (const [k, v] of [['TYCON_PROD_ROOT', prev.root], ['CODEX_HOME', prev.codex], ['TYCON_SETTINGS_PATH', prev.settings], ['CLAUDE_MD_PATH', prev.md]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});

// ── T46c ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Una vuelta atrás en una máquina mudada no restaura `~/.claude/tycon.json` (ni algo bajo la carpeta del estado de siempre)
// como archivo: dejaría una configuración aparte, con el token, que el retiro ya no toca. Si lo restaurado la usa, la
// repone la regla de los lugares viejos como enlace. Y volver a un árbol de antes del retiro repone el enlace siempre.
test('T46c Rollback_OldPlacesNotRestoredAsFiles_TreeBeforeRetireRelinks @story-8.24 @ac-5 @ac-7', () => {
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const RB = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'rollback.js'));
  const crypto = require('crypto');
  const h = home('vuelta-lugares-viejos');
  const st = path.join(h, '.tycon', 'state'); fs.mkdirSync(st, { recursive: true });
  fs.writeFileSync(path.join(h, '.tycon', 'config.json'), '{ "github": { "token": "de-prueba" } }\n');
  // la copia de la actualización: guardó tycon.json cuando era un enlace (su contenido) y lo vio desaparecer (el retiro)
  const dir = dir2('copia-vuelta');
  const texto = '{ "github": { "token": "de-prueba" } }\n';
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'files', 'f1'), texto);
  const sha = crypto.createHash('sha256').update(texto).digest('hex');
  // una copia cerrada (con un archivo que no cambió, para que tenga su huella de después) como las que deja una actualización
  const settings = path.join(h, '.claude', 'settings.json'); fs.writeFileSync(settings, '{}\n');
  const shaS = crypto.createHash('sha256').update('{}\n').digest('hex');
  const copy = { name: 'copia-de-prueba', dir, manifest: { files: [
    { path: TH.legacyConfigFile(h), existed: true, sha256: sha, sha256_after: null, copy: 'files/f1' },
    { path: settings, existed: true, sha256: shaS, sha256_after: shaS, copy: null },
  ] } };
  const dichos = [];
  const r = RB.restoreFiles(copy, { managed: [] }, { say: (l) => dichos.push(l), home: h, env: {}, tree: null });
  assert.ok(!exists(TH.legacyConfigFile(h)), `tycon.json volvió como archivo: ${JSON.stringify(r)} · ${dichos.join(' · ')}`);
  assert.deepStrictEqual(r.restored, [], JSON.stringify(r));
  assert.match(dichos.join(' · '), /lugar viejo/, dichos.join(' · '));
  // volver a un árbol de antes del retiro: el enlace de la carpeta del estado vuelve, aunque nada que la cuenta vea la use
  CP.noteOldPlaceRetired(h, '.tycon-pipeline', 0);
  assert.deepStrictEqual(CP.restoreOldPlaces({ home: h }), [], 'sin `siempre`, nada la usa: no se repone');
  const back = CP.restoreOldPlaces({ home: h, siempre: true });
  assert.ok(isLink(TH.legacyStateDir(h)) && real(TH.legacyStateDir(h)) === real(st), `no se repuso: ${back.join(' · ')}`);
  // un gancho de git propio la nombra con una forma que la cuenta no ve ("$HOME"/.claude/…): el enlace queda y lo dice
  const SL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'startup-line.js'));
  fs.writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: SL.lineFor(st, h, process.platform).command }] }] } }, null, 2) + '\n');
  fs.mkdirSync(path.join(h, '.git-hooks'), { recursive: true });
  fs.writeFileSync(path.join(h, '.git-hooks', 'pre-push.local'), '#!/bin/sh\nS="$HOME"/.claude/.tycon-pipeline\nls "$S" >/dev/null\n');
  const prev = process.env.TYCON_GIT_HOOKS_DIR; delete process.env.TYCON_GIT_HOOKS_DIR;
  let r2;
  try { r2 = CP.retireOldPlaces({ home: h }); } finally { if (prev !== undefined) process.env.TYCON_GIT_HOOKS_DIR = prev; }
  assert.ok(isLink(TH.legacyStateDir(h)), `se retiró con un gancho de git que la nombra: ${r2.lines.join(' · ')}`);
  // lo dice el plan (doctor y --check), y el arranque no avisa cada vez
  const pl = CP.oldPlacesPlan({ home: h }).find((x) => x.id === '.tycon-pipeline');
  assert.ok(pl.keep === 'use' && /git-hooks\/pre-push\.local/.test(pl.reason), JSON.stringify(pl));
  assert.deepStrictEqual(r2.lines, [], r2.lines.join(' · '));
});

test('T7 Birth_Conflict_PlaceForeign_CannotCreate_CheckReadOnly_TwoProcessesLock', async () => {
  const A = clone('A'); const B = clone('B'); const running = clone('corre');
  // conflicto: los dos nombres resuelven a clones distintos → no se mueve ninguno; la línea nombra las dos y --link; sale 0
  const hc = home('conflicto'); link(A, placeOf(hc)); link(B, legacyOf(hc));
  const c = cli(['--ensure-link', '--clone', running, '--home', hc]);
  assert.strictEqual(c.status, 0);
  assert.ok(c.stdout.includes(A) && c.stdout.includes(B) && /--link/.test(c.stdout), `la línea del conflicto: ${c.stdout}`);
  assert.ok(real(placeOf(hc)) === A && real(legacyOf(hc)) === B, 'el conflicto movió algo');
  // una carpeta ajena o un archivo en el lugar: no se pisa y se avisa (en cada arranque: el aviso de canonical-path)
  for (const kind of ['X', 'A']) {
    const h = home(`ajeno-${kind}`); build(h, 'place', kind, {});
    const before = homeHash(h);
    const r = cli(['--ensure-link', '--clone', running, '--home', h]);
    assert.strictEqual(r.status, 0); assert.match(r.stdout, /no lo piso/);
    assert.strictEqual(homeHash(h), before, `${kind}: se escribió algo`);
    assert.ok(CP.aviso({ clon: running, home: h, env: {} }), `${kind}: el aviso de cada arranque no sonó`);
  }
  // el lugar no se puede crear: `.claude` es un archivo → una línea, el viejo intacto, sale 0
  const hf = dir('homes', `claude-archivo-${++seq}`); fs.writeFileSync(path.join(hf, '.claude'), 'archivo');
  const rf = cli(['--ensure-link', '--clone', running, '--home', hf]);
  assert.strictEqual(rf.status, 0); assert.match(rf.stdout, /no pude/);
  // …y `.claude` de sólo lectura con el viejo adentro (no aplica a root, que escribe igual: NO MEDIDO ahí)
  if (!IS_WIN && typeof process.getuid === 'function' && process.getuid() !== 0) {
    const hr = home('solo-lectura'); link(A, legacyOf(hr)); fs.chmodSync(path.join(hr, '.claude'), 0o555);
    const rr = cli(['--ensure-link', '--clone', running, '--home', hr]);
    fs.chmodSync(path.join(hr, '.claude'), 0o755);
    assert.strictEqual(rr.status, 0); assert.match(rr.stdout, /no pude/);
    assert.ok(!exists(placeOf(hr)) && real(legacyOf(hr)) === A && direct(legacyOf(hr)) === A, 'el viejo no quedó intacto');
  } else console.log('⏭ T7: NO MEDIDO — «.claude de sólo lectura» (Windows o root: no hay permiso que negar así)');
  // --check: dice qué haría, no toma el candado y no escribe (HOME idéntica por hash)
  const hk = home('check'); link(A, legacyOf(hk));
  const before = homeHash(hk);
  const k = cli(['--ensure-link', '--clone', running, '--home', hk, '--check']);
  assert.strictEqual(k.status, 0); assert.match(k.stdout, /^\(--check\)/m);
  assert.strictEqual(homeHash(hk), before, '--check escribió');
  // el candado tomado y fresco: espera hasta 5 s y se va sin escribir
  const hl = home('candado'); const lock = path.join(hl, '.claude', '.tycon-pipeline', 'place.lock'); fs.mkdirSync(lock, { recursive: true });
  const t0 = Date.now(); const busy = cli(['--ensure-link', '--clone', running, '--home', hl]);
  assert.strictEqual(busy.status, 0); assert.match(busy.stdout, /place\.lock tomado/);
  assert.ok(Date.now() - t0 >= 4500, 'no esperó al candado');
  assert.ok(!exists(placeOf(hl)), 'escribió con el candado tomado');
  // uno de 3 minutos se considera abandonado: se toma
  const old = new Date(Date.now() - 3 * 60 * 1000); fs.utimesSync(lock, old, old);
  const took = cli(['--ensure-link', '--clone', running, '--home', hl]);
  assert.strictEqual(took.status, 0); assert.strictEqual(real(placeOf(hl)), running, `el candado viejo no se tomó: ${took.stdout}`);
  assert.ok(!exists(lock), 'el candado quedó tomado');
  // la carrera: B espera el candado mientras A crea el lugar hacia su clon. Con el plan calculado
  // ANTES del candado, B escribiría su plan viejo y el clon descartable se quedaría con el lugar. El plan se calcula con el
  // candado tomado: B ve el lugar que dejó A y no lo toca.
  const stable = clone('estable'); const disposable = clone('descartable'); const hr = home('carrera');
  const rlock = path.join(hr, '.claude', '.tycon-pipeline', 'place.lock'); fs.mkdirSync(rlock, { recursive: true });
  const raceOut = await new Promise((res) => {
    const p = spawn(process.execPath, [CP_FILE, '--ensure-link', '--clone', disposable, '--home', hr]);
    let out = ''; p.stdout.on('data', (d) => { out += d; });
    setTimeout(() => { link(stable, placeOf(hr)); fs.rmdirSync(rlock); }, 800);
    p.on('close', (code) => res({ code, out }));
  });
  assert.strictEqual(raceOut.code, 0);
  assert.strictEqual(real(placeOf(hr)), stable, `la carrera: el clon descartable se quedó con el lugar (${raceOut.out})`);
  assert.doesNotMatch(raceOut.out, /lugar .* \(creado/, `la carrera: B dijo que creó el lugar (${raceOut.out})`);
  // dos procesos a la vez: el estado final es el de la matriz, sin temporales sueltos
  const h2 = home('dos'); link(A, legacyOf(h2));
  const run = () => new Promise((res) => { const p = spawn(process.execPath, [CP_FILE, '--ensure-link', '--clone', running, '--home', h2]); p.on('close', res); });
  const codes = await Promise.all([run(), run()]);
  assert.deepStrictEqual(codes, [0, 0]);
  assert.strictEqual(real(placeOf(h2)), A); assert.ok(!exists(legacyOf(h2)), 'dos procesos: el viejo no se retiró');
  assert.deepStrictEqual(fs.readdirSync(path.join(h2, '.claude')).filter((n) => /tycon-new/.test(n)), [], 'quedó un temporal');
});

// ── T8 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T8 Link_TempNameSwap_FourOperations_RealFolderRefused', () => {
  const A = clone('A'); const B = clone('B');
  // una máquina del equipo: el viejo ya estaba (una máquina nueva no lo recibe); el lugar nace hacia su
  // clon y el viejo se retira
  const h = home('link'); link(A, legacyOf(h)); CP.ensurePlace({ clon: A, home: h });
  assert.ok(real(placeOf(h)) === A && !exists(legacyOf(h)));
  // re-apunta con nombre temporal; después, los dos nombres resuelven a la misma carpeta
  const { result: r, order } = observeWrites(() => CP.ensurePlace({ clon: A, home: h, forzar: B }));
  assert.strictEqual(r.accion, 'repointed', r.mensaje);
  assert.ok(order.length === 1 && order[0] === placeOf(h), `se creó el temporal del lugar: ${order.join(', ')}`);
  assert.ok(real(placeOf(h)) === B && !exists(legacyOf(h)), 'después del --link el lugar no resuelve a B (o el viejo volvió)');
  // crear el temporal falla → no se borró nada
  const orig = fs.symlinkSync;
  fs.symlinkSync = function (t, at, type) { if (/\.tycon-new-\d+$/.test(String(at))) { const e = new Error('EPERM simulado'); e.code = 'EPERM'; throw e; } return orig.call(fs, t, at, type); };
  let r2; try { r2 = CP.ensurePlace({ clon: A, home: h, forzar: A }); } finally { fs.symlinkSync = orig; }
  assert.strictEqual(r2.accion, 'error'); assert.strictEqual(real(placeOf(h)), B, 'un temporal que no se creó borró el lugar');
  // el cambio final falla → el lugar se recrea hacia el destino anterior y se dice
  const origRename = fs.renameSync;
  fs.renameSync = function () { const e = new Error('EBUSY simulado'); e.code = 'EBUSY'; throw e; };
  let r3; try { r3 = CP.ensurePlace({ clon: A, home: h, forzar: A }); } finally { fs.renameSync = origRename; }
  assert.strictEqual(r3.accion, 'error'); assert.match(r3.mensaje, /destino anterior/);
  assert.strictEqual(real(placeOf(h)), B, 'el lugar no volvió al destino anterior');
  assert.deepStrictEqual(fs.readdirSync(path.join(h, '.claude')).filter((n) => /tycon-new/.test(n)), [], 'quedó el temporal');
  // una ruta que no es un clon: todo como estaba, sale 2
  const notClone = dir('no-clones', `n-${++seq}`);
  const bad = cli(['--ensure-link', '--clone', A, '--home', h, '--link', notClone]);
  assert.strictEqual(bad.status, 2); assert.strictEqual(real(placeOf(h)), B);
  // una carpeta real en el lugar (quien clonó ahí): --link sale 2 con el mensaje; nada se toca
  const hr = home('lugar-real'); build(hr, 'place', 'R', {});
  const before = homeHash(hr);
  const ref = cli(['--ensure-link', '--clone', A, '--home', hr, '--link', B]);
  assert.strictEqual(ref.status, 2); assert.match(ref.stdout, /el lugar .* es una carpeta real \(tu clon\): no lo re-apunto; cloná en otra carpeta para usar el modo desarrollador/);
  assert.strictEqual(homeHash(hr), before);
  // la vuelta sola de la copia fija (modo desarrollador con el clon borrado) no re-apunta una carpeta real: cae al
  // respaldo y lo anota en startup.log
  const before2 = fullClone('antes'); const gone = path.join(LAB, 'clon-borrado');
  const hb = LAB;   // la copia fija lee os.homedir(), que en el laboratorio ES la carpeta del laboratorio
  for (const p of [placeOf(hb), legacyOf(hb)]) { try { fs.rmSync(p, { recursive: false }); } catch (_) { /* no estaba */ } }
  build(hb, 'place', 'R', {});
  const pipe = path.join(hb, '.claude', '.tycon-pipeline'); fs.mkdirSync(pipe, { recursive: true });
  fs.writeFileSync(path.join(pipe, 'harness-state.json'), JSON.stringify({ schema: 1, mode: 'developer', tree: gone, tree_before: before2 }));
  const boot = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'setup', 'harness', 'bootstrap.js'), 'startup'], { encoding: 'utf8' });
  assert.notStrictEqual(boot.status, 0, 'la copia fija tenía que caer al respaldo');
  assert.ok(isRealDir(placeOf(hb)), 'la carpeta real del lugar se tocó');
  const log = fs.readFileSync(path.join(pipe, 'harness', 'startup.log'), 'utf8');
  assert.match(log, /carpeta real/, `startup.log no lo anota: ${log}`);
  fs.rmSync(placeOf(hb), { recursive: true, force: true }); fs.rmSync(pipe, { recursive: true, force: true });
});

// ── T9 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const HAS_BASH = spawnSync('bash', ['-c', 'exit 0']).status === 0;
/**
 * La ruta como la ve el bash de Git en Windows. Se le pregunta al propio bash: su `cygpath` vive en `<Git>\usr\bin`, que
 * el bash pone en su PATH, y el PATH de Node en general no lo trae (con sólo `Git\bin` en el PATH,
 * `cygpath` llamado desde Node no existe). null si no se pudo: la parte de shell queda
 * NO MEDIDO, con el motivo, en vez de reventar.
 */
function bashPath(p) {
  if (!IS_WIN) return p;
  const r = spawnSync('bash', ['-c', 'command -v cygpath >/dev/null 2>&1 && cygpath -u "$1"', 'x', p], { encoding: 'utf8' });
  const out = r.status === 0 && typeof r.stdout === 'string' ? r.stdout.trim() : '';
  return out || null;
}
/** La función `harness_dir` tal como está escrita en un archivo de shell (los lectores en shell la llevan igual). */
function shellFn(rel) {
  // el gancho del arnés público, también en el árbol armado de la noche, donde .githooks/pre-commit-checks es la copia
  // propia del privado (lib/pre-commit-hook.js publicHarnessHook)
  const file = rel === '.githooks/pre-commit-checks' ? require('./lib/pre-commit-hook.js').publicHarnessHook(ROOT) : path.join(ROOT, rel);
  const text = fs.readFileSync(file, 'utf8');
  const i = text.indexOf('harness_dir() {');
  assert.ok(i >= 0, `${rel}: no tiene harness_dir`);
  return text.slice(i, text.indexOf('\n}\n', i) + 2);
}
/**
 * La función corrida como la corre el gancho: desde un archivo en una carpeta de ganchos de juguete, con el places.sh
 * que el instalador deja al lado (la carpeta de Claude Code de la casa de `env.HOME`). Con `places: false`, sin él.
 */
function runShell(fnText, env, { places = true } = {}) {
  const hooks = dir('git-hooks', `h-${++seq}`);
  const hook = path.join(hooks, 'pre-commit');
  fs.writeFileSync(hook, `${fnText}\nharness_dir\n`);
  if (places && env.HOME) {
    const cdir = bashPath(path.join(env.HOME, '.claude'));
    fs.writeFileSync(path.join(hooks, 'places.sh'), `TYCON_P_CLAUDE_DIR='${cdir}'\n`);
  }
  return spawnSync('bash', [bashPath(hook)], { encoding: 'utf8', env: Object.assign({ PATH: process.env.PATH }, env) });
}
test('T9 Readers_PlaceFirstThenLegacy_SilentFallback_LegacyNamedOnlyIfPresent_UserprofileTried', () => {
  const A = clone('A'); const B = clone('B');
  const both = home('both'); link(A, placeOf(both)); link(B, legacyOf(both));
  const onlyLegacy = home('only-legacy'); link(B, legacyOf(onlyLegacy));
  const none = home('none');
  const badPlace = home('bad-place'); link(dir('no-clones', `n-${++seq}`), placeOf(badPlace)); link(B, legacyOf(badPlace));
  // place.js
  assert.strictEqual(PLACE.resolvePlace({ home: both }).dir, A, 'resolvePlace: con los dos, el lugar');
  const ol = PLACE.resolvePlace({ home: onlyLegacy });
  assert.ok(ol.dir === B && ol.via === 'legacy', 'resolvePlace: con sólo el viejo, el viejo');
  const n = PLACE.resolvePlace({ home: none });
  assert.ok(n.dir === null && n.present.length === 0, 'resolvePlace: con ninguno, nada (y el viejo no está presente: no se nombra)');
  const bp = PLACE.resolvePlace({ home: badPlace });
  assert.ok(bp.dir === B && bp.invalid.length === 1 && bp.invalid[0].path === placeOf(badPlace), 'resolvePlace: el lugar que no es un clon no vale y se dice');
  // tycon-config.js
  const cfg = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
  assert.strictEqual(cfg.estadoEnlace({ home: both, arnes: A }).estado, 'ok');
  const e = cfg.estadoEnlace({ home: onlyLegacy, arnes: B });
  assert.ok(e.estado === 'ok' && e.ruta === legacyOf(onlyLegacy), `tycon-config: con sólo el viejo, el viejo (${JSON.stringify(e)})`);
  assert.strictEqual(cfg.estadoEnlace({ home: none, arnes: A }).ruta, placeOf(none), 'tycon-config: con ninguno, nombra el lugar');
  // el aviso de cada arranque: con sólo el viejo, callado (comparando como el sistema: samePath)
  assert.strictEqual(CP.aviso({ clon: B, home: onlyLegacy, env: {} }), null, 'el aviso habló con sólo el viejo');
  assert.strictEqual(CP.aviso({ clon: `${B}${path.sep}`, home: onlyLegacy, env: {} }), null, 'el aviso habló con una barra final de más');
  // un archivo leído POR EL VIEJO, que pasa por el lugar (un junction a otro junction en
  // Windows), con `[ -f ]` y `[ -d ]` del bash: es lo que hacen los hooks
  const chain = home('cadena'); link(B, placeOf(chain)); link(placeOf(chain), legacyOf(chain));
  const viaLegacy = HAS_BASH ? bashPath(legacyOf(chain)) : null;
  if (viaLegacy) {
    const r = spawnSync('bash', ['-c', '[ -d "$1/scripts" ] && [ -f "$1/scripts/install-tycon-hooks.sh" ] && [ -f "$1/testigo.txt" ]', 'x', viaLegacy], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `bash no lee un archivo por el viejo → el lugar → el clon (${r.stderr})`);
  } else console.log(`⏭ T9: NO MEDIDO — leer por el viejo con [ -f ] (${HAS_BASH ? 'el bash no tiene cygpath para traducir la ruta de Windows' : 'no hay bash'})`);
  // la copia fija nueva: primero el lugar, después el viejo, sin require del árbol
  const boot = fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'harness', 'bootstrap.js'), 'utf8');
  assert.ok(!/require\(\s*['"]\.{1,2}\//.test(boot), 'bootstrap.js hace require del árbol');
  assert.match(boot, /\[LINK, LEGACY_LINK\]\.map\(realDir\)/);
  // los lectores en shell: la misma función en los tres archivos, y anda
  if (!HAS_BASH) { console.log('⏭ T9: NO MEDIDO — los lectores en shell (no hay bash)'); return; }
  const fns = ['scripts/hooks/git-pre-commit-global.sh', '.githooks/pre-commit-checks'].map(shellFn);
  assert.strictEqual(fns[0], fns[1], 'los dos lectores en shell llevan la misma función');
  const sh = fns[0];
  if (!bashPath(LAB)) { console.log('⏭ T9: NO MEDIDO — los lectores en shell (el bash no tiene cygpath para traducir la ruta de Windows)'); return; }
  assert.strictEqual(runShell(sh, { HOME: both }).stdout, bashPath(placeOf(both)), 'shell: con los dos, el lugar');
  assert.strictEqual(runShell(sh, { HOME: onlyLegacy }).stdout, bashPath(legacyOf(onlyLegacy)), 'shell: con sólo el viejo, el viejo');
  assert.strictEqual(runShell(sh, { HOME: none }).stdout, '', 'shell: con ninguno, vacío (quien llama mira la casa propia; el hook avisa y sigue)');
  assert.strictEqual(runShell(sh, { HOME: none, TYCON_GUIDES_DIR: A }).stdout, A, 'shell: TYCON_GUIDES_DIR sigue ganando');
  // HOME distinta de USERPROFILE (Windows con HOME en otra carpeta: supuesto P4, simulado): lo encuentra bajo USERPROFILE
  assert.strictEqual(runShell(sh, { HOME: none, USERPROFILE: onlyLegacy }).stdout, bashPath(legacyOf(onlyLegacy)), 'shell: bajo USERPROFILE');
  // sin el places.sh del instalador no arma la ruta: vacío (quien llama mira la casa propia y, si no, dice que no está)
  assert.strictEqual(runShell(sh, { HOME: both }, { places: false }).stdout, '', 'shell: sin places.sh no arma la carpeta de Claude Code a mano');
  // el respaldo en shell de la copia fija: el mismo orden (su bloque de búsqueda, corrido tal cual)
  const fb = fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'harness', 'bootstrap-fallback.sh'), 'utf8');
  const loop = fb.slice(fb.indexOf('LINK_TREE=""'), fb.indexOf('done\ndone') + 'done\ndone'.length);
  // el bloque toma la carpeta de Claude Code (CDIR) de lo que el respaldo resolvió antes: places.sh, state-dir.sh o dónde vive
  const fbRun = (env) => spawnSync('bash', ['-c', `H="$HOME"\nCDIR="$HOME/.claude"\n${loop}\nprintf '%s' "$LINK_TREE"`], { encoding: 'utf8', env: Object.assign({ PATH: process.env.PATH }, env) }).stdout;
  assert.strictEqual(fbRun({ HOME: both }), bashPath(placeOf(both)));
  assert.strictEqual(fbRun({ HOME: onlyLegacy }), bashPath(legacyOf(onlyLegacy)));
  assert.strictEqual(fbRun({ HOME: none, USERPROFILE: onlyLegacy }), bashPath(legacyOf(onlyLegacy)), 'el respaldo: bajo USERPROFILE');
  assert.strictEqual(fbRun({ HOME: none }), '');
});

// El gancho global, al delegar en el .githooks/pre-commit del repo, le pasa el arnés que encontró por su places.sh: el
// del repo no tiene ese archivo al lado y sin la variable no sabría dónde buscar. Una variable puesta por la persona manda.
test('T9b GlobalHook_PassesFoundHarness_ToRepoHook @story-8.24 @ac-3', () => {
  if (!HAS_BASH || !bashPath(LAB)) { console.log('⏭ T9b: NO MEDIDO — sin bash que lea la ruta'); return; }
  const A = clone('A');
  const h = home('deleg'); link(A, placeOf(h));
  const hooks = dir('git-hooks', `d-${++seq}`);
  fs.copyFileSync(path.join(ROOT, 'scripts', 'hooks', 'git-pre-commit-global.sh'), path.join(hooks, 'pre-commit'));
  const cdir = bashPath(path.join(h, '.claude'));
  fs.writeFileSync(path.join(hooks, 'places.sh'), `TYCON_P_CLAUDE_DIR='${cdir}'\n`);
  const repo = dir('repos', `r-${++seq}`);
  spawnSync('git', ['init', '-q', repo]);
  fs.mkdirSync(path.join(repo, '.githooks'));
  const seen = path.join(repo, 'visto.txt');
  fs.writeFileSync(path.join(repo, '.githooks', 'pre-commit'), `#!/usr/bin/env bash\nprintf '%s' "\${TYCON_GUIDES_DIR:-}" > "${bashPath(seen)}"\nexit 1\n`);
  fs.chmodSync(path.join(repo, '.githooks', 'pre-commit'), 0o755);
  const env = { PATH: process.env.PATH, HOME: h, USERPROFILE: h };
  const run = (extra) => spawnSync('bash', [bashPath(path.join(hooks, 'pre-commit'))], { cwd: repo, encoding: 'utf8', env: Object.assign({}, env, extra) });
  const r = run({});
  assert.strictEqual(r.status, 1, `el gancho del repo frenó y el global también: ${r.stderr}`);
  assert.strictEqual(fs.readFileSync(seen, 'utf8'), bashPath(placeOf(h)), 'el gancho del repo recibe el arnés que encontró el global');
  run({ TYCON_GUIDES_DIR: '/otro/arnes' });
  assert.strictEqual(fs.readFileSync(seen, 'utf8'), '/otro/arnes', 'la variable de la persona manda');
});

// ── uninstall no deja inalcanzable un lugar que la persona re-apuntó ─────────────────────────
// El nombre viejo apunta al lugar. Si el lugar apunta a OTRO clon (un --link de la persona) se conserva, y el viejo
// también: borrarlo dejaba ese clon fuera del alcance de todo lo que todavía lee por el viejo. Con el lugar al árbol (o
// ya quitado), el viejo se quita.
test('T27 Uninstall_LegacyKeptWhenPlaceKept_RemovedWhenPlaceGoes', () => {
  const R = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'remove.js'));
  const T = clone('arbol'); const U = clone('otro');
  const pieces = (h) => [{ kind: 'link', where: legacyOf(h), id: PLACE.LEGACY_PLACE_NAME }, { kind: 'link', where: placeOf(h), id: PLACE.PLACE_NAME }];
  const kept = home('lugar-a-otro'); link(U, placeOf(kept)); link(placeOf(kept), legacyOf(kept));
  R.removePieces(pieces(kept), { home: kept, tree: T });
  assert.strictEqual(real(placeOf(kept)), U, 'el lugar a otro clon se conserva');
  assert.ok(isLink(legacyOf(kept)) && real(legacyOf(kept)) === U, 'el viejo se borró aunque el lugar se conservó');
  const gone = home('lugar-al-arbol'); link(T, placeOf(gone)); link(placeOf(gone), legacyOf(gone));
  R.removePieces(pieces(gone), { home: gone, tree: T });
  assert.ok(!exists(placeOf(gone)) && !exists(legacyOf(gone)), 'con el lugar al árbol, los dos nombres se quitan');
  // el orden de las piezas no importa: el viejo primero, con el lugar todavía al árbol
  const first = home('viejo-primero'); link(T, placeOf(first)); link(placeOf(first), legacyOf(first));
  R.removePieces(pieces(first).reverse().reverse(), { home: first, tree: T });
  assert.ok(!exists(legacyOf(first)) && !exists(placeOf(first)));
  assert.ok(fs.existsSync(path.join(T, 'testigo.txt')) && fs.existsSync(path.join(U, 'testigo.txt')), 'un clon perdió su testigo');
});

test('T27 Uninstall_ImportLineEitherName_RealFolderInPlaceUntouched (tanda B, AC 20)', () => {
  // la línea de CLAUDE.md se quita con cualquiera de los dos nombres: la pieza pudo quedar registrada con uno y la línea
  // escrita con el otro (relocate cambia los dos, una vuelta atrás vuelve uno solo)
  const R = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'remove.js'));
  const T = clone('arbol-import');
  const line = (n) => `@~/.claude/${n}/README.md`;
  for (const [reg, written] of [[PLACE.PLACE_NAME, PLACE.LEGACY_PLACE_NAME], [PLACE.LEGACY_PLACE_NAME, PLACE.PLACE_NAME], [PLACE.PLACE_NAME, null]]) {
    const h = home(`import-${reg}-${written}`);
    const md = path.join(h, '.claude', 'CLAUDE.md');
    const lines = ['# mío', 'una línea de la persona'];
    if (written) lines.push(line(written)); else lines.push(line(PLACE.PLACE_NAME), line(PLACE.LEGACY_PLACE_NAME));
    fs.writeFileSync(md, `${lines.join('\n')}\n`);
    const piece = { kind: 'import', where: md, id: line(reg) };
    const plan = R.removePieces([piece], { home: h, tree: T, dryRun: true });
    assert.strictEqual(fs.readFileSync(md, 'utf8'), `${lines.join('\n')}\n`, '--dry-run escribió');
    assert.strictEqual((plan.removed || []).length, 1, `--dry-run no la lista (registrada ${reg}, escrita ${written}): ${JSON.stringify(plan)}`);
    R.removePieces([piece], { home: h, tree: T });
    const left = fs.readFileSync(md, 'utf8');
    assert.ok(!left.includes(line(PLACE.PLACE_NAME)) && !left.includes(line(PLACE.LEGACY_PLACE_NAME)), `quedó una línea (registrada ${reg}, escrita ${written}): ${left}`);
    assert.ok(left.includes('una línea de la persona'), 'se llevó lo de la persona');
  }
  // una carpeta real en el lugar (el clon de la persona) nunca se toca, aunque esté registrada como pieza
  const h = home('carpeta-real'); fs.mkdirSync(placeOf(h)); fs.writeFileSync(path.join(placeOf(h), 'testigo.txt'), 'mío\n');
  R.removePieces([{ kind: 'link', where: placeOf(h), id: PLACE.PLACE_NAME }], { home: h, tree: T });
  assert.ok(fs.existsSync(path.join(placeOf(h), 'testigo.txt')), 'tocó la carpeta real del lugar');
});

// 🔴 Falla con: un arranque que no anota sus avisos «queda» para el siguiente, o que no borra los de antes cuando ya no
//    hay ninguno. Que el aviso repetido sale sin esperar lo prueba el caso (b4) de T46.
test('T44e OldPlaces_NoticesFile_KeptForNextBoot_ClearedWhenNone @T-631', () => {
  const h = home('avisos-del-retiro');
  const a = CP.avisosDelRetiro(h);
  assert.strictEqual(a.antes.size, 0, 'sin arranque anterior, nada');
  a.ahora.push('⚠️ tycon: /x queda: lo sigue nombrando un guion');
  a.guardar();
  const b = CP.avisosDelRetiro(h);
  assert.ok(b.antes.has('⚠️ tycon: /x queda: lo sigue nombrando un guion'), 'el arranque siguiente lo conoce');
  b.guardar();
  assert.strictEqual(CP.avisosDelRetiro(h).antes.size, 0, 'un arranque sin avisos borra los de antes');
});

// 🔴 Falla con: un plan de `install` que dice que el perfil elegido y las respuestas van a la configuración de la carpeta
//    de Claude Code en una máquina que vive en la casa propia (ahí se escriben en la configuración en uso).
test('T44f InstallPlan_ProfileAndAnswers_NameTheConfigInUse @story-8.24 @ac-4', () => {
  const HARNESS_FILE = path.join(ROOT, 'scripts', 'setup', 'harness.js');
  const snippet = `
    const path = require('path');
    const H = require(process.argv[1]);
    const home = process.argv[3];
    const r = H.installPlan({ tree: process.argv[2], home, env: process.env, opts: { profile: 'minimal' }, args: [], platform: process.platform, configWrites: [{ key: 'integrations.engram', had: false }] });
    const found = r.ok ? r.plan.pieces.filter((x) => x.kind === 'profile' || x.kind === 'config') : [];
    process.stdout.write(JSON.stringify({ ok: r.ok, lines: r.lines || null, where: found.map((x) => [x.kind, path.relative(home, x.where).split(path.sep).join('/')]) }));`;
  const plan = (h) => {
    const env = Object.assign({}, process.env, { HOME: h, USERPROFILE: h, TYCON_NO_AUTOINSTALL: '1' });
    delete env.TYCON_HOME;
    const r = spawnSync(process.execPath, ['-e', snippet, HARNESS_FILE, ROOT, h], { encoding: 'utf8', env, windowsHide: true });
    assert.strictEqual(r.status, 0, `el plan no se pudo armar: ${r.stderr}`);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.ok, true, `el plan no se pudo armar: ${JSON.stringify(out.lines)}`);
    return out.where;
  };
  const h = home('plan-configuracion');
  assert.deepStrictEqual(plan(h), [['profile', '.claude/tycon.json'], ['config', '.claude/tycon.json']], 'sin mudar, la configuración de siempre');
  fs.mkdirSync(path.join(h, '.tycon', 'state'), { recursive: true });
  assert.deepStrictEqual(plan(h), [['profile', '.tycon/config.json'], ['config', '.tycon/config.json']], 'en la casa propia, la configuración en uso');
});

// T713-5 OldStateDir_OnlyInstallLog_GoesToTrash_AnythingElseStays
// 🔴 Falla con: una instalación nueva que pasó a ~/.tycon/state el mismo día (devalta, 9/12) deja
// ~/.claude/.tycon-pipeline con sólo harness/startup.log, y doctor lo dice en amarillo para siempre («es una carpeta real:
// no la toco»): el retiro sólo sacaba enlaces. Ahora esa carpeta va a la papelera del arnés con su nota; con cualquier
// otra cosa adentro, o con la línea de arranque nombrándola, queda como estaba.
test('T713-5 OldStateDir_OnlyInstallLog_GoesToTrash_AnythingElseStays', () => {
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const SL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'startup-line.js'));
  const sys = dir('sistema', `s-${++seq}`);
  const conResto = (name, { extra = null, line = 'new' } = {}) => {
    const h = home(name);
    const st = path.join(h, '.tycon', 'state'); fs.mkdirSync(path.join(st, 'harness'), { recursive: true });
    fs.writeFileSync(path.join(st, 'harness', 'bootstrap.js'), '// copia\n');
    const viejo = path.join(TH.legacyStateDir(h), 'harness'); fs.mkdirSync(viejo, { recursive: true });
    fs.writeFileSync(path.join(viejo, 'startup.log'), 'instalación\n');
    if (extra) { fs.mkdirSync(path.dirname(path.join(TH.legacyStateDir(h), extra)), { recursive: true }); fs.writeFileSync(path.join(TH.legacyStateDir(h), extra), 'x\n'); }
    const cmd = SL.lineFor(line === 'new' ? st : TH.legacyStateDir(h), h, process.platform).command;
    fs.writeFileSync(path.join(h, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: cmd }] }] } }, null, 2) + '\n');
    return h;
  };
  const pipe = (h) => CP.oldPlacesPlan({ home: h, systemRoot: sys }).find((x) => x.id === '.tycon-pipeline');
  // sólo el registro de la instalación: se retira a la papelera, con su nota, y doctor deja de decirlo
  const h = conResto('resto-solo-registro');
  assert.strictEqual(pipe(h).retire, true, `se retira: ${JSON.stringify(pipe(h))}`);
  const chk = CP.retireOldPlaces({ home: h, check: true, systemRoot: sys });
  assert.ok(fs.existsSync(TH.legacyStateDir(h)) && chk.lines.some((l) => /registro de la instalación/.test(l)), '--check no escribe y lo dice');
  const r = CP.retireOldPlaces({ home: h, systemRoot: sys });
  assert.ok(!fs.existsSync(TH.legacyStateDir(h)), `se retiró: ${r.lines.join(' | ')}`);
  assert.deepStrictEqual(r.retired, ['.tycon-pipeline']);
  // la papelera sale de la misma regla que la casa propia (ownRootOf), no del ambiente
  const papelera = path.join(TH.ownRootOf(h), 'trash');
  const enPapelera = fs.readdirSync(papelera).filter((n) => /tycon-pipeline/.test(n));
  assert.strictEqual(enPapelera.length, 1, 'quedó en la papelera del arnés');
  assert.strictEqual(fs.readFileSync(path.join(papelera, enPapelera[0], 'harness', 'startup.log'), 'utf8'), 'instalación\n');
  assert.ok(r.lines.some((l) => /registro de la instalación/.test(l) && l.includes(papelera)), r.lines.join(' | '));
  assert.ok(pipe(h).retired, 'queda anotado en la nota de lugares retirados');
  // si no se deja sacar (algo apareció adentro, o la carpeta no se deja borrar), queda y el registro ya está copiado
  const hr = conResto('resto-no-se-deja');
  const rmdir = fs.rmdirSync;
  fs.rmdirSync = (p, ...a) => { if (String(p) === TH.legacyStateDir(hr)) { const e = new Error('no vacía'); e.code = 'ENOTEMPTY'; throw e; } return rmdir(p, ...a); };
  let rr;
  try { rr = CP.retireOldPlaces({ home: hr, systemRoot: sys }); } finally { fs.rmdirSync = rmdir; }
  assert.ok(fs.existsSync(TH.legacyStateDir(hr)), 'queda');
  assert.deepStrictEqual(rr.retired, []);
  assert.ok(rr.lines.some((l) => /queda: apareció algo adentro/.test(l)), rr.lines.join(' | '));
  // lo que quedó a medias (la carpeta vacía) sigue siendo un resto: el arranque siguiente lo termina
  assert.strictEqual(pipe(hr).retire, true, `el resto vacío se sigue retirando: ${JSON.stringify(pipe(hr))}`);
  const rr2 = CP.retireOldPlaces({ home: hr, systemRoot: sys });
  assert.ok(!fs.existsSync(TH.legacyStateDir(hr)), `la segunda corrida lo termina: ${rr2.lines.join(' | ')}`);
  assert.deepStrictEqual(rr2.retired, ['.tycon-pipeline']);
  // y una carpeta vieja vacía de entrada (sólo `harness/` vacía), también
  const hv = conResto('resto-vacio');
  fs.unlinkSync(path.join(TH.legacyStateDir(hv), 'harness', 'startup.log'));
  CP.retireOldPlaces({ home: hv, systemRoot: sys });
  assert.ok(!fs.existsSync(TH.legacyStateDir(hv)), 'el resto vacío se retira');
  // cualquier otra cosa adentro: queda como estaba, con su aviso
  for (const [name, opts] of [['resto-con-copia', { extra: 'harness/bootstrap.js' }], ['resto-con-otra-cosa', { extra: 'firmas/algo.json' }], ['resto-linea-vieja', { line: 'old' }]]) {
    const hh = conResto(name, opts);
    CP.retireOldPlaces({ home: hh, systemRoot: sys });
    assert.ok(fs.existsSync(path.join(TH.legacyStateDir(hh), 'harness', 'startup.log')), `${name}: no se toca`);
    assert.notStrictEqual(pipe(hh).retire, true, `${name}: no se retira`);
  }
});
