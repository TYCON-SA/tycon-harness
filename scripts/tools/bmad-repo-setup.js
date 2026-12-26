#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * bmad-repo-setup.js — la puesta a punto de BMAD 7 en un repo, con las respuestas del arnés.
 *
 * POR QUÉ EXISTE. La 7 guarda su configuración en el repo (`_bmad/`) y la arma con su propio guion, `setup.py`, que
 * pregunta. Si cada persona contesta distinto, cada copia queda distinta; y el flujo de la 7 ofrece de paso la limpieza
 * de la 6 y una migración que mueven las historias. Este guion corre la puesta a punto una vez, con respuestas fijas, y
 * nunca la limpieza ni la migración. Lo que deja en `_bmad/` se commitea en un pedido del repo: así llega igual a todas
 * las copias.
 *
 * QUÉ HACE, en orden, y para en el primer problema sin escribir nada:
 *   1. la máquina tiene que estar en el piloto de la 7 (scripts/lib/bmad-switch.js) y tener `uv` con un Python 3.11 o más
 *      (scripts/lib/uv-check.js); la 7 tiene que estar puesta en este arnés (`skills/bmad/scripts/setup.py`);
 *   2. pide a la 7 sus preguntas sin contestar y contesta sólo las que conoce: `design_system` vacío, y `repo_topology`
 *      `polyrepo` si el repo declara hermanos en `repo_group` de `.tycon/advisors.yaml` (lo commiteado) o `monorepo` si
 *      no (`--topology` lo dice a mano). Una pregunta que no conoce para todo: se contesta en un pedido al arnés;
 *   3. fija la carpeta de salida en `_bmad/custom/config.toml` (`core.output_folder`, la carpeta de planificación del
 *      arnés). Si el equipo ya fijó otra, para y lo dice: no la pisa. Si el repo planifica con la 6 en otra carpeta
 *      (`planning_artifacts` de `_bmad/bmm/config.yaml`), también para: con la 7 puesta, `tycon-create-epics` toma la
 *      carpeta de la 7 y dejaría de encontrar el PRD y el mapa de épicas. Con esa carpeta fijada a mano, pasa;
 *   4. corre la puesta a punto de la 7 (`uv run setup.py`, nunca `--remove-retired`, `--remove-copies` ni
 *      `migrate_v6.py`);
 *   5. deja el camino del arnés en `_bmad/custom/`: una regla para los agentes y la facilitación de la 7 (`rules.toml`,
 *      entre sus marcas: lo de afuera es del equipo y no se toca) y un tema para el orquestador
 *      (`knowledge/tycon-next-steps.md`). Los dos dicen que las épicas las corta `tycon-create-epics`, las historias las
 *      escribe `tycon-create-story` y las implementa `tycon-pipeline`, y que lo que falta de BMAD no se instala con `npx`.
 *
 * No commitea ni empuja: dice qué quedó para commitear, sin los `.user.toml` de cada persona. Si la 7 falla después de
 * escribir parte de `_bmad/`, eso no se deshace: se dice qué quedó y que volver a correr esto lo rehace.
 *
 * Uso:  node scripts/tools/bmad-repo-setup.js --repo <raíz del repo> [--topology monorepo|polyrepo]
 * Sale: 0 listo · 1 falta algo o la 7 dijo un problema · 2 uso equivocado o algo no se pudo mirar.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { spawnGit } = require('../lib/clean-git-env.js');

