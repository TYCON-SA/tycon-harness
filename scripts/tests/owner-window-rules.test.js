'use strict';
/**
 * owner-window-rules.test.js — las reglas con nombre de la ventana del dueño (scripts/lib/owner-window-rules.js), que
 * `decidir` llama en orden.
 *
 * Cada regla se prueba dentro de `decidir`, con las demás reemplazadas por «sigo»: así, una regla que falta da rojo
 * aunque otra, más abajo, hubiera negado igual. Y sin ella, el pedido llega a la regla que sigue: `decidir` no repite su
 * condición.
 *
 * Todo en proceso: el evento, el árbol, la casa y la hora se pasan como parámetros.
 *
 * Correr: node --test scripts/tests/owner-window-rules.test.js < /dev/null
 */
require('./lib/without-team-profile.js');
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ow = require('../lib/owner-window.js');
const R = require('../lib/owner-window-rules.js');

const { shellPath, WIN } = require('./lib/shell-path.js');

const RAIZ = path.join(__dirname, '..', '..');
// la raíz y los guiones dentro del texto de un comando de consola: en Windows, con `/` (lib/shell-path.js)
const RAIZ_EN_LA_CONSOLA = shellPath(RAIZ);
const MARKER = shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'));
const AHORA = Date.parse('2026-12-19T06:00:00Z');
const INICIO = 'Sat Dec 19 02:00:00 2026';
const CMD = `node ${MARKER} complete-step approve-plan --approved "dale, seguí"`;
const BASE = [{ pid: 1, ppid: 0, inicio: INICIO, comando: '/sbin/launchd' }];
const herramienta = (extra = '') => ({ pid: 100, ppid: 1, inicio: INICIO, comando: `/Applications/x/native-binary/claude --output-format stream-json --verbose${extra}` });
const freno = [
  { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
  { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' },
];
const arbolDelFreno = (tool = herramienta(), arriba = BASE) => [...arriba, tool, ...freno];
// tmp-de-la-maquina: los `/tmp` de este archivo son textos (la línea de un proceso inventado, un comando que no corre);
// lo que la prueba escribe va en carpetas propias de `mkdtemp`
// una sesión de fondo, como la lee `ps` en la Mac: el daemon y la terminal virtual arriba de la herramienta
const ARBOL_DE_FONDO = [...BASE,
  { pid: 50, ppid: 1, inicio: INICIO, ejecutable: '/u/node_modules/@anthropic-ai/claude-code/bin/claude.exe', comando: '/u/node_modules/@anthropic-ai/claude-code/bin/claude.exe daemon run --origin transient' },
  { pid: 60, ppid: 50, inicio: INICIO, ejecutable: 'claude bg-pty-host', comando: 'claude bg-pty-host --bg-pty-host /private/tmp/x.pty.sock 200 50 -- /u/claude' },
  { pid: 100, ppid: 60, inicio: INICIO, ejecutable: 'claude bg-spare', comando: 'claude bg-spare --bg-spare /private/tmp/x.claim.sock' },
  ...freno];
// otra herramienta arriba de la herramienta (un agente que lanzó otro claude)
const ARBOL_CON_OTRA = [...BASE,
  { pid: 90, ppid: 1, inicio: INICIO, comando: '/Applications/x/native-binary/claude --output-format stream-json' },
  { ...herramienta(), ppid: 90 }, ...freno];

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-rules-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const activos = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  return casa;
}

const evento = (extra = {}) => ({ session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: CMD }, permission_mode: 'default', ...extra });
const NADA = () => ({ ok: false, motivo: null });
const CON_GIT_BASH = () => ({ path: 'C:\\Program Files\\Git\\bin\\bash.exe' });

/** `decidir` con las reglas con nombre reemplazadas por `reemplazos`; las llamadas quedan en `llamadas`, en orden. */
function pedir(casa, o = {}, reemplazos = {}, llamadas = []) {
  const reglas = {};
  for (const nombre of Object.keys(R.REGLAS)) {
    const fn = reemplazos[nombre] || R.REGLAS[nombre];
    reglas[nombre] = (ctx) => { llamadas.push(nombre); return fn(ctx); };
  }
  return ow.decidir({
    evento: evento(o.evento), escapes: o.escapes || [], arbol: o.arbol === undefined ? arbolDelFreno() : o.arbol, pid: 201, casa, ahora: AHORA,
    delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: o.tramite || NADA, clasificar: () => null,
    comprobar: () => null, aprobador: () => 'el dueño', plataforma: o.plataforma || 'darwin', gitBash: CON_GIT_BASH,
    huellaDeLaMaquina: o.huella || (() => ({ huella: 'maquina-de-prueba' })), lista: o.lista, reglas,
  });
}

const enSigo = (excepto) => Object.fromEntries(Object.keys(R.REGLAS).filter((n) => n !== excepto).map((n) => [n, () => R.SIGO]));
// las reglas con nombre en el orden en que `decidir` las llama, para un pedido que pasa por todas
const ORDEN = ['comandoIlegible', 'sinFirmaPedida', 'firmaDesconocida', 'herramientaQueNoEsConsola', 'codexSinVentana',
  'powerShellSinComando', 'sesionPorVariable', 'eventoSinSesion', 'citaReenvioOk', 'firmaEnSuFormaExacta', 'firmaYEscapeJuntos',
  'terminalFueraDeWindows', 'entradaDeNodeFueraDeWindows', 'guionSinPermiso', 'guionDeBashEnWindows', 'guionDeControlDeCopia',
  'controlSinSuLista', 'escapeEscondido', 'soloPorTerminalEnWindows', 'arbolIlegible', 'sinLaHerramienta', 'consolaDeOtraFormaCerca',
  'sesionDeFondo', 'otraHerramientaArriba', 'rutaConTilde', 'destinoIlegible', 'nombreYForSessionDistintos', 'sinSesionComoDestino',
  'propiaConOtrasMayusculas', 'nombreEnVezDelId', 'otraSesionSinForSession', 'coordinadoraSinSesionDestino', 'noSeCorreDesdeOtraSesion'];
const CORTE = 'corte de la prueba: la regla siguiente';
const corta = () => R.niego(CORTE);

// cada caso: la regla, el pedido que la dispara, el texto de hoy y la regla que sigue en `decidir` (la que recibe el
// pedido si se saca ésta)
const CASOS = [
  ['herramientaQueNoEsConsola', { evento: { tool_name: 'Monitor' } }, /las firmas se piden por la consola de la herramienta, no por Monitor/, 'codexSinVentana'],
  ['codexSinVentana', { evento: { turn_id: 'turn-1' } }, /Codex no tiene ventana de permiso: pedirla deja correr el comando/, 'powerShellSinComando'],
  ['powerShellSinComando', { evento: { tool_name: 'PowerShell' }, plataforma: 'win32' }, /la línea de la consola PowerShell no dice qué comando corre/, 'arbolIlegible'],
  ['arbolIlegible', { arbol: null }, /no pude leer los procesos de la máquina/, 'sinLaHerramienta'],
  ['sinLaHerramienta', { arbol: [...BASE, ...freno] }, /no encontré el proceso de la herramienta/, 'consolaDeOtraFormaCerca'],
  ['otraHerramientaArriba', { arbol: ARBOL_CON_OTRA }, /la herramienta la lanzó otra herramienta o su consola/, null],
];

