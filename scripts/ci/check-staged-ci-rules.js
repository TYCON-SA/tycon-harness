#!/usr/bin/env node
'use strict';
// check-staged-ci-rules.js — tres reglas que hasta acá sólo veía la CI pública, ahora antes del commit, sobre lo que el
// commit trae (el índice, no el disco).
//
// Por qué: las tres salieron rojas en la CI pública después de pasar por la máquina, varias veces en una semana. Un rojo
// en la CI cuesta una vuelta entera (empujar, esperar, arreglar, empujar); en la máquina, diez segundos.
//   1. `| grep -q` en un guion .sh con pipefail (scripts/lib/grep-q-pipefail.js; la prueba: grep-q-pipefail.test.js).
//   2. Una prueba nueva o tocada que crea commits sin fechas fijas ni el mantenimiento automático de git apagado, o que
//      lee el reloj sin inyectar la fecha ni declarar «stable-data: <motivo>» (scripts/lib/stable-test-data.js; la
//      prueba: stable-test-data.test.js). Las de la lista de las que ya existían pasan, como en la prueba; una de la
//      lista que ya cumple pide salir de la lista.
//   3. El conteo del catálogo de reglas, cuando el commit toca agents/ o el catálogo (scripts/lib/rules-catalog-count.js;
//      la prueba: el caso C5 de rules-catalog.test.sh).
//   4. Ésta la veía sólo la revisión de la noche: el inventario de los controles contra el pre-commit del repo privado,
//      cuando el commit toca el inventario o el pre-commit, en la máquina que declara el clon privado
//      (scripts/lib/private-inventory.js; la prueba: private-inventory.test.js). Avisa y no frena: el privado sólo puede
//      sumar un control nuevo después de que éste entra. Una comparación cortada (por su tope o por una señal) sí frena:
//      no se sabe si miró algo.
//   5. Dos que veía sólo el empuje (scripts/hooks/pre-push-repo-rules.js): toda prueba en scripts/tests/suites.json o
//      declarada aparte (scripts/tests/suites-listed.test.js), y todo guion que una instrucción manda correr con `node`
//      arranca por la guarda del piso de Node (scripts/tests/node-floor.test.js). Corren las dos suites tal cual, sobre
//      una copia de lo que entra al commit, sólo si el commit trae una prueba, un guion o la lista de suites: el commit
//      pasaba y el empuje fallaba. En el arnés (trae la lista blanca de publicación y la lista de suites), sin una de las
//      dos no se pudo mirar.
//   6. Una prueba nueva o tocada que arma su casa a mano: cambia HOME sin la casa de prueba (`casaDePrueba()` de
//      scripts/lib/lab-home.js, o los ayudantes de la carpeta personal) ni declarar «casa-de-prueba: <motivo>»
//      (scripts/lib/test-house-rule.js; la prueba: test-house.test.js). Las de la lista de las que ya existían pasan; una
//      de la lista que ya cumple pide salir de la lista.
//   7. Una prueba nueva o tocada que depende de la máquina donde corre: abre un servidor en un puerto que no es el 0
//      («puerto»), usa `/tmp` o un nombre fijo en la carpeta temporal («tmp»), o mide el reloj de pared («reloj»), sin
//      declarar «puerto-fijo:», «tmp-de-la-maquina:» o «reloj:» con su motivo (scripts/lib/test-machine-rules.js; la
//      prueba: test-machine-rules.test.js). Las de la lista de las que ya existían pasan; una de la lista que ya cumple
//      pide salir de la lista.
// La lógica de cada regla vive en su módulo y la usan la prueba y este freno: no hay una segunda copia que se separe.
//
// Rápido a propósito, porque corre en cada commit: una sola lectura del índice (`git cat-file --batch`) para todos los
// archivos, y el conteo del catálogo sólo si el commit lo toca.
//
// USO   node scripts/ci/check-staged-ci-rules.js [--repo <raíz>] [--git-timeout-ms <ms>]
// Exit  0 = nada que decir · 1 = encontró algo (dice archivo, línea y cómo arreglarlo) · 2 = no pudo mirar.
try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// Sin sus módulos no hay reglas que aplicar: «no pude mirar» (2), no un hallazgo (1) ni un error de programa a secas.
let grepQ, stable, house, machine, catalogCount, privateInventory;
try {
  grepQ = require('../lib/grep-q-pipefail.js');
  stable = require('../lib/stable-test-data.js');
  house = require('../lib/test-house-rule.js');
  machine = require('../lib/test-machine-rules.js');
  catalogCount = require('../lib/rules-catalog-count.js');
  privateInventory = require('../lib/private-inventory.js');
} catch (e) {
  console.error(`⛔ reglas de la CI antes del commit: no pude mirar (falta un módulo: ${e.message.split('\n')[0]}). Si el checkout está incompleto: git checkout scripts/lib/`);
  process.exit(2);
}

