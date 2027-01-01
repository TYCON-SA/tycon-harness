#!/usr/bin/env node
'use strict';
/**
 * adversarial-verdict.test.js — una lente cuenta medida si en su carpeta quedó registro de algo corrido en este pase
 * (T-820, T-873).
 *
 * La palabra del cazador no decide: uno que corrió pruebas y escribió `sin_medir` por lo que no alcanzó a cubrir cuenta
 * «medida, sin cubrir», con su motivo a la vista; uno que sólo dejó su nota no cuenta, aunque diga que está limpia. Lo que
 * prueba que corrió algo es el registro del laboratorio (`runs.jsonl`), su conteo, o una sonda guardada, siempre de este
 * pase. Al que dice que no corrió nada se lo relanza una vez, a él solo.
 *
 * Nunca toca la casa real: cada caso corre con un HOME falso y un doble del cazador (TYCON_WFLITE_AGENT_CMD).
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adversarial-verdict.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { fakeHomeEnv } = require('./lib/fake-home.js');

const SCRIPTS = path.join(__dirname, '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const WFLITE = path.join(SCRIPTS, 'workflow-lite.js');
const GUION = path.join(SCRIPTS, 'adversarial-verify.workflow.js');
const VERDICT = path.join(SCRIPTS, 'lib', 'adversarial-verdict.js');
const BASE = '0123456789abcdef0123456789abcdef01234567';
const CONSTANCIA = 'cd /tmp/lab && node --test probe.test.js\n✔ recorre las ramas anidadas (2 ms)\n✔ ningún caso queda afuera (1 ms)\n';

const DEL_ENTORNO = ['TYCON_NO_DEEP_REVIEW', 'DOD_BYPASS', 'TYCON_5B_EARLY', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'STOP_AUTONOMY',
  'TYCON_MUTATION_CHECK', 'TYCON_ADVERSARIAL_RESULT_GATE', 'TYCON_WFLITE_AGENT_CMD', 'TYCON_5B_GROUP', 'TYCON_WFLITE_JOBS'];
const entorno = (home, extra) => {
  const env = { ...process.env };
  for (const k of DEL_ENTORNO) delete env[k];
  return { ...env, ...fakeHomeEnv(home), ...(extra || {}) };
};
// las lentes del guion, leídas de él: clave y el renglón «LENTE: …» con que el doble reconoce a cada cazador
const LENTES = [...fs.readFileSync(GUION, 'utf8').matchAll(/key: '([a-z-]+)',\s*\n\s*prompt: `(LENTE: [^.]{8,40})/g)].map((m) => ({ key: m[1], marca: m[2] }));
const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const carpetaDeLaLente = (dir, key) => path.join(dir, 'step-05b-probes', `caza-${key}`);

/**
 * El doble del cazador. `cfg[<lente>]`: { sin_medir, no_cubierto, corridas, sonda (guarda probe.js.txt), conteo
 * ({ pruebas, cortado }) y registro ([{ kind, pruebas, … }]), lo que deja el laboratorio, y `otra` (lo mismo, para su
 * segunda vuelta) }. Toda lente contesta sin hallazgos, con la base pedida y su constancia guardada; la que el caso no
 * nombra guarda una sonda.
 */
