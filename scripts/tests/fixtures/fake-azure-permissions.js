'use strict';
// fake-azure-permissions.js — un Azure DevOps de juguete para grant-new-product-permissions.js, cargado con `node -r`.
//
// Reemplaza `fetch` y contesta como contestó la organización del alta que encontró T-1732, con nombres inventados:
//   · `connectionData` trae un `instanceId` que NO es el de la colección que llevan las identidades de compilación;
//   · escribir un permiso con un descriptor que no es el de una identidad que existe devuelve 500 con TF14045;
//   · el grupo de la organización «Project Collection Build Service Accounts» tiene como miembro a una identidad de
//     compilación (`svc.`), cuyo descriptor lleva la colección correcta;
//   · la lista de grupos viene en dos páginas (`x-ms-continuationtoken`), y ese grupo está en la segunda.
// Los permisos escritos quedan en memoria y se releen (la verificación del guion los ve). Cada pedido se anota, con su
// método, su dirección y su cuerpo, en el archivo de FAKE_AZURE_LOG (una línea JSON por pedido).
//
// Ambiente: FAKE_AZURE_LOG (obligatorio) · FAKE_AZURE_NO_BUILD_GROUP=1 (la organización no trae el grupo) ·
// FAKE_AZURE_EMPTY_BUILD_GROUP=1 (el grupo está y contesta 200 sin ningún miembro) · FAKE_AZURE_PROJECT_IDENTITIES
// (los permisos de Git del proyecto del producto: las identidades que traen, separadas por coma; `403`, o `203` con una
// respuesta sin datos, como la página de inicio de sesión; sin ella no traen ninguna).
const fs = require('fs');

const COLECCION = 'c0c0c0c0-1111-2222-3333-444444444444';
const INSTANCIA = '99999999-8888-7777-6666-555555555555';
const PRODUCTO = { id: 'aaaaaaaa-0000-0000-0000-000000000001', name: 'Prod' };
const EQUIPO = { id: 'eeeeeeee-0000-0000-0000-000000000002', name: 'acme-equipo' };
const REPOS_PRODUCTO = [
  { id: 'bbbbbbbb-0000-0000-0000-000000000011', name: 'ProdBackend' },
  { id: 'bbbbbbbb-0000-0000-0000-000000000012', name: 'ProdForms' },
  { id: 'bbbbbbbb-0000-0000-0000-000000000013', name: 'ProdHistorias' },
];
const PERFIL = { id: 'ffffffff-0000-0000-0000-000000000021', name: 'acme-perfil' };
// el espacio de permisos «Project», con un identificador de juguete: el guion lo busca por su nombre
const NS_PROYECTO = 'ns-project-fake';
const svc = (texto) => 'svc.' + Buffer.from(texto).toString('base64').replace(/=+$/, '');
// las identidades de compilación que existen: la de la colección y la del producto
const EXISTEN = new Set([`${COLECCION}:Build:${COLECCION}`, `${COLECCION}:Build:${PRODUCTO.id}`]);
const acls = new Map(); // `${ns}|${token}` → { descriptor → allow }

const anotar = (x) => fs.appendFileSync(process.env.FAKE_AZURE_LOG, JSON.stringify(x) + '\n');
const respuesta = (estado, datos, cabeceras = {}) => ({
  ok: estado >= 200 && estado < 300, status: estado,
  headers: { get: (k) => cabeceras[String(k).toLowerCase()] || null },
  text: async () => (datos === undefined ? '' : JSON.stringify(datos)),
  json: async () => datos,
});

