#!/usr/bin/env node
'use strict';
/**
 * bash-write-signed-folders.test.js — la consola no borra ni mueve las firmas de las exenciones del repo (T-572).
 *
 * QUÉ CUIDA: `.tycon/exemptions/` y `.tycon/runtime-waivers/` guardan, un archivo por firma, lo que la persona firmó para
 * eximir una historia o un criterio. Escribirlas a mano ya frenaba; sacarlas con `rm`, `mv`, `git rm`, `git mv`, `find
 * -delete` o la papelera no lo frenaba nada. El freno nuevo (lib/bash-gate-signed-folders.js) frena eso, y
 * el de la constancia sin commitear cuida también estas firmas cuando se borra la copia entera.
 *
 * Correr: HOME=$(mktemp -d) node --test skills/tycon-pipeline/scripts/tests/bash-write-signed-folders.test.js < /dev/null
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

// la prueba nunca corre con la casa real
const CASA = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'firmas-casa-')));
process.env.HOME = CASA;
process.env.USERPROFILE = CASA;
process.on('exit', () => fs.rmSync(CASA, { recursive: true, force: true }));

const { sh } = require('../../../../scripts/tests/lib/shell-path.js');
const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));
const SID = 'sesion-t572';
const FECHA = '2026-01-01T10:00:00';

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'user.email=lab@example.invalid',
  '-c', 'user.name=lab', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA } });

/** Un repo con una firma de cada carpeta, commiteadas. */
function laboratorio(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'firmas-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const estado = path.join(raiz, 'estado');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const repo = path.join(raiz, 'repo');
  for (const c of ['exemptions', 'runtime-waivers']) {
    fs.mkdirSync(path.join(repo, '.tycon', c), { recursive: true });
    fs.writeFileSync(path.join(repo, '.tycon', c, 'abc.json'), '{"firma":"de la persona"}\n');
  }
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'inicio');
  return { raiz, estado, repo };
}

const decidir = (lab, command, cwd = lab.repo, herramienta = 'Bash') => {
  const antes = process.env.TYCON_NO_RUN_CHANGE;
  process.env.TYCON_NO_RUN_CHANGE = '1';
  try { return bash.handle({ tool_name: herramienta, session_id: SID, cwd, tool_input: { command } }, { stateDir: lab.estado }); } finally {
    if (antes === undefined) delete process.env.TYCON_NO_RUN_CHANGE; else process.env.TYCON_NO_RUN_CHANGE = antes;
  }
};

const frena = (lab, cmd, re, cwd) => {
  const r = decidir(lab, cmd, cwd);
  assert.ok(r && r.block, `${cmd}: tiene que frenar`);
  assert.match(r.block, re, `${cmd}: ${r.block}`);
};
const pasa = (lab, cmd, cwd) => {
  const r = decidir(lab, cmd, cwd);
  assert.ok(!(r && r.block), `${cmd}: tiene que pasar, frenó con ${r && r.block}`);
};

const EXENCION = /la constancia de una exención no se borra ni se mueve a mano/;
const EN_VIVO = /la constancia de una exención en vivo no se borra ni se mueve a mano/;

test('T1 BorrarOMoverLaCarpetaDeExenciones_Frena — rm, mv, git rm, git mv, find, papelera, sudo y bash -c', (t) => {
  const lab = laboratorio(t);
  for (const cmd of [
    'rm -rf .tycon/exemptions', 'rm -rf .tycon/exemptions/', 'rm -r ./.tycon/exemptions', 'sudo rm -rf .tycon/exemptions',
    'mv .tycon/exemptions /tmp/x', 'mv .tycon/exemptions .tycon/viejas', 'git rm -r .tycon/exemptions', 'git rm -r -q .tycon/exemptions/',
    'git mv .tycon/exemptions .tycon/x', "find .tycon/exemptions -name '*.json' -delete", 'trash .tycon/exemptions',
    "bash -c 'rm -rf .tycon/exemptions'", sh`rm -rf ${lab.repo}/.tycon/exemptions`, 'rm -rf "$PWD/.tycon/exemptions"',
  ]) frena(lab, cmd, EXENCION);
  assert.ok(fs.existsSync(path.join(lab.repo, '.tycon', 'exemptions', 'abc.json')), 'la firma sigue ahí');
});

