'use strict';
// bmad-repo-setup.test.js — la puesta a punto de BMAD 7 en un repo (scripts/tools/bmad-repo-setup.js).
//
// La 7 y `uv` no están en la CI: el guion `setup.py` de la 7 se reemplaza por un doble (`run`) que anota cada llamada y
// contesta lo que contestaría. Lo que se cuida: corre sólo con la 7 puesta y `uv`, contesta sólo las preguntas que conoce,
// nunca pide limpieza ni migración, y deja en `_bmad/custom/` la carpeta de salida y el camino del arnés sin pisar lo
// que el equipo escribió.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { prepare, samePath, RULE_IDS, TOPIC_FILE, OUTPUT_FOLDER } = require('../tools/bmad-repo-setup.js');

function tmp(t, prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function git(dir, ...args) {
  // fecha fija y sin mantenimiento automático: el mismo commit en cada corrida y ningún proceso de git suelto
  const env = { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=prueba', '-c', 'user.email=prueba@ejemplo', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args], { encoding: 'utf8', env });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.trim();
}
function repo(t, files = {}) {
  const d = fs.realpathSync(tmp(t, 'brs-repo-'));
  git(d, 'init', '-q');
  for (const [rel, txt] of Object.entries({ 'README.md': '# acme\n', ...files })) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), txt);
  }
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'inicio');
  return d;
}
// Un arnés con la 7 puesta: el manifiesto fija la versión y el registro de la 7 instalada dice la suya.
function harness(t, { fijada = '7.1.0', instalada = '7.1.0' } = {}) {
  const h = tmp(t, 'brs-harness-');
  fs.mkdirSync(path.join(h, 'skills', 'bmad', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(h, 'skills', 'bmad', 'scripts', 'setup.py'), '# doble\n');
  fs.mkdirSync(path.join(h, 'skills', 'bmod-core-tools'), { recursive: true });
  if (instalada) fs.writeFileSync(path.join(h, 'skills', 'bmod-core-tools', 'bmod.toml'), `[bmod]\ncode = "core-tools"\nversion = "${instalada}"\n`);
  fs.mkdirSync(path.join(h, 'scripts', 'publishing'), { recursive: true });
  if (fijada) fs.writeFileSync(path.join(h, 'scripts', 'publishing', 'third-party-skills.json'), JSON.stringify({ bmad7: { version: fijada, entries: [] } }));
  return h;
}
const SIETE = () => ({ version: '7.1.0', motivo: 'en el piloto de BMAD 7.1.0 como «prueba»', machine: 'prueba' });
const UV_OK = () => ({ ok: true, falta: null, version: 'uv 0.9.0', comando: null });
const PREGUNTAS = [
  { module: 'core-tools', key: 'design_system', default: '', scope: 'team' },
  { module: 'method', key: 'repo_topology', default: 'monorepo', scope: 'team' },
];

// El doble de `uv run setup.py`: anota cada llamada y, si es la puesta a punto, escribe `_bmad/config.toml` como la 7.
// Como la 7, toma la carpeta de salida de `_bmad/custom/config.toml` si ya está fijada ahí; si no, pone la suya
// (`_bmad-output`) en la configuración base y crea la carpeta.
function doble({ preguntas = PREGUNTAS, informe = {} } = {}) {
  const calls = [];
  const run = (cmd, args) => {
    const respuestas = args.includes('--module-answers') ? fs.readFileSync(args[args.indexOf('--module-answers') + 1], 'utf8') : null;
    calls.push({ cmd, args, respuestas });
    if (args.includes('--list-config-questions')) return { status: 0, stdout: JSON.stringify(preguntas), stderr: '' };
    const root = args[args.indexOf('--project-root') + 1];
    fs.mkdirSync(path.join(root, '_bmad', 'custom'), { recursive: true });
    const topo = (/repo_topology = "(\w+)"/.exec(respuestas || '') || [])[1];
    const cfg = path.join(root, '_bmad', 'config.toml');
    const custom = path.join(root, '_bmad', 'custom', 'config.toml');
    const fijada = (/^\s*output_folder\s*=\s*"([^"]*)"/m.exec(fs.existsSync(custom) ? fs.readFileSync(custom, 'utf8') : '') || [])[1];
    if (!fijada) fs.mkdirSync(path.join(root, '_bmad-output'), { recursive: true });
    if (!fs.existsSync(cfg) || topo) fs.writeFileSync(cfg, `[core]\noutput_folder = "${fijada || '{project-root}/_bmad-output'}"\n\n[modules.method]\nrepo_topology = "${topo || 'monorepo'}"\n`);
    return { status: 0, stdout: JSON.stringify({ status: 'repaired', changed: true, problems: [], unmet_recommendations: [], ...informe }), stderr: '' };
  };
  return { run, calls };
}
// el texto tal cual dentro de una expresión regular
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const leer = (d, rel) => fs.readFileSync(path.join(d, rel), 'utf8');

