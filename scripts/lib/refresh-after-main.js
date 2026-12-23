'use strict';
/**
 * refresh-after-main.js — ¿la firma que pide un cambio de control es sólo la de haber traído `main`?
 *
 * Un pedido con un cambio de control firmado por el dueño que trae `main` cambia el blob de lo firmado aunque el cambio
 * propio sea el mismo: la firma se repite. Este módulo dice cuándo esa firma es una refirma (`refresh-after-main`, que
 * se puede delegar) y cuándo es un cambio de control (`control-change`, sólo del dueño). Ante cualquier duda, cambio de
 * control.
 *
 * Es refirma sólo si una constancia del dueño (sin `via`) que agregó este pedido (su hash no está en la base) cubre cada
 * entrada {p, B2} así: todos los commits C del pedido (en `merge-base(punta, base)..punta`) que tienen p con el blob
 * firmado B1 dan el mismo ancestro O1 = blob(merge-base(C, base), p), no uno elegido por orden (el orden sale de la fecha,
 * que pone quien commitea); lo traído O2 = blob(merge-base(punta, base), p); los dos los calcula este módulo desde el
 * historial; `git merge-file` (actual O2, ancestro O1, otro B1) no tiene conflictos y da exactamente B2; y p es un
 * archivo común con el mismo modo en cada C y en la punta. Una entrada que quedó tal cual la firmó el dueño (B1 = B2, con
 * el mismo modo que en C) también cuadra, siempre que al menos otra sea lo que trajo main: todo tal cual ya tiene su
 * firma. Una ruta ausente en algún lado, un archivo nuevo, un conflicto, un commit que no está (clon superficial) o
 * cualquier error de git es cambio de control.
 *
 * El control de la base acepta la refirma sin firma nueva (`run-base-controls.sh run`): la constancia del dueño cubre lo
 * que trajo main con fusión limpia. La línea delegada `refresh-after-main` sigue valiendo para los pedidos que la traen.
 *
 * Lo usan el freno (por el guion), `run-base-controls.sh approve` y la CI; la CI carga la copia de la base. Por eso sólo
 * usa módulos de Node: se puede cargar desde un archivo suelto.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REFIRMA = 'refresh-after-main';
const CONTROL = 'control-change';
// un pedido con más commits que éstos no se recorre: se firma como cambio de control
const MAX_COMMITS = 5000;
const COMUNES = new Set(['100644', '100755']);

const GIT_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|INDEX_FILE|WORK_TREE|COMMON_DIR|PREFIX|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/.test(k)));

class NoSe extends Error {}

// Lo mismo que runGit (clean-git-env.js), escrito acá: en la CI el clasificador de la base se copia solo a una carpeta
// temporal y se carga sin sus vecinos. La entrada va por un archivo, no por un caño: con más de 64 KB, Node a veces no
// termina de pasarla y git espera para siempre. Siempre con tope. Un git cortado, o que no corre, es «no sé».
const GIT_TIMEOUT_MS = 2 * 60 * 1000;
function git(root, args, input) {
  let dir = null;
  let fd = null;
  try {
    if (input !== undefined) {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-input-'));
      const file = path.join(dir, 'stdin');
      fs.writeFileSync(file, input, { mode: 0o600 });
      fd = fs.openSync(file, 'r');
    }
    const r = require('child_process').spawnSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], {
      windowsHide: true, encoding: 'utf8', stdio: [fd === null ? 'ignore' : fd, 'pipe', 'pipe'], env: GIT_ENV,
      maxBuffer: 256 * 1024 * 1024, timeout: GIT_TIMEOUT_MS,
    });
    if (r.error) throw new NoSe(`git ${args[0]}: ${r.error.message}`);
    return r;
  } catch (e) {
    throw e instanceof NoSe ? e : new NoSe(`git ${args[0]}: ${e.message}`);
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ya cerrado */ } }
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* es temporal */ } }
  }
}
function una(root, args) {
  const r = git(root, args);
  if (r.status !== 0) throw new NoSe(`git ${args[0]}: ${(r.stderr || '').trim().split('\n')[0] || `salió ${r.status}`}`);
  return r.stdout.replace(/\n+$/, '');
}
function commitDe(root, rev) {
  const r = git(root, ['rev-parse', '--verify', '-q', `${rev}^{commit}`]);
  if (r.status !== 0) throw new NoSe(`no encuentro el commit ${String(rev).slice(0, 40)}`);
  return r.stdout.trim();
}
function mergeBase(root, a, b) {
  const r = git(root, ['merge-base', a, b]);
  if (r.status !== 0 || !r.stdout.trim()) throw new NoSe(`no hay ancestro común entre ${a.slice(0, 12)} y ${b.slice(0, 12)}`);
  return r.stdout.trim();
}
// { modo, tipo, blob } de la ruta exacta en un commit, o null si no está
function entradaDe(root, rev, p) {
  const r = git(root, ['ls-tree', '-z', rev, '--', p]);
  if (r.status !== 0) throw new NoSe(`no pude leer ${p} en ${rev.slice(0, 12)}`);
  for (const rec of r.stdout.split('\0').filter(Boolean)) {
    const tab = rec.indexOf('\t');
    const [modo, tipo, blob] = rec.slice(0, tab).split(' ');
    if (rec.slice(tab + 1) === p) return { modo, tipo, blob };
  }
  return null;
}
const comun = (e) => !!e && e.tipo === 'blob' && COMUNES.has(e.modo);

