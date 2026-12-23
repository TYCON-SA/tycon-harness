'use strict';
// coordination-writes.js — la coordinadora no cambia archivos de los repos ni de la copia instalada del arnés.
//
// La sesión designada coordinadora (la vigente según la regla de `designacionVigente`, critical-waivers.js) no escribe, edita ni borra archivos dentro de un repo: todo cambio va a una sesión, que lo hace con
// su portón y sus pruebas. Lo usan el freno de Edit y Write (skills/tycon-pipeline/scripts/on-coordination-write.js) y la
// puerta de la consola (on-bash-write-gate.js).
//
// «Dentro de un repo»: la ruta real cae bajo una carpeta con `.git` (carpeta o archivo: un worktree, un puesto o un
// submódulo cuentan), o en la copia instalada del arnés (las raíces de installed-tree.js, las mismas que niega el portón
// de carril). Antes de mirar eso, pasan siempre la carpeta del estado y la memoria de la herramienta
// (`<claude>/projects/*/memory/`). En la carpeta del estado, Edit y Write los sigue negando el portón de carril a toda
// sesión: acá no se agrega otra negativa, así el mensaje que se ve es el suyo.
//
// Es una regla de orden, no de seguridad: si algo no se puede leer, pasa y queda una línea en el registro de errores de
// ganchos. Se apaga con TYCON_COORDINATION_WRITE_GUARD=0.
//
// El registro pesa megas y el freno corre en cada edición y cada comando de todas las sesiones: quién coordina se lee
// con memoria (`<estado>/coordination/designation-memo.json`), sobre el registro común. Si el registro no cambió, alcanza la memoria; si sólo
// creció (y antes de lo agregado sigue diciendo lo mismo), se lee lo agregado; si se achicó, se reescribió o es otro
// archivo, se lee entero. La memoria llega hasta el último renglón completo: uno a medio escribir se lee al completarse.
const fs = require('fs');
const os = require('os');
const path = require('path');

const PIPELINE_LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const MEMO = 'designation-memo.json';
const ID = /^[\w-]+$/;

function waivers() { return require(path.join(PIPELINE_LIB, 'critical-waivers.js')); }
function tree() { return require(path.join(PIPELINE_LIB, 'installed-tree.js')); }
// La regla de rutas del pipeline, si está: sin ella «adentro» se compara con path.relative y sin mayúsculas, como lo
// pide esta biblioteca. Sólo la pieza que falta lleva a eso: un módulo que falta adentro de ella, u otra falla, sigue
// saliendo.
function relativoSinMayusculas(root, p) {
  if (!root || !p) return null;
  const rel = path.relative(path.resolve(root).toLowerCase(), path.resolve(p).toLowerCase());
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null;
  // los tramos como están escritos en `p`, como los devuelve la regla
  const tramos = path.resolve(p).split(path.sep);
  return rel === '' ? '' : tramos.slice(tramos.length - rel.split(path.sep).length).join('/');
}
const SIN_REGLA_DE_RUTAS = {
  insideOf: (root) => (p) => relativoSinMayusculas(root, p) !== null,
  relativeInside: (root, p) => relativoSinMayusculas(root, p),
};
function rutas() {
  try { return require(path.join(PIPELINE_LIB, 'path-resolver.js')); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
    return SIN_REGLA_DE_RUTAS;
  }
}
function stateDirOf(home) { return require(path.join(PIPELINE_LIB, 'state-dir.js')).stateDir(home || os.homedir()); }
function claudeDirOf(home) { return require(path.join(PIPELINE_LIB, 'state-dir.js')).claudeDir(home || os.homedir()); }

const apagado = (env = process.env) => String(env.TYCON_COORDINATION_WRITE_GUARD || '').trim() === '0';

/** Una línea en el registro de errores de ganchos; si no se puede, nada. */
function anotar(stateDir, texto) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.appendFileSync(path.join(stateDir, 'hook-errors.log'), `[${new Date().toISOString()}] coordination-write: ${texto}\n\n`, 'utf8');
  } catch { /* sin dónde anotarlo, pasa igual */ }
}

