#!/usr/bin/env node
'use strict';
/**
 * risk-vs-topics.js — lo que la regla de hoy marca y los temas no (@story-9.26).
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Sin modo, el riesgo alto lo decide la regla de hoy (`riesgoDeArchivos` y `esManifiesto` de risk-paths.js). Con modos,
 * lo deciden los temas de topics.js con las reglas que suman controles (work-rules.js). Si un archivo pide controles hoy
 * y ningún tema lo marca, ese día deja de pedirlos sin que nadie lo haya decidido. Esta herramienta mide cuántos, en
 * los commits reales de los repos, para decidir con números y no a ojo.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * Por cada repo, los commits de los últimos `--days` días (90 por omisión), sin los merges (el primero, contra el árbol
 * vacío). De cada commit, sus archivos (un renombrado, por su ruta nueva) y sus renglones agregados y borrados, con las
 * mismas banderas que `changeFromGit` de topics.js. Un archivo cuenta cuando la regla de hoy pide controles (sin la
 * superficie compartida, que work-rules.js convierte en reglas de carpeta) y ningún tema con una regla de fábrica que suma
 * controles lo marca. Los temas se miden con `detect` y el catálogo de la organización, **sin** los cuatro detectores que
 * copian la regla de hoy (`DE_LA_926`): así se ve lo que los demás temas dejan afuera, con esos cuatro o sin ellos.
 * Cada archivo va a cada caso que cumple: A (`auth` o `security` en la ruta), B (`payment`), C (un manifiesto dentro de
 * las pruebas), D (un .sql o `drizzle/` dentro de las pruebas); «otros», el que no cumple ninguno.
 *
 * Es una aproximación: la regla de hoy y los temas que leen el repo miran el clon de hoy (su configuración, su
 * constancia de controles, el contenido de hoy de cada archivo), no el árbol del commit.
 *
 * Lo que NO hace, a propósito: no escribe nada, no frena nada. Es un informe: con casos también sale 0.
 *
 * Uso:   node scripts/tools/risk-vs-topics.js --repo <clon>... [--days <n>] [--json]
 * Salida: 0 todo medido · 2 algo no medido (un repo que no es git o cuyo git falla, o un archivo en que la regla de hoy
 *         no pudo decidir: va a «no medido» con su motivo, nunca a un caso) o un uso equivocado.
 * Casos: scripts/tests/risk-vs-topics.test.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const { spawnGit } = require(path.join(ROOT, 'scripts', 'lib', 'clean-git-env.js'));
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const T = require(path.join(LIB, 'topics.js'));
const RP = require(path.join(LIB, 'risk-paths.js'));
const SS = require(path.join(LIB, 'source-signals.js'));
const { FACTORY_RULES } = require(path.join(ROOT, 'scripts', 'lib', 'work-rules.js'));

const DIAS = 90;
const SALIDA_MAX = 256 * 1024 * 1024;
// los detectores que copian la regla de hoy: se sacan para medir lo que los demás temas dejan afuera
const DE_LA_926 = Object.freeze(['ruta-de-permisos', 'ruta-de-pagos', 'manifiesto-en-pruebas', 'migracion-en-pruebas']);
// los temas con una regla de fábrica que suma controles; tamaño y carpeta no dependen del archivo, y declarada la marca la historia
const TEMAS = new Set(FACTORY_RULES.filter((r) => !['size', 'folder', 'declared'].includes(r.topic)).map((r) => r.topic));
const CASOS = Object.freeze(['A', 'B', 'C', 'D', 'otros']);
const QUE_ES = Object.freeze({ A: 'auth o security en la ruta', B: 'payment en la ruta', C: 'un manifiesto dentro de las pruebas',
  D: 'un .sql o drizzle/ dentro de las pruebas', otros: 'ninguno de los cuatro' });

function gitPorDefecto(repo, args) {
  // `log.showroot` en false en la máquina deja sin archivos al primer commit, y sin error
  const r = spawnGit(repo, ['-c', 'core.quotepath=false', '-c', 'log.showroot=true', ...args], { timeout: 60000, maxBuffer: SALIDA_MAX });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${String(r.stderr || '').trim().split('\n')[0] || `salió con ${r.status}`}`);
  return r.stdout;
}

/** Los casos de un archivo que la regla de hoy marca y ningún tema mira. */
function casosDe(rel, manifiesto) {
  const prueba = SS.esDePrueba(rel);
  const out = [];
  if (T.RE_RUTA_PERMISOS.test(rel)) out.push('A');
  if (T.RE_RUTA_PAGOS.test(rel)) out.push('B');
  if (prueba && manifiesto) out.push('C');
  if (prueba && T.RE_MIGRACION_DEL_PORTON.test(rel)) out.push('D');
  return out.length ? out : ['otros'];
}