// La entrada de una ruta en un commit, leída una sola vez por commit con todas las rutas que se firman juntas (una
// constancia de 15 archivos sobre un pedido de 20 commits, con varias constancias anteriores, eran cientos de lecturas y
// el freno de firmas no terminaba de mirar en su tope). Una ruta que no se firma, o que es la carpeta de otra que se
// firma (`ls-tree` con las dos muestra lo de adentro y no la carpeta), se lee sola, como antes. Las rutas van en tandas,
// para no pasar el largo de la línea de comandos.
const TANDA_DE_RUTAS = 6000;
function rutasJuntas(entries) {
  const todas = [...new Set(entries.map((e) => e.path))];
  return new Set(todas.filter((p) => !todas.some((q) => q.startsWith(`${p}/`))));
}
function entradaEn(ctx, rev, p) {
  if (!ctx.paths.has(p)) return entradaDe(ctx.root, rev, p);
  let delCommit = ctx.arboles.get(rev);
  if (!delCommit) {
    delCommit = new Map();
    let tanda = [];
    let largo = 0;
    const leer = () => {
      const r = git(ctx.root, ['ls-tree', '-z', rev, '--', ...tanda]);
      if (r.status !== 0) throw new NoSe(`no pude leer ${tanda[0]} en ${rev.slice(0, 12)}`);
      for (const rec of r.stdout.split('\0').filter(Boolean)) {
        const tab = rec.indexOf('\t');
        const [modo, tipo, blob] = rec.slice(0, tab).split(' ');
        delCommit.set(rec.slice(tab + 1), { modo, tipo, blob });
      }
      tanda = [];
      largo = 0;
    };
    for (const q of ctx.paths) {
      if (tanda.length && largo + q.length > TANDA_DE_RUTAS) leer();
      tanda.push(q);
      largo += q.length + 1;
    }
    if (tanda.length) leer();
    ctx.arboles.set(rev, delCommit);
  }
  return delCommit.get(p) || null;
}
function mergeBaseEn(ctx, a, b) {
  const k = `${a} ${b}`;
  if (!ctx.bases.has(k)) ctx.bases.set(k, mergeBase(ctx.root, a, b));
  return ctx.bases.get(k);
}
// merge-base(C, base) de un commit del pedido. Un commit con un solo padre, también del pedido, tiene el mismo que su
// padre (C no está en la base): se sube por esa cadena y se pregunta a git una vez, no una por commit. Con ramas
// cruzadas y un pedido que no trajo la base, git puede elegir otro ancestro igual de bueno: si da otro O1, es cambio de
// control (el lado seguro)
function baseDe(ctx, h) {
  const cadena = [];
  let x = h;
  for (;;) {
    if (ctx.bases.has(`${x} ${ctx.baseC}`)) break;
    const padres = ctx.padres.get(x);
    if (!padres || padres.length !== 1 || !ctx.padres.has(padres[0])) break;
    cadena.push(x);
    x = padres[0];
  }
  const b = mergeBaseEn(ctx, x, ctx.baseC);
  for (const y of cadena) ctx.bases.set(`${y} ${ctx.baseC}`, b);
  return b;
}