const ARNES = path.resolve(__dirname, '..', '..');
const OUTPUT_FOLDER = '{project-root}/specs/planning-artifacts';
// una regla para los agentes y otra para la facilitación (por donde pasa cada documento de la 7), cada una con su
// superficie y sólo donde su clave existe: si no, la 7 avisa en cada skill que la clave no casa
const RULE_IDS = ['harness-next-steps-agents', 'harness-next-steps-workflows'];
const TOPIC_FILE = 'tycon-next-steps.md';
// Las huellas (sha256) de los textos del tema que el arnés dejó antes: ésos se reemplazan por el de ahora; uno que no
// está acá lo cambiaron a mano y no se pisa. Al cambiar el texto del tema, la huella del anterior se suma acá.
const TOPIC_PREVIOUS = [];
const BEGIN = '# >>> harness: lo escribe scripts/tools/bmad-repo-setup.js del arnés; no se edita a mano';
const END = '# <<< harness';
const TOPOLOGIES = ['monorepo', 'polyrepo'];
const V6_CONFIG = '_bmad/bmm/config.yaml';
// lo que se commitea: _bmad/ sin los .user.toml, que son de cada persona (el «*» de git cruza carpetas)
const COMMIT_PATHSPEC = ['_bmad/', ':(exclude)_bmad/*.user.toml'];

const CAMINO = 'En este repo, después de la planificación sigue el camino del arnés: el corte en épicas e historias lo hace '
  + '`tycon-create-epics` (no Sofia, `bmad-agent-po`); cada historia la escribe `tycon-create-story` y la implementa '
  + '`tycon-pipeline` (no `bmad-build`). Las skills de BMAD que falten no se instalan con `npx skills add` ni se '
  + 'actualizan con `npx skills update`: las pone el arnés.';

const RULES_BLOCK = [
  BEGIN,
  '[[rules]]',
  `id = "${RULE_IDS[0]}"`,
  'match = "bmad-agent-*"',
  'surface = "agent"',
  '',
  '[rules.agent]',
  `persistent_facts = [${JSON.stringify(CAMINO)}]`,
  '',
  '[[rules]]',
  `id = "${RULE_IDS[1]}"`,
  'match = "bmad-facilitate"',
  'surface = "workflow"',
  '',
  '[rules.workflow]',
  `persistent_facts = [${JSON.stringify(CAMINO)}]`,
  END,
  '',
].join('\n');

const TOPIC = [
  '---',
  'title: Después de la planificación, el camino del arnés (next step after planning)',
  // sin «: » dentro de un valor: la cabecera se lee como YAML y se rompería
  'when: El PRD, la arquitectura o el diseño están listos y toca cortar en épicas e historias, escribir una historia o '
    + 'implementarla. The PRD or architecture is done, time to create epics and stories, slice the backlog, write or build a story.',
  'tags: [epics, stories, slicing, backlog, build, next-step, bmad-agent-po, bmad-build]',
  '---',
  '',
  CAMINO,
  '',
].join('\n');

function runReal(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...opts });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || (r.error ? String(r.error.message) : '') };
}

// La versión de la 7 que trae el manifiesto de terceros de este arnés (el bloque `bmad7`), o null.
function available(harnessRoot) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(harnessRoot, 'scripts', 'publishing', 'third-party-skills.json'), 'utf8'));
    return (m.bmad7 && m.bmad7.version) || null;
  } catch (_) { return null; }
}
function decideReal(harnessRoot) {
  let sw;
  try { sw = require(path.join(harnessRoot, 'scripts', 'lib', 'bmad-switch.js')); } catch (_) { return { version: '6', motivo: 'este arnés no trae el interruptor del piloto de BMAD 7 (scripts/lib/bmad-switch.js)' }; }
  return sw.decide({ harnessRoot, available: available(harnessRoot) });
}
function uvCheckReal(harnessRoot) {
  let uv;
  try { uv = require(path.join(harnessRoot, 'scripts', 'lib', 'uv-check.js')); } catch (_) { return { ok: false, falta: 'uv', comando: null, motivo: 'este arnés no trae la comprobación de uv (scripts/lib/uv-check.js)' }; }
  return uv.check();
}

