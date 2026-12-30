'use strict';
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * risk-by-content.js — el riesgo alto por el contenido del cambio, en sombra (@story-10.36, T-905).
 *
 * Hoy el riesgo alto de una ruta lo decide primero la lista de seis palabras (`auth`, `security`, `payment`, `crypto`,
 * `secret`, `credential`: `RE_RUTA_SENSIBLE` de topics.js, la regla `rutas-sensibles` de risk-paths.js). Este módulo le
 * pide además a un modelo su juicio sobre el diff del cambio y anota los dos, para que el dueño decida con el número si
 * la lista se apaga.
 *
 *   pedirJuicio({ repo, origen, rutas })  → lanza al juez aparte y vuelve en el acto: no demora la decisión. Lo llaman
 *       `computeDelicate` de pipeline-risk.js (origen `historia`: la base contra la punta), el carril corto al abrirse,
 *       `riesgoConLaRama` de adhoc-list.js (origen `carril`: lo preparado de sus archivos), y el freno de guardar con
 *       cada commit del carril que pasa, save-brake.js (origen `guardado`: lo ya editado de sus archivos contra la
 *       punta, con los nuevos que git todavía no sigue). El juicio se anota en el registro aunque el proceso que lo
 *       pidió ya haya terminado. Nunca tira.
 *   juzgar({ diff, estado, juez })        → `{ huella, veredicto, causa, motivo }`. Lo guardado por la huella del
 *       contenido se contesta sin llamar al modelo; una falla, un veredicto ilegible, el tope de tiempo o un diff más
 *       grande que el tope cuentan como riesgo alto con su causa aparte, y no se guardan.
 *   riesgoConModo(files, opciones, { modo, juicio }) → la regla de riesgo con el modo: en `sombra`, la de hoy; en
 *       `decide`, sin las seis palabras y con el veredicto del modelo (una falla, alto). Una ruta que la regla pregunta
 *       y no está en el diff que juzgó el modelo la sigue decidiendo la lista de seis palabras.
 *   report({ estado, dias })             → las cuatro cuentas (los dos, sólo la lista, sólo el modelo, ninguno), las
 *       fallas aparte y hasta diez huellas de cada desacuerdo con sus rutas.
 *
 * El registro guarda la huella, las rutas y los veredictos; nunca el texto del diff, y lo guardado por la huella es el
 * veredicto solo, sin el motivo del modelo (podría citar el diff). El registro se aparta pasados 2 MB y el informe lee el
 * actual y el anterior. Lo que no se puede anotar va al registro de fallas del arnés. Al juez le llega sólo el diff que da
 * git, entre marcas de dato (risk-judge.workflow.js): ningún argumento, historia ni mensaje del agente.
 *
 * Desde la línea de comandos:
 *   node risk-by-content.js report [--json] [--days N]
 *   node risk-by-content.js judge --args-file <archivo>   (el proceso aparte que lanza `pedirJuicio`)
 *
 * Se apaga con el interruptor `switches.risk_shadow: off`, en el perfil del equipo o en el archivo de la máquina (de
 * fábrica, encendida): apagada, la sombra no pide juicios ni anota nada. El interruptor no vale en `decide`: ahí el juicio
 * es la decisión. Ninguna variable de entorno la apaga ni le cambia el juez. Fuera de una sesión de Claude Code o de
 * Codex, bajo `node --test`, en la CI o con la casa o el repo en la carpeta temporal no se lanza al modelo de verdad: sólo con el juez de las pruebas, que la prueba pone en su propio
 * proceso con `ponerJuezDePrueba(<módulo que exporta async (diff) => ({ veredicto, motivo })>)`. Sus juicios quedan
 * marcados como de prueba y el informe no los cuenta.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { whileHeld } = require('./held-file.js');

// `sombra`: la decisión es de la lista y el modelo sólo se anota. `decide`: el modelo reemplaza a la lista. Pasar a
// `decide` es un pedido de una línea, con la firma del dueño, después de la sombra.
const MODO = 'sombra';
const MODOS = Object.freeze(['sombra', 'decide']);
const VEREDICTOS = Object.freeze(['alto', 'normal']);
// el modelo del juez: una sola llamada corta por cambio
const MODELO = 'sonnet';
// el diff viaja al corredor en una variable de ambiente: Windows topa cada una en 32.767 caracteres y Linux en 128 KB.
// Más grande que esto, sin juzgar (lo que deja lugar para el resto del pedido)
const TOPE_DEL_DIFF = process.platform === 'win32' ? 28 * 1024 : 100 * 1024;
// el juez es una sola llamada; el tope sólo corta un corredor colgado
const ESPERA_DEL_JUEZ_MS = 5 * 60 * 1000;
// los desacuerdos que muestra el informe, de cada lado
const DESACUERDOS_A_MOSTRAR = 10;
const GUION_DEL_JUEZ = path.join(__dirname, '..', 'risk-judge.workflow.js');

const carpetaDe = (estado) => path.join(estado, 'risk-by-content');
const archivoDelRegistro = (estado) => path.join(carpetaDe(estado), 'registro.jsonl');

function estadoPorDefecto() {
  return require('./state-dir.js').stateDir();
}

/** El diff como se compara: renglones con `\n`, sin los `index` (dicen el id del objeto, no el cambio) ni espacios al final. */
function normalizarDiff(diff) {
  return String(diff || '').replace(/\r\n?/g, '\n').split('\n').filter((l) => !/^index [0-9a-f]+\.\.[0-9a-f]+/.test(l))
    .join('\n').trimEnd();
}

/** La huella del contenido: sha256 del diff normalizado. */
function huellaDe(diff) {
  return crypto.createHash('sha256').update(normalizarDiff(diff)).digest('hex');
}

/** ¿La lista de seis palabras marca alguna de las rutas? `'alto'` o `'normal'`. */
function loQueDiceLaLista(rutas) {
  const { RE_RUTA_SENSIBLE } = require('./risk-paths.js');
  const { slashPath } = require('./path-resolver.js');
  return (rutas || []).some((r) => RE_RUTA_SENSIBLE.test(slashPath(String(r)))) ? 'alto' : 'normal';
}

// ── lo guardado por huella ────────────────────────────────────────────────────────────────────────────────────────────

const archivoGuardado = (estado, huella) => path.join(carpetaDe(estado), 'por-huella', `${huella}.json`);

function leerGuardado(estado, huella) {
  try {
    const g = JSON.parse(fs.readFileSync(archivoGuardado(estado, huella), 'utf8'));
    return g && VEREDICTOS.includes(g.veredicto) ? g : null;
  } catch (_) { return null; }
}

function escribirDeUnaVez(archivo, texto) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, texto);
  fs.renameSync(tmp, archivo);
}

/**
 * Sólo un veredicto del modelo se guarda: una falla vuelve a pedir el juicio la próxima vez. Se guarda el veredicto
 * solo, sin el motivo: el motivo lo escribe el modelo y podría citar el diff, que nunca queda en disco.
 */
function guardar(estado, huella, r) {
  if (!r || !VEREDICTOS.includes(r.veredicto)) return;
  try { escribirDeUnaVez(archivoGuardado(estado, huella), `${JSON.stringify({ veredicto: r.veredicto })}\n`); } catch (_) { /* sin guardar: la próxima vez se vuelve a pedir */ }
}

// ── el juicio ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function conTope(promesa, ms) {
  let t;
  const vence = new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error(`el juez no contestó en ${Math.round(ms / 1000)} s`), { tope: true })), ms); });
  return Promise.race([promesa, vence]).finally(() => clearTimeout(t));
}

/**
 * El juicio de un diff: `{ huella, veredicto: 'alto' | 'normal', causa: null | 'falla' | 'grande', motivo, guardado }`.
 * `juez`: `async (diff) => ({ veredicto, motivo })` o `{ sinModelo }`. Nunca tira.
 */
