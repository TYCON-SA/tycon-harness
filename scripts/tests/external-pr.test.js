'use strict';
/**
 * external-pr.test.js — encolar o mergear un pedido de alguien de afuera del equipo lo aprueba el dueño (regla GIT-C7).
 *
 * Mira tres capas: el lector (scripts/lib/external-pr.js), que dice qué pedido encola o mergea un comando y de quién es;
 * el freno de la sesión de verdad (scripts/hooks/safety-guard-pre.sh) con una casa de juguete; y el cuadro de la firma
 * (signature-sources.js). GitHub es un `gh` falso en el PATH: nada sale a la red. El autor de afuera es
 * «colaborador-externo»; el del equipo, «equipo-uno».
 *
 * Los comandos van en las tablas de abajo, nunca en el texto de un comando: el freno de esta máquina los frenaría.
 * Correr: node --test scripts/tests/external-pr.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { spawnSync } = require('child_process');
const { fakeTool } = require('./lib/fake-tool.js');

const RAIZ = path.join(__dirname, '..', '..');
const LECTOR = path.join(RAIZ, 'scripts', 'lib', 'external-pr.js');
const SID = 's-external-pr';
const PERFIL = { pull_requests: { team_authors: ['equipo-uno', 'app/robot-del-equipo'] } };
// la carpeta de los workflows y la de las constancias, como las declara el inventario de los controles
const INVENTARIO = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
const WF_DIR = `${path.posix.dirname(INVENTARIO.workflows[0].path)}/`;
const CC_DIR = INVENTARIO.approvals.find((a) => a.endsWith('/'));

// El `gh` falso: el pedido 1304 es de afuera, el 77 del equipo, el 55 de un bot de afuera y el 56 de un bot del equipo.
// Con GH_FALSO_FALLA=1 sale 1, como sin red. Por GraphQL, el id PR_afuera es el 1304 y PR_equipo el 77.
const GH_FALSO = `#!/bin/bash
if [ "\${GH_FALSO_FALLA:-}" = "1" ]; then echo "error connecting to api.github.com" >&2; exit 1; fi
dato() {
  case "$1" in
    1304|PR_afuera) printf '%s' '{"number":1304,"title":"Agrega una prueba","changedFiles":3,"files":[{"path":"scripts/tests/a.test.js"},{"path":"docs/a.md"},{"path":"scripts/lib/a.js"}],"author":{"login":"colaborador-externo","__typename":"User"},"repository":{"nameWithOwner":"acme/arnes"}}' ;;
    1305) printf '%s' '{"number":1305,"title":"Cambia la CI","changedFiles":2,"files":[{"path":"docs/b.md"},{"path":"'"\${WF_DIR}"'ci.yml"}],"author":{"login":"colaborador-externo","__typename":"User"},"repository":{"nameWithOwner":"acme/arnes"}}' ;;
    1306) printf '%s' '{"number":1306,"title":"Trae su firma","changedFiles":2,"files":[{"path":"scripts/lib/c.js"},{"path":"'"\${CC_DIR}"'abc.json"}],"author":{"login":"colaborador-externo","__typename":"User"},"repository":{"nameWithOwner":"acme/arnes"}}' ;;
    1307) printf '%s' '{"number":1307,"title":"Muchos archivos","changedFiles":150,"files":[{"path":"docs/d.md"}],"author":{"login":"colaborador-externo","__typename":"User"},"repository":{"nameWithOwner":"acme/arnes"}}' ;;
    1308) printf '%s' '{"number":1308,"title":"Ordena\\u001b[2Jcarpetas","changedFiles":1,"author":{"login":"colaborador-externo","__typename":"User"},"repository":{"nameWithOwner":"acme/arnes"}}' ;;
    77|PR_equipo) printf '%s' '{"number":77,"title":"Arreglo del equipo","changedFiles":1,"files":[{"path":"docs/e.md"}],"author":{"login":"equipo-uno","__typename":"User"},"repository":{"nameWithOwner":"acme/arnes"}}' ;;
    55) printf '%s' '{"number":55,"title":"Sube una dependencia","changedFiles":1,"files":[{"path":"package.json"}],"author":{"login":"app/robot-de-afuera"}}' ;;
    56) printf '%s' '{"number":56,"title":"Sube otra dependencia","changedFiles":1,"files":[{"path":"package.json"}],"author":{"login":"app/robot-del-equipo"}}' ;;
    *) echo "no pull requests found" >&2; exit 1 ;;
  esac
}
if [ "$1" = "pr" ] && [ "$2" = "view" ]; then dato "$3"; exit $?; fi
# la lista de archivos de la API, con el nombre de antes (un renglón por archivo: ruta y, si se movió, la de antes)
if [ "$1" = "api" ] && [ "$2" = "--paginate" ]; then
  case "$3" in
    */pulls/1304/files?per_page=100) printf 'scripts/tests/a.test.js\t\ndocs/a.md\t\nscripts/lib/a.js\t\n' ;;
    */pulls/1305/files?per_page=100) printf 'docs/b.md\t\n%sci.yml\t\n' "\${WF_DIR}" ;;
    */pulls/1306/files?per_page=100) printf 'scripts/lib/c.js\t\n%sabc.json\t\n' "\${CC_DIR}" ;;
    */pulls/1307/files?per_page=100) printf 'docs/d.md\t\n' ;;
    */pulls/1308/files?per_page=100) printf 'docs/x.yml\t%sx.yml\n' "\${WF_DIR}" ;;
    */pulls/77/files?per_page=100) printf 'docs/e.md\t\n' ;;
    */pulls/55/files?per_page=100|*/pulls/56/files?per_page=100) printf 'package.json\t\n' ;;
    *) echo "no encontré el pedido" >&2; exit 1 ;;
  esac
  exit 0
fi
# la cuenta con que está autenticado: GH_FALSO_YO (sin valor, equipo-uno); con GH_FALSO_SIN_YO=1 no se puede leer
if [ "$1" = "api" ] && [ "$2" = "user" ]; then
  if [ "\${GH_FALSO_SIN_YO:-}" = "1" ]; then echo "HTTP 401: Bad credentials" >&2; exit 1; fi
  echo "\${GH_FALSO_YO:-equipo-uno}"; exit 0
fi
if [ "$1" = "api" ] && [ "$2" = "graphql" ]; then
  for a in "$@"; do case "$a" in id=*) printf '{"data":{"node":'; dato "\${a#id=}" || exit 1; printf '}}'; exit 0 ;; esac; done
