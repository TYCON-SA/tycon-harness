'use strict';
/**
 * branch-files.js — lo que la rama trae desde la base de la corrida y nadie nombró en `--files`.
 *
 * Con un modo de trabajo, la corrida mide desde `baseSha` (el marcador), que puede ser anterior a su arranque: lo guardado
 * en la rama y sin revisar también es del cambio. Quien lanza los revisores nombra sólo lo que toca la corrida, y sin esto
 * el resto no llega a ninguno. `addBranchFiles` completa la lista una sola vez, en el despacho de `pipeline.js`: los
 * revisores, su conteo, la vuelta siguiente y el portón del pase reciben la misma.
 *
 * Se suma lo que está en commits entre `baseSha` y `HEAD`, también lo guardado durante la corrida. No se suma:
 *   · lo que trajo la rama troncal, ni lo que otros empujaron a `dev`: lo que quedó igual que en esa rama, entró después
 *     de la base y no tocó ningún commit creado en esta copia. Es la regla de «Preparar el pull request»
 *     (undeclared-changes.js `entradosPorMain`), leída de los commits y de una vez: esa va archivo por archivo, y acá
 *     corre en cada comando;
 *   · la historia, el papeleo del arnés (adhoc-list.js), la constancia del modo de trabajo y los renglones que el arranque
 *     agrega al `.gitignore`;
 *   · un borrado o un enlace sin destino: los revisores frenan con una ruta que no se abre. Se dice.
 *
 * Sin modo, con `--adhoc`, sin `--files`, o con el marcador de otra historia, la lista queda como vino y no se llama a
 * git. Si git no puede listar, se dice y se sigue con lo nombrado.
 * Límites: un commit propio empujado a `dev` desde otra copia no se distingue de uno ajeno, y sus archivos se nombran en el
 * aviso; en un repo hermano, o en otra copia del mismo, no se suma nada, porque `baseSha` es de una sola carpeta: se dice.
 */
const fs = require('fs');
const path = require('path');
const { spawnGit, relativeInside } = require('./path-resolver.js');

/** Los comandos que reciben la lista de archivos del cambio. `mark-adversarial-skipped` la hereda: llama al portón. */
const COMMANDS = ['advisors', 'smart-reloop', 'check-count', 'mech-check', 'deep-review-gate'];
const DEV = { ref: 'refs/remotes/origin/dev', short: 'origin/dev' };
const SHOWN = 5;
const MODE_STAMP = /^\.tycon\/work-mode-choices\/historias\/[^/]+\.json$/;

const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
// la carpeta resuelta y el nombre como vino: un enlace no es su destino, y un borrado también tiene lugar
const place = (p) => path.join(real(path.dirname(p)), path.basename(p));
// un nombre puede traer un salto de línea o códigos de la terminal: en el aviso va limpio
const clean = (f, max = 120) => require('../../../../scripts/lib/work-mode-choice.js').una(f, max);
const sample = (l) => `${l.slice(0, SHOWN).map((f) => clean(f)).join(', ')}${l.length > SHOWN ? ` y ${l.length - SHOWN} más` : ''}`;
// un nombre que empieza con guion, suelto en la lista de argumentos, se lee como una opción
const asArgument = (f) => (f.startsWith('-') ? `./${f}` : f);

/**
 * La salida de git, o un error con su primer renglón. Sin el monitor de archivos del repo, que es un programa, y sin la
 * firma de los commits, que `git log` pega delante del primer nombre.
 */
