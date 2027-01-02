'use strict';
/*
 * site-image.test.js — la imagen del sitio de la organización, armada de verdad (necesita Docker).
 *
 * T1 Imagen_VolumenNuevoEscribiblePorElSitio: con un volumen con nombre NUEVO montado en /data (el comando que da la
 * guía: `-v sitio-datos:/data -e SITE_DATA_DIR=/data`), el usuario del sitio puede crear ahí la carpeta del clon de
 * operaciones y escribir un archivo. 🔴 rojo: si el volumen nace de root y el sitio corre como `node`,
 * `git clone` dice «could not create work tree dir '/data/operaciones': Permission denied»: el sitio se frena.
 *
 * Sin Docker (o sin su servicio), la prueba se saltea y lo dice: no es un verde.
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const docker = (args, opts = {}) => spawnSync('docker', args, { cwd: ROOT, encoding: 'utf8', timeout: 600000, ...opts });
// la base del Dockerfile baja antes por la pieza común (T-1959): de public.ecr.aws o, si ése corta, de un respaldo con la
// misma huella; cada build arma con la copia del Dockerfile (y su .dockerignore) que nombra la fuente que la dio, ya en la
// máquina. Una vez por corrida: las pruebas arman la misma imagen. La copia se borra al salir, también con una prueba en rojo
let dockerfileFijado = null;
function dockerfileDelSitio() {
  if (dockerfileFijado) return dockerfileFijado;
  const dir = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'site-base-'));
  process.on('exit', () => require('fs').rmSync(dir, { recursive: true, force: true }));
  const copia = path.join(dir, 'Dockerfile');
  const r = spawnSync('bash', [path.join(ROOT, 'scripts', 'ci', 'pull-pinned-image.sh'), '--file', path.join(ROOT, 'scripts', 'site', 'Dockerfile'), copia],
    { cwd: ROOT, encoding: 'utf8', timeout: 600000, windowsHide: true });
  assert.strictEqual(r.status, 0, `la base del sitio no bajó de ninguna fuente: ${(r.stderr || '').slice(-800)}`);
  dockerfileFijado = copia;
  return copia;
}
const armar = (imagen, opts = {}) => docker(['buildx', 'build', '--load', '-f', dockerfileDelSitio(), '-t', imagen, '.'], opts);
const SIN_DOCKER = (() => { const r = docker(['info', '--format', '{{.ServerVersion}}'], { timeout: 20000 }); return r.status === 0 ? false : 'Docker no está o su servicio no responde: la imagen no se puede armar'; })();

test('T1 Imagen_VolumenNuevoEscribiblePorElSitio', { skip: SIN_DOCKER }, () => {
  const id = crypto.randomBytes(4).toString('hex');
  const imagen = `site-prueba:${id}`;
  const volumen = `site-prueba-datos-${id}`;
  try {
    const b = armar(imagen);
    assert.strictEqual(b.status, 0, `la imagen se arma: ${(b.stderr || '').slice(-800)}`);
    // el volumen con nombre se crea al montarlo: nuevo, vacío, como el de la guía
    // el comando reemplaza al del sitio (la imagen de Node lo ejecuta tal cual)
    const r = docker(['run', '--rm', '-v', `${volumen}:/data`, '-e', 'SITE_DATA_DIR=/data', imagen, 'sh', '-c',
      'id -un && mkdir /data/operaciones && echo ok > /data/configuracion-estado.json && stat -c %U /data']);
    assert.strictEqual(r.status, 0, `el sitio escribe en el volumen: ${(r.stdout + r.stderr).slice(-600)}`);
    const lineas = r.stdout.trim().split('\n');
    assert.strictEqual(lineas[0], 'node', 'corre como node');
    assert.strictEqual(lineas[lineas.length - 1], 'node', '/data es de node');
  } finally {
    docker(['volume', 'rm', '-f', volumen], { timeout: 60000 });
    docker(['image', 'rm', '-f', imagen], { timeout: 60000 });
  }
});

test('T2j Imagen_SinHerramientasDePaquetes_YArranca @story-2.30', { skip: SIN_DOCKER }, () => {
  // la imagen armada no trae npm, npx, yarn ni corepack (sus módulos traen vulnerabilidades y el sitio no los usa), y el
  // sitio sigue corriendo: node y git están, y el proceso arranca
  const id = crypto.randomBytes(4).toString('hex');
  const imagen = `site-prueba-sin-npm:${id}`;
  try {
    const b = armar(imagen);
    assert.strictEqual(b.status, 0, `la imagen se arma: ${(b.stderr || '').slice(-800)}`);
    const r = docker(['run', '--rm', imagen, 'sh', '-c',
      'for b in npm npx yarn yarnpkg corepack; do command -v "$b" && echo "TRAE $b"; done; ls /usr/local/lib/node_modules 2>/dev/null | sed "s/^/MODULO /"; node -v; git --version']);
    assert.strictEqual(r.status, 0, (r.stdout + r.stderr).slice(-600));
    assert.doesNotMatch(r.stdout, /TRAE |MODULO /, `sin herramientas de paquetes: ${r.stdout}`);
    assert.match(r.stdout, /^v\d+\.\d+\.\d+$/m, 'node sigue');
    assert.match(r.stdout, /^git version /m, 'git sigue');
    // el servidor carga y valida su configuración (sin variables, sale diciendo cuál falta: no por un módulo ausente)
    const s = docker(['run', '--rm', imagen, 'node', 'scripts/site/server.js'], { timeout: 60000 });
    assert.doesNotMatch(s.stdout + s.stderr, /Cannot find module|ERR_MODULE_NOT_FOUND/, (s.stdout + s.stderr).slice(-400));
    assert.match(s.stdout + s.stderr, /SITE_/, 'dice qué variable falta');
  } finally {
    docker(['image', 'rm', '-f', imagen], { timeout: 60000 });
  }
});

test('T2k Imagen_LaPestanaConfiguracionLeeLoMismoQueElArbol @story-2.30', { skip: SIN_DOCKER }, () => {
  // la pestaña Configuración lee archivos del árbol del arnés (qué trae cada perfil, los umbrales, los lectores): armada
  // dentro de la imagen tiene que contestar lo mismo que en el árbol, sin ningún «no se pudo leer». La sonda corre en los
  // dos lados con un repo de operaciones y uno del perfil de mentira (tests/lib/config-tab-probe.js)
  const id = crypto.randomBytes(4).toString('hex');
  const imagen = `site-prueba-config:${id}`;
  const sonda = (r) => { assert.strictEqual(r.status, 0, (r.stdout + r.stderr).slice(-800)); return JSON.parse(r.stdout.trim().split('\n').pop()); };
  try {
    const b = armar(imagen);
    assert.strictEqual(b.status, 0, `la imagen se arma: ${(b.stderr || '').slice(-800)}`);
    const env = { ...process.env, PROBE_FULL: '1' };
    const arbol = sonda(spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'tests', 'lib', 'config-tab-probe.js')], { cwd: ROOT, encoding: 'utf8', env, timeout: 120000 }));
    const enImagen = sonda(docker(['run', '--rm', '-e', 'PROBE_FULL=1', '-v', `${path.join(ROOT, 'scripts', 'tests')}:/app/scripts/tests:ro`,
      imagen, 'node', '/app/scripts/tests/lib/config-tab-probe.js'], { timeout: 120000 }));
    assert.deepStrictEqual(enImagen.ilegibles, [], 'en la imagen, ninguna sección dice «no se pudo leer»');
    assert.ok(enImagen.perfiles.minimal > 0 && enImagen.perfiles.full > enImagen.perfiles.minimal, `qué trae cada perfil: ${JSON.stringify(enImagen.perfiles)}`);
    assert.ok(enImagen.secciones > 0 && enImagen.secciones === arbol.secciones, 'las mismas secciones');
    for (const s of arbol.respuesta.secciones) {
      const otra = enImagen.respuesta.secciones.find((x) => x.id === s.id);
      assert.deepStrictEqual(otra, s, `la sección ${s.id}, igual en la imagen que en el árbol`);
    }
    const { secciones: _a, ...restoArbol } = arbol.respuesta;
    const { secciones: _b, ...restoImagen } = enImagen.respuesta;
    assert.deepStrictEqual(restoImagen, restoArbol, 'lo demás de la pestaña, igual');
  } finally {
    docker(['image', 'rm', '-f', imagen], { timeout: 60000 });
  }
});

test('T2i Imagen_SinVersionJson_SeArmaIgual @story-2.30', { skip: SIN_DOCKER }, () => {
  // 🔴 el árbol de la noche (lo privado con lo público encima) no trae version.json en la raíz —lo genera la
  // publicación—: la imagen se arma igual, y el sitio dice la versión como desconocida.
  const fs = require('fs');
  const os = require('os');
  const id = crypto.randomBytes(4).toString('hex');
  const imagen = `site-prueba-sin-version:${id}`;
  const ctx = fs.mkdtempSync(path.join(os.tmpdir(), 'site-ctx-'));
  try {
    // las carpetas que el Dockerfile copia sin comodín (scripts/, skills/ e integrations/); guides/ va con comodín (abajo)
    for (const d of ['scripts', 'skills', 'integrations']) fs.cpSync(path.join(ROOT, d), path.join(ctx, d), { recursive: true, filter: (f) => !f.includes(`${path.sep}node_modules`) });
    assert.ok(!fs.existsSync(path.join(ctx, 'version.json')), 'el contexto no trae version.json');
    const b = armar(imagen, { cwd: ctx });
    assert.strictEqual(b.status, 0, `la imagen se arma sin version.json: ${(b.stderr || '').slice(-800)}`);
  } finally {
    docker(['image', 'rm', '-f', imagen], { timeout: 60000 });
    fs.rmSync(ctx, { recursive: true, force: true });
  }
});

test('T7 Imagen_TraeLaGuiaDelSitio @story-2.41 @ac-1 — la ayuda sale de la guía que viaja en la imagen', () => {
  const fs = require('fs');
  const dockerfile = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'Dockerfile'), 'utf8');
  const fuera = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'Dockerfile.dockerignore'), 'utf8').split('\n').map((l) => l.trim());
  // con comodín: un árbol sin guides/ (el de la noche) arma la imagen igual (T2i)
  for (const linea of ['COPY guide[s]/organization-site.md* guides/', 'COPY guide[s]/organization-site.en.md* guides/', 'COPY guide[s]/sitio-de-la-organizacion/capturas/*.png guides/sitio-de-la-organizacion/capturas/']) {
    assert.ok(dockerfile.split('\n').includes(linea), `el Dockerfile no trae «${linea}»`);
  }
  for (const ruta of ['guides/organization-site.md', 'guides/organization-site.en.md', 'guides/sitio-de-la-organizacion/capturas/']) {
    assert.ok(fuera.includes(`!${ruta}`), `la lista de exclusiones deja afuera ${ruta}`);
  }
});

test('T7b Imagen_LaGuiaEstaAdentro @story-2.41 @ac-1 — armada de verdad, la imagen trae las dos guías y las capturas', { skip: SIN_DOCKER }, () => {
  const id = crypto.randomBytes(4).toString('hex');
  const imagen = `site-prueba-ayuda:${id}`;
  try {
    const b = armar(imagen);
    assert.strictEqual(b.status, 0, `la imagen se arma: ${(b.stderr || '').slice(-800)}`);
    // el node de la imagen lista lo que trae (el mismo comando que usa T2k para su sonda)
    const r = docker(['run', '--rm', imagen, 'node', '-e', "const fs=require('fs');console.log(JSON.stringify({guias:fs.readdirSync('/app/guides'),capturas:fs.readdirSync('/app/guides/sitio-de-la-organizacion/capturas').filter((f)=>f.endsWith('.png')).length}))"], { timeout: 120000 });
    assert.strictEqual(r.status, 0, r.stderr);
    const dentro = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.ok(dentro.guias.includes('organization-site.md') && dentro.guias.includes('organization-site.en.md'), JSON.stringify(dentro));
    assert.ok(dentro.capturas > 0, 'las capturas');
  } finally {
    docker(['image', 'rm', '-f', imagen], { timeout: 60000 });
  }
});

test('T8 Imagen_LaPestanaComoTrabajaArmaSuModelo @story-2.61.1 @story-2.61.2 @ac-1 @ac-4 — dentro de la imagen, el mismo modelo que en el árbol', { skip: SIN_DOCKER }, () => {
  // la pestaña «Cómo trabaja» carga el pipeline y lee los pasos, las guías, la lista de controles y sus guiones: la
  // sonda arma su modelo en los dos lados (montada en la imagen, como la de Configuración en T2k)
  const id = crypto.randomBytes(4).toString('hex');
  const imagen = `site-prueba-como-trabaja:${id}`;
  const sonda = (r) => { assert.strictEqual(r.status, 0, (r.stdout + r.stderr).slice(-800)); return JSON.parse(r.stdout.trim().split('\n').pop()); };
  try {
    const b = armar(imagen);
    assert.strictEqual(b.status, 0, `la imagen se arma: ${(b.stderr || '').slice(-800)}`);
    const lib = path.join(ROOT, 'scripts', 'tests', 'lib');
    const arbol = sonda(spawnSync(process.execPath, [path.join(lib, 'how-it-works-probe.js'), ROOT], { cwd: ROOT, encoding: 'utf8', timeout: 120000 }));
    const corrida = docker(['run', '--rm', '-v', `${lib}:/app/scripts/tests/lib:ro`, imagen, 'node', '/app/scripts/tests/lib/how-it-works-probe.js'], { timeout: 120000 });
    const enImagen = sonda(corrida);
    assert.strictEqual(enImagen.error, undefined, `en la imagen, el modelo se arma: ${enImagen.error}`);
    // la imagen dice dónde está el arnés: armar el modelo no ensucia el registro con «no encuentro el arnés»
    assert.doesNotMatch(corrida.stderr || '', /no encuentro el arnés|la ignoro/, 'en la imagen, el arnés se encuentra');
    assert.deepStrictEqual(enImagen.problems, [], 'en la imagen, nada que no se pudo leer');
    assert.ok(enImagen.steps.length > 10 && enImagen.controls.length > 0, 'pasos y controles');
    // 2.61.2: el repo público viaja en la imagen, y con él los «Ver el código»
    assert.match(enImagen.publicRepo || '', /^https:\/\//, 'en la imagen, el repo público');
    assert.ok(enImagen.codeLinks > 0, 'en la imagen, enlaces al código');
    assert.deepStrictEqual(enImagen, arbol, 'el mismo modelo en la imagen que en el árbol');
  } finally {
    docker(['image', 'rm', '-f', imagen], { timeout: 60000 });
  }
});

// M1 Imagen_DiceDondeEstaElArnes @mantenimiento
// 🔴 Falla con: la imagen sin TYCON_GUIDES_DIR (cargar el pipeline imprime «no encuentro el arnés» en cada carga), o con
//    la variable y sin el archivo con el que el lector reconoce un clon (imprime que la ignora).
test('M1 Imagen_DiceDondeEstaElArnes @mantenimiento', () => {
  const fs = require('fs');
  const dockerfile = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'Dockerfile'), 'utf8').split('\n');
  const fuera = fs.readFileSync(path.join(ROOT, 'scripts', 'site', 'Dockerfile.dockerignore'), 'utf8').split('\n').map((l) => l.trim());
  assert.ok(dockerfile.some((l) => /^WORKDIR \/app$/.test(l)), 'el sitio vive en /app');
  assert.ok(dockerfile.some((l) => /^ENV .*\bTYCON_GUIDES_DIR=\/app(\s|$)/.test(l)), 'la imagen define TYCON_GUIDES_DIR=/app');
  // el lector reconoce un clon por este archivo (harness-path.js, esClon): la imagen lo trae y la lista lo deja entrar
  const { esClon } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'harness-path.js'));
  assert.ok(esClon(ROOT), 'el árbol es un clon');
  assert.ok(dockerfile.includes('COPY scripts/install-tycon-hooks.sh scripts/'), 'el Dockerfile copia la marca del clon');
  assert.ok(fuera.includes('!scripts/install-tycon-hooks.sh'), 'la lista de exclusiones deja entrar la marca del clon');
});
