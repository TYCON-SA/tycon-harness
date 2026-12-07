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
 * Medida contra el último mes de conversaciones de una máquina (6/11 al 6/12/2026, sólo la sesión principal): 692 de
 * 1677 corridas de pruebas, en 94 sesiones. Después de cortar, la sesión dio la corrida por verde en 155, y en 14 de ésas
 * lo que vio mostraba fallas. No dio 0: entra EN SOMBRA, con su entrada en el perfil del equipo (fecha de salida y quién
 * decide). Pregunta al modo sombra (scripts/lib/shadow-mode.js) antes de frenar; sin la entrada en el perfil, frena.
 *
 * Para decidir la sombra: `node scripts/lib/test-output-cut.js green-report [--since AAAA-MM-DD] [--json]` cruza cada salida
 * cortada anotada con la conversación de su sesión y cuenta cuántas veces la sesión dio la corrida por verde después, y
 * en cuántas de ésas lo que vio mostraba fallas (`afterCut`).
 *
 * CLI (lo llama test-scope-guard-pre.sh): el evento PreToolUse por stdin. Sale 0 (pasa) o 2 (frena, el motivo por
 * stderr). Un error propio deja pasar y lo dice: este freno cuida la máquina, no la seguridad.
 * Apagado: TYCON_TEST_OUTPUT_CUT=0.
 */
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

/**
 * ¿Una corrida de pruebas con la salida cortada? `{ que, corte }` o null. Mira cada tubería del comando: un tramo que
 * corre pruebas y, más adelante en la MISMA tubería, un `tail`/`head`. `correPruebas` se inyecta en las pruebas.
 */
function outputCut(cmd, { cwd = process.cwd(), tool = 'Bash', correPruebas = null } = {}) {
  const texto = String(cmd || '');
  if (!/\b(?:tail|head|select(?:-object)?)\b/i.test(texto)) return null;
  const corre = correPruebas || require('./pass-open-tests.js').correPruebas;
  let segs;
  try { segs = parser().segmentos(texto); } catch (_) { return null; }
  // lo que queda de una redirección después de cerrar un grupo (`(…) 2>&1 | tail`): no es un comando
  const soloRedireccion = (t) => /^(?:\d*(?:>>?|<)&?\s*\S+\s*|&>>?\s*\S+\s*)*$/.test(String(t).trim());
  for (let i = 0; i < segs.length; i++) {
    if (!corre(segs[i].texto, { cwd, tool })) continue;
    // la prueba adentro de un grupo `( … )` o `{ …; }`: la tubería es la del grupo, después de su cierre
    let k = i;
    while (segs[k].sep === ')' && k + 1 < segs.length && (segs[k + 1].sep === ')' || segs[k + 1].sep === '|') && soloRedireccion(segs[k + 1].texto)) k++;
    if (segs[k].sep !== '|') continue;
    for (let j = k + 1; j < segs.length; j++) {
      const c = corta(segs[j].texto);
      if (c) return { que: segs[i].texto.slice(0, 200), corte: c };
      if (segs[j].sep !== '|') break;
    }
  }
  return null;
}

/**
 * `{ frena, regla?, motivo? }` para un evento PreToolUse. `blocks` (el modo sombra) se inyecta en las pruebas.
 */
function decidir(evento, { blocks = null, env = process.env, home = os.homedir() } = {}) {
  if (String(env.TYCON_TEST_OUTPUT_CUT || '') === '0') return { frena: false, apagado: true };
  const e = evento && typeof evento === 'object' ? evento : {};
  const cmd = e.tool_input && e.tool_input.command;
  if (typeof cmd !== 'string' || !cmd) return { frena: false };
  const cwd = e.cwd || process.cwd();
  const tool = e.tool_name || 'Bash';
  const preguntar = blocks || ((o) => require('./shadow-mode.js').blocks(o));
  const sesion = e.session_id || null;

  const cut = outputCut(cmd, { cwd, tool });
  if (cut && preguntar({ guard: GUARD, rule: RULE_CUT, cmd, session: sesion, home })) {
    return {
      frena: true, regla: RULE_CUT,
      motivo: `🛑 TYCON test-scope-guard [${RULE_CUT}]: las pruebas pasan por «${cut.corte}». El tubo devuelve el código de salida de «${cut.corte}» y tapa el rojo, y no se ve nada hasta el final. `
        + 'Cómo seguir: mandá la salida a un archivo y leé el archivo: <comando> > /tmp/run.log 2>&1; echo "salida=$?"; y después tail o grep sobre /tmp/run.log (guides/test-execution-discipline.md).',
    };
  }
  return { frena: false };
}

