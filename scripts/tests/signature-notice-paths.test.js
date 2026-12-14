'use strict';
/**
 * signature-notice-paths.test.js — los avisos que dan un comando de firma escriben la ruta de marker.js para que se
 * pueda copiar en el bash de Git de Windows, y la forma citada es la misma firma que la forma sin citar (T-1121).
 *
 * Caso: en Windows los avisos de firma daban «node D:\a\…\marker.js designate-relay» sin comillas. El bash de Git lee
 * cada «\» como un escape: la ruta llega como «D:a…marker.js» y el comando copiado no corre. El arreglo es
 * `consolePath()` (portable-tools.js): en Windows la ruta va con «/», y entre comillas si trae blancos. El freno de
 * firmas compara la forma del comando palabra por palabra (`canonicaDe` de owner-window.js): acá se prueba que las
 * comillas no cambian qué firma es ni sus palabras.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { harnessCopy } = require('./lib/harness-copy.js');
const { casaDePrueba } = require('../lib/lab-home.js');

const RAIZ = path.join(__dirname, '..', '..');
const LIB = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const ow = require('../lib/owner-window.js');
const { consolePath } = require(path.join(LIB, 'portable-tools.js'));
const rc = require(path.join(LIB, 'reported-criticals.js'));

const WIN = 'D:\\a\\arnes\\skills\\tycon-pipeline\\scripts\\marker.js';
const WIN_BLANCOS = 'C:\\Program Files\\arnes\\skills\\tycon-pipeline\\scripts\\marker.js';
const firmaDe = (cmd) => ow.canonicaDe(cmd);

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
  // el comando y su forma para la terminal, las dos citadas
  assert.strictEqual(texto.split(`node "${blancos}" waive-critical`).length - 1, 2, texto);
});

// Los comandos de verdad, desde una copia del arnés en una carpeta con blancos: cada aviso da la ruta citada.
test('desde una carpeta con blancos, los avisos de coordination.js, marker-signatures.js y marker-shared.js citan la ruta', (t) => {
  const casa = casaDePrueba('avisos-de-firma');
  t.after(casa.limpiar);
  const lab = fs.realpathSync(casa.dir);
  const arnes = path.join(lab, 'mi arnes');
  fs.cpSync(harnessCopy(), arnes, { recursive: true, filter: (f) => path.basename(f) !== '.git' });
  const env = { ...casa.env, CLAUDE_CODE_SESSION_ID: 'ses-a' };
  for (const k of ['TYCON_STATE_DIR', 'TYCON_PROFILE', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_TEST_CONTEXT']) delete env[k];
  const marker = path.join(arnes, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
  const cli = consolePath(marker);
  assert.match(cli, /^"/, 'la ruta tiene blancos: va citada');
  const correr = (...args) => {
    const r = spawnSync(process.execPath, args, { cwd: lab, env, encoding: 'utf8' });
    return `${r.stdout}${r.stderr}`;
  };
  const historia = path.join(lab, 'mi historia.md');
  fs.writeFileSync(historia, '---\nstory_id: "1.1"\n---\n# Historia\n');
  const casos = [
    [correr('-e', `console.log(require(${JSON.stringify(path.join(arnes, 'scripts', 'tools', 'coordination.js'))}).coordinate().text)`),
      ['designate-relay', 'withdraw-relay']],
    [correr(marker, 'designate-relay', '--approved-by', 'Dev de Prueba', '--quote', 'hola'), ['designate-relay --approved-by']],
    [correr(marker, 'runtime-waiver'), ['runtime-waiver /abs/path']],
    [correr(marker, 'runtime-waiver', historia, '--terminal'), [`runtime-waiver ${consolePath(historia)} --terminal`]],
    [correr(marker, 'complete-step', 'approve-plan', '--for-session', 'ses-b'),
      ["complete-step approve-plan --approved '<la cita de la persona>' --for-session ses-b", 'complete-step approve-plan --terminal --for-session ses-b']],
  ];
  for (const [salida, comandos] of casos) {
    for (const c of comandos) assert.ok(salida.includes(`node ${cli} ${c}`), `falta «node ${cli} ${c}» en:\n${salida}`);
    assert.ok(!salida.includes(`node ${marker}`), `quedó una ruta sin citar en:\n${salida}`);
  }
});
