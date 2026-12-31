'use strict';
/**
 * private-pr-publish.test.js — publicar y votar un pedido de un repo que entra sólo con el sí del dueño, con una sola
 * firma (integrations/azure-devops/scripts/publish-private-pr.js), y el cuadro de esa firma (signature-sources.js).
 *
 * La plataforma es el az de mentira (scripts/tests/lib/fake-az.sh, por TYCON_ADO_CMD): ningún caso habla con la red ni
 * toca un pedido de verdad. Cada caso corre en una casa de prueba nueva.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'publish-private-pr.js');
// una ruta como se escribe en la consola: entre comillas y con barras comunes, que valen igual en Windows
const enLaConsola = (p) => `"${p.split(path.sep).join('/')}"`;
const GUION = enLaConsola(TOOL);
const FAKE_AZ = path.join(__dirname, 'lib', 'fake-az.sh');
const PREFIJO = ['TYCON', 'PRIVATE', 'PR', 'PUBLISH'].join('_');
const FIRMA = `escape:${PREFIJO}`;
const PUNTA = 'a'.repeat(40);

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

/** Un árbol con los repos del perfil en Azure, una casa vacía y el az de mentira con un pedido en borrador. */
function mundo({ descripcion = 'Qué cambia: una guía.\nRiesgo: bajo, cambia sólo instrucciones.', repo = 'perfil', origen = 'wt/ajuste', regla = true } = {}) {
  const tree = tmp('arbol-');
  const casa = require('../lib/lab-home.js').casaDePrueba('private-pr-publish');
  dirs.push(casa.dir);
  const home = casa.home;
  fs.writeFileSync(path.join(tree, 'team-profile.json'), '{}');
  const az = (r) => ({ platform: 'azure', org: 'acme', project: 'Equipo', repo: r });
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({
    version: 1, public: { platform: 'github', org: 'acme', repo: 'arnes' }, profile: az('perfil'), operations: az('operaciones'), maintainers: az('mantenimiento'),
  }));
  const fix = tmp('fixaz-');
  const bin = path.join(tmp('az-'), 'az');
  fs.copyFileSync(FAKE_AZ, bin);
  fs.chmodSync(bin, 0o755);
  require('./lib/fake-tool.js').windowsShim(bin);
  fs.writeFileSync(path.join(fix, 'repos-pr.json'), JSON.stringify([{ pullRequestId: 41, org: 'acme', status: 'active', isDraft: true, title: 'Ajuste de una guía',
    description: descripcion, sourceRefName: origen ? `refs/heads/${origen}` : undefined, targetRefName: 'refs/heads/main', repository: { name: repo, project: { name: 'Equipo' } },
    lastMergeSourceCommit: { commitId: PUNTA }, autoCompleteSetBy: null, completionOptions: {} }]));
  if (regla) {
    fs.writeFileSync(path.join(fix, `politicas-id-${repo}.json`), JSON.stringify([{ isEnabled: true, isBlocking: true, isDeleted: false,
      type: { displayName: 'Minimum number of reviewers' }, settings: { minimumApproverCount: 1, creatorVoteCounts: true, resetOnSourcePush: true,
        scope: [{ repositoryId: `id-${repo}`, refName: 'refs/heads/main', matchKind: 'Exact' }] } }]));
  }
  const env = { ...casa.env, TYCON_TREE: tree, TYCON_ADO_CMD: bin, FIXAZ: fix,
    TYCON_PRODUCTION_AUTOINSTALL: '0', TYCON_GUARD_AUTO_UPDATE: '0', TYCON_WORKTREE_SWEEP: '0', TYCON_STUCK_PR_NOTICE: '0', TYCON_OFFICE_LINK: '0' };
  for (const k of Object.keys(env)) if (/^TYCON_(ADO_ORG|PLATFORM|PROFILE|INTEGRATIONS_DIR|AZ_FAIL|AZ_GARBAGE)$|^NODE_TEST_CONTEXT$/.test(k) || k === PREFIJO) delete env[k];
  return { tree, home, fix, env };
}

const llamadas = (m) => { try { return fs.readFileSync(path.join(m.fix, 'llamadas.log'), 'utf8').split('\n').filter(Boolean).map((l) => { const [paso, j] = l.split('\t'); return { paso, args: JSON.parse(j).args }; }); } catch { return []; } };
const valor = (args, k) => args[args.indexOf(k) + 1];

