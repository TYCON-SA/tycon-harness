#!/usr/bin/env node
/**
 * why-blocked.js — «¿por qué me frenó?» y «¿me frenaría?», a pedido y sin cambiar nada.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Un freno para un comando y su mensaje queda en el hilo. Después, entender por qué paró cuesta vueltas: buscar el
 * mensaje, la regla y su motivo, y cómo se sigue. Y antes de correr algo que puede frenar no había cómo preguntarlo sin
 * correrlo. El aviso why-blocked-notice.js le pasa al asistente el último freno sólo cuando la persona lo pregunta;
 * esto lo da en la consola, para cualquiera, con los últimos frenos y no sólo el último.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 *   recent  Los últimos frenos de la sesión, en llano: a qué hora, qué comando, la regla con su motivo (el de la tabla
 *           de guides/safety-guard.md, si es una regla de ahí), qué dijo el freno y cómo se sigue. Lee el hilo de la
 *           sesión (la de CLAUDE_CODE_SESSION_ID o CODEX_SESSION_ID, o la que se nombra); no escribe nada.
 *   check   «¿Me frenaría este comando?»: arma el evento que la herramienta le pasa a los frenos antes de un comando de
 *           consola y se lo da a los frenos instalados que sólo deciden. El comando NO se corre. Los frenos corren en
 *           una casa de juguete (una carpeta temporal como HOME, sin las variables TYCON_* de la sesión): no ven firmas
 *           ni ejecuciones en curso, y lo que anotan queda en esa carpeta, que se borra. Sí ven lo que el gancho real
 *           usa para decidir y no anota (T-1094): dónde está instalado el arnés (enlaces a sus carpetas, así un guion
 *           del arnés instalado se juzga como en el gancho) y una copia de la configuración de la máquina (sin credenciales)
 *           y del estado del mecanismo. Con `-- <comando…>` la terminal ya partió el comando en palabras y les sacó las comillas:
 *           cada palabra vuelve con las suyas, y una redirección de entrada (`< archivo`) se la quedó la terminal, que
 *           se avisa; con --stdin el comando llega tal cual.
 *           Los ganchos que hacen trabajo además de decidir (exportar la memoria, correr controles al commitear) y el
 *           freno de producción no se adelantan: se nombran y dicen lo suyo al correr (el de producción, siempre: no está
 *           en la lista de ganchos de la persona, y sin nombrarlo un «pasa» parecía incluirlo).
 *
 * 🔴 SÓLO INFORMA. No corre el comando, no firma, no aprueba, no gasta ni guarda una firma y no escribe en el registro
 *    de frenos. Si un freno frenaría, el camino es el que dice su mensaje; probar otras formas del comando hasta que
 *    pase es esquivar el freno, y la salida lo dice.
 *
 * Uso:
 *   node why-blocked.js recent [--limit N] [--session <id>] [--transcript <hilo.jsonl>] [--json]
 *   node why-blocked.js check [--cwd <carpeta>] [--json] -- <comando…>
 *   node why-blocked.js check [--cwd <carpeta>] [--json] --stdin          (el comando por la entrada estándar)
 * Salida: 0 contestó (también «no hubo frenos» y «te frenaría») · 2 no pude (uso, sin hilo, sin configuración).
 * Red: scripts/tests/why-blocked-tool.test.js.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
const WB = require(path.join(ROOT, 'scripts', 'hooks', 'why-blocked-notice.js'));
const INSTALLED = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'installed-tree.js'));

const COMMAND_MAX = 200;
const MESSAGE_MAX = 400;
const HOOK_TIMEOUT_MS = 20000;
// Los frenos de consola que sólo deciden: leen el comando (y git, o el estado de la máquina) y dicen sí o no.
const DECIDERS = {
  'safety-guard-pre.sh': 'freno de seguridad',
  'on-bash-write-gate.js': 'freno de escritura por consola',
  'test-scope-guard-pre.sh': 'freno de pruebas sin filtro',
  'public-push-guard.js': 'freno de publicación',
  'pr-auto-complete-guard.js': 'freno de pedidos armados a mano',
  'session-cap-guard.js': 'freno del tope de sesiones',
  'session-collision-guard.js': 'freno de dos sesiones en la misma copia',
  'background-question-guard.js': 'freno de las sesiones de fondo',
};
const HOW_RE = /^[\s>·•*(-]*(?:Cómo seguir:|Alternativa:|Salida:|Usá|Corré|Pedile|Si querés)/;

function usage(msg) {
  if (msg) process.stderr.write(`why-blocked.js: ${msg}\n`);
  process.stderr.write('uso: why-blocked.js recent [--limit N] [--session <id>] [--transcript <hilo.jsonl>] [--json]\n'
    + '     why-blocked.js check [--cwd <carpeta>] [--json] -- <comando…>  |  check … --stdin\n');
  return 2;
}

/** Las opciones con valor y las sueltas; lo que sigue a `--` es el comando. Null y el motivo si algo no se entiende. */
function parseArgs(argv, withValue, alone) {
  const o = { rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { o.rest = argv.slice(i + 1); break; }
    if (withValue.includes(a)) {
      if (i + 1 >= argv.length) return { error: `${a} necesita un valor` };
      o[a.slice(2)] = argv[++i];
    } else if (alone.includes(a)) o[a.slice(2)] = true;
    else return { error: `no entiendo «${a}»` };
  }
  return o;
}

