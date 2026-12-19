#!/usr/bin/env node
'use strict';
/**
 * work-config-log.js — el registro de cambios de las reglas y los modos: quién cambió qué
 * en `work_rules` o `work_modes` de `team-repos.json`, y cuándo.
 *
 * De dónde sale. De la historia de git de la rama principal del repo del perfil: los commits de primer padre que tocan
 * `team-repos.json`. El repo del perfil sólo admite su lista cerrada de archivos (`planTeam`), así que el registro no
 * vive en un archivo: se lee de git. Cada entrada sale de comparar la sección antes y después del commit, como la usa
 * el arnés (sin la sección valen las de fábrica, y una de fábrica que no está escrita queda aplicada o sugerida según la
 * lista vista): escribir las de fábrica en el primer guardado no es un cambio. Nunca sale del mensaje del commit.
 *
 * Quién. El sitio arma el título del pedido con «— pedido por <quien>» (`<quien>` es el correo de la sesión, una sola
 * palabra; lo que no lo es se toma por una cita del título y el commit queda «a mano»), y ese título queda en la rama principal con
 * cualquier forma de merge: en el asunto («Merged PR N: …», el squash «… (#N)», el rebase, el completado del sitio
 * «… (aplicado por el sitio)»), en el cuerpo (un merge que pone ahí el título del pedido) o en el commit que trae el merge.
 * Un commit sin la marca es «a mano» y quién es su autor de git; un merge sin la marca cuyos commits no se pudieron leer
 * sale con `via: 'no medido'`, `quien: null` y el motivo en `quienNoMedido`. Un `team-repos.json` que no es JSON, o que
 * no es un objeto, deja una entrada «no se pudo leer este cambio»; el commit siguiente se compara con lo último que se
 * pudo leer.
 *
 *   readLog({ repoDir, section, since, ref }) → [{ cuando, quien, via, commit, seccion, cambios: [{ id, accion, campos }] }]
 *     la más nueva primero. `accion`: agregada, editada, borrada, vuelta o aplicada; `campos: [{ clave, antes, despues }]`.
 *     `section`: `work_rules` o `work_modes` (sin ella, las dos). Un repo sin commits da la lista vacía. Tira si la
 *     carpeta no es un repo de git, si la copia no tiene la historia entera (un clon superficial) o si `ref` no resuelve.
 *
 * Línea de comandos:
 *   node scripts/lib/work-config-log.js --repo <copia del perfil> [--section work_rules|work_modes] [--since <fecha>] [--json]
 * Sale 0 si leyó la historia, 3 si no pudo (con el motivo) y 2 con argumentos inválidos.
 */
const path = require('path');
const { spawnSync } = require('child_process');

const ARCHIVO = 'team-repos.json';
const SECTIONS = Object.freeze(['work_rules', 'work_modes']);
const ILEGIBLE = 'no se pudo leer este cambio';
const SALIDA_MAX = 256 * 1024 * 1024;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isComment = (k) => k.startsWith('__');
const clone = (o) => JSON.parse(JSON.stringify(o));
/** El texto de un valor con las claves ordenadas: reordenar las claves de un objeto no es cambiarlo. */
const canonico = (v) => JSON.stringify(v, (k, x) => (isObject(x) ? Object.fromEntries(Object.keys(x).sort().map((c) => [c, x[c]])) : x));

// git sin las variables de un gancho que lo lance (leería otro repo) y en inglés en cualquier máquina
function gitPorDefecto(dir, args) {
  const { sinGitDelPadre, idiomaFijo } = require('./clean-git-env.js');
  const r = spawnSync('git', ['-C', dir, '-c', 'core.quotepath=false', ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: SALIDA_MAX, env: idiomaFijo(sinGitDelPadre()) });
  if (r.error) throw r.error;
  return { status: r.status, out: r.stdout || '', err: r.stderr || '' };
}

