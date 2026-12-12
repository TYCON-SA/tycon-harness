#!/usr/bin/env node
/**
 * pre-push-repo-rules.js — las reglas que vigilan todo el repo del arnés corren antes de empujar.
 *
 * 🔴 POR QUÉ EXISTE. En la CI pública, 3 de cada 10 empujes salían rojos y cerca del 40 % de esas suites eran cuatro
 * reglas que miran el repo entero: que cada script corrido con `node` arranque por el piso de Node, que toda prueba
 * esté registrada, que `suites.json` y el disco digan lo mismo, y que el SKILL.md del pipeline conserve su contrato.
 * Tardan unos segundos, pero la sesión no las corre: la puerta de pruebas sólo elige las suites que nombran o leen un
 * archivo tocado, y éstas no nombran ninguno. El rojo se veía recién en la CI.
 * La quinta es un solo caso, T6b de `site-server.test.js` (T-958): que la imagen del sitio copie cada archivo que el
 * sitio carga. Un `require` nuevo desde un módulo que carga el sitio cae fuera de la imagen, y sólo lo veía la CI de la
 * cola: el 12/12 sacó tres pedidos de la cola. Corre siempre (unos 0,3 s) y, en rojo, nombra el archivo que falta.
 * Frena desde el primer día, sin pasar por la sombra de los frenos nuevos (lib/shadow-mode.js): es el mismo caso que
 * ya frena la cola, así que no suma ninguna falsa alarma; sólo adelanta el rojo (lo decidió la coordinadora, 12/12).
 *
 * QUÉ HACE. Lo llama `git-pre-push-global.sh` después del freno de publicación, parado en el repo, con los argumentos y
 * la entrada que git le da al gancho. Si el empuje es del arnés (la misma respuesta del freno, `concernsHarness`, a
 * cualquier remoto), corre las cinco sobre cada commit que viaja: en el árbol si está limpio y su HEAD es ese commit;
 * si no, en una copia temporal (`git worktree add --detach`) que se borra al terminar. Una suite que no viaja en ese
 * commit se saltea y lo dice. Tope total de 60 s.
 *
 * Salida: 0 deja salir · 1 frena (una regla en rojo, el tope, o no se pudo medir: lo que no se midió no es verde).
 * No hay variable para saltearlo; `TYCON_PRE_PUSH_RULES_CAP_MS` sólo baja el tope, para las pruebas.
 *
 * LAS PRUEBAS DE LO TOCADO. Con las cinco en verde, en la misma copia corre `scripts/tools/test-changed.js --pre-push`
 * del commit que viaja (si lo trae): las suites de lo tocado que tardan menos de 15 s, con un tope propio de 90 s, aparte
 * del de las reglas (la misma variable sólo lo baja). Por ahora INFORMA y no frena nada: un rojo, un «no medido», un
 * turno ocupado o el tope se dicen en una línea y el empuje sale. El comando anota su resultado en el registro de
 * portones, que es lo que mide si alguna vez tiene que pasar a frenar.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const guard = require('./public-push-guard.js');

const TAG = '[reglas-del-repo]';
// La lista vive acá, sin configuración: es una regla del arnés, no de cada organización. Sumar otra pide su medición.
const SUITES = [
  'scripts/tests/node-floor.test.js',
  'scripts/tests/suites-listed.test.js',
  'scripts/tests/suites-coverage.test.js',
  'skills/tycon-pipeline/scripts/tests/test-skill-contract.js',
  'scripts/tests/site-server.test.js',
];
// de una suite que no es entera una regla, sólo su caso: lo que va delante de la ruta al correrla con node, y cómo se ve
// en la salida que corrió. Un filtro que no encuentra el caso sale 0 sin correr nada: eso no es verde
const ONLY_CASE = { 'scripts/tests/site-server.test.js': ['--test', '--test-name-pattern=^T6b '] };
const CASE_RAN = { 'scripts/tests/site-server.test.js': /^(?:✔ |ok \d+ - )T6b /m };
// lo que la suite dice del rojo y va primero en el motivo: el archivo que la imagen no copia
const NAMES_FILE = /no los copia: |no los deja entrar: /;
const CAP_MS = Number(process.env.TYCON_PRE_PUSH_RULES_CAP_MS) > 0 ? Number(process.env.TYCON_PRE_PUSH_RULES_CAP_MS) : 60000;
// Las pruebas de lo tocado: el comando del commit que viaja y su tope propio, que la misma variable sólo puede bajar
const TEST_CHANGED = 'scripts/tools/test-changed.js';
const SHADOW_GUARD = 'pre-push-repo-rules';
const SHADOW_RULE = 'pruebas-de-lo-tocado';
const TEST_CHANGED_CAP_MS = Number(process.env.TYCON_PRE_PUSH_RULES_CAP_MS) > 0 ? Math.min(90000, CAP_MS) : 90000;
// el comando corta solo al llegar a su presupuesto; este margen le deja limpiar (el portón anotado, su carpeta) antes de
// que el gancho lo corte a él
const TEST_CHANGED_GRACE_MS = 10000;
const ZERO = /^0+$/;
const TAIL = 15;

const decir = (texto) => console.error(`${TAG} ${texto}`);
function frenar(texto) {
  console.error(`⛔ EMPUJE FRENADO — ${texto}`);
  return 1;
}
function git(cwd, args) {
  return spawnSync('git', args, { windowsHide: true, cwd, encoding: 'utf8' });
}

/**
 * Una copia temporal de ese commit, siempre: el árbol de trabajo nunca dice con certeza lo mismo que el commit (lo
 * ignorado, lo marcado assume-unchanged o skip-worktree y un checkout parcial no salen en `git status`, y las reglas
 * recorren el disco).
 */
