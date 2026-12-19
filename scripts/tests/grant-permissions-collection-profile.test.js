'use strict';
// grant-permissions-collection-profile.test.js — el guion que da los permisos de un producto nuevo en Azure DevOps escribe
// con el identificador de colección que llevan las identidades de compilación, y da la lectura del perfil del equipo
// (T-1732).
//
// Las dos fallas que encontró un alta real:
//   · sin el arnés en Azure DevOps, el guion tomaba la colección de `connectionData.instanceId`, que no es la que lleva
//     la identidad de compilación: dar escritura fallaba siempre con TF14045;
//   · no daba la lectura del repo del perfil del equipo, que los pipelines del paquete bajan (checkout «perfil»): sin
//     ella, TF401019. Alcanza con Read en ese repo y «View project-level information» en su proyecto.
//
// Qué fija:
//   T1 sin el arnés en Azure, la escritura propia usa la colección de una identidad de compilación, nunca connectionData
//      (el grupo de donde sale está en la segunda página de la lista de grupos)
//   T2 con el perfil en Azure, da Read en su repo y «View project-level information» en su proyecto, y lo verifica
//   T3 --verify no escribe nada y dice qué falta del perfil
//   T4 con el perfil fuera de Azure, lo del perfil no aplica y no se pregunta por él
//   T5 sin ninguna identidad de compilación de dónde sacar la colección, frena con el camino por interfaz
//   T6 con el perfil en Azure pero en otra organización, lo del perfil no aplica
//   T7 con un perfil que no se puede leer, da igual la escritura propia y termina en 1 diciendo qué falta del perfil
//
// Cómo corre: copia el guion y lo que carga a una carpeta de laboratorio, dentro de la casa de prueba, y reemplaza
// `fetch` por el Azure de juguete de fixtures/fake-azure-permissions.js (nombres inventados). No toca la red.
// Correr: node --test scripts/tests/grant-permissions-collection-profile.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { casaDePrueba } = require('../lib/lab-home.js');
const AZ = require('./fixtures/fake-azure-permissions.js');

const RAIZ = path.resolve(__dirname, '..', '..');
const NS_GIT = '2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87';
const IDENTIDAD = (col, proy) => `Microsoft.TeamFoundation.ServiceIdentity;${col}:Build:${proy}`;

const PERFIL_EN_AZURE = { platform: 'azure', org: 'acme', project: AZ.EQUIPO.name, repo: AZ.PERFIL.name };
const PERFIL_EN_GITHUB = { platform: 'github', org: 'acme', repo: 'acme-perfil' };

/** Corre el guion en un laboratorio con `perfil` en team-repos.json; → { rc, salida, pedidos }. */
function correr(perfil, args, envExtra = {}) {
  const casa = casaDePrueba('grant-perms');
  try {
    const lab = path.join(casa.dir, 'lab');
    fs.mkdirSync(path.join(lab, 'scripts'), { recursive: true });
    for (const d of ['lib', 'ci', 'setup']) fs.cpSync(path.join(RAIZ, 'scripts', d), path.join(lab, 'scripts', d), { recursive: true });
    fs.cpSync(path.join(RAIZ, 'integrations'), path.join(lab, 'integrations'), { recursive: true });
    // el arnés público en GitHub: los permisos del arnés en Azure no aplican (operaciones y mantenimiento son privados)
    fs.writeFileSync(path.join(lab, 'team-repos.json'), JSON.stringify({
      version: 1, public: { platform: 'github', org: 'acme', repo: 'harness' }, profile: perfil,
      operations: { platform: 'azure', org: 'acme', project: 'acme-ops', repo: 'harness-ops' },
      maintainers: { platform: 'azure', org: 'acme', project: 'acme-ops', repo: 'harness-maint' },
    }));
    const log = path.join(casa.dir, 'pedidos.jsonl');
    fs.writeFileSync(log, '');
    const r = spawnSync(process.execPath, ['-r', path.join(__dirname, 'fixtures', 'fake-azure-permissions.js'),
      'integrations/azure-devops/scripts/grant-new-product-permissions.js', '--project', AZ.PRODUCTO.name, ...args], {
      cwd: lab, encoding: 'utf8',
      env: { ...casa.env, TYCON_ADO_ORG: 'https://dev.azure.com/acme', AZURE_DEVOPS_EXT_PAT: 'x', TYCON_PROFILE: '0', FAKE_AZURE_LOG: log, ...envExtra },
    });
    const pedidos = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return { rc: r.status, salida: `${r.stdout}${r.stderr}`, stdout: r.stdout, pedidos };
  } finally { casa.limpiar(); }
}

const escrituras = (pedidos) => pedidos.filter((p) => p.metodo !== 'GET');
const aces = (pedidos, ns, token) => escrituras(pedidos)
  .filter((p) => p.url.includes(`/accesscontrolentries/${ns}`) && p.cuerpo && p.cuerpo.token === token)
  .flatMap((p) => p.cuerpo.accessControlEntries);