test('T1 FueraDelPiloto_NoCorreNada: con la 6 en esta máquina, sale 1 sin llamar a la 7 ni escribir @story-F18-5b', (t) => {
  const d = repo(t);
  const { run, calls } = doble();
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: () => ({ version: '6', motivo: 'interruptor apagado: queda la 6' }), uvCheck: UV_OK, run });
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /interruptor apagado/);
  assert.strictEqual(calls.length, 0);
  assert.ok(!fs.existsSync(path.join(d, '_bmad')));
});

test('T2 SinUv_DiceElComandoYNoCorre @story-F18-5b', (t) => {
  const d = repo(t);
  const { run, calls } = doble();
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: () => ({ ok: false, falta: 'uv', comando: 'brew install uv' }), run });
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /brew install uv/);
  assert.strictEqual(calls.length, 0);
});

test('T3 PuestaAPunto_ContestaFijoYNuncaLimpiaNiMigra: respuestas fijas, la carpeta de salida y el camino del arnés en _bmad/custom @story-F18-5b', (t) => {
  const d = repo(t, { '_bmad/bmm/config.yaml': 'project_name: acme\n', 'specs/2-3-algo.md': '---\nstory: 2.3\n---\n' });
  const { run, calls } = doble({ informe: { unmet_recommendations: [{ skill: 'bmad-agent-architect', requires: 'bmad-agent-po', install: 'npx skills add bmad-code-org/BMAD-METHOD --skill bmad-agent-po' }] } });
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  // dos llamadas: las preguntas y la puesta a punto, las dos con `uv run` sobre el setup.py de la 7 del arnés
  assert.deepStrictEqual(calls.map((c) => c.cmd), ['uv', 'uv']);
  for (const c of calls) {
    assert.strictEqual(c.args[0], 'run');
    assert.match(c.args[1], /skills[\\/]bmad[\\/]scripts[\\/]setup\.py$/);
    assert.ok(!c.args.some((a) => /^--remove-|migrate_v6|--clean/.test(a)), JSON.stringify(c.args));
  }
  assert.match(calls[1].respuestas, /\[modules\.core-tools\]\s*\ndesign_system = ""/);
  assert.match(calls[1].respuestas, /\[modules\.method\]\s*\nrepo_topology = "monorepo"/);
  // la carpeta de salida queda fijada aparte de lo que escribe la 7 (que dice _bmad-output)
  assert.match(leer(d, '_bmad/custom/config.toml'), new RegExp(`output_folder = "${escapar(OUTPUT_FOLDER)}"`));
  // 🔴 rojo si: se fija DESPUÉS de la puesta a punto de la 7, que entonces crea _bmad-output/ vacía y deja la
  // configuración base apuntando ahí (cruce del pedido 5 con el laboratorio 6)
  assert.ok(!fs.existsSync(path.join(d, '_bmad-output')), 'no aparece _bmad-output/');
  assert.match(leer(d, '_bmad/config.toml'), new RegExp(`output_folder = "${escapar(OUTPUT_FOLDER)}"`), 'la configuración base apunta a la carpeta del arnés');
  // el camino del arnés: una regla para los agentes y un tema para el orquestador
  // una regla para los agentes y otra para la facilitación, cada una con su superficie: sin ella la 7 avisa una clave que no casa
  const reglas = leer(d, '_bmad/custom/rules.toml');
  assert.deepStrictEqual(RULE_IDS.map((id) => reglas.includes(`id = "${id}"`)), [true, true]);
  // cada una sólo donde su clave existe (John tiene [workflow] sin persistent_facts)
  assert.match(reglas, /match = "bmad-agent-\*"\s*\nsurface = "agent"\s*\n\s*\n?\[rules\.agent\]/);
  assert.match(reglas, /match = "bmad-facilitate"\s*\nsurface = "workflow"/);
  assert.match(reglas, /surface = "workflow"\s*\n\s*\n?\[rules\.workflow\]/);
  // la cabecera del tema se lee como YAML: un valor con «: » adentro la rompe y el orquestador pierde el título
  const cab = leer(d, path.join('_bmad', 'custom', 'knowledge', TOPIC_FILE)).split('---')[1];
  for (const l of cab.split('\n').filter(Boolean)) assert.ok(!/:\s/.test(l.replace(/^[a-z]+:\s/, '')), l);
  assert.match(leer(d, '_bmad/custom/rules.toml'), /tycon-create-epics/);
  assert.match(leer(d, path.join('_bmad', 'custom', 'knowledge', TOPIC_FILE)), /tycon-create-epics/);
  // la 6 sigue donde estaba, y lo que la 7 ofrece instalar con npx se dice que no
  assert.strictEqual(leer(d, '_bmad/bmm/config.yaml'), 'project_name: acme\n');
  assert.match(r.lines.join('\n'), /npx/);
  assert.match(r.lines.join('\n'), /commite/i);
});

