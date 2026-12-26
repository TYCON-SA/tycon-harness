#!/usr/bin/env node
'use strict';
// safety-guard-clock.test.js — el freno de seguridad tiene su propio reloj: si algo lo deja esperando, frena (sale 2)
// antes de que venza el tope de la herramienta. Con el tope de la herramienta vencido, el comando corre sin mirar:
// medido con Claude Code (un freno de juguete que dormía más que su tope dejó correr el comando; con tope holgado frenó).
// stable-data: lee el reloj sólo para medir cuánto tarda el freno; no depende de la fecha.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const GUARD = path.join(__dirname, '..', 'hooks', 'safety-guard-pre.sh');
const SKIP = process.platform === 'win32' && 'el jq de mentira es un guion sin .exe y Windows no lo lanza; el freno es el mismo guion, se mide en la Mac';

// las carpetas de cada prueba se borran al terminar el archivo (sus jq de juguete pueden seguir vivos hasta entonces)
const CARPETAS = [];
process.on('exit', () => { for (const d of CARPETAS) fs.rmSync(d, { recursive: true, force: true }); });
const carpeta = (prefijo) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefijo)); CARPETAS.push(d); return d; };

function binConJqLento(extra) {
  const bin = carpeta('sg-clock-bin-');
  // jq de juguete (safety-guard-clock.test.js): se queda esperando, y deja un nieto que también espera con la salida abierta
  fs.writeFileSync(path.join(bin, 'jq'), `#!/bin/sh\n${extra || ''}\nsleep 30\n`, { mode: 0o755 });
  return bin;
}

function correr(command, { bin, env = {}, herramienta = 'Bash' } = {}) {
  const home = carpeta('sg-clock-home-');
  const input = JSON.stringify({ tool_name: herramienta, tool_input: { command }, session_id: 'sg-clock', cwd: os.tmpdir() });
  const t0 = Date.now();
  const r = spawnSync('bash', [GUARD], {
    input, encoding: 'utf8', timeout: 60000,
    env: { ...process.env, HOME: home, PATH: bin ? `${bin}${path.delimiter}${process.env.PATH}` : process.env.PATH, ...env },
  });
  return { ...r, ms: Date.now() - t0 };
}

test('SafetyGuardClock_StuckReader_Blocks — un freno que se queda esperando frena a su tope, no deja pasar', { skip: SKIP }, () => {
  // 🔴 rojo si: el freno no tiene reloj → espera los 30 s del jq y la herramienta, con su tope vencido, corre el comando.
  const r = correr('ls', { bin: binConJqLento(), env: { TYCON_SAFETY_TIMEOUT_S: '2' } });
  assert.strictEqual(r.status, 2, `salió ${r.status} en ${r.ms} ms\n${r.stderr}`);
  assert.match(r.stderr, /no terminó de mirar el comando en 2 s/);
  // por debajo del máximo, el aviso dice que se puede subir
  assert.match(r.stderr, /subí TYCON_SAFETY_TIMEOUT_S \(hasta 50\)/);
  assert.ok(r.ms < 15000, `tardó ${r.ms} ms`);
});

test('T5 SafetyGuardClock_SaysWhatItWasDoingAndTheWayOut — el corte dice en qué estaba y cómo seguir', { skip: SKIP }, () => {
  // 🔴 rojo si: el corte sólo dice «algo deja esperando al freno», sin qué estaba haciendo ni qué hacer.
  const r = correr('ls', { bin: binConJqLento('printf "confirmando el click en una conversación de 20 MB" > "$TYCON_SAFETY_STAGE_FILE"'), env: { TYCON_SAFETY_TIMEOUT_S: '2' } });
  assert.strictEqual(r.status, 2, `salió ${r.status} en ${r.ms} ms\n${r.stderr}`);
  assert.match(r.stderr, /Estaba confirmando el click en una conversación de 20 MB/);
  assert.match(r.stderr, /TYCON_SAFETY_TIMEOUT_S/, 'la salida: subir el tope');
  assert.match(r.stderr, /sesión nueva/, 'o una sesión nueva');
});

test('SafetyGuardClock_GrandchildHoldsOutput_IsCut — un nieto colgado con la salida abierta no estira la espera', { skip: SKIP }, () => {
  // 🔴 rojo si: sólo se mata al hijo → el nieto sigue con la salida del freno abierta y la herramienta espera hasta su tope.
  const r = correr('ls', { bin: binConJqLento('sleep 30 &'), env: { TYCON_SAFETY_TIMEOUT_S: '2' } });
  assert.strictEqual(r.status, 2, `salió ${r.status} en ${r.ms} ms\n${r.stderr}`);
  assert.ok(r.ms < 15000, `tardó ${r.ms} ms: algo dejó la salida abierta`);
});