function publicar(m, args = ['--repo', 'profile', '--id', '41'], conFirma = true) {
  const r = spawnSync(process.execPath, [TOOL, ...args], { env: { ...m.env, ...(conFirma ? { [PREFIJO]: '1' } : {}) }, encoding: 'utf8', timeout: 60000, windowsHide: true });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

/** El cuadro de la firma para el comando del guion, armado en otro proceso con la casa de prueba. */
function cuadro(m, comando = `${PREFIJO}=1 node ${GUION} --repo profile --id 41`) {
  const codigo = `const ow = require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'))});
const s = require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'signature-sources.js'))});
const partes = s.partesDe({ firma: ${JSON.stringify(FIRMA)}, comando: ${JSON.stringify(comando)}, cwd: ${JSON.stringify(m.home)} });
const q = partes && !partes.error ? ow.cuadroPara({ firma: ${JSON.stringify(FIRMA)}, comando: ${JSON.stringify(comando)}, destino: 'sesion-de-prueba', cwd: ${JSON.stringify(m.home)}, casa: ${JSON.stringify(m.home)} }) : null;
process.stdout.write(JSON.stringify({ partes, pregunta: q && q.pregunta }));`;
  const r = spawnSync(process.execPath, ['-e', codigo], { env: m.env, encoding: 'utf8', timeout: 60000, windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('UnClick_RepoQuePideVoto_PublicaYVota', () => {
  const m = mundo();
  const r = publicar(m);
  assert.strictEqual(r.code, 0, r.out);
  const ls = llamadas(m);
  const pub = ls.find((l) => l.paso === 'pr-actualizar');
  assert.ok(pub, 'publica el pedido');
  assert.deepStrictEqual(['--draft', '--auto-complete', '--squash', '--delete-source-branch'].map((k) => valor(pub.args, k)), ['false', 'true', 'false', 'true']);
  const voto = ls.find((l) => l.paso === 'pr-votar');
  assert.ok(voto, 'lo vota');
  assert.strictEqual(valor(voto.args, '--vote'), 'approve');
  assert.ok(ls.indexOf(pub) < ls.indexOf(voto), 'primero publica, después vota');
});

test('UnClick_ElPedidoDelCuadro_EsElUnicoQuePublicaYVota', () => {
  for (const [numero, titulo, otro] of [[41, 'Ajuste de una guía', 42], [42, 'Cambio de permisos', 41]]) {
    const m = mundo();
    const est = path.join(m.fix, 'repos-pr.json');
    const leer = () => JSON.parse(fs.readFileSync(est, 'utf8'));
    const [uno] = leer();
    fs.writeFileSync(est, JSON.stringify([uno, { ...uno, pullRequestId: 42, title: 'Cambio de permisos', description: 'Riesgo: alto, cambia quién entra.', sourceRefName: 'refs/heads/wt/permisos' }]));
    // el mismo comando arma el cuadro y corre: los dos leen el número del mismo texto
    const comando = `${PREFIJO}=1 node ${GUION} --repo profile --id ${numero}`;
    const { partes, pregunta } = cuadro(m, comando);
    assert.ok(partes && !partes.error, JSON.stringify(partes));
    assert.ok(pregunta.includes(`perfil ${numero}: «${titulo}»`), pregunta);
    const r = publicar(m, comando.split(`${GUION} `)[1].split(' '));
    assert.strictEqual(r.code, 0, r.out);
    const como = (n) => { const p = leer().find((x) => x.pullRequestId === n); return { borrador: p.isDraft, votos: p.votos || [] }; };
    assert.deepStrictEqual(como(numero), { borrador: false, votos: ['approve'] }, `publica y vota el ${numero}`);
    assert.deepStrictEqual(como(otro), { borrador: true, votos: [] }, `no toca el ${otro}`);
  }
});

test('UnClick_RepoSinVoto_SoloPublica', () => {
  const m = mundo({ repo: 'mantenimiento', regla: false });
  const r = publicar(m, ['--repo', 'maintainers', '--id', '41']);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(llamadas(m).some((l) => l.paso === 'pr-actualizar'));
  assert.ok(!llamadas(m).some((l) => l.paso === 'pr-votar'), 'un repo sin regla de aprobación no se vota');
});

test('UnClick_SinLaFirma_NoTocaNada', () => {
  const m = mundo();
  const r = publicar(m, undefined, false);
  assert.strictEqual(r.code, 2, r.out);
  assert.ok(!llamadas(m).some((l) => l.paso === 'pr-actualizar' || l.paso === 'pr-votar'), r.out);
});

test('UnClick_RamaCompartidaOSinNombre_NoLaBorra', () => {
  for (const origen of ['dev', 'main', 'Main', 'master', 'release/2027.1', null]) {
    const m = mundo({ origen });
    assert.strictEqual(publicar(m).code, 0, String(origen));
    assert.strictEqual(valor(llamadas(m).find((l) => l.paso === 'pr-actualizar').args, '--delete-source-branch'), 'false', String(origen));
  }
});

test('UnClick_FallaPublicar_NoVotaYSale1', () => {
  const m = mundo();
  m.env.TYCON_AZ_FAIL = 'pr-actualizar';
  const r = publicar(m);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /no pude publicar el pedido 41/);
  assert.ok(!llamadas(m).some((l) => l.paso === 'pr-votar'), 'sin publicar no vota');
});

test('UnClick_FallaVotar_DiceQuePublicoYSale1', () => {
  const m = mundo();
  m.env.TYCON_AZ_FAIL = 'pr-votar';
  const r = publicar(m);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /publiqué el pedido 41 y no lo pude votar/);
});

test('UnClick_AzureLoDejaEnBorrador_DiceQueFaltaYSale1', () => {
  for (const [variable, falta] of [['TYCON_AZ_PR_DRAFT_IGNORED', /sigue en borrador/], ['TYCON_AZ_PR_WITHOUT_AUTO', /no tiene el auto-completar/]]) {
    const m = mundo();
    m.env[variable] = '1';
    const r = publicar(m);
    assert.strictEqual(r.code, 1, `${variable}: ${r.out}`);
    assert.match(r.out, falta);
    assert.doesNotMatch(r.out, /publicado y votado/);
  }
});

// 🔴 Falla con: un pedido que Azure completó al publicarlo (con todo aprobado de antes) y sale 1 porque ya no tiene el
//    auto-completar o el voto, con el cambio ya en main (T-2744).
test('UnClick_AzureLoCompletaAlPublicarlo_DiceQueYaEntroYSale0', () => {
  for (const [regla, falla] of [[true, null], [false, null], [true, 'pr-votar']]) {
    const m = mundo({ regla });
    m.env.TYCON_AZ_PR_COMPLETES = '1';
    if (falla) m.env.TYCON_AZ_FAIL = falla;
    const r = publicar(m);
    const caso = `con regla de voto: ${regla}, falla: ${falla}`;
    assert.strictEqual(r.code, 0, `${caso}: ${r.out}`);
    assert.strictEqual(r.out, 'pedido 41 de perfil: publicado; ya entró a main\n', caso);
  }
});

test('UnClick_PedidoAbandonado_NoEsQueEntro_Sale1', () => {
  // sólo «completed» es que entró: un pedido cerrado sin entrar tampoco tiene el auto-completar
  const m = mundo();
  const est = path.join(m.fix, 'repos-pr.json');
  fs.writeFileSync(est, JSON.stringify(JSON.parse(fs.readFileSync(est, 'utf8')).map((p) => ({ ...p, status: 'abandoned' }))));
  m.env.TYCON_AZ_PR_WITHOUT_AUTO = '1';
  const r = publicar(m);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /no tiene el auto-completar/);
  assert.doesNotMatch(r.out, /ya entró/);
});

test('UnClick_SinPoderLeerElPedido_NoPublicaYSale1', () => {
  const m = mundo();
  m.env.TYCON_AZ_FAIL = 'pr-ver';
  const r = publicar(m);
  assert.strictEqual(r.code, 1, r.out);
  assert.ok(!llamadas(m).some((l) => l.paso === 'pr-actualizar'), r.out);
});

test('UnClick_SinPoderLeerLaReglaDeLaRama_VotaIgual', () => {
  // un voto de más no hace daño donde no se pide; uno de menos deja el pedido esperando sin decirlo
  const m = mundo();
  m.env.TYCON_AZ_FAIL = 'politicas';
  const r = publicar(m);
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(llamadas(m).some((l) => l.paso === 'politicas'), 'la regla se pidió');
  assert.ok(llamadas(m).some((l) => l.paso === 'pr-votar'), 'y sin ella lo vota');
});

test('UnClick_ListaDeReposRota_NoPublicaYSale1', () => {
  const m = mundo();
  fs.writeFileSync(path.join(m.tree, 'team-repos.json'), '{');
  const r = publicar(m);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /no pude leer team-repos\.json/);
  assert.ok(!llamadas(m).some((l) => l.paso === 'pr-actualizar'), r.out);
});

