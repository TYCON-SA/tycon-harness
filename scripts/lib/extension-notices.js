'use strict';
// extension-notices.js — los avisos que trae una extensión (un paquete o una integración) y que el núcleo dice cuando
// aplican, en vez de que viajen siempre en las instrucciones de cada sesión.
//
// Cada extensión los declara en `notices.json`, en su carpeta, al lado de su manifiesto:
//   { "notices": [ { "id": "…", "text": "<ruta dentro de la carpeta>",
//                    "when": "session-start" | "before-command" | "after-command",
//                    "commands": ["…"],        // sólo con before-command o after-command, y ahí obligatorio
//                    "repo_files": "<regex>" } ] } // opcional: sobre las rutas que git sigue en el repo
// Va en un archivo aparte y no como clave del manifiesto porque el lector de manifiestos de paquetes rechaza las claves
// que no conoce: un arnés anterior que recibiera la clave nueva dejaría de cargar el paquete entero.
//
// `after-command` sale junto con el resultado del comando (el evento después de la herramienta): es el canal que llega
// al modelo en las dos herramientas. Un comando declarado (`<cli> <palabra> …`) es el CLI y una o más palabras; el comando
// de la sesión dispara si alguno de sus tramos (`&&`, `||`, `;`, `|`, salto de línea), salteadas las asignaciones
// `VAR=valor` del principio, empieza con ese CLI y trae esas palabras entre las que no son opciones: una sola, entre las
// dos primeras; varias, en orden, con sólo valores de opciones delante o entre ellas (el aviso de crear un pedido no
// dispara con el de listarlos, y `--org o` delante o en el medio no lo deja afuera).
//
// Cuándo aplica lo decide el núcleo según el tipo de extensión, no la extensión: un paquete, si está activo para el repo
// (lo de la organización, achicado por el `packs:` del repo); un conector de plataforma, si la organización eligió esa
// plataforma para algo (scripts/lib/platform/platform.js, `chosen`); después, si trae `repo_files`, si alguna ruta del
// repo la cumple. El texto vive dentro de la carpeta de la extensión: una ruta que sale de ahí se rechaza.
//
// Casos: scripts/tests/extension-notices.test.js. Lo usa scripts/hooks/extension-notices.js.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FILE = 'notices.json';
const WHEN = Object.freeze(['session-start', 'before-command', 'after-command']);
const WITH_COMMANDS = Object.freeze(['before-command', 'after-command']);
const KEYS = Object.freeze(['id', 'text', 'when', 'commands', 'repo_files']);
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
// Los plazos de git: el de siempre y el del segundo intento, cuando git no contestó en el primero. Al arrancar una sesión
// varios ganchos lanzan procesos a la vez y, en Windows, el antivirus revisa cada uno: en la VM, git en un repo contesta
// en 0,3-0,7 s con la máquina tranquila y pasaba los 3 s al arrancar, en todas las conversaciones de un día (T-711). El
// gancho no tiene tope propio: el segundo intento cabe. Las dos preguntas de una pasada (la raíz y la lista de archivos)
// comparten un tope (`total`): con un git colgado de verdad, el gancho espera eso y no el doble. `PLAZOS_GIT` se cambia
// en las pruebas
const PLAZOS_GIT = { corto: 3000, largo: 15000, total: 18000 };
const presupuestoNuevo = () => ({ restanteMs: PLAZOS_GIT.total });
const segundos = (ms) => String(Math.round(ms / 100) / 10).replace('.', ',');
// git con su plazo; si vence, una vez más con el largo, dentro de lo que queda del tope de la pasada (`presupuesto`). El
// error que tira lleva el plazo que venció (`plazoMs`)
function gitCon(args, opts = {}, presupuesto = presupuestoNuevo()) {
  const correr = (ms) => {
    const desde = process.hrtime.bigint();
    // con tope de salida: la lista de archivos de un repo grande pasa el de fábrica (1 MiB)
    try { return execFileSync('git', args, { windowsHide: true, encoding: 'utf8', timeout: ms, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024, ...opts }); } finally {
      presupuesto.restanteMs -= Number((process.hrtime.bigint() - desde) / 1000000n);
    }
  };
  const sinTiempo = (plazoMs) => Object.assign(new Error('git: sin tiempo en el tope de la pasada'), { code: 'ETIMEDOUT', plazoMs });
  if (presupuesto.restanteMs <= 0) throw sinTiempo(0);
  try { return correr(Math.min(PLAZOS_GIT.corto, presupuesto.restanteMs)); } catch (e) {
    if (!e || e.code !== 'ETIMEDOUT') throw e;
    const largo = Math.min(PLAZOS_GIT.largo, presupuesto.restanteMs);
    if (largo <= 0) throw sinTiempo(0);
    try { return correr(largo); } catch (e2) { if (e2 && e2.code === 'ETIMEDOUT') e2.plazoMs = largo; throw e2; }
  }
}