/** Las constancias que pueden ser la anterior de una refirma: del dueño (sin `via`) y que no están en la base. */
function anteriores(approvals, baseHashes) {
  const enBase = baseHashes instanceof Set ? baseHashes : new Set(baseHashes || []);
  return (approvals || []).filter((a) => a && a.via === undefined && typeof a.hash === 'string' && Array.isArray(a.rules) && !enBase.has(a.hash));
}

// ¿la entrada {p, B2} es lo que firmó la constancia, tal cual o con main traído encima? `{ tal: true }` si quedó tal cual,
// `{ tal: false }` si es lo que da traer main, `{ no: <motivo> }` si no es ninguna de las dos
// ── el inventario de controles, por su estructura (T-1235) ─────────────────────────────────────────────────────────
// Lo que trajo main sobre lo firmado, cuando la mezcla por renglones choca en el inventario. Vale sólo si:
// · las tres versiones (main de hoy O2, el ancestro O1, lo firmado B1) y la punta B2 son JSON con `controls`, una lista de
//   controles de nombre único, cada uno con su lista `rules`;
// · lo firmado cambia sólo reglas enteras: fuera de las `rules`, O1 y B1 son iguales, y en cada control lo firmado suma o
//   saca reglas completas (iguales campo por campo);
// · la punta es O2 con esas mismas reglas sumadas y sacadas (cada sacada tiene que estar en O2), y fuera de las `rules`
//   es igual a O2.
// El orden de las reglas no cuenta (el control las lee como una lista de rutas); todo lo demás se compara entero. Una
// regla con un campo cambiado es una sacada más una sumada: no se mezcla con un cambio de main en esa misma regla
const INVENTARIO = 'scripts/ci/controls-from-base.json';
const canonico = (v) => (Array.isArray(v) ? `[${v.map(canonico).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(',')}}` : JSON.stringify(v));
function inventarioLeido(texto) {
  let j;
  try { j = JSON.parse(texto); } catch (_) { return null; }
  if (!j || typeof j !== 'object' || Array.isArray(j) || !Array.isArray(j.controls)) return null;
  const reglas = new Map();
  for (const c of j.controls) {
    if (!c || typeof c !== 'object' || typeof c.name !== 'string' || !Array.isArray(c.rules) || reglas.has(c.name)) return null;
    const estas = c.rules.map(canonico).sort();
    // una regla repetida en un control: el control lee un conjunto, y sacar una copia no se distingue de sacarla entera
    if (estas.some((x, i) => i > 0 && x === estas[i - 1])) return null;
    reglas.set(c.name, estas);
  }
  const sinReglas = canonico({ ...j, controls: j.controls.map((c) => ({ ...c, rules: [] })) });
  return { reglas, sinReglas };
}
// a − b, como multiconjuntos de textos ordenados
function resta(a, b) {
  const quedan = new Map();
  for (const x of b) quedan.set(x, (quedan.get(x) || 0) + 1);
  return a.filter((x) => { const n = quedan.get(x) || 0; if (n) { quedan.set(x, n - 1); return false; } return true; });
}
// el texto de la punta (B2), o null si git no lo da
function textoDeLaPunta(root, blob) {
  const r = git(root, ['cat-file', 'blob', blob]);
  return r.status === 0 ? r.stdout : null;
}
function reglasSumadasIgual([textoMain, textoAncestro, textoFirmado], textoPunta) {
  const [o2, o1, b1, b2] = [textoMain, textoAncestro, textoFirmado, textoPunta].map(inventarioLeido);
  if (!o2 || !o1 || !b1 || !b2) return false;
  if (o1.sinReglas !== b1.sinReglas || o2.sinReglas !== b2.sinReglas) return false;
  for (const [nombre, deO2] of o2.reglas) {
    const deO1 = o1.reglas.get(nombre);
    const deB1 = b1.reglas.get(nombre);
    const sumadas = deO1 && deB1 ? resta(deB1, deO1) : [];
    const sacadas = deO1 && deB1 ? resta(deO1, deB1) : [];
    if (resta(sacadas, deO2).length) return false;
    const esperadas = [...resta(deO2, sacadas), ...sumadas].sort();
    if (canonico(esperadas) !== canonico(b2.reglas.get(nombre))) return false;
  }
  // un control que lo firmado cambió y que main ya no tiene: no se sabe dónde va
  for (const [nombre, deB1] of b1.reglas) {
    if (!o2.reglas.has(nombre) && canonico(deB1) !== canonico(o1.reglas.get(nombre))) return false;
  }
  return true;
}

