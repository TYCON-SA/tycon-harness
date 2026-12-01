'use strict';
// monthly-prune.test.js — el informe de la poda mensual (scripts/tools/monthly-prune.js), sólo de lectura.
//
// Lo que se cuida: propone candidatos con el criterio con que se retiran las reglas de los revisores (no dispara, da
// ruido, otra lo cubre) en tres listas —avisos de arranque, notas de memoria, pruebas repetidas—, con su evidencia, y
// nunca borra ni cambia nada. Todo en una casa y un árbol de juguete armados en la carpeta temporal.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'scripts', 'tools', 'monthly-prune.js');
const DIA = 86400000;
// stable-data: la fecha del informe se inyecta (`now`); los renglones de juguete se arman relativos a ella
const AHORA = Date.parse('2030-03-01T12:00:00Z');
// una ruta personal de juguete, armada al correr dentro de la carpeta temporal
const CASA_AJENA = path.join(os.tmpdir(), 'casa-de-alguien', 'x');

function tmp(t, prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function escribir(base, rel, texto) {
  const f = path.join(base, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, texto);
  return f;
}

/** Un renglón de transcripción con la salida de un gancho de arranque, como lo guarda Claude Code. */
const renglon = (sesion, arranque, haceDias, stdout) => JSON.stringify({
  type: 'attachment', sessionId: sesion, timestamp: new Date(AHORA - haceDias * DIA).toISOString(),
  attachment: { type: 'hook_success', hookEvent: 'SessionStart', hookName: 'SessionStart:startup', toolUseID: arranque, stdout, content: stdout, command: 'command hook 3' },
});

/** El árbol de juguete: dos ganchos de arranque, uno que habla y uno que nunca habló; pruebas con un nombre repetido. */
function arbol(t) {
  const h = tmp(t, 'poda-arbol-');
  escribir(h, 'scripts/setup/hooks-list.json', JSON.stringify({ hooks: [
    { event: 'SessionStart', spec: '@tcg:aviso-ruidoso.js' },
    { event: 'SessionStart', spec: '@tcg:aviso-que-cambia.js' },
    { event: 'SessionStart', spec: '@tcg:aviso-mudo.js' },
    { event: 'PreToolUse', spec: '@tcg:un-freno.js' },
  ] }));
  escribir(h, 'scripts/hooks/aviso-ruidoso.js', "console.log('🔔 recordatorio de la regla del arnés: leé la guía antes de empezar');\n");
  escribir(h, 'scripts/hooks/aviso-que-cambia.js', "console.log(`⚠️ disco: quedan ${n} GB libres`);\n");
  escribir(h, 'scripts/hooks/aviso-mudo.js', "if (algo) console.log('🔴 algo raro que nunca pasa en esta máquina');\n");
  escribir(h, 'scripts/hooks/un-freno.js', '');
  escribir(h, 'scripts/lib/existe.js', '');
  escribir(h, 'scripts/tests/a.test.js', "test('T1 el sello se arma igual', () => {});\ntest('T2 sólo en a', () => {});\n");
  escribir(h, 'skills/x/scripts/tests/b.test.js', "test('T1 el sello se arma igual', () => {});\ntest(\"T3 sólo en b\", () => {});\ntest('ok', () => {});\nconst f = \"test('T9 dentro de un texto, no cuenta', x)\";\n");
  escribir(h, 'scripts/tests/c.test.js', "test('ok', () => {});\nconst g = \"test('T9 dentro de un texto, no cuenta', x)\";\n");
  escribir(h, 'scripts/tests/fixtures/d/x.test.js', "test('T1 el sello se arma igual', () => {});\n");
  escribir(h, 'scripts/setup/datos.json', '{}');
  return h;
}

function casa(t) {
  const c = tmp(t, 'poda-casa-');
  const lineas = [];
  // 10 arranques en los últimos 30 días: el ruidoso habla en todos con el mismo texto; el del disco, con números distintos
  for (let i = 0; i < 10; i++) {
    lineas.push(renglon('s1', `arr-${i}`, i + 1, '🔔 recordatorio de la regla del arnés: leé la guía antes de empezar'));
    if (i < 4) lineas.push(renglon('s1', `arr-${i}`, i + 1, `⚠️ disco: quedan ${10 + i} GB libres`));
    // un aviso que trae una clave en su primer renglón (no lo reconoce ningún gancho): el informe nunca copia su texto
    if (i === 0) lineas.push(renglon('s1', `arr-${i}`, i + 1, `⚠️ token sk-ant-CLAVE-DE-PRUEBA-123 vencido en ${CASA_AJENA}`));
  }
  // uno viejo, fuera de la ventana de 90 días: no cuenta
  lineas.push(renglon('s0', 'viejo', 120, '🔴 algo raro que nunca pasa en esta máquina'));
  const transcripcion = escribir(c, '.claude/projects/-repo/s1.jsonl', `${lineas.join('\n')}\n`);
  // la fecha del archivo, la del informe: el guion no abre las transcripciones que no cambiaron en la ventana larga
  fs.utimesSync(transcripcion, new Date(AHORA - DIA), new Date(AHORA - DIA));
  // la memoria: una nota que nombra un archivo que ya no está, una RESUELTO y una sana
  escribir(c, '.claude/projects/-repo/memory/MEMORY.md', '- [Vieja](vieja.md) — x\n- [Resuelta](resuelta.md) — x\n- [Sana](sana.md) — x\n');
  escribir(c, '.claude/projects/-repo/memory/vieja.md', '---\nname: vieja\ndescription: usar scripts/lib/no-existe-mas.js\n---\nCorré `scripts/lib/no-existe-mas.js` antes.\n');
  escribir(c, '.claude/projects/-repo/memory/resuelta.md', '---\nname: resuelta\ndescription: RESUELTO por el #1782: ya anda\n---\nya está\n');
  escribir(c, '.claude/projects/-repo/memory/sana.md', '---\nname: sana\ndescription: usar scripts/lib/existe.js\n---\nVa `scripts/lib/existe.js` y `scripts/setup/datos.json`; un ejemplo: `skills/.../marker.js` o `scripts/tests/x.test.sh`.\n');
  // una nota que nombra un archivo del repo del proyecto (el que dicen sus transcripciones), no del arnés
  const repoDelProyecto = tmp(t, 'poda-repo-');
  escribir(repoDelProyecto, 'scripts/ci/solo-del-privado.js', '');
  escribir(c, '.claude/projects/-repo/memory/del-privado.md', '---\nname: del-privado\ndescription: x\n---\nCorré `scripts/ci/solo-del-privado.js`.\n');
  escribir(c, '.claude/projects/-repo/s2.jsonl', `${JSON.stringify({ type: 'user', sessionId: 's2', cwd: repoDelProyecto, timestamp: new Date(AHORA - DIA).toISOString() })}\n`);
  return c;
}

const escanear = (t) => {
  const P = require(TOOL);
  const harnessRoot = arbol(t);
  const home = casa(t);
  return { r: P.scan({ home, harnessRoot, now: AHORA }), home, harnessRoot, P };
};

// 🔴 Falla con: el guion que no existe, o que no propone el aviso que sale siempre igual
test('T1 avisos: el que sale con el mismo texto en casi todos los arranques es candidato por ruido; el que cambia, no', (t) => {
  const { r } = escanear(t);
  assert.strictEqual(r.avisos.arranques, 10);
  const de = (gancho) => r.avisos.grupos.find((g) => g.gancho === gancho);
  const ruidoso = de('aviso-ruidoso.js');
  assert.deepStrictEqual([ruidoso.veces, ruidoso.candidato], [10, 'da ruido']);
  const disco = de('aviso-que-cambia.js');
  assert.strictEqual(disco.veces, 4);
  assert.strictEqual(disco.candidato, null, 'cambia de texto y no sale siempre');
});

// 🔴 Falla con: el informe (o su JSON) con el texto de un aviso: un primer renglón puede traer una clave o una ruta
// personal (revisión de Codex del #2080). Lleva el nombre del gancho, o una huella si no se reconoce, y conteos
test('T1b avisos: el informe nunca lleva el texto de un aviso, ni la ruta personal de una nota', (t) => {
  const { r, P } = escanear(t);
  const todo = JSON.stringify(r) + P.render(r);
  for (const s of ['sk-ant-CLAVE', CASA_AJENA, 'recordatorio de la regla', 'quedan']) assert.ok(!todo.includes(s), s);
  const otro = r.avisos.grupos.find((g) => !g.gancho);
  assert.match(otro.huella, /^[0-9a-f]{10}$/);
  for (const m of r.memoria) assert.ok(!path.isAbsolute(m.nota), m.nota);
});

// 🔴 Falla con: la transcripción entera en memoria; leída por partes, un renglón que cruza dos partes llega entero
test('T1c las transcripciones se leen por partes: un renglón partido entre dos lecturas llega entero', (t) => {
  const P = require(TOOL);
  const f = escribir(tmp(t, 'poda-partes-'), 'x.jsonl', 'uno\nun renglón bastante más largo que la parte\n\ntres');
  assert.deepStrictEqual([...P.renglones(f, { parte: 7 })], ['uno', 'un renglón bastante más largo que la parte', '', 'tres']);
});

test('T2 avisos: el gancho de arranque que no habló en 90 días es candidato «no dispara»; los demás ganchos no cuentan', (t) => {
  const { r } = escanear(t);
  assert.deepStrictEqual(r.avisos.mudos, ['aviso-mudo.js']);
});

test('T3 memoria: una nota que nombra un archivo que ya no está, o marcada RESUELTO, es candidata; la sana no', (t) => {
  const { r } = escanear(t);
  const por = Object.fromEntries(r.memoria.map((m) => [path.basename(m.nota), m.motivo]));
  assert.match(por['vieja.md'], /scripts\/lib\/no-existe-mas\.js/);
  assert.match(por['resuelta.md'], /RESUELTO/);
  assert.ok(!('sana.md' in por), 'un .json que existe no se lee como un .js que falta');
  assert.ok(!('del-privado.md' in por), 'un archivo del repo del proyecto cuenta como existente');
});

test('T4 pruebas: el mismo nombre en dos archivos es candidato «otra lo cubre», con los dos lugares', (t) => {
  const { r } = escanear(t);
  // «ok» es genérico, lo de adentro de un texto no es una prueba, y los datos de prueba (fixtures/) no cuentan
  assert.deepStrictEqual(r.pruebas.map((p) => p.nombre), ['T1 el sello se arma igual']);
  assert.strictEqual(r.pruebas[0].nombre, 'T1 el sello se arma igual');
  assert.deepStrictEqual(r.pruebas[0].archivos.sort(), ['scripts/tests/a.test.js', 'skills/x/scripts/tests/b.test.js']);
});

test('T5 el informe: escribe sólo su archivo, dice la regla de decisión y no toca nada más', (t) => {
  const harnessRoot = arbol(t);
  const home = casa(t);
  const out = path.join(tmp(t, 'poda-out-'), 'poda.md');
  const antes = fs.readFileSync(path.join(home, '.claude/projects/-repo/memory/vieja.md'), 'utf8');
  const p = spawnSync(process.execPath, [TOOL, '--harness', harnessRoot, '--now', new Date(AHORA).toISOString(), '--out', out],
    { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
  assert.strictEqual(p.status, 0, p.stderr);
  const md = fs.readFileSync(out, 'utf8');
  for (const s of ['aviso-ruidoso.js', 'aviso-mudo.js', 'aproximado', 'no-existe-mas.js', 'T1 el sello se arma igual', 'decide el dueño']) assert.ok(md.includes(s), s);
  assert.strictEqual(fs.readFileSync(path.join(home, '.claude/projects/-repo/memory/vieja.md'), 'utf8'), antes, 'no borra ni cambia la nota');
  assert.ok(fs.existsSync(path.join(harnessRoot, 'scripts/hooks/aviso-mudo.js')), 'no saca el gancho');
});

// 🔴 Falla con: una celda que escapa la barra vertical pero no la invertida (alerta de CodeQL del #2080): «a\|b» quedaba
// «a\\|b», que el markdown lee como una barra invertida escapada seguida de un corte de columna
test('T6 las celdas del informe escapan primero la barra invertida y después la vertical', () => {
  const { celda } = require(TOOL);
  assert.strictEqual(celda('a\\|b'), 'a\\\\\\|b');
  assert.strictEqual(celda('c:\\x|y\nz'), 'c:\\\\x\\|y z');
});
