#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
// el parte corto del arranque: una línea por aviso, el texto entero en un archivo de la sesión (lib/startup-brief.js)
if (require.main === module) { try { require('../lib/startup-brief.js').begin(__filename); } catch (_) { /* sin el parte corto, el aviso sale entero */ } }
/**
 * bmad-notice.js — el arranque avisa lo que deja una máquina o un repo fuera de la BMAD que reparte el arnés.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * El arnés reparte BMAD en la versión que autorizó el equipo, con un enlace por skill, y prepara cada repo sin limpieza
 * ni migración. El freno de comandos (BMAD-C1, C2, C3) y el portón de escrituras frenan lo que lo deshace desde una
 * sesión; esto avisa lo que ya pasó, desde otra herramienta o a mano (medido en el laboratorio de BMAD 7):
 *   · `.v6-v7-migration-backup-*` en la raíz del repo de la sesión: corrió la limpieza de BMAD 6, que borra
 *     `_bmad/bmm/config.yaml`; `tycon-create-story` puede no ver las historias;
 *   · una carpeta REAL `bmad*` en `~/.claude/skills`, donde el arnés pone enlaces: el instalador de skills la cambió, la
 *     máquina quedó fuera de la versión autorizada y el arnés no la pisa;
 *   · entradas de BMAD en `~/.agents/.skill-lock.json`: el instalador las registró, y su próximo `update` las cambia.
 *
 * Una línea por cosa, en cada arranque mientras esté. Nunca frena ni borra: qué hacer lo decide la persona.
 * Apagar: TYCON_BMAD_NOTICE=0. Fail-open: un hook de arranque nunca frena ni tira.
 *
 * Casos: scripts/tests/bmad-notice.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const { raizDe, entradasDeBmad } = require('../lib/bmad-guard.js');

const APAGAR = 'Apagar: TYCON_BMAD_NOTICE=0';

/** Los nombres de una carpeta que cumplen `filtro(nombre, lstat)`, ordenados; [] si no se puede leer. */
function nombres(dir, filtro) {
  let lista;
  try { lista = fs.readdirSync(dir); } catch (_) { return []; }
  return lista.filter((n) => { try { return filtro(n, fs.lstatSync(path.join(dir, n))); } catch (_) { return false; } }).sort();
}

/** Los avisos de este arranque: una línea por cosa, [] si no hay nada. */
function revisar({ home, cwd }) {
  const out = [];
  if (cwd) {
    const raiz = raizDe(cwd);
    const respaldos = nombres(raiz, (n, st) => /^\.v6-v7-migration-backup-/.test(n) && st.isDirectory());
    if (respaldos.length) {
      out.push(`⚠️ BMAD: en ${raiz} corrió la limpieza de BMAD 6 (dejó ${respaldos.join(', ')}). Borra _bmad/bmm/config.yaml, y tycon-create-story puede no ver las historias de este repo. El arnés prepara cada repo sin limpieza: antes de crear una historia acá, revisá con la persona que las historias estén donde tycon-create-story las busca.`);
    }
  }
  // donde el arnés pone enlaces (Claude Code y Codex): una carpeta real ahí tapa el enlace
  for (const skills of [path.join(home, '.claude', 'skills'), path.join(home, '.codex', 'skills')]) {
    const reales = nombres(skills, (n, st) => /^bmad/i.test(n) && st.isDirectory() && !st.isSymbolicLink());
    if (reales.length) {
      out.push(`⚠️ BMAD: ${reales.join(', ')} en ${skills} ${reales.length === 1 ? 'es una carpeta real' : 'son carpetas reales'}, no el enlace del arnés: el instalador de skills las puso, y esta máquina quedó fuera de la versión de BMAD que autorizó el equipo. Para volver, se borran esas carpetas y el arnés repone los enlaces en el próximo arranque.`);
    }
  }
  // la copia propia del instalador de skills: el arnés no pone nada ahí, así que BMAD ahí lo instaló él
  const delInstalador = path.join(home, '.agents', 'skills');
  const copias = nombres(delInstalador, (n, st) => /^bmad/i.test(n) && (st.isDirectory() || st.isSymbolicLink()));
  if (copias.length) {
    out.push(`⚠️ BMAD: ${copias.join(', ')} en ${delInstalador}: el instalador de skills instaló BMAD por su cuenta, fuera de la versión que reparte el arnés. Se sacan con «npx skills remove» de cada una.`);
  }
  const lock = path.join(home, '.agents', '.skill-lock.json');
  const n = entradasDeBmad(lock);
  if (n === null) out.push(`⚠️ BMAD: no pude leer ${lock}, el registro del instalador de skills; no sé si tiene BMAD.`);
  else if (n > 0) out.push(`⚠️ BMAD: ${lock} tiene ${n} ${n === 1 ? 'entrada' : 'entradas'} de BMAD: el próximo «npx skills update» las cambiaría por su cuenta. El arnés reparte BMAD; esas entradas se sacan con «npx skills remove» de cada una.`);
  return out;
}

function leerEntrada() {
  try { return JSON.parse(fs.readFileSync(0, 'utf8')); } catch (_) { return {}; }
}

if (require.main === module) {
  try {
    if (process.env.TYCON_BMAD_NOTICE !== '0' && process.env.TYCON_EVAL_SANDBOX !== '1') {
      const ev = leerEntrada();
      const lineas = revisar({ home: os.homedir(), cwd: typeof ev.cwd === 'string' && ev.cwd ? ev.cwd : process.cwd() });
      if (lineas.length) process.stdout.write(`${lineas.join('\n')}\n   ${APAGAR}\n`);
    }
  } catch (e) {
    try { process.stdout.write(`⚠️ BMAD: el aviso falló (${String((e && e.message) || e).split('\n')[0]}). ${APAGAR}\n`); } catch (_) { /* sin salida */ }
  }
  process.exitCode = 0;
}

module.exports = { revisar };
