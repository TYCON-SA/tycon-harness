#!/usr/bin/env node
'use strict';
/**
 * bmad-guard.js — lo que el freno de comandos no deja hacer con BMAD 7 en una máquina del arnés.
 *
 * ── POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────────────────────────────────
 * El arnés reparte BMAD en una versión que el equipo autorizó, y prepara cada repo con su propio guion. Tres comandos
 * de BMAD 7 y de su instalador lo deshacen sin avisar (medido en el laboratorio de BMAD 7):
 *   · BMAD-C1 — la limpieza de BMAD 6 (`migrate_v6.py --clean`) borra `_bmad/bmm/config.yaml`; en un repo con historias
 *     nuestras, `tycon-create-story` deja de verlas y vuelve a numerar desde el principio;
 *   · BMAD-C2 — el instalador de skills (`npx skills add|update`) cambia el enlace del arnés por una carpeta real: la
 *     máquina queda fuera de la versión autorizada y el arnés no la pisa;
 *   · BMAD-C3 — el instalador de BMAD (`npx bmad-method`) instala o actualiza BMAD por su cuenta.
 * El guion del freno (safety-guard-pre.sh) llama a este ayudante sólo cuando el comando nombra `migrate_v6`, `bmad` o
 * el instalador de skills; el comando se lee como lo leería el shell (scripts/lib/shell-parse.js), no con un patrón.
 *
 * ── QUÉ ES UN REPO «NUESTRO» ───────────────────────────────────────────────────────────────────────────────────
 * La raíz de git de la carpeta, con `.tycon/` o con al menos una historia (un `.md` cuyo frontmatter declara `story:` y
 * `status:`; lo decide story-discovery.js, el mismo que usa todo el arnés). Una búsqueda cortada por su tope que no
 * encontró nada es «no sé», y el freno frena: lo que no se pudo mirar no pasa callado.
 *
 * ── LO QUE NO FRENA, A PROPÓSITO ───────────────────────────────────────────────────────────────────────────────
 * El informe de la limpieza (sin `--clean`), `--fold-specs`, la limpieza en un repo sin historias nuestras, y del
 * instalador de skills lo que no instala (`use`, `list`, `find`, `remove`, `check`), o instala otra cosa.
 * Nombrar los comandos (en un `echo`, un mensaje de commit, un `grep`) no es correrlos.
 *
 * Uso: echo "<comando>" | node bmad-guard.js --cwd <carpeta>
 *   sale 0 si pasa (sin salida) · 3 si frena, con tres renglones: la regla, el motivo y el arreglo.
 * Casos: scripts/tests/bmad-guard.test.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const SP = require('./shell-parse.js');

const DISCOVERY = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-discovery.js');
const DESCONOCIDO = Symbol('desconocido');
const PATH_SHAPE = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-shape.js');

// En Windows, la forma de Git Bash (`/c/repo`) pasa a la nativa con la regla de rutas del pipeline: para Node `/c/repo`
// es `C:\c\repo`, una carpeta que no existe y no tiene historias, y la limpieza de un repo nuestro pasaba. Sin esa regla
// no se sabe la carpeta: frena
function nativa(p) {
  if (process.platform !== 'win32' || typeof p !== 'string') return p;
  try {
    const forma = require(PATH_SHAPE);
    return forma.montajeDeGitBash(p) || forma.nativePath(p);
  } catch (_) {
    return DESCONOCIDO;
  }
}

// ── El repo ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** La raíz de git de `dir` (subiendo hasta encontrar `.git`), o la carpeta misma si no hay git. */
function raizDe(dir) {
  let d = path.resolve(dir);
  for (let i = 0; i < 64; i++) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const p = path.dirname(d);
    if (p === d) break;
    d = p;
  }
  return path.resolve(dir);
}

/**
 * ¿El repo de `dir` tiene historias nuestras? true · false · null («no sé»: la búsqueda se cortó sin encontrar nada, o
 * no se pudo leer). Una carpeta que no existe no es nuestra: ahí la limpieza no tiene qué borrar.
 */