test('UnClick_MalLlamadoORepoNoDeclarado_NoTocaNada', () => {
  const m = mundo();
  for (const args of [['--repo', 'profile', '--id', '0'], ['--repo', 'profile', '--id', '41', 'otro'], ['--id', '41', '--repo', 'profile'], ['--repo', '', '--id', '41']]) {
    const r = publicar(m, args);
    assert.strictEqual(r.code, 2, `${args.join(' ')}: ${r.out}`);
  }
  const r = publicar(m, ['--repo', 'inexistente', '--id', '41']);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /no declara el repo «inexistente»/);
  assert.ok(!llamadas(m).some((l) => l.paso === 'pr-actualizar' || l.paso === 'pr-votar'));
});

test('Cuadro_DiceRepoNumeroTituloYRiesgo', () => {
  const m = mundo();
  const { partes, pregunta } = cuadro(m);
  assert.ok(partes && !partes.error, JSON.stringify(partes));
  assert.match(pregunta, /^¿Publicar y votar este pedido\?/);
  assert.ok(pregunta.includes('perfil 41: «Ajuste de una guía»'), pregunta);
  assert.ok(pregunta.includes('Riesgo: bajo, cambia sólo instrucciones'), pregunta);
  assert.ok(pregunta.includes('si alguien le suma un cambio, hay que aprobar de nuevo'), pregunta);
  assert.ok(pregunta.length <= 600, `entra en el teléfono (${pregunta.length})`);
});

