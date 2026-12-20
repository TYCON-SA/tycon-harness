#!/usr/bin/env node
'use strict';
/**
 * session-collision-guard.js — dos sesiones sobre el MISMO checkout no tocan git a la vez.
 *
 * ── EL CASO QUE CUBRE ────────────────────────────────────────────────────────────────
 * Dos sesiones de chat trabajan en el mismo clon. Una hace `git add <sus archivos>` + `git commit`, y el commit se
 * lleva una DELECIÓN que la otra dejó en el índice. Si la otra ya commiteó encima, un `--amend` cae sobre el commit
 * ajeno. Si la otra cambia de rama (`checkout -b story/...`), el siguiente commit de la primera cae en ESA rama, no
 * en main. Nada da error: git hace exactamente lo que se le pide, sobre un estado que otra sesión está cambiando.
 *
 * ── POR QUÉ UN FRENO Y NO UNA REGLA ─────────────────────────────────────────────────────────────
 * Ninguna sesión sabe de la otra ni puede saberlo: cada chat arranca sin historia de los demás, y
 * aunque la tuviera, la otra se sigue moviendo. Un control que depende de que alguien se acuerde es
 * un control que no corre. Éste mira el DISCO en el momento de tocar git: cada sesión de Claude Code
 * deja su transcripción en `~/.claude/projects/<carpeta-del-cwd>/<session>.jsonl`, y su mtime dice
 * si está viva. Si hay otra con actividad reciente sobre este mismo repo, se frena (exit 2) y se
 * nombra: quién, hace cuánto, y qué pidió su último prompt. «Este mismo repo» lo dice el cwd que la
 * transcripción anotó al arrancar (la raíz o una carpeta debajo), no el nombre de su carpeta: la de un
 * puesto `…/repo--wt-X` empieza igual que la del checkout `…/repo`.
 *
 * ── QUÉ FRENA Y QUÉ NO ──────────────────────────────────────────────────────────────────────────
 * Frena lo que cambia el índice, el árbol o la rama: commit, checkout, switch, rebase, stash,
 * reset, merge, cherry-pick, pull, revert. Deja pasar la lectura (status, log, diff, show, fetch)
 * y el push (no toca el árbol; el hook de trabajo-sin-subir ya lo mira).
 * NO propone worktree en el arnés ni agent-skills: ahí está prohibido a propósito
 * (guides/git-worktrees.md) — en esos dos, una sola sesión toca git a la vez.
 *
 * Modo SessionStart (mismo script, se distingue por hook_event_name): avisa al abrir una sesión en
 * una carpeta donde ya hay otra viva. Avisa, no frena: abrir no rompe nada; tocar git sí. El aviso queda registrado
 * siempre y el freno sólo con TYCON_SESSION_GUARD=1: el aviso ve también a la sesión con un subagente en
 * vuelo o con su corrida abierta, y le pide al agente que se lo diga a la persona (el texto de un SessionStart le llega
 * al agente, no a la persona).
 *
 * El freno es sobre el repo DESTINO de cada git que escribe —su `-C`, o el `cd` que lo precede en la
 * cadena, con las variables definidas en el mismo comando—, no sobre el repo de la sesión: un comando
 * sobre otro repo no "ve" las sesiones de éste (ver "qué repo toca…").
 *
 * Escape puntual: `TYCON_SESSION_GUARD_OK=1 git ...` como prefijo pegado al comando — deja
 * constancia en stderr y en ~/.tycon/state/bypass.log. Ventana: TYCON_SESSION_GUARD_MIN
 * (3 minutos). Off: TYCON_SESSION_GUARD=0. Fail-open ante todo lo que no pueda leer.
 */
