'use strict';
// test-machine-rules.js — la regla «una prueba no depende de la máquina donde corre», en un solo lugar.
//
// Tres formas de depender de la máquina, cada una con su nombre:
//   · puerto: abre un servidor en un puerto que no es el 0 — un número, o uno que eligió antes y abre después. Entre
//     elegirlo y abrirlo, otro proceso lo puede tomar (o un proxy contestar). La forma única: abrir en 0 y leer
//     `address().port`, como scripts/tests/lib/git-http-server.js.
//   · tmp: escribe `/tmp` en su código, o arma una carpeta de nombre fijo directo en la carpeta temporal
//     (`path.join(os.tmpdir(), 'fijo')` sin `mkdtemp`). Choca con lo que dejó otra prueba, u otra corrida de la misma.
//   · reloj: mide reloj de pared para afirmar una duración (`performance.now()`, `process.hrtime`, `Date.now()` en una
//     cuenta o una comparación, `$SECONDS`, `date +%s`), o escribe un plazo con el reloj. Con la máquina cargada, el
//     reloj sigue corriendo mientras la prueba espera su turno. La forma única: scripts/tests/lib/time-budget.js.
// Un `Date.now()` suelto que se guarda o se muestra no es la regla del reloj: es la de datos estables
// (scripts/lib/stable-test-data.js).
//
// Cada regla se exime con su comentario al principio de un renglón de comentario, con motivo: `puerto-fijo: <motivo>`,
// `tmp-de-la-maquina: <motivo>`, `reloj: <motivo>`. Un comentario que dice «el reloj: …» en el medio no exime.
//
// La usan dos: la prueba que mira el repo entero (scripts/tests/test-machine-rules.test.js) y el freno de antes del
// commit (scripts/ci/check-staged-ci-rules.js), que mira sólo las pruebas que el commit trae.
const fs = require('fs');
const path = require('path');
const { isTestFile, codeLines, comments } = require('./stable-test-data.js');

const REGLAS = ['puerto', 'tmp', 'reloj'];
// Dos listas, como las otras reglas de las pruebas: la del repo público y, si existe, la del repo del equipo.
const BASELINES = ['test-machine-baseline.json', 'test-machine-baseline.team.json'].map((f) => `scripts/tests/fixtures/${f}`);

const DECLARACION = { puerto: 'puerto-fijo', tmp: 'tmp-de-la-maquina', reloj: 'reloj' };
const declarada = (lineas, marca) => lineas.some((l) => new RegExp(`^\\s*(?:\\/\\/+|\\/?\\*+|#+)\\s*${marca}:[ \\t]*\\S`).test(l));

