#!/usr/bin/env node
'use strict';
/**
 * week-map.js — el mapa de la semana: quién abrió cada trabajo, quién lo retomó y qué siguió a qué (T-524).
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * La máquina ya anota lo necesario, pero en tres lugares que nadie cruza: lo que cada sesión dice que hace
 * (`doing.log`), las sesiones que adoptaron la ejecución de otra (`gates.log`, `adopt-session`) y las sesiones que abrió
 * la coordinadora (`coordination/launched.json`). La oficina y `/wip` muestran el momento; sin esto, saber quién
 * abrió un trabajo, quién lo retomó y qué siguió a qué obliga a leer los tres registros a mano.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * Lee esos tres registros dentro de la ventana (por omisión, los últimos 7 días) y arma:
 *   · por trabajo: quién lo abrió (la primera sesión que lo nombró), quién lo retomó después (otra sesión que lo nombró,
 *     o que adoptó su ejecución), qué trabajo vino justo antes en esas sesiones y qué otros nombra de pasada;
 *   · por sesión: quién la abrió (si la abrió la coordinadora) y sus trabajos en orden.
 * El trabajo de un renglón es la historia de su `storyPath`, si la trae; si no, el primer identificador del texto
 * (`T-524`, `R-13`, `8.341`). Los demás identificadores del mismo texto son menciones, no trabajo.
 * El nombre de una sesión: el que tiene viva en `<claude>/sessions/`, el que le dio la coordinadora al abrirla, el de su
 * carpeta de trabajo (`…--wt-Lechuza` → «Lechuza») o la carpeta del repo, en ese orden.
 *
 * Lo que NO hace, a propósito: no escribe nada, no frena nada, no adivina trabajos que nadie nombró.
 *
 * Uso:   node week-map.js [--days N | --since <fecha>] [--now <fecha>] [--json]
 * Salida: 0 armó el mapa · 2 no medido (sin `doing.log` o ilegible, o un argumento roto). «No medido» nunca sale 0.
 * Casos: scripts/tests/week-map.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const { stateDir, claudeDir } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const DAY = 24 * 60 * 60 * 1000;
const TASK_ID = /(?<![\p{L}\p{N}.#-])([A-Z]-\d+|\d+\.\d{1,3})(?![\p{L}\p{N}.-])/gu;
const STORY_FILE = /^(?:story-)?([A-Z]-\d+|\d+\.\d{1,3})(?=[-_.])/;

class NotMeasured extends Error {}

function readJsonLines(file, { required }) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (required) throw new NotMeasured(`no pude leer ${file} (${e.code || e.message})`);
    return [];
  }
  const rows = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* un renglón cortado no tira el resto */ }
  }
  return rows;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function liveNames(home) {
  const dir = path.join(claudeDir(home), 'sessions');
  const names = new Map();
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return names; }
  for (const f of files) {
    const s = readJson(path.join(dir, f), null);
    if (s && s.sessionId && s.name) names.set(s.sessionId, String(s.name));
  }
  return names;
}

const folderName = (repoPath) => {
  const p = String(repoPath || '').replace(/[\\/]+$/, '');
  if (!p) return null;
  const wt = p.match(/--wt-([^\\/]+)$/);
  return wt ? wt[1] : path.basename(p);
};

function taskOfStoryPath(storyPath) {
  if (!storyPath) return null;
  const m = path.basename(String(storyPath)).match(STORY_FILE);
  return m ? m[1] : null;
}

const idsIn = (text) => [...String(text || '').matchAll(TASK_ID)].map((m) => m[1]);