// ── red de arranque (8.159): un error que se le escapa a este freno (una pieza que falta, un módulo roto) no deja pasar
// callado. Queda en hook-errors.log, que el aviso de arranque de la sesión cuenta, y se le dice a la persona. Frenar o
// pasar no cambia: la salida 1 de antes también dejaba pasar, y un 2 ya decidido se respeta. Usa sólo módulos de Node,
// porque la pieza que falta puede ser cualquiera del arnés. El mismo texto en cada freno (hook-boot-net.test.js).
if (require.main === module) {
  process.on('uncaughtException', (e) => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const nombre = path.basename(__filename);
    const frena = process.exitCode === 2;
    const que = String((e && e.message) || e).split('\n')[0].replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').slice(0, 300);
    try {
      // la carpeta del estado la decide el arnés (tycon-home.js, buscado hacia arriba desde este guion); sin él no se anota
      // y queda el aviso. Nunca se crea: que exista la casa propia cambia qué estado usa la máquina
      let dir = null;
      try {
        for (let d = __dirname, i = 0; i < 6 && !dir; i++, d = path.dirname(d)) {
          const lib = path.join(d, 'scripts', 'setup', 'harness', 'tycon-home.js');
          if (fs.existsSync(lib)) dir = require(lib).stateDir(os.homedir());
        }
      } catch (_) { dir = null; }
      if (dir && fs.existsSync(dir)) {
        fs.appendFileSync(path.join(dir, 'hook-errors.log'),
          `[${new Date().toISOString()}] ${nombre} ${frena ? 'FAILED CLOSED' : 'FAILED OPEN'}: se cayó sin revisar (${que})\n`);
      }
    } catch (_) { /* sin dónde anotarlo, queda el aviso */ }
    const aviso = `⚠️ TYCON ${nombre} se cayó y ${frena ? 'frenó' : 'dejó pasar sin revisar'}: ${que}. `
      + 'Reparalo: /tycon-harness dice si el arnés quedó bien instalado.';
    const escribio = (process.stdout.bytesWritten || 0) + (process.stdout.writableLength || 0) > 0;
    try { if (!frena && !escribio) fs.writeSync(1, `${JSON.stringify({ systemMessage: aviso })}\n`); } catch (_) { /* queda la salida de errores */ }
    try { fs.writeSync(2, `${aviso}\n`); } catch (_) { /* no hay otro canal */ }
    process.exit(frena ? 2 : 0);
  });
}
// ── fin de la red de arranque
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto

// El reloj (skills/tycon-pipeline/scripts/lib/gate-clock.js): el análisis corre en un hilo y, si no alcanza a decidir en
// su tope (50 s, TYCON_SESSION_COLLISION_TIMEOUT_S, de 1 a 50), el comando no corre. Sin el reloj, la herramienta lo
// cortaría a los 600 s y el comando correría sobre el checkout de otra sesión. Si la biblioteca del reloj no carga,
// decide como antes, sin reloj.
if (require.main === module && require('worker_threads').isMainThread) {
  let reloj = null;
  try { reloj = require('../../skills/tycon-pipeline/scripts/lib/gate-clock.js'); } catch { reloj = null; }
  if (reloj) {
    reloj.vigilar({ archivo: __filename, segundos: reloj.segundosDelReloj(process.env.TYCON_SESSION_COLLISION_TIMEOUT_S, 50),
      nombre: 'session-collision-guard', que: 'el freno de dos sesiones en el mismo checkout', siCae: 'pasa' });
    return;
  }
}
const fs = require('fs');
const os = require('os');
const path = require('path');
// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: este
// archivo viaja suelto (al banco, a laboratorios de pruebas); ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();

