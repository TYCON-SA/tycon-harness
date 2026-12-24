'use strict';
/**
 * bash-gate-net.js — una parte de on-bash-write-gate.js, el freno de escrituras por consola.
 *
 * Responsabilidad: la red de fallas: las formas de escribir y de nombrar una historia o una constancia, y el registro de fallas que usan las partes (el del despachador, que él conecta al cargar). La carga el arranque del freno antes que nada: no carga nada, así que no puede fallar al cargar.
 *
 * El código viene de on-bash-write-gate.js tal cual, salvo dos reescrituras mecánicas: los `require` locales van
 * relativos a esta carpeta, y las rutas que salían de la carpeta de los guiones suben un nivel más. Cada parte carga
 * sólo las de abajo (la red primero; el despachador, todas).
 */


// en un repo sin historias, la palabra suelta no alcanza: cuenta una constancia o la ruta de una historia (de otro repo),
// también armada por partes (`Path('specs') / n`, `os.path.join('stories', f)`, `'specs/' + n + '.md'`). La guía del
// formato (`story-format.md`, `story-format.en.md`) no es una historia
const NOMBRA_RUTA_DE_HISTORIA = /control-changes|exemptions\.jsonl|(?:^|[\\/'"`\s])(?:\.?specs?|stories)[\\/][^\s'"`]*\.md\b|\bstory-(?!format(?:\.en)?\.md\b)[\w.-]*\.md\b|['"`](?:\.\/)?(?:\.?specs?|stories)\/?['"`]/i;
// las llamadas de un guion que escriben, copian, mueven o borran un archivo
const GUION_ESCRIBE = /\b(?:writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|copyFileSync|copyFile|cpSync|renameSync|rename|replace|unlinkSync|rmSync|truncateSync|write_text|write_bytes|copy|copyfile|copy2|copytree|move|remove|unlink|truncate)\s*\(|\bopen\s*\([^)]*,\s*["'][^"']*[wax+]|\bFile\.(?:write|delete|rename)\b|\bFileUtils\.\w+/;
// ¿El texto de un guion escribe, copia, mueve o borra un archivo? `replace`, `copy` y `remove` son también de textos,
// listas y diccionarios (`t.replace('a','b')`, `d.copy()`, `l.remove(x)`): cuentan sólo como llamada suelta
// (`from shutil import copy`), del módulo de archivos con su nombre o con el que le dio el guion (`os.`, `shutil.`,
// `fs.`, `import shutil as sh`, `const fx = require('fs-extra')`, `__import__('os')`, `require('fs-extra').copy`) o en un
// guion que usa `pathlib`, donde `p.replace(q)` mueve un archivo. Lo demás de GUION_ESCRIBE cuenta igual. La red de
// abajo sigue con la lista entera: cuando el freno falló, ante la duda frena.
const ESCRIBE_SIN_DUDA = /\b(?:writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|copyFileSync|copyFile|cpSync|renameSync|rename|unlinkSync|rmSync|truncateSync|write_text|write_bytes|copyfile|copy2|copytree|move|unlink|truncate)\s*\(|\bopen\s*\([^)]*,\s*["'][^"']*[wax+]|\bFile\.(?:write|delete|rename)\b|\bFileUtils\.\w+/;
const AMBIGUA_SUELTA = /(?<![\w.$])(?:replace|copy|remove)\s*\(/;
const AMBIGUA_COMO_METODO = /\.\s*(?:replace|copy|remove)\s*\(/;
// el módulo cargado en el mismo lugar de la llamada: `__import__('os').remove(`, `require('fs-extra').copy(`
const MODULO_JS = String.raw`["'](?:node:)?(?:fs|fs-extra|fs\/promises|graceful-fs)["']`;
const MODULO_EN_LINEA = new RegExp(String.raw`\b(?:__import__\s*\(\s*["'](?:os|shutil)["']|(?:require|import)\s*\(\s*${MODULO_JS})\s*\)\s*\.\s*(?:replace|copy|remove)\s*\(`);
const USA_PATHLIB = /\bpathlib\b|\bPath\s*\(|\bfrom\s+pathlib\s+import\b/;
const MODULOS_DE_ARCHIVOS = ['shutil', 'os', 'fs', 'fsp', 'fse', 'promises'];
/**
 * Los nombres que el guion le da a un módulo de archivos, además de los de siempre: se busca la asignación en todo el
 * texto, no la línea entera del `import` (un comentario detrás, una declaración con coma o sin `const` no la esconden).
 */
function nombresDeModulos(t) {
  const nombres = new Set(MODULOS_DE_ARCHIVOS);
  // Python: `import os as o`, `import sys, shutil as sh  # …`, `o = __import__('os')`
  for (const m of t.matchAll(/\b(?:os|shutil)\s+as\s+([A-Za-z_]\w*)/g)) nombres.add(m[1]);
  for (const m of t.matchAll(/(?:^|[^\w.])([A-Za-z_]\w*)\s*=\s*__import__\s*\(\s*["'](?:os|shutil)["']\s*\)(?!\s*[.[(])/g)) nombres.add(m[1]);
  // JavaScript: `const fx = require('fs-extra')`, `fx=require(…)`, `const p=require('path'), fx=require(…)`,
  // `import fx from 'fs-extra'`, `import * as fx from 'fs'`, y el parámetro de `import('fs-extra').then((m) => …)`
  for (const m of t.matchAll(new RegExp(String.raw`(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:require|import)\s*\(\s*${MODULO_JS}\s*\)(?!\s*[.[(])`, 'g'))) nombres.add(m[1]);
  for (const m of t.matchAll(new RegExp(String.raw`\bimport\s+(?:\*\s+as\s+)?([A-Za-z_$][\w$]*)\s+from\s+${MODULO_JS}`, 'g'))) nombres.add(m[1]);
  for (const m of t.matchAll(new RegExp(String.raw`\b(?:require|import)\s*\(\s*${MODULO_JS}\s*\)\s*\.\s*then\s*\(\s*(?:async\s+)?(?:function\s*[\w$]*\s*)?\(?\s*([A-Za-z_$][\w$]*)`, 'g'))) nombres.add(m[1]);
  return nombres;
}
function guionEscribe(texto) {
  const t = String(texto || '');
  if (ESCRIBE_SIN_DUDA.test(t) || AMBIGUA_SUELTA.test(t) || MODULO_EN_LINEA.test(t)) return true;
  if (!AMBIGUA_COMO_METODO.test(t)) return false;
  if (USA_PATHLIB.test(t)) return true;
  const nombres = nombresDeModulos(t);
  for (const m of t.matchAll(/\b([A-Za-z_$][\w$]*)\s*\.\s*(?:replace|copy|remove)\s*\(/g)) if (nombres.has(m[1])) return true;
  return false;
}

// las formas de escribir, borrar, mover o reponer un archivo desde un comando, sin contar un `open(` que puede ser de lectura
const FORMAS_DE_ESCRIBIR = [
  String.raw`(?:^|[\s;&|(])(?:[^\s;&|()'"]*[\\/])?\\?(?:rm|del|erase|unlink|remove-item|ri|mv|move|mi|move-item|rename-item|ren|cp|copy|copy-item|install|rsync|ditto|scp|dd|truncate|ln)(?:\.exe)?(?=\s)`,
  String.raw`\bgit\b[^\n;&|]*\s(?:checkout|restore|rm|mv)\b`,
  // `--output` de log, diff, show y los que aceptan las opciones de diff, también abreviada (`--out=…`)
  String.raw`\bgit\b[^\n;&|]*\s--ou(?:t(?:p(?:ut?)?)?)?(?=[=\s])`,
  String.raw`\b(?:curl|wget)\b[^\n;&|]*\s(?:-o|-O|--output)`,
  String.raw`>{1,2}(?![&>])(?!\s*/dev/(?:null|stdout|stderr)\b)`,
  String.raw`\btee\b`,
  String.raw`\b(?:writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|write_text|write_bytes)\b`,
  String.raw`\b(?:Set-Content|Out-File|Add-Content)\b|::(?:Write|Append)All`,
  GUION_ESCRIBE.source,
];

// ── la red de abajo: el freno que falla ───────────────────────────────────────────────────────────
// Va antes de todo `require` del arnés: tiene que andar aunque no cargue ninguno, y por eso lee el comando como texto.
// Del lado que frena: suma los editores y las formas de abrir para escribir que el freno normal lee por palabras.
// También con una comilla antes: `bash -c 'rm h.md'`, y el primer comando de una entrada rota, pegado a su comilla.
const LA_RED_ESCRIBE = new RegExp([...FORMAS_DE_ESCRIBIR,
  String.raw`['"\`](?:[^\s;&|()'"]*[\\/])?\\?(?:rm|del|erase|unlink|remove-item|ri|mv|move|mi|move-item|rename-item|ren|cp|copy|copy-item|install|rsync|ditto|scp|dd|truncate|ln)(?:\.exe)?(?=\s)`,
  String.raw`\b(?:g?sed|perl|ruby)\b[^\n;&|]*\s-(?:[A-Za-z0-9]*i|-in-place)`,
  String.raw`\bg?awk\b[^\n;&|]*\s-i\s*inplace\b`,
  String.raw`(?:^|[\s;&|('"\`])(?:ed|ex|sponge|patch)(?=\s)`,
  String.raw`\b(?:n?vim?)\b[^\n;&|]*\s-[a-zA-Z]*[es]\b`,
  String.raw`\bgit\b[^\n;&|]*\sapply\b`,
  String.raw`\bopen\s*\([^)]*\bmode\s*=\s*["'][^"']*[wax+]`,
  String.raw`\.open\s*\(\s*["'][^"']*[wax+]`,
  String.raw`\bopenSync\s*\([^)]*,\s*["'][^"']*[wax+]`,
].join('|'), 'i');
// la carpeta entera también nombra lo que tiene adentro (`rm -rf specs`, `cd specs && sed -i … *.md`), y la ruta pegada a
// lo que la antecede también cuenta (`echo x >specs/a.md`, `dd of=specs/a.md`)
const LA_RED_NOMBRA = new RegExp(`${NOMBRA_RUTA_DE_HISTORIA.source}|\\bstory-[^\\s'"\`]*\\.md\\b|(?:^|[\\s/\\\\'"\`<>=(;:|&])(?:\\.?specs?|stories)(?:[\\\\/][^\\s'"\`]*\\.md\\b|[\\\\/]?(?=[\\s'"\`;&|)]|$))`, 'i');
const frenaLaRed = (texto) => LA_RED_ESCRIBE.test(texto) && LA_RED_NOMBRA.test(texto);
/** Lo último que hace el freno cuando falló sin haber mirado el comando: frena o sigue, y lo deja dicho. */
// en una entrada rota, los saltos de línea siguen escritos como `\n`. En un comando ya leído es otra cosa: `\rm` es `rm`
const textoDeUnaEntradaRota = (cruda) => String(cruda || '').replace(/\\[nrt]/g, ' ');

// El registro de fallas es el del despachador (on-bash-write-gate.js): escribe en la carpeta del estado y sabe qué hacer
// si esa carpeta no se puede saber. Lo conecta él al cargar esta parte, antes de cargar las otras; las partes sólo
// corren dentro del freno, así que sin él no hay a quién decírselo.
let registro = null;
// `siFalta`: sólo si nadie lo conectó (quien usa una parte sin el despachador no pisa el registro del despachador)
function usarRegistro(f, { siFalta = false } = {}) { if (!siFalta || !registro) registro = f; }
function logHookError(...a) { if (registro) registro(...a); }

// Los que crean un archivo vacío (o una tubería) con el nombre que les dan: las opciones que llevan un valor (lo que leen,
// no lo que crean) y cuántos argumentos van antes de los archivos (el tamaño de `mkfile`)
const CREAN_VACIOS = {
  touch: { conValor: /^-[A-Za-z]*[rdtA]$|^--(?:reference|date|time)$/, antes: 0 },
  gtouch: { conValor: /^-[A-Za-z]*[rdtA]$|^--(?:reference|date|time)$/, antes: 0 },
  mkfifo: { conValor: /^-[A-Za-z]*m$|^--(?:mode|context)$/, antes: 0 },
  mkfile: { conValor: /^$/, antes: 1 },
  fallocate: { conValor: /^-[A-Za-z]*[lo]$|^--(?:length|offset)$/, antes: 0 },
  mktemp: { conValor: /^-[A-Za-z]*[pt]$|^--(?:tmpdir|suffix)$/, antes: 0 },
};

/**
 * Los archivos que crean vacíos los `touch` (y `mkfifo`, `mkfile`, `fallocate`, `mktemp`) de una lectura del lector
 * común (`comandos`), salvo los `.md` y lo que corre en otro shell (T-1039). Con `vacios`, `extractWriteTargets` los
 * cuenta si `keep` los mira: en el freno, si caen en una zona protegida (el estado, el árbol instalado). Lo que el freno
 * decide sobre un código o una historia tocados no cambia. `conAnsi` lee una palabra cruda del shell.
 */
function archivosQueCreaVacios(comandos, conAnsi) {
  const out = [];
  for (const c of comandos || []) {
    const forma = Object.prototype.hasOwnProperty.call(CREAN_VACIOS, c.programa) ? CREAN_VACIOS[c.programa] : null;
    if (c.adentro || !forma) continue;
    let antes = forma.antes;
    const pal = c.palabras || [];
    const crudas = c.crudas || [];
    const desfase = crudas.length - pal.length;
    let sinOpciones = false;
    for (let i = 1; i < pal.length; i++) {
      const w = typeof pal[i] === 'string' ? pal[i] : (desfase >= 0 ? conAnsi(crudas[i + desfase] || '') : '');
      if (!w) continue;
      if (!sinOpciones && w === '--') { sinOpciones = true; continue; }
      if (!sinOpciones && forma.conValor.test(w)) { i++; continue; }
      if (!sinOpciones && w.startsWith('-') && w !== '-') continue;
      if (antes > 0) { antes--; continue; }
      if (!/\.md$/i.test(w)) out.push(w);
    }
  }
  return out;
}

module.exports = { archivosQueCreaVacios, NOMBRA_RUTA_DE_HISTORIA, GUION_ESCRIBE, guionEscribe,FORMAS_DE_ESCRIBIR, LA_RED_ESCRIBE, LA_RED_NOMBRA, frenaLaRed, textoDeUnaEntradaRota, usarRegistro, logHookError };
