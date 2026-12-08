'use strict';
/**
 * harness-relocate.test.js — `harness.js relocate [--check]`: la mudanza A MANO de lo registrado por el nombre viejo del
 * lugar del arnés. En Node a propósito: corre igual en el agente Windows.
 *
 * El nombre viejo del lugar (place.js) sigue resolviendo, y lo que una máquina registró por él sigue
 * andando. Ninguna máquina se muda sola (la mudanza por el perfil es el primer paso del retiro): la persona
 * corre `relocate` cuando quiere. Comprueba sólo leyendo (los dos nombres a la misma carpeta, la copia fija de arranque
 * al día), toma la copia del mecanismo, corre `--reroot <viejo> <lugar>`, cambia la línea de CLAUDE.md y el id de su
 * pieza, y dice qué cambió. No guarda estado: una corrida cortada se termina corriéndolo otra vez.
 *
 * Qué fija:
 *   T23 --check (el plan, sin escribir), relocate (copia `relocate`, cero por el viejo salvo los permisos, una línea de
 *       CLAUDE.md, el id de la pieza), otra vez («nada que cambiar», sin escribir), en modo `developer` y con TYCON_UPDATE=0;
 *   T24 startup, update y apply NUNCA mudan: lo registrado por el viejo queda igual;
 *   T25 cada precondición rota (1, sin tocar nada); un relocate matado a mitad (TYCON_RELOCATE_DIE_AT, variable de
 *       prueba) y, antes de volver a correrlo, un permiso nuevo guardado por otra sesión: la segunda corrida termina y el
 *       permiso sigue; y `rollback` a la copia de antes: los archivos vuelven a nombrar el viejo, el viejo resuelve y
 *       doctor lo vuelve a contar;
 *   T25r la vuelta atrás a una copia de antes del retiro del nombre viejo lo repone hacia el lugar si lo restaurado lo usa;
 *   T25n esa decisión sola, en proceso: lo que la cuenta no pudo mirar (un archivo que no parsea o no se lee) no es «nadie
 *       lo usa» y se dice; un uso a la vista alcanza para reponer; un comando propio de una subcarpeta es un uso; y la
 *       cuenta se hace con la biblioteca cargada antes de mover los árboles, no con la del árbol restaurado.
 */
// las suites que lanzan harness.js no bajan el Node del arnés de nodejs.org
process.env.TYCON_HARNESS_NODE = '0';
const LABLIB = require('./lib/relocate-lab.js');

const LAB = LABLIB.createLab('harness-relocate');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const test = require('node:test');
const assert = require('node:assert');

const { ROOT, PLACE, placeOf, legacyOf, link, machineEnv, machine, homeHash, hookCommands, readJson, legacyMentions } = LABLIB;
const LN = require(path.join(ROOT, 'scripts', 'lib', 'legacy-names.js'));
const { clone, home } = LABLIB.makeLab(LAB);
test.after(() => { try { fs.rmSync(LAB, { recursive: true, force: true }); } catch (_) { /* nada */ } });

const OLD_IMPORT = `@~/.claude/${PLACE.LEGACY_PLACE_NAME}/README.md`;
const NEW_IMPORT = `@~/.claude/${PLACE.PLACE_NAME}/INDEX.md`;   // la de hoy: el índice pasó a INDEX.md
const pipelineDir = (h) => path.join(h, '.claude', '.tycon-pipeline');
const stateFile = (h) => path.join(pipelineDir(h), 'harness-state.json');

