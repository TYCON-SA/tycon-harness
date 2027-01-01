'use strict';
// platform-rules.test.js — las reglas de cada plataforma viajan con su conector y aparecen a demanda.
//
// Lo que no se puede perder:
//   · la regla de los listados de Azure DevOps ya no está en los bloques del CLAUDE.md: vive en el conector, y su bloque
//     está en la lista de retirados, así una máquina que ya lo tiene escrito lo pierde en la próxima actualización (en
//     el CLAUDE.md y en el AGENTS.md), sin tocar lo que la persona escribió alrededor;
//   · el gancho de avisos de extensiones dice las reglas de una plataforma junto con el resultado del primer comando de
//     su CLI (el evento después de la herramienta: el canal que llega al modelo), una vez por sesión, y nunca frena;
//   · sólo las de una plataforma que la organización eligió para algo (el perfil, un repo declarado, el repo de
//     operaciones, o `ado.org` en la máquina): una organización con GitHub no ve las de Azure DevOps, y al revés.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'extension-notices.js');
const PLATFORM = path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js');
const SYNC = path.join(ROOT, 'scripts', 'setup', 'sync-claude-md-blocks.sh');
const BLOCKS = path.join(ROOT, 'claude-md-blocks');
const ADO = path.join(ROOT, 'integrations', 'azure-devops');
const GH = path.join(ROOT, 'integrations', 'github');
const RETIRED = 'ado-runs-list-lag';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const read = (f) => fs.readFileSync(f, 'utf8');
// el primer renglón con texto de las reglas de cada conector: lo que el gancho tiene que haber dicho
const primerRenglon = (f) => read(f).split('\n').find((l) => l.trim() && !/^<!--/.test(l) && !/^#/.test(l)).trim();

/**
 * Una organización de laboratorio: su perfil (`platform`), su team-repos.json (`teamRepos`), `ado.org` en la máquina
 * (`adoOrg`), una copia de los dos conectores (para poder romper sus avisos), un repo donde trabaja la sesión y una
 * carpeta de paquetes vacía.
 */
function org({ platform, teamRepos, adoOrg, perfilRoto = false } = {}) {
  const tree = tmp('arbol-'); const home = tmp('casa-'); const ints = tmp('integraciones-'); const repo = tmp('repo-');
  fs.writeFileSync(path.join(tree, 'team-profile.json'), perfilRoto ? '{ esto no es JSON' : JSON.stringify(platform === undefined ? {} : { integrations: { platform } }));
  if (teamRepos) fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify(teamRepos));
  for (const c of ['azure-devops', 'github']) fs.cpSync(path.join(ROOT, 'integrations', c), path.join(ints, c), { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_TREE: tree, TYCON_HOME: path.join(home, '.tycon'), TYCON_INTEGRATIONS_DIR: ints, TYCON_PACKS_DIR: tmp('paquetes-') };
  // lo que trae quien corre la prueba no entra: una organización o una plataforma de su máquina cambiaría la elección
  for (const k of Object.keys(env)) if (/^TYCON_(ADO_ORG|ADO_PROJECT|PLATFORM|PROFILE|EXTENSION_NOTICES)$|^ADO_ORG$/.test(k)) delete env[k];
  if (adoOrg) env.TYCON_ADO_ORG = adoOrg;
  return { tree, home, ints, repo, env };
}

/** El gancho con un evento; devuelve la salida leída: `{status, ctx, raw, json}`. */
function gancho(o, event) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ cwd: o.repo, ...event }), env: o.env, encoding: 'utf8' });
  let json = null;
  try { json = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch (_) { json = null; }
  const ctx = json && json.hookSpecificOutput ? String(json.hookSpecificOutput.additionalContext || '') : '';
  return { status: r.status, ctx, raw: r.stdout, json };
}
const bash = (session, command, extra = {}) => ({ session_id: session, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command }, ...extra });
const sinDecision = (r) => {
  assert.strictEqual(r.status, 0, r.raw);
  const t = JSON.stringify(r.json || {});
  assert.ok(!/"decision"|permissionDecision/.test(t), `nunca frena: ${t}`);
};
const dijoAdo = (r) => r.ctx.includes(primerRenglon(path.join(ADO, 'rules.md')));
const dijoGh = (r) => r.ctx.includes(primerRenglon(path.join(GH, 'rules.md')));

