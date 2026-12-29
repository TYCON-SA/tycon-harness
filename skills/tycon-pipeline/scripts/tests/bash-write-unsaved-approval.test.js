#!/usr/bin/env node
'use strict';
/**
 * bash-write-unsaved-approval.test.js — la puerta de la consola no deja sacar una carpeta con una constancia de control
 * sin commitear.
 *
 * QUÉ CUIDA: una constancia firmada por el dueño (`.github/control-changes/`) vive sólo en la carpeta donde se firmó hasta
 * que se commitea. `git worktree remove` se niega por ella y sugiere `--force`; con eso, o con `rm -rf`, la firma se
 * pierde y hay que pedir otro click. La puerta frena y dice que se commitee antes; commiteada, el mismo comando pasa.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-write-unsaved-approval.test.js < /dev/null
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));
const SID = 'sesion-96';

function laboratorio() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'constancia-suelta-')));
  const estado = path.join(raiz, 'estado');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo);
  const FECHA = '2026-01-01T10:00:00';
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', ...a],
    { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA } });
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), '1\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'inicio');
  const wt = path.join(raiz, 'repo-wt');
  git(repo, 'worktree', 'add', '-q', '-b', 'wt/x', wt);
  fs.mkdirSync(path.join(wt, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.github', 'control-changes', 'abc.json'), '{"firma":"del dueño"}\n');
  return { raiz, estado, repo, wt, git };
}

const decidir = (lab, command) => {
  const antes = process.env.TYCON_NO_RUN_CHANGE;
  process.env.TYCON_NO_RUN_CHANGE = '1';
  try { return bash.handle({ tool_name: 'Bash', session_id: SID, cwd: lab.repo, tool_input: { command } }, { stateDir: lab.estado }); } finally {
    if (antes === undefined) delete process.env.TYCON_NO_RUN_CHANGE; else process.env.TYCON_NO_RUN_CHANGE = antes;
  }
};

test('T1 SacarWorktree_ConConstanciaSinCommitear_Frena — remove, remove --force y rm -rf de la carpeta', () => {
  const lab = laboratorio();
  for (const cmd of [`git worktree remove ${lab.wt}`, `git worktree remove --force ${lab.wt}`, `rm -rf ${lab.wt}`]) {
    const r = decidir(lab, cmd);
    assert.ok(r && r.block, `${cmd}: tiene que frenar`);
    assert.match(r.block, /CONSTANCIA SIN COMMITEAR/, r.block);
    assert.match(r.block, /\.github\/control-changes\/abc\.json/, r.block);
    assert.match(r.block, /Commiteala y empujala/, r.block);
  }
  assert.ok(fs.existsSync(path.join(lab.wt, '.github', 'control-changes', 'abc.json')), 'la constancia sigue ahí');
});

test('T2 SacarWorktree_ConLaConstanciaCommiteada_Pasa — y sin constancia tampoco frena', () => {
  const lab = laboratorio();
  lab.git(lab.wt, 'add', '-A');
  lab.git(lab.wt, 'commit', '-qm', 'la constancia');
  assert.ok(!(decidir(lab, `git worktree remove ${lab.wt}`) || {}).block, 'commiteada: pasa');
  // un worktree sin constancias sale como siempre
  const otro = laboratorio();
  fs.rmSync(path.join(otro.wt, '.github'), { recursive: true });
  assert.ok(!(decidir(otro, `git worktree remove --force ${otro.wt}`) || {}).block, 'sin constancia: pasa');
});

// La copia que se saca la arma quien escribe el comando: el freno la lee sin correr nada de su configuración ni de sus
// atributos, y decide igual que antes.
test('T3 SacarWorktree_LaLecturaDeLaCopiaNoCorreNadaSuyo — commiteada pasa, cambiada frena, y ningún testigo aparece', () => {
  const lab = laboratorio();
  const testigos = path.join(lab.raiz, 'testigos');
  fs.mkdirSync(testigos);
  const barra = (p) => p.split(path.sep).join('/');
  fs.writeFileSync(path.join(lab.wt, '.gitattributes'), '.github/control-changes/* filter=testigo\n');
  lab.git(lab.wt, 'add', '-A');
  lab.git(lab.wt, 'commit', '-qm', 'la constancia');
  lab.git(lab.repo, 'config', 'filter.testigo.clean', `touch '${barra(path.join(testigos, 'filtro'))}'; cat`);
  if (process.platform !== 'win32') {
    const monitor = path.join(lab.raiz, 'monitor.sh');
    fs.writeFileSync(monitor, `#!/bin/sh\ntouch '${path.join(testigos, 'monitor')}'\nexit 1\n`, { mode: 0o755 });
    lab.git(lab.repo, 'config', 'core.fsmonitor', monitor);
  }
  // el mismo contenido con otra fecha: git tiene que leerlo para saber si cambió
  const constancia = path.join(lab.wt, '.github', 'control-changes', 'abc.json');
  const despues = new Date(Date.parse('2026-01-02T10:00:00Z'));
  fs.utimesSync(constancia, despues, despues);
  assert.ok(!(decidir(lab, `git worktree remove ${lab.wt}`) || {}).block, 'igual a la commiteada: pasa');
  // cambiada, del mismo largo: frena
  fs.writeFileSync(constancia, '{"firma":"del duefo"}\n');
  const r = decidir(lab, `rm -rf ${lab.wt}`);
  assert.ok(r && r.block && /CONSTANCIA SIN COMMITEAR/.test(r.block), `cambiada: frena (${r && r.block})`);
  assert.deepStrictEqual(fs.readdirSync(testigos), [], 'leer la copia no corrió nada de su configuración');
});

test('T4 SacarWorktree_ConstanciaBorradaPasa_SoloFinDeLineaPasa — la que sigue en el commit no se pierde', () => {
  const lab = laboratorio();
  lab.git(lab.wt, 'add', '-A');
  lab.git(lab.wt, 'commit', '-qm', 'la constancia');
  const constancia = path.join(lab.wt, '.github', 'control-changes', 'abc.json');
  // la misma con \r\n: sin core.autocrlf es otra; con core.autocrlf es la commiteada. Git para Windows trae
  // core.autocrlf=true en la configuración de la máquina: el repo de la prueba la apaga para medir el caso sin conversión
  lab.git(lab.repo, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(constancia, '{"firma":"del dueño"}\r\n');
  assert.ok((decidir(lab, `git worktree remove ${lab.wt}`) || {}).block, 'otro fin de línea sin conversión: frena');
  lab.git(lab.repo, 'config', 'core.autocrlf', 'true');
  assert.ok(!(decidir(lab, `git worktree remove ${lab.wt}`) || {}).block, 'sólo cambia el fin de línea: pasa');
  // borrada de la copia y todavía en el commit: sacar la carpeta no pierde la firma. Otra, nueva, al lado: frena
  fs.rmSync(constancia);
  assert.ok(!(decidir(lab, `rm -rf ${lab.wt}`) || {}).block, 'borrada, y sigue en el commit: pasa');
  fs.writeFileSync(path.join(lab.wt, '.github', 'control-changes', 'nueva.json'), '{}\n');
  const r = decidir(lab, `rm -rf ${lab.wt}`);
  assert.ok(r && r.block && /nueva\.json/.test(r.block) && !/abc\.json/.test(r.block), `una nueva al lado de la borrada: frena sólo por la nueva (${r && r.block})`);
});

test('T5 SacarWorktree_LoDelIndiceFrena_LoIgnoradoNo — como lo decía git status', () => {
  // agregada al índice y borrada del disco: frena
  const lab = laboratorio();
  lab.git(lab.wt, 'add', '-A');
  fs.rmSync(path.join(lab.wt, '.github'), { recursive: true });
  const r1 = decidir(lab, `git worktree remove ${lab.wt}`);
  assert.ok(r1 && r1.block && /abc\.json/.test(r1.block), `en el índice y no en el disco: frena (${r1 && r1.block})`);
  // firmada otra vez en el índice, con el disco vuelto a la commiteada: frena
  const otra = laboratorio();
  otra.git(otra.wt, 'add', '-A');
  otra.git(otra.wt, 'commit', '-qm', 'la constancia');
  const constancia = path.join(otra.wt, '.github', 'control-changes', 'abc.json');
  fs.writeFileSync(constancia, '{"firma":"otra vez"}\n');
  otra.git(otra.wt, 'add', '-A');
  fs.writeFileSync(constancia, '{"firma":"del dueño"}\n');
  const r2 = decidir(otra, `rm -rf ${otra.wt}`);
  assert.ok(r2 && r2.block && /abc\.json/.test(r2.block), `otra versión en el índice: frena (${r2 && r2.block})`);
  // sacada sólo del índice: el disco y el último commit la tienen, sacar la carpeta no la pierde
  otra.git(otra.wt, 'rm', '-q', '-f', '--cached', '.github/control-changes/abc.json');
  assert.ok(!(decidir(otra, `rm -rf ${otra.wt}`) || {}).block, 'sacada del índice, y sigue en el commit: pasa');
  // una que git ignora no se commitea: no frena
  const ign = laboratorio();
  fs.rmSync(path.join(ign.wt, '.github'), { recursive: true });
  fs.writeFileSync(path.join(ign.wt, '.gitignore'), '/.tycon/\n');
  ign.git(ign.wt, 'add', '-A');
  ign.git(ign.wt, 'commit', '-qm', 'ignora .tycon');
  fs.mkdirSync(path.join(ign.wt, '.tycon', 'exemptions'), { recursive: true });
  fs.writeFileSync(path.join(ign.wt, '.tycon', 'exemptions', 'x.json'), '{}\n');
  assert.ok(!(decidir(ign, `git worktree remove ${ign.wt}`) || {}).block, 'ignorada: pasa');
});

// 🔴 Falla con: contar como un cambio sin guardar la constancia que falta en el disco y sigue en el último commit: un clon
//    bajado sin sus archivos no se podía pasar a otro commit ni borrar.
test('T7 ClonSinArchivos_SeUsaYSeBorra — la constancia que falta en el disco no pasa a ningún lado; una nueva, sí', () => {
  const lab = laboratorio();
  lab.git(lab.wt, 'add', '-A');
  lab.git(lab.wt, 'commit', '-qm', 'la constancia');
  fs.writeFileSync(path.join(lab.wt, 'a.txt'), '2\n');
  lab.git(lab.wt, 'commit', '-qam', 'otro cambio');
  const clon = path.join(lab.raiz, 'clon');
  lab.git(lab.raiz, 'clone', '-q', '--shared', '--no-checkout', '--branch', 'wt/x', lab.repo, clon);
  assert.deepStrictEqual(fs.readdirSync(clon), ['.git'], 'el clon no tiene archivos');
  for (const cmd of [`git -C ${clon} checkout -q --detach HEAD~1`, `git -C ${clon} switch -q --detach HEAD~1`, `rm -rf ${clon}`]) {
    assert.ok(!(decidir(lab, cmd) || {}).block, `${cmd}: pasa`);
  }
  // una constancia nueva en ese clon es una firma que sólo está ahí
  fs.mkdirSync(path.join(clon, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(clon, '.github', 'control-changes', 'nueva.json'), '{}\n');
  for (const cmd of [`git -C ${clon} checkout -q --detach HEAD~1`, `rm -rf ${clon}`]) {
    const r = decidir(lab, cmd);
    assert.ok(r && r.block && /nueva\.json/.test(r.block) && !/abc\.json/.test(r.block), `${cmd}: frena por la nueva (${r && r.block})`);
  }
});

test('T6 SacarCarpeta_SoloLaRaizDeUnRepoTieneConstancias — repo sin commits y enlace frenan; .git falso o subcarpeta no', () => {
  // un repo sin commits: lo que hay no está commiteado
  const lab = laboratorio();
  const nuevo = path.join(lab.raiz, 'nuevo');
  fs.mkdirSync(path.join(nuevo, '.github', 'control-changes'), { recursive: true });
  lab.git(lab.raiz, 'init', '-q', '-b', 'main', nuevo);
  fs.writeFileSync(path.join(nuevo, '.github', 'control-changes', 'n.json'), '{}\n');
  const r1 = decidir(lab, `rm -rf ${nuevo}`);
  assert.ok(r1 && r1.block && /n\.json/.test(r1.block), `repo sin commits: frena (${r1 && r1.block})`);
  // un enlace donde va una constancia no se puede comparar: frena
  if (process.platform !== 'win32') {
    const conEnlace = laboratorio();
    conEnlace.git(conEnlace.wt, 'add', '-A');
    conEnlace.git(conEnlace.wt, 'commit', '-qm', 'la constancia');
    fs.symlinkSync(path.join(conEnlace.raiz, 'afuera.json'), path.join(conEnlace.wt, '.github', 'control-changes', 'enlace.json'));
    const r2 = decidir(conEnlace, `rm -rf ${conEnlace.wt}`);
    assert.ok(r2 && r2.block && /enlace\.json/.test(r2.block), `enlace: frena (${r2 && r2.block})`);
  }
  // un .git que git no reconoce, o una subcarpeta de otro repo: no es la raíz de un repo, no tiene
  const falso = path.join(lab.raiz, 'falso');
  fs.mkdirSync(path.join(falso, '.git'), { recursive: true });
  fs.mkdirSync(path.join(falso, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(falso, '.github', 'control-changes', 'f.json'), '{}\n');
  assert.ok(!(decidir(lab, `rm -rf ${falso}`) || {}).block, '.git falso: pasa');
  const sub = path.join(lab.repo, 'sub');
  fs.mkdirSync(path.join(sub, '.git'), { recursive: true });
  fs.mkdirSync(path.join(sub, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(sub, '.github', 'control-changes', 's.json'), '{}\n');
  assert.ok(!(decidir(lab, `rm -rf ${sub}`) || {}).block, 'subcarpeta de otro repo: pasa');
  // un repo propio cuya copia de trabajo dice estar en otra carpeta: no se sabe qué tiene, frena
  const otraRaiz = path.join(lab.raiz, 'otra-raiz');
  fs.mkdirSync(otraRaiz);
  const mudado = path.join(lab.raiz, 'mudado');
  fs.mkdirSync(path.join(mudado, '.github', 'control-changes'), { recursive: true });
  lab.git(lab.raiz, 'init', '-q', '-b', 'main', mudado);
  lab.git(mudado, 'config', 'core.worktree', otraRaiz);
  fs.writeFileSync(path.join(mudado, '.github', 'control-changes', 'm.json'), '{}\n');
  const r3 = decidir(lab, `rm -rf ${mudado}`);
  assert.ok(r3 && r3.block && /m\.json/.test(r3.block), `copia de trabajo en otra carpeta: frena (${r3 && r3.block})`);
});
