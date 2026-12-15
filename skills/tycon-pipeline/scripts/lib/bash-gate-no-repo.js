'use strict';
/**
 * ¿El git de un tramo corre en una carpeta donde git no puede correr? Lo usa el lector de las constancias
 * (bash-gate-records.js) para no mirar `cd /repo; git merge origin/main` en la carpeta de partida de una sesión parada
 * fuera de todo repo: si el cd falla, el merge corre ahí, pero ahí git no encuentra un repo y no trae nada (T-1223).
 *
 * Dice que sí sólo cuando se sabe dónde termina cada cd del comando (uno solo, absoluto y sin variables: `unico`), la
 * carpeta no es la de ese cd, nada en el comando lleva git a otro repo (`GIT_DIR` y las demás variables de git,
 * `--git-dir`, `--work-tree`, `-C`) y git mismo no encuentra ahí un repo. `git config` corre afuera de un repo
 * (`--global`): ése nunca.
 */
const { spawnSync } = require('child_process');

function fueraDeTodoRepo({ c, carpeta, tramo, comando, unico }) {
  if (c === 'git config' || !unico || carpeta === unico) return false;
  if (/\bGIT_[A-Z_]+\b|--git-dir|--work-tree/.test(String(comando)) || /(?:^|\s)-C(?:\s|$)/.test(String(tramo))) return false;
  // si git no encuentra un repo ahí (o lo rechaza), el merge ahí también falla. Que git no conteste (un plazo vencido,
  // git que no está) no prueba nada: se mira como siempre
  const r = spawnSync('git', ['-C', carpeta, 'rev-parse', '--git-dir'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
  return !r.error && r.signal === null && typeof r.status === 'number' && r.status !== 0;
}

module.exports = { fueraDeTodoRepo };
