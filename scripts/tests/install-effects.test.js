'use strict';
/**
 * install-effects.test.js — lo que la instalación cambia en la máquina y en el asistente sale de UN archivo, y ese
 * archivo no puede callar una pieza ni nombrar una que ya no existe.
 *
 * EL CASO. La sección «qué escribe en tu máquina» de la portada tiene que ser una lista completa: dos ajustes de
 * `settings.json`, los comandos copiados, un barrido diario de los repos vecinos y lo que queda guardado bajo
 * `~/.claude/` entran en ella, y los tres bloques que cambian cómo contesta el asistente en todos los proyectos no se
 * presentan como «bloques entre sus marcadores». Si la portada, el cierre de `install`, el plan y `doctor` fueran textos
 * sueltos, nadie los cruzaría con el instalador. Leen `scripts/setup/install-effects.json`, y estas reglas lo atan al
 * instalador en los dos sentidos:
 *   · una entrada por hook de `HOOKS_CANONICAL` y de `OPTIN_HOOKS` (y por los que sólo registra el `.ps1`), con el
 *     mismo `id` que el reporte de piezas; por bloque de `claude-md-blocks/`; por ajuste de `TOP_CANONICAL` y
 *     `ENV_CANONICAL`; por pieza de la lista declarada del aplicador (`fixtures/harness-managed-pieces.json`);
 *   · una entrada `kind: task` por cada cosa que corre sola, con `source` (archivo y texto): cada lanzamiento de fondo
 *     del instalador —y cada paso de una tanda de fondo de varios renglones— tiene que caer en UNA, y el texto de cada
 *     una tiene que existir;
 *   · `windows` de cada hook es lo que registra HOY `$HooksCanonical` del `.ps1`, y el de cada tarea del instalador, si
 *     el `.ps1` la nombra (`source.ps1_pattern`);
 *   · `stores` de cada hook dice el registro que su script guarda en la carpeta de los registros sueltos, y `uninstall` lo lista en «deja»;
 *   · cada cosa que la lista de piezas declara como «excluida» está mirada: o tiene su entrada, o tiene su motivo;
 *   · (T31) cada entrada dice en `profiles` en qué perfil existe, con las reglas de la
 *     clasificación (lo que frena, lo que cambia cómo contesta, los ajustes y los hooks de git, sólo en full; lo de una
 *     integración, en los dos), y la columna «Perfil» de la tabla de hooks de INSTALL.md lo repite fila por fila.
 * Una pieza sin entrada, una entrada sin pieza o un lanzamiento de fondo sin declarar dan rojo nombrándolo.
 *
 * LO QUE NO VE (dicho, para que nadie lo lea como cubierto): un paso que el instalador corre en PRIMER plano y que no
 * es una pieza registrable ni un lanzamiento de fondo no tiene de dónde salir solo; entra cuando alguien lo declara
 * (así entraron `task:sqlite` y `task:agents-pointer`).
 *
 * No usa bash ni toca la HOME. Correr:   node scripts/tests/install-effects.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const managed = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'managed.js'));
const uninstall = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'uninstall.js'));
const INSTALLER = 'scripts/install-tycon-hooks.sh';
const INSTALLER_PS1 = 'scripts/install-tycon-hooks.ps1';
const PIECES = 'scripts/tests/fixtures/harness-managed-pieces.json';

const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const readJson = (root, rel) => JSON.parse(read(root, rel));
const nameOf = (e) => String(e.id || e.id_pattern);

// ── lo que el instalador hace, leído de su texto ────────────────────────────────────────────────────────────────

/** Los bloques de `claude-md-blocks/`: el nombre de cada `.md`. */
function blockNames(root) {
  return fs.readdirSync(path.join(root, 'claude-md-blocks')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
}

/**
 * Las claves de `TOP_CANONICAL` (tal cual) y de `ENV_CANONICAL` y `ENV_CANONICAL_WINDOWS` (con `env.` adelante). Las escribe el aplicador de
 * settings.json, scripts/setup/apply-hooks.js.
 */
const APPLIER = 'scripts/setup/apply-hooks.js';
function canonicalSettings(root) {
  const { TOP_CANONICAL, ENV_CANONICAL } = require(path.join(root, APPLIER));
  assert.ok(TOP_CANONICAL && ENV_CANONICAL, `${APPLIER}: no exporta TOP_CANONICAL y ENV_CANONICAL`);
  // más la carpeta de los mods, que el aplicador SUMA a CLAUDE_CODE_PLUGIN_DIRS (no es una clave canónica)
  const { PLUGIN_DIRS_ID } = require(path.join(root, PLUGIN_DIRS));
  // más las de Windows, que sólo escriben las piezas compartidas de harness.js (en Windows el aplicador saltea las piezas compartidas)
  // (un árbol de juguete que no trae shared.js no tiene ninguna)
  const { ENV_CANONICAL_WINDOWS } = fs.existsSync(path.join(root, SHARED)) ? require(path.join(root, SHARED)) : {};
  return [...Object.keys(TOP_CANONICAL), ...Object.keys(ENV_CANONICAL).map((k) => `env.${k}`), ...Object.keys(ENV_CANONICAL_WINDOWS || {}).map((k) => `env.${k}`), PLUGIN_DIRS_ID];
}
const PLUGIN_DIRS = 'scripts/setup/harness/plugin-dirs.js';
const SHARED = 'scripts/setup/harness/shared.js';

/**
 * Los lanzamientos de fondo del instalador: `[{ line, text }]`. Uno es: una orden con `nohup` o `setsid` (hasta el `&`
 * que la cierra, si sigue en otros renglones), cualquier orden que termina en un `&` suelto, un sub-shell que deja algo
 * corriendo (`( … & )`) o un `disown`. Un comentario al final del renglón no cuenta, ni los renglones de comentario.
 */
function backgroundLaunches(sh) {
  const lines = sh.split('\n');
  const out = [];
  const isComment = (l) => /^\s*#/.test(l);
  const code = (l) => l.replace(/\s+#[^'"]*$/, '').trimEnd();
  const endsInBackground = (l) => /(^|[^&])&\s*(\)\s*(2>\/dev\/null)?)?$/.test(code(l));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (isComment(l)) continue;
    if (/\b(nohup|setsid)\b/.test(code(l))) {
      let j = i;
      while (j < lines.length - 1 && j < i + 60 && !endsInBackground(lines[j])) j++;
      out.push({ line: i + 1, text: lines.slice(i, j + 1).join('\n') });
      i = j;
    } else if (endsInBackground(l) || /\bdisown\b/.test(code(l))) {
      out.push({ line: i + 1, text: l });
    }
  }
  return out;
}
// Dentro de una tanda de fondo de varios renglones, lo que se invoca y NO es una tarea que corre sola, con su motivo.
const NOT_A_TASK = [
  { pattern: '--prepare-state', why: 'copia los registros con nombre viejo antes de abrirlos (story 8.9): no hace nada por su cuenta' },
];
/** Los renglones de una tanda de varios renglones que invocan un programa (los pasos que la tanda corre). */
// un paso de la tanda llama a `node`, o al Node del arnés que la tanda recibe como argumento (`"$N"`)
const NODE_CALL = /(?:\bnode|"\$N")\s+["$]/;
const stepsOf = (launch) => launch.text.split('\n').slice(1).filter((l) => !/^\s*#/.test(l) && NODE_CALL.test(l));

/**
 * Los hooks que registra el aplicador de Windows: `<EVENTO>:<spec>`. Los dos aplicadores
 * leen scripts/setup/hooks-list.json, y Windows registra lo que no excluye (`platforms.windows: false`): lo lee
 * `managed.ps1Hooks`, el mismo lector que usa doctor.
 */
function ps1Hooks(root) {
  return new Set((managed.ps1Hooks(root) || []).map((h) => `${h.event}:${h.relpath}`));
}
const ps1Id = (id) => String(id);

/** ¿La entrada `e` es la pieza `p` de la lista declarada del aplicador? Por `id`, o por el patrón de la pieza. */
function matchesPiece(e, p) {
  if (e.kind !== p.kind) return false;
  if (p.id) return e.id === p.id;
  if (e.id_pattern) return e.id_pattern === p.id_pattern;
  return new RegExp(p.id_pattern).test(e.id);
}

// Lo que la lista de piezas declara «excluido» (lo que el aplicador hace y no es una pieza registrable): cada cosa está
// mirada. `effect` = la entrada de la lista de efectos que lo cuenta; `why` = por qué no es un efecto que declarar.
const EXCLUDED = [
  { what: 'las copias .bak', why: 'son copias de respaldo, no un cambio en la máquina' },
  { what: 'pre-commit.local y post-commit.local', effect: 'pre-commit' },
  { what: 'el estado, los sellos, los candados y los registros', effect: 'UserPromptSubmit:tycon-pipeline/scripts/on-prompt.js' },
  { what: '<clon>/.dashboard/', effect: 'task:stage-metrics' },
  { what: 'los AGENTS.md puntero', effect: 'task:agents-pointer' },
  { what: 'el esqueleto de settings.json', why: 'crea el archivo vacío que la persona no tenía; lo que va adentro tiene sus entradas' },
  { what: 'la normalización de --ff-only --autostash', why: 'corrige la línea de arranque vieja del equipo; la copia pública no la trae' },
  { what: 'quitar los hooks reemplazados', why: 'saca lo que el propio arnés había puesto' },
  { what: 'reescribir rutas viejas', why: 'reescribe entradas del propio arnés a su nombre nuevo' },
  { what: 'instalar sqlite3', effect: 'task:sqlite' },
  { what: 'actualizar el binario de engram', effect: 'task:engram-version' },
  { what: 'git config --unset core.hooksPath', effect: 'pre-commit' },
  { what: 'launchctl setenv', effect: 'ar.com.tycon.harness-env' },
  { what: 'los .toml que deploy-codex-all.js regenera dentro del clon', why: 'vive dentro del clon, no en la máquina' },
];

// Las carpetas de ~/.claude que un hook puede nombrar y NO son «algo que guarda»: lo que lee o lo que es del arnés.
// cómo dice `stores` que un registro va en la carpeta de los registros sueltos (scripts/lib/loose-logs.js: la del estado
// del arnés en la casa propia, la de Claude Code en una máquina de siempre)
const LOOSE_PHRASE = 'la carpeta de los registros sueltos';
const NOT_A_STORE = ['.tycon-pipeline', 'settings.json', 'settings.local.json', 'tycon-claude-guides', 'agent-skills', 'CLAUDE.md', 'projects',
  'skills', 'agents', 'tycon.json', 'plugins', 'channels', 'commands'];
/** El archivo del script de un hook, por su id: `@tcg:x` vive en scripts/hooks/, lo demás en skills/. */
function hookScript(root, id) {
  const rel = managed.hookId(id).relpath;
  return rel.startsWith('@tcg:') ? path.join(root, 'scripts', 'hooks', rel.slice(5)) : path.join(root, 'skills', rel);
}
/** Los nombres bajo `~/.claude/` que el script de un hook nombra como propios (fuera de la carpeta de estado). */
function namedStores(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return null; }
  const names = new Set();
  for (const m of text.matchAll(/homedir\(\),\s*'\.claude',\s*'([^']+)'/g)) names.add(m[1]);
  for (const m of text.matchAll(/HOME\/\.claude\/([A-Za-z0-9._-]+)/g)) names.add(m[1]);
  // la carpeta pedida a scripts/lib/loose-logs.js: la de siempre, ~/.claude/<nombre>, en una máquina
  // que no vive en la casa propia
  for (const m of text.matchAll(/path\.join\(\s*LOOSE_DIR(?:\s*\|\|\s*'')?\s*,\s*'([^']+)'/g)) names.add(m[1]);
  return [...names].filter((n) => !NOT_A_STORE.includes(n));
}

/**
 * La lista contra el instalador, en los dos sentidos. Devuelve los problemas, cada uno nombrando la entrada, la pieza o
 * la línea. Vacío = la lista dice lo que el instalador hace, ni más ni menos.
 */
function crossProblems(root, effects) {
  const out = [];
  const sh = read(root, INSTALLER);
  const ps1 = read(root, INSTALLER_PS1);
  const byKind = (k) => effects.filter((e) => e.kind === k);
  // (las que describen por patrón —los bloques de un paquete, que trae la capa del equipo— no se cruzan con el árbol)
  const ids = (k) => new Set(byKind(k).filter((e) => e.id).map((e) => e.id));

  // hooks: las dos listas del .sh, y los que sólo registra el .ps1
  const shHooks = new Set((managed.applierHooks(root) || []).map((h) => `${h.event}:${h.relpath}`));
  const winHooks = ps1Hooks(root);
  const hookIds = ids('hook');
  for (const id of shHooks) if (!hookIds.has(id)) out.push(`hook sin entrada: ${id} está en ${INSTALLER} y no en la lista`);
  for (const id of hookIds) {
    if (!shHooks.has(id) && !winHooks.has(ps1Id(id))) out.push(`entrada sin hook: ${id} no está en ${INSTALLER} ni en ${INSTALLER_PS1}`);
  }
  for (const id of winHooks) {
    if (![...hookIds].some((h) => ps1Id(h) === id)) out.push(`hook sin entrada: ${id} está en ${INSTALLER_PS1} y no en la lista`);
  }

  // bloques y ajustes
  const blocks = new Set(blockNames(root).map((n) => `TYCON_BLOCK:${n}`));
  for (const id of blocks) if (!ids('block').has(id)) out.push(`bloque sin entrada: ${id}`);
  for (const id of ids('block')) if (!blocks.has(id)) out.push(`entrada sin bloque: ${id} no está en claude-md-blocks/`);
  const settings = new Set(canonicalSettings(root));
  for (const id of settings) if (!ids('setting').has(id)) out.push(`ajuste sin entrada: ${id}`);
  for (const id of ids('setting')) if (!settings.has(id)) out.push(`entrada sin ajuste: ${id} no está en TOP_CANONICAL, ENV_CANONICAL ni es la carpeta de los mods`);
  if (byKind('import').length !== 1) out.push(`el import del README: tiene que haber una entrada y hay ${byKind('import').length}`);

  // la lista declarada del aplicador: cada pieza suya tiene entrada, y cada entrada (que no sea una tarea) es una pieza
  const declared = readJson(root, PIECES);
  for (const p of declared.pieces) {
    if (!effects.some((e) => matchesPiece(e, p))) out.push(`pieza sin entrada: ${p.kind} ${p.id || p.id_pattern} (${PIECES})`);
  }
  for (const e of effects) {
    if (e.kind === 'task') continue;
    if (!declared.pieces.some((p) => matchesPiece(e, p))) out.push(`entrada sin pieza: ${e.kind} ${nameOf(e)} no está en ${PIECES}`);
  }
  // …y lo que esa lista declara «excluido» está mirado: con su entrada, o con su motivo
  for (const x of declared.excluded || []) {
    const hits = EXCLUDED.filter((k) => String(x.what).includes(k.what));
    if (hits.length !== 1) { out.push(`exclusión sin mirar: «${String(x.what).slice(0, 70)}» (${PIECES}) — decidí si es un efecto que declarar y anotala en EXCLUDED`); continue; }
    if (hits[0].effect && !effects.some((e) => e.id === hits[0].effect)) out.push(`exclusión sin entrada: «${hits[0].what}» dice que la cuenta ${hits[0].effect}, que no está en la lista`);
  }

  // lo que corre solo: cada tarea existe, y cada lanzamiento de fondo del instalador es de UNA
  const tasks = byKind('task');
  for (const t of tasks) {
    const src = t.source || {};
    let text = null;
    try { text = read(root, src.file); } catch (_) { text = null; }
    if (text === null) out.push(`entrada sin pieza: la tarea ${t.id} nombra ${src.file}, que no existe`);
    else if (!text.includes(src.pattern)) out.push(`entrada sin pieza: la tarea ${t.id} busca «${src.pattern}» en ${src.file} y no está`);
  }
  const ofInstaller = tasks.filter((t) => t.source && t.source.file === INSTALLER);
  const launchedBy = new Map();
  for (const launch of backgroundLaunches(sh)) {
    const mine = ofInstaller.filter((t) => launch.text.includes(t.source.pattern));
    if (!mine.length) out.push(`lanzamiento de fondo sin declarar: ${INSTALLER}:${launch.line} «${launch.text.split('\n')[0].trim().slice(0, 100)}»`);
    for (const t of mine) {
      if (launchedBy.has(t.id)) out.push(`lanzamiento de fondo sin declarar: ${INSTALLER}:${launch.line} cae en la tarea ${t.id}, que ya es del lanzamiento de la línea ${launchedBy.get(t.id)} — un lanzamiento nuevo lleva su propia entrada`);
      else launchedBy.set(t.id, launch.line);
    }
    // una tanda de varios renglones: cada paso que corre es una tarea declarada (o está en NOT_A_TASK, con su motivo)
    for (const step of stepsOf(launch)) {
      const known = ofInstaller.some((t) => step.includes(t.source.pattern)) || NOT_A_TASK.some((k) => step.includes(k.pattern));
      if (!known) out.push(`lanzamiento de fondo sin declarar: un paso de la tanda de ${INSTALLER}:${launch.line} no es de ninguna tarea «${step.trim().slice(0, 100)}»`);
    }
  }

  // `windows` de cada tarea del instalador: lo que dice el .ps1
  for (const t of ofInstaller) {
    if (!t.source.ps1_pattern) { out.push(`${t.id}: una tarea del instalador lleva «source.ps1_pattern» (cómo la nombra el instalador de Windows)`); continue; }
    const does = ps1.includes(t.source.ps1_pattern);
    if (t.windows !== does) out.push(`${t.id}: windows dice ${t.windows} y el .ps1 ${does ? 'la corre' : 'no la nombra'} («${t.source.ps1_pattern}»)`);
  }

  // `stores` de cada hook: el registro que su script guarda en la carpeta de los registros sueltos, y `uninstall` lo conoce
  const kept = new Set(uninstall.HOOK_STORES.map((s) => s.name));
  for (const e of byKind('hook')) {
    const named = namedStores(hookScript(root, e.id));
    if (named === null) continue;   // el script no está en este árbol (un hook de una integración que no viaja): no se mide
    for (const n of named) {
      const says = typeof e.stores === 'string' && new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/? en ${LOOSE_PHRASE}$`).test(e.stores);
      if (!says) out.push(`${e.id}: su script guarda ${n} en la carpeta de los registros sueltos y «stores» dice ${JSON.stringify(e.stores)} (se espera «${n}${n.includes('.') && !n.startsWith('.') ? '' : '/'} en ${LOOSE_PHRASE}»)`);
    }
    const own = typeof e.stores === 'string' ? (e.stores.match(new RegExp(`^([^\\s/]+)/? en ${LOOSE_PHRASE}$`)) || [])[1] : null;
    if (own && !kept.has(own)) out.push(`${e.id}: guarda ${own} en la carpeta de los registros sueltos y uninstall no lo nombra en «deja» (HOOK_STORES de scripts/setup/harness/uninstall.js)`);
  }
  return out;
}

/** `windows` de cada hook contra lo que registra el `.ps1` hoy. */
function windowsProblems(root, effects) {
  const winHooks = ps1Hooks(root);
  const out = [];
  for (const e of effects.filter((x) => x.kind === 'hook')) {
    const does = winHooks.has(ps1Id(e.id));
    if (e.windows !== does) out.push(`${nameOf(e)}: windows dice ${e.windows} y el .ps1 ${does ? 'lo registra' : 'no lo registra'}`);
  }
  return out;
}

/** Una copia del árbol con sólo lo que el cruce lee, para romperla a gusto. */
function toyTree(mutate = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'install-effects-'));
  const copy = (rel) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.cpSync(path.join(ROOT, rel), path.join(dir, rel), { recursive: true });
  };
  const sources = [...new Set(managed.readEffects(ROOT).effects.filter((e) => e.kind === 'task').map((e) => e.source.file))];
  for (const rel of [INSTALLER, INSTALLER_PS1, PIECES, APPLIER, PLUGIN_DIRS, 'scripts/setup/hooks-list.json', 'claude-md-blocks', 'scripts/hooks', ...sources.filter((f) => f !== INSTALLER)]) copy(rel);
  if (mutate.installer) fs.writeFileSync(path.join(dir, INSTALLER), mutate.installer(read(dir, INSTALLER)));
  return dir;
}

// ── T2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Effects_DeclaredList_MatchesInstallerBlocksPiecesAndLaunches', async (t) => {
  const loaded = managed.readEffects(ROOT);
  assert.strictEqual(loaded.ok, true, `no pude leer la lista de efectos: ${loaded.reason}`);
  const effects = loaded.effects;

  await t.test('cada entrada trae todos los campos, con valores del vocabulario', () => {
    assert.deepStrictEqual(managed.effectProblems(readJson(ROOT, managed.EFFECTS_FILE)), [], 'la lista real no pasa su validación');
    for (const e of effects) assert.ok(e.does.length >= 20 && !/\.(js|sh|ps1|py)\b/.test(e.does), `${nameOf(e)}: «does» dice qué cambia para la persona, no nombra un archivo del arnés: ${e.does}`);
  });

  await t.test('una entrada por pieza y una pieza por entrada', () => {
    assert.deepStrictEqual(crossProblems(ROOT, effects), [], 'la lista contra el instalador');
  });

  await t.test('el detector de lanzamientos ve los del instalador real (no está ciego)', () => {
    const launches = backgroundLaunches(read(ROOT, INSTALLER));
    assert.ok(launches.length >= 5, `leí ${launches.length} lanzamientos de fondo en ${INSTALLER}: el instalador tiene cinco`);
    const batch = launches.find((l) => l.text.includes('thread-rescue.log'));
    assert.ok(batch, 'la tanda del rescate (un nohup de varios renglones) se lee entera');
    assert.ok(stepsOf(batch).length >= 4, `la tanda del rescate corre al menos cuatro pasos y leí ${stepsOf(batch).length}`);
  });

  await t.test('lo que frena: los dos frenos de cualquier repo, y nada que frene sin decir dónde', () => {
    const anyRepo = effects.filter((e) => e.blocks === 'any-repo').map((e) => e.id);
    for (const id of ['PreToolUse:@tcg:safety-guard-pre.sh', 'PreToolUse:@tcg:test-scope-guard-pre.sh']) {
      assert.ok(anyRepo.includes(id), `${id} frena en cualquier repo`);
    }
    assert.ok(managed.brakes(effects).length >= 8, 'los hooks que pueden frenar son al menos ocho');
  });
});

// ── T3 ──────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Effects_Check_CatchesMissingStaleAndUndeclaredLaunch', () => {
  const effects = managed.readEffects(ROOT).effects;
  const withChange = (id, change) => effects.map((e) => (e.id === id ? Object.assign({}, e, change) : e));

  // sin una entrada: la pieza queda sin declarar
  const gone = 'PreToolUse:@tcg:safety-guard-pre.sh';
  const missing = crossProblems(ROOT, effects.filter((e) => e.id !== gone));
  assert.ok(missing.some((m) => m.startsWith('hook sin entrada') && m.includes(gone)), `sin ${gone} tenía que dar rojo nombrándolo: ${missing.join(' · ') || '(ninguno)'}`);

  // con una entrada muerta: nombra una pieza que el instalador no tiene
  const dead = Object.assign({}, effects.find((e) => e.id === gone), { id: 'PreToolUse:@tcg:retired-guard.js' });
  const stale = crossProblems(ROOT, [...effects, dead]);
  assert.ok(stale.some((m) => m.startsWith('entrada sin hook') && m.includes('retired-guard.js')), `una entrada muerta tenía que dar rojo nombrándola: ${stale.join(' · ') || '(ninguno)'}`);
  const deadTask = { id: 'task:retired', kind: 'task', windows: false, source: { file: INSTALLER, pattern: 'retired-task.js --run', ps1_pattern: 'retired-task.js' } };
  assert.ok(crossProblems(ROOT, [...effects, deadTask]).some((m) => m.includes('task:retired') && m.includes('retired-task.js --run')), 'una tarea cuyo texto ya no está tenía que dar rojo');

  // un instalador de juguete con un lanzamiento de fondo de más, en cada forma de dejar algo corriendo
  const real = read(ROOT, INSTALLER);
  const undeclaredIn = (installer) => {
    const tree = toyTree({ installer: () => installer });
    try { return crossProblems(tree, effects).filter((m) => m.startsWith('lanzamiento de fondo sin declarar')); } finally { fs.rmSync(tree, { recursive: true, force: true }); }
  };
  assert.deepStrictEqual(undeclaredIn(real), [], 'la copia sin tocar pasa: el rojo de abajo es del lanzamiento, no de la copia');
  for (const [what, extra] of [
    ['un nohup', 'nohup node "$SCRIPT_DIR/lib/undeclared-sweep.js" >/dev/null 2>&1 &'],
    ['una orden que termina en &', 'node "$SCRIPT_DIR/lib/undeclared-sweep.js" >/dev/null 2>&1 &'],
    ['un sub-shell', '( node "$SCRIPT_DIR/lib/undeclared-sweep.js" >/dev/null 2>&1 & ) 2>/dev/null'],
    ['un nohup con un comentario detrás', 'nohup node "$SCRIPT_DIR/lib/undeclared-sweep.js" >/dev/null 2>&1 &   # de fondo'],
    ['un setsid', 'setsid node "$SCRIPT_DIR/lib/undeclared-sweep.js" >/dev/null 2>&1 &'],
  ]) {
    const found = undeclaredIn(`${real}\n${extra}\n`);
    const lineNo = `${real}\n${extra}\n`.split('\n').indexOf(extra) + 1;
    assert.strictEqual(found.length, 1, `${what} de más, un rojo: ${found.join(' · ') || '(ninguno)'}`);
    assert.ok(found[0].includes(`${INSTALLER}:${lineNo}`) && found[0].includes('undeclared-sweep.js'), `${what}: el rojo nombra la línea y lo que lanza: ${found[0]}`);
  }
  // un paso nuevo DENTRO de la tanda de varios renglones (donde se suman las tareas de fondo) también da rojo
  const stepAnchor = real.split('\n').find((l) => l.includes('collect-findings.log') && NODE_CALL.test(l));
  assert.ok(stepAnchor, 'no encontré el paso de los hallazgos dentro de la tanda de fondo');
  const inBatch = undeclaredIn(real.replace(stepAnchor, `${stepAnchor}\n    node "$SCRIPT_DIR/lib/undeclared-step.js" --budget-ms 1000 >/dev/null 2>&1`));
  assert.ok(inBatch.some((m) => m.includes('un paso de la tanda') && m.includes('undeclared-step.js')), `un paso de más en la tanda tenía que dar rojo: ${inBatch.join(' · ') || '(ninguno)'}`);
  // un lanzamiento nuevo que escribe en un registro ya declarado no se esconde detrás de esa tarea
  const sameLog = undeclaredIn(`${real}\nnohup node "$SCRIPT_DIR/lib/another.js" > "$HOME/thread-rescue.log" 2>&1 &\n`);
  assert.ok(sameLog.some((m) => m.includes('task:thread-rescue') && m.includes('ya es del lanzamiento')), `un segundo lanzamiento sobre un registro declarado tenía que dar rojo: ${sameLog.join(' · ') || '(ninguno)'}`);

  // `stores`: un hook que guarda en la carpeta de los registros sueltos y no lo dice, y uno que guarda donde uninstall no mira
  const noStore = crossProblems(ROOT, withChange('Stop:@tcg:blocking-meter.js', { stores: null }));
  assert.ok(noStore.some((m) => m.includes('Stop:@tcg:blocking-meter.js') && m.includes('blocking-meter')), `un hook que guarda y no lo declara tenía que dar rojo: ${noStore.join(' · ') || '(ninguno)'}`);
  const strayStore = crossProblems(ROOT, withChange('SessionStart:@tcg:bench-notice.js', { stores: `somewhere-new/ en ${LOOSE_PHRASE}` }));
  assert.ok(strayStore.some((m) => m.includes('somewhere-new') && m.includes('uninstall')), `una carpeta que uninstall no nombra tenía que dar rojo: ${strayStore.join(' · ') || '(ninguno)'}`);
  // `windows` de una tarea del instalador
  const wrongTask = crossProblems(ROOT, withChange('task:ado-projects-refresh', { windows: false }));
  assert.ok(wrongTask.some((m) => m.startsWith('task:ado-projects-refresh: windows dice false')), `una tarea que el .ps1 corre marcada windows:false tenía que dar rojo: ${wrongTask.join(' · ') || '(ninguno)'}`);
  // una exclusión nueva en la lista de piezas, sin mirar
  const tree = toyTree();
  try {
    const pieces = readJson(tree, PIECES);
    pieces.excluded.push({ what: 'una cosa nueva que el aplicador hace', reason: 'no es una pieza' });
    fs.writeFileSync(path.join(tree, PIECES), JSON.stringify(pieces));
    assert.ok(crossProblems(tree, effects).some((m) => m.startsWith('exclusión sin mirar') && m.includes('una cosa nueva')), 'una exclusión nueva tenía que dar rojo');
  } finally { fs.rmSync(tree, { recursive: true, force: true }); }

  // la validación: una lista rota no se lee como «no cambia nada»
  const broken = fs.mkdtempSync(path.join(os.tmpdir(), 'install-effects-broken-'));
  try {
    assert.deepStrictEqual(managed.readEffects(broken).ok, false, 'sin el archivo, la lectura no puede dar ok');
    fs.mkdirSync(path.join(broken, 'scripts', 'setup'), { recursive: true });
    fs.writeFileSync(path.join(broken, managed.EFFECTS_FILE), '{ "effects": [');
    const r = managed.readEffects(broken);
    assert.strictEqual(r.ok, false);
    assert.match(r.reason, /install-effects\.json/, 'el motivo nombra el archivo');
    // una lista VACÍA también es una lista rota: con ella el cierre diría «0 pueden frenar» con los frenos instalados
    fs.writeFileSync(path.join(broken, managed.EFFECTS_FILE), '{ "effects": [] }');
    assert.strictEqual(managed.readEffects(broken).ok, false, 'una lista vacía no puede dar ok');
    assert.match(managed.readEffects(broken).reason, /vacía/);
  } finally { fs.rmSync(broken, { recursive: true, force: true }); }
  const sample = effects.find((e) => e.id === gone);
  const bad = (change) => managed.effectProblems({ effects: [Object.assign({}, sample, change)] });
  assert.ok(bad({ blocks: 'sometimes' }).some((m) => m.includes('blocks')), 'un «blocks» fuera del vocabulario');
  assert.ok(bad({ when: 'cuando-quiera' }).some((m) => m.includes('when')), 'un «when» fuera del vocabulario');
  assert.ok(bad({ when: 'integration:nocturnos' }).some((m) => m.includes('nocturnos') && m.includes('no existe')), 'una llave de integración que no existe (el nombre viejo)');
  assert.ok(bad({ does: undefined }).some((m) => m.includes('does')), 'una entrada sin «does»');
  assert.ok(bad({ windows: 'yes' }).some((m) => m.includes('windows')), 'un «windows» que no es sí o no');
  // lo que muestra el sitio: un título corto, un grupo y si viene prendida, siempre; dónde se cambia, una cosa o la otra
  assert.ok(bad({ title: undefined }).some((m) => m.includes('title')), 'una entrada sin título');
  assert.ok(bad({ title: 'x'.repeat(71) }).some((m) => m.includes('title')), 'un título de más de una línea');
  assert.ok(bad({ group: 'varios' }).some((m) => m.includes('group')), 'un grupo fuera de la lista');
  assert.ok(bad({ default: 'quizas' }).some((m) => m.includes('default')), 'un valor de fábrica que no es on u off');
  assert.ok(bad({ site_section: 'Integraciones' }).some((m) => m.includes('site_section')), 'una sección que no es un identificador');
  assert.ok(bad({ site_section: 'integraciones', site_pending: 'claude' }).some((m) => m.includes('no las dos')), 'cambiable y pendiente a la vez');
  assert.ok(bad({ id: undefined, id_pattern: '^PreToolUse:.+$' }).some((m) => m.includes('un hook lleva «id»')), 'un hook declarado por patrón (el conteo de frenos no lo vería)');
  assert.ok(managed.effectProblems({ effects: [sample, sample] }).some((m) => m.includes('dos veces')), 'una entrada repetida');
  assert.ok(managed.effectProblems({ effects: [{ id: 'task:x', kind: 'task', does: 'una tarea de prueba que no dice de dónde sale', blocks: 'no', when: 'always', switch: null, network: null, stores: null, windows: false, front_page: false }] })
    .some((m) => m.includes('source')), 'una tarea sin «source»');
});

// ── T11 (la mitad de la lista; la de las portadas vive en public-papers.test.js) ────────────────────────────────
test('Effects_WindowsFlag_MatchesPs1Lists', () => {
  const effects = managed.readEffects(ROOT).effects;
  const hooks = ps1Hooks(ROOT);
  assert.ok(hooks.size >= 20, `leí ${hooks.size} hooks de la lista de Windows: no encontré scripts/setup/hooks-list.json`);
  assert.deepStrictEqual(windowsProblems(ROOT, effects), [], '«windows» de cada hook contra lo que Windows registra de la lista');
  // el espejo: una marca cambiada da rojo en ESE hook
  const flipped = effects.map((e) => (e.id === 'PreToolUse:@tcg:safety-guard-pre.sh' ? Object.assign({}, e, { windows: !e.windows }) : e));
  assert.deepStrictEqual(windowsProblems(ROOT, flipped).map((m) => m.split(':').slice(0, 3).join(':')), ['PreToolUse:@tcg:safety-guard-pre.sh']);
});

// ── T31: cada entrada dice en qué perfil existe, y la tabla de INSTALL.md lo repite ────
// La clasificación de perfiles: `minimal` trae lo que hace falta para las guías, las skills, los
// revisores, el pipeline como skill y el aviso de versión nueva. Sólo en `full`: lo que puede frenar, lo que cambia cómo
// contesta el asistente, lo que toca git fuera del clon y lo que corre solo de fondo sin ser de una integración. Lo de
// una integración va en los dos (lo trae su llave). Los hooks de `minimal` se nombran acá: sumar uno es una decisión.
const MINIMAL_HOOKS = [
  'UserPromptSubmit:tycon-pipeline/scripts/on-prompt.js', 'PostToolUse:tycon-pipeline/scripts/hook-post-edit.js',
  'PostToolUse:tycon-pipeline/scripts/on-skill-invoke.js', 'PreToolUse:tycon-pipeline/scripts/on-advisor-run.js',
  'SessionStart:@tcg:harness-bootstrap-heal.sh', 'SessionStart:@tcg:branch-guard-notice.js',
  // el aviso de llegada de otra sesión en el mismo checkout va siempre; su freno de git, no
  'SessionStart:@tcg:session-collision-guard.js',
  // el freno de comandos destructivos y el portón de edición están en los dos perfiles: sin el
  // portón, en la mínima el agente implementa una historia sin recorrido y nadie se entera
  'PreToolUse:@tcg:safety-guard-pre.sh', 'PreToolUse:tycon-pipeline/scripts/hook-pre-edit.js',
  // quien instala la mínima también merece no imprimir los secretos de su máquina
  'PostToolUse:@tcg:cover-secrets.js',
  // los avisos de los paquetes reemplazan reglas que los paquetes escribían en el CLAUDE.md de los dos perfiles: sólo en
  // full, la mínima las perdería
  'SessionStart:@tcg:extension-notices.js',
  // las reglas de la plataforma después de su primer comando reemplazan el bloque de Azure DevOps, que llegaba a los dos
  // perfiles: sólo en full, la mínima las perdería
  'PostToolUse:@tcg:extension-notices.js', 'PostToolUseFailure:@tcg:extension-notices.js',
  // el freno de comandos da un cuadro de firma: sin el gancho que anota el click, en la mínima ese cuadro nunca vale
  'UserPromptSubmit:@tcg:owner-approval-record.js', 'PostToolUse:@tcg:owner-approval-record.js', 'PostToolUseFailure:@tcg:owner-approval-record.js',
  // on-advisor-run.js anota cada revisor que sale; sin el que anota lo que reportó, en la mínima cada revisor quedaría
  // sin reporte y el cierre de «Hallazgos» frenaría siempre
  'SubagentStop:tycon-pipeline/scripts/on-advisor-done.js',
  // y el que ata cada salida a su agente: sin él, en la mínima un revisor caído y relanzado pediría exenciones
  'PostToolUse:tycon-pipeline/scripts/on-advisor-run.js',
];
/** Las filas de «Los hooks que instala»: `{ hook, event, profile }` (la columna «Perfil» tal cual), o null sin la columna. */
function installTableRows(text) {
  const at = text.indexOf('### Los hooks que instala');
  if (at < 0) return null;
  const lines = text.slice(at).split('\n');
  const head = lines.findIndex((l) => /^\| Hook \|/.test(l));
  if (head < 0) return null;
  const cols = lines[head].split(/(?<!\\)\|/).map((c) => c.trim());
  const iProfile = cols.indexOf('Perfil');
  if (iProfile < 0) return null;
  const out = [];
  for (const l of lines.slice(head + 2)) {
    if (!l.startsWith('|')) break;
    const c = l.split(/(?<!\\)\|/).map((x) => x.trim());
    out.push({ hook: c[1].replace(/`/g, ''), event: c[2].replace(/\s*\(.*\)$/, ''), profile: c[iProfile] });
  }
  return out;
}
const profileText = (profiles) => (profiles.includes('minimal') ? 'minimal y full' : 'full');

