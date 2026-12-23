#!/usr/bin/env node
'use strict';
/**
 * owner-next-whole-command.test.js — lo que la coordinadora corre o le da a la persona es el pedido entero (T-879).
 *
 * El caso: una sesión pidió su camino corto con el marker.js de otra copia y `--repo <esa copia>`. `owner-next` le dio a
 * la coordinadora el comando cortado a 300 letras y le pidió armarlo «en su forma exacta» con `--for-session`. Al
 * armarlo a mano se perdió el `--repo`: el cuadro que vio la persona era de otro pedido, y cuando la sesión repitió el
 * suyo el click rebotó («lo que se mostró cambió»). Se perdió un click.
 *
 *   T1 el comando delegado va entero y listo para correr, con su `--repo` (absoluto) y `--for-session` de la sesión
 *   T2 su forma canónica es la del pedido de la sesión: el mismo cuadro, la misma huella
 *   T3 la forma de la terminal conserva el `--repo` del pedido, no pone la carpeta de la sesión
 *   T4 un `--repo ~/…` se resuelve contra la casa, no contra la carpeta de la sesión
 *   T5 un pedido sin forma de guion (un `cd … &&` delante) no da comando listo: va como se escribió, cortado
 *
 * Mutaciones que las ponen en rojo: volver a `una(f.comando)` en el texto delegado (T1, T2); armar el `--repo` de la
 * terminal con la carpeta de la sesión (T3).
 *
 * Una HOME de laboratorio y carpetas temporales; nada toca la casa real.
 * Correr: node --test scripts/tests/owner-next-whole-command.test.js < /dev/null
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const sl = require(path.join(RAIZ, 'scripts', 'lib', 'signature-list.js'));
const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
const { SIGNATURES } = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
const { shellPath } = require('./lib/shell-path.js');
const { samePath, hasPath } = require('./lib/path-forms.js');

function escenario() {
  const casa = tmp('owner-next-whole-home-');
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  // la copia del pedido (otra que la de la sesión) y la carpeta de trabajo de la sesión
  // va dentro del texto del comando (el guion y --repo): en Windows, con `/` (lib/shell-path.js)
  const copia = shellPath(tmp('owner-next-whole-copia-'));
  const deLaSesion = tmp('owner-next-whole-sesion-');
  const marker = shellPath(path.join(copia, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'));
  // un motivo largo: el comando pasa de 300 letras, y `--repo` queda al final
  const pedido = JSON.stringify({ reason: 'el texto del botón de guardar del alta de clientes dice lo que guarda, sin abreviaturas que la persona tenga que adivinar antes de tocarlo', maxFiles: 2, datos: 'sin-cambio', allowedFiles: ['docs/botones.md', 'docs/alta.md'] });
  const comando = `node ${marker} adhoc set '${pedido}' --repo ${copia}`;
  const fila = { id: 'firma-t879', firma: 'adhoc-lane', destino: 'ses-loustau', comando, cwd: deLaSesion, title: 'abrir el arreglo rápido' };
  return { casa, copia, deLaSesion, comando, fila };
}
// la última línea del texto: el comando listo para correr
const ultimaLinea = (t) => String(t).trim().split('\n').pop().trim();

test('T1 Delegada_ElComandoVaEnteroConRepoYForSession (T-879)', () => {
  const E = escenario();
  const v = sl.viaQueAnda(E.fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Loustau', delegacion: () => ({ ok: true }), plataforma: 'darwin' });
  assert.ok(v && v.delegada, `la fila tenía que ir por delegación: ${JSON.stringify(v)}`);
  const listo = ultimaLinea(v.texto);
  assert.ok(!listo.includes('…'), `el comando no se corta: ${listo}`);
  const w = ow.canonica(listo);
  assert.ok(w, `el comando listo se lee: ${listo}`);
  // el guion resuelve --repo con la forma de la máquina: se compara la ruta, no el texto (lib/path-forms.js)
  assert.ok(samePath(w[w.indexOf('--repo') + 1], E.copia), `conserva el --repo del pedido: ${listo}`);
  assert.strictEqual(w[w.indexOf('--for-session') + 1], 'ses-loustau', 'lleva --for-session de la sesión que lo pidió');
});

test('T2 Delegada_MismaFormaCanonicaQueElPedido_MismoCuadro (T-879)', () => {
  const E = escenario();
  const v = sl.viaQueAnda(E.fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Loustau', delegacion: () => ({ ok: true }), plataforma: 'darwin' });
  const listo = ultimaLinea(v.texto);
  // el cuadro que arma el freno para el comando de la coordinadora y para la repetición de la sesión: el mismo sello
  const cuadro = (comando, cwd) => {
    const can = ow.canonicaDe(comando);
    return ow.cuadroPara({ firma: 'adhoc-lane', comando, palabras: can && can.palabras, destino: 'ses-loustau', cwd, casa: E.casa, sesion: 'ses-loustau' });
  };
  const deLaCoordinadora = cuadro(listo, E.casa);
  const deLaSesion = cuadro(E.comando, E.deLaSesion);
  assert.ok(deLaCoordinadora.sello && !deLaCoordinadora.error, JSON.stringify(deLaCoordinadora));
  assert.strictEqual(deLaCoordinadora.sello, deLaSesion.sello);
});

test('T3 Terminal_ConservaElRepoDelPedido (T-879)', () => {
  const E = escenario();
  const s = SIGNATURES.find((x) => x.id === 'adhoc-lane');
  const t = sl.enLaTerminalDeLaFila(E.fila, s);
  assert.match(t, /--repo/);
  assert.ok(hasPath(t, E.copia), `la terminal usa la copia del pedido: ${t}`);
  assert.ok(!hasPath(t, E.deLaSesion), `no la carpeta de la sesión: ${t}`);
});

test('T4 Delegada_RepoConLaCasa_SeResuelveContraLaCasa (T-879)', () => {
  const E = escenario();
  // la copia existe en la casa: una carpeta que no existe no la abre el guion, y el cuadro tampoco la ofrece (10.34)
  fs.mkdirSync(path.join(E.casa, 'copia-de-trabajo'), { recursive: true });
  const fila = { ...E.fila, comando: E.comando.replace(`--repo ${E.copia}`, '--repo ~/copia-de-trabajo') };
  const v = sl.viaQueAnda(fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Loustau', delegacion: () => ({ ok: true }), plataforma: 'darwin' });
  const w = ow.canonica(ultimaLinea(v.texto));
  assert.strictEqual(w[w.indexOf('--repo') + 1], path.join(E.casa, 'copia-de-trabajo'));
});

test('T5 Delegada_SinFormaDeGuion_NoDaComandoListo (T-879)', () => {
  const E = escenario();
  // una firma ajena al camino corto que se delega por el perfil: las del camino corto (desde T-1287 también la de pasar
  // su tope) miden antes si lo abre una persona, y sin forma de guion no se miden y lo abre una persona
  const fila = { ...E.fila, firma: 'extra-round', comando: `cd ${E.copia} && ${E.comando}` };
  const v = sl.viaQueAnda(fila, { casa: E.casa, sesion: 'ses-coord', nombre: 'Loustau', delegacion: () => ({ ok: true }), plataforma: 'darwin' });
  assert.ok(v && v.delegada, JSON.stringify(v));
  assert.ok(!v.texto.includes('último renglón'), v.texto);
  assert.match(v.texto, /en su forma exacta/);
});
