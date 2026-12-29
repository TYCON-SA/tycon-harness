'use strict';

/**
 * windows-guided-lab.test.js — los ensayos que siguen la página pública de Windows, con EL PROGRAMA DE VERDAD, en modo
 * de laboratorio (T7, T11 y T16).
 *
 * `windows-guided.test.js` prueba las piezas con datos de juguete. Acá se corre el recorrido entero, como lo corre el
 * pipeline de Windows: `rehearse.js init`, `step onboarding`, `step count-hooks` y `step update`, sobre un ÁRBOL
 * PUBLICADO DE JUGUETE armado desde el árbol de trabajo —los archivos versionados (y los nuevos que
 * todavía no lo están), sin los dos archivos de la capa del equipo, con `version.json`, y con la página y el guion de
 * entrada puestos en su destino con el nombre de un repo de juguete—. Lo sirve el GitHub de juguete como repo PÚBLICO,
 * sin permiso (lo declara la ficha, `lab.auth: none`: la página baja el guion sin credencial); la capa del equipo, el
 * Azure DevOps de juguete, con su permiso de juguete.
 *
 * 🔴 Imitar al exportador vale SÓLO acá. Ese árbol trae además lo interno (`specs/`, `onboarding/`…): NO es lo que se
 * publica. Un verde de esta suite dice que los guiones andan con el programa de verdad; que la copia publicada instala
 * lo dicen el modo de laboratorio sobre la copia del exportador y el pipeline de Windows.
 *
 * Tarda minutos (instala dos veces, con su capa, y abre sesiones). Necesita `git` y `pwsh`: sin ellos se saltea, con
 * constancia. En Windows no corre: ahí corre el ensayo de verdad, y lo que sólo existe en Windows —la línea de arranque
 * con `pwsh`, el PowerShell 5.1, las uniones, las rutas con barra invertida del paso `verify`— lo mide el pipeline.
 * Nunca toca la carpeta de usuario de quien la corre.
 *
 * Correr: env -u NODE_TEST_CONTEXT node --test scripts/tests/windows-guided-lab.test.js
 * Para leer el reporte que deja: TYCON_WINDOWS_GUIDED_KEEP=<carpeta> env -u NODE_TEST_CONTEXT node --test …
 */

// Esta suite lanza harness.js install: no baja el Node del arnés de nodejs.org (lo heredan)
process.env.TYCON_HARNESS_NODE = '0';
const test = require('./lib/suite-parts.js').test;
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = path.join(ROOT, 'scripts', 'tests', 'windows');
const L = require(path.join(DIR, 'lab.js'));
const T = require(path.join(DIR, 'team-lab.js'));
const TL = require(path.join(DIR, 'toy-lab.js'));
const GI = require(path.join(DIR, 'guided-install.js'));
const GU = require(path.join(DIR, 'guided-update.js'));
const G = require(path.join(DIR, 'guided-page.js'));

const has = (bin) => L.scanPath(bin).length > 0;
// los repos de juguete se arman sin los hooks de git de quien corre la suite (su carpeta global de hooks no es del juguete)
const NO_HOOKS = path.join(os.tmpdir(), 'windows-guided-no-git-hooks');
const SKIP = (process.platform === 'win32' && 'el recorrido de juguete es del modo de laboratorio: en Windows corre el ensayo de verdad')
  || (!has('git') && 'NO MEDIDO — sin git')
  || (!has('pwsh') && 'NO MEDIDO — sin pwsh: la página pide PowerShell 7')
  || (!require(path.join(DIR, 'npx-probe.js')).npmProgram('npm') && `NO MEDIDO — este Node (${process.execPath}) no trae npm a su lado: sin npm no se arma el paquete que corre la línea npx`);