test('T4 VariosRepos_SiElRepoDeclaraHermanos: repo_group de .tycon/advisors.yaml commiteado da polyrepo @story-F18-5b', (t) => {
  const d = repo(t, { '.tycon/advisors.yaml': 'repo_group:\n  - acme-backend\n  - acme-historias\n' });
  const { run, calls } = doble();
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(calls[1].respuestas, /repo_topology = "polyrepo"/);
  // a mano se puede decir otra cosa
  const otro = doble();
  const s = prepare({ repo: repo(t), harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: otro.run, topology: 'polyrepo' });
  assert.strictEqual(s.code, 0);
  assert.match(otro.calls[1].respuestas, /repo_topology = "polyrepo"/);
  assert.strictEqual(prepare({ repo: repo(t), harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run, topology: 'mono' }).code, 2);
});

test('T5 PreguntaNueva_NoSeAdivina: una pregunta que el arnés no conoce para todo antes de la puesta a punto @story-F18-5b', (t) => {
  const d = repo(t);
  const { run, calls } = doble({ preguntas: [...PREGUNTAS, { module: 'method', key: 'tracker', default: 'none', scope: 'team' }] });
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run });
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /method\.tracker/);
  assert.strictEqual(calls.length, 1, 'sólo la lista de preguntas');
  assert.ok(!fs.existsSync(path.join(d, '_bmad')));
});

test('T6 SegundaVez_NoDuplicaYRespetaLoDelEquipo: sin preguntas pendientes no manda respuestas; la regla propia se reemplaza, la del equipo queda @story-F18-5b', (t) => {
  const d = repo(t);
  prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run });
  const reglas = path.join(d, '_bmad', 'custom', 'rules.toml');
  fs.appendFileSync(reglas, '\n[[rules]]\nid = "del-equipo"\nmatch = "bmad-*"\n\n[rules.agent]\npersistent_facts = ["fechas ISO"]\n');
  const { run, calls } = doble({ preguntas: [] });
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.ok(!calls[1].args.includes('--module-answers'), JSON.stringify(calls[1].args));
  const texto = fs.readFileSync(reglas, 'utf8');
  for (const id of RULE_IDS) assert.strictEqual(texto.split(`id = "${id}"`).length - 1, 1, texto);
  assert.match(texto, /id = "del-equipo"/);
});

