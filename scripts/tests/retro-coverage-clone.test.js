'use strict';
// retro-coverage-clone.test.js — el latido corrido desde un clon descartable sigue cubriendo su merge después de que el
// clon se borra. El latido anota la ruta del clon en `repo`; borrado el clon, esa ruta ya no dice de qué repo era, y
// retro-pending.js volvía a pedir la retrospectiva de un merge que ya la tenía (caso 8acf76eab, 4/12). El repo se
// reconoce por su remoto (`repo_remote`, que anota el latido) y, en los latidos viejos sin ese campo, por el nombre del
// archivo, que ya sale del remoto; en los dos casos sólo con el commit entero. Repos de juguete con git de verdad, sin red.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// la misma ruta en cualquier forma: en Windows el latido la anota con / y node la arma con \
const { samePath } = require('./lib/path-forms.js');

const ROOT = path.resolve(__dirname, '..', '..');
const HEARTBEAT = path.join(ROOT, 'scripts', 'metrics', 'retro-heartbeat.js');
const RC_PATH = path.join(ROOT, 'scripts', 'lib', 'retro-coverage.js');
// cada caso con su propia copia de la biblioteca: guarda en memoria lo que leyó de cada carpeta
const fresca = () => { delete require.cache[require.resolve(RC_PATH)]; return require(RC_PATH); };

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'latido-clon-'))); dirs.push(d); return d; };

