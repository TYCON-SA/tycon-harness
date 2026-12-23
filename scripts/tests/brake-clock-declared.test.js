'use strict';
// brake-clock-declared.test.js — la tabla de frenos dice el reloj de cada freno que corre con el reloj común (U10, del
// informe de unificación del 12/12: «un solo reloj para los guiones»).
//
// 🔴 POR QUÉ EXISTE. El reloj común de los frenos es skills/tycon-pipeline/scripts/lib/gate-clock.js (`vigilar`): el
// análisis corre en un hilo y, si no decide a tiempo, el freno lo dice y el comando no corre. La tabla de frenos
// (scripts/setup/hook-failure-policy.json, `reloj_propio_ms`) es lo que leen la matriz de fallas y la prueba que compara
// cada reloj con el corte de la herramienta. Al 12/12 seis frenos que ya corrían con el reloj común figuraban sin reloj
// (null): esa comparación no los miraba, y un timeout del instalador más corto que su reloj pasaba sin aviso.
//
// LA REGLA. Para cada freno de la tabla que es un guion de Node con `vigilar(`, `reloj_propio_ms` es el tope por defecto
// de su llamada, en milisegundos: el segundo argumento de `segundosDelReloj(…)`, 20 s si no lo lleva, o el del freno de
// escrituras (50 s) si la llamada no dice `segundos`.
//
// Correr: node --test scripts/tests/brake-clock-declared.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const POLICY = require(path.join(ROOT, 'scripts', 'setup', 'hook-failure-policy.json'));
const RELOJ = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'gate-clock.js'));

/** El guion de un renglón de la tabla, o null si no es de Node o no está en este repo. */
function guionDe(freno) {
  if (!/\.js$/.test(freno.guion)) return null;
  const candidatos = [];
  if (freno.spec && freno.spec.startsWith('@tcg:')) candidatos.push(path.join(ROOT, 'scripts', 'hooks', freno.spec.slice(5)));
  else if (freno.spec) candidatos.push(path.join(ROOT, 'skills', freno.spec));
  candidatos.push(path.join(ROOT, 'scripts', 'hooks', freno.guion));
  return candidatos.find((f) => fs.existsSync(f)) || null;
}