// La memoria guarda el estado de la regla de critical-waivers.js (`estado`, con su versión), no sólo la sesión: con la
// regla de la confirmación, lo agregado no se puede plegar sobre una sesión suelta. Una memoria de la forma vieja no se usa,
// ni una armada sobre gates.log: la designación se lee del registro común (`archivo`).
const REGISTRO = 'signatures.jsonl';
function leerMemo(file) {
  try {
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (m && m.archivo === REGISTRO && Number.isInteger(m.size) && typeof m.mtimeMs === 'number' && waivers().esEstado(m.estado)) return m;
  } catch { /* sin memoria */ }
  return null;
}

/**
 * La memoria que no se puede guardar se anota una vez por sesión: el gancho es un proceso nuevo en cada comando, así
 * que la marca es un archivo por sesión en la raíz del estado, al lado del registro de errores, no en la carpeta de la
 * memoria (la que falla). Sin sesión, o sin poder escribir la marca, se anota cada vez: nunca calla.
 */
function anotarUnaVez(stateDir, sessionId, texto) {
  const sid = sessionId == null ? '' : String(sessionId);
  if (ID.test(sid)) {
    try {
      fs.writeFileSync(path.join(stateDir, `coordination-memo-aviso-${sid}`), '', { flag: 'wx' });
    } catch (e) {
      if (e && e.code === 'EEXIST') {
        let yaAnotada = false;
        try { yaAnotada = fs.statSync(path.join(stateDir, `coordination-memo-aviso-${sid}`)).isFile(); } catch { /* no se pudo mirar */ }
        if (yaAnotada) return;
      }
    }
  }
  anotar(stateDir, texto);
}

function guardarMemo(file, memo, stateDir, sessionId) {
  try {
    // una máquina sin coordinadora no tiene la carpeta: sin ella cada llamada leería el registro entero
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(memo), 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    anotarUnaVez(stateDir, sessionId, `no pude guardar la memoria de quién coordina (${e.code || e.message}): cada llamada lee el registro entero`);
  }
}

const COLA = 64;
/** Los últimos bytes del registro antes de `hasta`, para ver después si el registro se reescribió en el mismo archivo. */
function colaDe(log, hasta) {
  const n = Math.min(COLA, hasta);
  if (n <= 0) return '';
  const fd = fs.openSync(log, 'r');
  try {
    const buf = Buffer.alloc(n);
    const leido = fs.readSync(fd, buf, 0, n, hasta - n);
    return buf.subarray(0, leido).toString('base64');
  } finally { fs.closeSync(fd); }
}

/** Hasta dónde llega el último renglón completo de un registro de `size` bytes (lo de después está a medio escribir). */
function ultimoFinDeRenglon(log, size) {
  const n = Math.min(64 * 1024, size);
  if (n <= 0) return 0;
  const fd = fs.openSync(log, 'r');
  try {
    const buf = Buffer.alloc(n);
    const leido = fs.readSync(fd, buf, 0, n, size - n);
    const fin = buf.lastIndexOf(0x0a, leido - 1);
    return fin < 0 ? size - n : size - n + fin + 1;
  } finally { fs.closeSync(fd); }
}

/** Los renglones nuevos del registro sobre el estado guardado, con la misma regla de `designacionVigente`. */
function plegar(estado, texto) {
  return waivers().plegarComun(JSON.parse(JSON.stringify(estado)), texto);
}
const sesionDe = (estado) => { const v = waivers().vigenteDe(estado); return v ? v.sesion : null; };

