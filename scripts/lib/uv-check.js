#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * uv-check.js — si esta máquina puede correr BMAD 7: `uv`, un Python 3.11 o más que `uv` encuentre, y su caché llena.
 *
 * POR QUÉ EXISTE. Los guiones de BMAD 7 corren con `uv run`. Sin `uv` no arrancan; sin un Python 3.11 o más tampoco; y
 * la primera vez `uv` baja `pyyaml`, así que sin red y con la caché vacía fallan («pyyaml was not found in the cache»,
 * medido en el laboratorio 2 de F18). El arnés comprueba las tres cosas antes de activar la 7 en una máquina; si falta
 * alguna deja la 6 y lo avisa una vez por día, con el comando del gestor de esa máquina. Nunca una descarga pasada a un
 * shell: el freno de mano la niega, y es lo que este aviso no puede pedir.
 *
 * QUÉ HAY:
 *   · check({ run, env, platform, has }) → { ok, falta: null | 'uv' | 'python', version, comando }
 *   · warm({ dirs, run, env, timeoutMs, budgetMs }) → { ok, corridos, sinRed, cortado, fallidos: [{ guion, motivo }] }:
 *     corre una vez con `--help` cada guion de esas carpetas que trae la cabecera de `uv` (`# /// script`). Así la caché
 *     queda llena mientras hay red. Un guion que falla por la red (o se pasa de su tope) cuenta como `sinRed`, no como
 *     roto; pasado el tope de todos juntos, corta (`cortado`).
 *   · notice(resultado, { stateDir, today }) → el aviso, o null si la máquina está lista o ya se avisó hoy.
 * `run` y `has` se pasan en las pruebas; sin ellos se corre el `uv` del PATH.
 *
 * A mano: node scripts/lib/uv-check.js [--json]  (sólo mira; sale 0 lista, 1 no lista)
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const PYTHON_MIN = '>=3.11';
const PYTHON_A_INSTALAR = '3.12';
const CABECERA_UV = /^# \/\/\/ script\s*$/m;
// lo que dice `uv` cuando no pudo bajar algo: no es un guion roto, es la red
const SIN_RED = /not found in the cache|failed to fetch|dns error|could not connect|network is unreachable|connection refused|timed out|ETIMEDOUT/i;
// el tope de cada guion y el de todos juntos: esto corre dentro de una actualización y no puede trabar el arranque
const SCRIPT_TIMEOUT_MS = 30000;
const TOTAL_BUDGET_MS = 120000;

function runReal(env) {
  return (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, env, timeout: opts.timeout || 30000, cwd: opts.cwd });
}
function hasReal(env) {
  return (cmd) => {
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8', windowsHide: true, env });
    return r.status === 0;
  };
}

/** El texto que se le dice a la persona en Windows sin winget (lo trae el «Instalador de aplicaciones», que puede faltar). */
const SIN_WINGET = 'winget install --id=astral-sh.uv -e , después de sumar winget, que esta máquina no tiene (viene con el «Instalador de aplicaciones» de la Microsoft Store); o con scoop: scoop install uv ; o con el instalador oficial (https://docs.astral.sh/uv/getting-started/installation/)';

/** El comando que instala `uv` con el gestor de esta máquina. */
function comandoUv(platform, has) {
  if (platform === 'win32') {
    if (has('winget')) return 'winget install --id=astral-sh.uv -e';
    if (has('scoop')) return 'scoop install uv';
    return SIN_WINGET;
  }
  if (has('brew')) return 'brew install uv';
  if (platform === 'darwin') return 'falta Homebrew (https://brew.sh); con Homebrew: brew install uv';
  if (has('dnf')) return 'sudo dnf install -y uv';
  if (has('pacman')) return 'sudo pacman -S uv';
  if (has('pipx')) return 'pipx install uv';
  // la página, no su comando: el instalador oficial se baja y se pasa a un shell, y el freno de mano lo niega
  return 'instalalo con el instalador oficial (https://docs.astral.sh/uv/getting-started/installation/)';
}