function doble(dir, cfg) {
  const cfgPath = path.join(dir, 'cfg.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ cfg, lentes: LENTES, base: BASE, dir, constancia: CONSTANCIA }));
  const stub = path.join(dir, 'stub.js');
  fs.writeFileSync(stub, `
const fs = require('fs');
const path = require('path');
const c = JSON.parse(fs.readFileSync(process.env.STUB_CONFIG, 'utf8'));
const p = process.env.TYCON_WFLITE_PROMPT || '';
const lente = c.lentes.find((l) => p.includes(l.marca));
if (!lente) process.exit(1);
fs.mkdirSync(process.env.STUB_PROMPTS, { recursive: true });
fs.writeFileSync(path.join(process.env.STUB_PROMPTS, 'hunt-' + lente.key + (/SEGUNDA VEZ/.test(p) ? '-2' : '') + '.txt'), p);
// la segunda vuelta de una lente (el pedido lo dice) contesta con «otra», si el caso la trae
const vuelta = /SEGUNDA VEZ/.test(p) ? 2 : 1;
fs.appendFileSync(path.join(process.env.STUB_PROMPTS, 'vueltas.txt'), lente.key + ' ' + vuelta + '\\n');
const deLaLente = c.cfg[lente.key] || { sonda: true };
const o = vuelta === 2 && deLaLente.otra ? deLaLente.otra : deLaLente;
// con barras normales, como la da el pedido: el guion compara el texto de la carpeta, también en Windows
const suya = c.dir + '/step-05b-probes/caza-' + lente.key;
fs.mkdirSync(suya, { recursive: true });
fs.writeFileSync(path.join(suya, 'COMO-SE-CORRIO.txt'), c.constancia);
if (o.sonda) fs.writeFileSync(path.join(suya, 'probe.js.txt'), typeof o.sonda === 'string' ? o.sonda : 'const assert = require("assert"); assert.equal(1, 1);\\n');
// stable-data: el registro lleva la hora real porque se compara contra la fecha real del resultado del pase
if (o.registro) fs.writeFileSync(path.join(suya, 'runs.jsonl'), o.registro.map((x) => JSON.stringify({ kind: 'test', comando: 'node --test a.test.js', codigo: 0, cortado: false, at: new Date().toISOString(), ...x })).join('\\n') + '\\n');
if (o.conteo) fs.writeFileSync(path.join(suya, 'conteo-de-las-pruebas.json'), JSON.stringify({ codigo: 0, comando: 'node --test', at: new Date().toISOString(), ...o.conteo }));
const resp = { lens: lente.key, base: c.base, findings: [], probe_dir: suya };
if (o.sin_medir !== undefined) resp.sin_medir = o.sin_medir;
if (o.no_cubierto !== undefined) resp.no_cubierto = o.no_cubierto;
if (o.corridas !== undefined) resp.corridas = o.corridas;
if (o.puntos !== undefined) resp.puntos = o.puntos;
console.log(JSON.stringify(resp));
`);
  const prompts = path.join(dir, 'pedidos');
  return { env: { TYCON_WFLITE_AGENT_CMD: `${process.execPath} ${stub}`, STUB_CONFIG: cfgPath, STUB_PROMPTS: prompts }, prompts };
}

/** Corre el guion con workflow-lite.js: { status, stderr, result }. */
function correrPase(dir, cfg, { args: masArgs = {}, env: masEnv = {} } = {}) {
  const { env: delDoble, prompts } = doble(dir, cfg);
  const env = { ...delDoble, ...masEnv };
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  const out = path.join(dir, 'step-05b-adversarial.json');
  const args = { repo: dir, files: ['scripts/x.js'], runDir: dir, model: 'sonnet', base: BASE, ...masArgs };
  const r = spawnSync(process.execPath, [WFLITE, GUION, '--args', JSON.stringify(args), '--out', out],
    { encoding: 'utf8', env: entorno(home, { TYCON_WFLITE_JOBS: '6', ...env }), cwd: dir, timeout: 60000 });
  let result = null;
  try { result = JSON.parse(fs.readFileSync(out, 'utf8')); } catch (_e) { result = null; }
  return { status: r.status, stderr: r.stderr || '', result, prompts };
}
const lente = (r, k) => r.result.lentes.find((l) => l.lens === k);
/** Las vueltas que corrió el cazador de una lente: ['1'] o ['1', '2']. */
const vueltasDe = (r, k) => fs.readFileSync(path.join(r.prompts, 'vueltas.txt'), 'utf8').split('\n').filter((l) => l.startsWith(`${k} `)).map((l) => l.split(' ')[1]);

test('T-820 el guion trae sus seis lentes', () => {
  assert.equal(LENTES.length, 6);
});

// 🔴 Falla con: un cazador que corrió pruebas y dijo qué no cubrió, contado como lente sin medir.
test('T-820 NoCubiertoConSonda_CuentaMedida @T-820', () => {
  const dir = tmp('adv820-a-');
  const k = LENTES[0].key;
  const r = correrPase(dir, { [k]: { sonda: true, no_cubierto: 'la herramienta\n de punta a punta' } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.result.medido, true);
  assert.equal(lente(r, k).estado, 'medida');
  assert.equal(lente(r, k).no_cubierto, 'la herramienta de punta a punta', 'en un renglón');
  assert.deepEqual(r.result.no_cubierto, { [k]: 'la herramienta de punta a punta' });
  assert.match(r.stderr, /medida, sin cubrir — [a-z-]+: la herramienta de punta a punta/);
  assert.ok(r.result.sin_probar.includes(`· ${k} dice que no cubrió: la herramienta de punta a punta`), 'y arriba de todo');
  // el pedido separa «no probé nada» de «probé y esto no lo cubrí»
  const pedido = fs.readFileSync(path.join(r.prompts, `hunt-${k}.txt`), 'utf8');
  assert.match(pedido, /no_cubierto/);
  assert.match(pedido, /NI UN CASO DE ESTA LENTE/);
});

test('T-820 NoCubiertoConElConteoDelLaboratorio_CuentaMedida; cortado no @T-820', () => {
  const k = LENTES[1].key;
  const ok = correrPase(tmp('adv820-b-'), { [k]: { conteo: { pruebas: 3, cortado: false }, no_cubierto: 'los repos hermanos' } });
  assert.equal(lente(ok, k).estado, 'medida', ok.stderr);
  const cortado = correrPase(tmp('adv820-c-'), { [k]: { conteo: { pruebas: 3, cortado: true }, no_cubierto: 'los repos hermanos' } });
  assert.equal(lente(cortado, k).estado, 'sin-medir');
  assert.match(lente(cortado, k).motivo, /sólo su nota/);
  const cero = correrPase(tmp('adv820-c0-'), { [k]: { conteo: { pruebas: 0, cortado: false }, no_cubierto: 'los repos hermanos' } });
  assert.equal(lente(cero, k).estado, 'sin-medir', 'el laboratorio sin pruebas corridas no alcanza');
});

// 🔴 Falla con: «no_cubierto: casi todo» con sólo la constancia (miró el diff y se le acabó el tiempo) contado como medida.
test('T-820 NoCubiertoSinPruebaCorrida_SinMedir @T-820', () => {
  const k = LENTES[2].key;
  const r = correrPase(tmp('adv820-d-'), { [k]: { no_cubierto: 'casi todo' } });
  assert.equal(r.result.medido, false);
  assert.equal(lente(r, k).estado, 'sin-medir');
  assert.match(lente(r, k).motivo, /sólo su nota/);
  assert.equal(r.result.no_cubierto, undefined, 'una lente sin medir no lleva lo no cubierto al resultado');
});

// 🔴 Falla con: un cazador que corrió pruebas en este pase y escribió `sin_medir` por lo que no alcanzó, contado como
// lente sin medir (la palabra del cazador mandaba sobre lo corrido).
test('T-820 SinMedirConRegistro_CuentaMedidaSinCubrir_ConSuMotivo @T-820', () => {
  const k = LENTES[3].key;
  // cuatro archivos de prueba en verde y un repo de cuatro sin recorrer
  const registro = [4, 7, 2, 9].map((pruebas, i) => ({ pruebas, comando: `node --test ${i}.test.js` }));
  const r = correrPase(tmp('adv820-e-'), { [k]: { registro, corridas: 4, sin_medir: 'me faltaron tres de los cuatro repos' } });
  assert.equal(lente(r, k).estado, 'medida', r.stderr);
  assert.equal(lente(r, k).no_cubierto, 'me faltaron tres de los cuatro repos');
  assert.equal(lente(r, k).motivo, undefined, 'una lente medida no lleva motivo de sin medir');
  assert.deepEqual(r.result.no_cubierto, { [k]: 'me faltaron tres de los cuatro repos' });
  assert.deepEqual(r.result.lentes_sin_medir, []);
  assert.equal(r.result.medido, true);
  assert.ok(!r.result.aviso, 'el aviso de «no medido» no queda en un pase medido');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(lente(r, k).pruebas.n, 22, 'el conteo suma las cuatro corridas, no sólo la última');
  // corrió algo: no se lo relanza
  assert.deepEqual(vueltasDe(r, k), ['1']);
});

test('T-820 DosSondasRegistradasYNingunArchivoDePrueba_CuentaMedida @T-820', () => {
  const k = LENTES[4].key;
  const registro = [{ kind: 'probe', pruebas: null, mostro: true }, { kind: 'probe', pruebas: null, codigo: 1, mostro: true }];
  const r = correrPase(tmp('adv820-h-'), { [k]: { registro } });
  assert.equal(lente(r, k).estado, 'medida', r.stderr);
  // una sonda que no mostró nada no prueba nada
  const muda = correrPase(tmp('adv820-h2-'), { [k]: { registro: [{ kind: 'probe', pruebas: null, mostro: false }] } });
  assert.equal(lente(muda, k).estado, 'sin-medir');
});

// 🔴 Falla con: una lente limpia que sólo dejó su nota, sin nada corrido, contada como medida.
test('T-820 LimpiaConSoloLaNota_SinMedir @T-820', () => {
  const k = LENTES[5].key;
  const r = correrPase(tmp('adv820-i-'), { [k]: {} });
  assert.equal(lente(r, k).estado, 'sin-medir');
  assert.match(lente(r, k).motivo, /sólo su nota/);
  assert.equal(r.result.medido, false);
  assert.equal(r.status, 3);
});

// 🔴 Falla con: la corrida cortada por el tope, la de cero pruebas o la de un pase anterior contadas como lo que se corrió.
test('T-820 CorridaCortadaConCeroODeOtroPase_NoCuenta @T-820', () => {
  const { medicionDelResultado } = require(VERDICT);
  const k = LENTES[0].key;
  const casos = {
    cortada: { pruebas: 5, cortado: true }, cero: { pruebas: 0 }, desconocida: { pruebas: null },
    vieja: { pruebas: 5, at: '2026-01-01T00:00:00.000Z' }, 'sin hora': { pruebas: 5, at: null },
  };
  for (const [nombre, x] of Object.entries(casos)) {
    const dir = tmp('adv820-j-');
    const obj = medidoEnParte(dir, { sonda: false });
    delete obj.lentes[0].no_cubierto;
    fs.writeFileSync(path.join(carpetaDeLaLente(dir, k), 'runs.jsonl'), `${JSON.stringify({ kind: 'test', comando: 'node --test a.test.js', codigo: 0, cortado: false, at: new Date().toISOString(), ...x })}\n`);
    const m = medicionDelResultado(obj, { resultado: path.join(dir, 'step-05b-adversarial.json'), repo: dir, desde: Date.now() - 60000 });
    assert.deepEqual(m.lentes_sin_medir, [k], nombre);
  }
});

// 🔴 Falla con (hallazgo 22 de la revisión): el conteo que dejó un pase anterior en la misma carpeta respalda lo que el
// cazador dice ahora.
test('T-820 ElConteoDeUnPaseAnterior_NoRespalda @T-820', () => {
  const { medicionDelResultado } = require(VERDICT);
  const dir = tmp('adv820-k-');
  const k = LENTES[0].key;
  const obj = medidoEnParte(dir, { sonda: false });
  const conteo = path.join(carpetaDeLaLente(dir, k), 'conteo-de-las-pruebas.json');
  const opts = { resultado: path.join(dir, 'step-05b-adversarial.json'), repo: dir, desde: Date.now() - 60000 };
  const con = (at) => { fs.writeFileSync(conteo, JSON.stringify({ comando: 'node --test', codigo: 0, pruebas: 5, cortado: false, at })); return medicionDelResultado(obj, opts); };
  assert.deepEqual(con(new Date(Date.now() - 2 * 3600 * 1000).toISOString()).lentes_sin_medir, [k]);
  assert.deepEqual(con(new Date().toISOString()).lentes_sin_medir, []);
});

// 🔴 Falla con (hallazgo 23): el corredor estricto obliga a llenar el campo, y «nada» sale como algo sin cubrir.
test('T-820 UnRellenoEsVacio @T-820', () => {
  const relleno = ['nada', 'Ninguno.', 'n/a', '-', 'no aplica', ' '];
  const cfg = Object.fromEntries(LENTES.map((l, i) => [l.key, { sonda: true, no_cubierto: relleno[i], sin_medir: relleno[i] }]));
  const r = correrPase(tmp('adv820-l-'), cfg);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.result.medido, true);
  assert.equal(r.result.no_cubierto, undefined);
  assert.ok(r.result.lentes.every((l) => l.no_cubierto === undefined));
  assert.match(fs.readFileSync(path.join(r.prompts, `hunt-${LENTES[0].key}.txt`), 'utf8'), /cubriste toda la lente[^.]*vacío/);
});

// ─────────────────────────────── El que no corrió nada (T-873) ───────────────────────────────

// 🔴 Falla con: un cazador que sólo leyó el diff deja su lente sin medir, y hay que repetirla a mano.
test('T-873 SoloLeyo_SeRelanzaUnaVez_AElSolo @T-873', () => {
  const k = LENTES[1].key;
  const r = correrPase(tmp('adv873-a-'), { [k]: { corridas: 0, sin_medir: 'sólo leí el diff', otra: { sonda: true, corridas: 1 } } });
  assert.deepEqual(vueltasDe(r, k), ['1', '2']);
  for (const l of LENTES.filter((x) => x.key !== k)) assert.deepEqual(vueltasDe(r, l.key), ['1'], l.key);
  assert.equal(lente(r, k).estado, 'medida', r.stderr);
  assert.equal(lente(r, k).no_cubierto, undefined);
  assert.equal(r.status, 0, r.stderr);
  const pedido = fs.readFileSync(path.join(r.prompts, `hunt-${k}-2.txt`), 'utf8');
  assert.match(pedido, /no corriste nada/);
});

test('T-873 SiRepite_QuedaSinMedir_YNoHayTerceraVuelta @T-873', () => {
  const k = LENTES[2].key;
  const r = correrPase(tmp('adv873-b-'), { [k]: { corridas: 0, sin_medir: 'sólo leí el diff' } });
  assert.deepEqual(vueltasDe(r, k), ['1', '2']);
  assert.equal(lente(r, k).estado, 'sin-medir');
  assert.match(lente(r, k).motivo, /no midió: sólo leí el diff/);
  assert.equal(r.result.medido, false);
});

test('T-873 ElPedidoExigeCorrerAlgoAntesDeConcluir @T-873', () => {
  const r = correrPase(tmp('adv873-c-'), {}, { args: { laboratorio: path.join(SCRIPTS, 'hunter-lab.js') } });
  const pedido = fs.readFileSync(path.join(r.prompts, `hunt-${LENTES[0].key}.txt`), 'utf8');
  assert.match(pedido, /ANTES DE CONCLUIR, CORRÉ ALGO/);
  // en Windows el guion va entre comillas (adversarial-verify.workflow.js)
  assert.match(pedido, /hunter-lab\.js'? probe <laboratorio> --out/);
});

// ─────────────────────────────── Anotar el pase ───────────────────────────────

function estado(home) { return path.join(home, '.claude', '.tycon-pipeline'); }
function lineas(home, nombre) {
  const p = path.join(estado(home), nombre);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}
function conMarcador(home, sid) {
  fs.mkdirSync(path.join(estado(home), 'active'), { recursive: true });
  fs.writeFileSync(path.join(estado(home), 'active', `${sid}.json`), JSON.stringify({
    storyId: 'A', storyPath: 'specs/a.md', repoPath: '/tmp/repo', sessionId: sid, startedAt: '2026-07-30T10:00:00.000Z', lastTouch: '2026-07-30T10:00:00.000Z',
    stepsCompleted: [0, 1, 2, 3, 4], stepsPending: [5], filesTouched: [], iterations: {}, fileEvents: [],
  }));
}
function anotar(home, sid, cuerpo) {
  const p = path.join(home, 'step-05b-adversarial.json');
  fs.writeFileSync(p, JSON.stringify(cuerpo));
  return spawnSync(process.execPath, [MARKER, 'mark-adversarial-result', '0', '--type', '5b', '--result', p],
    { encoding: 'utf8', env: entorno(home, { CLAUDE_CODE_SESSION_ID: sid }), cwd: os.tmpdir() });
}
/** Un pase medido y limpio con la constancia de cada lente; la primera, medida en parte con una sonda guardada. */
function medidoEnParte(home, { sonda = true } = {}) {
  const lentes = LENTES.map((l) => {
    const d = carpetaDeLaLente(home, l.key);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'COMO-SE-CORRIO.txt'), CONSTANCIA);
    if (l.key !== LENTES[0].key) fs.writeFileSync(path.join(d, 'probe.js.txt'), 'assert.equal(1, 1) // la sonda\n');
    return { lens: l.key, estado: 'medida', count: 0, base: BASE, probe_dir: d };
  });
  if (sonda) fs.writeFileSync(path.join(carpetaDeLaLente(home, LENTES[0].key), 'probe.js.txt'), 'assert.equal(1, 1) // la sonda\n');
  lentes[0].no_cubierto = 'la herramienta de punta a punta';
  return { confirmed: [], lentes, lentes_sin_medir: [], detalle: [], medido: true };
}

