'use strict';
// move-home.test.js — casos de borde de la mudanza, como pruebas
// unitarias de scripts/setup/harness/move-home.js (sin red, sin instalar nada: un HOME de juguete por caso).
//
//   T28u · dropOldHooks: una carpeta del clon CON ESPACIO entre comillas se reconoce igual; un hook del clon cuyo
//          guion la versión nueva no trae se SACA y se dice, no se re-apunta a un archivo inexistente.
//   T28v · stageConfigMoved funde las secciones con su nombre viejo (los del mapa de renombres) con las actuales sin
//          dejar las dos formas; un tycon.json que es un ENLACE a otro archivo se funde igual, y uno
//          que ya apunta a la configuración propia no cuenta como pendiente.
//   T28w · advance: una excepción adentro de una etapa vuelve como { ok: false } (quien llama deshace y anota failed), y la
//          copia de seguridad tomada en la carpeta vieja se sigue en memoria cuando el estado se muda.
//
//   T46  · la casa propia sale del CONTEXTO: con un ambiente sin TYCON_HOME, `places`, el diario, `undo` y
//          `classifyPersonal` miran `<home pedida>/.tycon`, nunca la de quien corre (sin esto, el `undo` de T42, con el
//          ambiente vacío, borraría el arnés instalado de una máquina mudada).
//   T2360 · la copia de seguridad de una mudanza cortada, con el corte antes y después de anotar cada etapa: completada por
//          el arranque, se cierra y no queda el aviso de corte; deshecha, el aviso sigue.
//   T47  · nada de esta suite intentó escribir ni borrar en la casa real (scripts/tests/lib/real-home-guard.js, que
//          además lo frena). Va última.
//
// Uso: node --test scripts/tests/move-home.test.js
const GUARD = require('./lib/real-home-guard.js');   // primera línea que hace algo: frena y anota todo toque a la casa real
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const MH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'move-home.js'));
const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const SN = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'snapshot.js'));
const L = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'lock.js'));

