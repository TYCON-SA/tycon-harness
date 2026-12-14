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
const { sh } = require('./lib/shell-path.js');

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
    sh`cp README.md ${prueba}/`,
    sh`mkdir -p ${prueba} && cp README.md ${prueba}/`,
    sh`cp README.md ${prueba}/state/${IDX}`,
    sh`cp README.md ${prueba}/${CAT}`,
  ]) {
    const r = decide(m, cmd);
    assert.ok(!r.frena, `pasa: ${cmd}\n${r.err.split('\n').slice(0, 3).join('\n')}`);
  }
});

test('CasaDePrueba_LoDeVerdad_SigueFrenando — la casa, un repo y lo que no se puede leer', (t) => {
  const m = mundo(t);
  for (const cmd of [
    `cp README.md ~/${T}/${CAT}`,
    sh`cp README.md ${m.casa}/${T}/state/${IDX}`,
    sh`echo x > ${m.repo}/${T}/${CAT}`,
    `cp README.md "$X"/${T}/state/${IDX}`,
  ]) assert.ok(decide(m, cmd).frena, `frena: ${cmd}`);
});

test('ProgramaQueLee_ElIndice_NoEsEscritura — python o node que sólo leen; los que escriben siguen frenando', (t) => {
  const m = mundo(t);
  const indice = path.join(m.casa, T, 'state', IDX);
  for (const cmd of [
    sh`python3 -c "import json; print(len(json.load(open('${indice}'))))"`,
    sh`python3 -c "import json; d = json.load(open('${indice}', 'r')); print(sorted(d))"`,
    sh`node -e "console.log(Object.keys(JSON.parse(require('fs').readFileSync('${indice}', 'utf8'))))"`,
  ]) {
    const r = decide(m, cmd);
    assert.ok(!r.frena, `pasa: ${cmd}\n${r.err.split('\n').slice(0, 3).join('\n')}`);
  }
  for (const cmd of [
    sh`python3 -c "open('${indice}', 'w').write('x')"`,
    sh`python3 -c "import os; os.remove('${indice}')"`,
    sh`python3 -c "import json; json.dump({}, open('${indice}', mode='w'))"`,
    sh`node -e "require('fs').writeFileSync('${indice}', 'x')"`,
    sh`node -e "require('fs').unlinkSync('${indice}')"`,
    sh`perl -e "unlink '${indice}'"`,
  ]) assert.ok(decide(m, cmd).frena, `frena: ${cmd}`);
});

// El laboratorio de un cazador del pase (hunter-lab.js new): `<carpeta temporal>/tycon-lab.<id>/` con su marca y un
// `repo/` con `.git` y sin remotos. Ahí el cazador arma su catálogo de juguete.
function laboratorio(t, { marca = true, remoto = false, raiz = os.tmpdir(), id = `t882${process.pid}${Math.random().toString(36).slice(2, 8)}` } = {}) {
  const dir = path.join(fs.realpathSync(raiz), `tycon-lab.${id}`);
  fs.mkdirSync(path.join(dir, 'repo', T), { recursive: true });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  spawnSync('git', ['init', '-q', path.join(dir, 'repo')], { encoding: 'utf8', windowsHide: true });
  if (remoto) spawnSync('git', ['-C', path.join(dir, 'repo'), 'remote', 'add', 'origin', 'https://example.invalid/x.git'], { encoding: 'utf8', windowsHide: true });
  if (marca) fs.writeFileSync(path.join(dir, '.tycon-lab.json'), JSON.stringify({ lab: path.basename(dir) }));
  return dir;
}

// 🔴 Falla con: el catálogo de juguete del laboratorio se tomaba como el de un repo de verdad (su `repo/` tiene `.git`):
// tres de seis lentes del pase quedaron sin medir porque no lo pudieron armar (T-882)
test('LaboratorioDelPase_CatalogoDeJuguete_NoEsProduccion @fix-T-882', (t) => {
  const m = mundo(t);
  const lab = laboratorio(t);
  const cat = path.join(lab, 'repo', T, CAT);
  for (const cmd of [
    sh`cp README.md ${cat}`,
    sh`printf '{}' > ${cat}`,
    sh`mkdir -p ${path.join(lab, 'repo', T)} && printf '{}' > ${cat}`,
  ]) {
    const r = decide(m, cmd);
    assert.ok(!r.frena, `pasa: ${cmd}\n${r.err.split('\n').slice(0, 3).join('\n')}`);
  }
  // donde los arma hunter-lab.js en Mac y Linux: `/tmp`, escrito así o por su ruta real
  if (process.platform !== 'win32' && fs.existsSync('/tmp')) {
    const enTmp = laboratorio(t, { raiz: '/tmp' });
    const corto = path.join('/tmp', path.basename(enTmp), 'repo', T, CAT);
    for (const cmd of [sh`printf '{}' > ${corto}`, sh`printf '{}' > ${path.join(enTmp, 'repo', T, CAT)}`]) {
      assert.ok(!decide(m, cmd).frena, `pasa: ${cmd}`);
    }
  }
  // un programa que lo escribe frena, como en una casa de prueba: su texto no es una ruta, y el freno no lo lee como una
  assert.ok(decide(m, sh`node -e "require('fs').writeFileSync('${cat}', '{}')"`).frena, 'un programa que escribe el catálogo sigue frenando');
});