const DE_RENGLON = ['pattern', 'signal'];
/**
 * De estos archivos, los que algún tema que suma controles marca por un renglón: `Set` de rutas. Da lo mismo que pasarle
 * los renglones a `detect`, que vuelve a decidir en cada uno si el detector mira ese archivo: en un commit que trae el
 * árbol entero son millones de veces la misma pregunta. Acá se le pregunta a `detect` una vez por archivo, con un detector
 * que marca cualquier renglón, y después se busca hasta el primero que marca.
 */
function marcadosPorRenglon(files, lines, cat) {
  const detectores = cat.detectors.filter((d) => DE_RENGLON.includes(d.kind) && TEMAS.has(d.topic));
  const porArchivo = new Map([...files].map((f) => [f, []]));
  for (const l of lines) { const suyos = porArchivo.get(l.file); if (suyos) suyos.push(l); }
  const out = new Set();
  for (const [file, suyos] of porArchivo) {
    if (!suyos.length) continue;
    const miran = detectores.filter((d) => T.detect({ lines: [{ ...suyos[0], texto: '' }], catalog: { detectors: [{ ...d, re: /(?:)/ }] } }).hits.length);
    if (miran.length && suyos.some((l) => miran.some((d) => d.re.test(l.texto)))) out.add(file);
  }
  return out;
}

/** Los archivos de un commit (`git show --name-status -z`), como los arma `changeFromGit`. */
function archivosDelCommit(nombre, salida) {
  const t = salida.split('\0');
  const files = [];
  for (let i = 0; i < t.length && t[i];) {
    const st = t[i];
    if (/^[RC]/.test(st)) { files.push({ repo: nombre, file: t[i + 2], borrada: false }); i += 3; continue; }
    files.push({ repo: nombre, file: t[i + 1], borrada: st.startsWith('D') });
    i += 2;
  }
  return files;
}

/** La medición de un clon: `{ repo, ruta, medido, motivo?, commits, casos, noMedidos }`. */
function medirRepo(dir, { days = DIAS, git = gitPorDefecto } = {}) {
  const ruta = path.resolve(dir);
  const nombre = path.basename(ruta);
  const out = { repo: nombre, ruta, medido: true, commits: 0, casos: [], noMedidos: [] };
  let shas;
  let cat;
  try {
    // una subcarpeta no es un clon: las rutas de git vienen desde la raíz y la regla de hoy miraría otra carpeta
    const raiz = git(ruta, ['rev-parse', '--show-toplevel']).trim();
    // la forma nativa da el nombre como está en el disco: otra caja o la otra forma del acento son la misma carpeta
    if (fs.realpathSync.native(raiz) !== fs.realpathSync.native(ruta)) throw new Error(`no es la raíz de un clon (la raíz es ${raiz})`);
    shas = git(ruta, ['log', '--no-merges', `--since=${days}.days`, '--format=%H']).split('\n').filter(Boolean);
    const c = T.catalog({ repo: ruta, git });
    cat = { ...c, detectors: c.detectors.filter((d) => !DE_LA_926.includes(d.id)) };
  } catch (e) {
    return { ...out, medido: false, motivo: String((e && e.message) || e).split('\n')[0] };
  }
  // un tema o una señal de un paquete que no entra deja afuera lo que marcaría: la cuenta no está medida
  for (const a of cat.avisos || []) {
    if (/no cuenta|no se suma/.test(a)) out.noMedidos.push({ repo: nombre, motivo: a });
  }
  // el veredicto de hoy depende sólo de la ruta y del clon, no del commit: cada ruta se mide una vez
  const hoy = new Map();
  const reglaDeHoy = (rel) => {
    if (!hoy.has(rel)) hoy.set(rel, { r: RP.riesgoDeArchivos([rel], { repo: ruta, superficie: () => null }), manifiesto: RP.esManifiesto(rel) });
    return hoy.get(rel);
  };
  for (const sha of shas) {
    let files;
    let lines;
    try {
      files = archivosDelCommit(nombre, git(ruta, ['show', '--format=', '--no-color', '--name-status', '-z', '-M', sha]));
      const crudas = SS.lineasDelDiff(git(ruta, ['show', '--format=', '--no-color', '--no-ext-diff', '--no-prefix', '-M', '-U0', sha]));
      lines = crudas.map((l) => ({ repo: nombre, ...l }));
    } catch (e) {
      out.noMedidos.push({ repo: nombre, commit: sha, motivo: String((e && e.message) || e).split('\n')[0] });
      continue;
    }
    out.commits++;
    const r = T.detect({ files, roots: { [nombre]: ruta }, catalog: cat });
    // lo que un detector no pudo leer: marca en duda, así que el archivo saldría del conteo sin decirlo
    for (const a of r.avisos || []) {
      if (a.startsWith('no medido: ')) out.noMedidos.push({ repo: nombre, commit: sha, motivo: a.slice('no medido: '.length) });
    }
    const marcados = new Set(r.hits.filter((h) => TEMAS.has(h.topic) && h.file).map((h) => h.file));
    const pide = (v) => v.r.rule !== 'no-pude-saber' && (v.r.value || v.manifiesto);
    // los renglones se miran sólo en los archivos que la regla de hoy marca y ningún tema marcó todavía
    const faltan = new Set(files.map((f) => f.file).filter((rel) => !marcados.has(rel) && pide(reglaDeHoy(rel))));
    for (const rel of marcadosPorRenglon(faltan, lines, cat)) marcados.add(rel);
    for (const { file: rel } of files) {
      const v = reglaDeHoy(rel);
      if (v.r.rule === 'no-pude-saber') { out.noMedidos.push({ repo: nombre, commit: sha, archivo: rel, motivo: v.r.reason }); continue; }
      if (!pide(v) || marcados.has(rel)) continue;
      for (const caso of casosDe(rel, v.manifiesto)) out.casos.push({ caso, repo: nombre, commit: sha, archivo: rel, regla: v.r.rule || 'dependencias' });
    }
  }
  return out;
}