test('T-820 Anotar_ElRegistroYElCierreDicenLoNoCubierto @T-820', () => {
  const home = tmp('adv820-f-');
  conMarcador(home, 't820f');
  const r = anotar(home, 't820f', medidoEnParte(home));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /[a-z-]+ dice que no cubrió: la herramienta de punta a punta/);
  const l = lineas(home, 'gates.log').find((x) => x.name === 'adversarial-pass');
  assert.equal(l.veredicto, 'listo');
  assert.deepEqual(l.no_cubierto, { [LENTES[0].key]: 'la herramienta de punta a punta' });
});

// ─────────────────────────────── Lo que la revisión no probó (T-2570, T-2585) ───────────────────────────────

const SESION = 'ses-honesta-2570';
const MARCA_FRENO = 'PreToolUse:Bash hook error: [command hook 3]: ⛔ HISTORIA ESCRITA POR CONSOLA\n\n  una.md';
const usa = (id, name, input) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const contesta = (id, content, falla = false) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: falla }] } });
const LANZADO = '2026-07-30T10:00:00.000Z';
/**
 * Los registros de `cuantos` agentes de la revisión de `dir`, con su lanzamiento anotado en la ejecución de la sesión (salvo
 * con `sinLanzamiento`); `pasos[i]`, lo que hizo el agente i además de leer su pedido.
 */
