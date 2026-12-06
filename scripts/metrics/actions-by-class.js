#!/usr/bin/env node
/**
 * actions-by-class.js — cuántas acciones hicieron los agentes de cada clase, por repo y por semana (T-528).
 *
 * POR QUÉ EXISTE
 * Los registros del freno anotan lo que el freno miró, no todo lo que hizo el agente: `safety-guard.log` sólo guarda lo
 * que frenó, `frenos.jsonl` el veredicto de cada freno sin el repo ni la clase de la acción, `gates.log` los portones
 * de una ejecución, y el carril (`lane/`) los pedidos de la sesión. Ninguno dice «esta semana, en este repo, los agentes
 * leyeron tanto, escribieron tanto y borraron tanto». El que sí ve cada herramienta es el grabador de instintos
 * (`integrations/instincts/scripts/instinct-observe.js`): una línea saneada por herramienta, con la herramienta, el
 * comando (cortado a 500 caracteres), la carpeta del repo y la hora. Este informe la lee; no agrega un gancho.
 *
 * LAS CLASES
 *  · lectura — mira y no cambia nada: Read, Grep, Glob, y los comandos de la terminal que sólo leen (ls, cat, grep,
 *    git log…).
 *  · escritura — cambia archivos o el repo: Edit, Write, una redirección a un archivo, sed -i, cp, mv, git commit, git
 *    push…
 *  · destructiva — borra o pisa sin vuelta fácil: rm, git reset --hard, git push --force, git clean -f, git branch -D,
 *    find -delete, kill, un DROP/TRUNCATE/DELETE a una base.
 * Las herramientas de línea de comandos de una plataforma no se nombran (el núcleo no nombra plataformas): se juzgan por
 * el verbo de su subcomando — ver, listar o mostrar leen; crear, editar o mezclar escriben; borrar, cerrar o cancelar
 * destruyen. Un subcomando sin verbo conocido queda sin clasificar.
 *  · sin clasificar — todo lo demás: un guion (node, python, bash x.sh), una herramienta que no es de archivos
 *    (SendMessage, Agent), un comando que no se reconoce. Nunca se cuenta como lectura: un informe que da por inofensivo lo
 *    que no entiende esconde justo lo que tiene que mostrar.
 * Un comando de la terminal se parte en sus pedazos (`;`, `&&`, `||`, `|`, renglones) y toma la clase más grave de
 * ellos. Un comando que el grabador cortó (termina en «...») y no muestra nada destructivo queda sin clasificar: lo que
 * no se ve puede ser cualquier cosa. Límite conocido: el partido es aproximado (no es un intérprete de shell); un guion
 * en línea (`python3 -c`, `node -e`) queda sin clasificar aunque escriba.
 *
 * EL REPO Y LA SEMANA
 * Una copia de trabajo cuenta en su repo (`tycon-harness--wt-Zorzal`, y una copia de sesión en la carpeta oculta de una
 * herramienta, `tycon-harness/.<herramienta>/worktrees/x`, son
 * `tycon-harness`). La semana es la ISO, nombrada
 * por su lunes (UTC). Las acciones sin repo (fuera de un repo) van en «(sin repo)».
 *
 * Uso: node scripts/metrics/actions-by-class.js [--weeks N (4) | --all] [--repo <texto>] [--json] [--dir <carpeta>]
 * Sin registros dice «no medido», nunca 0 acciones. Sale 0 siempre que pudo leer o no hubo qué leer.
 *
 * Casos: scripts/tests/actions-by-class.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const CLASES = ['lectura', 'escritura', 'destructiva', 'sin clasificar'];
const PESO = { lectura: 0, 'sin clasificar': 1, escritura: 2, destructiva: 3 };
const NEUTRO = null; // un pedazo que no suma clase (un `for`, una asignación, un comentario)

const HERRAMIENTAS_LECTURA = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch']);
const HERRAMIENTAS_ESCRITURA = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const TERMINAL = new Set(['Bash', 'Monitor']);

const LEEN = new Set(('ls cat head tail grep egrep fgrep rg wc sort uniq cut tr echo printf pwd cd date which type file stat du '
  + 'df diff cmp jq tree basename dirname realpath readlink printenv whoami hostname uname ps lsof pgrep test [ [[ true false '
  + 'column xxd od hexdump shasum md5 md5sum sha256sum less more nl comm paste fold expr seq id groups uptime sw_vers '
  + 'sleep wait export set unset local read source . awk sed find xargs time command').split(' '));
const ESCRIBEN = new Set(('cp mv mkdir touch tee ln chmod chown install rsync unzip patch truncate dd mktemp').split(' '));
const PALABRAS_SHELL = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!', '{', '(', 'time', 'sudo', 'nohup', 'exec']);
const CIERRES_SHELL = new Set(['done', 'fi', 'esac', '}', ')', 'in', 'case', 'for', 'function', 'return', 'break', 'continue', 'exit']);
// los comandos que borran o matan procesos, y los gestores de paquetes (son nombres de afuera: van como texto)
const DESTRUYEN = new Set('rm rmdir unlink shred kill pkill killall'.split(' '));
const PAQUETES = new Set('npm pnpm yarn pip pip3 brew'.split(' '));
const REPARTEN = new Set('xargs'.split(' '));
// los que corren un guion: lo que hace el guion no se ve desde el comando
const INTERPRETES = new Set('node python python3 bash sh zsh ruby deno bun npx tsx ts-node osascript make'.split(' '));
const VERBOS_DESTRUYEN = new Set('delete remove rm purge close cancel destroy drop prune'.split(' '));
const VERBOS_ESCRIBEN = new Set(('create merge edit update set add comment review ready reopen rerun run deploy start stop restart '
  + 'apply import upload push install uninstall lock unlock sync fork clone checkout login logout scale patch put post assign '
  + 'approve write save rename move copy enable disable').split(' '));
const VERBOS_LEEN = new Set(('view list ls show get status checks diff search describe logs log query watch version help inspect '
  + 'top account whoami browse cat find read').split(' '));
const CLIENTES_DE_BASE = /^(sqlcmd|psql|mysql|sqlite3|mongo|mongosh|bcp|osql)$/;

/** Saca el contenido de las comillas, para que un `>` o un `rm` citado no cuenten. */
function sinComillas(s) {
  return s.replace(/'[^']*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""');
}