// la página vive en su lugar: si falta, la suite falla nombrándola, no se saltea
if (!fs.existsSync(path.join(ROOT, 'getting-started', 'windows.md'))) throw new Error('falta la página pública de instalación: getting-started/windows.md');
const git = (args, cwd) => spawnSync('git', ['-c', 'user.name=lab', '-c', 'user.email=lab@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', `core.hooksPath=${NO_HOOKS}`, ...args], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const node = (args, opts = {}) => spawnSync(process.execPath, args, Object.assign({ encoding: 'utf8', timeout: 20 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 }, opts));
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const TOY = Object.freeze({ org: 'acme-lab', repo: 'arnes-lab', version: '2030.06.01.1' });
// los archivos nuevos que todavía pueden no estar versionados, nombrados uno por uno: nada de lo suelto que haya
// en la carpeta de quien prueba entra al árbol de juguete
const NEW_FILES = Object.freeze([
  'scripts/tests/windows/guided-steps.json', 'scripts/tests/windows/guided-page.js', 'scripts/tests/windows/toy-lab.js', 'scripts/tests/windows/release-photo.js',
  'scripts/tests/windows/guided-install.js', 'scripts/tests/windows/guided-update.js', 'scripts/tests/windows/pieces.js', 'scripts/lib/pack-pieces.js',
]);
// la capa del equipo no viaja en una copia publicada: con ellos adentro, la capa choca
const NOT_PUBLISHED = Object.freeze(['perfil-equipo.json', 'scripts/metrics/corridas-buzon.json']);

/**
 * El árbol publicado de juguete, como un repo de git de un commit: `{ tree, commit }`. Es la única imitación del
 * exportador de todo el recorrido, y vive sólo en esta suite.
 */
function toyPublishedTree(base) {
  const tree = path.join(base, 'toy-published');
  const listed = git(['-C', ROOT, 'ls-files', '-z']);
  assert.strictEqual(listed.status, 0, `git ls-files: ${listed.stderr}`);
  const files = [...new Set([...listed.stdout.split('\0').filter(Boolean), ...NEW_FILES])].filter((rel) => !NOT_PUBLISHED.includes(rel));
  let copied = 0;
  for (const rel of files) {
    const from = path.join(ROOT, rel);
    let st;
    try { st = fs.lstatSync(from); } catch (_) { continue; }   // borrado en el árbol de trabajo
    if (!st.isFile()) continue;
    const to = path.join(tree, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    copied++;
  }
  assert.ok(copied > 1000, `sólo ${copied} archivos copiados: el árbol de juguete no es el arnés`);
  // la página y el guion de entrada, en su lugar (el repo público, o el árbol del equipo con lo público encima), traen el
  // nombre público puesto, «<organización>/<repo>» como lo dice scripts/setup/public-remotes.json, y se cambia por el de
  // juguete
  const real = G.namesOf(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'public-remotes.json'), 'utf8'));
  assert.strictEqual(real.problem, undefined, `scripts/setup/public-remotes.json: ${real.problem}`);
  const from = `${real.org}/${real.repo}`;
  const named = (text) => { assert.ok(text.includes(from), `el nombre público (${from}) no está donde se lo busca`); return text.split(from).join(`${TOY.org}/${TOY.repo}`); };
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(tree, rel)), { recursive: true }); fs.writeFileSync(path.join(tree, rel), text); };
  put('version.json', `{ "version": "${TOY.version}" }\n`);
  put('getting-started/windows.md', named(fs.readFileSync(path.join(ROOT, 'getting-started', 'windows.md'), 'utf8')));
  put('scripts/setup/get-harness.ps1', named(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'get-harness.ps1'), 'utf8')));
  // el instalador del paquete trae el repo público de fábrica: en el árbol de juguete, el de juguete
  put('scripts/setup/npm/index.js', named(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'npm', 'index.js'), 'utf8')));
  put('scripts/setup/public-remotes.json', `{ "remotes": ["https://github.com/${TOY.org}/${TOY.repo}"] }\n`);
  assert.strictEqual(git(['init', '-q', '-b', 'main'], tree).status, 0);
  assert.strictEqual(git(['add', '-A'], tree).status, 0);
  // lo que el .gitignore del arnés pudiera dejar afuera, adentro igual: es lo que una copia publicada trae
  assert.strictEqual(git(['add', '-f', 'version.json', 'getting-started/windows.md', 'scripts/setup/get-harness.ps1', 'scripts/setup/public-remotes.json'], tree).status, 0);
  const committed = git(['commit', '-q', '-m', 'toy published tree'], tree);
  assert.strictEqual(committed.status, 0, committed.stderr);
  return { tree, commit: git(['rev-parse', 'HEAD'], tree).stdout.trim() };
}

/** Un laboratorio sobre el árbol de juguete, con sus fuentes: `{ lab, out, state }`. */
function labOn(base, toy, name, scenario) {
  const src = path.join(base, `${name}-sources`); const lab = path.join(base, `${name}-lab`); const out = path.join(base, `${name}-out`);
  const built = node([path.join(DIR, 'build-sources.js'), '--output', src, '--harness', toy.tree, '--single-repo', '--harness-ref', 'HEAD']);
  assert.strictEqual(built.status, 0, built.stderr || built.stdout);
  const init = node([path.join(DIR, 'rehearse.js'), 'init', '--lab', lab, '--out', out, '--sources', src, '--scenario', scenario, '--allow-temp']);
  assert.strictEqual(init.status, 0, init.stderr || init.stdout);
  return { lab, out, state: T.readState(lab) };
}
const step = (l, name, extra = []) => {
  const r = node([path.join(DIR, 'rehearse.js'), 'step', name, '--lab', l.lab, '--out', l.out, '--allow-temp', ...extra]);
  assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  return readJson(L.stepFile(l.out, name));
};
const mainOf = (l) => git(['-C', l.state.remotes.harness.dir, 'rev-parse', 'refs/heads/main']).stdout.trim();

let base = null;
let toy = null;
let onboarding = null;   // el laboratorio del alta, que T11 vuelve a mirar

test.before(() => {
  if (SKIP) return;
  base = process.env.TYCON_WINDOWS_GUIDED_KEEP ? path.resolve(process.env.TYCON_WINDOWS_GUIDED_KEEP) : fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'windows-guided-lab-'));
  fs.mkdirSync(base, { recursive: true });
  toy = toyPublishedTree(base);
});
test.after(() => { if (base && !process.env.TYCON_WINDOWS_GUIDED_KEEP) fs.rmSync(base, { recursive: true, force: true }); });

// ═══ T7 · el alta, siguiendo la página, con el programa de verdad ══════════════════════════════════════════════