function registros(home, dir, cuantos, pasos = {}, { sinLanzamiento = false } = {}) {
  const d = path.join(home, '.claude', 'projects', '-casa-de-prueba', SESION, 'subagents', 'workflows', 'wf_prueba');
  fs.mkdirSync(d, { recursive: true });
  if (!sinLanzamiento) {
    conMarcador(home, SESION);
    const marcador = path.join(estado(home), 'active', `${SESION}.json`);
    fs.writeFileSync(marcador, JSON.stringify({ ...JSON.parse(fs.readFileSync(marcador, 'utf8')), adversarial: { runId: 'wf_prueba', launchedAt: LANZADO } }));
  }
  for (let i = 0; i < cuantos; i += 1) {
    const pedido = { type: 'user', message: { role: 'user', content: `Tu carpeta: ${dir}/step-05b-probes/caza-x` } };
    fs.writeFileSync(path.join(d, `agent-a${i}.jsonl`), [pedido, ...(pasos[i] || [])].map((x) => JSON.stringify(x)).join('\n') + '\n');
    fs.writeFileSync(path.join(d, `agent-a${i}.meta.json`), JSON.stringify({ description: `hunt:mirada-${i}` }));
  }
}
const CON_SESION = { env: { CLAUDE_CODE_SESSION_ID: SESION } };

