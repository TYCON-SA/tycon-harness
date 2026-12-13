#!/usr/bin/env node
'use strict';
/**
 * test-output-cut.js — la regla «salida-cortada» del freno de pruebas (test-scope-guard): una corrida de pruebas con su
 * salida por `| tail` o `| head` (en PowerShell, `Select-Object -Last`/`-First`). El tubo devuelve el código de salida
 * del `tail`, que tapa el rojo, y deja a ciegas hasta el final. Lo que se pide: la salida a un archivo
 * (`> /tmp/run.log 2>&1`) y leer ese archivo (guides/test-execution-discipline.md, regla 5 y «Gotcha de observabilidad»).
 *
 * Cómo reconoce una corrida de pruebas: `correPruebas` de pass-open-tests.js (lo que reconoce el lector del freno,
 * test-scope.js, más `node --test`, `go test`, `cargo test`, el portón y un `*.test.sh`), y después, en la MISMA
 * tubería, un `tail`/`head`.
 *
 * Medida contra el último mes de conversaciones de una máquina (6/11 al 6/12/2026, sólo la sesión principal): 715 de
 * 1701 corridas de pruebas, en 95 sesiones. Después de cortar, la sesión dio las pruebas por verdes en 158, y en 12 de
 * ésas lo que vio mostraba fallas. Después, en sombra, habría frenado 851 veces en 64 sesiones: frenar corta demasiadas
 * corridas que estaban bien, y el rojo tapado ya lo ataja el cierre de pruebas. Por eso SÓLO AVISA, nunca frena, y no
 * está en el modo sombra (scripts/lib/shadow-mode.js la deja fuera aunque un perfil viejo la nombre).
 *
 * El aviso sale una vez por sesión (sin sesión, una vez por día): repetido en cada comando sería ruido. Cada corte se
 * anota igual, como `aviso`, en el registro de frenos.
 *
 * El dato que juntó la sombra: `node scripts/lib/test-output-cut.js green-report [--since AAAA-MM-DD] [--json]` cruza cada
 * salida cortada anotada con la conversación de su sesión y cuenta cuántas veces la sesión dio la corrida por verde
 * después, y en cuántas de ésas lo que vio mostraba fallas (`afterCut`).
 *
 * CLI (lo llama test-scope-guard-pre.sh): el evento PreToolUse por stdin. Sale siempre 0; con el aviso, lo escribe por
 * stdout como JSON (el mensaje a la persona y el contexto del modelo) y por stderr. Un error propio deja pasar y lo dice.
 * Apagado: TYCON_TEST_OUTPUT_CUT=0.
 */
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');

const GUARD = 'test-scope-guard';
const RULE_CUT = 'salida-cortada';

let sp = null;
const parser = () => sp || (sp = require('./shell-parse.js'));

// el programa de un tramo: sin asignaciones de variables ni prefijos, sin ruta
const PREFIJOS = /^(?:(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)|(?:sudo|env|time|nohup|command|exec|nice|builtin|then|do|else|!)\s+)+/;
function programa(texto) {
  const t = String(texto || '').trim().replace(PREFIJOS, '');
  const w = t.split(/\s+/)[0] || '';
  return path.posix.basename(w.replace(/\\/g, '/')).toLowerCase().replace(/\.exe$/, '');
}

/** ¿El tramo corta la salida? `tail`, `head` (con o sin la g de GNU), o en PowerShell `Select-Object -Last/-First`. */
function corta(texto) {
  const p = programa(texto);
  if (['tail', 'head', 'gtail', 'ghead'].includes(p)) return p;
  if (['select-object', 'select'].includes(p) && /\s-(?:last|first)\b/i.test(texto)) return 'Select-Object';
  return null;
}