function buildMap({ home, now, since }) {
  const state = stateDir(home);
  const doing = readJsonLines(path.join(state, 'doing.log'), { required: true });
  const gates = readJsonLines(path.join(state, 'gates.log'), { required: false });
  const launchedRaw = readJson(path.join(state, 'coordination', 'launched.json'), []);
  const launched = Array.isArray(launchedRaw) ? launchedRaw : [];
  const live = liveNames(home);
  const inWindow = (ts) => { const t = Date.parse(ts); return Number.isFinite(t) && t >= since && t <= now; };

  const repoOf = new Map();
  for (const r of doing) if (r.sessionId && r.repoPath && !repoOf.has(r.sessionId)) repoOf.set(r.sessionId, r.repoPath);
  const launchedByCwd = new Map(launched.filter((l) => l && l.cwd).map((l) => [String(l.cwd).replace(/[\\/]+$/, ''), l]));
  const nameOf = (sid, repoPath) => {
    if (sid && live.has(sid)) return live.get(sid);
    const repo = repoPath || repoOf.get(sid);
    const l = repo && launchedByCwd.get(String(repo).replace(/[\\/]+$/, ''));
    if (l && l.name) return String(l.name);
    return folderName(repo) || (sid ? String(sid).slice(0, 8) : '—');
  };

  const sessions = new Map();
  const tasks = new Map();
  const sessionOf = (sid, repoPath) => {
    if (!sessions.has(sid)) {
      sessions.set(sid, { id: sid, nombre: nameOf(sid, repoPath), abiertaPor: null, trabajos: [], primera: null, ultima: null, carpeta: repoPath ? String(repoPath).replace(/[\\/]+$/, '') : null });
    }
    return sessions.get(sid);
  };
  const taskOf = (id) => {
    if (!tasks.has(id)) tasks.set(id, { id, abrio: null, retomaron: [], despuesDe: [], menciona: [] });
    return tasks.get(id);
  };
  const touch = (task, s, ts, como) => {
    if (!task.abrio) { task.abrio = { nombre: s.nombre, id: s.id, ts }; return; }
    if (task.abrio.id === s.id) return;
    const prev = task.retomaron.find((x) => x.id === s.id);
    if (prev) { if (como !== 'siguió') prev.como = como; return; }
    task.retomaron.push({ nombre: s.nombre, id: s.id, ts, como });
  };

  const events = [];
  for (const r of doing) {
    if (r.kind !== 'DOING_SET' || !r.sessionId || !inWindow(r.ts)) continue;
    const ids = idsIn(r.text);
    const main = taskOfStoryPath(r.storyPath) || ids[0];
    if (!main) continue;
    events.push({ ts: r.ts, sid: r.sessionId, repoPath: r.repoPath, main, mentions: ids.filter((x) => x !== main), como: 'siguió' });
  }
  for (const g of gates) {
    if (g.name !== 'adopt-session' || g.status !== 'ok' || !g.story || !g.a || !inWindow(g.ts)) continue;
    if (g.desde) {
      // la sesión de origen la abrió si nadie la nombró antes: va justo antes que la adopción y sólo cuenta para abrirla
      events.push({ ts: g.ts, sid: g.desde, repoPath: repoOf.get(g.desde) || null, main: String(g.story), mentions: [], como: 'siguió', origin: true });
    }
    events.push({ ts: g.ts, sid: g.a, repoPath: g.sessionId === g.a ? g.repoPath : (repoOf.get(g.a) || g.repoPath), main: String(g.story), mentions: [], como: 'adoptó la ejecución' });
  }
  events.sort((x, y) => (Date.parse(x.ts) - Date.parse(y.ts)) || ((y.origin ? 1 : 0) - (x.origin ? 1 : 0)));

  for (const e of events) {
    if (e.origin && tasks.has(e.main) && tasks.get(e.main).abrio) continue;
    const s = sessionOf(e.sid, e.repoPath);
    s.primera = s.primera || e.ts;
    s.ultima = e.ts;
    const t = taskOf(e.main);
    touch(t, s, e.ts, e.como);
    for (const m of e.mentions) if (!t.menciona.includes(m)) t.menciona.push(m);
    const last = s.trabajos[s.trabajos.length - 1];
    if (last !== e.main) {
      if (last && !s.trabajos.includes(e.main) && !t.despuesDe.includes(last)) t.despuesDe.push(last);
      if (!s.trabajos.includes(e.main)) s.trabajos.push(e.main);
    }
  }

  // la coordinadora abrió, en esa carpeta, la primera sesión que aparece después de abrirla: no las anteriores
  const all = [...sessions.values()];
  for (const l of launched) {
    if (!l || !l.cwd || !l.por || !Number.isFinite(Number(l.at))) continue;
    const cwd = String(l.cwd).replace(/[\\/]+$/, '');
    const first = all.filter((s) => s.carpeta === cwd && Date.parse(s.primera) >= Number(l.at))
      .sort((a, b) => Date.parse(a.primera) - Date.parse(b.primera))[0];
    if (first && !first.abiertaPor) first.abiertaPor = nameOf(l.por);
  }
  for (const s of all) delete s.carpeta;

  return {
    desde: new Date(since).toISOString(),
    hasta: new Date(now).toISOString(),
    sesiones: [...sessions.values()].sort((a, b) => Date.parse(a.primera) - Date.parse(b.primera)),
    trabajos: [...tasks.values()].sort((a, b) => Date.parse(a.abrio.ts) - Date.parse(b.abrio.ts)),
  };
}

