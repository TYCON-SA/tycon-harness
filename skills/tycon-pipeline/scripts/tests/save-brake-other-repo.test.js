'use strict';
/**
 * save-brake-other-repo.test.js — un commit con archivos fuera de la lista del camino corto no pasa, los haya escrito el
 * editor o un guion (T-1234, decisión del dueño del 15/12: se frena al guardar, no al escribir). El portón de edición no
 * ve lo que escribe un intérprete; el freno de guardar lo compara con la lista en el repo del carril y también en un repo
 * que el carril no mide.
 * Con el carril abierto en una copia, la otra copia del trabajo no es del carril (@story-10.34, criterios 14 y 15, T-1574):
 * guardar en la del carril no cuenta los borradores de la otra, y en la otra frena sólo lo escrito con el carril abierto
 * (lo anotado, lo de fecha nueva, lo que no se puede fechar, lo preparado distinto del disco). Lo de riesgo alto de la
 * otra se decide como sin carril: el commit guarda con el aviso, y el empuje y el pedido no salen.
 * stable-data: la firma del carril es la del momento, para que el freno la lea vigente; ninguna prueba compara la hora.
 * Los borradores previos se escriben antes de abrir el carril, con una espera real: la fecha de cambio de estado de un
 * archivo no se puede atrasar.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
const saveBrake = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
// la ruta de Windows dentro del comando va con /, como la escribe un agente
const { sh, shellPath } = require('../../../../scripts/tests/lib/shell-path.js');

// el freno busca el arnés para saber qué paquetes hay: por esta variable o, si falta, en la casa de quien corre la prueba. En
// una máquina sin el arnés instalado no lo encuentra y frena los commits que tiene que medir. Se usa el de este árbol
process.env.TYCON_GUIDES_DIR = process.env.TYCON_GUIDES_DIR || path.join(SCRIPTS, '..', '..', '..');

const ENV_GIT = { ...process.env, GIT_AUTHOR_DATE: '2026-12-15T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-15T12:00:00Z' };
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: ENV_GIT, windowsHide: true }).trim();
const commitear = (dir, msg = 'x') => git(dir, '-c', 'user.email=a@example.com', '-c', 'user.name=a', 'commit', '-qm', msg);

function casa(t) {
  const c = casaDePrueba('save-brake-other-repo');
  t.after(c.limpiar);
  return { raiz: fs.realpathSync(c.repos), home: c.home };
}
function repo(raiz, nombre) {
  const origen = path.join(raiz, `${nombre}-origen.git`);
  const dir = path.join(raiz, nombre);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen], { windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true });
  git(dir, 'remote', 'add', 'origin', origen);
  fs.mkdirSync(path.join(dir, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), 'x\n');
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tests', 'viejo.test.js'), 'x\n');
  git(dir, 'add', '.');
  commitear(dir, 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  return dir;
}
function escribir(dir, rel, txt = 'x\n') {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), txt);
  return path.join(dir, rel);
}
/** Escribe como un guion: un intérprete aparte, no la herramienta de edición. */
const porGuion = (dir, rel, txt) => spawnSync(process.execPath, ['-e', 'const fs = require("fs"); fs.mkdirSync(require("path").dirname(process.argv[1]), { recursive: true }); fs.writeFileSync(process.argv[1], process.argv[2])', path.join(dir, rel), txt],
  { windowsHide: true });