test('T2 BorrarOMoverUnaFirma_Frena — el archivo, un comodín, el commit con --cached y la papelera', (t) => {
  const lab = laboratorio(t);
  for (const cmd of [
    'rm .tycon/exemptions/abc.json', 'rm .tycon/exemptions/*', 'rm -f .tycon/exemptions/*.json', 'rm -rf .tycon/ex*',
    'mv .tycon/exemptions/abc.json /tmp/', 'mv .tycon/exemptions/abc.json ~/.Trash/', 'mv -t /tmp .tycon/exemptions/abc.json',
    'git rm --cached .tycon/exemptions/abc.json', 'git -C . rm .tycon/exemptions/abc.json',
  ]) frena(lab, cmd, EXENCION);
});

test('T3 ExencionesEnVivo_Frena — la carpeta, una firma y las dos carpetas con llaves', (t) => {
  const lab = laboratorio(t);
  for (const cmd of ['rm -rf .tycon/runtime-waivers', 'mv .tycon/runtime-waivers /tmp/x', 'rm .tycon/runtime-waivers/abc.json']) frena(lab, cmd, EN_VIVO);
  frena(lab, 'echo hola && rm -rf .tycon/{exemptions,runtime-waivers}', /no se borra ni se mueve a mano/);
});

test('T4 LaCarpetaDeArriba_Frena — borrar o mover .tycon entera, también desde un cd', (t) => {
  const lab = laboratorio(t);
  for (const cmd of ['rm -rf .tycon', 'mv .tycon .tycon-vieja', 'find .tycon -type f -delete', 'cd .tycon && rm -rf exemptions',
    'cd .tycon/exemptions && rm abc.json']) frena(lab, cmd, /no se borra ni se mueve a mano/);
});

test('T5 RutaSinResolver_Frena — una variable sin valor que nombra la carpeta', (t) => {
  const lab = laboratorio(t);
  frena(lab, 'rm -rf "$R/.tycon/exemptions"', EXENCION);
  frena(lab, 'mv "$X/.tycon/runtime-waivers" /tmp/x', EN_VIVO);
});

test('T6 LeerCopiarOBorrarOtraCosa_Pasa — mirar las firmas, copiarlas afuera, deshacer con git y borrar lo de al lado', (t) => {
  const lab = laboratorio(t);
  for (const cmd of [
    'cat .tycon/exemptions/abc.json', 'ls .tycon/exemptions', 'grep -r exemptions .tycon', 'cp -r .tycon/exemptions /tmp/copia-firmas',
    'rm README.md', 'mv README.md LEEME.md', 'rm -rf node_modules', 'rm -rf /tmp/algo && ls .tycon/exemptions',
    'git checkout -- .tycon/exemptions', 'git restore .tycon/exemptions/abc.json', 'git checkout -b x && git status .tycon/exemptions',
    'echo "rm -rf .tycon/exemptions"',
    // el texto de un guion que se escribe a un archivo no corre en este comando (lo encontró la medición del mes)
    "cat > /tmp/sonda-t572.js <<'EOF'\nrequire('fs').unlinkSync('.tycon/exemptions.jsonl');\nEOF",
  ]) pasa(lab, cmd);
});

test('T7 ElRepoEnteroOFueraDeUnRepo_Pasa — las firmas commiteadas siguen en el historial; sin git no son de un repo', (t) => {
  const lab = laboratorio(t);
  pasa(lab, sh`rm -rf ${lab.repo}`, lab.raiz);
  pasa(lab, 'rm -rf repo', lab.raiz);
  const suelta = path.join(lab.raiz, 'sin-git');
  fs.mkdirSync(path.join(suelta, '.tycon', 'exemptions'), { recursive: true });
  fs.writeFileSync(path.join(suelta, '.tycon', 'exemptions', 'abc.json'), '{}\n');
  pasa(lab, 'rm -rf .tycon/exemptions', suelta);
  // una ruta que no está en el disco no tiene firma que sacar (la medición del mes: textos de pruebas mal leídos)
  const otra = path.join(lab.raiz, 'otro-repo');
  fs.mkdirSync(otra);
  git(otra, 'init', '-q', '-b', 'main');
  pasa(lab, 'rm -rf .tycon/exemptions', otra);
  pasa(lab, 'ls .tycon/exemptions/* | xargs rm', otra);
});