/** La medición de varios clones: `{ dias, repos, cuenta, casos, noMedidos }`. */
function medir({ repos, days = DIAS, git } = {}) {
  // el mismo clon dos veces (también por otro camino) se mide una sola vez
  const real = (d) => { try { return fs.realpathSync.native(d); } catch (_) { return path.resolve(d); } };
  const unicos = repos.filter((d, i) => repos.findIndex((x) => real(x) === real(d)) === i);
  const porRepo = unicos.map((d) => medirRepo(d, { days, git }));
  const casos = porRepo.flatMap((x) => x.casos);
  const cuenta = Object.fromEntries(CASOS.map((c) => [c, casos.filter((x) => x.caso === c).length]));
  const noMedidos = porRepo.flatMap((x) => (x.medido ? x.noMedidos : [{ repo: x.repo, motivo: x.motivo }, ...x.noMedidos]));
  return {
    dias: days,
    repos: porRepo.map((x) => ({ repo: x.repo, ruta: x.ruta, medido: x.medido, commits: x.commits, ...(x.motivo ? { motivo: x.motivo } : {}) })),
    cuenta,
    casos,
    noMedidos,
  };
}

const USO = 'uso: node scripts/tools/risk-vs-topics.js --repo <clon>... [--days <n>] [--json]';

function main(argv, { out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`) } = {}) {
  const o = { repos: [], days: DIAS, json: false, mal: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repos.push(argv[++i]);
    else if (a === '--days') o.days = argv[++i];
    else if (a === '--json') o.json = true;
    else o.mal = a;
  }
  const dias = Number(o.days);
  if (o.mal || !o.repos.length || o.repos.some((r) => !r) || !Number.isInteger(dias) || dias < 1) { err(USO); return 2; }
  const r = medir({ repos: o.repos, days: dias });
  if (o.json) out(JSON.stringify(r, null, 2));
  else {
    const medidos = r.repos.filter((x) => x.medido);
    out(`lo que la regla de hoy marca y los temas no (sin los detectores de la 9.26), últimos ${dias} días:`);
    out(`  ${medidos.length} repo(s) medido(s), ${medidos.reduce((n, x) => n + x.commits, 0)} commit(s) sin merges`);
    for (const c of CASOS) {
      out(`  ${c}: ${r.cuenta[c]} — ${QUE_ES[c]}`);
      for (const x of r.casos.filter((y) => y.caso === c)) out(`      ${x.repo} ${x.commit.slice(0, 7)} ${x.archivo} (${x.regla})`);
    }
  }
  for (const n of r.noMedidos) err(`no medido: ${n.repo}${n.commit ? ` ${n.commit.slice(0, 7)}` : ''}${n.archivo ? ` ${n.archivo}` : ''}: ${n.motivo}`);
  return r.noMedidos.length ? 2 : 0;
}

module.exports = { medir, medirRepo, casosDe, DE_LA_926, CASOS, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