function git(cwd, args) {
  const r = spawnGit(cwd, ['-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', ...args], { timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  if (r.error) throw new Error(`git no se pudo ejecutar (${r.error.code || r.error.message})`);
  if (r.status !== 0) throw new Error(String(r.stderr || '').trim().split('\n')[0] || `git ${args[0]} salió ${r.status}`);
  return String(r.stdout);
}
const names = (root, args) => git(root, [...args, '-z', '--name-only', '--no-renames']).split('\0').filter(Boolean);
const exists = (root, ref) => spawnGit(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { timeout: 60000 }).status === 0;

/**
 * De `files`, los que entraron a `ref` después de la base, quedaron iguales que ahí y no son de `own`. Se mira la punta de
 * `ref`, y también lo que la rama ya trajo de ella: sigue siendo ajeno aunque `ref` lo vuelva a cambiar después.
 */
function broughtBy(root, base, ref, files, own) {
  const before = git(root, ['merge-base', base, ref]).trim();
  const now = git(root, ['merge-base', 'HEAD', ref]).trim();
  const out = new Set();
  for (const point of new Set([ref, now])) {
    const entered = new Set(names(root, ['diff', before, point]));
    if (!entered.size) continue;
    const different = new Set(names(root, ['diff', point, 'HEAD']));
    for (const f of files) if (entered.has(f) && !different.has(f) && !own.has(f)) out.add(f);
  }
  return out;
}

/** Los archivos que tocan esos commits. */
const touchedBy = (root, shas) => (shas.length ? names(root, ['log', '--no-walk=unsorted', '--format=', ...shas]) : []);

/**
 * Lo que la rama trae desde la base, con rutas desde la raíz del repo: `files` (también los borrados), `foreign` (lo que
 * se descontó por `dev`) y `notices` (lo que no se pudo medir).
 */
function branchFiles({ root, base, story }) {
  git(root, ['merge-base', '--is-ancestor', base, 'HEAD']);
  const { esPapeleo } = require('./adhoc-list.js');
  const { gitignoreDelArranque } = require('./undeclared-changes.js');
  const storyReal = story ? real(story) : null;
  let files = names(root, ['diff', base, 'HEAD']).filter((f) => !esPapeleo(f) && !MODE_STAMP.test(f) && real(path.join(root, f)) !== storyReal
    && !(f === '.gitignore' && gitignoreDelArranque(root, base)));
  const notices = [];
  let foreign = [];
  if (!files.length) return { files, foreign, notices };

  const trunk = require('./trunk-branch.js').trunkOf(root, base);
  if (trunk.problem) notices.push(`no descuento lo que entró por la rama troncal: ${trunk.problem}`);
  const refs = [trunk.ref && { ref: trunk.ref, short: trunk.short }, trunk.ref !== DEV.ref && DEV].filter((r) => r && exists(root, r.ref));
  if (!refs.length) return { files, foreign, notices };
  // sin saber qué commits se crearon en esta copia no se descuenta nada: lo propio ya empujado pasaría por ajeno
  const made = require('./touched-files.js').ownCommitsSince(root, base);
  if (made.error) {
    notices.push(`no descuento lo que trajeron ${refs.map((r) => r.short).join(' y ')}: ${made.error}`);
    return { files, foreign, notices };
  }
  const own = touchedBy(root, made.shas);
  for (const { ref, short } of refs) {
    try {
      // en `dev` hay cosas sin revisar: lo que toca un commit de la rama que `dev` no tiene es de la rama, aunque su
      // contenido haya entrado aplastado o copiado, y aunque el commit se haya hecho en otra copia
      const unmerged = ref === DEV.ref ? git(root, ['rev-list', '--no-merges', `${base}..HEAD`, `^${ref}`]).split('\n').filter(Boolean) : [];
      const brought = broughtBy(root, base, ref, files, new Set([...own, ...touchedBy(root, unmerged)]));
      files = files.filter((f) => !brought.has(f));
      // lo que sale por `dev` se nombra: puede ser de la historia, empujado desde otra copia
      if (ref === DEV.ref) foreign = [...brought].map((f) => ({ file: f, short }));
    } catch (e) {
      notices.push(`no descuento lo que trajo ${short} (${e.message})`);
    }
  }
  return { files, foreign, notices };
}

/** La hora de la foto de la última vuelta de revisores anterior a `iter`, en ms; NaN sin ninguna (va el set completo solo). */
function lastRoundAt(marker, iter) {
  const photos = [marker.iterations, marker.fotosAlLanzar].flatMap((x) => Object.entries(x || {}));
  const times = photos.filter(([n, p]) => Number(n) < Number(iter) && p && p.ts).map(([, p]) => Date.parse(p.ts)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : NaN;
}

/**
 * Completa `args.files` con lo que la rama trae y nadie nombró. `marker` es el de la corrida; `say` recibe cada renglón
 * para la persona. Nunca frena: lo que no se puede medir se dice.
 */
function addBranchFiles(args, { cmd, marker, say }) {
  if (!COMMANDS.includes(cmd) || args.adhoc || !args.files.length) return;
  if (!marker || !marker.workMode || !marker.baseSha || !marker.repoPath) return;
  const story = args.story ? path.resolve(args.repo, args.story) : marker.storyPath;
  if (args.story && String(require('./pipeline-shared.js').deriveStoryId(story)) !== String(marker.storyId)) return;
  try {
    const root = real(git(marker.repoPath, ['rev-parse', '--show-toplevel']).trim());
    if (real(git(args.repo, ['rev-parse', '--show-toplevel']).trim()) !== root) {
      say('no miro lo que la rama ya traía: la base de la corrida es de otra carpeta. Lo de antes de la corrida en ésta, nombralo en --files');
      return;
    }
    const { files, foreign, notices } = branchFiles({ root, base: String(marker.baseSha), story });
    const named = new Set(args.files.map((f) => place(path.resolve(args.repo, f))));
    const missing = files.filter((f) => !named.has(place(path.join(root, f))));
    // una lista mal partida por la terminal es un solo argumento: con otro al lado, su freno no la reconoce. Si es el nombre
    // de un archivo de la rama (un borrado con espacios), no es una lista
    if (missing.length === files.length && require('./pipeline-deep-review.js').detectarWordSplit(args)) return;
    for (const n of notices) say(clean(n, 400)); // puede citar lo que el repo escribió en su configuración
    const added = missing.filter((f) => fs.existsSync(path.join(root, f)));
    const deleted = missing.filter((f) => !added.includes(f));
    const repo = real(args.repo);
    args.files.push(...added.map((f) => asArgument(relativeInside(repo, path.join(root, f)) || path.join(root, f))));
    if (added.length) say(`sumo ${added.length} archivo(s) que la rama trae desde la base de la corrida y no estaban en --files: ${sample(added)}`);
    if (deleted.length) say(`la rama trae ${deleted.length} archivo(s) borrado(s) o enlaces sin destino, que no sumo: ${sample(deleted)}. Para que los miren, nombralos con --allow-missing-files`);
    const others = foreign.filter((x) => !named.has(place(path.join(root, x.file))));
    // una vuelta de revisores lanzada antes de que la base se moviera no vio lo sumado: lo cambiado desde ella no lo nombra
    if (cmd === 'smart-reloop' && added.length && !args.forceFullReloop && lastRoundAt(marker, args.iter) < Date.parse(marker.workMode.baseMovedAt || '')) {
      args.forceFullReloop = true;
      say('la vuelta anterior no vio lo que la rama ya traía: van otra vez todos los revisores');
    }
    if (others.length) say(`no sumo ${others.length} archivo(s) que ya están en ${others[0].short} y no se guardaron en esta copia: ${sample(others.map((x) => x.file))}. Si son de la historia, nombralos en --files`);
  } catch (e) {
    say(`no pude listar lo que la rama ya traía (${e.message}): sigo con los archivos nombrados en --files`);
  }
}

module.exports = { addBranchFiles, branchFiles, COMMANDS };
