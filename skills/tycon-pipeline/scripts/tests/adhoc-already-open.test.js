#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * adhoc-already-open.test.js — el pedido repetido de un camino corto ya abierto y el cupo de lo delegado (T-1799).
 *
 *   T1 el mismo pedido sobre el camino corto abierto y firmado no pide otra firma: dice «ya está abierto» y no reescribe
 *      el carril. Con otra lista, otro motivo u otro cupo, sigue la firma de siempre
 *   T2 el freno deja pasar sin firma el pedido igual al abierto, también el que pasó el tope; uno distinto lo sigue
 *      frenando
 *   T3 por delegación, el guion niega por sí solo una lista con más archivos de implementación que el tope delegado
 *   T4 al abrir, el aviso del cupo dice cuántos de implementación nombra la lista: pruebas, datos y guías no cuentan
 *   T5 el que pasó el tope, repetido igual sin el cupo escrito, lo reconoce el guion como lo reconoce el freno
 *   T6 la raíz de los repos de la máquina no entra en la prueba: con un repo «docs» y uno «skills» en ella, el pedido
 *      igual abre y se reconoce (T-1867)
 *
 * stable-data: crea repos de git en carpetas temporales con commits propios; nunca toca el repo real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-already-open.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

process.env.TYCON_PACKS_DEFAULT = 'all';
require('./lib/core-signals-pack.js').instalar();
const SCRIPTS = path.join(__dirname, '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const { shellPath } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'shell-path.js'));
const { conVentana } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'window-passed.js'));
const ow = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'owner-window.js'));
const LISTA = require(path.join(SCRIPTS, 'lib', 'adhoc-list.js'));
const { sinLaMaquina } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));

const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tmp = (prefijo) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefijo)));

