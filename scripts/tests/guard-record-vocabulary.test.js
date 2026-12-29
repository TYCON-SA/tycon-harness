#!/usr/bin/env node
'use strict';
/**
 * guard-record-vocabulary.test.js — lo que los frenos anotan en el registro de decisiones está en sus listas.
 *
 * El registro (`scripts/lib/guard-record.js`) tiene vocabularios cerrados: los frenos, sus reglas, sus veredictos, los
 * motivos de un bloqueo y los escapes con nombre. Un valor fuera de la lista no rompe nada: la línea sale sin él (o con
 * la regla `otra`) y queda un «NO PUDO ANOTAR» en `hook-errors.log`. Así se perdieron 1.694 escapes en tres meses sin
 * que nadie lo viera, hasta T-542. Esta prueba lee los productores y exige que cada valor literal esté en su lista.
 *
 * Qué lee:
 *   · en .js, cada objeto con `freno: '<literal>'` (lo que se pasa a `anotar`, `anotarCierre` o se arma para ellos), con
 *     sus `regla`, `veredicto`, `motivo` y `escape`; una constante `const X = '<literal>'` del mismo archivo cuenta como
 *     literal;
 *   · en .sh, las llamadas a `constancia` de los frenos que la definen sobre `guard-record.js --guard <freno>`: el
 *     primer argumento es la regla, el segundo el veredicto y, en el freno de seguridad, el sexto el escape y el
 *     séptimo el motivo.
 * Lo que no es literal (una variable, una expresión) no se puede leer: se cuenta y se nombra, y el total tiene que ser
 * igual al fijado acá. Si sube, alguien sumó un valor que la prueba no ve; si baja, se bajó el número a mano.
 *
 * Los escapes se prueban anotando de verdad, en una casa de prueba: la lista `ESCAPES_CON_NOMBRE` no se exporta, y una
 * firma del catálogo (`scripts/lib/signatures.js`) también vale.
 *
 * 🔴 Falla con: un literal fuera de su lista en un productor; un escape del catálogo que el registro no anota; o un
 *    cambio en la cantidad de valores que la prueba no puede leer.
 * Correr: node --test scripts/tests/guard-record-vocabulary.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const GR = require(path.join(RAIZ, 'scripts', 'lib', 'guard-record.js'));
const { SIGNATURES } = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));

// Los valores que la prueba no puede leer: reglas y veredictos que el freno decide en el momento y pasa en una
// variable. Si sube, el valor nuevo tiene que ser literal (o quedar contado acá, con
// el motivo en el pedido); si baja, se baja este número. El 33 es la firma pedida de una negativa de la ventana
// (safety-guard-pre.sh, block): sale de la ventana y guard-record.js la anota sólo si es de su lista cerrada. El 34 es
// la regla de trabajo que anota la sombra del camino corto (rule-check.js): las reglas de la organización no son una
// lista fija, y guard-record.js anota «otra» lo que no tiene la forma de un id.
const NO_LEIDOS = 34;

const CARPETAS = ['scripts', 'skills', 'integrations', '.githooks'];
const AFUERA = /(^|\/)(tests?|fixtures|node_modules|cases|guard-libs|\.bench)(\/|$)/;

function productores(raiz) {
  const out = [];
  const walk = (dir) => {
    let entradas;
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entradas) {
      const p = path.join(dir, e.name);
      const rel = path.relative(raiz, p).split(path.sep).join('/');
      if (AFUERA.test(rel)) continue;
      if (e.isDirectory()) walk(p);
      else if ((/\.(js|sh)$/.test(e.name) || (rel.startsWith('.githooks/') && !/\./.test(e.name))) && rel !== 'scripts/lib/guard-record.js') {
        const texto = fs.readFileSync(p, 'utf8');
        if (/guard-record|closing-record/.test(texto)) out.push({ rel, texto });
      }
    }
  };
  for (const c of CARPETAS) walk(path.join(raiz, c));
  return out;
}

const renglon = (texto, i) => texto.slice(0, i).split('\n').length;

// El objeto `{ … }` que encierra la posición: busca hacia atrás la llave que no se cerró y hacia adelante la que la
// cierra. Las comillas de los textos se saltean; alcanza para los objetos de una línea o pocas de los productores.
function objetoAlrededor(texto, i) {
  let prof = 0;
  let ini = -1;
  for (let k = i; k >= 0 && i - k < 2000; k--) {
    const c = texto[k];
    if (c === '}') prof++;
    else if (c === '{') { if (prof === 0) { ini = k; break; } prof--; }
  }
  if (ini < 0) return null;
  prof = 0;
  let enTexto = null;
  for (let k = ini; k < texto.length && k - ini < 4000; k++) {
    const c = texto[k];
    if (enTexto) { if (c === '\\') k++; else if (c === enTexto) enTexto = null; continue; }
    if (c === "'" || c === '"' || c === '`') { enTexto = c; continue; }
    if (c === '{') prof++;
    else if (c === '}') { prof--; if (prof === 0) return texto.slice(ini, k + 1); }
  }
  return null;
}

const CLAVES = ['freno', 'regla', 'veredicto', 'motivo', 'escape'];

function constantes(texto) {
  const m = new Map();
  for (const x of texto.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*'([^'\\\n]*)'\s*;/g)) m.set(x[1], x[2]);
  return m;
}

// Una propiedad del objeto: `{ literal }`, `{ noLeido: <expresión> }` o null si no está.
function propiedad(obj, clave, consts) {
  const re = new RegExp(`[{,]\\s*${clave}\\s*(:\\s*([^,}\\n]+)|(?=\\s*[,}]))`);
  const m = re.exec(obj);
  if (!m) return null;
  if (!m[1]) return { noLeido: clave }; // forma corta `{ regla }`: el valor viene de afuera
  const v = m[2].trim();
  let lit = /^'([^'\\]*)'$/.exec(v) || /^"([^"\\]*)"$/.exec(v);
  if (lit) return { literal: lit[1] };
  if (consts.has(v)) return { literal: consts.get(v) };
  // una condición cuyas ramas son todas literales (`ok ? 'escape' : 'bloqueo'`): vale cada rama
  if (/\?/.test(v)) {
    const ramas = [...v.matchAll(/'([^'\\]*)'/g)].map((x) => x[1]);
    if (ramas.length >= 2) return { literales: ramas };
  }
  return { noLeido: v };
}

/** Los valores de un archivo .js: `[{ clase, valor?, noLeido?, freno, renglon }]`. */
function valoresJs(rel, textoCrudo) {
  const out = [];
  // sin comentarios (un tipo en JSDoc no es un registro), con los renglones en su lugar
  const texto = textoCrudo.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/^\s*\/\/.*$/gm, '');
  const consts = constantes(texto);
  for (const m of texto.matchAll(/[{,]\s*freno\s*[:,}]/g)) {
    const obj = objetoAlrededor(texto, m.index + m[0].indexOf('freno'));
    // sólo lo que va al registro: un objeto con freno y veredicto (otros objetos usan `freno` para otra cosa)
    if (!obj || !/[{,]\s*veredicto\s*[:,}]/.test(obj)) continue;
    const f = propiedad(obj, 'freno', consts);
    // `{ freno, regla, … }` que pasa de largo lo que recibe (el envoltorio de cierre): lo que lleva lo mide su llamador
    if (!f || (f.noLeido === 'freno')) continue;
    const r = renglon(texto, m.index + 1);
    if (f.noLeido) { out.push({ clase: 'freno', noLeido: f.noLeido, rel, renglon: r }); continue; }
    out.push({ clase: 'freno', valor: f.literal, rel, renglon: r });
    for (const clave of CLAVES.slice(1)) {
      const p = propiedad(obj, clave, consts);
      if (!p) continue;
      if (p.literal !== undefined) out.push({ clase: clave, valor: p.literal, freno: f.literal, obj, rel, renglon: r });
      else if (p.literales) for (const valor of p.literales) out.push({ clase: clave, valor, freno: f.literal, rel, renglon: r });
      else out.push({ clase: clave, noLeido: p.noLeido, freno: f.literal, rel, renglon: r });
    }
  }
  return out;
}