test('Effects_EveryEntryHasProfiles_InstallTableColumnMatches', () => {
  const eff = managed.readEffects(ROOT);
  assert.ok(eff.ok, eff.reason);
  for (const e of eff.effects) {
    assert.ok(Array.isArray(e.profiles) && e.profiles.includes('full'), `${nameOf(e)}: «profiles» con «full» (todo lo de minimal está en full)`);
  }
  // los hooks de minimal: los seis de la regla, más los de una integración (y el freno de sesiones, que nace apagado en
  // los dos y lo prende su variable)
  const minimalHooks = eff.effects.filter((e) => e.kind === 'hook' && e.profiles.includes('minimal') && !/^(integration|time):/.test(e.when) && e.when !== 'optin:TYCON_SESSION_GUARD').map((e) => e.id);
  assert.deepStrictEqual(minimalHooks.sort(), [...MINIMAL_HOOKS].sort(), 'los hooks de minimal (sin contar los de una integración)');
  for (const e of eff.effects.filter((x) => /^integration:/.test(x.when))) assert.deepStrictEqual(e.profiles, ['minimal', 'full'], `${nameOf(e)}: lo de una integración va en los dos perfiles`);
  // las reglas de lo que queda sólo en full
  for (const e of eff.effects) {
    const integ = /^integration:/.test(e.when);
    const bothByDecision = e.id === 'PreToolUse:@tcg:safety-guard-pre.sh' || e.id === 'PreToolUse:tycon-pipeline/scripts/hook-pre-edit.js';
    if (e.kind === 'hook' && e.blocks !== 'no' && !integ && e.when !== 'optin:TYCON_SESSION_GUARD' && !bothByDecision) assert.deepStrictEqual(e.profiles, ['full'], `${nameOf(e)} frena: sólo full`);
    if (bothByDecision) assert.deepStrictEqual(e.profiles, ['minimal', 'full'], `${nameOf(e)}: el freno de comandos va en los dos perfiles`);
    // las reglas de lectura de las carpetas del arnés van en los dos: sin ellas la primera historia, que corre con la
    // mínima, frena en un cuadro de permiso
    const readRules = e.kind === 'setting' && e.id_pattern === '^permissions\\.allow:Read\\(.+\\)$';
    if (readRules) assert.deepStrictEqual(e.profiles, ['minimal', 'full'], `${nameOf(e)}: las reglas de lectura van en los dos perfiles`);
    // la variable de Windows que impide correr un git.exe dejado en el repo también va en los dos: es de seguridad y los
    // ganchos del mínimo también lanzan git
    const safetyEnv = e.kind === 'setting' && e.id === 'env.NoDefaultCurrentDirectoryInExePath';
    if (safetyEnv) assert.deepStrictEqual(e.profiles, ['minimal', 'full'], `${nameOf(e)}: la variable de seguridad de Windows va en los dos perfiles`);
    if (['setting', 'git-hook'].includes(e.kind) && !readRules && !safetyEnv) assert.deepStrictEqual(e.profiles, ['full'], `${nameOf(e)}: sólo full`);
    // los bloques de un paquete: el perfil lo dice el marcador de cada uno (requires-profile), como el de un bloque del núcleo
    if (e.kind === 'block' && !integ && e.id_pattern) assert.deepStrictEqual(e.profiles, ['minimal', 'full'], `${nameOf(e)}: el perfil lo decide cada bloque`);
    if (e.kind === 'block' && !integ && !e.id_pattern) assert.deepStrictEqual(e.profiles, ['full'], `${nameOf(e)} cambia cómo contesta: sólo full`);
  }
  // la validación lo exige
  const sample = eff.effects.find((e) => e.kind === 'hook');
  const without = Object.assign({}, sample); delete without.profiles;
  assert.ok(managed.effectProblems({ effects: [without] }).some((m) => m.includes('profiles')), 'una entrada sin «profiles»');
  assert.ok(managed.effectProblems({ effects: [Object.assign({}, sample, { profiles: ['minimal'] })] }).some((m) => m.includes('profiles')), 'minimal sin full');
  assert.ok(managed.effectProblems({ effects: [Object.assign({}, sample, { profiles: ['full', 'medio'] })] }).some((m) => m.includes('profiles')), 'un perfil que no existe');

  // la columna «Perfil» de INSTALL.md, fila por fila
  const rows = installTableRows(read(ROOT, 'INSTALL.md'));
  assert.ok(rows, 'la tabla «Los hooks que instala» de INSTALL.md tiene la columna «Perfil»');
  const hooks = eff.effects.filter((e) => e.kind === 'hook' && e.when !== 'platform:windows');
  // la tabla escribe un hook de una integración con su carpeta (`integrations/<n>/…`); la lista, `@int:<n>/…`
  const same = (r, e) => { const h = managed.hookId(e.id); return h.event === r.event && (h.relpath === r.hook || h.relpath === `@tcg:${r.hook}` || `integrations/${h.relpath.replace(/^@int:/, '')}` === r.hook && h.relpath.startsWith('@int:')); };
  const problems = [];
  for (const r of rows) {
    const hit = hooks.find((e) => same(r, e));
    if (!hit) { problems.push(`fila ${r.hook} (${r.event}): sin entrada en la lista`); continue; }
    if (r.profile !== profileText(hit.profiles)) problems.push(`fila ${r.hook} (${r.event}): dice «${r.profile}» y la lista dice «${profileText(hit.profiles)}»`);
  }
  for (const e of hooks) if (!rows.some((r) => same(r, e))) problems.push(`${e.id}: sin fila en la tabla`);
  assert.deepStrictEqual(problems, []);
});