function conCarril(home, sid, dir, archivo, extra = {}) {
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify({ reason: 'arreglo del combo de clientes', maxFiles: 5,
    files: [archivo], allowedFiles: [archivo], declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio',
    bases: { [dir]: { sha: git(dir, 'rev-parse', 'HEAD') } }, ...extra }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  return state;
}
const guardar = (dir, sid, home, command = 'git commit -m x') => saveBrake.decidir({ command, cwd: dir, sid, home });
const frena = (g, archivo) => Boolean(g && g.texto && g.texto.includes(archivo) && /lista/.test(g.texto));

test('@ficha-T-1234 @story-10.34 @ac-15 Guardar_EscritoPorGuionEnElRepoDelCarril_Frena', (t) => {
  const { raiz, home } = casa(t);
  const dir = repo(raiz, 'producto');
  const a = escribir(dir, 'src/a.js');
  conCarril(home, 's1', dir, a);
  porGuion(dir, 'tests/viejo.test.js', 'cambiado por un guion\n');
  git(dir, 'add', '-A');
  const g = guardar(dir, 's1', home);
  assert.ok(frena(g, path.join(dir, 'tests/viejo.test.js')), JSON.stringify(g));
});

test('@ficha-T-1234 @story-10.34 @ac-15 Guardar_CommitEnOtroRepoConLoDeUnGuion_Frena', (t) => {
  const { raiz, home } = casa(t);
  const dir = repo(raiz, 'producto');
  const otro = repo(raiz, 'vecino');
  const a = escribir(dir, 'src/a.js');
  conCarril(home, 's2', dir, a);
  // lo cambiado con seguimiento y lo nuevo preparado del otro repo, escrito por un guion
  porGuion(otro, 'tests/viejo.test.js', 'cambiado por un guion\n');
  porGuion(otro, 'src/nuevo.js', 'nuevo\n');
  git(otro, 'add', 'src/nuevo.js');
  const g = guardar(otro, 's2', home);
  assert.ok(frena(g, path.join(otro, 'src/nuevo.js')), JSON.stringify(g));
  assert.ok(g.texto.includes(path.join(otro, 'tests/viejo.test.js')), 'lo cambiado sin preparar también: un commit -a lo sube');
});

test('@ficha-T-1234 Guardar_CommitEnOtroRepoSinCambios_NoFrenaPorLaLista', (t) => {
  const { raiz, home } = casa(t);
  const dir = repo(raiz, 'producto');
  const otro = repo(raiz, 'vecino');
  conCarril(home, 's3', dir, escribir(dir, 'src/a.js'));
  const g = guardar(otro, 's3', home);
  assert.ok(!g || !g.texto || !/no están en la lista/.test(g.texto), JSON.stringify(g));
});

test('@ficha-T-1234 Guardar_OtroRepoSoloEvidencia_NoFrena', (t) => {
  const { raiz, home } = casa(t);
  const dir = repo(raiz, 'producto');
  const otro = repo(raiz, 'vecino');
  conCarril(home, 's4', dir, escribir(dir, 'src/a.js'));
  porGuion(otro, '.advisors/e.json', '{}');
  git(otro, 'add', '-f', '.advisors/e.json');
  const g = guardar(otro, 's4', home);
  assert.ok(!g || !g.texto || !/no están en la lista/.test(g.texto), JSON.stringify(g));
});

// ── T17: la otra copia del trabajo no es del carril ────────────────────────────────────────────────────────────────
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const adhocBase = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
const leerCarril = (state, sid) => JSON.parse(fs.readFileSync(path.join(state, 'adhoc', `${sid}.json`), 'utf8'));
const esperar = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return p; } };
const enBases = (carril, dir) => Object.keys(carril.bases || {}).some((k) => real(k) === real(dir));
const fueraDeLaLista = (g) => Boolean(g && g.texto && /no están en la lista|fuera de la lista/.test(g.texto));
const nombra = (g, archivo) => Boolean(g && g.texto && g.texto.includes(archivo));

/**
 * Dos copias del trabajo: la pública, con el carril abierto, y la privada, con borradores escritos antes de abrirlo: uno
 * cambiado sin preparar, uno nuevo preparado, uno de riesgo alto (una migración) preparado y uno sin seguir.
 */
function dosCopias(t, sid, antes) {
  const { raiz, home } = casa(t);
  const publica = repo(raiz, 'publica');
  const privada = repo(raiz, 'privada');
  for (const rel of ['docs/viejo.md', 'docs/seguido.md', 'docs/indice.md', 'docs/cambiado-antes.md']) escribir(privada, rel, `${rel}\n`);
  git(privada, 'add', '.');
  commitear(privada, 'base de la privada');
  git(privada, 'push', '-q', 'origin', 'main');
  git(privada, 'checkout', '-q', '-b', 'trabajo');
  escribir(privada, 'docs/cambiado-antes.md', 'borrador previo\n');
  escribir(privada, 'docs/borrador.md', 'borrador previo\n');
  escribir(privada, 'db/migrations/001.sql', 'select 1;\n');
  git(privada, 'add', 'docs/borrador.md', 'db/migrations/001.sql');
  escribir(privada, 'notas/previo.md', 'borrador previo\n');
  if (antes) antes(privada);
  // más que el margen de la regla de la fecha (2 s)
  esperar(2600);
  const a = escribir(publica, 'src/a.js');
  const state = conCarril(home, sid, publica, a);
  return { home, publica, privada, a, state, decidir: (command, cwd) => saveBrake.decidir({ command, cwd, sid, home }) };
}

