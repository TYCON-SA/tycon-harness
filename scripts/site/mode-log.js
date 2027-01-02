'use strict';
/**
 * mode-log.js — quién cambió qué en los modos de trabajo, y cuándo. Sale de la historia de git de team-repos.json en la
 * rama principal del repo del equipo: no hay un registro aparte. Las frases son las de «Revisar» (mode-changes.js).
 *
 * Quién. Un cambio del sitio termina su título con «— lo pide <correo>» (tabs/config.js), y ese título queda en el merge o
 * en el commit que trae. Sin esa marca es un cambio a mano, y quién es el autor de cada commit que tocó los modos, también
 * el de un merge que los cambió a mano al juntar. A ese repo lo escribe quien tiene permiso: esto informa, no controla.
 *
 *   readLog(git, { max })  { entries, cut } o { problem }. `git(args)` corre git en la copia: { status, stdout, stderr, error }.
 *                          `entries`: { when, who: [{ name, site }], before, after, fixed }, la más nueva primero; `after` null
 *                          si el archivo quedó ilegible, y `fixed` en el que lo arregla. `cut`: hay cambios más viejos que no
 *                          se miraron
 *   renderLog(log, o)      la lista en HTML. `o`: { idioma, modes: [{ id, key, name }], mode: un id o null, added }
 */
const CHANGES = require('./mode-changes.js');
const WM = require('../lib/work-modes.js');
const TX = require('./texts.js');
const W = require('./when.js');

