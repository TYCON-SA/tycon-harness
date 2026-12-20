'use strict';
/**
 * undeclared-changes.js — el control al cerrar: lo que cambió de verdad en el repo de la ejecución contra lo declarado.
 *
 * Lo cambiado sale de git, relativo a la carpeta de la ejecución (que puede ser una subcarpeta del repo): el diff contra
 * el commit de arranque más lo no rastreado. Lo declarado es lo que pasó por Edit/Write (el registro del marcador),
 * `files_to_create`, `files_to_modify` y el File List del Dev Agent Record; un lock cuenta como declarado si su
 * manifiesto lo está. Lo que sobra es lo que cambió por otro camino —un `node -e`, un gestor de paquetes, un comando que
 * el freno no reconoce— y nadie nombró.
 * Lo que ya estaba cambiado o sin rastrear antes de arrancar (su fecha es anterior al arranque) no es de la ejecución:
 * sale como aviso. Las líneas que el propio arranque agrega al `.gitignore` (las de `.advisors` y la de `.dashboard/`) tampoco cuentan.
 * Lo borrado por la terminal que el freno deja pasar (node_modules) no aparece en git: sale de `console-writes`, como aviso.
 * Lo que entró por la rama troncal del repo después del arranque y quedó igual que en ella tampoco cuenta: la troncal es
 * la que el repo declara (`lib/trunk-branch.js`), o main.
 * La memoria que exporta el cierre antes del commit (los trozos de `.engram/chunks/` y su índice) tampoco cuenta: es la
 * misma regla que la huella de guardar (`save-ok.js esPapeleoDeLaHuella`), y sale como aviso con la cuenta.
 * La constancia de un cambio de controles que escribe la firma de una persona tampoco cuenta, si está entera y se llama
 * por su huella (`constanciaFirmada`); sale como aviso.
 * Sin commit de arranque o sin git, no se mide y se dice: «no pude mirar» no es «no sobra nada».
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseDeclaredFiles } = require('./test-scope.js');
const { esPapeleoDeLaHuella } = require('./save-ok.js');
const { trunkOf } = require('./trunk-branch.js');
const { mergeBaseWithOpenMerge } = require('./open-merge-base.js');

// el modo de git de un archivo de la carpeta: un enlace no es papeleo; uno borrado no tiene qué mirar
function modoDe(abs) {
  try { return fs.lstatSync(abs).isSymbolicLink() ? '120000' : '100644'; } catch (_) { return '100644'; }
}

// lock → los manifiestos que lo producen, en la misma carpeta
const LOCK_OF = {
  'package-lock.json': ['package.json'],
  'npm-shrinkwrap.json': ['package.json'],
  'yarn.lock': ['package.json'],
  'pnpm-lock.yaml': ['package.json'],
  'packages.lock.json': ['*.csproj', 'Directory.Packages.props'],
};

const toPosix = (p) => String(p).replace(/\\/g, '/');

function real(p) {
  try { return fs.realpathSync(p); } catch (_) { /* no existe: su carpeta */ }
  try { return path.join(fs.realpathSync(path.dirname(p)), path.basename(p)); } catch (_) { return p; }
}

/**
 * Las rutas del File List del Dev Agent Record: cada ruta entre comillas invertidas (en lista o en prosa) y la primera
 * palabra de un renglón de lista sin comillas. La sección sigue en sus sub-encabezados (`#### Nuevos`) y termina en el
 * próximo encabezado de su mismo nivel o de uno más alto.
 */