test('T17 GuardarEnLaPublica_NoCuentaBorradoresDeLaPrivada @story-10.34 @ac-14 @ac-15', async (t) => {
  const e = dosCopias(t, 's17');
  const p = (r) => path.join(e.privada, r);
  const previos = ['docs/borrador.md', 'db/migrations/001.sql', 'notas/previo.md'].map(p);

  await t.test('a. una edición en la privada se anota sin traer la privada al carril', () => {
    // lo que hace on-edit.js con una edición (acá, una que se deshizo: el archivo quedó igual)
    io.anotarRutaDelCarril(e.state, 's17', p('README.md'));
    const c = leerCarril(e.state, 's17');
    assert.ok((c.rutas || []).some((f) => real(f) === real(p('README.md'))), 'la ruta queda anotada');
    assert.ok(!enBases(c, e.privada), `la privada no entra a las bases: ${JSON.stringify(c.bases)}`);
    assert.ok(!c.riesgoAlto, JSON.stringify(c.riesgoAlto));
  });

  await t.test('b. commit en la pública: guarda sin «fuera de la lista»', () => {
    git(e.publica, 'add', 'src/a.js');
    const g = e.decidir('git commit -m arreglo', e.publica);
    assert.ok(!fueraDeLaLista(g), JSON.stringify(g));
    assert.ok(!previos.some((f) => nombra(g, f)), JSON.stringify(g));
    assert.ok(!enBases(leerCarril(e.state, 's17'), e.privada));
  });

  await t.test('c. commit en la privada sólo con borradores previos: guarda, el de riesgo alto con el aviso', () => {
    const g = e.decidir('git commit -m borradores', e.privada);
    assert.ok(!g || (!g.texto && !g.pregunta), JSON.stringify(g));
    assert.ok(g && g.aviso && g.aviso.includes('001.sql'), `el aviso del riesgo alto: ${JSON.stringify(g)}`);
    const c = leerCarril(e.state, 's17');
    assert.ok(!enBases(c, e.privada), JSON.stringify(c.bases));
    assert.ok(!c.riesgoAlto, JSON.stringify(c.riesgoAlto));
    commitear(e.privada, 'borradores');
  });

  await t.test('d. el empuje y el pedido de la privada con lo de riesgo alto no salen', () => {
    for (const command of ['git push -u origin trabajo', 'gh pr create --fill']) {
      const g = e.decidir(command, e.privada);
      assert.ok(g && g.texto && /NO SALE/.test(g.texto) && g.texto.includes('001.sql'), `${command}: ${JSON.stringify(g)}`);
      assert.ok(!/allow-foreign-save/.test(g.texto), command);
    }
    assert.ok(!enBases(leerCarril(e.state, 's17'), e.privada));
  });

  await t.test('e. el comando con los dos repos no saca lo de riesgo alto; con dudas, el riesgo de la privada frena sin traerla', () => {
    const dosRepos = ['git', '-C', shellPath(e.publica), 'commit', '-m', 'arreglo', '&&', 'git', '-C', shellPath(e.privada), 'push', '-u', 'origin', 'trabajo'].join(' ');
    const g = e.decidir(dosRepos, e.publica);
    assert.ok(g && g.texto && /NO SALE/.test(g.texto) && g.texto.includes('001.sql'), JSON.stringify(g));
    const u = e.decidir('eval "$GUARDAR"', e.privada);
    assert.ok(u && (u.texto || u.pregunta), `un comando que no se lee no guarda solo: ${JSON.stringify(u)}`);
    // la rama de las dudas del riesgo: la medida trae la privada, como hoy con un comando que no se lee
    const carril = leerCarril(e.state, 's17');
    const m = adhocBase.medirLoPropio(carril, { repos: [e.publica, e.privada] });
    const r = saveBrake.frenoDelRiesgo(carril, 's17', e.home, [e.publica, e.privada], { medida: m, registrar: true });
    assert.ok(r && r.texto && r.texto.includes('001.sql'), JSON.stringify(r));
    assert.ok(!/allow-foreign-save/.test(r.texto));
    const despues = leerCarril(e.state, 's17');
    assert.ok(!enBases(despues, e.privada), JSON.stringify(despues.bases));
    assert.ok(!despues.riesgoAlto, JSON.stringify(despues.riesgoAlto));
  });

  await t.test('f. en la privada, lo escrito con el carril abierto frena y se nombra; los borradores previos no', () => {
    porGuion(e.privada, 'docs/cambiado-antes.md', 'cambiado por un guion con el carril abierto\n');
    porGuion(e.privada, 'src/nuevo.js', 'nuevo, sin seguir\n');
    escribir(e.privada, 'db/migrations/002.sql', 'select 2;\n');
    io.anotarRutaDelCarril(e.state, 's17', p('db/migrations/002.sql'));
    const c = leerCarril(e.state, 's17');
    assert.ok(!enBases(c, e.privada) && !c.riesgoAlto, `la edición de riesgo alto de la privada no marca el carril: ${JSON.stringify(c)}`);
    fs.unlinkSync(p('docs/viejo.md'));
    git(e.privada, 'rm', '-q', '--cached', 'docs/seguido.md');
    const blob = execFileSync('git', ['-C', e.privada, 'hash-object', '-w', '--stdin'], { input: 'sólo en el índice\n', encoding: 'utf8' }).trim();
    git(e.privada, 'update-index', '--cacheinfo', `100644,${blob},docs/indice.md`);
    const escritos = ['docs/cambiado-antes.md', 'src/nuevo.js', 'db/migrations/002.sql', 'docs/viejo.md', 'docs/seguido.md', 'docs/indice.md'];
    if (process.platform !== 'win32') {
      // un enlace nuevo a un archivo viejo: la fecha que cuenta es la del enlace
      fs.symlinkSync(p('notas/previo.md'), p('docs/enlace.md'));
      escritos.push('docs/enlace.md');
    }
    // un commit que no sube lo sin seguir no lo cuenta: lo nuevo sin seguir y el enlace no se nombran
    const solo = e.decidir('git commit -m solo', e.privada);
    assert.ok(fueraDeLaLista(solo) && nombra(solo, p('docs/cambiado-antes.md')), JSON.stringify(solo));
    assert.ok(!nombra(solo, p('src/nuevo.js')) && !nombra(solo, p('docs/enlace.md')), `lo sin seguir no sube: ${solo.texto}`);
    const g = e.decidir('git add -A && git commit -m todo', e.privada);
    assert.ok(fueraDeLaLista(g), JSON.stringify(g));
    for (const r of escritos) assert.ok(nombra(g, p(r)), `nombra ${r}: ${g.texto}`);
    assert.ok(!nombra(g, p('notas/previo.md')), `no nombra el borrador previo: ${g.texto}`);
  });

  await t.test('g. con lo escrito en la privada, commit en la pública: guarda igual', () => {
    const g = e.decidir('git commit -m arreglo', e.publica);
    assert.ok(!fueraDeLaLista(g), JSON.stringify(g));
    assert.ok(!enBases(leerCarril(e.state, 's17'), e.privada));
  });
});

