#!/usr/bin/env node
/**
 * open-prs.js — los pull requests de la organización que llevan más de N días abiertos.
 *
 * Existe por el caso de un pull request creado CON auto-completar cuyo build falla porque `main` está
 * roto: el arreglo entra por otro lado y el PR queda esperando un verde que nunca va a
 * llegar. El freno de auto-completar no alcanza: el hueco es que
 * nadie se entera cuando un PR no puede entrar.
 *
 * Arma la línea que el vigilante pega al final del resumen diario (`daily-summary.js deliver --extra <archivo>`).
 * 🔴 Lo que va al aviso es SÓLO LA CANTIDAD: `--out` escribe «PR abiertos hace más de N días: K», o
 * «…: ? (no se pudo consultar)» sin el motivo. El aviso sale a un servicio de afuera; los repos, los títulos, los autores
 * y el motivo de `az` (que nombra la organización) quedan en stdout, el registro del pipeline. Nada más:
 *
 * 1. **No diagnostica el motivo.** Un PR con auto-completar entra en minutos; si sigue abierto a los
 *    N días, está trabado — por build rojo, conflictos, aprobación u olvido, da igual. El criterio es
 *    la antigüedad (días calendario UTC entre `creationDate` y `--today`, estrictamente mayor que N).
 * 2. **Sólo avisa.** No comenta, no cierra, no reintenta. Sólo lecturas.
 * 3. **Fuera:** borradores y ramas `vigilante/*` y `dependencias/*` (las colas del arnés ya tienen
 *    su rubro en el resumen).
 * 4. **El registro (stdout): tope de 10 líneas**, del más nuevo al más viejo; los más viejos se cortan con «(+N más)».
 * 5. 🔴 **No medido no es cero.** Si `az` sale ≠ 0 o contesta algo ilegible, la sección dice
 *    «PR abiertos: no se pudo consultar (<motivo>)», se escribe igual y el guion sale 1. Nunca
 *    «ninguno» ni silencio.
 * 6. **Paginado:** `$top=100` + `$skip` hasta una página incompleta (el endpoint corta en 101
 *    sin avisar). Tope de seguridad de 50 páginas, que se dice como falla.
 *
 * Habla con Azure sólo por `TYCON_ADO_CMD` (por defecto `az`), siempre con `--org` y `-o json`, sin
 * descartar stderr. Las suites usan `scripts/tests/lib/fake-az.sh`.
 * Con `--provider github` lee los pedidos de cada repo de `--repos` que declara `github: dueño/nombre` (y no está
 * `activo: false`) por la capa de plataforma (`change-request.list`), y los de las fuentes de la noche (`source`), cada
 * uno por la plataforma de su `source.platform` y con la credencial de HARNESS_SOURCE_CREDENTIALS (`deLasFuentes`). Cada
 * repo se mide por su cuenta: uno que no se pudo leer va a `proyectos_no_medidos` del archivo del sitio con su motivo,
 * los demás quedan medidos, y el guion sale 1; sin ninguno medido, la sección dice «no se pudo consultar».
 *
 * LO DE AFUERA (`--outside-from <team-repos.json> --outside-out <archivo>`): los pedidos y los issues abiertos de gente de
 * afuera del equipo en el repo `public` que declara ese archivo, si es de GitHub (scripts/lib/outside-contributions.js;
 * quién es de afuera lo decide la regla del freno de pedidos de afuera). Al registro, un renglón por cada uno; a
 * `--outside-out`, el renglón «De afuera: …» que el resumen diario pega como otra línea (`--extra`): número, cuenta y edad
 * de cada uno, que en un repo público ya ve cualquiera; el título no va. Sin red o sin saber quién es del equipo, «no
 * medido» y el guion sale 1. `--profile <carpeta>/team-profile.json`: el perfil del equipo con la lista de sus cuentas,
 * leído como el perfil del árbol de esa carpeta (la lista vale sólo de ahí); sin él, el del árbol de este guion.
 *
 * USO
 *   node scripts/nightly/open-prs/open-prs.js --today <YYYY-MM-DD> [--days 2] [--out <archivo>] [--json <archivo>] [--org <url>]
 *     [--provider azure|github] [--repos <repos.json>] [--outside-from <team-repos.json> --outside-out <archivo> [--profile <team-profile.json>]]
 *   --json: además, el archivo para el sitio de la organización (`.dashboard/open-prs/open-prs-<día>.json`):
 *   número, proyecto, repo, días, autor (identidad única) y enlace de cada PR abierto; sin título ni nombre para mostrar.
 *   (--org por defecto: `azure.org` de scripts/nightly/dependencies/repos.json)
 *
 * SALIDA: 0 la sección se armó · 1 no se pudo consultar (la sección lo dice) · 2 uso
 */