test('Cuadro_ConComillasEnCadaPalabra_EsElMismo', () => {
  const m = mundo();
  const { partes, pregunta } = cuadro(m, `${PREFIJO}=1 'node' ${GUION} '--repo' 'profile' '--id' '41'`);
  assert.ok(partes && !partes.error, JSON.stringify(partes));
  assert.ok(pregunta.includes('Riesgo: bajo, cambia sólo instrucciones'), pregunta);
});

test('Cuadro_ElMismoGuionEscritoDeOtraForma_SeArma', () => {
  const m = mundo();
  // el mismo archivo por una carpeta con un espacio en el nombre
  const enlace = path.join(tmp('con espacio '), 'el arnes');
  fs.symlinkSync(ROOT, enlace, 'junction');
  const formas = [`'${TOOL}'`, `"${TOOL}"`, enLaConsola(path.join(enlace, path.relative(ROOT, TOOL)))];
  // en Windows, además, la unidad como la escribe Git Bash
  if (path.sep !== '/') formas.push(TOOL.replace(/^([A-Za-z]):/, (_, u) => `/${u.toLowerCase()}`).split(path.sep).join('/'));
  for (const f of formas) {
    const { partes } = cuadro(m, `${PREFIJO}=1 node ${f} --repo profile --id 41`);
    assert.ok(partes && !partes.error, `${f}: ${JSON.stringify(partes)}`);
  }
});

test('Cuadro_OtraFormaDelGuion_NoSeArma', () => {
  const m = mundo();
  for (const cola of [' 2>&1', ' | tail -3', ' && echo listo', ' --id 42', '\necho listo', ' "$X"', '"2"']) {
    const { partes } = cuadro(m, `${PREFIJO}=1 node ${GUION} --repo profile --id 41${cola}`);
    assert.ok(partes && partes.error, `${cola}: ${JSON.stringify(partes)}`);
    assert.match(partes.error, /forma exacta/);
  }
  // otra variable delante cambiaría el repo o la consola del guion, y el cuadro mostraría otro pedido
  for (const delante of ['TYCON_TREE=otro ', 'TYCON_ADO_CMD=x ']) {
    const { partes } = cuadro(m, `${delante}${PREFIJO}=1 node ${GUION} --repo profile --id 41`);
    assert.ok(partes && partes.error, `${delante}: ${JSON.stringify(partes)}`);
  }
  // otra copia del guion (también en una carpeta con la misma forma), una ruta que depende de dónde corre, u otro node:
  // correrían otro código con el click dado a este cuadro
  const copia = path.join(m.home, 'integrations', 'azure-devops', 'scripts', 'publish-private-pr.js');
  fs.mkdirSync(path.dirname(copia), { recursive: true });
  fs.copyFileSync(TOOL, copia);
  // el mismo archivo por una carpeta con un comodín en el nombre: sin comillas, la consola lo cambiaría por otra
  const comodin = path.join(tmp('comodin-'), 'arnes[1]');
  fs.symlinkSync(ROOT, comodin, 'junction');
  const conComodin = enLaConsola(path.join(comodin, path.relative(ROOT, TOOL)));
  assert.ok(!cuadro(m, `${PREFIJO}=1 node ${conComodin} --repo profile --id 41`).partes.error, 'entre comillas es una ruta más');
  for (const otro of [`node ${enLaConsola(copia)}`, 'node ./publish-private-pr.js', `node ${enLaConsola(path.relative(process.cwd(), TOOL))}`, `${enLaConsola(path.join(m.home, 'node'))} ${GUION}`, `node ${conComodin.slice(1, -1)}`]) {
    const { partes } = cuadro(m, `${PREFIJO}=1 ${otro} --repo profile --id 41`);
    assert.ok(partes && partes.error, `${otro}: ${JSON.stringify(partes)}`);
  }
});