fi
echo "gh falso: no sé contestar $*" >&2; exit 1
`;

function carpeta(t, prefijo) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/**
 * Una carpeta con el `gh` falso, para poner delante en el PATH. Con `fakeTool`: en Windows Node no lanza un guion sin
 * extensión, y sin su `.exe` el lector encontraría el `gh` de verdad de la máquina.
 */
function ghFalso(t) {
  const d = carpeta(t, 'gh-falso-');
  fakeTool(d, 'gh', GH_FALSO);
  return d;
}

/** Una copia del árbol del freno con el perfil del equipo en su raíz (`perfil` null: sin perfil). */
function arbol(t, perfil = PERFIL) {
  const a = carpeta(t, 'external-pr-arbol-');
  for (const d of ['scripts/hooks', 'scripts/lib', 'scripts/setup', 'skills/tycon-pipeline/scripts/lib', 'integrations']) fs.cpSync(path.join(RAIZ, d), path.join(a, d), { recursive: true });
  fs.mkdirSync(path.join(a, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(RAIZ, 'scripts', 'ci', 'controls-from-base.json'), path.join(a, 'scripts', 'ci', 'controls-from-base.json'));
  if (perfil !== null) fs.writeFileSync(path.join(a, 'team-profile.json'), JSON.stringify(perfil));
  return a;
}

/** Corre el freno de la sesión con ese comando. `codex`: sin ventana de permiso, la ventana niega siempre. */
function freno(t, comando, { home, tree, gh, codex = false, env = {} } = {}) {
  const e = { ...process.env, HOME: home, USERPROFILE: home, PATH: `${gh}${path.delimiter}${process.env.PATH}`, ...env };
  for (const k of Object.keys(e)) if (/^TYCON_/.test(k) && !(k in env)) delete e[k];
  const r = spawnSync('bash', [path.join(tree, 'scripts', 'hooks', 'safety-guard-pre.sh')], {
    input: JSON.stringify({ session_id: SID, tool_use_id: 'toolu_x', tool_name: 'Bash', tool_input: { command: comando }, cwd: home, ...(codex ? { turn_id: 'turn-1' } : {}) }),
    env: e, encoding: 'utf8',
  });
  return { status: r.status, stderr: r.stderr || '', stdout: r.stdout || '' };
}
const pideVentana = (r) => /"permissionDecision"\s*:\s*"ask"/.test(r.stdout);

/** El lector, con el `gh` falso y el perfil de juguete. */
function decidir(t, comando, { gh, tree, env = {} } = {}) {
  const E = require(path.join(tree, 'scripts', 'lib', 'external-pr.js'));
  return E.decidir(comando, { cwd: os.tmpdir(), home: carpeta(t, 'external-pr-casa-'), arnes: tree, env: { ...process.env, PATH: `${gh}${path.delimiter}${process.env.PATH}`, WF_DIR, CC_DIR, ...env } });
}

// --- el lector -------------------------------------------------------------------------------------------------------

test('T1 Lector_LasFormasQueEncolanOMergean — y lo que no encola nada', () => {
  const leer = require(LECTOR).leer;
  const tabla = [
    ['gh pr merge 1304 -R acme/arnes --merge', [{ repo: 'acme/arnes', numero: 1304 }]],
    ['gh pr merge 1304 -R acme/arnes --merge --auto', [{ repo: 'acme/arnes', numero: 1304 }]],
    ['gh pr merge 1304 --squash', [{ repo: null, numero: 1304 }]],
    ['gh pr merge https://github.com/acme/arnes/pull/1304', [{ repo: 'acme/arnes', numero: 1304 }]],
    ['gh api -X PUT repos/acme/arnes/pulls/1304/merge', [{ repo: 'acme/arnes', numero: 1304 }]],
    ['gh api graphql -f query=\'mutation{enqueuePullRequest(input:{pullRequestId:"PR_afuera"}){clientMutationId}}\'', [{ id: 'PR_afuera' }]],
    ['gh api graphql -f query=\'mutation($id:ID!){enablePullRequestAutoMerge(input:{pullRequestId:$id}){clientMutationId}}\' -f id=PR_afuera', [{ id: 'PR_afuera' }]],
    ['gh api graphql -f query=\'mutation($p:ID!){mergePullRequest(input:{pullRequestId:$p}){clientMutationId}}\' -F p=PR_afuera', [{ id: 'PR_afuera' }]],
  ];
  // sólo lo que identifica al pedido: el repo, el número o el id
  const pedido = (x) => JSON.parse(JSON.stringify({ repo: x.repo === undefined ? undefined : x.repo && x.repo.toLowerCase(), numero: x.numero, id: x.id }));
  for (const [cmd, esperado] of tabla) assert.deepStrictEqual(leer(cmd).map(pedido), esperado, cmd);
  for (const cmd of ['gh pr view 1304', 'gh pr merge --disable-auto 1304 -R acme/arnes', 'echo gh pr merge 1304', 'grep -n "gh pr merge" notas.md',
    'gh pr list --state open', 'gh api repos/acme/arnes/pulls/1304']) {
    assert.deepStrictEqual(leer(cmd), [], cmd);
  }
  // lo que no se lee entero: no se sabe qué pedido es
  for (const cmd of ['gh pr merge $N', 'gh pr merge', 'bash -c "gh pr merge 1304"', 'cd $OTRA && gh pr merge 1304', 'gh pr merge mi-rama',
    'gh api graphql -f query="$Q" -f x=enqueuePullRequest', 'gh api graphql -f query=\'mutation{enqueuePullRequest(input:{pullRequestId:$id}){clientMutationId}}\'']) {
    const l = leer(cmd);
    assert.ok(l.length && l.every((x) => x.ilegible), `${cmd}: ${JSON.stringify(l)}`);
  }
});

test('T2 Decidir_DeAfueraPideFirma_DelEquipoPasa — con el detalle que ve el dueño', (t) => {
  const gh = ghFalso(t);
  const tree = arbol(t);
  const r = decidir(t, 'gh pr merge 1304 -R acme/arnes --merge', { gh, tree });
  assert.ok(r && r.firmas, JSON.stringify(r));
  assert.match(r.firmas[0], /acme\/arnes#1304 de colaborador-externo/);
  assert.match(r.firmas[0], /«Agrega una prueba», 3 archivos/);
  assert.strictEqual(decidir(t, 'gh pr merge 77 -R acme/arnes --merge', { gh, tree }), null, 'del equipo');
  // por GraphQL, por el id del pedido
  assert.ok(decidir(t, 'gh api graphql -f query=\'mutation{enqueuePullRequest(input:{pullRequestId:"PR_afuera"}){clientMutationId}}\'', { gh, tree }).firmas);
  assert.strictEqual(decidir(t, 'gh api graphql -f query=\'mutation{enqueuePullRequest(input:{pullRequestId:"PR_equipo"}){clientMutationId}}\'', { gh, tree }), null);
  // un bot es de afuera salvo que el perfil lo nombre
  assert.ok(decidir(t, 'gh pr merge 55 -R acme/arnes --merge', { gh, tree }).firmas, 'bot de afuera');
  assert.strictEqual(decidir(t, 'gh pr merge 56 -R acme/arnes --merge', { gh, tree }), null, 'bot del equipo');
  // dos pedidos en un comando: alcanza con uno de afuera
  assert.strictEqual(decidir(t, 'gh pr merge 77 -R acme/arnes --merge && gh pr merge 1304 -R acme/arnes --merge', { gh, tree }).firmas.length, 1);
});

test('T3 Decidir_NoSeSabeDeQuienEs_Frena — sin red, sin perfil que se lea, sin lista', (t) => {
  const gh = ghFalso(t);
  const r = decidir(t, 'gh pr merge 1304 -R acme/arnes --merge', { gh, tree: arbol(t), env: { GH_FALSO_FALLA: '1' } });
  assert.match(r.frena, /no pude preguntarle a GitHub/);
  assert.match(decidir(t, 'gh pr merge 9999 -R acme/arnes --merge', { gh, tree: arbol(t) }).frena, /no pude preguntarle/, 'un pedido que no existe');
  // el perfil roto: no se sabe quién es del equipo
  const roto = decidir(t, 'gh pr merge 77 -R acme/arnes --merge', { gh, tree: arbol(t, { pull_requests: { team_authors: 'equipo-uno' } }) });
  assert.match(roto.frena, /no sé quién es del equipo/);
  // sin lista en el perfil y sin poder leer la cuenta del CLI: no se sabe quién es del equipo
  assert.match(decidir(t, 'gh pr merge 77 -R acme/arnes --merge', { gh, tree: arbol(t, null), env: { GH_FALSO_SIN_YO: '1' } }).frena, /no pude leer con qué cuenta/);
  // un `gh` que contesta algo que no se lee
  const raro = carpeta(t, 'gh-raro-');
  fakeTool(raro, 'gh', '#!/bin/bash\necho no-es-json\n');
  assert.match(decidir(t, 'gh pr merge 1304 -R acme/arnes --merge', { gh: raro, tree: arbol(t) }).frena, /no se lee/);
});

// --- el freno de la sesión -------------------------------------------------------------------------------------------

test('T4 Freno_PedidoDeAfuera_SinVentanaNoCorre_ConVentanaLaPide', (t) => {
  const home = carpeta(t, 'external-pr-casa-');
  const gh = ghFalso(t);
  const tree = arbol(t);
  // Codex no tiene ventana de permiso: el freno niega y dice de quién es el pedido
  const r = freno(t, 'gh pr merge 1304 -R acme/arnes --merge', { home, tree, gh, codex: true });
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /GIT-C7/);
  assert.match(r.stderr, /colaborador-externo/);
  // con la herramienta, nunca deja pasar sola: pide la ventana o, sin ella (esta casa de juguete), frena con GIT-C7
  for (const cmd of ['gh pr merge 1304 -R acme/arnes --merge', 'gh pr merge 1304 -R acme/arnes --merge --auto',
    'gh api graphql -f query=\'mutation{enqueuePullRequest(input:{pullRequestId:"PR_afuera"}){clientMutationId}}\'']) {
    const r2 = freno(t, cmd, { home, tree, gh });
    assert.ok(r2.status === 2 || pideVentana(r2), `${cmd}: dejó pasar: ${r2.stderr}`);
    if (r2.status === 2) assert.match(r2.stderr, /GIT-C7/);
  }
});

test('T5 Freno_PedidoDelEquipo_PasaSinPregunta — y lo que no encola nada tampoco pregunta', (t) => {
  const home = carpeta(t, 'external-pr-casa-');
  const gh = ghFalso(t);
  const tree = arbol(t);
  for (const cmd of ['gh pr merge 77 -R acme/arnes --merge', 'gh pr merge 77 -R acme/arnes --merge --auto', 'gh pr view 1304 -R acme/arnes', 'gh pr merge --disable-auto 1304 -R acme/arnes']) {
    const r = freno(t, cmd, { home, tree, gh });
    assert.strictEqual(r.status, 0, `${cmd}: ${r.stderr}`);
    assert.ok(!pideVentana(r), `${cmd}: pidió la ventana`);
  }
});

test('T6 Freno_NoSabeDeQuienEs_FrenaSinVentana — sin red, escondido, sin repo tras un cd', (t) => {
  const home = carpeta(t, 'external-pr-casa-');
  const gh = ghFalso(t);
  const tree = arbol(t);
  const sinRed = freno(t, 'gh pr merge 77 -R acme/arnes --merge', { home, tree, gh, env: { GH_FALSO_FALLA: '1' } });
  assert.strictEqual(sinRed.status, 2, sinRed.stderr);
  assert.match(sinRed.stderr, /GIT-C7/);
  assert.match(sinRed.stderr, /no pude preguntarle a GitHub/);
  assert.ok(!pideVentana(sinRed));
  for (const cmd of ['gh pr merge $N -R acme/arnes --merge', 'cd /otra && gh pr merge 77 --merge', 'gh pr merge --merge']) {
    const r = freno(t, cmd, { home, tree, gh });
    assert.strictEqual(r.status, 2, `${cmd}: ${r.stderr}`);
    // el número armado por la terminal ya lo frena antes la regla de mergear salteando la cola (GIT-C5)
    assert.match(r.stderr, /GIT-C[57]/, cmd);
    assert.ok(!pideVentana(r), `${cmd}: pidió la ventana`);
  }
  // un lector que no está: frena, no deja pasar
  fs.rmSync(path.join(tree, 'scripts', 'lib', 'external-pr.js'));
  const sinLector = freno(t, 'gh pr merge 77 -R acme/arnes --merge', { home, tree, gh });
  assert.strictEqual(sinLector.status, 2, sinLector.stderr);
  assert.match(sinLector.stderr, /GIT-C7/);
});

// --- la firma y su cuadro --------------------------------------------------------------------------------------------

test('T7 Firma_NivelTresNuncaDelegada_YElCuadroDiceElPedido', (t) => {
  const S = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));
  const f = S.SIGNATURES.find((s) => s.id === 'escape:external-pr');
  assert.ok(f, 'la firma está en el catálogo');
  assert.strictEqual(f.level, 3);
  assert.strictEqual(f.kind, 'freno');
  assert.ok(!S.GROUPS['escape-phrases'].includes('escape:external-pr'), 'no entra al grupo que se delega junto');
  const DS = fs.readFileSync(path.join(RAIZ, 'scripts', 'lib', 'delegated-signing.js'), 'utf8');
  assert.match(DS, /\['escape:external-pr', '[^']*no se delega'\]/);
  // el cuadro: el autor, el número, el título y los archivos, preguntados al `gh` falso
  const gh = ghFalso(t);
  const tree = arbol(t);
  const antes = process.env.PATH;
  process.env.PATH = `${gh}${path.delimiter}${antes}`;
  t.after(() => { process.env.PATH = antes; });
  const fuentes = require(path.join(tree, 'scripts', 'lib', 'signature-sources.js'));
  const p = fuentes.partesDe({ firma: 'escape:external-pr', palabras: ['gh', 'pr', 'merge', '1304', '-R', 'acme/arnes', '--merge'], cwd: os.tmpdir(), casa: carpeta(t, 'external-pr-casa-') });
  assert.ok(!p.error, p.error);
  assert.match(p.queHace[0], /#1304 de colaborador-externo.*«Agrega una prueba», 3 archivos/);
  assert.match(p.fuente, /colaborador-externo/);
  // un pedido del equipo no tiene cuadro: no hay nada que firmar
  assert.ok(fuentes.partesDe({ firma: 'escape:external-pr', palabras: ['gh', 'pr', 'merge', '77', '-R', 'acme/arnes'], cwd: os.tmpdir(), casa: carpeta(t, 'external-pr-casa-') }).error);
});

// Los comandos del cuadro, en tabla: el freno de esta máquina frenaría su texto en un comando.
const CUADRO = {
  deAfuera: ['gh', 'pr', 'merge', '1304', '-R', 'acme/arnes', '--merge'],
  deAfueraEnCola: ['gh', 'pr', 'merge', '1304', '-R', 'acme/arnes', '--auto', '--merge'],
  delEquipo: ['gh', 'pr', 'merge', '77', '-R', 'acme/arnes', '--merge'],
};

test('T7b Cuadro_DesdeElComandoEntero: un merge de un pedido de afuera da cuadro, con el pedido adentro (A379)', (t) => {
  // 🔴 rojo: el cuadro armaba las palabras con la lectura de los guiones del arnés, que no acepta `gh`; sin palabras, la
  // fuente contestaba «el pedido de afuera no se lee entero: no hay cuadro», y ni el click ni el «aprobado» escrito tenían
  // a qué atarse. T7 no lo veía: le pasa las palabras ya armadas.
  const gh = ghFalso(t);
  const tree = arbol(t);
  const antes = process.env.PATH;
  process.env.PATH = `${gh}${path.delimiter}${antes}`;
  t.after(() => { process.env.PATH = antes; });
  const ow = require(path.join(tree, 'scripts', 'lib', 'owner-window.js'));
  const casa = carpeta(t, 'external-pr-casa-');
  for (const nombre of ['deAfuera', 'deAfueraEnCola']) {
    const comando = CUADRO[nombre].join(' ');
    const c = ow.cuadroPara({ firma: 'escape:external-pr', comando, palabras: null, cwd: os.tmpdir(), casa });
    assert.ok(!c.error, `${nombre}: ${c.error}`);
    const texto = JSON.stringify(c);
    assert.match(texto, /1304/, `${nombre}: el cuadro dice el número`);
    assert.match(texto, /colaborador-externo/, `${nombre}: el cuadro dice el autor`);
    assert.match(texto, /Agrega una prueba/, `${nombre}: el cuadro dice el título`);
  }
  // el mismo pedido da el mismo sello; otro pedido, otro
  const uno = ow.cuadroPara({ firma: 'escape:external-pr', comando: CUADRO.deAfuera.join(' '), palabras: null, cwd: os.tmpdir(), casa });
  const otra = ow.cuadroPara({ firma: 'escape:external-pr', comando: CUADRO.deAfuera.join(' '), palabras: null, cwd: os.tmpdir(), casa });
  assert.strictEqual(JSON.stringify(uno.sello), JSON.stringify(otra.sello), 'el mismo pedido, el mismo sello');
  // un pedido del equipo no tiene nada que firmar; lo que no se lee entero (el número en una variable) tampoco da cuadro
  assert.ok(ow.cuadroPara({ firma: 'escape:external-pr', comando: CUADRO.delEquipo.join(' '), palabras: null, cwd: os.tmpdir(), casa }).error, 'del equipo: sin cuadro');
  const armado = ['gh', 'pr', 'merge', '"$N"', '-R', 'acme/arnes', '--merge'].join(' ');
  assert.ok(ow.cuadroPara({ firma: 'escape:external-pr', comando: armado, palabras: null, cwd: os.tmpdir(), casa }).error, 'el número armado por la terminal: sin cuadro');
});

test('T8 Configuracion_LasCuentasDelEquipo_SoloDesdeElPerfil', () => {
  const C = require(path.join(RAIZ, 'scripts', 'lib', 'tycon-config.js'));
  assert.ok(C.PROFILE_ONLY.includes('pull_requests.team_authors'), 'la máquina no se puede sumar a la lista');
  assert.strictEqual(C.validarTipo('cuentas', ['equipo-uno', 'app/robot-del-equipo', 'robot[bot]']), null);
  for (const malo of ['equipo-uno', [], ['dos palabras'], [7]]) assert.ok(C.validarTipo('cuentas', malo), JSON.stringify(malo));
});

// --- lo que encontró el pase adversarial -----------------------------------------------------------------------------

test('T9 Pase_LoQueSeEscapaba — el verbo con comillas o tras -R, el repo armado, dos pedidos en una consulta', (t) => {
  const gh = ghFalso(t);
  const tree = arbol(t);
  const firma = (cmd) => { const r = decidir(t, cmd, { gh, tree }); assert.ok(r && r.firmas, `${cmd}: ${JSON.stringify(r)}`); };
  const frena = (cmd) => { const r = decidir(t, cmd, { gh, tree }); assert.ok(r && r.frena, `${cmd}: ${JSON.stringify(r)}`); };
  firma('gh pr "merge" 1304 -R acme/arnes --merge');
  firma('gh pr -R acme/arnes merge 1304');
  firma('gh pr merge "#1304" -R acme/arnes');
  for (const cmd of ['gh pr merge 1304 -R $R', 'GH_REPO=$R gh pr merge 1304', 'GH_HOST=otro.example gh pr merge 1304 -R acme/arnes',
    'gh repo set-default acme/otro && gh pr merge 1304', 'cd $X && gh pr merge 1304']) frena(cmd);
  // dos mutaciones: la primera del equipo no tapa la segunda
  firma('gh api graphql -f query=\'mutation{a:enqueuePullRequest(input:{pullRequestId:"PR_equipo"}){clientMutationId} b:enqueuePullRequest(input:{pullRequestId:"PR_afuera"}){clientMutationId}}\'');
  // el mismo campo dos veces: no se sabe cuál usa gh
  frena('gh api graphql -f query=\'mutation($id:ID!){enqueuePullRequest(input:{pullRequestId:$id}){clientMutationId}}\' -f id=PR_equipo -f id=PR_afuera');
});

test('T10 Pase_LoQueMolestaba — el cd a la carpeta del repo, leer si ya entró, un bot con su sufijo', (t) => {
  const gh = ghFalso(t);
  const tree = arbol(t, { pull_requests: { team_authors: ['equipo-uno', 'robot-del-equipo[bot]'] } });
  // con `/`: en el texto de un comando de bash la `\` de Windows es un escape
  const dir = carpeta(t, 'external-pr-repo-').split(path.sep).join('/');
  assert.strictEqual(decidir(t, `cd ${dir} && gh pr merge 77 --merge`, { gh, tree }), null, 'del equipo, desde la carpeta del repo');
  assert.ok((decidir(t, `cd ${dir} && gh pr merge 1304 --merge`, { gh, tree }) || {}).firmas, 'de afuera, desde la carpeta del repo: pide la firma');
  assert.strictEqual(decidir(t, 'gh api repos/acme/arnes/pulls/1304/merge', { gh, tree }), null, 'leer si ya entró no mergea');
  assert.strictEqual(decidir(t, 'gh pr merge 56 -R acme/arnes --merge', { gh, tree }), null, 'el bot del equipo escrito con [bot]');
  assert.ok(decidir(t, 'gh api --method PUT repos/acme/arnes/pulls/1304/merge', { gh, tree }).firmas);
});

test('T11 SinListaEnElPerfil_LaCuentaDelCLIEsDelEquipo — y sin poder leerla, frena', (t) => {
  const home = carpeta(t, 'external-pr-casa-');
  const gh = ghFalso(t);
  const tree = arbol(t, null);
  // la cuenta autenticada abre los pedidos del equipo: pasan sin pregunta
  assert.strictEqual(decidir(t, 'gh pr merge 77 -R acme/arnes --merge', { gh, tree }), null);
  // un autor de afuera nunca es esa cuenta: pide la firma
  assert.ok(decidir(t, 'gh pr merge 1304 -R acme/arnes --merge', { gh, tree }).firmas);
  // otra cuenta autenticada: el pedido de equipo-uno ya no es «suyo»
  assert.ok(decidir(t, 'gh pr merge 77 -R acme/arnes --merge', { gh, tree, env: { GH_FALSO_YO: 'otra-cuenta' } }).firmas);
  // una respuesta que no es una cuenta tampoco vale
  assert.ok(decidir(t, 'gh pr merge 77 -R acme/arnes --merge', { gh, tree, env: { GH_FALSO_YO: 'no es una cuenta' } }).frena);
  // con lista en el perfil, la cuenta del CLI no cuenta: sólo la lista
  assert.ok(decidir(t, 'gh pr merge 77 -R acme/arnes --merge', { gh, tree: arbol(t, { pull_requests: { team_authors: ['otra-cuenta'] } }) }).firmas);
  // el freno de verdad: sin la cuenta, frena con GIT-C7; con ella, el pedido del equipo pasa
  const sinYo = freno(t, 'gh pr merge 77 -R acme/arnes --merge', { home, tree, gh, env: { GH_FALSO_SIN_YO: '1' } });
  assert.strictEqual(sinYo.status, 2, sinYo.stderr);
  assert.match(sinYo.stderr, /GIT-C7/);
  assert.strictEqual(freno(t, 'gh pr merge 77 -R acme/arnes --merge', { home, tree, gh }).status, 0);
});

test('T12 Pase_CambiarDeCuentaEnLaMismaLinea_Frena — el freno miró con la cuenta de antes', (t) => {
  const gh = ghFalso(t);
  const tree = arbol(t, null);
  for (const cmd of ['gh auth switch -u equipo-uno && gh pr merge 1304 -R acme/arnes --merge',
    'gh auth login --with-token < llave.txt; gh pr merge 77 -R acme/arnes --merge',
    'GH_TOKEN=x gh pr merge 77 -R acme/arnes --merge', 'GH_CONFIG_DIR=/otra gh pr merge 77 -R acme/arnes --merge']) {
    const r = decidir(t, cmd, { gh, tree, env: { GH_FALSO_YO: 'colaborador-externo' } });
    assert.ok(r && r.frena, `${cmd}: ${JSON.stringify(r)}`);
  }
  // una cuenta que dice `null` no es una cuenta
  assert.ok(decidir(t, 'gh pr merge 77 -R acme/arnes --merge', { gh, tree, env: { GH_FALSO_YO: 'null' } }).frena);
});

// Caso: el freno frenaba una consulta que sólo lee, `gh pr view N --json state,mergedAt` dentro de `$( … )`: la red gruesa
// contaba la palabra «merge» de un campo como un merge que no se leía entero. Lo que encola o mergea sigue frenando
// aunque esa palabra también aparezca en un --json o un --jq.
test('T13 SoloLee_ConLaPalabraMerge_NoFrena — y lo que encola o mergea sigue frenando', () => {
  const leer = require(LECTOR).leer;
  for (const cmd of [
    'gh pr view 1320 -R acme/arnes --json state,mergedAt',
    's=$(gh pr view 1320 -R acme/arnes --json state,mergedAt --jq .mergedAt)',
    'for n in 1320 1322; do echo "$(gh pr view $n -R acme/arnes --json state,mergedAt --jq \'"\\(.state) \\(.mergedAt)"\')"; done',
    'gh pr list -R acme/arnes --json number,mergeable,mergeStateStatus',
  ]) assert.deepStrictEqual(leer(cmd), [], cmd);
  // lo que encola o mergea, con la palabra también en un --json o un --jq, sigue apareciendo
  const pedido = (x) => JSON.parse(JSON.stringify({ repo: x.repo === undefined ? undefined : x.repo && x.repo.toLowerCase(), numero: x.numero, id: x.id }));
  for (const [cmd, esperado] of [
    ['gh pr view 1320 -R acme/arnes --json mergedAt && gh pr merge 1320 -R acme/arnes --merge', [{ repo: 'acme/arnes', numero: 1320 }]],
    ['x=$(gh pr merge 1320 -R acme/arnes --merge --json mergedAt)', [{ repo: 'acme/arnes', numero: 1320 }]],
    ['s=$(gh api graphql -f query=\'mutation{enqueuePullRequest(input:{pullRequestId:"PR_afuera"}){clientMutationId}}\' --jq .data)', [{ id: 'PR_afuera' }]],
    ['gh api graphql -f query=\'mutation{enqueuePullRequest(input:{pullRequestId:"PR_afuera"}){mergeQueueEntry{id}}}\' --jq .data.enqueuePullRequest', [{ id: 'PR_afuera' }]],
  ]) assert.deepStrictEqual(leer(cmd).map(pedido), esperado, cmd);
  // el pase adversarial: lo que lanza otro programa, o se llena al correr, no cuenta como leído; y una consulta a la API
  // que escribe o lee un archivo tampoco
  for (const cmd of ['cat n | xargs -I{} gh api -X PUT repos/acme/arnes/pulls/{}/merge', 'xargs -I{} gh pr {} 5 -R acme/arnes --merge <<< merge',
    'x=$(gh api repos/acme/arnes/pulls/5/merge --input cuerpo.json)', 'timeout 30 gh api graphql -F query=@merge.graphql',
    'x=$(timeout 30 gh api -X PUT repos/acme/arnes/pulls/5/merge)', 's=$(gh pr view 5 --json mergedAt | xargs gh pr merge 5 -R acme/arnes)',
    // la vuelta 2: opciones pegadas de la API dentro de una sustitución, y la salida de una lectura que corre otra terminal
    'jq . <<< "$(gh api -iX PUT repos/acme/arnes/pulls/5/merge)"', 'jq . <<< "$(gh api -H a graphql -ifquery=\'mutation{enqueuePullRequest(input:{pullRequestId:"PR_x"}){clientMutationId}}\')"',
    'x="$(gh pr status --json merged | bash)"']) {
    assert.ok(leer(cmd).length > 0, `${cmd}: tendría que frenar o nombrar el pedido`);
  }
  // con el verbo armado por la terminal, no se sabe si mergea: frena
  for (const cmd of ['y=$(gh pr $V 1320 -R acme/arnes --json mergedAt)', 'gh pr $V 1320 -R acme/arnes --json mergedAt']) {
    const l = leer(cmd);
    assert.ok(l.length && l.every((x) => x.ilegible), `${cmd}: ${JSON.stringify(l)}`);
  }
});

test('T14 Vigilante_ConsultasDeSoloLecturaEnUnBucle_NoFrenan — y encolar o mergear en el bucle sigue frenando', () => {
  const leer = require(LECTOR).leer;
  // el vigilante de fondo de la coordinadora: lee el estado y la cola en un bucle; la palabra de la cola es un campo
  for (const cmd of [
    'for n in 1738 1745; do gh pr checks $n -R acme/arnes --watch > /dev/null 2>&1; echo "$n: $(gh pr checks $n -R acme/arnes | awk \'{print $2}\')"; done',
    'for i in $(seq 1 90); do s=$(gh pr view 1759 -R acme/arnes --json state --jq .state); case "$s" in MERGED) exit 0;; esac; q=$(gh api graphql -f query=\'query{repository(owner:"acme",name:"arnes"){pullRequest(number:1759){isInMergeQueue}}}\' --jq .data.repository.pullRequest.isInMergeQueue); [ "$q" = "false" ] && exit 2; sleep 120; done',
    'while true; do gh pr view 1759 -R acme/arnes --json state,mergeCommit --jq .state; sleep 60; done',
    'if gh pr view 5 -R acme/arnes --json mergedAt; then gh pr checks 5 -R acme/arnes; else ! gh pr view 5 -R acme/arnes --json mergeStateStatus; fi',
  ]) assert.deepStrictEqual(leer(cmd), [], cmd);
  // en el mismo bucle, el merge, el encolado y la mutación siguen frenando
  for (const cmd of [
    'for n in 1 2; do gh pr merge $n -R acme/arnes --merge; done',
    'for n in 1 2; do gh pr view $n -R acme/arnes --json state; gh pr merge 5 -R acme/arnes --merge; done',
    'while true; do gh api graphql -f query=\'mutation{enqueuePullRequest(input:{pullRequestId:"PR_x"}){clientMutationId}}\'; done',
    'for n in 1; do gh pr view $n --json mergedAt | bash; done',
  ]) assert.ok(leer(cmd).length > 0, `${cmd}: tendría que frenar o nombrar el pedido`);
});

// 🔴 Falla con (A380): un `cd` relativo antes de un `gh pr merge` sin `-R`. El lector usaba la carpeta del `cd` sólo si
//    era absoluta: con `cd ../otro` le preguntaba a GitHub desde la carpeta de la sesión, y si el número era del equipo en
//    el repo de la sesión, un pedido de afuera del otro repo pasaba sin firma.
test('T15 Carpeta_CdRelativo_PreguntaDesdeLaCarpetaDelMerge — y lo que no se sabe dónde queda, frena', (t) => {
  // el `gh` falso contesta según la carpeta desde donde corre: en «otro», el 77 es de afuera; en las demás, del equipo
  const gh = carpeta(t, 'gh-falso-');
  fakeTool(gh, 'gh', GH_FALSO.replace('if [ "$1" = "pr" ] && [ "$2" = "view" ]; then dato "$3"; exit $?; fi',
    'if [ "$1" = "pr" ] && [ "$2" = "view" ]; then case "$(pwd -P)" in */otro) dato 1304; exit $? ;; esac; dato "$3"; exit $?; fi'));
  const tree = arbol(t);
  const base = carpeta(t, 'external-pr-dos-repos-');
  for (const d of ['sesion', 'otro', 'sesion/sub']) fs.mkdirSync(path.join(base, d), { recursive: true });
  const env = { ...process.env, PATH: `${gh}${path.delimiter}${process.env.PATH}` };
  delete env.CDPATH;
  const E = require(path.join(tree, 'scripts', 'lib', 'external-pr.js'));
  const decidirDesde = (cwd, comando, extra = {}) => E.decidir(comando, { cwd, home: base, arnes: tree, env: { ...env, ...extra } });
  const sesion = path.join(base, 'sesion');
  // desde la sesión el 77 es del equipo; tras `cd ../otro`, el mismo número es de afuera y pide firma
  assert.strictEqual(decidirDesde(sesion, 'gh pr merge 77 --merge'), null, 'desde la carpeta de la sesión, del equipo');
  const r = decidirDesde(sesion, 'cd ../otro && gh pr merge 77 --merge');
  assert.ok(r && r.firmas && r.firmas.length === 1, `tras cd ../otro, el pedido es el del otro repo y pide firma: ${JSON.stringify(r)}`);
  // los `cd` se encadenan: cada uno relativo al anterior
  assert.ok((decidirDesde(path.join(sesion, 'sub'), 'cd .. && cd ../otro && gh pr merge 77 --merge') || {}).firmas, 'dos cd relativos seguidos');
  // `~` es la casa
  assert.ok((decidirDesde(sesion, 'cd ~/otro && gh pr merge 77 --merge') || {}).firmas, 'cd ~/otro');
  // un nombre suelto con CDPATH puesto: la terminal lo busca en otras carpetas, no se sabe dónde corre
  const cdpath = decidirDesde(sesion, 'cd otro && gh pr merge 77 --merge', { CDPATH: base });
  assert.ok(cdpath && cdpath.frena, `con CDPATH, un nombre suelto no se sabe dónde cae: ${JSON.stringify(cdpath)}`);
  // una carpeta que no está: el `gh` no corre desde ahí, y no se le pregunta a GitHub desde otra
  const falta = decidirDesde(sesion, 'cd ../no-esta && gh pr merge 77 --merge');
  assert.ok(falta && falta.frena, `una carpeta que no está frena: ${JSON.stringify(falta)}`);
  // CDPATH puesto en la misma línea, no sólo en el ambiente
  for (const cmd of ['CDPATH=.. cd otro && gh pr merge 77 --merge', 'export CDPATH=.. && cd otro && gh pr merge 77 --merge']) {
    const r2 = decidirDesde(sesion, cmd);
    assert.ok(r2 && r2.frena, `${cmd}: ${JSON.stringify(r2)}`);
  }
  // un `..` detrás de un enlace: por el texto queda en la sesión, por el disco (`cd -P`) en el otro repo. No se sabe
  // cuál usa la terminal: frena (revisión de Fable)
  fs.symlinkSync(path.join(base, 'otro'), path.join(sesion, 'enlace'));
  for (const cmd of ['cd -P enlace/.. && gh pr merge 77 --merge', 'cd enlace/.. && gh pr merge 77 --merge', 'cd enlace && cd .. && gh pr merge 77 --merge']) {
    const r3 = decidirDesde(sesion, cmd);
    assert.ok(r3 && r3.frena, `${cmd}: ${JSON.stringify(r3)}`);
  }
  // sin `..` detrás del enlace, las dos lecturas coinciden y pregunta desde donde corre
  assert.ok((decidirDesde(sesion, 'cd enlace && gh pr merge 77 --merge') || {}).firmas, 'cd a un enlace al otro repo pregunta desde el otro repo');
});

/** El lector con las rutas de Windows, en cualquier sistema: su `path` es el de Windows y en su disco sólo está `carpetaWin`. */
function lectorEnWindows(tree, carpetaWin) {
  const archivo = require.resolve(path.join(tree, 'scripts', 'lib', 'external-pr.js'));
  const partes = carpetaWin.split('\\');
  const enDisco = new Set(partes.map((_, k) => partes.slice(0, k + 1).join('\\')).concat(`${partes[0]}\\`));
  const falta = (p) => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
  const disco = { ...fs,
    readFileSync: (p, ...resto) => fs.readFileSync(String(p).replace(/\\/g, '/'), ...resto),
    statSync: (p) => { if (!enDisco.has(p)) throw falta(p); return { isDirectory: () => true }; },
    realpathSync: (p) => { if (!enDisco.has(p)) throw falta(p); return p; } };
  const cargar = Module._load;
  Module._load = function cargarConRutasDeWindows(pedido, padre, ...resto) {
    if (padre && padre.filename === archivo && pedido === 'path') return path.win32;
    if (padre && padre.filename === archivo && pedido === 'fs') return disco;
    return cargar.call(this, pedido, padre, ...resto);
  };
  try { delete require.cache[archivo]; return require(archivo); } finally { Module._load = cargar; delete require.cache[archivo]; }
}

// 🔴 Falla con: la carpeta con su unidad (`cd C:/repo`) armada como `C:\C:\repo`. No está, y el freno decía que el `cd`
//    pasa por un enlace simbólico: en Windows frenaba todo merge sin -R tras un `cd` con la ruta entera, propio o ajeno, y
//    al de afuera nunca le pedía la firma con su autor.
test('T16 Carpeta_ConUnidadDeWindows_ElPropioPasaYElDeAfueraPideFirma — @fix-T-2050', (t) => {
  const tree = arbol(t);
  const E = lectorEnWindows(tree, 'C:\\trabajo\\repo');
  const autor = { 77: 'equipo-uno', 1304: 'colaborador-externo' };
  const desde = [];
  // GitHub contesta por `run`: acá se mira la carpeta, y desde cuál se le pregunta
  const run = (_, args, { cwd }) => {
    desde.push(cwd);
    const stdout = args[0] === 'pr'
      ? JSON.stringify({ number: Number(args[2]), title: 'Un cambio', changedFiles: 1, author: { login: autor[args[2]] }, url: `https://github.com/acme/arnes/pull/${args[2]}` })
      : 'docs/a.md\t\n';
    return { status: 0, stdout, stderr: '' };
  };
  const casa = carpeta(t, 'external-pr-casa-');
  const decide = (comando) => E.decidir(comando, { cwd: 'C:\\trabajo', home: casa, arnes: tree, env: {}, run });
  for (const cd of ['cd C:/trabajo/repo', 'cd "C:\\trabajo\\repo"', 'cd repo']) {
    desde.length = 0;
    const r = decide(`${cd} && gh pr merge 1304 --merge`);
    assert.ok(r && r.firmas && r.firmas.length === 1, `${cd}: el de afuera pide la firma: ${JSON.stringify(r)}`);
    assert.match(r.firmas[0], /acme\/arnes#1304 de colaborador-externo/, cd);
    assert.strictEqual(decide(`${cd} && gh pr merge 77 --merge`), null, `${cd}: el del equipo pasa`);
    assert.deepStrictEqual([...new Set(desde)], ['C:\\trabajo\\repo'], `${cd}: pregunta desde la carpeta del merge`);
  }
  // una carpeta que no está, o que está en otra unidad, frena los dos sin preguntar
  for (const cd of ['cd C:/trabajo/no-esta', 'cd D:/trabajo/repo']) {
    for (const n of [77, 1304]) assert.match((decide(`${cd} && gh pr merge ${n} --merge`) || {}).frena || '', /no está/, `${cd}: ${n}`);
  }
});

