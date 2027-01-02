'use strict';
/**
 * signature-sources.js — de dónde sale lo que dice la pregunta de cada firma (owner-approvals.js `cuadroDe`).
 *
 * Lo que la sesión escribe en el comando es una cita: puede no decir lo que se aprueba. Lo que la pregunta dice que hace
 * la firma, qué archivos toca y dónde está lo completo sale de lo mismo que el dueño firmaría si lo abriera: el plan
 * escrito, el diff de los controles, los criterios de la historia, el informe de hallazgos o la nota de la vuelta.
 *
 *   · `partesDe({ firma, palabras, cwd, marcador, estado, destino, sesion })` → `{ queHace, archivos, completo, completoEnPalabras,
 *     fuente, cita }` (el plan suma `revision`, la línea del resultado de su revisión automática; `completoEnPalabras` dice
 *     dónde está lo completo sin la ruta, que va al detalle del cuadro; `queHaceALaVista`, cuando lo que se muestra no es
 *     la fuente), o null si
 *     la firma no tiene fuente propia (la pregunta dice lo que hace el comando), o `{ error }` si no hay nada que firmar
 *     (un cambio de control con el diff vacío, o con rutas que la pregunta no mostraría tal como se firman: no hay
 *     cuadro y el pedido se niega). `fuente` es el texto exacto que se
 *     mostró: entra a la huella del sello, así un click no vale si la fuente cambió después del cuadro.
 *   · `historiaDe(marcador)` → `{ id, titulo }` de la historia de la corrida, o null sin corrida.
 *   · `seccionesDelPlan(texto)` → `{ queHace, archivos }` o `{ error, errores }`: el plan dice qué hace en hasta 3 líneas y
 *     qué archivos toca, o no se firma (lo comprueba `marker.js complete-step approve-plan` antes de la ventana). `error`
 *     junta todo lo que falta en un texto; `errores`, una falta por renglón.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { spawnGit } = require('./clean-git-env.js');
// la lectura única de los commits de un pedido: qué cambia un control, por qué y su riesgo (y qué fichas cierra)
const PR_MESSAGES = require('./pr-messages.js');
// la regla común de rutas del pipeline (nativeRecord, isInside): se pide al usarla
const rutas = () => require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js'));

const PIPELINE = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'pipeline.js');
const PLAN_FILE = 'step-02-bmad-plan.md';
const LINEAS_DEL_PLAN = 3;
// dónde está lo completo, en palabras: el cuadro no muestra la ruta (va a su detalle)
const EL_PLAN = 'el plan, en la carpeta de la ejecución';
const EL_INFORME = 'el informe de hallazgos de la ejecución';
const LA_CARPETA = 'la carpeta de la ejecución';
const laHistoria = (m) => (m && m.storyId ? `la historia ${m.storyId}` : 'la historia de la ejecución');
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

/** El valor de `--opcion` en las palabras del comando (también `--opcion=valor`), o null. */
function valor(palabras, opcion) {
  const p = palabras || [];
  const i = p.indexOf(opcion);
  if (i >= 0) return p[i + 1] != null ? String(p[i + 1]) : null;
  const pegado = p.find((w) => String(w).startsWith(`${opcion}=`));
  return pegado ? String(pegado).slice(opcion.length + 1) : null;
}

// por qué no se leyó la última ruta que no está: «no está» y «no pude leerla» le dicen cosas distintas a la persona
const sinLeer = new Map();
function leer(ruta) {
  try {
    const texto = fs.readFileSync(ruta, 'utf8');
    sinLeer.delete(ruta);
    return texto;
  } catch (e) {
    if (e.code !== 'ENOENT' && ruta) sinLeer.set(ruta, e.code || e.message); else sinLeer.delete(ruta);
    return null;
  }
}
const porQueNo = (ruta) => (ruta && sinLeer.has(ruta) ? ` (no pude leerlo: ${sinLeer.get(ruta)})` : '');

/**
 * El repo de la corrida: el del marcador o, en un marcador viejo sin él, la raíz de git de su historia absoluta. Nunca la
 * carpeta desde donde corre el proceso: la pregunta de firma no puede cambiar según dónde se lanzó. Sin ninguno, null.
 */
function repoDelMarcador(m) {
  if (!m) return null;
  const r = require(path.join(PIPELINE, '..', 'lib', 'run-dir.js')).rutasDeLaCorrida(m);
  return r && typeof r.repoPath === 'string' && path.isAbsolute(r.repoPath) ? r.repoPath : null;
}

function rutaDeLaHistoria(m) {
  if (!m || !m.storyPath) return null;
  if (path.isAbsolute(m.storyPath)) return m.storyPath;
  const repo = repoDelMarcador(m);
  return repo ? path.join(repo, m.storyPath) : null;
}