// 🔴 Falla con: una revisión «medida» que no miró el instalador y no lo dice; un punto dado por probado sin su prueba;
// una negativa que el agente no contó.
test('T-2570 LoNoProbado_PrimeroEnElResultado: puntos, archivos y negativas; medido no cambia @T-2570 @T-2585', () => {
  const dir = tmp('adv2570-a-');
  registros(path.join(dir, 'home'), dir, 6, { 2: [
    usa('u1', 'Bash', { command: `cd /tmp/tycon-lab.AbC123 && sed -i 's/a/b/' sonda.js` }), contesta('u1', MARCA_FRENO, true),
    usa('u2', 'Write', { file_path: '/tmp/tycon-lab.AbC123/sonda.js' }), contesta('u2', 'ok')] });
  const [k0, k1, k2] = LENTES.map((l) => l.key);
  const r = correrPase(dir, {
    [k0]: { sonda: "const f = require('./lib/reglas.js');\n", puntos: [{ n: 1, probado: true, con: 'probe.js.txt' }] },
    [k1]: { sonda: true, puntos: [{ n: 2, probado: true, con: 'lo miré a mano' }] },
    [k2]: { sonda: true, puntos: [{ n: 3, probado: false, con: 'no me alcanzó el tiempo' }] },
  }, { ...CON_SESION, args: { files: ['lib/reglas.js', 'nube/instalar.sh', 'tests/reglas.test.js'],
    puntos: ['las reglas del cliente Zutano', 'el instalador', 'la versión', 'la guardia'] } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.result.medido, true, 'sólo informa');
  assert.equal(Object.keys(r.result)[0], 'sin_probar', 'lo primero del archivo');
  const dice = r.result.sin_probar.join('\n');
  assert.match(dice, /Punto 1, «las reglas del cliente Zutano»: probado con probe\.js\.txt/);
  assert.match(dice, /Punto 2, «el instalador»: no probado: su mirada dice que sí \(«lo miré a mano»\) y no hay una prueba guardada/);
  assert.match(dice, /Punto 3, «la versión»: no probado: no me alcanzó el tiempo/);
  assert.match(dice, /Punto 4, «la guardia»: no probado: su mirada no lo contestó/);
  assert.match(dice, /nombran 1 de 2 archivos del cambio \(reglas\.js\)$/m, 'las pruebas del cambio no se cuentan');
  assert.match(dice, /1 negativa; en 1 el agente volvió enseguida/);
  assert.match(dice, /hunt:mirada-2: ⛔ HISTORIA ESCRITA POR CONSOLA → siguió con Write sobre sonda\.js/);
  // cada punto va a una sola mirada, y todas reciben qué hacer ante un freno
  const pedido = (k) => fs.readFileSync(path.join(r.prompts, `hunt-${k}.txt`), 'utf8');
  assert.match(pedido(k1), /Punto 2: el instalador/);
  assert.doesNotMatch(pedido(k0), /el instalador/);
  for (const l of LENTES) assert.match(pedido(l.key), /SI UN FRENO TE NIEGA ALGO, pará esa parte[\s\S]*No imprimas el ambiente/);
});

// 🔴 Falla con: un registro que falta contado como cero negativas.
test('T-2585 SinLosRegistros_NoSe_NuncaCero @T-2585', () => {
  for (const cuantos of [0, 2]) {
    const dir = tmp('adv2585-b-');
    registros(path.join(dir, 'home'), dir, cuantos);
    const dice = correrPase(dir, {}, CON_SESION).result.sin_probar.join('\n');
    assert.match(dice, new RegExp(`Frenos: no sé cuántas negativas hubo: leí el registro de ${cuantos} de 6 agentes`));
  }
  // otro ayudante de la misma sesión, aunque haya leído la carpeta de esta revisión, no es uno de sus agentes
  const dir = tmp('adv2585-c-');
  registros(path.join(dir, 'home'), '/otra/carpeta', 6, { 0: [usa('u1', 'Read', { file_path: `${dir}/step-05b-probes/caza-x/probe.js.txt` }), contesta('u1', 'ok')] });
  assert.match(correrPase(dir, {}, CON_SESION).result.sin_probar.join('\n'), /leí el registro de 0 de 6/);
});

// 🔴 Falla con: los registros de una revisión anterior de la misma sesión, que completan la cuenta de ésta y suman sus
// negativas; y «ningún freno» dicho sin saber cuántos agentes hubo o cuándo se lanzó.
test('T-2585 LoDeOtraRevision_NoCuenta_YSinSaberNoDiceNinguna @T-2585', () => {
  const V = require(VERDICT);
  const dir = tmp('adv2585-d-');
  registros(dir, dir, 6, { 0: [usa('u1', 'Bash', { command: 'x' }), contesta('u1', MARCA_FRENO, true)] });
  const viejo = path.join(dir, '.claude', 'projects', '-casa-de-prueba', SESION, 'subagents', 'workflows', 'wf_prueba', 'agent-a0.jsonl');
  const antes = new Date('2026-07-30T09:00:00.000Z');
  fs.utimesSync(viejo, antes, antes);
  const obj = { ...medidoEnParte(dir), archivos: [], probes_dir: `${dir}/step-05b-probes` };
  const frenos = (o, desde = Date.parse(LANZADO)) => V.loNoProbado({ ...obj, ...o }, { resultado: path.join(dir, 'r.json'), home: dir, sid: SESION, desde })
    .local.find((l) => l.startsWith('· Frenos')) || null;
  assert.equal(frenos({ agentes: 6 }), '· Frenos: no sé cuántas negativas hubo: leí el registro de 5 de 6 agentes');
  assert.equal(frenos({ agentes: 5 }), '· Frenos: ninguno negó nada (5 agentes)', 'con los cinco de ésta, ninguna');
  // un registro con un renglón cortado no se cuenta como leído: ahí pudo estar la negativa
  fs.appendFileSync(viejo.replace('agent-a0', 'agent-a1'), '{"type":"user","message":{"con');
  assert.match(frenos({ agentes: 5 }), /no sé .*leí el registro de 4 de 5/);
  assert.match(frenos({ agentes: 5 }, NaN), /no sé .*sin la hora del lanzamiento/);
  assert.match(frenos({}), /no sé .*no dice cuántos agentes se lanzaron/);
});

test('T-2570 LoPedidoProbadoYSinNegativas_LoDiceSinDecirTodoProbado @T-2570', () => {
  const dir = tmp('adv2570-d-');
  registros(path.join(dir, 'home'), dir, 6, { 0: [usa('u1', 'Bash', { command: 'grep hook log.txt' }), contesta('u1', MARCA_FRENO)] });
  const k = LENTES[0].key;
  const r = correrPase(dir, { [k]: { sonda: "require('./scripts/x.js')\n", puntos: [{ n: 1, probado: true, con: 'probe.js.txt' }] } }, { ...CON_SESION, args: { puntos: ['el orden'] } });
  assert.deepEqual(r.result.sin_probar, ['Lo que esta revisión probó y lo que no:', `· Punto 1, «el orden»: probado con probe.js.txt (${k})`,
    '· Archivos: las pruebas guardadas nombran 1 de 1 archivo del cambio (x.js)', '· Frenos: ninguno negó nada (6 agentes)']);
  // 🔴 Falla con: una mirada que no midió y el informe no lo dice
  const otro = tmp('adv2570-i-');
  registros(path.join(otro, 'home'), otro, 6);
  const sinMedir = correrPase(otro, { [k]: { sonda: "require('./scripts/x.js')\n" }, [LENTES[1].key]: { corridas: 0, sin_medir: 'sólo leí' } }, CON_SESION);
  assert.equal(sinMedir.result.medido, false);
  assert.match(sinMedir.result.sin_probar[1], /^· No quedó medida: .*sólo leí/);
});

// 🔴 Falla con: el texto de lo pedido o el comando de un agente en el renglón que va a un pedido público.
test('T-2570 AlAnotar_VaAlRegistroYAlPedido_SinLoPrivado @T-2570', () => {
  const home = tmp('adv2570-e-');
  const cuerpo = medidoEnParte(home);
  delete cuerpo.lentes[0].no_cubierto;
  cuerpo.lentes[1].puntos = [{ n: 1, punto: 'el cliente Zutano', probado: false, con: 'no llegué a Zutano' }];
  registros(home, home, 6, { 0: [usa('u1', 'Bash', { command: 'psql -h base.zutano.example' }), contesta('u1', 'Permission for this action was denied by the classifier.', true)] });
  const r = anotar(home, SESION, { ...cuerpo, archivos: ['lib/a.js'], agentes: 6, probes_dir: `${home}/step-05b-probes` });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /Punto 1, «el cliente Zutano»: no probado/, 'en la máquina, entero');
  const { sin_probar } = lineas(home, 'gates.log').find((x) => x.name === 'adversarial-pass');
  assert.match(sin_probar, /^sin probar 1 de 1 punto pedido \(1\); archivos: las pruebas guardadas nombran 0 de 1 archivo del cambio; frenos: 1 negativa; en 0 el agente/);
  assert.doesNotMatch(sin_probar, /zutano/i);
  assert.ok(r.stderr.includes(`Revisión a fondo: ${sin_probar}.`), 'el renglón para el pedido');
});

