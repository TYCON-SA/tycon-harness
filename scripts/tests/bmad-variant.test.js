'use strict';

/**
 * bmad-variant.test.js — el interruptor del piloto de BMAD 7 sobre un árbol instalado (F18, pedido 5a).
 *
 * En una instalación bajada, cada versión arma un árbol nuevo y le pone las skills de terceros desde la caché. Después
 * de apilar la capa del equipo (que trae bmad-pilot.json), scripts/setup/harness/bmad-variant.js deja en las carpetas de
 * BMAD la 7 o la 6, según el interruptor. Al día, lo mismo sobre el árbol en uso: así sacar una máquina de la lista
 * repone la 6 sin esperar una versión nueva. Lo que estas pruebas sostienen:
 *   T1 · sin el bloque de la 7 en el manifiesto, o con el interruptor apagado y la 6 en su lugar: no toca nada;
 *   T2 · en el piloto, con uv: pide poner las 13 carpetas de la 7 (las que se llaman igual que una de la 6, también);
 *   T3 · en el piloto sin uv: queda la 6, y lo avisa con el comando;
 *   T4 · fuera del piloto con la 7 puesta (la vuelta atrás): repone la 6 y saca las carpetas que sólo tiene la 7, si son
 *        las que puso el arnés;
 *   T5 · una carpeta tocada a mano (no es ni la 6 ni la 7) no se reemplaza ni se borra: se dice;
 *   T6 · en un árbol recién bajado (no el que está en uso) no hay nada tocado a mano: se pone lo que corresponde;
 *   T7 · la caché de uv se calienta una vez por versión con la 7 en su lugar; sin red, se dice y se reintenta.
 *
 * 🔴 Sin `scripts/setup/harness/bmad-variant.js` todo falla.
 * 🔴 Nada acá toca la HOME real ni la red: el árbol, la caché de terceros y el estado son de juguete, y la restitución
 *    y uv se pasan de mentira.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'setup', 'harness', 'bmad-variant.js');
const GH = require(path.join(ROOT, 'scripts', 'lib', 'git-tree-hash.js'));
const lib = () => require(LIB);
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const ESTA = '0123456789abcdef';

/** El contenido de una skill de juguete: sus archivos y su árbol de git. */
function skill(nombre, version) {
  const files = { 'SKILL.md': `# ${nombre} ${version}\n` };
  if (version === '7') files['scripts/x.py'] = `# /// script\n# requires-python = ">=3.11"\n# ///\nprint("${nombre}")\n`;
  const listing = Object.entries(files).map(([p, c]) => ({ mode: '100644', path: p, sha: GH.blobSha(Buffer.from(c)) }));
  return { files, tree: GH.treeSha(listing), listing };
}
const SEIS = ['bmad-agent-pm', 'bmad-agent-dev'];          // de la 6 (la segunda no está en la 7 de planificación)
const SIETE = ['bmad-agent-pm', 'bmad', 'bmod-method'];     // de la 7: una se llama igual que una de la 6
const COMMIT6 = '6'.repeat(40);
const COMMIT7 = '7'.repeat(40);

/**
 * Un árbol del arnés de juguete: su manifiesto con la 6 y la 7, las bibliotecas reales del interruptor, la caché de
 * terceros con el manifiesto de cada carpeta, y `pilot` (null = sin bmad-pilot.json). `puesta`: qué versión está en el disco.
 */