function repoEsNuestro(dir) {
  let st;
  try { st = fs.statSync(dir); } catch (_) { return false; }
  if (!st.isDirectory()) return false;
  const raiz = raizDe(dir);
  try { if (fs.statSync(path.join(raiz, '.tycon')).isDirectory()) return true; } catch (_) { /* sin .tycon: se buscan historias */ }
  try {
    // sin el índice guardado: un freno no decide con una búsqueda de hace una hora, y no escribe en la casa
    const r = require(DISCOVERY).discoverStories(raiz, { cache: false });
    if (r.stories && r.stories.length) return true;
    return r.partial ? null : false;
  } catch (_) {
    return null;
  }
}

// ── Leer el comando ────────────────────────────────────────────────────────────────────────────────────────────

/** El valor de una palabra cruda, o DESCONOCIDO si el shell la resolvería a algo que no se puede saber acá. */
function valor(raw, home) {
  let e;
  try { e = SP.expandWord(raw, { home, env: { HOME: home } }); } catch (_) { return DESCONOCIDO; }
  if (!e || e.unknown || e.undecidable || e.exhausted || e.glob || !Array.isArray(e.patterns) || e.patterns.length !== 1) return DESCONOCIDO;
  return e.patterns[0];
}

const base = (v) => (typeof v === 'string' ? v.split(/[\\/]/).pop().replace(/\.exe$/i, '').toLowerCase() : '');

// Lo que puede ir delante del programa sin ser el programa, con las opciones que llevan valor.
const ENVOLTORIOS = {
  sudo: new Set(['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U', '-T']),
  env: new Set(['-u', '-C', '-S']),
  nice: new Set(['-n']),
  timeout: new Set(['-s', '-k', '--signal', '--kill-after']),
  time: new Set([]), nohup: new Set([]), command: new Set([]), exec: new Set(['-a']), builtin: new Set([]), caffeinate: new Set(['-t', '-w']),
  // `eval` corre sus palabras como un comando; `xargs` corre el programa que sigue con lo que llega por la entrada
  eval: new Set([]),
  xargs: new Set(['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a', '--max-args', '--max-procs', '--delimiter', '--arg-file', '--replace']),
};

/** Las palabras del programa de verdad (sin envoltorios ni sus opciones), cada una `{ raw, v }`. */
function programa(palabras) {
  let i = 0;
  while (i < palabras.length) {
    const nombre = base(palabras[i].v);
    const opts = ENVOLTORIOS[nombre];
    if (!opts) break;
    i++;
    while (i < palabras.length) {
      const v = palabras[i].v;
      if (nombre === 'env' && typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(v)) { i++; continue; }
      if (typeof v === 'string' && v.startsWith('-') && v !== '-') { i += opts.has(v) ? 2 : 1; continue; }
      break;
    }
    if (nombre === 'timeout' && i < palabras.length) i++; // la duración
  }
  return palabras.slice(i);
}

/** Cada comando simple del texto, en orden: `[{ palabras: [{raw, v}] }]`. Los cuerpos de los heredocs no cuentan. */
function comandos(cmd, home) {
  const out = [];
  for (const seg of SP.segmentos(cmd)) {
    let p;
    try { p = SP.parseSimpleCommand(seg.texto); } catch (_) { continue; }
    const palabras = (p.words || []).map((raw) => ({ raw, v: valor(raw, home) }));
    // con `xargs` delante, lo que llega por la entrada se suma a las palabras: la raíz no se puede saber
    if (palabras.length) out.push({ palabras, porXargs: palabras.some((w, i) => i < palabras.length - 1 && base(w.v) === 'xargs') });
  }
  return out;
}

// ── BMAD-C1: la limpieza de BMAD 6 ─────────────────────────────────────────────────────────────────────────────

const esGuionLimpieza = (v) => typeof v === 'string' && /(^|[\\/])migrate_v6\.py$/i.test(v);
// argparse acepta cualquier prefijo único de una opción larga; con `--c` sólo empieza `--clean`, y con `--p`,
// `--project-root`
const esLimpieza = (v) => typeof v === 'string' && /^--c(l(e(an?)?)?)?$/.test(v);
const esRaiz = (v) => typeof v === 'string' && v.length >= 3 && '--project-root'.startsWith(v.split('=')[0]) && v.split('=')[0].length >= 3;
const INTERPRETES = /^(uv|uvx|py|pypy[\d.]*|python[\d.]*)$/;

