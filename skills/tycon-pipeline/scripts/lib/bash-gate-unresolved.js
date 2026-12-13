'use strict';
/**
 * bash-gate-unresolved.js — la carpeta que el freno de escrituras por consola no puede resolver, en un comando que no
 * escribe nada (T-1027).
 *
 * El freno mira las historias de la carpeta de cada `cd` cuando el comando parece editar en el lugar. Una carpeta que no
 * se resuelve (armada por la terminal, o más grande de lo que recorre) puede tener historias, y frenaba aunque el
 * comando sólo leyera. Ahora frena sólo si el comando tiene una forma de escribir a la vista; si no tiene ninguna,
 * avisa y deja pasar. Una historia encontrada de verdad sigue frenando siempre.
 *
 * QUÉ ES UNA FORMA DE ESCRIBIR, de más y nunca de menos (ante la duda, escribe): la red del freno (`LA_RED_ESCRIBE` de
 * bash-gate-net.js: una redirección, `tee`, `cp`, `mv`, `rm`, `sed -i`, `perl -pi`, `ed`, `open(…, 'w')`, `git apply`…)
 * mirada en el texto entero, también adentro de los textos; lo que el freno ya leyó que borra o repone; y lo que el
 * mismo freno lee como edición en el lugar (`editaEnSitio`): un `sed`, `perl` o `ruby` con `-i`, `awk -i inplace`, `ed`,
 * `ex`, y un `sed` cuyo guion puede escribir o sale de un archivo, también adentro de un `bash -c '…'` o un `$(…)`; y
 * un `sed` cuyo guion arma la terminal (`guionArmado`), que no se ve entero.
 *
 * Casos: tests/bash-write-unresolved-folder-read-only.test.js.
 */

const { LA_RED_ESCRIBE } = require('./bash-gate-net.js');
const { palabras } = require('./bash-gate-words.js');
const { editaEnSitio, anidadosHasta } = require('./bash-gate-commands.js');
const { tramos } = require('./bash-gate-targets.js');

/**
 * ¿Algún `sed` tiene un guion que arma la terminal (`$(…)`, una variable, comillas invertidas)? No se ve entero: puede
 * escribir. Se mira en cada tramo del comando y en cada texto que corre adentro (`bash -c '…'`, `$(…)`).
 */