test('T11 ReglasDeConsola_ConNombreYEnOrden @story-10.35 @ac-11 @ac-15', async (t) => {
  for (const [regla, o, texto, siguiente] of CASOS) {
    await t.test(regla, (tt) => {
      // con las demás en «sigo», la niega sólo su regla, con el texto de hoy
      const llamadas = [];
      const r = pedir(casaNueva(tt), o, enSigo(regla), llamadas);
      assert.strictEqual(r.decision, 'deny', `${regla}: ${r.texto}`);
      assert.match(r.texto, texto, regla);
      assert.strictEqual(llamadas[llamadas.length - 1], regla, `${regla}: la última regla llamada es la que niega (${llamadas.join(' → ')})`);
      // `decidir` usa lo que contesta la regla: una respuesta inyectada sale tal cual
      const marca = pedir(casaNueva(tt), o, { ...enSigo(regla), [regla]: () => R.niego('respuesta inyectada') });
      assert.match(marca.texto, /respuesta inyectada/, regla);
      // sacándola, el pedido sigue: ese texto no sale, y llega a la regla siguiente
      const sin = pedir(casaNueva(tt), o, { ...enSigo(regla), [regla]: () => R.SIGO, ...(siguiente ? { [siguiente]: corta } : {}) });
      assert.doesNotMatch(String(sin.texto || ''), texto, `${regla}: sin la regla, su texto no sale`);
      if (siguiente) assert.match(String(sin.texto || ''), new RegExp(CORTE), `${regla}: sin la regla, el pedido llega a ${siguiente}`);
    });
  }
  await t.test('sesionDeFondo', (tt) => {
    // la regla no niega: dice que la sesión corre de fondo, y la negativa sin una aprobación la da la parte de quién firma
    const r = pedir(casaNueva(tt), { arbol: ARBOL_DE_FONDO }, enSigo('sesionDeFondo'));
    assert.strictEqual(r.decision, 'deny', r.texto);
    assert.match(r.texto, /esta sesión corre de fondo: la ventana de permiso no le llega a nadie seguro/);
    const sin = pedir(casaNueva(tt), { arbol: ARBOL_DE_FONDO }, { ...enSigo('sesionDeFondo'), sesionDeFondo: () => R.SIGO });
    assert.doesNotMatch(String(sin.texto || ''), /corre de fondo/, 'sin la regla, la sesión no cuenta como de fondo');
  });
  await t.test('el orden de hoy', (tt) => {
    const llamadas = [];
    const r = pedir(casaNueva(tt), {}, {}, llamadas);
    assert.strictEqual(r.decision, 'ask', r.texto);
    assert.deepStrictEqual(llamadas, ORDEN);
  });
  // la firma de trámite la da el arnés, sin persona: la regla de «otra herramienta arriba» se mira después del trámite, y
  // sólo si el trámite cae. Llamarla siempre antes negaría esas firmas sin que nada más diera rojo
  await t.test('el trámite con otra herramienta arriba', (tt) => {
    const MARCAR = `node ${MARKER} mark-tested --acs 3`;
    const DE_TRAMITE = () => ({ ok: true, motivo: null });
    const llamadas = [];
    const sale = pedir(casaNueva(tt), { arbol: ARBOL_CON_OTRA, tramite: DE_TRAMITE, evento: { tool_input: { command: MARCAR } } }, {}, llamadas);
    assert.strictEqual(sale.decision, 'allow', sale.texto);
    assert.strictEqual(sale.via, 'automatica');
    assert.ok(!llamadas.includes('otraHerramientaArriba'), `el trámite no la mira (${llamadas.join(' → ')})`);
    // sin la huella de la máquina el trámite cae, y la regla se mira después: niega como siempre
    const cae = [];
    const r = pedir(casaNueva(tt), { arbol: ARBOL_CON_OTRA, tramite: DE_TRAMITE, huella: () => null, evento: { tool_input: { command: MARCAR } } }, {}, cae);
    assert.strictEqual(r.decision, 'deny', r.texto);
    assert.match(r.texto, /la herramienta la lanzó otra herramienta o su consola/);
    assert.strictEqual(cae[cae.length - 1], 'otraHerramientaArriba');
  });
});

test('T11b ReglasDeConsola_DevuelvenUnaDeTres @story-10.35 @ac-11', () => {
  const tres = new Set(['sigo', 'niego', 'no-hace-falta']);
  for (const [nombre, fn] of Object.entries(R.REGLAS)) assert.strictEqual(typeof fn, 'function', nombre);
  assert.ok(tres.has(R.SIGO.que) && tres.has(R.NO_HACE_FALTA.que) && tres.has(R.niego('x').que));
  // la consola de otra forma cerca de la herramienta: anota y sigue, nunca niega
  let avisado = 0;
  const ctx = { enWindows: false, arbol: [{ pid: 7, ppid: 100, comando: '/bin/zsh -c source /c/.claude/shell-snapshots/snapshot-zsh-1-a.sh 2>/dev/null || true && otra cosa' }], arriba: [], i: -1, tool: { pid: 100 }, casa: '/c', avisar: () => { avisado++; } };
  assert.strictEqual(R.consolaDeOtraFormaCerca(ctx).que, 'sigo');
  assert.strictEqual(avisado, 1);
  assert.strictEqual(R.consolaDeOtraFormaCerca({ ...ctx, enWindows: true }).que, 'sigo');
  assert.strictEqual(avisado, 1, 'en Windows no se mira');
});

test('T11c FormasDeConsola_ExpresionIgualALaDeAntes @story-10.35 @ac-8', () => {
  // la expresión de antes de la mudanza, tal como estaba en desenvolver y consolaBashDeWindows (owner-window.js)
  const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // `vuelta`: el tramo opcional entre `-l` y el bloque propio de la sesión sin foto, el único que la tabla suma después
  const viejaMac = (casa, guardia, vuelta = '') => '^(?:/[\\w.+-]+)*/(?<consola>zsh|bash) -c (?:source ' + escRe(casa)
    + '/\\.claude/shell-snapshots/snapshot-(?:zsh|bash)-[\\w.-]+\\.sh 2>/dev/null \\|\\| true && '
    + '(?:(?:\\\\builtin )?setopt(?: [A-Z_]+)+ 2>/dev/null \\|\\| true && )?'
    + '(?:(?:\\\\builtin )?shopt -u extglob 2>/dev/null \\|\\| true && )?'
    + '|-l ' + (vuelta ? `(?:${escRe(vuelta)})?` : '') + '(?:\\\\builtin )?(?<propio>setopt(?: [A-Z_]+)+|shopt -u extglob) 2>/dev/null \\|\\| true && )'
    + "(?:\\{(?: \\\\builtin (?:unalias|unset -f) -- '[\\w-]+';)+ \\} >/dev/null 2>&1 \\|\\| true && )*"
    + (guardia === null ? '' : '(?:\\{ \\{ \\\\builtin test -x ' + guardia + '(?<guardia>[0-9a-f]{8,64})/rm && PATH="/bin:\\$\\{PATH-\\}" ' + guardia + '\\k<guardia>/rm -f >/dev/null'
    + ' && \\\\builtin test -x /bin/sh && \\\\builtin export PATH=' + guardia + '\\k<guardia>"\\$\\{PATH:\\+:\\$PATH\\}" && \\\\builtin shopt -s checkhash; \\} 2>/dev/null \\|\\| :; \\} && )?')
    + "eval '(?<comando>[\\s\\S]*)'(?: < /dev/null)? && pwd -P >\\| (?:/private)?/tmp/claude-[0-9a-f]+-cwd$";
  const viejaWin = (casa) => {
    const msys = String(casa).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, '/');
    const temp = escRe(`${casa}\\AppData\\Local\\Temp`);
    return `^source ${escRe(msys)}/\\.claude/shell-snapshots/snapshot-bash-[\\w.-]+\\.sh 2>/dev/null \\|\\| true && `
      + `export TEMP='${temp}' TMP='${temp}' && `
      + '(?:(?:\\\\builtin )?shopt -u extglob 2>/dev/null \\|\\| true && )?'
      + "(?:\\{(?: \\\\builtin (?:unalias|unset -f) -- '[\\w-]+';)+ \\} >/dev/null 2>&1 \\|\\| true && )*"
      + `eval '([\\s\\S]*)'(?: < /dev/null)? && pwd -P >\\| ${escRe(msys)}/AppData/Local/Temp/claude-[0-9a-f]+-cwd$`;
  };
  const casa = '/Users/un usuario.x';
  const guardia = `${escRe(`${casa}/.claude`)}/rm-guard/`;
  // sin la entrada del tramo de vuelta, la expresión es letra por letra la de antes
  // (las formas nuevas de bash suman otros tramos, con sus casos en owner-window-windows-console.test.js: acá se mira la tabla sin ellas)
  const BASH_NUEVAS = ['linux-failglob', 'linux-nube', 'linux-ld-library-path', 'windows-failglob', 'windows-cierre', 'windows-2.1.351'];
  const tabla = R.FORMAS_DE_CONSOLA.filter((f) => !BASH_NUEVAS.includes(f.id));
  assert.strictEqual(tabla.length, R.FORMAS_DE_CONSOLA.length - BASH_NUEVAS.length, 'la tabla tiene las formas nuevas de bash');
  const antes = tabla.filter((f) => f.id !== 'mac-sin-foto-vuelta');
  assert.strictEqual(antes.length, tabla.length - 1, 'la tabla tiene la entrada del tramo de vuelta');
  assert.strictEqual(R.expresionDe('mac', { casa, guardia }, antes).source, new RegExp(viejaMac(casa, guardia)).source);
  assert.strictEqual(R.expresionDe('mac', { casa, guardia: null }, antes).source, new RegExp(viejaMac(casa, null)).source);
  // con la tabla entera, la única diferencia es ese tramo, escrito acá entero: otro tramo, o uno cambiado, da rojo
  const VUELTA = '${BASH_VERSINFO+false}${ZSH_VERSION+false} || { \\builtin [ "$PWD" = "${__CLAUDE_CC_RETURN_TO-}" ] || \\builtin [ ! -d "${__CLAUDE_CC_RETURN_TO-}" ] || \\builtin cd -P -- "$__CLAUDE_CC_RETURN_TO" >/dev/null || \\builtin exit 126; \\builtin unset -v __CLAUDE_CC_RETURN_TO; }; ';
  assert.strictEqual(R.expresionDe('mac', { casa, guardia }, tabla).source, new RegExp(viejaMac(casa, guardia, VUELTA)).source);
  assert.strictEqual(R.expresionDe('mac', { casa, guardia: null }, tabla).source, new RegExp(viejaMac(casa, null, VUELTA)).source);
  for (const c of ['C:\\Users\\dev', 'D:\\Usuarios\\otra.persona']) assert.strictEqual(R.expresionDe('windows', { casa: c }, tabla).source, new RegExp(viejaWin(c)).source, c);
});