'use strict';

const fs = require('fs');
const path = require('path');
// `az` es un .cmd en Windows: se lanza por el ayudante común, que lo resuelve (portable-tools.js)
const { spawnTool } = require('../../../skills/tycon-pipeline/scripts/lib/portable-tools.js');

const DIA_MS = 86400000;
const POR_PAGINA = 100;
const MAX_PAGINAS = 50;
const MAX_LINEAS = 10;
const RAMAS_DEL_ARNES = /^refs\/heads\/(vigilante|dependencias)\//;
const REPOS_POR_DEFECTO = path.join(__dirname, '..', 'dependencies', 'repos.json');

const recortar = (t, n = 200) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n) || '(sin salida)';
/**
 * 🔴 Texto de afuera (nombre de proyecto, de repo, de autor) antes de imprimirlo. Azure interpreta `##vso[…]` y
 * `##[…]` en CUALQUIER línea de stdout del paso: un display name así fijaría variables o marcaría la corrida
 * (SEC-C5). Se rompe el `##` y se aplanan los saltos de línea.
 */
const limpio = (t, n) => recortar(String(t || '').replace(/#{2,}/g, '#'), n);
const esFecha = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

class NoSePudo extends Error {}

function consultarPagina({ cmd, org }, skip) {
  const r = spawnTool(cmd, ['devops', 'invoke', '--area', 'git', '--resource', 'pullRequests',
    '--query-parameters', 'searchCriteria.status=active', `$top=${POR_PAGINA}`, `$skip=${skip}`,
    '--api-version', '7.1', '--org', org, '-o', 'json'], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120000, env: process.env,
  });
  if (r.error) throw new NoSePudo(`${cmd} no se pudo ejecutar (${r.error.code || r.error.message})`);
  if (r.status !== 0) throw new NoSePudo(`az salió ${r.status}: ${recortar(r.stderr || r.stdout)}`);
  let j;
  try { j = JSON.parse(r.stdout); } catch { throw new NoSePudo(`la respuesta no es JSON: ${recortar(r.stdout, 120)}`); }
  if (!j || !Array.isArray(j.value)) throw new NoSePudo('la respuesta no trae la lista de pull requests (value)');
  return j.value;
}

function listarActivos(conexion) {
  const todos = [];
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const v = consultarPagina(conexion, pagina * POR_PAGINA);
    todos.push(...v);
    if (v.length < POR_PAGINA) return todos;
  }
  throw new NoSePudo(`más de ${MAX_PAGINAS * POR_PAGINA} pull requests activos: se cortó el paginado`);
}

/**
 * Lo que contesta la capa de plataforma para cada repo de una fuente de la noche que declara repos.json (la clave
 * `source`, en una entrada activa): `{ medidos: [{ id, value }], noMedidos: [{ proyecto, motivo }], descartadas, total }`.
 * La plataforma la decide `source.platform`; la credencial sale de HARNESS_SOURCE_CREDENTIALS (`{ <plataforma>: <token> }`,
 * enmascarada en la salida apenas se lee) y llega al conector en `args.credential`, con un entorno sin el secreto. Una
 * entrada sin la forma de repo de su conector (o de una plataforma sin conector) se descarta con su motivo; un repo sin
 * la credencial de su plataforma queda no medido sin llamar. Lo comparte assigned-items.js.
 */
