#!/usr/bin/env node
'use strict';
/**
 * core-pack-names.js — el techo de paquetes y productos del núcleo.
 *
 * El núcleo no nombra la ruta de un paquete que no viaja con él (`packs/<paquete>/` de uno que no está en este repo) ni
 * los productos inventados de los ejemplos. Este control cuenta, por archivo del núcleo, las líneas de lo que va al
 * commit (el índice de git) que los nombran, y las compara con su techo (scripts/ci/core-pack-names.json, que dice
 * también qué productos se buscan).
 *
 * Frena (sale 1): un archivo que los nombra y no está en la lista, o uno que pasa su techo. Avisa y no frena: un archivo
 * que bajó de su techo o quedó en cero, porque la tanda que lo limpia no tiene que tocar la lista para entrar. La lista
 * sólo baja: el aviso dice a cuánto.
 *
 * Qué no es núcleo: lo mismo que para el control de plataformas (`core()` de check-core-neutrality.js: conectores,
 * pruebas, fotos, casos del banco, firmas), lo que vive en packs/, las tablas de la publicación (la de reemplazos y la
 * de denegación, de donde salen los nombres anónimos) y este control con sus reglas.
 *
 * Uso: node scripts/ci/core-pack-names.js --repo <dir> [--measure] [--json] [--skip-thin]
 *   --skip-thin lo pasa sólo el gancho público cuando lo corre por pedido de la copia del repo de mantenimiento: si el
 *   árbol además es el adelgazado (su .tycon/internal-forms.json dice layout thin), no cuenta, porque ese repo no se
 *   publica y sus historias y registros nombran los productos con derecho; lo que se publica lo mira el repo público
 *   sale 0 dentro del techo · 1 algo sube o es nuevo · 2 no pude mirar (git o las reglas)
 *   --measure imprime lo que cuenta cada archivo (para armar la lista) y sale 0
 * Casos: scripts/tests/core-pack-names.test.js
 */

const path = require('path');
const { spawnSync } = require('child_process');
const { core } = require('./check-core-neutrality.js');

const RULES = 'scripts/ci/core-pack-names.json';
const SELF = 'scripts/ci/core-pack-names.js';
const THIN_FORMS = '.tycon/internal-forms.json';
// las tablas de la publicación nombran los productos por definición: de ahí salen los nombres anónimos
const PUBLISHING_TABLES = new Set(['scripts/publishing/replacements.json', 'scripts/publishing/denylist.json']);
const MAX_BUFFER = 512 * 1024 * 1024;

class LookError extends Error {}

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, '-c', 'color.ui=never', ...args], { encoding: 'utf8', maxBuffer: MAX_BUFFER, windowsHide: true });
  if (r.error) throw new LookError(`git no corrió (${r.error.code || r.error.message})`);
  return r;
}

/** ¿Está en el índice? */
function inIndex(repo, rel) {
  return git(repo, ['ls-files', '--error-unmatch', '--', rel]).status === 0;
}

function indexed(repo, rel) {
  const r = git(repo, ['show', `:${rel}`]);
  if (r.status !== 0) throw new LookError(`${rel} está en el índice y no se puede leer (git show salió con ${r.status})`);
  return r.stdout;
}

/** Las reglas, del índice. Mal escritas o ausentes: no se puede mirar. */
function rulesOf(repo) {
  let raw;
  try { raw = JSON.parse(indexed(repo, RULES)); } catch (e) {
    throw new LookError(`no pude leer ${RULES} del índice (${e instanceof LookError ? e.message : e.message})`);
  }
  const ok = raw && Array.isArray(raw.products) && raw.products.length > 0 && raw.products.every((p) => /^[A-Za-z]+$/.test(p))
    && raw.ceilings && typeof raw.ceilings === 'object' && !Array.isArray(raw.ceilings)
    && Object.values(raw.ceilings).every((n) => Number.isInteger(n) && n > 0);
  if (!ok) throw new LookError(`${RULES} mal escrito: «products» es una lista de nombres (sólo letras) y «ceilings» un mapa archivo → entero mayor que 0`);
  return raw;
}

/** Los paquetes que viajan con el repo (packs/<p>/pack.json en el índice): nombrarlos no es salir del núcleo. */
function ownPacks(repo) {
  const r = git(repo, ['ls-files', '-z', '--', 'packs/*/pack.json']);
  if (r.status !== 0) throw new LookError(`git ls-files salió con ${r.status}`);
  return new Set(r.stdout.split('\0').filter(Boolean).map((rel) => rel.split('/')[1]));
}

/** ¿Esta línea nombra un paquete de afuera o un producto? */
function lineMatcher(products, own) {
  const prod = new RegExp(`(?<![A-Za-z0-9])(?:${products.join('|')})`, 'i');
  const pack = /(?<![A-Za-z0-9_.-])packs\/([a-z][a-z0-9-]*)\//g;
  return (line) => {
    if (prod.test(line)) return true;
    for (const m of line.matchAll(pack)) if (!own.has(m[1])) return true;
    return false;
  };
}

