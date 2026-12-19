#!/usr/bin/env node
'use strict';
// guard-libs-check.js — la copia propia del freno de producción contra las bibliotecas compartidas (2026-10-14).
//
// POR QUÉ EXISTE. El freno instalado en /opt/tycon carga bibliotecas que el resto del arnés también usa (la raíz de repos,
// la configuración, dónde vive cada cosa en la máquina…). Hasta el 2026-10-14 el instalador copiaba las compartidas y el
// aviso de arranque las comparaba contra lo publicado: como cambian casi todos los días por motivos que no son del freno,
// el aviso pedía reinstalar —con la contraseña del Mac— casi en cada versión. Decisión del dueño: el freno lleva su PROPIA
// copia (scripts/production/guard-libs/), que se instala y se compara, y que se actualiza a conciencia.
//
// QUÉ HACE. Para quien mantiene el arnés, no para los devs: por cada copia, mira si la compartida cambió en algo que el freno
// USA. Parte cada archivo en sus piezas de primer nivel (funciones, constantes, el bloque que exporta), toma como usadas
// las que nombran el freno, la puerta, el índice o las otras copias (y lo que esas piezas nombran adentro del archivo), y
// compara pieza por pieza sin los comentarios. Una diferencia en lo que el freno no usa se dice y no frena; una en lo que
// usa frena hasta que alguien decide, y dice qué difiere; también algo que el freno nombra y sólo exporta la compartida,
// porque la copia no lo tiene. La decisión queda en sources.json (`reviewed`: el blob de la
// compartida cuando se decidió), así que no vuelve a frenar hasta que la compartida cambie otra vez.
// Es una lectura de texto, no un intérprete: ante la duda, una pieza se toma por usada (avisa de más, nunca de menos).
//
// EL LECTOR DE COMANDOS ES UNA SOLA COPIA. `lib/shell-parse.js` es lo que el freno usa para leer cada comando, y una copia
// que se aleja de la compartida deja al freno instalado leyendo distinto de lo que se prueba en el repo. Para esa pieza
// el control es estricto: la copia es byte a byte el blob de `reviewed`, y cualquier cambio de la compartida (también de
// un comentario) da rojo hasta refrescarla. La única espera es un `keep` con motivo que vence: como mucho 7 días desde
// el primero (`since`), para juntar los cambios de una semana en una sola reinstalación. `keep` no mueve `reviewed`,
// un segundo `keep` conserva el `since` del primero, y `refresh` lo borra. El día de hoy sale del reloj de la máquina;
// una prueba lo pasa por argumento (`examine(doc, { today })`), nunca por una variable de ambiente.
//
// Uso:
//   node scripts/production/guard-libs-check.js [--repo <dir>] [--all] [--json]   mira (0 bien · 1 hay que decidir · 2 no pude)
//   node scripts/production/guard-libs-check.js --watched [--repo <dir>]   lo que, tocado en un commit, pide mirar la copia
//   node scripts/production/guard-libs-check.js refresh <copia> [--repo <dir>]   la copia pasa a ser la compartida (el freno cambia)
//   node scripts/production/guard-libs-check.js keep <copia> --reason <motivo> --pieces <a,b> [--repo <dir>]
//       queda la copia; se anota que se miró, por qué y qué piezas de la compartida no se traen (los dos son obligatorios:
//       una decisión de no traer algo sin su motivo ni su lista no deja rastro de qué quedó afuera)
//   node scripts/production/guard-libs-check.js keep lib/shell-parse.js --reason "<motivo>" [--until AAAA-MM-DD]
//       el lector es una sola copia: no se deja afuera ninguna pieza, sólo espera, como mucho 7 días
// <copia> es la ruta dentro de guard-libs/ (lib/repos-root.js) o la de la compartida (scripts/lib/repos-root.js).
// Lo corren el pre-commit (cuando el commit toca la copia, sus fuentes o lo que el freno ejecuta) y
// scripts/tests/install-guard.test.sh (T34).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARGS = process.argv.slice(2);
// el valor de una opción: la palabra siguiente. Una opción escrita sin su valor (al final, o seguida de otra opción:
// `--reason --repo x`) es un error a la vista, no un valor ni el de por defecto
// (la forma con igual, `--until=AAAA-MM-DD`, vale lo mismo; un valor vacío, `--until ""`, también es un error)
const valueOf = (flag) => {
  const conIgual = ARGS.find((a) => a.startsWith(`${flag}=`));
  const i = ARGS.indexOf(flag);
  if (i < 0 && conIgual === undefined) return null;
  const v = conIgual !== undefined ? conIgual.slice(flag.length + 1) : ARGS[i + 1];
  if (v === undefined || v.startsWith('--') || !v.trim()) {
    process.stderr.write(`guard-libs-check: ${flag} va sin su valor\n`);
    process.exit(2);
  }
  return v;
};
// lo que no es una opción (ni el valor de --repo): el subcomando y la copia
const CON_VALOR = ['--repo', '--reason', '--until', '--pieces'];
const POSITIONAL = ARGS.filter((a, i) => !a.startsWith('--') && !CON_VALOR.includes(ARGS[i - 1]));
let ROOT = path.resolve(valueOf('--repo') || path.join(__dirname, '..', '..'));
let COPY_DIR = path.join(ROOT, 'scripts', 'production', 'guard-libs');
let SOURCES = path.join(COPY_DIR, 'sources.json');
/** La raíz del repo que se mira (la de `--repo`, o la de este archivo): quien usa el módulo desde afuera la cambia acá. */
function useRoot(root) {
  ROOT = path.resolve(root);
  COPY_DIR = path.join(ROOT, 'scripts', 'production', 'guard-libs');
  SOURCES = path.join(COPY_DIR, 'sources.json');
}
// las piezas que son una sola copia: byte a byte, y con una espera que vence
const STRICT = new Set(['lib/shell-parse.js']);
const KEEP_MAX_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const isDay = (t) => typeof t === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(`${t}T00:00:00Z`)) && new Date(`${t}T00:00:00Z`).toISOString().slice(0, 10) === t;
const dayOf = (d) => new Date(d).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const plusDays = (day, n) => dayOf(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS);