async function deLasFuentes(decl, operacion, args, env = process.env) {
  const entradas = (decl && Array.isArray(decl.repos) ? decl.repos : []).filter((r) => r && r.activo !== false && r.source && typeof r.source === 'object');
  const out = { medidos: [], noMedidos: [], descartadas: [], total: 0 };
  if (!entradas.length) return out;
  const TR = require(path.join(__dirname, '..', '..', 'lib', 'team-repos.js'));
  const P = require(path.join(__dirname, '..', '..', 'lib', 'platform', 'platform.js'));
  const S = require(path.join(__dirname, '..', 'sources.js'));
  const creds = S.readCredentials(env.HARNESS_SOURCE_CREDENTIALS);
  const envConector = S.connectorEnv(env);
  const vistos = new Set();
  for (const r of entradas) {
    const quien = typeof r.producto === 'string' && r.producto.trim() ? r.producto.trim() : '(sin producto)';
    const problemas = TR.repoProblems(r.source, 'source', { platforms: TR.PLATFORMS });
    const c = problemas.length ? null : P.connector(TR.connectorOf(r.source.platform), env);
    if (problemas.length || c.problem) { out.descartadas.push(limpio(`${quien}: ${problemas.length ? problemas.map((x) => `${x.path}: ${x.message}`).join('; ') : c.problem}`, 240)); continue; }
    const id = S.idOf(r.source);
    // un repo declarado varias veces (una entrada por ecosistema) se lee una sola vez; sin servidor vale el de por
    // defecto de su conector, como en la noche (scripts/nightly/sources.js `hostKey`)
    const forma = TR.repoShape(r.source.platform);
    const servidor = String(r.source.host || (forma && forma.defaults && forma.defaults.host) || '').toLowerCase();
    const clave = `${r.source.platform}|${servidor}|${id.toLowerCase()}`;
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    out.total += 1;
    const credential = creds[r.source.platform];
    if (!credential) { out.noMedidos.push({ proyecto: id, motivo: limpio(`${id}: sin_credencial — falta la credencial de su fuente (${r.source.platform}) en HARNESS_SOURCE_CREDENTIALS`, 240) }); continue; }
    const l = await P.call(c.manifest, operacion, { ...args, credential }, { env: envConector, repo: r.source });
    if (!l.ok) out.noMedidos.push({ proyecto: id, motivo: limpio(`${id}: ${l.reason} — ${P.limpiar(l.detail || '')}`, 240) });
    // una respuesta que no es una lista no es «sin pedidos»: el repo queda no medido
    else if (!Array.isArray(l.value)) out.noMedidos.push({ proyecto: id, motivo: limpio(`${id}: respuesta_sin_forma — el conector no devolvió una lista`, 240) });
    // con el conector de su plataforma: lo asignado de la noche dice de qué plataforma es cada fila
    else out.medidos.push({ id, value: l.value, platform: TR.connectorOf(r.source.platform) });
  }
  return out;
}

/**
 * Los pedidos abiertos de los repos de GitHub de `repos.json` y de los repos de sus fuentes (`source`), por la capa, en
 * la forma de la lista de Azure que leen la sección y el sitio: `{ activos, noMedidos, total }`. Cada repo se mide por
 * su cuenta: uno que no se pudo leer va a `noMedidos` con su motivo y los demás siguen.
 */