const CATALOG_REL = 'guides/advisor-rules-catalog.md';
// La lista del repo privado adelgazado: si declara el catálogo como registro que se compone por secciones, su copia
// trae sólo lo propio y el conteo se hace sobre el catálogo compuesto, el que miden su CI y los nocturnos.
const THIN_LIST_REL = '.tycon/internal-forms.json';

function composesCatalog(listText) {
  if (listText == null) return false;
  try {
    const data = JSON.parse(listText);
    const own = data && data.layout === 'thin' && data.own && data.own[CATALOG_REL];
    return Boolean(own && typeof own === 'object' && own.merge === 'sections');
  } catch (_) { return false; }
}

/** Lo público más las secciones «## » propias cuyo título el público no trae (las que sí, ya están). */
function composeSections(publicText, ownText) {
  const titles = new Set(publicText.split('\n').filter((l) => /^## /.test(l)).map((l) => l.trim()));
  const own = ownText.split(/^(?=## )/m).filter((s) => /^## /.test(s) && !titles.has(s.split('\n')[0].trim()));
  return own.length ? `${publicText.trimEnd()}\n\n${own.map((s) => s.trimEnd()).join('\n\n')}\n` : publicText;
}

// Cada git de este freno lleva tope: corre en cada commit, y un git colgado (un candado del índice, la máquina cargada)
// dejaba el commit esperando sin fin. Pasado el tope, «no pude mirar» (2), nunca verde. 60 s; `--git-timeout-ms <ms>`
// lo cambia (la prueba lo usa; el gancho corre sin él).
const GIT_CAP_MS = (() => {
  const i = process.argv.indexOf('--git-timeout-ms');
  const v = i > 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isInteger(v) && v > 0 ? v : 60000;
})();
function git(root, args, input) {
  const r = spawnSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], { input, maxBuffer: 256 * 1024 * 1024, windowsHide: true, timeout: GIT_CAP_MS });
  if (r.error && r.error.code === 'ETIMEDOUT') throw new Error(`git ${args[0]} pasó su tope de ${GIT_CAP_MS / 1000} s`);
  if (r.signal) throw new Error(`git ${args[0]} cortado por una señal (${r.signal})`);
  if (r.error || r.status !== 0) {
    const why = r.error ? r.error.message : String(r.stderr || '').trim();
    throw new Error(`git ${args.join(' ')} falló: ${why}`);
  }
  return r.stdout;
}

/** El contenido en el índice de cada ruta, con una sola llamada a git: Map(ruta → texto | null si no está). */
function readIndex(root, rels) {
  const out = new Map();
  if (!rels.length) return out;
  const buf = git(root, ['cat-file', '--batch'], rels.map((r) => `:${r}`).join('\n') + '\n');
  let pos = 0;
  for (const rel of rels) {
    const nl = buf.indexOf(0x0a, pos);
    if (nl < 0) throw new Error(`git cat-file --batch cortó la salida antes de ${rel}`);
    const header = buf.slice(pos, nl).toString('utf8');
    pos = nl + 1;
    if (/ missing$/.test(header) || / ambiguous$/.test(header)) { out.set(rel, null); continue; }
    const size = Number(header.split(' ')[2]);
    if (!Number.isFinite(size)) throw new Error(`git cat-file --batch: cabecera inesperada «${header}»`);
    out.set(rel, buf.slice(pos, pos + size).toString('utf8'));
    pos += size + 1;
  }
  return out;
}

// La regla 5: las dos suites del empuje, cuándo le tocan a un commit y qué dice cada una cuando sale en rojo.
const PUSH_RULES = [
  { suite: 'scripts/tests/suites-listed.test.js', fix: 'sumá la prueba a scripts/tests/suites.json (portable: `requiere: []`) o declarala en scripts/tests/suites-unlisted.json' },
  { suite: 'scripts/tests/node-floor.test.js', fix: 'que el guion arranque por la guarda del piso de Node (scripts/lib/node-floor.js), justo después de \'use strict\'' },
];
const PUSH_RULES_TAIL = 12;
function touchesPushRules(rel) {
  return /^(scripts|skills|integrations|adapters|build)\/.+\.(c?js|mjs|sh)$/.test(rel)
    || rel === 'scripts/tests/suites.json' || rel === 'scripts/tests/suites-unlisted.json';
}
const PUSH_RULES_CAP_MS = 60000;
/**
 * Las dos suites del empuje sobre lo que entra al commit: una copia del índice en una carpeta temporal (las dos recorren
 * el disco; sobre el árbol, un borrador sin agregar frenaría y un renglón de suites.json sin agregar pasaría). Devuelve
 * los hallazgos, o tira si no se pudo mirar: en el arnés falta una, se pasó de su tope o no se pudo copiar el índice.
 */
function pushRules(root) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'staged-push-rules-'));
  try {
    git(root, ['checkout-index', '-a', `--prefix=${tmp}/`]);
    // el arnés con sus pruebas: la lista blanca de publicación y la lista de suites. Una copia parcial (los laboratorios
    // de los ganchos traen la lista blanca sin scripts/tests/) no tiene las reglas que correr
    const harness = fs.existsSync(path.join(tmp, 'scripts', 'publishing', 'allowlist.json'))
      && fs.existsSync(path.join(tmp, 'scripts', 'tests', 'suites.json'));
    const out = [];
    // sin las variables que git le pone al gancho (llevarían un `git` de la suite al repo y no a la copia) ni las del
    // arnés (la mandarían a medir otra carpeta)
    const env = {};
    for (const k of Object.keys(process.env)) if (!/^(GIT_|TYCON_)/.test(k) && k !== 'NODE_TEST_CONTEXT') env[k] = process.env[k];
    for (const r of PUSH_RULES) {
      if (!fs.existsSync(path.join(tmp, r.suite))) {
        if (harness) throw new Error(`en el arnés el commit queda sin ${r.suite}, la regla del empuje que tiene que pasar (si el checkout está incompleto: git checkout ${r.suite})`);
        continue;
      }
      const p = spawnSync(process.execPath, [r.suite], { cwd: tmp, env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, input: '', timeout: PUSH_RULES_CAP_MS, killSignal: 'SIGKILL' });
      if (p.error && p.error.code === 'ETIMEDOUT') throw new Error(`${r.suite} pasó su tope de ${PUSH_RULES_CAP_MS / 1000} s`);
      if (p.error) throw new Error(`no pude correr ${r.suite}: ${p.error.message}`);
      if (p.status === 0) continue;
      const tail = `${p.stdout || ''}${p.stderr || ''}`.trimEnd().split('\n').slice(-PUSH_RULES_TAIL).map((l) => `        ${l}`).join('\n');
      out.push(`${r.suite} — la regla del empuje sale en rojo sobre lo que entra al commit (código ${p.status === null ? p.signal : p.status}). Arreglo: ${r.fix}, y agregalo al commit. Sus últimas líneas:\n${tail}`);
    }
    return out;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// Separadas por NUL (`-z`): sin eso git pone entre comillas una ruta con comillas, tabulador o barra invertida, aunque
// core.quotePath esté apagado, y esa ruta no coincidiría con ninguna regla.
function paths(out) { return String(out).split('\0').filter(Boolean); }

function main() {
  const i = process.argv.indexOf('--repo');
  let root = i > 0 ? process.argv[i + 1] : null;
  const findings = [];
  try {
    if (!root) root = String(git(process.cwd(), ['rev-parse', '--show-toplevel'])).trim();
    // lo que hay que LEER (la ruta vieja de un movido ya no está) y lo que TOCA una ruta vigilada (también al irse)
    const toRead = paths(git(root, ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR']));
    const touched = paths(git(root, ['diff', '--cached', '--name-only', '-z', '--no-renames']));

    const shs = toRead.filter(grepQ.inScope);
    const tests = toRead.filter(stable.isTestFile);
    // las pruebas que el commit borra (o mueve): si siguen en la lista de las que ya existían, la CI pide sacarlas
    const gone = touched.filter((r) => stable.isTestFile(r) && !toRead.includes(r));
    // agents/ y el catálogo (el pedido), más lo que también mueve el conteo: el padrón de revisores y el paquete de clientes.
    const catalogTouched = touched.some((r) => r === CATALOG_REL || r.startsWith('agents/')
      || r.startsWith('adapters/codex/agents/') || r === 'packs/clients/pack.json');
    const inventoryTouched = privateInventory.toca(touched);
    const pushRulesTouched = touched.some((r) => touchesPushRules(r) || stable.isTestFile(r));
    if (!shs.length && !tests.length && !gone.length && !catalogTouched && !inventoryTouched && !pushRulesTouched) return 0;

    const wanted = [...new Set([...shs, ...tests, ...(tests.length || gone.length ? [...stable.BASELINES, ...house.BASELINES, ...machine.BASELINES] : []), ...(catalogTouched ? [CATALOG_REL, THIN_LIST_REL] : [])])];
    const index = readIndex(root, wanted);

    // 1. `| grep -q` con pipefail
    for (const rel of shs) {
      const text = index.get(rel);
      if (text == null || !grepQ.hasPipefail(text)) continue;
      for (const h of grepQ.findings(text)) {
        findings.push(`${rel}:${h.line} — tubería a \`grep -q\` con pipefail (\`${h.text}\`). Arreglo: ${grepQ.FIX}.`);
      }
    }

    // 2. datos estables en las pruebas que el commit trae
    if (tests.length || gone.length) {
      const baselines = stable.readBaselines((rel) => index.get(rel) ?? null);
      const listed = { commits: new Map(), reloj: new Map() };
      for (const b of baselines) for (const k of ['commits', 'reloj']) for (const r of b[k]) listed[k].set(r, b.file);
      for (const rel of gone) {
        for (const k of ['commits', 'reloj']) {
          if (listed[k].has(rel)) findings.push(`${rel} — el commit la saca y sigue en ${listed[k].get(rel)} («${k}»). Arreglo: sacala también de la lista.`);
        }
      }
      for (const rel of tests) {
        const text = index.get(rel);
        if (text == null) continue;
        const f = stable.faltas(text, rel);
        if (f.commits && !listed.commits.has(rel)) {
          findings.push(`${rel}:${f.commitLine} — crea commits sin ${f.commits.join(', ')}. Arreglo: ${stable.FIX.commits}.`);
        } else if (!f.commits && listed.commits.has(rel)) {
          findings.push(`${rel} — ya cumple la regla de los commits y sigue en ${listed.commits.get(rel)} («commits»). Arreglo: sacala de la lista, que sólo puede achicarse.`);
        }
        if (f.reloj && !listed.reloj.has(rel)) {
          findings.push(`${rel}:${f.clockLine} — lee el reloj sin inyectar la fecha. Arreglo: ${stable.FIX.reloj}.`);
        } else if (!f.reloj && listed.reloj.has(rel)) {
          findings.push(`${rel} — ya cumple la regla del reloj y sigue en ${listed.reloj.get(rel)} («reloj»). Arreglo: sacala de la lista, que sólo puede achicarse.`);
        }
      }
    }

    // 6. la casa de prueba en las pruebas que el commit trae
    if (tests.length || gone.length) {
      const listed = new Map();
      for (const b of house.readBaselines((rel) => index.get(rel) ?? null)) for (const r of b.casa) listed.set(r, b.file);
      for (const rel of gone) {
        if (listed.has(rel)) findings.push(`${rel} — el commit la saca y sigue en ${listed.get(rel)} («casa»). Arreglo: sacala también de la lista.`);
      }
      for (const rel of tests) {
        const text = index.get(rel);
        if (text == null) continue;
        const f = house.faltas(text, rel);
        if (f.casa && !listed.has(rel)) {
          findings.push(`${rel}:${f.casaLine} — arma su casa a mano (cambia HOME). Arreglo: ${house.FIX}.`);
        } else if (!f.casa && listed.has(rel)) {
          findings.push(`${rel} — ya usa la casa de prueba y sigue en ${listed.get(rel)} («casa»). Arreglo: sacala de la lista, que sólo puede achicarse.`);
        }
      }
    }

    // 7. puerto, carpeta temporal y reloj de la máquina en las pruebas que el commit trae
    if (tests.length || gone.length) {
      const listed = machine.enLista(machine.readBaselines((rel) => index.get(rel) ?? null));
      for (const rel of gone) {
        for (const k of machine.REGLAS) {
          if (listed[k].has(rel)) findings.push(`${rel} — el commit la saca y sigue en ${listed[k].get(rel)} («${k}»). Arreglo: sacala también de la lista.`);
        }
      }
      for (const rel of tests) {
        const text = index.get(rel);
        if (text == null) continue;
        const f = machine.faltas(text, rel);
        for (const k of machine.REGLAS) {
          if (f[k] && !listed[k].has(rel)) {
            findings.push(`${rel}:${f[`${k}Line`]} — ${machine.DICE[k]}. Arreglo: ${machine.FIX[k]}.`);
          } else if (!f[k] && listed[k].has(rel)) {
            findings.push(`${rel} — ya cumple la regla «${k}» y sigue en ${listed[k].get(rel)}. Arreglo: sacala de la lista, que sólo puede achicarse.`);
          }
        }
      }
    }

    // 3. el conteo del catálogo de reglas, sobre el catálogo del índice
    if (catalogTouched) {
      // El padrón de revisores y el paquete de clientes se leen del disco (no del índice): con un staging parcial de esos
      // archivos puede contar una versión que no es la del commit. La CI lo vuelve a contar sobre lo commiteado. Un repo
      // sin los .toml del padrón cuenta con los del arnés donde corre este guion, y lo avisa.
      let text = index.get(CATALOG_REL);
      if (text != null && composesCatalog(index.get(THIN_LIST_REL))) {
        text = composeSections(fs.readFileSync(path.join(__dirname, '..', '..', CATALOG_REL), 'utf8'), text);
        console.error('ℹ️  reglas de la CI: el catálogo se compone: el del arnés que corre más las secciones propias de este repo, como lo arma la superposición.');
      }
      if (text == null) {
        console.error(`ℹ️  reglas de la CI: el commit deja sin ${CATALOG_REL}: no hay conteo del catálogo que hacer (la prueba C5 también lo saltea).`);
      } else {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'staged-ci-rules-'));
        try {
          const cat = path.join(tmp, 'advisor-rules-catalog.md');
          fs.writeFileSync(cat, text);
          const r = catalogCount.check({ root, catalogPath: cat, reviewersFrom: path.join(__dirname, '..', '..') });
          if (r.error) throw new Error(`el conteo del catálogo: ${r.error}`);
          if (r.skipped) console.error(`ℹ️  reglas de la CI: conteo del catálogo saltado — ${r.skipped}.`);
          for (const n of r.notes.filter((x) => x.startsWith('el padrón de revisores sale de'))) console.error(`ℹ️  reglas de la CI: ${n}.`);
          for (const c of r.checks) if (!c.ok) findings.push(`${CATALOG_REL} — conteo del catálogo de reglas: ${c.msg}.`);
        } finally {
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      }
    }

    // 5. las dos reglas del empuje, antes del commit
    if (pushRulesTouched) for (const f of pushRules(root)) findings.push(f);

    // 4. el inventario contra el pre-commit del privado: un aviso, nunca un hallazgo que frene
    if (inventoryTouched) {
      console.error('▸ reglas de la CI: el inventario de los controles contra el pre-commit del privado…');
      const inv = privateInventory.comparar({ repo: root });
      const msg = privateInventory.aviso(inv);
      if (msg) console.error(msg);
      // un corte no es un aviso: no se sabe si la comparación miró algo (fila 268)
      if (inv.estado === 'cortado') { console.error('⛔ reglas de la CI antes del commit: la comparación con el privado quedó cortada. No medido no es verde.'); return 2; }
    }
  } catch (e) {
    console.error(`⛔ reglas de la CI antes del commit: no pude mirar (${e.message}). No medido no es verde.`);
    return 2;
  }
  if (!findings.length) return 0;
  console.error('⛔ Esto la CI pública lo frena; mejor ahora que después de empujar:');
  for (const f of findings) console.error(`   · ${f}`);
  return 1;
}

process.exitCode = main();