/**
 * ¿Vale la espera de una pieza estricta el día `today`? `{ ok, why, left }`: `why` dice por qué no, `left` los días
 * que le quedan. Vale con un motivo, un `since` que ya pasó, un `until` a 7 días o menos del `since` y que no pasó.
 */
function keepStatus(keep, today) {
  if (!keep || typeof keep !== 'object') return { ok: false, why: 'sin permiso de espera' };
  if (typeof keep.reason !== 'string' || !keep.reason.trim()) return { ok: false, why: 'el permiso de espera no dice el motivo' };
  if (!isDay(keep.since)) return { ok: false, why: 'el permiso de espera no dice desde cuándo (since)' };
  if (!isDay(keep.until)) return { ok: false, why: 'el permiso de espera no vence (falta until)' };
  if (daysBetween(keep.since, keep.until) > KEEP_MAX_DAYS || daysBetween(keep.since, keep.until) < 0) return { ok: false, why: `el permiso de espera pasa de ${KEEP_MAX_DAYS} días (del ${keep.since} al ${keep.until})` };
  if (daysBetween(keep.since, today) < 0) return { ok: false, why: `el permiso de espera empieza en el futuro (${keep.since})` };
  const left = daysBetween(today, keep.until);
  if (left < 0) return { ok: false, why: `el permiso de espera venció el ${keep.until}`, expired: true };
  return { ok: true, left };
}
const SELF = 'node scripts/production/guard-libs-check.js';
// lo que corre del freno además de la copia: ahí se busca qué usa de cada biblioteca
const GUARD_FILES = ['scripts/hooks/prod-access-guard.js', 'scripts/production/production-index.js', 'scripts/production/tycon-prod-sql'];