/** Un repo con su origen local (para traer `main` sin red), en una carpeta con el nombre `nombre`. */
function repoConOrigen(raiz, nombre) {
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const dir = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  git(dir, 'remote', 'add', 'origin', origen);
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  git(dir, 'add', '.');
  git(dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  return dir;
}

const MOTIVO = 'arreglo del combo de clientes';
/**
 * `marker.js adhoc set` con el pedido; `ventana`: lo aprueba una persona; `delegadaPor`: lo firma la coordinadora.
 * La raíz de los repos es una carpeta vacía de la casa de prueba: las listas nombran carpetas que el repo no tiene
 * («docs/», «skills/»), y el guion busca un repo con ese nombre bajo la raíz de la máquina (T-1519). Sin fijarla, desde
 * la copia temporal del empuje la raíz es la carpeta temporal compartida, y un repo «docs» que deja ahí otra prueba
 * rechazaba el pedido de a ratos (T-1867).
 */
function pedir(home, sid, cwd, pedido, { ventana = false, delegadaPor = null, entorno = process.env } = {}) {
  const repos = path.join(home, 'raiz-de-repos');
  fs.mkdirSync(repos, { recursive: true });
  const env = { ...sinLaMaquina(entorno, home), TYCON_REPOS_ROOT: repos, CLAUDE_CODE_SESSION_ID: sid };
  delete env.NODE_OPTIONS;
  const conFirma = ventana || delegadaPor ? conVentana(env, delegadaPor ? { delegadaPor } : {}) : env;
  return spawnSync(process.execPath, [MARKER, 'adhoc', 'set', JSON.stringify(pedido)], { cwd, encoding: 'utf8', env: conFirma });
}
const estadoDe = (home) => path.join(home, '.claude', '.tycon-pipeline');
const carrilDe = (home, sid) => { try { return JSON.parse(fs.readFileSync(path.join(estadoDe(home), 'adhoc', `${sid}.json`), 'utf8')); } catch (_) { return null; } };
const firmasDe = (home) => { try { return fs.readFileSync(path.join(estadoDe(home), 'gates.log'), 'utf8').split('\n').filter(Boolean).map(JSON.parse).filter((g) => /^adhoc-lane/.test(g.name)); } catch (_) { return []; } };

const LISTA_UNO = ['skills/a/combo/b.js', 'skills/a/combo/b.test.js', 'docs/combo.md'];

test('T1 PedidoIgualAlAbierto_NoPideOtraFirma_NiReescribe (T-1799)', () => {
  const repo = repoConOrigen(tmp('t1799-1-'), 'producto');
  const home = tmp('home-');
  const pedido = { reason: MOTIVO, datos: 'sin-cambio', allowedFiles: LISTA_UNO };
  const abierto = pedir(home, 'ses', repo, pedido, { ventana: true });
  assert.equal(abierto.status, 0, abierto.stderr);
  const antes = carrilDe(home, 'ses');
  const firmas = firmasDe(home).length;
  // repetido sin ninguna aprobación (lo que hizo la sesión del #3051 después de la firma de la coordinadora)
  const otraVez = pedir(home, 'ses', repo, { ...pedido, allowedFiles: [...LISTA_UNO].reverse() });
  assert.equal(otraVez.status, 0, otraVez.stderr);
  assert.match(otraVez.stderr, /ya está abierto/);
  assert.deepStrictEqual(carrilDe(home, 'ses'), antes, 'el carril no se reescribe');
  assert.equal(firmasDe(home).length, firmas, 'no anota otra firma');
  // con el cupo que ya tiene, igual
  assert.equal(pedir(home, 'ses', repo, { ...pedido, maxFiles: antes.maxFiles }).status, 0);
  // otra lista, otro motivo, otro cupo o la respuesta de los datos cambiada siguen pidiendo la firma
  for (const distinto of [{ allowedFiles: [...LISTA_UNO, 'skills/a/combo/c.js'] }, { allowedFiles: LISTA_UNO.slice(0, 2) },
    { reason: `${MOTIVO} y del listado` }, { maxFiles: antes.maxFiles - 1 }]) {
    const r = pedir(home, 'ses', repo, { ...pedido, ...distinto });
    assert.notEqual(r.status, 0, JSON.stringify(distinto));
    assert.doesNotMatch(r.stderr, /ya está abierto/, JSON.stringify(distinto));
  }
  // un carril sin su firma vigente no cuenta como abierto
  fs.writeFileSync(path.join(estadoDe(home), 'gates.log'), '');
  const sinFirma = pedir(home, 'ses', repo, pedido);
  assert.notEqual(sinFirma.status, 0, sinFirma.stderr);
});

test('T1b pedidoYaAbierto: la regla, sin disco (T-1799)', () => {
  const a = (r) => path.join('/r', r);
  const actual = { reason: MOTIVO, maxFiles: 5, datos: 'sin-cambio', via: 'delegacion', allowedFiles: [a('x.js'), a('y.test.js')] };
  const pide = (o = {}) => LISTA.pedidoYaAbierto({ actual, nueva: [a('y.test.js'), a('x.js')], reason: MOTIVO, firmaVigente: true, ...o });
  assert.equal(pide(), true);
  assert.equal(pide({ datos: 'sin-cambio', maxFiles: 5 }), true);
  assert.equal(pide({ firmaVigente: false }), false);
  assert.equal(pide({ maxFiles: 8 }), false);
  assert.equal(pide({ datos: 'cambian' }), false);
  assert.equal(pide({ maqueta: { file: 'm.png' } }), false);
  assert.equal(pide({ ciRojo: 3051 }), false);
  assert.equal(pide({ nueva: [a('x.js')] }), false);
  assert.equal(pide({ actual: { ...actual, via: 'avisado' } }), false, 'lo abierto sin firma no cuenta');
  assert.equal(pide({ actual: { ...actual, ciRojo: { pedido: 1 } } }), false);
  assert.equal(pide({ actual: null }), false);
});

test('T2 Freno_PedidoIgualAlAbierto_PasaSinFirma (T-1799)', () => {
  const repo = repoConOrigen(tmp('t1799-2-'), 'producto');
  const home = tmp('home-');
  const pedido = { reason: MOTIVO, datos: 'sin-cambio', allowedFiles: LISTA_UNO };
  assert.equal(pedir(home, 'ses', repo, pedido, { ventana: true }).status, 0);
  const comando = (p) => `node ${shellPath(MARKER)} adhoc set '${JSON.stringify(p)}'`;
  const decidir = (p) => ow.decidir({ evento: { session_id: 'ses', tool_use_id: 'toolu_1', hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: repo, tool_input: { command: comando(p) } },
    escapes: [], casa: home, arbol: [], plataforma: 'darwin', pid: 201, aprobador: () => ({ label: 'Lo aprobás vos' }), topes: { delegado: 5, maximo: 8 } });
  const igual = decidir(pedido);
  assert.equal(igual.decision, 'none', JSON.stringify(igual));
  // el helper dice lo mismo que el guion
  assert.equal(ow.adhocYaAbierto({ palabras: [MARKER, 'adhoc', 'set', JSON.stringify(pedido)], destino: 'ses', casa: home, cwd: repo, sesion: 'ses' }), true);
  const otro = decidir({ ...pedido, allowedFiles: [...LISTA_UNO, 'skills/a/combo/c.js'] });
  assert.notEqual(otro.decision, 'none', JSON.stringify(otro));
  // el que pasó el tope (otra firma, la del click de la persona), repetido igual, tampoco pide otro click
  const carril = carrilDe(home, 'ses');
  fs.writeFileSync(path.join(estadoDe(home), 'adhoc', 'ses.json'), JSON.stringify({ ...carril, maxFiles: 9, sobreCupo: true, cupoPedido: 9, eligio: 'persona' }));
  const sobreCupo = decidir({ ...pedido, maxFiles: 9 });
  assert.equal(sobreCupo.decision, 'none', JSON.stringify(sobreCupo));
  assert.notEqual(decidir({ ...pedido, maxFiles: 10 }).decision, 'none');
});

test('T3 Delegado_MasImplementacionQueElTope_LoNiegaElGuion (T-1799)', () => {
  const repo = repoConOrigen(tmp('t1799-3-'), 'tycon-harness');
  const home = tmp('home-');
  const impl = Array.from({ length: 6 }, (_, i) => `skills/a/combo/m${i}.js`);
  const r = pedir(home, 'del', repo, { reason: MOTIVO, datos: 'sin-cambio', allowedFiles: impl }, { delegadaPor: 'coord' });
  assert.notEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /6 archivos de implementación/, r.stderr);
  assert.match(r.stderr, /hasta 5/, r.stderr);
  // antes del aviso a la persona y sin escribir el carril
  assert.doesNotMatch(r.stderr, /sin aviso a la persona/);
  assert.equal(carrilDe(home, 'del'), null);
});

