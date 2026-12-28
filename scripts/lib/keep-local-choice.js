#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * keep-local-choice.js — «Solo dejarlo local», elegido por la persona en el cuadro de guardar.
 *
 * Al guardar, la persona puede elegir que el commit quede sólo en su máquina. Esa elección vale sólo si la dio en el
 * cuadro que arma este guion, con el click: un texto de la sesión no la anota. Con ella anotada:
 *   - el aviso de trabajo sin subir dice una sola vez, sin retener el cierre del turno, que ESE commit quedó local;
 *   - el cierre de la ejecución no pide pedido para ese repo;
 *   - /wip lo muestra mientras el commit no esté en el remoto: lo que queda en local se recuerda menos.
 * Un commit posterior, otra rama u otro repo no tienen elección: todo sigue como si nadie hubiera elegido.
 *
 *   question  → arma el cuadro para el commit de la punta de un repo (`node keep-local-choice.js question --repo <carpeta>`).
 *               La pregunta termina en «(dejar local · código <huella> · sesión <id>)»; lo que el cuadro muestra queda
 *               en una propuesta del estado, con la carpeta del repo, la rama y el commit.
 *   alClick   → lo llama sólo el gancho que anota los clicks del cuadro, después de comprobar que lo lanzó la herramienta.
 *               Con «Solo dejarlo local» en la pregunta de su propuesta, de esta sesión y con la rama todavía en ese
 *               commit, anota la elección en la carpeta del registro de aprobaciones, que el freno de escrituras protege.
 *   eleccionPara / elecciones → lo anotado, para el aviso, el cierre y /wip.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const LIB_PIPELINE = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const stateDir = (casa) => require(path.join(LIB_PIPELINE, 'state-dir.js')).stateDir(casa);

const OPCION_LOCAL = 'Solo dejarlo local';
const OPCION_SUBIR = 'Subirlo y abrir el pedido';
const SELLO = /\(dejar local · código ([0-9a-f]{12}) · sesión ([\w-]+)\)\s*$/;
const SESION = /^[\w-]+$/;
const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
// una propuesta vieja no se acepta: la persona contesta el cuadro en el momento, no al otro día
const VIGENCIA_PROPUESTA_MS = 24 * 3600 * 1000;
const GIT_MS = 5000;

const carpetaPropuestas = (casa) => path.join(stateDir(casa), 'keep-local', 'proposals');
const archivoElecciones = (casa) => path.join(stateDir(casa), 'owner-approvals', 'keep-local', 'choices.jsonl');
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(String(p)); } };
const mismaRuta = (a, b) => {
  const plegar = process.platform === 'darwin' || process.platform === 'win32';
  const x = real(a); const y = real(b);
  return plegar ? x.toLowerCase() === y.toLowerCase() : x === y;
};

/** La salida de git en `repo`, recortada, o null si falló o no contestó. */
function git(repo, args) {
  try { return String(require('./clean-git-env.js').gitOrThrow(repo, args, { timeout: GIT_MS })).trim(); } catch (_) { return null; }
}

/**
 * La casa donde se leen las elecciones: la del proceso. En la máquina es la de la cuenta, donde el gancho de los clicks
 * las anota; en una prueba, su casa de prueba, y nunca la real. Con otra casa no se encuentra ninguna elección y todo
 * sigue como si nadie hubiera elegido: el aviso retiene y el cierre pide el pedido.
 */
function casaDeLasElecciones() {
  return os.homedir();
}

const codigoDe = ({ repo, rama, sha, sesion }) => crypto.createHash('sha256').update(`${repo}\n${rama}\n${sha}\n${sesion}`).digest('hex').slice(0, 12);
// el texto del cuadro sale sólo de lo que se elige: el click vale si la pregunta es ésta, letra por letra. Así una
// propuesta escrita a mano con otra pregunta («¿dónde guardo el informe?») no anota nada
const textoDe = ({ repo, rama, sha, sesion }) => `El commit ${String(sha).slice(0, 7)} de la rama ${rama} (${path.basename(String(repo))}) está hecho y no se subió. `
  + `¿Lo subo y abro el pedido, o queda sólo en tu máquina? (dejar local · código ${codigoDe({ repo, rama, sha, sesion })} · sesión ${sesion})`;