const blobOf = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
const die = (msg, code) => { console.error(`guard-libs-check: ${msg}`); process.exit(code); };

function readSources() {
  let doc;
  try { doc = JSON.parse(fs.readFileSync(SOURCES, 'utf8')); } catch (e) { die(`no pude leer ${path.relative(ROOT, SOURCES)} (${e.message})`, 2); }
  if (!doc || !Array.isArray(doc.files)) die(`${path.relative(ROOT, SOURCES)} no trae «files»`, 2);
  for (const f of doc.files) {
    const keptOk = f && (f.kept === undefined || (f.kept && typeof f.kept.reason === 'string' && f.kept.reason.trim() && Array.isArray(f.kept.pieces) && f.kept.pieces.length));
    if (!f || typeof f.copy !== 'string' || typeof f.source !== 'string' || typeof f.reviewed !== 'string' || !keptOk) die(`${path.relative(ROOT, SOURCES)}: entrada inválida ${JSON.stringify(f)}`, 2);
  }
  return doc;
}

// una entrada por línea, como está escrito a mano: un cambio de decisión es una línea en el diff
function writeSources(doc) {
  // (cada valor se escribe por separado: un motivo con comillas, llaves, `$&` o `$$` adentro queda tal cual). La espera
  // del lector (`keep`) y lo que se decidió no traer de otra pieza (`kept`, con su motivo y sus piezas) van en la misma línea
  const pares = (o, claves) => claves.map((k) => `${JSON.stringify(k)}: ${JSON.stringify(o[k])}`).join(', ');
  const lines = doc.files.map((f) => `    { ${pares(f, ['copy', 'source', 'reviewed'])}${f.keep ? `, "keep": { ${pares(f.keep, ['reason', 'since', 'until'])} }` : ''}${f.kept ? `, "kept": ${JSON.stringify(f.kept)}` : ''} }`);
  fs.writeFileSync(SOURCES, `{\n  "__doc": ${JSON.stringify(doc.__doc || '')},\n  "files": [\n${lines.join(',\n')}\n  ]\n}\n`);
}

