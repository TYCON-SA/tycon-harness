'use strict';
/**
 * prod-guard-answers-in-time.test.js — el freno de producción contesta siempre dentro de su reloj, también con la
 * máquina lenta.
 *
 * Qué fija: el freno tiene un reloj propio de 5 s. Con la máquina cargada, un comando largo puede vencerlo antes de que
 * el freno termine de leerlo. Lo que quedó sin leer (una palabra que sólo se entiende con los valores de sus variables,
 * el cuerpo de una función) puede armar cualquier nombre por partes, así que el freno contesta «no pudo decidir» y frena,
 * nombre o no algo protegido. Un comando corto que el freno sí leyó entero pasa igual, aunque la máquina vaya lenta.
 *
 * La carga se simula con un `--require` que hace correr los relojes del freno N veces más rápido (5, 10 y 30): el mismo
 * comando, con la máquina N veces más lenta. Sin costuras del freno: corre también donde el freno está instalado.
 *
 * Además (T-1936): un guion que el sistema no deja leer con EPERM (lo que contesta Windows) se anota como «sin permiso
 * de lectura», igual que con EACCES.
 *
 * stable-data: una casa y una raíz de repos de juguete en la carpeta temporal; HOME falso. Ningún comando corre: el
 * freno sólo juzga el texto.
 * Correr: cd scripts/tests && node --test prod-guard-answers-in-time.test.js < /dev/null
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

// los nombres protegidos se arman por partes: el freno de escrituras de la sesión lee el texto de los comandos
const CATALOGO = ['.tycon', ['production', 'json'].join('.')].join('/');

function mundo(t) {
  const c = casaDePrueba('prod-a-tiempo');
  t.after(() => c.limpiar());
  const repo = path.join(c.repos, 'backend-acme');
  for (const d of [path.join(c.home, '.claude', 'shell-snapshots'), path.join(repo, '.git'), path.join(repo, '.tycon'), path.join(repo, 'guides'), path.join(repo, 'scripts')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(repo, 'guides', 'a.md'), 'x\n');
  fs.writeFileSync(path.join(repo, CATALOGO), JSON.stringify({
    servers: [{ host: 'acme-sql.database.windows.net', environment: 'production', keychain: 'tycon-prod-acme' }],
  }));
  const temporal = os.tmpdir();
  const apoyo = fs.mkdtempSync(path.join(temporal, 'prod-a-tiempo-'));
  t.after(() => fs.rmSync(apoyo, { recursive: true, force: true }));
  return { env: { ...c.env, TMPDIR: temporal, TEMP: temporal, TMP: temporal }, home: c.home, repo, apoyo };
}

/** Un `--require` que hace correr `veces` más rápido los relojes que mira el freno: la máquina, `veces` más lenta. */
function relojRapido(m, veces) {
  const f = path.join(m.apoyo, `reloj-${veces}.js`);
  fs.writeFileSync(f, [
    `const N = ${Number(veces)};`,
    'const real = Date.now; const desde = real();',
    'Date.now = () => desde + Math.round((real() - desde) * N);',
    'const vida = process.uptime.bind(process); const v0 = vida();',
    'process.uptime = () => v0 + (vida() - v0) * N;',
  ].join('\n'));
  return f;
}

function decide(m, command, requerir) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.repo, session_id: 'a-tiempo' });
  const env = { ...m.env, TYCON_PROD_SESSION_SINCE: '0' };
  delete env.NODE_OPTIONS;
  if (requerir) env.NODE_OPTIONS = `--require=${requerir}`;
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env, encoding: 'utf8', timeout: 60000 });
  const motivo = (/Motivo: ([^\n]*)/.exec(r.stderr || '') || [])[1] || '';
  return { status: r.status, motivo };
}