/**
 * El cuadro para el commit de la punta de `repo`: `{ ok, cuadro, propuesta }` o `{ ok: false, motivo }`. Guarda la
 * propuesta en el estado de `casa`; no anota ninguna elección.
 */
function pregunta({ repo, sesion, casa = os.homedir(), ahora = Date.now() } = {}) {
  if (!SESION.test(String(sesion || '')) || sesion === '_nosession') return { ok: false, motivo: 'no sé de qué sesión es el cuadro' };
  const raiz = repo ? git(repo, ['rev-parse', '--show-toplevel']) : null;
  if (!raiz) return { ok: false, motivo: `no es un repo de git: ${repo}` };
  const rama = git(raiz, ['symbolic-ref', '-q', '--short', 'HEAD']);
  if (!rama) return { ok: false, motivo: 'el repo no está en una rama (HEAD suelto)' };
  const sha = git(raiz, ['rev-parse', 'HEAD']);
  if (!sha || !SHA.test(sha)) return { ok: false, motivo: 'el repo no tiene commits' };
  const carpeta = real(raiz);
  const codigo = codigoDe({ repo: carpeta, rama, sha, sesion });
  const texto = textoDe({ repo: carpeta, rama, sha, sesion });
  const propuesta = { codigo, repo: carpeta, rama, sha, sesion, pregunta: texto, ts: new Date(ahora).toISOString() };
  try {
    fs.mkdirSync(carpetaPropuestas(casa), { recursive: true });
    fs.writeFileSync(path.join(carpetaPropuestas(casa), `${codigo}.json`), `${JSON.stringify(propuesta)}\n`);
  } catch (e) { return { ok: false, motivo: `no pude guardar la propuesta del cuadro (${e.code || e.message})` }; }
  const cuadro = {
    questions: [{
      question: texto,
      header: 'Guardar',
      multiSelect: false,
      options: [
        { label: OPCION_SUBIR, description: 'Empuja la rama y abre el pedido; la ventana de permiso pregunta como siempre.' },
        { label: OPCION_LOCAL, description: 'El commit queda sólo en tu máquina y la ejecución se da por terminada. Lo que queda en local se recuerda menos: /wip lo muestra hasta que se suba.' },
      ],
    }],
  };
  return { ok: true, cuadro, propuesta };
}

function leerPropuesta(casa, codigo) {
  try { return JSON.parse(fs.readFileSync(path.join(carpetaPropuestas(casa), `${codigo}.json`), 'utf8')); } catch (e) {
    return { problema: e.code === 'ENOENT' ? 'no hay propuesta con ese código' : `la propuesta no se lee (${e.code || e.message})` };
  }
}

/**
 * Lo que el gancho hace con las respuestas del cuadro (`respuestas`: `[[pregunta, respuesta]…]`, ya validadas como
 * contestadas por la persona). `{ anotadas, avisos }`: cada aviso va a la sesión en el mismo evento. Sólo cuentan las
 * preguntas con el sello de esta sesión y la opción «Solo dejarlo local».
 */
