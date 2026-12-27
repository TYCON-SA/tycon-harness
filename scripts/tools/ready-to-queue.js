#!/usr/bin/env node
'use strict';
/**
 * scripts/tools/ready-to-queue.js — «¿listo para encolar?»: un sí o un no, con cada motivo del no.
 *
 * POR QUÉ EXISTE. Encolar un pedido «porque todo se ve verde» dejó entrar a main pedidos con CodeQL sin correr, con un
 * hallazgo de calidad nuevo o con main en deuda (caso 45 de la auditoría del 8/12). Antes de encolar, una sesión corre
 * esto y encola sólo con «sí». Lee el pedido por la capa de plataforma (la misma lista de pedidos que la lectura de fondo
 * del aviso de arranque, `change-request.list`) y la calidad de main de su repo (`quality-findings.list`), y decide con
 * `veredicto` de scripts/lib/ready-to-queue.js. Si la CI de la punta está en rojo, pregunta por qué (`ci.why`) para decir
 * si es por la constancia del dueño. Si a la punta le falta esa constancia lo mide con el guion de la CI
 * (`medirConstancia`), aunque la CI esté en verde: con la exigencia en pausa, su verde no lo dice. Pide el clon del repo en
 * esta máquina; sin él, no sabe, y eso es «no». En un pedido al repo del arnés, juzga además la capa del perfil del equipo
 * de esta máquina contra la punta del pedido (`perfilAca`): una punta que no la acepta no se instalaría con el perfil real
 * del equipo, y es «no»; sin poder medirlo, lo dice en un renglón aparte y no frena.
 *
 * Uso: node scripts/tools/ready-to-queue.js --repo <org>/<repo> --number <n> [--json]
 *   --repo   la clave del repo como la muestra pr-keeper.js status (uno de los repos del arnés de team-repos.json)
 *   --json   imprime `{ listo, motivos: [{ codigo, texto }], avisos? }` (con «no medido»: `{ listo: false, noMedido: <motivo> }`)
 * Sale 0 con «sí», 1 con «no», 2 con argumentos mal escritos y 3 si no pudo leer el pedido («no medido», nunca «sí»).
 */
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const RTQ = require(path.join(ROOT, 'scripts', 'lib', 'ready-to-queue.js'));
const claveDe = (repo) => [repo.org, repo.project, repo.repo].filter((v) => v != null && v !== '').join('/');
const limpio = (t, n) => String(t || '').replace(/#{2,}/g, '#').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, n);
// lo que se espera la lista de pedidos: la del aviso de arranque, sin apuro
const TOPE_MS = 90 * 1000;

function argumentos(argv) {
  const out = { json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--repo' || a === '--number') { if (i + 1 >= argv.length) return { error: `${a} va con un valor` }; out[a.slice(2)] = argv[++i]; }
    else return { error: `no conozco ${limpio(a, 40)}` };
  }
  if (!out.repo || !String(out.repo).includes('/')) return { error: '--repo va con la clave del repo (<org>/<repo>)' };
  const n = Number(out.number);
  if (!Number.isInteger(n) || n <= 0) return { error: '--number va con el número del pedido' };
  out.number = n;
  return out;
}

/** La constancia del dueño de la punta, medida con el clon de esta máquina. */
function medirAca(repo, p) {
  const { raizDeLosRepos } = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js'));
  return RTQ.medirConstancia(repo, p, { reposRoot: raizDeLosRepos() });
}

// Que la capa del perfil del equipo no valga con la punta del pedido frena el «sí» (lo decidió el dueño: una versión que
// ya estaba en main no se instalaba con el perfil real del equipo). Con false, sólo se dice. «No medido» sólo se dice
// siempre, también lo decidió el dueño: es la excepción a «no saber nunca es sí», porque la mayoría de las máquinas no
// tiene la capa del equipo y frenar ahí dejaría sin encolar todo pedido al arnés.
const PERFIL_FRENA = true;

/**
 * La capa del perfil del equipo de esta máquina contra la punta del pedido, en un pedido al repo del arnés: la punta se
 * extrae entera en una temporal (nunca la copia de trabajo, que puede tener cambios a medias) y la juzga la validación que
 * corre la actualización (team.js `checkLayerAgainstTree`). `{ estado: 'vale' | 'no-vale' | 'no-medido', motivo }`, o null
 * si el pedido no es al arnés. La validación carga código de la punta (sus lectores): la de un pedido de una copia ajena
 * del repo no se corre. No escribe nada fuera de la temporal, que borra.
 */
function perfilAca(repo, p, { home = os.homedir(), reposRoot, topeMs = 120000 } = {}) {
  const { spawnSync } = require('child_process');
  const fs = require('fs');
  // con tope: lo que no termina a tiempo es «no medido», nunca «vale»
  const hasta = Date.now() + topeMs;
  const queda = () => hasta - Date.now();
  let vencido = false;
  const no = (motivo) => ({ estado: 'no-medido', motivo: vencido ? `no hubo tiempo de medirla (tope de ${Math.round(topeMs / 1000)} s)` : motivo });
  const punta = String((p && p.sourceCommit) || '');
  const raiz = reposRoot !== undefined ? reposRoot : require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js')).raizDeLosRepos();
  const clon = path.join(raiz || '', String((repo && repo.repo) || ''));
  if (!raiz || !fs.existsSync(path.join(clon, '.git'))) return no(`esta máquina no tiene el clon de ${limpio(repo && repo.repo, 60)}`);
  // la única forma de llamar a git (clean-git-env.js): sin las variables de git de quien llama, que elegirían otro repo
  const { runGit } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));
  const git = (a, env) => {
    if (queda() <= 0) { vencido = true; return { ok: false, status: null, out: '', err: 'sin tiempo' }; }
    const r = runGit(clon, ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...a], { timeout: Math.min(60000, queda()), env });
    if (r.timedOut) vencido = true;
    return r;
  };
  // sólo el repo del arnés trae la validación de la capa: en otro repo no hay nada que medir ni que decir. Con la punta
  // en el clon se mira la punta; sin ella, la rama del clon. Un git que falla no es «otro repo»: es no medido
  const hayPunta = /^[0-9a-f]{40}$/i.test(punta) && git(['cat-file', '-e', `${punta}^{commit}`]).ok;
  // la punta y también la rama del clon y la principal del remoto que existan: el clon puede estar parado en una rama
  // vieja, y un pedido puede borrar la validación. «No es el arnés» sólo si se leyeron todas y ninguna la trae
  const refs = [...(hayPunta ? [punta] : []), ...['HEAD', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'].filter((ref) => {
    const r = git(['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
    return r.ok || r.status !== 1;
  })];
  const vistos = refs.map((ref) => git(['ls-tree', '--name-only', ref, '--', 'scripts/setup/harness/team.js']));
  const esArnes = vistos.some((v) => v.ok && v.out);
  if (!esArnes && vistos.length && vistos.every((v) => v.ok)) return null;
  if (!esArnes) return no(`no pude leer el clon (${limpio((vistos.find((v) => !v.ok) || { err: 'sin ramas' }).err, 120)})`);
  // sólo con el «no» de la plataforma: sin saber si viene de afuera, tampoco se corre
  if (!p || p.fromFork !== false) {
    return no(p && p.fromFork === true ? 'viene de una copia ajena del repo, y validar la capa correría su código'
      : 'la plataforma no dijo si viene de una copia ajena del repo, y validar la capa correría su código');
  }
  if (!hayPunta) return no('el clon de esta máquina no tiene la punta del pedido');
  // lo extraído tiene que ser lo del pedido y quedar dentro de la temporal: un enlace simbólico apunta afuera, y las
  // reglas de extracción del pedido (export-ignore, export-subst) cambian lo que `git archive` deja
  const lista = git(['ls-tree', '-r', '--full-tree', punta]);
  if (!lista.ok) return no(`no pude leer la punta del pedido (${limpio(lista.err, 120)})`);
  if (/^120000 /m.test(lista.out)) return no('la punta trae enlaces simbólicos, que la extracción dejaría apuntando fuera de la temporal');
  if (/^160000 /m.test(lista.out)) return no('la punta trae submódulos, que la extracción deja vacíos');
  const reglas = git(['grep', '-l', '-E', 'export-(ignore|subst)', punta, '--', ':(glob)**/.gitattributes']);
  if (reglas.status === 0) return no('la punta trae reglas de extracción (export-ignore o export-subst): lo extraído no sería el pedido');
  if (reglas.status !== 1) return no(`no pude leer la punta del pedido (${limpio(reglas.err, 120)})`);
  // las reglas del clon también las obedece la extracción (las de la máquina se anulan al extraer)
  const delClon = git(['rev-parse', '--git-path', 'info/attributes']);
  if (!delClon.ok) return no(`no pude leer el clon (${limpio(delClon.err, 120)})`);
  let reglasDelClon = '';
  try { reglasDelClon = fs.readFileSync(path.resolve(clon, delClon.out), 'utf8'); } catch (e) { if (!e || e.code !== 'ENOENT') return no(`no pude leer el clon (${e && e.code})`); }
  if (/export-(ignore|subst)/.test(reglasDelClon)) return no('el clon de esta máquina trae reglas de extracción (export-ignore o export-subst): lo extraído no sería el pedido');
  const S = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'state.js'));
  const st = S.read(home);
  if (st.status !== 'ok' || !st.state || !S.isRelease(st.state) || !st.state.tree) return no('esta máquina no tiene el arnés instalado como versión bajada, y sin eso no tiene la capa del equipo');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rtq-perfil-'));
  try {
    const tar = path.join(tmp, 'punta.tar');
    const arbol = path.join(tmp, 'arbol');
    fs.mkdirSync(arbol);
    const vacio = path.join(tmp, 'sin-reglas');
    fs.writeFileSync(vacio, '');
    // sin las reglas de la máquina: las del usuario (core.attributesFile) ni las del sistema (GIT_ATTR_NOSYSTEM)
    const { sinGitDelPadre } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));
    const a = git(['-c', `core.attributesFile=${vacio}`, '-c', 'core.autocrlf=false', 'archive', '--format=tar', '-o', tar, punta], sinGitDelPadre({ GIT_ATTR_NOSYSTEM: '1' }));
    if (!a.ok) return no(`no pude extraer la punta del pedido (${limpio(a.err, 120)})`);
    if (queda() <= 0) { vencido = true; return no('sin tiempo'); }
    // con nombres sueltos desde la temporal: el tar de Git en Windows lee el `C:` de una ruta como el nombre de otra máquina
    const x = spawnSync('tar', ['-xf', path.basename(tar), '-C', path.basename(arbol)], { cwd: tmp, encoding: 'utf8', timeout: queda(), windowsHide: true });
    if (x.error && x.error.code === 'ETIMEDOUT') vencido = true;
    if (x.status !== 0) return no(`no pude extraer la punta del pedido (${limpio(x.stderr || (x.error && x.error.message), 120)})`);
    // lo extraído tiene que ser la punta entera: tantos archivos como los de la punta
    const cuenta = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? cuenta(path.join(d, e.name)) : 1), 0);
    const esperados = lista.out.split('\n').filter((l) => /^\d+ blob /.test(l)).length;
    if (cuenta(arbol) !== esperados) return no(`lo extraído no es la punta entera (${cuenta(arbol)} archivos de ${esperados})`);
    return require(path.join(ROOT, 'scripts', 'setup', 'harness', 'team.js')).checkLayerAgainstTree(st.state.tree, arbol, { home, env: process.env });
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* la temporal la limpia el sistema */ }
  }
}

