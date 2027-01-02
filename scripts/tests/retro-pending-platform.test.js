'use strict';
// retro-pending-platform.test.js — un repo de una plataforma declarada por la capa (no Azure DevOps ni GitHub) hace el
// ciclo del merge: el skill de merge la nombra por la capa, el reclamo de la retrospectiva anota su pedido con la
// identidad que da la capa y, cuando el pedido entra, reclama el commit que dejó en main.
//
// La plataforma de estas pruebas es la de GitLab, porque es la que tiene conector además de las dos de siempre; el código
// que se prueba no la nombra. Las pruebas de Azure y GitHub (retro-pending-punta, -correct, -harness-repos, merge-pr)
// siguen corriendo sin cambios en sus aserciones (T8).
//
// stable-data: no toca la red; repos de juguete con git de verdad, una copia del gancho y scripts/tests/lib/fake-glab.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// una ruta escrita de otra forma es la misma (en Windows el gancho anota el repo con `/`)
const { samePath } = require('./lib/path-forms.js');
const { fakeTool } = require('./lib/fake-tool.js');

const ROOT = path.resolve(__dirname, '..', '..');
const FAKE_GLAB = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-glab.js');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p = 'retro-plat-') => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); dirs.push(d); return d; };

const HOST = 'gitlab.example.com';
const GL = { platform: 'gitlab', host: HOST, namespace: 'producto/plataforma', repo: 'servicio' };
const PROYECTO = 'producto/plataforma/servicio';
const ORIGEN_GL = `https://${HOST}/${PROYECTO}.git`;
const github = (repo) => ({ platform: 'github', org: 'acme', repo });
const teamDoc = () => ({ version: 1, public: github('arnes'), profile: github('perfil'), operations: github('operaciones'),
  merge_suites: { repos: [{ repo: GL, rule: 'automatico' }] } });

/** Un árbol con team-repos.json (el repo de GitLab declarado), las integraciones y el estado del glab de mentira. */
function mundo(estado = {}) {
  const tree = tmp('arbol-');
  const ints = tmp('plataformas-');
  for (const n of ['gitlab', 'github', 'azure-devops']) fs.cpSync(path.join(ROOT, 'integrations', n), path.join(ints, n), { recursive: true });
  fs.writeFileSync(path.join(tree, 'team-profile.json'), JSON.stringify({}));
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify(teamDoc()));
  const state = path.join(tmp('glab-'), 'estado.json');
  fs.writeFileSync(state, JSON.stringify(estado));
  return { tree, ints, state };
}

function env(home, m) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GIT_|TYCON_|BUILD_|SYSTEM_|TF_BUILD|CLAUDE_|FAKE_GLAB)/.test(k)) e[k] = v;
  return { ...e, HOME: home, USERPROFILE: home, TYCON_RETRO_LAB_DIRS: '', TYCON_RETRO_ASK_REMOTE: '0', TYCON_RETRO_GATE_FOREIGN_MAX_AGE_DAYS: '100000',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, 'sin-global'),
    GIT_AUTHOR_NAME: 'Lab', GIT_AUTHOR_EMAIL: 'lab@example.com', GIT_COMMITTER_NAME: 'Lab', GIT_COMMITTER_EMAIL: 'lab@example.com',
    ...(m ? { TYCON_TREE: m.tree, TYCON_HOME: path.join(home, '.tycon'), TYCON_INTEGRATIONS_DIR: m.ints, TYCON_GLAB_CMD: FAKE_GLAB, FAKE_GLAB_STATE: m.state } : {}) };
}
function git(dir, args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...args], { env: env(os.tmpdir()), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function commit(dir, nombre) {
  fs.writeFileSync(path.join(dir, nombre), `${nombre}\n`);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', nombre]);
  return git(dir, ['rev-parse', 'HEAD']);
}

/** Un repo bajo el arnés con `origin` en `origen`, `main` y una rama `dev` con un commit más. */
function repo(origen, dir = path.join(tmp(), 'servicio')) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ['init', '--quiet', '-b', 'main']);
  fs.mkdirSync(path.join(dir, '.tycon'));
  fs.writeFileSync(path.join(dir, '.tycon', 'advisors.yaml'), '');
  commit(dir, 'base.txt');
  git(dir, ['remote', 'add', 'origin', origen]);
  git(dir, ['checkout', '--quiet', '-b', 'dev']);
  const punta = commit(dir, 'cambio.txt');
  git(dir, ['checkout', '--quiet', 'main']);
  return { dir, punta };
}