const pad = (n) => String(n).padStart(2, '0');
const when = (ts) => { const d = new Date(ts); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function render(map) {
  const retomados = map.trabajos.filter((t) => t.retomaron.length).length;
  const out = [`Mapa de la semana (${when(map.desde)} a ${when(map.hasta)}): ${map.sesiones.length} sesiones, ${map.trabajos.length} trabajos, ${retomados} retomados por otra sesión.`];
  if (!map.trabajos.length) out.push('Ninguna sesión nombró un trabajo en la ventana.');
  else out.push('', 'Trabajos:');
  for (const t of map.trabajos) {
    const parts = [`abrió ${t.abrio.nombre} (${when(t.abrio.ts)})`];
    for (const r of t.retomaron) parts.push(`retomó ${r.nombre}${r.nombre === t.abrio.nombre ? ` [otra sesión, ${r.id.slice(0, 8)}]` : ''} (${when(r.ts)}${r.como === 'siguió' ? '' : `, ${r.como}`})`);
    if (t.despuesDe.length) parts.push(`después de ${t.despuesDe.join(', ')}`);
    if (t.menciona.length) parts.push(`nombra ${t.menciona.join(', ')}`);
    out.push(`  ${t.id} — ${parts.join(' · ')}`);
  }
  if (map.sesiones.length) out.push('', 'Sesiones:');
  for (const s of map.sesiones) {
    out.push(`  ${s.nombre}${s.abiertaPor ? ` (la abrió ${s.abiertaPor})` : ''}: ${s.trabajos.join(' → ')}`);
  }
  return out.join('\n');
}

function parseArgs(argv) {
  const o = { json: false, days: 7, since: null, now: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = argv[++i]; if (v === undefined) throw new NotMeasured(`${a} sin valor`); return v; };
    if (a === '--json') o.json = true;
    else if (a === '--days') { o.days = Number(val()); if (!(o.days > 0)) throw new NotMeasured('--days tiene que ser un número mayor que cero'); }
    else if (a === '--since') { o.since = Date.parse(val()); if (!Number.isFinite(o.since)) throw new NotMeasured('--since no es una fecha'); }
    else if (a === '--now') { o.now = Date.parse(val()); if (!Number.isFinite(o.now)) throw new NotMeasured('--now no es una fecha'); }
    else if (a === '-h' || a === '--help') o.help = true;
    else throw new NotMeasured(`no conozco el argumento ${a}`);
  }
  return o;
}

function main(argv) {
  let o;
  try {
    o = parseArgs(argv);
    if (o.help) { process.stdout.write('Uso: node week-map.js [--days N | --since <fecha>] [--now <fecha>] [--json]\n'); return 0; }
    const now = o.now ?? Date.now();
    const map = buildMap({ home: os.homedir(), now, since: o.since ?? now - o.days * DAY });
    process.stdout.write(o.json ? `${JSON.stringify(map, null, 2)}\n` : `${render(map)}\n`);
    return 0;
  } catch (e) {
    if (!(e instanceof NotMeasured)) throw e;
    const msg = `no medido: ${e.message}`;
    process.stdout.write(o && o.json ? `${JSON.stringify({ noMedido: e.message })}\n` : `${msg}\n`);
    return 2;
  }
}

module.exports = { buildMap, render };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
