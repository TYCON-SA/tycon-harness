'use strict';
// bmad6-set-aside.js — aparta lo del instalador viejo de BMAD 6 cuando una máquina pasa a la 7: copia, verifica, mueve.
//
// Por qué: antes de que el arnés repartiera BMAD, el instalador de la 6 corrido en la casa (`npx bmad-method install`)
// dejaba `~/_bmad` y carpetas `bmad-*` REALES en `~/.claude/skills`, donde el arnés pone enlaces. Con la 7 eso sobra:
// son skills de la 6 que Claude Code sigue leyendo al lado de las de la 7, y una carpeta real con el nombre de un enlace
// del arnés lo tapa. El interruptor del piloto (bmad-variant.js) llama a esto con la 7 ya puesta en el árbol en uso.
//
// Qué aparta, y cómo sabe que es de la 6 sin cambios: el instalador de la 6 deja en `~/_bmad/_config/files-manifest.csv`
// el sha256 de cada archivo que escribió, y copia cada skill de `~/_bmad/<módulo>/…/<skill>/` a `~/.claude/skills/<skill>`.
//   · `~/_bmad`, si su `_config/manifest.yaml` dice una versión 6 y cada archivo coincide con su hash. No cuentan las listas
//     que el instalador escribe después del manifiesto (`_config/*.csv`, `_config/ides/`) ni los archivos del sistema
//     (`.DS_Store`, `Thumbs.db`, `desktop.ini`);
//   · cada carpeta real `bmad*` de `~/.claude/skills` cuyos archivos son, uno por uno, los de una carpeta del manifiesto
//     con ese nombre. Los enlaces (el arnés; en Windows, uniones) no se miran.
// Lo que no se reconoce como del instalador viejo (sin `~/_bmad`, sin su manifiesto, otra versión, una carpeta que el
// manifiesto no conoce) no se toca ni se nombra. Lo reconocido con un archivo cambiado o de más, o un enlace adentro, no
// se aparta y se dice cuál; un archivo que falta no es un cambio. `~/_bmad` va último, y sólo cuando no queda ninguna
// carpeta de la 6: su manifiesto es lo único que prueba que una carpeta es de la 6. Si `~/.claude/skills` es un enlace
// (a la carpeta `skills/` de un árbol), no se toca nada. Esto corre en cada actualización al día: lo que quedó se dice
// una vez, y no se vuelve a mirar hasta que algo cambie (cantidad, tamaño o fecha de sus archivos).
//
// Cómo: en `<copias>/bmad6-<fecha-hora>/` (la carpeta de copias de seguridad, que desinstalar deja y la poda no toca):
//   1. `respaldo/`: copia completa de cada cosa, comparada archivo por archivo con el original; si no da igual, esa cosa
//      no se mueve y la copia a medias (nuestra) se saca. Si un respaldo anterior ya tiene la copia verificada de algo que
//      no se pudo mover, se reusa: no se hace otra;
//   2. `VOLVER.md`: la lista y los comandos para volver a ponerlo (bash y PowerShell, relativos a esa carpeta, que la
//      mudanza de la casa mueve entera), escritos antes de mover nada;
//   3. `apartado/`: el original, movido con un renombre (en Windows, ante un archivo tomado, se reintenta unas veces). Si
//      falla, el original queda en su lugar, el respaldo también, y se reintenta en la próxima actualización. Con la
//      carpeta de copias en otro disco no se copia nada: el renombre no anda entre discos, y el arnés no borra.
// Nunca borra nada de la persona. Nunca tira: lo que no se pudo queda en `notes`.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SYSTEM_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
const STAMP = 'bmad6-set-aside-seen';
// una carpeta `bmad*` que el manifiesto de la 6 no conoce: no es del instalador viejo
const UNKNOWN = Symbol('no es de la 6');

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const isSystemFile = (rel) => SYSTEM_FILES.has(rel.split('/').pop().toLowerCase());
const lstat = (p) => { try { return fs.lstatSync(p); } catch (_) { return null; } };

