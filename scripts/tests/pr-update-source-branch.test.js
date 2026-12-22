'use strict';
// pr-update-source-branch.test.js — el freno de pedidos juzga `--delete-source-branch` de un `az repos pr update` con la
// rama del pedido, que le pregunta a la plataforma (scripts/lib/pr-source-branch.js con el conector de Azure DevOps). Antes
// el `update` frenaba `true` siempre y el mensaje terminaba con la regla de crear («false sólo desde dev…»): reponer el
// auto-completar de una rama story/… no tenía salida (con false pedía true, con true pedía false).
// Todo con un az de mentira (tests/lib/fake-az.sh) y un repo cuyo remoto es de Azure DevOps.
// Correr: cd scripts/tests && HOME=$(mktemp -d) node --test pr-update-source-branch.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'pr-auto-complete-guard.js');
const FAKE_AZ = path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-az.sh');

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

// `org`: la organización del pedido; el az de mentira no lo encuentra si el comando nombra otra
const pedido = (n, rama) => ({ pullRequestId: n, org: 'acme', status: 'active', isDraft: false, title: `pedido ${n}`, sourceRefName: `refs/heads/${rama}`,
  targetRefName: 'refs/heads/main', repository: { name: 'Backend', project: { name: 'Producto' } } });

/** Un mundo con el perfil en Azure DevOps, el az de mentira con los pedidos 7 (story/7) y 8 (dev), y el repo del remoto. */
function mundo() {
  const tree = tmp('arbol-');
  const home = tmp('casa-');
  fs.writeFileSync(path.join(tree, 'team-profile.json'), JSON.stringify({ integrations: { platform: { default: 'azure-devops' } } }));
  fs.writeFileSync(path.join(tree, 'team-repos.json'), JSON.stringify({ version: 1, public: { platform: 'github', org: 'acme', repo: 'arnes' },
    profile: { platform: 'github', org: 'acme', repo: 'perfil' }, operations: { platform: 'github', org: 'acme', repo: 'operaciones' } }));
  const fix = tmp('fixaz-');
  fs.writeFileSync(path.join(fix, 'repos-pr.json'), JSON.stringify([pedido(7, 'story/7-algo'), pedido(8, 'dev')]));
  const az = path.join(tmp('az-'), 'az');
  fs.copyFileSync(FAKE_AZ, az);
  fs.chmodSync(az, 0o755);
  require('./lib/fake-tool.js').windowsShim(az); // en Windows Node no lanza un guion sin extensión: el doble lleva su .exe
  const repo = tmp('repo-');
  const git = (...a) => spawnSync('git', ['-C', repo, '-c', 'maintenance.auto=false', ...a], { encoding: 'utf8' });
  git('init', '-q');
  git('remote', 'add', 'origin', 'https://dev.azure.com/acme/Producto/_git/Backend');
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_TREE: tree, TYCON_INTEGRATIONS_DIR: path.join(ROOT, 'integrations'),
    TYCON_HOME: path.join(home, '.tycon'), TYCON_ADO_CMD: az, FIXAZ: fix };
  for (const k of Object.keys(env)) if (/^TYCON_(ADO_ORG|PLATFORM|PROFILE|PR_BY_HAND)$/.test(k)) delete env[k];
  delete env.TYCON_PR_AUTO_COMPLETE_GUARD;
  return { env, repo };
}

function frenar(m, command) {
  const r = spawnSync(process.execPath, [GUARD], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: m.repo }), env: m.env, encoding: 'utf8', timeout: 30000 });
  return { code: r.status, err: r.stderr || '' };
}
const upd = (n, v, extra = '') => `az repos pr update --id ${n} --auto-complete true --squash false ${extra}--delete-source-branch ${v}`;

// 🔴 Falla con: el freno de antes, que frena `true` en todo `update` (el pedido de una rama story/… no podía borrarla).
test('PrUpdate_EphemeralBranch_TrueGoesFalseStops — un pedido de una rama efímera: true pasa y false frena', () => {
  const m = mundo();
  assert.strictEqual(frenar(m, upd(7, 'true')).code, 0, 'true desde story/7 pasa');
  const r = frenar(m, upd(7, 'false'));
  assert.strictEqual(r.code, 2, 'false desde story/7 frena: la rama quedaría viva');
  assert.match(r.err, /story\/7-algo/, 'el motivo nombra la rama');
  assert.match(r.err, /va `--delete-source-branch true`/, 'y dice el valor que va');
});

test('PrUpdate_LongLivedBranch_FalseGoesTrueStops — un pedido de dev: false pasa y true frena', () => {
  const m = mundo();
  assert.strictEqual(frenar(m, upd(8, 'false')).code, 0, 'false desde dev pasa');
  const r = frenar(m, upd(8, 'true'));
  assert.strictEqual(r.code, 2);
  assert.match(r.err, /borraría `dev`/);
});

// 🔴 Falla con: un mensaje del update que termina con la regla de crear («false sólo desde dev…»), que contradice lo que pide.
test('PrUpdate_Message_HasNoCreateRule — el mensaje de un update no trae la regla de crear', () => {
  const m = mundo();
  const r = frenar(m, upd(7, 'false'));
  assert.doesNotMatch(r.err, /az repos pr create \.\.\./, 'no propone un create');
  assert.doesNotMatch(r.err, /sólo desde dev, develop, main o master: las demás ramas/, 'ni la línea de crear');
  assert.match(r.err, /el mismo update lleva/);
});