// ── las piezas de primer nivel ────────────────────────────────────────────────────────────────────────────────────────
// Empieza una pieza cada línea en la columna 0 que no cierra nada ni sigue una expresión ni es un comentario.
const STARTS = /^(?![\s})\]/*.,?:+\-`|&]|$)/;
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*)/;
function normalize(lines) {
  return lines.filter((l) => !COMMENT_LINE.test(l)).map((l) => l.replace(/\s+$/, '')).filter(Boolean).join('\n');
}
function pieces(text) {
  const out = [];
  let cur = null;
  for (const line of text.split('\n')) {
    if (STARTS.test(line) && !COMMENT_LINE.test(line)) { cur = { first: line, lines: [line] }; out.push(cur); } else if (cur) cur.lines.push(line);
  }
  const seen = new Map();
  return out.map((p) => {
    const l = p.first;
    let m; let kind = 'stmt'; let names = []; let key;
    if ((m = /^(?:async\s+)?function\s*\*?\s*([\w$]+)/.exec(l)) || (m = /^class\s+([\w$]+)/.exec(l))) { kind = 'decl'; names = [m[1]]; }
    else if ((m = /^(?:const|let|var)\s+([\w$]+)\s*=/.exec(l))) { kind = 'decl'; names = [m[1]]; }
    else if ((m = /^(?:const|let|var)\s*\{([^}]*)\}\s*=/.exec(l))) { kind = 'decl'; names = m[1].split(',').map((x) => x.split(':').pop().trim()).filter(Boolean); }
    else if (/^module\.exports\s*=/.test(l)) kind = 'exports';
    else if ((m = /^(?:module\.)?exports\.([\w$]+)\s*=/.exec(l))) { kind = 'decl'; names = [m[1]]; }
    else if (/^if\s*\(\s*require\.main\s*===\s*module\b/.test(l)) kind = 'main';
    if (kind === 'decl') key = names.join(', ');
    else if (kind === 'exports') key = 'module.exports';
    else if (kind === 'main') key = 'el bloque de línea de comandos';
    else key = `«${l.trim().slice(0, 60)}»`;
    const n = (seen.get(key) || 0) + 1; seen.set(key, n);
    if (n > 1) key = `${key} (#${n})`;
    return { key, kind, names, code: normalize(p.lines) };
  });
}
const esc = (name) => name.replace(/[$]/g, '\\$');
// adentro del mismo archivo una pieza nombra a otra por su nombre suelto
const mentions = (text, name) => new RegExp(`(?<![\\w$])${esc(name)}(?![\\w$])`).test(text);
// desde otro archivo sólo se llega por lo que exporta: `lib.nombre`, `lib['nombre']` o `const { nombre } = require(…)`.
// Por el nombre suelto, `cli` aparecía en «mssql-cli» del freno y se tomaba por usado (medido con la copia de /opt).
function usedFromOutside(outside, name) {
  if (new RegExp(`\\.\\s*${esc(name)}(?![\\w$])`).test(outside)) return true;
  if (new RegExp(`\\[\\s*['"]${esc(name)}['"]\\s*\\]`).test(outside)) return true;
  for (const m of outside.matchAll(/\{([^{}]*)\}\s*=\s*require\s*\(/g)) if (m[1].split(',').some((x) => x.split(':')[0].trim() === name)) return true;
  return false;
}
// Parte por las comas de primer nivel: la de adentro de una llamada, un arreglo, un objeto o un texto es del valor
// (`a: wrap(f, 1)` es un solo valor, y un cambio en sus argumentos cambia lo que se exporta)
function topLevelParts(text) {
  const parts = []; let depth = 0; let quote = null; let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { cur += ch; if (ch === '\\') { cur += text[++i] || ''; } else if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}
const exportedNames = (code) => {
  const body = /\{([\s\S]*)\}/.exec(code);
  const map = new Map();
  if (!body) return map;
  // un comentario al final de un renglón se comería el nombre que lo sigue
  for (const part of topLevelParts(body[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''))) {
    const m = /^\s*([\w$]+)\s*(?::\s*([\s\S]+?))?\s*$/.exec(part);
    if (m) map.set(m[1], (m[2] || m[1]).trim());
  }
  return map;
};

/** Qué piezas de la copia usa el freno: lo que nombran los de afuera, y lo que esas piezas nombran adentro. */
function usedKeys(copyPieces, outside) {
  const used = new Set();
  for (const p of copyPieces) {
    if (p.kind === 'stmt') used.add(p.key);                                       // corre al cargar
    else if (p.kind === 'decl' && p.names.some((n) => usedFromOutside(outside, n))) used.add(p.key);
  }
  for (let grew = true; grew;) {
    grew = false;
    const usedCode = copyPieces.filter((p) => used.has(p.key)).map((p) => p.code).join('\n');
    for (const p of copyPieces) {
      if (!used.has(p.key) && p.kind === 'decl' && p.names.some((n) => mentions(usedCode, n))) { used.add(p.key); grew = true; }
    }
  }
  return used;
}