test('T8 CopiaConUnaFirmaSinCommitear_Frena — borrar la copia entera pierde la firma; commiteada, pasa', (t) => {
  const lab = laboratorio(t);
  const wt = path.join(lab.raiz, 'repo-wt');
  git(lab.repo, 'worktree', 'add', '-q', '-b', 'wt/x', wt);
  fs.writeFileSync(path.join(wt, '.tycon', 'exemptions', 'nueva.json'), '{"firma":"sin commitear"}\n');
  for (const cmd of [sh`rm -rf ${wt}`, sh`git worktree remove --force ${wt}`]) {
    const r = decidir(lab, cmd);
    assert.ok(r && r.block, `${cmd}: tiene que frenar`);
    assert.match(r.block, /CONSTANCIA SIN COMMITEAR/, r.block);
    assert.match(r.block, /\.tycon\/exemptions\/nueva\.json/, r.block);
  }
  git(wt, 'add', '-A');
  git(wt, 'commit', '-qm', 'la firma');
  pasa(lab, sh`rm -rf ${wt}`);
});

// Windows: los comandos de cmd y de PowerShell que el freno lee (`del`, `rd`, `rmdir /s`, `move`, `Remove-Item`,
// `Move-Item`, `ri`), con la barra invertida. Corren en todos los sistemas: la ruta se juzga con sus barras pasadas a `/`
test('T9 FormasDeWindows_Frenan — cmd y PowerShell con la barra invertida, por la consola y por la herramienta PowerShell', (t) => {
  const lab = laboratorio(t);
  for (const cmd of [
    'del .tycon\\exemptions\\abc.json', 'erase .tycon\\exemptions\\abc.json', 'rmdir /s /q .tycon\\exemptions', 'rd /s /q .tycon\\exemptions',
    'move .tycon\\exemptions\\abc.json C:\\Temp', 'Remove-Item -Recurse -Force .tycon\\exemptions', 'Remove-Item -Path .tycon\\exemptions\\abc.json',
    'ri -r .tycon\\exemptions', 'Move-Item .tycon\\exemptions C:\\Temp\\viejas', 'Remove-Item -Recurse .tycon\\runtime-waivers',
  ]) {
    const r = decidir(lab, cmd, lab.repo, 'PowerShell');
    assert.ok(r && r.block, `${cmd} (PowerShell): tiene que frenar`);
    assert.match(r.block, /no se borra ni se mueve a mano/, `${cmd}: ${r.block}`);
  }
  frena(lab, 'cmd /c "rmdir /s /q .tycon\\exemptions"', EXENCION);
  for (const cmd of ['Get-ChildItem .tycon\\exemptions', 'Copy-Item -Recurse .tycon\\exemptions C:\\Temp\\copia', 'Remove-Item README.md']) {
    const r = decidir(lab, cmd, lab.repo, 'PowerShell');
    assert.ok(!(r && r.block), `${cmd} (PowerShell): tiene que pasar, frenó con ${r && r.block}`);
  }
});

// la ruta absoluta del sistema (en Windows, con letra de disco y barra invertida) y, en Windows, la de Git Bash (`/c/…`)
test('T10 RutaAbsolutaDelSistema_Frena — con letra de disco en Windows y en la forma de Git Bash', (t) => {
  const lab = laboratorio(t);
  const nativa = path.join(lab.repo, '.tycon', 'exemptions');
  frena(lab, `rm -rf "${nativa}"`, EXENCION, lab.raiz);
  frena(lab, `mv "${path.join(nativa, 'abc.json')}" "${lab.raiz}"`, EXENCION, lab.raiz);
  const r = decidir(lab, `Remove-Item -Recurse -Force "${nativa}"`, lab.raiz, 'PowerShell');
  assert.ok(r && r.block, `Remove-Item con la ruta del sistema: tiene que frenar (${nativa})`);
  if (process.platform === 'win32') {
    const deGitBash = `/${nativa[0].toLowerCase()}${nativa.slice(2).replace(/\\/g, '/')}`;
    frena(lab, `rm -rf ${deGitBash}`, EXENCION, lab.raiz);
    frena(lab, `rm -rf "${nativa.toUpperCase()}"`, EXENCION, lab.raiz);
  }
});