// programas que nombran una prueba sin correrla (`grep -rn "&& node --test" x`, `git commit -m "… node --test …"`)
const NO_CORREN = new Set(['echo', 'printf', 'grep', 'egrep', 'rg', 'git', 'gh', 'cat', 'sed', 'awk', 'jq', 'find', 'ls', 'wc', 'sort']);
// lo que queda de una redirección después de cerrar un grupo (`(…) 2>&1 | tail`): no es un comando
// (palabra por palabra, sin una expresión con cuantificadores anidados: con ellos, un texto armado tarda una eternidad)
function soloRedireccion(t) {
  const w = String(t).trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < w.length; i++) {
    const m = /^(?:\d*(?:>>?|<)&?|&>>?)(.*)$/.exec(w[i]);
    if (!m) return false;
    if (!m[1]) { if (i + 1 >= w.length) return false; i++; }   // `> archivo`: el destino es la palabra siguiente
  }
  return true;
}
const ABRE_BUCLE = /^(?:for|while|until|select|if)\b/;
const CIERRA_BUCLE = /^(?:done|fi)\b/;

/**
 * Dónde termina el bloque que contiene al tramo `i` (un grupo `( … )`/`{ …; }` o un `for/while/if … done/fi`): el
 * índice del tramo cuyo separador es el del bloque entero, o null si `i` no está adentro de ninguno. Se camina hacia
 * adelante: el primer cierre que no abrió nadie después de `i` es el del bloque que lo contiene (el partidor no guarda
 * la apertura de un grupo que empieza el comando).
 */
function finDelBloque(segs, i) {
  let p = 0; let b = 0;
  for (let k = i; k < segs.length; k++) {
    const t = segs[k].texto.trim();
    if (k > i && ABRE_BUCLE.test(t)) b++;
    if (k > i && CIERRA_BUCLE.test(t)) {
      if (b === 0) return k;
      b--;
    }
    if (segs[k].sep === '(' || segs[k].sep === '$(') p++;
    if (segs[k].sep === ')') {
      if (p === 0) {
        let e = k;
        while (e + 1 < segs.length && soloRedireccion(segs[e + 1].texto) && segs[e].sep === ')') e++;
        return e;
      }
      p--;
    }
  }
  return null;
}

/** El texto que corre un shell envuelto (`bash -c "…"`, `ssh host '…'`), o null. */
function textoEnvuelto(texto) {
  const p = programa(texto);
  let w;
  try { w = parser().tokens(String(texto).trim().replace(PREFIJOS, '')); } catch (_) { return null; }
  if (['bash', 'sh', 'zsh', 'dash', 'ksh'].includes(p)) {
    const c = w.findIndex((x, n) => n > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(x));
    return c > 0 && w[c + 1] ? w[c + 1] : null;
  }
  if (p === 'ssh' && w.length > 2) return w[w.length - 1];
  return null;
}

/**
 * ¿Una corrida de pruebas con la salida cortada? `{ que, corte }` o null. Mira cada tubería del comando: un tramo que
 * corre pruebas y, más adelante en la MISMA tubería (la suya o la del grupo o bucle que lo contiene), un `tail`/`head`.
 * Con `set -o pipefail` o `PIPESTATUS` el código de salida no se pierde, y pasa. `correPruebas` se inyecta en las
 * pruebas.
 */