test('T7 CarpetaDeSalidaDelEquipo_NoSePisa: otra output_folder en _bmad/custom/config.toml para y lo dice @story-F18-5b', (t) => {
  const d = repo(t, { '_bmad/custom/config.toml': '[core]\noutput_folder = "{project-root}/docs/plan"\n' });
  const { run, calls } = doble();
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run });
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /docs\/plan/);
  assert.strictEqual(leer(d, '_bmad/custom/config.toml'), '[core]\noutput_folder = "{project-root}/docs/plan"\n');
  assert.strictEqual(calls.length, 0);
});

test('T8 LaSieteDiceProblemas_SaleUno @story-F18-5b', (t) => {
  const d = repo(t);
  const { run } = doble({ informe: { problems: [{ kind: 'config', problem: 'archivo roto' }] } });
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run });
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /archivo roto/);
  // la carpeta de salida se fija antes de la 7, pero si la 7 falla no queda: lo del equipo vuelve a como estaba
  assert.ok(!fs.existsSync(path.join(d, '_bmad', 'custom', 'config.toml')), 'no queda la carpeta de salida escrita');
  const d2 = repo(t, { '_bmad/custom/config.toml': '# del equipo\n' });
  const r2 = prepare({ repo: d2, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble({ informe: { problems: [{ problem: 'x' }] } }).run });
  assert.strictEqual(r2.code, 1);
  assert.strictEqual(leer(d2, '_bmad/custom/config.toml'), '# del equipo\n', 'lo del equipo vuelve a como estaba');
  // y si la 7 ni siquiera contesta, tampoco
  const d3 = repo(t);
  const r3 = prepare({ repo: d3, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: (c, a) => (a.includes('--list-config-questions') ? { status: 0, stdout: JSON.stringify(PREGUNTAS), stderr: '' } : { status: 3, stdout: '', stderr: 'se cayó' }) });
  assert.strictEqual(r3.code, 1);
  assert.ok(!fs.existsSync(path.join(d3, '_bmad', 'custom', 'config.toml')));
  // las carpetas que creó para escribirlo tampoco quedan, vacías
  assert.ok(!fs.existsSync(path.join(d3, '_bmad')), 'no queda _bmad/ vacía');
  // 🔴 rojo si: algo tira entre escribir la carpeta de salida y mirar lo que dijo la 7 (la llamada, la carpeta de las
  // respuestas): el guion sale sin volver atrás y el archivo queda escrito
  const d4 = repo(t);
  const tira = (c, a) => { if (a.includes('--list-config-questions')) return { status: 0, stdout: JSON.stringify(PREGUNTAS), stderr: '' }; throw new Error('uv se cayó a mitad de camino'); };
  assert.throws(() => prepare({ repo: d4, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: tira }), /a mitad de camino/);
  assert.ok(!fs.existsSync(path.join(d4, '_bmad')), 'ni el archivo ni sus carpetas quedan');  // si la vuelta atrás no puede, se dice y el archivo sigue en la lista de lo que cambió
  if (process.platform !== 'win32' && !(process.getuid && process.getuid() === 0)) {
    const d5 = repo(t);
    const bloquea = (c, a) => {
      if (a.includes('--list-config-questions')) return { status: 0, stdout: JSON.stringify(PREGUNTAS), stderr: '' };
      fs.chmodSync(path.join(d5, '_bmad', 'custom'), 0o500);
      return { status: 0, stdout: JSON.stringify({ problems: [{ problem: 'roto' }] }), stderr: '' };
    };
    const r5 = prepare({ repo: d5, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: bloquea });
    fs.chmodSync(path.join(d5, '_bmad', 'custom'), 0o700);
    assert.strictEqual(r5.code, 1);
    assert.match(r5.lines.join('\n'), /no pude volver _bmad\/custom\/config\.toml a como estaba/);
    assert.ok(r5.changed.includes('_bmad/custom/config.toml'), 'sigue en la lista de lo que cambió');
  }
});

