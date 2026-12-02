'use strict';
/**
 * bash-write-sed-variable.test.js — un `sed` que sólo lee, con una variable en su guion, no es una historia escrita.
 *
 * QUÉ CUIDA: comandos de uso diario que leen unas líneas con `sed -n "${n}p"` (el número de línea sale de un `grep -n`
 * del mismo comando) salían frenados como «HISTORIA ESCRITA POR CONSOLA», con la lista de todos los `.md` con forma de
 * historia de la carpeta del `cd`. El `sed` no escribe nada: el número de línea en una variable no es un guion que no se
 * pueda leer. Los cuatro comandos son los que frenaron en uso real (armar un archivo de firma, mirar una prueba, mirar
 * un guion, reemplazar un texto en un `.ps1`).
 * Y que lo que tiene que frenar siga frenando: un `sed` que cambia el estado de una historia con una variable en el
 * guion, y un `w` escrito a la vista hacia una historia.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-write-sed-variable.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));

const SID = 'sesion-sed-con-variable';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_STORY_SKILL_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
const HISTORIA = 'HISTORIA ESCRITA POR CONSOLA';
const EN_LUGAR = process.platform === 'darwin' ? "-i ''" : '-i';

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const raices = [];
test.after(() => { for (const r of raices) fs.rmSync(r, { recursive: true, force: true }); });

/** Una carpeta de trabajo con `.md` que tienen forma de historia (una plantilla y un ejemplo), sin ejecución abierta. */
function carpeta() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sed-variable-')));
  raices.push(raiz);
  const estado = path.join(raiz, 'estado');
  const lab = path.join(raiz, 'lab');
  const tmp = path.join(raiz, 'tmp');
  for (const d of [estado, tmp, path.join(lab, 'plantillas'), path.join(lab, 'scripts', 'tests')]) fs.mkdirSync(d, { recursive: true });
  const historia = '---\nstory: "9.1"\nstatus: ready-for-dev\n---\n\n# Story 9.1\n\nCuerpo.\n';
  fs.writeFileSync(path.join(lab, 'plantillas', 'template.md'), historia);
  fs.writeFileSync(path.join(lab, 's9001.md'), historia);
  fs.writeFileSync(path.join(lab, 'scripts', 'tests', 'guia.test.js'), "test('T10 Algo', () => {});\n");
  fs.writeFileSync(path.join(tmp, 'pendiente.txt'), 'hash: abc\nbash x.sh approve --entries []\n');
  fs.writeFileSync(path.join(tmp, 'win.ps1'), "FromBase64String('x')\n");
  return { estado, lab, tmp };
}

function juzgar(c, command) {
  return conEnv(ENV, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd: c.lab, tool_input: { command } }, { stateDir: c.estado }));
}

const frenaComoHistoria = (r) => Boolean(r && r.block && r.block.includes(HISTORIA));

// ── los cuatro comandos de uso real ──────────────────────────────────────────────────────────────────────────────────

test('SedN_NumeroDeLineaEnVariable_MirarUnaPrueba_NoEsHistoria', () => {
  const c = carpeta();
  const r = juzgar(c, `cd ${c.lab} && n=$(grep -n "T10 Algo" scripts/tests/guia.test.js | cut -d: -f1); sed -n "$n,$((n+28))p" scripts/tests/guia.test.js`);
  assert.ok(!frenaComoHistoria(r), `el sed sólo lee: ${r && r.block}`);
});

test('SedN_NumeroDeLineaEnVariable_ArchivoDeFirmaConTextoLargo_NoEsHistoria', () => {
  const c = carpeta();
  const texto = '# #100 — idioma del sitio (A1, A2; Sesión B, 28/11) — FIRMA DEL DUEÑO\\n#\\n'
    + `# Copia ${c.lab}, rama wt/A1-sitio-idioma, punta 1d79a2b22 sobre\\n# main 34f82060bf68 (la base fija de la firma). El último commit ya lleva las tres líneas.\\n#\\n`
    + '# Qué es: los rótulos de estado legibles en el tema claro. Cambia tres archivos que corren controles: scripts/site/tabs/findings.js,\\n'
    + '# scripts/site/texts.js y scripts/tools/office/page.js. Son textos y dibujo de página: nada decide si algo pasa o se frena.\\n#\\n'
    + '# CI: 20 de 20 en verde, CodeQL 0 en la punta y en el merge. La CI no pidió constancia (los controles de la base\\n'
    + '# pasaron en verde); el chequeo de firma igual nombra los tres archivos.\\n#\\n';
  const cmd = `T=${c.tmp}; F=${c.tmp}/firma.txt; L=$(grep -n "approve.*--entries" $T/pendiente.txt | head -1 | cut -d: -f1); `
    + `{ printf '${texto}'; grep "^hash:" $T/pendiente.txt | sed 's/^/# /'; printf '#\\n# El comando (base fija, con --entries):\\n'; `
    + `sed -n "\${L}p" $T/pendiente.txt | sed 's/^[^:]*): //'; } > $F; tail -1 $F | grep -o "approve --root '[^']*' --base '[^']*'" ; grep -o '"path":"[^"]*"' $F`;
  const r = juzgar(c, cmd);
  assert.ok(!frenaComoHistoria(r), `el comando escribe sólo el archivo de firma: ${r && r.block}`);
});

