'use strict';
// prod-guard-stale-content.test.js — el freno de producción no juzga como borrado en Azure lo que un archivo ya tenía
// antes del comando.
//
// El caso: agregar pruebas con un heredoc a un `.test.js` del repo y correrlo con `node --test`, o volcar con
// `git show HEAD:…` la versión de HEAD sobre el mismo archivo y correrlo. El archivo de pruebas tiene un comando de
// borrado como DATO (una cadena que se le pasa a un clasificador), y el freno lee el contenido viejo de todo archivo que
// el comando escribe y corre. Correr ese mismo archivo sin escribirlo pasa: lo que ya estaba en el disco no lo protege el
// freno, y juzgarlo sólo porque el comando le agrega algo frena trabajo común.
// Lo que sigue frenado: un borrado que el programa le pasa al shell, aunque esté en el contenido viejo; un borrado
// escrito por el mismo comando que lo corre (heredoc, `node -e`); y todo guion de la carpeta temporal.
//
// 🔴 Este archivo no lleva ningún comando de borrado escrito: lo trae `fixtures/prod-guard-azure-delete.json`. El freno
//    instalado lee el contenido de los guiones que un comando escribe y corre.
// Los archivos de juguete van en una carpeta FUERA de la temporal (el freno lee siempre lo que corre desde ahí, así que
// ahí no se ve la diferencia): una carpeta nueva en la raíz de este repo, que se borra al terminar. Con el repo adentro
// de las carpetas del arnés en la casa (`~/.tycon`, `~/.claude`, `~/.codex`, o `TYCON_HOME`), como el clon que corre el
// instalador, no se escribe ahí y la suite se saltea diciéndolo.
// Correr: node --test scripts/tests/prod-guard-stale-content.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { sh } = require('./lib/shell-path.js');
const { makeRepoArea } = require('./lib/repo-test-area.js');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'prod-guard-azure-delete.json'), 'utf8'));
const BORRADO = FIX.family.block[0];                       // un borrado de grupo
const REST = FIX.family.block.find((c) => /rest -m /.test(c)); // un borrado por REST con -m

const CASAS_DEL_ARNES = ['.tycon', '.claude', '.codex'].map((d) => path.join(os.homedir(), d))
  .concat(process.env.TYCON_HOME && path.isAbsolute(process.env.TYCON_HOME) ? [process.env.TYCON_HOME] : []);
const raiz = path.resolve(ROOT);
// un repo en la carpeta temporal tampoco sirve: ahí el freno lee todo lo que corre y no se ve la diferencia
const enTemporal = /^(?:\/private)?\/(?:tmp|var\/tmp|var\/folders)\//i.test(raiz + path.sep) || /\/scratchpad\//i.test(raiz + path.sep)
  || (process.env.TMPDIR && (raiz + path.sep).toLowerCase().startsWith(path.resolve(process.env.TMPDIR).toLowerCase()));
const SALTEAR = (CASAS_DEL_ARNES.some((c) => raiz === path.resolve(c) || raiz.startsWith(path.resolve(c) + path.sep))
  && `NO MEDIDO — el repo vive en una carpeta del arnés de la casa (${raiz}): no escribo archivos de juguete ahí`)
  || (enTemporal && `NO MEDIDO — el repo vive en la carpeta temporal (${raiz}): ahí el freno lee todo y no se ve la diferencia`);
const CASA = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-content-casa-'));
// con el prefijo común de esas carpetas: la prueba que mira si la raíz de la copia quedó como estaba la saltea cuando
// las dos corren a la vez
const AREA = SALTEAR ? null : makeRepoArea(ROOT, 'prod-guard-stale-content');
test.after(() => {
  if (AREA) fs.rmSync(AREA, { recursive: true, force: true });
  fs.rmSync(CASA, { recursive: true, force: true });
});
// cada caso se saltea igual que la suite
const caso = (nombre, fn) => test(nombre, { skip: SALTEAR }, fn);

function corre(cmd) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ tool_name: 'Bash', hook_event_name: 'PreToolUse', cwd: AREA, session_id: 'stale-content', tool_input: { command: cmd } }),
    encoding: 'utf8', cwd: AREA, env: { ...process.env, ...fakeHomeEnv(CASA) },
  });
  const motivo = (String(r.stderr || '').split('\n').find((l) => /^Motivo:/.test(l)) || '').slice(0, 160);
  return { rc: r.status, motivo };
}
const escribir = (nombre, texto) => { const f = path.join(AREA, nombre); fs.writeFileSync(f, texto); return nombre; };