function alClick({ casa, sesion, respuestas, ahora = Date.now() } = {}) {
  const out = { anotadas: [], avisos: [] };
  for (const [p, r] of respuestas || []) {
    const m = SELLO.exec(String(p || ''));
    if (!m || m[2] !== String(sesion) || typeof r !== 'string' || r.trim() !== OPCION_LOCAL) continue;
    const noAnotada = (motivo) => out.avisos.push(`La persona eligió «${OPCION_LOCAL}», pero no quedó anotado (${motivo}): el aviso de trabajo sin subir va a insistir como siempre. Si todavía hace falta, volvé a armar el cuadro con keep-local-choice.js question.`);
    const prop = leerPropuesta(casa, m[1]);
    if (prop.problema) { noAnotada(prop.problema); continue; }
    if (prop.pregunta !== p || prop.sesion !== String(sesion) || prop.codigo !== m[1] || codigoDe(prop) !== m[1] || textoDe(prop) !== p) { noAnotada('la pregunta no es la de su propuesta'); continue; }
    if (!(ahora - (Date.parse(prop.ts) || 0) <= VIGENCIA_PROPUESTA_MS)) { noAnotada('la propuesta venció'); continue; }
    const punta = git(prop.repo, ['rev-parse', '--verify', '-q', `refs/heads/${prop.rama}^{commit}`]);
    if (punta !== prop.sha) { noAnotada(punta ? `la rama ${prop.rama} ya no está en el commit ${prop.sha.slice(0, 7)}` : `no pude leer la rama ${prop.rama}`); continue; }
    const eleccion = { ts: new Date(ahora).toISOString(), sesion: String(sesion), repo: prop.repo, rama: prop.rama, sha: prop.sha, codigo: prop.codigo };
    try {
      fs.mkdirSync(path.dirname(archivoElecciones(casa)), { recursive: true });
      fs.appendFileSync(archivoElecciones(casa), `${JSON.stringify(eleccion)}\n`);
    } catch (e) { noAnotada(`no se pudo escribir (${e.code || e.message})`); continue; }
    out.anotadas.push(eleccion);
    out.avisos.push(`La persona eligió «${OPCION_LOCAL}» en el cuadro: quedó anotado el commit ${prop.sha.slice(0, 7)} de la rama ${prop.rama}. No lo empujes ni vuelvas a preguntar por el empuje. Si hay una ejecución abierta, cerrala ahora con marker.js clear: no pide pedido para ese repo.`);
  }
  return out;
}

/** Las elecciones anotadas en `casa`, las más nuevas al final. Un renglón roto se saltea; un archivo que no se lee tira. */
function elecciones({ casa } = {}) {
  let texto;
  try { texto = fs.readFileSync(archivoElecciones(casa), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const fuera = [];
  for (const l of texto.split('\n')) {
    if (!l.trim()) continue;
    try {
      const c = JSON.parse(l);
      if (c && typeof c.repo === 'string' && typeof c.rama === 'string' && SHA.test(String(c.sha))) fuera.push(c);
    } catch (_) { /* renglón a medias */ }
  }
  return fuera;
}

/** La elección para ese repo, esa rama y ese commit exacto, o null. `lista`: las ya leídas, para no leer de nuevo. */
function eleccionPara({ casa, repo, rama, sha, lista } = {}) {
  if (!repo || !rama || !SHA.test(String(sha || ''))) return null;
  const todas = lista || elecciones({ casa });
  for (let i = todas.length - 1; i >= 0; i--) {
    const c = todas[i];
    if (c.rama === rama && c.sha === sha && mismaRuta(c.repo, repo)) return c;
  }
  return null;
}

/** La elección que cubre la punta de la rama actual de `repo`, o null (sin rama, sin elección o git que no contesta). */
function eleccionDeLaPunta({ casa, repo, lista } = {}) {
  const rama = git(repo, ['symbolic-ref', '-q', '--short', 'HEAD']);
  const sha = rama ? git(repo, ['rev-parse', 'HEAD']) : null;
  return rama && sha ? eleccionPara({ casa, repo, rama, sha, lista }) : null;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const valor = (b) => { const i = rest.indexOf(b); return i >= 0 ? rest[i + 1] : undefined; };
  if (cmd !== 'question') {
    process.stderr.write('uso: node keep-local-choice.js question --repo <carpeta> [--session <id>]\n');
    return 2;
  }
  const sesion = valor('--session') || require(path.join(LIB_PIPELINE, 'session-id.js')).resolveSessionId();
  const r = pregunta({ repo: valor('--repo') || process.cwd(), sesion });
  if (!r.ok) { process.stderr.write(`keep-local-choice.js: ${r.motivo}\n`); return 1; }
  process.stdout.write(`${JSON.stringify(r.cuadro, null, 2)}\n`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { OPCION_LOCAL, OPCION_SUBIR, SELLO, pregunta, alClick, elecciones, eleccionPara, eleccionDeLaPunta, casaDeLasElecciones, archivoElecciones, carpetaPropuestas, main };