async function juzgar({ diff, estado, juez, tope = TOPE_DEL_DIFF, espera = ESPERA_DEL_JUEZ_MS }) {
  const normal = normalizarDiff(diff);
  const huella = huellaDe(diff);
  if (Buffer.byteLength(normal, 'utf8') > tope) {
    return { huella, veredicto: 'alto', causa: 'grande', motivo: `sin juzgar: grande (más de ${tope} bytes)`, guardado: false };
  }
  const ya = estado ? leerGuardado(estado, huella) : null;
  if (ya) return { huella, veredicto: ya.veredicto, causa: null, motivo: 'guardado por la huella', guardado: true };
  let r;
  try { r = await conTope(Promise.resolve().then(() => juez(normal)), espera); } catch (e) {
    return { huella, veredicto: 'alto', causa: 'falla', motivo: `alto por falla: ${String((e && e.message) || e).split('\n')[0].slice(0, 200)}`, guardado: false };
  }
  if (!r || !VEREDICTOS.includes(r.veredicto)) {
    const por = r && r.sinModelo ? r.sinModelo : `contestó ${JSON.stringify(r && r.veredicto !== undefined ? r.veredicto : r).slice(0, 60)}, fuera de alto o normal`;
    return { huella, veredicto: 'alto', causa: 'falla', motivo: `alto por falla: ${por}`, guardado: false };
  }
  if (estado) guardar(estado, huella, r);
  return { huella, veredicto: r.veredicto, causa: null, motivo: String(r.motivo || '').slice(0, 500), guardado: false };
}

/**
 * El juez de verdad: workflow-lite.js corre risk-judge.workflow.js con la lista de corredores de la organización, como el
 * juez del cambio al plan (plan-review.js `juezPorElCorredor`). `{ veredicto, motivo }` o `{ sinModelo }`. Nunca tira.
 */
function juezPorElCorredor({ carpeta, repo = null, modelo = MODELO, espera = ESPERA_DEL_JUEZ_MS } = {}) {
  return async (diff) => {
    try {
      const pedido = crypto.randomBytes(16).toString('hex');
      fs.mkdirSync(carpeta, { recursive: true });
      barrerJuez(carpeta, espera);
      const argsFile = path.join(carpeta, `${pedido}.args.json`);
      const out = path.join(carpeta, `${pedido}.resultado.json`);
      escribirDeUnaVez(argsFile, `${JSON.stringify({ pedido, model: modelo, diff })}\n`);
      try {
        const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'workflow-lite.js'), GUION_DEL_JUEZ, '--args-file', argsFile, '--out', out],
          { cwd: repo && fs.existsSync(repo) ? repo : carpeta, encoding: 'utf8', timeout: espera, windowsHide: true });
        let res;
        try { res = JSON.parse(fs.readFileSync(out, 'utf8')); } catch (_) {
          const causa = String((r.error && r.error.message) || r.stderr || '').trim().split('\n').filter(Boolean).pop();
          return { sinModelo: `el corredor no dejó su respuesta${causa ? ` (${causa.slice(0, 200)})` : ''}` };
        }
        if (res && res.corredor && res.corredor.de_prueba) return { sinModelo: 'contestó el corredor de prueba (TYCON_WFLITE_AGENT_CMD), que no es un modelo' };
        if (!res || res.pedido !== pedido) return { sinModelo: 'la respuesta no es la de este pedido' };
        if (!res.juzgado) return { sinModelo: res.motivo || 'el modelo no juzgó' };
        return { veredicto: res.veredicto, motivo: res.motivo };
      } finally {
        for (const f of [argsFile, out]) { try { fs.rmSync(f, { force: true }); } catch (_) { /* ya no estaba */ } }
      }
    } catch (e) {
      return { sinModelo: `no pude lanzar al juez (${String((e && e.message) || e).split('\n')[0]})` };
    }
  };
}

/**
 * Borra de la carpeta del juez los pedidos y las respuestas más viejos que la espera del juez y un minuto: los de un
 * juicio cuyo proceso murió antes de borrarlos (judge-now cortado por su tope). El pedido lleva el diff, que no queda en
 * disco. Devuelve cuántos borró. Nunca tira.
 */
function barrerJuez(carpeta, espera = ESPERA_DEL_JUEZ_MS, ahora = Date.now()) {
  let borrados = 0;
  let nombres = [];
  try { nombres = fs.readdirSync(carpeta); } catch (_) { return 0; }
  for (const n of nombres) {
    if (!/\.(args|resultado)\.json$/.test(n)) continue;
    const f = path.join(carpeta, n);
    try {
      if (ahora - fs.statSync(f).mtimeMs <= espera + 60 * 1000) continue;
      fs.rmSync(f, { force: true });
      borrados += 1;
    } catch (_) { /* lo borró otro, o no se pudo: lo intenta el próximo */ }
  }
  return borrados;
}

// ── el diff de git ────────────────────────────────────────────────────────────────────────────────────────────────────

// lo que se lee de un diff: más que esto ya es más grande que cualquier tope del juez
const LECTURA_DEL_DIFF = 16 * 1024 * 1024;

/** git sin el entorno de otro repo: `{ out }`, `{ grande: true }` si la salida no entra, o `{ falla }`. */
// La salida no depende de la configuración de git de la máquina (prefijos, comillas de las rutas, rutas relativas,
// algoritmo, contexto) y las rutas son literales, no comodines: el mismo cambio da la misma huella en cualquier máquina.
// `diff.orderFile` en /dev/null: un archivo de orden de la máquina cambiaría el orden de los archivos del diff, y con él
// la huella (vacío no vale: git lo lee como un archivo sin nombre y sale con error; Git for Windows lee /dev/null como nul)
const GIT_FIJO = ['-c', 'core.quotepath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false',
  '-c', 'diff.srcPrefix=a/', '-c', 'diff.dstPrefix=b/', '-c', 'diff.orderFile=/dev/null', '--literal-pathspecs'];
// `--submodule=short`: un submódulo es un bloque `diff --git` como los demás, aunque la máquina pida su historia
const DIFF_FIJO = ['--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-relative',
  '--diff-algorithm=myers', '--unified=3', '--submodule=short'];

// `vale`: las salidas de git que no son una falla (`diff --no-index` sale 1 cuando hay diferencias)
function gitDe(repo, args, { vale = [0], tope = 30000 } = {}) {
  // sin candados opcionales: `git diff HEAD` refresca el índice y tomaría .git/index.lock, y el juicio del guardado
  // corre al lado del commit que lo pidió
  // con los objetos de verdad: sin reemplazos ni injertos, que mostrarían otro contenido que el que sale (T-1889)
  const { objetosDeVerdad, runGit } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js'));
  const env = objetosDeVerdad(null, { GIT_OPTIONAL_LOCKS: '0' });
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  const r = runGit(repo, [...GIT_FIJO, ...args], { env, timeout: tope, maxBuffer: LECTURA_DEL_DIFF });
  if (r.error && r.error.code === 'ENOBUFS') return { grande: true };
  if (r.error) return { falla: r.timedOut ? `git tardó más de ${Math.round(tope / 1000)} s` : r.err };
  if (!vale.includes(r.status)) return { falla: r.err.split('\n').pop() || `git salió ${r.status}` };
  return { out: r.raw };
}

/** La base de la historia: donde la punta se separó de main (la remota primero). null si no hay. */
function baseDeLaHistoria(repo) {
  for (const rama of ['origin/main', 'main', 'origin/master', 'master']) {
    const b = gitDe(repo, ['merge-base', 'HEAD', rama]).out;
    if (b && b.trim()) return b.trim();
  }
  return null;
}

const ORIGENES = Object.freeze(['historia', 'carril', 'guardado']);

/**
 * El diff de un enlace simbólico nuevo como lo escribe git (su contenido es el destino), o null si `f` no es un enlace.
 * `diff --no-index` sigue el enlace, y a uno que apunta a una carpeta no le da salida.
 */
function enlaceNuevo(repo, f) {
  let destino;
  try {
    if (!fs.lstatSync(path.join(repo, f)).isSymbolicLink()) return null;
    destino = fs.readlinkSync(path.join(repo, f));
  } catch (_) { return null; }
  return { out: `diff --git a/${f} b/${f}\nnew file mode 120000\n--- /dev/null\n+++ b/${f}\n@@ -0,0 +1 @@\n+${destino}\n\\ No newline at end of file\n` };
}