function lugarPara(repo, sha) {
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-reglas-'));
  } catch (e) {
    throw new Error(`no pude armar la copia temporal del commit ${sha.slice(0, 8)}: ${e.message}`);
  }
  const borrar = () => {
    git(repo, ['worktree', 'remove', '--force', dir]);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ya no está */ }
    git(repo, ['worktree', 'prune']);
  };
  const r = git(repo, ['worktree', 'add', '--detach', '--quiet', dir, sha]);
  if (r.status !== 0) {
    borrar();
    throw new Error(`no pude armar la copia temporal del commit ${sha.slice(0, 8)}: ${(r.stderr || '').trim().split('\n').pop()}`);
  }
  decir(`corro las reglas en una copia temporal del commit que viaja (${sha.slice(0, 8)}).`);
  return { dir, borrar };
}

/**
 * El entorno de las suites que corren sobre el commit que viaja. Sin las variables que git le pone al gancho: apuntan al
 * repo que se empuja, y en la copia temporal un `git` de la suite leería ése. Sin las del arnés (TYCON_SKILLS_DIR y
 * compañía), que llevan a una suite a medir otra carpeta y no el commit que viaja. Y con la carpeta interna de git que git
 * le antepone al PATH del gancho al final (clean-git-env.js `gitCoreLast`): un `git` tomado de ahí no encuentra sus
 * plantillas y los repos de prueba nacen sin `.git/hooks`.
 */
function entornoDeLaCopia(base = process.env) {
  const env = require(path.join(__dirname, '..', 'lib', 'clean-git-env.js')).gitCoreLast(base);
  delete env.NODE_TEST_CONTEXT;   // corrido desde una prueba, el hijo escribiría en el formato interno de node --test
  for (const k of Object.keys(env)) if (/^(GIT_|TYCON_)/.test(k)) delete env[k];
  return env;
}

