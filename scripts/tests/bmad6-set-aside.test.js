'use strict';

/**
 * bmad6-set-aside.test.js — el arnés aparta solo lo del instalador viejo de BMAD 6 cuando una máquina pasa a la 7.
 *
 * Antes de que el arnés repartiera BMAD, el instalador de la 6 (`npx bmad-method install` en la casa) dejaba `~/_bmad` y
 * carpetas `bmad-*` reales en `~/.claude/skills`, donde el arnés pone enlaces. Con la 7 eso sobra y confunde. El arnés
 * lo aparta: copia completa a un respaldo, la verifica, y recién entonces lo mueve fuera del camino, con la vuelta atrás
 * escrita. Lo que sostienen estas pruebas:
 *   T1 · sin nada del instalador viejo: callado, no crea ninguna carpeta;
 *   T2 · lo de la 6 sin cambios (contra su propio manifiesto de hashes): respaldo idéntico, el original movido a
 *        `apartado/`, la vuelta atrás escrita (bash y PowerShell), y los enlaces del arnés quedan;
 *   T3 · un archivo cambiado (en una carpeta de skills o en `~/_bmad`): esa cosa no se aparta y se dice cuál;
 *   T4 · un archivo de más (que el manifiesto no tiene): no se aparta y se dice;
 *   T5 · una carpeta `bmad-*` que el manifiesto de la 6 no conoce, o sin `~/_bmad`: no se sabe de dónde vino, queda;
 *   T6 · un `~/_bmad` que no es de la 6: no se toca;
 *   T7 · si el movimiento falla, el original queda en su lugar y el respaldo también: nada se pierde;
 *   T8 · lo que queda se avisa una vez por día, no en cada arranque;
 *   T9 · los archivos que el instalador escribe después de su manifiesto (las listas de `_config/`) y los `.DS_Store`
 *        no cuentan como cambios.
 *
 * 🔴 Sin `scripts/setup/harness/bmad6-set-aside.js` todo falla.
 * 🔴 Nada acá toca la HOME real: cada prueba arma su casa con mkdtemp y se la pasa a la función.
 */

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'scripts', 'setup', 'harness', 'bmad6-set-aside.js');
const lib = () => require(LIB);
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const HOY = '2026-12-03';
const AHORA = new Date('2026-12-03T22:10:05Z');
// el nombre del respaldo va en hora local (la que ve la persona): se calcula igual acá, sin depender del huso
const dos = (n) => String(n).padStart(2, '0');
const NOMBRE = `bmad6-${AHORA.getFullYear()}${dos(AHORA.getMonth() + 1)}${dos(AHORA.getDate())}-${dos(AHORA.getHours())}${dos(AHORA.getMinutes())}${dos(AHORA.getSeconds())}`;

/** Los archivos de una skill de la 6 de juguete, como los deja el instalador viejo en `_bmad/<módulo>/…/<skill>/`. */
const SKILLS = {
  'bmad-tea': { dentro: 'tea/agents/bmad-tea', files: { 'SKILL.md': '# tea 6\n', 'steps/uno.md': 'paso uno\n' } },
  'bmad-prfaq': { dentro: 'bmm/1-analysis/bmad-prfaq', files: { 'SKILL.md': '# prfaq 6\n' } },
};

/**
 * Una casa de juguete. `version`: la de `_bmad/_config/manifest.yaml` (null = sin `~/_bmad`). `skills`: las carpetas
 * reales que deja el instalador en `~/.claude/skills`. `enlace`: un enlace del arnés al lado, que nunca se toca.
 */
function casa({ version = '6.3.0', skills = Object.keys(SKILLS), enlace = true } = {}) {
  const home = tmp('bmad6-casa-');
  const bmad = path.join(home, '_bmad');
  const filas = [];
  const escribir = (rel, txt, enManifiesto = true) => {
    const p = path.join(bmad, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, txt);
    if (enManifiesto) filas.push(`"md","x","m","${rel}","${sha(txt)}"`);
  };
  if (version) {
    escribir('_config/manifest.yaml', `installation:\n  version: ${version}\n  installDate: 2026-04-18T16:06:22.583Z\nmodules:\n  - name: core\n    version: ${version}\n`);
    escribir('bmm/config.yaml', 'user_name: el dev\n');
    escribir('core/tasks/tarea.md', 'una tarea\n');
    for (const s of Object.values(SKILLS)) for (const [rel, txt] of Object.entries(s.files)) escribir(`${s.dentro}/${rel}`, txt);
    // lo que el instalador escribe después del manifiesto: no está en él y no es un cambio de nadie
    escribir('_config/skill-manifest.csv', 'name\nbmad-tea\n', false);
    escribir('_config/bmad-help.csv', 'x\n', false);
    escribir('_config/ides/claude-code.yaml', 'ide: claude-code\n', false);
    escribir('.DS_Store', 'mac', false);
    fs.mkdirSync(path.join(bmad, '_config', 'custom'), { recursive: true });
    fs.writeFileSync(path.join(bmad, '_config', 'files-manifest.csv'), `type,name,module,path,hash\n${filas.join('\n')}\n`);
  }
  const dir = path.join(home, '.claude', 'skills');
  fs.mkdirSync(dir, { recursive: true });
  for (const n of skills) {
    for (const [rel, txt] of Object.entries(SKILLS[n].files)) {
      const p = path.join(dir, n, ...rel.split('/'));
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, txt);
    }
  }
  if (enlace) {
    const destino = tmp('bmad6-arbol-');
    fs.writeFileSync(path.join(destino, 'SKILL.md'), '# del arnés\n');
    fs.symlinkSync(destino, path.join(dir, 'bmad-agent-pm'), process.platform === 'win32' ? 'junction' : 'dir');
  }
  return { home, bmad, skills: dir, backups: path.join(home, '.tycon', 'backups'), estado: path.join(home, '.tycon', 'state') };
}
const apartar = (c, extra = {}) => lib().setAside({ home: c.home, backupsRoot: c.backups, stateDir: c.estado, today: HOY, now: AHORA, ...extra });
/** Los archivos de una carpeta, `ruta\tsha256`, ordenados. */
function huella(dir) {
  const out = [];
  const walk = (d, rel) => {
    for (const it of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.isDirectory()) walk(path.join(d, it.name), r);
      else out.push(`${r}\t${sha(fs.readFileSync(path.join(d, it.name)))}`);
    }
  };
  walk(dir, '');
  return out.sort().join('\n');
}
const carpetas = (c) => (fs.existsSync(c.backups) ? fs.readdirSync(c.backups) : []);