// afuera = el camino de vuelta empieza con el tramo `..` (un archivo `..notas.md` está adentro)
const outside = (from, to) => { const back = path.relative(from, to); return !back || back === '..' || back.startsWith(`..${path.sep}`) || path.isAbsolute(back); };

/**
 * La ruta real del texto si `rel` es un archivo dentro de `dir`; si no, `{ problem }`. Se mira dos veces: como texto
 * (`..`, rutas absolutas) y ya resuelta, porque un enlace simbólico —el archivo o una carpeta del camino— puede apuntar
 * afuera, y el gancho imprime ese texto en la sesión. Un enlace en el archivo mismo se rechaza siempre.
 */
function textFile(rel, dir) {
  if (typeof rel !== 'string' || !rel.trim()) return { problem: '«text» tiene que ser la ruta de un archivo' };
  if (path.isAbsolute(rel) || rel.includes('\\')) return { problem: `«text» (${rel}) queda fuera de la carpeta de la extensión` };
  const abs = path.resolve(dir, rel);
  if (outside(dir, abs)) return { problem: `«text» (${rel}) queda fuera de la carpeta de la extensión` };
  let real;
  try {
    if (fs.lstatSync(abs).isSymbolicLink()) return { problem: `«text» (${rel}) es un enlace simbólico: tiene que ser un archivo de la carpeta` };
    real = fs.realpathSync(abs);
    if (outside(fs.realpathSync(dir), real)) return { problem: `«text» (${rel}) queda fuera de la carpeta de la extensión (por un enlace del camino)` };
    if (!fs.statSync(real).isFile()) return { problem: `«text» (${rel}) no es un archivo` };
  } catch (_) { return { problem: `«text» (${rel}) no existe` }; }
  return { file: real };
}

/**
 * Los avisos de la extensión que vive en `dir`.
 * @returns {{notices: Array<{id, file, when, commands: string[]|null, repoFiles: RegExp|null}>, errors: string[]}}
 */