/**
 * Una copia del gancho con sus bibliotecas y un HOME propio: el registro es el de esta prueba. Con `maquina`, esa es la
 * carpeta de repos de la máquina, y el gancho lleva los lectores de `az` y de `gh`; `extra` se suma a su ambiente.
 */
function laboratorio(m, { maquina = null, extra = {} } = {}) {
  const base = tmp();
  const home = path.join(base, 'home');
  const arnes = path.join(base, 'arnes');
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline'), { recursive: true });
  fs.mkdirSync(path.join(arnes, 'scripts', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(arnes, '.dashboard'));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'hooks', 'retro-pending.js'), path.join(arnes, 'scripts', 'hooks', 'retro-pending.js'));
  fs.cpSync(path.join(ROOT, 'scripts', 'lib'), path.join(arnes, 'scripts', 'lib'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib'), path.join(arnes, 'skills', 'tycon-pipeline', 'scripts', 'lib'), { recursive: true });   // la regla de rutas
  if (maquina) fs.cpSync(path.join(ROOT, 'integrations'), path.join(arnes, 'integrations'), { recursive: true });
  const ledger = path.join(home, '.claude', '.tycon-pipeline', 'retro-pending.jsonl');
  const ambiente = { ...env(home, m), ...(maquina ? { TYCON_REPOS_ROOT: maquina } : {}), ...extra };
  const correr = (evento) => {
    const r = spawnSync(process.execPath, [path.join(arnes, 'scripts', 'hooks', 'retro-pending.js')], { input: JSON.stringify(evento), env: ambiente, encoding: 'utf8' });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  };
  return {
    pedido: (command, cwd, salida) => correr({ session_id: 's1', tool_name: 'Bash', tool_input: { command }, cwd, tool_response: { stdout: salida } }),
    cierre: (cwd) => correr({ session_id: 's1', hook_event_name: 'Stop', stop_hook_active: false, cwd }),
    renglones: () => (fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    ledger,
  };
}

const ABRIR = `node scripts/lib/platform/platform.js change-request open --repo '${JSON.stringify(GL)}' --args '{"targetBranch":"main","sourceBranch":"dev"}'`;
const RESPUESTA = (id) => JSON.stringify({ ok: true, value: { id, url: `https://${HOST}/${PROYECTO}/-/merge_requests/${id}` } });

// ── el skill de merge ────────────────────────────────────────────────────────────────────────────────────────────────

test('T1 MergeSkill_NombraLaCapa', () => {
  const lineas = fs.readFileSync(path.join(ROOT, 'skills', 'tycon-merge-to-main', 'SKILL.md'), 'utf8').split('\n');
  const modo = lineas.find((l) => l.startsWith('| `mode` |'));
  const paso9b = lineas.find((l) => /^9b\. \*\*step-09b/.test(l));
  assert.ok(modo && paso9b, 'el SKILL.md trae el renglón del modo y el del paso 9b');
  assert.match(modo, /host: platform/, 'el modo pr nombra la plataforma por la capa');
  assert.match(paso9b, /host: platform/, 'el paso 9b nombra la plataforma por la capa');
  assert.deepStrictEqual(lineas.filter((l) => /gitlab|glab/i.test(l)), [], 'el núcleo no nombra GitLab');
});

// ── el pedido anotado y su entrada ───────────────────────────────────────────────────────────────────────────────────

test('T2 RetroPending_GitlabEsperando', () => {
  const m = mundo();
  const { dir, punta } = repo(ORIGEN_GL);
  const lab = laboratorio(m);
  const r = lab.pedido(ABRIR, dir, RESPUESTA(7));
  assert.match(r.stderr, /pedido 7 a main anotado .*queda esperando que entre/, 'el gancho dice que lo anotó');
  const [e, otra] = lab.renglones();
  assert.ok(e, `el pedido deja su entrada (${r.stderr.trim()})`);
  assert.strictEqual(otra, undefined);
  assert.ok(samePath(e.repoPath, dir), `el repo anotado es el del pedido: ${e.repoPath}`);
  assert.deepStrictEqual([e.sha, e.pr, e.plataforma, e.estado], [punta.slice(0, 12), 7, 'gitlab', 'esperando']);
});

test('T3 RetroPending_GitlabEntra', () => {
  const { dir } = repo(ORIGEN_GL);
  // el pedido entra: el commit de la fusión queda en la línea de main
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'fusion del pedido 7', 'dev']);
  const merge = git(dir, ['rev-parse', 'HEAD']);
  const m = mundo({ mrs: { [PROYECTO]: [{ iid: 7, state: 'merged', title: 'pedido 7', source_branch: 'dev', target_branch: 'main', sha: 'a'.repeat(40),
    author: 'ana', merged_at: '2026-11-24T10:00:00Z', merge_commit_sha: merge }] } });
  git(dir, ['checkout', '--quiet', 'dev']);
  const lab = laboratorio(m);
  lab.pedido(ABRIR, dir, RESPUESTA(7));
  assert.strictEqual(lab.renglones()[0].estado, 'esperando', 'el pedido queda esperando');
  const r = lab.cierre(dir);
  const pedido = lab.renglones().find((x) => x.tipo === 'pedido');
  assert.ok(pedido, `el cierre le preguntó a la capa y anotó lo que supo (${r.stdout}${r.stderr})`);
  assert.deepStrictEqual([pedido.pr, pedido.estado, pedido.merge], [7, 'entro', merge.slice(0, 12)]);
  // el reclamo nombra el commit de la fusión, que está en la línea de main: es el que el latido acepta
  assert.match(r.stdout + r.stderr, new RegExp(`--merge ${merge.slice(0, 12)}`), 'el reclamo pide el latido del commit de la fusión');
  assert.ok(git(dir, ['rev-list', '--first-parent', 'main']).split('\n').includes(merge));
});