/** Lo agregado al registro desde `desde`, hasta el último fin de renglón: `{ texto, hasta }`. */
function leerAgregado(log, desde, size) {
  const fd = fs.openSync(log, 'r');
  try {
    const buf = Buffer.alloc(size - desde);
    let leido = 0;
    while (leido < buf.length) {
      const n = fs.readSync(fd, buf, leido, buf.length - leido, desde + leido);
      if (n <= 0) break;
      leido += n;
    }
    const fin = buf.lastIndexOf(0x0a, leido - 1);
    if (fin < 0) return { texto: '', hasta: desde };
    return { texto: buf.subarray(0, fin + 1).toString('utf8'), hasta: desde + fin + 1 };
  } finally { fs.closeSync(fd); }
}

/**
 * Quién coordina: `{ session }` (null si nadie) o `{ error }` si el registro no se pudo leer. Con memoria: ver la
 * cabecera. `sessionId`, si viene, es la sesión que pregunta: con él, la memoria que no se pudo guardar se anota una vez
 * por sesión.
 */
function currentCoordinator({ home, stateDir, sessionId } = {}) {
  const dir = stateDir || stateDirOf(home);
  // la designación vive en el registro común: primero pasa ahí lo que gates.log trae sin pasar (signature-log.js)
  try { require('./signature-log.js').convertirSucesos(dir); } catch (e) {
    return { error: `no pude leer el registro del arnés (${e.code || e.message})` };
  }
  const log = path.join(dir, REGISTRO);
  const memoFile = path.join(dir, 'coordination', MEMO);
  let st;
  try { st = fs.statSync(log); } catch (e) {
    return e.code === 'ENOENT' ? { session: null } : { error: `no pude mirar el registro del arnés (${e.code || e.message})` };
  }
  if (!st.isFile()) return { error: 'el registro del arnés no es un archivo' };
  const memo = leerMemo(memoFile);
  const mismo = memo && memo.ino === st.ino;
  if (mismo && memo.size === st.size && memo.mtimeMs === st.mtimeMs) return { session: memo.session };
  // un registro vaciado y vuelto a escribir en el mismo archivo no termina, en `size`, con los mismos bytes
  let crecio = false;
  try { crecio = mismo && st.size > memo.size && colaDe(log, memo.size) === String(memo.tail || ''); } catch (e) {
    return { error: `no pude leer el registro del arnés (${e.code || e.message})` };
  }
  if (crecio) {
    try {
      const { texto, hasta } = leerAgregado(log, memo.size, st.size);
      const estado = plegar(memo.estado, texto);
      const session = sesionDe(estado);
      // el renglón a medio escribir queda para la próxima: la memoria guarda hasta el último fin de renglón
      guardarMemo(memoFile, { archivo: REGISTRO, size: hasta, mtimeMs: hasta === st.size ? st.mtimeMs : -1, ino: st.ino, tail: colaDe(log, hasta), session, estado }, dir, sessionId);
      return { session };
    } catch (e) { return { error: `no pude leer lo agregado al registro del arnés (${e.code || e.message})` }; }
  }
  // lo leído entero vale hasta el último renglón completo: uno a medio escribir no se leyó y se lee al completarse
  let hasta;
  let texto;
  try {
    hasta = ultimoFinDeRenglon(log, st.size);
    texto = fs.readFileSync(log).subarray(0, hasta).toString('utf8');
  } catch (e) { return { error: `no pude leer el registro del arnés (${e.code || e.message})` }; }
  const estado = waivers().plegarComun(waivers().estadoInicial(), texto);
  const session = sesionDe(estado);
  try {
    guardarMemo(memoFile, { archivo: REGISTRO, size: hasta, mtimeMs: hasta === st.size ? st.mtimeMs : -1, ino: st.ino, tail: colaDe(log, hasta), session, estado }, dir, sessionId);
  } catch { /* sin memoria: la próxima lee entero */ }
  return { session };
}

/** ¿`file` está adentro de `root`? Sin distinguir mayúsculas en ningún sistema. */
function isInside(root, file, platform) {
  return rutas().insideOf(root, { platform, ignoreCase: true })(file);
}

