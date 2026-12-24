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
 *   T18 · lo que el interruptor le dice a la persona (falta uv con su comando, no se pudo preparar la 7) llega al aviso
 *        del arranque, también cuando sólo cambió la capa del equipo; con la capa que no se refrescó, no;
 *   T19 · la vez que la 7 queda puesta, se dice: activada, y que cada repo que planifica con BMAD pide su puesta a punto.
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
  for (const rel of ['scripts/lib/bmad-switch.js', 'scripts/lib/uv-check.js', 'scripts/lib/node-floor.js', 'scripts/publishing/third-party-coverage.js', 'scripts/publishing/detector.js', 'scripts/lib/clean-git-env.js', 'scripts/setup/harness/tycon-home.js']) {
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
  const bajadas = [];
  const red = { hay: true };
  // la restitución de mentira, como restoreThirdParty: al árbol (copia de la caché) o a una carpeta aparte, que deja la
  // entrada en la caché (la bajada antes de poner); sin red no baja nada
  const restore = (entries, dir) => {
    for (const e of entries) {
      const n = e.target.replace('skills/', '');
      const v = e.commit === COMMIT7 ? '7' : '6';
      if (dir && dir !== tree) { bajadas.push(e.target); if (red.hay) cachear(n, v, e.commit); continue; }
      pedidos.push(e.target); poner(n, v);
    }
    return { notes: [] };
  };
  return { tree, cache, estado: tmp('bmadvar-estado-'), pedidos, bajadas, red, poner, restore, sinCache7: () => fs.rmSync(path.join(cache, COMMIT7.slice(0, 12)), { recursive: true, force: true }) };
}
const PILOTO = { version: '7.1.0', machines: [{ id: ESTA, label: 'Mac de ejemplo' }] };
const UV_OK = { check: () => ({ ok: true, version: '0.7.2' }), warm: () => ({ ok: true, corridos: 1, sinRed: false, fallidos: [] }) };
// el lanzador de la instalación de fondo, apagado: una prueba nunca lanza un proceso de verdad en la casa del dev
const aplicar = (a, extra = {}) => lib().apply({ tree: a.tree, restore: a.restore, thirdPartyCache: a.cache, stateDir: a.estado, machine: () => ({ huella: ESTA }), uv: UV_OK, live: true, launch: () => false, ...extra });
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

// T7 BmadVariant_WarmsBeforePutting_FailureStaysSixUntilTomorrow
// 🔴 Falla con: la 7 puesta antes de calentar la caché de uv (sin red quedaría la 7 sin sus dependencias), o un intento
// fallido repetido en cada arranque.
test('T7 BmadVariant_WarmsBeforePutting_FailureStaysSixUntilTomorrow', () => {
  const a = arbol({ pilot: PILOTO });
  let calientes = 0;
  let ok = false;
  const uv = {
    check: () => ({ ok: true }),
    warm: ({ dirs }) => {
      calientes++;
      assert.ok(dirs.every((d) => d.startsWith(a.cache)), 'se calienta desde la caché de terceros, no desde el árbol');
      assert.match(leer(a, 'bmad-agent-pm'), /6/, 'todavía con la 6 al calentar');
      return ok ? { ok: true, corridos: 1, sinRed: false, fallidos: [] } : { ok: false, corridos: 1, sinRed: true, fallidos: [] };
    },
  };
  let r = aplicar(a, { uv, today: '2026-12-01' });
  assert.deepEqual([r.version, a.pedidos], ['6', []], 'sin red al calentar: queda la 6, sin poner nada');
  assert.match(r.notes.join('\n'), /sin red/);
  r = aplicar(a, { uv, today: '2026-12-01' });
  assert.deepEqual([calientes, r.version, r.notes], [1, '6', []], 'el mismo día no se reintenta ni se repite el aviso');
  ok = true;
  r = aplicar(a, { uv, today: '2026-12-02' });
  assert.deepEqual([calientes, r.version], [2, '7.1.0'], 'al día siguiente, con la caché llena, pone la 7');
  assert.match(leer(a, 'bmad-agent-pm'), /7/);
  aplicar(a, { uv, today: '2026-12-02' });
  aplicar(a, { uv, today: '2026-12-03', live: false });
  assert.equal(calientes, 2, 'calentada esta versión, no se vuelve a correr');
});

