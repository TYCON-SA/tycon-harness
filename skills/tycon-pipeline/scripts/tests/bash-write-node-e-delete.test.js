'use strict';
/**
 * bash-write-node-e-delete.test.js — el freno de «borrado del estado del pipeline» y el texto de un `node -e`.
 *
 * QUÉ CUIDA: un `node -e '…'` que sólo escribía una fila de una guía, cuyo texto decía «`rm -rf /` y variantes», salía
 * frenado como «BORRADO DEL ESTADO DEL PIPELINE»: el lector de borrados leía el programa de node como comandos del
 * shell, veía un `rm -rf /` entre comillas invertidas y la raíz contiene la carpeta del estado (T-1098).
 * El programa de un `node -e` que no puede correr otro proceso, en un comando donde nada corre lo que imprime, ya no se
 * lee como comandos. Lo que borra de verdad sigue frenado: un `rm -rf` del estado o de la raíz, un programa que lanza
 * el borrado con `child_process`, uno que borra el estado con `fs` nombrándolo, y un programa cuya salida va a un shell.
 *
 * Los comandos que se juzgan van en este archivo, no en la línea de un comando: el freno de esta máquina los frenaría.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-write-node-e-delete.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));
const { conCarpetaPersonal } = require('./lib/fake-home.js');

const SID = 'sesion-node-e-borrado';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_STORY_SKILL_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
const BORRADO = 'BORRADO DEL ESTADO DEL PIPELINE';

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const raices = [];
test.after(() => { for (const r of raices) fs.rmSync(r, { recursive: true, force: true }); });

/**
 * Una ruta de Windows en la forma que la lee la consola: bash toma cada `\` sin comillas como un escape (`C:\Users\x`
 * le llega como `C:Usersx`), y un agente en Windows la escribe con `/`. En Mac y Linux queda igual (T-1110).
 */
const conBarras = (p) => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);

/**
 * Un estado con su carpeta de marcadores y un marcador, y una carpeta de trabajo con una guía; sin ejecución abierta.
 * La casa de la prueba es la carpeta temporal: el freno busca las ejecuciones abiertas en el registro de la casa, y en
 * una máquina con una ejecución abierta de verdad un `rm -rf /` frenaba por ella, con otro cartel (T-1110).
 */
function carpeta() {
  const raiz = conBarras(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'node-e-borrado-'))));
  raices.push(raiz);
  const estado = `${raiz}/estado`;
  const lab = `${raiz}/lab`;
  const casa = `${raiz}/casa`;
  for (const d of [`${estado}/active`, `${lab}/guides`, casa]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(`${estado}/active/${SID}.json`, '{}\n');
  fs.writeFileSync(`${lab}/guides/safety-guard.md`, '| **FS-C2** | `rm -rf /` y variantes | Borra el filesystem entero |\n');
  // la raíz que contiene el estado: `/` en Mac y Linux; en Windows, la de su unidad (`C:/`). En Git Bash `/` es la
  // carpeta donde está instalado Git, no la raíz de una unidad, y borrarla no toca el estado (T-1110)
  const raizDelDisco = process.platform === 'win32' ? `${raiz.slice(0, 2)}/` : '/';
  return { estado, lab, casa, raizDelDisco };
}

function juzgar(c, command) {
  return conCarpetaPersonal(c.casa, () => conEnv(ENV, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd: c.lab, tool_input: { command } }, { stateDir: c.estado })));
}

const frenaComoBorrado = (r) => Boolean(r && r.block && r.block.includes(BORRADO));

// ── el falso positivo ────────────────────────────────────────────────────────────────────────────────────────────────

