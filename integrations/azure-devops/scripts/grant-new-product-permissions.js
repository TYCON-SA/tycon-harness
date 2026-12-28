#!/usr/bin/env node
'use strict';
/**
 * Deja a un proyecto de Azure DevOps recién creado con TODOS los permisos que sus pipelines
 * necesitan para funcionar. Son seis.
 *
 * 🔴 POR QUÉ EXISTE (alta de un producto nuevo).
 *
 * Un producto nuevo no arranca hasta tener las seis cosas de abajo. Ninguna da un error que se
 * entienda, y las seis se ven igual: "el pipeline falla y no sé por qué".
 *
 *   1. LECTURA sobre el repo del arnés — de donde bajan los guiones de notas de versión, humo,
 *      despliegue y el portón de controles.
 *   2. PERTENENCIA al grupo `Readers` del proyecto del arnés. Sin esto, para esa identidad el
 *      proyecto entero NO EXISTE y el permiso 1 no tiene dónde aplicarse. Con el 1 solo, el
 *      pipeline falla con `TF401019: ... does not exist or you do not have permissions`, que se
 *      lee como "el repo no existe" y es "no podés ver el proyecto".
 *   3. CONTRIBUIR sobre los repos PROPIOS del producto: la corrida de `main` sube la versión con
 *      un commit y lo pushea. Sin esto falla con `TF401027: You need the Git 'GenericContribute'
 *      permission`, y falla al final, después de haber compilado y probado todo.
 *   4. SALTEAR LAS POLÍTICAS DE RAMA en esos mismos repos: ese commit de versión va DIRECTO a
 *      `main`, que tiene validación por build. Sin esto el push se rechaza igual, con otro error.
 *
 *   5. LECTURA sobre el repo del PERFIL DEL EQUIPO, si el perfil está en Azure DevOps: los pipelines del
 *      paquete de productos bajan de ahí sus guiones (checkout «perfil»). Sin esto, TF401019.
 *   6. VER EL PROYECTO del perfil («View project-level information»): con el 5 solo, el proyecto no existe
 *      para esa identidad, como en el 2. Se da sólo este permiso del proyecto, no Readers: Readers deja leer
 *      todos los repos del proyecto, y el del perfil puede compartirlo con repos privados.
 *
 * Los permisos 3 y 4 son un solo número (4 + 128 = 132), que es exactamente lo que tienen los
 * productos que ya funcionan.
 *
 * 🔴 LOS PERMISOS 1 Y 2 APLICAN SÓLO SI EL ARNÉS ESTÁ EN AZURE DEVOPS. Los pipelines de las plantillas
 * clonan el arnés de su repo público, sin credencial: una organización sin el proyecto o sin el repo
 * del arnés (404) no los necesita, y el guion los da por «no aplica». Con `--harness` o `--repo`
 * dados a mano, lo que no se encuentra frena: se pidió mirar ese repo.
 *
 * 🔴 NO CABLEA NINGÚN IDENTIFICADOR. El de la colección sale de una identidad de compilación que ya
 * existe (un miembro de Readers del arnés o, sin el arnés en Azure, la del propio proyecto en sus permisos
 * de Git; si no está ahí, un miembro del grupo «Project Collection Build Service Accounts»); los de
 * proyectos, repos y del espacio de permisos «Project» salen de sus nombres. Un guion con identificadores
 * pegados sirve en una organización y miente en la siguiente. El `instanceId` de `connectionData` NO es
 * ese identificador: escribir con él da TF14045 («la identidad no existe»).
 *
 * 🔴 LA MISMA IDENTIDAD SE NOMBRA DE DOS MANERAS y cada API acepta sólo la suya. Pasarle a los
 * permisos el nombre del grafo devuelve HTTP 500 sin decir por qué:
 *     grafo (grupos):    svc.base64("<colección>:Build:<proyecto>")   sin el relleno '='
 *     permisos (listas): "Microsoft.TeamFoundation.ServiceIdentity;<colección>:Build:<proyecto>"
 *
 * 🔴 LA CONFIRMACIÓN NO ES INMEDIATA. Azure tarda unos segundos en reflejar un permiso recién
 * puesto: releer al toque dice que no está aunque esté. Por eso la verificación reintenta.
 *
 * 🔴 Es idempotente y NUNCA quita permisos: si algo ya está, lo dice y no lo toca.
 *
 * Uso:
 *   node grant-new-product-permissions.js --project "<nombre o id>" [--verify] [--json]
 *
 *   --verify           sólo mira y reporta; NO escribe nada. Empezá siempre por acá.
 *   --write-access a,b repos que reciben contribuir + saltear políticas: los que PUBLICAN VERSIÓN
 *                      (backend y formularios). Si no se pasa, esos dos permisos NO se tocan y el
 *                      guion lo dice: el repo de historias no los necesita —su pipeline sólo
 *                      revisa, no pushea— y repartirlos a todos es dar permiso de saltear las
 *                      políticas de rama donde no hace falta.
 *   --harness <nombre> proyecto del arnés en Azure DevOps (default: el que declara team-repos.json del perfil,
 *                      `maintainers` o `public` si son de Azure; sin uno, o si no existe, los permisos 1 y 2 no aplican)
 *   --repo <nombre>    repo del arnés (default: el declarado, o igual que el proyecto)
 *   --org <url>        default: `ado.org` de la configuración del arnés (TYCON_ADO_ORG, ~/.tycon/config.json o
 *                      el perfil del equipo): sin ninguna, Azure DevOps está apagado en esta máquina y sale 2
 *
 * Necesita un PAT en AZURE_DEVOPS_EXT_PAT (o AZURE_DEVOPS_PAT) con permiso para administrar
 * identidades y permisos. Si no alcanza, cada error trae el camino por interfaz.
 *
 * Salida: 0 todo en su lugar · 1 falta algo y no se pudo poner · 2 no se pudo medir (o llegó una opción que no
 * conoce).
 */