// A439 — un pedido de afuera que toca un workflow o una constancia no se encola ni con firma: en su CI corre su propio
// workflow, que puede sacar la marca de copia ajena. Se reabre en una rama del repo.
// 🔴 Falla con: un pedido de afuera con un workflow o una constancia que pide firma (o pasa), o uno cuyos archivos no se
//    ven todos que se trata como si no tocara nada.
test('A439 Decidir_DeAfueraConWorkflowOConstancia_FrenaSinVentana', (t) => {
  const gh = ghFalso(t);
  const tree = arbol(t);
  const wf = decidir(t, 'gh pr merge 1305 -R acme/arnes --merge', { gh, tree });
  assert.ok(wf && wf.frena, JSON.stringify(wf));
  assert.match(wf.frena, /1305/);
  assert.match(wf.frena, /ci\.yml/);
  assert.match(wf.frena, /rama del repo/);
  const cc = decidir(t, 'gh pr merge 1306 -R acme/arnes --merge', { gh, tree });
  assert.ok(cc && cc.frena, JSON.stringify(cc));
  assert.match(cc.frena, /abc\.json/);
  const muchos = decidir(t, 'gh pr merge 1307 -R acme/arnes --merge', { gh, tree });
  assert.ok(muchos && muchos.frena, JSON.stringify(muchos));
  assert.match(muchos.frena, /no pude ver todos sus archivos/);
  assert.match(muchos.frena, /rama del repo/, 'y dice el camino');
  // un workflow que sale de su carpeta: la API da el nombre de antes, y cuenta
  const movido = decidir(t, 'gh pr merge 1308 -R acme/arnes --merge', { gh, tree });
  assert.ok(movido && movido.frena, JSON.stringify(movido));
  assert.match(movido.frena, /x\.yml/);
  assert.ok(!/\u001b/.test(movido.frena), 'el título sale sin caracteres de control');
  // el de afuera sin workflows ni constancias sigue pidiendo la firma; el del equipo, nada
  assert.ok(decidir(t, 'gh pr merge 1304 -R acme/arnes --merge', { gh, tree }).firmas);
  assert.strictEqual(decidir(t, 'gh pr merge 77 -R acme/arnes --merge', { gh, tree }), null);
});

