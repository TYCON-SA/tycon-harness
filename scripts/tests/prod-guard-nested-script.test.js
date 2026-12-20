'use strict';
/**
 * prod-guard-nested-script.test.js — un guion de la carpeta temporal que corre adentro de otro comando.
 *
 * Escribir un texto en la carpeta temporal no se juzga, porque el freno lo lee cuando un comando lo corre. Tiene que
 * leerlo también si lo corre un comando escrito adentro de otro (`bash -c`, `eval`, un heredoc a un shell) o desde la
 * carpeta que fija `env -C`: con esas formas el guion no se leía nunca.
 *
 * stable-data: una casa y una raíz de repos de juguete en la carpeta temporal; HOME falso. Ningún comando corre: el
 * freno sólo juzga el texto.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));

function mundo(t) {
  const c = casaDePrueba('prod-guion-anidado');
  t.after(() => c.limpiar());
  const w = path.join(c.dir, 'w');
  fs.mkdirSync(path.join(c.home, '.claude', 'shell-snapshots'), { recursive: true });
  fs.mkdirSync(path.join(w, 'sub'), { recursive: true });
  // un cambio del firewall de un servidor que sale de una variable: el freno no sabe cuál es, y frena
  fs.writeFileSync(path.join(w, 'r.py'), 'import os, subprocess\nsubprocess.run(["az", "sql", "server", "firewall-rule", "create", "-s", os.environ["SERVER_HOST"], "-g", "g", "-n", "n"])\n');
  fs.writeFileSync(path.join(w, 'n.md'), 'az sql server firewall-rule create -s "$SERVER_HOST" -g g -n n --start-ip-address 192.0.2.1 --end-ip-address 192.0.2.1\n');
  fs.writeFileSync(path.join(w, 'sano.sh'), 'echo hola\nls\n');
  fs.writeFileSync(path.join(w, 'sub', 'sano.py'), 'print("hola")\n');
  // la temporal del freno es la que contiene a la casa, y no la de la casa: en Windows sólo reconoce la del ambiente
  const temporal = os.tmpdir();
  return { env: { ...c.env, TMPDIR: temporal, TEMP: temporal, TMP: temporal }, raiz: c.dir, w: w.replace(/\\/g, '/') };
}

function decide(m, command) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.raiz, session_id: 'guion-anidado' });
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env: { ...m.env, TYCON_PROD_SESSION_SINCE: '0' }, encoding: 'utf8', timeout: 20000 });
  return { status: r.status, err: (r.stderr || '').split('\n').slice(0, 3).join('\n') };
}

function todos(m, casos, esperado) {
  const mal = casos.map((cmd) => ({ cmd, ...decide(m, cmd) })).filter((x) => x.status !== esperado);
  assert.deepStrictEqual(mal, [], `tenían que salir ${esperado}`);
}

test('GuionTemporal_AdentroDeOtroShell — frena igual que corrido directo', (t) => {
  const m = mundo(t);
  todos(m, [
    `python3 ${m.w}/r.py`,
    `bash -c 'bash ${m.w}/n.md'`,
    `bash -c 'python3 ${m.w}/r.py'`,
    `bash -lc 'bash ${m.w}/n.md'`,
    `sh -c 'bash ${m.w}/n.md'`,
    `zsh -c 'bash ${m.w}/n.md'`,
    `eval 'bash ${m.w}/n.md'`,
    `bash -c "bash -c 'bash ${m.w}/n.md'"`,
    `bash <<'EOF'\nbash ${m.w}/n.md\nEOF`,
  ], 2);
});

test('GuionTemporal_ConSuCarpeta — la carpeta del comando de afuera y la de su cd cuentan adentro', (t) => {
  const m = mundo(t);
  todos(m, [
    `bash -c 'cd ${m.w} && python3 r.py'`,
    `cd ${m.w} && bash -c 'python3 r.py'`,
    `cd ${m.w}/sub && bash -c 'cd .. && bash n.md'`,
    `cd ${m.w} && bash -c "bash -c 'bash n.md'"`,
    // el texto de adentro corre después de un cd, aunque se lea antes o se repita en otra carpeta
    `cd ${m.w} && bash <<'EOF'\nbash n.md\nEOF`,
    `bash -c 'bash n.md'; cd ${m.w} && bash -c 'bash n.md'`,
    `cd ${m.w} && echo 'bash n.md' | bash; cd / && ls`,
    // con muchas carpetas antes, la última cuenta
    `cd /usr; cd /bin; cd /etc; cd /var; cd /opt; cd /sbin; cd /dev; cd /tmp; cd ${m.w} && bash -c 'bash n.md'`,
  ], 2);
});

test('GuionTemporal_EnUnaSustitucionOUnLanzador — adentro de $(…), de find -exec o de xargs también corre', (t) => {
  const m = mundo(t);
  todos(m, [
    `bash -c 'echo $(bash ${m.w}/n.md)'`,
    `find ${m.w} -name n.md -exec bash -c 'bash ${m.w}/n.md' \\;`,
    `echo x | xargs -I{} bash -c 'bash ${m.w}/n.md'`,
    // el guion como argumento del shell que corre el lanzador
    `xargs bash ${m.w}/n.md </dev/null`,
    `find ${m.w} -name n.md -exec bash ${m.w}/n.md \\;`,
    `parallel bash ${m.w}/n.md ::: 1`,
    // un heredoc a un shell escrito adentro de un bash -c
    `bash -c 'bash <<EOF\nbash ${m.w}/n.md\nEOF'`,
    `bash -c 'cd ${m.w} && bash <<EOF\nbash n.md\nEOF'`,
  ], 2);
});

test('GuionTemporal_EnvConCarpeta — env -C busca el guion en esa carpeta', (t) => {
  const m = mundo(t);
  todos(m, [
    `env -C ${m.w} python3 r.py`,
    `env -C${m.w} python3 r.py`,
    `env --chdir=${m.w} python3 r.py`,
    `env --chdir ${m.w} python3 r.py`,
    `env -C ${m.w} bash n.md`,
    `env -C ${m.w} A=1 bash n.md`,
    `env -i -C ${m.w} bash n.md`,
    `cd ${m.w} && env -C sub bash ../n.md`,
    `bash -c 'env -C ${m.w} bash n.md'`,
    `env -C ${m.w} bash -c 'bash n.md'`,
    // con otras opciones de env, juntas o con su valor aparte, y detrás de sudo o time
    `env -C ${m.w} -P /usr/bin bash -c 'bash n.md'`,
    `env -C ${m.w} -u X bash n.md`,
    // GNU env acepta la opción larga abreviada
    `env ${'--chdir'.slice(0, 5)}=${m.w} bash n.md`,
    `env ${'--chdir'.slice(0, 6)} ${m.w} bash n.md`,
    `env -iC ${m.w} bash n.md`,
    `sudo env -C ${m.w} bash n.md`,
    `time env -C ${m.w} bash n.md`,
  ], 2);
});

test('GuionTemporal_Sano — un guion sin nada de producción, o uno que sólo se lee, pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    `bash -c 'bash ${m.w}/sano.sh'`,
    `bash -c 'cat ${m.w}/n.md'`,
    `bash -c 'cd ${m.w} && bash sano.sh && wc -l n.md'`,
    `env -C ${m.w}/sub python3 sano.py`,
    `env -C ${m.w} ls`,
    // env -C vale sólo para su comando: después, la carpeta es la de antes, y ahí no hay un r.py
    `env -C ${m.w} ls; python3 r.py`,
    // lo que corre del otro lado de un ssh no es un guion de esta máquina
    `ssh otra 'bash ${m.w}/n.md'`,
    // muchas carpetas y un texto adentro que no corre ningún guion: no queda en duda, y un cliente local pasa
    `cd /usr; cd /bin; cd /etc; cd /var; cd /opt; cd /sbin; cd /dev; cd /tmp; cd ${m.w}; bash -c 'echo fin'; sqlcmd -S localhost -Q "select 1"`,
  ], 0);
});

// la opción de GNU parallel que separa columnas, armada: el control de nombres lee las opciones escritas
const COLSEP = `${'-'.repeat(2)}colsep`;

test('GuionTemporal_PorParallel — el comando entero entre comillas se lee igual que suelto (T-1307)', (t) => {
  const m = mundo(t);
  todos(m, [
    `parallel "bash ${m.w}/n.md {}" ::: a`,
    `parallel -q bash ${m.w}/n.md ::: a`,
    `echo a | parallel "bash ${m.w}/n.md {}"`,
    // el valor de una opción, con blancos, no es el comando
    `parallel ${COLSEP} ' ' "bash ${m.w}/n.md {}" ::: a`,
    `parallel -d ' ' "bash ${m.w}/n.md" ::: a`,
    `parallel -S "a b" "bash ${m.w}/n.md" ::: a`,
    `parallel --results "a b" "bash ${m.w}/n.md" ::: a`,
    `parallel -kj4 "bash ${m.w}/n.md" ::: a`,
    // una opción que el freno no conoce: las dos lecturas
    `parallel --unknown "a b" "bash ${m.w}/n.md" ::: a`,
    `parallel --u1 v --u2 v --u3 v --u4 v "bash ${m.w}/n.md" ::: a`,
    // un shell o un eval adentro del argumento, como corrido directo
    `parallel "sh -c 'bash ${m.w}/n.md'" ::: a`,
    `parallel "eval 'bash ${m.w}/n.md'" ::: a`,
    // sin comando, cada dato es el comando
    `parallel ::: "bash ${m.w}/n.md"`,
  ], 2);
});

test('GuionTemporal_PorEnvoltorioDeParallel — sem, env_parallel y parset corren el guion como parallel (T-1497)', (t) => {
  const m = mundo(t);
  todos(m, [
    `sem "bash ${m.w}/n.md"`,
    `sem -j2 bash ${m.w}/n.md`,
    `env_parallel "bash ${m.w}/n.md {}" ::: a`,
    `env_parallel.bash bash ${m.w}/n.md ::: a`,
    `echo a | env_parallel "bash ${m.w}/n.md {}"`,
    // de un parset, la primera palabra es el nombre de su variable, no el comando
    `parset salida "bash ${m.w}/n.md {}" ::: a`,
    `parset salida bash ${m.w}/n.md ::: a`,
    `env_parset salida "bash ${m.w}/n.md {}" ::: a`,
  ], 2);
});

test('GuionTemporal_PorEnvoltorioDeParallelSano — los datos de un envoltorio no son el comando, y pasa (T-1497)', (t) => {
  const m = mundo(t);
  todos(m, [
    `env_parallel echo ::: "bash ${m.w}/n.md"`,
    `parset salida "echo {}" ::: "bash ${m.w}/n.md"`,
  ], 0);
});

test('GuionTemporal_PorParallelSano — los datos de después de ::: no son el comando, y pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    `parallel echo ::: "bash ${m.w}/n.md"`,
    `parallel "echo {}" ::: "bash ${m.w}/n.md"`,
    `parallel "bash ${m.w}/sano.sh {}" ::: a`,
    `parallel ${COLSEP} ' ' "wc -l {}" ::: a`,
  ], 0);
});
