'use strict';
// bmad-variant.js — el interruptor del piloto de BMAD 7 sobre un árbol instalado: deja la 7 o la 6 en las carpetas de BMAD.
//
// Por qué: una instalación bajada arma un árbol nuevo en cada versión y le pone las skills de terceros desde la caché
// (release.js, restoreThirdParty). La 7 del piloto se pone sólo en las máquinas que nombra bmad-pilot.json, que llega con
// la capa del equipo DESPUÉS de las skills de terceros: por eso esto corre después de apilar la capa, sobre el árbol que
// va a quedar. Y al día, sobre el árbol en uso: sacar una máquina de la lista repone la 6 sin esperar una versión nueva.
//
// Qué decide, con las bibliotecas DEL ÁRBOL (las de la versión que va a quedar), cargadas al usarlas:
//   · scripts/lib/bmad-switch.js: si esta máquina está en el piloto y la versión es la que trae el manifiesto;
//   · scripts/lib/uv-check.js: si puede correr la 7 (uv y un Python 3.11 o más). Si no, queda la 6, lo avisa una vez
//     por día con el comando de esa máquina y, sobre el árbol en uso, lanza de fondo la instalación (ensure-uv-python.js,
//     sin esperarla): una máquina que ya tenía el arnés no vuelve a correr la instalación, y sin esto podía quedar en la 6
//     para siempre.
// Qué hace:
//   · con la 7: pone las carpetas del bloque `bmad7` del manifiesto (las que se llaman como una de la 6, en su lugar);
//   · con la 6: repone la 6 en esas carpetas y SACA las que sólo tiene la 7.
// Lo que una persona cambió a mano no se pisa ni se borra: en el árbol en uso, una carpeta
// sólo se reemplaza o se saca si su contenido es, archivo por archivo, el de la 6 o el de la 7 que puso el arnés (el
// manifiesto de la caché de terceros, `<commit12>/<destino>/.tycon-release.json`). Sin ese manifiesto no se sabe: no se
// toca y se dice. Un árbol recién bajado (`live: false`) no tiene cambios de nadie.
// Con la 7 en su lugar en el árbol en uso, calienta la caché de uv una vez por versión (sin red, se dice y se reintenta),
// y aparta lo que dejó en la casa el instalador viejo de la 6 (bmad6-set-aside.js: copia, verifica, mueve; nunca borra).
//
// Nunca tira: lo que no se pudo queda en `notes`, para el aviso del instalador.

const fs = require('fs');
const os = require('os');
const path = require('path');

const MANIFEST_NAME = '.tycon-release.json';
const fromTree = (tree, ...rel) => path.join(tree, ...rel);

/** Los archivos de una carpeta, `ruta\tblob` ordenados; null si no está. Los modos no cuentan: no viajan a Windows. */
function diskFiles(dir, GH) {
  if (!fs.existsSync(dir)) return null;
  const out = [];
  const walk = (d, rel) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { out.push(`${rel}\t?`); return; }
    for (const it of ents) {
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.isDirectory()) walk(path.join(d, it.name), r);
      else if (it.isFile()) { try { out.push(`${r}\t${GH.blobSha(fs.readFileSync(path.join(d, it.name)))}`); } catch (_) { out.push(`${r}\t?`); } }
      else out.push(`${r}\t?`);
    }
  };
  walk(dir, '');
  return out.sort().join('\n');
}
/** Lo que el arnés pone en esa carpeta para una entrada, según la caché de terceros; null si no se sabe. */
function cachedFiles(cacheRoot, e) {
  if (!cacheRoot || !e || !e.commit) return null;
  try {
    const m = JSON.parse(fs.readFileSync(path.join(cacheRoot, String(e.commit).slice(0, 12), String(e.target).replace(/[\\/]/g, '__'), MANIFEST_NAME), 'utf8'));
    if (!m || m.tree !== e.tree || !Array.isArray(m.files)) return null;
    return m.files.map((f) => `${f.path}\t${f.blob}`).sort().join('\n');
  } catch (_) { return null; }
}