// ── Las integraciones que `install` ofrece en su pregunta ───────────────────────────────
// `integrations` de la lista nombra las llaves de scripts/lib/tycon-config.js una vez cada una, salvo la vieja de la
// herramienta de horas (se elige con `timeTracking`, entre las de los manifiestos); se ofrecen sólo las que se prenden con
// un sí (engram, codegraph, codex), cada una con qué hace y qué pide; ado y telegram no (piden un dato) y mailbox y
// nightly tampoco (son del equipo). Una lista mal armada no pasa la validación.
// 🔴 Sin `integrations` en la lista, o sin `readIntegrations`, esta prueba da rojo.
test('8.16 D · Effects_Integrations_OfferedAreTheFourWithASwitch_AllEightNamed', () => {
  const config = require(path.join(ROOT, 'scripts', 'lib', 'tycon-config.js'));
  const list = managed.readIntegrations(ROOT);
  const INT = require(path.join(ROOT, 'scripts', 'lib', 'integrations.js'));
  const timeNames = INT.listManifests({ dir: path.join(ROOT, 'integrations') }).manifests.filter((m) => m.kind === 'timeTracking').map((m) => m.name);
  assert.deepStrictEqual(list.map((x) => x.key).sort(), config.LAS_OCHO.filter((k) => !timeNames.includes(k)).sort(), 'las llaves de la configuración, una vez cada una');
  assert.deepStrictEqual(list.filter((x) => x.offered).map((x) => x.key), ['engram', 'codegraph', 'codex']);
  for (const k of ['ado', 'telegram']) assert.match(list.find((x) => x.key === k).how || '', new RegExp(`tycon-config\\.js" set ${k === 'ado' ? 'ado\\.org' : 'telegram\\.chat_id'}`), `${k}: cómo se prende`);
  for (const k of ['mailbox', 'nightly']) assert.match(list.find((x) => x.key === k).why, /del equipo/, `${k}: es del equipo`);
  assert.match(list.find((x) => x.key === 'instincts').why, /perfil del equipo/, 'instincts: la prende el perfil del equipo, no la pregunta de install');
  // las ofrecidas se prenden con una llave (no piden un dato)
  for (const x of list.filter((y) => y.offered)) assert.ok(['llave', 'llave-o-detectar'].includes(config.VOCABULARIO.integraciones[x.key]), `${x.key} no es una llave`);
  // espejos de la validación
  const doc = JSON.parse(read(ROOT, 'scripts/setup/install-effects.json'));
  const bad = (mutate) => { const d = JSON.parse(JSON.stringify(doc)); mutate(d); return managed.effectProblems(d); };
  assert.deepStrictEqual(managed.effectProblems(doc), []);
  assert.ok(bad((d) => { delete d.integrations[0].needs; }).some((m) => /qué pide/.test(m)), 'una ofrecida sin «needs»');
  assert.ok(bad((d) => { d.integrations.pop(); }).some((m) => /faltan nightly/.test(m)), 'una que falta');
  assert.ok(bad((d) => { d.integrations[0].key = 'buzon'; }).some((m) => /no es una integración que exista/.test(m)), 'un nombre viejo');
  assert.ok(bad((d) => { d.integrations.push(d.integrations[0]); }).some((m) => /dos veces/.test(m)), 'una repetida');
  assert.ok(bad((d) => { delete d.integrations[7].why; }).some((m) => /por qué/.test(m)), 'una que no se ofrece sin «why»');
});