test('T17 GuardarEnLaPublica_NoCuentaBorradoresDeLaPrivada, el carril espera sus revisores @story-10.34 @ac-15', (t) => {
  const e = dosCopias(t, 's17b');
  // el carril de la pública con su marca de riesgo alto y sin constancias
  const auth = escribir(e.publica, 'src/auth/login.js');
  conCarril(e.home, 's17b', e.publica, auth, { rutas: [auth], riesgoAlto: { regla: 'rutas-sensibles', archivo: auth, motivo: 'de prueba', ts: new Date().toISOString() } });
  commitear(e.privada, 'borradores');
  const g = e.decidir('git push -u origin trabajo', e.privada);
  assert.ok(g && g.texto && /NO SALE/.test(g.texto) && g.texto.includes('001.sql'), JSON.stringify(g));
  assert.ok(!/allow-foreign-save/.test(g.texto), 'no se ofrece el click del guardado ajeno');
  assert.ok(!enBases(leerCarril(e.state, 's17b'), e.privada));
});

test('T17 GuardarEnLaPublica_NoCuentaBorradoresDeLaPrivada, con la maqueta en la privada @story-10.34 @ac-14', (t) => {
  const e = dosCopias(t, 's17c');
  // la maqueta vive en la otra copia: esa copia entera no pasa a ser del carril
  const maqueta = escribir(e.privada, 'docs/maqueta.html', '<p>maqueta</p>\n');
  conCarril(e.home, 's17c', e.publica, e.a, { mockup: { file: maqueta, at: new Date().toISOString() } });
  git(e.publica, 'add', 'src/a.js');
  const g = e.decidir('git commit -m arreglo', e.publica);
  assert.ok(!fueraDeLaLista(g), JSON.stringify(g));
  assert.ok(!enBases(leerCarril(e.state, 's17c'), e.privada));
});

