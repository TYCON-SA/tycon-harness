'use strict';
// one-step-name.test.js — la revisión a fondo se llama igual en todo lo que lee una persona, con los modos de trabajo
// prendidos o apagados, y los registros guardados con el nombre viejo se siguen reconociendo.
//
// stable-data: sin red ni reloj; lee los textos de este árbol y arma su corrida de juguete en una carpeta temporal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const NAME = 'Revisión a fondo';
const OLD_NAME = /Pases? adversarial(?:es)?/;
// donde el nombre viejo se queda: la oficina recibe fotos de máquinas con una versión anterior, que lo mandan así
const KEEPS_OLD_NAME = new Set(['scripts/tools/office.js', 'scripts/tools/office/page.js']);
// en el sitio y en el tablero de la noche, tampoco en minúscula: ahí todo lo lee una persona. La frase de Hallazgos queda
// hasta que cambie el título de su causa, que se guarda por nombre; `_note` es de quien mantiene el archivo
const SCREENS = /^scripts\/(?:site|nightly\/dashboard)\/|^scripts\/lib\/org-config\.js$/;
const NOT_YET = /'mant\.como\.sinAdversarial'|"_note"/;
const SKIPPED_FOLDERS =new Set(['tests', 'node_modules', 'controls-bench']);

/** Los programas y los datos de una carpeta, con su ruta desde la raíz y sin las pruebas. */
function sources(folder) {
  return fs.readdirSync(path.join(ROOT, folder), { withFileTypes: true }).flatMap((e) => {
    const rel = `${folder}/${e.name}`;
    if (e.isDirectory()) return SKIPPED_FOLDERS.has(e.name) ? [] : sources(rel);
    return e.isFile() && /\.(?:js|mjs|json|sh)$/.test(e.name) ? [rel] : [];
  });
}

test('Pasos_UnSoloNombreParaElDev — el paso, el modo, el cartel, el sitio y los avisos dicen «Revisión a fondo», y ningún programa muestra el nombre viejo', async () => {
  // 🔴 rojo: el paso se llama de una forma en el cartel y de otra en el cuadro del modo.
  const { STEPS, stepName } = require(path.join(LIB, 'steps.js'));
  const step = STEPS.find((s) => s.id === 'adversarial-pass');
  assert.deepEqual([step.name, step.mode.name, stepName('adversarial-pass'), stepName('5b')], [NAME, NAME, NAME, NAME]);
  const sign = await import(pathToFileURL(path.join(ROOT, 'mods', 'harness-mods', 'hooks', 'steps.mjs')).href);
  assert.equal(sign.STEPS.find((s) => s.id === 'adversarial-pass').name, NAME, 'el cartel');

  const shown = [];
  for (const rel of ['skills/tycon-pipeline', 'scripts', 'mods'].flatMap(sources)) {
    if (KEEPS_OLD_NAME.has(rel)) continue;
    const anyCase = SCREENS.test(rel) ? new RegExp(OLD_NAME, 'i') : OLD_NAME;
    fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n').forEach((line, i) => {
      if (anyCase.test(line) && !NOT_YET.test(line) &&!/^\s*(?:\/\/|\/?\*|#)/.test(line)) shown.push(`${rel}:${i + 1}`);
    });
  }
  assert.deepEqual(shown, [], 'renglones que todavía muestran el nombre viejo');
});

test('Pasos_ElModoYLasPantallas_MismoNombre — cada paso se llama igual en los modos de trabajo y en las pantallas', () => {
  // 🔴 rojo: el cuadro del modo dice «Programar» y el cartel, del mismo paso, dice «Implementar».
  const { STEPS } = require(path.join(LIB, 'steps.js'));
  const inModes = STEPS.filter((s) => s.mode);
  assert.ok(inModes.length >= 10, `un modo tiene ${inModes.length} pasos: con tan pocos, esto no mide nada`);
  assert.deepEqual(inModes.map((s) => [s.id, s.mode.name]), inModes.map((s) => [s.id, s.name]));
});

test('NombreViejo_EnLoGuardado_SeSigueReconociendo — un hallazgo firmado «pase adversarial» y la foto de otra versión', () => {
  // 🔴 rojo: al cambiar el nombre, el portón o la oficina dejan de entender lo que ya estaba guardado.
  const gate = require(path.join(ROOT, 'scripts', 'ci', 'tycon-ci-gate.js'));
  const roster = require(path.join(LIB, 'review-roster.js'));
  for (const signer of ['pase adversarial', 'pase adversarial (5b, opus)']) {
    assert.ok(roster.esFuenteSintetica(signer), `los revisores: ${signer}`);
    assert.ok(gate.FUENTES_SINTETICAS.some((re) => re.test(signer)), `el portón de la CI: ${signer}`);
  }

  // el renglón del paso cruza los hallazgos guardados por su firma: cerrado con la firma vieja, cuenta como cerrado
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'one-step-name-'));
  try {
    const runDir = path.join(base, 'repo', '.advisors', 'pipeline-runs', '9.9-20261116100000');
    const stateDir = path.join(base, 'state');
    for (const d of [runDir, stateDir]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(runDir, 'step-05b-adversarial.json'), JSON.stringify({ confirmed: [{ file: 'lib/a.js', line: 3, summary: 'el borde' }] }));
    const line = (disposition) => {
      fs.writeFileSync(path.join(runDir, 'findings.json'), JSON.stringify([{ rule_id: 'ADV-BUG', severity: 'CRITICAL', advisor: 'pase adversarial', file: 'lib/a.js', disposition }]));
      const marker = { storyId: '9.9', sessionId: 'sid-1', repoPath: path.join(base, 'repo'), runDir, startedAt: '2026-11-16T10:00:00.000Z', stepScheme: 2,
        stepsCompleted: ['start', 'reviewers'], stepsPending: ['findings', 'prepare-commit'], stepTimings: {}, iterations: {}, checks: {}, deepReviewDone: true,
        adversarialPasses: [{ tipo: '5b', confirmados: 1 }] };
      return require(path.join(LIB, 'run-lines.js')).lines({ marker, runDir, stateDir, gatesLog: [] }).find((l) => l.id === 'adversarial-pass').text;
    };
    assert.equal(line('open'), `✗ ${NAME} — el borde`);
    assert.match(line('fixed'), new RegExp(`^✓ ${NAME} — 1 hallazgo`));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }

  const { buildOffice } = require(path.join(ROOT, 'scripts', 'tools', 'office.js'));
  const { NOW, wip, byName, sessionFile } = require('./lib/office-fixtures.js');
  for (const name of [NAME, 'Pase adversarial']) {
    const file = sessionFile('t', { name: 'Tero', tool: 'codex', step: name, sentence: `Va por el paso «${name}».`, busy: true });
    const { data } = buildOffice({ wip: wip([]), sessionFiles: [file], runningAgents: new Map([['t', { codex: 2, claude: 0 }]]), nowMs: NOW });
    assert.equal(byName(data, 'Tero').agentesAhora, '2 agentes revisando', `la tarjeta de la oficina: ${name}`);
    assert.equal(data.flujo.cajas.find((c) => c.id === 'revisar').cantidad, 1, `el flujo de la oficina: ${name}`);
  }
  const page = fs.readFileSync(path.join(ROOT, 'scripts', 'tools', 'office', 'page.js'), 'utf8');
  for (const name of [NAME, 'Pase adversarial']) assert.ok(page.includes(`"${name}":"Adversarial pass"`), `la oficina en inglés: ${name}`);
});