test('LaboratorioDelPase_FueraDeLaCarpeta_SigueFrenando @fix-T-882 — sin marca, con remoto, anidado, con enlace o con comodín', (t) => {
  const m = mundo(t);
  const sinMarca = laboratorio(t, { marca: false });
  const conRemoto = laboratorio(t, { remoto: true });
  const bueno = laboratorio(t);
  // un laboratorio que no es hijo directo de la carpeta temporal
  const anidado = path.join(m.raiz, `tycon-lab.anidado${process.pid}`);
  fs.mkdirSync(path.join(anidado, 'repo', T), { recursive: true });
  fs.mkdirSync(path.join(anidado, 'repo', '.git'));
  fs.writeFileSync(path.join(anidado, '.tycon-lab.json'), JSON.stringify({ lab: path.basename(anidado) }));
  // un enlace adentro del laboratorio que lleva al repo de verdad
  fs.symlinkSync(m.repo, path.join(bueno, 'otro'));
  for (const cmd of [
    sh`cp README.md ${path.join(sinMarca, 'repo', T, CAT)}`,
    sh`cp README.md ${path.join(conRemoto, 'repo', T, CAT)}`,
    sh`cp README.md ${path.join(anidado, 'repo', T, CAT)}`,
    sh`cp README.md ${path.join(bueno, 'otro', T, CAT)}`,
    sh`cp README.md ${path.join(bueno, 'repo', T)}/*`,
    sh`cp README.md ${path.join(m.repo, T, CAT)}`,
    `cp README.md ~/${T}/${CAT}`,
    // `..` detrás de un enlace: el texto se normaliza a la carpeta del laboratorio, el shell escribe en el repo
    sh`cp README.md ${path.join(bueno, 'otro')}/../${T}/${CAT}`,
    sh`cp README.md ${path.join(bueno, 'otro')}/../repo/${T}/${CAT}`,
    // un enlace que el mismo comando crea, o una carpeta que todavía no existe
    sh`ln -s ${m.repo} ${path.join(bueno, 'h')} && cp README.md ${path.join(bueno, 'h', T, CAT)}`,
    sh`mkdir -p ${path.join(bueno, 'nueva', T)} && cp README.md ${path.join(bueno, 'nueva', T, CAT)}`,
  ]) assert.ok(decide(m, cmd).frena, `frena: ${cmd}`);
});

// 🔴 Lo que confirmó el pase de T-882: el mismo comando cambia una carpeta del camino por un enlace (`rm`/`mv` y `ln`), un
// enlace más arriba en el camino lleva a la casa, y un remoto escrito con mayúscula o traído por `[include]`
test('PaseT882_EnlaceEnElMismoComando_EnlaceArriba_Remotos_Frenan @fix-T-882', (t) => {
  const m = mundo(t);
  const lab = laboratorio(t);
  const cat = path.join(lab, 'repo', T, CAT);
  const casaCat = path.join(m.lab, 'casa-de-prueba', T, CAT);
  for (const cmd of [
    sh`rm -r ${path.join(lab, 'repo')} && ln -s ${m.repo} ${path.join(lab, 'repo')} && printf '{}' > ${cat}`,
    sh`mv ${path.join(lab, 'repo')} ${path.join(lab, 'r0')}; ln -sfn ${m.repo} ${path.join(lab, 'repo')}; printf '{}' > ${cat}`,
    sh`rm -r ${path.join(m.lab, 'casa-de-prueba')} && ln -s ${m.repo} ${path.join(m.lab, 'casa-de-prueba')} && cp README.md ${casaCat}`,
    // `cp -R` copia un enlace como enlace
    sh`cp -R ${path.join(m.raiz, 'enlaces')} ${path.join(lab, 'repo')} && printf '{}' > ${cat}`,
    sh`/bin/ln -s ${m.repo} ${path.join(lab, 'x')}; printf '{}' > ${cat}`,
  ]) assert.ok(decide(m, cmd).frena, `frena: ${cmd}`);
  // un enlace ya hecho en la carpeta temporal hacia arriba de la casa: la ruta real de la dueña es la casa
  fs.symlinkSync(m.raiz, path.join(m.lab, 'arriba'));
  assert.ok(decide(m, sh`cp README.md ${path.join(m.lab, 'arriba', 'casa', T, CAT)}`).frena, 'frena: por el enlace, es la casa');
  // los remotos: la sección con mayúscula, o traída por un include
  for (const extra of ['[Remote "o"]\n\turl = https://example.invalid/x.git\n', '[include]\n\tpath = /otro/config\n']) {
    const otro = laboratorio(t);
    fs.appendFileSync(path.join(otro, 'repo', '.git', 'config'), extra);
    assert.ok(decide(m, sh`cp README.md ${path.join(otro, 'repo', T, CAT)}`).frena, `frena con ${extra.split('\n')[0]}`);
  }
  // lo de siempre sigue pasando: crear la carpeta y escribir, en el laboratorio y en la casa de prueba
  assert.ok(!decide(m, sh`mkdir -p ${path.join(lab, 'repo', T)} && printf '{}' > ${cat}`).frena, 'pasa: mkdir y escribir');
  assert.ok(!decide(m, sh`cp README.md ${casaCat}`).frena, 'pasa: la casa de prueba');
});

// la casa de prueba tampoco acepta `..` (con un enlace delante, el shell escribe fuera de ella) ni una carpeta dueña que el
// mismo comando crea (puede ser un enlace a un repo)
test('CasaDePrueba_PuntoPuntoOEnlaceNuevo_Frena @fix-T-882', (t) => {
  const m = mundo(t);
  fs.symlinkSync(m.repo, path.join(m.lab, 'enlace'));
  assert.ok(decide(m, sh`cp README.md ${path.join(m.lab, 'enlace', 'sub')}/../${T}/${CAT}`).frena, 'frena: el enlace lleva al repo');
  assert.ok(decide(m, sh`ln -s ${m.repo} ${path.join(m.lab, 'nuevo')} && cp README.md ${path.join(m.lab, 'nuevo', T, CAT)}`).frena, 'frena: el enlace lo crea el mismo comando');
});