test('NodeE_TextoConRmRfRaiz_EscribeUnaGuia_NoEsBorradoDelEstado — el comando de T-1098', () => {
  const c = carpeta();
  const cmd = `cd ${c.lab} && node -e '
const fs=require("fs");
const es="guides/safety-guard.md";
let a=fs.readFileSync(es,"utf8");
const oa="| **FS-C2** | \`rm -rf /\` y variantes | Borra el filesystem entero |";
const na="| **FS-C2** | \`rm -rf /\` y variantes, también \`Remove-Item\` sobre la raíz | Borra el filesystem entero |";
if(!a.includes(oa)) throw new Error("no encontré la fila");
fs.writeFileSync(es,a.replace(oa,na)); console.log("ok");'`;
  const r = juzgar(c, cmd);
  assert.ok(!frenaComoBorrado(r), `el programa sólo escribe una guía: ${r && r.block}`);
});

test('NodeE_TextoConRmRfRaiz_SoloImprime_NoEsBorradoDelEstado — también con un cat que sólo lee detrás', () => {
  const c = carpeta();
  for (const cmd of [
    `node -e 'const s="\`rm -rf /\` y variantes"; console.log(s)'`,
    `node -e 'console.log("rm -rf / borra todo")' && cat ${c.lab}/guides/safety-guard.md`,
  ]) {
    const r = juzgar(c, cmd);
    assert.ok(!frenaComoBorrado(r), `${cmd}: ${r && r.block}`);
  }
});

// ── lo que borra de verdad sigue frenado ─────────────────────────────────────────────────────────────────────────────

test('RmRf_EstadoORaiz_SigueFrenado', () => {
  const c = carpeta();
  for (const cmd of [`rm -rf ${c.estado}/active`, `rm -rf ${c.estado}`, `rm -rf ${c.raizDelDisco}`]) {
    assert.ok(frenaComoBorrado(juzgar(c, cmd)), `${cmd} borra el estado`);
  }
});

test('NodeE_QueLlegaAUnProceso_SigueFrenado — child_process con el borrado del estado o de la raíz', () => {
  const c = carpeta();
  for (const cmd of [
    `node -e 'require("child_process").execSync("rm -rf ${c.estado}/active")'`,
    `node -e 'require("child_process").execSync("rm -rf ${c.raizDelDisco}")'`,
    `node -e 'const { execSync } = require("child_process"); execSync("rm -rf ${c.raizDelDisco}")'`,
  ]) {
    assert.ok(frenaComoBorrado(juzgar(c, cmd)), `${cmd} corre el borrado`);
  }
});

test('NodeE_BorraElEstadoConFs_SigueFrenado — el programa nombra la carpeta de los marcadores', () => {
  const c = carpeta();
  const cmd = `node -e 'require("fs").rmSync("${c.estado}/active", { recursive: true, force: true })'`;
  assert.ok(frenaComoBorrado(juzgar(c, cmd)), 'rmSync sobre los marcadores');
});

test('NodeE_RequireConEscape_SigueFrenado — `\\u0072equire` no es un programa sin procesos (revisión de Fable)', () => {
  const c = carpeta();
  const cmd = `node -e '\\u0072equire("child_"+"process").execSync("rm -rf ${path.dirname(c.estado)}")'`;
  assert.ok(frenaComoBorrado(juzgar(c, cmd)), 'el escape esconde el require de child_process');
});

test('ProgramaRepetidoEnOtroTramo_SigueFrenado — se saltea sólo en el tramo de node, no donde lo evalúa un `[` (revisión de Fable)', () => {
  const c = carpeta();
  const prog = `a[$(rm -rf ${path.dirname(c.estado)})]`;
  for (const cmd of [`node -e '${prog}' ; [ '${prog}' -eq 1 ]`, `node -e '${prog}' ; test -v '${prog}'`]) {
    assert.ok(frenaComoBorrado(juzgar(c, cmd)), `${cmd}: el [ evalúa el subíndice`);
  }
});

test('NodeE_SalidaAUnShell_OBorradoDetras_SigueFrenado', () => {
  const c = carpeta();
  for (const cmd of [
    `node -e 'console.log("rm -rf ${c.raizDelDisco}")' | bash`,
    `node -e 'console.log("x")'; rm -rf ${c.raizDelDisco}`,
  ]) {
    assert.ok(frenaComoBorrado(juzgar(c, cmd)), `${cmd} borra`);
  }
});