/** Corre las reglas en `dir` hasta `deadline`. Devuelve null si todas pasaron, o el motivo para frenar. */
function correrReglas(dir, deadline) {
  const env = entornoDeLaCopia();
  let corridas = 0;
  for (const suite of SUITES) {
    if (!fs.existsSync(path.join(dir, suite))) { decir(`${suite}: no viaja en este commit, la salteo.`); continue; }
    const queda = deadline - Date.now();
    if (queda <= 0) return `pasó el tope de ${CAP_MS / 1000} s antes de correr ${suite}.`;
    const previos = ONLY_CASE[suite] || [];
    const r = spawnSync(process.execPath, [...previos, suite], { windowsHide: true, cwd: dir, env, encoding: 'utf8', timeout: queda, killSignal: 'SIGKILL' });
    if (r.error && r.error.code === 'ETIMEDOUT') return `pasó el tope de ${CAP_MS / 1000} s con ${suite} corriendo.`;
    if (r.error) return `no pude correr ${suite}: ${r.error.message}`;
    if (r.signal || cortado) return `el empuje se cortó con ${suite} corriendo.`;
    if (r.status !== 0) {
      const salida = `${r.stdout || ''}${r.stderr || ''}`.trimEnd().split('\n');
      const lineas = salida.slice(-TAIL).map((l) => `   ${l}`).join('\n');
      // el archivo que falta va primero: en la cola del rojo de node --test no siempre entra
      const falta = [...new Set(salida.filter((l) => NAMES_FILE.test(l)).map((l) => l.replace(/^.*?(el sitio carga)/, '$1').trim()))];
      const primero = falta.length ? `${falta.map((l) => `   ${l}`).join('\n')}\n   (sumalo al COPY de scripts/site/Dockerfile y a su lista en Dockerfile.dockerignore, o cargalo desde lo que ya copia)\n` : '';
      return `la regla ${suite} salió en rojo (código ${r.status}).\n${primero}Sus últimas líneas:\n${lineas}\n` +
        `   Para correrla sola, en la raíz del repo: node ${[...previos.map((a) => (/\s/.test(a) ? `"${a}"` : a)), suite].join(' ')}`;
    }
    if (CASE_RAN[suite] && !CASE_RAN[suite].test(`${r.stdout || ''}${r.stderr || ''}`)) {
      return `la regla ${suite} salió 0 sin correr su caso (${previos.join(' ')}): ¿se renombró? Para mirarla, en la raíz del repo: ` +
        `node ${[...previos.map((a) => (/\s/.test(a) ? `"${a}"` : a)), suite].join(' ')}`;
    }
    corridas += 1;
  }
  decir(`${corridas} de ${corridas} en verde.`);
  return null;
}

/**
 * Un rojo de las pruebas de lo tocado es lo que esta regla frenaría. Está en sombra desde el código (lib/shadow-mode.js,
 * `IN_CODE`): se anota como `sombra` en el registro de frenos, con su muestra, y el empuje sale. Devuelve lo que se dice.
 */
function anotarEnSombra(sha) {
  try {
    const shadow = require('../lib/shadow-mode.js');
    const e = shadow.IN_CODE.find((x) => x.guard === SHADOW_GUARD && x.rule === SHADOW_RULE);
    // la muestra guarda qué commit habría frenado: con eso se puede volver a correr y juzgar si el rojo era de verdad
    shadow.recordShadow({ guard: SHADOW_GUARD, rule: SHADOW_RULE, cmd: `git push (commit ${String(sha || '').slice(0, 12)})`, session: null });
    return e ? `la regla está en sombra hasta el ${e.until} (decide ${e.decides}): quedó anotado y el empuje sale` : 'quedó anotado y el empuje sale';
  } catch (e) {
    return `no pude anotarlo en la sombra (${e.message}); el empuje sale igual`;
  }
}

/**
 * Las pruebas de lo tocado sobre el commit que viaja (`dir`), con su tope. Nunca frena: dice lo que pasó y devuelve
 * null, o el motivo si el empuje se cortó (Ctrl-C), que frena como con las reglas.
 */
function probarLoTocado(dir, deadline, sha) {
  const guion = path.join(dir, TEST_CHANGED);
  if (!fs.existsSync(guion)) return null;
  const queda = deadline - Date.now();
  if (queda <= 0) { decir(`pruebas de lo tocado: no quedó tiempo de su tope de ${TEST_CHANGED_CAP_MS / 1000} s; las corre la CI.`); return null; }
  const env = entornoDeLaCopia();
  const r = spawnSync(process.execPath, [guion, '--pre-push', '--budget', String(Math.max(1, Math.floor(queda / 1000))), '--repo', dir],
    { windowsHide: true, cwd: dir, env, stdio: ['ignore', 2, 2], timeout: queda + TEST_CHANGED_GRACE_MS, killSignal: 'SIGKILL' });
  if (cortado) return 'el empuje se cortó con las pruebas de lo tocado corriendo.';
  const nota = 'por ahora sólo informa: el empuje sale';
  if (r.error && r.error.code === 'ETIMEDOUT') decir(`pruebas de lo tocado: pasaron su tope de ${TEST_CHANGED_CAP_MS / 1000} s y quedaron sin medir (${nota}).`);
  else if (r.error) decir(`pruebas de lo tocado: no pude correrlas (${r.error.message}); ${nota}.`);
  else if (r.status === 1) decir(`pruebas de lo tocado: ROJO arriba. Este empuje lo habría frenado; ${anotarEnSombra(sha)}. Arreglalo antes de que lo encuentre la CI.`);
  else if (r.status === 77) decir(`pruebas de lo tocado: no medidas (arriba, por qué); ${nota}.`);
  else if (r.status !== 0 && r.status !== 3) decir(`pruebas de lo tocado: salieron ${r.status === null ? `con la señal ${r.signal}` : r.status} (arriba, por qué); ${nota}.`);
  return null;
}

