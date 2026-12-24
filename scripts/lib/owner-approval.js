'use strict';
// owner-approval.js — ¿un pedido de cambio a este repo entra sólo con el sí del dueño?
//
// Sí en dos casos:
//   · el repo de mantenimiento que declara el perfil instalado (`maintainers` del team-repos.json del arnés que corre,
//     nunca el del repo del pedido: la rama no elige sus reglas);
//   · un repo cuyo `.tycon/advisors.yaml` declara `merge.owner_approval: true`, cuando el pedido va al repo de esa carpeta.
// Ahí un pedido con auto-completar se completa solo apenas pasan sus controles, sin el voto del dueño: se crea en borrador
// y se publica con las banderas de cierre después del sí.
//
// La regla es la del freno de pedidos hechos a mano (scripts/hooks/pr-auto-complete-guard.js, T-564). La usa también la
// capa de plataforma al abrir el pedido del skill de merge (scripts/lib/platform/platform.js, T-568).
//
// Casos: scripts/tests/owner-approval.test.js.

const fs = require('fs');
const path = require('path');
const { spawnGit } = require('./clean-git-env.js');

const ARNES = path.join(__dirname, '..', '..');

const minuscula = (v) => { const s = String(v == null ? '' : v); try { return decodeURIComponent(s).toLowerCase(); } catch { return s.toLowerCase(); } };

/** El repo de mantenimiento del perfil del arnés en `root` (por defecto, el que corre): su identidad, o null. */
function maintainersRepo(root = ARNES) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(root, 'team-repos.json'), 'utf8').replace(/^﻿/, '')).maintainers;
    return m && typeof m === 'object' && m.repo ? m : null;
  } catch { return null; }
}

/** ¿Los dos nombran el mismo repo? Lo que uno de los dos no dice (la plataforma, el proyecto, la organización) no se compara. */
function sameRepo(a, b) {
  if (!a || !b || !a.repo || minuscula(a.repo) !== minuscula(b.repo)) return false;
  for (const k of ['platform', 'project', 'org']) if (a[k] && b[k] && minuscula(a[k]) !== minuscula(b[k])) return false;
  return true;
}

/** La raíz del repo de git que contiene `dir` (la primera carpeta hacia arriba con `.git`), o null. */
function repoRoot(dir) {
  let d = path.resolve(dir);
  for (let i = 0; i < 64; i++) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const arriba = path.dirname(d);
    if (arriba === d) return null;
    d = arriba;
  }
  return null;
}

/** ¿El repo de la carpeta declara `merge.owner_approval: true` en su `.tycon/advisors.yaml`? */
function markedByRepo(dir) {
  const raiz = repoRoot(dir);
  if (!raiz) return false;
  let texto;
  try { texto = fs.readFileSync(path.join(raiz, '.tycon', 'advisors.yaml'), 'utf8'); } catch { return false; }
  let enMerge = false;
  for (const linea of texto.split(/\r?\n/)) {
    if (/^merge:\s*(#.*)?$/.test(linea)) { enMerge = true; continue; }
    if (/^\S/.test(linea)) enMerge = false;
    if (enMerge && /^\s+owner_approval:\s*["']?true["']?\s*(#.*)?$/i.test(linea)) return true;
  }
  return false;
}

/**
 * La identidad del repo de una dirección de remoto, sin nombrar su plataforma: `{ org, project?, repo }` (la organización
 * es todo lo que va antes del repo en la ruta, o la que lee harness-repo.js con su proyecto), o null si no se lee. Sin
 * plataforma, `sameRepo` la compara por lo que dice.
 */
function identityOfUrl(url) {
  const id = require('./harness-repo.js').identidadRemoto(url);
  if (!id) return null;
  if (id.proyecto) return { org: id.org, project: id.proyecto, repo: id.repo };
  const partes = id.ruta.split('/');
  return partes.length >= 2 ? { org: partes.slice(0, -1).join('/'), repo: partes[partes.length - 1] } : null;
}

/** La identidad del `origin` del repo de la carpeta, o null si no tiene o no se lee. */
function folderRepo(dir) {
  // String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
  const r = spawnGit(String(dir), ['remote', 'get-url', 'origin'], { timeout: 3000 });
  return r.status === 0 ? identityOfUrl(r.stdout.trim()) : null;
}

/**
 * ¿Un pedido a `target` entra sólo con el sí del dueño? `maintainers`: el repo de mantenimiento del perfil instalado.
 * `folder`: la identidad del repo de la carpeta desde donde se pide, y `marked`: si esa carpeta declara
 * `merge.owner_approval: true` (vale sólo para un pedido a ese mismo repo).
 */
function requiresOwnerYes({ target, maintainers, folder, marked }) {
  if (!target) return false;
  if (sameRepo(target, maintainers)) return true;
  return Boolean(marked) && sameRepo(target, folder);
}

module.exports = { maintainersRepo, sameRepo, markedByRepo, identityOfUrl, folderRepo, requiresOwnerYes };
