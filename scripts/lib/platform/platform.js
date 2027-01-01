#!/usr/bin/env node
'use strict';
// platform.js — la capa de plataforma: el único lugar del núcleo que decide qué conector atiende cada operación y que
// le pasa el pedido. Los guiones, los hooks y los pasos del agente llaman acá; nunca a un conector ni a su CLI.
//
// Quién elige (el contrato, scripts/lib/platform/contract.js):
//   · lo atado a un repo (pedidos de cambio, la CI) va por la plataforma de ese repo en team-repos.json; un repo que no
//     la declara usa el valor por defecto del perfil;
//   · lo de una fuente (listar y clonar los repos que mide la noche) va por la plataforma de esa fuente
//     (`source.platform`), nunca por el perfil;
//   · lo demás lo elige el perfil del equipo, `integrations.platform`: el área de la operación (`workItems`, `queue`) o
//     su `default`; sin la clave, la plataforma del repo de operaciones de team-repos.json (lo que se usaba antes).
// La capa no adivina: sin elección, con un valor que no es un conector, o con un conector que no está, contesta
// sin_plataforma con el motivo y cómo elegirla. Nunca elige Azure DevOps (ni otra) por costumbre ni por el remoto.
//
// Toda respuesta es `{ok:true, value}` o `{ok:false, reason, detail}` con un motivo del vocabulario cerrado; una
// excepción del conector, una respuesta con otra forma o un motivo inventado salen no_medido, nunca vacío.
//
// Uso: node scripts/lib/platform/platform.js <operación> [--repo <org/repo | JSON de la identidad>] [--args <JSON | @archivo>]
//   La operación va en una palabra o en dos (`work-item.close` o `work-item close`).
//   node scripts/lib/platform/platform.js choose <operación> [--repo …]: qué conector la atendería, sin pedirle nada.
//   node scripts/lib/platform/platform.js chosen: las plataformas que la organización eligió para algo.
//   node scripts/lib/platform/platform.js raw-command '<comando>': qué conector reconoce ese comando crudo (sale 1 si
//     ninguno, y 2 si lo reconoce más de uno o si alguna integración no se puede leer).
//   `change-request open` pide `--auto-complete` en la línea, y acepta `--wait-minutes` y `--poll-seconds`.
//   `work-item read` da el título en un renglón y sin el texto (`textoOmitido`); con `--with-text`, los dos enteros.
//   `work-item read` y `assigned.list` aceptan `--connector <nombre>`: la herramienta de donde se lee, con el lugar en
//     `--args` (`proyecto`, `host`, `org`). Sin él, la del equipo.
//   Imprime el resultado en JSON y sale 0 siempre que el contrato se cumplió (aunque diga que no); 2 si se usó mal. Las
//   operaciones del pedido de trabajo traen además `summary`: la línea que el paso muestra y lleva al cierre.
//
// Casos: scripts/tests/platform-contract.test.js.

