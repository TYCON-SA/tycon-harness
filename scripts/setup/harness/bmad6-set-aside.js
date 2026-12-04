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
// Un archivo cambiado o de más, un enlace adentro, o una carpeta que el manifiesto no conoce: eso no se aparta, y se dice
// cuál (una vez por día: esto corre en cada actualización al día). Un archivo que falta no es un cambio.
//
// Cómo: en `<copias>/bmad6-<fecha-hora>/` (la carpeta de copias de seguridad, que desinstalar deja y la poda no toca):
//   1. `respaldo/`: copia completa de cada cosa, comparada archivo por archivo con el original; si no da igual, esa cosa
//      no se mueve y la copia a medias (nuestra) se saca;
//   2. `VOLVER.md`: la lista y los comandos para volver a ponerlo (bash y PowerShell), escritos antes de mover nada;
//   3. `apartado/`: el original, movido con un renombre. Si el renombre falla (en Windows, un archivo abierto), el original
//      queda en su lugar y el respaldo también.
// Nunca borra nada de la persona. Nunca tira: lo que no se pudo queda en `notes`.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SYSTEM_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
const STAMP = 'bmad6-set-aside-kept';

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

/** El manifiesto del instalador viejo: `{ version, hashes: Map<ruta, sha256> }`, o `{ problem }`. */
function readSixManifest(bmad) {
  let yaml;
  try { yaml = fs.readFileSync(path.join(bmad, '_config', 'manifest.yaml'), 'utf8'); } catch (_) { return { problem: 'no tiene _config/manifest.yaml' }; }
  const m = /^installation:\s*\n(?:[ \t]+.*\n)*?[ \t]+version:\s*["']?([^\s"']+)/m.exec(yaml);
  const version = m ? m[1] : null;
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
 * manifiesto con ese nombre; si no, por qué no se aparta.
 */
function judgeSkill(dir, name, six) {
  const prefixes = new Set();
  for (const p of six.hashes.keys()) {
    const segs = p.split('/');
    for (let i = 0; i < segs.length - 1; i++) if (segs[i] === name) prefixes.add(segs.slice(0, i + 1).join('/'));
  }
  if (!prefixes.size) return 'el manifiesto de la 6 no la conoce (no sé quién la puso)';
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

/** La vuelta atrás: qué se apartó y cómo se vuelve a poner, en bash y en PowerShell. */
function backText(dir, items, version) {
  const bmad = items.find((x) => x.kind === 'bmad');
  const skills = items.filter((x) => x.kind === 'skill').map((x) => x.name);
  const r = path.join(dir, 'respaldo');
  const lines = [
    `# BMAD ${version} del instalador viejo: lo que el arnés apartó`,
    '',
    'La máquina pasó a BMAD 7, que reparte el arnés. Lo que había dejado el instalador viejo de la 6 en esta casa sobraba,',
    'y el arnés lo apartó sin cambios: una copia completa en `respaldo/` (comparada archivo por archivo con el original) y',
    'el original movido a `apartado/`. No se borró nada.',
    '',
    '## Qué se apartó',
    '',
    ...(bmad ? [`- \`${bmad.from}\``] : []),
    ...(skills.length ? [`- en \`${path.dirname(items.find((x) => x.kind === 'skill').from)}\`: ${skills.join(', ')}`] : []),
    '',
    '## Cómo se vuelve a poner',
    '',
    'Primero sacá esta máquina del piloto de BMAD 7 (`bmad-pilot.json`, en el repo del perfil del equipo) y actualizá el',
    'arnés: si la máquina sigue en la 7, el arnés lo vuelve a apartar. Después, desde el respaldo:',
    '',
    'Mac y Linux:',
    '',
    '```bash',
    ...(bmad ? [`cp -a "${path.join(r, '_bmad')}" "${bmad.from}"`] : []),
    ...skills.map((n) => `cp -a "${path.join(r, 'claude-skills', n)}" "${items.find((x) => x.name === n).from}"`),
    '```',
    '',
    'Windows (PowerShell):',
    '',
    '```powershell',
    ...(bmad ? [`Copy-Item -Recurse "${path.join(r, '_bmad')}" "${bmad.from}"`] : []),
    ...skills.map((n) => `Copy-Item -Recurse "${path.join(r, 'claude-skills', n)}" "${items.find((x) => x.name === n).from}"`),
    '```',
    '',
    'Cuando ya no lo necesites, esta carpeta se puede borrar entera: el arnés no la usa.',
    '',
  ];
  return lines.join('\n');
}

/**
 * `{ home, backupsRoot, stateDir, today, now, rename }` → `{ moved, kept, dir, notes, changed }`.
 * `changed`: sacó carpetas de `~/.claude/skills` (quien llama corre el aplicador, que repone los enlaces que tapaban).
 * `rename` se pasa en las pruebas (un movimiento que falla); sin él, fs.renameSync.
 */
function setAside({ home, backupsRoot, stateDir = null, today = null, now = new Date(), rename = fs.renameSync }) {
  const out = { moved: [], kept: [], dir: null, notes: [], changed: false };
  try {
    const bmad = path.join(home, '_bmad');
    const skillsDir = path.join(home, '.claude', 'skills');
    // qué hay: `~/_bmad` como carpeta real y las carpetas reales `bmad*` de `~/.claude/skills`
    const scan = () => {
      const st = lstat(bmad);
      let skills = [];
      try {
        skills = fs.readdirSync(skillsDir).filter((n) => /^bmad/i.test(n)).filter((n) => { const s = lstat(path.join(skillsDir, n)); return s && s.isDirectory() && !s.isSymbolicLink(); }).sort();
      } catch (_) { skills = []; }
      return { hasBmad: Boolean(st && st.isDirectory() && !st.isSymbolicLink()), realSkills: skills };
    };
    const { hasBmad, realSkills } = scan();
    if (!hasBmad && !realSkills.length) return out;

    // lo que queda se avisa una vez por día, mientras sea lo mismo: sin repetir el recorrido en cada arranque
    const day = today || now.toISOString().slice(0, 10);
    const seenOf = (x) => `${day} ${x.hasBmad ? '_bmad ' : ''}${x.realSkills.join(' ')}`.trim();
    const seen = seenOf({ hasBmad, realSkills });
    const stampFile = stateDir ? path.join(stateDir, STAMP) : null;
    if (stampFile) { try { if (fs.readFileSync(stampFile, 'utf8').trim() === seen) return out; } catch (_) { /* sin sello */ } }

    const candidates = [];
    let six = null;
    if (hasBmad) {
      six = readSixManifest(bmad);
      if (six.problem) { out.kept.push({ what: bmad, why: six.problem }); six = null; }
      else if (!/^6\./.test(six.version)) { out.kept.push({ what: bmad, why: `es la ${six.version}, no la 6: no lo toco` }); six = null; }
      else {
        const why = judgeBmad(bmad, six);
        if (why) out.kept.push({ what: bmad, why });
        else candidates.push({ kind: 'bmad', name: '_bmad', from: bmad, rel: '_bmad' });
      }
    }
    if (realSkills.length && !six) {
      out.kept.push({ what: realSkills.join(', '), where: skillsDir, why: hasBmad ? 'no puedo comprobar que sean de la 6 sin el manifiesto de ~/_bmad' : 'sin ~/_bmad no puedo comprobar que sean de la 6' });
    } else {
      for (const n of realSkills) {
        const why = judgeSkill(path.join(skillsDir, n), n, six);
        if (why) out.kept.push({ what: n, where: skillsDir, why });
        else candidates.push({ kind: 'skill', name: n, from: path.join(skillsDir, n), rel: path.join('claude-skills', n) });
      }
    }

    if (candidates.length) {
      let name = `bmad6-${stampOf(now)}`;
      for (let i = 2; fs.existsSync(path.join(backupsRoot, name)); i++) name = `bmad6-${stampOf(now)}-${i}`;
      const dir = path.join(backupsRoot, name);
      fs.mkdirSync(path.join(dir, 'respaldo'), { recursive: true });
      out.dir = dir;
      // 1. la copia completa, comparada con el original archivo por archivo
      const copied = [];
      for (const c of candidates) {
        const to = path.join(dir, 'respaldo', c.rel);
        try {
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.cpSync(c.from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
          const a = walk(c.from).files.map((f) => `${f.rel}\t${sha256(f.abs)}`).join('\n');
          const b = walk(to).files.map((f) => `${f.rel}\t${sha256(f.abs)}`).join('\n');
          if (a !== b) throw new Error('la copia no dio igual al original');
          copied.push(c);
        } catch (e) {
          out.kept.push({ what: c.from, why: `no pude copiarlo al respaldo (${e.code || e.message})` });
          try { fs.rmSync(to, { recursive: true, force: true }); } catch (_) { /* la copia a medias es nuestra; si queda, queda */ }
        }
      }
      // 2. la vuelta atrás, antes de mover nada
      if (copied.length) {
        try { fs.writeFileSync(path.join(dir, 'VOLVER.md'), backText(dir, copied, six ? six.version : '6')); } catch (e) {
          // sin la vuelta atrás escrita no se mueve nada: el respaldo queda
          for (const c of copied) out.kept.push({ what: c.from, why: `no pude escribir la vuelta atrás (${e.code || e.message})` });
          copied.length = 0;
        }
      }
      // 3. fuera del camino: un renombre; si falla, el original queda y el respaldo también
      for (const c of copied) {
        const to = path.join(dir, 'apartado', c.rel);
        try {
          fs.mkdirSync(path.dirname(to), { recursive: true });
          rename(c.from, to);
          out.moved.push(c);
          if (c.kind === 'skill') out.changed = true;
        } catch (e) { out.kept.push({ what: c.from, why: `no pude moverlo (${e.code || e.message}); la copia está en ${path.join(dir, 'respaldo', c.rel)}` }); }
      }
    }

    if (out.moved.length) {
      const bm = out.moved.some((c) => c.kind === 'bmad');
      const sk = out.moved.filter((c) => c.kind === 'skill').map((c) => c.name);
      const what = [bm ? '~/_bmad' : null, sk.length ? `${sk.length} carpeta(s) de ~/.claude/skills (${sk.slice(0, 4).join(', ')}${sk.length > 4 ? ', …' : ''})` : null].filter(Boolean).join(' y ');
      out.notes.push(`BMAD 6 del instalador viejo: aparté ${what}, sin cambios. Copia completa y cómo volver: ${path.join(out.dir, 'VOLVER.md')}`);
    }
    if (out.kept.length) {
      for (const k of out.kept) out.notes.push(`BMAD 6 del instalador viejo: no aparté ${k.what}${k.where ? ` (en ${k.where})` : ''}: ${k.why}. Queda como está; si ya no lo usás, copialo y sacalo vos.`);
      if (stampFile) { try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(stampFile, `${seenOf(scan())}\n`); } catch (_) { /* se repite mañana igual */ } }
    }
  } catch (e) {
    out.notes.push(`BMAD 6 del instalador viejo: no pude revisarlo (${String(e.message).split('\n')[0]}); queda como está`);
  }
  return out;
}

module.exports = { setAside, readSixManifest, judgeBmad, judgeSkill };