const TAG = '[session-guard]';
// 🔴 La ventana es de 3 minutos: la señal es la fecha de la transcripción de la otra sesión, y una sesión CERRADA
// deja su archivo igual de fresco que una viva. Con una ventana larga, abrir otra ventana, escribir «hola» y cerrarla
// frenaría el commit propio durante todo ese rato, y un freno que molesta sin motivo se apaga. Tres minutos siguen
// cubriendo dos sesiones trabajando a la vez (escriben todo el tiempo) y acortan la cola de las cerradas. La señal
// exacta —¿hay un proceso de Claude Code con ese repo abierto?— distinguiría viva de cerrada sin depender del reloj.
// La ventana la aplica scripts/lib/live-sessions.js (`ventanaMs`); acá sólo se nombra en el mensaje del freno.
const VENTANA_MS = (Number(process.env.TYCON_SESSION_GUARD_MIN) || 3) * 60 * 1000;
// Repos donde el worktree está PROHIBIDO (guides/git-worktrees.md): el consejo cambia.
// (los dos nombres del arnés, el interno y el público, como segmento de ruta. Escritos acá: el banco
// copia este hook suelto a un árbol de juguete — reconocedor declarado en scripts/tests/fixtures/harness-place-names.json)
const SIN_WORKTREE = /(^|\/)(tycon-claude-guides|tycon-harness|agent-skills)$/;
// git que cambia índice / árbol / rama. `merge-base`, `stash list`, `commit-tree` no cuentan.
const GIT_ESCRIBE = /\bgit\b(?:\s+(?:-[Cc]\s+(?:[^\s-]\S*|-(?=\s))|-[\w-]+(?:=\S*)?))*\s+(commit|checkout|switch|rebase|stash(?!\s+(?:list|show))|reset|merge(?!-)|cherry-pick|pull|revert)(?!-)\b/;

if (process.env.TYCON_SESSION_GUARD === '0') process.exit(0);

let raw = '';
try { raw = fs.readFileSync(0, 'utf8'); } catch { process.exit(0); }
// La regla de rutas del pipeline, si está: este hook viaja suelto, y sin ella el evento queda como viene, como antes de
// usarla. Sólo la pieza que falta lleva a eso: un módulo que falta adentro de ella, u otra falla al cargar, sigue saliendo.
function nativeEvent(evento) {
  let formas = null;
  try { formas = require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js'); } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !String(e.message).split('\n')[0].includes('path-resolver.js')) throw e;
  }
  return formas ? formas.nativeEvent(evento) : evento;
}
let entrada;
try { entrada = JSON.parse(raw); } catch { process.exit(0); }
const payload = nativeEvent(entrada);
if (!payload || typeof payload !== 'object') process.exit(0);

const evento = payload.hook_event_name || 'PreToolUse';
const cwd = payload.cwd || process.cwd();
const sessionId = String(payload.session_id || '');
const transcriptPath = payload.transcript_path ? String(payload.transcript_path) : '';

// ── dónde están las otras sesiones ───────────────────────────────────────────────────────────────
// 🔴 EL CRITERIO VIVE EN scripts/lib/live-sessions.js: las transcripciones, sus subagentes y los marcadores
// del pipeline. El aviso usa las tres fuentes; el freno, sólo la transcripción principal en su ventana (su criterio de
// siempre: con los marcadores, una corrida de horas frenaría git por horas), y sin las sesiones de Claude Code que ya no
// tienen proceso: una parada (`claude stop`, `coordination.js stop`) deja su transcripción fresca, y frenaría los
// primeros commits de la que recibe su puesto hasta que pase la ventana (T-995). Si no se puede saber, cuentan todas.
const live = require(path.join(__dirname, '..', 'lib', 'live-sessions.js'));
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
const raizDelRepo = live.raizDelRepo;

// El repo de la SESIÓN (donde arrancó el chat). Las sesiones vivas se buscan por el repo DESTINO del comando; el cwd de
// la sesión entra en las carpetas tal como se escribieron SÓLO si el destino es su propio repo — si no, un comando sobre
// otro repo "vería" las sesiones de éste (un falso positivo).
let _raizSesion;
const raizDeLaSesion = () => (_raizSesion === undefined ? (_raizSesion = raizDelRepo(cwd)) : _raizSesion);
const esElRepoDeLaSesion = (raiz) => { const r = raizDeLaSesion(); return !!r && real(r) === real(raiz); };

