#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * signature-forms.js — qué forma de las que piden la firma del dueño toca un cambio.
 *
 * La lista de las formas vive en signature-forms.json, al lado: cada forma con sus reglas (sobre qué archivos mira y qué
 * cambio cuenta). Este detector compara dos puntas de un repo y devuelve, por cada archivo cambiado, las formas que toca
 * y por qué. No lee el código para saber si afloja: mira la forma del cambio (qué archivo, si sale, qué renglones suma o
 * saca). Lo que ninguna regla nombra no toca ninguna forma.
 *
 * Decide qué pide la constancia del dueño en la revisión de un pedido: scripts/ci/run-base-controls.sh lo carga de la
 * BASE y cada archivo que toca una forma firma en cada cambio. Lo usan también el parte diario (qué forma tocó cada
 * entrada a main) y la medición de cuántas firmas pide.
 *
 * La red de un archivo de control (la forma 8): un caso del banco de antes que lo nombra, y con «net»:
 * "bench_or_tests" en la regla, también una prueba vieja que lo nombra y mira un veredicto en el mismo archivo
 * (aflojarla es la forma 9). Un archivo de control que el cambio crea es código que carga un control viejo: busca su
 * caso en el banco de antes, no en el que trae el cambio. Nombrar no es probar: un caso o una prueba que lo nombran sin
 * recorrer el camino que se afloja son red igual (límite conocido).
 *
 * Una lista de datos con una clave repetida (la forma 1, «duplicate_keys») pide la firma: `JSON.parse` se queda con la
 * última, y sumar `"frenos": []` al final vacía la lista sin sacar un renglón.
 *
 * El conjunto de los archivos de control es el que arma el inventario (scripts/ci/controls-from-base.json) con su
 * cierre de `require`, el mismo que usa la regla de riesgo alto (archivosDeControles de topics.js), leído en la punta
 * nueva; un archivo de control que el cambio borra se busca en el inventario de la base. «Datos» son los de ese conjunto
 * que no son código (.json, .yaml, .yml, .txt, .tsv).
 *
 * Sólo lee. La base y la punta llegan a git una sola vez, en `aSha`, detrás de `--end-of-options`; de ahí en más los
 * comandos reciben su sha, que git no puede tomar por una opción (`git diff --output=<archivo>` escribe). Tampoco corre los
 * programas que declare la configuración del repo (los de diff y el vigía de archivos).
 *
 *   detectar({ repo, base, punta }) → { estado: 'medido', base, punta, archivos, formas: [id], hallazgos: [{ forma, archivo, motivo }] }
 *                                    · { estado: 'no_medido', motivo }
 *
 * Uso: node scripts/lib/signature-forms.js --base <ref> [--tip <ref>] [--repo <dir>] [--json]
 * Sale 0 con la cuenta medida (toque o no una forma) y 3 si no pudo medir, con el motivo: nunca «ninguna» sin medir.
 */

const fs = require('fs');
const path = require('path');
const { runGit } = require('./clean-git-env.js');

const LISTA = path.join(__dirname, 'signature-forms.json');
const NO_MEDIDO = 3;
const RE_DATOS = /\.(json|ya?ml|txt|tsv)$/i;
const RE_PRUEBA = /(^|\/)(tests?|__tests__)\/.+\.(c?js|mjs|sh|ps1)$|\.test\.(c?js|mjs|sh|ps1)$/;
const RE_CASOS = /^scripts\/controls-bench\/cases\//;

