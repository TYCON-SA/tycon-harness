'use strict';
/**
 * same-test.js — la decisión «es la misma prueba» cuando cambia el guion de la evidencia en vivo de un criterio.
 *
 * La matriz avisa cuando dos humos verdes del mismo criterio corrieron con guiones distintos: si la prueba sigue
 * siendo la misma lo decide una persona. Esa decisión se anota acá, con su motivo, y la matriz deja de avisar por ese
 * cambio de guion. La anota la coordinadora confirmada y viva, desde su sesión; sin coordinadora viva, el dev desde su
 * terminal, que confirma escribiendo «misma». Un agente que no es la coordinadora no la puede anotar.
 *
 * Vive en el repo, una decisión por archivo (`.tycon/same-test/<historia>-ac<n>-<huella>.json`): viaja con el código,
 * y dos ramas que deciden a la vez no chocan. La decisión vale para ESE cambio de guion (del guion de antes al de
 * después); un tercer guion vuelve a avisar.
 *
 *   node skills/tycon-pipeline/scripts/same-test.js <historia> --ac <n> --from <guion> --to <guion> --reason <texto>
 *
 * `--from` y `--to` son los guiones que nombra el aviso (los primeros 12 caracteres alcanzan; `none` es «sin guion
 * registrado»).
 *
 * LÍMITE HONESTO. Esto apaga un aviso, no un portón: la decisión no cambia ningún veredicto ni la huella de la matriz,
 * y por eso no es una firma del dueño. No hay sello: un agente puede escribir el archivo con su editor, o correr el
 * comando con el id de sesión de la coordinadora en la variable, y el aviso se apaga igual. Lo que queda es el archivo
 * en el repo, con quién dice que lo anotó y su motivo, a la vista en el pedido.
 *
 * En Windows no hay terminal que leer: sin coordinadora viva, el comando corrido por el dev (sin sesión de agente) se
 * vuelve a lanzar en una ventana nueva, como las firmas (lib/runtime-waiver.js, «WINDOWS»), y el dev confirma ahí.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CARPETA = path.join('.tycon', 'same-test');
const SIN_GUION = 'none';
const MIN_PREFIJO = 7;

const carpetaDe = (repoRoot) => path.join(repoRoot, CARPETA);
const sinGuion = (g) => (g == null || g === '' ? SIN_GUION : String(g));

/** ¿El guion del humo (`null` si no tiene) es el que nombra la decisión (completo, o su comienzo de 7 o más)? */
function esGuion(nombrado, guion) {
  const n = sinGuion(nombrado);
  const g = sinGuion(guion);
  if (n === SIN_GUION || g === SIN_GUION) return n === g;
  return n.length >= MIN_PREFIJO && g.startsWith(n);
}

/** Las decisiones anotadas para una historia: `[{ story, ac, from, to, reason, by, ts }]`. Un archivo ilegible no cuenta. */
function decisiones(repoRoot, story) {
  if (!repoRoot) return [];
  let nombres = [];
  try { nombres = fs.readdirSync(carpetaDe(repoRoot)).filter((n) => n.endsWith('.json')); } catch (_) { return []; }
  const out = [];
  for (const n of nombres.sort()) {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(carpetaDe(repoRoot), n), 'utf8'));
      if (d && String(d.story) === String(story) && Number.isInteger(d.ac) && typeof d.reason === 'string' && d.reason.trim()) out.push(d);
    } catch (_) { /* ilegible: no cuenta */ }
  }
  return out;
}

/** ¿Hay una decisión que da por la misma prueba el paso del guion `antes` al guion `despues` en el criterio `ac`? */
function decidida(lista, ac, antes, despues) {
  return (lista || []).some((d) => d.ac === ac && esGuion(d.from, antes) && esGuion(d.to, despues));
}

/**
 * Quién puede anotar: `{ by: 'coordinadora'|'dev' }` o `{ error }`. `sesion`: la de quien corre el comando; `coordinadora`:
 * la sesión de la coordinadora confirmada y viva, o null; `terminal`: si hay una persona en una terminal real.
 */
function quienAnota({ sesion, coordinadora, terminal }) {
  if (coordinadora) {
    if (sesion && sesion === coordinadora) return { by: 'coordinadora' };
    return { error: 'hay una coordinadora viva: esta decisión la anota ella, desde su sesión' };
  }
  if (terminal) return { by: 'dev' };
  return { error: 'sin coordinadora viva, la anota el dev desde su terminal (el agente no puede)' };
}

/** Escribe la decisión y devuelve la ruta del archivo. */
function anotar(repoRoot, { story, ac, from, to, reason, by, session = null, ts = new Date().toISOString() }) {
  const d = { story: String(story), ac, from: sinGuion(from), to: sinGuion(to), reason: String(reason).trim(), by, ...(session ? { session } : {}), ts };
  const huella = crypto.createHash('sha256').update(JSON.stringify([d.story, d.ac, d.from, d.to])).digest('hex').slice(0, 12);
  fs.mkdirSync(carpetaDe(repoRoot), { recursive: true });
  const archivo = path.join(carpetaDe(repoRoot), `${String(story).replace(/[^\w.-]/g, '_')}-ac${ac}-${huella}.json`);
  fs.writeFileSync(archivo, `${JSON.stringify(d, null, 2)}\n`, 'utf8');
  return archivo;
}