// --- la tabla de casos de las reglas de forma y de sesión -----------------------------------------------------------
//
// Un caso por rama de cada regla, corrido con todas las reglas reales. La respuesta entera de cada caso se guardó con el
// código de antes de mudar las reglas a owner-window-rules.js, y mudarlas no la cambia: la tabla no se toca. Cada caso
// trae además la frase propia de su regla (`marca`): un caso que cae en otra regla da rojo aunque la respuesta sea igual.
// La tabla se completa una sola vez, con OWNER_WINDOW_TABLE_WRITE=1 y ningún caso con su respuesta: después sólo se lee.
const TABLA = path.join(__dirname, 'fixtures', 'owner-window-rules', 'shape-and-session-cases.json');
const sl = require('../lib/signature-list.js');
const DS = require('../lib/delegated-signing.js');
const markerCommand = require('../../skills/tycon-pipeline/scripts/lib/marker-command.js');

/** Una casa con la lista de firmas encendida y estas sesiones vivas (`[[id, nombre]]`). */
function conSesiones(casa, sesiones) {
  const dir = path.join(casa, '.claude', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  for (const [sid, name] of sesiones) fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, status: 'idle', cwd: '/r' }));
  fs.writeFileSync(path.join(casa, '.claude', 'tycon.json'), JSON.stringify({ approvals: { signature_list: 'on' } }));
}
const sinPerfil = (casa) => { const a = path.join(casa, 'arnes-vacio'); fs.mkdirSync(a, { recursive: true }); return { arnes: a, env: {} }; };

/**
 * Lo que el caso necesita en la casa de prueba. Devuelve los textos que varían de una corrida a otra, para escribirlos
 * fijos, y lo que hay que deshacer al terminar el caso: el lector del comando que se cae vale sólo para ese pedido.
 */