// lo que encontró el pase adversarial: find -exec, xargs, comillas pegadas, el bucle sin `;` y el `*` del shell
test('T11 FormasDelPase_Frenan — find -exec, xargs, comillas pegadas al resto de la ruta y for (( )) do sin punto y coma', (t) => {
  const lab = laboratorio(t);
  for (const cmd of [
    'find .tycon/exemptions -exec rm {} \\;', 'find .tycon -type f -exec rm {} +', "find .tycon/exemptions -name '*.json' -exec mv {} /tmp \\;",
    'ls .tycon/exemptions/* | xargs rm', 'find .tycon/exemptions -type f | xargs rm -f',
    `rm -rf "${lab.repo}"/.tycon/exemptions`, 'rm -rf "$PWD"/.tycon/exemptions', 'rm -rf "$REPO"/.tycon/exemptions',
    'for ((i=0;i<2;i++)) do rm .tycon/exemptions/abc.json; done',
  ]) frena(lab, cmd, /no se borra ni se mueve a mano/, cmd.includes('"$REPO"') ? lab.raiz : lab.repo);
});

test('T12 ComodinSinPunto_NoNombraTycon — rm -rf * y mv * no tocan .tycon, como en el shell; find -exec que lee pasa', (t) => {
  const lab = laboratorio(t);
  const sub = path.join(lab.repo, 'sub');
  fs.mkdirSync(path.join(sub, '.tycon', 'exemptions'), { recursive: true });
  fs.writeFileSync(path.join(sub, '.tycon', 'exemptions', 'abc.json'), '{}\n');
  fs.writeFileSync(path.join(sub, 'a.txt'), 'x\n');
  for (const cmd of ['rm -rf *', 'rm -rf ./*', 'mv * /tmp/x', 'find .tycon/exemptions -exec cat {} \\;', 'ls .tycon/exemptions | xargs echo']) pasa(lab, cmd, sub);
  frena(lab, 'rm -rf .t*', EXENCION, sub);
});

// la segunda vuelta del pase: llaves de respaldo, git -C con variable, sustitución sin comillas, comentarios y lectores
test('T13 SegundaVueltaDelPase_Frenan — llaves de respaldo, git -C con variable y la raíz del repo sin comillas', (t) => {
  const lab = laboratorio(t);
  for (const cmd of [
    'mv .tycon/exemptions{,.bak}', 'mv .tycon/exemptions/abc.json{,.bak}', 'mv .tycon{,.bak}',
    'git -C "$REPO" rm .tycon/exemptions/abc.json', 'git -C "$REPO" mv .tycon/exemptions x',
    'rm -rf $(git rev-parse --show-toplevel)/.tycon/exemptions', 'rm -f $(git rev-parse --show-toplevel)/.tycon/exemptions/abc.json',
  ]) frena(lab, cmd, /no se borra ni se mueve a mano/);
});

test('T14 SegundaVueltaDelPase_Pasan — un comentario que nombra la carpeta y los programas de xargs o find -exec que sólo leen', (t) => {
  const lab = laboratorio(t);
  for (const cmd of [
    'rm -f README.md # mira .tycon/exemptions', 'ls .tycon/exemptions | xargs grep -l trash',
    "find .tycon/exemptions -name '*.json' -exec git log -1 {} \\;", 'ls .tycon/exemptions | xargs -n 1 cat',
  ]) pasa(lab, cmd);
  frena(lab, 'ls .tycon/exemptions/* | xargs -n 1 rm', EXENCION);
  frena(lab, "find .tycon/exemptions -name '*.json' -exec git rm {} \\;", EXENCION);
});

// la tercera vuelta del pase: el `&` al fondo, el ensayo de git, `..` en la ruta y `ls | xargs rm` desde la carpeta
test('T15 TerceraVueltaDelPase — & al fondo, git rm -n, una ruta con .. y ls | xargs rm después de un cd', (t) => {
  const lab = laboratorio(t);
  frena(lab, 'cd .tycon/exemptions && ls | xargs rm', EXENCION);
  for (const cmd of ['rm -rf build & cat .tycon/exemptions/abc.json', 'git rm -n .tycon/exemptions/abc.json',
    'git rm --dry-run -r .tycon/exemptions']) pasa(lab, cmd);
  const suelta = path.join(lab.raiz, 'plana');
  fs.mkdirSync(path.join(suelta, '.tycon', 'exemptions'), { recursive: true });
  fs.writeFileSync(path.join(suelta, '.tycon', 'exemptions', 'a.json'), '{}\n');
  pasa(lab, sh`rm -rf ${lab.repo}/../plana/.tycon/exemptions`, lab.raiz);
});