/** La diferencia entre la copia y la compartida, partida en lo que el freno usa y lo que no. */
function compare(copyText, sourceText, outside) {
  const c = pieces(copyText); const s = pieces(sourceText);
  const used = usedKeys(c, outside);
  const byKeyS = new Map(s.map((p) => [p.key, p]));
  const byKeyC = new Map(c.map((p) => [p.key, p]));
  const inUse = []; const notInUse = [];
  // lo que exporta cada una, juntando todos sus bloques que exportan, aunque una de las dos no tenga ninguno
  const exportsOf = (list) => {
    const map = new Map();
    for (const p of list) if (p.kind === 'exports') for (const [k, v] of exportedNames(p.code)) map.set(k, v);
    return map;
  };
  const ec = exportsOf(c); const es = exportsOf(s);
  // un bloque que exporta sin llaves (`module.exports = algo;`) no dice nombres: si difiere, se toma por usado
  for (const p of c) if (p.kind === 'exports' && !exportedNames(p.code).size && byKeyS.get(p.key)?.code !== p.code) inUse.push(`${p.key} (${byKeyS.has(p.key) ? 'cambió' : 'ya no está en la compartida'})`);
  for (const q of s) if (q.kind === 'exports' && !exportedNames(q.code).size && !byKeyC.has(q.key)) inUse.push(`${q.key} (sólo en la compartida)`);
  for (const [name, value] of ec) {
    if (es.get(name) === value) continue;
    (usedFromOutside(outside, name) ? inUse : notInUse).push(`${name} (${es.has(name) ? 'se exporta distinto' : 'la compartida ya no lo exporta'})`);
  }
  // Lo que sólo exporta la compartida y el freno nombra es lo más grave: instalado, el freno lo llamaría en la copia, no
  // existe, y lo que dependía de eso se apaga sin decir nada.
  const missing = new Set();
  for (const name of es.keys()) {
    if (ec.has(name)) continue;
    if (usedFromOutside(outside, name)) { missing.add(name); inUse.push(`${name} (sólo lo exporta la compartida, y el freno lo usa: la copia no lo tiene)`); }
    else notInUse.push(`${name} (sólo lo exporta la compartida)`);
  }
  for (const p of c) {
    if (p.kind === 'exports') continue;
    const q = byKeyS.get(p.key);
    const where = used.has(p.key) ? inUse : notInUse;
    if (!q) where.push(`${p.key} (ya no está en la compartida)`);
    else if (q.code !== p.code) where.push(`${p.key} (cambió)`);
  }
  for (const q of s) {
    if (byKeyC.has(q.key) || q.kind === 'exports') continue;
    // `exports.nombre = …` es una pieza suelta: si el freno la nombra, la copia no la tiene (lo de module.exports ya se dijo)
    const usedHere = q.kind === 'decl' && q.names.some((n) => !missing.has(n) && /^(?:module\.)?exports\./.test(q.code) && usedFromOutside(outside, n));
    (usedHere ? inUse : notInUse).push(usedHere ? `${q.key} (sólo en la compartida, y el freno lo usa: la copia no lo tiene)` : `${q.key} (sólo en la compartida)`);
  }
  return { inUse, notInUse };
}

