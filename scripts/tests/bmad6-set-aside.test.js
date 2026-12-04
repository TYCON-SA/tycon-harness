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
 *        `apartado/`, la vuelta atrás escrita (bash y PowerShell, con rutas relativas al respaldo), y los enlaces del
 *        arnés quedan;
 *   T3 · un archivo cambiado en una carpeta de skills: no se aparta y se dice cuál; `~/_bmad` tampoco, porque es lo
 *        único que prueba que esa carpeta es de la 6. Uno cambiado en `~/_bmad`: queda, y se dice;
 *   T4 · un archivo de más (que el manifiesto no tiene): no se aparta y se dice;
 *   T5 · una carpeta `bmad-*` que el manifiesto de la 6 no conoce, o sin `~/_bmad`: no es del instalador viejo, callado;
 *   T6 · un `~/_bmad` que no es de la 6 (la 7 usada desde la casa): no se toca, callado;
 *   T7 · si el movimiento falla, el original queda y el respaldo también; `~/_bmad` espera; la vuelta siguiente reusa
 *        el respaldo verificado (no hace otra copia) y termina;
 *   T8 · lo que queda se avisa una vez mientras siga igual, no en cada arranque; si cambia, se vuelve a juzgar;
 *   T9 · los archivos que el instalador escribe después de su manifiesto (las listas de `_config/`) y los `.DS_Store`
 *        no cuentan como cambios;
 *   T10 · `~/.claude/skills` es un enlace (a un árbol del arnés o a otra parte): no se toca nada;
 *   T11 · los comandos de bash de `VOLVER.md` vuelven a poner todo aunque el arnés haya puesto un enlace con ese nombre,
 *         y no copian adentro del árbol;
 *   T12 · la carpeta de copias en otro disco: no copia ni mueve nada, y lo dice.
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
const apartar = (c, extra = {}) => lib().setAside({ home: c.home, backupsRoot: c.backups, stateDir: c.estado, now: AHORA, ...extra });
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
  assert.ok(!fs.existsSync(c.bmad), '~/_bmad fuera del camino');
  assert.ok(!fs.existsSync(path.join(c.skills, 'bmad-tea')) && !fs.existsSync(path.join(c.skills, 'bmad-prfaq')));
  assert.ok(fs.lstatSync(path.join(c.skills, 'bmad-agent-pm')).isSymbolicLink(), 'el enlace del arnés queda');
  for (const lugar of ['respaldo', 'apartado']) {
    assert.equal(huella(path.join(d, lugar, '_bmad')), antes.bmad, `${lugar}/_bmad igual al original`);
    assert.equal(huella(path.join(d, lugar, 'claude-skills', 'bmad-tea')), antes.tea);
    assert.equal(huella(path.join(d, lugar, 'claude-skills', 'bmad-prfaq')), antes.prfaq);
  }
  const volver = fs.readFileSync(path.join(d, 'VOLVER.md'), 'utf8');
  assert.match(volver, /cp -a "respaldo\/_bmad"/, 'el origen, relativo a la carpeta del respaldo (la mudanza la mueve entera)');
  assert.match(volver, /Copy-Item -Recurse -LiteralPath "respaldo\\_bmad"/, 'la vuelta atrás también para Windows');
  assert.match(volver, /bmad-pilot\.json/, 'dice que primero se saca la máquina del piloto, si no se vuelve a apartar');
  assert.match(volver, /bmad-tea/);
  assert.match(r.notes.join('\n'), /BMAD 6.*apart.*2 carpeta.*y ~\/_bmad/s);
  assert.match(r.notes.join('\n'), /VOLVER\.md/);
  assert.deepEqual(apartar(c).notes, [], 'la segunda vez no hay nada');
});