// ── el inglés de cada pieza, para el sitio en inglés ────────────────────────────────────────────────────────────────
// La terminal sigue leyendo `title`, `does` y `switch`; la pestaña Configuración del sitio en inglés lee `en`. Una pieza
// sin `en` la frena esta prueba, no la validación: la validación corre también en el instalador, y un inglés que falta
// puede dejar a una máquina sin su lista.
const { enCastellano } = require('./lib/spanish-text.js');
// la variable del interruptor: lo que va antes del primer espacio («TYCON_SESSION_GUARD=1 lo prende» → TYCON_SESSION_GUARD=1)
const variableDe = (s) => String(s).split(' ')[0];

test('2.57 · Effects_CadaPiezaTraeSuIngles @story-2.57 @ac-2', () => {
  const doc = readJson(ROOT, managed.EFFECTS_FILE);
  assert.deepStrictEqual(managed.effectProblems(doc), [], 'la lista real pasa su validación');
  const sinIngles = doc.effects.filter((e) => !(e.en && e.en.title && e.en.does)).map((e) => e.id || e.id_pattern);
  assert.deepStrictEqual(sinIngles, [], `piezas sin su inglés (en.title y en.does): ${sinIngles.join(', ')}`);
  for (const e of doc.effects) {
    const name = e.id || e.id_pattern;
    assert.notStrictEqual(e.en.title, e.title, `${name}: en.title es el castellano`);
    assert.notStrictEqual(e.en.does, e.does, `${name}: en.does es el castellano`);
    const conFrase = typeof e.switch === 'string' && e.switch.trim() !== variableDe(e.switch);
    assert.strictEqual('switch' in e.en, conFrase, `${name}: en.switch va sólo cuando el interruptor trae una frase («${e.switch}»)`);
  }
  // las cuatro con frase, con la misma variable adelante
  const conFrase = doc.effects.filter((e) => e.en.switch);
  assert.strictEqual(conFrase.length, 4, `las piezas con frase en el interruptor: ${conFrase.map((e) => e.id).join(', ')}`);
  for (const e of conFrase) assert.strictEqual(variableDe(e.en.switch), variableDe(e.switch), `${e.id}: la misma variable`);
  // la validación mira la forma de `en` cuando está; una pieza sin `en` no es un problema de la validación
  const sample = doc.effects.find((e) => e.id === 'PreToolUse:@tcg:session-collision-guard.js');
  const bad = (en) => managed.effectProblems({ effects: [Object.assign({}, sample, { en })] });
  const sinEn = Object.assign({}, sample); delete sinEn.en;
  assert.deepStrictEqual(managed.effectProblems({ effects: [sinEn] }), [], 'una pieza sin en: no es problema de la validación');
  assert.ok(bad({ ...sample.en, color: 'x' }).some((m) => m.includes('session-collision-guard') && m.includes('color')), 'un campo de más en en');
  assert.ok(bad({ ...sample.en, does: ' ' }).some((m) => m.includes('en.does')), 'un en.does vacío');
  assert.ok(bad('Blocks git').some((m) => m.includes('session-collision-guard') && m.includes('«en» es un objeto')), 'un en que no es un objeto');
  assert.ok(bad({ ...sample.en, title: '' }).some((m) => m.includes('en.title')), 'un en.title vacío');
  assert.ok(bad({ ...sample.en, title: 'x'.repeat(71) }).some((m) => m.includes('en.title')), 'un en.title de más de 70 caracteres, como title');
  const { switch: _sw, ...sinSwitch } = sample.en;
  assert.ok(bad(sinSwitch).some((m) => m.includes('falta «en.switch»')), 'un interruptor con frase sin en.switch');
  assert.ok(bad({ ...sample.en, switch: 'TYCON_OTHER_GUARD=1 turns it on' }).some((m) => m.includes('en.switch')), 'otra variable en en.switch');
  const sinFrase = Object.assign({}, doc.effects.find((e) => e.id === 'PreToolUse:@tcg:safety-guard-pre.sh'));
  sinFrase.en = { ...sinFrase.en, switch: 'TYCON_SAFETY_GUARD=0 turns it off' };
  assert.ok(managed.effectProblems({ effects: [sinFrase] }).some((m) => m.includes('en.switch')), 'en.switch sin frase en el interruptor');
});

