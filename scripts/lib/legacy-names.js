#!/usr/bin/env node
'use strict';
// legacy-names.js — cambiar la raíz de lo que una máquina registró del arnés
//
// POR QUÉ EXISTE: una máquina escribe la ruta del arnés en archivos que no son del arnés: los hooks y permisos de Claude
// Code, los hooks y la configuración de Codex, los hooks globales de git, los LaunchAgents y los comandos propios de la
// persona. Cuando la carpeta del arnés cambia de lugar, esas rutas quedan apuntando a la de antes. Esta biblioteca las
// pasa a la nueva (`rerootMachine`) y cuenta cuántas quedan por la de antes (`countRegistered`).
//
// La usan `harness.js relocate`, canonical-path.js y la subida de corridas. Viaja también a la copia del freno de
// producción en /opt/tycon, que la instala junto con las otras piezas.
//
// A mano:
//   node scripts/lib/legacy-names.js --migrate-machine --reroot <de> <a> [--check] [--json] [--only-existing] [--home <dir>]
// Guía: guides/maintaining/english-names.md

const fs = require('fs');
const os = require('os');
const path = require('path');
// la carpeta del estado la sabe scripts/setup/harness/tycon-home.js, al lado en el repo y en /opt/tycon/setup/harness/
// por el instalador del freno; una copia de esta biblioteca sola usa la de siempre
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
// Los tipos de nombre y la regla de rutas de un mapa de renombres. El instalador valida con ellos, desde la versión que
// va a quedar, el mapa que trae la capa de un equipo (scripts/setup/harness/team.js, renamesProblems).
const KINDS = ['file', 'folder', 'option', 'subcommand', 'value', 'env', 'key', 'config-file', 'state-file'];
const REROOT_USAGE = 'uso: node scripts/lib/legacy-names.js --migrate-machine --reroot <de> <a> [--check] [--json] [--only-existing] [--home <dir>]';

class LegacyNamesError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LegacyNamesError';
  }
}

const PATH_CHARS = /^[A-Za-z0-9._/-]+$/;
/**
 * Por qué una ruta del mapa no sirve (null si sirve): relativa a la raíz del repo (o `~/…` en config-file y state-file),
 * sin segmentos vacíos, `.` ni `..`, y sólo con letras, dígitos, `.`, `_`, `-` y `/`.
 */
function pathProblem(p, kind) {
  if (typeof p !== 'string' || !p) return 'vacía';
  let rel = p;
  if (kind === 'config-file' || kind === 'state-file') {
    if (rel.startsWith('~/')) rel = rel.slice(2);
  }
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) return 'es absoluta (va relativa a la raíz del repo)';
  if (!PATH_CHARS.test(rel)) return 'tiene caracteres que no son de ruta (van letras, dígitos, «.», «_», «-» y «/»)';
  const segs = rel.split('/');
  if (segs.some((s) => s === '')) return 'tiene un segmento vacío (barra al final o doble)';
  if (segs.some((s) => s === '.' || s === '..')) return 'tiene un segmento «.» o «..»';
  return null;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// sólo «no existe» es un «no»: un permiso o un disco que falla es «no pude mirar», y se dice
const NO_EXISTE = new Set(['ENOENT', 'ENOTDIR']);
function writeAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, text);
    try { fs.chmodSync(tmp, fs.statSync(file).mode & 0o777); } catch { /* nuevo */ }
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* no llegó a crearse */ }
    throw e;
  }
}
function realHome() {
  try { return os.userInfo().homedir || null; } catch { return null; }
}