// 🔴 Falla con: un freno que confía en una rama que no pudo leer, o que la pregunta en otro repo u otra organización.
test('PrUpdate_BranchUnknown_TrueStopsFalseGoes — sin la rama (pedido que no existe, otra organización, otra carpeta, sin detección), true frena y false pasa', () => {
  const m = mundo();
  const casos = [
    ['pedido que no existe', (v) => upd(99, v)],
    ['otra organización', (v) => upd(7, v, '--org https://dev.azure.com/otra ')],
    ['la misma organización, escrita', (v) => upd(7, v, '--org https://dev.azure.com/acme ')],
    ['cambia de carpeta', (v) => `cd /tmp && ${upd(7, v)}`],
    ['sin detección', (v) => upd(7, v, '--detect false ')],
    ['dos organizaciones', (v) => upd(7, v, '--org https://dev.azure.com/acme --organization https://dev.azure.com/otra ')],
    ['otra carpeta con env -C', (v) => `env -C /tmp ${upd(7, v)}`],
    ['otra carpeta entre llaves', (v) => `{ cd /tmp; ${upd(7, v)}; }`],
    ['cd en otra línea', (v) => `echo x\ncd /tmp\n${upd(7, v)}`],
    ['una variable delante', (v) => `AZURE_DEVOPS_EXT_ORG=otra ${upd(7, v)}`],
  ];
  for (const [nombre, c] of casos) {
    const conTrue = frenar(m, c('true'));
    const conFalse = frenar(m, c('false'));
    if (nombre === 'la misma organización, escrita') {
      assert.deepStrictEqual([conTrue.code, conFalse.code], [0, 2], `${nombre}: con la rama leída, como un story`);
      continue;
    }
    assert.strictEqual(conTrue.code, 2, `${nombre}: true frena`);
    assert.match(conTrue.err, /no pude leer la rama del pedido/, `${nombre}: dice que no pudo leerla`);
    assert.strictEqual(conFalse.code, 0, `${nombre}: false pasa`);
  }
});

// 🔴 Falla con: un freno que pregunta en GitHub la rama de un pedido que az busca en Azure DevOps.
test('PrUpdate_OriginOnAnotherPlatform_NoBranch — con el origin en otra plataforma no se pregunta: true frena', () => {
  const m = mundo();
  spawnSync('git', ['-C', m.repo, 'remote', 'set-url', 'origin', 'https://github.com/acme/backend.git']);
  // un gh de mentira que sí contesta el pedido 7 desde una rama efímera: sin el chequeo, el freno la tomaría
  const estado = path.join(tmp('gh-'), 'estado.json');
  fs.writeFileSync(estado, JSON.stringify({ pulls: { 'acme/backend': [{ number: 7, state: 'open', title: 'a', head: { ref: 'story/7', sha: 'a1' }, base: { repo: { full_name: 'acme/backend' } }, user: { login: 'x', type: 'User' } }] } }));
  Object.assign(m.env, { TYCON_GH_CMD: path.join(ROOT, 'scripts', 'tests', 'lib', 'fake-gh.js'), FAKE_GH_STATE: estado });
  const r = frenar(m, upd(7, 'true'));
  assert.strictEqual(r.code, 2);
  assert.match(r.err, /no pude leer la rama del pedido/);
});

// 🔴 Falla con: un freno que da por «no es un único az» un comando con llaves o paréntesis entre comillas (un título
// `fix(x): …`, un `--query '{…}'`). Pasó al publicar el pedido 7310: dijo que no podía leer la rama y exigió false.
test('A391-Comillas_NoCambianDeCarpeta — llaves y paréntesis entre comillas no impiden leer la rama; una sustitución sí', () => {
  const m = mundo();
  const extra = `--title "fix(credenciales): el token" --query '{s:status,d:isDraft}' `;
  assert.strictEqual(frenar(m, upd(7, 'true', extra)).code, 0, 'de una rama efímera, true pasa: la rama se leyó');
  const dev = frenar(m, upd(8, 'true', extra));
  assert.strictEqual(dev.code, 2);
  assert.match(dev.err, /borraría `dev`/, 'de dev frena por la rama leída, no por no poder leerla');
  // la última: un `$'\''` (comilla escapada en el citado de bash) no da vuelta qué está entre comillas
  for (const sust of ['"$(cat titulo.txt)"', '"`cat titulo.txt`"', `$'\\'' --merge-commit-message "$(cat titulo.txt) '"`]) {
    const r = frenar(m, upd(7, 'true', `--title ${sust} `));
    assert.strictEqual(r.code, 2, `${sust}: entre comillas dobles corre igual: true frena`);
    assert.match(r.err, /no pude leer la rama del pedido/, `${sust}: dice que no pudo leerla`);
  }
});

// 🔴 Falla con: un freno que sólo pregunta la rama en el repo de la carpeta. Una sesión parada en otro repo (el público)
// que actualiza un pedido de otra organización (el privado, con `--org` escrita) nunca la podía leer.
test('A391-OrgEscrita_DesdeOtroRepo_PreguntaEnEsaOrganizacion — con la organización escrita, la rama se pregunta ahí aunque la carpeta sea de otro repo', () => {
  const m = mundo();
  spawnSync('git', ['-C', m.repo, 'remote', 'set-url', 'origin', 'https://github.com/acme/arnes.git']);
  const org = '--org https://dev.azure.com/acme ';
  assert.strictEqual(frenar(m, upd(7, 'true', org)).code, 0, 'de una rama efímera de acme, true pasa');
  const dev = frenar(m, upd(8, 'true', org));
  assert.strictEqual(dev.code, 2);
  assert.match(dev.err, /borraría `dev`/, 'de dev frena por la rama leída en acme');
  const otra = frenar(m, upd(7, 'true', '--org https://dev.azure.com/otra '));
  assert.strictEqual(otra.code, 2, 'en otra organización el pedido 7 no está: true frena');
  assert.match(otra.err, /no pude leer la rama del pedido/);
  const sinOrg = frenar(m, upd(7, 'true'));
  assert.strictEqual(sinOrg.code, 2, 'sin la organización escrita, desde otro repo no se pregunta');
  assert.match(sinOrg.err, /no pude leer la rama del pedido/);
});

