#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * commit-trailers.js — las líneas de cola de git que dicen de qué ejecución salió un commit.
 *
 * Un commit hecho dentro de una ejecución lleva al final:
 *   Harness-Story: <historia>             (sólo en el pipeline)
 *   Harness-Run: <carpeta de la ejecución> (pipeline: `<clave>-<sello>`; camino rápido: `fast-path-<sello>`)
 *   Harness-Lane: fast-path               (sólo en el camino rápido)
 *   Harness-Model-Level: economy | balanced | strong | max
 *   Harness-Model: <modelo concreto>      (sólo si la herramienta lo da, no un apodo; en la nube de Claude, nunca)
 *
 * Todo sale del estado de la ejecución de la sesión (su marcador o su carril rápido firmado), nunca de lo que escriba el
 * agente: una línea de rastro falsa es peor que ninguna. Sin ejecución en ese repo, no hay líneas. Sin modelo conocido,
 * no hay líneas de modelo. Con la corrida abierta y un carril firmado, manda la que dice la regla común (story-gate-io.js
 * `quienManda`).
 *
 * La sesión sale de la consola (CLAUDE_CODE_SESSION_ID o CODEX_SESSION_ID). El repo, de git (`--show-toplevel`), y tiene
 * que ser el de la ejecución: un commit en otro repo no es de esa ejecución.
 *
 * Uso:
 *   node commit-trailers.js add <archivo del mensaje>   agrega (o corrige) las líneas en el archivo; sin ejecución, nada
 *   node commit-trailers.js show                        imprime las líneas de esta sesión en este repo
 * El freno del commit (on-pre-commit.js) usa `expectedFor` y `missingIn`.
 */
const fs = require('fs');
const path = require('path');
const { nativePath, samePath } = require('./path-resolver.js');

const KEYS = Object.freeze({
  story: 'Harness-Story',
  run: 'Harness-Run',
  lane: 'Harness-Lane',
  level: 'Harness-Model-Level',
  model: 'Harness-Model',
});
const FAST_PATH = 'fast-path';

const lazy = (f) => { let v; return () => (v === undefined ? (v = f()) : v); };
const MODELS = lazy(() => require('./models.js'));
const IO = lazy(() => require('./story-gate-io.js'));

/** La sesión de la consola, o null. */
function sessionFromEnv(env = process.env) {
  return (env && (env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID)) || null;
}

const sello = (iso) => {
  const t = Date.parse(iso || '');
  return Number.isNaN(t) ? null : new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14);
};

/** El nivel y, si es concreto y se puede nombrar acá, el modelo. Un apodo (opus) da sólo el nivel; algo desconocido, nada. */
function modelLines(model, env = process.env) {
  if (typeof model !== 'string' || !model.trim()) return [];
  const M = MODELS();
  const crudo = model.trim();
  const familia = M.normalizeSessionModel(crudo);
  const nivel = familia ? M.levelOf(familia) : null;
  if (!nivel) return [];
  const out = [[KEYS.level, nivel]];
  // sin los corchetes, y como se puede nombrar acá: donde no se puede vuelve el nivel, que ya tiene su línea
  const nombre = M.publicName(crudo.replace(/\[[^\]]*\]$/, ''), env);
  if (!M.MODELS.includes(nombre.toLowerCase()) && !M.LEVELS.includes(nombre.toLowerCase())) out.push([KEYS.model, nombre]);
  return out;
}

/**
 * PURA. Las líneas para un commit en `repo`, desde el marcador y el carril rápido de la sesión.
 * `sameRepo(a, b)` compara dos carpetas (la de IO resuelve enlaces). → { trailers: [[clave, valor]…], source }
 * `source`: 'run' (pipeline) | 'fast-path' | null (sin ejecución en ese repo).
 */