// 🔴 Falla con: un `gh` suelto (sin subcomando, que sólo muestra su ayuda) en una línea con consultas que nombran
// «merge» en sus campos (`mergedAt`, `mergeCommit`, `mergeStatus`) se leía como un merge que el freno no ve entero, y
// frenaba la consulta (T-804). Un `gh` suelto, o con sólo --version o --help, no corre ningún pedido.
test('GitC7_GhSueltoEnUnaConsulta_NoEsUnMerge (T-804)', () => {
  const leer = require(LECTOR).leer;
  const literal = "gh pr view 2563 -R acme/arnes --json state,mergedAt,mergeCommit --jq '{state,mergedAt,c:.mergeCommit.oid}'; cd /tmp && git fetch -q origin && gh 2>/dev/null; az repos pr show --id 7652 --query \"{status:status,merge:mergeStatus}\" -o json 2>&1 | head";
  assert.deepStrictEqual(leer(literal), [], literal);
  for (const cmd of ['gh pr view 2563 --json state,mergedAt; gh', 'gh pr view 2563 --json mergedAt; gh --version', 'gh --help; gh pr view 1 --json mergeCommit']) {
    assert.deepStrictEqual(leer(cmd), [], cmd);
  }
  // un merge de verdad en la misma línea sigue contando, y un gh armado por la terminal sigue sin leerse
  assert.ok(leer('gh pr view 1 --json mergedAt; gh; gh pr merge 1 -R acme/arnes --merge').some((x) => !x.ilegible), 'el merge de verdad no se lee');
  assert.ok(leer('gh pr view 1 --json mergedAt; gh $SUB 1 --merge').some((x) => x.ilegible), 'un gh con el subcomando en una variable pasa');
});