test('PrUpdate_PublishDraft_UsesTheBranch — publicar un borrador de una rama efímera con true pasa', () => {
  const m = mundo();
  assert.strictEqual(frenar(m, upd(7, 'true', '--draft false ')).code, 0);
  assert.strictEqual(frenar(m, upd(8, 'true', '--draft false ')).code, 2, 'de dev, true frena');
});

// 🔴 Falla con: un update que puede completar el pedido sin `--delete-source-branch` no pregunta la rama. Si el pedido de
// dev ya traía «borrar la rama al completar» (creado por otro camino), al completarse la plataforma borra dev.
test('8.225-UpdateQueCompleta_SinLaBandera_PreguntaLaRama @story-8.225 @ac-1 — un update que puede completar el pedido sin la bandera: de dev frena y pide false; de una rama efímera pasa; sin la rama, pasa como antes', () => {
  const m = mundo();
  const formas = [
    ['--auto-complete true', (n) => `az repos pr update --id ${n} --auto-complete true --squash false`],
    ['--status completed', (n) => `az repos pr update --id ${n} --status completed`],
    ['--bypass-policy true', (n) => `az repos pr update --id ${n} --status completed --bypass-policy true --bypass-policy-reason urgente`],
  ];
  for (const [nombre, c] of formas) {
    const dev = frenar(m, c(8));
    assert.strictEqual(dev.code, 2, `${nombre}: de dev frena`);
    assert.match(dev.err, /--delete-source-branch false/, `${nombre}: pide false`);
    assert.match(dev.err, /`dev`/, `${nombre}: nombra la rama`);
    assert.strictEqual(frenar(m, c(7)).code, 0, `${nombre}: de una rama efímera pasa`);
    assert.strictEqual(frenar(m, c(99)).code, 0, `${nombre}: sin poder leer la rama pasa, como antes`);
  }
  assert.strictEqual(frenar(m, 'az repos pr update --id 8 --title nuevo').code, 0, 'un update que no completa el pedido no pregunta');
  assert.strictEqual(frenar(m, 'az repos pr update --id 8 --status completed --delete-source-branch false').code, 0, 'con false escrito, de dev pasa');
});

// 🔴 Falla con: las descripciones del freno dicen «Sin red» y no nombran la pregunta a la plataforma.
test('8.225-Descripciones_NombranLaConsulta @story-8.225 @ac-5 — lo que la instalación dice del freno nombra la pregunta de la rama', () => {
  const lista = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'), 'utf8')).hooks;
  const label = lista.find((h) => h.spec === '@tcg:pr-auto-complete-guard.js').label;
  assert.doesNotMatch(label, /Sin red\./);
  assert.match(label, /le pregunta la rama a la plataforma/);
  const efectos = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'install-effects.json'), 'utf8'));
  const efecto = efectos.effects.find((x) => x.id === 'PreToolUse:@tcg:pr-auto-complete-guard.js');
  assert.match(String(efecto.network), /Azure DevOps: la rama de un pedido/);
});

test('PrUpdate_OrgName_Forms — la organización escrita como nombre o como dirección que termina en él', () => {
  const { mismaOrg } = require('../lib/pr-source-branch.js');
  assert.strictEqual(mismaOrg('https://dev.azure.com/Acme/', 'acme'), true);
  assert.strictEqual(mismaOrg('acme', 'Acme'), true);
  assert.strictEqual(mismaOrg('https://dev.azure.com/acme/Producto', 'acme'), false, 'con algo detrás no se da por la misma');
  assert.strictEqual(mismaOrg('https://dev.azure.com/notacme', 'acme'), false, 'otra que termina igual no cuenta');
  assert.strictEqual(mismaOrg('https://dev.azure.com/acme', ''), false);
});

// ── T-1842: publicar un pedido del repo que entra sólo con el sí del dueño frena igual que crearlo, y la organización
// de Azure DevOps se lee igual escrita de cualquiera de sus formas. Caso que lo motivó: un borrador del repo privado se
// publicó con `az repos pr update --id N --org https://<org>.visualstudio.com --draft false --auto-complete true …` desde
// la copia de otro repo: el freno no leía esa forma de la organización, no supo de qué rama ni de qué repo era el pedido
// y sólo objetó `--delete-source-branch`; con `--org https://dev.azure.com/<org>` pasaba sin pedir nada, y el pedido
// entró solo. Un laboratorio: el freno copiado a un arnés con su team-repos.json (el repo de mantenimiento) y un pedido
// del repo privado y uno de un repo de producto de la misma organización.
const pedidoDe = (n, repo, proyecto, rama, borrador) => ({ pullRequestId: n, org: 'acme', status: 'active', isDraft: borrador, title: `pedido ${n}`,
  sourceRefName: `refs/heads/${rama}`, targetRefName: 'refs/heads/main', repository: { name: repo, project: { name: proyecto } } });

/**
 * Un mundo: el arnés del laboratorio declara el repo de mantenimiento (`acme/Mantenimiento/arnes-privado`); el az de
 * mentira tiene el pedido 41 del repo privado (borrador, de una rama efímera) y el 42 de un repo de producto de la misma
 * organización. Tres carpetas: una del arnés público (GitHub), la del repo privado y la del producto.
 */