// los escapes de una ruta entre comillas de git (los de C; con core.quotepath=false, sólo los caracteres de control,
// las comillas y la barra invertida van escapados)
const ESCAPES_DE_GIT = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };

/** Una ruta entre comillas de git desde `i` (la comilla de apertura): `{ ruta, fin }` (fin: después de la de cierre), o null. */
function rutaEntreComillas(s, i) {
  const bytes = [];
  for (let k = i + 1; k < s.length; k++) {
    // por carácter, no por unidad de UTF-16: uno fuera del plano básico son dos unidades
    const c = String.fromCodePoint(s.codePointAt(k));
    if (c === '"') return { ruta: Buffer.from(bytes).toString('utf8'), fin: k + 1 };
    if (c !== '\\') { bytes.push(...Buffer.from(c, 'utf8')); k += c.length - 1; continue; }
    const e = s[++k];
    if (/[0-7]/.test(e || '')) { bytes.push(parseInt(s.slice(k, k + 3), 8)); k += 2; } else if (e in ESCAPES_DE_GIT) bytes.push(ESCAPES_DE_GIT[e]); else return null;
  }
  return null;
}

/**
 * Las rutas de un diff de git, en su orden, de los encabezados `diff --git a/<ruta> b/<ruta>`: con --no-renames los dos
 * lados nombran la misma ruta, sin comillas o entre comillas los dos. null si un encabezado no se lee así.
 */
function rutasDe(diff) {
  const rutas = [];
  for (const linea of String(diff || '').split('\n')) {
    if (!linea.startsWith('diff --git ')) continue;
    const resto = linea.slice('diff --git '.length);
    let ruta = null;
    if (resto.startsWith('"')) {
      const a = rutaEntreComillas(resto, 0);
      const b = a && resto[a.fin] === ' ' && resto[a.fin + 1] === '"' ? rutaEntreComillas(resto, a.fin + 1) : null;
      if (b && b.fin === resto.length && a.ruta.startsWith('a/') && b.ruta === `b/${a.ruta.slice(2)}`) ruta = a.ruta.slice(2);
    } else if (resto.length % 2 === 1) {
      const mitad = (resto.length - 1) / 2;
      const a = resto.slice(0, mitad);
      if (a.startsWith('a/') && resto[mitad] === ' ' && resto.slice(mitad + 1) === `b/${a.slice(2)}`) ruta = a.slice(2);
    }
    if (ruta === null) return null;
    rutas.push(ruta);
  }
  return rutas;
}

/**
 * Lo que da git para el cambio: `{ diff, rutas }`, o `{ motivo, causa }` si no se pudo leer (`causa`: `grande` si no
 * entra en lo que se lee, `falla` si no). `historia`: la base contra la punta. `carril`: lo preparado (`--cached`) de
 * sus rutas. `guardado`: lo editado de sus rutas contra la punta, preparado o no, y después los archivos nuevos que git
 * todavía no sigue, uno por uno contra la nada y en el orden de git (un commit que prepara y guarda en el mismo comando
 * pasa por el freno antes de preparar). `desde`: la punta del momento del pedido; el juez corre aparte y el commit que
 * lo pidió puede terminar antes, y contra esa punta el cambio ya guardado se ve igual. Una carpeta nueva que es otro
 * repo de git no es contenido de este repo y no entra. Las rutas salen del mismo diff.
 */
function diffDeGit({ repo, origen, rutas = [], desde = null }) {
  const opciones = DIFF_FIJO;
  let rango;
  if (origen === 'historia') {
    const base = baseDeLaHistoria(repo);
    if (!base) return { motivo: 'sin base contra main', causa: 'falla' };
    rango = [base, 'HEAD'];
  } else if (origen === 'carril') {
    rango = ['--cached'];
  } else if (origen === 'guardado') {
    rango = [typeof desde === 'string' && /^[0-9a-f]{40,64}$/.test(desde) ? desde : 'HEAD'];
  } else {
    return { motivo: `origen desconocido: ${origen}`, causa: 'falla' };
  }
  const delCarril = origen !== 'historia' && rutas.length ? ['--', ...rutas] : [];
  const lista = (o) => String(o || '').split('\0').filter(Boolean);
  // En el guardado, los archivos nuevos se leen ANTES que lo cambiado: el commit que lo pidió puede terminar en el medio.
  // Leídos después, uno que el commit agregó entre las dos lecturas no estaba en lo cambiado (todavía no lo seguía git) ni
  // en los nuevos (ya lo sigue): el juicio no veía nada y callaba. Leídos antes, está en los nuevos y, si el commit ganó,
  // también en lo cambiado: entra una sola vez
  const nuevos = origen === 'guardado' ? gitDe(repo, ['ls-files', '--others', '--exclude-standard', '-z', ...(delCarril.length ? delCarril : ['--'])]) : null;
  // las rutas salen del mismo diff: leídas aparte, un commit que termina entre las dos lecturas deja el diff con el
  // archivo y las rutas sin él, y el juicio se anota sin archivos (en Windows cada llamada a git tarda y pasa seguido)
  const diff = gitDe(repo, ['diff', ...opciones, ...rango, ...delCarril]);
  if (diff.grande) {
    // lo que no entra se dice con sus rutas: los nombres separados por NUL, sin comillas ni recortes
    const nombres = gitDe(repo, ['diff', ...opciones, '--name-only', '-z', ...rango, ...delCarril]);
    return { motivo: `sin juzgar: grande (el diff pasa de ${LECTURA_DEL_DIFF} bytes)`, causa: 'grande', rutas: lista(nombres.out) };
  }
  if (diff.out === undefined) return { motivo: `git no dio el diff (${diff.falla || 'sin salida'})`, causa: 'falla' };
  const rutasDelDiff = rutasDe(diff.out);
  if (!rutasDelDiff) return { motivo: 'git dio un diff con un encabezado que no se lee', causa: 'falla' };
  if (origen !== 'guardado') return { diff: diff.out, rutas: sinRepetir(rutasDelDiff) };
  if (nuevos.out === undefined) return { motivo: `git no dio los archivos nuevos (${nuevos.falla || 'la salida no entra'})`, causa: nuevos.grande ? 'grande' : 'falla' };
  let texto = diff.out;
  const nuevosLeidos = [];
  // lo cambiado ya lo trae (el commit ganó entre las lecturas): no se repite
  const enLoCambiado = (f) => rutasDelDiff.includes(f) || `\n${diff.out}`.includes(`\ndiff --git a/${f} b/${f}\n`);
  // git nombra un repo anidado como su carpeta, con la barra al final: no es un archivo de este repo
  const archivosNuevos = lista(nuevos.out).filter((f) => !f.endsWith('/') && !enLoCambiado(f));
  for (const f of archivosNuevos) {
    const d = enlaceNuevo(repo, f) || gitDe(repo, ['diff', ...opciones, '--no-index', '--', '/dev/null', f], { vale: [0, 1] });
    if (d.grande || Buffer.byteLength(texto, 'utf8') + Buffer.byteLength(d.out || '', 'utf8') > LECTURA_DEL_DIFF) {
      return { motivo: `sin juzgar: grande (el diff pasa de ${LECTURA_DEL_DIFF} bytes)`, causa: 'grande', rutas: [...rutasDelDiff, ...archivosNuevos] };
    }
    // `--no-index` sale 1 también por error (un archivo que ya no está): un archivo nuevo siempre da su encabezado, y
    // sin salida es una falla, no un archivo que el modelo vio
    if (!d.out) return { motivo: `git no dio el diff de ${f} (${d.falla || 'sin salida'})`, causa: 'falla' };
    texto += d.out;
    nuevosLeidos.push({ ruta: f, diff: d.out });
  }
  return enElOrdenDeGit(diff.out, rutasDelDiff, nuevosLeidos);
}