const FILE = 'team-repos.json';
const MAX = 200;
// al final del título, con lo que le suma la plataforma: una reversión lo cita entre comillas y es de quien la hizo
const ASKED = /— lo pide ([^\s"]+@[^\s"]+)(?: \((?:aplicado por el sitio|#\d+)\))*$/;
// La diferencia trae el archivo entero, para no pedir cada versión aparte. Los datos de cada commit van separados por NUL,
// que git no admite en un título ni en un nombre, y el primero al principio del renglón, donde la diferencia pone siempre
// su signo: ningún texto ajeno se puede hacer pasar por otro commit, ni su «padre» por una opción de git
const LOG = ['log', '-p', '-U1000000', '--text', '--no-color', '--no-ext-diff', '--no-renames', '--format=%x00%H%x00%P%x00%cI%x00%an%x00%s%x00'];
// sin caracteres de control: el sitio marca con ellos las horas de una página (when.js)
const esc = (s) => String(s == null ? '' : s).replace(/\p{Cc}/gu, ' ').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** El archivo como quedó (`+`) o como estaba (`-`), sacado de su diferencia. Si no estaba, `{}`: valen los modos de fábrica. Null si no se lee. */
function docOf(patch, side = '+') {
  const lines = patch.slice(patch.search(/^@@ /m)).split('\n').slice(1).filter((l) => l[0] === ' ' || l[0] === side).map((l) => l.slice(1));
  if (!lines.length) return {};
  // el lado de antes de un merge con choques trae las dos versiones, con sus marcas: vale la de la rama, que va primero
  let theirs = false;
  const ours = (l) => { const mark = /^(?:<{7} |\|{7}|={7}$|>{7} )/.exec(l); if (mark) theirs = l[0] === '|' || l[0] === '='; return !mark && !theirs; };
  try { const doc = JSON.parse(lines.filter(side === '-' ? ours : () => true).join('\n').replace(/^﻿/, '')); return isObject(doc) ? doc : null; } catch { return null; }
}

/** ¿Este commit tocó los modos? Uno que deja el archivo ilegible, o lo arregla, también. */
function touchesModes({ patch }) {
  const [was, is] = [docOf(patch, '-'), docOf(patch)];
  return !was || !is || !same(was.work_modes, is.work_modes);
}

/** Quiénes hicieron estos commits, sin repetir. */
function whoOf(commits) {
  const all = commits.map(({ author, title }) => { const m = ASKED.exec(title); return m ? { name: m[1], site: true } : { name: author, site: false }; });
  return all.filter((x, i) => all.findIndex((y) => same(x, y)) === i);
}

async function readLog(git, { max = MAX } = {}) {
  const run = async (args) => {
    const r = await git(args);
    if (r.error || r.status !== 0) throw new Error(String(r.stderr || (r.error && r.error.message) || `git: ${r.status}`).trim().split('\n').pop());
    return r.stdout;
  };
  // del más viejo al más nuevo
  const history = async (...which) => (await run([...LOG, ...which, '--', FILE])).split(/(?:^|\n)\0/).slice(1).reverse()
    .map((x) => { const [sha, parents, when, author, title, ...patch] = x.split('\0'); return { sha, parents: parents.split(' '), when, author, title, patch: patch.join('\0') }; });
  try {
    // en una copia sin historia, el último cambio parecería haberlo hecho todo
    if ((await run(['rev-parse', '--is-shallow-repository'])).trim() !== 'false') return { problem: 'la copia no tiene la historia' };
    const all = await history('--first-parent', '-m', `-n${max}`, 'HEAD');
    const cut = all.length === max;
    // si el más viejo que se leyó no creó el archivo, hay más atrás: ése sólo dice de dónde se parte
    let last = all.length && !/\nnew file/.test(all[0].patch) ? docOf(all.shift().patch) : {};
    const entries = [];
    let broken = false;
    // uno que sólo cambió el permiso del archivo no trae su contenido
    for (const c of all.filter((x) => /^@@ /m.test(x.patch))) {
      const doc = docOf(c.patch);
      // si ése no se lee, se parte del primero que sí
      if (!last) { last = doc; continue; }
      // arreglarlo cuenta aunque los modos queden como estaban; guardarlo otra vez ilegible, no: ya lo estaba
      if (doc ? broken || !same(doc.work_modes, last.work_modes) : !broken) {
        // de lo que trae un merge, los commits que tocaron los modos: el resto pudo cambiar otra parte del archivo. De un
        // merge, `--remerge-diff` muestra sólo lo que se cambió a mano al juntar
        const brought = c.parents.length > 1 ? (await history('--remerge-diff', `${c.parents[0]}..${c.sha}`)).filter((x) => /^@@ /m.test(x.patch) && touchesModes(x)) : [];
        entries.unshift({ when: c.when, who: whoOf(brought.length ? brought : [c]), before: last, after: doc, fixed: broken });
      }
      broken = !doc;
      if (doc) last = doc;
    }
    return { entries, cut };
  } catch (e) { return { problem: e.message }; }
}

/** Los modos que un cambio tocó, por id, y los nombres de los que dejaron de estar. */
function touchedBy({ before, after }) {
  const [then, now] = [before, after].map((doc) => WM.readModes({ text: JSON.stringify(doc) }).all);
  const find = (list, id) => list.find((m) => m.id === id);
  return { ids: [...then, ...now].map((m) => m.id).filter((id) => !same(find(then, id), find(now, id))), gone: then.filter((m) => !find(now, m.id)).map((m) => m.name) };
}

function renderLog(log, { idioma, modes, mode = null, added = {} }) {
  const T = (k, v) => esc(TX.t(idioma, k, v));
  // sin nada, el sitio todavía no la leyó. El motivo de una falla puede nombrar rutas del servidor: va sólo a su registro
  if (!log || log.problem) return `<p class="ct-error">${T(log ? 'cambiosModos.sinLeer' : 'config.perfilBajando')}</p>`;
  const list = (lines) => `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
  const items = log.entries.map((x) => {
    const who = `<p><b>${x.who.map((w) => esc(w.name)).join(', ')}</b> · ${W.momento(x.when)}${x.who.every((w) => w.site) ? '' : ` · <span class="ct-chip">${T('cambiosModos.aMano')}</span>`}</p>`;
    // el archivo ilegible deja a todos los modos como de fábrica: sale también en la lista de uno, y su arreglo
    if (!x.after) return `<li class="card">${who}<p class="wm-bad">${T('cambiosModos.roto')}</p></li>`;
    const { ids, gone } = touchedBy(x);
    if (mode && !x.fixed && !ids.includes(mode)) return '';
    const { lines, removes } = CHANGES.describe(x.before, x.after, idioma, added);
    const rest = [...(x.fixed ? [TX.t(idioma, 'cambiosModos.arreglado')] : []), ...lines.slice(removes), ...gone.map((name) => TX.t(idioma, 'cambiosModos.yaNoEsta', { modo: name }))];
    // un cambio sin frase (un modo mal escrito, que no se usa) igual se muestra, con quién lo hizo
    if (!removes && !rest.length) rest.push(TX.t(idioma, 'cambiosModos.sinFrase'));
    return `<li class="card">${who}${removes ? `<div class="wm-removes"><h3>${T(removes > 1 ? 'editorModos.seSacan' : 'editorModos.seSaca')}</h3>${list(lines.slice(0, removes))}</div>` : ''}${rest.length ? list(rest) : ''}</li>`;
  }).join('');
  const tab = ({ id, key, name }) => `<a href="?${key ? `modo=${encodeURIComponent(key)}` : ''}"${id === mode ? ' aria-current="page"' : ''}>${esc(name)}</a>`;
  return `<nav class="wm-modos" aria-label="${T('editorModos.modos')}">${[{ id: null, name: TX.t(idioma, 'cambiosModos.todos') }, ...modes].map(tab).join('')}</nav>`
    + (items ? `<ol class="wm-log">${items}</ol>` : `<p class="wm-aviso card">${T('cambiosModos.ninguno')}</p>`)
    + `<p class="wm-nota">${T(log.cut ? 'cambiosModos.recortado' : 'cambiosModos.tarda', { n: MAX })}</p>`;
}

module.exports = { readLog, renderLog };
