#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/*
 * product-report.js — EL PARTE DEL PRODUCTO DE UNA SEMANA, COMO BORRADOR (T-523)
 *
 * Arma, con lo que entró a `main` de los repos del producto, el borrador del parte que el dueño edita y manda: qué
 * hay de nuevo, qué se arregló, qué documentación y mantenimiento entró, con la historia de cada cosa. El tablero mide
 * el arnés (frenos, controles, firmas) y run-report.js explica una ejecución; esto cuenta lo que le llegó al producto.
 *
 * De dónde sale cada dato: el historial de la rama principal de cada repo, sólo sus commits de primer padre del
 * período. Un pedido es el merge que deja la plataforma («Merge pull request #N from …», con el título abajo, o
 * «Merged PR N: título») o un pedido aplastado (el asunto termina en «(#N)»). Un commit directo a main no es un
 * pedido y no sale. El tipo y las historias salen del título: `feat` es nuevo, `fix` es arreglo, `docs` es
 * documentación y el resto es mantenimiento; las historias son los `T-NNN` y los «historia X.Y» que nombra.
 *
 * El borrador va en castellano llano: el título de cada pedido sin su prefijo técnico, los pedidos de una misma
 * historia en un solo renglón (con el resumen del primero) y el mantenimiento sólo como cuenta, porque no es noticia
 * para quien recibe el parte. Cada renglón nombra su historia. El JSON (`--json`) trae todos los pedidos, también
 * los de mantenimiento, y la lista de historias con sus pedidos.
 *
 * Un repo que no se pudo leer sale «no medido» con el motivo: nunca como una semana sin cambios.
 *
 * Sólo lee. Sin `--out`, el parte va a la salida; con `--out <archivo>`, lo escribe ahí y dice la ruta.
 *
 * Uso:  node scripts/tools/product-report.js [--repo <dir>]... [--since AAAA-MM-DD] [--until AAAA-MM-DD]
 *                                            [--ref <rama>] [--out <archivo>] [--json]
 *       Sin --repo, el repo de la carpeta actual. Sin --since/--until, la última semana, con el día en curso.
 *       Sin --ref, origin/main y, si no está, main.
 * Salida: 0 con el parte · 2 si no se pudo leer ningún repo · 1 si un argumento no se entiende.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// tipo, título de su sección y cómo se cuenta (uno, varios)
const TIPOS = [
  ['nuevo', 'Lo nuevo', ['nuevo', 'nuevos']],
  ['arreglo', 'Arreglos', ['arreglo', 'arreglos']],
  ['documentacion', 'Documentación', ['de documentación', 'de documentación']],
  ['mantenimiento', 'Mantenimiento', ['de mantenimiento', 'de mantenimiento']],
];
// el mantenimiento (dependencias, firmas, pruebas) no es noticia para quien recibe el parte: sale como cuenta
const SOLO_CUENTA = new Set(['mantenimiento']);
const TIPO_DE = { feat: 'nuevo', fix: 'arreglo', docs: 'documentacion' };
const FECHA = /^\d{4}-\d\d-\d\d$/;

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) return { ok: false, motivo: r.error.message };
  if (r.status !== 0) return { ok: false, motivo: (r.stderr || '').trim().split('\n')[0] || `git salió ${r.status}` };
  return { ok: true, out: r.stdout };
}

const fechaLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const diaMes = (iso) => { const [, m, d] = iso.split('-'); return `${Number(d)}/${Number(m)}`; };

/** El título de un pedido, sin el prefijo técnico: tipo, historias y lo que se lee. */
function leerTitulo(titulo) {
  const m = /^(\w+)(?:\(([^)]*)\))?!?:\s*(.*)$/.exec(titulo);
  const tipo = m ? (TIPO_DE[m[1].toLowerCase()] || 'mantenimiento') : 'mantenimiento';
  const resumen = (m ? m[3] : titulo).trim();
  const historias = [];
  for (const h of titulo.matchAll(/\bT-\d+\b/g)) if (!historias.includes(h[0])) historias.push(h[0]);
  for (const h of titulo.matchAll(/\bhistoria[- ](\d+\.\d+)\b/gi)) {
    const id = `historia ${h[1]}`;
    if (!historias.includes(id)) historias.push(id);
  }
  return { tipo, resumen, historias };
}

