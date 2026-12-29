#!/usr/bin/env node
'use strict';
/**
 * modes-off-texts.test.js — con los modos de trabajo apagados, un dev lee lo mismo que antes de los modos.
 *
 * Qué hace: corre un recorrido fijo en una casa de prueba y un producto de juguete (lib/product-lab.js) y compara lo que
 * imprime cada paso con la foto guardada en fixtures/modes-off-texts.json. La foto se sacó corriendo la versión
 * v2026.12.27.3 del arnés, la última antes de que los modos entraran en estos pasos.
 *
 * Qué pasos, y por qué sólo ésos: son los lugares donde los modos escriben algo cuando están prendidos. Abrir la sesión
 * con ellos apagados no dice nada: ahí sale el aviso del día en que se prenden. De cada
 * paso se fotografía todo lo que imprime, menos lo que no es de los modos (NOT_OURS y el renglón del rastro). Cambiar a
 * propósito otra frase de estos pasos también da rojo: se renueva la foto en el mismo pedido.
 *
 * Si falla y el cambio es a propósito, la foto se renueva con (no pide firma):
 *
 *   node scripts/tests/modes-off-texts.test.js --renew
 *
 * Con `--harness <carpeta>` corre los guiones de otra versión del arnés, que es como se sacó la primera.
 *
 * Cuándo se borra: con la limpieza de los caminos viejos, un mes después de prender los modos en los productos. Desde ese
 * día no hay modos apagados que cuidar.
 *
 * stable-data: horas, fechas, identificadores y carpetas se reemplazan por un rótulo antes de comparar; ninguna aserción
 * lee el reloj.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const lab = require('./lib/product-lab.js');
const { conVentana } = require('./lib/window-passed.js');

const ROOT = path.resolve(__dirname, '..', '..');
const PHOTO = path.join(__dirname, 'fixtures', 'modes-off-texts.json');
const RENEW = 'node scripts/tests/modes-off-texts.test.js --renew';
const PIPELINE = path.join('skills', 'tycon-pipeline', 'scripts');
const ACCOUNT_HOME_STUB = path.join(ROOT, PIPELINE, 'tests', 'lib', 'account-home-stub.js');
const SESSION = 'ses-foto-textos';
const REQUEST = JSON.stringify({ reason: 'el pedido no guarda la sucursal', datos: 'sin-cambio', allowedFiles: ['src/Pedidos/Base.cs', 'tests/PedidoTests.cs'] });
// nada de esto se instala, se actualiza, se barre ni se avisa desde una prueba
const OFF = Object.fromEntries(['TYCON_PRODUCTION_AUTOINSTALL', 'TYCON_GUARD_AUTO_UPDATE', 'TYCON_TEMP_SWEEP', 'TYCON_WORKTREE_SWEEP',
  'TYCON_STUCK_PR_NOTICE', 'TYCON_OFFICE_LINK', 'TYCON_LANE_LLM', 'TYCON_PROFILE'].map((k) => [k, '0']));
const STORY = ['---', 'story: "3.1"', 'title: "La sucursal"', 'status: ready-for-dev', 'files_to_modify:', '  - src/a.js', '---', '# Story 3.1', '',
  '## Acceptance Criteria', '', '1. guarda la sucursal', '', '### Tests', '', '| # | Test |', '|---|---|', '| T1 | guarda |', '', '## Dev Agent Record', ''].join('\n');

// El cuadro que lee la persona para abrir el camino corto. Se le pide a la función que lo arma y no al freno entero: lo
// que el freno escribe alrededor cambia según qué programa lanzó la prueba (una sesión de fondo, una terminal, la CI)
const DIALOG = "const [lib, request, home, session] = process.argv.slice(1); const command = `node marker.js adhoc set '${request}'`; "
  + "const c = require(lib).cuadroPara({ firma: 'adhoc-lane', comando: command, palabras: ['marker.js', 'adhoc', 'set', request], destino: session, "
  + "sesion: session, cwd: process.cwd(), casa: home }); console.log([c.error, c.pregunta, ...(c.opciones || []), ...(c.descripciones || []), ...(c.detalle || [])].filter(Boolean).join('\\n'));";

/** Los pasos del recorrido, en orden. */
const STEPS = ['abrir-sesion', 'cuadro-del-camino-corto', 'abrir-camino-corto', 'guardar-frenado', 'adhoc-test', 'guardar-en-verde', 'arranque-del-pipeline'];

const temporary = [];
process.on('exit', () => { for (const d of temporary) fs.rmSync(d, { recursive: true, force: true }); });
function tmp(prefix) { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); temporary.push(d); return d; }

