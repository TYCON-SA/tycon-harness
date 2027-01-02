#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * mode-owed.test.js — en un camino corto, guardar pide lo que trae el modo de trabajo (lib/mode-owed.js).
 *
 *   T1   sin modo en el carril, el guardado contesta lo mismo que sin la pieza
 *   T2   con revisores en el modo: sin su constancia frena, con ella pasa, y con código cambiado después frena otra vez
 *   T3   con el pase en el modo, lo mismo; un modo con uno solo no pide el otro
 *   T4   la prueba en vivo: falta, no pasó, vale, y vencida
 *   T5   lo de riesgo alto frena igual con un modo que no trae revisores
 *   T6   la suspensión del perfil no apaga lo que pide el modo, y un pase salteado por ella no lo cumple
 *   T7   lo que sin historia no corre se nombra y no frena
 *   T8   el arreglo de un rojo de CI no mira el modo
 *   T9   el guardado de otro repo no pide lo del carril
 *   T10  un choque con main resuelto a mano pide sólo la vuelta de choque
 *   T11  un modo que no se entiende pide todo
 *   T12  la única lista de lo que sin historia no corre, con la copia de un modo y con lo escrito en el carril
 *   T13  `advisors --adhoc` y `deep-review-gate --adhoc` dan el nivel del modo; sin modo, la salida de siempre
 *   T14  con el modo suspendido, el portón del carril corre el pase que pide el modo; sin él, lo saltea y lo anota
 *   T15 a T18  lo que suman las reglas propias de la organización: se pide y se dice qué regla, aparte de lo del modo; el
 *        papeleo no cuenta para el tamaño; lo que no se puede medir se dice; y el portón del carril también las lee
 *   T19  la persona saltea una regla propia con su click: guarda sin lo que pedía sólo esa regla, sólo en ese cambio, y el
 *        pedido lo dice
 *
 * stable-data: crea repos de git, casas y perfiles en carpetas temporales; el reloj es el de la máquina porque el click
 * del modo se mira contra él; nunca toca el repo real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/mode-owed.test.js < /dev/null
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');

process.env.TYCON_PACKS_DEFAULT = 'all';
require('./lib/core-signals-pack.js').instalar();
const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const lib = (n) => path.join(SCRIPTS, 'lib', n);
const compartida = (n) => path.join(RAIZ, 'scripts', 'lib', n);
const { casaDePrueba } = require(compartida('lab-home.js'));
const saveBrake = require(lib('save-brake.js'));
const adhocBase = require(lib('adhoc-base.js'));
const RM = require(lib('run-mode.js'));
const WMC = require(compartida('work-mode-choice.js'));
const { FACTORY_MODES } = require(compartida('work-modes.js'));
const CUENTA = path.join(__dirname, 'lib', 'account-home-stub.js');
// se carga en cada prueba: contra un árbol sin la pieza, falla la prueba que la usa y no el archivo entero
const pieza = () => require(lib('mode-owed.js'));

// git de este proceso, sin la configuración de quien prueba
const DE_GIT = casaDePrueba('mode-owed-git').env;
for (const k of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) process.env[k] = DE_GIT[k];

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const escribir = (dir, rel, txt) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); return f; };

/** Un repo con su origen, `main` empujada y la rama de trabajo. */
function repo(raiz, nombre) {
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const dir = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen], { windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true });
  git(dir, 'remote', 'add', 'origin', origen);
  escribir(dir, 'README.md', 'x\n');
  escribir(dir, 'src/a.js', 'module.exports = 1;\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'remote', 'set-head', 'origin', 'main');
  git(dir, 'switch', '-q', '-c', 'wt/arreglo');
  return dir;
}

/** El modo de fábrica «Cambio chico» con los pasos de `prendidos` encendidos y, si se da, su nivel. */
function modoCon(prendidos = [], ajustes = {}) {
  const m = JSON.parse(JSON.stringify(FACTORY_MODES.find((x) => x.id === 'small-change')));
  if (prendidos.length) { m.id = 'reviewed-change'; m.name = 'Cambio revisado'; }
  for (const p of prendidos) Object.assign(m.steps[p], { on: true }, ajustes[p] || {});
  return m;
}
/** Lo que el camino corto escribe en el carril para ese modo. */
const escrito = (copia, huella = 'h') => RM.workModeOf({ copia, huella_modo: huella, modo: copia.id, nombre: copia.name, en: '', tanda: null }, { log() {} });
const deFabrica = (id) => FACTORY_MODES.find((m) => m.id === id);

/**
 * Un carril firmado con `archivo` cambiado y sus pruebas en verde: lo único que puede faltar es lo del modo o lo del
 * riesgo. `guardar` decide el guardado; `sellar` anota las constancias de `campos` sobre lo de ahora.
 */