// 🔴 Falla con: con dos carriles, un comando que guardaba en uno y en un repo de ninguno lo decidía sólo el carril
// tocado: lo que el otro carril frenaba en ese repo salía pegado al commit del primero (revisión de la B4)
test('GuardadoMixto_CarrilYRepoDeNinguno_DecideElMasEstricto @story-10.34', (t) => {
  const { raiz, home } = casa(t);
  const repoA = repo(raiz, 'copia-a');
  const repoB = repo(raiz, 'copia-b');
  const repoX = repo(raiz, 'ajeno');
  // el archivo de X es de antes de los carriles: sólo lo frena el carril que lo anotó (B)
  const enX = escribir(repoX, 'docs/escrito-por-b.md');
  git(repoX, 'add', 'docs/escrito-por-b.md');
  esperar(2600);
  // los archivos de los carriles no son código: el commit de A solo guarda sin pedir pruebas
  const a = escribir(repoA, 'docs/a.md');
  const state = conCarril(home, 's1034mx', repoA, a, { cwd: repoA });
  const b = escribir(repoB, 'docs/b.md');
  const ts = new Date().toISOString();
  const archivoB = path.join(state, 'adhoc', 'trabajos', 's1034mx', 'bbbbbbbbbbbb.json');
  fs.mkdirSync(path.dirname(archivoB), { recursive: true });
  fs.writeFileSync(archivoB, JSON.stringify({ reason: 'arreglo del combo en la copia B', maxFiles: 5, files: [b], allowedFiles: [b], rutas: [enX], cwd: repoB,
    declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio', bases: { [repoB]: { sha: git(repoB, 'rev-parse', 'HEAD') } } }));
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: 's1034mx' })}\n`);
  assert.equal(io.carrilesQueLleva(state, 's1034mx').carriles.length, 2);
  git(repoA, 'add', 'docs/a.md');
  const decidir = (command) => saveBrake.decidir({ command, cwd: repoA, sid: 's1034mx', home });
  const [rutaA, rutaX] = [shellPath(repoA), shellPath(repoX)];
  const soloA = decidir(['git', '-C', rutaA, 'commit', '-m', 'a'].join(' '));
  assert.ok(!soloA || !soloA.texto, `el commit de A solo guarda: ${JSON.stringify(soloA)}`);
  const soloX = decidir(['git', '-C', rutaX, 'commit', '-m', 'x'].join(' '));
  assert.ok(soloX && soloX.texto && soloX.texto.includes(enX), `el commit de X solo lo frena B: ${JSON.stringify(soloX)}`);
  const mixto = decidir(['git', '-C', rutaA, 'commit', '-m', 'a', '&&', 'git', '-C', rutaX, 'commit', '-m', 'x'].join(' '));
  assert.ok(mixto && mixto.texto && mixto.texto.includes(enX), `pegado al commit de A, frena igual: ${JSON.stringify(mixto)}`);
});

/**
 * Una sesión con dos carriles firmados (el primero en `productoA`, el otro en `productoB`), cada uno esperando sus
 * revisores por una migración de riesgo alto, y un commit preparado en un tercer repo, de ninguno. `soloA`: sin el de B.
 */
function dosCarrilesYUnAjeno(t, sid, { soloA = false } = {}) {
  const c = casaDePrueba('save-brake-other-repo');
  t.after(c.limpiar);
  const raiz = fs.realpathSync(c.repos);
  const { home } = c;
  // el freno lee los ganchos y la configuración de git de la máquina para ofrecer el click: los de la casa de prueba
  const antes = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
  process.env.GIT_CONFIG_GLOBAL = c.gitconfig;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  t.after(() => { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const ts = new Date().toISOString();
  fs.appendFileSync(path.join(state, 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: sid })}\n`);
  const carrilEn = (prod, numero) => {
    const mig = escribir(prod, 'db/migrations/001.sql', 'select 1;\n');
    io.writeAdhoc(state, numero, { reason: `arreglo en ${path.basename(prod)}`, maxFiles: 5, files: [], declaredAt: ts, lastTouch: ts, firmadaEn: ts, cwd: prod,
      rutas: [mig], bases: { [prod]: adhocBase.traerBase(prod) }, riesgoAlto: { regla: 'porton-instalador-migracion', archivo: mig, motivo: 'de prueba', ts } });
  };
  const prodA = repo(raiz, 'productoA');
  const prodB = repo(raiz, 'productoB');
  carrilEn(prodA, sid);
  const numB = io.carrilDeLaCopia(state, sid, prodB).numero;
  if (!soloA) carrilEn(prodB, numB);
  const ajeno = repo(raiz, 'ajeno');
  escribir(ajeno, 'docs/constancia.md', 'ok\n');
  git(ajeno, 'add', '.');
  const decidir = () => saveBrake.decidir({ command: 'git commit -m constancia', cwd: ajeno, sid, home });
  // el click, como lo anota `adhoc allow-foreign-save`: el permiso con la huella del pedido del carril
  const darClick = (numero) => {
    const p = io.carrilVigente(state, numero).guardadoAjeno;
    fs.writeFileSync(fa.permisoPath(state, numero), JSON.stringify({ huella: p.huella, comando: p.comando, cwd: p.cwd, repo: p.repo, via: 'click', by: sid, at: new Date().toISOString() }));
  };
  const hayPermiso = (numero) => fs.existsSync(fa.permisoPath(state, numero));
  const pedido = (numero) => io.carrilVigente(state, numero).guardadoAjeno;
  return { state, prodA, prodB, numB, ajeno, decidir, darClick, hayPermiso, pedido };
}
const fa = require(path.join(SCRIPTS, 'lib', 'adhoc-foreign-save.js'));