// un archivo de pruebas como el de la consulta vacía: el borrado es un dato que va a una función que no lo corre
const CON_DATO = [
  "const test = require('node:test');",
  "const assert = require('node:assert');",
  'const clase = (c) => (/ list\\b/.test(c) ? "consulta" : "otro");',
  "test('clasifica', () => {",
  `  for (const c of [${JSON.stringify(REST)}, ${JSON.stringify(BORRADO)}]) assert.strictEqual(clase(c), 'otro', c);`,
  '});',
  '',
].join('\n');
// el mismo archivo, pero el programa le pasa el borrado al shell
const CON_EJECUCION = `require('child_process').execSync(${JSON.stringify(BORRADO)});\n`;

// 🔴 Falla con: el freno lee el contenido viejo del archivo que el comando escribe y lo juzga entero como código que
//    borra en Azure, aunque el borrado sea una cadena que nadie corre.
caso('T1 StaleContent_AppendThenRun_DataStringPasses — agregar al archivo y correrlo con node --test', () => {
  const f = escribir('consulta.test.js', CON_DATO);
  assert.strictEqual(corre(sh`node --test ${f}`).rc, 0, 'correrlo sin escribirlo ya pasaba');
  const r = corre(sh`echo '// otra' >> ${f} && node --test ${f}`);
  assert.strictEqual(r.rc, 0, `agregar una línea y correrlo frenó: ${r.motivo}`);
});

caso('T2 StaleContent_HeredocAppendThenRun_DataStringPasses — el heredoc que agrega pruebas, seguido de node --test', () => {
  const f = escribir('heredoc.test.js', CON_DATO);
  const cuerpo = "test('otra', () => { assert.strictEqual(clase('gh pr list'), 'consulta'); });";
  const r = corre(sh`cat >> ${f} <<'EOF'\n${cuerpo}\nEOF\nnode --test ${f} 2>&1 | tail -5`);
  assert.strictEqual(r.rc, 0, `el heredoc que agrega pruebas frenó: ${r.motivo}`);
});

caso('T3 StaleContent_GitShowOverwriteThenRun_Passes — volcar la versión de HEAD sobre el archivo y correrlo', () => {
  const f = escribir('volcado.test.js', CON_DATO);
  const r = corre(sh`git show HEAD:${f} > ${f} && node --test ${f}`);
  assert.strictEqual(r.rc, 0, `el volcado de git show frenó: ${r.motivo}`);
  const r2 = corre(sh`cp ${f} ${f}.bak; git show HEAD:${f} > ${f}\nnode --test ${f}`);
  assert.strictEqual(r2.rc, 0, `el volcado en dos renglones frenó: ${r2.motivo}`);
});

// 🔴 Falla con: el arreglo deja de leer el contenido viejo, y un borrado que el programa sí le pasa al shell pasa.
caso('T4 StaleContent_ExecutedDeleteStillBlocks — el contenido viejo que le pasa el borrado al shell sigue frenado', () => {
  const f = escribir('borra.js', CON_EJECUCION);
  const r = corre(sh`echo '// otra' >> ${f} && node ${f}`);
  assert.strictEqual(r.rc, 2, 'el borrado que el programa corre pasó');
  assert.match(r.motivo, /Azure/);
  // lo agregado al archivo que ya tenía contenido inofensivo, con un heredoc, también: como código y como dato
  const inocente = escribir('inocente.js', "console.log('hola');\n");
  assert.strictEqual(corre(sh`cat >> ${inocente} <<'EOF'\n${CON_EJECUCION}EOF\nnode ${inocente}`).rc, 2, 'el borrado agregado con un heredoc pasó');
  const py = escribir('inocente.py', "print('hola')\n");
  assert.strictEqual(corre(sh`cat >> ${py} <<'EOF'\nimport os\nos.system(${JSON.stringify(BORRADO)})\nEOF\npython3 ${py}`).rc, 2, 'el borrado agregado a un .py pasó');
  assert.strictEqual(corre(sh`cat >> ${inocente} <<'EOF'\n${CON_DATO}EOF\nnode --test ${inocente}`).rc, 2, 'el borrado agregado como dato pasó');
});