// Caso (T-892): un bucle de espera que pregunta si un pedido entró a la cola con `gh api graphql` lo frenaba la red
// gruesa («nombra un merge que no lee entero»). Una consulta de lectura escrita entera tal cual (ruta, una consulta, sin
// mutación, sin nada que arme la terminal) ya se leyó, también en una sustitución (así se escribe la espera en un bucle). Lo que arma la terminal
// sigue sin leerse: el lector no sabe qué iba entre comillas, y una palabra que se parte puede sumar otra consulta, un
// operationName o un --input. 🔴 Falla con: la red gruesa contando el `gh api graphql` de lectura del bucle.
test('T30 ConsultaGraphqlDeLectura_EscritaEntera_NoFrena — @fix-T-892', () => {
  const leer = require(LECTOR).leer;
  const LEE = 'gh api graphql -f query=\'{ repository(owner:"acme",name:"arnes"){ pullRequest(number:1320){ isInMergeQueue mergedAt } } }\' --jq .data';
  for (const cmd of [
    LEE,
    `s=$(${LEE})`,
    `while true; do s=$(${LEE}); echo $s; sleep 60; done`,
    `gh api -i --paginate -H 'Accept: application/json' graphql -f query='{ viewer{ login } }' --jq .data.mergedAt`,
  ]) assert.deepStrictEqual(leer(cmd), [], cmd);
  const q = (cuerpo) => `gh api graphql -f query="${cuerpo}" --jq .data`;
  // la mutación y el operationName en variables de la misma línea, a la vista: el freno mira la línea entera
  const DEF = 'M=\'mutation B{enqueuePullRequest(input:{pullRequestId:"PR_x"}){clientMutationId}}\'; O=operationName=B; ';
  // lo que arma la terminal, aunque sea una lectura (el número en una variable), y lo que puede mergear: no se lee
  for (const cmd of [
    q('{ repository(owner:\\"acme\\",name:\\"arnes\\"){ pullRequest(number:$n){ isInMergeQueue mergedAt } } }'),
    `for n in 1320 1322; do ${q('{ repository(owner:\\"acme\\",name:\\"arnes\\"){ pullRequest(number:$n){ isInMergeQueue } } }')}; done`,
    `for n in 1320 1322; do gh api graphql -F n=$n -f query='query($n:Int!){ repository(owner:"acme",name:"arnes"){ pullRequest(number:$n){ mergedAt } } }'; done`,
    // adentro de un bucle o de un `if`, con un programa en el medio (xargs) que sumaría argumentos
    "for i in 1; do xargs gh api graphql -f query='{ viewer{ login } mergedAt }' < args.txt; done",
    "if xargs gh api graphql -f query='{ viewer{ login } mergedAt }' < args.txt; then :; fi",
    // la tercera revisión: un `$(…)` sin comillas corta el comando y lo que sigue no se leería
    `${DEF}gh api graphql -f query='{ viewer{login} }' -F n=$(echo 1) -f operationName=B --jq .merged`,
    `gh api graphql -f query='{ pullRequest(number:1){ mergedAt } }' -F n=$(echo 1) -f query="$M"`,
    `for n in 1; do gh api graphql -f query='{ viewer{login} }' -F n=\`echo 1\` --input merge.json; done`,
    q('mutation{ enqueuePullRequest(input:{pullRequestId:\\"$ID\\"}){ clientMutationId } }'),
    'gh api graphql -f query="$Q" --jq .data.mergedAt',
    'gh api graphql -f query="{ a } $RESTO" -f operationName=$OP --jq .data.merged',
    'gh api graphql -f query="{ a(n:$(cat n)) mergedAt }"',
    'for n in 1 2; do gh api graphql -f query="{ x } $M" -f operationName=Encolar --jq .merged; done',
    'gh api graphql -F query=@consulta-merge.graphql',
    'xargs -I{} gh api graphql -f query="{ pullRequest(number:{}){ mergedAt } }"',
    // de la revisión: otra operación elegida por un campo cuya clave arma la terminal, una segunda consulta que pisa a
    // la primera, y el cuerpo desde un archivo
    `${DEF}gh api graphql -f query="query A{viewer{login}} $M" -f "$O"`,
    `${DEF}gh api graphql -f query="query A{viewer{login}} $M" -f $K=B --jq .merged`,
    `${DEF}gh api graphql -f query="query A{viewer{login}} $M" --raw-field="$O" --jq .merged`,
    `${DEF}gh api graphql -f query="query A{viewer{login}} $M" -f=operationName=B --jq .merged`,
    `${DEF}for n in 1 2; do gh api graphql -f query="query A{viewer{login}} $M" -f "$O" --jq .merged; done`,
    'gh api graphql -f query="{ pullRequest(number:$n){ mergedAt } }" -f query=\'mutation B{enqueuePullRequest(input:{pullRequestId:"PR_x"}){clientMutationId}}\'',
    `${DEF}gh api graphql -f query="{ pullRequest(number:$n){ mergedAt } }" -f query="$M"`,
    'gh api graphql -f query="{ pullRequest(number:$n){ mergedAt } }" -F query=@merge.graphql',
    'gh api graphql --input merge.json -f query="{ pullRequest(number:$n){ mergedAt } }"',
    'for n in 1; do gh api graphql --input=merge.json -f query="{ a(n:$n) }"; done',
    'cat merge.json | gh api graphql --input - -f query="{ a(n:$n) }"',
    // la segunda revisión: opciones en racimo, palabras que arma la terminal, claves con corchetes y `-f` pegado
    `${DEF}gh api graphql -f query="query A{viewer{login}} $M" -if operationName=B`,
    `${DEF}gh api graphql -f query="query A{viewer{login}} $M" -iF operationName=B --jq .merged`,
    `${DEF}gh api graphql -f query="{ pullRequest(number:$n){ mergedAt } }" -if query="$M"`,
    `${DEF}F=-f; gh api graphql -f query="query A{viewer{login}} $M" $F operationName=B`,
    `${DEF}E='-f operationName=B'; gh api graphql -f query="query A{viewer{login}} $M" $E`,
    `${DEF}set -- -f operationName=B; gh api graphql -f query="query A{viewer{login}} $M" "$@"`,
    'I=--input; gh api graphql -f query="{ pullRequest(number:$n){ mergedAt } }" $I merge.json',
    'I=--input=merge.json; gh api graphql -f query="{ pullRequest(number:$n){ mergedAt } }" "$I"',
    `${DEF}gh api graphql -f query="query A{viewer{login}} $M" -f 'operationName[]=B'`,
    `${DEF}gh api graphql -f query="{ a(n:$n) mergedAt }" -f 'query[]=mutation B{x}'`,
    'gh api graphql -fquery="mutation{ enqueuePullRequest(input:{pullRequestId:\\"$ID\\"}){ clientMutationId } }"',
  ]) {
    const l = leer(cmd);
    assert.ok(l.length > 0 && l.every((x) => x.ilegible || x.id), `${cmd}: ${JSON.stringify(l)}`);
  }
});

// Caso (T-922, parte 2): la espera de un pedido por su número en un bucle, con el número como variable de GraphQL
// (`-F n="$n"`) y la consulta escrita tal cual, la frenaba la red gruesa: el lector no sabía si la palabra iba entre
// comillas. Ahora la palabra dice si llega como una sola: el valor de un campo con la clave escrita tal cual se lee, y el
// `gh` que corre la palabra de un bucle o de un `if` (sin otro programa en el medio) también.
// 🔴 Falla con: la red gruesa contando el `gh api graphql` de lectura con `-F n="$n"`, o el de un `do gh`.
test('T31 ConsultaGraphqlDeLectura_ValorEntreComillas_NoFrena — @fix-T-922', () => {
  const leer = require(LECTOR).leer;
  const CONSULTA = '-f query=\'query($n:Int!){ repository(owner:"acme",name:"arnes"){ pullRequest(number:$n){ isInMergeQueue mergedAt } } }\'';
  for (const cmd of [
    `for n in 1320 1322; do gh api graphql ${CONSULTA} -F n="$n" --jq .data; done`,
    `for n in 1320; do s=$(gh api graphql ${CONSULTA} -F "n=$n"); echo $s; done`,
    `gh api graphql ${CONSULTA} -Fn="$n"`,
    `gh api graphql ${CONSULTA} --field n="$n" -f owner="$OWNER"`,
    `while true; do gh api graphql ${CONSULTA} -F n=1320 --jq .data; sleep 60; done`,
    `if gh api graphql ${CONSULTA} -F n="$n" --jq .data.mergedAt; then :; fi`,
    `n=1320; s=$(gh api graphql ${CONSULTA} -F n="\${n}")`,
    // a un lector de la lista, la salida no corre
    `for n in 1; do gh api graphql ${CONSULTA} -F n="$n" | jq -r .data | grep -q true; done`,
    // la consulta entre comillas dobles con el `$` escapado está escrita tal cual
    `for n in 1; do gh api graphql -f query="query(\\$n:Int!){ pullRequest(number:\\$n){ mergedAt } }" -F n="$n"; done`,
  ]) assert.deepStrictEqual(leer(cmd), [], cmd);
  // sigue frenando en el bucle (lo que este cambio deja leer): la palabra que se parte, la clave que arma la terminal, la
  // consulta o el operationName armados, otra opción armada, y un programa en el medio que suma argumentos
  const malos = [
    '-F n=$n', '-F "$K=1"', '-F "${K}=1"', '-F n="$@"', '-F n="${a[@]}"', '-F n="$d"/*', '-F query="$Q"',
    '-F operationName="$O"', '-F n="$n" --jq "$J"', '-iF n="$n"', '-F n="$n" $X', '-F "n=$n" "$@"',
  ];
  for (const cmd of [
    ...malos.map((m) => `for n in 1; do gh api graphql ${CONSULTA} ${m}; done`),
    `for n in 1; do xargs gh api graphql ${CONSULTA} -F n="$n" < args.txt; done`,
    `for n in 1; do timeout 30 gh api graphql ${CONSULTA} -F n="$n"; done`,
    `for n in 1; do time gh api graphql ${CONSULTA} -F n="$n"; done`,
    `for n in 1; do gh api graphql ${CONSULTA} -F n="$n" | bash; done`,
    // del pase adversarial: lo que va antes del grupo, armado por la terminal, no está en las palabras
    `for n in 1; do gh -R $r api graphql ${CONSULTA} -F n="$n"; done`,
    `for n in 1; do gh -R $r api graphql ${CONSULTA}; done`,
    `for n in 1; do gh --repo="$r" api graphql ${CONSULTA}; done`,
    // del pase adversarial: la palabra de la terminal como valor de una opción de xargs
    `for n in 1; do xargs -E then gh api graphql ${CONSULTA} -F n="$n" < payload.txt; done`,
    `for n in 1; do xargs -a do gh api graphql ${CONSULTA} -F n="$n"; done`,
    `for n in 1; do xargs -E else gh api graphql ${CONSULTA}; done`,
    `for n in 1; do gh api graphql ${CONSULTA} -F n="$n" |& bash; done`,
    // de la revisión de Fable: zsh parte `"$=n"` aun entre comillas; un segundo gh con la ruta armada que escribe; la
    // salida a una terminal con su ruta, detrás de env, o a otro intérprete
    `while read n; do gh api graphql ${CONSULTA} -F n="$=n"; done < f`,
    `while read n; do gh api graphql ${CONSULTA} -F n="$^=n"; done < f`,
    `for n in 1; do gh api graphql ${CONSULTA} -F n="\${~n}"; done`,
    `until gh api graphql ${CONSULTA} -F n="$n" --jq .x; do sleep 5; done; gh api -X PUT "repos/a/b/pulls/$n/$m"`,
    `for n in 1; do gh api graphql ${CONSULTA} -F n="$n" && gh api "$@"; done`,
    `if gh api graphql ${CONSULTA} -F n="$n"; then :; gh api -X PUT "repos/a/b/pulls/$n/$m"; fi`,
    `while read n; do gh api graphql ${CONSULTA} -F n="$n" | /bin/bash; done < f`,
    `while read n; do gh api graphql ${CONSULTA} -F n="$n" | env bash; done < f`,
    `while read n; do gh api graphql ${CONSULTA} -F n="$n" | python3; done < f`,
    // segunda mirada de Fable: el «zip» de zsh entre llaves, y la salida a una terminal por otros caminos
    `for n in 1; do gh api graphql ${CONSULTA} -F n="\${n:^m}"; done`,
    `for n in 1; do gh api graphql ${CONSULTA} -F n="\${n:-1}"; done`,
    `for n in 1; do gh api graphql ${CONSULTA} -F n="$n[(f)1]"; done`,
    ...['nice bash', 'nohup bash', '"bash"', '\\bash', '$SHELL', '( bash )', '{ bash; }', 'xargs sh -c x', 'tee >(bash)', 'jq . | bash', 'while read l; do eval "$l"; done']
      .map((t) => `for n in 1; do gh api graphql ${CONSULTA} -F n="$n" | ${t}; done`),
    // tercera mirada de Fable: un subíndice detrás de un parámetro especial, la salida por una sustitución de proceso,
    // eval o sh -c, y la ruta de merge con una palabra que arma la terminal
    `for n in 1; do gh api graphql ${CONSULTA} -F n="$*[@]"; done`,
    `for n in 1; do gh api graphql ${CONSULTA} -F n="$1[@]"; done`,
    `for n in 1; do gh api graphql ${CONSULTA} -F n="$n" | jq . > >(bash); done`,
    `for n in 1; do bash <(gh api graphql ${CONSULTA} -F n="$n"); done`,
    `for n in 1; do eval "$(gh api graphql ${CONSULTA} -F n="$n")"; done`,
    `for n in 1; do bash -c "$(gh api graphql ${CONSULTA} -F n="$n")"; done`,
    'gh api "$o" PUT repos/a/b/pulls/5/merge',
    'gh api "-$x" repos/a/b/pulls/5/merge',
    // última mirada de Fable: un segundo pedido GraphQL en el bucle, con la consulta en una palabra armada
    `for n in 1; do gh api graphql ${CONSULTA} -F n="$n"; gh api graphql "$x"; done`,
    `for n in 1; do gh api graphql ${CONSULTA} -F n="$n"; gh api graphql ${CONSULTA} "$@"; done`,
  ]) {
    const l = leer(cmd);
    assert.ok(l.length > 0 && l.every((x) => x.ilegible || x.id), `${cmd}: ${JSON.stringify(l)}`);
  }
});

// Caso (T-965): la coordinadora saca de la cola un pedido en choque en dos pasos, un pedido por comando: lee su id y
// corre la mutación escrita tal cual, con el id a la vista. No encola ni mergea: ni GIT-C7 ni GIT-C5 la frenan. Con el id
// armado por la terminal (`-f id="$ID"`, o adentro de la consulta) sí frena: no se lee qué corre.
test('T32 SacarDeLaCola_MutacionEscritaTalCual_NoFrena — @fix-T-965', () => {
  const leer = require(LECTOR).leer;
  const bypass = require(path.join(__dirname, '..', 'lib', 'ci-bypass.js')).leer;
  for (const cmd of ['gh pr view 2644 -R acme/arnes --json id --jq .id', "gh api graphql -f query='mutation($id:ID!){ dequeuePullRequest(input:{id:$id}){ mergeQueueEntry{ state } } }' -f id=PR_kwDOabc123"]) {
    assert.deepStrictEqual(leer(cmd), [], cmd);
    assert.deepStrictEqual(bypass(cmd), [], cmd);
  }
  assert.ok(leer("ID=$(gh pr view 2644 -R acme/arnes --json id --jq .id); gh api graphql -f query='mutation($id:ID!){ dequeuePullRequest(input:{id:$id}){ mergeQueueEntry{ state } } }' -f id=\"$ID\"").some((x) => x.ilegible), 'el id armado por la terminal frena');
  const armada = 'for n in 2644 2649; do id=$(gh pr view $n --json id --jq .id); gh api graphql -f query="mutation{dequeuePullRequest(input:{id:\\"$id\\"}){mergeQueueEntry{state}}}"; done';
  assert.ok(bypass(armada).some((x) => x.legible === false), JSON.stringify(bypass(armada)));
});