// ── la lista de exportados de un módulo, por sus nombres (T-1528) ──────────────────────────────────────────────────
// El renglón `module.exports = { a, b, c };` lleva todos los nombres juntos: lo firmado suma uno, main suma otro, y por
// renglones choca aunque los dos cambios no se toquen. Vale sólo si:
// · las cuatro versiones tienen un solo renglón con esa forma exacta: nombres sueltos separados por «, », sin valores
//   (`a: otro` no es un nombre) y sin repetir;
// · con ese renglón reemplazado por una marca fija, traer main sobre lo firmado es limpio y da, byte por byte, el resto
//   de la punta;
// · los nombres de la punta son los de main, sin los que lo firmado sacó (cada uno tiene que estar en main) y con los
//   que lo firmado sumó.
// El orden de los nombres no cuenta: es un objeto, y quien lo carga los pide por nombre. Los textos se leen byte a byte
// (latin1): dos archivos que difieren en un byte fuera de ese renglón no dan lo mismo.
const EXPORTADOS = /^module\.exports = \{ ([A-Za-z_$][\w$]*(?:, [A-Za-z_$][\w$]*)*) \};$/;
const MARCA_DE_EXPORTADOS = 'module.exports = { /* la lista de exportados */ };';
function exportadosLeidos(texto) {
  const renglones = String(texto).split('\n');
  const cuales = [];
  renglones.forEach((l, i) => { if (EXPORTADOS.test(l)) cuales.push(i); });
  if (cuales.length !== 1 || renglones.includes(MARCA_DE_EXPORTADOS)) return null;
  const nombres = EXPORTADOS.exec(renglones[cuales[0]])[1].split(', ');
  if (new Set(nombres).size !== nombres.length) return null;
  renglones[cuales[0]] = MARCA_DE_EXPORTADOS;
  return { nombres, resto: renglones.join('\n') };
}
function exportadosSumadosIgual(tmp, [textoMain, textoAncestro, textoFirmado], textoPunta) {
  if ([textoMain, textoAncestro, textoFirmado, textoPunta].some((t) => t == null)) return false;
  const [o2, o1, b1, b2] = [textoMain, textoAncestro, textoFirmado, textoPunta].map(exportadosLeidos);
  if (!o2 || !o1 || !b1 || !b2) return false;
  const sumados = b1.nombres.filter((n) => !o1.nombres.includes(n));
  const sacados = o1.nombres.filter((n) => !b1.nombres.includes(n));
  if (sacados.some((n) => !o2.nombres.includes(n))) return false;
  const esperados = [...new Set([...o2.nombres.filter((n) => !sacados.includes(n)), ...sumados])].sort();
  if (canonico(esperados) !== canonico([...b2.nombres].sort())) return false;
  const archivo = (nombre, t) => { const f = path.join(tmp, nombre); fs.writeFileSync(f, t, 'latin1'); return f; };
  const m = spawnSync('git', ['merge-file', '-p', '-q', archivo('resto-actual', o2.resto), archivo('resto-ancestro', o1.resto), archivo('resto-otro', b1.resto)], { windowsHide: true, encoding: 'buffer', env: GIT_ENV, maxBuffer: 256 * 1024 * 1024 });
  return !m.error && m.status === 0 && m.stdout.toString('latin1') === b2.resto;
}
// el contenido de un blob byte a byte, o null si git no lo da
function bytesDe(root, blob) {
  const r = spawnSync('git', ['-C', root, 'cat-file', 'blob', blob], { windowsHide: true, encoding: 'buffer', env: GIT_ENV, maxBuffer: 256 * 1024 * 1024 });
  return !r.error && r.status === 0 ? r.stdout.toString('latin1') : null;
}