/** El pedido que trae un commit de primer padre de main, o null si no es un pedido. */
function pedidoDe(asunto, cuerpo) {
  const titulo1 = (cuerpo.split('\n').map((l) => l.trim()).find(Boolean)) || '';
  let m = /^Merge pull request #(\d+) from /.exec(asunto);
  if (m) return { numero: Number(m[1]), titulo: titulo1 || asunto };
  m = /^Merged PR (\d+):\s*(.*)$/.exec(asunto);
  if (m) return { numero: Number(m[1]), titulo: m[2] || titulo1 };
  m = /^(.*\S)\s*\(#(\d+)\)\s*$/.exec(asunto);
  if (m) return { numero: Number(m[2]), titulo: m[1] };
  return null;
}

function leerRepo(repo, { desde, hasta, ref }) {
  const base = { repo, nombre: path.basename(repo), medido: false, pedidos: [] };
  if (!fs.existsSync(repo)) return { ...base, motivo: 'la carpeta no existe' };
  const top = git(repo, ['rev-parse', '--show-toplevel']);
  if (!top.ok) return { ...base, motivo: top.motivo };
  base.nombre = path.basename(top.out.trim());
  const candidatas = ref ? [ref] : ['origin/main', 'main'];
  const rama = candidatas.find((r) => git(repo, ['rev-parse', '--verify', '--quiet', `${r}^{commit}`]).ok);
  if (!rama) return { ...base, motivo: `no tiene ${candidatas.join(' ni ')}` };
  const log = git(repo, ['log', rama, '--first-parent', '--reverse', `--since=${desde}T00:00:00`, `--until=${hasta}T23:59:59`,
    '--format=%cI%x1f%s%x1f%b%x1e']);
  if (!log.ok) return { ...base, motivo: log.motivo };
  const vistos = new Set();
  const pedidos = [];
  for (const reg of log.out.split('\x1e')) {
    const [fecha, asunto, cuerpo] = reg.replace(/^\n/, '').split('\x1f');
    if (!asunto) continue;
    const p = pedidoDe(asunto, cuerpo || '');
    if (!p || vistos.has(p.numero)) continue;
    vistos.add(p.numero);
    pedidos.push({ numero: p.numero, titulo: p.titulo, fecha: fecha.slice(0, 10), ...leerTitulo(p.titulo) });
  }
  return { ...base, medido: true, ref: rama, pedidos };
}

function armar(opciones) {
  const repos = opciones.repos.map((r) => leerRepo(path.resolve(r), opciones));
  const historias = new Map();
  for (const r of repos) for (const p of r.pedidos) for (const h of p.historias) {
    if (!historias.has(h)) historias.set(h, []);
    historias.get(h).push(p.numero);
  }
  return {
    periodo: { desde: opciones.desde, hasta: opciones.hasta },
    repos,
    historias: [...historias].map(([id, pedidos]) => ({ id, pedidos })),
  };
}

// los pedidos de una misma historia van en un renglón, con el resumen del primero; los sin historia, de a uno
function agrupar(pedidos) {
  const grupos = [];
  const porHistoria = new Map();
  for (const p of pedidos) {
    const h = p.historias[0];
    if (h && porHistoria.has(h)) { porHistoria.get(h).pedidos.push(p); continue; }
    const g = { historia: h || null, pedidos: [p] };
    if (h) porHistoria.set(h, g);
    grupos.push(g);
  }
  return grupos;
}

function plural(n, uno, varios) { return `${n} ${n === 1 ? uno : varios}`; }

function texto(parte) {
  const medidos = parte.repos.filter((r) => r.medido);
  const todos = medidos.flatMap((r) => r.pedidos.map((p) => ({ ...p, repoNombre: r.nombre })));
  const variosRepos = medidos.length > 1;
  const l = [];
  l.push(`# Parte del producto — semana del ${diaMes(parte.periodo.desde)} al ${diaMes(parte.periodo.hasta)}`, '');
  l.push('> Borrador armado con lo que entró a main. Editalo antes de mandarlo: lo que no está en un pedido no sale acá.', '');
  const cuenta = TIPOS.map(([t, , formas]) => [formas, todos.filter((p) => p.tipo === t).length]).filter(([, n]) => n)
    .map(([[uno, varios], n]) => `${n} ${n === 1 ? uno : varios}`);
  l.push(`En la semana entraron ${plural(todos.length, 'pedido', 'pedidos')} en ${plural(medidos.length, 'repo', 'repos')}` +
    (cuenta.length ? ` (${cuenta.join(', ')}).` : '.'));
  for (const r of parte.repos.filter((x) => !x.medido)) l.push(`- ${r.repo}: no medido (${r.motivo}).`);
  l.push('');
  for (const [tipo, nombre] of TIPOS) {
    const de = todos.filter((p) => p.tipo === tipo);
    if (!de.length || SOLO_CUENTA.has(tipo)) continue;
    l.push(`## ${nombre}`, '');
    for (const g of agrupar(de)) {
      const nums = g.pedidos.map((p) => `#${p.numero}`).join(', ');
      const donde = variosRepos ? ` — ${[...new Set(g.pedidos.map((p) => p.repoNombre))].join(', ')}` : '';
      l.push(`- ${g.historia ? `${g.historia}: ` : ''}${g.pedidos[0].resumen} (${nums})${donde}`);
    }
    l.push('');
  }
  l.push('## Para completar', '', '- Qué viene la semana que viene:', '- Qué tiene que decidir quien lo recibe:', '');
  return l.join('\n');
}

function uso(msg) {
  process.stderr.write(`product-report: ${msg}\nUso: node scripts/tools/product-report.js [--repo <dir>]... [--since AAAA-MM-DD] [--until AAAA-MM-DD] [--ref <rama>] [--out <archivo>] [--json]\n`);
  process.exit(1);
}


function main(argv) {
  const op = { repos: [], desde: null, hasta: null, ref: null, out: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const valor = () => { if (i + 1 >= argv.length) uso(`falta el valor de ${a}`); return argv[++i]; };
    if (a === '--repo') op.repos.push(valor());
    else if (a === '--since') op.desde = valor();
    else if (a === '--until') op.hasta = valor();
    else if (a === '--ref') op.ref = valor();
    else if (a === '--out') op.out = valor();
    else if (a === '--json') op.json = true;
    else uso(`no entiendo ${a}`);
  }
  const hoy = new Date();
  op.hasta = op.hasta || fechaLocal(hoy);
  op.desde = op.desde || fechaLocal(new Date(hoy.getTime() - 6 * 24 * 3600 * 1000));
  if (!FECHA.test(op.desde) || !FECHA.test(op.hasta)) uso('las fechas van como AAAA-MM-DD');
  if (op.desde > op.hasta) uso('--since va antes que --until');
  if (!op.repos.length) op.repos.push(process.cwd());

  const parte = armar(op);
  if (!parte.repos.some((r) => r.medido)) {
    for (const r of parte.repos) process.stderr.write(`product-report: ${r.repo}: no medido (${r.motivo})\n`);
    return 2;
  }
  const salida = op.json ? `${JSON.stringify(parte, null, 2)}\n` : texto(parte);
  if (op.out) {
    fs.mkdirSync(path.dirname(path.resolve(op.out)), { recursive: true });
    fs.writeFileSync(op.out, salida);
    process.stdout.write(`parte escrito en ${path.resolve(op.out)}\n`);
  } else {
    process.stdout.write(salida);
  }
  return 0;
}

// exitCode y no exit(): con la salida a un tubo, exit() corta lo que todavía no se escribió
if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { leerTitulo, pedidoDe, armar, texto };