function outputCut(cmd, { cwd = process.cwd(), tool = 'Bash', correPruebas = null, profundidad = 0 } = {}) {
  const texto = String(cmd || '');
  if (!/(?:\b|g)(?:tail|head)\b|\bselect(?:-object)?\b/i.test(texto)) return null;
  if (/\bpipefail\b|\bPIPESTATUS\b/.test(texto)) return null;
  const corre0 = correPruebas || require('./pass-open-tests.js').correPruebas;
  // sin `timeout N` adelante (el lector de pruebas no lo saca), y nunca un programa que sólo nombra la prueba
  const corre = (t) => {
    if (NO_CORREN.has(programa(t))) return false;
    return corre0(String(t).trim().replace(/^(?:(?:timeout|gtimeout)\s+(?:-\S+\s+)*\S+\s+)/, ''), { cwd, tool });
  };
  let segs;
  try { segs = parser().segmentos(texto); } catch (_) { return null; }
  const siguientesCortan = (k) => {
    if (k === null || segs[k].sep !== '|') return null;
    for (let j = k + 1; j < segs.length; j++) {
      const c = corta(segs[j].texto);
      if (c) return c;
      if (segs[j].sep !== '|') break;
    }
    return null;
  };
  for (let i = 0; i < segs.length; i++) {
    if (profundidad < 4) {
      const adentro = textoEnvuelto(segs[i].texto);
      if (adentro) { const r = outputCut(adentro, { cwd, tool, correPruebas, profundidad: profundidad + 1 }); if (r) return r; }
    }
    if (!corre(segs[i].texto)) continue;
    let c = siguientesCortan(i);
    // y la tubería de cada bloque que lo contiene, hasta tres niveles
    for (let e = i, n = 0; !c && n < 3; n++) {
      e = finDelBloque(segs, e === i ? i : e + 1);
      if (e === null) break;
      c = siguientesCortan(e);
    }
    if (c) return { que: segs[i].texto.slice(0, 200), corte: c };
  }
  return null;
}

/**
 * ¿Es la primera salida cortada de esta sesión (o de este día, sin sesión)? Deja la marca. Un subagente lleva la sesión de
 * la principal: con `agente`, la marca es suya y no gasta el aviso de la principal. Sin poder anotar, avisa.
 */
function primeraVez(sesion, home, agente = null) {
  const limpio = (x) => String(x).replace(/[^A-Za-z0-9._-]/g, '_');
  const base = sesion ? limpio(sesion) : `dia-${new Date().toISOString().slice(0, 10)}`;
  const key = agente ? `${base}--${limpio(agente)}` : base;
  try {
    const dir = path.join(require('../setup/harness/tycon-home.js').stateDir(home), 'salida-cortada');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, key), `${new Date().toISOString()}\n`, { flag: 'wx' });
    return true;
  } catch (e) {
    return !(e && e.code === 'EEXIST');
  }
}

/**
 * `{ frena: false, corte?, avisa?, regla?, motivo? }` para un evento PreToolUse: nunca frena. `corte`: el comando corta la
 * salida de una corrida de pruebas; `avisa`: es el primero de la sesión, y `motivo` es el aviso.
 */
function decidir(evento, { env = process.env, home = os.homedir() } = {}) {
  if (String(env.TYCON_TEST_OUTPUT_CUT || '') === '0') return { frena: false, apagado: true };
  const e = evento && typeof evento === 'object' ? evento : {};
  const cmd = e.tool_input && e.tool_input.command;
  if (typeof cmd !== 'string' || !cmd) return { frena: false };
  const cwd = e.cwd || process.cwd();
  const tool = e.tool_name || 'Bash';
  const sesion = e.session_id || null;

  const cut = outputCut(cmd, { cwd, tool });
  // una suite sin filtro ya la frena la regla del alcance, más abajo en el gancho: no se cuenta dos veces
  if (cut) {
    try { const v = require('./test-scope.js').analizar(cmd, { cwd, powershell: tool === 'PowerShell' }); if (v && v.veredicto === 'frena') return { frena: false }; } catch (_) { /* sin el lector, se sigue */ }
  }
  if (!cut) return { frena: false };
  if (!primeraVez(sesion, home, e.agent_id || null)) return { frena: false, corte: true, avisa: false, regla: RULE_CUT };
  return {
    frena: false, corte: true, avisa: true, regla: RULE_CUT,
    motivo: `ℹ️ TYCON test-scope-guard [${RULE_CUT}]: las pruebas pasan por «${cut.corte}». El tubo devuelve el código de salida de «${cut.corte}» y tapa el rojo, y no se ve nada hasta el final. `
      + 'Mejor: mandá la salida a un archivo y leé el archivo: <comando> > /tmp/run.log 2>&1; echo "salida=$?"; y después tail o grep sobre /tmp/run.log (guides/test-execution-discipline.md). '
      + 'Esto no frena, y no se repite en esta sesión.',
  };
}

