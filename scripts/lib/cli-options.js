'use strict';
/**
 * cli-options.js — lee las opciones de un comando contra una tabla y las guarda en `a`.
 *
 * `values` son las que llevan un valor (lo que sigue, tal cual) y `flags` las sueltas. Cada una dice en qué campo de `a`
 * queda, o trae la función que la guarda.
 * La regla la pone cada programa: `check(valor, opción)` devuelve por qué no sirve un valor (undefined: no vino nada
 * después), y `unknown(opción)` qué decir de una opción que no está. El motivo queda en `a.error` y se sigue leyendo: con
 * varios errores vale el último. Si esas funciones tiran, la lectura corta en el primero.
 */
function readOptions(argv, a, { values, flags = {}, check, unknown }) {
  const save = (to, v) => { if (typeof to === 'function') to(v); else a[to] = v; };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (Object.hasOwn(values, k)) {
      const v = argv[++i];
      const problem = check(v, k);
      if (problem) a.error = problem; else save(values[k], v);
    } else if (Object.hasOwn(flags, k)) save(flags[k], true);
    else a.error = unknown(k);
  }
  return a;
}

module.exports = { readOptions };