// ── --reroot: cambiar la raíz de lo escrito en la máquina ───────────────────────────────────────────────────────────
// El lugar del arnés se llama como el repo público (place.js) y el nombre viejo sigue resolviendo. Lo que una máquina
// registró por el nombre viejo sigue andando, pero el día que el viejo se retire se rompe: `--reroot <de> <a>` lo pasa a
// la raíz nueva. Lo usa `harness.js relocate` (a mano,
// <viejo> → <lugar>) y se reusa con `--only-existing`. `doctor` cuenta con la MISMA expresión
// (`countRegistered`). Las reglas que no se negocian:
//   · NO resuelve enlaces: trabaja con las formas ESCRITAS de `<de>` (placeForms). Si siguiera el enlace, reescribiría
//     también los hooks registrados por la ruta real del clon.
//   · compara la ruta completa: `<de>` seguido de fin de ruta o de un separador; `<de>-viejo/…` no se toca.
//   · en los hooks (y en todo lo demás) reescribe; en `permissions.*` AGREGA la forma nueva al lado de la vieja: un
//     permiso es un patrón contra el comando que escribe otro, y mientras algún texto mande el nombre viejo, sacar la
//     forma vieja vuelve a preguntar. El retiro del nombre viejo saca la vieja.
//   · un hook reescrito que ya estaba por la ruta real del clon (o por el lugar) se va: queda el de antes, y se dice uno
//     por uno; dos reescritos que quedan iguales quedan una vez. Nunca agrega un `$`: cada forma se reescribe en la suya.
/** Las formas escritas de una carpeta, con su tipo (el tipo empareja la forma de `<de>` con la de `<a>`). */
function placeFormKinds(dir, home, platform = process.platform) {
  const win = platform === 'win32';
  const out = [];
  const add = (kind, text) => { if (text && !out.some((f) => f.kind === kind)) out.push({ kind, text }); };
  const clean = (p) => {
    let s = String(p || '');
    if (win) s = s.replace(/\//g, '\\');
    while (s.length > 1 && /[\\/]$/.test(s) && !/^[A-Za-z]:\\$/.test(s)) s = s.slice(0, -1);
    return s;
  };
  const d = clean(dir);
  if (!d) return out;
  add('abs', d);
  if (win) {
    add('abs-slash', d.replace(/\\/g, '/'));
    const m = /^([A-Za-z]):(.*)$/.exec(d);
    if (m) {
      const up = m[1].toUpperCase(); const lo = m[1].toLowerCase(); const rest = m[2];
      add('abs-upper', `${up}:${rest}`); add('abs-upper-slash', `${up}:${rest.replace(/\\/g, '/')}`);
      add('abs-lower', `${lo}:${rest}`); add('abs-lower-slash', `${lo}:${rest.replace(/\\/g, '/')}`);
      add('gitbash', `/${lo}${rest.replace(/\\/g, '/')}`);
    }
  }
  const h = home ? clean(home) : '';
  const sep = win ? '\\' : '/';
  const same = (a, b) => (win ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (h && d.length > h.length && same(d.slice(0, h.length), h) && d[h.length] === sep) {
    const rel = d.slice(h.length + 1);
    const relSlash = rel.split(sep).join('/');
    add('tilde', `~/${relSlash}`); add('home', `$HOME/${relSlash}`); add('home-braces', `\${HOME}/${relSlash}`);
    if (win) {
      const relBack = rel.split('/').join('\\');
      add('userprofile', `%USERPROFILE%\\${relBack}`); add('env-userprofile', `$env:USERPROFILE\\${relBack}`);
      add('userprofile-slash', `%USERPROFILE%/${relSlash}`); add('tilde-back', `~\\${relBack}`);
    }
  }
  // las `\` escapadas como `\\` (TOML, un plist o un JSON leído como texto)
  for (const f of out.slice()) if (f.text.includes('\\')) add(`${f.kind}-esc`, f.text.replace(/\\/g, '\\\\'));
  return out;
}
/** Todas las formas escritas de `dir` (sin resolver enlaces), de la más larga a la más corta. */
function placeForms(dir, home, platform = process.platform) {
  return [...new Set(placeFormKinds(dir, home, platform).map((f) => f.text))].sort((a, b) => b.length - a.length);
}
// el borde de una ruta: delante, nada que pueda ser parte de un nombre (una `/` sí: los permisos escriben `//…`); atrás,
// fin de ruta o un separador (nunca otra letra: `<de>-viejo` no es `<de>`)
const REROOT_BEFORE = '(?<![\\w.~-])';
const REROOT_AFTER = '(?![\\w.@+~-])';
// en Windows una ruta no distingue mayúsculas (como `samePath`): la expresión tampoco, y el reemplazo se busca en minúscula
const winKey = (platform) => (platform === 'win32' ? (x) => String(x).toLowerCase() : (x) => x);
// Las formas que empiezan con `$`, `%` o `~` llevan un borde delante más corto: en `${VAR:-$HOME/…}` el `-` va pegado
// (el pre-commit global de git se escribe así), y lo único que no puede ir delante es una
// letra o un dígito (`x~/…` no es la HOME).
function formsRegex(forms, platform = process.platform) {
  const sorted = [...forms].sort((a, b) => b.length - a.length);
  const lead = sorted.filter((f) => /^[$%~]/.test(f)); const plain = sorted.filter((f) => !/^[$%~]/.test(f));
  const alt = [];
  if (lead.length) alt.push(`(?<![\\w])(?:${lead.map(escapeRe).join('|')})`);
  if (plain.length) alt.push(`${REROOT_BEFORE}(?:${plain.map(escapeRe).join('|')})`);
  return new RegExp(`(?:${alt.join('|')})${REROOT_AFTER}`, platform === 'win32' ? 'gi' : 'g');
}
/** Los pares [forma de <de>, la misma forma de <a>] y la expresión que los encuentra. */
function rerootRule({ from, to, home, platform = process.platform, keep = null }) {
  const T = new Map(placeFormKinds(to, home, platform).map((f) => [f.kind, f.text]));
  const key = winKey(platform);
  const map = new Map();
  const forms = [];
  for (const f of placeFormKinds(from, home, platform)) {
    const t = T.get(f.kind);
    if (t && !map.has(key(f.text))) { map.set(key(f.text), t); forms.push(f.text); }
  }
  forms.sort((a, b) => b.length - a.length);
  return { map, key, re: forms.length ? formsRegex(forms, platform) : null, keep };
}
/** Reescribe `<de>` → `<a>` en un texto, cada forma en la suya. `rule` es un `rerootRule` o sus parámetros. */
function rerootText(text, ruleOrOpts) {
  const rule = ruleOrOpts && ruleOrOpts.map instanceof Map ? ruleOrOpts : rerootRule(ruleOrOpts);
  if (!rule.re) return { text, n: 0 };
  let n = 0;
  const out = String(text).replace(rule.re, (m, offset, str) => {
    if (rule.keep && rule.keep(str.slice(offset + m.length))) return m;
    n++;
    return rule.map.get(rule.key ? rule.key(m) : m);
  });
  return { text: out, n };
}
/** Lo que sigue a `<de>` en un texto, como ruta relativa (`/scripts/x.js` → `scripts/x.js`); '' si va pelado. */
function restOfPath(after) {
  const m = /^(?:\\\\|[\\/])[^\s"'<>|;,)\]`]*/.exec(after);
  if (!m) return '';
  return m[0].replace(/\\\\/g, '/').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}
const expandTilde = (p, home) => (typeof p === 'string' && /^~(?=$|[\\/])/.test(p) ? path.join(home, p.slice(1)) : p);

/**
 * Los archivos de la máquina que mira `--reroot` (y `doctor`), con un nombre que no lleva la carpeta de la persona.
 * Una carpeta que no se puede listar (sin permiso, un disco que falla) no es una carpeta vacía: va en la lista como
 * `{ file, label, type: 'folder', unreadable: <código> }`, y quien recorre la lista lo dice en sus notas en lugar de
 * dar por mirado lo que tiene adentro. Sólo una carpeta que no existe cuenta como «no hay». De los comandos se miran
 * también las subcarpetas, y el nombre de cada uno lleva la suya (`commands/<subcarpeta>/<archivo>`).
 */
function rerootFiles({ home, env = process.env, tree = null }) {
  const settings = env.TYCON_SETTINGS_PATH || path.join(home, '.claude', 'settings.json');
  const out = [
    { file: settings, label: 'settings.json', type: 'claude' },
    { file: path.join(path.dirname(settings), 'settings.local.json'), label: 'settings.local.json', type: 'claude' },
  ];
  const codex = env.CODEX_HOME || path.join(home, '.codex');
  out.push({ file: path.join(codex, 'hooks.json'), label: 'codex/hooks.json', type: 'json' });
  out.push({ file: path.join(codex, 'config.toml'), label: 'codex/config.toml', type: 'text' });
  // Una COPIA que el arnés gestiona no es un registro: el pre-commit y el
  // post-commit globales son copias de scripts/hooks/git-{pre,post}-commit-global.sh y los comandos de barra que trae el
  // árbol, copias de <árbol>/commands/. Nombran la ruta vieja si su fuente la nombra, las pone al día el instalador, y
  // reescribirlas no sirve (la próxima copia las pisa). Con su fuente en el árbol no se cuentan ni se reescriben.
  const source = (rel) => (tree ? fs.existsSync(path.join(tree, rel)) : false);
  const git = env.TYCON_GIT_HOOKS_DIR || path.join(home, '.git-hooks');
  const gitSource = { 'pre-commit': 'scripts/hooks/git-pre-commit-global.sh', 'post-commit': 'scripts/hooks/git-post-commit-global.sh' };
  for (const n of ['pre-commit', 'post-commit', 'pre-push']) {
    for (const f of [n, `${n}.local`]) {
      if (f === n && gitSource[n] && source(gitSource[n])) continue;
      out.push({ file: path.join(git, f), label: `git-hooks/${f}`, type: 'text' });
    }
  }
  const list = (dir, label, ext) => {
    try { return fs.readdirSync(dir).filter((f) => f.endsWith(ext)).sort(); } catch (e) {
      if (!NO_EXISTE.has(e && e.code)) out.push({ file: dir, label, type: 'folder', unreadable: (e && e.code) || 'error' });
      return [];
    }
  };
  const agents = env.TYCON_LAUNCHAGENTS_DIR || path.join(home, 'Library', 'LaunchAgents');
  for (const n of list(agents, 'LaunchAgents', '.plist')) out.push({ file: path.join(agents, n), label: `LaunchAgents/${n}`, type: 'plist' });
  // los comandos de barra PROPIOS de la persona (los que trae el árbol son copias gestionadas: arriba), con los de sus
  // subcarpetas, que Claude Code también carga. Un enlace a una carpeta se sigue, y cada carpeta real se recorre una vez
  // (un enlace que vuelve hacia arriba no da vueltas). Primero los archivos de una carpeta, después sus subcarpetas.
  // El instalador copia sólo los de la raíz: adentro de una subcarpeta no hay copias gestionadas, todo es de la persona.
  // La carpeta de git y la de dependencias de una subcarpeta enlazada a un repo no son comandos: no se entra
  const NOT_COMMANDS = new Set(['.git', 'node_modules']);
  const seen = new Set();
  const walk = (dir, rel) => {
    let key = dir;
    try { key = fs.realpathSync(dir); } catch (_) { /* no existe o no se llega: lo dice el listado de abajo */ }
    if (seen.has(key)) return;
    seen.add(key);
    const unreadable = (file, label, e) => out.push({ file, label, type: 'folder', unreadable: (e && e.code) || 'error' });
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0))); } catch (e) {
      if (!NO_EXISTE.has(e && e.code)) unreadable(dir, rel.join('/'), e);
      return;
    }
    const folders = [];
    for (const it of items) {
      const file = path.join(dir, it.name);
      let folder = it.isDirectory();
      if (!folder && it.isSymbolicLink()) {
        try { folder = fs.statSync(file).isDirectory(); } catch (e) {
          // un enlace que se apunta a sí mismo no tiene nada detrás, se llame como se llame
          if ((e && e.code) === 'ELOOP') continue;
          // uno que no se pudo seguir y no es un comando: lo que haya detrás quedó sin mirar (uno colgado no tiene nada)
          if (!NO_EXISTE.has(e && e.code) && !it.name.endsWith('.md')) { unreadable(file, [...rel, it.name].join('/'), e); continue; }
        }
      }
      if (folder) { if (!NOT_COMMANDS.has(it.name)) folders.push(it.name); continue; }
      if (it.name.endsWith('.md') && !(rel.length === 1 && source(path.join(...rel, it.name)))) out.push({ file, label: [...rel, it.name].join('/'), type: 'text' });
    }
    for (const n of folders) walk(path.join(dir, n), [...rel, n]);
  };
  walk(path.join(home, '.claude', 'commands'), ['commands']);
  return out;
}
const isBinaryPlist = (buf) => buf.subarray(0, 6).toString('latin1') === 'bplist' || buf.includes(0);
// como `normMatcher` de managed.js: vacío y «*» son lo mismo, y `|` o `,` separan
const matcherKey = (g) => String((g && g.matcher) || '').split(/[|,]/).map((x) => x.trim()).filter((x) => x && x !== '*').sort().join('|');
/** Para comparar hooks: cada forma de `<a>` y de su ruta real, llevada a la ruta real. */
function rerootNormalizer(to, realTo, home, platform) {
  const forms = [...new Set([...placeForms(to, home, platform), ...placeForms(realTo, home, platform)])].sort((a, b) => b.length - a.length);
  const re = forms.length ? formsRegex(forms, platform) : null;
  return (s) => {
    const x = re ? String(s).replace(re, realTo) : String(s);
    return platform === 'win32' ? x.replace(/\//g, '\\').toLowerCase() : x;
  };
}
/**
 * Reescribe los hooks de un settings parseado y saca los gemelos: un hook reescrito que ya estaba (por la ruta real, por
 * el lugar o por otra forma no reescrita) se va; dos reescritos iguales quedan uno. Devuelve { n, dropped }.
 */
function rerootHooks(data, rule, norm) {
  const dropped = [];
  let n = 0;
  const hooks = data && data.hooks;
  if (!hooks || typeof hooks !== 'object') return { n, dropped };
  for (const ev of Object.keys(hooks)) {
    if (!Array.isArray(hooks[ev])) continue;
    const changed = new Set();
    for (const g of hooks[ev]) {
      for (const h of (g && Array.isArray(g.hooks) ? g.hooks : [])) {
        if (!h || typeof h.command !== 'string') continue;
        const r = rerootText(h.command, rule);
        if (r.n) { n += r.n; h.command = r.text; changed.add(h); }
      }
    }
    if (!changed.size) continue;
    // las comillas no cambian qué corre: `node /x` y `node "/x"` son el mismo hook
    const key = (g, h) => `${matcherKey(g)}\0${norm(h.command).replace(/["']/g, '')}`;
    const plain = new Set();
    for (const g of hooks[ev]) for (const h of (g && Array.isArray(g.hooks) ? g.hooks : [])) if (h && typeof h.command === 'string' && !changed.has(h)) plain.add(key(g, h));
    const seen = new Set();
    hooks[ev] = hooks[ev].map((g) => {
      if (!g || !Array.isArray(g.hooks)) return g;
      const kept = g.hooks.filter((h) => {
        if (!changed.has(h)) return true;
        const k = key(g, h);
        if (plain.has(k)) { dropped.push({ event: ev, command: h.command, why: 'twin' }); return false; }
        if (seen.has(k)) { dropped.push({ event: ev, command: h.command, why: 'repeated' }); return false; }
        seen.add(k);
        return true;
      });
      return kept.length === g.hooks.length ? g : { ...g, hooks: kept };
    }).filter((g) => !(g && Array.isArray(g.hooks) && g.hooks.length === 0));
  }
  return { n, dropped };
}
/** En permissions.{allow,ask,deny}: al lado de cada permiso por `<de>`, la forma nueva (si no estaba). Devuelve cuántas agregó. */
function rerootPermissions(data, rule) {
  const perms = data && data.permissions;
  let added = 0;
  if (!perms || typeof perms !== 'object') return added;
  for (const k of ['allow', 'ask', 'deny']) {
    if (!Array.isArray(perms[k])) continue;
    const all = new Set(perms[k].filter((x) => typeof x === 'string'));
    const out = [];
    for (const p of perms[k]) {
      out.push(p);
      if (typeof p !== 'string') continue;
      const r = rerootText(p, rule);
      if (r.n && r.text !== p && !all.has(r.text)) { out.push(r.text); all.add(r.text); added++; }
    }
    perms[k] = out;
  }
  return added;
}
/** Reescribe todas las cadenas de un objeto salvo `skip` (claves de primer nivel). */
function rerootStrings(v, rule, skip = []) {
  let n = 0;
  const walk = (x, top) => {
    if (typeof x === 'string') { const r = rerootText(x, rule); n += r.n; return r.text; }
    if (Array.isArray(x)) return x.map((y) => walk(y, false));
    if (x && typeof x === 'object') { for (const k of Object.keys(x)) if (!(top && skip.includes(k))) x[k] = walk(x[k], false); return x; }
    return x;
  };
  const out = walk(v, true);
  return { value: out, n };
}
function findPlutil(env) {
  if (env.PLUTIL_BIN) return fs.existsSync(env.PLUTIL_BIN) ? env.PLUTIL_BIN : null;
  for (const d of String(env.PATH || '').split(path.delimiter)) {
    const f = path.join(d, 'plutil');
    try { fs.accessSync(f, fs.constants.X_OK); return f; } catch { /* no está acá */ }
  }
  return null;
}

/**
 * `--reroot <de> <a>`: la raíz de lo escrito en la máquina, de `<de>` a `<a>`. `check`: cuenta y no escribe.
 * `onlyExisting`: reescribe una ruta sólo si existe bajo `<a>`. `only`: los nombres (`label` de `rerootFiles`) de los
 * archivos que se miran; sin él, todos. `keepBare`: no reescribe una mención de `<de>` pelado (la carpeta entera, sin
 * un archivo adentro): `rm -rf <enlace>` y `rm -rf <carpeta>` no son lo mismo. Devuelve
 * { rerooted, files: [{ path, label, rerooted, permissions_added, dropped, note }], notes, dropped }. Tira un
 * LegacyNamesError con `exitCode = 1` si `<a>` no resuelve a una carpeta (y entonces no escribió nada).
 */
function rerootMachine(opts = {}) {
  const home = opts.home || os.homedir();
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const from = expandTilde(opts.from, home);
  const to = expandTilde(opts.to, home);
  let realTo;
  try {
    if (!fs.statSync(to).isDirectory()) throw new Error('no es una carpeta');
    realTo = fs.realpathSync(to);
  } catch (e) {
    throw Object.assign(new LegacyNamesError(`--reroot: ${to} no resuelve a una carpeta (${(e && e.code) || (e && e.message) || e}) — no toqué nada`), { exitCode: 1 });
  }
  const keepMissing = opts.onlyExisting ? (after) => { const rel = restOfPath(after); return rel !== '' && !fs.existsSync(path.join(realTo, rel)); } : null;
  const keepBare = opts.keepBare ? (after) => restOfPath(after) === '' : null;
  const keep = keepMissing || keepBare ? (after) => Boolean((keepMissing && keepMissing(after)) || (keepBare && keepBare(after))) : null;
  const rule = rerootRule({ from, to, home, platform, keep });
  const norm = rerootNormalizer(to, realTo, home, platform);
  const res = { rerooted: 0, files: [], notes: [], dropped: [] };
  const why = (e) => (e && e.code) || (e && e.message) || e;
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '');
  // un plist no se respalda al lado: launchd podría cargar el respaldo como un segundo trabajo con la ruta vieja
  const plistBak = path.join(stateDirOf(home), 'reroot-bak');
  const bakOf = (file) => (path.extname(file) === '.plist' ? path.join(plistBak, `${path.basename(file)}.bak-reroot-${stamp}`) : `${file}.bak-reroot-${stamp}`);
  // un respaldo nunca pisa a otro (dos corridas en el mismo segundo): el primero guarda el original
  const made = new Map();
  const backup = (file) => {
    if (path.extname(file) === '.plist') fs.mkdirSync(plistBak, { recursive: true });
    for (let i = 0; i < 100; i++) {
      const cand = i ? `${bakOf(file)}-${i}` : bakOf(file);
      try { fs.copyFileSync(file, cand, fs.constants.COPYFILE_EXCL); made.set(file, cand); return; } catch (e) { if (!(e && e.code === 'EEXIST')) throw e; }
    }
    throw new Error('sin nombre libre para el respaldo');
  };
  const record = (entry, n, extra = {}) => {
    const f = { path: entry.file, label: entry.label, rerooted: n, ...extra };
    res.files.push(f);
    res.rerooted += n;
    if (f.dropped) res.dropped.push(...f.dropped.map((d) => ({ ...d, label: entry.label })));
    return f;
  };
  const write = (entry, text) => {
    if (opts.check) return true;
    try { backup(entry.file); } catch (e) { res.notes.push(`${entry.label} (${entry.file}): no pude respaldarlo (${why(e)}) — no lo toqué; sigue por el nombre viejo, que resuelve`); return false; }
    try { writeAtomic(entry.file, text); } catch (e) {
      // el archivo quedó como estaba: su respaldo no sirve, y uno por corrida se acumularía
      try { if (made.has(entry.file)) fs.unlinkSync(made.get(entry.file)); } catch (_) { /* queda: no cambia nada */ }
      res.notes.push(`${entry.label} (${entry.file}): no pude reescribirlo (${why(e)}) — sigue por el nombre viejo, que resuelve`); return false;
    }
    return true;
  };
  const launchctl = env.LAUNCHCTL_BIN || null;
  const isRealHome = realHome() && path.resolve(realHome()) === path.resolve(home);
  const { spawnSync } = require('child_process');
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  const only = Array.isArray(opts.only) ? new Set(opts.only) : null;
  for (const entry of rerootFiles({ home, env, tree: realTo }).filter((x) => !only || only.has(x.label))) {
    if (entry.unreadable) { res.notes.push(`${entry.label} (${entry.file}): no pude listar la carpeta (${entry.unreadable}) — no miré ni toqué lo que tiene adentro`); continue; }
    let buf;
    try { buf = fs.readFileSync(entry.file); } catch (e) {
      if (!NO_EXISTE.has(e && e.code)) res.notes.push(`${entry.label} (${entry.file}): no pude leerlo (${why(e)}) — no lo toqué`);
      continue;
    }
    if (entry.type === 'claude' || entry.type === 'json') {
      let data;
      try { data = JSON.parse(buf.toString('utf8').replace(/^﻿/, '')); } catch (e) { res.notes.push(`${entry.label} (${entry.file}) no parsea (${e.message}): no lo toqué`); continue; }
      const hk = rerootHooks(data, rule, norm);
      const added = entry.type === 'claude' ? rerootPermissions(data, rule) : 0;
      // lo demás —también lo que un hook lleva fuera de `command`—; los `command` ya no nombran `<de>`
      const rest = rerootStrings(data, rule, entry.type === 'claude' ? ['permissions'] : []);
      const n = hk.n + added + rest.n;
      if (!n) continue;
      if (write(entry, `${JSON.stringify(rest.value, null, 2)}\n`)) record(entry, n, { permissions_added: added, dropped: hk.dropped });
      continue;
    }
    if (entry.type === 'text') {
      if (buf.includes(0)) continue;
      const r = rerootText(buf.toString('utf8'), rule);
      if (r.n && write(entry, r.text)) record(entry, r.n);
      continue;
    }
    // un LaunchAgent
    let text = buf.toString('utf8');
    if (isBinaryPlist(buf)) {
      const n = rerootText(buf.toString('latin1'), rule).n;
      if (!n) continue;
      if (opts.check) { record(entry, n, { note: 'plist binario: se convierte con plutil -convert xml1 antes de reescribirlo' }); continue; }
      const plutil = findPlutil(env);
      if (!plutil) { res.notes.push(`${entry.label}: plist binario con el nombre viejo y sin plutil — no lo toqué (reescribirlo como texto lo corrompe); convertilo con plutil -convert xml1 y volvé a correrlo`); continue; }
      try { backup(entry.file); } catch (e) { res.notes.push(`${entry.label} (${entry.file}): no pude respaldarlo (${why(e)}) — no lo toqué`); continue; }
      const c = spawnSync(plutil, ['-convert', 'xml1', entry.file], { windowsHide: true, stdio: 'ignore' });
      let after = null;
      try { after = fs.readFileSync(entry.file); } catch { after = null; }
      if (c.status !== 0 || !after || isBinaryPlist(after)) {
        try { fs.copyFileSync(bakOf(entry.file), entry.file); } catch { /* quedó como lo dejó plutil */ }
        res.notes.push(`${entry.label}: plutil no lo pudo convertir (salió ${c.status}) — lo dejé como estaba`);
        continue;
      }
      text = after.toString('utf8');
      const r = rerootText(text, rule);
      try { writeAtomic(entry.file, r.text); } catch (e) { res.notes.push(`${entry.label}: convertido a XML pero no pude reescribirlo (${why(e)})`); continue; }
      record(entry, r.n, { note: 'plist binario convertido a XML con plutil' });
    } else {
      const r = rerootText(text, rule);
      if (!r.n || !write(entry, r.text)) continue;
      record(entry, r.n);
    }
    if (opts.check) continue;
    // recargarlo SÓLO si estaba cargado, y nunca con una HOME que no es la real sin un LAUNCHCTL_BIN de prueba
    const label = (/<key>Label<\/key>\s*<string>([^<]+)<\/string>/.exec(text) || [])[1];
    if (!label) continue;
    const bin = launchctl || (isRealHome ? 'launchctl' : null);
    if (!bin) { res.notes.push(`${entry.label}: reescrito; no toqué launchd (la HOME no es la real y no hay LAUNCHCTL_BIN)`); continue; }
    if (spawnSync(bin, ['print', `gui/${uid}/${label}`], { windowsHide: true, stdio: 'ignore' }).status !== 0) continue;
    spawnSync(bin, ['bootout', `gui/${uid}/${label}`], { windowsHide: true, stdio: 'ignore' });
    const boot = spawnSync(bin, ['bootstrap', `gui/${uid}`, entry.file], { windowsHide: true, stdio: 'ignore' });
    if (boot.status !== 0) res.notes.push(`${label}: no pude volver a cargarlo (launchctl bootstrap salió ${boot.status}) — cargalo a mano: launchctl bootstrap gui/${uid} ${entry.file}`);
    else res.notes.push(`${label}: recargado en launchd (si estaba corriendo, se cortó y vuelve a correr en su próximo turno)`);
  }
  return res;
}