/** Los argumentos del comando: `{ ac, from, to, reason }` o `{ error }`. */
function leerArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!['--ac', '--from', '--to', '--reason'].includes(a)) return { error: `opción desconocida: ${a}` };
    if (i + 1 >= argv.length) return { error: `${a} pide un valor` };
    o[a.slice(2)] = argv[++i];
  }
  const ac = Number(o.ac);
  if (!Number.isInteger(ac) || ac < 1) return { error: '--ac es el número del criterio (1, 2, …)' };
  for (const k of ['from', 'to']) {
    const g = o[k];
    if (!g) return { error: `falta --${k} (el guion que nombra el aviso, o «none»)` };
    if (g !== SIN_GUION && g.length < MIN_PREFIJO) return { error: `--${k}: el guion va con ${MIN_PREFIJO} caracteres o más` };
  }
  if (!o.reason || !o.reason.trim()) return { error: 'falta --reason: por qué es la misma prueba' };
  return { ac, from: o.from, to: o.to, reason: o.reason };
}

/** La ruta del comando, para el uso y para el aviso de la matriz. */
const COMANDO = path.join(__dirname, '..', 'same-test.js');

/**
 * `same-test.js <historia> --ac <n> --from <guion> --to <guion> --reason <texto>`. Sale 0 anotada, 1 si no puede
 * anotarla quien la pide, 2 por uso.
 */
function cmd(argv = []) {
  const uso = `  uso: node ${COMANDO} <historia> --ac <n> --from <guion> --to <guion> --reason <texto>`;
  const [storyArg, ...resto] = argv;
  if (!storyArg || storyArg.startsWith('--')) { console.error('same-test: falta la historia (su ruta, primero)'); console.error(uso); process.exit(2); }
  const a = leerArgs(resto);
  if (a.error) { console.error(`same-test: ${a.error}`); console.error(uso); process.exit(2); }
  const storyPath = path.resolve(storyArg);
  let texto = null;
  try { texto = fs.readFileSync(storyPath, 'utf8'); } catch (e) { console.error(`same-test: no pude leer la historia ${storyPath} (${(e && e.code) || e})`); process.exit(2); }
  // el número como lo lee la matriz (su frontmatter, o el nombre del archivo)
  const f = texto.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const sid = require('./evidence-key.js').storyIdFrom(f ? f[1] : '', storyPath);
  const repoRoot = require('./evidence-config.js').discoverRepoRoot(storyPath);
  if (!repoRoot) { console.error(`same-test: no encuentro el repo de ${storyPath}`); process.exit(2); }
  const os = require('os');
  let coordinadora = null;
  try { coordinadora = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signature-list.js')).coordinadoraViva(os.homedir()); } catch (_) { coordinadora = null; }
  const waiver = require('./runtime-waiver.js');
  const sesion = process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_SESSION_ID || null;
  // Windows: el dev confirma en una ventana nueva que abre el mismo comando. Una sesión de agente no la abre: sin
  // coordinadora viva, la decisión es del dev.
  if (!coordinadora && !sesion && waiver.esWindows() && process.env[waiver.MARCA_VENTANA] !== '1') {
    console.error('🪟 Abro una ventana nueva para confirmar que es la misma prueba: seguí ahí.');
    const v = waiver.abrirVentana({ script: COMANDO, args: [storyPath, ...resto], titulo: 'Es la misma prueba' });
    if (v.estado === 'vencida' || v.estado === 'no-abrio') { console.error(`🔒 same-test: ${waiver.porQueNoFirmoLaVentana(v)}. No se anotó nada.`); process.exit(1); }
    process.exit(v.codigo === 0 ? 0 : (v.codigo || 1));
  }
  // dentro de la ventana, anotarse antes de preguntarle a Windows por la consola: si el plazo vence, el de afuera la cierra
  if (waiver.esWindows() && process.env[waiver.MARCA_VENTANA] === '1') waiver.dentroDeLaVentana();
  const terminal = !sesion && waiver.hasTty();
  const q = quienAnota({ sesion, coordinadora, terminal });
  if (q.error) { console.error(`🔒 same-test: ${q.error}. No se anotó nada.`); process.exit(1); }
  if (q.by === 'dev') {
    let resp = '';
    try {
      resp = waiver.promptTty(`AC#${a.ac} de ${sid}: el guion pasó de ${a.from} a ${a.to}.\nMotivo: ${a.reason}\nEscribí «misma» si es la misma prueba: `);
    } catch (e) { console.error(`🔒 same-test: ${(e && e.message) || e}. No se anotó nada.`); process.exit(1); }
    if (resp.trim().toLowerCase() !== 'misma') { console.error('same-test: no se confirmó. No se anotó nada.'); process.exit(1); }
  }
  const archivo = anotar(repoRoot, { story: sid, ac: a.ac, from: a.from, to: a.to, reason: a.reason, by: q.by, session: q.by === 'coordinadora' ? sesion : null });
  console.log(`anotada: AC#${a.ac} de ${sid}, del guion ${a.from} al ${a.to}, es la misma prueba (${q.by}). Queda en ${path.relative(repoRoot, archivo)}; commitealo con la historia.`);
}

module.exports = { CARPETA, SIN_GUION, COMANDO, esGuion, decisiones, decidida, quienAnota, anotar, leerArgs, cmd };