// T8 BmadVariant_NotInCache_DownloadsApartFirst
// 🔴 Falla con: bajar la 7 directo sobre el árbol en uso (un corte sin red la dejaría a medias).
test('T8 BmadVariant_NotInCache_DownloadsApartFirst', () => {
  const a = arbol({ pilot: PILOTO });
  a.sinCache7();
  a.red.hay = false;
  let r = aplicar(a, { today: '2026-12-01' });
  assert.deepEqual([r.version, a.pedidos], ['6', []], 'sin poder bajarla, queda la 6');
  assert.deepEqual(a.bajadas.sort(), SIETE.map((n) => `skills/${n}`).sort(), 'la bajada va a una carpeta aparte');
  assert.match(r.notes.join('\n'), /BMAD 7/);
  a.red.hay = true;
  r = aplicar(a, { today: '2026-12-02' });
  assert.equal(r.version, '7.1.0');
  assert.match(leer(a, 'bmad'), /7/);
});

// T9 BmadVariant_CutCopy_IsRepaired
// 🔴 Falla con: una carpeta que quedó a medias por un corte (sólo archivos del arnés, faltan algunos) tomada por cambiada
// a mano: no se repararía nunca.
test('T9 BmadVariant_CutCopy_IsRepaired', () => {
  let a = arbol({ pilot: PILOTO });
  fs.rmSync(path.join(a.tree, 'skills', 'bmad-agent-pm', 'SKILL.md'));   // el corte, justo después de vaciarla
  let r = aplicar(a, { today: '2026-12-01' });
  assert.equal(r.version, '7.1.0');
  assert.match(leer(a, 'bmad-agent-pm'), /7/);
  assert.doesNotMatch(r.notes.join('\n'), /a mano/);
  a = arbol({ pilot: { ...PILOTO, machines: [{ id: 'fedcba9876543210', label: 'Otra' }] }, puesta: '7' });
  fs.rmSync(path.join(a.tree, 'skills', 'bmod-method', 'scripts'), { recursive: true });   // la 7 a medias
  r = aplicar(a);
  assert.equal(hay(a, 'bmod-method'), false, 'la que sólo tiene la 7, a medias, también se saca');
  assert.doesNotMatch(r.notes.join('\n'), /a mano/);
});

// T10 BmadVariant_NoPilot_SharedFoldersLeftToTheUsualRepair
// 🔴 Falla con: sin bmad-pilot.json, un aviso de «cambios a mano» o un cambio en cómo se reparan las carpetas compartidas.
test('T10 BmadVariant_NoPilot_SharedFoldersLeftToTheUsualRepair', () => {
  const a = arbol();
  fs.appendFileSync(path.join(a.tree, 'skills', 'bmad-agent-pm', 'SKILL.md'), 'otro contenido\n');
  const r = aplicar(a);
  assert.deepEqual([r.version, a.pedidos, r.notes], ['6', [], []], 'la deja para la reposición de siempre, callado');
  const { missingThirdParty } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
  assert.deepEqual(missingThirdParty(a.tree, { thirdParty: a.cache }), ['skills/bmad-agent-pm'], 'y la reposición de siempre la ve');
  a.poner('bmad-agent-pm', '7');
  assert.deepEqual(missingThirdParty(a.tree, { thirdParty: a.cache }), [], 'con la 7 adentro, la reposición de la 6 no la toca: es del interruptor');
});

// T11 BmadVariant_SaysWhenItChangedFolders
// 🔴 Falla con: el interruptor sin decir si puso o sacó carpetas: `update` al día no sabe que tiene que correr el aplicador,
// y las carpetas nuevas de la 7 quedan sin su enlace hasta el arranque siguiente (laboratorio 6, grupo 11)
test('T11 BmadVariant_SaysWhenItChangedFolders', () => {
  const a = arbol({ pilot: PILOTO });
  assert.strictEqual(aplicar(a).changed, true, 'puso la 7');
  assert.strictEqual(aplicar(a).changed, false, 'con la 7 en su lugar no cambió nada');
  const b = arbol({ pilot: { ...PILOTO, machines: [{ id: 'fedcba9876543210', label: 'Otra' }] }, puesta: '7' });
  assert.strictEqual(aplicar(b).changed, true, 'volvió a la 6 y sacó las de la 7');
  assert.strictEqual(aplicar(arbol()).changed, false, 'apagado y la 6 en su lugar');
});

