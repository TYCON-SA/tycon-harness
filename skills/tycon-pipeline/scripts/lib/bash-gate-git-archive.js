'use strict';
/**
 * bash-gate-git-archive.js — lo que trae un `git archive` que va por tubería a `tar -x`, en el freno de las constancias
 * (parte de bash-gate-records.js).
 *
 * POR QUÉ EXISTE. Lo que llega a `tar` por la entrada no se ve antes de abrirlo, y el freno lo frenaba dentro de un repo
 * («no se puede ver si trae una constancia»). Pero `git archive <rama> <rutas>` trae exactamente lo que esa rama tiene
 * en esas rutas, y eso se lista antes con `git ls-tree`, sin escribir nada: `git archive origin/main skills guides |
 * tar -x -C $T` pasa si en esas rutas no hay ninguna constancia (T-1021).
 *
 * CUÁNDO SE LISTA. Sólo con la forma simple, escrita tal cual: `git [-C <carpeta>] archive [--format …] [--prefix …]
 * [-v] [-0…-9] [--worktree-attributes] <rama> [--] [<rutas>…] | tar …`, con la tubería sola (no `||` ni `|&`) y sin
 * que `tar` (que empieza su tramo, sin un grupo alrededor) lea otra entrada (ningún `<` en el comando) o el archivo que dicen `TAPE` o `TAR_OPTIONS`, y con el `tar` simple (`tarSimple`: extraer
 * con un solo `-C`, sin opciones que lleven lo listado a otra carpeta). Cualquier otra cosa (otro repo con
 * `--remote`, archivos agregados con `--add-file`, una salida a archivo, una variable, un comodín, un grupo `{ …; }`
 * delante, una función o un alias con el nombre de `git` o de `tar`, una variable de git) no se lista: null, y el freno
 * decide como antes. El mismo tramo de `tar` en otro lugar del comando tiene que leer también de un `git archive` que se
 * lista; si no, null.
 */
const { spawnSync } = require('child_process');
const path = require('path');
// la biblioteca de git del arnés se carga al listar, no al cargar el módulo: con las skills en un clon aparte (sin
// scripts/) el freno entero tiene que seguir cargando. Sin ella a git no se le pregunta: no hay lista, y el freno frena
function entornoDeGit() {
  try { return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).sinGitDelPadre(); } catch (_) { return null; }
}

// las opciones de `git archive` que no cambian de dónde salen los archivos ni los agregan
const SIN_VALOR = /^(?:-v|--verbose|--worktree-attributes|-[0-9])$/;
const CON_VALOR = /^--(?:format|prefix)$/;
const CON_VALOR_PEGADO = /^--(format|prefix)=(.*)$/;
// una rama, un commit o un árbol (`origin/main`, `HEAD~2`, `v1.0^{tree}`, `HEAD:sub`) y una ruta escritos tal cual
const RAMA = /^[A-Za-z0-9._/@{}^~:+-]+$/;
const RUTA = /^[A-Za-z0-9._/@+,=-]+$/;
// lo que cambia qué corre o qué lee el comando sin que se vea en el tramo
const REDEFINE = /(?:^|[\s;&|(])(?:function[ \t]+(?:git|tar|bsdtar)\b|alias[ \t]+(?:git|tar|bsdtar)=|(?:git|tar|bsdtar)[ \t]*\(\s*\))/;
const VARIABLES_QUE_CAMBIAN = /\b(?:GIT_[A-Z_]+|TAPE|TAR_OPTIONS)\b/;

/**
 * Los tramos del texto con lo que los separa, cortados como `tramos` de bash-gate-targets.js (`;`, `&&`, `||`, `|`,
 * salto de línea; no adentro de comillas; lo escapado no corta), y además en el `&` suelto, como los corta el freno.
 * null si el texto trae un heredoc o un comentario: ahí `tramos` corta otro texto, y no se sabe cuál es cuál.
 */
function tramosConSeparador(texto) {
  const s = String(texto);
  if (s.includes('<<') || s.includes('#')) return null;
  const out = [];
  let q = null;
  let actual = '';
  let sep = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && q !== "'") { actual += c + (s[i + 1] || ''); i++; continue; }
    if (q) { actual += c; if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; actual += c; continue; }
    if (c === ';' || c === '\n' || c === '|' || (c === '&' && s[i + 1] === '&')) {
      let este = c;
      if ((c === '|' || c === '&') && s[i + 1] === c) { este = c + c; i++; }
      if (actual.trim()) out.push({ texto: actual, sep });
      actual = '';
      sep = este;
      continue;
    }
    actual += c;
  }
  if (actual.trim()) out.push({ texto: actual, sep });
  // el `&` suelto separa comandos: el que recibe la tubería es el primero de su tramo, el que la da, el último
  return out.map((t) => ({ ...t, piezas: t.texto.split(/(?<![&>|])&(?![&>])/) }));
}