try { require('../../../scripts/lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const NS_REPOS_GIT = '2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87'; // espacio de nombres "Git Repositories"
const LECTURA = 2;                 // GenericRead
const CONTRIBUIR = 4;              // GenericContribute
const SALTEAR_POLITICAS = 128;     // PolicyExempt — para el commit de versión que va directo a main
const ESCRITURA = CONTRIBUIR | SALTEAR_POLITICAS; // 132, lo mismo que tienen los productos que andan

// El arnés, tres carpetas arriba (integrations/azure-devops/scripts/): de ahí salen el freno de la plataforma, la
// configuración. Este guion vive en el conector y no viaja en el artefacto arnes-ci, así que el arnés entero siempre
// está: lo que falta se dice, no se saltea.
const ARNES = require('path').resolve(__dirname, '..', '..', '..');
const desdeElArnes = (...p) => require('path').join(ARNES, 'scripts', ...p);
const args = process.argv.slice(2);
// Una opción que este guion no conoce frena antes de todo: tomada por ausente, una mal escrita de --verify dejaría dar
// los permisos en vez de sólo mirar
const OPCIONES = new Set(['--project', '--write-access', '--harness', '--repo', '--org', '--verify', '--json']);
for (const a of args) {
  if (a.startsWith('--') && !OPCIONES.has(a)) { console.error(`✗ opción desconocida: ${a}`); process.exit(2); }
}
const flag = (n, d = null) => {
  const i = args.indexOf(n);
  return i === -1 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true);
};
// La cola de la organización en otra plataforma (azure-only.js): no hay permisos de Azure DevOps que dar. Frena con
// no_soportado (sale 2); sale 0 sólo si quien llama lo pide con TYCON_ALLOW_UNSUPPORTED=1. Sin el freno no se sabe si la
// organización es de Azure DevOps: no_medido, y frena.
(() => {
  let r = null;
  try { r = require(desdeElArnes('ci', 'azure-only.js')).check('grant-new-product-permissions.js'); } catch (e) {
    console.error(`no_medido: grant-new-product-permissions.js: no pude cargar scripts/ci/azure-only.js del arnés para saber la plataforma de la organización (${(e && (e.code || e.message)) || e})`);
    process.exit(2);
  }
  if (!r) return;
  if (r.code === 3) { console.log(r.line); process.exit(0); }
  console.error(r.line);
  process.exit(2);
})();
// La organización: `--org`, o `ado.org` de la configuración del arnés, como open-prs.js. Una organización
// escrita acá sirve en un equipo y miente en el siguiente: la misma regla que los identificadores de arriba.
const ORG = (() => {
  const dada = flag('--org');
  if (dada && dada !== true) return String(dada).replace(/\/+$/, '');
  let ado;
  try {
    ado = require(desdeElArnes('lib', 'tycon-config.js')).integracionParaComando('ado');
  } catch (e) {
    console.error(`✗ la configuración del arnés no se deja leer: ${e.message}`);
    process.exit(2);
  }
  if (!ado.prendida) {
    console.error(`✗ ${ado.apagada} — o pasá la organización con --org <url>`);
    process.exit(2);
  }
  return String(ado.config.valores.ado.org).replace(/\/+$/, '');
})();
// El arnés de la organización en Azure DevOps, del que los pipelines de un producto bajan guiones: el público que declara
// su perfil en team-repos.json, si es de Azure; si no, la copia del arnés en Azure que declara en `harness_copies`, sin
// contar las de mantenimiento, operaciones y perfil (repos privados que un pipeline de producto no lee). El núcleo no
// supone el de ninguna: sin uno declarado ni --harness, los permisos 1 y 2 no aplican. `{ proyecto, repo }`, o
// `{ motivo }` cuando no hay ninguno.
// team-repos.json del perfil, leído una vez: `{ data }` o `{ motivo }`.
let teamReposLeido = null;
function teamRepos() {
  if (teamReposLeido) return teamReposLeido;
  const archivo = require('path').join(ARNES, 'team-repos.json');
  if (!require('fs').existsSync(archivo)) return (teamReposLeido = { motivo: `no encontré team-repos.json en ${ARNES}` });
  try {
    const r = require(desdeElArnes('lib', 'team-repos.js')).load(archivo);
    teamReposLeido = r && r.ok ? { data: r.data } : { motivo: 'team-repos.json no se pudo leer' };
  } catch (e) { teamReposLeido = { motivo: `team-repos.json no se pudo leer (${(e && e.message) || e})` }; }
  return teamReposLeido;
}
function arnesDeLaOrganizacion() {
  const t = teamRepos();
  if (t.motivo) return { motivo: t.motivo };
  const d = t.data;
  const enAzure = (x) => x && typeof x === 'object' && x.platform === 'azure' && x.project && x.repo;
  const mismo = (a, b) => enAzure(a) && enAzure(b) && a.org === b.org && a.project === b.project && a.repo === b.repo;
  const privados = [d.maintainers, d.operations, d.profile];
  const copia = (Array.isArray(d.harness_copies) ? d.harness_copies : []).find((c) => enAzure(c) && !privados.some((p) => mismo(c, p)));
  const elegido = enAzure(d.public) ? d.public : copia;
  return elegido ? { proyecto: elegido.project, repo: elegido.repo } : { motivo: 'el perfil no declara un repo del arnés en Azure DevOps (team-repos.json)' };
}
// El perfil del equipo, si está en Azure DevOps: `{ proyecto, repo, org }`, o `{ motivo }` de por qué lo del perfil no aplica.
function perfilDeLaOrganizacion() {
  const t = teamRepos();
  if (t.motivo) return { motivo: t.motivo };
  const p = t.data && t.data.profile;
  if (!p || typeof p !== 'object' || p.platform !== 'azure' || !p.project || !p.repo) {
    return { motivo: 'el perfil del equipo no está en Azure DevOps (team-repos.json)' };
  }
  return { proyecto: p.project, repo: p.repo, org: p.org };
}
const ARNES_BUSCADO = typeof flag('--harness') === 'string' ? null : arnesDeLaOrganizacion();
const ARNES_DECLARADO = ARNES_BUSCADO && ARNES_BUSCADO.proyecto ? ARNES_BUSCADO : null;
const ARNES_PROYECTO = typeof flag('--harness') === 'string' ? flag('--harness') : (ARNES_DECLARADO ? ARNES_DECLARADO.proyecto : null);
const ARNES_REPO = typeof flag('--repo') === 'string' ? flag('--repo') : (ARNES_DECLARADO && !flag('--harness') ? ARNES_DECLARADO.repo : ARNES_PROYECTO);
if (typeof flag('--repo') === 'string' && !ARNES_PROYECTO) {
  console.error(`--repo necesita --harness <proyecto> o un arnés declarado en el perfil (${ARNES_BUSCADO && ARNES_BUSCADO.motivo}).`);
  process.exit(2);
}
// el arnés nombrado a mano: si no está, frena; el de por defecto que no está deja los permisos 1 y 2 sin aplicar
const ARNES_PEDIDO = typeof flag('--harness') === 'string' || typeof flag('--repo') === 'string';
const PROYECTO = flag('--project');
const ESCRITURA_EN = flag('--write-access');
const SOLO_VERIFICAR = args.includes('--verify');
const JSON_OUT = args.includes('--json');

const PAT = process.env.AZURE_DEVOPS_EXT_PAT || process.env.AZURE_DEVOPS_PAT || '';
const ORG_NOMBRE = ORG.split('/').filter(Boolean).pop();
const VSSPS = `https://vssps.dev.azure.com/${ORG_NOMBRE}`;

const salida = { proyecto: PROYECTO, lectura_arnes: null, miembro_readers: null, lectura_perfil: null, ver_proyecto_perfil: null, escritura_propia: {}, acciones: [], notas: [] };

function morir(codigo, mensaje) {
  if (JSON_OUT) { salida.error = mensaje; console.log(JSON.stringify(salida, null, 1)); }
  else console.error(`✗ ${mensaje}`);
  process.exit(codigo);
}

async function api(url, { metodo = 'GET', cuerpo = null } = {}) {
  const r = await fetch(url, {
    method: metodo,
    headers: {
      Authorization: 'Basic ' + Buffer.from(':' + PAT).toString('base64'),
      'Content-Type': 'application/json',
    },
    body: cuerpo === null ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch { /* no era JSON */ }
  const continuacion = (r.headers && typeof r.headers.get === 'function' && r.headers.get('x-ms-continuationtoken')) || null;
  return { ok: r.ok, estado: r.status, datos, texto, continuacion };
}

// Todos los grupos de la organización: la API del grafo los da por páginas (`x-ms-continuationtoken`).
async function todosLosGrupos() {
  const value = [];
  let token = null;
  for (let pagina = 0; pagina < 200; pagina++) {
    const r = await api(`${VSSPS}/_apis/graph/groups?api-version=7.1-preview.1${token ? `&continuationToken=${encodeURIComponent(token)}` : ''}`);
    if (!r.ok) return r;
    value.push(...((r.datos && r.datos.value) || []));
    if (!r.continuacion || r.continuacion === token) break;
    token = r.continuacion;
  }
  return { ok: true, estado: 200, datos: { value } };
}

const motivo = (r) => (r.datos && r.datos.message) || String(r.texto || '').slice(0, 200);
const descriptorDeGrafo = (col, proy) =>
  'svc.' + Buffer.from(`${col}:Build:${proy}`).toString('base64').replace(/=+$/, '');
const descriptorDePermisos = (col, proy) =>
  `Microsoft.TeamFoundation.ServiceIdentity;${col}:Build:${proy}`;
const decodificar = (d) => {
  const b = d.split('.', 2)[1] || '';
  return Buffer.from(b + '='.repeat((4 - (b.length % 4)) % 4), 'base64').toString();
};
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Lee los permisos de un token (de un repo, por defecto) y devuelve los bits que tiene la identidad de compilación del proyecto.
async function bitsDe(token, proyectoId, ns = NS_REPOS_GIT) {
  const acl = await api(`${ORG}/_apis/accesscontrollists/${ns}?token=${encodeURIComponent(token)}&api-version=7.1`);
  if (!acl.ok) return null;
  const aces = ((acl.datos.value || [])[0] || {}).acesDictionary || {};
  const e = Object.entries(aces).find(([d]) => d.includes(`:Build:${proyectoId}`));
  return e ? (e[1].allow || 0) : 0;
}

// Azure tarda unos segundos en reflejar lo recién escrito: releer al toque miente.
async function bitsConReintento(token, proyectoId, esperados, ns = NS_REPOS_GIT) {
  for (const espera of [0, 1500, 3000, 5000]) {
    if (espera) await esperar(espera);
    const bits = await bitsDe(token, proyectoId, ns);
    if (bits !== null && (bits & esperados) === esperados) return bits;
  }
  return await bitsDe(token, proyectoId, ns);
}

(async () => {
  if (!PAT) morir(2, 'No hay PAT en AZURE_DEVOPS_EXT_PAT ni en AZURE_DEVOPS_PAT — sin eso no se puede ni mirar.');
  if (!PROYECTO || PROYECTO === true) morir(2, 'Falta --project "<nombre o id>".');

  // ── Identificadores, todos deducidos ────────────────────────────────────────────────────────
  const proy = await api(`${ORG}/_apis/projects/${encodeURIComponent(PROYECTO)}?api-version=7.1`);
  if (!proy.ok) morir(2, `No pude leer el proyecto "${PROYECTO}" (HTTP ${proy.estado}). El nombre va tal cual, con espacios.`);
  const proyectoId = proy.datos.id;

  // El arnés en Azure DevOps: sin su proyecto o su repo (404), los permisos 1 y 2 no aplican
  let arnes = null;
  const arnesProy = !ARNES_PROYECTO ? { ok: false, estado: 404 } : await api(`${ORG}/_apis/projects/${encodeURIComponent(ARNES_PROYECTO)}?api-version=7.1`);
  const noEsta = (r) => r.estado === 404 && !ARNES_PEDIDO;
  if (!arnesProy.ok && !noEsta(arnesProy)) morir(2, `No pude leer el proyecto del arnés "${ARNES_PROYECTO}" (HTTP ${arnesProy.estado}).`);
  const repo = arnesProy.ok
    ? await api(`${ORG}/${encodeURIComponent(ARNES_PROYECTO)}/_apis/git/repositories/${encodeURIComponent(ARNES_REPO)}?api-version=7.1`)
    : null;
  if (repo && !repo.ok && !noEsta(repo)) morir(2, `No pude leer el repo del arnés "${ARNES_REPO}" (HTTP ${repo.estado}).`);
  if (repo && repo.ok) {
    const grupos = await todosLosGrupos();
    if (!grupos.ok) morir(2, `No pude listar los grupos (HTTP ${grupos.estado}). Si es 401 o 403, el PAT no alcanza para administrar identidades.`);
    const readers = (grupos.datos.value || []).find(
      (g) => String(g.principalName || '').toLowerCase() === `[${ARNES_PROYECTO}]\\readers`.toLowerCase());
    if (!readers) morir(2, `No encontré el grupo [${ARNES_PROYECTO}]\\Readers.`);

    const miembros = await api(`${VSSPS}/_apis/graph/memberships/${readers.descriptor}?direction=down&api-version=7.1-preview.1`);
    if (!miembros.ok) morir(2, `No pude listar los miembros de Readers (HTTP ${miembros.estado}).`);
    const svcs = (miembros.datos.value || []).map((m) => m.memberDescriptor).filter((d) => String(d).startsWith('svc.'));
    if (!svcs.length) morir(2, `Ninguna identidad de compilación es miembra de [${ARNES_PROYECTO}]\\Readers: no puedo deducir el identificador de la colección. La primera vez, hacelo por interfaz.`);
    arnes = { token: `repoV2/${arnesProy.datos.id}/${repo.datos.id}`, readers, svcs, coleccion: decodificar(svcs[0]).split(':')[0] };
  } else {
    salida.notas.push(!ARNES_PROYECTO
      ? `Sin repo del arnés en Azure DevOps (${(ARNES_BUSCADO && ARNES_BUSCADO.motivo) || 'el perfil no declara uno'}) ni --harness: los pipelines lo clonan de su repo público y la lectura del arnés y Readers no aplican.`
      : `El arnés no está en Azure DevOps ("${ARNES_PROYECTO}/${ARNES_REPO}": HTTP 404): los pipelines lo clonan de su repo público y la lectura del arnés y Readers no aplican.`);
  }
  // El identificador de la colección: el que lleva una identidad de compilación que ya existe («<colección>:Build:<…>»).
  // El de un miembro de Readers del arnés o, sin el arnés, el de la identidad de este proyecto en sus permisos de Git, y
  // si no está ahí, el de un miembro del grupo «Project Collection Build Service Accounts», que Azure puede devolver
  // vacío. Nunca `connectionData.instanceId`: es otro número, y con él escribir da TF14045.
  // Sólo hace falta para escribir permisos.
  let coleccionLeida = arnes ? arnes.coleccion : null;
  const coleccion = async () => {
    if (coleccionLeida) return coleccionLeida;
    const porInterfaz = `Por interfaz: ${proy.datos.name} → Project Settings → Repositories → (cada repo) → Security → "${proy.datos.name} Build Service (${ORG_NOMBRE})".`;
    const acl = await api(`${ORG}/_apis/accesscontrollists/${NS_REPOS_GIT}?token=${encodeURIComponent(`repoV2/${proyectoId}`)}&includeExtendedInfo=true&api-version=7.1`);
    const suya = new RegExp(`^Microsoft\\.TeamFoundation\\.ServiceIdentity;([^:;]+):Build:${proyectoId}$`, 'i');
    const listas = acl.ok && acl.datos && Array.isArray(acl.datos.value) ? acl.datos.value : null; // null: no se pudo leer
    const propias = (listas || []).flatMap((l) => Object.keys(l.acesDictionary || {}))
      .map((d) => (suya.exec(d) || [])[1]).filter(Boolean);
    if (new Set(propias).size > 1) morir(2, `Los permisos de Git de "${proy.datos.name}" traen más de una identidad de compilación del proyecto, con colecciones distintas: no sé cuál usar. ${porInterfaz}`);
    if (propias.length) return (coleccionLeida = propias[0]);
    const grupos = await todosLosGrupos();
    if (!grupos.ok) morir(2, `No pude listar los grupos para sacar el identificador de la colección (HTTP ${grupos.estado}). Si es 401 o 403, el PAT no alcanza para administrar identidades. ${porInterfaz}`);
    const grupo = (grupos.datos.value || []).find((g) => /\\Project Collection Build Service Accounts$/i.test(String(g.principalName || '')));
    const miembros = grupo ? await api(`${VSSPS}/_apis/graph/memberships/${grupo.descriptor}?direction=down&api-version=7.1-preview.1`) : null;
    if (miembros && !miembros.ok) morir(2, `No pude listar los miembros de ${grupo.principalName} (HTTP ${miembros.estado}). ${porInterfaz}`);
    const col = ((miembros && miembros.datos.value) || []).map((m) => String(m.memberDescriptor || ''))
      .filter((d) => d.startsWith('svc.')).map(decodificar)
      .map((t) => (/^([^:]+):Build:/.exec(t) || [])[1]).find(Boolean);
    if (!col) morir(2, `No encontré ninguna identidad de compilación de la organización de la que sacar el identificador de la colección (los permisos de Git de "${proy.datos.name}" ${listas ? 'no traen la del proyecto' : `no se pudieron leer, HTTP ${acl.estado}`}, y el grupo «Project Collection Build Service Accounts» ${grupo ? 'no tiene ninguna' : 'no aparece'}). ${porInterfaz}`);
    coleccionLeida = col;
    return coleccionLeida;
  };

  // El perfil del equipo (permisos 5 y 6): sólo si está en Azure DevOps, en esta organización.
  let perfil = null;
  const perfilDeclarado = perfilDeLaOrganizacion();
  if (perfilDeclarado.motivo) salida.notas.push(`Lectura del perfil: no aplica (${perfilDeclarado.motivo}).`);
  else if (perfilDeclarado.org && String(perfilDeclarado.org).toLowerCase() !== String(ORG_NOMBRE).toLowerCase()) {
    salida.notas.push(`Lectura del perfil: no aplica (el perfil está en la organización ${perfilDeclarado.org}, no en ${ORG_NOMBRE}).`);
  } else {
    // Si el perfil no se puede leer (el PAT no lo ve, o el nombre no existe), lo demás se da igual: lo del perfil queda
    // como faltante, con su motivo, y el guion termina en 1.
    const ilegible = (que) => {
      salida.lectura_perfil = false;
      salida.ver_proyecto_perfil = false;
      salida.notas.push(`Lectura del perfil: ${que}. Revisá que team-repos.json nombre bien el perfil y que el PAT lo vea; o dalo por interfaz: ${perfilDeclarado.proyecto} → Project Settings → Repositories → ${perfilDeclarado.repo} → Security → "${proy.datos.name} Build Service (${ORG_NOMBRE})" → Read: Allow, y en Permissions → View project-level information: Allow.`);
    };
    const pp = await api(`${ORG}/_apis/projects/${encodeURIComponent(perfilDeclarado.proyecto)}?api-version=7.1`);
    const pr = pp.ok ? await api(`${ORG}/${encodeURIComponent(perfilDeclarado.proyecto)}/_apis/git/repositories/${encodeURIComponent(perfilDeclarado.repo)}?api-version=7.1`) : null;
    // el espacio de permisos «Project» y su bit de «View project-level information», por su nombre
    const ns = pr && pr.ok ? await api(`${ORG}/_apis/securitynamespaces?api-version=7.1`) : null;
    const nsProyecto = ns && ns.ok ? (ns.datos.value || []).find((n) => n.name === 'Project') : null;
    const verProyecto = nsProyecto && (nsProyecto.actions || []).find((a) => a.name === 'GENERIC_READ');
    if (!pp.ok) ilegible(`no pude leer su proyecto "${perfilDeclarado.proyecto}" (HTTP ${pp.estado})`);
    else if (!pr.ok) ilegible(`no pude leer su repo "${perfilDeclarado.repo}" (HTTP ${pr.estado})`);
    else if (!ns.ok) ilegible(`no pude leer los espacios de permisos (HTTP ${ns.estado})`);
    else if (!verProyecto) ilegible('no encontré el permiso «View project-level information» (espacio «Project», GENERIC_READ)');
    else {
      perfil = {
        nombre: `${perfilDeclarado.proyecto}/${perfilDeclarado.repo}`, proyecto: pp.datos.name,
        tokenRepo: `repoV2/${pp.datos.id}/${pr.datos.id}`,
        ns: nsProyecto.namespaceId, bitVer: verProyecto.bit, tokenProyecto: `$PROJECT:vstfs:///Classification/TeamProject/${pp.datos.id}`,
      };
    }
  }

  // Los repos propios que reciben escritura.
  const reposProy = await api(`${ORG}/${encodeURIComponent(PROYECTO)}/_apis/git/repositories?api-version=7.1`);
  if (!reposProy.ok) morir(2, `No pude listar los repos de "${PROYECTO}" (HTTP ${reposProy.estado}).`);
  // 🔴 Sin --write-access NO se reparte escritura. Dársela a todos los repos del proyecto incluye
  // el de historias, que no la necesita, y "saltear políticas de rama" no se regala por comodidad.
  const pedidos = typeof ESCRITURA_EN === 'string'
    ? ESCRITURA_EN.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const propios = (reposProy.datos.value || []).filter((r) => pedidos.includes(r.name));
  const faltan = pedidos.filter((n) => !propios.some((r) => r.name === n));
  if (faltan.length) morir(2, `No existen en "${PROYECTO}": ${faltan.join(', ')}.`);
  if (!pedidos.length) {
    salida.notas.push(`Sin --write-access no se tocan los permisos 3 y 4. Los repos de "${proy.datos.name}" son: ${(reposProy.datos.value || []).map((r) => r.name).join(', ')} — pasá los que publican versión.`);
  }

  // ── Qué falta ───────────────────────────────────────────────────────────────────────────────
  // `null`: no aplica (el arnés no está en Azure DevOps)
  if (arnes) {
    const bitsArnes = await bitsDe(arnes.token, proyectoId);
    salida.lectura_arnes = bitsArnes !== null && (bitsArnes & LECTURA) === LECTURA;
    salida.miembro_readers = arnes.svcs.some((d) => decodificar(d) === `${arnes.coleccion}:Build:${proyectoId}`);
  }
  for (const r of propios) {
    const bits = await bitsDe(`repoV2/${proyectoId}/${r.id}`, proyectoId);
    salida.escritura_propia[r.name] = bits !== null && (bits & ESCRITURA) === ESCRITURA;
  }
  if (perfil) {
    const bitsRepo = await bitsDe(perfil.tokenRepo, proyectoId);
    salida.lectura_perfil = bitsRepo !== null && (bitsRepo & LECTURA) === LECTURA;
    const bitsProy = await bitsDe(perfil.tokenProyecto, proyectoId, perfil.ns);
    salida.ver_proyecto_perfil = bitsProy !== null && (bitsProy & perfil.bitVer) === perfil.bitVer;
  }

  const falta = [];
  if (salida.lectura_arnes === false) falta.push('lectura sobre el repo del arnés');
  if (salida.miembro_readers === false) falta.push('pertenencia a Readers');
  if (salida.lectura_perfil === false) falta.push('lectura sobre el repo del perfil');
  if (salida.ver_proyecto_perfil === false) falta.push('ver el proyecto del perfil');
  const sinEscritura = Object.entries(salida.escritura_propia).filter(([, v]) => !v).map(([k]) => k);
  if (sinEscritura.length) falta.push(`escritura propia en ${sinEscritura.join(', ')}`);

  const reportar = () => {
    if (JSON_OUT) { console.log(JSON.stringify(salida, null, 1)); return; }
    const ok = (b) => (b === null ? 'no aplica' : b ? 'sí' : 'NO');
    console.log(`${falta.length ? '⚠️ ' : '✅'} ${proy.datos.name}`);
    console.log(`   lectura del arnés: ${ok(salida.lectura_arnes)} · miembra de Readers: ${ok(salida.miembro_readers)}`);
    console.log(`   lectura del perfil: ${ok(salida.lectura_perfil)} · ve el proyecto del perfil: ${ok(salida.ver_proyecto_perfil)}`);
    for (const [n, v] of Object.entries(salida.escritura_propia)) console.log(`   escribe en ${n}: ${ok(v)}`);
    salida.notas.forEach((n) => console.log(`   ${n}`));
  };

  if (SOLO_VERIFICAR || !falta.length) {
    reportar();
    if (!JSON_OUT && falta.length) console.log('   Corré este mismo guion sin --verify.');
    process.exit(falta.length ? 1 : 0);
  }

  // ── Poner lo que falta ──────────────────────────────────────────────────────────────────────
  // 🔴 EL ORDEN IMPORTA: primero el grupo. La identidad de compilación de un proyecto recién
  // creado puede no existir todavía para el sistema de permisos; entrar al grupo la materializa.
  const dPermisos = descriptorDePermisos(await coleccion(), proyectoId);
  if (salida.miembro_readers === false) {
    const dGrafo = descriptorDeGrafo(arnes.coleccion, proyectoId);
    const r = await api(`${VSSPS}/_apis/graph/memberships/${dGrafo}/${arnes.readers.descriptor}?api-version=7.1-preview.1`, { metodo: 'PUT', cuerpo: {} });
    salida.acciones.push({ que: 'pertenencia a Readers', estado: r.estado, ok: r.ok });
    if (!r.ok) salida.notas.push(`No pude agregarla al grupo (HTTP ${r.estado}) — ${motivo(r)}. Por interfaz: ${ARNES_PROYECTO} → Project Settings → Permissions → Readers → Members → Add → "${proy.datos.name} Build Service (${ORG_NOMBRE})".`);
  }

  if (salida.lectura_arnes === false) {
    const r = await api(`${ORG}/_apis/accesscontrolentries/${NS_REPOS_GIT}?api-version=7.1`, {
      metodo: 'POST',
      cuerpo: { token: arnes.token, merge: true, accessControlEntries: [{ descriptor: dPermisos, allow: LECTURA, deny: 0 }] },
    });
    salida.acciones.push({ que: 'lectura sobre el repo del arnés', estado: r.estado, ok: r.ok });
    if (!r.ok) salida.notas.push(`No pude dar la lectura (HTTP ${r.estado}) — ${motivo(r)}. Por interfaz: ${ARNES_PROYECTO} → Project Settings → Repositories → ${ARNES_REPO} → Security → "${proy.datos.name} Build Service (${ORG_NOMBRE})" → Read: Allow.`);
  }

  if (perfil && salida.lectura_perfil === false) {
    const r = await api(`${ORG}/_apis/accesscontrolentries/${NS_REPOS_GIT}?api-version=7.1`, {
      metodo: 'POST',
      cuerpo: { token: perfil.tokenRepo, merge: true, accessControlEntries: [{ descriptor: dPermisos, allow: LECTURA, deny: 0 }] },
    });
    salida.acciones.push({ que: 'lectura sobre el repo del perfil', estado: r.estado, ok: r.ok });
    if (!r.ok) salida.notas.push(`No pude dar la lectura del perfil (HTTP ${r.estado}) — ${motivo(r)}. Por interfaz: ${perfil.proyecto} → Project Settings → Repositories → ${perfil.nombre.split('/').pop()} → Security → "${proy.datos.name} Build Service (${ORG_NOMBRE})" → Read: Allow.`);
  }
  if (perfil && salida.ver_proyecto_perfil === false) {
    const r = await api(`${ORG}/_apis/accesscontrolentries/${perfil.ns}?api-version=7.1`, {
      metodo: 'POST',
      cuerpo: { token: perfil.tokenProyecto, merge: true, accessControlEntries: [{ descriptor: dPermisos, allow: perfil.bitVer, deny: 0 }] },
    });
    salida.acciones.push({ que: 'ver el proyecto del perfil', estado: r.estado, ok: r.ok });
    if (!r.ok) salida.notas.push(`No pude darle «View project-level information» en ${perfil.proyecto} (HTTP ${r.estado}) — ${motivo(r)}. Por interfaz: ${perfil.proyecto} → Project Settings → Permissions → Users → "${proy.datos.name} Build Service (${ORG_NOMBRE})" → View project-level information: Allow.`);
  }

  for (const r0 of propios) {
    if (salida.escritura_propia[r0.name]) continue;
    const r = await api(`${ORG}/_apis/accesscontrolentries/${NS_REPOS_GIT}?api-version=7.1`, {
      metodo: 'POST',
      cuerpo: { token: `repoV2/${proyectoId}/${r0.id}`, merge: true, accessControlEntries: [{ descriptor: dPermisos, allow: ESCRITURA, deny: 0 }] },
    });
    salida.acciones.push({ que: `escritura propia en ${r0.name}`, estado: r.estado, ok: r.ok });
    if (!r.ok) salida.notas.push(`No pude dar escritura en ${r0.name} (HTTP ${r.estado}) — ${motivo(r)}. Por interfaz: ${proy.datos.name} → Project Settings → Repositories → ${r0.name} → Security → "${proy.datos.name} Build Service (${ORG_NOMBRE})" → Contribute y "Bypass policies when pushing": Allow.`);
  }

  // ── Releer: lo que no se verificó, no está hecho (con paciencia: Azure tarda) ────────────────
  if (arnes) {
    const bits2 = await bitsConReintento(arnes.token, proyectoId, LECTURA);
    salida.lectura_arnes = bits2 !== null && (bits2 & LECTURA) === LECTURA;
    const m2 = await api(`${VSSPS}/_apis/graph/memberships/${arnes.readers.descriptor}?direction=down&api-version=7.1-preview.1`);
    salida.miembro_readers = m2.ok && (m2.datos.value || []).map((m) => m.memberDescriptor)
      .filter((d) => String(d).startsWith('svc.'))
      .some((d) => decodificar(d) === `${arnes.coleccion}:Build:${proyectoId}`);
  }
  for (const r0 of propios) {
    const bits = await bitsConReintento(`repoV2/${proyectoId}/${r0.id}`, proyectoId, ESCRITURA);
    salida.escritura_propia[r0.name] = bits !== null && (bits & ESCRITURA) === ESCRITURA;
  }
  if (perfil) {
    const bitsRepo = await bitsConReintento(perfil.tokenRepo, proyectoId, LECTURA);
    salida.lectura_perfil = bitsRepo !== null && (bitsRepo & LECTURA) === LECTURA;
    const bitsProy = await bitsConReintento(perfil.tokenProyecto, proyectoId, perfil.bitVer, perfil.ns);
    salida.ver_proyecto_perfil = bitsProy !== null && (bitsProy & perfil.bitVer) === perfil.bitVer;
  }

  const listo = salida.lectura_arnes !== false && salida.miembro_readers !== false && salida.lectura_perfil !== false
    && salida.ver_proyecto_perfil !== false && Object.values(salida.escritura_propia).every(Boolean);
  reportar();
  if (listo && !JSON_OUT) console.log('   Probalo: corré el pipeline de integración del producto y mirá la etapa que baja el arnés.');
  process.exit(listo ? 0 : 1);
})().catch((e) => morir(2, `Se cayó: ${e && e.message ? e.message : e}`));