function preparar(casa, p = {}, pedido) {
  const variables = [];
  const deshacer = [];
  if (p.lectorQueSeCae) {
    const antes = markerCommand.llamadas;
    markerCommand.llamadas = () => { throw new Error('el lector del comando se cayó (prueba)'); };
    deshacer.push(() => { markerCommand.llamadas = antes; });
  }
  if (p.guionSinPermiso) {
    fs.mkdirSync(path.join(casa, 'g'), { recursive: true });
    fs.writeFileSync(path.join(casa, 'g', 'run-base-controls.sh'), '#!/bin/sh\n');
    fs.chmodSync(path.join(casa, 'g', 'run-base-controls.sh'), 0o644);
  }
  if (p.arnesInstalado) {
    const inst = path.join(casa, 'inst');
    fs.mkdirSync(path.join(inst, 'scripts', 'ci'), { recursive: true });
    fs.mkdirSync(path.join(casa, '.tycon', 'state'), { recursive: true });
    fs.writeFileSync(path.join(inst, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/sh\n');
    fs.writeFileSync(path.join(inst, 'scripts', 'ci', 'run-base-controls.sh'), '#!/usr/bin/env bash\nexit 0\n');
    fs.symlinkSync(inst, path.join(casa, '.claude', 'tycon-harness'));
    fs.writeFileSync(path.join(casa, '.tycon', 'state', 'harness-state.json'), '{"sources":[{"kind":"release"}]}');
  }
  if (p.sesiones) conSesiones(casa, p.sesiones);
  if (p.filaDeOtraSesion) {
    // la fila de la lista que pidió ses-a, para el mismo archivo
    conSesiones(casa, [['ses-a', 'ses-a']]);
    const fila = sl.anotarFirma({ casa, firma: pedido.escapes ? pedido.escapes[0] : `escape:${pedido.cmd.split(' ')[3]}`, titulo: 'la firma de ses-a', sesion: 'ses-a', destino: 'ses-a',
      comando: pedido.cmd, palabras: ow.canonica(pedido.cmd), cwd: '/r', ahora: AHORA - 600000 });
    variables.push([fila.id, '<renglon>']);
  }
  if (p.coordinadoraDesignada) {
    const d = { name: 'relay-designation', status: 'ok', ts: '2026-10-27T08:00:00.000Z', sesion: 'ses-coord', rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
    fs.writeFileSync(path.join(casa, '.claude', '.tycon-pipeline', 'gates.log'), `${[d, DS.confirmationRecord(d, '2026-10-27T08:01:00.000Z')].map((l) => JSON.stringify(l)).join('\n')}\n`);
  }
  return { variables, deshacer };
}

/**
 * Un texto con las carpetas de esta corrida escritas como en las tablas: `<casa>` y `<raiz>`, con `/`. En Windows el
 * programa las escribe con `\`, como se abren ahí (y con `\\` adentro de un JSON), y un comando las trae con `/`: cuentan
 * las tres formas. Sólo cambian las barras de una ruta que empieza en una de esas carpetas detrás de una comilla o un
 * paréntesis: suelta en un comando, bash se comería cada `\`, y ahí tiene que dar rojo.
 */
function conCarpetasFijas(s, casas) {
  const formas = (d) => new Set([JSON.stringify(d).slice(1, -1), d, shellPath(d)]);
  let x = String(s);
  for (const [nombre, carpetas] of [['<casa>', casas], ['<raiz>', [fs.realpathSync(RAIZ), RAIZ]]]) {
    for (const de of carpetas.flatMap((d) => [...formas(d)])) x = x.split(de).join(nombre);
  }
  return WIN ? x.replace(/(?<=["(])<(?:casa|raiz)>(?:[\\/]+[\w.@~-]+)+/g, (ruta) => ruta.replace(/\\+/g, '/')) : x;
}

/**
 * El caso corrido con todas las reglas reales, o con `reemplazos` por nombre: la respuesta entera, con los textos que
 * varían escritos fijos, las reglas llamadas en orden y la casa de prueba.
 */
function correrCaso(t, caso, reemplazos = {}, llamadas = []) {
  const casa = casaNueva(t);
  const conRaiz = (s) => String(s).split('<raiz>').join(RAIZ_EN_LA_CONSOLA).split('<casa>').join(casa);
  const pedido = { ...caso.pedido, cmd: conRaiz(caso.pedido.cmd) };
  const ev = { tool_input: { command: pedido.cmd } };
  for (const [k, v] of Object.entries(pedido.evento || {})) ev[k] = typeof v === 'string' ? conRaiz(v) : v;
  const { variables, deshacer } = preparar(casa, caso.preparar, pedido);
  let r;
  try {
    r = pedir(casa, { evento: ev, escapes: pedido.escapes, plataforma: pedido.plataforma, lista: sinPerfil(casa) }, reemplazos, llamadas);
  } finally {
    for (const d of deshacer) d();
  }
  const fijo = (s) => {
    let x = String(s);
    for (const [de, a] of variables) x = x.split(de).join(a);
    return conCarpetasFijas(x, [fs.realpathSync(casa), casa]);
  };
  const respuesta = { decision: r.decision, firmas: r.firmas };
  if (r.texto !== undefined) respuesta.texto = fijo(r.texto);
  return { respuesta, llamadas, casa };
}

test('T15b CasosDeFormaYSesion_MismaRespuestaAntesYDespues @story-10.35 @ac-15 @ac-26', async (t) => {
  const tabla = JSON.parse(fs.readFileSync(TABLA, 'utf8'));
  const escribir = process.env.OWNER_WINDOW_TABLE_WRITE === '1';
  if (escribir) {
    // sólo una tabla sin respuestas: una ya escrita no se pisa
    assert.ok(tabla.casos.every((c) => c.esperado === undefined), 'la tabla ya tiene respuestas: no se vuelve a escribir');
    for (const caso of tabla.casos) {
      await t.test(caso.id, (tt) => { caso.esperado = correrCaso(tt, caso).respuesta; });
    }
    fs.writeFileSync(TABLA, `${JSON.stringify(tabla, null, 2)}\n`);
    return;
  }
  // cada regla de forma y de sesión tiene por lo menos un caso
  const reglas = new Set(tabla.casos.map((c) => c.regla));
  assert.strictEqual(reglas.size, 25, [...reglas].join(', '));
  for (const caso of tabla.casos) {
    await t.test(`${caso.id} ${caso.regla}`, { skip: caso.soloPosix && process.platform === 'win32' ? caso.soloPosix : false }, (tt) => {
      assert.ok(caso.esperado, `${caso.id}: el caso no tiene su respuesta`);
      const { respuesta } = correrCaso(tt, caso);
      assert.deepStrictEqual(respuesta, caso.esperado, caso.id);
      if (caso.marca) assert.match(respuesta.texto, new RegExp(caso.marca), `${caso.id}: el texto es el de ${caso.regla}`);
    });
  }
});

// --- cada regla de forma y de sesión, con su nombre -------------------------------------------------------------------

/**
 * La regla del caso, sola: con las demás en «sigo» la niega ella, con la respuesta entera de la tabla; `decidir` usa lo
 * que contesta (una respuesta inyectada sale tal cual); y sin ella el pedido llega a la regla siguiente, sin su texto.
 */
function soloSuRegla(tt, caso) {
  const { regla } = caso;
  const siguiente = ORDEN[ORDEN.indexOf(regla) + 1] || null;
  const llamadas = [];
  const { respuesta } = correrCaso(tt, caso, enSigo(regla), llamadas);
  assert.deepStrictEqual(respuesta, caso.esperado, `${caso.id}: con las demás en «sigo»`);
  assert.strictEqual(llamadas[llamadas.length - 1], regla, `${caso.id}: la última regla llamada es la que contesta (${llamadas.join(' → ')})`);
  const marca = correrCaso(tt, caso, { ...enSigo(regla), [regla]: () => R.niego('respuesta inyectada') }).respuesta;
  assert.match(String(marca.texto || ''), /respuesta inyectada/, caso.id);
  const sin = correrCaso(tt, caso, { ...enSigo(regla), [regla]: () => R.SIGO, ...(siguiente ? { [siguiente]: corta } : {}) }).respuesta;
  if (caso.marca) assert.doesNotMatch(String(sin.texto || ''), new RegExp(caso.marca), `${caso.id}: sin la regla, su texto no sale`);
  else assert.notStrictEqual(sin.decision, 'none', `${caso.id}: sin la regla, el pedido sigue`);
  if (siguiente) assert.match(String(sin.texto || ''), new RegExp(CORTE), `${caso.id}: sin la regla, el pedido llega a ${siguiente}`);
}

const casosDe = (tanda) => JSON.parse(fs.readFileSync(TABLA, 'utf8')).casos.filter((c) => c.tanda === tanda);
const omitir = (caso) => ({ skip: caso.soloPosix && process.platform === 'win32' ? caso.soloPosix : false });
// el cambio de controles con el guion de bash, en Windows: lo que va sólo por la terminal deja su renglón en la lista
const BASH_EN_WINDOWS = {
  id: 'renglon-de-windows', regla: 'soloPorTerminalEnWindows', preparar: { sesiones: [['ses-a', 'ses-a']] },
  pedido: { cmd: `bash <raiz>/scripts/ci/run-base-controls.sh approve --root /r --base main --range main...HEAD --out .github/control-changes/ --expect ${'a'.repeat(64)}`, plataforma: 'win32' },
};

test('T12 ReglasDeForma_ConNombre @story-10.35 @ac-12 @ac-15', async (t) => {
  for (const caso of casosDe('C')) await t.test(`${caso.id} ${caso.regla}`, omitir(caso), (tt) => soloSuRegla(tt, caso));
  // en Windows, la firma que va sólo por la terminal deja su renglón en la lista antes de negar: owner-next no arma el
  // cuadro. Con todas las reglas reales lo niega antes el guion de bash de los controles; acá, con las demás en «sigo»
  await t.test('el renglón de lo que va sólo por la terminal', (tt) => {
    const { respuesta, casa } = correrCaso(tt, BASH_EN_WINDOWS, enSigo('soloPorTerminalEnWindows'));
    assert.strictEqual(respuesta.decision, 'deny', respuesta.texto);
    assert.match(respuesta.texto, /^en Windows un guion de consola no se puede comprobar en la pestaña\./);
    const filas = JSON.parse(fs.readFileSync(sl.archivo(casa), 'utf8'));
    assert.strictEqual(filas.length, 1, JSON.stringify(filas));
    assert.strictEqual(filas[0].windows, 'solo-terminal');
    assert.strictEqual(filas[0].firma, 'control-change');
    assert.strictEqual(filas[0].destino, 'ses-a');
    assert.ok(String(filas[0].comando).includes('run-base-controls.sh approve --root /r'), filas[0].comando);
    // sin la regla, nada queda en la lista
    const sin = correrCaso(tt, BASH_EN_WINDOWS, { ...enSigo('soloPorTerminalEnWindows'), soloPorTerminalEnWindows: () => R.SIGO });
    assert.ok(!fs.existsSync(sl.archivo(sin.casa)) || JSON.parse(fs.readFileSync(sl.archivo(sin.casa), 'utf8')).length === 0);
  });
});

test('T14 ReglasDeSesion_ConNombre @story-10.35 @ac-14 @ac-15', async (t) => {
  for (const caso of casosDe('D')) await t.test(`${caso.id} ${caso.regla}`, omitir(caso), (tt) => soloSuRegla(tt, caso));
  // la sesión de la terminal: hasta el nombre en vez del id, la del evento; después, la sesión destino. Sólo se ve con un
  // escape que va siempre a la terminal junto al guion (hoy sólo la emergencia), que con todas las reglas reales se niega
  // antes por ir juntos
  const MARKER_RAIZ = '<raiz>/skills/tycon-pipeline/scripts/marker.js';
  const PLAN_PARA = (s) => `node ${MARKER_RAIZ} complete-step approve-plan --approved "dale" --for-session ${s}`;
  const conTerminal = [
    ['nombreYForSessionDistintos', `node ${MARKER_RAIZ} clear-session ses-b --lost --for-session ses-c`, 'ses-a', null],
    ['sinSesionComoDestino', PLAN_PARA('_NOSESSION'), 'ses-a', null],
    ['propiaConOtrasMayusculas', PLAN_PARA('SES-A'), 'ses-a', null],
    ['nombreEnVezDelId', PLAN_PARA('Nombre-1'), 'ses-a', { sesiones: [['ses-x', 'Nombre-1']] }],
    ['noSeCorreDesdeOtraSesion', `node ${MARKER_RAIZ} sign-adversarial-skip --story s --reason r --for-session ses-b`, 'ses-b', null],
  ];
  for (const [regla, cmd, terminal, prep] of conTerminal) {
    await t.test(`la terminal de ${regla}`, (tt) => {
      const caso = { id: regla, regla, preparar: prep || {}, pedido: { cmd, escapes: ['emergency'] } };
      const llamadas = [];
      const { respuesta } = correrCaso(tt, caso, { ...enSigo(regla), firmaYEscapeJuntos: () => R.SIGO, escapeEscondido: () => R.SIGO }, llamadas);
      assert.strictEqual(llamadas[llamadas.length - 1], regla, llamadas.join(' → '));
      assert.match(respuesta.texto, new RegExp(`Esta firma se da en tu terminal: .*, con --for-session ${terminal}\\.$`), respuesta.texto);
    });
  }
});

test('T13 ReglaSacada_DevuelveUnaDeTres @story-10.35 @ac-13', async (t) => {
  assert.deepStrictEqual(Object.keys(R.REGLAS).sort(), [...ORDEN].sort(), 'las reglas con nombre son las del orden de decidir');
  // lo que contesta cada regla en todos los casos de la tabla y en los de T11, con todas las reglas reales
  const vistas = new Map(Object.keys(R.REGLAS).map((n) => [n, []]));
  const espia = Object.fromEntries(Object.keys(R.REGLAS).map((n) => [n, (ctx) => { const r = R.REGLAS[n](ctx); vistas.get(n).push(r); return r; }]));
  const casos = JSON.parse(fs.readFileSync(TABLA, 'utf8')).casos;
  const seSaltea = (caso) => !!caso.soloPosix && process.platform === 'win32';
  for (const caso of casos) if (!seSaltea(caso)) await t.test(caso.id, (tt) => { correrCaso(tt, caso, espia); });
  // en Windows, una regla con todos sus casos salteados no tiene quién la dispare: ahí no se le exige, y la salida la nombra
  const sinCasoAca = new Set(casos.filter(seSaltea).map((c) => c.regla)
    .filter((n) => !casos.some((c) => c.regla === n && !seSaltea(c)) && !CASOS.some(([regla]) => regla === n)));
  if (sinCasoAca.size) t.diagnostic(`en esta plataforma no se exige que un caso dispare: ${[...sinCasoAca].join(', ')} (sus casos se saltean)`);
  await t.test('los de la consola y el árbol', (tt) => {
    for (const [, o] of CASOS) pedir(casaNueva(tt), o, espia);
    pedir(casaNueva(tt), { arbol: ARBOL_DE_FONDO }, espia);
    pedir(casaNueva(tt), {}, espia);
  });
  const tres = new Set(['sigo', 'niego', 'no-hace-falta']);
  // las dos que nunca niegan: «la dispara» es decir que la sesión corre de fondo, o mirar la consola
  const sinNegar = new Set(['consolaDeOtraFormaCerca', 'sesionDeFondo']);
  for (const [nombre, rs] of vistas) {
    assert.ok(rs.length, `${nombre}: ningún caso la llamó`);
    for (const r of rs) assert.ok(r && tres.has(r.que), `${nombre}: devolvió ${JSON.stringify(r)}`);
    assert.ok(rs.some((r) => r.que === 'sigo'), `${nombre}: ningún caso la dejó seguir`);
    if (nombre === 'sesionDeFondo') assert.ok(rs.some((r) => r.datos && r.datos.deFondo) && rs.some((r) => r.datos && !r.datos.deFondo), nombre);
    else if (!sinNegar.has(nombre) && !sinCasoAca.has(nombre)) assert.ok(rs.some((r) => r.que !== 'sigo'), `${nombre}: ningún caso la disparó`);
  }
});

// --- la tabla de casos de la parte de quién firma ---------------------------------------------------------------------
//
// Un caso por salida de la parte de quién firma de `decidir`, corrido con todas las reglas reales. Cada caso guarda la
// respuesta entera y el rastro: lo que se escribió en la casa de prueba (el registro, la lista, hook-errors.log, la
// constancia del rojo propio) y la aprobación gastada o devuelta. Se escribió con el código de antes de mudar esa parte a
// reglas con nombre, y la mudanza no la cambia: la tabla no se toca. Las piezas inyectadas van por nombre, así la tabla
// es JSON. La tabla se completa una sola vez, con OWNER_WINDOW_WHO_SIGNS_WRITE=1 y ningún caso con su respuesta.
const TABLA_QUIEN = path.join(__dirname, 'fixtures', 'owner-window-rules', 'who-signs-cases.json');
const APROBACION_DE_PRUEBA = { id: 'ap-1', sesion: 'ses-a', ts: '2026-12-19T05:59:00.000Z', control_remoto: false, texto: 'Aprobado', tipo: 'click' };
const INYECTABLES = {
  delegacion: {
    no: () => () => ({ ok: false, motivo: 'sin delegación en la prueba' }),
    si: () => () => ({ ok: true, maquina: 'maquina-de-prueba' }),
    niega: () => () => ({ ok: false, motivo: 'la coordinadora no está confirmada (prueba)' }),
    tira: () => () => { throw new Error('el perfil se cayó (prueba)'); },
  },
  tramite: {
    no: () => () => ({ ok: false, motivo: null }),
    si: () => () => ({ ok: true, motivo: null }),
    niega: () => () => ({ ok: false, motivo: 'el perfil no la tiene de trámite (prueba)' }),
    tira: () => () => { throw new Error('la lista de trámite se cayó (prueba)'); },
  },
  huella: { ok: () => () => ({ huella: 'maquina-de-prueba' }), ilegible: () => () => ({ error: 'sin huella (prueba)' }) },
  comprobar: {
    nada: () => () => null,
    niega: () => () => ({ niega: 'el guion la niega (prueba)' }),
    sinRespuesta: () => () => ({ sinRespuesta: 'el chequeo no contestó (prueba)' }),
    niegaSinPersona: () => (o) => (o.via === 'automatica' || o.via === 'avisado' ? { niega: 'sin persona no sale (prueba)' } : { ok: true }),
  },
  clasificar: {
    nada: () => () => null,
    refirma: () => () => ({ clase: 'refresh-after-main', refirma_de: 'abc123' }),
    sinTiempo: () => () => ({ sinTiempo: true }),
  },
};
const ARBOLES_QUIEN = { pestana: arbolDelFreno(), fondo: ARBOL_DE_FONDO, otra: ARBOL_CON_OTRA };

/** El módulo de aprobaciones de la prueba: lo que se gasta y se devuelve queda en `rastro`. */
function aprobacionesDePrueba(que, rastro) {
  const hay = que === 'click' || que === 'noSeGasta';
  return {
    buscar: () => (hay ? { ok: true, via: 'click', aprobacion: { ...APROBACION_DE_PRUEBA } } : { ok: false, motivo: 'no hay un click ni un «aprobado» (prueba)' }),
    consumir: (_casa, a) => { rastro.push(`consumir ${a.id}`); return que === 'noSeGasta' ? { ok: false, motivo: 'la aprobación ya se usó (prueba)' } : { ok: true }; },
    devolver: (_casa, a) => { rastro.push(`devolver ${a.id}`); },
    coordinadoraConfirmada: () => null,
  };
}

/** Todos los archivos de la casa, con su contenido. El nombre va con `/`, como en la tabla, también en Windows. */
function fotoDe(casa) {
  const out = {};
  const recorrer = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) recorrer(f);
      else if (e.isFile()) out[path.relative(casa, f).split(path.sep).join('/')] = fs.readFileSync(f, 'utf8');
    }
  };
  recorrer(casa);
  return out;
}

/**
 * La casa de un caso de quién firma, con un nombre fijo (su nombre sale en los textos), y lo que el caso prepara: la
 * carpeta del registro o la del rojo propio tapadas por un archivo, para que no se puedan escribir.
 */
function casaDeQuien(t, p = {}) {
  const casa = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'owner-window-quien-'))), 'casa-de-prueba');
  t.after(() => fs.rmSync(path.dirname(casa), { recursive: true, force: true }));
  const activos = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  const tapar = (...partes) => {
    const f = path.join(casa, '.claude', '.tycon-pipeline', ...partes);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, 'no es una carpeta');
  };
  if (p.registroBloqueado) tapar('owner-window');
  if (p.rojoPropioBloqueado) tapar('owner-window', 'rojo-propio');
  fs.mkdirSync(path.join(casa, 'arnes-vacio'), { recursive: true });
  return casa;
}