/**
 * El camino rápido del arranque: el `SKILL.md` de la carpeta es el que pone el arnés para esa entrada (un solo archivo, no
 * la carpeta entera: esto corre en cada actualización al día). La comparación completa la hace el chequeo del arranque
 * (install-third-party.js, checkReleaseTree).
 */
function quickSame(dir, e, cacheRoot, GH) {
  if (!cacheRoot || !e || !e.commit) return false;
  try {
    const m = JSON.parse(fs.readFileSync(path.join(cacheRoot, String(e.commit).slice(0, 12), String(e.target).replace(/[\\/]/g, '__'), MANIFEST_NAME), 'utf8'));
    const f = m && m.tree === e.tree && Array.isArray(m.files) ? m.files.find((x) => x.path === 'SKILL.md') : null;
    return Boolean(f) && GH.blobSha(fs.readFileSync(path.join(dir, 'SKILL.md'))) === f.blob;
  } catch (_) { return false; }
}

/**
 * `{ tree, restore, thirdPartyCache, stateDir, live, env, log, machine, uv }` → `{ version, motivo, notes, changed }`.
 * `changed`: puso o sacó carpetas (quien llama corre el aplicador, que enlaza las carpetas nuevas).
 * `restore(entries)`: pone esas entradas en el árbol (release.js: restoreThirdParty con la lista dada).
 * `machine` y `uv` se pasan en las pruebas; sin ellos, machine-id.js y uv-check.js del árbol.
 * `home` y `backupsRoot`: la casa y la carpeta de copias, para apartar lo del instalador viejo de la 6; sin ellos no se aparta.
 * `asideNotes`: las notas del apartado, que el arranque muestra (las demás `notes` sólo las imprime `update` a mano).
 * `launch({ falta, home, stateDir, env })`: lanza de fondo la instalación de lo que falta; sin él, `lanzarDeFondo` de
 * ensure-uv-python.js del árbol, que sólo lo hace con la casa real, y sólo sobre el árbol en uso (`live`): una versión
 * recién bajada se mueve enseguida (el proceso no encontraría su guion), y en `install --version` la persona todavía no
 * dijo que sí. Se pasa en las pruebas.
 */
