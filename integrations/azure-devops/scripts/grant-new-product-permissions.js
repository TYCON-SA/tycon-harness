#!/usr/bin/env node
'use strict';
/**
 * Deja a un proyecto de Azure DevOps recién creado con TODOS los permisos que sus pipelines
 * necesitan para funcionar. Son cuatro.
 *
 * 🔴 POR QUÉ EXISTE (alta de un producto nuevo).
 *
 * Un producto nuevo no arranca hasta tener las cuatro cosas de abajo. Ninguna da un error que se
 * entienda, y las cuatro se ven igual: "el pipeline falla y no sé por qué".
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
 * Los permisos 3 y 4 son un solo número (4 + 128 = 132), que es exactamente lo que tienen los
 * productos que ya funcionan.
 *
 * 🔴 LOS PERMISOS 1 Y 2 APLICAN SÓLO SI EL ARNÉS ESTÁ EN AZURE DEVOPS. Los pipelines de las plantillas
 * clonan el arnés de su repo público, sin credencial: una organización sin el proyecto o sin el repo
 * del arnés (404) no los necesita, y el guion los da por «no aplica». Con `--harness` o `--repo`
 * dados a mano, lo que no se encuentra frena: se pidió mirar ese repo.
 *
 * 🔴 NO CABLEA NINGÚN IDENTIFICADOR. El de la colección sale de un miembro que ya está en el
 * grupo; los de proyectos y repos salen de sus nombres. Un guion con identificadores pegados
 * sirve en una organización y miente en la siguiente.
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
 *   (--project, --verify, --write-access y --harness tienen un nombre viejo en castellano que sigue
 *   andando hasta el retiro)
 *   --repo <nombre>    repo del arnés (default: el declarado, o igual que el proyecto)
 *   --org <url>        default: `ado.org` de la configuración del arnés (TYCON_ADO_ORG, ~/.tycon/config.json o
 *                      el perfil del equipo): sin ninguna, Azure DevOps está apagado en esta máquina y sale 2
 *
 * Necesita un PAT en AZURE_DEVOPS_EXT_PAT (o AZURE_DEVOPS_PAT) con permiso para administrar
 * identidades y permisos. Si no alcanza, cada error trae el camino por interfaz.
 *
 * Salida: 0 todo en su lugar · 1 falta algo y no se pudo poner · 2 no se pudo medir (o llegó una opción con su
 * nombre viejo y el nuevo a la vez).
 */

