#!/usr/bin/env node
'use strict';
/**
 * lib/gate-read.js — las lecturas de JSON de test-gate.sh, varias en un solo proceso.
 *
 * POR QUÉ: un `node -e` por campo es un arranque de node por campo, y el portón corre decenas de veces en las pruebas y
 * en cada historia. Acá cada grupo de lecturas que el portón hace sobre el mismo JSON sale de un solo proceso, con el
 * mismo código que la lectura suelta: mismo valor, el mismo ante un JSON que no se deja leer y el mismo aviso por
 * stderr. tests/gate-read.test.js corre cada lectura suelta (fixtures/gate-read-before.json) y la de acá sobre los mismos
 * casos y exige lo mismo.
 *
 * Salida: un valor por campo, en el orden pedido, cada uno terminado en un byte NUL; test-gate.sh los lee con
 * `_tg_leer VAR… < <(node lib/gate-read.js …)`. A cada valor se le sacan los saltos de línea del final, como hace
 * `$(…)` con la salida de un proceso: así el valor es el mismo que daba la lectura de antes.
 *
 * Uso (sale 0 siempre; un dato que no se deja leer da el valor de antes, no un error):
 *   gate-read.js runner <json> [--problems] <campo>…    campos de `runner` (name, source, tool, command…), con puntos
 *   gate-read.js wait-suites <json>                       las suites que esperan a main, como JSON ("[]" si no)
 *   gate-read.js base <json> <sin-tocado>                 ref y source de la base de la corrida
 *   gate-read.js marker <repo-de-la-historia>             (stdin: `marker.js get`) size, storyId y la nota de la última
 *   gate-read.js decision <json> <campo>…                 campos de la decisión sobre lo guardado; `nombres:<campo>`
 *                                                         da los `nombre` de una lista
 *   gate-read.js photo <archivo>                          de la foto del arranque: por qué no sirve, y si cambió
 *   gate-read.js scoped <archivo>                         del resumen de suites: si acotó ("1" o "") y el texto del tope
 */
const fs = require('fs');
const { Writable } = require('stream');

// como `$(…)`: sin bytes nulos (bash los descarta; acá además partirían los campos) y sin saltos de línea al final
const sinFinales = (s) => String(s).replace(/\0/g, '').replace(/\n+$/, '');
// la lectura suelta escribía el valor con `process.stdout.write`, que tira con algo que no es texto (un número, un
// objeto) y su `catch` lo tomaba como ilegible; acá se tira igual, con el mismo error
const VALIDA = new Writable({ write(c, e, cb) { cb(); } });
const comoEscrito = (v) => { VALIDA.write(v); return v; };
const salida = [];
const dar = (v) => salida.push(`${sinFinales(v)}\0`);

/** Un campo de `runner` del JSON de lib/test-runners.js, con puntos (`results.path`). */
function campoRunner(json, campo) {
  try { const j = JSON.parse(json); const r = j.runner || {}; const v = campo.split('.').reduce((o, k) => (o == null ? o : o[k]), r); return v == null ? '' : String(v); } catch (e) { return ''; }
}
function problemasRunner(json) {
  try { for (const p of JSON.parse(json).problems || []) console.error(`[test-gate] ⚠️  ${p}`); } catch (e) { /* como antes: nada */ }
}

function esperaSuites(json) {
  try { return JSON.stringify(JSON.parse(json).suites || []); } catch (e) { return '[]'; }
}

function baseRef(json, sinTocado) {
  try { const j = JSON.parse(json); return comoEscrito(j.ref || ''); } catch (e) { process.stderr.write(`[test-gate] ⚠️  la base de la corrida es ilegible (${e.message}): ${sinTocado}\n`); return ''; }
}
function baseSource(json) {
  try { const j = JSON.parse(json); return comoEscrito(j.source || ''); } catch (e) { return ''; }
}

