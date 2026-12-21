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

const RAIZ = path.join(__dirname, '..', '..');
const MARKER = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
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
  const viejaMac = (casa, guardia) => '^(?:/[\\w.+-]+)*/(?<consola>zsh|bash) -c (?:source ' + escRe(casa)
    + '/\\.claude/shell-snapshots/snapshot-(?:zsh|bash)-[\\w.-]+\\.sh 2>/dev/null \\|\\| true && '
    + '(?:(?:\\\\builtin )?setopt(?: [A-Z_]+)+ 2>/dev/null \\|\\| true && )?'
    + '(?:(?:\\\\builtin )?shopt -u extglob 2>/dev/null \\|\\| true && )?'
    + '|-l (?:\\\\builtin )?(?<propio>setopt(?: [A-Z_]+)+|shopt -u extglob) 2>/dev/null \\|\\| true && )'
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
  assert.strictEqual(R.expresionDe('mac', { casa, guardia }).source, new RegExp(viejaMac(casa, guardia)).source);
  assert.strictEqual(R.expresionDe('mac', { casa, guardia: null }).source, new RegExp(viejaMac(casa, null)).source);
  for (const c of ['C:\\Users\\dev', 'D:\\Usuarios\\otra.persona']) assert.strictEqual(R.expresionDe('windows', { casa: c }).source, new RegExp(viejaWin(c)).source, c);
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
 * El caso corrido con todas las reglas reales, o con `reemplazos` por nombre: la respuesta entera, con los textos que
 * varían escritos fijos, las reglas llamadas en orden y la casa de prueba.
 */
function correrCaso(t, caso, reemplazos = {}, llamadas = []) {
  const casa = casaNueva(t);
  const conRaiz = (s) => String(s).split('<raiz>').join(RAIZ).split('<casa>').join(casa);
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
    for (const de of [fs.realpathSync(casa), casa]) x = x.split(de).join('<casa>');
    for (const de of [fs.realpathSync(RAIZ), RAIZ]) x = x.split(de).join('<raiz>');
    return x;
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
  // escape que va siempre a la terminal junto al guion, que con todas las reglas reales se niega antes por ir juntos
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
      const caso = { id: regla, regla, preparar: prep || {}, pedido: { cmd, escapes: ['escape:TYCON_SAFETY_OFF'] } };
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
  for (const caso of JSON.parse(fs.readFileSync(TABLA, 'utf8')).casos) {
    if (caso.soloPosix && process.platform === 'win32') continue;
    await t.test(caso.id, (tt) => { correrCaso(tt, caso, espia); });
  }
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
    else if (!sinNegar.has(nombre)) assert.ok(rs.some((r) => r.que !== 'sigo'), `${nombre}: ningún caso la disparó`);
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

/** Todos los archivos de la casa, con su contenido. */
function fotoDe(casa) {
  const out = {};
  const recorrer = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) recorrer(f);
      else if (e.isFile()) out[path.relative(casa, f)] = fs.readFileSync(f, 'utf8');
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
  const conRaiz = (s) => String(s).split('<raiz>').join(RAIZ).split('<casa>').join(casa);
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

/** El caso de quién firma corrido: la respuesta entera y el rastro, con los textos que varían escritos fijos. */
function correrCasoDeQuien(t, caso, { reglas = null, llamar = (o) => ow.decidir(o) } = {}) {
  const casa = casaDeQuien(t, caso.preparar);
  const rastro = [];
  const antes = fotoDe(casa);
  const r = llamar(opcionesDeQuien(casa, caso, rastro, reglas));
  const despues = fotoDe(casa);
  const fijo = (s) => {
    let x = String(s);
    if (r.id) x = x.split(r.id).join('<renglon>');
    x = x.replace(/código [0-9a-f]{8}\b/g, 'código <codigo>');
    // quién firmó y en qué máquina: los de la máquina que corre la prueba
    x = x.replace(/"signer":"[^"]*"/g, '"signer":"<usuario>"').replace(/"machine":"[^"]*"/g, '"machine":"<maquina>"');
    for (const de of [casa]) x = x.split(de).join('<casa>');
    for (const de of [fs.realpathSync(RAIZ), RAIZ]) x = x.split(de).join('<raiz>');
    return x;
  };
  const respuesta = {};
  for (const k of ['decision', 'via', 'firmas', 'texto', 'relevo']) if (r[k] !== undefined) respuesta[k] = typeof r[k] === 'string' ? fijo(r[k]) : r[k];
  const archivos = {};
  for (const [f, c] of Object.entries(despues)) if (antes[f] !== c) archivos[fijo(f)] = fijo(c);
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