function arbol({ pilot = null, puesta = '6', b7 = true } = {}) {
  const tree = tmp('bmadvar-arbol-');
  const cache = tmp('bmadvar-cache-');
  for (const rel of ['scripts/lib/bmad-switch.js', 'scripts/lib/uv-check.js', 'scripts/lib/node-floor.js', 'scripts/publishing/third-party-coverage.js', 'scripts/lib/clean-git-env.js', 'scripts/setup/harness/tycon-home.js']) {
    const to = path.join(tree, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), to);
  }
  const origins = {
    'b@6': { origin: 'https://example.com/bmad', commit: COMMIT6, license: 'MIT', license_source: 'LICENSE', copyright: 'c' },
    'b@7': { origin: 'https://example.com/bmad', commit: COMMIT7, license: 'MIT', license_source: 'LICENSE', copyright: 'c' },
  };
  const entrada = (n, v) => ({ target: `skills/${n}`, path: `src/${n}`, tree: skill(n, v).tree, omit: [] });
  const manifest = {
    retirement: 'done', own: [], derived: [], origins,
    third_party: SEIS.map((n) => ({ ...entrada(n, '6'), from: 'b@6', install: 'download', used_by: [], why: 'lab' })),
    ...(b7 ? { bmad7: { version: '7.1.0', from: 'b@7', entries: SIETE.map((n) => entrada(n, '7')) } } : {}),
  };
  fs.mkdirSync(path.join(tree, 'scripts', 'publishing'), { recursive: true });
  fs.writeFileSync(path.join(tree, 'scripts', 'publishing', 'third-party-skills.json'), JSON.stringify(manifest));
  // la caché de terceros, como la deja release.js: <commit12>/<destino>/ con su .tycon-release.json
  const cachear = (n, v, commit) => {
    const s = skill(n, v);
    const d = path.join(cache, commit.slice(0, 12), `skills__${n}`);
    for (const [p, c] of Object.entries(s.files)) { fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), c); }
    fs.writeFileSync(path.join(d, '.tycon-release.json'), JSON.stringify({ schema: 1, commit, tree: s.tree, files: s.listing.map((x) => ({ path: x.path, mode: x.mode, blob: x.sha })) }));
  };
  for (const n of SEIS) cachear(n, '6', COMMIT6);
  for (const n of SIETE) cachear(n, '7', COMMIT7);
  const poner = (n, v) => {
    const d = path.join(tree, 'skills', n);
    fs.rmSync(d, { recursive: true, force: true });
    for (const [p, c] of Object.entries(skill(n, v).files)) { fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), c); }
  };
  if (puesta === '6') for (const n of SEIS) poner(n, '6');
  if (puesta === '7') { poner('bmad-agent-dev', '6'); for (const n of SIETE) poner(n, '7'); }
  if (pilot) fs.writeFileSync(path.join(tree, 'bmad-pilot.json'), JSON.stringify(pilot));
  const pedidos = [];
  // la restitución de mentira: copia de la caché, como restoreThirdParty
  const restore = (entries) => { for (const e of entries) { pedidos.push(e.target); poner(e.target.replace('skills/', ''), e.commit === COMMIT7 ? '7' : '6'); } return { notes: [] }; };
  return { tree, cache, estado: tmp('bmadvar-estado-'), pedidos, poner, restore };
}
const PILOTO = { version: '7.1.0', machines: [{ id: ESTA, label: 'Mac de ejemplo' }] };
const UV_OK = { check: () => ({ ok: true, version: '0.7.2' }), warm: () => ({ ok: true, corridos: 1, sinRed: false, fallidos: [] }) };
const aplicar = (a, extra = {}) => lib().apply({ tree: a.tree, restore: a.restore, thirdPartyCache: a.cache, stateDir: a.estado, machine: () => ({ huella: ESTA }), uv: UV_OK, live: true, ...extra });
const hay = (a, n) => fs.existsSync(path.join(a.tree, 'skills', n));
const leer = (a, n) => fs.readFileSync(path.join(a.tree, 'skills', n, 'SKILL.md'), 'utf8');

// T1 BmadVariant_NoBlockOrOffWithSixInPlace_TouchesNothing
test('T1 BmadVariant_NoBlockOrOffWithSixInPlace_TouchesNothing', () => {
  let a = arbol({ b7: false });
  let r = aplicar(a);
  assert.deepEqual([r.version, a.pedidos], ['6', []]);
  a = arbol();
  r = aplicar(a);
  assert.deepEqual([r.version, a.pedidos, r.notes], ['6', [], []], 'apagado y la 6 en su lugar: callado');
});

// T2 BmadVariant_InPilotWithUv_PutsSeven
// 🔴 Falla con: una máquina del piloto que se queda con la 6, o una 7 a medias (sin las que se llaman igual).
test('T2 BmadVariant_InPilotWithUv_PutsSeven', () => {
  const a = arbol({ pilot: PILOTO });
  const r = aplicar(a);
  assert.equal(r.version, '7.1.0');
  assert.deepEqual(a.pedidos.sort(), SIETE.map((n) => `skills/${n}`).sort());
  assert.match(leer(a, 'bmad-agent-pm'), /7/);
  assert.match(leer(a, 'bmad-agent-dev'), /6/, 'la de la 6 que la 7 de planificación no trae sigue');
  a.pedidos.length = 0;
  assert.deepEqual([aplicar(a).version, a.pedidos], ['7.1.0', []], 'con la 7 en su lugar, la segunda vez no pide nada');
});