function env(home) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GIT_|TYCON_|BUILD_|SYSTEM_|TF_BUILD|CLAUDE_|CODEX_|GH_|AZURE_)/.test(k)) e[k] = v;
  return { ...e, HOME: home, USERPROFILE: home, TYCON_PROFILE: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, 'sin-global'),
    GIT_AUTHOR_NAME: 'Persona B', GIT_AUTHOR_EMAIL: 'b@example.com', GIT_COMMITTER_NAME: 'Persona B', GIT_COMMITTER_EMAIL: 'b@example.com',
    GIT_AUTHOR_DATE: '2026-10-01T10:00:00', GIT_COMMITTER_DATE: '2026-10-01T10:00:00' };
}
function git(dir, args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...args], { env: env(os.tmpdir()), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** Un repo `acme-backend` con remoto de GitHub y un merge en main: `{ dir, merge }`. */
function repo(base, nombre = 'acme-backend', remoto = `https://github.com/acme/${nombre}.git`) {
  const dir = path.join(base, nombre);
  fs.mkdirSync(dir);
  git(dir, ['init', '--quiet', '-b', 'main']);
  git(dir, ['remote', 'add', 'origin', remoto]);
  fs.writeFileSync(path.join(dir, 'base.txt'), 'base\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'base']);
  git(dir, ['checkout', '--quiet', '-b', 'tarea']);
  fs.writeFileSync(path.join(dir, 'tarea.js'), 'module.exports = 1;\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'tarea']);
  git(dir, ['checkout', '--quiet', 'main']);
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'fusión de tarea', 'tarea']);
  return { dir, merge: git(dir, ['rev-parse', 'HEAD']) };
}

/** Un clon descartable de `dir` con el mismo remoto que el principal, como el que deja una sesión de fondo. */
function clonDescartable(dir, base) {
  const clon = path.join(base, 'tmp', 'hm-retro');
  fs.mkdirSync(path.dirname(clon), { recursive: true });
  git(base, ['clone', '--quiet', dir, clon]);
  git(clon, ['remote', 'set-url', 'origin', git(dir, ['remote', 'get-url', 'origin'])]);
  return clon;
}

// 🔴 Falla con: el latido sólo anotaba la ruta del clon; borrado el clon, retro-pending.js volvía a pedir su retro.
test('T1 Latido_DesdeUnClonBorrado_SigueCubriendoElMergeDelPrincipal', () => {
  const base = tmp();
  const { dir, merge } = repo(base);
  const clon = clonDescartable(dir, base);
  const out = path.join(base, 'tablero');
  const r = spawnSync(process.execPath, [HEARTBEAT, '--repo', clon, '--merge', merge, '--out', out], { env: env(base), encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const [archivo] = fs.readdirSync(out);
  const doc = JSON.parse(fs.readFileSync(path.join(out, archivo), 'utf8'));
  assert.ok(samePath(doc.repo, clon), `la ruta sigue siendo la del clon: es la que se corrió (vino ${doc.repo}, esperaba ${clon})`);
  assert.strictEqual(doc.repo_remote, 'github.com/acme/acme-backend', 'y anota de qué repo es por su remoto');
  fs.rmSync(clon, { recursive: true, force: true });
  assert.strictEqual(fresca().coveringRecords({ repoPath: dir, sha: merge }, [out]).length, 1, 'con el clon borrado, el merge del principal sigue cubierto');
});

// 🔴 Falla con: el latido viejo (sin `repo_remote`) del caso 8acf76eab no cubría nada una vez borrado su clon.
test('T2 LatidoViejo_SinRemoto_SeReconocePorElNombreDelArchivoConElCommitEntero', () => {
  const base = tmp();
  const { dir, merge } = repo(base);
  const out = path.join(base, 'tablero');
  fs.mkdirSync(out);
  const borrado = path.join(base, 'jobs', 'x', 'tmp', 'hm-retro');
  const escribir = (nombre, doc) => fs.writeFileSync(path.join(out, nombre), JSON.stringify(doc));
  escribir(`metrics-2026-12-04-acme-backend-adhoc-${merge.slice(0, 7)}.json`, { repo: borrado, merge_commit: merge, generated_by: 'retro-latido.js' });
  assert.strictEqual(fresca().coveringRecords({ repoPath: dir, sha: merge }, [out]).length, 1, 'el nombre del archivo dice el repo');
});

test('T3 LatidoDeUnClonBorrado_NoCubreOtroRepoNiConCommitCorto', () => {
  const base = tmp();
  const { dir, merge } = repo(base);
  const out = path.join(base, 'tablero');
  fs.mkdirSync(out);
  const borrado = path.join(base, 'jobs', 'x', 'tmp', 'hm-retro');
  const escribir = (nombre, doc) => fs.writeFileSync(path.join(out, nombre), JSON.stringify(doc));
  // otro repo por nombre y por remoto
  escribir(`metrics-2026-12-04-acme-frontend-adhoc-${merge.slice(0, 7)}.json`, { repo: borrado, merge_commit: merge });
  escribir('metrics-2026-12-04-x-adhoc-1.json', { repo: borrado, merge_commit: merge, repo_remote: 'github.com/acme/acme-frontend' });
  // el repo correcto, pero con el commit corto: siete letras no alcanzan para decir que es el mismo sin la ruta
  escribir(`metrics-2026-12-04-acme-backend-adhoc-${merge.slice(0, 7)}-corto.json`, { repo: borrado, merge_commit: merge.slice(0, 7) });
  assert.strictEqual(fresca().coveringRecords({ repoPath: dir, sha: merge }, [out]).length, 0);
});

test('T4 ClonQueSigueEnPie_DeOtroRepo_NoCubrePorElNombre', () => {
  const base = tmp();
  const { dir, merge } = repo(base);
  // una carpeta que existe y es OTRO repo: manda su ruta, como siempre, aunque el archivo se llame como el principal
  fs.mkdirSync(path.join(base, 'otros'));
  const otro = repo(path.join(base, 'otros'), 'acme-frontend').dir;
  const out = path.join(base, 'tablero');
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, `metrics-2026-12-04-acme-backend-adhoc-${merge.slice(0, 7)}.json`), JSON.stringify({ repo: otro, merge_commit: merge }));
  assert.strictEqual(fresca().coveringRecords({ repoPath: dir, sha: merge }, [out]).length, 0);
});