test('T9 NoEsLaRaizDeUnRepo_NiLaSieteEnElArnes: sale 2 o 1 sin llamar a nada @story-F18-5b', (t) => {
  const d = repo(t);
  fs.mkdirSync(path.join(d, 'sub'));
  const { run, calls } = doble();
  assert.strictEqual(prepare({ repo: path.join(d, 'sub'), harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run }).code, 2);
  // un arnés que fija la versión pero todavía no tiene la 7 puesta
  const sinSiete = harness(t);
  fs.rmSync(path.join(sinSiete, 'skills', 'bmad'), { recursive: true, force: true });
  const r = prepare({ repo: d, harnessRoot: sinSiete, decide: SIETE, uvCheck: UV_OK, run });
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /setup\.py/);
  assert.strictEqual(calls.length, 0);
});

test('T10 TemaCambiadoAMano_NoSePisa: el tema del orquestador sólo se reescribe si es el que dejó el arnés @story-F18-5b', (t) => {
  const d = repo(t);
  prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run });
  const tema = path.join(d, '_bmad', 'custom', 'knowledge', TOPIC_FILE);
  const propio = fs.readFileSync(tema, 'utf8') + '\nY en este equipo, la arquitectura la firma el líder técnico.\n';
  fs.writeFileSync(tema, propio);
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble({ preguntas: [] }).run });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.strictEqual(fs.readFileSync(tema, 'utf8'), propio);
  assert.match(r.lines.join('\n'), /tycon-next-steps\.md.*a mano/);
  assert.ok(!r.changed.includes('_bmad/custom/knowledge/tycon-next-steps.md'));
});

test('T11 UnSoloHermano_EsVariosRepos: repo_group nombra sólo a los hermanos, sin el repo mismo @story-F18-5b', (t) => {
  const d = repo(t, { '.tycon/advisors.yaml': 'repo_group: [acme-backend]\n' });
  const { run, calls } = doble();
  assert.strictEqual(prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run }).code, 0);
  assert.match(calls[1].respuestas, /repo_topology = "polyrepo"/);
});

test('T12 TopologiaYaContestada_NoSeCambiaCallado: otra en una segunda corrida para y lo dice; la misma pasa @story-F18-5b', (t) => {
  const d = repo(t);
  prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run });
  const antes = fs.readFileSync(path.join(d, '_bmad', 'config.toml'), 'utf8');
  const otra = doble({ preguntas: [] });
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: otra.run, topology: 'polyrepo' });
  assert.strictEqual(r.code, 1);
  assert.match(r.lines.join('\n'), /monorepo/);
  assert.match(r.lines.join('\n'), /repo_topology/);
  assert.strictEqual(otra.calls.length, 1, 'sólo las preguntas: no corre la puesta a punto');
  assert.strictEqual(fs.readFileSync(path.join(d, '_bmad', 'config.toml'), 'utf8'), antes);
  assert.strictEqual(prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble({ preguntas: [] }).run, topology: 'monorepo' }).code, 0);
});

