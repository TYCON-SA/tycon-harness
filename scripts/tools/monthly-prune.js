#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * monthly-prune.js — el informe de la poda del mes: qué avisos de arranque, notas de memoria y pruebas repetidas podrían
 * salir. Sólo lee: no borra ni cambia nada.
 *
 * POR QUÉ EXISTE. El arnés suma avisos, notas y pruebas, y casi nunca saca. Lo que nadie lee cuesta igual: tokens en cada
 * sesión, segundos en cada arranque, minutos de CI. Las reglas de los revisores ya se retiran con un criterio
 * (guides/advisor-rules-catalog.md, «Retirar una regla»); éste usa el mismo para las otras tres cosas.
 *
 * Tarda alrededor de un minuto y medio con varios meses de transcripciones: las lee por partes, sin cargar ninguna
 * entera en memoria (sólo se analizan los renglones de arranque). Es una vez por mes. El texto de un aviso no sale
 * nunca en el informe: puede traer una clave o una ruta personal.
 *
 * EL CRITERIO. Una pieza es candidata si, medida, pasa una de tres cosas: no dispara (cero veces en la ventana larga), da
 * ruido (sale casi siempre con el mismo texto, o lo que dice ya no es verdad) u otra la cubre (otra dice o prueba lo
 * mismo). Nada sale solo: el informe propone y decide el dueño, una por una; lo retirado se anota con fecha y motivo.
 *
 * QUÉ MIRA, sin red y sin modelo:
 *   · avisos de arranque: las transcripciones de Claude Code (`projects/<proyecto>/*.jsonl` de su carpeta) guardan la
 *     salida de cada gancho de arranque. Un arranque son los avisos con el mismo `toolUseID` de una sesión. Cada aviso
 *     se agrupa por su rótulo (su primer renglón hasta el primer «:», «(» o «—», con los números como «#»). Da ruido el
 *     que sale en el 80 % de los arranques o más de la ventana corta con el mismo texto (números aparte). No dispara el
 *     gancho de arranque de `scripts/setup/hooks-list.json` cuyo texto no aparece en ningún aviso de la ventana larga:
 *     se reconoce porque su archivo contiene las palabras de algún rótulo visto. Es una aproximación: un gancho que
 *     calla a propósito (un barrido sin nada que barrer) también sale, y se mira antes de decidir;
 *   · notas de memoria (`projects/<proyecto>/memory/*.md` de la carpeta de Claude Code): la que nombra un archivo del arnés que ya no
 *     existe, o la marcada RESUELTO;
 *   · pruebas repetidas: el mismo nombre de prueba (`test('…')`) en dos lugares de los archivos de prueba del arnés.
 *
 * Ventanas: 30 días (`--days`) y 90 para «no dispara» (`--idle-days`): decisión del dueño, 30/11.
 *
 * Uso:  node scripts/tools/monthly-prune.js [--out <archivo.md>] [--json] [--days 30] [--idle-days 90]
 *                                           [--harness <árbol>] [--now <fecha>]
 * Sin --out escribe en la carpeta del estado (`monthly-prune/poda-AAAA-MM.md`) e imprime la ruta. Sale 0; 2 si el uso
 * está mal.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIA = 86400000;
const RUIDO = 0.8;
// la extensión más larga primero, y sin otra letra detrás: «datos.json» no se lee como «datos.js»
const RUTA_NOMBRADA = /(?:^|[\s`'"([])((?:scripts|skills|guides|integrations)\/[\w.\/-]+?\.(?:json|cjs|mjs|js|sh|md|py))(?![\w])/g;
const MARCA_DE_ARRANQUE = '"hookEvent":"SessionStart"';

const limpio = (s) => String(s || '').replace(/<\/?system-reminder>/g, '').trim();
const conNumeros = (s) => s.replace(/\d+/g, '#');
/** El rótulo de un aviso: su primer renglón hasta el primer «:», « (» o « —», con los números como «#». */
function rotulo(texto) {
  const primero = conNumeros(limpio(texto).split('\n')[0]);
  const corte = primero.slice(3).search(/:| \(| —/);
  return (corte < 0 ? primero : primero.slice(0, corte + 3)).slice(0, 60).trim();
}
/** Las palabras de un rótulo que sirven para reconocer a su gancho: el tramo más largo sin «#» ni signos. */
function palabras(r) {
  const tramos = r.replace(/^[^\p{L}]+/u, '').split(/[#()[\]:—·]/).map((x) => x.trim()).filter((x) => x.length >= 5);
  return tramos.sort((a, b) => b.length - a.length)[0] || null;
}

function archivos(dir, test) {
  let out = [];
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) out = out.concat(archivos(p, test)); } else if (test(e.name)) out.push(p);
  }
  return out;
}
const proyectos = (claude) => { try { return fs.readdirSync(path.join(claude, 'projects')).map((p) => path.join(claude, 'projects', p)); } catch (_) { return []; } };

/**
 * Los renglones de un archivo, leídos por partes (`parte` bytes por vez): una transcripción de meses no entra entera en
 * memoria. Un renglón que cruza dos partes llega entero.
 */
function* renglones(file, { parte = 1024 * 1024 } = {}) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(parte);
    let resto = Buffer.alloc(0);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, parte, null);
      if (n <= 0) break;
      let trozo = Buffer.concat([resto, buf.subarray(0, n)]);
      let i;
      while ((i = trozo.indexOf(10)) >= 0) { yield trozo.toString('utf8', 0, i); trozo = trozo.subarray(i + 1); }
      resto = Buffer.from(trozo);
    }
    if (resto.length) yield resto.toString('utf8');
  } finally { fs.closeSync(fd); }
}

const huella = (s) => require('crypto').createHash('sha1').update(s).digest('hex').slice(0, 10);

/** Los ganchos de arranque del árbol: `[{ nombre, src }]` (su código, para reconocer qué aviso es de cuál). */
function ganchosDeArranque(harnessRoot) {
  let hooks = [];
  try { hooks = JSON.parse(fs.readFileSync(path.join(harnessRoot, 'scripts', 'setup', 'hooks-list.json'), 'utf8')).hooks || []; } catch (_) { hooks = []; }
  const out = [];
  for (const h of hooks) {
    if (!h || h.event !== 'SessionStart' || typeof h.spec !== 'string') continue;
    const spec = h.spec.split(' ')[0];
    let file = null;
    if (spec.startsWith('@tcg:')) file = path.join(harnessRoot, 'scripts', 'hooks', spec.slice(5));
    else if (/^@int:[a-z0-9-]+\/[\w./-]+$/.test(spec) && !spec.includes('..')) { const [n, ...r] = spec.slice(5).split('/'); file = path.join(harnessRoot, 'integrations', n, ...r); }
    if (!file) continue;
    try { const nombre = path.basename(file); if (!out.some((g) => g.nombre === nombre)) out.push({ nombre, src: fs.readFileSync(file, 'utf8') }); } catch (_) { /* no está */ }
  }
  return out;
}

/**
 * Los avisos de arranque. El texto de un aviso nunca sale de acá (su primer renglón puede traer una clave o una ruta
 * personal): cada uno se nombra por su gancho —el que tiene en su código las palabras del rótulo, una aproximación— o,
 * si ninguno las tiene, por una huella del rótulo.
 */
function avisos({ claude, harnessRoot, now, days, idleDays }) {
  const desdeCorto = now - days * DIA;
  const desdeLargo = now - idleDays * DIA;
  const arranques = new Set();
  const grupos = new Map();
  const vistosLargo = new Set();
  for (const proy of proyectos(claude)) {
    for (const f of archivos(proy, (n) => n.endsWith('.jsonl'))) {
      if (path.basename(path.dirname(f)) === 'memory') continue;
      try { if (fs.statSync(f).mtimeMs < desdeLargo) continue; } catch (_) { continue; }
      let lineas;
      try { lineas = renglones(f); } catch (_) { continue; }
      try {
        for (const l of lineas) {
          if (!l.includes(MARCA_DE_ARRANQUE)) continue;
          let d;
          try { d = JSON.parse(l); } catch (_) { continue; }
          const a = d && d.attachment;
          if (!a || a.hookEvent !== 'SessionStart') continue;
          const t = Date.parse(d.timestamp);
          const salida = limpio(a.stdout || a.content);
          if (!Number.isFinite(t) || t < desdeLargo) continue;
          if (salida) vistosLargo.add(rotulo(salida));
          if (t < desdeCorto) continue;
          const arranque = `${d.sessionId}|${a.toolUseID}`;
          arranques.add(arranque);
          if (!salida) continue;
          const r = rotulo(salida);
          const g = grupos.get(r) || { rotulo: r, arranques: new Set(), textos: new Map() };
          g.arranques.add(arranque);
          const norm = huella(conNumeros(salida));
          g.textos.set(norm, (g.textos.get(norm) || 0) + 1);
          grupos.set(r, g);
        }
      } catch (_) { /* un archivo que no se deja leer entero: lo leído cuenta */ }
    }
  }
  const ganchos = ganchosDeArranque(harnessRoot);
  const deQuien = (r) => { const m = palabras(r); return m ? (ganchos.find((g) => g.src.includes(m)) || {}).nombre || null : null; };
  const total = arranques.size;
  const lista = [...grupos.values()].map((g) => {
    const veces = g.arranques.size;
    const masComun = Math.max(...g.textos.values());
    const deTodos = total ? veces / total : 0;
    const igual = masComun / [...g.textos.values()].reduce((x, y) => x + y, 0);
    return { gancho: deQuien(g.rotulo), huella: huella(g.rotulo), veces, parte: Math.round(deTodos * 100), mismoTexto: Math.round(igual * 100), candidato: deTodos >= RUIDO && igual >= RUIDO ? 'da ruido' : null };
  }).sort((a, b) => b.veces - a.veces);
  // los ganchos de arranque que no hablaron en la ventana larga
  const marcas = [...vistosLargo].map(palabras).filter(Boolean);
  const mudos = ganchos.filter((g) => !marcas.some((m) => g.src.includes(m))).map((g) => g.nombre);
  return { arranques: total, grupos: lista, mudos };
}

/** El repo de un proyecto: el `cwd` que dicen sus transcripciones (el primero que se encuentra), o null. */
function repoDelProyecto(proy) {
  let lista = [];
  try { lista = fs.readdirSync(proy).filter((n) => n.endsWith('.jsonl')); } catch (_) { return null; }
  for (const n of lista) {
    let fd;
    try {
      fd = fs.openSync(path.join(proy, n), 'r');
      const buf = Buffer.alloc(64 * 1024);
      const leido = fs.readSync(fd, buf, 0, buf.length, 0);
      const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(buf.toString('utf8', 0, leido));
      if (m) return JSON.parse(`"${m[1]}"`);
    } catch (_) { /* el siguiente */ } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch (_) { /* nada */ } }
  }
  return null;
}

function memoria({ claude, harnessRoot }) {
  const out = [];
  for (const proy of proyectos(claude)) {
    const dir = path.join(proy, 'memory');
    if (!fs.existsSync(dir)) continue;
    // una nota nombra archivos del arnés o del repo de su proyecto (el privado, por ejemplo): vale cualquiera de los dos
    const repo = repoDelProyecto(proy);
    const raices = [harnessRoot, repo].filter(Boolean);
    let notas = [];
    try { notas = fs.readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'MEMORY.md'); } catch (_) { continue; }
    for (const n of notas) {
      const f = path.join(dir, n);
      let t;
      try { t = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
      const motivos = [];
      const faltan = new Set();
      // una ruta de ejemplo (`skills/.../x.js`, `x.test.sh`) no es un archivo
      const ejemplo = (r) => r.includes('...') || /^[a-z]\.[\w.]+$/.test(path.posix.basename(r));
      for (const m of t.matchAll(RUTA_NOMBRADA)) if (!ejemplo(m[1]) && !raices.some((r) => fs.existsSync(path.join(r, ...m[1].split('/'))))) faltan.add(m[1]);
      if (faltan.size) motivos.push(`nombra ${[...faltan].slice(0, 3).join(', ')}, que ya no existe en el arnés`);
      const cabeza = t.split('\n').slice(0, 8).join('\n');
      if (/\bRESUELT[OA]\b|\bRESOLVED\b/.test(cabeza)) motivos.push('marcada RESUELTO');
      // la nota por su repo y su nombre, sin la ruta de la casa
      if (motivos.length) out.push({ nota: `${repo ? path.basename(repo) : path.basename(proy)}/${n}`, motivo: motivos.join('; ') });
    }
  }
  return out;
}

function pruebas({ harnessRoot }) {
  const raices = [path.join(harnessRoot, 'scripts', 'tests'), path.join(harnessRoot, 'skills'), path.join(harnessRoot, 'integrations')];
  const porNombre = new Map();
  for (const raiz of raices) {
    for (const f of archivos(raiz, (n) => n.endsWith('.test.js'))) {
      const rel = path.relative(harnessRoot, f).split(path.sep).join('/');
      // los datos de prueba (fixtures/) no son pruebas del arnés
      if ((raiz !== raices[0] && !/\/tests\//.test(rel)) || /\/fixtures\//.test(rel)) continue;
      let t;
      try { t = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
      for (const m of t.matchAll(/\btest\(\s*(['"])((?:(?!\1)[^\\\n])+)\1/g)) {
        // un nombre corto o genérico («ok», «T1») no dice qué prueba, y un `test(` dentro de un texto no es una prueba
        const antes = t.slice(t.lastIndexOf('\n', m.index) + 1, m.index);
        if (m[2].length < 15 || !m[2].includes(' ') || m[2].includes('${') || /['"`]/.test(antes)) continue;
        const lugares = porNombre.get(m[2]) || [];
        lugares.push(rel);
        porNombre.set(m[2], lugares);
      }
    }
  }
  return [...porNombre].filter(([, l]) => l.length > 1).map(([nombre, l]) => ({ nombre, veces: l.length, archivos: [...new Set(l)] }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
}

/** El informe: `{ avisos, memoria, pruebas }`. `home`, `harnessRoot` y `now` se pasan en las pruebas. */
function scan({ home = os.homedir(), harnessRoot = path.resolve(__dirname, '..', '..'), now = Date.now(), days = 30, idleDays = 90 } = {}) {
  const { claudeDir } = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
  const claude = claudeDir(home);
  return { fecha: new Date(now).toISOString().slice(0, 10), days, idleDays, avisos: avisos({ claude, harnessRoot, now, days, idleDays }), memoria: memoria({ claude, harnessRoot }), pruebas: pruebas({ harnessRoot }) };
}

// una celda de tabla: primero la barra invertida (si no, «\|» quedaría como una invertida escapada y un corte de columna)
const celda = (s) => String(s).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, ' ');
function render(r) {
  const l = [`# Poda del mes — ${r.fecha}`, '',
    'Informe de sólo lectura: propone candidatos con el criterio con que se retiran las reglas de los revisores (no dispara, da ruido, otra lo cubre). **Nada sale solo: decide el dueño, uno por uno**, y lo retirado se anota con fecha y motivo.', '',
    `## Avisos de arranque (${r.avisos.arranques} arranques en ${r.days} días)`, ''];
  const ruido = r.avisos.grupos.filter((g) => g.candidato);
  if (ruido.length) {
    l.push('Dan ruido: salen en casi todos los arranques con el mismo texto.', '', '| Gancho | Arranques | Mismo texto |', '|---|---|---|');
    for (const g of ruido) l.push(`| ${celda(g.gancho || `sin gancho reconocido (huella ${g.huella})`)} | ${g.veces} (${g.parte} %) | ${g.mismoTexto} % |`);
  } else l.push('Ninguno da ruido.');
  l.push('', `No dispararon en ${r.idleDays} días: ${r.avisos.mudos.length ? r.avisos.mudos.join(', ') : 'ninguno'}.`, '',
    'Límite: el informe no copia el texto de los avisos; reconoce a qué gancho es cada uno buscando las palabras de su primer renglón en el código del gancho. Es aproximado: un gancho que calla a propósito (un barrido sin nada que barrer) o que arma su texto por partes también puede salir como que no disparó. Mirarlo antes de decidir.', '');
  l.push(`## Notas de memoria (${r.memoria.length})`, '');
  if (r.memoria.length) { l.push('| Nota | Por qué |', '|---|---|'); for (const m of r.memoria) l.push(`| ${celda(m.nota)} | ${celda(m.motivo)} |`); } else l.push('Ninguna.');
  l.push('', `## Pruebas repetidas (${r.pruebas.length})`, '');
  if (r.pruebas.length) { l.push('| Nombre | Dónde |', '|---|---|'); for (const p of r.pruebas) l.push(`| ${celda(p.nombre)} | ${celda(p.archivos.join(', '))}${p.veces > p.archivos.length ? ` (${p.veces} veces)` : ''} |`); } else l.push('Ninguna.');
  return `${l.join('\n')}\n`;
}

