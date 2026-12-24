#!/usr/bin/env node
'use strict';
/**
 * shadow-mode.js — el modo sombra de los frenos nuevos: una regla nueva que no es de seguridad arranca anotando lo que
 * habría frenado, sin frenar, y con fecha de salida. Al vencer no cambia nada sola: decide una persona.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Un freno nuevo frenaba desde el primer día, y si frenaba de más se sabía por las quejas, no por los números. Los plazos
 * de gracia del código (`*_FROM`, scripts/tools/grace-deadlines.js) entran avisando, pero pasan a frenar solos en su
 * fecha, sin que nadie mire los datos. Con la sombra, el día de salida decide una persona con lo que la regla habría
 * frenado. Lo aprobó el dueño del arnés el 5/12/2026 (T-543).
 *
 * ── QUÉ HACE ──────────────────────────────────────────────────────────────────────────────────────────────────────
 * Un freno nuevo pregunta `blocks({ guard, rule, cmd, session })` antes de frenar:
 *   · true: frena como siempre (y anota su `bloqueo`, como hoy);
 *   · false: la regla está en sombra. Ya quedó anotada una línea `sombra` en frenos.jsonl (guard-record.js, sin el texto
 *     del comando, porque esa línea sube al buzón) y el texto en la muestra local `shadow-samples.jsonl` (no sube; hasta
 *     20 por regla, para poder juzgarlos). El freno deja pasar sin decirle nada al agente: un aviso torcería lo que se mide.
 * Está en sombra sólo si se cumple todo:
 *   1. el perfil del equipo (`team-repos.json → shadow.rules`, del árbol del arnés) la declara, con su fecha de salida a
 *      30 días como mucho (60 con la única prórroga) y quién decide. Lo valida team-repos.js: una entrada mal escrita deja
 *      la sección sin usar. O la declara el código (`IN_CODE`, con lo mismo), para todas las organizaciones;
 *   2. no es de seguridad, de producción ni de firmas (`EXCLUDED`, una lista cerrada acá, no en el perfil: ninguna
 *      organización la puede ampliar);
 *   3. es nueva: un freno que ya frenaba antes de la sombra (`BEFORE_SHADOW`) no entra. La sombra no afloja nada.
 *   4. no salió ya de la sombra con otra decisión (`DECIDED`: sólo avisa); su entrada vieja en un perfil no vale.
 * Cualquier otra cosa —sin perfil, perfil ilegible, sin la entrada, un error— frena. En la duda no se abre.
 * Vencida, la regla sigue en sombra y el informe lo dice: nunca pasa a frenar sola. Al decidir, la entrada sale del
 * perfil con un pedido (frena, o se retira la regla) y su muestra se borra (`forget`).
 *
 * Todo freno nuevo de guard-record.js declara `sombra: true` (sabe preguntar) o está en los excluidos:
 * `missingShadowSupport` lo mira, y shadow-mode.test.js lo exige.
 *
 * Uso:
 *   node scripts/lib/shadow-mode.js report [--json]        las reglas en sombra: veces, sesiones, muestra y vencimiento
 *   node scripts/lib/shadow-mode.js forget <freno> <regla> borra la muestra local de una regla ya decidida
 *   node scripts/lib/shadow-mode.js answer <hecho> [ok|failed|missing] [bash|powershell]   qué contesta el reglamento
 *     (scripts/lib/command-rules.json) por ese hecho, con el detalle por la entrada: respuesta, regla, motivo y alternativa,
 *     cada uno terminado en un NUL. Siempre sale 0: lo que no sabe contestar es `stop` sin regla.
 * Salida: 0 · 2 uso.
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SAMPLES_FILE = 'shadow-samples.jsonl';
const SAMPLES_MAX = 20;

// los que frenan desde el día uno, siempre: el freno entero, o una regla suya, con el porqué
const EXCLUDED = {
  'safety-guard': { all: 'seguridad' },
  'prod-access-guard': { all: 'producción' },
  'public-push-guard': { all: 'seguridad (lo que se publica)' },
  'internal-history': { all: 'seguridad (lo que se publica)' },
  'new-names': { all: 'seguridad (lo que se publica)' },
  'on-frontmatter-write': { rules: { 'exencion-nueva': 'una firma de una persona', 'estado-a-mano': 'una firma de una persona' } },
};

// las reglas que ya salieron de la sombra con una decisión que no es frenar: no vuelven a ella aunque un perfil viejo las
// nombre, y su entrada no se avisa como por vencer. Una que pasa a frenar no va acá: sale del perfil y frena
const DECIDED = {
  'test-scope-guard': { 'salida-cortada': 'sólo avisa, nunca frena: en sombra habría frenado 851 veces en 64 sesiones (scripts/lib/test-output-cut.js)' },
};

// los frenos y sus reglas cuando llegó la sombra (5/12/2026): ya frenaban, y la sombra no los afloja. Es una foto: no se
// actualiza. Un freno nuevo no va acá: declara `sombra: true` en guard-record.js o entra en los excluidos
const BEFORE_SHADOW = {
  'test-scope-guard': ['suite-completa'],
  'pr-uno-por-repo': ['pr-duplicado'],
  'pr-sin-auto-complete': ['sin-auto-complete'],
  'push-referencia-fantasma': ['referencia-fantasma'],
  'on-frontmatter-write': ['evidencia-ausente', 'evidencia-vieja', 'e2e-gate-rojo', 'evidencia-ok', 'sin-superficie-runtime', 'exenta', 'exencion-nueva', 'estado-a-mano'],
  'on-pre-commit': ['advisors-gate', 'roster', 'evidencia-ausente', 'evidencia-fallida', 'evidencia-incompleta', 'sin-playwright', 'matriz-roja',
    'matriz-estructural', 'self-audit', 'convergencia', 'evidencia-ok', 'sin-superficie-runtime', 'exenta'],
  'engram-manifest': ['entradas-perdidas', 'chunk-sin-entrada', 'deriva-heredada', 'no-pude-medir', 'sano'],
  'on-dod-evidence-guard': ['escritura-manual', 'archivo-exento'],
  'spanish-names': ['new-spanish-name', 'ceiling-raised', 'could-not-look', 'other-repo-missing', 'disabled', 'clean'],
  'session-cap-guard': ['tope'],
  'clear-session': ['otra-sesion'],
  // el freno de escrituras por consola frenaba antes de anotar en el registro (T-1027)
  'on-bash-write-gate': ['historia-por-consola', 'estado-del-pipeline', 'constancia', 'carril', 'guardar', 'otra', 'carpeta-sin-resolver', 'escritura'],
};

const stateDir = (home) => require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
const today = (now) => new Date(now).toISOString().slice(0, 10);
const dayMs = (d) => Date.parse(`${d}T00:00:00Z`);

// las reglas que entran en sombra desde el código, para todas las organizaciones: las que se midieron con falsos
// positivos y no pueden frenar en ninguna máquina hasta que alguien decida. Llevan lo mismo que una del perfil (fecha
// de salida a 30 días, quién decide, por qué) y salen en el informe y en el aviso de vencimiento. Su freno las anota con
// `recordShadow` (la línea y la muestra) mientras su propio código diga sombra: no cambian lo que decide `blocks`, que
// sigue leyendo sólo el perfil. Decidir es sacarlas de acá con un pedido, en el mismo commit que cambia su freno (pasa a
// frenar, o se retira la regla). En el informe, una del perfil con el mismo freno y regla manda sobre la de acá
const IN_CODE = [
  { guard: 'test-scope-guard', rule: 'pase-abierto', from: '2026-12-06', until: '2027-01-05', decides: 'el dueño del arnés',
    why: 'scripts/lib/pass-open-tests.js: medida con 400 frenos de más en 53 sesiones (el gancho no ve el fin del pase)' },
  // `from`: desde que se programó (antes del merge no hay anotaciones); `until`: el merge previsto más 14 días, que se corre
  // en el mismo pedido si el merge se demora
  { guard: 'pre-push-repo-rules', rule: 'pruebas-de-lo-tocado', from: '2026-12-09', until: '2026-12-25', decides: 'el dueño del arnés',
    why: 'scripts/hooks/pre-push-repo-rules.js: un rojo de las pruebas de lo tocado (scripts/tools/test-changed.js) frenaría el empuje; regla nueva, se mide antes de frenar' },
];

/** Las reglas en sombra del perfil del equipo, ya validadas por team-repos.js; `[]` si no hay o no se pueden leer. */
function profileEntries(tree) {
  let text;
  try { text = fs.readFileSync(path.join(tree || ROOT, 'team-repos.json'), 'utf8'); } catch (_) { return []; }
  const r = require('./team-repos.js').parse(text.replace(/^﻿/, ''));
  const sec = r && r.data && r.data.shadow;
  return sec && Array.isArray(sec.rules) ? sec.rules : [];
}