/**
 * Las llamadas a la limpieza en el comando: `[{ raiz }]`, donde `raiz` es el texto de `--project-root` (DESCONOCIDO si
 * no se puede leer; null si no está, y el guion no arranca sin ella).
 */
function llamadasALimpieza(c) {
  const p = programa(c.palabras);
  if (!p.length) return null;
  let desde = -1;
  if (esGuionLimpieza(p[0].v)) desde = 1;
  else if (INTERPRETES.test(base(p[0].v))) {
    const k = p.findIndex((w, j) => j > 0 && esGuionLimpieza(w.v));
    if (k > 0) desde = k + 1;
  }
  if (desde < 0) return null;
  const args = p.slice(desde);
  // una palabra que no se puede leer podría ser la bandera; `$PWD` no: es una carpeta
  const limpia = args.some((w) => esLimpieza(w.v) || (w.v === DESCONOCIDO && !esPwd(w.raw) && !/^--p[\w-]*=/.test(w.raw)));
  if (!limpia) return { limpia: false };
  let raiz = null;
  for (let j = 0; j < args.length; j++) {
    const { v, raw } = args[j];
    if (v === DESCONOCIDO) {
      // `--project-root="$PWD"`: la opción se lee, el valor es la carpeta donde corre
      const m = /^(--p[\w-]*)=(.*)$/.exec(raw);
      if (m && esRaiz(m[1])) raiz = esPwd(m[2]) ? '.' : DESCONOCIDO;
      continue;
    }
    if (!esRaiz(v)) continue;
    if (v.includes('=')) raiz = v.slice(v.indexOf('=') + 1);
    else if (j + 1 >= args.length) raiz = null;
    else raiz = args[j + 1].v === DESCONOCIDO && esPwd(args[j + 1].raw) ? '.' : args[j + 1].v;
  }
  return { limpia: true, raiz: c.porXargs ? DESCONOCIDO : raiz };
}