/** La copia fija de arranque y del programa, como la deja `install` (la del árbol). */
function fixedCopy(h, tree) {
  const src = path.join(tree, 'scripts', 'setup');
  const dst = path.join(pipelineDir(h), 'harness');
  fs.mkdirSync(path.join(dst, 'program', 'harness'), { recursive: true });
  for (const f of ['bootstrap.js', 'bootstrap-fallback.sh', 'bootstrap-fallback.ps1']) fs.copyFileSync(path.join(src, 'harness', f), path.join(dst, f));
  // los módulos del programa y la lista fija de skills con datos, que team.js lee de su carpeta (la copia
  // fija la lleva; sin ella relocate dice «la copia fija de arranque no es la del árbol», como con un módulo que falta)
  for (const f of fs.readdirSync(path.join(src, 'harness')).filter((n) => n.endsWith('.js') || n === 'team-skill-extras.json')) fs.copyFileSync(path.join(src, 'harness', f), path.join(dst, 'program', 'harness', f));
  fs.copyFileSync(path.join(src, 'harness.js'), path.join(dst, 'program', 'harness.js'));
}
/** Una máquina ya instalada que registró cosas por el nombre viejo (sin LaunchAgents: no los necesita esta prueba). */
function installed(name, { mode = 'managed' } = {}) {
  const h = home(name); const C = clone(`arbol-${name}`, { full: true });
  const m = machine(LAB, h, C, { plists: false });
  fixedCopy(h, C);
  fs.writeFileSync(stateFile(h), JSON.stringify({
    schema: 1, mode, tree: C, tree_before: mode === 'developer' ? C : null, sources: [], channel: 'stable',
    version: { number: '0.0.1-lab', installed_at: '2026-10-05T00:00:00.000Z' },
    managed: [{ kind: 'import', where: m.files.claudeMd, id: OLD_IMPORT, version: '0.0.1-lab' }],
    hold: null, notice: null, last_fetch: null, last_apply: null, last_health: null, failed: null,
    bootstrap: { version: null, sha256: {} },
  }, null, 2));
  return { h, C, m };
}
function harness(h, tree, args, env = {}) {
  const r = spawnSync(process.execPath, [path.join(tree, 'scripts', 'setup', 'harness.js'), ...args], { encoding: 'utf8', env: machineEnv(h, env), timeout: 120000 });
  return { rc: r.status, signal: r.signal, out: String(r.stdout || ''), err: String(r.stderr || ''), all: String(r.stdout || '') + String(r.stderr || '') };
}
const registered = (h, tree) => LN.countRegistered({ from: legacyOf(h), home: h, env: machineEnv(h), tree });
/** Lo que relocate toca (para «no tocó nada»): la máquina menos la carpeta del mecanismo (registro, candado, copias). */
const machineHash = (h) => homeHash(h, { skip: [pipelineDir(h)] });
const snapshots = (h) => { try { return fs.readdirSync(path.join(pipelineDir(h), 'harness', 'backups')).filter((n) => /^\d{8}-\d{6}/.test(n)).sort(); } catch (_) { return []; } };
const manifest = (h, name) => readJson(path.join(pipelineDir(h), 'harness', 'backups', name, 'manifest.json'));

// ── T23 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T23 Relocate_Manual_SnapshotRerootImport_Idempotent_AnyMode', () => {
  const { h, C, m } = installed('mudanza');
  // --check: el plan, sin escribir (ni siquiera la carpeta del mecanismo)
  const hash0 = homeHash(h);
  const chk = harness(h, C, ['relocate', '--check']);
  assert.strictEqual(chk.rc, 0, chk.all);
  assert.match(chk.out, /settings\.json/, chk.out);
  assert.match(chk.out, /CLAUDE\.md/, chk.out);
  assert.strictEqual(homeHash(h), hash0, '--check escribió algo');
  // relocate
  const r = harness(h, C, ['relocate']);
  assert.strictEqual(r.rc, 0, r.all);
  const snaps = snapshots(h);
  assert.strictEqual(snaps.length, 1, `copias: ${snaps.join(', ')}`);
  assert.strictEqual(manifest(h, snaps[0]).reason, 'relocate');
  const left = registered(h, C);
  assert.ok(left.files.every((f) => f.count === f.permissions), `queda algo por el viejo fuera de los permisos: ${JSON.stringify(left.files)}`);
  assert.ok(left.total > 0, 'los permisos tienen que quedar con las dos formas (la vieja sigue)');
  const s = readJson(m.files.settings);
  assert.ok(s.permissions.allow.some((p) => p.includes(`/.claude/${PLACE.PLACE_NAME}/`)), 'el permiso no tiene la forma nueva al lado');
  assert.ok(hookCommands(s).some((c) => c.includes('lab-real.js') && c.includes(C)), 'tocó el hook por la ruta real');
  const md = fs.readFileSync(m.files.claudeMd, 'utf8').split('\n').map((l) => l.trim());
  assert.strictEqual(md.filter((l) => l === NEW_IMPORT).length, 1, `CLAUDE.md: ${md.join(' | ')}`);
  assert.ok(!md.includes(OLD_IMPORT), 'CLAUDE.md sigue con la línea vieja');
  const st = readJson(stateFile(h));
  assert.deepStrictEqual(st.managed.filter((p) => p.kind === 'import').map((p) => p.id), [NEW_IMPORT], 'el id de la pieza registrada');
  assert.match(r.out, /settings\.json/, r.out);
  assert.match(r.out, /total/i, r.out);
  assert.match(r.out, /\/hooks/, `cambió el hooks.json de Codex y no dijo que hay que volver a aprobarlos: ${r.out}`);
  assert.doesNotMatch(r.out, /la deshace/, 'promete que rollback deshace todo (sólo vuelve lo que nadie tocó después)');
  assert.match(r.out, /\.bak-reroot-/, 'no dice dónde quedaron los respaldos de cada archivo');
  // una nota propia en CLAUDE.md que nombra la ruta vieja no es la línea de arranque: relocate no la muda y doctor no la
  // cuenta como algo que relocate mudaría
  fs.appendFileSync(m.files.claudeMd, `nota mía: antes leía ~/.claude/${PLACE.LEGACY_PLACE_NAME}/guides\n`);
  const docNote = JSON.parse(harness(h, C, ['doctor', '--json']).out);
  assert.ok(!docNote.registered_by_legacy.files.some((f) => f.file === 'CLAUDE.md'), `doctor cuenta la nota de CLAUDE.md: ${JSON.stringify(docNote.registered_by_legacy)}`);
  // otra vez: «nada que cambiar» y no escribe
  const hash1 = homeHash(h);
  const again = harness(h, C, ['relocate']);
  assert.strictEqual(again.rc, 0, again.all);
  assert.match(again.out, /nada que cambiar/, again.out);
  assert.strictEqual(homeHash(h), hash1, 'la segunda ejecución escribió algo');
  // con las dos líneas en CLAUDE.md, queda una
  const both = installed('dos-lineas');
  fs.appendFileSync(both.m.files.claudeMd, `${NEW_IMPORT}\n`);
  assert.strictEqual(harness(both.h, both.C, ['relocate']).rc, 0);
  const lines = fs.readFileSync(both.m.files.claudeMd, 'utf8').split('\n').map((l) => l.trim());
  assert.deepStrictEqual(lines.filter((l) => l === NEW_IMPORT || l === OLD_IMPORT), [NEW_IMPORT]);
  // en modo developer y con TYCON_UPDATE=0, igual
  for (const [name, opts, env] of [['developer', { mode: 'developer' }, {}], ['update-apagado', {}, { TYCON_UPDATE: '0' }]]) {
    const x = installed(name, opts);
    const rr = harness(x.h, x.C, ['relocate'], env);
    assert.strictEqual(rr.rc, 0, `${name}: ${rr.all}`);
    assert.ok(registered(x.h, x.C).files.every((f) => f.count === f.permissions), `${name}: no mudó`);
  }
});