/**
 * El veredicto de un pedido: `{ code, listo, motivos, avisos }` o `{ code: 3, noMedido }`. `run(op, args, repo)` es la
 * capa de plataforma (en las pruebas, respuestas armadas), `repos` los repos del arnés declarados, `medir(repo, pedido)`
 * quien contesta por la constancia del dueño y `perfil(repo, pedido)` quien juzga la capa del perfil contra la punta.
 */
async function decidir({ repo: pedida, number, repos, run, medir = medirAca, perfil = perfilAca }) {
  const baja = String(pedida).toLowerCase();
  let elegidos = repos.filter((r) => claveDe(r).toLowerCase() === baja);
  if (!elegidos.length) elegidos = repos.filter((r) => `${r.org}/${r.repo}`.toLowerCase() === baja);
  if (elegidos.length !== 1) return { code: 3, noMedido: elegidos.length ? `${limpio(pedida, 120)} nombra más de un repo del arnés` : `${limpio(pedida, 120)} no es uno de los repos del arnés que declara team-repos.json` };
  const repo = elegidos[0];
  const nombre = limpio(repo.repo, 60);
  let lista;
  try { lista = await run('change-request.list', { deadlineMs: Date.now() + TOPE_MS, checks: false, queue: true }, repo); } catch (e) { lista = { ok: false, detail: e.message }; }
  if (!lista || !lista.ok || !Array.isArray(lista.value)) return { code: 3, noMedido: `no pude leer los pedidos de ${nombre} (${limpio((lista && (lista.detail || lista.reason)) || 'sin respuesta', 160)})` };
  const p = lista.value.find((x) => x && Number(x.number) === number);
  if (!p) return { code: 3, noMedido: `el pedido ${number} no está entre los abiertos de ${nombre}` };
  if (p.codeScanning && p.codeScanning.sinTiempo) return { code: 3, noMedido: 'la lectura del análisis de seguridad se cortó por tiempo: volvé a preguntar' };
  let calidad;
  try { calidad = await run('quality-findings.list', {}, repo); } catch (e) { calidad = { ok: false, detail: e.message }; }
  let constancia;
  try { constancia = medir(repo, p); } catch (e) { constancia = { estado: 'no-se-pudo', punta: p.sourceCommit, motivo: e.message }; }
  const v = RTQ.veredicto({ ...p, constancia }, { calidad: calidad || null, nombre });
  const ci = v.motivos.find((x) => x.codigo === 'ci');
  if (ci && ['FAILURE', 'ERROR'].includes(String(p.ciState || '').toUpperCase()) && /^[0-9a-f]{40}$/i.test(String(p.sourceCommit || ''))) {
    let por;
    try { por = await run('ci.why', { commit: p.sourceCommit }, repo); } catch { por = null; }
    if (por && por.ok && por.value && por.value.kind === 'constancia') ci.texto = 'sus comprobaciones están en rojo porque falta la constancia del dueño en la punta: pedí la firma';
    else if (por && por.ok && por.value && por.value.text) ci.texto = `sus comprobaciones están en rojo: ${limpio(por.value.text, 200)}`;
  }
  // la capa del perfil del equipo contra la punta: «no vale» frena (PERFIL_FRENA); lo demás se dice en un renglón
  let pf;
  try { pf = perfil(repo, p); } catch (e) { pf = { estado: 'no-medido', motivo: e.message }; }
  const avisos = [];
  if (pf) {
    const linea = pf.estado === 'vale' ? 'perfil del equipo: vale con su punta'
      : `perfil del equipo: ${pf.estado === 'no-vale' ? 'no vale con su punta' : 'no medido'}: ${limpio(pf.motivo, 400)}`;
    if (pf.estado === 'no-vale' && PERFIL_FRENA) v.motivos.push({ codigo: 'perfil', texto: linea });
    else avisos.push(linea);
  }
  const listo = v.motivos.length === 0;
  // sin poder leer la calidad de main el veredicto es «no medido» (sale 3), aunque diga sus motivos: nunca «sí»
  const sinCalidad = !(calidad && (calidad.ok || calidad.reason === 'no_soportado'));
  return { code: listo ? 0 : sinCalidad ? 3 : 1, listo, motivos: v.motivos, avisos };
}