function guionArmado(cmd) {
  const textos = [cmd, ...anidadosHasta(cmd).leidos];
  return textos.some((t) => tramos(t).some((tramo) => {
    const ws = palabras(String(tramo).replace(/^[\s({`$]+/, '')).filter((w) => w !== '');
    return ws.some((w0, k) => {
      if (!/^(?:.*[\\/])?g?sed$/.test(w0)) return false;
      const guiones = [];
      let posicional = null;
      for (let j = k + 1; j < ws.length; j += 1) {
        const w = ws[j];
        if (w === '-e' || w === '--expression') { guiones.push(ws[j + 1] || ''); j += 1; continue; }
        if (/^--expression=/.test(w)) { guiones.push(w.slice(13)); continue; }
        if (/^-[A-Za-z]*e./.test(w)) { guiones.push(w.replace(/^-[A-Za-z]*?e/, '')); continue; }
        if (w.startsWith('-')) continue;
        if (posicional === null) posicional = w;
      }
      if (!guiones.length && posicional !== null) guiones.push(posicional);
      return guiones.some((g) => /[$`]/.test(g.replace(/^\$$|\$(?=[pdq!,])/g, '')));
    });
  }));
}

/**
 * El número de renglón que da `$(grep -n PATRÓN ARCHIVO | cut -d: -f1)` (con un `| head -N` opcional) se escribe como
 * `1`: es la forma de siempre de mirar un tramo (`sed -n "$(grep -n … | cut -d: -f1),+40p" archivo`), y con un solo
 * archivo, sin `-r`, `-H`, `-l` ni `-L`, lo que sale son cifras. Cualquier otra cosa queda como estaba.
 */
const NUMERO_DE_RENGLON = /\$\(\s*grep((?:\s+(?:'[^'\n]*'|"[^"`$\\\n]*"|[^\s()`$|;&<>'"\\]+))+)\s*\|\s*cut\s+-d\s*(?:':'|":"|:)\s*-f\s*1\s*(?:\|\s*head\s+(?:-n\s*)?-?\d+\s*)?\)/g;
function conNumerosDeRenglon(cmd) {
  return cmd.replace(NUMERO_DE_RENGLON, (todo, args, desde) => {
    // sólo un `$(` que corre: entre comillas simples o escapado es texto, y lo de adentro no es el `grep` de nadie
    if (!sustitucionQueCorre(cmd, desde)) return todo;
    const ws = palabras(args.trim());
    const opciones = ws.filter((w) => /^-/.test(w));
    const resto = ws.filter((w) => !/^-/.test(w));
    const conN = opciones.some((o) => /^-[A-Za-z]*n[A-Za-z]*$/.test(o));
    const sinOtras = opciones.every((o) => /^-[A-Za-z]+$/.test(o) && !/[rRHlLfe]/.test(o.slice(1)));
    return conN && sinOtras && resto.length === 2 && !/[*?[{~$]/.test(resto[1]) ? '1' : todo;
  });
}

/**
 * ¿El `$(` que empieza en `desde` corre? Se lee como la terminal, con las comillas anidadas: adentro de un `"$(…)"` las
 * simples vuelven a valer, `$'…'` tiene sus escapes. Corre si cae fuera de comillas o entre dobles. Ante una forma que
 * no se lee acá (comillas invertidas, un heredoc, un comentario, algo sin cerrar), no: queda como estaba.
 */
function sustitucionQueCorre(cmd, desde) {
  if (/<<|`/.test(cmd)) return false;
  // cada nivel: 'arriba' (afuera o adentro de un `$(…)`, con sus paréntesis abiertos), 'dobles', 'simples', 'ansi'
  const pila = [{ tipo: 'arriba', parentesis: 0 }];
  for (let k = 0; k < desde; k += 1) {
    const ch = cmd[k];
    const nivel = pila[pila.length - 1];
    if (nivel.tipo === 'simples') { if (ch === "'") pila.pop(); continue; }
    if (nivel.tipo === 'ansi') { if (ch === '\\') k += 1; else if (ch === "'") pila.pop(); continue; }
    if (ch === '\\') { k += 1; if (k >= desde) return false; continue; }
    if (ch === '$' && cmd[k + 1] === '(') { pila.push({ tipo: 'arriba', parentesis: 0, sustitucion: true }); k += 1; continue; }
    if (nivel.tipo === 'dobles') { if (ch === '"') pila.pop(); continue; }
    if (ch === '$' && cmd[k + 1] === "'") { pila.push({ tipo: 'ansi' }); k += 1; continue; }
    if (ch === "'") { pila.push({ tipo: 'simples' }); continue; }
    if (ch === '"') { pila.push({ tipo: 'dobles' }); continue; }
    if (ch === '#' && (k === 0 || /[\s;&|(]/.test(cmd[k - 1]))) return false;
    if (ch === '(') { nivel.parentesis += 1; continue; }
    if (ch === ')') {
      if (nivel.parentesis > 0) nivel.parentesis -= 1;
      else if (nivel.sustitucion) pila.pop();
      else return false;
    }
  }
  const t = pila[pila.length - 1].tipo;
  return t === 'arriba' || t === 'dobles';
}

/** ¿El comando tiene alguna forma de escribir? `borrados` y `deGit`: lo que el freno ya leyó que borra o repone. */
function formaDeEscribir(cmd, { borrados = [], deGit = [] } = {}) {
  const texto = String(cmd || '');
  // el número de renglón ya revisado no escribe: la red mira el resto (un `grep -in` adentro no es un `sed -i`)
  const conNumeros = conNumerosDeRenglon(texto);
  return LA_RED_ESCRIBE.test(conNumeros) || borrados.length > 0 || deGit.length > 0 || editaEnSitio(conNumeros) || guionArmado(conNumeros);
}

/**
 * Lo que devuelve la mirada de las historias: las halladas, y las carpetas sin resolver que frenan sólo si el comando
 * escribe. Sin historias halladas y sin ninguna forma de escribir, la lista vuelve vacía (pasa) con las carpetas en
 * `aviso`, para que el freno lo diga.
 */
function conLasCarpetasSinResolver(sinResolver, halladas, cmd, opciones) {
  if (halladas.length || !sinResolver.length || formaDeEscribir(cmd, opciones)) return [...sinResolver, ...halladas];
  for (const c of sinResolver) carpetasSinMirar.add(c);
  const pasa = [];
  pasa.aviso = sinResolver;
  return pasa;
}

// Las carpetas que no se miraron en el comando que se está juzgando: el gancho corre un comando por proceso, y las
// lee al decidir (`sinMirar`) para avisarle a la persona y anotarlo
const carpetasSinMirar = new Set();
const sinMirar = () => [...carpetasSinMirar];

/** El aviso para la persona: qué carpeta no se miró y por qué el comando pasó igual. */
function mensajeDelAviso(carpetas) {
  return [
    '⚠️  tycon-pipeline — CARPETA SIN MIRAR',
    ...carpetas.map((c) => `  ${c}`),
    '  El comando no tiene ninguna forma de escribir a la vista, y pasó. Si escribe una historia, hacelo con Edit o Write.',
  ].join('\n');
}

module.exports = { formaDeEscribir, guionArmado, conNumerosDeRenglon, conLasCarpetasSinResolver, mensajeDelAviso, sinMirar };