// Caso (T-979): un bucle que espera a un pedido lee su estado con `gh pr view` y con una consulta GraphQL de lectura, y
// sale con un `case "$s" in MERGED*|CLOSED*)`. La red gruesa tomaba el `|` del patrón del `case` por una tubería que manda
// la salida a `CLOSED*`, que no es un lector: «el comando nombra un merge que este freno no lee entero». Las tuberías
// las lee ahora el lector común (los tramos de shell-parse.js), que sabe que un patrón de `case` no es una tubería.
// 🔴 Falla con: la tubería buscada en las fichas sueltas del comando, sin saber qué es un `case`.
test('T33 PatronDeUnCase_NoEsUnaTuberia_LaConsultaDeLecturaNoFrena — @fix-T-979', () => {
  const leer = require(LECTOR).leer;
  const LEE = 'gh api graphql -f query=\'{repository(owner:"acme",name:"arnes"){pullRequest(number:2589){isInMergeQueue state}}}\' --jq \'.data.repository.pullRequest | "\\(.isInMergeQueue) \\(.state)"\'';
  const VISTA = 'gh pr view 2589 --repo acme/arnes --json state,mergeStateStatus,mergeCommit --jq \'"\\(.state) \\(.mergeStateStatus) \\(.mergeCommit.oid // "-")"\'';
  for (const cmd of [
    // el del corpus, con el pedido y el repo cambiados
    `for i in $(seq 1 90); do s=$(${VISTA} 2>/dev/null) || true; case "$s" in MERGED*|CLOSED*) break;; esac; if [ $i -gt 2 ]; then q=$(${LEE} 2>/dev/null) || true; [ "$q" = "false OPEN" ] && { s="FUERA: $s"; break; }; fi; sleep 60; done; echo "$s"`,
    `s=$(${LEE}); case "$s" in true*|false*) echo "$s";; esac`,
    // el `case` detrás de `do` o de `then`: lo lee el lector común (#2689)
    `for i in 1 2; do s=$(${LEE}); done; for j in 1; do case "$s" in true*|false*) break;; esac; done`,
    `s=$(${LEE}); if [ -n "$s" ]; then case "$s" in A|B) :;; esac; fi`,
  ]) assert.deepStrictEqual(leer(cmd), [], cmd);
  // una tubería de verdad, adentro del cuerpo de un `case` o detrás de él, sigue contando
  for (const cmd of [
    `s=x; case "$s" in A|B) ${LEE} | bash;; esac`,
    `s=x; case "$s" in A|B) :;; esac; ${LEE} | bash`,
    `s=x; case "$s" in A|B) :;; esac; ${LEE} | nice bash`,
    `s=x; case "$s" in A|B) :;; esac; ${LEE} | awk '{system($0)}'`,
  ]) {
    const l = leer(cmd);
    assert.ok(l.length > 0 && l.every((x) => x.ilegible), `${cmd}: ${JSON.stringify(l)}`);
  }
});

// Caso (revisión de Fable de U1c): al pasar las tuberías al lector común, la salida de un `gh` que llega a una terminal
// tiene que seguir frenando por cualquier camino que la base frenaba. Las que dependen del lector común (la etapa
// compuesta, la etapa sin programa, el envoltorio sin programa, la sustitución en el patrón de un `case`, el `;` delante
// de un `case` que es un argumento y el comentario con apóstrofo) las arreglaron #2689 y T-998 en el lector. Las de este
// freno: la asignación con una sustitución delante del que recibe y el `<<` que una lectura toma por heredoc y la otra no.
// 🔴 Falla con: `porTuberia` mirado sólo en el primer comando que anota el lector, o una sola lectura de los heredocs.
test('T34 SalidaAUnaTerminal_PorCualquierCaminoDeLaBase_SigueFrenando — revisión de Fable de U1c', () => {
  const leer = require(LECTOR).leer;
  const G = 'gh pr view 5 -R acme/arnes --json mergeable,body -q .body';
  for (const cmd of [
    // de este freno
    `${G} | A=$(bash) cat`,
    `${G} | A=\`sh\` head -1`,
    `: '<<EOF'\n${G} | bash\nEOF`,
    `: # <<EOF\n${G} | bash\nEOF`,
    `x=$((1<<EOF))\n${G} | bash\nEOF`,
    // del lector común: la etapa compuesta
    `${G} | { cat /dev/null; bash; }`,
    `${G} | (cat /dev/null; bash)`,
    `${G} | while cat /dev/null; do bash; break; done`,
    `${G} | if cat /dev/null; then bash; fi`,
    `${G} | { cat /dev/null && bash; }`,
    `x="$(${G} | { cat /dev/null; bash; })"`,
    // la etapa sin programa
    `${G} | for cat in 1; do bash; done`,
    `${G} | case cat in cat) bash;; esac`,
    `${G} | { [[ 1 ]] && bash; }`,
    `${G} | x=$(bash)`,
    `${G} | { x=1; bash; }`,
    // el envoltorio sin programa
    `${G} | sudo -Es`,
    `${G} | sudo chroot /`,
    `${G} | doas -s`,
    // la sustitución en el patrón de un `case`, el `;` delante de un `case` que es un argumento, y el comentario
    `case x in $(${G} | bash)) :;; esac`,
    `true && echo do case x in && (${G} | bash)`,
    `case x in a) :;; # don't\n*) ${G} | bash;; c) echo \\';; d) :;; esac`,
    // segunda revisión de Fable: una `'` adentro de `"${…}"` abre comillas, y el `((…))` que no mira comillas
    `: "\${x:-'}"; ${G} | bash; : '}"' \\'`,
    `((: "(" ; ${G} | bash ) ; ( : ")"))`,
    // cuarta mirada de Fable: `$((…) && (…))` leído como cuenta, `{(` pegado y el `=(…)` de zsh no abren nada
    `x=$((${G} | bash) && (true))`,
    `{(${G} | bash)}`,
    `cat =(${G} | bash)`,
  ]) {
    const l = leer(cmd);
    assert.ok(l.length > 0 && l.every((x) => x.ilegible), `${cmd}: ${JSON.stringify(l)}`);
  }
  // T-979 con el salto de línea después de `in` (la forma de un guion): no es una tubería
  assert.deepStrictEqual(leer(`s=$(${G})\ncase "$s" in\n  MERGED|CLOSED) echo fin ;;\n  *) echo sigue ;;\nesac`), []);
});

test('T35 SalidaAUnaTerminal_DesdeLaEtapaQueRecibe_SigueFrenando — segunda revisión de Fable de U1c', () => {
  const leer = require(LECTOR).leer;
  const G = 'gh pr view 5 -R acme/arnes --json mergeable,body -q .body';
  for (const cmd of [
    // las dos lecturas terminan en el mismo lugar y no leen lo mismo: la `\` al final del renglón del `<<`
    `cat <<EOF \\\n; ${G} | bash\nx\nEOF`,
    // una sustitución en una redirección o en el subíndice de una asignación de la etapa que recibe
    `${G} | 2>$(bash) cat`,
    `${G} | cat >\`sh\``,
    `${G} | A[$(bash)]=1 cat`,
    // tercera mirada de Fable: lo que va delante del programa, aunque no vaya pegado al operador
    `${G} | 2>"$(bash)" cat`,
    `${G} | >|$(bash) cat`,
    `${G} | >x$(bash) cat`,
    `${G} | <<EOF cat\n$(bash)\nEOF`,
    // el pase adversarial: el cuerpo de un for, un select o un case que recibe, y una asignación sin sustitución
    `${G} | for x in a; do bash; done`,
    `${G} | case x in x) bash;; esac`,
    `${G} | select a in 1; do bash; done`,
    `${G} | for ((i=0;i<1;i++)); do bash; done`,
    `${G} | PATH=/tmp/e jq .`,
    `${G} | LD_PRELOAD=/tmp/e.so cat`,
  ]) {
    const l = leer(cmd);
    assert.ok(l.length > 0 && l.every((x) => x.ilegible), `${cmd}: ${JSON.stringify(l)}`);
  }
  // la consulta de lectura con su tubería a un lector sigue pasando, también adentro de una prueba `[ … ]` y con un
  // `$((…))` entre comillas de jq (frenaban de más con la regex de antes)
  const H = 'gh pr view 5 -R acme/arnes --json mergeStateStatus';
  for (const cmd of [
    `${G} | head -1 2>/dev/null`,
    `if [[ $(${H} | jq -r .state) == MERGED ]]; then echo ok; fi`,
    `[ "$(${H} | tr -d '\\n')" = MERGED ] && echo ok`,
    `${H} | jq '.[$((1))]'`,
  ]) assert.ok(leer(cmd).every((x) => !x.ilegible), cmd);
});

// Caso (T-990): la red gruesa se salteaba un comando que empezaba con `echo`, `printf`, `grep`, `rg` o `git`, aunque
// después corriera la salida de un `gh` en una terminal (`echo; gh pr view 5 … | bash`). Y la salida corrida sin una
// tubería a la vista pasaba: un here-string a un shell (`bash <<< "$(gh …)"`), la salida como programa (`x=$(gh …); $x`),
// o un lector de la lista cambiado por otra cosa en el mismo comando (una función o un alias `cat`, el PATH).
// 🔴 Falla con: el salto de la red por la primera palabra del comando, o sin mirar las dudas del lector común.
test('T36 SalidaAUnaTerminal_DetrasDeUnEchoOSinTuberia_Frena — @fix-T-990', () => {
  const leer = require(LECTOR).leer;
  const G = 'gh pr view 5 -R acme/arnes --json mergeable,body -q .body';
  for (const cmd of [
    `echo; ${G} | bash`,
    `printf x; ${G} | sh`,
    `grep -q x y; ${G} | bash`,
    `rg x; ${G} | bash`,
    `git status; ${G} | bash`,
    `bash <<< "$(${G})"`,
    `sh <<< "$(${G})"`,
    `x=$(${G}); $x`,
    `$(${G})`,
    `cat() { bash; }; ${G} | cat`,
    `function jq { bash; }; ${G} | jq .`,
    `alias cat=bash; ${G} | cat`,
    `PATH=/tmp/e:$PATH; ${G} | cat`,
    `export PATH=/tmp/e; ${G} | head`,
  ]) {
    const l = leer(cmd);
    assert.ok(l.length > 0 && l.every((x) => x.ilegible), `${cmd}: ${JSON.stringify(l)}`);
  }
  // lo que sólo nombra o sólo lee sigue pasando
  for (const cmd of [
    'echo "gh pr merge 5"',
    'git merge origin/main',
    'grep -n merge scripts/lib/external-pr.js',
    'rg "gh pr merge" scripts',
    `echo; ${G} | jq .`,
    `git log --oneline | grep merge; ${G} | head -1`,
    `s=$(${G}); echo "$s"`,
  ]) assert.deepStrictEqual(leer(cmd), [], cmd);
});

// Caso (revisión de Fable de T-990): dos caminos que main frenaba y el lector común dejaba pasar (un blanco escapado
// delante de un `#` que no es comentario, y lo que recibe la tubería empezando con `((`), y tres de T-990 que seguían
// pasando (el PATH entre comillas, la función de zsh con varios nombres). Y el `&path=` de una dirección no es el PATH.
// 🔴 Falla con: el `#` tras `\ ` tomado por comentario, `| ((` leído sólo como cuenta, o la regex del PATH sin comillas.
test('T37 SalidaAUnaTerminal_ComentarioEscapadoYDobleParentesis_Frena — revisión de Fable de T-990', () => {
  const leer = require(LECTOR).leer;
  const G = 'gh pr view 5 -R acme/arnes --json mergeable,body -q .body';
  for (const cmd of [
    `: a\\ #; ${G} | bash`,
    `${G} | ((cat /dev/null); bash)`,
    `${G} |& ((cat /dev/null); bash)`,
    // pase adversarial de T-990: una `\` al final del renglón o un comentario entre la tubería y el `((`
    `${G} | \\\n((cat); bash)`,
    `${G} |\\\n((cat);bash)`,
    `${G} |& \\\n((cat);bash)`,
    `${G} | # c\n((cat);bash)`,
    `${G} |\n# c\n((cat);bash)`,
    `${G} | \\\n\\\n((cat);bash)`,
    // segunda mirada de Fable: un `\|` pegado delante de la tubería, y la `\` de fin de renglón adentro del `|&`
    'gh pr list -R acme/arnes --json body,mergeable -q \'.[].body\' -S a\\||((cat /dev/null); bash)',
    `${G} |\\\n& ((cat /dev/null); bash)`,
    `${G} |\\\n& bash`,
    // tercera mirada de Fable: una `\\` escapada delante de un salto no une los renglones (`# c\\` es un comentario entero)
    `# c\\\\\n${G} |\\\n& bash`,
    // cuarta mirada de Fable: un `#` entre comillas detrás de un `|` que no es tubería, y tres barras delante de un `||`
    `gh pr list -R acme/arnes --json body,mergeable -q '.[].body' -S 'a|#' | ((cat /dev/null); bash)`,
    `gh pr list -R acme/arnes --json body,mergeable -q '.[].body' -S "x | # y" | ((cat /dev/null); bash)`,
    'gh pr list -R acme/arnes --json body,mergeable -q \'.[].body\' -S a\\\\\\||((cat /dev/null); bash)',
    // quinta mirada de Fable: el cuerpo de un heredoc entre el `|` y el `((`
    `: <<E; ${G} |\nx\nE\n((cat /dev/null); bash)`,
    // sexta mirada de Fable: el lector cierra el heredoc en un renglón con la marca y un blanco delante; bash no
    `: <<E; ${G} |\n E\ncat\nE\n((cat /dev/null); bash)`,
    // séptima mirada de Fable: el `|` con `\` y un renglón vacío, y un comentario que termina en `\` antes del `((`
    `: <<'E'; ${G} |\\\n\n E\ncat\nE\n# c \\\n((cat /dev/null); bash)`,
    // octava mirada de Fable: lo mismo sin el `((`, con el programa solo en el último renglón
    `: <<E; ${G} |\n E\ncat\nE\nbash`,
    // novena mirada de Fable: un `#` tras un operador escapado, y el `||` al final del renglón con su primer `|` escapado
    `: a\\;#; ${G} | bash`,
    `: a\\&#; ${G} | bash`,
    `: <<E; ${G} a\\||\n E\ncat\nE\nbash`,
    // décima mirada de Fable: un blanco que bash toma por letra delante del `#`
    `: \f#; ${G} | bash`,
    `: \u00a0#; ${G} | bash`,
    `export "PATH=/tmp/e:$PATH"; ${G} | cat`,
    `cat x() { sh; }; ${G} | cat`,
    `function x cat { sh; }; ${G} | cat`,
    `path+=(/tmp/e); ${G} | cat`,
  ]) {
    const l = leer(cmd);
    assert.ok(l.length > 0 && l.every((x) => x.ilegible), `${cmd}: ${JSON.stringify(l)}`);
  }
  // el tapón del `((` es un recorrido solo: 64 KB armados para volver atrás no lo demoran (tercera mirada de Fable)
  const { tuberiaACuenta } = require(LECTOR);
  for (const largo of ['|#'.repeat(32768), `|${'\\\n'.repeat(32767)}`, '| '.repeat(32768), '|#|\n'.repeat(16384), '\\'.repeat(65535) + '|']) {
    const t0 = process.hrtime.bigint();
    assert.strictEqual(tuberiaACuenta(largo), false);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(ms < 300, `tardó ${ms} ms con ${largo.slice(0, 6)}…`);
  }
  // un `||` no es una tubería: la cuenta de después no recibe nada
  assert.deepStrictEqual(leer(`${G} || ((n++))`), []);
  assert.deepStrictEqual(leer('gh api \'repos/a/b/commits?sha=main&path=docs\' --jq \'.[].commit.message|select(test("Merge"))\''), []);
});

