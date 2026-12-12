#!/usr/bin/env node
'use strict';
/**
 * pending-outside-notice.js — SessionStart: avisa si alguien escribió un pendiente fuera de la puerta (T-596).
 *
 * Desde la mudanza, las deudas y las propuestas de guías se anotan sólo por la puerta de los pendientes
 * (scripts/tools/pending.js, el tablero por defecto). `tasks/todo.md` y `guides/guide-update-proposals.md` quedaron
 * congelados. Sin este aviso, una deuda escrita a mano en el archivo viejo no la ve nadie: el tablero no la lee, y los
 * controles del pipeline tampoco la cuentan como deuda nueva.
 *
 * Mira el repo de la carpeta de la sesión: los commits de HEAD desde el día de la mudanza (`DESDE`) y de los últimos
 * `DIAS` días que abrieron un pendiente en uno de esos dos archivos (scripts/lib/pending/outside-door.js: compara por
 * clave con el commit anterior; reescribir, cerrar o mover un pendiente no cuenta). Una línea por pendiente, hasta
 * `MAX_LINEAS` y «(+N más)». Cada uno se dice una vez: lo ya avisado queda en `pending-outside-notice.json` de la
 * carpeta de estado. Medido contra el mes anterior a la mudanza (233 pendientes abiertos en los archivos, todos de
 * verdad, ningún falso): va encendido, no en sombra.
 *
 * Fail-open total: un error sale 0 y mudo. Un aviso nunca frena el arranque.
 * Apagado: TYCON_PENDING_OUTSIDE_NOTICE=0 · Para las pruebas: TYCON_PENDING_OUTSIDE_NOW (el reloj).
 */
// el arranque no espera este aviso: dice lo que dejó la mirada anterior y lanza la de ahora de fondo (scripts/lib/deferred-notice.js)
if (require.main === module) try { if (require('../lib/deferred-notice.js').deferred({ name: 'pending-outside-notice', script: __filename, perFolder: true })) return; } catch { /* sin la pieza, en línea */ }
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
// desde esta fecha los dos archivos están congelados: lo anterior a ella no se avisa
const DESDE = '2026-12-07';
const DIAS = 7;
const MAX_LINEAS = 5;
const MEMORIA = 'pending-outside-notice.json';
const readVar = (() => {
  try {
    const { readEnv } = require(path.join(ROOT, 'scripts', 'lib', 'legacy-names.js'));
    return (n) => readEnv(n, { where: 'scripts/hooks/pending-outside-notice.js' });
  } catch { return (n) => process.env[n]; }
})();

const NOMBRE = { deuda: 'una deuda', 'propuesta-guia': 'una propuesta de guía' };

/** Desde cuándo mirar: el más tardío entre el día de la mudanza y hace `DIAS` días. */
function desde(now) {
  const hace = new Date(now - DIAS * 864e5).toISOString().slice(0, 10);
  return hace > DESDE ? hace : DESDE;
}

// la raíz del repo, o null si no es uno. Si vence el plazo (en Windows, al arrancar, decenas de ganchos a la vez con el
// antivirus revisando cada git.exe), un segundo intento más largo; si tampoco contesta, `{ sinRespuesta }`: «no pude
// saber» no es «no es un repo», y se dice. `PLAZOS_GIT` se cambia en las pruebas
const PLAZOS_GIT = { corto: 5000, largo: 7000 };
function raizDe(cwd) {
  const correr = (ms) => spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true, timeout: ms });
  let r = correr(PLAZOS_GIT.corto);
  if (r.error && r.error.code === 'ETIMEDOUT') r = correr(PLAZOS_GIT.largo);
  if (r.error && r.error.code === 'ETIMEDOUT') return { sinRespuesta: true };
  return r.status === 0 ? r.stdout.trim() : null;
}

function leerMemoria(sdir) {
  try { const j = JSON.parse(fs.readFileSync(path.join(sdir, MEMORIA), 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; }
}

/**
 * Las líneas del aviso para el repo de `cwd`: `[]` si no hay nada nuevo. `stateDir` guarda lo ya avisado (sin ella, se
 * dice todo y no se recuerda nada).
 */
function lines({ cwd = process.cwd(), now = Date.now(), stateDir = null } = {}) {
  const repo = raizDe(cwd);
  if (repo && repo.sinRespuesta) return [`ℹ️ pendientes fuera de la puerta: no pude saber si ${cwd} es un repo (git no contestó en ${PLAZOS_GIT.corto / 1000} s ni en un segundo intento de ${PLAZOS_GIT.largo / 1000} s: suele ser la máquina cargada al arrancar o el antivirus revisando git); no los miré.`];
  if (!repo) return [];
  const OD = require(path.join(ROOT, 'scripts', 'lib', 'pending', 'outside-door.js'));
  const r = OD.detect(repo, { since: desde(now) });
  if (!r.ok || !r.hits.length) return [];
  const memoria = stateDir ? leerMemoria(stateDir) : {};
  const vistos = new Set(Array.isArray(memoria[repo]) ? memoria[repo] : []);
  const nuevos = r.hits.filter((h) => !vistos.has(`${h.sha}:${h.key}`));
  if (!nuevos.length) return [];
  if (stateDir) {
    memoria[repo] = [...vistos, ...nuevos.map((h) => `${h.sha}:${h.key}`)].slice(-500);
    try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(path.join(stateDir, MEMORIA), `${JSON.stringify(memoria)}\n`); } catch { /* sin memoria, se repite: mejor que callar */ }
  }
  const cmd = `node "${path.join(ROOT, 'scripts', 'tools', 'pending.js')}" create --kind <deuda|propuesta-guia> --key <clave> --title …`;
  const out = nuevos.map((h) => `⚠️ pendiente fuera de la puerta en ${path.basename(repo)}: ${NOMBRE[h.kind] || h.kind} «${h.key.slice(0, 80)}» se escribió en ${h.file} (commit ${h.sha.slice(0, 8)}, ${h.date.slice(0, 10)}). Ese archivo quedó congelado: el tablero no lo lee.`);
  const lista = out.length <= MAX_LINEAS ? out : [...out.slice(0, MAX_LINEAS), `(+${out.length - MAX_LINEAS} más)`];
  return [...lista, `   Anotalo por la puerta (${cmd}) y sacalo del archivo.`];
}

function main() {
  if (readVar('TYCON_PENDING_OUTSIDE_NOTICE') === '0') return;
  const fijo = Date.parse(readVar('TYCON_PENDING_OUTSIDE_NOW') || '');
  let sdir = null;
  try { sdir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(os.homedir()); } catch { sdir = null; }
  const out = lines({ now: Number.isNaN(fijo) ? Date.now() : fijo, stateDir: sdir });
  if (out.length) process.stdout.write(`${out.join('\n')}\n`);
}

module.exports = { lines, desde, DESDE, DIAS, MAX_LINEAS, MEMORIA, PLAZOS_GIT };

if (require.main === module) {
  try { main(); } catch (_) { /* un aviso nunca frena el arranque */ }
  process.exit(0);
}