function mundoPrivado() {
  const lab = tmp('arnes-');
  fs.mkdirSync(path.join(lab, 'scripts', 'hooks'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'hooks', 'pr-auto-complete-guard.js'), path.join(lab, 'scripts', 'hooks', 'pr-auto-complete-guard.js'));
  for (const d of ['lib', 'setup']) fs.symlinkSync(path.join(ROOT, 'scripts', d), path.join(lab, 'scripts', d));
  for (const d of ['skills', 'integrations']) fs.symlinkSync(path.join(ROOT, d), path.join(lab, d));
  fs.writeFileSync(path.join(lab, 'team-profile.json'), JSON.stringify({ integrations: { platform: { default: 'azure-devops' } } }));
  fs.writeFileSync(path.join(lab, 'team-repos.json'), JSON.stringify({ version: 1, public: { platform: 'github', org: 'acme', repo: 'arnes' },
    maintainers: { platform: 'azure', org: 'acme', project: 'Mantenimiento', repo: 'arnes-privado' } }));
  const fix = tmp('fixaz-');
  fs.writeFileSync(path.join(fix, 'repos-pr.json'), JSON.stringify([
    pedidoDe(41, 'arnes-privado', 'Mantenimiento', 'wt/historia-9-3', true),
    pedidoDe(42, 'Backend', 'Producto', 'story/42-algo', true),
  ]));
  const az = path.join(tmp('az-'), 'az');
  fs.copyFileSync(FAKE_AZ, az);
  fs.chmodSync(az, 0o755);
  require('./lib/fake-tool.js').windowsShim(az); // en Windows Node no lanza un guion sin extensión: el doble lleva su .exe
  const carpeta = (origin) => {
    const repo = tmp('repo-');
    const git = (...a) => spawnSync('git', ['-C', repo, '-c', 'maintenance.auto=false', ...a], { encoding: 'utf8' });
    git('init', '-q');
    git('remote', 'add', 'origin', origin);
    return repo;
  };
  const home = tmp('casa-');
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_TREE: lab, TYCON_INTEGRATIONS_DIR: path.join(ROOT, 'integrations'),
    TYCON_HOME: path.join(home, '.tycon'), TYCON_ADO_CMD: az, FIXAZ: fix };
  for (const k of Object.keys(env)) if (/^TYCON_(ADO_ORG|PLATFORM|PROFILE|PR_BY_HAND)$/.test(k)) delete env[k];
  delete env.TYCON_PR_AUTO_COMPLETE_GUARD;
  return {
    env,
    guard: path.join(lab, 'scripts', 'hooks', 'pr-auto-complete-guard.js'),
    publico: carpeta('https://github.com/acme/arnes.git'),
    privado: carpeta('https://dev.azure.com/acme/Mantenimiento/_git/arnes-privado'),
    producto: carpeta('https://dev.azure.com/acme/Producto/_git/Backend'),
  };
}

function frenarEn(m, command, cwd) {
  const r = spawnSync(process.execPath, [m.guard], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }), env: m.env, encoding: 'utf8', timeout: 30000 });
  return { code: r.status, err: r.stderr || '' };
}
// las formas de la misma organización: la nueva, la vieja, con barra final y en mayúsculas
const ORGS = ['https://dev.azure.com/acme', 'https://acme.visualstudio.com', 'https://dev.azure.com/ACME/', 'https://Acme.VisualStudio.com/'];
const publicar = (n, org, borrar = 'true') => `az repos pr update --id ${n} --org ${org} --draft false --delete-source-branch ${borrar} --auto-complete true --squash false`;

// 🔴 Falla con: el freno de antes. Con la dirección vieja no leía el pedido y sólo objetaba --delete-source-branch; con
// la nueva pasaba sin pedir nada (el caso que lo motivó).
test('T1842-PublicarPrivado_DosFormasDeLaOrg_Frena — publicar un borrador del repo privado frena con cualquier forma de la organización', () => {
  const m = mundoPrivado();
  for (const org of ORGS) {
    for (const [nombre, cwd] of [['desde la copia del arnés público', m.publico], ['desde la carpeta del repo privado', m.privado], ['desde un repo de producto', m.producto]]) {
      const r = frenarEn(m, publicar(41, org), cwd);
      assert.strictEqual(r.code, 2, `${org}, ${nombre}: frena`);
      assert.match(r.err, /sí del dueño/, `${org}, ${nombre}: dice que entra sólo con el sí del dueño`);
      assert.match(r.err, /Lo publica una persona/, `${org}, ${nombre}: dice quién lo publica`);
      assert.doesNotMatch(r.err, /no pude leer la rama/, `${org}, ${nombre}: leyó el pedido`);
    }
  }
});

// 🔴 Falla con: un freno que frena todo publicar de la organización, o que con la dirección vieja no lee la rama.
test('T1842-PublicarProducto_DosFormasDeLaOrg_Pasa — publicar un pedido de producto de la misma organización pasa con cualquier forma', () => {
  const m = mundoPrivado();
  for (const org of ORGS) {
    for (const cwd of [m.publico, m.producto]) {
      const r = frenarEn(m, publicar(42, org), cwd);
      assert.strictEqual(r.code, 0, `${org}: pasa (${r.err.slice(0, 200)})`);
    }
    const mal = frenarEn(m, publicar(42, org, 'false'), m.producto);
    assert.strictEqual(mal.code, 2, `${org}: con false desde una rama efímera frena por la rama leída`);
    assert.match(mal.err, /story\/42-algo/, `${org}: nombra la rama que leyó`);
  }
});