/**
 * ¿El `tar` escribe lo que trae donde dice su único `-C` (o en la carpeta donde corre)? Sólo con la forma simple: extraer
 * (`-x`, `x`, `--extract`, con `v`, `p`, `m`, `o` en el mismo grupo), leer la entrada (`-f -`, `--file=-`), un solo `-C` o
 * `--directory` y `-v`. Cualquier otra opción (`--one-top-level`, `-P`, `--to-command`, otro `-C`…) o un nombre de
 * archivo suelto puede llevar lo listado a otro lugar o correrlo: no se lista (lo encontró el pase adversarial).
 * @param {string[]} args las palabras del `tar`, sin el programa
 */
function tarSimple(args) {
  let carpetas = 0;
  let extrae = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (w === '--extract' || w === '--get') { extrae = true; continue; }
    if (w === '-v' || w === '--verbose') continue;
    if (w === '-C' || w === '--directory') { if (args[i + 1] === undefined) return false; carpetas++; i++; continue; }
    if (/^--directory=/.test(w)) { carpetas++; continue; }
    if (w === '--file=-') continue;
    if ((w === '-f' || w === '--file') && args[i + 1] === '-') { i++; continue; }
    // un grupo de letras: con guion, o el primero sin guion (`xvf`); la `f` al final toma la palabra siguiente, que es `-`
    const g = /^(-?)([xvpmo]*)(f?)$/.exec(w);
    if (g && (g[1] || i === 0) && (g[2] || g[3])) {
      if (g[2].includes('x')) extrae = true;
      if (g[3]) { if (args[i + 1] !== '-') return false; i++; }
      continue;
    }
    return false;
  }
  return extrae && carpetas <= 1;
}