function examine(doc, { today = dayOf(Date.now()) } = {}) {
  const results = [];
  const problems = [];
  const listed = new Set(doc.files.map((f) => f.copy));
  // cada archivo de la carpeta está declarado, y cada declarado existe
  const walk = (dir, rel = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), `${rel}${e.name}/`) : [`${rel}${e.name}`]));
  for (const f of walk(COPY_DIR)) if (f !== 'sources.json' && !listed.has(f)) problems.push(`guard-libs/${f} no está declarado en sources.json: la copia propia tiene que decir de qué biblioteca sale cada archivo`);
  const copies = new Map();
  for (const f of doc.files) {
    try { copies.set(f.copy, fs.readFileSync(path.join(COPY_DIR, f.copy))); } catch { problems.push(`falta la copia guard-libs/${f.copy}`); }
  }
  const guardText = GUARD_FILES.map((g) => { try { return fs.readFileSync(path.join(ROOT, g), 'utf8'); } catch { problems.push(`no pude leer ${g}: sin él no sé qué usa el freno`); return ''; } }).join('\n');
  for (const f of doc.files) {
    const copy = copies.get(f.copy);
    if (!copy) continue;
    let source;
    try { source = fs.readFileSync(path.join(ROOT, f.source)); } catch { problems.push(`no existe la biblioteca compartida ${f.source} (de la que sale guard-libs/${f.copy})`); continue; }
    const r = { copy: f.copy, source: f.source, sourceBlob: blobOf(source), copyBlob: blobOf(copy), reviewed: f.reviewed };
    if (STRICT.has(f.copy)) {
      // una sola copia: la copia es el blob de `reviewed`, y la compartida también, salvo una espera vigente
      r.strict = true;
      if (r.copyBlob !== f.reviewed) r.state = 'copy-drift';
      // (una espera que quedó anotada sin nada que esperar frena: si no, el próximo cambio nacería con el plazo ya
      // corrido, o con una espera pedida antes de tiempo)
      else if (r.sourceBlob === f.reviewed) { r.state = f.keep ? 'leftover-keep' : 'same'; r.keepRecord = f.keep || null; }
      else { r.keep = keepStatus(f.keep, today); r.keepRecord = f.keep || null; r.state = r.keep.ok ? 'waiting' : 'stale'; }
      results.push(r);
      continue;
    }
    if (r.copyBlob === r.sourceBlob) { r.state = 'same'; results.push(r); continue; }
    const outside = guardText + '\n' + [...copies].filter(([k]) => k !== f.copy).map(([, v]) => v.toString('utf8')).join('\n');
    Object.assign(r, compare(copy.toString('utf8'), source.toString('utf8'), outside));
    // sólo comentarios distintos (la copia de tycon-config.js no lleva dos direcciones de ejemplo que el freno de publicar
    // toma por correos): para el freno es la misma
    if (!r.inUse.length && !r.notInUse.length) r.state = 'comments';
    else r.state = r.sourceBlob === f.reviewed ? 'decided' : (r.inUse.length ? 'decide' : 'unused');
    // dejar la copia sin decir por qué ni qué se dejó afuera no deja rastro: cuenta como sin decidir
    if (r.state === 'decided' && !f.kept) problems.push(`guard-libs/${f.copy}: se decidió dejar la copia sin anotar el motivo ni las piezas que no se traen → ${SELF} keep ${f.copy} --reason "<motivo>" --pieces <pieza,…>`);
    results.push(r);
  }
  return { results, problems };
}

function list(items, max = 8) { return items.slice(0, max).join(', ') + (items.length > max ? ` (+${items.length - max})` : ''); }

const RED = new Set(['decide', 'copy-drift', 'stale', 'leftover-keep']);