if (require.main === module) { try { require('../node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const { OPERATIONS, NAMED_OPERATIONS, REASONS, REPO_OPERATIONS, SOURCE_OPERATIONS, ESTIMATE_OPERATIONS, areaOf, shapeProblem, estimateProblem, openProblem, sourceArgsProblem, STATUS_OPERATIONS, statusCommentProblem, completarTarjeta, enUnRenglon, retenidoPorTitulo } = require('./contract.js');
const INT = require('../integrations.js');
const TEAM_REPOS = require('../team-repos.js');

// el detalle de un «no» llega a la salida y a los registros: sin direcciones, correos, tokens ni textos largos que
// puedan ser una credencial, y a lo sumo 300 caracteres
function limpiar(t) {
  return String(t == null ? '' : t)
    .replace(/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 <oculto>')
    .replace(/https?:\/\/[^\s"')]+/g, '<dirección>')
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[a-z]{2,}/gi, '<correo>')
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}\b/g, '<oculto>')
    .replace(/\s+/g, ' ').trim().slice(0, 300);
}
const no = (reason, detail, extra) => Object.assign({ ok: false, reason, detail: limpiar(detail) || 'sin detalle' }, extra || {});
const CHOOSE = 'elegila en team-profile.json → integrations.platform, por ejemplo {"default": "github"} (en el sitio: Configuración → Integraciones)';

/**
 * El árbol de la organización (donde viven team-profile.json y team-repos.json). El que nombra quien llama (`tree`,
 * `TYCON_TREE`) se lee tal cual. Sin nombrarlo, el de este código; pero una copia de trabajo del arnés (un puesto, un
 * worktree) no trae los archivos del equipo, que viven en el arnés instalado: entonces vale el instalado de la misma
 * casa (T-943). Sin arnés instalado, o si es esta misma carpeta, la copia, como siempre.
 */
const treeOf = (opts) => {
  const env = opts.env || process.env;
  const nombrado = opts.tree || env.TYCON_TREE;
  if (nombrado) return path.resolve(nombrado);
  return arbolDelEquipo(ROOT, opts.home || env.HOME || os.homedir());
};
const traeLosDelEquipo = (dir) => {
  const es = (f) => { try { return fs.statSync(f).isFile(); } catch (_) { return false; } };
  if (es(path.join(dir, 'team-repos.json'))) return true;
  try { return es(require('../tycon-config.js').perfilDelArbol(dir).ruta); } catch (_) { return false; }
};
function arbolDelEquipo(raiz, home) {
  const propio = path.resolve(raiz);
  if (traeLosDelEquipo(propio)) return propio;
  let instalado = null;
  try { instalado = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).resolvePlace({ home }).dir; } catch (_) { return propio; }
  if (!instalado) return propio;
  let real = propio;
  try { real = fs.realpathSync(propio); } catch (_) { /* la copia tal cual */ }
  return instalado !== real && traeLosDelEquipo(instalado) ? instalado : propio;
}

/** La elección del perfil: `{ value, problem }`. Una configuración rota no es «sin elegir»: se dice. */
function profileChoice(opts) {
  const env = opts.env || process.env;
  let cfg;
  try {
    const CFG = require('../tycon-config.js');
    cfg = CFG.cargar({ env, home: opts.home || env.HOME || os.homedir(), arnes: treeOf(opts) });
    // lo que toca la elección: la clave, su variable, o el perfil entero que no se pudo leer (un perfil roto no es «sin
    // elegir»: pudo haber elegido otra plataforma)
    const perfil = CFG.perfilDelArbol(treeOf(opts)).ruta;
    const sola = (cfg.errores || []).filter((e) => /integrations\.platform|TYCON_PLATFORM/.test(String(e.clave)) || (e.clave == null && e.archivo && path.resolve(String(e.archivo)) === path.resolve(perfil)));
    if (sola.length) return { value: null, problem: `${sola[0].clave || path.basename(String(sola[0].archivo))}: ${sola[0].motivo}` };
    const p = CFG.plataforma(cfg, env);
    if (p.problem) return { value: null, problem: p.problem };
    return { value: p.value, problem: null, config: cfg };
  } catch (e) {
    return { value: null, problem: `no pude leer la configuración (${String((e && e.message) || e).split('\n')[0]})` };
  }
}

/** team-repos.json del árbol: `{ data }`; `{ data: null }` si no está; `{ problem }` si está y no se puede leer o no valida. */
function teamRepos(opts) {
  let texto;
  // `teamReposFile`: un archivo con otro nombre que pidió quien llama (work-items.js --team-repos); si no, el del árbol
  try { texto = fs.readFileSync(opts.teamReposFile ? path.resolve(opts.teamReposFile) : path.join(treeOf(opts), 'team-repos.json'), 'utf8'); } catch (e) {
    return e && e.code === 'ENOENT' ? { data: null } : { problem: `team-repos.json no se puede leer (${(e && e.code) || 'error'})` };
  }
  try {
    const r = TEAM_REPOS.parse(texto.replace(/^﻿/, ''));
    if (r && r.data && (!r.problems || !r.problems.length)) return { data: r.data };
    const p = (r && r.problems && r.problems[0]) || {};
    return { problem: `team-repos.json no valida (${p.path ? `${p.path}: ` : ''}${p.message || 'sin motivo'})` };
  } catch (e) { return { problem: `team-repos.json no valida (${String((e && e.message) || e).split('\n')[0]})` }; }
}

/** Todas las identidades de repo que declara team-repos.json (cada una trae su plataforma). */
function identidades(tr) {
  if (!tr || typeof tr !== 'object') return [];
  const ms = tr.merge_suites && Array.isArray(tr.merge_suites.repos) ? tr.merge_suites.repos.map((e) => e && e.repo) : [];
  return [tr.public, tr.profile, tr.operations, tr.maintainers, ...(Array.isArray(tr.harness_copies) ? tr.harness_copies : []), ...ms]
    .filter((r) => r && typeof r === 'object' && (r.org || r.namespace) && r.repo);
}

/** El nombre con que se dice y se busca un repo: `org/repo`, o `namespace/repo` donde el repo vive en grupos. */
const nameOf = (r) => `${r.org === undefined ? r.namespace : r.org}/${r.repo}`;
const sameName = (a, b) => nameOf(a).toLowerCase() === nameOf(b).toLowerCase();

/**
 * Los repos que team-repos.json declara además de los de `identidades`: los de los índices de historias
 * (`story_index.repos`) y los de cada herramienta de prueba (`stack.test_runners[].repos`). Su plataforma también es
 * una elegida (`chosen`); no entran a la búsqueda por nombre, que mira los repos del arnés y de la cola.
 */
function otrosRepos(tr) {
  if (!tr || typeof tr !== 'object') return [];
  const lista = (v) => (Array.isArray(v) ? v : []);
  const historias = lista(tr.story_index && tr.story_index.repos).map((e) => e && e.repo);
  const pruebas = lista(tr.stack && tr.stack.test_runners).flatMap((r) => lista(r && r.repos).map((e) => e && e.repo));
  return [...historias, ...pruebas].filter((r) => r && typeof r === 'object' && r.platform);
}

/** La identidad de un repo por su nombre (`repo`, `org/repo` o `namespace/repo`), de las que declara team-repos.json; null si no está. */
function identityByName(name, opts = {}) {
  const tr = teamRepos(opts);
  const wanted = String(name || '').toLowerCase();
  return identidades(tr.data).find((r) => String(r.repo).toLowerCase() === wanted || nameOf(r).toLowerCase() === wanted) || null;
}

/** Una identidad de repo a partir de lo que llega: un objeto, un JSON, `org/repo` o `grupo/subgrupo/repo`. */
function repoOf(repo) {
  if (!repo) return null;
  if (typeof repo === 'object') return repo;
  const s = String(repo).trim();
  if (s.startsWith('{')) { try { return JSON.parse(s); } catch (_) { return null; } }
  // una barra al final no es un tramo: `grupo/sub/repo/` es el mismo repo, no `grupo/sub`
  const parts = s.replace(/\/+$/, '').split('/');
  // con más de dos tramos, los primeros son los grupos de un repo que vive en un namespace
  if (parts.length > 2 && parts.every(Boolean)) return { namespace: parts.slice(0, -1).join('/'), repo: parts[parts.length - 1] };
  const [org, name] = parts;
  return org && name ? { org, repo: name } : null;
}

/**
 * Las identidades que declara team-repos.json para un repo que llegó sin plataforma (por su nombre): `{ value, all }`,
 * con `value` la primera (null si no está) y `all` todas las que llevan ese nombre, o `{ problem }` si el archivo no se
 * puede leer. Un repo que vive en grupos (con `namespace`) se busca también en los índices de historias y en las
 * herramientas de prueba: es donde puede declararse además de merge_suites. Puede estar declarado en más de un
 * servidor: quien llama no elige uno por el orden del archivo.
 */
function declaredFor(repo, opts) {
  const leido = teamRepos(opts);
  if (leido.problem) return { problem: leido.problem };
  const lista = [...identidades(leido.data), ...otrosRepos(leido.data).filter((r) => r.namespace && r.repo)];
  const all = lista.filter((r) => sameName(r, repo));
  return { value: all[0] || null, all };
}

const hostKey = (r) => (r && r.host !== undefined && r.host !== null ? String(r.host).toLowerCase() : '');

/**
 * El repo que recibe el conector para uno que llegó sin plataforma y vive en grupos: el declarado, que trae lo que el
 * nombre no dice (su servidor). Si el pedido trae su servidor, se respeta; si el nombre está declarado en más de un
 * servidor, va sin servidor y el conector decide (no se elige por el orden del archivo). Null si no hay qué cambiar.
 */
function repoParaConector(pedido, declarados) {
  const conGrupos = declarados.filter((r) => r.namespace);
  if (!conGrupos.length) return null;
  const platform = conGrupos[0].platform;
  if (pedido.host !== undefined && pedido.host !== null) return { platform, ...pedido };
  if (new Set(conGrupos.map(hostKey)).size > 1) return { platform, ...pedido };
  return conGrupos[0];
}

/**
 * La identidad de team-repos.json de un repo, a partir de dónde vive según su remoto (`{host: 'azure', org, project,
 * name}`, `{host: 'github', ghRepo}` o `{host: 'platform', identity}`, como lo lee merge-pr.js): `{platform, org,
 * project?, repo}` o la que dedujo un conector, o null si el remoto no es de una plataforma conocida. No adivina: un
 * remoto de otro lado no tiene plataforma.
 */
function identityFromRemote(where) {
  if (!where || typeof where !== 'object') return null;
  if (where.host === 'platform') return where.identity && typeof where.identity === 'object' ? where.identity : null;
  if (where.host === 'azure' && where.org && where.name) return { platform: 'azure', org: where.org, project: where.project, repo: where.name };
  if (where.host === 'github' && where.ghRepo) { const [org, repo] = String(where.ghRepo).split('/'); return org && repo ? { platform: 'github', org, repo } : null; }
  return null;
}

/**
 * La identidad de un repo a partir de la dirección de su remoto, para una plataforma cuyo servidor no se conoce de
 * antemano (una instalación propia): se le pregunta al conector de cada plataforma declarada en team-repos.json que
 * exporte `identityFromRemote(url, declarados)`, con los repos de su plataforma que declara el archivo. Null si ninguno
 * la reconoce o si no hay team-repos.json: un remoto de un servidor que nadie declaró no tiene plataforma. Lanza si el
 * archivo está y no se puede leer, o si el conector de una plataforma declarada no carga o falla: «no pude mirar» no es
 * «no es de ninguna». `opts.teamReposData`: el archivo ya leído por quien llama.
 */
function identityOfRemoteUrl(url, opts = {}) {
  const env = opts.env || process.env;
  let data = opts.teamReposData;
  if (data === undefined) {
    const leido = teamRepos(opts);
    if (leido.problem) throw new Error(leido.problem);
    data = leido.data;
  }
  if (!data || typeof url !== 'string' || !url.trim()) return null;
  const declarados = [...identidades(data), ...otrosRepos(data).filter((r) => (r.org || r.namespace) && r.repo)];
  for (const name of [...new Set(declarados.map((r) => TEAM_REPOS.connectorOf(r.platform)).filter(Boolean))].sort()) {
    const manifest = INT.find(name, { kind: 'platform', env });
    if (!manifest) continue;
    let id = null;
    try {
      const mod = require(path.join(manifest.dir, manifest.connector));
      if (typeof mod.identityFromRemote !== 'function') continue;
      id = mod.identityFromRemote(url, declarados.filter((r) => TEAM_REPOS.connectorOf(r.platform) === name));
    } catch (e) {
      throw new Error(`el conector ${name} no pudo decir de qué repo es el remoto (${(e && e.code) || limpiar(String((e && e.message) || e).split('\n')[0])})`);
    }
    // lo que devuelve un conector se valida como un repo del archivo, y tiene que ser de su plataforma
    if (id && TEAM_REPOS.connectorOf(id.platform) === name && TEAM_REPOS.repoProblems(id, 'repo', { platforms: TEAM_REPOS.PLATFORMS }).length === 0) return id;
  }
  return null;
}

/** El conector de un nombre: el manifiesto, o el motivo por el que no hay. */
function connector(name, env) {
  const m = INT.find(name, { kind: 'platform', env });
  if (m) return { manifest: m };
  const dir = INT.integrationsDir(env);
  const roto = INT.listManifests({ env, dir }).problems.find((p) => p.name === name);
  if (roto) return { problem: `el conector ${name} no se puede usar: ${roto.reasons.join('; ')}` };
  const existe = fs.existsSync(path.join(dir, name, 'integration.json'));
  if (existe) return { problem: `${name} es una integración, pero no es un conector de plataforma` };
  return { problem: Object.values(TEAM_REPOS.CONNECTORS).includes(name) ? `el conector ${name} no está instalado (falta integrations/${name}/)` : `plataforma desconocida: «${name}»` };
}

// ¿quien llama nombró el conector?
const isNamed = (opts) => opts.connector !== undefined && opts.connector !== null;

/**
 * Qué conector atiende una operación: `{ok:true, value:{connector, origin}}` o `{ok:false, reason:'sin_plataforma',
 * detail}`. `opts`: `repo` (para las operaciones de un repo), `env`, `tree`, `home` y `connector` (el que se nombra, para
 * leer: gana sobre el perfil, que no se mira; con una operación que no es de leer, `rechazado`).
 */
function choose(operation, opts = {}) {
  const env = opts.env || process.env;
  if (!OPERATIONS.includes(operation)) return no('no_soportado', `operación desconocida: ${operation} (las del contrato: ${OPERATIONS.join(', ')})`);
  if (isNamed(opts)) {
    if (!NAMED_OPERATIONS.includes(operation)) return no('rechazado', `${operation} no acepta nombrar el conector: sólo ${NAMED_OPERATIONS.join(' y ')}. Lo demás va por la plataforma del equipo`);
    const n = connector(String(opts.connector), env);
    return n.problem ? no('sin_plataforma', n.problem) : { ok: true, value: { connector: n.manifest.name, origin: 'pedido' } };
  }
  if (SOURCE_OPERATIONS.includes(operation)) {
    // la plataforma la decide la fuente: el perfil no cuenta (ni siquiera si está roto)
    const s = opts.source;
    if (!s || typeof s !== 'object' || !s.platform) return no('sin_plataforma', `${operation} es de una fuente: falta source, con su platform`);
    const fuente = TEAM_REPOS.connectorOf(s.platform);
    if (!fuente) return no('sin_plataforma', `plataforma desconocida: «${s.platform}» (la fuente)`);
    const cf = connector(fuente, env);
    if (cf.problem) return no('sin_plataforma', `${cf.problem}: la fuente no se puede medir`);
    return { ok: true, value: { connector: fuente, origin: 'fuente' } };
  }
  const perfil = profileChoice(opts);
  if (perfil.problem) return no('sin_plataforma', `la elección de plataforma del perfil está rota: ${perfil.problem}`);
  const elegida = perfil.value || {};
  let name = null; let origin = null;
  if (REPO_OPERATIONS.includes(operation)) {
    const repo = repoOf(opts.repo);
    if (!repo) return no('sin_plataforma', `${operation} es de un repo: falta --repo (org/repo o su identidad de team-repos.json)`);
    let plat = repo.platform;
    if (!plat) {
      // el repo sin plataforma: la que declara team-repos.json para ese mismo repo, si está
      const igual = declaredFor(repo, opts);
      if (igual.problem) return no('sin_plataforma', `${igual.problem}: no sé la plataforma del repo ${nameOf(repo)}`);
      // un repo en grupos declarado en dos plataformas no se resuelve por el orden del archivo
      const plataformas = [...new Set(igual.all.map((r) => r.platform))];
      if (plataformas.length > 1 && igual.all.some((r) => r.namespace)) return no('sin_plataforma', `team-repos.json declara el repo ${nameOf(repo)} en más de una plataforma (${plataformas.join(', ')}): pedilo con su identidad completa`);
      plat = igual.value && igual.value.platform;
    }
    if (plat) {
      name = TEAM_REPOS.connectorOf(plat);
      if (!name) return no('sin_plataforma', `plataforma desconocida: «${plat}» (el repo ${nameOf(repo)} en team-repos.json)`);
      origin = 'repo';
    } else if (elegida.default) { name = elegida.default; origin = 'perfil:default'; }
    else return no('sin_plataforma', `el repo ${nameOf(repo)} no declara su plataforma en team-repos.json y el perfil no tiene un valor por defecto: declarala en el repo, o ${CHOOSE}`);
  } else {
    const area = areaOf(operation);
    if (elegida[area]) { name = elegida[area]; origin = `perfil:${area}`; }
    else if (elegida.default) { name = elegida.default; origin = 'perfil:default'; }
    else {
      const leido = teamRepos(opts);
      if (leido.problem) return no('sin_plataforma', `${leido.problem}: no sé la plataforma de ${operation}`);
      const tr = leido.data;
      const plat = tr && tr.operations && tr.operations.platform;
      if (plat && TEAM_REPOS.connectorOf(plat)) { name = TEAM_REPOS.connectorOf(plat); origin = 'team-repos:operations'; }
      // `sinEleccion`: nadie eligió nada (ni el perfil ni team-repos.json); quien llama decide si eso tiene un camino propio
      else return no('sin_plataforma', `nadie eligió la plataforma de ${operation}: ${CHOOSE}`, { sinEleccion: true });
    }
  }
  const c = connector(name, env);
  if (c.problem) return no('sin_plataforma', `${c.problem}: se trata como sin plataforma; ${CHOOSE}`);
  return { ok: true, value: { connector: name, origin } };
}

/**
 * Las plataformas que la organización eligió para algo: `{ok:true, value:[conector, …]}` (ordenada, sin repetir) o
 * `{ok:false, reason:'no_medido', detail}` si la configuración no se lee. Juntan: el valor por defecto y las áreas de
 * `integrations.platform`, la plataforma de cada repo de team-repos.json (incluidos el de operaciones, los de los
 * índices de historias y los de las herramientas de prueba) traducida al
 * nombre del conector, y Azure DevOps si la máquina tiene `ado.org` (lo que hoy prende Azure DevOps en la máquina). Lo
 * usa el gancho de avisos: las reglas de una plataforma no elegida no se muestran.
 */
function chosen(opts = {}) {
  const perfil = profileChoice(opts);
  if (perfil.problem) return no('no_medido', `la elección de plataforma del perfil no se lee: ${perfil.problem}`);
  const out = new Set();
  for (const v of Object.values(perfil.value || {})) if (typeof v === 'string' && v.trim()) out.add(v.trim());
  const leido = teamRepos(opts);
  if (leido.problem) return no('no_medido', leido.problem);
  for (const r of [...identidades(leido.data), ...otrosRepos(leido.data)]) { const c = TEAM_REPOS.connectorOf(r.platform); if (c) out.add(c); }
  try {
    if (perfil.config && require('../tycon-config.js').integraciones(perfil.config).ado === true) out.add(TEAM_REPOS.connectorOf('azure'));
  } catch (e) { return no('no_medido', `no pude saber si Azure DevOps está prendida en la máquina (${String((e && e.message) || e).split('\n')[0]})`); }
  return { ok: true, value: [...out].sort() };
}

/** Lo que el conector recibe además de los argumentos: el estado de sus secretos y los valores de la configuración. */
function context(manifest, opts) {
  const env = opts.env || process.env;
  let cfg = null; let rota = null;
  try { cfg = require('../tycon-config.js').cargar({ env, home: opts.home || env.HOME || os.homedir(), arnes: treeOf(opts) }); } catch (e) {
    cfg = { valores: {} }; rota = limpiar(String((e && e.message) || e).split('\n')[0]);
  }
  // el problema de la configuración que toca a una sección (`ado`, `github`…): un error de una clave ajena no frena al
  // conector; uno sin clave (el archivo entero no se lee) sí
  const configProblem = (seccion) => {
    if (rota) return rota;
    const e = (cfg.errores || []).find((x) => x.clave == null || String(x.clave).split('.')[0] === seccion);
    return e ? limpiar(`${e.clave == null ? path.basename(String(e.archivo || 'la configuración')) : e.clave}: ${e.motivo}`) : null;
  };
  const config = () => cfg;
  return {
    env,
    // la raíz del arnés: un conector reusa sus lectores de ahí (no por su propia ubicación, que puede ser otra carpeta)
    root: ROOT,
    repo: repoOf(opts.repo),
    // la hora límite de toda la operación, si quien llama la puso: cada consulta del conector se corta ahí
    deadlineMs: Number.isFinite(opts.deadlineMs) ? opts.deadlineMs : null,
    label: manifest.label,
    // quien llama nombró el conector: el lugar sale de los argumentos (`proyecto`, `host`, `org`), y la configuración de
    // la carpeta actual no se mira, porque puede ser de otra herramienta u otra organización
    named: isNamed(opts),
    // la regla del título «No encolar»: al abrir, un pedido que ya existe y está retenido no se toca
    retenidoPorTitulo,
    // si la configuración de una sección no se pudo leer: un conector no confunde eso con «falta el dato»
    configProblem,
    // si un secreto está (nunca su valor: el conector lo lee con readSecret cuando lo necesita)
    secretState: (key) => { const estado = INT.secretState(key, { env, dir: INT.integrationsDir(env) }); return { present: estado === 'está', estado }; },
    readSecret: (key) => INT.readSecret(key, { env, dir: INT.integrationsDir(env) }),
    // un valor de la configuración de la máquina (por ejemplo `ado.org`), o undefined
    configValue: (ruta) => {
      const [sec, clave] = String(ruta).split('.');
      const v = config().valores || {};
      return v[sec] && typeof v[sec] === 'object' ? v[sec][clave] : undefined;
    },
  };
}

/** Le pasa la operación a un conector ya elegido y deja la respuesta dentro del contrato. */
async function call(manifest, operation, args, opts) {
  if (!manifest.operations.includes(operation)) return no('no_soportado', `${manifest.label} no declara ${operation}`);
  // una estimación sin forma no llega al conector: cargaría un número que nadie escribió
  if (ESTIMATE_OPERATIONS.includes(operation) && args && args.estimate !== undefined && args.estimate !== null) {
    const mala = estimateProblem(args.estimate);
    if (mala) return no('rechazado', `estimación sin forma: ${mala}`);
  }
  // un pedido de cambio sin forma no llega a la plataforma: una rama que empieza con `-` sería una opción de su CLI
  if (operation === 'change-request.open') {
    const malo = openProblem(args);
    if (malo) return no('rechazado', `pedido de cambio sin forma: ${malo}`);
  }
  // el comentario vivo sin su marca no llega al conector: no lo encontraría para editarlo y crearía uno por vez
  if (STATUS_OPERATIONS.includes(operation)) {
    const malo = statusCommentProblem(operation, args);
    if (malo) return no('rechazado', `comentario de la ejecución sin forma: ${malo}`);
  }
  // un pedido de fuente sin forma no llega al conector: el id va a la dirección del clon
  if (SOURCE_OPERATIONS.includes(operation)) {
    const malo = sourceArgsProblem(operation, args);
    if (malo) return no('rechazado', `pedido de fuente sin forma: ${malo}`);
  }
  let mod;
  try { mod = require(path.join(manifest.dir, manifest.connector)); } catch (e) {
    return no('no_medido', `el conector ${manifest.name} no carga (${(e && e.code) || String((e && e.message) || e).split('\n')[0]})`);
  }
  if (!mod || typeof mod.run !== 'function') return no('no_medido', `el conector ${manifest.name} no exporta run()`);
  let r;
  try { r = await mod.run(operation, args || {}, context(manifest, opts)); } catch (e) {
    return no('no_medido', `el conector ${manifest.name} falló en ${operation}: ${String((e && e.message) || e).split('\n')[0]}`);
  }
  const mal = shapeProblem(r);
  if (mal) return no('no_medido', `el conector ${manifest.name} contestó fuera del contrato en ${operation} (${mal})`);
  return r.ok ? r : no(r.reason, r.detail);
}

/**
 * La línea que el paso del agente muestra de una operación del pedido de trabajo, y que llega al mensaje de cierre de la
 * ejecución: qué pasó, lo que la plataforma no tiene y dónde quedaron las horas. Una sola línea.
 */
function summary(operation, r, label) {
  // un «no» que llega a medias (el conector ya publicó algo) no se dice «no se tocó»: reintentar lo duplicaría
  if (!r.ok) return limpiar(/^a medias: /.test(r.detail) ? `pedido de trabajo: quedó a medias — ${r.detail.replace(/^a medias: /, '')}` : `pedido de trabajo: no se tocó — ${r.detail}`);
  const v = r.value || {};
  const en = label ? ` en ${label}` : '';
  let t;
  if (operation === 'work-item.create') t = `pedido de trabajo #${v.id} creado${en}`;
  // sólo el comentario no lee el estado: decir uno sería inventarlo
  else if (operation === 'work-item.update' && v.commented && !v.changed) t = `pedido de trabajo #${v.id}${en}: comentado, sin cambiar el estado`;
  else if (operation === 'work-item.update') t = v.changed ? `pedido de trabajo #${v.id}${en}: ${v.previo} → ${v.estado}` : `pedido de trabajo #${v.id}${en}: sin cambios (${v.estado})`;
  else if (operation === 'work-item.find') {
    const n = Array.isArray(v.ids) ? v.ids.length : 0;
    t = `pedido de trabajo${en}: ${n} ${n === 1 ? 'pedido' : 'pedidos'} con la etiqueta ${v.tag || 'buscada'}`;
  } else if (operation === 'work-item.read') t = `pedido de trabajo #${v.id}${en}: ${v.estado} (${v.cerrado ? 'cerrado' : 'abierto'})`;
  else {
    t = `pedido de trabajo #${v.id} cerrado${en}`;
    if (v.hours === null || v.hours === undefined) t += ' · sin horas';
    else if (v.hoursAs === 'comment') t += ` · ${v.hours} h como comentario (${label || 'la plataforma'} no tiene un campo de horas)`;
    else t += ` · ${v.hours} h en ${v.hoursField || 'el campo de horas'}`;
  }
  if (v.estimateFallback && typeof v.estimateFallback === 'object') {
    const porque = v.estimateFallback.reason === 'sin_credencial' ? 'sin permiso para el proyecto' : v.estimateFallback.reason === 'no_encontrado' ? 'el proyecto o el campo no se encontró' : v.estimateFallback.reason;
    // si el comentario tampoco salió, decir «como comentario» contradiría el aviso que lo cuenta
    t += v.estimateAs === 'comment'
      ? ` · estimación como comentario: ${porque} (${v.estimateFallback.detail})`
      : ` · estimación sin cargar: ${porque} (${v.estimateFallback.detail})`;
  } else if (v.estimateAs === 'field') t += ` · estimación en ${v.estimateField}`;
  else if (v.estimateAs === 'project') t += ` · estimación en el campo ${v.estimateField} del proyecto`;
  else if (v.estimateAs === 'comment') t += v.estimateUnchanged ? ' · estimación sin cambios (ya estaba comentada)' : ' · estimación como comentario';
  const faltan = (Array.isArray(v.unsupported) ? v.unsupported : []).map((u) => u && u.field).filter(Boolean).sort();
  if (faltan.length) t += ` · no soportado${en}: ${faltan.join(', ')}`;
  for (const w of Array.isArray(v.warnings) ? v.warnings : []) t += ` · ${w}`;
  // los avisos pueden traer el texto de un error de la plataforma: pasan por la misma limpieza que un «no»
  return limpiar(t);
}

/**
 * ¿El pedido que se abre va a un repo que entra sólo con el sí del dueño? El repo de mantenimiento sale del
 * team-repos.json del árbol del arnés que corre, nunca del repo del pedido; la marca `merge.owner_approval`, del repo de la
 * carpeta desde donde se abre (`repoDir`, o la carpeta actual), y vale sólo para un pedido a ese mismo repo.
 */
function pideElSiDelDueno(args, opts) {
  const OA = require('../owner-approval.js');
  const destino = repoOf(opts.repo);
  if (!destino) return false;
  const tr = teamRepos(opts);
  const dir = (args && typeof args.repoDir === 'string' && args.repoDir) || process.cwd();
  const marcado = OA.markedByRepo(dir);
  return OA.requiresOwnerYes({ target: destino, maintainers: tr.data && tr.data.maintainers, folder: marcado ? OA.folderRepo(dir) : null, marked: marcado });
}

/** Elige el conector de la operación y le pasa el pedido. Las del pedido de trabajo traen además su `summary`. */
async function run(operation, args = {}, opts = {}) {
  // una operación de fuente se elige por la fuente que viene en el pedido
  if (SOURCE_OPERATIONS.includes(operation) && args && !opts.source) opts = { ...opts, source: args.source };
  const c = choose(operation, opts);
  const env = opts.env || process.env;
  const manifest = c.ok ? INT.find(c.value.connector, { kind: 'platform', env }) : null;
  // un repo que llegó por su nombre y vive en un namespace: el conector recibe la identidad declarada, que trae lo que
  // el nombre no dice (su servidor)
  let para = opts;
  const pedido = c.ok && REPO_OPERATIONS.includes(operation) ? repoOf(opts.repo) : null;
  if (pedido && !pedido.platform) {
    const otro = repoParaConector(pedido, declaredFor(pedido, opts).all || []);
    if (otro) para = { ...opts, repo: otro };
  }
  // el repo que entra sólo con el sí del dueño (scripts/lib/owner-approval.js): el pedido se abre en borrador, sin
  // auto-completar, y espera ese sí. Un conector que no sabe abrir en borrador no abre: el pedido entraría solo.
  const delDueno = c.ok && operation === 'change-request.open' && pideElSiDelDueno(args, para);
  if (delDueno && !(manifest && manifest.capabilities && manifest.capabilities.draftChangeRequest === 'native')) {
    return no('rechazado', `este repo entra sólo con el sí del dueño y ${(manifest && manifest.label) || 'su plataforma'} no abre el pedido en borrador: no lo abrí, porque entraría solo. Se abre a mano en borrador y se le pasa el número a quien da el sí`);
  }
  if (c.ok && operation === 'change-request.open') args = { ...args, draft: delDueno };
  let r = c.ok ? await call(manifest, operation, args, para) : c;
  if (delDueno && r.ok) r = { ...r, value: { ...r.value, ownerApproval: true } };
  if (!operation.startsWith('work-item.')) return r;
  if (operation === 'work-item.read' && r.ok) r = { ...r, value: completarTarjeta(r.value) };
  // los avisos del conector pueden traer el texto de un error de la plataforma: pasan por la misma limpieza que un «no»
  let v = r.ok && r.value && Array.isArray(r.value.warnings) ? { ...r, value: { ...r.value, warnings: r.value.warnings.map(limpiar) } } : r;
  // el detalle de por qué la estimación no fue al proyecto también es texto de la plataforma
  if (v.ok && v.value && v.value.estimateFallback && typeof v.value.estimateFallback === 'object') {
    v = { ...v, value: { ...v.value, estimateFallback: { ...v.value.estimateFallback, detail: limpiar(v.value.estimateFallback.detail) } } };
  }
  return { ...v, summary: summary(operation, v, manifest && manifest.label) };
}

/**
 * La prueba de conformidad de un conector: cada operación que declara contesta dentro del contrato (con argumentos de
 * prueba; un «no» con su motivo también cumple). `{ problems: [texto] }`, vacío si cumple.
 */
async function conformance(name, opts = {}) {
  const env = opts.env || process.env;
  const c = connector(name, env);
  if (c.problem) return { problems: [c.problem] };
  const problems = [];
  // el pedido de prueba tiene forma, para que llegue al conector, y no espera nada
  const PRUEBA = {
    entrada: { pipeline: 'Proyecto/publicar', stages: ['Prod'], repo: 'acme/portal', environment: 'production' }, entorno: 'production',
    sourceBranch: 'prueba/conformidad', targetBranch: 'main', text: 'prueba de conformidad', deleteSourceBranch: true, waitMinutes: 0, pollSeconds: 0,
  };
  // la fuente de prueba es de la plataforma del propio conector, y el clon va a una carpeta que no existe: sin
  // credencial, el conector contesta sin_credencial antes de tocar nada
  const plataforma = Object.keys(TEAM_REPOS.CONNECTORS).find((p) => TEAM_REPOS.CONNECTORS[p] === name) || name;
  const FUENTE = { source: { platform: plataforma }, id: 'prueba/conformidad', dest: path.join(os.tmpdir(), `conformidad-${process.pid}-${Date.now()}`, 'clon'), depth: 1 };
  for (const op of c.manifest.operations) {
    // el comentario vivo llega al conector sólo con su marca: el de prueba la trae, con un pedido y una tarjeta de prueba
    const COMENTARIO = { key: 'prueba-conformidad', text: `${require('./contract.js').statusMarker('prueba-conformidad')}\nprueba de conformidad`, number: 1, id: 1 };
    const args = SOURCE_OPERATIONS.includes(op) ? { ...PRUEBA, ...FUENTE } : STATUS_OPERATIONS.includes(op) ? { ...PRUEBA, ...COMENTARIO } : PRUEBA;
    const r = await call(c.manifest, op, args, { ...opts, repo: opts.repo || { org: 'acme', repo: 'portal' } });
    const mal = shapeProblem(r);
    if (mal) problems.push(`${op}: ${mal}`);
    else if (!r.ok && /fuera del contrato|no exporta|no carga/.test(r.detail)) problems.push(`${op}: ${r.detail}`);
  }
  return { problems };
}

/**
 * Los comandos crudos que declaran los conectores de plataforma en `rawCommands`: `[{ name, words, changeRequest, draft? }]`,
 * con las palabras del comando (`['gh', 'pr', 'create']`), `changeRequest` si el conector lo declara además en
 * `changeRequestCommands` (crea o junta un pedido) y `draft` si declara en `draftOptions` las opciones que lo hacen
 * borrador (`{ options, abbreviations, argumentFiles }`). Después, aparte, los de `readyCommands`, que pasan un borrador
 * a listo: `{ name, words, changeRequest: false, ready: { when, unless, abbreviations, argumentFiles } }`. No son comandos que la capa reemplaza:
 * los lee el freno de guardar. Lanza si alguna integración no se puede leer: sin ella no se sabe qué comandos declara.
 */
function rawCommands(opts = {}) {
  const leidas = INT.listManifests({ env: opts.env || process.env });
  if (leidas.problems.length) {
    throw new Error(`no pude leer ${leidas.problems.map((p) => `${p.name} (${p.reasons.join('; ')})`).join(' · ')}`);
  }
  const palabras = (c) => c.trim().split(/\s+/);
  return leidas.manifests.filter((m) => m.kind === 'platform')
    .flatMap((m) => {
      const pedidos = new Set((m.changeRequestCommands || []).map((c) => palabras(c).join(' ')));
      const archivos = (x) => (typeof x.argumentFiles === 'string' ? x.argumentFiles : null);
      const borradores = new Map((m.draftOptions || []).map((d) => [palabras(d.command).join(' '), { options: d.options, abbreviations: d.abbreviations === true, argumentFiles: archivos(d) }]));
      const crudos = (m.rawCommands || []).map((c) => {
        const k = palabras(c).join(' ');
        return { name: m.name, words: palabras(c), changeRequest: pedidos.has(k), ...(borradores.has(k) ? { draft: borradores.get(k) } : {}) };
      });
      const listos = (m.readyCommands || []).map((r) => ({ name: m.name, words: palabras(r.command), changeRequest: false,
        ready: { when: r.when || null, unless: r.unless || null, abbreviations: r.abbreviations === true, argumentFiles: archivos(r) } }));
      return [...crudos, ...listos];
    });
}

/**
 * Las otras formas de crear o juntar un pedido que declaran los conectores de plataforma: la API (`changeRequestApi`:
 * el subcomando, las rutas y las mutaciones de graphql) y los cambios que prenden el auto-completar
 * (`changeRequestAutoComplete`). `[{ name, api, autoComplete }]`. Lanza si alguna integración no se puede leer.
 */
function changeRequestSpecs(opts = {}) {
  const leidas = INT.listManifests({ env: opts.env || process.env });
  if (leidas.problems.length) {
    throw new Error(`no pude leer ${leidas.problems.map((p) => `${p.name} (${p.reasons.join('; ')})`).join(' · ')}`);
  }
  return leidas.manifests.filter((m) => m.kind === 'platform')
    .map((m) => ({ name: m.name, api: m.changeRequestApi || null, autoComplete: m.changeRequestAutoComplete || [] }));
}

/**
 * Qué conector reconoce un comando crudo de su plataforma (el `gh pr create` de GitHub, el pedido de Azure DevOps): el nombre, o null si
 * ninguno lo declara en `rawCommands`. Mira el binario de cada tramo del comando (después de `env` y de las variables) y
 * sus palabras, salteando las opciones; un texto entre comillas no es un comando.
 * Lanza si alguna integración no se puede leer (sin ella no se sabe qué comandos declara, y «ninguno» sería adivinar) y
 * si lo reconoce más de un conector.
 */
function rawCommandOf(cmd, opts = {}) {
  if (typeof cmd !== 'string' || !cmd.trim()) return null;
  // marcar listo no es un comando crudo que la capa reemplaza: no cuenta acá
  const dichos = rawCommands(opts).filter((d) => !d.ready);
  const hallados = new Set();
  for (const seg of require('../command-tokens.js').segmentos(cmd)) {
    let i = 0;
    while (i < seg.length && seg[i].esBandera && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[i].texto) || seg[i].texto === 'env' || seg[i].texto === 'command')) i++;
    if (i >= seg.length || !seg[i].esBandera) continue;
    const binario = path.basename(seg[i].texto.replace(/\\/g, '/')).replace(/\.(exe|cmd)$/i, '');
    for (const d of dichos) {
      if (d.words[0] !== binario) continue;
      let j = i + 1;
      let ok = true;
      for (const w of d.words.slice(1)) {
        // las opciones antes de la palabra se saltean, con su valor si lo traen (`gh -R acme/x pr merge`)
        while (j < seg.length && seg[j].texto !== w && seg[j].texto.startsWith('-')) {
          j++;
          if (j < seg.length && seg[j].texto !== w && !seg[j].texto.startsWith('-')) j++;
        }
        if (j < seg.length && seg[j].esBandera && seg[j].texto === w) j++;
        else { ok = false; break; }
      }
      if (ok) hallados.add(d.name);
    }
  }
  // dos conectores que dicen el mismo comando no es «ninguno»: no se sabe cuál lo mira
  if (hallados.size > 1) throw new Error(`lo reconocen ${[...hallados].sort().join(' y ')}: no elijo a ciegas`);
  return hallados.size === 1 ? [...hallados][0] : null;
}

