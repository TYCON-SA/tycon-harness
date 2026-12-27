'use strict';
/**
 * signature-notice-paths.test.js — los avisos que dan un comando de firma escriben la ruta de marker.js para que se
 * pueda copiar en el bash de Git de Windows, y la forma citada es la misma firma que la forma sin citar (T-1121). Y
 * cada argumento que el aviso vuelve a escribir llega igual al comando copiado (T-1155).
 *
 * Caso: en Windows los avisos de firma daban «node D:\a\…\marker.js designate-relay» sin comillas. El bash de Git lee
 * cada «\» como un escape: la ruta llega como «D:a…marker.js» y el comando copiado no corre. El arreglo es
 * `consolePath()` (portable-tools.js): en Windows la ruta va con «/», y entre comillas si trae blancos. El freno de
 * firmas compara la forma del comando palabra por palabra (`canonicaDe` de owner-window.js): acá se prueba que las
 * comillas no cambian qué firma es ni sus palabras.
 *
 * Caso T-1155: los avisos «necesita una terminal de verdad» de waive-critical y mark-tested volvían a armar el comando
 * con comillas dobles alrededor de cada argumento con blancos. Un motivo con «"», «$» o una comilla invertida salía mal
 * citado: al copiarlo, la consola lo cortaba o lo expandía. Ahora cada argumento va con `consoleArg()`, la regla de
 * `consolePath()` sin tocar las «\». Acá el bash lee cada comando del aviso y se compara palabra por palabra.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { harnessCopy } = require('./lib/harness-copy.js');
const { casaDePrueba } = require('../lib/lab-home.js');
const { conVentana } = require('./lib/window-passed.js');
const { findGitBash } = require('../lib/git-bash.js');

const RAIZ = path.join(__dirname, '..', '..');
const LIB = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const ow = require('../lib/owner-window.js');
const { consolePath, consoleArg } = require(path.join(LIB, 'portable-tools.js'));
const rc = require(path.join(LIB, 'reported-criticals.js'));

const WIN = 'D:\\a\\arnes\\skills\\tycon-pipeline\\scripts\\marker.js';
const WIN_BLANCOS = 'C:\\Program Files\\arnes\\skills\\tycon-pipeline\\scripts\\marker.js';
const firmaDe = (cmd) => ow.canonicaDe(cmd);

// Los argumentos que una consola cambia si van mal citados: comillas, «$», comilla invertida, «\», «%», «!», blancos
const DIFICILES = ['dice "hola"', 'cuesta $HOME', 'corre `echo X`', 'C:\\a\\b c', "it's", '100%', '¡hola!', '', 'a b',
  'dos\nrenglones', 'todo "junto" con $HOME y `echo X` y \\'];

// Cómo lee el bash los argumentos de un comando escrito: null si no hay bash en la máquina. La casa es otra que la del
// proceso, para que un «$HOME» mal citado se note.
const BASH = findGitBash().path;
function palabrasDelBash(escrito) {
  // casa-de-prueba: el bash sólo imprime sus argumentos; la casa inventada es para que un «$HOME» expandido se note
  const r = spawnSync(BASH, ['-c', `printf '%s\\0' ${escrito}`], {
    encoding: 'utf8', windowsHide: true, env: { PATH: process.env.PATH, HOME: '/casa-expandida' },
  });
  assert.strictEqual(r.status, 0, `${escrito}\n${r.stderr}`);
  return r.stdout.split('\0').slice(0, -1);
}
// Los argumentos de un comando del aviso, desde la palabra dada hasta el final del renglón
function argumentosDelAviso(salida, desde) {
  const i = salida.indexOf(desde);
  assert.ok(i >= 0, `falta «${desde}» en:\n${salida}`);
  return salida.slice(i + desde.length).split('\n')[0];
}

test('la ruta de Windows sin citar se rompe en el bash: no es una firma de marker.js', () => {
  assert.strictEqual(firmaDe(`node ${WIN} designate-relay`), null);
});

test('con consolePath, la ruta de Windows da la misma firma y las mismas palabras que la de Mac', () => {
  const mac = firmaDe('node /Users/dev/arnes/skills/tycon-pipeline/scripts/marker.js designate-relay');
  assert.ok(mac, 'la forma de Mac es una firma');
  for (const ruta of [WIN, WIN_BLANCOS]) {
    const cli = consolePath(ruta, 'win32');
    assert.ok(!cli.includes('\\'), `sin barras invertidas: ${cli}`);
    const win = firmaDe(`node ${cli} designate-relay`);
    assert.ok(win, `es una firma: node ${cli} designate-relay`);
    assert.strictEqual(win.id, mac.id);
    assert.deepStrictEqual(win.palabras.slice(1), mac.palabras.slice(1));
    assert.strictEqual(win.palabras[0], ruta.replace(/\\/g, '/'), 'la ruta llega entera, sin las comillas');
  }
});

test('la ruta con blancos va citada y conserva sus opciones (withdraw-relay --session)', () => {
  const cli = consolePath(WIN_BLANCOS, 'win32');
  assert.match(cli, /^"C:\/Program Files\/.+marker\.js"$/);
  const f = firmaDe(`node ${cli} withdraw-relay --session ses-b`);
  assert.ok(f);
  assert.deepStrictEqual(f.palabras.slice(1), ['withdraw-relay', '--session', 'ses-b']);
});

test('el aviso que exime a un revisor sin reporte: una ruta común sale igual que antes, una con blancos va citada', () => {
  const r = { ok: false, problemas: [{ tipo: 'sin-reporte', advisor: 'tycon-x', pedido: true, texto: 't' }] };
  const aviso = (marker) => rc.renglones(r, { marker, sesion: 'ses-a' }).join('\n');
  const comun = '/Users/dev/arnes/skills/tycon-pipeline/scripts/marker.js';
  assert.ok(aviso(comun).includes(`node ${comun} waive-critical`), aviso(comun));
  const blancos = '/Users/dev/mi arnes/skills/tycon-pipeline/scripts/marker.js';
  const texto = aviso(blancos);
  // el comando citado, una vez: lo aprueba la persona en la ventana o con un click en el cuadro, y la terminal ya no se
  // ofrece (decisión 285)
  assert.strictEqual(texto.split(`node "${blancos}" waive-critical`).length - 1, 1, texto);
  assert.match(texto, /en la ventana o con un click en el cuadro/, texto);
  assert.doesNotMatch(texto, /terminal/, texto);
});

test('consoleArg: lo común va sin comillas, y el bash lee cada argumento difícil tal cual se escribió (T-1155)', (t) => {
  assert.strictEqual(consoleArg('--rule'), '--rule');
  assert.strictEqual(consoleArg('X-C1'), 'X-C1');
  assert.strictEqual(consoleArg('a b'), '"a b"');
  assert.strictEqual(consoleArg(''), '""');
  // a diferencia de consolePath, las «\» quedan: un motivo no es una ruta
  assert.strictEqual(consoleArg('C:\\a'), "'C:\\a'");
  assert.strictEqual(consolePath('C:\\a', 'win32'), 'C:/a');
  if (!BASH) { t.skip('sin bash en esta máquina'); return; }
  assert.deepStrictEqual(palabrasDelBash(DIFICILES.map(consoleArg).join(' ')), DIFICILES);
  // un «=» al principio va citado: zsh lo leería como la ruta de un programa
  assert.strictEqual(consoleArg('=revisar'), '"=revisar"');
  assert.strictEqual(consoleArg('--rule=X'), '--rule=X');
  // la forma de antes los cambiaba (comillas dobles alrededor del que tenía blancos, y el resto tal cual): el bash corre
  // bien y lee otras palabras
  const casos = ['dice "hola"', 'cuesta $HOME', 'corre `echo X`'];
  assert.notDeepStrictEqual(palabrasDelBash(casos.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')), casos);
});

// ── Los comandos de verdad, desde una copia del arnés en una carpeta con blancos ────────────────────────────────────
// La copia se arma una vez para todo el archivo; cada caso usa su propia casa.
let COPIA = null;
after(() => { if (COPIA) COPIA.casa.limpiar(); });
function copia() {
  if (COPIA) return COPIA;
  const casa = casaDePrueba('avisos-de-firma');
  const dir = fs.realpathSync(casa.dir);
  const arnes = path.join(dir, 'mi arnes');
  fs.cpSync(harnessCopy(), arnes, { recursive: true, filter: (f) => path.basename(f) !== '.git' });
  const marker = path.join(arnes, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
  COPIA = { casa, dir, arnes, marker, cli: consolePath(marker) };
  assert.match(COPIA.cli, /^"/, 'la ruta tiene blancos: va citada');
  return COPIA;
}
// Una casa propia con su ambiente, sin las variables del arnés del proceso que corre las pruebas
function casaNueva(t, nombre, sesion = 'ses-a') {
  const casa = casaDePrueba(nombre);
  t.after(casa.limpiar);
  const dir = fs.realpathSync(casa.dir);
  const env = { ...casa.env, CLAUDE_CODE_SESSION_ID: sesion };
  for (const k of ['TYCON_STATE_DIR', 'TYCON_PROFILE', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_TEST_CONTEXT', 'TYCON_HOME']) delete env[k];
  const estado = path.join(env.HOME, '.claude', '.tycon-pipeline');
  fs.mkdirSync(estado, { recursive: true });
  return { dir, env, estado };
}
const correrEn = (cwd, env) => (...args) => {
  const r = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', detached: true, windowsHide: true });
  return { status: r.status, salida: `${r.stdout}${r.stderr}` };
};
const sinRutaSuelta = (salida, marker) => assert.ok(!salida.includes(`node ${marker}`), `quedó una ruta sin citar en:\n${salida}`);

test('desde una carpeta con blancos, los avisos de coordination.js, marker-signatures.js y marker-shared.js citan la ruta', (t) => {
  const { arnes, marker, cli } = copia();
  const { dir: lab, env } = casaNueva(t, 'avisos-de-firma-rutas');
  const correr = (...args) => correrEn(lab, env)(...args).salida;
  const historia = path.join(lab, 'mi historia.md');
  fs.writeFileSync(historia, '---\nstory_id: "1.1"\n---\n# Historia\n');
  const casos = [
    [correr('-e', `console.log(require(${JSON.stringify(path.join(arnes, 'scripts', 'tools', 'coordination.js'))}).coordinate().text)`),
      ['designate-relay', 'withdraw-relay']],
    [correr(marker, 'designate-relay', '--approved-by', 'Dev de Prueba', '--quote', 'hola'), ['designate-relay --approved-by']],
    [correr(marker, 'runtime-waiver'), ['runtime-waiver /abs/path']],
    [correr(marker, 'complete-step', 'approve-plan', '--for-session', 'ses-b'),
      ["complete-step approve-plan --approved '<la cita de la persona>' --for-session ses-b", 'complete-step approve-plan --terminal --for-session ses-b']],
  ];
  for (const [salida, comandos] of casos) {
    for (const c of comandos) assert.ok(salida.includes(`node ${cli} ${c}`), `falta «node ${cli} ${c}» en:\n${salida}`);
    sinRutaSuelta(salida, marker);
  }
});

// En Windows `runtime-waiver --terminal` abre la ventana de la firma antes de mirar si hay terminal, y espera ahí. Ese
// camino lo miden skills/tycon-pipeline/scripts/tests/runtime-waiver-windows.test.js y scripts/tests/windows/waiver-probe.js
test('desde una carpeta con blancos, runtime-waiver --terminal cita la ruta de la historia', {
  skip: process.platform === 'win32' && 'NO MEDIDO en Windows: ahí runtime-waiver --terminal abre la ventana de la firma y la espera; lo miden runtime-waiver-windows.test.js y windows/waiver-probe.js',
}, (t) => {
  const { marker, cli } = copia();
  const { dir: lab, env } = casaNueva(t, 'avisos-de-firma-rutas-terminal');
  const historia = path.join(lab, 'mi historia.md');
  fs.writeFileSync(historia, '---\nstory_id: "1.1"\n---\n# Historia\n');
  const salida = correrEn(lab, env)(marker, 'runtime-waiver', historia, '--terminal').salida;
  const c = `runtime-waiver ${consolePath(historia)} --terminal`;
  assert.ok(salida.includes(`node ${cli} ${c}`), `falta «node ${cli} ${c}» en:\n${salida}`);
  sinRutaSuelta(salida, marker);
});

test('los pedidos de saltear el pase adversarial y las pruebas de aceptación citan la ruta y la story (T-1155)', () => {
  const { arnes, cli } = copia();
  const lib = path.join(arnes, 'skills', 'tycon-pipeline', 'scripts', 'lib');
  for (const [modulo, firma] of [['adversarial-skip.js', 'sign-adversarial-skip'], ['atdd-skip.js', 'sign-atdd-skip']]) {
    const { comandos } = require(path.join(lib, modulo));
    const [ventana, terminal] = comandos('9.9');
    assert.strictEqual(ventana, `node ${cli} ${firma} --story 9.9 --reason "<motivo>"`);
    assert.strictEqual(terminal, `${ventana} --terminal`);
    assert.ok(comandos('9 9')[0].includes(`--story "9 9" --reason`), comandos('9 9')[0]);
  }
});

test('la coordinadora que perdió la designación al limpiar, y la confirmada en pie que hay que retirar: la ruta citada (T-1155)', (t) => {
  const { arnes, marker, cli } = copia();
  const { dir: lab, env, estado } = casaNueva(t, 'avisos-de-firma-coordinadora', 'nueva');
  const designacion = { name: 'relay-designation', status: 'ok', ts: '2026-11-04T09:00:00.000Z', sesion: 'ses-vieja', rol: 'coordinadora', quien: 'la persona', via: 'click' };
  const ds = require(path.join(arnes, 'scripts', 'lib', 'delegated-signing.js'));
  fs.appendFileSync(path.join(estado, 'gates.log'), `${JSON.stringify(designacion)}\n${JSON.stringify(ds.confirmationRecord({ ...designacion, cita: null }, designacion.ts, { via: 'click' }))}\n`);
  // limpiar la conversación da otro identificador con el mismo título
  const conversaciones = path.join(env.HOME, '.claude', 'projects', '-repo');
  fs.mkdirSync(conversaciones, { recursive: true });
  const guardada = (sid) => {
    const f = path.join(conversaciones, `${sid}.jsonl`);
    fs.writeFileSync(f, `${JSON.stringify({ type: 'agent-name', agentName: 'Coordinadora', sessionId: sid })}\n`);
    return f;
  };
  guardada('ses-vieja');
  const transcript = guardada('nueva');
  const opciones = { home: env.HOME, env, sessionId: 'nueva', source: 'clear', title: 'Coordinadora', transcript };
  const correr = correrEn(lab, env);
  const perdida = correr('-e', `console.log(require(${JSON.stringify(path.join(arnes, 'scripts', 'tools', 'coordination.js'))}).guideNotice(${JSON.stringify(opciones)}))`);
  assert.ok(perdida.salida.includes('era la coordinadora'), perdida.salida);
  assert.ok(perdida.salida.includes(`node ${cli} designate-relay`), perdida.salida);
  sinRutaSuelta(perdida.salida, marker);
  // sin el rol en el perfil, otra designación no se puede confirmar con ésa en pie: primero se retira
  const enPie = correr(marker, 'designate-relay');
  assert.strictEqual(enPie.status, 1, enPie.salida);
  for (const c of ['withdraw-relay;', 'withdraw-relay --session ses-vieja']) {
    assert.ok(enPie.salida.includes(`node ${cli} ${c}`), `falta «node ${cli} ${c}» en:\n${enPie.salida}`);
  }
  sinRutaSuelta(enPie.salida, marker);
});

test('waive-critical, mark-tested y runtime-waiver: el comando del aviso llega igual al copiarlo, con la ruta citada (T-1155)', (t) => {
  const { arnes, marker, cli } = copia();
  const { dir: lab, env } = casaNueva(t, 'avisos-de-firma-corrida');
  // la organización pide la marca a mano (el perfil del árbol del arnés)
  const perfil = path.join(arnes, 'team-profile.json');
  fs.writeFileSync(perfil, JSON.stringify({ qa: { manual_check: 'required' } }));
  t.after(() => fs.rmSync(perfil, { force: true }));
  const repo = path.join(lab, 'mi repo');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const git = (...a) => {
    const r = spawnSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], {
      env: { ...env, GIT_AUTHOR_DATE: '2026-12-14T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-14T12:00:00Z' }, encoding: 'utf8', windowsHide: true,
    });
    assert.strictEqual(r.status, 0, r.stderr);
  };
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  const story = path.join(repo, 'specs', 'story-9.91 mi historia.md');
  fs.writeFileSync(story, ['---', 'story: "9.91"', 'status: in-progress', 'runtime_not_verifiable:', '  - ac: 1', '    reason: "x"', '    covered_by: T1', '---', '', '# Story 9.91', '',
    '## Acceptance Criteria', '', '1. **Given** un pedido **Then** el aviso queda en el servicio externo.', '',
    '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `Aviso_QuedaRegistrado` | 1 | unit | x | y |', ''].join('\n'));
  git('add', '.'); git('commit', '-qm', 'base');
  fs.mkdirSync(path.join(repo, '.advisors'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.advisors', 'tests-result.json'), JSON.stringify({ ts: '2099-01-01T00:00:00.000Z', story_id: '9.91', suite_green: true }));
  // sin terminal ni ventana de firma: en Windows tampoco abre una (la marca dice que ya está en ella, y no tiene consola)
  const sinTerminal = { ...env, TYCON_WAIVER_IN_WINDOW: '1', TYCON_WAIVER_LOG: path.join(lab, 'waivers.jsonl') };
  const correr = correrEn(repo, sinTerminal);
  const set = correr(marker, 'set', JSON.stringify({ storyId: '9.91', storyPath: story, repoPath: repo }));
  assert.strictEqual(set.status, 0, set.salida);

  const motivo = 'dice "falso positivo", cuesta $HOME y `echo X` en C:\\a b';
  const casos = [
    ['waive-critical', ['--rule', 'X-C1', '--file', 'src/a b.js', '--reason', motivo, '--terminal']],
    ['mark-tested', ['--acs', '1', '--approved-by', 'Dev "de" $HOME', '--terminal']],
  ];
  for (const [sub, args] of casos) {
    const r = correr(marker, sub, ...args);
    assert.strictEqual(r.status, 2, r.salida);
    assert.match(r.salida, /necesita una terminal de verdad/);
    const escrito = argumentosDelAviso(r.salida, `node ${cli} ${sub} `);
    assert.strictEqual(escrito, args.map(consoleArg).join(' '));
    if (BASH) assert.deepStrictEqual(palabrasDelBash(escrito), args, `${sub}: el bash lee otra cosa`);
    sinRutaSuelta(r.salida, marker);
  }

  // la cita ya no firma un criterio: lo aprueba la persona en la ventana o con un click en el cuadro, el mismo comando
  // sin --quote; la terminal ya no se ofrece (decisión 285)
  const cita = correrEn(repo, conVentana(sinTerminal))(marker, 'runtime-waiver', story, '--acs', '1', '--approved-by', 'Dev de Prueba', '--quote', 'ok');
  assert.strictEqual(cita.status, 1, cita.salida);
  assert.match(cita.salida, /la cita ya no firma/);
  assert.match(cita.salida, /en la ventana de permiso o con un click en el cuadro: este comando sin --quote/, cita.salida);
  assert.doesNotMatch(cita.salida, /--terminal|en su terminal/, cita.salida);
  sinRutaSuelta(cita.salida, marker);

  // fuera de git y sin corrida, la firma va a la terminal
  const afuera = path.join(lab, 'fuera de git');
  fs.mkdirSync(afuera);
  const suelta = path.join(afuera, 'mi historia.md');
  fs.writeFileSync(suelta, '---\nstory: "9.92"\n---\n# Historia\n');
  const sinGit = correrEn(afuera, conVentana({ ...sinTerminal, CLAUDE_CODE_SESSION_ID: 'ses-sin-corrida' }))(marker, 'runtime-waiver', suelta, '--acs', '1', '--approved-by', 'Dev de Prueba');
  assert.strictEqual(sinGit.status, 2, sinGit.salida);
  assert.match(sinGit.salida, /no está en un repo git/);
  assert.ok(sinGit.salida.includes(`node ${cli} runtime-waiver ${consolePath(suelta)} --terminal`), sinGit.salida);
  sinRutaSuelta(sinGit.salida, marker);
});
