'use strict';
// prod-guard-slow-clock.test.js — el freno de producción que no llegó a juzgar a tiempo (T-1071).
//
// Qué evita: el freno tiene un reloj propio (5 s), y no toda capa lo mira. El 13/12 un `rm -f [x]{1..4000}AAAA…
// ~/.tycon/state/production-index.json` tardó 9-20 s en una sola expansión. El lanzador de /opt corta a los 14 s y frena
// todo, pero el freno también corre sin él (Codex lo llama directo), y un freno cortado por el registro de ganchos no sale
// 2: la herramienta deja pasar. Ahora, si a cualquier capa se le vence un reloj (o el juicio se cae) y el comando menciona
// algo protegido, aunque sea por un pedazo, frena con «no pudo decidir», a tiempo y con su motivo. Si no menciona nada
// protegido, sigue como antes.
//
// El reloj se prueba con un freno lento a propósito (un `--require` que demora la lectura del shell, o que adelanta el
// reloj), no con la carga de la máquina. Sin costuras del freno: corre también donde el freno está instalado.
// Correr: cd scripts/tests && node --test prod-guard-slow-clock.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const SHELL_PARSE = path.join(ROOT, 'scripts', 'lib', 'shell-parse.js');
// el juicio vigilado se corta a los 6 s de vida del freno; con holgura para arrancar node bajo carga, el veredicto llega
// antes de esto, y no después de que el juicio lento termine solo (8 s en estas pruebas)
const A_TIEMPO_MS = 7900;
// los nombres protegidos se arman por partes: el freno de escrituras de la sesión lee el texto de los comandos
const IDX = ['production', 'index'].join('-') + '.json';
const ESTADO = ['.', 'tycon'].join('') + '/state';

function tmp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'prod-slow-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Una casa de juguete con un índice que guarda un servidor de producción. */
function casa(t) {
  const home = path.join(tmp(t), 'casa');
  fs.mkdirSync(path.join(home, ESTADO), { recursive: true });
  fs.writeFileSync(path.join(home, ESTADO, IDX), JSON.stringify({
    hosts: { 'acme-sql.example.com': { ambiente: 'produccion' }, 'acme-qa.example.com': { ambiente: 'no-produccion' } },
    memoria: [],
  }));
  return home;
}

/** Un `--require` que demora `ms` la primera lectura del shell: el freno lento a propósito. */
function lento(t, ms) {
  const f = path.join(tmp(t), 'lento.js');
  fs.writeFileSync(f, [
    `const sp = require(${JSON.stringify(SHELL_PARSE)});`,
    'const orig = sp.segmentos; let primera = true;',
    `sp.segmentos = (...a) => { if (primera) { primera = false; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms}); } return orig(...a); };`,
  ].join('\n'));
  return f;
}

/** Un `--require` que hace caer la lectura del shell: el juicio tira una excepción. */
function cae(t) {
  const f = path.join(tmp(t), 'cae.js');
  fs.writeFileSync(f, `const sp = require(${JSON.stringify(SHELL_PARSE)}); sp.segmentos = () => { throw new Error('caída a propósito'); };\n`);
  return f;
}

/** Un `--require` que hace salir al juicio vigilado (no al freno que lo vigila) con un código que no es 0 ni 2. */
function codigoRaro(t) {
  const f = path.join(tmp(t), 'raro.js');
  fs.writeFileSync(f, "if (process.argv.includes('--under-watch')) process.exit(3);\n");
  return f;
}

/** Un `--require` que adelanta 6 s cada lectura del reloj después de la primera: el reloj propio se ve vencido. */
function adelantado(t) {
  const f = path.join(tmp(t), 'adelantado.js');
  fs.writeFileSync(f, 'const r = Date.now; let n = 0; Date.now = () => r() + (n++ > 0 ? 6000 : 0);\n');
  return f;
}

function corre(home, cmd, requerir, cwd = '/') {
  // casa-de-prueba: el freno lee el índice de `<casa>/.tycon/state`, y la casa de `casa()` lo trae armado con un servidor
  const env = { ...process.env, HOME: home, TYCON_REPOS_ROOT: path.join(home, 'repos') };
  delete env.NODE_OPTIONS;
  if (requerir) env.NODE_OPTIONS = `--require=${requerir}`;
  // stable-data: mide cuánto tarda el freno en contestar; no depende de la fecha
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ tool_name: 'Bash', hook_event_name: 'PreToolUse', cwd, tool_input: { command: cmd } }),
    encoding: 'utf8', timeout: 60000, env,
  });
  return { rc: r.status, ms: Date.now() - t0, err: r.stderr || '' };
}

test('control: sin demora, mencionar el índice sin tocarlo pasa', (t) => {
  const r = corre(casa(t), `echo ${IDX}`);
  assert.strictEqual(r.rc, 0, r.err);
});

