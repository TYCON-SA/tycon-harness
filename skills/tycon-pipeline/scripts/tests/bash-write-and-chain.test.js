#!/usr/bin/env node
'use strict';
/**
 * bash-write-and-chain.test.js — una variable asignada después de un `&&` en la puerta de la consola.
 *
 * QUÉ CUIDA: un laboratorio armado con `mkdir -p /tmp && LAB=$(mktemp -d /tmp/probe.XXXXXX) && cat > $LAB/probe.js`
 * no es una edición del repo. Lo que sigue en la cadena `&&` corre sólo si la asignación corrió, y después de la cadena
 * es el mismo shell: la asignación vale, como condicional. Sin ella la variable queda vacía, y entonces la ruta tiene que
 * seguir siendo absoluta: una relativa caería en la carpeta del comando, que puede ser el repo, y frena. Un valor de
 * antes, un `||`, un subshell, un bloque o el segundo plano siguen en «no sé».
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-write-and-chain.test.js
 */

const { test } = require('node:test');
const { sh } = require('../../../../scripts/tests/lib/shell-path.js');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));

const SID = 'sesion-549';
const FIN = 'EOF';

function corral(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cadena-549-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const estado = path.join(raiz, 'estado');
  const repo = path.join(raiz, 'repo');
  for (const d of [estado, path.join(repo, 'src')]) fs.mkdirSync(d, { recursive: true });
  // corrida abierta con el plan aprobado: el carril deja editar, el registro visible exige Edit/Write
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'active', `${SID}.json`), JSON.stringify({
    storyId: '9.9', repoPath: repo, sessionId: SID, stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8],
  }));
  return { estado, repo };
}

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1', LAB: undefined };
const ev = (command, cwd) => ({ tool_name: 'Bash', session_id: SID, cwd, tool_input: { command } });
// el destino principal; los de la otra rama (la variable vacía) vienen después, marcados como `alternativa`. Miden cómo
// lee el shell las asignaciones, con rutas de bash (`/tmp`, `/c/repo`): se resuelven como en Mac y Linux también en
// Windows, donde node las pasaría a la forma nativa (`D:\tmp`) y la comparación con `/tmp/` no diría nada del shell
const uno = (cmd, cwd = '/repo') => { const r = bash.destinosResueltos(cmd, cwd, 'linux'); assert.ok(r.length >= 1, cmd); return r[0]; };
const todos = (cmd, cwd = '/repo') => bash.destinosResueltos(cmd, cwd, 'linux');
const enElRepo = (p) => p === '/repo' || p.startsWith('/repo/');

// 🔴 Falla con: tomar una asignación después de `&&` por «puede no haber corrido» aunque la escritura esté en la misma
// cadena, o aunque venga después en el mismo shell: el laboratorio en /tmp frena como edición del repo.
test('T1 AsignacionTrasY_ValeEnLaCadenaYDespues', () => {
  conEnv({ ...ENV, TMPDIR: '/tmp/zz' }, () => {
    for (const cmd of [
      `mkdir -p /tmp && LAB=$(mktemp -d /tmp/probe.XXXXXX) && echo $LAB && cat > $LAB/probe.js <<'${FIN}'\nx\n${FIN}`,
      `mkdir -p /tmp && LAB=$(mktemp -d /tmp/probe.XXXXXX) && cat > $LAB/probe.js <<'${FIN}'\nx\n${FIN}\nnode $LAB/probe.js`,
      `mkdir -p /tmp && LAB=$(mktemp -d /tmp/probe.XXXXXX); cat > $LAB/probe.js <<'${FIN}'\nx\n${FIN}`,
      'cd /repo && LAB=/tmp/lab && cat > $LAB/probe.js',
    ]) {
      const d = uno(cmd);
      assert.deepEqual(d.sinResolver, [], `${cmd} → ${JSON.stringify(d)}`);
      assert.ok(d.abs.startsWith('/tmp/'), `${cmd} → ${d.abs}`);
      // ninguna rama cae en el repo
      for (const x of todos(cmd)) assert.ok(!enElRepo(x.abs), `${cmd} → ${x.abs}`);
    }
  });
});

