#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * lane-live-check.js — probar en vivo un cambio sin historia (un camino corto).
 *
 *   lane-live-check.js --pass-if '<qué tiene que pasar>' [--fail-if '<…>'] [--mutates] [--capture <png|webm>] [--repo <copia>] -- <comando…>
 *
 * Corre el comando con smoke-run.sh, el mismo envoltorio que una historia, y deja la constancia en el carril de la sesión,
 * en `enVivo`: `{ huella, sello?, at, paso, motivo, codigo, pasaSi, comando, salida, salteado }`. La huella y el sello son
 * los de adhoc-base.js `constanciaDelCarril`, medidos antes de correr: vale mientras `estadoDeLaConstancia` la dé por
 * vigente y `paso` sea true. Se guarda la última corrida: una roja pisa a una verde.
 *
 * Pasó si el comando salió con 0 y mostró algo, el registro de la máquina lo confirma con su salida,
 * ejercita la aplicación (no sólo corre pruebas ni compila), no simula el servidor y el código del carril es el mismo antes
 * y después. Lo que pide criterios de una historia (la matriz, la guía para el tester, la prueba a mano) no corre: queda en
 * `salteado` y se dice.
 *
 * La evidencia va a la carpeta del estado (`live-checks/<carril>/`), no al repo. Sale con 0 si pasó, con 1 si no, y con 2
 * sin correr ni anotar nada si falta algo para empezar.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SMOKE = path.join(__dirname, 'smoke-run.sh');