// ── T24 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T24 Relocate_NeverFromStartupUpdateApply', () => {
  // por construcción: el módulo sólo lo carga el subcomando relocate
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'harness.js'), 'utf8');
  const uses = src.split('\n').filter((l) => /mod\('relocate'\)/.test(l));
  const body = (name) => { const i = src.indexOf(`function ${name}(`); const j = src.indexOf('\nfunction ', i + 1); return src.slice(i, j); };
  assert.ok(uses.length >= 1, 'harness.js no usa relocate.js');
  for (const fn of ['cmdStartup', 'cmdUpdate', 'cmdApply', 'doUpdate', 'cmdInstall']) assert.doesNotMatch(body(fn), /relocate/, `${fn} nombra relocate`);
  // y corriéndolos: lo registrado por el viejo no cambia
  const { h, C, m } = installed('nunca-solo');
  const before = registered(h, C).total;
  const hooksBefore = hookCommands(readJson(m.files.settings)).join('\n');
  const mdBefore = fs.readFileSync(m.files.claudeMd, 'utf8');
  for (const cmd of [['startup'], ['update', '--check'], ['apply']]) harness(h, C, cmd, { TYCON_UPDATE: '0', TYCON_STARTUP_DETACH: '0' });
  assert.strictEqual(registered(h, C).total, before, 'startup, update o apply mudaron algo');
  assert.strictEqual(hookCommands(readJson(m.files.settings)).join('\n'), hooksBefore, 'cambiaron los hooks');
  // la línea sigue por el nombre viejo; sólo cambia el archivo al que apunta (README.md pasa a INDEX.md):
  // eso no es mudarla
  const legacyIndex = OLD_IMPORT.replace(/README\.md$/, 'INDEX.md');
  assert.strictEqual(fs.readFileSync(m.files.claudeMd, 'utf8'), mdBefore.split(OLD_IMPORT).join(legacyIndex), 'cambió CLAUDE.md más allá del archivo del índice');
  // y después de relocate, ni startup ni update ni apply vuelven a traer nada por el viejo (las copias que gestiona el
  // arnés —comandos, pre-commit global— no cuentan: se refrescan solas y su texto es del árbol)
  assert.strictEqual(harness(h, C, ['relocate']).rc, 0);
  const onlyPerms = () => registered(h, C).files.every((f) => f.count === f.permissions);
  assert.ok(onlyPerms(), `después de relocate queda algo fuera de los permisos: ${JSON.stringify(registered(h, C).files)}`);
  for (const cmd of [['startup'], ['update', '--check'], ['apply']]) harness(h, C, cmd, { TYCON_UPDATE: '0', TYCON_STARTUP_DETACH: '0' });
  assert.ok(onlyPerms(), `startup/update/apply volvieron a traer algo por el viejo: ${JSON.stringify(registered(h, C).files)}`);
});