test('T13 SoloLaVersionFijada: otra 7 del piloto o de la instalada, o un arnés que no fija ninguna, para sin llamar a la 7 @story-F18-5b', (t) => {
  const casos = [
    { h: { instalada: '7.2.0' }, decide: SIETE, re: /7\.2\.0/ },
    { h: {}, decide: () => ({ version: '7.2.0', motivo: 'piloto' }), re: /7\.2\.0/ },
    { h: { fijada: null }, decide: SIETE, re: /no fija/ },
    { h: { instalada: null }, decide: SIETE, re: /bmod\.toml/ },
  ];
  for (const c of casos) {
    const { run, calls } = doble();
    const r = prepare({ repo: repo(t), harnessRoot: harness(t, c.h), decide: c.decide, uvCheck: UV_OK, run });
    assert.strictEqual(r.code, 1, JSON.stringify(c.h));
    assert.match(r.lines.join('\n'), c.re);
    assert.strictEqual(calls.length, 0);
  }
});

test('T14 FinDeLineaDeWindows_NoReescribe: con autocrlf los archivos llegan con CRLF y son los mismos; una segunda corrida no los toca @story-F18-5b', (t) => {
  const d = repo(t);
  prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run });
  const archivos = ['_bmad/custom/config.toml', '_bmad/custom/rules.toml', `_bmad/custom/knowledge/${TOPIC_FILE}`].map((r) => path.join(d, r));
  for (const a of archivos) fs.writeFileSync(a, fs.readFileSync(a, 'utf8').replace(/\n/g, '\r\n'));
  const antes = archivos.map((a) => fs.readFileSync(a, 'utf8'));
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble({ preguntas: [] }).run });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.deepStrictEqual(r.changed, []);
  assert.ok(!/a mano/.test(r.lines.join('\n')), r.lines.join('\n'));
  assert.deepStrictEqual(archivos.map((a) => fs.readFileSync(a, 'utf8')), antes);
});

test('T15 RutasDeWindows_SinDistinguirMayusculasNiBarras: la raíz que dice git y la que se pasó son la misma @story-F18-5b', () => {
  assert.ok(samePath('C:/Users/dev/Repo', 'c:\\users\\dev\\repo', 'win32'));
  assert.ok(samePath('C:/Users/dev/Repo/', 'C:\\Users\\dev\\Repo', 'win32'));
  assert.ok(!samePath('C:/Users/dev/Repo', 'C:/Users/dev/Repo/sub', 'win32'));
  assert.ok(!samePath('/home/dev/Repo', '/home/dev/repo', 'linux'));
  assert.ok(samePath('/home/dev/repo', '/home/dev/repo', 'linux'));
});

test('T16 MarcaSuelta_ParaSinEscribir: rules.toml con una sola de las marcas del arnés no se toca y se dice cuál falta @story-F18-5b', (t) => {
  const { BEGIN, END } = require('../tools/bmad-repo-setup.js');
  for (const [texto, falta] of [[`${BEGIN}\n[[rules]]\nid = "x"\n`, /<<< harness/], [`[[rules]]\nid = "x"\n${END}\n`, />>> harness/]]) {
    const d = repo(t, { '_bmad/custom/rules.toml': texto });
    const { run, calls } = doble();
    const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run });
    assert.strictEqual(r.code, 1, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), falta);
    assert.strictEqual(fs.readFileSync(path.join(d, '_bmad', 'custom', 'rules.toml'), 'utf8'), texto);
    assert.strictEqual(calls.length, 0);
  }
});

test('T17 TopologiaGuardadaAMano_ManaSobreRepoGroup: sin --topology se usa la guardada y se dice que repo_group daría otra @story-F18-5b', (t) => {
  const d = repo(t, { '.tycon/advisors.yaml': 'repo_group: [acme-backend]\n' });
  prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run, topology: 'monorepo' });
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble({ preguntas: [] }).run });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /monorepo/);
  assert.match(r.lines.join('\n'), /repo_group/);
  assert.match(r.lines.join('\n'), /polyrepo/);
});