/** Lo que cuenta cada archivo del núcleo: { rel: líneas }, sólo los que tienen alguna. */
function measure(repo, rules) {
  const own = ownPacks(repo);
  // un primer barrido barato (sin bordes de palabra, que el grep de git no tiene igual en todas las máquinas) elige los
  // archivos; el conteo de verdad lo hace la expresión de acá
  const pattern = ['packs/', ...rules.products].join('|');
  const g = git(repo, ['grep', '--cached', '-l', '-I', '-i', '-E', '-z', '-e', pattern]);
  if (g.status !== 0 && g.status !== 1) throw new LookError(`git grep salió con ${g.status}: ${(g.stderr || '').trim().slice(0, 200)}`);
  const matches = lineMatcher(rules.products, own);
  const out = {};
  for (const rel of g.stdout.split('\0').filter(Boolean)) {
    if (!core(rel) || rel.startsWith('packs/') || rel === RULES || rel === SELF || PUBLISHING_TABLES.has(rel)) continue;
    const n = indexed(repo, rel).split('\n').filter(matches).length;
    if (n) out[rel] = n;
  }
  return out;
}

/** { problems: [...] frenan, notices: [...] avisan } de comparar lo contado con los techos. */
function compare(counts, ceilings) {
  const problems = [];
  const notices = [];
  for (const [rel, n] of Object.entries(counts).sort()) {
    const top = ceilings[rel];
    if (top === undefined) problems.push(`${rel}: nombra ${n} vez/veces un paquete de afuera o un producto y no está en ${RULES}`);
    else if (n > top) problems.push(`${rel}: ${n} líneas y su techo es ${top}`);
    else if (n < top) notices.push(`${rel}: va ${n} y su techo es ${top}: bajalo a ${n} en ${RULES}`);
  }
  for (const rel of Object.keys(ceilings).sort()) {
    if (!(rel in counts)) notices.push(`${rel}: ya no nombra ninguno: sacalo de ${RULES}`);
  }
  return { problems, notices };
}

/** ¿El repo de mantenimiento adelgazado? Lo dice su `.tycon/internal-forms.json` del índice. */
function thinLayout(repo) {
  try { return inIndex(repo, THIN_FORMS) && JSON.parse(indexed(repo, THIN_FORMS)).layout === 'thin'; } catch (_) { return false; }
}

function check(repo, { skipThin = false } = {}) {
  // el salteo lo pide quien llama y además el árbol tiene que serlo: un archivo agregado por un commit no alcanza para
  // apagar el control en el repo público
  if (skipThin && thinLayout(repo)) {
    return { counts: {}, problems: [], notices: [], skipped: 'el repo de mantenimiento adelgazado no se publica: lo mira el control del repo público' };
  }
  // un árbol que no trae el control ni sus reglas (el repo de un producto, el laboratorio de otra prueba) no tiene núcleo
  // que contar; uno que trae el control y no sus reglas sí frena: borrar las reglas no lo apaga
  if (!inIndex(repo, RULES) && !inIndex(repo, SELF)) {
    return { counts: {}, problems: [], notices: [], skipped: 'el árbol no trae el control ni sus reglas: nada que contar' };
  }
  const rules = rulesOf(repo);
  const counts = measure(repo, rules);
  return { counts, ...compare(counts, rules.ceilings) };
}

function main(argv) {
  const at = argv.indexOf('--repo');
  const repo = path.resolve(at >= 0 && argv[at + 1] ? argv[at + 1] : process.cwd());
  try {
    if (argv.includes('--measure')) {
      const counts = measure(repo, rulesOf(repo));
      console.log(JSON.stringify(counts, Object.keys(counts).sort(), 2));
      return 0;
    }
    const r = check(repo, { skipThin: argv.includes('--skip-thin') });
    if (argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
    if (r.skipped) { console.log(`✅ core-pack-names: ${r.skipped}`); return 0; }
    for (const n of r.notices) console.log(`ℹ core-pack-names: ${n}`);
    if (r.problems.length) {
      for (const p of r.problems) console.error(`❌ core-pack-names: ${p}`);
      console.error('   El núcleo no nombra la ruta de un paquete que no viaja con él ni los productos de los ejemplos: va al paquete, o un ejemplo neutro.');
      return 1;
    }
    const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
    console.log(`✅ core-pack-names: ${total} línea(s) en ${Object.keys(r.counts).length} archivo(s) del núcleo, dentro del techo`);
    return 0;
  } catch (e) {
    console.error(`❌ core-pack-names: no pude mirar — ${e.message}`);
    return 2;
  }
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { check, compare, lineMatcher, measure, RULES };