/** El tope por defecto del reloj común en el guion, en ms; null si el guion no corre con él. */
function relojDelGuion(texto) {
  const i = texto.search(/\bvigilar\(\s*\{/);
  if (i < 0) return null;
  const llamada = texto.slice(i, texto.indexOf('})', i) + 2);
  if (!/\bsegundos\s*:/.test(llamada)) return RELOJ.segundosDelFrenoDeEscrituras({}) * 1000;
  const m = /segundosDelReloj\([^,()]*(?:\([^()]*\))?[^,()]*(?:,\s*(\d+))?\s*\)/.exec(llamada);
  assert.ok(m, `no supe leer el tope de la llamada: ${llamada.slice(0, 200)}`);
  return (m[1] ? Number(m[1]) : RELOJ.segundosDelReloj(undefined)) * 1000;
}

// T1 FrenoConElRelojComun_DeclaraSuReloj
// 🔴 Falla con: un freno que corre con vigilar() y figura en la tabla sin reloj, o con otro.
test('T1 FrenoConElRelojComun_DeclaraSuReloj @U10 — la tabla dice el reloj de cada freno que corre con el reloj común', () => {
  const vistos = [];
  const mal = [];
  for (const freno of POLICY.frenos) {
    const f = guionDe(freno);
    if (!f) continue;
    const ms = relojDelGuion(fs.readFileSync(f, 'utf8'));
    if (ms === null) continue;
    vistos.push(freno.guion);
    if (freno.reloj_propio_ms !== ms) mal.push(`${freno.guion} (${freno.matcher || freno.evento}): la tabla dice ${freno.reloj_propio_ms}, corre con ${ms}`);
  }
  assert.ok(vistos.length >= 8, `pocos frenos con el reloj común: ${vistos.join(', ')}`);
  assert.deepStrictEqual(mal, [], `la tabla de frenos no dice su reloj:\n${mal.join('\n')}`);
});

// 🔴 Falla con: el freno del commit de vuelta a los 20 s de fábrica. En Windows cada pregunta a git es un proceso de unos
// 0,25 s, y el commit del cierre de una corrida larga tardaba 11 s o más: con 20 s no llegaba a decidir y el commit se
// cancelaba, cuatro veces seguidas (T-1266).
test('T1b FrenoDelCommit_RelojDeFabrica_EsCincuenta @fix-T-1266', () => {
  const guion = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-pre-commit.js');
  assert.strictEqual(relojDelGuion(fs.readFileSync(guion, 'utf8')), 50000);
});

// ── T-994: los frenos que quedaban fuera del reloj común ────────────────────────────────────────────────────────────
// U10 dejó afuera cuatro frenos de Node sin el reloj común (hook-pre-edit, on-advisor-cap, agile-pass-turn) o con uno
// propio de 60 s (public-push-guard), y dos de shell que corren con el reloj de 50 s pero figuraban sin reloj
// (engram-pre-commit.sh, test-scope-guard-pre.sh). Un freno sin reloj que se traba lo corta la herramienta a los 600 s,
// y entonces el comando corre sin mirar.

// Los de Node que quedan con su reloj propio, con su motivo. Uno nuevo sin reloj común no entra acá sin una razón.
const CON_RELOJ_PROPIO = {
  // la copia del freno de producción: cambiarla pide reinstalarlo con la contraseña del dueño (scripts/production/)
  'prod-access-guard.js': 'el freno de producción, instalado aparte',
};

// T2 FrenoDeNodeAntesDeLaHerramienta_CorreConElRelojComun
// 🔴 Falla con: un freno de Node de PreToolUse sin `vigilar(` (sin reloj, o con un reloj propio).
test('T2 FrenoDeNodeAntesDeLaHerramienta_CorreConElRelojComun @T-994 — todo freno de Node antes de la herramienta corre con el reloj común', () => {
  const sin = [];
  for (const freno of POLICY.frenos) {
    if (freno.evento !== 'PreToolUse' || CON_RELOJ_PROPIO[freno.guion]) continue;
    const f = guionDe(freno);
    if (!f) continue;
    if (relojDelGuion(fs.readFileSync(f, 'utf8')) === null) sin.push(`${freno.guion} (${freno.matcher})`);
  }
  assert.deepStrictEqual(sin, [], `frenos de Node sin el reloj común:\n${sin.join('\n')}`);
});

// T3 FrenoDeShell_DeclaraSuReloj
// 🔴 Falla con: un freno de shell que arma su reloj (`X_CLOCK_S="${TYCON_…_TIMEOUT_S:-50}"`) y figura en la tabla sin
// reloj, o con otro; o un freno de shell de PreToolUse sin reloj.
test('T3 FrenoDeShell_DeclaraSuReloj @T-994 — la tabla dice el reloj de cada freno de shell', () => {
  const mal = [];
  let vistos = 0;
  for (const freno of POLICY.frenos) {
    if (!/\.sh$/.test(freno.guion)) continue;
    const f = path.join(ROOT, 'scripts', 'hooks', freno.guion);
    if (!fs.existsSync(f)) continue;
    const m = /^[A-Z_]+_CLOCK_S="\$\{TYCON_[A-Z_]+_TIMEOUT_S:-(\d+)\}"$/m.exec(fs.readFileSync(f, 'utf8'));
    if (!m) { if (freno.evento === 'PreToolUse') mal.push(`${freno.guion}: sin reloj`); continue; }
    vistos += 1;
    if (freno.reloj_propio_ms !== Number(m[1]) * 1000) mal.push(`${freno.guion}: la tabla dice ${freno.reloj_propio_ms}, corre con ${Number(m[1]) * 1000}`);
  }
  assert.ok(vistos >= 2, 'pocos frenos de shell con reloj');
  assert.deepStrictEqual(mal, [], `la tabla de frenos no dice el reloj de los de shell:\n${mal.join('\n')}`);
});

// ── T-994: lo que el reloj común hace con los frenos que pasaron a él ─────────────────────────────────────────────
const { spawnSync } = require('child_process');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const CLOCK_SRC = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'gate-clock.js');

/**
 * Una casa de prueba con una carpeta de guiones: `archivos` ({ ruta: texto }) y el reloj común en lib/. Se borra al
 * terminar la prueba. Devuelve `{ dir, env }`.
 */
function carpeta(t, archivos) {
  const casa = casaDePrueba('t994');
  t.after(casa.limpiar);
  const dir = path.join(casa.dir, 'guiones');
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  fs.copyFileSync(CLOCK_SRC, path.join(dir, 'lib', 'gate-clock.js'));
  for (const [ruta, texto] of Object.entries(archivos)) fs.writeFileSync(path.join(dir, ruta), texto);
  return { dir, env: casa.env };
}
const correr = ({ dir, env }, guion, input, extra = {}) => {
  const r = spawnSync(process.execPath, [path.join(dir, guion)], { input, encoding: 'utf8', timeout: 30000, env: { ...env, ...extra } });
  return { code: r.status, err: r.stderr || '' };
};

// T4 RelojComun_AlVencer_DecideElFreno
// 🔴 Falla con: un `alVencer` que el reloj no consulta (frena siempre) o una entrada leída que el hilo no recibe.
test('T4 RelojComun_AlVencer_DecideElFreno @T-994 — al vencer, el freno decide; la entrada leída llega al hilo', (t) => {
  const guion = `const { isMainThread, workerData } = require('worker_threads');
if (isMainThread) {
  const raw = require('fs').readFileSync(0, 'utf8');
  require('./lib/gate-clock.js').vigilar({ archivo: __filename, entrada: raw, segundos: 1, nombre: 'prueba', que: 'la prueba',
    alVencer: () => (raw.includes('pasa') ? { codigo: 0, texto: 'pasó al vencer' } : null) });
  return;
}
if (workerData.entrada.includes('colgado')) for (;;) { /* colgado a propósito */ }
require('fs').writeSync(2, 'leí: ' + workerData.entrada + '\\n');
process.exit(workerData.entrada.includes('frena') ? 2 : 0);
`;
  const dir = carpeta(t, { 'g.js': guion });
  // stable-data: mide cuánto tarda en vencer el reloj del freno, no una fecha
  const t0 = Date.now();
  const pasa = correr(dir, 'g.js', 'colgado y pasa');
  assert.strictEqual(pasa.code, 0, pasa.err);
  assert.match(pasa.err, /pasó al vencer/);
  const frena = correr(dir, 'g.js', 'colgado');
  assert.strictEqual(frena.code, 2, frena.err);
  assert.match(frena.err, /no alcanzó a decidir/);
  assert.ok(Date.now() - t0 < 20000, 'vence a tiempo');
  const decide = correr(dir, 'g.js', 'frena');
  assert.strictEqual(decide.code, 2);
  assert.match(decide.err, /leí: frena/, 'el hilo recibe la entrada que leyó el freno');
});

// T5 AntesDeEditar_HiloCaidoOTrabado_LaEdicionNoPasa
// 🔴 Falla con: hook-pre-edit sin reloj (el despachador trabado lo corta la herramienta a los 600 s y la edición pasa), o
// con un hilo que se cae sin decidir y deja pasar.
test('T5 AntesDeEditar_HiloCaidoOTrabado_LaEdicionNoPasa @T-994 — los controles de antes de editar, trabados o caídos, frenan', (t) => {
  const pre = fs.readFileSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'hook-pre-edit.js'), 'utf8');
  const con = (cuerpo) => carpeta(t, { 'hook-pre-edit.js': pre, 'dispatch.js': `module.exports = { dispatch() { ${cuerpo} }, logDispatchFailure() {}, cerrarConsumos() {} };` });
  const evento = JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: '/tmp/x' } });
  const trabado = correr(con('for (;;) { /* trabado */ }'), 'hook-pre-edit.js', evento, { TYCON_PRE_EDIT_TIMEOUT_S: '1' });
  assert.strictEqual(trabado.code, 2, trabado.err);
  assert.match(trabado.err, /los controles de antes de editar no alcanzó a decidir|no alcanzó a decidir/);
  const caido = correr(con('process.exit(7);'), 'hook-pre-edit.js', evento);
  assert.strictEqual(caido.code, 2, caido.err);
  assert.match(caido.err, /se cayeron sin decidir/);
  const pasa = correr(con("require('fs').readFileSync(0); process.exit(0);"), 'hook-pre-edit.js', evento);
  assert.strictEqual(pasa.code, 0, pasa.err);
});