// ── puerto ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// El primer argumento de cada `.listen(`. No son la regla: vacío, el 0, un objeto con `port: 0`, una ruta de socket (un
// texto, o un nombre que lo dice) y la función que se llama al abrir. Cualquier otra cosa es un puerto elegido antes, se
// llame como se llame la variable.
const LISTEN = /\.listen\(\s*(\{[^}]*\}?|[^,)]*)/g;
const RUTA_DE_SOCKET = /sock|ruta|path|pipe|enlace/i;
const AL_ABRIR = /^(?:\(|function\b|async\b|(?:resolve|res|r|done|cb|listo)$)|=>/;
function puertoElegido(arg) {
  const a = arg.trim();
  if (!a || a === '0') return false;
  if (a.startsWith('{')) {
    const m = /\bport\b\s*(?::\s*([^,}]+))?/.exec(a);
    return m ? puertoElegido(m[1] || 'port') : false;
  }
  if (/^['"`]/.test(a)) return /^['"`][1-9]\d*['"`]$/.test(a);
  return !AL_ABRIR.test(a) && !RUTA_DE_SOCKET.test(a);
}
const abrePuertoElegido = (texto) => [...texto.matchAll(LISTEN)].some((m) => puertoElegido(m[1]));
// Un `.listen(` que termina el renglón se lee con los dos de abajo, donde está su argumento.
const conLoDeAbajo = (lineas) => lineas.map((l, i) => (/\.listen\(\s*\{?\s*$/.test(l.text)
  ? { line: l.line, text: [l, ...lineas.slice(i + 1, i + 3)].map((x) => x.text.trim()).join(' ') } : l));

// ── tmp ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
// `/tmp` como principio de una ruta (después de un espacio, una comilla, un `=`, un paréntesis, `:` o `,`). No cuenta
// `${TMPDIR:-/tmp}` (la temporal de la suite, con su respaldo), `\/tmp` de una expresión regular ni `/private/tmp`.
const SLASH_TMP = /(?:^|[\s'"`=(:,])\/tmp(?=[/'"`\s;)]|$)/;
// Una carpeta de nombre fijo en la temporal: `tmpdir()` seguido de un nombre (`, 'x'`, `+ 'x'`, `}/x`).
const TMPDIR_CON_NOMBRE = /\b(?:os\.)?tmpdir\(\)(?:\s*,\s*['"`]|\s*\+\s*['"`]|\}[/\\])/g;
function usaLaTemporal(texto) {
  if (SLASH_TMP.test(texto)) return true;
  for (const m of texto.matchAll(TMPDIR_CON_NOMBRE)) {
    // adentro de un mkdtemp, el nombre es sólo el principio: el sistema le suma lo que lo hace único
    if (!/mkdtemp/.test(texto.slice(0, m.index))) return true;
  }
  return false;
}

// ── reloj ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const RELOJ_JS = [
  /\bperformance\.now\(\)/,
  /\bprocess\.hrtime\b/,
  /\bDate\.now\(\)\s*(?:[-+*/<>]|[!=]=)/,          // Date.now() - t0 · Date.now() + n · Date.now() < hasta
  /(?:[-+<]|(?<!=)>)=?\s*Date\.now\(\)/,           // t0 - Date.now() · x < Date.now() (no la flecha `=>`)
  /\bnew Date\(\)\s*[-+<>]/,
];
const RELOJ_SH = [/\bSECONDS\b/, /\bdate\s+(?:-u\s+)?['"]?\+%s/, /\bDate\.now\(\)|\bperformance\.now\(\)|\bprocess\.hrtime\b/];
// Armar una fecha corrida desde ahora (`new Date(Date.now() - 3600000)`) no mide una duración: es una fecha, y la mira la
// regla de datos estables.
const FECHA_CORRIDA = /new Date\(\s*Date\.now\(\)\s*[-+][^)]*\)/g;
const mideElReloj = (texto, esShell) => {
  const sinFechas = texto.replace(FECHA_CORRIDA, 'FECHA');
  return (esShell ? [...RELOJ_SH, ...RELOJ_JS] : RELOJ_JS).some((re) => re.test(sinFechas));
};

/**
 * Lo que le falta a una prueba: `{ puerto, puertoLine, tmp, tmpLine, reloj, relojLine }`. Cada regla es true si su
 * forma aparece en el código (no en un comentario) y el archivo no la declara; su `…Line`, el primer renglón donde
 * aparece. Juzga el archivo entero: una prueba tocada que la rompe en otro renglón tampoco entra.
 */
function faltas(text, rel) {
  const esShell = String(rel).endsWith('.sh');
  const out = { puerto: false, puertoLine: null, tmp: false, tmpLine: null, reloj: false, relojLine: null };
  const coms = comments(text, esShell);
  const lineas = codeLines(text, esShell);
  const mira = { puerto: abrePuertoElegido, tmp: usaLaTemporal, reloj: (t) => mideElReloj(t, esShell) };
  for (const k of REGLAS) {
    if (declarada(coms, DECLARACION[k])) continue;
    const hit = (k === 'puerto' ? conLoDeAbajo(lineas) : lineas).find((l) => mira[k](l.text));
    if (hit) { out[k] = true; out[`${k}Line`] = hit.line; }
  }
  return out;
}

/** Qué dice el freno de cada regla. */
const DICE = {
  puerto: 'abre un servidor en un puerto que no es el 0',
  tmp: 'usa la carpeta temporal de la máquina',
  reloj: 'mide el reloj de pared',
};
/** Cómo arreglar cada regla. */
const FIX = {
  puerto: 'abrilo en 0 y leé `address().port` (como scripts/tests/lib/git-http-server.js); si de verdad hace falta un '
    + 'puerto fijo, decílo con un comentario «puerto-fijo: <motivo>»',
  tmp: 'usá una carpeta propia de `mkdtemp`, o la casa de prueba (`casaDePrueba()` de scripts/lib/lab-home.js), nunca '
    + '`/tmp` ni un nombre fijo en la temporal; si de verdad hace falta, decílo con un comentario «tmp-de-la-maquina: <motivo>»',
  reloj: 'esperá por la condición con `esperarHasta` y medí tiempo de procesador con `tiempoDeProcesador` '
    + '(scripts/tests/lib/time-budget.js); si de verdad hace falta el reloj, decílo con un comentario «reloj: <motivo>»',
};

/** Las listas de las que ya existían, desde un lector de archivos relativo a la raíz: [{ file, puerto, tmp, reloj }]. */
function readBaselines(readRel) {
  const out = [];
  for (const rel of BASELINES) {
    const text = readRel(rel);
    if (text === null) continue;
    const l = JSON.parse(text);
    out.push({ file: rel, puerto: l.puerto || [], tmp: l.tmp || [], reloj: l.reloj || [] });
  }
  return out;
}
function readBaselinesFromDisk(root) {
  return readBaselines((rel) => {
    const abs = path.join(root, rel);
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  });
}

/** Por regla, de qué lista viene cada prueba nombrada: { puerto: Map(ruta → lista), … }. */
function enLista(listas) {
  const out = {};
  for (const k of REGLAS) {
    out[k] = new Map();
    for (const l of listas) for (const r of l[k]) out[k].set(r, l.file);
  }
  return out;
}

/**
 * El repo entero contra las listas. `archivos`: [{ rel, text }] de las pruebas; `existe(rel)`: si la ruta sigue en el
 * repo. Devuelve `{ nuevas, sobran }`: las que rompen una regla sin estar en la lista (`ruta:renglón: regla`) y las de
 * la lista que ya cumplen o ya no existen.
 */
function revisarRepo(archivos, listas, existe) {
  const listadas = enLista(listas);
  const nuevas = [];
  const sobran = [];
  const vistas = new Set();
  for (const { rel, text } of archivos) {
    vistas.add(rel);
    const f = faltas(text, rel);
    for (const k of REGLAS) {
      if (f[k] && !listadas[k].has(rel)) nuevas.push(`${rel}:${f[`${k}Line`]}: ${k}`);
      else if (!f[k] && listadas[k].has(rel)) sobran.push(`${rel}: ya cumple «${k}» y sigue en ${listadas[k].get(rel)}`);
    }
  }
  for (const k of REGLAS) {
    for (const [rel, file] of listadas[k]) {
      if (vistas.has(rel)) continue;
      sobran.push(existe(rel) ? `${rel}: no es una prueba que la regla mire y sigue en ${file} («${k}»)`
        : `${rel}: ya no existe y sigue en ${file} («${k}»)`);
    }
  }
  return { nuevas, sobran };
}

module.exports = { REGLAS, BASELINES, DICE, FIX, isTestFile, faltas, readBaselines, readBaselinesFromDisk, enLista, revisarRepo };