// `$PWD`, `${PWD}` y entre comillas: la carpeta donde corre ese tramo del comando
const esPwd = (raw) => /^(["']?)\$(?:PWD|\{PWD\})\1$/.test(String(raw || ''));

const LIMPIEZA_ARREGLO = 'La puesta a punto de cada repo la hace el arnés con su guion, sin limpieza ni migración. Si la persona decide limpiar este repo, lo firma ella como emergencia; antes, las historias tienen que estar donde tycon-create-story las encuentra.';

function juzgarLimpieza(cmd, { cwd, home }) {
  const lista = comandos(cmd, home);
  // las carpetas donde puede correr cada tramo: la de la sesión y cada `cd`/`pushd` que el comando nombra antes
  const carpetas = [cwd];
  let hubo = false;
  for (const c of lista) {
    const p = programa(c.palabras);
    const prog = p.length ? base(p[0].v) : '';
    if (prog === 'cd' || prog === 'pushd') {
      const destino = p.slice(1).find((w) => !(typeof w.v === 'string' && w.v.startsWith('-')));
      if (!destino) carpetas.push(home);
      else if (destino.v === DESCONOCIDO || destino.v === '-' || nativa(destino.v) === DESCONOCIDO) carpetas.push(DESCONOCIDO);
      else carpetas.push(path.resolve(carpetas[carpetas.length - 1] === DESCONOCIDO ? cwd : carpetas[carpetas.length - 1], nativa(destino.v)));
      continue;
    }
    const ll = llamadasALimpieza(c);
    if (!ll) continue;
    hubo = true;
    if (!ll.limpia) continue;
    const motivo = (que) => ({
      regla: 'BMAD-C1',
      motivo: `La limpieza de BMAD 6 (migrate_v6.py --clean) ${que}. Borra _bmad/bmm/config.yaml, y tycon-create-story deja de ver las historias del repo y vuelve a numerar desde el principio.`,
      arreglo: LIMPIEZA_ARREGLO,
    });
    const raiz = nativa(ll.raiz);
    if (raiz === DESCONOCIDO || raiz === null) return motivo('lleva una raíz del proyecto que no se puede saber antes de correrla, y podría ser un repo con historias nuestras');
    const raices = path.isAbsolute(raiz) ? [raiz] : carpetas.map((d) => (d === DESCONOCIDO ? DESCONOCIDO : path.resolve(d, raiz)));
    for (const r of raices) {
      if (r === DESCONOCIDO) return motivo('corre después de un cd a una carpeta que no se puede saber, y podría ser un repo con historias nuestras');
      const nuestro = repoEsNuestro(r);
      if (nuestro === null) return motivo(`corre en ${r}, y no pude mirar si tiene historias nuestras`);
      if (nuestro) return motivo(`corre en ${raizDe(r)}, un repo con historias nuestras`);
    }
  }
  // nombra el guion y la bandera pero no como una llamada que se pueda leer: dentro de un texto que se corre. Si el guion
  // es una palabra suelta del comando (lo que lee `sed`, `grep` o `xargs grep`), no está escondido
  const visible = lista.some((c) => c.palabras.some((w) => typeof w.v === 'string' && /migrate_v6/i.test(w.v) && !/\s/.test(w.v)));
  if (!hubo && !visible && /migrate_v6/i.test(cmd) && /(^|[^\w-])--c(l(e(an?)?)?)?(?![\w-])/.test(cmd) && SP.ejecutaTexto(cmd)) {
    return {
      regla: 'BMAD-C1',
      motivo: 'El comando nombra la limpieza de BMAD 6 (migrate_v6.py --clean) dentro de algo que corre un texto, y no pude leer en qué repo correría. Borra _bmad/bmm/config.yaml, y tycon-create-story deja de ver las historias.',
      arreglo: LIMPIEZA_ARREGLO,
    };
  }
  return null;
}

// ── BMAD-C2 y BMAD-C3: los instaladores ────────────────────────────────────────────────────────────────────────

/** Si el comando corre un paquete de npm, `{ paquete, args }` (las palabras que siguen al paquete); si no, null. */
function paqueteQueCorre(c) {
  const p = programa(c.palabras);
  if (!p.length) return null;
  const prog = base(p[0].v);
  let i;
  if (prog === 'npx' || prog === 'bunx' || prog === 'pnpx') i = 1;
  else if ((prog === 'pnpm' || prog === 'yarn') && p[1] && p[1].v === 'dlx') i = 2;
  else if (prog === 'bun' && p[1] && p[1].v === 'x') i = 2;
  else if (prog === 'npm' && p[1] && (p[1].v === 'exec' || p[1].v === 'x')) i = 2;
  else return null;
  // las opciones del lanzador (`-y`, `--yes`, `-p <paquete>`, `--package=<paquete>`); el paquete es la primera palabra que no lo es
  let paquete = null;
  while (i < p.length) {
    const v = p[i].v;
    if (v === DESCONOCIDO) return { paquete: DESCONOCIDO, args: p.slice(i + 1) };
    if (v === '--') { i++; continue; }
    if (v === '-p' || v === '--package') { paquete = p[i + 1] ? p[i + 1].v : null; i += 2; continue; }
    if (/^--package=/.test(v)) { paquete = v.slice('--package='.length); i++; continue; }
    if (v.startsWith('-')) { i++; continue; }
    break;
  }
  if (i >= p.length) return paquete ? { paquete, args: [] } : null;
  const prim = p[i].v;
  return { paquete: paquete || prim, args: p.slice(paquete ? i : i + 1) };
}

const nombreDe = (paq) => (typeof paq === 'string' ? paq.replace(/^(@[^/]+\/[^@]+|[^@]+)@.*$/, '$1').toLowerCase() : paq);
const nombraBmad = (w) => w.v === DESCONOCIDO || (typeof w.v === 'string' && /bmad/i.test(w.v));

function leerJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }

/**
 * Las entradas de BMAD de un registro del instalador de skills (el global, `~/.agents/.skill-lock.json`, o el del
 * proyecto, `skills-lock.json`): las que se llaman `bmad…` o vienen de BMAD-METHOD. 0 sin el archivo; null si está y no
 * se pudo leer.
 */
function entradasDeBmad(archivo) {
  if (!fs.existsSync(archivo)) return 0;
  const j = leerJson(archivo);
  if (!j || typeof j !== 'object' || !j.skills || typeof j.skills !== 'object' || Array.isArray(j.skills)) return null;
  return Object.entries(j.skills).filter(([k, e]) => /^bmad/i.test(k) || (e && /bmad-method/i.test(`${e.source || ''} ${e.sourceUrl || ''}`))).length;
}

/** ¿Este registro tiene una entrada de BMAD? Uno que está y no se puede leer cuenta como que sí: no se sabe qué tocaría. */
function registroConBmad(archivo) {
  const n = entradasDeBmad(archivo);
  return n === null || n > 0;
}

const SKILLS_ARREGLO = 'BMAD lo reparte el arnés, en la versión que autorizó el equipo, con un enlace por skill. Si esta máquina tiene que salir de esa versión, lo firma la persona como emergencia; para volver, se borra la carpeta real y el arnés repone el enlace en el próximo arranque.';

function juzgarInstaladores(cmd, { cwd, home }) {
  for (const c of comandos(cmd, home)) {
    const q = paqueteQueCorre(c);
    if (!q) continue;
    const paquete = nombreDe(q.paquete);
    if (paquete === 'bmad-method') {
      const args = q.args.map((w) => w.v);
      // sólo opciones (`-y`, `--yes`…) y entre ellas la ayuda o la versión: no instala nada
      const ayuda = args.length > 0 && args.every((v) => typeof v === 'string' && v.startsWith('-'))
        && args.some((v) => ['--help', '-h', '--version', '-V', '-v'].includes(v));
      if (!ayuda) {
        return {
          regla: 'BMAD-C3',
          motivo: 'El instalador de BMAD (npx bmad-method) instala o actualiza BMAD por su cuenta, fuera de la versión que reparte el arnés.',
          arreglo: SKILLS_ARREGLO,
        };
      }
      continue;
    }
    if (paquete !== 'skills') continue;
    const k = q.args.findIndex((w) => !(typeof w.v === 'string' && w.v.startsWith('-')));
    if (k < 0) continue;
    const sub = q.args[k].v;
    const resto = q.args.slice(k + 1);
    const nombres = resto.filter((w) => !(typeof w.v === 'string' && w.v.startsWith('-')));
    const frena = (que) => ({
      regla: 'BMAD-C2',
      motivo: `El instalador de skills ${que}: cambia el enlace del arnés por una carpeta real, y la máquina queda fuera de la versión autorizada.`,
      arreglo: SKILLS_ARREGLO,
    });
    if (sub === DESCONOCIDO) return frena('corre un subcomando que no se puede saber antes de correrlo');
    if (['add', 'a', 'install', 'i'].includes(sub)) {
      if (resto.some(nombraBmad)) return frena('instalaría BMAD');
      if (!nombres.length && (sub === 'install' || sub === 'i') && registroConBmad(path.join(cwd, 'skills-lock.json'))) {
        return frena('restauraría el registro del proyecto, que tiene BMAD');
      }
      continue;
    }
    if (sub === 'update' || sub === 'upgrade') {
      if (nombres.some(nombraBmad)) return frena('actualizaría BMAD');
      if (!nombres.length && registroConBmad(path.join(home, '.agents', '.skill-lock.json'))) {
        return frena('actualizaría todo lo registrado, y el registro tiene BMAD');
      }
    }
  }
  return null;
}

// ── La entrada ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Lo que el freno no deja correr: `{ regla, motivo, arreglo }`, o null si el comando pasa. */
function juzgar(cmd, { cwd = process.cwd(), home = os.homedir() } = {}) {
  const texto = String(cmd || '');
  return juzgarLimpieza(texto, { cwd, home }) || juzgarInstaladores(texto, { cwd, home });
}

module.exports = { juzgar, repoEsNuestro, raizDe, entradasDeBmad, registroConBmad };

if (require.main === module) {
  const i = process.argv.indexOf('--cwd');
  const cwd = i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : process.cwd();
  const cmd = fs.readFileSync(0, 'utf8');
  const r = juzgar(cmd, { cwd, home: os.homedir() });
  if (r) {
    process.stdout.write(`${r.regla}\n${r.motivo.replace(/\n/g, ' ')}\n${r.arreglo.replace(/\n/g, ' ')}\n`);
    process.exitCode = 3;
  }
}