function readNotices(dir) {
  const file = path.join(dir, FILE);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { notices: [], errors: [] };
    return { notices: [], errors: [`${FILE} no se puede leer (${e.code || e.message})`] };
  }
  let json;
  try { json = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw); } catch (e) {
    return { notices: [], errors: [`${FILE} no es JSON válido (${e.message})`] };
  }
  if (!json || typeof json !== 'object' || !Array.isArray(json.notices)) {
    return { notices: [], errors: [`${FILE} tiene que ser { "notices": [ … ] }`] };
  }
  const notices = [];
  const errors = [];
  const seen = new Set();
  json.notices.forEach((n, i) => {
    const where = `${FILE}, aviso ${i + 1}`;
    if (!n || typeof n !== 'object' || Array.isArray(n)) { errors.push(`${where}: tiene que ser un objeto`); return; }
    const bad = [];
    const extra = Object.keys(n).filter((k) => !KEYS.includes(k));
    if (extra.length) bad.push(`clave(s) fuera del vocabulario: ${extra.join(', ')} (van: ${KEYS.join(', ')})`);
    if (typeof n.id !== 'string' || !ID_RE.test(n.id)) bad.push('«id» tiene que ser minúsculas, números y guiones');
    else if (seen.has(n.id)) bad.push(`«id» repetido: ${n.id}`);
    const tf = textFile(n.text, dir);
    if (tf.problem) bad.push(tf.problem);
    if (!WHEN.includes(n.when)) bad.push(`«when» tiene que ser ${WHEN.join(' o ')}`);
    let commands = null;
    if (WITH_COMMANDS.includes(n.when)) {
      if (!Array.isArray(n.commands) || !n.commands.length || !n.commands.every((c) => typeof c === 'string' && c.trim())) {
        bad.push(`«commands» tiene que ser una lista no vacía de comandos (con ${n.when})`);
      } else commands = n.commands.map((c) => c.trim());
    } else if (n.commands !== undefined) bad.push(`«commands» va sólo con ${WITH_COMMANDS.join(' o ')}`);
    let repoFiles = null;
    if (n.repo_files !== undefined) {
      if (typeof n.repo_files !== 'string' || !n.repo_files) bad.push('«repo_files» tiene que ser una expresión regular');
      else { try { repoFiles = new RegExp(n.repo_files); } catch (e) { bad.push(`«repo_files» no es una expresión regular válida (${e.message})`); } }
    }
    if (bad.length) { errors.push(`${where}${typeof n.id === 'string' ? ` (${n.id})` : ''}: ${bad.join('; ')}`); return; }
    seen.add(n.id);
    notices.push({ id: n.id, file: tf.file, when: n.when, commands, repoFiles });
  });
  return { notices, errors };
}

/**
 * La raíz git de `cwd`: `{ root }`, `{ root: null }` si no es un repo, o `{ root: null, error }` si git no contestó
 * (no está, se pasó del tope). «No pude preguntar» no es «no es un repo».
 */
function repoRoot(cwd, presupuesto = presupuestoNuevo()) {
  // sin un .git en el camino (ni GIT_DIR, que lo nombra afuera) no es un repo: no hace falta preguntarle a git, que es lo
  // que tarda. La carpeta que no existe se dice igual que antes
  let existeAntes;
  try { existeAntes = fs.statSync(cwd).isDirectory(); } catch (_) { existeAntes = false; }
  // git sube por la ruta real: una sesión abierta por un enlace a una subcarpeta de un repo tiene el .git arriba de la real
  let real = cwd;
  if (existeAntes) { try { real = fs.realpathSync(cwd); } catch (_) { real = cwd; } }
  if (existeAntes && !process.env.GIT_DIR && !gitMarkerAbove(cwd) && !gitMarkerAbove(real)) return { root: null };
  try {
    return { root: gitCon(['-C', cwd, 'rev-parse', '--show-toplevel'], {}, presupuesto).trim() || null };
  } catch (e) {
    // git sale 128 también con un repo que se niega a abrir (dueño distinto, un worktree cuyo .git apunta a una carpeta
    // que ya no está): con un .git en el camino eso es «no pude preguntar», no «no es un repo»
    let existe;
    try { existe = fs.statSync(cwd).isDirectory(); } catch (_) { existe = false; }
    if (!existe) return { root: null, error: `la carpeta de la sesión (${cwd}) no existe` };
    if (e && e.status === 128 && !gitMarkerAbove(cwd) && !gitMarkerAbove(real)) return { root: null };
    const porque = e && e.plazoMs ? `git no contestó en ${segundos(PLAZOS_GIT.corto)} s ni en un segundo intento de ${segundos(e.plazoMs)} s: suele ser la máquina cargada al arrancar o el antivirus revisando git` : (e && (e.status === 128 ? 'git no lo abre' : (e.code || e.signal))) || 'git no contestó';
    return { root: null, error: `no se pudo saber si ${cwd} es un repo (${porque})` };
  }
}

