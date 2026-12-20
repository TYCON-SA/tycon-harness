'use strict';
/**
 * work-id.js — la clave de un trabajo: el checkout principal del repo de una carpeta y la rama de esa copia.
 *
 * Un camino corto, una reserva del turno o el sello de un pase son de un trabajo, no del número de la sesión que los
 * abrió: una sesión retomada con otro número sigue en el mismo repo y la misma rama. Dos copias del mismo repo en ramas
 * distintas son dos trabajos; la misma copia escrita de tres formas en Windows (`D:\a`, `D:/a`, `/d/a`) es uno.
 *
 * `trabajoDe(carpeta)` devuelve `{ clave, repo, rama }`, o `{ problema }` cuando se sabe que no hay trabajo (no es un
 * repo, con `fuera: true`; o la copia está en un commit suelto sin la rama de la corrida anotada), o
 * `{ problema, noMedido: true }` cuando git no contestó: no saber nunca se confunde con no haber.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathKey } = require('./path-resolver.js');

/** La rama que deja anotada quien arma un clon en un commit suelto (la misma que lee companion-repos.js `ramaDe`). */
const RAMA_DE_LA_CORRIDA = 'tycon.runBranch';

function gitDeVerdad(dir, args) {
  // el idioma de git fijo: «not a git repository» se reconoce por su texto en inglés
  const env = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js')).idiomaFijo(process.env, { GIT_OPTIONAL_LOCKS: '0' });
  return spawnSync('git', ['-C', dir, ...args], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, env });
}

/** En Windows, `/d/x` (la forma de Git Bash) es `D:\x`; las otras formas las lleva `pathKey` a una sola. */
function rutaDeWindows(p) {
  const m = /^\/([A-Za-z])(\/.*)?$/.exec(String(p));
  return m ? `${m[1].toUpperCase()}:${(m[2] || '\\').replace(/\//g, '\\')}` : String(p);
}

function laRutaComoSeCompara(p, plataforma) {
  const cruda = plataforma === 'win32' ? rutaDeWindows(p) : String(p);
  let real = cruda;
  if (plataforma === process.platform) {
    try { real = fs.realpathSync.native(cruda); } catch (_) { /* una ruta que no está se compara como viene */ }
  }
  return { real, clave: pathKey(real, plataforma) };
}

const motivoDeGit = (r) => (r.error && (r.error.code || r.error.message)) || String(r.stderr || '').trim().split('\n')[0] || `git salió ${r.status}`;

/** El checkout principal del repo de `carpeta`: `{ repo }`, `{ fuera }` (no es un repo) o `{ noMedido, motivo }`. */
function checkoutPrincipal(carpeta, git) {
  const r = git(carpeta, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (r.error || r.status !== 0) {
    if (!r.error && r.status === 128 && /not a git repository/i.test(String(r.stderr || ''))) return { fuera: true };
    if (!r.error && r.status === 128 && !String(r.stderr || '').trim()) return { fuera: true };
    return { noMedido: true, motivo: motivoDeGit(r) };
  }
  const comun = String(r.stdout || '').trim().replace(/[\\/]+$/, '');
  // un git que no conoce `--path-format` repite la opción como texto: eso no es una ruta
  if (!comun || !(path.isAbsolute(comun) || path.win32.isAbsolute(comun) || /^\/[A-Za-z]\//.test(comun))) {
    return { noMedido: true, motivo: `git contestó algo que no es una ruta (${comun.slice(0, 60)})` };
  }
  const base = comun.split(/[\\/]/).pop();
  if (base === '.git') return { repo: comun.slice(0, comun.length - '.git'.length).replace(/[\\/]+$/, '') };
  // la carpeta de git fuera de la copia (un submódulo, --separate-git-dir): sólo un repo pelado no tiene dónde trabajar;
  // en los demás, la carpeta común de git es la misma desde todas sus copias y sirve de repo
  const pelado = git(carpeta, ['rev-parse', '--is-bare-repository']);
  if (pelado.error || pelado.status !== 0) return { noMedido: true, motivo: motivoDeGit(pelado) };
  const p = String(pelado.stdout || '').trim();
  if (p === 'true') return { fuera: true };
  if (p !== 'false') return { noMedido: true, motivo: `git no dijo si el repo es pelado (${p.slice(0, 60)})` };
  return { repo: comun };
}

/** La rama de la copia: `{ rama }`, `{ suelta }` (commit suelto sin la rama anotada) o `{ noMedido, motivo }`. */
function ramaDeLaCopia(carpeta, git) {
  // el nombre entero: el corto sale «heads/<rama>» cuando una etiqueta se llama igual que la rama
  const r = git(carpeta, ['symbolic-ref', '-q', 'HEAD']);
  if (!r.error && r.status === 0) {
    const ref = String(r.stdout || '').trim();
    const rama = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : '';
    return rama ? { rama } : { noMedido: true, motivo: `git no dijo el nombre de la rama (${ref.slice(0, 60)})` };
  }
  // salida 1 con -q es una cabeza suelta; cualquier otra cosa es git que no contestó
  if (r.error || r.status !== 1) return { noMedido: true, motivo: motivoDeGit(r) };
  const anotada = git(carpeta, ['config', '--local', '--get', RAMA_DE_LA_CORRIDA]);
  if (!anotada.error && anotada.status === 0 && String(anotada.stdout || '').trim()) return { rama: String(anotada.stdout).trim() };
  // config sale 1 cuando la clave no está: eso se sabe
  if (!anotada.error && anotada.status === 1) return { suelta: true };
  return { noMedido: true, motivo: motivoDeGit(anotada) };
}

/** Un nombre de archivo legible y seguro, con una huella que lo hace único por repo y rama. */
function claveDe(repoComoSeCompara, rama) {
  const huella = crypto.createHash('sha256').update(`${repoComoSeCompara}\0${rama}`).digest('hex').slice(0, 16);
  // la parte legible sale de la ruta como se compara: en Mac y Windows, `D:\A` y `d:\a` dan el mismo nombre
  const legible = `${path.basename(String(repoComoSeCompara).replace(/\\/g, '/'))}--${rama}`.replace(/[^\w.-]+/g, '_').slice(0, 60);
  return `${legible}--${huella}`;
}

/**
 * El trabajo de `carpeta`. `plataforma` y `git` se inyectan en las pruebas (`git(dir, args)` devuelve lo que
 * `spawnSync` devuelve).
 */
function trabajoDe(carpeta, { plataforma = process.platform, git = gitDeVerdad } = {}) {
  if (!carpeta) return { problema: 'sin carpeta: no sé de qué repo es' };
  const dir = plataforma === 'win32' ? rutaDeWindows(carpeta) : String(carpeta);
  const principal = checkoutPrincipal(dir, git);
  if (principal.noMedido) return { problema: `git no contestó al leer el repo de ${carpeta} (${principal.motivo})`, noMedido: true };
  if (principal.fuera) return { problema: `${carpeta} no está dentro de un repo con una copia de trabajo`, fuera: true };
  const rama = ramaDeLaCopia(dir, git);
  if (rama.noMedido) return { problema: `git no contestó al leer la rama de ${carpeta} (${rama.motivo})`, noMedido: true };
  if (rama.suelta) return { problema: `${carpeta} está en un commit suelto, sin rama: un trabajo necesita una rama (o la rama de la corrida anotada en ${RAMA_DE_LA_CORRIDA})` };
  const repo = laRutaComoSeCompara(principal.repo, plataforma);
  return { clave: claveDe(repo.clave, rama.rama), repo: repo.real, rama: rama.rama };
}

module.exports = { trabajoDe, RAMA_DE_LA_CORRIDA };