// 🔴 Falla con: un freno que mira sólo `--draft false` y deja prender el auto-completar o completar el pedido.
test('T1842-OtrasPuertas_Frenan — prender el auto-completar o completar un pedido del repo privado también frena; cambiarle el título no', () => {
  const m = mundoPrivado();
  const org = '--org https://acme.visualstudio.com';
  for (const c of [
    `az repos pr update --id 41 ${org} --auto-complete true --squash false --delete-source-branch true`,
    `az repos pr update --id 41 ${org} --status completed --delete-source-branch true`,
    `az repos pr update --id 41 ${org} --draft false --auto-complete true --squash false`,
  ]) {
    const r = frenarEn(m, c, m.publico);
    assert.strictEqual(r.code, 2, `${c}: frena`);
    assert.match(r.err, /sí del dueño/, `${c}: por el sí del dueño`);
  }
  assert.strictEqual(frenarEn(m, `az repos pr update --id 41 ${org} --title nuevo`, m.publico).code, 0, 'cambiarle el título no lo publica: pasa');
});

// 🔴 Falla con: el prefijo de salteo dejando publicar el repo privado.
test('T1842-ConPrefijo_Frena — el prefijo de salteo no reemplaza el sí del dueño', () => {
  const m = mundoPrivado();
  const r = frenarEn(m, `TYCON_PR_BY_HAND=1 ${publicar(41, 'https://dev.azure.com/acme')}`, m.publico);
  assert.strictEqual(r.code, 2);
  assert.match(r.err, /no reemplaza el sí del dueño/);
});

// 🔴 Falla con: un freno que no respeta la firma del dueño (la coordinadora no podría publicar nunca), o que la toma
// suelta (en otro lugar del comando, con otro valor) o como si saltara también las demás faltas del pedido.
test('T1842-FirmaDelDueno_Publica — con TYCON_PRIVATE_PR_PUBLISH=1 pegado al comando, el pedido del privado se publica; el resto del freno sigue', () => {
  const m = mundoPrivado();
  const pub = publicar(41, 'https://dev.azure.com/acme', 'false');
  // el borrador del privado sale de una rama de trabajo: con la firma la rama se lee igual, y su regla sigue (revisión de
  // Fable): borrarla al completar pasa, dejarla viva frena
  for (const org of ORGS) {
    const r = frenarEn(m, `TYCON_PRIVATE_PR_PUBLISH=1 ${publicar(41, org, 'true')}`, m.publico);
    assert.strictEqual(r.code, 0, `con la firma pasa (${org}): ${r.err}`);
    const viva = frenarEn(m, `TYCON_PRIVATE_PR_PUBLISH=1 ${publicar(41, org, 'false')}`, m.publico);
    assert.strictEqual(viva.code, 2, `la rama de trabajo queda viva (${org}): ${viva.err}`);
    assert.doesNotMatch(viva.err, /sí del dueño/, org);
  }
  // sin la firma, o con la firma suelta o con otro valor, frena por el sí del dueño
  // adentro de una sustitución tampoco vale: el freno de seguridad puede no ver ahí la asignación, y nadie pidió el click
  for (const c of [pub, `TYCON_PRIVATE_PR_PUBLISH=0 ${pub}`, `echo TYCON_PRIVATE_PR_PUBLISH=1 && ${pub}`, `TYCON_PRIVATE_PR_PUBLISH=1 true && ${pub}`,
    `echo ok\`TYCON_PRIVATE_PR_PUBLISH=1 ${pub}\``, `echo $(TYCON_PRIVATE_PR_PUBLISH=1 ${pub})`]) {
    const r = frenarEn(m, c, m.publico);
    assert.strictEqual(r.code, 2, `frena: ${c}`);
    assert.match(r.err, /sí del dueño/, `por el sí del dueño: ${c}`);
  }
  // la firma no saltea lo demás: sin --squash false frena por la estrategia
  const sinSquash = frenarEn(m, 'TYCON_PRIVATE_PR_PUBLISH=1 az repos pr update --id 41 --org https://dev.azure.com/acme --draft false --auto-complete true --delete-source-branch false', m.publico);
  assert.strictEqual(sinSquash.code, 2);
  assert.match(sinSquash.err, /--squash false/);
  assert.doesNotMatch(sinSquash.err, /sí del dueño/);
  // el cartel nombra la salida: la coordinadora, con la firma del dueño
  assert.match(frenarEn(m, pub, m.publico).err, /coordinadora/);
});