// 🔴 Falla con: un resultado que trae texto donde va un número, la carpeta de un repo o una ruta de la máquina, y sale en el
// pedido; una clave en el mensaje de un freno; un nombre de lente que abre otra carpeta.
test('T-2570 UnResultadoRaro_NoSacaNadaPrivado @T-2570', () => {
  const V = require(VERDICT);
  const dir = tmp('adv2570-k-');
  registros(dir, dir, 6, { 0: [usa('u1', 'Bash', { command: 'x' }), contesta('u1', 'PreToolUse:Bash hook error: [x]: ⛔ NO a token=zutano-123', true)] });
  const obj = medidoEnParte(dir);
  obj.lentes[1].puntos = [{ n: 'ticket de Zutano', punto: 'x', probado: false, con: 'y' }, null, { n: 2, punto: 'x', probado: false, con: 'y' }];
  obj.lentes.push({ lens: '../../zutano', estado: 'medida', puntos: [{ n: 9, punto: 'x', probado: true, con: 'probe.js.txt' }] });
  fs.writeFileSync(path.join(carpetaDeLaLente(dir, LENTES[0].key), 'probe.js.txt'), "require('/srv/zutano/repo/lib/b.js'); require('./a.js'); 'c.js'");
  const { local, pedido } = V.loNoProbado({ ...obj, agentes: 6, probes_dir: `${dir}/step-05b-probes`, archivos: ['(zutano-web) lib/a.js', '/srv/zutano/repo/lib/b.js', 'C:\\zutano\\c.js'] },
    { resultado: path.join(dir, 'r.json'), home: dir, sid: SESION, desde: Date.parse(LANZADO) });
  assert.match(pedido, /^sin probar 2 de 2 puntos pedidos \(\?, 2\); archivos: .* 3 de 3 .*\(a\.js, b\.js, c\.js\); frenos: 1 negativa/);
  assert.doesNotMatch(pedido, /zutano/i);
  assert.match(local.join('\n'), /⛔ NO a token=•/);
});

// 🔴 Falla con: un punto probado con un comando que corrió y no se reconoce, o con la prueba de otra mirada.
test('T-2570 ElPuntoProbado_PideSuPrueba: un comando registrado vale, un archivo enlazado de otra no @T-2570', () => {
  const V = require(VERDICT);
  const dir = tmp('adv2570-l-');
  const obj = medidoEnParte(dir);
  const [suya, deOtra] = [LENTES[0].key, LENTES[1].key].map((k) => carpetaDeLaLente(dir, k));
  fs.writeFileSync(path.join(suya, 'runs.jsonl'), renglon({ kind: 'probe', comando: 'node orden.js', mostro: true }));
  fs.writeFileSync(path.join(deOtra, 'otra.js.txt'), 'assert.equal(1, 1)\n');
  fs.linkSync(path.join(deOtra, 'otra.js.txt'), path.join(suya, 'otra.js.txt'));
  obj.lentes[0].puntos = [{ n: 1, punto: 'el orden', probado: true, con: 'node orden.js' }, { n: 2, punto: 'la otra', probado: true, con: 'otra.js.txt' }];
  const { local, pedido } = V.loNoProbado({ ...obj, archivos: [] }, { resultado: path.join(dir, 'r.json'), home: dir, sid: 'x' });
  assert.match(local.join('\n'), /Punto 1, «el orden»: probado con node orden\.js/);
  assert.match(local.join('\n'), /Punto 2, «la otra»: no probado/);
  assert.match(pedido, /^sin probar 1 de 2 puntos pedidos \(2\)/);
});

// 🔴 Falla con: las dos órdenes de la terminal, que escriben el bloque y sólo imprimen «resultado →».
test('T-2570 ComprobarYJuntar_LoImprimenPrimero @T-2570', () => {
  const dir = tmp('adv2570-j-');
  fs.mkdirSync(path.join(dir, 'home'));
  const [k] = LENTES.map((l) => l.key);
  const orden = (...args) => spawnSync(process.execPath, [VERDICT, ...args, '--out', path.join(dir, 'step-05b-adversarial.json')],
    { encoding: 'utf8', env: entorno(path.join(dir, 'home'), { CLAUDE_CODE_SESSION_ID: SESION }), cwd: dir });
  const escribir = (nombre, obj) => { const f = path.join(dir, nombre); fs.writeFileSync(f, JSON.stringify(obj)); return f; };
  const comun = { sellos: { '/r': 'a'.repeat(40) }, base_del_pase: { repo: '/r', base: BASE }, archivos: ['lib/a.js'] };
  const comprobado = orden('comprobar', escribir('crudo.json', { ...medidoEnParte(dir), ...comun }));
  assert.match(comprobado.stdout, /^Lo que esta revisión probó y lo que no:\n· Archivos: [\s\S]*\nadversarial-verdict: resultado → /, comprobado.stderr);
  const previo = { ...medidoEnParte(dir), ...comun };
  Object.assign(previo.lentes[0], { estado: 'sin-medir', motivo: 'se cortó' });
  const juntado = orden('juntar', escribir('previo.json', previo), escribir('repeticion-del-pase.json', { ...comun, confirmed: [], solo_lentes: [k], lentes: [{ ...medidoEnParte(dir).lentes[0] }] }));
  assert.match(juntado.stdout, /^Lo que esta revisión probó y lo que no:\n[\s\S]*\nadversarial-verdict: pase juntado → /, juntado.stderr);
});

// 🔴 Falla con: un archivo del cambio dado por nombrado porque la prueba trae un nombre parecido, su salida lo lista o un
// comando sólo lo leyó.
test('T-2570 QueArchivosNombranLasPruebas: el nombre entero, tal cual, y nada más @T-2570', () => {
  const { loNoProbado } = require(VERDICT);
  const dice = (archivos, sonda, comando) => {
    const dir = tmp('adv2570-f-');
    const obj = medidoEnParte(dir);
    const suya = carpetaDeLaLente(dir, LENTES[0].key);
    fs.writeFileSync(path.join(suya, 'probe.js.txt'), sonda);
    fs.writeFileSync(path.join(suya, 'probe.out.txt'), archivos.join('\n'));
    if (comando) fs.writeFileSync(path.join(suya, 'runs.jsonl'), renglon({ kind: 'probe', comando, mostro: true }));
    return loNoProbado({ ...obj, archivos }, { resultado: path.join(dir, 'r.json'), home: dir, sid: 'x' }).local.find((l) => l.startsWith('· Archivos'));
  };
  const nombra = (...x) => ((/\((.*)\)$/.exec(dice(...x)) || [])[1] || '').split(', ').filter(Boolean);
  for (const [archivo, sonda] of [['a.js', 'node a.js'], ['lib/a.js', "path.join(R, 'lib', 'a.js')"], ['lib/a.js', 'node C:\\repo\\lib\\a.js'], ['tools/x.sh', 'bash "$R/tools/x.sh"'], ['lib/ñandú.js', "require('./lib/ñandú.js')."], ['.env.example', 'cp .env.example x'], ['Makefile', 'make -f Makefile all']]) {
    assert.deepEqual(nombra([archivo], sonda), [path.basename(archivo)], sonda);
  }
  for (const [archivo, sonda] of [['a.js', 'node ña.js'], ['x.js', 'node x.js.bak'], ['a/foo.js', 'cd a/foo && node .'], ['src/Foo.cs', 'dotnet test --filter Foo'], ['src/Foo.cs', 'node Foo.md'], ['lib/site.js', "require('../lib/org-site.js')"]]) {
    assert.deepEqual(nombra([archivo], sonda), [], sonda);
  }
  assert.deepEqual(nombra(['src/pago.js', 'src/cobro.js'], '1', 'git diff --stat base -- src/pago.js src/cobro.js'), [], 'listarlos no es correrlos');
  assert.deepEqual(nombra(['src/pago.js'], '1', 'node src/pago.js'), ['pago.js'], 'un comando que lo corrió');
  assert.equal(dice(['a/x.ts', 'b/x.ts', 'c.ts'], './a/x.ts'), '· Archivos: las pruebas guardadas nombran 2 de 3 archivos del cambio (x.ts)', 'dos que se llaman igual: el nombre, sin decir cuál');
  assert.deepEqual(nombra(['lib/'], 'lib/ x'), [], 'un nombre vacío no es un nombre');
  // un texto de puros puntos: recortarlos del final de cada palabra tardaba minutos
  assert.deepEqual(nombra(['a.js'], `${'.'.repeat(1e6)}z; node a.js`), ['a.js']);
  const diez = Array.from({ length: 10 }, (_, i) => `m${i}.js`);
  assert.match(dice(diez, diez.join(' ')), /nombran 10 de 10 archivos del cambio \(m0\.js, .*, m7\.js y 2 más\)$/);
  assert.equal(dice([], '1'), '· Archivos: el cambio no trae código fuera de sus pruebas');
});