const CON_VALOR = ['--pass-if', '--fail-if', '--capture', '--repo'];
// lo que sale con 0 sin tocar nada: no prueba la aplicación
const NO_HACE_NADA = /^(true|:|echo|printf|sleep|test|\[)$/;

function fin(texto, codigo) { console.error(`lane-live-check: ${texto}`); process.exit(codigo); }

/** Las banderas y el comando: `{ o, comando }`. Una que no conoce, o sin su valor, no corre. */
function leer(argv) {
  const corte = argv.indexOf('--');
  const antes = corte < 0 ? argv : argv.slice(0, corte);
  const o = {};
  for (let i = 0; i < antes.length; i++) {
    if (antes[i] === '--mutates') { o['--mutates'] = true; continue; }
    if (!CON_VALOR.includes(antes[i])) fin(`no conozco «${antes[i]}»; no corrí nada.`, 2);
    if (!String(antes[i + 1] || '').trim()) fin(`${antes[i]} necesita un valor; no corrí nada.`, 2);
    o[antes[i]] = antes[++i];
  }
  if (!o['--pass-if']) fin("falta --pass-if '<qué tiene que pasar>', escrito antes de correr; no corrí nada.", 2);
  const comando = corte < 0 ? [] : argv.slice(corte + 1);
  if (!comando.length) fin('falta el comando, después de --; no corrí nada.', 2);
  return { o, comando };
}

/** Lo que pide criterios de una historia: con un modo en el carril, sólo lo que ese modo prende. */
function loSalteado(carril, log) {
  const { MODE_CHECKS, checkOn } = require('./lib/run-facts.js');
  return MODE_CHECKS.filter((c) => c.step === 'live-check' && c.needsStory && checkOn(carril, c.id, { log }) !== false)
    .map((c) => ({ id: c.id, nombre: c.name }));
}

/** El primer guion del comando que simula el servidor (`archivo:línea (vía)`), uno que no se pudo leer, o null. */
function servidorSimulado(comando) {
  const sim = require('./lib/simulated-server.js');
  for (const palabra of comando.flatMap((w) => String(w).split(/\s+/))) {
    if (/:\/\//.test(palabra) || !sim.EXT_GUION.some((e) => palabra.toLowerCase().endsWith(e))) continue;
    const ruta = path.resolve(palabra);
    if (!fs.existsSync(ruta)) { console.error(`lane-live-check: ⚠️ no encuentro ${palabra} desde esta carpeta: no sé si simula el servidor.`); continue; }
    const d = sim.deArchivo(ruta);
    if (!d.leido) return `no pude leer ${palabra} para saber si simula el servidor (${d.motivo})`;
    if (d.hallazgos.length) return `simula el servidor: ${path.basename(d.hallazgos[0].archivo)}:${d.hallazgos[0].linea} (${d.hallazgos[0].via})`;
  }
  return null;
}

const renglones = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch (_) { return []; } };

/**
 * Por qué la corrida no cuenta, o null si pasó. `e`: su renglón; `confirmado`: el mismo, leído contra el registro de la
 * máquina; `muestra`: si su salida dice algo donde ver lo que tenía que pasar.
 */
function porQueNo({ e, codigo, confirmado, muestra, comando }) {
  if (!e) return `la corrida no quedó registrada (salió con ${codigo})`;
  if (e.not_measured) return `no midió: ${e.not_measured}`;
  if (codigo !== 0) return `el comando salió con ${codigo}`;
  if (!confirmado || !confirmado.mirrored) return 'el registro de la máquina no confirma la corrida';
  if (confirmado.salidaProblema) return `la salida no quedó guardada (${confirmado.salidaProblema})`;
  if (!muestra) return 'el comando no mostró nada: no hay dónde ver lo que tenía que pasar (que lo imprima)';
  if (confirmado.evidenceKind !== 'app-run' || NO_HACE_NADA.test(path.basename(comando[0]))
    || require('./runtime-matrix.js').comandoSoloLanzaPruebas(e.cmd, process.cwd())) return 'el comando no ejercita la aplicación: corre pruebas automáticas, compila o no hace nada';
  return servidorSimulado(comando);
}

function main() {
  const { o, comando } = leer(process.argv.slice(2));
  const io = require('./lib/story-gate-io.js');
  const base = require('./lib/adhoc-base.js');
  const dir = require('./lib/state-dir.js').stateDir(os.homedir());
  const sid = require('./lib/session-id.js').sessionIdFileKey();
  const elegido = io.carrilDeLaSesion(dir, sid, { cwd: path.resolve(o['--repo'] || process.cwd()) });
  if (elegido && elegido.problema) fin(`${elegido.problema}; no corrí nada.`, 2);
  const carril = elegido ? io.adhocFirmado(dir, elegido.numero, elegido.carril) : null;
  const regla = io.quienManda(io.readMarker(dir, sid), carril);
  if (regla.manda === 'corrida') fin(`hay una ejecución abierta en esta sesión y manda ella (${regla.motivo}): su prueba en vivo es la del paso «Probar en vivo»; no corrí nada.`, 2);
  if (!carril) fin('esta sesión no tiene un camino corto abierto con su firma; no corrí nada.', 2);

  const constancia = base.constanciaDelCarril(carril);
  if (!base.huellaCompleta(constancia.huella)) fin('git no contestó al medir el código: sin eso la prueba no queda atada a nada; no corrí nada.', 2);
  const id = base.idDelCarril(carril);
  const evidencia = path.join(dir, 'live-checks', id);
  const clave = `adhoc-${id}`;
  const registro = path.join(evidencia, `${clave}-smoke-ledger.jsonl`);
  const antes = renglones(registro).length;

  const banderas = ['--pass-if', '--fail-if', '--capture'].filter((b) => o[b]).flatMap((b) => [b, o[b]]);
  const args = [evidencia, clave, ...banderas, ...(o['--mutates'] ? ['--mutates'] : []), '--', ...comando];
  // el envoltorio corre como programa; en Windows, con el bash de Git: el primero del PATH puede ser el de WSL
  const bash = process.platform === 'win32' ? require('./lib/portable-tools.js').gitBashFor({}) : null;
  if (bash && !bash.path) fin(`en Windows hace falta el bash de Git for Windows (${bash.reason || 'sin motivo'}); no corrí nada.`, 2);
  const r = spawnSync(bash ? bash.path : SMOKE, bash ? [SMOKE, ...args] : args, { stdio: 'inherit', windowsHide: true });
  const codigo = r.error ? 127 : (r.status === null ? 1 : r.status);
  const nuevo = renglones(registro)[antes];
  // sin renglón y con 2, el envoltorio no llegó a correr el comando y ya dijo por qué
  if (!nuevo && codigo === 2) fin('no corrí nada.', 2);

  const { readSmokeLedger } = require('./runtime-matrix.js');
  const e = nuevo ? JSON.parse(nuevo) : null;
  const confirmado = readSmokeLedger([evidencia], clave, path.join(dir, 'gates.log')).find((x) => x.linea === nuevo);
  // el carril de ahora, si sigue siendo el mismo trabajo: otro abierto en su lugar no hereda esta prueba
  const leerCarril = () => {
    const c = io.carrilVigente(dir, elegido.numero);
    if (!c || base.idDelCarril(c) !== id) fin('el camino corto se cerró mientras corría la prueba: no quedó anotada.', 1);
    return c;
  };
  const salida = e && e.output ? path.join(evidencia, e.output) : null;
  const muestra = renglones(salida).some((x) => x.trim());
  const motivo = porQueNo({ e, codigo, confirmado, muestra, comando })
    || (base.estadoDeLaConstancia(constancia, leerCarril()).vigente ? null : 'el código cambió mientras corría la prueba: corré de nuevo');
  const salteado = loSalteado(leerCarril(), (x) => io.appendLog(dir, 'gates.log', sid, x));
  const at = new Date().toISOString();
  // se relee al escribir: medir tarda, y lo que otra parte anotó en el medio no se pisa
  io.writeAdhoc(dir, elegido.numero, { ...leerCarril(), lastTouch: at, enVivo: {
    ...constancia, at, paso: !motivo, motivo, codigo,
    pasaSi: (e && e.pass_if) || null, comando: (e && e.cmd) || null, salida, salteado,
  } });
  io.appendLog(dir, 'gates.log', sid, { name: 'lane-live-check', status: motivo ? 'blocked' : 'ok', huella: constancia.huella, ...(motivo ? { motivo } : {}) });
  if (salteado.length) console.error(`lane-live-check: sin historia no corre: ${salteado.map((x) => x.nombre).join(', ')}.`);
  fin(motivo ? `la prueba en vivo no pasó: ${motivo}.` : 'la prueba en vivo pasó; anotada en el camino corto. Si el código cambia, hay que correrla de nuevo.', motivo ? 1 : 0);
}

module.exports = { porQueNo };
if (require.main === module) main();