/**
 * Lo editado y los archivos nuevos en un solo diff, archivo por archivo en el orden de las rutas de git (por bytes),
 * como lo da `git diff` después del commit: el mismo cambio tiene el mismo diff y la misma huella gane el commit o el
 * juez. Con `--no-renames` cada archivo de lo editado es un bloque `diff --git`, en el orden de sus nombres; si no
 * coinciden, los nuevos van al final.
 */
function enElOrdenDeGit(editado, rutas, nuevos) {
  const bloques = String(editado || '').split(/^(?=diff --git )/m).filter(Boolean);
  if (bloques.length !== rutas.length) {
    return { diff: editado + nuevos.map((n) => n.diff).join(''), rutas: sinRepetir([...rutas, ...nuevos.map((n) => n.ruta)]) };
  }
  const todos = [...rutas.map((r, i) => ({ ruta: r, diff: bloques[i] })), ...nuevos];
  todos.sort((a, b) => Buffer.compare(Buffer.from(a.ruta, 'utf8'), Buffer.from(b.ruta, 'utf8')));
  return { diff: todos.map((x) => x.diff).join(''), rutas: sinRepetir(todos.map((x) => x.ruta)) };
}

// un archivo que cambia de tipo (de archivo a enlace) son dos bloques con la misma ruta: la ruta va una vez
const sinRepetir = (rutas) => [...new Set(rutas)];

// ── el registro y el informe ──────────────────────────────────────────────────────────────────────────────────────────

// el tope del registro: pasado, el registro se renombra a registro.1.jsonl (pisando el que haya) y se empieza otro.
// El informe lee los dos: con unos 300 bytes por renglón, son miles de juicios, más que los días que mira
const TOPE_DEL_REGISTRO = 2 * 1024 * 1024;
const archivoDelRegistroAnterior = (estado) => path.join(carpetaDe(estado), 'registro.1.jsonl');

/**
 * Aparta el registro si pasó el tope. Primero lo renombra a un nombre propio de este proceso, y recién ahí mira su
 * tamaño: si dos procesos lo ven lleno a la vez, el segundo se lleva el registro nuevo, chico, que acaba de empezar el
 * primero. Ése no pisa al anterior: sus renglones vuelven al registro. Si el segundo paso falla (el anterior abierto
 * en Windows, el proceso que muere entre los dos), el apartado queda con su nombre propio: leerRegistro lo lee igual y
 * el próximo apartado lo recoge.
 */
function apartarSiPasoElTope(estado, tope) {
  const archivo = archivoDelRegistro(estado);
  try { if (fs.statSync(archivo).size < tope) return; } catch (_) { return; }
  const propio = `${archivo}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.apartando`;
  try { fs.renameSync(archivo, propio); } catch (_) { return; /* lo apartó otro proceso */ }
  try {
    if (fs.statSync(propio).size >= tope) { fs.renameSync(propio, archivoDelRegistroAnterior(estado)); return; }
    fs.appendFileSync(archivo, fs.readFileSync(propio));
    fs.rmSync(propio, { force: true });
  } catch (_) { /* queda el apartado con su nombre propio: lo lee leerRegistro y lo recoge el próximo */ }
}

/** Los apartados que no llegaron a su lugar, del más viejo al más nuevo. */
function apartadosSueltos(estado) {
  try {
    const dir = carpetaDe(estado);
    return fs.readdirSync(dir).filter((n) => /^registro\.jsonl\.\d+\.[0-9a-f]+\.apartando$/.test(n)).map((n) => path.join(dir, n))
      .map((f) => { try { return [f, fs.statSync(f).mtimeMs]; } catch (_) { return null; } }).filter(Boolean)
      .sort((a, b) => a[1] - b[1]).map(([f]) => f);
  } catch (_) { return []; }
}

/**
 * Un apartado suelto sin renglones nuevos hace más de un minuto (el renombre no cambia su hora: cuenta desde su último
 * renglón) es de un proceso que ya no lo mueve. Si pasa el tope, es el anterior; si no, sus renglones vuelven al
 * registro: un suelto chico nunca pisa al anterior.
 */
function recogerSueltos(estado, tope, ahora = Date.now()) {
  for (const f of apartadosSueltos(estado)) {
    try {
      const st = fs.statSync(f);
      if (ahora - st.mtimeMs <= 60 * 1000) continue;
      if (st.size >= tope) { fs.renameSync(f, archivoDelRegistroAnterior(estado)); continue; }
      fs.appendFileSync(archivoDelRegistro(estado), fs.readFileSync(f));
      fs.rmSync(f, { force: true });
    } catch (_) { /* lo intenta el próximo */ }
  }
}

function anotar(estado, entrada, { tope = TOPE_DEL_REGISTRO } = {}) {
  const archivo = archivoDelRegistro(estado);
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  apartarSiPasoElTope(estado, tope);
  recogerSueltos(estado, tope);
  // un solo renglón por escritura: dos procesos que anotan a la vez no se mezclan
  fs.appendFileSync(archivo, `${JSON.stringify(entrada)}\n`);
}

// El mismo veredicto guardado de la misma huella y el mismo origen suma un renglón por día: computeDelicate se calcula
// varias veces por corrida, y el informe cuenta cada cambio una vez con su último juicio. Cada cambio tiene dos marcas:
// `anotados/` se toca al sumar su renglón y decide si hoy ya se anotó (un renglón que salió por el tope vuelve al día
// siguiente); `vistos/` se toca en cada juicio, y el informe toma su hora como la del último: un cambio juzgado otra
// vez hoy cuenta hoy aunque su renglón sea de ayer.
const UN_DIA_MS = 24 * 60 * 60 * 1000;
const marcaDe = (cual, estado, origen, huella) => path.join(carpetaDe(estado), cual, `${String(origen).replace(/[^a-z]/g, '')}-${huella}`);

function horaDeLaMarca(estado, origen, huella, cual = 'vistos') {
  try { return fs.statSync(marcaDe(cual, estado, origen, huella)).mtimeMs; } catch (_) { return null; }
}

function anotadoHoy(estado, origen, huella, ahora = Date.now()) {
  const t = horaDeLaMarca(estado, origen, huella, 'anotados');
  return t !== null && ahora - t < UN_DIA_MS;
}

function tocarMarca(estado, origen, huella, cual = 'vistos') {
  try {
    const f = marcaDe(cual, estado, origen, huella);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '');
  } catch (_) { /* sin la marca, la próxima vez se anota de nuevo: el informe lo cuenta una vez igual */ }
}

/**
 * Los renglones del registro: los del anterior (si lo hay), los de un apartado suelto y los del actual. Sin registro, ninguno. Lo que no se pudo
 * leer queda a la vista en dos campos del arreglo (no enumerables): `ilegible`, el motivo si un archivo existe y no se
 * pudo leer, y `rotos`, los renglones que no son JSON. El informe los muestra: un registro ilegible no se ve igual que
 * «0 juicios».
 */
function leerRegistro(estado) {
  const out = [];
  let ilegible = null;
  let rotos = 0;
  for (const archivo of [archivoDelRegistroAnterior(estado), ...apartadosSueltos(estado), archivoDelRegistro(estado)]) {
    let texto;
    try { texto = fs.readFileSync(archivo, 'utf8'); } catch (e) {
      if (!(e && e.code === 'ENOENT') && !ilegible) ilegible = String((e && e.message) || e).split('\n')[0];
      continue;
    }
    for (const l of texto.split('\n')) {
      if (!l.trim()) continue;
      try { out.push(JSON.parse(l)); } catch (_) { rotos += 1; }
    }
  }
  return Object.defineProperties(out, { ilegible: { value: ilegible }, rotos: { value: rotos } });
}

/**
 * El último recurso: lo que no se pudo anotar en el registro va al registro de fallas del arnés (`hook-errors.log` de la
 * carpeta del estado), que cuenta el aviso de arranque de cada sesión. Sólo si la carpeta ya existe: crearla cambia
 * qué estado usa la máquina. Si tampoco se puede, queda la salida de errores. Nunca tira.
 */