caso('T5 WrittenByThisCommand_StillBlocks — lo que el mismo comando escribe y corre se juzga entero', () => {
  // como dato también: lo escrito por el comando es código nuevo, y la duda frena
  const conDato = corre(sh`cat >> ${escribir('nuevo.test.js', '')} <<'EOF'\n${CON_DATO}EOF\nnode --test nuevo.test.js`);
  assert.strictEqual(conDato.rc, 2, 'un borrado escrito por el mismo comando que lo corre pasó');
  const ejecutado = corre(sh`cat > corre.js <<'EOF'\n${CON_EJECUCION}EOF\nnode corre.js`);
  assert.strictEqual(ejecutado.rc, 2, 'un borrado escrito y corrido por el mismo comando pasó');
  // el mismo texto que ya estaba en el disco y el comando vuelve a escribir: lo escrito manda
  escribir('igual.js', CON_DATO);
  const igual = corre(sh`cat > igual.js <<'EOF'\n${CON_DATO}EOF\nnode igual.js`);
  assert.strictEqual(igual.rc, 2, 'volver a escribir el mismo texto que ya estaba lo dejó pasar');
  assert.strictEqual(corre(sh`node -e ${JSON.stringify(CON_EJECUCION.trim())}`).rc, 2, 'el código de node -e pasó');
});

caso('T6 TempFolder_Unchanged — un guion de la carpeta temporal se sigue leyendo entero', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-content-tmp-'));
  try {
    const f = path.join(d, 'dato.js');
    fs.writeFileSync(f, CON_DATO);
    assert.strictEqual(corre(sh`node ${f}`).rc, 2, 'el guion temporal con el borrado como dato pasó');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  // /var/tmp, y en la Mac la carpeta temporal escrita con mayúsculas, también: lo que el comando escribe ahí no es del repo.
  // Windows no tiene /var/tmp (node la leería en la unidad del repo, y el bash de Git no la monta)
  if (process.platform !== 'win32') {
    const v = fs.mkdtempSync(path.join('/var/tmp', 'stale-content-'));
    try {
      const f = path.join(v, 'dato.js');
      fs.writeFileSync(f, CON_DATO);
      assert.strictEqual(corre(sh`echo '// otra' >> ${f} && node ${f}`).rc, 2, 'el guion de /var/tmp con el borrado como dato pasó');
      if (process.platform === 'darwin') {
        const mayus = f.replace(/^\/var\/tmp\//, '/VAR/TMP/');
        assert.strictEqual(corre(sh`echo '// otra' >> ${mayus} && node ${mayus}`).rc, 2, 'la carpeta temporal en mayúsculas pasó');
      }
    } finally { fs.rmSync(v, { recursive: true, force: true }); }
  }
  // un enlace del repo que lleva a la carpeta temporal se lee como lo que es: un guion temporal
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-content-enlace-'));
  try {
    const destino = path.join(t, 'e.js');
    fs.writeFileSync(destino, CON_DATO);
    fs.symlinkSync(destino, path.join(AREA, 'enlace.js'));
    assert.strictEqual(corre("echo '// otra' >> enlace.js && node enlace.js").rc, 2, 'el enlace a un guion temporal pasó');
  } finally { fs.rmSync(t, { recursive: true, force: true }); }
});

// 🔴 Falla con: la marca de «lo que el archivo ya tenía» queda puesta cuando el mismo texto llega después por otra vía
//    (el código de un `node -e`), y la mención suelta deja de juzgarlo.
caso('T8 StaleContent_SameTextByAnotherWay_Blocks — el mismo texto del disco, corrido también como node -e, frena', () => {
  // el programa viene escrito en el fixture: la prueba no arma código con un valor
  const texto = FIX.stale_content.same_text_program;
  assert.ok(texto.includes(BORRADO), 'el programa del fixture no lleva el borrado de family.block[0]');
  assert.doesNotMatch(texto, /['\n]/, 'el programa del fixture va sin comillas simples ni salto: se pasa entre comillas simples a node -e');
  escribir('una-linea.js', texto);
  const r = corre(sh`echo '// otra' >> una-linea.js && node una-linea.js; node -e '${texto}'`);
  assert.strictEqual(r.rc, 2, 'el código de node -e, igual al contenido viejo del archivo, pasó');
});

caso('T7 Blocks_LeaveARecord — cada freno de borrado en Azure deja su línea en el registro de frenos', () => {
  const reg = path.join(CASA, '.claude', '.tycon-pipeline', 'frenos.jsonl');
  const otro = path.join(CASA, '.tycon', 'state', 'frenos.jsonl');
  const lineas = () => [reg, otro].flatMap((p) => { try { return fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } });
  const antes = lineas().length;
  assert.strictEqual(corre(sh`echo '// otra' >> ${escribir('reg.js', CON_EJECUCION)} && node reg.js`).rc, 2);
  const nuevas = lineas().slice(antes);
  assert.ok(nuevas.some((l) => l.freno === 'prod-access-guard' && l.regla === 'borrado-de-azure' && l.veredicto === 'bloqueo'),
    `no quedó la línea del freno: ${JSON.stringify(nuevas)}`);
});