// 🔴 Falla con: con dos carriles y un guardado de ninguno, cada carril se decidía con sus efectos: el click de uno se
// gastaba aunque frenara el otro, y los dos anotaban su pedido. Siguiendo el freno (un click, repetir) nunca pasaba
// (pase de la B4)
test('DosCarriles_GuardadoAjeno_ElClickNoSeGastaSiFrenaElOtro @story-10.34', (t) => {
  const e = dosCarrilesYUnAjeno(t, 's1034gaj');
  const primero = e.decidir();
  assert.ok(primero && primero.texto && /allow-foreign-save/.test(primero.texto), JSON.stringify(primero));
  assert.ok(e.pedido('s1034gaj'), 'el pedido queda en el carril que frena (A)');
  assert.ok(!e.pedido(e.numB), 'el otro carril no anota su pedido');
  e.darClick('s1034gaj');
  const segundo = e.decidir();
  assert.ok(segundo && segundo.texto && /allow-foreign-save/.test(segundo.texto), `frena por el de B: ${JSON.stringify(segundo)}`);
  assert.ok(e.hayPermiso('s1034gaj'), 'el click de A no se gasta: la decisión frenó');
  assert.ok(e.pedido(e.numB), 'ahora el pedido queda en B');
  e.darClick(e.numB);
  const tercero = e.decidir();
  assert.ok(!tercero || !tercero.texto, `con los dos clicks pasa: ${JSON.stringify(tercero)}`);
  assert.ok(!e.hayPermiso('s1034gaj') && !e.hayPermiso(e.numB), 'al pasar se gastan los dos');
});

// 🔴 Falla con: con dos carriles, el freno del guardado ajeno decía `adhoc allow-foreign-save` sin `--repo`: corrido desde
// el repo del guardado (de ninguno), el comando y el cuadro de la firma no encontraban el carril del pedido (pase de la B4)
test('DosCarriles_GuardadoAjeno_ElPedidoDiceLaCopiaDeSuCarril @story-10.34', (t) => {
  const e = dosCarrilesYUnAjeno(t, 's1034gar');
  const g = e.decidir();
  assert.ok(g && g.texto, JSON.stringify(g));
  const m = /allow-foreign-save --repo '([^']+)'/.exec(g.texto);
  assert.ok(m, `el pedido trae --repo: ${g.texto}`);
  const el = io.carrilDeLaSesion(e.state, 's1034gar', { cwd: m[1] });
  assert.ok(el && el.carril && el.carril.guardadoAjeno, `con esa copia se encuentra el carril del pedido: ${m[1]}`);
});