function ultimoRecurso(motivo) {
  const texto = `risk-by-content FAILED OPEN: no se pudo anotar el juicio (${String(motivo).split('\n')[0].slice(0, 300)})`;
  try {
    const dir = estadoPorDefecto();
    if (fs.existsSync(dir)) {
      fs.appendFileSync(path.join(dir, 'hook-errors.log'), `[${new Date().toISOString()}] ${texto}\n`);
      return true;
    }
  } catch (_) { /* queda la salida de errores */ }
  try { process.stderr.write(`${texto}\n`); } catch (_) { /* no hay otro canal */ }
  return false;
}

/**
 * Anota un juicio que no se pudo hacer como `alto` por falla, con la huella del pedido: ningún cambio queda sin renglón.
 * Si ni eso se puede anotar, va al último recurso. Devuelve el renglón (con el motivo). Nunca tira.
 */
function anotarFalla(q, motivo, tipo = 'sin juicio') {
  const p = q && typeof q === 'object' ? q : {};
  const rutas = Array.isArray(p.rutas) ? p.rutas : [];
  const repo = String(p.repo || '?');
  const origen = p.origen || 'desconocido';
  const huella = huellaDe(`${tipo}|${repo}|${origen}|${rutas.join(',')}`);
  let e2 = null;
  let anotado = false;
  try {
    e2 = renglon({ ...p, repo, origen }, { huella, rutas, veredicto: 'alto', causa: 'falla' });
    anotar(p.estado || estadoPorDefecto(), e2);
    anotado = true;
  } catch (e3) {
    ultimoRecurso(`${motivo}: ${String((e3 && e3.message) || e3).split('\n')[0]}`);
  }
  return { ...(e2 || { veredicto: 'alto', causa: 'falla' }), modelo: 'alto', motivo, anotado };
}

/**
 * El informe de la sombra: `{ dias, desde, juicios, cuentas: { ambos, soloLista, soloModelo, ninguno }, fallas: { falla,
 * grande }, desacuerdos: { soloLista: [{ huella, rutas }], soloModelo: [...] } }`. El mismo cambio (huella y origen)
 * cuenta una vez, con su último juicio. Los juicios del juez de las pruebas no cuentan.
 */
function report({ estado = estadoPorDefecto(), dias = 14, ahora = Date.now() } = {}) {
  const desde = ahora - dias * 24 * 60 * 60 * 1000;
  const ultimos = new Map();
  const registro = leerRegistro(estado);
  // un renglón JSON sin huella, sin hora o sin veredictos que se puedan leer no cuenta, y se suma a los rotos: no pasa
  // callado como «ninguno»
  let rotos = registro.rotos || 0;
  const VALE = ['alto', 'normal'];
  for (const e of registro) {
    if (e && e.juez === 'prueba') continue;
    const t = e ? Date.parse(e.ts) : NaN;
    if (!e || !e.huella || !Number.isFinite(t) || !VALE.includes(e.modelo) || !VALE.includes(e.lista)) { rotos += 1; continue; }
    // un veredicto vuelto a juzgar sin renglón nuevo (lo guardado ya anotado ese día) tiene la hora de su marca
    const marca = e.causa ? null : horaDeLaMarca(estado, e.origen, e.huella);
    if (Math.max(t, marca || 0) < desde) continue;
    ultimos.set(`${e.origen}:${e.huella}`, e);
  }
  const cuentas = { ambos: 0, soloLista: 0, soloModelo: 0, ninguno: 0 };
  const fallas = { falla: 0, grande: 0 };
  const desacuerdos = { soloLista: [], soloModelo: [] };
  for (const e of ultimos.values()) {
    if (e.causa) { fallas[e.causa === 'grande' ? 'grande' : 'falla'] += 1; continue; }
    const lista = e.lista === 'alto';
    const modelo = e.modelo === 'alto';
    const cual = lista && modelo ? 'ambos' : lista ? 'soloLista' : modelo ? 'soloModelo' : 'ninguno';
    cuentas[cual] += 1;
    if ((cual === 'soloLista' || cual === 'soloModelo') && desacuerdos[cual].length < DESACUERDOS_A_MOSTRAR) {
      desacuerdos[cual].push({ huella: e.huella, rutas: e.rutas || [] });
    }
  }
  return { dias, desde: new Date(desde).toISOString(), juicios: ultimos.size, cuentas, fallas, desacuerdos, ilegible: registro.ilegible, rotos };
}

function textoDelInforme(r) {
  const c = r.cuentas;
  const out = [
    `riesgo por contenido, en sombra: ${r.juicios} cambio(s) en los últimos ${r.dias} día(s)`,
    `  los dos marcan alto: ${c.ambos} · sólo la lista: ${c.soloLista} · sólo el modelo: ${c.soloModelo} · ninguno: ${c.ninguno}`,
    `  fallas (cuentan alto): ${r.fallas.falla} por falla del juez · ${r.fallas.grande} sin juzgar por grandes`,
  ];
  if (r.ilegible) out.push(`  ⚠ el registro no se pudo leer: ${r.ilegible} (las cuentas no son ciertas)`);
  if (r.rotos) out.push(`  ⚠ ${r.rotos} renglón(es) del registro no se pudieron leer y no cuentan`);
  for (const [cual, titulo] of [['soloLista', 'sólo la lista marca alto'], ['soloModelo', 'sólo el modelo marca alto']]) {
    if (!r.desacuerdos[cual].length) continue;
    out.push(`  ${titulo}:`);
    for (const d of r.desacuerdos[cual]) out.push(`    ${d.huella.slice(0, 12)}  ${d.rutas.slice(0, 5).join(', ')}${d.rutas.length > 5 ? ` (+${d.rutas.length - 5})` : ''}`);
  }
  return out.join('\n');
}

// ── la sombra: el pedido aparte y su proceso ──────────────────────────────────────────────────────────────────────────

// las marcas de una CI o de una corrida de un corredor: ahí no se llama al modelo
const MARCAS_DE_CI = Object.freeze(['CI', 'TF_BUILD', 'GITHUB_ACTIONS', 'TYCON_EVAL_SANDBOX']);

/** La ruta real, o la que vino si no existe. */
function real(p) {
  try { return fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p); } catch (_) { return path.resolve(p); }
}

/** ¿La ruta está en la carpeta temporal? Ahí viven los repos y las casas de juguete de las pruebas. */
function enLaTemporal(p) {
  if (!p) return false;
  const r = real(p);
  const { isInside } = require('./path-resolver.js');
  return [os.tmpdir(), '/tmp', '/private/tmp'].map(real).some((t) => isInside(r, t));
}

// el juez de las pruebas: sólo lo pone una prueba en su propio proceso; ni el entorno ni un argumento del llamador lo cambian
let juezDePrueba = null;

/** Para las pruebas: la ruta del módulo que hace de juez en este proceso, o null para sacarlo. */
function ponerJuezDePrueba(ruta) {
  juezDePrueba = ruta ? String(ruta) : null;
}

/**
 * ¿Se lanza la sombra para `repo`? `{ si, juezModulo }` o `{ si: false, motivo }`. Con el juez de las pruebas sí (salvo
 * `conJuezDePrueba: false`). Sin él, no bajo `node --test`, en una CI, fuera de una sesión de Claude Code
 * (`CLAUDECODE=1`) o de Codex (`CODEX_THREAD_ID`) ni con la casa o el repo en la carpeta temporal (una prueba que borra
 * la marca de `node --test` igual tiene sus repos ahí).
 */