/** La clase de un pedazo de comando (sin `;`, `&&`, `|`). `raw` trae las comillas, para el SQL. */
function clasePedazo(raw) { return clasePedazoConMotivo(raw).clase; }

/** Lo mismo, con la palabra que decidió (para nombrar lo que queda sin clasificar). */
function clasePedazoConMotivo(raw) {
  let s = raw.trim();
  if (!s || s.startsWith('#')) return { clase: NEUTRO };
  let plano = sinComillas(s);
  let palabras = plano.split(/\s+/).filter(Boolean);
  // las asignaciones del comienzo (`X=1 cmd`) y las palabras del shell (`do`, `if`, `sudo`) no son el comando
  while (palabras.length && (PALABRAS_SHELL.has(palabras[0]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(palabras[0]))) palabras.shift();
  if (!palabras.length) return { clase: NEUTRO };
  const cmd = palabras[0].replace(/^.*\//, (m) => (palabras[0].startsWith('./') || palabras[0].startsWith('/') ? m : ''));
  const args = palabras.slice(1);
  const resto = ' ' + args.join(' ') + ' ';
  if (CIERRES_SHELL.has(cmd)) return { clase: NEUTRO };

  // una redirección a un archivo escribe (no `2>&1`, `>&2` ni `/dev/null`)
  let redirige = false;
  for (const m of plano.matchAll(/(\d*)(>>?)(?!&)\s*([^\s;&|<>()]+)/g)) {
    if (!/^\/dev\/(null|stdout|stderr|tty)$/.test(m[3])) redirige = true;
  }

  let clase;
  if (DESTRUYEN.has(cmd)) clase = 'destructiva';
  else if (CLIENTES_DE_BASE.test(cmd)) clase = /\b(DROP|TRUNCATE)\s+(TABLE|DATABASE|SCHEMA|VIEW|PROCEDURE|INDEX)\b|\bDELETE\s+FROM\b/i.test(s) ? 'destructiva'
    : /\b(INSERT|UPDATE|ALTER|CREATE|MERGE|EXEC)\b/i.test(s) ? 'escritura' : 'lectura';
  else if (cmd === 'git') clase = claseGit(args);
  else if (cmd === 'find') clase = /\s-delete\s|\s-exec(dir)?\s+rm\s/.test(resto) ? 'destructiva' : /\s-exec(dir)?\s/.test(resto) ? 'sin clasificar' : 'lectura';
  else if (cmd === 'sed' || cmd === 'perl') clase = /\s-[a-zA-Z]*i/.test(resto) ? 'escritura' : (cmd === 'sed' ? 'lectura' : 'sin clasificar');
  else if (REPARTEN.has(cmd)) clase = args.some((a) => /^(rm|kill)$/.test(a)) ? 'destructiva' : 'sin clasificar';
  else if (PAQUETES.has(cmd)) clase = /\s(install|i|ci|add|uninstall|remove|update|upgrade|publish)\s/.test(resto) ? 'escritura' : /\s(ls|list|view|show|outdated|why|info)\s/.test(resto) ? 'lectura' : 'sin clasificar';
  else if (ESCRIBEN.has(cmd)) clase = 'escritura';
  else if (LEEN.has(cmd)) clase = 'lectura';
  else if (INTERPRETES.has(cmd) || /^[./~]/.test(palabras[0])) clase = 'sin clasificar';
  else clase = claseCli(args);

  if (redirige && PESO[clase] < PESO.escritura) clase = 'escritura';
  return { clase, por: cmd === 'git' || (clase === 'sin clasificar' && !INTERPRETES.has(cmd)) ? `${cmd} ${args[0] || ''}`.trim() : cmd };
}

function claseGit(args) {
  // las opciones globales (`-C <dir>`, `-c x=y`, `--no-pager`) van antes del subcomando
  const a = args.slice();
  while (a.length && a[0].startsWith('-')) { const o = a.shift(); if ((o === '-C' || o === '-c') && a.length) a.shift(); }
  const sub = a[0] || '';
  const r = ' ' + a.slice(1).join(' ') + ' ';
  if (sub === 'reset' && /\s--hard\s/.test(r)) return 'destructiva';
  if (sub === 'push' && (/\s(--force|-f|--force-with-lease\S*|--delete|-d)\s/.test(r) || /\s:\S/.test(r) || /\s\+\S/.test(r))) return 'destructiva';
  if (sub === 'clean' && /\s-[a-zA-Z]*f/.test(r)) return 'destructiva';
  if (sub === 'branch' && /\s(-D|--delete|-d)\s/.test(r)) return 'destructiva';
  if ((sub === 'checkout' || sub === 'restore') && /\s(--|\.)\s|\s--\s/.test(r) && !/\s-b\s/.test(r)) return 'destructiva';
  if (sub === 'stash' && /\s(drop|clear)\s/.test(r)) return 'destructiva';
  if (sub === 'worktree' && /\sremove\s/.test(r)) return 'destructiva';
  if (sub === 'tag' && /\s-d\s/.test(r)) return 'destructiva';
  if (sub === 'branch') return /^\s*(-a|-r|--list|-v|-vv|--show-current|--contains\s.*|--merged.*|--no-merged.*)?\s*$/.test(r) ? 'lectura' : 'escritura';
  if (sub === 'remote') return /\s(add|remove|rm|set-url|rename)\s/.test(r) ? 'escritura' : 'lectura';
  if (sub === 'config') return /\s(--get|--list|-l|--get-all)\s/.test(r) ? 'lectura' : 'escritura';
  if (sub === 'worktree' || sub === 'stash') return /\slist\s/.test(r) || r.trim() === '' && sub === 'worktree' ? 'lectura' : 'escritura';
  if (/^(log|status|diff|show|rev-parse|ls-files|ls-tree|ls-remote|blame|grep|describe|merge-base|rev-list|cat-file|shortlog|reflog|for-each-ref|show-ref|check-ignore|name-rev|fetch|count-objects|var|help|version)$/.test(sub)) return 'lectura';
  if (/^(add|commit|push|merge|rebase|checkout|switch|pull|tag|cherry-pick|revert|am|apply|mv|rm|init|clone|restore|notes|update-index|gc|prune|submodule|reset)$/.test(sub)) return sub === 'rm' ? 'destructiva' : 'escritura';
  return 'sin clasificar';
}

/**
 * Una herramienta de línea de comandos que no es de archivos: por el verbo de sus primeras palabras. Un método HTTP
 * explícito (`-X DELETE`, `--method POST`) también cuenta, y una opción `--delete…` destruye.
 */
function claseCli(args) {
  const r = ' ' + args.join(' ') + ' ';
  if (/\s(-X|--method)\s*DELETE\s/i.test(r) || /\s--delete\S*\s/.test(r)) return 'destructiva';
  if (/\s(-X|--method)\s*(POST|PATCH|PUT)\s/i.test(r)) return 'escritura';
  const verbos = args.filter((a) => /^[a-z][a-z-]*$/.test(a)).slice(0, 3);
  for (const v of verbos) if (VERBOS_DESTRUYEN.has(v)) return 'destructiva';
  for (const v of verbos) {
    if (VERBOS_ESCRIBEN.has(v)) return 'escritura';
    if (VERBOS_LEEN.has(v)) return 'lectura';
  }
  return 'sin clasificar';
}

/** La clase de un comando de la terminal entero: la más grave de sus pedazos. */
function claseComando(summary) { return claseComandoConMotivo(summary).clase; }

function claseComandoConMotivo(summary) {
  const texto = String(summary || '');
  if (!texto.trim()) return { clase: 'sin clasificar', por: '(vacío)' };
  const cortado = /\.\.\.\s*$/.test(texto);
  const cuerpo = cortado ? texto.replace(/\.\.\.\s*$/, '') : texto;
  // se parte sobre el texto sin comillas, para no cortar adentro de una; el SQL se mira en el pedazo con comillas
  const plano = sinComillas(cuerpo);
  const cortes = [];
  const re = /\n|;|&&|\|\||\||(?<![<>])&(?![>&\d])/g;
  let m;
  while ((m = re.exec(plano))) cortes.push([m.index, m[0].length]);
  // las posiciones de `plano` no coinciden con las de `cuerpo` (las comillas se vaciaron): se parte cada uno por su lado
  const pedazosPlanos = [];
  let desde = 0;
  for (const [i, len] of cortes) { pedazosPlanos.push(plano.slice(desde, i)); desde = i + len; }
  pedazosPlanos.push(plano.slice(desde));
  const crudos = partirCrudo(cuerpo);
  let peor = null;
  let por = '(nada reconocible)';
  pedazosPlanos.forEach((p, i) => {
    // el pedazo crudo correspondiente sólo hace falta para el SQL; si el partido no coincide, alcanza el plano
    const crudo = crudos.length === pedazosPlanos.length ? crudos[i] : p;
    const { clase: c, por: p2 } = clasePedazoConMotivo(crudo);
    if (c && (peor === null || PESO[c] > PESO[peor])) { peor = c; por = p2; }
  });
  if (peor === null) peor = 'sin clasificar';
  if (cortado && peor !== 'destructiva') return { clase: 'sin clasificar', por: '(cortado a 500)' };
  return { clase: peor, por };
}

/** Parte el comando con comillas por los mismos cortes, saltando lo que está entre comillas. */
function partirCrudo(s) {
  const out = [];
  let cur = '';
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { cur += ch; if (ch === '\\' && q === '"' && i + 1 < s.length) { cur += s[++i]; } else if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    const dos = s.slice(i, i + 2);
    if (dos === '&&' || dos === '||') { out.push(cur); cur = ''; i++; continue; }
    if (ch === '\n' || ch === ';' || ch === '|' || (ch === '&' && !/[<>]/.test(s[i - 1] || '') && !/[>&\d]/.test(s[i + 1] || ''))) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

/** La clase de una línea del grabador. */
function classify(obs) {
  const tool = String((obs && obs.tool) || '');
  if (HERRAMIENTAS_LECTURA.has(tool)) return 'lectura';
  if (HERRAMIENTAS_ESCRITURA.has(tool)) return 'escritura';
  if (TERMINAL.has(tool)) return claseComando(obs.summary);
  if (/^mcp__.+__(get|list|read|search|find|view|query|describe)[-_]/.test(tool)) return 'lectura';
  return 'sin clasificar';
}

/** El repo de una línea: la carpeta del grabador, sin el sufijo de la copia de trabajo. */
function repoDe(obs) {
  const r = obs && typeof obs.repo === 'string' ? obs.repo.trim() : '';
  if (!r) return '(sin repo)';
  const partes = r.replace(/\/\.[^/]+\/worktrees\/[^/]+$/, '').split('/');
  partes[partes.length - 1] = partes[partes.length - 1].replace(/--.*$/, '');
  return partes.join('/');
}

function msDe(ts) {
  if (typeof ts === 'number') return ts < 1e12 ? ts * 1000 : ts;
  const n = Date.parse(ts);
  return Number.isFinite(n) ? n : null;
}

/** El lunes (UTC) de la semana ISO, como AAAA-MM-DD. */
function semanaDe(ms) {
  const d = new Date(ms);
  const dia = (d.getUTCDay() + 6) % 7; // lunes = 0
  const lunes = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dia));
  return lunes.toISOString().slice(0, 10);
}

function carpetaPorDefecto() {
  try { return require('../lib/loose-logs.js').looseLogPath('tycon-observations'); } catch (_) { return null; }
}

/**
 * El informe. `weeks` limita a las últimas N semanas (contando la actual); sin él, todo lo que haya.
 * Devuelve { medido, total, filas: [{ semana, repo, cuentas }], sinClasificarComun: [[nombre, n]] }.
 */
function report({ dir = carpetaPorDefecto(), weeks = null, repo = null, now = Date.now() } = {}) {
  let archivos = [];
  try { archivos = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch (_) { return { medido: false, total: 0, filas: [], sinClasificarComun: [], dir }; }
  const desde = weeks ? Date.parse(semanaDe(now)) - (weeks - 1) * 7 * 86400000 : null;
  if (desde !== null) {
    const mesDesde = new Date(desde).toISOString().slice(0, 7);
    archivos = archivos.filter((f) => !/^\d{4}-\d{2}\.jsonl$/.test(f) || f.slice(0, 7) >= mesDesde);
  }
  const filas = new Map();
  const comun = new Map();
  let total = 0;
  let leido = false;
  for (const f of archivos) {
    let raw;
    try { raw = fs.readFileSync(path.join(dir, f), 'utf8'); leido = true; } catch (_) { continue; }
    for (const linea of raw.split('\n')) {
      if (!linea.trim()) continue;
      let o;
      try { o = JSON.parse(linea); } catch (_) { continue; }
      const ms = msDe(o.ts);
      if (ms === null || (desde !== null && ms < desde)) continue;
      const rp = repoDe(o);
      if (repo && !rp.includes(repo)) continue;
      const clase = classify(o);
      const semana = semanaDe(ms);
      const k = semana + '\0' + rp;
      if (!filas.has(k)) filas.set(k, { semana, repo: rp, cuentas: Object.fromEntries(CLASES.map((c) => [c, 0])) });
      filas.get(k).cuentas[clase]++;
      total++;
      if (clase === 'sin clasificar') {
        const nombre = TERMINAL.has(o.tool) ? 'terminal: ' + String(claseComandoConMotivo(o.summary).por).replace(/^.*\//, '').slice(0, 30) : String(o.tool || '(sin herramienta)');
        comun.set(nombre, (comun.get(nombre) || 0) + 1);
      }
    }
  }
  const lista = [...filas.values()].sort((a, b) => (a.semana < b.semana ? 1 : a.semana > b.semana ? -1 : a.repo.localeCompare(b.repo)));
  return { medido: leido && total > 0, total, filas: lista, sinClasificarComun: [...comun.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8), dir };
}


function pct(n, d) { return d ? Math.round((100 * n) / d) + '%' : '-'; }

function texto(r) {
  if (!r.medido) return `Acciones por clase (T-528): no medido — no hay registros del grabador de instintos en ${r.dir || '(sin carpeta)'}.\n`
    + 'El grabador se prende con la integración «instincts»; sin él no hay de dónde contar.\n';
  const tot = Object.fromEntries(CLASES.map((c) => [c, 0]));
  for (const f of r.filas) for (const c of CLASES) tot[c] += f.cuentas[c];
  const out = [];
  out.push(`Acciones de los agentes por clase (T-528) — ${r.total} acciones`);
  out.push(`  lectura: ${pct(tot.lectura, r.total)} · escritura: ${pct(tot.escritura, r.total)} · destructiva: ${pct(tot.destructiva, r.total)} · sin clasificar: ${pct(tot['sin clasificar'], r.total)}`);
  out.push('');
  const ancho = Math.min(48, Math.max(10, ...r.filas.map((f) => f.repo.length)));
  out.push(['semana    ', 'repo'.padEnd(ancho), 'lectura', 'escritura', 'destructiva', 'sin clasificar'].join('  '));
  for (const f of r.filas) {
    const c = f.cuentas;
    out.push([f.semana, f.repo.slice(0, ancho).padEnd(ancho), String(c.lectura).padStart(7), String(c.escritura).padStart(9), String(c.destructiva).padStart(11), String(c['sin clasificar']).padStart(14)].join('  '));
  }
  if (r.sinClasificarComun.length) {
    out.push('');
    out.push('Lo más común sin clasificar: ' + r.sinClasificarComun.map(([k, n]) => `${k} (${n})`).join(' · '));
  }
  return out.join('\n') + '\n';
}

function cli(argv) {
  const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const opts = {};
  if (val('--dir')) opts.dir = val('--dir');
  if (val('--repo')) opts.repo = val('--repo');
  if (!argv.includes('--all')) opts.weeks = Number(val('--weeks')) || 4;
  const r = report(opts);
  process.stdout.write(argv.includes('--json') ? JSON.stringify(r, null, 2) + '\n' : texto(r));
  return 0;
}

module.exports = { classify, report, repoDe, semanaDe, CLASES };

if (require.main === module) process.exit(cli(process.argv.slice(2)));
