'use strict';

/**
 * startup-brief.test.js — el parte corto del arranque (scripts/lib/startup-brief.js): cada aviso de SessionStart dice una
 * línea por aviso y deja el texto entero en un archivo de la sesión; la vuelta atrás es por modelo, con
 * TYCON_STARTUP_BRIEF_FULL.
 *
 * Dos capas:
 *   · las funciones: el recorte, el orden por gravedad, las frases para el agente que no se pierden, la vuelta atrás;
 *   · un aviso de juguete como proceso, con un HOME de prueba: con modelo, una línea por aviso y el archivo; sin modelo,
 *     con el modelo vuelto atrás, en otro evento o con salida JSON, el texto entero como antes; el modelo de un arranque
 *     anterior vale para el que no lo trae; un aviso que no lee la entrada no se cuelga con la entrada abierta.
 *
 * Correr: node --test scripts/tests/startup-brief.test.js
 */
// stable-data: el modelo «de hace dos días» se arma contra la hora de ahora porque el aviso como proceso mide con ella.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const LIB = path.join(REPO, 'scripts', 'lib', 'startup-brief.js');
const SB = require(LIB);
const { stateDir } = require(path.join(REPO, 'scripts', 'setup', 'harness', 'tycon-home.js'));

const WIN = process.platform === 'win32';
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'startup-brief-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const LARGO = [
  '✅ tablero (2026-12-04): completo',
  '🔔 terminado sin cerrar en esta máquina (nada se cierra solo):',
  '  · story 4.15: terminó hace 1 h y sigue abierta',
  '  · 7 caminos cortos viejos, sin tocar hace más de 7 días',
  '🔴 dependencias: 14 deudas vencidas',
  '   Vencida = ya no ampara.',
  '   Decile a la persona en una línea que hay deudas vencidas.',
].join('\n');

test('T1 Brief_UnaLineaPorAviso — los renglones de la columna 0 salen, en orden de gravedad, con el detalle que entra en su línea', () => {
  const { lines, dropped } = SB.brief(LARGO);
  assert.deepStrictEqual(lines, [
    '🔴 dependencias: 14 deudas vencidas',
    'Decile a la persona en una línea que hay deudas vencidas.',
    '🔔 terminado sin cerrar en esta máquina (nada se cierra solo): story 4.15: terminó hace 1 h y sigue abierta · 7 caminos cortos viejos, sin tocar hace más de 7 días',
    '✅ tablero (2026-12-04): completo',
  ]);
  assert.strictEqual(dropped, true);
});

test('T2 Brief_SinDetalle — un aviso de una línea sale igual y no pide archivo', () => {
  const { lines, dropped } = SB.brief('✅ banco de controles nocturno: sin rojos\n');
  assert.deepStrictEqual(lines, ['✅ banco de controles nocturno: sin rojos']);
  assert.strictEqual(dropped, false);
});

test('T3 Brief_RecorteConservaLaFraseParaElAgente — un renglón largo se recorta y no pierde lo que se le pide al agente', () => {
  const largo = `🔔 TYCON — nombres viejos: ${'x '.repeat(200)}fin. Decile a la persona en una línea; no cambies de rama sin que te lo pida.`;
  const { lines, dropped } = SB.brief(largo);
  assert.strictEqual(lines.length, 1);
  assert.ok(lines[0].length < largo.length, 'se recortó');
  assert.ok(lines[0].includes('…'), 'dice que se recortó');
  assert.ok(lines[0].endsWith('Decile a la persona en una línea; no cambies de rama sin que te lo pida.'), lines[0]);
  assert.strictEqual(dropped, true);
});

test('T4 Brief_KeepMarcaUnRenglonDelDetalle — el consejo que el guion marca sale debajo de su aviso', () => {
  SB.keep('Coordiná con esa sesión antes de tocar git.');
  const { lines } = SB.brief('⚠️ session-guard: ya hay 1 otra sesión viva sobre este checkout (/r):\n   · sesión ab12\n   Coordiná con esa sesión antes de tocar git.\n');
  assert.deepStrictEqual(lines, ['⚠️ session-guard: ya hay 1 otra sesión viva sobre este checkout (/r): sesión ab12', 'Coordiná con esa sesión antes de tocar git.']);
});

test('T4b Brief_DetalleQueNoEntra_SeCuenta — el detalle que pasa el tope queda en el archivo y la línea dice cuántos', () => {
  const items = [1, 2, 3, 4, 5].map((i) => `  · carpeta ${i}: ${'archivo sin commitear '.repeat(3)}`).join('\n');
  const { lines, dropped } = SB.brief(`🔔 carpetas de trabajo con cambios sin commitear:\n${items}\n`);
  assert.strictEqual(lines.length, 1);
  assert.ok(lines[0].length <= SB.MAX_LINE + 30, lines[0]);
  assert.match(lines[0], /^🔔 carpetas de trabajo con cambios sin commitear: carpeta 1: .* · \d más en el detalle$/);
  assert.strictEqual(dropped, true);
});