function seLanza(repo, env = process.env, { conJuezDePrueba = true } = {}) {
  if (conJuezDePrueba && juezDePrueba) return { si: true, juezModulo: juezDePrueba };
  if (env.NODE_TEST_CONTEXT || MARCAS_DE_CI.some((k) => env[k])) return { si: false, motivo: 'bajo pruebas o en la CI no se llama al modelo' };
  // la sombra mide lo que decide el pipeline de un agente: fuera de una sesión de Claude Code o de Codex (una persona en
  // su terminal, la máquina limpia de la portada, sin `claude`) no se llama al modelo
  if (env.CLAUDECODE !== '1' && !env.CODEX_THREAD_ID) return { si: false, motivo: 'fuera de una sesión de Claude Code o de Codex no se llama al modelo' };
  const casa = (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
  if (enLaTemporal(casa) || enLaTemporal(repo)) return { si: false, motivo: 'la casa o el repo están en la carpeta temporal (una prueba)' };
  return { si: true, juezModulo: null };
}

/**
 * ¿La sombra está encendida en esta máquina? El interruptor `switches.risk_shadow` (tycon-config.js `switchOn`): el
 * archivo de la máquina, después el perfil del equipo, y si no dicen nada, encendida. Una configuración que no se puede
 * leer la deja como viene de fábrica. `opciones` (`home`, `env`, `config`) las pasa una prueba; sin ellas, la
 * configuración de la máquina. Nunca tira.
 */
function sombraEncendida(opciones = {}) {
  try { return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'tycon-config.js')).switchOn('risk_shadow', opciones); } catch (_) { return true; }
}

/** La ruta real de la parte que existe, con el resto tal cual: un archivo nuevo en una carpeta nueva también resuelve. */
function realHastaDondeExiste(p) {
  const resto = [];
  let cabeza = path.resolve(p);
  for (;;) {
    if (fs.existsSync(cabeza)) return path.join(real(cabeza), ...resto);
    const arriba = path.dirname(cabeza);
    if (arriba === cabeza) return path.resolve(p);
    resto.unshift(path.basename(cabeza));
    cabeza = arriba;
  }
}

/**
 * Las rutas del carril relativas a su repo, con `/`. Se comparan por la ruta real (en la Mac `/tmp` es `/private/tmp`;
 * en Windows la letra de unidad no distingue mayúsculas): una de otro repo no entra.
 */
function relativas(repo, rutas) {
  const raiz = real(repo);
  const { relativeInside, slashPath } = require('./path-resolver.js');
  const out = [];
  for (const r of Array.isArray(rutas) ? rutas : []) {
    if (typeof r !== 'string' || !r) continue;
    if (!path.isAbsolute(r)) { out.push(slashPath(r)); continue; }
    // la regla común compara (barras, mayúsculas de la unidad) y da el tramo con «/»; la carpeta misma no es un archivo
    const rel = relativeInside(raiz, realHastaDondeExiste(r));
    if (rel) out.push(rel);
  }
  return out;
}

/**
 * Lanza el juicio aparte y vuelve en el acto: `{ lanzado: true }` o `{ lanzado: false, motivo }`. Del pedido pasan sólo
 * el repo, el origen y las rutas del carril: lo demás que traiga el llamador no llega al juez. Nunca tira.
 *
 * Cuando la sombra se lanza acá y el juicio no sale (sin repo, un origen desconocido, el pedido que no se pudo escribir,
 * el proceso que no arrancó), queda su renglón `alto` por falla en el registro (`anotado: true`): los llamadores no miran
 * lo que devuelve, y el cambio no puede faltar en las cuentas del informe. No se anota cuando la sombra no se lanza acá
 * (apagada con su interruptor, bajo pruebas, en la CI, fuera de una sesión de Claude Code o de Codex) ni cuando no hay
 * cambio del carril que juzgar. `interruptor`: las opciones con que se lee el interruptor (sólo las pruebas).
 */
function pedirJuicio({ repo, origen, rutas = [], estado = null, interruptor = {} } = {}) {
  const dest = estado || null;
  const fallo = (motivo, l) => {
    const r = anotarFalla({ repo: repo ? String(repo) : '?', origen, rutas: Array.isArray(rutas) ? rutas.filter((x) => typeof x === 'string') : [],
      estado: dest || estadoPorDefecto(), juezModulo: l && l.juezModulo }, `alto por falla: ${motivo}`, 'sin lanzar');
    return { lanzado: false, motivo, anotado: r.anotado };
  };
  let l = null;
  try {
    l = seLanza(repo || null);
    if (!l.si) return { lanzado: false, motivo: l.motivo };
    // apagada, no hay juicio ni renglón: no es una falla del juez
    if (!sombraEncendida(interruptor)) return { lanzado: false, motivo: 'la sombra está apagada (switches.risk_shadow: off)' };
    if (!repo || !fs.existsSync(repo)) return fallo('sin repo', l);
    if (!ORIGENES.includes(origen)) return fallo(`origen desconocido: ${origen}`, l);
    const rels = relativas(repo, rutas);
    // el llamador nombró rutas y ninguna es de este repo: no hay cambio del carril que juzgar (sin rutas, git daría todo
    // lo preparado)
    if (Array.isArray(rutas) && rutas.length && !rels.length) return { lanzado: false, motivo: 'ninguna ruta del carril es de este repo' };
    const destino = dest || estadoPorDefecto();
    const pedido = { repo: real(repo), origen, rutas: rels, estado: destino, juezModulo: l.juezModulo };
    // el guardado se mide desde la punta de ahora: el commit que lo pidió puede terminar antes de que el juez lea git
    if (origen === 'guardado') {
      // corre en el freno de guardar: con un tope corto, un git colgado no lo demora (sin punta, el juez mide contra HEAD)
      const punta = gitDe(pedido.repo, ['rev-parse', '--verify', '-q', 'HEAD'], { tope: 3000 }).out;
      if (punta && punta.trim()) pedido.desde = punta.trim();
    }
    const argsFile = path.join(carpetaDe(destino), 'pedidos', `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.json`);
    try { escribirDeUnaVez(argsFile, `${JSON.stringify(pedido)}\n`); } catch (e) {
      return fallo(`no se pudo escribir el pedido (${String((e && e.message) || e).split('\n')[0]})`, l);
    }
    const ch = spawn(process.execPath, [__filename, 'judge', '--args-file', argsFile], { detached: true, stdio: 'ignore', windowsHide: true, cwd: os.tmpdir() });
    // sin proceso no hay juicio: la decisión no cambia, pero el cambio queda anotado como falla y el pedido se borra
    ch.on('error', (e) => {
      try { fs.rmSync(argsFile, { force: true }); } catch (_) { /* ya no estaba */ }
      fallo(`el proceso del juez no arrancó (${String((e && e.message) || e).split('\n')[0]})`, l);
    });
    ch.unref();
    return { lanzado: true };
  } catch (e) {
    const motivo = String((e && e.message) || e).split('\n')[0];
    // seLanza no llegó a decir que sí: sin saber si la sombra corre acá, no se anota
    if (!l || !l.si) return { lanzado: false, motivo };
    return fallo(motivo, l);
  }
}

// El candado de una huella: dos pedidos del mismo cambio a la vez llaman al modelo una sola vez. Un candado viejo (de un
// proceso que murió) se aparta con un renombre, que sólo uno logra, y se mira de nuevo su edad ya apartado: si era uno
// nuevo de otro proceso, se devuelve. Después se crea con la misma creación exclusiva. Al soltarlo se borra sólo si
// sigue siendo el propio.
function tomarCandado(estado, huella, espera) {
  const archivo = path.join(carpetaDe(estado), 'en-curso', `${huella}.lock`);
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const propio = `${process.pid}-${crypto.randomBytes(8).toString('hex')}`;
  const crear = () => { try { whileHeld(() => fs.writeFileSync(archivo, propio, { flag: 'wx' })); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } };
  const esViejo = (f) => { try { return Date.now() - fs.statSync(f).mtimeMs > espera + 60 * 1000; } catch (_) { return false; } };
  if (!crear()) {
    if (!esViejo(archivo)) return null;
    const apartado = `${archivo}.${propio}.viejo`;
    try { fs.renameSync(archivo, apartado); } catch (_) { return null; }
    if (!esViejo(apartado)) { try { fs.renameSync(apartado, archivo); } catch (_) { /* el otro ya creó uno */ } return null; }
    try { fs.rmSync(apartado, { force: true }); } catch (_) { /* queda apartado, no estorba */ }
    if (!crear()) return null;
  }
  return () => {
    try { whileHeld(() => { if (fs.readFileSync(archivo, 'utf8') === propio) fs.rmSync(archivo, { force: true }); }); } catch (_) { /* ya no estaba */ }
  };
}