/**
 * Las otras sesiones vivas de un repo. `extras`: los directorios tal como los escribió el comando y que resolvieron a
 * este repo (la carpeta de transcripciones lleva el cwd como lo ve la sesión, /var/… en macOS, y `rev-parse` devuelve
 * /private/var/…). `aviso: true` mira subagentes y marcadores; el freno, no.
 */
function sesionesVivas(raiz, ahora, extras = [], { aviso = false } = {}) {
  const r = live.others({
    root: raiz, selfSessionId: sessionId, selfTranscript: transcriptPath, now: ahora, home: os.homedir(),
    extras: esElRepoDeLaSesion(raiz) ? [...extras, cwd] : extras,
    sources: aviso ? {} : { subagents: false, markers: false, stopped: false },
  });
  return r;
}

function constancia(texto, comando) {
  console.error(`${TAG} ${texto}`);
  try {
    const dir = path.join(stateDirOf(os.homedir()));
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'bypass.log'),
      JSON.stringify({ ts: new Date().toISOString(), type: 'SESSION_GUARD_OK', command: String(comando).slice(0, 500) }) + '\n');
  } catch { /* la constancia en stderr ya salió */ }
}

// por qué cuenta como viva (su transcripción, un subagente suyo o su corrida abierta), con la hora o la historia de
// respaldo si la sesión no trae el motivo
const porQue = (v) => [v.why || (v.min != null ? `hace ${v.min} min` : ''),
  v.story && !(v.why || '').includes(`historia ${v.story}`) ? `historia ${v.story}` : ''].filter(Boolean).join(' — ');
const lista = (vivas) => vivas.map((v) => `   · sesión ${v.id.slice(0, 8)}${porQue(v) ? ` — ${porQue(v)}` : ''}${v.lastPrompt ? ` — último pedido: «${v.lastPrompt}»` : ''}`).join('\n');
const consejo = (raiz) => SIN_WORKTREE.test(raiz)
  ? `En ${path.basename(raiz)} el worktree está prohibido a propósito: acá UNA sola sesión toca git a la vez.\n   Cómo seguir: coordiná con la otra (o cerrala) antes de seguir.`
  : `Cómo seguir: coordiná con esa sesión, o trabajá en un worktree propio: scripts/tools/tycon-worktree.sh (guides/git-worktrees.md).`;

// ── SessionStart: aviso ──────────────────────────────────────────────────────────────────────────

if (evento === 'SessionStart') {
  const raiz = raizDelRepo(cwd);
  if (!raiz) process.exit(0);
  const r = sesionesVivas(raiz, Date.now(), [], { aviso: true });
  if (!r.sessions.length) {
    // no poder mirar no es «no hay nadie»: se dice en una línea, sin frenar la apertura
    if (!r.seen.transcripts && !r.seen.markers) console.log(`⚠️ session-guard: no pude ver si hay otra sesión en este checkout: ${r.problems.join('; ')}`);
    process.exit(0);
  }
  const sinCopia = live.noOwnCopy(raiz);
  const consejoAviso = sinCopia
    ? `En ${path.basename(raiz)} no se crea una copia propia (guides/git-worktrees.md §1): acá UNA sola sesión toca git a la vez. Coordiná con la otra (o esperala).`
    : 'Si arrancás una historia, `pipeline.js start` la lleva a su propia copia de trabajo. Si no, coordiná con esa sesión antes de tocar git.';
  console.log(`⚠️ session-guard: ya hay ${r.sessions.length} otra(s) sesión(es) viva(s) sobre este mismo checkout (${raiz}):\n${lista(r.sessions)}\n   ${consejoAviso}\n   Decile a la persona en una línea que hay otra sesión en este checkout.`);
  process.exit(0);
}