/** Si hay un `.git` (carpeta o archivo) en `dir` o en alguna carpeta de arriba. */
function gitMarkerAbove(dir) {
  let d = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return true;
    const up = path.dirname(d);
    if (up === d) return false;
    d = up;
  }
}

/** Las rutas que git sigue en `root` (null si no se pudo preguntar: eso no es «no hay ninguna»). */
function trackedFiles(root, presupuesto = presupuestoNuevo()) {
  try {
    return gitCon(['-C', root, 'ls-files', '-z'], {}, presupuesto)
      .split('\0').filter(Boolean);
  } catch (_) { return null; }
}

/**
 * Las extensiones activas para el repo, con su carpeta: hoy, los paquetes (las integraciones las suma el caso de
 * plataforma). Lo que no se pudo saber va en `errors`, no se calla.
 * @returns {{extensions: Array<{kind, name, dir}>, errors: string[]}}
 */
function activeExtensions({ root }) {
  const errors = [];
  const extensions = [];
  try {
    const packs = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'packs.js'));
    // una carpeta pedida con TYCON_PACKS_DIR que no existe es un error que se dice, no «sin paquetes»
    const installed = packs.descubrir(packs.dirPaquetes(), !!process.env.TYCON_PACKS_DIR);
    for (const p of packs.paquetesActivos({ repo: root, instalados: installed })) extensions.push({ kind: 'pack', name: p.nombre, dir: p.dir });
  } catch (e) {
    const why = e && Array.isArray(e.errores) ? e.errores.map((x) => x.motivo).join('; ') : (e && e.message) || String(e);
    errors.push(`no se pudo saber qué paquetes están activos (${why})`);
  }
  return { extensions, errors };
}

/**
 * Los avisos que aplican en `cwd` para el momento `when`.
 * @returns {{notices: Array<{extension, id, file}>, errors: string[]}}
 */
function applicable({ cwd, when }) {
  const presupuesto = presupuestoNuevo();
  const where = repoRoot(cwd, presupuesto);
  const root = where.root;
  // sin saber si es un repo tampoco se sabe qué paquetes declara (`packs:` puede apagarlos): no se dice ningún aviso
  if (where.error) return { notices: [], errors: [`${where.error}: los avisos de las extensiones no se evaluaron`] };
  const { extensions, errors } = activeExtensions({ root });
  let files;
  const out = [];
  for (const ext of extensions) {
    const r = readNotices(ext.dir);
    for (const e of r.errors) errors.push(`${ext.kind === 'pack' ? 'paquete' : 'integración'} ${ext.name}: ${e}`);
    for (const n of r.notices) {
      if (n.when !== when) continue;
      if (n.repoFiles) {
        if (!root) continue;   // fuera de un repo, un aviso que depende del repo no aplica
        if (files === undefined) files = trackedFiles(root, presupuesto);
        if (files === null) { errors.push(`no se pudo listar los archivos de ${root}: el aviso ${n.id} no se evaluó`); continue; }
        if (!files.some((f) => n.repoFiles.test(f))) continue;
      }
      out.push({ extension: `${ext.kind}:${ext.name}`, id: n.id, file: n.file, commands: n.commands });
    }
  }
  return { notices: out, errors };
}