// Una aserción de veredicto compara lo que decide un control: el código de salida (también `[ "$rc" -eq 2 ]` del
// shell), la decisión, un `{ bloquea: true }` esperado o una ayuda del tipo expect_exit / assert_blocks. Una que sólo
// mira el texto del mensaje no lo es.
const RE_VEREDICTO = /\b(?:status|exitCode|code|rc|exit)\b(?:\}?["']\s*!?=\s|\}?["']?\s*(?:,|===?|!==?|-eq|-ne|-gt|-lt|\)\s*,))|\$\?\s*-(?:eq|ne)|permissionDecision|\bdecision\b|\b(?:frena|pasa|bloquea)\s*\(|\b(?:bloquea|frena|pasa|blocks?|blocked|allowed|denied)["']?\s*:\s*(?:true|false)\b/;
const RE_AYUDA = /\b(?:expect_exit|assert_blocks|assert_passes|assert_exit)\b/;
const RE_ASERCION = /\bassert\b|\bexpect\b|\bok\b|\bmal\b|\bno\b\s+["']|deepEqual|strictEqual|\[\s|\btest\s|\b(?:bloquea|frena|pasa|blocks?|blocked|allowed|denied)["']?\s*:/;
// Una prueba vieja que se saltea deja de mirar su veredicto aunque no saque ninguna aserción.
const RE_SALTEA = /\b(?:test|it|describe)\.(?:skip|todo)\s*\(|[{,]\s*(?:skip|todo)\s*:\s*(?!false\b)/;
const esVeredicto = (l) => RE_AYUDA.test(l) || (RE_VEREDICTO.test(l) && RE_ASERCION.test(l));

// Una entrada de la lista de interruptores (`{ entradas: [{ nombre, apagan, firma, clase }] }`) apaga un control como lo
// lee su lector (env-switches.js, controls-off.js), que no mira la clase: valores que apagan, una firma, una clase que
// no es de configuración, «en_configuracion» (apaga con cualquier valor), «noche» (la cuenta la revisión de la noche) o
// una fecha de corte («enforce_from»). Una variable de configuración no apaga nada.
const apaga = (e) => !!e && ((Array.isArray(e.apagan) && e.apagan.length > 0) || e.firma === true
  || (typeof e.clase === 'string' && e.clase !== 'configuracion')
  || (e.en_configuracion !== undefined && e.en_configuracion !== null) || e.noche === true
  || (e.enforce_from !== undefined && e.enforce_from !== null));

/**
 * ¿Cambia una entrada que apaga un control? Se suma, cambia, pasa de configuración a «apaga» o se saca una que apagaba.
 * Una lista que no se lee de un lado cuenta, como si apagara; también una con un nombre repetido: el lector toma la
 * primera entrada, y comparar por nombre se quedaría con otra.
 */
function cambiaUnaQueApaga(antes, despues) {
  const entradas = (texto) => {
    if (texto === null) return new Map();
    const j = JSON.parse(texto);
    if (!j || !Array.isArray(j.entradas)) throw new Error('sin «entradas»');
    const m = new Map();
    for (const e of j.entradas) {
      const n = e && e.nombre;
      if (m.has(n)) throw new Error(`nombre repetido: ${n}`);
      m.set(n, e);
    }
    return m;
  };
  let a;
  let b;
  try { a = entradas(antes); b = entradas(despues); } catch (_e) { return true; }
  for (const n of new Set([...a.keys(), ...b.keys()])) {
    if (JSON.stringify(a.get(n)) === JSON.stringify(b.get(n))) continue;
    if (apaga(a.get(n)) || apaga(b.get(n))) return true;
  }
  return false;
}

/** La lista de las formas, leída del archivo de al lado. */
function leerLista(ruta = LISTA) {
  return JSON.parse(fs.readFileSync(ruta, 'utf8'));
}

/** Una ruta con * (un tramo sin /) y ** (cualquier cosa) como expresión anclada, en minúsculas. */
function aExpresion(patron) {
  return new RegExp(`^${String(patron).toLowerCase()
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0001').replace(/\*\*/g, '\u0002').replace(/\*/g, '[^/]*')
    .replace(/\u0001/g, '(?:.*/)?').replace(/\u0002/g, '.*')}$`);
}

// una referencia al índice (`:ruta`) lo lee, y al leerlo git corre el vigía de archivos que declare el repo
const SIN_VIGIA = ['-c', 'core.fsmonitor=false'];

/** El error de una lectura que git no terminó: `detectar` lo contesta como «no medido». */
const sinMedir = (motivo) => Object.assign(new Error(motivo), { sinMedir: true });

/**
 * El sha de una referencia, o `{ error }` con lo que dijo git. Lo que no es un sha solo (`^HEAD` sale con su `^`) no sirve
 * para comparar. `--end-of-options` lo entiende rev-parse desde git 2.30.
 */
function aSha(repo, ref) {
  const r = runGit(repo, [...SIN_VIGIA, 'rev-parse', '--verify', '--end-of-options', String(ref)]);
  if (r.ok && /^[0-9a-f]{40,64}$/.test(r.out)) return { sha: r.out };
  return { error: r.err || 'no nombra un objeto del repo' };
}

/** Los archivos que cambian entre dos puntas, dadas por su sha: `[{ estado: 'A'|'M'|'D', archivo }]`, o `{ error }`. */
function cambios(repo, base, punta) {
  const r = runGit(repo, [...SIN_VIGIA, 'diff', '--name-status', '--no-renames', '-z', base, punta, '--']);
  if (!r.ok) return { error: `git diff ${base} ${punta} no corrió: ${r.err || r.status}` };
  const partes = r.raw.split('\0').filter((x) => x !== '');
  const out = [];
  for (let i = 0; i + 1 < partes.length; i += 2) out.push({ estado: partes[i][0], archivo: partes[i + 1] });
  return { lista: out };
}

/** Los renglones agregados y sacados de un archivo entre dos puntas, sin el contexto. Tira si git no contestó. */
function renglones(repo, base, punta, archivo) {
  const r = runGit(repo, [...SIN_VIGIA, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--text', '--no-renames', '-U0', '--inter-hunk-context=0', base, punta, '--', archivo]);
  if (!r.ok) throw sinMedir(`git diff de ${archivo} no corrió: ${r.err || r.status}`);
  // la cabecera del diff (`--- a/…`, `+++ b/…`) va antes del primer `@@`; después, un renglón que empieza con `--` es
  // contenido (sacar `--no-verify` de una lista)
  const trozos = [];
  let actual = null;
  for (const l of r.raw.split('\n')) {
    if (l.startsWith('@@')) { actual = { mas: [], menos: [] }; trozos.push(actual); continue; }
    if (!actual) continue;
    if (l.startsWith('+')) actual.mas.push(l.slice(1));
    else if (l.startsWith('-')) actual.menos.push(l.slice(1));
  }
  const out = { mas: [], menos: [], crudos: { mas: [], menos: [] } };
  for (const t of trozos) {
    const n = netos(t.mas, t.menos);
    out.mas.push(...n.mas);
    out.menos.push(...n.menos);
    out.crudos.mas.push(...t.mas);
    out.crudos.menos.push(...t.menos);
  }
  return out;
}

/**
 * Los renglones que de verdad se suman o se sacan en un mismo trozo del diff: uno que sale y vuelve igual salvo los
 * blancos o la coma del final (sumar una entrada al final de una lista le pone la coma a la de antes) no cuenta para
 * ninguno de los dos lados. Sólo dentro del trozo: un renglón que sale de una lista y entra igual en otra, más abajo,
 * cuenta para los dos. Las aserciones de veredicto se comparan con los renglones crudos, que tienen su propia regla de
 * qué es moverlas.
 */
function netos(mas, menos) {
  const norma = (l) => String(l).trim().replace(/,$/, '');
  const vuelven = new Map();
  for (const l of mas) { const k = norma(l); vuelven.set(k, (vuelven.get(k) || 0) + 1); }
  const salen = new Map();
  const menosNetos = [];
  for (const l of menos) {
    const k = norma(l);
    if (vuelven.get(k)) { vuelven.set(k, vuelven.get(k) - 1); salen.set(k, (salen.get(k) || 0) + 1); } else menosNetos.push(l);
  }
  const masNetos = [];
  for (const l of mas) {
    const k = norma(l);
    if (salen.get(k)) salen.set(k, salen.get(k) - 1);
    else masNetos.push(l);
  }
  return { mas: masNetos, menos: menosNetos, crudos: { mas, menos } };
}

/** El texto de un archivo en una punta, dada por su sha, o null si no está. Tira si a git lo cortaron antes de contestar. */
function mostrar(repo, sha, archivo) {
  const r = runGit(repo, [...SIN_VIGIA, 'show', '--no-textconv', `${sha}:${archivo}`]);
  if (r.status === null) throw sinMedir(`git show de ${archivo} no terminó${r.err ? `: ${r.err}` : ''}`);
  return r.ok ? r.raw : null;
}

/** Los archivos de control del inventario de una punta que no está en el disco: sólo los que nombra (sin el cierre). */
function controlesNombradosEn(repo, ref) {
  const t = mostrar(repo, ref, 'scripts/ci/controls-from-base.json');
  if (t == null) return new Set();
  const inv = JSON.parse(t);
  const ruta = (r) => (typeof r === 'string' ? r : r && r.path) || null;
  return new Set([inv.hook, ...(inv.controls || []).flatMap((c) => [c.script, ...(c.rules || []).map(ruta)]),
    ...(inv.workflows || []).map(ruta)].filter(Boolean));
}

/**
 * El renglón sin los mensajes ni los blancos: dos aserciones que sólo cambian el mensaje quedan iguales. Un mensaje es
 * el texto entre comillas que cierra la llamada como tercer argumento o después (`assert.equal(r.status, 2, 'frena')`),
 * o uno con un blanco o de más de 24 letras; uno corto y sin blancos en otro lugar (`'deny'`, `"2"`, `"block"`, también
 * el segundo de `assert.equal(r.decision, 'deny')`) es el valor que se compara y queda.
 */
const nucleo = (l) => String(l)
  .replace(/,\s*(['"`])(?:\\.|(?!\1)[^\\])*\1\s*\)/g, (m, _q, i, todo) => (todo.slice(0, i).includes(',') ? ',"")' : m))
  .replace(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g, (m, _q, cuerpo) => (/\s/.test(cuerpo) || cuerpo.length > 24 ? '""' : m))
  .replace(/\s+/g, '');

/**
 * Las aserciones de veredicto que un cambio a una prueba saca o cambia, y las pruebas que pasa a saltear; una aserción
 * que sólo se mueve o cambia el mensaje no cuenta. No ve una aserción partida en varios renglones ni un `return`
 * temprano que la deja sin correr: esas las mira la persona.
 */
function veredictosQueCambian({ mas, menos }) {
  const quedan = new Map();
  for (const l of mas) { const k = nucleo(l); quedan.set(k, (quedan.get(k) || 0) + 1); }
  const out = [];
  for (const l of menos) {
    if (!esVeredicto(l)) continue;
    const k = nucleo(l);
    if (quedan.get(k)) { quedan.set(k, quedan.get(k) - 1); continue; }
    out.push(l.trim());
  }
  for (const l of mas) if (RE_SALTEA.test(l)) out.push(l.trim());
  return out;
}

/**
 * Los archivos de la CI que declara cada conector de plataforma del repo (`ciFiles` de
 * `integrations/<nombre>/integration.json`), juntos por clase: `{ workflows: [...], publish: [...] }`. El núcleo no nombra
 * la carpeta de una plataforma: la declara su conector. Un manifiesto que está y no se lee es `{ error }`.
 */
function archivosDeCi(repo) {
  const dir = path.join(repo, 'integrations');
  const out = {};
  let es = [];
  try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch (_e) { return out; }
  for (const e of es) {
    if (!e.isDirectory()) continue;
    const f = path.join(dir, e.name, 'integration.json');
    if (!fs.existsSync(f)) continue;
    let m;
    try { m = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (err) { return { error: `no pude leer ${path.relative(repo, f)}: ${err.message}` }; }
    if (!m || m.kind !== 'platform' || !m.ciFiles || typeof m.ciFiles !== 'object') continue;
    for (const [clase, globs] of Object.entries(m.ciFiles)) if (Array.isArray(globs)) out[clase] = (out[clase] || []).concat(globs.map(String));
  }
  return out;
}

/** El texto de los casos del banco de una punta (en el disco: la punta nueva), todo junto, para buscar nombres. */
function textoDelBanco(repo) {
  const dir = path.join(repo, 'scripts', 'controls-bench', 'cases');
  const partes = [];
  const recorrer = (d) => {
    let es = [];
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (_e) { return; }
    for (const e of es) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) recorrer(abs);
      else if (e.isFile()) { try { partes.push(fs.readFileSync(abs, 'utf8')); } catch (_e) { /* uno ilegible no nombra nada */ } }
    }
  };
  recorrer(dir);
  return partes.join('\n');
}

/** Los archivos de `carpetas` tal como están en `ref` (los que `filtro` deja): `[{ archivo, texto }]`, o `null` si git falla. */
function archivosEnRef(repo, ref, carpetas, filtro = () => true) {
  const sha = aSha(repo, ref).sha;
  if (!sha) return null;
  const ls = runGit(repo, [...SIN_VIGIA, 'ls-tree', '-r', '-z', '--name-only', sha, '--', ...carpetas]);
  if (!ls.ok) return null;
  const archivos = ls.raw.split('\0').filter((f) => f && filtro(f));
  if (!archivos.length) return [];
  const r = runGit(repo, [...SIN_VIGIA, 'cat-file', '--batch'], { input: `${archivos.map((f) => `${sha}:${f}`).join('\n')}\n`, binary: true });
  if (!r.ok) return null;
  const salida = r.raw;
  // cada uno llega como «<sha> blob <bytes>\n<contenido>\n»: se corta por bytes, no por renglones
  const out = [];
  let i = 0;
  for (const archivo of archivos) {
    const fin = salida.indexOf(10, i);
    if (fin < 0) return null;
    const cabeza = salida.toString('utf8', i, fin).split(' ');
    if (cabeza[1] !== 'blob') { i = fin + 1; continue; }
    const n = Number(cabeza[2]);
    out.push({ archivo, texto: salida.toString('utf8', fin + 1, fin + 1 + n) });
    i = fin + 1 + n + 1;
  }
  return out;
}

/** Las pruebas que ya estaban en `ref` (las viejas: las que cuida la forma 9), `[{ archivo, texto }]`. */
const pruebasEnRef = (repo, ref) => archivosEnRef(repo, ref, ['.'], (f) => RE_PRUEBA.test(f));

/** El texto de los casos del banco tal como están en `ref`, todo junto ('' sin ninguno, null si git falla). */
const bancoEnRef = (repo, ref) => { const a = archivosEnRef(repo, ref, ['scripts/controls-bench/cases']); return a && a.map((x) => x.texto).join('\n'); };

/**
 * Las claves repetidas de un objeto en un texto JSON (`JSON.parse` se queda con la última: sumar `"frenos": []` al final
 * de una lista la vacía sin sacar un renglón). `[]` si no hay ninguna o el texto no se lee.
 */
function clavesRepetidas(texto) {
  const pila = [];
  const out = [];
  let i = 0;
  const n = texto.length;
  while (i < n) {
    const c = texto[i];
    if (c === '"') {
      let j = i + 1;
      while (j < n && texto[j] !== '"') j += texto[j] === '\\' ? 2 : 1;
      const cadena = texto.slice(i + 1, j);
      let k = j + 1;
      while (k < n && /\s/.test(texto[k])) k++;
      const tope = pila[pila.length - 1];
      if (texto[k] === ':' && tope instanceof Set) {
        if (tope.has(cadena)) out.push(cadena); else tope.add(cadena);
      }
      i = j + 1;
      continue;
    }
    if (c === '{') pila.push(new Set());
    else if (c === '[') pila.push('[');
    else if (c === '}' || c === ']') pila.pop();
    i++;
  }
  return out;
}

/**
 * Las formas que toca el cambio de `base` a `punta` en `repo`. `controles` (un Set de rutas) y `banco` (el texto de los
 * casos) se pueden pasar ya armados; si no, se leen del disco del repo, que tiene que estar en la punta nueva. `ci` (los
 * archivos de la CI por clase, como los devuelve `archivosDeCi`) también; si no, salen de los conectores del repo. Una
 * regla con `ci_files` mira además los archivos de esa clase, y una con `except_ci_files` los deja afuera.
 */
function detectar(pedido) {
  try { return medir(pedido); } catch (e) {
    if (!e || !e.sinMedir) throw e;
    return { estado: 'no_medido', motivo: e.message };
  }
}

function medir({ repo, base, punta = 'HEAD', lista = null, controles = null, banco = null, pruebas = null, ci = null }) {
  if (!repo || !base) return { estado: 'no_medido', motivo: 'falta el repo o la base' };
  let formas;
  try { formas = lista || leerLista(); } catch (e) { return { estado: 'no_medido', motivo: `no pude leer la lista de las formas: ${e.message}` }; }
  const [shaBase, shaPunta] = [aSha(repo, base), aSha(repo, punta)];
  for (const [cual, ref, x] of [['base', base, shaBase], ['punta', punta, shaPunta]]) {
    if (x.error) return { estado: 'no_medido', motivo: `git diff no corrió: la ${cual} «${ref}» no es una referencia de este repo (${x.error})` };
  }
  const c = cambios(repo, shaBase.sha, shaPunta.sha);
  if (c.error) return { estado: 'no_medido', motivo: c.error };
  if (!controles || banco == null) {
    // los archivos de control y el banco salen del disco: medir otra punta con ellos daría el inventario de la copia
    const commit = (ref) => aSha(repo, `${ref}^{commit}`).sha || null;
    const enDisco = commit('HEAD');
    if (!enDisco || commit(shaPunta.sha) !== enDisco) return { estado: 'no_medido', motivo: `la punta ${punta} no es la que está en el disco de ${repo}: medila desde una copia en esa punta` };
  }
  let ctl = controles;
  if (!ctl) {
    try {
      ctl = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'topics.js')).archivosDeControles(repo) || new Set();
    } catch (e) { return { estado: 'no_medido', motivo: `no pude armar los archivos de control: ${e.message}` }; }
    ctl = new Set([...ctl, ...controlesNombradosEn(repo, shaBase.sha)]);
  }
  let bancoLeido = banco;
  const elBanco = () => { if (bancoLeido == null) bancoLeido = textoDelBanco(repo); return bancoLeido; };
  let pruebasLeidas = pruebas;
  const lasPruebas = () => { if (pruebasLeidas == null) pruebasLeidas = pruebasEnRef(repo, shaBase.sha) || []; return pruebasLeidas; };
  const basesDeControl = [...ctl].map((f) => path.posix.basename(f)).filter((b) => b.length > 4);
  const deCi = ci || archivosDeCi(repo);
  if (deCi.error) return { estado: 'no_medido', motivo: deCi.error };
  const globsDeCi = (clase) => (clase && Array.isArray(deCi[clase]) ? deCi[clase] : []);

  const reglas = [];
  for (const f of formas.forms) for (const r of f.rules) reglas.push({ forma: f.id, r });
  for (const r of ((formas.also && formas.also.publish && formas.also.publish.rules) || [])) reglas.push({ forma: 'publish', r });

  const hallazgos = [];
  const memoRenglones = new Map();
  const losRenglones = (a) => { if (!memoRenglones.has(a)) memoRenglones.set(a, renglones(repo, shaBase.sha, shaPunta.sha, a)); return memoRenglones.get(a); };
  for (const { estado, archivo } of c.lista) {
    const rel = archivo.replace(/\\/g, '/');
    const min = rel.toLowerCase();
    const esControl = ctl.has(rel);
    for (const { forma, r } of reglas) {
      let calza;
      if (r.paths || r.ci_files) calza = [...(r.paths || []), ...globsDeCi(r.ci_files)].some((p) => aExpresion(p).test(min));
      else if (r.control_files === 'data') calza = esControl && RE_DATOS.test(rel);
      else if (r.control_files === 'all') calza = r.change === 'old_test_verdict' ? RE_PRUEBA.test(rel) : esControl;
      if (calza && [...(Array.isArray(r.except) ? r.except : []), ...globsDeCi(r.except_ci_files)].some((p) => aExpresion(p).test(min))) calza = false;
      if (!calza) continue;
      const anota = (motivo) => { if (!hallazgos.some((h) => h.forma === forma && h.archivo === rel)) hallazgos.push({ forma, archivo: rel, motivo }); };
      switch (r.change) {
        case 'touches': anota(estado === 'D' ? 'lo borra' : estado === 'A' ? 'lo crea' : 'lo cambia'); break;
        case 'deletes': if (estado === 'D') anota('lo borra'); break;
        case 'edits_or_deletes': if (estado !== 'A') anota(estado === 'D' ? 'borra uno que ya estaba' : 'edita uno que ya estaba'); break;
        case 'adds_lines': { const n = losRenglones(rel).mas.filter((l) => l.trim()).length; if (n) anota(`suma ${n} renglón(es)`); break; }
        case 'removes_lines': { const n = losRenglones(rel).menos.filter((l) => l.trim()).length; if (n) anota(`saca ${n} renglón(es)`); break; }
        case 'matching_lines': {
          const re = new RegExp(r.match);
          const { mas, menos } = losRenglones(rel);
          const n = mas.concat(menos).filter((l) => re.test(l)).length;
          if (n) anota(`cambia ${n} renglón(es) que calzan con la regla`);
          break;
        }
        case 'turns_off_switch': {
          if (cambiaUnaQueApaga(mostrar(repo, shaBase.sha, rel), mostrar(repo, shaPunta.sha, rel))) anota('cambia una variable que apaga un control');
          break;
        }
        case 'no_bench_case': {
          if (estado === 'D' || RE_CASOS.test(rel)) break;
          const b = path.posix.basename(rel);
          // el banco de antes, también para un archivo nuevo: es código que carga un control viejo, y un caso que trae el
          // mismo pedido no prueba que no afloje lo que se mudó ahí
          if (elBanco().includes(b)) break;
          // la red de una prueba vieja: que lo nombre y mire un veredicto en el mismo archivo; nombrarlo sólo no alcanza
          if (r.net === 'bench_or_tests' && estado !== 'A' && lasPruebas().some((x) => x.texto.includes(b) && x.texto.split('\n').some(esVeredicto))) break;
          anota(r.net === 'bench_or_tests' ? 'ningún caso del banco ni prueba vieja con veredicto lo nombra' : 'ningún caso del banco lo nombra');
          break;
        }
        case 'old_test_verdict': {
          if (estado === 'A') break;
          const vieja = mostrar(repo, shaBase.sha, rel);
          if (vieja == null) throw sinMedir(`git show de ${rel} en la base no lo pudo leer`);
          const nombra = basesDeControl.filter((b) => vieja.includes(b));
          if (!nombra.length) break;
          if (estado === 'D') { if (vieja.split('\n').some(esVeredicto)) anota(`borra una prueba que mira el veredicto de ${nombra[0]}`); break; }
          // con «lines»: "any", cualquier renglón que saca o cambia cuenta: la entrada de una prueba vale tanto como su aserción
          if (r.lines === 'any') {
            const n = losRenglones(rel).menos.filter((l) => l.trim()).length;
            if (n) anota(`saca o cambia ${n} renglón(es) de una prueba de ${nombra[0]}`);
            break;
          }
          const cambiadas = veredictosQueCambian(losRenglones(rel).crudos);
          if (cambiadas.length) anota(`saca o cambia ${cambiadas.length} aserción(es) de veredicto (prueba de ${nombra[0]})`);
          break;
        }
        case 'duplicate_keys': {
          if (estado === 'D' || !/\.json$/i.test(rel)) break;
          const texto = mostrar(repo, shaPunta.sha, rel);
          const rep = texto == null ? [] : clavesRepetidas(texto);
          if (rep.length) anota(`repite la clave «${rep[0]}»: vale la última`);
          break;
        }
        default: break;
      }
    }
  }
  const ids = [...new Set(hallazgos.map((h) => h.forma))].sort((a, b) => String(a).localeCompare(String(b), 'es', { numeric: true }));
  return { estado: 'medido', base, punta, archivos: c.lista.length, formas: ids, hallazgos };
}

/**
 * Si la lista pide la constancia en CADA cambio de `ruta` (una regla «touches» que la nombra, por ruta o por clase de
 * archivos de la CI), y con qué forma: `{ forma }` o null. Para las pruebas que cuidan que un archivo siga firmando.
 */
function firmaEnCadaCambio(ruta, { repo = path.join(__dirname, '..', '..'), lista = null } = {}) {
  const l = lista || leerLista();
  const ci = archivosDeCi(repo);
  const p = String(ruta).replace(/\\/g, '/').toLowerCase();
  const filas = [...l.forms.map((f) => [f.id, f.rules]), ...(l.also && l.also.publish ? [['publish', l.also.publish.rules || []]] : [])];
  for (const [forma, reglas] of filas) {
    for (const r of reglas) {
      if (r.change !== 'touches') continue;
      const globs = [...(r.paths || []), ...((r.ci_files && Array.isArray(ci[r.ci_files])) ? ci[r.ci_files] : [])];
      if (globs.some((g) => aExpresion(g).test(p))) return { forma };
    }
  }
  return null;
}

module.exports = { detectar, leerLista, aExpresion, archivosDeCi, veredictosQueCambian, cambiaUnaQueApaga, clavesRepetidas, bancoEnRef, pruebasEnRef, firmaEnCadaCambio, RE_VEREDICTO };

if (require.main === module) {
  const args = process.argv.slice(2);
  // el valor va como vino, también si empieza con guiones: una punta que no sirve sale «no medido», no se cambia por HEAD
  const val = (f, d = null) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  const repo = path.resolve(val('--repo', process.cwd()));
  const r = detectar({ repo, base: val('--base'), punta: val('--tip', 'HEAD') });
  if (args.includes('--json')) process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  else if (r.estado !== 'medido') process.stdout.write(`no medido: ${r.motivo}\n`);
  else if (!r.hallazgos.length) process.stdout.write(`ninguna forma (${r.archivos} archivo(s) cambiados)\n`);
  else for (const h of r.hallazgos) process.stdout.write(`forma ${h.forma} · ${h.archivo} · ${h.motivo}\n`);
  process.exit(r.estado === 'medido' ? 0 : NO_MEDIDO);
}