test('SafetyGuardClock_NormalCommand_DoesNotWait — un comando común pasa enseguida: el reloj no deja la salida abierta', { skip: SKIP }, () => {
  // 🔴 rojo si: el reloj queda con la salida del freno abierta → cada comando espera el tope entero.
  const r = correr('ls', { env: { TYCON_SAFETY_TIMEOUT_S: '20' } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.ms < 10000, `tardó ${r.ms} ms`);
  const bloqueo = correr('rm -rf /', { env: { TYCON_SAFETY_TIMEOUT_S: '20' } });
  assert.strictEqual(bloqueo.status, 2, 'el freno dejó de frenar lo de siempre');
});

test('SafetyGuardClock_BadValue_UsesDefault — un tope fuera de rango usa el de fábrica', { skip: SKIP }, () => {
  // 🔴 rojo si: un tope de 0 o enorme se acepta → el reloj no corta nunca o corta todo.
  for (const v of ['0', '9999', 'abc']) {
    const r = correr('ls', { env: { TYCON_SAFETY_TIMEOUT_S: v } });
    assert.strictEqual(r.status, 0, `${v}: ${r.stderr}`);
  }
});

test('SafetyGuardClock_LeadingZero_NotReadAsSeconds — «02» no se lee como 2 segundos', { skip: SKIP }, () => {
  // 🔴 rojo si: un cero adelante pasa el rango → el vigía corta a los 2 s. El jq de juguete tarda 5 s y falla (el freno
  // sigue con node): con «02» leído como 2 s, el reloj cortaría antes. Que un valor fuera de rango cae al de fábrica
  // (50 s) lo mira range-list-under-load.test.js en el guion: esperar a que corte serían 50 s de prueba
  const bin = carpeta('sg-clock-bin-');
  fs.writeFileSync(path.join(bin, 'jq'), `#!/bin/sh\nif [ ! -e "${bin}/ya" ]; then : > "${bin}/ya"; sleep 5; fi\nexit 1\n`, { mode: 0o755 });
  const r = correr('ls', { bin, env: { TYCON_SAFETY_TIMEOUT_S: '02' } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /no terminó de mirar el comando/);
});

test('SafetyGuardClock_AtTheMaximum_DoesNotSayRaiseIt — con el reloj en su máximo, el aviso del corte no manda a subirlo', { skip: SKIP }, () => {
  // 🔴 rojo si: el aviso dice «subí TYCON_SAFETY_TIMEOUT_S (hasta 50)» a quien ya la tiene en 50. Se lee del guion: el
  // corte a los 50 s no se espera en una prueba
  const guion = fs.readFileSync(GUARD, 'utf8');
  assert.match(guion, /if \(\( SG_CLOCK_S < 50 \)\); then subir="subí TYCON_SAFETY_TIMEOUT_S \(hasta 50\) en el entorno de la herramienta, o "; fi/);
  assert.match(guion, /si se repite, \$\{subir\}abrí una sesión nueva/);
});

test('SafetyGuardClock_NoTimeToSign_SaysRaiseItOnlyBelowTheMaximum — la negativa por falta de tiempo para firmar manda a subir el reloj sólo debajo de 50', () => {
  // 🔴 rojo si: la ventana de firmas, al negar una firma aprobada por falta de tiempo, manda a subir TYCON_SAFETY_TIMEOUT_S
  // a quien ya la tiene en 50 (o sin la variable, que de fábrica es 50)
  const ow = require('../lib/owner-window.js');
  for (const env of [{}, { TYCON_SAFETY_TIMEOUT_S: '50' }, { TYCON_SAFETY_TIMEOUT_S: '99' }, { TYCON_SAFETY_TIMEOUT_S: 'x' }]) {
    assert.doesNotMatch(ow.sinTiempoParaFirmar(3000, ['f'], env).texto, /subí TYCON_SAFETY_TIMEOUT_S/, JSON.stringify(env));
  }
  assert.match(ow.sinTiempoParaFirmar(3000, ['f'], { TYCON_SAFETY_TIMEOUT_S: '20' }).texto, /Si se repite, subí TYCON_SAFETY_TIMEOUT_S \(hasta 50\) en el entorno de la herramienta, o abrí una sesión nueva/);
});
/** El registro de fallas de la casa de prueba (la carpeta del estado depende de la casa), o '' si no hay. */
function registroDe(home) {
  const hallados = [];
  const buscar = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) buscar(p); else if (e.name === 'hook-errors.log') hallados.push(p); } };
  buscar(home);
  return hallados.map((p) => fs.readFileSync(p, 'utf8')).join('');
}