function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opt.json = true;
    else if (['--out', '--days', '--idle-days', '--harness', '--now'].includes(a) && argv[i + 1] !== undefined) opt[a.slice(2)] = argv[++i];
    else { process.stderr.write(`monthly-prune: no entiendo «${a}». Uso: --out <archivo> --json --days <n> --idle-days <n> --harness <árbol> --now <fecha>\n`); return 2; }
  }
  const num = (v, def) => (v === undefined ? def : Number(v));
  const days = num(opt.days, 30);
  const idleDays = num(opt['idle-days'], 90);
  const now = opt.now ? Date.parse(opt.now) : Date.now();
  if (![days, idleDays, now].every(Number.isFinite) || days < 1 || idleDays < days) { process.stderr.write('monthly-prune: --days y --idle-days son días (idle-days ≥ days) y --now una fecha\n'); return 2; }
  const r = scan({ harnessRoot: opt.harness ? path.resolve(opt.harness) : undefined, now, days, idleDays });
  if (opt.json) { process.stdout.write(`${JSON.stringify(r, null, 2)}\n`); return 0; }
  let out = opt.out;
  if (!out) {
    const { stateDir } = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
    out = path.join(stateDir(os.homedir()), 'monthly-prune', `poda-${r.fecha.slice(0, 7)}.md`);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, render(r));
  process.stdout.write(`poda del mes: ${r.avisos.grupos.filter((g) => g.candidato).length + r.avisos.mudos.length} aviso(s), ${r.memoria.length} nota(s), ${r.pruebas.length} prueba(s) candidatas · ${out}\n`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { scan, render, rotulo, renglones, celda };