// 🔴 Falla con: una repetición lanzada sin los puntos, que borra del resultado lo que se había pedido mirar.
test('T-2570 AlJuntar_LosPuntosNoSePierden_YLosAgentesSeSuman @T-2570', () => {
  const V = require(VERDICT);
  const dir = tmp('adv2570-h-');
  const [k] = LENTES.map((l) => l.key);
  const comun = { sellos: { '/r': 'a'.repeat(40) }, base_del_pase: { repo: '/r', base: BASE } };
  const previo = { ...medidoEnParte(dir), ...comun, agentes: 7 };
  Object.assign(previo.lentes[0], { estado: 'sin-medir', motivo: 'se cortó', puntos: [{ n: 1, punto: 'el instalador', probado: false, con: 'su mirada no lo contestó' }] });
  const parte = { ...comun, confirmed: [], solo_lentes: [k], agentes: 1, lentes: [{ ...medidoEnParte(dir).lentes[0] }] };
  const { obj } = V.juntarRepeticion(previo, parte, { resultado: path.join(dir, 'step-05b-adversarial.json'), repo: dir, desde: 0 });
  assert.equal(obj.agentes, 8);
  assert.deepEqual(obj.lentes.find((l) => l.lens === k).puntos.map((p) => p.punto), ['el instalador']);
});

// 🔴 Falla con: el bloque nuevo contado como otro resultado, que da por vieja la prueba de una lente ya repetida.
test('T-2570 ElBloqueNoCambiaLaHoraDelResultado @T-2570', () => {
  const V = require(VERDICT);
  const dir = tmp('adv2570-g-');
  const obj = medidoEnParte(dir);
  const texto = (bloque) => `${JSON.stringify({ sin_probar: bloque, ...obj }, null, 1)}\n`;
  V.anotarEscrito(texto(['uno']), { stateDir: dir, ahora: '2026-12-30T04:00:00.000Z' });
  assert.equal(V.horaDeEscrito(texto(['otro', 'más']), { stateDir: dir }), Date.parse('2026-12-30T04:00:00.000Z'));
  assert.ok(Number.isNaN(V.horaDeEscrito(texto(['uno']).replace('"medido": true', '"medido": false'), { stateDir: dir })), 'un retoque de verdad sí');
});

test('T-820 Anotar_SinPruebaCorrida_NoMedido @T-820', () => {
  const home = tmp('adv820-g-');
  conMarcador(home, 't820g');
  const r = anotar(home, 't820g', medidoEnParte(home, { sonda: false }));
  assert.equal(r.status, 0, r.stderr);
  const l = lineas(home, 'gates.log').find((x) => x.name === 'adversarial-pass');
  assert.equal(l.veredicto, 'no-medido');
  assert.match(l.motivo_no_medido, /sólo su nota/);
  assert.equal(l.no_cubierto, undefined);
});

// 🔴 Falla con: el relleno leído de una forma en el guion (una caja sin `require`) y de otra al comprobar en disco.
test('T-820 ElRellenoEsElMismoEnLasDosCopias @T-820', () => {
  const copia = (f) => /^const RELLENO = (.+);$/m.exec(fs.readFileSync(f, 'utf8'));
  assert.ok(copia(GUION) && copia(VERDICT));
  assert.equal(copia(GUION)[1], copia(VERDICT)[1]);
});

// ─────────────────────────────── La revisión de Fable (H1, H2, H6, H7, H10, H12) ───────────────────────────────

// 🔴 Falla con (H1): un cazador que dice dos veces que no corrió nada, pero guardó el guion que no pudo correr, deja su
// lente medida y el pase en verde: un archivo guardado prueba que se escribió, no que corrió.
test('T-873 DijoQueNoCorrio_ConElGuionGuardado_SinMedir @T-873', () => {
  const k = LENTES[2].key;
  const r = correrPase(tmp('advF-h1a-'), { [k]: { sonda: true, corridas: 0, sin_medir: 'la herramienta no me dejó correr node' } });
  assert.deepEqual(vueltasDe(r, k), ['1', '2']);
  assert.equal(lente(r, k).estado, 'sin-medir', JSON.stringify(lente(r, k)));
  assert.equal(r.result.medido, false);
  assert.equal(r.status, 3);
  // limpia, con el guion guardado y diciendo que no corrió nada: tampoco
  const limpia = correrPase(tmp('advF-h1b-'), { [k]: { sonda: true, corridas: 0 } });
  assert.equal(lente(limpia, k).estado, 'sin-medir', JSON.stringify(lente(limpia, k)));
  // lo que registró el laboratorio sí vale, diga lo que diga
  const conRegistro = correrPase(tmp('advF-h1c-'), { [k]: { corridas: 0, registro: [{ pruebas: 3 }] } });
  assert.equal(lente(conRegistro, k).estado, 'medida', JSON.stringify(lente(conRegistro, k)));
});

/** Mide la lente 0 de un pase armado con `medidoEnParte`, después de dejar en su carpeta lo que diga `poner`. */
function medirLaPrimera(prefijo, poner, { quitarNoCubierto = true } = {}) {
  const { medicionDelResultado } = require(VERDICT);
  const dir = tmp(prefijo);
  const obj = medidoEnParte(dir, { sonda: false });
  if (quitarNoCubierto) delete obj.lentes[0].no_cubierto;
  poner(carpetaDeLaLente(dir, LENTES[0].key), dir, obj);
  return medicionDelResultado(obj, { resultado: path.join(dir, 'step-05b-adversarial.json'), repo: dir, desde: Date.now() - 60000 });
}
const renglon = (x) => `${JSON.stringify({ kind: 'test', comando: 'bash x.test.sh', codigo: 0, cortado: false, at: new Date().toISOString(), ...x })}\n`;