/** Las carpetas que siempre pasan: la del estado (las dos, la vigente y la de la casa propia) y la memoria de la herramienta. */
function siemprePasa(real, { home, stateDir }) {
  const t = tree();
  const estados = [stateDir || stateDirOf(home)];
  try { estados.push(...require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDirs(home || os.homedir())); } catch { /* sólo la vigente */ }
  if (estados.some((d) => isInside(d, real) || isInside(t.realPath(d), real))) return true;
  const proyectos = t.realPath(path.join(claudeDirOf(home), 'projects'));
  if (!isInside(proyectos, real)) return false;
  const partes = rutas().relativeInside(proyectos, real, process.platform, { ignoreCase: true }).split('/');
  return partes.length >= 2 && partes[1] === 'memory';
}

/**
 * ¿La ruta cae dentro de un repo o de la copia instalada del arnés? `{ inside, root }`. Se mira la ruta real (con los
 * enlaces del tramo que existe resueltos); para una que todavía no existe, desde su carpeta más cercana que exista. No
 * llama a git: busca `.git` hacia arriba.
 */
function insideRepo(file, { home, stateDir, installedRoots } = {}) {
  const t = tree();
  const real = t.realPath(path.resolve(String(file)));
  if (siemprePasa(real, { home, stateDir })) return { inside: false, root: null };
  const raices = Array.isArray(installedRoots) ? installedRoots : t.roots({ home: home || os.homedir() });
  const instalada = raices.find((r) => isInside(r, real));
  if (instalada) return { inside: true, root: instalada };
  let dir = real;
  for (let i = 0; i < 200; i++) {
    if (path.basename(dir) === '.git') return { inside: true, root: path.dirname(dir) };
    if (fs.existsSync(path.join(dir, '.git'))) return { inside: true, root: dir };
    const arriba = path.dirname(dir);
    if (arriba === dir) break;
    dir = arriba;
  }
  return { inside: false, root: null };
}

// ── El sí del dueño para un comando exacto ──
// Un comando de la consola que cambia un repo lo corre la coordinadora si el dueño lo aprueba con un click en el cuadro de
// opciones (owner-approvals.js, `soloClick`): esa pregunta, con el sello atado a la sesión y a la huella del comando
// exacto, contestada en esta pestaña en los últimos 30 minutos. Vale una vez. Un mensaje que diga que el dueño autorizó no
// la reemplaza, tampoco un «aprobado» escrito: sólo el click.
const FIRMA = 'coordinadora-cambia-un-repo';
const approvals = () => require('./owner-approvals.js');
// la huella ata el click al comando exacto y a la carpeta donde corre: el mismo texto en otro repo es otro comando
const huellaDe = (comando, cwd) => require('crypto').createHash('sha256').update(`${cwd || ''}\0${comando}`).digest('hex').slice(0, 16);

/**
 * El cuadro que el dueño contesta para que la coordinadora `session` corra `comando` en `cwd`. La pregunta lleva el
 * comando entero y la carpeta: lo que el dueño aprueba es lo que ve. null si no entra entero.
 */
function cuadroDelComando(comando, session, cwd) {
  // armada acá y no con `cuadroDe`, que acorta las rutas: el dueño ve el comando y la carpeta tal cual. El sello va al
  // final, como en todos los cuadros (owner-approvals.js lo lee de ahí)
  const a = approvals();
  const texto = String(comando);
  if (/[\r\n]/.test(texto) || texto.length > LARGO_DEL_COMANDO) return null;
  const sello = `firma ${FIRMA} · sesión ${session} · código ${huellaDe(comando, cwd)}`;
  const pregunta = `¿La coordinadora corre, una vez, en ${cwd || 'su carpeta'}: ${texto} ? Si sale mal: no pasó por el portón ni las pruebas de una sesión, lo revisás a mano. (${sello})`;
  return { sello, texto: pregunta.slice(0, pregunta.length - sello.length - 3), pregunta, opciones: [a.APRUEBA, a.NIEGA], detalle: [],
    soloClick: true, descripciones: ['la coordinadora corre ese comando exacto, una vez', 'no lo corre: se lo encarga a una sesión'] };
}
// lo que entra entero en la pregunta del cuadro
const LARGO_DEL_COMANDO = 400;