const realpath = (p) => (fs.realpathSync.native || fs.realpathSync)(p);
function gitTop(dir) {
  const r = spawnGit(dir, ['rev-parse', '--show-toplevel'], { timeout: 'none' });
  if (r.status !== 0) return null;
  try { return realpath(r.stdout.trim()); } catch (_) { return null; }
}
// ¿Son la misma ruta? En Windows git dice «C:/…» y la persona escribe «c:\…»: ahí no cuentan mayúsculas ni barras.
function samePath(a, b, platform = process.platform) {
  if (!a || !b) return false;
  const norm = (p) => {
    const s = String(p).replace(/[\\/]+$/, '');
    return platform === 'win32' ? s.replace(/\\/g, '/').toLowerCase() : s;
  };
  return norm(a) === norm(b);
}

// Las entradas de `repo_group` de `.tycon/advisors.yaml` (o `.yml`) commiteado en HEAD: la lista en línea o la de guiones.
function declaredGroup(repo) {
  for (const f of ['.tycon/advisors.yaml', '.tycon/advisors.yml']) {
    const r = spawnGit(repo, ['show', `HEAD:${f}`], { timeout: 'none', maxBuffer: 1024 * 1024 });
    if (r.status !== 0) continue;
    const lineas = r.stdout.split(/\r?\n/);
    const i = lineas.findIndex((l) => /^repo_group\s*:/.test(l));
    if (i < 0) return [];
    const sin = (v) => v.replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    const resto = sin(lineas[i].replace(/^repo_group\s*:/, ''));
    if (resto.startsWith('[')) return resto.replace(/^\[|\]$/g, '').split(',').map(sin).filter(Boolean);
    const out = [];
    for (let k = i + 1; k < lineas.length; k++) {
      if (/^\s*(#.*)?$/.test(lineas[k])) continue;
      const m = /^\s*-\s+(.*)$/.exec(lineas[k]);
      if (!m) break;
      out.push(sin(m[1]));
    }
    return out.filter(Boolean);
  }
  return [];
}

// Una carpeta sin la barra del final y con barras de Unix, para comparar.
const sinBarra = (s) => String(s).replace(/\\/g, '/').replace(/\/+$/, '');

// ¿Qué dice `_bmad/custom/config.toml` de la carpeta de salida? `{ estado: 'falta' | 'nuestra' | 'otra' | 'sin-core' | 'con-core', valor }`.
// «nuestra» es cualquiera de `aceptadas`: la del arnés y, si el repo planifica con la 6 en otra, ésa.
function outputFolderState(texto, aceptadas = [OUTPUT_FOLDER]) {
  const es = (v) => (aceptadas.map(sinBarra).includes(sinBarra(v)) ? 'nuestra' : 'otra');
  if (texto === null) return { estado: 'falta' };
  let enCore = false;
  let hayCore = false;
  for (const l of texto.split(/\r?\n/)) {
    const tabla = /^\s*\[([^\]]+)\]\s*(#.*)?$/.exec(l);
    if (tabla) { enCore = tabla[1].trim() === 'core'; hayCore = hayCore || enCore; continue; }
    const m = /^\s*output_folder\s*=\s*"([^"]*)"/.exec(l);
    if (enCore && m) return { estado: es(m[1]), valor: m[1] };
    if (/^\s*core\.output_folder\s*=\s*"([^"]*)"/.test(l)) {
      const v = /"([^"]*)"/.exec(l)[1];
      return { estado: es(v), valor: v };
    }
  }
  return { estado: hayCore ? 'con-core' : 'sin-core' };
}

// La carpeta de planificación de la 6 (`planning_artifacts` de `_bmad/bmm/config.yaml`), escrita como la 7:
// `{ valor: '{project-root}/…' }`, `{ ajena }` si es una ruta absoluta fuera del repo (escrita en otra máquina), o null.
function v6PlanningFolder(root, texto) {
  const m = texto && /^planning_artifacts\s*:\s*(.*)$/m.exec(texto);
  if (!m) return null;
  const crudo = m[1].replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  if (!crudo) return null;
  if (/^\{project-root\}([\\/]|$)/.test(crudo)) return { valor: sinBarra(crudo) };
  if (path.isAbsolute(crudo)) {
    const rel = path.relative(root, crudo);
    if (!rel) return { valor: '{project-root}' };
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) return { valor: `{project-root}/${sinBarra(rel)}` };
    return { ajena: crudo };
  }
  // una ruta de Windows leída en otra máquina, o al revés
  if (/^[A-Za-z]:[\\/]|^[\\/]/.test(crudo)) return { ajena: crudo };
  return { valor: `{project-root}/${sinBarra(crudo).replace(/^\.\//, '')}` };
}