// 🔴 Falla con (H2): una suite de shell corrida con el laboratorio, cuyo conteo el contador no reconoce, no cuenta como
// algo corrido; la que corrió cero pruebas sigue sin contar.
test('T-820 SuiteSinConteoConocido_CuentaComoSonda @T-820', () => {
  const k = LENTES[0].key;
  const con = (x) => medirLaPrimera('advF-h2-', (d) => fs.writeFileSync(path.join(d, 'runs.jsonl'), renglon(x))).lentes_sin_medir;
  assert.deepEqual(con({ pruebas: null, mostro: true }), []);
  assert.deepEqual(con({ pruebas: null, mostro: false }), [k]);
  assert.deepEqual(con({ pruebas: 0, mostro: true }), [k]);
  assert.deepEqual(con({ pruebas: null, mostro: true, codigo: 127 }), [k]);
  // (A4) sin conteo y en rojo: «Cannot find module» no prueba que corrió algo
  assert.deepEqual(con({ pruebas: null, mostro: true, codigo: 1 }), [k]);
});

// 🔴 Falla con (H6): una segunda nota, o el .DS_Store que deja Finder, contados como sonda guardada; y una sonda de
// verdad, corta, que no cuenta.
test('T-820 SondaGuardada_EsUnArchivoConSuFormaDeSonda @T-820', () => {
  const k = LENTES[0].key;
  const con = (nombre, texto) => medirLaPrimera('advF-h6-', (d) => fs.writeFileSync(path.join(d, nombre), texto)).lentes_sin_medir;
  assert.deepEqual(con('notas.txt', 'leí el diff con cuidado y no vi nada raro en esta lente\n'), [k]);
  assert.deepEqual(con('hallazgos.md', '# Sin hallazgos en esta lente, revisado el diff entero\n'), [k]);
  assert.deepEqual(con('.DS_Store', 'Bud1'.repeat(40)), [k]);
  assert.deepEqual(con('probe.js.txt', 'assert(f([]))\n'), []);
  assert.deepEqual(con('probe.sh.txt', '  \n'), [k]);
});

// 🔴 Falla con (H10): el registro de otra lente, enlazado, contado como lo que corrió ésta.
test('T-820 ElRegistroEnlazado_NoCuenta @T-820', () => {
  const k = LENTES[0].key;
  for (const como of ['simbolico', 'duro']) {
    const m = medirLaPrimera('advF-h10-', (d, dir) => {
      const otra = path.join(carpetaDeLaLente(dir, LENTES[1].key), 'runs.jsonl');
      fs.writeFileSync(otra, renglon({ pruebas: 4 }));
      if (como === 'simbolico') fs.symlinkSync(otra, path.join(d, 'runs.jsonl')); else fs.linkSync(otra, path.join(d, 'runs.jsonl'));
    });
    assert.deepEqual(m.lentes_sin_medir, [k], como);
  }
});

// 🔴 Falla con (H7): con hallazgos, avisar qué no se cubrió bajaba la lente y callarlo la dejaba medida; y «no» o
// «todo cubierto» salían como algo sin cubrir.
test('T-820 LoNoCubierto_NoCastigaAlQueAvisa @T-820', () => {
  const { RELLENO } = require(VERDICT);
  for (const t of ['no', 'No.', 'todo cubierto', 'cubrí todo', 'cubierto']) assert.ok(RELLENO.test(t), t);
  const m = medirLaPrimera('advF-h7-', (_d, _dir, obj) => {
    obj.lentes[0].count = 1;
    obj.lentes[0].no_cubierto = 'no llegué a mirar el segundo módulo';
    obj.detalle = [{ lens: LENTES[0].key, estado: 'refutado', texto: 'un hallazgo' }];
  }, { quitarNoCubierto: false });
  assert.deepEqual(m.lentes_sin_medir, []);
  assert.deepEqual(m.no_cubierto, { [LENTES[0].key]: 'no llegué a mirar el segundo módulo' });
});

// 🔴 Falla con (H12): el resultado crudo de la herramienta Workflow, que trae «sin medir» la lente que corrió algo y lo
// dijo, contado sin medir al cerrar (o subido sin que ninguna prueba lo vea).
test('T-820 ElCierreSubeLaLenteDelResultadoCrudo @T-820', () => {
  const k = LENTES[0].key;
  const m = medirLaPrimera('advF-h12-', (d, _dir, obj) => {
    fs.writeFileSync(path.join(d, 'runs.jsonl'), renglon({ pruebas: 4 }));
    Object.assign(obj.lentes[0], { estado: 'sin-medir', motivo: 'su cazador dijo que no midió: me faltó un repo', dijo_sin_medir: 'me faltó un repo' });
    Object.assign(obj, { medido: false, lentes_sin_medir: [k], aviso: 'pase NO MEDIDO: 1 lente(s) sin medir' });
  });
  assert.equal(m.medido, true, m.motivo);
  assert.deepEqual(m.lentes_sin_medir, []);
  assert.deepEqual(m.no_cubierto, { [k]: 'me faltó un repo' });
  // sin nada corrido, sigue sin medir con lo que dijo
  const sin = medirLaPrimera('advF-h12b-', (_d, _dir, obj) => {
    Object.assign(obj.lentes[0], { estado: 'sin-medir', motivo: 'su cazador dijo que no midió: me faltó un repo', dijo_sin_medir: 'me faltó un repo' });
  });
  assert.deepEqual(sin.lentes_sin_medir, [k]);
});


// 🔴 Falla con (revisión de Fable, A1): una lente con un hallazgo cuyo cazador dice que no midió, sin nada corrido, subida
// a medida: la decisión A pide registro de algo corrido en este pase, con hallazgos o sin ellos.
test('T-820 ConHallazgo_DijoQueNoMidioYNoCorrioNada_SinMedir @T-820', () => {
  const k = LENTES[0].key;
  const dijo = (poner) => medirLaPrimera('advF-a1-', (d, _dir, obj) => {
    poner(d);
    Object.assign(obj.lentes[0], { estado: 'sin-medir', count: 1, corridas: 0, motivo: 'su cazador dijo que no midió: no me dejó correr', dijo_sin_medir: 'no me dejó correr' });
    obj.detalle = [{ lens: k, estado: 'refutado', texto: 'un hallazgo de leer el diff' }];
  });
  assert.deepEqual(dijo(() => {}).lentes_sin_medir, [k]);
  // un guion guardado no alcanza si dijo que no corrió nada
  assert.deepEqual(dijo((d) => fs.writeFileSync(path.join(d, 'probe.js.txt'), 'assert.equal(f([]), 0)\n')).lentes_sin_medir, [k]);
  // con registro del laboratorio, sube
  assert.deepEqual(dijo((d) => fs.writeFileSync(path.join(d, 'runs.jsonl'), renglon({ pruebas: 2 }))).lentes_sin_medir, []);
});