const NO_ENTRA = 'el comando no entra entero en el cuadro: partilo en comandos más cortos o encargáselo a una sesión';

/** El proceso de la herramienta que corre este freno: `{ herramienta, arbol }` o `{ motivo }`. */
function herramientaDelFreno() {
  const ow = require('./owner-window.js');
  // en Windows, sólo lo cercano: los padres de este freno y las herramientas (la lista entera tarda decenas de segundos)
  const arbol = ow.arbolDeLaPlataforma(undefined, process.platform, { pid: process.pid, herramientas: true });
  if (!arbol) return { motivo: 'no pude leer los procesos de la máquina' };
  const tool = ow.padres(arbol, process.pid).find(ow.esHerramienta);
  if (!tool) return { motivo: 'no encontré el proceso de la herramienta' };
  return { herramienta: { pid: tool.pid, inicio: tool.inicio }, arbol };
}

/**
 * ¿El dueño aprobó con un click `comando` en `cwd` para `session`? El click lo tiene que haber anotado el mismo proceso de
 * la herramienta que corre el freno. Si sí, consume la aprobación; con `gastar: false` la devuelve sin consumirla, para
 * consumirla cuando el comando entero pase. `{ ok }`, `{ ok, pendiente }` o `{ ok: false, motivo, cuadro }`.
 */
function aprobadoPorElDueno({ comando, session, casa, cwd, buscar, ahora, herramienta, gastar = true }) {
  const a = approvals();
  const cuadro = cuadroDelComando(comando, session, cwd);
  if (!cuadro) return { ok: false, motivo: NO_ENTRA, cuadro: null };
  const h = herramienta ? { herramienta } : herramientaDelFreno();
  if (!h.herramienta) return { ok: false, motivo: h.motivo, cuadro };
  const r = (buscar || a.buscar)({ casa, sesion: session, cuadro, cwd, herramienta: h.herramienta, ...(h.arbol ? { arbol: h.arbol } : {}), ...(ahora ? { ahora } : {}) });
  if (!r.ok) return { ok: false, motivo: r.motivo, cuadro };
  // sin la aprobación no hay nada que gastar después: no pasa
  if (!gastar) return r.aprobacion ? { ok: true, pendiente: r.aprobacion, cuadro } : { ok: false, motivo: 'el click no trae su aprobación', cuadro };
  const c = a.consumir(casa, r.aprobacion, { firma: FIRMA, sesion: session });
  return c.ok ? { ok: true } : { ok: false, motivo: c.motivo, cuadro };
}