// 🔴 Falla con: un freno que, sin poder leer el pedido, deja pasar lo que sale de la carpeta del repo privado o de una
// sesión parada en otro repo que publica por número en la organización del privado.
// 🔴 Falla con: un freno que, sin poder leer el pedido, deja pasar lo que puede ser del repo privado (revisión de Fable:
// sin `--org` desde una copia que no es de Azure, un comando encadenado desde un producto, la organización en una
// variable, dos organizaciones, una forma que no se lee, el número en una variable).
test('T1842-SinLeerElPedido_Frena — sin saber de qué repo es, frena si puede ser de la organización del privado; a otra organización pasa', () => {
  const m = mundoPrivado();
  const PUB = (id = 41) => `az repos pr update --id ${id} --draft false --auto-complete true --squash false --delete-source-branch false`;
  const casos = [
    ['un pedido que no existe, en la organización del privado, desde un producto', publicar(99, 'https://acme.visualstudio.com', 'false'), m.producto],
    ['el mismo desde la carpeta del privado', publicar(99, 'https://acme.visualstudio.com', 'false'), m.privado],
    ['el mismo desde otro repo', publicar(99, 'https://acme.visualstudio.com', 'false'), m.publico],
    ['sin --org desde una copia que no es de Azure', PUB(), m.publico],
    ['sin --org y encadenado, desde un producto', `cd . && ${PUB()}`, m.producto],
    ['sin --org y con una tubería, desde un producto', `${PUB()} 2>&1 | tail -5`, m.producto],
    ['sin --org y sin detección, desde un producto', `${PUB()} --detect false`, m.producto],
    ['sin --org y encadenado, desde el privado', `cd . && ${PUB()}`, m.privado],
    ['la organización en una variable', `${PUB()} --org "$ORG"`, m.publico],
    ['dos organizaciones distintas', `${PUB()} --org https://dev.azure.com/otra --organization https://dev.azure.com/acme`, m.publico],
    ['una forma de la organización que no se lee', `${PUB()} --org https://dev.azure.com/acme/extra/ruta`, m.publico],
    ['el número en una variable', `${PUB('"$N"')} --org https://dev.azure.com/acme`, m.producto],
  ];
  for (const [nombre, c, cwd] of casos) {
    const r = frenarEn(m, c, cwd);
    assert.strictEqual(r.code, 2, `${nombre}: frena`);
    assert.match(r.err, /sí del dueño/, `${nombre}: por el sí del dueño`);
  }
  const dudoso = frenarEn(m, PUB(), m.publico);
  assert.match(dudoso.err, /puede ser de un repo/, 'sin leerlo dice «puede ser»');
  assert.match(dudoso.err, /la organización escrita/, 'y cómo escribirlo para que lo lea');
  // con la organización escrita, el pedido se lee aunque no sea un único az
  const r2 = frenarEn(m, `cd /tmp && ${publicar(41, 'https://acme.visualstudio.com', 'false')}`, m.producto);
  assert.strictEqual(r2.code, 2);
  assert.match(r2.err, /Este pedido es de un repo/, 'leído: lo dice sin dudar');
  // lo que pasa: otra organización (aunque no se lea el pedido), y un pedido de producto leído aunque el comando sea encadenado
  assert.strictEqual(frenarEn(m, publicar(99, 'https://dev.azure.com/otra', 'false'), m.publico).code, 0, 'a otra organización pasa');
  assert.strictEqual(frenarEn(m, `cd /tmp && ${publicar(42, 'https://dev.azure.com/acme', 'false')}`, m.producto).code, 0, 'un producto leído pasa encadenado');
  assert.strictEqual(frenarEn(m, `az repos pr update --id 42 --draft false --auto-complete true --squash false --delete-source-branch true`, m.producto).code, 0, 'sin --org, el comando simple desde el producto lee el pedido y pasa');
});

// 🔴 Falla con: un freno que da por hecho que az va a la organización de la carpeta (si az no la puede detectar, usa la
// que tiene por defecto), o que frena sin decir por qué no leyó el pedido (segunda vuelta de Fable).
test('T1842-SinOrg_OtraOrganizacion_PasaSoloSiContesto — sin --org desde un repo de otra organización: pasa si Azure contestó ahí; si no contestó, frena y dice por qué', () => {
  const m = mundoPrivado();
  const otra = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-otra-'));
  dirs.push(otra);
  spawnSync('git', ['-C', otra, 'init', '-q']);
  spawnSync('git', ['-C', otra, 'remote', 'add', 'origin', 'https://dev.azure.com/otra/Cliente/_git/App']);
  const PUB = 'az repos pr update --id 41 --draft false --auto-complete true --squash false --delete-source-branch false';
  assert.strictEqual(frenarEn(m, PUB, otra).code, 0, 'Azure contestó que en esa organización el pedido no está: pasa');
  const sinRespuesta = { ...m, env: { ...m.env, TYCON_AZ_FAIL: 'pr-ver' } };
  const r = frenarEn(sinRespuesta, PUB, otra);
  assert.strictEqual(r.code, 2, 'sin respuesta de Azure, az podría ir a su organización por defecto: frena');
  assert.match(r.err, /esperá y probá de nuevo/, 'y dice qué hacer');
  // un pedido de producto con la lectura fallida: frena, con el motivo a la vista
  const r2 = frenarEn(sinRespuesta, publicar(42, 'https://dev.azure.com/acme', 'false'), m.producto);
  assert.strictEqual(r2.code, 2);
  assert.match(r2.err, /no pude leer de qué repo es este pedido \(/, 'el motivo de la lectura va entre paréntesis');
});

test('T1842-CrearPrivado_SigueFrenando — crear en el repo privado con auto-completar frena; en borrador pasa y no dice que lo publique un agente', () => {
  const m = mundoPrivado();
  const crear = (org, extra) => `az repos pr create --organization ${org} --project Mantenimiento --repository arnes-privado --source-branch wt/historia-9-3 --target-branch main --title t ${extra}`;
  for (const org of ORGS) {
    const r = frenarEn(m, crear(org, '--auto-complete true --squash false --delete-source-branch true'), m.publico);
    assert.strictEqual(r.code, 2, `${org}: crear con auto-completar frena`);
    assert.match(r.err, /--draft true/);
    const b = frenarEn(m, crear(org, '--draft true'), m.publico);
    assert.strictEqual(b.code, 0, `${org}: en borrador pasa`);
    assert.match(b.err, /Lo publica una persona/, `${org}: dice quién lo publica`);
    assert.doesNotMatch(b.err, /--draft false/, `${org}: no le da el comando de publicar`);
  }
});

test('T1842-DosEscriturasDeLaMismaOrg_NoSonDos — --org y --organization con la misma organización escrita distinto no son dos', () => {
  const m = mundoPrivado();
  const c = 'az repos pr update --id 42 --org https://dev.azure.com/acme --organization https://acme.visualstudio.com --draft false --delete-source-branch true --auto-complete true --squash false';
  const r = frenarEn(m, c, m.producto);
  assert.strictEqual(r.code, 0, `pasa: la rama se leyó (${r.err.slice(0, 200)})`);
});

test('T1842-OrgName — las formas de la organización dan el mismo nombre; otras no se leen', () => {
  const { orgName } = require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'command-reader.js'));
  for (const f of ['acme', 'ACME', 'https://dev.azure.com/acme', 'https://dev.azure.com/Acme/', 'https://acme.visualstudio.com', 'https://ACME.visualstudio.com//',
    'https://acme.visualstudio.com/DefaultCollection', ' https://dev.azure.com/acme ']) assert.strictEqual(orgName(f), 'acme', f);
  for (const f of ['', 'https://dev.azure.com/acme/Proyecto', 'http://dev.azure.com/acme', 'https://acme.example.com',
    'https://dev.azure.com/-acme', '$ORG', null, undefined]) assert.strictEqual(orgName(f), null, String(f));
});