test('T2 AsignacionCondicional_LoInseguroSigueFrenando', () => {
  conEnv({ ...ENV, SP: '/tmp/out' }, () => {
    // con un valor de antes (del ambiente, o de otra asignación), después de la cadena no se sabe cuál quedó
    assert.deepEqual(uno('cd /repo && SP=/tmp/lab; cat > $SP/x.cs').sinResolver, ['SP']);
    assert.deepEqual(uno('LAB=/repo/src; true && LAB=/tmp/lab; cat > $LAB/x.cs').sinResolver, ['LAB']);
    // después de `||`, en un subshell, en un bloque o en segundo plano, la asignación sigue sin valer
    for (const cmd of ['false || LAB=/tmp/lab; cat > $LAB/x.cs', 'true && (LAB=/tmp/lab); cat > $LAB/x.cs',
      'if true; then LAB=/tmp/lab; fi; cat > $LAB/x.cs', 'true && LAB=/tmp/lab & cat > $LAB/x.cs',
      'f() { true && LAB=/tmp/lab; }; cat > $LAB/x.cs']) {
      assert.deepEqual(uno(cmd).sinResolver, ['LAB'], cmd);
    }
    // una asignación que cae en el repo sigue cayendo en el repo
    assert.equal(uno('cd /repo && LAB=/repo/src && cat > $LAB/x.cs').abs, '/repo/src/x.cs');
    // la otra rama: sin la asignación, la variable vacía deja una ruta dentro del repo (relativa, o absoluta al repo)
    for (const cmd of ['false && LAB=/tmp; cat > $LAB/repo/src/x.cs', 'cd /repo && LAB=/tmp/lab; cat > "${LAB}x.cs"']) {
      assert.ok(todos(cmd).some((x) => enElRepo(x.abs)), `${cmd} → ${JSON.stringify(todos(cmd))}`);
    }
    // un salto de línea después de `&&`, `||` o `|` sigue la lista: la asignación de abajo es condicional
    assert.deepEqual(uno('LAB=/repo/src; false &&\nLAB=/tmp/lab; cat > $LAB/x.cs').sinResolver, ['LAB']);
    assert.deepEqual(uno('false ||\nLAB=/tmp/lab; cat > $LAB/x.cs').sinResolver, ['LAB']);
    // una variable que el shell define solo no queda vacía si la asignación no corrió
    assert.deepEqual(uno('false && SECONDS=/tmp; cat > $SECONDS/x.cs').sinResolver, ['SECONDS']);
  });
});

// Con la carpeta resuelta, una edición del repo sigue frenando y una en el laboratorio no. El renglón de cada negativa
// guarda qué destino frenó: sin eso no se puede juzgar después si fue falso.
test('T3 LaboratorioPasa_ElRepoFrena_YElRenglonGuardaElDestino', (t) => {
  const { estado, repo } = corral(t);
  conEnv(ENV, () => {
    const lab = bash.handle(ev(`mkdir -p /tmp && LAB=$(mktemp -d /tmp/probe.XXXXXX) && cat > $LAB/probe.js <<'${FIN}'\nx\n${FIN}\nnode $LAB/probe.js`, repo), { stateDir: estado });
    assert.equal(lab, null, `el laboratorio en /tmp no es código del repo: ${lab && lab.block}`);
    const r = bash.handle(ev(sh`cd ${repo} && LAB=$(mktemp -d /tmp/probe.XXXXXX) && cat > src/x.cs <<'${FIN}'\nint x;\n${FIN}`, repo), { stateDir: estado });
    assert.ok(r && r.block, 'una edición del repo sigue frenando');
    const porVariable = bash.handle(ev(sh`cd ${repo} && D=${repo}/src && cat > $D/y.cs <<'${FIN}'\nint y;\n${FIN}`, repo), { stateDir: estado });
    assert.ok(porVariable && porVariable.block, 'y por una variable que cae en el repo, también');
    // la otra rama: si la asignación no corre, la variable queda vacía y el destino cae en el repo
    const otraRama = bash.handle(ev(sh`false && D=/tmp; cat > \${D}${repo}/src/z.cs <<'${FIN}'\nint z;\n${FIN}`, repo), { stateDir: estado });
    assert.ok(otraRama && otraRama.block, 'la rama de la variable vacía también se juzga');
  });
  const lineas = fs.readFileSync(path.join(estado, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const negadas = lineas.filter((l) => l.name === 'ledger-visible' && l.status === 'blocked');
  assert.equal(negadas.length, 3, JSON.stringify(lineas));
  assert.deepEqual(negadas[0].paths, [path.join(repo, 'src', 'x.cs')]);
  assert.deepEqual(negadas[0].sinResolver, []);
  assert.deepEqual(negadas[1].paths, [path.join(repo, 'src', 'y.cs')]);
});

// En Windows la consola es la misma bash de Git: las reglas del shell son las mismas, con la carpeta temporal de Windows
test('T4 AsignacionTrasY_Windows @windows', () => {
  conEnv({ ...ENV, TMPDIR: '/c/tmp/win' }, () => {
    const d = uno('cd /c/repo && LAB=$(mktemp -d) && cat > $LAB/probe.js', '/c/repo');
    assert.equal(todos('cd /c/repo && LAB=$(mktemp -d) && cat > $LAB/probe.js', '/c/repo').length, 1, 'en la cadena no hay otra rama');
    assert.deepEqual(d.sinResolver, []);
    assert.ok(d.abs.startsWith('/c/tmp/win/tmp.'), d.abs);
  });
});