// T6 AntesDeEditar_AlVencer_DevuelveLaFirmaReservada
// 🔴 Falla con: el reloj que corta el despachador con una firma del dueño reservada y no la devuelve: el reintento dice
// «se perdió, firmala de nuevo». La firma y su reserva son las de verdad (owner-window.js), en una casa de prueba.
test('T6 AntesDeEditar_AlVencer_DevuelveLaFirmaReservada @T-994 — al vencer el reloj de antes de editar, la firma reservada vuelve', (t) => {
  const casa = casaDePrueba('t994-firma');
  t.after(casa.limpiar);
  // la forma del arnés: skills/tycon-pipeline/scripts con el freno, el reloj y un despachador de juguete, y scripts/lib
  const scripts = path.join(casa.dir, 'arnes', 'skills', 'tycon-pipeline', 'scripts');
  fs.mkdirSync(path.join(scripts, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(casa.dir, 'arnes', 'scripts'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'scripts', 'lib'), path.join(casa.dir, 'arnes', 'scripts', 'lib'));
  fs.copyFileSync(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'hook-pre-edit.js'), path.join(scripts, 'hook-pre-edit.js'));
  fs.copyFileSync(CLOCK_SRC, path.join(scripts, 'lib', 'gate-clock.js'));
  const ow = require(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'));
  const firma = ow.FIRMAS_DE_ARCHIVO ? ow.FIRMAS_DE_ARCHIVO[0] : 'ALLOW_DOD_EVIDENCE_WRITE';
  const archivo = path.join(casa.dir, 'evidencia.md');
  const constancia = ow.firmarArchivo({ firma, via: 'prueba', sesion: 'sesion-t994', archivo, casa: casa.home });
  // el despachador: abre los consumos como el de verdad, reserva la firma con owner-window y se traba
  fs.writeFileSync(path.join(scripts, 'dispatch.js'), `module.exports = { dispatch() {
  globalThis[Symbol.for('tycon.consumos-diferidos')] = [];
  const ow = require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'owner-window.js'))});
  const r = ow.consumirArchivo({ firma: ${JSON.stringify(firma)}, sesion: 'sesion-t994', archivo: ${JSON.stringify(archivo)}, casa: ${JSON.stringify(casa.home)} });
  if (!r.ok) { require('fs').writeSync(2, 'no reservó: ' + r.motivo + '\\n'); process.exit(0); }
  for (;;) { /* trabado con la firma reservada */ }
}, logDispatchFailure() {}, cerrarConsumos() {} };`);
  const r = spawnSync(process.execPath, [path.join(scripts, 'hook-pre-edit.js')], { input: JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: archivo } }),
    encoding: 'utf8', timeout: 30000, env: { ...casa.env, TYCON_PRE_EDIT_TIMEOUT_S: '1' } });
  assert.strictEqual(r.status, 2, r.stderr);
  assert.doesNotMatch(r.stderr, /no reservó/);
  assert.match(r.stderr, /no alcanzó a decidir/);
  assert.ok(fs.existsSync(constancia), `la firma volvió a su lugar (${r.stderr})`);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(constancia)).filter((n) => n.includes('.reservado-')), [], 'no queda reservada');
});