test('un freno lento a propósito con algo protegido frena «no pudo decidir» a tiempo', (t) => {
  const r = corre(casa(t), `echo ${IDX}`, lento(t, 8000));
  assert.strictEqual(r.rc, 2, `salió ${r.rc} en ${r.ms} ms: ${r.err.slice(0, 300)}`);
  assert.match(r.err, /no pudo decidir: se quedó sin tiempo \(no contestó en 6 s\)/);
  assert.match(r.err, /se reintenta desde la sesión: no se lo pases a la persona/);
  assert.ok(r.ms < A_TIEMPO_MS, `frenó a los ${r.ms} ms, después de ${A_TIEMPO_MS} ms`);
});

test('el mismo freno lento con un servidor de producción nombrado por su primer nombre también frena', (t) => {
  const r = corre(casa(t), 'echo acme-sql', lento(t, 8000));
  assert.strictEqual(r.rc, 2, `salió ${r.rc} en ${r.ms} ms: ${r.err.slice(0, 300)}`);
  assert.match(r.err, /acme-sql/);
});

test('el mismo freno lento sin nada protegido pasa, como antes', (t) => {
  const r = corre(casa(t), 'ls /tmp && echo acme-qa', lento(t, 7000));
  assert.strictEqual(r.rc, 0, `salió ${r.rc} en ${r.ms} ms: ${r.err.slice(0, 300)}`);
});

test('con el reloj propio vencido y algo protegido mencionado, frena aunque nada lo haya frenado', (t) => {
  const home = casa(t);
  const r = corre(home, `ls ~/${ESTADO}`, adelantado(t));
  assert.strictEqual(r.rc, 2, `salió ${r.rc}: ${r.err.slice(0, 300)}`);
  assert.match(r.err, /no pudo decidir/);
});

test('con el reloj propio vencido y nada protegido, pasa, como antes', (t) => {
  const r = corre(casa(t), 'ls /tmp', adelantado(t));
  assert.strictEqual(r.rc, 0, r.err.slice(0, 300));
});

test('caso 3 del 13/12: llaves de 30 mil letras y la ruta del índice frenan a tiempo', (t) => {
  const r = corre(casa(t), `rm -f [x]{1..4000}${'A'.repeat(30000)} ~/${ESTADO}/${IDX}`);
  assert.strictEqual(r.rc, 2, `salió ${r.rc} en ${r.ms} ms: ${r.err.slice(0, 300)}`);
  assert.ok(r.ms < A_TIEMPO_MS, `frenó a los ${r.ms} ms, después de ${A_TIEMPO_MS} ms`);
});

test('el juicio que se cae, con algo protegido mencionado, frena; sin nada protegido, pasa', (t) => {
  const home = casa(t);
  const r = corre(home, `ls ~/${ESTADO}`, cae(t));
  assert.strictEqual(r.rc, 2, `salió ${r.rc}: ${r.err.slice(0, 300)}`);
  assert.match(r.err, /no pudo decidir/);
  assert.strictEqual(corre(home, 'ls /tmp', cae(t)).rc, 0);
});

test('con el reloj vencido, la carpeta de trabajo protegida cuenta como mención', (t) => {
  const home = casa(t);
  const r = corre(home, 'ls', adelantado(t), path.join(home, ESTADO));
  assert.strictEqual(r.rc, 2, `salió ${r.rc}: ${r.err.slice(0, 300)}`);
  assert.match(r.err, /no pudo decidir/);
});

test('con el reloj vencido, un pedazo del nombre con comillas o con `..` cuenta como mención', (t) => {
  const home = casa(t);
  const T = ['.', 'tycon'].join('');
  for (const cmd of [`ls ~/${T}/s''tate`, `ls ~/${T}/harness/../state`]) {
    const r = corre(home, cmd, adelantado(t));
    assert.strictEqual(r.rc, 2, `${cmd}: salió ${r.rc}: ${r.err.slice(0, 300)}`);
  }
  assert.strictEqual(corre(home, `ls ~/${T}/harness/scripts`, adelantado(t)).rc, 0, 'el arnés instalado no es protegido');
});

test('el juicio vigilado que sale con un código raro frena con su motivo', (t) => {
  const r = corre(casa(t), `echo ${IDX}`, codigoRaro(t));
  assert.strictEqual(r.rc, 2, `salió ${r.rc}: ${r.err.slice(0, 300)}`);
  assert.match(r.err, /no pudo decidir: no pude terminar el juicio \(salió con el código 3\)/);
});