/** Las palabras de un `git archive` escrito tal cual, o null si lleva comillas, sustituciones o redirecciones. */
function palabrasSimples(texto) {
  const t = String(texto).replace(/(?:^|\s)2>(?:\/dev\/null|&1)(?=\s|$)/g, ' ').trim();
  if (/[<>'"`$\\*?[\]!(){}]/.test(t)) return null;
  return t.split(/\s+/).filter(Boolean);
}

/**
 * Lo que trae `git archive` según sus palabras: { carpeta, rama, rutas, prefijo }, o null si no es la forma simple.
 * @param {string[]} w las palabras del tramo
 * @param {string} base la carpeta donde corre
 */
function leerGitArchive(w, base) {
  if (w[0] !== 'git') return null;
  let i = 1;
  let carpeta = base;
  while (w[i] === '-C') {
    if (!w[i + 1]) return null;
    carpeta = path.resolve(carpeta, w[i + 1]);
    i += 2;
  }
  if (w[i] !== 'archive') return null;
  i++;
  let prefijo = '';
  const sueltas = [];
  let finDeOpciones = false;
  for (; i < w.length; i++) {
    const x = w[i];
    if (!finDeOpciones && x === '--') { finDeOpciones = true; continue; }
    if (!finDeOpciones && x.startsWith('-')) {
      if (SIN_VALOR.test(x)) continue;
      const pegado = CON_VALOR_PEGADO.exec(x);
      // sólo el formato `tar`, que git arma solo: los demás (`tgz`, `zip`, uno propio) pasan por un programa que la
      // configuración del repo puede cambiar (`tar.<formato>.command`), y lo que sale ya no es lo listado
      if (pegado) { if (pegado[1] === 'prefix') prefijo = pegado[2]; else if (pegado[2] !== 'tar') return null; continue; }
      if (CON_VALOR.test(x) && w[i + 1] !== undefined) { if (x === '--prefix') prefijo = w[i + 1]; else if (w[i + 1] !== 'tar') return null; i++; continue; }
      return null;
    }
    // la rama va antes del `--`; después, todo son rutas
    if (finDeOpciones && !sueltas.length) return null;
    sueltas.push(x);
  }
  const [rama, ...rutas] = sueltas;
  if (!rama || !RAMA.test(rama) || rama.startsWith('-')) return null;
  if (rutas.some((r) => !RUTA.test(r) || r.startsWith('-'))) return null;
  if (path.isAbsolute(prefijo) || prefijo.split('/').includes('..')) return null;
  return { carpeta, rama, rutas, prefijo };
}

/** Los archivos de `rama` en `rutas`, como los trae `git archive` desde `carpeta`, o null si git no los da. */
function listar({ carpeta, rama, rutas, prefijo }) {
  const env = entornoDeGit();
  if (!env) return null;
  const r = spawnSync('git', ['-C', carpeta, '-c', 'core.fsmonitor=false', 'ls-tree', '-r', '--name-only', '-z', rama, '--', ...rutas],
    { windowsHide: true, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, maxBuffer: 32 * 1024 * 1024 });
  if (r.error || r.status !== 0) return null;
  return String(r.stdout).split('\0').filter(Boolean).map((f) => `${prefijo}${f}`);
}

/**
 * Lo que trae a `tramo` (un `tar` que lee la entrada) el `git archive` que va antes por la tubería, o null si no se
 * puede ver. Se mira en cada texto del comando donde aparece el tramo: en todos tiene que venir de un `git archive` que
 * se lista, y la lista es la suma.
 * @param {string} tramo el tramo de `tar`, como lo da el freno
 * @param {string[]} textos los textos de los que salen los tramos del freno
 * @param {string} base la carpeta donde corre el tramo
 * @param {string} comando el comando entero
 */
function contenidoDeGitArchive(tramo, textos, base, comando) {
  const propio = String(tramo).trim();
  // el `tar` empieza su tramo, sin un grupo `{ … }` ni `( … )` alrededor, y nada en el comando cambia una entrada: una
  // redirección del grupo (`| { tar …; } < otro.tar`) gana a la tubería (la segunda vuelta del pase adversarial)
  if (!/^(?:\S*\/)?(?:tar|bsdtar)(?=\s|$)/.test(propio) || String(comando).includes('<')) return null;
  if (REDEFINE.test(String(comando)) || VARIABLES_QUE_CAMBIAN.test(String(comando))) return null;
  if (process.env.TAPE || process.env.TAR_OPTIONS) return null;
  const lista = [];
  let vistos = 0;
  for (const texto of textos) {
    const partes = tramosConSeparador(texto);
    if (partes === null) { if (String(texto).includes(propio)) return null; continue; }
    for (let k = 0; k < partes.length; k++) {
      const piezas = partes[k].piezas;
      // el tramo como lo ve el freno: una pieza entera de las cortadas en el `&`
      const iPieza = piezas.findIndex((p) => p.trim() === propio);
      if (iPieza < 0) continue;
      vistos++;
      if (iPieza !== 0 || partes[k].sep !== '|' || k === 0) return null;
      const delante = partes[k - 1].piezas[partes[k - 1].piezas.length - 1];
      const w = palabrasSimples(delante);
      const archivo = w && leerGitArchive(w, base);
      const estos = archivo && listar(archivo);
      if (!estos) return null;
      lista.push(...estos);
    }
  }
  return vistos ? lista : null;
}

module.exports = { contenidoDeGitArchive, tarSimple, tramosConSeparador, leerGitArchive };