// T3 SetAside_ChangedFile_KeptAndSaid
// 🔴 Falla con: `~/_bmad` apartado mientras queda una carpeta de la 6 cambiada: sin él, ya no hay cómo comprobarla.
test('T3 SetAside_ChangedFile_KeptAndSaid', () => {
  let c = casa();
  fs.appendFileSync(path.join(c.skills, 'bmad-tea', 'SKILL.md'), 'mi cambio\n');
  let r = apartar(c);
  assert.ok(fs.existsSync(path.join(c.skills, 'bmad-tea', 'SKILL.md')), 'la cambiada queda');
  assert.ok(!fs.existsSync(path.join(c.skills, 'bmad-prfaq')), 'la otra, sin cambios, se aparta');
  assert.ok(fs.existsSync(c.bmad), '~/_bmad espera: es lo que prueba que bmad-tea es de la 6');
  assert.match(r.notes.join('\n'), /no apart.*bmad-tea.*SKILL\.md/s);
  // la persona deshace su cambio: la vuelta siguiente termina
  fs.writeFileSync(path.join(c.skills, 'bmad-tea', 'SKILL.md'), '# tea 6\n');
  r = apartar(c);
  assert.ok(!fs.existsSync(path.join(c.skills, 'bmad-tea')) && !fs.existsSync(c.bmad), r.notes.join('\n'));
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

// T5 SetAside_UnknownFolderOrNoManifest_Quiet
// 🔴 Falla con: un aviso de cada día sobre algo que no es del instalador viejo (una skill propia que se llama bmad-…).
test('T5 SetAside_UnknownFolderOrNoManifest_Quiet', () => {
  let c = casa();
  fs.mkdirSync(path.join(c.skills, 'bmad-mio'));
  fs.writeFileSync(path.join(c.skills, 'bmad-mio', 'SKILL.md'), '# mía\n');
  let r = apartar(c);
  assert.ok(fs.existsSync(path.join(c.skills, 'bmad-mio', 'SKILL.md')), 'la propia queda');
  assert.doesNotMatch(r.notes.join('\n'), /bmad-mio/, 'y no se nombra: no es del instalador viejo');
  assert.ok(!fs.existsSync(c.bmad), 'lo de la 6 se aparta igual');
  c = casa({ version: null });
  r = apartar(c);
  assert.ok(fs.existsSync(path.join(c.skills, 'bmad-tea')) && fs.existsSync(path.join(c.skills, 'bmad-prfaq')));
  assert.deepEqual([carpetas(c), r.notes], [[], []]);
});

// T6 SetAside_NotSix_UntouchedAndQuiet
test('T6 SetAside_NotSix_UntouchedAndQuiet', () => {
  const c = casa({ version: '7.1.0', skills: [] });
  const r = apartar(c);
  assert.ok(fs.existsSync(path.join(c.bmad, '_config', 'manifest.yaml')));
  assert.deepEqual([carpetas(c), r.notes], [[], []]);
});

// T7 SetAside_MoveFails_NothingLost_NextRunReusesBackup
// 🔴 Falla con: un respaldo que se borra cuando el movimiento falla, `~/_bmad` movido con una carpeta de la 6 que quedó,
// o una copia completa nueva en cada vuelta mientras el movimiento falle.
test('T7 SetAside_MoveFails_NothingLost_NextRunReusesBackup', () => {
  const c = casa({ skills: ['bmad-tea'] });
  const antes = huella(path.join(c.skills, 'bmad-tea'));
  let intentos = 0;
  const falla = (de, a) => { if (de.endsWith('bmad-tea')) { intentos++; const e = new Error('ocupado'); e.code = 'EBUSY'; throw e; } fs.renameSync(de, a); };
  let r = apartar(c, { rename: falla });
  assert.ok(intentos > 1, 'un EBUSY se reintenta antes de rendirse');
  assert.equal(huella(path.join(c.skills, 'bmad-tea')), antes, 'el original intacto');
  assert.deepEqual(carpetas(c), [NOMBRE]);
  assert.equal(huella(path.join(c.backups, NOMBRE, 'respaldo', 'claude-skills', 'bmad-tea')), antes, 'el respaldo queda');
  assert.ok(fs.existsSync(c.bmad), '~/_bmad espera a que se aparte bmad-tea');
  assert.match(r.notes.join('\n'), /bmad-tea.*EBUSY/s);
  r = apartar(c, { now: new Date(AHORA.getTime() + 86400000) });
  assert.deepEqual(carpetas(c), [NOMBRE], 'la vuelta siguiente reusa el respaldo verificado: no hace otra copia');
  assert.ok(!fs.existsSync(path.join(c.skills, 'bmad-tea')) && !fs.existsSync(c.bmad), r.notes.join('\n'));
  assert.equal(huella(path.join(c.backups, NOMBRE, 'apartado', 'claude-skills', 'bmad-tea')), antes);
  assert.ok(fs.existsSync(path.join(c.backups, NOMBRE, 'apartado', '_bmad')));
  assert.match(fs.readFileSync(path.join(c.backups, NOMBRE, 'VOLVER.md'), 'utf8'), /_bmad/, 'la vuelta atrás nombra todo lo de esa carpeta');
});

// T8 SetAside_KeptSaidOncePerState
test('T8 SetAside_KeptSaidOncePerState', () => {
  const c = casa({ skills: ['bmad-tea'] });
  fs.appendFileSync(path.join(c.skills, 'bmad-tea', 'SKILL.md'), 'mi cambio\n');
  assert.match(apartar(c).notes.join('\n'), /bmad-tea/);
  assert.deepEqual(apartar(c).notes, [], 'igual que antes: no se repite');
  assert.deepEqual(apartar(c, { now: new Date(AHORA.getTime() + 3 * 86400000) }).notes, [], 'ni días después');
  fs.appendFileSync(path.join(c.skills, 'bmad-tea', 'SKILL.md'), 'otro cambio, más largo\n');
  assert.match(apartar(c).notes.join('\n'), /bmad-tea/, 'si cambia, se vuelve a juzgar y a decir');
});

// T9 SetAside_InstallerListsAndDsStore_NotChanges
test('T9 SetAside_InstallerListsAndDsStore_NotChanges', () => {
  const c = casa({ skills: ['bmad-prfaq'] });
  fs.writeFileSync(path.join(c.skills, 'bmad-prfaq', '.DS_Store'), 'mac');
  fs.writeFileSync(path.join(c.bmad, '_config', 'agent-manifest.csv'), 'otra lista\n');
  const r = apartar(c);
  assert.ok(!fs.existsSync(c.bmad) && !fs.existsSync(path.join(c.skills, 'bmad-prfaq')), r.notes.join('\n'));
});

// T10 SetAside_SkillsFolderIsALink_TouchesNothing
// 🔴 Falla con: carpetas del árbol del arnés movidas fuera del árbol, porque `~/.claude/skills` apunta a su `skills/`.
test('T10 SetAside_SkillsFolderIsALink_TouchesNothing', () => {
  const c = casa();
  const arbol = tmp('bmad6-arbol-skills-');
  fs.renameSync(c.skills, path.join(arbol, 'skills'));
  fs.symlinkSync(path.join(arbol, 'skills'), c.skills, process.platform === 'win32' ? 'junction' : 'dir');
  const r = apartar(c);
  assert.ok(fs.existsSync(path.join(arbol, 'skills', 'bmad-tea', 'SKILL.md')) && fs.existsSync(c.bmad));
  assert.deepEqual([carpetas(c), r.notes, r.changed], [[], [], false]);
});

// T11 SetAside_BashBackCommands_RestoreOverHarnessLink
// 🔴 Falla con: `cp -a` sobre el enlace que puso el aplicador: copia adentro del árbol y no vuelve nada a la casa.
test('T11 SetAside_BashBackCommands_RestoreOverHarnessLink', { skip: process.platform === 'win32' ? 'los comandos de bash; en Windows se miden los de PowerShell en la VM' : false }, () => {
  const c = casa();
  const antes = { bmad: huella(c.bmad), tea: huella(path.join(c.skills, 'bmad-tea')) };
  apartar(c);
  const arbol = tmp('bmad6-arbol-tea-');
  fs.writeFileSync(path.join(arbol, 'SKILL.md'), '# la del arnés\n');
  fs.symlinkSync(arbol, path.join(c.skills, 'bmad-tea'), 'dir');   // lo que pone el aplicador después
  const d = path.join(c.backups, NOMBRE);
  const bloque = /```bash\n([\s\S]*?)```/.exec(fs.readFileSync(path.join(d, 'VOLVER.md'), 'utf8'))[1];
  const r = require('child_process').spawnSync('bash', ['-c', bloque], { cwd: d, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(huella(c.bmad), antes.bmad);
  assert.ok(!fs.lstatSync(path.join(c.skills, 'bmad-tea')).isSymbolicLink(), 'el enlace se sacó');
  assert.equal(huella(path.join(c.skills, 'bmad-tea')), antes.tea);
  assert.deepEqual(fs.readdirSync(arbol), ['SKILL.md'], 'nada se copió adentro del árbol');
});

// T12 SetAside_BackupsOnAnotherDisk_NoCopyAndSays
// 🔴 Falla con: una copia completa por día que nunca se puede mover (el renombre entre discos no anda).
test('T12 SetAside_BackupsOnAnotherDisk_NoCopyAndSays', () => {
  const c = casa();
  // la carpeta de copias (o lo más hondo que exista de ella) en el disco 2; lo de la casa, en el 1
  const r = apartar(c, { device: (p) => (p === c.home || p.startsWith(path.join(c.home, '.tycon')) ? 2 : 1) });
  assert.ok(fs.existsSync(c.bmad) && fs.existsSync(path.join(c.skills, 'bmad-tea')));
  assert.ok(!carpetas(c).some((n) => /^bmad6-/.test(n)), 'sin copia');
  assert.match(r.notes.join('\n'), /otro disco/);
});

// T13 SetAside_ManifestVersion_LinearAndCrlf
// 🔴 Falla con: la versión leída con una expresión que puede tardar sin fin con un manifiesto armado a propósito
// (CodeQL js/redos), o un manifiesto con finales de línea de Windows que no se reconoce.
test('T13 SetAside_ManifestVersion_LinearAndCrlf', () => {
  const d = tmp('bmad6-manifiesto-');
  fs.mkdirSync(path.join(d, '_config'));
  const leer = (yaml) => { fs.writeFileSync(path.join(d, '_config', 'manifest.yaml'), yaml); return lib().readSixManifest(d).version; };
  assert.equal(leer('installation:\r\n  version: 6.3.0\r\n  installDate: x\r\n'), '6.3.0', 'con CRLF');
  assert.equal(leer('installation:\n  installDate: x\n  version: "6.2.1"\n'), '6.2.1', 'no en el primer renglón, entre comillas');
  assert.equal(leer('modules:\n  - version: 6.3.0\ninstallation:\n  installDate: x\n'), undefined, 'la de un módulo no es la de la instalación');
  // stable-data: el reloj sólo mide cuánto tarda leer el archivo armado; no fecha nada
  const t0 = Date.now();
  leer(`installation:\n${' \n'.repeat(20000)} versio`);
  assert.ok(Date.now() - t0 < 500, `un manifiesto armado a propósito no la traba (${Date.now() - t0} ms)`);
});