// ── ¿la sesión dio algo por verde después de la salida cortada? ─────────────────────────────────────────────────
// Lo que decide si la regla en sombra pasa a frenar: no cuántas veces se cortó la salida, sino cuántas veces el agente
// dio la corrida por buena después de cortarla, y cuántas de ésas tenían un rojo en lo poco que vio.
const VERDE = /\b(?:verdes?|pasan|pasaron|pasa todo|todo pasa|green|all (?:tests )?pass(?:ed|ing)?|passing)\b|✅/i;
// sin la i: `FAIL` en mayúsculas es una prueba que falló, y `fail 0` no es un rojo
const ROJO = /\b[Ff]ail(?:ed|ures?)?\b\W{0,3}[1-9]|[1-9]\d*\s+(?:[Ff]ailed|[Ff]ailing|[Ff]allidas?|con errores)|✖|❌|\bFAIL\b(?!-)|^not ok\b|\bFALL[OÓ]\b|^\s*MAL\b|error CS\d|Con errores:\s*[1-9]|Failed!\s/m;
// una oración con el verde negado o todavía por venir («no pasan», «a ver si pasan», «falta para dejarlo en verde»)
const NO_ES_VERDE = /\b(?:no|todav[ií]a|a ver si|para|falta|faltan|fall\w*|not|yet|until|hasta que)\b/i;
const diceVerde = (texto) => String(texto).split(/(?<=[.!?\n])\s+/).some((o) => VERDE.test(o) && !NO_ES_VERDE.test(o));

const textoDe = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : typeof b.content === 'string' ? b.content : Array.isArray(b && b.content) ? textoDe(b.content) : '')).join('\n') : '');

/**
 * Después de la corrida `toolUseId` en las líneas de una conversación (ya leídas como JSON, en orden): `{ verde, rojo }`.
 * `verde`: el texto del agente, antes de su próxima herramienta y del próximo mensaje de la persona, la da por buena.
 * `rojo`: lo que devolvió la corrida (lo que dejó pasar el tubo) muestra fallas. null si no está en la conversación.
 */
function afterCut(lineas, toolUseId) {
  let i = lineas.findIndex((o) => Array.isArray(o && o.message && o.message.content)
    && o.message.content.some((b) => b && b.type === 'tool_result' && b.tool_use_id === toolUseId));
  if (i < 0) return null;
  const res = lineas[i].message.content.find((b) => b && b.type === 'tool_result' && b.tool_use_id === toolUseId);
  const rojo = ROJO.test(textoDe(res.content));
  let verde = false;
  for (i += 1; i < lineas.length; i++) {
    const o = lineas[i];
    if (o.isSidechain) continue;
    const c = o.message && o.message.content;
    if (o.type === 'user' && (typeof c === 'string' || (Array.isArray(c) && c.some((b) => b && b.type === 'text')))) break;
    if (o.type !== 'assistant' || !Array.isArray(c)) continue;
    if (c.some((b) => b && b.type === 'text' && diceVerde(b.text))) { verde = true; break; }
    // otra herramienta: lo que diga después ya puede venir de otra corrida
    if (c.some((b) => b && b.type === 'tool_use')) break;
  }
  return { verde, rojo };
}

/**
 * Las líneas `sombra` de «salida-cortada» del registro de frenos desde `desde` (AAAA-MM-DD), cruzadas con la conversación
 * de su sesión por la huella del comando: `{ veces, encontradas, verde, verdeConRojo }`.
 */