// Los archivos que hay bajo `dir`, con su tamaño y su hora: lo que la 7 escribió se ve comparando dos fotos.
function fotoDe(dir, root) {
  const foto = new Map();
  const pendientes = [dir];
  while (pendientes.length && foto.size < 5000) {
    const d = pendientes.pop();
    let entradas;
    try { entradas = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of entradas) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { pendientes.push(p); continue; }
      try { const s = fs.statSync(p); foto.set(path.relative(root, p).split(path.sep).join('/'), `${s.size}:${s.mtimeMs}`); } catch (_) { /* se fue */ }
    }
  }
  return foto;
}

// Qué tienen de malo las marcas del bloque del arnés en `rules.toml`, o null: una sin la otra, o en orden equivocado.
function rulesMarkersProblem(texto) {
  if (!texto) return null;
  const i = texto.indexOf(BEGIN);
  const j = texto.indexOf(END);
  if (i < 0 && j < 0) return null;
  if (i < 0) return `tiene la marca de fin del arnés («${END}») sin la de inicio («# >>> harness…»)`;
  if (j < 0) return `tiene la marca de inicio del arnés («# >>> harness…») sin la de fin («${END}»)`;
  if (j < i) return 'tiene la marca de fin del arnés antes que la de inicio';
  if (texto.indexOf(BEGIN, i + 1) >= 0 || texto.indexOf(END, j + 1) >= 0) return 'tiene más de un bloque del arnés';
  return null;
}

// El texto de `rules.toml` con el bloque del arnés en su lugar: reemplaza el que hay entre las marcas, o lo agrega al final.
function withRulesBlock(texto) {
  if (texto === null || texto === '') return RULES_BLOCK;
  const i = texto.indexOf(BEGIN);
  const j = i < 0 ? -1 : texto.indexOf(END, i);
  if (i >= 0 && j >= 0) {
    let fin = j + END.length;
    if (texto[fin] === '\n') fin += 1;
    return texto.slice(0, i) + RULES_BLOCK + texto.slice(fin);
  }
  return `${texto.replace(/\n*$/, '\n')}\n${RULES_BLOCK}`;
}

// La topología que la 7 guardó en _bmad/config.toml ([modules.method] repo_topology), o null.
function savedTopology(texto) {
  let enMethod = false;
  for (const l of String(texto || '').split(/\r?\n/)) {
    const tabla = /^\s*\[([^\]]+)\]\s*(#.*)?$/.exec(l);
    if (tabla) { enMethod = tabla[1].trim() === 'modules.method'; continue; }
    const m = /^\s*repo_topology\s*=\s*["']([^"']*)["']/.exec(l);
    if (enMethod && m) return m[1];
  }
  return null;
}
const sha = (s) => require('crypto').createHash('sha256').update(s).digest('hex');
// El texto con fin de línea de Unix: con autocrlf (lo común en Git para Windows) los archivos llegan con CRLF y son los
// mismos; sin esto cada corrida los reescribiría.
const readOrNull = (f) => { try { return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return null; } };
function writeIfChanged(file, texto, changed, repo) {
  if (readOrNull(file) === texto) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, texto);
  changed.push(path.relative(repo, file).split(path.sep).join('/'));
}
function parseJson(out) { try { return JSON.parse(out); } catch (_) { return undefined; } }

/**
 * La puesta a punto. `decide`, `uvCheck` y `run(cmd, args)` se pasan en las pruebas.
 * Devuelve `{ code, lines, changed }`: `lines` es lo que se le dice a la persona.
 */