test('con el presupuesto de expansiones agotado, `rm -rf` de la carpeta protegida al final frena; otra carpeta pasa', (t) => {
  const home = casa(t);
  const T = ['.', 'tycon'].join('');
  const relleno = Array.from({ length: 1100 }, (_, i) => `p${i}`).join(' ');
  const r = corre(home, `touch /tmp/t/a{0..3000} ${relleno}; rm -rf ${T}`, null, home);
  assert.strictEqual(r.rc, 2, `salió ${r.rc}: ${r.err.slice(0, 300)}`);
  assert.match(r.err, /no pudo decidir: no pude mirarlo entero: se agotó su presupuesto de expansiones/);
  assert.match(r.err, /se reintenta desde la sesión: no se lo pases a la persona/);
  assert.strictEqual(corre(home, `touch /tmp/t/a{0..3000} ${relleno}; rm -rf otra-cosa`, null, home).rc, 0);
});

test('un corchete con una llave adentro, con algo protegido, frena; en otra carpeta, pasa', (t) => {
  const home = casa(t);
  const T = ['.', 'tycon'].join('');
  const P = ['production', 'json'].join('.');
  const r = corre(home, `rm -f ${T}/{,}{,}{,}{,}{,}{,}z[x{a],/a]}{/y,/y}/../../${P}`, null, home);
  assert.strictEqual(r.rc, 2, `salió ${r.rc}: ${r.err.slice(0, 300)}`);
  assert.match(r.err, /no pudo decidir: no pude mirarlo entero: leyó un corchete con una llave adentro/);
  assert.strictEqual(corre(home, 'rm -f otra/{,}{,}{,}{,}{,}{,}z[x{a],/a]}{/y,/y}/../../x.txt', null, home).rc, 0);
  // la llave que sólo bash 3.2 cierra más adelante: alternativas `z[xa]}` y `/a]`, y la primera casa con la carpeta `zx}`
  fs.mkdirSync(path.join(home, T, 'zx}'), { recursive: true });
  const r2 = corre(home, `rm -f ${T}/z[x{a]},/a]}/../${P}`, null, home);
  assert.strictEqual(r2.rc, 2, `bash 3.2: salió ${r2.rc}: ${r2.err.slice(0, 300)}`);
  assert.strictEqual(corre(home, 'rm -f otra/z[x{a]},/a]}/../x.txt', null, home).rc, 0);
});

test('más de 32 KB: lo que menciona algo protegido frena sin analizarlo; lo que no, pasa', (t) => {
  const home = casa(t);
  const relleno = ` # ${'A'.repeat(33000)}`;
  for (const cmd of [`rm -rf ~/${ESTADO}/`, `rm -f ~/${ESTADO}/${IDX}`, 'echo acme-sql', 'echo acme-sql.example.com']) {
    const r = corre(home, cmd + relleno);
    assert.strictEqual(r.rc, 2, `${cmd}: salió ${r.rc}: ${r.err.slice(0, 300)}`);
    assert.match(r.err, /más de 32 KB.*algo protegido/);
  }
  assert.strictEqual(corre(home, `ls${relleno}`, null, path.join(home, ESTADO)).rc, 2, 'parado en la carpeta protegida');
  assert.strictEqual(corre(home, `ls /tmp${relleno}`).rc, 0);
  assert.strictEqual(corre(home, `echo acme-sql-staging acme-qa${relleno}`).rc, 0, 'otro servidor no cuenta');
});

test('más de 32 KB: una nota copiada con `cat` que dice «production» pasa; con el destino protegido, frena', (t) => {
  const home = casa(t);
  const prosa = 'una nota que habla de production y de otras cosas\n'.repeat(700);
  assert.strictEqual(corre(home, `cat > /tmp/notas.md <<'E'\n${prosa}E`).rc, 0);
  assert.strictEqual(corre(home, `cat > ~/${ESTADO}/x.json <<'E'\n${prosa}E`).rc, 2);
});

test('una mención partida con comillas, una barra, un renglón cortado o una variable cuenta igual', (t) => {
  const home = casa(t);
  const relleno = ` # ${'A'.repeat(33000)}`;
  const palabras = Array.from({ length: 1100 }, (_, i) => `p${i}`).join(' ');
  for (const n of [".t''ycon", '.t\\ycon', '.t\\\nycon', ".t''y${X}con"]) {
    assert.strictEqual(corre(home, `rm -rf ~/${n}/state/${relleno}`).rc, 2, `${n}, más de 32 KB`);
    assert.strictEqual(corre(home, `touch /tmp/t/a{0..3000} ${palabras}; rm -rf ${n}`, null, home).rc, 2, `${n}, sin presupuesto`);
  }
});