/**
 * Las opciones de `decidir` para un caso de quién firma, sueltas como hoy: el pedido de la tabla y las piezas
 * inyectadas por nombre. `rastro` junta lo que se gasta, se devuelve y se avisa.
 */
function opcionesDeQuien(casa, caso, rastro, reglas) {
  const conRaiz = (s) => String(s).split('<raiz>').join(RAIZ_EN_LA_CONSOLA).split('<casa>').join(casa);
  const p = caso.pedido;
  const ev = { session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: conRaiz(p.cmd) }, permission_mode: 'default', cwd: casa };
  for (const [k, v] of Object.entries(p.evento || {})) ev[k] = typeof v === 'string' ? conRaiz(v) : v;
  const i = caso.inyectar || {};
  return {
    evento: ev, escapes: p.escapes || [], arbol: ARBOLES_QUIEN[i.arbol || 'pestana'], pid: 201, casa: i.sinCasa ? undefined : casa, ahora: AHORA,
    ...(i.sinCasa ? { userInfo: () => { throw new Error('sin cuenta (prueba)'); } } : {}),
    delegacion: INYECTABLES.delegacion[i.delegacion || 'no'](), tramite: INYECTABLES.tramite[i.tramite || 'no'](),
    huellaDeLaMaquina: INYECTABLES.huella[i.huella || 'ok'](), clasificar: INYECTABLES.clasificar[i.clasificar || 'nada'](),
    comprobar: INYECTABLES.comprobar[i.comprobar || 'nada'](), aprobador: () => ({ label: 'Lo aprueba el dueño' }),
    aprobaciones: aprobacionesDePrueba(i.aprobaciones || 'nada', rastro), plataforma: p.plataforma || 'darwin', gitBash: CON_GIT_BASH,
    lista: { arnes: path.join(casa, 'arnes-vacio'), env: {} }, env: i.env || {}, lanzarAviso: (d) => rastro.push(`aviso ${d.firma} ${d.via}`),
    topes: { delegado: 5, maximo: 8 }, ...(reglas ? { reglas } : {}),
  };
}

/** La huella del comando se calcula con la carpeta de la copia que corre la prueba: en otra carpeta da otra. */
const huellaFija = (s) => String(s).replace(/"sha256":"[0-9a-f]{64}"/g, '"sha256":"<huella>"');

/** El caso de quién firma corrido: la respuesta entera y el rastro, con los textos que varían escritos fijos. */
function correrCasoDeQuien(t, caso, { reglas = null, llamar = (o) => ow.decidir(o), extra = {} } = {}) {
  const casa = casaDeQuien(t, caso.preparar);
  const rastro = [];
  const antes = fotoDe(casa);
  const r = llamar({ ...opcionesDeQuien(casa, caso, rastro, reglas), ...extra });
  const despues = fotoDe(casa);
  const fijo = (s) => {
    let x = String(s);
    if (r.id) x = x.split(r.id).join('<renglon>');
    x = x.replace(/código [0-9a-f]{8}\b/g, 'código <codigo>');
    // quién firmó y en qué máquina: los de la máquina que corre la prueba
    x = x.replace(/"signer":"[^"]*"/g, '"signer":"<usuario>"').replace(/"machine":"[^"]*"/g, '"machine":"<maquina>"');
    return huellaFija(conCarpetasFijas(x, [casa]));
  };
  const respuesta = {};
  for (const k of ['decision', 'via', 'firmas', 'texto', 'relevo']) if (r[k] !== undefined) respuesta[k] = typeof r[k] === 'string' ? fijo(r[k]) : r[k];
  const archivos = {};
  for (const [f, c] of Object.entries(despues)) {
    if (antes[f] === c) continue;
    // un JSON con las `\` de Windows sin escapar no se lee: `fijo` las igualaría
    if (f.endsWith('.json')) JSON.parse(c);
    archivos[fijo(f)] = fijo(c);
  }
  return { respuesta, rastro: { aprobaciones: rastro, archivos } };
}

/** ¿El caso cayó en su salida? La marca es la decisión, o una frase propia del texto de esa salida. */
function enSuSalida(caso, respuesta) {
  if (['ask', 'deny', 'none', 'allow'].includes(caso.marca)) return respuesta.decision === caso.marca;
  return String(respuesta.texto || '').includes(caso.marca);
}