// ── la identidad del repo ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * `identidadParaLaCapa` del gancho, cargado con `require` en un proceso aparte (con la entrada cerrada: un gancho que
 * corriera su `main` al cargarse no cuelga la prueba) y con el árbol y las integraciones de `m` en su entorno.
 */
function identidad(dir, m, gancho = path.join(ROOT, 'scripts', 'hooks', 'retro-pending.js')) {
  const programa = `const f = require(${JSON.stringify(gancho)}).identidadParaLaCapa;
    process.stdout.write(JSON.stringify(typeof f === 'function' ? f(${JSON.stringify(dir)}) : { sinFuncion: true }));`;
  const r = spawnSync(process.execPath, ['-e', programa], { env: env(tmp('casa-'), m), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const d = JSON.parse(r.stdout || '{}');
  assert.ok(!d.sinFuncion, 'el gancho exporta identidadParaLaCapa');
  return d;
}

test('T4 RetroPending_IdentidadPorLaCapa', () => {
  const m = mundo();
  assert.deepStrictEqual(identidad(repo(ORIGEN_GL).dir, m), { valor: GL });
  // la de Azure y la de GitHub, como las armaba el gancho antes de la capa (la ruta del origin sin mayúsculas)
  assert.deepStrictEqual(identidad(repo('https://dev.azure.com/acme/Prod/_git/producto').dir, m),
    { valor: { platform: 'azure', org: 'acme', project: 'prod', repo: 'producto' } });
  assert.deepStrictEqual(identidad(repo('git@github.com:acme/producto.git').dir, m), { valor: { platform: 'github', org: 'acme', repo: 'producto' } });
});

test('T5 RetroPending_OriginSinPlataforma', () => {
  const m = mundo();
  const r = identidad(repo('https://git.otro-servidor.example/equipo/servicio.git').dir, m);
  assert.strictEqual(r.valor, undefined, 'no inventa una identidad');
  assert.match(r.problema, /no sé en qué plataforma vive/);
});

/** Una copia del gancho con sus bibliotecas menos la capa de plataforma: `require` de la capa falla. */
function ganchoSinCapa() {
  const arnes = tmp('sin-capa-');
  fs.mkdirSync(path.join(arnes, 'scripts', 'hooks'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'hooks', 'retro-pending.js'), path.join(arnes, 'scripts', 'hooks', 'retro-pending.js'));
  const lib = path.join(ROOT, 'scripts', 'lib');
  fs.cpSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib'), path.join(arnes, 'skills', 'tycon-pipeline', 'scripts', 'lib'), { recursive: true });   // la regla de rutas
  fs.cpSync(lib, path.join(arnes, 'scripts', 'lib'), { recursive: true, filter: (src) => path.relative(lib, src).split(path.sep)[0] !== 'platform' });
  return path.join(arnes, 'scripts', 'hooks', 'retro-pending.js');
}

test('T9 RetroPending_SinCapaAzureGithubIgual', () => {
  const m = mundo();
  const gancho = ganchoSinCapa();
  // Azure y GitHub no dependen de la capa: la misma identidad que en T4
  assert.deepStrictEqual(identidad(repo('https://dev.azure.com/acme/Prod/_git/producto').dir, m, gancho),
    { valor: { platform: 'azure', org: 'acme', project: 'prod', repo: 'producto' } });
  assert.deepStrictEqual(identidad(repo('git@github.com:acme/producto.git').dir, m, gancho), { valor: { platform: 'github', org: 'acme', repo: 'producto' } });
  // otro servidor sí la necesita, y lo dice
  const r = identidad(repo(ORIGEN_GL).dir, m, gancho);
  assert.strictEqual(r.valor, undefined, 'no inventa una identidad');
  assert.match(r.problema, /no pude cargar la capa de plataforma/);
});

// ── el pedido que sólo trae salida de retrospectivas (T-472) ──────────────────────────────────────────────────────────

/**
 * Un pedido que entra con sólo lo de `archivos` y el cierre que le sigue: `{ lab, r, merge }`. Es el bucle de T-472: el
 * latido escribe `.dashboard/metrics-*.json`, eso sube por un pedido, y ese merge volvía a pedir su retrospectiva.
 */
function pedidoQueEntraCon(archivos) {
  const { dir } = repo(ORIGEN_GL);
  git(dir, ['checkout', '--quiet', '-b', 'retro']);
  for (const a of archivos) { fs.mkdirSync(path.dirname(path.join(dir, a)), { recursive: true }); fs.writeFileSync(path.join(dir, a), '{}\n'); }
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'retro del merge anterior']);
  git(dir, ['checkout', '--quiet', 'main']);
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'fusion del pedido 8', 'retro']);
  const merge = git(dir, ['rev-parse', 'HEAD']);
  const m = mundo({ mrs: { [PROYECTO]: [{ iid: 8, state: 'merged', title: 'pedido 8', source_branch: 'retro', target_branch: 'main', sha: 'b'.repeat(40),
    author: 'ana', merged_at: '2026-12-04T10:00:00Z', merge_commit_sha: merge }] } });
  git(dir, ['checkout', '--quiet', 'retro']);
  const lab = laboratorio(m);
  lab.pedido(ABRIR.replace('"sourceBranch":"dev"', '"sourceBranch":"retro"'), dir, RESPUESTA(8));
  return { lab, r: lab.cierre(dir), merge };
}