// ── T25 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T25 Relocate_Preconditions_KilledThenPersonEdits_RollbackOlderStillRuns', () => {
  // (a) el lugar y el viejo a clones distintos
  const a = installed('distintos');
  const other = clone('otro');
  fs.unlinkSync(legacyOf(a.h)); link(other, legacyOf(a.h));
  const ha = machineHash(a.h);
  const ra = harness(a.h, a.C, ['relocate']);
  assert.strictEqual(ra.rc, 1, ra.all);
  assert.match(ra.all, /distint/, ra.all);
  assert.match(ra.all, /--link/, ra.all);
  assert.strictEqual(machineHash(a.h), ha, 'tocó algo con los nombres a clones distintos');
  // (b) la copia fija de arranque vieja
  const b = installed('copia-vieja');
  fs.appendFileSync(path.join(pipelineDir(b.h), 'harness', 'bootstrap.js'), '\n// la de antes\n');
  const hb = machineHash(b.h);
  const rb = harness(b.h, b.C, ['relocate']);
  assert.strictEqual(rb.rc, 1, rb.all);
  assert.match(rb.all, /copia fija/, rb.all);
  assert.strictEqual(machineHash(b.h), hb, 'tocó algo con la copia fija vieja');
  // (c) el lugar que no resuelve
  const c = installed('sin-lugar');
  fs.unlinkSync(placeOf(c.h)); link(c.C, placeOf(c.h)); fs.unlinkSync(placeOf(c.h));
  fs.unlinkSync(legacyOf(c.h)); link(c.C, legacyOf(c.h));
  const hc = machineHash(c.h);
  const rc = harness(c.h, c.C, ['relocate']);
  assert.strictEqual(rc.rc, 1, rc.all);
  assert.strictEqual(machineHash(c.h), hc, 'tocó algo sin el lugar');
  // (d) el nombre viejo ya no existe y quedaron hooks por él (rotos): doctor lo dice como aviso y relocate los muda
  const g = installed('viejo-borrado');
  fs.unlinkSync(legacyOf(g.h));
  const dg = JSON.parse(harness(g.h, g.C, ['doctor', '--json']).out);
  assert.ok(dg.warn.some((w) => /ya no resuelve/.test(w)), `doctor no avisa los registros rotos: ${JSON.stringify(dg.warn)} ${JSON.stringify(dg.ok.filter((o) => /viejo/.test(o)))}`);
  assert.ok(!dg.ok.some((o) => /sigue andando/.test(o)), 'doctor dice que sigue andando sin el viejo');
  const rg = harness(g.h, g.C, ['relocate']);
  assert.strictEqual(rg.rc, 0, rg.all);
  assert.ok(registered(g.h, g.C).files.every((f) => f.count === f.permissions), `sin el viejo, relocate no mudó: ${rg.all}`);
  // (e) el nombre viejo es una carpeta real (el clon vive ahí): no hay nada que mudar, y doctor no manda a relocate
  const e = installed('viejo-es-el-clon');
  fs.unlinkSync(legacyOf(e.h)); fs.mkdirSync(path.join(legacyOf(e.h), 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(legacyOf(e.h), 'scripts', 'install-tycon-hooks.sh'), '');
  const he = machineHash(e.h);
  const re = harness(e.h, e.C, ['relocate']);
  assert.strictEqual(re.rc, 0, re.all);
  assert.match(re.out, /tu clon/, re.out);
  assert.strictEqual(machineHash(e.h), he, 'mudó con el viejo como carpeta real');
  const de = JSON.parse(harness(e.h, e.C, ['doctor', '--json']).out);
  assert.ok(![...de.ok, ...de.warn].some((x) => /harness\.js relocate/.test(x)), `doctor manda a relocate con el viejo como carpeta real: ${JSON.stringify(de.ok.filter((o) => /viejo/.test(o)))}`);
  // matado a mitad, una sesión que guarda un permiso, otra corrida: termina y el permiso sigue
  const k = installed('cortado');
  const killed = harness(k.h, k.C, ['relocate'], { TYCON_RELOCATE_DIE_AT: 'after-reroot' });
  assert.ok(killed.rc !== 0, `no se cortó: ${killed.all}`);
  // el candado del corrido que murió queda tomado, pero su PID ya no existe: la corrida siguiente lo pisa en el acto, sin
  // esperar los 10 minutos (un candado de un proceso VIVO sigue diciendo «otra sesión»: T38
  // de harness-state.test.js)
  const lockDir = path.join(pipelineDir(k.h), 'harness', 'harness.lock');
  assert.ok(fs.existsSync(lockDir), 'el corte no dejó el candado tomado: la prueba no reproduce el caso');
  assert.ok(fs.readFileSync(k.m.files.claudeMd, 'utf8').includes(OLD_IMPORT), 'el corte tenía que quedar antes de CLAUDE.md');
  const s = readJson(k.m.files.settings);
  s.permissions.allow.push('Bash(npm test -- lab)');
  fs.writeFileSync(k.m.files.settings, JSON.stringify(s, null, 2));
  const fin = harness(k.h, k.C, ['relocate']);
  assert.strictEqual(fin.rc, 0, fin.all);
  assert.ok(readJson(k.m.files.settings).permissions.allow.includes('Bash(npm test -- lab)'), 'se perdió el permiso nuevo');
  assert.ok(fs.readFileSync(k.m.files.claudeMd, 'utf8').includes(NEW_IMPORT), 'la segunda ejecución no terminó CLAUDE.md');
  assert.ok(registered(k.h, k.C).files.every((f) => f.count === f.permissions), 'la segunda ejecución no terminó');
  // rollback a la copia de antes de relocate: vuelven a nombrar el viejo, el viejo resuelve, doctor lo cuenta
  const v = installed('vuelta');
  assert.strictEqual(harness(v.h, v.C, ['relocate']).rc, 0);
  const before = snapshots(v.h).find((n) => manifest(v.h, n).reason === 'relocate');
  assert.ok(before, `sin copia relocate: ${snapshots(v.h).join(', ')}`);
  const rb2 = harness(v.h, v.C, ['rollback', '--to', before]);
  assert.ok(legacyMentions(hookCommands(readJson(v.m.files.settings)).join('\n')) > 0, `los hooks no volvieron al viejo: ${rb2.all}`);
  assert.ok(fs.readFileSync(v.m.files.claudeMd, 'utf8').includes(OLD_IMPORT), `CLAUDE.md no volvió al viejo: ${rb2.all}`);
  assert.ok(fs.realpathSync(legacyOf(v.h)) === v.C, 'el viejo no resuelve');
  const doc = harness(v.h, v.C, ['doctor', '--json']);
  let j = null;
  try { j = JSON.parse(doc.out); } catch (_) { j = null; }
  assert.ok(j && j.registered_by_legacy && j.registered_by_legacy.total > 0, `doctor no lo cuenta: ${doc.out.slice(0, 400)}`);
});