test('T4 AlAbrir_ElCupoDiceCuantosDeImplementacionNombraLaLista (T-1799)', () => {
  const repo = repoConOrigen(tmp('t1799-4-'), 'producto');
  const home = tmp('home-');
  const lista = ['skills/a/combo/b.js', 'skills/a/combo/b.test.js', 'skills/a/combo/c.test.js', 'docs/combo.md', 'docs/otro.md'];
  const r = pedir(home, 'ses', repo, { reason: MOTIVO, datos: 'sin-cambio', maxFiles: 3, allowedFiles: lista }, { ventana: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /cupo de 3 archivos de implementación: la lista nombra 1 de implementación de sus 5 archivos/, r.stderr);
});

test('T5 SobreCupo_RepetidoSinElCupo_ElGuionLoVeIgualQueElFreno (T-1799)', () => {
  const repo = repoConOrigen(tmp('t1799-5-'), 'producto');
  const home = tmp('home-');
  assert.equal(pedir(home, 'ses', repo, { reason: MOTIVO, datos: 'sin-cambio', allowedFiles: LISTA_UNO }, { ventana: true }).status, 0);
  // el carril que pasó el tope con el click de la persona: 9 de implementación y cupo 10 (la firma, la del carril abierto)
  const nueve = Array.from({ length: 9 }, (_, i) => `skills/a/combo/m${i}.js`);
  const carril = carrilDe(home, 'ses');
  fs.writeFileSync(path.join(estadoDe(home), 'adhoc', 'ses.json'), JSON.stringify({ ...carril, allowedFiles: nueve.map((f) => path.join(repo, f)), maxFiles: 10, sobreCupo: true, cupoPedido: 10, eligio: 'persona' }));
  const pedido = { reason: MOTIVO, datos: 'sin-cambio', allowedFiles: nueve };
  const palabras = [MARKER, 'adhoc', 'set', JSON.stringify(pedido)];
  assert.equal(ow.adhocYaAbierto({ palabras, destino: 'ses', casa: home, cwd: repo, sesion: 'ses' }), true);
  const r = pedir(home, 'ses', repo, pedido);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /ya está abierto/);
  assert.equal(carrilDe(home, 'ses').maxFiles, 10);
});