// lo que puede ir delante del comando en su tramo sin ser el comando: palabras de la terminal (`{` abre un grupo) y
// envoltorios sin opciones que lleven valor
const DELANTE = new Set(['do', 'then', 'else', 'if', 'elif', 'while', 'until', '!', '{', 'time', 'nohup', 'exec', 'command', 'env']);
// los envoltorios que corren el comando que sigue después de sus opciones: las que llevan su valor aparte, y cuántas
// palabras sueltas van antes del comando (la duración de `timeout`)
const ENVOLTORIOS = {
  timeout: { conValor: ['-k', '-s', '--kill-after', '--signal'], sueltas: 1 },
  sudo: { conValor: ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-T', '-U', '-R', '--user', '--group', '--close-from', '--chdir', '--host', '--prompt', '--role', '--type', '--command-timeout', '--other-user'], sueltas: 0 },
  xargs: { conValor: ['-a', '-d', '-E', '-I', '-J', '-L', '-n', '-P', '-R', '-S', '-s', '--arg-file', '--delimiter', '--max-lines', '--max-args', '--max-procs', '--max-chars'], sueltas: 0 },
};
// en PowerShell, una asignación delante (`$x = az …`, `$x=az …`): el comando es lo que sigue al `=`
const PS_ASIGNACION = /^\$[A-Za-z_][\w:]*$/;
const PS_ASIGNACION_PEGADA = /^\$[A-Za-z_][\w:]*=(.+)$/;

/**
 * Si el comando de la sesión dispara el comando declarado (`<cli> [palabras…]`): algún tramo (los parte el segmentador de
 * la capa, scripts/lib/command-tokens.js: lo que está entre comillas o en un heredoc es texto, y `$(…)` es su propio tramo),
 * salteadas las asignaciones y las palabras de la terminal del principio (`timeout`, `sudo` y `xargs` con sus opciones;
 * en PowerShell, `$x =`), empieza fuera de comillas con ese CLI (o una ruta que termina en él) y trae las palabras entre
 * las que no son opciones: una sola, entre las dos primeras; varias, en orden, con sólo valores de opciones entre ellas.
 * `gh -R o/r pr checks` dispara `gh pr`; `gh repo view pr` no, ni el CLI escrito en el mensaje de un commit.
 */
function matchesCommand(command, declared, { powershell = false } = {}) {
  const [cli, ...words] = String(declared || '').trim().split(/\s+/);
  if (!cli) return false;
  for (const seg of require(path.join(__dirname, 'command-tokens.js')).segmentos(String(command || ''), { powershell })) {
    let i = 0;
    // el comando, cuando viene pegado a una asignación de PowerShell (`$x=az`)
    let pegado = null;
    for (;;) {
      const f = seg[i];
      if (!f || !f.esBandera) break;
      if (powershell) {
        if (PS_ASIGNACION.test(f.texto) && seg[i + 1] && seg[i + 1].texto === '=') { i += 2; continue; }
        const m = PS_ASIGNACION_PEGADA.exec(f.texto);
        if (m) { pegado = m[1]; break; }
      }
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(f.texto) || DELANTE.has(f.texto)) { i++; continue; }
      const env = ENVOLTORIOS[f.texto];
      if (env) {
        i++;
        // `-k 5` o `-u bot` llevan su valor aparte; `--kill-after=5` y `--foreground`, no
        while (seg[i] && seg[i].texto.startsWith('-')) i += env.conValor.includes(seg[i].texto) ? 2 : 1;
        i += env.sueltas;
        continue;
      }
      break;
    }
    const f = seg[i];
    const texto = pegado !== null ? pegado : (f && f.esBandera ? f.texto : null);
    if (!texto || path.basename(texto.replace(/\\/g, '/')).replace(/\.(exe|cmd)$/i, '') !== cli) continue;
    if (!words.length) return true;
    const toks = seg.slice(i + 1).map((x) => x.texto);
    // las que no son opciones, con una marca si vienen justo después de una opción (pueden ser su valor: `--org o`)
    const libres = [];
    toks.forEach((x, k) => { if (!x.startsWith('-')) libres.push({ x, trasOpcion: k > 0 && toks[k - 1].startsWith('-') && !toks[k - 1].includes('=') }); });
    // una palabra: entre las dos primeras (el valor de una opción delante ocupa un lugar). Varias: en orden, y lo único que
    // puede quedar entre ellas, o delante de la primera, es el valor de una opción. Límite anotado: sin saber qué opción
    // lleva valor, una palabra después de una opción sin valor se toma por su valor (el aviso de crear un pedido dispara
    // con el de listarlos si entre ellos va una opción sin valor): un aviso de más, nunca un freno
    if (words.length === 1) {
      if (libres.slice(0, 2).some((l) => l.x === words[0])) return true;
    } else {
      let j = 0;
      for (const l of libres) {
        if (j === words.length) break;
        if (l.x === words[j]) j++;
        else if (!l.trasOpcion) break;
      }
      if (j === words.length) return true;
    }
  }
  return false;
}