function fileListOf(content) {
  const out = [];
  let nivel = 0;
  const agregar = (p) => { const x = toPosix(p).trim().replace(/^\.\//, ''); if (/[/.]/.test(x) && !/\s/.test(x)) out.push(x); };
  for (const linea of String(content || '').split(/\r?\n/)) {
    const h = /^(#{1,6})\s/.exec(linea);
    if (h && /^#{1,6}\s+File List\b/i.test(linea)) { nivel = h[1].length; continue; }
    if (nivel && h && h[1].length <= nivel) break;
    if (!nivel) continue;
    const comillas = [...linea.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    for (const c of comillas) agregar(c);
    const m = !comillas.length && linea.match(/^\s*[-*]\s+(?:\[[ x]\]\s+)?(\S+)/);
    if (m) agregar(m[1]);
  }
  return out;
}

/**
 * Las rutas absolutas que los guiones del arnés generan para la historia, en su carpeta de QA: las capturas de la maqueta
 * en cada ancho y su informe (lib/mockup-shots.js) y la guía HTML del tester (qa-guide.js). Son las mismas rutas que esos
 * guiones calculan, no un patrón: un archivo con otro nombre en esa carpeta sigue contando. Si la carpeta no se puede
 * calcular, ninguna (se cuenta todo, como antes) y se dice por qué: `{ rutas, error }`.
 */
function generadosDelArnes(storyPath) {
  if (!storyPath) return { rutas: [] };
  try {
    const abs = path.resolve(storyPath);
    const { qaDir, qk } = require('../qa-guide.js').qaPlace(abs);
    const { shotsPaths } = require('./mockup-shots.js');
    const shots = shotsPaths(path.join(qaDir, `${qk}-mockup.html`));
    // la constancia del modo de trabajo de la historia y de cada tanda (lib/run-mode.js): la escribe sólo `sync`
    const RM = require('./run-mode.js');
    const constancias = [null, ...RM.tandasDe(abs)].map((tanda) => RM.stampPath({ storyPath: abs, tanda })).filter(Boolean).map((l) => l.file);
    return { rutas: [...Object.values(shots.shots), shots.report, path.join(qaDir, `${path.basename(abs, '.md')}-guia-qa.html`), ...constancias] };
  } catch (e) { return { rutas: [], error: e.message }; }
}

/**
 * ¿`rel` es una firma que escribe el arnés en la carpeta de una constancia del repo (`marker.js runtime-waiver` en
 * `.tycon/runtime-waivers/`, lib/signed-record-folder.js)? Un `.json` hijo directo de la carpeta cuyo nombre es la huella
 * de su contenido, como los escribe `escribir`. Otro archivo ahí, o uno editado a mano, sigue contando (T-1202).
 */
function firmaDelArnes(repoReal, rel) {
  const SRF = require('./signed-record-folder.js');
  const carpeta = path.posix.dirname(rel);
  if (!Object.values(SRF.CARPETAS).includes(carpeta)) return false;
  try {
    const abs = path.join(repoReal, rel);
    if (fs.lstatSync(abs).isSymbolicLink()) return false;
    const texto = fs.readFileSync(abs, 'utf8');
    if (!texto.endsWith('\n')) return false;
    const renglon = texto.slice(0, -1);
    JSON.parse(renglon);
    return path.posix.basename(rel) === SRF.nombreDe(renglon);
  } catch (_) { return false; }
}

/**
 * ¿`rel` (relativa a la carpeta de la ejecución, que está en `prefijo` dentro del repo) es una constancia nueva de un
 * cambio de controles, como la escribe la firma de una persona (`run-base-controls.sh approve`)? Un archivo común, entero
 * y nombrado por su huella (la regla de lib/control-change-prints.js `constanciaEntera`, la misma del camino corto), que
 * el commit de arranque no tenía: una ya guardada y editada después conserva su nombre aunque cambie lo que firma. Un
 * enlace, uno a medias, con otro nombre o cualquier otro archivo de la carpeta sigue contando (T-1722).
 */
function constanciaFirmada(repo, repoReal, baseSha, prefijo, rel) {
  const CCP = require('./control-change-prints.js');
  const enElRepo = `${prefijo}${rel}`;
  if (!CCP.CARPETAS.includes(path.posix.dirname(enElRepo))) return false;
  try {
    const abs = path.join(repoReal, rel);
    if (!fs.lstatSync(abs).isFile() || !CCP.constanciaEntera(enElRepo, fs.readFileSync(abs, 'utf8'))) return false;
  } catch (_) { return false; }
  // nueva: el arranque no la tiene (git contesta que no está); si git no contesta, cuenta
  const t = git(repo, ['ls-tree', '--name-only', '--full-tree', baseSha, '--', enElRepo]);
  return !t.error && lineas(t.out).length === 0;
}

function lockDeclarado(rel, declarados) {
  const base = path.posix.basename(rel);
  const fuentes = LOCK_OF[base];
  if (!fuentes) return false;
  const dir = path.posix.dirname(rel);
  return [...declarados].some((d) => path.posix.dirname(d) === dir && fuentes.some((f) => (f.startsWith('*')
    ? path.posix.basename(d).endsWith(f.slice(1)) : path.posix.basename(d) === f)));
}

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, '-c', 'core.quotePath=false', ...args], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
  if (r.error) return { error: `git no se pudo ejecutar (${r.error.code || r.error.message})` };
  if (r.status !== 0) return { error: `git ${args[0]} salió ${r.status}: ${(r.stderr || '').trim().split('\n')[0]}` };
  return { out: r.stdout };
}
const lineas = (s) => String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

/** ¿El `.gitignore` sólo ganó líneas del propio arranque (las de `.advisors`, comentarios o vacías)? */
function gitignoreDelArranque(repo, baseSha) {
  // las del bloque de `.advisors` y la de `.dashboard/` (pipeline-reports.js computeGitignoreNeeds), comentarios y vacías
  const delArranque = (l) => /\.advisors/.test(l) || /^\+?\s*\.dashboard\/\s*$/.test(l) || /^\+?\s*(#.*)?$/.test(l);
  const d = git(repo, ['diff', '-U0', '--relative', baseSha, '--', '.gitignore']);
  if (d.error) return false;
  const cambios = String(d.out).split('\n').filter((l) => /^[+-](?![+-]{2} )/.test(l));
  if (cambios.length) return cambios.every((l) => l.startsWith('+') && delArranque(l));
  // nuevo, sin rastrear: lo escribió entero el arranque si todas sus líneas son suyas
  try { return fs.readFileSync(path.join(repo, '.gitignore'), 'utf8').split(/\r?\n/).every(delArranque); } catch (_) { return false; }
}

/**
 * @param {object} a
 * @param {string} a.repo            el repo de la ejecución (puede ser una subcarpeta del repo de git)
 * @param {string|null} a.baseSha    el commit de arranque
 * @param {string|null} a.storyPath  la historia (puede vivir en otro repo)
 * @param {string|null} a.startedAt  cuándo arrancó la ejecución (ISO): lo cambiado antes no es suyo
 * @param {string[]} a.registrados   rutas absolutas que pasaron por Edit/Write
 * @param {object[]} a.consola       líneas de console-writes de la sesión ({path, kind})
 * @param {boolean} a.consolaApagada TYCON_NO_RUN_CHANGE=1: el registro de la consola no se escribe
 * @param {string[]} a.consolaProblemas lo que no se pudo leer del registro de la consola
 * @returns {{medido:boolean, motivo:string|null, sobra:string[], previos:string[], borrados:string[], avisos:string[]}}
 */
function computeUndeclared({ repo, baseSha, storyPath, startedAt = null, registrados = [], consola = [], consolaApagada = false, consolaProblemas = [] }) {
  const avisos = consolaProblemas.map((p) => `los borrados por la terminal pueden estar incompletos: ${p}`);
  const repoReal = repo ? real(repo) : null;
  const relDe = (abs) => {
    const r = toPosix(path.relative(repoReal, real(abs)));
    return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : null;
  };
  const borrados = repoReal ? consola.filter((l) => l && l.kind === 'delete' && l.path && relDe(l.path) !== null).map((l) => relDe(l.path) || '.') : [];
  if (consolaApagada) avisos.push('los borrados por la terminal no se registraron (TYCON_NO_RUN_CHANGE=1): no sé si se borró algo por fuera de git');
  for (const b of [...new Set(borrados)]) avisos.push(`borrado por la terminal: ${b}`);
  const noMedido = (motivo) => ({ medido: false, motivo, sobra: [], previos: [], borrados, avisos });
  if (!repo || !fs.existsSync(repo)) return noMedido(`el repo de la ejecución no está (${repo || 'sin ruta en el marcador'})`);
  if (!baseSha) return noMedido('el marcador no tiene el commit de arranque');
  // --relative: rutas contra la carpeta de la ejecución, aunque sea una subcarpeta (y sólo lo de adentro)
  const d = git(repo, ['diff', '--name-only', '--no-renames', '--relative', baseSha, '--']);
  if (d.error) return noMedido(d.error);
  const u = git(repo, ['ls-files', '--others', '--exclude-standard']);
  if (u.error) return noMedido(u.error);
  const cambiados = [...new Set([...lineas(d.out), ...lineas(u.out)].map(toPosix))];

  let content = '';
  if (storyPath) {
    try { content = fs.readFileSync(storyPath, 'utf8'); } catch (e) { return noMedido(`no pude leer la historia ${storyPath} (${e.code || e.message})`); }
  }
  const declarados = new Set([
    ...parseDeclaredFiles(content).filter((f) => !/^\(/.test(f)).map(toPosix),
    ...fileListOf(content),
    ...registrados.map(relDe).filter(Boolean),
  ]);
  const historiaRel = storyPath ? relDe(path.resolve(storyPath)) : null;
  const desde = Date.parse(startedAt || '');
  // un archivo que ya estaba así antes de arrancar: su última escritura es anterior al arranque
  const previo = (f) => {
    if (!Number.isFinite(desde)) return false;
    try { return fs.statSync(path.join(repoReal, f)).mtimeMs < desde; } catch (_) { return false; }
  };
  // la memoria que exporta el cierre antes del commit: la misma regla que la huella de guardar, con el modo del archivo
  const memoria = cambiados.filter((f) => f.startsWith('.engram/') && esPapeleoDeLaHuella(f, modoDe(path.join(repoReal, f))));
  if (memoria.length) avisos.push(`memoria exportada (no cuenta): ${memoria.length} archivo(s)`);
  // lo que generan para esta historia los guiones del arnés (las capturas de la maqueta y su informe, la guía HTML del
  // tester): nadie lo escribe a mano, y pedir declararlo en el File List sólo agrega papeleo
  // (la ruta sin seguir el último tramo, y nunca un enlace: un enlace con el nombre de una captura que apunta a código
  // eximiría al código)
  const relSinSeguir = (abs) => {
    try { if (fs.lstatSync(abs).isSymbolicLink()) return null; } catch (_) { return null; }
    const r = toPosix(path.relative(repoReal, path.join(real(path.dirname(abs)), path.basename(abs))));
    return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : null;
  };
  const gen = generadosDelArnes(storyPath);
  if (gen.error) avisos.push(`no pude calcular lo que el arnés genera para la historia (${gen.error}): todo cuenta`);
  const generados = new Set(gen.rutas.map(relSinSeguir).filter(Boolean));
  const delArnes = cambiados.filter((f) => generados.has(f));
  if (delArnes.length) avisos.push(`generado(s) por el arnés para la historia (no cuenta(n)): ${delArnes.join(', ')}`);
  // las firmas que el arnés escribió en la carpeta de una constancia (la exención en vivo de un criterio)
  const firmas = cambiados.filter((f) => firmaDelArnes(repoReal, f));
  if (firmas.length) avisos.push(`firma(s) escrita(s) por el arnés (no cuenta(n)): ${firmas.join(', ')}`);
  // las constancias de un cambio de controles que escribió la firma de una persona: nadie las edita a mano
  const prefijo = git(repo, ['rev-parse', '--show-prefix']);
  const constancias = prefijo.error ? [] : cambiados.filter((f) => constanciaFirmada(repo, repoReal, baseSha, toPosix(prefijo.out.trim()), f));
  if (prefijo.error) avisos.push(`no pude ubicar la carpeta de la ejecución en su repo (${prefijo.error}): las constancias de cambio de control cuentan`);
  if (constancias.length) avisos.push(`constancia(s) de cambio de control firmada(s) (no cuenta(n)): ${constancias.join(', ')}`);
  const sinDeclarar = cambiados.filter((f) => !f.split('/').includes('.advisors') && f !== historiaRel && !memoria.includes(f) && !generados.has(f) && !firmas.includes(f) && !constancias.includes(f)
    && !declarados.has(f) && !lockDeclarado(f, declarados) && !(path.posix.basename(f) === '.gitignore' && gitignoreDelArranque(repo, baseSha)));
  const previos = sinDeclarar.filter(previo).sort();
  if (previos.length) avisos.push(`ya estaba(n) cambiado(s) antes de arrancar (no cuenta(n) como de esta ejecución): ${previos.join(', ')}`);
  const tocadosPorConsola = new Set(consola.filter((l) => l && l.path).map((l) => relDe(l.path)).filter(Boolean));
  // la troncal que declara el repo en el commit de arranque (main si no declara ninguna): declararla durante la corrida
  // no le afloja el control a esta corrida. Una declarada que no se puede usar no cae a main, se dice
  const troncal = trunkOf(repo, baseSha);
  if (troncal.problem) avisos.push(`no descuento lo que entró por la rama troncal: ${troncal.problem}`);
  else if (troncal.declared && git(repo, ['rev-parse', '--verify', '--quiet', troncal.ref]).error) {
    avisos.push(`no encontré la rama troncal declarada (${troncal.short}) en la copia del remoto: no descuento lo que entró por ella`);
  }
  const deMain = troncal.ref ? entradosPorMain(repo, baseSha, sinDeclarar.filter((f) => !previos.includes(f) && !tocadosPorConsola.has(f)), troncal.ref, avisos) : [];
  if (deMain.length) avisos.push(`entró por ${troncal.name} después del arranque, igual que en ${troncal.short} y sin tocar por la ejecución (no cuenta): ${deMain.join(', ')}`);
  const sobra = sinDeclarar.filter((f) => !previos.includes(f) && !deMain.includes(f)).sort();
  return { medido: true, motivo: null, sobra, previos, borrados, avisos };
}

/**
 * De `candidatos` (rutas relativas a la carpeta de la ejecución, ya sin lo que la ejecución tocó), los que llegaron por
 * la troncal del repo (`MAIN`, la referencia de su copia del remoto; `origin/main` si el repo no declara otra): una tanda
 * que sale de la troncal después de que otra story entró, o que pone su rama al día con ella, ve en el diff contra su
 * arranque los archivos que trajo. Cuenta como de la troncal sólo si la troncal lo cambió después del arranque (el diff
 * entre el ancestro común y la troncal: incluye lo que entró como resolución de un merge, que el log no muestra) y quedó
 * igual que en la troncal: el mismo blob, o borrado en los dos. Lo que tocó un commit creado por la ejecución no se
 * descuenta aunque esté en la troncal. Sin esa referencia, o si git no contesta, no se descuenta nada: se sigue contando.
 */
function entradosPorMain(repo, baseSha, candidatos, MAIN, avisos = []) {
  if (!candidatos.length) return [];
  if (git(repo, ['rev-parse', '--verify', '--quiet', MAIN]).error) return [];
  // Lo que commiteó la propia ejecución no entró por la troncal aunque la troncal ya lo tenga: su rama ya mezclada, o la
  // ejecución trabajando sobre la rama que se usa de troncal. Sin saber qué commiteó, no se descuenta nada.
  const propios = require('./touched-files.js').ownCommitsSince(repo, baseSha);
  if (propios.error) {
    avisos.push(`no descuento nada de la troncal: ${propios.error}`);
    return [];
  }
  if (propios.shas.length) {
    const t = git(repo, ['log', '--no-walk=unsorted', '--no-renames', '--relative', '--name-only', '--format=', ...propios.shas, '--']);
    if (t.error) return [];
    const suyos = new Set(lineas(t.out).map(toPosix));
    candidatos = candidatos.filter((f) => !suyos.has(f));
    if (!candidatos.length) return [];
  }
  const d = git(repo, ['diff', '--name-only', '--no-renames', '--relative', `${baseSha}...${MAIN}`, '--']);
  if (d.error) return [];
  const enMain = new Set(lineas(d.out).map(toPosix));
  const repoReal = real(repo);
  // Lo que la rama ya trajo de main después del arranque: lo que main cambió entre el punto en común del arranque y el
  // de ahora. Un archivo de esa lista igual a lo traído sigue siendo de main aunque main lo vuelva a cambiar, lo revierta
  // o lo borre después (el sello de lo revisado compara igual, con el punto en común). Sin traer nada, la lista es vacía.
  // Con una mezcla de main sin cerrar, el punto de ahora es el de la mezcla: lo que trae ya está en la carpeta.
  const pc = mergeBaseWithOpenMerge(MAIN, (a) => { const r = git(repo, a); return { ok: !r.error, out: r.out, err: r.error }; });
  const mb = pc.error ? { error: pc.error } : { out: pc.sha };
  const mb0 = git(repo, ['merge-base', baseSha, MAIN]);
  // el punto de ahora tiene que venir después del del arranque: si la rama volvió a un main anterior, no trajo nada
  const avanza = !mb.error && !mb0.error && mb.out.trim() && mb.out.trim() !== mb0.out.trim()
    && !git(repo, ['merge-base', '--is-ancestor', mb0.out.trim(), mb.out.trim()]).error;
  const punto = avanza ? mb.out.trim() : null;
  let traido = new Set();
  if (punto) {
    const t = git(repo, ['diff', '--name-only', '--no-renames', '--relative', mb0.out.trim(), punto, '--']);
    if (!t.error) traido = new Set(lineas(t.out).map(toPosix));
  }
  // el blob del archivo como lo guardaría git: un enlace simbólico es el texto de su destino, no el archivo al que apunta
  const blobLocal = (f) => {
    const abs = path.join(repoReal, f);
    let st;
    try { st = fs.lstatSync(abs); } catch (_) { return null; }
    if (!st.isSymbolicLink()) { const h = git(repo, ['hash-object', '--', f]); return h.error ? null : h.out.trim() || null; }
    let destino;
    try { destino = fs.readlinkSync(abs); } catch (_) { return null; }
    const r = spawnSync('git', ['-C', repo, 'hash-object', '--stdin'], { windowsHide: true, encoding: 'utf8', input: destino, timeout: 30000 });
    return !r.error && r.status === 0 ? r.stdout.trim() || null : null;
  };
  // igual a la versión de `ref`: el mismo blob, o borrado en los dos (git tiene que contestar que no está)
  const igualA = (f, ref) => {
    let existe = true;
    try { fs.lstatSync(path.join(repoReal, f)); } catch (_) { existe = false; }
    if (!existe) {
      const t = git(repo, ['ls-tree', '--name-only', ref, '--', f]);
      return !t.error && lineas(t.out).length === 0;
    }
    const local = blobLocal(f);
    const remoto = git(repo, ['rev-parse', '--verify', '--quiet', `${ref}:./${f}`]);
    return !!local && !remoto.error && local === remoto.out.trim();
  };
  return candidatos.filter((f) => (enMain.has(f) && igualA(f, MAIN)) || (traido.has(f) && igualA(f, punto))).sort();
}

/**
 * Las líneas de console-writes de una sesión (con la carpeta del nombre viejo, mientras dure el renombre):
 * `{ lineas, problemas }`. Un archivo que está y no se lee, o una línea rota, va a `problemas`: el aviso del cierre lo
 * dice, para que una lista incompleta no se lea como «no se borró nada más».
 */
function consoleWritesOf(stateDir, sessionId) {
  const sid = String(sessionId || 'sin-sesion').replace(/[^\w.-]/g, '_');
  const dirs = [path.join(stateDir, 'console-writes')];
  const problemas = [];
  try {
    const vieja = require('./legacy-names.js').legacyStatePath(dirs[0]);
    if (vieja && vieja !== dirs[0]) dirs.push(vieja);
  } catch (e) { problemas.push(`no pude saber el nombre viejo del registro (${e.code || e.message})`); }
  const lineas = [];
  for (const d of dirs) {
    const f = path.join(d, `${sid}.jsonl`);
    let texto = '';
    try { texto = fs.readFileSync(f, 'utf8'); } catch (e) {
      if (e.code !== 'ENOENT') problemas.push(`no pude leer ${f} (${e.code || e.message})`);
      continue;
    }
    let rotas = 0;
    for (const l of texto.split('\n')) { try { if (l.trim()) lineas.push(JSON.parse(l)); } catch (_) { rotas++; } }
    if (rotas) problemas.push(`${rotas} línea(s) ilegible(s) en ${f}`);
  }
  return { lineas, problemas };
}

module.exports = { computeUndeclared, consoleWritesOf, fileListOf, gitignoreDelArranque, LOCK_OF };