/** Una carpeta de paquetes con uno solo, el que cubre el código de juguete: los paquetes instalados no cambian la foto. */
function onlyTheDataPack() {
  const before = process.env.TYCON_PACKS_DIR;
  process.env.TYCON_PACKS_DIR = tmp('foto-sin-paquetes-');
  const dir = require(path.join(ROOT, PIPELINE, 'tests', 'lib', 'core-signals-pack.js')).instalar();
  if (before === undefined) delete process.env.TYCON_PACKS_DIR; else process.env.TYCON_PACKS_DIR = before;
  return dir;
}

/** La salida sin lo que cambia de una corrida a otra, en renglones. `folders`: pares [carpeta, rótulo]. */
function normalize(text, folders) {
  let t = String(text);
  for (const [dir, label] of folders) {
    // `.native` alarga en Windows una ruta corta (`RUNNER~1`), que es como algunos guiones la escriben
    for (const d of new Set([dir, fs.realpathSync(dir), fs.realpathSync.native(dir)])) {
      // en Windows la misma carpeta sale con `\`, con `/` y con la barra doblada, una vez por cada JSON que la lleva adentro
      const inJson = JSON.stringify(d).slice(1, -1);
      for (const form of new Set([JSON.stringify(inJson).slice(1, -1), inJson, d, d.replace(/\\/g, '/')])) t = t.split(form).join(label);
    }
  }
  return t.replace(/\r\n/g, '\n')
    .replace(/<(casa|arnés|node)>[^\s"'`),;]*/g, (m) => m.replace(/\\+(?=[\w.])/g, '/'))
    // la clave del trabajo sale de la carpeta: en minúsculas donde el disco no distingue mayúsculas (Mac, Windows)
    .replace(/"clave": "[^"]*"/g, (m) => m.toLowerCase())
    .replace(/(agregado a \.gitignore: )[^"\n]*/g, '$1<lista>')
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.-]+Z?/g, '<momento>')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, '<fecha>')
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, '<hora>')
    .replace(/\b\d+(\.\d+)?\s?ms\b/g, '<n> ms')
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,64}\b/g, '<id>')
    // el rastro que pide el mensaje del commit
    .split('\n').map((l) => l.trimEnd()).filter((l) => l && !/^⚠️\s+rastro:/.test(l));
}

// Lo que no es de los modos, por paso: las skills y herramientas que hay en la máquina, y cómo se explica el riesgo
const NOT_OURS = { 'arranque-del-pipeline': ['tools_esperadas', 'skills_faltantes'], 'abrir-camino-corto': ['riesgo'] };
/** La salida JSON de un paso sin lo que no es de los modos; una que no es JSON queda como está. */
function onlyOurs(id, stdout) {
  if (!NOT_OURS[id]) return stdout;
  let j;
  try { j = JSON.parse(stdout); } catch (_) { return stdout; }
  for (const k of NOT_OURS[id]) delete j[k];
  return JSON.stringify(j, null, 2);
}

/**
 * Corre los pasos `only` del recorrido con los guiones de `harness` y devuelve `{ <paso>: { exit, lines } }`. Con los modos
 * apagados, o con los productos prendidos desde `products`: las fechas del archivo cambian el día que se prenden.
 */