function correrEnCasa(command, { bin, env = {} } = {}) {
  const home = carpeta('sg-clock-home-');
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command }, session_id: 'sg-clock', cwd: os.tmpdir() });
  const r = spawnSync('bash', [GUARD], {
    input, encoding: 'utf8', timeout: 60000,
    env: { ...process.env, HOME: home, PATH: bin ? `${bin}${path.delimiter}${process.env.PATH}` : process.env.PATH, ...env },
  });
  return { ...r, registro: registroDe(home) };
}

test('T6 SafetyGuardClock_SlowOrCut_LogsWhereItWas — el freno lento o cortado deja en el registro cuánto tardó y en qué paso', { skip: SKIP }, () => {
  // 🔴 rojo si: un freno que tarda más de la mitad de su reloj no deja rastro, o el corte sólo lo dice en la pantalla.
  const bin = carpeta('sg-clock-bin-');
  // jq de juguete: la primera vez tarda 5 s y falla (el freno sigue con node); las demás, falla enseguida. El reloj de
  // 8 s deja margen a una máquina cargada
  fs.writeFileSync(path.join(bin, 'jq'), `#!/bin/sh\nif [ ! -e "${bin}/ya" ]; then : > "${bin}/ya"; sleep 5; fi\nexit 1\n`, { mode: 0o755 });
  const lento = correrEnCasa('ls', { bin, env: { TYCON_SAFETY_TIMEOUT_S: '8' } });
  assert.strictEqual(lento.status, 0, lento.stderr);
  assert.match(lento.registro, /^\[[^\]]+\] safety-guard LENTO: tardó [5-7] s, con un tope de 8 s; el paso más lento: leyendo la entrada \([5-7] s\)\n/);
  const cortado = correrEnCasa('ls', { bin: binConJqLento('printf "confirmando el click en una conversación de 20 MB" > "$TYCON_SAFETY_STAGE_FILE"'), env: { TYCON_SAFETY_TIMEOUT_S: '2' } });
  assert.strictEqual(cortado.status, 2, cortado.stderr);
  assert.match(cortado.registro, /safety-guard FRENÓ POR FALLA: no terminó en 2 s; estaba confirmando el click en una conversación de 20 MB/);
  assert.doesNotMatch(cortado.registro, /LENTO/, 'el corte no se anota dos veces');
  // un SECONDS que viene del entorno no cuenta como tiempo del freno, y un reloj corto no vuelve lento lo rápido
  for (const env of [{ TYCON_SAFETY_TIMEOUT_S: '20', SECONDS: '100' }, { TYCON_SAFETY_TIMEOUT_S: '2' }]) {
    const rapido = correrEnCasa('ls', { env });
    assert.strictEqual(rapido.status, 0, rapido.stderr);
    assert.strictEqual(rapido.registro, '', `uno rápido no deja renglón: ${JSON.stringify(env)}`);
  }
});