function porQueNo(ctx, anterior, e) {
  const { root, mb, tipC, commits, tmp } = ctx;
  const no = (motivo) => ({ no: motivo });
  const regla = anterior.rules.find((r) => r && r.path === e.path);
  if (!regla || typeof regla.blob !== 'string') return no(`${e.path} no está en la constancia anterior`);
  const punta = entradaEn(ctx, tipC, e.path);
  if (!punta) return no(`${e.path} no está en la punta del pedido`);
  if (!comun(punta)) return no(`${e.path} no es un archivo común en la punta`);
  if (punta.blob !== e.blob) return no(`${e.path} en la punta no es el blob que se firma`);
  // todos los commits del pedido con ese blob, no uno elegido por orden: el orden sale de la fecha, que pone quien
  // commitea, y un commit con fecha vieja hijo de un main más nuevo cambiaría contra qué main se compara
  const conFirma = commits.filter((h) => { const x = entradaEn(ctx, h, e.path); return x && x.blob === regla.blob; });
  if (!conFirma.length) return no(`ningún commit del pedido tiene ${e.path} como lo firmó el dueño`);
  // un cambio de modo deja el mismo blob y no es lo que se firmó
  if (conFirma.some((h) => { const x = entradaEn(ctx, h, e.path); return !comun(x) || x.modo !== punta.modo; })) return no(`${e.path} cambió de modo o de tipo desde lo firmado`);
  if (regla.blob === e.blob) return { tal: true };
  // el ancestro O1 es el mismo desde cada uno: si dos salen de versiones distintas de main, no se sabe contra cuál se firmó
  const desde = conFirma.map((h) => entradaEn(ctx, baseDe(ctx, h), e.path));
  const o2 = entradaEn(ctx, mb, e.path);
  if (!desde.every(comun) || !comun(o2)) return no(`${e.path} no está como archivo común en main (nuevo, borrado o renombrado)`);
  if (new Set(desde.map((x) => x.blob)).size > 1) return no(`los commits del pedido con ${e.path} como lo firmó el dueño salen de versiones distintas de main`);
  const o1 = desde[0];
  if (o1.blob === o2.blob) return no(`main no cambió ${e.path}: no hay nada que traer`);
  const archivo = (nombre, blob) => {
    const f = path.join(tmp, nombre);
    const r = git(root, ['cat-file', 'blob', blob]);
    if (r.status !== 0) throw new NoSe(`no pude leer el blob ${blob.slice(0, 12)}`);
    fs.writeFileSync(f, r.stdout);
    return f;
  };
  const actual = archivo('actual', o2.blob);
  const ancestro = archivo('ancestro', o1.blob);
  const otro = archivo('otro', regla.blob);
  const m = spawnSync('git', ['merge-file', '-p', '-q', actual, ancestro, otro], { windowsHide: true, encoding: 'buffer', env: GIT_ENV, maxBuffer: 256 * 1024 * 1024 });
  // T-1235: el inventario de controles lleva un control por renglón, y dos pedidos que suman cada uno una regla al mismo
  // control cambian el mismo renglón: por renglones choca aunque los dos cambios no se toquen. Ahí se compara la
  // estructura (reglasSumadasIgual): lo firmado sólo suma o saca reglas enteras, y la punta es main con eso mismo
  if ((m.error || m.status !== 0) && e.path === INVENTARIO && reglasSumadasIgual([actual, ancestro, otro].map((x) => fs.readFileSync(x, 'utf8')), textoDeLaPunta(root, e.blob))) return { tal: false };
  // T-1528: lo mismo con la lista de exportados de un módulo, que va entera en un renglón (exportadosSumadosIgual)
  if ((m.error || m.status !== 0) && exportadosSumadosIgual(tmp, [o2.blob, o1.blob, regla.blob].map((b) => bytesDe(root, b)), bytesDe(root, e.blob))) return { tal: false };
  if (m.error || m.status !== 0) return no(`traer main sobre ${e.path} no es limpio (conflicto o archivo que git no fusiona)`);
  const h = git(root, ['hash-object', '--stdin'], m.stdout);
  if (h.status !== 0) throw new NoSe('no pude calcular el blob de la fusión');
  if (h.stdout.trim() !== e.blob) return no(`${e.path} no es lo que da traer main sobre lo firmado`);
  return { tal: false };
}