/** Los commits distintos que viajan, uno por árbol: una marca y su rama, o dos ramas en el mismo árbol, se miden una vez. */
function commitsPorArbol(repo, lines) {
  const porArbol = new Map();
  for (const l of lines) {
    if (ZERO.test(l.localSha)) continue;   // borra una ref remota: no viaja nada
    const c = git(repo, ['rev-parse', '--verify', '--quiet', `${l.localSha}^{commit}`]);
    const t = git(repo, ['rev-parse', '--verify', '--quiet', `${l.localSha}^{tree}`]);
    if (c.status !== 0 || t.status !== 0) { decir(`${l.localRef || l.localSha}: no es un commit, no tiene reglas que correr.`); continue; }
    if (!porArbol.has(t.stdout.trim())) porArbol.set(t.stdout.trim(), c.stdout.trim());
  }
  return [...porArbol.values()];
}

let cortado = false;

function main(argv) {
  const [, url, flag] = argv;   // <remoto> <url> [--input-unreadable]
  const cwd = process.cwd();
  const top = guard.toplevel(cwd);
  const repo = top || cwd;
  if (flag === '--input-unreadable') {
    // sin la entrada no se sabe qué viaja: si el árbol o el remoto dicen que es del arnés, eso no es verde
    let delArnes;
    try { delArnes = guard.isHarnessTree(top) || guard.concernsHarness({ repo, top, lines: [], url, env: process.env }); } catch (_) { delArnes = true; }
    return delArnes ? frenar('no pude leer qué se empuja, así que no pude correr las reglas del repo.') : 0;
  }
  let lines;
  try {
    lines = guard.parseLines(fs.readFileSync(0, 'utf8'));
    if (!guard.concernsHarness({ repo, top, lines, url, env: process.env })) return 0;
  } catch (e) {
    return frenar(`no pude decidir si el empuje es del arnés, así que no corrí las reglas del repo: ${e.message}`);
  }
  // un corte (Ctrl-C) mata a la suite que corre; el proceso sigue hasta borrar la copia y después frena
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { cortado = true; });
  git(repo, ['worktree', 'prune']);   // registros de copias de un corte anterior cuya carpeta ya no está
  const shas = commitsPorArbol(repo, lines);
  const deadline = Date.now() + CAP_MS;
  let deadlineProbar = null;
  for (const sha of shas) {
    // un commit que no trae ninguna de las cinco ni el comando no tiene nada que correr: sale callado, sin armar la copia
    if (![...SUITES, TEST_CHANGED].some((s) => git(repo, ['cat-file', '-e', `${sha}:${s}`]).status === 0)) continue;
    let lugar;
    try { lugar = lugarPara(repo, sha); } catch (e) { return frenar(e.message); }
    try {
      const motivo = correrReglas(lugar.dir, deadline);
      if (motivo) return frenar(motivo);
      // el tope de las pruebas de lo tocado arranca con la primera y vale para todos los commits que viajan
      if (deadlineProbar === null) deadlineProbar = Date.now() + TEST_CHANGED_CAP_MS;
      const corte = probarLoTocado(lugar.dir, deadlineProbar, sha);
      if (corte) return frenar(corte);
    } finally {
      lugar.borrar();
    }
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { SUITES, ONLY_CASE, CASE_RAN, main, entornoDeLaCopia };