// T12 Update_UpToDate_TeamFirstThenSwitch_ApplierWhenFoldersChanged
// 🔴 Falla con: el interruptor decide antes de refrescar la capa del equipo (la vuelta que trae bmad-pilot.json todavía
// decide sin él: el piloto entra una vuelta tarde), o `update` al día no corre el aplicador cuando el interruptor puso o
// sacó carpetas (laboratorio 6, grupo 11)
test('T12 Update_UpToDate_TeamFirstThenSwitch_ApplierWhenFoldersChanged', () => {
  const RL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
  const orden = [];
  const up = RL.upToDateUpkeep({ refreshTeam: () => { orden.push('capa'); return { status: 'refreshed' }; }, variant: () => { orden.push('interruptor'); return { notes: ['n'], changed: true }; } });
  assert.deepStrictEqual(orden, ['capa', 'interruptor'], 'la capa primero: el interruptor decide con bmad-pilot.json ya puesto');
  assert.deepStrictEqual([up.team, up.notes, up.changed], [{ status: 'refreshed' }, ['n'], true]);
  const sinCapa = RL.upToDateUpkeep({ refreshTeam: null, variant: () => ({ notes: [], changed: false }) });
  assert.strictEqual(sinCapa.team, undefined, 'sin pedir la capa no se refresca');
  // el aplicador corre si la capa cambió o si el interruptor puso o sacó carpetas
  assert.strictEqual(RL.needsApplier({ team: { status: 'refreshed' } }), true);
  assert.strictEqual(RL.needsApplier({ bmadChanged: true }), true);
  assert.strictEqual(RL.needsApplier({ team: { status: 'same' }, bmadChanged: false }), false);
  assert.strictEqual(RL.needsApplier({}), false);
});

// T13 Update_UpToDate_TeamRefreshFailed_SwitchDoesNotRun
// 🔴 Falla con: el interruptor decide con una capa del equipo vieja o a medio refrescar (revisión de Codex del 5a): con el
// refresco fallido, lo instalado queda tal cual y se dice
test('T13 Update_UpToDate_TeamRefreshFailed_SwitchDoesNotRun', () => {
  const RL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
  let corrio = false;
  const up = RL.upToDateUpkeep({ refreshTeam: () => ({ status: 'failed', lines: ['no pude'] }), variant: () => { corrio = true; return { notes: [], changed: true }; } });
  assert.strictEqual(corrio, false, 'el interruptor no corre con la capa a medias');
  assert.strictEqual(up.changed, false);
  assert.match(up.notes.join('\n'), /BMAD.*capa del equipo.*no se pudo refrescar/);
  assert.deepStrictEqual(up.team, { status: 'failed', lines: ['no pude'] });
});

// T14 Startup_Windows_SwitchChangedFolders_ApplierNotSkipped
// 🔴 Falla con: el atajo de Windows saltea el aplicador porque su clave no cambió, aunque el interruptor haya puesto la 7
// hoy (ayer no se pudo): las carpetas nuevas quedaban sin enlace hasta un día (revisión de Opus del 5a)
test('T14 Startup_Windows_SwitchChangedFolders_ApplierNotSkipped', () => {
  const RL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
  const pieza = path.join(tmp('bmadvar-pieza-'), 'algo');
  fs.writeFileSync(pieza, 'x');
  // stable-data: el atajo mide la edad del último aplicador contra el reloj real; el caso arma «hace un minuto»
  const state = { last_apply_key: 'k', last_apply: new Date(Date.now() - 60 * 1000).toISOString(), version: { number: '1' }, last_health_version: '1', managed: [{ kind: 'file', where: pieza, id: 'algo' }] };
  const ctx = { env: { TYCON_HARNESS_APPLIER_PLATFORM: 'win32' }, home: tmp('bmadvar-casa-') };
  assert.ok(RL.applierUnchanged(ctx, state, { key: 'k' }), 'sin cambios del interruptor, el atajo saltea (el caso de siempre)');
  assert.strictEqual(RL.applierUnchanged(ctx, state, { key: 'k', bmadChanged: true }), null, 'con carpetas puestas o sacadas, corre');
});

// T15 BmadVariant_RestoreFailed_NotAChange
// 🔴 Falla con: `changed` aunque la reposición haya fallado: con una falla que se repite, el aplicador corre en cada update
test('T15 BmadVariant_RestoreFailed_NotAChange', () => {
  const a = arbol({ pilot: PILOTO });
  const r = aplicar(a, { restore: (entries, dir) => { if (dir && dir !== a.tree) return a.restore(entries, dir); throw new Error('disco lleno'); } });
  assert.strictEqual(r.changed, false, 'no puso nada');
  assert.match(r.notes.join('\n'), /no pude poner/);
});