// T7 Publicacion_SinElRelojComun_FrenaEnSuTerreno
// 🔴 Falla con: public-push-guard sin el reloj común al lado que revisa sin reloj un `gh` que publica: colgado, la
// herramienta lo corta a los 600 s y el `gh` corre sin mirar.
test('T7 Publicacion_SinElRelojComun_FrenaEnSuTerreno @T-994 — sin el reloj común, el freno de publicación no revisa sin reloj lo que publica', (t) => {
  const { lab } = require('./lib/public-guard-lab.js');
  const L = lab(t);
  const colgado = L.roto('hang');
  fs.rmSync(path.join(path.dirname(colgado), '..', '..', 'skills'), { recursive: true, force: true });
  // la dirección del público sale de la lista del árbol: escrita acá, el control de la copia la frena
  const remoto = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'public-remotes.json'), 'utf8')).remotes[0];
  const publico = new URL(remoto).pathname.replace(/^\/+|\.git$|\/+$/g, '');
  const dentro = L.correr(L.evento(`gh pr create -R ${publico} --title t --body b`), { guion: colgado, timeout: 15000 });
  assert.strictEqual(dentro.code, 2, dentro.err);
  assert.match(dentro.err, /falta el reloj común/);
  const fuera = L.correr(L.evento('ls'), { guion: L.sola });
  assert.strictEqual(fuera.code, 0, fuera.err);
});