const renglon = (p, { huella, rutas, veredicto, causa, guardado = false }) => ({
  ts: new Date().toISOString(), origen: p.origen, repo: path.basename(p.repo), huella, rutas,
  lista: loQueDiceLaLista(rutas), modelo: veredicto, causa, guardado, juez: p.juezModulo ? 'prueba' : 'modelo',
});

/**
 * El juicio de un pedido (`{ repo, origen, rutas, estado, juezModulo }`) con su renglón en el registro: el renglón, o
 * `{ sinCambio }` si el cambio está vacío, o `{ enCurso }` si otro proceso juzga el mismo cambio (ése lo anota). Un diff
 * que git no da cuenta como riesgo alto, con su causa, y se anota igual.
 */
async function juicioDelPedido(p) {
  const g = diffDeGit({ repo: p.repo, origen: p.origen, rutas: p.rutas || [], desde: p.desde || null });
  if (g.causa) {
    // sin diff no hay huella del contenido: la del pedido, para que el informe cuente el cambio una vez
    const huella = huellaDe(`sin diff|${p.repo}|${p.origen}|${(p.rutas || []).join(',')}`);
    const e = renglon(p, { huella, rutas: g.rutas || p.rutas || [], veredicto: 'alto', causa: g.causa });
    anotar(p.estado, e);
    return { ...e, motivo: g.motivo };
  }
  if (!g.diff.trim()) return { sinCambio: 'el cambio está vacío' };
  const huella = huellaDe(g.diff);
  const soltar = leerGuardado(p.estado, huella) ? () => {} : tomarCandado(p.estado, huella, ESPERA_DEL_JUEZ_MS);
  if (!soltar) return { enCurso: huella, rutas: g.rutas };
  try {
    const juez = p.juezModulo ? require(p.juezModulo) : juezPorElCorredor({ carpeta: path.join(carpetaDe(p.estado), 'juez'), repo: p.repo });
    // el juicio de un juez de prueba no se guarda por huella: lo guardado lo da por bueno el modelo de verdad
    const j = await juzgar({ diff: g.diff, estado: p.juezModulo ? null : p.estado, juez });
    const e = renglon(p, { huella: j.huella, rutas: g.rutas, veredicto: j.veredicto, causa: j.causa, guardado: j.guardado });
    // lo guardado que ya se anotó hoy no suma otro renglón igual: sólo toca su marca, que el informe lee como la hora
    if (j.guardado && anotadoHoy(p.estado, p.origen, j.huella)) {
      tocarMarca(p.estado, p.origen, j.huella);
      return { ...e, motivo: j.motivo, repetido: true };
    }
    anotar(p.estado, e);
    if (!j.causa) { tocarMarca(p.estado, p.origen, j.huella, 'anotados'); tocarMarca(p.estado, p.origen, j.huella); }
    return { ...e, motivo: j.motivo };
  } finally { soltar(); }
}

/**
 * El proceso aparte: lee su pedido, lo borra y lo juzga. Lo que tire en el camino (un pedido ilegible, un juez de prueba
 * que no carga, el candado o el disco) se anota como `alto` por falla, con la huella del pedido: ningún cambio queda sin
 * renglón. Si ni eso se puede anotar, va al registro de fallas del arnés (`ultimoRecurso`): este proceso se lanza sin
 * salida, y la salida de errores no la lee nadie.
 */
async function trabajar(argsFile) {
  let p = null;
  try {
    try { p = JSON.parse(fs.readFileSync(argsFile, 'utf8')); } finally { try { fs.rmSync(argsFile, { force: true }); } catch (_) { /* ya no estaba */ } }
    return await juicioDelPedido(p);
  } catch (e) {
    return anotarFalla(p, `alto por falla: ${String((e && e.message) || e).split('\n')[0].slice(0, 200)}`);
  }
}

// ── el modo ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Las rutas de `files` que no están en el diff que juzgó el modelo. `juicio.diffs` (`[{ repo, rutas }]`, uno por repo
 * juzgado) o, en uno solo, `juicio.repo` y `juicio.rutas`. Una ruta absoluta se compara con las de su repo; una relativa,
 * con las de cualquiera. Si de algún repo no se sabe qué juzgó el modelo, ninguna está: todas las decide la lista.
 */