// ── la sección como la usa el arnés ────────────────────────────────────────────────────────────────────────────────

/** Las reglas que valen con este documento (sin validar: lo que cambió es lo escrito), por id. */
function reglasDe(doc) {
  const WR = require('./work-rules.js');
  const section = isObject(doc) ? doc.work_rules : undefined;
  const out = new Map();
  if (!isObject(section) || !Object.keys(section).some((k) => !isComment(k))) {
    for (const r of WR.FACTORY_RULES) out.set(r.id, clone(r));
    return out;
  }
  const vista = new Set(Array.isArray(doc.work_rules_factory_baseline) ? doc.work_rules_factory_baseline : []);
  for (const r of WR.FACTORY_RULES) {
    if (r.id in section) out.set(r.id, clone(section[r.id]));
    else out.set(r.id, { ...clone(r), state: vista.has(r.id) ? 'applied' : 'suggested' });
  }
  for (const [k, v] of Object.entries(section)) if (!isComment(k) && !out.has(k)) out.set(k, clone(v));
  return out;
}

/** Los modos que valen con este documento: los de fábrica, reemplazados o sumados por la sección. */
function modosDe(doc) {
  const WM = require('./work-modes.js');
  const out = new Map(WM.FACTORY_MODES.map((m) => [m.id, clone(m)]));
  const section = isObject(doc) ? doc.work_modes : undefined;
  if (isObject(section)) for (const [k, v] of Object.entries(section)) if (!isComment(k)) out.set(k, clone(v));
  return out;
}

/** Los campos que cambian, por hoja (`steps.reviewers.on`); las listas se comparan enteras. */
function campos(a, b, prefijo = '') {
  const out = [];
  const claves = [...new Set([...(isObject(a) ? Object.keys(a) : []), ...(isObject(b) ? Object.keys(b) : [])])];
  for (const k of claves) {
    const va = isObject(a) ? a[k] : undefined;
    const vb = isObject(b) ? b[k] : undefined;
    if (isObject(va) && isObject(vb)) { out.push(...campos(va, vb, `${prefijo}${k}.`)); continue; }
    if (canonico(va) !== canonico(vb)) out.push({ clave: `${prefijo}${k}`, antes: va === undefined ? null : va, despues: vb === undefined ? null : vb });
  }
  return out;
}

/** Qué le pasó a una regla o un modo, por su estado; lo demás es una edición. */
function accionDe(seccion, a, b) {
  if (seccion === 'work_rules') {
    const [sa, sb] = [a && a.state, b && b.state];
    if (sa !== sb) {
      if (sb === 'removed') return 'borrada';
      if (sa === 'removed' && sb === 'applied') return 'vuelta';
      if (sa === 'suggested' && sb === 'applied') return 'aplicada';
    }
    return 'editada';
  }
  const [xa, xb] = [Boolean(a && a.archived), Boolean(b && b.archived)];
  if (!xa && xb) return 'borrada';
  if (xa && !xb) return 'vuelta';
  return 'editada';
}

function cambiosDe(seccion, antes, despues) {
  const leer = seccion === 'work_rules' ? reglasDe : modosDe;
  const a = leer(antes);
  const b = leer(despues);
  const out = [];
  for (const id of [...new Set([...a.keys(), ...b.keys()])]) {
    const va = a.get(id);
    const vb = b.get(id);
    if (va === undefined) { out.push({ id, accion: 'agregada', campos: [] }); continue; }
    if (vb === undefined) { out.push({ id, accion: 'borrada', campos: [] }); continue; }
    if (canonico(va) === canonico(vb)) continue;
    out.push({ id, accion: accionDe(seccion, va, vb), campos: campos(va, vb) });
  }
  return out;
}