test('T18 CarpetaDeLaSeis_SeRespetaOSeFrena: un repo que ya planifica con la 6 en otra carpeta para sin escribir; con esa carpeta fijada a mano pasa @story-F18-5b', (t) => {
  // 🔴 rojo si: la puesta a punto fija specs/planning-artifacts sin mirar _bmad/bmm/config.yaml; tycon-create-epics toma
  // después la carpeta de la 7 y deja de encontrar el PRD y el mapa de épicas de specs/, sin avisar
  const SEIS = '_bmad/bmm/config.yaml';
  const d = repo(t, { [SEIS]: 'project_name: acme\nplanning_artifacts: "{project-root}/specs"\noutput_folder: "{project-root}/specs"\n' });
  const a = doble();
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: a.run });
  assert.strictEqual(r.code, 1, r.lines.join('\n'));
  const msg = r.lines.join('\n');
  assert.match(msg, /\{project-root\}\/specs»/, 'dice la carpeta de la 6');
  assert.match(msg, /tycon-create-epics/, 'dice qué se rompería');
  assert.ok(msg.includes('output_folder = "{project-root}/specs"'), 'dice la línea para quedarse con la de la 6');
  assert.strictEqual(a.calls.length, 0, 'no llama a la 7');
  assert.ok(!fs.existsSync(path.join(d, '_bmad', 'custom')), 'no escribe nada');
  // con la carpeta de la 6 fijada a mano en _bmad/custom/config.toml, pasa y no la toca
  const custom = '[core]\noutput_folder = "{project-root}/specs"\n';
  const d2 = repo(t, { [SEIS]: 'planning_artifacts: \'{project-root}/specs/\'\n', '_bmad/custom/config.toml': custom });
  const r2 = prepare({ repo: d2, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run });
  assert.strictEqual(r2.code, 0, r2.lines.join('\n'));
  assert.strictEqual(leer(d2, '_bmad/custom/config.toml'), custom);
  // la 6 ya en la carpeta del arnés: pasa y la fija
  const d3 = repo(t, { [SEIS]: 'planning_artifacts: "{project-root}/specs/planning-artifacts"\n' });
  const r3 = prepare({ repo: d3, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run });
  assert.strictEqual(r3.code, 0, r3.lines.join('\n'));
  assert.ok(leer(d3, '_bmad/custom/config.toml').includes(`output_folder = "${OUTPUT_FOLDER}"`));
  // una ruta escrita en otra máquina (fuera del repo) para y lo dice
  const d4 = repo(t, { [SEIS]: 'planning_artifacts: C:\\Users\\alguien\\Desktop\\acme/specs\n' });
  const r4 = prepare({ repo: d4, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run });
  assert.strictEqual(r4.code, 1, r4.lines.join('\n'));
  assert.match(r4.lines.join('\n'), /fuera del repo/);
  assert.ok(!fs.existsSync(path.join(d4, '_bmad', 'custom')));
  // una ruta absoluta dentro del repo cuenta como la misma carpeta
  const d5 = repo(t);
  fs.mkdirSync(path.join(d5, '_bmad', 'bmm'), { recursive: true });
  fs.writeFileSync(path.join(d5, SEIS), `planning_artifacts: ${path.join(d5, 'specs', 'planning-artifacts')}\n`);
  const r5 = prepare({ repo: d5, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run });
  assert.strictEqual(r5.code, 0, r5.lines.join('\n'));
});