test('T1 SinArnesEnAzure_LaEscrituraUsaLaColeccionDeUnaIdentidadDeCompilacion', () => {
  const back = AZ.REPOS_PRODUCTO[0];
  const { rc, salida, pedidos } = correr(PERFIL_EN_GITHUB, ['--write-access', back.name]);
  assert.strictEqual(rc, 0, salida);
  assert.ok(!pedidos.some((p) => /connectionData/.test(p.url)), 'connectionData no es de dónde sale la colección');
  const dadas = aces(pedidos, NS_GIT, `repoV2/${AZ.PRODUCTO.id}/${back.id}`);
  assert.deepStrictEqual(dadas.map((a) => a.descriptor), [IDENTIDAD(AZ.COLECCION, AZ.PRODUCTO.id)]);
  assert.strictEqual(dadas[0].allow, 132, 'contribuir + saltear políticas');
});

test('T2 ConElPerfilEnAzure_DaLecturaDelRepoYVerElProyecto', () => {
  const { rc, salida, pedidos } = correr(PERFIL_EN_AZURE, ['--json']);
  assert.strictEqual(rc, 0, salida);
  const quien = IDENTIDAD(AZ.COLECCION, AZ.PRODUCTO.id);
  const repo = aces(pedidos, NS_GIT, `repoV2/${AZ.EQUIPO.id}/${AZ.PERFIL.id}`);
  assert.deepStrictEqual(repo.map((a) => [a.descriptor, a.allow]), [[quien, 2]], 'Read en el repo del perfil');
  const proy = aces(pedidos, AZ.NS_PROYECTO, `$PROJECT:vstfs:///Classification/TeamProject/${AZ.EQUIPO.id}`);
  assert.deepStrictEqual(proy.map((a) => [a.descriptor, a.allow]), [[quien, 1]], '«View project-level information» en su proyecto');
  const j = JSON.parse(salida.slice(salida.indexOf('{')));
  assert.strictEqual(j.lectura_perfil, true, 'releído después de escribir');
  assert.strictEqual(j.ver_proyecto_perfil, true, 'releído después de escribir');
});

test('T3 Verify_NoEscribeYDiceLoQueFaltaDelPerfil', () => {
  const { rc, salida, pedidos } = correr(PERFIL_EN_AZURE, ['--verify', '--json']);
  assert.strictEqual(rc, 1, salida);
  assert.deepStrictEqual(escrituras(pedidos), [], '--verify no escribe');
  const j = JSON.parse(salida.slice(salida.indexOf('{')));
  assert.strictEqual(j.lectura_perfil, false);
  assert.strictEqual(j.ver_proyecto_perfil, false);
});

test('T4 PerfilFueraDeAzure_NoAplica', () => {
  const { rc, salida, pedidos } = correr(PERFIL_EN_GITHUB, ['--verify', '--json']);
  assert.strictEqual(rc, 0, salida);
  assert.ok(!pedidos.some((p) => p.url.includes(AZ.EQUIPO.name)), 'no pregunta por el proyecto del perfil');
  const j = JSON.parse(salida.slice(salida.indexOf('{')));
  assert.strictEqual(j.lectura_perfil, null);
  assert.strictEqual(j.ver_proyecto_perfil, null);
});

test('T5 SinIdentidadDeCompilacion_FrenaConElCaminoPorInterfaz', () => {
  const back = AZ.REPOS_PRODUCTO[0];
  const { rc, salida, pedidos } = correr(PERFIL_EN_GITHUB, ['--write-access', back.name], { FAKE_AZURE_NO_BUILD_GROUP: '1' });
  assert.strictEqual(rc, 2, salida);
  assert.match(salida, /identidad de compilación/);
  assert.match(salida, /Project Settings/);
  assert.deepStrictEqual(escrituras(pedidos), [], 'sin la colección no escribe nada');
  assert.ok(!pedidos.some((p) => /connectionData/.test(p.url)), 'tampoco cae en connectionData');
});

test('T6 PerfilEnOtraOrganizacion_NoAplica', () => {
  const { rc, salida, pedidos } = correr({ ...PERFIL_EN_AZURE, org: 'otra-org' }, ['--verify', '--json']);
  assert.strictEqual(rc, 0, salida);
  assert.ok(!pedidos.some((p) => p.url.includes(AZ.EQUIPO.name)), 'no pregunta por el proyecto del perfil');
  const j = JSON.parse(salida.slice(salida.indexOf('{')));
  assert.strictEqual(j.lectura_perfil, null);
  assert.ok(j.notas.some((n) => /otra organización|otra-org/.test(n)), j.notas.join(' | '));
});

test('T7 PerfilIlegible_DaLaEscrituraPropiaYTerminaEnUno', () => {
  const back = AZ.REPOS_PRODUCTO[0];
  const { rc, salida, pedidos } = correr({ ...PERFIL_EN_AZURE, project: 'proyecto-que-no-existe' }, ['--write-access', back.name, '--json']);
  assert.strictEqual(rc, 1, salida);
  const dadas = aces(pedidos, NS_GIT, `repoV2/${AZ.PRODUCTO.id}/${back.id}`);
  assert.deepStrictEqual(dadas.map((a) => [a.descriptor, a.allow]), [[IDENTIDAD(AZ.COLECCION, AZ.PRODUCTO.id), 132]], 'la escritura propia se da igual');
  const j = JSON.parse(salida.slice(salida.indexOf('{')));
  assert.strictEqual(j.lectura_perfil, false);
  assert.strictEqual(j.ver_proyecto_perfil, false);
  assert.ok(j.notas.some((n) => /proyecto-que-no-existe/.test(n) && /HTTP 404/.test(n)), j.notas.join(' | '));
});