test('2.57 · Effects_ElInglesNoTraeCastellano @story-2.57 @ac-3', () => {
  const doc = readJson(ROOT, managed.EFFECTS_FILE);
  const textos = doc.effects.flatMap((e) => (e.en ? [e.en.title, e.en.does, e.en.switch] : [])).filter(Boolean);
  assert.ok(textos.length >= doc.effects.length * 2, `cada pieza con su inglés (${textos.length} textos)`);
  // las variables de los interruptores y los nombres de archivo no son castellano: van tal cual
  const restos = enCastellano(textos);
  assert.deepStrictEqual(restos, [], `inglés del catálogo con castellano:\n${restos.join('\n')}`);
  // el detector, contra un texto con castellano: rojo
  assert.deepStrictEqual(enCastellano(['Frena git si otra sesión usa la copia']), ['Frena git si otra sesión usa la copia']);
});

// la variable de seguridad de Windows se escribe sólo en Windows: fuera de ahí el plan y la pregunta del perfil no la
// cuentan como ajuste, en ninguno de los dos perfiles
test('Effects_AjusteSoloDeWindows_NoSeCuentaFueraDeWindows @fix-T-908', () => {
  const eff = managed.readEffects(ROOT);
  assert.ok(eff.ok, eff.reason);
  const Q = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'questions.js'));
  for (const p of ['minimal', 'full']) {
    assert.strictEqual(Q.profileCounts(eff.effects, p, 'win32').settings, Q.profileCounts(eff.effects, p, 'darwin').settings + 1, `${p}: en Windows, uno más`);
  }
  const plan = (platform) => Q.shortPlan({ effects: eff.effects, profile: 'minimal', version: '1.0.0', tree: ROOT, platform }).join('\n');
  assert.notStrictEqual(plan('win32'), plan('darwin'), 'el plan corto del mínimo cuenta distinto en Windows y en Mac');
});