// ── la regla y su motivo ──────────────────────────────────────────────────────────────────────────────────────────

/** `{ <regla>: <por qué> }` de la tabla de guides/safety-guard.md («| **FS-C1** | patrón | por qué |»), en llano. */
function ruleReasons(root = ROOT) {
  const out = {};
  let text = '';
  try { text = fs.readFileSync(path.join(root, 'guides', 'safety-guard.md'), 'utf8'); } catch { return out; }
  for (const line of text.split('\n')) {
    const m = /^\|\s*\*\*([A-Z]+-C\d+)\*\*\s*\|.*\|\s*([^|]+?)\s*\|\s*$/.exec(line);
    if (m && !out[m[1]]) out[m[1]] = m[2].replace(/`/g, '').replace(/\*\*/g, '');
  }
  return out;
}

/** La regla que nombra el mensaje: el código entre corchetes de la primera línea («BLOCK [GIT-C6]»), o null. */
function ruleOf(message) {
  const m = /\[([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\]/.exec(String(message || '').split('\n').slice(0, 3).join(' '));
  return m ? m[1] : null;
}

/** Lo que dijo el freno, en una línea: su «Motivo:», o la primera línea con texto. */
function saidOf(message) {
  const lines = String(message || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const motivo = lines.find((l) => /^Motivo:/.test(l));
  if (motivo) return motivo.replace(/^Motivo:\s*/, '');
  return lines.find((l) => !/^Comando:/.test(l)) || '';
}

/** Cómo se sigue según el freno: su renglón «Cómo seguir:», o el primero que da una salida; null si no lo dice. */
function howOf(message) {
  const lines = String(message || '').replace(/\\n/g, '\n').split('\n');
  let i = lines.findIndex((l) => /^\s*Cómo seguir:/.test(l));
  if (i < 0) i = lines.findIndex((l) => HOW_RE.test(l));
  if (i < 0) return null;
  // el renglón y su continuación: los que siguen con la misma sangría, mientras el anterior no cierre con punto
  const indent = (l) => l.length - l.trimStart().length;
  const parts = [lines[i].trim()];
  for (let j = i + 1; j < lines.length; j++) {
    const l = lines[j];
    if (!l.trim() || indent(l) < indent(lines[i]) || /\.$/.test(parts[parts.length - 1]) || /^\s*(?:[·•-]|[A-ZÁÉÍÓÚ][a-záéíóú ]+:)/.test(l)) break;
    parts.push(l.trim());
  }
  return parts.join(' ').replace(/^[>·•*(-]\s*/, '').replace(/^(?:Cómo seguir|Alternativa|Salida):\s*/, '');
}

/** Un comando en una línea, tapado y cortado. */
const oneLine = (s, max) => WB.clean(String(s || '').replace(/\s+/g, ' '), max);

/** Una línea por campo de un freno, ya tapada y cortada. */
function explain(message, reasons) {
  const rule = ruleOf(message);
  const how = howOf(message);
  return {
    rule,
    why: rule && reasons[rule] ? reasons[rule] : null,
    said: WB.clean(saidOf(message), MESSAGE_MAX),
    how: how ? WB.clean(how, MESSAGE_MAX) : null,
  };
}

// ── recent ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** El hilo de una sesión: el de Claude Code (`<claude>/projects/<carpeta>/<id>.jsonl`) o el de Codex (`~/.codex/sessions/…<id>.jsonl`). */
function findTranscript(sessionId, home = os.homedir()) {
  if (!/^[A-Za-z0-9-]{6,}$/.test(String(sessionId || ''))) return null;
  const projects = path.join(TH.claudeDir(home), 'projects');
  try {
    for (const d of fs.readdirSync(projects)) {
      const p = path.join(projects, d, `${sessionId}.jsonl`);
      if (fs.existsSync(p)) return p;
    }
  } catch { /* sin Claude Code */ }
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isFile() && e.name.endsWith(`${sessionId}.jsonl`)) return p;
      if (e.isDirectory() && depth > 0) { const f = walk(p, depth - 1); if (f) return f; }
    }
    return null;
  };
  return walk(path.join(home, '.codex', 'sessions'), 3);
}

// sin hora, «--:--»: `new Date(null)` es el 1/1/1970, y mostrarlo daba las 21:00
const clock = (iso) => { const d = iso ? new Date(iso) : null; return !d || Number.isNaN(d.getTime()) ? '--:--' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

function recent(argv, { env = process.env, home = os.homedir(), out = process.stdout } = {}) {
  const o = parseArgs(argv, ['--limit', '--session', '--transcript'], ['--json']);
  if (o.error) return usage(o.error);
  const limit = o.limit === undefined ? 5 : Number(o.limit);
  if (!Number.isInteger(limit) || limit < 1) return usage('--limit va con un número entero mayor que 0');
  const session = o.session || env.CLAUDE_CODE_SESSION_ID || env.CODEX_SESSION_ID || '';
  const tp = o.transcript || findTranscript(session, home);
  if (!tp) {
    process.stderr.write(session
      ? `why-blocked.js: no encontré el hilo de la sesión ${String(session).slice(0, 36)}: pasalo con --transcript <hilo.jsonl>\n`
      : 'why-blocked.js: no sé de qué sesión: corré esto desde la sesión, o pasá --session <id> o --transcript <hilo.jsonl>\n');
    return 2;
  }
  let records;
  try { records = WB.readRecords(tp); } catch (e) {
    process.stderr.write(`why-blocked.js: no pude leer el hilo (${e.code || e.message})\n`);
    return 2;
  }
  const reasons = ruleReasons();
  const brakes = WB.brakesOf(records).slice(-limit).map((b) => ({ at: b.at || null, command: oneLine(b.command, COMMAND_MAX), ...explain(b.message, reasons) }));
  if (o.json) { out.write(`${JSON.stringify({ brakes }, null, 2)}\n`); return 0; }
  if (!brakes.length) { out.write('En esta sesión no hubo ningún freno antes de una herramienta.\n'); return 0; }
  const L = [`Los últimos ${brakes.length} freno(s) de esta sesión, del más viejo al más nuevo:`];
  for (const b of brakes) {
    L.push('', `· ${clock(b.at)} — ${b.command || '(sin comando a la vista)'}`);
    if (b.rule) L.push(`  Regla: ${b.rule}${b.why ? ` · por qué existe: ${b.why}` : ''}`);
    L.push(`  Qué dijo: ${b.said || '(sin texto)'}`);
    L.push(`  Cómo seguir: ${b.how || 'el freno no lo dice: preguntale a la persona'}`);
  }
  out.write(`${L.join('\n')}\n`);
  return 0;
}

// ── check ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Los ganchos antes de una herramienta de consola, de la configuración de Claude Code: `[{ command, script }]`. */
function consoleHooks(home = os.homedir()) {
  const file = path.join(TH.claudeDir(home), 'settings.json');
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = [];
  for (const m of ((doc && doc.hooks) || {}).PreToolUse || []) {
    let re;
    try { re = new RegExp(`^(?:${m.matcher || '.*'})$`); } catch { continue; }
    if (!re.test('Bash')) continue;
    for (const h of m.hooks || []) {
      if (!h || typeof h.command !== 'string') continue;
      // la entrada única de los frenos de consola (pre-bash.js, historia 10.27) se abre en sus frenos: cada uno se
      // consulta solo, como cuando estaban sueltos. Su línea nombra a todos; con el último nombre de la línea, se lanzaría
      // el grupo entero rotulado con el nombre de un solo freno
      if (/[\\/]pre-bash\.js"(?=\s|$)/.test(h.command)) {
        for (const x of h.command.matchAll(/--member\s+"([^"]*)"\s+"([^"]*)"/g)) {
          let mre;
          try { mre = new RegExp(`^(?:${x[2] || '.*'})$`); } catch { continue; }
          if (!mre.test('Bash')) continue;
          const script = path.basename(x[1]);
          // un freno en bash, en Windows, por el lanzador que busca el bash de Git (como lo registraba el instalador)
          const sh = process.platform === 'win32' ? `"${process.execPath}" "${path.join(__dirname, '..', 'lib', 'run-sh-hook.js')}" "${x[1]}"` : `bash "${x[1]}"`;
          out.push({ command: /\.sh$/i.test(script) ? sh : `"${process.execPath}" "${x[1]}"`, script });
        }
        continue;
      }
      const names = [...h.command.matchAll(/([^\s"'\\/]+\.(?:js|sh))["']?(?=\s|$)/g)].map((x) => x[1]);
      out.push({ command: h.command, script: names.length ? names[names.length - 1] : h.command.slice(0, 60) });
    }
  }
  return out;
}

/** La respuesta de un freno al evento: `{ verdict: 'pasa'|'frena'|'pregunta'|'no-pude', message }`. */
function verdictOf(r) {
  if (r.error || r.status === null) return { verdict: 'no-pude', message: r.error ? (r.error.code || r.error.message) : 'no terminó a tiempo' };
  const stdout = String(r.stdout || '');
  const stderr = String(r.stderr || '');
  let j = null;
  try { j = stdout.trim().startsWith('{') ? JSON.parse(stdout) : null; } catch { j = null; }
  const hs = j && j.hookSpecificOutput;
  if (hs && hs.permissionDecision === 'deny') return { verdict: 'frena', message: String(hs.permissionDecisionReason || '') };
  if (hs && hs.permissionDecision === 'ask') return { verdict: 'pregunta', message: String(hs.permissionDecisionReason || '') };
  if (j && j.decision === 'block') return { verdict: 'frena', message: String(j.reason || '') };
  if (r.status === 2) return { verdict: 'frena', message: stderr };
  return { verdict: 'pasa', message: '' };
}

/** El ambiente de la casa de juguete: nada de la sesión salvo el PATH y el idioma. */
function toyEnv(home, env = process.env) {
  const out = { PATH: env.PATH || '', HOME: home, TMPDIR: home, LANG: env.LANG || 'en_US.UTF-8' };
  if (process.platform === 'win32') {
    for (const k of ['SystemRoot', 'ComSpec', 'PATHEXT', 'windir']) if (env[k]) out[k] = env[k];
    Object.assign(out, { USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), TEMP: home, TMP: home });
  }
  return out;
}

/**
 * Una palabra como la escribiría la terminal para que llegue igual: sin comillas si no tiene nada que la terminal lea,
 * entre comillas simples si no. En una asignación (`FOO=a b`) van sólo en el valor, para que siga siendo una asignación.
 */
function quoteWord(w) {
  if (/^[A-Za-z0-9_@%+:,./=-]+$/.test(w) && !/^=/.test(w)) return w;
  const q = (s) => `'${s.replace(/'/g, "'\\''")}'`;
  const asig = /^([A-Za-z_][A-Za-z0-9_]*(?:\[[A-Za-z0-9_]*\])?\+?=)([\s\S]*)$/.exec(w);
  return asig ? asig[1] + (asig[2] === '' ? '' : quoteWord(asig[2]) === asig[2] ? asig[2] : q(asig[2])) : q(w);
}