/**
 * `{ clase: 'refresh-after-main', refirma_de, motivo }` o `{ clase: 'control-change', motivo }`.
 * `entries`: [{path, blob}] a firmar; `approvals`: las constancias del árbol del pedido; `baseHashes`: los hashes de las
 * constancias de la base (en cualquiera de sus rutas); `base`: la rama base; `tip`: la punta (HEAD).
 */
function classify({ root, base, tip = 'HEAD', entries, approvals, baseHashes } = {}) {
  const control = (motivo) => ({ clase: CONTROL, motivo });
  if (!base) return control('sin --base no se puede comprobar que sea sólo traer main');
  if (!Array.isArray(entries) || !entries.length || !entries.every((e) => e && typeof e.path === 'string' && typeof e.blob === 'string')) return control('no hay entradas que firmar');
  const candidatas = anteriores(approvals, baseHashes);
  if (!candidatas.length) {
    const delDueno = (approvals || []).some((a) => a && a.via === undefined);
    return control(delDueno ? 'la constancia anterior del dueño ya está en la base: no es de este pedido' : 'no hay una constancia anterior del dueño en este pedido');
  }
  let tmp = null;
  try {
    if (!root || !fs.existsSync(root)) throw new NoSe('la carpeta del pedido no existe');
    const baseC = commitDe(root, base);
    const tipC = commitDe(root, tip);
    const mb = mergeBase(root, tipC, baseC);
    const lista = una(root, ['rev-list', '--parents', `${mb}..${tipC}`]).split('\n').filter(Boolean).map((l) => l.split(' '));
    if (lista.length > MAX_COMMITS) return control(`el pedido tiene más de ${MAX_COMMITS} commits`);
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-after-main-'));
    const ctx = { root, mb, baseC, tipC, commits: lista.map(([h]) => h), padres: new Map(lista.map(([h, ...ps]) => [h, ps])), tmp, paths: rutasJuntas(entries), arboles: new Map(), bases: new Map() };
    let motivo = null;
    for (const anterior of candidatas) {
      // la primera entrada que no es lo firmado descarta esta constancia: las demás no se miran
      const cada = [];
      for (const e of entries) { const x = porQueNo(ctx, anterior, e); cada.push(x); if (x.no) break; }
      const no = cada.find((x) => x.no);
      // todo tal cual no es traer main: esas entradas ya las firmó el dueño con ese mismo hash
      if (!no && cada.some((x) => !x.tal)) return { clase: REFIRMA, refirma_de: anterior.hash, motivo: 'es lo que da traer main sobre lo que el dueño firmó' };
      motivo = motivo || (no ? no.no : `${entries.map((e) => e.path).join(', ')} ya está firmado tal cual`);
    }
    return control(motivo);
  } catch (e) {
    return control(e instanceof NoSe ? e.message : `error al clasificar (${String((e && e.message) || e).split('\n')[0]})`);
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { REFIRMA, CONTROL, classify, anteriores };