test('T5 WantsFull_VueltaAtrasPorModelo — un pedazo del nombre, sin mayúsculas; «all» para todos; vacío, ninguno', () => {
  assert.strictEqual(SB.wantsFull('claude-haiku-5-5', 'haiku'), true);
  assert.strictEqual(SB.wantsFull('claude-sonnet-5-5', 'haiku, GPT-5'), false);
  assert.strictEqual(SB.wantsFull('gpt-5-codex', 'haiku, GPT-5'), true);
  assert.strictEqual(SB.wantsFull('claude-opus-5-5', 'all'), true);
  assert.strictEqual(SB.wantsFull('claude-opus-5-5', ''), false);
  assert.strictEqual(SB.wantsFull('claude-opus-5-5', undefined), false);
});

// ── el aviso de juguete como proceso ────────────────────────────────────────────────────────────────────────────────

function aviso(nombre, texto, { peek = false } = {}) {
  const f = path.join(tmp, `${nombre}.js`);
  fs.writeFileSync(f, [
    `require(${JSON.stringify(LIB)}).begin(__filename${peek ? ', { peek: true }' : ''});`,
    'const fs = require("fs");',
    peek ? '' : 'const ev = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); if (ev.hook_event_name === "Stop") { console.log("{\\"decision\\":\\"ok\\"}"); process.exit(0); }',
    `console.log(${JSON.stringify(texto)});`,
  ].join('\n'));
  return f;
}
let serial = 0;
function casa() {
  const home = path.join(tmp, `h${++serial}`);
  fs.mkdirSync(home, { recursive: true });
  return home;
}
function correr(file, home, evento, env = {}) {
  const e = { ...process.env, HOME: home, USERPROFILE: home, TYCON_CHROME: '0', ...env };
  delete e.TYCON_HOME;
  delete e.TYCON_STARTUP_BRIEF_FULL;
  Object.assign(e, env);
  return spawnSync(process.execPath, [file], { input: JSON.stringify(evento), encoding: 'utf8', env: e, timeout: 15000 });
}
const ARRANQUE = (extra = {}) => ({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'sesion-1', ...extra });

test('T6 Gancho_ConModelo_UnaLineaYArchivo — con el modelo en el evento sale el parte y el texto entero queda en el archivo', () => {
  const home = casa();
  const r = correr(aviso('largo', LARGO), home, ARRANQUE({ model: 'claude-sonnet-5-5' }));
  assert.strictEqual(r.status, 0, r.stderr);
  const archivo = path.join(stateDir(home), 'startup-brief', 'sesion-1', 'largo.md');
  const lineas = r.stdout.trim().split('\n');
  assert.strictEqual(lineas.length, 4, r.stdout);
  assert.ok(lineas[0].startsWith('🔴 dependencias: 14 deudas vencidas · detalle: ~'), lineas[0]);
  assert.ok(lineas[0].endsWith(path.join('startup-brief', 'sesion-1', 'largo.md')), lineas[0]);
  const entero = fs.readFileSync(archivo, 'utf8');
  assert.ok(entero.startsWith('## largo · '), entero);
  assert.ok(entero.includes('7 caminos cortos viejos, sin tocar hace más de 7 días'), 'el detalle quedó en el archivo');
});

test('T7 Gancho_SinModelo_TextoEntero — sin modelo conocido el aviso sale como antes', () => {
  const home = casa();
  const r = correr(aviso('largo2', LARGO), home, ARRANQUE());
  assert.strictEqual(r.stdout, `${LARGO}\n`);
  assert.strictEqual(fs.existsSync(path.join(stateDir(home), 'startup-brief', 'sesion-1')), false);
});

test('T8 Gancho_ModeloVueltoAtras_TextoEntero — TYCON_STARTUP_BRIEF_FULL con el modelo devuelve el texto entero', () => {
  const home = casa();
  const r = correr(aviso('largo3', LARGO), home, ARRANQUE({ model: 'claude-haiku-5-5' }), { TYCON_STARTUP_BRIEF_FULL: 'haiku' });
  assert.strictEqual(r.stdout, `${LARGO}\n`);
  const otro = correr(aviso('largo3b', LARGO), home, ARRANQUE({ model: 'claude-opus-5-5' }), { TYCON_STARTUP_BRIEF_FULL: 'haiku' });
  assert.strictEqual(otro.stdout.trim().split('\n').length, 4, 'a los demás modelos les sigue llegando el parte');
});