/**
 * El comando de la forma `-- <comando…>`: una sola palabra es el comando entero, tal cual (`-- 'a | b'`); varias son las
 * palabras que la terminal ya separó y les sacó las comillas, y cada una vuelve con las suyas. Unirlas con espacios
 * le daba a los frenos otro comando: `-- echo 'x; bash g.sh'` llegaba como `echo x; bash g.sh` (T-1094).
 */
function commandOfWords(words) {
  return words.length === 1 ? words[0] : words.map(quoteWord).join(' ');
}

/** ¿La entrada estándar es un archivo? Con `-- <comando…>` eso es un `< archivo` del comando que se quedó la terminal. */
function stdinIsFile() {
  try { return fs.fstatSync(0).isFile(); } catch { return false; }
}

/**
 * Lo que la casa de juguete necesita de la máquina para decidir como el gancho real, sin que los frenos anoten en la
 * casa de quien pregunta: dónde está instalado el arnés (enlaces a sus carpetas, que los frenos leen y no escriben; sin
 * ellos un guion del arnés instalado, que el gancho no lee, salía frenado) y una copia de dos archivos chicos, la
 * configuración de la máquina (sin sus credenciales) y el estado del mecanismo (si bajó una versión, que decide qué carpetas cuentan como
 * instaladas). El resto del estado (firmas, ejecuciones en curso, los registros) no se copia. Lo que no se puede
 * enlazar o copiar se deja: la consulta sigue, con menos parecido.
 */
