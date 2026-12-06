#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * bmad-switch.js — el interruptor del piloto de BMAD 7: si esta máquina usa la 7 o sigue con la 6.
 *
 * POR QUÉ EXISTE. La 7 se prueba primero en unas pocas máquinas y se libera a todos juntos cuando el dueño la aprueba
 * (F18, decisiones B1 y D-c). Cada máquina tiene que saber, sola y sin preguntar, si está en el piloto; y volver atrás
 * es sacarla de la lista.
 *
 * DE DÓNDE: sólo de `bmad-pilot.json`, en la raíz del arnés, que llega con la capa del equipo (el repo del perfil, que
 * se cambia con un pedido). Nada de la máquina lo cambia: ni su configuración, ni una variable, ni un archivo en la casa
 * de la persona. Si la máquina pudiera decirlo, el agente se metería solo en el piloto. Sin el archivo, el interruptor
 * está apagado y queda la 6.
 *
 *   { "version": "7.1.0", "machines": [{ "id": "<16 hex de machine-id.js>", "label": "<nombre corto>" }] }
 *   { "version": "7.1.0", "machines": "all" }      la liberación: todas las máquinas del equipo
 *
 * DECIDE la 7 sólo si las tres cosas valen: el archivo está bien formado, la versión es la que trae este arnés en su
 * manifiesto (`available`), y la huella de esta máquina está en la lista (o la lista es `"all"`). Un arnés que no conoce
 * `"all"` lo lee como un archivo roto y su capa del equipo no se apila: el arnés que lo entiende tiene que estar publicado
 * antes de que el perfil lo use. Cualquier otra cosa, la 6, con el motivo. Un
 * archivo roto nunca deja la 7 prendida. Si la máquina puede correr la 7 (uv, Python, la caché) lo mira después el paso
 * de terceros (uv-check.js): esto decide sólo quién está en el piloto.
 *
 * A mano: node scripts/lib/bmad-switch.js [--json]   (sólo mira)
 */
const fs = require('fs');
const path = require('path');

const PILOT_FILE = 'bmad-pilot.json';
// la liberación a todo el equipo: en lugar de la lista de máquinas
const ALL = 'all';
const VERSION = /^7\.\d+\.\d+$/;
const MACHINE_ID = /^[0-9a-f]{16}$/;
// el mismo criterio que approvals.delegated_machines en tycon-config.js: un nombre corto, sin forma de dato
const MACHINE_LABEL = /^[\p{L}\p{N} ._()-]{1,40}$/u;
const esObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** null si el contenido de bmad-pilot.json sirve; si no, el motivo. Lo usa también la capa del equipo (team.js). */
function validatePilot(p) {
  if (!esObjeto(p)) return 'tiene que ser un objeto { "version", "machines" }';
  const sobran = Object.keys(p).filter((k) => k !== 'version' && k !== 'machines');
  if (sobran.length) return `trae claves que no conoce: ${sobran.join(', ')}`;
  if (typeof p.version !== 'string' || !VERSION.test(p.version)) return `«version» tiene que ser una versión de la 7 (como 7.1.0), no ${JSON.stringify(p.version)}`;
  if (p.machines === ALL) return null;
  if (!Array.isArray(p.machines) || !p.machines.length) return '«machines» tiene que ser una lista no vacía de { "id", "label" }, o "all"';
  for (const m of p.machines) {
    if (!esObjeto(m) || Object.keys(m).some((k) => k !== 'id' && k !== 'label')) return `cada máquina es { "id", "label" } y nada más, no ${JSON.stringify(m)}`;
    if (typeof m.id !== 'string' || !MACHINE_ID.test(m.id)) return `«${m.id}» no es una huella de machine-id.js (16 caracteres hexadecimales en minúsculas)`;
    if (typeof m.label !== 'string' || !MACHINE_LABEL.test(m.label.trim()) || !m.label.trim()) return `el nombre de la máquina ${m.id} tiene que ser corto (hasta 40) y de letras, números, espacios, puntos, guiones o paréntesis`;
  }
  const ids = p.machines.map((m) => m.id);
  return new Set(ids).size === ids.length ? null : `la lista repite una máquina: ${JSON.stringify(ids)}`;
}

/** `{ pilot }`, `{ pilot: null }` sin archivo, o `{ error }`. */
function readPilot(harnessRoot) {
  const file = path.join(harnessRoot, PILOT_FILE);
  let texto;
  try { texto = fs.readFileSync(file, 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? { pilot: null } : { error: `${PILOT_FILE}: no se pudo leer (${e.code || e.message})` };
  }
  let p;
  try { p = JSON.parse(texto); } catch (e) { return { error: `${PILOT_FILE}: no es JSON válido (${e.message})` }; }
  const motivo = validatePilot(p);
  return motivo ? { error: `${PILOT_FILE}: ${motivo}` } : { pilot: p };
}

const seis = (motivo, extra = {}) => ({ version: '6', motivo, ...extra });

/**
 * Qué versión usa esta máquina. `available`: la versión de la 7 que trae el manifiesto de este arnés (null si no trae
 * ninguna). `machine()`: la huella (machine-id.js); se pasa en las pruebas.
 */
function decide({ harnessRoot = path.resolve(__dirname, '..', '..'), available = null, machine } = {}) {
  const r = readPilot(harnessRoot);
  if (r.error) return seis(`${r.error}: queda la 6`, { error: true });
  if (!r.pilot) return seis(`interruptor apagado (sin ${PILOT_FILE} en el arnés): queda la 6`);
  const { version, machines } = r.pilot;
  if (!available) return seis(`${PILOT_FILE} autoriza la ${version}, pero este arnés no trae ninguna versión de la 7: queda la 6`);
  if (version !== available) return seis(`${PILOT_FILE} autoriza la ${version} y este arnés trae la ${available}: queda la 6 hasta que coincidan`);
  if (machines === ALL) return { version, motivo: `BMAD ${version} liberada para todas las máquinas del equipo` };
  const h = (machine || (() => require('./machine-id.js').huella()))();
  if (!h || h.error) return seis(`no se pudo leer la huella de esta máquina (${(h && h.error) || 'sin respuesta'}): queda la 6`);
  const m = machines.find((x) => x.id === h.huella);
  if (!m) return seis(`esta máquina (${h.huella}) no está en la lista del piloto: queda la 6`);
  return { version, motivo: `en el piloto de BMAD ${version} como «${m.label.trim()}»`, machine: m.label.trim() };
}

module.exports = { decide, readPilot, validatePilot, PILOT_FILE };

if (require.main === module) {
  let available = null;
  try { available = (require('../publishing/third-party-coverage.js').loadManifest().bmad7 || {}).version || null; } catch (_) { /* sin manifiesto: ninguna */ }
  const r = decide({ available });
  process.stdout.write(process.argv.includes('--json') ? `${JSON.stringify(r)}\n` : `BMAD ${r.version}: ${r.motivo}\n`);
}