test('T10 RetroPending_PedidoSoloDashboard_NoPideRetro', () => {
  const { lab, r, merge } = pedidoQueEntraCon(['.dashboard/metrics-abc.json']);
  const salida = r.stdout + r.stderr;
  assert.doesNotMatch(salida, new RegExp(`--merge ${merge.slice(0, 12)}`), `no pide el latido del merge que sólo trae .dashboard/ (${salida})`);
  assert.strictEqual(r.status, 0, salida);
  // la exención queda anotada, como la de un push: se cuenta, no se apaga en silencio
  const pedido = lab.renglones().find((x) => x.tipo === 'pedido');
  assert.ok(pedido, `el cierre anotó lo que supo del pedido (${salida})`);
  assert.strictEqual(pedido.exento, 'solo-tests-docs');
  assert.deepStrictEqual(pedido.archivos, ['.dashboard/metrics-abc.json']);
});

test('T11 RetroPending_PedidoDashboardMasCodigo_PideRetro', () => {
  const { lab, r, merge } = pedidoQueEntraCon(['.dashboard/metrics-abc.json', 'scripts/algo.js']);
  assert.match(r.stdout + r.stderr, new RegExp(`--merge ${merge.slice(0, 12)}`), 'con código, el merge sigue pidiendo su latido');
  assert.strictEqual((lab.renglones().find((x) => x.tipo === 'pedido') || {}).exento, undefined);
});