function mirrorMachine(home, toy) {
  const link = (target, at) => {
    let real;
    try { real = fs.realpathSync(target); } catch { return; }
    try {
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.symlinkSync(real, at, process.platform === 'win32' ? 'junction' : 'dir');
    } catch { /* sin enlace: esa carpeta no se ve */ }
  };
  const copy = (from, to) => {
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    } catch { /* sin copia: la casa de juguete no lo tiene */ }
  };
  // la misma forma de casa: la propia (`.tycon/state`) o la de siempre, adentro de la carpeta de Claude Code
  const toyState = TH.livesInOwnHome(home) ? path.join(toy, '.tycon', 'state') : TH.legacyStateDir(toy);
  fs.mkdirSync(toyState, { recursive: true });
  copy(path.join(TH.stateDir(home), 'harness-state.json'), path.join(toyState, 'harness-state.json'));
  // la configuración sin sus credenciales: la copia puede quedar si cortan la consulta antes de borrar la casa
  try {
    const cfg = withoutSecrets(JSON.parse(fs.readFileSync(TH.configFile(home), 'utf8')));
    fs.mkdirSync(path.dirname(TH.configFile(toy)), { recursive: true });
    fs.writeFileSync(TH.configFile(toy), JSON.stringify(cfg, null, 2), { mode: 0o600 });
  } catch { /* sin configuración legible: la casa de juguete no la tiene */ }
  const place = TH.resolvePlace({ home });
  if (place.dir) link(place.dir, TH.placePath(toy));
  link(TH.installedSkillsDir(home), TH.installedSkillsDir(toy));
  // las demás carpetas instaladas viven al lado del estado propio: se enlazan con el nombre que tienen ahí, que no es
  // el de su carpeta real cuando son un enlace (una versión guardada, por ejemplo)
  const roots = INSTALLED.roots({ home });
  const ownRoot = path.dirname(TH.ownStateDir(home));
  let names = [];
  try { names = fs.readdirSync(ownRoot); } catch { /* sin casa propia */ }
  for (const n of names) {
    const r = INSTALLED.realPath(path.join(ownRoot, n));
    if (n === 'state' || !roots.includes(r) || (place.dir && INSTALLED.realPath(place.dir) === r)) continue;
    link(r, path.join(toy, '.tycon', n));
  }
}