// T16 BmadVariant_SevenInPlace_SetsAsideOldInstallerSix
// 🔴 Falla con: una máquina que pasa a la 7 y sigue con `~/_bmad` y las carpetas reales del instalador viejo de la 6 en
// `~/.claude/skills` (en la Mac mini se apartaron a mano, el 3/12); o algo apartado fuera del piloto, o sobre un árbol que
// todavía no está en uso.
test('T16 BmadVariant_SevenInPlace_SetsAsideOldInstallerSix', () => {
  const crypto = require('crypto');
  const casa = () => {
    const home = tmp('bmadvar-casa6-');
    const txt = '# tea 6\n';
    fs.mkdirSync(path.join(home, '_bmad', '_config'), { recursive: true });
    fs.mkdirSync(path.join(home, '_bmad', 'tea', 'bmad-tea'), { recursive: true });
    fs.writeFileSync(path.join(home, '_bmad', 'tea', 'bmad-tea', 'SKILL.md'), txt);
    const yaml = 'installation:\n  version: 6.3.0\n';
    const h = (x) => crypto.createHash('sha256').update(x).digest('hex');
    fs.writeFileSync(path.join(home, '_bmad', '_config', 'manifest.yaml'), yaml);
    // como el instalador real: su propio manifest.yaml también va en la lista de hashes
    fs.writeFileSync(path.join(home, '_bmad', '_config', 'files-manifest.csv'), `type,name,module,path,hash\n"yaml","manifest","_config","_config/manifest.yaml","${h(yaml)}"\n"md","SKILL","tea","tea/bmad-tea/SKILL.md","${h(txt)}"\n`);
    fs.mkdirSync(path.join(home, '.claude', 'skills', 'bmad-tea'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'skills', 'bmad-tea', 'SKILL.md'), txt);
    return { home, backupsRoot: path.join(home, '.tycon', 'backups') };
  };
  const quedan = (c) => [fs.existsSync(path.join(c.home, '_bmad')), fs.existsSync(path.join(c.home, '.claude', 'skills', 'bmad-tea'))];
  let c = casa();
  let r = aplicar(arbol({ pilot: PILOTO }), c);
  assert.deepEqual(quedan(c), [false, false], r.notes.join('\n'));
  assert.strictEqual(r.changed, true);
  assert.match(r.notes.join('\n'), /BMAD 6 del instalador viejo: aparté/);
  c = casa();
  aplicar(arbol(), c);
  assert.deepEqual(quedan(c), [true, true], 'fuera del piloto no se toca');
  c = casa();
  aplicar(arbol({ pilot: PILOTO }), { ...c, live: false });
  assert.deepEqual(quedan(c), [true, true], 'un árbol recién bajado todavía no está en uso: se aparta en la vuelta al día');
  c = casa();
  aplicar(arbol({ pilot: PILOTO }), { ...c, uv: { check: () => ({ ok: false, falta: 'uv', comando: 'brew install uv' }), warm: () => ({ ok: true }) } });
  assert.deepEqual(quedan(c), [true, true], 'sin uv sigue la 6: no se toca');
});

// T17 Startup_SetAsideNotes_ReachThePerson
// 🔴 Falla con: el arranque al día descarta las líneas de update, y con ellas lo que el arnés apartó (o no) de la casa:
// mueve carpetas de la persona sin decírselo (revisión de Fable de A489, hallazgo 1)
test('T17 Startup_SetAsideNotes_ReachThePerson', () => {
  const RL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
  const nota = 'BMAD 6 del instalador viejo: aparté ~/_bmad, sin cambios. Copia completa y cómo volver: /x/VOLVER.md';
  const up = RL.upToDateUpkeep({ refreshTeam: null, variant: () => ({ notes: ['otra', nota], changed: true, asideNotes: [nota] }) });
  assert.deepStrictEqual(up.asideNotes, [nota], 'las del apartado viajan aparte del resto');
  assert.strictEqual(RL.withAsideNotice(null, [nota]), nota, 'sin otro aviso, es el aviso');
  assert.strictEqual(RL.withAsideNotice('hay versión nueva', [nota]), `hay versión nueva · ${nota}`, 'con otro, se suma');
  assert.strictEqual(RL.withAsideNotice('x', []), 'x');
  // el interruptor las devuelve aparte
  const c = (() => {
    const crypto = require('crypto');
    const home = tmp('bmadvar-casa6b-');
    const yaml = 'installation:\n  version: 6.3.0\n';
    const h = (x) => crypto.createHash('sha256').update(x).digest('hex');
    fs.mkdirSync(path.join(home, '_bmad', '_config'), { recursive: true });
    fs.writeFileSync(path.join(home, '_bmad', '_config', 'manifest.yaml'), yaml);
    fs.writeFileSync(path.join(home, '_bmad', '_config', 'files-manifest.csv'), `type,name,module,path,hash\n"yaml","manifest","_config","_config/manifest.yaml","${h(yaml)}"\n`);
    return { home, backupsRoot: path.join(home, '.tycon', 'backups') };
  })();
  const r = aplicar(arbol({ pilot: PILOTO }), c);
  assert.ok(Array.isArray(r.asideNotes) && r.asideNotes.length === 1 && /aparté ~\/_bmad/.test(r.asideNotes[0]), JSON.stringify(r));
});