test('T12 RetroPending_PedidoSoloDashboard_SeJuzgaCuandoLaCopiaTraeElMerge', () => {
  const { lab, merge } = pedidoQueEntraCon(['.dashboard/metrics-abc.json']);
  // lo que anotaba un cierre cuya copia todavía no tenía el merge: el pedido entró, sin juicio de sus archivos
  const sinJuicio = lab.renglones().map((x) => {
    if (x.tipo !== 'pedido') return x;
    const { exento, motivo, archivos, ...resto } = x;
    return resto;
  });
  fs.writeFileSync(lab.ledger, sinJuicio.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const r = lab.cierre(sinJuicio[0].repoPath);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(`--merge ${merge.slice(0, 12)}`), 'con el merge en la copia, no lo reclama');
  const ultimo = lab.renglones().filter((x) => x.tipo === 'pedido').pop();
  assert.strictEqual(ultimo.exento, 'solo-tests-docs', 'la exención queda anotada y se cuenta');
});

// ── el pedido abierto desde la carpeta de otro producto (T-2418) ───────────────────────────────────────────────────────

const ORIGEN_AZ = 'https://dev.azure.com/acme/Prod/_git/servicio';
const ORIGEN_GH = 'https://github.com/acme/servicio.git';
const ABRIR_AZ = 'az repos pr create --org https://dev.azure.com/acme --project Prod --repository servicio --source-branch dev --target-branch main';
const ABRIR_GH = 'gh pr create --repo acme/servicio --base main --head dev --title t --body b';
/** Cómo se abre un pedido del repo `servicio`: por la capa, con `az` y con `gh`, y lo que contesta cada uno. */
const FORMAS = [
  ['la capa', ABRIR, ORIGEN_GL, RESPUESTA(7)],
  ['az', ABRIR_AZ, ORIGEN_AZ, '{"pullRequestId": 7}'],
  ['gh', ABRIR_GH, ORIGEN_GH, 'https://github.com/acme/servicio/pull/7'],
];

