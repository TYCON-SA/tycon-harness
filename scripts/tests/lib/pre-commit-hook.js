#!/usr/bin/env node
'use strict';

/**
 * pre-commit-hook.js — cuál es el archivo de los controles del pre-commit de un repo, según cómo esté armado.
 *
 * En el arnés `.githooks/pre-commit` sólo llama a `.githooks/pre-commit-checks`, que trae los controles: una suite que
 * copia `.githooks/pre-commit` a un repo de juguete se lleva un archivo que llama a otro que no está, y el commit de
 * juguete sale 1 sin haber medido nada. Las suites eligen el archivo con esta función, para que no se separen.
 *
 * La regla: si el repo trae `pre-commit-checks`, ése es el pre-commit (para los dos tipos: las partes del arnés y de las
 * skills viven ahí juntas); si no, el guion partido de un repo de antes (`pre-commit-harness` o `pre-commit-skills`);
 * si no, `pre-commit`. Nunca inventa: devuelve la ruta aunque el archivo no exista, y quien llama decide qué hacer.
 *
 *   const { preCommitHook } = require('./lib/pre-commit-hook.js');
 *   const HOOK = preCommitHook('harness', RAIZ);          // los controles del arnés
 *   const hook = preCommitHook('skills', repoDeSkills);   // los de las skills
 *
 * Desde shell:  HOOK="$(node "$RAIZ/scripts/tests/lib/pre-commit-hook.js" harness "$RAIZ")"
 *   exit 0 = imprimió la ruta · exit 2 = argumentos inválidos (no imprime nada por stdout).
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// el archivo con los controles de los dos tipos (el arnés y las skills)
const CHECKS_NAME = 'pre-commit-checks';
// el guion partido de un repo de antes del control único
const SPLIT_NAMES = { harness: 'pre-commit-harness', skills: 'pre-commit-skills' };
// dónde deja la superposición del privado (scripts/ci/overlay-harness.js) el archivo del público que una copia propia
// pisa: en el `.git` del árbol armado, con su misma ruta. No es parte del árbol: no entra a ningún commit ni censo
const OVERWRITTEN_DIR = 'tycon-public-overwritten';

/**
 * @param {'harness'|'skills'} kind  de qué repo es el guion que se busca
 * @param {string} repoRoot          la raíz del repo donde vive `.githooks/`
 * @returns {string} la ruta del guion del pre-commit de ese repo
 */
function preCommitHook(kind, repoRoot) {
  const split = SPLIT_NAMES[kind];
  if (!split) throw new Error(`pre-commit-hook: tipo desconocido «${kind}» — los que hay: ${Object.keys(SPLIT_NAMES).join(', ')}`);
  if (!repoRoot || typeof repoRoot !== 'string') throw new Error('pre-commit-hook: falta la raíz del repo');
  const dir = path.join(repoRoot, '.githooks');
  for (const name of [CHECKS_NAME, split]) {
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, 'pre-commit');
}

/**
 * El archivo de los controles del pre-commit del arnés PÚBLICO, para las suites que miran su texto o corren uno de sus
 * tramos. En el árbol armado (el privado con el público encima) `.githooks/pre-commit-checks` es la copia propia del
 * privado, declarada en `.tycon/internal-forms.json` (`own`), que le pide al gancho público los controles que no nombra:
 * ahí el público es el de TYCON_CHECKS_PUBLIC_HOOK si la variable vino, y si no, el que dejó la superposición en el `.git`
 * del árbol (OVERWRITTEN_DIR). Sin ninguno de los dos, o con la lista ilegible, tira: no poder mirar el gancho público no
 * es verde. Fuera del árbol armado, el del repo.
 * @param {string} repoRoot la raíz del árbol que corre las suites
 * @param {object} [env]    de dónde sale TYCON_CHECKS_PUBLIC_HOOK (por defecto, el ambiente)
 * @returns {string} la ruta del gancho público
 */
function publicHarnessHook(repoRoot, env = process.env) {
  const forms = path.join(repoRoot, '.tycon', 'internal-forms.json');
  if (!fs.existsSync(forms)) return preCommitHook('harness', repoRoot);
  let own;
  try { own = JSON.parse(fs.readFileSync(forms, 'utf8')).own || {}; } catch (e) {
    throw new Error(`pre-commit-hook: no pude leer ${forms} (${e.message}): no sé si .githooks/${CHECKS_NAME} es el gancho público`);
  }
  if (!Object.prototype.hasOwnProperty.call(own, `.githooks/${CHECKS_NAME}`)) return preCommitHook('harness', repoRoot);
  const pub = env.TYCON_CHECKS_PUBLIC_HOOK;
  if (pub && fs.existsSync(pub)) return pub;
  const left = pub ? { why: `TYCON_CHECKS_PUBLIC_HOOK=${pub} no existe` } : overwrittenPublicHook(repoRoot);
  if (left.file) return left.file;
  throw new Error(`pre-commit-hook: en este árbol armado .githooks/${CHECKS_NAME} es la copia propia del privado y el gancho público no vino (${left.why}): pasalo con TYCON_CHECKS_PUBLIC_HOOK=<clon del arnés>/.githooks/${CHECKS_NAME}`);
}

/**
 * El gancho público que la superposición dejó en el `.git` de `repoRoot`: { file }, o { why } si no está. La carpeta se la
 * pregunta a git: en un worktree `.git` es un archivo. Sólo si `repoRoot` es la raíz de su repo (dentro de otro, el `.git`
 * sería el ajeno) y si lo dejado es del commit en que está parado (`COMMIT`): lo de otra corrida puede ser un gancho viejo.
 */
function overwrittenPublicHook(repoRoot) {
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[k];
  const r = spawnSync('git', ['-C', repoRoot, 'rev-parse', '--show-prefix', '--git-path', OVERWRITTEN_DIR, 'HEAD'],
    { encoding: 'utf8', env, timeout: 30000, windowsHide: true });
  if (r.status !== 0) return { why: `no pude preguntarle a git: ${r.error ? r.error.message : (r.stderr || '').split('\n')[0]}` };
  const [prefix, left, head] = r.stdout.split('\n');
  if (prefix) return { why: `${repoRoot} no es la raíz de su repo` };
  const dir = path.resolve(repoRoot, left);
  const file = path.join(dir, '.githooks', CHECKS_NAME);
  const stamp = path.join(dir, 'COMMIT');
  if (!fs.existsSync(file) || !fs.existsSync(stamp)) return { why: 'la superposición no lo dejó' };
  if (fs.readFileSync(stamp, 'utf8').trim() !== head) return { why: 'el que dejó la superposición es de otro commit' };
  return { file };
}

module.exports = { preCommitHook, publicHarnessHook, SPLIT_NAMES, CHECKS_NAME, OVERWRITTEN_DIR };

if (require.main === module) {
  const [kind, repoRoot] = process.argv.slice(2);
  try {
    process.stdout.write(`${preCommitHook(kind, repoRoot)}\n`);
  } catch (e) {
    process.stderr.write(`${e.message}\nuso: pre-commit-hook.js <harness|skills> <raíz del repo>\n`);
    process.exit(2);
  }
}