// ── PreToolUse Bash|PowerShell: freno ───────────────────────────────────────────────────────────
// En Windows Claude Code corre los comandos con su herramienta PowerShell: misma entrada
// (tool_input.command), otro tool_name (ver safety-guard-pre.sh).

if (evento !== 'PreToolUse' || !['Bash', 'PowerShell'].includes(payload.tool_name)) process.exit(0);
const cmd = payload.tool_input && payload.tool_input.command;
// El cuerpo de un heredoc es texto: un `cat >> nota.md <<'EOF'` que CITA un `git merge` no toca git. Sólo si nada en el
// comando puede correr un texto (un shell, `eval`, `source`, `.`, `xargs`, un intérprete, un guion o una variable como
// programa): las formas de darle un heredoc a un shell no se terminan de enumerar, así que ante la duda el cuerpo cuenta,
// como antes. Aun sin nada que corra texto, los `$(…)` de un cuerpo sin comillas corren, y se siguen mirando.
let loQueCorre = typeof cmd === 'string' ? cmd : '';
let correTexto = true;                                    // sin el partidor no se sabe: cuenta como que puede correr texto
try {
  const sp = require(path.join(__dirname, '..', 'lib', 'shell-parse.js'));
  correTexto = !loQueCorre || sp.ejecutaTexto(loQueCorre);
  if (!correTexto) loQueCorre = sp.sinHeredocs(loQueCorre, { salvoShell: true });
} catch (_) { /* sin el partidor, el texto entero: frena de más, nunca de menos */ }
if (typeof cmd !== 'string' || !GIT_ESCRIBE.test(loQueCorre)) process.exit(0);

// ── qué repo toca cada git que escribe ───────────────────────────────────────────────────────────
//
// 🔴 EL FALSO POSITIVO QUE EVITA. Una sesión que trabaja en un CLON descartable, precisamente para NO tocar el
// checkout compartido (que tiene sesiones vivas), no debe frenarse. Tres causas lo provocarían: (1) `cd "$D" || exit 9` no contaba como `cd`
// (sólo se aceptaban `&&` y `;`); (2) `$D` no se resolvía, y un destino irresoluble caía en "no es
// un repo" → exit 0 — o sea que el mismo defecto era un AGUJERO en la otra dirección: `git -C "$VAR"
// commit` sobre ESTE checkout pasaba sin mirar; (3) aun con el destino bien resuelto, las sesiones
// se buscaban con el cwd de LA SESIÓN entre las claves, así que cualquier repo destino "veía" las
// sesiones de este checkout. La regla correcta es sobre el repo DESTINO: se resuelve cada git que
// escribe —su `-C`, o el `cd` que lo precede en la cadena, con las variables definidas en el mismo
// comando— y se buscan las sesiones vivas de ESE repo. Lo que no se puede resolver se asume que es
// el checkout de la sesión: fail-closed hacia el repo que el freno existe para proteger, con el
// escape de siempre. Casos: 38-session-collision-guard.json (los seis últimos).
// 🔴 EL CRITERIO VIVE EN UN SOLO LADO: seguir el `cd` de la cadena y el `-C` del git, expandiendo las variables que
// el propio comando define, está en `scripts/lib/git-target.js`, porque `retro-pending.js` lo necesita igual (anota
// los push contra el repo al que se empujó, no contra el de la sesión). Dos copias de este criterio divergen. El
// regex de los verbos se genera del mismo constructor.
const destinoGit = require(path.join(__dirname, '..', 'lib', 'git-target.js'));
const GIT_QUE_ESCRIBE = destinoGit.regexDeGit(destinoGit.VERBOS_QUE_ESCRIBEN);
/**
 * Donde corre el comando si no dice otra cosa. La herramienta ejecuta en el cwd de SU shell, que
 * conserva el `cd` de un comando anterior, y el hook lo hereda como process.cwd(); el cwd del payload
 * es el de la sesión. Si difieren y el del shell es un repo, manda el del shell: ahí va a correr el
 * git. Si son iguales (lo normal) no cambia nada.
 */