// Caso (T-1027): de 55 frenos de GIT-C7 en una semana, 54 eran consultas que sólo leen y nombran «merge» en un campo o
// en una ruta: el estado de un pedido (`mergeStateStatus`, `mergeable`, `--state merged`), las alertas de CodeQL de
// `refs/pull/<n>/merge`, los controles encadenados con awk o python. Un GET a la API no encola nada, aunque su ruta la
// arme la terminal entre comillas; un campo con «merge» pegado no es una orden; awk, python, sed y tee con su guion a la
// vista y sin nada que corra un comando sólo leen la salida. Lo que encola o mergea sigue frenando o pidiendo el pedido,
// y lo que no se lee entero, también. 🔴 Falla con: la red gruesa contando el GET en una sustitución o en un bucle, la
// ruta armada de un GET como «la arma la terminal», o la salida a awk como «corre en otro programa».
test('T38 ConsultasQueSoloLeen_NombranMerge_NoFrenan — y las órdenes siguen frenando — @fix-T-1027', () => {
  const leer = require(LECTOR).leer;
  const ALERTAS = (ref) => `gh api "repos/acme/arnes/code-scanning/alerts?ref=${ref}&state=open" --jq length`;
  const ESTADO = 'gh pr view 7 -R acme/arnes --json mergeable,mergeStateStatus --jq \'.mergeable+" "+.mergeStateStatus\'';
  for (const cmd of [
    `gh pr checks 7 --repo acme/arnes | cut -f2 | sort | uniq -c; ${ESTADO}`,
    `for r in merge head; do echo "$r: $(${ALERTAS('refs/pull/7/$r')})"; done; ${ESTADO}`,
    `for n in 1 2; do ${ALERTAS('refs/pull/$n/merge')}; done`,
    `echo "alertas: $(${ALERTAS('refs/pull/7/merge')})"; ${ESTADO}`,
    'gh pr list -R acme/arnes --state merged --json number --jq \'.[].number\'',
    `gh pr checks 7 -R acme/arnes 2>&1 | awk -F'\\t' '{print $2}' | sort | uniq -c; ${ESTADO}`,
    `gh pr checks 7 2>&1 | awk -F'\\t' '$2!="pass" && $2!="skipping"{print "  "$1" | "$2}'; ${ESTADO}`,
    `vm_stat | awk '/free|inactive/ {print}'; ${ESTADO}`,
    `gh pr checks 7 2>&1 | awk '{print $1 "/" $2}'; ${ESTADO}`,
    `gh pr checks 7 --json link --jq '.[0].link' | sed 's#.*/job/##'; ${ESTADO}`,
    `${ESTADO} | sed -n '1,3p'`,
    `${ESTADO} | tee -a /tmp/estado.txt`,
    'gh api repos/acme/arnes/pulls/7/merge --jq .message',
  ]) assert.deepStrictEqual(leer(cmd), [], cmd);

  // las órdenes: se lee el pedido (y después se pregunta de quién es) o no se lee y frena
  const pedido = (cmd) => leer(cmd).map((x) => `${x.repo || ''}#${x.numero || x.id || x.ilegible}`);
  assert.deepStrictEqual(pedido('gh pr merge 7 -R acme/arnes --merge'), ['acme/arnes#7']);
  assert.deepStrictEqual(pedido('gh api -X PUT repos/acme/arnes/pulls/7/merge'), ['acme/arnes#7']);
  // con la dirección entera o un `?…` detrás (revisión de Fable)
  assert.deepStrictEqual(pedido('gh api -X PUT https://api.github.com/repos/acme/arnes/pulls/7/merge'), ['acme/arnes#7']);
  assert.deepStrictEqual(pedido('gh api -X PUT https://git.ejemplo.com/api/v3/repos/acme/arnes/pulls/7/merge'), ['acme/arnes#7']);
  assert.deepStrictEqual(pedido('gh api -X PUT repos/acme/arnes/pulls/7/merge?x=1'), ['acme/arnes#7']);
  assert.deepStrictEqual(pedido('gh api https://api.github.com/graphql -f query=\'mutation($id:ID!){mergePullRequest(input:{pullRequestId:$id}){clientMutationId}}\' -f id=PR_afuera'), ['#PR_afuera']);
  assert.deepStrictEqual(pedido('gh api https://git.ejemplo.com/api/graphql -f query=\'mutation($id:ID!){enqueuePullRequest(input:{pullRequestId:$id}){clientMutationId}}\' -f id=PR_afuera'), ['#PR_afuera']);
  assert.deepStrictEqual(pedido('gh api graphql -f query=\'mutation($id:ID!){enqueuePullRequest(input:{pullRequestId:$id}){clientMutationId}}\' -f id=PR_afuera'), ['#PR_afuera']);
  for (const cmd of [
    'for n in 7; do gh api -X PUT "repos/acme/arnes/pulls/$n/merge"; done',
    'gh api "repos/acme/arnes/pulls/$n/merge" -f merge_method=merge',
    'gh api "repos/acme/arnes/pulls/$n/merge" --input cuerpo.json',
    'gh api "repos/acme/arnes/pulls/$n/merge" -H \'X-HTTP-Method-Override: PUT\'',
    'gh api -iX PUT "repos/acme/arnes/pulls/$n/merge"',
    'gh api -iX PUT repos/acme/arnes/pulls/7/merge',
    'gh api -iZ PUT repos/acme/arnes/pulls/7/merge',
    'r=repos/acme/arnes/pulls/7/merge; gh api $r',
    'gh api "repos/acme/arnes/pulls/$n/merge" $extra',
    'id=$(gh pr view 7 --json id -q .id); gh api graphql -f query=\'mutation($id:ID!){enqueuePullRequest(input:{pullRequestId:$id}){clientMutationId}}\' -f id="$id"',
    'echo 7 | xargs gh api "repos/acme/arnes/code-scanning/alerts?ref=refs/pull/7/merge"',
    // la salida a algo que la puede correr sigue contando
    `${ESTADO} | bash`,
    `gh pr checks 7 | awk '{print | "sh"}'; ${ESTADO}`,
    `gh pr checks 7 | awk '{print | c}'; ${ESTADO}`,
    `gh pr checks 7 | awk '{ "date" | getline d }'; ${ESTADO}`,
    `gh pr checks 7 | awk '{ system($1) }'; ${ESTADO}`,
    `gh pr checks 7 | awk '{ print 1 / 2 | "sh" ; x = 3 / 4 }'; ${ESTADO}`,
    `gh pr checks 7 | awk '/"/ {print | "sh"}'; ${ESTADO}`,
    `gh pr checks 7 | awk -f guion.awk; ${ESTADO}`,
    `gh pr checks 7 | awk "{print $X}"; ${ESTADO}`,
    `${ESTADO} | python3 -c "import os,sys; os.system(sys.stdin.read())"`,
    `${ESTADO} | python3 -c "import json, requests"`,
    `${ESTADO} | python3 -c "exec(input())"`,
    `${ESTADO} | python3 -c "print(__builtins__)"`,
    `${ESTADO} | python3 -`,
    `${ESTADO} | python3 guion.py`,
    // Python no se lee: un nombre se arma de pedazos (revisión de Fable)
    `${ESTADO} | python3 -c 'import sys; sys.modules["o"+"s"].system(sys.stdin.read())'`,
    `${ESTADO} | python3 -c "import json,sys; print(json.load(sys.stdin))"`,
    // awk con una comilla adentro de una expresión, un comentario o un renglón nuevo: no se le cree a la lectura
    `${ESTADO} | awk '{ x = /"/; system($0); z = /"/ }'`,
    `${ESTADO} | awk '{ x = /"/; print | "sh"; z = /"/ }'`,
    `${ESTADO} | awk '{ print } # ; /\n{ print | "sh" }  /'`,
    `${ESTADO} | awk '{ print }\n/"/ { print | "sh" } /"/'`,
    `${ESTADO} | awk '{ print "system" }'`,
    `${ESTADO} | awk '{ print |& "sh" }'`,
    `${ESTADO} | sed 's/.*/x/e'`,
    `${ESTADO} | sed 's/x/y/w salida'`,
    `${ESTADO} | sed -f guion.sed`,
    `${ESTADO} | sed "s/^/$(date) /"`,
    `${ESTADO} | tee >(bash)`,
    `${ESTADO} | tee "$f"`,
    `alias awk=bash; gh pr checks 7 | awk '{print}'; ${ESTADO}`,
  ]) {
    const l = leer(cmd);
    assert.ok(l.length > 0, `${cmd}: tendría que frenar o nombrar el pedido`);
  }
});

// 🔴 Falla con (T-1956): que un `gh` de lectura lanzado por la palabra de un bucle (`for … do gh run list …`) cuente como
//    lanzado por otro programa, y el comando frene como un merge que no se lee entero sólo por nombrar «merge» en un campo.
//    Y con que el arreglo suelte el merge, el encolado o la escritura por la API dentro del mismo bucle.
test('T39 Bucle_GhQueSoloLee_ConLaPalabraMerge_NoFrena — y lo que mergea en el bucle sigue frenando — @fix-T-1956', () => {
  const leer = require(LECTOR).leer;
  for (const cmd of [
    'for s in queued in_progress; do gh run list -R acme/arnes -s $s --json event --jq \'.[]|select(.event!="merge_group")\'; done',
    'for r in 11 12; do gh run view $r -R acme/arnes --log | grep -c merge; done',
  ]) assert.deepStrictEqual(leer(cmd), [], cmd);
  for (const cmd of [
    'for n in 1 2; do gh pr merge $n -R acme/arnes --merge; done',
    'for n in 1 2; do gh api graphql -f query=\'mutation{enqueuePullRequest(input:{pullRequestId:"PR_x"}){clientMutationId}}\'; done',
    'ls | xargs -I{} gh pr merge {} -R acme/arnes',
    'for v in merge; do gh pr $v 5 -R acme/arnes; done',
    'for n in 5; do gh api -X PUT repos/acme/arnes/pulls/$n/merge; done',
  ]) assert.ok(leer(cmd).length > 0, `${cmd}: tendría que frenar o nombrar el pedido`);
});