/** La carpeta de repos de una máquina: la sesión en `otro/historias`, y lejos de ella un repo por cada `[ruta, origin]`. */
function maquinaCon(...lejanos) {
  const raiz = tmp('maquina-');
  const sesion = repo('https://github.com/acme/historias.git', path.join(raiz, 'otro', 'historias')).dir;
  return { raiz, sesion, lejos: lejanos.map(([ruta, origen]) => repo(origen, path.join(raiz, ...ruta.split('/')))) };
}
/** El aviso que le llega al agente sin que el comando salga como error. */
const avisado = (r) => { const h = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; return h.hookEventName === 'PostToolUse' ? h.additionalContext || '' : ''; };
function quedaSinUbicar(lab, r, caso) {
  assert.deepStrictEqual(lab.renglones(), [], `${caso}: no lo anota contra ningún repo`);
  assert.deepStrictEqual([r.status, r.stderr], [0, ''], `${caso}: abrir un pedido no sale como error`);
  assert.match(avisado(r), /no pude resolver a qué repo fue ese pedido/, `${caso}: lo dice`);
  assert.match(avisado(r), /cuando entre[^]*retro-heartbeat\.js/, `${caso}: dice qué correr cuando entre`);
}

for (const [quien, comando, origen, respuesta] of FORMAS) {
  test(`T13 PedidoConElClonLejos (${quien}): se anota en su repo, no en el de la sesión`, () => {
    const { raiz, sesion, lejos: [{ dir, punta }] } = maquinaCon(['producto/servicio', origen]);
    const lab = laboratorio(mundo(), { maquina: raiz });
    const r = lab.pedido(comando, sesion, respuesta);
    const [e, otra] = lab.renglones();
    assert.ok(e, `el pedido deja su entrada (${r.stdout}${r.stderr})`);
    assert.strictEqual(otra, undefined);
    assert.ok(samePath(e.repoPath, dir), `vino ${e.repoPath}, esperaba ${dir}`);
    assert.deepStrictEqual([e.sha, e.pr, e.estado], [punta.slice(0, 12), 7, 'esperando']);
  });

  test(`T14 PedidoSinClonEnLaMaquina (${quien}): avisa y sale 0`, () => {
    const { raiz, sesion } = maquinaCon(['producto/otra-cosa', 'https://github.com/acme/otra-cosa.git']);
    const lab = laboratorio(mundo(), { maquina: raiz });
    quedaSinUbicar(lab, lab.pedido(comando, sesion, respuesta), quien);
  });
}

test('T15 PedidoConElClonLejos_CuandoEntraPideSuRetro: la sesión que lo abrió no cierra sin el latido, parada en otro producto', () => {
  const { raiz, sesion, lejos: [{ dir }] } = maquinaCon(['producto/servicio', ORIGEN_GL]);
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'fusion del pedido 7', 'dev']);
  const merge = git(dir, ['rev-parse', 'HEAD']);
  const m = mundo({ mrs: { [PROYECTO]: [{ iid: 7, state: 'merged', title: 'pedido 7', source_branch: 'dev', target_branch: 'main', sha: 'a'.repeat(40),
    author: 'ana', merged_at: '2026-11-24T10:00:00Z', merge_commit_sha: merge }] } });
  const lab = laboratorio(m, { maquina: raiz });
  lab.pedido(ABRIR, sesion, RESPUESTA(7));
  const cierre = JSON.parse(lab.cierre(sesion).stdout || '{}');
  assert.strictEqual(cierre.decision, 'block', 'el cierre pide la retrospectiva');
  assert.match(cierre.reason, new RegExp(`servicio" --merge ${merge.slice(0, 12)}`));
});