// 🔴 Falla con: con dos caminos cortos en la sesión, el freno leía el archivo del primero sin carpeta y no encontraba
// ninguno: repetir tal cual el pedido ya abierto y firmado en cualquiera de las dos copias volvía a pedir el cuadro
// (Fable, @story-10.34 B4)
test('T7 DosCarriles_PedidoIgualAlDeSuCopia_NoPideOtraFirma (@story-10.34)', () => {
  const raiz = tmp('t1799-6-');
  const a = repoConOrigen(raiz, 'producto');
  const b = repoConOrigen(raiz, 'otro');
  const home = tmp('home-');
  const pedidoA = { reason: MOTIVO, datos: 'sin-cambio', allowedFiles: LISTA_UNO };
  const pedidoB = { reason: 'arreglo del otro repo', datos: 'sin-cambio', allowedFiles: ['docs/otro.md'] };
  assert.equal(pedir(home, 'ses', a, pedidoA, { ventana: true }).status, 0);
  const segundo = pedir(home, 'ses', b, pedidoB, { ventana: true });
  assert.equal(segundo.status, 0, segundo.stderr + segundo.stdout);
  const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
  assert.equal(io.carrilesQueLleva(estadoDe(home), 'ses').carriles.length, 2, 'la sesión lleva dos carriles');
  const yaAbierto = (pedido, cwd) => ow.adhocYaAbierto({ palabras: [MARKER, 'adhoc', 'set', JSON.stringify(pedido)], destino: 'ses', casa: home, cwd, sesion: 'ses' });
  assert.equal(yaAbierto(pedidoA, a), true, 'el de A, repetido en A');
  assert.equal(yaAbierto(pedidoB, b), true, 'el de B, repetido en B');
  assert.equal(yaAbierto(pedidoB, a), false, 'el de B pedido en A no es el abierto de A');
  // con sólo el segundo carril, el de B sigue reconocido
  io.borrarCarril(estadoDe(home), 'ses');
  assert.equal(yaAbierto(pedidoB, b), true, 'sólo el segundo: el de B');
});

// 🔴 Falla con: `pedir` que deja la raíz de los repos de quien corre (T-1867): con un repo «docs» en ella, el pedido de
// LISTA_UNO sale rechazado por nombrar «otro repo», y el repetido no se reconoce como abierto.
test('T6 LaRaizDeLosReposDeLaMaquina_NoEntraEnLaPrueba (T-1867)', () => {
  const repo = repoConOrigen(tmp('t1867-6-'), 'producto');
  const home = tmp('home-');
  // la raíz de la máquina, como la carpeta temporal compartida con repos de otras pruebas
  const maquina = tmp('maquina-');
  for (const n of ['docs', 'skills']) execFileSync('git', ['init', '-q', path.join(maquina, 'otra-prueba', n)]);
  const entorno = { ...process.env, TYCON_REPOS_ROOT: maquina };
  const pedido = { reason: MOTIVO, datos: 'sin-cambio', allowedFiles: LISTA_UNO };
  const abierto = pedir(home, 'ses', repo, pedido, { ventana: true, entorno });
  assert.equal(abierto.status, 0, abierto.stderr);
  const otraVez = pedir(home, 'ses', repo, { ...pedido, allowedFiles: [...LISTA_UNO].reverse() }, { entorno });
  assert.equal(otraVez.status, 0, otraVez.stderr);
  assert.match(otraVez.stderr, /ya está abierto/);
});