test('T16c CasosDeQuienFirma_MismaRespuestaAntesYDespues @story-10.35 @ac-16 @ac-26', async (t) => {
  const tabla = JSON.parse(fs.readFileSync(TABLA_QUIEN, 'utf8'));
  if (process.env.OWNER_WINDOW_WHO_SIGNS_WRITE === '1') {
    // sólo una tabla sin respuestas: una ya escrita no se pisa
    assert.ok(tabla.casos.every((c) => c.esperado === undefined), 'la tabla ya tiene respuestas: no se vuelve a escribir');
    for (const caso of tabla.casos) {
      await t.test(caso.id, (tt) => {
        caso.esperado = correrCasoDeQuien(tt, caso);
        assert.ok(enSuSalida(caso, caso.esperado.respuesta), `${caso.id}: no cayó en «${caso.salida}»: ${JSON.stringify(caso.esperado.respuesta)}`);
      });
    }
    fs.writeFileSync(TABLA_QUIEN, `${JSON.stringify(tabla, null, 2)}\n`);
    return;
  }
  for (const caso of tabla.casos) {
    await t.test(`${caso.id} ${caso.salida}`, (tt) => {
      assert.ok(caso.esperado, `${caso.id}: el caso no tiene su respuesta`);
      const visto = correrCasoDeQuien(tt, caso);
      assert.deepStrictEqual(visto, caso.esperado, caso.id);
      assert.ok(enSuSalida(caso, visto.respuesta), `${caso.id}: cayó en otra salida`);
    });
  }
});

// --- la parte de quién firma, con nombre ------------------------------------------------------------------------------

const QUIEN = R.REGLAS_DE_QUIEN_FIRMA;
const WS = require('../lib/who-signs.js');
const casoDeQuien = (id) => JSON.parse(fs.readFileSync(TABLA_QUIEN, 'utf8')).casos.find((c) => c.id === id);
const textoDe = (visto) => String(visto.respuesta.texto || '');

/** Las reglas de los dos mapas con un espía: cada llamada queda en `llamadas`, y `cambios` reemplaza alguna. */
function conEspia(llamadas, cambios = {}) {
  const todas = { ...R.REGLAS, ...QUIEN };
  return Object.fromEntries(Object.keys(todas).map((n) => [n, (ctx) => { llamadas.push(n); return (cambios[n] || todas[n])(ctx); }]));
}

test('T16 ReglasDeQuienFirma_PreguntanAlLugarUnico @story-10.35 @ac-16', async (t) => {
  // con `quienFirma` inyectada, cada regla que le pregunta hace lo que contesta
  const real = (p) => WS.quienFirma(p);
  const conQuien = (fn) => ({ extra: { quienFirma: fn } });
  await t.test('la refirma tras traer main', (tt) => {
    const visto = correrCasoDeQuien(tt, casoDeQuien('q01'), conQuien((p) => (p.contexto && p.contexto.refirmaReconocida ? { quien: 'dueno', regla: 'prueba', motivo: 'prueba' } : real(p))));
    assert.notStrictEqual(visto.respuesta.decision, 'none', JSON.stringify(visto.respuesta));
  });
  await t.test('el rojo propio', (tt) => {
    const visto = correrCasoDeQuien(tt, casoDeQuien('q03'), conQuien((p) => (p.contexto && p.contexto.rojoPropio ? { quien: 'dueno', regla: 'prueba', motivo: 'prueba' } : real(p))));
    assert.notStrictEqual(visto.respuesta.decision, 'none', JSON.stringify(visto.respuesta));
    assert.deepStrictEqual(Object.keys(visto.rastro.archivos).filter((f) => f.includes('rojo-propio')), [], 'sin firma no hay constancia del rojo propio');
  });
  await t.test('el trámite, según el lugar único', (tt) => {
    const no = correrCasoDeQuien(tt, casoDeQuien('q05'), conQuien((p) => (p.contexto && p.contexto.perfilDijo ? { quien: 'dueno', regla: 'tramite', motivo: 'x', crudo: 'el lugar único dice que no (prueba)' } : real(p))));
    assert.strictEqual(no.respuesta.decision, 'ask', JSON.stringify(no.respuesta));
    assert.match(textoDe(no), /No salió como firma de trámite: el lugar único dice que no \(prueba\)/);
    // con el cuadro de la CI en contra, el lugar único manda igual
    const si = correrCasoDeQuien(tt, casoDeQuien('q10'), conQuien((p) => (p.contexto && p.contexto.perfilDijo ? { quien: 'tramite', regla: 'tramite', motivo: 'x', crudo: 'x', tramite: p.contexto.perfilDijo } : real(p))));
    assert.deepStrictEqual([si.respuesta.decision, si.respuesta.via], ['allow', 'automatica'], JSON.stringify(si.respuesta));
    // lo que dijo el perfil decide dónde se mira el árbol: sin él, otra herramienta arriba niega antes del trámite
    const sinPerfil = correrCasoDeQuien(tt, casoDeQuien('q16a'), conQuien((p) => (p.contexto && p.contexto.solo === 'tramite' && !p.contexto.perfilDijo ? { quien: 'dueno', regla: 'tramite', motivo: null, tramite: { ok: false, motivo: null } } : real(p))));
    assert.strictEqual(sinPerfil.respuesta.decision, 'deny', JSON.stringify(sinPerfil.respuesta));
  });
  await t.test('la delegación', (tt) => {
    const deleg = (r) => (p) => (p.contexto && p.contexto.solo === 'delegacion' ? r : real(p));
    const si = correrCasoDeQuien(tt, casoDeQuien('q40'), conQuien(deleg({ quien: 'coordinadora', regla: 'delegacion', motivo: 'x', crudo: 'x', delegacion: { ok: true, maquina: 'maquina-de-prueba' } })));
    assert.deepStrictEqual([si.respuesta.decision, si.respuesta.via], ['allow', 'delegacion'], JSON.stringify(si.respuesta));
    const caida = correrCasoDeQuien(tt, casoDeQuien('q40'), conQuien(deleg({ quien: 'dueno', regla: 'delegacion', motivo: 'x', crudo: 'x', fallo: new Error('caída de prueba') })));
    assert.strictEqual(caida.respuesta.decision, 'deny');
    assert.match(textoDe(caida), /no se pudo consultar la delegación del perfil \(caída de prueba\)/);
  });
  // cada caso que contesta una regla de quién firma: con las de forma y de sesión en «sigo» contesta ella, con la
  // respuesta de la tabla, y `decidir` devuelve lo que ella contesta
  const contestan = new Set();
  for (const caso of JSON.parse(fs.readFileSync(TABLA_QUIEN, 'utf8')).casos) {
    await t.test(`${caso.id} sola`, (tt) => {
      const llamadas = [];
      correrCasoDeQuien(tt, caso, { reglas: conEspia(llamadas) });
      const ultima = llamadas[llamadas.length - 1];
      if (!QUIEN[ultima]) return;
      contestan.add(ultima);
      // las de forma y de sesión en «sigo», salvo la que dice si la sesión corre de fondo, que no niega nunca
      const enSigoLasDeForma = Object.fromEntries(Object.keys(R.REGLAS).filter((n) => n !== 'sesionDeFondo').map((n) => [n, () => R.SIGO]));
      const otras = [];
      const sola = correrCasoDeQuien(tt, caso, { reglas: conEspia(otras, enSigoLasDeForma) });
      assert.deepStrictEqual(sola, caso.esperado, `${caso.id}: con las de forma en «sigo»`);
      assert.strictEqual(otras[otras.length - 1], ultima, `${caso.id}: contesta ${ultima} (${otras.join(' → ')})`);
      // `decidir` usa lo que contesta: una respuesta inyectada sale tal cual
      const marca = correrCasoDeQuien(tt, caso, { reglas: conEspia([], { [ultima]: () => R.niego('respuesta inyectada') }) });
      assert.match(textoDe(marca), /respuesta inyectada/, caso.id);
    });
  }
  // cada regla de quién firma tiene dónde se mira lo que contesta: una regla nueva tiene que decir dónde
  const enLaTabla = ['refirmaTrasTraerMain', 'rojoPropioDeLaCI', 'casaDeLaCuenta', 'firmaDeTramite', 'delegacionDelPerfil', 'negativaSinVentana', 'aprobacionDelPlan',
    'chequeoDelGuion', 'gastoDeLaAprobacion', 'registroDelPedido', 'respuestaFirmada', 'ventanaDelDueno'];
  // las que nunca contestan: suman lo que supieron, y la tabla ve su efecto en la respuesta de otra
  const sumanDatos = ['tramiteDelPerfil', 'tramiteSegunElLugarUnico', 'aprobacionGanaAlTramite', 'topeDelTramite', 'chequeoDelTramite', 'aprobacionDeLaPersona'];
  // las que contestan en la suite de su caso
  const enOtraSuite = { caminoCortoYaAbierto: 'adhoc-already-open.test.js', caminoCortoPorElModo: 'mode-click-opens-lane.test.js', desvioALaCoordinadora: 'delegation-routing.test.js',
    controlFueraDeLaPunta: 'owner-window.test.js', controlSinCuadro: 'range-list-under-load.test.js' };
  // las que se miran acá, solas
  const solas = ['soloClickParaOtra', 'cuadroIlegible', 'seguirEnAutonomo'];
  await t.test('dónde se mira cada una', () => {
    for (const n of enLaTabla) assert.ok(contestan.has(n), `${n}: ningún caso de la tabla la tiene como respuesta`);
    assert.deepStrictEqual([...enLaTabla, ...sumanDatos, ...Object.keys(enOtraSuite), ...solas].sort(), Object.keys(QUIEN).sort());
    // la suite nombrada existe: un nombre mal escrito no pasa
    for (const [n, suite] of Object.entries(enOtraSuite)) {
      const donde = [path.join(__dirname, suite), path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'tests', suite)].find((x) => fs.existsSync(x));
      assert.ok(donde, `${n}: no existe ${suite}`);
    }
  });
  await t.test('las que se miran solas', () => {
    // un cuadro de sólo click para otra sesión: con el catálogo de hoy lo niega antes «no se corre desde otra sesión»
    const base = { destino: 'ses-b', sesion: 'ses-a', soloClick: true, delegada: null, pendientes: ['plan-approval'] };
    const r = QUIEN.soloClickParaOtra({ ...base, sinDelegar: 'el tope (prueba)' });
    assert.strictEqual(r.que, 'niego');
    assert.match(r.texto, /se pide para otra sesión sólo por la delegación del perfil \(el tope \(prueba\)\): la aprueba la persona con un click/);
    assert.strictEqual(QUIEN.soloClickParaOtra({ ...base, delegada: { ok: true } }), R.SIGO);
    assert.strictEqual(QUIEN.soloClickParaOtra({ ...base, destino: 'ses-a' }), R.SIGO);
    // el cuadro que no se pudo armar niega con su motivo; si se armó, sigue con él
    assert.deepStrictEqual(QUIEN.cuadroIlegible({ vistaDeControl: { error: 'sin cuadro (prueba)' }, pendientes: ['control-change'] }), R.niego('sin cuadro (prueba)'));
    const vista = { texto: '¿sí?' };
    assert.deepStrictEqual(QUIEN.cuadroIlegible({ vistaDeControl: vista, pendientes: ['control-change'] }).datos, { vista });
  });
  await t.test('seguir en autónomo con el permiso del dueño', (tt) => {
    // el permiso que el dueño dio en su terminal: con él vigente no hay nada que firmar; sin él, o para otra sesión, sigue
    const casa = casaDeQuien(tt);
    const e = { clickDelDueno: true, pendientes: ['autonomy-resume'], destino: 'ses-a', sesion: 'ses-a', casa };
    assert.strictEqual(QUIEN.seguirEnAutonomo(e), R.SIGO, 'sin permiso');
    const AD = require('../../skills/tycon-pipeline/scripts/lib/autonomy-decision.js');
    // stable-data: la ventana lee el permiso contra el reloj de verdad, y el permiso vence por edad
    AD.escribirPermiso(ow.AYUDAS_DE_LAS_REGLAS.stateDir(casa), 'ses-a', { huella: 'huella-de-prueba', at: new Date().toISOString() });
    assert.strictEqual(QUIEN.seguirEnAutonomo(e), R.NO_HACE_FALTA, 'con el permiso vigente');
    assert.strictEqual(QUIEN.seguirEnAutonomo({ ...e, destino: 'ses-b' }), R.SIGO, 'para otra sesión');
    assert.strictEqual(QUIEN.seguirEnAutonomo({ ...e, pendientes: ['plan-approval'] }), R.SIGO, 'otra firma');
  });
});