function check() {
  const doc = readSources();
  const { results, problems } = examine(doc);
  const all = ARGS.includes('--all');
  if (ARGS.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ results, problems }, null, 2)}\n`);
  } else {
    console.log('la copia propia del freno (scripts/production/guard-libs/) contra las bibliotecas compartidas:');
    for (const r of results) {
      if (r.state === 'same') { if (all) console.log(`  ✔ ${r.copy}: igual a ${r.source}`); continue; }
      if (r.state === 'leftover-keep') {
        console.log(`  ⚠ ${r.copy}: quedó anotada una espera (hasta el ${r.keepRecord.until}) y ${r.source} ya es igual a la copia: sacala → ${SELF} refresh ${r.copy}`);
        continue;
      }
      if (r.state === 'copy-drift') {
        console.log(`  ⛔ ${r.copy}: no es byte a byte la versión revisada de ${r.source} (blob ${r.reviewed.slice(0, 7)}): esta pieza es una sola copia y no se edita a mano`);
        console.log(`      dejala igual a la compartida → ${SELF} refresh ${r.copy}`);
        continue;
      }
      if (r.state === 'waiting') {
        console.log(`  ✔ ${r.copy}: ${r.source} cambió y la copia espera con permiso hasta el ${r.keepRecord.until} (${r.keep.left === 0 ? 'vence hoy' : `quedan ${r.keep.left} día(s)`}): ${r.keepRecord.reason}`);
        continue;
      }
      if (r.state === 'stale') {
        console.log(`  ⚠ ${r.copy}: ${r.source} cambió y la copia todavía no lo trae (${r.keep.why}). Esta pieza es una sola copia: cualquier cambio cuenta.`);
        console.log(`      refrescá la copia (el freno cambia y quien lo tiene reinstala una vez) → ${SELF} refresh ${r.copy}`);
        if (!r.keep.expired) console.log(`      o esperá hasta ${KEEP_MAX_DAYS} días, con su motivo                              → ${SELF} keep ${r.copy} --reason "<motivo>"`);
        continue;
      }
      if (r.state === 'comments') { if (all) console.log(`  ✔ ${r.copy}: igual a ${r.source} salvo comentarios`); continue; }
      if (r.state === 'decided') {
        console.log(`  ✔ ${r.copy}: difiere de ${r.source}, y ya se decidió dejar la copia`);
        if (all && (r.inUse.length || r.notInUse.length)) console.log(`      en lo que el freno usa: ${list(r.inUse) || 'nada'} · en lo que no: ${list(r.notInUse) || 'nada'}`);
        continue;
      }
      if (r.state === 'unused') { console.log(`  · ${r.copy}: ${r.source} difiere sólo en lo que el freno no usa — ${list(r.notInUse)}. No hace falta decidir.`); continue; }
      console.log(`  ⚠ ${r.copy}: ${r.source} cambió en lo que el freno usa — ${list(r.inUse)}`);
      if (r.notInUse.length) console.log(`      además, en lo que el freno no usa: ${list(r.notInUse)}`);
      console.log(`      decidí: refrescar la copia (el freno cambia y quien lo tiene reinstala una vez) → ${SELF} refresh ${r.copy}`);
      console.log(`              o dejarla como está, con el motivo y lo que no se trae               → ${SELF} keep ${r.copy} --reason "<motivo>" --pieces <pieza,…>`);
    }
    if (!results.some((r) => r.state !== 'same' && r.state !== 'comments') && !all) console.log('  ✔ todas iguales a las compartidas en lo que el freno ejecuta');
    for (const p of problems) console.log(`  ⛔ ${p}`);
  }
  process.exit(problems.length || results.some((r) => RED.has(r.state)) ? 1 : 0);
}

function decide(action, { which = POSITIONAL[1], reason = valueOf('--reason'), until = valueOf('--until'), today = dayOf(Date.now()) } = {}) {
  if (!which) die(`falta qué copia: ${SELF} ${action} <copia>`, 2);
  const doc = readSources();
  const f = doc.files.find((x) => x.copy === which || x.source === which || `scripts/production/guard-libs/${x.copy}` === which);
  if (!f) die(`${which} no es una copia declarada en sources.json (${doc.files.map((x) => x.copy).join(', ')})`, 2);
  let source;
  try { source = fs.readFileSync(path.join(ROOT, f.source)); } catch (e) { die(`no pude leer ${f.source} (${e.message})`, 2); }
  if (action === 'keep' && STRICT.has(f.copy)) {
    // una sola copia: la espera lleva motivo y vence; no mueve `reviewed`, y el plazo corre desde la primera
    if (typeof reason !== 'string' || !reason.trim()) die(`${f.copy} es una sola copia: la espera lleva su motivo → ${SELF} keep ${f.copy} --reason "<motivo>" [--until AAAA-MM-DD]`, 2);
    // la espera es por un cambio que ya está: pedida antes, el cambio siguiente saldría verde sin que nadie lo mire
    if (blobOf(source) === f.reviewed) die(`${f.source} no cambió desde la última vez que se igualó la copia: no hay nada que esperar`, 2);
    const since = f.keep && isDay(f.keep.since) && daysBetween(f.keep.since, today) >= 0 ? f.keep.since : today;
    const hasta = until || plusDays(since, KEEP_MAX_DAYS);
    const keep = { reason: reason.trim(), since, until: hasta };
    const st = keepStatus(keep, today);
    if (!st.ok) die(`no puedo anotar esa espera para ${f.copy}: ${st.why}. El plazo corre desde el ${since} y no pasa de ${KEEP_MAX_DAYS} días; al vencer se refresca → ${SELF} refresh ${f.copy}`, 2);
    f.keep = keep;
    writeSources(doc);
    console.log(`guard-libs/${f.copy} espera hasta el ${hasta} (${st.left === 0 ? 'vence hoy' : `quedan ${st.left} día(s)`}; el plazo corre desde el ${since}). Al vencer hay que refrescarla.`);
    return;
  }
  let kept = null;
  if (action === 'keep') {
    const motivo = String(reason || '').trim();
    const list = String(valueOf('--pieces') || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (!motivo) die(`falta el motivo: ${SELF} keep ${f.copy} --reason "<por qué la copia no trae el cambio>" --pieces <pieza,…>`, 2);
    if (!list.length) die(`faltan las piezas que no se traen: ${SELF} keep ${f.copy} --reason "…" --pieces <pieza,…> (los nombres que da «check»)`, 2);
    let copyText = '';
    try { copyText = fs.readFileSync(path.join(COPY_DIR, f.copy), 'utf8'); } catch { /* sin copia, examine ya lo dice */ }
    const diff = compare(copyText, source.toString('utf8'), '');
    const names = new Set([...diff.inUse, ...diff.notInUse].map((x) => x.replace(/ \([^()]*\)$/, '')));
    const unknown = list.filter((x) => !names.has(x));
    if (unknown.length) die(`${unknown.join(', ')} no es una pieza que difiera entre guard-libs/${f.copy} y ${f.source}; las que difieren: ${[...names].join(', ') || 'ninguna'}`, 2);
    kept = { reason: motivo, pieces: list };
  }
  f.reviewed = blobOf(source);
  delete f.keep;
  if (action === 'refresh') delete f.kept; else f.kept = kept;
  if (action === 'refresh') {
    fs.writeFileSync(path.join(COPY_DIR, f.copy), source);
    writeSources(doc);
    console.log(`guard-libs/${f.copy} es ahora igual a ${f.source}. El freno cambió: cuando esto llegue a main, el aviso de arranque le va a pedir reinstalar una vez a cada máquina con el freno.`);
  } else {
    writeSources(doc);
    console.log(`queda guard-libs/${f.copy} como está; se anotó que ${f.source} (blob ${f.reviewed.slice(0, 7)}) ya se miró. No vuelve a avisar hasta que la compartida cambie otra vez.`);
  }
}

if (require.main === module) {
  // una opción que el comando no conoce (`--untill`) es un error a la vista, no se ignora
  for (const a of ARGS) {
    if (a.startsWith('--') && !['--all', '--json', '--watched'].includes(a) && !['--repo', '--reason', '--until', '--pieces'].some((f) => a === f || a.startsWith(`${f}=`))) die(`no conozco la opción ${a}`, 2);
  }
  const command = POSITIONAL[0] || 'check';
  if (ARGS.includes('--watched')) {
    // lo que, si un commit lo toca, pide mirar la copia: lo que el freno ejecuta, cada copia, cada compartida y este control
    const doc = readSources();
    const out = [...GUARD_FILES, 'scripts/production/guard-libs-check.js', 'scripts/production/guard-libs/sources.json'];
    for (const f of doc.files) out.push(f.source, `scripts/production/guard-libs/${f.copy}`);
    process.stdout.write(`${[...new Set(out)].join('\n')}\n`);
  } else if (command === 'refresh' || command === 'keep') decide(command);
  else if (command === 'check') check();
  else die(`no entiendo «${command}»: check, refresh <copia> o keep <copia>`, 2);
}

module.exports = { pieces, compare, usedKeys, examine, decide, keepStatus, readSources, useRoot, blobOf, STRICT, KEEP_MAX_DAYS };
