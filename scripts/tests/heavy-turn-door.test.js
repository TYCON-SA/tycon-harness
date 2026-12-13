'use strict';
// stable-data: las horas de estas pruebas son relativas al reloj de quien las corre (reservas recién puestas): no dependen del día ni del huso.
/**
 * heavy-turn-door.test.js — una sola puerta para pedir o mirar el turno de tarea pesada (informe de unificación, punto 6).
 *
 * Hasta el 12/12 cada puerta del turno —take (el portón y la suite rápida), grant, reserve, besidePass (el portón chico
 * al lado de un pase o de una reserva) y el gancho del pase sin pipeline— leía por su lado el pase en vuelo, la reserva y
 * el «arrancá», y decidía a mano de quién era la reserva. Así hubo un «arrancá» con la reserva puesta (T-789), un portón
 * al lado de un pase reservado (T-853), una reserva perdida en el relevo (T-854) y otra pisada (T-975).
 *
 *   HTD1  una sola lectura: las puertas leen el turno con `turnView` y la reserva se reparte con `reserveRelation`; ninguna
 *         lee la reserva, el «arrancá» o el pase por su lado, ni compara a mano para quién es la reserva.
 *   HTD2  lo que hace cada puerta no cambia: la misma reserva, vista por cada puerta y cada sesión, da lo de siempre.
 *   HTD3  la reserva de la coordinadora para lo suyo (sin --to): la frena a cualquier otra sesión, a ella no.
 *   HTD4  heavy-turn.js y coordination.js exportan antes de correr su comando: se cargan uno al otro.
 * 🔴 Nada toca el HOME real: la máquina de juguete vive en una carpeta temporal.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const HT_FILE = path.join(ROOT, 'scripts', 'tools', 'heavy-turn.js');
const HOOK_FILE = path.join(ROOT, 'scripts', 'hooks', 'agile-pass-turn.js');
const COORD_FILE = path.join(ROOT, 'scripts', 'tools', 'coordination.js');
const HT = require(HT_FILE);
const G = require(HOOK_FILE);
const { stateDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const COORD = 'coord-sid-1';

/** Una máquina de juguete: la coordinadora designada y viva, Uma y Otra vivas (este proceso), y el perfil con el rol. */
function toy() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'heavy-turn-door-'));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const state = stateDir(home);
  fs.mkdirSync(state, { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { relay_session: 'coordinadora' } }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), name: 'relay-designation', status: 'ok', sesion: COORD, rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  const sess = (sid, name) => fs.writeFileSync(path.join(home, '.claude', 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, nameSource: 'user', status: 'busy', statusUpdatedAt: Date.now(), cwd: root }));
  sess(COORD, 'Coordinadora');
  sess('s-uma', 'Uma');
  sess('s-otra', 'Otra');
  return { root, home, arnes };
}