test('T9 Gancho_ModeloDelArranqueAnterior — después de /clear el evento no trae modelo y vale el último visto', () => {
  const home = casa();
  correr(aviso('primero', '✅ uno'), home, ARRANQUE({ model: 'claude-sonnet-5-5' }));
  const r = correr(aviso('largo4', LARGO), home, ARRANQUE({ source: 'clear', session_id: 'sesion-2' }));
  assert.strictEqual(r.stdout.trim().split('\n').length, 4, r.stdout);
  // de más de un día no vale
  const f = path.join(stateDir(home), 'startup-brief', 'last-model.json');
  fs.writeFileSync(f, JSON.stringify({ model: 'claude-sonnet-5-5', at: new Date(Date.now() - 2 * 86400 * 1000).toISOString() }));
  const viejo = correr(aviso('largo5', LARGO), home, ARRANQUE({ source: 'clear', session_id: 'sesion-3' }));
  assert.strictEqual(viejo.stdout, `${LARGO}\n`);
});

test('T10 Gancho_OtroEventoYJson_PasanEnteros — fuera del arranque, o con salida JSON, nada cambia', () => {
  const home = casa();
  const stop = correr(aviso('stop', LARGO), home, { hook_event_name: 'Stop', model: 'claude-sonnet-5-5' });
  assert.strictEqual(stop.stdout, '{"decision":"ok"}\n');
  const json = '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"a\\n  b"}}';
  const r = correr(aviso('json', json), home, ARRANQUE({ model: 'claude-sonnet-5-5' }));
  assert.strictEqual(r.stdout, `${json}\n`);
});

test('T11 Gancho_LaEntradaLlegaIgualAlGuion — el guion lee el evento entero después de begin', () => {
  const home = casa();
  const f = path.join(tmp, 'lee.js');
  fs.writeFileSync(f, `require(${JSON.stringify(LIB)}).begin(__filename);\nconst ev = JSON.parse(require("fs").readFileSync(0, "utf8"));\nconsole.log("✅ sesión " + ev.session_id + " · " + ev.source);\n`);
  const r = correr(f, home, ARRANQUE({ model: 'claude-sonnet-5-5' }));
  assert.strictEqual(r.stdout, '✅ sesión sesion-1 · startup\n');
});

test('T12 Gancho_SinLeerLaEntrada_Mira — un aviso que no lee la entrada arma el parte sin esperarla', { skip: WIN && 'sin /dev/stdin: en Windows ese aviso sale entero' }, () => {
  const home = casa();
  const r = correr(aviso('peek', LARGO, { peek: true }), home, ARRANQUE({ model: 'claude-sonnet-5-5' }));
  assert.strictEqual(r.stdout.trim().split('\n').length, 4, r.stdout);
});

