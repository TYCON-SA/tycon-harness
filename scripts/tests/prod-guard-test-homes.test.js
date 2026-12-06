'use strict';
/**
 * prod-guard-test-homes.test.js — el freno de producción no toma como escritura lo que no toca producción: copiar a una
 * casa de prueba en la carpeta temporal, o un programa de python o node que sólo LEE el índice. Lo que escribe el
 * catálogo, el índice o la memoria de verdad (en la casa, o en un repo aunque viva en la carpeta temporal) sigue
 * frenando. Casos reales: un `cp` a `<casa de prueba>/.tycon/` y un `python3 -c` que leía el índice, los dos frenados
 * con «ESCRIBE».
 *
 * stable-data: casas y repos de juguete en la carpeta temporal; HOME falso. Los nombres protegidos se arman por partes.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const T = ['.', 'tycon'].join('');
const IDX = ['production', 'index'].join('-') + '.json';
const CAT = ['production', 'json'].join('.');

function mundo(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prod-casas-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const casa = path.join(raiz, 'casa');
  const lab = path.join(raiz, 'lab');
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(casa, T, 'state'), { recursive: true });
  fs.mkdirSync(path.join(lab, 'casa-de-prueba', T, 'state'), { recursive: true });
  fs.mkdirSync(path.join(repo, T), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'));
  return { raiz, casa, lab, repo };
}

function decide(m, command, cwd = m.raiz) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd, session_id: 'casas' });
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env: { ...process.env, HOME: m.casa, USERPROFILE: m.casa }, encoding: 'utf8', timeout: 20000 });
  return { frena: r.status === 2, err: r.stderr || '' };
}

test('CasaDePrueba_CopiasAfuera_NoSonEscrituras — una casa de prueba en la carpeta temporal no es producción', (t) => {
  const m = mundo(t);
  const prueba = path.join(m.lab, 'casa-de-prueba', T);
  for (const cmd of [
    `cp README.md ${prueba}/`,
    `mkdir -p ${prueba} && cp README.md ${prueba}/`,
    `cp README.md ${prueba}/state/${IDX}`,
    `cp README.md ${prueba}/${CAT}`,
  ]) {
    const r = decide(m, cmd);
    assert.ok(!r.frena, `pasa: ${cmd}\n${r.err.split('\n').slice(0, 3).join('\n')}`);
  }
});

test('CasaDePrueba_LoDeVerdad_SigueFrenando — la casa, un repo y lo que no se puede leer', (t) => {
  const m = mundo(t);
  for (const cmd of [
    `cp README.md ~/${T}/${CAT}`,
    `cp README.md ${m.casa}/${T}/state/${IDX}`,
    `echo x > ${m.repo}/${T}/${CAT}`,
    `cp README.md "$X"/${T}/state/${IDX}`,
  ]) assert.ok(decide(m, cmd).frena, `frena: ${cmd}`);
});

test('ProgramaQueLee_ElIndice_NoEsEscritura — python o node que sólo leen; los que escriben siguen frenando', (t) => {
  const m = mundo(t);
  const indice = path.join(m.casa, T, 'state', IDX);
  for (const cmd of [
    `python3 -c "import json; print(len(json.load(open('${indice}'))))"`,
    `python3 -c "import json; d = json.load(open('${indice}', 'r')); print(sorted(d))"`,
    `node -e "console.log(Object.keys(JSON.parse(require('fs').readFileSync('${indice}', 'utf8'))))"`,
  ]) {
    const r = decide(m, cmd);
    assert.ok(!r.frena, `pasa: ${cmd}\n${r.err.split('\n').slice(0, 3).join('\n')}`);
  }
  for (const cmd of [
    `python3 -c "open('${indice}', 'w').write('x')"`,
    `python3 -c "import os; os.remove('${indice}')"`,
    `python3 -c "import json; json.dump({}, open('${indice}', mode='w'))"`,
    `node -e "require('fs').writeFileSync('${indice}', 'x')"`,
    `node -e "require('fs').unlinkSync('${indice}')"`,
    `perl -e "unlink '${indice}'"`,
  ]) assert.ok(decide(m, cmd).frena, `frena: ${cmd}`);
});