try { require('../../../scripts/lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const NS_REPOS_GIT = '2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87'; // espacio de nombres "Git Repositories"
const LECTURA = 2;                 // GenericRead
const CONTRIBUIR = 4;              // GenericContribute
const SALTEAR_POLITICAS = 128;     // PolicyExempt — para el commit de versión que va directo a main
const ESCRITURA = CONTRIBUIR | SALTEAR_POLITICAS; // 132, lo mismo que tienen los productos que andan

// El arnés, tres carpetas arriba (integrations/azure-devops/scripts/): de ahí salen el freno de la plataforma, la
// configuración y el traductor de los nombres viejos. Este guion vive en el conector y no viaja en el artefacto arnes-ci,
// así que el arnés entero siempre está: lo que falta se dice, no se saltea.
const ARNES = require('path').resolve(__dirname, '..', '..', '..');
const desdeElArnes = (...p) => require('path').join(ARNES, 'scripts', ...p);
// Las opciones renombradas a inglés: el nombre viejo sigue andando hasta el retiro. El traductor de scripts/ci trae los
// pares acá mismo y no necesita el mapa de renombres, que no viaja en el público. Sin el traductor, no_medido y frena.
const args = (() => {
  let tr;
  try { tr = require(desdeElArnes('ci', 'legacy-options.js')); } catch (e) {
    console.error(`no_medido: grant-new-product-permissions.js: no pude cargar scripts/ci/legacy-options.js del arnés para leer las opciones (${(e && (e.code || e.message)) || e})`);
    process.exit(2);
  }
  try {
    return tr.aliasLegacyOptions(process.argv.slice(2), 'arnes:harness escritura:write-access proyecto:project verificar:verify', 'integrations/azure-devops/scripts/grant-new-product-permissions.js');
  } catch (e) {
    if (!(e instanceof tr.LegacyOptionsError)) throw e;
    console.error(`✗ ${e.message}`);
    process.exit(2);
  }
})();
// Una opción que este guion no conoce frena antes de todo: tomada por ausente, un nombre viejo sin traducir de --verify
// dejaría dar los permisos en vez de sólo mirar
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
function arnesDeLaOrganizacion() {
  const archivo = require('path').join(ARNES, 'team-repos.json');
  if (!require('fs').existsSync(archivo)) return { motivo: `no encontré team-repos.json en ${ARNES}` };
  let d = null;
  try {
    const r = require(desdeElArnes('lib', 'team-repos.js')).load(archivo);
    if (!r || !r.ok) return { motivo: 'team-repos.json no se pudo leer' };
    d = r.data;
  } catch (e) { return { motivo: `team-repos.json no se pudo leer (${(e && e.message) || e})` }; }
  const enAzure = (x) => x && typeof x === 'object' && x.platform === 'azure' && x.project && x.repo;
  const mismo = (a, b) => enAzure(a) && enAzure(b) && a.org === b.org && a.project === b.project && a.repo === b.repo;
  const privados = [d.maintainers, d.operations, d.profile];
  const copia = (Array.isArray(d.harness_copies) ? d.harness_copies : []).find((c) => enAzure(c) && !privados.some((p) => mismo(c, p)));
  const elegido = enAzure(d.public) ? d.public : copia;
  return elegido ? { proyecto: elegido.project, repo: elegido.repo } : { motivo: 'el perfil no declara un repo del arnés en Azure DevOps (team-repos.json)' };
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

const salida = { proyecto: PROYECTO, lectura_arnes: null, miembro_readers: null, escritura_propia: {}, acciones: [], notas: [] };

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
  return { ok: r.ok, estado: r.status, datos, texto };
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

// Lee los permisos de un repo y devuelve los bits que tiene la identidad de compilación del proyecto.
async function bitsDe(token, proyectoId) {
  const acl = await api(`${ORG}/_apis/accesscontrollists/${NS_REPOS_GIT}?token=${encodeURIComponent(token)}&api-version=7.1`);
  if (!acl.ok) return null;
  const aces = ((acl.datos.value || [])[0] || {}).acesDictionary || {};
  const e = Object.entries(aces).find(([d]) => d.includes(`:Build:${proyectoId}`));
  return e ? (e[1].allow || 0) : 0;
}

// Azure tarda unos segundos en reflejar lo recién escrito: releer al toque miente.
async function bitsConReintento(token, proyectoId, esperados) {
  for (const espera of [0, 1500, 3000, 5000]) {
    if (espera) await esperar(espera);
    const bits = await bitsDe(token, proyectoId);
    if (bits !== null && (bits & esperados) === esperados) return bits;
  }
  return await bitsDe(token, proyectoId);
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
    const grupos = await api(`${VSSPS}/_apis/graph/groups?api-version=7.1-preview.1`);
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
  // El identificador de la colección: el de un miembro de Readers del arnés o, sin el arnés, el de la organización
  // (`connectionData`). Sólo hace falta para escribir permisos.
  let coleccionLeida = arnes ? arnes.coleccion : null;
  const coleccion = async () => {
    if (coleccionLeida) return coleccionLeida;
    const cd = await api(`${ORG}/_apis/connectionData`);
    if (!cd.ok || !cd.datos || !cd.datos.instanceId) morir(2, `No pude leer el identificador de la colección (HTTP ${cd.estado}).`);
    coleccionLeida = cd.datos.instanceId;
    return coleccionLeida;
  };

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

  const falta = [];
  if (salida.lectura_arnes === false) falta.push('lectura sobre el repo del arnés');
  if (salida.miembro_readers === false) falta.push('pertenencia a Readers');
  const sinEscritura = Object.entries(salida.escritura_propia).filter(([, v]) => !v).map(([k]) => k);
  if (sinEscritura.length) falta.push(`escritura propia en ${sinEscritura.join(', ')}`);

  const reportar = () => {
    if (JSON_OUT) { console.log(JSON.stringify(salida, null, 1)); return; }
    const ok = (b) => (b === null ? 'no aplica' : b ? 'sí' : 'NO');
    console.log(`${falta.length ? '⚠️ ' : '✅'} ${proy.datos.name}`);
    console.log(`   lectura del arnés: ${ok(salida.lectura_arnes)} · miembra de Readers: ${ok(salida.miembro_readers)}`);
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

  const listo = salida.lectura_arnes !== false && salida.miembro_readers !== false && Object.values(salida.escritura_propia).every(Boolean);
  reportar();
  if (listo && !JSON_OUT) console.log('   Probalo: corré el pipeline de integración del producto y mirá la etapa que baja el arnés.');
  process.exit(listo ? 0 : 1);
})().catch((e) => morir(2, `Se cayó: ${e && e.message ? e.message : e}`));