function walk(harness, only = STEPS, products = null) {
  const packs = onlyTheDataPack();
  const launch = path.join(harness, 'scripts', 'lib', 'modes-launch.js');
  const pre = path.join(tmp('foto-fechas-'), 'dates.js');
  // una versión del arnés anterior a las fechas no trae ese archivo
  fs.writeFileSync(pre, !fs.existsSync(launch) ? '' : `Object.assign(require(${JSON.stringify(launch)}), `
    + `${JSON.stringify({ MODES_FROM_HARNESS: null, MODES_FROM_PRODUCTS: products, MODES_PLANNED_PRODUCTS: null })});\n`);
  return lab.conBase({}, ({ repos, git, entorno }) => {
    const repo = repos['Lab-Backend'];
    const home = entorno().HOME;
    const root = path.dirname(home);
    const folders = [[root, '<casa>'], [harness, '<arnés>'], [ROOT, '<arnés>'], [path.dirname(process.execPath), '<node>']];
    // La casa de la cuenta también es la de juguete (account-home-stub.js, que la pide adentro de la carpeta temporal). Va
    // después de la ventana: ésa comprueba al cargarse, contra la cuenta de verdad, que la casa es de prueba.
    const env = (signed) => {
      const base = { ...entorno(), ...OFF, TMPDIR: root, TEMP: root, TMP: root, TYCON_PACKS_DIR: packs, TYCON_PACKS_DEFAULT: 'all', TYCON_TIME_TRACKING: 'none',
        CLAUDE_CODE_SESSION_ID: SESSION, TYCON_TEST_ACCOUNT_HOME: home };
      const e = signed ? conVentana(base, { via: 'click' }) : base;
      return { ...e, NODE_OPTIONS: [e.NODE_OPTIONS, ...[ACCOUNT_HOME_STUB, pre].map((f) => `--require ${JSON.stringify(f.replace(/\\/g, '/'))}`)].join(' ') };
    };
    const steps = {};
    const run = (id, script, args, { cwd = repo, event, signed = false } = {}) => {
      if (!only.includes(id)) return;
      const r = spawnSync(process.execPath, [...(script ? [path.join(harness, script)] : []), ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: 180000,
        input: event ? JSON.stringify({ session_id: SESSION, cwd, ...event }) : '', env: env(signed) });
      if (r.error) throw new Error(`${id}: no corrió: ${r.error.message}`);
      steps[id] = { exit: r.status, lines: normalize(`${onlyOurs(id, r.stdout)}\n${r.stderr}`, folders) };
    };
    const marker = path.join(PIPELINE, 'marker.js');
    const bash = (command) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'bypassPermissions', tool_input: { command } });
    const save = (id) => run(id, path.join(PIPELINE, 'on-pre-commit.js'), [], { event: bash('git commit -m "fix: la sucursal"') });

    // el arnés instalado en la casa de juguete, con los dos enlaces de siempre
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    for (const name of ['agent-skills', 'tycon-harness']) fs.symlinkSync(harness, path.join(home, '.claude', name), 'junction');
    git(repo, ['remote', 'set-head', 'origin', 'main']);
    git(repo, ['checkout', '-q', '-b', 'wt/foto']);
    run('abrir-sesion', path.join('scripts', 'hooks', 'extension-notices.js'), [], { event: { hook_event_name: 'SessionStart', source: 'startup' } });
    run('cuadro-del-camino-corto', null, ['-e', DIALOG, path.join(harness, 'scripts', 'lib', 'owner-window.js'), REQUEST, home, SESSION]);
    run('abrir-camino-corto', marker, ['adhoc', 'set', REQUEST], { signed: true });
    fs.appendFileSync(path.join(repo, 'src', 'Pedidos', 'Base.cs'), '// con la sucursal\n');
    git(repo, ['add', '-A']);
    save('guardar-frenado');
    // unas pruebas de mentira, con el renglón por el que el arnés cuenta cuántas corrieron: lo que imprime el corredor de
    // verdad cambia con la versión de node y no es un texto del arnés
    const toy = path.join(home, 'pruebas.js');
    fs.writeFileSync(toy, "console.log('# tests 1\\n# pass 1\\n# fail 0');\n");
    run('adhoc-test', marker, ['adhoc', 'test', '--', 'node', toy]);
    save('guardar-en-verde');

    const stories = repos['Lab-Historias'];
    git(stories, ['checkout', '-q', '-b', 'wt/foto']);
    const story = path.join(stories, 'specs', 'story-3.1-sucursal.md');
    fs.writeFileSync(story, STORY);
    git(stories, ['add', '-A']);
    git(stories, ['commit', '-q', '-m', 'docs: la historia']);
    run('arranque-del-pipeline', path.join(PIPELINE, 'pipeline.js'), ['start', '--story', story, '--repo', stories, '--brief', '--no-autonomous'], { cwd: stories });
    return steps;
  });
}

function argOf(name) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; }

/** Lo que cambió entre la foto y una corrida, un texto por renglón cambiado y con su paso; vacío si son iguales. */
function differences(photo, today, ids = STEPS) {
  const out = [];
  for (const id of ids) {
    const a = photo[id];
    const b = today[id];
    if (!a || !b) { out.push(`${id}: el paso falta en ${a ? 'la corrida' : 'la foto'}`); continue; }
    if (a.exit !== b.exit) out.push(`${id}: salía con ${a.exit} y ahora sale con ${b.exit}`);
    const rest = [...b.lines];
    const gone = a.lines.filter((l) => { const i = rest.indexOf(l); if (i >= 0) rest.splice(i, 1); return i < 0; });
    for (const l of gone) out.push(`${id}: ya no dice: ${l}`);
    for (const l of rest) out.push(`${id}: ahora dice: ${l}`);
    if (!gone.length && !rest.length && a.lines.join('\n') !== b.lines.join('\n')) out.push(`${id}: dice lo mismo en otro orden`);
  }
  return out;
}