function fueraDelDiff(files, juicio) {
  const diffs = Array.isArray(juicio.diffs) ? juicio.diffs : [{ repo: juicio.repo, rutas: juicio.rutas }];
  if (!diffs.length || diffs.some((d) => !d || !Array.isArray(d.rutas))) return [...files];
  const { slashPath } = require('./path-resolver.js');
  const limpia = (x) => slashPath(String(x)).replace(/^\.\//, '');
  return files.filter((f) => {
    const o = f && typeof f === 'object' ? f : { rel: String(f), abs: path.isAbsolute(String(f)) ? String(f) : null };
    if (o.abs) return !diffs.some((d) => d.repo && relativas(d.repo, [o.abs]).some((rel) => d.rutas.includes(rel)));
    return !diffs.some((d) => d.rutas.map(limpia).includes(limpia(o.rel)));
  });
}

/**
 * La regla de riesgo con el modo. `sombra`: `riesgoDeArchivos` tal cual. `decide`: `riesgoDeArchivos` sin las seis
 * palabras (`rutasSensibles: false`) y, si ninguna otra regla marca, el veredicto del modelo (`juicio`, de `juzgar`):
 * `alto` o una falla cuentan como riesgo alto. Una ruta que la regla pregunta y el modelo no vio (no está en el diff que
 * juzgó: `fueraDelDiff`) la sigue decidiendo la regla entera, con las seis palabras: el modelo no puede decir normal de
 * lo que no vio. `riesgoDeArchivos` de hoy no tiene la opción `rutasSensibles`: llega con el pedido del día del sí, junto
 * con el cambio de `MODO`. Hasta entonces `decide` sigue marcando por las seis palabras, y las pruebas le pasan en
 * `regla` la de ese pedido.
 */
function riesgoConModo(files, opciones = {}, { modo = MODO, juicio = null, regla = null } = {}) {
  const riesgoDeArchivos = regla || require('./risk-paths.js').riesgoDeArchivos;
  // sin juicio (nada que juzgar: un cambio vacío, o el modelo no se llama acá) decide la regla de hoy
  if (modo !== 'decide' || !juicio) return riesgoDeArchivos(files, opciones);
  const r = riesgoDeArchivos(files, { ...opciones, rutasSensibles: false });
  if (r.value) return r;
  if (juicio.causa || juicio.veredicto !== 'normal') {
    const por = juicio.causa ? (juicio.motivo || `alto por ${juicio.causa}`) : `el modelo dice alto: ${juicio.motivo || ''}`.trim();
    return { value: true, rule: 'contenido', file: null, reason: `contenido: ${por}` };
  }
  const fuera = fueraDelDiff(files || [], juicio);
  if (fuera.length) {
    const l = riesgoDeArchivos(fuera, opciones);
    if (l.value) return l;
  }
  return r;
}

// las fallas ya esperadas en este proceso: computeDelicate se calcula varias veces por corrida, y una falla (que no se
// guarda por huella) no se vuelve a esperar entera en cada cálculo. Un veredicto no va acá: lo guarda la huella del
// contenido, y lo preparado puede cambiar entre dos cálculos
const fallasDelProceso = new Map();

/**
 * El juicio de un cambio esperado en el acto, para el modo `decide`: `{ veredicto, causa, motivo, repo, rutas }` (`rutas`:
 * las del diff que juzgó el modelo, relativas a `repo`; null si no se saben), o null si no hay
 * nada que juzgar (el cambio está vacío, o las rutas nombradas no son del repo) o el modelo no se llama acá (`seLanza`
 * dice que no: bajo pruebas, en la CI, con la casa o el repo en la temporal y, lo más común, fuera de una sesión de
 * Claude Code): entonces decide la regla de hoy, sin renglón en el registro, porque no es una falla del juez. Lo corre un proceso aparte con el juez de verdad; `juezModulo`
 * sólo lo pasan las pruebas. Si otro proceso juzga el mismo cambio, espera su respuesta guardada. Nunca tira: lo que
 * falla es `alto` por falla.
 */
function juicioAhora({ repo, origen, rutas = [], estado = null, juezModulo = null }) {
  const falla = (motivo) => ({ veredicto: 'alto', causa: 'falla', motivo: `alto por falla: ${motivo}` });
  try {
    if (!repo || !fs.existsSync(repo)) return null;
    if (!juezModulo && !seLanza(repo, process.env, { conJuezDePrueba: false }).si) return null;
    const rels = relativas(repo, rutas);
    if (Array.isArray(rutas) && rutas.length && !rels.length) return null;
    const clave = JSON.stringify([real(repo), origen, rels]);
    if (fallasDelProceso.has(clave)) return fallasDelProceso.get(clave);
    const dest = estado || estadoPorDefecto();
    const argsFile = path.join(carpetaDe(dest), 'pedidos', `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.json`);
    escribirDeUnaVez(argsFile, `${JSON.stringify({ repo: real(repo), origen, rutas: rels, estado: dest, juezModulo })}\n`);
    const r = spawnSync(process.execPath, [__filename, 'judge-now', '--args-file', argsFile], { encoding: 'utf8', timeout: ESPERA_DEL_JUEZ_MS + 30 * 1000, windowsHide: true, cwd: os.tmpdir() });
    let j;
    try { j = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (_) { j = null; }
    const out = !j ? falla('el juez no dejó su respuesta') : j.sinCambio ? null
      : VEREDICTOS.includes(j.veredicto) ? { veredicto: j.veredicto, causa: j.causa || null, motivo: j.motivo || '', repo: real(repo), rutas: Array.isArray(j.rutas) ? j.rutas : null }
        : falla('respuesta ilegible');
    if (out && out.causa) fallasDelProceso.set(clave, out);
    return out;
  } catch (e) {
    return falla(String((e && e.message) || e).split('\n')[0]);
  }
}

/**
 * `judge-now`: el juicio del pedido (`{ veredicto, causa, motivo }` o `{ sinCambio }`); si otro proceso juzga el mismo
 * cambio, espera lo que guarde. Nunca tira: lo que falla en el camino (un pedido ilegible, el disco) queda anotado como
 * `alto` por falla, con su motivo, igual que en el proceso aparte.
 */
async function juzgarAhora(argsFile) {
  let p = null;
  try {
    p = JSON.parse(fs.readFileSync(argsFile, 'utf8'));
    const hasta = Date.now() + ESPERA_DEL_JUEZ_MS;
    for (;;) {
      const r = await juicioDelPedido(p);
      if (r.sinCambio) return r;
      // las rutas del diff juzgado: en `decide`, lo que la regla pregunta y no está acá lo decide la lista
      if (!r.enCurso) return { veredicto: r.modelo, causa: r.causa || null, motivo: r.motivo || '', rutas: r.rutas || null };
      const g = leerGuardado(p.estado, r.enCurso);
      if (g) return { veredicto: g.veredicto, causa: null, motivo: 'guardado por la huella', rutas: r.rutas || null };
      if (Date.now() > hasta) return { veredicto: 'alto', causa: 'falla', motivo: 'alto por falla: otro proceso juzga el mismo cambio y no contestó' };
      await new Promise((ok) => setTimeout(ok, 1000));
    }
  } catch (e) {
    const f = anotarFalla(p, `alto por falla: ${String((e && e.message) || e).split('\n')[0].slice(0, 200)}`);
    return { veredicto: 'alto', causa: 'falla', motivo: f.motivo };
  } finally { try { fs.rmSync(argsFile, { force: true }); } catch (_) { /* ya no estaba */ } }
}

/**
 * La regla de riesgo de un llamador con el modo de este archivo. En `sombra`, `riesgoDeArchivos(files, opciones)` tal
 * cual, sin esperar nada. En `decide`, el juicio de cada repo de `repos` esperado en el acto (`juicioAhora`; `juicio`
 * lo da hecho y `juezModulo` lo cambia, en las pruebas) y `riesgoConModo`: un repo en `alto` o con una falla cuenta
 * alto; los repos sin nada que juzgar no cuentan, y sin ningún juicio decide la regla de hoy. Pasar a `decide` es
 * cambiar `MODO` y sumar a `riesgoDeArchivos` la opción `rutasSensibles` (ver `riesgoConModo`): computeDelicate y el
 * carril corto ya llaman acá.
 */
function riesgoConElModo(files, opciones = {}, { repos = [], origen = 'historia', rutas = [], modo = MODO, juicio, juezModulo = null, regla = null } = {}) {
  if (modo !== 'decide') return (regla || require('./risk-paths.js').riesgoDeArchivos)(files, opciones);
  let j = juicio;
  if (j === undefined) {
    const juicios = repos.map((repo) => juicioAhora({ repo, origen, rutas, juezModulo })).filter(Boolean);
    j = juicios.find((x) => x.causa || x.veredicto !== 'normal') || juicios[0] || null;
    // lo que vio el modelo en todos los repos juzgados: un repo sin nada que juzgar no está, y sus rutas las decide la lista
    if (j) j = { ...j, diffs: juicios.map((x) => ({ repo: x.repo, rutas: x.rutas })) };
  }
  return riesgoConModo(files, opciones, { modo, juicio: j || null, regla });
}

module.exports = {
  MODO, MODOS, VEREDICTOS, MODELO, TOPE_DEL_DIFF, ESPERA_DEL_JUEZ_MS, GUION_DEL_JUEZ,
  normalizarDiff, huellaDe, loQueDiceLaLista, leerGuardado, juzgar, juezPorElCorredor, diffDeGit, anotar, leerRegistro,
  report, textoDelInforme, seLanza, ponerJuezDePrueba, pedirJuicio, trabajar, riesgoConModo, riesgoConElModo, juicioAhora, archivoDelRegistro,
  relativas, barrerJuez, ultimoRecurso, TOPE_DEL_REGISTRO, ORIGENES, sombraEncendida, fueraDelDiff, tomarCandado,
};

if (require.main === module) {
  const argv = process.argv.slice(2);
  const valor = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const cmd = argv[0];
  if (cmd === 'judge') {
    const f = valor('--args-file');
    if (!f) { process.stderr.write('uso: risk-by-content.js judge --args-file <archivo>\n'); process.exit(2); }
    // este proceso se lanza sin salida: lo que se escape de trabajar (que no tira) va al registro de fallas del arnés
    trabajar(f).then(() => process.exit(0), (e) => { ultimoRecurso(`judge: ${String((e && e.message) || e).split('\n')[0]}`); process.exit(0); });
  } else if (cmd === 'judge-now') {
    const f = valor('--args-file');
    if (!f) { process.stderr.write('uso: risk-by-content.js judge-now --args-file <archivo>\n'); process.exit(2); }
    // juzgarAhora no tira; si igual algo se escapa, la respuesta es alto por falla, con su motivo y en el registro
    juzgarAhora(f).then((r) => { process.stdout.write(`${JSON.stringify(r)}\n`); process.exit(0); }, (e) => {
      const g = anotarFalla(null, `alto por falla: ${String((e && e.message) || e).split('\n')[0].slice(0, 200)}`);
      process.stdout.write(`${JSON.stringify({ veredicto: 'alto', causa: 'falla', motivo: g.motivo })}\n`);
      process.exit(0);
    });
  } else if (cmd === 'report') {
    const dias = valor('--days') === null ? 14 : Number(valor('--days'));
    if (!Number.isFinite(dias) || dias <= 0 || dias > 3650) { process.stderr.write('risk-by-content.js report: --days pide un número de días entre 1 y 3650\n'); process.exit(2); }
    const r = report({ dias });
    process.stdout.write(argv.includes('--json') ? `${JSON.stringify(r, null, 2)}\n` : `${textoDelInforme(r)}\n`);
  } else {
    process.stderr.write('uso: risk-by-content.js report [--json] [--days N] · judge --args-file <archivo>\n');
    process.exit(2);
  }
}