test('SedN_AritmeticaEnElGuion_MirarUnGuion_NoEsHistoria', () => {
  const c = carpeta();
  const r = juzgar(c, `cd ${c.lab} && N=$(grep -n "T10" scripts/tests/guia.test.js | cut -d: -f1); sed -n "$((N)),$((N+12))p" scripts/tests/guia.test.js | cut -c1-200`);
  assert.ok(!frenaComoHistoria(r), `el sed sólo lee: ${r && r.block}`);
});

test('SedEnLugar_VariableEnElReemplazo_SobreUnPs1_NoEsHistoria', () => {
  const c = carpeta();
  const r = juzgar(c, `cd ${c.lab} && B64=$(base64 < ${c.tmp}/pendiente.txt | tr -d '\\n'); sed ${EN_LUGAR} "s|FromBase64String('[^']*')|FromBase64String('$B64')|" ${c.tmp}/win.ps1`);
  assert.ok(!frenaComoHistoria(r), `el sed cambia sólo el .ps1 que nombra: ${r && r.block}`);
});

// ── lo que tiene que seguir frenando ─────────────────────────────────────────────────────────────────────────────────

test('SedEnLugar_VariableEnElGuion_SobreHistoria_Frena', () => {
  const c = carpeta();
  for (const cmd of [
    `X=done; cd ${c.lab} && sed ${EN_LUGAR} "s/ready-for-dev/$X/" s9001.md`,
    `X=done; cd ${c.lab} && sed ${EN_LUGAR} 's/ready-for-dev/'"$X"'/' s9001.md`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `un sed en el lugar sobre una historia frena: ${cmd}`);
});

test('SedN_HastaLaUltimaLinea_DolarEscapado_NoEsHistoria', () => {
  const c = carpeta();
  const r = juzgar(c, `cd ${c.lab} && n=3; sed -n "\${n},\\$p" scripts/tests/guia.test.js`);
  assert.ok(!frenaComoHistoria(r), `el \\$ es la última línea y el sed sólo lee: ${r && r.block}`);
});

test('SedN_WALaVistaHaciaHistoria_Frena — también con la última línea entre comillas simples', () => {
  const c = carpeta();
  for (const cmd of [
    `cd ${c.lab} && n=3; sed -n "\${n}w s9001.md" plantillas/template.md`,
    `cd ${c.lab} && sed -n '$w plantillas/template.md' scripts/tests/guia.test.js`,
    `cd ${c.lab} && sed -n '$W s9001.md' scripts/tests/guia.test.js`,
  ]) assert.ok(frenaComoHistoria(juzgar(c, cmd)), `un w a la vista hacia una historia frena: ${cmd}`);
});

// A314 · 🔴 Falla con: las direcciones de GNU sed `addr,+N` y `addr,~N` no se reconocen, el guion se toma como uno con
//    efectos, y un `sed -n` que sólo lee unas líneas frena como historia escrita, con la lista de los `.md` de la carpeta
//    del `cd`. Lo vio un agente que miraba el resultado de una edición con `sed -n '/patrón/,+3p'`.
test('A314 SedN_DireccionRelativaDeGnuSed_NoEsHistoria — `,+N`, `,~N` y `first~step` sólo leen', () => {
  const c = carpeta();
  for (const guion of ['2,+3p', '/x/,+3p', '2,~4p', '/x/,~4p', '0~3p', '1~2p', '/a/,+2{p}', '$!N;2,+1p']) {
    for (const sep of ['&&', ';']) {
      const cmd = `cd ${c.lab} ${sep} sed -n '${guion}' scripts/tests/guia.test.js`;
      const r = juzgar(c, cmd);
      assert.ok(!frenaComoHistoria(r), `${guion} (${sep}) sólo lee: ${r && r.block}`);
    }
  }
  // y el `w` sigue frenando, también detrás de una dirección relativa
  const w = juzgar(c, `cd ${c.lab} && sed -n '2,+3w s9001.md' scripts/tests/guia.test.js`);
  assert.ok(frenaComoHistoria(w), `un w hacia una historia frena: ${w && w.block}`);
});