/**
 * Las del informe: las del perfil, y después las del código que el perfil no nombra. Las del código se suman al leer el
 * árbol del arnés (sin `tree`), no el de una prueba, salvo que la prueba las pase en `inCode`.
 */
function reportEntries(tree, inCode) {
  const perfil = profileEntries(tree);
  const delCodigo = inCode || (tree ? [] : IN_CODE);
  return [...perfil, ...delCodigo.filter((c) => !perfil.some((e) => e && e.guard === c.guard && e.rule === c.rule))];
}

/** Por qué una regla no puede estar en sombra nunca, o null si puede. */
function neverShadow(guard, rule) {
  const ex = EXCLUDED[guard];
  if (ex && ex.all) return `${guard} es de ${ex.all}: frena desde el día uno`;
  if (ex && ex.rules && ex.rules[rule]) return `${guard}/${rule} es ${ex.rules[rule]}: frena desde el día uno`;
  if (BEFORE_SHADOW[guard] && BEFORE_SHADOW[guard].includes(rule)) return `${guard}/${rule} ya frenaba antes de la sombra: la sombra no afloja nada`;
  if (DECIDED[guard] && DECIDED[guard][rule]) return `${guard}/${rule} ya salió de la sombra: ${DECIDED[guard][rule]}`;
  return null;
}