function check({ run, env = process.env, platform = process.platform, has } = {}) {
  const correr = run || runReal(env);
  const hay = has || hasReal(env);
  const v = correr('uv', ['--version']);
  if (!v || v.error || v.status !== 0) return { ok: false, falta: 'uv', version: null, comando: comandoUv(platform, hay) };
  const m = /uv\s+(\d+\.\d+\.\d+)/.exec(String(v.stdout || ''));
  const version = m ? m[1] : null;
  const py = correr('uv', ['python', 'find', PYTHON_MIN]);
  // en Windows con winget, Python por winget, como `uv` y lo demás de la guía de alta: `uv` lo encuentra. Sin winget, y
  // en Mac y Linux, `uv python install`: no pide administrador y no depende de la versión de la distribución
  const pythonPorWinget = platform === 'win32' && hay('winget');
  if (!py || py.error || py.status !== 0) return { ok: false, falta: 'python', version, comando: pythonPorWinget ? `winget install --id=Python.Python.${PYTHON_A_INSTALAR} -e` : `uv python install ${PYTHON_A_INSTALAR}` };
  return { ok: true, falta: null, version, comando: null };
}

/** Los guiones con la cabecera de `uv` de esas carpetas, recorridas enteras, en orden. */
function guiones(dirs) {
  const out = [];
  const recorrer = (d) => {
    let entradas;
    try { entradas = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entradas.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) recorrer(p);
      else if (e.isFile() && e.name.endsWith('.py')) {
        let texto = '';
        try { texto = fs.readFileSync(p, 'utf8').slice(0, 2000); } catch (_) { continue; }
        if (CABECERA_UV.test(texto)) out.push(p);
      }
    }
  };
  for (const d of dirs || []) recorrer(d);
  return out;
}

function warm({ dirs, run, env = process.env, timeoutMs = SCRIPT_TIMEOUT_MS, budgetMs = TOTAL_BUDGET_MS, now = Date.now } = {}) {
  const correr = run || runReal(env);
  const fallidos = [];
  let corridos = 0;
  let sinRed = false;
  let cortado = false;
  const hasta = now() + budgetMs;
  for (const g of guiones(dirs)) {
    if (now() >= hasta) { cortado = true; break; }
    corridos++;
    // cada guion, con lo que le queda al total si es menos que su tope: así el total no se pasa
    const r = correr('uv', ['run', '--quiet', g, '--help'], { timeout: Math.max(1, Math.min(timeoutMs, hasta - now())), cwd: path.dirname(g) });
    if (r && !r.error && r.status === 0) continue;
    const texto = `${(r && r.stderr) || ''}${(r && r.error && `${r.error.code || ''} ${r.error.message}`) || ''}`;
    // sin red, los que siguen tampoco van a llenar la caché: se corta acá
    if (SIN_RED.test(texto)) { sinRed = true; break; }
    const renglon = texto.trim().split('\n').filter(Boolean).pop() || `salió ${r && r.status}`;
    fallidos.push({ guion: g, motivo: renglon.slice(0, 200) });
  }
  return { ok: !sinRed && !cortado && fallidos.length === 0, corridos, sinRed, cortado, fallidos };
}

/** El aviso del día, o null. Se anota en `<stateDir>/bmad7-uv-notice` la fecha del último. */
function notice(resultado, { stateDir, today = new Date().toISOString().slice(0, 10) } = {}) {
  if (!resultado || resultado.ok) return null;
  const sello = stateDir ? path.join(stateDir, 'bmad7-uv-notice') : null;
  if (sello) {
    try { if (fs.readFileSync(sello, 'utf8').trim() === today) return null; } catch (_) { /* sin sello: se avisa */ }
    try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(sello, `${today}\n`); } catch (_) { /* se avisa igual */ }
  }
  const que = resultado.falta === 'uv' ? 'falta `uv`'
    : resultado.falta === 'python' ? `falta un Python ${PYTHON_MIN.slice(2)} o más que \`uv\` encuentre`
      : 'sin red, la caché de `uv` no se pudo llenar';
  const como = resultado.comando ? ` Instalalo: ${resultado.comando}` : ' Se reintenta en el próximo arranque con red.';
  return `⚠️ BMAD 7: esta máquina sigue con la 6 porque ${que}.${como}`;
}

module.exports = { check, warm, notice, guiones, comandoUv, PYTHON_MIN };

if (require.main === module) {
  const r = check();
  if (process.argv.includes('--json')) process.stdout.write(`${JSON.stringify(r)}\n`);
  else process.stdout.write(`${r.ok ? `✅ uv ${r.version} y un Python ${PYTHON_MIN.slice(2)} o más: lista para BMAD 7` : notice(r)}\n`);
  process.exit(r.ok ? 0 : 1);
}