// Las palabras de una llamada de bash, con sus comillas resueltas; `null` para una que no es literal.
function palabrasBash(linea) {
  const out = [];
  // una sustitución `$( … )`, con sus comillas adentro, es UNA palabra que no es literal
  let plano = '';
  for (let i = 0; i < linea.length; i++) {
    if (linea[i] === '$' && linea[i + 1] === '(') {
      let prof = 0;
      let k = i + 1;
      for (; k < linea.length; k++) { if (linea[k] === '(') prof++; else if (linea[k] === ')' && --prof === 0) break; }
      plano += '$SUSTITUCION';
      i = k;
    } else plano += linea[i];
  }
  linea = plano;
  for (const m of linea.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s;&|)]+)/g)) {
    const w = m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3];
    if (m[3] !== undefined && /^(#|\|\||&&)/.test(m[3])) break;
    out.push({ valor: /[$`]/.test(w) && m[2] === undefined ? null : w, crudo: m[0] });
  }
  return out;
}

/** Los valores de un guion de shell: las llamadas a su `constancia` y las llamadas directas al registro. */
function valoresSh(rel, texto) {
  const out = [];
  const lineas = texto.split('\n');
  const def = /constancia\(\)\s*\{[\s\S]{0,2500}?--guard\s+([a-z-]+)/.exec(texto);
  if (def) {
    const freno = def[1];
    const posiciones = freno === 'safety-guard' ? { 0: 'regla', 1: 'veredicto', 5: 'escape', 6: 'motivo' } : { 0: 'regla', 1: 'veredicto' };
    out.push({ clase: 'freno', valor: freno, rel, renglon: renglon(texto, def.index) });
    lineas.forEach((l, i) => {
      const sinComentario = l.replace(/^\s*#.*$/, '');
      for (const m of sinComentario.matchAll(/(?:^|[;&|{(]|\bthen|\belse|\bdo)\s*constancia\s+([^;&|\n]*)/g)) {
        const args = palabrasBash(m[1]);
        for (const [pos, clase] of Object.entries(posiciones)) {
          const w = args[Number(pos)];
          if (!w || w.valor === '') continue; // un argumento vacío es «sin ese dato»
          if (w.valor === null) out.push({ clase, noLeido: w.crudo, freno, rel, renglon: i + 1 });
          else out.push({ clase, valor: w.valor, freno, rel, renglon: i + 1 });
        }
      }
    });
  }
  // las llamadas directas: `guard-record.js … --guard <freno> --rule <regla> --verdict <veredicto> …`, por nombre. Los
  // argumentos posicionales del envoltorio (`"$1"`) son lo que mide su llamador, arriba
  const POR_NOMBRE = { '--rule': 'regla', '--verdict': 'veredicto', '--reason': 'motivo', '--escape': 'escape' };
  lineas.forEach((l, i) => {
    if (/^\s*#/.test(l) || !/guard-record|LIB_CONSTANCIA|\$lib/.test(l) || !/--guard\s/.test(l)) return;
    const args = palabrasBash(l.slice(l.indexOf('--guard')));
    const g = args[1];
    if (!g || g.valor === null) { out.push({ clase: 'freno', noLeido: g ? g.crudo : '(nada)', rel, renglon: i + 1 }); return; }
    const freno = g.valor;
    out.push({ clase: 'freno', valor: freno, rel, renglon: i + 1 });
    for (let k = 2; k < args.length; k++) {
      const clase = POR_NOMBRE[args[k].valor];
      if (!clase) continue;
      const w = args[k + 1];
      if (!w || /^"?\$\{?[0-9]/.test(w.crudo)) continue;
      if (w.valor === null) out.push({ clase, noLeido: w.crudo, freno, rel, renglon: i + 1 });
      else out.push({ clase, valor: w.valor, freno, rel, renglon: i + 1 });
    }
  });
  return out;
}

function casaDePrueba() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vocab-registro-'));
  const leer = (f) => { try { return fs.readFileSync(path.join(GR_STATE(home), f), 'utf8'); } catch { return ''; } };
  return { home, leer, borrar: () => fs.rmSync(home, { recursive: true, force: true }) };
}
// la carpeta del estado como la arma el registro
function GR_STATE(home) {
  const lib = path.join(RAIZ, 'scripts', 'setup', 'harness', 'tycon-home.js');
  return fs.existsSync(lib) ? require(lib).stateDir(home) : path.join(home, '.claude', '.tycon-pipeline');
}

/** ¿El registro anota este escape? Se prueba anotándolo en una casa de prueba. */
function escapeAceptado(escape, freno) {
  const c = casaDePrueba();
  try {
    const def = GR.FRENOS[freno] || GR.FRENOS['safety-guard'];
    const regla = def.forma ? 'ESC-C3' : def.reglas[0];
    GR.anotar({ freno: GR.FRENOS[freno] ? freno : 'safety-guard', regla, veredicto: 'escape', escape, home: c.home, cmd: 'x' });
    const linea = c.leer('frenos.jsonl').trim().split('\n').filter(Boolean).map(JSON.parse).pop() || {};
    return { ok: linea.escape === escape && c.leer('hook-errors.log') === '', errores: c.leer('hook-errors.log') };
  } finally { c.borrar(); }
}

/** Los problemas de una lista de valores: `{ rojos: [texto], noLeidos: [texto] }`. */
function revisar(valores) {
  const rojos = [];
  const noLeidos = [];
  const donde = (v) => `${v.rel}:${v.renglon}`;
  for (const v of valores) {
    if (v.noLeido !== undefined) { noLeidos.push(`${donde(v)} ${v.clase}=${v.noLeido}`); continue; }
    const def = GR.FRENOS[v.freno || v.valor];
    if (v.clase === 'freno') { if (!GR.FRENOS[v.valor]) rojos.push(`freno «${v.valor}» no está en FRENOS (${donde(v)})`); continue; }
    if (!def) continue; // su freno ya salió rojo
    if (v.clase === 'regla' && GR.reglaNormalizada(v.freno, v.valor) !== v.valor) rojos.push(`regla «${v.valor}» no está en las reglas de ${v.freno} (${donde(v)})`);
    if (v.clase === 'veredicto' && !GR.veredictoValido(v.freno, v.valor)) rojos.push(`veredicto «${v.valor}» no vale para ${v.freno} (${donde(v)})`);
    if (v.clase === 'motivo') {
      const listas = GR.MOTIVOS[v.freno] || {};
      if (!Object.values(listas).some((l) => l.includes(v.valor))) rojos.push(`motivo «${v.valor}» no está en MOTIVOS de ${v.freno} (${donde(v)})`);
    }
    if (v.clase === 'escape' && !escapeAceptado(v.valor, v.freno).ok) rojos.push(`escape «${v.valor}» no lo anota el registro (${donde(v)})`);
  }
  return { rojos, noLeidos };
}

function valoresDe(raiz) {
  return productores(raiz).flatMap(({ rel, texto }) => (rel.endsWith('.js') ? valoresJs(rel, texto) : valoresSh(rel, texto)));
}

test('T1 Contrato_LiteralesDeLosProductores_EnLaLista @story-10.2 @ac-1', () => {
  const valores = valoresDe(RAIZ);
  const leidos = valores.filter((v) => v.noLeido === undefined);
  // la prueba ve a los productores de verdad: si deja de verlos, no prueba nada
  const frenosVistos = new Set(leidos.filter((v) => v.clase === 'freno').map((v) => v.valor));
  for (const f of ['safety-guard', 'test-scope-guard', 'engram-manifest', 'session-cap-guard', 'on-pre-commit'])
    assert.ok(frenosVistos.has(f), `la prueba no ve a ${f}: ${[...frenosVistos].join(', ')}`);
  // y los que llaman al registro directo, también desde un guion sin extensión fuera de scripts/
  assert.ok(leidos.some((v) => v.rel === '.githooks/pre-commit-checks' && v.valor === 'could-not-look'), 'la prueba no ve la llamada directa de .githooks/pre-commit-checks');
  const { rojos } = revisar(valores);
  assert.deepStrictEqual(rojos, [], `valores fuera de su lista:\n${rojos.join('\n')}`);
});

test('T2 Contrato_LiteralFuera_NombraValorClaseYArchivo @story-10.2 @ac-2', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'vocab-juguete-'));
  try {
    fs.mkdirSync(path.join(raiz, 'scripts', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(raiz, 'scripts', 'hooks', 'juguete.js'), [
      "const G = require('../lib/guard-record.js');",
      "G.anotar({ freno: 'safety-guard', regla: 'GIT-C4', veredicto: 'escape', escape: 'inventado' });",
      "G.anotar({ freno: 'session-cap-guard', regla: 'tope', veredicto: 'bloqueo', motivo: 'otro' });",
      "G.anotar({ freno: 'no-existe', regla: 'x', veredicto: 'paso' });",
    ].join('\n'));
    fs.writeFileSync(path.join(raiz, 'scripts', 'hooks', 'juguete.sh'), [
      'constancia() { printf x | node "$lib/guard-record.js" --guard test-scope-guard --rule "$1" --verdict "$2"; }',
      'constancia regla-inventada bloqueo',
      'constancia "$RULE" paso',
      'printf x | node "$LIB_CONSTANCIA" --guard internal-history --rule inventada --verdict bloqueo --cmd-stdin',
    ].join('\n'));
    const { rojos, noLeidos } = revisar(valoresDe(raiz));
    assert.deepStrictEqual(rojos.sort(), [
      'escape «inventado» no lo anota el registro (scripts/hooks/juguete.js:2)',
      'freno «no-existe» no está en FRENOS (scripts/hooks/juguete.js:4)',
      'motivo «otro» no está en MOTIVOS de session-cap-guard (scripts/hooks/juguete.js:3)',
      'regla «inventada» no está en las reglas de internal-history (scripts/hooks/juguete.sh:4)',
      'regla «regla-inventada» no está en las reglas de test-scope-guard (scripts/hooks/juguete.sh:2)',
    ]);
    assert.deepStrictEqual(noLeidos, ['scripts/hooks/juguete.sh:3 regla="$RULE"']);
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('T3 Contrato_FirmasDelCatalogo_SeAnotanComoEscape @story-10.2 @ac-3', () => {
  const ids = SIGNATURES.map((s) => s.id).filter((id) => !id.startsWith('escape:'));
  assert.ok(ids.length > 10, `el catálogo trae ${ids.length} firmas`);
  const fallan = ids.map((id) => [id, escapeAceptado(id, 'safety-guard')]).filter(([, r]) => !r.ok).map(([id, r]) => `${id}: ${r.errores.trim()}`);
  assert.deepStrictEqual(fallan, [], `firmas del catálogo que el registro no anota:\n${fallan.join('\n')}`);
});

test('T4 Contrato_PlanApproval_SeAnota @story-10.2 @ac-3', () => {
  const r = escapeAceptado('plan-approval', 'safety-guard');
  assert.ok(r.ok, `plan-approval no se anota: ${r.errores}`);
});

test('T5 Contrato_NoLiterales_SeCuentanConPiso @story-10.2 @ac-4', () => {
  const { noLeidos } = revisar(valoresDe(RAIZ).filter((v) => v.noLeido !== undefined));
  assert.strictEqual(noLeidos.length, NO_LEIDOS, `los valores que la prueba no puede leer son ${noLeidos.length}, no ${NO_LEIDOS}:\n${noLeidos.join('\n')}`);
});