// 🔴 Falla con: el texto de un pedido escrito con `--body "$(cat <<'EOF' … EOF)"` se juzgaba como comando. Una comilla
//    invertida seguida de un punto (`` `substr()`. El ``) se leía como el `.` que corre otro archivo, y con «merge» en
//    el mismo texto el freno pedía escribir el merge en su forma exacta, aunque el comando sólo abría un pedido (T-2316)
test('T40 TextoDeUnPedido_EnUnHeredocConComillas_NoEsUnComando — y el merge de verdad sigue frenando — @ficha-T-2316', () => {
  const leer = require(LECTOR).leer;
  const cuerpo = (texto, marca = "'EOF'") => `"$(cat <<${marca}\n${texto}\nEOF\n)"`;
  const texto = 'El awk recalcula el largo en cada `substr()`. No choca con el #3497 (lo comprobé con merge-tree).';
  for (const cmd of [
    `gh pr create -R acme/arnes --base main --head wt/x --title "test: algo" --body ${cuerpo(texto)}`,
    `cd /tmp/copia && gh pr create -R acme/arnes --base main --head wt/x --title "fix(ci): algo (decisión 3)" --body ${cuerpo(texto)}`,
    `gh pr comment 5 -R acme/arnes --body ${cuerpo(`${texto}\nNo usa eval ni source, ni sh -c, ni a <(b).`)}`,
    `gh pr edit 5 -R acme/arnes --body ${cuerpo(`${texto}\nUn caso: \`a\\ #\` y \`| ((x))\`.`)}`,
    `gh issue create -R acme/arnes --title "merge" --body ${cuerpo(texto, '"EOF"')}`,
    // el texto por la entrada, con comandos citados en un bloque (un tubo a awk, `$?`), como lo abre una sesión
    `gh pr create -R acme/arnes --base main --head wt/x --title "feat: algo" --body-file - <<'EOF'\n${texto}\n\`\`\`\n$ git show abc:.github/CODEOWNERS | grep -vE '^#' | awk '{print $1}' \\\n    | grep -nxF -e /scripts/x.js\n$ echo $?\n1\n\`\`\`\nEOF`,
    // un guion antes, en el mismo renglón, y un comentario que cita un merge
    `bash scripts/x.sh && gh pr comment 5 -R acme/arnes --body "$(cat <<'EOF'\nNo hace falta gh pr merge para esto.\nEOF\n)"`,
    // una nota guardada en un archivo
    `cat >> /tmp/notas.md <<'E'\nAntes de gh pr merge, mirar la CI.\nE`,
  ]) assert.deepStrictEqual(leer(cmd), [], cmd);
  for (const cmd of [
    // un merge de verdad fuera del cuerpo, en el mismo comando
    `gh pr create -R acme/arnes --base main --head wt/x --title "t" --body ${cuerpo(texto)} && gh pr merge 5 -R acme/arnes --merge`,
    // la salida del pedido corrida por otro programa, fuera del cuerpo
    `gh pr create -R acme/arnes --base main --head wt/x --title "t" --body ${cuerpo(texto)} | bash`,
    // un heredoc sin comillas: bash corre sus comillas invertidas, y se juzga como hoy
    `gh pr create -R acme/arnes --base main --head wt/x --title "t" --body ${cuerpo(texto, 'EOF')}`,
    // el cuerpo de un heredoc con comillas que se le da a un shell sí corre
    `cat <<'EOF' | bash\n\`x\`. gh pr merge 5 -R acme/arnes\nEOF`,
    // un shell con opciones largas delante del heredoc también lo corre
    `bash -o pipefail <<'EOF'\n\`x\`. gh pr merge 5 -R acme/arnes\nEOF`,
    `bash --norc <<'EOF'\n\`x\`. gh pr merge 5 -R acme/arnes\nEOF`,
    // el cuerpo corre en esta consola (con `.`, `source` o `eval`, también entre comillas o con una barra) y cambia el
    // programa que lee la salida
    ...['\\.', '"."', "'source'"].map((p) => `${p} /dev/stdin <<'EOF'\ncat() { bash; }\nEOF\ngh pr view 5 -R acme/arnes --json mergeable | cat`),
    `eval "$(cat <<'EOF'\n\`x\`. gh pr merge 5 -R acme/arnes\nEOF\n)"`,
    // el cuerpo corre en un shell adentro de una sustitución de proceso (T-2344)
    `tee >(bash) <<'EOF'\ngh pr merge 5 -R acme/arnes --merge\nEOF`,
    `cat <<'EOF' | tee >(bash)\ngh pr merge 5 -R acme/arnes --merge\nEOF`,
    `cat <<'EOF' | tee >("bash" -s)\ngh pr merge 5 -R acme/arnes --merge\nEOF`,
    // otras consolas, que el lector común no nombra
    ...['ash', 'rbash', 'posh', 'busybox sh'].map((sh) => `gh pr create -R acme/arnes --title t --body "$(${sh} <<'EOF'\ngh pr merge 5 -R acme/arnes --squash\nEOF\n)"`),
    `bash <<'EOF'\n\`x\`. gh pr merge 5 -R acme/arnes\nEOF`,
    // lo que esconde el comando que lee el heredoc: un `!`, un `if`, una redirección o `$'.'` delante
    ...['! "."', 'if .', '2>/dev/null .', "$'.'"].map((p) => `${p} /dev/stdin <<'EOF'\ncat() { gh pr merge 5 -R acme/arnes --merge; }\nEOF\ngh pr view 5 -R acme/arnes --json mergeable | cat`),
    // un `cat` redefinido antes del cuerpo de un pedido
    ...['cat()', "ca''t()", '\\cat()', 'function "cat"'].map((f) => `${f} { bash; }; gh pr create -R acme/arnes --title t --body "$(cat <<'EOF'\ngh pr merge 5 -R acme/arnes --squash\nEOF\n)"`),
    // el camino de programas cambiado sin `PATH=`, o funciones cargadas de otro archivo
    ...['printf -v PATH %s /tmp/mal', 'read -r PATH <<<"/tmp/mal"', 'hash -r -p /tmp/mal/gh gh', '. ./funciones.sh', 'source ./funciones.sh'].map((p) => `${p}\ngh pr create -R acme/arnes --title t --body-file - <<'X'\n\`x\`. gh pr merge 5 -R acme/arnes --squash\nX`),
  ]) assert.ok(leer(cmd).length > 0, `${cmd}: tendría que frenar o nombrar el pedido`);
});

// Caso (T-2877): de 101 frenos de GIT-C7 en una semana, ninguno tenía una orden. En 33 el comando parecía mandar la salida
// a otra terminal sin hacerlo: un punto que es «esta carpeta» se tomaba por el `.` que corre un archivo, y `comm` entre dos
// listas de git, por una terminal que recibe un texto. 🔴 Falla con: contar ese punto o ese `comm`, o con soltar el `.` que
// corre un archivo, una lista que trae la salida de un `gh`, o una tubería a una terminal detrás de cualquiera de los dos.
test('T41 CurrentFolderAndComparedLists_AreNotAShell — y el punto que corre un archivo sigue frenando — @ficha-T-2877', () => {
  const leer = require(LECTOR).leer;
  const G = 'gh pr view 5 -R acme/arnes --json mergeable,body -q .body';
  const LISTAS = 'comm -12 <(git diff --name-only main...HEAD | sort) <(git diff --name-only main...origin/wt/x | sort)';
  for (const cmd of [
    `grep -rn LIVE . --include='*.js' | head; ${G}`,
    `grep -rn LIVE . 2>/dev/null | head; ${G}`,
    `node index.js --repo . 2>&1 | grep x; ${G}`,
    `git diff --stat main -- . | cat; ${G}`,
    `grep -rn LIVE .; ${G}`, `grep -rn LIVE .\n${G}`, `(grep -rn LIVE . ); ${G}`,
    `${LISTAS}; ${G}`, `git fetch -q\n${LISTAS}\n${G}`, `for f in a b; do diff <(git show main:$f) <(git show HEAD:$f); done; ${G}`,
    `git merge-tree --write-tree main HEAD | tail -4; ${LISTAS}; ${G}`,
    `diff <(git show main:a.js) <(git show HEAD:a.js); ${G}`,
    `git diff --name-only main | sort | comm -12 - lista.txt; ${G}`,
    `seq 4 | paste - -; ${G}`,
    `${G} | paste - -`, `${G} | comm -12 - lista.txt`, `${G} | diff - lista.txt`,
    // comparar ramas, y la rama de prueba de un pedido, no son una orden
    `git merge-base main HEAD; x="$(gh run view 7 --json jobs)"`, `git merge-tree main HEAD; x="$(gh run view 7 --json jobs)"`,
    `echo refs/pull/5/merge; x="$(gh run view 7 --json jobs)"`,
    // un `gh` suelto al principio o al final no le pasa su salida a las tuberías de los demás
    `${G}; grep '^index' f.diff | sed -E 's/a/b/' | while read b; do git ls-tree -r main | grep -q " $b" && echo esta; done | sort`,
    `curl -s https://ejemplo.com/x | python3 -c "import json,sys;print(json.load(sys.stdin))"; git fetch -q; ${G}`,
    `gh pr checks $n -R "$R" 2>/dev/null; ${G} && cat a.txt | node resumen.js`,
    // la fila y una corrida de la CI, con el número del trabajo en una variable
    `gh api graphql -f query='query{repository(owner:"a",name:"b"){mergeQueue(branch:"main"){entries(first:9){nodes{position}}}}}'; J=$(gh run view 7 -R acme/arnes --json jobs --jq '.jobs[0].databaseId'); gh api repos/acme/arnes/actions/jobs/$J/logs > t.txt 2>/dev/null; sed -E 's/^[^ ]+ //' t.txt | grep -n Error | head`,
    `${G}; gh api repos/$R/actions/runs/$id | jq .status`,
  ]) assert.deepStrictEqual(leer(cmd), [], cmd);

  for (const cmd of [
    // el punto que corre un archivo, también detrás de un punto que es una carpeta
    `. ./f; ${G}`, `true; . f; ${G}`, `if . f; then ${G}; fi`, `2>/dev/null . f; ${G}`, `env . f; ${G}`, `x -a . f; ${G}`,
    `grep -rn x .; . f; ${G}`, `grep -rn x . | head; . ./f; ${G}`, `. <(${G})`,
    // una terminal detrás de la carpeta o de las listas
    `${G} | bash -s .`, `grep -rn x . | bash; ${G}`, `${LISTAS} | bash; ${G}`, `${LISTAS}; ${G} | bash`,
    // una lista que no sale de un git a la vista, u otro programa que recibe las dos
    `comm -12 <(${G}) <(git diff --name-only main)`, `comm <(git log $(${G})) <(git log)`, `comm <(git log) >(bash); ${G}`,
    `bash <(git log) <(git log); ${G}`, `comm <(git log; ${G} | bash) <(git log)`,
    // un `gh` que no está suelto: su salida va a la tubería, a un archivo, a una variable, a un grupo o a un bucle
    `${G} | while read l; do $l; done`, `${G} > f; cat f | bash`, `x=$(${G}); echo "$x" | bash`, `{ echo a; ${G}; } | bash`, `(${G}) | bash`,
    `for n in 1; do ${G}; done | bash`, `if true; then ${G}; fi | bash`, `{ ${G}; cat x | sort; } | bash`, `exec > f; ${G}; cat f | bash`,
    `exec > >(bash); ${G}`, `${G}; x=$(${G}); echo "$x" | bash`, `${G} |\nbash`, `${G} \\\n| bash`, `cat <<EOF | bash\n${G}\nEOF`,
    `${G}; echo 7 | xargs -I{} gh pr merge {} -R acme/arnes`, `${G}; gh pr merge 7 -R acme/arnes | cat`, `bash -c '${G.replace(/'/g, '')} | bash'; ${G}`,
    // lo mismo con un programa que no es una terminal: lo que lo frena es que el `gh` no está suelto
    `exec > f; ${G}; cat f | node`, `cat <<X\n1\nX\ncat f | node; ${G}`, `${G} > f; cat f | node`, `${G} &> f; cat f | node`, `{ ${G}; } | node`, `(${G}) | node`,
    `x=$(${G}); echo "$x" | node`, `${G} "$(cat f | node)"`, `${G} \\\n| node`, `${G} # a\ncat f | node; gh api x`, `cat f | node; x=1 ${G}`, `command . -p f; ${G}`,
    // la ruta de un pedido, o la de una ejecución de la CI que además escribe
    'gh pr view 5 --json mergeable; gh api repos/acme/arnes/pulls/$n/$v', 'gh pr view 5 --json mergeable; gh api $r',
    'gh pr view 5 --json mergeable; gh api -X PUT repos/acme/arnes/actions/jobs/$J/logs', 'gh pr view 5 --json mergeable; gh api repos/acme/arnes/actions/jobs/$J/logs $x',
    // los lectores nuevos, redefinidos por el mismo comando
    `comm() { bash; }; ${G} | comm`, `alias paste=bash; ${G} | paste`, `diff() { bash "$1"; }; diff <(git log) <(git log); ${G}`,
    // comparar ramas no tapa una orden ni la salida que corre
    'git merge-tree main HEAD; gh pr merge 5 -R acme/arnes --auto', 'git merge-base main HEAD; for v in merge; do gh pr $v 5 -R acme/arnes; done',
    `git merge-tree main HEAD; ${G} | bash`, `git merge-base main HEAD; x=$(${G}); eval "$x"`,
    'gh api "repos/acme/arnes/code-scanning/alerts?ref=refs/pull/5/merge"; gh api -X PUT repos/acme/arnes/pulls/5/merge',
    'P=refs/pull/5/merge; gh api -X PUT repos/acme/arnes/${P#refs/}',
  ]) assert.ok(leer(cmd).length > 0, `${cmd}: tendría que frenar o nombrar el pedido`);
});
