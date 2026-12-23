'use strict';
/**
 * save-brake-high-risk-outside.test.js — fuera de una ejecución y sin un camino corto vigente, lo que lleva una ruta de
 * riesgo alto no sale de la máquina (T-1102, opción D del dueño). Con un carril abierto, el freno ya pide los revisores y
 * el pase; sin carril, o con el carril vencido, el empuje sólo preguntaba, y en una pestaña que no pide permisos (bypass)
 * la ventana se aprobaba sola. Tres casos reales del 13/12: Guazu8 sin carril (T-1067), Guazu9 con el carril vencido
 * (T-1071) y Francescoli-7 sin carril (T-1105), los tres sobre scripts/hooks/prod-access-guard.js.
 *
 * El commit de la rama de trabajo guarda, con un aviso: el trabajo queda a salvo en la máquina. El empuje y el pedido que
 * llevan la ruta, sin carril vigente, no salen, en ningún modo.
 *
 * Laboratorio por caso: una HOME vacía con la carpeta del estado, un repo con su `origin` (un repo desnudo local) y una
 * rama de trabajo. El gancho corre como lo corre Claude Code, con el evento por la entrada. La ruta de riesgo alto del
 * laboratorio es de producción (`scripts/production/…`), que es de riesgo alto en cualquier repo.
 *
 * stable-data: la hora del carril vencido se arma restando 7 h al reloj, contra un vencimiento de 6 h.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
process.env.TYCON_PACKS_DEFAULT = 'all';
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
const HOOK = path.join(SCRIPTS, 'on-pre-commit.js');
const BRAKE = () => require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const SID = 'ses-riesgo-alto';
const RAMA = 'wt/la-rama';
const RIESGO = path.join('scripts', 'production', 'consulta.js');
const FRENA = /riesgo alto/i;
const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.invalid', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.invalid',
  GIT_AUTHOR_DATE: '2026-12-13T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-13T10:00:00Z' };
const sinSesion = (env) => Object.fromEntries(Object.keys(env)
  .filter((k) => !/^(CLAUDE_CODE_SESSION_ID|TYCON_SESSION_ID|CODEX_SESSION_ID|NODE_TEST_CONTEXT|GIT_INDEX_FILE)$/.test(k))
  .map((k) => [k, env[k]]));

function git(dir, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV, GIT_CONFIG_NOSYSTEM: '1' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function escribir(repo, rel, texto) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), texto);
}
// el freno es de los repos del arnés (orden del dueño, 23/12): el repo del laboratorio lo es por su remoto, con una
// identidad inventada en la variable de identidades, y el empuje va al repo desnudo local (`pushurl`). Sin `url`, un
// producto, con `origin` en el repo desnudo
const ARNES = 'https://github.com/equipo-de-prueba/arnes-de-prueba';
process.env.TYCON_HARNESS_IDENTITIES = ARNES;
function lab(t, { url = ARNES } = {}) {
  const casa = casaDePrueba('riesgo-alto');
  t.after(casa.limpiar);
  const home = fs.realpathSync(casa.home);
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const repos = fs.realpathSync(casa.repos);
  const repo = path.join(repos, 'repo');
  const origen = path.join(repos, 'origen.git');
  fs.mkdirSync(repo);
  spawnSync('git', ['-c', 'maintenance.auto=false', 'init', '-q', '--bare', origen]);
  git(repo, 'init', '-q', '-b', 'main');
  escribir(repo, 'app.js', 'module.exports = 1;\n');
  escribir(repo, RIESGO, 'module.exports = "consulta";\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'el primer commit del laboratorio');
  git(repo, 'remote', 'add', 'origin', url || origen);
  if (url) git(repo, 'remote', 'set-url', '--push', 'origin', origen);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  git(repo, 'switch', '-q', '-c', RAMA);
  git(repo, 'push', '-q', '-u', 'origin', RAMA);
  return { home, repo, origen, env: casa.env };
}
const estado = (h) => path.join(h, '.claude', '.tycon-pipeline');
const decide = (L, command) => BRAKE().decidir({ command, cwd: L.repo, sid: SID, home: L.home });
/** La ruta de riesgo alto cambiada y commiteada en la rama de trabajo. */
function commitDeRiesgo(L) {
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  git(L.repo, 'add', RIESGO);
  git(L.repo, 'commit', '-q', '-m', 'cambiar la consulta');
}
/** El carril firmado como lo deja `marker.js adhoc set`, tocado por última vez en `lastTouch`. */
function carril(L, lastTouch) {
  fs.mkdirSync(path.join(estado(L.home), 'adhoc'), { recursive: true });
  fs.writeFileSync(path.join(estado(L.home), 'adhoc', `${SID}.json`), JSON.stringify({
    reason: 'el arreglo de la consulta', maxFiles: 5, files: [], declaredAt: lastTouch, lastTouch, firmadaEn: lastTouch,
  }));
  fs.appendFileSync(path.join(estado(L.home), 'gates.log'), `${JSON.stringify({ name: 'adhoc-lane-signed', status: 'ok', destino: SID, ts: lastTouch })}\n`);
}
function gancho(L, command, modo) {
  const ev = { session_id: SID, tool_name: 'Bash', tool_input: { command }, cwd: L.repo, ...(modo ? { permission_mode: modo } : {}) };
  const r = spawnSync(process.execPath, [HOOK], {
    cwd: L.repo, input: JSON.stringify(ev), encoding: 'utf8', timeout: 60000,
    env: { ...sinSesion(L.env), ...GIT_ENV, TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off', TYCON_HARNESS_IDENTITIES: ARNES },
  });
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') };
}
const frena = (d, que) => {
  assert.ok(d && d.texto, `${que}: no sale (${JSON.stringify(d)})`);
  assert.match(d.texto, FRENA, que);
  assert.ok(d.texto.includes('consulta.js'), `${que}: nombra la ruta`);
};

// T1 SinCarril_RiesgoAltoNoSale @T-1102
// 🔴 Falla con: el freno de guardar que fuera de una ejecución y sin carril sólo pregunta por el empuje: una ruta de
// riesgo alto sale de la máquina sin revisores, sin pase y, en bypass, sin el click de una persona (T-1067, T-1105).
test('T1 SinCarril_RiesgoAltoNoSale @T-1102', (t) => {
  const L = lab(t);
  commitDeRiesgo(L);
  for (const cmd of ['git push', `git push -u origin ${RAMA}`, 'git push origin HEAD', 'git status && git push',
    'gh pr create --fill', 'gh pr create --draft --fill', 'gh pr merge --squash']) frena(decide(L, cmd), cmd);
  // un empuje de prueba no manda nada: no se frena
  const prueba = decide(L, `git push --dry-run origin ${RAMA}`);
  assert.ok(!prueba || !prueba.texto, JSON.stringify(prueba));
  // lo ya empujado no vuelve a salir con el empuje (T-1466): el empuje mide los commits que el remoto no tiene. El pedido
  // sí: lo que sale en el pedido es todo lo que la rama le trae a main
  git(L.repo, 'push', '-q', 'origin', RAMA);
  const yaEmpujada = decide(L, 'git push');
  assert.ok(!yaEmpujada || !yaEmpujada.texto, JSON.stringify(yaEmpujada));
  frena(decide(L, 'gh pr create --fill'), 'el pedido de la rama ya empujada');
});

// T6 SinCarril_CommitYEmpujeJuntos_NoSale @T-1102
// 🔴 Falla con: un freno que mide el empuje antes de que corra el commit del mismo comando: `git add -A && git commit
// && git push`, la forma más común de guardar y empujar, sale sin carril (Fable).
test('T6 SinCarril_CommitYEmpujeJuntos_NoSale @T-1102', (t) => {
  const L = lab(t);
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  for (const cmd of ['git add -A && git commit -m x && git push', 'git commit -am x && git push',
    'git add -A && git commit -m x && git push && gh pr create --fill']) frena(decide(L, cmd), cmd);
  // un archivo nuevo, que git todavía no sigue, también sale con el `add`
  const nuevo = path.join('scripts', 'production', 'nueva.js');
  git(L.repo, 'checkout', '-q', '--', RIESGO);
  escribir(L.repo, nuevo, 'module.exports = "nueva";\n');
  const d = decide(L, 'git add -A && git commit -m x && git push');
  assert.ok(d && d.texto && d.texto.includes('nueva.js'), JSON.stringify(d));
  // el `add` de una carpeta, o con un comodín, lleva lo que hay adentro (Fable)
  for (const cmd of ['git add scripts/ && git commit -m x && git push', 'git add scripts && git commit -m x && git push',
    'git add *.js scripts/* && git commit -m x && git push']) {
    const e = decide(L, cmd);
    assert.ok(e && e.texto && e.texto.includes('nueva.js'), `${cmd}: ${JSON.stringify(e)}`);
  }
  // lo que el commit no lleva no cuenta: sólo `app.js` preparado, con la ruta de riesgo sin seguir al lado (Fable)
  escribir(L.repo, 'app.js', 'module.exports = 3;\n');
  for (const cmd of ['git add app.js && git commit -m x && git push', 'git commit -m x && git push']) {
    if (cmd.startsWith('git commit')) git(L.repo, 'add', 'app.js');
    const e = decide(L, cmd);
    assert.ok(e && !e.texto, `${cmd}: ${JSON.stringify(e)}`);
  }
});

// T8 SinCarril_MergeAntesDelEmpuje_NoSale @T-1102
// 🔴 Falla con: un freno que mide el empuje con la rama de antes del comando: un `merge` o un cambio de rama en el mismo
// comando trae la ruta de riesgo alto y sale sin carril (Fable).
test('T8 SinCarril_MergeAntesDelEmpuje_NoSale @T-1102', (t) => {
  const L = lab(t);
  commitDeRiesgo(L);
  git(L.repo, 'switch', '-q', 'main');
  for (const cmd of [`git merge ${RAMA} && git push origin main`, `git switch ${RAMA} && git push`,
    `git checkout main && git merge --no-ff ${RAMA} && git push origin main`]) frena(decide(L, cmd), cmd);
  // traer main antes de empujar no trae nada propio
  git(L.repo, 'switch', '-q', RAMA);
  git(L.repo, 'reset', '-q', '--hard', 'main');
  const d = decide(L, 'git pull --rebase && git merge origin/main && git push');
  assert.ok(!d || !d.texto, JSON.stringify(d));
});

// T7 SinCarril_RamaConSubcomando_MideLaActual @T-1102
// 🔴 Falla con: un freno que no sabe medir la rama escrita con `$(…)` y frena el empuje sin riesgo alto (Fable).
test('T7 SinCarril_RamaConSubcomando_MideLaActual @T-1102', (t) => {
  const L = lab(t);
  escribir(L.repo, 'app.js', 'module.exports = 2;\n');
  git(L.repo, 'add', 'app.js');
  git(L.repo, 'commit', '-q', '-m', 'cambiar la app');
  for (const cmd of ['git push -u origin "$(git branch --show-current)"', 'git push origin $(git rev-parse --abbrev-ref HEAD)']) {
    const d = decide(L, cmd);
    assert.ok(!d || !d.texto, `${cmd}: ${JSON.stringify(d)}`);
  }
  commitDeRiesgo(L);
  frena(decide(L, 'git push -u origin "$(git branch --show-current)"'), 'con la ruta de riesgo alto');
});

// T2 CarrilVencido_RiesgoAltoNoSale @T-1102
// 🔴 Falla con: un carril vencido que se lee como «no hay carril» y deja salir el empuje con una pregunta: la firma de
// hace horas no cubre lo que sale ahora (T-1071).
test('T2 CarrilVencido_RiesgoAltoNoSale @T-1102', (t) => {
  const L = lab(t);
  carril(L, new Date(Date.now() - 7 * 3600 * 1000).toISOString());
  commitDeRiesgo(L);
  frena(decide(L, `git push -u origin ${RAMA}`), 'con el carril vencido');
});

// T3 Bypass_RiesgoAltoNoSale @T-1102
// 🔴 Falla con: un freno que, sin carril, sólo abre la ventana de permiso: en una pestaña que no pide permisos la
// ventana se aprueba sola, y la pestaña cuenta como el sí de una persona.
test('T3 Bypass_RiesgoAltoNoSale @T-1102', (t) => {
  const L = lab(t);
  commitDeRiesgo(L);
  const antes = git(L.repo, 'ls-remote', L.origen, RAMA);
  for (const modo of ['bypassPermissions', 'default']) {
    const r = gancho(L, `git push origin ${RAMA}`, modo);
    assert.strictEqual(r.status, 2, `${modo}: frena: ${r.stdout} ${r.stderr}`);
    assert.match(r.stderr, FRENA, modo);
  }
  assert.strictEqual(git(L.repo, 'ls-remote', L.origen, RAMA), antes, 'el gancho no empuja');
});

// T4 SinCarril_ElCommitGuardaConAviso @T-1102
// 🔴 Falla con: un freno que frena el commit de la rama de trabajo (el trabajo de la noche queda sin guardar en una copia
// que se puede borrar), o uno que lo guarda callado: quien commitea no se entera de que el empuje no va a salir.
test('T4 SinCarril_ElCommitGuardaConAviso @T-1102', (t) => {
  const L = lab(t);
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  git(L.repo, 'add', RIESGO);
  const d = decide(L, 'git commit -m "cambiar la consulta"');
  assert.ok(d && !d.texto && !d.pregunta, JSON.stringify(d));
  assert.match(String(d.aviso), FRENA);
  assert.ok(String(d.aviso).includes('consulta.js'), 'nombra la ruta');
  // lo que `-a` suma al commit también avisa, aunque no esté preparado
  git(L.repo, 'reset', '-q');
  assert.match(String((decide(L, 'git commit -am "cambiar la consulta"') || {}).aviso), FRENA, 'git commit -am');
  // la ruta cambiada sin preparar no va en `git commit -m`: sin aviso
  escribir(L.repo, 'app.js', 'module.exports = 2;\n');
  git(L.repo, 'add', 'app.js');
  const d2 = decide(L, 'git commit -m "cambiar la app"');
  assert.ok(!d2 || (!d2.texto && !d2.aviso), JSON.stringify(d2));
  const r = gancho(L, 'git commit -m "cambiar la app"', 'bypassPermissions');
  assert.strictEqual(r.status, 0, r.stderr);
});

// T5 SinCarril_LoDemasComoSiempre @T-1102
// 🔴 Falla con: un freno que frena todo empuje fuera de una ejecución, o uno que cuenta una ruta de riesgo alto de main
// (no la trae la rama): el empuje sin riesgo alto sigue preguntando, como siempre.
test('T5 SinCarril_LoDemasComoSiempre @T-1102', (t) => {
  const L = lab(t);
  escribir(L.repo, 'app.js', 'module.exports = 2;\n');
  git(L.repo, 'add', 'app.js');
  git(L.repo, 'commit', '-q', '-m', 'cambiar la app');
  const d = decide(L, `git push -u origin ${RAMA}`);
  assert.ok(d && d.pregunta && !d.texto, JSON.stringify(d));
  assert.match(d.pregunta, /¿EMPUJO\?/);
});

// ── En un producto, como antes del 14/12 (orden del dueño, 23/12): este freno es de los repos del arnés ──

/** Lo que decidía el freno antes del 14/12 sin camino corto: la decisión de afuera, sin el freno de lo que sale. */
const comoAntes = (L, command) => BRAKE().decidirFuera({ command, cwd: L.repo, home: L.home, comoAntesEnUnProducto: true });
const MIGRACION = path.join('db', 'migrations', '002_columna.sql');
const DATOS = path.join('Herramientas', 'altas', '1-altas.sql');
function commitDe(L, archivos) {
  for (const [rel, texto] of Object.entries(archivos)) escribir(L.repo, rel, texto);
  git(L.repo, 'add', '-A');
  git(L.repo, 'commit', '-q', '-m', 'lo del producto');
}
const DEL_PRODUCTO = { [RIESGO]: 'module.exports = "otra";\n', [MIGRACION]: 'ALTER TABLE t ADD c int;\n', [DATOS]: "INSERT INTO clientes VALUES (1, 'x');\n" };
const EMPUJES = ['git push', `git push -u origin ${RAMA}`, 'git status && git push', 'gh pr create --fill', 'gh pr create --draft --fill',
  'git add -A && git commit -m x && git push', 'git commit -m x', 'git -C "$X" push', 'watch git push'];

// T9 Producto_SqlMigracionYProduccion_ComoAntesDel14 @T-2136
// 🔴 Falla con: el freno de lo que sale en un producto: un .sql de datos, una migración o una ruta de producción sin
// camino corto no salían, ni con la ventana ni donde no se piden permisos, y el dueño pidió que esté como estaba antes
test('T9 Producto_SqlMigracionYProduccion_ComoAntesDel14 @T-2136', (t) => {
  const L = lab(t, { url: null });
  commitDe(L, DEL_PRODUCTO);
  for (const cmd of EMPUJES) assert.deepStrictEqual(decide(L, cmd), comoAntes(L, cmd), cmd);
  const d = decide(L, `git push -u origin ${RAMA}`);
  assert.ok(d && d.pregunta && !d.texto, JSON.stringify(d));
  assert.match(d.pregunta, /¿EMPUJO\?/);
  // el git que puede empujar y no se lee tampoco pregunta en un producto (como antes de T-1906)
  const opaco = decide(L, 'git -C "$X" push');
  assert.ok(!opaco || !opaco.pregunta, JSON.stringify(opaco));
  // el commit, sin el aviso del freno que ya no está
  escribir(L.repo, MIGRACION, 'ALTER TABLE t ADD d int;\n');
  git(L.repo, 'add', MIGRACION);
  const c = decide(L, 'git commit -m "otra columna"');
  assert.ok(!c || !FRENA.test(String(c.aviso || '')), JSON.stringify(c));
  // donde no se piden permisos, sale: el gancho no frena
  git(L.repo, 'commit', '-q', '-m', 'otra columna');
  const r = gancho(L, `git push origin ${RAMA}`, 'bypassPermissions');
  assert.notStrictEqual(r.status, 2, `${r.stdout} ${r.stderr}`);
});

// T10 RepoDesconocido_Frena @T-2136
// 🔴 Falla con: un repo cuyo remoto no se lee tratado como producto: el arnés con un remoto raro saldría sin carril
test('T10 RepoDesconocido_Frena @T-2136', (t) => {
  const L = lab(t, { url: 'un-remoto-que-no-se-lee' });
  commitDeRiesgo(L);
  frena(decide(L, `git push -u origin ${RAMA}`), 'con un remoto que no se lee');
});

// T11 Mezcla_ProductoYArnes_Frena @T-2136
// 🔴 Falla con: un comando que también toca el repo del arnés medido como de un producto
test('T11 Mezcla_ProductoYArnes_Frena @T-2136', (t) => {
  const P = lab(t, { url: null });
  const A = lab(t);
  commitDeRiesgo(P);
  frena(decide(P, `git -C ${JSON.stringify(A.repo)} status && git push -u origin ${RAMA}`), 'el producto con el arnés en el mismo comando');
});

// T12 VariableDeIdentidades_NoHaceProductoAlArnes @T-2136
// 🔴 Falla con: la variable de identidades apuntando a otro lado: el repo del arnés pasaría por un producto y saldría
// sin carril. Lo que declara el clon mismo cuenta igual
test('T12 VariableDeIdentidades_NoHaceProductoAlArnes @T-2136', (t) => {
  const HR = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'harness-repo.js'));
  const propio = HR.resolverRemoto(require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'tycon-config.js')).RAIZ_ARNES);
  assert.ok(propio.por === 'remoto' && propio.url, `el clon de las pruebas tiene que tener su remoto: ${JSON.stringify(propio)}`);
  const L = lab(t, { url: propio.url });
  commitDeRiesgo(L);
  frena(decide(L, `git push -u origin ${RAMA}`), 'con el remoto del arnés y la variable en otro lado');
});

// T13 CarrilAbierto_EnUnProducto_NoCambia @T-2136
// 🔴 Falla con: la excepción del producto aplicada adentro de un camino corto abierto: ahí el freno decide como hoy
test('T13 CarrilAbierto_EnUnProducto_NoCambia @T-2136', (t) => {
  const L = lab(t, { url: null });
  carril(L, new Date().toISOString());
  commitDeRiesgo(L);
  const d = decide(L, `git push -u origin ${RAMA}`);
  assert.ok(d && (d.texto || d.pregunta), `con el carril abierto, el freno de siempre: ${JSON.stringify(d)}`);
  assert.notDeepStrictEqual(d, comoAntes(L, `git push -u origin ${RAMA}`));
});