// T18 Startup_SwitchNotes_ReachThePerson
// 🔴 Falla con: el arranque al día que descarta las líneas de update, y con ellas «falta uv, instalalo con …»: la máquina
// sigue con la 6 sin que nadie se entere (T-498, la liberación de BMAD 7 llega con la capa del equipo, sin versión nueva)
test('T18 Startup_SwitchNotes_ReachThePerson', () => {
  const RL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
  const uv = '⚠️ BMAD 7: esta máquina sigue con la 6 porque falta uv. Instalalo: brew install uv';
  const aparte = 'BMAD 6 del instalador viejo: aparté ~/_bmad, sin cambios.';
  const up = RL.upToDateUpkeep({ refreshTeam: null, variant: () => ({ notes: [uv, aparte], changed: false, asideNotes: [aparte] }) });
  assert.deepStrictEqual(up.bmadNotes, [uv, aparte], 'las notas del interruptor viajan para el aviso');
  assert.deepStrictEqual(RL.startupBmadNotes(up), [uv, aparte], 'el arranque muestra todas, una vez cada una');
  assert.deepStrictEqual(RL.startupBmadNotes({ asideNotes: [aparte] }), [aparte], 'sin las del interruptor, las del apartado');
  assert.deepStrictEqual(RL.startupBmadNotes({}), [], 'sin nada, nada');
  const fallida = RL.upToDateUpkeep({ refreshTeam: () => ({ status: 'failed', lines: ['no pude'] }), variant: () => assert.fail('no corre') });
  assert.deepStrictEqual(RL.startupBmadNotes(fallida), [], 'con la capa sin refrescar, el aviso de la capa ya lo dice');
  // con el interruptor de verdad: sin uv, la nota con el comando es la que llega
  const a = arbol({ pilot: PILOTO });
  const r = aplicar(a, { uv: { check: () => ({ ok: false, falta: 'uv', comando: 'brew install uv' }), warm: () => assert.fail('no calienta sin uv') } });
  const real = RL.upToDateUpkeep({ refreshTeam: null, variant: () => r });
  assert.match(RL.startupBmadNotes(real).join('\n'), /BMAD 7.*brew install uv/);
});

// T19 BmadVariant_SevenPut_SaysItOnce
// 🔴 Falla con: una máquina que pasa a la 7 en silencio, sin saber que cada repo pide su puesta a punto.
test('T19 BmadVariant_SevenPut_SaysItOnce', () => {
  const a = arbol({ pilot: PILOTO });
  const r = aplicar(a);
  assert.equal(r.version, '7.1.0');
  const activada = r.notes.filter((n) => /activada/.test(n));
  assert.strictEqual(activada.length, 1, JSON.stringify(r.notes));
  assert.match(activada[0], /BMAD 7\.1\.0/);
  assert.match(activada[0], /bmad-repo-setup\.js/);
  assert.ok(!aplicar(a).notes.some((n) => /activada/.test(n)), 'con la 7 ya puesta, no se repite');
});