// 🔴 Falla con: la firma que publica un pedido del privado (`escape:TYCON_PRIVATE_PR_PUBLISH`) firmada por la coordinadora
//    por delegación aunque el perfil la nombre, o dada por la suspensión (del perfil o de la llave): esa firma es el sí del
//    dueño, y sólo la da su click (T-1842, pedido de la coordinadora). Corre aparte: la tabla de modos cambia la casa.
test('T1842-FirmaDelDueno_SoloSuClick — ni la delegación ni la suspensión publican el privado', () => {
  const FIRMA = 'escape:TYCON_PRIVATE_PR_PUBLISH';
  const guion = `
    require(${JSON.stringify(path.join(ROOT, 'scripts', 'tests', 'lib', 'without-team-profile.js'))});
    const LIB = ${JSON.stringify(path.join(ROOT, 'scripts', 'lib'))};
    const WS = require(LIB + '/who-signs.js');
    const DSG = require(LIB + '/delegated-signing.js');
    const S = require(LIB + '/suspension.js');
    const M = require(${JSON.stringify(path.join(ROOT, 'scripts', 'tests', 'fixtures', 'who-signs', 'modes.js'))});
    const ESC = M.armar();
    const quien = {};
    for (const modo of M.MODOS) {
      const p = M.pedido(ESC, modo, ${JSON.stringify(FIRMA)});
      const { perfil: _a, huella: _b, ausente: _c, ...pedido } = p;
      quien[modo] = M.conElModo(p, () => WS.quienFirma(pedido)).quien;
    }
    // un perfil que la nombra para delegar: la coordinadora igual no la firma, ni con el repo suspendido
    const casa = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'firma-privado-'));
    const repo = M.repoDeJuguete('juguete');
    // stable-data: suspension.js compara la suspensión con el reloj de verdad; se escribe a días de hoy
    const hasta = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10); // stable-data: a días de hoy
    const pedir = (extra) => DSG.delegaSinVentana({ firma: ${JSON.stringify(FIRMA)}, sesion: 'ses-coord', destino: 'ses-otra', home: casa, estado: casa, repo,
      perfil: () => ({ relay_session: 'coordinadora', delegated_signing: [${JSON.stringify(FIRMA)}], delegated_machines: [{ id: 'm1' }], ...extra }), huella: () => ({ huella: 'm1' }) });
    const delegada = pedir({});
    const suspendida = pedir({ suspended_until: { until: hasta, repos: ['juguete'] } });
    require('fs').rmSync(casa, { recursive: true, force: true });
    process.stdout.write(JSON.stringify({ quien, delegada, suspendida }));
  `;
  // los modos de la tabla crean sus casas en la carpeta temporal: una propia, que la prueba borra al final
  const temporal = fs.realpathSync(tmp('firma-privado-'));
  const r = spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, TMPDIR: temporal, TMP: temporal, TEMP: temporal } });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  for (const [modo, quien] of Object.entries(out.quien)) assert.strictEqual(quien, 'dueno', `${modo}: la firma la da ${quien}`);
  assert.deepStrictEqual(Object.keys(out.quien).sort(), ['delegated-confirmed', 'delegated-unconfirmed', 'normal', 'owner-away', 'suspended-by-key', 'suspended-by-profile']);
  // sin suspensión, su propio motivo (la lista de las que nunca se delegan), no el genérico del nivel 3
  assert.strictEqual(out.delegada.ok, false, JSON.stringify(out.delegada));
  assert.match(out.delegada.motivo, /publicar un pedido del repo que entra sólo con el sí del dueño/);
  // con el repo suspendido, la lista de las que siguen del dueño (ese motivo sale sólo con la suspensión vigente)
  assert.strictEqual(out.suspendida.ok, false, JSON.stringify(out.suspendida));
  assert.match(out.suspendida.motivo, /sigue siendo sólo del dueño también en el modo suspendido/);
});