// CodeQL (js/incomplete-sanitization): el nombre de cada carpeta entra a las expresiones escapado entero, barra invertida
// incluida, no sólo el guion
test('T16 EscapeCompleto — el escape de los nombres cubre la barra invertida y los demás caracteres especiales', () => {
  const { escRe, NOMBRA } = require(path.join(__dirname, '..', 'lib', 'bash-gate-signed-folders.js'));
  for (const s of ['a\\b', 'runtime-waivers', 'x.y*z', '(p|q)', '[r]^$']) {
    assert.ok(new RegExp(`^${escRe(s)}$`).test(s), `escRe(${s}) no se lee literal`);
  }
  assert.ok(!new RegExp(`^${escRe('a.b')}$`).test('axb'), 'el punto escapado no vale por cualquier carácter');
  assert.ok(NOMBRA.test('.tycon/runtime-waivers/a.json'));
  assert.ok(NOMBRA.test('.tycon\\work-mode-choices\\x.json'));
  assert.ok(!NOMBRA.test('.tycon/runtimeXwaivers/a.json'));
});

/** Un guion con `n` funciones que se pasan la ruta en ronda (cada parámetro sale de otro) y escribe un archivo con cada una. */
function guionEnRonda(n) {
  const l = ["const fs = require('fs');", "const path = require('path');", 'const root = process.cwd();'];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const k = (i + 7) % n;
    l.push(`function paso${i}(ruta${i}, resto${i}) {`, `  if (resto${i}) paso${j}(ruta${i}, resto${i});`, `  else paso${k}(path.join(ruta${i}, 'd${i}'), ruta${i});`, `  fs.writeFileSync(ruta${i}, 'x');`, '}');
  }
  l.push("paso0(path.join(root, 'scripts'), 'a');");
  return `${l.join('\n')}\n`;
}

// 🔴 Falla con: buscar un nombre en el texto entero cada vez que se lo pregunta. Un guion de 500 KB con 160 nombres que se
// refieren entre sí se recorría 1.605 veces por cada búsqueda, el freno tardaba 20 s por comando y con la máquina cargada
// vencía (T-1695). Cuenta recorridos, no tiempo: da lo mismo en cualquier máquina
test('T17 GuionLargoConNombresEnRonda_CadaNombreSeBuscaUnaVez @fix-T-1695', () => {
  const { rutasArmadasDelGuion } = require(path.join(__dirname, '..', 'lib', 'bash-gate-signed-folders.js'));
  const medir = (n) => {
    const texto = guionEnRonda(n);
    const original = String.prototype.matchAll;
    let recorridos = 0;
    // eslint-disable-next-line no-extend-native
    String.prototype.matchAll = function contado(...a) { if (String(this).length === texto.length) recorridos++; return original.apply(this, a); };
    try {
      const rutas = rutasArmadasDelGuion({ texto, argv: ['x.md'], interprete: 'node', archivo: path.join(CASA, 'g.js') }, CASA, 'node g.js x.md', false);
      return { recorridos, rutas };
    } finally {
      // eslint-disable-next-line no-extend-native
      String.prototype.matchAll = original;
    }
  };
  const uno = medir(12);
  const doble = medir(24);
  assert.ok(uno.rutas.includes(path.join(CASA, 'scripts')), `la ruta armada se sigue viendo: ${uno.rutas.slice(0, 5).join(', ')}`);
  // 3 búsquedas por nombre (dos nombres por función), una por función y las fijas del guion
  for (const [n, m] of [[12, uno], [24, doble]]) assert.ok(m.recorridos <= n * 2 * 4 + 60, `con ${n} funciones el texto se recorrió ${m.recorridos} veces`);
  assert.ok(doble.recorridos <= uno.recorridos * 2.5, `con el doble de nombres, el doble de recorridos: ${uno.recorridos} y ${doble.recorridos}`);
});