// ── T-1696: lo que hace el grupo con un freno que corta por tiempo ──────────────────────────────────────────────────
// Los que pasan su propio `alVencer` al reloj común, que puede contestar 0, con lo que dice la tabla de cada uno.
const DECIDEN_AL_VENCER = {
  // frena un `gh` que publica o un `push`, y deja pasar lo demás (onClockExpired)
  'public-push-guard.js': 'en-su-terreno',
};

// T8 FrenoConReloj_CortadoPorElGrupo_HaceLoMismoQueAlVencer
// 🔴 Falla con: un freno que al vencer su reloj sale 2 y que la tabla deja pasar cuando lo corta el grupo; uno nuevo que
// decide al vencer y no lo dice en la tabla; o un plazo del grupo más corto que el reloj del freno con su prórroga; o un
// freno de consola de la tabla que quedó afuera del grupo (los de una integración van sueltos).
test('T8 FrenoConReloj_CortadoPorElGrupo_HaceLoMismoQueAlVencer @fix-T-1696', () => {
  const tabla = require(path.join(ROOT, 'scripts', 'lib', 'pre-bash-group.js')).plazos();
  const { hooks } = require(path.join(ROOT, 'scripts', 'setup', 'hooks-list.json'));
  const lista = hooks.filter((h) => h.group === 'pre-bash' && h.effect === 'blocks');
  const deIntegracion = new Set(hooks.filter((h) => /^integration:/.test(h.when)).map((h) => h.spec));
  const deConsola = POLICY.frenos.filter((f) => f.spec && f.evento === 'PreToolUse' && new RegExp(`^(?:${f.matcher || '.*'})$`).test('Bash') && !deIntegracion.has(f.spec));
  assert.ok(deConsola.length > 0, 'la tabla no trae frenos de consola');
  assert.deepStrictEqual(lista.map((h) => h.spec).sort(), deConsola.map((f) => f.spec).sort(), 'el grupo trae los frenos de consola de la tabla, uno por uno');
  for (const h of lista) {
    const nombre = path.basename(h.spec).replace(/^@tcg:/, '');
    const freno = POLICY.frenos.find((f) => f.spec === h.spec && f.matcher === h.matcher);
    const f = nombre.endsWith('.sh') ? path.join(ROOT, 'scripts', 'hooks', nombre) : guionDe(freno);
    const texto = fs.readFileSync(f, 'utf8');
    const p = tabla.get(nombre);
    assert.ok(p && p.reloj, `${nombre}: la tabla dice su reloj`);
    assert.strictEqual(p.frenaAlVencer, DECIDEN_AL_VENCER[nombre] ?? true, `${nombre}: lo que hace cortado por el grupo`);
    if (/\balVencer\b/.test(texto)) assert.ok(nombre in DECIDEN_AL_VENCER, `${nombre}: decide al vencer su reloj y nadie dijo qué`);
    const extra = /_EXTRA_S=\$\(\( [A-Z_]+ \* (\d+) \)\)/.exec(texto);
    const reloj = freno.reloj_propio_ms * (1 + (extra ? Number(extra[1]) : 0));
    assert.ok(p.ms > reloj, `${nombre}: el grupo espera ${p.ms} ms y su reloj, con la prórroga, llega a ${reloj}`);
  }
});