function trailersFrom({ marker, adhoc, repo, env = {}, sameRepo = (a, b) => path.resolve(a) === path.resolve(b) } = {}) {
  const ninguna = { trailers: [], source: null };
  if (!repo) return ninguna;
  if (marker && marker.storyId && marker.repoPath && sameRepo(marker.repoPath, repo)) {
    const t = [[KEYS.story, String(marker.storyId)]];
    if (typeof marker.runDir === 'string' && marker.runDir.trim()) t.push([KEYS.run, path.basename(marker.runDir.replace(/[\\/]+$/, ''))]);
    t.push(...modelLines(marker.sessionModel || env.ANTHROPIC_MODEL, env));
    return { trailers: t, source: 'run' };
  }
  if (adhoc && adhoc.declaredAt) {
    // `bases` es `{ <repo>: <su base> }` (adhoc-base.js); una lista de repos también vale
    const deBases = Array.isArray(adhoc.bases) ? adhoc.bases : (adhoc.bases && typeof adhoc.bases === 'object' ? Object.keys(adhoc.bases) : []);
    const repos = [...deBases, adhoc.cwd].filter((x) => typeof x === 'string' && x);
    const s = sello(adhoc.declaredAt);
    if (s && repos.some((r) => sameRepo(r, repo))) {
      return { trailers: [[KEYS.lane, FAST_PATH], [KEYS.run, `${FAST_PATH}-${s}`], ...modelLines(env.ANTHROPIC_MODEL, env)], source: FAST_PATH };
    }
  }
  return ninguna;
}

const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };

// la raíz del repo, con la respuesta que comparte save-ok.js (`raizDe`, una pregunta por repo: T-1266); sin repo, o si
// git no contestó, null. Una carpeta que no existe da null, como git: no sube hasta el repo que la contendría
function gitTop(cwd) {
  try { if (!fs.statSync(cwd).isDirectory()) return null; } catch (_) { return null; }
  try { return require('./save-ok.js').raizDe(cwd) || null; } catch (_) { return null; }
}

/** Las líneas para un commit de esta sesión en `repo` (la carpeta de git). Lee el estado de la máquina. */
function expectedFor({ repo, sessionId, env = process.env, stateDir } = {}) {
  if (!sessionId || !repo) return { trailers: [], source: null };
  const io = IO();
  const dir = stateDir || io.DEFAULT_STATE_DIR;
  let marker = io.readMarker(dir, sessionId);
  let adhoc = null;
  // con dos caminos cortos en la sesión, el de la copia del commit (@story-10.34 B4); con uno, ése
  const el = io.carrilDeLaSesion(dir, sessionId, { cwd: repo });
  const firmado = el && el.numero && !el.problema ? io.adhocFirmado(dir, el.numero, el.carril) : null;
  // con la corrida abierta, el commit es del carril sólo si la regla común lo dice (story-gate-io.js `quienManda`,
  // T-1785), y sólo en un repo del carril: el commit en otro repo de la corrida sigue llevando las líneas de la corrida
  if (!marker) adhoc = firmado;
  else if (io.quienManda(marker, firmado).manda === 'carril' && io.esRepoDelCarril(firmado, repo)) { marker = null; adhoc = firmado; }
  // el marcador puede traer la carpeta como la escribe el bash de Git (`/c/a`): se pasa a la forma de esta máquina y se
  // compara con la regla común
  return trailersFrom({ marker, adhoc, repo, env, sameRepo: (a, b) => samePath(real(nativePath(a)), real(nativePath(b))) });
}