test('GuidedInstall_LabRun_ToyPublishedTree_FollowsThePage', { skip: SKIP }, () => {
  onboarding = labOn(base, toy, 'onboarding', 'onboarding');
  assert.strictEqual(onboarding.state.remotes.harness.target, toy.commit, 'lo que se ensaya es el árbol de juguete');
  const s = step(onboarding, 'onboarding');
  assert.strictEqual(s.status, 'measured', s.reason);
  assert.strictEqual(s.facts.guided, true, 'eligió el ensayo que sigue la página: el árbol trae version.json');
  assert.deepStrictEqual([s.facts.page.file, s.facts.page.mark, s.facts.page.page_steps, s.facts.rehearsed_version], ['getting-started/windows.md', 'guided:base', 6, TOY.version]);
  assert.strictEqual(s.facts.page.entry_package, 'scripts/setup/npm/package.json', 'el informe dice qué paquete se ensaya');
  const v = s.facts.variants.guided;
  assert.ok(v && !v.not_run && !v.threw, `la variante guided corrió (${v && (v.not_run || v.threw)})`);
  // los comandos de la página, en su orden, cada uno con su código de salida
  const steps = v.commands.map((c) => c.step);
  assert.deepStrictEqual([...new Set(steps)], ['tools', 'plan', 'install', 'git-hooks', 'verify']);
  const ran = v.commands.filter((c) => !c.not_comparable && !c.skipped);
  for (const c of ran) assert.ok(Number.isInteger(c.exit) && typeof c.seconds === 'number', `${c.step}: «${c.text}» con su código y sus segundos`);
  const by = (id) => v.commands.filter((c) => c.step === id);
  assert.deepStrictEqual([by('plan')[0].exit, by('install')[0].exit], [0, 0], `el plan y la instalación salieron 0: ${by('plan')[0].err} · ${by('install')[0].err}`);
  // en una máquina limpia la instalación ya puso la carpeta global de hooks de git (sin este paso, una
  // máquina instalada o mudada queda sin el freno antes de publicar): el primero sale 0 con la carpeta
  // del arnés, y el segundo —el de la página para cuando no devuelve nada— no hace falta
  const gh = by('git-hooks');
  assert.strictEqual(gh[0].exit, 0, `el primero sale 0: la instalación ya la puso (${gh[0].out || gh[0].err})`);
  assert.ok(/\.git-hooks\s*$/.test(String(gh[0].out || '')), `y devuelve la carpeta del arnés: «${gh[0].out}»`);
  assert.ok(gh[1].skipped && gh[1].exit === undefined, `el segundo no corre: ${gh[1].skipped || `salió ${gh[1].exit}`}`);
  for (const c of ran) for (const e of c.expected || []) if (e.comparable !== false) assert.strictEqual(e.ok, true, `${c.step}: ${e.what} — esperado ${e.expected}, dio ${e.measured}`);
  // lo que no se puede comparar fuera de Windows se dice, no se saltea callado
  assert.ok(by('verify').some((c) => /sólo resuelve en Windows/.test(c.not_comparable || '')), 'el diagnóstico por la ruta con barras invertidas: no comparable, con su motivo');
  assert.ok(by('verify').some((c) => (c.expected || []).some((e) => e.comparable === false && /skills de terceros/.test(e.why))), 'la cuenta de skills: no comparable, con su motivo');
  // los dos cambios del laboratorio: el paquete armado del commit que se ensaya en lugar del
  // publicado, en el plan y en la instalación; y la respuesta de la persona («s» a ¿Instalo?), sólo en la instalación
  for (const id of ['plan', 'install']) {
    assert.strictEqual(by(id)[0].lab_changed.from, 'npx @tyconsa/harness@latest', `${id}: el paquete publicado`);
    assert.match(by(id)[0].lab_changed.to, /^npx --yes "file:.+\.tgz"$/, `${id}: por el armado`);
  }
  assert.strictEqual(by('plan')[0].lab_answer, undefined, 'el plan no necesita respuesta');
  assert.deepStrictEqual(by('install')[0].lab_answer, { append: '--yes', why: by('install')[0].lab_answer.why });
  assert.match(by('install')[0].text, /--packs all$/, 'lo anotado es el comando de la página, tal cual');
  assert.ok(v.commands.filter((c) => c.lab_changed).length === 2, 'ningún otro comando se toca');
  const changes = s.facts.lab_changes;
  assert.deepStrictEqual([changes.package.where, changes.answer.step, changes.answer.append, changes.execution_policy.launched_with, typeof changes.execution_policy.effective], ['plan[0], install[0]', 'install', '--yes', 'Bypass', 'string']);
  assert.match(changes.answer.why, /respuesta .*persona/);
  for (const k of TL.ENV_NEVER) assert.ok(!(k in changes.env_set) && !(k in changes.env_set_with_team), `${k} no se pone`);
  assert.deepStrictEqual(changes.never_set, TL.ENV_NEVER);
  // la máquina quedó con la versión publicada, en la carpeta de usuario del laboratorio
  assert.strictEqual(v.version, TOY.version);
  const home = path.join(onboarding.lab, 'users', 'guided');
  assert.ok(L.samePath(v.home, home));
  assert.strictEqual(TL.installedVersion(path.join(home, '.tycon', 'harness')), TOY.version);
  assert.ok(!fs.existsSync(path.join(home, '.tycon', 'harness', '.git')), 'una versión bajada: archivos, sin git');
  assert.ok(!('repos' in v.installed), 'la foto no trae nada de git');
  assert.deepStrictEqual(v.installed.links.map((l) => l.ok), [true, true, true, true], JSON.stringify(v.installed.links));
  // las dos primeras sesiones, cada una con si se desprendió y cuánto tardó la espera
  assert.deepStrictEqual(v.sessions.map((x) => [x.label, x.form]), [['primera-1', 'default-shell'], ['primera-2', 'bash-c']]);
  for (const x of v.sessions) {
    assert.ok(x.hooks.some((h) => h.startup === 'new' && h.exit === 0), `${x.label}: disparó la línea de arranque que dejó el instalador`);
    assert.ok(typeof x.wait.detached === 'boolean' && typeof x.wait.waited_ms === 'number', `${x.label}: si se desprendió y cuánto esperó`);
    assert.notStrictEqual(x.wait.ended_by, 'not-finished', `${x.label}: el trabajo desprendido terminó`);
    assert.strictEqual(x.version, TOY.version);
  }
  // lo no ensayado, dicho; y ningún permiso de juguete escrito
  assert.ok(s.facts.not_rehearsed.some((n) => n.step === 'report') && s.facts.not_rehearsed.some((n) => /parte 2/.test(n.what)) && s.facts.not_rehearsed.some((n) => /límite de pedidos/.test(n.what)));
  // 🔴 el alta entera SIN permiso de GitHub, con el programa de verdad: el repo se sirvió como público, ningún pedido al
  // GitHub de juguete llevó una credencial (ni la bajada del guion, ni el guion, ni la instalación, ni las sesiones de
  // después), y en la máquina no quedó guardado ningún permiso de GitHub — sólo el del Azure DevOps del equipo
  assert.match(s.facts.toy_servers.github.repo, /^público, sin permiso/);
  assert.match(changes.token, /^TYCON_GITHUB_TOKEN: no se pone en ningún paso/);
  const requests = fs.readFileSync(path.join(onboarding.lab, 'guided', 'onboarding', 'servers', 'github-requests.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  // el instalador del paquete baja por las rutas públicas (info/refs y codeload), no por la API: sin credencial la API
  // tiene un tope de 60 consultas por hora por conexión; nada se pidió al GitHub de verdad (todo pasó por el de juguete)
  assert.ok(requests.length >= 3 && requests.some((r) => r.host === 'git' && /info\/refs/.test(r.path)) && requests.some((r) => r.host === 'codeload'), `el GitHub de juguete atendió la punta y el comprimido (${requests.length} pedidos)`);
  assert.deepStrictEqual(requests.filter((r) => /\/contents\/scripts\/setup\/get-harness\./.test(r.path)).map((r) => r.path), [], 'nadie bajó el guion de entrada');
  // la línea npx lee la versión del crudo de juguete: sin él, el cliente completaría el crudo con el de verdad y saldría a
  // la red (las sesiones de después preguntan por la API, sin las rutas públicas: ésas no cuentan acá)
  assert.ok(requests.some((r) => r.host === 'raw' && /\/version\.json$/.test(r.path)), 'el crudo de juguete atendió el version.json');
  assert.deepStrictEqual(requests.filter((r) => r.auth).map((r) => r.path), [], 'ningún pedido llevó credencial');
  const config = readJson(path.join(home, '.tycon', 'config.json'));
  assert.strictEqual(config.github, undefined, 'sin permiso de GitHub guardado: nadie lo pidió');
  const everything = fs.readdirSync(onboarding.out, { recursive: true }).map((f) => path.join(onboarding.out, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  for (const secret of [config.azure.token]) { assert.ok(secret && secret.length > 15); assert.ok(!everything.includes(secret), 'ningún archivo del reporte trae un permiso de juguete'); }
  assert.ok(!s.findings.some((f) => /secret-printed/.test(f.id)));
  // lab-state.json: el contrato de siempre, y un ambiente sin red
  const state = readJson(path.join(onboarding.lab, 'lab-state.json'));
  const mv = state.measured_variant;
  assert.deepStrictEqual(Object.keys(mv).sort(), ['clone', 'env', 'home', 'id', 'path_first', 'settings', 'skills']);
  assert.deepStrictEqual([mv.id, mv.path_first, L.samePath(mv.clone, path.join(home, '.tycon', 'harness')), mv.skills === mv.clone, s.facts.measured_variant], ['guided', null, true, true, 'guided']);
  assert.match(mv.env.TYCON_RELEASE_API, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(mv.env.TYCON_AZURE_API, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.strictEqual(mv.env.TYCON_AZURE_GIT_CREDENTIAL, '0');
  for (const k of TL.ENV_NEVER) assert.ok(!(k in mv.env) || mv.env[k] === null, `${k}: tampoco en la sesión que mide después`);
  // y sobre esa instalación, count-hooks mide
  const counted = step(onboarding, 'count-hooks');
  assert.strictEqual(counted.status, 'measured', counted.reason);
  assert.strictEqual(counted.facts.variant, 'guided');
  assert.ok(counted.facts.result.expected_total > 20 && counted.facts.result.in_place > 20, 'contó los hooks de la instalación guiada');
  // el remoto del laboratorio quedó en el commit que se ensaya
  assert.strictEqual(mainOf(onboarding), toy.commit);
  // cada comando de la página quedó anotado, y lo que el laboratorio cambió lo dice la variante que corrió
  assert.ok(ran.every((c) => typeof c.started === 'string'), 'cada comando deja dicho cuándo arrancó, antes de esperarlo');
  assert.deepStrictEqual([Object.keys(changes.by_variant), L.samePath(changes.by_variant.guided.user_folder, home), changes.launched_with, typeof changes.always], [['guided'], true, TL.LAUNCHED_WITH, 'object']);
  // y el reporte que lee una persona: se arma sin tirar y trae lo que la corrida midió
  const finished = node([path.join(DIR, 'rehearse.js'), 'finish', '--out', onboarding.out]);
  assert.strictEqual(finished.status, 0, finished.stderr || finished.stdout);
  const md = fs.readFileSync(path.join(onboarding.out, 'windows-report.md'), 'utf8');
  // la respuesta de la persona, dicha en una línea: no se lee como un verde total (pedido de la coordinadora, pedido 3)
  assert.match(md, /- la respuesta de la persona: en el paso install se sumó `--yes`/);
  for (const said of [/## El alta, siguiendo la página pública/, /\| Paso \| Quién \| Comando \| Salió \| Esperado contra medido \|/, /\| install \| la máquina \| .*npx @tyconsa\/harness@latest.* \| 0 \|/, /\*\*La capa del equipo\*\*/, /Cómo quedó la máquina con la capa puesta: \d+ hook\(s\)/, /## Lo que el laboratorio cambió/, /- onboarding · guided: carpeta de usuario /, /## No ensayado/, new RegExp(`\\| una copia publicada del arnés \\| .* \\| ${TOY.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\|`)]) assert.match(md, said);
  assert.ok(!md.includes(config.azure.token));
  assert.match(md, /- TYCON_GITHUB_TOKEN: no se pone en ningún paso/, 'el reporte dice que ningún paso llevó un permiso de GitHub');
});

// ═══ T11 · la capa del equipo, encima ══════════════════════════════════════════════════════════════════════════

test('GuidedTeam_LabRun_ToyAzure_StacksTheLayer', { skip: SKIP }, () => {
  // primero lo que NO depende de la instalación del alta (arma su propio laboratorio): si la prueba anterior quedó
  // roja, esto se mide igual. Un servidor de juguete que no levanta no es un hallazgo de la máquina: es no haber
  // podido ensayar
  const down = labOn(base, toy, 'down', 'onboarding');
  for (const [which, start] of [['el Azure DevOps de juguete', { azure: () => ({ problem: 'el Azure DevOps de juguete no dejó su archivo de puertos en 10 s' }) }], ['el GitHub de juguete', { github: () => ({ problem: 'el GitHub de juguete no levantó: EACCES' }) }]]) {
    const rec = L.recorder('onboarding', down.out);
    const result = GI.measure({ lab: down.lab, out: down.out, state: down.state, allowTemp: true, rec, start });
    assert.deepStrictEqual([result.status, new RegExp(`^no pude ensayar: ${which}`).test(result.reason)], ['error', true], result.reason);
    assert.deepStrictEqual(rec.step.findings, [], 'sin hallazgos: no se midió ninguna máquina');
    assert.ok(!fs.existsSync(path.join(down.lab, 'users')), 'sin instalar nada');
    assert.ok(!fs.existsSync(path.join(down.lab, 'guided', 'onboarding')), 'y sin dejar la carpeta del paso: se puede volver a intentar');
    assert.strictEqual(mainOf(down), toy.commit);
  }
  // y de verdad: un servidor que no deja su archivo de puertos se dice a los pocos segundos, no se espera para siempre
  const never = TL.startAzure({ dir: path.join(base, 'never'), bare: path.join(base, 'no-such.git'), env: Object.assign({}, process.env, { NODE_OPTIONS: '--require ./no-such-module.js' }), pat: 'x', waitMs: 1500 });
  assert.match(never.problem, /el Azure DevOps de juguete no dejó su archivo de puertos/);
  assert.match(never.problem, /lo que dijo: .*no-such-module/, 'con lo que el servidor dijo al caerse: uno que murió al arrancar no es uno lento');

  assert.ok(onboarding, 'lo que sigue corre sobre la instalación del alta (la prueba anterior)');
  const s = readJson(L.stepFile(onboarding.out, 'onboarding'));
  const team = s.facts.variants.guided.team;
  assert.deepStrictEqual(team.commands.map((c) => [c.text, c.exit]), [['harness.js config set azure.token', 0], ['harness.js install --version latest --team <team-url> --defaults --yes', 0]]);
  // el estado dice de qué repo y qué commit es la capa, y el árbol la trae apilada
  assert.deepStrictEqual([team.state.host, team.state.repo, /^[0-9a-f]{40}$/.test(team.state.commit), team.stacked.commit === team.state.commit, team.stacked.profile_in_tree], ['azure', TL.TEAM_URL, true, true, true]);
  assert.strictEqual(team.state.commit, s.facts.toy_servers.azure.team_commit, 'el commit del repo del equipo de juguete');
  // la configuración muestra con origen en el perfil lo que el perfil manda
  assert.strictEqual(team.profile_origin['ado.org'], 'perfil');
  assert.ok(Object.keys(team.profile_origin).some((k) => /^integra[a-z]*\./.test(k)), 'las integraciones, con origen en el perfil');
  // la versión trae la capa con su commit, y el diagnóstico la nombra
  assert.strictEqual(team.version_json.team.commit, team.state.commit);
  assert.match(team.doctor_line, /^capa del equipo equipo-lab /);
  assert.deepStrictEqual(team.doctor.fail, []);
  for (const id of ['guided:team:install-failed', 'guided:team:not-stacked', 'guided:team:version-without-team', 'guided:team:doctor-line']) assert.ok(!s.findings.some((f) => f.id.endsWith(id)), `sin ${id}`);
  // T15 GuidedTeam_LabRun_PacksComeFromProfile @story-8.29 @ac-13 — los paquetes: la página instala con
  // `--packs all` y eso queda escrito en la máquina, pero el perfil del equipo gana al leer. Con el
  // programa de verdad: los paquetes figuran entre lo que sale del perfil y el ensayo no informa el hallazgo
  // (sin esa regla saldría en toda corrida con la capa: `guided:team:profile-origin`, «packs.default: maquina»)
  assert.ok(!s.findings.some((f) => f.id.endsWith('guided:team:profile-origin')), 'sin guided:team:profile-origin: los paquetes salen del perfil');
  assert.strictEqual(team.profile_origin['packs.default'], 'perfil', 'los paquetes, con origen en el perfil');
  // y una sesión más, con su espera
  assert.deepStrictEqual([team.session.label, typeof team.session.wait.detached, team.session.wait.ended_by !== 'not-finished'], ['con-la-capa', 'boolean', true]);
  // la máquina CON la capa puesta se juzga como antes de sumarla: su foto contra la anterior, y su sesión
  const guided = s.facts.variants.guided;
  assert.ok(guided.after_team && guided.after_team.settings && guided.after_team.doctor && !('repos' in guided.after_team), 'la foto de después de la capa, entera');
  assert.ok(Array.isArray(guided.changed_by_team), 'y lo que cambió, con su gravedad');
  for (const d of guided.changed_by_team) assert.ok(s.findings.some((f) => f.id === `onboarding:guided:team:${d.id}` && f.severity === d.severity), `team:${d.id} salió como hallazgo`);
  assert.deepStrictEqual(guided.after_team.doctor.fail, [], 'con la capa de juguete, el diagnóstico sigue sin rojos');
  assert.ok(!s.findings.some((f) => /team:session:.*(startup-line-failed|unreadable-settings)/.test(f.id)));
  assert.strictEqual(guided.answers.usable, true);
  // un laboratorio que no se pudo armar se puede volver a intentar (los dos intentos del principio fueron sobre el
  // mismo); uno que YA corrió, no: es de una sola corrida, y repetir el paso —o pedir otra variante— se dice claro
  // (sin esa regla, fallaría más adelante, con un motivo vacío). Va al final: pisa el resultado del paso
  const again = step(onboarding, 'onboarding', ['--only', 'guided-ps51']);
  assert.deepStrictEqual([again.status, /ya corrió sobre este laboratorio/.test(again.reason), /init/.test(again.reason)], ['error', true, true], again.reason);
  assert.strictEqual(mainOf(onboarding), toy.commit);
});

// ═══ T16 · la máquina con una versión anterior llega sola a la nueva ═══════════════════════════════════════════

// ═══ la prueba de actualización de los paquetes (T11-T16, T42) ═════════════════════════════════════
// La versión de antes trae una skill y un agente de juguete en el núcleo; la nueva los trae dentro de un paquete. Con la
// capa del equipo (perfil en `all`, y un paquete entero que llega por la capa) la lista de piezas de después es la de
// antes; sin capa (`none`) salen sólo las del paquete, y se dice en una línea. Corre también en el 182 (`update`).
test('PacksUpdate_LabRun_KeepsEveryPiece_NoPackRemovesOnlyPackPieces', { skip: SKIP }, () => {
  const l = labOn(base, toy, 'packs-update', 'update');
  const s = step(l, 'update', ['--only', 'auto,no-pack']);
  assert.strictEqual(s.status, 'measured', s.reason);
  const auto = s.facts.variants.auto;
  assert.ok(auto && !auto.not_run && !auto.threw, `la variante auto corrió (${auto && (auto.not_run || auto.threw)})`);
  assert.strictEqual(auto.updated_by_itself, true);
  const P = auto.pieces;
  assert.ok(P && P.before && P.after, 'la lista de piezas, antes y después');
  // T12 · las dos listas impresas
  assert.ok(Array.isArray(P.before_text) && P.before_text.length === 7 && Array.isArray(P.after_text) && P.after_text.length === 7, 'las dos listas, en renglones');
  // T11 · T15 · con la capa, pieza por pieza igual (la skill y el agente que se mudaron al paquete siguen con su nombre)
  assert.deepStrictEqual([P.diff.lost, P.diff.gained], [[], []], JSON.stringify(P.diff));
  for (const k of ['skills', 'agents', 'hooks', 'guides']) assert.ok(P.before[k] && P.before[k].length > 0, `antes hay ${k}`);
  assert.ok(P.before.skills.includes(GU.MOVED.skill) && P.after.skills.includes(GU.MOVED.skill), 'la skill que se mudó al paquete sigue');
  assert.ok(P.before.agents.includes(`${GU.MOVED.agent}.md`) && P.after.agents.includes(`${GU.MOVED.agent}.md`), 'el agente que se mudó al paquete sigue');
  // T42 · el paquete entero que llega por la capa: sus piezas, antes y después
  assert.ok(P.before.skills.includes(T.LAYER_A2.wholeSkill) && P.after.skills.includes(T.LAYER_A2.wholeSkill), JSON.stringify(P.after.skills));
  assert.ok(P.before.agents.includes(`${T.LAYER_A2.wholeAgent}.md`) && P.after.agents.includes(`${T.LAYER_A2.wholeAgent}.md`));
  // T16 · el set de revisores de los dos repos de juguete, igual y medido
  for (const r of ['dotnet-react', 'next-postgres']) {
    assert.ok(Array.isArray(P.before.reviewers[r]) && P.before.reviewers[r].length > 0, `${r}: ${JSON.stringify(P.before.reviewers[r])}`);
    assert.deepStrictEqual(P.after.reviewers[r], P.before.reviewers[r], r);
  }
  assert.ok(!s.findings.some((f) => /^update:auto:pieces:/.test(f.id)), s.findings.map((f) => f.id).join(', '));
  // T13 · T14 · sin capa (ningún paquete activo): salen sólo las del paquete, y se dice en UNA línea con motivo y dónde se activa
  const none = s.facts.variants['no-pack'];
  assert.ok(none && !none.not_run && !none.threw, `la variante no-pack corrió (${none && (none.not_run || none.threw)})`);
  assert.strictEqual(none.updated_by_itself, true, `quedó en ${none.version_after}`);
  const lost = none.pieces.diff.lost.map((x) => `${x.kind}/${x.name}`).sort();
  assert.deepStrictEqual(lost, [`agents/${GU.MOVED.agent}.md`, `skills/${GU.MOVED.skill}`], JSON.stringify(none.pieces.diff));
  assert.deepStrictEqual(none.pieces.diff.gained, []);
  assert.strictEqual(none.pack_line.count, 1, JSON.stringify(none.pack_line));
  assert.match(none.pack_line.text, /no activa/);
  assert.match(none.pack_line.text, /Configuración del sitio|perfil del equipo/);
  assert.ok(!s.findings.some((f) => /^update:no-pack:pieces:/.test(f.id)), s.findings.map((f) => f.id).join(', '));
});

// dos sesiones a la vez con settings.json tomado por otro programa: la máquina llega a la versión nueva, a lo sumo en
// la sesión siguiente, y settings.json queda legible y con su línea de arranque. En la Mac el archivo tomado no frena
// el reemplazo (eso sólo pasa en Windows): acá se prueba el recorrido; en el 182, lo que hace Windows
test('GuidedUpdate_LabRun_TwoSessions_HeldSettings_EndsOnTheNewVersion', { skip: SKIP }, () => {
  const l = labOn(base, toy, 'two-sessions', 'update');
  const s = step(l, 'update', ['--only', 'two-sessions']);
  assert.strictEqual(s.status, 'measured', s.reason);
  const v = s.facts.variants['two-sessions'];
  assert.ok(v && !v.not_run && !v.threw, `la variante two-sessions corrió (${v && (v.not_run || v.threw)}${v && v.threw_at ? ` en ${v.threw_at}` : ''})`);
  assert.deepStrictEqual(v.while_held.pair.map((p) => [p.label, p.exit]), [['una', 0], ['otra', 0]]);
  assert.strictEqual(v.hold.released, true, 'el programa que tomó settings.json lo soltó');
  assert.strictEqual(v.updated, true, `quedó en ${v.version_after}`);
  assert.deepStrictEqual([v.end.settings.readable, v.end.settings.startup, v.end.leftovers], [true, true, []]);
  // la versión nueva tiene que reescribir settings.json: si no, el archivo tomado no frenó nada y el reporte lo dice
  assert.strictEqual(v.end.settings.rewritten, true, 'la actualización reescribió settings.json');
  assert.ok(!s.findings.some((f) => /^update:two-sessions:two-sessions:/.test(f.id)), s.findings.map((f) => f.id).join(', '));
  const finished = node([path.join(DIR, 'rehearse.js'), 'finish', '--out', l.out]);
  assert.strictEqual(finished.status, 0, finished.stderr || finished.stdout);
  const md = fs.readFileSync(path.join(l.out, 'windows-report.md'), 'utf8');
  assert.match(md, /Con settings\.json tomado por otro programa .*dos sesiones a la vez/);
});

test('GuidedUpdate_LabRun_Auto_ReachesTheNewVersionByItself', { skip: SKIP }, () => {
  // cada comparación dice cuál es y con qué valores: el registro de la noche guarda sólo el primer renglón del error
  const igual = (actual, expected, que) => assert.deepStrictEqual(actual, expected, `${que}: ${JSON.stringify(actual)}, se esperaba ${JSON.stringify(expected)}`);
  const update = labOn(base, toy, 'update', 'update');
  const s = step(update, 'update', ['--only', 'auto,ask']);
  assert.strictEqual(s.status, 'measured', s.reason);
  igual(s.facts.guided, true, 'el paso siguió la página');
  const v = s.facts.variants.auto;
  assert.ok(v && !v.not_run && !v.threw, `la variante auto corrió (${v && (v.not_run || v.threw)})`);
  // la sesión de antes y la máquina de antes (ya con la capa) también se juzgan: sin hallazgos que rompan
  igual(v.settled.label, 'antes', 'la sesión que asentó la máquina');
  assert.ok(!s.findings.some((f) => /^update:auto:before:/.test(f.id) && f.severity === 'breaks'), s.findings.filter((f) => /before:/.test(f.id)).map((f) => f.id).join(', '));
  // dos versiones de juguete, las dos mayores que la que se ensaya; la máquina se instaló en la primera
  const [before, published] = [TL.nextVersion(TOY.version, 1), TL.nextVersion(TOY.version, 2)];
  assert.deepStrictEqual([v.version_before, v.version_published], [before, published], `versiones de antes y publicada: ${JSON.stringify([v.version_before, v.version_published])}, se esperaba ${JSON.stringify([before, published])}${v.version_unread ? ` (sin versión de antes: ${v.version_unread})` : ''}`);
  const instalacion = v.install.commands.filter((c) => c.step === 'install');
  assert.deepStrictEqual(instalacion.map((c) => c.exit), [0], `salida de la instalación: ${JSON.stringify(instalacion.map((c) => [c.exit, String(c.err || c.stderr || c.out || '').slice(-300)]))}`);
  // con la capa del equipo (que manda aplicar sola), fuera de su ventana, abriendo sesiones: llega sola
  igual(v.team.state.host, 'azure', 'dónde vive la capa del equipo');
  igual(v.out_of_window.done, true, 'fuera de la ventana');
  assert.strictEqual(v.updated_by_itself, true, `quedó en ${v.version_after}; sesiones: ${JSON.stringify(v.sessions.map((x) => [x.label, x.version, x.wait]))}`);
  // «se actualizó» es el número de version.json del árbol instalado, nunca git
  const tree = path.join(update.lab, 'users', 'update-auto', '.tycon', 'harness');
  const despues = [v.version_after, TL.installedVersion(tree), fs.existsSync(path.join(tree, '.git'))];
  assert.deepStrictEqual(despues, [published, published, false], `versión final, la de version.json y si quedó .git: ${JSON.stringify(despues)}, se esperaba ${JSON.stringify([published, published, false])}`);
  igual(v.by_hand, undefined, 'nadie la actualizó a mano');
  assert.deepStrictEqual(v.sessions.map((x) => x.form), ['bash-c', 'default-shell', 'default-shell', 'default-shell'], `formas de las sesiones: ${JSON.stringify(v.sessions.map((x) => x.form))}`);
  for (const x of v.sessions) assert.notStrictEqual(x.wait.ended_by, 'not-finished', `${x.label}: el trabajo desprendido terminó`);
  igual(v.sessions[v.sessions.length - 1].version, published, 'la versión de la última sesión');
  // la foto y el humo, antes y después; ningún hallazgo de git; y la versión cambió
  assert.ok(!('repos' in v.before) && !('repos' in v.after), `la foto no trae repos: antes ${'repos' in v.before}, después ${'repos' in v.after}`);
  assert.ok(v.before_smoke.rows.length > 20 && v.after_smoke.rows.length > 20, `el humo de cada hook, antes y después: ${v.before_smoke.rows.length} y ${v.after_smoke.rows.length} renglones`);
  assert.ok(!s.findings.some((f) => /:repo:|version:not-applied|version:unreadable/.test(f.id)), s.findings.map((f) => f.id).join(', '));
  assert.ok(s.findings.some((f) => f.id === 'update:auto:version:changed' && f.severity === 'noise'), `el hallazgo del cambio de versión: ${JSON.stringify(s.findings.map((f) => [f.id, f.severity]))}`);
  igual([v.answers.updated, v.answers.version.before, v.answers.version.after], [true, before, published], 'lo que contestó el ensayo');
  assert.match(s.facts.same_machine_note, /pwsh-missing/);
  // la máquina instalada sin la carpeta global de hooks de git: con la capa (política auto) el arranque se la
  // pone sola, con el pre-push del arnés adentro — nadie corrió nada
  assert.strictEqual(v.hooks_path_before.value, null, `antes de las sesiones no tenía carpeta global: ${JSON.stringify(v.hooks_path_before)}`);
  assert.ok(v.hooks_path_after.same && v.hooks_path_after.pre_push, `después de las sesiones tiene la del arnés con el pre-push: ${JSON.stringify(v.hooks_path_after)}`);
  assert.ok(!s.findings.some((f) => f.id === 'update:auto:pre-push-not-active'), 'sin el hallazgo del pre-push');

  // ── la máquina que pregunta (sin la capa), con el programa de verdad: no cambia de versión, el estado guarda el aviso
  // QUE NOMBRA la versión publicada, el hook de avisos se lo dice a la persona en la sesión siguiente, y `update --yes`
  // sin una terminal se niega
  const a = s.facts.variants.ask;
  assert.ok(a && !a.not_run && !a.threw, `la variante ask corrió (${a && (a.not_run || a.threw)})`);
  const [askBefore, askPublished] = [TL.nextVersion(TOY.version, 3), TL.nextVersion(TOY.version, 4)];
  igual([a.version_before, a.version_published, a.version_after, a.changed_by_itself, a.team], [askBefore, askPublished, askBefore, false, undefined], `la máquina que pregunta: versiones, si cambió sola y su capa${a.version_unread ? ` (sin versión de antes: ${a.version_unread})` : ''}`);
  assert.ok(a.what_the_dev_is_told.state_notice.includes(askPublished), `el aviso del estado nombra la versión publicada: ${a.what_the_dev_is_told.state_notice}`);
  assert.ok(a.what_the_dev_is_told.hook_said && a.what_the_dev_is_told.hook_said.includes(askPublished), `y un hook de la sesión siguiente se lo dice a la persona: ${a.what_the_dev_is_told.hook_said}`);
  assert.deepStrictEqual([a.by_hand.without_a_terminal, a.by_hand.refused_cleanly, a.by_hand.version], [true, true, askBefore], `sin una terminal se niega y lo dice: ${a.by_hand.said}`);
  igual(a.sessions.map((x) => x.label), ['una', 'otra'], 'las sesiones de la máquina que pregunta');
  igual(s.findings.filter((f) => f.variant === 'ask' && /update:ask:/.test(f.id)).map((f) => f.id), [], 'ninguno de los cuatro hallazgos de la máquina que pregunta');
  igual(Object.keys(s.facts.lab_changes.by_variant).sort(), ['ask', 'auto'], 'cada variante dice lo suyo en lo que el laboratorio cambió');
  // el remoto del laboratorio quedó en el commit que se ensaya, con las publicaciones en el medio
  igual(mainOf(update), toy.commit, 'el remoto quedó en el commit que se ensaya');
  // y el reporte que lee una persona, armado con lo que esta corrida midió de verdad (las fotos, el humo, las sesiones)
  const finished = node([path.join(DIR, 'rehearse.js'), 'finish', '--out', update.out]);
  assert.strictEqual(finished.status, 0, finished.stderr || finished.stdout);
  const md = fs.readFileSync(path.join(update.out, 'windows-report.md'), 'utf8');
  const rx = (number) => number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const said of [
    /## La actualización, sobre una máquina instalada con la página/,
    new RegExp(`\\| auto — .* \\| ${rx(before)} \\| ${rx(published)} \\| ${rx(published)} \\| sí \\|`),
    new RegExp(`\\| ask — .* \\| ${rx(askBefore)} \\| ${rx(askPublished)} \\| ${rx(askBefore)} \\| no cambió \\(pregunta\\) \\|`),
    /\| antes \| default-shell \| salió 0 /, /\| después-4 \| default-shell \| salió 0 /, /\| otra \| default-shell \| salió 0 /,
    /Antes: \d+ hook\(s\) · línea de arranque .* · doctor /, /Después: \d+ hook\(s\) · línea de arranque .* · doctor /,
    /\*\*Lo que se le dijo a la persona\*\*/, new RegExp(`el aviso en el estado: .*${rx(askPublished)}`),
    /`harness\.js update --yes` lanzado sin una terminal: salió \d+ y quedó la versión .* \(se negó y dijo por qué: es lo esperado\)/,
    /- update · auto: carpeta de usuario /, /- update · ask: carpeta de usuario /, /## No ensayado/,
  ]) assert.match(md, said);
  assert.doesNotMatch(md, /no se midió|NO SE PUDO ENSAYAR/, 'nada de lo que esta ejecución midió sale como «no se midió»');
});

// ═══ T17 · el GitHub de juguete sirve entero lo grande ═══════════════════════════════════════════════════════
// El árbol de juguete que arma la noche (lo privado con el público encima) pasa de 256 MB sin comprimir: el servidor no
// puede cortar lo que le lee a git. Un archivo de más de 1 MB (el tope de Node cuando nadie pone otro) alcanza para
// verlo sin armar un repo de cientos de MB.
const getBuffer = (url) => new Promise((resolve, reject) => {
  require('http').get(url, (res) => { const parts = []; res.on('data', (c) => parts.push(c)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(parts) })); }).on('error', reject);
});

test('T17 ToyGitHub_FileOverOneMegabyte_ServedWholeByRawAndCodeload @story-8.268 @ac-13', { skip: SKIP }, async () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'toy-github-big-'));
  let gh = null;
  try {
    // 2 MB que no se comprimen, siempre los mismos: un generador con semilla fija
    const big = Buffer.alloc(2 * 1024 * 1024);
    for (let i = 0, x = 0x2545f491; i < big.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; big[i] = x & 0xff; }
    const work = path.join(dir, 'work');
    fs.mkdirSync(work);
    // con la rama nombrada: raw pide `main`, y un 404 por la rama no sería el del tope
    assert.strictEqual(git(['init', '-q', '-b', 'main'], work).status, 0);
    fs.writeFileSync(path.join(work, 'big.bin'), big);
    assert.strictEqual(git(['add', 'big.bin'], work).status, 0);
    assert.strictEqual(git(['commit', '-q', '-m', 'big file'], work).status, 0);
    const sha = git(['rev-parse', 'HEAD'], work).stdout.trim();
    const bare = path.join(dir, 'big.git');
    assert.strictEqual(git(['clone', '-q', '--bare', work, bare], dir).status, 0);
    gh = TL.startGitHub({ dir: path.join(dir, 'server'), bare, org: TOY.org, name: TOY.repo, env: process.env });
    assert.ok(!gh.problem, gh.problem);
    const raw = await getBuffer(`${gh.raw}/${TOY.org}/${TOY.repo}/main/big.bin`);
    assert.strictEqual(raw.status, 200, `raw contestó ${raw.status}: ${raw.body.toString('utf8', 0, 200)}`);
    assert.ok(raw.body.equals(big), `raw sirvió ${raw.body.length} bytes de ${big.length}`);
    const tgz = await getBuffer(`${gh.archive}/${TOY.org}/${TOY.repo}/tar.gz/${sha}`);
    assert.strictEqual(tgz.status, 200, `codeload contestó ${tgz.status}`);
    assert.ok(require('zlib').gunzipSync(tgz.body).includes(big), 'el comprimido trae el archivo entero');
  } finally {
    if (gh && gh.stop) gh.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