// 🔴 Falla con: votar a favor un pedido del repo que entra sólo con el sí del dueño sin la firma del dueño (T-1865): el
//    voto es ese sí, y hoy no lo frenaba nadie. Votar en contra, esperar o borrar el voto, o votar un pedido de producto,
//    pasan.
test('T1865-VotarPrivado_Frena — votar a favor el pedido del privado pide la firma del dueño, como publicarlo', () => {
  const m = mundoPrivado();
  const votar = (n, org, voto) => `az repos pr set-vote --id ${n} --org ${org} --vote ${voto}`;
  for (const org of ORGS) {
    for (const voto of ['approve', 'approve-with-suggestions', 'APPROVE', '"$VOTO"']) {
      const r = frenarEn(m, votar(41, org, voto), m.publico);
      assert.strictEqual(r.code, 2, `frena (${org}, ${voto}): ${r.err}`);
      assert.match(r.err, /sí del dueño/, `${org}, ${voto}`);
      assert.match(r.err, /votarlo a favor/, `${org}, ${voto}`);
    }
    // con la firma del dueño pegada al comando, pasa
    const firmado = frenarEn(m, `TYCON_PRIVATE_PR_PUBLISH=1 ${votar(41, org, 'approve')}`, m.publico);
    assert.strictEqual(firmado.code, 0, `con la firma pasa (${org}): ${firmado.err}`);
    // en contra, esperar o borrar el voto no lo hace entrar
    for (const voto of ['reject', 'wait-for-author', 'reset']) assert.strictEqual(frenarEn(m, votar(41, org, voto), m.publico).code, 0, `${org}, ${voto}`);
    // el voto a favor de un pedido de producto no es asunto de este freno
    assert.strictEqual(frenarEn(m, votar(42, org, 'approve'), m.publico).code, 0, `producto (${org})`);
  }
  // adentro de otro intérprete o de una sustitución tampoco vale la firma, y sin ella frena
  for (const c of [`bash -c "${votar(41, 'https://dev.azure.com/acme', 'approve')}"`, `echo ok\`TYCON_PRIVATE_PR_PUBLISH=1 ${votar(41, 'https://dev.azure.com/acme', 'approve')}\``]) {
    assert.strictEqual(frenarEn(m, c, m.publico).code, 2, c);
  }
});

// 🔴 Falla con: un voto a favor del pedido del privado que pasa sin la firma porque el freno no lo lee (revisión de
//    Fable, T-1865): adentro de otra orden (un shell por tubería o heredoc), con el voto, el número o el programa armados
//    al correr, detrás de xargs, o con el verbo en mayúsculas (az lo pasa a minúsculas; también `UPDATE` al publicar).
test('T1865-VotarPrivado_FormasQueNoSeLeen_Frenan — lo que no se lee del voto no está aprobado', () => {
  const m = mundoPrivado();
  const ORG = 'https://dev.azure.com/acme';
  const base = `az repos pr set-vote --id 41 --org ${ORG}`;
  const frenan = [
    `echo "${base} --vote approve" | bash`,
    `bash <<'FIN'\n${base} --vote approve\nFIN`,
    `${base} --vote $(echo approve)`,
    `${base} --vote \`echo approve\``,
    `${base} --vote reject $(echo --vote approve)`,
    `${base} --vote reject $EXTRA`,
    `${base} --vote reject "$F" approve`,
    `az repos pr set-vote --id 42 --org ${ORG} --vote approve $(echo --id 41)`,
    `az repos pr set-vote --id 42 --org ${ORG} --vote approve $MAS`,
    `$AZ repos pr set-vote --id 41 --org ${ORG} --vote approve`,
    `python -m azure.cli repos pr set-vote --id 41 --org ${ORG} --vote approve`,
    `echo approve | xargs ${base} --vote`,
    `az repos pr set-$X --id 41 --org ${ORG} --vote approve`,
    `az repos pr Set-Vote --id 41 --org ${ORG} --vote approve`,
    `az repos PR SET-VOTE --id 41 --org ${ORG} --vote approve`,
    // el verbo de publicar en mayúsculas, de la parte 1
    `az repos pr UPDATE --id 41 --org ${ORG} --draft false --delete-source-branch true --auto-complete true --squash false`,
  ];
  for (const c of frenan) {
    const r = frenarEn(m, c, m.publico);
    assert.strictEqual(r.code, 2, `frena: ${c}\n${r.err}`);
  }
  // votar en contra, en mayúsculas o no, sigue pasando
  for (const c of [`${base} --vote reject`, `az repos pr Set-Vote --id 41 --org ${ORG} --vote reset`]) assert.strictEqual(frenarEn(m, c, m.publico).code, 0, c);
});

// 🔴 Falla con: `REPOS` en mayúsculas detrás de una opción global sin valor (`--debug`, `--only-show-errors`): el salto de
//    opciones lo tomaba como su valor y el pedido no se veía (pase adversarial, T-1865). az lo corre igual.
test('T1865-MayusculasDetrasDeUnaOpcion_Frena — el grupo en mayúsculas detrás de --debug se lee', () => {
  const m = mundoPrivado();
  const ORG = 'https://dev.azure.com/acme';
  for (const c of [
    `az --debug REPOS pr set-vote --id 41 --org ${ORG} --vote approve`,
    `az --only-show-errors REPOS PR UPDATE --id 41 --org ${ORG} --draft false --delete-source-branch true --auto-complete true --squash false`,
    `az --debug Repos pr set-vote --id 41 --org ${ORG} --vote $(echo approve)`,
  ]) {
    const r = frenarEn(m, c, m.publico);
    assert.strictEqual(r.code, 2, `frena: ${c}\n${r.err}`);
  }
  const lector = require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'command-reader.js'));
  assert.strictEqual(lector.verboDePr(lector.segmentos('az --debug REPOS pr update --id 5 --draft false')[0]), 'update');
});