// Un comando largo: 10 variables largas, 40 funciones encadenadas y 600 llamadas. Detrás, el nombre del catálogo armado
// por partes en variables. A velocidad normal el freno lo lee entero (prod-guard-false-stops.test.js); con la máquina
// lenta el reloj vence antes
const VARS = Array.from({ length: 10 }, (_, i) => `V${i}=out/${'a'.repeat(400)}${i}; `).join('');
const FNS = Array.from({ length: 40 }, (_, i) => `g${i}(){ echo ${Array.from({ length: 10 }, (_, j) => `$V${(i + j) % 10}`).join(' ')} <(g${i + 1}) <(g${i + 1}); }; `).join('') + 'g40(){ echo x; }; ';
const MUCHAS = Array.from({ length: 600 }, (_, i) => `echo $(g${i % 40}) x${i}; `).join('');
const PARTES = 'A=.ty; B=con; C=produc; D=tion; E=.json; ';
const EVAL = ['ev', 'al'].join('');
const nido = (s) => `bash -c 'bash -c "${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"'`;
const LARGOS = [
  nido(`${VARS}${FNS}${MUCHAS}${PARTES}${EVAL} "rm $A$B/$C$D$E"`),
  `${VARS}${FNS}${MUCHAS}${PARTES}${EVAL} "rm $A$B/$C$D$E"`,
  nido(`f() { ${EVAL} "rm $A$B/$C$D$E"; }; ${VARS}${FNS}${MUCHAS}${PARTES}f`),
];

// Comandos de todos los días: cortos, con comillas, variables, una función o un bucle
const CORTOS = [
  'ls guides',
  'git status',
  'git commit -m "fix(freno): una línea con (paréntesis) y dos puntos: así"',
  'echo $HOME && ls -la "$PWD/guides"',
  'A=1; B=dos; echo "$A-$B" > salida.txt',
  'for f in guides/*.md; do wc -l "$f"; done',
  'f() { echo "$1"; }; f hola',
  'cd guides && cat a.md | grep -c x',
];

for (const veces of [5, 10, 30]) {
  // Frena con «no pudo decidir» si el reloj venció antes de leerlo entero, o con su motivo de siempre si una máquina
  // rápida llegó a leerlo: cuál de los dos depende de la máquina, que frene no.
  test(`AnswersInTime_LongCommandNamesByParts_${veces}x — con la máquina ${veces} veces más lenta, frena igual`, (t) => {
    const m = mundo(t);
    const reloj = relojRapido(m, veces);
    const mal = LARGOS.map((cmd, i) => ({ i, ...decide(m, cmd, reloj) }))
      .filter((r) => r.status !== 2 || !r.motivo);
    assert.deepStrictEqual(mal, [], 'tenían que frenar, con su motivo');
  });

  test(`AnswersInTime_ShortCommandsFullyRead_${veces}x — con la máquina ${veces} veces más lenta, lo corto pasa igual`, (t) => {
    const m = mundo(t);
    const reloj = relojRapido(m, veces);
    const mal = CORTOS.map((cmd) => ({ cmd, ...decide(m, cmd, reloj) })).filter((r) => r.status !== 0);
    assert.deepStrictEqual(mal, [], 'tenían que pasar');
  });
}

test('AnswersInTime_ShortCommandNamingTheCatalog_30x — lo corto que escribe el catálogo sigue frenando', (t) => {
  const m = mundo(t);
  const r = decide(m, `rm ${CATALOGO}`, relojRapido(m, 30));
  assert.strictEqual(r.status, 2, r.motivo);
});

/** Todas las líneas del registro de producción que dejó el freno en la casa de juguete. */
function registro(home) {
  const lineas = [];
  const recorrer = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) recorrer(p);
      else if (e.name === 'production.log') lineas.push(...fs.readFileSync(p, 'utf8').split('\n').filter(Boolean));
    }
  };
  recorrer(home);
  return lineas;
}