test('Cuadro_RepoSinVoto_DicePublicar', () => {
  const m = mundo({ repo: 'mantenimiento', regla: false });
  const { pregunta } = cuadro(m, `${PREFIJO}=1 node ${GUION} --repo maintainers --id 41`);
  assert.match(pregunta, /^¿Publicar este pedido\?/);
  assert.ok(!pregunta.includes('hay que aprobar de nuevo'), `sin regla de voto, un commit nuevo no pide otra aprobación: ${pregunta}`);
});

test('Cuadro_TituloConSaltos_EnUnRenglon', () => {
  const m = mundo();
  const est = path.join(m.fix, 'repos-pr.json');
  const ps = JSON.parse(fs.readFileSync(est, 'utf8'));
  // un salto de línea y un carácter de control (el que pinta la consola) quedan como un espacio
  ps[0].title = `Ajuste${String.fromCharCode(27)}[31m\nRiesgo: ninguno`;
  fs.writeFileSync(est, JSON.stringify(ps));
  const { partes } = cuadro(m);
  assert.strictEqual(partes.queHace[0], 'perfil 41: «Ajuste [31m Riesgo: ninguno»');
  assert.strictEqual(partes.queHace[1], 'Riesgo: bajo, cambia sólo instrucciones.');
});

test('Cuadro_RiesgoConCaracteresQueNoSeVen_SeMuestraSinEllos', () => {
  // el que pinta la consola, un salto de renglón de control y el que da vuelta el sentido de lectura
  const [pinta, salto, daVuelta] = [27, 0x85, 0x202e].map((n) => String.fromCharCode(n));
  const { partes } = cuadro(mundo({ descripcion: `Riesgo: alto${pinta}[2K,${salto}cambia${daVuelta} permisos.` }));
  assert.strictEqual(partes.queHace[1], 'Riesgo: alto [2K, cambia permisos.');
});

test('Cuadro_SinRiesgoEscrito_NoSeArma', () => {
  for (const descripcion of ['Qué cambia: una guía.', 'Riesgo:', `Riesgo: ${String.fromCharCode(0x200b)}\nQué cambia: una guía.`]) {
    const { partes } = cuadro(mundo({ descripcion }));
    assert.ok(partes && partes.error, `${JSON.stringify(descripcion)}: ${JSON.stringify(partes)}`);
    assert.match(partes.error, /Riesgo:/);
  }
});

test('Cuadro_ListaDeReposRota_DiceQueNoSePudoLeer', () => {
  const m = mundo();
  fs.writeFileSync(path.join(m.tree, 'team-repos.json'), '{');
  const { partes } = cuadro(m);
  assert.ok(partes && partes.error, JSON.stringify(partes));
  assert.match(partes.error, /no pude leer team-repos\.json/);
});

test('Cuadro_SinPoderLeer_NoSeArmaYDiceElMotivo', () => {
  const m = mundo();
  m.env.TYCON_AZ_FAIL = 'pr-ver';
  const { partes } = cuadro(m);
  assert.ok(partes && partes.error, JSON.stringify(partes));
  assert.match(partes.error, /no pude leer el pedido 41/);
});

test('Cuadro_OtroCommit_OtroCuadro', () => {
  const m = mundo();
  const antes = cuadro(m).partes.fuente;
  const est = path.join(m.fix, 'repos-pr.json');
  const ps = JSON.parse(fs.readFileSync(est, 'utf8'));
  ps[0].lastMergeSourceCommit.commitId = 'b'.repeat(40);
  fs.writeFileSync(est, JSON.stringify(ps));
  assert.notStrictEqual(cuadro(m).partes.fuente, antes, 'un commit nuevo pide otro click');
});