/** Las líneas de cola de un mensaje: `Clave: valor` del último párrafo. */
function parseTrailers(message) {
  const parrafos = String(message || '').replace(/\r\n/g, '\n').replace(/^#.*$/gm, '').trim().split(/\n\s*\n/);
  const ultimo = parrafos.length > 1 ? parrafos[parrafos.length - 1] : '';
  const out = [];
  for (const l of ultimo.split('\n')) { const m = l.match(/^([A-Za-z0-9-]+):\s*(.*?)\s*$/); if (m) out.push([m[1], m[2]]); }
  return out;
}

/** Las líneas esperadas que faltan en el mensaje, o que dicen otro valor. */
function missingIn(message, trailers) {
  const tiene = parseTrailers(message);
  return (trailers || []).filter(([k, v]) => !tiene.some(([k2, v2]) => k2.toLowerCase() === k.toLowerCase() && v2 === v));
}

/** El mensaje con las líneas puestas: las de la ejecución reemplazan a las de la misma clave. */
function withTrailers(message, trailers) {
  if (!trailers || !trailers.length) return message;
  const propias = new Set(Object.values(KEYS).map((k) => k.toLowerCase()));
  const texto = String(message || '').replace(/\r\n/g, '\n').replace(/\s+$/, '');
  const parrafos = texto.split(/\n\s*\n/);
  const ultimo = parrafos.length > 1 ? parrafos[parrafos.length - 1] : null;
  const esCola = ultimo !== null && ultimo.split('\n').every((l) => /^[A-Za-z0-9-]+:\s/.test(l) || /^\s/.test(l));
  const nuevas = trailers.map(([k, v]) => `${k}: ${v}`);
  if (esCola) {
    const quedan = ultimo.split('\n').filter((l) => { const m = l.match(/^([A-Za-z0-9-]+):/); return !(m && propias.has(m[1].toLowerCase())); });
    parrafos[parrafos.length - 1] = [...quedan, ...nuevas].join('\n');
    return `${parrafos.join('\n\n')}\n`;
  }
  return `${texto}\n\n${nuevas.join('\n')}\n`;
}

/**
 * El comando que agrega las líneas a un archivo de mensaje: lo que el freno le dice al agente. Las líneas dependen del
 * repo; con `repo`, el comando lo nombra (`--repo`) y sirve desde cualquier carpeta (T-1203).
 */
function addCommand(messageFile, repo) {
  return `node "${__filename}" add ${messageFile ? `"${messageFile}"` : '<archivo del mensaje>'}${repo ? ` --repo "${repo}"` : ''}`;
}

/**
 * Las líneas como opciones de `git commit`, para quien arma el comando entero: `--trailer=Clave=valor` si el valor no
 * tiene nada que el shell lea (así entra también dentro de un `sh -c "…"`), y si no, `--trailer "Clave: valor"`.
 */
function trailerOptions(trailers) {
  return (trailers || []).map(([k, v]) => (/^[A-Za-z0-9._\-/]+$/.test(v) ? `--trailer=${k}=${v}` : `--trailer ${JSON.stringify(`${k}: ${v}`)}`)).join(' ');
}

// `--trailer Clave=valor` y `Clave: valor` son la misma línea para git: se escribe siempre con «: »
const unaLineaDeCola = (v) => { const m = /^([A-Za-z0-9-]+)\s*[:=]\s*(.*)$/s.exec(String(v)); return m ? `${m[1]}: ${m[2]}` : String(v); };

function gitMessageOf(dir, ref) {
  try {
    return require('./path-resolver.js').gitOrThrow(dir, ['log', '-1', '--format=%B', ref], { timeout: 5000, maxBuffer: 1024 * 1024 });
  } catch (_) { return null; }
}

/**
 * El mensaje de un `git commit` desde sus palabras (lo que sigue a `commit`), como lo arma git: cada `-m` es un párrafo,
 * `-F` es un archivo (relativo a la carpeta del commit), `--trailer` suma una línea de cola, `-C`/`--reuse-message` y
 * `--amend --no-edit` reusan un mensaje ya escrito. → { message, file, known }. `known: false` = no se puede saber sin
 * abrir el editor (o `-F -`).
 */
function messageFromCommitArgs(words, dir) {
  const ms = [];
  const colas = [];
  let file = null;
  let reuse = null;
  let amend = false;
  let noEdit = false;
  let desconocido = false;
  const largas = { message: 'm', file: 'F', trailer: 'T', 'reuse-message': 'C', 'reedit-message': 'c' };
  const tomar = (op, v) => {
    if (op === 'm') ms.push(v);
    else if (op === 'F') file = v;
    else if (op === 'T') colas.push(unaLineaDeCola(v));
    else if (op === 'C') reuse = v;
    else if (op === 'c') desconocido = true;
  };
  for (let i = 0; i < words.length; i += 1) {
    const w = String(words[i]);
    if (w === '--') break;
    if (w === '--amend') { amend = true; continue; }
    if (w === '--no-edit') { noEdit = true; continue; }
    const larga = /^--([a-z-]+)(?:=(.*))?$/s.exec(w);
    if (larga) {
      const nombre = Object.keys(largas).find((k) => k === larga[1] || (larga[1].length > 2 && k.startsWith(larga[1])));
      if (!nombre) continue;
      if (larga[2] !== undefined) tomar(largas[nombre], larga[2]);
      else { tomar(largas[nombre], words[i + 1] == null ? '' : String(words[i + 1])); i += 1; }
      continue;
    }
    const corta = /^-([a-zA-Z]+)(.*)$/s.exec(w);
    if (!corta) continue;
    const letras = corta[1] + corta[2];
    for (let k = 0; k < letras.length; k += 1) {
      const c = letras[k];
      if ('mFCct'.includes(c)) {
        const resto = letras.slice(k + 1);
        const v = resto !== '' ? resto : (words[i + 1] == null ? '' : String(words[i + 1]));
        if (resto === '') i += 1;
        if (c === 't') desconocido = true; else tomar(c, v);
        break;
      }
    }
  }
  let base = null;
  // un `-m "$(cat <<EOF …)"`: el lector del shell no expande la sustitución, así que ese texto no es el mensaje
  if (ms.some((x) => /\$\(|`/.test(x))) desconocido = true;
  if (ms.length) base = ms.join('\n\n');
  else if (file === '-') file = null;
  else if (file !== null) {
    const abs = path.resolve(dir || process.cwd(), file);
    try { base = fs.readFileSync(abs, 'utf8'); } catch (_) { base = null; }
    file = abs;
  } else if (reuse !== null) base = gitMessageOf(dir, reuse);
  else if (amend && noEdit) base = gitMessageOf(dir, 'HEAD');
  // sin poder leer el cuerpo, las `--trailer` igual terminan en el mensaje: git las agrega a lo que sea
  if (base === null || desconocido) return { message: null, file, known: false, trailersOnly: colas.length ? `x\n\n${colas.join('\n')}\n` : null };
  const message = colas.length ? `${base.replace(/\s+$/, '')}\n\n${colas.join('\n')}\n` : base;
  return { message, file, known: true };
}

// sólo espacios y tabuladores: con `\s`, un mensaje de miles de renglones en blanco tarda segundos
const NOMBRA_UN_MODELO = new RegExp(`^[ \\t]*${KEYS.model}[ \\t]*[:=]`, 'im');

/**
 * El veredicto del freno del commit para un `git commit` de la sesión: `{ block, warn }` (textos o null).
 * Con una ejecución del pipeline en ese repo y el mensaje sin sus líneas (o con otro valor), frena y dice el comando que
 * las agrega. Si lo único que falta es el nombre del modelo, avisa y el commit sigue: el nivel ya lo describe, y hay
 * lugares donde no se puede nombrar. Eso vale sólo con el mensaje leído y sin otro `Harness-Model` escrito en ninguna
 * forma (git acepta un espacio antes de los dos puntos): si no, frena. En el camino rápido sólo avisa. Sin ejecución, nada.
 */
function verdictForCommit({ words, dir, sessionId, env = process.env, stateDir } = {}) {
  const repo = dir ? gitTop(dir) : null;
  const esperado = expectedFor({ repo, sessionId, env, stateDir });
  if (!esperado.trailers.length) return { block: null, warn: null, source: null };
  const m = messageFromCommitArgs(words || [], dir);
  const lista = (xs) => xs.map(([k, v]) => `${k}: ${v}`).join(' · ');
  let faltan;
  let porque;
  if (!m.known) {
    faltan = m.trailersOnly ? missingIn(m.trailersOnly, esperado.trailers) : esperado.trailers;
    porque = 'no puedo leer el mensaje de este commit (editor, `-F -` o un archivo que no está) y sus `--trailer` no traen las líneas';
  }
  else { faltan = missingIn(m.message, esperado.trailers); porque = 'al mensaje le faltan sus líneas de rastro'; }
  if (!faltan.length) return { block: null, warn: null, source: esperado.source };
  const como = `Escribí el mensaje en un archivo, agregale las líneas con: ${addCommand(m.file, repo)} — y commiteá con git commit -F <ese archivo>.`;
  const faltaSoloElModelo = m.known && faltan.every(([k]) => k === KEYS.model) && !NOMBRA_UN_MODELO.test(m.message);
  if (esperado.source === 'run' && faltaSoloElModelo) {
    return { block: null, warn: `rastro: el commit sigue sin nombrar el modelo (${lista(faltan)}). Para sumarlo: ${addCommand(m.file, repo)}`, source: 'run' };
  }
  if (esperado.source === 'run') {
    return { block: `🔒 rastro: este commit es de una ejecución y ${porque} (${lista(faltan)}). ${como}`, warn: null, source: 'run' };
  }
  return { block: null, warn: `rastro: este commit es del camino rápido y ${porque} (${lista(faltan)}). ${como}`, source: esperado.source };
}

function main(argv) {
  // `--repo <carpeta>`: el repo del commit; sin ella, el de la carpeta donde se corre
  const args = [...argv];
  const iRepo = args.indexOf('--repo');
  const carpeta = iRepo >= 0 ? args[iRepo + 1] : null;
  if (iRepo >= 0) {
    if (!carpeta) { process.stderr.write('uso: --repo <carpeta del repo del commit>\n'); return 2; }
    args.splice(iRepo, 2);
  }
  const [cmd, archivo] = args;
  const sesion = sessionFromEnv();
  const desde = carpeta ? path.resolve(carpeta) : process.cwd();
  const repo = gitTop(desde);
  // sin repo no hay qué buscar: decirlo, en vez de «no agregué nada» como si no hubiera ejecución
  if ((cmd === 'show' || (cmd === 'add' && archivo)) && !repo) {
    process.stderr.write(`${desde} no está en un repo de git: las líneas dependen del repo del commit. Corrélo desde la carpeta del repo o con --repo <carpeta del repo>\n`);
    return 2;
  }
  const sinEjecucion = (que) => `sin ejecución de esta sesión en ${repo}: ${que}${carpeta ? '' : ' (las líneas dependen del repo: si el commit es de otro, corrélo con --repo <carpeta del repo>)'}\n`;
  if (cmd === 'show') {
    const r = expectedFor({ repo, sessionId: sesion });
    if (!r.trailers.length) { process.stdout.write(sinEjecucion('no lleva líneas')); return 0; }
    process.stdout.write(`${r.trailers.map(([k, v]) => `${k}: ${v}`).join('\n')}\n`);
    return 0;
  }
  if (cmd === 'add' && archivo) {
    let texto;
    try { texto = fs.readFileSync(archivo, 'utf8'); } catch (e) { process.stderr.write(`no pude leer ${archivo}: ${e.code || e.message}\n`); return 2; }
    const r = expectedFor({ repo, sessionId: sesion });
    if (!r.trailers.length) { process.stdout.write(sinEjecucion('no agregué nada')); return 0; }
    fs.writeFileSync(archivo, withTrailers(texto, r.trailers));
    process.stdout.write(`agregué ${r.trailers.length} línea(s) de rastro a ${archivo}\n`);
    return 0;
  }
  process.stderr.write('uso: commit-trailers.js add <archivo del mensaje> [--repo <carpeta>] | show [--repo <carpeta>]\n');
  return 2;
}

module.exports = {
  KEYS, FAST_PATH, sessionFromEnv, modelLines, trailersFrom, expectedFor, parseTrailers, missingIn, withTrailers, addCommand, gitTop,
  messageFromCommitArgs, verdictForCommit, trailerOptions,
};

if (require.main === module) process.exitCode = main(process.argv.slice(2));