function main(argv) {
  // `raw-command <comando>`: qué conector reconoce ese comando crudo (lo usan los frenos de otra herramienta)
  if (argv[0] === 'raw-command') {
    if (!argv[1]) { process.stderr.write('uso: platform.js raw-command <comando>\n'); return Promise.resolve(2); }
    let name;
    try { name = rawCommandOf(argv[1]); } catch (e) { process.stderr.write(`${limpiar(e.message)}\n`); return Promise.resolve(2); }
    if (name) process.stdout.write(`${name}\n`);
    return Promise.resolve(name ? 0 : 1);
  }
  // `choose <operación>`: qué conector la atendería, sin pedirle nada (un paso que tiene un camino propio de una
  // plataforma lo pregunta antes de tomarlo)
  if (argv[0] === 'choose') {
    const op = argv.length > 2 && OPERATIONS.includes(`${argv[1]}.${argv[2]}`) ? `${argv[1]}.${argv[2]}` : argv[1];
    if (!OPERATIONS.includes(op)) { process.stderr.write(`uso: platform.js choose <operación>\noperaciones: ${OPERATIONS.join(', ')}\n`); return Promise.resolve(2); }
    const i = argv.indexOf('--repo');
    process.stdout.write(`${JSON.stringify(choose(op, { repo: i >= 0 ? argv[i + 1] : undefined }))}\n`);
    return Promise.resolve(0);
  }
  // `chosen`: las plataformas que la organización eligió para algo (el gancho de avisos las pregunta)
  if (argv[0] === 'chosen') {
    process.stdout.write(`${JSON.stringify(chosen())}\n`);
    return Promise.resolve(0);
  }
  // la operación en una palabra (`work-item.create`) o en dos (`work-item create`)
  const dos = argv.length > 1 && OPERATIONS.includes(`${argv[0]}.${argv[1]}`);
  const operation = dos ? `${argv[0]}.${argv[1]}` : argv[0];
  const rest = argv.slice(dos ? 2 : 1);
  const opt = (n) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
  if (!operation || !OPERATIONS.includes(operation)) {
    process.stderr.write(`uso: platform.js <operación> [--repo <org/repo|JSON>] [--args <JSON | @archivo.json>]\noperaciones: ${OPERATIONS.join(', ')}\n`);
    return Promise.resolve(2);
  }
  let args = {};
  if (opt('--args') !== undefined) {
    // `@archivo`: los argumentos en un archivo (un texto largo, como la descripción de una historia, no entra cómodo en la línea)
    const crudo = opt('--args');
    try { args = JSON.parse(crudo.startsWith('@') ? fs.readFileSync(crudo.slice(1), 'utf8') : crudo); } catch (e) { process.stderr.write(`--args no es JSON (${e.message})\n`); return Promise.resolve(2); }
  }
  if (operation === 'change-request.open') {
    // abrir un pedido es pedir que entre solo: quien lo llama lo dice en la línea, donde el freno lo lee
    if (!rest.includes('--auto-complete')) { process.stderr.write('change-request open pide --auto-complete: el pedido se abre para entrar solo cuando su control da verde\n'); return Promise.resolve(2); }
    for (const [flag, k] of [['--wait-minutes', 'waitMinutes'], ['--poll-seconds', 'pollSeconds']]) {
      if (opt(flag) === undefined) continue;
      const n = Number(opt(flag));
      if (!Number.isFinite(n) || n < 0) { process.stderr.write(`${flag} es un número mayor o igual que 0\n`); return Promise.resolve(2); }
      args = { ...args, [k]: n };
    }
  }
  // `--connector` sin su nombre no se toma por «sin nombrarlo», y con el signo igual vale lo mismo: ignorarlo leería de
  // otra herramienta sin decirlo
  const conIgual = rest.find((a) => a.startsWith('--connector='));
  const nombrado = conIgual ? conIgual.slice('--connector='.length) : (rest.includes('--connector') ? opt('--connector') || '' : undefined);
  return run(operation, args, { repo: opt('--repo'), connector: nombrado }).then((r) => {
    const texto = operation !== 'work-item.read' || rest.includes('--with-text');
    process.stdout.write(`${JSON.stringify(texto ? r : sinElTexto(r))}\n`);
    return 0;
  });
}

/**
 * Una tarjeta leída, para la terminal: el título en un renglón y sin su texto (`textoOmitido`). Los escribió alguien de
 * afuera, y lo que sale por acá entra en la conversación de un agente: el texto va sólo si alguien lo pide (`--with-text`).
 */
function sinElTexto(r) {
  if (!r.ok || !r.value || typeof r.value !== 'object') return r;
  const { descripcion, ...value } = r.value;
  void descripcion;
  return { ...r, value: { ...value, titulo: value.titulo === null ? null : enUnRenglon(value.titulo), textoOmitido: true } };
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });

module.exports = { teamTree: treeOf, choose, chosen, profileChoice, run, call, conformance, connector, identityFromRemote, identityOfRemoteUrl, identityByName, repoOf, nameOf, limpiar, summary, rawCommands, changeRequestSpecs, rawCommandOf, main, OPERATIONS, REASONS };