test('UnCarril_GuardadoAjeno_ElPedidoSigueSinRepo @story-10.34', (t) => {
  const uno = dosCarrilesYUnAjeno(t, 's1034gas', { soloA: true });
  const g = uno.decidir();
  assert.ok(g && g.texto && /allow-foreign-save/.test(g.texto), JSON.stringify(g));
  assert.doesNotMatch(g.texto, /allow-foreign-save --repo/, 'con un solo carril, como siempre');
});

// 🔴 Falla con: con dos carriles, el freno de datos quedaba en el carril del commit pero su mensaje pedía
// `adhoc allow-data-change` sin --repo: desde la carpeta de la sesión no encontraba el freno (pase de la B4)
test('DosCarriles_FrenoDeDatos_ElPedidoNombraLaCopiaDelCarril @story-10.34', (t) => {
  const { raiz, home } = casa(t);
  const repoA = repo(raiz, 'copia-a');
  const repoB = repo(raiz, 'copia-b');
  const a = escribir(repoA, 'docs/a.md');
  const state = conCarril(home, 's1034fd', repoA, a, { cwd: repoA });
  const b = escribir(repoB, 'src/b.js');
  const ts = new Date().toISOString();
  const numeroB = io.carrilDeLaCopia(state, 's1034fd', repoB).numero;
  const carrilB = { reason: 'arreglo del combo en la copia B', maxFiles: 5, files: [b], allowedFiles: [b], cwd: repoB, declaredAt: ts, lastTouch: ts, firmadaEn: ts, datos: 'sin-cambio' };
  io.writeAdhoc(state, numeroB, carrilB);
  // una señal fuerte, como la deja la búsqueda de señales de datos
  const medir = () => ({ hallazgos: [{ id: 'filtro-de-dueno', strength: 'strong', repo: repoB, file: 'src/b.js', line: 1, says: 'cambia un filtro de dueño', texto: 'where owner' }], avisos: [], fallas: [] });
  const r = saveBrake.frenoDeDatos(carrilB, 's1034fd', home, [repoB], { medir, numero: numeroB });
  assert.ok(r && r.texto, JSON.stringify(r));
  const m = /allow-data-change --repo '([^']+)'/.exec(r.texto);
  assert.ok(m, `el pedido trae --repo: ${r.texto}`);
  const el = io.carrilDeLaSesion(state, 's1034fd', { cwd: m[1] });
  assert.ok(el && el.carril && el.carril.frenoDatos, `con esa copia se encuentra el carril del freno: ${m[1]}`);
  // con un solo carril, como siempre
  io.borrarCarril(state, 's1034fd');
  const uno = saveBrake.frenoDeDatos(carrilB, 's1034fd', home, [repoB], { medir, numero: numeroB });
  assert.doesNotMatch(uno.texto, /allow-data-change --repo/);
});

test('T17 GuardarEnLaPublica_NoCuentaBorradoresDeLaPrivada, lo sin seguir que sube cualquier add @story-10.34 @ac-15', (t) => {
  const e = dosCopias(t, 's17d');
  // un guion escribe en la privada con el carril abierto: nuevo, sin seguir y fuera de la lista
  porGuion(e.privada, 'src/nuevo.js', 'nuevo\n');
  // la privada nombrada por un enlace (como /tmp en mac): el add la sube igual
  const enlace = path.join(path.dirname(e.privada), 'enlace-a-la-privada');
  fs.symlinkSync(e.privada, enlace);
  const casos = [
    ['git add src/nuevo.js && git commit -m x', enlace],
    ['git add src && git commit -m x', enlace],
    ['git add -Av && git commit -m x', e.privada],
    ['git add -fA && git commit -m x', e.privada],
    ['git add --al && git commit -m x', e.privada],
    ['git stage -A && git commit -m x', e.privada],
    [sh`git -C ${enlace} add src/nuevo.js && git -C ${enlace} commit -m x`, e.publica],
    // otro programa en el mismo comando (un guion, xargs, un alias) puede subirlo: cuenta
    ['node -e 1 && git commit -m x', e.privada],
  ];
  for (const [command, cwd] of casos) {
    const g = e.decidir(command, cwd);
    assert.ok(fueraDeLaLista(g) && nombra(g, path.join('src', 'nuevo.js')), `${command}: ${JSON.stringify(g)}`);
  }
  // un commit solo no sube lo sin seguir
  const solo = e.decidir('git commit -m x', e.privada);
  assert.ok(!nombra(solo, path.join('src', 'nuevo.js')), JSON.stringify(solo));
});