function markerSize(t) {
  try { return String(JSON.parse(t).size || ''); } catch (e) { process.stderr.write('[test-gate] no pude leer el tamaño de la corrida del marcador: corren las suites de siempre\n'); return ''; }
}
function markerStory(t) {
  try { return String(JSON.parse(t).storyId || ''); } catch (e) { return ''; }
}
function markerNota(t, repo) {
  try {
    if (!t.trim() || t.trim() === 'null') return '';
    const m = JSON.parse(t);
    let r = repo; try { r = fs.realpathSync(r); } catch (_) { /* la ruta tal cual */ }
    const n = (Array.isArray(m.testsSavedNote) ? m.testsSavedNote : []).find((x) => x && x.repo === r && (x.storyId || null) === (m.storyId || null));
    if (!n) return '';
    const d = new Date(n.at); const hh = Number.isNaN(d.getTime()) ? '??:??' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return n.guardo === 'no' ? `la última corrida, de las ${hh}, no guardó: ${n.motivo || 'sin motivo'}` : '-';
  } catch (e) { return '?'; }
}

function campoDecision(json, campo) {
  try { const v = JSON.parse(json)[campo]; return Array.isArray(v) ? v.join(',') : String(v ?? ''); } catch (e) { return ''; }
}
function nombresDecision(json, campo) {
  try { const v = JSON.parse(json)[campo]; return Array.isArray(v) ? v.map((x) => x && x.nombre).filter(Boolean).join(', ') : ''; } catch (e) { return ''; }
}

function fotoNo(archivo) {
  try { const f = JSON.parse(fs.readFileSync(archivo, 'utf8')); return f.no ? `la corrida no midió todo lo suyo (${f.no})` : ''; } catch (e) { return `no pude leer la foto del arranque (${e.message})`; }
}
function fotoCambio(archivo) {
  try { return JSON.parse(fs.readFileSync(archivo, 'utf8')).cambio_durante ? '1' : ''; } catch (e) { return ''; }
}

function acoto(archivo) {
  try { return JSON.parse(fs.readFileSync(archivo, 'utf8')).scoped ? '1' : ''; } catch (e) { return ''; }
}
function tope(archivo) {
  try { const c = JSON.parse(fs.readFileSync(archivo, 'utf8')).scoped.capped; if (c) return `, hasta el tope de ${c.max} (las ${c.deferred} menos cercanas quedan para quien corre la completa)`; return ''; } catch (e) { return ''; }
}

function main(argv) {
  const [cmd, ...a] = argv;
  switch (cmd) {
    case 'runner': {
      const [json, ...resto] = a;
      const campos = resto.filter((x) => x !== '--problems');
      if (resto.includes('--problems')) problemasRunner(json);
      for (const c of campos) dar(campoRunner(json, c));
      break;
    }
    case 'wait-suites': dar(esperaSuites(a[0])); break;
    case 'base': dar(baseRef(a[0], a[1])); dar(baseSource(a[0])); break;
    case 'marker': {
      const t = fs.readFileSync(0, 'utf8');
      dar(markerSize(t)); dar(markerStory(t)); dar(markerNota(t, a[0]));
      break;
    }
    case 'decision': {
      const [json, ...campos] = a;
      for (const c of campos) dar(c.startsWith('nombres:') ? nombresDecision(json, c.slice('nombres:'.length)) : campoDecision(json, c));
      break;
    }
    case 'photo': dar(fotoNo(a[0])); dar(fotoCambio(a[0])); break;
    case 'scoped': dar(acoto(a[0])); dar(tope(a[0])); break;
    default:
      process.stderr.write(`gate-read.js: no sé leer «${cmd}»\n`);
      process.exitCode = 2;
      return;
  }
  process.stdout.write(salida.join(''));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { main, campoRunner, esperaSuites, baseRef, baseSource, markerSize, markerStory, markerNota, campoDecision, nombresDecision, fotoNo, fotoCambio, acoto, tope };