function escenario(t, nombre, workMode, { archivo = 'src/a.js', extra = {} } = {}) {
  const casa = casaDePrueba(`mode-owed-${nombre}`);
  t.after(casa.limpiar);
  const dir = repo(casa.repos, 'producto');
  const f = escribir(dir, archivo, 'module.exports = 2;\n');
  git(dir, 'add', '.');
  const sid = `s-${nombre}`;
  const estado = path.join(casa.home, '.claude', '.tycon-pipeline');
  const enDisco = path.join(estado, 'adhoc', `${sid}.json`);
  const leer = () => JSON.parse(fs.readFileSync(enDisco, 'utf8'));
  const escribirCarril = (a) => fs.writeFileSync(enDisco, JSON.stringify(a));
  fs.mkdirSync(path.dirname(enDisco), { recursive: true });
  const ts = new Date().toISOString();
  escribirCarril({ reason: 'arreglo del combo de clientes', maxFiles: 5, allowedFiles: [f], files: [f], declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', cwd: dir,
    bases: { [dir]: { sha: git(dir, 'rev-parse', 'origin/main'), traida: true, origen: git(dir, 'remote', 'get-url', 'origin') } }, ...(workMode === undefined ? {} : { workMode }), ...extra });
  fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  // las pruebas en verde sobre lo de ahora: el freno de las pruebas va antes y no es lo que se mira acá
  const probar = () => { const a = leer(); escribirCarril({ ...a, pruebas: { codigo: 0, cuantas: 1, salida: 'ℹ tests 1\nℹ pass 1\n', comando: 'node --test', huella: adhocBase.huellaDelCarril(a), at: new Date().toISOString() } }); };
  probar();
  const sellar = (campos) => {
    const a = leer();
    const c = { ...adhocBase.constanciaDelCarril(a), at: new Date().toISOString() };
    escribirCarril({ ...a, ...Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, { ...c, ...v }])) });
  };
  const decidir = (command = 'git commit -m x', cwd = dir) => saveBrake.decidir({ command, cwd, sid, home: casa.home });
  const texto = (command, cwd) => { const d = decidir(command, cwd); return (d && d.texto) || null; };
  const cambiar = (txt) => { fs.writeFileSync(f, txt); git(dir, 'add', '.'); probar(); };
  const correr = (args, env = {}) => spawnSync(process.execPath, [PIPELINE, ...args], { cwd: dir, encoding: 'utf8', input: '', windowsHide: true,
    env: { ...casa.env, CLAUDE_CODE_SESSION_ID: sid, TYCON_GUIDES_DIR: RAIZ, TYCON_LANE_LLM: '0', ...env } });
  const gates = () => fs.readFileSync(path.join(estado, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { casa, dir, f, sid, leer, escribirCarril, sellar, decidir, texto, cambiar, correr, gates };
}

const VIVO = { paso: true, motivo: null, codigo: 0, pasaSi: 'el combo filtra', comando: 'node ver.js', salida: 'ok', salteado: [{ id: 'manual_check', nombre: 'Prueba a mano' }] };
/** La suspensión del perfil, prendida en todos los repos mientras dura la prueba. */
function suspender(t) {
  const ruta = require.resolve(compartida('suspension.js'));
  const real = require(ruta);
  require.cache[ruta].exports = { ...real, delPerfil: () => ({ activa: true, hasta: '2099-01-01', repos: ['producto'] }), rigeEn: () => true };
  t.after(() => { require.cache[ruta].exports = real; });
}

test('T1 Guardar_SinModo_ComoSiempre', (t) => {
  const sin = escenario(t, 't1', undefined);
  assert.equal(sin.texto(), null);
  assert.equal(pieza().debe(sin.leer()), null);
  assert.equal(pieza().freno(sin.leer()), null);
  // «Cambio chico» no trae revisores, pase ni prueba en vivo
  const chico = escenario(t, 't1b', escrito(modoCon()));
  assert.equal(chico.texto(), null);
  assert.deepEqual(chico.decidir('gh pr create --fill').pregunta.replace(chico.dir, ''), sin.decidir('gh pr create --fill').pregunta.replace(sin.dir, ''), 'la pregunta del pedido es la misma');
});

test('T2 Guardar_ModoConRevisores_LosPide_YVencen', (t) => {
  const e = escenario(t, 't2', escrito(modoCon(['reviewers'])));
  const falta = e.texto();
  assert.match(falta || '', /falta los revisores|faltan los revisores/);
  assert.match(falta, /Cambio revisado/, 'nombra el modo');
  assert.match(falta, /advisors --adhoc/);
  assert.match(falta, /check-count --adhoc/);
  assert.doesNotMatch(falta, /deep-review-gate|lane-live-check/, 'no pide lo que el modo no trae');
  assert.ok(e.gates().some((x) => x.name === 'save-brake' && x.status === 'blocked' && x.modo === 'reviewed-change'), 'queda anotado');
  // también el pedido y el empuje
  assert.ok(e.texto('gh pr create --fill'));
  assert.ok(e.texto('git push -u origin wt/arreglo'));
  e.sellar({ revisores: { ran: ['x'], expected: ['x'] } });
  assert.equal(e.texto(), null, 'con la constancia, guarda');
  e.cambiar('module.exports = 3;\n');
  const vencida = e.texto();
  assert.match(vencida || '', /los revisores/);
  assert.match(vencida, /cambió desde lo revisado/, 'dice por qué no vale la que hay');
});

test('T2b Guardar_Mejora_PideRevisores', (t) => {
  const e = escenario(t, 't2b', escrito(deFabrica('improvement')));
  assert.match(e.texto() || '', /los revisores/);
  assert.match(e.texto(), /«Mejora»/);
  e.sellar({ revisores: {} });
  assert.equal(e.texto(), null);
});

test('T3 Guardar_ModoConElPase_LoPide_YVence', (t) => {
  const e = escenario(t, 't3', escrito(modoCon(['adversarial-pass'])));
  const falta = e.texto();
  assert.match(falta || '', /la revisión a fondo/);
  assert.match(falta, /deep-review-gate --adhoc/);
  assert.match(falta, /mark-adversarial-result <N> --adhoc --result/);
  assert.doesNotMatch(falta, /check-count/, 'no pide los revisores');
  e.sellar({ pase: { confirmados: 0 } });
  assert.equal(e.texto(), null);
  // el portón midió que por el tamaño no hace falta: vale, como con historia
  e.sellar({ pase: { salteado: true, motivo: 'liviana' } });
  assert.equal(e.texto(), null);
  e.cambiar('module.exports = 3;\n');
  assert.match(e.texto() || '', /la revisión a fondo/);
  // con los dos, faltan los dos y cada uno se cumple por separado
  const dos = escenario(t, 't3b', escrito(deFabrica('new-feature')));
  dos.sellar({ revisores: {} });
  const queda = dos.texto();
  assert.match(queda || '', /la revisión a fondo y la prueba en vivo/);
  assert.doesNotMatch(queda, /check-count/);
});

test('T4 Guardar_ModoConPruebaEnVivo_LaPide', (t) => {
  const e = escenario(t, 't4', escrito(modoCon(['live-check'])));
  const falta = e.texto();
  assert.match(falta || '', /la prueba en vivo/);
  assert.match(falta, /lane-live-check\.js" --pass-if/);
  e.sellar({ enVivo: { ...VIVO, paso: false, codigo: 1, motivo: 'el combo no filtra' } });
  assert.match(e.texto() || '', /la prueba en vivo no pasó: el combo no filtra/i);
  // una constancia sin `paso`, o con otra forma, no vale
  e.sellar({ enVivo: { ...VIVO, paso: 'true' } });
  assert.ok(e.texto());
  e.escribirCarril({ ...e.leer(), enVivo: 'sí' });
  assert.ok(e.texto());
  e.sellar({ enVivo: VIVO });
  assert.equal(e.texto(), null);
  e.cambiar('module.exports = 3;\n');
  assert.match(e.texto() || '', /cambió desde lo revisado/);
});

test('T5 Guardar_RiesgoAlto_FrenaIgualConCualquierModo', (t) => {
  const riesgoAlto = (dir) => ({ regla: 'rutas-sensibles', archivo: path.join(dir, 'src/auth/x.ts'), motivo: 'de prueba', ts: new Date().toISOString() });
  const e = escenario(t, 't5', escrito(modoCon()), { archivo: 'src/auth/x.ts' });
  e.escribirCarril({ ...e.leer(), riesgoAlto: riesgoAlto(e.dir) });
  assert.match(e.texto() || '', /faltan los revisores y el pase/);
  e.sellar({ revisores: {}, pase: { confirmados: 0 } });
  assert.equal(e.texto(), null);
  // con un modo que sólo trae los revisores, el pase del riesgo alto se sigue pidiendo
  const r = escenario(t, 't5b', escrito(modoCon(['reviewers'])), { archivo: 'src/auth/x.ts' });
  r.escribirCarril({ ...r.leer(), riesgoAlto: riesgoAlto(r.dir) });
  r.sellar({ revisores: {} });
  assert.match(r.texto() || '', /faltan los revisores y el pase/);
});

test('T6 Guardar_ConLaSuspension_ElModoPideIgual', (t) => {
  suspender(t);
  const e = escenario(t, 't6', escrito(modoCon(['reviewers', 'adversarial-pass'])));
  assert.match(e.texto() || '', /los revisores y la revisión a fondo/);
  e.sellar({ revisores: {}, pase: { salteado: true, suspendido: true, motivo: 'modo suspendido hasta el 2099-01-01' } });
  const salteado = e.texto();
  assert.match(salteado || '', /la revisión a fondo/, 'un pase salteado por la suspensión no cumple');
  assert.match(salteado, /suspensión/);
  e.sellar({ pase: { confirmados: 0 } });
  assert.equal(e.texto(), null);
});

test('T7 Guardar_ElPlanYSuRevisionYaCorrenSinHistoria_NoSeNombranNiFrenan', (t) => {
  // el plan y «Revisar el plan» corren sin historia (lib/storyless-plan.js): ni frenan acá ni se nombran como «no corre»
  const e = escenario(t, 't7', escrito(modoCon(['plan', 'approve-plan', 'plan-review'].filter((p) => modoCon().steps[p]))));
  assert.equal(e.texto(), null, 'el plan no frena');
  const aviso = e.decidir();
  assert.doesNotMatch((aviso && aviso.aviso) || '', /sin historia todavía/);
  assert.doesNotMatch(String((e.decidir('gh pr create --fill') || {}).pregunta || ''), /sin historia todavía/);
  // cuando frena por otra cosa, el texto tampoco lo nombra
  const m = escenario(t, 't7b', escrito(deFabrica('improvement')));
  assert.match(m.texto() || '', /los revisores/);
  assert.doesNotMatch(m.texto() || '', /no corre sin historia todavía/);
});

test('T8 Guardar_RojoDeCI_NoMiraElModo', (t) => {
  const wm = escrito(deFabrica('new-feature'));
  assert.equal(pieza().aviso({ workMode: wm, ciRojo: { pedido: 1 } }), null);
  const e = escenario(t, 't8', wm);
  assert.match(e.texto() || '', /«Funcionalidad nueva»/);
  // el mismo carril, abierto por un rojo de CI: lo que lo frene es el control que falló, no el modo
  e.escribirCarril({ ...e.leer(), ciRojo: { pedido: 1, control: 'bench' } });
  assert.doesNotMatch(JSON.stringify(e.decidir()) || '', /Funcionalidad nueva|los revisores|prueba en vivo/);
});

test('T9 Guardar_EnOtroRepo_NoPideLoDelCarril', (t) => {
  const e = escenario(t, 't9', escrito(modoCon(['reviewers'])));
  const otro = repo(e.casa.repos, 'otro');
  escribir(otro, 'docs/c.md', 'ok\n');
  git(otro, 'add', '.');
  assert.doesNotMatch(e.texto('git commit -m docs', otro) || '', /Cambio revisado/);
  assert.match(e.texto() || '', /Cambio revisado/);
});

test('T10 Guardar_ChoqueResuelto_PideSoloLaVueltaDeChoque', (t) => {
  const e = escenario(t, 't10', escrito(modoCon(['reviewers', 'adversarial-pass'])));
  git(e.dir, 'commit', '-qm', 'lo propio');
  e.sellar({ revisores: { expected: [], ran: [] }, pase: { confirmados: 0 } });
  assert.equal(e.texto('gh pr create --fill'), null);
  // otro pedido entra a main sobre el mismo renglón, y el choque se resuelve a mano
  const otro = path.join(e.casa.repos, 'clon');
  execFileSync('git', ['clone', '-q', path.join(e.casa.repos, 'producto-origen.git'), otro], { windowsHide: true });
  escribir(otro, 'src/a.js', 'module.exports = 9;\n');
  git(otro, 'commit', '-qam', 'otro pedido');
  git(otro, 'push', '-q', 'origin', 'main');
  git(e.dir, 'fetch', '-q', 'origin', 'main');
  assert.throws(() => git(e.dir, 'merge', '-q', '--no-edit', 'FETCH_HEAD'), 'hay choque');
  e.cambiar('module.exports = 11;\n');
  git(e.dir, 'commit', '-qm', 'main');
  e.escribirCarril({ ...e.leer(), bases: { [e.dir]: { ...e.leer().bases[e.dir], sha: git(e.dir, 'rev-parse', 'origin/main') } } });
  const e1 = adhocBase.estadoDeLaConstancia(e.leer().revisores, e.leer());
  assert.ok(e1.choques, JSON.stringify(e1));
  const choque = e.texto('gh pr create --fill');
  assert.match(choque || '', /advisors --adhoc --conflict/);
  assert.doesNotMatch(choque, /deep-review-gate/);
  // un pase salteado no se renueva con esa vuelta: se pide de nuevo
  e.escribirCarril({ ...e.leer(), pase: { ...e.leer().pase, salteado: true } });
  assert.match(e.texto('gh pr create --fill') || '', /deep-review-gate --adhoc/);
  // con un modo que no trae los revisores, la vuelta de choque no alcanza (pide una constancia de ellos): va el pase
  const { salteado: _, ...pase } = e.leer().pase;
  e.escribirCarril({ ...e.leer(), pase, workMode: escrito(modoCon(['adversarial-pass'])), revisores: { huella: 'vieja', at: new Date().toISOString() } });
  const soloPase = e.texto('gh pr create --fill');
  assert.match(soloPase || '', /deep-review-gate --adhoc/);
  assert.doesNotMatch(soloPase, /--conflict/);
  assert.match(soloPase, /choque con main/, 'dice por qué hay que repetirlo');
});

test('T11 Guardar_ModoIlegible_PideTodo', (t) => {
  for (const [i, wm] of ['roto', { id: 'small-change', nombre: 'Cambio chico' }].entries()) {
    const e = escenario(t, `t11-${i}`, wm);
    assert.match(e.texto() || '', /los revisores, la revisión a fondo y la prueba en vivo/);
    e.sellar({ revisores: {}, pase: { confirmados: 0 }, enVivo: VIVO });
    assert.equal(e.texto(), null);
  }
});

test('T12 NoCorreSinHistoria_LaUnicaLista', () => {
  // el plan con su aprobación y «Revisar el plan» ya corren sin historia: vacía para todos los modos de fábrica
  const espera = { 'new-feature': [], improvement: [], 'small-change': [], urgent: [] };
  for (const [id, lista] of Object.entries(espera)) {
    assert.deepEqual(pieza().noCorreSinHistoria(deFabrica(id)), lista, `${id}, la copia del modo`);
    assert.deepEqual(pieza().noCorreSinHistoria(escrito(deFabrica(id))), lista, `${id}, lo escrito en el carril`);
  }
  for (const nada of [null, undefined, 'roto', {}]) assert.deepEqual(pieza().noCorreSinHistoria(nada), []);
  // un modo propio que arma el plan sin aprobarlo: sin historia nadie lo pide, y se nombra
  const soloPlan = JSON.parse(JSON.stringify(deFabrica('small-change')));
  soloPlan.steps.plan = { ...(soloPlan.steps.plan || {}), on: true };
  assert.deepEqual(pieza().noCorreSinHistoria(soloPlan), [{ id: 'plan', nombre: 'Armar el plan' }], 'la copia del modo');
  assert.deepEqual(pieza().noCorreSinHistoria(escrito(soloPlan)), [{ id: 'plan', nombre: 'Armar el plan' }], 'lo escrito en el carril');
  // y se lee simple, con su frase
  assert.equal(pieza().aviso({ workMode: escrito(soloPlan) }), 'Sin historia, este modo no pide el plan, porque nadie lo aprueba.');
});

// ── el nivel del modo y la suspensión, por los comandos ─────────────────────────────────────────────────────────────

/** El perfil del equipo con el modo `m`. */
function perfil(casa, m) {
  const dir = path.join(casa.dir, 'perfil');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-profile' },
    operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'team-operations' }, work_modes: { [m.id]: m },
  }));
  return dir;
}
/** El registro aceptado del modo en la rama, con el click anotado como lo anota el gancho; devuelve su huella. */
function elegir(casa, dir, m) {
  const oa = require(compartida('owner-approvals.js'));
  const { registrosDe } = require(path.join(RAIZ, 'scripts', 'hooks', 'owner-approval-record.js'));
  // reloj: el click del modo vence a los minutos y el guion lo mira contra la hora de la máquina; no mide cuánto tarda nada
  const ahora = Date.now() - 60000;
  const o = { live: true, ahora, presencia: null, casa: casa.home, tree: perfil(casa, m), sesion: 'ses-mo', cambio: 'wt/arreglo', tanda: null, historia: null, repo: dir };
  const c = WMC.askFor(o);
  const id = crypto.createHash('sha256').update(c.pregunta).digest('hex').slice(0, 6);
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: o.sesion, tool_use_id: `toolu_${id}`, tool_response: { answers: { [c.pregunta]: m.name } } };
  for (const r of registrosDe(evento, { ahora: ahora - 30000 })) oa.anotar(casa.home, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
  const r = WMC.record(o);
  assert.ok(r.ok, r.motivo);
  return r.registro.huella_modo;
}