// el cuerpo de una función de primer nivel de un archivo: desde su `function nombre(` hasta la próxima de primer nivel
function body(file, name) {
  const src = fs.readFileSync(file, 'utf8');
  const start = src.search(new RegExp(`^(async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `${path.basename(file)} no tiene la función ${name}`);
  const rest = src.slice(start + 1);
  const next = rest.search(/^(?:(?:async )?function \w+\(|const \w+ = |module\.exports)/m);
  return next < 0 ? rest : rest.slice(0, next);
}

// lo que una puerta no lee por su lado: la reserva, el «arrancá» y el pase en vuelo
const OWN_READS = /\b(reserveInForce|grantInForce|lastReserve|lastGrant|passHolder|heavyPassesInFlight)\(|readTurn\((reserveFile|grantFile)\(/;
// ni decide a mano para quién es la reserva o el «arrancá»: comparar `.to` o armar el dueño con `.to || .sid`
const HAND_OWNERSHIP = /\.to\b\s*[!=]==|[!=]==\s*[\w.]*\.to\b|\.to \|\| [\w.]*\.?sid\b|reserveOwner\([^)]*\)\s*[!=]==/;
// las reglas mismas: el único lugar donde se compara `.to`
const RULES = ['reserveRelation', 'grantRelation', 'reserveOwner'];

test('HTD1 TurnDoor_OneReading — las puertas del turno leen con turnView y reparten la reserva con reserveRelation', () => {
  const doors = [
    [HT_FILE, 'take'],
    [HT_FILE, 'grant'],
    [HT_FILE, 'besidePass'],
    [HOOK_FILE, 'lectores'],
    [HOOK_FILE, 'decidir'],
    [COORD_FILE, 'passBlockingTurn'],
  ];
  const own = doors.filter(([f, n]) => OWN_READS.test(body(f, n)) || HAND_OWNERSHIP.test(body(f, n))).map(([f, n]) => `${path.basename(f)} ${n}`);
  assert.deepStrictEqual(own, [], `estas puertas leen el turno o reparten la reserva por su lado: ${own.join(' · ')}`);
  // fuera de las reglas, ningún renglón de los tres archivos decide a mano de quién es la reserva o el «arrancá»: tampoco
  // reserve, releaseReserve ni la fila y los avisos de la coordinadora
  const hand = [];
  for (const f of [HT_FILE, HOOK_FILE, COORD_FILE]) {
    let src = fs.readFileSync(f, 'utf8');
    // las reglas, fuera: su definición es el lugar de comparar `.to`
    if (f === HT_FILE) for (const r of RULES) src = src.replace(new RegExp(`^(function ${r}\\(|const ${r} = )[\\s\\S]*?\\n(?=\\S)`, 'm'), '\n');
    src.split('\n').forEach((line, i) => {
      if (HAND_OWNERSHIP.test(line) && !/^\s*(\/\/|\*)/.test(line)) hand.push(`${path.basename(f)}: ${line.trim().slice(0, 80)}`);
    });
  }
  assert.deepStrictEqual(hand, [], `estos renglones reparten la reserva o el «arrancá» a mano: ${hand.join(' · ')}`);
  assert.strictEqual(typeof HT.turnView, 'function', 'heavy-turn.js exporta turnView, la única lectura del turno');
  assert.strictEqual(typeof HT.reserveRelation, 'function', 'heavy-turn.js exporta reserveRelation, la única regla de para quién es la reserva');
});

// cada puerta vista desde una sesión, sobre la misma máquina
function doors(m, sid, { suites = 5 } = {}) {
  const env = { CLAUDE_CODE_SESSION_ID: sid };
  const take = HT.take({ home: m.home, arnes: m.arnes, env, pid: process.pid, what: 'suites.json', queue: false });
  if (take.taken) HT.release({ home: m.home, pid: process.pid });
  const beside = HT.besidePass({ home: m.home, arnes: m.arnes, env, suites, readMemory: () => ({ pct: 90 }) });
  return { take: take.ok, beside: beside.ok, besideOfReserve: Boolean(beside.reserve) };
}
// la memoria de juguete: debajo del piso no hay segundo lugar al lado de una reserva (T-1015), como antes
function grantTo(m, to, pct = 20) {
  const r = HT.grant({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, to, priorityHead: null, readMemory: () => ({ pct }) });
  try { fs.unlinkSync(path.join(stateDir(m.home), 'coordination', 'suite-grant.json')); } catch { /* no se dio */ }
  return r.ok;
}
function passHook(m, sid) {
  // el gancho lee la coordinadora del entorno del proceso: el rol se prende a mano, como en las pruebas del turno
  const saved = process.env.TYCON_SUITE_TURN;
  process.env.TYCON_SUITE_TURN = '1';
  try {
    const r = G.responder({ tool_name: 'Workflow', tool_input: {}, session_id: sid }, {}, () => ({ ...G.lectores(m.home, Date.now()), anotarEspera: () => false, salirDeLaFila: () => true }));
    return r ? r.fila.status : 'fuera';
  } finally {
    if (saved === undefined) delete process.env.TYCON_SUITE_TURN; else process.env.TYCON_SUITE_TURN = saved;
  }
}

test('HTD2 TurnDoor_SameAnswers — la reserva para el pase de Uma, vista por cada puerta y cada sesión, da lo de siempre', () => {
  const m = toy();
  const r = HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'pase adversarial', to: 's-uma', priorityHead: null });
  assert.strictEqual(r.ok, true, r.message);
  // Uma, la dueña: toma, corre al lado sin nada que la frene, y su pase va con turno
  assert.deepStrictEqual(doors(m, 's-uma'), { take: true, beside: true, besideOfReserve: false });
  assert.strictEqual(grantTo(m, 's-uma'), true);
  assert.strictEqual(passHook(m, 's-uma'), 'con-turno');
  // Otra: no toma, su portón chico corre al lado de lo reservado y el grande no, no recibe el «arrancá» y su pase frena
  assert.deepStrictEqual(doors(m, 's-otra'), { take: false, beside: true, besideOfReserve: true });
  assert.strictEqual(doors(m, 's-otra', { suites: 100 }).beside, false);
  assert.strictEqual(grantTo(m, 's-otra'), false);
  assert.strictEqual(passHook(m, 's-otra'), 'freno');
  // la coordinadora que la puso: take la deja pasar y besidePass la ve al lado de lo reservado (dos reglas: hoy es así)
  assert.deepStrictEqual(doors(m, COORD), { take: true, beside: true, besideOfReserve: true });
  assert.strictEqual(doors(m, COORD, { suites: 100 }).beside, false);
  assert.strictEqual(passHook(m, COORD), 'fuera');
});

test('HTD4 TurnDoor_ExportsBeforeCommand — heavy-turn.js y coordination.js exportan antes de correr su comando', () => {
  // se cargan uno al otro: el que corre como programa con el comando antes de exportar le da al otro un módulo vacío, y
  // la coordinadora en owner-wait no veía el pase en vuelo y daba el turno encima de él
  for (const f of [HT_FILE, COORD_FILE]) {
    const src = fs.readFileSync(f, 'utf8');
    const exp = src.search(/^module\.exports = /m);
    // el comando: la llamada a main con los argumentos (el control de la versión de Node del principio no es el comando)
    const cmd = src.search(/main\(process\.argv\.slice\(2\)\)/);
    assert.ok(exp >= 0 && cmd >= 0, `${path.basename(f)}: exportaciones y comando`);
    assert.ok(exp < cmd, `${path.basename(f)} corre su comando antes de exportar`);
  }
});

test('HTD3 TurnDoor_CoordinatorOwnReserve — la reserva de la coordinadora para lo suyo frena a las demás, a ella no', () => {
  const m = toy();
  const r = HT.reserve({ home: m.home, arnes: m.arnes, env: { CLAUDE_CODE_SESSION_ID: COORD }, what: 'revisores', priorityHead: null });
  assert.strictEqual(r.ok, true, r.message);
  assert.deepStrictEqual(doors(m, COORD), { take: true, beside: true, besideOfReserve: false });
  assert.deepStrictEqual(doors(m, 's-uma'), { take: false, beside: true, besideOfReserve: true });
  assert.strictEqual(grantTo(m, 's-uma'), false);
  // con la memoria en el piso, el «arrancá» es el segundo lugar al lado de la reserva (T-1015)
  assert.strictEqual(grantTo(m, 's-uma', 90), true);
  assert.strictEqual(passHook(m, 's-uma'), 'freno');
});
