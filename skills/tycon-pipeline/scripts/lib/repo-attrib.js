'use strict';

/**
 * Atribución de REPO y STORY para los registros del arnés.
 *
 * POR QUÉ EXISTE: sin repo ni story en los registros no se puede contestar mecánicamente
 * "¿corrieron los revisores de la story X?". El registro de arranques (`advisor-runs/<sid>.jsonl`, que
 * escribe el hook on-advisor-run.js en CADA spawn real) y el registro voluntario (`gates.log`,
 * `check=advisors`) llevan este par `{repo, story}` además de `{ts, advisor, model}`.
 *
 * El dato está al alcance: el marker del pipeline (`active/<sid>.json`) trae
 * `repoPath` y `storyId`, y cuando no hay marker la raíz de git del directorio actual alcanza
 * para el repo.
 *
 * Todo acá es best-effort y NUNCA tira: un registro que rompe el spawn que quería registrar
 * es peor que no registrar.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { stateDir: stateDirOf } = require('./state-dir.js');   // la carpeta del estado, de una sola pieza
const { execFileSync } = require('child_process');
const { nativeRecord } = require('./path-resolver.js');

// Resolución PEREZOSA del directorio de estado: `os.homedir()` congelado al cargar el módulo hace
// que un HOME de laboratorio no tenga efecto, y un test que no puede aislar el estado real o lo
// ensucia (escribe en el registro de verdad) o se vuelve vacuo (se salta sus propias aserciones sin
// fallar). Un hook corre con un HOME fijo, así que
// resolverlo al usarlo no cambia nada en producción.
function stateDir() {
  return path.join(stateDirOf(os.homedir()));
}

/** Raíz del repo git que contiene `cwd`, o null. */
function gitRoot(cwd) {
  try {
    const out = execFileSync('git', ['-C', cwd || process.cwd(), 'rev-parse', '--show-toplevel'], {
      windowsHide: true,
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000,
    }).trim();
    return out || null;
  } catch (_e) { return null; }
}

/**
 * Marker del pipeline de esa sesión (archivo per-session). Sólo lectura, sin fallback al
 * legacy single-file: acá el marker es un ENRIQUECEDOR del registro, no una fuente de verdad
 * — si no está, se cae a la raíz de git y listo.
 * @param {string} sessionIdKey  id ya saneado como nombre de archivo
 */
function readMarkerFile(sessionIdKey) {
  try {
    const p = path.join(stateDir(), 'active', `${String(sessionIdKey).replace(/[/\\]/g, '_')}.json`);
    const m = nativeRecord(JSON.parse(fs.readFileSync(p, 'utf8')));
    if (m && m.storyId) return m;
  } catch (_e) { /* sin marker */ }
  return null;
}

/**
 * `{repo, story}` para estampar en un registro.
 * Preferencia: el marker (sabe la story); si no hay, la raíz de git del cwd (sabe el repo).
 * @param {string} sessionIdKey
 * @param {string} [cwd]
 */
function attribution(sessionIdKey, cwd) {
  const m = readMarkerFile(sessionIdKey);
  const repo = (m && m.repoPath) || gitRoot(cwd) || null;
  const story = (m && m.storyId) || null;
  return { repo, story };
}

/**
 * El repo real de una carpeta, LEYENDO .git (sin invocar git): `{ path, remote }`, o null sin `.git`. `path` es la
 * carpeta del clon principal (la que tiene el `.git` común: un worktree `…-wt-127` da la de su repo); `remote` es
 * `<dueño o proyecto>/<repo>` de `origin`, sin host, usuario ni token (va al buzón), o null sin `origin`.
 * Nunca tira.
 */
function realRepo(dir) {
  try {
    let gitDir = path.join(dir, '.git');
    if (fs.statSync(gitDir).isFile()) gitDir = path.resolve(dir, fs.readFileSync(gitDir, 'utf8').replace(/^gitdir:\s*/, '').trim());
    let common = gitDir;
    try { common = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()); } catch (_e) { /* no es un worktree */ }
    const main = path.basename(common) === '.git' ? path.dirname(common) : common;
    let remote = null;
    try { remote = originRemote(fs.readFileSync(path.join(common, 'config'), 'utf8')); } catch (_e) { /* sin config */ }
    return { path: main, remote };
  } catch (_e) { return null; }
}

/** `<dueño o proyecto>/<repo>` del `url` de `[remote "origin"]` de un config de git; null si no hay. */
function originRemote(config) {
  let enOrigin = false;
  for (const line of String(config).split(/\r?\n/)) {
    const sec = /^\s*\[(.+)\]\s*$/.exec(line);
    if (sec) { enOrigin = /^remote\s+"origin"$/.test(sec[1].trim()); continue; }
    const kv = enOrigin && /^\s*url\s*=\s*(.+?)\s*$/.exec(line);
    if (kv) return remoteName(kv[1]);
  }
  return null;
}

/**
 * Los dos últimos tramos de la ruta de un remoto, sin `.git` ni `_git`: `https://u:t@dev.azure.example/org/Proj/_git/Repo` →
 * `Proj/Repo`, `git@github.com:acme/tienda.git` → `acme/tienda`. Lo de antes de la ruta (host, usuario, token) no sale.
 */
function remoteName(url) {
  let p = String(url || '').trim().replace(/[?#].*$/, '');
  const esquema = /^[a-z][a-z0-9+.-]*:\/\//i.exec(p);
  if (esquema) {
    // las credenciales llegan hasta la ÚLTIMA arroba: una contraseña con `/` sin codificar no corta antes
    let resto = p.slice(esquema[0].length);
    const arroba = resto.lastIndexOf('@');
    if (arroba >= 0) resto = resto.slice(arroba + 1);
    const barra = resto.indexOf('/');
    p = barra >= 0 ? resto.slice(barra) : '';
  } else if (!/^[a-z]:[\\/]/i.test(p) && /^[^/\\]*:/.test(p)) {
    // la forma scp (`[usuario@]host:ruta`), con usuario o sin él; `C:\…` es una ruta de Windows
    p = p.slice(p.indexOf(':') + 1);
  }
  const segs = p.split(/[\\/]/).filter((s) => s && s !== '_git').map((s) => s.replace(/\.git$/, ''));
  const nombre = segs.slice(-2).join('/');
  // lo que todavía parezca un host, un usuario o una query no sale de la máquina
  return nombre && !/[@:?#\s]/.test(nombre) ? nombre : null;
}

module.exports = { stateDir, gitRoot, readMarkerFile, attribution, realRepo, remoteName };