// T20 BmadVariant_InPilotWithoutUv_LaunchesTheInstallInTheBackground
// Una máquina que ya tenía el arnés no vuelve a correr la instalación: si sólo se avisara, podría quedar en la 6 para
// siempre. En el piloto y sin uv o sin Python, la actualización lanza la instalación de fondo, sin esperarla; con lo
// necesario instalado, la próxima actualización pone la 7.
// 🔴 Falla con: sólo avisar, lanzarla fuera del piloto o con uv listo, o lanzarla sobre una versión recién bajada (se mueve
// enseguida) o en `install --version` antes del «¿Instalo?».
test('T20 BmadVariant_InPilotWithoutUv_LaunchesTheInstallInTheBackground', () => {
  const sinUv = { check: () => ({ ok: false, falta: 'uv', comando: 'brew install uv' }), warm: () => assert.fail('no calienta sin uv') };
  const lanzadas = [];
  const launch = (o) => { lanzadas.push(o); return true; };
  const a = arbol({ pilot: PILOTO });
  const r = aplicar(a, { uv: sinUv, launch, home: '/casa/de/ana' });
  assert.strictEqual(r.version, '6', 'sigue en la 6 hasta que esté instalado');
  assert.deepStrictEqual(lanzadas.map((o) => [o.falta, o.home, o.stateDir]), [['uv', '/casa/de/ana', a.estado]]);
  assert.match(r.notes.join('\n'), /brew install uv/, 'el aviso de cada día sigue');
  // con uv listo, o fuera del piloto, no se lanza nada
  aplicar(arbol({ pilot: PILOTO }), { launch });
  aplicar(arbol({}), { uv: sinUv, launch });
  assert.strictEqual(lanzadas.length, 1);
  // un lanzador que tira no frena la actualización
  assert.strictEqual(aplicar(arbol({ pilot: PILOTO }), { uv: sinUv, launch: () => { throw new Error('sin node'); } }).version, '6');
  // sin lanzador dado, el del árbol (ensure-uv-python.js, lanzarDeFondo), y sólo sobre el árbol en uso
  const b = arbol({ pilot: PILOTO });
  const marca = path.join(b.estado, 'lanzado.json');
  fs.mkdirSync(path.join(b.tree, 'scripts', 'setup'), { recursive: true });
  // el guion de juguete es código fijo; la ruta de la marca va como dato, en un JSON al lado que el guion lee
  fs.writeFileSync(path.join(b.tree, 'scripts', 'setup', 'marca-t20.json'), JSON.stringify(marca));
  fs.writeFileSync(path.join(b.tree, 'scripts', 'setup', 'ensure-uv-python.js'), "module.exports = { lanzarDeFondo: (o) => { require('fs').writeFileSync(require('./marca-t20.json'), JSON.stringify(o.falta)); return true; } };\n");
  const sinLanzador = { uv: sinUv, launch: undefined, home: '/casa/de/ana' };
  aplicar(b, { ...sinLanzador, live: false });
  assert.ok(!fs.existsSync(marca), 'una versión recién bajada (o install --version) no lanza');
  aplicar(b, sinLanzador);
  assert.strictEqual(JSON.parse(fs.readFileSync(marca, 'utf8')), 'uv', 'el árbol en uso lanza con el guion del árbol');
});

// T710-1 BmadVariant_LegacyStateMachine_StampsGoToTheRealStateDir
// 🔴 Falla con: el interruptor recibe ~/.tycon/state aunque la máquina viva en el lugar de siempre. Sus sellos (uv
// calentado, «hoy no se pudo», el lanzamiento de uv de fondo) crean esa carpeta, y con ella el arnés cree que la máquina
// vive ahí: el estado se escribe en la carpeta nueva, la copia fija queda en la vieja y la actualización siguiente falla
// su salud y vuelve atrás (VM harness-win11, labadmin, 8/12: de la .36 a la .38).
test('T710-1 BmadVariant_LegacyStateMachine_StampsGoToTheRealStateDir', () => {
  const RL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const variant = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'bmad-variant.js'));
  const home = tmp('bmadvar-casa-vieja-');
  fs.mkdirSync(TH.legacyStateDir(home), { recursive: true });
  fs.writeFileSync(path.join(TH.legacyStateDir(home), 'harness-state.json'), '{}\n');
  const original = variant.apply;
  let recibido = null;
  variant.apply = (o) => { recibido = o.stateDir; return { notes: [], changed: false }; };
  try {
    RL.bmadVariant({ home, env: {} }, {}, tmp('bmadvar-arbol-'), { live: false });
  } finally { variant.apply = original; }
  assert.strictEqual(recibido, TH.legacyStateDir(home), 'los sellos van a la carpeta del estado en uso');
  assert.ok(!fs.existsSync(TH.ownStateDir(home)), 'no se crea la carpeta de la casa propia');
  assert.strictEqual(TH.stateDir(home), TH.legacyStateDir(home), 'la máquina sigue viviendo donde vivía');
});