test('T16 NuncaSeAtribuyeAOtroRepo: con un repo parecido, dos clones o sin la rama escrita, avisa y no anota', () => {
  const capaGh = ABRIR.replace(JSON.stringify(GL), JSON.stringify(github('servicio')));
  const casos = [
    ['el mismo nombre en otro proyecto', ABRIR_AZ, [['producto/servicio', 'https://dev.azure.com/acme/Otro/_git/servicio']]],
    ['el mismo nombre en otra organización', ABRIR_AZ, [['producto/servicio', 'https://dev.azure.com/otra/Prod/_git/servicio']]],
    ['la misma ruta en otro servidor, con az', ABRIR_AZ, [['producto/servicio', `https://${HOST}/acme/prod/servicio.git`]]],
    ['sin la organización escrita', ABRIR_AZ.replace('--org https://dev.azure.com/acme ', ''), [['producto/servicio', ORIGEN_AZ]]],
    ['la rama de origen en una variable', ABRIR_AZ.replace('--source-branch dev', '--source-branch "$RAMA"'), [['producto/servicio', ORIGEN_AZ]]],
    ['sin la rama de origen, con gh', ABRIR_GH.replace('--head dev ', ''), [['producto/servicio', ORIGEN_GH]]],
    ['sin la rama de origen, con la capa', ABRIR.replace(',"sourceBranch":"dev"', ''), [['producto/servicio', ORIGEN_GL]]],
    ['una rama que el único clon no tiene, con az', ABRIR_AZ.replace('--source-branch dev', '--source-branch de-otra-maquina'), [['producto/servicio', ORIGEN_AZ]]],
    ['una rama que el único clon no tiene, con gh', ABRIR_GH.replace('--head dev', '--head de-otra-maquina'), [['producto/servicio', ORIGEN_GH]]],
    ['una rama que el único clon no tiene, con la capa', ABRIR.replace('"sourceBranch":"dev"', '"sourceBranch":"de-otra-maquina"'), [['producto/servicio', ORIGEN_GL]]],
    ['la misma ruta en otro servidor, con gh', ABRIR_GH, [['producto/servicio', `https://${HOST}/acme/servicio.git`]]],
    ['la misma ruta en otra plataforma, con la capa', capaGh, [['producto/servicio', `https://${HOST}/acme/servicio.git`]]],
    ['dos clones del mismo repo, los dos con la rama', ABRIR_GH, [['producto/servicio', ORIGEN_GH], ['copia/servicio', ORIGEN_GH]]],
  ];
  for (const [caso, comando, lejanos] of casos) {
    const { raiz, sesion } = maquinaCon(...lejanos);
    const lab = laboratorio(mundo(), { maquina: raiz });
    quedaSinUbicar(lab, lab.pedido(comando, sesion, ''), caso);
  }
});

test('T21 PedidoConDosClones_ValeElQueTieneLaRama: el repo clonado dos veces se anota en el único clon con la rama de origen', () => {
  const { raiz, sesion, lejos: [sinRama, conRama] } = maquinaCon(['producto/servicio', ORIGEN_GH], ['copia/servicio', ORIGEN_GH]);
  git(sinRama.dir, ['branch', '--quiet', '-D', 'dev']);
  const lab = laboratorio(mundo(), { maquina: raiz });
  lab.pedido(ABRIR_GH, sesion, '');
  const [e] = lab.renglones();
  assert.ok(e && samePath(e.repoPath, conRama.dir), `vino ${e && e.repoPath}, esperaba ${conRama.dir}`);
});

test('T17 PedidoConCdIncierto: con el repo y la rama escritos, el «cd» que puede fallar no impide ubicarlo', () => {
  const { raiz, sesion, lejos: [{ dir }] } = maquinaCon(['producto/servicio', ORIGEN_GH]);
  const lab = laboratorio(mundo(), { maquina: raiz });
  lab.pedido(`cd '${sesion}'; ${ABRIR_GH}`, sesion, '');
  const [e] = lab.renglones();
  assert.ok(e && samePath(e.repoPath, dir), `vino ${e && e.repoPath}, esperaba ${dir}`);
  // sin el repo escrito no se sabe de cuál es: avisa
  const otro = laboratorio(mundo(), { maquina: raiz });
  quedaSinUbicar(otro, otro.pedido(`cd '${sesion}'; ${ABRIR_GH.replace('--repo acme/servicio ', '')}`, sesion, ''), 'sin --repo');
});