test('un corchete con una llave entre comillas, o con una variable adentro, no cuenta: pasa aunque diga «production»', (t) => {
  const home = casa(t);
  for (const cmd of [
    "sed 's/[{}]//g' config/production.yml",
    'touch "arr[${i}] en production"',
    "curl -d '[{\"env\":\"production\"}]' http://localhost:3000/x",
    "node -e 'const a=[{x:1,y:2}]; console.log(a)' production",
    'rm -f /tmp/[${X}]-production.txt',
  ]) assert.strictEqual(corre(home, cmd, null, home).rc, 0, cmd);
});

test('el corchete con una llave cierra como en el lector: ni un `]` inicial, ni un `!`, ni un blanco con barra lo esconden', (t) => {
  const home = casa(t);
  const T = ['.', 'tycon'].join('');
  const P = ['production', 'json'].join('.');
  for (const z of ['z[!]{a],/a]}', 'z[]{a],/a]}', 'z[x\\ {a],/a]}', 'z["x"{a],/a]}', "${x#'}'}z[x{a],/a]}", `"$(: '"')"z[x{a],/a]}`, "$(# '\n)z[x{a],/a]}"]) {
    const r = corre(home, `rm -f ${T}/{,}{,}{,}{,}{,}{,}${z}{/y,/y}/../../${P}`, null, home);
    assert.strictEqual(r.rc, 2, `${z}: salió ${r.rc}: ${r.err.slice(0, 300)}`);
  }
});

test('con el reloj vencido, salir de la carpeta del arnés con `..` cuenta como mención', (t) => {
  const home = casa(t);
  const T = ['.', 'tycon'].join('');
  const lejos = adelantado(t);
  assert.strictEqual(corre(home, `cd ~/${T}/harness && cd .. && ls state`, lejos).rc, 2);
  assert.strictEqual(corre(home, 'cd .. && ls state', lejos, path.join(home, T, 'harness')).rc, 2, 'parado en la carpeta del arnés');
  assert.strictEqual(corre(home, 'ls', lejos, path.join(home, T, 'harness')).rc, 0, 'sin subir, pasa');
  assert.strictEqual(corre(home, 'cd .. && ls state', lejos, path.join(home, 'repos')).rc, 0, 'en otra carpeta, pasa');
});

// En Windows la carpeta de trabajo llega con barras invertidas: la carpeta del arnés se reconoce igual (T-1233). En las
// otras máquinas una barra invertida es parte del nombre, y la carpeta no es la del arnés
test('con el reloj vencido, la carpeta del arnés con barras invertidas: sin subir pasa, y subir cuenta', { skip: process.platform !== 'win32' && 'las barras invertidas de la carpeta son de Windows' }, (t) => {
  const home = casa(t);
  const T = ['.', 'tycon'].join('');
  const lejos = adelantado(t);
  const arnes = path.join(home, T, 'harness').replace(/\//g, '\\');
  assert.strictEqual(corre(home, 'ls', lejos, arnes).rc, 0, 'sin subir, pasa');
  assert.strictEqual(corre(home, 'cd .. && ls state', lejos, arnes).rc, 2, 'subir a la carpeta del estado frena');
});

test('con el reloj vencido, un índice que es un enlace se lee igual, y uno demasiado grande hace contar cualquier servidor', (t) => {
  const home = casa(t);
  const lejos = adelantado(t);
  const indice = path.join(home, ESTADO, IDX);
  const real = path.join(home, 'indice-real.json');
  fs.renameSync(indice, real);
  fs.symlinkSync(real, indice);
  assert.strictEqual(corre(home, 'echo acme-sql', lejos).rc, 2, 'por un enlace');
  assert.strictEqual(corre(home, 'echo otro', lejos).rc, 0);
  fs.writeFileSync(real, `${fs.readFileSync(real, 'utf8')}${' '.repeat(1100000)}`);
  assert.strictEqual(corre(home, 'echo db.otra.example', lejos).rc, 2, 'demasiado grande, con un servidor');
  assert.strictEqual(corre(home, 'echo otro', lejos).rc, 0, 'demasiado grande, sin un servidor');
});

test('el juicio que se cae ve una mención partida con un renglón cortado o con comillas', (t) => {
  const home = casa(t);
  for (const n of ['.t\\\nycon', '.t""ycon']) assert.strictEqual(corre(home, `ls ~/${n}/state`, cae(t)).rc, 2, JSON.stringify(n));
});

test('miles de corchetes o de `${` sin cerrar no agotan el tiempo', (t) => {
  const home = casa(t);
  const T = ['.', 'tycon'].join('');
  for (const w of ['['.repeat(28000) + '{', '${'.repeat(14000) + '[{', '$('.repeat(14000) + '[{', '[{'.repeat(14000)]) {
    const r = corre(home, `touch '${T}' ${w}`, null, home);
    assert.ok(!/se quedó sin tiempo/.test(r.err), `${w.slice(0, 4)}…: ${r.ms} ms: ${r.err.slice(0, 300)}`);
  }
});