/**
 * ¿La regla está en sombra? `{ shadow, reason, from?, until?, decides?, expired? }`. `entries` lo pasan las pruebas; si
 * no, se leen del perfil del equipo del árbol (`tree`, el del arnés).
 */
function decide({ guard, rule, tree = null, entries = null, now = Date.now() } = {}) {
  try {
    const never = neverShadow(guard, rule);
    if (never) return { shadow: false, reason: never };
    const e = (entries || profileEntries(tree)).find((x) => x && x.guard === guard && x.rule === rule);
    if (!e) return { shadow: false, reason: 'el perfil del equipo no la pone en sombra' };
    const expired = today(now) > e.until;
    return { shadow: true, from: e.from, until: e.until, decides: e.decides, expired,
      reason: expired ? `en sombra; venció el ${e.until} y sigue en sombra hasta que decida ${e.decides}` : `en sombra hasta el ${e.until}` };
  } catch (err) {
    return { shadow: false, reason: `no pude leer el modo sombra (${String((err && err.message) || err).split('\n')[0]})` };
  }
}

function readLines(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { return []; }
}

/** Guarda el texto en la muestra local, si la regla tiene menos de `SAMPLES_MAX`. Nunca tira. */
function keepSample({ guard, rule, cmd, session, home }) {
  try {
    const file = path.join(stateDir(home), SAMPLES_FILE);
    if (readLines(file).filter((s) => s.guard === guard && s.rule === rule).length >= SAMPLES_MAX) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify({ ts: new Date().toISOString(), guard, rule, session: session || null, text: String(cmd || '') })}\n`, 'utf8');
  } catch (_) { /* la muestra es ayuda: sin ella la línea de frenos.jsonl ya quedó */ }
}

/**
 * ¿El freno frena? true: frena como siempre. false: la regla está en sombra; ya quedó anotada (`sombra` en frenos.jsonl
 * y el texto en la muestra local). Un error frena.
 */
function blocks({ guard, rule, cmd, session = null, home = os.homedir(), tree = null, now = Date.now() } = {}) {
  const d = decide({ guard, rule, tree, now });
  if (!d.shadow) return true;
  recordShadow({ guard, rule, cmd, session, home });
  return false;
}

/** Anota lo que la regla habría frenado: la línea `sombra` en frenos.jsonl y el texto en la muestra local. Nunca tira. */
function recordShadow({ guard, rule, cmd, session = null, home = os.homedir() } = {}) {
  try { require('./guard-record.js').anotar({ freno: guard, regla: rule, veredicto: 'sombra', cmd, home, sesion: session }); } catch (_) { /* anotar nunca tira */ }
  keepSample({ guard, rule, cmd, session, home });
}

/** Las líneas `sombra` del registro de frenos: descarta sin leerla como JSON cualquier línea que no lo sea (pesa megas). */
function shadowLines(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('"sombra"'))
      .map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter((l) => l && l.veredicto === 'sombra');
  } catch (_) { return []; }
}

/**
 * La ficha de cada regla en sombra del perfil: veces, sesiones, muestra, vencimiento y quién decide. `which(entrada,
 * hoy)` elige las reglas; sin ninguna elegida no abre el registro de frenos ni la muestra.
 */
function report({ home = os.homedir(), tree = null, now = Date.now(), which = null, inCode = null } = {}) {
  const entries = reportEntries(tree, inCode).filter((e) => !which || which(e, today(now)));
  if (!entries.length) return [];
  const dir = stateDir(home);
  const lines = shadowLines(path.join(dir, 'frenos.jsonl'));
  const samples = readLines(path.join(dir, SAMPLES_FILE));
  return entries.map((e) => {
    const never = neverShadow(e.guard, e.rule);
    const mine = lines.filter((l) => l.freno === e.guard && l.regla === e.rule && String(l.ts).slice(0, 10) >= e.from);
    return { guard: e.guard, rule: e.rule, from: e.from, until: e.until, decides: e.decides, why: e.why, extended: e.extended === true,
      ...(never ? { ignored: never } : {}),
      times: mine.length, sessions: new Set(mine.map((l) => l.sesion).filter(Boolean)).size,
      samples: samples.filter((s) => s.guard === e.guard && s.rule === e.rule).length,
      expired: today(now) > e.until, daysLeft: Math.round((dayMs(e.until) - dayMs(today(now))) / 864e5) };
  });
}

/** ¿La máquina tiene historial de frenos? Mira el tamaño del registro, sin leerlo (pesa megas). Nunca tira. */
function hasHistory(home = os.homedir()) {
  try { return fs.statSync(path.join(stateDir(home), 'frenos.jsonl')).size > 0; } catch (_) { return false; }
}

/** Las fichas en palabras, una por renglón. */
function reportText(fichas) {
  if (!fichas.length) return 'ninguna regla en sombra en el perfil del equipo';
  const veces = (n) => `${n} ${n === 1 ? 'vez' : 'veces'}`;
  const sesiones = (n) => `${n} ${n === 1 ? 'sesión' : 'sesiones'}`;
  return fichas.map((f) => {
    if (f.ignored) return `· ${f.guard}/${f.rule}: el perfil la pone en sombra y no vale (${f.ignored})`;
    const base = `· ${f.guard}/${f.rule}: habría frenado ${veces(f.times)} en ${sesiones(f.sessions)} desde el ${f.from}; ${f.samples} en la muestra`;
    if (f.expired) {
      return `${base}. Venció el ${f.until}: sigue en sombra hasta que decide ${f.decides} — frenar, retirar o prorrogar una vez${f.extended ? ' (ya se prorrogó: frenar o retirar)' : ''}`;
    }
    return `${base}. Vence el ${f.until} (faltan ${f.daysLeft} días); decide ${f.decides}`;
  }).join('\n');
}

/** Los frenos de `frenos` que no saben estar en sombra y no están en los excluidos ni en la foto de antes. */
function missingShadowSupport(frenos) {
  return Object.keys(frenos).filter((g) => !(EXCLUDED[g] && EXCLUDED[g].all) && !BEFORE_SHADOW[g] && !(frenos[g] && frenos[g].sombra === true));
}

/** Borra la muestra local de una regla ya decidida; devuelve cuántas borró. */
function forget({ guard, rule, home = os.homedir() } = {}) {
  const file = path.join(stateDir(home), SAMPLES_FILE);
  const all = readLines(file);
  const keep = all.filter((s) => !(s.guard === guard && s.rule === rule));
  if (keep.length === all.length) return 0;
  fs.writeFileSync(file, keep.map((s) => `${JSON.stringify(s)}\n`).join(''), 'utf8');
  return all.length - keep.length;
}

// ── El reglamento de los frenos (decisión 91) ────────────────────────────────────────────────────────────────────
// La tabla `command-rules.json` dice, por cada hecho que un freno puede ver, qué contesta y con qué texto. `answer` es
// pura: no lee el perfil, no anota, no mira la emergencia ni sale; eso queda en quien pregunta. La lectura del hecho
// elige la celda: `ok` → `answer`, `failed` (su lector se cayó) → `failed`, `missing` (su lector falta) → `missing`.
// Lo que no sabe contestar (un hecho que la tabla no tiene, la tabla rota, una celda que no es una respuesta) es `stop`
// sin regla, con el porqué: quien pregunta frena con un cartel corto.
const RULES_FILE = path.join(__dirname, 'command-rules.json');
const ANSWERS = ['pass', 'warn', 'ask', 'stop'];
const READ_CELL = { ok: 'answer', failed: 'failed', missing: 'missing' };

/** Las filas de la tabla; tira si no se puede leer o no es una lista. */
function rulesTable(file = RULES_FILE) {
  const rows = JSON.parse(fs.readFileSync(file, 'utf8')).rules;
  if (!Array.isArray(rows)) throw new Error('la tabla no trae la lista «rules»');
  return rows;
}

/** El texto con sus `{nombre}` llenos: `{detail}` con el detalle si es texto; si es un objeto, cada nombre con su valor. */
function fill(text, detail) {
  const vals = detail && typeof detail === 'object' ? detail : { detail: detail == null ? '' : String(detail) };
  return String(text || '').replace(/\{([a-z]+)\}/gi, (m, k) => (Object.prototype.hasOwnProperty.call(vals, k) ? String(vals[k]) : m));
}

/** Qué contesta el reglamento por un hecho: `{ answer, rule, why, next, sign }`. Nunca tira. */
function answer({ fact, read = 'ok', form = 'bash', detail = '' } = {}, { table = null, file = RULES_FILE } = {}) {
  const unclear = (why) => ({ answer: 'stop', rule: '', why, next: '', sign: null });
  try {
    const row = (table || rulesTable(file)).find((r) => r && r.fact === fact);
    if (!row) return unclear(`el reglamento no tiene el hecho «${fact}»`);
    const got = row[READ_CELL[read]];
    if (!ANSWERS.includes(got)) return unclear(`el reglamento no tiene una respuesta para «${fact}» con la lectura «${read}»`);
    const t = form === 'powershell' && row.powershell ? row.powershell : row;
    return { answer: got, rule: String(row.rule || ''), why: fill(t.why, detail), next: fill(t.next, detail), sign: row.sign || null };
  } catch (err) {
    return unclear(`no pude leer el reglamento (${String((err && err.message) || err).split('\n')[0]})`);
  }
}

module.exports = { decide, blocks, recordShadow, report, reportText, hasHistory, today, missingShadowSupport, forget, answer, rulesTable, EXCLUDED, BEFORE_SHADOW,
  DECIDED, IN_CODE, SAMPLES_MAX, RULES_FILE };

if (require.main === module) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'answer') {
    // `answer <hecho> [lectura] [forma]`, con el detalle por la entrada estándar: respuesta, regla, motivo y alternativa,
    // cada uno seguido de un NUL (un texto puede tener varios renglones)
    let detail = '';
    try { detail = fs.readFileSync(0, 'utf8'); } catch (_) { /* sin entrada, sin detalle */ }
    const r = answer({ fact: a, read: b || 'ok', form: process.argv[5] || 'bash', detail });
    process.stdout.write([r.answer, r.rule, r.why, r.next].map((s) => `${String(s).replace(/\0/g, '')}\0`).join(''));
  } else if (cmd === 'report') {
    const fichas = report();
    process.stdout.write(`${process.argv.includes('--json') ? JSON.stringify(fichas, null, 2) : reportText(fichas)}\n`);
  } else if (cmd === 'forget' && a && b) {
    process.stdout.write(`borré ${forget({ guard: a, rule: b })} caso(s) de la muestra de ${a}/${b}\n`);
  } else {
    process.stderr.write('uso: shadow-mode.js report [--json] | forget <freno> <regla> | answer <hecho> [lectura] [forma]\n');
    process.exit(2);
  }
}