// T3 BmadVariant_InPilotWithoutUv_StaysSixAndSays
test('T3 BmadVariant_InPilotWithoutUv_StaysSixAndSays', () => {
  const a = arbol({ pilot: PILOTO });
  const r = aplicar(a, { uv: { check: () => ({ ok: false, falta: 'uv', comando: 'brew install uv' }), warm: () => assert.fail('no calienta sin uv') } });
  assert.deepEqual([r.version, a.pedidos], ['6', []]);
  assert.match(r.notes.join('\n'), /BMAD 7.*brew install uv/);
});

// T4 BmadVariant_OutOfPilotWithSeven_RestoresSixAndRemovesSevenOnly
// 🔴 Falla con: la vuelta atrás que deja la 7 (o sus carpetas propias) en la máquina que salió de la lista.
test('T4 BmadVariant_OutOfPilotWithSeven_RestoresSixAndRemovesSevenOnly', () => {
  const a = arbol({ pilot: { ...PILOTO, machines: [{ id: 'fedcba9876543210', label: 'Otra' }] }, puesta: '7' });
  const r = aplicar(a);
  assert.equal(r.version, '6');
  assert.deepEqual(a.pedidos, ['skills/bmad-agent-pm']);
  assert.match(leer(a, 'bmad-agent-pm'), /6/);
  assert.deepEqual([hay(a, 'bmad'), hay(a, 'bmod-method')], [false, false], 'las que sólo tiene la 7 se sacan');
});

// T5 BmadVariant_HandEditedFolder_NotReplacedNorRemoved
// 🔴 Falla con: borrar o pisar lo que una persona cambió a mano: una carpeta que no es la 6 ni la 7 del arnés queda como está.
test('T5 BmadVariant_HandEditedFolder_NotReplacedNorRemoved', () => {
  const a = arbol({ pilot: { ...PILOTO, machines: [{ id: 'fedcba9876543210', label: 'Otra' }] }, puesta: '7' });
  fs.appendFileSync(path.join(a.tree, 'skills', 'bmad-agent-pm', 'SKILL.md'), 'mi cambio\n');
  fs.appendFileSync(path.join(a.tree, 'skills', 'bmad', 'SKILL.md'), 'mi cambio\n');
  const r = aplicar(a);
  assert.deepEqual(a.pedidos, [], 'la tocada no se repone');
  assert.match(leer(a, 'bmad-agent-pm'), /mi cambio/);
  assert.equal(hay(a, 'bmad'), true, 'la tocada no se borra');
  assert.equal(hay(a, 'bmod-method'), false, 'la que sigue igual sí');
  assert.match(r.notes.join('\n'), /skills\/bmad-agent-pm.*a mano/);
  assert.match(r.notes.join('\n'), /skills\/bmad\b.*a mano/);
});

// T6 BmadVariant_FreshTree_PutsWhatItNeeds
test('T6 BmadVariant_FreshTree_PutsWhatItNeeds', () => {
  const a = arbol({ pilot: PILOTO });
  fs.appendFileSync(path.join(a.tree, 'skills', 'bmad-agent-pm', 'SKILL.md'), 'raro\n');
  const r = aplicar(a, { live: false });
  assert.equal(r.version, '7.1.0');
  assert.ok(a.pedidos.includes('skills/bmad-agent-pm'), 'en un árbol recién bajado no hay cambios de una persona: se pone');
});

// T7 BmadVariant_WarmsUvCacheOncePerVersion_NoNetworkRetries
test('T7 BmadVariant_WarmsUvCacheOncePerVersion_NoNetworkRetries', () => {
  const a = arbol({ pilot: PILOTO });
  let calientes = 0;
  let red = false;
  const uv = { check: () => ({ ok: true }), warm: ({ dirs }) => { calientes++; assert.ok(dirs.some((d) => d.endsWith(path.join('skills', 'bmad')))); return red ? { ok: true, corridos: 1, sinRed: false, fallidos: [] } : { ok: false, corridos: 1, sinRed: true, fallidos: [] }; } };
  let r = aplicar(a, { uv });
  assert.match(r.notes.join('\n'), /sin red/);
  red = true;
  aplicar(a, { uv });
  aplicar(a, { uv });
  assert.equal(calientes, 2, 'sin red se reintenta; con la caché llena, no se vuelve a correr');
  r = aplicar(a, { uv, live: false });
  assert.equal(calientes, 2, 'en un árbol recién bajado no se calienta (las rutas cambian al instalarlo)');
});