test('Rules_TravelWithConnector_NotInGlobalBlocks @story-8.85 @ac-34', () => {
  // el bloque se fue de los bloques del CLAUDE.md, y quedó en la lista de retirados con su motivo
  assert.ok(!fs.existsSync(path.join(BLOCKS, `${RETIRED}.md`)), 'el bloque de Azure DevOps no está en claude-md-blocks/');
  const retired = JSON.parse(read(path.join(BLOCKS, 'retired.json')));
  assert.ok(typeof retired[RETIRED] === 'string' && retired[RETIRED].trim().length > 20, 'el retirado lleva su motivo');
  // cada conector trae su regla, con sus puntos
  const ado = read(path.join(ADO, 'rules.md'));
  for (const punto of [/un listado no es evidencia de lo que no muestra/i, /`runs list` está atrasado/, /la cola vive en el grupo de agentes/i,
    /cancelar la corrida no saca su trabajo de la cola/i, /un vigilante avisa; no re-encola/i, /una salida vacía puede ser un comando que falló/i,
    /`succeeded` habla de staging, no de prod/i]) assert.match(ado, punto);
  const gh = read(path.join(GH, 'rules.md'));
  for (const punto of [/The merge strategy for main is set by the merge queue/, /autoMergeRequest/, /`gh pr checks`/, /noreply/]) assert.match(gh, punto);
  pedidoSinGhPr(gh);
  // la línea neutra, y el presupuesto bajó en lo que pesaba el bloque
  assert.match(read(path.join(BLOCKS, 'platform-rules.md')), /las reglas de tu plataforma aparecen la primera vez que usás su CLI/i);
  const budget = JSON.parse(read(path.join(BLOCKS, 'budget.json')));
  assert.ok(!(RETIRED in budget.blocks), 'el bloque retirado no tiene techo');
  assert.ok(budget.total <= 18500 - 4500 + (budget.blocks['platform-rules'] || budget.default), `el total bajó (${budget.total})`);
  assert.ok(budget.total_codex <= 18700 - 4500 + (budget.blocks['platform-rules'] || budget.default), `el total de Codex bajó (${budget.total_codex})`);
  retiradoSeVaDeLoInstalado();
});

/**
 * Donde `gh pr` no anda, el comando que dan las reglas abre el pedido por la API, y el lector del freno de guardar lo toma
 * por un pedido: sale con la ventana de siempre. El que lo lee no es un pedido.
 */
function pedidoSinGhPr(gh) {
  const { comandosQueGuardan } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'save-brake.js'));
  const comandos = gh.split('\n').filter((l) => /^ {4}gh api repos\//.test(l)).map((l) => l.trim());
  assert.equal(comandos.length, 2, comandos.join('\n'));
  const guarda = (c) => comandosQueGuardan(c.replace('<dueño>/<repo>', 'acme/tienda').replace(/<[^>]*>/g, 'x'), ROOT).map((x) => x.tipo);
  assert.deepEqual(guarda(comandos[0]), ['pr'], comandos[0]);
  assert.deepEqual(guarda(comandos[1]), [], comandos[1]);
}