// ── T25r ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Una vuelta atrás a una copia de ANTES de que el nombre viejo se retirara: lo que la copia devuelve (la línea de
// CLAUDE.md, y los hooks si settings.json no cambió después) vuelve a nombrar el viejo, y la vuelta atrás repone el
// enlace viejo hacia el lugar para que eso siga andando, sólo si lo retiró el arnés (su nota). Uno borrado a mano no
// vuelve, y una carpeta real con ese nombre no se pisa.
test('T25r Rollback_ToCopyBeforeRetirement_RestoresLegacyLinkOnlyIfUsed', () => {
  const retire = (k) => spawnSync(process.execPath, [path.join(k.C, 'scripts', 'lib', 'canonical-path.js'), '--ensure-link', '--clone', k.C, '--home', k.h], { encoding: 'utf8', env: machineEnv(k.h), timeout: 60000 });
  const exists = (p) => { try { fs.lstatSync(p); return true; } catch (_) { return false; } };
  // (1) relocate, el arranque siguiente retira el viejo (quedaron sólo permisos), y la vuelta atrás a la copia de antes
  const v = installed('vuelta-retirado');
  assert.strictEqual(harness(v.h, v.C, ['relocate']).rc, 0);
  const r = retire(v);
  assert.ok(!exists(legacyOf(v.h)), `la regla del lugar no retiró el viejo: ${r.stdout}${r.stderr}`);
  const before = snapshots(v.h).find((n) => manifest(v.h, n).reason === 'relocate');
  assert.ok(before, `sin copia relocate: ${snapshots(v.h).join(', ')}`);
  const rb = harness(v.h, v.C, ['rollback', '--to', before]);
  assert.ok(fs.readFileSync(v.m.files.claudeMd, 'utf8').includes(OLD_IMPORT), `CLAUDE.md no volvió a la línea por el viejo (la prueba no reproduce el caso): ${rb.all}`);
  assert.ok(exists(legacyOf(v.h)) && fs.lstatSync(legacyOf(v.h)).isSymbolicLink(), `la vuelta atrás no repuso el enlace viejo: ${rb.all}`);
  assert.ok(PLACE.samePath(path.resolve(path.dirname(legacyOf(v.h)), fs.readlinkSync(legacyOf(v.h))), placeOf(v.h)), 'el viejo repuesto no apunta al lugar');
  assert.strictEqual(fs.realpathSync(legacyOf(v.h)), fs.realpathSync(v.C), 'el viejo repuesto no resuelve al árbol');
  assert.match(rb.all, new RegExp(`repuse el nombre viejo`), `la vuelta atrás no dice que lo repuso: ${rb.all}`);
  // …queda anotado como pieza, como lo anota el aplicador: un uninstall enseguida lo saca y no queda colgado
  const managed = readJson(stateFile(v.h)).managed || [];
  assert.ok(managed.some((p) => p.kind === 'link' && p.id === PLACE.LEGACY_PLACE_NAME && PLACE.samePath(p.where, legacyOf(v.h))), `el enlace repuesto no quedó anotado: ${JSON.stringify(managed.filter((p) => p.kind === 'link'))}`);
  // …la regla del lugar ya no lo retira (lo usa la línea de CLAUDE.md) y doctor lo cuenta, sin rojo
  retire(v);
  assert.ok(exists(legacyOf(v.h)), 'la regla del lugar retiró el viejo con la línea de CLAUDE.md por él');
  const doc = harness(v.h, v.C, ['doctor', '--json']);
  let j = null;
  try { j = JSON.parse(doc.out); } catch (_) { j = null; }
  assert.ok(j && j.registered_by_legacy && j.registered_by_legacy.total > 0 && !(j.fail || []).length, `doctor: ${doc.out.slice(0, 400)}`);
  // …y un uninstall lo saca: no queda el nombre viejo colgado
  const un = harness(v.h, v.C, ['uninstall', '--yes']);
  assert.ok(!exists(legacyOf(v.h)), `uninstall dejó el nombre viejo repuesto: ${un.all.slice(-600)}`);
  // (2) uno que la persona borró a mano (sin la nota del retiro) no vuelve, aunque lo restaurado lo nombre
  const y = installed('vuelta-borrado-a-mano');
  assert.strictEqual(harness(y.h, y.C, ['relocate']).rc, 0);
  fs.unlinkSync(legacyOf(y.h));
  const by = snapshots(y.h).find((n) => manifest(y.h, n).reason === 'relocate');
  const rby = harness(y.h, y.C, ['rollback', '--to', by]);
  assert.ok(fs.readFileSync(y.m.files.claudeMd, 'utf8').includes(OLD_IMPORT), `(2) CLAUDE.md no volvió (la prueba no reproduce el caso): ${rby.all}`);
  assert.ok(!exists(legacyOf(y.h)), `(2) la vuelta atrás repuso un viejo que la persona borró: ${rby.all}`);
  // (3) una carpeta real con el nombre viejo no se pisa
  const x = installed('vuelta-carpeta');
  assert.strictEqual(harness(x.h, x.C, ['relocate']).rc, 0);
  retire(x);
  fs.mkdirSync(legacyOf(x.h)); fs.writeFileSync(path.join(legacyOf(x.h), 'mio.txt'), 'mío\n');
  const b2 = snapshots(x.h).find((n) => manifest(x.h, n).reason === 'relocate');
  harness(x.h, x.C, ['rollback', '--to', b2]);
  assert.ok(!fs.lstatSync(legacyOf(x.h)).isSymbolicLink() && fs.readFileSync(path.join(legacyOf(x.h), 'mio.txt'), 'utf8') === 'mío\n', 'la vuelta atrás pisó una carpeta real con el nombre viejo');
  // (4) el nombre viejo es un enlace colgado y lo restaurado lo usa: no se toca, pero se dice
  const w = installed('vuelta-colgado');
  assert.strictEqual(harness(w.h, w.C, ['relocate']).rc, 0);
  fs.unlinkSync(legacyOf(w.h)); fs.symlinkSync(path.join(w.h, 'no-existe'), legacyOf(w.h));
  const bw = snapshots(w.h).find((n) => manifest(w.h, n).reason === 'relocate');
  const rbw = harness(w.h, w.C, ['rollback', '--to', bw]);
  assert.ok(fs.readFileSync(w.m.files.claudeMd, 'utf8').includes(OLD_IMPORT), `(4) CLAUDE.md no volvió (la prueba no reproduce el caso): ${rbw.all}`);
  assert.match(rbw.all, /no lo repuse \(es un enlace colgado/, `(4) la vuelta atrás calló el viejo colgado: ${rbw.all}`);
  assert.strictEqual(fs.readlinkSync(legacyOf(w.h)), path.join(w.h, 'no-existe'), '(4) tocó el enlace colgado');
});

// ── T25n ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// La decisión de reponer el nombre viejo, sola y en proceso (sin copias ni vuelta atrás): con el nombre retirado por el
// arnés, lo que la cuenta no pudo mirar no cuenta como «nadie lo usa», y un comando propio de una subcarpeta es un uso.
test('T25n RestoreLegacy_UnreadCountIsNotUnused_SaysSo_SubfolderCommandIsAUse', () => {
  const H = require(path.join(ROOT, 'scripts', 'setup', 'harness.js'));
  assert.strictEqual(typeof H.restoreLegacyIfUsed, 'function', 'harness.js no exporta restoreLegacyIfUsed');
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const exists = (p) => { try { fs.lstatSync(p); return true; } catch (_) { return false; } };
  const USES = ['settings', 'codexHooks', 'codexToml', 'gitLocal', 'ownCommand'];
  /** Una máquina con el nombre viejo retirado por el arnés (su nota) y sólo los usos de `keep` de los que trae la de juguete. */
  const retired = (name, keep = [], { oldLibrary = false } = {}) => {
    const h = home(name); const C = clone(`arbol-${name}`, { full: true });
    // un árbol de antes: su biblioteca no mira las subcarpetas de los comandos ni anota lo que no pudo mirar
    if (oldLibrary) fs.writeFileSync(path.join(C, 'scripts', 'lib', 'legacy-names.js'), "'use strict';\nmodule.exports = { rerootMachine() { return null; }, countRegistered() { return { total: 0, files: [] }; } };\n");
    const m = machine(LAB, h, C, { plists: false });
    for (const f of USES.filter((u) => !keep.includes(u))) fs.unlinkSync(m.files[f]);
    fs.writeFileSync(m.files.claudeMd, '# sin la línea del índice\n');
    fs.unlinkSync(legacyOf(h));
    const note = path.join(TH.stateDir(h), 'legacy-place-retired.json');
    fs.mkdirSync(path.dirname(note), { recursive: true });
    fs.writeFileSync(note, `${JSON.stringify({ path: legacyOf(h), at: '2026-12-01T00:00:00.000Z', permissions: 0 })}\n`);
    const state = { managed: [], version: { number: '0.0.1-lab' } };
    const run = (more) => H.restoreLegacyIfUsed({ home: h, env: machineEnv(h), platform: process.platform, tree: C, opts: {} }, C, state, more);
    return { h, C, m, note, state, run };
  };
  // (0) nada lo usa y todo se pudo mirar: calla y no repone (lo de siempre)
  const quiet = retired('repone-nada');
  assert.strictEqual(quiet.run(), null, 'sin usos ni notas dijo algo');
  assert.ok(!exists(legacyOf(quiet.h)), '(0) repuso el nombre viejo sin que nada lo use');
  // (1) settings.json no parsea y nada más lo nombra: lo que tiene adentro no se miró. No repone a ciegas, pero lo dice
  const broken = retired('repone-no-parsea');
  fs.writeFileSync(path.join(broken.h, '.claude', 'settings.json'), '{ "hooks": ');
  const said = broken.run();
  assert.match(String(said), /no lo repuse \(no pude mirar todo lo registrado: settings\.json: no parsea\)/, `(1) calló que no pudo mirar settings.json: ${said}`);
  assert.match(String(said), /harness\.js doctor/, `(1) no dice cómo seguir: ${said}`);
  assert.ok(!exists(legacyOf(broken.h)), '(1) repuso el nombre viejo sin saber si algo lo usa');
  assert.ok(fs.existsSync(broken.note), '(1) borró la nota del retiro sin reponer el nombre');
  // (2) sólo permisos (que no son un uso) y un archivo sin mirar: tampoco calla
  const perms = retired('repone-permisos');
  fs.writeFileSync(path.join(perms.h, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: [`Bash(node ~/.claude/${PLACE.LEGACY_PLACE_NAME}/scripts/x.js:*)`] } }));
  fs.writeFileSync(path.join(perms.h, '.codex', 'hooks.json'), '{ roto');
  assert.match(String(perms.run()), /no lo repuse \(no pude mirar todo lo registrado: codex\/hooks\.json: no parsea\)/, '(2) con sólo permisos y un archivo sin mirar, calló');
  assert.ok(!exists(legacyOf(perms.h)), '(2) repuso el nombre viejo por un permiso');
  // (3) un uso a la vista alcanza para reponer, aunque otro archivo no se haya podido mirar
  const used = retired('repone-uso-y-nota', ['ownCommand']);
  fs.writeFileSync(path.join(used.h, '.claude', 'settings.json'), '{ roto');
  assert.match(String(used.run()), /^repuse el nombre viejo .*commands\/mine\.md/, '(3) con un uso a la vista no repuso');
  assert.ok(fs.lstatSync(legacyOf(used.h)).isSymbolicLink() && fs.realpathSync(legacyOf(used.h)) === fs.realpathSync(used.C), '(3) el nombre viejo repuesto no lleva al árbol');
  assert.ok(used.state.managed.some((p) => p.kind === 'link' && p.id === PLACE.LEGACY_PLACE_NAME), '(3) el enlace repuesto no quedó anotado');
  // (4) el único uso es un comando propio adentro de una subcarpeta de los comandos: es un uso, y repone
  const sub = retired('repone-subcarpeta');
  const nested = path.join(sub.h, '.claude', 'commands', 'team', 'mine.md');
  fs.mkdirSync(path.dirname(nested), { recursive: true });
  fs.writeFileSync(nested, `Corré \`node ~/.claude/${PLACE.LEGACY_PLACE_NAME}/scripts/lab/x.js\`.\n`);
  const back = sub.run();
  assert.match(String(back), /^repuse el nombre viejo .*commands\/team\/mine\.md/, `(4) no vio el comando de la subcarpeta: ${back}`);
  assert.ok(exists(legacyOf(sub.h)), '(4) el comando de la subcarpeta quedó nombrando un nombre que no resuelve');
  assert.ok(!fs.existsSync(sub.note), '(4) repuso el nombre y dejó la nota del retiro');
  // (5) el árbol restaurado es uno de antes: con su biblioteca el comando de la subcarpeta no se ve; con la que la
  // vuelta atrás cargó antes de mover los árboles, sí. Y la vuelta atrás la carga antes y se la pasa
  const old = retired('repone-arbol-de-antes', [], { oldLibrary: true });
  const oldNested = path.join(old.h, '.claude', 'commands', 'team', 'mine.md');
  fs.mkdirSync(path.dirname(oldNested), { recursive: true });
  fs.writeFileSync(oldNested, `Corré \`node ~/.claude/${PLACE.LEGACY_PLACE_NAME}/scripts/lab/x.js\`.\n`);
  assert.strictEqual(old.run(), null, '(5) la prueba no reproduce el caso: la biblioteca de antes vio el comando de la subcarpeta');
  assert.match(String(old.run({ lib: LN })), /^repuse el nombre viejo .*commands\/team\/mine\.md/, '(5) con la biblioteca cargada antes no repuso');
  const harnessSource = fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'harness.js'), 'utf8');
  const rollbackSource = harnessSource.slice(harnessSource.indexOf('function cmdRollback('), harnessSource.indexOf('function restoreLegacyIfUsed('));
  const loaded = rollbackSource.indexOf('legacyCountBefore = legacyLibForRollback(');
  const moved = rollbackSource.indexOf('RB.restore(');
  assert.ok(loaded > 0 && moved > loaded, '(5) la vuelta atrás no carga la biblioteca de la cuenta antes de mover los árboles');
  assert.ok(rollbackSource.includes('restoreLegacyIfUsed(ctx, state.tree, state, { lib: legacyCountBefore })'), '(5) la vuelta atrás no le pasa a la reposición la biblioteca que cargó antes');
  // (6) CLAUDE.md no se puede leer: su línea de arranque no se contó, y tampoco se calla
  if (LABLIB.IS_WIN || (typeof process.getuid === 'function' && process.getuid() === 0)) {
    process.stdout.write('# ⏭ T25n: NO MEDIDO — un CLAUDE.md que no se puede leer (Windows o root: no hay permiso que negar así)\n');
    return;
  }
  const locked = retired('repone-claude-md-cerrado');
  fs.chmodSync(locked.m.files.claudeMd, 0o000);
  let lockedSaid;
  try { lockedSaid = locked.run(); } finally { fs.chmodSync(locked.m.files.claudeMd, 0o644); }
  assert.match(String(lockedSaid), /no lo repuse \(no pude mirar todo lo registrado: CLAUDE\.md: no se pudo leer \(E[A-Z]+\)\)/, `(6) calló que no pudo leer CLAUDE.md: ${lockedSaid}`);
});