/** Una copia de la configuración sin lo que parece una credencial (token, secreto, clave, contraseña), a cualquier profundidad. */
function withoutSecrets(v) {
  if (Array.isArray(v)) return v.map(withoutSecrets);
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) if (!/token|secret|password|passwd|credential|api.?key/i.test(k)) out[k] = withoutSecrets(x);
  return out;
}

const PROD_GUARD_NOT_CHECKED = 'Tampoco se adelanta el freno de producción, si esta máquina lo tiene: se instala aparte y dice lo suyo al correr.';

function check(argv, { env = process.env, home = os.homedir(), out = process.stdout, readStdin = () => fs.readFileSync(0, 'utf8'), inputIsFile = stdinIsFile } = {}) {
  const o = parseArgs(argv, ['--cwd'], ['--json', '--stdin']);
  if (o.error) return usage(o.error);
  const command = o.stdin ? String(readStdin() || '').replace(/\n$/, '') : commandOfWords(o.rest);
  const lostInput = !o.stdin && inputIsFile();
  if (!command.trim()) return usage('falta el comando: después de «--», o con --stdin');
  const cwd = path.resolve(o.cwd || process.cwd());
  let hooks;
  try { hooks = consoleHooks(home); } catch (e) {
    process.stderr.write(`why-blocked.js: no pude leer la configuración de los ganchos (${e.code || e.message}): no sé qué frenos hay instalados\n`);
    return 2;
  }
  const deciders = hooks.filter((h) => DECIDERS[h.script]);
  const skipped = [...new Set(hooks.filter((h) => !DECIDERS[h.script]).map((h) => h.script))];
  const toy = fs.mkdtempSync(path.join(os.tmpdir(), 'why-blocked-check-'));
  const reasons = ruleReasons();
  const answers = [];
  try {
    mirrorMachine(home, toy);
    const payload = JSON.stringify({
      session_id: 'why-blocked-check', transcript_path: '', cwd, hook_event_name: 'PreToolUse', permission_mode: 'default',
      tool_name: 'Bash', tool_input: { command, description: 'consulta de why-blocked.js: no se corre' },
    });
    for (const h of deciders) {
      const r = spawnSync(h.command, { shell: true, cwd, input: payload, env: toyEnv(toy, env), encoding: 'utf8', timeout: HOOK_TIMEOUT_MS, windowsHide: true });
      const v = verdictOf(r);
      answers.push({ brake: DECIDERS[h.script], script: h.script, verdict: v.verdict, ...(v.verdict === 'frena' || v.verdict === 'pregunta' ? explain(v.message, reasons) : {}), ...(v.verdict === 'no-pude' ? { problem: v.message } : {}) });
    }
  } finally {
    try { fs.rmSync(toy, { recursive: true, force: true }); } catch { /* temporal */ }
  }
  const stops = answers.filter((a) => a.verdict === 'frena' || a.verdict === 'pregunta');
  const lostInputWarning = 'La terminal le dio a esta consulta una entrada desde un archivo: si era un «< archivo» del comando, los frenos no lo vieron. Pasá el comando entero con --stdin.';
  if (o.json) {
    out.write(`${JSON.stringify({ command: oneLine(command, COMMAND_MAX), wouldBlock: stops.some((a) => a.verdict === 'frena'), answers, notChecked: skipped, notCheckedInstalledApart: ['prod-access-guard.js'], ...(lostInput ? { warning: lostInputWarning } : {}) }, null, 2)}\n`);
    return 0;
  }
  const L = [`¿Te frenaría? ${oneLine(command, COMMAND_MAX)}`,
    'No corrí el comando. Lo miraron los frenos que sólo deciden, en una casa aparte: sin firmas ni ejecución en curso, con dónde está instalado el arnés y la configuración de esta máquina.', ''];
  if (lostInput) L.push(lostInputWarning, '');
  if (!deciders.length) L.push('No hay frenos de consola instalados que se puedan consultar.');
  for (const a of answers) {
    if (a.verdict === 'pasa') { L.push(`· ${a.brake}: pasa.`); continue; }
    if (a.verdict === 'no-pude') { L.push(`· ${a.brake}: no pude preguntarle (${a.problem}): no sé qué haría.`); continue; }
    L.push(`· ${a.brake}: ${a.verdict === 'frena' ? 'te frenaría' : 'te pediría permiso en la ventana'}.`);
    if (a.rule) L.push(`    Regla: ${a.rule}${a.why ? ` · por qué existe: ${a.why}` : ''}`);
    L.push(`    Qué diría: ${a.said || '(sin texto)'}`);
    L.push(`    Cómo seguir: ${a.how || 'el freno no lo dice: preguntale a la persona'}`);
  }
  if (skipped.length) L.push('', `No se adelantan (hacen algo más que decidir, y dicen lo suyo al correr): ${skipped.join(', ')}.`);
  // el freno de producción no está en la lista de ganchos de la persona (se instala aparte, como administrador): sin
  // nombrarlo, un «pasa» de acá se leía como que tampoco frenaba él (T-1763)
  L.push('', PROD_GUARD_NOT_CHECKED);
  L.push('', stops.length
    ? 'Esto sólo informa. El camino es el que dice el freno; probar otras formas del comando hasta que pase es esquivarlo.'
    : 'Esto sólo informa: al correrlo de verdad, una firma o una ejecución en curso pueden cambiar la respuesta.');
  out.write(`${L.join('\n')}\n`);
  return 0;
}

function main(argv) {
  const [sub, ...rest] = argv;
  if (sub === 'recent') return recent(rest);
  if (sub === 'check') return check(rest);
  if (sub === '--help' || sub === '-h') { usage(); return 0; }
  return usage(sub ? `no conozco «${sub}»` : 'falta qué hacer: recent o check');
}

module.exports = { recent, check, ruleReasons, ruleOf, howOf, saidOf, consoleHooks, verdictOf, toyEnv, findTranscript, commandOfWords, quoteWord, withoutSecrets, mirrorMachine, DECIDERS };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