// ── ¿la sesión dio algo por verde después de la salida cortada? ─────────────────────────────────────────────────
// Lo que decide si la regla en sombra pasa a frenar: no cuántas veces se cortó la salida, sino cuántas veces el agente
// dio la corrida por buena después de cortarla, y cuántas de ésas tenían un rojo en lo poco que vio.
const VERDE = /\b(?:verdes?|pasan|pasaron|pasa todo|todo pasa|green|all (?:tests )?pass(?:ed|ing)?|passing)\b|✅/i;
// sin la i: `FAIL` en mayúsculas es una prueba que falló, y `fail 0` no es un rojo
const ROJO = /\b[Ff]ail(?:ed|ures?)?\b\W{0,3}[1-9]|[1-9]\d*\s+(?:[Ff]ailed|[Ff]ailing|[Ff]allidas?|con errores)|✖|\bFAIL\b|error CS\d|Con errores:\s*[1-9]|Failed!\s/;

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
  const res = lineas[i].message.content.find((b) => b.type === 'tool_result' && b.tool_use_id === toolUseId);
  const rojo = ROJO.test(textoDe(res.content));
  let verde = false;
  for (i += 1; i < lineas.length; i++) {
    const o = lineas[i];
    if (o.isSidechain) continue;
    const c = o.message && o.message.content;
    if (o.type === 'user' && (typeof c === 'string' || (Array.isArray(c) && c.some((b) => b && b.type === 'text')))) break;
    if (o.type !== 'assistant' || !Array.isArray(c)) continue;
    if (c.some((b) => b && b.type === 'text' && VERDE.test(b.text))) { verde = true; break; }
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
    const conv = fs.readFileSync(f, 'utf8').split('\n').map((x) => { try { return JSON.parse(x); } catch (_) { return null; } }).filter(Boolean);
    const usos = new Map();
    for (const o of conv) {
      const c = o.message && o.message.content;
      if (!Array.isArray(c)) continue;
      for (const b of c) if (b && b.type === 'tool_use' && b.input && typeof b.input.command === 'string') usos.set(crypto.createHash('sha256').update(b.input.command).digest('hex'), b.id);
    }
    for (const l of ls) {
      const id = usos.get(l.sha256);
      const r = id ? afterCut(conv, id) : null;
      if (!r) continue;
      out.encontradas++;
      if (r.verde) out.verde++;
      if (r.verde && r.rojo) out.verdeConRojo++;
    }
  }
  return out;
}

module.exports = { decidir, afterCut, greenReport, VERDE, ROJO, textoDe, outputCut, programa, GUARD, RULE_CUT };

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
      if (r.frena) {
        try { require('./guard-record.js').anotar({ freno: GUARD, regla: r.regla, veredicto: 'bloqueo', cmd: evento.tool_input.command, sesion: evento.session_id }); } catch (_) { /* anotar nunca cambia el veredicto */ }
        process.stderr.write(`${r.motivo}\n`);
        process.exit(2);
      }
      process.exit(0);
    } catch (e) {
      process.stderr.write(`⚠️ TYCON test-scope-guard [${RULE_CUT}] no pudo mirar y dejó pasar: ${String((e && e.message) || e).split('\n')[0]}\n`);
      process.exit(0);
    }
  });
}
