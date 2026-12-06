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
    "bash -c 'rm -rf .tycon/exemptions'", `rm -rf ${lab.repo}/.tycon/exemptions`, 'rm -rf "$PWD/.tycon/exemptions"',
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
  pasa(lab, `rm -rf ${lab.repo}`, lab.raiz);
  pasa(lab, 'rm -rf repo', lab.raiz);
  const suelta = path.join(lab.raiz, 'sin-git');
  fs.mkdirSync(path.join(suelta, '.tycon', 'exemptions'), { recursive: true });
  fs.writeFileSync(path.join(suelta, '.tycon', 'exemptions', 'abc.json'), '{}\n');
  pasa(lab, 'rm -rf .tycon/exemptions', suelta);
});

test('T8 CopiaConUnaFirmaSinCommitear_Frena — borrar la copia entera pierde la firma; commiteada, pasa', (t) => {
  const lab = laboratorio(t);
  const wt = path.join(lab.raiz, 'repo-wt');
  git(lab.repo, 'worktree', 'add', '-q', '-b', 'wt/x', wt);
  fs.writeFileSync(path.join(wt, '.tycon', 'exemptions', 'nueva.json'), '{"firma":"sin commitear"}\n');
  for (const cmd of [`rm -rf ${wt}`, `git worktree remove --force ${wt}`]) {
    const r = decidir(lab, cmd);
    assert.ok(r && r.block, `${cmd}: tiene que frenar`);
    assert.match(r.block, /CONSTANCIA SIN COMMITEAR/, r.block);
    assert.match(r.block, /\.tycon\/exemptions\/nueva\.json/, r.block);
  }
  git(wt, 'add', '-A');
  git(wt, 'commit', '-qm', 'la firma');
  pasa(lab, `rm -rf ${wt}`);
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