/**
 * Los conectores de plataforma instalados, con su carpeta: `{ extensions, broken, errors }`. `broken`: las carpetas cuyo
 * `integration.json` no se lee o no es válido (no se sabe si son de plataforma), con el motivo: si su aviso es del
 * comando y su nombre es el de una plataforma elegida, se dice que sus reglas no salen.
 */
function platformConnectors() {
  try {
    const INT = require(path.join(__dirname, 'integrations.js'));
    const dir = INT.integrationsDir();
    const { manifests, problems } = INT.listManifests({ dir });
    return {
      extensions: (manifests || []).filter((m) => m.kind === 'platform').map((m) => ({ kind: 'integration', name: m.name, dir: path.join(dir, m.name) })),
      broken: (problems || []).filter((p) => !/^\(/.test(p.name)).map((p) => ({ kind: 'integration', name: p.name, dir: path.join(dir, p.name), reasons: p.reasons })),
      errors: (problems || []).filter((p) => /^\(/.test(p.name)).map((p) => `integraciones: ${p.reasons.join('; ')}`),
    };
  } catch (e) { return { extensions: [], broken: [], errors: [`no se pudo saber qué conectores de plataforma hay (${(e && e.message) || e})`] }; }
}

/**
 * Las plataformas que la organización eligió para algo (`chosen` de la capa), o el motivo por el que no se sabe. La capa
 * se carga recién acá: el gancho suelto (sin la capa al lado) lo dice y sigue con los paquetes.
 */
function chosenPlatforms() {
  let r;
  try { r = require(path.join(__dirname, 'platform', 'platform.js')).chosen(); } catch (e) {
    return { problem: `no se pudo saber qué plataformas eligió la organización (${String((e && e.message) || e).split('\n')[0]})` };
  }
  return r && r.ok ? { names: r.value } : { problem: `no se pudo saber qué plataformas eligió la organización (${(r && r.detail) || 'sin detalle'})` };
}

/**
 * Los avisos `after-command` que dispara `command` en `cwd`. Primero se miran sólo los comandos declarados (barato: corre
 * después de cada comando de la sesión); la configuración y los paquetes activos se preguntan recién si alguno dispara.
 * `yaDichos`: las claves del gancho de lo ya dicho en la sesión (`<tipo>:<nombre>/<id>` de un aviso,
 * `aviso-roto:<texto>` de un problema), que no se vuelve a mirar.
 * La raíz del repo (un git) se pide sólo si un candidato la necesita: uno de paquete (para saber si está activo en el
 * repo) o uno con `repo_files`; uno de plataforma o un conector roto no la usan. Si git no contesta, salen igual los de
 * plataforma que no miran el repo, y se dice que los otros no se evaluaron.
 * El `notices.json` que no se lee se dice sólo si su extensión aplica (un conector elegido, un paquete activo en el
 * repo) o si eso no se pudo saber: el de una que no aplica no es ruido de cada comando.
 * @returns {{notices: Array<{extension, id, file}>, errors: string[]}}
 */
function afterCommand({ cwd, command, powershell = false, yaDichos = [] }) {
  const presupuesto = presupuestoNuevo();
  const errors = [];
  const candidatos = [];
  const dicho = new Set(yaDichos);
  const dispara = (n) => n.when === 'after-command' && n.commands.some((c) => matchesCommand(command, c, { powershell }));
  const conectores = platformConnectors();
  errors.push(...conectores.errors);
  let paquetes = [];
  try {
    const packs = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'packs.js'));
    paquetes = packs.descubrir(packs.dirPaquetes(), !!process.env.TYCON_PACKS_DIR).map((p) => ({ kind: 'pack', name: p.nombre, dir: p.dir }));
  } catch (e) {
    const why = e && Array.isArray(e.errores) ? e.errores.map((x) => x.motivo).join('; ') : (e && e.message) || String(e);
    errors.push(`no se pudo saber qué paquetes hay (${why})`);
  }
  // los problemas de un notices.json, con su extensión: se dicen recién al saber si la extensión aplica
  const ilegibles = [];
  for (const ext of [...conectores.extensions, ...paquetes]) {
    const r = readNotices(ext.dir);
    for (const e of r.errors) {
      const msg = `${ext.kind === 'pack' ? 'paquete' : 'integración'} ${ext.name}: ${e}`;
      if (!dicho.has(`aviso-roto:${msg}`)) ilegibles.push({ ext, msg });
    }
    for (const n of r.notices) if (dispara(n) && !dicho.has(`${ext.kind}:${ext.name}/${n.id}`)) candidatos.push({ ext, n });
  }
  // un conector con el manifiesto roto cuyo aviso dispara este comando: sus reglas no salen, y eso se dice si es elegido
  const rotos = conectores.broken.filter((b) => readNotices(b.dir).notices.some(dispara));
  if (!candidatos.length && !rotos.length && !ilegibles.length) return { notices: [], errors };
  const deTipo = (lista, kind) => lista.some((c) => c.ext.kind === kind);
  let root = null;
  // git no contestó: no se sabe qué paquetes están activos ni qué archivos sigue el repo
  let sinRaiz = false;
  if (deTipo(candidatos, 'pack') || deTipo(ilegibles, 'pack') || candidatos.some((c) => c.n.repoFiles)) {
    const where = repoRoot(cwd, presupuesto);
    if (where.error) {
      sinRaiz = true;
      errors.push(`${where.error}: los avisos de los paquetes y los que miran el repo no se evaluaron`);
    } else root = where.root;
  }
  let elegidas = null;
  if (rotos.length || deTipo(candidatos, 'integration') || deTipo(ilegibles, 'integration')) {
    const ch = chosenPlatforms();
    if (ch.problem) errors.push(ch.problem); else elegidas = ch.names;
  }
  for (const b of rotos) {
    if (!elegidas || elegidas.includes(b.name)) errors.push(`integración ${b.name}: su integration.json no es válido (${b.reasons.join('; ')}): sus reglas no se muestran`);
  }
  let activos = null;
  if (!sinRaiz && (deTipo(candidatos, 'pack') || deTipo(ilegibles, 'pack'))) {
    const act = activeExtensions({ root });
    errors.push(...act.errors);
    activos = act.extensions.map((x) => x.name);
  }
  // sin saber si aplica (la elección o los paquetes activos no se leyeron), el problema se dice
  const aplica = (ext) => {
    const lista = ext.kind === 'integration' ? elegidas : activos;
    return !lista || lista.includes(ext.name);
  };
  for (const { ext, msg } of ilegibles) if (aplica(ext)) errors.push(msg);
  let files;
  const out = [];
  for (const { ext, n } of candidatos) {
    if (ext.kind === 'integration' && !(elegidas && elegidas.includes(ext.name))) continue;
    if (ext.kind === 'pack' && !(activos && activos.includes(ext.name))) continue;
    if (n.repoFiles) {
      if (!root) continue;
      if (files === undefined) files = trackedFiles(root, presupuesto);
      if (files === null) { errors.push(`no se pudo listar los archivos de ${root}: el aviso ${n.id} no se evaluó`); continue; }
      if (!files.some((f) => n.repoFiles.test(f))) continue;
    }
    out.push({ extension: `${ext.kind}:${ext.name}`, id: n.id, file: n.file });
  }
  return { notices: out, errors };
}

module.exports = { FILE, WHEN, readNotices, applicable, afterCommand, matchesCommand, repoRoot, trackedFiles, PLAZOS_GIT };