function apply({ tree, restore, thirdPartyCache, stateDir, live = false, env = process.env, log = null, machine = null, uv = null, today = null, home = null, backupsRoot = null, launch = null }) {
  const notes = [];
  const covFile = fromTree(tree, 'scripts', 'publishing', 'third-party-coverage.js');
  const swFile = fromTree(tree, 'scripts', 'lib', 'bmad-switch.js');
  const manifestFile = fromTree(tree, 'scripts', 'publishing', 'third-party-skills.json');
  // una versión sin el interruptor (anterior a F18): nada que decidir
  if (![covFile, swFile, manifestFile].every((f) => fs.existsSync(f))) return { version: null, motivo: 'esta versión no trae el interruptor de BMAD 7', notes };
  let manifest;
  try { manifest = require(covFile).loadManifest(manifestFile); } catch (e) { return { version: null, motivo: 'manifiesto ilegible', notes: [`BMAD 7: no pude leer el manifiesto de terceros (${String(e.message).split('\n')[0]}): las carpetas de BMAD quedan como están`] }; }
  if (!manifest.bmad7) return { version: '6', motivo: 'esta versión no trae la 7', notes };
  let GH;
  try { GH = require(fromTree(tree, 'scripts', 'lib', 'git-tree-hash.js')); } catch (_) { GH = require(path.join(__dirname, '..', '..', 'lib', 'git-tree-hash.js')); }

  let d;
  try { d = require(swFile).decide({ harnessRoot: tree, available: manifest.bmad7.version, machine: machine || undefined }); } catch (e) { d = { version: '6', motivo: `el interruptor falló (${e.message})` }; }
  const UV = uv || (() => { try { return require(fromTree(tree, 'scripts', 'lib', 'uv-check.js')); } catch (_) { return null; } })();
  if (d.error) notes.push(`BMAD 7: ${d.motivo}`);
  if (d.version !== '6') {
    const u = UV ? UV.check({ env }) : { ok: false, falta: 'uv', comando: null };
    if (!u.ok) {
      const n = UV && typeof UV.notice === 'function' ? UV.notice(u, { stateDir }) : `⚠️ BMAD 7: esta máquina sigue con la 6 porque falta ${u.falta}.${u.comando ? ` Instalalo: ${u.comando}` : ''}`;
      if (n) notes.push(n);
      // la instalación de fondo: no se espera, y lo que no pudo lo vuelve a decir el aviso de cada día
      try {
        const lanzar = launch || (live ? (o) => { const f = fromTree(tree, 'scripts', 'setup', 'ensure-uv-python.js'); return fs.existsSync(f) ? require(f).lanzarDeFondo(o) : false; } : () => false);
        lanzar({ falta: u.falta, home: home || env.HOME || env.USERPROFILE || null, stateDir, env });
      } catch (_) { /* sin lanzar: queda el aviso */ }
      d = { version: '6', motivo: `falta ${u.falta}` };
    }
  }

  const seven = manifest.bmad7.entries;
  const sixByTarget = new Map(manifest.thirdParty.filter((e) => e.install === 'download').map((e) => [e.target, e]));
  const sevenByTarget = new Map(seven.map((e) => [e.target, e]));
  const dirOf = (t) => path.join(tree, ...t.split('/'));
  const cacheDirOf = (e) => path.join(thirdPartyCache || '', String(e.commit).slice(0, 12), String(e.target).replace(/[\\/]/g, '__'));
  const isEntry = (cur, e) => Boolean(e) && cur !== null && cur === cachedFiles(thirdPartyCache, e);
  // del arnés: la carpeta trae sólo archivos de esa entrada, con su contenido, aunque falten algunos (una copia cortada a
  // mitad, o un borrado a medias en Windows). Lo cambiado a mano trae un archivo distinto o uno que la entrada no tiene
  const ownedBy = (cur, e) => {
    if (!e || cur === null) return false;
    const all = cachedFiles(thirdPartyCache, e);
    if (all === null) return false;
    const set = new Set(all.split('\n'));
    return cur === '' || cur.split('\n').every((l) => set.has(l));
  };
  const day = today || new Date().toISOString().slice(0, 10);
  const stampOf = (name) => (stateDir ? path.join(stateDir, name) : null);
  const readStamp = (name) => { try { return fs.readFileSync(stampOf(name), 'utf8').trim(); } catch (_) { return null; } };
  const writeStamp = (name, v) => { try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(stampOf(name), `${v}\n`); } catch (_) { /* se reintenta */ } };

  // con la 7: primero que esté en la caché de terceros (bajada a una carpeta aparte, nunca sobre el árbol) y que la caché
  // de uv esté llena, calentada desde ahí; recién entonces se pone. Si algo falla queda la 6, y no se reintenta hasta mañana
  if (d.version !== '6') {
    const failed = readStamp('bmad7-not-ready');
    const sevenInPlace = seven.every((e) => quickSame(dirOf(e.target), e, thirdPartyCache, GH));
    const ready = (reason) => { writeStamp('bmad7-not-ready', day); notes.push(`BMAD ${d.version}: ${reason}; esta máquina sigue con la 6 y se reintenta mañana.`); d = { version: '6', motivo: reason }; };
    if (!sevenInPlace && failed === day) d = { version: '6', motivo: 'hoy ya no se pudo preparar la 7' };
    else if (!sevenInPlace) {
      const uncached = seven.filter((e) => cachedFiles(thirdPartyCache, e) === null);
      if (uncached.length) {
        const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-bmad7-'));
        try {
          fs.mkdirSync(path.join(stage, 'scripts', 'publishing'), { recursive: true });
          fs.copyFileSync(manifestFile, path.join(stage, 'scripts', 'publishing', 'third-party-skills.json'));
          const r = restore(uncached, stage) || {};
          for (const n of r.notes || []) notes.push(n);
        } catch (e) { notes.push(`BMAD ${d.version}: no pude bajar la 7 (${e.message})`); }
        finally { fs.rmSync(stage, { recursive: true, force: true }); }
      }
      const stillMissing = seven.filter((e) => cachedFiles(thirdPartyCache, e) === null);
      if (stillMissing.length) ready(`no pude bajar ${stillMissing.length} carpeta(s) de la 7 (sin red o el origen no responde)`);
      else if (UV && typeof UV.warm === 'function' && readStamp('bmad7-uv-warm') !== d.version) {
        const w = UV.warm({ dirs: seven.map(cacheDirOf), env });
        if (w.ok) writeStamp('bmad7-uv-warm', d.version);
        else if (w.sinRed) ready('sin red, la caché de uv no se llenó (los guiones de la 7 no arrancarían)');
        else if (w.cortado) ready('llenar la caché de uv pasó su tope de tiempo');
        else ready(`${w.fallidos.length} guion(es) de la 7 no arrancaron al llenar la caché de uv (${w.fallidos.slice(0, 2).map((x) => `${path.basename(x.guion)}: ${x.motivo}`).join('; ')})`);
      }
    }
  }

  const want = d.version === '6' ? seven.map((e) => sixByTarget.get(e.target)).filter(Boolean) : seven;
  const remove = d.version === '6' ? seven.filter((e) => !sixByTarget.has(e.target)) : [];
  const toPut = [];
  const handEdited = [];
  let changed = false;
  for (const e of want) {
    if (quickSame(dirOf(e.target), e, thirdPartyCache, GH)) continue;   // ya está la que corresponde
    const cur = diskFiles(dirOf(e.target), GH);
    if (isEntry(cur, e)) continue;
    const other = d.version === '6' ? sevenByTarget.get(e.target) : sixByTarget.get(e.target);
    if (live && cur !== null && !ownedBy(cur, e) && !ownedBy(cur, other)) {
      // cambiada a mano. Con la 6, si se parece más a la 6 que a la 7, la juzga y la repone la reposición de siempre
      // (release.js, missingThirdParty), como antes del piloto; si se parece a la 7 (o con la 7), queda como está
      if (d.version !== '6' || looksSeven(cur, sixByTarget.get(e.target), sevenByTarget.get(e.target), thirdPartyCache)) handEdited.push(e.target);
      continue;
    }
    toPut.push(e);
  }
  if (toPut.length) {
    try {
      const r = restore(toPut, tree) || {};
      for (const n of r.notes || []) notes.push(n);
      // cambió si quedó puesta alguna: una reposición que falla no es un cambio (si no, el aplicador correría en cada vuelta)
      changed = toPut.some((e) => quickSame(dirOf(e.target), e, thirdPartyCache, GH) || isEntry(diskFiles(dirOf(e.target), GH), e));
      // la vez que la 7 queda puesta, la persona lo sabe, y sabe que cada repo pide su puesta a punto (una vez, en un pedido)
      if (changed && d.version !== '6') notes.push(`BMAD ${d.version}: activada en esta máquina (planificación con Mary, John, Winston y Sally). Cada repo que planifica con BMAD necesita su puesta a punto una vez (scripts/tools/bmad-repo-setup.js): el arranque lo avisa en ese repo.`);
    } catch (e) { notes.push(`BMAD ${d.version}: no pude poner ${toPut.map((x) => x.target).join(', ')} (${e.message}); se reintenta en el próximo arranque`); }
    if (log) log(`bmad: ${d.version} — ${toPut.length} carpeta(s) puestas (${d.motivo})`);
  }
  for (const e of remove) {
    const cur = diskFiles(dirOf(e.target), GH);
    if (cur === null) continue;
    if (!ownedBy(cur, e)) { handEdited.push(e.target); continue; }
    try { fs.rmSync(dirOf(e.target), { recursive: true, force: true }); changed = true; } catch (err) { notes.push(`BMAD 6: no pude sacar ${e.target} (${err.code || err.message})`); }
  }
  // con la 7 puesta en el árbol en uso, lo del instalador viejo de la 6 en la casa sobra: se aparta (copia, verifica, mueve).
  // Sólo en el árbol en uso: uno recién bajado puede no quedar (la salud lo vuelve atrás); se aparta en la vuelta al día
  // lo que apartó o no, también aparte: el arranque descarta las notas del interruptor, y éstas las tiene que ver la persona
  const asideNotes = [];
  if (live && home && backupsRoot && d.version !== '6' && seven.every((e) => quickSame(dirOf(e.target), e, thirdPartyCache, GH))) {
    const a = require('./bmad6-set-aside.js').setAside({ home, backupsRoot, stateDir });
    for (const n of a.notes) { notes.push(n); asideNotes.push(n); }
    if (a.changed) changed = true;
    if (log && a.moved.length) log(`bmad: apartado lo del instalador viejo de la 6 (${a.moved.length}) en ${a.dir}`);
  }
  if (handEdited.length) {
    notes.push(`BMAD ${d.version}: ${handEdited.join(', ')} ${handEdited.length === 1 ? 'tiene' : 'tienen'} cambios hechos a mano (no es la 6 ni la 7 que puso el arnés): no ${handEdited.length === 1 ? 'la' : 'las'} toco. Para que el arnés ponga la que corresponde, deshacé el cambio o borrá la carpeta.`);
  }
  return { version: d.version, motivo: d.motivo, notes, changed, asideNotes };
}