// los nombres de las opciones de `decidir`, tal como están hoy
const DEL_PEDIDO = ['evento', 'escapes', 'ahora', 'casa', 'plataforma', 'sinAviso'];
const INYECTADOS = ['lanzarAviso', 'arbol', 'pid', 'delegacion', 'tramite', 'huellaDeLaMaquina', 'clasificar', 'comprobar', 'userInfo', 'aprobador', 'aprobaciones',
  'gitBash', 'lista', 'topes', 'env', 'reglas', 'antesDelCorte', 'quienFirma'];
const enDos = (o) => {
  const pedido = {};
  const inyectado = {};
  for (const [k, v] of Object.entries(o)) {
    assert.ok(DEL_PEDIDO.includes(k) || INYECTADOS.includes(k), `«${k}» no es de ninguno de los dos objetos`);
    (DEL_PEDIDO.includes(k) ? pedido : inyectado)[k] = v;
  }
  return { pedido, inyectado };
};

test('T17 Decidir_DosObjetos @story-10.35 @ac-17', async (t) => {
  assert.deepStrictEqual([...ow.NOMBRES_DEL_PEDIDO], DEL_PEDIDO);
  assert.deepStrictEqual([...ow.NOMBRES_INYECTADOS], INYECTADOS);
  assert.deepStrictEqual(DEL_PEDIDO.filter((n) => INYECTADOS.includes(n)), [], 'cada nombre en uno solo de los dos');
  for (const caso of JSON.parse(fs.readFileSync(TABLA_QUIEN, 'utf8')).casos) {
    await t.test(caso.id, (tt) => {
      assert.deepStrictEqual(correrCasoDeQuien(tt, caso, { llamar: (o) => ow.decidir(enDos(o)) }), caso.esperado, caso.id);
    });
  }
  // el período de aviso se llama a sí mismo: con los dos objetos termina y dice lo mismo que la forma suelta
  await t.test('el período de aviso', (tt) => {
    const caso = { id: 'aviso', pedido: { cmd: 'TYCON_STORY_REVIEW=0 TYCON_TEST_GATE=1 ls', escapes: ['escape:TYCON_STORY_REVIEW', 'escape:TYCON_TEST_GATE'] } };
    const antesDelCorte = (v) => v === 'TYCON_STORY_REVIEW';
    const suelta = correrCasoDeQuien(tt, caso, { extra: { antesDelCorte }, llamar: (o) => ow.decidir(o) });
    const dos = correrCasoDeQuien(tt, caso, { extra: { antesDelCorte }, llamar: (o) => ow.decidir(enDos(o)) });
    assert.deepStrictEqual(dos, suelta);
    assert.strictEqual(suelta.respuesta.decision, 'ask', JSON.stringify(suelta.respuesta));
    assert.ok(Object.keys(suelta.rastro.archivos).length, 'el aviso queda anotado');
  });
  // un nombre puesto en el objeto que no le toca va igual al suyo: la casa en `inyectado` sigue siendo la del pedido
  await t.test('un nombre en el otro objeto', (tt) => {
    const caso = casoDeQuien('q38');
    const cruzado = (o) => {
      const { pedido: { casa, ahora, ...pedido }, inyectado } = enDos(o);
      return ow.decidir({ pedido, inyectado: { ...inyectado, casa, ahora } });
    };
    assert.deepStrictEqual(correrCasoDeQuien(tt, caso, { llamar: cruzado }), caso.esperado);
  });
});

/** La tabla de quién firma con otro orden: rojo, nombrando las dos reglas cambiadas y los casos que cambian. */
async function laTablaConElOrden(t, orden, cambiadas) {
  const distintos = [];
  for (const caso of JSON.parse(fs.readFileSync(TABLA_QUIEN, 'utf8')).casos) {
    await t.test(caso.id, (tt) => {
      const visto = correrCasoDeQuien(tt, caso, { llamar: (o) => ow.decidirConOrden(orden, o) });
      if (JSON.stringify(visto) !== JSON.stringify(caso.esperado)) distintos.push(caso.id);
    });
  }
  if (distintos.length) throw new assert.AssertionError({ message: `con «${cambiadas[0]}» y «${cambiadas[1]}» cambiadas de lugar, cambian ${distintos.join(', ')}` });
}

test('T18 Decidir_OrdenDeLasReglas @story-10.35 @ac-18', async (t) => {
  const orden = ow.ORDEN_DE_LAS_REGLAS;
  // cada entrada es un paso o una regla que existe, y cada regla de los dos mapas está en el orden
  for (const x of orden) assert.ok(x.paso ? ow.PASOS[x.paso] : (R.REGLAS[x.regla] || QUIEN[x.regla]), JSON.stringify(x));
  const nombres = orden.filter((x) => x.regla).map((x) => x.regla);
  for (const n of [...Object.keys(R.REGLAS), ...Object.keys(QUIEN)]) assert.ok(nombres.includes(n), `${n}: no está en el orden`);
  assert.deepStrictEqual([...new Set(nombres.filter((n) => R.REGLAS[n]))], ORDEN, 'las de forma y de sesión, en el orden de hoy');
  assert.deepStrictEqual(nombres.filter((n) => QUIEN[n]), Object.keys(QUIEN), 'las de quién firma, en el orden del mapa');
  await t.test('el orden real', (tt) => laTablaConElOrden(tt, orden, ['-', '-']));
  for (const par of [['aprobacionGanaAlTramite', 'firmaDeTramite'], ['aprobacionDeLaPersona', 'negativaSinVentana']]) {
    await t.test(`${par[0]} y ${par[1]} cambiadas`, async (tt) => {
      const copia = [...orden];
      const [a, b] = par.map((n) => copia.findIndex((x) => x.regla === n));
      [copia[a], copia[b]] = [copia[b], copia[a]];
      await assert.rejects(laTablaConElOrden(tt, copia, par), new RegExp(`«${par[0]}» y «${par[1]}» cambiadas`));
    });
  }
  await t.test('todas las reglas en «sigo»', (tt) => {
    const todas = Object.fromEntries([...Object.keys(R.REGLAS), ...Object.keys(QUIEN)].map((n) => [n, () => R.SIGO]));
    const visto = correrCasoDeQuien(tt, casoDeQuien('q40'), { reglas: todas });
    assert.strictEqual(visto.respuesta.decision, 'deny');
    assert.ok(textoDe(visto).startsWith(ow.SIN_RESPUESTA), textoDe(visto));
  });
});