test('T13 Gancho_EntradaAbierta_NoSeCuelga — con la entrada sin cerrar, el aviso que no la lee termina y sale entero', async () => {
  const home = casa();
  const f = aviso('abierta', LARGO, { peek: true });
  const e = { ...process.env, HOME: home, USERPROFILE: home };
  delete e.TYCON_HOME;
  const child = spawn(process.execPath, [f], { env: e, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const code = await new Promise((resolve) => {
    const t = setTimeout(() => { child.kill('SIGKILL'); resolve('colgado'); }, 10000);
    child.on('exit', (c) => { clearTimeout(t); resolve(c); });
  });
  assert.strictEqual(code, 0);
  assert.strictEqual(out, `${LARGO}\n`);
  child.stdin.destroy();
});

test('T14 Brief_ParrafoSigueASuTitulo — el párrafo en la columna 0 queda debajo de su título, también al ordenar', () => {
  const texto = [
    '🔔 aviso amarillo:', '  - detalle del amarillo', 'Volver: hacer lo del amarillo',
    '🔴 aviso rojo:', '  - detalle del rojo', 'Volver: hacer lo del rojo',
  ].join('\n');
  assert.deepStrictEqual(SB.brief(texto).lines, [
    '🔴 aviso rojo: detalle del rojo', 'Volver: hacer lo del rojo',
    '🔔 aviso amarillo: detalle del amarillo', 'Volver: hacer lo del amarillo',
  ]);
});

test('T15 Brief_FraseParaElAgenteQueElRecorteParte — si el corte cae adentro de la frase, la frase sale entera', () => {
  const frase = 'Decile a la persona en una línea que revise la rama antes de seguir con cualquier otra cosa del arnés.';
  const largo = `⚠️ ${'palabra '.repeat(24).trim()}. ${frase} ${'cola '.repeat(30)}`.trimEnd();
  const { lines } = SB.brief(largo);
  assert.ok(lines[0].includes(frase), lines[0]);
});

test('T16 Brief_TituloRepetido_SuDetalleNoCambiaDeAviso — lo que sigue a un título repetido es de ese título', () => {
  const { lines } = SB.brief('🔴 uno:\n  · a\n🟡 dos:\n  · b\n🔴 uno:\n  · c\n');
  assert.deepStrictEqual(lines, ['🔴 uno: a · c', '🟡 dos: b']);
});

test('T17 Gancho_EntradaTardia_ElGuionLaLeeEntera — el guion que lee el evento lo recibe aunque llegue y se cierre tarde', async () => {
  const home = casa();
  const f = path.join(tmp, 'tarde.js');
  fs.writeFileSync(f, `require(${JSON.stringify(LIB)}).begin(__filename);\nlet ev; try { ev = JSON.parse(require("fs").readFileSync(0, "utf8")); } catch (e) { console.log("FALLO " + e.code); process.exit(0); }\nconsole.log("✅ evento " + ev.session_id);\n`);
  const e = { ...process.env, HOME: home, USERPROFILE: home };
  delete e.TYCON_HOME;
  for (const [escribe, cierra] of [[0, 300], [300, 0]]) {
    const child = spawn(process.execPath, [f], { env: e, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    const done = new Promise((resolve) => child.on('exit', resolve));
    const ev = JSON.stringify(ARRANQUE({ model: 'claude-sonnet-5-5', session_id: `tarde-${escribe}` }));
    await new Promise((r) => setTimeout(r, escribe));
    child.stdin.write(ev);
    await new Promise((r) => setTimeout(r, cierra));
    child.stdin.end();
    await done;
    assert.strictEqual(out, `✅ evento tarde-${escribe}\n`, `escribe a ${escribe} ms, cierra a ${cierra} ms`);
  }
});

test('T18 Gancho_ModeloPorCarpeta — después de /clear vale el modelo visto en la misma carpeta, no el de otra', () => {
  const home = casa();
  correr(aviso('m1', '✅ uno'), home, ARRANQUE({ model: 'claude-sonnet-5-5', cwd: '/repo/a' }));
  correr(aviso('m2', '✅ dos'), home, ARRANQUE({ model: 'claude-haiku-5-5', cwd: '/repo/b', session_id: 's-b' }));
  const a = correr(aviso('m3', LARGO), home, ARRANQUE({ source: 'clear', cwd: '/repo/a', session_id: 's-a2' }), { TYCON_STARTUP_BRIEF_FULL: 'haiku' });
  assert.strictEqual(a.stdout.trim().split('\n').length, 4, 'en /repo/a vale sonnet: parte corto');
  const b = correr(aviso('m4', LARGO), home, ARRANQUE({ source: 'clear', cwd: '/repo/b', session_id: 's-b2' }), { TYCON_STARTUP_BRIEF_FULL: 'haiku' });
  assert.strictEqual(b.stdout, `${LARGO}\n`, 'en /repo/b vale haiku, vuelto atrás: entero');
});

test('T19 Brief_AccionesYComandosNoSePierden — un renglón del detalle que pide algo o trae el comando sale entero', () => {
  const texto = [
    '⚠️ freno de producción: falta en esta máquina',
    '   Instalalo (pide tu contraseña del Mac, una vez): open "/opt/acme/instalar.pkg"',
    '   · servidor-a: declarado hace 3 días',
    '🔔 retro-pending: 2 merges sin su retrospectiva. Lanzá el latido por cada uno (node "/x/scripts/metrics/retro-heartbeat.js" --repo "/x/repo" --merge 3f2a9c1d7b). ' + 'relleno '.repeat(30),
  ].join('\n');
  const { lines } = SB.brief(texto);
  assert.ok(lines.includes('Instalalo (pide tu contraseña del Mac, una vez): open "/opt/acme/instalar.pkg"'), lines.join('\n'));
  assert.ok(lines.some((l) => l.includes('--merge 3f2a9c1d7b).')), 'el comando del latido sale entero, con su punto de .js adentro');
  assert.ok(!lines.some((l) => l.includes('servidor-a')), 'el dato sin acción queda en el archivo');
});

test('T20 Brief_GravedadDelDetalle — un aviso con un rojo en su detalle sube, y el rojo entra primero en la línea', () => {
  const texto = '✅ tablero: completo\n🧠 memoria — revisión diaria:\n  · 🟡 dos nombres para un repo\n  · 🔴 300 observaciones sin exportar\n';
  assert.deepStrictEqual(SB.brief(texto).lines, [
    '🧠 memoria — revisión diaria: 🔴 300 observaciones sin exportar · 🟡 dos nombres para un repo',
    '✅ tablero: completo',
  ]);
});