function texto(r, number) {
  if (r.noMedido) return `¿listo para encolar el pedido ${number}? no medido: ${r.noMedido}. No medido no es «sí».`;
  const avisos = (r.avisos || []).map((a) => `  (${a})`);
  if (r.listo) return [`¿listo para encolar el pedido ${number}? sí.`, ...avisos].join('\n');
  return [`¿listo para encolar el pedido ${number}? no:`, ...r.motivos.map((m) => `  · ${m.texto} [${m.codigo}]`), ...avisos].join('\n');
}

async function main(argv, { run, repos, medir, perfil } = {}) {
  const a = argumentos(argv);
  if (a.error) return { code: 2, out: `ready-to-queue: ${a.error}. Uso: --repo <org>/<repo> --number <n> [--json]` };
  let declarados = repos;
  let correr = run;
  if (!declarados || !correr) {
    let tree;
    try {
      const platform = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
      tree = platform.teamTree({ env: process.env });
      correr = correr || ((op, args, repo) => platform.run(op, args, { env: process.env, repo, tree }));
      const d = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js')).reposDelArnes(tree);
      if (d.problema) throw new Error(d.problema);
      declarados = declarados || d.repos;
    } catch (e) {
      const r = { code: 3, noMedido: `no pude leer qué repos tiene el arnés (${limpio(e.message, 160)})` };
      return { code: 3, out: a.json ? JSON.stringify({ listo: false, noMedido: r.noMedido }) : texto(r, a.number) };
    }
  }
  // con una plataforma armada (las pruebas) la capa de esta máquina no se mide, salvo que se pase quien la juzga
  const conPerfil = perfil ? { perfil } : run ? { perfil: () => null } : {};
  const r = await decidir({ repo: a.repo, number: a.number, repos: declarados, run: correr, ...(medir ? { medir } : {}), ...conPerfil });
  const avisos = r.avisos && r.avisos.length ? { avisos: r.avisos } : {};
  const out = a.json ? JSON.stringify(r.noMedido ? { listo: false, noMedido: r.noMedido } : { listo: r.listo, motivos: r.motivos, ...avisos }) : texto(r, a.number);
  return { code: r.code, out };
}

if (require.main === module) {
  main(process.argv.slice(2)).then((r) => { console.log(r.out); process.exit(r.code); }, (e) => { console.log(`¿listo para encolar? no medido: ${limpio(e.message, 200)}`); process.exit(3); });
}

module.exports = { main, decidir, argumentos, perfilAca };