// La firma con un recorte de la salida atrás (un tubo a tail o head, `; echo $?`, `&& echo ok`, una redirección a
// /dev/null): la negativa empieza por el mismo comando sin el recorte, si sin él es la misma firma, sola. Con otra cosa
// atrás o adelante, la negativa de siempre. El comando entra sólo al texto: con o sin él, la misma decisión y las mismas
// firmas.
// 🔴 Falla con: ofrecer un comando que no es el que pidió la sesión menos el recorte (otro texto, otra firma), o que el
//    comando cambie lo que se decide.
const OFRECE = [' 2>&1 | tail -5', ' | tail -n 20', ' | tail -n20', ' | head -3', '; echo $?', '; echo "$?"', ' 2>&1; echo "exit=$?"', ' > /dev/null', ' 1>/dev/null', ' 2>/dev/null', ' &>/dev/null', ' 2>&1', ' && echo ok', ' 2>&1 | tail -5; echo $?', ' | grep x', ' 2>&1 | grep -v hermanos | tail -30'];
const NO_OFRECE = [' | grep "a|b"', ' | grep x > y.txt', ' | tee x.log', ' > x.txt', ' | tail -5 | sh', ' || true', ' --terminal 2>&1 | tail -5', ' "$(cat x)" | tail -5', ' \\ | tail -5', ' | tail -5; ls'];
const ADELANTE = ['cd /r && ', 'X=1 '];
// cada separador delante de un recorte: sólo un tubo y los finales de la lista dan el comando limpio
const SEPARADORES = [
  ['|', ' | tail -5', true], ['||', ' || tail -5', false], ['|&', ' |& tail -5', false], [';', '; echo $?', true],
  [';;', ' ;; echo $?', false], ['&&', ' && echo ok', true], ['&', ' & echo ok', false], ['salto de renglón', '\n| tail -5', false],
];
const LARGO = `node ${MARKER} complete-step approve-plan --approved '${'x'.repeat(950)}'`;
const CONTROL = `bash ${RAIZ_EN_LA_CONSOLA}/scripts/ci/run-base-controls.sh approve --root /r --base main --range main...HEAD --out .github/control-changes/ --expect ${'a'.repeat(64)}`;
const SIN_EL_COMANDO = { firmaEnSuFormaExacta: (ctx) => R.REGLAS.firmaEnSuFormaExacta({ ...ctx, comando: undefined }) };
const conComando = (command, o = {}) => ({ ...o, evento: { tool_input: { command } } });

test('T19 FirmaConRecorte_EmpiezaPorElComandoLimpio', async (t) => {
  for (const s of OFRECE) {
    await t.test(`lo ofrece: «${s.trim()}»`, (tt) => {
      const r = pedir(casaNueva(tt), conComando(CMD + s));
      assert.strictEqual(r.decision, 'deny', r.texto);
      assert.ok(r.texto.startsWith(`${CMD}\n↑ corré ése, solo y tal cual, sin «${s.trim()}» atrás: la firma va en su forma exacta, sola`), r.texto);
      assert.ok(r.texto.length < CMD.length + 600, `largo ${r.texto.length}`);
    });
  }
  await t.test('en Windows, igual', (tt) => {
    const r = pedir(casaNueva(tt), conComando(`${CMD} 2>&1 | tail -5`, { plataforma: 'win32' }));
    assert.strictEqual(r.decision, 'deny', r.texto);
    assert.ok(r.texto.startsWith(`${CMD}\n↑ corré ése`), r.texto);
  });
  const deSiempre = (tt, cmd) => {
    const r = pedir(casaNueva(tt), conComando(cmd));
    assert.strictEqual(r.decision, 'deny', r.texto);
    assert.ok(r.texto.startsWith('la firma va en su forma exacta, sola'), r.texto);
  };
  for (const s of NO_OFRECE) await t.test(`no lo ofrece: «${s.trim()}»`, (tt) => deSiempre(tt, CMD + s));
  for (const a of ADELANTE) await t.test(`no lo ofrece: «${a.trim()}» adelante`, (tt) => deSiempre(tt, a + CMD + ' 2>&1 | tail -5'));
  await t.test('no lo ofrece: otra firma después', (tt) => deSiempre(tt, `${CMD}; node ${MARKER} waive-critical C1 | tail -5`));
  await t.test('no lo ofrece: la constancia de un cambio de control', (tt) => deSiempre(tt, `${CONTROL} 2>&1 | tail -5`));
});

// El comando que se ofrece es siempre un comienzo exacto de lo que mandó la sesión: no agrega nada que no esté ya en el
// comando, que la negativa de hoy también muestra entero.
// 🔴 Falla con: un comando ofrecido rearmado (otras comillas, otro orden, una ruta resuelta) o con algo agregado.
test('T20 FirmaConRecorte_ElComandoOfrecidoEsUnComienzoExacto', async (t) => {
  const formas = [CMD, `node ${MARKER} complete-step approve-plan --approved 'con  dos espacios'`, `node   ${MARKER} waive-critical C1 --reason "x"`];
  for (const cmd of formas) {
    for (const s of OFRECE) {
      await t.test(`${cmd.slice(-20)} ${s.trim()}`, (tt) => {
        const enviado = cmd + s;
        const r = pedir(casaNueva(tt), conComando(enviado));
        const ofrecido = r.texto.split('\n↑ corré ése')[0];
        assert.ok(r.texto.includes('\n↑ corré ése'), r.texto);
        assert.ok(enviado.startsWith(ofrecido), `«${ofrecido}» no es un comienzo de «${enviado}»`);
        assert.strictEqual(ofrecido, cmd);
      });
    }
  }
});

test('T21 FirmaConRecorte_ElComandoNoCambiaLoQueSeDecide', async (t) => {
  const todos = [...OFRECE.map((s) => CMD + s), ...NO_OFRECE.map((s) => CMD + s), ...ADELANTE.map((a) => a + CMD), ...SEPARADORES.map(([, s]) => CMD + s), CMD, `${CONTROL} | tail -5`, `${LARGO} | tail -5`];
  for (const cmd of todos) {
    for (const plataforma of ['darwin', 'win32']) {
      await t.test(`${plataforma}: ${cmd.slice(-28)}`, (tt) => {
        const con = pedir(casaNueva(tt), conComando(cmd, { plataforma }));
        const sin = pedir(casaNueva(tt), conComando(cmd, { plataforma }), SIN_EL_COMANDO);
        assert.deepStrictEqual([sin.decision, sin.firmas], [con.decision, con.firmas]);
        if (!con.texto.startsWith(CMD) && !con.texto.startsWith('corré el mismo comando')) assert.strictEqual(sin.texto, con.texto);
      });
    }
  }
});

// Con `||`, `|&`, `;;`, `&` o un salto de renglón delante del recorte, sacarlo no deja el comando: queda la negativa de siempre.
// 🔴 Falla con: un comando ofrecido que termina en un separador colgado (`CMD |`, `CMD ;`).
test('T22 FirmaConRecorte_SoloUnTuboOLosFinalesDeLaListaDanElComandoLimpio', async (t) => {
  for (const [sep, s, ofrece] of SEPARADORES) {
    await t.test(`«${sep}»`, (tt) => {
      const r = pedir(casaNueva(tt), conComando(CMD + s));
      assert.strictEqual(r.decision, 'deny', r.texto);
      if (ofrece) assert.ok(r.texto.startsWith(`${CMD}\n↑ corré ése`), r.texto);
      else assert.ok(r.texto.startsWith('la firma va en su forma exacta, sola'), r.texto);
    });
  }
});

// Una firma de más de 900 letras con un recorte: la negativa dice qué sacar y no repite el comando, que ya muestra entero.
// 🔴 Falla con: el comando largo escrito dos veces, o la negativa de siempre sin decir qué sacar.
test('T23 FirmaLargaConRecorte_DiceQueSacarSinRepetirElComando', (t) => {
  const r = pedir(casaNueva(t), conComando(`${LARGO} 2>&1 | tail -5`));
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.ok(r.texto.startsWith('corré el mismo comando, solo, sin «2>&1 | tail -5» atrás: la firma va en su forma exacta, sola'), r.texto);
  assert.ok(!r.texto.includes('x'.repeat(950)), 'repite el comando largo');
});

// Los recortes se buscan sólo en el final del comando: con muchos espacios seguidos, buscarlos en todo el texto tardaba segundos.
// 🔴 Falla con: una búsqueda de los recortes en el comando entero (60.000 espacios tardaban unos 12 s).
test('T24 FirmaConMuchosEspacios_LaNegativaNoTarda', async (t) => {
  const espacios = ' '.repeat(60000);
  for (const cmd of [CMD + espacios + '|| true', CMD + espacios + '| tail -5', `${CMD} 2>&1${espacios};${espacios}echo $?`]) {
    await t.test(`${cmd.length} letras`, (tt) => {
      const casa = casaNueva(tt);
      let r;
      const ms = require('./lib/time-budget.js').tiempoDeProcesador(() => { r = pedir(casa, conComando(cmd)); });
      assert.strictEqual(r.decision, 'deny', r.texto);
      assert.ok(ms < 1500, `tardó ${ms} ms de procesador`);
    });
  }
});