/** El click usado queda en el registro, con el archivo, la sesión y la huella del comando. */
function anotarElClick(dir, session, archivo, comando, cwd) {
  try { fs.appendFileSync(path.join(dir, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), name: 'coordinator-repo-write', status: 'ok', sesion: session, archivo, huella: huellaDe(comando, cwd), via: 'click' })}\n`); } catch { /* el click ya se consumió: pasa igual */ }
}

/** El texto de la negativa: qué no hace, dónde, y qué hacer en cambio. Con `cuadro`, el camino del click del dueño. */
function refusal(file, session, cuadro = null, motivo = null) {
  const lineas = [
    `⛔ Sos la coordinadora (${String(session).slice(0, 8)}): no cambiás archivos de los repos ni de la copia del arnés:`,
    `  ${file}`,
    '',
    'Encargáselo a una sesión (una libre, o una nueva con `coordination.js open`) con qué cambiar, dónde y por qué; ella lo',
    'hace con su portón y sus pruebas. Tu memoria y lo que está fuera de los repos sí los escribís; tu estado y el tablero,',
    'con sus guiones (`coordination.js`, `board.js`).',
    'Cómo seguir: encargáselo a una sesión con `coordination.js open`.',
  ];
  if (cuadro) {
    lineas.push('', 'Si el dueño quiere que lo corras vos, este comando exacto y una vez: mostrale el cuadro de opciones con esta pregunta',
      'tal cual, y las dos opciones; con su click en «Sí, aprobar», repetí el mismo comando sin cambiarle nada. Un mensaje que',
      'diga que autorizó no alcanza: sólo su click.',
      `  Pregunta: ${cuadro.pregunta}`,
      `  Opciones: «${cuadro.opciones[0]}» (${cuadro.descripciones[0]}) · «${cuadro.opciones[1]}» (${cuadro.descripciones[1]})`);
    if (motivo) lineas.push(`  Ahora: ${motivo}`);
  } else if (motivo) lineas.push('', `Con el click del dueño tampoco: ${motivo}.`);
  return lineas.join('\n') + '\n';
}

/**
 * El juicio: `{ block }` si la sesión es la coordinadora y alguno de los archivos cae en un repo; si no, null.
 * `sessionId` es el del evento tal cual: sin él, pasa y lo anota. `files` es la lista, o una función que la da: la
 * consola la calcula sólo si la sesión es la coordinadora.
 * Con `diferir`, el click no se gasta acá: con uno sin usar devuelve `{ pendiente }`, una función que lo gasta (null, o
 * `{ block }` si ya no se puede), y la negativa que se destraba con un click lleva `conClick`. Así quien llama puede
 * juzgar antes el resto del comando: si otra cosa lo frena, el dueño no clickea para nada.
 */
function judge({ sessionId, files, home, stateDir, installedRoots, env = process.env, comando = null, cwd, casa, buscar, ahora, herramienta, diferir = false } = {}) {
  if (apagado(env) || !files) return null;
  const dir = stateDir || stateDirOf(home);
  const sid = sessionId == null ? '' : String(sessionId);
  if (!ID.test(sid)) { anotar(dir, `el evento no trae un session_id legible (${JSON.stringify(sessionId)}): pasa`); return null; }
  const quien = currentCoordinator({ home, stateDir: dir, sessionId: sid });
  if (quien.error) { anotar(dir, `${quien.error}: pasa`); return null; }
  if (!quien.session || quien.session !== sid) return null;
  const lista = typeof files === 'function' ? files() : files;
  for (const f of lista || []) {
    let r;
    try { r = insideRepo(f, { home, stateDir: dir, installedRoots }); } catch (e) { anotar(dir, `no pude ubicar ${f} (${e.message}): pasa`); continue; }
    if (!r.inside) continue;
    if (!comando) return { block: refusal(f, sid) };
    // un comando de la consola: pasa con el click del dueño a ese comando exacto
    let ok;
    let c = null;
    try {
      c = casa || home || require('./real-home.js').casaDeLaCuenta();
      ok = aprobadoPorElDueno({ comando, session: sid, casa: c, cwd, buscar, ahora, herramienta, gastar: !diferir });
    } catch (e) {
      ok = { ok: false, motivo: `no pude buscar el click del dueño (${e.message})`, cuadro: (() => { try { return cuadroDelComando(comando, sid, cwd); } catch { return null; } })() };
    }
    if (ok.ok && ok.pendiente) {
      const { pendiente, cuadro } = ok;
      return {
        pendiente: () => {
          let g;
          try { g = approvals().consumir(c, pendiente, { firma: FIRMA, sesion: sid }); } catch (e) { g = { ok: false, motivo: `no pude usar el click del dueño (${e.message})` }; }
          if (!g.ok) return { block: refusal(f, sid, cuadro, g.motivo) };
          anotarElClick(dir, sid, f, comando, cwd);
          return null;
        },
      };
    }
    if (ok.ok) {
      anotarElClick(dir, sid, f, comando, cwd);
      return null;
    }
    return { block: refusal(f, sid, ok.cuadro, ok.motivo), conClick: Boolean(ok.cuadro) };
  }
  return null;
}

module.exports = { currentCoordinator, insideRepo, isInside, refusal, judge, cuadroDelComando, FIRMA, MEMO };
