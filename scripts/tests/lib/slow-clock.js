'use strict';
// slow-clock.js — corre un programa con su reloj más lento, para la prueba que espera lo que contesta y no cuánto tarda.
//
// Por qué existe: un programa con un tope propio (5 s para leer los pedidos, 20 s para decidir) contesta «no llegué» en
// una máquina cargada, y la prueba que mira otra cosa sale roja sin que nada se haya roto. Cargado antes que el programa,
// este archivo hace que un segundo suyo dure `factor` segundos de verdad. El tope del programa no cambia y sigue cortando
// lo que no contesta, pero una máquina lenta llega.
//
// Cómo se usa: el proceso que lanza la prueba lleva en su ambiente lo que da `slowClockEnv(factor)`. Vale para él, sus
// hilos y sus hijos, que cuentan desde el mismo momento. La prueba le pone además un plazo suyo, bien largo: si el
// programa no termina nunca, sale roja. Lo que mira que el tope corta (un programa que no contesta) va con el reloj de
// verdad: ahí no hay nada que esperar.
//
// Qué se estira: `Date.now()`, `new Date()` sin argumentos, `setTimeout`, `setInterval` y el `timeout` de lo que el
// programa lanza y espera (`spawnSync`, `execFileSync`, `execSync`). `performance.now()` y `process.hrtime` no.
const FACTOR = 'TEST_SLOW_CLOCK';
const SINCE = 'TEST_SLOW_CLOCK_SINCE';

/** La hora lenta: empieza en `since` y avanza `factor` veces más despacio que la de verdad (`real`). */
const slowTime = (real, since, factor) => since + Math.floor((real - since) / factor);

/** Los argumentos de un `spawnSync` (o parecido) con su `timeout`, si lo trae, `factor` veces más largo. */
function stretchTimeout(args, factor) {
  return args.map((a) => (a && typeof a === 'object' && !Array.isArray(a) && a.timeout > 0 ? { ...a, timeout: a.timeout * factor } : a));
}

/** El ambiente que carga este archivo antes que el programa. `nodeOptions`: las que el proceso ya lleva. */
function slowClockEnv(factor, nodeOptions = process.env.NODE_OPTIONS) {
  return { [FACTOR]: String(factor), NODE_OPTIONS: `${nodeOptions || ''} --require ${JSON.stringify(__filename.replace(/\\/g, '/'))}`.trim() };
}

function install(factor) {
  const RealDate = Date;
  // un hijo o un hilo sigue el reloj de quien lo lanzó: con otro comienzo, uno daría por vencido lo que el otro no
  const since = Number(process.env[SINCE]) || RealDate.now();
  process.env[SINCE] = String(since);
  const now = () => slowTime(RealDate.now(), since, factor);
  global.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [now()], newTarget),
    apply: (target) => new target(now()).toString(),
    get: (target, key) => (key === 'now' ? now : target[key]),
  });
  for (const name of ['setTimeout', 'setInterval']) {
    const real = global[name];
    global[name] = Object.assign((fn, ms, ...rest) => real(fn, ms > 0 ? ms * factor : ms, ...rest), real);
  }
  const cp = require('child_process');
  for (const name of ['spawnSync', 'execFileSync', 'execSync']) {
    const real = cp[name];
    cp[name] = (...args) => real(...stretchTimeout(args, factor));
  }
}

const factor = Number(process.env[FACTOR]);
if (factor > 1) install(factor);

module.exports = { slowClockEnv, slowTime, stretchTimeout };