/** Una máquina que ya tiene el bloque escrito lo pierde, en el CLAUDE.md y en el AGENTS.md; lo de la persona queda. */
function retiradoSeVaDeLoInstalado() {
  const home = tmp('casa-sync-');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const viejo = `<!-- TYCON_BLOCK:${RETIRED} START — generado por scripts/setup/sync-claude-md-blocks.sh del arnés -->\nREGLA VIEJA\n<!-- TYCON_BLOCK:${RETIRED} END -->`;
  const antes = '# mis notas\n\nuna regla escrita a mano\n';
  const despues = '\n# después\n\notra regla mía\n';
  const claudeMd = path.join(home, '.claude', 'CLAUDE.md');
  fs.writeFileSync(claudeMd, `${antes}\n${viejo}\n${despues}`);
  const env = { HOME: home, PATH: process.env.PATH, TMPDIR: os.tmpdir(), LANG: 'en_US.UTF-8', TYCON_PROFILE: '0', TYCON_ADO_ORG: 'https://dev.azure.com/acme' };
  // con --check sólo avisa que sobra, y no toca el archivo
  const chk = spawnSync('bash', [SYNC, '--check'], { env, encoding: 'utf8' });
  assert.match(chk.stdout + chk.stderr, new RegExp(`${RETIRED}.*sobra`));
  assert.ok(read(claudeMd).includes('REGLA VIEJA'), '--check no escribe');
  // sin --check lo quita entre sus marcas, y lo de la persona queda como estaba
  const r = spawnSync('bash', [SYNC], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const md = read(claudeMd);
  assert.ok(!md.includes(`TYCON_BLOCK:${RETIRED}`) && !md.includes('REGLA VIEJA'), md);
  assert.ok(md.startsWith(antes), 'lo de antes, igual');
  assert.ok(md.includes(despues.trim()), 'lo de después, igual');
  // el AGENTS.md de Codex, lo mismo
  const A = require(path.join(ROOT, 'scripts', 'setup', 'agents-md-blocks.js'));
  const agents = path.join(home, 'AGENTS.md');
  fs.writeFileSync(agents, `${antes}\n${viejo}\n${despues}`);
  const facts = { integrations: { ado: true }, profile: 'full', response: null, packs: { blocks: [], active: [], why: null }, backup: false, quiet: true, home, env: { ...env }, target: agents };
  const c = A.sync({ ...facts, check: true });
  assert.ok(c.pending && c.lines.some((l) => l.includes(RETIRED) && /sobra/.test(l)), JSON.stringify(c.lines));
  A.sync(facts);
  const ag = read(agents);
  assert.ok(!ag.includes(`TYCON_BLOCK:${RETIRED}`) && !ag.includes('REGLA VIEJA'), ag);
  assert.ok(ag.startsWith(antes) && ag.includes(despues.trim()), 'lo de la persona, igual en AGENTS.md');
}

test('Rules_OnDemand_FirstCliUse_OncePerSession @story-8.85 @ac-35', () => {
  const o = org({ platform: { default: 'github', workItems: 'azure-devops' } });
  // la primera vez de cada plataforma, sus reglas; la segunda, nada; nunca frena
  const a1 = gancho(o, bash('ses-a', 'az pipelines runs list --pipeline-ids 12'));
  sinDecision(a1);
  assert.strictEqual(a1.json.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.ok(dijoAdo(a1) && !dijoGh(a1), a1.raw);
  const a2 = gancho(o, bash('ses-a', 'az pipelines runs list --pipeline-ids 12'));
  sinDecision(a2);
  assert.ok(!dijoAdo(a2), 'la segunda vez, nada');
  const g1 = gancho(o, bash('ses-a', 'gh -R o/r pr checks 7'));
  sinDecision(g1);
  assert.ok(dijoGh(g1) && !dijoAdo(g1), g1.raw);
  // el reconocimiento: un tramo después de otro, opciones antes del subcomando; y lo que no es
  const b1 = gancho(o, bash('ses-b', 'cd x && az --only-show-errors repos pr list'));
  assert.ok(dijoAdo(b1), b1.raw);
  const c1 = gancho(o, bash('ses-c', 'gh repo view pr'));
  sinDecision(c1);
  assert.ok(!dijoGh(c1), 'gh repo view pr no es gh pr');
  assert.ok(!dijoAdo(gancho(o, bash('ses-c', 'echo az pipelines runs list'))), 'un echo no es el CLI');
  assert.ok(dijoAdo(gancho(o, bash('ses-c', 'TOKEN=x az boards query --org q'))), 'con una asignación delante, sí');
  // aunque el comando haya fallado (una salida vacía puede ser un comando que falló): Claude Code lo avisa con
  // PostToolUseFailure, que se contesta con su nombre
  const f1 = gancho(o, bash('ses-d', 'az pipelines runs list', { hook_event_name: 'PostToolUseFailure', error: 'Exit code 1\nERROR: Please run az login' }));
  sinDecision(f1);
  assert.ok(dijoAdo(f1), f1.raw);
  assert.strictEqual(f1.json.hookSpecificOutput.hookEventName, 'PostToolUseFailure');
  assert.ok(!dijoAdo(gancho(o, bash('ses-d', 'az pipelines runs list'))), 'lo dicho tras el fallo cuenta para la sesión');
  // después de compactar, otra vez
  const compacto = gancho(o, { session_id: 'ses-a', hook_event_name: 'SessionStart', source: 'compact' });
  assert.strictEqual(compacto.status, 0);
  assert.ok(dijoAdo(gancho(o, bash('ses-a', 'az pipelines runs list'))), 'tras compactar, lo vuelve a decir');
  // sin session_id sale y no se recuerda
  assert.ok(dijoAdo(gancho(o, bash(undefined, 'az repos pr list'))));
  assert.ok(dijoAdo(gancho(o, bash(undefined, 'az repos pr list'))), 'sin sesión no hay memoria: sale otra vez');
  // un notices.json roto se dice en una línea y no frena
  fs.writeFileSync(path.join(o.ints, 'github', 'notices.json'), '{ roto');
  const roto = gancho(o, bash('ses-e', 'gh pr view 3'));
  sinDecision(roto);
  assert.match(roto.ctx, /avisos de extensiones: .*github.*notices\.json/);
  assert.ok(!dijoGh(roto));
  // el lector acepta after-command con sus comandos, y lo rechaza sin ellos
  const N = require(path.join(ROOT, 'scripts', 'lib', 'extension-notices.js'));
  const ext = tmp('ext-');
  fs.writeFileSync(path.join(ext, 'r.md'), 'regla\n');
  fs.writeFileSync(path.join(ext, 'notices.json'), JSON.stringify({ notices: [{ id: 'a', text: 'r.md', when: 'after-command', commands: ['az pipelines'] }, { id: 'b', text: 'r.md', when: 'after-command' }] }));
  const leido = N.readNotices(ext);
  assert.deepStrictEqual(leido.notices.map((n) => [n.id, n.when, n.commands]), [['a', 'after-command', ['az pipelines']]]);
  assert.match(leido.errors.join('\n'), /\(b\).*commands/);
  // el reconocimiento, directo
  assert.ok(N.matchesCommand('cd x && az --only-show-errors repos pr list', 'az repos'));
  assert.ok(N.matchesCommand('gh -R o/r pr checks 7', 'gh pr'));
  assert.ok(!N.matchesCommand('gh repo view pr', 'gh pr'));
  assert.ok(!N.matchesCommand('git log | grep "az repos"', 'az repos'));
  // lo que está entre comillas o en un heredoc es texto; `$(…)`, `timeout` y las palabras de la terminal no lo esconden
  assert.ok(!N.matchesCommand('ls && printf "%s" "az repos pr list"', 'az repos'));
  assert.ok(!N.matchesCommand('printf "usar\naz repos pr list"', 'az repos'), 'un renglón adentro de comillas no es un comando');
  assert.ok(!N.matchesCommand('cat <<EOF > notas.md\naz repos pr list\nEOF', 'az repos'), 'el cuerpo de un heredoc no es un comando');
  assert.ok(N.matchesCommand('PR=$(az repos pr list --status active)', 'az repos'));
  assert.ok(N.matchesCommand('timeout 30 az pipelines runs list', 'az pipelines'));
  assert.ok(N.matchesCommand('for i in 1 2; do az pipelines runs show --id $i; done', 'az pipelines'));
  assert.ok(N.matchesCommand('/usr/local/bin/gh pr checks 7', 'gh pr'));
  // el manifiesto roto del conector elegido no esconde sus reglas en silencio
  const om = org({ platform: { default: 'azure-devops' } });
  fs.writeFileSync(path.join(om.ints, 'azure-devops', 'integration.json'), '{ roto');
  const m1 = gancho(om, bash('ses-m', 'az pipelines runs list'));
  sinDecision(m1);
  assert.match(m1.ctx, /avisos de extensiones: integración azure-devops: su integration\.json no es válido/, m1.raw);
  // el de un conector que nadie eligió no se dice
  assert.ok(!/integración github/.test(gancho(om, bash('ses-m2', 'gh pr view 3')).ctx));
});

test('Rules_ComandoDeVariasPalabras_EnOrden: un aviso puede pedir el comando entero (`az repos pr create`), no sólo su primera palabra', () => {
  const N = require(path.join(ROOT, 'scripts', 'lib', 'extension-notices.js'));
  // 🔴 mutación: mirar sólo la primera palabra (el aviso del borrador saldría con el primer `az repos pr list` de la sesión)
  assert.ok(N.matchesCommand('az repos pr create --draft true --title "x"', 'az repos pr create'));
  assert.ok(N.matchesCommand('az --only-show-errors repos pr create --org o', 'az repos pr create'));
  assert.ok(N.matchesCommand('cd x && az repos pr create --source-branch b', 'az repos pr create'));
  assert.ok(!N.matchesCommand('az repos pr list --status active', 'az repos pr create'));
  assert.ok(!N.matchesCommand('az repos pr policy queue --id 7 --evaluation-id e', 'az repos pr create'));
  assert.ok(!N.matchesCommand('az repos create pr', 'az repos pr create'), 'en orden');
  assert.ok(!N.matchesCommand('az repos list', 'az repos pr create'));
  // 🔴 (A456) el valor de una opción delante no deja afuera el comando: las palabras van juntas, en cualquier lugar
  assert.ok(N.matchesCommand('az --org o repos pr create', 'az repos pr create'));
  assert.ok(N.matchesCommand('az --org o --project p repos pr create', 'az repos pr create'));
  assert.ok(!N.matchesCommand('az repos pr list --title create', 'az repos pr create'), 'juntas, no sueltas');
  // 🔴 el valor de una opción en el medio tampoco
  assert.ok(N.matchesCommand('az repos pr --org o create', 'az repos pr create'));
  // una palabra sola sigue igual: entre las dos primeras
  assert.ok(N.matchesCommand('gh -R o/r pr checks 7', 'gh pr'));
  assert.ok(!N.matchesCommand('gh repo view pr', 'gh pr'));
});

test('Aviso_PedidoEnBorrador_ValidacionesAMano: el conector de Azure DevOps dice, al abrir un pedido, que en borrador sus validaciones no arrancan solas', () => {
  const N = require(path.join(ROOT, 'scripts', 'lib', 'extension-notices.js'));
  // 🔴 mutación: sin el aviso, el pedido en borrador queda con sus validaciones «en cola» sin corrida, y nadie se entera
  const { notices, errors } = N.readNotices(ADO);
  assert.deepStrictEqual(errors, []);
  const aviso = notices.find((n) => n.id === 'pedido-en-borrador');
  assert.ok(aviso, `sin el aviso pedido-en-borrador: ${notices.map((n) => n.id).join(', ')}`);
  assert.strictEqual(aviso.when, 'after-command');
  assert.deepStrictEqual(aviso.commands, ['az repos pr create']);
  const texto = fs.readFileSync(aviso.file, 'utf8');
  assert.match(texto, /borrador/);
  assert.match(texto, /az repos pr policy queue/);
  assert.match(texto, /una (sola )?vez/, 'encolar una vez, no en un lazo');
  // 🔴 (A456) tras un empuje, la corrida que muestra puede ser de la punta vieja: dice cómo saberlo
  assert.match(texto, /isExpired/);
  assert.match(texto, /buildIsNotCurrent/);
});

test('Rules_TimeoutConOpciones_YSubagenteAparte', () => {
  const N = require(path.join(ROOT, 'scripts', 'lib', 'extension-notices.js'));
  // `-k 5` y `-s KILL` llevan su valor aparte: la duración es la palabra que sigue
  assert.ok(N.matchesCommand('timeout -k 5 10 az pipelines runs list', 'az pipelines'));
  assert.ok(N.matchesCommand('timeout -s KILL 10 gh pr checks 7', 'gh pr'));
  assert.ok(N.matchesCommand('timeout --kill-after=5 --foreground 10 gh pr checks 7', 'gh pr'));
  assert.ok(!N.matchesCommand('timeout -k 5 10 gh repo view pr', 'gh pr'));
  // un subagente comparte la sesión con su madre: lo que se le dijo a él, a ella se le dice igual
  const o = org({ platform: { default: 'azure-devops' } });
  const hijo = gancho(o, bash('ses-s', 'az pipelines runs list', { agent_id: 'agente-1' }));
  sinDecision(hijo);
  assert.ok(dijoAdo(hijo), hijo.raw);
  assert.ok(!dijoAdo(gancho(o, bash('ses-s', 'az pipelines runs list', { agent_id: 'agente-1' }))), 'al mismo subagente, una vez');
  assert.ok(dijoAdo(gancho(o, bash('ses-s', 'az pipelines runs list'))), 'a la madre, aunque ya se lo dijo a su subagente');
});

test('Rules_OtherPlatformNeverShown @story-8.85 @ac-35', () => {
  const chosen = (o) => {
    const r = spawnSync(process.execPath, [PLATFORM, 'chosen'], { env: o.env, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  // sólo GitHub: el CLI de Azure DevOps no trae sus reglas
  const soloGh = org({ platform: { default: 'github' } });
  assert.deepStrictEqual(chosen(soloGh), { ok: true, value: ['github'] });
  const g = gancho(soloGh, bash('s1', 'az repos pr list'));
  sinDecision(g);
  assert.ok(!dijoAdo(g), g.raw);
  assert.ok(dijoGh(gancho(soloGh, bash('s1', 'gh pr view 3'))));
  // sólo Azure DevOps: el de GitHub no trae las suyas
  const soloAdo = org({ platform: { default: 'azure-devops' } });
  assert.deepStrictEqual(chosen(soloAdo), { ok: true, value: ['azure-devops'] });
  assert.ok(!dijoGh(gancho(soloAdo, bash('s2', 'gh pr view 3'))));
  // la organización de hoy: `ado.org` en la máquina, sin elección ni repos declarados, ve las de Azure DevOps
  const hoy = org({ adoOrg: 'https://dev.azure.com/acme' });
  assert.deepStrictEqual(chosen(hoy), { ok: true, value: ['azure-devops'] });
  assert.ok(dijoAdo(gancho(hoy, bash('s3', 'az pipelines runs list'))));
  // la plataforma de un repo declarado también cuenta (aunque el perfil no elija nada)
  const porRepo = org({ teamRepos: { version: 1, public: { platform: 'github', org: 'acme', repo: 'arnes' }, profile: { platform: 'github', org: 'acme', repo: 'perfil' }, operations: { platform: 'azure', org: 'acme', project: 'Ops', repo: 'operaciones' } } });
  assert.deepStrictEqual(chosen(porRepo), { ok: true, value: ['azure-devops', 'github'] });
  // también un repo de historias o uno con su corredor de pruebas: cualquier repo que team-repos.json declara
  const azure = { version: 1, public: { platform: 'azure', org: 'acme', project: 'P', repo: 'arnes' }, profile: { platform: 'azure', org: 'acme', project: 'P', repo: 'perfil' }, operations: { platform: 'azure', org: 'acme', project: 'P', repo: 'operaciones' } };
  const gh = { platform: 'github', org: 'acme', repo: 'producto' };
  assert.deepStrictEqual(chosen(org({ teamRepos: { ...azure, story_index: { repos: [{ repo: gh, mode: 'generated' }] } } })), { ok: true, value: ['azure-devops', 'github'] });
  assert.deepStrictEqual(chosen(org({ teamRepos: { ...azure, stack: { test_runners: [{ name: 'x', detect: 'package.json', command: 'npm test', results: { format: 'junit', path: 'r.xml' }, repos: [{ repo: gh, args: 'unit' }] }] } } })), { ok: true, value: ['azure-devops', 'github'] });
  // nadie eligió nada: ninguna
  assert.deepStrictEqual(chosen(org({})), { ok: true, value: [] });
  // la configuración que no se lee es «no medido», y el gancho lo dice sin mostrar reglas de plataforma
  const roto = org({ perfilRoto: true });
  const c = chosen(roto);
  assert.strictEqual(c.ok, false);
  assert.strictEqual(c.reason, 'no_medido');
  const r = gancho(roto, bash('s4', 'az pipelines runs list'));
  sinDecision(r);
  assert.ok(!dijoAdo(r) && !dijoGh(r));
  assert.match(r.ctx, /avisos de extensiones: .*plataformas/);
  // los dos registran el gancho después de Bash
  const lista = JSON.parse(read(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'))).hooks;
  assert.ok(lista.some((h) => h.event === 'PostToolUse' && h.spec === '@tcg:extension-notices.js' && /(^|\|)Bash(\||$)/.test(h.matcher)), 'Claude Code: después de Bash');
  assert.ok(lista.some((h) => h.event === 'PostToolUseFailure' && h.spec === '@tcg:extension-notices.js' && /(^|\|)Bash(\||$)/.test(h.matcher)), 'Claude Code: después de un Bash que falló');
  const codex = JSON.parse(read(path.join(ROOT, 'adapters', 'codex', 'hooks.json')));
  const post = (codex.hooks || codex).PostToolUse || [];
  assert.ok(post.some((e) => e.matcher === 'Bash' && e.hooks.some((h) => /scripts\/hooks\/extension-notices\.js/.test(h.command))), 'Codex: después de Bash');
});

// ── el aviso «después del comando»: envoltorios, PowerShell, avisos rotos de lo que no aplica y git que no contesta ──

test('Rules_Reconocimiento_EnvoltoriosYPowerShell @story-8.85', () => {
  const N = require(path.join(ROOT, 'scripts', 'lib', 'extension-notices.js'));
  // un grupo de la terminal, sudo y xargs no esconden el CLI; sus opciones con valor tampoco
  assert.ok(N.matchesCommand('{ gh pr checks 7; }', 'gh pr'));
  assert.ok(N.matchesCommand('sudo gh pr list', 'gh pr'));
  assert.ok(N.matchesCommand('sudo -E -u bot gh pr list', 'gh pr'));
  assert.ok(!N.matchesCommand('sudo -u gh ls pr', 'gh pr'), 'el valor de -u no es el CLI');
  assert.ok(N.matchesCommand('xargs gh pr view', 'gh pr'));
  assert.ok(N.matchesCommand('echo 7 | xargs -n 1 gh pr view', 'gh pr'));
  assert.ok(N.matchesCommand('cat ids | xargs -I {} gh pr view {}', 'gh pr'));
  assert.ok(!N.matchesCommand('xargs echo gh pr view', 'gh pr'), 'xargs echo no corre gh');
  // las formas de PowerShell: la asignación delante, con o sin espacios y con paréntesis, y el operador de llamada
  for (const c of ['$x = az repos pr list', '$x=az repos pr list', '$prs = (az repos pr list)', '& az repos pr list']) {
    assert.ok(N.matchesCommand(c, 'az repos', { powershell: true }), c);
  }
  assert.ok(!N.matchesCommand('$x = "az repos pr list"', 'az repos', { powershell: true }), 'entre comillas es texto');
});

test('Rules_AvisoRotoDeLoQueNoAplica_NoSeDice @story-8.85', () => {
  // el notices.json roto de un conector que nadie eligió, o de un paquete apagado en el repo, no se dice en cada comando
  const o = org({ platform: { default: 'github' } });
  fs.writeFileSync(path.join(o.ints, 'azure-devops', 'notices.json'), '{ roto');
  const packs = tmp('paquetes-');
  fs.mkdirSync(path.join(packs, 'apagado'));
  fs.writeFileSync(path.join(packs, 'apagado', 'pack.json'), JSON.stringify({ name: 'apagado', description: 'de prueba' }));
  fs.writeFileSync(path.join(packs, 'apagado', 'notices.json'), '{ roto');
  fs.mkdirSync(path.join(o.repo, '.tycon'));
  fs.writeFileSync(path.join(o.repo, '.tycon', 'advisors.yaml'), 'packs: []\n');
  o.env.TYCON_PACKS_DIR = packs;
  o.env.TYCON_PACKS_DEFAULT = 'all';
  const g = gancho(o, bash('ses-r', 'gh pr view 3'));
  sinDecision(g);
  assert.ok(dijoGh(g), g.raw);
  assert.doesNotMatch(g.ctx, /azure-devops|apagado/, 'ni el conector no elegido ni el paquete apagado');
  assert.strictEqual(gancho(o, bash('ses-r', 'ls -la')).raw, '', 'un comando cualquiera: nada');
  // en un repo donde el paquete sí está activo, su notices.json roto se dice
  const activo = tmp('repo-');
  execFileSync('git', ['init', '-q', activo]);
  const a = gancho({ ...o, repo: activo }, bash('ses-r2', 'ls -la'));
  assert.match(a.ctx, /paquete apagado: notices\.json no es JSON válido/, a.raw);
  assert.doesNotMatch(a.ctx, /azure-devops/);
});

test('Rules_GitNoAbreLaCarpeta_LasDePlataformaSalen @story-8.85', () => {
  // sin saber si la carpeta es un repo no se sabe qué paquetes están activos, pero las reglas de una plataforma no
  // dependen del repo: salen igual
  const o = org({ platform: { default: 'azure-devops' } });
  const packs = tmp('paquetes-');
  fs.mkdirSync(path.join(packs, 'producto', 'notices'), { recursive: true });
  fs.writeFileSync(path.join(packs, 'producto', 'pack.json'), JSON.stringify({ name: 'producto', description: 'de prueba' }));
  fs.writeFileSync(path.join(packs, 'producto', 'notices', 'p.md'), 'REGLA-DEL-PAQUETE\n');
  fs.writeFileSync(path.join(packs, 'producto', 'notices.json'), JSON.stringify({ notices: [{ id: 'p', text: 'notices/p.md', when: 'after-command', commands: ['az pipelines'] }] }));
  o.env.TYCON_PACKS_DIR = packs;
  o.env.TYCON_PACKS_DEFAULT = 'all';
  // un worktree cuyo .git apunta a una carpeta que ya no está: git no lo abre
  const roto = tmp('worktree-roto-');
  fs.writeFileSync(path.join(roto, '.git'), `gitdir: ${path.join(roto, 'no-esta', '.git', 'worktrees', 'x')}\n`);
  const r = gancho({ ...o, repo: roto }, bash('ses-g', 'az pipelines runs list'));
  sinDecision(r);
  assert.ok(dijoAdo(r), `las de la plataforma salen: ${r.raw}`);
  assert.ok(!r.ctx.includes('REGLA-DEL-PAQUETE'), 'la del paquete no: no se sabe si está activo');
  assert.match(r.ctx, /no se pudo saber si .* es un repo/);
});
