'use strict';
/**
 * commit-checks-first.js — los controles del commit, en seco, ANTES de lanzar los revisores o el pase adversarial.
 *
 * POR QUÉ EXISTE. Los controles del commit (los nombres reales, la historia interna, y todo lo que corre el gancho
 * pre-commit del repo) corrían recién al commitear, después de revisores y pase. Un freno ahí obligaba a corregir una
 * línea; la huella del cambio cambiaba y vencían las constancias de los revisores y del pase, que había que volver a
 * correr enteros (una historia los repitió seis veces, cada vez del orden del pase entero, sin un hallazgo que frenara).
 * Corridos antes, el arreglo entra antes de revisar y lo revisado es lo que se guarda.
 *
 * QUÉ HACE. Por cada repo de la vuelta: el gancho pre-commit que git correría, sobre el commit de todo lo del disco, con
 * un índice aparte y en sólo lectura (`controlesDelCommit` de save-ok.js con `para: 'revision'`: es el mismo chequeo que
 * corre antes de la firma de guardar). Si frena, o no se puede correr, la vuelta de revisores o el pase no se lanzan y
 * el motivo dice qué dijeron. Un árbol que ya pasó en esta sesión no se vuelve a mirar: la huella del repo (el árbol que
 * daría el commit de todo, con la historia y la evidencia) se anota al pasar, y una vuelta sobre el mismo árbol no paga los controles dos veces.
 *
 * Lo llaman `pipeline.js advisors` y `smart-reloop` (por `congelarVuelta`) y `marker.js freeze-adversarial` y
 * `mark-adversarial-launched` (por `congelarPase`), antes de sellar y copiar lo que se va a mirar. Y antes que ellos, el
 * cierre de «Correr las pruebas» (`complete-step run-tests`) y cada verde de `adhoc test` en el camino corto (T-822): el
 * arreglo que piden (un comentario «stable-data», un nombre real) entra antes de pedir los revisores, y el pedido llega
 * con el árbol ya pasado, sin gastar la vuelta.
 *
 * Apagado: TYCON_COMMIT_CHECKS_FIRST=0 (lo dice en cada vuelta). `TYCON_PRECOMMIT_READ_ONLY` lo pone el chequeo, nunca
 * quien llama.
 */
const fs = require('fs');
const path = require('path');

const ARCHIVO = (stateDir, sid) => path.join(stateDir, 'commit-checks-first', `${String(sid || '_nosession').replace(/[^\w.-]/g, '_')}.json`);

// ¿El repo no tiene ningún commit? Sólo con la respuesta clara de git (salida 1 de `rev-parse --verify --quiet HEAD`);
// cualquier otra cosa no es «sin commits»
function sinCommits(repo) {
  if (typeof repo !== 'string' || !fs.existsSync(repo)) return false;
  const r = require('child_process').spawnSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', 'HEAD'], { windowsHide: true, encoding: 'utf8' });
  return !r.error && r.status === 1;
}

function leer(stateDir, sid) {
  try { const o = JSON.parse(fs.readFileSync(ARCHIVO(stateDir, sid), 'utf8')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (_) { return {}; }
}

function anotar(stateDir, sid, repo, arbol) {
  const f = ARCHIVO(stateDir, sid);
  try {
    const o = leer(stateDir, sid);
    o[repo] = { arbol, at: new Date().toISOString() };
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n');
  } catch (_) { /* sin anotar, la próxima vuelta los vuelve a correr: más caro, nunca menos seguro */ }
}

/**
 * `{ ok: true, mirados, salteados }` o `{ error }`. `repos`: rutas de los repos de la vuelta. `quien`: «los revisores»
 * o «el pase», para el motivo, y `accion` lo que no pasa («no se lanza»; en el cierre de un paso, «no cierra»), y
 * `volver` qué hacer después del arreglo (por defecto «volvé a lanzar»; en el cierre de un paso, «volvé a cerrar el paso»).
 * `controles` y `huella` se inyectan en las pruebas.
 */
function antesDeRevisar({ repos, stateDir, sid, quien = 'la revisión', accion = 'no se lanza', volver = null, story = null, env = process.env, controles = null, huella = null } = {}) {
  if (String(env.TYCON_COMMIT_CHECKS_FIRST || '') === '0') {
    process.stderr.write(`⚠️  commit-checks-first: apagado (TYCON_COMMIT_CHECKS_FIRST=0): ${quien} sigue sin correr antes los controles del commit; si frenan al commitear, vencen sus constancias.\n`);
    return { ok: true, mirados: [], salteados: [], apagado: true };
  }
  const so = require('./save-ok.js');
  const correr = controles || ((o) => so.controlesDelCommit(o));
  // el atajo compara el árbol del commit entero, papeleo incluido: el gancho lo mira, y un cambio sólo en la historia
  // tiene que volver a correrlo
  const medir = huella || ((r) => so.huella(r, { conPapeleo: true }));
  const vistos = leer(stateDir, sid);
  const mirados = [];
  const salteados = [];
  for (const repo of [...new Set((repos || []).filter(Boolean))]) {
    // un repo sin ningún commit todavía no tiene contra qué armar el commit en seco: se dice y se sigue; sus controles
    // corren en su primer commit, como siempre
    if (sinCommits(repo)) {
      process.stderr.write(`ℹ️  commit-checks-first: ${path.basename(repo)} no tiene commits todavía: sus controles corren en su primer commit, no antes de ${quien}.\n`);
      salteados.push(repo);
      continue;
    }
    // sin huella los controles corren igual y no se anota nada: no saber el árbol sólo quita el atajo, nunca el control
    const h = medir(repo);
    const arbol = h && !h.error && h.arbol ? h.arbol : null;
    if (arbol && vistos[repo] && vistos[repo].arbol === arbol) { salteados.push(repo); continue; }
    const r = correr({ repos: [repo], para: 'revision', story, ...(volver ? { volver } : {}) });
    if (!r || r.codigo !== 0) {
      return { error: `${quien} ${accion}: ${(r && r.motivo) || 'los controles del commit no contestaron'}. Arreglalo antes de revisar: después, el arreglo cambia la huella y vence lo revisado` };
    }
    if (arbol) anotar(stateDir, sid, repo, arbol);
    mirados.push(repo);
  }
  return { ok: true, mirados, salteados };
}

module.exports = { antesDeRevisar, ARCHIVO };