function greenReport({ home = os.homedir(), desde = null } = {}) {
  const crypto = require('crypto');
  const dir = require('../setup/harness/tycon-home.js').stateDir(home);
  let lineas = [];
  try {
    lineas = fs.readFileSync(path.join(dir, 'frenos.jsonl'), 'utf8').split('\n').filter((l) => l.includes(RULE_CUT))
      .map((l) => { try { return JSON.parse(l); } catch (_) { return null; } })
      .filter((l) => l && l.freno === GUARD && l.regla === RULE_CUT && l.veredicto === 'sombra' && (!desde || String(l.ts) >= desde));
  } catch (_) { lineas = []; }
  const out = { veces: lineas.length, encontradas: 0, verde: 0, verdeConRojo: 0 };
  const proyectos = path.join(home, '.claude', 'projects');
  const porSesion = new Map();
  for (const l of lineas) { if (l.sesion) (porSesion.get(l.sesion) || porSesion.set(l.sesion, []).get(l.sesion)).push(l); }
  let carpetas = [];
  try { carpetas = fs.readdirSync(proyectos); } catch (_) { carpetas = []; }
  for (const [ses, ls] of porSesion) {
    const f = carpetas.map((c) => path.join(proyectos, c, `${ses}.jsonl`)).find((x) => fs.existsSync(x));
    if (!f) continue;
    let conv;
    try { conv = fs.readFileSync(f, 'utf8').split('\n').map((x) => { try { return JSON.parse(x); } catch (_) { return null; } }).filter(Boolean); } catch (_) { continue; }
    // por huella, los usos en orden: el mismo comando repetido se cruza vez por vez (la k-ésima línea con el k-ésimo uso)
    const usos = new Map();
    const vistos = new Set();
    for (const o of conv) {
      const c = o.message && o.message.content;
      if (!Array.isArray(c)) continue;
      for (const b of c) {
        if (!b || b.type !== 'tool_use' || !b.input || typeof b.input.command !== 'string' || vistos.has(b.id)) continue;
        vistos.add(b.id);
        const h = crypto.createHash('sha256').update(b.input.command).digest('hex');
        (usos.get(h) || usos.set(h, []).get(h)).push(b.id);
      }
    }
    const usados = new Map();
    for (const l of ls.sort((x, y) => String(x.ts).localeCompare(String(y.ts)))) {
      const n = usados.get(l.sha256) || 0;
      usados.set(l.sha256, n + 1);
      const id = (usos.get(l.sha256) || [])[n];
      const r = id ? afterCut(conv, id) : null;
      if (!r) continue;
      out.encontradas++;
      if (r.verde) out.verde++;
      if (r.verde && r.rojo) out.verdeConRojo++;
    }
  }
  return out;
}

module.exports = { decidir, primeraVez, afterCut, greenReport, diceVerde, VERDE, ROJO, textoDe, outputCut, programa, GUARD, RULE_CUT };

if (require.main === module && process.argv[2] === 'green-report') {
  const i = process.argv.indexOf('--since');
  const r = greenReport({ desde: i > 0 ? process.argv[i + 1] : null });
  process.stdout.write(`${process.argv.includes('--json') ? JSON.stringify(r) : `salida-cortada en sombra: ${r.veces} vez/veces; ${r.encontradas} con su conversación; `
    + `después, la sesión dio las pruebas por verdes en ${r.verde}, y en ${r.verdeConRojo} de ésas lo que vio mostraba fallas`}\n`);
} else if (require.main === module) {
  let entrada = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { entrada += c; });
  process.stdin.on('end', () => {
    try {
      const evento = JSON.parse(entrada.replace(new RegExp(`^${String.fromCharCode(0xfeff)}`), ''));
      const r = decidir(evento);
      if (r.corte) {
        try { require('./guard-record.js').anotar({ freno: GUARD, regla: r.regla, veredicto: 'aviso', cmd: evento.tool_input.command, sesion: evento.session_id }); } catch (_) { /* anotar nunca cambia el veredicto */ }
      }
      if (r.avisa) {
        process.stdout.write(`${JSON.stringify({ systemMessage: r.motivo, hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: r.motivo } })}\n`);
        process.stderr.write(`${r.motivo}\n`);
      }
      process.exit(0);
    } catch (e) {
      process.stderr.write(`⚠️ TYCON test-scope-guard [${RULE_CUT}] no pudo mirar y dejó pasar: ${String((e && e.message) || e).split('\n')[0]}\n`);
      process.exit(0);
    }
  });
}
