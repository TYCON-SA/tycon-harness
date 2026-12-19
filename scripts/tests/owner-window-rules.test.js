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
  { pid: 60, ppid: 50, inicio: INICIO, ejecutable: 'claude bg-pty-host', comando: 'claude bg-pty-host --bg-pty-host /tmp/x.pty.sock 200 50 -- /u/claude' },
  { pid: 100, ppid: 60, inicio: INICIO, ejecutable: 'claude bg-spare', comando: 'claude bg-spare --bg-spare /tmp/x.claim.sock' },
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
    assert.deepStrictEqual(llamadas, ['herramientaQueNoEsConsola', 'codexSinVentana', 'powerShellSinComando', 'arbolIlegible',
      'sinLaHerramienta', 'consolaDeOtraFormaCerca', 'sesionDeFondo', 'otraHerramientaArriba']);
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

/** Lo que el caso necesita en la casa de prueba; devuelve los textos que varían de una corrida a otra, para escribirlos fijos. */
function preparar(t, casa, p = {}, pedido) {
  const variables = [];
  if (p.lectorQueSeCae) {
    const antes = markerCommand.llamadas;
    markerCommand.llamadas = () => { throw new Error('el lector del comando se cayó (prueba)'); };
    t.after(() => { markerCommand.llamadas = antes; });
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
  return variables;
}

/** El caso corrido con todas las reglas reales: la respuesta entera, con los textos que varían escritos fijos. */
function correrCaso(t, caso) {
  const casa = casaNueva(t);
  const conRaiz = (s) => String(s).split('<raiz>').join(RAIZ).split('<casa>').join(casa);
  const pedido = { ...caso.pedido, cmd: conRaiz(caso.pedido.cmd) };
  const ev = { tool_input: { command: pedido.cmd } };
  for (const [k, v] of Object.entries(pedido.evento || {})) ev[k] = typeof v === 'string' ? conRaiz(v) : v;
  const variables = preparar(t, casa, caso.preparar, pedido);
  const llamadas = [];
  const r = pedir(casa, { evento: ev, escapes: pedido.escapes, plataforma: pedido.plataforma, lista: sinPerfil(casa) }, {}, llamadas);
  const fijo = (s) => {
    let x = String(s);
    for (const [de, a] of variables) x = x.split(de).join(a);
    for (const de of [fs.realpathSync(casa), casa]) x = x.split(de).join('<casa>');
    for (const de of [fs.realpathSync(RAIZ), RAIZ]) x = x.split(de).join('<raiz>');
    return x;
  };
  const respuesta = { decision: r.decision, firmas: r.firmas };
  if (r.texto !== undefined) respuesta.texto = fijo(r.texto);
  return { respuesta, llamadas };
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