test('T17 GuardarEnLaPublica_NoCuentaBorradoresDeLaPrivada, la baja preparada de un ignorado @story-10.34 @ac-15', (t) => {
  const e = dosCopias(t, 's17e2', (privada) => {
    escribir(privada, 'cfg/local.json', '{}\n');
    git(privada, 'add', 'cfg/local.json');
    commitear(privada, 'la config');
    escribir(privada, '.gitignore', 'cfg/\n');
    git(privada, 'add', '.gitignore');
    commitear(privada, 'la config se ignora');
  });
  // con el carril abierto, se da de baja del índice un archivo viejo que ahora está ignorado
  git(e.privada, 'rm', '-q', '--cached', 'cfg/local.json');
  const g = e.decidir('git commit -m x', e.privada);
  assert.ok(fueraDeLaLista(g) && nombra(g, path.join('cfg', 'local.json')), JSON.stringify(g));
});

test('T17 GuardarEnLaPublica_NoCuentaBorradoresDeLaPrivada, una carpeta que empieza con dos puntos @story-10.34 @ac-14', (t) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'lista-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const ido = path.join(d, 'ido');
  // una copia retirada: su archivo de la lista vive en «..raro», adentro de la copia, y sigue siendo de su base
  const r = adhocBase.reposDeLaLista({ allowedFiles: [path.join(ido, '..raro', 'b.js')], bases: { [ido]: { sha: 'abc' } } });
  assert.deepStrictEqual(r && r.repos, [ido]);
  assert.strictEqual(adhocBase.reposDeLaLista({ allowedFiles: [path.join(d, 'otro', 'b.js')], bases: { [ido]: { sha: 'abc' } } }), null);
});

// ── T-1806: la sesión parada en la otra copia guarda la del carril ─────────────────────────────────────────────────
// El caso del 20/12 (10.36 C): la sesión está parada en la privada, el carril se abrió con la lista de la pública, y la
// rama privada trae evidencia ya commiteada que main no tiene, más una edición anotada con el carril abierto. El commit
// de la pública, con el `cd` y un `;` que deja la carpeta en duda, no cuenta lo de la privada: el carril y el freno de
// guardar miden los repos de la lista, no el de la carpeta de la sesión.
test('@ficha-T-1806 GuardarEnLaPublica_SesionParadaEnLaPrivada_NoCuentaLaRamaPrivada', (t) => {
  const { raiz, home } = casa(t);
  const publica = repo(raiz, 'publica');
  const privada = repo(raiz, 'privada');
  git(privada, 'checkout', '-q', '-b', 'trabajo');
  const evidencia = ['e1', 'e2', 'e3'].map((n) => escribir(privada, `.advisors/dod-runtime/salidas/${n}.txt`, `${n}\n`));
  git(privada, 'add', '-f', '.advisors');
  commitear(privada, 'la evidencia de la tanda anterior');
  const editada = escribir(privada, 'README.md', 'editado con el carril abierto\n');
  // un archivo que no es código: el carril no pide corrida de pruebas, y el commit tiene que guardar
  const a = escribir(publica, 'docs/a.md');
  conCarril(home, 's1806', publica, a, { cwd: publica, rutas: [a, editada] });
  const comandos = [
    sh`cd ${publica} && git status --short | head; git add docs/a.md && git commit -q -m arreglo`,
    sh`git -C ${publica} add docs/a.md && git -C ${publica} commit -q -m arreglo`,
  ];
  for (const command of comandos) {
    const g = saveBrake.decidir({ command, cwd: privada, sid: 's1806', home });
    assert.ok(!fueraDeLaLista(g), `${command}: ${JSON.stringify(g)}`);
    // guarda: ningún freno del carril (ni el tope, la lista, la pantalla, los datos o el riesgo) lo para ni pregunta
    assert.ok(!g || (!g.texto && !g.pregunta), `${command}: ${JSON.stringify(g)}`);
    for (const f of [...evidencia, editada]) assert.ok(!nombra(g, f), `${command}: nombra ${f}: ${JSON.stringify(g)}`);
  }
});