// T1 SetAside_NothingThere_Quiet
test('T1 SetAside_NothingThere_Quiet', () => {
  const c = casa({ version: null, skills: [] });
  const r = apartar(c);
  assert.deepEqual([r.notes, r.moved, r.changed], [[], [], false]);
  assert.deepEqual(carpetas(c), [], 'sin nada que apartar no crea el respaldo');
});

// T2 SetAside_UntouchedSix_BackedUpThenMoved
// 🔴 Falla con: un movimiento sin copia antes, una copia distinta del original, o un enlace del arnés tocado.
test('T2 SetAside_UntouchedSix_BackedUpThenMoved', () => {
  const c = casa();
  const antes = { bmad: huella(c.bmad), tea: huella(path.join(c.skills, 'bmad-tea')), prfaq: huella(path.join(c.skills, 'bmad-prfaq')) };
  const r = apartar(c);
  assert.equal(r.changed, true, 'sacó carpetas de ~/.claude/skills: el aplicador tiene que correr');
  assert.deepEqual(carpetas(c), [NOMBRE]);
  const d = path.join(c.backups, NOMBRE);
  assert.equal(r.dir, d);
  assert.ok(!fs.existsSync(c.bmad), '~/_bmad fuera del camino');
  assert.ok(!fs.existsSync(path.join(c.skills, 'bmad-tea')) && !fs.existsSync(path.join(c.skills, 'bmad-prfaq')));
  assert.ok(fs.lstatSync(path.join(c.skills, 'bmad-agent-pm')).isSymbolicLink(), 'el enlace del arnés queda');
  for (const lugar of ['respaldo', 'apartado']) {
    assert.equal(huella(path.join(d, lugar, '_bmad')), antes.bmad, `${lugar}/_bmad igual al original`);
    assert.equal(huella(path.join(d, lugar, 'claude-skills', 'bmad-tea')), antes.tea);
    assert.equal(huella(path.join(d, lugar, 'claude-skills', 'bmad-prfaq')), antes.prfaq);
  }
  const volver = fs.readFileSync(path.join(d, 'VOLVER.md'), 'utf8');
  assert.match(volver, /cp -a .*respaldo[\\/]_bmad/, 'en Windows la ruta lleva barra invertida');
  assert.match(volver, /Copy-Item/, 'la vuelta atrás también para Windows');
  assert.match(volver, /bmad-pilot\.json/, 'dice que primero se saca la máquina del piloto, si no se vuelve a apartar');
  assert.match(volver, /bmad-tea/);
  assert.match(r.notes.join('\n'), /BMAD 6.*apart.*_bmad.*2 carpeta/s);
  assert.match(r.notes.join('\n'), /VOLVER\.md/);
  assert.deepEqual(apartar(c).notes, [], 'la segunda vez no hay nada');
});

// T3 SetAside_ChangedFile_KeptAndSaid
test('T3 SetAside_ChangedFile_KeptAndSaid', () => {
  let c = casa();
  fs.appendFileSync(path.join(c.skills, 'bmad-tea', 'SKILL.md'), 'mi cambio\n');
  let r = apartar(c);
  assert.ok(fs.existsSync(path.join(c.skills, 'bmad-tea', 'SKILL.md')), 'la cambiada queda');
  assert.ok(!fs.existsSync(path.join(c.skills, 'bmad-prfaq')), 'la otra, sin cambios, se aparta');
  assert.ok(!fs.existsSync(c.bmad));
  assert.match(r.notes.join('\n'), /no apart.*bmad-tea.*SKILL\.md/s);
  c = casa();
  fs.appendFileSync(path.join(c.bmad, 'bmm', 'config.yaml'), 'communication_language: Spanish\n');
  r = apartar(c);
  assert.ok(fs.existsSync(path.join(c.bmad, 'bmm', 'config.yaml')), '~/_bmad cambiado queda');
  assert.match(r.notes.join('\n'), /no apart.*_bmad.*bmm\/config\.yaml/s);
});