/**
 * Si una carpeta compartida se parece más a la 7 que a la 6: más archivos suyos (ruta y contenido) coinciden con la 7.
 * Una de la 7 cambiada a mano es del interruptor (no se pisa); una de la 6 cambiada, de la reposición de siempre.
 */
function looksSeven(cur, e6, e7, cacheRoot) {
  if (cur === null || cur === '') return false;
  const s7 = cachedFiles(cacheRoot, e7);
  if (s7 === null) return false;
  const s6 = cachedFiles(cacheRoot, e6);
  const set7 = new Set(s7.split('\n'));
  const set6 = new Set(s6 === null ? [] : s6.split('\n'));
  const lines = cur.split('\n');
  return lines.filter((l) => set7.has(l)).length > lines.filter((l) => set6.has(l)).length;
}

/**
 * Las carpetas compartidas que la reposición de siempre (release.js, missingThirdParty) NO juzga contra la 6: las que se
 * parecen a la 7 (puesta por el interruptor, entera, a medias o cambiada a mano). `raw`: el manifiesto crudo del árbol.
 */
function sharedLeftToSwitch(tree, raw, cacheRoot, GH) {
  const out = new Set();
  const b = raw && raw.bmad7;
  if (!b || !Array.isArray(b.entries)) return out;
  const origins = (raw && raw.origins) || {};
  const commitOf = (from) => (from && origins[from] ? origins[from].commit : undefined);
  const six = new Map((raw.third_party || raw.thirdParty || []).filter((e) => e && e.install === 'download').map((e) => [e.target, { ...e, commit: e.commit !== undefined ? e.commit : commitOf(e.from) }]));
  for (const e of b.entries) {
    if (!e || !six.has(e.target)) continue;
    const e7 = { ...e, commit: commitOf(b.from) };
    const cur = diskFiles(path.join(tree, ...String(e.target).split('/')), GH);
    if (looksSeven(cur, six.get(e.target), e7, cacheRoot)) out.add(e.target);
  }
  return out;
}

/** Las carpetas de BMAD 7 del manifiesto crudo de un árbol (para que la reposición de terceros no las juzgue contra la 6). */
function sevenTargets(rawManifest) {
  const b = rawManifest && rawManifest.bmad7;
  return new Set(b && Array.isArray(b.entries) ? b.entries.map((e) => e && e.target).filter((t) => typeof t === 'string') : []);
}

module.exports = { apply, sevenTargets, sharedLeftToSwitch, looksSeven, diskFiles, cachedFiles };