// 🔴 Falla con: las barras invertidas de un `git add` de PowerShell cambiadas con `${CMD//\\//}`. En el bash de la Mac
// (3.2) ese reemplazo crece más que con el cuadrado del largo cuando hay muchas: 8 s con 10.500 caracteres y unos 24 s
// con estos 15.000 (T-1011). Con `tr`, un cuarto de segundo. En Windows el bash es otro: el que crece se mide en la Mac.
test('T7 SafetyGuardClock_LongPowerShellAdd_DoesNotCrawl @T-1011 — un git add largo de PowerShell con rutas de Windows no demora el freno', { skip: process.platform === 'win32' && 'el reemplazo que crece es el del bash de la Mac' }, () => {
  // stable-data: es el texto que se le pasa al freno, que nunca lo corre
  const command = `git add ${'C:\\repo\\src\\modulo\\archivo.cs '.repeat(500)}`;
  const r = correr(command, { herramienta: 'PowerShell', env: { TYCON_SAFETY_TIMEOUT_S: '50' } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.ms < 10000, `tardó ${r.ms} ms con un comando de ${command.length} caracteres`);
});

test('T8 SafetyGuardClock_AnswerCutsTheWait @decision-91 — al contestar, el freno corta el sleep de su reloj: no queda vivo hasta el tope', { skip: SKIP }, async () => {
  // 🔴 rojo si: el vigía sigue durmiendo después de que el freno contestó (con muchas sesiones se juntan decenas).
  const vivos = () => (spawnSync('pgrep', ['-f', '^sleep 47$'], { encoding: 'utf8' }).stdout.match(/\d+/g) || []).length;
  const antes = vivos();
  // la cuenta ve un sleep de verdad: si no hay pgrep (o no ve), la prueba no pasa en vacío
  const testigo = spawn('sleep', ['47'], { stdio: 'ignore', windowsHide: true });
  try { assert.strictEqual(vivos(), antes + 1, 'pgrep no ve un sleep 47 vivo: así la prueba no mide nada'); } finally { testigo.kill(); }
  for (const command of ['ls', 'rm -rf /']) {
    const r = correr(command, { env: { TYCON_SAFETY_TIMEOUT_S: '47' } });
    assert.strictEqual(r.status, command === 'ls' ? 0 : 2, r.stderr);
  }
  let quedan = vivos();
  for (let i = 0; i < 40 && quedan > antes; i++) { await new Promise((ok) => setTimeout(ok, 50)); quedan = vivos(); }
  assert.ok(quedan <= antes, `quedaron ${quedan - antes} sleep del reloj vivos después de contestar`);
});

// Una copia del arnés con el freno cambiado y todo lo demás enlazado: el freno carga sus ayudantes de ../lib y ../..
function arnesConFreno(cambiar) {
  const raiz = carpeta('sg-clock-copia-');
  const real = path.join(__dirname, '..', '..');
  for (const e of fs.readdirSync(real)) if (e !== 'scripts') fs.symlinkSync(path.join(real, e), path.join(raiz, e));
  fs.mkdirSync(path.join(raiz, 'scripts', 'hooks'), { recursive: true });
  for (const e of fs.readdirSync(path.join(real, 'scripts'))) if (e !== 'hooks') fs.symlinkSync(path.join(real, 'scripts', e), path.join(raiz, 'scripts', e));
  for (const e of fs.readdirSync(path.dirname(GUARD))) if (e !== path.basename(GUARD)) fs.symlinkSync(path.join(path.dirname(GUARD), e), path.join(raiz, 'scripts', 'hooks', e));
  const copia = path.join(raiz, 'scripts', 'hooks', path.basename(GUARD));
  fs.writeFileSync(copia, cambiar(fs.readFileSync(GUARD, 'utf8')), { mode: 0o755 });
  return copia;
}

test('T9 SafetyGuardClock_AnswerBetweenSleepAndItsNumber_LeavesNoSleep — un corte entre lanzar el sleep del reloj y anotar su número no lo deja suelto', { skip: SKIP }, async () => {
  // 🔴 rojo si: el freno contesta justo después de que el vigía lanzó su sleep y antes de que anotara su número, y ese
  // sleep queda vivo hasta el tope (daba rojo T8 cada tanto). En la copia, el vigía deja una marca al lanzar su sleep y
  // no anota su número hasta que el freno terminó; el freno espera esa marca antes de cortarlo. Así el corte cae siempre
  // en el hueco, también con la máquina cargada.
  const lanzar = 'sleep "$SG_CLOCK_S" & _sg_s=$!';
  const cortar = 'kill "${SG_WATCHER:-x}"';
  const fuente = fs.readFileSync(GUARD, 'utf8');
  assert.strictEqual(fuente.split(lanzar).length, 2, 'el vigía lanza su sleep con ese renglón: sin él, la prueba no agranda nada');
  assert.strictEqual(fuente.split(cortar).length, 2, 'el freno corta al vigía con ese renglón: sin él, la prueba no espera la marca');
  const copia = arnesConFreno((s) => s
    .replace(lanzar, 'sleep "$SG_CLOCK_S" & echo hueco >> "$T9_GAP_MARK"; '
      + 'for ((_sg_i = 0; _sg_i < 200; _sg_i++)); do kill -0 "$_sg_pid" 2>/dev/null || break; sleep 0.05; done; _sg_s=$!')
    .replace(cortar, `for ((_sg_j = 0; _sg_j < 200; _sg_j++)); do [[ -s "$T9_GAP_MARK" ]] && break; sleep 0.05; done; ${cortar}`));
  const vivos = () => (spawnSync('pgrep', ['-f', '^sleep 46$'], { encoding: 'utf8' }).stdout.match(/\d+/g) || []).length;
  const antes = vivos();
  for (const command of ['ls', 'rm -rf /']) {
    const home = carpeta('sg-clock-home-');
    const marca = path.join(home, 'hueco');
    const r = spawnSync('bash', [copia], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, session_id: 'sg-clock', cwd: os.tmpdir() }),
      encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: home, TYCON_SAFETY_TIMEOUT_S: '46', T9_GAP_MARK: marca },
    });
    assert.strictEqual(r.status, command === 'ls' ? 0 : 2, r.stderr);
    // el vigía llegó al hueco: el corte llegó con el sleep lanzado y su número sin anotar
    assert.ok(fs.existsSync(marca), `con «${command}» el vigía no llegó al hueco: así la prueba no mide nada`);
  }
  let quedan = vivos();
  for (let i = 0; i < 40 && quedan > antes; i++) { await new Promise((ok) => setTimeout(ok, 50)); quedan = vivos(); }
  assert.ok(quedan <= antes, `quedaron ${quedan - antes} sleep del reloj vivos después de contestar`);
});