test('T19 LaSieteFallaDespuesDeEscribir_DiceQueQuedoYQueVolverACorrerLoArregla @story-F18-5b', (t) => {
  // 🔴 rojo si: la 7 escribe parte de _bmad/ y después falla o dice problemas; la vuelta atrás sólo saca la carpeta de
  // salida y el mensaje no dice que _bmad/ quedó apuntando a _bmad-output
  const escribeYFalla = (fallo) => (c, a) => {
    if (a.includes('--list-config-questions')) return { status: 0, stdout: JSON.stringify(PREGUNTAS), stderr: '' };
    const root = a[a.indexOf('--project-root') + 1];
    fs.mkdirSync(path.join(root, '_bmad', 'core-tools'), { recursive: true });
    fs.writeFileSync(path.join(root, '_bmad', 'config.toml'), '[core]\noutput_folder = "{project-root}/_bmad-output"\n');
    fs.writeFileSync(path.join(root, '_bmad', 'core-tools', 'module.toml'), 'x = 1\n');
    fs.mkdirSync(path.join(root, '_bmad-output'), { recursive: true });
    return fallo;
  };
  for (const fallo of [
    { status: 0, stdout: JSON.stringify({ problems: [{ problem: 'roto' }] }), stderr: '' },
    { status: 3, stdout: '', stderr: 'Traceback: se cayó' },
  ]) {
    const d = repo(t);
    const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: escribeYFalla(fallo) });
    assert.strictEqual(r.code, 1);
    const msg = r.lines.join('\n');
    assert.match(msg, /_bmad\/config\.toml/, `dice qué quedó escrito: ${msg}`);
    assert.match(msg, /_bmad\/core-tools\/module\.toml/);
    assert.match(msg, /_bmad-output\//, 'dice la carpeta que creó');
    assert.match(msg, /no lo commitees/);
    assert.match(msg, /corré esto de nuevo/, 'dice que volver a correrlo lo arregla');
  }
  // con la carpeta de la 6 fijada a mano, el aviso nombra ésa y no la del arnés
  const d3 = repo(t, { '_bmad/bmm/config.yaml': 'planning_artifacts: "{project-root}/specs"\n', '_bmad/custom/config.toml': '[core]\noutput_folder = "{project-root}/specs"\n' });
  const r3 = prepare({ repo: d3, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: escribeYFalla({ status: 3, stdout: '', stderr: 'x' }) });
  assert.match(r3.lines.join('\n'), /lo rehace con «\{project-root\}\/specs»/, r3.lines.join('\n'));
  // lo que estaba antes y no cambió no se nombra
  const d2 = repo(t, { '_bmad/viejo.toml': 'v = 1\n' });
  const r2 = prepare({ repo: d2, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: escribeYFalla({ status: 3, stdout: '', stderr: 'x' }) });
  assert.doesNotMatch(r2.lines.join('\n'), /viejo\.toml/);
});

test('T20 CommitSinLosUserToml: el comando que se sugiere deja afuera los .user.toml de cada persona @story-F18-5b', (t) => {
  // 🔴 rojo si: el guion dice «commiteá _bmad/» y git add _bmad/ mete los .user.toml de cada persona
  const { COMMIT_PATHSPEC } = require('../tools/bmad-repo-setup.js');
  const d = repo(t);
  const r = prepare({ repo: d, harnessRoot: harness(t), decide: SIETE, uvCheck: UV_OK, run: doble().run });
  assert.strictEqual(r.code, 0, r.lines.join('\n'));
  assert.ok(Array.isArray(COMMIT_PATHSPEC), 'exporta el pathspec del commit');
  const comando = `git add ${COMMIT_PATHSPEC.map((p) => (/[*:()]/.test(p) ? `'${p}'` : p)).join(' ')}`;
  assert.ok(r.lines.join('\n').includes(comando), `el mensaje trae el comando: ${comando}`);
  fs.writeFileSync(path.join(d, '_bmad', 'custom', 'config.user.toml'), '[core]\nuser_name = "x"\n');
  fs.writeFileSync(path.join(d, '_bmad', 'config.user.toml'), 'y = 1\n');
  git(d, 'add', ...COMMIT_PATHSPEC);
  const staged = git(d, 'diff', '--cached', '--name-only').split('\n');
  assert.ok(staged.includes('_bmad/config.toml'), staged.join(','));
  assert.ok(staged.includes('_bmad/custom/config.toml'));
  assert.ok(!staged.some((f) => /\.user\.toml$/.test(f)), `no entra ningún .user.toml: ${staged.join(',')}`);
});