/** Los archivos de una carpeta, `{ rel, abs }` en orden, y lo que no es un archivo común (enlaces adentro). */
function walk(dir) {
  const files = [];
  const odd = [];
  const go = (d, rel) => {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { odd.push(`${rel || '.'} (${e.code || e.message})`); return; }
    for (const it of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.isDirectory()) go(path.join(d, it.name), r);
      else if (it.isFile()) files.push({ rel: r, abs: path.join(d, it.name) });
      else odd.push(r);
    }
  };
  go(dir, '');
  return { files, odd };
}

/** Una fila de CSV con campos entre comillas (las del instalador: `"md","SKILL","tea","tea/…/SKILL.md","<hash>"`). */
function csvRow(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * La versión de `installation:` de un `manifest.yaml`: renglón por renglón (una expresión sobre el texto entero puede
 * tardar sin fin con un archivo armado a propósito), con finales de línea de Unix o de Windows. null si no la dice.
 */
function installedVersion(yaml) {
  const lines = String(yaml).split(/\r?\n/);
  const start = lines.findIndex((l) => /^installation:[ \t]*$/.test(l));
  if (start < 0) return null;
  for (let i = start + 1; i < lines.length && /^[ \t]/.test(lines[i]); i++) {
    const m = /^[ \t]+version:[ \t]*["']?([^\s"']+)/.exec(lines[i]);
    if (m) return m[1];
  }
  return null;
}

/** El manifiesto del instalador viejo: `{ version, hashes: Map<ruta, sha256> }`, o `{ problem }`. */
function readSixManifest(bmad) {
  let yaml;
  try { yaml = fs.readFileSync(path.join(bmad, '_config', 'manifest.yaml'), 'utf8'); } catch (_) { return { problem: 'no tiene _config/manifest.yaml' }; }
  const version = installedVersion(yaml);
  if (!version) return { problem: 'su _config/manifest.yaml no dice la versión' };
  let csv;
  try { csv = fs.readFileSync(path.join(bmad, '_config', 'files-manifest.csv'), 'utf8'); } catch (_) { return { version, problem: 'no tiene _config/files-manifest.csv, con los hashes de lo que escribió' }; }
  const lines = csv.split(/\r?\n/).filter(Boolean);
  const head = csvRow(lines.shift() || '');
  const iPath = head.indexOf('path');
  const iHash = head.indexOf('hash');
  if (iPath < 0 || iHash < 0) return { version, problem: 'su _config/files-manifest.csv no tiene las columnas path y hash' };
  const hashes = new Map();
  for (const l of lines) {
    const row = csvRow(l);
    if (row[iPath] && /^[0-9a-f]{64}$/i.test(row[iHash] || '')) hashes.set(row[iPath], row[iHash].toLowerCase());
  }
  return { version, hashes };
}

/** Lo que el instalador escribe en `~/_bmad` después de su manifiesto: no está en él y no es un cambio de nadie. */
const writtenAfterManifest = (rel) => /^_config\/[^/]+\.csv$/.test(rel) || /^_config\/ides\//.test(rel);

/** `~/_bmad` contra su manifiesto: null si es la 6 sin cambios; si no, por qué no se aparta. */
function judgeBmad(bmad, six) {
  const { files, odd } = walk(bmad);
  if (odd.length) return `tiene algo que no es un archivo (${odd[0]})`;
  for (const f of files) {
    if (isSystemFile(f.rel)) continue;
    const want = six.hashes.get(f.rel);
    if (want === undefined) { if (writtenAfterManifest(f.rel)) continue; return `tiene un archivo que el instalador no puso (${f.rel})`; }
    if (sha256(f.abs) !== want) return `tiene un archivo cambiado (${f.rel})`;
  }
  return null;
}

/**
 * Una carpeta de `~/.claude/skills` contra el manifiesto: null si sus archivos son, uno por uno, los de una carpeta del
 * manifiesto con ese nombre; UNKNOWN si el manifiesto no tiene ninguna con ese nombre; si no, por qué no se aparta.
 */
function judgeSkill(dir, name, six) {
  const prefixes = new Set();
  for (const p of six.hashes.keys()) {
    const segs = p.split('/');
    for (let i = 0; i < segs.length - 1; i++) if (segs[i] === name) prefixes.add(segs.slice(0, i + 1).join('/'));
  }
  if (!prefixes.size) return UNKNOWN;
  const { files, odd } = walk(dir);
  if (odd.length) return `tiene algo que no es un archivo (${odd[0]})`;
  const mine = files.filter((f) => !isSystemFile(f.rel)).map((f) => ({ rel: f.rel, hash: sha256(f.abs) }));
  let best = null;
  for (const pre of prefixes) {
    const bad = mine.find((f) => six.hashes.get(`${pre}/${f.rel}`) !== f.hash);
    if (!bad) return null;
    const matched = mine.filter((f) => six.hashes.get(`${pre}/${f.rel}`) === f.hash).length;
    if (!best || matched > best.matched) best = { matched, bad };
  }
  const extra = ![...prefixes].some((pre) => six.hashes.has(`${pre}/${best.bad.rel}`));
  return extra ? `tiene un archivo que el instalador no puso (${best.bad.rel})` : `tiene un archivo cambiado (${best.bad.rel})`;
}

/** `aaaammdd-hhmmss` de una fecha, en hora local (la que ve la persona). */
function stampOf(now) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

/** Las dos líneas que vuelven a poner `rel` (relativa a la carpeta del respaldo) en `to`: bash y PowerShell. */
function backLines(rel, to) {
  const posix = rel.split(/[\\/]/).join('/');
  const win = rel.split(/[\\/]/).join('\\');
  // el aplicador pone un enlace con el nombre de cada skill que el arnés reparte: copiar encima caería adentro del árbol.
  // Primero se saca el enlace (sólo el enlace), y nunca se copia sobre algo que ya está
  return {
    bash: `[ -L "${to}" ] && rm "${to}"; [ -e "${to}" ] || cp -a "respaldo/${posix}" "${to}"`,
    ps: `$d = "${to}"; if ((Get-Item -LiteralPath $d -Force -ErrorAction SilentlyContinue).LinkType) { [IO.Directory]::Delete($d, $false) }; if (-not (Test-Path -LiteralPath $d)) { Copy-Item -Recurse -LiteralPath "respaldo\\${win}" -Destination $d }`,
  };
}

/** La vuelta atrás de una carpeta `bmad6-*`, con todo lo que tiene su `respaldo/` (puede juntar más de una vuelta). */
function backText(dir, { home, skillsDir, version }) {
  const items = [];
  if (fs.existsSync(path.join(dir, 'respaldo', '_bmad'))) items.push({ rel: '_bmad', to: path.join(home, '_bmad'), name: '_bmad' });
  let names = [];
  try { names = fs.readdirSync(path.join(dir, 'respaldo', 'claude-skills')).sort(); } catch (_) { names = []; }
  for (const n of names) items.push({ rel: path.join('claude-skills', n), to: path.join(skillsDir, n), name: n });
  const lines = items.map((x) => ({ ...x, ...backLines(x.rel, x.to) }));
  const skills = items.filter((x) => x.name !== '_bmad').map((x) => x.name);
  return [
    `# BMAD ${version} del instalador viejo: lo que el arnés apartó`,
    '',
    'La máquina pasó a BMAD 7, que reparte el arnés. Lo que había dejado el instalador viejo de la 6 en esta casa sobraba,',
    'y el arnés lo apartó sin cambios: una copia completa en `respaldo/` (comparada archivo por archivo con el original) y',
    'el original movido a `apartado/`. No se borró nada.',
    '',
    '## Qué se apartó',
    '',
    ...(items.some((x) => x.name === '_bmad') ? [`- \`${path.join(home, '_bmad')}\``] : []),
    ...(skills.length ? [`- en \`${skillsDir}\`: ${skills.join(', ')}`] : []),
    '',
    '## Cómo se vuelve a poner',
    '',
    'Primero sacá esta máquina del piloto de BMAD 7 (`bmad-pilot.json`, en el repo del perfil del equipo) y actualizá el',
    'arnés: si la máquina sigue en la 7, el arnés lo vuelve a apartar. Después, en una terminal abierta en esta carpeta (la',
    'de este archivo), los comandos de abajo. Cada uno saca el enlace del arnés con ese nombre, si lo hay (esa skill del',
    'arnés deja de verse), y no pisa nada que ya esté.',
    '',
    'Mac y Linux:',
    '',
    '```bash',
    ...lines.map((x) => x.bash),
    '```',
    '',
    'Windows (PowerShell):',
    '',
    '```powershell',
    ...lines.map((x) => x.ps),
    '```',
    '',
    'Cuando ya no lo necesites, esta carpeta se puede borrar entera: el arnés no la usa.',
    '',
  ].join('\n');
}

/** Cantidad, tamaño y fecha más nueva de los archivos de una carpeta: cambia si alguien toca algo (sin leer contenidos). */
function shapeOf(dir) {
  let n = 0; let size = 0; let newest = 0;
  const go = (d) => {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const it of ents) {
      const p = path.join(d, it.name);
      if (it.isDirectory()) go(p);
      else { const st = lstat(p); if (st) { n++; size += st.size; newest = Math.max(newest, Math.floor(st.mtimeMs)); } }
    }
  };
  go(dir);
  return `${n}:${size}:${newest}`;
}

/** El disco de una ruta, o el de lo más hondo que exista de ella. */
function deviceOf(p) {
  for (let cur = p; ; cur = path.dirname(cur)) {
    try { return fs.statSync(cur).dev; } catch (_) { if (path.dirname(cur) === cur) return null; }
  }
}
/** Lo más hondo que exista de una ruta (para preguntarle el disco a la carpeta de copias antes de crearla). */
function existingOf(p) {
  for (let cur = p; ; cur = path.dirname(cur)) { if (lstat(cur)) return cur; if (path.dirname(cur) === cur) return cur; }
}

/** Un renombre que, ante un archivo tomado en Windows (EBUSY, EPERM, EACCES), espera un poco y reintenta. */
function moveWithRetry(rename, from, to, { tries = 5, waitMs = 150 } = {}) {
  for (let i = 1; ; i++) {
    try { rename(from, to); return; } catch (e) {
      if (i >= tries || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
}

/** La lista de una carpeta, `ruta\tsha256` ordenada (para comparar original, copia y respaldos anteriores). */
const listing = (dir) => walk(dir).files.map((f) => `${f.rel}\t${sha256(f.abs)}`).join('\n');

/**
 * `{ home, backupsRoot, stateDir, now, rename, device }` → `{ moved, kept, dir, notes, changed }`.
 * `changed`: sacó carpetas de `~/.claude/skills` (quien llama corre el aplicador, que repone los enlaces que tapaban).
 * `rename` y `device` se pasan en las pruebas (un movimiento que falla, otro disco); sin ellos, fs.renameSync y el
 * disco de verdad.
 */
function setAside({ home, backupsRoot, stateDir = null, now = new Date(), rename = fs.renameSync, device = deviceOf }) {
  const out = { moved: [], kept: [], dir: null, notes: [], changed: false };
  const bmad = path.join(home, '_bmad');
  const skillsDir = path.join(home, '.claude', 'skills');
  const stampFile = stateDir ? path.join(stateDir, STAMP) : null;
  // `~/.claude/skills` como enlace (a la carpeta `skills/` de un árbol del arnés, o a otra parte): lo de adentro no es de
  // la casa, y apartarlo podría sacarle carpetas a ese árbol. No se toca nada
  const sd = lstat(skillsDir);
  if (sd && sd.isSymbolicLink()) return out;
  const scan = () => {
    const st = lstat(bmad);
    let skills = [];
    try {
      skills = fs.readdirSync(skillsDir).filter((n) => /^bmad/i.test(n)).filter((n) => { const s = lstat(path.join(skillsDir, n)); return s && s.isDirectory() && !s.isSymbolicLink(); }).sort();
    } catch (_) { skills = []; }
    return { hasBmad: Boolean(st && st.isDirectory() && !st.isSymbolicLink()), realSkills: skills };
  };
  // lo que hay y su forma: si es igual a lo de la última vuelta que terminó, ya se juzgó y se dijo. No se repite
  const seenOf = (x) => [x.hasBmad ? `_bmad=${shapeOf(bmad)}` : null, ...x.realSkills.map((n) => `${n}=${shapeOf(path.join(skillsDir, n))}`)].filter(Boolean).join(' ');
  const writeStamp = () => { if (!stampFile) return; try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(stampFile, `${seenOf(scan())}\n`); } catch (_) { /* se repite la vuelta que viene */ } };
  let failed = false;
  try {
    const { hasBmad, realSkills } = scan();
    // sin `~/_bmad` no hay manifiesto contra qué comprobar: lo que haya no se reconoce como del instalador viejo
    if (!hasBmad) return out;
    const seen = seenOf({ hasBmad, realSkills });
    if (stampFile) { try { if (fs.readFileSync(stampFile, 'utf8').trim() === seen) return out; } catch (_) { /* sin sello */ } }
    const six = readSixManifest(bmad);
    // sin manifiesto o de otra versión (la 7 usada desde la casa deja su `_bmad/`): no es lo del instalador viejo de la 6
    if (six.problem || !/^6\./.test(six.version)) return out;

    const bmadWhy = judgeBmad(bmad, six);
    if (bmadWhy) out.kept.push({ what: bmad, why: bmadWhy });
    const candidates = [];
    let sixKept = 0;
    for (const n of realSkills) {
      const why = judgeSkill(path.join(skillsDir, n), n, six);
      if (why === UNKNOWN) continue;   // no es del instalador de la 6: no se toca ni se nombra
      if (why) { sixKept++; out.kept.push({ what: n, where: skillsDir, why }); } else candidates.push({ kind: 'skill', name: n, from: path.join(skillsDir, n), rel: path.join('claude-skills', n) });
    }

    // respaldos anteriores, el más nuevo primero: si uno ya tiene la copia verificada de algo que no se pudo mover, se reusa
    let earlier = [];
    try { earlier = fs.readdirSync(backupsRoot).filter((n) => /^bmad6-\d{8}-\d{6}(-\d+)?$/.test(n)).sort().reverse().map((n) => path.join(backupsRoot, n)); } catch (_) { earlier = []; }
    const reusable = (c, orig) => earlier.find((d) => !fs.existsSync(path.join(d, 'apartado', c.rel)) && fs.existsSync(path.join(d, 'respaldo', c.rel)) && listing(path.join(d, 'respaldo', c.rel)) === orig);
    let dir = null;
    const dirFor = () => {
      if (dir) return dir;
      let name = `bmad6-${stampOf(now)}`;
      for (let i = 2; fs.existsSync(path.join(backupsRoot, name)); i++) name = `bmad6-${stampOf(now)}-${i}`;
      dir = path.join(backupsRoot, name);
      fs.mkdirSync(path.join(dir, 'respaldo'), { recursive: true });
      return dir;
    };
    const backupsDev = device(existingOf(backupsRoot));
    const dirsTouched = new Set();
    // copia (o reusa), escribe la vuelta atrás, mueve. Devuelve si quedó apartado
    const setOne = (c) => {
      // un renombre entre discos no anda: habría que copiar y borrar, y el arnés no borra
      if (device(c.from) !== backupsDev) { out.kept.push({ what: c.from, why: `la carpeta de copias (${backupsRoot}) está en otro disco: para apartarlo habría que copiarlo y borrarlo, y el arnés no borra` }); return false; }
      const orig = listing(c.from);
      let d = reusable(c, orig);
      if (!d) {
        // lo nuevo va a la carpeta que ya usa esta vuelta (la reusada, si hubo): una sola vuelta atrás para todo
        d = [...dirsTouched][0] || dirFor();
        const to = path.join(d, 'respaldo', c.rel);
        try {
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.cpSync(c.from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
          if (listing(to) !== orig) throw new Error('la copia no dio igual al original');
        } catch (e) {
          out.kept.push({ what: c.from, why: `no pude copiarlo al respaldo (${e.code || e.message})` });
          failed = true;
          try { fs.rmSync(to, { recursive: true, force: true }); } catch (_) { /* la copia a medias es nuestra; si queda, queda */ }
          return false;
        }
      }
      dirsTouched.add(d);
      // la vuelta atrás, antes de mover: nombra todo lo que tiene el respaldo de esa carpeta
      try { fs.writeFileSync(path.join(d, 'VOLVER.md'), backText(d, { home, skillsDir, version: six.version })); } catch (e) {
        out.kept.push({ what: c.from, why: `no pude escribir la vuelta atrás (${e.code || e.message}); la copia está en ${path.join(d, 'respaldo', c.rel)}` });
        failed = true;
        return false;
      }
      try {
        fs.mkdirSync(path.dirname(path.join(d, 'apartado', c.rel)), { recursive: true });
        moveWithRetry(rename, c.from, path.join(d, 'apartado', c.rel));
      } catch (e) {
        out.kept.push({ what: c.from, why: `no pude moverlo (${e.code || e.message}); la copia está en ${path.join(d, 'respaldo', c.rel)} y se reintenta en la próxima actualización` });
        failed = true;
        return false;
      }
      out.moved.push({ ...c, dir: d });
      if (c.kind === 'skill') out.changed = true;
      return true;
    };
    let allSkillsOut = sixKept === 0;
    for (const c of candidates) if (!setOne(c)) allSkillsOut = false;
    // `~/_bmad` al final, y sólo sin ninguna carpeta de la 6 en la casa: su manifiesto es lo único que prueba que una
    // carpeta es de la 6. Si se fuera antes, una que quedó (cambiada, o con el movimiento fallido) ya no se podría apartar
    if (!bmadWhy) {
      if (allSkillsOut) setOne({ kind: 'bmad', name: '_bmad', from: bmad, rel: '_bmad' });
      else out.kept.push({ what: bmad, why: 'queda mientras quede alguna carpeta de la 6 en ~/.claude/skills: su manifiesto es lo que prueba que son de la 6' });
    }
    // una carpeta nueva que al final no guardó nada (todo falló o se reusó otra) no queda vacía
    if (dir && !dirsTouched.has(dir)) { try { fs.rmdirSync(path.join(dir, 'respaldo')); fs.rmdirSync(dir); } catch (_) { /* no estaba vacía */ } dir = null; }
    out.dir = dir || [...dirsTouched][0] || null;

    if (out.moved.length) {
      const bm = out.moved.some((c) => c.kind === 'bmad');
      const sk = out.moved.filter((c) => c.kind === 'skill').map((c) => c.name);
      const what = [sk.length ? `${sk.length} carpeta(s) de ~/.claude/skills (${sk.slice(0, 4).join(', ')}${sk.length > 4 ? ', …' : ''})` : null, bm ? '~/_bmad' : null].filter(Boolean).join(' y ');
      const volver = [...new Set(out.moved.map((c) => path.join(c.dir, 'VOLVER.md')))].join(', ');
      out.notes.push(`BMAD 6 del instalador viejo: aparté ${what}, sin cambios. Copia completa y cómo volver: ${volver}`);
    }
    for (const k of out.kept) out.notes.push(`BMAD 6 del instalador viejo: no aparté ${k.what}${k.where ? ` (en ${k.where})` : ''}: ${k.why}. Queda como está.`);
  } catch (e) {
    out.notes.push(`BMAD 6 del instalador viejo: no pude revisarlo (${String(e.message).split('\n')[0]}); queda como está`);
  }
  // terminada sin fallas de copia ni de movimiento, la vuelta queda sellada con lo que quedó: hasta que algo cambie no se
  // repite. Con una falla, se reintenta en la próxima (reusando el respaldo ya verificado)
  if (!failed) writeStamp();
  return out;
}

module.exports = { setAside, readSixManifest, judgeBmad, judgeSkill, backText, UNKNOWN };