// T4 SetAside_ExtraFile_KeptAndSaid
test('T4 SetAside_ExtraFile_KeptAndSaid', () => {
  const c = casa();
  fs.writeFileSync(path.join(c.skills, 'bmad-prfaq', 'mio.md'), 'agregado\n');
  fs.mkdirSync(path.join(c.bmad, '_config', 'custom', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(c.bmad, '_config', 'custom', 'agents', 'mio.yaml'), 'propio\n');
  const r = apartar(c);
  assert.ok(fs.existsSync(path.join(c.skills, 'bmad-prfaq', 'mio.md')) && fs.existsSync(c.bmad));
  assert.ok(!fs.existsSync(path.join(c.skills, 'bmad-tea')));
  assert.match(r.notes.join('\n'), /bmad-prfaq.*mio\.md/s);
  assert.match(r.notes.join('\n'), /_bmad.*custom\/agents\/mio\.yaml/s);
});

// T5 SetAside_UnknownFolderOrNoManifest_Kept
test('T5 SetAside_UnknownFolderOrNoManifest_Kept', () => {
  let c = casa();
  fs.mkdirSync(path.join(c.skills, 'bmad-mio'));
  fs.writeFileSync(path.join(c.skills, 'bmad-mio', 'SKILL.md'), '# mía\n');
  let r = apartar(c);
  assert.ok(fs.existsSync(path.join(c.skills, 'bmad-mio', 'SKILL.md')));
  assert.match(r.notes.join('\n'), /bmad-mio.*no (la|lo) conoce/s);
  c = casa({ version: null });
  r = apartar(c);
  assert.ok(fs.existsSync(path.join(c.skills, 'bmad-tea')) && fs.existsSync(path.join(c.skills, 'bmad-prfaq')));
  assert.deepEqual(carpetas(c), []);
  assert.match(r.notes.join('\n'), /bmad-prfaq, bmad-tea.*sin ~?.*_bmad/s);
});

// T6 SetAside_NotSix_Untouched
test('T6 SetAside_NotSix_Untouched', () => {
  const c = casa({ version: '7.1.0', skills: [] });
  const r = apartar(c);
  assert.ok(fs.existsSync(path.join(c.bmad, '_config', 'manifest.yaml')));
  assert.deepEqual(carpetas(c), []);
  assert.match(r.notes.join('\n'), /_bmad.*7\.1\.0.*no (lo|la) toco/s);
});

// T7 SetAside_MoveFails_OriginalAndCopyBothStay
// 🔴 Falla con: un respaldo que se borra cuando el movimiento falla, o un original que queda a medias.
test('T7 SetAside_MoveFails_OriginalAndCopyBothStay', () => {
  const c = casa({ skills: ['bmad-tea'] });
  const antes = huella(path.join(c.skills, 'bmad-tea'));
  const rename = (de, a) => { if (de.endsWith('bmad-tea')) { const e = new Error('ocupado'); e.code = 'EBUSY'; throw e; } fs.renameSync(de, a); };
  const r = apartar(c, { rename });
  assert.equal(huella(path.join(c.skills, 'bmad-tea')), antes, 'el original intacto');
  const d = path.join(c.backups, carpetas(c)[0]);
  assert.equal(huella(path.join(d, 'respaldo', 'claude-skills', 'bmad-tea')), antes, 'el respaldo queda');
  assert.ok(!fs.existsSync(c.bmad), 'lo que sí se pudo mover, se movió');
  assert.match(r.notes.join('\n'), /bmad-tea.*EBUSY/s);
});

// T8 SetAside_KeptSaidOncePerDay
test('T8 SetAside_KeptSaidOncePerDay', () => {
  const c = casa({ skills: ['bmad-tea'] });
  fs.appendFileSync(path.join(c.skills, 'bmad-tea', 'SKILL.md'), 'mi cambio\n');
  assert.match(apartar(c).notes.join('\n'), /bmad-tea/);
  assert.deepEqual(apartar(c).notes, [], 'el mismo día no se repite');
  assert.match(apartar(c, { today: '2026-12-04' }).notes.join('\n'), /bmad-tea/, 'al día siguiente sí');
});

// T9 SetAside_InstallerListsAndDsStore_NotChanges
test('T9 SetAside_InstallerListsAndDsStore_NotChanges', () => {
  const c = casa({ skills: ['bmad-prfaq'] });
  fs.writeFileSync(path.join(c.skills, 'bmad-prfaq', '.DS_Store'), 'mac');
  fs.writeFileSync(path.join(c.bmad, '_config', 'agent-manifest.csv'), 'otra lista\n');
  const r = apartar(c);
  assert.ok(!fs.existsSync(c.bmad) && !fs.existsSync(path.join(c.skills, 'bmad-prfaq')), r.notes.join('\n'));
});