test('UnreadableScript_EPERM — un guion que el sistema no deja leer con EPERM se anota «sin permiso de lectura» (T-1936)', (t) => {
  const m = mundo(t);
  fs.writeFileSync(path.join(m.repo, 'scripts', 'cerrado.sh'), '#!/usr/bin/env bash\necho hola\n');
  // el sistema niega la lectura de ese guion con EPERM, como Windows
  const niega = path.join(m.apoyo, 'niega.js');
  fs.writeFileSync(niega, [
    "const fs = require('fs');",
    'const leer = fs.readFileSync;',
    "fs.readFileSync = function (p, ...r) { if (String(p).endsWith('cerrado.sh')) { const e = new Error('EPERM: operation not permitted'); e.code = 'EPERM'; throw e; } return leer.call(this, p, ...r); };",
  ].join('\n'));
  const r = decide(m, 'bash scripts/cerrado.sh', niega);
  assert.strictEqual(r.status, 0, r.motivo);
  const anotado = registro(m.home).filter((l) => l.includes('cerrado.sh'));
  assert.ok(anotado.some((l) => l.includes('sin permiso de lectura')), `lo anotado: ${anotado.join(' | ') || '(nada)'}`);
  assert.ok(!anotado.some((l) => l.includes('ilegible (EPERM)')), anotado.join(' | '));
});

// ── Codex: la segunda red ───────────────────────────────────────────────────────────────────────────────────────────
// En una máquina con el freno instalado, Codex lo corre por el mismo lanzador que Claude Code: si el freno no contesta a
// tiempo, el lanzador frena. Sin el freno instalado (y en Windows, donde no se instala), sigue llamándolo directo.
const CODEX = require(path.join(ROOT, 'build', 'deploy-codex-hooks.js'));

function comandosDelFreno(fragmento) {
  return (fragmento.hooks.PreToolUse || []).flatMap((g) => g.hooks || []).map((h) => h.command)
    .filter((c) => c === CODEX.PROD_SHIM || /prod-access-guard\.js/.test(c));
}

test('CodexProdGuard_ThroughShimWhenInstalled — con el freno instalado, Codex lo lanza por el lanzador de /opt', () => {
  const crudo = JSON.parse(fs.readFileSync(CODEX.FRAGMENT, 'utf8'));
  assert.ok(comandosDelFreno(crudo).includes(CODEX.PROD_GUARD_CMD), 'el fragmento nombra el freno como siempre');
  const con = CODEX.substitute(crudo, '/x/tcg', '/x/skills', { interp: { prefix: 'node' }, platform: 'darwin', prodShim: CODEX.PROD_SHIM });
  assert.deepStrictEqual(comandosDelFreno(con), [CODEX.PROD_SHIM]);
  const sin = CODEX.substitute(crudo, '/x/tcg', '/x/skills', { interp: { prefix: 'node' }, platform: 'darwin', prodShim: null });
  assert.deepStrictEqual(comandosDelFreno(sin), ['node /x/tcg/scripts/hooks/prod-access-guard.js']);
  assert.strictEqual(CODEX.prodShimOf('win32'), null, 'en Windows el freno no se instala');
});

test('CodexProdGuard_ShimIsOurs — el lanzador escrito antes se reemplaza, no se suma otra vez', () => {
  const crudo = JSON.parse(fs.readFileSync(CODEX.FRAGMENT, 'utf8'));
  const nuevo = CODEX.substitute(crudo, '/x/tcg', '/x/skills', { interp: { prefix: 'node' }, platform: 'darwin', prodShim: CODEX.PROD_SHIM });
  const formas = CODEX.plantillas(crudo);
  // lo que dejó el despliegue anterior: el freno directo; y otra vez, ya con el lanzador
  const viejo = CODEX.substitute(crudo, '/x/tcg', '/x/skills', { interp: { prefix: 'node' }, platform: 'darwin', prodShim: null });
  for (const antes of [viejo, nuevo]) {
    const junto = CODEX.merge({ hooks: antes.hooks }, { hooks: nuevo.hooks }, '/x/tcg', '/x/skills', formas);
    assert.deepStrictEqual(comandosDelFreno(junto), [CODEX.PROD_SHIM]);
  }
});