// ── T25p (T-646) ────────────────────────────────────────────────────────────────────────────────────────────────────
// Al deshacer una vuelta atrás desde la copia fija, el árbol instalado es el viejo: la cuenta de lo registrado por el
// nombre viejo se hace con la biblioteca del más nuevo de los dos (el instalado o el del programa que corre)
test('T25p RollbackLegacyCount_UsesTheNewerTreeLibrary — @fix-T-646', (t) => {
  // 🔴 mutación: usar siempre la del árbol instalado (la de un árbol de antes no mira las subcarpetas de los comandos)
  const H = require(path.join(ROOT, 'scripts', 'setup', 'harness.js'));
  const base = fs.mkdtempSync(path.join(require('os').tmpdir(), 'relocate-t25p-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const arbol = (nombre, version) => {
    const dir = path.join(base, nombre);
    fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify({ version }));
    fs.writeFileSync(path.join(dir, 'scripts', 'lib', 'legacy-names.js'), `module.exports = { quien: ${JSON.stringify(nombre)}, rerootMachine() {}, countRegistered() {} };\n`);
    return dir;
  };
  const viejo = arbol('instalado-viejo', '2026.11.01.3');
  const nuevo = arbol('corre-nuevo', '2026.12.08.40');
  assert.strictEqual(H.legacyLibForRollback(viejo, nuevo).quien, 'corre-nuevo', 'con el instalado más viejo, la del programa que corre');
  const instaladoNuevo = arbol('instalado-nuevo', '2026.12.09.1');
  assert.strictEqual(H.legacyLibForRollback(instaladoNuevo, nuevo).quien, 'instalado-nuevo', 'con el instalado más nuevo, la suya');
  const sinVersion = arbol('sin-version', '2026.12.10.1');
  fs.rmSync(path.join(sinVersion, 'version.json'));
  assert.strictEqual(H.legacyLibForRollback(sinVersion, nuevo).quien, 'sin-version', 'sin poder comparar, la del instalado, como siempre');
  assert.strictEqual(H.legacyLibForRollback(path.join(base, 'no-esta'), nuevo).quien, 'corre-nuevo', 'sin la del instalado, la del programa que corre');
});