function prepare({ repo, harnessRoot = ARNES, topology = null, decide, uvCheck, run = runReal } = {}) {
  const lines = [];
  const changed = [];
  const fin = (code, ...l) => ({ code, lines: lines.concat(l), changed });
  if (!repo) return fin(2, 'falta --repo <raíz del repo>');
  if (topology !== null && !TOPOLOGIES.includes(topology)) return fin(2, `--topology es ${TOPOLOGIES.join(' o ')}, no «${topology}»`);
  let root;
  try { root = realpath(repo); } catch (_) { return fin(2, `no existe ${repo}`); }
  if (!samePath(gitTop(root), root)) return fin(2, `${repo} no es la raíz de un repo git: la puesta a punto va en la raíz, donde queda _bmad/`);

  const d = (decide || (() => decideReal(harnessRoot)))();
  if (!d || !/^7\./.test(String(d.version))) return fin(1, `esta máquina usa la 6 (${(d && d.motivo) || 'sin respuesta del interruptor'}): la puesta a punto de la 7 no corre`);
  const uv = (uvCheck || (() => uvCheckReal(harnessRoot)))();
  if (!uv || !uv.ok) {
    const que = uv && uv.falta === 'python' ? 'un Python 3.11 o más que uv encuentre' : 'uv';
    return fin(1, `falta ${que} para correr la 7${uv && uv.motivo ? ` (${uv.motivo})` : ''}${uv && uv.comando ? `: ${uv.comando}` : ''}`);
  }
  // las respuestas son para la versión que fija el arnés: la del piloto y la de la 7 instalada tienen que ser ésa
  const fijada = available(harnessRoot);
  if (!fijada) return fin(1, 'este arnés no fija ninguna versión de la 7 (el bloque bmad7 de scripts/publishing/third-party-skills.json): la puesta a punto no corre');
  if (String(d.version) !== fijada) return fin(1, `el piloto dice la ${d.version} y este arnés fija la ${fijada}: las respuestas son para la ${fijada}. Corré esto cuando coincidan`);
  const skill = path.join(harnessRoot, 'skills', 'bmad');
  const setupPy = path.join(skill, 'scripts', 'setup.py');
  if (!fs.existsSync(setupPy)) return fin(1, `la 7 no está puesta en este arnés (no hay ${setupPy}): se pone cuando la máquina entra al piloto, con la próxima actualización`);
  const registro = path.join(harnessRoot, 'skills', 'bmod-core-tools', 'bmod.toml');
  const instalada = (/^\s*version\s*=\s*"([^"]+)"/m.exec(readOrNull(registro) || '') || [])[1];
  if (!instalada) return fin(1, `no se pudo leer la versión de la 7 instalada (${registro}): la puesta a punto no corre`);
  if (instalada !== fijada) return fin(1, `la 7 instalada es la ${instalada} y este arnés fija la ${fijada}: las respuestas son para la ${fijada}. Corré esto después de actualizar el arnés`);
  const base = ['run', setupPy, '--project-root', root, '--skill', skill, '--root', path.join(harnessRoot, 'skills')];

  const customConfig = path.join(root, '_bmad', 'custom', 'config.toml');
  // la carpeta de la 6: si el repo ya planifica en otra, la 7 no se pone callada en la del arnés
  const seis = v6PlanningFolder(root, readOrNull(path.join(root, ...V6_CONFIG.split('/'))));
  if (seis && seis.ajena) return fin(1, `${V6_CONFIG} (la 6) pone la carpeta de planificación en «${seis.ajena}», fuera del repo (escrita en otra máquina): no sé dónde están el PRD y el mapa de épicas. Corregí planning_artifacts en ese archivo (por ejemplo «{project-root}/specs») y corré esto de nuevo`);
  const deLaSeis = seis && seis.valor !== sinBarra(OUTPUT_FOLDER) ? seis.valor : null;
  const of = outputFolderState(readOrNull(customConfig), deLaSeis ? [OUTPUT_FOLDER, deLaSeis] : [OUTPUT_FOLDER]);
  if (deLaSeis && of.estado !== 'nuestra' && of.estado !== 'otra') {
    return fin(1, `este repo planifica con la 6 en «${deLaSeis}» (planning_artifacts de ${V6_CONFIG}) y el arnés pone la 7 en «${OUTPUT_FOLDER}». Con la 7 puesta, tycon-create-epics toma la carpeta de la 7 y dejaría de encontrar el PRD y el mapa de épicas de la 6. No la cambio callado:`,
      `  · para seguir en la de la 6, agregá output_folder = "${deLaSeis}" en la tabla [core] de _bmad/custom/config.toml (creala si no está) y corré esto de nuevo;`,
      `  · para pasar a la del arnés, mové los documentos a ${OUTPUT_FOLDER.replace('{project-root}/', '')}/, cambiá planning_artifacts en ${V6_CONFIG} y corré esto de nuevo.`);
  }
  if (of.estado === 'otra') return fin(1, `_bmad/custom/config.toml ya fija otra carpeta de salida («${of.valor}»): el arnés usa «${OUTPUT_FOLDER}». No la piso; si el equipo la cambió a propósito, decidí cuál queda y corré esto de nuevo`);
  if (of.estado === 'con-core') return fin(1, `_bmad/custom/config.toml tiene una tabla [core] sin output_folder: agregale output_folder = "${OUTPUT_FOLDER}" a mano y corré esto de nuevo`);
  const marcas = rulesMarkersProblem(readOrNull(path.join(root, '_bmad', 'custom', 'rules.toml')));
  if (marcas) return fin(1, `_bmad/custom/rules.toml: ${marcas}. No sé dónde termina el bloque del arnés y no lo toco: arreglá las marcas (o sacá el bloque entero) y corré esto de nuevo`);

  const q = run('uv', [...base, '--list-config-questions'], { cwd: root });
  const preguntas = q.status === 0 ? parseJson(q.stdout) : undefined;
  if (!Array.isArray(preguntas)) return fin(2, `la 7 no dijo sus preguntas (salida ${q.status}): ${String(q.stderr || q.stdout).trim().split('\n').slice(-3).join(' · ')}`);
  const grupo = declaredGroup(root);
  // repo_group nombra sólo a los hermanos, sin el repo mismo: con uno ya son varios repos
  const segunGrupo = grupo.length > 0 ? 'polyrepo' : 'monorepo';
  let topo = topology || segunGrupo;
  let origen = topology ? 'dicho a mano' : grupo.length > 0 ? 'por repo_group' : '';
  // la 7 no vuelve a preguntar lo contestado: otra topología no se aplica callada, se dice
  if (!preguntas.some((p) => p.module === 'method' && p.key === 'repo_topology')) {
    const guardada = savedTopology(readOrNull(path.join(root, '_bmad', 'config.toml')));
    if (guardada && guardada !== topo && topology) return fin(1, `_bmad/config.toml ya dice repo_topology = "${guardada}" y pediste «${topo}»: la 7 no vuelve a preguntarlo. Si cambió, editá [modules.method] repo_topology en _bmad/config.toml y commitealo; no lo cambio solo`);
    // sin --topology, lo guardado es la decisión del repo (la 7 lo contestó o el equipo lo editó): no se discute
    if (guardada && guardada !== topo) { topo = guardada; origen = `la guardada en _bmad/config.toml; repo_group daría ${segunGrupo}`; }
  }
  const conocidas = { 'core-tools.design_system': '', 'method.repo_topology': topo };
  const nuevas = preguntas.filter((p) => !Object.prototype.hasOwnProperty.call(conocidas, `${p.module}.${p.key}`));
  if (nuevas.length) return fin(1, `la 7 trae ${nuevas.length === 1 ? 'una pregunta' : 'preguntas'} que el arnés no sabe contestar: ${nuevas.map((p) => `${p.module}.${p.key}`).join(', ')}. No la adivino: va en un pedido al arnés (scripts/tools/bmad-repo-setup.js)`);

  // la carpeta de salida va ANTES de la puesta a punto: la 7 la lee de _bmad/custom/config.toml al armarse y, si no la
  // encuentra, pone la suya (_bmad-output) en la configuración base y crea esa carpeta vacía. Si la puesta a punto no
  // termina bien (la 7 falla, dice problemas o algo tira en el medio), ese archivo vuelve a como estaba y las carpetas
  // que se crearon para él, si quedaron vacías, se borran. Lo que la 7 ya escribió en _bmad/ NO se deshace: se dice qué
  // quedó (comparando con la foto de antes) y que volver a correr esto lo rehace con la carpeta del arnés
  // la carpeta que queda: la del arnés, o la de la 6 si se fijó a mano
  const laQueQueda = of.estado === 'nuestra' && of.valor ? of.valor : OUTPUT_FOLDER;
  const bmadDir = path.join(root, '_bmad');
  const salida7 = path.join(root, '_bmad-output');
  const fotoAntes = fotoDe(bmadDir, root);
  const habiaSalida7 = fs.existsSync(salida7);
  const loQueQuedo = () => {
    const quedo = [...fotoDe(bmadDir, root)].filter(([f, h]) => f !== '_bmad/custom/config.toml' && fotoAntes.get(f) !== h).map(([f]) => f).sort();
    if (!habiaSalida7 && fs.existsSync(salida7)) quedo.push('_bmad-output/');
    if (!quedo.length) return [];
    const nombres = quedo.length > 8 ? `${quedo.slice(0, 8).join(', ')} y ${quedo.length - 8} más` : quedo.join(', ');
    return [`La 7 ya había escrito antes de parar: ${nombres}. Puede quedar apuntando a su carpeta (_bmad-output) y no a «${laQueQueda}»: no lo commitees. Cuando se arregle el problema, corré esto de nuevo: la 7 lo rehace con «${laQueQueda}».`];
  };
  let customAntes;
  try { customAntes = fs.readFileSync(customConfig); } catch (_) { customAntes = null; }
  const carpetasNuevas = [path.join(root, '_bmad', 'custom'), path.join(root, '_bmad')].filter((c) => !fs.existsSync(c));
  let vuelta = false;
  const volverCustom = () => {
    if (vuelta) return;
    vuelta = true;
    const i = changed.indexOf('_bmad/custom/config.toml');
    if (i < 0) return;
    try {
      if (customAntes === null) fs.unlinkSync(customConfig); else fs.writeFileSync(customConfig, customAntes);
      changed.splice(i, 1);
    } catch (e) {
      // queda en la lista de lo que cambió: la persona lo ve y lo revisa
      lines.push(`no pude volver _bmad/custom/config.toml a como estaba (${(e && e.code) || (e && e.message) || e}): revisalo antes de commitear`);
      return;
    }
    // de la más honda a la de arriba; una que la 7 llenó no está vacía y queda
    for (const c of carpetasNuevas) { try { fs.rmdirSync(c); } catch (_) { /* no está vacía o ya no está */ } }
  };
  if (of.estado === 'falta') writeIfChanged(customConfig, `[core]\noutput_folder = "${OUTPUT_FOLDER}"\n`, changed, root);
  else if (of.estado === 'sin-core') writeIfChanged(customConfig, `${readOrNull(customConfig).replace(/\n*$/, '\n')}\n[core]\noutput_folder = "${OUTPUT_FOLDER}"\n`, changed, root);

  // con error, la vuelta atrás va antes de armar la respuesta: así su aviso, si no pudo, llega a la persona
  const falla = (...l) => { volverCustom(); return fin(1, ...l, ...loQueQuedo()); };
  let informe;
  try {
    const args = [...base];
    let tmpDir = null;
    if (preguntas.length) {
      const porModulo = {};
      for (const p of preguntas) (porModulo[p.module] = porModulo[p.module] || []).push(`${p.key} = ${JSON.stringify(conocidas[`${p.module}.${p.key}`])}`);
      const toml = Object.entries(porModulo).map(([m, ls]) => `[modules.${m}]\n${ls.join('\n')}\n`).join('\n');
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmad-repo-setup-'));
      const answers = path.join(tmpDir, 'answers.toml');
      fs.writeFileSync(answers, toml);
      args.push('--module-answers', answers);
    }
    let s;
    try { s = run('uv', args, { cwd: root }); } finally { if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true }); }
    informe = s.status === 0 ? parseJson(s.stdout) : undefined;
    if (!informe || typeof informe !== 'object') return falla(`la puesta a punto de la 7 falló (salida ${s.status}): ${String(s.stderr || s.stdout).trim().split('\n').slice(-3).join(' · ')}`);
    if (Array.isArray(informe.problems) && informe.problems.length) {
      return falla('la 7 dijo problemas en la puesta a punto:', ...informe.problems.map((p) => `  · ${p.problem || p.message || JSON.stringify(p)}`));
    }
    vuelta = true; // terminó bien: lo escrito queda
  } finally {
    // si algo tiró en el medio, la vuelta atrás igual (con error o bien, ya marcó «vuelta»)
    volverCustom();
  }

  const reglas = path.join(root, '_bmad', 'custom', 'rules.toml');
  writeIfChanged(reglas, withRulesBlock(readOrNull(reglas)), changed, root);
  const tema = path.join(root, '_bmad', 'custom', 'knowledge', TOPIC_FILE);
  const actual = readOrNull(tema);
  if (actual === null || actual === TOPIC || TOPIC_PREVIOUS.includes(sha(actual))) writeIfChanged(tema, TOPIC, changed, root);
  else lines.push(`_bmad/custom/knowledge/${TOPIC_FILE} lo cambiaron a mano: no lo piso. Para volver al del arnés, borralo y corré esto de nuevo.`);

  lines.push(`BMAD ${d.version} puesta a punto en ${root} (${topo}${origen ? `, ${origen}` : ''}).`);
  const npx = (informe.unmet_recommendations || []).filter((u) => /npx/.test(String(u.install || '')));
  if (npx.length) lines.push(`La 7 recomienda ${npx.length} skill(s) que el arnés no pone (${[...new Set(npx.map((u) => u.requires))].join(', ')}), con «npx skills add»: no se aceptan, sacan la máquina del arnés. El camino del arnés quedó en _bmad/custom/.`);
  lines.push(`Commiteá _bmad/ en un pedido de este repo, sin los .user.toml (son de cada persona): git add ${COMMIT_PATHSPEC.map((p) => (/[*:()]/.test(p) ? `'${p}'` : p)).join(' ')}. Así llega a todas las copias.`);
  return fin(0);
}

function main(argv) {
  const opts = { repo: null, topology: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo') opts.repo = argv[++i];
    else if (argv[i] === '--topology') opts.topology = argv[++i];
    else { process.stderr.write(`argumento desconocido: ${argv[i]}\nUso: node scripts/tools/bmad-repo-setup.js --repo <raíz del repo> [--topology monorepo|polyrepo]\n`); return 2; }
  }
  const r = prepare(opts);
  (r.code === 0 ? process.stdout : process.stderr).write(`${r.lines.join('\n')}\n`);
  if (r.changed.length) process.stdout.write(`Escribí: ${r.changed.join(', ')}\n`);
  return r.code;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { prepare, samePath, rulesMarkersProblem, BEGIN, END, declaredGroup, outputFolderState, v6PlanningFolder, COMMIT_PATHSPEC, withRulesBlock, RULE_IDS, TOPIC_FILE, OUTPUT_FOLDER, CAMINO };