/** Una copia del arnés sin sus pruebas, para cambiarle algo. */
function harnessCopy() {
  const dir = tmp('foto-arnes-');
  for (const part of ['scripts', 'skills', 'integrations', 'packs', 'version.json']) {
    const from = path.join(ROOT, part);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, part), { recursive: true, filter: (f) => !['tests', 'node_modules'].includes(path.basename(f)) });
  }
  return dir;
}
/** Cambia `before` por `after` en un archivo de la copia; si no está, la prueba ya no cambia nada y lo dice. */
function change(dir, rel, before, after) {
  const f = path.join(dir, rel);
  const text = fs.readFileSync(f, 'utf8');
  assert.ok(text.includes(before), `${rel} ya no tiene «${before}»: ajustá lo que esta prueba cambia en la copia`);
  fs.writeFileSync(f, text.replace(before, () => after));
}

if (process.argv.includes('--renew')) {
  const steps = walk(path.resolve(argOf('--harness') || ROOT));
  fs.writeFileSync(PHOTO, `${JSON.stringify({ steps }, null, 1)}\n`);
  process.stdout.write(`la foto quedó en ${path.relative(ROOT, PHOTO)}: miralá con git diff\n`);
} else {
  const photo = JSON.parse(fs.readFileSync(PHOTO, 'utf8')).steps;

  test('ModesOff_TextosIgualesALaFoto', () => {
    // una foto sin un paso, o con uno vacío que no tendría que estarlo, daría verde sin mirar nada
    assert.deepEqual(Object.keys(photo), STEPS, 'la foto tiene todos los pasos, en orden');
    assert.deepEqual(STEPS.filter((id) => !photo[id].lines.length), ['abrir-sesion', 'guardar-en-verde'], 'los únicos pasos callados');
    const changed = differences(photo, walk(ROOT));
    assert.ok(!changed.length, `con los modos apagados, un dev lee algo distinto de la foto:\n\n${changed.map((l) => `  ${l}`).join('\n')}\n\n`
      + `Si es un efecto de los modos, es una regresión: apagados no cambian nada. Si el cambio es a propósito, renová la foto y commiteala (no pide firma):\n  ${RENEW}\n`);
  });

  test('ModesOff_UnaCopiaConUnTextoCambiadoOLosModosPrendidos_DaDistinto', () => {
    const copy = harnessCopy();
    // abrir la sesión, que hoy está callado, con un renglón; un texto cambiado; y los modos prendidos
    change(copy, path.join('scripts', 'hooks', 'extension-notices.js'), 'function main() {', "function main() {\n  process.stdout.write('un aviso nuevo\\n');");
    const said = 'Lo que este camino corto va a pedir antes de guardar:';
    change(copy, path.join(PIPELINE, 'lib', 'marker-adhoc.js'), said, 'Otra frase:');
    // sólo los pasos que cambian con los modos prendidos, y abrir la sesión: el recorrido entero de nuevo dobla el tiempo
    const only = ['abrir-sesion', 'abrir-camino-corto', 'arranque-del-pipeline'];
    const changed = differences(photo, walk(copy, only, '2000-01-01'), only);
    const has = (line) => assert.ok(changed.some((l) => (line instanceof RegExp ? line.test(l) : l === line)), `no vio ${line}:\n${changed.join('\n')}`);
    has('abrir-sesion: ahora dice: un aviso nuevo');
    has(`abrir-camino-corto: ya no dice: ${said}`);
    has('abrir-camino-corto: ahora dice: Otra frase:');
    has(/^abrir-camino-corto: ahora dice: modo de trabajo/);
    has('arranque-del-pipeline: salía con 0 y ahora sale con 1');
    has(/^arranque-del-pipeline: ahora dice: .*modo/);
  });

  test('ModosIncompletosEnElPerfil_AbrirLaSesionSigueCallado @story-9.10 @ac-20', () => {
    const copy = harnessCopy();
    // un modo de la organización al que le falta un paso que esta versión conoce
    const WM = require(path.join(ROOT, 'scripts', 'lib', 'work-modes.js'));
    const mode = JSON.parse(JSON.stringify(WM.FACTORY_MODES.find((m) => m.id === 'improvement')));
    delete mode.steps['live-check'];
    const azure = (repo) => ({ platform: 'azure', org: 'acme', project: 'P', repo });
    fs.writeFileSync(path.join(copy, 'team-repos.json'), JSON.stringify({ version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' },
      profile: azure('team-profile'), operations: azure('team-operations'), work_modes: { improvement: mode } }));
    const open = () => walk(copy, ['abrir-sesion'], '2000-01-01')['abrir-sesion'];
    assert.deepEqual(open(), { exit: 0, lines: [] });
    // y ese gancho lee ese perfil: si dijera lo que falta, se vería
    change(copy, path.join('scripts', 'hooks', 'extension-notices.js'), 'function main() {',
      "function main() {\n  for (const c of require('../lib/work-modes.js').readModes().completed) process.stdout.write(`falta ${c.ruta}\\n`);");
    assert.ok(open().lines.includes('falta steps.live-check'), 'el perfil de la copia es el incompleto');
  });
}