async function listarGithub(reposJson) {
  let decl;
  try { decl = JSON.parse(fs.readFileSync(reposJson, 'utf8')); } catch (e) { throw new NoSePudo(`no pude leer ${path.basename(reposJson)} (${e.code || e.message})`); }
  const P = require(path.join(__dirname, '..', '..', 'lib', 'platform', 'platform.js'));
  const activos = [];
  const noMedidos = [];
  // un repo declarado varias veces (una entrada por ecosistema, dos carpetas del mismo repo) se lee una sola vez
  const deGithub = [...new Set((decl && Array.isArray(decl.repos) ? decl.repos : [])
    .filter((x) => x && typeof x.github === 'string' && x.activo !== false).map((x) => x.github.trim()))].sort();
  const fuentes = await deLasFuentes(decl, 'change-request.list', { checks: false });
  for (const d of fuentes.descartadas) console.log(`::warning::prs-abiertos: una entrada de fuente de repos.json no se lee — ${d}`);
  // sin repos que mirar no hay medición: «ninguno» diría que se miró y no había pedidos
  if (!deGithub.length && !fuentes.total) throw new NoSePudo(`${path.basename(reposJson)} no declara ningún repo de GitHub activo`);
  const c = deGithub.length ? P.connector('github', process.env) : null;
  // gh no necesita las credenciales de las fuentes: el entorno de estos pasos las trae, y se le pasa sin ellas
  const envGithub = require(path.join(__dirname, '..', 'sources.js')).connectorEnv(process.env);
  for (const nombre of deGithub) {
    const [org, repo] = nombre.split('/');
    const l = c.problem ? { ok: false, reason: 'sin_plataforma', detail: c.problem }
      : await P.call(c.manifest, 'change-request.list', { checks: false }, { env: envGithub, repo: { platform: 'github', org, repo } });
    if (!l.ok) { noMedidos.push({ proyecto: nombre, motivo: limpio(`${nombre}: ${l.reason} — ${l.detail}`, 240) }); continue; }
    for (const p of l.value) {
      activos.push({ pullRequestId: p.number, isDraft: p.draft, sourceRefName: `refs/heads/${p.sourceBranch}`, creationDate: p.createdAt,
        repository: { name: repo, project: { name: org } }, createdBy: { uniqueName: p.author, displayName: p.author },
        _enlace: `https://github.com/${org}/${repo}/pull/${p.number}` });
    }
  }
  // los de las fuentes: el grupo (con sus subgrupos) hace de proyecto y el último tramo de repo, y el enlace es el que
  // da el conector
  for (const { id, value } of fuentes.medidos) {
    const partes = id.split('/');
    for (const p of value) {
      activos.push({ pullRequestId: p.number, isDraft: p.draft, sourceRefName: `refs/heads/${p.sourceBranch}`, creationDate: p.createdAt,
        repository: { name: partes[partes.length - 1], project: { name: partes.slice(0, -1).join('/') } }, createdBy: { uniqueName: p.author, displayName: p.author },
        _enlace: typeof p.url === 'string' && /^https:\/\//.test(p.url) ? p.url : null });
    }
  }
  return { activos, noMedidos: [...noMedidos, ...fuentes.noMedidos], total: deGithub.length + fuentes.total };
}

function diasAbierto(pr, hoy) {
  const creado = Date.parse(`${String(pr.creationDate || '').slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(creado)) return null;
  return Math.round((Date.parse(`${hoy}T00:00:00Z`) - creado) / DIA_MS);
}

/** Pura: de la lista de Azure a las líneas de la sección. */
function seccion(prs, { hoy, dias }) {
  const trabados = prs
    .filter((p) => p && !p.isDraft && !RAMAS_DEL_ARNES.test(String(p.sourceRefName || '')))
    .map((p) => ({ p, d: diasAbierto(p, hoy) }));
  // 🔴 Un PR sin fecha legible no se descarta en silencio: no se puede medir su
  // antigüedad, así que se CUENTA aparte. No medido no es cero, tampoco por registro.
  const sinFecha = trabados.filter((x) => x.d === null).length;
  const medidos = trabados
    .filter((x) => x.d !== null && x.d > dias)
    .sort((a, b) => a.d - b.d || a.p.pullRequestId - b.p.pullRequestId);
  const titulo = `PR abiertos hace más de ${dias} días`;
  const pie = sinFecha ? [`(${sinFecha} PR sin fecha legible: no se pudo medir su antigüedad)`] : [];
  if (medidos.length === 0) return [`${titulo}: ninguno`, ...pie];
  const repo = (p) => {
    const r = p.repository || {};
    return `${limpio((r.project && r.project.name) || '?', 30)}/${limpio(r.name || '?', 30)}`;
  };
  const autor = (p) => limpio((p.createdBy && p.createdBy.displayName) || '?', 30);
  const lineas = medidos.slice(0, MAX_LINEAS).map(({ p, d }) => `#${Number(p.pullRequestId)} ${repo(p)} — ${autor(p)} — ${d} días`);
  if (medidos.length > MAX_LINEAS) lineas.push(`(+${medidos.length - MAX_LINEAS} más)`);
  return [`${titulo}: ${medidos.length}`, ...lineas, ...pie];
}

/**
 * La línea del aviso (`--out`), sólo la cantidad. `n === null` = no se pudo consultar («?», sin el motivo). Cuando
 * no se mide a propósito, el motivo es uno de un vocabulario cerrado (`NO_MEDIDO`), nunca un texto libre. Los PR sin
 * fecha legible se cuentan aparte, como en la sección: no medido no es cero, tampoco en el aviso.
 */
const NO_MEDIDO = Object.freeze({ apagado: 'Azure DevOps apagado' });
const cantidad = (dias, n) => (n === null ? `PR abiertos hace más de ${dias} días: ? (no se pudo consultar)`
  : n.noMedido ? `PR abiertos hace más de ${dias} días: ? (${NO_MEDIDO[n.noMedido]})`
    : `PR abiertos hace más de ${dias} días: ${n.viejos}${n.sinFecha ? ` (+${n.sinFecha} sin fecha legible)` : ''}${n.sinMedir ? ` (+${n.sinMedir} repo(s) sin medir)` : ''}`);
function contar(prs, { hoy, dias }) {
  const edades = prs.filter((p) => p && !p.isDraft && !RAMAS_DEL_ARNES.test(String(p.sourceRefName || ''))).map((p) => diasAbierto(p, hoy));
  return { viejos: edades.filter((d) => d !== null && d > dias).length, sinFecha: edades.filter((d) => d === null).length };
}

/**
 * Lo que deja la noche para el sitio de la organización (`--json <archivo>`). Lista blanca: por PR, número,
 * proyecto, repo, días abierto, la identidad única del autor (`createdBy.uniqueName`, en minúsculas) y el enlace —NUNCA el
 * título ni el nombre para mostrar—. Las mismas exclusiones que la sección (borradores y colas del arnés), sin el corte de
 * antigüedad: el sitio muestra a cada dev todos sus PR abiertos.
 */
function paraElSitio(prs, { hoy, org }) {
  const base = String(org || '').replace(/\/+$/, '');
  // el paginado sobre una lista viva puede traer el mismo PR en dos páginas: uno por repo y número (en GitHub cada repo
  // numera desde 1, así que el número solo taparía el pedido de otro repo)
  const vistos = new Set();
  const clave = (p) => { const r = p.repository || {}; return `${(r.project && r.project.name) || ''}/${r.name || ''}#${Number(p.pullRequestId)}`; };
  return prs
    .filter((p) => p && !p.isDraft && !RAMAS_DEL_ARNES.test(String(p.sourceRefName || '')) && Number.isInteger(Number(p.pullRequestId)))
    .filter((p) => { const k = clave(p); if (vistos.has(k)) return false; vistos.add(k); return true; })
    .map((p) => {
      const r = p.repository || {};
      const proyecto = (r.project && typeof r.project.name === 'string') ? r.project.name.slice(0, 120) : null;
      const repo = typeof r.name === 'string' ? r.name.slice(0, 120) : null;
      const numero = Number(p.pullRequestId);
      const unico = p.createdBy && typeof p.createdBy.uniqueName === 'string' ? p.createdBy.uniqueName.trim().toLowerCase().slice(0, 200) : null;
      return { numero, proyecto, repo, dias: diasAbierto(p, hoy), autor: unico,
        enlace: p._enlace || (base && proyecto && repo ? `${base}/${encodeURIComponent(proyecto)}/_git/${encodeURIComponent(repo)}/pullrequest/${numero}` : null) };
    })
    .sort((a, b) => a.numero - b.numero || `${a.proyecto}/${a.repo}`.localeCompare(`${b.proyecto}/${b.repo}`));
}

function parseArgs(argv) {
  const a = { hoy: null, dias: 2, out: null, json: null, provider: null, org: null, repos: REPOS_POR_DEFECTO, afuera: null, afueraOut: null, perfil: null, error: null, ayuda: false };
  const valor = (i) => (i < argv.length && !String(argv[i]).startsWith('--') ? argv[i] : (a.error = `falta el valor de ${argv[i - 1]}`, null));
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === '--today') a.hoy = valor(++i);
    else if (v === '--days') a.dias = valor(++i);
    else if (v === '--out') a.out = valor(++i);
    else if (v === '--json') a.json = valor(++i);
    else if (v === '--provider') a.provider = valor(++i);
    else if (v === '--org') a.org = valor(++i);
    else if (v === '--repos') a.repos = valor(++i);
    else if (v === '--outside-from') a.afuera = valor(++i);
    else if (v === '--outside-out') a.afueraOut = valor(++i);
    else if (v === '--profile') a.perfil = valor(++i);
    else if (v === '-h' || v === '--help') a.ayuda = true;
    else a.error = `opción desconocida: ${v}`;
  }
  return a;
}

/**
 * La organización sin `--org`: `ado.org` de la configuración del arnés (TYCON_ADO_ORG, ~/.tycon/config.json
 * o el perfil del equipo).
 * Sin organización, Azure DevOps está APAGADA en esta máquina: la sección lo dice y el guion sale 0 — nunca «ninguno»
 * sin haber mirado. Una configuración rota frena con archivo, clave y motivo (exit 2): un comando no adivina.
 */
function organizacionConfigurada() {
  const cfg = require(path.join(__dirname, '..', '..', 'lib', 'tycon-config.js'));
  const ado = cfg.integracionParaComando('ado');
  return { prendida: ado.prendida, apagada: ado.apagada, org: ado.prendida ? ado.config.valores.ado.org : null };
}

/**
 * Lo de afuera del repo público que declara `team-repos.json`: `{ medido, lineas, resumen }`. Un repo público que no es de
 * GitHub no tiene pedidos desde forks que mirar: «no aplica», que no es «ninguno».
 */
function deAfuera(archivo, arnes) {
  const OC = require(path.join(__dirname, '..', '..', 'lib', 'outside-contributions.js'));
  const TR = require(path.join(__dirname, '..', '..', 'lib', 'team-repos.js'));
  let r;
  try { r = TR.load(archivo); } catch (e) { r = { ok: false, problems: [{ message: e.message }] }; }
  let m;
  if (!r.ok) m = { ok: false, reason: `${path.basename(archivo)}: ${(r.problems[0] || {}).message || 'no se lee'}` };
  else if (!r.data.public || r.data.public.platform !== 'github') return { medido: true, lineas: ['De afuera: no aplica (el repo público no es de GitHub)'], resumen: 'De afuera: no aplica' };
  else m = OC.measure({ repo: `${r.data.public.org}/${r.data.public.repo}`, arnes, cwd: path.dirname(path.resolve(archivo)) });
  const lineas = OC.lines(m, { max: MAX_LINEAS });
  return { medido: m.ok, lineas: lineas.length ? lineas : ['De afuera: ninguno'], resumen: OC.summaryLine(m) };
}

async function main(argv) {
  const a = parseArgs(argv);
  const uso = () => console.error('uso: open-prs.js --today <YYYY-MM-DD> [--days 2] [--out <archivo>] [--org <url>] [--provider azure|github] [--repos <repos.json>] [--outside-from <team-repos.json> --outside-out <archivo> [--profile <team-profile.json>]]');
  if (a.ayuda) { uso(); return 0; }
  const dias = Number(a.dias);
  if (a.error || !esFecha(a.hoy) || !Number.isInteger(dias) || dias < 0) {
    console.error(a.error || (!esFecha(a.hoy) ? `--today tiene que ser una fecha YYYY-MM-DD, no «${a.hoy}»` : `--days tiene que ser un entero ≥ 0, no «${a.dias}»`));
    uso();
    return 2;
  }

  let lineas;
  let n = null;       // la cantidad que va al aviso; null = no se midió
  let codigo = 0;
  let sitio = null;   // el archivo para el sitio
  if (a.provider && !['azure', 'github'].includes(a.provider)) { console.error(`--provider tiene que ser azure o github, no «${a.provider}»`); uso(); return 2; }
  try {
    let org = a.org;
    if (a.provider === 'github') {
      const { activos, noMedidos, total } = await listarGithub(a.repos);
      // un repo que no se pudo leer no tapa a los demás: va en `proyectos_no_medidos` y el guion sale 1; sin ninguno
      // medido, la sección dice que no se pudo consultar
      const sinMedir = noMedidos.map((x) => `PR abiertos: sin medir — ${x.motivo}`);
      if (noMedidos.length && noMedidos.length === total) {
        const motivo = limpio(`no se pudo medir ningún repo: ${noMedidos[0].motivo}`, 180);
        lineas = [`PR abiertos: no se pudo consultar (${motivo})`, ...sinMedir];
        sitio = { estado: 'no_medido', motivo, prs: [], proyectos_no_medidos: noMedidos };
      } else {
        lineas = [...seccion(activos, { hoy: a.hoy, dias }), ...sinMedir];
        n = { ...contar(activos, { hoy: a.hoy, dias }), sinMedir: noMedidos.length };
        sitio = { estado: 'medido', motivo: null, prs: paraElSitio(activos, { hoy: a.hoy }), proyectos_no_medidos: noMedidos };
      }
      if (noMedidos.length) codigo = 1;
    }
    if (!lineas && !org) {
      const ado = organizacionConfigurada();
      if (!ado.prendida) { lineas = [`PR abiertos: ${ado.apagada}`]; sitio = { estado: 'no_medido', motivo: limpio(ado.apagada, 180), prs: [] }; n = { noMedido: 'apagado' }; }
      else org = ado.org;
    }
    if (!lineas) {
      const activos = listarActivos({ cmd: process.env.TYCON_ADO_CMD || 'az', org });
      lineas = seccion(activos, { hoy: a.hoy, dias });
      n = contar(activos, { hoy: a.hoy, dias });
      sitio = { estado: 'medido', motivo: null, prs: paraElSitio(activos, { hoy: a.hoy, org }) };
    }
  } catch (e) {
    if (e && e.name === 'ConfigError') { console.error(e.message); return 2; }
    const motivo = e instanceof NoSePudo ? e.message : `error inesperado: ${recortar(e.message)}`;
    lineas = [`PR abiertos: no se pudo consultar (${limpio(motivo, 180)})`];
    sitio = { estado: 'no_medido', motivo: limpio(motivo, 180), prs: [] };
    codigo = 1;
  }
  if (a.json) {
    try {
      fs.mkdirSync(path.dirname(path.resolve(a.json)), { recursive: true });
      const tmp = `${a.json}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, `${JSON.stringify({ v: 1, fecha: a.hoy, generado: new Date().toISOString(), ...sitio }, null, 1)}\n`);
      fs.renameSync(tmp, a.json);
    } catch (e) {
      console.error(`🔴 prs-abiertos: no se pudo escribir ${a.json}: ${e.message}`);
      codigo = 1;
    }
  }
  if ((a.afueraOut || a.perfil) && !a.afuera) { console.error('--outside-out y --profile van con --outside-from'); uso(); return 2; }
  if (a.perfil && path.basename(a.perfil) !== 'team-profile.json') { console.error(`--profile tiene que ser un team-profile.json, no «${a.perfil}»`); uso(); return 2; }
  const afuera = a.afuera ? deAfuera(a.afuera, a.perfil ? path.dirname(path.resolve(a.perfil)) : undefined) : null;
  if (afuera && !afuera.medido) codigo = 1;
  const texto = [...lineas, ...(afuera ? afuera.lineas : [])].join('\n');
  console.log(texto);
  if (afuera && a.afueraOut) {
    try { fs.writeFileSync(a.afueraOut, `${afuera.resumen}\n`); } catch (e) { console.error(`🔴 prs-abiertos: no se pudo escribir ${a.afueraOut}: ${e.message}`); codigo = 1; }
  }
  if (a.out) {
    try { fs.writeFileSync(a.out, `${cantidad(dias, n)}\n`); } catch (e) {
      console.error(`🔴 prs-abiertos: no se pudo escribir ${a.out}: ${e.message}`);
      return 1;
    }
  }
  if (codigo) console.error(`🔴 ${texto}`);
  return codigo;
}

if (require.main === module) {
  // Las opciones viejas en castellano siguen andando hasta el retiro
  require('../../lib/legacy-names.js').aliasArgv('scripts/nightly/open-prs/open-prs.js', { exitCode: 2 });
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
module.exports = { seccion, contar, cantidad, diasAbierto, parseArgs, paraElSitio, deLasFuentes };