const casa = (name) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `move-home-${name}-`));
  // nunca dentro del repo del arnés ni de una HOME de verdad (el nombre del repo no se escribe: lo publicado dice «el arnés»)
  if (d.startsWith(ROOT) || /agent-skills|\.claude\/|\.tycon\//.test(d)) throw new Error(`el laboratorio cayó en ${d}`);
  return d;
};
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(o, null, 2)}\n`); };
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const cmds = (settings) => readJson(settings).hooks.SessionStart.flatMap((b) => b.hooks.map((h) => h.command));

test('T28u DropOldHooks_PathWithSpace_Recognized_MissingScriptDroppedNotRepointed', () => {
  const lab = casa('hooks');
  const clone = path.join(lab, 'Nombre Apellido', 'clon');
  const tree = path.join(lab, 'Nombre Apellido', 'tycon', 'harness');
  fs.mkdirSync(path.join(clone, 'scripts', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(tree, 'scripts', 'hooks'), { recursive: true });
  for (const n of ['a.js', 'b.js']) fs.writeFileSync(path.join(tree, 'scripts', 'hooks', n), '');
  const settings = path.join(lab, 'settings.json');
  writeJson(settings, { hooks: { SessionStart: [{ hooks: [
    { type: 'command', command: `node "${clone}/scripts/hooks/a.js"` },          // ya reemplazado por el árbol nuevo: se saca
    { type: 'command', command: `node "${tree}/scripts/hooks/a.js"` },
    { type: 'command', command: `node "${clone}/scripts/hooks/b.js"` },          // sin reemplazo y el guion existe: se re-apunta
    { type: 'command', command: `node "${clone}/scripts/hooks/viejo.js"` },      // el árbol nuevo no lo trae: se saca y se dice
    { type: 'command', command: 'node "$HOME/.claude/.tycon-pipeline/harness/bootstrap.js"' },   // ajeno: queda
  ] }] } });
  const logs = [];
  const r = MH.dropOldHooks(settings, fs.realpathSync(clone), { newTree: tree, log: (l) => logs.push(l) });
  assert.equal(r.removed, 2, `sacados: ${JSON.stringify(r)}`);
  assert.equal(r.repointed, 1);
  assert.equal(r.dropped.length, 1);
  assert.deepEqual(r.kept, []);
  const after = cmds(settings);
  assert.deepEqual(after, [`node "${tree}/scripts/hooks/a.js"`, `node "${tree}/scripts/hooks/b.js"`, 'node "$HOME/.claude/.tycon-pipeline/harness/bootstrap.js"']);
  assert.ok(logs.some((l) => /viejo\.js/.test(l) && /NO trae/.test(l)), `el guion que la versión no trae se dice: ${logs.join(' | ')}`);
  // el mismo caso con comillas simples y sin comillas (sin espacio) también se reconoce
  const clone2 = path.join(lab, 'clon2'); fs.mkdirSync(path.join(clone2, 'scripts', 'hooks'), { recursive: true });
  writeJson(settings, { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `node '${clone2}/scripts/hooks/a.js'` }, { type: 'command', command: `node ${clone2}/scripts/hooks/b.js` }] }] } });
  const r2 = MH.dropOldHooks(settings, fs.realpathSync(clone2), { newTree: tree });
  assert.equal(r2.repointed, 2, JSON.stringify(r2));
  assert.deepEqual(cmds(settings), [`node '${tree}/scripts/hooks/a.js'`, `node ${tree}/scripts/hooks/b.js`]);
});

test('T28v ConfigMerge_OldSectionNamesNormalized_LinkedConfigMergedUnlessAlreadyOwn', () => {
  const home = casa('config');
  const env = { TYCON_HOME: path.join(home, '.tycon') };
  const ctx = { home, env, platform: process.platform, opts: {} };
  const oldTree = path.join(home, 'clon'); fs.mkdirSync(oldTree, { recursive: true });
  const oldConfig = TH.legacyConfigFile(home);
  const newConfig = TH.ownPaths({ env }).config;
  // (a) nombres viejos de sección en la vieja, nuevos en la propia: una sola forma al final, y lo de la propia gana
  writeJson(oldConfig, { rutas: { repos: '/repos' }, integraciones: { clockify: true, engram: false }, install: { profile: 'full' } });
  writeJson(newConfig, { paths: { maintained: '/clon' }, integrations: { engram: true }, github: { token: 'x' } });
  const log = () => {};
  // la etapa se llama con el diario mínimo que mira
  MH.__test.stageConfigMoved(ctx, { oldTree }, log);
  const merged = readJson(newConfig);
  assert.deepEqual(Object.keys(merged).sort(), ['github', 'install', 'integrations', 'paths']);
  assert.deepEqual(merged.paths, { repos: '/repos', maintained: '/clon' });
  assert.deepEqual(merged.integrations, { clockify: true, engram: true }, 'lo de la propia gana sobre la vieja, clave por clave');
  assert.equal(fs.lstatSync(oldConfig).isSymbolicLink(), true, 'la vieja queda como enlace');
  assert.equal(fs.realpathSync(oldConfig), fs.realpathSync(newConfig));
  // (b) ya mudada: el enlace a la propia no cuenta como pendiente
  assert.equal(MH.__test.configPending(MH.__test.places(ctx, oldTree)), false);
  // (c) un tycon.json que es un ENLACE a OTRO archivo (la persona lo tiene en su Dropbox): se funde igual
  const home2 = casa('config2');
  const env2 = { TYCON_HOME: path.join(home2, '.tycon') };
  const ctx2 = { home: home2, env: env2, platform: process.platform, opts: {} };
  const elsewhere = path.join(home2, 'otro-lado', 'tycon.json');
  writeJson(elsewhere, { ado: { org: 'https://dev.azure.com/acme' } });
  fs.mkdirSync(path.dirname(TH.legacyConfigFile(home2)), { recursive: true });
  fs.symlinkSync(elsewhere, TH.legacyConfigFile(home2));
  const p2 = MH.__test.places(ctx2, oldTree);
  assert.equal(MH.__test.configPending(p2), true, 'un enlace a otro archivo está pendiente de fundir');
  MH.__test.stageConfigMoved(ctx2, { oldTree }, log);
  assert.deepEqual(readJson(TH.ownPaths({ env: env2 }).config).ado, { org: 'https://dev.azure.com/acme' });
});

test('T28x CodexReapprovalNote_OnlyWithCodexPlugged_SameTextAsPlan', () => {
  // El aviso que va a la salida de migrate y al aviso del estado (lo que ve el arranque siguiente) — el mismo que
  // anticipa el plan (--dry-run, T27 de harness-move-home.test.sh)
  const note = MH.__test.codexReapprovalNote({ tools: ['claude', 'codex'] });
  assert.match(note, /Codex te va a pedir aprobar sus hooks una vez/);
  assert.match(note, /\/hooks/);
  assert.equal(MH.__test.codexReapprovalNote({ tools: ['claude'] }), null);
  assert.equal(MH.__test.codexReapprovalNote({}), null);
  // y el plan lo dice con las mismas palabras
  const planText = MH.planLines({ home: '/tmp/x', env: { TYCON_HOME: '/tmp/x/.tycon' }, opts: {} }, {
    p: MH.__test.places({ home: '/tmp/x', env: { TYCON_HOME: '/tmp/x/.tycon' } }, '/tmp/x/clon'), repo: { url: 'https://github.com/o/r' },
    target: { version: '2026.10.08.1', ref: 'main', commit: 'a'.repeat(40) }, channel: 'stable', tools: ['claude', 'codex'], oldConfigData: null,
  }).join('\n');
  assert.match(planText, /Codex te va a pedir aprobar sus hooks una vez/);
});

test('T28w Advance_StageThrows_ReturnsNotOk_SnapshotFollowsMovedState', () => {
  const home = casa('advance');
  const env = { TYCON_HOME: path.join(home, '.tycon') };
  const ctx = { home, env, platform: process.platform, opts: {} };
  const oldTree = path.join(home, 'clon'); fs.mkdirSync(path.join(oldTree, 'scripts'), { recursive: true });
  const oldState = TH.legacyStateDir(home);
  fs.mkdirSync(path.join(oldState, 'harness', 'backups', 'copia-1'), { recursive: true });
  fs.writeFileSync(path.join(oldState, 'harness', 'backups', 'copia-1', 'manifest.json'), '{}');
  writeJson(path.join(oldState, 'harness-state.json'), { schema: 1, tree: oldTree, sources: [] });
  fs.mkdirSync(path.join(home, '.tycon', 'harness'), { recursive: true });
  const snap = { dir: path.join(oldState, 'harness', 'backups', 'copia-1'), created: true };
  const H = { ensureLink: () => { throw new Error('EBUSY: la carpeta está tomada'); } };
  const j = { stage: 'installed', oldTree, links: { skills: { kind: 'absent' } }, notes: [] };
  const r = MH.__test.advance(ctx, j, H, { log: () => {}, snap });
  assert.equal(r.ok, false);
  assert.match(r.reason, /«links» falló: EBUSY/);
  assert.equal(snap.dir, path.join(home, '.tycon', 'backups', 'copia-1'), 'la copia se sigue a donde se mudó el estado');
  assert.ok(fs.existsSync(path.join(snap.dir, 'manifest.json')));
  assert.equal(fs.lstatSync(oldState).isSymbolicLink(), true, 'el estado ya se había mudado (un enlace atrás)');
});

// T42: el deshacer devuelve un enlace reescrito con su texto de antes. En Windows una unión guarda siempre una ruta
// absoluta, así que un texto relativo va como enlace simbólico; sin permiso para crearlo (EPERM), queda la unión al mismo
// lugar. Se mide con el creador de enlaces inyectado, desde cualquier sistema.
// 🔴 Sin el arreglo, en Windows el relativo vuelve como unión absoluta y pierde su texto.
test('T42 Undo_RelativeLinkOnWindows_KeepsItsText_JunctionOnlyWithoutPermission', () => {
  const home = casa('t42-relink');
  const target = path.join(home, 'extra', 'rel'); fs.mkdirSync(target, { recursive: true });
  const at = path.join(home, '.claude', 'agent-skills', 'skills', 'rel');
  const text = path.relative(path.dirname(at), target);
  const calls = [];
  MH.__test.relinkBack(text, at, 'win32', { symlink: (...a) => { calls.push(a); } });
  assert.deepEqual(calls, [[text, at, 'dir']], 'el relativo va como enlace simbólico de carpeta, con su texto');
  calls.length = 0;
  const sinPermiso = (...a) => { calls.push(a); if (a[2] !== 'junction') { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; } };
  assert.equal(MH.__test.relinkBack(text, at, 'win32', { symlink: sinPermiso }), 'union', 'devuelve «union» para que el deshacer lo diga');
  assert.deepEqual(calls, [[text, at, 'dir'], [target, at, 'junction']], 'sin permiso, la unión al mismo lugar');
  // el enlace está en la carpeta apartada, que después vuelve a su sitio: la unión apunta a donde el texto apunta desde ahí
  calls.length = 0;
  const finalAt = path.join(home, 'sitio', 'skills', 'rel');
  MH.__test.relinkBack(text, at, 'win32', { symlink: sinPermiso, finalAt });
  assert.deepEqual(calls[1], [path.resolve(path.dirname(finalAt), text), at, 'junction'], 'la unión se lee desde el lugar final');
  // carpeta o archivo se mira desde el lugar final: un archivo que sólo está visto desde ahí vuelve como enlace de archivo
  calls.length = 0;
  const lejos = path.join(home, 'sitio', 'notas.md'); fs.mkdirSync(path.dirname(lejos), { recursive: true }); fs.writeFileSync(lejos, 'x\n');
  const deLejos = path.relative(path.dirname(finalAt), lejos);
  MH.__test.relinkBack(deLejos, at, 'win32', { symlink: (...a) => { calls.push(a); }, finalAt });
  assert.deepEqual(calls, [[deLejos, at, 'file']], 'el tipo sale del lugar final');
  // un error al mirarlo que no es «no está» sube, sin crear nada
  calls.length = 0;
  const statReal = fs.statSync;
  fs.statSync = () => { const e = new Error('EACCES'); e.code = 'EACCES'; throw e; };
  try { assert.throws(() => MH.__test.relinkBack(text, at, 'win32', { symlink: (...a) => { calls.push(a); } }), /EACCES/); }
  finally { fs.statSync = statReal; }
  assert.deepEqual(calls, [], 'sin permiso para mirarlo: el error sube');
  calls.length = 0;
  MH.__test.relinkBack(text, at, 'darwin', { symlink: (...a) => { calls.push(a); } });
  assert.deepEqual(calls, [[text, at]], 'fuera de Windows, como siempre');
  // una carpeta por su ruta entera: la unión guarda el mismo texto
  calls.length = 0;
  MH.__test.relinkBack(target, at, 'win32', { symlink: (...a) => { calls.push(a); } });
  assert.deepEqual(calls, [[target, at, 'junction']], 'absoluto a una carpeta: la unión');
  // un archivo, relativo o por su ruta entera: enlace de archivo; sin permiso el error sube (una unión no nombra archivos)
  const file = path.join(home, 'extra', 'a.md'); fs.writeFileSync(file, 'x\n');
  const fileText = path.relative(path.dirname(at), file);
  for (const t of [fileText, file]) {
    calls.length = 0;
    MH.__test.relinkBack(t, at, 'win32', { symlink: (...a) => { calls.push(a); } });
    assert.deepEqual(calls, [[t, at, 'file']], `a un archivo (${t}): enlace de archivo`);
    calls.length = 0;
    assert.throws(() => MH.__test.relinkBack(t, at, 'win32', { symlink: sinPermiso }), /EPERM/, 'a un archivo sin permiso: el error sube');
    assert.deepEqual(calls, [[t, at, 'file']], '…sin intentar una unión');
  }
  // un destino que no está: como carpeta, igual que lo dejaba la unión
  calls.length = 0;
  const colgado = path.relative(path.dirname(at), path.join(home, 'no-esta'));
  MH.__test.relinkBack(colgado, at, 'win32', { symlink: (...a) => { calls.push(a); } });
  assert.deepEqual(calls, [[colgado, at, 'dir']], 'colgado: como carpeta');
  // otro error que no es de permiso sube, sin unión
  calls.length = 0;
  const ocupado = (...a) => { calls.push(a); const e = new Error('EEXIST'); e.code = 'EEXIST'; throw e; };
  assert.throws(() => MH.__test.relinkBack(text, at, 'win32', { symlink: ocupado }), /EEXIST/);
  assert.deepEqual(calls, [[text, at, 'dir']], 'otro error: sube sin intentar la unión');
});

// T42: la clasificación de lo que hay en la carpeta vieja de agent-skills — del arnés (está
// en el clon que corre), de terceros (destino o enlace en third-party-skills.json) o PERSONAL (lo demás: .trash, un archivo
// suelto, un enlace sano o colgado) — y la línea del plan con N y M.
test('T42 ClassifyOldEntries_Harness_ThirdParty_Personal_TrashFilesAndLinksArePersonal', () => {
  const home = casa('t42');
  const tree = path.join(home, 'clon');
  const old = path.join(home, '.claude', 'agent-skills');
  const mk = (...p) => fs.mkdirSync(path.join(...p), { recursive: true });
  const put = (f, t = 'x\n') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  // el clon que corre: una skill y un revisor del arnés, y el manifiesto de terceros con UN destino y un enlace
  put(path.join(tree, 'skills', 'tycon-pipeline', 'SKILL.md'));
  put(path.join(tree, 'agents', 'tycon-revisor.md'));
  writeJson(path.join(tree, 'scripts', 'publishing', 'third-party-skills.json'), { third_party: [
    { target: '.agents/skills/lab-third', links: ['.claude/skills/lab-third'] },
    { target: 'skills/bmad-x', links: [] },
    { target: 'agents/otro-rev.md', links: ['.claude/agents/otro-rev.md'] },
  ] });
  // la carpeta vieja: lo del arnés (con una edición a medias), terceros, y lo personal en todas sus formas
  put(path.join(old, 'skills', 'tycon-pipeline', 'SKILL.md'), 'trabajo a medias\n');
  put(path.join(old, 'skills', 'lab-third', 'SKILL.md'));
  put(path.join(old, 'skills', 'bmad-x', 'SKILL.md'));
  put(path.join(old, 'skills', 'mi-skill', 'SKILL.md'));
  put(path.join(old, 'skills', '.trash', 'vieja', 'SKILL.md'));
  put(path.join(old, 'skills', 'suelto.txt'));
  fs.symlinkSync(path.join(old, 'skills', 'mi-skill'), path.join(old, 'skills', 'enlace-sano'));
  fs.symlinkSync(path.join(home, 'no-existe'), path.join(old, 'skills', 'colgado'));
  put(path.join(old, 'agents', 'tycon-revisor.md'), 'editado\n');
  put(path.join(old, 'agents', 'otro-rev.md'));
  put(path.join(old, 'agents', 'mi-agente.md'));
  // ~/.claude/skills y ~/.claude/agents: enlaces que pasan por agent-skills (la máquina del equipo)
  mk(home, '.claude');
  fs.symlinkSync(path.join(old, 'skills'), path.join(home, '.claude', 'skills'));
  fs.symlinkSync(path.join(old, 'agents'), path.join(home, '.claude', 'agents'));

  const c = MH.__test.classifyPersonal({ home, oldSkillsDir: old, tree });
  assert.deepEqual(c.skills.harness, ['tycon-pipeline'], 'del arnés: lo que está en el clon que corre (gana aunque esté editado)');
  assert.deepEqual(c.skills.third, ['bmad-x', 'lab-third'], 'de terceros: por destino o por enlace del manifiesto');
  assert.deepEqual(c.skills.personal, ['.trash', 'colgado', 'enlace-sano', 'mi-skill', 'suelto.txt'], 'personal: lo demás, en todas sus formas');
  assert.deepEqual(c.skills.dangling, ['colgado'], 'el enlace colgado se cuenta y se dice');
  assert.deepEqual(c.agents.harness, ['tycon-revisor.md']);
  assert.deepEqual(c.agents.third, ['otro-rev.md']);
  assert.deepEqual(c.agents.personal, ['mi-agente.md']);
  assert.deepEqual(c.skills.inPlace, [], 'nada ya en su lugar: ~/.claude/skills es un enlace');
  assert.equal(c.skills.link, true); assert.equal(c.agents.link, true);
  const line = MH.__test.personalPlanLine(c);
  assert.match(line, /conserva 5 skills y 1 agente tuyos/);
  assert.match(line, /\.trash, colgado \(enlace colgado\), enlace-sano, mi-skill, suelto\.txt/);
  assert.match(line, /mi-agente\.md/);
  assert.match(line, /colgado \(enlace colgado\)/, 'el colgado va marcado');
  assert.match(line, /carpetas reales/);

  // sin nada personal: la línea dice 0 … 0 y no inventa nombres
  const home2 = casa('t42b');
  const old2 = path.join(home2, '.claude', 'agent-skills');
  put(path.join(old2, 'skills', 'tycon-pipeline', 'SKILL.md'));
  put(path.join(old2, 'agents', 'tycon-revisor.md'));
  const c2 = MH.__test.classifyPersonal({ home: home2, oldSkillsDir: old2, tree });
  assert.equal(c2.skills.personal.length + c2.agents.personal.length, 0);
  assert.match(MH.__test.personalPlanLine(c2), /conserva 0 skills y 0 agentes tuyos/);

  // ~/.claude/skills ya es una carpeta REAL con algo de la persona: cuenta como personal «ya en su lugar», no se mueve
  const home3 = casa('t42c');
  const old3 = path.join(home3, '.claude', 'agent-skills');
  put(path.join(old3, 'skills', 'tycon-pipeline', 'SKILL.md'));
  put(path.join(old3, 'skills', 'mia', 'SKILL.md'));
  put(path.join(home3, '.claude', 'skills', 'otra', 'SKILL.md'));
  const c3 = MH.__test.classifyPersonal({ home: home3, oldSkillsDir: old3, tree });
  assert.equal(c3.skills.link, false);
  assert.deepEqual(c3.skills.inPlace, ['otra']);
  assert.deepEqual(c3.skills.personal, ['mia']);
  assert.match(MH.__test.personalPlanLine(c3), /conserva 2 skills y 0 agentes tuyos/);
  assert.match(MH.__test.personalPlanLine(c3), /otra \(ya en su lugar\)/);

  // la carpeta vieja no es una carpeta real (ya era un enlace): nada que clasificar, nada que mover
  const home4 = casa('t42d');
  mk(home4, '.claude');
  fs.symlinkSync(tree, path.join(home4, '.claude', 'agent-skills'));
  const c4 = MH.__test.classifyPersonal({ home: home4, oldSkillsDir: path.join(home4, '.claude', 'agent-skills'), tree });
  assert.equal(c4.skills.personal.length + c4.agents.personal.length, 0);
  assert.equal(c4.oldIsDir, false);
  assert.deepEqual(c4.problems, []);

  // un manifiesto de terceros que está y NO se lee no es «sin terceros»: lo de terceros pasa por personal y el plan lo DICE
  const home5 = casa('t42e');
  const tree5 = path.join(home5, 'clon');
  put(path.join(tree5, 'skills', 'tycon-pipeline', 'SKILL.md'));
  put(path.join(tree5, 'scripts', 'publishing', 'third-party-skills.json'), '{ roto');
  const old5 = path.join(home5, '.claude', 'agent-skills');
  put(path.join(old5, 'skills', 'lab-third', 'SKILL.md'));
  const c5 = MH.__test.classifyPersonal({ home: home5, oldSkillsDir: old5, tree: tree5 });
  assert.deepEqual(c5.skills.personal, ['lab-third']);
  assert.equal(c5.problems.length, 1);
  assert.match(c5.problems[0], /third-party-skills\.json no se lee como JSON/);
  assert.match(MH.__test.personalPlanLine(c5), /⚠️ .*no se lee como JSON: lo de terceros se cuenta como personal/);

  // el deshacer de lo personal va lado por lado: si agents no puede volver (la carpeta apartada tiene un ARCHIVO donde iría
  // la carpeta), skills vuelve igual y el registro dice qué lado quedó a medias y dónde mirar
  const home7 = casa('t42g');
  const aside = path.join(home7, '.claude', 'agent-skills.before-migrate-x');
  put(path.join(home7, '.claude', 'skills', 'mia', 'SKILL.md'));
  put(path.join(home7, '.claude', 'agents', 'mio.md'));
  put(path.join(aside, 'skills', '.keep'));
  put(path.join(aside, 'agents'), 'un archivo donde iría la carpeta\n');
  const ctx7 = { home: home7, env: { TYCON_HOME: path.join(home7, '.tycon') }, platform: process.platform, opts: {} };
  const said = [];
  const j7 = { stage: 'personal', oldTree: path.join(home7, 'clon'), links: { skills: { aside, kind: 'dir' } },
    personal: { skills: { link: null, created: true, moved: ['mia'], kept: [], linksAdded: [] }, agents: { link: null, created: true, moved: ['mio.md'], kept: [], linksAdded: [] } } };
  MH.__test.undo(ctx7, j7, {}, { log: (l) => said.push(l), why: 'prueba' });
  // la carpeta apartada vuelve a su lugar (~/.claude/agent-skills) en el mismo deshacer: lo personal de skills está ahí
  const back7 = path.join(home7, '.claude', 'agent-skills');
  assert.ok(fs.existsSync(path.join(back7, 'skills', 'mia', 'SKILL.md')) || fs.existsSync(path.join(aside, 'skills', 'mia', 'SKILL.md')), 'skills volvió a la carpeta apartada (que vuelve a su lugar)');
  assert.ok(!fs.existsSync(path.join(home7, '.claude', 'skills')), 'la carpeta skills que creó la mudanza se sacó al quedar vacía');
  assert.ok(fs.existsSync(path.join(home7, '.claude', 'agents', 'mio.md')), 'agents no pudo volver: queda donde estaba, no se pierde');
  assert.ok(said.some((l) => /no pude volver lo personal de agents/.test(l) && l.includes(path.join(home7, '.claude', 'agents')) && l.includes(aside)), `el registro dice el lado y dónde mirar: ${said.join(' | ')}`);
  assert.ok(said.some((l) => /1 skills tuyo\(s\) vuelven a/.test(l)), 'y que skills sí volvió');

  // ~/.claude/skills es un enlace a una carpeta PROPIA del dev (no pasa por agent-skills):
  // no se toca; lo suyo cuenta «ya en su lugar» y lo personal va adentro
  const home8 = casa('t42h');
  const old8 = path.join(home8, '.claude', 'agent-skills');
  put(path.join(old8, 'skills', 'tycon-pipeline', 'SKILL.md'));
  put(path.join(old8, 'skills', 'mia', 'SKILL.md'));
  put(path.join(home8, 'mis-skills', 'propia', 'SKILL.md'));
  put(path.join(home8, 'mis-skills', 'tycon-pipeline', 'SKILL.md'), 'copia del arnés\n');   // una copia del arnés en la propia no es del dev
  mk(home8, '.claude');
  fs.symlinkSync(path.join(home8, 'mis-skills'), path.join(home8, '.claude', 'skills'));
  const c8 = MH.__test.classifyPersonal({ home: home8, oldSkillsDir: old8, tree });
  assert.equal(c8.skills.own, fs.realpathSync(path.join(home8, 'mis-skills')), 'el enlace a tu carpeta propia se reconoce');
  assert.deepEqual(c8.skills.inPlace, ['propia'], 'lo tuyo de la carpeta propia cuenta ya en su lugar; la copia del arnés no');
  assert.match(MH.__test.personalPlanLine(c8), /tu carpeta, por el enlace/);
  // la etapa: el enlace no se toca y lo personal va adentro de la carpeta propia
  const aside8 = path.join(home8, '.claude', 'agent-skills.before-migrate-x');
  fs.renameSync(old8, aside8);
  const ctx8 = { home: home8, env: { TYCON_HOME: path.join(home8, '.tycon') }, platform: process.platform, opts: {} };
  fs.mkdirSync(path.join(home8, '.tycon', 'harness'), { recursive: true });
  const j8 = { stage: 'links', oldTree: tree, links: { skills: { aside: aside8, kind: 'dir' } }, personalPlan: (() => { const o = {}; for (const s of MH.__test.PERSONAL_SIDES) o[s] = { personal: c8[s].personal, link: c8[s].link, linkTarget: c8[s].linkTarget, realDir: c8[s].realDir, own: c8[s].own }; return o; })(), personal: {}, notes: [] };
  MH.__test.stagePersonal(ctx8, j8, () => {});
  assert.equal(fs.lstatSync(path.join(home8, '.claude', 'skills')).isSymbolicLink(), true, 'el enlace a la carpeta propia sigue');
  assert.ok(fs.existsSync(path.join(home8, 'mis-skills', 'mia', 'SKILL.md')), 'lo personal fue a la carpeta propia');
  assert.ok(fs.existsSync(path.join(home8, 'mis-skills', 'propia', 'SKILL.md')), 'lo tuyo sigue');
  assert.deepEqual(j8.personal.skills.moved, ['mia']);

  // un enlace personal se muda con su SENTIDO: relativo → absoluto resuelto desde la carpeta vieja; adentro de la
  // carpeta vieja → la apartada; colgado sigue colgado
  const home9 = casa('t42i');
  const old9 = path.join(home9, '.claude', 'agent-skills');
  put(path.join(old9, 'skills', 'tycon-pipeline', 'SKILL.md'));
  put(path.join(old9, 'skills', 'mi-skill', 'SKILL.md'));
  put(path.join(home9, '.claude', 'extra', 'rel', 'SKILL.md'));
  fs.symlinkSync('../../extra/rel', path.join(old9, 'skills', 'rel'));                      // relativo, sano desde la carpeta vieja
  fs.symlinkSync(path.join(old9, 'skills', 'mi-skill'), path.join(old9, 'skills', 'hermana'));  // absoluto, adentro de la carpeta vieja
  fs.symlinkSync('../../../.agents/skills/gsap', path.join(old9, 'skills', 'gsap'));         // relativo y colgado (no existe)
  fs.symlinkSync('./tycon-pipeline', path.join(old9, 'skills', 'al-arnes'));                  // a algo del arnés, adentro de la carpeta vieja
  mk(home9, '.claude'); fs.symlinkSync(path.join(old9, 'skills'), path.join(home9, '.claude', 'skills'));
  const c9 = MH.__test.classifyPersonal({ home: home9, oldSkillsDir: old9, tree });
  assert.deepEqual(c9.skills.personal, ['al-arnes', 'gsap', 'hermana', 'mi-skill', 'rel']);
  assert.deepEqual(c9.skills.dangling, ['gsap']);
  const aside9 = path.join(home9, '.claude', 'agent-skills.before-migrate-x');
  fs.renameSync(old9, aside9);
  const ctx9 = { home: home9, env: { TYCON_HOME: path.join(home9, '.tycon') }, platform: process.platform, opts: {} };
  put(path.join(home9, '.tycon', 'harness', 'skills', 'tycon-pipeline', 'SKILL.md'), 'la versión instalada\n');
  const j9 = { stage: 'links', oldTree: tree, links: { skills: { aside: aside9, kind: 'dir' } }, personalPlan: { skills: { personal: c9.skills.personal, link: true, linkTarget: path.join(old9, 'skills'), realDir: false, own: null } }, personal: {}, notes: [] };
  MH.__test.stagePersonal(ctx9, j9, () => {});
  const sk9 = path.join(home9, '.claude', 'skills');
  assert.ok(fs.existsSync(path.join(sk9, 'rel', 'SKILL.md')), 'el relativo sano sigue sano (ahora absoluto)');
  assert.ok(fs.existsSync(path.join(sk9, 'hermana', 'SKILL.md')), 'el absoluto adentro de la carpeta vieja sigue a su hermana, ya movida');
  assert.equal(fs.lstatSync(path.join(sk9, 'gsap')).isSymbolicLink() && !fs.existsSync(path.join(sk9, 'gsap')), true, 'el colgado sigue colgado: no se activa nada que no estaba activo');
  assert.equal(fs.readlinkSync(path.join(sk9, 'al-arnes')), path.join(home9, '.tycon', 'harness', 'skills', 'tycon-pipeline'), 'el que apuntaba a algo del arnés apunta a la versión instalada');
  assert.equal(fs.readFileSync(path.join(sk9, 'al-arnes', 'SKILL.md'), 'utf8'), 'la versión instalada\n');
  assert.deepEqual(Object.keys(j9.personal.skills.relinked).sort(), ['al-arnes', 'gsap', 'hermana', 'rel']);
  // y el deshacer repone el texto original de cada enlace en la carpeta apartada (en Windows node escribe el texto de un
  // enlace simbólico con `\`: la misma ruta, con la barra del sistema)
  const conBarra = (t) => t.split('/').join(path.sep);
  MH.__test.undo(ctx9, j9, {}, { log: () => {}, why: 'prueba' });
  assert.equal(fs.readlinkSync(path.join(old9, 'skills', 'rel')), conBarra('../../extra/rel'), 'el relativo vuelve con su texto');
  assert.equal(fs.readlinkSync(path.join(old9, 'skills', 'gsap')), conBarra('../../../.agents/skills/gsap'));
  assert.equal(fs.readlinkSync(path.join(old9, 'skills', 'al-arnes')), conBarra('./tycon-pipeline'), 'el que apuntaba al arnés vuelve con su texto');

  // agent-skills es un ENLACE a un clon viejo que vive aparte (la transición del arnés unificado): lo personal de ese
  // clon se clasifica igual y la etapa lo ENLAZA (de un clon ajeno no se saca nada)
  const home10 = casa('t42j');
  const sep = path.join(home10, 'clon-viejo-de-skills');
  put(path.join(sep, 'skills', 'tycon-pipeline', 'SKILL.md'));
  put(path.join(sep, 'skills', 'mia', 'SKILL.md'));
  put(path.join(sep, '.git', 'HEAD'), 'ref\n');
  mk(home10, '.claude');
  fs.symlinkSync(sep, path.join(home10, '.claude', 'agent-skills'));
  fs.symlinkSync(path.join(home10, '.claude', 'agent-skills', 'skills'), path.join(home10, '.claude', 'skills'));
  const c10 = MH.__test.classifyPersonal({ home: home10, oldSkillsDir: path.join(home10, '.claude', 'agent-skills'), tree });
  assert.equal(c10.oldIsSeparate, true); assert.equal(c10.source, fs.realpathSync(sep));
  assert.deepEqual(c10.skills.personal, ['mia']);
  assert.match(MH.__test.personalPlanLine(c10), /enlazados desde tu clon viejo de skills/);
  const ctx10 = { home: home10, env: { TYCON_HOME: path.join(home10, '.tycon') }, platform: process.platform, opts: {} };
  fs.mkdirSync(path.join(home10, '.tycon', 'harness'), { recursive: true });
  const j10 = { stage: 'links', oldTree: tree, links: { skills: { aside: null, kind: 'link' } }, personalPlan: Object.assign({ oldIsSeparate: true, source: c10.source }, { skills: { personal: ['mia'], link: true, linkTarget: path.join(home10, '.claude', 'agent-skills', 'skills'), realDir: false, own: null } }), personal: {}, notes: [] };
  MH.__test.stagePersonal(ctx10, j10, () => {});
  assert.equal(fs.lstatSync(path.join(home10, '.claude', 'skills', 'mia')).isSymbolicLink(), true, 'mia quedó enlazada desde el clon viejo');
  assert.ok(fs.existsSync(path.join(sep, 'skills', 'mia', 'SKILL.md')), 'el clon viejo no se tocó');
  assert.deepEqual(j10.personal.skills.linked, ['mia']);
  // y el deshacer saca el enlace puesto, repone el enlace viejo de skills y no toca el clon
  MH.__test.undo(ctx10, j10, {}, { log: () => {}, why: 'prueba' });
  assert.ok(!fs.existsSync(path.join(home10, '.claude', 'skills', 'mia')) || fs.lstatSync(path.join(home10, '.claude', 'skills')).isSymbolicLink(), 'el enlace a mia se sacó (o skills volvió a ser el enlace viejo)');
  assert.equal(fs.lstatSync(path.join(home10, '.claude', 'skills')).isSymbolicLink(), true, 'skills vuelve a ser el enlace de antes');
  assert.ok(fs.existsSync(path.join(sep, 'skills', 'mia', 'SKILL.md')), 'el clon viejo sigue intacto tras deshacer');

  // (seguridad) un enlace a una carpeta FUERA de la carpeta de la persona no cuenta como propia: no se escribe ahí, y se dice
  const home12 = casa('t42l');
  const afuera = casa('t42l-afuera');
  put(path.join(afuera, 'ajena', 'SKILL.md'));
  const old12 = path.join(home12, '.claude', 'agent-skills');
  put(path.join(old12, 'skills', 'mia', 'SKILL.md'));
  mk(home12, '.claude');
  fs.symlinkSync(afuera, path.join(home12, '.claude', 'skills'));
  const c12 = MH.__test.classifyPersonal({ home: home12, oldSkillsDir: old12, tree });
  assert.equal(c12.skills.own, null, 'fuera de tu carpeta no es «tu carpeta propia»');
  assert.ok(c12.problems.some((w) => /apunta fuera de tu carpeta/.test(w)), 'y el plan lo dice');

  // reanudada tras un corte a mitad de la etapa: el enlace viejo ya no está y la carpeta vacía quedó; el
  // diario trae el destino del enlace desde el plan, y la carpeta cuenta como creada por la mudanza
  const home11 = casa('t42k');
  const aside11 = path.join(home11, '.claude', 'agent-skills.before-migrate-x');
  put(path.join(aside11, 'skills', 'mia', 'SKILL.md'));
  mk(home11, '.claude', 'skills');   // la carpeta vacía que quedó tras el corte
  const ctx11 = { home: home11, env: { TYCON_HOME: path.join(home11, '.tycon') }, platform: process.platform, opts: {} };
  fs.mkdirSync(path.join(home11, '.tycon', 'harness'), { recursive: true });
  const j11 = { stage: 'links', oldTree: tree, links: { skills: { aside: aside11, kind: 'dir' } }, personalPlan: { skills: { personal: ['mia'], link: true, linkTarget: path.join(home11, '.claude', 'agent-skills', 'skills'), realDir: false, own: null } }, personal: {}, notes: [] };
  MH.__test.stagePersonal(ctx11, j11, () => {});
  assert.equal(j11.personal.skills.created, true, 'la carpeta vacía cuenta como creada por la mudanza');
  assert.equal(j11.personal.skills.link, path.join(home11, '.claude', 'agent-skills', 'skills'), 'el destino del enlace viejo sale del plan');
  MH.__test.undo(ctx11, j11, {}, { log: () => {}, why: 'prueba' });
  assert.equal(fs.lstatSync(path.join(home11, '.claude', 'skills')).isSymbolicLink(), true, 'el deshacer repone el enlace viejo aunque la etapa se haya cortado');

  // un destino de enlace que no se puede mirar por PERMISO no es «un archivo» ni «no existe»: la etapa falla (y la
  // mudanza se deshace) en vez de inventar un enlace de archivo. El caso «readlink falla» no se puede forzar sin simular el
  // sistema de archivos (prohibido): queda sin prueba propia
  if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0) {
    const home13 = casa('t42m');
    const aside13 = path.join(home13, '.claude', 'agent-skills.before-migrate-x');
    put(path.join(home13, '.claude', 'cerrada', 'adentro', 'SKILL.md'));
    mk(aside13, 'skills');
    fs.symlinkSync(path.join(home13, '.claude', 'cerrada', 'adentro'), path.join(aside13, 'skills', 'sin-permiso'));
    const ctx13 = { home: home13, env: { TYCON_HOME: path.join(home13, '.tycon') }, platform: process.platform, opts: {} };
    fs.mkdirSync(path.join(home13, '.tycon', 'harness'), { recursive: true });
    const j13 = { stage: 'links', oldTree: tree, links: { skills: { aside: aside13, kind: 'dir' } }, personalPlan: { skills: { personal: ['sin-permiso'], link: false, linkTarget: null, realDir: false, own: null } }, personal: {}, notes: [] };
    fs.chmodSync(path.join(home13, '.claude', 'cerrada'), 0o000);   // justo antes del try: el finally lo repone siempre
    try {
      assert.throws(() => MH.__test.stagePersonal(ctx13, j13, () => {}), /EACCES/, 'mirar el destino sin permiso sube: es un fallo durante, no un enlace de archivo');
    } finally { fs.chmodSync(path.join(home13, '.claude', 'cerrada'), 0o755); }
  }

  // una carpeta vieja que está y no se puede leer no es «sin personales»: se dice (sólo donde el permiso se puede quitar)
  if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0) {
    const home6 = casa('t42f');
    const old6 = path.join(home6, '.claude', 'agent-skills');
    put(path.join(old6, 'skills', 'mia', 'SKILL.md'));
    fs.chmodSync(path.join(old6, 'skills'), 0o000);
    try {
      const c6 = MH.__test.classifyPersonal({ home: home6, oldSkillsDir: old6, tree });
      assert.equal(c6.skills.personal.length, 0);
      assert.equal(c6.problems.length, 1);
      assert.match(c6.problems[0], /skills no se pudo leer \(EACCES\)/);
      assert.match(MH.__test.personalPlanLine(c6), /conserva 0 skills y 0 agentes tuyos.*⚠️/);
    } finally { fs.chmodSync(path.join(old6, 'skills'), 0o755); }
  }
});

// T45: el perfil del equipo del clon pasa a la configuración propia como valores de la
// máquina. Sin esto, la máquina migrada queda con las integraciones, el paquete por defecto y la política de
// fábrica: la versión bajada no trae perfil-equipo.json y la mudanza no lo fundiría.
test('T45 ProfileFold_Classify_MachineWins_TransitionKeysSkipped_LineText', () => {
  const home = casa('t45');
  const env = { TYCON_HOME: path.join(home, '.tycon'), TYCON_ENGRAM: '0' };   // una variable puesta: gana al leer, pero no se escribe
  const ctx = { home, env, platform: process.platform, opts: {} };
  const oldTree = path.join(home, 'clon'); fs.mkdirSync(oldTree, { recursive: true });
  const newConfig = TH.ownPaths({ env }).config;
  const perfil = {
    ado: { org: 'https://dev.azure.com/acme' },
    integrations: { clockify: true, engram: true, mailbox: true, codex: 'detect', nightly: true },
    update: { channel: 'latest', apply: 'auto', skills_source: 'unified', source: 'internal' },
    packs: { default: 'all' },
    install: { profile: 'full', home: 'tycon' },
  };
  writeJson(path.join(oldTree, 'perfil-equipo.json'), perfil);
  // (a) la máquina ya tiene clockify apagada: gana lo suyo; lo demás viaja; las tres llaves de la transición no
  const own = { integrations: { clockify: false }, github: { token: 'x' } };
  const f = MH.__test.profileFold({ ctx, oldTree, ownConfigData: own });
  assert.equal(f.status, 'read', JSON.stringify(f));
  assert.equal(f.file, path.join(oldTree, 'perfil-equipo.json'));
  const rutas = (xs) => xs.map((m) => `${m.section}.${m.key}`).sort();
  assert.deepEqual(rutas(f.moves), ['ado.org', 'install.profile', 'integrations.codex', 'integrations.engram', 'integrations.mailbox', 'integrations.nightly', 'packs.default', 'update.apply', 'update.channel']);
  assert.deepEqual(rutas(f.had), ['integrations.clockify'], 'lo que la máquina ya tenía gana, clave por clave');
  assert.deepEqual(rutas(f.skipped), ['install.home', 'update.skills_source', 'update.source'], 'las llaves de la transición no viajan');
  assert.equal(f.moves.find((m) => m.key === 'codex').value, 'detect');
  assert.equal(f.moves.find((m) => m.key === 'engram').value, true, 'la variable TYCON_ENGRAM=0 no se escribe: viaja lo que dice el perfil');
  // la línea del plan: lo que pasa, lo que ya tenía, lo que no viaja; sin nombres internos
  const line = MH.__test.profileFoldLine(f, newConfig);
  assert.match(line, /^  perfil del equipo: .*perfil-equipo\.json → .*config\.json, como valores de la máquina \(la versión bajada no trae el perfil\): /);
  for (const w of ['ado.org', 'engram', 'mailbox', 'nightly', 'codex detect', 'canal latest', 'aplicación auto', 'paquete del stack all', 'perfil full']) assert.ok(line.includes(w), `la línea nombra «${w}»: ${line}`);
  assert.match(line, /· ya tenías: clockify \(gana lo tuyo\)/);
  assert.match(line, /· no viajan: update\.source, update\.skills_source, install\.home/);
  assert.doesNotMatch(line, /integraciones\.|rutas\./, 'los nombres son los del archivo, no los internos');
  // (b) la etapa funde también SIN tycon.json viejo, y la propia conserva lo suyo
  writeJson(newConfig, own);
  const j = { oldTree, profileFold: f, ownConfigText: fs.readFileSync(newConfig, 'utf8'), notes: [] };
  MH.__test.stageConfigMoved(ctx, j, () => {});
  const merged = readJson(newConfig);
  assert.deepEqual(merged.integrations, { clockify: false, engram: true, mailbox: true, codex: 'detect', nightly: true });
  assert.deepEqual(merged.ado, { org: 'https://dev.azure.com/acme' });
  assert.deepEqual(merged.update, { channel: 'latest', apply: 'auto' }, 'source y skills_source no se escriben');
  assert.deepEqual(merged.install, { profile: 'full' }, 'install.home no se escribe');
  assert.deepEqual(merged.packs, { default: 'all' });
  assert.deepEqual(merged.github, { token: 'x' }, 'lo propio queda');
  assert.equal(j.profileFolded, 9, 'el diario anota cuántos valores pasaron');
  // y el lector del árbol nuevo (sin perfil) lee lo mismo que el viejo (con perfil), con origen «maquina»
  const TC = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
  const newTree = path.join(home, '.tycon', 'harness'); fs.mkdirSync(newTree, { recursive: true });
  fs.mkdirSync(path.join(home, '.tycon', 'state'), { recursive: true }); fs.writeFileSync(path.join(home, '.tycon', 'state', 'harness-state.json'), '{}\n');
  const envRead = { TYCON_HOME: env.TYCON_HOME };
  const antes = TC.sinAnotar(() => TC.cargar({ home, env: envRead, arnes: oldTree }));
  const despues = TC.sinAnotar(() => TC.cargar({ home, env: envRead, arnes: newTree }));
  for (const k of ['ado.org', 'integraciones.engram', 'integraciones.mailbox', 'integraciones.nightly', 'integraciones.codex', 'update.channel', 'update.apply', 'packs.default', 'install.profile']) {
    const [s, c] = k.split('.');
    assert.deepEqual(despues.valores[s][c], antes.valores[s][c], `${k} igual antes y después`);
    assert.equal(despues.origenes[k], 'maquina', `${k} viene de la máquina después`);
  }
  assert.equal(despues.valores.integraciones.clockify, false);
  // (c) deshacer: la propia vuelve a como estaba (sin tycon.json viejo también)
  j.stage = 'config-moved';
  MH.__test.undo(ctx, j, {}, { log: () => {}, why: 'prueba' });
  assert.deepEqual(readJson(newConfig), own, 'la configuración propia volvió a como estaba');
  // (d) sin perfil: «nada que pasar»; con TYCON_PROFILE=0, igual; una propia que no existía se saca al deshacer
  const home2 = casa('t45b'); const tree2 = path.join(home2, 'clon'); fs.mkdirSync(tree2, { recursive: true });
  const ctx2 = { home: home2, env: { TYCON_HOME: path.join(home2, '.tycon') }, platform: process.platform, opts: {} };
  const f2 = MH.__test.profileFold({ ctx: ctx2, oldTree: tree2, ownConfigData: null });
  assert.equal(f2.status, 'absent'); assert.deepEqual(f2.moves, []);
  assert.match(MH.__test.profileFoldLine(f2, '/x/config.json'), /perfil del equipo: el clon no trae team-profile\.json \(ni perfil-equipo\.json, el nombre de antes\) — nada que pasar/);
  writeJson(path.join(tree2, 'perfil-equipo.json'), { packs: { default: 'all' } });
  const anulado = MH.__test.profileFold({ ctx: { ...ctx2, env: { ...ctx2.env, TYCON_PROFILE: '0' } }, oldTree: tree2, ownConfigData: null });
  assert.equal(anulado.status, 'absent', 'TYCON_PROFILE=0 corre sin perfil');
  assert.match(MH.__test.profileFoldLine(anulado, '/x/config.json'), /perfil del equipo: TYCON_PROFILE=0: .*sin perfil del equipo — nada que pasar/, 'con TYCON_PROFILE=0 el plan dice POR QUÉ no pasa nada, no «el clon no trae»');
  // la etapa con un tycon.json viejo que dejó de leerse en el medio: falla (se deshace), no «pasa» en silencio
  {
    const home5 = casa('t45e'); const tree5 = path.join(home5, 'clon'); fs.mkdirSync(tree5, { recursive: true });
    const ctx5 = { home: home5, env: { TYCON_HOME: path.join(home5, '.tycon') }, platform: process.platform, opts: {} };
    fs.mkdirSync(path.dirname(TH.legacyConfigFile(home5)), { recursive: true }); fs.writeFileSync(TH.legacyConfigFile(home5), '{ roto');
    assert.throws(() => MH.__test.stageConfigMoved(ctx5, { oldTree: tree5, profileFold: { status: 'read', file: 'x', moves: [{ section: 'packs', key: 'default', value: 'all' }] }, notes: [] }, () => {}), /dejó de leerse como JSON/);
    assert.equal(fs.existsSync(TH.ownPaths({ env: ctx5.env }).config), false, 'no se escribió nada');
  }
  const f2b = MH.__test.profileFold({ ctx: ctx2, oldTree: tree2, ownConfigData: null });
  const j2 = { oldTree: tree2, profileFold: f2b, ownConfigText: null, notes: [] };
  MH.__test.stageConfigMoved(ctx2, j2, () => {});
  const cfg2 = TH.ownPaths({ env: ctx2.env }).config;
  assert.deepEqual(readJson(cfg2), { packs: { default: 'all' } });
  j2.stage = 'config-moved';
  MH.__test.undo(ctx2, j2, {}, { log: () => {}, why: 'prueba' });
  assert.equal(fs.existsSync(cfg2), false, 'una propia que no existía se saca al deshacer');
  // (e) un perfil ROTO no es «sin perfil»: se dice con el archivo y el motivo (la precondición frena)
  fs.writeFileSync(path.join(tree2, 'perfil-equipo.json'), '{ "integrations": { "engram": "si" }, "telegram": { "chat_id": "123" } }\n');
  const f3 = MH.__test.profileFold({ ctx: ctx2, oldTree: tree2, ownConfigData: null });
  assert.equal(f3.status, 'broken', JSON.stringify(f3));
  assert.match(f3.reason, /perfil-equipo\.json/);
  assert.match(f3.reason, /engram|telegram/);
  fs.writeFileSync(path.join(tree2, 'perfil-equipo.json'), '{ roto');
  assert.equal(MH.__test.profileFold({ ctx: ctx2, oldTree: tree2, ownConfigData: null }).status, 'broken');
  // TYCON_PROFILE apuntando a un archivo que no existe: roto (la variable dice algo que no está), nunca «sin perfil»
  const f4 = MH.__test.profileFold({ ctx: { ...ctx2, env: { ...ctx2.env, TYCON_PROFILE: path.join(home2, 'no-existe.json') } }, oldTree: tree2, ownConfigData: null });
  assert.equal(f4.status, 'broken'); assert.match(f4.reason, /TYCON_PROFILE apunta a un archivo que no existe/);
  // la propia que existe y no se lee: la etapa falla (no se pisa: adentro viaja el permiso de GitHub)
  {
    const home7 = casa('t45g'); const tree7 = path.join(home7, 'clon'); fs.mkdirSync(tree7, { recursive: true });
    const ctx7 = { home: home7, env: { TYCON_HOME: path.join(home7, '.tycon') }, platform: process.platform, opts: {} };
    const cfg7 = TH.ownPaths({ env: ctx7.env }).config; fs.mkdirSync(path.dirname(cfg7), { recursive: true }); fs.writeFileSync(cfg7, '{ roto');
    assert.throws(() => MH.__test.stageConfigMoved(ctx7, { oldTree: tree7, profileFold: { status: 'read', file: 'x', moves: [{ section: 'packs', key: 'default', value: 'all' }] }, notes: [] }, () => {}), /no se lee como JSON: no fundo nada encima/);
    assert.equal(fs.readFileSync(cfg7, 'utf8'), '{ roto', 'la propia ilegible no se pisó');
  }
});

// T45b: el archivo de la máquina con el nombre de antes de una SECCIÓN (integraciones → integrations) cuenta como «ya lo
// tenía» y gana; al fundir, el archivo queda con un solo nombre, el actual, y se lee sin errores
test('T45b ProfileFold_OldSectionNameInMachineFile_CountsAsHad_MergedFileReadable', () => {
  {
    const TC2 = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
    {
      const home6 = casa('t45f'); const tree6 = path.join(home6, 'clon'); fs.mkdirSync(tree6, { recursive: true });
      const env6 = { TYCON_HOME: path.join(home6, '.tycon') };
      const ctx6 = { home: home6, env: env6, platform: process.platform, opts: {} };
      writeJson(path.join(tree6, 'perfil-equipo.json'), { integrations: { nightly: true, mailbox: true } });
      const oldCfg = { integraciones: { nightly: false } };
      writeJson(TH.legacyConfigFile(home6), oldCfg);
      const f6 = MH.__test.profileFold({ ctx: ctx6, oldTree: tree6, ownConfigData: null, oldConfigData: oldCfg });
      assert.deepEqual(f6.had.map((m) => m.key), ['nightly'], `el valor de la sección con su nombre de antes cuenta como «ya lo tenía»: ${JSON.stringify(f6)}`);
      assert.deepEqual(f6.moves.map((m) => m.key), ['mailbox']);
      MH.__test.stageConfigMoved(ctx6, { oldTree: tree6, profileFold: f6, ownConfigText: null, notes: [] }, () => {});
      const merged6 = readJson(TH.ownPaths({ env: env6 }).config);
      assert.deepEqual(merged6.integrations, { nightly: false, mailbox: true }, 'un solo nombre (el de hoy) y gana lo de la máquina');
      fs.mkdirSync(path.join(home6, '.tycon', 'state'), { recursive: true }); fs.writeFileSync(path.join(home6, '.tycon', 'state', 'harness-state.json'), '{}\n');
      const after6 = TC2.sinAnotar(() => TC2.cargar({ home: home6, env: env6, arnes: path.join(home6, '.tycon', 'harness') }));
      assert.deepEqual(after6.errores, [], 'el archivo fundido se lee sin errores');
      assert.equal(after6.valores.integraciones.nightly, false);
      // las dos formas con valores distintos en el archivo de la máquina: configuración rota → precondición, no una excepción
      const f7 = MH.__test.profileFold({ ctx: ctx6, oldTree: tree6, ownConfigData: null, oldConfigData: { integraciones: { nightly: false }, integrations: { nightly: true } } });
      assert.equal(f7.status, 'broken'); assert.match(f7.reason, /no se puede fundir/);
    }
  }
});

test('T46 OwnHome_ComesFromContext_EmptyEnvNeverFallsToRunnerHome', () => {
  const home = casa('t46');
  const own = path.join(home, '.tycon');
  const tree = path.join(home, 'clon');
  const ctx = { home, env: {}, platform: process.platform, opts: {} };   // el ambiente recortado: sin TYCON_HOME ni HOME
  const p = MH.__test.places(ctx, tree);
  assert.equal(p.own.root, own, 'sin TYCON_HOME en el ambiente del contexto, la casa propia es la de SU home');
  assert.equal(p.own.harness, path.join(own, 'harness'));
  assert.equal(p.newConfig, path.join(own, 'config.json'));
  assert.equal(MH.journalPath(ctx), path.join(own, MH.JOURNAL_NAME), 'y el diario de la mudanza también');
  assert.notEqual(p.own.root, TH.ownPaths({}).root, 'nunca la de quien corre');
  // una TYCON_HOME pedida en el ambiente del contexto gana, y una vacía sigue siendo un error que la nombra
  const other = path.join(home, 'otra');
  assert.equal(MH.__test.places({ ...ctx, env: { TYCON_HOME: other } }, tree).own.root, other);
  assert.throws(() => MH.__test.places({ ...ctx, env: { TYCON_HOME: '' } }, tree), /TYCON_HOME está definida pero vacía/);

  // undo con ese contexto saca lo que la mudanza puso en la casa PEDIDA (el diario no trae harnessExisted)
  for (const d of ['harness', 'previous']) { fs.mkdirSync(path.join(own, d), { recursive: true }); fs.writeFileSync(path.join(own, d, 'x'), ''); }
  fs.writeFileSync(path.join(own, 'swap.json'), '{}'); fs.writeFileSync(path.join(own, MH.JOURNAL_NAME), '{}');
  MH.__test.undo(ctx, { stage: 'installed', oldTree: tree }, {}, { log: () => {}, why: 'prueba' });
  for (const e of ['harness', 'previous', 'swap.json', MH.JOURNAL_NAME]) assert.ok(!fs.existsSync(path.join(own, e)), `${e} de la casa pedida se sacó`);

  // classifyPersonal: un ~/.claude/skills que apunta adentro de la casa propia de ESA home es del arnés, no «tu carpeta»
  const home2 = casa('t46b');
  fs.mkdirSync(path.join(home2, '.tycon', 'harness', 'skills'), { recursive: true });
  fs.mkdirSync(path.join(home2, '.claude'), { recursive: true });
  fs.symlinkSync(path.join(home2, '.tycon', 'harness', 'skills'), path.join(home2, '.claude', 'skills'), process.platform === 'win32' ? 'junction' : 'dir');
  const c = MH.__test.classifyPersonal({ home: home2, oldSkillsDir: path.join(home2, '.claude', 'agent-skills'), tree });
  assert.equal(c.skills.own, null, 'un enlace a la casa propia de esa home no se toma por carpeta del dev');
});

// ── T-713: la máquina partida (T-710) junta su configuración ─────────────────────────────────────────────────────────
// Una máquina que pasó a ~/.tycon/state sin mudarse lee ~/.tycon/config.json y deja de leer ~/.claude/tycon.json: el
// perfil, las integraciones, las aprobaciones que sólo estaban ahí se pierden en silencio. El arranque los funde con la
// regla de la mudanza (lo de config.json gana), guarda antes una copia de tycon.json y deja tycon.json como enlace.
const partida = (name, { old, own, migrated = false } = {}) => {
  const home = casa(name);
  const ctx = { home, env: {}, platform: process.platform, opts: {} };
  fs.mkdirSync(TH.ownStateDir(home), { recursive: true });
  writeJson(path.join(TH.ownStateDir(home), 'harness-state.json'), migrated ? { migrate_home: { status: 'done' } } : { version: { number: '2026.12.08.39' } });
  if (old !== undefined) { fs.mkdirSync(path.dirname(TH.legacyConfigFile(home)), { recursive: true }); fs.writeFileSync(TH.legacyConfigFile(home), typeof old === 'string' ? old : `${JSON.stringify(old, null, 2)}\n`); }
  if (own !== undefined) writeJson(TH.configFile(home), own);
  return { home, ctx, oldConfig: TH.legacyConfigFile(home), newConfig: TH.configFile(home) };
};
const VALOR = 'valor-de-prueba-del-permiso';

test('T713-1 SplitMachine_OldConfigFolded_OwnWins_BackupOutsideState_OldBecomesLink', () => {
  const c = partida('t713-funde', { old: { install: { profile: 'full' }, approvals: { delegated_signing: true }, integrations: { clockify: true, engram: false } }, own: { github: { token: VALOR }, integrations: { engram: true } } });
  const logs = [];
  assert.equal(MH.foldSplitConfig(c.ctx, { log: (l) => logs.push(l) }), true);
  const merged = readJson(c.newConfig);
  assert.deepEqual(merged.install, { profile: 'full' }, 'lo que sólo estaba en tycon.json pasa');
  assert.deepEqual(merged.approvals, { delegated_signing: true });
  assert.deepEqual(merged.integrations, { clockify: true, engram: true }, 'lo de config.json gana, clave por clave');
  assert.equal(merged.github.token, VALOR);
  if (process.platform !== 'win32') assert.equal(fs.statSync(c.newConfig).mode & 0o077, 0, 'config.json sigue sólo para la persona');
  assert.equal(fs.lstatSync(c.oldConfig).isSymbolicLink(), true, 'tycon.json queda como enlace');
  assert.equal(fs.realpathSync(c.oldConfig), fs.realpathSync(c.newConfig));
  // la copia de antes: al lado de tycon.json, nunca en la carpeta del estado (que se sube y se lista) ni en ~/.tycon
  const copias = fs.readdirSync(path.dirname(c.oldConfig)).filter((f) => /^tycon\.json\.before-fold-/.test(f));
  assert.equal(copias.length, 1, `una copia: ${copias}`);
  assert.deepEqual(readJson(path.join(path.dirname(c.oldConfig), copias[0])).install, { profile: 'full' });
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(path.dirname(c.oldConfig), copias[0])).mode & 0o077, 0, 'la copia, sólo para la persona');
  const enEstado = fs.readdirSync(TH.ownStateDir(c.home)).filter((f) => /tycon\.json|before-fold/.test(f));
  assert.deepEqual(enEstado, []);
  assert.ok(logs.some((l) => /tycon\.json/.test(l) && /config\.json/.test(l)), logs.join(' | '));
  // la segunda vez no hace nada
  assert.equal(MH.foldSplitConfig(c.ctx, { log: () => {} }), false);
});

test('T713-2 SplitMachine_NoLinkPermission_OldStaysAsCopy', () => {
  const c = partida('t713-copia', { old: { install: { profile: 'minimal' } }, own: { github: { token: VALOR } } });
  const restringidos = [];
  const sinEnlace = { log: () => {}, symlink: () => { const e = new Error('sin permiso'); e.code = 'EPERM'; throw e; }, restrict: (f) => { restringidos.push(f); return { ok: true }; } };
  assert.equal(MH.foldSplitConfig(c.ctx, sinEnlace), true);
  // en Windows el 0600 no aplica: los tres archivos con el permiso adentro pasan por restrictToUser (icacls)
  assert.ok(restringidos.includes(c.newConfig) && restringidos.includes(c.oldConfig) && restringidos.some((f) => /before-fold-/.test(f)), restringidos.join(' | '));
  assert.equal(fs.lstatSync(c.oldConfig).isSymbolicLink(), false, 'sin permiso de enlazar queda una copia (Windows)');
  assert.deepEqual(readJson(c.oldConfig), readJson(c.newConfig), 'la copia es la configuración fundida');
  if (process.platform !== 'win32') assert.equal(fs.statSync(c.oldConfig).mode & 0o077, 0, 'con el permiso de GitHub adentro: sólo para la persona');
  // una copia igual a la fundida ya no está pendiente
  assert.equal(MH.foldSplitConfig(c.ctx, { log: () => {} }), false);
  // y tampoco después de cambiar config.json: la copia vieja no trae nada nuevo, no se funde ni se respalda otra vez
  writeJson(c.newConfig, Object.assign(readJson(c.newConfig), { channel: { name: 'latest' } }));
  assert.equal(MH.foldSplitConfig(c.ctx, { log: () => {} }), false);
  const respaldos = () => fs.readdirSync(path.dirname(c.oldConfig)).filter((f) => /^tycon\.json\.before-fold-/.test(f));
  assert.equal(respaldos().length, 1, 'una sola copia de respaldo mientras no se vuelve a fundir');
  // lo que la persona SACA de config.json (el permiso de GitHub) no vuelve desde la copia
  const sinToken = readJson(c.newConfig); delete sinToken.github;
  writeJson(c.newConfig, sinToken);
  assert.equal(MH.foldSplitConfig(c.ctx, sinEnlace), false, 'la copia es la que dejó la fusión: no se vuelve a fundir');
  assert.equal(readJson(c.newConfig).github, undefined, 'el permiso sacado no resucita');
  // la marca guarda sólo la huella y los nombres de las claves, nunca los valores
  assert.doesNotMatch(fs.readFileSync(path.join(TH.ownStateDir(c.home), 'config-fold.json'), 'utf8'), new RegExp(VALOR));
  // si después la persona edita la copia y le suma una clave, pasa sólo ésa: el permiso sacado sigue sin volver
  writeJson(c.oldConfig, Object.assign(readJson(c.oldConfig), { ado: { org: 'https://dev.azure.com/acme' } }));
  // los nombres de este segundo y los dos siguientes ya ocupados: la fusión no los pisa (mismo segundo, sin depender del reloj)
  // stable-data: el sello del respaldo sale del reloj real; se ocupan los nombres de ahora y de los dos segundos siguientes
  const sello = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const ocupados = [0, 1000, 2000].map((d) => `${c.oldConfig}.before-fold-${sello(Date.now() + d)}`).filter((f) => !fs.existsSync(f));
  for (const f of ocupados) fs.writeFileSync(f, 'ocupado\n');
  assert.equal(MH.foldSplitConfig(c.ctx, sinEnlace), true);
  for (const f of ocupados) assert.equal(fs.readFileSync(f, 'utf8'), 'ocupado\n', `no pisó ${path.basename(f)}`);
  for (const f of ocupados) fs.rmSync(f);
  assert.deepEqual(readJson(c.newConfig).ado, { org: 'https://dev.azure.com/acme' });
  assert.equal(readJson(c.newConfig).github, undefined, 'el permiso sacado no resucita al editar la copia');
  // la segunda fusión deja su propio respaldo, sin pisar el primero (aunque caiga en el mismo segundo)
  assert.equal(respaldos().length, 2, `dos respaldos con nombres distintos: ${respaldos()}`);
  // una vieja entera que no trae nada (la fusión se cortó antes de enlazarla) queda anotada: lo sacado tampoco vuelve
  const cortada = partida('t713-cortada', { old: { github: { token: VALOR }, install: { profile: 'full' } }, own: { github: { token: VALOR }, install: { profile: 'full' } } });
  assert.equal(MH.foldSplitConfig(cortada.ctx, { log: () => {} }), false);
  const sinToken2 = readJson(cortada.newConfig); delete sinToken2.github;
  writeJson(cortada.newConfig, sinToken2);
  assert.equal(MH.foldSplitConfig(cortada.ctx, { log: () => {} }), false);
  assert.equal(readJson(cortada.newConfig).github, undefined);
});

test('T713-3 NotSplit_Untouched: mudada de verdad, sin casa propia, sin tycon.json, o un JSON roto', () => {
  const mudada = partida('t713-mudada', { old: { install: { profile: 'full' } }, own: { github: { token: VALOR } }, migrated: true });
  assert.equal(MH.foldSplitConfig(mudada.ctx, { log: () => {} }), false, 'una mudanza de verdad ya fundió (o dejó su copia)');
  assert.equal(readJson(mudada.newConfig).install, undefined);
  const vieja = casa('t713-vieja');
  writeJson(TH.legacyConfigFile(vieja), { install: { profile: 'full' } });
  assert.equal(MH.foldSplitConfig({ home: vieja, env: {}, platform: process.platform, opts: {} }, { log: () => {} }), false, 'vive en el lugar de siempre: no se toca');
  assert.ok(!fs.existsSync(TH.ownStateDir(vieja)));
  const sinVieja = partida('t713-sin-vieja', { own: { github: { token: VALOR } } });
  assert.equal(MH.foldSplitConfig(sinVieja.ctx, { log: () => {} }), false);
  const rota = partida('t713-rota', { old: '{ roto', own: { github: { token: VALOR } } });
  const logs = [];
  assert.equal(MH.foldSplitConfig(rota.ctx, { log: (l) => logs.push(l) }), false);
  assert.equal(fs.readFileSync(rota.oldConfig, 'utf8'), '{ roto', 'no se toca lo que no se lee');
  assert.deepEqual(readJson(rota.newConfig), { github: { token: VALOR } });
  assert.ok(logs.some((l) => /no se lee/.test(l)), logs.join(' | '));
  // con una mudanza en curso (su diario) no se toca: eso lo repara o deshace la mudanza
  const enCurso = partida('t713-en-curso', { old: { install: { profile: 'full' } }, own: { github: { token: VALOR } } });
  writeJson(MH.journalPath(enCurso.ctx), { stage: 'start' });
  assert.equal(MH.foldSplitConfig(enCurso.ctx, { log: () => {} }), false);
  // el orden de las claves no cuenta: una vieja con lo mismo, en otro orden, no trae nada nuevo
  const orden = partida('t713-orden', { old: { b: { y: 1, x: 2 }, a: 1 }, own: { a: 1, b: { x: 2, y: 1 } } });
  assert.equal(MH.foldSplitConfig(orden.ctx, { log: () => {} }), false);
  const rotaPropia = partida('t713-rota-propia', { old: { install: { profile: 'full' } } });
  fs.writeFileSync(rotaPropia.newConfig, '{ roto');
  assert.equal(MH.foldSplitConfig(rotaPropia.ctx, { log: () => {} }), false, 'una config.json ilegible no se pisa');
  assert.equal(fs.readFileSync(rotaPropia.newConfig, 'utf8'), '{ roto');
});

test('T713-4 Startups_FoldNextToFixedCopyHeal: los dos arranques juntan la configuración', () => {
  const rel = fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'), 'utf8');
  const cuerpo = rel.slice(rel.indexOf('function startup(ctx, state, H,'));
  assert.ok(cuerpo.indexOf('H.foldSplitConfig(ctx') > 0 && cuerpo.indexOf('H.foldSplitConfig(ctx') < cuerpo.indexOf("require('./startup-line.js').migrate("), 'release.startup');
  const har = fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'harness.js'), 'utf8');
  const ayudas = har.slice(har.indexOf('function releaseHelpers(ctx)'), har.indexOf('function migrateHelpers(ctx)'));
  assert.match(ayudas, /\bfoldSplitConfig\b/);
  const clon = har.slice(har.indexOf('function cmdStartup(ctx)'));
  const funde = clon.indexOf("mod('move-home').foldSplitConfig(ctx");
  // antes de la política (canal, aplicar solo), de la copia del arranque y de la salida a la versión bajada
  for (const despues of ['policyOf(ctx, tree)', 'takeSnapshot(ctx, tree', "mod('release').startup(ctx", 'SL.migrate(settingsPath(ctx)']) {
    assert.ok(funde > 0 && funde < clon.indexOf(despues), `cmdStartup: funde antes de ${despues}`);
  }
});

// ── T-2360: el aviso de «un cambio del arnés se cortó» y la mudanza ──────────────────────────────────────────────────
// Un corte de la mudanza deja abierta su copia de seguridad, y de ahí sale el aviso. Si el arranque la completa, el aviso
// sería falso y mandaría a volver atrás una máquina sana; si la deshace, el corte fue de verdad y se tiene que decir.
const V = '2026.10.08.1';
const CUT = /un cambio del arnés se cortó \(copia (\S+), migrate, /;
const AFTER_INSTALL = MH.STAGES.slice(MH.STAGES.indexOf('state-moved'), MH.STAGES.indexOf('done'));
// una máquina de clon con la versión ya instalada en ~/.tycon/harness y la copia de la mudanza abierta
const mudanza = (name, { stage = 'installed' } = {}) => {
  const home = casa(name);
  const ctx = { home, env: {}, platform: process.platform, opts: {} };
  const oldTree = path.join(home, 'clon');
  writeJson(path.join(oldTree, '.dashboard', 'metrics.json'), {});
  const stateFile = path.join(TH.legacyStateDir(home), 'harness-state.json');
  writeJson(stateFile, { schema: 1, tree: oldTree, sources: [] });
  writeJson(TH.legacyConfigFile(home), { install: { profile: 'full' } });
  fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'lo de la persona\n');
  writeJson(path.join(MH.__test.places(ctx, oldTree).own.harness, '.tycon-release.json'), { version: V, tree: 'a'.repeat(40), files: [] });
  SN.take({ home, env: {}, tree: oldTree, reason: 'startup', force: true });   // la del arranque que lanzó la mudanza, también cortado
  const copy = path.basename(SN.take({ home, env: {}, tree: oldTree, reason: 'migrate', to: V, force: true }).dir);
  const j = {
    schema: 1, stage, at: new Date().toISOString(), version: V, commit: 'b'.repeat(40), ref: 'main', repo: 'https://github.com/o/r', repoName: 'o/r',
    oldTree, tools: ['claude'], harnessExisted: false, previousExisted: false, versionsExisted: false, oldStateText: fs.readFileSync(stateFile, 'utf8'),
    oldConfigText: fs.readFileSync(TH.legacyConfigFile(home), 'utf8'), ownConfigText: null, notes: [], personalPlan: {}, personal: {},
    links: { place: null, legacy: null, skills: { kind: 'absent', target: null, aside: null } },
  };
  writeJson(MH.journalPath(ctx), j);
  const H = {
    healthy: true,
    ensureLink: () => ({ ok: true }), policyOf: () => ({ errors: ['sin política'] }), copyBootstrap: () => {}, runApplier: () => ({ ok: true }),
    settingsPath: () => path.join(home, '.claude', 'settings.json'), recordPieces: () => {}, noteHooksPath: () => null, profileOf: () => ({ ok: false }),
    runHealth: () => (H.healthy ? { ok: true } : { ok: false, failures: ['salud en rojo'] }),
    // el cierre de harness.js, con la biblioteca de copias de verdad
    finishSnapshot: (c, snap, log, { closedBy = null, rewroteAll = false, supersede = false } = {}) => SN[snap.created ? 'finish' : 'close'](snap.dir, { home, env: {}, closedBy, older: rewroteAll, beforeRollback: supersede ? 'superseded' : null, log }),
  };
  return { home, ctx, j, H, copy, notice: () => SN.cutNoticeOf(home), manifest: () => SN.list(home).find((c) => c.name === copy).manifest, state: () => readJson(path.join(TH.stateDir(home), 'harness-state.json')) };
};
const named = (m) => (CUT.exec(m.notice()) || [])[1];
// el proceso muere justo antes del `rename` que elige `hit`, o justo después (`moved`)
const dead = () => Object.assign(new Error('corte'), { code: L.LOCK_LOST });   // lo único que ninguna etapa atrapa
const dyingAt = (hit, fn, { moved = false } = {}) => {
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => { const cut = hit(from, to); if (cut && !moved) throw dead(); rename(from, to); if (cut) throw dead(); };
  try { assert.throws(fn, { code: L.LOCK_LOST }); } finally { fs.renameSync = rename; }
};
// el proceso muere `before` (con el trabajo de la etapa hecho y sin anotarla) o `after` de anotarla en el diario
const cutAt = (m, stage, when) => {
  dyingAt((from, to) => to === MH.journalPath(m.ctx) && readJson(from).stage === stage, () => MH.__test.advance(m.ctx, m.j, m.H, { log: () => {} }), { moved: when === 'after' });
  assert.ok(fs.existsSync(MH.journalPath(m.ctx)), `cortada ${when} «${stage}», quedó el diario`);
  assert.equal(named(m), m.copy, `cortada ${when} «${stage}», el aviso nombra la copia de la mudanza`);
};
const eachCut = (prefix, fn) => {
  for (const stage of AFTER_INSTALL) for (const when of ['before', 'after']) { const m = mudanza(`${prefix}-${stage}-${when}`); cutAt(m, stage, when); fn(m, `${when} «${stage}»`); }
};
const repair = (m) => MH.repair(m.ctx, m.H, { log: () => {} });

test('T2360-1 CutMigration_CompletedAtStartup_CopyClosed_NoFalseNotice', () => {
  const check = (m, label) => {
    assert.equal(repair(m).repaired, true, label);
    assert.deepEqual([m.state().migrate_home.status, m.notice()], ['done', null], `cortada ${label} y completada: no hay nada a medias`);
    assert.deepEqual([m.manifest().open, m.manifest().closed_by], [false, 'migrate'], label);
    // lo que la persona cambió después del corte no pasa por dejado por la mudanza: una vuelta atrás lo pisaría
    assert.ok(m.manifest().files.every((f) => f.sha256_after === null), `${label}: la copia no anota un «después»`);
  };
  check(mudanza('t2360-installed'), 'after «installed»');
  eachCut('t2360', check);
});

test('T2360-2 CutMigration_UndoneAtStartup_NoticeStays', () => {
  const check = (m, label) => {
    assert.equal(repair(m).repaired, true, label);
    assert.equal(fs.existsSync(MH.journalPath(m.ctx)), false, label);
    assert.equal(named(m), m.copy, `cortada ${label} y deshecha: el aviso sigue`);
  };
  check(mudanza('t2360-start', { stage: 'start' }), 'before «installed»');
  const installed = mudanza('t2360u-installed'); installed.H.healthy = false; check(installed, 'after «installed»');
  eachCut('t2360u', (m, label) => { m.H.healthy = false; check(m, label); });
  // muerta a los dos lados de mover las copias de seguridad: vuelven con el estado, y el aviso con ellas
  for (const moved of [false, true]) {
    const m = mudanza(`t2360u-backups-${moved}`);
    dyingAt((from, to) => to === MH.__test.places(m.ctx, m.j.oldTree).newBackups, () => MH.__test.advance(m.ctx, m.j, m.H, { log: () => {} }), { moved });
    m.H.healthy = false;
    check(m, `${moved ? 'after' : 'before'} mover las copias`);
  }
});

test('T2360-3 CutAfterTheMigrationEnded_OnlyItsOwnCopyIsClosed', () => {
  // el corte cae entre el final de la mudanza y el cierre de su copia: ya no hay diario y el estado dice que terminó
  const ended = (name) => { const m = mudanza(name); assert.equal(MH.__test.advance(m.ctx, m.j, m.H, { log: () => {} }).ok, true); assert.equal(named(m), m.copy); return m; };
  const m = ended('t2360-end');
  assert.deepEqual(repair(m), { repaired: false, lines: [] });
  assert.deepEqual([m.notice(), m.manifest().closed_by], [null, 'migrate']);
  // con el estado ya escrito y el diario todavía en su lugar
  const w = ended('t2360-state-written');
  writeJson(MH.journalPath(w.ctx), w.j);
  assert.equal(repair(w).repaired, true);
  assert.deepEqual([w.notice(), w.manifest().closed_by], [null, 'migrate']);
  // lo que se corta después de la mudanza no es suyo: otro cambio, u otra mudanza a la misma versión
  for (const reason of ['update', 'migrate']) {
    const n = ended(`t2360-later-${reason}`);
    const later = path.basename(SN.take({ home: n.home, env: {}, tree: n.state().tree, reason, to: V, force: true, now: new Date(Date.now() + 60000) }).dir);
    repair(n);
    assert.equal(n.manifest().open, false, reason);
    assert.match(n.notice(), new RegExp(`copia ${later}, ${reason}, `), 'el corte de después se sigue diciendo');
  }
});

test('T47 RealHome_Untouched_NoWriteOrDeleteAttempted', () => {
  assert.equal(GUARD.attempts().length, 0, `esta suite intentó tocar la casa real (frenado):\n${GUARD.describe()}`);
});
