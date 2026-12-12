'use strict';
// stable-data: los `rm` y `chmod` de este archivo son textos que lee el lector; la prueba no corre ninguno.
/**
 * destructive-fs.test.js — el freno de los borrados (FS-C1 a FS-C5 de scripts/hooks/safety-guard-pre.sh) lee el comando
 * con el lector común (scripts/lib/destructive-fs.js sobre scripts/lib/shell-parse.js), no con expresiones sobre el
 * texto entero (U1c, plan de unificación del 12/12).
 *
 * Lo que decide no cambia. Cada caso dice qué decidía el freno de antes (sus expresiones, copiadas abajo tal cual) y qué
 * decide el nuevo; donde difieren, el caso dice por qué: el de antes leía como comando un texto, o no veía lo que corre.
 * Y el freno de verdad, con una casa de juguete: que frene con su regla, que deje pasar, y que frene si el lector falta.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const FS = require(path.join(ROOT, 'scripts', 'lib', 'destructive-fs.js'));
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'safety-guard-pre.sh');
const HOME = '/Users/u';

// El freno de antes: las cinco expresiones de safety-guard-pre.sh sobre el comando entero ([[:space:]] de bash).
const S = '[ \\t\\n\\r\\f\\v]';
const ANTES = [
  ['FS-C1', new RegExp(`(^|${S})sudo${S}+rm${S}`)],
  ['FS-C2', new RegExp(`(^|${S})rm${S}+(-[rRfF]+${S}+|-[-rfRF]*${S}+)*/(${S}|$|\\*)`)],
  ['FS-C3', new RegExp(`(^|${S})rm${S}+(-[rRfF]+${S}+)*(~|\\$HOME)/?(${S}|$)`)],
  ['FS-C4', new RegExp(`(^|${S})rm${S}+(-[rRfF]+${S}+)*(\\.|\\./|\\.\\.|\\.\\./)(${S}|$)`)],
  ['FS-C5', new RegExp(`chmod${S}+(-R${S}+)?777(${S}+/|${S}+~|${S}+\\$HOME)?(${S}|$)`)],
];
const antes = (c) => { for (const [r, re] of ANTES) if (re.test(c)) return r; return null; };
const ahora = (c) => { const h = FS.leer(c, { cwd: '/repo', home: HOME }); return h.length ? h[0].regla : null; };

test('lo que el freno de antes frenaba bien, el nuevo lo frena con la misma regla', () => {
  for (const [cmd, regla] of [
    ['rm -rf /', 'FS-C2'], ['rm -rf /*', 'FS-C2'], ['rm -fr /', 'FS-C2'], ['rm -r -f /', 'FS-C2'], ['rm /', 'FS-C2'],
    ['rm -- /', 'FS-C2'], ['rm -rf / tmp/x', 'FS-C2'],
    ['sudo rm x', 'FS-C1'], ['sudo rm -rf /', 'FS-C1'], ['find . -exec sudo rm {} \\;', 'FS-C1'],
    ['rm -rf ~', 'FS-C3'], ['rm -rf ~/', 'FS-C3'], ['rm -rf $HOME', 'FS-C3'], ['rm -rf $HOME/', 'FS-C3'],
    ['rm -rf .', 'FS-C4'], ['rm -rf ./', 'FS-C4'], ['rm -rf ..', 'FS-C4'], ['rm -rf ../', 'FS-C4'],
    ['cd sub && rm -rf .', 'FS-C4'], ['echo a\nrm -rf ~', 'FS-C3'], ['cat <<EOF | bash\nrm -rf /\nEOF', 'FS-C2'],
    ['chmod 777 x', 'FS-C5'], ['chmod -R 777 x', 'FS-C5'], ['chmod -R 777 /', 'FS-C5'], ['chmod 777 ~', 'FS-C5'],
  ]) {
    assert.equal(antes(cmd), regla, `el de antes: ${JSON.stringify(cmd)}`);
    assert.equal(ahora(cmd), regla, `el nuevo: ${JSON.stringify(cmd)}`);
  }
});

test('lo que el freno de antes dejaba pasar bien, el nuevo también', () => {
  for (const cmd of [
    'rm -rf /tmp/foo-build', 'rm -f ~/.cache/foo', 'rm -rf $HOME/.cache/x', 'rm -rf node_modules', 'rm -rf ./bin',
    'rm -rf ../otro', 'rm -rf .git/x', 'rm -rf $X', 'rm -rf "$DIR"/', 'find . -name x -exec rm -rf {} \\;',
    'ls | xargs rm -f', 'git rm -r --cached .', 'git rm -r -q .', 'chmod 755 x', 'chmod u+x x', 'chmod -R 700 ~/.ssh',
    'chmod 7777 x', 'npm run rm', 'form -rf /', 'ls',
  ]) {
    assert.equal(antes(cmd), null, `el de antes: ${JSON.stringify(cmd)}`);
    assert.equal(ahora(cmd), null, `el nuevo: ${JSON.stringify(cmd)}`);
  }
});

test('el texto que no corre ya no frena (falla vieja: el de antes leía el texto como comando)', () => {
  for (const cmd of [
    'echo "nunca uses rm -rf . en un guion"',
    "git commit -m \"$(cat <<'EOF'\nfix: el guion ya no hace rm -rf ~\nEOF\n)\"",
    'cat > notas.md <<EOF\nrm -rf /\nEOF',
    'echo sudo rm x',
    'grep -n "chmod 777 " guia.md',
    '# rm -rf ~',
  ]) {
    assert.notEqual(antes(cmd), null, `el de antes lo frenaba: ${JSON.stringify(cmd)}`);
    assert.equal(ahora(cmd), null, `el nuevo lo deja pasar: ${JSON.stringify(cmd)}`);
  }
});

test('git rm no es rm (falla vieja: el de antes leía la palabra rm de git como el programa)', () => {
  // Del lado de PowerShell ya era así (el caso del banco ps2-pass-git-rm-recursivo-del-indice): `git rm` saca archivos
  // del índice y de la copia, y lo de HEAD sigue en el repo; git no deja hacerlo sobre cambios sin guardar sin `-f`.
  assert.equal(antes('git rm -r .'), 'FS-C4');
  assert.equal(ahora('git rm -r .'), null);
});

test('lo que corre y el de antes no veía, el nuevo lo frena', () => {
  for (const [cmd, regla] of [
    ['bash -c "rm -rf ~"', 'FS-C3'], ["sh -c 'rm -rf /'", 'FS-C2'], ['eval "rm -rf ."', 'FS-C4'],
    ['(rm -rf .)', 'FS-C4'], ['{ rm -rf ..; }', 'FS-C4'], ['x=$(rm -rf ~)', 'FS-C3'],
    ['rm -rf "$HOME"', 'FS-C3'], ['rm -rf ${HOME}', 'FS-C3'], ['rm -rf "/"', 'FS-C2'], ['rm -rf /Users/u', 'FS-C3'],
    ['rm -v -rf /', 'FS-C2'], ['rm -rf node_modules /', 'FS-C2'], ['rm -- .', 'FS-C4'],
    ['R=rm; $R -rf ..', 'FS-C4'], ["$'\\x72m' -rf /", 'FS-C2'], ['/bin/rm -rf ~', 'FS-C3'], ['\\rm -rf .', 'FS-C4'],
    ['sudo -E rm x', 'FS-C1'], ['sudo -u root rm x', 'FS-C1'], ['ls | sudo xargs rm', 'FS-C1'],
    ['chmod -v 777 x', 'FS-C5'], ['chmod -f -R 777 x', 'FS-C5'],
  ]) {
    assert.equal(antes(cmd), null, `el de antes no lo veía: ${JSON.stringify(cmd)}`);
    assert.equal(ahora(cmd), regla, `el nuevo: ${JSON.stringify(cmd)}`);
  }
});

test('un lanzador que el lector no sigue: el rm que lanza se mira igual que antes (repetición de U1c)', () => {
  // El de antes los veía porque buscaba la palabra rm en cualquier lugar; el lector común no sigue a estos lanzadores.
  for (const [cmd, regla] of [
    ['kubectl exec p -- rm -rf /', 'FS-C2'], ['oc exec p -- rm -rf ~', 'FS-C3'], ['kubectl exec -it p -- sudo rm x', 'FS-C1'],
    ['script -q /dev/null rm -rf .', 'FS-C4'], ['toybox rm -rf /', 'FS-C2'], ['git submodule foreach rm -rf .', 'FS-C4'],
    ['git -C x submodule foreach rm -rf .', 'FS-C4'], ['nsenter -t 1 -m rm -rf /', 'FS-C2'], ['strace -f rm -rf .', 'FS-C4'],
    ['tmux new -d rm -rf .', 'FS-C4'], ['gdb --args rm -rf /', 'FS-C2'], ['make rm -rf .', 'FS-C4'],
  ]) {
    assert.equal(antes(cmd), regla, `el de antes: ${JSON.stringify(cmd)}`);
    assert.equal(ahora(cmd), regla, `el nuevo: ${JSON.stringify(cmd)}`);
  }
  // …y los que sólo nombran sus palabras no corren el rm (falla vieja: el de antes los frenaba)
  for (const cmd of ['echo rm -rf .', 'grep rm -r .', 'git grep rm -rf .']) {
    assert.notEqual(antes(cmd), null, `el de antes lo frenaba: ${JSON.stringify(cmd)}`);
    assert.equal(ahora(cmd), null, `el nuevo lo deja pasar: ${JSON.stringify(cmd)}`);
  }
});

test('lo que el lector no entiende entero lo decide el freno de antes (revisión de Fable de U1c)', () => {
  // Un texto que corre y que el lector no sigue (un -c con una variable que no se sabe, un heredoc o una tubería a un
  // programa que no es un shell conocido, el código de un intérprete, un lanzador desconocido): el de antes lo frenaba
  // por la palabra suelta, y el nuevo no puede dejarlo pasar.
  for (const [cmd, regla] of [
    ['sh -c "chmod -R 777 $D"', 'FS-C5'], ['ssh host "cd $D && sudo rm -rf x"', 'FS-C1'],
    ['bash -c "if [ -d $D ]; then rm -rf . ; fi"', 'FS-C4'], ['git bisect run rm -rf /', 'FS-C2'],
    ['git bisect run sudo rm x', 'FS-C1'], ['kubectl exec p -- sh -c "chmod 777 /x"', 'FS-C5'],
    ['bash -O extglob -c "chmod 777 y"', 'FS-C5'], ['$SHELL -c "chmod 777 y"', 'FS-C5'],
    ["python3 -c \"import os; os.system('chmod 777 x')\"", 'FS-C5'], ['ssh h sudo bash <<EOF\nchmod -R 777 /\nEOF', 'FS-C5'],
    ['at now <<EOF\nsudo rm -rf x\nEOF', 'FS-C1'], ['echo rm -rf / | at now', 'FS-C2'], ['echo rm -rf . | tr a a | bash', 'FS-C4'],
    ['bash <(echo rm -rf . )', 'FS-C4'], ['gchmod 777 x', 'FS-C5'],
  ]) {
    assert.equal(antes(cmd), regla, `el de antes: ${JSON.stringify(cmd)}`);
    assert.equal(ahora(cmd), regla, `el nuevo: ${JSON.stringify(cmd)}`);
  }
});

test('un programa que puede correr texto por una opción o una variable no es de fiar (revisión de Fable de U1c)', () => {
  // la opción o la variable lleva un comando que corre: las expresiones de ANTES lo frenan por la palabra suelta, y el nuevo igual
  for (const cmd of [
    'man -P "x; rm -rf . " ls', 'git -c core.fsmonitor="x; rm -rf / " status', 'PAGER="x; rm -rf . " git log',
    'rg --pre "x; chmod 777 y" z', 'git grep -O"x; rm -rf . " z', 'sort --compress-program="x; rm -rf . " f',
    'GIT_EDITOR="x; rm -rf ~ " git commit', 'git -c alias.x="!x; rm -rf / " x', 'git -C r -c core.pager="x; rm -rf . " log',
  ]) {
    assert.notEqual(antes(cmd), null, `el de antes lo frenaba: ${JSON.stringify(cmd)}`);
    assert.equal(ahora(cmd), antes(cmd), `el nuevo igual: ${JSON.stringify(cmd)}`);
  }
});

test('una asignación delante no cambia el $HOME que ya expandió el shell', () => {
  // bash expande `$HOME` antes de asignar: `HOME=/tmp/x rm -rf $HOME` borra la carpeta real
  assert.equal(ahora('HOME=/tmp/x rm -rf $HOME'), 'FS-C3');
  assert.equal(ahora('HOME=/tmp/x rm -rf ~'), 'FS-C3');
});

test('un sudo detrás de una palabra con variable sigue siendo sudo rm', () => {
  for (const cmd of ['timeout $T sudo rm x', 'nice -n $N sudo rm x']) {
    assert.equal(antes(cmd), 'FS-C1', cmd);
    assert.equal(ahora(cmd), 'FS-C1', cmd);
  }
});

test('copiar el programa rm no es borrar', () => {
  assert.equal(ahora('cp /bin/rm .'), null);
  assert.equal(ahora('ln -s /bin/rm ..'), null);
});

test('con PowerShell decide también el freno de antes (el lector común lee el shell, no PowerShell)', () => {
  for (const [cmd, regla] of [['Write-Output "a`nb"; chmod 777 x', 'FS-C5'], ['Write-Output "don`t"; sudo rm x', 'FS-C1']]) {
    assert.equal(antes(cmd), regla, cmd);
    const h = FS.leer(cmd, { cwd: '/repo', home: HOME, powershell: true });
    assert.equal(h.length ? h[0].regla : null, regla, cmd);
  }
});

test('el /* entre comillas es un archivo que se llama *, no la raíz', () => {
  for (const cmd of ['rm -rf "/*"', "rm -rf '/*'", 'rm -rf /"*"']) assert.equal(ahora(cmd), null, cmd);
  for (const cmd of ['rm -rf /*', 'bash -c "rm -rf /*"', 'kubectl exec p -- rm -rf /*']) assert.equal(ahora(cmd), 'FS-C2', cmd);
});

test('un archivo que se llama sudo no hace del rm un sudo rm', () => {
  assert.equal(ahora('rm -f sudo'), null);
  assert.equal(ahora('rm -rf ./sudo'), null);
});

test('el lector de los borrados es un control: cambiarlo pide la constancia, como el freno', () => {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  const marcado = (p) => j.controls.some((c) => (c.rules || []).some((r) => r && r.path === p && r.sign_on_change === true));
  assert.ok(marcado('scripts/lib/destructive-fs.js'), 'destructive-fs.js con sign_on_change');
  assert.ok(marcado('scripts/hooks/safety-guard-pre.sh'), 'safety-guard-pre.sh con sign_on_change');
  assert.match(fs.readFileSync(HOOK, 'utf8'), /lib\/destructive-fs\.js/, 'el freno carga el lector');
});

// ── el freno de verdad, con una casa de juguete ────────────────────────────────────────────────────────────────────
function freno(cmd, { hook = HOOK, tool = 'Bash' } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-guard-'));
  try {
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    const env = { PATH: process.env.PATH, HOME: home, TMPDIR: os.tmpdir() };
    const r = spawnSync('bash', [hook], {
      input: JSON.stringify({ tool_name: tool, tool_input: { command: cmd }, cwd: home }), env, encoding: 'utf8', timeout: 60000,
    });
    return { status: r.status, stderr: r.stderr || '' };
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

test('el freno de verdad frena con la regla del lector y deja pasar el texto', () => {
  for (const [cmd, regla] of [['rm -rf /', 'FS-C2'], ['bash -c "rm -rf ~"', 'FS-C3'], ['sudo rm x', 'FS-C1'],
    ['(rm -rf .)', 'FS-C4'], ['chmod -R 777 x', 'FS-C5']]) {
    const r = freno(cmd);
    assert.equal(r.status, 2, `frena: ${cmd} (${r.stderr.slice(0, 300)})`);
    assert.match(r.stderr, new RegExp(regla), `con ${regla}: ${cmd}`);
  }
  for (const cmd of ['rm -rf /tmp/foo-build', 'echo "nunca uses rm -rf . en un guion"', 'git rm -r --cached x', 'chmod 755 x']) {
    const r = freno(cmd);
    assert.equal(r.status, 0, `pasa: ${cmd} (${r.stderr.slice(0, 300)})`);
  }
});

test('el freno de verdad: con PowerShell, y con un texto que corre en un programa que el lector no sigue', () => {
  for (const [cmd, regla, tool] of [['Write-Output "a`nb"; chmod 777 x', 'FS-C5', 'PowerShell'],
    ['sh -c "chmod -R 777 $D"', 'FS-C5', 'Bash'], ['echo rm -rf / | at now', 'FS-C2', 'Bash']]) {
    const r = freno(cmd, { tool });
    assert.equal(r.status, 2, `frena: ${cmd} (${r.stderr.slice(0, 300)})`);
    assert.match(r.stderr, new RegExp(regla), `con ${regla}: ${cmd}`);
  }
});

test('sin el lector, un comando que nombra rm no pasa sin leer', () => {
  // una copia del freno en una carpeta de juguete, sin lib/destructive-fs.js al lado
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-guard-copy-'));
  try {
    fs.cpSync(path.join(ROOT, 'scripts', 'hooks'), path.join(tmp, 'hooks'), { recursive: true });
    fs.cpSync(path.join(ROOT, 'scripts', 'lib'), path.join(tmp, 'lib'), { recursive: true });
    fs.rmSync(path.join(tmp, 'lib', 'destructive-fs.js'));
    const r = freno('rm -rf /tmp/foo-build', { hook: path.join(tmp, 'hooks', 'safety-guard-pre.sh') });
    assert.equal(r.status, 2, r.stderr.slice(0, 300));
    assert.match(r.stderr, /destructive-fs\.js/);
    const ls = freno('ls', { hook: path.join(tmp, 'hooks', 'safety-guard-pre.sh') });
    assert.equal(ls.status, 0, `un comando sin rm no va al lector: ${ls.stderr.slice(0, 300)}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