global.fetch = async (url, op = {}) => {
  const metodo = op.method || 'GET';
  const cuerpo = op.body ? JSON.parse(op.body) : null;
  anotar({ metodo, url, cuerpo });
  const u = new URL(url);
  const p = decodeURIComponent(u.pathname);
  if (/\/_apis\/connectionData$/.test(p)) return respuesta(200, { instanceId: INSTANCIA });
  if (p === '/acme/_apis/securitynamespaces') {
    return respuesta(200, { value: [
      { namespaceId: 'ns-other-fake', name: 'Build', actions: [{ bit: 1, name: 'ViewBuilds' }] },
      { namespaceId: NS_PROYECTO, name: 'Project', actions: [{ bit: 1, name: 'GENERIC_READ', displayName: 'View project-level information' }, { bit: 2, name: 'GENERIC_WRITE' }] },
    ] });
  }
  let m = /^\/acme\/_apis\/projects\/([^/]+)$/.exec(p);
  if (m) {
    const pr = [PRODUCTO, EQUIPO].find((x) => x.name === m[1] || x.id === m[1]);
    return pr ? respuesta(200, pr) : respuesta(404, { message: 'no existe' });
  }
  if (p === `/acme/${PRODUCTO.name}/_apis/git/repositories`) return respuesta(200, { value: REPOS_PRODUCTO });
  m = /^\/acme\/([^/]+)\/_apis\/git\/repositories\/([^/]+)$/.exec(p);
  if (m) return m[1] === EQUIPO.name && m[2] === PERFIL.name ? respuesta(200, PERFIL) : respuesta(404, { message: 'no existe' });
  if (p === '/acme/_apis/graph/groups') {
    if (u.searchParams.get('continuationToken') !== 'pagina-2') {
      return respuesta(200, { value: [{ principalName: `[${PRODUCTO.name}]\\Readers`, descriptor: 'vssgp.lectores-prod' }] }, { 'x-ms-continuationtoken': 'pagina-2' });
    }
    const grupos = [{ principalName: '[acme]\\Project Collection Administrators', descriptor: 'vssgp.admins' }];
    if (process.env.FAKE_AZURE_NO_BUILD_GROUP !== '1') {
      grupos.push({ principalName: '[acme]\\Project Collection Build Service Accounts', descriptor: 'vssgp.compilacion' });
    }
    return respuesta(200, { value: grupos });
  }
  if (p === '/acme/_apis/graph/memberships/vssgp.compilacion') {
    if (process.env.FAKE_AZURE_EMPTY_BUILD_GROUP === '1') return respuesta(200, { count: 0, value: [] });
    return respuesta(200, { value: [{ memberDescriptor: svc(`${COLECCION}:Build:${COLECCION}`) }, { memberDescriptor: 'aad.otra-persona' }] });
  }
  m = /^\/acme\/_apis\/accesscontrollists\/([^/]+)$/.exec(p);
  const delProyecto = process.env.FAKE_AZURE_PROJECT_IDENTITIES;
  if (m && delProyecto && u.searchParams.get('token') === `repoV2/${PRODUCTO.id}`) {
    if (delProyecto === '403') return respuesta(403, { message: 'sin acceso' });
    if (delProyecto === '203') return respuesta(203, undefined);
    const persona = 'Microsoft.TeamFoundation.Identity;S-1-9-1-1';
    const dic = { [persona]: { descriptor: persona, allow: 0, deny: 0, extendedInfo: { inheritedAllow: 16386, effectiveAllow: 16386 } } };
    for (const quien of delProyecto.split(',')) {
      const d = `Microsoft.TeamFoundation.ServiceIdentity;${quien}`;
      dic[d] = { descriptor: d, allow: 34, deny: 0, extendedInfo: { effectiveAllow: 34 } };
    }
    return respuesta(200, { count: 1, value: [{ inheritPermissions: true, token: `repoV2/${PRODUCTO.id}`, acesDictionary: dic, includeExtendedInfo: true }] });
  }
  if (m) {
    const aces = acls.get(`${m[1]}|${u.searchParams.get('token')}`) || {};
    const dic = Object.fromEntries(Object.entries(aces).map(([d, allow]) => [d, { descriptor: d, allow, deny: 0 }]));
    return respuesta(200, { value: [{ token: u.searchParams.get('token'), acesDictionary: dic }] });
  }
  m = /^\/acme\/_apis\/accesscontrolentries\/([^/]+)$/.exec(p);
  if (m && metodo === 'POST') {
    for (const ace of cuerpo.accessControlEntries) {
      const quien = String(ace.descriptor).replace(/^Microsoft\.TeamFoundation\.ServiceIdentity;/, '');
      if (!EXISTEN.has(quien)) {
        return respuesta(500, { message: "TF14045: The identity with type 'Microsoft.TeamFoundation.ServiceIdentity' could not be found." });
      }
      const k = `${m[1]}|${cuerpo.token}`;
      const aces = acls.get(k) || {};
      aces[ace.descriptor] = (aces[ace.descriptor] || 0) | ace.allow;
      acls.set(k, aces);
    }
    return respuesta(200, { value: cuerpo.accessControlEntries });
  }
  return respuesta(404, { message: `el juguete no conoce ${metodo} ${p}` });
};

module.exports = { COLECCION, INSTANCIA, PRODUCTO, EQUIPO, REPOS_PRODUCTO, PERFIL, NS_PROYECTO };