/**
 * Cuánto queda registrado por `<de>` en la máquina, archivo por archivo, con la MISMA expresión que `--reroot`: lo que
 * cuenta `doctor` y lo que sube al buzón. Sólo lee. `extra`: [{ file, label }] de texto (CLAUDE.md, que muda `relocate`).
 * Devuelve { total, files: [{ file: <label>, count, permissions }], notes }.
 */
function countRegistered(opts = {}) {
  const home = opts.home || os.homedir();
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const from = expandTilde(opts.from, home);
  const re = formsRegex(placeForms(from, home, platform), platform);
  const count = (s) => (String(s).match(re) || []).length;
  const out = { total: 0, files: [], notes: [] };
  const entries = [...rerootFiles({ home, env, tree: opts.tree || null }), ...(opts.extra || []).map((x) => ({ ...x, type: 'text' }))];
  for (const entry of entries) {
    if (entry.unreadable) { out.notes.push(`${entry.label}: no se pudo listar la carpeta (${entry.unreadable})`); continue; }
    let buf;
    try { buf = fs.readFileSync(entry.file); } catch (e) {
      if (!NO_EXISTE.has(e && e.code)) out.notes.push(`${entry.label}: no se pudo leer (${(e && e.code) || 'error'})`);
      continue;
    }
    let n = 0; let perms = 0;
    if (entry.type === 'claude' || entry.type === 'json') {
      let data;
      try { data = JSON.parse(buf.toString('utf8').replace(/^﻿/, '')); } catch (_) { out.notes.push(`${entry.label}: no parsea`); continue; }
      const walk = (x, inPerms) => {
        if (typeof x === 'string') { const c = count(x); n += c; if (inPerms) perms += c; return; }
        if (Array.isArray(x)) { x.forEach((y) => walk(y, inPerms)); return; }
        if (x && typeof x === 'object') for (const k of Object.keys(x)) walk(x[k], inPerms || (entry.type === 'claude' && x === data && k === 'permissions'));
      };
      walk(data, false);
    } else if (entry.type === 'plist' && isBinaryPlist(buf)) n = count(buf.toString('latin1'));
    else if (!buf.includes(0)) n = count(buf.toString('utf8'));
    if (!n) continue;
    out.files.push({ file: entry.label, count: n, permissions: perms });
    out.total += n;
  }
  return out;
}
// ── la línea de comandos ────────────────────────────────────────────────────────────────────────────────────────
function main(argv) {
  const flags = new Set();
  let migrate = false;
  let reroot = null;
  let home;
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--reroot') {
      // las dos rutas van pegadas a la opción
      const pair = argv.slice(i + 1, i + 3);
      if (pair.length < 2 || pair.some((p) => String(p).startsWith('--'))) throw new LegacyNamesError(`--reroot necesita dos rutas\n${REROOT_USAGE}`);
      reroot = pair; i += 2;
    } else if (x === '--migrate-machine') migrate = true;
    else if (['--check', '--json', '--only-existing'].includes(x)) flags.add(x.slice(2));
    else if (x === '--home') {
      if (i + 1 >= argv.length || String(argv[i + 1]).startsWith('--')) throw new LegacyNamesError(`${x} necesita un valor`);
      home = argv[++i];
    } else throw new LegacyNamesError(`opción desconocida: ${x}`);
  }
  if (!migrate && (reroot || flags.has('json') || flags.has('only-existing'))) throw new LegacyNamesError(`--reroot, --json y --only-existing van con --migrate-machine\n${REROOT_USAGE}`);
  if (!migrate || !reroot) throw new LegacyNamesError(`falta qué hacer\n${REROOT_USAGE}`);
  const check = flags.has('check');
  let r;
  try {
    r = rerootMachine({ from: reroot[0], to: reroot[1], home, check, onlyExisting: flags.has('only-existing') });
  } catch (e) {
    if (e instanceof LegacyNamesError && e.exitCode === 1) { process.stderr.write(`⛔ legacy-names: ${e.message}\n`); return 1; }
    throw e;
  }
  process.stdout.write(`REROOTED:${r.rerooted}\n`);
  for (const f of r.files) process.stdout.write(`  ${check ? 'por cambiar' : 'cambiado'}: ${f.label} (${f.rerooted}${f.permissions_added ? `, ${f.permissions_added} permiso(s) con la forma nueva al lado` : ''})${f.note ? ` — ${f.note}` : ''}\n`);
  for (const d of r.dropped) process.stdout.write(`  ${check ? 'saldría' : 'sacado'} de ${d.label} (${d.event}): ${d.command} — ${d.why === 'twin' ? 'ya estaba por la ruta real del clon' : 'quedaba repetido'}\n`);
  for (const n of r.notes) process.stdout.write(`  ⚠ ${n}\n`);
  if (flags.has('json')) process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  return 0;
}

/** La línea de comandos entera, como función: devuelve el código de salida. */
function cli(argv) {
  try {
    return main(argv);
  } catch (e) {
    process.stderr.write(`⛔ legacy-names: ${e instanceof LegacyNamesError ? e.message : (e && e.stack) || e}\n`);
    return 2;
  }
}

module.exports = {
  LegacyNamesError, KINDS, pathProblem, placeForms, rerootText, rerootMachine, countRegistered, rerootFiles, cli,
};

if (require.main === module) process.exitCode = cli(process.argv.slice(2));