// ── quién ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Quién lo pidió, si el texto trae la marca del sitio «— pedido por <quien>» (con o sin los sufijos de la plataforma). */
function marcaEn(texto) {
  for (const linea of String(texto || '').split('\n')) {
    // una reversión (la de git o la que arma la plataforma del pedido: `Revert "<título>"` en cualquier lugar del
    // renglón) cita el título del pedido que revierte: es de quien la hizo, no del que pidió el original
    if (/Revert "/.test(linea)) continue;
    // el nombre de una regla es texto libre y puede traer la frase: vale la última marca del renglón
    const m = /.*—\s*pedido por\s+(.+)$/.exec(linea.trim());
    if (!m) continue;
    let quien = m[1].trim();
    let antes;
    do { antes = quien; quien = quien.replace(/\s*\((?:aplicado por el sitio|#\d+)\)\s*$/, '').trim(); } while (quien !== antes);
    // el sitio pone el correo de quien lo pidió, una sola palabra, al final del título: lo que trae espacios, comillas o
    // paréntesis, o no termina en una letra, un número o una marca como termina un dominio (escrito en su alfabeto, puede
    // terminar en un signo vocálico), es una cita de ese título (un correo puede llevar un apóstrofo adentro)
    if (quien && !/[\s"“”«»()`]/.test(quien) && !/^['‘’]/.test(quien) && /[\p{L}\p{N}\p{M}]$/u.test(quien)) return quien;
  }
  return null;
}

// ── la historia ────────────────────────────────────────────────────────────────────────────────────────────────────

function readLog({ repoDir, section, since, ref = 'HEAD', git = gitPorDefecto } = {}) {
  if (section !== undefined && !SECTIONS.includes(section)) throw new Error(`la sección tiene que ser ${SECTIONS.join(' o ')} (es ${JSON.stringify(section)})`);
  const desde = since === undefined ? null : new Date(since);
  if (desde && !Number.isFinite(desde.getTime())) throw new Error(`la fecha ${JSON.stringify(since)} no se entiende`);
  // sin la carpeta se leería el repo donde corre el proceso, como si fuera el perfil
  if (typeof repoDir !== 'string' || !repoDir.trim()) throw new Error('falta la carpeta del perfil (repoDir)');
  const dir = path.resolve(repoDir);
  const esRepo = git(dir, ['rev-parse', '--is-shallow-repository']);
  if (esRepo.status !== 0) throw new Error(`${dir} no es una copia de git (${esRepo.err.split('\n')[0] || `git salió con ${esRepo.status}`})`);
  if (esRepo.out.trim() === 'true') throw new Error(`${dir} es un clon superficial: sin la historia entera no se sabe qué cambió en cada commit`);
  if (git(dir, ['rev-parse', '-q', '--verify', `${ref}^{commit}`]).status !== 0) {
    // sin ningún commit no hay historia; una referencia que no resuelve en un repo con historia no es «sin cambios»
    const alguno = git(dir, ['rev-list', '-n', '1', '--all']);
    if (alguno.status === 0 && !alguno.out.trim()) return [];
    throw new Error(`no se pudo leer la referencia «${ref}» en ${dir}`);
  }
  const log = git(dir, ['log', '--first-parent', '--reverse', '--format=%H%x1f%P%x1f%cI%x1f%an%x1f%s%x1f%b%x1e', ref, '--', ARCHIVO]);
  if (log.status !== 0) throw new Error(`git log no pudo leer la historia de ${ARCHIVO} (${log.err.split('\n')[0]})`);
  const secciones = section ? [section] : SECTIONS;
  const entradas = [];
  let ultimo = null; // lo último que se pudo leer: el antes del commit siguiente
  for (const crudo of log.out.split('\x1e')) {
    const t = crudo.replace(/^\n/, '');
    if (!t.trim()) continue;
    const [commit, padres, fecha, autor, asunto, cuerpo] = t.split('\x1f');
    const cuando = new Date(fecha).toISOString();
    let quien = marcaEn(asunto) || marcaEn(cuerpo);
    const [primero] = padres.split(' ').filter(Boolean);
    let quienNoMedido = null;
    // un merge sin la marca: la trae el commit del pedido que entra con él
    if (!quien && padres.split(' ').filter(Boolean).length > 1) {
      const traidos = git(dir, ['log', '--format=%s%n%b%x1e', `${primero}..${commit}`]);
      if (traidos.status === 0) for (const m of traidos.out.split('\x1e')) { quien = marcaEn(m); if (quien) break; }
      else quienNoMedido = `no se pudieron leer los commits que trae el merge (${(traidos.err.split('\n')[0] || `git salió con ${traidos.status}`).trim()})`;
    }
    const base = quienNoMedido ? { cuando, quien: null, via: 'no medido', quienNoMedido, commit }
      : { cuando, quien: quien || autor, via: quien ? 'sitio' : 'a mano', commit };
    // si el archivo está en el commit se pregunta por la salida de `ls-tree`, no por el texto de un error: el texto cambia
    // con el idioma de git
    const esta = git(dir, ['ls-tree', '--name-only', commit, '--', ARCHIVO]);
    let doc = null;
    if (esta.status !== 0) doc = undefined;
    else if (esta.out.trim()) {
      const show = git(dir, ['show', `${commit}:${ARCHIVO}`]);
      // un JSON válido que no es un objeto (null, una lista) es un archivo roto, no un archivo ausente
      if (show.status === 0) { try { doc = JSON.parse(show.out.replace(/^﻿/, '')); } catch (_) { doc = undefined; } }
      if (!isObject(doc)) doc = undefined;
    }
    if (doc === undefined) {
      entradas.push({ ...base, seccion: section || null, cambios: [], error: ILEGIBLE });
      continue;
    }
    for (const s of secciones) {
      const cambios = cambiosDe(s, ultimo, doc);
      if (cambios.length) entradas.push({ ...base, seccion: s, cambios });
    }
    ultimo = doc;
  }
  return entradas.filter((e) => !desde || e.cuando >= desde.toISOString()).reverse();
}

// ── la línea de comandos ───────────────────────────────────────────────────────────────────────────────────────────

const USO = 'uso: node scripts/lib/work-config-log.js --repo <copia del perfil> [--section work_rules|work_modes] [--since <fecha>] [--json]';

function texto(entradas, section) {
  if (!entradas.length) return `sin cambios en ${section || SECTIONS.join(' ni ')}`;
  return entradas.map((e) => {
    const quien = e.quienNoMedido ? `quién: no medido (${e.quienNoMedido})` : `${e.quien} (${e.via === 'sitio' ? 'desde el sitio' : 'a mano'})`;
    if (e.error) return `${e.cuando} · ${quien} · ${e.error} (commit ${e.commit.slice(0, 12)})`;
    const que = e.cambios.map((c) => `${c.id}: ${c.accion}${c.campos.length ? ` (${c.campos.map((x) => x.clave).join(', ')})` : ''}`).join('; ');
    return `${e.cuando} · ${quien} · ${e.seccion}: ${que}`;
  }).join('\n');
}

function main(argv, { out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`) } = {}) {
  const o = { json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (['--repo', '--section', '--since'].includes(a) && argv[i + 1] !== undefined) o[a.slice(2)] = argv[++i];
    else { err(USO); return 2; }
  }
  if (!o.repo || (o.section !== undefined && !SECTIONS.includes(o.section)) || (o.since !== undefined && !Number.isFinite(Date.parse(o.since)))) { err(USO); return 2; }
  let entradas;
  try { entradas = readLog({ repoDir: o.repo, section: o.section, since: o.since }); } catch (e) {
    err(`no medido: ${String((e && e.message) || e).split('\n')[0]}`);
    return 3;
  }
  out(o.json ? JSON.stringify(entradas, null, 2) : texto(entradas, o.section));
  return 0;
}

module.exports = { SECTIONS, readLog, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