test('T18 EmpujeSinUbicar_SigueSaliendoComoError: solo, y en el mismo comando que un pedido sin ubicar', () => {
  const { raiz, sesion } = maquinaCon();
  const EMPUJE = 'git -C "$DESTINO" push origin main';
  for (const comando of [EMPUJE, `${EMPUJE} && ${ABRIR_AZ}`, `${EMPUJE} && ${ABRIR_GH}`, `${EMPUJE} && ${ABRIR}`]) {
    const lab = laboratorio(mundo(), { maquina: raiz });
    const r = lab.pedido(comando, sesion, '');
    assert.deepStrictEqual(lab.renglones(), [], comando);
    assert.strictEqual(r.status, 2, `${comando}: ahí sí entró algo`);
    assert.match(r.stderr, /no pude resolver a qué repo fue ese push a main/, comando);
    assert.strictEqual(/fue ese pedido/.test(r.stderr), comando !== EMPUJE, `${comando}: el pedido también se dice`);
  }
});

test('T19 ElAvisoNoTapaLoAnotado: un pedido que se ubica y otro que no, en el mismo comando', () => {
  const { raiz, sesion, lejos: [{ dir }] } = maquinaCon(['producto/servicio', ORIGEN_GH]);
  const lab = laboratorio(mundo(), { maquina: raiz });
  const r = lab.pedido(`${ABRIR_GH} && ${ABRIR_GH.replace('acme/servicio', 'acme/no-clonado')}`, sesion, '');
  const [e, otra] = lab.renglones();
  assert.ok(e && samePath(e.repoPath, dir), `vino ${e && e.repoPath}, esperaba ${dir}`);
  assert.strictEqual(otra, undefined);
  assert.match(r.stderr, /no pude leer el número del pedido/, 'lo anotado se dice');
  assert.match(r.stderr, /no pude resolver a qué repo fue ese pedido/, 'y lo que no se pudo ubicar también');
});

test('T20 BuscarElClon_NoLePreguntaAGitPorCadaCopia: el origen de las copias se lee del disco, y un clon con sus copias es uno', () => {
  const { raiz, sesion, lejos: [{ dir }, ajeno] } = maquinaCon(['producto/servicio', ORIGEN_GH], ['tercero/ajeno', 'https://github.com/acme/ajeno.git']);
  const copias = ['una', 'dos', 'tres'].map((n) => path.join(raiz, 'tercero', `ajeno--wt-${n}`));
  copias.forEach((c, i) => git(ajeno.dir, ['worktree', 'add', '--quiet', '-b', `copia-${i}`, c, 'main']));
  git(dir, ['worktree', 'add', '--quiet', path.join(raiz, 'producto', 'servicio--wt-x'), 'dev']);
  // `git` envuelto en el PATH: anota cada llamada y llama al de verdad
  const bin = tmp('bin-');
  const binSh = bin.split(path.sep).join('/');
  const deVerdad = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
  fakeTool(bin, 'git', `#!/bin/sh\necho "git $*" >> "${binSh}/llamadas"\nexec "${deVerdad}" "$@"\n`);
  const lab = laboratorio(mundo(), { maquina: raiz, extra: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  lab.pedido(ABRIR_GH, sesion, '');
  const [e] = lab.renglones();
  assert.ok(e && samePath(e.repoPath, dir), `el clon principal: vino ${e && e.repoPath}, esperaba ${dir}`);
  const llamadas = fs.readFileSync(path.join(bin, 'llamadas'), 'utf8').split('\n').filter(Boolean);
  assert.ok(llamadas.some((l) => l.includes('servicio')), 'el envoltorio anota las llamadas');
  assert.deepStrictEqual(llamadas.filter((l) => l.includes('ajeno')), [], 'ninguna llamada a git por las copias de otro repo');
});