test('T13 Comandos_DanElNivelDelModo_YSinModoComoSiempre', (t) => {
  const m = modoCon(['reviewers', 'adversarial-pass'], { reviewers: { level: 'economy' }, 'adversarial-pass': { level: 'economy' } });
  const e = escenario(t, 't13', undefined);
  // el ayudante de la cuenta sólo acepta una casa dentro de la carpeta temporal del proceso: la de este archivo
  const temporal = Object.fromEntries(['TMPDIR', 'TMP', 'TEMP'].map((k) => [k, require('os').tmpdir()]));
  const cuenta = { TYCON_TEST_ACCOUNT_HOME: e.casa.home, NODE_OPTIONS: `--require ${CUENTA}`, ...temporal };
  const salida = (args) => { const r = e.correr(args, cuenta); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  const sin = salida(['advisors', '--adhoc']);
  assert.equal(sin.reviewer_models, undefined, 'sin modo, la salida no suma nada');
  const paseSin = salida(['deep-review-gate', '--adhoc', '--deep-review']);
  const huella = elegir(e.casa, e.dir, m);
  e.escribirCarril({ ...e.leer(), workMode: escrito(m, huella) });
  const corrida = e.correr(['advisors', '--adhoc'], cuenta);
  assert.equal(corrida.status, 0, corrida.stderr);
  const con = JSON.parse(corrida.stdout);
  assert.ok(con.reviewer_models, `da el nivel del modo: ${corrida.stderr}`);
  assert.deepEqual(con.all, sin.all, 'los mismos revisores');
  assert.deepEqual(Object.keys(con.reviewer_models).sort(), [...con.all].sort());
  for (const r of con.all) assert.equal(con.reviewer_models[r].nivel_pedido, 'economy', r);
  const paseCon = salida(['deep-review-gate', '--adhoc', '--deep-review']);
  assert.equal(paseCon.model, 'haiku', JSON.stringify(paseCon));
  assert.notEqual(paseSin.model, 'haiku');
  // el arreglo de un rojo de CI no toma el nivel del modo
  const { marcadorDelCarril } = require(lib('pipeline-models.js'));
  assert.equal(marcadorDelCarril({ ...e.leer(), ciRojo: { pedido: 1 } }), null);
  assert.equal(marcadorDelCarril(e.leer()).repoPath, e.dir);
  // con el registro perdido se dice, y se lanza como hoy
  e.escribirCarril({ ...e.leer(), workMode: escrito(m, 'otra-huella') });
  const perdido = e.correr(['advisors', '--adhoc'], cuenta);
  assert.equal(perdido.status, 0, perdido.stderr);
  assert.equal(JSON.parse(perdido.stdout).reviewer_models, undefined);
  assert.match(perdido.stderr, /otra huella/);
});

/** Una regla propia de la organización que suma `adds`. */
const ownRule = (id, topic, params, adds) => ({ version: 1, id, name: `Regla ${id}`, topic, params, modes: 'all', adds, skippable: false, state: 'applied', source: 'org' });
/**
 * El perfil del equipo con estas reglas propias, mientras dura la prueba. Devuelve el ambiente con que un proceso hijo
 * lee el mismo perfil.
 */
function withRules(t, e, ...rules) {
  const WR = require(compartida('work-rules.js'));
  const at = (name) => ({ platform: 'github', org: 'acme', repo: name });
  const tree = fs.mkdtempSync(path.join(e.casa.dir, 'perfil-'));
  escribir(tree, 'team-repos.json', JSON.stringify({ version: 1, public: at('harness'), profile: at('team-profile'), operations: at('team-operations'),
    work_rules: Object.fromEntries([...WR.FACTORY_RULES, ...rules].map((r) => [r.id, r])), work_rules_factory_baseline: [...WR.FACTORY_IDS] }));
  const real = WR.ownHits;
  WR.ownHits = (o) => real({ ...o, tree, home: e.casa.home });
  t.after(() => { WR.ownHits = real; });
  const slash = (p) => p.replace(/\\/g, '/');
  const stub = escribir(tree, 'stub.js', `const WR = require(${JSON.stringify(slash(compartida('work-rules.js')))});\nconst real = WR.ownHits;\nWR.ownHits = (o) => real({ ...o, tree: __dirname });\n`);
  return { NODE_OPTIONS: `--require "${slash(stub)}"` };
}

// 🔴 Falla con: un arreglo rápido que toca la carpeta de una regla de la organización se guarda sin lo que la regla pide.
test('T15 Guardar_ReglaPropia_PideSuPaso_YDiceCual @story-9.17', (t) => {
  const e = escenario(t, 't15', escrito(deFabrica('small-change')));
  assert.equal(e.texto(), null, 'sin reglas propias, como siempre');
  withRules(t, e, ownRule('cobros', 'folder', [{ repo: 'producto', glob: 'src/**' }], ['reviewers']));
  const text = e.texto();
  assert.match(text || '', /faltan los revisores\./);
  assert.match(text, /los revisores: lo pide la regla Regla cobros, por src\/a\.js\. Es una regla de tu organización\./);
  assert.doesNotMatch(text, /Lo pide el modo/, 'no se lo atribuye al modo');
  assert.match(text, /advisors --adhoc/);
  // queda anotado como en una historia: de ahí lo dice el pedido
  const line = e.gates().find((x) => x.name === 'rule-added');
  assert.deepEqual([line.status, line.regla, line.paso, line.archivo, line.rama, line.repo], ['ok', 'cobros', 'reviewers', 'src/a.js', 'wt/arreglo', e.dir]);
  e.sellar({ revisores: { ran: ['x'], expected: ['x'] } });
  assert.equal(e.texto(), null, 'con la constancia, guarda');
  e.cambiar('module.exports = 3;\n');
  assert.match(e.texto() || '', /cambió desde lo revisado/, 'y vence como la del modo');
});

test('T16 Guardar_ReglaPropia_YElModo_CadaUnoLoSuyo @story-9.17', (t) => {
  const e = escenario(t, 't16', escrito(modoCon(['reviewers'])));
  withRules(t, e, ownRule('cobros', 'folder', [{ repo: 'producto', glob: 'src/**' }], ['reviewers', 'live-check']), ownRule('otra', 'folder', [{ repo: 'producto', glob: '**' }], ['live-check']));
  const text = e.texto();
  assert.doesNotMatch(text || '', /Regla otra/, 'un renglón por paso: el de la primera regla que lo pide');
  assert.match(text || '', /faltan los revisores y la prueba en vivo\. Lo pide el modo «Cambio revisado»/);
  assert.match(text, /la prueba en vivo: lo pide la regla Regla cobros/);
  assert.doesNotMatch(text, /los revisores: lo pide la regla/, 'lo que ya trae el modo no se le atribuye a la regla');
  // sin modo, o en el arreglo de un rojo de CI, las reglas propias no piden nada
  e.escribirCarril({ ...e.leer(), workMode: undefined });
  assert.equal(e.texto(), null);
  assert.equal(pieza().debe({ ...e.leer(), workMode: escrito(modoCon()), ciRojo: { pedido: 1 } }, adhocBase.medirLoPropio(e.leer())), null);
});

test('T17 Guardar_ReglaPropiaDeTamano_NoCuentaElPapeleo_YDiceLoQueNoMide @story-9.17', (t) => {
  const e = escenario(t, 't17', escrito(deFabrica('small-change')));
  withRules(t, e, ownRule('grande', 'size', { maxFiles: 1 }, ['reviewers']), ownRule('ajena', 'payments', {}, ['reviewers']),
    ownRule('plan', 'folder', [{ repo: 'producto', glob: 'src/**' }], ['human-plan']));
  escribir(e.dir, '.engram/chunks/nota.jsonl.gz', '{}\n');
  git(e.dir, 'add', '-f', '.engram');
  const owed = pieza().debe(e.leer(), adhocBase.medirLoPropio(e.leer()));
  assert.deepEqual(owed.reglas, [], 'la memoria del arnés no cuenta para el tamaño');
  assert.match(pieza().aviso(e.leer(), owed), /Reglas de trabajo: regla «ajena»: no suma nada/);
  assert.match(pieza().aviso(e.leer(), owed), /regla «plan»: no suma nada: pide que una persona apruebe el plan/);
  assert.match(pieza().debe(e.leer(), { porRepo: {}, avisos: [], fallas: ['git no contestó'] }).sinMedir.join(), /git no contestó/, 'un repo sin medir no se toma por limpio');
  escribir(e.dir, 'src/b.js', 'module.exports = 1;\n');
  git(e.dir, 'add', '.');
  assert.deepEqual(pieza().debe(e.leer(), adhocBase.medirLoPropio(e.leer())).reglas.map((r) => [r.regla, r.paso, r.texto]), [['grande', 'reviewers', 'los revisores: lo pide la regla Regla grande']]);
});

test('T18 Porton_ConLaSuspension_CorreElPaseQuePideUnaReglaPropia @story-9.17', (t) => {
  const e = escenario(t, 't18', escrito(deFabrica('small-change')));
  git(e.dir, 'remote', 'set-url', 'origin', 'https://example.invalid/org/tycon-harness.git');
  const llave = require(compartida('suspension.js')).rutaDeLaLlave(e.casa.home);
  const manana = new Date(Date.now() + 24 * 3600 * 1000);
  const hasta = `${manana.getFullYear()}-${String(manana.getMonth() + 1).padStart(2, '0')}-${String(manana.getDate()).padStart(2, '0')}`;
  escribir(path.dirname(llave), path.basename(llave), JSON.stringify({ until: hasta, repos: ['tycon-harness'] }));
  const gate = (env) => { const r = e.correr(['deep-review-gate', '--adhoc'], env); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  assert.match(gate({}).reason, /modo suspendido/);
  const env = withRules(t, e, ownRule('cobros', 'folder', [{ repo: 'tycon-harness', glob: 'src/**' }], ['adversarial-pass']));
  assert.doesNotMatch(gate(env).reason, /modo suspendido/, 'el comando también lee lo que piden las reglas propias');
});

// 🔴 Falla con: el freno pide los revisores por una regla de la organización y la persona no tiene cómo decir que no; o lo
//    que dijo vale en otro cambio, o no queda en el pedido.
test('T19 Guardar_ReglaPropiaSalteadaConElClick @story-9.17', (t) => {
  const e = escenario(t, 't19', undefined);
  elegir(e.casa, e.dir, deFabrica('small-change'));
  const choice = WMC.read({ repo: e.dir, casa: e.casa.home }).vigente;
  e.escribirCarril({ ...e.leer(), workMode: RM.workModeOf(choice, { log() {} }) });
  const env = withRules(t, e, ownRule('cobros', 'folder', [{ repo: 'producto', glob: 'src/**' }], ['reviewers']), ownRule('otra', 'folder', [{ repo: 'producto', glob: '**' }], ['live-check']));
  assert.match(e.texto() || '', /Si la persona no quiere la regla en este cambio: node "\$HOME\/[^"]*marker\.js" skip-rule cobros {3}→/);
  const temporal = Object.fromEntries(['TMPDIR', 'TMP', 'TEMP'].map((k) => [k, require('os').tmpdir()]));
  const skip = (cwd = e.dir, ...extra) => spawnSync(process.execPath, [path.join(SCRIPTS, 'marker.js'), 'skip-rule', 'cobros', ...extra], { cwd, encoding: 'utf8', input: '', windowsHide: true,
    env: { ...e.casa.env, ...temporal, CLAUDE_CODE_SESSION_ID: e.sid, TYCON_GUIDES_DIR: RAIZ, TYCON_TEST_ACCOUNT_HOME: e.casa.home, NODE_OPTIONS: `--require ${CUENTA} ${env.NODE_OPTIONS}` } });
  const asked = skip();
  assert.equal(asked.status, 3, asked.stderr);
  const [q] = JSON.parse(asked.stdout).questions;
  assert.match(q.question, /^Este cambio toca src\/a\.js\. La regla «Regla cobros» de tu organización pide los revisores, que el modo «Cambio chico» no trae\./);
  assert.match(e.texto() || '', /faltan los revisores/, 'mostrar el cuadro no saltea nada');
  // con otro camino corto de la sesión que no se lee, desde otra carpeta no se adivina cuál es; con --repo, sí
  const broken = path.join(e.casa.home, '.claude', '.tycon-pipeline', 'adhoc', 'trabajos', e.sid, 'otra.json');
  fs.mkdirSync(path.dirname(broken), { recursive: true });
  fs.writeFileSync(broken, '{');
  const lost = skip(e.casa.dir);
  assert.deepEqual([lost.status, lost.stdout], [2, ''], lost.stderr);
  assert.match(lost.stderr, /marker\.js skip-rule: no pude leer .*otra\.json/);
  assert.equal(skip(e.casa.dir, '--repo', e.dir).stdout, asked.stdout);
  fs.rmSync(path.dirname(broken), { recursive: true });
  const oa = require(compartida('owner-approvals.js'));
  const { registrosDe } = require(path.join(RAIZ, 'scripts', 'hooks', 'owner-approval-record.js'));
  // reloj: el click vence a los minutos y el guion lo mira contra la hora de la máquina; no mide cuánto tarda nada
  for (const r of registrosDe({ hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: e.sid, tool_use_id: 'toolu_t19', tool_response: { answers: { [q.question]: WMC.SKIP } } }, { ahora: Date.now() - 1000 })) {
    oa.anotar(e.casa.home, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
  }
  const done = skip();
  assert.equal(done.status, 0, done.stderr);
  const after = e.texto();
  assert.doesNotMatch(after || '', /los revisores/, 'lo que pedía sólo esa regla ya no falta');
  assert.match(after || '', /falta la prueba en vivo/, 'lo de la otra regla, sí');
  assert.deepEqual([skip().status, skip().stdout], [0, 'la regla «cobros» ya está salteada en este cambio.\n']);
  // el pedido la nombra, y no dice que se sumaron los revisores
  const { lines } = WMC.prLine({ repo: e.dir, casa: e.casa.home });
  assert.ok(lines.some((l) => /^Regla salteada en este cambio: «Regla cobros», que pedía los revisores · la salteó una persona con un click · \d{4}-\d\d-\d\d \d\d:\d\d /.test(l)), lines.join('\n'));
  assert.deepEqual(lines.filter((l) => l.startsWith('Se sumó:')).map((l) => l.replace(/^.*regla /, '')), ['Regla otra, por src/a.js']);
  // es de este cambio: con otra elección del modo, la regla vuelve a pedir
  e.escribirCarril({ ...e.leer(), workMode: { ...e.leer().workMode, en: new Date(Date.parse(choice.en) + 1).toISOString() } });
  assert.match(e.texto() || '', /faltan los revisores/);
});

test('T14 Porton_ConLaSuspension_CorreElPaseQuePideElModo', (t) => {
  const e = escenario(t, 't14', undefined);
  git(e.dir, 'remote', 'set-url', 'origin', 'https://example.invalid/org/tycon-harness.git');
  const S = require(compartida('suspension.js'));
  const llave = S.rutaDeLaLlave(e.casa.home);
  const manana = new Date(Date.now() + 24 * 3600 * 1000);
  const hasta = `${manana.getFullYear()}-${String(manana.getMonth() + 1).padStart(2, '0')}-${String(manana.getDate()).padStart(2, '0')}`;
  fs.mkdirSync(path.dirname(llave), { recursive: true });
  fs.writeFileSync(llave, JSON.stringify({ until: hasta, repos: ['tycon-harness'] }));
  const porton = () => { const r = e.correr(['deep-review-gate', '--adhoc']); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  const sin = porton();
  assert.equal(sin.run, false, JSON.stringify(sin));
  assert.match(sin.reason, /modo suspendido/);
  assert.equal(e.leer().pase.salteado, true);
  assert.equal(e.leer().pase.suspendido, true, 'el salteo dice que fue por la suspensión');
  e.escribirCarril({ ...e.leer(), workMode: escrito(modoCon(['adversarial-pass'])) });
  const con = porton();
  assert.doesNotMatch(con.reason, /modo suspendido/);
  assert.notEqual(con.risk, 'suspendido');
  // un modo que no trae el pase no cambia la suspensión
  e.escribirCarril({ ...e.leer(), workMode: escrito(modoCon(['reviewers'])) });
  assert.match(porton().reason, /modo suspendido/);
});