function baseDelComando() {
  const shell = process.cwd();
  if (shell && real(shell) !== real(cwd) && raizDelRepo(shell)) return shell;
  return cwd;
}
const base = baseDelComando();
let destinos = destinoGit.destinos(loQueCorre, base, GIT_QUE_ESCRIBE);
// El filtro grueso vio un git que escribe pero el análisis por sentencia no lo ubicó (p. ej. dentro
// de un `sh -c "…"`): se asume el checkout de la sesión, como siempre. Salvo que nada en el comando pueda correr un
// texto (ni un shell, ni un intérprete, ni una sustitución): entonces el git es texto de un argumento, como en un
// `grep "git stash" nota.md`, y no toca nada. Sólo en un comando llano: sin `$`, comillas invertidas, `&` suelto, `#`,
// barras ni blancos que no sean el espacio, el tab o el salto de línea. Esas formas los dos lectores no siempre las
// siguen (`echo $(true)#x & git …`), y ahí se sigue asumiendo el checkout.
const LLANO = /^[^$`#\\&\r\f\v\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]*$/;
const sinAnd = typeof cmd === 'string' ? cmd.replace(/&&/g, '') : '';
if (!destinos.length && !correTexto && LLANO.test(sinAnd)) process.exit(0);
if (!destinos.length) destinos = [{ dir: base, op: (loQueCorre.match(GIT_ESCRIBE) || [])[1] || 'git', resuelto: true }];

const ahora = Date.now();
const porRepo = new Map();
for (const d of destinos) {
  const raiz = raizDelRepo(d.dir);
  if (!raiz) continue;                                  // no es un repo: git va a fallar solo
  const k = real(raiz);
  if (!porRepo.has(k)) porRepo.set(k, { raiz, dirs: new Set(), ops: new Set(), irresuelto: false });
  const e = porRepo.get(k); e.dirs.add(d.dir); e.ops.add(d.op); if (!d.resuelto) e.irresuelto = true;
}
for (const e of porRepo.values()) e.vivas = sesionesVivas(e.raiz, ahora, [...e.dirs]).sessions;
const frenos = [...porRepo.values()].filter((e) => e.vivas.length);
if (!frenos.length) process.exit(0);

if (/(^|[;&|]\s*)TYCON_SESSION_GUARD_OK=1\s/.test(cmd)) {
  constancia(`TYCON_SESSION_GUARD_OK=1: dejo tocar git con otra(s) sesión(es) viva(s) en ${frenos.map((e) => `${path.basename(e.raiz)} (${e.vivas.length})`).join(', ')}. Queda dicho.`, cmd);
  process.exit(0);
}

const bloques = frenos.map((e) => `Hay OTRA sesión viva sobre el checkout que este comando toca (${e.raiz}) — \`git ${[...e.ops].join('`, `git ')}\`:
${lista(e.vivas)}${e.irresuelto ? '\n   (el destino de ese git no se pudo resolver desde el texto —una variable que el comando no define—: se asume que es este checkout)' : ''}`).join('\n\n');
const op = [...frenos[0].ops][0];
console.error(`🔴 ${TAG} ${bloques}

   Un ${op} ahí cambia el índice, el árbol o la rama que la otra sesión está usando. Caso real del
   2026-09-05 en este arnés: un commit arrastró una deleción ajena que estaba en el índice, el amend
   cayó sobre el commit de la otra sesión, y el commit siguiente cayó en su rama de story. Sin un
   solo error de git.

   ${consejo(frenos[0].raiz)}
   Si es a propósito y está coordinado con la otra sesión, seguir igual lo decide la persona, no el agente: no le
   dictes cómo. Si pregunta cómo seguir, señalale la guía (guides/git-worktrees.md).
   Ventana: ${Math.round(VENTANA_MS / 60000)} min sin actividad de la otra sesión libera el freno.`);
process.exit(2);