/** La historia de la corrida con su título (`title:` del frontmatter), o null sin corrida. */
function historiaDe(m) {
  if (!m || !m.storyId) return null;
  const texto = leer(rutaDeLaHistoria(m) || '');
  const fm = texto && /^---\r?\n([\s\S]*?)\r?\n---/.exec(texto);
  const t = fm && /^title:\s*(.+?)\s*$/m.exec(fm[1]);
  const titulo = t ? t[1].replace(/^(["'])(.*)\1$/, '$2').trim() : null;
  return { id: String(m.storyId), titulo: titulo || null };
}

/**
 * La carpeta de la corrida de la sesión del marcador, sin crearla, con el porqué si no está: `{ dir, motivo, error, sinRepo }`.
 * `error`: no se pudo calcular (la clave de la historia, una carpeta que no se lee), que no es lo mismo que «no hay»; se
 * reintenta una vez, porque con la máquina cargada el recorrido de las historias puede no terminar a tiempo (T-1769).
 */
function carpetaConMotivo(m) {
  if (!m || !m.storyId) return { dir: null, motivo: 'la sesión no tiene una ejecución abierta', error: false };
  const repo = repoDelMarcador(m);
  if (!repo) return { dir: null, motivo: `el marcador de la historia ${m.storyId} no dice su repo ni trae su historia con ruta absoluta`, error: false, sinRepo: true };
  const una = () => {
    try { return require(path.join(PIPELINE, '..', 'lib', 'run-dir.js')).resolveRunDirInfo(repo, String(m.storyId), false, rutaDeLaHistoria(m) || undefined, { marker: m }); } catch (e) {
      return { dir: null, motivo: String((e && e.message) || e).split('\n')[0], error: true };
    }
  };
  const r = una();
  return r.error ? una() : r;
}

/** La carpeta de la corrida de la sesión del marcador, sin crearla; null sin corrida o sin clave. */
function carpetaDeLaCorrida(m) {
  const c = carpetaConMotivo(m);
  // sin carpeta, las firmas de esa corrida no se listan: se dice, para que la lista corta no parezca completa
  if (c.sinRepo || c.error) process.stderr.write(`⚠️  ${c.sinRepo ? c.motivo : `no pude calcular la carpeta de la ejecución de la historia ${m.storyId} (${c.motivo})`}: sus firmas no entran en la lista.\n`);
  return c.dir;
}

/** El cuerpo de la sección `## <titulo>` del markdown, sin el título; null si no está. */
function seccion(texto, titulo) {
  const lineas = String(texto).split(/\r?\n/);
  const i = lineas.findIndex((l) => new RegExp(`^##\\s+${titulo}\\s*$`, 'i').test(l.trim()));
  if (i < 0) return null;
  const fin = lineas.findIndex((l, k) => k > i && /^#{1,2}\s/.test(l));
  return lineas.slice(i + 1, fin < 0 ? undefined : fin);
}
const renglones = (cuerpo) => (cuerpo || []).map((l) => l.replace(/^\s*(?:[-*]|\d+\.)\s+/, '').trim()).filter(Boolean);

function seccionesDelPlan(texto) {
  const queHace = renglones(seccion(texto, 'Qué hace'));
  // varios archivos en un renglón se separan por «, », salvo dentro de una anotación entre paréntesis («(nuevo, 20 líneas)»)
  const archivos = renglones(seccion(texto, 'Archivos')).flatMap((l) => l.split(/,\s+(?![^(]*\))/)).map((a) => a.replace(/`/g, '').trim()).filter(Boolean);
  // todo lo que falta junto: de a una, la sesión se entera de la segunda en la vuelta siguiente
  const errores = [];
  if (!queHace.length) errores.push('el plan no dice qué hace en hasta 3 líneas: falta la sección «## Qué hace». Agregala al plan con hasta 3 líneas llanas de qué cambia');
  else if (queHace.length > LINEAS_DEL_PLAN) errores.push(`el plan no dice qué hace en hasta 3 líneas: su sección «## Qué hace» tiene ${queHace.length}. Dejala en 3 líneas llanas`);
  if (!archivos.length) errores.push('el plan no dice qué archivos toca: falta la sección «## Archivos». Agregala al plan con un archivo por renglón («- ruta»)');
  if (errores.length) return { error: errores.join('; y '), errores };
  return { queHace, archivos };
}

/**
 * El plan escrito de la corrida: `{ ruta, texto, motivo, error }`; `texto` null si no está, y sin carpeta `motivo` dice por
 * qué (`error`: no se pudo calcular, no es que falte).
 */
function planDe(m) {
  const c = carpetaConMotivo(m);
  const ruta = c.dir ? path.join(c.dir, PLAN_FILE) : null;
  return { ruta, texto: ruta ? leer(ruta) : null, motivo: c.motivo || null, error: !!c.error };
}

/**
 * La línea del resultado de la revisión automática de este plan (lib/plan-review.js), o null sin estado o sin destino. La
 * línea entra en la fuente: la huella ata el click también a lo que dijo la revisión.
 */
function revisionDelPlan(m, estado, destino) {
  if (!estado || !destino || !m) return null;
  // si no se puede leer, el cuadro lo dice: sin la línea se leería como «no hubo revisión»
  try { return require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'plan-review.js')).lineaDelCuadro({ estado, destino, marker: m }); } catch (e) {
    return { linea: `no pude leer su resultado (${String((e && e.message) || e).split('\n')[0]})`, detalle: [] };
  }
}

function delPlan(palabras, m, { estado, destino, cwd = null } = {}) {
  const cita = valor(palabras, '--approved') || valor(palabras, '--mockup-approved');
  // sin corrida, el plan de un cambio sin historia en un modo que lo trae: el mismo cuadro, con el plan del camino corto
  if (!(m && m.storyId) && estado && destino) {
    let sinHistoria;
    try {
      sinHistoria = require(path.join(path.dirname(PIPELINE), 'lib', 'storyless-plan.js')).partesDelCuadro({ estado, destino, cwd, cita });
    } catch (e) {
      return { error: `no pude leer el plan del cambio sin historia (${String((e && e.message) || e).split('\n')[0]}): no armo el cuadro` };
    }
    if (sinHistoria) return sinHistoria;
  }
  const { ruta, texto, motivo, error } = planDe(m);
  // la carpeta que no se pudo calcular (no la que falta) no arma el cuadro: el plan puede estar, y el click del dueño se
  // perdía porque al repetir el comando el plan ya aparecía y la pregunta era otra (T-1769). El motivo va a quien pidió la
  // firma
  if (texto == null && error) {
    return { error: `no pude ubicar la carpeta de la ejecución (${motivo}), tampoco al reintentar: no sé si hay un plan escrito, así que no armo el cuadro (con el plan presente, la pregunta sería otra y el click no serviría). Volvé a pedir la firma; si sigue, avisale a la coordinadora` };
  }
  // sin el plan escrito tampoco: la aprobación no dejaría programar, y el click se perdería. Con la misma cuenta que cierra
  // «Armar el plan» (plan-review.js `missingPlan`). Un marcador que no dice su repo no dice dónde iba el plan: ahí no se
  // sabe si falta, y el cuadro lo dice
  if (repoDelMarcador(m)) {
    const falta = require(path.join(path.dirname(PIPELINE), 'lib', 'plan-review.js')).missingPlan(m, { file: ruta, texto, error: sinLeer.get(ruta) || null });
    if (falta && falta.unreadable) return { error: `${falta.text}, así que no armo el cuadro: puede que el plan esté. Arreglá la lectura de ${falta.file} y volvé a pedir la firma` };
    if (falta) return { error: `${falta.text}, así que no armo el cuadro: esa aprobación no dejaría programar y el click se perdería. Escribí el plan en ${falta.file || `${PLAN_FILE} de la carpeta de la ejecución (la crea pipeline.js run-dir --create)`} y volvé a pedir la firma` };
  }
  // la nota de por qué no se leyó va aparte: la línea se recorta, y una ruta larga se la comería
  if (texto == null) return { queHace: [`no encuentro el plan escrito${ruta ? ` en ${ruta}` : ' (la sesión no tiene una ejecución con carpeta)'}`], nota: porQueNo(ruta).trim() || null, fuente: '', cita };
  const revision = revisionDelPlan(m, estado, destino);
  const fuente = revision ? `${texto}\n${revision.linea}\n${revision.detalle.join('\n')}` : texto;
  const s = seccionesDelPlan(texto);
  // una falta por renglón; si faltan las dos, a la vista van juntas en un renglón corto que el cuadro no corta, y cada
  // una entera en el detalle
  const corto = (e) => {
    const f = /falta la sección «## ([^»]+)»/.exec(e);
    if (f) return `le falta «## ${f[1]}»`;
    const n = /«## Qué hace» tiene (\d+)/.exec(e);
    return n ? `su «## Qué hace» tiene ${n[1]} líneas (van hasta ${LINEAS_DEL_PLAN})` : e;
  };
  const lasDos = s.errores && s.errores.length === 2 && s.errores.every((e) => /falta la sección/.test(e));
  const aLaVista = !s.errores || s.errores.length < 2 ? null : lasDos ? ['al plan le faltan las secciones «## Qué hace» y «## Archivos»: agregalas antes de pedir la firma']
    : [`el plan: ${s.errores.map(corto).join(' y ')}: corregilo antes de pedir la firma`];
  if (s.error) return { queHace: s.errores, ...(aLaVista ? { queHaceALaVista: aLaVista } : {}), completo: ruta, completoEnPalabras: EL_PLAN, fuente, cita, revision };
  return { queHace: s.queHace, archivos: s.archivos, completo: ruta, completoEnPalabras: EL_PLAN, fuente, cita, revision };
}

// volver a aprobar la maqueta (`approve-mockup`): firma como el plan, pero el cuadro es de la maqueta. Nombra la huella
// aprobada y la de ahora, y si cambian los textos que se comparan con la pantalla. La versión aprobada se lee del último
// commit, y sólo si su huella es la aprobada: sin ella, el cuadro dice que no sabe.
const LA_MAQUETA = 'la maqueta, en la carpeta de la guía del tester';
const SI_SALE_MAL_MAQUETA = 'se construye contra una maqueta que no querías, y la pantalla se compara con esos textos; se vuelve a aprobar la maqueta y se corrige la pantalla';
function deLaMaqueta(palabras, m) {
  const que = 'volver a aprobar la maqueta de una story';
  const cita = valor(palabras, '--approved');
  const mk = require(path.join(PIPELINE, '..', 'mockup.js'));
  const historia = rutaDeLaHistoria(m);
  let p = null;
  try { p = historia ? mk.mockupPaths(historia) : null; } catch (_) { p = null; }
  const html = p ? leer(p.mockup) : null;
  if (html == null) {
    const linea = p ? `no encuentro la maqueta en ${p.mockup}${porQueNo(p.mockup)}` : 'no sé dónde está la maqueta: la sesión no tiene una historia que la ubique';
    return { que, queHace: [linea], fuente: linea, cita, siSaleMal: SI_SALE_MAL_MAQUETA };
  }
  const nueva = mk.mockupHash(html);
  // la aprobada es la que anotó la ejecución (como la mira approve-mockup); el archivo de aprobación del repo no la prueba
  const vieja = m && m.mockupApproval && m.mockupApproval.sha256 ? String(m.mockupApproval.sha256) : null;
  const corta = (h) => h.slice(0, 12);
  const lineas = [];
  let textos = 'sin comparar';
  if (!vieja) lineas.push(`Primera aprobación de la maqueta en esta ejecución: huella ${corta(nueva)}`);
  else if (vieja === nueva) lineas.push(`La maqueta no cambió desde su aprobación: huella ${corta(nueva)}`);
  else {
    lineas.push(`Huella: ${corta(vieja)} → ${corta(nueva)}`);
    const r = git(path.dirname(p.mockup), ['show', `HEAD:./${path.basename(p.mockup)}`]);
    const antes = r.status === 0 && mk.mockupHash(r.stdout) === vieja ? mk.mockupTexts(r.stdout) : null;
    const ahora = mk.mockupTexts(html);
    if (!antes || !ahora) {
      textos = 'no sé';
      lineas.push('No sé si los textos que se comparan con la pantalla son los mismos: la versión aprobada no está en el último commit');
    } else {
      // como los compara la capa 10: por su texto, en cualquier pantalla; el motivo de una casilla es otra cosa
      const de = (ts) => [...new Set(ts.map((x) => `${x.kind === 'title' ? 'title' : ''}\u0000${String(x.text).replace(/\s+/g, ' ').trim()}`))];
      const a = de(antes); const b = de(ahora);
      const sale = a.filter((x) => !b.includes(x)); const entra = b.filter((x) => !a.includes(x));
      const nombres = (xs) => xs.slice(0, 3).map((x) => `«${x.split('\u0000')[1]}»`).join(', ') + (xs.length > 3 ? ` y ${xs.length - 3} más` : '');
      if (!sale.length && !entra.length) { textos = 'iguales'; lineas.push('Los textos que se comparan con la pantalla son los mismos: cambió el dibujo'); }
      else {
        textos = 'distintos';
        lineas.push(`Cambian los textos que se comparan con la pantalla: ${[sale.length ? `sale ${nombres(sale)}` : '', entra.length ? `entra ${nombres(entra)}` : ''].filter(Boolean).join('; ')}`);
      }
    }
  }
  return { que, queHace: lineas, completo: p.mockup, completoEnPalabras: LA_MAQUETA, fuente: [vieja || '', nueva, textos, ...lineas].join('\n'), cita, siSaleMal: SI_SALE_MAL_MAQUETA };
}

// sin programas externos: el cuadro se arma antes de la firma, y el repo lo nombra el comando. Las rutas van literales: un
// comodín o un «:(glob)» de la sesión no le hace mostrar a la pregunta archivos que el guion no firma
// Sin las variables que llevan git a otro repo (GIT_DIR, GIT_WORK_TREE…), como run-base-controls.sh: el cuadro y el
// guion leen el mismo repo
const GIT_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|INDEX_FILE|WORK_TREE|COMMON_DIR|PREFIX|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/.test(k)));
// String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
const git = (dir, args) => spawnGit(String(dir), ['-c', 'core.fsmonitor=false', '--literal-pathspecs', ...args], { timeout: 20000, maxBuffer: 32 * 1024 * 1024, env: GIT_ENV });

/**
 * El commit de una revisión que escribió la sesión: `{ sha }`, o `{ motivo }` con por qué no. Lo que empieza con «-»
 * sería una opción de git, no una revisión.
 */
function commitDe(raiz, rev) {
  const r = String(rev || '');
  if (!r || r.startsWith('-') || /[\s\0]/.test(r)) return { motivo: `«${r}» no es una versión de ${raiz}` };
  return objetoDe(raiz, `${r}^{commit}`, `«${r}» no es una versión de ${raiz}`);
}

/** El blob de una ruta en un commit ya resuelto: `{ sha }`, `{ sha: 'borrado' }` si no está, o `{ motivo, gitFallo }`. */
function blobDe(raiz, commit, ruta) {
  const b = objetoDe(raiz, `${commit}:${ruta}`, null);
  return b.sha || b.gitFallo ? b : { sha: 'borrado' };
}

/** `rev-parse` de un objeto: `{ sha }`; `{ motivo }` si no existe; `{ motivo, gitFallo: true }` si git no pudo contestar. */
function objetoDe(raiz, objeto, noExiste) {
  const v = git(raiz, ['rev-parse', '--verify', '--quiet', '--end-of-options', objeto]);
  if (v.status === 0) return { sha: v.stdout.trim() };
  // con --quiet, lo que no existe sale 1 sin decir nada; lo demás es que git no pudo contestar
  if (v.status === 1 && !String(v.stderr || '').trim()) return { motivo: noExiste };
  const por = v.error ? (v.error.code || v.error.message) : String(v.stderr || '').trim().split('\n')[0] || `git salió ${v.status}`;
  return { motivo: `git no pudo leer ${raiz} (${por})`, gitFallo: true };
}

// los de control (C0 y C1), los de formato, que no se ven o dan vuelta el texto (ancho cero, dirección, guion blando), los
// separadores de renglón y de párrafo, que lo parten como un salto, los que se ignoran al mostrar (rellenos, selectores de
// variante), los de uso privado, que cada fuente dibuja a su manera, y el braille en blanco
const CLASE_QUE_NO_SE_VE = '[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}\\p{Default_Ignorable_Code_Point}\\p{Co}\\u{2800}]';
const NO_SE_VE = new RegExp(CLASE_QUE_NO_SE_VE, 'u');
// una marca de acento sin letra base (al principio, o después de algo que no es letra, número ni otra marca) se monta
// sobre lo que tiene al lado; con su letra es una tilde compuesta y se ve
const MARCA_SUELTA = /(^|[^\p{L}\p{N}\p{M}])\p{M}/u;
const NO_SE_VE_UNO = new RegExp(`^${CLASE_QUE_NO_SE_VE}$`, 'u');
const ES_BASE = /^[\p{L}\p{N}\p{M}]$/u;
// la ruta, para nombrarla en un motivo: con los escapes de JSON y con lo que no se ve escrito como su código, así se lee.
// Se decide sobre la ruta cruda, carácter por carácter: una marca detrás de un salto sigue sin letra base aunque el
// motivo escriba el salto con letras («\n»)
const rutaALaVista = (r) => {
  let t = '';
  let base = false;
  for (const c of String(r)) {
    const json = JSON.stringify(c).slice(1, -1);
    const suelta = /^\p{M}$/u.test(c) && !base;
    t += json !== c ? json : (NO_SE_VE_UNO.test(c) || suelta) ? `\\u{${c.codePointAt(0).toString(16)}}` : c;
    // una marca suelta tampoco es base de la que sigue
    base = ES_BASE.test(c) && !suelta;
  }
  return t.length > 120 ? `${t.slice(0, 120)}…` : t;
};
// las opciones que lee el guion (run-base-controls.sh `opt`), que sólo las lee separadas de su valor: pegadas con «=», la
// pregunta mostraría lo que el guion no firma
const OPCIONES_DEL_GUION = ['--root', '--base', '--entries', '--file', '--rev', '--out', '--range', '--expect'];
// el guion de los controles de este mismo árbol: arma la lista de una firma por rango como la arma al firmar
const GUION_DE_CONTROLES = path.join(__dirname, '..', 'ci', 'run-base-controls.sh');
// su entrada de node, que corre el mismo programa: el pedido que la nombra (la forma de Windows) arma la lista con el
// node de este proceso, sin bash en el medio
const ENTRADA_DE_CONTROLES = path.join(__dirname, '..', 'ci', 'run-base-controls-window.js');
const porLaEntrada = (palabra) => String(palabra || '').replace(/['"]/g, '').split(/[\\/]/).pop().toLowerCase() === path.basename(ENTRADA_DE_CONTROLES);

/**
 * Las rutas de una firma por rango (`approve --base <rev> --range <base>...<punta> --expect <huella>`), que no nombra los
 * archivos: las arma el guion desde el pedido, como al firmar (`entries`), y tienen que dar la huella que pide el
 * comando. `{ rutas, entradas }`, `{ error }`, o null si el comando no es por rango.
 */
function rutasDelRango(palabras, raiz) {
  const l = listaDelRango(palabras, raiz);
  if (!l || l.error) return l;
  for (const e of l.entradas) {
    if (!e || typeof e.path !== 'string' || !e.path) return { error: 'la lista de la firma por rango trae una entrada sin ruta' };
    const no = porQueNoSeVe(e.path);
    if (no) return { error: `la ruta «${rutaALaVista(e.path)}» de la lista ${no}` };
  }
  return { rutas: l.entradas.map((e) => e.path), entradas: l.entradas };
}

// La lista de una firma por rango, armada una vez por proceso del freno: el cuadro, la clasificación y el chequeo previo
// la piden en la misma decisión, y cada armado lleva unos segundos de los que tiene el freno (fila A10). Se recuerda por
// la carpeta y las palabras del comando; el `sello` (los commits que el guion resolvió) deja que el chequeo previo la
// reuse sólo si nada se movió desde entonces. Se recuerda con el plazo que tuvo: una que no terminó en su plazo se vuelve
// a armar si ahora el plazo es más largo (la coordinadora sin reloj encima tiene más que el freno).
const LISTAS = new Map();
// Cuánto se espera al guion que arma la lista. El armado lanza decenas de procesos de git, y con la máquina cargada o
// lenta tarda varias veces más: con un plazo fijo, la firma fallaba aunque al freno le sobrara tiempo. Cuando lo
// consulta el freno de seguridad, la lista usa lo que le queda a su reloj (owner-window.js `quedaAlFreno`) menos la
// reserva para lo que viene después: la clase, el chequeo del guion, el cuadro y la respuesta. Nunca menos que el piso,
// ni más que el techo (el reloj del freno no pasa de 50 s). Sin freno que lo consulte, el piso: quien la pide puede
// tener su propio tope (a la oficina la cortan a los 30 s). El techo lo pide quien sabe que nadie lo corta encima
// (`sinRelojEncima`): la coordinadora cuando le pasa la firma al dueño, o el cuadro que el freno ya armó no se podría
// volver a armar un paso después con la misma carga.
const PISO_DE_LA_LISTA_MS = 15000;
const TECHO_DE_LA_LISTA_MS = 40000;
const RESERVA_DESPUES_DE_LA_LISTA_MS = 10000;

// cómo empieza el motivo de una lista que no terminó en su plazo: quien niega el pedido lo reconoce por acá
const LISTA_SIN_TERMINAR = 'no pude armar la lista de la firma por rango (el guion no terminó en ';
/** ¿El motivo es el de una lista que no terminó en su plazo? Ahí el comando está bien: se repite, no se rearma. */
const esListaSinTerminar = (motivo) => String(motivo || '').startsWith(LISTA_SIN_TERMINAR);

let SIN_RELOJ = false;
/** Corre `fn` sabiendo que nadie la corta encima: las listas que arme adentro esperan el techo. Lo que devuelva `fn`. */
function sinRelojEncima(fn) {
  const antes = SIN_RELOJ;
  SIN_RELOJ = true;
  try { return fn(); } finally { SIN_RELOJ = antes; }
}

/** ¿Lo consulta el freno de seguridad, con su reloj? */
function conRelojDelFreno(env = process.env, ahora = Date.now()) {
  try { return require('./owner-window.js').quedaAlFreno(env, ahora) !== null; } catch (_) { return false; }
}

/** El plazo del armado de la lista de una firma por rango, en ms. */
function plazoDeLaLista(env = process.env, ahora = Date.now()) {
  let queda = null;
  try { queda = require('./owner-window.js').quedaAlFreno(env, ahora); } catch (_) { queda = null; }
  if (typeof queda !== 'number' || !Number.isFinite(queda)) return SIN_RELOJ ? TECHO_DE_LA_LISTA_MS : PISO_DE_LA_LISTA_MS;
  return Math.min(TECHO_DE_LA_LISTA_MS, Math.max(PISO_DE_LA_LISTA_MS, queda - RESERVA_DESPUES_DE_LA_LISTA_MS));
}
// la opción tal como la lee el guion (`opt` de run-base-controls.sh): sólo separada de su valor
const opcionDelGuion = (palabras, o) => { const i = (palabras || []).indexOf(o); return i >= 0 && palabras[i + 1] != null ? String(palabras[i + 1]) : null; };

/**
 * La lista que firma `approve --base <rev> --range <base>...<punta> --expect <huella>`, armada por el guion (`entries`):
 * `{ entradas, sello }`, `{ error }`, o null si el comando no es por rango (o trae una opción pegada con «=», que el
 * guion no lee: ahí no se arma nada). Si el guion no termina en su plazo no hay lista: el error dice el plazo y cómo
 * seguir, y el pedido se niega. `env` y `ahora` son para las pruebas.
 */
function listaDelRango(palabras, raiz, { env = process.env, ahora = Date.now() } = {}) {
  const p = (palabras || []).map(String);
  if (p.some((w) => OPCIONES_DEL_GUION.some((o) => w.startsWith(`${o}=`)))) return null;
  if (!p.includes('--range') || p.includes('--entries') || p.includes('--file')) return null;
  const base = opcionDelGuion(p, '--base');
  const rango = opcionDelGuion(p, '--range');
  const huella = opcionDelGuion(p, '--expect');
  if (!base || base.startsWith('--') || !rango || rango.startsWith('--')) return { error: 'la firma por rango no dice su base o su rango: no sé qué archivos de control firma' };
  if (!/^[0-9a-f]{64}$/.test(String(huella || ''))) return { error: 'la firma por rango no trae --expect con la huella de su lista: no sé qué archivos de control firma' };
  const clave = JSON.stringify([path.resolve(raiz), base, rango, huella]);
  const plazo = plazoDeLaLista(env, ahora);
  const antes = LISTAS.get(clave);
  if (antes && !(antes.sinTerminar && plazo > antes.plazo)) return antes.lista;
  const porNode = porLaEntrada(p[0]);
  // si el reloj del freno corta acá, lo dice; lo que sigue ya no es la lista, y un corte posterior no la culpa
  const etapa = (texto) => { try { require('./owner-approvals.js').anotarEtapa(texto, env); } catch (_) { /* sin dónde anotarlo, sigue */ } };
  etapa('armando la lista de la firma por rango');
  const r = spawnSync(porNode ? process.execPath : 'bash', [porNode ? ENTRADA_DE_CONTROLES : GUION_DE_CONTROLES, 'entries', '--root', raiz, '--base', base, '--range', rango, '--expect', huella],
    { cwd: raiz, windowsHide: true, encoding: 'utf8', timeout: plazo, maxBuffer: 8 * 1024 * 1024 });
  etapa('decidiendo la firma, después de armar la lista por rango');
  let leido = null;
  try { leido = r.status === 0 ? JSON.parse(String(r.stdout).trim()) : null; } catch (_) { leido = null; }
  let l;
  if (r.error && r.error.code === 'ETIMEDOUT') {
    // lo que alcanzó a decir un guion cortado no es el motivo: el motivo es que no terminó
    // la variable del reloj sólo cambia algo cuando el plazo salió del reloj del freno
    const subir = conRelojDelFreno(env, ahora) ? '; si TYCON_SAFETY_TIMEOUT_S está por debajo de 50 en el entorno de la herramienta, subila' : '';
    l = { error: `${LISTA_SIN_TERMINAR}${Math.round(plazo / 1000)} s: la máquina está cargada o es lenta). No se firmó nada. Volvé a correr el mismo comando cuando baje la carga${subir}` };
  } else if (!leido || !Array.isArray(leido.entries) || !leido.entries.length) {
    const dijo = String(r.stderr || r.stdout || '').trim().split('\n').pop() || (r.error && r.error.message) || 'el guion no contestó';
    // lo que dijo el guion no se puede leer como una lista sin terminar (`esListaSinTerminar`)
    const motivo = dijo.startsWith('el guion no terminó') ? `dijo: ${dijo}` : dijo;
    l = { error: `no pude armar la lista de la firma por rango (${motivo.slice(0, 200)})` };
  } else l = { entradas: leido.entries, sello: typeof leido.sello === 'string' ? leido.sello : null };
  // también la que no contestó a tiempo: volver a pedirla con el mismo plazo gastaría otro plazo entero del freno
  LISTAS.set(clave, { lista: l, plazo, sinTerminar: Boolean(r.error && r.error.code === 'ETIMEDOUT') });
  return l;
}

/**
 * Por qué una ruta no se vería en la pregunta tal como se firma, o null: «, » arma otra ruta en la lista, un salto, un
 * carácter de control, uno invisible o un separador de renglón cambian el texto, y los espacios de más, en las puntas o
 * que no son el común se ven como uno solo (owner-approvals.js `cuadroDe` junta los espacios).
 */
function porQueNoSeVe(ruta) {
  if (NO_SE_VE.test(ruta) || MARCA_SUELTA.test(ruta)) return 'trae un salto de línea, un carácter de control o uno que no se ve';
  if (ruta.includes(', ')) return 'trae «, », que en la pregunta se lee como el fin de una ruta y el principio de otra';
  if (ruta !== ruta.trim() || / {2}/.test(ruta) || /[^\S ]/.test(ruta)) return 'trae espacios en las puntas, seguidos o que no son el común, y la pregunta los muestra distintos';
  return null;
}

/**
 * Las rutas que firma el comando: `{ rutas, entradas }`, `{ error }` si no se pueden mostrar tal cual (entonces no hay
 * cuadro que aprobar), o null sin `--entries` ni `--file` (el guion sale con su uso: no firma nada).
 */
function rutasDelComando(palabras) {
  const pegada = (palabras || []).map(String).find((w) => OPCIONES_DEL_GUION.some((o) => w.startsWith(`${o}=`)));
  if (pegada) {
    const o = pegada.slice(0, pegada.indexOf('='));
    return { error: `${o}=… no lo lee el guion, que lee «${o} <valor>»: la pregunta mostraría otra cosa que lo que se firma` };
  }
  const crudo = valor(palabras, '--entries');
  const archivo = valor(palabras, '--file');
  if (crudo == null) {
    if (archivo == null) return null;
    if (!archivo || archivo.startsWith('--')) return { error: '--file no dice qué archivo de control se firma' };
    const no = porQueNoSeVe(archivo);
    return no ? { error: `la ruta «${rutaALaVista(archivo)}» de --file ${no}` } : { rutas: [archivo], entradas: null };
  }
  let entradas;
  try { entradas = JSON.parse(crudo); } catch (_) { return { error: '--entries no es JSON: no sé qué archivos de control se firman' }; }
  if (!Array.isArray(entradas) || !entradas.length) return { error: '--entries no es una lista de archivos con su ruta: no sé qué se firma' };
  const vistas = new Set();
  for (let i = 0; i < entradas.length; i++) {
    const e = entradas[i];
    if (!e || typeof e.path !== 'string' || !e.path) return { error: `la entrada ${i + 1} de --entries no trae ruta: no sé qué archivo firma` };
    const no = porQueNoSeVe(e.path);
    if (no) return { error: `la ruta «${rutaALaVista(e.path)}» de --entries ${no}` };
    if (vistas.has(e.path)) return { error: `la ruta «${rutaALaVista(e.path)}» está dos veces en --entries: la pregunta contaría un archivo de más` };
    vistas.add(e.path);
  }
  return { rutas: entradas.map((e) => e.path), entradas };
}

/**
 * Lo que los commits de `rango` (o el commit `uno`) declaran sobre el cambio: `{ cambia, porque, riesgo, reemplazadas,
 * altoAntes, texto, vueltas }`; null si ninguno declara nada; undefined si git no pudo leer los commits (no se sabe: el
 * cuadro queda como siempre). `texto` (lo que el cuadro muestra) entra en la huella: otro texto pide otro click.
 *
 * El cuadro muestra el ESTADO FINAL: los tres renglones del commit más nuevo que explica algo, tenga código o no. La sesión
 * reescribe la explicación entera en cada vuelta. Sin esto, un pedido con varias vueltas de revisión muestra cada
 * renglón una vez por vuelta, pegado con «·», y el dueño no sabe cuál firma. Las vueltas de antes van en
 * `vueltas` (del commit más nuevo al más viejo, cada uno con lo que declaró), que el historial escribe a un archivo
 * (ver `historialDeExplicaciones`). `reemplazadas` cuenta las vueltas con algo que el cuadro no muestra. Un riesgo ALTO no
 * se esconde: si una vuelta de antes lo declaró y el renglón final no, `altoAntes` lo dice.
 *
 * `rutas` (los archivos que se firman): los commits que trajo un merge que no cambia ninguno de ellos no explican nada.
 * Son de otro pedido: el que entró a main antes que éste, o lo que trajo main al mezclarlo en la rama. Sin esto, la
 * constancia armada después del merge mostraba la explicación del pedido mezclado justo antes (T-1880).
 */
function explicacionDe(raiz, { rango = null, uno = null, primerPadre = false, fuera = null, rutas = null }) {
  // `primerPadre`: sólo los commits de la rama, sin los que trajo al mezclar main (la firma por huella con una base vieja
  // los vería, y el cuadro cambiaría sólo porque main avanzó)
  // cada commit: su hash y sus padres, un separador y su mensaje; del más nuevo al más viejo
  const formato = '--format=%H %P%x01%B%x00';
  // `fuera`: los commits de la punta que no están en ninguna de esas ramas (los de la rama)
  const desde = fuera ? ['HEAD', '--not', ...fuera] : rango ? [`${rango[0]}..${rango[1]}`] : null;
  const r = desde ? git(raiz, ['log', ...(primerPadre ? ['--first-parent'] : []), formato, ...desde, '--']) : git(raiz, ['log', '-1', formato, uno]);
  if (r.status !== 0) return undefined;
  const ajenos = desde && Array.isArray(rutas) && rutas.length ? deOtrosPedidos(raiz, desde, rutas, rango ? rango[0] : null) : new Set();
  if (ajenos === undefined) return undefined;
  // cada commit que declara algo, del más nuevo al más viejo, con la lectura única de los commits de un pedido
  // (pr-messages.js: la misma que lee qué fichas cierra, así un «Cierra: T-n» debajo de «Riesgo:» no es parte del riesgo)
  const vueltas = [];
  for (const { commit, message } of PR_MESSAGES.commitsOfLog(r.stdout)) {
    if (ajenos.has(commit)) continue;
    const delCommit = PR_MESSAGES.explanationOf(message, { noSeVe: (texto) => NO_SE_VE.test(texto) });
    if (!Object.keys(delCommit).some((k) => delCommit[k].length)) continue;
    vueltas.push({ commit, ...delCommit });
  }
  if (!vueltas.length) return null;
  // el estado final: los tres renglones del commit más nuevo que explica algo (un renglón que ese commit no dice queda
  // sin decir: no se completa con el de otra vuelta, que hablaba de otro estado)
  const valores = { cambia: vueltas[0].cambia, porque: vueltas[0].porque, riesgo: vueltas[0].riesgo };
  // una vuelta con algo que el cuadro no muestra (repetir la misma explicación no cuenta, ni cambia la huella)
  const reemplazadas = vueltas.filter((v) => Object.keys(valores).some((k) => v[k].some((x) => !valores[k].includes(x)))).length;
  const altoAntes = !valores.riesgo.some(esAlto) && vueltas.some((v) => v.riesgo.some(esAlto));
  // un riesgo de una vuelta anterior que no es «bajo» ni «ninguno» y que el renglón final no repite: el cuadro lo dice
  // aunque no esté escrito «ALTO» (un «medio», o un «alto» en minúscula en medio de la frase). El más nuevo de ésos
  // «No lo repite»: el riesgo final no lo trae adentro (sin mirar mayúsculas, espacios ni el punto final). Así la sesión
  // que junta los riesgos de antes en el renglón nuevo, tal cual, apaga el aviso; con otra redacción el aviso queda
  const dichoAlFinal = (x) => !llano(x) || valores.riesgo.some((f) => traeEntero(llano(f), llano(x)));
  const otros = [];
  if (!altoAntes) {
    for (const x of vueltas.slice(1).flatMap((v) => v.riesgo)) {
      if (riesgoQueCuenta(x) && !dichoAlFinal(x) && !otros.some((o) => llano(o) === llano(x))) otros.push(x);
    }
  }
  // la explicación más nueva está en un commit sin cambios: es la explicación entera del pedido, reescrita. Las de antes
  // son su redacción vieja, no «otro cambio»
  const entera = Boolean(vueltas[0].commit) && !tocaArchivos(raiz, vueltas[0].commit);
  // de las vueltas que el cuadro no muestra, las de un commit con cambios: explican otro cambio, no una redacción vieja
  const conCambios = entera ? 0 : vueltas.slice(1)
    .filter((v) => Object.keys(valores).some((k) => v[k].some((x) => !valores[k].includes(x))))
    .filter((v) => v.commit && tocaArchivos(raiz, v.commit)).length;
  const out = Object.fromEntries(Object.entries(valores).map(([k, v]) => [k, v.length ? v.join(' · ') : null]));
  // lo que el cuadro dice entra en la huella; con una sola vuelta el texto es el de siempre, y las huellas de antes valen
  if (reemplazadas) out.reemplazadas = reemplazadas;
  if (altoAntes) out.altoAntes = true;
  if (otros.length) out.otroRiesgoAntes = otros[0];
  if (otros.length > 1) out.otrosRiesgosAntes = otros.length;
  if (conCambios) out.conCambios = conCambios;
  // si el riesgo final es ALTO (el cuadro lo dice aunque el corte lo deje afuera): fuera de `texto`, que es la huella, para
  // que un pedido de una sola vuelta firme igual que antes. `entera` tampoco entra: no cambia lo que el cuadro dice
  return { reemplazadas: 0, ...out, ...(valores.riesgo.some(esAlto) ? { alto: true } : {}), ...(entera ? { entera: true } : {}), texto: JSON.stringify(out), vueltas };
}

/**
 * Los commits de `desde` (los argumentos de `git log` del rango) que son de otro pedido: un Set; undefined si git no pudo
 * contestar. Se miran sólo los merges de la cadena de primer padre de la punta (la línea de la rama, o la de main si la
 * constancia se arma después de entrar), cada uno con todo lo que trajo como un bloque: un merge que no cambia ninguna de
 * `rutas` contra su primer padre, y cuyo lado traído ya está en una rama compartida (main, dev, las del remoto), trae otro
 * pedido: el mezclado antes en main, o main mezclado en la rama. Un merge que sí cambia una de las rutas trae el pedido que
 * se firma, con sus merges de adentro; una rama propia sin compartir mezclada en la del pedido también queda.
 * `limite`: la base del rango, para leer de una vez qué está en una rama compartida; sin ella, se pregunta merge por merge.
 * Lo ajeno sale por resta: todo el rango, menos la cadena de primer padre, menos lo que trajeron los merges que quedan
 * (pocos). Cuesta unas cinco llamadas a git, aunque el rango tenga cientos de merges.
 */
function deOtrosPedidos(raiz, desde, rutas, limite = null) {
  const merges = git(raiz, ['log', '--first-parent', '--merges', '--format=%H %P', ...desde, '--']);
  if (merges.status !== 0) return undefined;
  const lista = String(merges.stdout).split('\n').filter(Boolean).map((l) => l.trim().split(/\s+/)).filter((x) => x.length >= 3);
  if (!lista.length) return new Set();
  // qué merges cambian alguna de las rutas contra su primer padre, en una sola pasada: diff-tree imprime el primer padre
  // de cada par con diferencias y, debajo, sus archivos
  const pares = lista.map(([merge, primero]) => `${primero} ${merge}`).join('\n');
  const d = spawnGit(String(raiz), ['-c', 'core.fsmonitor=false', '--literal-pathspecs', 'diff-tree', '--stdin', '-r', '--name-only', '--', ...rutas],
    { input: `${pares}\n`, timeout: 20000, maxBuffer: 32 * 1024 * 1024, env: GIT_ENV });
  if (d.status !== 0) return undefined;
  const primeros = new Set(lista.map((x) => x[1]));
  const tocan = new Set(String(d.stdout).split('\n').map((l) => l.trim()).filter((l) => primeros.has(l)));
  const compartidas = [...new Set([...COMPARTIDAS[0], ...COMPARTIDAS[1]]
    .map((r) => git(raiz, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${r}^{commit}`])).filter((x) => x.status === 0).map((x) => x.stdout.trim()))];
  let enCompartidas = null;
  if (limite && compartidas.length) {
    const r = git(raiz, ['rev-list', ...compartidas, '--not', limite, '--']);
    if (r.status !== 0) return undefined;
    enCompartidas = new Set(String(r.stdout).split('\n').map((c) => c.trim()).filter(Boolean));
  }
  const compartido = (c) => (enCompartidas ? enCompartidas.has(c)
    : compartidas.some((s) => git(raiz, ['merge-base', '--is-ancestor', '--end-of-options', c, s]).status === 0));
  const quedan = lista.filter(([, primero, ...otros]) => tocan.has(primero) || !otros.every(compartido));
  if (quedan.length === lista.length) return new Set();
  const commits = (args) => {
    const r = git(raiz, ['rev-list', ...args, '--']);
    return r.status === 0 ? String(r.stdout).split('\n').map((c) => c.trim()).filter(Boolean) : undefined;
  };
  // lo traído por cada merge no se repite entre merges de la misma cadena: cada uno trae lo que su primer padre no tenía
  const todo = commits(desde);
  const cadena = commits(['--first-parent', ...desde]);
  if (!todo || !cadena) return undefined;
  const fuera = new Set(cadena);
  for (const [, primero, ...otros] of quedan) {
    const t = commits([...otros, '--not', primero]);
    if (!t) return undefined;
    for (const c of t) fuera.add(c);
  }
  return new Set(todo.filter((c) => !fuera.has(c)));
}

/** ¿`texto` trae `parte` con borde de palabra a los dos lados? «intermedio» no trae «medio». */
function traeEntero(texto, parte) {
  for (let i = texto.indexOf(parte); i >= 0; i = texto.indexOf(parte, i + 1)) {
    const antes = texto[i - 1] || ' ';
    const despues = texto[i + parte.length] || ' ';
    if (!/[\p{L}\p{N}]/u.test(antes) && !/[\p{L}\p{N}]/u.test(despues)) return true;
  }
  return false;
}

/** Un texto para comparar: en minúsculas, con un espacio entre palabras y sin la puntuación del final. */
function llano(texto) {
  return String(texto == null ? '' : texto).toLowerCase().replace(/\s+/g, ' ').replace(/[\s.,;:]+$/, '').trim();
}

/** ¿El riesgo declarado es ALTO? La regla vive en owner-approvals.js (la misma para el cuadro y para la explicación). */
function esAlto(riesgo) { return require('./owner-approvals.js').esAlto(riesgo); }

/**
 * ¿El riesgo declarado cuenta como un riesgo? Todo lo que no empieza diciendo que es bajo o que no hay («bajo»,
 * «ninguno», «nulo», «mínimo», «leve», «sin riesgo», «no aplica», y «nada» o «no hay» cuando no siguen con otra cosa:
 * «no hay riesgo», «nada.»). Un «medio», un «el riesgo es alto porque…» o una frase que describe lo que puede pasar,
 * cuentan; también «no hay vuelta atrás», que empieza igual y dice lo contrario. Y el que empieza bajo y después nombra
 * otro nivel o da un giro («bajo a medio», «sin riesgo para los datos, pero deja pasar…», «mínimo salvo en Windows»).
 * Un «bajo» que sigue contando por qué es bajo («bajo. No afloja ningún freno», «bajo: si falla, avisa») no cuenta:
 * es lo que escriben casi todos los pedidos, y un aviso que sale siempre no se lee.
 */
const EMPIEZA_BAJO = /^\s*(?:(?:muy|casi)\s+)?(?:baj[oa]|ning[uú]n[oa]?|nul[oa]|m[ií]nim[oa]|leve|sin\s+riesgos?|no\s+aplica|n\/a)(?![\p{L}\p{N}])/iu;
const EMPIEZA_SIN = /^\s*(?:nada|no\s+hay)(?:\s+(?:ning[uú]n\s+)?riesgos?(?![\p{L}\p{N}])|(?=\s*(?:[.,;:(]|$)))/iu;
// después de «bajo»: otro nivel o un giro
const DESPUES_SUBE = /(?<![\p{L}\p{N}])(?:medi[oa]|moderad[oa]|alt[oa]|cr[ií]tic[oa]|grave|pero|salvo|aunque|excepto|sin\s+embargo)(?![\p{L}\p{N}])/iu;
function riesgoQueCuenta(riesgo) {
  const texto = String(riesgo || '');
  const m = EMPIEZA_BAJO.exec(texto) || EMPIEZA_SIN.exec(texto);
  return !m || DESPUES_SUBE.test(texto.slice(m[0].length));
}

/**
 * ¿El commit cambia algún archivo? Ante la duda (git no contesta), sí: así el cuadro avisa de más y no de menos. De una
 * mezcla cuenta lo que no viene igual de ninguno de sus padres (un choque resuelto a mano), no lo que trajo.
 */
function tocaArchivos(raiz, commit) {
  const r = git(raiz, ['diff-tree', '--cc', '--no-commit-id', '--name-only', '-r', '--root', commit]);
  return r.status !== 0 || /\S/.test(String(r.stdout));
}

/**
 * El historial de las explicaciones de un cambio de control: cada vuelta (el commit y lo que declaró), de la más nueva a
 * la más vieja, en un archivo de la carpeta de estado. El cuadro muestra sólo la más nueva y nombra este archivo en su
 * detalle. Con una sola vuelta no hay historial. null si no se pudo escribir.
 */
function historialDeExplicaciones(explica, estado) {
  if (!explica || !estado || !Array.isArray(explica.vueltas) || explica.vueltas.length < 2) return null;
  const rotulos = [['cambia', 'Qué cambia'], ['porque', 'Por qué'], ['riesgo', 'Riesgo']];
  const total = explica.vueltas.length;
  const texto = [
    '# Las explicaciones del cambio de control, de la más nueva a la más vieja',
    '',
    'El cuadro de la firma muestra, de cada renglón, la explicación más nueva.',
    '',
    ...explica.vueltas.flatMap((v, i) => [
      `## Vuelta ${total - i}${v.commit ? ` (commit ${v.commit.slice(0, 12)})` : ''}`,
      '',
      ...rotulos.filter(([k]) => v[k].length).map(([k, r]) => `- ${r}: ${v[k].join(' · ')}`),
      '',
    ]),
  ].join('\n');
  const dir = path.join(estado, 'firmas');
  const ruta = path.join(dir, `explicaciones-${sha(texto).slice(0, 16)}.md`);
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(ruta, texto); return ruta; } catch (_) { return null; }
}

/** El cambio de los controles: cuántas líneas, qué rutas y el diff completo en un archivo de la carpeta de estado. */
// las ramas compartidas de donde sale una rama de trabajo: la principal del remoto y `dev`, y las mismas locales (una
// local atrasada o adelantada respecto del remoto no le mete al cuadro commits de otro pedido). Con el nombre completo:
// una etiqueta que se llame `main` no es la rama
const COMPARTIDAS = Object.freeze([['origin/HEAD', 'origin/main', 'origin/master', 'origin/dev'].map((r) => `refs/remotes/${r}`), ['main', 'master', 'dev'].map((r) => `refs/heads/${r}`)]);

/**
 * Las ramas compartidas que existen (las del remoto y las locales), resueltas a su commit, para leer los
 * commits de la rama: los de la punta que no están en NINGUNA de ellas. Se dejan afuera todas a la vez: elegir una sola
 * leía, en una rama salida de dev que mezcló main, commits de dev de otro pedido. null si la punta ya está en una de
 * ellas (no hay rama: se lee el commit de la punta, como antes), si no hay ninguna o si git no pudo contestar.
 */
function ramasCompartidas(raiz) {
  const punta = commitDe(raiz, 'HEAD').sha;
  if (!punta) return null;
  const existentes = (refs) => refs.map((r) => git(raiz, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${r}^{commit}`])).filter((x) => x.status === 0).map((x) => x.stdout.trim());
  const shas = [...new Set(existentes([...COMPARTIDAS[0], ...COMPARTIDAS[1]]))];
  if (!shas.length) return null;
  // la punta es una de ellas, o está adentro de una: lo que se ve es su último commit
  for (const s of shas) {
    const a = git(raiz, ['merge-base', '--is-ancestor', '--end-of-options', punta, s]);
    if (a.status === 0) return null;
    if (a.status !== 1) return null;
  }
  return shas;
}

// la ruta que run-base-controls.sh lee del árbol de la punta tal cual (`rutaSimple`); las otras se las pregunta a git
const RUTA_SIMPLE = (p) => !/\/\/|(^|\/)\.\.?(\/|$)|\/$|\\/.test(p);

/**
 * Las entradas de una firma por `--entries` que no son las de la punta de `--root`, comparadas como las compara
 * run-base-controls.sh `approve` antes de firmar (`blobOf`): una ruta que empieza con `./` o `../` no está; una simple
 * se busca en el árbol de la punta, leído una sola vez; las demás, con git. null si coinciden, si el comando no trae
 * `--entries` o si git no pudo contestar (el guion vuelve a comprobar al firmar); si no, el texto de por qué. El freno lo
 * mira antes de armar el cuadro, para que el dueño no clickee algo que el guion niega después.
 */
function entradasFueraDeLaPunta(palabras, cwd) {
  const pedidas = rutasDelComando(palabras);
  if (!pedidas || pedidas.error || !Array.isArray(pedidas.entradas)) return null;
  if (pedidas.entradas.some((e) => typeof e.blob !== 'string')) return null;
  const raiz = path.resolve(cwd || process.cwd(), valor(palabras, '--root') || '.');
  const punta = commitDe(raiz, 'HEAD');
  if (!punta.sha) return null;
  let arbol = null;
  if (pedidas.entradas.some((e) => RUTA_SIMPLE(e.path))) {
    const r = git(raiz, ['ls-tree', '-r', '-t', '-z', '--full-tree', punta.sha]);
    if (r.status !== 0) return null;
    arbol = new Map();
    for (const linea of String(r.stdout).split('\0')) {
      const m = /^\d+ \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(linea);
      if (m) arbol.set(m[2], m[1]);
    }
  }
  const distintas = [];
  for (const e of pedidas.entradas) {
    let tiene;
    if (e.path.startsWith('./') || e.path.startsWith('../')) tiene = 'borrado';
    else if (RUTA_SIMPLE(e.path)) tiene = arbol.get(e.path) || 'borrado';
    else {
      const b = blobDe(raiz, punta.sha, e.path);
      if (b.gitFallo) return null;
      tiene = b.sha;
    }
    if (tiene !== e.blob) distintas.push(`${rutaALaVista(e.path)} (firma ${e.blob.slice(0, 12)}, la punta tiene ${tiene.slice(0, 12)})`);
  }
  if (!distintas.length) return null;
  return `las entradas no coinciden con la punta de ${path.basename(raiz)} (HEAD ${punta.sha.slice(0, 12)}): ${distintas.join(', ')}`;
}

function deControles(palabras, cwd, estado) {
  const raiz = path.resolve(cwd || process.cwd(), valor(palabras, '--root') || '.');
  const pedidas = rutasDelComando(palabras) || rutasDelRango(palabras, raiz);
  if (!pedidas) return null;
  if (pedidas.error) return { error: pedidas.error };
  const { rutas, entradas } = pedidas;
  // lo que se muestra es lo que se firma: con --file, la versión de --rev (o la punta); con --entries, sus blobs, que
  // run-base-controls exige iguales a la punta, contra --base
  const conArchivo = !Array.isArray(entradas);
  const pedida = conArchivo ? (valor(palabras, '--rev') || 'HEAD') : valor(palabras, '--base');
  const noPude = (que) => ({ queHace: [`no pude leer el cambio de ${rutas.length} archivo(s) de control: ${que}`], archivos: rutas, fuente: JSON.stringify(entradas || rutas) });
  let rango = null;
  let firmada = null;
  if (conArchivo) {
    const f = commitDe(raiz, pedida);
    if (!f.sha) return noPude(f.motivo);
    firmada = f.sha;
    // un commit sin padre es el primero del repo: se firma sin base
    const padre = commitDe(raiz, `${firmada}^`);
    if (padre.sha) rango = [padre.sha, firmada];
    else if (padre.gitFallo) return noPude(padre.motivo);
  } else if (pedida) {
    const base = commitDe(raiz, pedida);
    const punta = commitDe(raiz, 'HEAD');
    if (!base.sha || !punta.sha) return noPude((base.sha ? punta : base).motivo);
    rango = [base.sha, punta.sha];
  }
  if (!rango) {
    // sin base, la huella lleva el contenido que se firma: un click no vale para otra versión del archivo
    const blobs = conArchivo ? rutas.map((r) => blobDe(raiz, firmada, r)) : null;
    const sinBlob = (blobs || []).find((b) => b.gitFallo);
    if (sinBlob) return noPude(sinBlob.motivo);
    // lo completo son los archivos mismos, en el repo: sus rutas ya van en «Archivos», y juntas no entrarían enteras.
    // Con --entries, la explicación sale de los commits de la rama, los que no están en ninguna rama compartida (la firma
    // del banco de la base no trae --base); con --file, del commit que se firma
    const fuera = conArchivo ? null : ramasCompartidas(raiz);
    const explica = fuera ? explicacionDe(raiz, { fuera, primerPadre: true, rutas }) : explicacionDe(raiz, { uno: firmada || 'HEAD' });
    return { queHace: [`Firma ${rutas.length} archivo(s) de control en su versión ${conArchivo ? `de ${firmada.slice(0, 12)}` : 'de la punta'} (sin base para comparar)`], archivos: rutas,
      completo: raiz, completoEnPalabras: `el repo ${path.basename(raiz)}`, explica, fuente: JSON.stringify({ entradas: entradas || rutas, blobs, explica: explica && explica.texto }) };
  }
  // diff-tree, entre dos commits ya resueltos: el comando de bajo nivel no corre los conversores ni el diff externo
  // que pueda configurar el repo
  const num = git(raiz, ['diff-tree', '-r', '-z', '--numstat', ...rango, '--', ...rutas]);
  const diff = git(raiz, ['diff-tree', '-r', '-p', ...rango, '--', ...rutas]);
  if (num.status !== 0 || diff.status !== 0) {
    return { queHace: [`no pude leer el cambio de ${rutas.length} archivo(s) de control contra ${rango[0]} (${String(num.stderr || diff.stderr || '').trim().split('\n')[0] || 'git falló'})`],
      archivos: rutas, fuente: JSON.stringify(entradas || rutas) };
  }
  // sin diff no hay nada que firmar (la carpeta ya no tiene el cambio: la sesión soltó su puesto). Un borrado, un
  // renombre o un cambio de modo traen diff aunque sumen 0 líneas
  if (!diff.stdout.trim()) {
    return { error: `el cambio de control está vacío entre ${rango[0].slice(0, 12)} y ${rango[1].slice(0, 12)}: no hay nada que firmar. Pedí la firma desde la carpeta donde está el cambio` };
  }
  let mas = 0;
  let menos = 0;
  const nombradas = new Set(rutas);
  // las que cambiaron: una ruta pedida sin cambio entre la base y la punta no sale en el numstat
  const cambiadas = num.stdout.split('\0').filter(Boolean);
  for (const l of cambiadas) {
    const [a, b, ...ruta] = l.split('\t');
    // una ruta que es una carpeta trae el cambio de los archivos de adentro: la pregunta mostraría lo que no se firma
    if (!nombradas.has(ruta.join('\t'))) return { error: `el cambio trae ${rutaALaVista(ruta.join('\t'))}, que el pedido no nombra: alguna de sus rutas es una carpeta, no un archivo` };
    if (/^\d+$/.test(a)) mas += Number(a);
    if (/^\d+$/.test(b)) menos += Number(b);
  }
  let completo = null;
  if (estado) {
    const dir = path.join(estado, 'firmas');
    completo = path.join(dir, `diff-${sha(diff.stdout).slice(0, 16)}.patch`);
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(completo, diff.stdout); } catch (_) { completo = null; }
  }
  const cuantas = cambiadas.length < rutas.length ? `${cambiadas.length} de ${rutas.length} archivo(s) de control pedidos` : `${rutas.length} archivo(s) de control`;
  // lo que la sesión que hizo el cambio declara en sus commits: va primero en el cuadro, y entra en la huella
  // la firma por huella (T-469): el mismo cuadro con otra base, aunque la rama haya traído main
  const porHuella = !conArchivo && valor(palabras, '--range') != null && /^[0-9a-f]{64}$/.test(String(valor(palabras, '--expect') || ''));
  // sólo los commits del pedido que cambia lo firmado: lo que trajo otro merge en el rango es de otro pedido (T-1880)
  const explica = explicacionDe(raiz, { rango, primerPadre: porHuella, rutas });
  // las vueltas de antes, a un archivo: el cuadro muestra la última y nombra el archivo en el detalle
  const historial = historialDeExplicaciones(explica, estado);
  if (historial) explica.historial = historial;
  return { queHace: [`Cambia ${cuantas}: +${mas} −${menos} líneas`], archivos: rutas, completo, completoEnPalabras: completo ? 'el cambio, en un archivo de la ejecución' : null, explica,
    fuente: explica ? `${diff.stdout}\0${explica.texto}` : diff.stdout };
}

const acsDe = (palabras) => [...new Set(String(valor(palabras, '--acs') || '').split(/[,\s]+/).filter(Boolean).map(Number))].filter((n) => Number.isInteger(n) && n > 0);

/** Los criterios que se marcan probados a mano, de la historia de la corrida. */
function deLaPruebaAMano(palabras, m) {
  const historia = rutaDeLaHistoria(m);
  if (!historia) return null;
  const acs = acsDe(palabras);
  let criterios = [];
  let fallo = null;
  try { criterios = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'manual-checks.js')).criterios(historia); } catch (e) { fallo = e.code || e.message; }
  const lineas = acs.map((n) => { const c = criterios.find((x) => x.n === n); return `AC ${n}: ${c ? c.text : fallo ? `(no pude leer los criterios de la historia: ${fallo})` : '(no está en la historia)'}`; });
  return lineas.length ? { criterios: acs, queHace: lineas, completo: historia, completoEnPalabras: laHistoria(m), fuente: lineas.join('\n') } : null;
}

function hallazgosDe(dir) {
  const ruta = dir ? path.join(dir, 'findings.json') : null;
  const texto = ruta ? leer(ruta) : null;
  if (texto == null) return { ruta: null, lista: null, roto: porQueNo(ruta) || null };
  let j;
  try { j = JSON.parse(texto); } catch (e) { return { ruta, lista: null, texto, roto: ` (no se entiende: ${e.message})` }; }
  return { ruta, texto, lista: Array.isArray(j) ? j : (j && Array.isArray(j.findings) ? j.findings : []) };
}

/** El hallazgo crítico que se exime, del informe de hallazgos de la ejecución. */
function delCritico(palabras, m) {
  const regla = valor(palabras, '--rule');
  if (!regla) return null;
  const archivo = valor(palabras, '--file');
  const cita = valor(palabras, '--reason');
  const nombre = `${regla}${archivo ? ` en ${archivo}` : ''}`;
  const h = hallazgosDe(carpetaDeLaCorrida(m));
  const archivos = archivo ? [archivo] : [];
  if (!h.lista) return { queHace: [`Eximir ${nombre}: ${h.roto ? `no pude leer el informe de hallazgos${h.roto}` : 'no hay informe de hallazgos en esta ejecución'}`], archivos, completo: h.ruta, completoEnPalabras: EL_INFORME, fuente: h.texto || '', cita };
  const reglaDe = (f) => String(f.rule_id || f.ruleId || f.rule || '').trim();
  // la exención se anota con la clave regla|archivo (critical-waivers.js): sin --file sólo exime los que no tienen archivo
  const iguales = h.lista.filter((f) => f && reglaDe(f) === regla && String(f.file || '').trim() === String(archivo || '').trim());
  if (!iguales.length) return { queHace: [`Eximir ${nombre}: no está en el informe de hallazgos`], archivos, completo: h.ruta, completoEnPalabras: EL_INFORME, fuente: h.texto, cita };
  const lineas = iguales.map((f) => `${regla}${f.file ? ` en ${f.file}` : ''}: ${String(f.summary || f.title || f.reason || '(sin texto)').replace(/\s+/g, ' ').trim()}`);
  return { queHace: lineas, archivos: archivo ? archivos : [...new Set(iguales.map((f) => f.file).filter(Boolean))], completo: h.ruta, completoEnPalabras: EL_INFORME, fuente: h.texto, cita };
}

/**
 * La vuelta extra, en tres renglones: la vuelta que se pide, lo que sigue abierto en el informe de hallazgos de la
 * corrida (cada hallazgo por su resumen, y si bloquea) y la nota de repensar de ESA vuelta (la de otra vuelta habla de lo anterior, y no
 * se muestra). Lo abierto y la nota van en la fuente: si cambian después del cuadro, el click no vale.
 */
/** La cuarta vuelta de la revisión del plan, que decide una persona: lo que hace contestar «review». */
function deLaCuartaVueltaDelPlan(m) {
  const dir = carpetaDeLaCorrida(m);
  return { queHace: ['La cuarta vuelta de la revisión del plan: la revisión corre una vez más sobre el plan de esta historia'], completo: dir || null, completoEnPalabras: dir ? LA_CARPETA : null, fuente: '' };
}

function deLaVuelta(palabras, m) {
  const iter = valor(palabras, '--iter');
  const dir = carpetaDeLaCorrida(m);
  if (!iter || !/^\d+$/.test(iter)) return dir ? { queHace: ['Una vuelta más de revisores sobre lo que quedó abierto'], completo: dir, completoEnPalabras: LA_CARPETA, fuente: '' } : null;
  const ruta = dir ? path.join(dir, 'rethink', `iter-${iter}.json`) : null;
  const texto = ruta ? leer(ruta) : null;
  let n = null;
  let roto = porQueNo(ruta);
  try { n = texto ? JSON.parse(texto) : null; } catch (e) { roto = ` (${e.message})`; }
  const campos = n ? [n.repeated && `Se repitió: ${n.repeated}`, n.change ? `Cambia: ${n.change}` : n.keep && `Sigue igual: ${n.keep}`, n.story_change && `Cambia la historia: ${n.story_change}`].filter(Boolean) : [];
  // una nota que existe y no se lee no es «sin nota»
  const deLaNota = n ? `Nota de la vuelta ${iter}: ${campos.join('; ')}`
    : texto !== null && texto !== undefined ? `Nota de la vuelta ${iter}: no se entiende${roto}`
      : roto ? `No pude leer la nota de repensar de la vuelta ${iter}${roto}` : `Sin nota de repensar de la vuelta ${iter}`;
  const ab = abiertoDeLaCorrida(dir);
  const conNota = texto !== null && texto !== undefined;
  // dos renglones, los que muestra el cuadro: la vuelta con lo abierto, y la nota (la fuente es lo abierto y la nota)
  return { queHace: [`Vuelta ${iter} de revisores: ${ab.linea}`, deLaNota], completo: conNota ? ruta : dir, completoEnPalabras: conNota ? 'la nota de la vuelta, en la carpeta de la ejecución' : LA_CARPETA, fuente: JSON.stringify({ abiertos: ab.lista, nota: texto || null }) };
}

/**
 * Lo que sigue abierto en el informe de hallazgos de la ejecución: `{ linea, lista }`, un tramo por hallazgo abierto en un
 * solo renglón (la pregunta muestra tres renglones de «Qué hace», y la nota de la vuelta tiene que entrar). «No lo pude
 * leer» no es «nada», y una carpeta que no se ubica no es un informe que falta.
 */
function abiertoDeLaCorrida(dir) {
  const uno = (linea, lista) => ({ linea, lista });
  if (!dir) return uno('No pude ubicar la carpeta de la ejecución: no sé qué sigue abierto', { error: 'sin carpeta' });
  const rr = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'review-rounds.js'));
  const h = rr.hallazgosDe(dir);
  if (h.error) return uno(`No pude leer el informe de hallazgos: ${h.error}`, { error: h.error });
  if (!h.existe) return uno('No hay informe de hallazgos en esta ejecución', null);
  const lista = rr.abiertos(h.lista);
  if (!lista.length) return uno('Nada abierto en el informe de hallazgos', lista);
  // cuántos y cuántos bloquean, primero (lo que el corte del renglón nunca esconde); después cada hallazgo por su resumen
  // corto, en castellano (la regla y el archivo están en el informe, que el cuadro nombra)
  const corto = (t) => { const s = String(t).trim(); if (s.length <= 50) return s; const c = s.slice(0, 50); const e = c.lastIndexOf(' '); return e > 20 ? c.slice(0, e) : c; };
  const bloquean = lista.filter((a) => a.bloquea).length;
  return uno(`Sigue abierto: ${lista.length} (${bloquean} bloquea${bloquean === 1 ? '' : 'n'}): ${lista.map((a) => `${a.resumen ? `«${corto(a.resumen)}»` : `${a.regla}${a.file ? ` en ${a.file}` : ''}`}, ${a.bloquea ? 'bloquea' : 'no bloquea'}`).join('; ')}`, lista);
}

// Los topes cuando el que arma el cuadro no los pasa: la lectura de story-gate-io.js, o los de fábrica si no carga
function topesLeidos() {
  const lib = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
  try { return require(path.join(lib, 'story-gate-io.js')).topesDelCaminoCorto(); } catch (_) {
    const g = require(path.join(lib, 'story-gate.js'));
    return { delegado: g.DELEGATED_ADHOC_MAX_FILES, maximo: g.DEFAULT_ADHOC_MAX_FILES, origen: 'fabrica' };
  }
}

/**
 * El arreglo rápido: el cupo es lo que se firma; el motivo lo escribió la sesión y va como cita. Sin número, el cupo es
 * el tope de la organización (`topes`, o la misma lectura que usan el guion y el freno): el cuadro dice lo que se abre.
 */
function delArreglo(palabras, topes = null, { cwd = null, casa, sesion = null } = {}) {
  if (!palabras || palabras[1] !== 'adhoc' || palabras[2] !== 'set') return null;
  let p = null;
  try { p = JSON.parse(palabras[3] || ''); } catch (_) { p = null; }
  if (!p || typeof p !== 'object') return null;
  const conNumero = Number.isFinite(Number(p.maxFiles)) && Number(p.maxFiles) > 0;
  const maximo = conNumero ? null : (topes || topesLeidos()).maximo;
  const cupo = conNumero ? `hasta ${Number(p.maxFiles)} archivos de implementación, sin pruebas ni guías` : `el cupo de la organización (${maximo} archivos de implementación, o el que ya tenía)`;
  const datos = { 'sin-cambio': 'La sesión declara que no cambia de dónde salen los datos ni quién los ve', cambian: 'La sesión declara que cambia de dónde salen los datos o quién los ve' }[p.datos];
  const r = reposDelPedido(palabras, p, { cwd, casa, sesion });
  if (r && r.problema) return { error: `no puedo armar el cuadro del camino corto: ${r.problema}` };
  // con más de un repo, lo primero que lee el dueño son los repos y cuántos archivos de cada uno. Sin «:», que es donde
  // el cuadro corta el renglón al achicarse: los repos quedan a la vista
  const nombres = r ? r.repos.map((x) => `${x.nombre} (${x.archivos})`) : [];
  const enRepos = nombres.length > 1 ? ` en ${nombres.length} repos, ${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]},` : '';
  return {
    queHace: [`Abre un arreglo rápido${enRepos} sin historia, con ${cupo}`, ...(datos ? [datos] : [])],
    // los repos resueltos y los archivos con su ruta real van siempre en la huella, también con un solo repo: la lista es
    // relativa, y el mismo pedido desde otro repo u otra carpeta abre otros archivos, y es otra aprobación (T-1408)
    fuente: r ? [palabras[3], ...r.repos.map((x) => `${x.nombre}\t${x.raiz}`), ...r.resueltos].join('\n') : palabras[3],
    cita: String(p.reason || '') || null,
    ...(r && r.repos.length > 1 ? { archivos: r.archivos } : {}),
  };
}

/**
 * Los repos de la lista de un `adhoc set`, resuelta contra la misma carpeta que el guion (adhoc-list.js
 * `carpetaDeLaLista`), así el sello nombra los archivos que el guion abre.
 * `{ repos: [{ nombre, raiz, archivos }], resueltos, archivos, hermanos }`, con `resueltos` las rutas reales de la lista;
 * `{ problema }` si la carpeta no se sabe y el guion no abriría nada; o null si no hay lista o no se puede resolver.
 */
function reposDelPedido(palabras, p, { cwd, casa, sesion = null }) {
  if (!Array.isArray(p.allowedFiles) || !p.allowedFiles.length) return null;
  const lib = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
  try {
    const L = require(path.join(lib, 'adhoc-list.js'));
    // la misma función que el guion: si ella no sabe la carpeta (otra sesión sin ubicar, un --repo que no es carpeta),
    // el guion no abre nada y el cuadro no ofrece firmar. Sin la carpeta del pedido, la huella va sin los repos.
    // Sin la casa del pedido, `--repo ~/…` va contra la de la cuenta, nunca contra la del proceso: si no se lee, el
    // error lo atrapa el catch de abajo y el cuadro no ofrece firmar
    const f = L.carpetaDeLaLista({ palabras, sesion, cwd, casa: casa || require('./real-home.js').casaDeLaCuenta() });
    if (f.problema) return f.sinPedido ? null : { problema: f.problema };
    const carpeta = f.carpeta;
    const n = L.normalizar(p.allowedFiles, { cwd: carpeta });
    // una lista mal formada la rechaza el guion con este mismo motivo: el cuadro no ofrece una firma que no abre nada
    if (!n.lista) return { problema: n.problema || 'la lista de archivos no se pudo resolver' };
    const RG = require(path.join(lib, 'repo-group.js'));
    const repos = L.reposDeLaLista(n.lista).map((raiz) => ({
      raiz, nombre: n.hermanos.get(raiz) || path.basename(RG.checkoutPrincipal(raiz) || raiz),
      archivos: n.lista.filter(rutas().insideOf(raiz, { strict: true })).length,
    }));
    return { repos, resueltos: n.lista, archivos: n.lista.map((f) => L.relDeLaLista(f, carpeta, n.hermanos)), hermanos: n.hermanos.size > 0 };
  } catch (e) {
    // no poder resolver la lista no es lo mismo que no tener lista: sin las rutas reales, el cuadro no ofrece firmar
    return { problema: `no pude resolver la lista (${String((e && e.message) || e).slice(0, 200)})` };
  }
}

/** El valor de una bandera de las palabras del comando (`--changed <texto>`), o null. */
function bandera(palabras, nombre) {
  const i = palabras.indexOf(nombre);
  return i >= 0 && typeof palabras[i + 1] === 'string' ? palabras[i + 1] : null;
}

/**
 * El carril de la sesión `destino` sobre el que actúa un `marker.js adhoc allow-*`, elegido como lo elige el guion
 * (marker-adhoc.js `carrilDelComando`): por la carpeta de `--repo` de las palabras, si viene, o por la del evento, con el
 * mismo lector del almacén (story-gate-io.js `carrilDeLaSesion`). `{ carril }` (null si no lleva ninguno) o
 * `{ problema }` si lleva varios y la carpeta no es de uno: entonces el cuadro no ofrece firmar (@story-10.34 B4).
 */
function carrilDelComando(palabras, estado, destino, cwd) {
  const repo = bandera(palabras || [], '--repo');
  const carpeta = repo && !repo.startsWith('--') ? path.resolve(cwd || process.cwd(), repo) : (cwd || process.cwd());
  let el;
  try {
    el = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'story-gate-io.js')).carrilDeLaSesion(estado, destino, { cwd: carpeta });
  } catch (e) { return { problema: `no pude leer el camino corto de la sesión (${String((e && e.message) || e).slice(0, 200)})` }; }
  if (el && el.problema) return { problema: el.problema };
  return { carril: el ? el.carril : null };
}

const RECOMIENDA = { pasar: 'dejar pasar', historia: 'escribir la historia', descartar: 'descartar lo del carril' };
/**
 * Dejar pasar el freno de los datos: qué lo frenó (lo anotó el freno de guardar en el carril, con el texto de la línea),
 * qué cambió de verdad y qué recomienda la sesión. El código del cuadro sale de esas señales: con otras, otro cuadro.
 */
function delFrenoDeDatos(palabras, estado, destino, cwd = null) {
  const el = carrilDelComando(palabras, estado, destino, cwd);
  if (el.problema) return { error: el.problema };
  const a = el.carril;
  const f = a && a.frenoDatos;
  const ss = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'source-signals.js'));
  const h = f && Array.isArray(f.hallazgos) && f.hallazgos[0];
  const lo = h ? `Qué lo frenó: ${ss.descripcion(h)} («${String(h.texto || '').slice(0, 120)}»)${f.hallazgos.length > 1 ? `, y ${f.hallazgos.length - 1} más` : ''}`
    : 'Qué lo frenó: no hay un freno de datos anotado en este carril';
  const rec = bandera(palabras, '--recommends');
  const lineas = [lo, `Qué cambió de verdad: ${bandera(palabras, '--changed') || '(sin decir)'}`,
    `La sesión recomienda: ${RECOMIENDA[rec] || rec || '(sin decir)'}, porque ${bandera(palabras, '--why') || '(sin decir)'}. Ante la duda, historia`];
  return { queHace: lineas, fuente: `${(f && f.huella) || ''}\n${lineas.join('\n')}` };
}

/**
 * Dejar pasar una vez un guardado ajeno al carril: lo que guarda, del pedido que anotó el freno de guardar (el comando,
 * el repo, la rama, hasta cinco nombres y cuántos más, los hooks y la configuración de la máquina que corre programas).
 * El código del cuadro sale de la huella del pedido: con otro pedido, otro cuadro. Sin pedido, no hay nada que firmar.
 */
function delGuardadoAjeno(estado, destino, { palabras = null, cwd = null } = {}) {
  const el = carrilDelComando(palabras, estado, destino, cwd);
  if (el.problema) return { error: el.problema };
  const a = el.carril;
  const p = a && a.guardadoAjeno;
  if (!p || !p.huella) return { error: 'no hay un guardado ajeno frenado en ese carril: lo anota el freno de guardar cuando frena' };
  const fa = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'adhoc-foreign-save.js'));
  const lineas = fa.lineasDe(p, { todo: true });
  // el cuadro lo resume como cualquier otro; el texto entero (el destino, los hooks y la configuración que corre) va a un
  // archivo, con su ruta en el detalle, y entra en la huella igual que antes
  const fuente = `${p.huella}\n${lineas.join('\n')}`;
  let completo = null;
  try {
    const dir = path.join(estado, 'firmas');
    completo = path.join(dir, `guardado-ajeno-${sha(fuente).slice(0, 16)}.txt`);
    fs.mkdirSync(dir, { recursive: true });
    // trae valores de la configuración de la máquina: sólo lo lee su usuario
    fs.writeFileSync(completo, `${lineas.join('\n')}\n`, { mode: 0o600 });
  } catch (_) { completo = null; }
  // el resumen ya viene en palabras y es lo que se aprueba (a dónde empuja, qué corre al guardar): el cuadro lo muestra
  // tal cual (`todoQueHace`), sin el filtro de nombres, que tomaría por archivo un repo «three.js» o una rama «fix/a.md»
  return { queHace: lineas, queHaceALaVista: resumenDelGuardado(p), todoQueHace: true, completo, completoEnPalabras: completo ? 'el guardado entero, en un archivo de esta máquina' : null, fuente };
}

/**
 * El destino de un push, como se lee: el servidor (con su puerto, si lo trae) y el repo, o «un repo de esta máquina» si
 * es una ruta. Sin el usuario ni una clave que venga en la dirección, y sin el tramo `_git` de los servidores que lo ponen.
 */
function destinoDelPush(url) {
  const u = String(url || '').trim();
  if (!u) return null;
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)(:\d+)?\/(.*)$/i.exec(u);
  const scp = m ? null : /^(?:[^@/]+@)?([^:/]+):(?!\/\/)(.*)$/.exec(u);
  const servidor = m ? m[1] : scp ? scp[1] : null;
  if (/^file:/i.test(u) || !servidor || /^[A-Za-z]$/.test(servidor)) return `un repo de esta máquina (${u.replace(/^file:\/\//i, '')})`;
  const repo = (m ? m[3] : scp[2]).replace(/\.git\/?$/i, '').replace(/^\/+|\/+$/g, '').replace(/%20/g, ' ').replace(/(^|\/)_git\//, '$1');
  return `${servidor}${m && m[2] ? m[2] : ''}${repo ? `, ${repo}` : ''}`;
}

/**
 * Lo que el cuadro dice del guardado ajeno, en un renglón llano: primero a dónde empuja cada push (el servidor, el repo
 * y la rama, y todos los destinos si el remoto tiene varios), después qué corre al guardar (cuántos hooks y cuántos
 * ajustes de la configuración de la máquina que corren programas) y al final el commit. Si el cuadro lo tiene que acortar, corta en un «;»:
 * el destino es lo último que se pierde. Sale de lo que se guarda, no del texto del comando: un mensaje de commit largo
 * no esconde un push. Lo entero va al archivo.
 */
function resumenDelGuardado(p) {
  const carpeta = path.basename(String(p.repo || '')) || 'el repo';
  const empujes = []; const commits = [];
  for (const g of p.guarda || []) {
    if (g.tipo === 'commit') {
      commits.push(`un commit en ${carpeta}, rama ${p.rama}, con ${(g.archivos || []).length} archivo(s)${g.todos ? ' (todos los que tienen cambios)' : ''}`);
      continue;
    }
    // un remoto puede empujar a varias direcciones: se dicen todas, sin «:» (ahí cortaría el cuadro, antes del primer destino)
    const destinos = String(g.url || '').split(/,\s+/).map(destinoDelPush).filter(Boolean);
    const a = !destinos.length ? `${g.remoto || 'otro repo'} (sin dirección a la vista)` : destinos.join(' y a ');
    empujes.push(`empuja ${(g.commits || []).length} commit(s) a ${a}, rama ${g.rama}`);
  }
  const hooks = (p.hooks || []).length;
  const ajustes = (p.configuracion || []).length;
  // corto: es lo segundo que lee el dueño, y con un destino largo tiene que entrar. Cada hook y cada ajuste de la
  // máquina que corre un programa, en el detalle
  const corre = `${hooks ? `corren ${hooks} hook(s)` : 'no corre ningún hook'}${ajustes ? ` y ${hooks ? '' : 'corren '}${ajustes} ajuste(s)` : ''}`;
  const todo = [...empujes, `al guardar ${corre}`, ...commits].join('; ');
  return [`${todo.charAt(0).toUpperCase()}${todo.slice(1)}`];
}

// ── Sobre qué actúa un pedido sin fuente propia ─────────────────────────────────────────────────────────────────────
// Decisión del dueño (T-615, 8/12): el cuadro de una firma sin fuente propia dice sobre qué actúa el pedido; nunca se
// firma a ciegas, y nunca con una frase que pueda ser falsa. Cómo se cumple:
//   · un pedido a un guion de firma del arnés se dice en palabras («Sobre la historia 8.3, el comando «…»; motivo: «…»»),
//     y sólo si se lee con seguridad: un subcomando, cada opción conocida con su valor y ninguna palabra de más;
//   · cualquier otro comando (un escape, un merge por la plataforma) se muestra TAL CUAL. Leer un comando de consola
//     para decirlo en palabras se probó y se sacó: tres revisiones seguidas encontraron formas en que la frase decía
//     otra cosa que lo que corre (una opción con valor delante del pedido, un `cd` delante, una variable, un guion en la
//     cadena). Queda para una tarjeta aparte, con el lector de cada plataforma en su conector.

// una pieza que es un nombre (una historia, un pedido, un archivo) va tal cual; una que es texto de la sesión (el
// motivo), en castellano llano
const tal = (rotulo) => (v) => `${rotulo} «${String(v).replace(/\s+/g, ' ').trim()}»`;
// (el motivo, hasta 120 letras: es lo que escribió la sesión, y no le saca el lugar a lo que nombra el pedido)
const dicho = (rotulo) => (v) => {
  const oa = require('./owner-approvals.js');
  return `${rotulo}: «${oa.recortar(oa.sinNombresTecnicos(oa.sinRutas(String(v).replace(/\s+/g, ' ').trim())), 120)}»`;
};
const nombreDe = (v) => path.basename(String(v).replace(/[\\/]+$/, '')) || String(v);
const OPCIONES_EN_PALABRAS = Object.freeze({
  '--story': (v) => `la historia ${v}`,
  '--command': tal('el comando'),
  '--repo': (v) => `el repo «${nombreDe(v)}»`,
  '--debt': tal('la deuda'),
  '--ci-red': (v) => `el pedido ${v}`,
  '--check': tal('el control'),
  '--acs': (v) => `los criterios ${v}`,
  '--tests': tal('las pruebas'),
  '--until': (v) => `hasta el ${v}`,
  '--kind': tal('el pase'),
  '--choice': tal('la respuesta'),
  '--max-files': (v) => `hasta ${v} archivos`,
  '--data': tal('los datos'),
  '--file': (v) => `el archivo «${nombreDe(v)}»`,
  '--url': tal('la dirección'),
  '--approved-by': tal('lo aprobó'),
});
const MOTIVOS_EN_PALABRAS = Object.freeze({ '--reason': dicho('motivo'), '--why': dicho('motivo'), '--changed': dicho('qué cambió'), '--no': dicho('la respuesta de la persona') });
// las opciones sin valor que el arnés conoce: dicen cómo se hace, no sobre qué (lo que cambia la firma ya está en lo que
// se aprueba). Una opción que no está acá ni en las tablas de arriba no se sabe leer: el cuadro muestra el comando
const OPCIONES_SIN_VALOR = new Set(['--lost', '--partition', '--extra-round', '--force-manual', '--trust-ran', '--no-mutation', '--terminal']);
// los subcomandos que hacen cosas distintas bajo una misma firma: el renglón empieza por lo que hace cada uno. Por guion
// y subcomando: el mismo nombre en otro guion es otra cosa
const LO_QUE_HACE_EL_SUBCOMANDO = Object.freeze({ 'e2e-setup.js prepare': 'Prepara la prueba con navegador', 'e2e-setup.js defer': 'Deja sin preparar la prueba con navegador' });
// lo que nombra cada palabra suelta de un subcomando, en orden
const SUELTAS_EN_PALABRAS = Object.freeze({
  'set-check': ['el control', 'pasa a'],
  'set-autonomous': ['el modo autónomo pasa a'],
  'clear-session': ['la sesión'],
  'complete-step': ['el paso'],
  'sign-file': ['la firma', 'el archivo'],
  'expect-red': ['el control'],
});

/**
 * El renglón de un pedido a un guion del arnés (`[guion, subcomando, …]`): lo que nombra el subcomando, sus opciones y,
 * al final, los motivos. Null si algo no se lee con seguridad: una opción que no se conoce, una que pide valor y no lo
 * trae, o una palabra suelta que el subcomando no espera.
 */
function renglonDelGuion(palabras) {
  let k = 2;
  let sub = String(palabras[1] || '');
  // `adhoc set …`: el subcomando es el segundo
  if (sub === 'adhoc' && palabras[2] && !String(palabras[2]).startsWith('-')) { sub = String(palabras[2]); k = 3; }
  if (sub.startsWith('-')) return null;
  const nombres = []; const motivos = []; const sueltas = [];
  for (; k < palabras.length; k++) {
    const w = String(palabras[k]);
    if (!w.startsWith('-')) { sueltas.push(w); continue; }
    const igual = /^(--[A-Za-z][\w-]*)=([\s\S]*)$/.exec(w);
    const opcion = igual ? igual[1] : w;
    if (OPCIONES_SIN_VALOR.has(opcion) && !igual) continue;
    const tabla = OPCIONES_EN_PALABRAS[opcion] ? OPCIONES_EN_PALABRAS : MOTIVOS_EN_PALABRAS[opcion] ? MOTIVOS_EN_PALABRAS : null;
    if (!tabla && opcion !== '--for-session') return null;
    const v = igual ? igual[2] : k + 1 < palabras.length ? String(palabras[++k]) : null;
    // sin valor, o con otra opción donde iba el valor: no se adivina
    if (v == null || v === '' || v.startsWith('--')) return null;
    // la sesión ya está en el cuadro
    if (!tabla) continue;
    (tabla === OPCIONES_EN_PALABRAS ? nombres : motivos).push([opcion, tabla[opcion](v)]);
  }
  // las palabras sueltas van primero: son sobre lo que actúa el subcomando. Una de más no se sabe qué es
  const de = SUELTAS_EN_PALABRAS[sub] || [];
  if (sueltas.length > de.length) return null;
  const primero = sueltas.map((v, i) => `${de[i]} «${de[i] === 'el archivo' ? nombreDe(v) : v}»`);
  // las opciones, en el orden de su tabla y no en el que se escribieron: el mismo pedido escrito en otro orden da la
  // misma pregunta (el click vale para los dos)
  const enOrden = (pares, tabla) => { const orden = Object.keys(tabla); return [...pares].sort((a, b) => orden.indexOf(a[0]) - orden.indexOf(b[0])).map((x) => x[1]); };
  const todos = [...primero, ...enOrden(nombres, OPCIONES_EN_PALABRAS)];
  const hace = LO_QUE_HACE_EL_SUBCOMANDO[`${nombreDe(palabras[0])} ${sub}`];
  const cabeza = hace ? `${hace}${todos.length ? `, sobre ${todos.join(', ')}` : ''}` : todos.length ? `Sobre ${todos.join(', ')}` : 'Sobre la ejecución de la sesión';
  const dichos = enOrden(motivos, MOTIVOS_EN_PALABRAS);
  if (!hace && !todos.length && !dichos.length) return 'Sobre la ejecución de la sesión: el pedido no nombra otra cosa';
  return [cabeza, ...dichos].join('; ');
}

// hasta dónde entra un comando tal cual en el cuadro: más largo se cortaría, y un comando cortado puede esconder su cola
const LARGO_DEL_COMANDO_TAL_CUAL = 160;

/**
 * «Qué hace» de una firma sin fuente propia: sobre qué actúa el pedido. `palabras`: el pedido a un guion de firma del
 * arnés (`[guion, subcomando, …]`), que se dice en palabras si se lee con seguridad; null si es otro comando (un escape,
 * un merge). Lo que no se dice en palabras se muestra tal cual: el comando como se escribió, sin cambiarle nada. Si es
 * largo, o tiene más de un renglón o un carácter que no se ve (en un renglón se leería otro comando: lo que sigue a un
 * «#» pasaría por comentario), el cuadro no lo muestra a medias: manda a leerlo en el detalle. Nunca vacío.
 */
function sobreQueActua(palabras, comando) {
  const dicho = palabras && palabras.length > 1 ? renglonDelGuion(palabras.map(String)) : null;
  if (dicho) return dicho;
  const texto = String(comando == null ? '' : comando).trim();
  if (!texto) return 'No pude leer sobre qué actúa este pedido: miralo entero en el detalle antes de firmar';
  // un salto de línea, un blanco que no es un espacio, o un carácter que no se ve (de control, de formato) separa
  // palabras o comandos de otra forma que la que se vería en un renglón
  if (/[^\S ]/.test(texto) || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(texto)) return 'El comando tiene más de un renglón o caracteres que no se ven, y en un renglón se leería distinto: leelo entero en el detalle antes de firmar';
  if (texto.length > LARGO_DEL_COMANDO_TAL_CUAL) return 'El comando es largo para el cuadro: leelo entero en el detalle antes de firmar';
  // tal cual es sin ningún cambio: cualquier recorte (el de la clave de una dirección se probó) puede mostrar otro
  // comando. Entre comillas: se ve dónde empieza y dónde termina (un punto final es del comando, no de la frase)
  return `El comando, tal cual: «${texto}»`;
}

/**
 * Nombrar o retirar a la coordinadora: qué sesión, en qué carpeta. El id solo no le dice nada al dueño; la carpeta sí.
 * El rol es el que nombra el perfil del equipo (`approvals.relay_session`).
 */
// lo que se firma al retirar a OTRA sesión (`withdraw-relay --session <id>`, historia 8.314): el título de la lista y del cuadro
const RETIRAR_OTRA = 'retirar a otra sesión de coordinadora de la máquina';

// nombrar a la coordinadora cuando el perfil no trae `approvals.relay_session` (o no hay perfil): ordena la máquina y
// no firma por nadie
const DESIGNACION_SIN_ROL = Object.freeze({
  siSaleMal: 'una sesión que no querías ordena esta máquina, hasta que la retires o nombres otra; no firma por nadie, y las firmas siguen yendo a la persona',
  descripciones: Object.freeze(['Esa sesión ordena la máquina hasta que se nombre otra o la retires; no firma por nadie, y las firmas siguen yendo a la persona.', 'No cambia nada.']),
});

function deLaDesignacion(firma, destino, cwd, palabras) {
  if (!destino) return null;
  let rol = null;
  try { rol = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js')).sesionQueReenvia().valor; } catch (_) { rol = null; }
  // `--session <id>` separado, como lo leen marker.js y retiraA: la forma pegada (`--session=<id>`) marker.js la niega, y
  // el cuadro no puede nombrar a una sesión que el comando no retira
  const i = firma === 'designation-withdraw' && palabras && palabras[1] === 'withdraw-relay' ? palabras.indexOf('--session') : -1;
  const otra = i >= 0 && palabras[i + 1] != null && !String(palabras[i + 1]).startsWith('-') ? String(palabras[i + 1]) : null;
  if (otra && otra !== destino) {
    // la que se retira ya no vive: el cuadro la nombra a ella, y dice quién lo pide y desde dónde
    const lineas = [`La sesión ${otra} deja de ser la «${rol || 'coordinadora'}» de esta máquina: ya no vive`, `La pide la sesión ${destino}, desde ${cwd || process.cwd()}`];
    const aLaVista = [`La sesión ${String(otra).slice(0, 8)} deja de ser la «${rol || 'coordinadora'}» de esta máquina: ya no vive`, `La pide la sesión ${String(destino).slice(0, 8)}, desde ${path.basename(cwd || process.cwd())}`];
    return { queHace: lineas, queHaceALaVista: aLaVista, fuente: lineas.join('\n'), que: RETIRAR_OTRA };
  }
  const verbo = firma === 'designation-set' ? 'pasa a ser' : 'deja de ser';
  // sin el rol en el perfil, nombrarla sólo la deja ordenar, y el cuadro lo dice: así no es el mismo cuadro que con el
  // rol (que la deja firmar), y un click dado sin perfil no vale si el perfil gana el rol antes de que corra el comando
  const modo = firma === 'designation-set' && !rol ? ': ordena, y las firmas siguen yendo a la persona' : '';
  // dos líneas: una carpeta larga no corta la que dice qué pasa
  const lineas = [`La sesión ${destino} ${verbo} la «${rol || 'coordinadora'}» de esta máquina${modo}`, `Su carpeta: ${cwd || process.cwd()}`];
  // con el rol, la fuente queda como estaba (la huella no cambia); lo que se ve dice la sesión por sus 8 letras y la carpeta por su nombre
  const aLaVista = [`La sesión ${String(destino).slice(0, 8)} ${verbo} la «${rol || 'coordinadora'}» de esta máquina${modo}`, `Su carpeta: ${path.basename(cwd || process.cwd())}`];
  // sin el rol, «si sale mal» y lo que hace «Sí» dicen lo mismo que «Qué hace»: ordena y no firma. Con el rol, los del
  // catálogo de firmas
  const sinRol = modo ? { siSaleMal: DESIGNACION_SIN_ROL.siSaleMal, descripciones: DESIGNACION_SIN_ROL.descripciones } : {};
  return { queHace: lineas, queHaceALaVista: aLaVista, fuente: lineas.join('\n'), ...sinRol };
}

/**
 * El rojo esperado de la matriz (`marker.js expect-red acmatrix --tests … --until …`): los criterios que la lista deja
 * sin evidencia en vivo, con su texto, las pruebas y la fecha, de la matriz de la historia de la corrida. Sin el comando
 * a la vista, sin la historia o sin la matriz, `{ error }`: sin los criterios a la vista no se firma. El de un control
 * (`expect-red <control> --tests …`, con la firma de cerrar como deuda) no tiene fecha ni matriz: el control, las
 * pruebas y la deuda. `de` (`control` o `matriz`): la firma que se pide, y el comando del otro rojo no se firma con ella.
 */
function delRojoEsperado(palabras, m, { de = null } = {}) {
  if (!palabras) return { error: 'el comando no está escrito tal cual (una envoltura, una variable): sin los criterios a la vista no se firma' };
  const pruebas = String(valor(palabras, '--tests') || '').split(',').map((t) => t.trim()).filter(Boolean);
  const control = String(palabras[2] || '').trim();
  const deUnControl = require('./owner-window.js').esRojoDeUnControl(palabras[2]);
  if (de === 'control' && !deUnControl) return { error: 'el rojo esperado de la matriz tiene su propia firma, con los criterios y la fecha' };
  if (de === 'matriz' && deUnControl) return { error: `el rojo esperado del control ${control} va con la firma de cerrar como deuda` };
  if (deUnControl) {
    if (!pruebas.length) return { error: 'el comando no dice las pruebas (--tests): sin ellas a la vista no se firma' };
    const deuda = m && m.cierre && m.cierre.estado === 'deuda' && m.cierre.deuda ? m.cierre.deuda : null;
    const linea = `Dejar el control ${control} en rojo esperado hasta el commit, con las pruebas ${pruebas.join(', ')}${deuda ? `, en la deuda ${deuda}` : ''}`;
    return { queHace: [linea], fuente: linea, que: `dejar ${control} en rojo esperado (pruebas ${pruebas.join(', ')})${deuda ? ` en la deuda ${deuda}` : ''}` };
  }
  const fecha = valor(palabras, '--until');
  if (!pruebas.length || !fecha) return { error: 'el comando no dice las pruebas (--tests) o la fecha (--until): sin ellas a la vista no se firma' };
  const historia = rutaDeLaHistoria(m);
  const texto = historia ? leer(historia) : null;
  if (!texto) return { error: `no encuentro la historia de la ejecución${historia ? ` (${historia})${porQueNo(historia)}` : ''}: sin sus criterios a la vista no se firma` };
  const lib = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts');
  let matriz;
  try {
    const rmx = require(path.join(lib, 'runtime-matrix.js'));
    matriz = rmx.compute({ storyPath: historia, ...rmx.opcionesDeTandaDelMarcador({ ...m, storyPath: historia }, historia) });
    if (matriz.structuralError) return { error: `la matriz de la historia no se puede calcular (${matriz.structuralError}): sin sus criterios a la vista no se firma` };
    const c = rmx.debtCoverage(matriz, pruebas);
    const textos = require(path.join(lib, 'lib', 'story-checks.js')).acTextsFromSpec(texto);
    const lineas = c.covered.map((n) => `AC ${n}: ${String(textos[n] || '(sin texto en la historia)').replace(/\s+/g, ' ').trim()}`);
    if (!lineas.length) lineas.push('Ningún criterio sin correr queda cubierto por esa lista: la firma no lleva nada al commit');
    lineas.push(`Pruebas de la lista: ${pruebas.join(', ')} · vence ${fecha}`);
    if (c.uncovered.length) lineas.push(`Sin cubrir por la lista (frenan igual): AC ${c.uncovered.join(', ')}`);
    if (c.unknown.length) lineas.push(`No están en la tabla de pruebas: ${c.unknown.join(', ')}`);
    const acs = c.covered.length ? `los AC ${c.covered.join(', ')}` : 'ningún criterio';
    return { criterios: c.covered, queHace: lineas, completo: historia, completoEnPalabras: laHistoria(m), fuente: lineas.join('\n'), que: `llevar al commit ${acs} sin evidencia en vivo (pruebas ${pruebas.join(', ')}), hasta el ${fecha}` };
  } catch (e) {
    return { error: `no pude calcular la matriz de la historia (${(e && e.message) || e}): sin sus criterios a la vista no se firma` };
  }
}

/**
 * La salida de una ejecución perdida (`marker.js restore <sesión>` o `clear-session <sesión> --lost`): de qué historia y
 * de qué sesión es, y cuándo se abrió. La apertura la busca la misma regla que el freno y marker.js (open-runs.js
 * `aperturaParaSalida`), en la carpeta de estado del cuadro; sin apertura, null (la pregunta dice lo que hace el comando).
 */
function deLaSalidaPerdida(palabras, cwd, estado, destino) {
  const sub = palabras[1];
  const sesion = palabras[2] != null ? String(palabras[2]) : '';
  const modo = sub === 'restore' ? 'restore' : sub === 'clear-session' && palabras.includes('--lost') ? 'lost' : null;
  if (!modo || !sesion || sesion.startsWith('-')) return null;
  const or = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'open-runs.js'));
  const ap = or.aperturaParaSalida(sesion, { modo, cwd, estado: estado || undefined, propia: destino });
  if (!ap) return null;
  const t = new Date(ap.ts);
  const dos = (n) => String(n).padStart(2, '0');
  const hora = Number.isFinite(t.getTime()) ? `${dos(t.getHours())}:${dos(t.getMinutes())} del ${dos(t.getDate())}/${dos(t.getMonth() + 1)}` : 'una hora que no se puede leer';
  const linea = `${modo === 'restore' ? 'Restaurar' : 'Cerrar como perdida'} la ejecución de la historia ${ap.story} (sesión ${sesion}), abierta ${ap.antes ? 'antes de las' : 'a las'} ${hora}`;
  return { queHace: [linea], fuente: linea };
}

/**
 * El pedido de alguien de afuera: el autor, el número, el título y cuántos archivos toca, preguntados a GitHub
 * (external-pr.js). Lo que se preguntó entra en la fuente: un click dado a otro pedido, u otro título, no se toma.
 * Con las palabras, el comando se rearma de ellas; sin ellas, se lee el comando tal como llegó, con el mismo lector que
 * usa el freno (GIT-C7), que no deja pasar lo que no se lee entero. El comando es un `gh`, no un guion del arnés: la
 * lectura de los guiones no lo toma, y sin esto el cuadro no se armaba nunca.
 */
function delPedidoDeAfuera(palabras, cwd, casa, crudo) {
  if (!palabras && (crudo == null || !String(crudo).trim())) return { error: 'el pedido de afuera no se lee entero: no hay cuadro' };
  const E = require('./external-pr.js');
  // las palabras vuelven a un comando con comillas simples donde hacen falta (una consulta de GraphQL lleva espacios)
  const comando = palabras
    ? palabras.map((w) => (/^[\w@%+=:,./-]+$/.test(String(w)) ? String(w) : `'${String(w).replace(/'/g, "'\\''")}'`)).join(' ')
    : String(crudo);
  const r = E.decidir(comando, { cwd, home: casa });
  if (!r || !r.firmas) return { error: (r && r.frena) || 'el comando no encola ni mergea un pedido de afuera' };
  return { que: 'encolar o mergear un pedido de alguien de afuera del equipo', queHace: r.firmas, fuente: r.firmas.join('\n') };
}

// lo que pasa si sale mal al cambiar o borrar un conjunto de reglas: no es que algo entre a main sin la CI, es que una
// regla que estaba deja de aplicarse
const SI_REEMPLAZA = 'el conjunto de reglas queda como lo escribe el comando; si le falta una regla que estaba (la revisión, la CI exigida, la cola), deja de aplicarse';
const SI_BORRA = 'lo que exigía el conjunto de reglas (la revisión, la CI exigida, la cola) deja de aplicarse';
// el archivo de `--input` que se lee para el cuadro: uno de verdad tiene unos pocos kilobytes
const TOPE_DEL_CUERPO = 256 * 1024;
const NOMBRE_DE_CLAVE = /^[\w.-]{1,60}(\[[\w.-]{1,60}\])?$/;
const CLAVES_A_LA_VISTA = 12;

/** Las claves de primer nivel del cuerpo JSON de `--input` (de una regla, su tipo), o `{ error }` si no se lee. */
function clavesDelCuerpo(archivo, cwd) {
  try {
    // la terminal expande la tilde antes de correr el comando: el cuadro lee el mismo archivo
    const tilde = /^~(?=[\\/]|$)/.test(archivo) ? require('os').homedir() + archivo.slice(1) : archivo;
    const ruta = path.resolve(cwd || process.cwd(), tilde);
    const st = fs.statSync(ruta);
    // un dispositivo o una tubería dice tamaño 0 y su lectura no termina: el cuadro no espera
    if (!st.isFile()) return { error: 'no es un archivo común' };
    if (st.size > TOPE_DEL_CUERPO) return { error: 'es demasiado grande para leerlo' };
    const cuerpo = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) return { error: 'no es un objeto JSON' };
    const claves = [];
    for (const k of Object.keys(cuerpo)) {
      const tipos = k === 'rules' && Array.isArray(cuerpo.rules) ? cuerpo.rules.map((r) => r && typeof r.type === 'string' && `rules[${r.type}]`).filter(Boolean) : [];
      claves.push(...(tipos.length ? tipos : [k]));
    }
    return { claves };
  } catch (e) { return { error: e && e.code === 'ENOENT' ? 'no está' : 'no se puede leer' }; }
}

/** Lo que manda un comando que reemplaza un conjunto de reglas, en palabras: sus claves, o que no se ve. */
function loQueManda(manda, cwd) {
  const claves = [...(manda.campos || [])];
  let porQue = '';
  if (manda.archivo) {
    const c = clavesDelCuerpo(manda.archivo, cwd);
    if (c.error) porQue = ` (${path.basename(manda.archivo)} ${c.error})`;
    else claves.push(...c.claves);
  }
  // una clave con caracteres raros no se muestra tal cual: el cuadro no repite lo que el agente quiera escribir
  const todas = [...new Set(claves)];
  const vistas = todas.filter((k) => NOMBRE_DE_CLAVE.test(k));
  if (!vistas.length) return `no se ve qué manda${porQue}`;
  const mas = vistas.length > CLAVES_A_LA_VISTA || vistas.length < todas.length ? ' y otras' : '';
  return `${vistas.slice(0, CLAVES_A_LA_VISTA).join(', ')}${mas}${porQue}`;
}

/**
 * Saltear la cola o aflojar las reglas: lo que el lector (ci-bypass.js) dice de cada forma del comando. Sólo con un
 * conjunto de reglas de GitHub tiene texto propio (qué le hace y lo que manda); lo demás, el cuadro de siempre.
 */
/** La dirección del cambio de origin escrito a la vista, o null (bash-gate-origin.js, el lector del freno). */
function direccionDelCambioDeOrigin(comando) {
  return require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-origin.js')).cambioDeOriginALaVista(comando);
}

/**
 * Cambiar a dónde apunta origin: la dirección nueva entra en la pregunta y en la fuente del cuadro, así el click vale para
 * esa dirección y no para otra (T-546). Sin la forma a la vista, no hay cuadro.
 */
function delCambioDeOrigin(comando) {
  let url = null;
  try { url = direccionDelCambioDeOrigin(comando); } catch (_) { url = null; }
  if (!url) return { error: 'el cambio de origin no está escrito a la vista (git remote set-url origin <url>, solo): no hay cuadro' };
  const linea = `origin pasa a apuntar a ${url}`;
  return { que: `cambiar a dónde apunta origin, a ${url}`, queHace: [linea], fuente: linea };
}

/** El cambio de la configuración global de git escrito a la vista, o null (save-brake.js, el lector del freno). */
function cambioDeLaConfigGlobal(comando) {
  const r = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'save-brake.js')).configGlobal(comando);
  return r && r.firma ? r.cambio : null;
}

/**
 * Cambiar la configuración global de git (regla GIT-C9): el cambio entra en la pregunta y en la fuente del cuadro, así el
 * click vale para ese cambio y no para otro. Sin la forma a la vista, no hay cuadro.
 */
function delCambioDeLaConfigGlobal(comando) {
  let cambio = null;
  try { cambio = cambioDeLaConfigGlobal(comando); } catch (_) { cambio = null; }
  if (!cambio) return { error: 'el cambio de la configuración global no está escrito a la vista (git config --global <clave> <valor>, solo): no hay cuadro' };
  const linea = `la configuración global de git de esta máquina, para todos los repos: ${cambio}`;
  return { que: `cambiar la configuración global de git: ${cambio}`, queHace: [linea], fuente: linea };
}

function deSaltearLaCola(comando, cwd) {
  if (comando == null) return null;
  let hs;
  try { hs = require('./ci-bypass.js').leer(String(comando)); } catch (_) { return null; }
  // una parte que el lector no lee entera puede ser un merge: el cuadro de siempre, con la alarma
  if (hs.some((h) => !h.legible)) return null;
  const conjuntos = hs.filter((h) => h.conjunto);
  if (!conjuntos.length) return null;
  const queHace = [];
  for (const h of hs) if (!queHace.includes(h.motivo)) queHace.push(h.motivo);
  const corto = require('./owner-approvals.js').sinRutas(String(comando).replace(/\s+/g, ' ').trim());
  // lo que manda cada conjunto que se reemplaza, con su número cuando son varios
  const reemplazos = conjuntos.filter((h) => h.accion === 'replace');
  const reemplaza = reemplazos.length > 0;
  const mandas = reemplazos.map((h) => `${reemplazos.length > 1 ? `al ${h.conjunto}: ` : ''}${loQueManda(h.manda, cwd)}`);
  queHace.push(`${reemplaza ? `lo que manda: ${mandas.join('; ')}; ` : ''}el comando: ${corto}`);
  // con otra forma en el mismo comando (un merge con --admin), su consecuencia de siempre también vale: no se reemplaza
  const soloReglas = conjuntos.length === hs.length;
  return { ...(soloReglas ? { que: 'cambiar o borrar un conjunto de reglas de la rama', siSaleMal: reemplaza ? SI_REEMPLAZA : SI_BORRA } : {}),
    queHace, fuente: queHace.join('\n') };
}

// el guion que publica y vota un pedido del repo que entra sólo con el sí del dueño: el del conector de este arnés, no
// una copia de otra carpeta, que correría otro código con el click dado a este cuadro. Se compara el archivo y no el texto
// de la ruta: en Windows la misma se escribe `C:\…`, `C:/…` o `/c/…`
const INTEGRACIONES = path.join(__dirname, '..', '..', 'integrations');
const GUION_PRIVADO = 'publish-private-pr.js';
function esGuionPrivado(w) {
  const R = rutas();
  const real = R.nativePath(w);
  const conector = path.basename(path.dirname(path.dirname(real)));
  return path.isAbsolute(real) && !R.remoteAsLocal(w) && fs.existsSync(real) && R.sameFile(real, path.join(INTEGRACIONES, conector, 'scripts', GUION_PRIVADO));
}
const formaDelGuionPrivado = () => `el comando del guion va solo y en su forma exacta, con el prefijo: node "${rutas().slashPath(INTEGRACIONES)}/<conector>/scripts/${GUION_PRIVADO}" --repo <clave> --id <n>`;
// una palabra de la consola, entera entre comillas o entera sin ellas, y sin nada que la consola cambie: ni una variable,
// ni un comodín, ni una barra invertida que escape (entre comillas dobles, `C:\Users` llega igual)
const PALABRA_LITERAL = /(?:"((?:[^"\\$`]|\\(?![$`"\\\n]))*)"|'([^']*)'|([^\s"'`$|&;<>()\\*?[\]{}~#!]+))(?=[ \t]|$)/g;

/**
 * La clave del repo y el número del comando del guion, leídos como los lee la consola (con o sin comillas en cada
 * palabra): `{ clave, numero }`, null si el comando no nombra el guion, o `{ error }` si lo nombra en otra forma (con algo
 * después, en una tubería, con una variable): el cuadro genérico dejaría firmar sin ver el riesgo.
 */
function comandoDelGuionPrivado(comando) {
  const texto = String(comando == null ? '' : comando).trim();
  if (!texto.includes(GUION_PRIVADO)) return null;
  const palabras = [...texto.matchAll(PALABRA_LITERAL)].map((m) => m[1] ?? m[2] ?? m[3]);
  const i = palabras.findIndex((w) => w.endsWith(GUION_PRIVADO));
  const [o1, clave, o2, numero, ...resto] = palabras.slice(i + 1);
  // lo que no es una palabra literal (una tubería, un salto de renglón, una variable) queda afuera de la lista: se ve acá
  const bien = !/[^ \t]/.test(texto.replace(PALABRA_LITERAL, ''))
    && i >= 1 && esGuionPrivado(palabras[i]) && palabras[i - 1] === 'node' && palabras.slice(0, i - 1).every((w) => w === 'TYCON_PRIVATE_PR_PUBLISH=1')
    && o1 === '--repo' && /^\w+$/.test(clave || '') && o2 === '--id' && /^[1-9]\d*$/.test(numero || '') && !resto.length;
  return bien ? { clave, numero } : { error: formaDelGuionPrivado() };
}

/** Una operación de la capa de plataforma, esperando su respuesta (el cuadro se arma sin promesas). */
function deLaPlataforma(op, repo, args, env) {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'platform', 'platform.js'), op, '--repo', JSON.stringify(repo), '--args', JSON.stringify(args)],
    { env, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  try { return JSON.parse(r.stdout); } catch (_) { return { ok: false, detail: String(r.stderr || r.error || 'la plataforma no contestó').split('\n')[0] }; }
}

/**
 * Un pedido del repo que entra sólo con el sí del dueño, como se firma: `{ repo, titulo, riesgo, commit, vota, origen }`
 * o `{ error }`. El repo es su clave en team-repos.json; el riesgo, el renglón «Riesgo:» de la descripción tal cual (null
 * si no lo trae); `vota`, si la regla de su rama pide al menos un voto (sin poder leerla, sí: un voto de más no hace
 * daño donde no se pide). Lo lee también el guion que lo publica.
 */
function pedidoPrivado(clave, numero, env = process.env) {
  let repo = null;
  try {
    const tree = require('./platform/platform.js').teamTree({ env });
    repo = JSON.parse(fs.readFileSync(path.join(tree, 'team-repos.json'), 'utf8').replace(/^﻿/, ''))[clave] || null;
  } catch (e) { return { error: `no pude leer team-repos.json (${e.code || 'no se entiende'}), donde está el repo «${clave}»` }; }
  if (!repo || !repo.platform || !repo.repo) return { error: `team-repos.json no declara el repo «${clave}»` };
  const p = deLaPlataforma('change-request.read', repo, { number: Number(numero) }, env);
  const v = p && p.ok ? p.value : null;
  if (!v || !v.headCommit) return { error: `no pude leer el pedido ${numero} en la plataforma (${(p && p.detail) || 'sin su último commit'})` };
  const regla = deLaPlataforma('branch-rules.read', repo, {}, env);
  const a = regla && regla.ok ? regla.value.approval : null;
  // lo que escribió quien armó el pedido, en un renglón y sin caracteres que no se ven: un salto de línea se leería como
  // otro renglón del cuadro, y uno de control o de sentido de lectura lo mostraría distinto de lo que dice
  const aLaVista = (s) => String(s || '').replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim();
  return { repo, titulo: aLaVista(v.title), riesgo: aLaVista((/^[ \t]*Riesgo:(.*)$/m.exec(v.description || '') || [])[1]) || null, commit: v.headCommit,
    vota: !(regla && regla.ok) || Boolean(a && a.enabled && a.blocking && a.minimum > 0), origen: v.sourceBranch };
}

/**
 * Publicar y votar un pedido del repo que entra sólo con el sí del dueño, con su guion: el repo, el número, el título y
 * el riesgo. El último commit entra en la fuente: con otro commit es otro cuadro, y el click dado al anterior no vale.
 * Sin el renglón «Riesgo:», o sin poder leer el pedido, no hay cuadro. Los dos comandos de antes (publicar y votar a
 * mano) siguen con el cuadro de siempre.
 */
function delPedidoPrivado(comando) {
  const c = comandoDelGuionPrivado(comando);
  if (!c) return null;
  const p = c.error ? c : pedidoPrivado(c.clave, c.numero);
  if (p.error) return { error: `${p.error}: sin eso no hay cuadro` };
  if (!p.riesgo) return { error: `el pedido ${c.numero} no trae un renglón «Riesgo:» con texto en su descripción: escribilo en el pedido y pedí la firma de nuevo` };
  const queHace = [`${p.repo.repo} ${c.numero}: «${p.titulo}»`, `Riesgo: ${p.riesgo}`];
  return { que: p.vota ? 'publicar y votar este pedido' : 'publicar este pedido', queHace, todoQueHace: true,
    // sólo la regla que pide un voto lo vuelve a pedir con un commit nuevo: sin ella, el cuadro no lo promete
    siSaleMal: `entra a main y se revierte con otro pedido${p.vota ? '. Vale para lo que tiene ahora: si alguien le suma un cambio, hay que aprobar de nuevo' : ''}`, fuente: [...queHace, `commit ${p.commit}`].join('\n') };
}

// Un cuadro, un recorrido de las historias: buscar el plan y la línea de su revisión preguntan la clave de la historia
// por separado, y cada pregunta recorría el repo entero (T-1771)
function partesDe(o = {}) {
  return require(path.join(PIPELINE, '..', 'lib', 'evidence-key.js')).conUnRecorrido(() => partesDeLaFirma(o));
}

function partesDeLaFirma({ firma, palabras, comando, cwd, marcador, estado, destino, topes, casa, sesion = null } = {}) {
  if (firma === 'escape:merge-bypass') return deSaltearLaCola(comando, cwd);
  if (firma === 'designation-set' || firma === 'designation-withdraw') return deLaDesignacion(firma, destino, cwd, palabras);
  if (firma === 'escape:rojo-esperado-de-la-matriz') return delRojoEsperado(palabras, marcador, { de: 'matriz' });
  // el rojo esperado de un control va con la firma de cerrar como deuda: el cuadro dice el control, las pruebas y la deuda
  if (firma === 'escape:cerrar-como-deuda' && palabras && palabras[1] === 'expect-red') return delRojoEsperado(palabras, marcador, { de: 'control' });
  // volver al modo autónomo: el cuadro sale de la detención que el control de cierre anotó en el marcador de la sesión
  if (firma === 'autonomy-resume') return require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'autonomy-decision.js')).partes(marcador, { casa, sesion: destino });
  if (firma === 'escape:external-pr') return delPedidoDeAfuera(palabras, cwd, casa, comando);
  if (firma === 'escape:origin-change') return delCambioDeOrigin(comando);
  if (firma === 'escape:global-git-config') return delCambioDeLaConfigGlobal(comando);
  if (firma === 'escape:TYCON_PRIVATE_PR_PUBLISH') return delPedidoPrivado(comando);
  if (!palabras) return null;
  if (firma === 'plan-approval') return palabras[1] === 'approve-mockup' ? deLaMaqueta(palabras, marcador) : delPlan(palabras, marcador, { estado, destino, cwd });
  if (firma === 'control-change' || firma === 'refresh-after-main') return deControles(palabras, cwd, estado);
  if (firma === 'manual-test') return deLaPruebaAMano(palabras, marcador);
  if (firma === 'critical-waiver') return delCritico(palabras, marcador);
  if (firma === 'extra-round' && palabras[1] === 'review-answer') return deLaCuartaVueltaDelPlan(marcador);
  if (firma === 'extra-round') return deLaVuelta(palabras, marcador);
  if (firma === 'adhoc-lane' || firma === 'adhoc-lane:sobre-cupo') return delArreglo(palabras, topes, { cwd, casa, sesion });
  // los dos eligen el carril con la carpeta del guion: `--repo` de las palabras, o la del evento (@story-10.34 B4)
  if (firma === 'adhoc-lane:datos' && estado && destino) return delFrenoDeDatos(palabras, estado, destino, cwd);
  if (firma === 'adhoc-lane:guardado-ajeno') return estado && destino ? delGuardadoAjeno(estado, destino, { palabras, cwd }) : { error: 'no sé de qué sesión es el guardado ajeno' };
  if (firma === 'lost-run') return deLaSalidaPerdida(palabras, cwd, estado, destino);
  return null;
}

module.exports = { RETIRAR_OTRA, partesDe, pedidoPrivado, sobreQueActua, resumenDelGuardado, destinoDelPush, direccionDelCambioDeOrigin, cambioDeLaConfigGlobal, laHistoria,historiaDe, seccion, seccionesDelPlan, planDe, carpetaDeLaCorrida, valor, abiertoDeLaCorrida, listaDelRango, plazoDeLaLista, esListaSinTerminar, LISTA_SIN_TERMINAR, sinRelojEncima, explicacionDe, riesgoQueCuenta, ramasCompartidas, entradasFueraDeLaPunta };
